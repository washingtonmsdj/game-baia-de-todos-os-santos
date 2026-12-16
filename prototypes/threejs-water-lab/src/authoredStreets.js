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
// Rede inteira empacotada por setores (tools/world/package_authored_network.py)
export const AUTHORED_NETWORK_URL = '/data/authored-streets/network/manifest.json';
export const NETWORK_PACKAGE_SCHEMA = 'authored-streets-network-package/v1';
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

export function validarAuthoredStreets(doc, {aceitarParcial = false} = {}) {
  // aceitarParcial: só laboratório/teste — aceita candidata parcial cujo único
  // problema são bloqueios declarados (nenhum erro duro). O jogo (?ruas=1)
  // continua fail-closed (padrão false).
  const erros = [];
  if (doc?.schema !== SCHEMA) erros.push('schema esperado ' + SCHEMA);
  if (doc?.approved !== false) erros.push('approved deve ser false (candidata)');
  const parcialOk = aceitarParcial && doc?.status === 'candidate_partial' &&
    Array.isArray(doc?.gates?.hard_errors) && doc.gates.hard_errors.length === 0;
  if (!doc?.gates?.passed && !parcialOk) erros.push('gates do gerador reprovados');
  if (!Array.isArray(doc?.meshes) || !doc.meshes.length) erros.push('sem malhas');
  const lista = v => Array.isArray(v) || ArrayBuffer.isView(v);
  for (const m of doc?.meshes || []) {
    if (!lista(m.positions) || m.positions.length % 3) erros.push('positions inválido: ' + m.role);
    if (!lista(m.indices) || m.indices.length % 3) erros.push('indices inválido: ' + m.role);
  }
  return {ok: erros.length === 0, erros};
}

export async function carregarAuthoredStreets(fetchFn, url = AUTHORED_STREETS_URL, opcoes = {}) {
  try {
    const r = await fetchFn(url);
    if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + url);
    const doc = await r.json();
    const v = validarAuthoredStreets(doc, opcoes);
    if (!v.ok) throw new Error(v.erros.join('; '));
    return {doc, resumo: {loaded: true, url, approved: false, status: doc.status, stats: doc.stats}};
  } catch (e) {
    return {doc: null, resumo: {loaded: false, url, erro: String(e?.message || e)}};
  }
}

// A física do slice (lateralCollision.partitionCollision) valida malhas com
// Array.isArray: arrays tipados do pacote setorizado seriam descartados (chão
// sumia, jogador caía). A física recebe arrays comuns; o visual segue tipado.
const comoArray = v => (ArrayBuffer.isView(v) ? Array.from(v) : v);

export function camadasFisicas(doc) {
  const ground = doc.meshes.filter(m => m.layer === 'collision' && m.collision === 'ground')
    .map(m => ({id: 'authored-streets:ground', role: 'authored_ground', positions: comoArray(m.positions),
      indices: comoArray(m.indices), approved: false, source: doc.generated_by}));
  const lateral = doc.meshes.filter(m => m.layer === 'collision' && m.collision === 'lateral')
    .map(m => ({id: 'authored-streets:lateral', role: 'lateral_collision',
      sourceObject: 'authored-streets:' + doc.id, sourceRevision: doc.provenance?.slice_source?.revision ?? null,
      positions: comoArray(m.positions), indices: comoArray(m.indices), approved: false}));
  // terreno inteiro da área (perfil network): colisão contínua fora das
  // ruas; NÃO entra na cobertura (não recorta a cidade visual)
  const terrain = doc.meshes.filter(m => m.layer === 'collision' && m.collision === 'terrain')
    .map(m => ({id: 'authored-streets:terrain', role: 'terrain', name: 'AUTHORED_STREETS | terreno inteiro',
      positions: comoArray(m.positions), indices: comoArray(m.indices), approved: false, source: m.source ?? null}));
  return {ground, lateral, terrain};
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
  const out = Array.isArray(p) ? p.slice() : Array.from(p); const ind = []; let tocados = 0, gerados = 0;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const tri = [0, 1, 2].map(k => [p[idx[i + k] * 3], p[idx[i + k] * 3 + 1], p[idx[i + k] * 3 + 2]]);
    const r = recortarTrianguloExato(tri, cob);
    if (r === null) { ind.push(idx[i], idx[i + 1], idx[i + 2]); continue; }
    tocados++;
    for (const t of r) { const b = out.length / 3; for (const v of t) out.push(...v); ind.push(b, b + 1, b + 2); gerados++; }
  }
  return {mesh: {...mesh, positions: out, indices: ind}, tocados, gerados};
}

// ------------------------------------------------ rede inteira por setores
async function sha256Hex(buf) {
  const c = globalThis.crypto?.subtle;
  if (!c) return null;                              // sem WebCrypto: não verifica (declarado no resumo)
  const h = new Uint8Array(await c.digest('SHA-256', buf));
  return Array.from(h, b => b.toString(16).padStart(2, '0')).join('');
}

// Carrega o pacote setorizado e monta um documento equivalente ao JSON único
// (malhas com arrays tipados direto do binário, sem parse). Fail-closed:
// schema, approved=false, gates do gerador e sha256 de cada arquivo.
export async function carregarRedeAutoral(fetchFn, url = AUTHORED_NETWORK_URL, opcoes = {}) {
  const {aceitarParcial = false, verificarHash = true} = opcoes;
  const t0 = (globalThis.performance?.now?.() ?? Date.now());
  try {
    const r = await fetchFn(url);
    if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + url);
    const man = await r.json();
    if (man?.schema !== NETWORK_PACKAGE_SCHEMA) throw new Error('schema do pacote esperado ' + NETWORK_PACKAGE_SCHEMA);
    if (man.approved !== false) throw new Error('approved deve ser false (candidata)');
    if (!man.gates?.passed && !(aceitarParcial && (man.gates?.hard_errors?.length ?? 1) === 0))
      throw new Error('gates do gerador reprovados: ' + (man.gates?.hard_errors || []).join('; '));
    const base = url.slice(0, url.lastIndexOf('/') + 1);
    const baixar = async (file, bytes, sha) => {
      const rr = await fetchFn(base + file);
      if (!rr.ok) throw new Error('HTTP ' + rr.status + ' em ' + file);
      const buf = await rr.arrayBuffer();
      if (buf.byteLength !== bytes) throw new Error('tamanho divergente em ' + file);
      if (verificarHash) {
        const h = await sha256Hex(buf);
        if (h !== null && h !== sha) throw new Error('sha256 divergente em ' + file);
      }
      return buf;
    };
    const [gbuf, ...sbufs] = await Promise.all([
      baixar(man.global.file, man.global.bytes, man.global.sha256),
      ...man.sectors.map(s => baixar(s.file, s.bytes, s.sha256)),
    ]);
    const glob = JSON.parse(new TextDecoder().decode(gbuf));
    const meshes = [];
    man.sectors.forEach((s, i) => {
      const buf = sbufs[i];
      for (const e of s.meshes) {
        const positions = new Float32Array(buf, e.positions[0], e.positions[1]);
        const indices = new Uint32Array(buf, e.indices[0], e.indices[1]);
        const {positions: _p, indices: _i, ...meta} = e;
        meshes.push({...meta, sector: s.id, positions, indices});
      }
    });
    const doc = {schema: SCHEMA, id: man.id, status: man.status, approved: false,
      generated_by: glob.generated_by, gates: {passed: man.gates.passed, hard_errors: man.gates.hard_errors},
      provenance: {package: url, doc_sha256: man.source.doc_sha256}, meshes,
      decals: glob.decals, navigation: glob.navigation, road_network: glob.road_network,
      building_collision: glob.building_collision, sectors: man.sectors.map(s => ({id: s.id, bounds_xz: s.bounds_xz}))};
    const v = validarAuthoredStreets(doc, {aceitarParcial});
    if (!v.ok) throw new Error(v.erros.join('; '));
    const ms = (globalThis.performance?.now?.() ?? Date.now()) - t0;
    return {doc, resumo: {loaded: true, url, approved: false, status: man.status, setores: man.sectors.length,
      bytes: man.global.bytes + man.sectors.reduce((a, s) => a + s.bytes, 0), hashVerificado: verificarHash && !!globalThis.crypto?.subtle,
      ms: Math.round(ms)}};
  } catch (e) {
    return {doc: null, resumo: {loaded: false, url, erro: String(e?.message || e)}};
  }
}

// Ruas autorais com fallback declarado: rede inteira (pacote) -> corredor
// gated (JSON único) -> sem ruas. O motivo de cada queda fica no resumo.
export async function carregarRuasAutorais(fetchFn, {rede = true, redeUrl = AUTHORED_NETWORK_URL,
  corredorUrl = AUTHORED_STREETS_URL, aceitarParcial = false} = {}) {
  const tentativas = [];
  if (rede) {
    const r = await carregarRedeAutoral(fetchFn, redeUrl, {aceitarParcial});
    tentativas.push({fonte: 'rede', ...r.resumo});
    if (r.doc) return {doc: r.doc, resumo: {...r.resumo, fonte: 'rede', tentativas}};
  }
  const c = await carregarAuthoredStreets(fetchFn, corredorUrl, {aceitarParcial});
  tentativas.push({fonte: 'corredor', ...c.resumo});
  if (c.doc) return {doc: c.doc, resumo: {...c.resumo, fonte: 'corredor', fallback: rede, tentativas}};
  return {doc: null, resumo: {loaded: false, fonte: null, fallback: true, tentativas,
    erro: tentativas.map(t => t.fonte + ': ' + t.erro).join(' | ')}};
}

// Remonta uma malha recortada a partir do pacote (mesma saída do recorte ao
// vivo: triângulos intocados + pedaços, só posição/normal).
function remontarMalha(o, ent) {
  const g = o.geometry, pos = g.attributes.position;
  const index = g.index ? g.index.array : null;
  const n = index ? index.length / 3 : pos.count / 3;
  let keepN = 0;
  for (let t = 0; t < n; t++) if (!(ent.tocados[t >> 3] & (1 << (t & 7)))) keepN += 3;
  const out = new Float32Array(keepN * 3 + ent.extra.length);
  let oi = 0;
  for (let t = 0; t < n; t++) {
    if (ent.tocados[t >> 3] & (1 << (t & 7))) continue;
    for (let k = 0; k < 3; k++) {
      const id = index ? index[3 * t + k] : 3 * t + k;
      out[oi++] = pos.getX(id); out[oi++] = pos.getY(id); out[oi++] = pos.getZ(id);
    }
  }
  out.set(ent.extra, oi);
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(out, 3)); ng.computeVertexNormals();
  o.geometry = ng; g.dispose();
}

// Recorte da cidade visual a partir do pacote preparado offline (sem o custo
// do recorte no carregamento). Malha sem entrada ou com assinatura diferente
// (GLB/documento mudou) cai no recorte ao vivo, contada no relatório.
export function aplicarRecortePreparado(root, doc, pacote, filtroNome = FILTRO_RECORTE_CENA) {
  const rel = {preparadas: 0, aoVivo: 0, motivoAoVivo: [], malhas: []};
  const valido = pacote && pacote.doc_sha256 && pacote.doc_sha256 === doc?.provenance?.doc_sha256;
  if (!valido) {
    rel.motivoAoVivo.push(pacote ? 'pacote de outro documento' : 'sem pacote');
    const r = recortarCenaSobAutoral(root, doc, filtroNome);
    rel.aoVivo = r.length; rel.malhas = r; return rel;
  }
  const porChave = new Map(pacote.entradas.map(e => [e.chave + '#' + e.triangulos, e]));
  const vivas = [];
  root.traverse(o => {
    if (!o.isMesh || !(filtroNome.test(o.name || '') || filtroNome.test(o.parent?.name || ''))) return;
    const g = o.geometry; if (!g?.attributes?.position) return;
    const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    const ent = porChave.get(chaveMalha(o) + '#' + n);
    if (ent && ent.assinatura === assinaturaGeometria(g)) { remontarMalha(o, ent); rel.preparadas++; return; }
    if (ent) rel.motivoAoVivo.push('assinatura divergente: ' + chaveMalha(o));
    vivas.push(o);
  });
  // só as malhas não cobertas pelo pacote passam pelo recorte ao vivo; as que
  // o pacote diz intocadas (sem entrada e assinatura conhecida) ficam como estão
  const conhecidas = new Set(pacote.intocadas || []);
  let cob = null;
  for (const o of vivas) {
    if (conhecidas.has(chaveMalha(o) + '#' + assinaturaGeometria(o.geometry))) continue;
    cob = cob || criarCoberturaExata(doc);
    const r = recortarMalhaCena(o, cob, null);
    if (r) { rel.aoVivo++; rel.malhas.push(r); }
  }
  return rel;
}

// Serializa o que recortarCenaSobAutoral(..., {gravar}) registrou:
// cabeçalho JSON + binário (bitmap de triângulos tocados + Float32 extras).
export function serializarRecortePreparado(entradas, intocadas, docSha256, origem) {
  let bytes = 0;
  const cab = entradas.map(e => {
    const t0 = bytes; bytes += e.tocados.byteLength; bytes = (bytes + 3) & ~3;
    const x0 = bytes; bytes += e.extra.byteLength;
    return {chave: e.chave, triangulos: e.triangulos, assinatura: e.assinatura,
      tocados: [t0, e.tocados.byteLength], extra: [x0, e.extra.length]};
  });
  const bin = new Uint8Array(bytes);
  entradas.forEach((e, i) => {
    bin.set(e.tocados, cab[i].tocados[0]);
    bin.set(new Uint8Array(e.extra.buffer, e.extra.byteOffset, e.extra.byteLength), cab[i].extra[0]);
  });
  return {json: {schema: 'authored-streets-glb-clip/v1', doc_sha256: docSha256, origem,
    filtro: String(FILTRO_RECORTE_CENA), entradas: cab, intocadas, bin_bytes: bytes}, bin};
}

export async function carregarRecortePreparado(fetchFn, url) {
  try {
    const r = await fetchFn(url); if (!r.ok) throw new Error('HTTP ' + r.status);
    const cab = await r.json();
    const rb = await fetchFn(url.replace(/\.json$/, '.bin')); if (!rb.ok) throw new Error('HTTP ' + rb.status + ' (bin)');
    const buf = await rb.arrayBuffer();
    if (buf.byteLength !== cab.bin_bytes) throw new Error('binário com tamanho divergente');
    const entradas = cab.entradas.map(e => ({...e, tocados: new Uint8Array(buf, e.tocados[0], e.tocados[1]),
      extra: new Float32Array(buf, e.extra[0], e.extra[1])}));
    return {pacote: {doc_sha256: cab.doc_sha256, entradas, intocadas: cab.intocadas || []}, erro: null};
  } catch (e) {
    return {pacote: null, erro: String(e?.message || e)};
  }
}

// Config do slice com chão/lateral autorais: fita antiga sai, terreno é
// recortado sob a cobertura, chão e lateral autorais entram com role.
export function aplicarAuthoredStreets(config, doc) {
  const cobertura = criarIndiceCobertura(doc);
  const {ground, lateral, terrain} = camadasFisicas(doc);
  const surfaces = [];
  const relatorio = {removidas: [], recortadas: [], terrenoInteiro: terrain.length > 0};
  // com terreno inteiro no documento, o terreno do recorte urbano sai (o
  // documento já traz o terreno da área toda recortado de forma exata
  // offline); sem ele (corredor), o terreno do recorte é recortado aqui
  const cobExata = terrain.length ? null : criarCoberturaExata(doc);
  for (const s of config.surfaces || []) {
    if (REPLACED_SLICE_ROLES.has(s.role)) { relatorio.removidas.push(s.name || s.role); continue; }
    if (s.role === 'terrain' && terrain.length) { relatorio.removidas.push(s.name || s.role); continue; }
    if (s.role === 'terrain') {
      const r = recortarMalhaExata(s, cobExata);
      relatorio.recortadas.push({name: s.name, triangulos_recortados: r.tocados, pedacos_gerados: r.gerados});
      surfaces.push(r.mesh);
    } else surfaces.push(s);
  }
  for (const g of ground) surfaces.push(g);
  for (const t of terrain) surfaces.push(t);
  // colisão de prédio: pegada candidata recortada pela rua autoral (offline,
  // tools/world/authored_streets.py building_collision); sem ela, a pegada
  // OSM do recorte avança sobre pista/calçada como parede invisível
  let obstacles = config.obstacles;
  const bc = doc.building_collision;
  if (bc && Array.isArray(bc.obstacles)) {
    obstacles = bc.obstacles;
    relatorio.predios = {fonte: bc.source, pecas: bc.obstacles.length, area_removida_m2: bc.removed_m2};
  }
  return {
    config: {...config, surfaces, obstacles, lateralCollision: [...(config.lateralCollision || []), ...lateral],
      authoredStreets: {id: doc.id, approved: false, status: doc.status}},
    relatorio, cobertura,
  };
}

// Recorta, numa cena Three, as malhas antigas de chão/fita sob a cobertura.
// ---------------------------------------------------- recorte exato (XZ)
// Mesmo algoritmo de tools/world/authored_streets.py (resolve_overlaps):
// triângulo menos triângulos convexos, alturas no plano do original.
function clipHalf(poly, a, b, keepLeft) {
  // pente fino r11: side inline e reaproveitado (sq vira o sp seguinte);
  // mesma aritmetica e mesma ordem de saida, metade das avaliacoes.
  const out = [];
  const dx = b[0] - a[0], dz = b[1] - a[1], n = poly.length;
  if (!n) return out;
  let P = poly[0], sp = dx * (P[2] - a[1]) - dz * (P[0] - a[0]);
  for (let i = 0; i < n; i++) {
    const Q = poly[(i + 1) % n];
    const sq = dx * (Q[2] - a[1]) - dz * (Q[0] - a[0]);
    const inP = keepLeft ? sp >= 0 : sp <= 0, inQ = keepLeft ? sq >= 0 : sq <= 0;
    if (inP) out.push(P);
    if (inP !== inQ) { const t = sp / (sp - sq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t, P[2] + (Q[2] - P[2]) * t]); }
    P = Q; sp = sq;
  }
  const d = [];
  for (const v of out) if (!d.length || Math.abs(v[0] - d[d.length - 1][0]) > 1e-9 || Math.abs(v[2] - d[d.length - 1][2]) > 1e-9) d.push(v);
  if (d.length > 1 && Math.abs(d[0][0] - d[d.length - 1][0]) <= 1e-9 && Math.abs(d[0][2] - d[d.length - 1][2]) <= 1e-9) d.pop();
  return d;
}
// pente fino r14: os dois lados da mesma aresta num passe so --
// [clipHalf(poly,a,b,false), clipHalf(poly,a,b,true)] com os `side`
// avaliados uma vez (o subtractTri chamava os dois por aresta).
// Vertice sobre a aresta (side=0) entra nos dois, como antes; a
// interseccao e calculada uma vez e copiada p/ cada lado que cruza.
function clipBoth(poly, a, b) {
  const fora = [], dentro = [];
  const dx = b[0] - a[0], dz = b[1] - a[1], n = poly.length;
  if (!n) return [fora, dentro];
  let fX = 0, fZ = 0, dX = 0, dZ = 0;   // ultimo mantido de cada lado
  let P = poly[0], sp = dx * (P[2] - a[1]) - dz * (P[0] - a[0]);
  for (let i = 0; i < n; i++) {
    const Q = poly[(i + 1) % n];
    const sq = dx * (Q[2] - a[1]) - dz * (Q[0] - a[0]);
    const fP = sp <= 0, fQ = sq <= 0, dP = sp >= 0, dQ = sq >= 0;
    if (fP && (!fora.length || Math.abs(P[0] - fX) > 1e-9 || Math.abs(P[2] - fZ) > 1e-9)) { fora.push(P); fX = P[0]; fZ = P[2]; }
    if (dP && (!dentro.length || Math.abs(P[0] - dX) > 1e-9 || Math.abs(P[2] - dZ) > 1e-9)) { dentro.push(P); dX = P[0]; dZ = P[2]; }
    const cF = fP !== fQ, cD = dP !== dQ;
    if (cF || cD) {
      const t = sp / (sp - sq), x = P[0] + (Q[0] - P[0]) * t, y = P[1] + (Q[1] - P[1]) * t, z = P[2] + (Q[2] - P[2]) * t;
      if (cF && (!fora.length || Math.abs(x - fX) > 1e-9 || Math.abs(z - fZ) > 1e-9)) { fora.push([x, y, z]); fX = x; fZ = z; }
      if (cD && (!dentro.length || Math.abs(x - dX) > 1e-9 || Math.abs(z - dZ) > 1e-9)) { dentro.push([x, y, z]); dX = x; dZ = z; }
    }
    P = Q; sp = sq;
  }
  if (fora.length > 1 && Math.abs(fora[0][0] - fora[fora.length - 1][0]) <= 1e-9 && Math.abs(fora[0][2] - fora[fora.length - 1][2]) <= 1e-9) fora.pop();
  if (dentro.length > 1 && Math.abs(dentro[0][0] - dentro[dentro.length - 1][0]) <= 1e-9 && Math.abs(dentro[0][2] - dentro[dentro.length - 1][2]) <= 1e-9) dentro.pop();
  return [fora, dentro];
}
const area2 = poly => { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[2] - b[0] * a[2]; } return Math.abs(s) / 2; };
function satOverlap(P, Q, eps = 1e-3) {
  for (const poly of [P, Q]) for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]; const ax = b[2] - a[2], az = -(b[0] - a[0]);
    if (Math.abs(ax) < 1e-9 && Math.abs(az) < 1e-9) continue;
    let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
    for (const v of P) { const d = ax * v[0] + az * v[2]; if (d < p0) p0 = d; if (d > p1) p1 = d; }
    for (const v of Q) { const d = ax * v[0] + az * v[2]; if (d < q0) q0 = d; if (d > q1) q1 = d; }
    // pente fino r11: separacao clara rejeita sem hypot; eps*L so no quase-toque
    if (p1 <= q0 || q1 <= p0) return false;
    const L = Math.hypot(ax, az);
    if (p1 <= q0 + eps * L || q1 <= p0 + eps * L) return false;
  }
  return true;
}
// pente fino r16: eixos SAT de Q com as projecoes de Q e L, uma vez por
// candidato (antes satOverlap recalculava por peca). Mesma aritmetica e
// mesma ordem de vertices do satOverlap; aresta degenerada fora, como la.
function eixosSat(Q) {
  const eixos = [];
  for (let i = 0; i < Q.length; i++) {
    const a = Q[i], b = Q[(i + 1) % Q.length]; const ax = b[2] - a[2], az = -(b[0] - a[0]);
    if (Math.abs(ax) < 1e-9 && Math.abs(az) < 1e-9) continue;
    let q0 = Infinity, q1 = -Infinity;
    for (const v of Q) { const d = ax * v[0] + az * v[2]; if (d < q0) q0 = d; if (d > q1) q1 = d; }
    eixos.push([ax, az, q0, q1, Math.hypot(ax, az)]);
  }
  return eixos;
}
// satOverlap(P, Q) com os eixos de Q cacheados (r16): eixos de P como
// antes, depois os de Q so projetando P. Mesma ordem, mesmo resultado.
function satOverlapEixos(P, Q, eixos, eps = 1e-3) {
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length]; const ax = b[2] - a[2], az = -(b[0] - a[0]);
    if (Math.abs(ax) < 1e-9 && Math.abs(az) < 1e-9) continue;
    let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
    for (const v of P) { const d = ax * v[0] + az * v[2]; if (d < p0) p0 = d; if (d > p1) p1 = d; }
    for (const v of Q) { const d = ax * v[0] + az * v[2]; if (d < q0) q0 = d; if (d > q1) q1 = d; }
    if (p1 <= q0 || q1 <= p0) return false;
    const L = Math.hypot(ax, az);
    if (p1 <= q0 + eps * L || q1 <= p0 + eps * L) return false;
  }
  for (const e of eixos) {
    const ax = e[0], az = e[1], q0 = e[2], q1 = e[3];
    let p0 = Infinity, p1 = -Infinity;
    for (const v of P) { const d = ax * v[0] + az * v[2]; if (d < p0) p0 = d; if (d > p1) p1 = d; }
    if (p1 <= q0 || q1 <= p0) return false;
    if (p1 <= q0 + eps * e[4] || q1 <= p0 + eps * e[4]) return false;
  }
  return true;
}
// pente fino r13: AABB XZ p/ rejeitar antes do SAT. Gap >= eps (o eps do
// satOverlap) num eixo => satOverlap retornaria false (equivalencia provada
// na VM: 400 mil poligonos convexos/nao-convexos, 0 diffs); sem gap, o SAT
// decide como antes. AABB exato dos vertices (cob.aabbs e Float32, nao serve
// p/ decisao no limite do eps).
function aabbXZ(poly) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const v of poly) {
    if (v[0] < x0) x0 = v[0]; if (v[0] > x1) x1 = v[0];
    if (v[2] < z0) z0 = v[2]; if (v[2] > z1) z1 = v[2];
  }
  return [x0, x1, z0, z1];
}
const aabbLonge = (A, B) => A[1] <= B[0] - 1e-3 || B[1] <= A[0] - 1e-3 ||
  A[3] <= B[2] - 1e-3 || B[3] <= A[2] - 1e-3;
// Recorte sensível a altura e inclinação. A cobertura autoral (chão de colisão)
// só apaga terreno visual que está NA MESMA SUPERFÍCIE: planta E cota. Antes o
// recorte era só em planta: onde a rua passa ao pé de uma ribanceira, a face
// íngreme (e tudo que está acima/abaixo da pista na mesma coluna) era apagada
// e o buraco ficava aberto até o céu — a rede cobria isso com muros de 25-41 m.
//  - face de escarpa (declive >= declive_max_graus) nunca é recortada pela planta;
//  - terreno mais de abaixo_m ABAIXO da superfície autoral (aterro, nível
//    inferior) ou mais de acima_m ACIMA dela (encosta sobre a pista) fica.
// Medido no recorte do MVP: 91% da área coberta está a +-0,5 m da superfície
// autoral; a cauda fora da faixa é majoritariamente face íngreme (~75 graus).
export const RECORTE = {declive_max_graus: 55, abaixo_m: 2.0, acima_m: 5.0};
const COS_DECLIVE_MAX = Math.cos(RECORTE.declive_max_graus * Math.PI / 180);
function declivePlano(tri) {
  const [A, B, C] = tri;
  const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const L = Math.hypot(nx, ny, nz);
  return L < 1e-12 ? 1 : Math.abs(ny) / L;           // cos do ângulo com a vertical
}
// Recorta o polígono 3D pela faixa d = yAt(x,z) - y(superfície) em [lo, hi].
// d é linear no plano do triângulo de cobertura: interpolação exata nas arestas.
function clipFaixaAltura(poly, yAt, lo, hi) {
  const dist = v => yAt(v[0], v[2]) - v[1];
  const cortar = (pts, f) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const P = pts[i], Q = pts[(i + 1) % pts.length], fp = f(P), fq = f(Q);
      if (fp >= 0) out.push(P);
      if ((fp >= 0) !== (fq >= 0)) { const t = fp / (fp - fq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t, P[2] + (Q[2] - P[2]) * t]); }
    }
    return out;
  };
  let r = cortar(poly, v => dist(v) - lo);
  if (r.length >= 3) r = cortar(r, v => hi - dist(v));
  return r.length >= 3 ? r : null;
}
// Parte do triângulo de cobertura `o` que está na faixa de altura do terreno
// (plano de `tri`). null: nenhuma; o próprio `o`: inteiro; polígono: parcial.
function regiaoNaFaixa(o, yAt) {
  let dentro = 0, acima = 0, abaixo = 0;
  for (const v of o) {
    const d = yAt(v[0], v[2]) - v[1];
    if (d > RECORTE.acima_m) acima++; else if (d < -RECORTE.abaixo_m) abaixo++; else dentro++;
  }
  if (dentro === 3) return o;
  if (acima === 3 || abaixo === 3) return null;
  return clipFaixaAltura(o, yAt, -RECORTE.abaixo_m, RECORTE.acima_m);
}
// pente fino r17: bucket da celula por chave numerica quando existe
// (mesmo array do cells string); fora da faixa ou sem cellsNum, o
// caminho de sempre.
function bucketCelula(cob, gx, gz) {
  if (cob.cellsNum && gx >= -32768 && gx < 32768 && gz >= -32768 && gz < 32768)
    return cob.cellsNum.get((gx + 32768) * 65536 + (gz + 32768));
  return cob.cells.get(gx + ',' + gz);
}
// Ponto XZ coberto por superfície autoral na faixa de altura de y (terreno).
function pontoCobertoFaixa(cob, x, z, y) {
  const bucket = bucketCelula(cob, Math.floor(x / cob.cs), Math.floor(z / cob.cs));
  if (!bucket) return false;
  for (const k of bucket) {
    const t = cob.tris[k];
    const dd = (t[1][0] - t[0][0]) * (t[2][2] - t[0][2]) - (t[1][2] - t[0][2]) * (t[2][0] - t[0][0]);
    if (Math.abs(dd) < 1e-12) continue;
    const w0 = ((t[1][0] - x) * (t[2][2] - z) - (t[1][2] - z) * (t[2][0] - x)) / dd;
    const w1 = ((t[2][0] - x) * (t[0][2] - z) - (t[2][2] - z) * (t[0][0] - x)) / dd;
    if (w0 >= -1e-9 && w1 >= -1e-9 && 1 - w0 - w1 >= -1e-9) {
      const d = y - (w0 * t[0][1] + w1 * t[1][1] + (1 - w0 - w1) * t[2][1]);
      if (d >= -RECORTE.abaixo_m && d <= RECORTE.acima_m) return true;
    }
  }
  return false;
}
// pente fino r15: primeira aresta do tri na orientacao que o subtractTri
// usa (t normalizado p/ area >= 0, invertendo se preciso), ou null se
// degenerada. Peca com todos os vertices fora dessa aresta (side <= 0,
// mesma aritmetica do clipBoth), ja dedupada e area2 > 2e-5 tem
// subtractTri(peca, tri) === [peca]: o 1o clip devolve a peca inteira
// como unico outside e o rest (vertices sobre a aresta, colinear) tem
// area ~0, sem piece nas arestas seguintes. Pular o subtractTri nessas
// pecas nao muda fragmentacao, ordem nem o filtro de lasca; AABB longe
// sozinho fragmentaria nas extensoes das outras arestas.
// pente fino r16: t normalizado (planta, area >= 0) calculado uma vez
// por candidato e reusado pela primeira aresta e por todas as pecas no
// subtractTriT -- antes primeiraAresta e subtractTri recalculavam o
// mesmo map+area+reverse a cada encontro/peca. Prefixo identico ao dos
// dois; t nunca e mutado depois (clipBoth so le a/b).
function arestasNormalizadas(tri) {
  let t = tri.map(v => [v[0], v[2]]);
  const n = t.length;
  let ar = 0;
  for (let i = 0; i < n; i++) ar += t[i][0] * t[(i + 1) % n][1] - t[(i + 1) % n][0] * t[i][1];
  if (ar < 0) t = t.slice().reverse();
  return t;
}
function primeiraArestaDe(t) {
  const a = t[0], b = t[1], dx = b[0] - a[0], dz = b[1] - a[1];
  return dx === 0 && dz === 0 ? null : [a[0], a[1], dx, dz];
}
function foraDaPrimeiraAresta(poly, aresta) {
  if (!aresta || poly.length < 3) return false;
  const ax = aresta[0], az = aresta[1], dx = aresta[2], dz = aresta[3];
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const v = poly[i], w = poly[(i + 1) % poly.length];
    if (dx * (v[2] - az) - dz * (v[0] - ax) > 0) return false;
    if (Math.abs(w[0] - v[0]) <= 1e-9 && Math.abs(w[2] - v[2]) <= 1e-9) return false;
    s += v[0] * w[2] - w[0] * v[2];
  }
  return Math.abs(s) / 2 > 2e-5;
}
// poly menos polígono convexo (triângulo ou n-gon), em planta.
function subtractTriT(poly, t) {   // t = arestasNormalizadas(tri), cacheado por candidato (r16)
  const n = t.length;
  const pieces = []; let rest = poly;
  for (let i = 0; i < n; i++) {
    const a = t[i], b = t[(i + 1) % n];
    const par = clipBoth(rest, a, b);   // outside+rest num passe (r14)
    const outside = par[0];
    if (outside.length >= 3 && area2(outside) > 2e-5) pieces.push(outside);
    rest = par[1];
    if (rest.length < 3) break;
  }
  return pieces;
}
// Índice dos triângulos de cobertura (chão de colisão autoral).
// Células de 2 m + AABB plano por triângulo + carimbo de dedupe: com a rede
// inteira são ~383 mil triângulos de cobertura e buckets de até ~1,9 mil;
// Set/sort e subtração exata contra todos os candidatos explodiam (peças
// fragmentando a cada triângulo sobreposto em planta) e o recorte do
// terreno passava de minutos. Ver recortarTrianguloExato.
export function criarCoberturaExata(doc) {
  const tris = []; const cells = new Map(); const cellsNum = new Map(); const cs = 2;
  let bounds = null;
  for (const m of camadasFisicas(doc).ground) {
    const p = m.positions, idx = m.indices;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const t = [[p[a], p[a + 1], p[a + 2]], [p[b], p[b + 1], p[b + 2]], [p[c], p[c + 1], p[c + 2]]];
      const k = tris.push(t) - 1;
      const minX = Math.min(t[0][0], t[1][0], t[2][0]), maxX = Math.max(t[0][0], t[1][0], t[2][0]);
      const minZ = Math.min(t[0][2], t[1][2], t[2][2]), maxZ = Math.max(t[0][2], t[1][2], t[2][2]);
      if (!bounds) bounds = {minX, maxX, minZ, maxZ};
      else {
        bounds.minX = Math.min(bounds.minX, minX); bounds.maxX = Math.max(bounds.maxX, maxX);
        bounds.minZ = Math.min(bounds.minZ, minZ); bounds.maxZ = Math.max(bounds.maxZ, maxZ);
      }
      for (let gx = Math.floor(minX / cs); gx <= Math.floor(maxX / cs); gx++)
        for (let gz = Math.floor(minZ / cs); gz <= Math.floor(maxZ / cs); gz++) {
          const key = gx + ',' + gz; let bucket = cells.get(key);
          if (!bucket) {
            cells.set(key, bucket = []);
            if (gx >= -32768 && gx < 32768 && gz >= -32768 && gz < 32768)
              cellsNum.set((gx + 32768) * 65536 + (gz + 32768), bucket);
          }
          bucket.push(k);
        }
    }
  }
  const aabbs = new Float32Array(tris.length * 4);
  tris.forEach((t, k) => {
    aabbs[k * 4] = Math.min(t[0][0], t[1][0], t[2][0]);
    aabbs[k * 4 + 1] = Math.max(t[0][0], t[1][0], t[2][0]);
    aabbs[k * 4 + 2] = Math.min(t[0][2], t[1][2], t[2][2]);
    aabbs[k * 4 + 3] = Math.max(t[0][2], t[1][2], t[2][2]);
  });
  // coeficientes planos p/ pontoCoberto nao perseguir arrays aninhados
  const flat = new Float64Array(tris.length * 7);
  tris.forEach((t, k) => {
    const o = k * 7;
    flat[o] = t[0][0]; flat[o + 1] = t[0][2]; flat[o + 2] = t[1][0]; flat[o + 3] = t[1][2];
    flat[o + 4] = t[2][0]; flat[o + 5] = t[2][2];
    flat[o + 6] = (t[1][0] - t[0][0]) * (t[2][2] - t[0][2]) - (t[1][2] - t[0][2]) * (t[2][0] - t[0][0]);
  });
  return {tris, cells, cellsNum, cs, bounds, aabbs, flat, _stamp: new Int32Array(tris.length), _q: 0,
    _candCache: [], _candStamp: new Int32Array(tris.length), _candQ: 0};
}
// Ponto XZ dentro de algum triângulo de cobertura da célula de 2 m?
function pontoCoberto(cob, x, z) {
  const bucket = bucketCelula(cob, Math.floor(x / cob.cs), Math.floor(z / cob.cs));
  if (!bucket) return false;
  if (cob.flat) {
    const f = cob.flat;
    for (const k of bucket) {
      const o = k * 7, dd = f[o + 6];
      if (Math.abs(dd) < 1e-12) continue;
      const w0 = ((f[o + 2] - x) * (f[o + 5] - z) - (f[o + 3] - z) * (f[o + 4] - x)) / dd;
      if (w0 < -1e-9) continue;
      const w1 = ((f[o + 4] - x) * (f[o + 1] - z) - (f[o + 5] - z) * (f[o] - x)) / dd;
      if (w1 >= -1e-9 && 1 - w0 - w1 >= -1e-9) return true;
    }
    return false;
  }
  for (const k of bucket) {
    const t = cob.tris[k];
    const dd = (t[1][0] - t[0][0]) * (t[2][2] - t[0][2]) - (t[1][2] - t[0][2]) * (t[2][0] - t[0][0]);
    if (Math.abs(dd) < 1e-12) continue;
    const w0 = ((t[1][0] - x) * (t[2][2] - z) - (t[1][2] - z) * (t[2][0] - x)) / dd;
    const w1 = ((t[2][0] - x) * (t[0][2] - z) - (t[2][2] - z) * (t[0][0] - x)) / dd;
    if (w0 >= -1e-9 && w1 >= -1e-9 && 1 - w0 - w1 >= -1e-9) return true;
  }
  return false;
}
// Recorte por células (caminho denso): subdivide o triângulo de terreno e
// classifica por amostras de cobertura nas células de 2 m. Homogêneo coberto
// sai, homogêneo descoberto sem candidato no AABB fica; a faixa de fronteira
// desce até ~0,5 m e decide pelo centróide. Limitado e sem explosão de
// peças; a fronteira pode desviar <= ~0,5 m do recorte exato (medido em
// scripts/test-authored-runtime-escala.mjs, 20 mil pontos).
// Máscara raster da cobertura (0,5 m), construída uma vez no primeiro
// recorte denso: classifica amostras em O(1) em vez de varrer o bucket da
// célula de 2 m (até ~1,9 mil triângulos) a cada amostra da subdivisão.
// Recorte EXATO por célula da grade de cobertura: o triângulo de terreno é
// cortado nas células de 2 m e cada pedaço só enfrenta os candidatos da
// própria célula (subtração convexa exata). Sem explosão de fragmentos e sem
// aproximação: nenhum terreno sob a rua e nenhum buraco além de lascas
// < 0,02 m² junto à borda (medido: 0/20 000 pontos cobertos com terreno).
function recortarPorCelulas(tri, cob, yAt) {
  const cs = cob.cs;
  const minX = Math.min(tri[0][0], tri[1][0], tri[2][0]), maxX = Math.max(tri[0][0], tri[1][0], tri[2][0]);
  const minZ = Math.min(tri[0][2], tri[1][2], tri[2][2]), maxZ = Math.max(tri[0][2], tri[1][2], tri[2][2]);
  const limpos = [], pieces = [];
  // cache de candidato por k, mesmo yAt: {o, oAabb, t, aresta0, eixos}
  // -- regiao (r10), AABB (r13) e arestas/eixos (r16) uma vez por
  // candidato. r17: array+carimbo no cob (geracao nova por chamada,
  // o yAt muda) no lugar do Map; mesmo conteudo, sem hash por encontro.
  if (!cob._candStamp || cob._candStamp.length < cob.tris.length) {
    cob._candCache = []; cob._candStamp = new Int32Array(cob.tris.length); cob._candQ = 0;
  }
  if (++cob._candQ > 2000000000) { cob._candStamp.fill(0); cob._candQ = 1; }
  const candQ = cob._candQ, candCache = cob._candCache, candStamp = cob._candStamp;
  const aabbs = cob.aabbs, cobTris = cob.tris;
  // sinal da area em planta: lado de dentro de cada aresta (r17)
  const areaTri = (tri[1][0] - tri[0][0]) * (tri[2][2] - tri[0][2]) -
    (tri[1][2] - tri[0][2]) * (tri[2][0] - tri[0][0]);
  for (let gx = Math.floor(minX / cs); gx <= Math.floor(maxX / cs); gx++)
    for (let gz = Math.floor(minZ / cs); gz <= Math.floor(maxZ / cs); gz++) {
      const x0 = gx * cs, x1 = x0 + cs, z0 = gz * cs, z1 = z0 + cs;
      // celula separada do tri por uma aresta (4 cantos estritamente
      // fora): a intersecao e vazia e os 4 clips dariam pc<3 (r17).
      // Celulas de canto do AABB sao ~metade das visitadas.
      if (areaTri !== 0) {
        let separada = false;
        for (let e = 0; e < 3 && !separada; e++) {
          const a = tri[e], b = tri[(e + 1) % 3];
          const dx = b[0] - a[0], dz = b[2] - a[2];
          const s00 = dx * (z0 - a[2]) - dz * (x0 - a[0]);
          const s10 = dx * (z0 - a[2]) - dz * (x1 - a[0]);
          const s11 = dx * (z1 - a[2]) - dz * (x1 - a[0]);
          const s01 = dx * (z1 - a[2]) - dz * (x0 - a[0]);
          separada = areaTri > 0
            ? (s00 < 0 && s10 < 0 && s11 < 0 && s01 < 0)
            : (s00 > 0 && s10 > 0 && s11 > 0 && s01 > 0);
        }
        if (separada) continue;
      }
      let pc = tri.map(v => [v[0], v[1], v[2]]);
      pc = clipHalf(pc, [x0, z0], [x1, z0], true); if (pc.length < 3) continue;
      pc = clipHalf(pc, [x1, z0], [x1, z1], true); if (pc.length < 3) continue;
      pc = clipHalf(pc, [x1, z1], [x0, z1], true); if (pc.length < 3) continue;
      pc = clipHalf(pc, [x0, z1], [x0, z0], true); if (pc.length < 3) continue;
      const pcAabb = aabbXZ(pc);
      let local = [pc], localAabb = [pcAabb], tocou = false;
      // bucket ja nasce ordenado (k crescente em criarCoberturaExata):
      // slice().sort() por celula/triangulo era o custo dominante do recorte (pente fino r10)
      const bucket = bucketCelula(cob, gx, gz);
      // margem do pre-filtro (r17): gap > eps do aabbLonge mesmo com o
      // arredondamento Float32 de cob.aabbs
      const margem = 2e-3 + Math.max(Math.abs(pcAabb[0]), Math.abs(pcAabb[1]),
        Math.abs(pcAabb[2]), Math.abs(pcAabb[3])) * 1e-6;
      if (bucket) for (let bi = 0; bi < bucket.length; bi++) {
        const k = bucket[bi];
        if (aabbs) {
          const k4 = k * 4;
          if (aabbs[k4] > x1 || aabbs[k4 + 1] < x0 ||
              aabbs[k4 + 2] > z1 || aabbs[k4 + 3] < z0) continue;
          // longe da peca da celula => oAabb longe de toda peca local
          // (subconjunto de pc) => encosta seria false (r17)
          if (aabbs[k4 + 1] <= pcAabb[0] - margem || aabbs[k4] >= pcAabb[1] + margem ||
              aabbs[k4 + 3] <= pcAabb[2] - margem || aabbs[k4 + 2] >= pcAabb[3] + margem) continue;
        }
        let cand;
        if (candStamp[k] === candQ) cand = candCache[k];
        else {
          candStamp[k] = candQ;
          const o0 = regiaoNaFaixa(cobTris[k], yAt);
          cand = {o: o0, oAabb: o0 ? aabbXZ(o0) : null, t: undefined, aresta0: undefined, eixos: undefined};
          candCache[k] = cand;
        }
        const o = cand.o;
        if (!o) continue;                              // outra cota: não é a mesma superfície
        const oAabb = cand.oAabb;
        let encosta = false;
        for (let i = 0; i < local.length; i++) {
          const la = localAabb[i];   // aabbLonge inline (r17, mesma aritmetica)
          if (la[1] <= oAabb[0] - 1e-3 || oAabb[1] <= la[0] - 1e-3 ||
              la[3] <= oAabb[2] - 1e-3 || oAabb[3] <= la[2] - 1e-3) continue;
          if (cand.eixos === undefined) cand.eixos = eixosSat(o);
          if (satOverlapEixos(local[i], o, cand.eixos)) { encosta = true; break; }
        }
        if (!encosta) continue;
        tocou = true;
        // loop com push no lugar do flatMap: mesma ordem, mesmos pedacos (r13).
        // Peca fora da 1a aresta de o pula o subtractTri (r15: resultado
        // provado [q], AABB reaproveitado); as demais como antes.
        if (cand.t === undefined) { cand.t = arestasNormalizadas(o); cand.aresta0 = primeiraArestaDe(cand.t); }
        const t = cand.t, aresta0 = cand.aresta0;
        const novoLocal = [], novoAabb = [];
        for (let i = 0; i < local.length; i++) {
          const q = local[i];
          if (foraDaPrimeiraAresta(q, aresta0)) { novoLocal.push(q); novoAabb.push(localAabb[i]); }
          else for (const p of subtractTriT(q, t)) { novoLocal.push(p); novoAabb.push(aabbXZ(p)); }
        }
        local = novoLocal; localAabb = novoAabb;
        if (!local.length) break;
      }
      if (tocou) pieces.push(...local); else limpos.push(pc);
    }
  const covered = (x, z) => [[0, 0], [.05, 0], [-.05, 0], [0, .05], [0, -.05]]
    .some(([dx, dz]) => pontoCobertoFaixa(cob, x + dx, z + dz, yAt(x + dx, z + dz)));
  const out = [];
  for (const pc of limpos)
    for (let i = 1; i < pc.length - 1; i++)
      out.push([pc[0], pc[i], pc[i + 1]].map(v => [v[0], yAt(v[0], v[2]), v[2]]));
  for (const pc of pieces) {
    if (area2(pc) < 0.02) continue;
    const cx = pc.reduce((a, v) => a + v[0], 0) / pc.length, cz = pc.reduce((a, v) => a + v[2], 0) / pc.length;
    if (covered(cx, cz)) continue;
    for (let i = 1; i < pc.length - 1; i++)
      out.push([pc[0], pc[i], pc[i + 1]].map(v => [v[0], yAt(v[0], v[2]), v[2]]));
  }
  return out;
}
// Recorta um triângulo de mundo (3x[x,y,z]); retorna lista de triângulos,
// ou null se intocado. Poucos candidatos: subtração exata original. Rede
// densa (dezenas/centenas de candidatos sobrepostos em planta): caminho por
// células de 2 m acima — a subtração exata fragmentava sem limite.
export function recortarTrianguloExato(tri, cob) {
  const minX = Math.min(tri[0][0], tri[1][0], tri[2][0]), maxX = Math.max(tri[0][0], tri[1][0], tri[2][0]);
  const minZ = Math.min(tri[0][2], tri[1][2], tri[2][2]), maxZ = Math.max(tri[0][2], tri[1][2], tri[2][2]);
  const b = cob.bounds;
  if (b && (maxX < b.minX || minX > b.maxX || maxZ < b.minZ || minZ > b.maxZ)) return null;
  if (declivePlano(tri) < COS_DECLIVE_MAX) return null;   // face de escarpa: fica
  // Denso? Soma dos buckets das células do AABB (sem dedupe): reunir os
  // candidatos de cada triângulo de terreno custava mais que o recorte.
  let approx = 0;
  for (let gx = Math.floor(minX / cob.cs); gx <= Math.floor(maxX / cob.cs); gx++)
    for (let gz = Math.floor(minZ / cob.cs); gz <= Math.floor(maxZ / cob.cs); gz++)
      approx += bucketCelula(cob, gx, gz)?.length || 0;
  const [A, B, C] = tri;
  const d = (B[0] - A[0]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[0] - A[0]);
  const yAt = (x, z) => { if (Math.abs(d) < 1e-12) return A[1];
    const w0 = ((B[0] - x) * (C[2] - z) - (B[2] - z) * (C[0] - x)) / d, w1 = ((C[0] - x) * (A[2] - z) - (C[2] - z) * (A[0] - x)) / d;
    return w0 * A[1] + w1 * B[1] + (1 - w0 - w1) * C[1]; };
  if (approx > 60) {
    const out = recortarPorCelulas(tri, cob, yAt);
    const areaOut = out.reduce((a, t) => a + area2(t), 0);
    return Math.abs(areaOut - area2(tri)) < 1e-9 ? null : out;
  }
  const cand = [];
  if (cob.aabbs && cob._stamp) {
    cob._q++;
    for (let gx = Math.floor(minX / cob.cs); gx <= Math.floor(maxX / cob.cs); gx++)
      for (let gz = Math.floor(minZ / cob.cs); gz <= Math.floor(maxZ / cob.cs); gz++)
        for (const k of bucketCelula(cob, gx, gz) || []) {
          if (cob._stamp[k] === cob._q) continue;
          cob._stamp[k] = cob._q;
          if (cob.aabbs[k * 4] <= maxX && cob.aabbs[k * 4 + 1] >= minX &&
              cob.aabbs[k * 4 + 2] <= maxZ && cob.aabbs[k * 4 + 3] >= minZ) cand.push(k);
        }
  } else {
    const seen = new Set();
    for (let gx = Math.floor(minX / cob.cs); gx <= Math.floor(maxX / cob.cs); gx++)
      for (let gz = Math.floor(minZ / cob.cs); gz <= Math.floor(maxZ / cob.cs); gz++)
        for (const k of bucketCelula(cob, gx, gz) || []) if (!seen.has(k)) { seen.add(k); cand.push(k); }
  }
  if (!cand.length) return null;                       // intocado
  cand.sort((x, y) => x - y);
  let pieces = [tri];
  let touched = false;
  for (const k of cand) {
    if (!pieces.length) break;
    const o = regiaoNaFaixa(cob.tris[k], yAt);
    if (!o) continue;                                  // outra cota: não é a mesma superfície
    const oAabb = aabbXZ(o);
    let eixos;
    if (!pieces.some(pc => {
      if (aabbLonge(aabbXZ(pc), oAabb)) return false;
      if (!eixos) eixos = eixosSat(o);
      return satOverlapEixos(pc, o, eixos);
    })) continue;
    touched = true;
    const t = arestasNormalizadas(o);    // uma vez por candidato, nao por peca (r16)
    const aresta0 = primeiraArestaDe(t); // peca fora dela: subtractTri === [pc] (r15)
    const novo = [];
    for (const pc of pieces) {
      if (foraDaPrimeiraAresta(pc, aresta0)) novo.push(pc);
      else for (const p of subtractTriT(pc, t)) novo.push(p);
    }
    pieces = novo;
    if (pieces.length > 96) return recortarPorCelulas(tri, cob, yAt); // denso demais p/ exato
  }
  if (!touched) return null;
  // descarta lascas: área < 0,02 m² ou centróide a <= 5 cm da cobertura
  // (frestas milimétricas entre triângulos autorais não viram lâmina de terreno)
  const covered = (x, z) => [[0, 0], [.05, 0], [-.05, 0], [0, .05], [0, -.05]]
    .some(([dx, dz]) => pontoCobertoFaixa(cob, x + dx, z + dz, yAt(x + dx, z + dz)));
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
export const FILTRO_RECORTE_CENA = /terreno[ _]corrigido|^VIAS[ _]\|/;

// Assinatura da geometria original de uma malha (FNV-1a 32 bits sobre os
// bytes das posições e do índice): o pacote preparado só vale para ela.
export function assinaturaGeometria(g) {
  let h = 0x811c9dc5;
  const mix = arr => { const b = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193) >>> 0; } };
  mix(g.attributes.position.array);
  if (g.index) mix(g.index.array);
  return h >>> 0;
}
const chaveMalha = o => (o.parent?.name || '') + '/' + (o.name || '');

// Recorte exato de UMA malha da cena sob a cobertura (coordenadas de mundo
// pela matrixWorld do próprio nó). Retorna linha de relatório ou null.
function recortarMalhaCena(o, cob, gravar) {
  const g = o.geometry; const pos = g.attributes.position; if (!pos) return null;
  o.updateMatrixWorld(true);
  // Malha inteira fora da cobertura: nem entra no recorte por triangulo.
  if (cob.bounds) {
    g.computeBoundingBox();
    const bb = g.boundingBox.clone().applyMatrix4(o.matrixWorld);
    if (bb.max.x < cob.bounds.minX || bb.min.x > cob.bounds.maxX ||
        bb.max.z < cob.bounds.minZ || bb.min.z > cob.bounds.maxZ) {
      if (gravar) gravar.intocadas.push(chaveMalha(o) + '#' + assinaturaGeometria(g));
      return null;
    }
  }
  const inv = o.matrixWorld.clone().invert();
  const index = g.index ? g.index.array : null;
  const n = index ? index.length / 3 : pos.count / 3;
  const v = new THREE.Vector3();
  const keep = new Uint32Array(n * 3); let keepN = 0;
  const extra = []; let tocados = 0, gerados = 0;
  const bits = gravar ? new Uint8Array(Math.ceil(n / 8)) : null;
  const assinatura = gravar ? assinaturaGeometria(g) : 0;
  for (let t = 0; t < n; t++) {
    const ids = [0, 1, 2].map(k => index ? index[3 * t + k] : 3 * t + k);
    const tri = ids.map(i => v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).toArray());
    const r = recortarTrianguloExato(tri, cob);
    if (r === null) { keep[keepN++] = ids[0]; keep[keepN++] = ids[1]; keep[keepN++] = ids[2]; continue; }
    tocados++;
    if (bits) bits[t >> 3] |= 1 << (t & 7);
    for (const tt of r) {
      for (const p of tt) { v.set(p[0], p[1], p[2]).applyMatrix4(inv); extra.push(v.x, v.y, v.z); }
      gerados++;
    }
  }
  if (!tocados) {
    if (gravar) gravar.intocadas.push(chaveMalha(o) + '#' + assinatura);
    return null;
  }
  if (gravar) gravar.entradas.push({chave: chaveMalha(o), triangulos: n, assinatura, tocados: bits, extra: new Float32Array(extra)});
  // geometria nova: triângulos intocados + pedaços recortados (só posição/normal)
  const out = new Float32Array(keepN * 3 + extra.length);
  let oi = 0;
  for (let i = 0; i < keepN; i++) { const id = keep[i]; out[oi++] = pos.getX(id); out[oi++] = pos.getY(id); out[oi++] = pos.getZ(id); }
  out.set(extra, oi);
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(out, 3)); ng.computeVertexNormals();
  o.geometry = ng; g.dispose();
  return {nome: o.name, triangulos_recortados: tocados, pedacos_gerados: gerados};
}

// gravar = {entradas: [], intocadas: []} registra o recorte p/ o pacote offline.
export function recortarCenaSobAutoral(root, doc, filtroNome = FILTRO_RECORTE_CENA, {gravar = null, cob = null} = {}) {
  cob = cob || criarCoberturaExata(doc);
  const relatorio = [];
  const alvos = [];
  root.traverse(o => {
    // primitivas multi-material viram filhos: testa o nó e o pai
    if (o.isMesh && (filtroNome.test(o.name || '') || filtroNome.test(o.parent?.name || ''))) alvos.push(o);
  });
  for (const o of alvos) { const r = recortarMalhaCena(o, cob, gravar); if (r) relatorio.push(r); }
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
    // Pré-alocado: pos.push(...m.positions) com a rede inteira (calçada com
    // ~264 mil números) estoura a pilha (RangeError) — medido no mvp-network.
    let totalPos = 0, totalIdx = 0;
    for (const m of meshes) { totalPos += m.positions.length; totalIdx += m.indices.length; }
    const pos = new Float32Array(totalPos), idx = new Uint32Array(totalIdx);
    let base = 0, po = 0, io = 0;
    for (const m of meshes) {
      pos.set(m.positions, po); po += m.positions.length;
      for (const i of m.indices) idx[io++] = i + base;
      base += m.positions.length / 3;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1)); geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({...GROUP_STYLE[g], side: g === 'contencao' || g === 'meio_fio' ? THREE.DoubleSide : THREE.FrontSide});
    const mesh = new THREE.Mesh(geo, mat); mesh.name = 'AUTHORED_STREETS | ' + g;
    mesh.userData = {role: g, approved: false, layer: 'visual'};
    group.add(mesh); stats.drawGroups++; stats.triangles += idx.length / 3;
  }
  // decalques (zebra, retenção, tracejado) — dado, não textura
  const decalItems = doc.decals?.items || [];
  const dpos = new Float32Array(decalItems.length * 12);
  const dcol = new Float32Array(decalItems.length * 12);
  const didx = new Uint32Array(decalItems.length * 6);
  const cores = {zebra: [0.93, 0.93, 0.9], stop_line: [0.93, 0.93, 0.9], lane_dash: [0.95, 0.86, 0.35]};
  decalItems.forEach((d, di) => {
    const c = cores[d.kind] || [1, 1, 1];
    d.quad.forEach((v, vi) => {
      const o = di * 12 + vi * 3;
      dpos[o] = v[0]; dpos[o + 1] = v[1]; dpos[o + 2] = v[2];
      dcol[o] = c[0]; dcol[o + 1] = c[1]; dcol[o + 2] = c[2];
    });
    const b = di * 4, io = di * 6;
    didx[io] = b; didx[io + 1] = b + 1; didx[io + 2] = b + 2;
    didx[io + 3] = b; didx[io + 4] = b + 2; didx[io + 5] = b + 3;
  });
  if (didx.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(dcol, 3));
    geo.setIndex(new THREE.BufferAttribute(didx, 1)); geo.computeVertexNormals();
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
// Tolerância de contato: o veículo amostra um ponto só; uma fresta capilar
// (mm) numa emenda de pista não pode pará-lo "sem chão". Vazio real (> 5 cm
// em todas as direções) continua sem chão.
const TOLERANCIA_PISTA_M = [0.03, 0.05];
export function amostradorPista(doc) {
  const f = amostradorMalhas(doc.meshes.filter(m => m.layer === 'visual' && ['carriageway', 'gutter', 'intersection'].includes(m.role)));
  return (x, z) => {
    const y = f(x, z);
    if (y !== null) return y;
    for (const r of TOLERANCIA_PISTA_M)
      for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
        const h = f(x + dx, z + dz);
        if (h !== null) return h;
      }
    return null;
  };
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
