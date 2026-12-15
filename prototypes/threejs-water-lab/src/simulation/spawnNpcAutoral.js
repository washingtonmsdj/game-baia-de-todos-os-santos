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
const finite3 = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
const distXZ = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function spawnJogador(config) {
  if (!finite3(config?.spawn))
    throw new Error('config.spawn deve ser [x,y,z] finito (pés do jogador, metros)');
  return config.spawn;
}

function adjacencia(grafo) {
  const nodes = new Map((grafo?.nodes ?? []).map(n => [n.id, n]));
  const adj = new Map([...nodes.keys()].map(id => [id, []]));
  for (const e of grafo?.edges ?? []) {
    if (e.access === 'blocked' || !nodes.has(e.from) || !nodes.has(e.to)) continue;
    const custo = e.cost_m ?? dist3(nodes.get(e.from).position, nodes.get(e.to).position);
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

export function entradasAutorais({ grafo, config } = {}) {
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
export function resolverSpawnsAutorais({
  grafo, config, quantidade = 6,
  raioMaxM = 120, distanciaMinJogadorM = 6, rotaMinM = 25, rotaMaxPreferidaM = 200,
} = {}) {
  const jogador = spawnJogador(config);
  const { nodes, adj } = adjacencia(grafo);
  const { fonte, lista } = entradasAutorais({ grafo, config });
  const aceitos = [], rejeitados = [];
  for (const entrada of lista) {
    const origem = entrada?.node_id ?? entrada?.origem;
    const rejeita = motivo => rejeitados.push({ entrada, motivo });
    if (!origem || !nodes.has(origem)) { rejeita(`nó de spawn inexistente no grafo: ${origem}`); continue; }
    if (!finite3(nodes.get(origem).position)) { rejeita(`posição inválida: ${origem}`); continue; }
    const distJogador = distXZ(nodes.get(origem).position, jogador);
    if (distJogador > raioMaxM) { rejeita(`longe do jogador: ${distJogador.toFixed(1)} m > ${raioMaxM} m`); continue; }
    if (distJogador < distanciaMinJogadorM) { rejeita(`em cima do jogador: ${distJogador.toFixed(1)} m < ${distanciaMinJogadorM} m`); continue; }
    const dist = distancias(adj, origem);
    let destino = entrada?.destino ?? null, cost = null;
    if (destino) {
      if (!nodes.has(destino)) { rejeita(`destino autoral inexistente: ${destino}`); continue; }
      cost = dist.get(destino) ?? null;
      if (cost == null) { rejeita(`sem rota ${origem} -> ${destino} (componentes distintos)`); continue; }
    } else {
      // Destino derivado, não inventado: nó real alcançável, rota longa o
      // bastante para andar, curta o bastante para continuar perto.
      let melhor = null;
      for (const [id, c] of dist) {
        if (id === origem || c < rotaMinM) continue;
        const score = c <= rotaMaxPreferidaM ? c : rotaMaxPreferidaM - (c - rotaMaxPreferidaM);
        if (!melhor || score > melhor.score) melhor = { id, cost: c, score };
      }
      if (!melhor) { rejeita(`sem destino alcançável com rota >= ${rotaMinM} m`); continue; }
      destino = melhor.id; cost = melhor.cost;
    }
    if (cost < rotaMinM) { rejeita(`rota curta demais: ${cost.toFixed(1)} m < ${rotaMinM} m`); continue; }
    if (aceitos.some(a => a.origem === origem && a.destino === destino)) { rejeita('spawn duplicado'); continue; }
    aceitos.push({
      id: entrada?.id ?? `npc-spawn-${aceitos.length + 1}`,
      origem, destino,
      cost_m: Math.round(cost * 10) / 10,
      dist_jogador_m: Math.round(distJogador * 10) / 10,
      rate_per_min: Number.isFinite(entrada?.rate_per_min) ? entrada.rate_per_min : null,
      delay_s: Number.isFinite(entrada?.delay_s) ? entrada.delay_s : null,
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
