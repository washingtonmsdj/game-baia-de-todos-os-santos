// Bay of All Saints — poligono de agua + spawn do barco (nucleo engine-neutro).
// Contrato boas/water-polygon-v1, candidato approved:false. Sem dado valido,
// devolve null e o runtime mantem o fallback legado declarado — nunca inventa ponto.
export const WATER_POLYGON_SCHEMA = 'boas/water-polygon-v1';

export function parseWaterPolygon(doc) {
  if (!doc || doc.schema !== WATER_POLYGON_SCHEMA) return null;
  const polys = (doc.polygons || []).map(p => p.outer).filter(p => Array.isArray(p) && p.length >= 3);
  if (!polys.length) return null;
  return {
    polygons: polys,
    level: Number.isFinite(doc.level_m) ? doc.level_m : null,
    floor: Number.isFinite(doc.floor_m) ? doc.floor_m : null,
    bounds: doc.bounds || null,
    approved: doc.approved === true,
    boatSpawn: parseBoatSpawn(doc.boat_spawn),
  };
}

export function parseBoatSpawn(raw) {
  if (!raw || !Number.isFinite(raw.x) || !Number.isFinite(raw.z)) return null;
  return {
    x: raw.x, z: raw.z,
    heading: Number.isFinite(raw.heading) ? raw.heading : 0,
    exitDirection: Array.isArray(raw.exit_direction) ? raw.exit_direction : null,
    approved: raw.approved === true,
    source: 'water-polygon.boat_spawn',
    distanceToCoastlineM: raw.distance_to_coastline_m ?? null,
    distanceToAnchorM: raw.distance_to_anchor_m ?? null,
  };
}

export function pointInPolygon(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function isWaterAtPolygon(parsed, x, z) {
  if (!parsed) return null; // sem dado: nao afirma
  return parsed.polygons.some(p => pointInPolygon(x, z, p));
}

export function validateBoatSpawnPolygon(parsed) {
  const problems = [];
  if (!parsed) return { ok: false, problems: ['sem poligono de agua'] };
  const s = parsed.boatSpawn;
  if (!s) return { ok: false, problems: ['sem boat_spawn no dado'] };
  if (!isWaterAtPolygon(parsed, s.x, s.z)) problems.push('spawn fora do poligono de agua');
  const b = parsed.bounds;
  if (b && (s.x < b.minX || s.x > b.maxX || s.z < b.minZ || s.z > b.maxZ))
    problems.push('spawn fora dos bounds');
  if (Number.isFinite(parsed.floor) && Number.isFinite(parsed.level) && parsed.level - parsed.floor < 0.8)
    problems.push('profundidade de contrato insuficiente p/ calado');
  return { ok: problems.length === 0, problems };
}
