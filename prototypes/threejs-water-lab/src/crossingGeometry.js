// Bay of All Saints — zebra/rampas drapadas no runtime (Three.js).
// Consome crossing-geometry.json (boas/crossing-geometry-v1) depois do
// drape (tools/runtime/drape_crossing_geometry.py): zebra vira decalque
// sobre a grade drapada; rampa só vira malha quando o drape mediu
// meio-fio de verdade (support=draped_candidate). Rampa sem meio-fio
// medido NÃO vira lombada inventada no chão plano — é omitida com
// motivo declarado no resumo/snapshot. Nada aprovado por inércia:
// approved=false e terrain_review viajam junto.
import {quadDegenerado, malhaDegenerada, pontosValidos3, lerCampo, ehLista,
  itensLista, fotografarPontos3, fotografarIndices, CAMPO_ILEGIVEL}
  from './geometriaQuadCore.mjs';
import {parseJsonEstrito} from './runtime/jsonEstrito.mjs';

// Fotografia única do doc (só campos do contrato, leitura protegida):
// o validado é o resumido/renderizado — getter hostil reprova nomeado
// e grade/quad mutante não troca o Y entre validar e renderizar.
// Vocabulário de support do gerador (crossing_geometry.py emite
// pending; drape_crossing_geometry.py emite os demais). Fora dele é
// dado inventado, não veredito.
const SUPPORTS = new Set(['pending', 'draped_candidate',
  'unsupported_partial', 'unsupported', 'curb_not_found',
  'high_edge_on_road', 'slope_exceeds_1_12']);
function fotoVereditos(v) {
  if (v === undefined) return undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v))
    return CAMPO_ILEGIVEL;
  let chaves = [];
  try { chaves = Object.keys(v); } catch { return CAMPO_ILEGIVEL; }
  const copia = {};
  for (const k of chaves) {
    const valor = lerCampo(v, k);
    // Contagem só vale inteiro não-negativo; o resto (texto, fração,
    // getter hostil) marca o mapa inteiro como ilegível em vez de
    // sumir da foto e passar como ausente.
    if (!Number.isInteger(valor) || valor < 0) return CAMPO_ILEGIVEL;
    copia[k] = valor;
  }
  return copia;
}
function fotoGrade(grid) {
  if (!grid) return null;
  if (typeof grid !== 'object')
    return {positions: undefined, indices: undefined};
  return {
    positions: fotografarPontos3(lerCampo(grid, 'positions')),
    indices: fotografarIndices(lerCampo(grid, 'indices')),
  };
}
function fotografarDoc(doc) {
  const meshesBrutas = lerCampo(doc, 'meshes');
  const meshesItens = ehLista(meshesBrutas) ? itensLista(meshesBrutas)
    : (meshesBrutas === undefined ? undefined : CAMPO_ILEGIVEL);
  const crossingsBrutas = lerCampo(doc, 'crossings');
  const crossingsItens = ehLista(crossingsBrutas)
    ? itensLista(crossingsBrutas)
    : (crossingsBrutas === undefined ? undefined : CAMPO_ILEGIVEL);
  const drape = lerCampo(doc, 'drape');
  const stats = lerCampo(doc, 'stats');
  const status = lerCampo(doc, 'status');
  return {
    schema: lerCampo(doc, 'schema'),
    approved: lerCampo(doc, 'approved'),
    status: typeof status === 'string' ? status : 'candidate',
    drape: drape && typeof drape === 'object'
      ? {verdicts: fotoVereditos(lerCampo(drape, 'verdicts'))}
      : (drape === CAMPO_ILEGIVEL ? null : drape),
    stats: stats && typeof stats === 'object'
      ? {drape_verdicts: fotoVereditos(lerCampo(stats, 'drape_verdicts'))}
      : null,
    crossings: ehLista(crossingsItens) ? crossingsItens.map((c) =>
      (!c || typeof c !== 'object') ? c : {
        id: lerCampo(c, 'id'), signal_group: lerCampo(c, 'signal_group'),
      }) : crossingsItens,
    meshes: ehLista(meshesItens) ? meshesItens.map((m) => {
      if (!m || typeof m !== 'object') return m;
      const drapeMesh = lerCampo(m, 'drape');
      const rise = drapeMesh && typeof drapeMesh === 'object'
        ? lerCampo(drapeMesh, 'rise_m') : null;
      return {
        id: lerCampo(m, 'id'), crossing: lerCampo(m, 'crossing'),
        role: lerCampo(m, 'role'), support: lerCampo(m, 'support'),
        approved: lerCampo(m, 'approved'),
        grid: fotoGrade(lerCampo(m, 'grid')),
        quad_draped: fotografarPontos3(lerCampo(m, 'quad_draped')),
        quad: fotografarPontos3(lerCampo(m, 'quad')),
        drape: {rise_m: Number.isFinite(rise) ? rise : null},
      };
    }) : meshesItens,
  };
}
function preparar(doc) {
  const foto = fotografarDoc(doc);
  return {foto, v: validarFoto(foto)};
}

export function validarCrossingGeometry(doc) {
  return preparar(doc).v;
}

function validarFoto(doc) {
  const erros = [], avisos = [];
  if (doc?.schema !== 'boas/crossing-geometry-v1')
    erros.push('schema boas/crossing-geometry-v1 ausente');
  const ids = new Set();
  let zebras = 0, rampas = 0, drapadas = 0;
  const vereditos = {};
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
    // Support fora do vocabulário do gerador passava e a rampa era
    // omitida com motivo inventado (zebra renderizava igual).
    if (m.support != null && !SUPPORTS.has(m.support))
      erros.push(`support desconhecido: ${rotulo(m.id)} ${rotulo(m.support)}`);
    else if (m.support != null)
      vereditos[m.support] = (vereditos[m.support] ?? 0) + 1;
    if (m.approved === true) avisos.push(`mesh aprovada no dado: ${rotulo(m.id)}`);
  }
  if (!ids.size) erros.push('nenhuma mesh de travessia');
  if (!doc?.drape) avisos.push('sem drape: support pendente, zebra no Y declarado');
  // SSOT do veredito é a contagem das meshes: o mapa declarado
  // (drape.verdicts/stats.drape_verdicts) era republicado cru no
  // resumo — draped_candidate:999 e curb_not_found:-5 passavam com
  // 1 mesh só. Declarado divergente/ilegível reprova nomeado.
  for (const [nome, declarado] of [['drape.verdicts', doc?.drape?.verdicts],
      ['stats.drape_verdicts', doc?.stats?.drape_verdicts]]) {
    if (declarado === undefined) continue;
    const chaves = declarado === CAMPO_ILEGIVEL ? null
      : new Set([...Object.keys(declarado), ...Object.keys(vereditos)]);
    if (!chaves || [...chaves].some((k) =>
        !SUPPORTS.has(k) || (declarado[k] ?? 0) !== (vereditos[k] ?? 0)))
      erros.push(`vereditos do drape divergem das meshes: ${nome}`);
  }
  return {ok: erros.length === 0, erros, avisos, meshes: ids.size,
    zebras, rampas, drapadas, vereditos};
}

export function resumoCrossingGeometry(docBruto) {
  const {foto: doc, v} = preparar(docBruto);
  const omitidas = (Array.isArray(doc?.meshes) ? doc.meshes : [])
    .filter(m => m?.role === 'curb-ramp' && m.support !== 'draped_candidate')
    .map(m => ({id: m.id, motivo: typeof m.support === 'string' ? m.support : 'pending',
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
export function criarMeshesCrossing(THREE, docBruto, opcoes = {}) {
  const {foto: doc, v} = preparar(docBruto);
  if (!v.ok) throw new Error(v.erros.join('; '));
  // Opções não-objeto (null de save/config) caem no padrão, sem lançar;
  // incluir rampa não medida só com true de verdade — 'false'/1/[]
  // truthy renderizava rampa sem meio-fio medido (lombada inventada).
  const opts = opcoes && typeof opcoes === 'object' && !Array.isArray(opcoes)
    ? opcoes : {};
  const incluirRampasNaoMedidas = lerCampo(opts, 'incluirRampasNaoMedidas') === true;
  const grupo = new THREE.Group();
  grupo.name = 'crossing-geometry';
  const matZebra = [lerCampo(opts, 'zebraMaterial')].find((x) => x != null && x !== CAMPO_ILEGIVEL) ?? new THREE.MeshBasicMaterial({
    color: 0xf5f5f0, transparent: true, opacity: 0.92,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    depthWrite: false});
  const matRampa = [lerCampo(opts, 'rampMaterial')].find((x) => x != null && x !== CAMPO_ILEGIVEL) ?? new THREE.MeshBasicMaterial({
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
      support: typeof m.support === 'string' ? m.support : 'pending',
      approved: m.approved === true,
      signal_group: doc.crossings?.find(c => c.id === m.crossing)
        ?.signal_group ?? null};
    mesh.renderOrder = m.role === 'zebra' ? 2 : 1;
    grupo.add(mesh);
    renderizadas++;
  }
  return {grupo, renderizadas, resumo: resumoCrossingGeometry(doc)};
}
