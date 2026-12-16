// Bay of All Saints — costa autoral no runtime (adaptador Three.js).
// Opt-in ?costa=1 enquanto a costa for candidata (approved:false).
//
// O que muda com a costa ligada, tudo a partir de public/data/coast/coast.json
// (tools/world/build_coast.py, fonte única = coastline OSM):
//   - terreno sobre o mar sai (visual dos setores e colisão role terrain);
//   - parede de cais, fundo candidato, decks dos píeres B56, passarela do
//     Cairu e saídas da água entram com colisão igual ao visual;
//   - a contenção visual antiga (CAIS | contenção costeira, 3,6 m acima do
//     chão e sem colisão) e a espuma R30A8 do contorno antigo saem: a parede
//     e a espuma novas seguem a coastline;
//   - isWaterAt passa a ser ponto-no-polígono do mesmo dado;
//   - o oceano visual estende até a costa e a margem do shader recebe só
//     bordas reais (coast/shore-edge.json) — interface de dado, sem tocar o
//     shader.
import { createCoast } from './coastCore.mjs';

export async function carregarCosta(fetchFn, url = '/data/coast/coast.json') {
  try {
    const r = await fetchFn(url);
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return { costa: null, erro: `HTTP ${r.status}` };
    const coast = createCoast(await r.json());
    return coast.ok ? { costa: coast, erro: null } : { costa: null, erro: coast.problems.join('; ') };
  } catch (e) { return { costa: null, erro: String(e?.message ?? e) }; }
}

// Pacote por setores (mesma grade de 256 m da rede de ruas): global.json +
// sector_i_j.json. Hoje carrega todos no boot (como as ruas); a união dos
// setores é a malha exata (triângulo inteiro por setor, sem trinca).
export async function carregarCostaSetores(fetchFn, base = '/data/coast/setores/') {
  try {
    const r = await fetchFn(base + 'global.json');
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return { costa: null, erro: `HTTP ${r.status}` };
    const glob = await r.json();
    const meshes = [];
    const setores = await Promise.all((glob.setores || []).map(async (e) => {
      const rs = await fetchFn(base + e.file);
      if (!rs.ok) throw new Error(`${e.file}: HTTP ${rs.status}`);
      const s = await rs.json();
      for (const m of s.meshes) meshes.push({ ...m, setor: s.id });
      return s.id;
    }));
    const coast = createCoast({ ...glob, meshes });
    return coast.ok ? { costa: coast, erro: null, setores } : { costa: null, erro: coast.problems.join('; ') };
  } catch (e) { return { costa: null, erro: String(e?.message ?? e) }; }
}

const GROUND_KINDS = new Set(['seabed', 'pier_deck', 'gangway_deck', 'quay_exit_ramp']);
const LATERAL_KINDS = new Set(['quay_wall', 'data_limit_wall', 'pier_piles', 'quay_exit_side']);

// Colisão: terreno sobre o mar sai; chão e paredes da costa entram.
export function aplicarCostaColisao(config, coast) {
  const rel = { terrenoRecortado: [], chaoNovo: [], lateralNova: [], empilhadoSobreMar: [] };
  const surfaces = [];
  for (const s of config.surfaces || []) {
    if (s.role !== 'terrain') {
      // chão não-terreno sobre o mar = nível empilhado sem decisão: só registra
      let n = 0; const P = s.positions, I = s.indices || [];
      for (let k = 0; k < I.length; k += 3) {
        const cx = (P[I[k] * 3] + P[I[k + 1] * 3] + P[I[k + 2] * 3]) / 3, cz = (P[I[k] * 3 + 2] + P[I[k + 1] * 3 + 2] + P[I[k + 2] * 3 + 2]) / 3;
        if (coast.isWater(cx, cz)) n++;
      }
      if (n) rel.empilhadoSobreMar.push({ name: s.name || s.role, role: s.role, triangulos: n });
      surfaces.push(s); continue;
    }
    const r = coast.clip(s.positions, s.indices);
    rel.terrenoRecortado.push({ name: s.name, ...r.stats });
    surfaces.push({ ...s, positions: Array.from(r.positions), indices: r.indices });
  }
  for (const m of coast.doc.meshes) {
    if (!m.collision) continue;
    if (GROUND_KINDS.has(m.kind)) {
      surfaces.push({ name: `COSTA | ${m.id}`, role: m.kind === 'seabed' ? 'seabed' : 'walkable', positions: m.positions, indices: m.indices, approved: false });
      rel.chaoNovo.push(m.id);
    }
  }
  const lateralCollision = [...(config.lateralCollision || [])];
  for (const m of coast.doc.meshes) {
    if (!m.collision || !LATERAL_KINDS.has(m.kind)) continue;
    lateralCollision.push({ id: `COSTA | ${m.id}`, role: 'lateral_collision', sourceObject: m.id, sourceRevision: 'coast-authored-v1', positions: m.positions, indices: m.indices, approved: false });
    rel.lateralNova.push(m.id);
  }
  return { config: { ...config, surfaces, lateralCollision }, relatorio: rel };
}

const MATERIAIS = {
  cais_pedra: { color: 0x8c8676, roughness: 0.95 },
  fundo_areia: { color: 0x7d7358, roughness: 1 },
  pier_madeira: { color: 0x6e5538, roughness: 0.9 },
  estaca_concreto: { color: 0x7a7a74, roughness: 0.95 },
  FOAM: { color: 0xf4f8f8, roughness: 0.6, transparent: true, opacity: 0.55, depthWrite: false },
};

export function criarObjetoCosta(THREE, coast) {
  const grupo = new THREE.Group();
  grupo.name = 'COSTA | autoral candidata';
  const mats = new Map();
  // mescla por material (todos os setores): 36k triângulos estáticos custam
  // menos que 52 draw calls; medido na GTX 750: pixels idênticos, -36 a -44 draws/vista.
  const lotes = new Map();
  for (const m of coast.doc.meshes) {
    const key = `todos|${m.material}|${m.kind === 'foam_strip' ? 'foam' : 'solido'}`;
    if (!lotes.has(key)) lotes.set(key, []);
    lotes.get(key).push(m);
  }
  let triangulos = 0;
  for (const [key, lista] of lotes) {
    const [setor, material, tipo] = key.split('|');
    const def = MATERIAIS[material] || { color: 0x888888 };
    if (!mats.has(material)) {
      const mat = new THREE.MeshStandardMaterial({ ...def, side: tipo === 'foam' ? THREE.FrontSide : THREE.DoubleSide });
      mat.name = material === 'FOAM' ? 'COSTA | FOAM | pé do cais' : `COSTA | ${material}`;
      mats.set(material, mat);
    }
    let nv = 0, ni = 0;
    for (const m of lista) { nv += m.positions.length; ni += m.indices.length; }
    const pos = new Float32Array(nv), idx = new Uint32Array(ni);
    let ov = 0, oi = 0;
    for (const m of lista) {
      pos.set(m.positions, ov);
      const base = ov / 3;
      for (let i = 0; i < m.indices.length; i++) idx[oi + i] = m.indices[i] + base;
      ov += m.positions.length; oi += m.indices.length;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mats.get(material));
    mesh.name = tipo === 'foam' ? `COSTA | FOAM | setor ${setor}` : `COSTA | ${material} | setor ${setor}`;
    mesh.userData = { setores: [...new Set(lista.map((m) => m.setor))], kinds: [...new Set(lista.map((m) => m.kind))], status: 'candidate', approved: false };
    if (tipo === 'foam') mesh.renderOrder = 2;
    mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    grupo.add(mesh);
    triangulos += ni / 3;
  }
  grupo.userData.stats = { drawCalls: grupo.children.length, materiais: mats.size, triangulos };
  return grupo;
}

const TERRENO = /terreno corrigido|terrain proxy/i;
const SUBSTITUIDOS = /CAIS \| contenção costeira|R30A8 \| FOAM/;
// GLTFLoader troca espaço por '_' e o nome do nó fica no grupo pai quando a
// malha tem várias primitivas: compara o nome normalizado do objeto e pais.
const nomeDe = (o) => { let n = '', p = o; for (let i = 0; i < 3 && p; i++, p = p.parent) n += ' ' + (p.name || ''); return n.replace(/_/g, ' '); };

// Recorta o terreno visual de uma cena/setor e esconde o que a costa substitui.
export function recortarCenaPelaCosta(root, coast, THREE) {
  const rel = { malhas: 0, removidos: 0, cortados: 0, escondidos: [] };
  root.updateMatrixWorld?.(true);
  root.traverse((o) => {
    if (!o.isMesh) return;
    const nome = nomeDe(o);
    if (SUBSTITUIDOS.test(nome)) { o.visible = false; rel.escondidos.push(o.name); return; }
    if (!TERRENO.test(nome) || o.userData.__costaRecortado) return;
    const g = o.geometry;
    if (!g?.attributes?.position) return;
    // trabalha em mundo; devolve em local (setores podem ter matriz)
    const local = g.attributes.position.array;
    const world = new Float32Array(local.length);
    const v = new THREE.Vector3();
    for (let i = 0; i < local.length; i += 3) { v.set(local[i], local[i + 1], local[i + 2]).applyMatrix4(o.matrixWorld); world[i] = v.x; world[i + 1] = v.y; world[i + 2] = v.z; }
    const idx = g.index ? Array.from(g.index.array) : [...Array(local.length / 3).keys()];
    const r = coast.clip(world, idx);
    o.userData.__costaRecortado = true;
    if (!r.stats.removed && !r.stats.cut) return;
    const inv = o.matrixWorld.clone().invert();
    const out = new Float32Array(r.positions.length);
    for (let i = 0; i < out.length; i += 3) { v.set(r.positions[i], r.positions[i + 1], r.positions[i + 2]).applyMatrix4(inv); out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z; }
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.BufferAttribute(out, 3));
    // atributos por vértice (uv/cor): os vértices novos herdam do mais próximo original não é
    // garantido; o terreno usa só posição+normal, então normal é recalculada.
    ng.setIndex(r.indices);
    ng.computeVertexNormals();
    o.geometry = ng;
    g.dispose?.();
    rel.malhas++; rel.removidos += r.stats.removed; rel.cortados += r.stats.cut;
  });
  return rel;
}

// Chão para o modo água/nado: sobre o mar só vale o chão da costa (fundo,
// decks, passarela, saídas); em terra, o chão oficial de sempre.
export function comporChaoComCosta(groundSurface, coast) {
  return {
    ...groundSurface,
    source: `${groundSurface?.source ?? 'chao'}+costa`,
    sample(x, z, ceiling = Infinity, roadOnly = false) {
      if (coast.isWater(x, z)) return roadOnly ? null : coast.sample(x, z, ceiling);
      return groundSurface?.sample?.(x, z, ceiling, roadOnly) ?? null;
    },
  };
}

// Mundo da água com a costa: oceano até a coastline, margem real, sem canal duplicado.
export function mundoAguaComCosta(world, coast) {
  const b = coast.doc.ocean_bounds_costa;
  return {
    ...world,
    oceanBounds: b ? { minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ } : world?.oceanBounds,
    shore_edge_url: '/data/coast/shore-edge.json',
    ocean_reaches_coast: true,
  };
}
