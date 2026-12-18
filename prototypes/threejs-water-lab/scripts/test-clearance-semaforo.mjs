// Clearance do semaforo: amarelo/allRed do dado seguram a transicao so com
// conflito REAL dentro do cruzamento/travessia. Fila parada antes da linha
// de parada (12 m do centro, dentro do raio antigo de 18 m) nao pode travar
// a fase — era o deadlock medido: side 188 s, ped bloqueado 176 s.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gerarViagensIa, planejarProximaViagemIa } from '../src/roadNetwork.js';
import { UrbanSimulation } from '../src/simulation/urban.js';

const rede = JSON.parse(readFileSync(new URL('../public/data/road-network.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(readFileSync(new URL('../fixtures/urban_slice.routes.json', import.meta.url), 'utf8'));
let ok = 0;
const teste = (nome, fn) => { fn(); ok++; console.log(`ok ${ok} - ${nome}`); };

// Fases reais do urban_slice.json vigente (ciclo 51 s).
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
const longe = (sim, exceto) => sim.cars.forEach((c) => { if (c !== exceto) { c.p = [1000, 0, 1000]; c.speed = 0; } });

teste('dt invalido nao envenena; dt gigante capa em 0,5 s sem teleportar', () => {
  // dt Infinity passava no dt>0 e envenenava time/posicao dos carros
  // (NaN permanente); dt 3600 virava 30 subpassos de 120 s (87 voltas).
  for (const dt of [Infinity, NaN, -1, 0, '0.1', true, null]) {
    const sim = novaSim();
    const antes = sim.cars.map((c) => c.p.slice());
    sim.update(dt, null);
    assert.equal(sim.time, 0, `dt=${dt}`);
    assert.deepEqual(sim.cars.map((c) => c.p), antes, `dt=${dt}`);
  }
  const sim = novaSim();
  sim.update(3600, null);
  assert.ok(Math.abs(sim.time - 0.5) < 1e-9, `teto de 30 subpassos de 1/60: ${sim.time}`);
  assert.ok(sim.cars.every((c) => c.p.every(Number.isFinite) && Number.isFinite(c.speed)));
  assert.equal(sim.metrics.laps, 0, 'sem teleporte de voltas');
  sim.update(1 / 60, null);
  assert.ok(sim.time > 0.5 && sim.cars.every((c) => c.p.every(Number.isFinite)),
    'caminho valido segue andando');
});

teste('fila na linha de parada nao bloqueia; veiculo dentro bloqueia', () => {
  const sim = novaSim();
  const car = sim.cars.find((c) => c.route.stop !== null);
  assert.ok(car, 'ha carro com linha de parada');
  longe(sim, car);
  car.s = car.route.stop; Object.assign(car, car.route.at(car.s)); car.speed = 0;
  const distJ = Math.hypot(car.p[0] - rede.junction[0], car.p[2] - rede.junction[2]);
  assert.ok(distJ < 18, `linha de parada dentro do raio antigo (${distJ.toFixed(1)} m)`);
  assert.equal(sim.passouParada(car), false);
  assert.equal(sim.junctionOccupied(), false, 'fila legal nao e ocupacao');
  car.s = car.route.stop + 6; Object.assign(car, car.route.at(car.s));
  assert.equal(sim.passouParada(car), true);
  assert.equal(sim.junctionOccupied(), true, 'dentro do cruzamento bloqueia');
});

teste('clearance estende com veiculo dentro e declara o motivo', () => {
  const sim = novaSim();
  const car = sim.cars.find((c) => c.route.stop !== null);
  longe(sim, car);
  sim.cars.forEach((c) => { if (c !== car) c.estadoViagem = 'sem-destino'; });
  car.s = car.route.stop + 6; Object.assign(car, car.route.at(car.s)); car.speed = 0;
  sim.phaseIndex = 5; sim.phaseTime = sim.phase.seconds; // allRed antes do ped
  for (let i = 0; i < 30; i++) sim.update(1 / 60, null);
  assert.equal(sim.phase.group, 'allRed', 'nao abre ped com carro dentro');
  const snap = sim.snapshot();
  assert.equal(snap.clearance.blocked, true);
  assert.equal(snap.clearance.reason, 'veiculo-no-cruzamento');
  assert.equal(snap.clearance.nextGroup, 'ped');
  assert.ok(snap.clearance.overrunSeconds > 0);
  assert.ok(sim.metrics.clearanceWaitSeconds > 0);
});

teste('clearance pedonal estende com travessia ocupada', () => {
  const sim = novaSim();
  longe(sim, null);
  sim.cars.forEach((c) => { c.estadoViagem = 'sem-destino'; });
  sim.pedestrians.forEach((p) => { p.wait = 999; p.crossing = false; });
  sim.pedestrians[0].crossing = true;
  sim.phaseIndex = 7; sim.phaseTime = sim.phase.seconds; // limpeza pedonal
  for (let i = 0; i < 30; i++) sim.update(1 / 60, null);
  assert.equal(sim.phase.group, 'allRed', 'nao abre main com pedestre atravessando');
  assert.equal(sim.snapshot().clearance.reason, 'travessia-ocupada');
  sim.pedestrians[0].crossing = false;
  sim.update(1 / 60, null);
  assert.equal(sim.phase.group, 'main', 'libera quando a travessia esvazia');
  assert.equal(sim.snapshot().clearance.blocked, false);
});

teste('240 s viagem: fases giram o ciclo inteiro, sem deadlock', () => {
  const sim = novaSim();
  let maxOverrun = 0, fasesPed = 0, ultimoGrupo = sim.phase.group, maxWait = 0;
  for (let i = 0; i < 240 * 60; i++) {
    sim.update(1 / 60, null);
    maxOverrun = Math.max(maxOverrun, sim.phaseTime - sim.phase.seconds);
    if (sim.phase.group === 'ped' && ultimoGrupo !== 'ped') fasesPed++;
    ultimoGrupo = sim.phase.group;
    maxWait = Math.max(maxWait, ...sim.cars.map((c) => c.wait));
  }
  const snap = sim.snapshot();
  console.log(`   metrics ${JSON.stringify(snap.metrics)}`);
  console.log(`   fasesPed=${fasesPed} maxOverrun=${maxOverrun.toFixed(2)}s maxWait=${maxWait.toFixed(1)}s faseFinal=${snap.group}`);
  // Ciclo 51 s com 8 fases: 240 s => ~37 trocas. Antes do conserto: 4 em 240 s.
  assert.ok(snap.metrics.phaseChanges >= 30, `phaseChanges ${snap.metrics.phaseChanges}`);
  assert.ok(fasesPed >= 4, `fases ped ${fasesPed}`);
  assert.ok(maxOverrun < 10, `overrun maximo ${maxOverrun.toFixed(2)} s (antes: 176 s)`);
  assert.equal(snap.metrics.overlaps, 0);
  assert.equal(snap.metrics.redViolations, 0);
  assert.ok(snap.metrics.viagensConcluidas >= 8, `viagens ${snap.metrics.viagensConcluidas}`);
  assert.ok(snap.metrics.pedestrianCrossings > 0, 'pedestres atravessam');
});

console.log(`\n${ok}/${ok} testes de clearance do semaforo verdes`);
