// Ruas como dados — contrato engine-neutro boas/road-network-v1.
// Núcleo puro (sem Three.js/Rapier): deriva nós/arestas dirigidas/faixas das
// rotas do urban_slice, valida a rede, acha caminho no grafo e projeta o
// spawn veicular sobre a faixa mais próxima. Three.js consome hoje; outra
// engine consome o mesmo JSON depois, sem remodelar Salvador.
// Coordenadas: position = [x, y, z] com y para cima (espaço do slice,
// "X,Z,-Y"); heading = atan2(dx, dz), frente = (sin, cos) em XZ — mesma
// convenção do veículo dirigível e do yaw do runtime.
const distXZ = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const round = (n, casas = 3) => +n.toFixed(casas);
const porId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function derivarRede(slice, { larguraFaixaM = 3.2, faixasPorSentido = 1 } = {}) {
  if (!slice || !Array.isArray(slice.routes) || slice.routes.length === 0)
    throw new Error('slice sem routes: nada para derivar');
  const nodes = new Map(), edges = new Map(), lanes = [], routes = [];
  for (const route of slice.routes) {
    if (!Array.isArray(route.node_ids) || !Array.isArray(route.edge_ids) ||
        !Array.isArray(route.points) ||
        route.node_ids.length !== route.edge_ids.length + 1 ||
        route.points.length !== route.node_ids.length)
      throw new Error(`rota ${route.id ?? '?'} inconsistente: node_ids/edge_ids/points não fecham`);
    routes.push({ id: route.id, signal_group: route.signal_group ?? null,
      speed_m_s: route.speed_m_s, node_ids: [...route.node_ids], edge_ids: [...route.edge_ids] });
    for (let i = 0; i < route.edge_ids.length; i++) {
      const from = route.node_ids[i], to = route.node_ids[i + 1], id = route.edge_ids[i];
      if (!nodes.has(from)) nodes.set(from, { id: from, position: route.points[i].map((n) => round(n, 6)) });
      if (!nodes.has(to)) nodes.set(to, { id: to, position: route.points[i + 1].map((n) => round(n, 6)) });
      const existente = edges.get(id);
      if (existente) {
        // Aresta compartilhada entre rotas tem que ser a mesma aresta dirigida;
        // divergência é erro de dado, não algo para resolver em silêncio.
        if (existente.from !== from || existente.to !== to)
          throw new Error(`aresta ${id} compartilhada com sentidos divergentes (${existente.from}->${existente.to} × ${from}->${to})`);
        continue;
      }
      edges.set(id, { id, from, to,
        osm_way_id: Number(id.match(/way-(\d+)/)?.[1] ?? 0),
        length_m: round(distXZ(route.points[i], route.points[i + 1])),
        speed_m_s: route.speed_m_s, signal_group: route.signal_group ?? null,
        direction: 'oneway' });
    }
  }
  for (const e of edges.values())
    for (let k = 0; k < faixasPorSentido; k++)
      lanes.push({ id: `${e.id}#lane-${k}`, edge_id: e.id, index: k, width_m: larguraFaixaM,
        offset_m: round((k - (faixasPorSentido - 1) / 2) * larguraFaixaM), direction: e.direction });
  // Saída determinística: mesma entrada => mesmo arquivo, byte a byte.
  return { schema: 'boas/road-network-v1', source_slice: slice.id ?? null,
    status: slice.status ?? null, coordinate_space: slice.coordinate_space ?? null,
    nodes: [...nodes.values()].sort(porId), edges: [...edges.values()].sort(porId),
    lanes: lanes.sort(porId), routes: routes.sort(porId),
    signals: slice.signals ?? [], junction: slice.junction ?? null,
    crossings: slice.crossing ? [slice.crossing] : (slice.crossings ?? []),
    spawns: { player: slice.spawn ?? null, heading: slice.heading ?? null, vehicle: null } };
}

export function validarRede(rede) {
  const erros = [], avisos = [], ids = new Set(rede.nodes.map((n) => n.id));
  const out = new Map(), inc = new Map(), edgePorId = new Map();
  for (const e of rede.edges) {
    edgePorId.set(e.id, e);
    if (!ids.has(e.from) || !ids.has(e.to)) erros.push(`aresta ${e.id} nó inexistente`);
    if (e.from === e.to) erros.push(`aresta ${e.id} laço no mesmo nó`);
    if (!(e.length_m > 0)) erros.push(`aresta ${e.id} comprimento inválido`);
    if (!(e.speed_m_s > 0)) erros.push(`aresta ${e.id} velocidade inválida`);
    out.set(e.from, (out.get(e.from) ?? 0) + 1);
    inc.set(e.to, (inc.get(e.to) ?? 0) + 1);
  }
  for (const n of rede.nodes) {
    if (!out.has(n.id) && !inc.has(n.id)) erros.push(`nó órfão ${n.id}`);
    else if (!out.has(n.id)) avisos.push(`nó sem saída ${n.id}`);
    else if (!inc.has(n.id)) avisos.push(`nó sem entrada ${n.id}`);
    if (!n.position?.every(Number.isFinite)) erros.push(`nó ${n.id} posição inválida`);
  }
  const laneEdges = new Set(rede.lanes.map((l) => l.edge_id));
  for (const e of rede.edges) if (!laneEdges.has(e.id)) erros.push(`aresta ${e.id} sem faixa`);
  for (const l of rede.lanes) {
    if (!edgePorId.has(l.edge_id)) erros.push(`faixa ${l.id} aresta inexistente`);
    if (!(l.width_m >= 2.5 && l.width_m <= 4)) avisos.push(`faixa ${l.id} largura ${l.width_m}`);
  }
  // Rotas-fixture têm que ser caminhos contínuos no grafo derivado.
  for (const r of rede.routes ?? [])
    for (let i = 0; i < r.edge_ids.length; i++) {
      const e = edgePorId.get(r.edge_ids[i]);
      if (!e) { erros.push(`rota ${r.id} aresta ${r.edge_ids[i]} fora da rede`); continue; }
      if (e.from !== r.node_ids[i] || e.to !== r.node_ids[i + 1])
        erros.push(`rota ${r.id} descontinuidade em ${r.edge_ids[i]}`);
    }
  // Conectividade fraca: rede viária do slice é um componente só.
  const adj = new Map();
  for (const e of rede.edges) {
    (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)).push(e.to);
    (adj.get(e.to) ?? adj.set(e.to, []).get(e.to)).push(e.from);
  }
  const seen = new Set(), q = [rede.nodes[0]?.id];
  while (q.length) { const n = q.pop(); if (seen.has(n)) continue; seen.add(n); q.push(...(adj.get(n) ?? [])); }
  if (seen.size !== rede.nodes.length) erros.push(`grafo desconectado ${seen.size}/${rede.nodes.length}`);
  return { erros, avisos, stats: { nodes: rede.nodes.length, edges: rede.edges.length,
    lanes: rede.lanes.length, routes: (rede.routes ?? []).length,
    total_length_m: round(rede.edges.reduce((s, e) => s + e.length_m, 0), 1) } };
}

// Dijkstra por comprimento sobre arestas dirigidas: rota IA nasce do grafo,
// não de loop manual. Retorna null sem caminho (nunca inventa atalho).
export function caminhoMaisCurto(rede, deId, paraId) {
  const adj = new Map();
  for (const e of rede.edges) (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)).push(e);
  const dist = new Map([[deId, 0]]), prev = new Map(), fila = [[0, deId]];
  while (fila.length) {
    fila.sort((a, b) => a[0] - b[0]);
    const [d, n] = fila.shift();
    if (d > (dist.get(n) ?? Infinity)) continue;
    if (n === paraId) break;
    for (const e of adj.get(n) ?? []) {
      const nd = d + e.length_m;
      if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, e); fila.push([nd, e.to]); }
    }
  }
  if (!dist.has(paraId)) return null;
  const edge_ids = [], node_ids = [paraId];
  for (let n = paraId; n !== deId;) { const e = prev.get(n); edge_ids.unshift(e.id); node_ids.unshift(e.from); n = e.from; }
  return { node_ids, edge_ids, length_m: round(dist.get(paraId), 1) };
}

// Spawn veicular = projeção do spawn do jogador no segmento de aresta mais
// próximo (posição derivada de dado, nenhuma coordenada inventada no código).
// Aviso, não erro, se ficar longe: quem decide é o gate do chão.
export function spawnVeicular(rede, { maxDistanciaM = 15 } = {}) {
  const origem = rede.spawns?.player;
  if (!origem) return null;
  const pos = new Map(rede.nodes.map((n) => [n.id, n.position]));
  let melhor = null;
  for (const e of rede.edges) {
    const a = pos.get(e.from), b = pos.get(e.to);
    const abx = b[0] - a[0], abz = b[2] - a[2], len2 = abx * abx + abz * abz;
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0,
      ((origem[0] - a[0]) * abx + (origem[2] - a[2]) * abz) / len2));
    const p = [a[0] + abx * t, a[1] + (b[1] - a[1]) * t, a[2] + abz * t];
    const d = distXZ(origem, p);
    if (!melhor || d < melhor.distance_from_player_spawn_m)
      melhor = { position: p.map((n) => round(n, 6)),
        heading: round(Math.atan2(abx, abz), 6), edge_id: e.id,
        lane_id: rede.lanes.find((l) => l.edge_id === e.id)?.id ?? null,
        distance_from_player_spawn_m: round(d) };
  }
  if (melhor && melhor.distance_from_player_spawn_m > maxDistanciaM)
    melhor.warning = `spawn veicular a ${melhor.distance_from_player_spawn_m} m do spawn do jogador (>${maxDistanciaM} m)`;
  return melhor;
}

// Documento final do pipeline: rede + spawn veicular + validação + proveniência.
export function montarDocumento(slice, { sourceFile = null, sourceSha256 = null } = {}) {
  const rede = derivarRede(slice);
  rede.spawns.vehicle = spawnVeicular(rede);
  const validacao = validarRede(rede);
  if (rede.spawns.vehicle?.warning) validacao.avisos.push(rede.spawns.vehicle.warning);
  if (!rede.spawns.vehicle) validacao.avisos.push('sem spawn veicular (slice sem spawn do jogador)');
  return { ...rede,
    provenance: { generated_by: 'scripts/generate-road-network.mjs',
      source_file: sourceFile, source_sha256: sourceSha256,
      note: 'derivado das rotas do slice; largura de faixa 3,2 m é gameplay, não medida verificada; direção oneway assumida pelo sentido do loop até conferir oneway OSM' },
    validation: validacao };
}

// --- Consumo no runtime (Three.js hoje, outra engine depois) ---
// O runtime NÃO deriva a rede de novo nem confia no arquivo: carrega o JSON
// gerado pelo pipeline, revalida com validarRede e só então usa o spawn
// veicular do dado. Falha de rede/arquivo é declarada no resumo (loaded:false
// + erro), nunca escondida — quem chama decide o fallback.
export function spawnVeiculoDoDado(doc) {
  const v = doc?.spawns?.vehicle;
  if (!v || !Array.isArray(v.position) || v.position.length !== 3 ||
      !v.position.every(Number.isFinite) || !Number.isFinite(v.heading)) return null;
  return { position: [...v.position], heading: v.heading,
    edge_id: v.edge_id ?? null, lane_id: v.lane_id ?? null,
    distance_from_player_spawn_m: v.distance_from_player_spawn_m ?? null };
}

export function resumirRedeRuntime(doc) {
  if (!doc || doc.schema !== 'boas/road-network-v1')
    return { loaded: false, erro: `schema inesperado: ${doc?.schema ?? 'ausente'}` };
  const validacao = validarRede(doc);
  const edgePorId = new Map(doc.edges.map((e) => [e.id, e]));
  // Rotas IA conferidas no grafo: comprimento somado das arestas dirigidas,
  // não do loop manual do slice.
  const rotas = (doc.routes ?? []).map((r) => ({ id: r.id,
    arestas: r.edge_ids.length,
    length_m: round(r.edge_ids.reduce((s, id) => s + (edgePorId.get(id)?.length_m ?? 0), 0), 1) }));
  return { loaded: validacao.erros.length === 0, schema: doc.schema,
    status: doc.status ?? null, source_slice: doc.source_slice ?? null,
    stats: validacao.stats, erros: validacao.erros, avisos: validacao.avisos,
    rotas, vehicleSpawn: spawnVeiculoDoDado(doc),
    source_sha256: doc.provenance?.source_sha256 ?? null };
}

export async function carregarRoadNetwork(fetchFn, url = '/data/road-network.json') {
  try {
    const resposta = await fetchFn(url);
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status} em ${url}`);
    const doc = await resposta.json();
    return { rede: doc, resumo: resumirRedeRuntime(doc) };
  } catch (erro) {
    return { rede: null, resumo: { loaded: false, erro: String(erro?.message ?? erro) } };
  }
}

// --- Rotas IA pelo grafo (caminhoMaisCurto) ---
// A rota do carro IA nasce do grafo dirigido, nao do loop manual do slice:
// o loop vira fixture que so declara inicio, no de aproximacao ao cruzamento
// e grupo do semaforo. O tour fechado da simulacao e
//   caminhoMaisCurto(inicio, aproximacao) + caminhoMaisCurto(aproximacao, inicio)
// No grafo dirigido do slice isso preserva a semantica main/side: o caminho
// mais curto do cruzamento ate a aproximacao da Chile e obrigado a dar a
// volta pelo ramo da Chile, e o da Vassouras usa o atalho lateral — nenhum
// dos dois e escolhido a mao, e o Dijkstra que decide. Sem caminho ou rede
// invalida: fail-closed, rotas vazias e erro declarado (quem chama cai para
// os loops do slice e declara o fallback no snapshot).
export function planejarRotaIa(rede, { de, para, via = [] } = {}) {
  if (!rede || !Array.isArray(rede.nodes) || !Array.isArray(rede.edges) || !de || !para) return null;
  const pos = new Map(rede.nodes.map((n) => [n.id, n.position]));
  const paradas = [de, ...via, para];
  if (paradas.some((id) => !pos.has(id))) return null;
  const node_ids = [], edge_ids = [];
  let length_m = 0;
  for (let i = 0; i + 1 < paradas.length; i++) {
    const trecho = caminhoMaisCurto(rede, paradas[i], paradas[i + 1]);
    if (!trecho) return null;
    node_ids.push(...(i === 0 ? trecho.node_ids : trecho.node_ids.slice(1)));
    edge_ids.push(...trecho.edge_ids);
    length_m += trecho.length_m;
  }
  return { de, para, via: [...via], node_ids, edge_ids,
    length_m: round(length_m, 1), points: node_ids.map((id) => [...pos.get(id)]) };
}

export function gerarRotasIa(rede, { ordem = null } = {}) {
  const fallback = (erro) => ({ rotas: [],
    resumo: { fonte: 'fallback-loops-slice', rotas: [], erro } });
  if (!rede || rede.schema !== 'boas/road-network-v1')
    return fallback(`schema inesperado: ${rede?.schema ?? 'ausente'}`);
  const validacao = validarRede(rede);
  if (validacao.erros.length) return fallback(`rede invalida: ${validacao.erros.join('; ')}`);
  if (!Array.isArray(rede.routes) || rede.routes.length === 0)
    return fallback('rede sem rotas-fixture (inicio/aproximacao/semaforo)');
  const edgePorId = new Map(rede.edges.map((e) => [e.id, e]));
  const rotas = [];
  for (const fixture of rede.routes) {
    const inicio = fixture.node_ids?.[0];
    const aproximacao = fixture.node_ids?.at(-2);
    if (!inicio || !aproximacao || inicio === aproximacao)
      return fallback(`rota-fixture ${fixture.id ?? '?'} sem inicio/aproximacao distintos`);
    const ida = planejarRotaIa(rede, { de: inicio, para: aproximacao });
    const volta = planejarRotaIa(rede, { de: aproximacao, para: inicio });
    if (!ida || !volta)
      return fallback(`sem caminho no grafo para a rota ${fixture.id} (${inicio} <-> ${aproximacao})`);
    const node_ids = [...ida.node_ids, ...volta.node_ids.slice(1)];
    const edge_ids = [...ida.edge_ids, ...volta.edge_ids];
    // Continuidade provada aresta a aresta: tour que nao fecha nao entra.
    for (let i = 0; i < edge_ids.length; i++) {
      const e = edgePorId.get(edge_ids[i]);
      if (!e || e.from !== node_ids[i] || e.to !== node_ids[i + 1])
        return fallback(`rota IA ${fixture.id} descontinua em ${edge_ids[i]}`);
    }
    if (node_ids.at(-1) !== inicio) return fallback(`rota IA ${fixture.id} nao fecha no inicio`);
    rotas.push({ id: fixture.id, signal_group: fixture.signal_group ?? null,
      speed_m_s: fixture.speed_m_s, node_ids, edge_ids,
      points: [...ida.points, ...volta.points.slice(1)],
      length_m: round(ida.length_m + volta.length_m, 1),
      origem: 'caminhoMaisCurto', inicio, aproximacao });
  }
  if (Array.isArray(ordem) && ordem.length)
    rotas.sort((a, b) => {
      const ia = ordem.indexOf(a.id), ib = ordem.indexOf(b.id);
      return (ia < 0 ? ordem.length : ia) - (ib < 0 ? ordem.length : ib);
    });
  return { rotas, resumo: { fonte: 'caminhoMaisCurto', erro: null,
    rotas: rotas.map((r) => ({ id: r.id, signal_group: r.signal_group,
      arestas: r.edge_ids.length, length_m: r.length_m,
      inicio: r.inicio, aproximacao: r.aproximacao })) } };
}

// --- Viagem origem->destino da IA ---
// O carro deixa de circular em tour fechado: cada viagem e uma rota ABERTA
// (fechada:false) de um no de origem a um no de destino, planejada por
// caminhoMaisCurto sobre o grafo dirigido. Ao chegar, a simulacao pede a
// proxima viagem a partir do destino (ver planejarProximaViagemIa) — o
// destino vira a nova origem, sem teleporte e sem s modular. Sem caminho,
// sem destino alcancavel ou rede invalida: null/fallback declarado, nunca
// atalho inventado. terrain_review nao e aprovado por rotear viagens.
function noDoCruzamento(rede) {
  if (!Array.isArray(rede?.junction) || !Array.isArray(rede?.nodes)) return null;
  let melhor = null;
  for (const n of rede.nodes) {
    const d = distXZ(n.position, rede.junction);
    if (!melhor || d < melhor.d) melhor = { id: n.id, d };
  }
  return melhor && melhor.d <= 6 ? melhor.id : null;
}

export function planejarViagemIa(rede, { de, para, id = null, sequencia = 0 } = {}) {
  const plano = planejarRotaIa(rede, { de, para });
  if (!plano || plano.edge_ids.length === 0 || !(plano.length_m > 0)) return null;
  const edgePorId = new Map(rede.edges.map((e) => [e.id, e]));
  const cruzamento = noDoCruzamento(rede);
  // Grupo do semaforo so existe se a viagem atravessa uma aresta de
  // aproximacao ao cruzamento; e o grupo dessa aresta (main pela Chile,
  // side pelo atalho da Vassouras). Viagem que nao passa pelo cruzamento
  // nao para em semaforo nenhum — signal_group null, sem parada inventada.
  let signal_group = null;
  for (const edgeId of plano.edge_ids) {
    const e = edgePorId.get(edgeId);
    if (cruzamento && e?.to === cruzamento) signal_group = e.signal_group ?? null;
  }
  const speed_m_s = Math.min(...plano.edge_ids.map((edgeId) => edgePorId.get(edgeId)?.speed_m_s ?? Infinity));
  return { id: id ?? `viagem-${de}-${para}-${sequencia}`,
    origem: de, destino: para, sequencia,
    signal_group, speed_m_s: Number.isFinite(speed_m_s) ? speed_m_s : 5,
    node_ids: plano.node_ids, edge_ids: plano.edge_ids, points: plano.points,
    length_m: plano.length_m, fechada: false, origemPlano: 'viagem-od' };
}

// Destino deterministico: entre os nos alcancaveis a pelo menos minLengthM
// (viagem curta demais vira giro no quarteirao), escolhe por hash da seed —
// mesma seed, mesmo destino, em qualquer engine. Destino precisa ter saida
// no grafo, senao a proxima viagem nasceria morta.
export function escolherDestinoIa(rede, { de, seed = 0, minLengthM = 80, excluir = [] } = {}) {
  if (!rede || !Array.isArray(rede.nodes) || !Array.isArray(rede.edges) || !de) return null;
  const temSaida = new Set(rede.edges.map((e) => e.from));
  const excluidos = new Set([de, ...excluir]);
  const candidatos = [];
  for (const n of rede.nodes) {
    if (excluidos.has(n.id) || !temSaida.has(n.id)) continue;
    const caminho = caminhoMaisCurto(rede, de, n.id);
    if (caminho && caminho.length_m >= minLengthM)
      candidatos.push({ para: n.id, length_m: caminho.length_m });
  }
  if (!candidatos.length) return null;
  candidatos.sort((a, b) => (a.para < b.para ? -1 : 1));
  let h = (seed >>> 0) || 1;
  h = (h * 2654435761) >>> 0; h ^= h >> 15; h = (h * 2246822519) >>> 0; h ^= h >> 13;
  return candidatos[h % candidatos.length];
}

// Proxima viagem de um carro que acabou de chegar: origem = destino
// anterior, destino novo pela seed (carro+sequencia). Null = sem destino
// alcancavel; a simulacao para o carro no fim da rota e declara.
export function planejarProximaViagemIa(rede, { carId = 0, origem, sequencia = 1, seedBase = 7, minLengthM = 80 } = {}) {
  const destino = escolherDestinoIa(rede, { de: origem, seed: seedBase + carId * 131 + sequencia * 17, minLengthM });
  if (!destino) return null;
  return planejarViagemIa(rede, { de: origem, para: destino.para, id: `viagem-${carId}-${sequencia}`, sequencia });
}

// Viagens iniciais dos carros IA: origens espalhadas pelos nos da rota
// fixture mais longa (sem dois carros no mesmo no), destinos pela seed.
// Fail-closed igual a gerarRotasIa: rede invalida/sem viagem = lista vazia
// + erro declarado, quem chama cai para os tours e declara o fallback.
export function gerarViagensIa(rede, { quantidade = 8, seedBase = 7, minLengthM = 80 } = {}) {
  const fallback = (erro) => ({ viagens: [],
    resumo: { fonte: 'fallback-tours', viagens: [], erro } });
  if (!rede || rede.schema !== 'boas/road-network-v1')
    return fallback(`schema inesperado: ${rede?.schema ?? 'ausente'}`);
  const validacao = validarRede(rede);
  if (validacao.erros.length) return fallback(`rede invalida: ${validacao.erros.join('; ')}`);
  const fixture = [...(rede.routes ?? [])].sort((a, b) => b.node_ids.length - a.node_ids.length)[0];
  const nosOrigem = fixture ? [...new Set(fixture.node_ids)] : rede.nodes.map((n) => n.id);
  if (!nosOrigem.length) return fallback('rede sem nos de origem');
  const viagens = [];
  for (let i = 0; i < quantidade; i++) {
    const origem = nosOrigem[Math.floor(i * nosOrigem.length / quantidade) % nosOrigem.length];
    const destino = escolherDestinoIa(rede, { de: origem, seed: seedBase + i * 131, minLengthM });
    const viagem = destino && planejarViagemIa(rede, { de: origem, para: destino.para, id: `viagem-${i}-0`, sequencia: 0 });
    if (!viagem) return fallback(`sem viagem alcancavel para o carro ${i} a partir de ${origem}`);
    viagens.push(viagem);
  }
  return { viagens, resumo: { fonte: 'viagem-od', erro: null,
    viagens: viagens.map((v) => ({ id: v.id, origem: v.origem, destino: v.destino,
      signal_group: v.signal_group, arestas: v.edge_ids.length, length_m: v.length_m })) } };
}
