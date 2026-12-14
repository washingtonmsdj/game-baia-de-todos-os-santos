// Teste puro (Node, sem three): núcleo + seleção + adaptador.
import assert from 'node:assert/strict';
import {
  CANDIDATE_SHORE_FOAM, foamPattern, sampleShoreFoam,
  shoreFoamIntensity, validateShoreFoam,
} from '../src/espuma-core.mjs';
import {
  applyShoreFoam, collectFoamMaterials, createShoreFoamController,
} from '../src/espuma-margem.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };

test('candidato valida; dado inválido reprova', () => {
  assert.equal(validateShoreFoam(CANDIDATE_SHORE_FOAM).ok, true);
  assert.equal(CANDIDATE_SHORE_FOAM.approved, false);
  assert.equal(validateShoreFoam({ ...CANDIDATE_SHORE_FOAM, widthM: 99 }).ok, false);
  assert.equal(validateShoreFoam(null).ok, false);
});

test('margem espuma, longe/seco/fundo não', () => {
  const shore = shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2 });
  assert.ok(shore > 0.05, `margem=${shore}`);
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 9, time: 2 }), 0);
  assert.equal(shoreFoamIntensity({ depthM: 0, time: 2 }), 0); // seco
  assert.equal(shoreFoamIntensity({ depthM: 4, time: 2 }), 0); // fundo
  assert.equal(shoreFoamIntensity({ time: 2 }), 0); // sem dado, sem inventar
});

test('profundidade rasa serve de proxy da margem', () => {
  assert.ok(shoreFoamIntensity({ depthM: 0.12, time: 2 }) > 0);
  const raso = shoreFoamIntensity({ depthM: 0.1, time: 2 });
  const fundo = shoreFoamIntensity({ depthM: 0.5, time: 2 });
  assert.ok(raso >= fundo);
});

test('pulso viaja: intensidade muda com o tempo', () => {
  const samples = [0, 0.4, 0.8, 1.2, 1.6, 2.0].map((time) =>
    shoreFoamIntensity({ distanceToShoreM: 1.4, time }));
  assert.ok(Math.max(...samples) > Math.min(...samples) + 0.02, samples.join(','));
});

test('noite/submerso/qualidade apagam', () => {
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, sunElevationDeg: -20 }), 0);
  const surface = shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2 });
  const under = shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, underwaterBlend: 1 });
  assert.ok(under < surface);
  assert.equal(shoreFoamIntensity({ distanceToShoreM: 0.3, time: 2, quality: 'off' }), 0);
});

test('padrão determinístico 0..1 e amostra coerente', () => {
  assert.equal(foamPattern(10, -20, 1.5), foamPattern(10, -20, 1.5));
  for (const [x, z] of [[0, 0], [100, 50], [-300, 220]]) {
    const p = foamPattern(x, z, 3);
    assert.ok(p >= 0 && p <= 1);
  }
  assert.ok(sampleShoreFoam({ x: 5, z: 5, y: 0.25, time: 2 }) > 0);
  assert.equal(sampleShoreFoam({ x: 5, z: 5, y: 3, time: 2 }), 0); // acima da água
});

const mat = (name, kind = 'isMeshStandardMaterial') => ({ name, [kind]: true, userData: {} });
const mesh = (name, material) => ({ name, material, isMesh: true });
const root = (objects) => ({ traverse: (fn) => objects.forEach(fn) });

test('seleção: só foam/halo do water-core', () => {
  const foam = mat('foam costeiro');
  const halo = mat('halo costeiro', 'isMeshBasicMaterial');
  const surface = mat('water_surface');
  const scene = root([
    mesh('foam visual', foam), mesh('halo', halo),
    mesh('superficie e recorte costeiro', surface),
    mesh('foam shader', { name: 'foam', isShaderMaterial: true, userData: {} }),
  ]);
  const found = collectFoamMaterials(scene, { id: 'water-core', role: 'water-core' });
  assert.deepEqual(new Set(found.materials), new Set([foam, halo]));
  assert.equal(found.meshes, 2);
  assert.equal(collectFoamMaterials(scene, { id: 'g', role: 'ground-core' }).materials.length, 0);
  assert.equal(collectFoamMaterials(scene, { id: 'v', role: 'visual-cell' }).materials.length, 0);
});

test('injeção idempotente, transparente, off/inválido não injeta', () => {
  const m = mat('foam');
  applyShoreFoam(m);
  const first = m.onBeforeCompile;
  applyShoreFoam(m);
  assert.equal(m.onBeforeCompile, first);
  assert.equal(m.transparent, true);
  assert.equal(m.depthWrite, false);
  const shader = {
    uniforms: {},
    vertexShader: '#include <project_vertex>',
    fragmentShader: '#include <color_fragment>\n#include <emissivemap_fragment>',
  };
  m.onBeforeCompile(shader, null);
  assert.ok(shader.fragmentShader.includes('boasShoreFoam'));
  assert.ok(shader.fragmentShader.includes('diffuseColor.a *= boasFoam'));
  assert.ok(shader.uniforms.uFoamStrength);
  const off = mat('foam');
  applyShoreFoam(off, { quality: 'off' });
  assert.equal(off.userData.boasShoreFoam, undefined);
  const bad = mat('foam');
  applyShoreFoam(bad, { config: { schema: 'x' } });
  assert.equal(bad.userData.boasShoreFoam, undefined);
});

test('controlador: refcount, update e snapshot', () => {
  const foam = mat('halo costeiro', 'isMeshBasicMaterial');
  const c = createShoreFoamController({});
  c.register(foam); c.register(foam);
  const state = c.update({ time: 2, sunElevationDeg: 57 });
  assert.equal(state.enabled, true);
  assert.ok(foam.userData.boasShoreFoam.uniforms.uFoamStrength.value > 0);
  c.unregister(foam); // ainda 1 ref: não apaga
  assert.ok(foam.userData.boasShoreFoam.uniforms.uFoamStrength.value > 0);
  c.unregister(foam); // zero: força zerada
  assert.equal(foam.userData.boasShoreFoam.uniforms.uFoamStrength.value, 0);
  assert.equal(c.snapshot.materials, 0);
});

test('integração setor: water-core entra, unload limpa', () => {
  const foam = mat('foam');
  const c = createShoreFoamController({});
  const found = collectFoamMaterials(
    root([mesh('foam', foam)]), { id: 'water-core', role: 'water-core' });
  for (const m of found.materials) c.register(m);
  c.update({ time: 1, sunElevationDeg: 57 });
  assert.equal(c.snapshot.materials, 1);
  for (const m of found.materials) c.unregister(m);
  assert.equal(c.snapshot.materials, 0);
});

console.log(`\n${passed}/10 verdes`);
