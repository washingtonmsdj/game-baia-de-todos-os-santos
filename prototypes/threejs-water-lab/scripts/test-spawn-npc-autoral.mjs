// Teste puro: node scripts/test-spawn-npc-autoral.mjs
import assert from 'node:assert/strict';
import { resolverSpawnsAutorais, entradasAutorais, spawnJogador } from '../src/simulation/spawnNpcAutoral.js';
import { LISTA_GRAFO_NPC_MAX } from '../src/simulation/npcGrafo.js';

let n = 0; const ok = (nome, fn) => { fn(); n++; console.log('ok', nome); };

// Grafo sintético rotulado: linha de calçada perto do jogador + ramo longe
// + componente isolado. Jogador em [0,10,0].
const nodes = [], edges = [];
for (let i = 0; i <= 10; i++) nodes.push({ id: `perto-${i}`, position: [10 + i * 10, 10, 0], kind: 'sidewalk' });
for (let i = 0; i < 10; i++) edges.push({ id: `e-perto-${i}`, from: `perto-${i}`, to: `perto-${i + 1}`, kind: 'sidewalk' });
nodes.push({ id: 'longe-0', position: [500, 10, 0] }, { id: 'longe-1', position: [560, 10, 0] });
edges.push({ id: 'e-longe', from: 'longe-0', to: 'longe-1', kind: 'sidewalk' });
nodes.push({ id: 'ilha-0', position: [20, 10, 30] });
const grafo = { schema: 'boas/pedestrian-runtime-v1', coordinate_space: 'X,Z,-Y', nodes, edges, spawns: [] };
const config = { spawn: [0, 10, 0], heading: 0 };

ok('spawn jogador inválido lança', () => assert.throws(() => spawnJogador({ spawn: [0, NaN, 0] })));
ok('sem dado autoral: pares vazios + motivo, nada inventado', () => {
  const r = resolverSpawnsAutorais({ grafo, config });
  assert.equal(r.pares.length, 0); assert.match(r.resumo.motivo, /sem spawn NPC autoral/);
});
ok('autoral perto aceito, destino derivado real com rota >=25m', () => {
  const r = resolverSpawnsAutorais({ grafo, config: { ...config, spawns: { npc: [{ id: 'rua-chile-a', node_id: 'perto-0' }] } } });
  assert.equal(r.aceitos.length, 1);
  assert.equal(r.aceitos[0].dist_jogador_m, 10);
  assert.ok(r.aceitos[0].cost_m >= 25 && nodes.some(x => x.id === r.aceitos[0].destino));
  assert.equal(r.pares.length, 6);
  assert.equal(r.resumo.fonte, 'autoral:config.spawns.npc');
});
ok('longe do jogador rejeitado com distância', () => {
  const r = resolverSpawnsAutorais({ grafo, config: { ...config, npc_spawns: [{ node_id: 'longe-0' }] } });
  assert.equal(r.aceitos.length, 0); assert.match(r.rejeitados[0].motivo, /longe do jogador: 500/);
});
ok('nó inexistente e ilha sem rota rejeitados', () => {
  const r = resolverSpawnsAutorais({ grafo, config: { ...config, spawns: { npc: [{ node_id: 'nao-existe' }, { node_id: 'ilha-0' }] } } });
  assert.equal(r.rejeitados.length, 2);
  assert.match(r.rejeitados[0].motivo, /inexistente/);
  assert.match(r.rejeitados[1].motivo, /sem destino/);
});
ok('destino autoral em outro componente rejeitado', () => {
  const r = resolverSpawnsAutorais({ grafo, config: { ...config, spawns: { npc: [{ node_id: 'perto-0', destino: 'longe-1' }] } } });
  assert.match(r.rejeitados[0].motivo, /componentes distintos/);
});
ok('grafo.spawns é fonte quando config não declara', () => {
  const g2 = { ...grafo, spawns: [{ node_id: 'perto-1', rate_per_min: 2 }] };
  assert.equal(entradasAutorais({ grafo: g2, config }).fonte, 'grafo.spawns');
  const r = resolverSpawnsAutorais({ grafo: g2, config, quantidade: 2 });
  assert.equal(r.pares.length, 2); assert.equal(r.aceitos[0].rate_per_min, 2);
});
ok('expansão repete origem perto (sem inverter p/ longe), lane mesmo sinal e delay maior', () => {
  const r = resolverSpawnsAutorais({ grafo, config: { ...config, spawns: { npc: [{ node_id: 'perto-0' }, { node_id: 'perto-2' }] } }, quantidade: 4 });
  assert.deepEqual(r.pares.map(p => p.delay_s), [0, 2, 12, 14]);
  assert.deepEqual(r.pares.map(p => p.lane), [0.48, 0.48, 0.48, 0.48]); // keep-right: opostos em lados fisicos opostos
  assert.equal(r.pares[2].origem, r.aceitos[0].origem); // nunca nasce no destino longe
  assert.ok(r.pares.every(p => p.dist_jogador_m <= 120));
});
ok('duplicado rejeitado', () => {
  const r = resolverSpawnsAutorais({ grafo, config: { ...config, spawns: { npc: [{ node_id: 'perto-0' }, { node_id: 'perto-0' }] } } });
  assert.equal(r.aceitos.length, 1); assert.match(r.rejeitados[0].motivo, /duplicado/);
});
ok('travessia do_not_cross não roteia spawn (mesma regra do GrafoNPC)', () => {
  const g = { ...grafo,
    nodes: [...nodes, { id: 'outro-lado', position: [40, 10, 40] }],
    edges: [...edges, { id: 'cross-proibida', from: 'perto-3', to: 'outro-lado', kind: 'crossing',
      crossing_time_min_s: 5,
      control: { schema: 'boas/crossing-control-decision-v1', control_type: 'unknown_fail_closed',
        signal_group: null, npc_rule: 'do_not_cross', vehicle_rule: 'unchanged', approved: false } }] };
  const r = resolverSpawnsAutorais({ grafo: g, config: { ...config, spawns: { npc: [{ node_id: 'perto-0', destino: 'outro-lado' }] } } });
  assert.equal(r.aceitos.length, 0);
  assert.match(r.rejeitados[0].motivo, /sem rota/);
  const invalido = resolverSpawnsAutorais({ grafo, config, quantidade: NaN });
  assert.equal(invalido.pares.length, 0);
  assert.match(invalido.resumo.motivo, /quantidade de spawn NPC inválida/);
});
ok('parâmetro de gate NaN/Infinity reprova nomeado, sem furar longe/pop-in/rota curta', () => {
  const longe = { ...config, spawns: { npc: [{ node_id: 'longe-0' }] } };
  for (const extra of [{ raioMaxM: Infinity }, { raioMaxM: NaN }, { raioMaxM: '120' },
                       { distanciaMinJogadorM: NaN }, { rotaMinM: NaN },
                       { rotaMaxPreferidaM: Infinity }]) {
    const r = resolverSpawnsAutorais({ grafo, config: longe, ...extra });
    assert.equal(r.pares.length, 0, JSON.stringify(extra));
    assert.match(r.resumo.motivo, /parâmetro de spawn NPC inválido/);
  }
  // Gate válido segue rejeitando longe e aceitando perto.
  assert.equal(resolverSpawnsAutorais({ grafo, config: longe }).aceitos.length, 0);
  assert.equal(resolverSpawnsAutorais({ grafo,
    config: { ...config, spawns: { npc: [{ node_id: 'perto-0' }] } } }).aceitos.length, 1);
});
ok('delay/rate negativos ou absurdos do dado viram null, grafo malformado rejeita sem lançar', () => {
  const r = resolverSpawnsAutorais({ grafo,
    config: { ...config, spawns: { npc: [{ node_id: 'perto-0', delay_s: -999, rate_per_min: -5 }] } } });
  assert.equal(r.aceitos[0].delay_s, null);
  assert.equal(r.aceitos[0].rate_per_min, null);
  assert.ok(r.pares.every(p => p.delay_s >= 0));
  // delay_s=1e308 e finito: passava e o wait nunca vencia (NPC aceito
  // no resumo que nunca nasce). Fora do teto = null e o padrao derivado
  // entra; no teto segue valido.
  const absurdo = resolverSpawnsAutorais({ grafo,
    config: { ...config, spawns: { npc: [{ node_id: 'perto-0', delay_s: 1e308, rate_per_min: 1e308 }] } } });
  assert.equal(absurdo.aceitos[0].delay_s, null);
  assert.equal(absurdo.aceitos[0].rate_per_min, null);
  assert.deepEqual(absurdo.pares.map(p => p.delay_s), [0, 12, 24, 36, 48, 60]);
  const noTeto = resolverSpawnsAutorais({ grafo,
    config: { ...config, spawns: { npc: [{ node_id: 'perto-0', delay_s: 600, rate_per_min: 600 }] } } });
  assert.equal(noTeto.aceitos[0].delay_s, 600);
  assert.equal(noTeto.aceitos[0].rate_per_min, 600);
  for (const g of [{ nodes: [null, ...nodes], edges, spawns: [] },
                   { nodes, edges: [null, ...edges], spawns: [] },
                   { nodes: 'abc', edges, spawns: [] },
                   { nodes, edges: 'abc', spawns: [] }]) {
    const m = resolverSpawnsAutorais({ grafo: g,
      config: { ...config, spawns: { npc: [{ node_id: 'perto-0' }] } } });
    assert.ok(m.resumo.motivo || m.aceitos.length === 1);
  }
  const semNos = resolverSpawnsAutorais({ grafo: { nodes: 'abc', edges, spawns: [] },
    config: { ...config, spawns: { npc: [{ node_id: 'perto-0' }] } } });
  assert.equal(semNos.aceitos.length, 0);
  assert.match(semNos.rejeitados[0].motivo, /inexistente/);
});
ok('destino com posição NaN e cost_m finito não aceita spawn p/ nó inválido', () => {
  const g = { nodes: [{ id: 'a', position: [10, 10, 0] }, { id: 'b', position: [NaN, 10, 0] }],
    edges: [{ id: 'e', from: 'a', to: 'b', cost_m: 50 }], spawns: [] };
  for (const entrada of [{ node_id: 'a', destino: 'b' }, { node_id: 'a' }]) {
    const r = resolverSpawnsAutorais({ grafo: g,
      config: { ...config, spawns: { npc: [entrada] } } });
    assert.equal(r.aceitos.length, 0, JSON.stringify(entrada));
  }
});
ok('nó sem position não lança nem derruba spawn válido do mesmo documento', () => {
  const g = { ...grafo,
    nodes: [...nodes, { id: 'sem-posicao' }],
    edges: [...edges, { id: 'e-sem', from: 'perto-5', to: 'sem-posicao', kind: 'sidewalk' }] };
  const r = resolverSpawnsAutorais({ grafo: g,
    config: { ...config, spawns: { npc: [{ node_id: 'perto-0' }, { node_id: 'sem-posicao' }] } } });
  assert.equal(r.aceitos.length, 1);
  assert.match(r.rejeitados[0].motivo, /posição inválida: sem-posicao/);
  // Nem como intermediário com cost_m declarado: rota por nó inválido não existe.
  const ponte = { nodes: [{ id: 'a', position: [10, 10, 0] }, { id: 'x' },
      { id: 'b', position: [90, 10, 0] }],
    edges: [{ id: 'ax', from: 'a', to: 'x', cost_m: 50 },
            { id: 'xb', from: 'x', to: 'b', cost_m: 50 }], spawns: [] };
  const r2 = resolverSpawnsAutorais({ grafo: ponte,
    config: { ...config, spawns: { npc: [{ node_id: 'a', destino: 'b' }] } } });
  assert.equal(r2.aceitos.length, 0);
  assert.match(r2.rejeitados[0].motivo, /sem rota/);
});
ok('posição esparsa [x,,z] não aprova spawn nem jogador (every pulava o buraco)', () => {
  assert.throws(() => spawnJogador({ spawn: [0, , 0] }));
  const g = { ...grafo,
    nodes: nodes.map(x => x.id === 'perto-0' ? { ...x, position: [10, , 0] } : x) };
  const r = resolverSpawnsAutorais({ grafo: g,
    config: { ...config, spawns: { npc: [{ node_id: 'perto-0' }] } } });
  assert.equal(r.aceitos.length, 0);
  assert.match(r.rejeitados[0].motivo, /posição inválida: perto-0/);
});
ok('posição absurda 1e308 não aprova spawn nem jogador (teto SSOT do grafo)', () => {
  // finite3 local so exigia finitude: destino a 1e308 m com cost_m
  // declarado era aceito, embora o gate do GrafoNPC reprove a
  // posicao (teto 50 km). Origem/destino derivado/intermediario e
  // spawn do jogador seguem a mesma regua posicaoValida.
  assert.throws(() => spawnJogador({ spawn: [1e308, 10, 0] }));
  const g = { nodes: [{ id: 'a', position: [10, 10, 0] },
      { id: 'b', position: [1e308, 10, 0] },
      { id: 'c', position: [90, 10, 0] }],
    edges: [{ id: 'ab', from: 'a', to: 'b', cost_m: 30 },
            { id: 'bc', from: 'b', to: 'c', cost_m: 30 }], spawns: [] };
  for (const entrada of [{ node_id: 'a', destino: 'b' }, { node_id: 'a' },
                         { node_id: 'a', destino: 'c' }, { node_id: 'b' }]) {
    const r = resolverSpawnsAutorais({ grafo: g,
      config: { ...config, spawns: { npc: [entrada] } } });
    assert.equal(r.aceitos.length, 0, JSON.stringify(entrada));
  }
  const destino = resolverSpawnsAutorais({ grafo: g,
    config: { ...config, spawns: { npc: [{ node_id: 'a', destino: 'b' }] } } });
  assert.match(destino.rejeitados[0].motivo, /posição inválida: b/);
  // No teto exato segue valido (origem perto, destino derivado real).
  assert.equal(spawnJogador({ spawn: [50000, 10, 0] })[0], 50000);
});
ok('id de spawn duplicado/inválido rejeita; gerado não colide com declarado', () => {
  const dup = resolverSpawnsAutorais({ grafo, config: { ...config, spawns: { npc: [
    { id: 'mesmo', node_id: 'perto-0', destino: 'perto-5' },
    { id: 'mesmo', node_id: 'perto-2', destino: 'perto-7' }] } } });
  assert.equal(dup.aceitos.length, 1);
  assert.match(dup.rejeitados[0].motivo, /id de spawn duplicado: mesmo/);
  const gerado = resolverSpawnsAutorais({ grafo, config: { ...config, spawns: { npc: [
    { id: 'npc-spawn-2', node_id: 'perto-0', destino: 'perto-5' },
    { node_id: 'perto-2', destino: 'perto-7' }] } } });
  assert.deepEqual(gerado.aceitos.map(a => a.id), ['npc-spawn-2', 'npc-spawn-3']);
  for (const id of ['', 1, {}, true]) {
    const r = resolverSpawnsAutorais({ grafo, config: { ...config, spawns: { npc: [
      { id, node_id: 'perto-0', destino: 'perto-5' }] } } });
    assert.equal(r.aceitos.length, 0, JSON.stringify(id));
    assert.match(r.rejeitados[0].motivo, /id de spawn inválido/);
  }
});
ok('adjacência do spawn segue a régua SSOT do grafo (identidade, vocabulário, custo)', () => {
  // A adjacencia local era um validador paralelo mais fraco que o
  // validarGrafoNPC: cost_m 1e308 aceitava spawn com cost_m Infinity
  // no par/resumo, cost_m mentiroso media a rota pelo custo falso,
  // no duplicado fazia a copia perto vencer, id numerico casava e
  // kind 'road'/access 'no'/bidirectional 'false' roteavam aresta
  // que o GrafoNPC reprova.
  const perto = [{ id: 'a', position: [10, 10, 0] }, { id: 'b', position: [110, 10, 0] }];
  const cfg = entrada => ({ ...config, spawns: { npc: [entrada] } });
  for (const cost_m of [1e308, 30]) {
    const r = resolverSpawnsAutorais({ grafo: { nodes: perto, spawns: [],
      edges: [{ id: 'e', from: 'a', to: 'b', kind: 'sidewalk', cost_m }] },
      config: cfg({ node_id: 'a', destino: 'b' }) });
    assert.equal(r.aceitos.length, 1, String(cost_m));
    assert.equal(r.aceitos[0].cost_m, 100, String(cost_m)); // geometrico, nao o declarado
    assert.ok(r.pares.every(p => Number.isFinite(p.cost_m)));
  }
  // Custo declarado dentro da banda segue valendo exato.
  const declarado = resolverSpawnsAutorais({ grafo: { nodes: perto, spawns: [],
    edges: [{ id: 'e', from: 'a', to: 'b', kind: 'sidewalk', cost_m: 110 }] },
    config: cfg({ node_id: 'a', destino: 'b' }) });
  assert.equal(declarado.aceitos[0].cost_m, 110);
  const duplicado = resolverSpawnsAutorais({ grafo: { spawns: [],
    nodes: [{ id: 'a', position: [10000, 10, 0] }, ...perto],
    edges: [{ id: 'e', from: 'a', to: 'b', kind: 'sidewalk' }] },
    config: cfg({ node_id: 'a', destino: 'b' }) });
  assert.equal(duplicado.aceitos.length, 0);
  assert.match(duplicado.rejeitados[0].motivo, /inexistente/);
  const numerico = resolverSpawnsAutorais({ grafo: { spawns: [],
    nodes: [{ id: 7, position: [10, 10, 0] }, perto[1]],
    edges: [{ id: 'e', from: 7, to: 'b', kind: 'sidewalk' }] },
    config: cfg({ node_id: 7, destino: 'b' }) });
  assert.equal(numerico.aceitos.length, 0);
  for (const e of [{ id: 'e', from: 'a', to: 'b', kind: 'road' },
                   { id: 'e', from: 'a', to: 'b', kind: 'sidewalk', access: 'no' },
                   { id: 'e', from: 'b', to: 'a', kind: 'sidewalk', bidirectional: 'false' }]) {
    const r = resolverSpawnsAutorais({ grafo: { nodes: perto, edges: [e], spawns: [] },
      config: cfg({ node_id: 'a', destino: 'b' }) });
    assert.equal(r.aceitos.length, 0, JSON.stringify(e));
    assert.match(r.rejeitados[0].motivo, /sem rota/);
  }
  // Mao unica booleana de verdade segue roteando so no sentido declarado.
  const maoUnica = resolverSpawnsAutorais({ grafo: { nodes: perto, spawns: [],
    edges: [{ id: 'e', from: 'a', to: 'b', kind: 'sidewalk', bidirectional: false }] },
    config: cfg({ node_id: 'a', destino: 'b' }) });
  assert.equal(maoUnica.aceitos.length, 1);
});
ok('opções null = padrão declarado no spawn autoral',()=>{
  assert.deepEqual(entradasAutorais(null),{fonte:null,lista:[]});
  assert.throws(()=>resolverSpawnsAutorais(null),/config\.spawn deve ser/);
});
ok('getter hostil/mutante no spawn autoral degrada sem derrubar o são ao lado',()=>{
  // Opções/config/grafo/nó/aresta/entrada lidos crus: getter hostil
  // lançava o erro cru e apagava o spawn válido do mesmo documento;
  // mutante validava rate 2 e publicava 1e308, e position validada
  // perto era medida longe. Ilegível vale ausente/padrão declarado,
  // fotografado é o usado/publicado, lido uma única vez.
  const boom=()=>{throw new Error('boom');};
  const cfg={...config,spawns:{npc:[{node_id:'perto-0'}]}};
  assert.equal(resolverSpawnsAutorais({grafo,config:cfg,
    get quantidade(){boom();}}).aceitos.length,1);
  assert.equal(resolverSpawnsAutorais({get grafo(){boom();},config:cfg}).aceitos.length,0);
  assert.throws(()=>resolverSpawnsAutorais({grafo,
    config:{get spawn(){boom();}}}),/config\.spawn deve ser/);
  assert.equal(entradasAutorais({grafo:{...grafo,spawns:[{node_id:'perto-1'}]},
    config:{...config,get spawns(){boom();}}}).fonte,'grafo.spawns');
  assert.equal(resolverSpawnsAutorais({grafo:{get nodes(){boom();},edges,spawns:[]},
    config:cfg}).aceitos.length,0);
  assert.equal(resolverSpawnsAutorais({grafo:{nodes:[{get id(){boom();}},...nodes],
    edges,spawns:[]},config:cfg}).aceitos.length,1);
  assert.equal(resolverSpawnsAutorais({grafo:{nodes,
    edges:[{get from(){boom();}},...edges],spawns:[]},config:cfg}).aceitos.length,1);
  const entradaHostil=resolverSpawnsAutorais({grafo,config:{...config,
    spawns:{npc:[{get node_id(){boom();}},{node_id:'perto-0',
      get rate_per_min(){boom();}}]}}});
  assert.equal(entradaHostil.aceitos.length,1);
  assert.equal(entradaHostil.aceitos[0].rate_per_min,null);
  assert.match(entradaHostil.rejeitados[0].motivo,/inexistente/);
  let leiturasRate=0;
  const mutante=resolverSpawnsAutorais({grafo,config:{...config,
    spawns:{npc:[{node_id:'perto-0',
      get rate_per_min(){leiturasRate++;return leiturasRate===1?2:1e308;}}]}}});
  assert.equal(leiturasRate,1);
  assert.equal(mutante.aceitos[0].rate_per_min,2);
  let leiturasPos=0;
  const nosMut=nodes.map(x=>x.id==='perto-0'
    ?{id:'perto-0',get position(){leiturasPos++;
      return leiturasPos===1?[10,10,0]:[10000,10,0];}}:x);
  const posMut=resolverSpawnsAutorais({grafo:{nodes:nosMut,edges,spawns:[]},config:cfg});
  assert.equal(leiturasPos,1);
  assert.equal(posMut.aceitos[0].dist_jogador_m,10);
  // Identidade Symbol rejeita nomeada, sem TypeError na interpolação.
  const simbolo=resolverSpawnsAutorais({grafo,config:{...config,
    spawns:{npc:[{node_id:Symbol('x')}]}}});
  assert.match(simbolo.rejeitados[0].motivo,/inexistente no grafo: \(ilegível\)/);
});
ok('lista do grafo acima do teto rejeita sem fotografar buraco', () => {
  // nodes esparso gigante fotografava buraco por segundos (20M =
  // 4,9 s) antes de rejeitar; acima do teto a lista inteira vale
  // ausente, nunca truncada fingindo o no sao do indice 0.
  const gigante = new Array(LISTA_GRAFO_NPC_MAX + 1);
  gigante[0] = nodes[0];
  const r = resolverSpawnsAutorais({ grafo: { ...grafo, nodes: gigante },
    config: { ...config, spawns: { npc: [{ node_id: 'perto-0' }] } } });
  assert.equal(r.aceitos.length, 0);
  assert.match(r.rejeitados[0].motivo, /inexistente no grafo: perto-0/);
  const sao = resolverSpawnsAutorais({ grafo,
    config: { ...config, spawns: { npc: [{ node_id: 'perto-0' }] } } });
  assert.equal(sao.aceitos.length, 1);
});
console.log(`test-spawn-npc-autoral ${n}/${n} OK`);
