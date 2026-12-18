// Testes do orçamento de runtime v1 (nº 15, Fase A): núcleo puro,
// sem navegador/rede. Inclui o guarda SSOT JSON × constante do núcleo.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ORCAMENTO_V1, avaliarOrcamento, agregarAmostras, tetosGateD,
  percentil, mediana,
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
  // Amostra finita impossível não some na mediana/máximo: fps
  // -100/1e308 entre sãos agregava mediano 30 e o aceite
  // aprovava snapshot corrompido. Impossível vale agregado
  // null (reprova nomeado rio abaixo); são segue exato.
  const com = (campo, valor) => amostras.map((s, i) => (
    i === 0 ? { ...s, [campo]: valor } : s));
  assert.equal(agregarAmostras(com('fps', -100)).fpsMediano, null);
  assert.equal(agregarAmostras(com('fps', 1e308)).fpsMin, null);
  assert.equal(agregarAmostras(com('calls', -5)).callsMax, null);
  assert.equal(agregarAmostras(com('calls', 400.5)).callsMediano, null);
  assert.equal(agregarAmostras(com('frameMsP95', -5)).frameMsP95, null);
  // Piso do produtor (FRAME_MS_MIN): p95 presente abaixo de
  // 1 ms não vem do perfSnapshot — agregava 0 e o aceite
  // aprovava pelo teto "max". No piso exato segue válido em
  // qualquer tier (monitor rápido); CPU 0 segue legítima.
  assert.equal(agregarAmostras(com('frameMsP95', 0)).frameMsP95, null);
  assert.equal(agregarAmostras(com('frameMsP95', 0.999)).frameMsP95, null);
  assert.equal(agregarAmostras(
    amostras.map((s) => ({ ...s, frameMsP95: 1 }))).frameMsP95, 1);
  assert.equal(agregarAmostras(com('cpuMsP95', 0)).cpuMsP95, 20);
  assert.equal(agregarAmostras(com('escala', 2)).escalaQualidadeFinal, null);
  // Piso do produtor idem p/ escala (menor ESCALAS_QUALIDADE):
  // 1e-308/0,5 agregava exato e o aceite aprovava só com aviso
  // do teto não calibrado. No piso exato (0,7) segue válido —
  // tier media de PC fraco é medição sã, não absurdo.
  assert.equal(agregarAmostras(com('escala', 1e-308)).escalaQualidadeFinal, null);
  assert.equal(agregarAmostras(com('escala', 0.5)).escalaQualidadeFinal, null);
  assert.equal(agregarAmostras(
    amostras.map((s) => ({ ...s, escala: 0.7 }))).escalaQualidadeFinal, 0.7);
  // Entre degraus também é impossível: o produtor só emite
  // ESCALAS_QUALIDADE (1/0,85/0,7) — 0,99 agregava exato e
  // aprovava o aceite, e no meio da cena somia atrás do final
  // são. Degrau são segue exato em qualquer tier.
  assert.equal(agregarAmostras(com('escala', 0.99)).escalaQualidadeFinal, null);
  assert.equal(agregarAmostras(com('escala', 0.71)).escalaQualidadeFinal, null);
  assert.equal(agregarAmostras(
    amostras.map((s) => ({ ...s, escala: 0.85 }))).escalaQualidadeFinal, 0.85);
  assert.equal(agregarAmostras(com('pixelRatio', 1e308)).pixelRatioFinal, null);
  // Piso do produtor (PIXEL_RATIO_MIN): pixelRatio positivo
  // minúsculo também é impossível — 1e-308 agregava exato e o
  // aceite aprovava pelo teto "max". No piso exato segue válido
  // em qualquer tier (resolução baixa declarada não é absurdo).
  assert.equal(agregarAmostras(com('pixelRatio', 1e-308)).pixelRatioFinal, null);
  assert.equal(agregarAmostras(com('pixelRatio', 0.099)).pixelRatioFinal, null);
  assert.equal(agregarAmostras(
    amostras.map((s) => ({ ...s, pixelRatio: 0.1 }))).pixelRatioFinal, 0.1);
  assert.equal(agregarAmostras(amostras).fpsMediano, 30);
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
  assert.equal(agregarAmostras([base]).contextLostAlgum, false);
  // Ausente/null/coagido ou cena vazia não prova contexto são:
  // virava false inventado e o aceite aprovava sem medição.
  const semContexto = { ...base }; delete semContexto.contextLost;
  assert.equal(agregarAmostras([semContexto]).contextLostAlgum, true);
  assert.equal(agregarAmostras([{ ...base, contextLost: null }]).contextLostAlgum, true);
  assert.equal(agregarAmostras([{ ...base, contextLost: 1 }]).contextLostAlgum, true);
  assert.equal(agregarAmostras([base, semContexto]).contextLostAlgum, true);
  assert.equal(agregarAmostras([]).contextLostAlgum, true);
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
  // Reset mascarado pela recuperação: só os extremos eram
  // conferidos e 94 long/100 frames antes do reset sumiam da
  // conta (3,2% fingido p/ ~6,8% real). Contador que anda p/
  // trás em qualquer amostra vale null, idem fracionário/
  // negativo/sem contador no meio e delta long > delta total.
  assert.equal(agregarAmostras([
    { longFrames: 6, totalSamples: 900 },
    { longFrames: 100, totalSamples: 1000 },
    { longFrames: 0, totalSamples: 0 },
    { longFrames: 35, totalSamples: 1800 },
  ]).longFramesPct, null, 'reset mascarado fabricou %');
  assert.equal(agregarAmostras([
    { longFrames: 0.5, totalSamples: 0.5 },
    { longFrames: 1.5, totalSamples: 100.5 },
  ]).longFramesPct, null, 'contador fracionário fabricou %');
  assert.equal(agregarAmostras([
    { longFrames: -10, totalSamples: -1000 },
    { longFrames: 0, totalSamples: 0 },
  ]).longFramesPct, null, 'contador negativo fabricou %');
  assert.equal(agregarAmostras([
    { longFrames: 0, totalSamples: 0 },
    { fps: 30 },
    { longFrames: 1, totalSamples: 100 },
  ]).longFramesPct, null, 'amostra sem contador escondeu reset');
  assert.equal(agregarAmostras([
    { longFrames: 0, totalSamples: 0 },
    { longFrames: 50, totalSamples: 10 },
  ]).longFramesPct, null, 'delta long maior que o total');
  // Subconjunto absoluto: long > totalSamples em qualquer amostra
  // é impossível no produtor, mesmo monotônico e com delta
  // pequeno (1000/100 -> 1001/10000 fabricava 0,01%).
  assert.equal(agregarAmostras([
    { longFrames: 1000, totalSamples: 100 },
    { longFrames: 1001, totalSamples: 10000 },
  ]).longFramesPct, null, 'long absoluto maior que o total fabricou %');
  assert.equal(agregarAmostras([
    { longFrames: 0, totalSamples: 0 },
    { longFrames: 50, totalSamples: 10 },
    { longFrames: 51, totalSamples: 10000 },
  ]).longFramesPct, null, 'long maior que o total no meio fabricou %');
  // Fallback antigo sem totalSamples: long cumulativo acima da
  // janela capada é legítimo e o delta segue exato.
  assert.equal(agregarAmostras([
    { longFrames: 300, samples: 240 },
    { longFrames: 301, samples: 340 },
  ]).longFramesPct, 1);
  // Cena sã monotônica segue exata, inclusive sem totalSamples
  // (gravação antiga cai p/ samples).
  assert.equal(agregarAmostras([
    { longFrames: 0, samples: 0 },
    { longFrames: 1, samples: 50 },
    { longFrames: 2, samples: 100 },
  ]).longFramesPct, 2);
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
  // Abaixo do menor degrau do produtor (ESCALAS_QUALIDADE, piso
  // 0,7) também é impossível, não degradação: 1e-308/0,5 só
  // estourava o teto não calibrado e o aceite saía ok:true com
  // aviso. No piso exato segue medição sã (aviso do teto 0,75
  // não calibrado, sem falha de domínio).
  for (const escala of [1e-308, 0.5, 0.69]) {
    const mEsc = medicaoBoa();
    mEsc.cenas.waterfront.escalaQualidadeFinal = escala;
    const rEsc = avaliarOrcamento(mEsc); // tetos reais
    assert.equal(rEsc.ok, false, `escala ${escala}`);
    assert.match(rEsc.falhas.join('\n'),
      /escalaQualidadeFinal: valor impossível/);
  }
  const mPiso = medicaoBoa();
  mPiso.cenas.waterfront.escalaQualidadeFinal = 0.7;
  assert.equal(avaliarOrcamento(mPiso).ok, true);
  // Entre degraus idem, mesmo acima do teto calibrado: 0,99
  // aprovava o aceite fingindo escala que o produtor (só
  // 1/0,85/0,7) nunca emite; degrau são segue aprovando.
  for (const escala of [0.99, 0.71]) {
    const mDegrau = medicaoBoa();
    mDegrau.cenas.waterfront.escalaQualidadeFinal = escala;
    const rDegrau = avaliarOrcamento(mDegrau, calibrado);
    assert.equal(rDegrau.ok, false, `escala ${escala}`);
    assert.match(rDegrau.falhas.join('\n'),
      /escalaQualidadeFinal: valor impossível .*esperado um de 1\/0\.85\/0\.7/);
  }
  const mDegrauSao = medicaoBoa();
  mDegrauSao.cenas.waterfront.escalaQualidadeFinal = 0.85;
  assert.equal(avaliarOrcamento(mDegrauSao, calibrado).ok, true);
  // Idem frameMsP95 abaixo do piso do produtor (1 ms): 0
  // aprovava o aceite pelo teto "max" sem frame medido atrás.
  for (const frame of [0, 0.999]) {
    const mFrame = medicaoBoa();
    mFrame.cenas.waterfront.frameMsP95 = frame;
    const rFrame = avaliarOrcamento(mFrame, calibrado);
    assert.equal(rFrame.ok, false, `frameMsP95 ${frame}`);
    assert.match(rFrame.falhas.join('\n'),
      /frameMsP95: valor impossível/);
  }
  const mFramePiso = medicaoBoa();
  mFramePiso.cenas.waterfront.frameMsP95 = 1;
  assert.equal(avaliarOrcamento(mFramePiso, calibrado).ok, true);
  // FPS mediano absurdo: teto "min" aprovava 1e308 como medição;
  // acima do teto de sanidade (1000) reprova nomeado.
  const mFps = medicaoBoa();
  mFps.cenas.waterfront.fpsMediano = 1e308;
  const rFps = avaliarOrcamento(mFps, calibrado);
  assert.equal(rFps.ok, false);
  assert.match(rFps.falhas.join('\n'), /fpsMediano: valor impossível 1e\+308/);
  // Absurdo na direção "max" com teto não calibrado/sem teto:
  // frame/cpu/boot/chunk/bytes/calls 1e308 saíam ok:true em
  // aceite (só avisos). Fora do domínio físico reprova nomeado
  // nos dois modos, como o FPS acima.
  const mAbs = medicaoBoa({
    boot: { duracaoMs: 1e308, bytesAteJogavel: 1e308 },
    chunk: { inicialGzipBytes: 1e308, rapierGzipBytes: 1e308 },
  });
  Object.assign(mAbs.cenas['spawn-dia'], {
    frameMsP95: 1e308, cpuMsP95: 1e308, callsMax: 1e308,
  });
  const rAbs = avaliarOrcamento(mAbs); // tetos reais não calibrados
  assert.equal(rAbs.ok, false);
  for (const trecho of [/frameMsP95: valor impossível/, /cpuMsP95: valor impossível/,
    /callsMax: valor impossível/, /boot duracaoMs \(p95\): valor impossível/,
    /boot bytesAteJogavel: valor impossível/,
    /chunk inicialGzipBytes: valor impossível/,
    /chunk rapierGzipBytes: valor impossível/])
    assert.match(rAbs.falhas.join('\n'), trecho);
  // No teto do domínio exato segue medição sã: estouro de teto
  // não calibrado continua só aviso (ok:true), sem virar falha.
  const mDom = medicaoBoa({
    boot: { duracaoMs: 600_000, bytesAteJogavel: 1e12 },
    chunk: { inicialGzipBytes: 1e12, rapierGzipBytes: 1e12 },
  });
  Object.assign(mDom.cenas['spawn-dia'], {
    frameMsP95: 10_000, cpuMsP95: 10_000, callsMax: 1_000_000,
  });
  assert.equal(avaliarOrcamento(mDom).ok, true);
  // Contagem fracionária (calls/triângulos/bytes) é medição
  // impossível, mesma régua do drawsExtras/gate D: 450,5 calls
  // aprovava o aceite em silêncio.
  const mFrac = medicaoBoa({
    boot: { duracaoMs: 15_000, bytesAteJogavel: 20_000_000.5 },
    chunk: { inicialGzipBytes: 500_000.5, rapierGzipBytes: 800_000.5 },
  });
  Object.assign(mFrac.cenas['spawn-dia'], {
    callsMax: 450.5, triangulosMax: 900_000.5,
  });
  const rFrac = avaliarOrcamento(mFrac, calibrado);
  assert.equal(rFrac.ok, false);
  for (const trecho of [/callsMax: valor impossível/, /triangulosMax: valor impossível/,
    /boot bytesAteJogavel: valor impossível/,
    /chunk inicialGzipBytes: valor impossível/,
    /chunk rapierGzipBytes: valor impossível/])
    assert.match(rFrac.falhas.join('\n'), trecho);
  // PixelRatio abaixo do piso do produtor (PIXEL_RATIO_MIN)
  // também é impossível: 1e-308 aprovava o aceite calibrado
  // pelo teto "max", com canvas de ~0 px fingindo medição.
  for (const minusculo of [1e-308, 0.099]) {
    const mPix = medicaoBoa();
    mPix.cenas['spawn-dia'].pixelRatioFinal = minusculo;
    const rPix = avaliarOrcamento(mPix, calibrado);
    assert.equal(rPix.ok, false, `pixelRatioFinal ${minusculo} aprovou`);
    assert.match(rPix.falhas.join('\n'), /pixelRatioFinal: valor impossível/);
    assert.equal(rPix.porCena['spawn-dia'].ok, false);
  }
  // Máximo/boot/chunk zerados são medição impossível (nada
  // desenhado, mesma régua do gate D): zero passava em todo teto
  // "max" e o aceite calibrado aprovava a cena vazia. FPS
  // mediano zerado idem: produtor só publica 0 antes da 1ª
  // janela de 1 s (sem medida) — domínio >= 0 aprovava o aceite
  // com fpsMediano 0 em todas as cenas, só aviso do teto não
  // calibrado.
  const mZero = medicaoBoa({
    boot: { duracaoMs: 0, bytesAteJogavel: 0 },
    chunk: { inicialGzipBytes: 0, rapierGzipBytes: 0 },
  });
  Object.assign(mZero.cenas['spawn-dia'],
    { fpsMediano: 0, callsMax: 0, triangulosMax: 0 });
  const rZero = avaliarOrcamento(mZero, calibrado);
  assert.equal(rZero.ok, false);
  for (const trecho of [/fpsMediano: valor impossível 0/,
    /callsMax: valor impossível 0/, /triangulosMax: valor impossível 0/,
    /boot duracaoMs \(p95\): valor impossível 0/,
    /boot bytesAteJogavel: valor impossível 0/,
    /chunk inicialGzipBytes: valor impossível 0/,
    /chunk rapierGzipBytes: valor impossível 0/])
    assert.match(rZero.falhas.join('\n'), trecho);
  // FPS positivo baixo é medição sã de PC fraco: segue só no
  // teto "min" (aviso sem calibrar), sem piso de qualidade novo.
  const mFpsBaixo = medicaoBoa();
  mFpsBaixo.cenas['spawn-dia'].fpsMediano = 1;
  const rFpsBaixo = avaliarOrcamento(mFpsBaixo);
  assert.equal(rFpsBaixo.ok, true);
  assert.match(rFpsBaixo.avisos.join('\n'), /fpsMediano: 1 < teto 30/);
  // Fronteiras válidas seguem aprovando (1000 FPS = teto de
  // sanidade generoso p/ qualquer jogador, não da GTX 750;
  // pixelRatio no piso exato é tier baixo declarado).
  const m3 = medicaoBoa();
  m3.cenas.waterfront.longFramesPct = 0;
  m3.cenas.waterfront.cpuMsP95 = 0; // custo sub-ms zerado é legítimo
  m3.cenas.waterfront.escalaQualidadeFinal = 1;
  m3.cenas.waterfront.fpsMediano = 1000;
  m3.cenas.waterfront.pixelRatioFinal = 0.1;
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
ok('check-chunk: inventário recursivo/sem caixa e rapier partido somam inteiros', () => {
  // .JS maiúsculo e .js em subpasta ficavam fora da soma (readdir
  // raso + endsWith minúsculo) e o 2º chunk rapier escapava do teto
  // próprio (só o primeiro /rapier/i contava): inicial e rapier
  // subcontados aprovando até --exigir. Diretório *.js lançava
  // EISDIR cru em vez de simplesmente não ser chunk.
  const dist = mkdtempSync(join(tmpdir(), 'boas-chunk-rec-'));
  try {
    mkdirSync(join(dist, 'assets', 'sub'), { recursive: true });
    mkdirSync(join(dist, 'assets', 'pasta.js'));
    writeFileSync(join(dist, 'assets', 'index.js'), 'a'.repeat(1_000));
    writeFileSync(join(dist, 'assets', 'UPPER.JS'), 'b'.repeat(2_000));
    writeFileSync(join(dist, 'assets', 'sub', 'big.js'), 'c'.repeat(4_000));
    writeFileSync(join(dist, 'assets', 'rapier-a.js'), 'd'.repeat(1_000));
    writeFileSync(join(dist, 'assets', 'rapier-b.js'), 'e'.repeat(8_000));
    let m = medirChunks(dist);
    assert.deepEqual(m.arquivos.map((a) => a.nome),
      ['UPPER.JS', 'index.js', 'rapier-a.js', 'rapier-b.js', 'sub/big.js']);
    assert.equal(m.inicialBytes, 7_000); // sem os dois rapier
    const rapierGzip = m.arquivos.filter((a) => /rapier/i.test(a.nome))
      .reduce((s, a) => s + a.gzipBytes, 0);
    assert.equal(m.rapierGzipBytes, rapierGzip);
    assert.equal(m.rapierChunk, 'rapier-a.js+rapier-b.js');
    // Manifest apontando p/ subpasta mede o grafo, não cai p/ soma.
    mkdirSync(join(dist, '.vite'));
    writeFileSync(join(dist, '.vite', 'manifest.json'), JSON.stringify({
      'index.html': { file: 'assets/index.js', isEntry: true, imports: ['src/big.js'] },
      'src/big.js': { file: 'assets/sub/big.js' },
    }));
    m = medirChunks(dist);
    assert.equal(m.metodo, 'manifest-vite-grafo-inicial');
    assert.equal(m.inicialBytes, 5_000);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
ok('medição/orçamento/amostra hostis reprovam nomeados, sem lançar', () => {
  // Getter hostil/mutante e Symbol derrubavam o gate com o erro cru
  // (ou validavam um valor e comparavam outro) em vez de reprovar
  // nomeado fail-closed; freeze raso deixava o teto SSOT mutável.
  assert.ok(Object.isFrozen(ORCAMENTO_V1.tetosCena));
  assert.ok(Object.isFrozen(ORCAMENTO_V1.cenas[0].callsMax));
  const hostil = avaliarOrcamento({ get modo() { throw new Error('boom'); } });
  assert.equal(hostil.ok, false);
  assert.match(hostil.falhas.join(), /modo ausente\/inválido: <ilegivel>/);
  assert.match(avaliarOrcamento({ modo: Symbol('x') }).falhas.join(),
    /modo ausente\/inválido: <ilegivel>/);
  assert.match(avaliarOrcamento(medicaoBoa({ fallback: [Symbol('x')] })).falhas.join(),
    /fallback declarado reprova: <ilegivel>/);
  // Mutante lido 1×: vale o valor fotografado, são ao lado intacto.
  let leituras = 0;
  const m = medicaoBoa();
  m.cenas.waterfront = cenaBoa({
    get callsMax() { leituras += 1; return leituras === 1 ? 450 : 99_999; },
  });
  assert.equal(avaliarOrcamento(m, calibrado).ok, true);
  assert.equal(leituras, 1);
  // Orçamento malformado não vira teto frouxo nem aviso.
  for (const orc of [{}, null, { ...calibrado, cenas: [] }]) {
    const r = avaliarOrcamento(medicaoBoa(), orc);
    assert.equal(r.ok, false);
    assert.match(r.falhas.join(), /orçamento malformado/);
  }
  const tetoQuebrado = JSON.parse(JSON.stringify(calibrado));
  tetoQuebrado.tetosCena.frameMsP95Max.valor = '40';
  assert.match(avaliarOrcamento(medicaoBoa(), tetoQuebrado).falhas.join(),
    /orçamento malformado/);
  // Agregação: campo hostil vale ausente, amostra sã segue contando.
  const agregado = agregarAmostras([
    { get fps() { throw new Error('boom'); }, calls: 10, longFrames: 0,
      samples: 0, escala: 1, pixelRatio: 1, foco: true, visibilityState: 'visible' },
    { fps: 30, calls: 20, longFrames: 1, samples: 100, escala: 1,
      pixelRatio: 1, foco: true, visibilityState: 'visible' },
  ]);
  assert.equal(agregado.fpsMediano, 30);
  assert.equal(agregado.callsMax, 20);
  assert.equal(agregado.longFramesPct, 1);
  assert.equal(agregado.focoSempre, true);
  // Percentil ilegível vale null declarado, válido segue exato.
  assert.equal(percentil(null, 0.5), null);
  assert.equal(percentil([1, 2], NaN), null);
  assert.equal(percentil([1, 2], -1), null);
  assert.equal(percentil([3, 1, 2], 0.5), 2);
  assert.equal(mediana('abc'), null);
  // Lista absurda não trava o gate: esparsa de 50 milhões iterava
  // buraco a buraco por >5 s em percentil/agregação. Acima do teto
  // vale null/sem amostras (fail-closed rio abaixo), no teto exato
  // segue válido e nada é truncado em silêncio.
  assert.equal(percentil(new Array(50_000_000), 0.5), null);
  assert.equal(agregarAmostras(new Array(50_000_000)).amostras, 0);
  assert.equal(percentil(new Array(100_000).fill(2), 0.5), 2);
  assert.equal(percentil(new Array(100_001).fill(2), 0.5), null);
  const fallbackAbsurdo = avaliarOrcamento(
    medicaoBoa({ fallback: new Array(50_000_000) }), calibrado);
  assert.equal(fallbackAbsurdo.ok, false);
  assert.match(fallbackAbsurdo.falhas.join(), /fallback declarado reprova/);
  // Cenas extras sem teto fotografavam 10 campos de cada uma e
  // geravam um aviso por cena (200 mil cenas = 3,8 s e 200 mil
  // avisos em sonda): acima de 1000 reprova nomeado fail-closed
  // com avisos limitados; no teto exato, extra segue só aviso.
  const comExtras = (total) => {
    const m = medicaoBoa();
    for (let i = 0; Object.keys(m.cenas).length < total; i += 1)
      m.cenas[`extra-${i}`] = cenaBoa();
    return m;
  };
  const excedente = avaliarOrcamento(comExtras(1001), calibrado);
  assert.equal(excedente.ok, false);
  assert.match(excedente.falhas.join(), /cenas da medição acima do teto de 1000/);
  assert.ok(excedente.avisos.length <= 1000,
    `avisos explodiram: ${excedente.avisos.length}`);
  assert.equal(avaliarOrcamento(comExtras(1000), calibrado).ok, true);
  // O mesmo teto vale p/ as cenas do orçamento: 100 mil cenas
  // geravam 100 mil falhas/porCena, e cena acima do teto nem
  // poderia ser medida. Acima reprova malformado; no teto exato,
  // orçamento são segue decidindo.
  const orcComCenas = (total) => {
    const orc = JSON.parse(JSON.stringify(calibrado));
    orc.cenas = Array.from({ length: total }, (_, i) => ({
      nome: `cena-${i}`, canonica: true,
      callsMax: { valor: 600, origem: 'teste', calibrado: true },
    }));
    return orc;
  };
  const orcExcedente = avaliarOrcamento(medicaoBoa(), orcComCenas(1001));
  assert.equal(orcExcedente.ok, false);
  assert.match(orcExcedente.falhas.join(), /orçamento malformado/);
  assert.ok(orcExcedente.falhas.length <= 1,
    `falhas explodiram: ${orcExcedente.falhas.length}`);
  assert.doesNotMatch(
    avaliarOrcamento(medicaoBoa(), orcComCenas(1000)).falhas.join(),
    /orçamento malformado/);
  // Texto ecoado no teto de 160 (régua do snapshot saneado):
  // campo de 1 MB saía cru e inchava o veredito serializado;
  // fallback em lista longa idem no join. Valor curto segue exato.
  const gigante = 'x'.repeat(1_000_000);
  const eco = avaliarOrcamento(medicaoBoa({
    modo: gigante, fallback: Array.from({ length: 100 }, () => gigante),
  }), calibrado);
  assert.equal(eco.ok, false);
  assert.ok(eco.falhas.join('').length < 10_000,
    `eco explodiu: ${eco.falhas.join('').length} chars`);
  assert.match(eco.falhas.join(), /\(\+80 outros\)/);
  assert.match(avaliarOrcamento(medicaoBoa({ fallback: ['ruas:corredor'] }),
    calibrado).falhas.join(), /fallback declarado reprova: ruas:corredor/);
  // Gate D com orçamento hostil cai no teto v1, sem lançar.
  assert.deepEqual(
    tetosGateD({ get gateD() { throw new Error('boom'); } }), tetosGateD());
});
ok('teto fora do domínio físico reprova malformado, não aprova aceite ruim', () => {
  // fpsMedianoMin -5 / frameMsP95Max 1e308 / escala -1 / pct 1e308 /
  // calls 1e308 / pixelRatioMax 1e308 aprovavam medição péssima em
  // aceite; null fora do bytes de boot passava sem aquele gate.
  const cenaRuim = {
    fpsMediano: 1, frameMsP95: 99_999, cpuMsP95: 1, callsMax: 1e9,
    triangulosMax: 1, longFramesPct: 100, escalaQualidadeFinal: 0.01,
    pixelRatioFinal: 999,
  };
  const medRuim = medicaoBoa({
    cenas: Object.fromEntries(Object.keys(medicaoBoa().cenas)
      .map((nome) => [nome, { ...cenaRuim }])),
  });
  const frouxo = JSON.parse(JSON.stringify(calibrado));
  frouxo.tetosCena.fpsMedianoMin.valor = -5;
  frouxo.tetosCena.frameMsP95Max.valor = 1e308;
  frouxo.tetosCena.escalaQualidadeMin.valor = -1;
  frouxo.tetosCena.longFramesPctMax.valor = 1e308;
  for (const c of frouxo.cenas) c.callsMax.valor = 1e308;
  frouxo.hardwareAlvo.pixelRatioMax = 1e308;
  const r = avaliarOrcamento(medRuim, frouxo);
  assert.equal(r.ok, false);
  assert.match(r.falhas.join(), /orçamento malformado/);
  for (const mutar of [
    (o) => { o.tetosCena.fpsMedianoMin.valor = null; },
    (o) => { o.tetosCena.escalaQualidadeMin.valor = 2; },
    (o) => { o.tetosCena.longFramesPctMax.valor = 101; },
    (o) => { o.hardwareAlvo.pixelRatioMax = 999; },
    // Teto abaixo do piso do produtor é régua impossível:
    // nenhuma medição sã poderia ficar abaixo dele.
    (o) => { o.hardwareAlvo.pixelRatioMax = 0.099; },
    // canonica coagida/ausente rebaixava a cena canônica a
    // variante: buildCanonico errado por cena virava só aviso.
    (o) => { for (const c of o.cenas) c.canonica = 'true'; },
    (o) => { delete o.cenas[0].canonica; },
  ]) {
    const orc = JSON.parse(JSON.stringify(calibrado));
    mutar(orc);
    assert.match(avaliarOrcamento(medicaoBoa(), orc).falhas.join(),
      /orçamento malformado/);
  }
  // Build errado por cena com canonica coagida não aprova aceite.
  const medBuildErrado = medicaoBoa({
    cenas: Object.fromEntries(Object.keys(medicaoBoa().cenas)
      .map((nome) => [nome, cenaBoa({ buildCanonico: 'v999' })])),
  });
  const orcCoagido = JSON.parse(JSON.stringify(calibrado));
  for (const c of orcCoagido.cenas) c.canonica = 'true';
  assert.equal(avaliarOrcamento(medBuildErrado, orcCoagido).ok, false);
  // Com canonica booleana, o mesmo build errado reprova nomeado e
  // o orçamento são segue aprovando exato.
  assert.match(avaliarOrcamento(medBuildErrado, calibrado).falhas.join(),
    /cena spawn-dia: buildCanonico v999 != v0/);
  // Null declarado do bytes de boot e orçamento são seguem exatos.
  assert.equal(avaliarOrcamento(medicaoBoa(), calibrado).ok, true);
  // Gate D fora do domínio cai no v1, sem teto frouxo inventado.
  assert.deepEqual(tetosGateD({
    gateD: {
      minFpsMedian: { valor: 0.001 }, maxCalls: { valor: 1e308 },
      maxTriangles: { valor: 1e308 }, maxFrameMsP95: { valor: 1e308 },
      minSamples: 0,
    },
  }), {
    minFpsMedian: 0.001, maxCalls: 600, maxTriangles: 2_500_000,
    maxFrameMsP95: 50, minSamples: 5,
  });
});
console.log(`${n}/${n} testes orçamento runtime verdes`);
