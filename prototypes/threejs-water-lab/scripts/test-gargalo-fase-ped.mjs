// Gargalo da fase pedestre: o avoidance circular criava deadlock na saida
// da travessia (quem saiu bloqueado por quem cruzava atras-lateral e
// vice-versa). Travessia de 10 m levava 24,5 s, clearance travessia-ocupada
// segurava 31,4 s em 240 s e o ciclo de 51 s virava ~62 s. Correcao:
// corredor longitudinal (lateral < 0,45 m) em npcGrafo.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gerarViagensIa, planejarProximaViagemIa } from '../src/roadNetwork.js';
import { UrbanSimulation } from '../src/simulation/urban.js';
import { GrafoNPC, NPCGrafo } from '../src/simulation/npcGrafo.js';

const rede = JSON.parse(readFileSync(new URL('../public/data/road-network.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(readFileSync(new URL('../fixtures/urban_slice.routes.json', import.meta.url), 'utf8'));
let ok = 0;
const teste = (nome, fn) => { fn(); ok++; console.log(`ok ${ok} - ${nome}`); };
const fasesReais = [
  { name: 'Chile', group: 'main', seconds: 14 },
  { name: 'Amarelo Chile', group: 'mainAmber', seconds: 3 },
  { name: 'Limpeza', group: 'allRed', seconds: 2 },
  { name: 'Vassouras', group: 'side', seconds: 12 },
  { name: 'Amarelo Vassouras', group: 'sideAmber', seconds: 3 },
  { name: 'Limpeza', group: 'allRed', seconds: 2 },
  { name: 'Travessia', group: 'ped', seconds: 12 },
  { name: 'Limpeza pedonal', group: 'allRed', seconds: 3 },
];
const { viagens } = gerarViagensIa(rede, { quantidade: 8 });
const novaSim = () => new UrbanSimulation({
  signals: rede.signals, junction: rede.junction,
  crossing: { points: rede.crossings[0].points },
  phases: fasesReais, routes: fixture.routes, viagens,
  planejarProximaViagem: ({ carId, origem, sequencia }) => planejarProximaViagemIa(rede, { carId, origem, sequencia }),
},{comprimento:4.8,largura:2.05});

const grafoReta = () => new GrafoNPC({
  schema: 'boas/pedestrian-runtime-v1', coordinate_space: 'X,Z,-Y',
  nodes: [
    { id: 'a', position: [0, 0, 0], kind: 'sidewalk' },
    { id: 'b', position: [20, 0, 0], kind: 'sidewalk' },
  ],
  edges: [{ id: 'ab', from: 'a', to: 'b', kind: 'sidewalk' }],
  spawns: [],
});

teste('pedestre ao lado (lateral 0,63 m) nao bloqueia: sem deadlock de saida', () => {
  const npc = new NPCGrafo(grafoReta(), { id: 0, origem: 'a', destino: 'b', speed: 1.25, lane: 0 });
  npc.t = 0.25; npc.p = [5, 0, 0];
  // Outro a 0,24 m a frente e 0,63 m ao lado (geometria medida na saida
  // da travessia): no circulo antigo bloqueava; no corredor, nao.
  const snap = npc.update(1 / 60, { others: [{ p: [5.24, 0, 0.63], estado: 'andando', crossing: true }] });
  assert.equal(snap.estado, 'andando');
  assert.ok(npc.p[0] > 5, 'avancou');
});

teste('pedestre no mesmo corredor a frente continua bloqueando', () => {
  const npc = new NPCGrafo(grafoReta(), { id: 0, origem: 'a', destino: 'b', speed: 1.25, lane: 0 });
  npc.t = 0.25; npc.p = [5, 0, 0];
  const snap = npc.update(1 / 60, { others: [{ p: [5.5, 0, 0.1], estado: 'andando', crossing: false }] });
  assert.equal(snap.estado, 'aguardando-passagem');
  assert.equal(npc.p[0], 5, 'nao avancou sobre quem esta a frente');
});

teste('quem ja saiu da travessia nao para por quem ainda cruza (prioridade de saida)', () => {
  const npc = new NPCGrafo(grafoReta(), { id: 0, origem: 'a', destino: 'b', speed: 1.25, lane: 0 });
  npc.t = 0.25; npc.p = [5, 0, 0];
  const snap = npc.update(1 / 60, { others: [{ p: [5.4, 0, 0.1], estado: 'andando', crossing: true }] });
  assert.equal(snap.estado, 'andando', 'sai da frente de quem cruza em vez de prender a saida');
});

teste('240 s: travessia cabe na fase ped e clearance desaba', () => {
  const sim = novaSim();
  let maxWait = 0, maxDur = 0;
  const inicio = {};
  for (let i = 0; i < 240 * 60; i++) {
    const prev = sim.pedestrians.map((p) => p.crossing);
    sim.update(1 / 60, null);
    sim.pedestrians.forEach((p, k) => {
      if (p.crossing && !prev[k]) inicio[p.id] = sim.time;
      if (!p.crossing && prev[k] && inicio[p.id] !== undefined) {
        maxDur = Math.max(maxDur, sim.time - inicio[p.id]);
        delete inicio[p.id];
      }
    });
    maxWait = Math.max(maxWait, ...sim.cars.map((c) => c.wait));
  }
  const m = sim.snapshot().metrics;
  console.log(`   metrics ${JSON.stringify(m)} maxWait=${maxWait.toFixed(1)}s maxDurTravessia=${maxDur.toFixed(1)}s`);
  // Baseline antes: clearanceWait 35,7 (travessia 31,4), phaseChanges 31,
  // travessias 21, viagens 29, maxDur 24,5 s, maxWait 47,2 s.
  assert.ok(maxDur <= 12, `travessia mais longa ${maxDur.toFixed(1)}s cabe na fase ped de 12s`);
  assert.ok(m.clearanceTravessiaSeconds < 5, `clearance travessia ${m.clearanceTravessiaSeconds.toFixed(1)}s (antes 31,4)`);
  assert.ok(m.clearanceWaitSeconds < 10, `clearanceWait ${m.clearanceWaitSeconds.toFixed(1)}s (antes 35,7)`);
  assert.ok(m.phaseChanges >= 35, `phaseChanges ${m.phaseChanges} (antes 31, ciclo nominal 51s)`);
  assert.ok(m.pedestrianCrossings >= 23, `travessias ${m.pedestrianCrossings} (antes 21)`);
  assert.ok(m.viagensConcluidas >= 30, `viagens ${m.viagensConcluidas} (antes 29)`);
  assert.equal(m.overlaps, 0);
  assert.equal(m.redViolations, 0);
});

console.log(`${ok}/${ok} testes verdes`);
