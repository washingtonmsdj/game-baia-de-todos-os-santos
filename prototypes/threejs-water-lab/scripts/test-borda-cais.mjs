// Teste da borda do cais como margem do som (boas/shore-edge-v1).
// Rodar: node scripts/test-borda-cais.mjs
import assert from 'node:assert/strict';
import {
  CANDIDATE_SHORE_EDGE, validateShoreEdge, extractShoreEdge, createShoreMargin,
} from '../src/borda-cais-core.mjs';
import { ambientWaterMix } from '../src/som-agua-core.mjs';

let n = 0;
const ok = (name, fn) => { fn(); n += 1; console.log(`ok ${n} - ${name}`); };

// Coastline candidata deslocada p/ oeste (x=-411) e borda do cais
// autoral perto do píer (x=-275), como medido no dado real.
const foundation = {
  schema: 'bay-of-all-saints/foundation-runtime-v1',
  coordinate_space: 'blender_world_meters',
  city: { coastline: [{ id: 'c1', points: [[-411, -200], [-411, -400]] }] },
};
const shoreDoc = {
  schema: 'boas/shore-edge-v1',
  approved: false,
  coordinate_space: 'runtime_xz',
  source: { kind: 'synthetic-test' },
  polylines: [[[-275, 260], [-275, 350]], [[-275, 350], [-240, 350]]],
};

ok('config candidato válido, inválido reprova', () => {
  assert.equal(validateShoreEdge(CANDIDATE_SHORE_EDGE).ok, true);
  assert.equal(validateShoreEdge({ schema: 'x' }).ok, false);
  assert.equal(validateShoreEdge({ audibleDistanceM: -1 }).ok, false);
  assert.equal(validateShoreEdge(null).ok, false);
});

ok('extract acha polylines do documento gerado com proveniência', () => {
  const e = extractShoreEdge(shoreDoc);
  assert.equal(e.source, 'polylines');
  assert.equal(e.coordinateSpace, 'runtime');
  assert.equal(e.declared.approved, false);
  assert.equal(extractShoreEdge({}).polylines, null);
  assert.equal(extractShoreEdge(null).polylines, null);
});

ok('no píer a borda do cais vence e entra no alcance audível', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: shoreDoc });
  const d = m.distanceAt(-267.43, 303.8);
  assert.equal(d.source, 'shore-edge');
  assert.ok(Math.abs(d.distanceM - 7.57) < 0.01, d.distanceM);
  assert.ok(d.coastlineDistanceM > 140, d.coastlineDistanceM);
  assert.equal(d.audible, true);
});

ok('longe do cais a coastline mais perto vence', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: shoreDoc });
  const d = m.distanceAt(-400, 300); // perto da coastline, longe do cais
  assert.equal(d.source, 'coastline');
  assert.ok(Math.abs(d.distanceM - 11) < 0.01, d.distanceM);
});

ok('empate prático prefere a borda do cais', () => {
  const coast = { city: { coastline: [{ points: [[-100, -0], [-100, -100]] }] } };
  const shore = {
    schema: 'boas/shore-edge-v1', approved: false, coordinate_space: 'runtime_xz',
    polylines: [[[1, 0], [1, 100]]],
  };
  const m = createShoreMargin({ coastlineDoc: coast, shoreEdgeDoc: shore });
  // x=-49: coastline 51 m, borda 50 m -> borda. x=-50.5: 49.5 vs 51.5
  // (dentro dos 2 m de preferência) -> borda mesmo mais longe.
  assert.equal(m.distanceAt(-50.5, 50).source, 'shore-edge');
  assert.equal(m.distanceAt(-60, 50).source, 'coastline');
});

ok('sem borda no dado cai p/ coastline como antes', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: null });
  const d = m.distanceAt(-267.43, 303.8);
  assert.equal(d.source, 'coastline');
  assert.equal(d.shoreEdgeDistanceM, null);
  assert.equal(d.audible, false);
  assert.equal(m.snapshot.shoreEdge.ok, false);
});

ok('sem nenhuma fonte: null, silêncio declarado', () => {
  const m = createShoreMargin({});
  assert.equal(m.ok, false);
  assert.equal(m.distanceAt(0, 0), null);
  assert.equal(m.snapshot.distanceM, null);
});

ok('bearing p/ pan vem da fonte escolhida', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: shoreDoc });
  // Olhando p/ norte (-z), borda a oeste = esquerda = pan negativo.
  const d = m.distanceAt(-267.43, 303.8, { cameraForward: { x: 0, z: -1 } });
  assert.ok(d.bearingRad < 0, d.bearingRad);
  const semForward = m.distanceAt(-267.43, 303.8);
  assert.equal(semForward.bearingRad, null);
});

ok('snapshot declara fonte, segmentos e proveniência', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: shoreDoc });
  m.distanceAt(-267.43, 303.8);
  const s = m.snapshot;
  assert.equal(s.source, 'shore-edge');
  assert.equal(s.approved, false);
  assert.equal(s.shoreEdge.segments, 2);
  assert.equal(s.shoreEdge.declared.provenance.kind, 'synthetic-test');
  assert.ok(s.coastline.distanceM > 140);
});

ok('integração com o mix: margem soa no píer, silêncio na Cidade Alta', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: shoreDoc });
  const pier = m.distanceAt(-267.43, 303.8);
  const mixPier = ambientWaterMix({
    distanceToWaterM: pier.distanceM, shoreBearingRad: pier.bearingRad,
    mode: 'A PÉ', quality: 'medium',
  });
  assert.ok(mixPier.shore > 0, JSON.stringify(mixPier));
  const alta = m.distanceAt(-16.28, 84.76);
  const mixAlta = ambientWaterMix({
    distanceToWaterM: alta.distanceM, mode: 'A PÉ', quality: 'medium',
  });
  assert.equal(mixAlta.shore, 0);
});

console.log(`\n${n}/${n} verdes`);
