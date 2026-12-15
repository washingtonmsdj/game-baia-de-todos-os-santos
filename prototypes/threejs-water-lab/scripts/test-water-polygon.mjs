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
// canal + embarque
import { validateChannel, embarkCheck } from '../src/waterPolygonCore.mjs';
const doc2 = structuredClone(doc);
doc2.channel = { id:'canal-pier-cairu-oceano', approved:false, status:'candidate',
  bounds:{minX:-367,maxX:-269,minZ:-317.8,maxZ:-289.8}, width_m:28, length_m:98,
  level_m:0.35, ocean_edge_x:-365 };
doc2.mooring = { x:-275, z:-303.8, heading:-Math.PI/2, exit_direction:[-1,0], approved:false };
doc2.boat_spawn = doc2.mooring;
doc2.polygons = [{ outer:[[-260,-340],[-260,-260],[-460,-260],[-460,-340]] }];
t('canal valida', () => assert.equal(validateChannel(parseWaterPolygon(doc2)).ok, true));
t('canal fora do poligono reprova', () => { const d=structuredClone(doc2); d.channel.bounds.maxX=-200;
  assert.equal(validateChannel(parseWaterPolygon(d)).ok, false); });
t('embarque da ancora do pier', () => { const e=embarkCheck(-267.43,-303.8,{x:-275,z:-303.8});
  assert.equal(e.canEmbark,true); assert.ok(Math.abs(e.distanceM-7.57)<0.01); });
t('embarque longe reprova', () => assert.equal(embarkCheck(-267,-304,{x:-371,z:-304}).canEmbark,false));
console.log(`canal ${n} checks`);
