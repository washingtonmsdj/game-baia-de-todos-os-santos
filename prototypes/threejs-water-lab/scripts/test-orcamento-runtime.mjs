// Testes do orçamento de runtime v1 (nº 15, Fase A): núcleo puro,
// sem navegador/rede. Inclui o guarda SSOT JSON × constante do núcleo.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ORCAMENTO_V1, avaliarOrcamento, agregarAmostras, tetosGateD,
} from './orcamento-runtime-core.mjs';
import { GATE_D_DEFAULTS } from './gates-de-core.mjs';
import { analisarArgsChunk, medirChunks } from './check-chunk-budget.mjs';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

const cenaBoa = (extra = {}) => ({
  fpsMediano: 30, frameMsP95: 35, cpuMsP95: 20, callsMax: 450,
  triangulosMax: 900_000, longFramesPct: 0.5, escalaQualidadeFinal: 1,
  pixelRatioFinal: 1.25, ...extra,
});
const medicaoBoa = (extra = {}) => ({
  modo: 'aceite', buildCanonico: 'v0', approved: false, contextLost: false, fallback: [],
  foco: { hasFocus: true, visibilityState: 'visible' }, cache: 'frio',
  boot: { duracaoMs: 15_000, bytesAteJogavel: 20_000_000 },
  chunk: { inicialGzipBytes: 500_000, rapierGzipBytes: 800_000 },
  cenas: {
    'spawn-dia': cenaBoa(), waterfront: cenaBoa(),
    'spawn-chuva': cenaBoa({ buildCanonico: null }),
    'overview-topdown': cenaBoa(),
  },
  ...extra,
});
// Orçamento sintético com tudo calibrado: estouro vira falha.
const calibrado = JSON.parse(JSON.stringify(ORCAMENTO_V1));
for (const t of Object.values(calibrado.tetosCena)) t.calibrado = true;
for (const c of calibrado.cenas) c.callsMax.calibrado = true;
calibrado.boot.duracaoMsMax.calibrado = true;
calibrado.chunk.inicialGzipBytesMax.calibrado = true;
calibrado.chunk.rapierGzipBytesMax.calibrado = true;

ok('SSOT: JSON versionado é idêntico à constante do núcleo', () => {
  const caminho = join(dirname(fileURLToPath(import.meta.url)),
    '..', '..', '..', 'docs', 'reports', 'perf', 'orcamento-runtime-v1.json');
  assert.deepEqual(JSON.parse(readFileSync(caminho, 'utf8')), ORCAMENTO_V1);
});
ok('gate D lê os tetos do orçamento (sem teto divergente solto)', () => {
  assert.deepEqual(GATE_D_DEFAULTS, tetosGateD());
});
ok('dentro do teto aprova (aceite, tudo calibrado)', () => {
  const r = avaliarOrcamento(medicaoBoa(), calibrado);
  assert.equal(r.ok, true, r.falhas.join('; '));
});
ok('calls acima do teto calibrado reprova com cena nomeada', () => {
  const m = medicaoBoa(); m.cenas.waterfront.callsMax = 900;
  const r = avaliarOrcamento(m, calibrado);
  assert.equal(r.ok, false); assert.match(r.falhas.join(), /waterfront callsMax/);
  assert.equal(r.porCena.waterfront.ok, false);
});
ok('FPS/p95/boot/chunk acima do teto calibrado reprovam', () => {
  const m = medicaoBoa({ boot: { duracaoMs: 89_000, bytesAteJogavel: 1 },
    chunk: { inicialGzipBytes: 1_240_000, rapierGzipBytes: 800_000 } });
  m.cenas['spawn-dia'].fpsMediano = 12;
  m.cenas['spawn-dia'].frameMsP95 = 80;
  const r = avaliarOrcamento(m, calibrado);
  assert.equal(r.ok, false);
  for (const trecho of [/fpsMediano/, /frameMsP95/, /boot duracaoMs/, /chunk inicialGzipBytes/])
    assert.match(r.falhas.join('\n'), trecho);
});
ok('teto proposto (não calibrado) só avisa, não reprova', () => {
  const m = medicaoBoa(); m.cenas['spawn-dia'].fpsMediano = 12;
  m.cenas['spawn-dia'].callsMax = 550; // teto spawn-dia proposto 500
  const r = avaliarOrcamento(m); // ORCAMENTO_V1 real
  assert.equal(r.ok, true, r.falhas.join('; '));
  assert.match(r.avisos.join('\n'), /fpsMediano/);
  assert.match(r.avisos.join('\n'), /spawn-dia callsMax/);
});
ok('campo ausente reprova nomeado, nunca zero silencioso', () => {
  const m = medicaoBoa(); delete m.cenas.waterfront.callsMax;
  delete m.boot.duracaoMs;
  const r = avaliarOrcamento(m, calibrado);
  assert.equal(r.ok, false);
  assert.match(r.falhas.join('\n'), /waterfront callsMax: campo ausente/);
  assert.match(r.falhas.join('\n'), /boot duracaoMs \(p95\): campo ausente/);
});
ok('cena ausente reprova; cena fora do orçamento avisa', () => {
  const m = medicaoBoa(); delete m.cenas['overview-topdown'];
  m.cenas['vista-nova'] = cenaBoa();
  const r = avaliarOrcamento(m, calibrado);
  assert.equal(r.ok, false);
  assert.match(r.falhas.join(), /overview-topdown: ausente/);
  assert.match(r.avisos.join(), /vista-nova: fora do orçamento/);
});
ok('qualidade degradada reprova em aceite calibrado', () => {
  const m = medicaoBoa(); m.cenas['spawn-dia'].escalaQualidadeFinal = 0.7;
  const r = avaliarOrcamento(m, calibrado);
  assert.equal(r.ok, false); assert.match(r.falhas.join(), /escalaQualidadeFinal/);
});
ok('fallback, buildCanonico!=v0, approved!=false e cache omisso reprovam', () => {
  for (const extra of [
    { fallback: ['ruas:corredor'] }, { buildCanonico: null },
    { approved: true }, { cache: undefined },
  ]) {
    const r = avaliarOrcamento(medicaoBoa(extra), calibrado);
    assert.equal(r.ok, false, JSON.stringify(extra));
  }
});
ok('aceite sem foco é execução inválida; registro só avisa', () => {
  const semFoco = { foco: { hasFocus: false, visibilityState: 'visible' } };
  assert.equal(avaliarOrcamento(medicaoBoa(semFoco), calibrado).ok, false);
  const r = avaliarOrcamento(medicaoBoa({ ...semFoco, modo: 'registro' }), calibrado);
  assert.equal(r.ok, true, r.falhas.join('; '));
});
ok('registro: FPS baixo não reprova, calls alto reprova', () => {
  const m = medicaoBoa({ modo: 'registro' });
  m.cenas['spawn-dia'].fpsMediano = 5;
  assert.equal(avaliarOrcamento(m, calibrado).ok, true);
  m.cenas['spawn-dia'].callsMax = 900;
  assert.equal(avaliarOrcamento(m, calibrado).ok, false);
});
ok('boot bytes sem teto v1 e Rapier sem chunk são aviso de registro', () => {
  const m = medicaoBoa({ chunk: { inicialGzipBytes: 500_000, rapierGzipBytes: null } });
  const r = avaliarOrcamento(m);
  assert.equal(r.ok, true, r.falhas.join('; '));
  assert.match(r.avisos.join('\n'), /bytesAteJogavel: sem teto v1/);
  assert.match(r.avisos.join('\n'), /rapierGzipBytes: sem chunk próprio/);
});
ok('agregarAmostras: medianas/máximos/long-frames honestos', () => {
  const amostras = [0, 1, 2, 3].map((i) => ({
    fps: 28 + i, calls: 400 + i * 10, triangles: 800_000,
    frameMsP95: 36, cpuMsP95: 20, geometries: 300, textures: 40,
    programs: 25, longFrames: i, samples: i * 100, escala: 1, pixelRatio: 1.25,
  }));
  const c = agregarAmostras(amostras);
  assert.equal(c.fpsMediano, 30); assert.equal(c.callsMax, 430);
  assert.equal(c.longFramesPct, 1); assert.equal(c.escalaQualidadeFinal, 1);
  assert.equal(agregarAmostras([]).fpsMediano, null);
});
ok('contextLost true/omito e pixelRatio acima do hardware reprovam', () => {
  assert.equal(avaliarOrcamento(medicaoBoa({ contextLost: true }), calibrado).ok, false);
  const sem = medicaoBoa(); delete sem.contextLost;
  assert.match(avaliarOrcamento(sem, calibrado).falhas.join(), /contextLost/);
  const m = medicaoBoa(); m.cenas['spawn-dia'].pixelRatioFinal = 2;
  const r = avaliarOrcamento(m, calibrado);
  assert.equal(r.ok, false); assert.match(r.falhas.join(), /pixelRatioFinal/);
});
ok('registro: tempo de boot não reprova (VM não é o piso), aceite reprova', () => {
  const lento = { boot: { duracaoMs: 89_000, bytesAteJogavel: 1 } };
  assert.equal(avaliarOrcamento(medicaoBoa({ ...lento, modo: 'registro' }), calibrado).ok, true);
  assert.equal(avaliarOrcamento(medicaoBoa(lento), calibrado).ok, false);
});
ok('cena/boot não medidos declarados: incompleto nomeado, sem spam', () => {
  const m = medicaoBoa({ boot: { naoMedido: 'attach sem reload' } });
  m.cenas['spawn-chuva'] = { naoMedida: 'attach sem navegação própria' };
  const r = avaliarOrcamento(m, calibrado);
  assert.equal(r.ok, false);
  assert.match(r.falhas.join('\n'), /boot: não medido/);
  assert.match(r.falhas.join('\n'), /spawn-chuva: não medida/);
  assert.doesNotMatch(r.falhas.join('\n'), /campo ausente/);
});
ok('agregarAmostras: contextLost e foco durante a cena', () => {
  const base = { fps: 30, calls: 1, triangles: 1, frameMsP95: 1, cpuMsP95: 1,
    longFrames: 0, samples: 0, escala: 1, pixelRatio: 1,
    foco: true, visibilityState: 'visible', contextLost: false };
  assert.equal(agregarAmostras([base]).focoSempre, true);
  assert.equal(agregarAmostras([base, { ...base, foco: false }]).focoSempre, false);
  assert.equal(agregarAmostras([{ ...base, contextLost: true }]).contextLostAlgum, true);
});
ok('longFramesPct usa totalSamples monotônico, não a janela capada', () => {
  // samples satura em 240 (cap do perfSnapshot); longFrames é
  // cumulativo. Delta de samples fabricava 48% p/ ~3% real ou null.
  const amostras = [
    { longFrames: 6, samples: 240, totalSamples: 900 },
    { longFrames: 35, samples: 240, totalSamples: 1800 },
  ];
  assert.ok(Math.abs(agregarAmostras(amostras).longFramesPct - (29 / 900) * 100) < 1e-9);
  // Contador resetado no meio da cena: null nomeado, nunca % negativo.
  assert.equal(agregarAmostras([
    { longFrames: 100, samples: 0, totalSamples: 0 },
    { longFrames: 0, samples: 240, totalSamples: 1000 },
  ]).longFramesPct, null);
});
ok('check-chunk: flag desconhecida/duplicada/vazia reprova, não vira aviso', () => {
  // Typo "--exigirr" era ignorado: gate acima do teto saía 0 (aviso).
  assert.throws(() => analisarArgsChunk(['--exigirr']), /opção desconhecida: --exigirr/);
  assert.throws(() => analisarArgsChunk(['posicional']), /opção desconhecida/);
  assert.throws(() => analisarArgsChunk(['--exigir', '--exigir']), /duplicado/);
  assert.throws(() => analisarArgsChunk(['--dist', 'a', '--dist=b']), /duplicado/);
  assert.throws(() => analisarArgsChunk(['--dist=']), /não vazio/);
  assert.throws(() => analisarArgsChunk(['--dist']), /exige um valor/);
  assert.throws(() => analisarArgsChunk(['--teto-inicial', 'abc']), /inválido/);
  assert.deepEqual(
    analisarArgsChunk(['--exigir', '--dist', 'x', '--teto-inicial=100']),
    { exigir: true, dist: 'x', tetoInicial: 100 },
  );
  assert.deepEqual(analisarArgsChunk([]), { exigir: false, dist: null, tetoInicial: null });
});
ok('medição impossível (negativa/fora do domínio) reprova, não aprova aceite', () => {
  // Negativo passava em todo teto "max": aceite aprovava com
  // frameMsP95/calls/triângulos/chunk negativos e % negativo.
  const m = medicaoBoa({
    boot: { duracaoMs: -15_000, bytesAteJogavel: -20_000_000 },
    chunk: { inicialGzipBytes: -500_000, rapierGzipBytes: -800_000 },
  });
  Object.assign(m.cenas['spawn-dia'], {
    frameMsP95: -35, cpuMsP95: -20, callsMax: -450,
    triangulosMax: -900_000, longFramesPct: -0.5, pixelRatioFinal: -1.25,
  });
  const r = avaliarOrcamento(m); // tetos reais, nem todos calibrados
  assert.equal(r.ok, false);
  for (const trecho of [/frameMsP95: valor impossível/, /callsMax: valor impossível/,
    /longFramesPct: valor impossível/, /boot duracaoMs \(p95\): valor impossível/,
    /chunk inicialGzipBytes: valor impossível/])
    assert.match(r.falhas.join('\n'), trecho);
  assert.equal(r.porCena['spawn-dia'].ok, false);
  // Fora do domínio pelo outro lado também: % > 100 e escala > 1.
  const m2 = medicaoBoa();
  m2.cenas.waterfront.longFramesPct = 150;
  m2.cenas.waterfront.escalaQualidadeFinal = 2;
  const r2 = avaliarOrcamento(m2, calibrado);
  assert.equal(r2.ok, false);
  assert.match(r2.falhas.join('\n'), /longFramesPct: valor impossível 150/);
  assert.match(r2.falhas.join('\n'), /escalaQualidadeFinal: valor impossível 2/);
  // Fronteiras válidas seguem aprovando.
  const m3 = medicaoBoa();
  m3.cenas.waterfront.longFramesPct = 0;
  m3.cenas.waterfront.escalaQualidadeFinal = 1;
  assert.equal(avaliarOrcamento(m3, calibrado).ok, true);
});
ok('check-chunk: manifest incompleto não subconta o grafo inicial', () => {
  // Import sem chave/file ausente fazia o chunk sumir da conta e o
  // inicial medir 0 B (verde até com --exigir). Manifest quebrado
  // cai p/ soma conservadora rotulada; grafo íntegro segue medindo
  // só o inicial, sem o chunk preguiçoso.
  const dist = mkdtempSync(join(tmpdir(), 'boas-chunk-'));
  try {
    mkdirSync(join(dist, 'assets'));
    mkdirSync(join(dist, '.vite'));
    writeFileSync(join(dist, 'assets', 'index.js'), 'a');
    writeFileSync(join(dist, 'assets', 'grande.js'), 'x'.repeat(200_000));
    const manifest = (m) => writeFileSync(
      join(dist, '.vite', 'manifest.json'), JSON.stringify(m));
    const soma = () => medirChunks(dist).arquivos
      .reduce((s, a) => s + a.gzipBytes, 0);

    manifest({ 'index.html': { file: 'assets/index.js', isEntry: true, imports: ['src/g.js'] } });
    let m = medirChunks(dist);
    assert.equal(m.metodo, 'soma-dist-assets-manifest-incompleto');
    assert.equal(m.inicialGzipBytes, soma());

    manifest({
      'index.html': { file: 'assets/index.js', isEntry: true, imports: ['src/g.js'] },
      'src/g.js': { file: 'assets/ausente.js' },
    });
    m = medirChunks(dist);
    assert.equal(m.metodo, 'soma-dist-assets-manifest-incompleto');
    assert.equal(m.inicialGzipBytes, soma());

    manifest({ 'index.html': { file: 'assets/ausente.js', isEntry: true } });
    m = medirChunks(dist);
    assert.equal(m.metodo, 'soma-dist-assets-manifest-incompleto');
    assert.ok(m.inicialGzipBytes > 0);

    manifest({
      'index.html': { file: 'assets/index.js', isEntry: true, imports: ['src/g.js'] },
      'src/g.js': { file: 'assets/grande.js' },
    });
    m = medirChunks(dist);
    assert.equal(m.metodo, 'manifest-vite-grafo-inicial');
    assert.equal(m.inicialGzipBytes, soma());
    assert.equal(m.inicialBytes, 200_001);

    // isEntry coagido não é entrada: "false"/1/[] apontando p/ o
    // chunk mínimo subcontava o inicial (1 B) em vez da soma.
    for (const isEntry of ['false', 1, []]) {
      manifest({ 'index.html': { file: 'assets/index.js', isEntry } });
      m = medirChunks(dist);
      assert.equal(m.metodo, 'soma-dist-assets-sem-manifest');
      assert.equal(m.inicialBytes, 200_001);
      assert.equal(m.inicialGzipBytes, soma());
    }

    // Chave duplicada no manifest (raiz ou aninhada) fazia a última
    // vencer no JSON.parse cru: entrada grande lavada p/ o chunk
    // mínimo media 1 B de inicial. Parser estrito reprova a leitura
    // e a conta cai p/ soma conservadora rotulada.
    for (const bruto of [
      '{"index.html":{"file":"assets/grande.js","isEntry":true},'
        + '"index.html":{"file":"assets/index.js","isEntry":true}}',
      '{"index.html":{"file":"assets/grande.js",'
        + '"file":"assets/index.js","isEntry":true}}',
    ]) {
      writeFileSync(join(dist, '.vite', 'manifest.json'), bruto);
      m = medirChunks(dist);
      assert.equal(m.metodo, 'soma-dist-assets-manifest-incompleto');
      assert.equal(m.inicialBytes, 200_001);
      assert.equal(m.inicialGzipBytes, soma());
    }
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
console.log(`${n}/${n} testes orçamento runtime verdes`);
