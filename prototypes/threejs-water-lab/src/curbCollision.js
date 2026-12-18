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
import {quadDegenerado, pontosValidos3, lerCampo, ehLista, itensLista,
  fotografarPontos3, CAMPO_ILEGIVEL} from './geometriaQuadCore.mjs';
import {parseJsonEstrito} from './runtime/jsonEstrito.mjs';
const ROLES = new Set(['curb', 'walkable', 'curb-ramp']);

// Fotografia única do doc (só campos do contrato, leitura protegida):
// o validado é o aplicado/renderizado — getter hostil reprova nomeado
// e quad mutante não troca o Y entre validar e entregar ao colisor.
function fotografarDoc(doc) {
  const meshesBrutas = lerCampo(doc, 'meshes');
  const meshesItens = ehLista(meshesBrutas) ? itensLista(meshesBrutas)
    : (meshesBrutas === undefined ? undefined : CAMPO_ILEGIVEL);
  const skipped = lerCampo(doc, 'skipped');
  const nSkipped = ehLista(skipped) ? lerCampo(skipped, 'length') : 0;
  const status = lerCampo(doc, 'status');
  const sha = lerCampo(doc, 'source_sha256');
  return {
    schema: lerCampo(doc, 'schema'),
    approved: lerCampo(doc, 'approved'),
    status: typeof status === 'string' ? status : 'candidate',
    source_sha256: typeof sha === 'string' && sha ? sha : null,
    skipped: {length: Number.isInteger(nSkipped) && nSkipped > 0 ? nSkipped : 0},
    meshes: ehLista(meshesItens) ? meshesItens.map((m) =>
      (!m || typeof m !== 'object') ? m : {
        id: lerCampo(m, 'id'), edge: lerCampo(m, 'edge'),
        crossing: lerCampo(m, 'crossing'), role: lerCampo(m, 'role'),
        collision: lerCampo(m, 'collision'),
        approved: lerCampo(m, 'approved'),
        quad: fotografarPontos3(lerCampo(m, 'quad')),
      }) : meshesItens,
  };
}
function preparar(doc) {
  const foto = fotografarDoc(doc);
  return {foto, v: validarFoto(foto)};
}

export function validarCurbAuthoring(doc) {
  return preparar(doc).v;
}

function validarFoto(doc) {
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
  // declarada fora de texto viajava crua no quadMesh. Sem teto, id/
  // edge/crossing de 1 milhão de caracteres aprovavam e ecoavam
  // inteiros no quadMesh/nome visual a cada serialização — mesmo
  // teto de 160 dos ecos irmãos (batida/setor; dado real ≤73),
  // nunca truncado fingindo a peça de mesmo prefixo. Rótulo seguro:
  // id/role/collision sem protótipo lançava no template do erro.
  const idValido = (id) => typeof id === 'string' && id.length > 0 &&
    id.length <= 160;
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
export function aplicarCurbCollision(config, docBruto) {
  const {foto: doc, v} = preparar(docBruto);
  if (!v.ok) throw new Error(v.erros.join('; '));
  const ground = [], lateral = [];
  for (const m of doc.meshes) {
    if (m.role === 'curb') lateral.push(quadMesh(m, 'lateral_collision'));
    else ground.push(quadMesh(m, m.role));
  }
  // Config fotografado campo a campo: spread cru lançava em getter
  // hostil (inclusive chave desconhecida) e lista hostil idem.
  const configFoto = {};
  if (config && typeof config === 'object') {
    let chaves = [];
    try { chaves = Object.keys(config); } catch { chaves = []; }
    for (const k of chaves) {
      const valor = lerCampo(config, k);
      if (valor !== CAMPO_ILEGIVEL) configFoto[k] = valor;
    }
  }
  const listaConfig = (k) => {
    const lista = lerCampo(config, k);
    const itens = ehLista(lista) ? itensLista(lista) : [];
    return ehLista(itens) ? itens : [];
  };
  const configEfetivo = {
    ...configFoto,
    surfaces: [...listaConfig('surfaces'), ...ground],
    lateralCollision: [...listaConfig('lateralCollision'), ...lateral],
  };
  const resumo = {
    loaded: true, approved: doc.approved === true,
    status: doc.status ?? 'candidate',
    sourceSha256: doc.source_sha256 ?? null,
    groundMeshes: ground.length, lateralMeshes: lateral.length,
    slabs: v.slabs, ramps: v.ramps, curbs: v.curbs,
    triangles: (ground.length + lateral.length) * 2,
    skipped: doc.skipped.length,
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
export function criarMeshesCurb(THREE, docBruto, opcoes = {}) {
  const {foto: doc, v} = preparar(docBruto);
  if (!v.ok) throw new Error(v.erros.join('; '));
  // Opções não-objeto (null de save/config) caem no padrão, sem lançar.
  const opts = opcoes && typeof opcoes === 'object' && !Array.isArray(opcoes)
    ? opcoes : {};
  const grupo = new THREE.Group();
  grupo.name = 'curb-authoring';
  const matSlab = [lerCampo(opts, 'slabMaterial')].find((x) => x != null && x !== CAMPO_ILEGIVEL) ?? new THREE.MeshBasicMaterial({
    color: 0xb8b4a8, polygonOffset: true,
    polygonOffsetFactor: -1, polygonOffsetUnits: -1});
  const matCurb = [lerCampo(opts, 'curbMaterial')].find((x) => x != null && x !== CAMPO_ILEGIVEL) ?? new THREE.MeshBasicMaterial({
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
