// Teste do integraBus orfao registrado: importar nao busca manifesto
// (sem top-level await), uso antes de inicializar falha com erro
// nomeado, inicializacao idempotente congela o contrato do asset.
import assert from 'node:assert/strict';
import * as bus from '../src/integraBus.js';

let passou = 0;
const check = (nome, fn) => { const r = fn(); if (r?.then) return r.then(() => { passou += 1; console.log(`ok ${passou} - ${nome}`); }); passou += 1; console.log(`ok ${passou} - ${nome}`); };

await check('import nao inicializa (INTEGRA_BUS null, sem fetch)', () => {
  assert.equal(bus.INTEGRA_BUS, null);
});
await check('status antes de inicializar lanca erro nomeado', () => {
  assert.throws(() => bus.integraBusStatus({}), /nao inicializado/);
});
await check('create antes de inicializar rejeita com erro nomeado', async () => {
  await assert.rejects(() => bus.createIntegraBus([]), /nao inicializado/);
});
await check('manifesto sem vehicle e recusado sem inicializar', () => {
  assert.throws(() => bus.inicializarIntegraBus({ assets: {} }), /sem assets\.vehicle/);
  assert.equal(bus.INTEGRA_BUS, null);
});
const manifest = { assets: { vehicle: { id: 'torino', source: { file: 'onibus.glb' }, sha256: 'abc', bytes: 123, dimensions: { length: 12, width: 2.55, height: 3.25 }, url: '/assets/vehicles/onibus.glb' } } };
await check('inicializa e congela contrato; live binding enxerga', () => {
  const c = bus.inicializarIntegraBus(manifest);
  assert.equal(bus.INTEGRA_BUS, c);
  assert.equal(c.assetId, 'torino');
  assert.equal(c.defaultUrl, '/assets/vehicles/onibus.glb');
  assert.equal(c.runtimeStatus, 'candidate_needs_lod_and_vehicle_rig');
  assert.ok(Object.isFrozen(c) && Object.isFrozen(c.target));
});
await check('segunda inicializacao e idempotente (nao troca valores)', () => {
  const antes = bus.INTEGRA_BUS;
  const outro = { assets: { vehicle: { id: 'outro', source: { file: 'x.glb' }, sha256: 'z', bytes: 1, dimensions: {}, url: '/x' } } };
  assert.equal(bus.inicializarIntegraBus(outro), antes);
  assert.equal(bus.INTEGRA_BUS.assetId, 'torino');
});

console.log(`\n${passou}/${passou} verdes`);
