// Viagem origem->destino da IA: carro nasce numa origem, freia no destino,
// espera e a proxima viagem nasce do destino pelo grafo dirigido — sem
// tour fechado, sem s modular, sem teleporte. Rede real do pipeline.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planejarViagemIa, escolherDestinoIa, planejarProximaViagemIa, gerarViagensIa, gerarRotasIa } from '../src/roadNetwork.js';
import { UrbanSimulation, Route } from '../src/simulation/urban.js';

const rede = JSON.parse(readFileSync(new URL('../public/data/road-network.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(readFileSync(new URL('../fixtures/urban_slice.routes.json', import.meta.url), 'utf8'));
let ok = 0;
const teste = (nome, fn) => { fn(); ok++; console.log(`ok ${ok} - ${nome}`); };

teste('planejarViagemIa gera rota aberta origem->destino pelo grafo', () => {
  const v = planejarViagemIa(rede, { de: '4007759713', para: '34592721' });
  assert.ok(v);
  assert.equal(v.fechada, false);
  assert.equal(v.origem, '4007759713');
  assert.equal(v.destino, '34592721');
  assert.equal(v.node_ids[0], v.origem);
  assert.equal(v.node_ids.at(-1), v.destino);
  assert.ok(v.length_m > 200);
  // Chega ao cruzamento pelo atalho da Vassouras: grupo side.
  assert.equal(v.signal_group, 'side');
  assert.equal(planejarViagemIa(rede, { de: '4007759713', para: 'no-inexistente' }), null);
  assert.equal(planejarViagemIa(rede, { de: '4007759713', para: '4007759713' }), null);
});

teste('viagem que nao cruza o cruzamento nao ganha semaforo inventado', () => {
  const v = planejarViagemIa(rede, { de: '34592721', para: '4007759713' });
  assert.ok(v);
  assert.equal(v.signal_group, null);
  const viaChile = planejarViagemIa(rede, { de: '6939750290', para: '34592721' });
  assert.ok(viaChile.edge_ids.includes('way-741297294-seg-0'));
  assert.equal(viaChile.signal_group, 'main');
});

teste('escolherDestinoIa e deterministico, alcancavel e com distancia minima', () => {
  const a = escolherDestinoIa(rede, { de: '34592721', seed: 42 });
  const b = escolherDestinoIa(rede, { de: '34592721', seed: 42 });
  assert.deepEqual(a, b);
  assert.ok(a.length_m >= 80);
  assert.notEqual(a.para, '34592721');
  assert.equal(escolherDestinoIa(rede, { de: '34592721', seed: 1, minLengthM: 100000 }), null);
  assert.equal(escolherDestinoIa(null, { de: 'x' }), null);
});

const { viagens, resumo } = gerarViagensIa(rede, { quantidade: 8 });
teste('gerarViagensIa gera 8 viagens com origens distintas', () => {
  assert.equal(resumo.fonte, 'viagem-od');
  assert.equal(resumo.erro, null);
  assert.equal(viagens.length, 8);
  assert.equal(new Set(viagens.map((v) => v.origem)).size, 8);
  assert.ok(viagens.every((v) => v.fechada === false && v.length_m >= 80 && v.origem !== v.destino));
  console.log('   ' + viagens.map((v) => `${v.origem}->${v.destino} ${v.length_m}m/${v.signal_group ?? 'sem-sinal'}`).join(' · '));
});

teste('rede invalida = fallback declarado, nenhuma viagem inventada', () => {
  for (const entrada of [null, {}, { schema: 'outro' }]) {
    const r = gerarViagensIa(entrada);
    assert.equal(r.viagens.length, 0);
    assert.equal(r.resumo.fonte, 'fallback-tours');
    assert.ok(r.resumo.erro);
  }
});

teste('Route aberta nao fecha: at() trava nos extremos, ahead() e linear', () => {
  const route = new Route(viagens[0]);
  assert.equal(route.fechada, false);
  assert.deepEqual(route.at(-50).p, route.at(0).p);
  assert.deepEqual(route.at(route.length + 50).p, route.at(route.length).p);
  assert.ok(route.ahead(route.length, 0) < 0);
  assert.ok(Math.abs(route.length - viagens[0].length_m) < 12, `length ${route.length} x plano ${viagens[0].length_m}`);
});

const configBase = {
  signals: rede.signals, junction: rede.junction,
  crossing: { points: rede.crossings[0].points },
  phases: [
    { name: 'main', group: 'main', seconds: 14 },
    { name: 'side', group: 'side', seconds: 12 },
    { name: 'ped', group: 'ped', seconds: 10 },
  ],
};

teste('simulacao em viagem: carros concluem viagens e renascem do destino', () => {
  const sim = new UrbanSimulation({ ...configBase, routes: fixture.routes, viagens,
    planejarProximaViagem: ({ carId, origem, sequencia }) => planejarProximaViagemIa(rede, { carId, origem, sequencia }) },{comprimento:4.8,largura:2.05});
  assert.equal(sim.modoViagem, true);
  const destinosVistos = new Set();
  let saltoMax = 0;
  let anteriores = sim.cars.map((c) => c.p.slice());
  for (let i = 0; i < 240 * 60; i++) {
    sim.update(1 / 60, null);
    sim.cars.forEach((c, j) => {
      const salto = Math.hypot(c.p[0] - anteriores[j][0], c.p[2] - anteriores[j][2]);
      saltoMax = Math.max(saltoMax, salto);
      anteriores[j] = c.p.slice();
      if (c.estadoViagem === 'espera-destino') destinosVistos.add(`${c.id}:${c.viagemSequencia}:${c.route.destino}`);
    });
  }
  const snap = sim.snapshot();
  console.log(`   metrics ${JSON.stringify(snap.metrics)}`);
  console.log(`   carros ${snap.cars.map((c) => `#${c.id} ${c.viagem.origem}->${c.viagem.destino} seq${c.viagem.sequencia} concluidas${c.viagem.concluidas} ${c.viagem.estado}`).join(' · ')}`);
  assert.ok(snap.metrics.viagensConcluidas >= 8, `viagens concluidas ${snap.metrics.viagensConcluidas}`);
  assert.equal(snap.metrics.viagensSemDestino, 0);
  assert.equal(snap.metrics.laps, 0);
  assert.ok(snap.cars.every((c) => c.viagem && c.viagem.estado !== 'sem-destino'));
  assert.ok(saltoMax < 1, `sem teleporte: salto maximo por frame ${saltoMax.toFixed(3)} m`);
});

teste('sem planejador de proxima viagem: para no destino e declara sem-destino', () => {
  const curta = [planejarViagemIa(rede, { de: '6939750290', para: '6939750291', id: 'viagem-teste' })];
  const sim = new UrbanSimulation({ ...configBase, routes: fixture.routes, viagens: curta },{comprimento:4.8,largura:2.05});
  for (let i = 0; i < 120 * 60; i++) sim.update(1 / 60, null);
  const snap = sim.snapshot();
  assert.ok(snap.metrics.viagensConcluidas >= 1);
  assert.ok(snap.metrics.viagensSemDestino >= 1);
  assert.ok(snap.cars.some((c) => c.viagem.estado === 'sem-destino' && c.speed === 0));
});

teste('tour fechado nao regride: rotas IA x fixture identicas em 60 s', () => {
  const { rotas } = gerarRotasIa(rede, { ordem: fixture.routes.map((r) => r.id) });
  const rodar = (routes) => {
    const sim = new UrbanSimulation({ ...configBase, routes },{comprimento:4.8,largura:2.05});
    for (let i = 0; i < 60 * 60; i++) sim.update(1 / 60, null);
    return sim.snapshot();
  };
  const ia = rodar(rotas);
  const fx = rodar(fixture.routes);
  assert.equal(ia.modoViagem, false);
  assert.deepEqual(ia.metrics, fx.metrics);
  assert.deepEqual(ia.cars.map((c) => [c.route, +c.s.toFixed(6), c.laps]),
    fx.cars.map((c) => [c.route, +c.s.toFixed(6), c.laps]));
  assert.ok(ia.metrics.laps > 0);
});

teste('opções null = padrão declarado nos planejadores IA', () => {
  assert.equal(planejarViagemIa(rede, null), null);
  assert.equal(escolherDestinoIa(rede, null), null);
  assert.equal(planejarProximaViagemIa(rede, null), null);
  assert.deepEqual(gerarViagensIa(rede, null), gerarViagensIa(rede, {}));
  assert.deepEqual(gerarRotasIa(rede, null), gerarRotasIa(rede, {}));
});

console.log(`\n${ok}/${ok} testes de viagem origem->destino IA verdes`);
