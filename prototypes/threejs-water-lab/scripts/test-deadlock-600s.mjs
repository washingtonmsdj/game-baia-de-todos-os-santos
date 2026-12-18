// Deadlock de 600 s (medido t=424 s, tempo fixo e sob demanda iguais):
// pedestre a 99% de sair da travessia e outro recem-entrado no sentido
// oposto ficam a 0,62 m um do outro no canto (virada da lane) e o
// avoidance faz cada um bloquear o outro para sempre; crossing=true
// segura o clearance (allRed) e o ciclo inteiro morre: clearanceWait
// 191 s, espera ped 180 s, ultimo progresso aos 424 s. Correcao em
// npcGrafo.js: desempate deterministico apos 2 s de espera mutua —
// maior progresso na travessia (depois id menor) passa espremido por
// quem tambem aguarda passagem; jogador nunca e espremido.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gerarViagensIa, planejarProximaViagemIa } from '../src/roadNetwork.js';
import { UrbanSimulation } from '../src/simulation/urban.js';
import { GrafoNPC, NPCGrafo } from '../src/simulation/npcGrafo.js';

const rede = JSON.parse(readFileSync(new URL('../public/data/road-network.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(readFileSync(new URL('../fixtures/urban_slice.routes.json', import.meta.url), 'utf8'));
let ok = 0;
const teste = (nome, fn) => { fn(); ok++; console.log(`ok ${ok} - ${nome}`); };

const grafoTravessia = () => new GrafoNPC({
  schema: 'boas/pedestrian-runtime-v1', coordinate_space: 'X,Z,-Y',
  nodes: [
    { id: 'a', position: [0, 0, 0], kind: 'sidewalk' },
    { id: 'b', position: [10, 0, 0], kind: 'sidewalk' },
    { id: 'c', position: [20, 0, 0], kind: 'sidewalk' },
  ],
  edges: [
    { id: 'travessia', from: 'a', to: 'b', kind: 'crossing', signal_group: 'ped' },
    { id: 'calcada', from: 'b', to: 'c', kind: 'sidewalk' },
  ],
  spawns: [],
});
const npcNaTravessia = (t, espera) => {
  const npc = new NPCGrafo(grafoTravessia(), { id: 1, origem: 'a', destino: 'c', speed: 1.25, lane: 0 });
  npc.t = t; npc.p = [t * 10, 0, 0]; npc.esperaAcumulada = espera;
  return npc;
};

teste('frente a frente no canto: maior progresso passa apos espera mutua', () => {
  const npc = npcNaTravessia(0.99, 3);
  const snap = npc.update(1 / 60, {
    signalGreen: () => true,
    others: [{ id: 3, p: [10.4, 0, 0.2], estado: 'aguardando-passagem', crossing: true, progressoTravessia: 0.002 }],
  });
  assert.equal(snap.estado, 'andando');
  assert.ok(npc.p[0] > 9.9, 'avancou para sair da travessia');
  assert.equal(snap.passagensPrioridade, 1);
});

teste('quem acabou de entrar cede para quem esta saindo', () => {
  const npc = npcNaTravessia(0.01, 3);
  const snap = npc.update(1 / 60, {
    signalGreen: () => true,
    others: [{ id: 3, p: [0.6, 0, 0.1], estado: 'aguardando-passagem', crossing: true, progressoTravessia: 0.99 }],
  });
  assert.equal(snap.estado, 'aguardando-passagem');
  assert.equal(npc.p[0], 0.1, 'nao avancou');
});

teste('sem espera mutua (yield breve) ninguem espreme', () => {
  const npc = npcNaTravessia(0.99, 0.5);
  const snap = npc.update(1 / 60, {
    signalGreen: () => true,
    others: [{ id: 3, p: [10.4, 0, 0.2], estado: 'aguardando-passagem', crossing: true, progressoTravessia: 0.002 }],
  });
  assert.equal(snap.estado, 'aguardando-passagem');
});

teste('600 s: sem deadlock, progresso ate o fim', () => {
  const fases = [
    { name: 'Chile', group: 'main', seconds: 14 }, { name: 'Amarelo Chile', group: 'mainAmber', seconds: 3 },
    { name: 'Limpeza', group: 'allRed', seconds: 2 }, { name: 'Vassouras', group: 'side', seconds: 12 },
    { name: 'Amarelo Vassouras', group: 'sideAmber', seconds: 3 }, { name: 'Limpeza', group: 'allRed', seconds: 2 },
    { name: 'Travessia', group: 'ped', seconds: 12 }, { name: 'Limpeza pedonal', group: 'allRed', seconds: 3 },
  ];
  const { viagens } = gerarViagensIa(rede, { quantidade: 8 });
  const sim = new UrbanSimulation({
    signals: rede.signals, junction: rede.junction, crossing: { points: rede.crossings[0].points },
    phases: fases, routes: fixture.routes, viagens,
    planejarProximaViagem: ({ carId, origem, sequencia }) => planejarProximaViagemIa(rede, { carId, origem, sequencia }),
  },{comprimento:4.8,largura:2.05}, null, null);
  let ultimoValor = -1, ultimoProgresso = 0, esperaPedMax = 0;
  const espera = {};
  for (let i = 0; i < 600 * 60; i++) {
    sim.update(1 / 60, null);
    const prog = sim.metrics.viagensConcluidas + sim.metrics.pedestrianCrossings;
    if (prog !== ultimoValor) { ultimoValor = prog; ultimoProgresso = sim.time; }
    for (const p of sim.pedestrians) {
      if (p.estado === 'aguardando-sinal') { espera[p.id] = (espera[p.id] ?? 0) + 1 / 60; esperaPedMax = Math.max(esperaPedMax, espera[p.id]); }
      else espera[p.id] = 0;
    }
  }
  const m = sim.snapshot().metrics;
  console.log(`   600s ${JSON.stringify(m)} esperaPedMax=${esperaPedMax.toFixed(1)}s ultimoProgresso=${ultimoProgresso.toFixed(1)}s`);
  // Baseline deadlock: viagens 56, travessias 42, clearanceWait 191,4 s,
  // espera ped 180 s, ultimo progresso 424,1 s.
  assert.ok(ultimoProgresso > 590, `ultimo progresso ${ultimoProgresso.toFixed(1)}s (deadlock parava em 424)`);
  assert.ok(m.viagensConcluidas > 56, `viagens ${m.viagensConcluidas} (deadlock 56)`);
  assert.ok(m.pedestrianCrossings > 42, `travessias ${m.pedestrianCrossings} (deadlock 42)`);
  assert.ok(m.clearanceWaitSeconds < 60, `clearanceWait ${m.clearanceWaitSeconds.toFixed(1)}s (deadlock 191,4)`);
  assert.ok(esperaPedMax < 60, `espera ped max ${esperaPedMax.toFixed(1)}s (deadlock 180)`);
  assert.equal(m.overlaps, 0);
  assert.equal(m.redViolations, 0);
});

console.log(`${ok}/${ok} testes verdes`);
