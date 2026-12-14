// Teste puro (Node, sem three): núcleo + adaptador com fakes.
import assert from 'node:assert/strict';
import {
  CANDIDATE_WATER_REFLECTION, distortReflectionUv, fresnelSchlick,
  qualityPreset, reflectionWeights, sampleAnalyticReflection,
  shouldRenderReflection, skyReflectionColor, sunGlitter,
  validateWaterReflection,
} from '../src/reflexo-core.mjs';
import { applyPlanarReflection, createPlanarReflection } from '../src/reflexo-three.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };

test('candidato valida; dado inválido reprova', () => {
  assert.equal(validateWaterReflection(CANDIDATE_WATER_REFLECTION).ok, true);
  assert.equal(CANDIDATE_WATER_REFLECTION.approved, false);
  assert.equal(validateWaterReflection({ ...CANDIDATE_WATER_REFLECTION, f0: 0.9 }).ok, false);
  assert.equal(validateWaterReflection({ ...CANDIDATE_WATER_REFLECTION, fadeEndM: 10 }).ok, false);
  assert.equal(validateWaterReflection(null).ok, false);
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
});

test('amostra analítica rasante > de cima; submerso zero', () => {
  const grazing = sampleAnalyticReflection({ viewDir: [0, 0.12, 0.99] });
  const top = sampleAnalyticReflection({ viewDir: [0, 1, 0] });
  assert.ok(grazing[2] > top[2] + 0.1, `${grazing} vs ${top}`);
  assert.deepEqual(sampleAnalyticReflection({ viewDir: [0, 0.12, 0.99], underwaterBlend: 1 }), [0, 0, 0]);
});

test('UV distorcida sai do frustum = null (fallback céu)', () => {
  assert.deepEqual(distortReflectionUv([0.5, 0.5], [0.1, -0.1], 0.035).map((v) => +v.toFixed(4)), [0.5035, 0.4965]);
  assert.equal(distortReflectionUv([0.99, 0.5], [1, 0], 0.035), null);
  assert.equal(distortReflectionUv([Number.NaN, 0.5]), null);
});

test('qualidade controla resolução/ritmo; off não renderiza', () => {
  assert.equal(qualityPreset('medium').resolution, 512);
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
  WebGLRenderTarget: class { constructor(w, h) { this.width = w; this.height = h; this.texture = { w, h }; } dispose() { this.disposed = true; } },
  Matrix4: class { set(...a) { this.elements = a; return this; } },
};
const waterMaterial = () => ({
  isShaderMaterial: true, uniforms: { uTime: { value: 0 } }, userData: {},
  fragmentShader: `uniform vec3 uSunColor;
void main() {
  vec3 reflected = mix(uSkyColor * .5, uSkyColor * 1.28, clamp(fresnel + horizon * .35, 0.0, 1.0));
}`,
});

test('patch do shader: injeta, é idempotente, recusa sem âncora', () => {
  const material = waterMaterial();
  const uniforms = { uReflectionMap: { value: {} } };
  assert.equal(applyPlanarReflection(material, uniforms), true);
  assert.ok(material.fragmentShader.includes('uReflectionMatrix * vec4(vWorldPos, 1.0)'));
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
  assert.equal(controller.snapshot.resolution, 512);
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
  assert.equal(controller.update(4), false);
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

console.log(`\n${passed} testes verdes`);
