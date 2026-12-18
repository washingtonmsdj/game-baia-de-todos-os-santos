// Sinal da lane no spawn autoral (grafo real): lane e relativa ao
// heading (npcGrafo._comLane). Alternar +-0,48 punha quem volta
// (heading invertido, lane -0,48) no MESMO lado fisico de quem vai
// (lane +0,48): frente a frente na volta, mesmo bug da sw-20.
// Correcao: lane +0,48 para todos (keep-right relativo ao heading);
// opostos passam em lados fisicos opostos, separacao 0,96 m.
import assert from 'node:assert/strict';
import { resolverSpawnsAutorais } from '../src/simulation/spawnNpcAutoral.js';
import { GrafoNPC, NPCGrafo, RegistroBloqueios } from '../src/simulation/npcGrafo.js';

let n = 0; const ok = (nome, fn) => { fn(); n++; console.log('ok', nome); };

const nodes = [], edges = [];
for (let i = 0; i <= 10; i++) nodes.push({ id: `n-${i}`, position: [10 + i * 10, 10, 0], kind: 'sidewalk' });
for (let i = 0; i < 10; i++) edges.push({ id: `e-${i}`, from: `n-${i}`, to: `n-${i + 1}`, kind: 'sidewalk' });
const grafo = { schema: 'boas/pedestrian-runtime-v1', coordinate_space: 'X,Z,-Y', nodes, edges, spawns: [] };
const config = { spawn: [0, 10, 0], heading: 0, spawns: { npc: [{ id: 'a', node_id: 'n-0' }, { id: 'b', node_id: 'n-2' }] } };

ok('pares autorais usam lane de mesmo sinal (keep-right)', () => {
  const r = resolverSpawnsAutorais({ grafo, config, quantidade: 6 });
  assert.equal(r.pares.length, 6);
  assert.ok(r.pares.every(p => p.lane === 0.48), JSON.stringify(r.pares.map(p => p.lane)));
});

ok('ida e volta com lane +0,48 ficam em lados fisicos opostos', () => {
  const g = new GrafoNPC(grafo);
  const ida = new NPCGrafo(g, { id: 1, origem: 'n-0', destino: 'n-10', lane: 0.48 });
  const volta = new NPCGrafo(g, { id: 2, origem: 'n-10', destino: 'n-0', lane: 0.48 });
  // heading ida +x, volta -x; offset lateral = [hz, -hx] * lane
  const offIda = ida._comLane([0, 10, 0], [1, 0, 0]);
  const offVolta = volta._comLane([0, 10, 0], [-1, 0, 0]);
  assert.equal(offIda[2], -0.48);
  assert.equal(offVolta[2], 0.48);
  assert.ok(Math.abs(offIda[2] - offVolta[2]) > 0.45, 'separacao acima do corredor de avoidance');
});

ok('opostos no grafo real sintetico cruzam sem aguardar passagem', () => {
  const g = new GrafoNPC(grafo);
  const a = new NPCGrafo(g, { id: 1, origem: 'n-0', destino: 'n-10', lane: 0.48, speed: 1.35 });
  const b = new NPCGrafo(g, { id: 2, origem: 'n-10', destino: 'n-0', lane: 0.48, speed: 1.35 });
  let esperas = 0;
  for (let i = 0; i < 60 * 120 && (!a.done || !b.done); i++) {
    const ctx = { signalGreen: () => true, others: [{ id: b.id, p: b.p, estado: b.estado, crossing: b.crossing }, { id: a.id, p: a.p, estado: a.estado, crossing: a.crossing }] };
    const sa = a.update(1 / 60, { ...ctx, others: [ctx.others[0]] });
    const sb = b.update(1 / 60, { ...ctx, others: [ctx.others[1]] });
    if (sa.estado === 'aguardando-passagem' || sb.estado === 'aguardando-passagem') esperas++;
  }
  assert.ok(a.done && b.done, `a.done=${a.done} b.done=${b.done}`);
  assert.equal(esperas, 0);
});

ok('parametro invalido recusa nomeado; dt invalido nao envenena, dt gigante capa', () => {
  const g = new GrafoNPC(grafo);
  // speed/lane NaN/Infinity geravam posicao NaN/Infinity permanente;
  // speed negativa andava para frente pelo teto de passo negativo.
  for (const opts of [{ speed: NaN }, { speed: Infinity }, { speed: -1 },
    { speed: '1.35' }, { lane: NaN }, { lane: Infinity },
    { replanCooldown: NaN }, { esperaReplanejar: -1 }, { groundY: 'x' },
    // Finito absurdo passava no gate de finitude: speed 1e308
    // cruzava a aresta inteira num tick e lane 1e308 nascia o NPC
    // a 1e308 m da calcada, fora do mapa para sempre.
    { speed: 1e308 }, { speed: 100 }, { lane: 1e308 }, { lane: -1000 },
    { replanCooldown: 1e308 }, { esperaReplanejar: 1e308 }])
    assert.throws(() => new NPCGrafo(g, { origem: 'n-0', destino: 'n-10', ...opts }),
      /npc-grafo-invalido/, JSON.stringify(opts));
  // Nos tetos declarados o caminho valido segue andando.
  const noTeto = new NPCGrafo(g, { origem: 'n-0', destino: 'n-10',
    speed: 10, lane: 5, replanCooldown: 60, esperaReplanejar: 300 });
  assert.ok(noTeto.update(1 / 60).position.every(Number.isFinite));
  // groundY absurdo nao joga o NPC para fora do mapa no eixo
  // vertical: mantem o Y interpolado entre nos; Y valido aplica.
  const yAbsurdo = new NPCGrafo(g, { origem: 'n-0', destino: 'n-10',
    groundY: () => 1e308 });
  assert.equal(yAbsurdo.update(1 / 60).position[1], 10);
  const yValido = new NPCGrafo(g, { origem: 'n-0', destino: 'n-10',
    groundY: () => 12.5 });
  assert.equal(yValido.update(1 / 60).position[1], 12.5);
  const npc = new NPCGrafo(g, { origem: 'n-0', destino: 'n-10', speed: 1.35, lane: 0.48 });
  const antes = npc.p.slice();
  for (const dt of [NaN, Infinity, -1, 0, '0.1', null]) {
    const s = npc.update(dt);
    assert.deepEqual(s.position, antes, `dt=${dt}`);
    assert.ok(Number.isFinite(s.walked) && Number.isFinite(npc.clock));
  }
  // dt gigante anda no maximo o teto de 0,25 s, sem teleportar a aresta.
  const s = npc.update(3600);
  assert.ok(Math.hypot(s.position[0] - antes[0], s.position[2] - antes[2]) <= 1.35 * 0.25 + 1e-9,
    JSON.stringify(s.position));
  assert.equal(npc.clock, 0.25);
  // Caminho valido inalterado.
  const okNpc = new NPCGrafo(g, { origem: 'n-0', destino: 'n-10', speed: 1.35, lane: 0.48 });
  assert.ok(okNpc.update(1 / 60).position.every(Number.isFinite));
});

ok('bloqueio com duracao/agora invalido recusa sem bloquear para sempre', () => {
  // duracao NaN gravava ate=NaN: ativo() dizia false, mas
  // idsAtivos() (o que o NPC consome) nunca expirava — a aresta
  // ficava bloqueada para sempre e o NPC nem nascia ("sem rota").
  const reg = new RegistroBloqueios();
  for (const opts of [{ duracao: NaN }, { duracao: Infinity },
    { duracao: -5 }, { duracao: '60' }, { agora: NaN, duracao: 60 },
    { agora: -1, duracao: 60 }, { agora: 1e308, duracao: 1e308 }])
    assert.throws(() => reg.bloquear('e-0', opts),
      /bloqueio-invalido/, JSON.stringify(opts));
  for (const id of [null, '', 123, {}])
    assert.throws(() => reg.bloquear(id, { duracao: 60 }),
      /bloqueio-invalido:edgeId/, String(id));
  assert.equal(reg.itens.size, 0, 'recusa nao gravou bloqueio');
  assert.equal(reg.versao, 0, 'recusa nao bumpou versao');
  // Caminho valido inalterado: temporario expira, permanente
  // (duracao=null) fica, e ativo/idsAtivos concordam sempre.
  reg.bloquear('e-0', { agora: 0, duracao: 60, motivo: 'obra' });
  assert.ok(reg.ativo('e-0', 59) && reg.idsAtivos(59).has('e-0'));
  // Relógio inválido divergia: ativo() dizia inativo (NaN<ate falso,
  // '5' coagido) e idsAtivos() mantinha o bloqueio p/ o NPC. Sem
  // relógio provado, os dois concordam fail-closed e nada expira.
  for (const relogio of [NaN, Infinity, -1, '5', true, null])
    assert.ok(reg.ativo('e-0', relogio) && reg.idsAtivos(relogio).has('e-0')
      && reg.limparExpirados(relogio) === false, String(relogio));
  assert.equal(reg.ativo('sem-bloqueio', NaN), false);
  assert.ok(!reg.ativo('e-0', 60) && !reg.idsAtivos(60).has('e-0'));
  reg.bloquear('e-1', { agora: 0 });
  assert.ok(reg.ativo('e-1', 1e9) && reg.idsAtivos(1e9).has('e-1'));
  // Mutar o retorno/info nao envenena o registro.
  reg.info('e-1').ate = NaN;
  assert.ok(reg.ativo('e-1', 1e9) && reg.idsAtivos(1e9).has('e-1'));
  // NPC nasce e anda com o registro recusado acima (sem o bloqueio
  // fantasma de duracao NaN na unica aresta do caminho).
  const reg2 = new RegistroBloqueios();
  assert.throws(() => reg2.bloquear('e-0', { duracao: NaN }), /bloqueio-invalido/);
  const npc = new NPCGrafo(new GrafoNPC(grafo),
    { origem: 'n-0', destino: 'n-10', bloqueios: reg2 });
  assert.ok(npc.update(1 / 60).position.every(Number.isFinite));
});

console.log(`test-npc-spawn-lane-sinal ${n}/${n} OK`);
