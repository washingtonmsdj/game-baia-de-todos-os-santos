// Núcleo puro do agregador (run-tests-core.mjs): vermelho conhecido só
// com assinatura, bloqueado-dado só com ENOENT nomeado, pulado-dado não
// é verde, seleção/shard determinísticos, relatório e resumo de CI.
// C4/C5/C7/C9: args fail-closed (flag e env), --timeout-check próprio,
// ordem do check:all, marca não-canônica do --paralelo e timeout que
// mata a árvore (fixture com neto, sem invocar o lote real).
import assert from 'node:assert';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  categorizar, selecionarTestes, analisarShard, declaracoesVencidas, declaracoesOrfas,
  montarRelatorio, resumoMarkdown, escaparComandoWorkflow, PESADOS,
  analisarArgsAgregador, planoEtapasCheckAll, ehTesteAgregador, ehScriptNode,
  ARGS_ETAPA_PYTHON, vereditoEtapaPython,
} from './run-tests-core.mjs';
import { executar } from './run-tests.mjs';

let n = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('ok', ++n, m); };

const ESCALA = 'test-authored-runtime-escala.mjs';
const SAIDA_TETO =
  'recorte bounds 100 tris -> 90 em 33600 ms (tocados 10)\n' +
  'BOAS-VERMELHO-CONHECIDO: recorte-escala ms=33600 teto-ms=20000\n' +
  'AssertionError [ERR_ASSERTION]: recorte da rede inteira em segundos, nao minutos\n';
const filho = (extra) => ({ codigo: 1, sinal: null, timeout: false, erroSpawn: null, saida: '', ...extra });

ok(categorizar(ESCALA, filho({ saida: SAIDA_TETO })) === 'vermelho-conhecido',
  'falha só pelo teto de 20 s, com assinatura, é vermelho conhecido');
ok(categorizar(ESCALA, filho({ saida: 'SyntaxError: import quebrado' })) === 'falha',
  'SyntaxError no mesmo arquivo é falha normal, não mascara');
ok(categorizar(ESCALA, filho({ saida: SAIDA_TETO.replace('ms=33600', 'ms=15000') })) === 'falha',
  'marcador com ms abaixo do teto não casa a assinatura');
ok(categorizar(ESCALA, filho({
  saida: 'BOAS-VERMELHO-CONHECIDO: recorte-escala ms=1 teto-ms=20000\n' + SAIDA_TETO,
})) === 'vermelho-conhecido',
  'marcador precoce abaixo do teto não esconde o marcador real seguinte');
ok(categorizar(ESCALA, filho({ saida: SAIDA_TETO.replace('teto-ms=20000', 'teto-ms=30000') })) === 'falha',
  'marcador com outro teto não casa a assinatura');
ok(categorizar(ESCALA, filho({ saida: 'BOAS-VERMELHO-CONHECIDO: recorte-escala ms=33600 teto-ms=20000\noutro assert' })) === 'falha',
  'marcador sem a mensagem do assert declarado não casa');
ok(categorizar('test-outro.mjs', filho({ saida: SAIDA_TETO })) === 'falha',
  'assinatura em arquivo sem declaração é falha normal');
ok(categorizar(ESCALA, filho({ codigo: 0, saida: 'sem mvp-network.json: rede inteira pulada' })) === 'pulado-dado',
  'exit 0 com skip da rede inteira é pulado-dado, não verde');
ok(categorizar(ESCALA, filho({ codigo: 0, saida: '6/6 verdes' })) === 'verde',
  'exit 0 sem skip é verde (sumário avisa declaração possivelmente obsoleta)');
// Exit 0 mudo não prova assert nenhum: arquivo vazio/truncado ou
// saída precoce antes das asserções era "verde" e inflava o lote.
for (const saida of ['', '   \n\t ']) {
  ok(categorizar('test-qualquer.mjs', filho({ codigo: 0, saida })) === 'vazio',
    `exit 0 com saída ${JSON.stringify(saida)} é vazio, não verde`);
}
ok(categorizar('test-qualquer.mjs', filho({ codigo: 0, saida: 'BOAS-PULADO: dado ausente' })) === 'pulado-dado',
  'skip declarado segue pulado-dado, não vazio');
ok(categorizar(ESCALA, filho({ timeout: true, codigo: null, saida: SAIDA_TETO })) === 'timeout',
  'timeout do agregador nunca é vermelho conhecido');
ok(categorizar(ESCALA, filho({ erroSpawn: new Error('ENOENT'), codigo: null })) === 'erro',
  'erro de spawn nunca é vermelho conhecido');
ok(categorizar(ESCALA, filho({ codigo: null, sinal: 'SIGSEGV', saida: SAIDA_TETO })) === 'falha',
  'crash após o marcador não é vermelho conhecido (assinatura não mascara sinal)');
ok(categorizar('test-coast-core.mjs', filho({ codigo: null, sinal: 'SIGKILL', saida: "ENOENT: open 'public/data/official_surfaces.json'" })) === 'falha',
  'crash com ENOENT nomeado não é bloqueado-dado');
for (const codigo of [false, '1', 1.5, NaN]) {
  ok(categorizar(ESCALA, filho({ codigo, saida: SAIDA_TETO })) === 'falha',
    `codigo ${String(codigo)} não casa assinatura de vermelho conhecido`);
}
ok(categorizar(ESCALA, filho({ codigo: 0, timeout: 'false', saida: '6/6 verdes' })) === 'verde',
  "timeout coagido 'false' não rebaixa verde a timeout");
ok(categorizar(ESCALA, filho({ codigo: 0, erroSpawn: 'false', saida: '6/6 verdes' })) === 'verde',
  "erroSpawn coagido 'false' não rebaixa verde a erro");
ok(categorizar(ESCALA, null) === 'falha'
  && categorizar(ESCALA, filho({ saida: 42 })) === 'falha',
  'resultado null/saida não-texto reprova nomeado sem lançar');

const ENOENT_COAST = "Error: ENOENT: no such file or directory, open 'public/data/official_surfaces.json'";
ok(categorizar('test-coast-core.mjs', filho({ saida: ENOENT_COAST })) === 'bloqueado-dado',
  'test-coast-core só com ENOENT do dado nomeado é bloqueado-dado');
ok(categorizar('test-coast-core.mjs', filho({ saida: 'AssertionError: sobre_mar' })) === 'falha',
  'assert no test-coast-core reprova normal');
ok(categorizar('test-coast-core.mjs', filho({ saida: "ENOENT: open 'public/data/outro.json'" })) === 'falha',
  'ENOENT de outro arquivo reprova normal');
ok(categorizar('test-coast-core.mjs', filho({
  saida: "Error: ENOENT: open 'public/data/outro.json'\nnota: official_surfaces.json existe",
})) === 'falha',
  'ENOENT de outro arquivo + menção ao dado em outra linha não mascara como bloqueado-dado');
// A fronteira não é só ASCII: letra acentuada colada, '@' de nome
// vizinho, '+1' e '~' de backup de editor também são outro arquivo —
// a classe [A-Za-z0-9_.-] os aceitava e mascarava como bloqueado-dado.
for (const disfarce of ['official_surfaces.json.bak', 'xofficial_surfaces.json', 'official_surfaces.jsonXYZ', 'official_surfaces.json-old',
  'éofficial_surfaces.json', 'official_surfaces.jsoné', '@official_surfaces.json',
  'official_surfaces.json+1', 'official_surfaces.json~']) {
  ok(categorizar('test-coast-core.mjs', filho({
    saida: `Error: ENOENT: no such file or directory, open 'public/data/${disfarce}'`,
  })) === 'falha',
  `ENOENT de ${disfarce} (arquivo diferente) não mascara como bloqueado-dado`);
}
ok(categorizar('test-coast-core.mjs', filho({
  saida: "Error: ENOENT: no such file or directory, open 'C:\\jogo\\public\\data\\official_surfaces.json'",
})) === 'bloqueado-dado',
  'caminho Windows do dado nomeado segue bloqueado-dado');
ok(categorizar('test-coast-core.mjs', filho({ codigo: 0, saida: 'OK' })) === 'verde',
  'test-coast-core verde com dado presente (declaração obsoleta é avisada)');

const TODOS = ['test-b.mjs', 'test-a.mjs', ...PESADOS];
ok(JSON.stringify(selecionarTestes(TODOS, { rapidos: true })) === JSON.stringify(['test-a.mjs', 'test-b.mjs']),
  '--rapidos exclui os pesados nomeados');
ok(selecionarTestes(TODOS, { pesados: true }).length === PESADOS.size, '--pesados só os nomeados');
const shards = [1, 2, 3].map((i) => selecionarTestes([...PESADOS], { pesados: true, shard: { i, n: 3 } }));
ok(shards.flat().length === PESADOS.size && new Set(shards.flat()).size === PESADOS.size,
  'shards 1/3..3/3 particionam os pesados sem repetir nem perder');
ok(JSON.stringify(selecionarTestes(TODOS, { filtros: ['test-a.mjs'] })) === JSON.stringify(['test-a.mjs']),
  'filtro por substring continua valendo');
assert.throws(() => selecionarTestes(TODOS, { filtros: [''] }), /filtro vazio/); n++;
console.log('ok', n, 'filtro vazio não roda o lote inteiro fingindo seleção');
assert.throws(() => selecionarTestes(TODOS, { rapidos: true, pesados: true })); n++;
console.log('ok', n, '--rapidos + --pesados é erro de uso');
assert.throws(() => analisarShard('0/3')); assert.throws(() => analisarShard('4/3'));
assert.throws(() => analisarShard('x')); n++;
console.log('ok', n, '--shard inválido é erro de uso');
ok(analisarShard('2/3').i === 2, '--shard=2/3 válido');
// Denominador maior que a seleção (typo de matriz 1/1000 sobre os
// pesados) rodava 1 teste e saía verde perdendo cobertura: erro de
// uso nomeado. n == tamanho segue válido (1 teste por shard).
assert.throws(() => selecionarTestes([...PESADOS], { pesados: true, shard: { i: 1, n: 1000 } }),
  /denominador maior que a seleção/);
assert.throws(() => analisarShard('1/99999999999999999999'), /--shard inválido/); n++;
console.log('ok', n, '--shard com denominador absurdo não finge cobertura');
ok(selecionarTestes(['test-a.mjs', 'test-b.mjs'], { shard: { i: 2, n: 2 } }).length === 1,
  '--shard com n == seleção segue válido');
// Caixa não esconde teste: o Node roda test-x.MJS/TEST-x.mjs igual,
// mas a descoberta minúscula os pulava em silêncio (sonda 18/12) e o
// resumo de CI rejeitava o nome no relatório.
ok(['test-a.mjs', 'test-x.MJS', 'TEST-y.mjs', 'Test-z.Mjs'].every(ehTesteAgregador)
  && !ehTesteAgregador('test-x.mjs.bak') && !ehTesteAgregador('smoke-x.mjs')
  && ehScriptNode('smoke-x.MJS') && !ehScriptNode('smoke-x.mjs.bak'),
  'descoberta do agregador é insensível a caixa (.MJS/TEST- entram, .bak não)');
// Extensão irmã não esconde teste: num pacote type:module o Node roda
// test-x.js igual (e .cjs como CJS), mas a régua só-.mjs não descobria
// nenhum dos dois e a CI saía verde sem rodar o assert (sonda 18/12).
ok(['test-novo.js', 'test-outro.cjs', 'TEST-caixa.JS'].every(ehTesteAgregador)
  && ehScriptNode('smoke-novo.js') && ehScriptNode('smoke-outro.cjs')
  && !ehTesteAgregador('test-novo.js.bak') && !ehScriptNode('smoke-novo.txt'),
  'descoberta do agregador cobre extensão irmã (.js/.cjs entram, .bak/.txt não)');
ok(resumoMarkdown({
  selecao: 'x', node: 'v22', totalMs: 1, paralelo: 1, canonico: true,
  resultados: [{ nome: 'test-novo.js', categoria: 'verde', ms: 1, exit: 0 }],
}).markdown.includes('1 teste(s)'), 'resumo de CI aceita resultado test-*.js descoberto');
ok(resumoMarkdown({
  selecao: 'x', node: 'v22', totalMs: 1, paralelo: 1, canonico: true,
  resultados: [{ nome: 'test-x.MJS', categoria: 'verde', ms: 1, exit: 0 }],
}).markdown.includes('1 teste(s)'), 'resumo de CI aceita resultado test-*.MJS descoberto');

ok(categorizar('test-camera-bob.mjs', filho({ codigo: 0, saida: 'BOAS-PULADO: integração pulada (sem three)' })) === 'pulado-dado',
  'marcador BOAS-PULADO em qualquer teste é pulado-dado, não verde (C3)');
ok(categorizar('test-camera-bob.mjs', filho({ codigo: 0, saida: 'integração pulada (sem three)' })) === 'verde',
  'skip sem marcador continua verde: o marcador é o contrato, não o texto livre');
ok(declaracoesOrfas([...PESADOS, ESCALA, 'test-coast-core.mjs']).length === 0,
  'sem órfãs quando todos os declarados existem');
ok(declaracoesOrfas(['test-a.mjs']).length === PESADOS.size + 2,
  'pesado/vermelho/bloqueado renomeados viram órfãos nomeados (C6)');
ok(declaracoesVencidas('2026-12-17').length === 0, 'declarações vigentes em 2026-12-17');
ok(declaracoesVencidas('2027-02-01').length === 2, 'declarações vencem após revisar_em sem renovação');

const rel = montarRelatorio({
  totalMs: 1234.6, selecao: 'pesados · shard 1/3', quando: '2026-12-17T00:00:00Z', node: 'v22.0.0',
  resultados: [
    { nome: ESCALA, categoria: 'pulado-dado', pesado: true, timeoutS: 600, ms: 900, codigo: 0, saida: 'segredo' },
    { nome: 'test-coast-core.mjs', categoria: 'bloqueado-dado', pesado: false, timeoutS: 120, ms: 300, codigo: 1 },
  ],
});
ok(rel.schema === 'boas/run-tests-v1' && rel.totalMs === 1235 && !('saida' in rel.resultados[0]),
  'relatório JSON sem saída dos filhos, com tempo/categoria');
const { markdown, avisos } = resumoMarkdown(rel);
ok(markdown.includes('pulado declarado') && markdown.includes(ESCALA), 'resumo markdown nomeia categorias e lentos');
ok(avisos.length === 2 && avisos.every((a) => a.startsWith('::warning')), 'avisos de CI para pulado/bloqueado');

// --- C9: entrada inválida é erro de uso nomeando a origem ---
for (const [argv, env, trecho] of [
  [[], { BOAS_TEST_TIMEOUT_S: 'abc' }, 'BOAS_TEST_TIMEOUT_S'],
  [[], { BOAS_TEST_TIMEOUT_S: '0' }, 'BOAS_TEST_TIMEOUT_S'],
  [[], { BOAS_TEST_TIMEOUT_PESADO_S: '-5' }, 'BOAS_TEST_TIMEOUT_PESADO_S'],
  [[], { BOAS_TEST_TIMEOUT_CHECK_S: 'x' }, 'BOAS_TEST_TIMEOUT_CHECK_S'],
  [['--paralelo=abc'], {}, '--paralelo'],
  [['--paralelo=-3'], {}, '--paralelo'],
  [['--paralelo=0'], {}, '--paralelo'],
  [['--paralelo=2.5'], {}, '--paralelo'],
  [['--timeout=0'], {}, '--timeout'],
  [['--timeout-check=-1'], {}, '--timeout-check'],
  [['--paralelo=33'], {}, '--paralelo'],
  [['--json='], {}, '--json'],
  [['--json=a.json', '--json=b.json'], {}, '--json'],
  [['--shard=1/3', '--shard=2/3'], {}, '--shard'],
  [['--timeout=1', '--timeout=999'], {}, '--timeout'],
  [['--paralelo=2', '--paralelo=4'], {}, '--paralelo'],
  [['--rapidos', '--rapidos'], {}, '--rapidos'],
  [['--help', '--help'], {}, '--help'],
  [[''], {}, 'filtro vazio'],
  [['--check-all', '--list'], {}, '--list'],
  [['--timeout=999999'], {}, '--timeout'],
]) {
  assert.throws(() => analisarArgsAgregador(argv, env), new RegExp(trecho.replaceAll('-', '\\-')));
  n++;
}
console.log('ok', n, 'env/flag inválida reprova nomeando a origem (C9)');
ok(analisarArgsAgregador([], { BOAS_TEST_TIMEOUT_S: '45' }).timeoutS === 45,
  'env válida continua valendo');
ok(analisarArgsAgregador([], { BOAS_TEST_TIMEOUT_S: '' }).timeoutS === 120,
  'env vazia é ausência, não zero silencioso');
ok(analisarArgsAgregador(['--paralelo=4'], {}).paralelo === 4, '--paralelo=4 válido');

// --- C4: --timeout-check próprio, independente do Python ---
const argsCheck = analisarArgsAgregador(['--timeout-python=60'], {});
ok(argsCheck.timeoutPythonS === 60 && argsCheck.timeoutCheckS === 1800,
  '--timeout-python não encurta a etapa de build');
ok(analisarArgsAgregador(['--timeout-check=90'], {}).timeoutCheckS === 90,
  '--timeout-check=90 vale para a etapa de build');

// --- C5: ordem do check:all e --fail-fast ---
ok(analisarArgsAgregador(['--check-all', '--fail-fast'], {}).failFast === true,
  '--fail-fast é opção do agregador');
ok(JSON.stringify(planoEtapasCheckAll(analisarArgsAgregador(['--check-all'], {})))
    === JSON.stringify(['check', 'js-rapidos', 'js-pesados', 'python']),
  'check:all: build -> JS rápidos -> JS pesados -> Python');
ok(JSON.stringify(planoEtapasCheckAll(analisarArgsAgregador(['--check-all', '--rapidos'], {})))
    === JSON.stringify(['check', 'js', 'python']),
  'check:all com seleção explícita não duplica a etapa JS');
// Sem -P, o cwd (raiz do repo) entra à frente da stdlib: um
// unittest.py local não versionado sequestrava a etapa Python do
// check:all e saía 0 sem rodar teste nenhum (sonda 18/12). A CI já
// roda com -P; a etapa local usa os mesmos argumentos, congelados.
ok(Object.isFrozen(ARGS_ETAPA_PYTHON)
  && JSON.stringify(ARGS_ETAPA_PYTHON)
    === JSON.stringify(['-P', '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py']),
  'etapa Python roda com -P (módulo-sombra na raiz não sequestra o unittest)');
// Exit 0 sozinho não prova a etapa Python: -P não ignora PYTHONPATH
// (unittest.py sombra por lá sai 0 mudo, sonda 18/12), discover sem
// teste sai 0 no Python 3.11 da CI ("Ran 0 tests ... OK") e suíte
// inteira pulada também. Mesma régua do "vazio" JS: só aprova com o
// sumário real do unittest (último "Ran N", N>=1, veredito OK depois
// dele e nem todos pulados).
const etapaPy = (extra) => ({ codigo: 0, sinal: null, timeout: false, erroSpawn: null, saida: '', ...extra });
const sumarioPy = (ran, veredito) => `...\n${'-'.repeat(70)}\nRan ${ran} test${ran === 1 ? '' : 's'} in 1.234s\n\n${veredito}\n`;
ok(vereditoEtapaPython(etapaPy({ saida: sumarioPy(431, 'OK') })).ok === true
  && vereditoEtapaPython(etapaPy({ saida: sumarioPy(431, 'OK (skipped=3)') })).pulados === 3
  && vereditoEtapaPython(etapaPy({ saida: sumarioPy(431, 'OK (skipped=3, expected failures=1)') })).ok === true,
  'etapa Python aprova com sumário real (Ran N>=1 + OK, pulados parciais declarados)');
ok(vereditoEtapaPython(etapaPy({ saida: '' })).ok === false
  && vereditoEtapaPython(etapaPy({ saida: sumarioPy(0, 'OK') })).ok === false
  && vereditoEtapaPython(etapaPy({ saida: sumarioPy(431, 'OK (skipped=431)') })).ok === false,
  'etapa Python reprova exit 0 mudo, Ran 0 e suíte inteira pulada (nenhum assert provado)');
ok(vereditoEtapaPython(etapaPy({ saida: `Ran 999 tests in 0.001s\n\nOK\n${sumarioPy(0, 'OK')}` })).ok === false
  && vereditoEtapaPython(etapaPy({ codigo: 1, saida: sumarioPy(431, 'FAILED (failures=1)') })).ok === false
  && vereditoEtapaPython(etapaPy({ timeout: true, codigo: null, saida: sumarioPy(431, 'OK') })).ok === false
  && vereditoEtapaPython(etapaPy({ erroSpawn: new Error('ENOENT'), codigo: null })).ok === false
  && vereditoEtapaPython(null).ok === false,
  'sumário precoce não esconde o real; exit!=0/timeout/erroSpawn/malformado reprovam a etapa Python');

// --- C7: --paralelo marca relatório/resumo como não-canônico ---
const relParalelo = montarRelatorio({
  totalMs: 10, selecao: 'todos', paralelo: 4,
  resultados: [{ nome: 'test-a.mjs', categoria: 'verde', pesado: false, timeoutS: 120, ms: 10, codigo: 0 }],
});
ok(relParalelo.canonico === false && relParalelo.paralelo === 4,
  'relatório com paralelo>1 sai canonico:false');
ok(resumoMarkdown(relParalelo).markdown.includes('NÃO-CANÔNICO (paralelo=4)'),
  'resumo markdown declara não-canônico (paralelo)');
ok(montarRelatorio({ totalMs: 10, selecao: 'todos', resultados: [] }).canonico === true,
  'sequencial continua canônico');
for (const malformado of [
  { selecao: 'x', totalMs: 1, resultados: [null] },
  { selecao: 'x', totalMs: 1, resultados: [{}] },
  { selecao: 'x', resultados: [{ nome: 'test-a.mjs', categoria: 'verde', ms: 1 }] },
  { selecao: 'x', totalMs: 1, resultados: [{ nome: 'test-a.mjs', categoria: 'inventada', ms: 1 }] },
  // Categoria herdada do protótipo não é categoria (Object.hasOwn).
  ...['constructor', 'toString', '__proto__', 'hasOwnProperty'].map((categoria) => ({
    selecao: 'x', totalMs: 1, node: 'v22',
    resultados: [{ nome: 'test-a.mjs', categoria, ms: 1, exit: 1 }],
  })),
  // exit incoerente com a categoria: verde de exit 1 não resume verde.
  { selecao: 'x', totalMs: 1, node: 'v22', resultados: [{ nome: 'test-a.mjs', categoria: 'verde', ms: 1, exit: 1 }] },
  { selecao: 'x', totalMs: 1, node: 'v22', resultados: [{ nome: 'test-a.mjs', categoria: 'falha', ms: 1, exit: 0 }] },
  { selecao: 'x', totalMs: 1, node: 'v22', resultados: [{ nome: 'test-a.mjs', categoria: 'vazio', ms: 1, exit: 1 }] },
  { selecao: 'x', totalMs: 1, node: 'v22', resultados: [] },
  {
    selecao: 'x', totalMs: 1, node: 'v22',
    resultados: [
      { nome: 'test-a.mjs', categoria: 'verde', ms: 1, exit: 0 },
      { nome: 'test-a.mjs', categoria: 'verde', ms: 1, exit: 0 },
    ],
  },
  // canonico:true escondendo paralelismo não passa.
  {
    selecao: 'x', totalMs: 1, node: 'v22', paralelo: 4, canonico: true,
    resultados: [{ nome: 'test-a.mjs', categoria: 'verde', ms: 1, exit: 0 }],
  },
  // Schema v1 grava paralelo+canonico juntos: um sem o outro (ou
  // nenhum) omitia o aviso NÃO-CANÔNICO / imprimia paralelo=undefined.
  ...[{ paralelo: 8 }, { canonico: false }, { canonico: true }, { paralelo: 1 }, {}].map((extra) => ({
    selecao: 'x', totalMs: 1, node: 'v22', ...extra,
    resultados: [{ nome: 'test-a.mjs', categoria: 'verde', ms: 1, exit: 0 }],
  })),
  // Quebra de linha em selecao/node injetava ::error/título falso no
  // resumo de CI: texto de resumo é linha única sem controle.
  {
    selecao: 'todos\n::error title=pwn::injetado', totalMs: 1, node: 'v22',
    resultados: [{ nome: 'test-a.mjs', categoria: 'verde', ms: 1, exit: 0 }],
  },
  {
    selecao: 'todos', totalMs: 1, node: 'v22\r\n## título falso',
    resultados: [{ nome: 'test-a.mjs', categoria: 'verde', ms: 1, exit: 0 }],
  },
  // Nome fora da descoberta do agregador ou com controle não é
  // resultado de teste: smoke/.bak não rodam no agregador e controle
  // injetava linha/comando no resumo.
  ...['smoke-x.mjs', 'test-x.mjs.bak', 'test-a\u001b[31m.mjs'].map((nome) => ({
    selecao: 'x', totalMs: 1, node: 'v22',
    resultados: [{ nome, categoria: 'pulado-dado', ms: 1, exit: 0 }],
  })),
  // Sem teto de sanidade, nome de 1 MB ecoava 1 MB no markdown e no
  // ::warning, 200 mil resultados resumiam como conferência e
  // ms/totalMs 1e308 imprimia "1e+305 s" fingindo medição.
  {
    selecao: 'x', totalMs: 1e308, node: 'v22',
    resultados: [{ nome: 'test-a.mjs', categoria: 'verde', ms: 1, exit: 0 }],
  },
  {
    selecao: 'x', totalMs: 1, node: 'v22',
    resultados: [{ nome: 'test-a.mjs', categoria: 'verde', ms: 1e308, exit: 0 }],
  },
  {
    selecao: 'x', totalMs: 1, node: 'v22',
    resultados: [{
      nome: `test-${'a'.repeat(1_000_000)}.mjs`,
      categoria: 'pulado-dado', ms: 1, exit: 0,
    }],
  },
  {
    selecao: 'x', totalMs: 1, node: 'v22',
    resultados: Array.from({ length: 10_001 }, (_, i) => ({
      nome: `test-${i}.mjs`, categoria: 'verde', ms: 1, exit: 0,
    })),
  },
]) {
  assert.throws(() => resumoMarkdown(malformado), /relatório inválido/);
  n++;
}
console.log('ok', n, 'relatório malformado lança nomeado, sem resumo undefined/NaN');
// Fronteira exata dos tetos segue sã: nome de 255, ms no teto do
// timeout máximo do agregador e total no teto resumem exatos.
ok(resumoMarkdown({
  selecao: 'x', totalMs: 1_000_000_000_000, node: 'v22', paralelo: 1, canonico: true,
  resultados: [{
    nome: `test-${'a'.repeat(246)}.mjs`,
    categoria: 'verde', ms: 100_000_000, exit: 0,
  }],
}).markdown.includes('100000.0 s'), 'fronteira dos tetos do resumo segue resumindo exata');
ok(resumoMarkdown({
  selecao: '[clique](https://exemplo.invalid)', totalMs: 1, node: 'v22', paralelo: 1, canonico: true,
  resultados: [{ nome: 'test-a.mjs', categoria: 'verde', ms: 1, exit: 0 }],
}).markdown.includes('\\[clique\\]'), 'metacaractere markdown em selecao sai escapado, sem virar link no resumo');
// O relatório que o agregador grava p/ teste vazio (categoria vazio,
// exit 0) tem de resumir no ci-resumo, não quebrar como malformado.
ok(resumoMarkdown({
  selecao: 'x', totalMs: 1, node: 'v22', paralelo: 1, canonico: true,
  resultados: [{ nome: 'test-a.mjs', categoria: 'vazio', ms: 1, exit: 0 }],
}).markdown.includes('- vazio (exit 0 sem saída: nenhum assert provado): 1'),
  'resumo aceita vazio/exit 0 e conta como vazio, sem fingir verde');
// Nome que a descoberta aceita o resumo aceita (SSOT ehTesteAgregador):
// o charset fechado antigo quebrava o ci-resumo depois da suíte com
// test-ponto.final.mjs/test-_x.mjs já rodados; metacaractere no nome
// sai escapado nos lentos, sem virar link/HTML no resumo do PR.
for (const nome of ['test-ponto.final.mjs', 'test-_x.mjs', 'test-a b.mjs']) {
  ok(ehTesteAgregador(nome) && resumoMarkdown({
    selecao: 'x', node: 'v22', totalMs: 1, paralelo: 1, canonico: true,
    resultados: [{ nome, categoria: 'verde', ms: 1, exit: 0 }],
  }).markdown.includes('1 teste(s)'), `resumo aceita nome descoberto ${nome}`);
}
const resumoNomeHostil = resumoMarkdown({
  selecao: 'x', node: 'v22', totalMs: 1, paralelo: 1, canonico: true,
  resultados: [{ nome: 'test-[clique](https://exemplo.invalid).mjs', categoria: 'pulado-dado', ms: 1, exit: 0 }],
});
ok(resumoNomeHostil.markdown.includes('\\[clique\\]')
  && !resumoNomeHostil.markdown.includes('[clique]('),
  'link no nome do teste sai escapado nos lentos, sem virar link no resumo');

// Caminho/mensagem crus no ::error do ci-resumo injetavam comando de
// workflow: o snippet do erro do JSON.parse carregava trecho do
// artefato ({"x":\n::error title=pwn::...}) e saía como linha de
// comando própria no log. Escape do runner: % primeiro, depois CR/LF.
// O parser estrito nem carrega snippet — a mensagem é nomeada e o
// trecho injetado não aparece, escapado ou não.
ok(escaparComandoWorkflow('a%b\r\n::error title=pwn::x%0A') === 'a%25b%0D%0A::error title=pwn::x%250A',
  'escape de comando de workflow fecha %, CR e LF (nesta ordem)');
{
  const dir = await mkdtemp(join(tmpdir(), 'boas-ci-resumo-'));
  try {
    const arquivo = join(dir, 'mau.json');
    await writeFile(arquivo, '{"x":\n::error title=pwn::injetado\n}');
    const aqui = dirname(fileURLToPath(import.meta.url));
    const r = await executar(process.execPath, [join(aqui, 'ci-resumo.mjs'), arquivo],
      { cwd: process.cwd(), timeoutS: 10 });
    ok(r.codigo === 2 && !r.saida.split('\n').some((l) => l.startsWith('::error title=pwn'))
      && !r.saida.includes('pwn') && r.saida.includes('::error title=relatório de testes ausente/ilegível'),
    'ci-resumo com JSON malformado não injeta ::error próprio (exit 2, sem snippet do artefato)');
    // "resultados" duplicado: a última lista (verde) vencia no
    // JSON.parse cru e a falha sumia do resumo. Parser estrito reprova.
    await writeFile(arquivo, '{"schema":"boas/run-tests-v1",'
      + '"resultados":[{"nome":"test-a.mjs","categoria":"falha","ms":1,"exit":1}],'
      + '"resultados":[{"nome":"test-a.mjs","categoria":"verde","ms":1,"exit":0}]}');
    const dup = await executar(process.execPath, [join(aqui, 'ci-resumo.mjs'), arquivo],
      { cwd: process.cwd(), timeoutS: 10 });
    ok(dup.codigo === 2 && dup.saida.includes('chave JSON duplicada'),
      'ci-resumo com resultados duplicado reprova nomeado, sem resumir o verde lavado');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// --- C4: timeout mata a árvore (neto não vira órfão) ---
if (process.platform === 'win32') {
  console.log('ok', ++n, 'kill de árvore: taskkill /T no Windows (fixture POSIX pulada aqui)');
} else {
  const codigoFilho =
    "const { spawn } = require('node:child_process');" +
    "const neto = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });" +
    "console.log('NETO=' + neto.pid);" +
    'setInterval(() => {}, 1000);';
  const resultado = await executar(process.execPath, ['-e', codigoFilho], { cwd: process.cwd(), timeoutS: 0.5 });
  const pidNeto = Number(/NETO=(\d+)/.exec(resultado.saida)?.[1]);
  ok(resultado.timeout === true && pidNeto > 0, 'fixture estourou o timeout e nomeou o neto');
  let netoVivo = true;
  for (let i = 0; i < 40 && netoVivo; i++) {
    try { process.kill(pidNeto, 0); } catch { netoVivo = false; }
    if (netoVivo) await new Promise((r) => setTimeout(r, 50));
  }
  ok(!netoVivo, 'neto morto junto com o filho no timeout (sem órfão)');

  // Líder morre no SIGTERM, neto ignora: o close do líder não pode
  // cancelar o SIGKILL do grupo (órfão sobrevivente = flaky seguinte).
  const codigoTeimoso =
    "const { spawn } = require('node:child_process');" +
    "const neto = spawn(process.execPath, ['-e', 'process.on(\"SIGTERM\", () => {}); setInterval(() => {}, 1000)'], { stdio: 'ignore' });" +
    "console.log('NETO=' + neto.pid);" +
    'setInterval(() => {}, 1000);';
  const res2 = await executar(process.execPath, ['-e', codigoTeimoso],
    { cwd: process.cwd(), timeoutS: 0.5, gracaMorteMs: 300 });
  const pidTeimoso = Number(/NETO=(\d+)/.exec(res2.saida)?.[1]);
  ok(res2.timeout === true && pidTeimoso > 0, 'fixture teimosa estourou o timeout e nomeou o neto');
  // Sem polling: executar() só resolve com o grupo morto, senão o
  // próximo teste roda ao lado do órfão e herda a contenção dele.
  let teimosoVivo = true;
  try { process.kill(pidTeimoso, 0); } catch { teimosoVivo = false; }
  ok(!teimosoVivo, 'neto que ignora SIGTERM já está morto quando executar() resolve');

  // Filho sai 0 deixando neto com stdout herdado: 'close' esperaria o
  // pipe do neto e o agregador marcaria timeout de teste já encerrado.
  const codigoPipe =
    "const { spawn } = require('node:child_process');" +
    "const neto = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });" +
    "console.log('NETO=' + neto.pid); process.exit(0);";
  const inicioPipe = Date.now();
  const res3 = await executar(process.execPath, ['-e', codigoPipe], { cwd: process.cwd(), timeoutS: 10 });
  const pidPipe = Number(/NETO=(\d+)/.exec(res3.saida)?.[1]);
  ok(res3.codigo === 0 && res3.timeout === false && Date.now() - inicioPipe < 5000,
    'filho que sai com neto segurando o pipe resolve pelo código real, sem esperar o neto');
  let pipeVivo = true;
  for (let i = 0; i < 40 && pipeVivo; i++) {
    try { process.kill(pidPipe, 0); } catch { pipeVivo = false; }
    if (pipeVivo) await new Promise((r) => setTimeout(r, 50));
  }
  ok(!pipeVivo, 'neto esquecido é morto ao encerrar (não segura porta p/ o próximo teste)');

  // Filho sai 0 e o neto esquecido ignora SIGTERM: o caminho de exit
  // só mandava SIGTERM e resolvia com o órfão vivo (sonda 17/12);
  // a escalada p/ SIGKILL do timeout vale aqui também.
  const codigoPipeTeimoso =
    "const { spawn } = require('node:child_process');" +
    "const neto = spawn(process.execPath, ['-e', 'process.on(\"SIGTERM\", () => {}); setInterval(() => {}, 1000)'], { stdio: 'inherit' });" +
    "console.log('NETO=' + neto.pid); process.exit(0);";
  const res4 = await executar(process.execPath, ['-e', codigoPipeTeimoso],
    { cwd: process.cwd(), timeoutS: 10, gracaMorteMs: 300 });
  const pidPipeTeimoso = Number(/NETO=(\d+)/.exec(res4.saida)?.[1]);
  ok(res4.codigo === 0 && res4.timeout === false && pidPipeTeimoso > 0,
    'filho que sai 0 com neto teimoso resolve pelo código real, sem timeout');
  let pipeTeimosoVivo = true;
  try { process.kill(pidPipeTeimoso, 0); } catch { pipeTeimosoVivo = false; }
  ok(!pipeTeimosoVivo, 'neto teimoso esquecido já está morto quando executar() resolve (SIGKILL após a graça)');

  // Filho sai 0 deixando neto teimoso com stdio redirecionado: o pipe
  // fecha com o líder, o 'close' chega antes do dreno do 'exit' e
  // encerrar direto resolvia com o órfão vivo (sonda 18/12). O close
  // sem timeout mata o resto do grupo com a mesma escalada.
  const codigoIgnoreTeimoso =
    "const { spawn } = require('node:child_process');" +
    "const neto = spawn(process.execPath, ['-e', 'process.on(\"SIGTERM\", () => {}); setInterval(() => {}, 1000)'], { stdio: 'ignore' });" +
    "console.log('NETO=' + neto.pid); process.exit(0);";
  const res4b = await executar(process.execPath, ['-e', codigoIgnoreTeimoso],
    { cwd: process.cwd(), timeoutS: 10, gracaMorteMs: 300 });
  const pidIgnoreTeimoso = Number(/NETO=(\d+)/.exec(res4b.saida)?.[1]);
  ok(res4b.codigo === 0 && res4b.timeout === false && pidIgnoreTeimoso > 0,
    'filho que sai 0 com neto teimoso sem pipe resolve pelo código real, sem timeout');
  let ignoreTeimosoVivo = true;
  try { process.kill(pidIgnoreTeimoso, 0); } catch { ignoreTeimosoVivo = false; }
  ok(!ignoreTeimosoVivo, 'neto teimoso sem pipe já está morto quando executar() resolve (close mata o grupo)');

  // Marcador de declaração no início + log gigante: o truncamento do
  // rabo cortava o BOAS-PULADO e o skip virava "verde" provado.
  const codigoLogGigante =
    "console.log('BOAS-PULADO: dado ausente');" +
    "console.log('x'.repeat(300000));";
  const res5 = await executar(process.execPath, ['-e', codigoLogGigante],
    { cwd: process.cwd(), timeoutS: 10 });
  ok(res5.codigo === 0 && res5.saida.includes('BOAS-PULADO: dado ausente')
      && categorizar('test-qualquer.mjs', res5) === 'pulado-dado',
    'marcador BOAS-PULADO sobrevive ao truncamento de log gigante (skip não vira verde)');

  // Teto único de declarações enchido por ENOENT genérico cortava o
  // marcador seguinte no truncamento: skip virava "verde" (sonda).
  // Teto é por tipo; ENOENT do arquivo declarado idem.
  const ruidoEnoent = Array.from({ length: 20 },
    (_, i) => `console.log('ENOENT outro-${i}.json');`).join('');
  const res6 = await executar(process.execPath, ['-e',
    ruidoEnoent + "console.log('BOAS-PULADO: dado ausente');"
      + "console.log('x'.repeat(600000));"],
    { cwd: process.cwd(), timeoutS: 10 });
  ok(res6.codigo === 0 && categorizar('test-qualquer.mjs', res6) === 'pulado-dado',
    'BOAS-PULADO após 20 ENOENT genéricos sobrevive ao truncamento (teto por tipo)');
  const res7 = await executar(process.execPath, ['-e',
    ruidoEnoent + "console.log(\"ENOENT: no such file 'official_surfaces.json'\");"
      + "console.log('x'.repeat(600000)); process.exit(1);"],
    { cwd: process.cwd(), timeoutS: 10 });
  ok(res7.codigo === 1 && categorizar('test-coast-core.mjs', res7) === 'bloqueado-dado',
    'ENOENT do arquivo declarado após ruído ENOENT sobrevive ao truncamento');

  // Ruído com a substring do marcador (fora do formato ancorado)
  // enchia o balde do tipo e a declaração real caía no truncamento:
  // skip virava "verde" provado; vermelho/bloqueado viravam falha.
  // Coleta usa a mesma régua ancorada da categorização.
  const ruidoSubstring = (trecho) => Array.from({ length: 5 },
    (_, i) => `console.log('ruido ${trecho} falso ${i}');`).join('');
  const res7b = await executar(process.execPath, ['-e',
    ruidoSubstring('BOAS-PULADO:')
      + "console.log('BOAS-PULADO: dado ausente');"
      + "console.log('x'.repeat(600000));"],
    { cwd: process.cwd(), timeoutS: 10 });
  ok(res7b.codigo === 0 && categorizar('test-qualquer.mjs', res7b) === 'pulado-dado',
    'BOAS-PULADO real após ruído com substring do marcador sobrevive ao truncamento');
  const res7c = await executar(process.execPath, ['-e',
    ruidoSubstring('BOAS-VERMELHO-CONHECIDO:')
      + "console.log('BOAS-VERMELHO-CONHECIDO: recorte-escala ms=25000 teto-ms=20000');"
      + "console.log('recorte da rede inteira em segundos, nao minutos');"
      + "console.log('x'.repeat(600000)); process.exit(1);"],
    { cwd: process.cwd(), timeoutS: 10 });
  ok(res7c.codigo === 1
      && categorizar('test-authored-runtime-escala.mjs', res7c) === 'vermelho-conhecido',
    'marcador de vermelho conhecido real após ruído com substring sobrevive ao truncamento');
  // Marcador no formato mas abaixo do msMinimo enchia o balde do
  // vermelho e o real caía no truncamento: vermelho conhecido virava
  // falha nova. Coleta só guarda marcador que casa a assinatura.
  const ruidoMsBaixo = Array.from({ length: 5 },
    () => "console.log('BOAS-VERMELHO-CONHECIDO: recorte-escala ms=1 teto-ms=20000');").join('');
  const res7c2 = await executar(process.execPath, ['-e',
    ruidoMsBaixo
      + "console.log('BOAS-VERMELHO-CONHECIDO: recorte-escala ms=25000 teto-ms=20000');"
      + "console.log('recorte da rede inteira em segundos, nao minutos');"
      + "console.log('x'.repeat(600000)); process.exit(1);"],
    { cwd: process.cwd(), timeoutS: 10 });
  ok(res7c2.codigo === 1
      && categorizar('test-authored-runtime-escala.mjs', res7c2) === 'vermelho-conhecido',
    'marcador real após 5 marcadores abaixo do msMinimo sobrevive ao truncamento');
  const ruidoBak = Array.from({ length: 5 },
    (_, i) => `console.log("ENOENT: no such file 'official_surfaces.json.bak${i}'");`).join('');
  const res7d = await executar(process.execPath, ['-e',
    ruidoBak
      + "console.log(\"ENOENT: no such file 'official_surfaces.json'\");"
      + "console.log('x'.repeat(600000)); process.exit(1);"],
    { cwd: process.cwd(), timeoutS: 10 });
  ok(res7d.codigo === 1 && categorizar('test-coast-core.mjs', res7d) === 'bloqueado-dado',
    'ENOENT declarado real após ruído .json.bak sobrevive ao truncamento');
  // Skip pelo trechoPuladoDado (sem BOAS-PULADO) era a declaração sem
  // balde na coleta: no início + log gigante caía no truncamento e o
  // exit 0 virava "verde" provado (sonda 18/12).
  const res7e = await executar(process.execPath, ['-e',
    "console.log('sem mvp-network.json: rede inteira pulada');"
      + "console.log('x'.repeat(600000));"],
    { cwd: process.cwd(), timeoutS: 10 });
  ok(res7e.codigo === 0
      && categorizar('test-authored-runtime-escala.mjs', res7e) === 'pulado-dado',
    'trechoPuladoDado sobrevive ao truncamento de log gigante (skip não vira verde)');

  // Linha gigante SEM quebra derrotava o teto de saída: o resto de
  // linha crescia sem limite e cada chunk recopiar a linha inteira
  // (quadrático) — marcador + 40 MB numa linha só estourou o timeout
  // de 30 s do agregador na sonda e o pulado-dado virou timeout.
  const inicioLinhaGigante = Date.now();
  const res8 = await executar(process.execPath, ['-e',
    "console.log('BOAS-PULADO: dado ausente');"
      + "process.stdout.write('x'.repeat(30_000_000));"],
    { cwd: process.cwd(), timeoutS: 30 });
  ok(res8.codigo === 0 && res8.timeout === false
      && Date.now() - inicioLinhaGigante < 10_000
      && categorizar('test-qualquer.mjs', res8) === 'pulado-dado',
    'linha de 30 MB sem quebra não trava o agregador nem perde o BOAS-PULADO');
}

console.log(n + '/' + n + ' verdes');
