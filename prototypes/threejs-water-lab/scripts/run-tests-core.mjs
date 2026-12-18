// Núcleo puro do agregador de testes JS (onda 3, nº 17): seleção, shard,
// categorização e declarações (vermelho conhecido / bloqueado-dado /
// pulado-dado). Sem I/O — run-tests.mjs é a casca; test-run-tests.mjs e
// validar-manifesto.mjs importam daqui (fonte única das declarações).

// Inventário insensível a caixa (mesma família do .JSON/.MD nos
// gatilhos): o Node roda test-x.MJS/TEST-x.mjs igual, mas a descoberta
// /^test-.*\.mjs$/ e o filtro endsWith('.mjs') do manifesto não os
// viam — teste/smoke com extensão ou prefixo em maiúscula escapava do
// agregador, do manifesto e ainda quebrava o resumo de CI, que
// rejeitava o nome no relatório. Extensão irmã idem: num pacote
// type:module o Node roda test-x.js igual (e test-x.cjs como CJS),
// mas a régua só-.mjs não descobria o teste, não exigia entrada do
// smoke-*.js no manifesto e o verde da CI não provava assert nenhum
// dele (sonda 18/12). Régua única: casca, manifesto e resumo
// importam daqui.
export function ehScriptNode(nome) {
  return typeof nome === 'string' && /\.(?:mjs|cjs|js)$/i.test(nome);
}

export function ehTesteAgregador(nome) {
  return typeof nome === 'string' && /^test-.*\.(?:mjs|cjs|js)$/i.test(nome);
}

// Testes pesados de simulação: teto de 600 s no agregador (medição VM
// 17/12/2026: todos > 20 s; test-skip-fase-veicular estourou 120 s).
export const PESADOS = new Set([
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

// Vermelho conhecido declarado: nome -> {motivo, assinatura, revisar_em}.
// A assinatura é o contrato estreito da falha esperada (correção C1):
// marcador estruturado emitido pelo teste só ao estourar aquele assert
// (grupo 1 = ms medido >= msMinimo) E a mensagem do assert. Sem os dois,
// a falha é falha normal — declaração por nome sozinho mascara regressão.
// revisar_em vencido reprova o validador do manifesto (antídoto de
// "esse sempre falha" virar paisagem).
export const VERMELHOS_CONHECIDOS = new Map([
  [
    'test-authored-runtime-escala.mjs',
    {
      motivo:
        'recorte da rede inteira estoura o teto interno de 20 s ' +
        '(33,6 s sob CPU 100% na r11, no PC; número não comparável a ' +
        'runner de CI); assert não afrouxado; runtime usa recorte ' +
        'pré-baked; sem mvp-network.json no clone ele pula a rede ' +
        'inteira e sai 0 (categoria pulado-dado), o que não aposenta ' +
        'esta declaração',
      marcador: /^BOAS-VERMELHO-CONHECIDO: recorte-escala ms=(\d+) teto-ms=20000$/m,
      msMinimo: 20000,
      trechoObrigatorio: 'recorte da rede inteira em segundos, nao minutos',
      // Skip por dado ausente: exit 0 com esta linha não é verde provado.
      trechoPuladoDado: 'rede inteira pulada',
      dono: 'frente ruas autorais',
      revisar_em: '2027-01-17',
    },
  ],
]);

// Bloqueado-dado declarado: teste que reprova em clone limpo só porque um
// dado gerado/ignorado não existe. Só vira bloqueado-dado se a falha for
// ENOENT exatamente do arquivo nomeado; qualquer outra falha reprova.
// Se o arquivo passar a existir e o teste passar, o sumário avisa que a
// declaração ficou obsoleta.
export const BLOQUEADOS_DADO = new Map([
  [
    'test-coast-core.mjs',
    {
      motivo:
        'lê public/data/official_surfaces.json (gerado, gitignored, ' +
        'ausente em clone limpo/CI); reprova por ENOENT, não por assert',
      arquivoAusente: 'official_surfaces.json',
      dono: 'frentes costa/dados (D1, pacote de runtime reproduzível)',
      condicaoRemocao:
        'quando official_surfaces.json for gerável em clone limpo ' +
        '(D1), remover esta entrada e o teste passa a reprovar de verdade',
      revisar_em: '2027-01-17',
    },
  ],
]);

export function assinaturaConfere(nome, saida) {
  const d = VERMELHOS_CONHECIDOS.get(nome);
  if (!d) return false;
  const texto = saida ?? '';
  if (!texto.includes(d.trechoObrigatorio)) return false;
  // Todas as ocorrências, não só a primeira: marcador precoce abaixo
  // do teto (linha de progresso/ruído no formato) seguido do marcador
  // real do assert reprovava a assinatura e o vermelho conhecido
  // virava falha nova (sonda 18/12: ms=1 antes de ms=25000).
  const global = new RegExp(d.marcador.source, `${d.marcador.flags.replace('g', '')}g`);
  for (const m of texto.matchAll(global)) {
    if (Number(m[1]) >= d.msMinimo) return true;
  }
  return false;
}

// ENOENT e arquivo nomeado na MESMA linha (a mensagem do fs): ENOENT
// de outro arquivo + menção ao dado em outra linha do log casava e
// mascarava regressão nova como bloqueado-dado declarado.
// O nome tem de ser o arquivo inteiro, não substring de outro:
// 'official_surfaces.json.bak', 'xofficial_surfaces.json' e
// 'official_surfaces.jsonXYZ' são arquivos diferentes e a ausência
// deles é falha normal, não o dado declarado. Caractere de nome de
// arquivo colado dos dois lados reprova; separador de caminho, aspa
// e fim de linha valem. A fronteira não é só ASCII: letra/dígito/
// marca Unicode colados ('éofficial_surfaces.json'), '@' vizinho,
// '+1' e '~' de backup de editor também são outro arquivo e a classe
// [A-Za-z0-9_.-] os mascarava como bloqueado-dado (sonda 18/12).
// Fonte única: bloqueadoDadoConfere e a coleta
// de declarações do agregador (run-tests.mjs) usam esta régua —
// substring solta na coleta enchia o balde do declarado com
// '.json.bak' e a linha real caía no truncamento.
export function enoentDeclaradoNaLinha(linha, arquivoAusente) {
  const escapado = arquivoAusente.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const nomeInteiro = new RegExp(
    `(?<![\\p{L}\\p{N}\\p{M}_.\\-+@~])${escapado}(?![\\p{L}\\p{N}\\p{M}_.\\-+@~])`, 'u',
  );
  return linha.includes('ENOENT') && nomeInteiro.test(linha);
}

export function bloqueadoDadoConfere(nome, saida) {
  const d = BLOQUEADOS_DADO.get(nome);
  if (!d) return false;
  return (saida ?? '').split('\n').some(
    (linha) => enoentDeclaradoNaLinha(linha, d.arquivoAusente),
  );
}

// Categorização pura de um resultado de filho. Timeout e erro de spawn
// nunca são vermelho conhecido/bloqueado: o assert nem falou.
// Marcador único de skip declarado (C3): teste que pula integração por
// dado/dependência ausente emite esta linha e sai 0; o agregador conta
// pulado-dado, nunca verde. Sem marcador, skip é verde disfarçado.
export const MARCADOR_PULADO = /^BOAS-PULADO: .+$/m;

export function categorizar(nome, resultado) {
  // Fronteira estrita, mesma régua do exit no resumoMarkdown (inteiro
  // ou null): codigo false/'1'/1.5/NaN casava a assinatura e virava
  // vermelho conhecido sem exit de verdade, timeout/erroSpawn
  // coagidos ('false') rebaixavam verde a timeout/erro, e resultado
  // null/saida não-texto lançava. Malformado é falha, nunca categoria
  // declarada nem verde.
  if (!resultado || typeof resultado !== 'object') return 'falha';
  if (resultado.timeout === true) return 'timeout';
  if (resultado.erroSpawn instanceof Error) return 'erro';
  // Crash (sinal) nunca casa assinatura/bloqueio/verde: marcador emitido
  // antes de um SIGSEGV/SIGKILL não é a falha declarada, é crash novo
  // disfarçado de vermelho conhecido. codigo null sem sinal idem.
  if (resultado.sinal || !Number.isInteger(resultado.codigo)) return 'falha';
  const saida = typeof resultado.saida === 'string' ? resultado.saida : '';
  if (resultado.codigo === 0) {
    const d = VERMELHOS_CONHECIDOS.get(nome);
    if (MARCADOR_PULADO.test(saida)) return 'pulado-dado';
    if (d?.trechoPuladoDado && saida.includes(d.trechoPuladoDado)) {
      return 'pulado-dado';
    }
    // Exit 0 mudo não prova assert nenhum: arquivo vazio/truncado a
    // comentário, ou return/process.exit(0) antes das asserções,
    // saía "verde" e inflava a contagem do lote (sonda 18/12:
    // categorizar com saida ''/'   ' devolvia verde). Todo teste
    // real imprime o sumário (131/131 com console no fim), então
    // silêncio é categoria própria que reprova, nunca verde.
    if (saida.trim() === '') return 'vazio';
    return 'verde';
  }
  if (assinaturaConfere(nome, saida)) return 'vermelho-conhecido';
  if (bloqueadoDadoConfere(nome, saida)) return 'bloqueado-dado';
  return 'falha';
}

// Seleção determinística: filtros por substring, --rapidos/--pesados e
// --shard=i/n (índice módulo n sobre a lista ordenada). Lança em uso
// inválido (casca traduz para exit 2).
export function selecionarTestes(todos, { filtros = [], rapidos = false, pesados = false, shard = null } = {}) {
  if (rapidos && pesados) throw new Error('--rapidos e --pesados são mutuamente exclusivos');
  // Filtro vazio casa substring em tudo: '' rodava o lote inteiro
  // fingindo seleção (erro de digitação virava suíte completa).
  if (filtros.some((f) => typeof f !== 'string' || f === '')) {
    throw new Error('filtro vazio inválido (esperado trecho do nome do teste)');
  }
  let lista = [...todos].sort();
  if (filtros.length) lista = lista.filter((n) => filtros.some((f) => n.includes(f)));
  if (rapidos) lista = lista.filter((n) => !PESADOS.has(n));
  if (pesados) lista = lista.filter((n) => PESADOS.has(n));
  if (shard) {
    const { i, n } = shard;
    if (!Number.isInteger(i) || !Number.isInteger(n) || n < 1 || i < 1 || i > n) {
      throw new Error(`--shard inválido: ${i}/${n} (esperado 1 <= i <= n)`);
    }
    // Denominador maior que a seleção é typo de matriz que perde
    // cobertura em silêncio: --pesados --shard=1/1000 sobre 15 pesados
    // rodava 1 teste e saía verde, e os shards 1..3 da CI cobririam
    // só 3 dos 15. Shard válido particiona a seleção: n <= tamanho.
    if (n > lista.length) {
      throw new Error(`--shard inválido: ${i}/${n} (denominador maior que a seleção de ${lista.length} teste(s))`);
    }
    lista = lista.filter((_, idx) => idx % n === i - 1);
  }
  return lista;
}

export function analisarShard(texto) {
  const m = /^(\d+)\/(\d+)$/.exec(texto ?? '');
  if (!m) throw new Error(`--shard inválido: ${texto} (esperado i/n, ex.: 1/3)`);
  const shard = { i: Number(m[1]), n: Number(m[2]) };
  // Dígitos demais viram float sem inteiro exato (1/999... -> 1e20):
  // reprova no parse, não só na seleção.
  if (!Number.isSafeInteger(shard.i) || !Number.isSafeInteger(shard.n)
      || shard.n < 1 || shard.i < 1 || shard.i > shard.n) {
    throw new Error(`--shard inválido: ${texto} (esperado 1 <= i <= n)`);
  }
  return shard;
}

// Declarações com revisar_em vencido (data ISO) em relação a `hoje`
// (Date ou 'AAAA-MM-DD'). Marco textual sem data não vence sozinho, mas
// as declarações atuais usam data de propósito.
// Declarações órfãs (C6): PESADOS/vermelho/bloqueado nomeando arquivo que
// não existe mais na pasta. Renomear um pesado o rebaixaria em silêncio
// ao teto de 120 s (flaky de timeout); declaração órfã reprova.
export function declaracoesOrfas(todos) {
  const existentes = new Set(todos);
  const orfas = [];
  for (const nome of PESADOS) {
    if (!existentes.has(nome)) orfas.push({ nome, origem: 'PESADOS' });
  }
  for (const nome of VERMELHOS_CONHECIDOS.keys()) {
    if (!existentes.has(nome)) orfas.push({ nome, origem: 'VERMELHOS_CONHECIDOS' });
  }
  for (const nome of BLOQUEADOS_DADO.keys()) {
    if (!existentes.has(nome)) orfas.push({ nome, origem: 'BLOQUEADOS_DADO' });
  }
  return orfas;
}

export function declaracoesVencidas(hoje = new Date()) {
  const dia = typeof hoje === 'string' ? hoje : hoje.toISOString().slice(0, 10);
  const vencidas = [];
  for (const [nome, d] of [...VERMELHOS_CONHECIDOS, ...BLOQUEADOS_DADO]) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d.revisar_em ?? '') && d.revisar_em < dia) {
      vencidas.push({ nome, revisar_em: d.revisar_em });
    }
  }
  return vencidas;
}

// Argumentos do agregador (C4/C5/C9): validação fail-closed e única
// para flag e env — valor inválido é erro de uso nomeando a origem,
// nunca padrão silencioso (quem investiga flaky precisa saber o teto
// real). --timeout-check é próprio: a etapa de build não reusa mais o
// teto do Python. Puro: env entra por parâmetro.
function numeroPositivo(valorBruto, origem) {
  const valor = Number(valorBruto);
  if (!Number.isFinite(valor) || valor <= 0 || valor > 86400) {
    throw new Error(`${origem} inválido: "${valorBruto}" (esperado número > 0 e <= 86400)`);
  }
  return valor;
}

function timeoutDeEnv(env, nome, padrao) {
  const bruto = env?.[nome];
  if (bruto === undefined || bruto === '') return padrao;
  return numeroPositivo(bruto, nome);
}

export function analisarArgsAgregador(argv, env = {}) {
  const opcoes = {
    checkAll: false, listar: false, filtros: [], rapidos: false,
    pesados: false, shard: null, json: null, ajuda: false,
    failFast: false,
    timeoutS: timeoutDeEnv(env, 'BOAS_TEST_TIMEOUT_S', 120),
    timeoutPesadoS: timeoutDeEnv(env, 'BOAS_TEST_TIMEOUT_PESADO_S', 600),
    timeoutPythonS: timeoutDeEnv(env, 'BOAS_TEST_TIMEOUT_PYTHON_S', 1800),
    timeoutCheckS: timeoutDeEnv(env, 'BOAS_TEST_TIMEOUT_CHECK_S', 1800),
    paralelo: 1,
  };
  // Flag duplicada é erro de uso nomeado (como --shard/--json já eram):
  // "--timeout=1 --timeout=999" valendo o último em silêncio faz quem
  // investiga flaky medir com teto diferente do que digitou primeiro.
  const vistas = new Set();
  const unica = (chave, arg) => {
    if (vistas.has(chave)) throw new Error(`${arg} duplicado (esperado no máximo um)`);
    vistas.add(chave);
  };
  for (const arg of argv) {
    if (arg === '--check-all') { unica('checkAll', arg); opcoes.checkAll = true; }
    else if (arg === '--list' || arg === '--listar') { unica('listar', arg); opcoes.listar = true; }
    else if (arg === '--rapidos') { unica('rapidos', arg); opcoes.rapidos = true; }
    else if (arg === '--pesados') { unica('pesados', arg); opcoes.pesados = true; }
    else if (arg === '--fail-fast') { unica('failFast', arg); opcoes.failFast = true; }
    else if (arg.startsWith('--shard=')) {
      if (opcoes.shard) throw new Error('--shard duplicado (esperado no máximo um)');
      opcoes.shard = analisarShard(arg.slice(8));
    } else if (arg.startsWith('--json=')) {
      if (opcoes.json) throw new Error('--json duplicado (esperado no máximo um)');
      opcoes.json = arg.slice(7);
      if (!opcoes.json) throw new Error('--json inválido: "" (esperado caminho do relatório)');
    }
    else if (arg === '--help' || arg === '-h') { unica('ajuda', '--help'); opcoes.ajuda = true; }
    else if (arg.startsWith('--timeout-pesado=')) { unica('timeoutPesadoS', '--timeout-pesado'); opcoes.timeoutPesadoS = numeroPositivo(arg.slice(17), '--timeout-pesado'); }
    else if (arg.startsWith('--timeout-python=')) { unica('timeoutPythonS', '--timeout-python'); opcoes.timeoutPythonS = numeroPositivo(arg.slice(17), '--timeout-python'); }
    else if (arg.startsWith('--timeout-check=')) { unica('timeoutCheckS', '--timeout-check'); opcoes.timeoutCheckS = numeroPositivo(arg.slice(16), '--timeout-check'); }
    else if (arg.startsWith('--timeout=')) { unica('timeoutS', '--timeout'); opcoes.timeoutS = numeroPositivo(arg.slice(10), '--timeout'); }
    else if (arg.startsWith('--paralelo=')) {
      unica('paralelo', '--paralelo');
      const bruto = arg.slice(11);
      const valor = Number(bruto);
      if (!Number.isInteger(valor) || valor < 1 || valor > 32) {
        throw new Error(`--paralelo inválido: "${bruto}" (esperado inteiro entre 1 e 32)`);
      }
      opcoes.paralelo = valor;
    } else if (arg.startsWith('--')) throw new Error(`opção desconhecida: ${arg} (veja --help)`);
    else if (arg === '') throw new Error('filtro vazio inválido (esperado trecho do nome do teste)');
    else opcoes.filtros.push(arg);
  }
  if (opcoes.rapidos && opcoes.pesados) throw new Error('--rapidos e --pesados são mutuamente exclusivos');
  // --list ganhava de --check-all em silêncio na casca: quem pediu o
  // lote inteiro recebia só a lista e exit 0.
  if (opcoes.listar && opcoes.checkAll) throw new Error('--list e --check-all são mutuamente exclusivos');
  return opcoes;
}

// Argumentos da etapa Python do check:all (fonte única p/ casca e
// teste). O -P é obrigatório: sem ele, o cwd (raiz do repo) entra à
// frente da stdlib e um unittest.py local não versionado sequestra
// a etapa, saindo 0 sem rodar teste nenhum (sonda 18/12) — a CI já
// roda `python -P -m unittest discover` pelo mesmo motivo.
export const ARGS_ETAPA_PYTHON = Object.freeze([
  '-P', '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py',
]);

// Veredito da etapa Python: exit 0 sozinho não prova teste nenhum —
// -P não ignora PYTHONPATH (unittest.py sombra por lá sai 0 mudo,
// sonda 18/12), discover sem teste sai 0 no Python 3.11 da CI
// ("Ran 0 tests ... OK"; o exit 5 é do 3.12+) e suíte inteira pulada
// idem. Mesma régua do "vazio" dos testes JS: só aprova com o sumário
// real do unittest — último "Ran N" (sumário precoce impresso por um
// teste não esconde o real), N >= 1, veredito OK depois dele e nem
// todos pulados. Fail-closed nomeado; caminho são inalterado.
export function vereditoEtapaPython(resultado) {
  if (!resultado || typeof resultado !== 'object') {
    return { ok: false, motivo: 'resultado da etapa Python malformado' };
  }
  if (resultado.timeout === true) return { ok: false, motivo: 'timeout da etapa Python' };
  if (resultado.erroSpawn instanceof Error) {
    return { ok: false, motivo: `erro ao iniciar o Python: ${resultado.erroSpawn.message}` };
  }
  if (resultado.codigo !== 0) {
    return { ok: false, motivo: `unittest saiu ${resultado.codigo ?? 'sem código'}${resultado.sinal ? ` (sinal ${resultado.sinal})` : ''}` };
  }
  const saida = typeof resultado.saida === 'string' ? resultado.saida : '';
  const sumarios = [...saida.matchAll(/^Ran (\d+) tests? in [0-9]+(?:\.[0-9]+)?s\r?$/gm)];
  const ultimo = sumarios.at(-1);
  if (!ultimo) {
    return { ok: false, motivo: 'exit 0 sem sumário "Ran N tests" do unittest (mudo não prova teste nenhum)' };
  }
  const rodados = Number(ultimo[1]);
  if (!Number.isSafeInteger(rodados) || rodados < 1) {
    return { ok: false, motivo: `unittest rodou ${ultimo[1]} teste(s): nenhum assert provado` };
  }
  const veredito = /^OK(?: \(([^)]*)\))?\r?$/m.exec(saida.slice(ultimo.index));
  if (!veredito) {
    return { ok: false, motivo: 'sem veredito OK do unittest depois do sumário' };
  }
  const pulados = Number(/\bskipped=(\d+)\b/.exec(veredito[1] ?? '')?.[1] ?? 0);
  if (pulados >= rodados) {
    return { ok: false, motivo: `todos os ${rodados} teste(s) Python pulados: nenhum assert provado` };
  }
  return { ok: true, rodados, pulados };
}

// Ordem do check:all (C5): sinal barato primeiro — validate/build,
// JS rápidos, JS pesados, Python por último. Com seleção explícita
// (filtro/--rapidos/--pesados/--shard/--json) a etapa JS é uma só,
// para não rodar seleção parcial duas vezes nem sobrescrever o JSON.
export function planoEtapasCheckAll(opcoes) {
  const selecaoExplicita = Boolean(
    opcoes.filtros?.length || opcoes.rapidos || opcoes.pesados || opcoes.shard || opcoes.json,
  );
  return selecaoExplicita
    ? ['check', 'js', 'python']
    : ['check', 'js-rapidos', 'js-pesados', 'python'];
}

// Relatório de tempos/categorias (artefato de CI). Sem saída dos filhos:
// log já está no console; JSON é para tempo, categoria e tendência.
// paralelo > 1 marca canonico:false (C7): tempo/categoria sob
// paralelismo não é comparável ao sequencial oficial.
export function montarRelatorio({ resultados, totalMs, selecao, paralelo = 1, quando = new Date().toISOString(), node = process.version }) {
  return {
    schema: 'boas/run-tests-v1',
    quando,
    node,
    selecao,
    paralelo,
    canonico: paralelo <= 1,
    totalMs: Math.round(totalMs),
    resultados: resultados.map((r) => ({
      nome: r.nome,
      categoria: r.categoria,
      pesado: Boolean(r.pesado),
      timeoutS: r.timeoutS,
      ms: Math.round(r.ms),
      exit: r.codigo ?? null,
    })),
  };
}

const ROTULOS_RESUMO = {
  verde: 'verde',
  falha: 'falha',
  timeout: 'timeout',
  erro: 'erro',
  'vermelho-conhecido': 'vermelho conhecido declarado',
  'bloqueado-dado': 'bloqueado por dado ausente declarado',
  'pulado-dado': 'pulado declarado por dado/dependência ausente (não é verde provado)',
  vazio: 'vazio (exit 0 sem saída: nenhum assert provado)',
};

// Markdown para $GITHUB_STEP_SUMMARY + linhas de ::warning (CI).
// Relatório malformado lança nomeado (ci-resumo traduz p/ exit 2):
// [null]/[{}] virava stack solta ou resumo "undefined/NaN" fingindo
// conferência — o JSON é artefato, não fonte confiável.
// selecao/node entram crus no markdown do $GITHUB_STEP_SUMMARY (e no
// stdout quando ele não existe): quebra de linha no JSON injetava
// comando de workflow (::error) e título falso no resumo do PR.
// Texto de resumo é linha única sem controle; metacaractere markdown/
// HTML é escapado na interpolação, não vira link/HTML no resumo.
const textoResumoValido = (valor, max) =>
  typeof valor === 'string' && valor.length > 0 && valor.length <= max
  && !/[\u0000-\u001f\u007f]/.test(valor);
// Tetos de sanidade do relatório (artefato, não fonte confiável):
// nome de 1 MB ecoava 1 MB no markdown e no ::warning, 200 mil
// resultados resumiam como conferência e ms/totalMs 1e308 imprimia
// "1e+305 s" (sonda 18/12). Reais: ~131 testes, nome de arquivo
// <= 255, ms por teste <= teto de timeout do agregador (86400 s +
// graça) e total muito abaixo de 1e12 ms — folga de sobra p/
// suíte maior em qualquer hardware, sem fingir medição impossível.
const RESULTADOS_RESUMO_MAX = 10_000;
const NOME_RESUMO_MAX = 255;
const MS_RESUMO_MAX = 100_000_000;
const TOTAL_MS_RESUMO_MAX = 1_000_000_000_000;
const escaparResumo = (valor) => valor.replace(/[\\`*_[\]<>]/g, '\\$&');

// Dado de comando de workflow (::error/::warning): o runner decodifica
// %25/%0D/%0A e trata cada linha como comando novo. Caminho e mensagem
// de erro crus no ci-resumo injetavam comando próprio — JSON malformado
// com "\n::error title=pwn::" entrava no snippet do erro do JSON.parse
// e saía como linha de comando no log da CI (sonda 18/12). Escapar %
// primeiro: "%0A" literal do dado não pode virar quebra ao decodificar.
export function escaparComandoWorkflow(valor) {
  return String(valor).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

export function resumoMarkdown(relatorio) {
  if (!relatorio || typeof relatorio !== 'object' || Array.isArray(relatorio)
      || !Array.isArray(relatorio.resultados) || relatorio.resultados.length === 0
      || relatorio.resultados.length > RESULTADOS_RESUMO_MAX
      || !Number.isFinite(relatorio.totalMs) || relatorio.totalMs < 0
      || relatorio.totalMs > TOTAL_MS_RESUMO_MAX
      || !textoResumoValido(relatorio.selecao, 200)
      || !textoResumoValido(relatorio.node, 50)
      // Schema v1 sempre grava paralelo+canonico juntos (montarRelatorio):
      // paralelo>1 sem canonico omitia o aviso NÃO-CANÔNICO e
      // canonico:false sem paralelo imprimia "paralelo=undefined".
      // Ausente/incoerente reprova, não vira sequencial presumido.
      || !Number.isInteger(relatorio.paralelo) || relatorio.paralelo < 1 || relatorio.paralelo > 32
      || typeof relatorio.canonico !== 'boolean'
      || relatorio.canonico !== (relatorio.paralelo <= 1)) {
    throw new Error('relatório inválido: esperado {selecao, node, totalMs finito, paralelo, canonico coerente, resultados[] não vazio}');
  }
  const vistos = new Set();
  for (const r of relatorio.resultados) {
    // Object.hasOwn, não `in`: 'constructor'/'toString'/'__proto__'
    // herdados do protótipo passavam como categoria e o resumo
    // imprimia a função nativa fingindo conferência.
    // exit tem de coerir com a categoria (schema v1 sempre o grava):
    // verde com exit 1 no JSON virava resumo verde no PR.
    const exitOk = r && (
      (['verde', 'pulado-dado', 'vazio'].includes(r.categoria) && r.exit === 0)
      || (['falha', 'vermelho-conhecido', 'bloqueado-dado'].includes(r.categoria)
        && Number.isInteger(r.exit) && r.exit !== 0)
      || (['timeout', 'erro'].includes(r.categoria)
        && (r.exit === null || Number.isInteger(r.exit)))
    );
    // Nome válido é exatamente o que a descoberta aceita (SSOT
    // ehTesteAgregador): o charset fechado antigo rejeitava no resumo
    // teste que o agregador tinha descoberto e rodado
    // (test-ponto.final.mjs/test-_x.mjs), quebrando o ci-resumo depois
    // da suíte. Controle segue fora (injetava linha/comando) e a
    // interpolação nos "mais lentos" escapa metacaractere markdown/
    // HTML, como selecao/node — link/HTML no nome não vira link/HTML.
    if (!r || !ehTesteAgregador(r.nome) || r.nome.length > NOME_RESUMO_MAX
        || /[\u0000-\u001f\u007f]/.test(r.nome)
        || vistos.has(r.nome)
        || !Object.hasOwn(ROTULOS_RESUMO, r.categoria ?? '')
        || !Number.isFinite(r.ms) || r.ms < 0 || r.ms > MS_RESUMO_MAX
        || !exitOk) {
      throw new Error(`relatório inválido: resultado malformado ${JSON.stringify(r)?.slice(0, 120)}`);
    }
    vistos.add(r.nome);
  }
  const contagem = {};
  for (const r of relatorio.resultados) contagem[r.categoria] = (contagem[r.categoria] ?? 0) + 1;
  const lentos = [...relatorio.resultados].sort((a, b) => b.ms - a.ms).slice(0, 5);
  const linhas = [
    `## Testes JS (${escaparResumo(relatorio.selecao)})`,
    '',
    ...(relatorio.canonico === false
      ? [`**NÃO-CANÔNICO (paralelo=${relatorio.paralelo})**: resultado sob paralelismo não é o sequencial oficial; tetos de tempo distorcidos.`, '']
      : []),
    `Total: ${(relatorio.totalMs / 1000).toFixed(1)} s · ${relatorio.resultados.length} teste(s) · Node ${escaparResumo(relatorio.node)}`,
    '',
    ...Object.entries(contagem).map(([c, n]) => `- ${ROTULOS_RESUMO[c] ?? c}: ${n}`),
    '',
    'Mais lentos: ' + lentos.map((r) => `${escaparResumo(r.nome)} (${(r.ms / 1000).toFixed(1)} s)`).join('; '),
  ];
  const avisos = relatorio.resultados
    .filter((r) => ['vermelho-conhecido', 'bloqueado-dado', 'pulado-dado'].includes(r.categoria))
    .map((r) => `::warning title=${ROTULOS_RESUMO[r.categoria]}::${escaparComandoWorkflow(r.nome)} — ver declaração em scripts/run-tests-core.mjs`);
  return { markdown: linhas.join('\n') + '\n', avisos };
}
