// Validador do manifesto de smokes: casos sintéticos nomeados + o
// manifesto real contra a pasta real (smoke novo sem entrada reprova
// npm run test e a CI). Puro/leve, sem browser.
import assert from 'node:assert';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarManifesto, contagemPorEstado, ehVivo, lerManifesto } from './validar-manifesto.mjs';
import { ehScriptNode } from './run-tests-core.mjs';

let n = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('ok', ++n, m); };

const vigente = (arquivo, extra = {}) => ({
  arquivo, estado: 'vigente', sistema: 'hud', rodada: 'r1', prova: 'afirma algo',
  comando: `node scripts/${arquivo}`, url: null, portas: { vite: 5300, cdp: 9400 },
  plataforma: 'windows', precisa: ['vite', 'chrome'], ci: false,
  ci_motivo: 'smoke vivo fora da CI', substituido_por: null,
  ultima_execucao: 'desconhecida', revisar_em: '2027-01-17', ...extra,
});
const manifesto = (entradas) => ({ schema: 'boas/manifesto-smokes-v1', entradas });
const HOJE = { hoje: '2026-12-17' };

ok(validarManifesto(manifesto([vigente('smoke-a.mjs')]), ['smoke-a.mjs', 'test-x.mjs'], HOJE).length === 0,
  'manifesto válido sintético passa (test-* não entra)');
ok(validarManifesto(manifesto([]), ['smoke-fantasma.mjs'], HOJE).some((e) => e.includes('smoke-fantasma.mjs')),
  'smoke vivo sem entrada reprova nomeando o arquivo');
// Caixa não esconde smoke: SMOKE-x.MJS roda no Node igual, mas o
// inventário .mjs minúsculo não o via e a entrada .MJS era malformada.
ok(ehVivo('SMOKE-x.MJS') && ehVivo('Smoke-y.Mjs') && !ehVivo('smoke-core.MJS')
  && validarManifesto(manifesto([]), ['SMOKE-x.MJS'], HOJE)
    .some((e) => e.includes('SMOKE-x.MJS: script vivo sem entrada'))
  && validarManifesto(manifesto([vigente('SMOKE-x.MJS')]), ['SMOKE-x.MJS'], HOJE).length === 0,
  'smoke .MJS/prefixo maiúsculo entra no manifesto e pode ser declarado');
// Extensão irmã não esconde smoke: smoke-x.js roda no Node igual, mas
// o inventário só-.mjs não exigia entrada nenhuma dele, e smoke-core.js
// ainda contava como vivo (exclusão de núcleo só casava .mjs).
ok(ehVivo('smoke-novo.js') && ehVivo('bench-outro.cjs') && ehVivo('gates-coast.js')
  && !ehVivo('smoke-core.js') && !ehVivo('smoke-novo.txt')
  && validarManifesto(manifesto([]), ['smoke-novo.js'], HOJE)
    .some((e) => e.includes('smoke-novo.js: script vivo sem entrada'))
  && validarManifesto(manifesto([vigente('smoke-novo.js')]), ['smoke-novo.js'], HOJE).length === 0,
  'smoke .js/.cjs entra no manifesto e pode ser declarado (core .js não é vivo)');
ok(validarManifesto(manifesto([vigente('smoke-sumiu.mjs')]), [], HOJE).some((e) => e.includes('fantasma')),
  'entrada sem arquivo na pasta reprova');
ok(validarManifesto(manifesto([vigente('smoke-a.mjs', { comando: null })]), ['smoke-a.mjs'], HOJE)
  .some((e) => e.includes('comando')), 'vigente sem comando reprova');
// Comando que só nomeia o arquivo não reproduz prova nenhuma: echo,
// comentário, .bak, outra pasta, outro script e encadeamento que
// mascara o exit passavam com o includes solto (sonda 18/12).
for (const comando of [
  'echo smoke-a.mjs',
  'true # smoke-a.mjs',
  'node scripts/smoke-a.mjs.bak',
  'node outro/smoke-a.mjs',
  'node scripts/outro.mjs # smoke-a.mjs',
  'node --check scripts/smoke-a.mjs',
  'node scripts/smoke-a.mjs; true',
  'node scripts/smoke-a.mjs || true',
  'PATH=/tmp/fake node scripts/smoke-a.mjs',
  'NODE_OPTIONS=--eval=0 node scripts/smoke-a.mjs',
  // Injeção de biblioteca/config pela env do comando copiado: só
  // LD_PRELOAD estava na lista; LD_AUDIT/LD_LIBRARY_PATH e
  // GIT_CONFIG_* passavam (mesma régua já fechada nos workflows).
  'LD_AUDIT=stub.so node scripts/smoke-a.mjs',
  'LD_LIBRARY_PATH=. node scripts/smoke-a.mjs',
  'DYLD_INSERT_LIBRARIES=stub.dylib node scripts/smoke-a.mjs',
  'GIT_CONFIG_PARAMETERS=core.hooksPath=. node scripts/smoke-a.mjs',
  'FOO=bar LD_AUDIT=stub.so node scripts/smoke-a.mjs',
  // Famílias inteiras da régua dos workflows: a lista curta
  // (PATH/NODE_*/LD_*/DYLD_*/GIT_CONFIG_*) deixava OPENSSL_CONF
  // carregar provider .so no próprio node, GIT_SSH_COMMAND/GIT_DIR
  // desviarem o git do smoke e PYTHONPATH/BASH_ENV/HOME/
  // npm_config_* desviarem subprocesso/config (sonda 18/12).
  'OPENSSL_CONF=stub.cnf node scripts/smoke-a.mjs',
  'GIT_SSH_COMMAND=stub node scripts/smoke-a.mjs',
  'GIT_DIR=stub node scripts/smoke-a.mjs',
  'PYTHONPATH=. node scripts/smoke-a.mjs',
  'BASH_ENV=stub.sh node scripts/smoke-a.mjs',
  'HOME=. node scripts/smoke-a.mjs',
  'NPM_CONFIG_SCRIPT_SHELL=/bin/true node scripts/smoke-a.mjs',
]) {
  ok(validarManifesto(manifesto([vigente('smoke-a.mjs', { comando })]), ['smoke-a.mjs'], HOJE)
    .some((e) => e.includes('comando')), `comando que não executa a prova reprova: ${comando}`);
}
for (const [comando, portas] of [
  ['node scripts/smoke-a.mjs', { vite: 5300, cdp: 9400 }],
  ['node scripts/smoke-a.mjs --porta 5292 --cdp 9392', { vite: 5292, cdp: 9392 }],
  ['CDP_ENDPOINT=http://127.0.0.1:9223/json BASE_URL=http://127.0.0.1:5173 node scripts/smoke-a.mjs',
    { vite: 5173, cdp: 9223, compartilhadas: true }],
]) {
  ok(validarManifesto(manifesto([vigente('smoke-a.mjs', { comando, portas })]), ['smoke-a.mjs'], HOJE).length === 0,
    `comando na forma declarada passa: ${comando}`);
}
const colidem = [vigente('smoke-a.mjs'), vigente('smoke-b.mjs')];
ok(validarManifesto(manifesto(colidem), ['smoke-a.mjs', 'smoke-b.mjs'], HOJE).some((e) => e.includes('colide')),
  'porta de vigentes colidindo reprova');
const compartilhadas = [
  vigente('runtime-smoke.mjs', { portas: { vite: 5173, cdp: 9223, compartilhadas: true } }),
  vigente('smoke-b.mjs', { portas: { vite: 5173, cdp: 9223, compartilhadas: true } }),
];
ok(validarManifesto(manifesto(compartilhadas), ['runtime-smoke.mjs', 'smoke-b.mjs'], HOJE).length === 0,
  'Vite/Chrome compartilhado declarado não é colisão');
// Porta é namespace numérico único: tipo diferente não separa.
ok(validarManifesto(manifesto([vigente('smoke-a.mjs', { portas: { vite: 5300, cdp: 5300 } })]), ['smoke-a.mjs'], HOJE)
  .some((e) => e.includes('colide')), 'vite=cdp na mesma entrada colide');
ok(validarManifesto(manifesto([
  vigente('smoke-a.mjs', { portas: { vite: 5300, cdp: 9400 } }),
  vigente('smoke-b.mjs', { portas: { vite: 5301, cdp: 5300 } }),
]), ['smoke-a.mjs', 'smoke-b.mjs'], HOJE).some((e) => e.includes('colide')),
  'cdp de um vigente na porta do vite de outro colide');
ok(validarManifesto(manifesto([
  vigente('smoke-a.mjs', { portas: { vite: 5173, cdp: 9223, compartilhadas: true } }),
  vigente('smoke-b.mjs', { portas: { vite: 5173, cdp: 9400 } }),
]), ['smoke-a.mjs', 'smoke-b.mjs'], HOJE).some((e) => e.includes('colide')),
  'porta própria sobre a compartilhada colide');
// Porta do comando ≠ porta declarada escapava da colisão: dois
// vigentes com comando na mesma porta real e portas distintas
// passavam sem erro (a conferida era só a declarada).
ok(validarManifesto(manifesto([
  vigente('smoke-a.mjs', { comando: 'node scripts/smoke-a.mjs --porta 5292 --cdp 9392' }),
  vigente('smoke-b.mjs', {
    comando: 'node scripts/smoke-b.mjs --porta=5292 --cdp=9392',
    portas: { vite: 5301, cdp: 9401 },
  }),
]), ['smoke-a.mjs', 'smoke-b.mjs'], HOJE)
  .filter((e) => e.includes('comando abre')).length === 4,
  'comando em porta divergente da declarada reprova nomeando os dois lados');
ok(validarManifesto(manifesto([
  vigente('runtime-smoke.mjs', {
    comando: 'CDP_ENDPOINT=http://127.0.0.1:9223/json BASE_URL=http://127.0.0.1:5173 node scripts/runtime-smoke.mjs',
  }),
]), ['runtime-smoke.mjs'], HOJE).some((e) => e.includes('BASE_URL na porta 5173')),
  'env BASE_URL/CDP_ENDPOINT divergente de portas reprova');
ok(validarManifesto(manifesto([
  vigente('smoke-a.mjs', { comando: 'node scripts/smoke-a.mjs --porta 5300 --cdp 9400' }),
  vigente('runtime-smoke.mjs', {
    comando: 'CDP_ENDPOINT=http://127.0.0.1:9223/json BASE_URL=http://127.0.0.1:5173 node scripts/runtime-smoke.mjs',
    portas: { vite: 5173, cdp: 9223, compartilhadas: true },
  }),
]), ['smoke-a.mjs', 'runtime-smoke.mjs'], HOJE).length === 0,
  'comando/env batendo exatos com portas declaradas passa');
ok(validarManifesto(manifesto([
  vigente('smoke-a.mjs', { comando: 'node scripts/smoke-a.mjs --porta abc', portas: null }),
]), ['smoke-a.mjs'], HOJE).some((e) => e.includes('--porta sem porta válida')),
  'comando com --porta inválida reprova mesmo com portas null');
const sucessorHistorico = [
  { arquivo: 'smoke-velho.mjs', estado: 'substituido-por', sistema: 'hud', prova: 'x', substituido_por: 'smoke-novo.mjs' },
  { arquivo: 'smoke-novo.mjs', estado: 'historico', sistema: 'hud', prova: 'x' },
];
ok(validarManifesto(manifesto(sucessorHistorico), ['smoke-velho.mjs', 'smoke-novo.mjs'], HOJE)
  .some((e) => e.includes('não está vigente')), 'sucessor histórico reprova');
ok(validarManifesto(manifesto([{ arquivo: 'gates-coast.mjs', estado: 'bloqueado-dado', sistema: 'costa', prova: 'x' }]),
  ['gates-coast.mjs'], HOJE).length >= 3, 'bloqueado-dado sem motivo/dono/revisar_em reprova');
ok(validarManifesto(manifesto([vigente('smoke-a.mjs')]), ['smoke-a.mjs'], { hoje: '2027-02-01' })
  .some((e) => e.includes('revisar_em vencido')), 'declaração vencida sem renovação reprova');
ok(validarManifesto(manifesto([vigente('smoke-a.mjs')]), ['smoke-a.mjs'], { ...HOJE, conferirOrfas: true })
  .some((e) => e.includes('declaração órfã')), 'pasta real sem pesado/declarado reprova órfã nomeada (C6)');
ok(ehVivo('smoke-canonico.mjs') && ehVivo('bench-canonico.mjs') && !ehVivo('smoke-canonico-core.mjs') && !ehVivo('test-x.mjs') && ehVivo('gates-coast.mjs'),
  'ehVivo separa vivo de core/teste');
ok(validarManifesto(manifesto([null, 42]), [], HOJE).filter((e) => e.includes('malformada')).length === 2,
  'entrada malformada reprova nomeada, sem lançar');
// contagem roda antes dos erros no main(): malformado não lança stack
// nem 'constructor' herdado vira estado contado.
ok([null, {}, { entradas: 'x' }, { entradas: [null, { estado: 'constructor' }, { estado: 'vigente' }] }]
  .every((m) => { const cc = contagemPorEstado(m); return Object.keys(cc).length === 4 && Object.values(cc).every(Number.isFinite); })
  && contagemPorEstado({ entradas: [{ estado: 'vigente' }] }).vigente === 1,
  'contagemPorEstado tolera manifesto malformado sem lançar nem contar herdado');
for (const [extra, trecho, rotulo] of [
  [{ portas: { vite: 'abc', cdp: 99999 } }, 'porta', 'porta não-numérica/fora da faixa reprova'],
  [{ portas: { vite: 5173.5 } }, 'porta', 'porta fracionária reprova'],
  [{ portas: { vites: 99999, cdp: 9400 } }, 'portas.vites desconhecida', 'typo em portas reprova (não escapa da faixa/colisão)'],
  [{ portas: { vite: 5300, compartilhada: true } }, 'portas.compartilhada desconhecida', 'compartilhada no singular reprova'],
  [{ portas: {} }, 'portas sem vite nem cdp', 'portas vazio reprova (null declara sem porta)'],
  [{ portas: { compartilhadas: true } }, 'portas sem vite nem cdp', 'compartilhadas sem porta reprova'],
  [{ portas: null }, null, 'portas null (smoke sem porta) passa'],
  [{ precisa: ['vite', 123] }, 'precisa', 'precisa com não-texto reprova'],
  [{ precisa: [] }, 'precisa', 'precisa vazio reprova (vigente sempre precisa de algo, ao menos pacote-runtime)'],
  // ci=true sem workflow executando o smoke fabricava cobertura de
  // CI (fixture é plataforma windows; runner é ubuntu e nenhum
  // workflow roda smoke vivo) — reprova nomeado, ci=false + motivo
  // segue o caminho declarado.
  [{ ci: true }, 'ci=true sem workflow', 'ci=true sem workflow que execute o smoke reprova (cobertura fabricada)'],
  [{ revisar_em: 'banana' }, 'revisar_em inválido', 'revisar_em não-data reprova'],
  [{ revisar_em: '2026-02-30' }, 'revisar_em inválido', 'revisar_em data inexistente reprova'],
  [{ revisar_em: '2020-01-01' }, 'revisar_em vencido', 'vigente com revisão vencida reprova'],
  [{ ultima_execucao: 'banana' }, 'ultima_execucao inválida', 'ultima_execucao inventada reprova'],
  [{ ultima_execucao: { quando: '2026-12-15', onde: 'PC', resultado: 'verde' } }, null, 'ultima_execucao objeto completo passa'],
  [{ ultima_execucao: '2026-12-17' }, null, 'ultima_execucao hoje passa'],
  [{ ultima_execucao: '2999-01-01' }, 'ultima_execucao no futuro', 'ultima_execucao futura reprova (prova fabricada)'],
  [{ ultima_execucao: { quando: '2026-12-18', onde: 'PC', resultado: 'verde' } }, 'ultima_execucao no futuro', 'ultima_execucao objeto futura reprova'],
]) {
  const errosExtra = validarManifesto(manifesto([vigente('smoke-a.mjs', extra)]), ['smoke-a.mjs'], HOJE);
  ok(trecho === null ? errosExtra.length === 0 : errosExtra.some((e) => e.includes(trecho)), rotulo);
}

// Leitura estrita: chave duplicada lavava o estado na leitura crua —
// "vigente" seguido de "historico" pulava comando/portas/ci/revisar
// sem reprovar. Duplicada (inclusive escapada) e overflow reprovam
// nomeados; válido lê exato.
for (const texto of [
  '{"schema":"boas/manifesto-smokes-v1","entradas":[{"arquivo":"smoke-a.mjs","estado":"vigente","estado":"historico","sistema":"hud","prova":"x"}]}',
  '{"schema":"boas/manifesto-smokes-v1","entradas":[],"entradas":[]}',
  '{"schema":"boas/manifesto-smokes-v1","entradas":[{"arquivo":"smoke-a.mjs","estado":"vigente","sistema":"hud","prova":"x","portas":{"vite":1e999}}]}',
]) {
  let lancou = '';
  try { lerManifesto(texto); } catch (e) { lancou = e.message; }
  ok(/duplicada|não-finito/.test(lancou), `manifesto com chave duplicada/overflow reprova na leitura: ${lancou}`);
}
ok(lerManifesto('{"schema":"boas/manifesto-smokes-v1","entradas":[]}').entradas.length === 0,
  'manifesto válido lê exato pelo parser estrito');

// Teste/vivo fora do padrão não roda nem reprovava: test_x.mjs
// (convenção Python do repo), x.test.mjs/x.smoke.mjs (convenção
// JS), smoke_x.mjs, spec-x.mjs e sub/test-x.mjs escapavam do
// agregador, do manifesto e do catálogo com a CI verde — mesmo
// escape já fechado no Python fora do discover. Reprova nomeado;
// governado, núcleo *-core.*, o agregador e script comum seguem.
for (const nome of ['test_x.mjs', 'x.test.mjs', 'test.mjs', 'smoke_x.mjs',
  'x.smoke.mjs', 'spec-x.mjs', 'bench_x.mjs', 'sub/test-x.mjs',
  'sub/smoke-x.mjs']) {
  ok(validarManifesto(manifesto([]), [nome], HOJE)
    .some((e) => e.includes(`${nome}: teste/vivo fora do padrão`)),
  `teste/vivo fora do padrão reprova nomeado: ${nome}`);
}
ok(validarManifesto(manifesto([vigente('smoke-a.mjs')]),
  ['smoke-a.mjs', 'test-x.mjs', 'smoke-canonico-core.mjs',
    'run-tests.mjs', 'run-tests-core.mjs', 'capture.mjs',
    'latest-x.mjs', 'contest-x.mjs'], HOJE).length === 0,
  'governado/núcleo/agregador/script comum não é fora do padrão');

// Real: manifesto versionado contra a pasta real (recursivo:
// subpasta com script reprova, não some do inventário).
const aqui = dirname(fileURLToPath(import.meta.url));
const real = lerManifesto(await readFile(resolve(aqui, 'manifesto-smokes.json'), 'utf8'));
const arquivos = (await readdir(aqui, { recursive: true }))
  .map((nome) => nome.replaceAll('\\', '/')).filter(ehScriptNode);
const erros = validarManifesto(real, arquivos, { conferirOrfas: true });
ok(erros.length === 0, `manifesto real cobre a pasta real${erros.length ? ': ' + erros.join('; ') : ''}`);
const c = contagemPorEstado(real);
ok(c.vigente > 0 && real.entradas.length === arquivos.filter(ehVivo).length,
  `contagem real: ${real.entradas.length} entradas (${c.vigente} vigentes, ${c.historico} históricos, ${c['substituido-por']} substituídos, ${c['bloqueado-dado']} bloqueados)`);

// gates-coast (vivo bloqueado-dado) reprova no exit code: imprimia
// ok:false e saía rc 0, e as saídas (lista) nem entravam no resumo —
// chamador por exit code lia "gates verdes" com gate vermelho.
{
  const { spawnSync } = await import('node:child_process');
  const { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = mkdtempSync(join(tmpdir(), 'boas-gates-coast-'));
  try {
    cpSync(resolve(aqui, '../public/data/coast'), join(tmp, 'data/coast'), { recursive: true });
    writeFileSync(join(tmp, 'data/official_surfaces.json'), '{"meshes":[]}');
    const rodar = () => spawnSync(process.execPath, [resolve(aqui, 'gates-coast.mjs'), tmp], { encoding: 'utf8' });
    const r1 = rodar();
    const g1 = JSON.parse(r1.stdout);
    ok(r1.status === 1 && g1.resumo.borda_cais_topo_vs_colisao === false && g1.resumo.saidas === true,
      'gates-coast com gate vermelho sai rc 1 e resumo inclui saidas');
    const globalPath = join(tmp, 'data/coast/setores/global.json');
    const global = JSON.parse(readFileSync(globalPath, 'utf8'));
    global.saidas[0].inclinacao = 9;
    writeFileSync(globalPath, JSON.stringify(global));
    const g2 = JSON.parse(rodar().stdout);
    ok(g2.resumo.saidas === false, 'saída íngreme reprova no resumo (lista não escapa)');
    writeFileSync(globalPath, '{"approved":false,' + readFileSync(globalPath, 'utf8').slice(1));
    const r3 = rodar();
    ok(r3.status !== 0 && /duplicada/.test(r3.stderr + r3.stdout),
      'chave duplicada no global da costa reprova na leitura estrita');
    ok(spawnSync(process.execPath, [resolve(aqui, 'gates-coast.mjs')], { encoding: 'utf8' }).status === 2,
      'gates-coast sem raiz sai rc 2 nomeando o uso');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// validate.mjs (gate do npm run check) e verificar-canonico.mjs liam
// JSON cru: sha256 duplicado (errado seguido do certo) aprovava o
// congelamento com 1/1 íntegros rc 0, e o mesmo valia p/ os contratos
// do validate (swimmable/waterLevel duplicados). Leitura estrita SSOT.
{
  const { spawnSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const { mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = mkdtempSync(join(tmpdir(), 'boas-canonico-'));
  try {
    const sha = createHash('sha256')
      .update(readFileSync(resolve(aqui, '../package.json'))).digest('hex');
    const registro = (shaTexto) => '{"id":"sonda","carimbos":[{"arquivo":'
      + '"prototypes/threejs-water-lab/package.json","sha256":' + shaTexto + '}]}';
    const rodar = (texto) => {
      const caminho = join(tmp, 'registro.json');
      writeFileSync(caminho, texto);
      return spawnSync(process.execPath,
        [resolve(aqui, 'verificar-canonico.mjs'), caminho], { encoding: 'utf8' });
    };
    const valido = rodar(registro(`"${sha}"`));
    ok(valido.status === 0 && /1\/1 íntegros/.test(valido.stdout),
      'verificar-canonico com registro válido segue íntegro rc 0');
    const dup = rodar(registro(`"${'0'.repeat(64)}","sha256":"${sha}"`));
    ok(dup.status !== 0 && /duplicada/.test(dup.stderr + dup.stdout),
      'sha256 duplicado no registro reprova nomeado (não lava o carimbo)');
    // Carimbo presente mas malformado (maiúsculas) ao lado de um íntegro
    // sumia do denominador e aprovava 1/1; sha256 null segue pendência
    // declarada (pacote de runtime do registro real), fora da contagem.
    const pacote = 'prototypes/threejs-water-lab/package.json';
    const malformado = rodar(JSON.stringify({ id: 'sonda', carimbos: [
      { arquivo: pacote, sha256: sha },
      { arquivo: 'prototypes/threejs-water-lab/src/main.js', sha256: sha.toUpperCase() },
      { arquivo: '../fora-do-repo.txt', sha256: sha },
    ] }));
    ok(malformado.status !== 0 && /carimbo malformado/.test(malformado.stderr)
      && /1\/3 íntegros/.test(malformado.stdout),
      'carimbo malformado/fora do repo reprova nomeado e entra no denominador');
    const pendente = rodar(JSON.stringify({ id: 'sonda', carimbos: [
      { arquivo: pacote, sha256: sha },
      { arquivo: 'prototypes/threejs-water-lab/public/world/runtime.json', sha256: null },
    ] }));
    ok(pendente.status === 0 && /1\/1 íntegros/.test(pendente.stdout),
      'sha256 null declarado segue pendência fora da contagem, sem reprovar');
    // Symlink dentro do repo apontando p/ fora: o caminho lexical
    // passava e readFile hasheava o alvo externo — congelamento
    // aprovava 1/1 conteúdo que não está no repo. Mesma régua do
    // manifesto gerado (symlink nas raízes reprova nomeado).
    {
      const { copyFileSync, mkdirSync, symlinkSync } = await import('node:fs');
      const repoTmp = join(tmp, 'repo-link');
      const labTmp = join(repoTmp, 'prototypes', 'threejs-water-lab');
      mkdirSync(join(labTmp, 'scripts'), { recursive: true });
      copyFileSync(resolve(aqui, 'verificar-canonico.mjs'),
        join(labTmp, 'scripts', 'verificar-canonico.mjs'));
      copyFileSync(resolve(aqui, 'lfs-pointer-core.mjs'),
        join(labTmp, 'scripts', 'lfs-pointer-core.mjs'));
      writeFileSync(join(labTmp, 'scripts', 'gerar-notices.mjs'),
        'export const parseJsonEstrito = (t) => JSON.parse(t);\n');
      const fora = join(tmp, 'fora-do-repo.txt');
      writeFileSync(fora, 'conteudo fora do repo\n');
      writeFileSync(join(repoTmp, 'real.txt'), 'conteudo dentro do repo\n');
      const shaDe = (caminho) => createHash('sha256')
        .update(readFileSync(caminho)).digest('hex');
      const rodarLink = (arquivo, caminhoHash) => {
        const caminho = join(tmp, 'registro-link.json');
        writeFileSync(caminho, JSON.stringify({ id: 'sonda', carimbos: [
          { arquivo, sha256: shaDe(caminhoHash) },
        ] }));
        return spawnSync(process.execPath,
          [join(labTmp, 'scripts', 'verificar-canonico.mjs'), caminho],
          { encoding: 'utf8' });
      };
      const regular = rodarLink('real.txt', join(repoTmp, 'real.txt'));
      ok(regular.status === 0 && /1\/1 íntegros/.test(regular.stdout),
        'arquivo regular dentro do repo segue íntegro no verificador');
      let linkCriado = true;
      try { symlinkSync(fora, join(repoTmp, 'link.txt')); }
      catch { linkCriado = false; }
      if (linkCriado) {
        const comLink = rodarLink('link.txt', fora);
        ok(comLink.status === 1 && /symlink/.test(comLink.stderr)
          && /0\/1 íntegros/.test(comLink.stdout),
          'symlink p/ fora do repo reprova nomeado, sem hashear o alvo externo');
      }
      // Ponteiro LFS frouxo: cabeçalho canônico + payload arbitrário
      // aprovava 1/1 conferindo o oid declarado, nunca o conteúdo;
      // ponteiro sem size idem (bytes 0). Parser estrito SSOT
      // (lfs-pointer-core.mjs, espelho do Python): acima do teto é
      // arquivo comum hasheado inteiro, malformado reprova nomeado,
      // ponteiro canônico segue conferindo por oid+size.
      const oid = 'a'.repeat(64);
      const cabeca = `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\n`;
      const rodarCarimbo = (conteudo, carimbo) => {
        writeFileSync(join(repoTmp, 'asset.glb'), conteudo);
        const caminho = join(tmp, 'registro-lfs.json');
        writeFileSync(caminho, JSON.stringify({ id: 'sonda', carimbos: [
          { arquivo: 'asset.glb', ...carimbo },
        ] }));
        return spawnSync(process.execPath,
          [join(labTmp, 'scripts', 'verificar-canonico.mjs'), caminho],
          { encoding: 'utf8' });
      };
      const falso = rodarCarimbo(`${cabeca}size 123456\n${'X'.repeat(5000)}`,
        { sha256: oid, bytes: 123456 });
      ok(falso.status === 1 && /0\/1 íntegros/.test(falso.stdout),
        'cabeçalho de ponteiro + payload não aprova pelo oid declarado');
      const semSize = rodarCarimbo(cabeca, { sha256: oid });
      ok(semSize.status === 1 && /ponteiro Git LFS malformado/.test(semSize.stderr),
        'ponteiro sem size reprova nomeado (não vale bytes 0)');
      const canonico = rodarCarimbo(`${cabeca}size 123456\n`,
        { sha256: oid, bytes: 123456 });
      ok(canonico.status === 0 && /1\/1 íntegros/.test(canonico.stdout),
        'ponteiro LFS canônico segue íntegro por oid+size');
    }
    // Manifesto gerado omitia vendor/ (Rapier importado pelo main) e
    // public/assets (carro/Torino servidos): congelamento aprovava
    // troca de física/asset sem divergir. Raízes cobrem public inteiro.
    const gerado = spawnSync(process.execPath,
      [resolve(aqui, 'verificar-canonico.mjs'), '--gerar-manifesto'], { encoding: 'utf8' });
    const arquivosGerados = new Set(
      JSON.parse(gerado.stdout).map((e) => e.arquivo));
    ok(gerado.status === 0
      && arquivosGerados.has('prototypes/threejs-water-lab/vendor/rapier3d-compat/rapier.es.js')
      && arquivosGerados.has('prototypes/threejs-water-lab/public/assets/vehicles/car-v14.json')
      && arquivosGerados.has('prototypes/threejs-water-lab/public/CREDITS.txt'),
      'manifesto gerado congela vendor do Rapier e assets/créditos servidos');
    // Symlink dentro das raízes sumia do manifesto (isFile/isDirectory
    // falsos) com rc 0: código servido pelo Vite através do link fora
    // do congelamento. Argumento extra também era ignorado em silêncio.
    const extra = spawnSync(process.execPath,
      [resolve(aqui, 'verificar-canonico.mjs'), '--gerar-manifesto', 'extra'],
      { encoding: 'utf8' });
    ok(extra.status === 2 && /uso:/.test(extra.stderr),
      'argumento extra após --gerar-manifesto reprova nomeado rc 2');
    {
      const { copyFileSync, mkdirSync, symlinkSync } = await import('node:fs');
      const labTmp = join(tmp, 'lab');
      for (const d of ['scripts', 'src', 'vendor', 'public']) {
        mkdirSync(join(labTmp, d), { recursive: true });
      }
      copyFileSync(resolve(aqui, 'verificar-canonico.mjs'),
        join(labTmp, 'scripts', 'verificar-canonico.mjs'));
      copyFileSync(resolve(aqui, 'lfs-pointer-core.mjs'),
        join(labTmp, 'scripts', 'lfs-pointer-core.mjs'));
      writeFileSync(join(labTmp, 'scripts', 'gerar-notices.mjs'),
        'export const parseJsonEstrito = (t) => JSON.parse(t);\n');
      writeFileSync(join(labTmp, 'src', 'real.js'), 'export {};\n');
      for (const f of ['package.json', 'package-lock.json', 'index.html']) {
        writeFileSync(join(labTmp, f), '{}\n');
      }
      let linkCriado = true;
      try {
        symlinkSync(join(labTmp, 'src', 'real.js'), join(labTmp, 'src', 'link.js'));
      } catch { linkCriado = false; }
      if (linkCriado) {
        const comLink = spawnSync(process.execPath,
          [join(labTmp, 'scripts', 'verificar-canonico.mjs'), '--gerar-manifesto'],
          { encoding: 'utf8' });
        ok(comLink.status === 2 && /symlink/.test(comLink.stderr)
          && /link\.js/.test(comLink.stderr),
          'symlink nas raízes reprova nomeado no manifesto, sem sumir rc 0');
      }
    }
    const fonteValidate = readFileSync(resolve(aqui, 'validate.mjs'), 'utf8');
    ok(!fonteValidate.includes('JSON.parse(')
      && fonteValidate.includes('parseJsonEstrito'),
      'validate.mjs lê os contratos pelo parser estrito SSOT, sem JSON.parse cru');
    const v = spawnSync(process.execPath, [resolve(aqui, 'validate.mjs')],
      { encoding: 'utf8' });
    ok(v.status === 0 && JSON.parse(v.stdout).ok === true,
      'validate.mjs real segue verde com os contratos versionados');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// smoke-authored-network (vigente) aprovava rede vazia: lanes/
// connectors/walks 0/0 davam passed:true rc 0, chave duplicada lavava
// as lanes na leitura crua e --chek/--walk quebrado eram ignorados.
{
  const { spawnSync } = await import('node:child_process');
  const { existsSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = mkdtempSync(join(tmpdir(), 'boas-rede-autoral-'));
  try {
    const rodar = (texto, args = []) => {
      const caminho = join(tmp, 'rede.json');
      writeFileSync(caminho, texto);
      return spawnSync(process.execPath,
        [resolve(aqui, 'smoke-authored-network.mjs'), caminho, ...args],
        { encoding: 'utf8', env: { ...process.env, OUT_DIR: join(tmp, 'out') } });
    };
    const vazia = '{"road_network":{"lanes":[],"connectors":[]},'
      + '"navigation":{"nodes":[],"edges":[]},"meshes":[]}';
    const rVazia = rodar(vazia);
    ok(rVazia.status === 2 && /rede vazia/.test(rVazia.stderr)
      && !existsSync(join(tmp, 'out')),
      'rede vazia reprova rc 2 sem escrever relatório (não aprova 0/0)');
    const dup = '{"road_network":{"lanes":[{"id":"x"}],"lanes":[],"connectors":[]},'
      + '"navigation":{"nodes":[],"edges":[]},"meshes":[]}';
    const rDup = rodar(dup);
    ok(rDup.status === 2 && /duplicada/.test(rDup.stderr),
      'lanes duplicada reprova na leitura estrita (não lava a rede)');
    ok(rodar(vazia, ['--chek']).status === 2
      && rodar(vazia, ['--walk', '0']).status === 2
      && rodar(vazia, ['--walk', 'abc']).status === 2,
      'argumento desconhecido e --walk quebrado reprovam rc 2');
    const malha = (layer, role, collision) => ({ layer, role, collision,
      positions: [-10, 0, -10, 30, 0, -10, 30, 0, 10, -10, 0, 10],
      indices: [0, 2, 1, 0, 3, 2] });
    const valida = JSON.stringify({
      road_network: {
        lanes: [{ id: 'a', points: [[0, 0, 0], [20, 0, 0]] }],
        connectors: [{ id: 'c', from_lane: 'a', to_lane: 'a', junction: 'j',
          points: [[20, 0, 0], [10, 0, 0], [0, 0, 0]] }],
      },
      navigation: {
        nodes: [{ id: 'n1', position: [0, 0, 5] }, { id: 'n2', position: [20, 0, 5] }],
        edges: [{ from: 'n1', to: 'n2', kind: 'sidewalk' }],
      },
      meshes: [malha('visual', 'carriageway', null), malha('collision', 'ground', 'ground')],
    });
    const rValida = rodar(valida, ['--walk', '1']);
    ok(rValida.status === 0 && /"passed": true/.test(rValida.stdout)
      && /"lanes": "1\/1/.test(rValida.stdout),
      'rede sintética válida segue aprovando 1/1 rc 0');
    const orfa = valida.replace('"to":"n2"', '"to":"fantasma"');
    const rOrfa = rodar(orfa, ['--walk', '1']);
    ok(rOrfa.status === 2 && /órfã/.test(rOrfa.stderr),
      'aresta órfã reprova nomeada (não some do walks em silêncio)');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// Provas vigentes contra dado real liam o arquivo com JSON.parse cru:
// release/sha256 (runtime.json) e approved/status (grafo/slice)
// duplicados lavavam o manifesto/dado com a última chave vencendo,
// furando o parser estrito que o runtime já usa.
{
  const { readFileSync } = await import('node:fs');
  for (const arquivo of ['prova-urban-slice-release.mjs',
    'prova-npc-grafo-real.mjs', 'prova-spawns-npc-reais.mjs',
    'prova-costura-real.mjs']) {
    const fonte = readFileSync(resolve(aqui, arquivo), 'utf8');
    // costura delega ao loader (text() + estrito no pedestrianSource);
    // as demais parseiam direto. Nenhuma lê o dado com JSON.parse cru.
    ok(!fonte.includes('JSON.parse(')
      && (fonte.includes('parseJsonEstrito') || fonte.includes('text:async')),
      arquivo + ' lê o dado real pelo parser estrito SSOT, sem JSON.parse cru');
  }
}

// live-coast (teste real da costa) lia global/setores/superfícies com
// JSON.parse cru — "approved" duplicado lavava a candidata e o erro
// saía opaco rio abaixo — e ignorava argumento quebrado: typo de
// --antes rodava o nado atual fingindo a comparação com o antigo.
{
  const { spawnSync } = await import('node:child_process');
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = mkdtempSync(join(tmpdir(), 'boas-live-coast-'));
  try {
    mkdirSync(join(tmp, 'data/coast/setores'), { recursive: true });
    writeFileSync(join(tmp, 'data/coast/setores/global.json'),
      '{"approved":true,"approved":false,"setores":[]}');
    writeFileSync(join(tmp, 'data/official_surfaces.json'), '{"meshes":[]}');
    const rodar = (...args) => spawnSync(process.execPath,
      [resolve(aqui, 'live-coast.mjs'), ...args], { encoding: 'utf8' });
    const dup = rodar(tmp);
    ok(dup.status !== 0 && /duplicada/.test(dup.stderr + dup.stdout),
      'live-coast reprova approved duplicado na leitura estrita');
    ok(rodar(tmp, '--ante').status === 2,
      'live-coast com typo de --antes sai rc 2 nomeando o uso');
    ok(rodar(tmp, '--antes', 'extra').status === 2,
      'live-coast com argumento extra sai rc 2 nomeando o uso');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

console.log(n + '/' + n + ' verdes');
