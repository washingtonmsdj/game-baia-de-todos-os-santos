// Headway/fila do trafego: seguidor com desired a partir da velocidade do
// lider (equilibrio gap = 2,2 + 0,5*vLider), descarga de fila no verde e
// fila honesta por aproximacao. Baseline medido antes: descarga
// 2,25 s/carro, sem gap de equilibrio (8,49 m a 5 m/s), maxQueue contava
// ate carro em espera-destino (8).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gerarViagensIa, planejarProximaViagemIa } from '../src/roadNetwork.js';
import { UrbanSimulation, Route } from '../src/simulation/urban.js';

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
const porNaRota = (car, s) => { car.s = s; Object.assign(car, car.route.at(s)); };
const isolar = (sim, manter) => {
  sim.cars.forEach((c) => { if (!manter.includes(c)) { c.estadoViagem = 'sem-destino'; c.p = [1000 + c.id * 20, 0, 1000]; c.speed = 0; } });
  sim.pedestrians.forEach((p) => { p.wait = 999; p.crossing = false; p.p = [1000, 0, 1000]; });
};
const filaMain = (sim, n = 4) => {
  const lider = sim.cars.find((c) => c.route.signal_group === 'main' && c.route.stop !== null);
  const fila = [lider];
  for (const c of sim.cars) {
    if (fila.length >= n) break;
    if (c !== lider) { c.route = sim.prepararRota(viagens[lider.id]); c.estadoViagem = 'viajando'; fila.push(c); }
  }
  isolar(sim, fila);
  fila.forEach((c, i) => { porNaRota(c, c.route.stop - 2 - i * 7.0); c.speed = 0; c.wait = 10 - i; });
  return fila;
};
const reta = () => {
  const r = new Route({ id: 'reta', fechada: false, speed_m_s: 5, signal_group: null, points: [[0, 0, 0], [400, 0, 0]] });
  r.stop = null; r.approach = null; r.conflict = [];
  return r;
};
const parReta = () => {
  const sim = novaSim();
  const lider = sim.cars[0], seg = sim.cars[1];
  lider.route = reta(); seg.route = reta();
  lider.estadoViagem = 'viajando'; seg.estadoViagem = 'viajando';
  isolar(sim, [lider, seg]);
  return { sim, lider, seg };
};

teste('fila honesta: conta quem espera antes da linha, por aproximacao', () => {
  const sim = novaSim();
  const fila = filaMain(sim);
  sim.phaseIndex = 3; sim.phaseTime = 0; // verde side: main espera
  for (let i = 0; i < 5 * 60; i++) sim.update(1 / 60, null);
  const snap = sim.snapshot();
  assert.equal(snap.fila.maxima, 4, `fila maxima ${snap.fila.maxima}`);
  assert.deepEqual(Object.values(snap.fila.porAproximacao), [4]);
  assert.equal(snap.metrics.maxQueue, 4, 'maxQueue nao conta espera-destino/sem-destino');
  assert.ok(fila.every((c) => !sim.passouParada(c)), 'ninguem cruzou no vermelho');
});

teste('descarga da fila: headway medio ~1,97 s/carro (baseline 2,25)', () => {
  const sim = novaSim();
  const fila = filaMain(sim);
  sim.phaseIndex = 0; sim.phaseTime = 0; // verde main
  const cruzou = fila.map(() => null);
  let minGap = Infinity;
  for (let i = 0; i < 20 * 60; i++) {
    sim.update(1 / 60, null);
    fila.forEach((c, k) => { if (cruzou[k] === null && c.s >= c.route.stop) cruzou[k] = sim.time; });
    for (let k = 1; k < fila.length; k++) minGap = Math.min(minGap, fila[k - 1].s - fila[k].s - 4.8);
    if (cruzou.every((x) => x !== null)) break;
  }
  assert.ok(cruzou.every((x) => x !== null), 'todos cruzaram a linha');
  const headways = cruzou.slice(1).map((x, i) => x - cruzou[i]);
  const medio = headways.reduce((a, b) => a + b, 0) / headways.length;
  console.log(`   cruzou ${cruzou.map((x) => x.toFixed(2)).join('/')} headways ${headways.map((x) => x.toFixed(2)).join('/')} medio ${medio.toFixed(2)}s minGap ${minGap.toFixed(2)}m`);
  assert.ok(medio < 2.1 && medio > 1.6, `headway medio ${medio.toFixed(2)}`);
  assert.ok(minGap >= 2.19, `minGap bumper ${minGap.toFixed(2)} (nao encosta)`);
  assert.equal(sim.metrics.overlaps, 0);
});

teste('seguimento a 5 m/s: equilibrio gap 4,7 m, headway centro 1,90 s', () => {
  const { sim, lider, seg } = parReta();
  porNaRota(lider, 27); lider.speed = 5;
  porNaRota(seg, 20); seg.speed = 5; // gap bumper inicial 2,2 (perto demais p/ 5 m/s)
  for (let i = 0; i < 20 * 60; i++) sim.update(1 / 60, null);
  const gap = lider.s - seg.s - 4.8;
  console.log(`   gap final ${gap.toFixed(2)}m headway ${((gap + 4.8) / 5).toFixed(2)}s seg ${seg.speed.toFixed(2)} m/s`);
  assert.ok(Math.abs(gap - 4.7) < 0.35, `gap equilibrio ${gap.toFixed(2)} (esperado 2,2+0,5*5)`);
  assert.ok(Math.abs(seg.speed - 5) < 0.05);
});

teste('lider para: seguidor para atras com gap parado 2,2 m, sem encostar', () => {
  const { sim, lider, seg } = parReta();
  porNaRota(lider, 27); lider.speed = 5;
  porNaRota(seg, 20); seg.speed = 5;
  for (let i = 0; i < 20 * 60; i++) sim.update(1 / 60, null); // equilibrio
  lider.estadoViagem = 'sem-destino'; lider.speed = 0; // obstaculo parado
  let minGap = Infinity;
  for (let i = 0; i < 10 * 60; i++) { sim.update(1 / 60, null); minGap = Math.min(minGap, lider.s - seg.s - 4.8); }
  const gap = lider.s - seg.s - 4.8;
  console.log(`   gap final ${gap.toFixed(2)}m min ${minGap.toFixed(2)}m seg ${seg.speed.toFixed(3)} m/s`);
  assert.ok(minGap >= 2.19, `minGap ${minGap.toFixed(2)}`);
  assert.ok(Math.abs(gap - 2.2) < 0.05 && seg.speed < 0.01);
});

teste('240 s viagem IA: sem regressao, metricas de headway/fila expostas', () => {
  const sim = novaSim();
  let maxWait = 0;
  for (let i = 0; i < 240 * 60; i++) {
    sim.update(1 / 60, null);
    maxWait = Math.max(maxWait, ...sim.cars.map((c) => c.wait));
  }
  const snap = sim.snapshot();
  const m = snap.metrics;
  console.log(`   metrics ${JSON.stringify(m)} maxWait=${maxWait.toFixed(1)}s fila=${JSON.stringify(snap.fila)}`);
  // Baseline platoon: viagens 29, clearanceWait 35,7, phaseChanges 31,
  // travessias ped 21, maxWait 46,8. Gargalo e fase/ped, nao headway.
  assert.ok(m.viagensConcluidas >= 28, `viagens ${m.viagensConcluidas}`);
  assert.ok(m.clearanceWaitSeconds <= 36, `clearanceWait ${m.clearanceWaitSeconds.toFixed(1)}`);
  assert.ok(m.phaseChanges >= 30, `phaseChanges ${m.phaseChanges}`);
  assert.ok(m.pedestrianCrossings >= 20, `travessias ${m.pedestrianCrossings}`);
  assert.ok(m.headwayDescargaCount >= 4, `descargas medidas ${m.headwayDescargaCount}`);
  assert.ok(m.headwayDescargaMinS < 2.1, `headway min ${m.headwayDescargaMinS?.toFixed(2)}`);
  assert.ok(m.maxQueue <= 4, `maxQueue honesta ${m.maxQueue}`);
  assert.equal(m.overlaps, 0);
  assert.equal(m.redViolations, 0);
});

console.log(`\n${ok}/${ok} testes de headway/fila verdes`);
