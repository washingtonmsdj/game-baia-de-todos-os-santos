// Bay of All Saints — colisão do meio-fio autoral no runtime (Three.js).
// Consome curb-authoring.json (boas/curb-authoring-v1, gerado por
// tools/runtime/curb_authoring.py): a laje `walkable` elevada e a cunha
// `curb-ramp` 1:12 entram como superfícies de CHÃO (supportIndex +
// trimesh Rapier via config.surfaces); a face vertical `curb` entra na
// camada LATERAL (config.lateralCollision, role lateral_collision) —
// parede não vira chão invisível e a abertura recuada na boca da
// travessia continua abertura (trimesh, nunca convexHull).
//
// Honestidade: autoria candidata declarada (approved=false, curb_m
// assumido, ainda não aplicada no .blend). Por isso o runtime só liga
// opt-in (?curbs=1) e declara no snapshot; sem a flag, nada muda.
// O degrau de 0,15 m fica abaixo do autostep do jogador (0,24 m):
// subir o meio-fio a pé é passo, não parede — a face lateral impede
// atravessar a laje por dentro/por baixo e a rampa dá a subida suave
// na travessia. Visual simples acompanha a colisão: sem laje invisível.
import {quadDegenerado, pontosValidos3} from './geometriaQuadCore.mjs';
import {parseJsonEstrito} from './runtime/jsonEstrito.mjs';
const ROLES = new Set(['curb', 'walkable', 'curb-ramp']);

export function validarCurbAuthoring(doc) {
  const erros = [], avisos = [];
  if (doc?.schema !== 'boas/curb-authoring-v1')
    erros.push('schema boas/curb-authoring-v1 ausente');
  if (!doc?.source_sha256) avisos.push('sem source_sha256 (proveniência da rede)');
  const ids = new Set();
  let curbs = 0, slabs = 0, ramps = 0;
  if (doc?.meshes !== undefined && !Array.isArray(doc.meshes))
    erros.push('meshes deve ser array');
  // Identidade é texto não-vazio único (mesma régua das travessias):
  // id 1/'1' e true/'true' validavam e colidiam no nome da malha
  // visual/snapshot, id objeto idem; referência edge/crossing
  // declarada fora de texto viajava crua no quadMesh. Rótulo seguro:
  // id/role/collision sem protótipo lançava no template do erro.
  const idValido = (id) => typeof id === 'string' && id.length > 0;
  const rotulo = (id) => idValido(id) ? id : typeof id;
  let meshesVistas = 0;
  for (const m of Array.isArray(doc?.meshes) ? doc.meshes : []) {
    meshesVistas++;
    if (!m || typeof m !== 'object') { erros.push('mesh inválida: não-objeto'); continue; }
    if (!idValido(m.id) || ids.has(m.id))
      erros.push(`mesh inválida/duplicada: ${rotulo(m.id)}`);
    if (idValido(m.id)) ids.add(m.id);
    if ((m.edge != null && !idValido(m.edge)) ||
        (m.crossing != null && !idValido(m.crossing)))
      erros.push(`referência inválida: ${rotulo(m.id)}`);
    if (!ROLES.has(m.role)) { erros.push(`role desconhecido: ${rotulo(m.id)} ${rotulo(m.role)}`); continue; }
    if (m.role === 'curb') curbs++;
    else if (m.role === 'walkable') slabs++;
    else ramps++;
    if (!Array.isArray(m.quad) || m.quad.length !== 4 || !pontosValidos3(m.quad))
      erros.push(`quad inválido: ${rotulo(m.id)}`);
    // Quad de área zero (vértices iguais/colineares) passava e virava
    // collider sem suporte/parede fantasma: degenerado reprova.
    else if (quadDegenerado(m.quad))
      erros.push(`quad degenerado: ${rotulo(m.id)}`);
    const esperado = m.role === 'curb' ? 'lateral' : 'ground';
    if (m.collision !== esperado)
      erros.push(`collision divergente: ${rotulo(m.id)} ${rotulo(m.collision)} != ${esperado}`);
    if (m.approved === true) avisos.push(`mesh aprovada no dado: ${rotulo(m.id)}`);
  }
  if (!meshesVistas) erros.push('nenhuma mesh de meio-fio');
  if (doc?.approved === true) avisos.push('documento aprovado no dado');
  return {ok: erros.length === 0, erros, avisos, meshes: ids.size,
    curbs, slabs, ramps};
}

function quadMesh(m, role) {
  return {
    id: m.id, role, sourceRole: m.role,
    edge: m.edge ?? null, crossing: m.crossing ?? null,
    positions: m.quad.flat(), indices: [0, 1, 2, 0, 2, 3],
    approved: m.approved === true,
  };
}

// Separa chão de parede no formato que partitionCollision/urbanWorld/
// UrbanPlayer já consomem. Não muta o config original.
export function aplicarCurbCollision(config, doc) {
  const v = validarCurbAuthoring(doc);
  if (!v.ok) throw new Error(v.erros.join('; '));
  const ground = [], lateral = [];
  for (const m of doc.meshes) {
    if (m.role === 'curb') lateral.push(quadMesh(m, 'lateral_collision'));
    else ground.push(quadMesh(m, m.role));
  }
  const configEfetivo = {
    ...config,
    surfaces: [...(config?.surfaces ?? []), ...ground],
    lateralCollision: [...(config?.lateralCollision ?? []), ...lateral],
  };
  const resumo = {
    loaded: true, approved: doc.approved === true,
    status: doc.status ?? 'candidate',
    sourceSha256: doc.source_sha256 ?? null,
    groundMeshes: ground.length, lateralMeshes: lateral.length,
    slabs: v.slabs, ramps: v.ramps, curbs: v.curbs,
    triangles: (ground.length + lateral.length) * 2,
    skipped: doc.skipped?.length ?? 0,
    avisos: v.avisos,
  };
  return {config: configEfetivo, ground, lateral, resumo};
}

export async function carregarCurbAuthoring(fetchFn, url = '/data/curb-authoring.json') {
  const res = await fetchFn(url);
  if (res?.ok !== true) throw new Error(`curb-authoring HTTP ${res?.status ?? '?'}`);
  // Parser estrito SSOT: res.json() cru fazia a última chave duplicada
  // vencer ("approved":false,"approved":true promovia a candidata e
  // "collision":"ground","collision":"lateral" lavava a divergência).
  const doc = parseJsonEstrito(await res.text());
  const v = validarCurbAuthoring(doc);
  if (!v.ok) throw new Error(v.erros.join('; '));
  return doc;
}

// Visual declarado da colisão (THREE injetado, duck-typed p/ teste):
// laje/rampa cinza-claro, face do meio-fio cinza-escuro. Sem isto a
// laje elevada seria degrau invisível sobre o terreno plano do slice.
export function criarMeshesCurb(THREE, doc, opcoes = {}) {
  const v = validarCurbAuthoring(doc);
  if (!v.ok) throw new Error(v.erros.join('; '));
  // Opções não-objeto (null de save/config) caem no padrão, sem lançar.
  const opts = opcoes && typeof opcoes === 'object' && !Array.isArray(opcoes)
    ? opcoes : {};
  const grupo = new THREE.Group();
  grupo.name = 'curb-authoring';
  const matSlab = opts.slabMaterial ?? new THREE.MeshBasicMaterial({
    color: 0xb8b4a8, polygonOffset: true,
    polygonOffsetFactor: -1, polygonOffsetUnits: -1});
  const matCurb = opts.curbMaterial ?? new THREE.MeshBasicMaterial({
    color: 0x6e6a60, side: THREE.DoubleSide ?? 2});
  let renderizadas = 0;
  for (const m of doc.meshes) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',
      new THREE.Float32BufferAttribute(m.quad.flat(), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    if (geo.computeVertexNormals) geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, m.role === 'curb' ? matCurb : matSlab);
    mesh.name = m.id;
    mesh.userData = {role: m.role, collision: m.collision,
      approved: m.approved === true};
    grupo.add(mesh);
    renderizadas++;
  }
  return {grupo, renderizadas};
}
