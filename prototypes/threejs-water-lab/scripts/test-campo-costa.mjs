// Teste puro (Node, sem three): campo assado profundidade+shoreDist
// (água item 3 ⭐) — Beer-Lambert/soft edge/espuma de interseção.
import assert from 'node:assert/strict';
import {
  CANDIDATE_COAST_FIELD, validateCoastField, createCoastField,
  sampleCoastField, opticaProfundidade, campoCostaGLSL, campoCostaValido,
  criarTexturaCampoCosta,
} from '../src/campo-costa-core.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

// Margem reta vertical em x=0 (água em x<0), fundo em rampa:
// profundidade 0 na margem, 6 m a 30 m dela (pé do cais candidato).
const segmentos = [{ ax: 0, az: -100, bx: 0, bz: 100 }];
const depthAt = (x) => Math.min(16, Math.max(0, -x * 0.2));
const campo = createCoastField(segmentos, { depthAt });

test('candidato válido, approved:false, extinção r>=g>=b', () => {
  assert.equal(CANDIDATE_COAST_FIELD.approved, false);
  assert.ok(validateCoastField(CANDIDATE_COAST_FIELD).ok);
  const invertida = { ...CANDIDATE_COAST_FIELD, extincao: [0.1, 0.3, 0.5] };
  assert.equal(validateCoastField(invertida).ok, false);
  // approved coagido não promove a candidata; ausente = dado antigo.
  assert.equal(validateCoastField({ ...CANDIDATE_COAST_FIELD, approved: 'false' }).ok, false);
  const { approved, ...semApproved } = CANDIDATE_COAST_FIELD;
  assert.ok(validateCoastField(semApproved).ok);
  // Freeze fundo: extincao mutável invalidava/mudava a candidata.
  assert.ok(Object.isFrozen(CANDIDATE_COAST_FIELD.extincao));
  assert.throws(() => { CANDIDATE_COAST_FIELD.extincao[0] = 0; }, TypeError);
  assert.deepEqual([...CANDIDATE_COAST_FIELD.extincao], [0.55, 0.28, 0.16]);
});

test('campo RGBA8: resolução/célula/tetos e cobertura declarada', () => {
  assert.equal(campo.data.length, campo.width * campo.height * 4);
  assert.ok(campo.width <= CANDIDATE_COAST_FIELD.maxRes);
  assert.ok(campo.texelM.x <= 2.2, `texel=${campo.texelM.x}`);
  assert.equal(campo.hasDepth, true);
  assert.equal(campo.depthCoverage, 1);
  assert.equal(createCoastField([], { depthAt }), null);
  assert.equal(createCoastField(null), null);
});

test('amostra: distância e profundidade crescem p/ longe da margem', () => {
  const margem = sampleCoastField(campo, -1, 0);
  const raso = sampleCoastField(campo, -5, 0);
  const fundo = sampleCoastField(campo, -40, 0);
  perto(margem.shoreDistM, 1, 1.6, 'dist margem');
  perto(raso.depthM, 1, 0.45, 'profundidade a 5 m');
  perto(fundo.depthM, 8, 0.6, 'profundidade a 40 m');
  assert.ok(fundo.shoreDistM > raso.shoreDistM);
  // Fora dos bounds: longe e fundo, nunca raso inventado.
  const fora = sampleCoastField(campo, -5000, 0);
  assert.equal(fora.shoreDistM, campo.capDistM);
  assert.equal(fora.depthM, campo.capDepthM);
});

test('sem dado de fundo: hasDepth=false e profundidade=teto (não inventa raso)', () => {
  const semFundo = createCoastField(segmentos, { depthAt: () => null });
  assert.equal(semFundo.hasDepth, false);
  assert.equal(semFundo.depthCoverage, 0);
  assert.equal(sampleCoastField(semFundo, -2, 0).depthM, semFundo.capDepthM);
  // depthAt só perto da margem: longe não paga sampler no load.
  let chamadas = 0;
  createCoastField(segmentos, { depthAt: () => { chamadas++; return 3; } });
  assert.ok(chamadas < campo.width * campo.height,
    `chamadas=${chamadas} texels=${campo.width * campo.height}`);
});

test('Beer-Lambert: vermelho morre primeiro, alpha cresce com a profundidade', () => {
  const raso = opticaProfundidade(0.3);
  const cais = opticaProfundidade(6);
  const fundo = opticaProfundidade(16);
  assert.ok(raso.transmitancia[0] < raso.transmitancia[1]
    && raso.transmitancia[1] < raso.transmitancia[2]);
  perto(cais.transmitancia[0], Math.exp(-6 * 0.55), 1e-9, 'T vermelho 6 m');
  assert.ok(cais.transmitancia[0] < 0.05 && cais.transmitancia[2] > 0.3);
  assert.ok(raso.alpha < cais.alpha && cais.alpha <= fundo.alpha && fundo.alpha <= 0.99);
  perto(opticaProfundidade(0).alpha, CANDIDATE_COAST_FIELD.alphaRaso, 1e-9, 'alpha raso');
});

test('soft edge e espuma de interseção só no raso medido', () => {
  assert.equal(opticaProfundidade(0).softEdge, 0);
  assert.equal(opticaProfundidade(0.15).softEdge, 1);
  assert.equal(opticaProfundidade(0).espumaIntersecao, 1);
  assert.ok(opticaProfundidade(0.2).espumaIntersecao > 0.3);
  assert.equal(opticaProfundidade(0.35).espumaIntersecao, 0);
  assert.equal(opticaProfundidade(6).espumaIntersecao, 0);
  // Profundidade inválida = fundo (efeito zero), nunca NaN no shader.
  const invalida = opticaProfundidade(NaN);
  assert.ok(invalida.transmitancia.every(Number.isFinite) && invalida.softEdge === 1);
});

test('GLSL gerado carrega as mesmas constantes do núcleo', () => {
  const glsl = campoCostaGLSL();
  for (const e of CANDIDATE_COAST_FIELD.extincao) {
    assert.ok(glsl.includes(e.toFixed(2)), `extinção ${e} no GLSL`);
  }
  assert.ok(glsl.includes('smoothstep(0.0, 0.15, depthM)'));
  assert.ok(glsl.includes('smoothstep(0.05, 0.35, depthM)'));
});

test('textura RGBA8 via THREE injetado (núcleo segue puro)', () => {
  class FakeTexture { constructor(data, w, h, format) { Object.assign(this, { data, w, h, format, userData: {} }); } }
  const THREE = {
    DataTexture: FakeTexture, RGBAFormat: 'RGBA', LinearFilter: 'linear',
    ClampToEdgeWrapping: 'clamp', NoColorSpace: 'none',
  };
  const tex = criarTexturaCampoCosta(THREE, campo);
  assert.equal(tex.format, 'RGBA');
  assert.equal(tex.generateMipmaps, false);
  assert.equal(tex.userData.campoCosta.hasDepth, true);
  assert.equal(criarTexturaCampoCosta(THREE, null), null);
});

test('corrente base assada em B/A; sem correnteAt = zero declarado', () => {
  assert.equal(campo.hasCurrent, false);
  assert.ok(sampleCoastField(campo, -5, 0).current.speed < 0.02);
  const comCorrente = createCoastField(segmentos, {
    depthAt, correnteAt: () => ({ vx: 0.25, vz: 1.0 }),
  });
  assert.equal(comCorrente.hasCurrent, true);
  const c = sampleCoastField(comCorrente, -5, 0).current;
  perto(c.vx, 0.25, 0.03, 'vx assado');
  perto(c.vz, 1.0, 0.03, 'vz assado');
  // Fora dos bounds: corrente zero, nunca extrapolada.
  assert.equal(sampleCoastField(comCorrente, -5000, 0).current.speed, 0);
});

test('onda nova: foam degenerado/maxRes fracionário reprovam; sampler que lança não derruba', () => {
  assert.equal(validateCoastField(
    { ...CANDIDATE_COAST_FIELD, foamDepthM: 0.05 }).ok, false);
  assert.equal(validateCoastField(
    { ...CANDIDATE_COAST_FIELD, maxRes: 16.5 }).ok, false);
  const semDado = createCoastField(segmentos, {
    depthAt: () => { throw new Error('sampler quebrado'); },
    correnteAt: () => { throw new Error('corrente quebrada'); },
  });
  assert.equal(semDado.hasDepth, false);
  assert.equal(semDado.hasCurrent, false);
  assert.equal(semDado.data.length, semDado.width * semDado.height * 4);
});

test('segmento absurdo não envenena bounds nem desliga a margem válida', () => {
  // Regressão: createCoastField só exigia finito — segmento 1e308
  // esticava os bounds (texel ~2e305 m), a amostra a 2 m da margem
  // válida lia shoreDist/depth nos tetos e hasDepth virava false
  // mesmo com fundo medido (soft edge/espuma/caústica desligados).
  const comAbsurdo = createCoastField(
    [...segmentos, { ax: 1e308, az: 0, bx: 1e308, bz: 10 },
      { ax: -1e308, az: 0, bx: 0, bz: 0 }],
    { depthAt: () => 0.2 });
  assert.equal(comAbsurdo.segmentCount, 1);
  assert.deepEqual(comAbsurdo.bounds, campo.bounds);
  assert.equal(comAbsurdo.hasDepth, true);
  assert.equal(comAbsurdo.depthCoverage, 1);
  const margem = sampleCoastField(comAbsurdo, -2, 0);
  perto(margem.shoreDistM, 2, 1.6, 'shoreDist a 2 m com absurdo no dado');
  assert.ok(margem.depthM < 1, `depthM=${margem.depthM}`);
  // Só absurdo = sem segmento válido: null declarado, sem campo
  // degenerado (bounds ±1e308, texel Infinity) p/ os uniformes.
  assert.equal(createCoastField(
    [{ ax: 1e308, az: 0, bx: -1e308, bz: 0 }], { depthAt }), null);
  // Lista malformada não lança: sem segmento, como null.
  assert.equal(createCoastField('abc'), null);
  assert.equal(createCoastField({ ax: 0 }), null);
  // Teto exato (50 km, mesma régua da coastline) segue válido.
  const noTeto = createCoastField(
    [{ ax: 50000, az: -100, bx: 50000, bz: 100 }], { depthAt: () => 0.2 });
  assert.equal(noTeto.segmentCount, 1);
  assert.equal(noTeto.segmentosTruncados, false);
  // Regressão: sem teto de contagem, lista esparsa com length de
  // 50 milhões travava o boot ~13 s fotografando buraco no .map
  // (elo restante do teto de segmentos de water.js). A leitura
  // para no teto, o são dentro dele segue exato e o truncamento
  // é declarado; contagem manual acima do teto vale 0 no válido.
  const esparsa = new Array(50_000_000);
  esparsa[0] = segmentos[0];
  const comEsparsa = createCoastField(esparsa, { depthAt: () => 0.2 });
  assert.equal(comEsparsa.segmentCount, 1);
  assert.equal(comEsparsa.segmentosTruncados, true);
  assert.deepEqual(comEsparsa.bounds, campo.bounds);
  assert.equal(campoCostaValido(comEsparsa).segmentosTruncados, true);
  assert.equal(campoCostaValido(
    { ...campo, segmentCount: 50_000_000 }).segmentCount, 0);
});


test('opcoes null e campo malformado nao lancam', () => {
  assert.equal(createCoastField(segmentos, null).segmentCount, 1);
  assert.equal(sampleCoastField({ bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
    width: 4, height: 4, data: new Uint8Array(4), capDistM: 60, capDepthM: 16 }, 0, 0), null);
  assert.equal(sampleCoastField({ width: 4, height: 4, data: new Uint8Array(64),
    capDistM: 60, capDepthM: 16 }, 0, 0), null);
  // Caps fora da faixa do validateCoastField: campo manual com
  // capCorrente NaN/'false'/negativo/absurdo devolvia corrente
  // NaN/invertida/1e307 m/s; capDist/capDepth absurdos idem.
  for (const capCorrenteMS of [NaN, 'false', -2.5, 0, 1e308]) {
    assert.equal(sampleCoastField({ ...campo, capCorrenteMS }, -5, 0), null,
      `capCorrenteMS=${capCorrenteMS}`);
  }
  assert.equal(sampleCoastField({ ...campo, capDistM: 1e308 }, -5, 0), null);
  assert.equal(sampleCoastField({ ...campo, capDepthM: 1e308 }, -5, 0), null);
  // Dado fora de RGBA8 passava só no comprimento: array 9999 devolvia
  // shoreDist 2352 m/depth 784 m/corrente 273 m/s acima dos tetos,
  // esparso/string devolvia NaN. Bounds/resolução absurdos idem.
  for (const data of [
    new Array(campo.data.length).fill(9999),
    new Array(campo.data.length),
    new Float32Array(campo.data.length).fill(2),
    'x'.repeat(campo.data.length),
  ]) {
    assert.equal(sampleCoastField({ ...campo, data }, -5, 0), null);
  }
  assert.equal(sampleCoastField({ ...campo,
    bounds: { minX: -1e308, maxX: 1e308, minZ: -1e308, maxZ: 1e308 } }, 0, 0), null);
  // Span minúsculo: o inverso dos bounds vira Infinity no float32
  // dos uniformes dos shaders consumidores.
  assert.equal(sampleCoastField({ ...campo,
    bounds: { minX: 0, maxX: Number.MIN_VALUE, minZ: 0, maxZ: 10 } }, 0, 0), null);
  assert.equal(sampleCoastField({ ...campo, width: 1025 }, -5, 0), null);
  // A textura segue a mesma régua: campo quebrado não vira DataTexture
  // declarada, THREE malformado não lança.
  class FakeTexture { constructor(data, w, h, format) { Object.assign(this, { data, w, h, format, userData: {} }); } }
  const THREE = { DataTexture: FakeTexture, RGBAFormat: 'RGBA', LinearFilter: 'linear',
    ClampToEdgeWrapping: 'clamp', NoColorSpace: 'none' };
  assert.equal(criarTexturaCampoCosta(THREE,
    { ...campo, data: new Array(campo.data.length).fill(9999) }), null);
  assert.equal(criarTexturaCampoCosta(null, campo), null);
  assert.ok(criarTexturaCampoCosta(THREE, campo));
  // Campo sao (e capCorrente ausente, config antiga) segue amostrando.
  const { capCorrenteMS: _semCap, ...semCapCorrente } = campo;
  assert.ok(Number.isFinite(sampleCoastField(semCapCorrente, -5, 0).current.speed));
  assert.ok(sampleCoastField(campo, -5, 0).depthM > 0);
});

test('padding zero + margem reta/ponto gera campo amostrável, nao degenerado', () => {
  // Regressão: paddingM=0 é válido no gate, mas margem horizontal
  // gerava bounds minZ=maxZ (texel 0) e o campo nascia rejeitado
  // pelo campoCostaValido — amostra/textura null com fundo medido.
  const semPadding = { ...CANDIDATE_COAST_FIELD, paddingM: 0 };
  assert.ok(validateCoastField(semPadding).ok);
  for (const segs of [
    [{ ax: 0, az: 0, bx: 10, bz: 0 }], // horizontal: span Z zero
    [{ ax: 0, az: 0, bx: 0, bz: 10 }], // vertical: span X zero
    [{ ax: 0, az: 0, bx: 0, bz: 0 }], // ponto: os dois spans zero
    [{ ax: 0, az: 0, bx: 1e-9, bz: 0 }], // span minúsculo
  ]) {
    const f = createCoastField(segs, { config: semPadding, depthAt: () => 1 });
    assert.ok(f.bounds.maxX > f.bounds.minX && f.bounds.maxZ > f.bounds.minZ,
      `bounds=${JSON.stringify(f.bounds)}`);
    assert.ok(f.texelM.x > 0 && f.texelM.z > 0);
    const amostra = sampleCoastField(f, 0, 0);
    assert.ok(amostra && Number.isFinite(amostra.shoreDistM)
      && Number.isFinite(amostra.depthM), `amostra=${JSON.stringify(amostra)}`);
  }
  // Campo normal (padding candidato) segue com os bounds de sempre.
  assert.deepEqual(campo.bounds, { minX: -44, minZ: -144, maxX: 44, maxZ: 144 });
});

test('getter hostil/mutante na config nao derruba nem troca o validado', () => {
  // Regressão: config relida crua entre validar e usar — hostil
  // lançava boom em validador/óptica/GLSL/criador; mutante validava
  // alphaRaso 0,38 e publicava alpha 1e308, e softEdgeM mutante
  // gerava literal GLSL inválido (1e+308.0). Fotografia única:
  // o validado é o usado, ilegível cai no candidato/reprova nomeado.
  const hostil = { ...CANDIDATE_COAST_FIELD,
    get capDistM() { throw new Error('boom'); } };
  assert.equal(validateCoastField(hostil).ok, false);
  assert.ok(validateCoastField(hostil).errors.some((e) => e.includes('capDistM')));
  perto(opticaProfundidade(0, hostil).alpha,
    CANDIDATE_COAST_FIELD.alphaRaso, 1e-9, 'hostil cai no candidato');
  assert.ok(campoCostaGLSL(hostil).includes('smoothstep(0.0, 0.15, depthM)'));
  let leituras = 0;
  const mutante = { ...CANDIDATE_COAST_FIELD,
    get alphaRaso() { leituras++; return leituras === 1 ? 0.38 : 1e308; } };
  perto(opticaProfundidade(0, mutante).alpha, 0.38, 1e-9,
    'mutante publica o validado');
  assert.equal(leituras, 1, 'alphaRaso lido uma vez');
  let leiturasSoft = 0;
  const mutanteSoft = { ...CANDIDATE_COAST_FIELD,
    get softEdgeM() { leiturasSoft++; return leiturasSoft === 1 ? 0.15 : 1e308; } };
  const glsl = campoCostaGLSL(mutanteSoft);
  assert.ok(glsl.includes('smoothstep(0.0, 0.15, depthM)'), glsl);
  assert.ok(!glsl.includes('1e+308'), glsl);
  assert.equal(leiturasSoft, 1, 'softEdgeM lido uma vez');
  // Extinção com índice hostil reprova nomeada, sem lançar.
  const extincao = [0.55, 0.28, 0.16];
  Object.defineProperty(extincao, '2', { get() { throw new Error('boom'); } });
  const extincaoHostil = { ...CANDIDATE_COAST_FIELD, extincao };
  assert.ok(opticaProfundidade(1, extincaoHostil).transmitancia.every(Number.isFinite));
  // Criador: opções/segmento hostis degradam, são ao lado segue.
  const comHostil = createCoastField(
    [{ get ax() { throw new Error('boom'); }, az: 0, bx: 0, bz: 10 },
      ...segmentos],
    { get depthAt() { throw new Error('boom'); },
      correnteAt: () => ({ get vx() { throw new Error('boom'); }, vz: 1 }) });
  assert.equal(comHostil.segmentCount, 1);
  assert.equal(comHostil.hasDepth, false);
  assert.equal(comHostil.hasCurrent, false);
  // Caminho válido inalterado.
  assert.ok(validateCoastField(CANDIDATE_COAST_FIELD).ok);
  assert.deepEqual(campo.bounds, { minX: -44, minZ: -144, maxX: 44, maxZ: 144 });
});

console.log(`\n${passed} testes do campo da costa OK`);
