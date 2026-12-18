// Validador puro do manifesto de smokes (onda 3, nº 17).
// Manifesto e pasta nunca divergem em silêncio: smoke/prova/passe novo
// sem entrada reprova aqui (e no test-manifesto-smokes.mjs do agregador,
// logo no npm run test e na CI). Uso: node scripts/validar-manifesto.mjs
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { declaracoesVencidas, declaracoesOrfas, ehScriptMjs } from './run-tests-core.mjs';
import { parseJsonEstrito } from './gerar-notices.mjs';

// Leitura do manifesto versionado pelo parser estrito SSOT: com
// JSON.parse cru, "estado":"vigente","estado":"historico" fazia a
// última vencer e a entrada pulava comando/portas/ci/revisar_em do
// vigente sem reprovar (sonda 18/12) — aposentadoria silenciosa do
// smoke. Chave duplicada/overflow reprovam nomeados na leitura.
export function lerManifesto(texto) {
  return parseJsonEstrito(texto);
}

export const ESTADOS = ['vigente', 'historico', 'substituido-por', 'bloqueado-dado'];

// Script vivo governado pelo manifesto (test-*.mjs é do agregador;
// *-core.mjs é núcleo puro, não entrypoint vivo).
export function ehVivo(nome) {
  // Caixa não esconde script vivo: SMOKE-x.MJS roda no Node igual e
  // escapava do inventário (filtro .mjs minúsculo) e da declaração
  // (entrada .MJS era "malformada"). Prefixo/extensão insensíveis;
  // o nome declarado segue exato, como está na pasta.
  if (typeof nome !== 'string' || /-core\.mjs$/i.test(nome)) return false;
  return /^(smoke-|prova-|passe-|runtime-smoke|bench-)/i.test(nome) || nome.toLowerCase() === 'gates-coast.mjs';
}

// Comando vigente tem de executar o arquivo declarado, na forma que o
// manifesto real usa: env opcional (NOME=valor) + `node
// scripts/<arquivo>` + argumentos simples. Só conter o nome passava
// `echo smoke-a.mjs`, `true # smoke-a.mjs`, `node
// scripts/smoke-a.mjs.bak` e `node outro/smoke-a.mjs` (sonda 18/12) —
// comando "reproduzível" que não roda a prova nenhuma. Operador de
// shell (; & | < > ` $) também reprova: encadear `; true` depois do
// smoke mascararia o exit da prova ao copiar o comando. Env que troca
// o interpretador ou injeta código/config (PATH/NODE_*/LD_*/DYLD_*/
// GIT_CONFIG_*, mesma régua dos workflows) idem: LD_AUDIT=stub.so e
// GIT_CONFIG_PARAMETERS=… passavam e o comando copiado carregava
// código do repo antes do main / trocava filter/hooks do git que o
// smoke invoca (sonda 18/12).
export function comandoReproduzivel(comando, arquivo) {
  if (typeof comando !== 'string' || typeof arquivo !== 'string') return false;
  const escapado = arquivo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const token = '[^\\s;&|<>`$\\\\]+';
  const forma = new RegExp(
    `^(?:[A-Za-z_][A-Za-z0-9_]*=${token} )*node scripts/${escapado}(?: ${token})*$`,
  );
  if (!forma.test(comando)) return false;
  let resto = comando;
  for (let m = /^([A-Za-z_][A-Za-z0-9_]*)=[^\s]+ /.exec(resto); m; m = /^([A-Za-z_][A-Za-z0-9_]*)=[^\s]+ /.exec(resto)) {
    if (/^(PATH|NODE_.*|LD_.*|DYLD_.*|GIT_CONFIG_.*)$/.test(m[1])) return false;
    resto = resto.slice(m[0].length);
  }
  return true;
}

// Retorna lista de erros nomeados (vazia = válido). Puro: recebe o
// manifesto parseado e os nomes de arquivos da pasta.
// conferirOrfas só com a pasta real: fixture sintética não tem os
// pesados/declarados do agregador e não deve reprovar por eles.
export function validarManifesto(manifesto, arquivos, { hoje, conferirOrfas = false } = {}) {
  const erros = [];
  if (manifesto?.schema !== 'boas/manifesto-smokes-v1') {
    erros.push(`schema esperado boas/manifesto-smokes-v1, veio ${manifesto?.schema ?? '(ausente)'}`);
  }
  const entradas = manifesto?.entradas;
  if (!Array.isArray(entradas)) return [...erros, 'entradas ausente ou não é lista'];

  const vivos = arquivos.filter(ehVivo).sort();
  const porArquivo = new Map();
  const texto = (v) => typeof v === 'string' && v.trim().length > 0;
  const dataIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
    && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  const diaHoje = typeof hoje === 'string' ? hoje : new Date().toISOString().slice(0, 10);
  for (const e of entradas) {
    // Entrada malformada reprova nomeada, nunca lança (stack solta no
    // validador esconde qual entrada quebrou) nem passa por truthiness.
    if (!e || typeof e !== 'object' || !texto(e.arquivo) || !ehScriptMjs(e.arquivo)) {
      erros.push(`entrada malformada no manifesto (arquivo .mjs ausente): ${JSON.stringify(e)?.slice(0, 120)}`);
      continue;
    }
    if (porArquivo.has(e.arquivo)) erros.push(`${e.arquivo}: entrada duplicada no manifesto`);
    porArquivo.set(e.arquivo, e);
    if (!arquivos.includes(e.arquivo)) erros.push(`${e.arquivo}: entrada no manifesto sem arquivo na pasta (fantasma)`);
    if (!ESTADOS.includes(e.estado)) erros.push(`${e.arquivo}: estado inválido "${e.estado}" (esperado ${ESTADOS.join(' | ')})`);
    if (!texto(e.sistema)) erros.push(`${e.arquivo}: sistema ausente`);
    if (!texto(e.prova)) erros.push(`${e.arquivo}: prova (o que afirma, 1 frase) ausente`);
    // revisar_em presente tem de ser data real; vigente/bloqueado com
    // revisão vencida reprova como as declarações do agregador —
    // "2020-01-01"/"banana" passava e a revisão nunca acontecia.
    if (e.revisar_em != null && !dataIso(e.revisar_em)) {
      erros.push(`${e.arquivo}: revisar_em inválido "${e.revisar_em}" (esperado AAAA-MM-DD)`);
    } else if (e.revisar_em && ['vigente', 'bloqueado-dado'].includes(e.estado) && e.revisar_em < diaHoje) {
      erros.push(`${e.arquivo}: revisar_em vencido em ${e.revisar_em} — renovar com motivo ou aposentar`);
    }
    if (e.ultima_execucao != null) {
      const u = e.ultima_execucao;
      const valida = u === 'desconhecida' || dataIso(u)
        || (u && typeof u === 'object' && dataIso(u.quando) && texto(u.onde) && texto(u.resultado));
      if (!valida) erros.push(`${e.arquivo}: ultima_execucao inválida (esperado "desconhecida", AAAA-MM-DD ou {quando, onde, resultado})`);
      // Execução é fato passado: data futura ("2999-01-01" com resultado
      // "verde") passava e fabricava a prova que o campo existe para
      // não inventar — vigente sem ultima_execucao reprova, mas com
      // execução no futuro aprovava.
      const quando = typeof u === 'string' ? u : u?.quando;
      if (valida && dataIso(quando) && quando > diaHoje) {
        erros.push(`${e.arquivo}: ultima_execucao no futuro (${quando} > ${diaHoje}) — execução ainda não aconteceu; use "desconhecida" declarada, não invente data`);
      }
    }
  }
  for (const vivo of vivos) {
    if (!porArquivo.has(vivo)) erros.push(`${vivo}: script vivo sem entrada no manifesto (smoke novo exige entrada)`);
  }

  const portasVigentes = new Map();
  for (const e of entradas) {
    if (!e || typeof e !== 'object' || !texto(e.arquivo)) continue;
    if (e.estado === 'vigente') {
      if (!comandoReproduzivel(e.comando, e.arquivo)) erros.push(`${e.arquivo}: vigente sem comando reproduzível executando o arquivo (esperado [NOME=valor ]node scripts/${e.arquivo}[ argumentos])`);
      if (!['windows', 'linux', 'ambas'].includes(e.plataforma)) erros.push(`${e.arquivo}: vigente sem plataforma (windows|linux|ambas)`);
      if (!Array.isArray(e.precisa) || e.precisa.some((p) => !texto(p))) erros.push(`${e.arquivo}: vigente sem lista "precisa" de textos`);
      if (typeof e.ci !== 'boolean') erros.push(`${e.arquivo}: vigente sem campo ci (boolean)`);
      if (e.ci === false && !texto(e.ci_motivo)) erros.push(`${e.arquivo}: ci=false sem ci_motivo`);
      // ci=true é cobertura declarada, não intenção: nenhum workflow
      // executa smoke vivo hoje (validate-runtime.yml só roda check,
      // agregador e este validador; README: cada vigente ci=false +
      // motivo). Aceitar ci=true — inclusive plataforma windows num
      // runner ubuntu — fabricava prova de CI que nunca roda (sonda
      // 18/12). Ligar um vigente na CI exige o passo no workflow e
      // atualizar este contrato no mesmo ciclo, não só o manifesto.
      if (e.ci === true) erros.push(`${e.arquivo}: ci=true sem workflow que execute o smoke (nenhum workflow roda smoke vivo; declare ci=false + ci_motivo ou ligue na CI e atualize o validador)`);
      if (!e.ultima_execucao) erros.push(`${e.arquivo}: vigente sem ultima_execucao (use "desconhecida" declarada, não invente data)`);
      if (!e.revisar_em) erros.push(`${e.arquivo}: vigente sem revisar_em`);
      // Porta tem de ser porta: "abc"/99999/5173.5 passava e a colisão
      // conferida era entre valores que nenhum smoke consegue abrir.
      if (e.portas != null) {
        if (typeof e.portas !== 'object' || Array.isArray(e.portas)) {
          erros.push(`${e.arquivo}: portas inválido (esperado objeto {vite?, cdp?, compartilhadas?})`);
        } else {
          // Chave desconhecida é typo que escapa da faixa/colisão:
          // {vites:99999} passava e nenhum smoke abria na porta declarada.
          for (const chave of Object.keys(e.portas)) {
            if (!['vite', 'cdp', 'compartilhadas'].includes(chave)) {
              erros.push(`${e.arquivo}: portas.${chave} desconhecida (esperado vite|cdp|compartilhadas)`);
            }
          }
          if (e.portas.vite == null && e.portas.cdp == null) {
            erros.push(`${e.arquivo}: portas sem vite nem cdp (use null para smoke sem porta)`);
          }
          if (e.portas.compartilhadas != null && typeof e.portas.compartilhadas !== 'boolean') {
            erros.push(`${e.arquivo}: portas.compartilhadas inválido (esperado boolean)`);
          }
          for (const tipo of ['vite', 'cdp']) {
            const porta = e.portas[tipo];
            if (porta != null && (!Number.isInteger(porta) || porta < 1 || porta > 65535)) {
              erros.push(`${e.arquivo}: porta ${tipo} inválida "${porta}" (esperado inteiro 1-65535)`);
            }
          }
        }
      }
      // Porta TCP é namespace numérico único: vite de um vigente na
      // mesma porta que o cdp de outro (ou vite=cdp na própria
      // entrada) colide igual, embora a chave antiga tipo:porta não
      // visse. Compartilhadas:true só isenta o mesmo papel já de pé
      // (vite compartilhado com vite compartilhado); porta própria
      // sobre a compartilhada também colide — o smoke próprio tentaria
      // subir servidor onde o compartilhado já espera um de pé.
      if (e.portas && typeof e.portas === 'object' && !Array.isArray(e.portas)) {
        for (const tipo of ['vite', 'cdp']) {
          const porta = e.portas[tipo];
          if (!Number.isInteger(porta) || porta < 1 || porta > 65535) continue;
          const ocupante = portasVigentes.get(porta);
          const compartilhada = e.portas.compartilhadas === true;
          if (!ocupante) {
            portasVigentes.set(porta, { arquivo: e.arquivo, tipo, compartilhada });
          } else if (!(ocupante.compartilhada && compartilhada && ocupante.tipo === tipo && ocupante.arquivo !== e.arquivo)) {
            erros.push(`${e.arquivo}: porta ${tipo} ${porta} colide com ${ocupante.tipo} de vigente ${ocupante.arquivo}`);
          }
        }
      }
    }
    if (e.estado === 'substituido-por') {
      const sucessor = porArquivo.get(e.substituido_por);
      if (!e.substituido_por) erros.push(`${e.arquivo}: substituido-por sem substituido_por`);
      else if (!sucessor) erros.push(`${e.arquivo}: sucessor ${e.substituido_por} não está no manifesto`);
      else if (sucessor.estado !== 'vigente') erros.push(`${e.arquivo}: sucessor ${e.substituido_por} não está vigente (está ${sucessor.estado})`);
    }
    if (e.estado === 'bloqueado-dado') {
      if (!texto(e.motivo)) erros.push(`${e.arquivo}: bloqueado-dado sem motivo`);
      if (!texto(e.dono)) erros.push(`${e.arquivo}: bloqueado-dado sem dono`);
      if (!e.revisar_em) erros.push(`${e.arquivo}: bloqueado-dado sem revisar_em`);
    }
  }

  for (const o of conferirOrfas ? declaracoesOrfas(arquivos) : []) {
    erros.push(`${o.nome}: declaração órfã em ${o.origem} (run-tests-core.mjs) sem arquivo na pasta — renomear pesado/declarado exige atualizar a declaração`);
  }
  for (const v of declaracoesVencidas(hoje)) {
    erros.push(`${v.nome}: declaração (vermelho conhecido/bloqueado-dado) com revisar_em vencido em ${v.revisar_em} — renovar com motivo ou remover`);
  }
  return erros;
}

export function contagemPorEstado(manifesto) {
  const contagem = Object.fromEntries(ESTADOS.map((e) => [e, 0]));
  // Roda no main() antes de imprimir os erros nomeados: manifesto
  // malformado (sem entradas, entrada null) lançava stack aqui e os
  // erros de validarManifesto nunca apareciam. `in` ainda casava
  // 'constructor' herdado e gravava NaN na contagem.
  const entradas = Array.isArray(manifesto?.entradas) ? manifesto.entradas : [];
  for (const e of entradas) if (ESTADOS.includes(e?.estado)) contagem[e.estado]++;
  return contagem;
}

async function main() {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const manifesto = lerManifesto(await readFile(resolve(aqui, 'manifesto-smokes.json'), 'utf8'));
  const arquivos = (await readdir(aqui)).filter(ehScriptMjs);
  const erros = validarManifesto(manifesto, arquivos, { conferirOrfas: true });
  const c = contagemPorEstado(manifesto);
  console.log(
    `Manifesto de smokes: ${Array.isArray(manifesto?.entradas) ? manifesto.entradas.length : 0} entrada(s) — ` +
      `${c.vigente} vigente(s), ${c.historico} histórico(s), ` +
      `${c['substituido-por']} substituído(s), ${c['bloqueado-dado']} bloqueado(s)-dado.`,
  );
  if (erros.length) {
    for (const erro of erros) console.error(`  ERRO: ${erro}`);
    return 1;
  }
  console.log('Manifesto e pasta conferem; nenhum vigente sem comando/porta/plataforma.');
  return 0;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main()
    .then((codigo) => { process.exitCode = codigo; })
    .catch((erro) => { console.error(`validar-manifesto: ${erro.message}`); process.exitCode = 2; });
}
