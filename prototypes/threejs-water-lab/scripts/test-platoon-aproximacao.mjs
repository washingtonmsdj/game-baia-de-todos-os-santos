// Platoon da mesma aproximacao: seguidor entra atras do lider no verde
// mantendo headway; outra perna continua parando; seguidor que nao passou
// da linha quando o verde acaba sai do platoon e para. Anti-bloqueio da
// caixa: fila parada a frente nao deixa entrar no raio de conflito para
// ficar preso dentro (deadlock medido em t=222 s na viagem IA).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gerarViagensIa, planejarProximaViagemIa } from '../src/roadNetwork.js';
import { UrbanSimulation } from '../src/simulation/urban.js';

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
const isolar = (sim, manter) => {
  sim.cars.forEach((c) => { if (!manter.includes(c)) { c.estadoViagem = 'sem-destino'; c.p = [1000 + c.id * 20, 0, 1000]; c.speed = 0; } });
  sim.pedestrians.forEach((p) => { p.wait = 999; p.crossing = false; });
};
const porGrupo = (sim, grupo) => sim.cars.find((c) => c.route.signal_group === grupo && c.route.stop !== null);
const porNaRota = (car, s) => { car.s = s; Object.assign(car, car.route.at(s)); };

teste('seguidor da mesma aproximacao entra atras do lider; outra perna para', () => {
  const sim = novaSim();
  const lider = porGrupo(sim, 'main');
  const seguidor = sim.cars.find((c) => c !== lider);
  seguidor.route = sim.prepararRota(viagens[lider.id]);
  const outraPerna = porGrupo(sim, 'side');
  isolar(sim, [lider, seguidor, outraPerna]);
  lider.wait = 10; seguidor.wait = 5;
  porNaRota(lider, lider.route.stop - 2); lider.speed = 0;
  porNaRota(seguidor, seguidor.route.stop - 9.5); seguidor.speed = 0;
  porNaRota(outraPerna, outraPerna.route.stop - 2); outraPerna.speed = 0;
  sim.phaseIndex = 0; sim.phaseTime = 0; // verde main
  sim.update(1 / 60, null);
  const snap = sim.snapshot();
  assert.equal(snap.platoon.leader, lider.id);
  assert.deepEqual(snap.platoon.members, [lider.id, seguidor.id], 'platoon = lider + seguidor da mesma aproximacao');
  assert.equal(outraPerna.platoonRole, null, 'outra perna fora do platoon');
  for (let i = 0; i < 12 * 60 && !seguidor.entered; i++) sim.update(1 / 60, null);
  assert.equal(seguidor.entered, true, 'seguidor entrou no cruzamento atras do lider');
  assert.ok(sim.metrics.platoonFollowersEntered >= 1);
  assert.equal(sim.passouParada(outraPerna), false, 'outra perna segue antes da linha');
  assert.equal(sim.metrics.overlaps, 0);
});

teste('verde acaba antes da linha: seguidor sai do platoon e para', () => {
  const sim = novaSim();
  const lider = porGrupo(sim, 'main');
  const seguidor = sim.cars.find((c) => c !== lider);
  seguidor.route = sim.prepararRota(viagens[lider.id]);
  isolar(sim, [lider, seguidor]);
  lider.wait = 10; seguidor.wait = 5;
  porNaRota(lider, lider.route.stop - 2); lider.speed = 0;
  porNaRota(seguidor, seguidor.route.stop - 9.5); seguidor.speed = 0;
  sim.phaseIndex = 0; sim.phaseTime = 0;
  sim.update(1 / 60, null);
  assert.equal(seguidor.platoonRole, 'follower');
  // Lider ja dentro, verde acaba com o seguidor ainda antes da linha.
  porNaRota(lider, lider.route.stop + 6); lider.entered = true; lider.speed = 5;
  sim.phaseIndex = 1; sim.phaseTime = 0; // amarelo main
  for (let i = 0; i < 5 * 60; i++) sim.update(1 / 60, null);
  assert.equal(seguidor.platoonRole, null, 'seguidor dissolvido do platoon');
  assert.equal(seguidor.entered, false);
  assert.ok(seguidor.s <= seguidor.route.stop + 0.05, `parou na linha (s=${seguidor.s.toFixed(2)} stop=${seguidor.route.stop.toFixed(2)})`);
});

teste('lider admitido no fim do verde nao cruza no vermelho', () => {
  const sim = novaSim();
  const lider = porGrupo(sim, 'main');
  isolar(sim, [lider]);
  lider.wait = 10;
  porNaRota(lider, lider.route.stop - 16); lider.speed = 0;
  sim.phaseIndex = 0; sim.phaseTime = 13.9; // 0,1 s de verde main restante
  sim.update(1 / 60, null);
  assert.equal(sim.snapshot().platoon.leader, lider.id, 'admitido ainda no verde');
  // Fases sem demanda sao puladas e o proximo verde main pode chegar
  // dentro da janela: o que nao pode e passar da linha fora dele.
  let passouForaDoVerde = false, dissolvido = false;
  for (let i = 0; i < 10 * 60; i++) {
    sim.update(1 / 60, null);
    if (lider.platoonRole === null) dissolvido = true;
    if (sim.phase.group !== 'main' && lider.s > lider.route.stop + 0.05) passouForaDoVerde = true;
  }
  assert.equal(dissolvido, true, 'lider dissolvido ao perder o verde antes da linha');
  assert.equal(passouForaDoVerde, false, 'nao cruzou a linha fora do verde main');
});

teste('seguidor promovido apos saida do lider nao cruza no vermelho', () => {
  const sim = novaSim();
  const lider = porGrupo(sim, 'main');
  const seguidor = sim.cars.find((c) => c !== lider);
  seguidor.route = sim.prepararRota(viagens[lider.id]);
  isolar(sim, [lider, seguidor]);
  lider.wait = 10; seguidor.wait = 5;
  porNaRota(lider, lider.route.stop - 2); lider.speed = 0;
  porNaRota(seguidor, seguidor.route.stop - 9.5); seguidor.speed = 0;
  sim.phaseIndex = 0; sim.phaseTime = 0;
  sim.update(1 / 60, null);
  assert.equal(seguidor.platoonRole, 'follower');
  // Lider ja saiu do raio do cruzamento e o verde main acabou com o
  // seguidor ainda antes da linha: a promocao a lider nao o isenta.
  porNaRota(lider, lider.route.stop + 30); lider.entered = true; lider.speed = 5;
  sim.phaseIndex = 3; sim.phaseTime = 0; // verde side = vermelho main
  for (let i = 0; i < 5 * 60; i++) sim.update(1 / 60, null);
  assert.equal(seguidor.platoonRole, null, 'promovido dissolvido do platoon');
  assert.equal(seguidor.entered, false);
  assert.ok(seguidor.s <= seguidor.route.stop + 0.05, `parou na linha (s=${seguidor.s.toFixed(2)} stop=${seguidor.route.stop.toFixed(2)})`);
});

teste('anti-bloqueio: fila parada a frente segura antes da caixa', () => {
  const sim = novaSim();
  const carro = porGrupo(sim, 'main');
  const bloqueador = sim.cars.find((c) => c !== carro);
  bloqueador.route = sim.prepararRota(viagens[carro.id]);
  isolar(sim, [carro]);
  bloqueador.estadoViagem = 'sem-destino';
  const seg = carro.route.conflict[0];
  assert.ok(seg, 'rota tem segmento de conflito');
  porNaRota(bloqueador, seg.entry + 10); bloqueador.speed = 0;
  porNaRota(carro, seg.entry - 15); carro.speed = 5;
  sim.phaseIndex = 3; sim.phaseTime = 0; // verde side: main parado de qualquer forma
  for (let i = 0; i < 5 * 60; i++) sim.update(1 / 60, null);
  const dJ = Math.hypot(carro.p[0] - rede.junction[0], carro.p[2] - rede.junction[2]);
  assert.ok(carro.s < seg.entry, `parou antes da caixa (s=${carro.s.toFixed(1)} entry=${seg.entry.toFixed(1)})`);
  assert.ok(dJ > 18, `centro fora do raio de conflito (${dJ.toFixed(1)} m)`);
  assert.equal(sim.junctionOccupied(), false, 'nao segura o clearance do ped');
  // Fila some: avanca ate a linha de parada (segue vermelho para main).
  bloqueador.p = [1000, 0, 1000];
  for (let i = 0; i < 4 * 60; i++) sim.update(1 / 60, null);
  assert.ok(carro.s > seg.entry, 'com a saida livre, entra ate a linha');
  assert.equal(sim.passouParada(carro), false, 'mas nao cruza no vermelho');
});

teste('240 s viagem: platoon descarrega sem custo de clearance', () => {
  const sim = novaSim();
  let maxWait = 0;
  for (let i = 0; i < 240 * 60; i++) {
    sim.update(1 / 60, null);
    maxWait = Math.max(maxWait, ...sim.cars.map((c) => c.wait));
  }
  const m = sim.snapshot().metrics;
  console.log(`   metrics ${JSON.stringify(m)} maxWait=${maxWait.toFixed(1)}s`);
  // Baseline sem platoon (clearance): viagens 27, clearanceWait 35.7 s,
  // phaseChanges 31, maxWait 50.3 s, travessias ped 21.
  assert.ok(m.platoonJoins >= 4, `joins ${m.platoonJoins}`);
  assert.ok(m.platoonMax >= 3, `platoonMax ${m.platoonMax}`);
  assert.ok(m.platoonFollowersEntered >= 4, `seguidores dentro ${m.platoonFollowersEntered}`);
  assert.ok(m.viagensConcluidas >= 28, `viagens ${m.viagensConcluidas} (baseline 27)`);
  assert.ok(m.clearanceWaitSeconds <= 36, `clearanceWait ${m.clearanceWaitSeconds.toFixed(1)} (baseline 35.7)`);
  assert.ok(m.phaseChanges >= 30, `phaseChanges ${m.phaseChanges}`);
  assert.ok(maxWait < 50.3, `maxWait ${maxWait.toFixed(1)} (baseline 50.3)`);
  assert.equal(m.overlaps, 0);
  assert.equal(m.redViolations, 0);
});

console.log(`\n${ok}/${ok} testes de platoon da aproximacao verdes`);
