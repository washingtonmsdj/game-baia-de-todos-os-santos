// Teste puro (Node, sem three): núcleo + adaptador com fakes.
import assert from 'node:assert/strict';
import {
  CANDIDATE_WATER_REFLECTION, distortReflectionUv, fresnelSchlick,
  qualityPreset, reflectionMipBias, reflectionWeights, sampleAnalyticReflection,
  shouldRenderReflection, skyReflectionColor, stepAdaptiveReflection,
  stepReflectionTimeGate,
  sunGlitter, validateWaterReflection,
} from '../src/reflexo-core.mjs';
import {
  applyPlanarReflection, createPlanarReflection, markExcludedFromReflection,
} from '../src/reflexo-three.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };

test('candidato valida; dado inválido reprova', () => {
  assert.equal(validateWaterReflection(CANDIDATE_WATER_REFLECTION).ok, true);
  assert.equal(CANDIDATE_WATER_REFLECTION.approved, false);
  assert.equal(validateWaterReflection({ ...CANDIDATE_WATER_REFLECTION, f0: 0.9 }).ok, false);
  assert.equal(validateWaterReflection({ ...CANDIDATE_WATER_REFLECTION, fadeEndM: 10 }).ok, false);
  // Fade absurdo passava no gate e o planar nunca perdia p/ o céu
  // (peso cheio a 2 km); teto generoso de 5000 m, borda exata vale.
  assert.equal(validateWaterReflection(
    { ...CANDIDATE_WATER_REFLECTION, fadeEndM: 5000 }).ok, true);
  for (const fade of [{ fadeEndM: 5001 }, { fadeEndM: 1e308 },
    { fadeStartM: 1e307, fadeEndM: 1.1e307 }]) {
    assert.equal(validateWaterReflection(
      { ...CANDIDATE_WATER_REFLECTION, ...fade }).ok, false);
  }
  assert.equal(validateWaterReflection(null).ok, false);
  // Cor esparsa: every() pulava o buraco e o gate aprovava canal
  // undefined, zerando o céu em silêncio.
  assert.equal(validateWaterReflection(
    { ...CANDIDATE_WATER_REFLECTION, skyZenith: new Array(3) }).ok, false);
  assert.equal(validateWaterReflection(
    { ...CANDIDATE_WATER_REFLECTION, sunColor: [1, , 0.8] }).ok, false);
  // Freeze fundo: cores mutáveis invalidavam/mudavam a candidata.
  for (const chave of ['skyZenith', 'skyHorizon', 'sunColor']) {
    assert.ok(Object.isFrozen(CANDIDATE_WATER_REFLECTION[chave]), chave);
    assert.throws(() => { CANDIDATE_WATER_REFLECTION[chave][0] = 99; }, TypeError);
  }
  assert.deepEqual([...CANDIDATE_WATER_REFLECTION.sunColor], [1.0, 0.95, 0.81]);
});

test('Fresnel: rasante reflete muito, de cima quase nada', () => {
  assert.ok(fresnelSchlick(0.02) > 0.85);
  assert.ok(fresnelSchlick(1) < 0.03);
  assert.ok(fresnelSchlick(0.3) > fresnelSchlick(0.8));
  // f0 fora do domínio satura, não inverte a curva: gigante vira
  // espelho (1 nos dois ângulos), negativo vira f0=0.
  assert.equal(fresnelSchlick(0, 1e308), 1);
  assert.equal(fresnelSchlick(1, 1e308), 1);
  assert.equal(fresnelSchlick(0, -1), 1);
  assert.equal(fresnelSchlick(1, -1), 0);
  assert.equal(fresnelSchlick(0.5, 0.02), 0.050625);
  // Infinito é o limite da curva, não ausência: f0 infinito vira
  // espelho, cos infinito vale de cima e -infinito vale rasante.
  assert.equal(fresnelSchlick(0, Infinity), 1);
  assert.equal(fresnelSchlick(1, Infinity), 1);
  assert.equal(fresnelSchlick(Infinity, 0.02), 0.02);
  assert.equal(fresnelSchlick(-Infinity, 0.02), 1);
  assert.equal(fresnelSchlick(NaN, 0.02), 0);
});

test('pesos: planar só com qualidade, distância e fora d\'água', () => {
  const grazing = { normal: [0, 1, 0], viewDir: [0, 0.12, 0.99], distanceM: 40 };
  const medium = reflectionWeights({ ...grazing, quality: 'medium' });
  assert.ok(medium.planarWeight > 0.3, `planar=${medium.planarWeight}`);
  assert.equal(reflectionWeights({ ...grazing, quality: 'off' }).planarWeight, 0);
  assert.ok(reflectionWeights({ ...grazing, quality: 'off' }).skyWeight > 0);
  assert.equal(reflectionWeights({ ...grazing, underwaterBlend: 1 }).planarWeight, 0);
  const longe = reflectionWeights({ ...grazing, distanceM: 2000 });
  assert.equal(longe.planarWeight, 0);
  assert.ok(longe.skyWeight > 0); // longe cai p/ céu, não some
  const cima = reflectionWeights({ normal: [0, 1, 0], viewDir: [0, 1, 0], distanceM: 10 });
  assert.ok(cima.planarWeight < 0.03);
});

test('céu analítico: horizonte claro, zênite azul, noite apaga', () => {
  const horizon = skyReflectionColor([1, 0.02, 0]);
  const zenith = skyReflectionColor([0, 1, 0]);
  assert.ok(horizon[0] > zenith[0]);
  assert.ok(zenith[2] > zenith[0]);
  const night = skyReflectionColor([0, 1, 0], { sunElevationDeg: -20 });
  assert.ok(night[2] < zenith[2] * 0.4);
  assert.deepEqual(skyReflectionColor([0, 0, 0]), [0, 0, 0]);
});

test('glitter do sol concentra e rugosidade espalha', () => {
  const sun = [0.35, 0.84, 0.42];
  const aligned = sunGlitter({ normal: [0, 1, 0], viewDir: [-0.35, 0.84, -0.42], sunDirection: sun, roughness: 0.08 });
  const rough = sunGlitter({ normal: [0, 1, 0], viewDir: [-0.35, 0.84, -0.42], sunDirection: sun, roughness: 0.6 });
  const away = sunGlitter({ normal: [0, 1, 0], viewDir: [0, 1, 0], sunDirection: sun, roughness: 0.08 });
  assert.ok(aligned > rough, `${aligned} vs ${rough}`);
  assert.ok(aligned > away);
  // Rugosidade minúscula válida no gate (0,1] satura no pico, não
  // some: denominador com cancelamento zerava e o clamp virava 0.
  for (const roughness of [1e-8, 1e-100]) {
    assert.equal(sunGlitter({
      normal: [0, 1, 0], viewDir: [0, 1, 0], sunDirection: [0, 1, 0], roughness,
    }), 1, `pico roughness=${roughness}`);
  }
});

test('amostra analítica rasante > de cima; submerso zero', () => {
  const grazing = sampleAnalyticReflection({ viewDir: [0, 0.12, 0.99] });
  const top = sampleAnalyticReflection({ viewDir: [0, 1, 0] });
  assert.ok(grazing[2] > top[2] + 0.1, `${grazing} vs ${top}`);
  assert.deepEqual(sampleAnalyticReflection({ viewDir: [0, 0.12, 0.99], underwaterBlend: 1 }), [0, 0, 0]);
});

test('UV distorcida por slope: sinal, calma por distância, fora = null', () => {
  // slope (não N.xz): uv -= slope·d reproduz o sentido antigo.
  assert.deepEqual(distortReflectionUv([0.5, 0.5], [0.1, -0.1], 0.035).map((v) => +v.toFixed(4)), [0.4965, 0.5035]);
  // Longe acalma: a 80 m a distorção cai pela metade (1/(1+80/80)).
  assert.deepEqual(distortReflectionUv([0.5, 0.5], [0.1, -0.1], 0.035, 80).map((v) => +v.toFixed(5)), [0.49825, 0.50175]);
  assert.equal(distortReflectionUv([0.01, 0.5], [1, 0], 0.035), null);
  assert.equal(distortReflectionUv([Number.NaN, 0.5]), null);
});

test('céu gradiente 3 cores: quente no horizonte, zênite no topo', () => {
  const cores = { zenite: [0.1, 0.3, 0.8], horizonte: [0.7, 0.85, 0.9], quente: [0.95, 0.6, 0.3] };
  const baixo = skyReflectionColor([1, -0.05, 0], { cores, sunDirection: [0, 1, 0] });
  assert.ok(baixo[0] > baixo[2], `quente manda embaixo: ${baixo}`);
  const topo = skyReflectionColor([0, 1, 0], { cores, sunDirection: [0, 1, 0] });
  assert.ok(topo[2] > topo[0] && topo[2] > 0.6, `zênite manda em cima: ${topo}`);
  const meio = skyReflectionColor([0.98, 0.2, 0], { cores, sunDirection: [0, 1, 0] });
  assert.ok(meio[2] > baixo[2] && meio[2] < topo[2] + 0.2, `transição: ${meio}`);
});

test('bias de mip: cresce com distância/rugosidade, teto e inválido', () => {
  assert.equal(reflectionMipBias({ distanciaM: 0, rugosidade: 0 }), 0);
  assert.ok(reflectionMipBias({ distanciaM: 100 }) > reflectionMipBias({ distanciaM: 10 }));
  assert.ok(reflectionMipBias({ distanciaM: 10, rugosidade: 0.5 }) > reflectionMipBias({ distanciaM: 10 }));
  assert.equal(reflectionMipBias({ distanciaM: 100000, rugosidade: 1 }), 5);
  assert.equal(reflectionMipBias({ distanciaM: Number.NaN }), 0);
});

test('qualidade controla resolução/ritmo; off não renderiza', () => {
  assert.equal(qualityPreset('medium').resolution, 384); // r10: 384@15Hz
  assert.equal(qualityPreset('x'), null);
  assert.equal(shouldRenderReflection({ frame: 0, quality: 'medium', cameraY: 5 }), true);
  assert.equal(shouldRenderReflection({ frame: 1, quality: 'medium', cameraY: 5 }), false);
  assert.equal(shouldRenderReflection({ frame: 0, quality: 'off', cameraY: 5 }), false);
  assert.equal(shouldRenderReflection({ frame: 0, quality: 'high', cameraY: 0.3 }), false);
  assert.equal(shouldRenderReflection({ frame: 0, quality: 'high', cameraY: 5, underwaterBlend: 0.5 }), false);
  // Blend infinito satura no submerso total: não liga o passe
  // planar caro debaixo d'água; -infinito segue superfície.
  assert.equal(shouldRenderReflection({ frame: 0, quality: 'high', cameraY: 5, underwaterBlend: Infinity }), false);
  assert.equal(shouldRenderReflection({ frame: 0, quality: 'high', cameraY: 5, underwaterBlend: -Infinity }), true);
});

// --- fakes do Three ---
const vec = (x = 0, y = 0, z = 0) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
function fakeCamera() {
  return {
    position: vec(10, 8, 20), up: vec(0, 1, 0), fov: 55, aspect: 1.6, near: 0.1, far: 3000,
    matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 8, 20, 1] },
    matrixWorldInverse: {
      elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -10, -8, -20, 1],
      copy() { return this; }, invert() { return this; },
    },
    projectionMatrix: { elements: [1.2, 0, 0, 0, 0, 1.9, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0] },
    getWorldDirection(v) { return v.set(0, -0.3, -0.95); },
    lookAt(x, y, z) { this.lookedAt = [x, y, z]; },
    updateProjectionMatrix() { this.projectionMatrix.elements = [1.2, 0, 0, 0, 0, 1.9, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0]; },
    updateMatrixWorld() {},
    clone() { return fakeCamera(); },
  };
}
const fakeTHREE = {
  LinearMipmapLinearFilter: 'LinearMipmapLinear', LinearFilter: 'Linear',
  WebGLRenderTarget: class { constructor(w, h, opts) { this.width = w; this.height = h; this.opts = opts; this.texture = { w, h, opts }; fakeTHREE.ultimoAlvo = this; } dispose() { this.disposed = true; } },
  Matrix4: class { set(...a) { this.elements = a; return this; } },
};
const waterMaterial = () => ({
  isShaderMaterial: true, uniforms: { uTime: { value: 0 } }, userData: {},
  fragmentShader: `uniform vec3 uSunColor;
void main() {
  vec3 reflected = ceuGradiente;
}`,
});

test('patch do shader: injeta, é idempotente, recusa sem âncora', () => {
  const material = waterMaterial();
  const uniforms = { uReflectionMap: { value: {} } };
  assert.equal(applyPlanarReflection(material, uniforms), true);
  assert.ok(material.fragmentShader.includes('uReflectionMatrix * vec4(vWorldPos, 1.0)'));
  assert.ok(material.fragmentShader.includes('slopeDetalhe * uReflectionDistortion'), 'distorção por slope');
  assert.ok(!material.fragmentShader.includes('N.xz * uReflectionDistortion'), 'sem distorção por normal');
  assert.ok(material.fragmentShader.includes('clamp(reflUv, 0.001, 0.999), reflBias'), 'amostra com bias de mip');
  assert.equal(material.uniforms.uReflectionMap, uniforms.uReflectionMap);
  const once = material.fragmentShader;
  assert.equal(applyPlanarReflection(material, uniforms), true);
  assert.equal(material.fragmentShader, once);
  const foreign = { ...waterMaterial(), fragmentShader: 'void main(){}' };
  assert.equal(applyPlanarReflection(foreign, uniforms), false);
  assert.equal(foreign.fragmentShader, 'void main(){}');
  // userData não-gravável: recusa desfaz o patch — reaplicar não
  // duplica declaração de uniforme (GLSL que não compila).
  const semRegistro = waterMaterial();
  Object.defineProperty(semRegistro, 'userData', {
    value: Object.freeze({ outro: 1 }), writable: false,
  });
  const original = semRegistro.fragmentShader;
  assert.equal(applyPlanarReflection(semRegistro, uniforms), false);
  assert.equal(semRegistro.fragmentShader, original, 'patch desfeito sem registro');
  assert.equal(applyPlanarReflection(semRegistro, uniforms), false);
  assert.equal(semRegistro.fragmentShader, original, 'reaplicação não duplica');
  // Chave hostil no userData não apaga as flags sãs ao lado.
  const comHostil = waterMaterial();
  comHostil.userData = { outroSistema: true };
  Object.defineProperty(comHostil.userData, 'hostil', {
    enumerable: true, get() { throw new Error('boom'); },
  });
  assert.equal(applyPlanarReflection(comHostil, uniforms), true);
  assert.equal(comHostil.userData.boasReflection, true);
  assert.equal(comHostil.userData.outroSistema, true, 'flag vizinha preservada');
});

test('passe planar: espelha câmera, esconde água, restaura alvo', () => {
  const calls = [];
  let currentTarget = 'canvas';
  const renderer = {
    getRenderTarget: () => currentTarget,
    setRenderTarget(t) { currentTarget = t; calls.push(['target', t === 'canvas' ? 'canvas' : 'rt']); },
    render(scene, cam) { calls.push(['render', cam.position.y, waterMesh.visible]); },
  };
  const waterMesh = { visible: true, material: waterMaterial() };
  const foam = { visible: true };
  const controller = createPlanarReflection({
    THREE: fakeTHREE, renderer, scene: {}, camera: fakeCamera(),
    waterMesh, hideObjects: [foam], waterLevel: 0.35, quality: 'medium',
  });
  assert.equal(controller.enabled, true);
  assert.equal(fakeTHREE.ultimoAlvo.opts.generateMipmaps, true, 'alvo com mips');
  assert.equal(fakeTHREE.ultimoAlvo.opts.minFilter, 'LinearMipmapLinear');
  assert.equal(controller.snapshot.mips, true);
  assert.equal(controller.setResolution(256), true);
  assert.equal(fakeTHREE.ultimoAlvo.opts.generateMipmaps, true, 'setResolution mantém mips');
  assert.equal(controller.setResolution(384), true);
  assert.equal(controller.snapshot.resolution, 384);
  assert.equal(controller.update(1), false); // medium: frame ímpar pula
  assert.equal(controller.update(2), true);
  const render = calls.find((c) => c[0] === 'render');
  assert.ok(Math.abs(render[1] - (2 * 0.35 - 8)) < 1e-9, `y espelhado=${render[1]}`);
  assert.equal(render[2], false); // água escondida no passe
  assert.equal(waterMesh.visible, true);
  assert.equal(foam.visible, true);
  assert.equal(currentTarget, 'canvas');
  assert.equal(controller.snapshot.renders, 1);
  assert.ok(controller.snapshot.strength > 0);
  controller.dispose();
  assert.equal(controller.snapshot.strength, 0);
  assert.equal(controller.update(4), false);
  // Dispose terminal: update tardio não religa a força sobre o
  // alvo descartado (strength voltava a 0,85 com enabled=false).
  assert.equal(controller.snapshot.strength, 0);
  assert.equal(waterMesh.material.uniforms.uReflectionStrength.value, 0);
});

test('passe que lança não derruba o frame nem amostra textura velha', () => {
  // Render que lança (contexto perdido) escapava do update a cada
  // gate devido — derrubando o frame do runtime — e a força seguia
  // cheia sobre a textura do passe anterior, sem skipped contado.
  let chamadas = 0;
  let currentTarget = 'canvas';
  const waterMesh = { visible: true, material: waterMaterial() };
  const foam = { visible: true };
  const controller = createPlanarReflection({
    THREE: fakeTHREE,
    renderer: {
      getRenderTarget: () => currentTarget,
      setRenderTarget(t) { currentTarget = t; },
      render() {
        chamadas++;
        if (chamadas === 2) throw new Error('contexto-perdido');
      },
    },
    scene: {}, camera: fakeCamera(), waterMesh, hideObjects: [foam],
    waterLevel: 0.35, quality: 'high',
  });
  assert.equal(controller.update(0), true);
  assert.ok(controller.snapshot.strength > 0);
  assert.equal(controller.update(1), false, 'falha declarada, sem lançar');
  assert.equal(controller.snapshot.strength, 0, 'sem força sobre textura velha');
  assert.equal(controller.snapshot.renders, 1);
  assert.equal(controller.snapshot.skipped, 1);
  assert.equal(waterMesh.visible, true, 'visibilidade restaurada');
  assert.equal(foam.visible, true);
  assert.equal(currentTarget, 'canvas', 'alvo restaurado');
  // Recuperação: o próximo passe devido renderiza e religa.
  assert.equal(controller.update(2), true);
  assert.ok(controller.snapshot.strength > 0);
  assert.equal(controller.snapshot.renders, 2);
});

test('auto-exclusão enxerga material de detalhe em multi-material', () => {
  // Mesh genérico com janela só num grupo do array entrava no
  // passe planar (`material?.name` é undefined em array), enquanto
  // o mesmo par com material único era excluído.
  const waterMesh = { visible: true, material: waterMaterial() };
  const unico = { name: 'predio', visible: true, material: { name: 'janela-vidro' } };
  const multi = {
    name: 'predio', visible: true,
    material: [{ name: 'reboco' }, { name: 'janela-vidro' }],
  };
  const fachada = {
    name: 'predio', visible: true,
    material: [{ name: 'reboco' }, { name: 'concreto' }],
  };
  const objetos = [waterMesh, unico, multi, fachada];
  let durante = null;
  const controller = createPlanarReflection({
    THREE: fakeTHREE,
    renderer: {
      getRenderTarget: () => null, setRenderTarget() {},
      render() { durante = objetos.map((o) => o.visible); },
    },
    scene: { traverse: (fn) => objetos.forEach(fn) },
    camera: fakeCamera(), waterMesh, waterLevel: 0.35, quality: 'high',
  });
  assert.equal(controller.update(0), true);
  assert.deepEqual(durante, [false, false, false, true]);
  assert.equal(controller.snapshot.excludedObjects, 2);
  assert.deepEqual(objetos.map((o) => o.visible), [true, true, true, true]);
});

test('controlador recriado no mesmo material assume os uniformes', () => {
  // Sonda: dispose + novo controlador no mesmo material renderizava
  // e declarava força 0,85 no snapshot, mas o shader lia os
  // uniformes do descartado (força 0, textura de alvo disposed) —
  // reflexo morto pagando o passe planar. Reaplicar assume a posse;
  // o controlador anterior vira desligado declarado, sem render.
  const renderer = {
    getRenderTarget: () => null, setRenderTarget() {}, render() {},
  };
  const waterMesh = { visible: true, material: waterMaterial() };
  const criar = () => createPlanarReflection({
    THREE: fakeTHREE, renderer, scene: {}, camera: fakeCamera(),
    waterMesh, waterLevel: 0.35, quality: 'high',
  });
  const c1 = criar();
  assert.equal(c1.update(0), true);
  assert.ok(waterMesh.material.uniforms.uReflectionStrength.value > 0);
  c1.dispose();
  assert.equal(waterMesh.material.uniforms.uReflectionStrength.value, 0);
  const c2 = criar();
  assert.equal(c2.enabled, true);
  assert.equal(c2.update(0), true);
  assert.equal(waterMesh.material.uniforms.uReflectionMap, c2.uniforms.uReflectionMap);
  assert.ok(waterMesh.material.uniforms.uReflectionStrength.value > 0,
    'shader lê a força do controlador novo');
  // Terceiro controlador assume; o segundo não renderiza mais nem
  // declara enabled, e o dispose dele não apaga a força do dono.
  const c3 = criar();
  assert.equal(c3.update(0), true);
  assert.equal(c2.update(0), false);
  assert.equal(c2.snapshot.renders, 1);
  assert.equal(c2.enabled, false);
  assert.equal(c2.snapshot.enabled, false);
  const forcaDono = waterMesh.material.uniforms.uReflectionStrength.value;
  assert.ok(forcaDono > 0);
  c2.dispose();
  assert.equal(waterMesh.material.uniforms.uReflectionStrength.value, forcaDono);
  assert.equal(waterMesh.material.uniforms.uReflectionMap, c3.uniforms.uReflectionMap);
});

test('sem renderer/qualidade off: desligado declarado, sem fingir', () => {
  const off = createPlanarReflection({ quality: 'off' });
  assert.equal(off.enabled, false);
  assert.equal(off.update(0), false);
  assert.equal(off.snapshot.enabled, false);
  const noRenderer = createPlanarReflection({
    THREE: fakeTHREE, scene: {}, camera: fakeCamera(),
    waterMesh: { visible: true, material: waterMaterial() }, quality: 'high',
  });
  assert.equal(noRenderer.enabled, false);
});

test('onda nova: preset herdado do Object e NaN não viram peso/cor', () => {
  assert.equal(qualityPreset('constructor'), null);
  assert.equal(qualityPreset('__proto__'), null);
  // Só texto do vocabulário (régua espuma/cáusticas): toString
  // hostil lançava e objeto coagido escolhia o high mais caro.
  assert.equal(qualityPreset({ toString() { throw new Error('hostil'); } }), null);
  assert.equal(qualityPreset({ toString: () => 'high' }), null);
  assert.equal(qualityPreset(10n), null);
  assert.equal(qualityPreset(Symbol('high')), null);
  assert.equal(qualityPreset('high').resolution, 1024);
  assert.deepEqual(
    reflectionWeights({ quality: { toString() { throw new Error('hostil'); } } }),
    { fresnel: 0, planarWeight: 0, skyWeight: 0, distortion: 0 });
  // Snapshot não ecoa qualidade crua: BigInt quebrava o JSON do
  // diagnóstico e texto gigante inchava; inválida declara truncada.
  const qBig = createPlanarReflection({ quality: 10n });
  assert.equal(qBig.enabled, false);
  assert.equal(qBig.snapshot.quality, null);
  assert.ok(JSON.stringify(qBig.snapshot));
  const qGigante = createPlanarReflection({ quality: 'x'.repeat(100000) });
  assert.equal(qGigante.snapshot.quality.length, 160);
  const pesos = reflectionWeights({ underwaterBlend: Number.NaN });
  assert.deepEqual([pesos.planarWeight, pesos.skyWeight], [0, 0]);
  assert.ok(skyReflectionColor([0, 1, 0],
    { sunElevationDeg: Number.NaN }).every(Number.isFinite));
  assert.deepEqual(sampleAnalyticReflection({ config: null }), [0, 0, 0]);
});

test('adaptativo do reflexo: estado/cfg corrompidos nao travam nem quebram', () => {
  const fora = stepAdaptiveReflection({ nivel: 99, streakBaixo: 5 }, 10);
  assert.equal(fora.nivel.nome, 'base'); // clamp p/ alto, desce 1
  assert.equal(fora.state.nivel, 1);
  const nan = stepAdaptiveReflection({ nivel: 1, cooldown: NaN, streakBaixo: NaN }, 10);
  assert.equal(nan.state.streakBaixo, 1); // NaN saneado, volta a contar
  assert.equal(nan.state.cooldown, 0);
  const semCfg = stepAdaptiveReflection(null, 10, null); // nao lanca
  assert.equal(semCfg.nivel.nome, 'base');
  const invertido = stepAdaptiveReflection({ nivel: 1, streakAlto: 9 }, 10,
    { desceAbaixoFps: 29, sobeAcimaFps: 24 }); // limiares voltam ao padrao
  assert.equal(invertido.state.streakBaixo, 1);
  // Absurdo finito também trava: cooldown 1e308 nunca expira
  // (1e308-1 === 1e308), cfg com avaliações/limiar 1e308 nunca
  // desce/sobe e FPS 1e308 subia sem medição. Tetos de sanidade
  // saneiam p/ o padrão/cap e a adaptação volta a andar.
  let travado = { nivel: 1, cooldown: 1e308, trocas: 1e308 };
  for (let i = 0; i < 5; i++) travado = stepAdaptiveReflection(travado, 10).state;
  assert.ok(travado.cooldown < 10000 && travado.trocas <= 10000);
  let cfgAbsurda = { nivel: 2 };
  for (let i = 0; i < 2; i++) {
    cfgAbsurda = stepAdaptiveReflection(cfgAbsurda, 5,
      { avaliacoesPDescer: 1e308, cooldownAvaliacoes: 1e308 }).state;
  }
  assert.equal(cfgAbsurda.nivel, 1); // padrão 2 avaliações desce
  let limiarAbsurdo = { nivel: 0 };
  for (let i = 0; i < 3; i++) {
    limiarAbsurdo = stepAdaptiveReflection(limiarAbsurdo, 60,
      { sobeAcimaFps: 1e308 }).state;
  }
  assert.equal(limiarAbsurdo.nivel, 1); // limiar volta ao padrão 29
  let fpsAbsurdo = { nivel: 1 };
  for (let i = 0; i < 3; i++) fpsAbsurdo = stepAdaptiveReflection(fpsAbsurdo, 1e308).state;
  assert.equal(fpsAbsurdo.nivel, 1); // amostra inválida não sobe
  assert.equal(fpsAbsurdo.streakAlto, 0);
});

test('gate temporal: Hz inválido não rende due nem NaN; overflow sem rajada', () => {
  // Hz Infinity/'15'/acima do teto do adaptador (60): intervalo 0
  // rendia due a cada substep com acumulador NaN.
  for (const updateHz of [Infinity, '15', 1e308, 61, 0, -5, NaN]) {
    const gate = stepReflectionTimeGate(0, 1 / 60, { planar: true, updateHz });
    assert.deepEqual(gate, { accS: 0, due: false, intervalS: Infinity }, `hz=${updateHz}`);
  }
  // planar coagido truthy ('false'/1) não liga o passe: só o
  // boolean true do preset real rende due.
  for (const planar of ['false', 'true', 1, {}, []]) {
    assert.deepEqual(stepReflectionTimeGate(0, 1, { planar, updateHz: 15 }),
      { accS: 0, due: false, intervalS: Infinity }, `planar=${String(planar)}`);
  }
  // Válido segue: 15 Hz acumula 4 substeps de 1/60 p/ 1 due só.
  let acc = 0; let dues = 0;
  for (let i = 0; i < 8; i++) {
    const gate = stepReflectionTimeGate(acc, 1 / 60, { planar: true, updateHz: 15 });
    acc = gate.accS; if (gate.due) dues++;
    assert.ok(Number.isFinite(acc) && acc >= 0 && acc < gate.intervalS);
  }
  assert.equal(dues, 2);
  // acc+dt estourando p/ Infinity: 1 due, resto 0 (não NaN).
  const overflow = stepReflectionTimeGate(1e308, 1e308, 'medium');
  assert.equal(overflow.due, true);
  assert.equal(overflow.accS, 0);
});

test('direção diagonal extrema normaliza sem colapsar p/ zero', () => {
  // hypot cru de [1.5e308,1.5e308,0] = Infinity: a direção virava
  // [0,0,0], Fresnel 1 e planar no teto p/ normal a 45°.
  const extrema = [1.5e308, 1.5e308, 0];
  const unitaria = [Math.SQRT1_2, Math.SQRT1_2, 0];
  const pesosExtremos = reflectionWeights({ normal: extrema, viewDir: [0, 1, 0] });
  const pesosUnitarios = reflectionWeights({ normal: unitaria, viewDir: [0, 1, 0] });
  assert.ok(Math.abs(pesosExtremos.fresnel - pesosUnitarios.fresnel) < 1e-12);
  assert.ok(Math.abs(pesosExtremos.planarWeight - pesosUnitarios.planarWeight) < 1e-12);
  assert.deepEqual(
    skyReflectionColor(extrema, { sunDirection: [0, 1, 0], sunElevationDeg: 57 }),
    skyReflectionColor(unitaria, { sunDirection: [0, 1, 0], sunElevationDeg: 57 }));
  assert.ok(sunGlitter({ normal: extrema, viewDir: [0, 1, 0], sunDirection: [0, 1, 0] }) > 0);
  // Zero segue sem direção declarada.
  assert.deepEqual(reflectionWeights({ normal: [0, 0, 0], viewDir: [0, 1, 0] }),
    { fresnel: 0, planarWeight: 0, skyWeight: 0, distortion: 0 });
});


test('opcoes null caem no padrao declarado, sem lancar', () => {
  assert.equal(reflectionMipBias(null), 0);
  assert.deepEqual(skyReflectionColor([0, 1, 0], null), skyReflectionColor([0, 1, 0], {}));
  assert.equal(sunGlitter(null), 0);
  assert.deepEqual(reflectionWeights(null), reflectionWeights({}));
  assert.equal(shouldRenderReflection(null), shouldRenderReflection({}));
  assert.deepEqual(sampleAnalyticReflection(null), sampleAnalyticReflection({}));
  assert.equal(createPlanarReflection(null).enabled, false);
});

test('getter hostil/mutante na entrada vale o padrão do campo, sem lançar', () => {
  const hostil = (k) => ({ get [k]() { throw new Error('boom'); } });
  // Ilegível = padrão declarado; campo são ao lado segue valendo.
  assert.equal(reflectionMipBias(hostil('distanciaM')), 0);
  assert.ok(reflectionMipBias({ get distanciaM() { throw new Error('boom'); }, rugosidade: 1 }) > 0);
  assert.equal(sunGlitter({ normal: [0, 1, 0], get viewDir() { throw new Error('boom'); } }), 0);
  assert.equal(shouldRenderReflection(hostil('frame')), shouldRenderReflection({}));
  assert.deepEqual(reflectionWeights(hostil('normal')), reflectionWeights({}));
  assert.deepEqual(skyReflectionColor([0, 1, 0], hostil('config')),
    skyReflectionColor([0, 1, 0], {}));
  assert.deepEqual(sampleAnalyticReflection(hostil('normal')), sampleAnalyticReflection({}));
  assert.equal(validateWaterReflection(hostil('schema')).ok, false);
  // Mutante lido 1×: valida e usa a mesma fotografia.
  let leituras = 0;
  const mutante = { get distanciaM() { leituras++; return leituras === 1 ? 100 : 0; } };
  assert.equal(reflectionMipBias(mutante), reflectionMipBias({ distanciaM: 100 }));
  assert.equal(leituras, 1);
  // Config mutante: validar e usar leem a mesma fotografia —
  // distortion/strength trocados na 2ª leitura não publicam fora
  // do domínio que o gate aprovou (distortion 1e308 nos pesos).
  const cfgMutante = () => {
    let leiturasCfg = 0;
    const cfg = { ...CANDIDATE_WATER_REFLECTION };
    Object.defineProperties(cfg, {
      distortion: { get() { leiturasCfg++; return leiturasCfg === 1 ? 0.035 : 1e308; } },
      strength: { get() { return leiturasCfg <= 1 ? 0.85 : -5; } },
    });
    return cfg;
  };
  assert.deepEqual(
    reflectionWeights({ config: cfgMutante(), quality: 'medium', distanceM: 10 }),
    reflectionWeights({ quality: 'medium', distanceM: 10 }));
  assert.deepEqual(
    sampleAnalyticReflection({ config: cfgMutante(), viewDir: [0, 0.12, 0.99] }),
    sampleAnalyticReflection({ viewDir: [0, 0.12, 0.99] }));
  // Índice hostil no vec3 não lança.
  const vecHostil = [0, 1, 0];
  Object.defineProperty(vecHostil, '1', { get() { throw new Error('boom'); } });
  assert.equal(sunGlitter({ normal: vecHostil, viewDir: [0, 1, 0] }), 0);
  assert.deepEqual(skyReflectionColor(vecHostil, {}), [0, 0, 0]);
});

test('adaptador: fronteira hostil/mutante degrada, são ao lado segue', () => {
  const hostil = (obj, k) => Object.defineProperty(obj, k, {
    get() { throw new Error('boom'); },
  });
  const criar = (extra = {}) => {
    const waterMesh = { visible: true, material: waterMaterial() };
    const entrada = {
      THREE: fakeTHREE,
      renderer: { getRenderTarget: () => null, setRenderTarget() {}, render() {} },
      scene: {}, camera: fakeCamera(), waterMesh, quality: 'high', ...extra,
    };
    return { waterMesh, entrada, controller: createPlanarReflection(entrada) };
  };
  // Entrada com getter hostil vale o padrão do campo (medium).
  const e1 = criar();
  hostil(e1.entrada, 'quality');
  const c1 = createPlanarReflection(e1.entrada);
  assert.equal(c1.enabled, true);
  assert.equal(c1.snapshot.quality, 'medium');
  // Config mutante: a fotografia validada é a usada nos uniformes.
  let leituras = 0;
  let leiturasDist = 0;
  const config = {
    ...CANDIDATE_WATER_REFLECTION,
    get strength() { leituras++; return leituras === 1 ? 0.85 : 1e308; },
    get distortion() { leiturasDist++; return leiturasDist === 1 ? 0.035 : 99; },
  };
  const { controller: c2 } = criar({ config });
  assert.equal(c2.update(0), true);
  assert.equal(c2.uniforms.uReflectionStrength.value, 0.85);
  assert.equal(c2.uniforms.uReflectionDistortion.value, 0.035);
  // hideObjects/autoExcludeNames não-array valem o padrão, sem lançar.
  assert.equal(criar({ hideObjects: 'abc' }).controller.update(0), true);
  assert.equal(criar({ autoExcludeNames: 'passaros' }).controller.update(0), true);
  // Lista esparsa gigante vale o padrão declarado sem fotografar
  // buraco (travava a criação por dezenas de segundos): hideObjects
  // acima do teto não esconde nem o item são no índice 0, e
  // autoExcludeNames acima do teto volta aos nomes padrão
  // (passaros segue excluído pelo padrão, não pela lista quebrada).
  const esparsa = (item) => {
    const lista = [item];
    lista.length = 50_000_000;
    return lista;
  };
  const foamGigante = { name: 'foam', visible: true, material: { name: 'espuma' } };
  let foamDurante = null;
  const cGigante = criar({
    hideObjects: esparsa(foamGigante),
    renderer: {
      getRenderTarget: () => null, setRenderTarget() {},
      render() { foamDurante = foamGigante.visible; },
    },
  }).controller;
  assert.equal(cGigante.update(0), true);
  assert.equal(foamDurante, true, 'lista acima do teto vale padrão []');
  const passarosGigante = { name: 'passaros', visible: true, material: { name: 'pena' } };
  let passarosDurante = null;
  const baseGigante = criar({ autoExcludeNames: esparsa('nome-que-nao-existe') });
  baseGigante.entrada.scene = {
    traverse: (fn) => [baseGigante.waterMesh, passarosGigante].forEach(fn),
  };
  baseGigante.entrada.renderer.render = () => {
    passarosDurante = passarosGigante.visible;
  };
  const cNomes = createPlanarReflection(baseGigante.entrada);
  assert.equal(cNomes.update(0), true);
  assert.equal(passarosDurante, false, 'nomes acima do teto valem o padrão');
  assert.equal(cNomes.snapshot.excludedObjects, 1);
  // Objeto da cena hostil não derruba o passe nem o são ao lado:
  // passaros segue excluído, fachada segue visível, hostis seguem.
  for (const campoHostil of ['name', 'userData', 'visible', 'material']) {
    const passaros = { name: 'passaros', visible: true, material: { name: 'pena' } };
    const fachada = { name: 'predio', visible: true, material: { name: 'reboco' } };
    const mau = { name: 'x', visible: true, material: { name: 'reboco' } };
    hostil(mau, campoHostil);
    const objetos = [passaros, fachada, mau];
    let durante = null;
    const { entrada, waterMesh } = criar();
    entrada.scene = { traverse: (fn) => [waterMesh, ...objetos].forEach(fn) };
    entrada.renderer.render = () => {
      durante = objetos.map((o) => {
        try { return o.visible; } catch { return 'ilegivel'; }
      });
    };
    const c = createPlanarReflection(entrada);
    assert.equal(c.update(0), true, campoHostil);
    assert.equal(durante[0], false, `passaros fora (${campoHostil})`);
    assert.equal(durante[1], true, `fachada fica (${campoHostil})`);
    assert.equal(c.snapshot.excludedObjects, 1, campoHostil);
  }
  // Opções do update hostis valem o padrão do campo.
  const { controller: c3 } = criar();
  assert.equal(c3.update(0, hostil({}, 'cameraY')), true);
  // Apply/mark hostis recusam/degradam sem lançar nem fingir.
  assert.equal(applyPlanarReflection(
    hostil({}, 'isShaderMaterial'), { uReflectionMap: { value: {} } }), false);
  const material = waterMaterial();
  assert.equal(applyPlanarReflection(material, hostil({}, 'uReflectionMap')), false);
  assert.ok(!material.fragmentShader.includes('uReflectionMatrix'));
  let marcadas = 0;
  const alvo = { layers: { set() { marcadas++; } } };
  assert.equal(markExcludedFromReflection(alvo, hostil({}, 'camera')), 1);
  assert.equal(marcadas, 1);
  assert.equal(markExcludedFromReflection(
    { traverse() { throw new Error('boom'); }, layers: { set() { marcadas++; } } }), 1);
});

console.log(`\n${passed} testes verdes`);
