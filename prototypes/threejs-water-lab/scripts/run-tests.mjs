// Agregador de testes JS do lab Three.js (onda 1, tarefa 3 — 17/12/2026).
//
// Descobre os test-*.mjs desta pasta e roda cada um como processo filho
// (`node scripts/test-<nome>.mjs`, cwd = raiz do lab, como na execução
// manual), com timeout por teste. Exit 0 do filho = verde; exit != 0 =
// vermelho de assert/erro; estourar o timeout do agregador é TIMEOUT,
// categoria separada (timeout de lote não é vermelho de assert, mas é
// reportado e reprova o lote — nunca é escondido).
//
// Vermelho conhecido declarado: test-authored-runtime-escala.mjs estoura o
// teto interno de 20 s do recorte (33,6 s sob CPU 100% na r11; assert não
// afrouxado de propósito). Se ele falhar por assert, o agregador o reporta
// como VERMELHO CONHECIDO, em destaque no sumário, e isso sozinho não torna
// o exit code != 0 — é o equivalente a um xfail declarado, para o próximo
// vermelho real não passar despercebido no meio de um lote sempre vermelho.
// Se ele passar, o sumário avisa para conferir se não foi skip por dado
// ausente antes de aposentar a declaração. Se ele estourar o timeout do
// agregador, conta como TIMEOUT e reprova o lote (o assert nem falou).
//
// Uso:
//   npm run test                          roda todos os test-*.mjs
//   node scripts/run-tests.mjs <trecho>   roda só os que casam o trecho
//   node scripts/run-tests.mjs --list     lista os testes descobertos
//   npm run check:all                     Python (raiz) + testes JS + check
//                                         (validate + build), num comando só
//
// Opções: --timeout=<s> (padrão 120), --timeout-pesado=<s> (padrão 600,
// para os pesados de simulação nomeados abaixo), --paralelo=<n> (padrão 1;
// paralelizar distorce testes com teto de tempo, como o vermelho conhecido).
// Variáveis equivalentes: BOAS_TEST_TIMEOUT_S, BOAS_TEST_TIMEOUT_PESADO_S.

import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const raizLab = resolve(aqui, '..');
const raizRepo = resolve(raizLab, '..', '..');

// Testes pesados de simulação: pedem teto bem acima de 45 s sob carga
// (scripts/README.md). Timeout de lote neles não é vermelho de assert.
// Os cinco primeiros são os nomeados no README; os demais entraram pela
// medição do agregador na VM em 17/12/2026 (todos acima de 20 s na suíte
// sequencial; test-skip-fase-veicular estourou o teto padrão de 120 s e
// test-espera-maxima-recall chegou a 117,6 s).
const PESADOS = new Set([
  'test-authored-runtime-escala.mjs',
  'test-deadlock-600s.mjs',
  'test-overlap-dt-variavel.mjs',
  'test-verde-veicular-sob-demanda.mjs',
  'test-viagem-od-ia.mjs',
  'test-carro-cede-pedestre.mjs',
  'test-clearance-semaforo.mjs',
  'test-espera-maxima-recall.mjs',
  'test-fase-ped-sob-demanda.mjs',
  'test-gargalo-fase-ped.mjs',
  'test-headway-fila.mjs',
  'test-platoon-aproximacao.mjs',
  'test-rotas-ia.mjs',
  'test-signal-nodes-runtime.mjs',
  'test-skip-fase-veicular.mjs',
]);

// Vermelhos conhecidos declarados: nome -> motivo. Não afrouxar o assert do
// teste; quando o motivo sumir, remover a entrada daqui.
const VERMELHOS_CONHECIDOS = new Map([
  [
    'test-authored-runtime-escala.mjs',
    'recorte da rede inteira estoura o teto interno de 20 s ' +
      '(33,6 s sob CPU 100% na r11); assert não afrouxado; ' +
      'runtime usa recorte pré-baked; sem mvp-network.json no clone ele ' +
      'pula a rede inteira e sai 0, o que não aposenta esta declaração',
  ],
]);

function analisarArgs(argv) {
  const opcoes = {
    checkAll: false,
    listar: false,
    filtros: [],
    timeoutS: Number(process.env.BOAS_TEST_TIMEOUT_S) || 120,
    timeoutPesadoS: Number(process.env.BOAS_TEST_TIMEOUT_PESADO_S) || 600,
    timeoutPythonS: 1800,
    paralelo: 1,
  };
  for (const arg of argv) {
    if (arg === '--check-all') opcoes.checkAll = true;
    else if (arg === '--list' || arg === '--listar') opcoes.listar = true;
    else if (arg === '--help' || arg === '-h') opcoes.ajuda = true;
    else if (arg.startsWith('--timeout-pesado=')) opcoes.timeoutPesadoS = Number(arg.slice(17));
    else if (arg.startsWith('--timeout-python=')) opcoes.timeoutPythonS = Number(arg.slice(17));
    else if (arg.startsWith('--timeout=')) opcoes.timeoutS = Number(arg.slice(10));
    else if (arg.startsWith('--paralelo=')) opcoes.paralelo = Math.max(1, Number(arg.slice(11)) || 1);
    else if (arg.startsWith('--')) throw new Error(`opção desconhecida: ${arg} (veja --help)`);
    else opcoes.filtros.push(arg);
  }
  for (const chave of ['timeoutS', 'timeoutPesadoS', 'timeoutPythonS']) {
    if (!Number.isFinite(opcoes[chave]) || opcoes[chave] <= 0) {
      throw new Error(`timeout inválido em ${chave}: ${opcoes[chave]}`);
    }
  }
  return opcoes;
}

const AJUDA = `Agregador de testes JS — Bay of All Saints (lab Three.js)

  node scripts/run-tests.mjs [trecho...]   roda os test-*.mjs que casam
  node scripts/run-tests.mjs --list        lista os testes descobertos
  node scripts/run-tests.mjs --check-all   Python + testes JS + validate/build

Opções: --timeout=<s> (120), --timeout-pesado=<s> (600),
        --timeout-python=<s> (1800), --paralelo=<n> (1)

Exit code: 0 se tudo verde (vermelho conhecido declarado não reprova
sozinho, mas é reportado); 1 se houver falha inesperada, timeout ou
etapa do check:all reprovada; 2 em erro de uso/descoberta.`;

function formatarDuracao(ms) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1).replace('.', ',')} s`;
  const min = Math.floor(s / 60);
  const resto = (s - min * 60).toFixed(1).replace('.', ',');
  return `${min} min ${resto} s`;
}

// Roda um comando capturando a saída, com timeout (SIGTERM e, após 5 s,
// SIGKILL). Resolve sempre; nunca rejeita por exit != 0 do filho.
function executar(comando, args, { cwd, timeoutS }) {
  return new Promise((resolvePromise) => {
    const inicio = Date.now();
    let filho;
    try {
      filho = spawn(comando, args, { cwd, windowsHide: true });
    } catch (erro) {
      resolvePromise({ codigo: null, sinal: null, timeout: false, erroSpawn: erro, saida: '', ms: 0 });
      return;
    }
    let saida = '';
    let estourou = false;
    let timerMorte = null;
    const timer = setTimeout(() => {
      estourou = true;
      filho.kill('SIGTERM');
      timerMorte = setTimeout(() => filho.kill('SIGKILL'), 5000);
    }, timeoutS * 1000);
    const acumular = (trecho) => {
      saida += trecho;
      // Mantém só o rabo: o sumário mostra as últimas linhas da falha.
      if (saida.length > 200_000) saida = saida.slice(-100_000);
    };
    filho.stdout?.on('data', acumular);
    filho.stderr?.on('data', acumular);
    filho.on('error', (erro) => {
      clearTimeout(timer);
      if (timerMorte) clearTimeout(timerMorte);
      resolvePromise({ codigo: null, sinal: null, timeout: estourou, erroSpawn: erro, saida, ms: Date.now() - inicio });
    });
    filho.on('close', (codigo, sinal) => {
      clearTimeout(timer);
      if (timerMorte) clearTimeout(timerMorte);
      resolvePromise({ codigo, sinal, timeout: estourou, erroSpawn: null, saida, ms: Date.now() - inicio });
    });
  });
}

function raboDaSaida(saida, linhas = 25) {
  const todas = saida.replace(/\s+$/, '').split('\n');
  const corte = todas.slice(-linhas);
  const prefixo = todas.length > linhas ? [`    … (${todas.length - linhas} linhas omitidas)`] : [];
  return [...prefixo, ...corte.map((linha) => `    ${linha}`)].join('\n');
}

async function descobrirTestes(filtros) {
  const entradas = await readdir(aqui);
  let testes = entradas.filter((nome) => /^test-.*\.mjs$/.test(nome)).sort();
  if (filtros.length > 0) {
    testes = testes.filter((nome) => filtros.some((filtro) => nome.includes(filtro)));
  }
  return testes;
}

async function rodarUmTeste(nome, opcoes) {
  const pesado = PESADOS.has(nome);
  const timeoutS = pesado ? opcoes.timeoutPesadoS : opcoes.timeoutS;
  const resultado = await executar(process.execPath, [resolve(aqui, nome)], {
    cwd: raizLab,
    timeoutS,
  });
  let categoria;
  if (resultado.timeout) categoria = 'timeout';
  else if (resultado.erroSpawn) categoria = 'erro';
  else if (resultado.codigo === 0) categoria = 'verde';
  else if (VERMELHOS_CONHECIDOS.has(nome)) categoria = 'vermelho-conhecido';
  else categoria = 'falha';
  return { nome, pesado, timeoutS, categoria, ...resultado };
}

function imprimirResultado(r) {
  const rotulos = {
    verde: 'ok      ',
    falha: 'FALHA   ',
    timeout: 'TIMEOUT ',
    erro: 'ERRO    ',
    'vermelho-conhecido': 'VERMELHO CONHECIDO',
  };
  const detalhe =
    r.categoria === 'timeout'
      ? ` (teto de ${r.timeoutS} s do agregador; não é vermelho de assert)`
      : r.categoria === 'falha' || r.categoria === 'vermelho-conhecido'
        ? ` (exit ${r.codigo}${r.sinal ? `, sinal ${r.sinal}` : ''})`
        : r.categoria === 'erro'
          ? ` (${r.erroSpawn?.message ?? 'erro ao iniciar'})`
          : '';
  console.log(`[${rotulos[r.categoria]}] ${r.nome} — ${formatarDuracao(r.ms)}${detalhe}`);
  if (r.categoria === 'vermelho-conhecido') {
    console.log(`    motivo declarado: ${VERMELHOS_CONHECIDOS.get(r.nome)}`);
  }
  if (r.categoria !== 'verde' && r.saida.trim()) {
    console.log(raboDaSaida(r.saida));
  }
}

async function rodarTestesJs(opcoes) {
  const testes = await descobrirTestes(opcoes.filtros);
  if (testes.length === 0) {
    console.error('Nenhum test-*.mjs encontrado' + (opcoes.filtros.length ? ` para o filtro: ${opcoes.filtros.join(', ')}` : ''));
    return { ok: false, codigoSaida: 2, resultados: [] };
  }
  console.log(
    `Testes JS: ${testes.length} arquivo(s) test-*.mjs, timeout de ${opcoes.timeoutS} s ` +
      `(${opcoes.timeoutPesadoS} s nos ${[...PESADOS].filter((n) => testes.includes(n)).length} pesados nomeados), ` +
      (opcoes.paralelo > 1 ? `paralelo=${opcoes.paralelo}` : 'sequencial'),
  );
  const inicio = Date.now();
  const resultados = [];
  if (opcoes.paralelo <= 1) {
    for (const nome of testes) {
      const r = await rodarUmTeste(nome, opcoes);
      resultados.push(r);
      imprimirResultado(r);
    }
  } else {
    let indice = 0;
    const trabalhadores = Array.from({ length: Math.min(opcoes.paralelo, testes.length) }, async () => {
      while (indice < testes.length) {
        const nome = testes[indice++];
        const r = await rodarUmTeste(nome, opcoes);
        resultados.push(r);
        imprimirResultado(r);
      }
    });
    await Promise.all(trabalhadores);
    resultados.sort((a, b) => a.nome.localeCompare(b.nome));
  }
  const totalMs = Date.now() - inicio;
  const contar = (categoria) => resultados.filter((r) => r.categoria === categoria);
  const verdes = contar('verde');
  const falhas = contar('falha');
  const timeouts = contar('timeout');
  const erros = contar('erro');
  const conhecidos = contar('vermelho-conhecido');
  console.log('');
  console.log(
    `Sumário JS: ${resultados.length} teste(s) em ${formatarDuracao(totalMs)} — ` +
      `${verdes.length} verde(s), ${falhas.length} falha(s), ${timeouts.length} timeout(s), ` +
      `${erros.length} erro(s) de execução, ${conhecidos.length} vermelho(s) conhecido(s) declarado(s).`,
  );
  for (const r of conhecidos) {
    console.log(`  vermelho conhecido: ${r.nome} — ${VERMELHOS_CONHECIDOS.get(r.nome)}`);
  }
  for (const nome of VERMELHOS_CONHECIDOS.keys()) {
    const r = resultados.find((item) => item.nome === nome);
    if (r && r.categoria === 'verde') {
      console.log(`  ATENÇÃO: ${nome} passou nesta máquina; antes de remover a declaração de vermelho conhecido, conferir se não foi skip por dado ausente (ex.: mvp-network.json fora do clone).`);
    }
  }
  const maisLentos = [...resultados].sort((a, b) => b.ms - a.ms).slice(0, 5);
  console.log(`  mais lentos: ${maisLentos.map((r) => `${r.nome} (${formatarDuracao(r.ms)})`).join('; ')}`);
  const ok = falhas.length === 0 && timeouts.length === 0 && erros.length === 0;
  if (ok && conhecidos.length > 0) {
    console.log('  exit 0: o(s) único(s) vermelho(s) é(são) o(s) conhecido(s) declarado(s) acima.');
  }
  return { ok, codigoSaida: ok ? 0 : 1, resultados, totalMs };
}

async function rodarEtapaPython(opcoes) {
  console.log('');
  console.log('Etapa Python: python -m unittest discover -s tests -p "test_*.py" (cwd = raiz do repo)');
  const args = ['-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py'];
  // python3 na VM/Linux; python no PC/Windows. Só cai para o segundo se o
  // primeiro nem existir (ENOENT), nunca para esconder falha de teste.
  let resultado = await executar('python3', args, { cwd: raizRepo, timeoutS: opcoes.timeoutPythonS });
  if (resultado.erroSpawn?.code === 'ENOENT') {
    resultado = await executar('python', args, { cwd: raizRepo, timeoutS: opcoes.timeoutPythonS });
  }
  const ok = !resultado.timeout && !resultado.erroSpawn && resultado.codigo === 0;
  console.log(
    `[${ok ? 'ok      ' : resultado.timeout ? 'TIMEOUT ' : 'FALHA   '}] testes Python — ${formatarDuracao(resultado.ms)}` +
      (ok ? '' : ` (exit ${resultado.codigo ?? '—'}${resultado.erroSpawn ? `, ${resultado.erroSpawn.message}` : ''})`),
  );
  if (resultado.saida.trim()) console.log(raboDaSaida(resultado.saida, ok ? 5 : 40));
  return { nome: 'Python (unittest)', ok, ms: resultado.ms };
}

async function rodarEtapaCheck(opcoes) {
  console.log('');
  console.log('Etapa build: npm run check (validate + vite build, cwd = raiz do lab)');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const resultado = await executar(npm, ['run', 'check'], { cwd: raizLab, timeoutS: opcoes.timeoutPythonS });
  const ok = !resultado.timeout && !resultado.erroSpawn && resultado.codigo === 0;
  console.log(
    `[${ok ? 'ok      ' : resultado.timeout ? 'TIMEOUT ' : 'FALHA   '}] npm run check — ${formatarDuracao(resultado.ms)}` +
      (ok ? '' : ` (exit ${resultado.codigo ?? '—'}${resultado.erroSpawn ? `, ${resultado.erroSpawn.message}` : ''})`),
  );
  if (!ok && resultado.saida.trim()) console.log(raboDaSaida(resultado.saida, 40));
  return { nome: 'validate + build (npm run check)', ok, ms: resultado.ms };
}

async function main() {
  const opcoes = analisarArgs(process.argv.slice(2));
  if (opcoes.ajuda) {
    console.log(AJUDA);
    return 0;
  }
  if (opcoes.listar) {
    const testes = await descobrirTestes(opcoes.filtros);
    for (const nome of testes) {
      const marcas = [
        PESADOS.has(nome) ? 'pesado' : null,
        VERMELHOS_CONHECIDOS.has(nome) ? 'vermelho conhecido' : null,
      ].filter(Boolean);
      console.log(nome + (marcas.length ? `  (${marcas.join('; ')})` : ''));
    }
    console.log(`${testes.length} teste(s) test-*.mjs`);
    return testes.length > 0 ? 0 : 2;
  }
  if (!opcoes.checkAll) {
    const { codigoSaida } = await rodarTestesJs(opcoes);
    return codigoSaida;
  }
  // check:all — roda as três etapas mesmo se uma reprovar, para o sumário
  // ser fiel; exit != 0 se qualquer etapa reprovar.
  const inicio = Date.now();
  const etapas = [];
  etapas.push(await rodarEtapaPython(opcoes));
  console.log('');
  const js = await rodarTestesJs(opcoes);
  etapas.push({ nome: 'testes JS (agregador)', ok: js.ok, ms: js.totalMs ?? 0 });
  etapas.push(await rodarEtapaCheck(opcoes));
  console.log('');
  console.log(`Sumário check:all em ${formatarDuracao(Date.now() - inicio)}:`);
  for (const etapa of etapas) {
    console.log(`  [${etapa.ok ? 'ok   ' : 'FALHA'}] ${etapa.nome} — ${formatarDuracao(etapa.ms)}`);
  }
  return etapas.every((etapa) => etapa.ok) ? 0 : 1;
}

main()
  .then((codigo) => {
    process.exitCode = codigo;
  })
  .catch((erro) => {
    console.error(`run-tests: ${erro.message}`);
    process.exitCode = 2;
  });
