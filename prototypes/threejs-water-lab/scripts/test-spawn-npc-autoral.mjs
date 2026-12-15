// Teste puro: node scripts/test-spawn-npc-autoral.mjs
import assert from 'node:assert/strict';
import { resolverSpawnsAutorais, entradasAutorais, spawnJogador } from '../src/simulation/spawnNpcAutoral.js';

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
console.log(`test-spawn-npc-autoral ${n}/${n} OK`);
