// Teste do campo de distância da coastline (node scripts/test-distancia-coastline.mjs)
import assert from 'node:assert/strict';
import {
  createCoastlineDistance, extractCoastlineSegments, validateCoastlineDistance,
  CANDIDATE_COASTLINE_DISTANCE,
} from '../src/distancia-coastline-core.mjs';
import { ambientWaterMix } from '../src/som-agua-core.mjs';

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`ok ${passed} - ${name}`); };
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

// Coastline reta runtime: segmento x=0, z de -50..50 (margem a oeste).
const reta = createCoastlineDistance([[[0, -50], [0, 50]]]);

check('candidato válido e approved:false', () => {
  assert.equal(validateCoastlineDistance(CANDIDATE_COASTLINE_DISTANCE).ok, true);
  assert.equal(reta.approved, false);
  assert.equal(reta.ok, true);
  assert.equal(reta.segmentCount, 1);
});

check('distância perpendicular exata + nearest', () => {
  const d = reta.distanceAt(30, 10);
  near(d.distanceM, 30);
  near(d.nearest.x, 0); near(d.nearest.z, 10);
  assert.equal(d.audible, true);
});

check('além da ponta clampa no endpoint', () => {
  const d = reta.distanceAt(30, 90);
  near(d.distanceM, 50); // hypot(30,40)
  near(d.nearest.z, 50);
  near(d.segmentT, 1);
});

check('bearing relativo: frente=0, direita>0, esquerda<0, atrás=±pi', () => {
  // Jogador em (30,0), margem a oeste (-x). Olhando p/ -x: frente.
  near(reta.distanceAt(30, 0, { cameraForward: { x: -1, z: 0 } }).bearingRad, 0);
  // Olhando p/ -z (norte three): oeste fica à esquerda.
  assert.ok(reta.distanceAt(30, 0, { cameraForward: { x: 0, z: -1 } }).bearingRad < -1.5);
  // Olhando p/ +z: oeste fica à direita.
  assert.ok(reta.distanceAt(30, 0, { cameraForward: { x: 0, z: 1 } }).bearingRad > 1.5);
  // Olhando p/ +x (de costas p/ margem): |bearing| ~ pi, pan ~0.
  const tras = reta.distanceAt(30, 0, { cameraForward: { x: 1, z: 0 } });
  near(Math.abs(tras.bearingRad), Math.PI, 1e-9);
});

check('sem forward não inventa lado: bearingRad null, world presente', () => {
  const d = reta.distanceAt(30, 0);
  assert.equal(d.bearingRad, null);
  near(d.worldBearingRad, Math.atan2(-30, 0));
});

check('foundation blender: city.coastline [x,y] -> runtime (x,-y)', () => {
  const doc = {
    coordinate_space: 'blender_world_meters', status: 'foundation_candidate',
    city: { coastline: [[-100, 20], [-100, -80]] },
  };
  const campo = createCoastlineDistance(doc);
  assert.equal(campo.source, 'city.coastline');
  assert.equal(campo.coordinateSpace, 'blender');
  // Runtime: x=-100, z de -20..80. Ponto (-70,0) está a 30 m.
  const d = campo.distanceAt(-70, 0);
  near(d.distanceM, 30); near(d.nearest.x, -100); near(d.nearest.z, 0);
});

check('foundation real: itens {id,points,tags} em 4 runs', () => {
  const doc = {
    schema: 'bay-of-all-saints/foundation-runtime-v1',
    coordinate_space: 'blender_world_meters', status: 'foundation_candidate',
    city: { coastline: [
      { id: 'way:1:0', tags: { natural: 'coastline' }, points: [[-356, -95], [-355, -102]] },
      { id: 'way:2:0', tags: { natural: 'coastline' }, points: [[-181, 63], [-356, -95]] },
    ] },
  };
  const campo = createCoastlineDistance(doc);
  assert.equal(campo.segmentCount, 2);
  assert.equal(campo.polylineCount, 2);
  // Runtime: (-356,95)..(-355,102) e (-181,-63)..(-356,95)
  near(campo.distanceAt(-326, 98).distanceM, 22.33, 0.01);
});

check('water-polygon-v1 runtime fecha o anel', () => {
  const doc = {
    schema: 'boas/water-polygon-v1', approved: false,
    water_polygons: [[[0, 0], [100, 0], [100, 100], [0, 100]]],
  };
  const campo = createCoastlineDistance(doc);
  assert.equal(campo.segmentCount, 4); // inclui fechamento
  near(campo.distanceAt(50, -10).distanceM, 10);
  near(campo.distanceAt(50, 50).distanceM, 50); // centro: sem sinal
});

check('GeoJSON Polygon e LineString', () => {
  const poly = createCoastlineDistance({
    type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 0]]],
  });
  assert.equal(poly.ok, true);
  near(poly.distanceAt(5, -3).distanceM, 3);
  const line = createCoastlineDistance({
    type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [0, 40]] },
  });
  near(line.distanceAt(12, 20).distanceM, 12);
});

check('sem dado / degenerado: ok=false, distanceAt null (silêncio)', () => {
  for (const doc of [null, {}, { city: {} }, [[[1, 1], [1, 1]]], [[[NaN, 0], [1, 1]]]]) {
    const campo = createCoastlineDistance(doc);
    assert.equal(campo.ok, false);
    assert.equal(campo.distanceAt(0, 0), null);
    assert.equal(campo.snapshot.distanceM, null);
  }
  assert.equal(reta.distanceAt(NaN, 0), null);
});

check('BVH = força bruta em coastline ondulada (determinístico)', () => {
  const pts = [];
  for (let i = 0; i <= 200; i += 1) pts.push([Math.sin(i * 0.35) * 60, i * 7 - 700]);
  const campo = createCoastlineDistance([pts]);
  assert.equal(campo.segmentCount, 200);
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let k = 0; k < 300; k += 1) {
    const x = rnd() * 500 - 250;
    const z = rnd() * 1600 - 800;
    let brute = Infinity;
    for (const s of campo.segments) {
      const dx = s.bx - s.ax; const dz = s.bz - s.az;
      const t = Math.min(1, Math.max(0, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz)));
      brute = Math.min(brute, Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t)));
    }
    near(campo.distanceAt(x, z).distanceM, brute, 1e-9);
  }
});

check('extração nomeia fonte e conta pulados', () => {
  const ex = extractCoastlineSegments({ coastline: [[[0, 0], [0, 0], [10, 0], [null, 5]]] });
  assert.equal(ex.source, 'coastline');
  assert.equal(ex.segments.length, 1);
  assert.ok(ex.skipped >= 2);
});

check('integração som: a pé perto da margem soa, longe some', () => {
  const perto = reta.distanceAt(20, 0, { cameraForward: { x: 0, z: 1 } });
  const mixPerto = ambientWaterMix({
    distanceToWaterM: perto.distanceM, shoreBearingRad: perto.bearingRad, mode: 'A PÉ',
  });
  assert.equal(mixPerto.source, 'distance');
  assert.ok(mixPerto.shore > 0.2, `shore=${mixPerto.shore}`);
  assert.ok(mixPerto.pan > 0.5, `pan=${mixPerto.pan}`); // margem à direita
  const longe = reta.distanceAt(300, 0);
  const mixLonge = ambientWaterMix({ distanceToWaterM: longe.distanceM, mode: 'A PÉ' });
  assert.equal(mixLonge.proximity, 0);
  assert.equal(mixLonge.shore, 0);
  assert.equal(longe.audible, false);
});

console.log(`\n${passed}/13 testes verdes`);
