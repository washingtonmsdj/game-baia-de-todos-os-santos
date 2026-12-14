// Teste puro (Node, sem three): gate ground-cell do loader.
import assert from 'node:assert/strict';
import {
  distanceToBoundsXZ, isGroundSector, isReadyAt, normalizePositionXZ, readinessAt,
  sectorLoadPriority, sortSectorsForLoad,
} from '../src/runtime/streamingGate.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };

// Setores reais do manifesto no spawn (release 3e58da48, medido no PC):
const spawn = { x: -16.28045, z: 84.75884 };
const visual = { id: 'city-cell--1-0', role: 'visual-cell', always_loaded: false,
  bounds: [[-256.13824462890625, -8.172350883483887, -3.316200017929077],
           [16.130678176879883, 113.82425379753113, 266.6888122558594]] };
const ground = { id: 'ground-cell--1-0', role: 'ground-cell', always_loaded: false,
  bounds: [[-256.5413143634796, 7.237645626068115, -0.7371053695678711],
           [0.8739026188850403, 69.98500061035156, 256.1378960609436]] };
const water = { id: 'water-core', role: 'water-core', always_loaded: true,
  bounds: [[-1350, -0.13808125257492065, -600.5679931640625],
           [30.218215942382812, 0.9080811738967896, 850.0516967773438]] };
const sectors = [visual, ground, water];

test('spawn real: sem ground-cell nao esta pronto, mesmo com visual+agua', () => {
  const r = readinessAt(sectors, new Set(['city-cell--1-0', 'water-core']), spawn);
  assert.equal(r.ready, false);
  assert.equal(r.groundReady, false);
  assert.equal(r.reason, 'ground-missing');
  assert.deepEqual(r.missingGround, ['ground-cell--1-0']);
  assert.equal(isReadyAt(sectors, ['city-cell--1-0', 'water-core'], spawn), false);
});

test('spawn real: ground+visual+residente carregados = pronto', () => {
  const loaded = new Set(['ground-cell--1-0', 'city-cell--1-0', 'water-core']);
  const r = readinessAt(sectors, loaded, spawn);
  assert.equal(r.ready, true);
  assert.equal(r.reason, 'ready');
  assert.deepEqual(r.requiredGround, ['ground-cell--1-0']);
  assert.deepEqual(r.position, spawn);
});

test('ground pendente/erro tem motivo proprio, nao vira pronto', () => {
  const base = new Set(['city-cell--1-0', 'water-core']);
  assert.equal(readinessAt(sectors, base, spawn,
    { pendingIds: new Set(['ground-cell--1-0']) }).reason, 'ground-pending');
  assert.equal(readinessAt(sectors, base, spawn,
    { errorIds: new Map([['ground-cell--1-0', '404']]) }).reason, 'ground-error');
});

test('fora de qualquer ground-cell: no-ground-sector, sem fingir chao', () => {
  const bay = { x: -800, z: 84 }; // dentro do water-core, sem terreno
  const r = readinessAt(sectors, new Set(['water-core']), bay);
  assert.equal(r.ready, false);
  assert.equal(r.groundReady, false);
  assert.equal(r.reason, 'no-ground-sector');
});

test('borda com bounds sobrepostos exige as duas fatias', () => {
  const a = { id: 'ground-cell-0-0', role: 'ground-cell', bounds: [[0, 0, 0], [257, 10, 256]] };
  const b = { id: 'ground-cell-1-0', role: 'ground-cell', bounds: [[256, 0, 0], [513, 10, 256]] };
  const edge = { x: 256.5, z: 10 };
  assert.equal(readinessAt([a, b], new Set(['ground-cell-0-0']), edge).ready, false);
  assert.deepEqual(readinessAt([a, b], new Set(), edge).requiredGround,
    ['ground-cell-0-0', 'ground-cell-1-0']);
  assert.equal(readinessAt([a, b],
    new Set(['ground-cell-0-0', 'ground-cell-1-0']), edge).ready, true);
});

test('ground-core legado residente continua contando como chao', () => {
  const core = { id: 'ground-core', role: 'ground-core', always_loaded: true,
    bounds: [[-500, 0, -500], [500, 40, 500]] };
  assert.equal(isGroundSector(core), true);
  assert.equal(readinessAt([core], new Set(['ground-core']), spawn).ready, true);
  assert.equal(readinessAt([core], new Set(), spawn).groundReady, false);
});

test('prioridade: chao sob os pes > residente > chao perto > visual', () => {
  const nearGround = { id: 'ground-cell-0-0', role: 'ground-cell',
    bounds: [[10, 0, 0], [266, 10, 256]] };
  const farVisual = { id: 'city-cell-2-0', role: 'visual-cell',
    bounds: [[500, 0, 0], [756, 10, 256]] };
  const order = sortSectorsForLoad([farVisual, visual, nearGround, water, ground], spawn)
    .map((s) => s.id);
  assert.deepEqual(order, ['ground-cell--1-0', 'water-core', 'ground-cell-0-0',
    'city-cell--1-0', 'city-cell-2-0']);
  assert.equal(sectorLoadPriority(ground, spawn), 0);
});

test('distancia XZ e dado invalido nao quebram o gate', () => {
  assert.equal(distanceToBoundsXZ(spawn, ground.bounds), 0);
  assert.equal(distanceToBoundsXZ({ x: 10, z: 10 }, [[0, 0, 0], [5, 1, 5]]), Math.hypot(5, 5));
  assert.equal(distanceToBoundsXZ(spawn, null), Infinity);
  assert.equal(readinessAt(null, null, spawn).reason, 'no-ground-sector');
  assert.equal(readinessAt(sectors, null, null).ready, false);
});

test('player.feet array [x,y,z] avalia igual a {x,z} (bug groundReady)', () => {
  const loaded = new Set(['ground-cell--1-0', 'city-cell--1-0', 'water-core']);
  const feet = [spawn.x, 68.359228, spawn.z]; // formato real do snapshot
  const r = readinessAt(sectors, loaded, feet);
  assert.equal(r.ready, true);
  assert.equal(r.groundReady, true);
  assert.equal(r.reason, 'ready');
  assert.deepEqual(r.position, spawn);
  assert.deepEqual(r.requiredGround, ['ground-cell--1-0']);
  assert.equal(distanceToBoundsXZ(feet, ground.bounds), 0);
  assert.equal(sectorLoadPriority(ground, feet), 0);
  assert.deepEqual(normalizePositionXZ(feet), spawn);
  assert.deepEqual(normalizePositionXZ(spawn), spawn);
});

test('posicao invalida declara invalid-position, nao no-ground-sector', () => {
  const loaded = new Set(['ground-cell--1-0', 'city-cell--1-0', 'water-core']);
  for (const bad of [null, undefined, [], [NaN, 0, 0], { x: 'a', z: 1 }, 42]) {
    const r = readinessAt(sectors, loaded, bad);
    assert.equal(r.ready, false);
    assert.equal(r.groundReady, false);
    assert.equal(r.reason, 'invalid-position');
    assert.equal(r.position, null);
    assert.equal(normalizePositionXZ(bad), null);
  }
  // Fora do recorte com posicao valida continua no-ground-sector.
  assert.equal(readinessAt(sectors, loaded, [-800, 0, 84]).reason, 'no-ground-sector');
});

console.log(`\n${passed}/10 testes verdes`);
