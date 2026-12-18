// Teste puro (Node, sem three): água item 4 ⭐ — cais molhado +
// caústica mascarada por normal/sol, campo das caústicas fundido no
// campo-costa (canal R). Núcleo, injeção GLSL e seleção de materiais.
import assert from 'node:assert/strict';
import {
  CANDIDATE_CAUSTICS, validateCaustics, fatorMolhado, causticsQuality,
  fatorNormalCaustica, deslocamentoSolCaustica, causticsIntensity,
  sampleCaustics, shoreCausticsFactor, causticPattern,
} from '../src/causticas-core.mjs';
import { applyCaustics, createCausticsController, CAUSTICS_GLSL }
  from '../src/causticas-three.mjs';
import { sectorRecebeCausticas, collectBottomMaterials }
  from '../src/causticas-fundo.mjs';
import { createCoastField, sampleCoastField }
  from '../src/campo-costa-core.mjs';
import { estadoCeu, HORA_PADRAO_JOGAVEL } from '../src/ceu-core.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('candidato válido, approved:false, crista+swash dentro do topo', () => {
  assert.equal(CANDIDATE_CAUSTICS.approved, false);
  assert.ok(validateCaustics(CANDIDATE_CAUSTICS).ok);
  const estoura = { ...CANDIDATE_CAUSTICS, wetCrestM: 0.55, wetSwashAmpM: 0.2 };
  assert.equal(validateCaustics(estoura).ok, false);
  assert.equal(validateCaustics({ ...CANDIDATE_CAUSTICS, wetAlbedoFactor: 2 }).ok, false);
  // approved coagido não promove a candidata; ausente = dado antigo.
  assert.equal(validateCaustics({ ...CANDIDATE_CAUSTICS, approved: 'false' }).ok, false);
  const { approved, ...semApproved } = CANDIDATE_CAUSTICS;
  assert.ok(validateCaustics(semApproved).ok);
  // Cor esparsa: some() pulava o buraco e o gate aprovava undefined.
  assert.equal(validateCaustics({ ...CANDIDATE_CAUSTICS, color: new Array(3) }).ok, false);
  assert.equal(validateCaustics({ ...CANDIDATE_CAUSTICS, color: [0.9, , 0.9] }).ok, false);
  // Dado antigo sem os campos do item 4 segue válido (usa candidato).
  const { wetCrestM, wetTopM, normalFloor, ...antigo } = CANDIDATE_CAUSTICS;
  assert.ok(validateCaustics(antigo).ok);
  // Freeze fundo: color/shoreBandM mutáveis invalidavam a candidata.
  for (const chave of ['color', 'shoreBandM']) {
    assert.ok(Object.isFrozen(CANDIDATE_CAUSTICS[chave]), chave);
    assert.throws(() => { CANDIDATE_CAUSTICS[chave][0] = 99; }, TypeError);
  }
  assert.deepEqual([...CANDIDATE_CAUSTICS.shoreBandM], [8, 40]);
});

test('banda molhada: cheia na linha d\'água, zero no topo, swash move a crista', () => {
  assert.equal(fatorMolhado({ alturaM: 0 }), 1);
  assert.equal(fatorMolhado({ alturaM: -0.5 }), 1);
  assert.equal(fatorMolhado({ alturaM: CANDIDATE_CAUSTICS.wetTopM }), 0);
  assert.equal(fatorMolhado({ alturaM: 2 }), 0);
  assert.equal(fatorMolhado({ alturaM: -4 }), 0); // fundo fundo não tinge
  assert.equal(fatorMolhado({ alturaM: NaN }), 0);
  // Mesma altura, fases opostas do swash: crista alta molha, baixa não.
  const tAlta = (Math.PI / 2) / CANDIDATE_CAUSTICS.wetSwashSpeed;
  const tBaixa = (3 * Math.PI / 2) / CANDIDATE_CAUSTICS.wetSwashSpeed;
  const alta = fatorMolhado({ alturaM: 0.4, tempo: tAlta });
  const baixa = fatorMolhado({ alturaM: 0.4, tempo: tBaixa });
  assert.ok(alta > 0.8 && baixa < 0.2, `alta=${alta} baixa=${baixa}`);
  // Regressão: tempo/fase não-finitos ou coagidos devolviam NaN fora
  // do contrato 0..1; agora fase 0 = crista média (tempo 0 exato).
  const media = fatorMolhado({ alturaM: 0.4, tempo: 0 });
  for (const tempo of [NaN, Infinity, -Infinity, '2', true, null]) {
    assert.equal(fatorMolhado({ alturaM: 0.4, tempo }), media, `tempo=${tempo}`);
  }
  for (const faseEspacial of [NaN, Infinity, '1', null]) {
    assert.equal(fatorMolhado({ alturaM: 0.4, faseEspacial }), media,
      `fase=${faseEspacial}`);
  }
});

test('máscara de margem da banda: longe do campo-costa não molha', () => {
  assert.equal(fatorMolhado({ alturaM: 0.1, shoreDistM: 1 }), 1);
  assert.equal(fatorMolhado({ alturaM: 0.1, shoreDistM: 30 }), 0);
  const meio = fatorMolhado({ alturaM: 0.1, shoreDistM: 4.5 });
  assert.ok(meio > 0 && meio < 1);
  // Sem dado de margem: só altura (declarado), não inventa distância.
  assert.equal(fatorMolhado({ alturaM: 0.1, shoreDistM: null }), 1);
});

test('máscara por normal: fundo cheio, parede só o piso, teto zero', () => {
  assert.equal(fatorNormalCaustica(1), 1);
  perto(fatorNormalCaustica(0), CANDIDATE_CAUSTICS.normalFloor, 1e-9, 'parede');
  assert.equal(fatorNormalCaustica(-1), 0);
  assert.equal(fatorNormalCaustica(null), 1); // sem normal, sem inventar
  const fundo = causticsIntensity({ depthM: 1, normalY: 1 });
  const parede = causticsIntensity({ depthM: 1, normalY: 0 });
  assert.ok(fundo > 0 && parede < fundo * 0.15, `fundo=${fundo} parede=${parede}`);
  // Regressão: quality herdada do protótipo (dado world.caustics_quality
  // sem validação), sol NaN e config ausente saíam NaN/lançavam.
  for (const quality of ['constructor', '__proto__', 'toString', 'alta']) {
    assert.equal(causticsIntensity({ depthM: 1, quality }), 0, quality);
  }
  assert.equal(causticsIntensity({ depthM: 1, sunElevationDeg: NaN }), 0);
  assert.equal(causticsIntensity({ depthM: 1, config: null }), 0);
  assert.ok(Number.isFinite(causticsIntensity({ depthM: 1, underwaterBlend: NaN })));
  // Blend infinito satura no submerso total (limite da curva), não
  // vale superfície; -infinito segue superfície declarada.
  assert.equal(causticsIntensity({ depthM: 1, underwaterBlend: Infinity }),
    causticsIntensity({ depthM: 1, underwaterBlend: 1 }));
  assert.equal(causticsIntensity({ depthM: 1, underwaterBlend: -Infinity }),
    causticsIntensity({ depthM: 1, underwaterBlend: 0 }));
  // Máscara de raso (item 7): cheio <2,5 m, zero a 3,5 m+.
  assert.ok(causticsIntensity({ depthM: 2 }) > 0);
  assert.ok(causticsIntensity({ depthM: 3 }) < causticsIntensity({ depthM: 2 }));
  assert.equal(causticsIntensity({ depthM: 3.5 }), 0);
  assert.equal(causticsIntensity({ depthM: 10 }), 0);
});

test('deslocamento do padrão ao longo do sol, com teto e sem NaN', () => {
  assert.deepEqual(deslocamentoSolCaustica({ profundidadeM: 2, direcaoSol: [0, 1, 0] }), [0, 0]);
  const [dx, dz] = deslocamentoSolCaustica({ profundidadeM: 2, direcaoSol: [0.6, 0.8, 0] });
  perto(dx, 2 * 0.35 / 0.8 * 0.6, 1e-9, 'dx');
  assert.equal(dz, 0);
  const baixo = deslocamentoSolCaustica({ profundidadeM: 16, direcaoSol: [0.99, 0.1, 0] });
  perto(Math.hypot(...baixo), CANDIDATE_CAUSTICS.sunOffsetCapM, 1e-9, 'teto');
  assert.deepEqual(deslocamentoSolCaustica({ profundidadeM: 2, direcaoSol: null }), [0, 0]);
  assert.deepEqual(deslocamentoSolCaustica({ profundidadeM: 2, direcaoSol: [0, -1, 0] }), [0, 0]);
  // Regressão: campo opcional finito fora da faixa do validateCaustics
  // entrava cru nas funções parciais — sunRefraction absurda devolvia
  // [NaN, NaN], teto negativo invertia o deslocamento, shoreBoost
  // negativo fator negativo e normalFloor >1 rede cheia na parede.
  // Fora da faixa cai no candidato; dentro segue exato.
  const sao = deslocamentoSolCaustica({ profundidadeM: 2, direcaoSol: [0.6, 0.8, 0] });
  for (const config of [
    { ...CANDIDATE_CAUSTICS, sunRefraction: 1e308 },
    { ...CANDIDATE_CAUSTICS, sunOffsetCapM: -1 },
  ]) {
    assert.deepEqual(
      deslocamentoSolCaustica({ profundidadeM: 2, direcaoSol: [0.6, 0.8, 0], config }), sao);
  }
  // Regressão: profundidade/direção finitas extremas transbordavam
  // escala/magnitude p/ Infinity e o teto devolvia [NaN, NaN] em vez
  // do deslocamento capado na direção do sol.
  const cap = CANDIDATE_CAUSTICS.sunOffsetCapM;
  assert.deepEqual(
    deslocamentoSolCaustica({ profundidadeM: 1e308, direcaoSol: [1, 0.06, 0] }),
    [cap, 0]);
  assert.deepEqual(
    deslocamentoSolCaustica({ profundidadeM: 1e308, direcaoSol: [0, 0.06, 1] }),
    [0, cap]);
  const diagonal = deslocamentoSolCaustica(
    { profundidadeM: 2, direcaoSol: [1e308, 0.06, 1e308] });
  perto(Math.hypot(...diagonal), cap, 1e-9, 'teto diagonal extrema');
  perto(diagonal[0], diagonal[1], 1e-9, 'diagonal extrema simétrica');
  // Horizontal minúscula × profundidade gigante: magnitude finita
  // abaixo do teto (1e-308/0,06×1e308×0,35), não o teto nem NaN.
  const minusculo = deslocamentoSolCaustica(
    { profundidadeM: 1e308, direcaoSol: [1e-308, 0.06, 0] });
  perto(minusculo[0], 1e-308 / 0.06 * 1e308 * 0.35, 1e-9, 'magnitude extrema finita');
  assert.equal(minusculo[1], 0);
  assert.equal(shoreCausticsFactor(0, { ...CANDIDATE_CAUSTICS, shoreBoost: -2 }),
    CANDIDATE_CAUSTICS.shoreBoost);
  assert.equal(shoreCausticsFactor(0, { ...CANDIDATE_CAUSTICS, shoreBandM: [-100, -50] }),
    CANDIDATE_CAUSTICS.shoreBoost);
  perto(fatorNormalCaustica(0, { ...CANDIDATE_CAUSTICS, normalFloor: 2 }),
    CANDIDATE_CAUSTICS.normalFloor, 1e-9, 'piso fora da faixa');
  assert.equal(fatorMolhado({ alturaM: 0, shoreDistM: 30,
    config: { ...CANDIDATE_CAUSTICS, wetShoreMaskM: 0 } }), 0);
});

test('sampleCaustics: molhado acima da água, padrão deslocado pelo sol', () => {
  const cais = sampleCaustics(10, 20, 0.45, 0, { shoreDistM: 1 });
  assert.equal(cais.intensity, 0); // acima do nível: sem caústica
  assert.ok(cais.molhado > 0.5, `molhado=${cais.molhado}`);
  const fundo = sampleCaustics(10, 20, -1, 0, { direcaoSol: [0.6, 0.8, 0], normalY: 1 });
  assert.ok(fundo.value > 0 && fundo.molhado > 0.9);
  // Tempo inválido não envenena o molhado da amostra.
  const semTempo = sampleCaustics(10, 20, 0.45, NaN, { shoreDistM: 1 });
  assert.ok(Number.isFinite(semTempo.molhado) && semTempo.molhado > 0.5,
    `molhado=${semTempo.molhado}`);
  // Regressão: finito absurdo transbordava p/ Infinity e sin(Infinity)
  // devolvia padrão/value/molhado NaN fora do contrato 0..1.
  assert.equal(causticPattern(1e308, 0, 0), 0);
  assert.equal(causticPattern(10, 10, 0, 1e308), 0);
  assert.equal(causticPattern(10, 20, 1e308), 0);
  const absurda = sampleCaustics(1e308, 0, -1, 0);
  assert.ok(Number.isFinite(absurda.pattern) && Number.isFinite(absurda.value));
  // Regressão: nível/eixo/tempo não-número lançavam na aritmética
  // crua da amostra (Symbol/BigInt/objeto hostil) e texto coagia
  // p/ medição. Nível inválido vale o padrão 0,35; y quebrado zera
  // intensidade/molhado; x/t quebrados zeram o padrão sem lançar.
  const saoAmostra = sampleCaustics(0, 0, -1, 0, {});
  for (const waterLevel of [Symbol('nivel'), 1n, '0.35',
    { [Symbol.toPrimitive]() { throw new Error('boom'); } }]) {
    assert.deepEqual(sampleCaustics(0, 0, -1, 0, { waterLevel }), saoAmostra);
  }
  assert.deepEqual(sampleCaustics(0, 0, Symbol('y'), 0, {}),
    { pattern: 0, intensity: 0, value: 0, molhado: 0 });
  assert.deepEqual(sampleCaustics(0, 0, '-1', 0, {}),
    { pattern: 0, intensity: 0, value: 0, molhado: 0 });
  for (const quebrada of [sampleCaustics(Symbol('x'), 0, -1, 0, {}),
    sampleCaustics(0, 0, -1, Symbol('t'), {})]) {
    assert.equal(quebrada.pattern, 0);
    assert.equal(quebrada.value, 0);
    assert.equal(quebrada.intensity, saoAmostra.intensity);
    assert.ok(Number.isFinite(quebrada.molhado));
  }
  assert.equal(fatorMolhado({ alturaM: 0.4, tempo: 1e308, faseEspacial: 1e308 }),
    fatorMolhado({ alturaM: 0.4, tempo: 0 }));
  assert.ok(Number.isFinite(shoreCausticsFactor(5,
    { shoreBandM: [, 40], shoreBoost: 1.25 })));
  // Regressão: sentinela -1 do GLSL (sem campo) e distância coagida
  // ganhavam o reforço de junto à margem na CPU, divergindo do
  // shader (fator 1 sem dado). Válida segue reforçando/apagando.
  const semDado = causticsIntensity({ depthM: 1, shoreDistM: null });
  for (const distM of [null, undefined, NaN, -1, -0.1, '1', true, []]) {
    assert.equal(shoreCausticsFactor(distM), 1, `distM=${String(distM)}`);
    assert.equal(causticsIntensity({ depthM: 1, shoreDistM: distM }), semDado,
      `intensidade distM=${String(distM)}`);
  }
  assert.equal(shoreCausticsFactor(0), CANDIDATE_CAUSTICS.shoreBoost);
  assert.equal(shoreCausticsFactor(8), CANDIDATE_CAUSTICS.shoreBoost);
  assert.equal(shoreCausticsFactor(40), 0);
  assert.equal(shoreCausticsFactor(Infinity), 0);
  // Caminho válido inalterado: padrão são segue em 0..1.
  const sao = causticPattern(10, 20, 1);
  assert.ok(sao >= 0 && sao <= 1, `sao=${sao}`);
});

test('campo fundido: canal R do campo-costa é a shoreDist da caústica', () => {
  const campo = createCoastField([{ ax: 0, az: -100, bx: 0, bz: 100 }],
    { depthAt: (x) => Math.max(0, -x * 0.2) });
  assert.equal(campo.capDistM, 60); // mesmo teto do campo R8 removido
  const pertoMargem = sampleCoastField(campo, -2, 0).shoreDistM;
  const longe = sampleCoastField(campo, -50, 0).shoreDistM;
  assert.ok(shoreCausticsFactor(pertoMargem) > 1);
  assert.equal(shoreCausticsFactor(longe), 0);
});

const materialFake = (extra = {}) => ({
  isMeshStandardMaterial: true, userData: {}, defines: {}, ...extra,
});
const shaderFake = () => ({
  uniforms: {},
  vertexShader: 'void main() {\n#include <project_vertex>\n}',
  fragmentShader: 'void main() {\n#include <color_fragment>\n'
    + '#include <roughnessmap_fragment>\n#include <emissivemap_fragment>\n}',
});

test('injeção: albedo molhado + rugosidade + caústica por normal/sol', () => {
  const m = materialFake();
  applyCaustics(m, {});
  const shader = shaderFake();
  m.onBeforeCompile(shader, null);
  assert.ok(shader.fragmentShader.includes('boasMolhado'));
  assert.ok(shader.fragmentShader.includes('diffuseColor.rgb *= mix(1.0, uCausticsWetAlbedo, boasMolhado)'));
  assert.ok(shader.fragmentShader.includes('roughnessFactor = mix(roughnessFactor, uCausticsWetRoughness, boasMolhado)'));
  assert.ok(shader.fragmentShader.includes('boasCaustics(vBoasWorldPos, vBoasWorldNormal, boasShoreDistV)'));
  assert.ok(shader.vertexShader.includes('vBoasWorldNormal = mat3(modelMatrix) * boasNormal'));
  // Regressão: transformed não inclui instanceMatrix — fundo/cais
  // instanciado calculava profundidade/margem/padrão na origem do
  // mesh. Posição e normal passam pela instância (régua do fog).
  assert.ok(shader.vertexShader.includes('#ifdef USE_INSTANCING'));
  assert.ok(shader.vertexShader.includes('boasPos = instanceMatrix * boasPos'));
  assert.ok(shader.vertexShader.includes(
    'boasNormal = mat3(instanceMatrix) * boasNormal'));
  // Sem campo: máscara desligada declarada, sol padrão do ceu-core.
  // Padrão jogável aprovado: 16h30 (elevação ~18,9°, sol.y ~0,32) —
  // igualdade exata com o SSOT, sem limiar de sol alto herdado das
  // 13h30. Sol alto segue provado com hora explícita, como no
  // test-ceu-core.
  assert.equal(shader.uniforms.uCausticsCampoEnabled.value, 0);
  const sol = shader.uniforms.uCausticsSunDir.value;
  perto(Math.hypot(sol.x, sol.y, sol.z), 1, 1e-6, 'sol unitário');
  const padrao = estadoCeu();
  assert.equal(padrao.hora, HORA_PADRAO_JOGAVEL);
  assert.equal(HORA_PADRAO_JOGAVEL, 16.5);
  perto(padrao.elevacaoDeg, 18.9, 1.5, 'elevação padrão 16h30');
  perto(sol.x, padrao.direcaoSol[0], 1e-12, 'sol padrão SSOT x');
  perto(sol.y, padrao.direcaoSol[1], 1e-12, 'sol padrão SSOT y');
  perto(sol.z, padrao.direcaoSol[2], 1e-12, 'sol padrão SSOT z');
  assert.ok(sol.y > 0.05, 'sol padrão acima do corte do deslocamento GLSL');
  const solAlto = estadoCeu({ clima: 'dia', hora: 13.5 });
  assert.ok(solAlto.direcaoSol[1] > 0.5, 'sol alto explícito 13h30');
  const ctlSolAlto = createCausticsController({});
  const matSolAlto = materialFake();
  ctlSolAlto.register(matSolAlto);
  ctlSolAlto.update({ time: 1, direcaoSol: solAlto.direcaoSol });
  const uniformeSolAlto = matSolAlto.userData.boasCaustics.uniforms.uCausticsSunDir.value;
  perto(uniformeSolAlto.y, solAlto.direcaoSol[1], 1e-12, 'uniforme sol alto explícito');
  assert.ok(m.customProgramCacheKey().includes('-molhado'));
  // Idempotente e quality off não injeta nada.
  assert.equal(applyCaustics(m, {}), m);
  const off = materialFake();
  applyCaustics(off, { quality: 'off' });
  assert.equal(off.userData.boasCaustics, undefined);
  // Qualidade fora do vocabulário (world.caustics_quality sem
  // validação rio acima) = 'off' declarado: antes injetava com
  // força 0 e a banda molhada seguia ativa no albedo/rugosidade.
  for (const quality of ['ultra', 'constructor', '__proto__', 123, null]) {
    assert.equal(causticsQuality(quality), 'off', `quality=${quality}`);
    const mat = materialFake();
    const ctl = createCausticsController({ quality });
    ctl.register(mat);
    assert.equal(mat.userData.boasCaustics, undefined, `quality=${quality}`);
    assert.equal(ctl.snapshot.materials, 0, `quality=${quality}`);
    assert.equal(ctl.snapshot.quality, 'off', `quality=${quality}`);
    assert.equal(ctl.update({ time: 1, sunElevationDeg: 55 }).enabled, false);
  }
  // Config inválida não lança na criação do controlador (espelho da
  // espuma): sem injeção, intensidade zerada. Nível inválido cai no
  // padrão declarado no uniforme, nunca NaN.
  for (const config of [null, {}, { turbidity: NaN, speed: NaN }]) {
    const mat = materialFake();
    const ctl = createCausticsController({ config, waterLevel: NaN });
    ctl.register(mat);
    assert.equal(mat.userData.boasCaustics, undefined);
    assert.equal(ctl.update({ time: 1, sunElevationDeg: 55 }).intensity, 0);
  }
  // Finito absurdo fora do domínio da água (-10..10) idem: 1e308
  // virava Infinity no float32 do uniforme (depth infinito).
  for (const waterLevel of [NaN, 1e308, -1e308, 50]) {
    const nivel = materialFake();
    const ctlNivel = createCausticsController({ waterLevel });
    ctlNivel.register(nivel);
    ctlNivel.update({ time: 1, sunElevationDeg: 55 });
    assert.equal(nivel.userData.boasCaustics.uniforms.uCausticsWaterLevel.value, 0.35,
      String(waterLevel));
  }
  const fronteira = materialFake();
  const ctlFronteira = createCausticsController({ waterLevel: -10 });
  ctlFronteira.register(fronteira);
  ctlFronteira.update({ time: 1, sunElevationDeg: 55 });
  assert.equal(fronteira.userData.boasCaustics.uniforms.uCausticsWaterLevel.value, -10);
});

test('Lambert sem chunk de rugosidade: albedo+caústica, sem quebrar', () => {
  const m = materialFake({ isMeshStandardMaterial: false, isMeshLambertMaterial: true });
  applyCaustics(m, {});
  const shader = shaderFake();
  shader.fragmentShader = 'void main() {\n#include <color_fragment>\n'
    + '#include <emissivemap_fragment>\n}';
  m.onBeforeCompile(shader, null);
  assert.ok(shader.fragmentShader.includes('boasMolhado'));
  assert.ok(!shader.fragmentShader.includes('roughnessFactor = mix'));
});

test('controlador com campo-costa: snapshot, sol por update, refcount', () => {
  const campo = createCoastField([{ ax: 0, az: -100, bx: 0, bz: 100 }],
    { depthAt: () => 3 });
  const coastField = { ...campo, texture: { fake: true } };
  const ctl = createCausticsController({ coastField });
  const m = materialFake();
  ctl.register(m);
  ctl.register(m);
  assert.equal(ctl.snapshot.campoCosta.enabled, true);
  assert.equal(ctl.snapshot.shore.enabled, true); // chave histórica
  assert.equal(ctl.snapshot.molhado.topM, CANDIDATE_CAUSTICS.wetTopM);
  // Regressão: snapshot vazava bandM por referência (shore e
  // campoCosta dividiam o array interno) — mutar o publicado
  // adulterava a banda do snapshot seguinte sem tocar o uniforme.
  const snapMutado = ctl.snapshot;
  snapMutado.shore.bandM[0] = 999;
  snapMutado.campoCosta.bandM[1] = 999;
  assert.deepEqual(ctl.snapshot.shore.bandM,
    [...CANDIDATE_CAUSTICS.shoreBandM]);
  assert.deepEqual(ctl.snapshot.campoCosta.bandM,
    [...CANDIDATE_CAUSTICS.shoreBandM]);
  ctl.update({ time: 5, direcaoSol: [0.6, 0.8, 0] });
  const u = m.userData.boasCaustics.uniforms;
  assert.equal(u.uCausticsWetTime.value, 5);
  // Regressão: tempo inválido ia cru p/ os uniformes (NaN no shader
  // com força > 0); agora fase 0 declarada no uniforme e no snapshot.
  for (const time of [NaN, Infinity, '5', null]) {
    ctl.update({ time });
    assert.equal(u.uCausticsTime.value, 0, `time=${time}`);
    assert.equal(u.uCausticsWetTime.value, 0, `time=${time}`);
    assert.equal(ctl.snapshot.time, 0, `time=${time}`);
  }
  // Regressão: tempo finito gigante passava no gate de finitude e
  // estourava p/ Infinity no float32 dos uniformes (sin NaN no GLSL
  // com força > 0); fase 0, mesma régua da espuma de margem.
  for (const time of [1e308, 1e39, -1e308]) {
    ctl.update({ time });
    assert.equal(u.uCausticsTime.value, 0, `time=${time}`);
    assert.equal(u.uCausticsWetTime.value, 0, `time=${time}`);
    assert.ok(Number.isFinite(Math.fround(u.uCausticsTime.value)));
    assert.ok(Number.isFinite(Math.fround(u.uCausticsWetTime.value)));
  }
  ctl.update({ time: 5, direcaoSol: [0.6, 0.8, 0] });
  perto(u.uCausticsSunDir.value.x, 0.6, 1e-9, 'sol do update');
  assert.ok(u.uCausticsStrength.value > 0);
  // Regressão: direção diagonal extrema transbordava o hypot cru
  // p/ Infinity e colapsava p/ [0,0,0] (elevação 0, caústica
  // apagada); minúscula era recusada pelo piso de magnitude. Só a
  // direção importa: extrema e minúscula normalizam como a unitária.
  for (const direcaoSol of [[1.5e308, 1.5e308, 0], [1e-308, 1e-308, 0]]) {
    const estado = ctl.update({ time: 5, direcaoSol });
    perto(ctl.snapshot.direcaoSol[0], Math.SQRT1_2, 1e-12, 'sol extremo x');
    perto(ctl.snapshot.direcaoSol[1], Math.SQRT1_2, 1e-12, 'sol extremo y');
    assert.ok(estado.intensity > 0, 'caústica não apaga com sol extremo');
    perto(u.uCausticsSunDir.value.y, Math.SQRT1_2, 1e-12, 'uniforme do sol extremo');
  }
  // Vetor zero/esparso mantém a última direção válida.
  ctl.update({ time: 5, direcaoSol: [0, 0, 0] });
  perto(ctl.snapshot.direcaoSol[1], Math.SQRT1_2, 1e-12, 'zero mantém sol');
  ctl.update({ time: 5, direcaoSol: [0, , 1] });
  perto(ctl.snapshot.direcaoSol[1], Math.SQRT1_2, 1e-12, 'esparso mantém sol');
  assert.equal(u.uCausticsCampoMap.value, coastField.texture);
  ctl.unregister(m);
  assert.ok(u.uCausticsStrength.value > 0); // refcount segura
  ctl.unregister(m);
  assert.equal(u.uCausticsStrength.value, 0);
  assert.equal(ctl.snapshot.materials, 0);
  // Campo manual quebrado não mascara: mesma régua única da
  // água/amostra/textura — antes bounds/textura crus ativavam com
  // inverso Infinity, cap NaN e snapshot absurdo.
  const quebrado = createCausticsController({ coastField: {
    texture: { fake: true },
    bounds: { minX: 0, maxX: Number.MIN_VALUE, minZ: 0, maxZ: 10 },
    data: [9999], width: 1e308, height: -2, capDistM: NaN,
    capDepthM: 20, capCorrenteMS: NaN, segmentCount: -1, texelM: NaN,
    hasDepth: true,
  } });
  assert.equal(quebrado.snapshot.campoCosta.enabled, false);
  assert.equal(quebrado.snapshot.campoCosta.width, 0);
  assert.equal(quebrado.snapshot.campoCosta.capDistM, null);
  const mq = materialFake();
  quebrado.register(mq);
  const uq = mq.userData.boasCaustics.uniforms;
  assert.equal(uq.uCausticsCampoEnabled.value, 0);
  assert.equal(uq.uCausticsCampoMap.value, null);
  assert.equal(uq.uCausticsCampoCapDist.value, 60);
  assert.ok([uq.uCausticsCampoBounds.value.x, uq.uCausticsCampoBounds.value.y,
    uq.uCausticsCampoBounds.value.z, uq.uCausticsCampoBounds.value.w]
    .every(Number.isFinite));
});

test('setor só na banda molhada recebe; seco acima do topo, não', () => {
  const paredeCais = { id: 'cais', role: 'ground-core', bounds: [[0, 0.4, 0], [10, 7, 10]] };
  assert.equal(sectorRecebeCausticas(paredeCais), true); // minY 0,4 < 0,35+0,6
  const ruaAlta = { id: 'rua', role: 'ground-core', bounds: [[0, 2, 0], [10, 7, 10]] };
  assert.equal(sectorRecebeCausticas(ruaAlta), false);
  const agua = { id: 'w', role: 'water-core', bounds: [[0, -5, 0], [10, 0, 10]] };
  assert.equal(sectorRecebeCausticas(agua), false);
  // Nível/profundidade inválidos do dado não desligam o corte por
  // bounds (comparação com NaN registrava setor seco e fundo demais):
  // vale o padrão declarado 0,35/18, e opts nulo não lança.
  for (const waterLevel of [NaN, Infinity, '0.35', null]) {
    assert.equal(sectorRecebeCausticas(ruaAlta, { waterLevel }), false, `waterLevel=${waterLevel}`);
  }
  // Máscara de raso (item 7): setor inteiro abaixo de 3,5 m não
  // tem caústica nem banda molhada — registrar era custo sem
  // visual, mesmo dentro do maxDepthM antigo de 18 m. Setor que
  // cruza a faixa do raso segue recebendo.
  const fundoSemVisual = { id: 'fv', role: 'ground-core', bounds: [[0, -20, 0], [10, -4, 10]] };
  assert.equal(sectorRecebeCausticas(fundoSemVisual), false);
  assert.equal(sectorRecebeCausticas(fundoSemVisual, { maxDepthM: 40 }), false);
  const cruzaRaso = { id: 'cr', role: 'ground-core', bounds: [[0, -20, 0], [10, -1, 10]] };
  assert.equal(sectorRecebeCausticas(cruzaRaso), true);
  const fundoDemais = { id: 'f', role: 'ground-core', bounds: [[0, -100, 0], [10, -50, 10]] };
  for (const maxDepthM of [NaN, Infinity, -10, '18', null]) {
    assert.equal(sectorRecebeCausticas(fundoDemais, { maxDepthM }), false, `maxDepthM=${maxDepthM}`);
  }
  // Finito fora do contrato idem: nível absurdo cortava a parede do
  // cais e profundidade/faixa absurdas registravam fundo demais e
  // rua seca — fora das faixas SSOT vale o padrão declarado, e o
  // válido no teto segue exato.
  assert.equal(sectorRecebeCausticas(paredeCais, { waterLevel: 100 }), true);
  assert.equal(sectorRecebeCausticas(fundoDemais, { maxDepthM: 100 }), false);
  const ruaSeca = { id: 'seca', role: 'ground-core', bounds: [[0, 5, 0], [10, 7, 10]] };
  assert.equal(sectorRecebeCausticas(ruaSeca, { faixaMolhadaM: 10 }), false);
  assert.equal(sectorRecebeCausticas(paredeCais,
    { waterLevel: 10, maxDepthM: 40, faixaMolhadaM: 3 }), true);
  assert.equal(sectorRecebeCausticas(ruaSeca, { faixaMolhadaM: 3 }), false);
  assert.equal(sectorRecebeCausticas(paredeCais, null), true);
  // Bounds coagidos não inventam corte: sem número, o papel decide.
  assert.equal(sectorRecebeCausticas(
    { id: 'c', role: 'ground-core', bounds: [[0, null, 0], [1, true, 1]] }), true);
  // Coleta segue semântica: visual-cell só mesh de cais/fundo.
  const matCais = materialFake({ name: 'cais concreto' });
  const matFachada = materialFake({ name: 'fachada' });
  const root = {
    traverse: (fn) => {
      fn({ isMesh: true, name: 'cais', material: matCais });
      fn({ isMesh: true, name: 'predio', material: matFachada });
    },
  };
  const coleta = collectBottomMaterials(root,
    { id: 'cel', role: 'visual-cell', bounds: [[0, 0, 0], [1, 7, 1]] });
  assert.deepEqual(coleta.materials, [matCais]);
  // Mesh multi-material (array/grupos do GLB): nome de fundo só no
  // material coleta esse material — antes `material?.name` em array
  // era undefined e o cais perdia caústica/faixa molhada em silêncio,
  // enquanto o mesmo par com material único coletava. Fachada
  // vizinha no mesmo mesh não ganha caústica.
  const matCaisArray = materialFake({ name: 'cais concreto' });
  const matFachadaArray = materialFake({ name: 'fachada' });
  const coletaArray = collectBottomMaterials({
    traverse: (fn) => fn({
      isMesh: true, name: 'mesh1', material: [matCaisArray, matFachadaArray],
    }),
  }, { id: 'cel', role: 'visual-cell', bounds: [[0, 0, 0], [1, 7, 1]] });
  assert.deepEqual(coletaArray.materials, [matCaisArray]);
  assert.equal(coletaArray.meshes, 1);
  // Nome de fundo no mesh vale p/ todos os materiais dele; material
  // de água no array continua fora mesmo em mesh de cais.
  const matA = materialFake({ name: 'concreto' });
  const matAgua = materialFake({ name: 'water' });
  const coletaMeshCais = collectBottomMaterials({
    traverse: (fn) => fn({ isMesh: true, name: 'cais', material: [matA, matAgua] }),
  }, { id: 'cel', role: 'visual-cell', bounds: [[0, 0, 0], [1, 7, 1]] });
  assert.deepEqual(coletaMeshCais.materials, [matA]);
  // Fundo que a câmera principal não desenha não coleta (mesma
  // régua SSOT da espuma): invisível/ancestral invisível, fora da
  // layer 0, material invisível ou opacidade 0 com blending que
  // usa alpha, sem grupo no drawRange e instanciado sem instância
  // fingiam cobertura de caústica no snapshot.
  const geo = (extra = {}) => ({
    index: { count: 30 }, groups: [],
    drawRange: { start: 0, count: Infinity }, ...extra,
  });
  const naoDesenham = [
    { isMesh: true, name: 'cais', visible: false, material: materialFake({ name: 'cais' }) },
    { isMesh: true, name: 'cais', parent: { visible: false }, material: materialFake({ name: 'cais' }) },
    { isMesh: true, name: 'cais', layers: { mask: 4 }, material: materialFake({ name: 'cais' }) },
    { isMesh: true, name: 'cais', material: materialFake({ name: 'cais', visible: false }) },
    // Falsy declarado idem (truthiness/colorMask do renderer):
    { isMesh: true, name: 'cais', material: materialFake({ name: 'cais', visible: 0 }) },
    { isMesh: true, name: 'cais', material: materialFake({ name: 'cais', colorWrite: null }) },
    { isMesh: true, name: 'cais', material: materialFake({ name: 'cais', transparent: true, opacity: 0 }) },
    { isMesh: true, name: 'cais', material: materialFake({ name: 'cais', blending: 2, opacity: 0 }) },
    { isMesh: true, name: 'cais', material: [materialFake({ name: 'cais' })], geometry: geo() },
    { isMesh: true, name: 'cais', material: materialFake({ name: 'cais' }),
      geometry: geo({ drawRange: { start: 0, count: 0 } }) },
    { isMesh: true, name: 'cais', material: materialFake({ name: 'cais' }),
      geometry: geo({ isInstancedBufferGeometry: true, instanceCount: 0 }) },
  ];
  for (const objeto of naoDesenham) {
    const c = collectBottomMaterials({ traverse: (fn) => fn(objeto) },
      { id: 'g', role: 'ground-core' });
    assert.deepEqual(c.materials, []);
    assert.equal(c.meshes, 0);
  }
  // Caminho válido inalterado: grupo desenhado coleta, ancestral só
  // na layer 2 não esconde (layers é por nó) e Normal opaco com
  // opacidade 0 desenha sólido.
  const matGrupo = materialFake({ name: 'cais' });
  const coletaValida = collectBottomMaterials({
    traverse: (fn) => {
      fn({ isMesh: true, name: 'cais', parent: { layers: { mask: 4 } },
        material: [matGrupo],
        geometry: geo({ groups: [{ start: 0, count: 30, materialIndex: 0 }] }) });
      fn({ isMesh: true, name: 'cais',
        material: materialFake({ name: 'cais', opacity: 0 }) });
    },
  }, { id: 'g', role: 'ground-core' });
  assert.equal(coletaValida.materials.length, 2);
  assert.equal(coletaValida.meshes, 2);
});

test('GLSL espelha as constantes do núcleo (sem número divergente)', () => {
  for (const token of ['uCausticsWetBand', 'uCausticsNormalFloor',
    'uCausticsSunDir', 'uCausticsCampoMap', 'smoothstep(crista, crista + 0.18, altura)',
    'ny <= -0.2']) {
    assert.ok(CAUSTICS_GLSL.includes(token), token);
  }
  assert.ok(!CAUSTICS_GLSL.includes('uCausticsShoreMap')); // campo antigo removido
  // Máscara de raso sai antes do padrão: fundo >= 3,5 m não
  // calcula as oitavas p/ multiplicar por zero.
  assert.ok(CAUSTICS_GLSL.includes('depth >= 3.5'));
  assert.ok(CAUSTICS_GLSL.indexOf('depth >= 3.5')
    < CAUSTICS_GLSL.indexOf('boasCausticLayer(padraoXZ'));
});


test('opcoes null caem no padrao declarado, sem lancar', () => {
  assert.equal(fatorMolhado(null), 0);
  assert.deepEqual(deslocamentoSolCaustica(null), [0, 0]);
  assert.equal(causticsIntensity(null), 0);
  assert.deepEqual(sampleCaustics(0, 0, 0, 0, null), sampleCaustics(0, 0, 0, 0, {}));
  const material = { userData: {}, name: 'fundo' };
  assert.equal(applyCaustics(material, null), material);
  assert.ok(material.userData.boasCaustics);
  assert.equal(createCausticsController(null).update(null).quality, 'medium');
});

test('getter hostil/mutante degrada sem lançar, são ao lado segue valendo', () => {
  const hostil = (chave, resto = {}) => {
    const o = { ...resto };
    Object.defineProperty(o, chave, { enumerable: true, get() { throw new Error('boom'); } });
    return o;
  };
  // Entrada ilegível vale ausente/padrão do campo, sem derrubar o núcleo.
  assert.equal(causticsIntensity(hostil('depthM', { quality: 'high' })), 0);
  assert.equal(fatorMolhado(hostil('alturaM')), 0);
  assert.deepEqual(deslocamentoSolCaustica(hostil('profundidadeM')), [0, 0]);
  // Config ilegível: obrigatório reprova nomeado no gate (intensidade
  // 0), opcional vale o candidato (banda/normal seguem exatos).
  assert.equal(causticsIntensity({
    depthM: 1, quality: 'high',
    config: hostil('strength', { ...CANDIDATE_CAUSTICS }),
  }), 0);
  assert.equal(fatorMolhado({
    alturaM: 0, config: hostil('wetTopM', { ...CANDIDATE_CAUSTICS }),
  }), 1);
  assert.equal(shoreCausticsFactor(1,
    hostil('shoreBandM', { ...CANDIDATE_CAUSTICS })),
  CANDIDATE_CAUSTICS.shoreBoost);
  assert.equal(fatorNormalCaustica(0,
    hostil('normalFloor', { ...CANDIDATE_CAUSTICS })),
  CANDIDATE_CAUSTICS.normalFloor);
  const gate = validateCaustics(hostil('schema', { ...CANDIDATE_CAUSTICS }));
  assert.equal(gate.ok, false);
  assert.deepEqual(gate.errors, ['schema']);
  // Amostra: chave hostil não lida e config ilegível (vale candidato)
  // não lançam; são segue idêntico ao caminho válido.
  const sao = sampleCaustics(0, 0, -1, 0, { quality: 'high' });
  assert.deepEqual(sampleCaustics(0, 0, -1, 0,
    hostil('lixo', { quality: 'high' })), sao);
  assert.deepEqual(sampleCaustics(0, 0, -1, 0,
    hostil('config', { quality: 'high' })), sao);
  // Mutante lido 1×: o maxDepthM validado (18) é o usado — reler
  // devolvia 1 e zerava a intensidade de profundidade 2 válida
  // (10 m hoje é zero pela máscara de raso, não pelo maxDepth).
  let leituras = 0;
  const mutante = { ...CANDIDATE_CAUSTICS };
  Object.defineProperty(mutante, 'maxDepthM', {
    enumerable: true, get() { leituras++; return leituras === 1 ? 18 : 1; },
  });
  assert.ok(causticsIntensity({ depthM: 2, quality: 'high', config: mutante }) > 0);
  assert.equal(leituras, 1);
  // Qualidade não-texto hostil vale 'off', sem lançar no hasOwn.
  assert.equal(causticsQuality({ toString() { throw new Error('boom'); } }), 'off');
  assert.equal(causticsQuality(10n), 'off');
});

test('getter hostil nao derruba coleta de fundo', () => {
  const boom = () => { throw new Error('boom'); };
  assert.equal(sectorRecebeCausticas({ get role() { boom(); } }), false);
  assert.equal(sectorRecebeCausticas({ role: 'ground-core' },
    { get waterLevel() { boom(); } }), true);
  const coleta = collectBottomMaterials({
    traverse(cb) {
      cb({
        isMesh: true, name: 'cais', visible: true,
        material: {
          isMeshStandardMaterial: true, visible: true,
          get name() { boom(); },
        },
      });
      cb({
        isMesh: true, name: Symbol('x'), visible: true,
        material: { isMeshStandardMaterial: true, name: 'cais', visible: true },
      });
    },
  }, { id: 's', role: 'ground-core' });
  assert.equal(coleta.meshes, 2);
  // Flag coagida não prova mesh/material: 'false'/1 coletavam fundo
  // sem os chunks como cobertura; só o são ao lado conta.
  const coagida = collectBottomMaterials({
    traverse(cb) {
      cb({ isMesh: 'false', name: 'cais', visible: true,
        material: { isMeshStandardMaterial: true, name: 'cais', visible: true } });
      cb({ isMesh: true, name: 'cais', visible: true,
        material: { isMeshStandardMaterial: 'false', name: 'cais', visible: true } });
      cb({ isMesh: true, name: 'cais', visible: true,
        material: { isMeshStandardMaterial: 1, name: 'cais', visible: true } });
      cb({ isMesh: true, name: 'cais', visible: true,
        material: { isMeshStandardMaterial: true, name: 'cais', visible: true } });
    },
  }, { id: 's', role: 'ground-core' });
  assert.equal(coagida.meshes, 1);
  assert.equal(coagida.materials.length, 1);
});

test('adaptador: opcoes/material hostis degradam, mutante lido 1x', () => {
  const boom = () => { throw new Error('boom'); };
  const mat = () => ({ userData: {}, defines: {}, onBeforeCompile: null });
  // Opção hostil vale o padrão, são ao lado segue injetando.
  const m1 = mat();
  applyCaustics(m1, { get quality() { boom(); }, waterLevel: 0.35 });
  assert.equal(m1.userData.boasCaustics.quality, 'medium');
  // Material ilegível/congelado não lança nem finge injeção.
  assert.ok(applyCaustics({ get userData() { boom(); } }, {}));
  const congelado = Object.freeze(mat());
  applyCaustics(congelado, {});
  assert.equal(congelado.userData.boasCaustics, undefined);
  // userData congelado com material gravável: sem registro não há
  // injeção (reaplicar reinjetava e duplicava varying/declaração
  // GLSL); material e defines ficam intactos nas duas tentativas.
  const semRegistro = {
    userData: Object.freeze({}), defines: {}, onBeforeCompile: null,
  };
  applyCaustics(semRegistro, {});
  applyCaustics(semRegistro, {});
  assert.equal(semRegistro.userData.boasCaustics, undefined);
  assert.equal(semRegistro.onBeforeCompile, null);
  assert.deepEqual(semRegistro.defines, {});
  // Callback/chave/defines ilegíveis: recusa sem tocar (injetar
  // por cima perdia o callback alheio; com getter que lança na
  // releitura o registro caía com a injeção instalada e a
  // reaplicação duplicava o GLSL). Setter nunca é chamado.
  for (const chave of ['onBeforeCompile', 'customProgramCacheKey', 'defines']) {
    let gravado = 'intacto';
    const ilegivel = { userData: {}, defines: { USE_X: 1 }, onBeforeCompile: null };
    Object.defineProperty(ilegivel, chave, {
      configurable: true, get: boom, set(v) { gravado = v; },
    });
    applyCaustics(ilegivel, {});
    applyCaustics(ilegivel, {});
    assert.equal(ilegivel.userData.boasCaustics, undefined, chave);
    assert.equal(gravado, 'intacto', chave);
    if (chave !== 'defines') assert.deepEqual(ilegivel.defines, { USE_X: 1 });
  }
  // Chave de programa anterior que lança/Symbol não derruba a
  // compilação (mesma régua SSOT da espuma): base vazia declarada
  // + sufixo; chave sã segue exata e gigante vira hash curto.
  for (const chaveAnterior of [boom, () => Symbol('x')]) {
    const mChave = { ...mat(), customProgramCacheKey: chaveAnterior };
    applyCaustics(mChave, {});
    assert.equal(mChave.customProgramCacheKey(),
      '|boas-caustics-medium-molhado');
  }
  const mSa = { ...mat(), customProgramCacheKey: () => 'minha-chave' };
  applyCaustics(mSa, {});
  assert.equal(mSa.customProgramCacheKey(),
    'minha-chave|boas-caustics-medium-molhado');
  const gigante = { ...mat(),
    customProgramCacheKey: () => 'x'.repeat(100000) };
  applyCaustics(gigante, {});
  assert.ok(gigante.customProgramCacheKey().length < 100);
  // Config mutante: a foto validada é a usada (scale/approved).
  let leituras = 0;
  const cfg = { ...CANDIDATE_CAUSTICS };
  Object.defineProperty(cfg, 'scale', {
    enumerable: true, get() { leituras++; return leituras === 1 ? 0.32 : 1e308; },
  });
  const m2 = mat();
  applyCaustics(m2, { config: cfg });
  assert.equal(leituras, 1);
  assert.equal(m2.userData.boasCaustics.uniforms.uCausticsScale.value, 0.32);
  let leiturasApproved = 0;
  const cfg2 = { ...CANDIDATE_CAUSTICS };
  Object.defineProperty(cfg2, 'approved', {
    enumerable: true,
    get() { leiturasApproved++; return leiturasApproved === 1 ? false : true; },
  });
  const m3 = mat();
  applyCaustics(m3, { config: cfg2 });
  assert.equal(m3.userData.boasCaustics.config.approved, false);
  // Controlador: entrada/update hostis degradam, unregister idem.
  const c = createCausticsController({ get quality() { boom(); } });
  assert.equal(c.snapshot.quality, 'medium');
  const m4 = mat();
  c.register(m4);
  assert.equal(c.update({ get time() { boom(); } }).time, 0);
  c.update({ time: 1, direcaoSol: [0, { valueOf: boom }, 0] });
  assert.ok(c.snapshot.direcaoSol.every(Number.isFinite));
  assert.ok(c.unregister({ get userData() { boom(); } }));
  Object.freeze(m4.userData.boasCaustics.uniforms.uCausticsStrength);
  c.unregister(m4);
  assert.equal(c.snapshot.materials, 0);
});

test('eco de setor/papel da coleta: identidade sã exata, lixo vale null', () => {
  // Mesma régua SSOT da espuma: cru, id gigante inchava o retorno
  // e BigInt/Symbol quebravam o JSON de quem consome a coleta.
  const sa = collectBottomMaterials(null, { id: 'setor-1', role: 'ground-core' });
  assert.equal(sa.sector, 'setor-1');
  assert.equal(sa.role, 'ground-core');
  const noTeto = collectBottomMaterials(null,
    { id: 'x'.repeat(160), role: 'ground-core' });
  assert.equal(noTeto.sector.length, 160);
  const gigante = collectBottomMaterials(null,
    { id: 'x'.repeat(100000), role: 'y'.repeat(100000) });
  assert.equal(gigante.sector, null);
  assert.equal(gigante.role, null);
  const lixo = collectBottomMaterials(null, { id: 10n, role: Symbol('r') });
  assert.equal(lixo.sector, null);
  assert.equal(lixo.role, null);
  assert.doesNotThrow(() => JSON.stringify(lixo));
});

console.log(`\n${passed} testes de caústicas/cais molhado OK`);
