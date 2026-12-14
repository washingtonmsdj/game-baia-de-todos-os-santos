// Bay of All Saints — zebra/rampas drapadas no runtime (Three.js).
// Consome crossing-geometry.json (boas/crossing-geometry-v1) depois do
// drape (tools/runtime/drape_crossing_geometry.py): zebra vira decalque
// sobre a grade drapada; rampa só vira malha quando o drape mediu
// meio-fio de verdade (support=draped_candidate). Rampa sem meio-fio
// medido NÃO vira lombada inventada no chão plano — é omitida com
// motivo declarado no resumo/snapshot. Nada aprovado por inércia:
// approved=false e terrain_review viajam junto.
const finite3 = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

export function validarCrossingGeometry(doc) {
  const erros = [], avisos = [];
  if (doc?.schema !== 'boas/crossing-geometry-v1')
    erros.push('schema boas/crossing-geometry-v1 ausente');
  const ids = new Set();
  let zebras = 0, rampas = 0, drapadas = 0;
  for (const m of doc?.meshes ?? []) {
    if (!m.id || ids.has(m.id)) erros.push(`mesh inválida/duplicada: ${m.id}`);
    ids.add(m.id);
    if (m.role === 'zebra') zebras++;
    else if (m.role === 'curb-ramp') rampas++;
    else erros.push(`role desconhecido: ${m.id} ${m.role}`);
    const pos = m.grid?.positions ?? m.quad_draped ?? m.quad;
    if (!Array.isArray(pos) || pos.length < 4 || !pos.every(finite3))
      erros.push(`geometria inválida: ${m.id}`);
    if (m.grid && (!Array.isArray(m.grid.indices) ||
        m.grid.indices.some(i => !Number.isInteger(i) || i < 0 ||
          i >= m.grid.positions.length)))
      erros.push(`índices de grade inválidos: ${m.id}`);
    if (m.support === 'draped_candidate') drapadas++;
    if (m.approved === true) avisos.push(`mesh aprovada no dado: ${m.id}`);
  }
  if (!ids.size) erros.push('nenhuma mesh de travessia');
  if (!doc?.drape) avisos.push('sem drape: support pendente, zebra no Y declarado');
  return {ok: erros.length === 0, erros, avisos, meshes: ids.size,
    zebras, rampas, drapadas,
    vereditos: doc?.drape?.verdicts ?? doc?.stats?.drape_verdicts ?? {}};
}

export function resumoCrossingGeometry(doc) {
  const v = validarCrossingGeometry(doc);
  const omitidas = (doc?.meshes ?? [])
    .filter(m => m.role === 'curb-ramp' && m.support !== 'draped_candidate')
    .map(m => ({id: m.id, motivo: m.support ?? 'pending',
      rise_m: m.drape?.rise_m ?? null}));
  return {ok: v.ok, approved: doc?.approved === true,
    status: doc?.status ?? 'candidate', crossings: doc?.crossings?.length ?? 0,
    zebras: v.zebras, rampas: v.rampas, drapadas: v.drapadas,
    rampasOmitidas: omitidas, vereditos: v.vereditos, avisos: v.avisos};
}

export async function carregarCrossingGeometry(fetchFn, url = '/data/crossing-geometry.json') {
  const res = await fetchFn(url);
  if (!res?.ok) throw new Error(`crossing-geometry HTTP ${res?.status ?? '?'}`);
  const doc = await res.json();
  const v = validarCrossingGeometry(doc);
  if (!v.ok) throw new Error(v.erros.join('; '));
  return doc;
}

// THREE injetado (duck-typed p/ teste headless). Retorna Group com uma
// malha por peça renderizável + resumo com omitidas declaradas.
export function criarMeshesCrossing(THREE, doc, opcoes = {}) {
  const v = validarCrossingGeometry(doc);
  if (!v.ok) throw new Error(v.erros.join('; '));
  const grupo = new THREE.Group();
  grupo.name = 'crossing-geometry';
  const matZebra = opcoes.zebraMaterial ?? new THREE.MeshBasicMaterial({
    color: 0xf5f5f0, transparent: true, opacity: 0.92,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    depthWrite: false});
  const matRampa = opcoes.rampMaterial ?? new THREE.MeshBasicMaterial({
    color: 0x9a9a94, polygonOffset: true,
    polygonOffsetFactor: -1, polygonOffsetUnits: -1});
  let renderizadas = 0;
  for (const m of doc.meshes) {
    if (m.role === 'curb-ramp' && m.support !== 'draped_candidate' &&
        !opcoes.incluirRampasNaoMedidas) continue;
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
