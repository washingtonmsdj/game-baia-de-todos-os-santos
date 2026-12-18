import assert from 'node:assert';
import { stepsToRamp, collisionSurfaces, STEPS_ROLES }
  from '../src/stepsRamp.js';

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

check('report nomeia a mesh da escada (id) p/ snapshot/smoke', () => {
  const escada = { ...staircase(4, 0.18, 0.28), id: 'escada-teste-1' };
  const { report } = stepsToRamp(escada);
  assert.equal(report.id, 'escada-teste-1');
  const { reports } = collisionSurfaces([escada]);
  assert.equal(reports[0].id, 'escada-teste-1');
  assert.equal(stepsToRamp(staircase(4, 0.18, 0.28)).report.id, null);
});

check('triângulo inválido não envenena a rampa nem finge subível', () => {
  const base = staircase(4, 0.18, 0.28);
  const limpa = stepsToRamp(base);
  // Índice negativo/fracionário/fora da malha: área XZ NaN passava
  // no filtro de espelho e a rampa saía com posição NaN.
  for (const idxRuim of [[-1, 1, 2], [0.5, 1, 2], [9999, 1, 2], ['1', 1, 2]]) {
    const { mesh, report } = stepsToRamp(
      { ...base, indices: [...base.indices, ...idxRuim] });
    assert.equal(report.invalidTrianglesRemoved, 1, JSON.stringify(idxRuim));
    assert.equal(report.rampTriangles, limpa.report.rampTriangles);
    assert.ok(mesh.positions.every(Number.isFinite), 'posição NaN na rampa');
    assert.equal(report.climbable, true); // a escada válida segue subível
    assert.ok(Number.isFinite(report.maxDeviation));
  }
  // Vértice NaN/absurdo num triângulo extra: sai inteiro, sem NaN.
  for (const vertice of [[NaN, 0, 0], [1e308, 0, 0], [0, Infinity, 0]]) {
    const positions = [...base.positions, ...vertice];
    const topo = positions.length / 3 - 1;
    const { mesh, report } = stepsToRamp(
      { ...base, positions, indices: [...base.indices, topo, 1, 2] });
    assert.equal(report.invalidTrianglesRemoved, 1, JSON.stringify(vertice));
    assert.ok(mesh.positions.every(Number.isFinite));
    assert.ok(Number.isFinite(report.slopeDeg));
  }
  // Só triângulo inválido: sem collider, sem fingir subível.
  const soRuim = stepsToRamp({ role: 'steps',
    positions: [0, 0, 0, 1, 0, 0, 1, 0, 1], indices: [-1, 1, 2] });
  assert.equal(soRuim.mesh, null);
  assert.equal(soRuim.report.climbable, false);
  assert.equal(soRuim.report.invalidTrianglesRemoved, 1);
  // Limite de subida absurdo não autoriza escada íngreme.
  const ingreme = staircase(8, 0.25, 0.20);
  assert.equal(stepsToRamp(ingreme, { maxSlopeDeg: Infinity }).report.climbable, false);
  assert.equal(stepsToRamp(ingreme, { maxSlopeDeg: NaN }).report.climbable, false);
});

check('fronteira hostil/mutante degrada sem derrubar a escada sã', () => {
  const base = staircase(4, 0.18, 0.28);
  const limpa = stepsToRamp(base);
  // Opções null/hostis valem o padrão declarado; mutante lido 1×.
  assert.equal(stepsToRamp(base, null).report.climbable, true);
  assert.equal(stepsToRamp(base,
    { get maxSlopeDeg() { throw new Error('boom'); } }).report.climbable,
    true);
  let leituras = 0;
  const mutante = stepsToRamp(base, {
    get maxSlopeDeg() { return ++leituras === 1 ? 45 : 0; },
  });
  assert.equal(leituras, 1);
  assert.equal(mutante.report.climbable, true);
  // positions/indices hostis: sem rampa fingida, sem lançar.
  const semPos = stepsToRamp({ id: 'x', role: 'steps',
    get positions() { throw new Error('boom'); }, indices: base.indices });
  assert.equal(semPos.mesh, null);
  assert.equal(semPos.report.climbable, false);
  assert.equal(semPos.report.id, 'x');
  // positions mutante: a fotografia validada é a usada.
  let leiturasPos = 0;
  const posMutante = stepsToRamp({ ...base,
    get positions() {
      return ++leiturasPos === 1
        ? base.positions
        : base.positions.map(() => 999);
    } });
  assert.equal(leiturasPos, 1);
  assert.deepEqual(posMutante.mesh.positions, limpa.mesh.positions);
  // Typed arrays seguem válidos (mesma régua do dado real).
  const tipada = stepsToRamp({ ...base,
    positions: new Float32Array(base.positions),
    indices: new Uint32Array(base.indices) });
  assert.equal(tipada.report.rampTriangles, limpa.report.rampTriangles);
  // surfaces string não inventa superfície por caractere; elemento
  // hostil vale ausente e a escada sã ao lado segue virando rampa.
  assert.deepEqual(collisionSurfaces('abc'), { surfaces: [], reports: [] });
  const lista = [{ get role() { throw new Error('boom'); } }, base];
  Object.defineProperty(lista, '2',
    { get() { throw new Error('boom'); } });
  lista.length = 3;
  const mista = collisionSurfaces(lista);
  assert.equal(mista.surfaces.length, 1);
  assert.equal(mista.surfaces.at(-1).role, 'steps-ramp');
  assert.equal(mista.reports.length, 2);
  assert.equal(mista.reports[0].error, 'role-ilegivel');
  assert.equal(mista.reports[0].climbable, false);
  assert.doesNotThrow(() => JSON.stringify(mista));
  const { proxy, revoke } = Proxy.revocable([base], {});
  revoke();
  assert.deepEqual(collisionSurfaces(proxy), { surfaces: [], reports: [] });
  // Teto de contagem SSOT: surfaces/positions/indices esparsos de
  // 50 milhões travavam a conversão fotografando buraco, mesmo com
  // a escada sã no índice 0. Gigante vale ilegível inteiro, sem
  // rampa fingida; positions no teto exato segue virando rampa.
  const surfacesGigante = new Array(50_000_000);
  surfacesGigante[0] = base;
  assert.deepEqual(collisionSurfaces(surfacesGigante),
    { surfaces: [], reports: [] });
  const posGigante = new Array(50_000_000);
  assert.equal(stepsToRamp({ ...base, positions: posGigante }).mesh, null);
  const idxGigante = new Array(50_000_000);
  idxGigante[0] = 0; idxGigante[1] = 1; idxGigante[2] = 2;
  assert.equal(stepsToRamp({ ...base, indices: idxGigante }).mesh, null);
  const posTeto = [...base.positions,
    ...new Array(1_000_000 - base.positions.length).fill(0)];
  assert.equal(stepsToRamp({ ...base, positions: posTeto })
    .report.rampTriangles, limpa.report.rampTriangles);
});

check('vocabulário de escada congelado não inverte a conversão', () => {
  // Set mutável exportado: apagar 'steps' e somar 'terrain' fazia a
  // escada passar crua e o terreno virar rampa p/ todo consumidor.
  assert.ok(Object.isFrozen(STEPS_ROLES));
  assert.deepEqual([...STEPS_ROLES], ['steps', 'escada', 'stairs']);
  assert.throws(() => STEPS_ROLES.push('terrain'), TypeError);
  assert.throws(() => { STEPS_ROLES[0] = 'terrain'; }, TypeError);
  const terreno = { role: 'terrain',
    positions: [0, 0, 0, 1, 0, 0, 1, 0, 1], indices: [0, 1, 2] };
  const { surfaces, reports } = collisionSurfaces(
    [terreno, staircase(5, 0.17, 0.3)]);
  assert.equal(surfaces[0], terreno); // terreno segue intacto
  assert.equal(surfaces[1].role, 'steps-ramp'); // escada segue rampa
  assert.equal(reports.length, 1);
});

console.log(`${passed} verdes`);
