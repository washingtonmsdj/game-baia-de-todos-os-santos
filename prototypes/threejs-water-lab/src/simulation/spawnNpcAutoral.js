// Bay of All Saints — spawn NPC autoral perto do jogador, engine-neutro.
// Problema (recibo NPC grafo real): pares por diâmetro fazem o NPC andar
// a centenas de metros do spawn do jogador; presença perto do jogador pede
// spawn AUTORAL (dado), não nó inventado nem snap fictício.
// Contrato do dado (primeira fonte presente vence):
//   config.spawns.npc | config.npc_spawns | grafo.spawns
//   entrada: {id?, node_id|origem, destino?, rate_per_min?, delay_s?}
// Sem entrada válida: pares=[] e motivo declarado — quem chama cai para
// diâmetro/slice sabendo que é fallback longe do jogador, sem fingir autoral.
// Coordenadas runtime [x, y(up), z], metros. Sem Three/Rapier/Blender.
import { regraControleTravessia, accessBloqueiaRotaNPC,
  posicaoValida, CUSTO_ARESTA_MAX_M, KINDS_ARESTA_NPC,
  ACCESS_ARESTA_NPC } from './npcGrafo.js';

// Tetos de sanidade dos campos numericos do spawn declarado (real
// vigente: delay 0-9 s, rate 2/min). Sem teto, delay_s=1e308 passava
// como finito e o wait do UrbanSimulation nunca vencia: spawn aceito
// no resumo, NPC que nunca nasce. Fora do dominio = null, como
// negativo/nao-finito (padrao derivado entra no lugar).
export const DELAY_SPAWN_MAX_S = 600;
export const RATE_SPAWN_MAX_POR_MIN = 600;

// Posicao pela regua SSOT do grafo (posicaoValida: por indice, sem
// buraco esparso, teto de coordenada 50 km): o finite3 local so
// exigia finitude e destino a 1e308 m com cost_m declarado era
// aceito como spawn valido, embora o gate do GrafoNPC reprove a
// posicao — NPC nascendo fora do mundo. Idem spawn do jogador.
const distXZ = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function spawnJogador(config) {
  if (!posicaoValida(config?.spawn))
    throw new Error('config.spawn deve ser [x,y,z] finito dentro do teto de coordenada (pés do jogador, metros)');
  return config.spawn;
}

function adjacencia(grafo) {
  // Grafo malformado (nodes/edges nao-lista, entrada nula) lancava
  // TypeError em vez de rejeitar com motivo como o resto do resolver.
  const listaNodes = Array.isArray(grafo?.nodes) ? grafo.nodes : [];
  // Identidade pela regua SSOT do validarGrafoNPC: id texto nao-vazio
  // e unico. Id numerico casava com node_id numerico e no duplicado
  // fazia a ultima copia vencer no Map (origem longe virava a copia
  // perto) — spawn aceito sobre grafo que o GrafoNPC reprova inteiro.
  // Duplicado e ambiguo: nenhuma copia roteia.
  const nodes = new Map(), duplicados = new Set();
  for (const n of listaNodes) {
    if (typeof n?.id !== 'string' || !n.id || duplicados.has(n.id)) continue;
    if (nodes.has(n.id)) { nodes.delete(n.id); duplicados.add(n.id); continue; }
    nodes.set(n.id, n);
  }
  const adj = new Map([...nodes.keys()].map(id => [id, []]));
  for (const e of Array.isArray(grafo?.edges) ? grafo.edges : []) {
    if (!e || accessBloqueiaRotaNPC(e.access) || !nodes.has(e.from) || !nodes.has(e.to)) continue;
    // Mesma regua de aresta roteavel do validarGrafoNPC: kind/access
    // fora do vocabulario ('road', access 'no') e bidirectional
    // coagido ('false' roteava a mao unica nos dois sentidos)
    // reprovam o grafo la; aqui a aresta simplesmente nao roteia,
    // sem derrubar o spawn valido do mesmo documento.
    if (!KINDS_ARESTA_NPC.includes(e.kind) || e.from === e.to) continue;
    if (e.access != null && !ACCESS_ARESTA_NPC.includes(e.access)) continue;
    if (e.bidirectional != null && typeof e.bidirectional !== 'boolean') continue;
    // Mesma regra do GrafoNPC (SSOT): travessia do_not_cross não
    // roteia — sem isto o destino escolhido aqui podia ser
    // inalcançável no NPCGrafo e o spawn quebrava sem rota.
    if (regraControleTravessia(e).rule === 'do_not_cross') continue;
    // Nó sem posição válida não roteia (nem como intermediário): sem
    // isto, aresta sem cost_m p/ nó sem position lançava TypeError no
    // dist3 e derrubava até o spawn válido do mesmo documento, em vez
    // de rejeitar só a entrada quebrada com motivo.
    if (!posicaoValida(nodes.get(e.from).position) || !posicaoValida(nodes.get(e.to).position)) continue;
    // Custo declarado so vale na regua do validarGrafoNPC (teto
    // SSOT + banda contra a geometria): cost_m 1e308 era aceito e o
    // cost_m do par/resumo saia Infinity (null no JSON); 30 numa
    // aresta de 100 m media a rota pelo custo falso. Fora da regua
    // vale o geometrico, como negativo/nao-finito ja valia.
    const geometrica = dist3(nodes.get(e.from).position, nodes.get(e.to).position);
    const custo = Number.isFinite(e.cost_m) && e.cost_m >= 0
      && e.cost_m <= CUSTO_ARESTA_MAX_M
      && e.cost_m >= geometrica - Math.max(1, geometrica * 0.2)
      && e.cost_m <= 2 * geometrica + 11
      ? e.cost_m
      : geometrica;
    adj.get(e.from).push({ to: e.to, custo });
    if (e.bidirectional !== false) adj.get(e.to).push({ to: e.from, custo });
  }
  return { nodes, adj };
}

function distancias(adj, origem) {
  const dist = new Map([[origem, 0]]), abertos = new Set([origem]);
  while (abertos.size) {
    let atual = null, melhor = Infinity;
    for (const id of abertos) if (dist.get(id) < melhor) { melhor = dist.get(id); atual = id; }
    abertos.delete(atual);
    for (const { to, custo } of adj.get(atual) ?? []) {
      const nd = melhor + custo;
      if (nd < (dist.get(to) ?? Infinity)) { dist.set(to, nd); abertos.add(to); }
    }
  }
  return dist;
}

export function entradasAutorais(opcoes = {}) {
  const { grafo, config } = opcoes ?? {};
  const fontes = [
    ['config.spawns.npc', config?.spawns?.npc],
    ['config.npc_spawns', config?.npc_spawns],
    ['grafo.spawns', grafo?.spawns],
  ];
  for (const [fonte, lista] of fontes)
    if (Array.isArray(lista) && lista.length) return { fonte, lista };
  return { fonte: null, lista: [] };
}

// Resolve spawns autorais validados contra o grafo e o spawn do jogador.
// Rejeita com motivo: nó inexistente, longe demais do jogador (>raioMaxM),
// em cima do jogador (<distanciaMinJogadorM, pop-in), sem rota >= rotaMinM.
export function resolverSpawnsAutorais(opcoes = {}) {
  const { grafo, config, quantidade = 6, raioMaxM = 120,
    distanciaMinJogadorM = 6, rotaMinM = 25,
    rotaMaxPreferidaM = 200 } = opcoes ?? {};
  const jogador = spawnJogador(config);
  // Gates de distancia/rota com parametro NaN/Infinity furavam em
  // silencio: raio NaN/Infinity aceitava spawn a 500 m, distanciaMin
  // NaN aceitava pop-in em cima do jogador e rotaMin NaN aceitava
  // rota de 10 m. Fail-closed nomeado, como a quantidade.
  const parametroInvalido = [
    ['quantidade', quantidade, Number.isInteger(quantidade) && quantidade >= 1],
    ['raioMaxM', raioMaxM, Number.isFinite(raioMaxM) && raioMaxM >= 0],
    ['distanciaMinJogadorM', distanciaMinJogadorM,
      Number.isFinite(distanciaMinJogadorM) && distanciaMinJogadorM >= 0],
    ['rotaMinM', rotaMinM, Number.isFinite(rotaMinM) && rotaMinM >= 0],
    ['rotaMaxPreferidaM', rotaMaxPreferidaM,
      Number.isFinite(rotaMaxPreferidaM) && rotaMaxPreferidaM >= 0],
  ].find(([, , valido]) => !valido);
  if (parametroInvalido)
    return { pares: [], aceitos: [], rejeitados: [],
      resumo: { fonte: 'sem-autoral',
        motivo: parametroInvalido[0] === 'quantidade'
          ? `quantidade de spawn NPC inválida: ${quantidade}`
          : `parâmetro de spawn NPC inválido: ${parametroInvalido[0]}=${parametroInvalido[1]}`,
        player_spawn: jogador.slice(), raio_max_m: raioMaxM,
        aceitos: 0, rejeitados: 0, spawns: [] } };
  const { nodes, adj } = adjacencia(grafo);
  const { fonte, lista } = entradasAutorais({ grafo, config });
  const aceitos = [], rejeitados = [];
  for (const entrada of lista) {
    const origem = entrada?.node_id ?? entrada?.origem;
    const rejeita = motivo => rejeitados.push({ entrada, motivo });
    if (!origem || !nodes.has(origem)) { rejeita(`nó de spawn inexistente no grafo: ${origem}`); continue; }
    if (!posicaoValida(nodes.get(origem).position)) { rejeita(`posição inválida: ${origem}`); continue; }
    const distJogador = distXZ(nodes.get(origem).position, jogador);
    if (distJogador > raioMaxM) { rejeita(`longe do jogador: ${distJogador.toFixed(1)} m > ${raioMaxM} m`); continue; }
    if (distJogador < distanciaMinJogadorM) { rejeita(`em cima do jogador: ${distJogador.toFixed(1)} m < ${distanciaMinJogadorM} m`); continue; }
    const dist = distancias(adj, origem);
    let destino = entrada?.destino ?? null, cost = null;
    if (destino) {
      if (!nodes.has(destino)) { rejeita(`destino autoral inexistente: ${destino}`); continue; }
      // Destino com posicao invalida mas cost_m finito declarado
      // aceitava spawn p/ no NaN (origem ja era conferida, destino nao).
      if (!posicaoValida(nodes.get(destino).position)) { rejeita(`posição inválida: ${destino}`); continue; }
      cost = dist.get(destino) ?? null;
      if (!Number.isFinite(cost)) { rejeita(`sem rota ${origem} -> ${destino} (componentes distintos)`); continue; }
    } else {
      // Destino derivado, não inventado: nó real alcançável, rota longa o
      // bastante para andar, curta o bastante para continuar perto.
      let melhor = null;
      for (const [id, c] of dist) {
        if (id === origem || !Number.isFinite(c) || c < rotaMinM) continue;
        if (!posicaoValida(nodes.get(id)?.position)) continue;
        const score = c <= rotaMaxPreferidaM ? c : rotaMaxPreferidaM - (c - rotaMaxPreferidaM);
        if (!melhor || score > melhor.score) melhor = { id, cost: c, score };
      }
      if (!melhor) { rejeita(`sem destino alcançável com rota >= ${rotaMinM} m`); continue; }
      destino = melhor.id; cost = melhor.cost;
    }
    if (cost < rotaMinM) { rejeita(`rota curta demais: ${cost.toFixed(1)} m < ${rotaMinM} m`); continue; }
    if (aceitos.some(a => a.origem === origem && a.destino === destino)) { rejeita('spawn duplicado'); continue; }
    // Identidade do spawn e texto nao-vazio unico (mesmo contrato dos
    // ids do grafo): id duplicado entre origens distintas, id
    // objeto/numero/vazio e colisao com o id gerado (declarado
    // 'npc-spawn-2' + entrada sem id) entravam crus e o spawn_id
    // dos pares/resumo nao identificava spawn nenhum.
    const idDeclarado = entrada?.id ?? null;
    if (idDeclarado !== null && (typeof idDeclarado !== 'string' || !idDeclarado)) {
      rejeita('id de spawn inválido'); continue;
    }
    if (idDeclarado !== null && aceitos.some(a => a.id === idDeclarado)) {
      rejeita(`id de spawn duplicado: ${idDeclarado}`); continue;
    }
    let id = idDeclarado;
    if (id === null) {
      let k = aceitos.length + 1;
      while (aceitos.some(a => a.id === `npc-spawn-${k}`)) k++;
      id = `npc-spawn-${k}`;
    }
    aceitos.push({
      id,
      origem, destino,
      cost_m: Math.round(cost * 10) / 10,
      dist_jogador_m: Math.round(distJogador * 10) / 10,
      // Negativo do dado viajava: delay -999 virava wait negativo no
      // UrbanSimulation (spawn imediato sem declarar) e rate -5 era
      // resumo mentindo. Fora do dominio = null, como nao-finito.
      rate_per_min: Number.isFinite(entrada?.rate_per_min) && entrada.rate_per_min >= 0
        && entrada.rate_per_min <= RATE_SPAWN_MAX_POR_MIN
        ? entrada.rate_per_min : null,
      delay_s: Number.isFinite(entrada?.delay_s) && entrada.delay_s >= 0
        && entrada.delay_s <= DELAY_SPAWN_MAX_S
        ? entrada.delay_s : null,
    });
  }
  // Expande para a quantidade pedida ciclando os autorais SEM inverter:
  // o destino autoral pode estar longe do jogador (rota longa), inverter
  // nasceria NPC longe — o oposto do spawn perto. Ciclo seguinte repete a
  // origem perto com delay maior; a volta e andando (urban.js). Lane e
  // relativa ao heading (npcGrafo._comLane): sinal igual para todos =
  // keep-right, sentidos opostos passam em lados fisicos opostos.
  // Alternar +-0,48 punha quem volta no mesmo lado fisico de quem vai
  // (frente a frente na volta; mesmo bug da sw-20, 2026-12-14).
  const pares = [];
  for (let i = 0; aceitos.length && pares.length < quantidade; i++) {
    const a = aceitos[i % aceitos.length];
    const ciclo = Math.floor(i / aceitos.length);
    pares.push({
      origem: a.origem,
      destino: a.destino,
      cost_m: a.cost_m, spawn_id: a.id,
      dist_jogador_m: a.dist_jogador_m,
      delay_s: (a.delay_s ?? (i % aceitos.length) * 2) + ciclo * 12,
      lane: 0.48,
    });
  }
  const motivo = aceitos.length ? null
    : !lista.length ? 'sem spawn NPC autoral no dado (config.spawns.npc/grafo.spawns vazios)'
    : `nenhum spawn autoral válido perto do jogador (${rejeitados.length} rejeitado(s))`;
  return {
    pares, aceitos, rejeitados,
    resumo: {
      fonte: aceitos.length ? `autoral:${fonte}` : 'sem-autoral',
      motivo, player_spawn: jogador.slice(), raio_max_m: raioMaxM,
      aceitos: aceitos.length, rejeitados: rejeitados.length,
      spawns: aceitos.map(a => ({ id: a.id, origem: a.origem, destino: a.destino, cost_m: a.cost_m, dist_jogador_m: a.dist_jogador_m })),
    },
  };
}
