// Bay of All Saints — zebra/rampas drapadas no runtime (Three.js).
// Consome crossing-geometry.json (boas/crossing-geometry-v1) depois do
// drape (tools/runtime/drape_crossing_geometry.py): zebra vira decalque
// sobre a grade drapada; rampa só vira malha quando o drape mediu
// meio-fio de verdade (support=draped_candidate). Rampa sem meio-fio
// medido NÃO vira lombada inventada no chão plano — é omitida com
// motivo declarado no resumo/snapshot. Nada aprovado por inércia:
// approved=false e terrain_review viajam junto.
import {quadDegenerado, malhaDegenerada, pontosValidos3} from './geometriaQuadCore.mjs';
import {parseJsonEstrito} from './runtime/jsonEstrito.mjs';

export function validarCrossingGeometry(doc) {
  const erros = [], avisos = [];
  if (doc?.schema !== 'boas/crossing-geometry-v1')
    erros.push('schema boas/crossing-geometry-v1 ausente');
  const ids = new Set();
  let zebras = 0, rampas = 0, drapadas = 0;
  if (doc?.meshes !== undefined && !Array.isArray(doc.meshes))
    erros.push('meshes deve ser array');
  // crossings não-array passava e criarMeshesCrossing lançava
  // TypeError no find do signal_group: reprova nomeado aqui.
  if (doc?.crossings !== undefined && !Array.isArray(doc.crossings))
    erros.push('crossings deve ser array');
  // Identidade é texto não-vazio único: crossing duplicada com
  // signal_group distinto fazia o find() de criarMeshesCrossing pegar
  // a primeira em silêncio (zebra ligada ao grupo errado), e id de
  // mesh 1/'1' colidia no nome/snapshot. Referência declarada a
  // crossing inexistente idem: signal_group null sem reprovação.
  // Rótulo seguro: id sem protótipo lançava no template do erro.
  const idValido = (id) => typeof id === 'string' && id.length > 0;
  const rotulo = (id) => idValido(id) ? id : typeof id;
  const crossingIds = new Set();
  for (const c of Array.isArray(doc?.crossings) ? doc.crossings : []) {
    if (!c || typeof c !== 'object' || !idValido(c.id) ||
        crossingIds.has(c.id) ||
        (c.signal_group != null && !idValido(c.signal_group)))
      erros.push(`crossing inválida/duplicada: ${rotulo(c?.id)}`);
    if (idValido(c?.id)) crossingIds.add(c.id);
  }
  for (const m of Array.isArray(doc?.meshes) ? doc.meshes : []) {
    if (!m || typeof m !== 'object') { erros.push('mesh inválida: não-objeto'); continue; }
    if (!idValido(m.id) || ids.has(m.id))
      erros.push(`mesh inválida/duplicada: ${rotulo(m.id)}`);
    if (m.crossing != null && !crossingIds.has(m.crossing))
      erros.push(`mesh com crossing inexistente: ${rotulo(m.id)}`);
    ids.add(m.id);
    if (m.role === 'zebra') zebras++;
    else if (m.role === 'curb-ramp') rampas++;
    else erros.push(`role desconhecido: ${rotulo(m.id)} ${rotulo(m.role)}`);
    const pos = m.grid?.positions ?? m.quad_draped ?? m.quad;
    // Sem grade, o contrato é quad de 4: vértice extra era ignorado em
    // silêncio e grade com índices não-múltiplos de 3 renderizava torto.
    const geometriaOk = pontosValidos3(pos) &&
      (m.grid ? pos.length >= 3 : pos.length === 4);
    if (!geometriaOk)
      erros.push(`geometria inválida: ${rotulo(m.id)}`);
    // Índices por posição, não every(): buraco em array esparso pulava
    // a checagem e a área lançava TypeError em vez de reprovar nomeado.
    const indices = m.grid?.indices;
    let indicesOk = !m.grid;
    if (m.grid && Array.isArray(indices) && indices.length &&
        !(indices.length % 3)) {
      indicesOk = true;
      for (let k = 0; k < indices.length; k++)
        if (!Number.isInteger(indices[k]) || indices[k] < 0 ||
            indices[k] >= (m.grid.positions?.length ?? 0)) {
          indicesOk = false;
          break;
        }
    }
    if (!indicesOk)
      erros.push(`índices de grade inválidos: ${rotulo(m.id)}`);
    // Quad/grade de área zero (vértices iguais/colineares) passava e
    // virava zebra/rampa invisível: degenerado reprova nomeado.
    if (geometriaOk && indicesOk &&
        (m.grid ? malhaDegenerada(pos, m.grid.indices) : quadDegenerado(pos)))
      erros.push(`geometria degenerada: ${rotulo(m.id)}`);
    if (m.support === 'draped_candidate') drapadas++;
    if (m.approved === true) avisos.push(`mesh aprovada no dado: ${rotulo(m.id)}`);
  }
  if (!ids.size) erros.push('nenhuma mesh de travessia');
  if (!doc?.drape) avisos.push('sem drape: support pendente, zebra no Y declarado');
  return {ok: erros.length === 0, erros, avisos, meshes: ids.size,
    zebras, rampas, drapadas,
    vereditos: doc?.drape?.verdicts ?? doc?.stats?.drape_verdicts ?? {}};
}

export function resumoCrossingGeometry(doc) {
  const v = validarCrossingGeometry(doc);
  const omitidas = (Array.isArray(doc?.meshes) ? doc.meshes : [])
    .filter(m => m?.role === 'curb-ramp' && m.support !== 'draped_candidate')
    .map(m => ({id: m.id, motivo: m.support ?? 'pending',
      rise_m: m.drape?.rise_m ?? null}));
  return {ok: v.ok, approved: doc?.approved === true,
    status: doc?.status ?? 'candidate',
    crossings: Array.isArray(doc?.crossings) ? doc.crossings.length : 0,
    zebras: v.zebras, rampas: v.rampas, drapadas: v.drapadas,
    rampasOmitidas: omitidas, vereditos: v.vereditos, avisos: v.avisos};
}

export async function carregarCrossingGeometry(fetchFn, url = '/data/crossing-geometry.json') {
  const res = await fetchFn(url);
  if (res?.ok !== true) throw new Error(`crossing-geometry HTTP ${res?.status ?? '?'}`);
  // Parser estrito SSOT: res.json() cru fazia a última chave duplicada
  // vencer ("approved":false,"approved":true promovia a candidata e
  // "support":"pending","support":"draped_candidate" inventava rampa
  // medida sem drape).
  const doc = parseJsonEstrito(await res.text());
  const v = validarCrossingGeometry(doc);
  if (!v.ok) throw new Error(v.erros.join('; '));
  return doc;
}

// THREE injetado (duck-typed p/ teste headless). Retorna Group com uma
// malha por peça renderizável + resumo com omitidas declaradas.
export function criarMeshesCrossing(THREE, doc, opcoes = {}) {
  const v = validarCrossingGeometry(doc);
  if (!v.ok) throw new Error(v.erros.join('; '));
  // Opções não-objeto (null de save/config) caem no padrão, sem lançar;
  // incluir rampa não medida só com true de verdade — 'false'/1/[]
  // truthy renderizava rampa sem meio-fio medido (lombada inventada).
  const opts = opcoes && typeof opcoes === 'object' && !Array.isArray(opcoes)
    ? opcoes : {};
  const incluirRampasNaoMedidas = opts.incluirRampasNaoMedidas === true;
  const grupo = new THREE.Group();
  grupo.name = 'crossing-geometry';
  const matZebra = opts.zebraMaterial ?? new THREE.MeshBasicMaterial({
    color: 0xf5f5f0, transparent: true, opacity: 0.92,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    depthWrite: false});
  const matRampa = opts.rampMaterial ?? new THREE.MeshBasicMaterial({
    color: 0x9a9a94, polygonOffset: true,
    polygonOffsetFactor: -1, polygonOffsetUnits: -1});
  let renderizadas = 0;
  for (const m of doc.meshes) {
    if (m.role === 'curb-ramp' && m.support !== 'draped_candidate' &&
        !incluirRampasNaoMedidas) continue;
    const pos = m.grid?.positions ?? m.quad_draped ?? m.quad;
    const idx = m.grid?.indices ?? [0, 1, 2, 0, 2, 3];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',
      new THREE.Float32BufferAttribute(pos.flat(), 3));
    geo.setIndex(idx);
    if (geo.computeVertexNormals) geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, m.role === 'zebra' ? matZebra : matRampa);
    mesh.name = m.id;
    mesh.userData = {role: m.role, crossing: m.crossing,
      support: m.support ?? 'pending', approved: m.approved === true,
      signal_group: doc.crossings?.find(c => c.id === m.crossing)
        ?.signal_group ?? null};
    mesh.renderOrder = m.role === 'zebra' ? 2 : 1;
    grupo.add(mesh);
    renderizadas++;
  }
  return {grupo, renderizadas, resumo: resumoCrossingGeometry(doc)};
}
