// Gate de tamanho do chunk JS (nº 15, Fase C — só o medidor nesta onda).
//
// Lê dist/ (+ manifest do Vite quando existir), calcula gzip nível 9 do
// grafo inicial e do chunk Rapier nomeado, e compara com o orçamento v1
// (orcamento-runtime-core.mjs). Teto v1 é proposto/não calibrado: acima
// dele avisa e sai 0; --exigir (ou teto calibrado numa v2) reprova com
// exit 1 nomeando o chunk. A dieta em si (vite.config/manualChunks +
// import() dos opt-in em main.js) é Fase C atrás do portão de medição
// A+B e do integrador do main.js — este script mede o antes/depois.
//
// Uso: npm run check:chunk [-- --dist <dir>] [--exigir]
//      node scripts/check-chunk-budget.mjs --teto-inicial 1000 --exigir
//      (negativo: teto artificial reprova nomeando o chunk)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { ORCAMENTO_V1 } from './orcamento-runtime-core.mjs';
import { parseJsonEstrito } from './gerar-notices.mjs';

const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');

// Grafo inicial pelo manifest do Vite (build.manifest, Fase C): entrada
// index.html + imports transitivos. Sem manifest, método honesto é a
// soma de todos os .js de dist/assets (splitting atual só separa telas
// preguiçosas; o número é teto do grafo, rotulado como tal).
export function medirChunks(distDir = join(LAB, 'dist')) {
  const assets = join(distDir, 'assets');
  if (!existsSync(assets)) return null;
  // Inventário recursivo e sem caixa: .JS maiúsculo e .js em subpasta
  // de assets/ (chunkFileNames aninhado, cópia de public/assets) são
  // servidos igual, mas o readdir raso + endsWith('.js') os deixava
  // fora da soma — inicial subcontado aprovando até --exigir (sonda
  // 18/12: 2×500 kB invisíveis). Diretório chamado *.js não é chunk:
  // só arquivo regular entra (antes readFileSync lançava EISDIR cru).
  const nomes = [];
  const varrer = (dir, prefixo) => {
    for (const entrada of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefixo ? `${prefixo}/${entrada.name}` : entrada.name;
      if (entrada.isDirectory()) varrer(join(dir, entrada.name), rel);
      else if (/\.js$/i.test(entrada.name)
          && statSync(join(dir, entrada.name)).isFile()) nomes.push(rel);
    }
  };
  varrer(assets, '');
  const arquivos = nomes.sort()
    .map((nome) => {
      const conteudo = readFileSync(join(assets, nome));
      return { nome, bytes: conteudo.length, gzipBytes: gzipSync(conteudo, { level: 9 }).length };
    });
  if (!arquivos.length) return null;
  const manifestPath = [join(distDir, '.vite', 'manifest.json'), join(distDir, 'manifest.json')]
    .find((p) => existsSync(p));
  let inicial = null;
  let metodo = 'soma-dist-assets-sem-manifest';
  if (manifestPath) {
    try {
      // Parser estrito SSOT: chave duplicada fazia a última vencer —
      // "index.html" grande seguido de "index.html" mínimo media só
      // o mínimo como grafo inicial, aprovando até --exigir (sonda
      // 18/12: 21 B em vez de ~200 kB). Duplicada cai p/ soma.
      const manifest = parseJsonEstrito(readFileSync(manifestPath, 'utf8'));
      // isEntry só vale booleano true: "false"/1/[] (truthy) fingia a
      // entrada index.html apontando p/ chunk mínimo e o grafo inicial
      // subcontava o resto de dist/assets, aprovando até --exigir.
      // Sem entrada de verdade, cai p/ soma conservadora rotulada.
      const entradas = Object.entries(manifest).filter(([, v]) => v?.isEntry === true);
      const entrada = entradas.find(([chave]) => chave === 'index.html')
        ?? entradas.find(([chave]) => /(^|\/)index\.html$/.test(chave));
      if (entrada) {
        // Grafo incompleto não mede: import sem chave no manifest,
        // file ausente de dist/assets ou imports malformado fazia o
        // chunk sumir da conta (inicial 0 B aprovando até --exigir).
        // Manifest quebrado cai p/ soma conservadora, como o ilegível.
        const porNome = new Map(arquivos.map((a) => [a.nome, a]));
        const vistos = new Set();
        const coletados = new Set();
        let completo = true;
        const visitar = (chave) => {
          if (!completo || vistos.has(chave)) return;
          const no = manifest[chave];
          // file tem de ser exatamente assets/<caminho medido>: casar
          // só pelo basename contava arquivo homônimo de outra pasta
          // e arquivo ausente virava 0 em silêncio. Subpasta vale (o
          // inventário é recursivo); segmento ./../vazio ou barra
          // invertida não é caminho que o Vite grava — incompleto.
          const nome = typeof no?.file === 'string' && no.file.startsWith('assets/')
            ? no.file.slice('assets/'.length) : null;
          const arquivo = nome && !nome.includes('\\')
            && nome.split('/').every((s) => s && s !== '.' && s !== '..')
            ? porNome.get(nome) : undefined;
          if (!arquivo || (no.imports !== undefined
              && (!Array.isArray(no.imports)
                || no.imports.some((imp) => typeof imp !== 'string')))) {
            completo = false;
            return;
          }
          vistos.add(chave);
          coletados.add(arquivo);
          for (const imp of no.imports ?? []) visitar(imp);
        };
        visitar(entrada[0]);
        if (completo && coletados.size) {
          inicial = [...coletados];
          metodo = 'manifest-vite-grafo-inicial';
        } else {
          metodo = 'soma-dist-assets-manifest-incompleto';
        }
      }
    } catch { metodo = 'soma-dist-assets-manifest-incompleto'; }
  }
  if (!inicial) inicial = arquivos;
  // Rapier pode vir partido em mais de um chunk: pegar só o primeiro
  // /rapier/i media o teto do Rapier pelo pedaço menor e o resto
  // escapava dos dois tetos na conta declarada (sonda 18/12:
  // rapier-a 1 kB + rapier-b 500 kB reportava rapierGzip do a).
  // Todos os chunks rapier somam no teto próprio e saem do inicial.
  const rapier = arquivos.filter((a) => /rapier/i.test(a.nome));
  const inicialSemRapier = inicial.filter((a) => !rapier.includes(a));
  return {
    metodo,
    arquivos,
    inicialGzipBytes: inicialSemRapier.reduce((s, a) => s + a.gzipBytes, 0),
    inicialBytes: inicialSemRapier.reduce((s, a) => s + a.bytes, 0),
    rapierGzipBytes: rapier.length
      ? rapier.reduce((s, a) => s + a.gzipBytes, 0) : null,
    rapierChunk: rapier.length ? rapier.map((a) => a.nome).join('+') : null,
  };
}

// Argumentos fail-closed (mesma regra do agregador): opção
// desconhecida/duplicada/valor vazio é erro de uso nomeado — typo
// "--exigirr" era ignorado e o gate acima do teto saía 0 como aviso,
// fingindo conferência. Puro p/ regressão sem spawn.
export function analisarArgsChunk(args) {
  const opcoes = { exigir: false, dist: null, tetoInicial: null };
  const vistas = new Set();
  const unica = (flag) => {
    if (vistas.has(flag)) throw new Error(`${flag} duplicado (esperado no máximo um)`);
    vistas.add(flag);
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--exigir') { unica(arg); opcoes.exigir = true; continue; }
    const m = /^--(dist|teto-inicial)(?:=(.*))?$/.exec(arg);
    if (!m) throw new Error(`opção desconhecida: ${arg} (esperado --exigir, --dist <dir>, --teto-inicial <bytes>)`);
    const flag = `--${m[1]}`;
    unica(flag);
    let valor = m[2];
    if (valor === undefined) {
      valor = args[i + 1];
      if (valor === undefined || valor.startsWith('--')) throw new Error(`${flag} exige um valor`);
      i++;
    }
    if (valor === '') throw new Error(`${flag} exige um valor não vazio`);
    if (m[1] === 'dist') opcoes.dist = valor;
    else {
      if (!(Number.isFinite(Number(valor)) && Number(valor) > 0)) {
        throw new Error(`--teto-inicial inválido: ${valor} (bytes > 0)`);
      }
      opcoes.tetoInicial = Number(valor);
    }
  }
  return opcoes;
}

function main() {
  let opcoes;
  try {
    opcoes = analisarArgsChunk(process.argv.slice(2));
  } catch (erro) {
    console.log(JSON.stringify({ schema: 'boas/chunk-budget-v1', ok: false, approved: false, erro: erro.message }, null, 2));
    return 2;
  }
  const { exigir } = opcoes;
  const distDir = opcoes.dist ? resolve(process.cwd(), opcoes.dist) : join(LAB, 'dist');
  const medido = medirChunks(distDir);
  if (!medido) {
    console.log(JSON.stringify({
      schema: 'boas/chunk-budget-v1', ok: false, approved: false,
      erro: `dist/assets ausente ou sem .js em ${distDir} (rodar npm run build antes)`,
    }, null, 2));
    return 2;
  }
  const tetoInicial = opcoes.tetoInicial !== null
    ? { valor: opcoes.tetoInicial, origem: 'override-cli', calibrado: true }
    : ORCAMENTO_V1.chunk.inicialGzipBytesMax;
  const tetoRapier = ORCAMENTO_V1.chunk.rapierGzipBytesMax;
  const falhas = [];
  const avisos = [];
  const conferir = (rotulo, valor, teto) => {
    if (valor === null) { avisos.push(`${rotulo}: sem chunk próprio ainda (Fase C), só registro`); return; }
    if (valor <= teto.valor) return;
    const msg = `${rotulo}: gzip ${valor} B > teto ${teto.valor} B (origem ${teto.origem})`;
    if (exigir || teto.calibrado) falhas.push(msg);
    else avisos.push(`${msg} — teto proposto, aviso até calibrar/Fase C`);
  };
  conferir('chunk inicial (sem Rapier)', medido.inicialGzipBytes, tetoInicial);
  conferir(`chunk rapier (${medido.rapierChunk ?? 'ausente'})`, medido.rapierGzipBytes, tetoRapier);
  const ok = falhas.length === 0;
  console.log(JSON.stringify({
    schema: 'boas/chunk-budget-v1', ok, approved: false, exigir,
    dist: distDir, ...medido,
    tetos: { inicialGzipBytesMax: tetoInicial, rapierGzipBytesMax: tetoRapier },
    falhas, avisos,
  }, null, 2));
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
