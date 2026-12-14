import assert from 'node:assert';
import { stepsToRamp, collisionSurfaces } from '../src/stepsRamp.js';

// Escada sintética: pisos horizontais + espelhos verticais, largura 2 m.
function staircase(steps, rise, run, width = 2) {
  const positions = [], indices = [];
  const quad = (a, b, c, d) => {
    const base = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (let s = 0; s < steps; s++) {
    const z0 = s * run, z1 = z0 + run, y = (s + 1) * rise;
    quad([0, y, z0], [width, y, z0], [width, y, z1], [0, y, z1]); // piso
    quad([0, y - rise, z0], [width, y - rise, z0], [width, y, z0], [0, y, z0]); // espelho
  }
  return { role: 'steps', positions, indices };
}

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok -', name); };

check('escada 18x28 vira rampa subível ~32,7°', () => {
  const { mesh, report } = stepsToRamp(staircase(10, 0.18, 0.28));
  assert.ok(mesh && mesh.role === 'steps-ramp');
  assert.ok(Math.abs(report.slopeDeg - 32.7) < 1, report.slopeDeg); // discretização dos pisos
  assert.equal(report.climbable, true);
  assert.equal(report.riserTrianglesRemoved, 20); // 10 espelhos x 2 tris
  assert.equal(report.rampTriangles, 20); // 10 pisos x 2 tris
});

check('rampa é contínua e monotônica no sentido da subida', () => {
  const { mesh } = stepsToRamp(staircase(10, 0.18, 0.28));
  const p = mesh.positions;
  let prev = -Infinity;
  for (let z = 0; z <= 2.8; z += 0.14) { // amostra o plano via vértice mais próximo em z
    let best = null, bestD = Infinity;
    for (let i = 0; i < p.length; i += 3) {
      const d = Math.abs(p[i + 2] - z);
      if (d < bestD) { bestD = d; best = p[i + 1]; }
    }
    assert.ok(best >= prev - 1e-9, `z=${z} y=${best} prev=${prev}`);
    prev = best;
  }
});

check('desvio piso→rampa ≤ meio espelho (sem enterrar/flutuar ponta)', () => {
  const { report } = stepsToRamp(staircase(10, 0.18, 0.28));
  assert.ok(report.maxDeviation <= 0.09 + 1e-6, report.maxDeviation);
  const [lo, hi] = report.heightRange;
  assert.ok(lo > -0.1 && hi < 1.9, report.heightRange);
});

check('escada íngreme 25x20 é marcada não-subível, sem achatar', () => {
  const { mesh, report } = stepsToRamp(staircase(8, 0.25, 0.20));
  assert.ok(report.slopeDeg > 45 && report.climbable === false);
  assert.ok(mesh, 'rampa íngreme ainda colide (bloqueia/escorrega), não some');
});

check('collisionSurfaces: steps vira rampa, resto intacto', () => {
  const road = { role: 'road', positions: [0, 0, 0, 1, 0, 0, 1, 0, 1], indices: [0, 1, 2] };
  const { surfaces, reports } = collisionSurfaces([road, staircase(5, 0.17, 0.3)]);
  assert.equal(surfaces[0], road);
  assert.equal(surfaces[1].role, 'steps-ramp');
  assert.equal(reports.length, 1);
});

check('mesh degenerada não gera collider quebrado', () => {
  const { surfaces, reports } = collisionSurfaces([
    { role: 'steps', positions: [0, 0, 0, 0, 1, 0, 0, 2, 0], indices: [0, 1, 2] },
  ]);
  assert.equal(surfaces.length, 0);
  assert.equal(reports[0].climbable, false);
});

console.log(`${passed}/6 verdes`);
