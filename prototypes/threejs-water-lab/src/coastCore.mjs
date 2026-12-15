// Bay of All Saints — costa autoral (núcleo engine-neutro, sem Three.js).
// Contrato `boas/coast-authored-v1` (tools/world/build_coast.py), candidato
// approved:false.
//
// Fonte única da margem: coastline OSM (foundation city.coastline) fechada
// em polígono de água. Este núcleo responde, a partir do MESMO dado:
//   - isWater(x,z): ponto no polígono (substitui a busca coastlineX(z)
//     ordenada só por z, que mistura as 4 vias e erra lados inteiros);
//   - clipMeshBySea(): tira da malha o terreno que está sobre o mar
//     (recorte exato, em planta; o resto do triângulo fica, com o mesmo
//     plano — sem degrau nem fresta na linha do cais);
//   - sampler(): chão da costa (fundo, decks, passarelas, saídas);
//   - hullClear()/resolveBoat(): casco do barco contra terra e estruturas.
// Sem documento válido, ok=false e quem chama segue como antes.
export const COAST_SCHEMA = 'boas/coast-authored-v1';

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

export function validateCoast(doc) {
  const problems = [];
  if (!doc || typeof doc !== 'object') return { ok: false, problems: ['documento ausente'] };
  if (doc.schema !== COAST_SCHEMA) problems.push(`schema esperado ${COAST_SCHEMA}`);
  if (doc.approved !== false && doc.approved !== true) problems.push('approved deve ser boolean');
  if (!finite(doc.water_level_m)) problems.push('water_level_m ausente');
  if (!Array.isArray(doc?.agua?.outer) || doc.agua.outer.length < 3) problems.push('agua.outer ausente');
  if (!Array.isArray(doc?.sea_clip?.triangles_xz)) problems.push('sea_clip ausente');
  if (!Array.isArray(doc.meshes)) problems.push('meshes ausente');
  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------- polígono
export function createRingQuery(ring, cell = 32) {
  const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
  const minX = Math.min(...xs), minZ = Math.min(...zs);
  const rows = new Map();
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const z0 = Math.floor((Math.min(a[1], b[1]) - minZ) / cell), z1 = Math.floor((Math.max(a[1], b[1]) - minZ) / cell);
    for (let r = z0; r <= z1; r++) { if (!rows.has(r)) rows.set(r, []); rows.get(r).push(i); }
  }
  function contains(x, z) {
    const r = Math.floor((z - minZ) / cell);
    const list = rows.get(r);
    if (!list) return false;
    let inside = false;
    for (const i of list) {
      const a = ring[i], b = ring[(i + 1) % n];
      if ((a[1] > z) !== (b[1] > z)) {
        const xi = a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
        if (x < xi) inside = !inside;
      }
    }
    return inside;
  }
  return { contains, ring, bounds: { minX, minZ, maxX: Math.max(...xs), maxZ: Math.max(...zs) } };
}

// ---------------------------------------------------------------- recorte
function polyArea(p) { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }

// Parte de `poly` (convexo, CCW ou não) do lado de dentro/fora da reta a->b.
function clipHalf(poly, a, b, keepLeft) {
  const out = [];
  const side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const sp = side(p), sq = side(q);
    const inP = keepLeft ? sp >= 0 : sp <= 0, inQ = keepLeft ? sq >= 0 : sq <= 0;
    if (inP) out.push(p);
    if (inP !== inQ) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}

// poly (convexo) menos tri (convexo, CCW) -> pedaços convexos.
function subtractConvex(poly, tri) {
  const pieces = [];
  let rest = poly;
  for (let i = 0; i < 3 && rest.length >= 3; i++) {
    const a = tri[i], b = tri[(i + 1) % 3];
    const outside = clipHalf(rest, a, b, false);
    if (outside.length >= 3 && Math.abs(polyArea(outside)) > 1e-8) pieces.push(outside);
    rest = clipHalf(rest, a, b, true);
  }
  return pieces;
}

export function createSeaIndex(seaClip, cell = 16) {
  const v = seaClip.triangles_xz, idx = seaClip.indices;
  const tris = [];
  for (let k = 0; k < idx.length; k += 3) {
    let t = [0, 1, 2].map((j) => [v[idx[k + j] * 2], v[idx[k + j] * 2 + 1]]);
    if (polyArea(t) < 0) t = [t[0], t[2], t[1]];
    if (Math.abs(polyArea(t)) > 1e-9) tris.push(t);
  }
  const grid = new Map();
  tris.forEach((t, i) => {
    const x0 = Math.floor(Math.min(t[0][0], t[1][0], t[2][0]) / cell), x1 = Math.floor(Math.max(t[0][0], t[1][0], t[2][0]) / cell);
    const z0 = Math.floor(Math.min(t[0][1], t[1][1], t[2][1]) / cell), z1 = Math.floor(Math.max(t[0][1], t[1][1], t[2][1]) / cell);
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
      const key = gx * 73856093 ^ gz * 19349663; if (!grid.has(key)) grid.set(key, []); grid.get(key).push(i);
    }
  });
  function near(x0, z0, x1, z1) {
    const out = new Set();
    for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++)
      for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) {
        const l = grid.get(gx * 73856093 ^ gz * 19349663); if (l) for (const i of l) out.add(i);
      }
    return [...out];
  }
  return { tris, near };
}

// Remove da malha (positions XYZ, indices) o que fica sobre o mar, em planta.
// Triângulos fora do mar passam intactos (mesmos índices de vértice).
export function clipMeshBySea(positions, indices, sea, { isWater = null } = {}) {
  const P = positions, out = [], extra = [];
  const base = P.length / 3;
  let removed = 0, cut = 0, kept = 0;
  for (let k = 0; k < indices.length; k += 3) {
    const ia = indices[k], ib = indices[k + 1], ic = indices[k + 2];
    const a = [P[ia * 3], P[ia * 3 + 1], P[ia * 3 + 2]], b = [P[ib * 3], P[ib * 3 + 1], P[ib * 3 + 2]], c = [P[ic * 3], P[ic * 3 + 1], P[ic * 3 + 2]];
    const cand = sea.near(Math.min(a[0], b[0], c[0]), Math.min(a[2], b[2], c[2]), Math.max(a[0], b[0], c[0]), Math.max(a[2], b[2], c[2]));
    if (!cand.length) { out.push(ia, ib, ic); kept++; continue; }
    const area2 = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
    if (Math.abs(area2) < 1e-9) {
      // face vertical em planta: sai se o centro está no mar
      const cx = (a[0] + b[0] + c[0]) / 3, cz = (a[2] + b[2] + c[2]) / 3;
      if (isWater ? isWater(cx, cz) : false) { removed++; continue; }
      out.push(ia, ib, ic); kept++; continue;
    }
    let pieces = [[[a[0], a[2]], [b[0], b[2]], [c[0], c[2]]]];
    let touched = false;
    for (const i of cand) {
      const t = sea.tris[i];
      const next = [];
      for (const p of pieces) {
        // rejeição rápida por bbox
        const px0 = Math.min(...p.map((q) => q[0])), px1 = Math.max(...p.map((q) => q[0]));
        const pz0 = Math.min(...p.map((q) => q[1])), pz1 = Math.max(...p.map((q) => q[1]));
        if (px1 < Math.min(t[0][0], t[1][0], t[2][0]) || px0 > Math.max(t[0][0], t[1][0], t[2][0])
          || pz1 < Math.min(t[0][1], t[1][1], t[2][1]) || pz0 > Math.max(t[0][1], t[1][1], t[2][1])) { next.push(p); continue; }
        const sub = subtractConvex(p, t);
        const before = Math.abs(polyArea(p)), after = sub.reduce((s, q) => s + Math.abs(polyArea(q)), 0);
        if (before - after > 1e-7) touched = true;
        if (before - after <= 1e-7) next.push(p); else next.push(...sub);
      }
      pieces = next;
      if (!pieces.length) break;
    }
    if (!touched) { out.push(ia, ib, ic); kept++; continue; }
    if (!pieces.length) { removed++; continue; }
    cut++;
    // plano do triângulo original: y = a + bx*x + bz*z
    const d = area2;
    const yAt = (x, z) => {
      const w0 = ((b[0] - x) * (c[2] - z) - (b[2] - z) * (c[0] - x)) / d;
      const w1 = ((c[0] - x) * (a[2] - z) - (c[2] - z) * (a[0] - x)) / d;
      return w0 * a[1] + w1 * b[1] + (1 - w0 - w1) * c[1];
    };
    const sign = Math.sign(area2);
    for (const p of pieces) {
      if (Math.abs(polyArea(p)) < 1e-6) continue;
      const vi = p.map((q) => { extra.push(q[0], yAt(q[0], q[1]), q[1]); return base + extra.length / 3 - 1; });
      const ps = Math.sign(polyArea(p));
      for (let j = 1; j + 1 < vi.length; j++) {
        if (ps === sign) out.push(vi[0], vi[j], vi[j + 1]); else out.push(vi[0], vi[j + 1], vi[j]);
      }
    }
  }
  const pos = new Float32Array(P.length + extra.length);
  pos.set(P); pos.set(extra, P.length);
  return { positions: pos, indices: out, stats: { kept, removed, cut, added: extra.length / 3 } };
}

// ---------------------------------------------------------------- chão da costa
export function createMeshSampler(meshes, cell = 4) {
  const tris = [];
  for (const m of meshes) {
    const P = m.positions, I = m.indices;
    for (let k = 0; k < I.length; k += 3) tris.push([I[k], I[k + 1], I[k + 2]].map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]));
  }
  const grid = new Map();
  tris.forEach((t, i) => {
    const x0 = Math.floor(Math.min(t[0][0], t[1][0], t[2][0]) / cell), x1 = Math.floor(Math.max(t[0][0], t[1][0], t[2][0]) / cell);
    const z0 = Math.floor(Math.min(t[0][2], t[1][2], t[2][2]) / cell), z1 = Math.floor(Math.max(t[0][2], t[1][2], t[2][2]) / cell);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 4096) { if (!grid.has('big')) grid.set('big', []); grid.get('big').push(i); return; }
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
      const key = gx + ',' + gz; if (!grid.has(key)) grid.set(key, []); grid.get(key).push(i);
    }
  });
  return function sample(x, z, ceiling = Infinity) {
    let best = null;
    const list = [...(grid.get(Math.floor(x / cell) + ',' + Math.floor(z / cell)) || []), ...(grid.get('big') || [])];
    for (const i of list) {
      const [a, b, c] = tris[i];
      const d = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
      if (Math.abs(d) < 1e-12) continue;
      const w0 = ((b[0] - x) * (c[2] - z) - (b[2] - z) * (c[0] - x)) / d;
      const w1 = ((c[0] - x) * (a[2] - z) - (c[2] - z) * (a[0] - x)) / d;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-7 || w1 < -1e-7 || w2 < -1e-7) continue;
      const y = w0 * a[1] + w1 * b[1] + w2 * c[1];
      if (y <= ceiling && (best === null || y > best)) best = y;
    }
    return best;
  };
}

// ---------------------------------------------------------------- barco
export function createBoatClearance(doc, water) {
  const obst = (doc?.boat?.obstaculos ?? []).map((r) => createRingQuery(r, 8));
  const hull = doc?.boat?.casco ?? { comprimento_m: 6, boca_m: 2.2 };
  function hullPoints(x, z, heading) {
    const c = Math.cos(heading), s = Math.sin(heading), L = hull.comprimento_m / 2, B = hull.boca_m / 2, out = [];
    for (const lz of [-L, -L / 2, 0, L / 2, L]) for (const lx of [-B, 0, B]) out.push([x + lx * c + lz * s, z - lx * s + lz * c]);
    return out;
  }
  function hullClear(x, z, heading) {
    for (const [px, pz] of hullPoints(x, z, heading)) {
      if (!water.contains(px, pz)) return { ok: false, hit: 'terra', at: [px, pz] };
      for (const o of obst) {
        const b = o.bounds;
        if (px < b.minX || px > b.maxX || pz < b.minZ || pz > b.maxZ) continue;
        if (o.contains(px, pz)) return { ok: false, hit: 'estrutura', at: [px, pz] };
      }
    }
    return { ok: true };
  }
  // Passo do barco já integrado (stepBoat): se o casco entra em terra ou
  // estrutura, volta à pose anterior e perde a velocidade (encosta, não
  // atravessa). Encalhe = preso contra obstáculo com motor ligado.
  function resolveBoat(prev, next) {
    const c = hullClear(next.x, next.z, next.heading);
    if (c.ok) return { state: next, collided: false };
    const keepHeading = hullClear(prev.x, prev.z, next.heading).ok;
    return { state: { ...next, x: prev.x, z: prev.z, heading: keepHeading ? next.heading : prev.heading, speed: -0.15 * (next.speed || 0) },
      collided: true, hit: c.hit, at: c.at };
  }
  return { hullClear, resolveBoat, obstacles: obst.length };
}

export function createCoast(doc) {
  const check = validateCoast(doc);
  if (!check.ok) return { ok: false, problems: check.problems };
  const water = createRingQuery(doc.agua.outer);
  const sea = createSeaIndex(doc.sea_clip);
  const groundKinds = new Set(['seabed', 'pier_deck', 'gangway_deck', 'quay_exit_ramp']);
  const groundMeshes = doc.meshes.filter((m) => groundKinds.has(m.kind));
  const sample = createMeshSampler(groundMeshes);
  const boat = createBoatClearance(doc, water);
  return {
    ok: true, problems: [], doc, water, sea, sample, boat,
    isWater: (x, z) => water.contains(x, z),
    waterLevel: doc.water_level_m,
    clip: (positions, indices) => clipMeshBySea(positions, indices, sea, { isWater: water.contains }),
  };
}
