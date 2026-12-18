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
import { malhaPlanaDegenerada } from './geometriaQuadCore.mjs';

export const COAST_SCHEMA = 'boas/coast-authored-v1';

// Vocabulário de kinds do gerador (tools/world/build_coast.py), a
// camada e o material de cada um — fonte única p/ validador, sampler
// e colisão do runtime. Kind fora daqui (typo) ou collision divergente
// passava no validateCoast: a malha renderizava, mas sampler/colisão
// a ignoravam em silêncio — parede/fundo/deck visíveis sem colisão, ou
// sampler declarando chão que a física não tem. Material idem: typo/
// ausente/trocado (FOAM no fundo, pedra na espuma) caía no cinza de
// fallback do runtime ou vestia a faixa de espuma de sólido, sem
// reprovação — o gerador emite um material por kind, é esse o contrato.
export const COAST_MESH_KINDS = Object.freeze({
  seabed: Object.freeze({ camada: 'chao', collision: true, material: 'fundo_areia' }),
  pier_deck: Object.freeze({ camada: 'chao', collision: true, material: 'pier_madeira' }),
  gangway_deck: Object.freeze({ camada: 'chao', collision: true, material: 'pier_madeira' }),
  quay_exit_ramp: Object.freeze({ camada: 'chao', collision: true, material: 'cais_pedra' }),
  quay_wall: Object.freeze({ camada: 'lateral', collision: true, material: 'cais_pedra' }),
  data_limit_wall: Object.freeze({ camada: 'lateral', collision: true, material: 'cais_pedra' }),
  pier_piles: Object.freeze({ camada: 'lateral', collision: true, material: 'estaca_concreto' }),
  quay_exit_side: Object.freeze({ camada: 'lateral', collision: true, material: 'cais_pedra' }),
  pier_deck_side: Object.freeze({ camada: 'visual', collision: false, material: 'pier_madeira' }),
  foam_strip: Object.freeze({ camada: 'visual', collision: false, material: 'FOAM' }),
});

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// Tetos de sanidade (mesmos 50 km de coastline/correntes/rede viária):
// coordenada finita absurda (1e308) passava no validateCoast e os
// índices de grade (anel/sea_clip/arestas do barco) iteravam ~1e306
// células — createCoast travava/OOM em vez de reprovar nomeado.
const COORD_MAX_M = 50000;
const coordOk = (v) => finite(v) && Math.abs(v) <= COORD_MAX_M;
// Casco real 6×2,2 m; teto generoso só barra o absurdo que fazia o
// hullClear varrer ~1e306 células da grade de arestas.
const CASCO_MAX_M = 100;
const cascoValido = (c) => finite(c?.comprimento_m) && c.comprimento_m > 0 &&
  c.comprimento_m <= CASCO_MAX_M && finite(c?.boca_m) && c.boca_m > 0 &&
  c.boca_m <= CASCO_MAX_M;

const lista = (v) => Array.isArray(v) || ArrayBuffer.isView(v);
const finitos = (v) => { for (let i = 0; i < v.length; i++) if (!coordOk(v[i])) return false; return true; };
const indicesValidos = (idx, vertices) => {
  if (!lista(idx) || !idx.length || idx.length % 3) return false;
  for (let i = 0; i < idx.length; i++)
    if (!Number.isInteger(idx[i]) || idx[i] < 0 || idx[i] >= vertices) return false;
  return true;
};
const anelValido = (ring) => {
  // Laço por índice: every() pula buraco de array esparso e o cálculo
  // de área lançava TypeError em vez de reprovar o anel nomeado.
  if (!Array.isArray(ring) || ring.length < 3) return false;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    if (!Array.isArray(p) || p.length < 2 || !coordOk(p[0]) || !coordOk(p[1]))
      return false;
  }
  // Anel degenerado (todos os pontos iguais/colineares) passava e
  // isWater/contenção respondiam sempre false sem reprovação: área
  // assinada tem de ser não-nula (polígono de verdade).
  let area2 = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area2) > 1e-9;
};
const celulaValida = (cell, quem) => {
  // cell 0/negativa/NaN: laço de grade infinito ou índice NaN;
  // cell ínfima (1e-308) idem pelo outro lado: extensão/cell explode.
  if (!finite(cell) || cell < 1) throw new Error(quem + ': cell inválida ' + cell);
};

export function validateCoast(doc) {
  const problems = [];
  if (!doc || typeof doc !== 'object') return { ok: false, problems: ['documento ausente'] };
  if (doc.schema !== COAST_SCHEMA) problems.push(`schema esperado ${COAST_SCHEMA}`);
  if (doc.approved !== false && doc.approved !== true) problems.push('approved deve ser boolean');
  // Mesmo faixa do gate da água (water.js): nível absurdo ia ao
  // spawn/nado com fail-open.
  if (!finite(doc.water_level_m) || doc.water_level_m < -10 || doc.water_level_m > 10)
    problems.push('water_level_m ausente/fora da faixa');
  // Validação rasa deixava createCoast quebrar (indices ausentes, NaN no
  // anel, mesh fora do intervalo) em vez de devolver ok=false declarado.
  if (!anelValido(doc?.agua?.outer)) problems.push('agua.outer inválido');
  const sea = doc?.sea_clip;
  if (!lista(sea?.triangles_xz) || sea.triangles_xz.length % 2 || !finitos(sea.triangles_xz) ||
      !(sea?.indices?.length === 0 && sea.triangles_xz.length === 0) &&
      !indicesValidos(sea?.indices, (sea?.triangles_xz?.length ?? 0) / 2))
    problems.push('sea_clip inválido');
  // meshes vazio aprovava e createCoast declarava costa pronta sem
  // chão/parede nenhum (sampler sempre null, terreno recortado sem
  // substituto) — mesma régua de ruas/meio-fio/travessia e do setor
  // vazio do pacote setorizado: reprova nomeado, fallback declarado.
  if (!Array.isArray(doc.meshes) || !doc.meshes.length)
    problems.push('meshes ausente/vazio');
  else for (const m of doc.meshes) {
    // Rótulo seguro: id/kind/material sem protótipo lançava TypeError
    // no template da própria mensagem, em vez de reprovar nomeado.
    const rotulo = (v) => typeof v === 'string' && v ? v : typeof v;
    if (!lista(m?.positions) || !m.positions.length || m.positions.length % 3 ||
        !finitos(m.positions) || !indicesValidos(m?.indices, m.positions.length / 3))
      problems.push(`mesh inválida: ${rotulo(m?.kind ?? m?.id)}`);
    // Malha inteiramente degenerada (vértices iguais/colineares)
    // aprovava: fundo/parede/deck de área zero declarados prontos,
    // sampler sempre null e colisão rejeitada rio abaixo. Mesma
    // régua das ruas/meio-fio/lateral (geometriaQuadCore).
    else if (malhaPlanaDegenerada(m.positions, m.indices))
      problems.push(`mesh degenerada: ${rotulo(m?.id ?? m?.kind)}`);
    // hasOwn: kind 'constructor'/'__proto__' herdaria do Object e
    // passaria como vocabulário válido.
    const contrato = typeof m?.kind === 'string' &&
      Object.hasOwn(COAST_MESH_KINDS, m.kind) ? COAST_MESH_KINDS[m.kind] : null;
    if (!contrato || m.collision !== contrato.collision ||
        m.material !== contrato.material)
      problems.push(`mesh kind/collision/material inválido: ${rotulo(m?.id)} ` +
        `${rotulo(m?.kind)} collision=${rotulo(m?.collision)} ` +
        `material=${rotulo(m?.material)}`);
  }
  const obst = doc?.boat?.obstaculos;
  // some()/map() pulam buraco esparso: obstáculo fantasma aprovava no
  // gate e hullClear lançava ao ler bounds de undefined.
  if (obst !== undefined && (!Array.isArray(obst) ||
      obst.length !== [...obst].filter((r) => anelValido(r)).length))
    problems.push('boat.obstaculos inválido');
  const casco = doc?.boat?.casco;
  if (casco !== undefined && !cascoValido(casco))
    problems.push('boat.casco inválido');
  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------- polígono
export function createRingQuery(ring, cell = 32) {
  celulaValida(cell, 'createRingQuery');
  if (!anelValido(ring)) throw new Error('createRingQuery: anel inválido/degenerado');
  // Bounds em laço: Math.min(...xs) estourava a pilha (RangeError) em
  // anel denso (~200 mil pontos, coastline expandida) e derrubava
  // createCoast/obstáculos do barco em vez de responder contenção.
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of ring) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minZ) minZ = p[1];
    if (p[1] > maxZ) maxZ = p[1];
  }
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
  return { contains, ring, bounds: { minX, minZ, maxX, maxZ } };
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
  celulaValida(cell, 'createSeaIndex');
  if (!lista(seaClip?.triangles_xz) || seaClip.triangles_xz.length % 2 ||
      !finitos(seaClip.triangles_xz) ||
      !(seaClip?.indices?.length === 0 && seaClip.triangles_xz.length === 0) &&
      !indicesValidos(seaClip?.indices, seaClip.triangles_xz.length / 2))
    throw new Error('createSeaIndex: sea_clip inválido');
  const v = seaClip.triangles_xz, idx = seaClip.indices;
  const tris = [];
  for (let k = 0; k < idx.length; k += 3) {
    let t = [0, 1, 2].map((j) => [v[idx[k + j] * 2], v[idx[k + j] * 2 + 1]]);
    if (polyArea(t) < 0) t = [t[0], t[2], t[1]];
    if (Math.abs(polyArea(t)) > 1e-9) tris.push(t);
  }
  const grid = new Map();
  // Triângulo de extensão enorme (dentro do teto de coordenada, mas
  // cobrindo milhões de células) vai p/ 'big' e é sempre candidato,
  // como no createMeshSampler — sem isso a construção da grade trava.
  tris.forEach((t, i) => {
    const x0 = Math.floor(Math.min(t[0][0], t[1][0], t[2][0]) / cell), x1 = Math.floor(Math.max(t[0][0], t[1][0], t[2][0]) / cell);
    const z0 = Math.floor(Math.min(t[0][1], t[1][1], t[2][1]) / cell), z1 = Math.floor(Math.max(t[0][1], t[1][1], t[2][1]) / cell);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 4096) { if (!grid.has('big')) grid.set('big', []); grid.get('big').push(i); return; }
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
      const key = gx * 73856093 ^ gz * 19349663; if (!grid.has(key)) grid.set(key, []); grid.get(key).push(i);
    }
  });
  function near(x0, z0, x1, z1) {
    const gx0 = Math.floor(x0 / cell), gx1 = Math.floor(x1 / cell);
    const gz0 = Math.floor(z0 / cell), gz1 = Math.floor(z1 / cell);
    // Consulta de extensão absurda: todos são candidatos, sem varrer
    // bilhões de células vazias.
    if (!Number.isFinite(gx0 + gx1 + gz0 + gz1) ||
        (gx1 - gx0 + 1) * (gz1 - gz0 + 1) > 4096)
      return tris.map((_, i) => i);
    const out = new Set(grid.get('big') || []);
    for (let gx = gx0; gx <= gx1; gx++)
      for (let gz = gz0; gz <= gz1; gz++) {
        const l = grid.get(gx * 73856093 ^ gz * 19349663); if (l) for (const i of l) out.add(i);
      }
    return [...out];
  }
  return { tris, near };
}

// Remove da malha (positions XYZ, indices) o que fica sobre o mar, em planta.
// Triângulos fora do mar passam intactos (mesmos índices de vértice).
export function clipMeshBySea(positions, indices, sea, opcoes = {}) {
  const { isWater = null } = opcoes ?? {};
  // Fronteira da malha de entrada (terreno do slice/cena, fora do
  // validateCoast): índice fora do intervalo/fracionário/esparso e
  // vértice NaN/absurdo não reprovavam — o triângulo quebrado saía
  // "kept" com o índice inválido (ou posição Infinity no Float32) p/
  // colisão/visual, e o recorte declarava sucesso. Mesma régua das
  // malhas da costa (lista/finitos/indicesValidos, teto de 50 km);
  // malha vazia segue válida (sem triângulo, sem recorte).
  if (!lista(positions) || positions.length % 3 || !finitos(positions) ||
      !lista(indices) || indices.length % 3 ||
      (indices.length && !indicesValidos(indices, positions.length / 3)))
    throw new Error('clipMeshBySea: malha inválida (positions/indices)');
  // Laço por índice: some() pula buraco esparso e o triângulo faltante
  // lançava opaco no recorte em vez de reprovar o índice nomeado.
  let seaOk = !!sea && typeof sea.near === 'function' && Array.isArray(sea.tris);
  if (seaOk) for (let i = 0; i < sea.tris.length && seaOk; i++) {
    const t = sea.tris[i];
    if (!Array.isArray(t) || t.length !== 3) { seaOk = false; break; }
    for (let j = 0; j < 3; j++)
      if (!Array.isArray(t[j]) || !coordOk(t[j][0]) || !coordOk(t[j][1])) seaOk = false;
  }
  if (!seaOk) throw new Error('clipMeshBySea: índice do mar inválido');
  if (isWater !== null && typeof isWater !== 'function')
    throw new Error('clipMeshBySea: isWater deve ser função');
  const P = positions, out = [], extra = [];
  const base = P.length / 3;
  let removed = 0, cut = 0, kept = 0;
  for (let k = 0; k < indices.length; k += 3) {
    const ia = indices[k], ib = indices[k + 1], ic = indices[k + 2];
    const a = [P[ia * 3], P[ia * 3 + 1], P[ia * 3 + 2]], b = [P[ib * 3], P[ib * 3 + 1], P[ib * 3 + 2]], c = [P[ic * 3], P[ic * 3 + 1], P[ic * 3 + 2]];
    const cand = sea.near(Math.min(a[0], b[0], c[0]), Math.min(a[2], b[2], c[2]), Math.max(a[0], b[0], c[0]), Math.max(a[2], b[2], c[2]));
    let candOk = Array.isArray(cand);
    if (candOk) for (let i = 0; i < cand.length; i++)
      if (!Number.isInteger(cand[i]) || cand[i] < 0 || cand[i] >= sea.tris.length) candOk = false;
    if (!candOk)
      throw new Error('clipMeshBySea: índice do mar devolveu candidato inválido');
    if (!cand.length) { out.push(ia, ib, ic); kept++; continue; }
    const area2 = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
    if (Math.abs(area2) < 1e-9) {
      // face vertical em planta: sai se o centro está no mar
      const cx = (a[0] + b[0] + c[0]) / 3, cz = (a[2] + b[2] + c[2]) / 3;
      if (isWater?.(cx, cz) === true) { removed++; continue; }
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
  celulaValida(cell, 'createMeshSampler');
  if (!Array.isArray(meshes)) throw new Error('createMeshSampler: meshes deve ser array');
  const tris = [];
  for (const m of meshes) {
    if (!lista(m?.positions) || m.positions.length % 3 || !finitos(m.positions) ||
        !indicesValidos(m?.indices, m.positions.length / 3))
      throw new Error('createMeshSampler: mesh inválida: ' + (m?.kind ?? m?.id ?? '?'));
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
  if (!water || typeof water.contains !== 'function' || !anelValido(water.ring))
    throw new Error('createBoatClearance: polígono de água inválido');
  if (doc?.boat?.obstaculos !== undefined && !Array.isArray(doc.boat.obstaculos))
    throw new Error('createBoatClearance: boat.obstaculos inválido');
  // Spread materializa buraco esparso em undefined p/ createRingQuery
  // reprovar nomeado, em vez de map() pular e hullClear lançar depois.
  const obst = [...(doc?.boat?.obstaculos ?? [])].map((r) => createRingQuery(r, 8));
  const hull = doc?.boat?.casco ?? { comprimento_m: 6, boca_m: 2.2 };
  if (!cascoValido(hull))
    throw new Error('createBoatClearance: boat.casco inválido');
  const L = hull.comprimento_m / 2, B = hull.boca_m / 2;
  // Retângulo do casco em planta, mesma convenção de heading do stepBoat
  // (proa = (sin,cos)); lx = bordo, lz = longitudinal.
  function hullPolygon(x, z, heading) {
    const c = Math.cos(heading), s = Math.sin(heading);
    return [[B, L], [-B, L], [-B, -L], [B, -L]]
      .map(([lx, lz]) => [x + lx * c + lz * s, z - lx * s + lz * c]);
  }
  const cruza = (a, b, c, d) => {
    const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
  };
  const arestas = (poly) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
  // Índice de arestas do anel de água por célula: o anel é grande e o
  // teste exato só olha arestas perto do casco.
  const CELL = 32, edgeGrid = new Map();
  const ring = water.ring ?? [];
  const ringEdges = arestas(ring);
  ringEdges.forEach(([a, b], i) => {
    const x0 = Math.floor(Math.min(a[0], b[0]) / CELL), x1 = Math.floor(Math.max(a[0], b[0]) / CELL);
    const z0 = Math.floor(Math.min(a[1], b[1]) / CELL), z1 = Math.floor(Math.max(a[1], b[1]) / CELL);
    // Aresta longa demais p/ a grade vai p/ 'big' (sempre conferida),
    // como no createMeshSampler.
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 4096) { if (!edgeGrid.has('big')) edgeGrid.set('big', []); edgeGrid.get('big').push(i); return; }
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
      const k = gx + ',' + gz; if (!edgeGrid.has(k)) edgeGrid.set(k, []); edgeGrid.get(k).push(i);
    }
  });
  function hullClear(x, z, heading) {
    // Pose não-finita/absurda é colisão declarada, nunca casco livre:
    // x=1e308 é finito, mas o laço da grade de arestas iterava células
    // em ~1e306 (gx++ nem avança nessa magnitude) e travava o frame.
    // Mesmo teto de coordenada do dado (coordOk, 50 km).
    if (!coordOk(x) || !coordOk(z) || !finite(heading))
      return { ok: false, hit: 'pose-invalida', at: null, penetracao: 1 };
    const poly = hullPolygon(x, z, heading), edges = arestas(poly);
    let penetracao = 0, hit = null, at = null;
    const viola = (tipo, ponto) => { penetracao++; if (!hit) { hit = tipo; at = ponto; } };
    // Terra: canto fora do polígono de água ou aresta do casco cruzando a
    // margem (polígono não-convexo: cantos dentro não bastam).
    for (const p of poly) if (!water.contains(p[0], p[1])) viola('terra', p);
    const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
    const perto = new Set(edgeGrid.get('big') || []);
    for (let gx = Math.floor(Math.min(...xs) / CELL); gx <= Math.floor(Math.max(...xs) / CELL); gx++)
      for (let gz = Math.floor(Math.min(...zs) / CELL); gz <= Math.floor(Math.max(...zs) / CELL); gz++)
        for (const i of edgeGrid.get(gx + ',' + gz) ?? []) perto.add(i);
    for (const i of perto) for (const e of edges)
      if (cruza(e[0], e[1], ringEdges[i][0], ringEdges[i][1])) viola('terra', e[0]);
    // Estruturas: interseção exata retângulo × polígono do obstáculo.
    const c = Math.cos(heading), s = Math.sin(heading);
    const dentroCasco = ([px, pz]) => {
      const dx = px - x, dz = pz - z;
      return Math.abs(dx * c - dz * s) <= B && Math.abs(dx * s + dz * c) <= L;
    };
    for (const o of obst) {
      const b = o.bounds;
      if (Math.max(...xs) < b.minX || Math.min(...xs) > b.maxX
        || Math.max(...zs) < b.minZ || Math.min(...zs) > b.maxZ) continue;
      let tocou = false;
      for (const p of poly) if (o.contains(p[0], p[1])) { viola('estrutura', p); tocou = true; }
      for (const v of o.ring) if (dentroCasco(v)) { viola('estrutura', v); tocou = true; }
      if (!tocou) for (const e of edges) for (const oe of arestas(o.ring))
        if (cruza(e[0], e[1], oe[0], oe[1])) { viola('estrutura', e[0]); tocou = true; break; }
    }
    return penetracao ? { ok: false, hit, at, penetracao } : { ok: true, penetracao: 0 };
  }
  function pointBlocked(x, z) {
    if (!finite(x) || !finite(z)) return true; // fail-closed
    return obst.some((o) => { const b = o.bounds;
      return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && o.contains(x, z); });
  }
  // Passo já integrado (stepBoat + deriva): se o casco entra em terra ou
  // estrutura, volta à pose anterior (encosta, não atravessa). Se a pose
  // anterior JÁ é inválida (spawn/dado mudou), aceita o passo que não
  // piora a penetração ou empurra 0,25 m na direção que limpa — nunca
  // prende (aceitar empate é o que tira o barco plantado no centro de
  // uma estaca, onde todo passo curto mantém a mesma penetração).
  function resolveBoat(prev, next) {
    if (!prev || !next || typeof prev !== 'object' || typeof next !== 'object')
      return { state: prev ?? next ?? null, collided: true, hit: 'pose-invalida', preso: true };
    // speed não-finita não atravessa o resolve (estado envenenado).
    if (!finite(prev.speed)) prev = { ...prev, speed: 0 };
    if (!finite(next.speed)) next = { ...next, speed: 0 };
    const cNext = hullClear(next.x, next.z, next.heading);
    if (cNext.ok) return { state: next, collided: false };
    const cPrev = hullClear(prev.x, prev.z, prev.heading);
    if (cPrev.ok) {
      const keepHeading = hullClear(prev.x, prev.z, next.heading).ok;
      return { state: { ...next, x: prev.x, z: prev.z,
        heading: keepHeading ? next.heading : prev.heading,
        speed: -0.15 * (next.speed || 0) }, collided: true, hit: cNext.hit, at: cNext.at };
    }
    let melhor = null;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4;
      const cand = { ...next, x: prev.x + Math.sin(a) * 0.25, z: prev.z + Math.cos(a) * 0.25 };
      const cc = hullClear(cand.x, cand.z, cand.heading);
      if (cc.ok) return { state: cand, collided: true, hit: cNext.hit, at: cNext.at, escape: true };
      if (!melhor || cc.penetracao < melhor.penetracao) melhor = { cand, penetracao: cc.penetracao };
    }
    if (melhor && melhor.penetracao < cPrev.penetracao)
      return { state: melhor.cand, collided: true, hit: cNext.hit, at: cNext.at, escape: true };
    if (cNext.penetracao <= cPrev.penetracao)
      return { state: next, collided: true, hit: cNext.hit, at: cNext.at, escape: true };
    if (melhor && melhor.penetracao <= cPrev.penetracao)
      return { state: melhor.cand, collided: true, hit: cNext.hit, at: cNext.at, escape: true };
    return { state: { ...prev, speed: 0 }, collided: true, hit: cPrev.hit, at: cPrev.at, preso: true };
  }
  return { hullClear, resolveBoat, pointBlocked, obstacles: obst.length };
}

export function createCoast(doc) {
  const check = validateCoast(doc);
  if (!check.ok) return { ok: false, problems: check.problems };
  const water = createRingQuery(doc.agua.outer);
  const sea = createSeaIndex(doc.sea_clip);
  const groundMeshes = doc.meshes.filter(
    (m) => COAST_MESH_KINDS[m.kind]?.camada === 'chao');
  const sample = createMeshSampler(groundMeshes);
  const boat = createBoatClearance(doc, water);
  return {
    ok: true, problems: [], doc, water, sea, sample, boat,
    isWater: (x, z) => water.contains(x, z),
    waterLevel: doc.water_level_m,
    clip: (positions, indices) => clipMeshBySea(positions, indices, sea, { isWater: water.contains }),
  };
}
