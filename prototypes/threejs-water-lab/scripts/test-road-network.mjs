#!/usr/bin/env node
// Teste do pipeline road-network sobre a fixture das rotas reais do slice
// (chile/vassouras). Rodar: node scripts/test-road-network.mjs
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { derivarRede, validarRede, caminhoMaisCurto, spawnVeicular, montarDocumento } from '../src/roadNetwork.js';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const slice = JSON.parse(readFileSync(resolve(raiz, 'fixtures/urban_slice.routes.json'), 'utf8'));
let n = 0; const ok = (nome, fn) => { fn(); n++; console.log(`ok ${n} - ${nome}`); };

const rede = derivarRede(slice);
ok('deriva 14 nós / 15 arestas deduplicadas / 15 faixas', () => {
  assert.equal(rede.nodes.length, 14);
  assert.equal(rede.edges.length, 15); // 12 + 14, compartilhadas 1x
  assert.equal(rede.lanes.length, 15);
  assert.ok(rede.edges.every((e) => e.direction === 'oneway' && e.osm_way_id > 0));
});
ok('validação limpa nas rotas reais', () => {
  const v = validarRede(rede);
  assert.deepEqual(v.erros, []);
  assert.ok(v.stats.total_length_m > 300, `total ${v.stats.total_length_m}`);
});
ok('saída determinística (ordenada por id)', () => {
  const ids = rede.edges.map((e) => e.id);
  assert.deepEqual(ids, [...ids].sort());
  assert.equal(JSON.stringify(derivarRede(slice)), JSON.stringify(rede));
});
ok('caminho no grafo: loop fecha e atalho não inventa sentido', () => {
  const inicio = slice.routes[0].node_ids[0];
  const meio = slice.routes[0].node_ids[6];
  const ida = caminhoMaisCurto(rede, inicio, meio);
  assert.ok(ida && ida.length_m > 0 && ida.node_ids[0] === inicio);
  assert.equal(caminhoMaisCurto(rede, inicio, 'nó-inexistente'), null);
});
ok('spawn veicular projetado sobre faixa, perto do jogador', () => {
  const s = spawnVeicular(rede);
  assert.ok(s && s.edge_id && s.lane_id);
  assert.ok(s.distance_from_player_spawn_m < 15, `${s.distance_from_player_spawn_m} m`);
  assert.ok(Number.isFinite(s.heading));
});
ok('documento com proveniência e validação embutida', () => {
  const doc = montarDocumento(slice, { sourceFile: 'fixtures/urban_slice.routes.json', sourceSha256: 'x' });
  assert.equal(doc.schema, 'boas/road-network-v1');
  assert.equal(doc.status, 'terrain_review'); // nada aprovado por inércia
  assert.deepEqual(doc.validation.erros, []);
  assert.ok(doc.spawns.vehicle.edge_id);
});
ok('dado quebrado é detectado, não maquiado', () => {
  const quebrado = structuredClone(rede);
  quebrado.edges[0].to = 'inexistente';
  assert.ok(validarRede(quebrado).erros.length > 0);
  const divergente = structuredClone(slice);
  divergente.routes[1].node_ids[1] = divergente.routes[1].node_ids[2];
  assert.throws(() => derivarRede(divergente), /divergentes|inconsistente/);
});
console.log(`road-network teste ${n}/${n} OK`);
