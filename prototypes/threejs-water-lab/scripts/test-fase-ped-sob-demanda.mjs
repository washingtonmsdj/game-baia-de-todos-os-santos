// Fase ped sob demanda (actuated): sem demanda a fase ped + limpeza
// pedonal sao puladas (15 s/ciclo); demanda de NPC esperando/aproximando
// ou do jogador junto a travessia chama a fase (latch com expiracao);
// verde ped com travessia vazia termina cedo (gap-out) sem afrouxar o
// clearance. Baseline tempo fixo: 48 s de fase ped em 240 s mesmo sem
// nenhum pedestre, 31 viagens, espera maxima do carro 37,3 s.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gerarViagensIa, planejarProximaViagemIa } from '../src/roadNetwork.js';
import { UrbanSimulation } from '../src/simulation/urban.js';

const rede = JSON.parse(readFileSync(new URL('../public/data/road-network.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(readFileSync(new URL('../fixtures/urban_slice.routes.json', import.meta.url), 'utf8'));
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
const novaSim = (extra = {}, signalGate = null) => new UrbanSimulation({
  signals: rede.signals, junction: rede.junction,
  crossing: { points: rede.crossings[0].points },
  phases: fasesReais, routes: fixture.routes, viagens,
  planejarProximaViagem: ({ carId, origem, sequencia }) => planejarProximaViagemIa(rede, { carId, origem, sequencia }),
  ...extra,
},{comprimento:4.8,largura:2.05}, null, signalGate);
const semPedestres = (sim) => sim.pedestrians.forEach((p) => { p.wait = 1e9; });
// Deixa a sim na limpeza imediatamente anterior a fase ped, vencida.
const naPortaDoPed = (sim) => {
  sim.phaseIndex = 5; sim.phaseTime = fasesReais[5].seconds;
  sim.cars.forEach((c) => { c.p = [500, 0, 500]; }); // clearance livre p/ isolar a decisao
};
let ok = 0;
const teste = (nome, fn) => { fn(); ok++; console.log(`ok ${ok} - ${nome}`); };

teste('sem demanda: pula fase ped + limpeza pedonal (15 s) e vai ao main', () => {
  const sim = novaSim(); semPedestres(sim); naPortaDoPed(sim);
  sim.update(0.01, null);
  assert.equal(sim.phase.group, 'main');
  assert.equal(sim.metrics.pedPhaseSkips, 1);
  assert.equal(sim.metrics.pedPhaseSkippedSeconds, 15);
  assert.equal(sim.snapshot().pedDemand.demanda, false);
});

teste('NPC esperando o sinal chama a fase: nao pula', () => {
  const sim = novaSim(); semPedestres(sim);
  sim.pedestrians[0].wait = 0; sim.pedestrians[0].estado = 'aguardando-sinal';
  naPortaDoPed(sim);
  sim.update(0.01, null);
  assert.equal(sim.phase.group, 'ped');
  assert.equal(sim.metrics.pedPhaseSkips, 0);
});

teste('jogador junto a travessia chama a fase; longe, nao', () => {
  const perto = novaSim(); semPedestres(perto); naPortaDoPed(perto);
  perto.update(0.01, rede.crossings[0].points[0].slice());
  assert.equal(perto.phase.group, 'ped');
  assert.equal(perto.snapshot().pedDemand.jogador, true);
  const longe = novaSim(); semPedestres(longe); naPortaDoPed(longe);
  longe.update(0.01, [500, 0, 500]);
  assert.equal(longe.phase.group, 'main');
  assert.equal(longe.metrics.pedPhaseSkips, 1);
});

teste('chamada latched expira se a demanda some por >5 s', () => {
  const sim = novaSim(); semPedestres(sim);
  sim.phaseIndex = 0; sim.phaseTime = 0;
  sim.update(0.01, rede.crossings[0].points[0].slice());
  assert.equal(sim.snapshot().pedDemand.chamada, true);
  for (let i = 0; i < 6 * 60; i++) sim.update(1 / 60, [500, 0, 500]);
  assert.equal(sim.snapshot().pedDemand.chamada, false);
  assert.equal(sim.metrics.pedCallExpiradas, 1);
});

teste('gap-out: verde ped vazio termina cedo, limpeza pedonal roda', () => {
  const sim = novaSim(); semPedestres(sim);
  sim.phaseIndex = 6; sim.phaseTime = 5;
  for (let i = 0; i < 5 * 60 && sim.phase.group === 'ped'; i++) sim.update(1 / 60, null);
  assert.equal(sim.phase.group, 'allRed');
  assert.equal(sim.metrics.pedPhaseGapOuts, 1);
  assert.ok(sim.metrics.pedPhaseSavedSeconds > 0, `economizou ${sim.metrics.pedPhaseSavedSeconds.toFixed(1)}s`);
});

teste('gap-out nao corta com pedestre cruzando', () => {
  const sim = novaSim(); semPedestres(sim);
  sim.phaseIndex = 6; sim.phaseTime = 5;
  for (let i = 0; i < 3 * 60; i++) {
    sim.pedestrians[0].wait = 0; sim.pedestrians[0].crossing = true; sim.pedestrians[0].estado = 'andando';
    sim.update(1 / 60, null);
  }
  assert.equal(sim.phase.group, 'ped');
  assert.equal(sim.metrics.pedPhaseGapOuts, 0);
});

teste('gate do dado reprovando a fase ped: pula e declara gateOk=false', () => {
  const sim = novaSim({}, { fonte: 'signal-nodes', pedPhaseOk: false, resumo: { fonte: 'signal-nodes', ped_phase_ok: false } });
  semPedestres(sim);
  sim.pedestrians[0].wait = 0; sim.pedestrians[0].estado = 'aguardando-sinal';
  naPortaDoPed(sim);
  sim.update(0.01, null);
  assert.equal(sim.phase.group, 'main');
  assert.equal(sim.snapshot().pedDemand.gateOk, false);
});

teste('tempo fixo (pedSobDemanda:false) nao pula: fallback A/B intacto', () => {
  const sim = novaSim({ pedSobDemanda: false }); semPedestres(sim); naPortaDoPed(sim);
  sim.update(0.01, null);
  assert.equal(sim.phase.group, 'ped');
  assert.equal(sim.metrics.pedPhaseSkips, 0);
});

teste("flag sob demanda coagida ('false'/1/[]) nao liga o actuated", () => {
  for (const v of ['false', 1, []]) {
    const sim = novaSim({ pedSobDemanda: v, veiculoSobDemanda: v,
      veiculoSkipSemDemanda: v, veiculoEsperaMaxSoVazio: v,
      veiculoEsperaMaxS: v, veiculoEsperaMaxPedS: v });
    assert.equal(sim.pedSobDemanda, false);
    assert.equal(sim.veiculoSobDemanda, false);
    assert.equal(sim.veiculoSkipSemDemanda, false);
    assert.equal(sim.veiculoEsperaMaxSoVazio, false);
    // Limiar invalido volta ao padrao declarado, nao coage
    // (1 e limiar numerico valido de 1 s, nao flag).
    assert.equal(sim.veiculoEsperaMaxS, v === 1 ? 1 : 30);
    assert.equal(sim.veiculoEsperaMaxPedS, v === 1 ? 1 : 30);
    semPedestres(sim); naPortaDoPed(sim);
    sim.update(0.01, null);
    assert.equal(sim.phase.group, 'ped');
    assert.equal(sim.metrics.pedPhaseSkips, 0);
  }
  // Omitido/true/null seguem ligando; false desliga a guarda (null)
  // e limiar numerico valido e respeitado.
  for (const v of [undefined, true, null])
    assert.equal(novaSim({ pedSobDemanda: v }).pedSobDemanda, true);
  const guarda = novaSim({ veiculoEsperaMaxS: false, veiculoEsperaMaxPedS: 45 });
  assert.equal(guarda.veiculoEsperaMaxS, null);
  assert.equal(guarda.veiculoEsperaMaxPedS, 45);
});

teste("parametro numerico do actuated coagido ('false'/[]/NaN/-1/true) volta ao padrao", () => {
  for (const v of ['false', [], NaN, -1, true]) {
    const sim = novaSim({ veiculoDetectorM: v, veiculoVerdeMinS: v,
      veiculoGapS: v, veiculoSkipDetectorM: v, veiculoSkipEtaS: v,
      veiculoSkipDetectorPedM: v, veiculoSkipEsperaConflitanteMinS: v });
    assert.equal(sim.veiculoDetectorM, 20, String(v));
    assert.equal(sim.veiculoVerdeMinS, 5, String(v));
    assert.equal(sim.veiculoGapS, 2, String(v));
    assert.equal(sim.veiculoSkipDetectorM, 45, String(v));
    assert.equal(sim.veiculoSkipEtaS, 0, String(v));
    assert.equal(sim.veiculoSkipDetectorPedM, null, String(v));
    assert.equal(sim.veiculoSkipEsperaConflitanteMinS, 0, String(v));
  }
  // Numero finito >=0 e respeitado, inclusive 0 e o detector ped.
  const valido = novaSim({ veiculoDetectorM: 0, veiculoVerdeMinS: 7,
    veiculoGapS: 3, veiculoSkipDetectorM: 60, veiculoSkipEtaS: 4,
    veiculoSkipDetectorPedM: 30, veiculoSkipEsperaConflitanteMinS: 10 });
  assert.equal(valido.veiculoDetectorM, 0);
  assert.equal(valido.veiculoVerdeMinS, 7);
  assert.equal(valido.veiculoGapS, 3);
  assert.equal(valido.veiculoSkipDetectorM, 60);
  assert.equal(valido.veiculoSkipEtaS, 4);
  assert.equal(valido.veiculoSkipDetectorPedM, 30);
  assert.equal(valido.veiculoSkipEsperaConflitanteMinS, 10);
  // Detector invalido nao cega a demanda: carro main a 5 m da linha
  // conta como demanda igual ao padrao (antes gap<'false' era falso
  // e o gap-out cortava o verde com fila na aproximacao).
  const padrao = novaSim(), invalida = novaSim({ veiculoDetectorM: 'false' });
  for (const sim of [padrao, invalida]) {
    const car = sim.cars.find((c) => c.route.signal_group === 'main' && c.route.stop !== null);
    car.s = car.route.stop - 5;
  }
  assert.ok(padrao.demandaVeiculo('main') > 0);
  assert.equal(invalida.demandaVeiculo('main'), padrao.demandaVeiculo('main'));
});

teste('240 s sem pedestre: 0 s de fase ped, mais viagens que o tempo fixo', () => {
  const sim = novaSim(); semPedestres(sim);
  let maxWait = 0, tempoPed = 0;
  for (let i = 0; i < 240 * 60; i++) {
    sim.update(1 / 60, null);
    if (sim.phase.group === 'ped') tempoPed += 1 / 60;
    maxWait = Math.max(maxWait, ...sim.cars.map((c) => c.wait));
  }
  const m = sim.snapshot().metrics;
  console.log(`   sem-pedestre ${JSON.stringify(m)} maxWait=${maxWait.toFixed(1)}s tempoPed=${tempoPed.toFixed(1)}s`);
  assert.equal(tempoPed, 0);
  assert.ok(m.pedPhaseSkips >= 5, `skips ${m.pedPhaseSkips}`);
  assert.ok(m.viagensConcluidas > 31, `viagens ${m.viagensConcluidas} (tempo fixo 31)`);
  assert.ok(maxWait < 37.3, `maxWait ${maxWait.toFixed(1)}s (tempo fixo 37,3)`);
  assert.equal(m.overlaps, 0);
  assert.equal(m.redViolations, 0);
});

teste('240 s com 6 NPCs: demanda sempre servida, sem regressao', () => {
  const sim = novaSim();
  let esperaPedMax = 0; const espera = {};
  for (let i = 0; i < 240 * 60; i++) {
    sim.update(1 / 60, null);
    for (const p of sim.pedestrians) {
      if (p.estado === 'aguardando-sinal') { espera[p.id] = (espera[p.id] ?? 0) + 1 / 60; esperaPedMax = Math.max(esperaPedMax, espera[p.id]); }
      else espera[p.id] = 0;
    }
  }
  const m = sim.snapshot().metrics;
  console.log(`   6-pedestres ${JSON.stringify(m)} esperaPedMax=${esperaPedMax.toFixed(1)}s`);
  assert.equal(m.pedPhaseSkips, 0, 'com demanda nao pula');
  assert.ok(m.pedestrianCrossings >= 22, `travessias ${m.pedestrianCrossings} (tempo fixo 23)`);
  assert.ok(m.viagensConcluidas >= 31, `viagens ${m.viagensConcluidas} (tempo fixo 31)`);
  assert.ok(esperaPedMax <= 40.5, `espera ped max ${esperaPedMax.toFixed(1)}s (tempo fixo 39,8)`);
  assert.equal(m.overlaps, 0);
  assert.equal(m.redViolations, 0);
});

console.log(`${ok}/${ok} testes verdes`);
