import assert from 'node:assert';
import { parseWaterPolygon, isWaterAtPolygon, validateBoatSpawnPolygon } from '../src/waterPolygonCore.mjs';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };
const doc = { schema: 'boas/water-polygon-v1', approved: false, level_m: 0.35, floor_m: -16,
  bounds: { minX: -356, maxX: 659, minZ: -1447, maxZ: 479 },
  polygons: [{ outer: [[-268,-304],[-280,0],[-356,479],[-356,-1447]] }],
  boat_spawn: { x: -300, z: -304, exit_direction: [-1,0], approved: false, distance_to_coastline_m: 20 } };
t('parse candidato', () => { const p = parseWaterPolygon(doc); assert.equal(p.approved, false); assert.equal(p.boatSpawn.source, 'water-polygon.boat_spawn'); });
t('agua a oeste, terra a leste', () => { const p = parseWaterPolygon(doc); assert.equal(isWaterAtPolygon(p, -320, -304), true); assert.equal(isWaterAtPolygon(p, -200, -304), false); });
t('spawn valida', () => assert.equal(validateBoatSpawnPolygon(parseWaterPolygon(doc)).ok, true));
t('legado fora dos bounds reprova', () => { const d2 = structuredClone(doc); d2.boat_spawn.x = -390; assert.equal(validateBoatSpawnPolygon(parseWaterPolygon(d2)).ok, false); });
t('sem dado nao afirma', () => { assert.equal(parseWaterPolygon(null), null); assert.equal(isWaterAtPolygon(null, 0, 0), null); });
t('schema errado reprova', () => assert.equal(parseWaterPolygon({ schema: 'x' }), null));
console.log(`${n}/6`);
