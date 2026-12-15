// Sinal da lane no spawn autoral (grafo real): lane e relativa ao
// heading (npcGrafo._comLane). Alternar +-0,48 punha quem volta
// (heading invertido, lane -0,48) no MESMO lado fisico de quem vai
// (lane +0,48): frente a frente na volta, mesmo bug da sw-20.
// Correcao: lane +0,48 para todos (keep-right relativo ao heading);
// opostos passam em lados fisicos opostos, separacao 0,96 m.
import assert from 'node:assert/strict';
import { resolverSpawnsAutorais } from '../src/simulation/spawnNpcAutoral.js';
import { GrafoNPC, NPCGrafo } from '../src/simulation/npcGrafo.js';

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

console.log(`test-npc-spawn-lane-sinal ${n}/${n} OK`);
