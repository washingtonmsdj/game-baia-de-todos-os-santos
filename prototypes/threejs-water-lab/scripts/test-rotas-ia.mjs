// Rotas IA por caminhoMaisCurto: tour da simulacao nasce do grafo dirigido,
// loop do slice vira fixture (inicio/aproximacao/semaforo). Le a rede real
// gerada pelo pipeline; sem rede/caminho, fail-closed declarado.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caminhoMaisCurto, planejarRotaIa, gerarRotasIa } from '../src/roadNetwork.js';
import { UrbanSimulation } from '../src/simulation/urban.js';

const rede = JSON.parse(readFileSync(new URL('../public/data/road-network.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(readFileSync(new URL('../fixtures/urban_slice.routes.json', import.meta.url), 'utf8'));
let ok = 0;
const teste = (nome, fn) => { fn(); ok++; console.log(`ok ${ok} - ${nome}`); };

teste('rede real valida e status terrain_review preservado', () => {
  assert.equal(rede.schema, 'boas/road-network-v1');
  assert.equal(rede.status, 'terrain_review');
  assert.equal(rede.nodes.length, 14);
  assert.equal(rede.edges.length, 15);
});

const { rotas, resumo } = gerarRotasIa(rede, { ordem: fixture.routes.map((r) => r.id) });
teste('gerarRotasIa gera as 2 rotas pelo grafo, na ordem do slice', () => {
  assert.equal(resumo.fonte, 'caminhoMaisCurto');
  assert.equal(resumo.erro, null);
  assert.deepEqual(rotas.map((r) => r.id), fixture.routes.map((r) => r.id));
  assert.ok(rotas.every((r) => r.origem === 'caminhoMaisCurto'));
});

teste('tour IA reproduz as arestas da fixture sem copiar o loop', () => {
  for (const rota of rotas) {
    const f = fixture.routes.find((r) => r.id === rota.id);
    assert.deepEqual(rota.edge_ids, f.edge_ids, rota.id);
    assert.deepEqual(rota.node_ids, f.node_ids, rota.id);
    assert.equal(rota.signal_group, f.signal_group);
    assert.equal(rota.speed_m_s, f.speed_m_s);
    assert.deepEqual(rota.points, f.points, rota.id);
  }
});

teste('main/side preservados pelo grafo dirigido (atalho nao colapsa as rotas)', () => {
  const chile = rotas.find((r) => r.id === 'chile');
  const vassouras = rotas.find((r) => r.id === 'vassouras');
  assert.equal(chile.signal_group, 'main');
  assert.equal(vassouras.signal_group, 'side');
  assert.ok(chile.edge_ids.includes('way-741297294-seg-0'));
  assert.ok(!chile.edge_ids.includes('way-231091558-seg-0'));
  assert.ok(vassouras.edge_ids.includes('way-231091558-seg-0'));
  assert.ok(chile.length_m > vassouras.length_m);
  console.log(`   chile ${chile.length_m} m/${chile.edge_ids.length} arestas · vassouras ${vassouras.length_m} m/${vassouras.edge_ids.length} arestas`);
});

teste('planejarRotaIa origem->destino arbitrario usa o caminho mais curto', () => {
  const direta = planejarRotaIa(rede, { de: '4007759713', para: '34592721' });
  assert.ok(direta);
  assert.equal(direta.node_ids[0], '4007759713');
  assert.equal(direta.node_ids.at(-1), '34592721');
  assert.equal(direta.length_m, caminhoMaisCurto(rede, '4007759713', '34592721').length_m);
  assert.ok(direta.edge_ids.includes('way-231091558-seg-0'), 'atalho lateral e o mais curto');
  const viaChile = planejarRotaIa(rede, { de: '4007759713', para: '34592721', via: ['6939750291'] });
  assert.ok(viaChile.length_m > direta.length_m);
  assert.ok(viaChile.edge_ids.includes('way-741297294-seg-0'));
  assert.ok(!viaChile.edge_ids.includes('way-231091558-seg-0'));
  console.log(`   direta ${direta.length_m} m · via Chile ${viaChile.length_m} m`);
});

teste('sem caminho/no invalido = null, nunca atalho inventado', () => {
  assert.equal(planejarRotaIa(rede, { de: '34592721', para: 'no-inexistente' }), null);
  assert.equal(planejarRotaIa(null, { de: 'a', para: 'b' }), null);
  const quebrada = structuredClone(rede);
  quebrada.edges = quebrada.edges.filter((e) => e.id !== 'way-231091547-seg-3' && e.id !== 'way-231091558-seg-0');
  const r = gerarRotasIa(quebrada);
  assert.equal(r.rotas.length, 0);
  assert.equal(r.resumo.fonte, 'fallback-loops-slice');
  assert.ok(r.resumo.erro);
});

teste('schema errado/rede ausente = fallback declarado', () => {
  for (const entrada of [null, {}, { schema: 'outro' }]) {
    const r = gerarRotasIa(entrada);
    assert.equal(r.rotas.length, 0);
    assert.equal(r.resumo.fonte, 'fallback-loops-slice');
    assert.ok(r.resumo.erro);
  }
});

// Equivalencia de simulacao: mesmas fases/sinais/travessia declarados de
// teste (o slice completo fica no PC), rotas IA x rotas-fixture devem dar
// a mesma circulacao — a troca e de origem do dado, nao de comportamento.
const configBase = {
  signals: rede.signals, junction: rede.junction,
  crossing: { points: rede.crossings[0].points },
  phases: [
    { name: 'main', group: 'main', seconds: 14 },
    { name: 'side', group: 'side', seconds: 12 },
    { name: 'ped', group: 'ped', seconds: 10 },
  ],
};
const rodar = (routes, segundos = 60) => {
  const sim = new UrbanSimulation({ ...configBase, routes },{comprimento:4.8,largura:2.05});
  for (let i = 0; i < segundos * 60; i++) sim.update(1 / 60, null);
  return sim.snapshot();
};
teste('simulacao 60 s com rotas IA = fixture (metricas e carros identicos)', () => {
  const ia = rodar(rotas);
  const fx = rodar(fixture.routes);
  assert.deepEqual(ia.metrics, fx.metrics);
  assert.deepEqual(ia.cars.map((c) => [c.route, +c.s.toFixed(6), c.laps]),
    fx.cars.map((c) => [c.route, +c.s.toFixed(6), c.laps]));
  // Overlaps/vermelho sob fases de teste sao pre-existentes e iguais nos
  // dois lados; o que esta frente prova e nao introduzir diferenca.
  assert.ok(ia.metrics.laps > 0);
  console.log(`   metrics ${JSON.stringify(ia.metrics)}`);
});

console.log(`\n${ok}/8 testes de rotas IA verdes`);
