// Ruas autorais (boas/authored-streets-v1) — adaptador do runtime Three.js.
//
// Fonte: world/areas/mvp-centro-lacerda/authored-streets/*.json, gerado por
// tools/world/authored_streets.py (engine-neutro, approved=false até gate).
// Este módulo só traduz o dado para o runtime atual, sem decidir geometria:
//   - visual: uma malha por grupo de material (draw calls previsíveis);
//   - marcação viária: decalques do próprio dado (polygonOffset), não textura;
//   - colisão: chão (ground) entra em config.surfaces; meio-fio/contenção
//     entram em config.lateralCollision (role lateral_collision);
//   - substituição: triângulos de terreno/fita antigos cujo centróide cai
//     na cobertura autoral são removidos (sem chão duplo, sem z-fighting).
// Nada aqui aprova terrain_review.
import * as THREE from 'three';
import {createSupportIndex} from './supportIndex.js';

export const AUTHORED_STREETS_URL = '/data/authored-streets/chile-ajuda-vassouras.json';
export const SCHEMA = 'boas/authored-streets-v1';

// Grupos de material do visual (role -> grupo). Mantém draw calls fixos.
export const MATERIAL_GROUPS = {
  carriageway: 'pista', intersection: 'pista',
  gutter: 'sarjeta',
  curb_face: 'meio_fio', curb_top: 'meio_fio',
  sidewalk: 'calcada', ramp: 'calcada',
  transition: 'concordancia',
  retaining: 'contencao',
};
const GROUP_STYLE = {
  pista: {color: 0x5b5752, roughness: 0.92},          // paralelepípedo/asfalto
  sarjeta: {color: 0x8a8378, roughness: 0.9},
  meio_fio: {color: 0xc9c2b2, roughness: 0.8},
  calcada: {color: 0xb9ab92, roughness: 0.85},        // pedra portuguesa clara
  concordancia: {color: 0x7d7461, roughness: 1.0},
  contencao: {color: 0x9a8f7c, roughness: 0.95},
};

// Papéis antigos do slice que a malha autoral substitui.
export const REPLACED_SLICE_ROLES = new Set(['road', 'curb', 'walkable']);

export function validarAuthoredStreets(doc) {
  const erros = [];
  if (doc?.schema !== SCHEMA) erros.push('schema esperado ' + SCHEMA);
  if (doc?.approved !== false) erros.push('approved deve ser false (candidata)');
  if (!doc?.gates?.passed) erros.push('gates do gerador reprovados');
  if (!Array.isArray(doc?.meshes) || !doc.meshes.length) erros.push('sem malhas');
  for (const m of doc?.meshes || []) {
    if (!Array.isArray(m.positions) || m.positions.length % 3) erros.push('positions inválido: ' + m.role);
    if (!Array.isArray(m.indices) || m.indices.length % 3) erros.push('indices inválido: ' + m.role);
  }
  return {ok: erros.length === 0, erros};
}

export async function carregarAuthoredStreets(fetchFn, url = AUTHORED_STREETS_URL) {
  try {
    const r = await fetchFn(url);
    if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + url);
    const doc = await r.json();
    const v = validarAuthoredStreets(doc);
    if (!v.ok) throw new Error(v.erros.join('; '));
    return {doc, resumo: {loaded: true, url, approved: false, status: doc.status, stats: doc.stats}};
  } catch (e) {
    return {doc: null, resumo: {loaded: false, url, erro: String(e?.message || e)}};
  }
}

export function camadasFisicas(doc) {
  const ground = doc.meshes.filter(m => m.layer === 'collision' && m.collision === 'ground')
    .map(m => ({id: 'authored-streets:ground', role: 'authored_ground', positions: m.positions,
      indices: m.indices, approved: false, source: doc.generated_by}));
  const lateral = doc.meshes.filter(m => m.layer === 'collision' && m.collision === 'lateral')
    .map(m => ({id: 'authored-streets:lateral', role: 'lateral_collision',
      sourceObject: 'authored-streets:' + doc.id, sourceRevision: doc.provenance?.slice_source?.revision ?? null,
      positions: m.positions, indices: m.indices, approved: false}));
  return {ground, lateral};
}

// Índice de cobertura autoral (planta XZ) a partir do chão de colisão.
export function criarIndiceCobertura(doc) {
  const {ground} = camadasFisicas(doc);
  return createSupportIndex(ground, {cellSize: 2});
}

// Remove de uma malha {positions, indices} os triângulos cujo centróide
// está sob a cobertura autoral. Retorna nova malha + contagem.
export function recortarMalhaSobAutoral(mesh, cobertura) {
  const p = mesh.positions, idx = mesh.indices, out = [];
  let removidos = 0;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const cx = (p[a] + p[b] + p[c]) / 3, cz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
    if (cobertura.supported(cx, cz)) { removidos++; continue; }
    out.push(idx[i], idx[i + 1], idx[i + 2]);
  }
  return {mesh: {...mesh, indices: out}, removidos};
}

// Recorte exato de uma malha {positions, indices} em coordenadas de mundo.
export function recortarMalhaExata(mesh, cob) {
  const p = mesh.positions, idx = mesh.indices;
  const out = [...p]; const ind = []; let tocados = 0, gerados = 0;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const tri = [0, 1, 2].map(k => [p[idx[i + k] * 3], p[idx[i + k] * 3 + 1], p[idx[i + k] * 3 + 2]]);
    const r = recortarTrianguloExato(tri, cob);
    if (r === null) { ind.push(idx[i], idx[i + 1], idx[i + 2]); continue; }
    tocados++;
    for (const t of r) { const b = out.length / 3; for (const v of t) out.push(...v); ind.push(b, b + 1, b + 2); gerados++; }
  }
  return {mesh: {...mesh, positions: out, indices: ind}, tocados, gerados};
}

// Config do slice com chão/lateral autorais: fita antiga sai, terreno é
// recortado sob a cobertura, chão e lateral autorais entram com role.
export function aplicarAuthoredStreets(config, doc) {
  const cobertura = criarIndiceCobertura(doc);
  const cobExata = criarCoberturaExata(doc);
  const {ground, lateral} = camadasFisicas(doc);
  const surfaces = [];
  const relatorio = {removidas: [], recortadas: []};
  for (const s of config.surfaces || []) {
    if (REPLACED_SLICE_ROLES.has(s.role)) { relatorio.removidas.push(s.name || s.role); continue; }
    if (s.role === 'terrain') {
      const r = recortarMalhaExata(s, cobExata);
      relatorio.recortadas.push({name: s.name, triangulos_recortados: r.tocados, pedacos_gerados: r.gerados});
      surfaces.push(r.mesh);
    } else surfaces.push(s);
  }
  surfaces.push(...ground);
  return {
    config: {...config, surfaces, lateralCollision: [...(config.lateralCollision || []), ...lateral],
      authoredStreets: {id: doc.id, approved: false, status: doc.status}},
    relatorio, cobertura,
  };
}

// Recorta, numa cena Three, as malhas antigas de chão/fita sob a cobertura.
// ---------------------------------------------------- recorte exato (XZ)
// Mesmo algoritmo de tools/world/authored_streets.py (resolve_overlaps):
// triângulo menos triângulos convexos, alturas no plano do original.
function clipHalf(poly, a, b, keepLeft) {
  const out = [];
  const side = p => (b[0] - a[0]) * (p[2] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  for (let i = 0; i < poly.length; i++) {
    const P = poly[i], Q = poly[(i + 1) % poly.length];
    const sp = side(P), sq = side(Q);
    const inP = keepLeft ? sp >= 0 : sp <= 0, inQ = keepLeft ? sq >= 0 : sq <= 0;
    if (inP) out.push(P);
    if (inP !== inQ) { const t = sp / (sp - sq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t, P[2] + (Q[2] - P[2]) * t]); }
  }
  const d = [];
  for (const v of out) if (!d.length || Math.abs(v[0] - d[d.length - 1][0]) > 1e-9 || Math.abs(v[2] - d[d.length - 1][2]) > 1e-9) d.push(v);
  if (d.length > 1 && Math.abs(d[0][0] - d[d.length - 1][0]) <= 1e-9 && Math.abs(d[0][2] - d[d.length - 1][2]) <= 1e-9) d.pop();
  return d;
}
const area2 = poly => { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[2] - b[0] * a[2]; } return Math.abs(s) / 2; };
function satOverlap(P, Q, eps = 1e-3) {
  for (const poly of [P, Q]) for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]; const ax = b[2] - a[2], az = -(b[0] - a[0]);
    if (Math.abs(ax) < 1e-9 && Math.abs(az) < 1e-9) continue;
    const L = Math.hypot(ax, az); let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
    for (const v of P) { const d = ax * v[0] + az * v[2]; p0 = Math.min(p0, d); p1 = Math.max(p1, d); }
    for (const v of Q) { const d = ax * v[0] + az * v[2]; q0 = Math.min(q0, d); q1 = Math.max(q1, d); }
    if (p1 <= q0 + eps * L || q1 <= p0 + eps * L) return false;
  }
  return true;
}
function subtractTri(poly, tri) {
  let t = tri.map(v => [v[0], v[2]]);
  if ((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[1][1] - t[0][1]) * (t[2][0] - t[0][0]) < 0) t = [t[0], t[2], t[1]];
  const pieces = []; let rest = poly;
  for (let i = 0; i < 3; i++) {
    const a = t[i], b = t[(i + 1) % 3];
    const outside = clipHalf(rest, a, b, false);
    if (outside.length >= 3 && area2(outside) > 2e-5) pieces.push(outside);
    rest = clipHalf(rest, a, b, true);
    if (rest.length < 3) break;
  }
  return pieces;
}
// Índice dos triângulos de cobertura (chão de colisão autoral).
export function criarCoberturaExata(doc) {
  const tris = []; const cells = new Map(); const cs = 2;
  for (const m of camadasFisicas(doc).ground) {
    const p = m.positions, idx = m.indices;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const t = [0, 1, 2].map(k => [p[idx[i + k] * 3], p[idx[i + k] * 3 + 1], p[idx[i + k] * 3 + 2]]);
      const k = tris.push(t) - 1;
      const xs = t.map(v => v[0]), zs = t.map(v => v[2]);
      for (let gx = Math.floor(Math.min(...xs) / cs); gx <= Math.floor(Math.max(...xs) / cs); gx++)
        for (let gz = Math.floor(Math.min(...zs) / cs); gz <= Math.floor(Math.max(...zs) / cs); gz++) {
          const key = gx + ',' + gz; if (!cells.has(key)) cells.set(key, []); cells.get(key).push(k);
        }
    }
  }
  // Bounds da cobertura: pre-filtro barato por triangulo/malha. Sem ele,
  // recortar os setores em streaming (centenas de milhares de triangulos
  // de terreno) alocava arrays por triangulo e travava o boot >240 s.
  let bounds = null;
  for (const t of tris) for (const v of t) {
    if (!bounds) bounds = {minX: v[0], maxX: v[0], minZ: v[2], maxZ: v[2]};
    else { bounds.minX = Math.min(bounds.minX, v[0]); bounds.maxX = Math.max(bounds.maxX, v[0]);
           bounds.minZ = Math.min(bounds.minZ, v[2]); bounds.maxZ = Math.max(bounds.maxZ, v[2]); }
  }
  return {tris, cells, cs, bounds};
}
// Recorta um triângulo de mundo (3x[x,y,z]); retorna lista de triângulos.
export function recortarTrianguloExato(tri, cob) {
  const xs = tri.map(v => v[0]), zs = tri.map(v => v[2]);
  const b = cob.bounds;
  if (b && (Math.max(...xs) < b.minX || Math.min(...xs) > b.maxX ||
            Math.max(...zs) < b.minZ || Math.min(...zs) > b.maxZ)) return null;
  const cand = new Set();
  for (let gx = Math.floor(Math.min(...xs) / cob.cs); gx <= Math.floor(Math.max(...xs) / cob.cs); gx++)
    for (let gz = Math.floor(Math.min(...zs) / cob.cs); gz <= Math.floor(Math.max(...zs) / cob.cs); gz++)
      for (const k of cob.cells.get(gx + ',' + gz) || []) cand.add(k);
  if (!cand.size) return null;                       // intocado
  let pieces = [tri];
  let touched = false;
  for (const k of [...cand].sort((a, b) => a - b)) {
    const o = cob.tris[k];
    if (!pieces.some(pc => satOverlap(pc, o))) continue;
    touched = true;
    pieces = pieces.flatMap(pc => subtractTri(pc, o));
    if (!pieces.length) break;
  }
  if (!touched) return null;
  // alturas no plano do triângulo original
  const [A, B, C] = tri;
  const d = (B[0] - A[0]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[0] - A[0]);
  const yAt = (x, z) => { if (Math.abs(d) < 1e-12) return A[1];
    const w0 = ((B[0] - x) * (C[2] - z) - (B[2] - z) * (C[0] - x)) / d, w1 = ((C[0] - x) * (A[2] - z) - (C[2] - z) * (A[0] - x)) / d;
    return w0 * A[1] + w1 * B[1] + (1 - w0 - w1) * C[1]; };
  // descarta lascas: área < 0,02 m² ou centróide a <= 5 cm da cobertura
  // (frestas milimétricas entre triângulos autorais não viram lâmina de terreno)
  const covered = (x, z) => {
    for (const [dx, dz] of [[0, 0], [.05, 0], [-.05, 0], [0, .05], [0, -.05]]) {
      const X = x + dx, Z = z + dz;
      for (const k of cob.cells.get(Math.floor(X / cob.cs) + ',' + Math.floor(Z / cob.cs)) || []) {
        const t = cob.tris[k];
        const dd = (t[1][0] - t[0][0]) * (t[2][2] - t[0][2]) - (t[1][2] - t[0][2]) * (t[2][0] - t[0][0]);
        if (Math.abs(dd) < 1e-12) continue;
        const w0 = ((t[1][0] - X) * (t[2][2] - Z) - (t[1][2] - Z) * (t[2][0] - X)) / dd;
        const w1 = ((t[2][0] - X) * (t[0][2] - Z) - (t[2][2] - Z) * (t[0][0] - X)) / dd;
        if (w0 >= -1e-9 && w1 >= -1e-9 && 1 - w0 - w1 >= -1e-9) return true;
      }
    }
    return false;
  };
  const out = [];
  for (const pc of pieces) {
    if (area2(pc) < 0.02) continue;
    const cx = pc.reduce((a, v) => a + v[0], 0) / pc.length, cz = pc.reduce((a, v) => a + v[2], 0) / pc.length;
    if (covered(cx, cz)) continue;
    for (let i = 1; i < pc.length - 1; i++)
      out.push([pc[0], pc[i], pc[i + 1]].map(v => [v[0], yAt(v[0], v[2]), v[2]]));
  }
  return out;
}

// GLTFLoader sanitiza nomes (espaço -> '_'): o filtro aceita os dois.
export function recortarCenaSobAutoral(root, doc, filtroNome = /terreno[ _]corrigido|^VIAS[ _]\|/) {
  const cob = criarCoberturaExata(doc);
  const relatorio = [];
  root.traverse(o => {
    // primitivas multi-material viram filhos: testa o nó e o pai
    if (!o.isMesh || !(filtroNome.test(o.name || '') || filtroNome.test(o.parent?.name || ''))) return;
    const g = o.geometry; const pos = g.attributes.position; if (!pos) return;
    o.updateMatrixWorld(true);
    // Malha inteira fora da cobertura: nem entra no recorte por triangulo.
    if (cob.bounds) {
      g.computeBoundingBox();
      const bb = g.boundingBox.clone().applyMatrix4(o.matrixWorld);
      if (bb.max.x < cob.bounds.minX || bb.min.x > cob.bounds.maxX ||
          bb.max.z < cob.bounds.minZ || bb.min.z > cob.bounds.maxZ) return;
    }
    const inv = o.matrixWorld.clone().invert();
    const index = g.index ? g.index.array : null;
    const n = index ? index.length / 3 : pos.count / 3;
    const v = new THREE.Vector3();
    const keep = []; const extra = []; let tocados = 0, gerados = 0;
    for (let t = 0; t < n; t++) {
      const ids = [0, 1, 2].map(k => index ? index[3 * t + k] : 3 * t + k);
      const tri = ids.map(i => v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).toArray());
      const r = recortarTrianguloExato(tri, cob);
      if (r === null) { keep.push(...ids); continue; }
      tocados++;
      for (const tt of r) { for (const p of tt) extra.push(new THREE.Vector3(...p).applyMatrix4(inv)); gerados++; }
    }
    if (!tocados) return;
    // geometria nova: triângulos intocados + pedaços recortados (só posição/normal)
    const out = [];
    for (const i of keep) out.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    for (const p of extra) out.push(p.x, p.y, p.z);
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.Float32BufferAttribute(out, 3)); ng.computeVertexNormals();
    o.geometry = ng; g.dispose();
    relatorio.push({nome: o.name, triangulos_recortados: tocados, pedacos_gerados: gerados});
  });
  return relatorio;
}

export function criarObjetoAuthoredStreets(doc) {
  const group = new THREE.Group(); group.name = 'AUTHORED_STREETS | ' + doc.id;
  const porGrupo = new Map();
  for (const m of doc.meshes) {
    if (m.layer !== 'visual') continue;
    const g = MATERIAL_GROUPS[m.role]; if (!g) continue;
    if (!porGrupo.has(g)) porGrupo.set(g, []);
    porGrupo.get(g).push(m);
  }
  const stats = {drawGroups: 0, triangles: 0};
  for (const [g, meshes] of [...porGrupo.entries()].sort()) {
    const pos = [], idx = []; let base = 0;
    for (const m of meshes) { pos.push(...m.positions); for (const i of m.indices) idx.push(i + base); base += m.positions.length / 3; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({...GROUP_STYLE[g], side: g === 'contencao' || g === 'meio_fio' ? THREE.DoubleSide : THREE.FrontSide});
    const mesh = new THREE.Mesh(geo, mat); mesh.name = 'AUTHORED_STREETS | ' + g;
    mesh.userData = {role: g, approved: false, layer: 'visual'};
    group.add(mesh); stats.drawGroups++; stats.triangles += idx.length / 3;
  }
  // decalques (zebra, retenção, tracejado) — dado, não textura
  const dpos = [], didx = []; const dcol = [];
  const cores = {zebra: [0.93, 0.93, 0.9], stop_line: [0.93, 0.93, 0.9], lane_dash: [0.95, 0.86, 0.35]};
  for (const d of doc.decals?.items || []) {
    const b = dpos.length / 3; const c = cores[d.kind] || [1, 1, 1];
    for (const v of d.quad) { dpos.push(v[0], v[1], v[2]); dcol.push(...c); }
    didx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  if (didx.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(dpos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(dcol, 3)); geo.setIndex(didx); geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.7, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2});
    const mesh = new THREE.Mesh(geo, mat); mesh.name = 'AUTHORED_STREETS | marcacao (decal)';
    mesh.position.y = doc.decals.offset_m || 0.01; mesh.userData = {role: 'decal', approved: false};
    group.add(mesh); stats.drawGroups++; stats.triangles += didx.length / 3;
  }
  group.userData.stats = stats;
  return group;
}

// Amostrador de pista para o veículo: só carriageway/gutter/intersection
// (fora da pista = null: o núcleo do veículo bloqueia sem chão invisível).
export function amostradorPista(doc) {
  return amostradorMalhas(doc.meshes.filter(m => m.layer === 'visual' && ['carriageway', 'gutter', 'intersection'].includes(m.role)));
}

// Altura do topo de um conjunto de malhas {positions, indices} (ou null).
export function amostradorMalhas(meshes) {
  const tris = [];
  const cells = new Map(); const cs = 2;
  for (const m of meshes) {
    const p = m.positions, idx = m.indices;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const A = idx[i] * 3, B = idx[i + 1] * 3, C = idx[i + 2] * 3;
      const t = [p[A], p[A + 1], p[A + 2], p[B], p[B + 1], p[B + 2], p[C], p[C + 1], p[C + 2]];
      const d = (t[5] - t[8]) * (t[0] - t[6]) + (t[6] - t[3]) * (t[2] - t[8]);
      if (Math.abs(d) < 1e-9) continue;
      const k = tris.push({t, d}) - 1;
      const x0 = Math.floor(Math.min(t[0], t[3], t[6]) / cs), x1 = Math.floor(Math.max(t[0], t[3], t[6]) / cs);
      const z0 = Math.floor(Math.min(t[2], t[5], t[8]) / cs), z1 = Math.floor(Math.max(t[2], t[5], t[8]) / cs);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
        const key = gx + ',' + gz; if (!cells.has(key)) cells.set(key, []); cells.get(key).push(k);
      }
    }
  }
  return (x, z) => {
    let best = null;
    for (const k of cells.get(Math.floor(x / cs) + ',' + Math.floor(z / cs)) || []) {
      const {t, d} = tris[k];
      const u = ((t[5] - t[8]) * (x - t[6]) + (t[6] - t[3]) * (z - t[8])) / d;
      const v = ((t[8] - t[2]) * (x - t[6]) + (t[0] - t[6]) * (z - t[8])) / d;
      if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
      const y = u * t[1] + v * t[4] + (1 - u - v) * t[7];
      if (best === null || y > best) best = y;
    }
    return best;
  };
}
