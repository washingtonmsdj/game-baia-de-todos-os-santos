// Teste puro (Node, sem three): núcleo + adaptador com fakes.
import assert from 'node:assert/strict';
import {
  CANDIDATE_WATER_REFLECTION, distortReflectionUv, fresnelSchlick,
  qualityPreset, reflectionMipBias, reflectionWeights, sampleAnalyticReflection,
  shouldRenderReflection, skyReflectionColor, stepAdaptiveReflection,
  stepReflectionTimeGate,
  sunGlitter, validateWaterReflection,
} from '../src/reflexo-core.mjs';
import { applyPlanarReflection, createPlanarReflection } from '../src/reflexo-three.mjs';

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
});

test('Fresnel: rasante reflete muito, de cima quase nada', () => {
  assert.ok(fresnelSchlick(0.02) > 0.85);
  assert.ok(fresnelSchlick(1) < 0.03);
  assert.ok(fresnelSchlick(0.3) > fresnelSchlick(0.8));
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
});

test('gate temporal: Hz inválido não rende due nem NaN; overflow sem rajada', () => {
  // Hz Infinity/'15'/acima do teto do adaptador (60): intervalo 0
  // rendia due a cada substep com acumulador NaN.
  for (const updateHz of [Infinity, '15', 1e308, 61, 0, -5, NaN]) {
    const gate = stepReflectionTimeGate(0, 1 / 60, { planar: true, updateHz });
    assert.deepEqual(gate, { accS: 0, due: false, intervalS: Infinity }, `hz=${updateHz}`);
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

console.log(`\n${passed} testes verdes`);
