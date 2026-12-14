// Bay of All Saints — distância até a coastline (núcleo engine-neutro).
// Contrato `boas/coastline-distance-v1`, candidato approved:false.
//
// Fecha o pendente do som ambiente: a pé, `waterDistanceAt` não existia,
// então a margem era silêncio declarado. Este núcleo mede distância e
// rumo até o segmento de coastline mais próximo a partir de DADO já
// exportado (foundation_runtime.json city.coastline, polígono de água
// boas/water-polygon-v1 ou GeoJSON) — sem coastline no dado, devolve
// null e o silêncio honesto continua; nenhuma margem é inventada.
//
// Convenções (contrato do projeto): Blender X,Y,Z -> runtime X,Z,-Y.
// Foundation declara blender_world_meters: ponto [x,y] vira runtime
// (x,-y). Documento runtime/GeoJSON já em XZ: [x,z] direto. O espaço
// é detectado da declaração do documento ou passado explicitamente;
// ponto {x,z} é runtime, {x,y} segue o espaço declarado.
//
// Distância é SEM sinal: sem orientação de polígono confiável não se
// afirma lado terra/água aqui (quem sabe é isWaterAt/terrain.js).
// bearingRad é relativo ao forward da câmera (0 = frente, + = direita,
// é o que o pan do som consome); sem forward, bearingRad=null e só o
// worldBearingRad (atan2(dx,dz) p/ o ponto mais próximo) é afirmado.

export const COASTLINE_DISTANCE_SCHEMA = 'boas/coastline-distance-v1';

export const CANDIDATE_COASTLINE_DISTANCE = Object.freeze({
  schema: COASTLINE_DISTANCE_SCHEMA,
  approved: false,
  // Acima disto o som já não ouve (audibleDistanceM=90); a medida
  // continua exata, só o snapshot declara fora do alcance audível.
  audibleDistanceM: 90,
});

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

export function validateCoastlineDistance(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return { ok: false, errors: ['documento ausente'] };
  if (doc.schema !== COASTLINE_DISTANCE_SCHEMA) errors.push(`schema esperado ${COASTLINE_DISTANCE_SCHEMA}`);
  if (typeof doc.approved !== 'boolean') errors.push('approved deve ser boolean');
  if (!finite(doc.audibleDistanceM) || doc.audibleDistanceM <= 0) errors.push('audibleDistanceM deve ser > 0');
  return { ok: errors.length === 0, errors };
}

function detectSpace(doc, explicit) {
  if (explicit === 'blender' || explicit === 'runtime') return explicit;
  const declared = String(
    doc?.coordinate_space ?? doc?.coordinateSpace ?? doc?.space ?? '',
  ).toLowerCase();
  if (declared.includes('blender')) return 'blender';
  if (declared.includes('runtime') || declared.includes('three')) return 'runtime';
  // water-polygon-v1 já sai convertido p/ runtime (X,-Y) no export.
  if (doc?.schema === 'boas/water-polygon-v1') return 'runtime';
  // Foundation do projeto é blender_world_meters mesmo sem ler o campo.
  if (doc?.city && (doc.city.coastline || doc.city.waterfront)) return 'blender';
  return 'runtime';
}

// Um ponto qualquer -> {x,z} runtime, ou null se não-finito/ilegível.
function toRuntimePoint(p, space) {
  if (Array.isArray(p)) {
    if (!finite(p[0]) || !finite(p[1])) return null;
    return space === 'blender' ? { x: p[0], z: -p[1] } : { x: p[0], z: p[1] };
  }
  if (p && typeof p === 'object') {
    if (finite(p.x) && finite(p.z)) return { x: p.x, z: p.z };
    if (finite(p.x) && finite(p.y)) {
      return space === 'blender' ? { x: p.x, z: -p.y } : { x: p.x, z: p.y };
    }
  }
  return null;
}

const isPointLike = (v) =>
  (Array.isArray(v) && finite(v[0]) && finite(v[1]))
  || (v && typeof v === 'object' && finite(v.x) && (finite(v.y) || finite(v.z)));

// Coleta polilinhas de um nó qualquer: lista de pontos, lista de
// polilinhas, {points|coordinates|nodes|ring|polygon}, GeoJSON
// LineString/MultiLineString/Polygon/MultiPolygon/Feature(Collection).
function collectPolylines(node, out, closedHint = false) {
  if (!node) return;
  if (Array.isArray(node)) {
    // Lista de pontos (aceita ponto inválido no meio: ele é pulado na
    // construção, não derruba a polilinha) vs lista de polilinhas.
    const hasPoint = node.some(isPointLike);
    const hasNestedLine = node.some(
      (v) => Array.isArray(v) && v.some(isPointLike),
    );
    if (hasPoint && !hasNestedLine) {
      out.push({ points: node, closed: closedHint });
    } else {
      for (const child of node) collectPolylines(child, out, closedHint);
    }
    return;
  }
  if (typeof node !== 'object') return;
  const type = node.type;
  if (type === 'LineString') return collectPolylines(node.coordinates, out, false);
  if (type === 'MultiLineString') return collectPolylines(node.coordinates, out, false);
  if (type === 'Polygon') return collectPolylines(node.coordinates, out, true);
  if (type === 'MultiPolygon') return collectPolylines(node.coordinates, out, true);
  if (type === 'Feature') return collectPolylines(node.geometry, out, closedHint);
  if (type === 'FeatureCollection') return collectPolylines(node.features, out, closedHint);
  const closed = closedHint || node.closed === true || node.ring === true;
  for (const key of ['points', 'coordinates', 'nodes', 'ring', 'polygon', 'polyline', 'line']) {
    if (node[key]) collectPolylines(node[key], out, closed);
  }
  if (Array.isArray(node.segments)) {
    for (const s of node.segments) {
      if (Array.isArray(s) && s.length >= 2) out.push({ points: [s[0], s[1]], closed: false });
      else if (s && (s.a || s.from) && (s.b || s.to)) {
        out.push({ points: [s.a ?? s.from, s.b ?? s.to], closed: false });
      }
    }
  }
}

// Onde a coastline mora nos documentos reais do projeto, em ordem de
// preferência. `source` nomeia a origem p/ o snapshot não fingir dado.
const SOURCES = [
  ['city.coastline', (d) => d?.city?.coastline],
  ['coastline', (d) => d?.coastline],
  ['water.coastline', (d) => d?.water?.coastline],
  ['water_polygons', (d) => d?.water_polygons ?? d?.waterPolygons],
  ['polygons', (d) => d?.polygons],
  ['city.waterfront', (d) => d?.city?.waterfront],
  ['geometry', (d) => (d?.type ? d : null)],
];

export function extractCoastlineSegments(doc, { coordinateSpace = null } = {}) {
  const space = detectSpace(doc, coordinateSpace);
  // Entrada direta: lista de segmentos/polilinhas já em runtime.
  if (Array.isArray(doc)) {
    const lines = [];
    collectPolylines(doc, lines, false);
    return buildSegments(lines, space, 'direct');
  }
  for (const [name, pick] of SOURCES) {
    const node = pick(doc);
    if (!node) continue;
    const lines = [];
    collectPolylines(node, lines, name.includes('polygon'));
    const built = buildSegments(lines, space, name);
    if (built.segments.length) return built;
  }
  return { segments: [], source: null, coordinateSpace: space, skipped: 0, polylines: 0 };
}

function buildSegments(lines, space, source) {
  const segments = [];
  let skipped = 0;
  for (const { points, closed } of lines) {
    const pts = [];
    for (const raw of points) {
      const p = toRuntimePoint(raw, space);
      if (!p) { skipped += 1; continue; }
      const last = pts[pts.length - 1];
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < 1e-9) { skipped += 1; continue; }
      pts.push(p);
    }
    for (let i = 0; i + 1 < pts.length; i += 1) {
      segments.push({ ax: pts[i].x, az: pts[i].z, bx: pts[i + 1].x, bz: pts[i + 1].z });
    }
    if (closed && pts.length > 2) {
      const a = pts[pts.length - 1];
      const b = pts[0];
      if (Math.hypot(b.x - a.x, b.z - a.z) >= 1e-9) {
        segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
      }
    }
  }
  return { segments, source, coordinateSpace: space, skipped, polylines: lines.length };
}

// --- BVH de segmentos: nearest exato sem varrer a coastline toda ---
function buildBvh(segments) {
  const items = segments.map((s, index) => ({
    index,
    minX: Math.min(s.ax, s.bx), maxX: Math.max(s.ax, s.bx),
    minZ: Math.min(s.az, s.bz), maxZ: Math.max(s.az, s.bz),
    cx: (s.ax + s.bx) / 2, cz: (s.az + s.bz) / 2,
  }));
  const build = (list) => {
    const node = {
      minX: Math.min(...list.map((i) => i.minX)), maxX: Math.max(...list.map((i) => i.maxX)),
      minZ: Math.min(...list.map((i) => i.minZ)), maxZ: Math.max(...list.map((i) => i.maxZ)),
      left: null, right: null, items: null,
    };
    if (list.length <= 8) { node.items = list; return node; }
    const axis = (node.maxX - node.minX) >= (node.maxZ - node.minZ) ? 'cx' : 'cz';
    const sorted = [...list].sort((a, b) => a[axis] - b[axis]);
    const mid = sorted.length >> 1;
    node.left = build(sorted.slice(0, mid));
    node.right = build(sorted.slice(mid));
    return node;
  };
  return items.length ? build(items) : null;
}

function boxDist2(node, x, z) {
  const dx = x < node.minX ? node.minX - x : x > node.maxX ? x - node.maxX : 0;
  const dz = z < node.minZ ? node.minZ - z : z > node.maxZ ? z - node.maxZ : 0;
  return dx * dx + dz * dz;
}

function segmentNearest(s, x, z) {
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - s.ax) * dx + (z - s.az) * dz) / len2)) : 0;
  const nx = s.ax + dx * t;
  const nz = s.az + dz * t;
  return { t, nx, nz, dist2: (x - nx) ** 2 + (z - nz) ** 2 };
}

// Campo de distância pronto p/ o runtime: distanceAt(x,z,{cameraForward})
// devolve o contrato que updateAudio já consome {distanceM,bearingRad}
// + nearest/segmentIndex p/ snapshot e smoke. Sem dado: ok=false e
// distanceAt=null sempre (silêncio declarado, nunca margem inventada).
export function createCoastlineDistance(doc, {
  coordinateSpace = null,
  config = CANDIDATE_COASTLINE_DISTANCE,
} = {}) {
  const cfg = validateCoastlineDistance(config).ok ? config : CANDIDATE_COASTLINE_DISTANCE;
  const { segments, source, coordinateSpace: space, skipped, polylines } =
    extractCoastlineSegments(doc, { coordinateSpace });
  const root = buildBvh(segments);
  const bounds = root
    ? { minX: root.minX, maxX: root.maxX, minZ: root.minZ, maxZ: root.maxZ }
    : null;
  let last = null;

  function distanceAt(x, z, { cameraForward = null } = {}) {
    if (!root || !finite(x) || !finite(z)) { last = null; return null; }
    let best = null;
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      if (best && boxDist2(node, x, z) > best.dist2) continue;
      if (node.items) {
        for (const item of node.items) {
          const hit = segmentNearest(segments[item.index], x, z);
          if (!best || hit.dist2 < best.dist2) best = { ...hit, segmentIndex: item.index };
        }
      } else {
        // Filho mais perto primeiro: poda mais cedo.
        const dl = boxDist2(node.left, x, z);
        const dr = boxDist2(node.right, x, z);
        if (dl <= dr) { stack.push(node.right, node.left); } else { stack.push(node.left, node.right); }
      }
    }
    const distanceM = Math.sqrt(best.dist2);
    const dx = best.nx - x;
    const dz = best.nz - z;
    let bearingRad = null;
    const fx = Array.isArray(cameraForward) ? cameraForward[0] : cameraForward?.x;
    const fz = Array.isArray(cameraForward) ? cameraForward[1] : cameraForward?.z;
    if (finite(fx) && finite(fz) && distanceM > 1e-9) {
      const fl = Math.hypot(fx, fz);
      if (fl > 1e-9) {
        const ux = fx / fl;
        const uz = fz / fl;
        // right = forward × up em XZ = (-fz, fx); pan>0 = margem à direita.
        const sin = (dx * -uz + dz * ux) / distanceM;
        const cos = (dx * ux + dz * uz) / distanceM;
        bearingRad = Math.atan2(sin, cos);
      }
    }
    last = {
      distanceM,
      bearingRad,
      worldBearingRad: distanceM > 1e-9 ? Math.atan2(dx, dz) : null,
      nearest: { x: best.nx, z: best.nz },
      segmentIndex: best.segmentIndex,
      segmentT: best.t,
      audible: distanceM <= cfg.audibleDistanceM,
    };
    return last;
  }

  return {
    ok: segments.length > 0,
    approved: false,
    schema: COASTLINE_DISTANCE_SCHEMA,
    source,
    coordinateSpace: space,
    segmentCount: segments.length,
    polylineCount: polylines,
    skipped,
    bounds,
    segments,
    distanceAt,
    get snapshot() {
      return {
        ok: segments.length > 0,
        approved: false,
        source,
        coordinateSpace: space,
        segments: segments.length,
        distanceM: last?.distanceM ?? null,
        bearingRad: last?.bearingRad ?? null,
        nearest: last?.nearest ?? null,
        audible: last?.audible ?? null,
      };
    },
  };
}
