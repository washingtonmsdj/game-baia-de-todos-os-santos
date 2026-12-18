// Ruas como dados — contrato engine-neutro boas/road-network-v1.
// Núcleo puro (sem Three.js/Rapier): deriva nós/arestas dirigidas/faixas das
// rotas do urban_slice, valida a rede, acha caminho no grafo e projeta o
// spawn veicular sobre a faixa mais próxima. Three.js consome hoje; outra
// engine consome o mesmo JSON depois, sem remodelar Salvador.
// Coordenadas: position = [x, y, z] com y para cima (espaço do slice,
// "X,Z,-Y"); heading = atan2(dx, dz), frente = (sin, cos) em XZ — mesma
// convenção do veículo dirigível e do yaw do runtime.
import { mensagemDeErro } from './erroCore.mjs';
import { parseJsonEstrito } from './runtime/jsonEstrito.mjs';
const distXZ = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const round = (n, casas = 3) => +n.toFixed(casas);
// Tetos de sanidade do dado (real vigente: coordenada ≤139 m, aresta
// ≤56 m, speed 5 m/s, width 3,2 m — folga de ordens de magnitude, os
// mesmos da rede autoral). Sem eles, 1e308 passava no validarRede:
// speed virava velocidade-alvo absurda, length_m envenenava a viagem
// e coordenada absurda fazia a Route do UrbanSimulation lançar
// rota-invalida:points no boot, em vez de cair no fallback declarado.
const COORD_MAX_M = 50000;
const COMPRIMENTO_MAX_ARESTA_M = 20000;
const SPEED_MAX_M_S = 40;
const WIDTH_MAX_M = 100;
const porId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
// Posição por índice, não p.every: every pula buraco esparso e
// [x,,z] aprovava no validarRede/spawn do dado — rede loaded:true,
// rota IA com y undefined e Route lançando no boot em vez de cair
// no fallback declarado (mesma régua do npcGrafo/rede autoral).
const posicaoValida = (p) => Array.isArray(p) && p.length === 3 &&
  [0, 1, 2].every((i) => typeof p[i] === 'number' && Number.isFinite(p[i])
    && Math.abs(p[i]) <= COORD_MAX_M);

export function derivarRede(slice, opcoes = {}) {
  const { larguraFaixaM = 3.2, faixasPorSentido = 1 } = opcoes ?? {};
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
    // Nó compartilhado entre rotas (ou repetido no fecho do loop) tem
    // que ser o mesmo ponto: divergência de 100 m derivava em
    // silêncio mantendo a primeira posição, validarRede aprovava e a
    // geometria da segunda rota contradizia os nós/arestas derivados
    // (carro IA roteado por um cruzamento que a fixture declara em
    // outro lugar). Mesmo princípio da aresta compartilhada abaixo:
    // divergência é erro de dado nomeado, não resolução silenciosa.
    // Tolerância de 1 cm p/ ruído de arredondamento da fonte.
    const registrarNo = (id, point) => {
      const existente = nodes.get(id);
      if (!existente) {
        nodes.set(id, { id, position: point.map((n) => round(n, 6)) });
        return;
      }
      const divergencia = Math.hypot(
        existente.position[0] - point[0],
        existente.position[1] - point[1],
        existente.position[2] - point[2]);
      if (!(divergencia <= 0.01))
        throw new Error(`nó ${id} compartilhado com posições divergentes (${existente.position} × ${point})`);
    };
    for (let i = 0; i < route.edge_ids.length; i++) {
      const from = route.node_ids[i], to = route.node_ids[i + 1], id = route.edge_ids[i];
      registrarNo(from, route.points[i]);
      registrarNo(to, route.points[i + 1]);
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
  const erros = [], avisos = [];
  // Cabecalho do contrato, como nos validadores irmaos
  // (validarGrafoNPC/validarRedeCalcada conferem schema +
  // coordinate_space): sem isto, documento com coordinate_space
  // errado/ausente aprovava aqui, o resumo declarava loaded:true e
  // rotas/viagens IA nasciam interpretando as coordenadas como
  // X,Z,-Y — geometria espelhada sem nomear o dado. Schema idem:
  // resumir/gerar conferiam por fora, o gate SSOT nao.
  if (rede?.schema !== 'boas/road-network-v1')
    erros.push(`schema boas/road-network-v1 ausente: ${rede?.schema ?? 'ausente'}`);
  if (rede?.coordinate_space !== 'X,Z,-Y')
    erros.push('coordinate_space deve ser X,Z,-Y');
  // Dado do JSON não é confiável: >0 sozinho aceitava Infinity (1e999)
  // e string/boolean coagidos — speed_m_s infinito na fixture virava
  // velocidade-alvo infinita do carro IA, length_m infinito envenenava
  // Dijkstra/stats, e nodes/position não-lista lançava TypeError em vez
  // de reprovar nomeado (o runtime espera {erros} p/ cair no fallback).
  const positivoFinito = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  // Grupo veicular e vocabulario fechado (fases main/side do slice;
  // null = aresta/rota sem sinal). Typo ('mainn'), 'ped' ou 123
  // passavam aqui e viravam signal_group da viagem/rota: no
  // UrbanSimulation o find do sinal nao achava o grupo, route.stop
  // ficava null e o carro atravessava o cruzamento sem parar no
  // vermelho — ou, com 'ped', parava e arrancava no verde pedonal.
  const grupoValido = (g) => g == null || g === 'main' || g === 'side';
  const lista = (v, nome) => {
    if (Array.isArray(v)) return v;
    erros.push(`${nome} nao e lista`);
    return [];
  };
  const nodes = lista(rede?.nodes, 'nodes'), edges = lista(rede?.edges, 'edges');
  const lanes = lista(rede?.lanes, 'lanes');
  const routes = rede?.routes == null ? [] : lista(rede.routes, 'routes');
  // Lista vazia passava por vacuidade: rede com nodes/edges/lanes
  // todos [] nao tinha orfao, aresta sem faixa nem desconexao p/
  // reprovar e o resumo declarava loaded:true de uma rede que nao
  // roteia nada (minimapa recebia a rede vazia como carregada).
  // Vazio e dado quebrado nomeado, nao rede valida de tamanho zero.
  if (Array.isArray(rede?.nodes) && !nodes.length) erros.push('rede sem nós');
  if (Array.isArray(rede?.edges) && !edges.length) erros.push('rede sem arestas');
  if (Array.isArray(rede?.lanes) && !lanes.length) erros.push('rede sem faixas');
  const ids = new Set();
  for (const n of nodes) {
    if (n?.id == null) { erros.push('nó sem id'); continue; }
    if (ids.has(n.id)) erros.push(`nó duplicado ${n.id}`);
    ids.add(n.id);
  }
  const posicoes = new Map();
  for (const n of nodes)
    if (n?.id != null && !posicoes.has(n.id) && posicaoValida(n.position))
      posicoes.set(n.id, n.position);
  const out = new Map(), inc = new Map(), edgePorId = new Map();
  for (const e of edges) {
    if (e?.id == null) { erros.push('aresta sem id'); continue; }
    if (edgePorId.has(e.id)) erros.push(`aresta duplicada ${e.id}`);
    edgePorId.set(e.id, e);
    if (!ids.has(e.from) || !ids.has(e.to)) erros.push(`aresta ${e.id} nó inexistente`);
    if (e.from === e.to) erros.push(`aresta ${e.id} laço no mesmo nó`);
    if (!positivoFinito(e.length_m) || e.length_m > COMPRIMENTO_MAX_ARESTA_M)
      erros.push(`aresta ${e.id} comprimento inválido`);
    // Comprimento declarado nao e confiado: length_m mentiroso (0,01 m
    // em aresta de 15 m, ou 10 km idem) passava no gate e o Dijkstra
    // planejava viagem de 40 km declarados / nenhuma viagem >= 80 m
    // sobre geometria real de centenas de metros — fallback ou metrica
    // mentindo sem nomear o dado. length_m nasce distXZ dos nos em
    // derivarRede; tem de bater com ela (folga generosa p/
    // arredondamento, nao p/ outra aresta).
    else if (posicoes.has(e.from) && posicoes.has(e.to)) {
      const geometrica = distXZ(posicoes.get(e.from), posicoes.get(e.to));
      if (Math.abs(e.length_m - geometrica) > Math.max(1, geometrica * 0.2))
        erros.push(`aresta ${e.id} length_m ${e.length_m} != distancia entre nos ${round(geometrica, 2)}`);
    }
    if (!positivoFinito(e.speed_m_s) || e.speed_m_s > SPEED_MAX_M_S)
      erros.push(`aresta ${e.id} velocidade inválida`);
    if (!grupoValido(e.signal_group))
      erros.push(`aresta ${e.id} signal_group inválido: ${e.signal_group}`);
    // direction nao era validado: 'both' (mao dupla declarada), typo,
    // null ou 123 aprovavam loaded:true, mas caminhoMaisCurto/viagens
    // so roteiam from->to — o carro dava a volta no loop em vez do
    // sentido reverso declarado, sem nomear o dado. O contrato
    // vigente e so 'oneway' (derivarRede so produz isso; mao dupla
    // entra quando produtor e consumidor mudarem juntos).
    if (e.direction !== 'oneway')
      erros.push(`aresta ${e.id} direction inválido: ${e.direction}`);
    out.set(e.from, (out.get(e.from) ?? 0) + 1);
    inc.set(e.to, (inc.get(e.to) ?? 0) + 1);
  }
  for (const n of nodes) {
    if (n?.id == null) continue;
    if (!out.has(n.id) && !inc.has(n.id)) erros.push(`nó órfão ${n.id}`);
    else if (!out.has(n.id)) avisos.push(`nó sem saída ${n.id}`);
    else if (!inc.has(n.id)) avisos.push(`nó sem entrada ${n.id}`);
    if (!posicaoValida(n.position))
      erros.push(`nó ${n.id} posição inválida`);
  }
  const laneEdges = new Set(), laneIds = new Set();
  for (const l of lanes) {
    if (l?.id == null) { erros.push('faixa sem id'); continue; }
    if (laneIds.has(l.id)) erros.push(`faixa duplicada ${l.id}`);
    laneIds.add(l.id);
    laneEdges.add(l.edge_id);
  }
  for (const e of edges) if (e?.id != null && !laneEdges.has(e.id)) erros.push(`aresta ${e.id} sem faixa`);
  for (const l of lanes) {
    if (l?.id == null) continue;
    if (!edgePorId.has(l.edge_id)) erros.push(`faixa ${l.id} aresta inexistente`);
    // Faixa divergindo da aresta ('both' na faixa, 'oneway' na aresta)
    // aprovava: quem le a faixa ve mao dupla que o grafo nao roteia.
    if (l.direction !== 'oneway')
      erros.push(`faixa ${l.id} direction inválido: ${l.direction}`);
    if (!positivoFinito(l.width_m) || l.width_m > WIDTH_MAX_M)
      erros.push(`faixa ${l.id} largura inválida`);
    else if (!(l.width_m >= 2.5 && l.width_m <= 4)) avisos.push(`faixa ${l.id} largura ${l.width_m}`);
  }
  // Rotas-fixture têm que ser caminhos contínuos no grafo derivado.
  const routeIds = new Set();
  for (const r of routes) {
    if (r?.id == null) { erros.push('rota sem id'); continue; }
    if (routeIds.has(r.id)) erros.push(`rota duplicada ${r.id}`);
    routeIds.add(r.id);
    if (!positivoFinito(r.speed_m_s) || r.speed_m_s > SPEED_MAX_M_S)
      erros.push(`rota ${r.id} velocidade inválida`);
    if (!grupoValido(r.signal_group))
      erros.push(`rota ${r.id} signal_group inválido: ${r.signal_group}`);
    if (!Array.isArray(r.edge_ids) || !Array.isArray(r.node_ids) ||
        r.node_ids.length !== r.edge_ids.length + 1) {
      erros.push(`rota ${r.id} node_ids/edge_ids nao fecham`);
      continue;
    }
    for (let i = 0; i < r.edge_ids.length; i++) {
      const e = edgePorId.get(r.edge_ids[i]);
      if (!e) { erros.push(`rota ${r.id} aresta ${r.edge_ids[i]} fora da rede`); continue; }
      if (e.from !== r.node_ids[i] || e.to !== r.node_ids[i + 1])
        erros.push(`rota ${r.id} descontinuidade em ${r.edge_ids[i]}`);
    }
  }
  // Conectividade fraca: rede viária do slice é um componente só.
  const adj = new Map();
  for (const e of edges) {
    if (!ids.has(e?.from) || !ids.has(e?.to)) continue;
    (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)).push(e.to);
    (adj.get(e.to) ?? adj.set(e.to, []).get(e.to)).push(e.from);
  }
  const seen = new Set(), q = ids.size ? [[...ids][0]] : [];
  while (q.length) { const n = q.pop(); if (seen.has(n)) continue; seen.add(n); q.push(...(adj.get(n) ?? [])); }
  if (seen.size !== ids.size) erros.push(`grafo desconectado ${seen.size}/${ids.size}`);
  return { erros, avisos, stats: { nodes: nodes.length, edges: edges.length,
    lanes: lanes.length, routes: routes.length,
    total_length_m: round(edges.reduce((s, e) => s
      + (positivoFinito(e?.length_m) && e.length_m <= COMPRIMENTO_MAX_ARESTA_M
        ? e.length_m : 0), 0), 1) } };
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
export function spawnVeicular(rede, opcoes = {}) {
  const { maxDistanciaM = 15 } = opcoes ?? {};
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
export function montarDocumento(slice, opcoes = {}) {
  const { sourceFile = null, sourceSha256 = null } = opcoes ?? {};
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
  // Fotografia protegida, uma leitura por campo/índice: getter
  // hostil em spawns/vehicle/position lançava o erro cru no boot do
  // veículo e getter mutante validava uma posição e publicava
  // outra. Campo ilegível vale ausente e reprova no null abaixo —
  // quem chama cai no fallback declarado, nunca em posição inventada.
  const ler = (obj, campo) => { try { return obj?.[campo]; } catch { return undefined; } };
  const v = ler(ler(doc, 'spawns'), 'vehicle');
  if (!v || typeof v !== 'object') return null;
  const posCrua = ler(v, 'position');
  let position = null;
  try {
    if (Array.isArray(posCrua) && ler(posCrua, 'length') === 3)
      position = [ler(posCrua, 0), ler(posCrua, 1), ler(posCrua, 2)];
  } catch { position = null; }
  const heading = ler(v, 'heading');
  const edgeId = ler(v, 'edge_id');
  const laneId = ler(v, 'lane_id');
  const distancia = ler(v, 'distance_from_player_spawn_m');
  // Finito nao basta: posicao 1e308 (ou 60 km) passava aqui com a rede
  // loaded e o criarVeiculo do veiculo dirigivel lancava no teto de
  // coordenada dele — boot do veiculo quebrava em vez de cair na
  // projecao declarada da rota chile. Mesmo teto SSOT dos nos da rede;
  // o Y ainda respeita o teto de altura do criarVeiculo (5 km,
  // VEICULO_LIMITES.alturaMaxM), senão spawn sem chão amostrado
  // lançava do mesmo jeito. Heading nasce atan2 em spawnVeicular
  // ([-pi,pi]): 1e308 virava direcao de ruido de sin/cos. Distancia
  // negativa e id nao-string idem: snapshot mentindo sobre o spawn
  // que o runtime usa.
  // Id sem teto ecoava inteiro no snapshot do veículo (spawnEdge/
  // spawnLane a cada serialização): mesmo teto de 160 dos ecos
  // irmãos, acima dele o spawn inteiro reprova p/ fallback — nunca
  // truncado fingindo a aresta/faixa do prefixo. Distância idem:
  // os dois spawns vivem no cubo de COORD_MAX_M, então acima da
  // diagonal XZ máxima é medição impossível fingindo proveniência.
  const idOk = (id) => id == null
    || (typeof id === 'string' && id.length > 0 && id.length <= 160);
  if (!posicaoValida(position) || Math.abs(position[1]) > 5000 ||
      !Number.isFinite(heading) || Math.abs(heading) > Math.PI ||
      !idOk(edgeId) || !idOk(laneId) ||
      (distancia != null &&
        !(Number.isFinite(distancia) && distancia >= 0
          && distancia <= 2 * COORD_MAX_M * Math.SQRT2))) return null;
  return { position, heading,
    edge_id: edgeId ?? null, lane_id: laneId ?? null,
    distance_from_player_spawn_m: distancia ?? null };
}

export function resumirRedeRuntime(doc) {
  if (!doc || doc.schema !== 'boas/road-network-v1')
    return { loaded: false, erro: `schema inesperado: ${doc?.schema ?? 'ausente'}` };
  const validacao = validarRede(doc);
  const edgePorId = new Map((Array.isArray(doc.edges) ? doc.edges : [])
    .filter((e) => e?.id != null).map((e) => [e.id, e]));
  // Rotas IA conferidas no grafo: comprimento somado das arestas dirigidas,
  // não do loop manual do slice.
  const rotas = (Array.isArray(doc.routes) ? doc.routes : []).map((r) => ({ id: r?.id ?? null,
    arestas: Array.isArray(r?.edge_ids) ? r.edge_ids.length : 0,
    length_m: round((Array.isArray(r?.edge_ids) ? r.edge_ids : [])
      .reduce((s, id) => s + (Number.isFinite(edgePorId.get(id)?.length_m) ? edgePorId.get(id).length_m : 0), 0), 1) }));
  return { loaded: validacao.erros.length === 0, schema: doc.schema,
    status: doc.status ?? null, source_slice: doc.source_slice ?? null,
    stats: validacao.stats, erros: validacao.erros, avisos: validacao.avisos,
    rotas, vehicleSpawn: spawnVeiculoDoDado(doc),
    source_sha256: doc.provenance?.source_sha256 ?? null };
}

export async function carregarRoadNetwork(fetchFn, url = '/data/road-network.json') {
  try {
    const resposta = await fetchFn(url);
    // ok so vale booleano true: 'false'/1/[] (truthy) carregavam a
    // rede de uma resposta HTTP de erro com JSON valido.
    if (resposta?.ok !== true) throw new Error(`HTTP ${resposta?.status ?? 'sem resposta'} em ${url}`);
    // Parser estrito SSOT: resposta.json() cru fazia a última chave
    // vencer ("status":"terrain_review","status":"approved" lavava a
    // candidata e a rede entrava loaded:true como aprovada).
    const doc = parseJsonEstrito(await resposta.text());
    return { rede: doc, resumo: resumirRedeRuntime(doc) };
  } catch (erro) {
    return { rede: null, resumo: { loaded: false, erro: mensagemDeErro(erro) } };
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
export function planejarRotaIa(rede, opcoes = {}) {
  const { de, para, via = [] } = opcoes ?? {};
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

export function gerarRotasIa(rede, opcoes = {}) {
  const { ordem = null } = opcoes ?? {};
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

export function planejarViagemIa(rede, opcoes = {}) {
  const { de, para, id = null, sequencia = 0 } = opcoes ?? {};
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
export function escolherDestinoIa(rede, opcoes = {}) {
  const { de, seed = 0, minLengthM = 80, excluir = [] } = opcoes ?? {};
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
export function planejarProximaViagemIa(rede, opcoes = {}) {
  const { carId = 0, origem, sequencia = 1, seedBase = 7, minLengthM = 80 } = opcoes ?? {};
  const destino = escolherDestinoIa(rede, { de: origem, seed: seedBase + carId * 131 + sequencia * 17, minLengthM });
  if (!destino) return null;
  return planejarViagemIa(rede, { de: origem, para: destino.para, id: `viagem-${carId}-${sequencia}`, sequencia });
}

// Viagens iniciais dos carros IA: origens espalhadas pelos nos da rota
// fixture mais longa (sem dois carros no mesmo no), destinos pela seed.
// Fail-closed igual a gerarRotasIa: rede invalida/sem viagem = lista vazia
// + erro declarado, quem chama cai para os tours e declara o fallback.
export function gerarViagensIa(rede, opcoes = {}) {
  const { quantidade = 8, seedBase = 7, minLengthM = 80 } = opcoes ?? {};
  const fallback = (erro) => ({ viagens: [],
    resumo: { fonte: 'fallback-tours', viagens: [], erro } });
  if (!rede || rede.schema !== 'boas/road-network-v1')
    return fallback(`schema inesperado: ${rede?.schema ?? 'ausente'}`);
  const validacao = validarRede(rede);
  if (validacao.erros.length) return fallback(`rede invalida: ${validacao.erros.join('; ')}`);
  // Quantidade NaN/negativa devolvia fonte 'viagem-od' com 0 viagens
  // (sucesso vazio); fracionária gerava ceil sem declarar.
  if (!Number.isInteger(quantidade) || quantidade < 1 ||
      !Number.isFinite(minLengthM) || minLengthM < 0)
    return fallback(`parametros-viagens-invalidos:${quantidade}/${minLengthM}`);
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
