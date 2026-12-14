// Consumo runtime de boas/signal-nodes-v1 (public/data/signal-nodes.json).
// Engine-neutro: valida o dado contra o slice vigente e prepara o gate de
// entrada pedonal. Dado ausente/invalido/velho NAO trava o NPC nem aprova
// nada: cai para as fases do slice com motivo declarado no snapshot.
// Dado valido com ped_phase_ok=false TRAVA a entrada na travessia
// (fail-closed): a fase ped nao comporta a travessia a 1,2 m/s + folga,
// entao o NPC espera no no de espera ate o slice regenerar a fase.
const finito = (v) => typeof v === 'number' && Number.isFinite(v);
const pos3 = (v) => Array.isArray(v) && v.length === 3 && v.every(finito);
const perto = (a, b, tol = 0.02) => pos3(a) && pos3(b) && a.every((v, i) => Math.abs(v - b[i]) <= tol);

export function validarSignalNodes(doc, config = null, configSha256 = null) {
  const erros = [], avisos = [];
  if (!doc || doc.schema !== 'boas/signal-nodes-v1') {
    return { ok: false, erros: [`schema inesperado: ${doc?.schema ?? 'ausente'}`], avisos };
  }
  if (doc.approved !== false && doc.status !== 'approved') avisos.push('approved nao declarado false');
  const nodes = Array.isArray(doc.nodes) ? doc.nodes : [];
  const heads = Array.isArray(doc.heads) ? doc.heads : [];
  const crossingId = doc.crossing?.id ?? null;
  if (!crossingId) erros.push('crossing.id ausente');
  const espera = nodes.filter((n) => n.kind === 'crossing' && n.crossing_id === crossingId);
  if (espera.length !== 2) erros.push(`nos de espera da travessia: ${espera.length} (esperado 2)`);
  for (const n of espera) {
    if (!pos3(n.position)) erros.push(`no ${n.id} sem posicao valida`);
    if (n.signal_group !== 'ped') erros.push(`no ${n.id} signal_group != ped`);
  }
  const pedHeads = heads.filter((h) => h.group === 'ped');
  if (pedHeads.length !== 2) erros.push(`focos pedonais: ${pedHeads.length} (esperado 2)`);
  for (const h of pedHeads) {
    if ((h.lamps ?? []).includes('amber')) erros.push(`foco ${h.id} com ambar pedonal`);
    const outro = espera.find((n) => n.id !== h.waiting_node);
    if (!outro) erros.push(`foco ${h.id} waiting_node desconhecido: ${h.waiting_node}`);
    else if (!perto(h.position, outro.position)) erros.push(`foco ${h.id} nao esta no lado oposto de ${h.waiting_node}`);
    for (const cor of ['red', 'green']) {
      const nome = h.lamp_mesh_names?.[cor] ?? '';
      if (!new RegExp(`^SLICE_LAMP_ped_${cor}_\\d+$`).test(nome)) erros.push(`foco ${h.id} mesh ${cor} fora do contrato: ${nome || 'ausente'}`);
    }
  }
  for (const grupo of ['main', 'side']) {
    if (!heads.some((h) => h.group === grupo)) erros.push(`foco veicular ${grupo} ausente`);
  }
  // Timing recalculado, nao confiado: minimo = comprimento/velocidade + folga.
  const t = doc.timing ?? {};
  const comprimento = doc.crossing?.length_m;
  if (!finito(comprimento) || comprimento <= 0) erros.push('crossing.length_m invalido');
  if (!finito(t.ped_phase_s) || !finito(t.ped_speed_mps) || !finito(t.ped_clearance_s)) {
    erros.push('timing ped incompleto');
  } else if (finito(comprimento)) {
    const minimo = Math.round((comprimento / t.ped_speed_mps + t.ped_clearance_s) * 100) / 100;
    if (Math.abs((t.ped_minimum_s ?? -1) - minimo) > 0.011) erros.push(`ped_minimum_s ${t.ped_minimum_s} != recalculado ${minimo}`);
    if (t.ped_phase_ok !== (t.ped_phase_s >= minimo)) erros.push('ped_phase_ok inconsistente com o timing recalculado');
  }
  // Fases do dado tem de ser as fases do slice: divergiu, o dado e de outro ciclo.
  if (config) {
    if (doc.source_slice !== config.id) erros.push(`source_slice ${doc.source_slice} != slice ${config.id}`);
    const fasesDoc = (doc.phases ?? []).map((p) => `${p.group}:${p.seconds}`).join('|');
    const fasesSlice = (config.phases ?? []).map((p) => `${p.group}:${p.seconds}`).join('|');
    if (fasesDoc !== fasesSlice) erros.push('fases do signal-nodes divergem das fases do slice');
    const pontos = config.crossing?.points ?? [];
    if (config.crossing?.id !== crossingId) erros.push(`crossing ${crossingId} != travessia do slice ${config.crossing?.id}`);
    if (pontos.length === 2 && espera.length === 2 && !espera.every((n, i) => perto(n.position, pontos[i]))) {
      erros.push('nos de espera fora dos endpoints da travessia do slice (dado velho?)');
    }
    const fasePed = (config.phases ?? []).find((p) => p.group === 'ped');
    if (fasePed && finito(t.ped_phase_s) && fasePed.seconds !== t.ped_phase_s) erros.push('ped_phase_s diverge da fase ped do slice');
  }
  if (configSha256) {
    const sha = doc.provenance?.source_sha256 ?? null;
    if (sha !== configSha256) erros.push(`provenance.source_sha256 ${sha?.slice(0, 12) ?? 'ausente'} != slice vigente ${configSha256.slice(0, 12)} (signal-nodes velho; regenerar)`);
  }
  avisos.push(...(doc.avisos ?? []));
  return { ok: erros.length === 0, erros, avisos };
}

export function prepararSignalNodes(doc, config = null, configSha256 = null) {
  if (!doc) {
    return { fonte: 'fallback-slice', motivo: 'signal-nodes ausente/nao carregado', pedPhaseOk: null,
      resumo: { loaded: false, fonte: 'fallback-slice', motivo: 'signal-nodes ausente/nao carregado' } };
  }
  const validacao = validarSignalNodes(doc, config, configSha256);
  const resumo = { loaded: validacao.ok, schema: doc.schema ?? null, status: doc.status ?? null,
    approved: doc.approved ?? null, source_slice: doc.source_slice ?? null,
    nodes: doc.nodes?.length ?? 0, heads: doc.heads?.length ?? 0,
    crossing_id: doc.crossing?.id ?? null, crossing_length_m: doc.crossing?.length_m ?? null,
    ped_phase_s: doc.timing?.ped_phase_s ?? null, ped_minimum_s: doc.timing?.ped_minimum_s ?? null,
    ped_phase_ok: doc.timing?.ped_phase_ok ?? null,
    source_sha256: doc.provenance?.source_sha256 ?? null,
    erros: validacao.erros, avisos: validacao.avisos };
  if (!validacao.ok) {
    const motivo = `signal-nodes invalido/velho: ${validacao.erros.join('; ')}`;
    return { fonte: 'fallback-slice', motivo, pedPhaseOk: null, resumo: { ...resumo, fonte: 'fallback-slice', motivo } };
  }
  const pedPhaseOk = doc.timing.ped_phase_ok === true;
  const motivo = pedPhaseOk ? 'gate ped aberto pelo dado'
    : `gate ped fechado: fase ${doc.timing.ped_phase_s}s < minimo ${doc.timing.ped_minimum_s}s`;
  return { fonte: 'signal-nodes', motivo, pedPhaseOk, doc, resumo: { ...resumo, fonte: 'signal-nodes', motivo } };
}

export async function carregarSignalNodes(fetchFn, { config = null, configSha256 = null, url = '/data/signal-nodes.json' } = {}) {
  try {
    const resposta = await fetchFn(url);
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status} em ${url}`);
    return prepararSignalNodes(await resposta.json(), config, configSha256);
  } catch (erro) {
    const motivo = `signal-nodes nao carregado: ${String(erro?.message ?? erro)}`;
    return { fonte: 'fallback-slice', motivo, pedPhaseOk: null,
      resumo: { loaded: false, fonte: 'fallback-slice', motivo } };
  }
}

// Estado dos focos por grupo na fase vigente (para view/smoke provarem que
// ped verde nunca coexiste com main/side verde).
export function estadoDosFocos(gate, faseGrupo) {
  const verde = (g) => faseGrupo === g && (g !== 'ped' || gate?.fonte !== 'signal-nodes' || gate.pedPhaseOk);
  return { main: verde('main') ? 'green' : faseGrupo === 'mainAmber' ? 'amber' : 'red',
    side: verde('side') ? 'green' : faseGrupo === 'sideAmber' ? 'amber' : 'red',
    ped: verde('ped') ? 'green' : 'red' };
}
