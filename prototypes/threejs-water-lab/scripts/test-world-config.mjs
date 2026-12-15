// Teste da migracao do worldConfig (sem top-level await): erro nomeado
// antes de inicializar, inicializacao idempotente, valores congelados e
// worldBounds() com cache. Uso: node scripts/test-world-config.mjs
import assert from 'node:assert/strict';
import { WORLD, ROAD_WIDTHS, exigirWorldConfig, inicializarWorldConfig } from '../src/worldConfig.js';
import { worldBounds } from '../src/terrain.js';

let n = 0; const ok = (nome, fn) => { fn(); n++; console.log('ok', n, nome); };
ok('WORLD/ROAD_WIDTHS comecam nulos (sem fetch na avaliacao)', () => {
  assert.equal(WORLD, null); assert.equal(ROAD_WIDTHS, null);
});
ok('exigirWorldConfig antes de inicializar lanca erro nomeado', () => {
  assert.throws(() => exigirWorldConfig(), /worldConfig nao inicializado/);
});
ok('worldBounds antes de inicializar lanca erro nomeado', () => {
  assert.throws(() => worldBounds(), /worldConfig nao inicializado/);
});
ok('settings incompleto e recusado sem inicializar', () => {
  assert.throws(() => inicializarWorldConfig({}), /sem world\/road_widths/);
  assert.equal(WORLD, null);
});
const settings = {
  world: { gravity: 9.8, waterLevel: 0.35,
    cityBounds: { minX: -100, maxX: 100, minZ: -50, maxZ: 50 },
    oceanBounds: { minX: -400, maxX: 10, minZ: -60, maxZ: 200 } },
  road_widths_gameplay_m: { default: 7, primary: 11 },
};
ok('inicializar congela WORLD/ROAD_WIDTHS', () => {
  const w = inicializarWorldConfig(settings);
  assert.equal(w.gravity, 9.8); assert.ok(Object.isFrozen(w));
});
const wc = await import('../src/worldConfig.js');
ok('WORLD/ROAD_WIDTHS visiveis e congelados apos init', () => {
  assert.equal(wc.WORLD.waterLevel, 0.35);
  assert.equal(wc.ROAD_WIDTHS.primary, 11);
  assert.ok(Object.isFrozen(wc.ROAD_WIDTHS));
});
ok('idempotente: segunda chamada nao troca os valores', () => {
  const antes = wc.WORLD;
  inicializarWorldConfig({ world: { gravity: 1 }, road_widths_gameplay_m: { default: 1 } });
  assert.equal(wc.WORLD, antes); assert.equal(wc.WORLD.gravity, 9.8);
});
ok('worldBounds une city+ocean e usa cache (mesmo objeto)', () => {
  const b = worldBounds();
  assert.deepEqual({ ...b }, { minX: -400, maxX: 100, minZ: -60, maxZ: 200 });
  assert.equal(worldBounds(), b); assert.ok(Object.isFrozen(b));
});
console.log(`test-world-config: ${n}/${n}`);
