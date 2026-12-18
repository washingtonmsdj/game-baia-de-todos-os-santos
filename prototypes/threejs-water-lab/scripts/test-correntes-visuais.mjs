// Teste puro (Node, sem three): correntes/marés/chuva visuais
// (água item 8) — vetor base assável, maré fator+nível, anéis de
// chuva CPU=GLSL e ligação no shader/runtime (guarda de fiação).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CANDIDATE_CORRENTES_VISUAIS, validateCorrentesVisuais,
  vetorBaseCorrente, criarAmostradorVetorBase, estadoMare,
  codificarVetorCorrente,
  decodificarVetorCorrente, anelChuva, correntesVisuaisGLSL,
} from '../src/correntes-visuais-core.mjs';
import {
  CANDIDATE_CURRENTS, CURRENT_SCHEMA, CORRENTE_LIMITES, sampleCurrent,
  validateCurrents, driftForMode, tideFactor, mareValida,
} from '../src/correntes-core.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('candidato válido, approved:false, amplitude da spec', () => {
  assert.equal(CANDIDATE_CORRENTES_VISUAIS.approved, false);
  assert.ok(validateCorrentesVisuais(CANDIDATE_CORRENTES_VISUAIS).ok);
  assert.equal(CANDIDATE_CORRENTES_VISUAIS.amplitudeMareM, 0.15);
  assert.equal(validateCorrentesVisuais(
    { ...CANDIDATE_CORRENTES_VISUAIS, amplitudeMareM: 2 }).ok, false);
  // approved coagido não promove candidata (visual nem gameplay);
  // ausente segue dado antigo válido nos dois validadores.
  assert.equal(validateCorrentesVisuais(
    { ...CANDIDATE_CORRENTES_VISUAIS, approved: 'false' }).ok, false);
  assert.equal(validateCurrents({ ...CANDIDATE_CURRENTS, approved: 'false' }).ok, false);
  const { approved, ...semApproved } = CANDIDATE_CURRENTS;
  assert.ok(validateCurrents(semApproved).ok);
  // Candidato congelado fundo: mutar approved/zona/bounds/direção/
  // maré promovia a candidata e mudava a corrente de todo
  // consumidor em silêncio, com o validador ainda verde.
  assert.ok(Object.isFrozen(CANDIDATE_CURRENTS));
  assert.ok(Object.isFrozen(CANDIDATE_CURRENTS.zones));
  assert.ok(Object.isFrozen(CANDIDATE_CURRENTS.zones[0]));
  assert.ok(Object.isFrozen(CANDIDATE_CURRENTS.zones[0].bounds));
  assert.ok(Object.isFrozen(CANDIDATE_CURRENTS.zones[0].direction));
  assert.ok(Object.isFrozen(CANDIDATE_CURRENTS.zones[0].tide));
  assert.throws(() => { CANDIDATE_CURRENTS.approved = true; }, TypeError);
  assert.throws(() => { CANDIDATE_CURRENTS.zones[0].speed_m_s = 3; }, TypeError);
  assert.throws(() => { CANDIDATE_CURRENTS.zones[0].bounds[0] = 0; }, TypeError);
  assert.equal(CANDIDATE_CURRENTS.approved, false);
  assert.equal(CANDIDATE_CURRENTS.zones[0].speed_m_s, 0.55);
  assert.ok(validateCurrents(CANDIDATE_CURRENTS).ok);
});

test('vetor base = sampleCurrent com maré=1 (mesma fonte do gameplay)', () => {
  // Centro da zona candidata: falloff cheio, direção [0.25,1] norm.
  const base = vetorBaseCorrente(CANDIDATE_CURRENTS, -440, 80);
  perto(base.speed, 0.55, 0.01, 'speed base');
  assert.ok(base.vz > base.vx && base.vx > 0, 'sentido ao longo da costa');
  // Em t=0 a maré reversível zera o gameplay; o base assado não zera
  // (quem zera/reverte é o fator uniforme do frame).
  perto(sampleCurrent(CANDIDATE_CURRENTS, -440, 80, 0).speed, 0, 1e-9, 'gameplay t=0');
  assert.equal(vetorBaseCorrente(null, 0, 0).speed, 0);
  assert.equal(vetorBaseCorrente(CANDIDATE_CURRENTS, 5000, 5000).speed, 0);
  // Zona quebrada no dado não lança nem apaga a válida: antes o
  // destructuring de null lançava, o bake do campo-costa desligava o
  // correnteAt na 1ª texel e a corrente visual sumia inteira
  // (gameplay ignorava a zona e seguia derivando — divergência).
  const misto = { ...CANDIDATE_CURRENTS,
    zones: [null, ...CANDIDATE_CURRENTS.zones, 'x', 42] };
  perto(vetorBaseCorrente(misto, -440, 80).speed, 0.55, 0.01,
    'zona válida sobrevive à quebrada');
  for (const zones of ['abc', 5, null, [null], ['x']]) {
    assert.equal(vetorBaseCorrente({ zones }, -440, 80).speed, 0,
      JSON.stringify(zones));
  }
  // Amostrador do bake fotografa as zonas uma vez: o campo-costa
  // chama por texel (até 512²) e refotografar a cada texel custava
  // ~4x o sampleCurrent direto. Resultado idêntico ao vetor avulso;
  // mutar o doc depois não muda o amostrador (fotografia do bake),
  // mas a chamada avulsa segue lendo o doc atual.
  let leiturasZones = 0;
  const zonaFoto = { id: 'z', shape: 'rect', bounds: [-10, -10, 10, 10],
    direction: [1, 0], speed_m_s: 1,
    tide: { period_s: 21600, phase0: 0, reverse: true } };
  const docFoto = {};
  Object.defineProperty(docFoto, 'zones', {
    enumerable: true,
    get() { leiturasZones += 1; return [zonaFoto]; },
  });
  const amostrador = criarAmostradorVetorBase(docFoto);
  assert.equal(amostrador(0, 0).speed, 1);
  assert.equal(amostrador(0, 0).speed, 1);
  assert.equal(amostrador(5000, 5000).speed, 0);
  assert.equal(leiturasZones, 1, 'zones lido uma vez p/ o bake inteiro');
  zonaFoto.speed_m_s = 2;
  assert.equal(amostrador(0, 0).speed, 1, 'fotografia do bake não muda');
  assert.equal(vetorBaseCorrente(docFoto, 0, 0).speed, 2,
    'chamada avulsa lê o doc atual');
  assert.equal(criarAmostradorVetorBase(null)(0, 0).speed, 0);
  assert.equal(criarAmostradorVetorBase({ zones: 'x' })(0, 0).speed, 0);
});

test('maré: fator reverte, nível ±0,15 defasado da corrente', () => {
  const periodo = 21600;
  const meia = estadoMare(CANDIDATE_CURRENTS, periodo / 4); // sin=1
  perto(meia.fator, 1, 1e-9, 'fator enchente máxima');
  perto(meia.nivelM, 0, 1e-9, 'nível na meia-maré');
  const vazante = estadoMare(CANDIDATE_CURRENTS, (3 * periodo) / 4);
  perto(vazante.fator, -1, 1e-9, 'fator vazante reverte');
  const preamar = estadoMare(CANDIDATE_CURRENTS, periodo / 2); // -cos=1
  perto(preamar.nivelM, 0.15, 1e-9, 'preamar +0,15');
  perto(preamar.fator, 0, 1e-9, 'corrente zero na preamar');
  assert.equal(estadoMare(null, 123).fator, 1);
  assert.equal(estadoMare(null, 123).nivelM, 0);
  assert.equal(meia.zonaId, 'canal-waterfront-candidato');
});

test('codificação B/A ida e volta dentro da quantização', () => {
  const [b, a] = codificarVetorCorrente(0.25, -1.0);
  const v = decodificarVetorCorrente(
    Math.round(b * 255) / 255, Math.round(a * 255) / 255);
  perto(v.vx, 0.25, 0.02, 'vx');
  perto(v.vz, -1.0, 0.02, 'vz');
  const zero = decodificarVetorCorrente(0.5, 0.5);
  assert.equal(zero.speed, 0);
  // Acima do teto satura, nunca estoura o canal.
  assert.deepEqual(codificarVetorCorrente(99, -99), [1, 0]);
});

test('anéis de chuva: determinísticos, limitados, fade por alcance/footprint', () => {
  let mascaraMax = 0;
  for (let x = -3; x < 3; x += 0.13) {
    for (let z = -3; z < 3; z += 0.17) {
      const r = anelChuva(x, z, 2.7, { distCameraM: 10 });
      assert.ok(Number.isFinite(r.slopeX + r.slopeZ + r.mascara));
      assert.ok(Math.abs(r.slopeX) <= CANDIDATE_CORRENTES_VISUAIS.chuvaForcaSlope);
      assert.ok(r.mascara >= 0 && r.mascara <= 1);
      mascaraMax = Math.max(mascaraMax, r.mascara);
    }
  }
  assert.ok(mascaraMax > 0.05, `anel visível perto: ${mascaraMax}`);
  assert.deepEqual(anelChuva(0.3, 0.4, 2.7, { distCameraM: 10 }),
    anelChuva(0.3, 0.4, 2.7, { distCameraM: 10 }));
  assert.equal(anelChuva(0.3, 0.4, 2.7, { distCameraM: 500 }).mascara, 0);
  assert.equal(anelChuva(0.3, 0.4, 2.7, { footprintM: 1 }).mascara, 0);
  assert.equal(anelChuva(Number.NaN, 0, 0).mascara, 0);
  // Fade inválido aposenta o anel: nunca slope/máscara NaN.
  for (const opts of [{ distCameraM: Number.NaN }, { distCameraM: Infinity },
    { distCameraM: '10' }, { footprintM: Number.NaN },
    { footprintM: Infinity }, { footprintM: null }]) {
    assert.deepEqual(anelChuva(0.3, 0.4, 2.7, opts),
      { slopeX: 0, slopeZ: 0, mascara: 0 }, JSON.stringify(opts));
  }
  // Coordenada/tempo finitos absurdos aposentam o anel (zero), sem
  // NaN de célula/hash transbordados; dentro do teto segue finito.
  for (const [x, z, t] of [[1e308, 0, 0], [0, -1e308, 0], [0.3, 0.4, 1e308],
    [50001, 0, 0], [0.3, 0.4, 1000001]]) {
    assert.deepEqual(anelChuva(x, z, t), { slopeX: 0, slopeZ: 0, mascara: 0 },
      `${x},${z},${t}`);
  }
  const noTeto = anelChuva(50000, -50000, 1e6);
  assert.ok(Number.isFinite(noTeto.slopeX + noTeto.slopeZ + noTeto.mascara));
  // Tempo negativo é a mesma fase do fract do GLSL: -0,45 s e
  // +0,45 s (meio ciclo de 0,9 s) desenham o mesmo anel, não
  // fase negativa com raio negativo apagando a máscara.
  assert.deepEqual(anelChuva(0.3, 0.4, -0.45, { distCameraM: 10 }),
    anelChuva(0.3, 0.4, 0.45, { distCameraM: 10 }));
  assert.ok(anelChuva(0.3, 0.4, -0.45, { distCameraM: 10 }).mascara > 0.1);
});

test('GLSL gerado das constantes + guarda de ligação water/runtime', () => {
  const glsl = correntesVisuaisGLSL();
  for (const trecho of ['vetorCorrenteCampo', 'deslocamentoFluxo',
    'aneisChuva', '2.5', '0.85', '70.0']) {
    assert.ok(glsl.includes(trecho), `GLSL contém ${trecho}`);
  }
  const water = readFileSync(new URL('../src/water.js', import.meta.url), 'utf8');
  for (const trecho of ['correntesVisuaisGLSL()', 'uMareFator', 'uNivelMareM',
    'uChuva', 'setCorrentesVisuais', 'campo.ba']) {
    assert.ok(water.includes(trecho), `water.js contém ${trecho}`);
  }
  const runtime = readFileSync(
    new URL('../src/agua-nado-barco-runtime.js', import.meta.url), 'utf8');
  for (const trecho of ['criarAmostradorVetorBase(currentsDoc)', 'estadoMare',
    'setCorrentesVisuais', "clima==='chuva'", 'nivelMareM:atualizarCorrentesVisuais()']) {
    assert.ok(runtime.includes(trecho), `runtime contém ${trecho}`);
  }
});

test('dado de correntes malformado reprova e nunca gera deriva NaN', () => {
  const zona = {
    id: 'z', shape: 'rect', bounds: [-10, -10, 10, 10],
    direction: [1, 0], speed_m_s: 1,
  };
  const doc = (z) => ({ schema: CURRENT_SCHEMA, zones: [z] });
  assert.ok(validateCurrents(doc(zona)).ok);
  // Regressão: cada variante passava no validador e sampleCurrent
  // devolvia NaN, que o runtime somava à posição do barco/nadador.
  for (const ruim of [
    { ...zona, direction: [1] },
    { ...zona, direction: ['a', 0] },
    { ...zona, direction: [0, 0] },
    { ...zona, speed_m_s: '1' },
    { ...zona, bounds: [10, 10, -10, -10] },
    { ...zona, bounds: ['a', -10, 10, 10] },
    { ...zona, feather_m: 'x' },
    { ...zona, tide: { period_s: 'x', phase0: null, reverse: true } },
    { ...zona, tide: { period_s: -5 } },
    { id: 'z', shape: 'circle', center: ['a', 'b'], radius_m: 10,
      direction: [1, 0], speed_m_s: 1 },
    { id: 'z', shape: 'circle', radius_m: 10,
      direction: [1, 0], speed_m_s: 1 },
    null,
  ]) {
    assert.equal(validateCurrents(doc(ruim)).ok, false, JSON.stringify(ruim));
    const s = sampleCurrent(doc(ruim), 0, 0, 0);
    assert.ok(Number.isFinite(s.vx + s.vz + s.speed), JSON.stringify(ruim));
  }
  // Geometria/maré finitas mas absurdas também reprovam no gate (o
  // runtime só aceita world.water_currents validado): círculo de
  // raio 1e308 e retângulo ±1e308 punham corrente cheia a 5 km de
  // qualquer margem, feather 1e308 apagava a zona por dentro e
  // maré de período 1e308/0,001 s inventava fator/nível. Defesa do
  // sampler acompanha: zona absurda não deriva nem assa vetor.
  for (const absurda of [
    { id: 'z', shape: 'circle', center: [0, 0], radius_m: 1e308,
      direction: [1, 0], speed_m_s: 2 },
    { id: 'z', shape: 'circle', center: [1e308, 0], radius_m: 10,
      direction: [1, 0], speed_m_s: 2 },
    { ...zona, bounds: [-1e308, -1e308, 1e308, 1e308], speed_m_s: 2 },
    { ...zona, bounds: [-50000, -10, 50000, 10], speed_m_s: 2 },
    { ...zona, feather_m: 1e308, speed_m_s: 2 },
    { ...zona, tide: { period_s: 1e308, phase0: 1e308, reverse: true } },
    { ...zona, tide: { period_s: 0.001, phase0: 0, reverse: true } },
  ]) {
    assert.equal(validateCurrents(doc(absurda)).ok, false,
      JSON.stringify(absurda));
    assert.equal(sampleCurrent(doc(absurda), 5000, 5000, 5400).speed, 0,
      JSON.stringify(absurda));
    assert.equal(vetorBaseCorrente(doc(absurda), 5000, 5000).speed, 0,
      JSON.stringify(absurda));
  }
  assert.equal(sampleCurrent(doc({ ...zona, feather_m: 1e308 }), 0, 0, 0).speed, 0,
    'feather absurdo não apaga nem inventa: zona ignorada');
  // Velocidade fora do teto jogável idem: validador reprova, mas o
  // sampler revertia a deriva com speed negativa e saturava o teto
  // de soma com speed absurda (vetor visual assado idem).
  for (const speed_m_s of [-1, 3.1, 100, 1e308]) {
    assert.equal(validateCurrents(doc({ ...zona, speed_m_s })).ok, false,
      `speed ${speed_m_s} reprova`);
    assert.equal(sampleCurrent(doc({ ...zona, speed_m_s }), 0, 0, 0).speed, 0,
      `speed ${speed_m_s} não deriva`);
    assert.equal(vetorBaseCorrente(doc({ ...zona, speed_m_s }), 0, 0).speed, 0,
      `speed ${speed_m_s} não assa vetor`);
  }
  // No teto exato segue válida (soma capa em 2,5, como antes).
  assert.ok(validateCurrents(doc({ ...zona, speed_m_s: 3 })).ok);
  perto(sampleCurrent(doc({ ...zona, speed_m_s: 3 }), 0, 0, 0).speed, 2.5,
    1e-9, 'speed no teto deriva com teto de soma');
  // Direção finita extrema passa no validador (só o rumo importa),
  // mas o hypot cru transbordava p/ Infinity e a normalização
  // zerava a corrente: dado aceito pelo gate sem deriva nem vetor
  // assado. Normalização escalada preserva o rumo diagonal.
  const extrema = { ...zona, direction: [1.5e308, 1.5e308] };
  assert.ok(validateCurrents(doc(extrema)).ok);
  const sExtrema = sampleCurrent(doc(extrema), 0, 0, 0);
  perto(sExtrema.vx, Math.SQRT1_2, 1e-9, 'direção extrema deriva em x');
  perto(sExtrema.vz, Math.SQRT1_2, 1e-9, 'direção extrema deriva em z');
  perto(vetorBaseCorrente(doc(extrema), 0, 0).speed, 1, 1e-9,
    'direção extrema assa vetor');
  // Zona grande mas dentro dos tetos segue válida (candidato idem).
  assert.ok(validateCurrents(CANDIDATE_CURRENTS).ok);
  assert.ok(validateCurrents(doc({ id: 'z', shape: 'circle',
    center: [0, 0], radius_m: 2500, feather_m: 1000,
    direction: [1, 0], speed_m_s: 1,
    tide: { period_s: 21600, phase0: Math.PI, reverse: true } })).ok);
  assert.equal(validateCurrents({ schema: CURRENT_SCHEMA, zones: 5 }).ok, false);
  // Identidade aparada e única: id duplicado (inclusive ' z ' × 'z')
  // passava no gate, as zonas somavam no sampler podendo se anular
  // e o zonaId da maré não identificava zona nenhuma; id só de
  // espaços idem. Ids distintos e id aparado único seguem válidos,
  // e o snapshot da maré publica a identidade aparada.
  const docZonas = (zones) => ({ schema: CURRENT_SCHEMA, zones });
  assert.equal(validateCurrents(docZonas([zona, { ...zona }])).ok, false,
    'id duplicado reprova');
  assert.equal(validateCurrents(
    docZonas([{ ...zona, id: ' z ' }, zona])).ok, false,
    'id duplicado aparado reprova');
  assert.equal(validateCurrents(doc({ ...zona, id: '   ' })).ok, false,
    'id só de espaços reprova');
  assert.ok(validateCurrents(
    docZonas([zona, { ...zona, id: 'outra' }])).ok, 'ids distintos valem');
  assert.ok(validateCurrents(doc({ ...zona, id: ' z ' })).ok,
    'id aparado único vale');
  // Id acima do teto SSOT reprova no gate (não só some do snapshot
  // da maré); no teto exato segue válido.
  assert.equal(validateCurrents(doc({
    ...zona, id: 'z'.repeat(CORRENTE_LIMITES.idZonaMax + 1),
  })).ok, false, 'id acima do teto reprova');
  assert.ok(validateCurrents(doc({
    ...zona, id: 'z'.repeat(CORRENTE_LIMITES.idZonaMax),
  })).ok, 'id no teto exato vale');
  const mareAparada = estadoMare(doc({
    ...zona, id: ' z ',
    tide: { period_s: 21600, phase0: 0, reverse: true },
  }), 5400);
  assert.equal(mareAparada.zonaId, 'z', 'zonaId aparado no snapshot');
  assert.equal(estadoMare(doc({
    ...zona, id: '   ',
    tide: { period_s: 21600, phase0: 0, reverse: true },
  }), 5400).zonaId, null, 'id só de espaços não identifica zona');
  // Id gigante não ecoa no snapshot (1 MB por frame) nem trunca
  // fingindo outra zona: não identifica, fator segue exato; no
  // teto exato (160) a identidade segue valendo.
  const mareIdGigante = estadoMare(doc({
    ...zona, id: 'z'.repeat(100000),
    tide: { period_s: 21600, phase0: 0, reverse: true },
  }), 5400);
  assert.equal(mareIdGigante.zonaId, null, 'id gigante não identifica zona');
  perto(mareIdGigante.fator, 1, 1e-9, 'fator da dominante sem identidade');
  assert.equal(estadoMare(doc({
    ...zona, id: 'z'.repeat(161),
    tide: { period_s: Number.NaN },
  }), 0).zonaId, null, 'id acima do teto não identifica nem na maré inválida');
  assert.equal(estadoMare(doc({
    ...zona, id: 'z'.repeat(160),
    tide: { period_s: 21600, phase0: 0, reverse: true },
  }), 5400).zonaId, 'z'.repeat(160), 'id no teto exato segue identificando');
  assert.equal(sampleCurrent({ zones: 5 }, 0, 0, 0).speed, 0);
  assert.equal(sampleCurrent(doc(zona), Number.NaN, 0, 0).speed, 0);
  assert.deepEqual(driftForMode('swim', { vx: Number.NaN, vz: 0 }, 1 / 60),
    { dx: 0, dz: 0, factor: 1 });
  assert.deepEqual(driftForMode('boat', { vx: 1, vz: 0 }, Number.NaN),
    { dx: 0, dz: 0, factor: 0.85 });
  // Modo herdado do protótipo não é modo: fator função/objeto gerava
  // dx/dz NaN somados à posição do barco/nadador.
  for (const modo of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.deepEqual(driftForMode(modo, { vx: 1, vz: 2 }, 1),
      { dx: 0, dz: 0, factor: 0 }, modo);
  }
  assert.deepEqual(driftForMode('swim', { vx: 1, vz: 2 }, 0.25),
    { dx: 0.25, dz: 0.5, factor: 1 });
  // dt gigante não teleporta: teto de passo 0,25 s igual ao stepBoat
  // (antes 2,5 m/s × 3600 s derivava o barco 7.650 m num passo só).
  assert.deepEqual(driftForMode('boat', { vx: 2.5, vz: 0 }, 3600),
    { dx: 2.5 * 0.85 * 0.25, dz: 0, factor: 0.85 });
  assert.deepEqual(driftForMode('swim', { vx: 0.55, vz: 0 }, 3600),
    { dx: 0.55 * 0.25, dz: 0, factor: 1 });
  // Corrente acima do teto de segurança da soma (2,5 m/s) satura
  // preservando o rumo: vetor manual/corrompido absurdo teleportava
  // barco/nadador mesmo com o dt capado (1e308 × 0,25 s).
  const diagonal = driftForMode('swim', { vx: 2.5, vz: 2.5 }, 0.25);
  perto(Math.hypot(diagonal.dx, diagonal.dz), 2.5 * 0.25, 1e-12,
    'deriva diagonal satura no teto');
  perto(diagonal.dx, diagonal.dz, 1e-12, 'deriva diagonal preserva rumo');
  const derivaExtrema = driftForMode('boat', { vx: 1e308, vz: 1e308 }, 0.25);
  perto(Math.hypot(derivaExtrema.dx, derivaExtrema.dz), 2.5 * 0.85 * 0.25, 1e-12,
    'deriva extrema satura sem transbordar');
  perto(derivaExtrema.dx, derivaExtrema.dz, 1e-12, 'deriva extrema preserva rumo');
});

test('maré malformada: fator 0, nível neutro, nunca NaN nem lança', () => {
  const geometria = { shape: 'rect', bounds: [-100, -100, 100, 100],
    direction: [1, 0] };
  const comMare = (tide, extra = {}) => ({
    zones: [{ id: 'z', ...geometria, speed_m_s: 1, tide, ...extra }],
  });
  // Regressão: período/fase NaN ou coagidos davam nivelM NaN (clamp
  // de NaN) direto no uniforme; período <= 0 inventava nível extremo;
  // zones não-array lançava TypeError.
  for (const tide of [
    { period_s: Number.NaN, phase0: 0, reverse: true },
    { period_s: 21600, phase0: Number.NaN, reverse: true },
    { period_s: 'x', phase0: 0, reverse: true },
    { period_s: -5, phase0: 0, reverse: true },
    { period_s: 0, phase0: 0, reverse: false },
    { period_s: 21600, phase0: 'x', reverse: false },
    { period_s: 21600, phase0: 0, reverse: 'sim' },
    { period_s: 1e308, phase0: 1e308, reverse: true },
    { period_s: 0.001, phase0: 0, reverse: true },
  ]) {
    const e = estadoMare(comMare(tide), 100);
    assert.deepEqual(e, { fator: 0, nivelM: 0, zonaId: 'z', approved: false },
      JSON.stringify(tide));
  }
  assert.deepEqual(estadoMare({ zones: 'x' }, 100),
    { fator: 1, nivelM: 0, zonaId: null, approved: false });
  // Maré presente não-objeto idem nas três pontas: 'false'/123/true
  // liam campos undefined, caíam nos defaults e inventavam pulso no
  // gameplay (0,5 em t=0) enquanto o visual filtrava a zona e
  // declarava fator 1 sobre a base cheia; array com reverse próprio
  // passava até no validador. Presente e inválida = fator 0.
  const mareArray = []; mareArray.reverse = true;
  for (const tide of ['false', 123, true, [], mareArray]) {
    const doc = { schema: CURRENT_SCHEMA,
      zones: [{ id: 'z', ...geometria, speed_m_s: 1, tide }] };
    assert.equal(validateCurrents(doc).ok, false, String(tide));
    assert.equal(sampleCurrent(doc, 0, 0, 0).speed, 0, String(tide));
    assert.deepEqual(estadoMare(doc, 0),
      { fator: 0, nivelM: 0, zonaId: 'z', approved: false }, String(tide));
  }
  // Dominante por speed malformada não quebra nem rouba da válida.
  const mista = estadoMare({ zones: [
    { id: 'ruim', speed_m_s: Number.POSITIVE_INFINITY,
      tide: { period_s: Number.NaN, reverse: true } },
    { id: 'boa', ...geometria, speed_m_s: 0.5,
      tide: { period_s: 21600, phase0: 0, reverse: true } },
  ] }, 5400);
  assert.equal(mista.zonaId, 'boa');
  assert.ok(Number.isFinite(mista.fator + mista.nivelM));
  // Velocidade finita absurda também não rouba a dominância: antes
  // 1e308 vencia a zona válida e a maré visual revertia (fator -1)
  // contra o gameplay, que ignora a zona malformada.
  const absurda = estadoMare({ zones: [
    { id: 'absurda', speed_m_s: 1e308,
      tide: { period_s: 21600, phase0: Math.PI, reverse: true } },
    { id: 'boa', ...geometria, speed_m_s: 0.5,
      tide: { period_s: 21600, phase0: 0, reverse: true } },
  ] }, 5400);
  assert.equal(absurda.zonaId, 'boa');
  perto(absurda.fator, 1, 1e-9, 'fator da zona válida');
  assert.deepEqual(estadoMare({ zones: [
    { id: 'absurda', speed_m_s: -1,
      tide: { period_s: 21600, phase0: 0, reverse: true } },
  ] }, 5400), { fator: 1, nivelM: 0, zonaId: null, approved: false });
  // Geometria/direção/feather inválidos idem: a zona é ignorada pelo
  // gameplay e pelo vetor assado, mas roubava a dominância por
  // speed_m_s maior e impunha fator/nível dela à maré visual.
  const boa = { id: 'boa', ...geometria, speed_m_s: 0.5,
    tide: { period_s: 21600, phase0: 0, reverse: false } };
  for (const ruim of [
    { shape: 'banana', direction: [0, 1] },
    { shape: 'rect', bounds: [100, 100, -100, -100], direction: [0, 1] },
    { shape: 'rect', bounds: [-100, -100, 100, 100], direction: [0, 0] },
    { shape: 'circle', center: [0, 0], radius_m: 0, direction: [0, 1] },
    { ...geometria, feather_m: 1e308 },
  ]) {
    const doc = { schema: CURRENT_SCHEMA, zones: [boa,
      { id: 'ruim', ...ruim, speed_m_s: 3,
        tide: { period_s: 21600, phase0: Math.PI / 2, reverse: true } }] };
    const mare = estadoMare(doc, 0);
    assert.equal(mare.zonaId, 'boa', JSON.stringify(ruim));
    perto(mare.fator, 0.5, 1e-9, 'fator da zona amostrável');
    perto(sampleCurrent(doc, 0, 0, 0).speed, 0.25, 1e-9,
      'gameplay só lê a zona amostrável');
    perto(vetorBaseCorrente(doc, 0, 0).speed, 0.5, 1e-9,
      'bake só lê a zona amostrável');
  }
  assert.deepEqual(estadoMare({ zones: [
    { id: 'ruim', shape: 'banana', direction: [0, 1], speed_m_s: 3,
      tide: { period_s: 21600, phase0: 0, reverse: true } },
  ] }, 0), { fator: 1, nivelM: 0, zonaId: null, approved: false });
  // Dominante sem maré manda no fator: zona fraca com maré
  // reversível não reverte o vetor assado dominado pela forte sem
  // maré (gameplay constante +2,5 capado, visual ia a fator -1).
  const semMareDominante = { schema: CURRENT_SCHEMA, zones: [
    { id: 'forte', ...geometria, speed_m_s: 3 },
    { id: 'fraca', ...geometria, speed_m_s: 0.1,
      tide: { period_s: 21600, phase0: 0, reverse: true } },
  ] };
  for (const t of [0, 5400, 16200]) {
    assert.deepEqual(estadoMare(semMareDominante, t),
      { fator: 1, nivelM: 0, zonaId: null, approved: false }, `t=${t}`);
    perto(sampleCurrent(semMareDominante, 0, 0, t).vx, 2.5, 1e-9,
      `gameplay constante t=${t}`);
  }
  // Maré válida segue exata (defaults de período/fase ausentes idem).
  perto(estadoMare(comMare({ reverse: true }), 5400).fator, 1, 1e-9,
    'defaults de maré');
});


test('anelChuva com opcoes null = padrao declarado', () => {
  assert.deepEqual(anelChuva(0.3, 0.4, 2.7, null), anelChuva(0.3, 0.4, 2.7, {}));
});

test('getter hostil/mutante nas correntes degrada sem lançar', () => {
  const hostil = (chave) => ({ get [chave]() { throw new Error('boom'); } });
  // Validador/sampler/maré reprovam/zeram nomeados, sem derrubar.
  assert.equal(validateCurrents(hostil('zones')).ok, false);
  assert.equal(validateCurrents({ schema: CURRENT_SCHEMA,
    zones: [hostil('id')] }).ok, false);
  assert.deepEqual(sampleCurrent(hostil('zones'), 0, 0, 0),
    { vx: 0, vz: 0, speed: 0 });
  assert.equal(mareValida(hostil('period_s')), false);
  assert.equal(tideFactor(hostil('period_s'), 0), 0);
  assert.deepEqual(driftForMode('boat', hostil('vx'), 0.1),
    { dx: 0, dz: 0, factor: 0.85 });
  // Zona hostil ao lado da válida não apaga a corrente sã.
  const misto = { ...CANDIDATE_CURRENTS,
    zones: [hostil('direction'), ...CANDIDATE_CURRENTS.zones] };
  perto(sampleCurrent(misto, -440, 80, 5400).speed, 0.55, 0.01,
    'zona válida sobrevive à hostil');
  // Maré mutante é fotografada 1x: o validado é o usado.
  let leituras = 0;
  const mutante = { get period_s() { leituras += 1; return leituras === 1 ? 21600 : 60; },
    phase0: 0, reverse: true };
  perto(tideFactor(mutante, 5400), 1, 1e-9, 'maré fotografada');
  assert.equal(leituras, 1);
});

test('getter hostil/mutante nas correntes VISUAIS degrada sem lançar', () => {
  const hostil = (chave) => ({ get [chave]() { throw new Error('boom'); } });
  const comHostil = (base, chave) => Object.defineProperty({ ...base }, chave,
    { get() { throw new Error('boom'); } });
  // Config hostil reprova nomeada e cai no candidato, sem derrubar
  // codificação/GLSL/chuva/maré nem apagar o campo são ao lado.
  const cfgHostil = comHostil(CANDIDATE_CORRENTES_VISUAIS, 'capCorrenteMS');
  assert.deepEqual(validateCorrentesVisuais(cfgHostil).errors,
    ['capCorrenteMS fora 0.1..3']);
  assert.deepEqual(codificarVetorCorrente(2.5, 0, cfgHostil), [1, 0.5]);
  assert.ok(correntesVisuaisGLSL(hostil('schema')).includes('2.5'));
  assert.deepEqual(anelChuva(0.3, 0.4, 2.7, { config: hostil('schema') }),
    anelChuva(0.3, 0.4, 2.7, {}));
  // Mutante lido 1x: o cap validado é o que codifica (antes validava
  // 2,5 e codificava com 1e308, zerando o canal).
  let leituras = 0;
  const mutante = { ...CANDIDATE_CORRENTES_VISUAIS,
    get capCorrenteMS() { leituras += 1; return leituras === 1 ? 2.5 : 1e308; } };
  assert.deepEqual(codificarVetorCorrente(2.5, 0, mutante), [1, 0.5]);
  assert.equal(leituras, 1);
  // Doc/zona/opções hostis: vetor/maré/anel degradam declarados e a
  // zona sã ao lado segue assando; maré ilegível vale fator 0.
  const zona = { id: 'a', shape: 'circle', center: [0, 0], radius_m: 100,
    direction: [1, 0], speed_m_s: 1,
    tide: { period_s: 21600, phase0: 0, reverse: true } };
  assert.deepEqual(vetorBaseCorrente(hostil('zones'), 0, 0),
    { vx: 0, vz: 0, speed: 0 });
  perto(vetorBaseCorrente(comHostil(
    { zones: [comHostil(zona, 'tide')] }, 'lixo'), 0, 0).speed, 1, 1e-9, 'zona sã assa sem spread cru');
  assert.deepEqual(estadoMare(hostil('zones'), 0),
    { fator: 1, nivelM: 0, zonaId: null, approved: false });
  assert.equal(estadoMare({ zones: [comHostil(zona, 'tide')] }, 5400).fator, 0);
  perto(estadoMare({ zones: [zona] }, 5400, hostil('schema')).fator, 1, 1e-9,
    'config hostil cai no candidato e a maré sã vale');
  assert.deepEqual(anelChuva(0.3, 0.4, 2.7, hostil('distCameraM')),
    { slopeX: 0, slopeZ: 0, mascara: 0 });
});

test('proxy revogado/length hostil nas correntes degrada sem lançar', () => {
  // Array.isArray cru lança em proxy revogado: zones/zona/bounds/
  // direction/tide revogados derrubavam validador, sampler, maré
  // visual e bake com TypeError; length hostil idem no laço.
  const revogado = (v) => {
    const p = Proxy.revocable(v, {}); p.revoke(); return p.proxy;
  };
  const zona = { id: 'a', shape: 'rect', bounds: [-10, -10, 10, 10],
    direction: [1, 0], speed_m_s: 1, feather_m: 2,
    tide: { period_s: 21600, phase0: 0, reverse: true } };
  const zero = { vx: 0, vz: 0, speed: 0 };
  assert.deepEqual(sampleCurrent({ zones: revogado([]) }, 0, 0, 0), zero);
  assert.deepEqual(sampleCurrent(
    { zones: [{ ...zona, bounds: revogado(zona.bounds) }] }, 0, 0, 0), zero);
  assert.deepEqual(sampleCurrent(
    { zones: [{ ...zona, direction: revogado([1, 0]) }] }, 0, 0, 0), zero);
  assert.deepEqual(sampleCurrent(
    { zones: [{ ...zona, tide: revogado(zona.tide) }] }, 0, 0, 0), zero);
  assert.equal(mareValida(revogado({})), false);
  assert.equal(tideFactor(revogado({}), 0), 0);
  assert.deepEqual(validateCurrents(
    { schema: CURRENT_SCHEMA, zones: revogado([]) }).errors, ['zones']);
  const lengthHostil = (lista) => new Proxy(lista, {
    get(t, k) { if (k === 'length') throw new Error('boom'); return t[k]; },
  });
  assert.deepEqual(sampleCurrent({ zones: lengthHostil([zona]) }, 0, 0, 0), zero);
  assert.deepEqual(sampleCurrent(
    { zones: [{ ...zona, bounds: lengthHostil(zona.bounds) }] }, 0, 0, 0), zero);
  // Zona revogada ao lado da sã não apaga a corrente/bake válidos.
  perto(sampleCurrent({ zones: [revogado(zona), zona] }, 0, 0, 5400).speed,
    1, 1e-9, 'zona sã sobrevive à revogada');
  perto(vetorBaseCorrente({ zones: [revogado(zona), zona] }, 0, 0).speed,
    1, 1e-9, 'bake são sobrevive à revogada');
  assert.deepEqual(estadoMare({ zones: revogado([]) }, 0),
    { fator: 1, nivelM: 0, zonaId: null, approved: false });
  // zones sem teto de contagem: length esparso/proxy de dezenas de
  // milhões travava validador (boot), sampler (frame), maré e bake
  // do vetor base (por texel) no laço — sonda >10 s sem retornar.
  // Validador reprova acima do teto SSOT; consumidores diretos
  // param nele, com a zona sã dentro do teto seguindo exata.
  let leiturasIndice = 0;
  const zonesAbsurdas = new Proxy([zona], {
    get(t, k) {
      if (k === 'length') return 50000000;
      leiturasIndice++;
      return t[k];
    },
  });
  const docAbsurdo = { schema: CURRENT_SCHEMA, zones: zonesAbsurdas };
  const vAbsurdo = validateCurrents(docAbsurdo);
  assert.equal(vAbsurdo.ok, false);
  assert.ok(vAbsurdo.errors.includes(
    `zones acima do teto de ${CORRENTE_LIMITES.zonasMax}`));
  // t=5400: meia-maré da zona (fator 1); em t=0 a reversível zera.
  perto(sampleCurrent(docAbsurdo, 0, 0, 5400).speed, 1, 1e-9,
    'sampler para no teto e soma a zona sã');
  perto(vetorBaseCorrente(docAbsurdo, 0, 0).speed, 1, 1e-9,
    'bake para no teto e assa a zona sã');
  assert.equal(estadoMare(docAbsurdo, 5400).fator, 1,
    'maré para no teto sem travar');
  assert.ok(leiturasIndice <= CORRENTE_LIMITES.zonasMax * 4,
    `índices lidos limitados: ${leiturasIndice}`);
  // No teto exato segue válido; um acima reprova nomeado.
  const zonasNoTeto = Array.from({ length: CORRENTE_LIMITES.zonasMax },
    (_, i) => ({ ...zona, id: `z${i}` }));
  assert.ok(validateCurrents(
    { schema: CURRENT_SCHEMA, zones: zonasNoTeto }).ok);
  assert.equal(validateCurrents({ schema: CURRENT_SCHEMA,
    zones: [...zonasNoTeto, { ...zona, id: 'extra' }] }).ok, false);
});

console.log(`\n${passed} testes de correntes visuais OK`);
