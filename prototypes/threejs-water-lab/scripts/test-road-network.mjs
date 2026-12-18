#!/usr/bin/env node
// Teste do pipeline road-network sobre a fixture das rotas reais do slice
// (chile/vassouras). Rodar: node scripts/test-road-network.mjs
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { derivarRede, validarRede, caminhoMaisCurto, spawnVeicular, montarDocumento, gerarRotasIa, gerarViagensIa, planejarRotaIa, resumirRedeRuntime, spawnVeiculoDoDado } from '../src/roadNetwork.js';
import { montarDocumentoRuasNomes } from './gerar-ruas-nomes.mjs';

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
  // Nó compartilhado com posição divergente derivava em silêncio
  // (primeira posição vencia) e validarRede aprovava: a geometria da
  // rota chile contradizia os nós derivados por 100 m sem nomear.
  const noDivergente = structuredClone(slice);
  noDivergente.routes[1].points[0] = [
    noDivergente.routes[1].points[0][0] + 100,
    noDivergente.routes[1].points[0][1],
    noDivergente.routes[1].points[0][2]];
  assert.throws(() => derivarRede(noDivergente),
    /nó .* compartilhado com posições divergentes/);
  assert.deepEqual(validarRede(rede).erros, []); // fixture intacta
});
ok('dado malformado reprova nomeado, sem lancar nem aprovar infinito', () => {
  // >0 sozinho aceitava Infinity (1e999 no JSON) e string coagida:
  // speed da fixture infinita virava velocidade-alvo infinita do carro.
  const mutacoes = [
    (d) => { d.edges[0].speed_m_s = Infinity; },
    (d) => { d.edges[0].speed_m_s = '5'; },
    (d) => { d.edges[0].length_m = Infinity; },
    (d) => { d.routes[0].speed_m_s = Infinity; },
    (d) => { d.routes[0].speed_m_s = true; },
    (d) => { d.nodes[0].position = [0, 0]; },
    (d) => { d.nodes[0].position = 'abc'; },
    (d) => { d.nodes = 'abc'; },
    (d) => { d.edges.push({ ...d.edges[0] }); },
    (d) => { d.nodes.push({ ...d.nodes[0] }); },
    (d) => { d.lanes[0].width_m = Infinity; },
    (d) => { delete d.routes[0].edge_ids; },
    (d) => { d.edges[0] = null; },
    // Finito mas absurdo passava: speed 1e308 virava velocidade-alvo
    // da viagem, length_m 1e308 envenenava o comprimento e coordenada
    // 1e308 fazia a Route lancar rota-invalida:points no boot em vez
    // de cair no fallback. Tetos iguais aos da rede autoral.
    (d) => { d.edges[0].speed_m_s = 1e308; },
    (d) => { d.edges[0].length_m = 1e308; },
    // length_m finito mas mentiroso passava: 0,01 m em aresta real
    // matava toda viagem >= 80 m (fallback sem nomear o dado) e
    // 10 km inflava a viagem declarada p/ 40 km sobre a mesma
    // geometria. Declarado tem de bater com a distancia entre nos.
    (d) => { d.edges.forEach((e) => { e.length_m = 0.01; }); },
    (d) => { d.edges.forEach((e) => { e.length_m = 10000; }); },
    (d) => { d.routes[0].speed_m_s = 1e308; },
    (d) => { d.nodes[0].position = [1e308, 0, 0]; },
    (d) => { d.lanes[0].width_m = 1e308; },
    // signal_group fora do vocabulario veicular passava: typo/123
    // nao achava sinal no UrbanSimulation (route.stop null, carro
    // sem parar no vermelho) e 'ped' arrancava no verde pedonal.
    (d) => { d.edges[0].signal_group = 'mainn'; },
    (d) => { d.edges[0].signal_group = 'ped'; },
    (d) => { d.edges[0].signal_group = 123; },
    (d) => { d.routes[0].signal_group = 'sidee'; },
    (d) => { d.routes[0].signal_group = ''; },
  ];
  for (const mut of mutacoes) {
    const d = structuredClone(rede); mut(d);
    assert.ok(validarRede(d).erros.length > 0);
    assert.equal(resumirRedeRuntime({ ...d, schema: 'boas/road-network-v1' }).loaded, false);
  }
  const infinita = structuredClone(rede);
  infinita.routes.forEach((r) => { r.speed_m_s = Infinity; });
  assert.equal(gerarRotasIa({ ...infinita, schema: 'boas/road-network-v1' }).rotas.length, 0);
  const absurda = structuredClone(rede);
  absurda.nodes.forEach((n) => { n.position = [1e308, 0, 0]; });
  const docAbsurdo = { ...absurda, schema: 'boas/road-network-v1' };
  assert.equal(gerarViagensIa(docAbsurdo, { quantidade: 2 }).viagens.length, 0);
  assert.equal(gerarRotasIa(docAbsurdo).rotas.length, 0);
  const mentiroso = structuredClone(rede);
  mentiroso.edges.forEach((e) => { e.length_m = 0.01; });
  assert.match(validarRede(mentiroso).erros.join(';'), /length_m 0\.01 != distancia entre nos/);
  assert.equal(gerarViagensIa({ ...mentiroso, schema: 'boas/road-network-v1' },
    { quantidade: 2 }).resumo.fonte, 'fallback-tours');
  const grupoQuebrado = structuredClone(rede);
  grupoQuebrado.edges.forEach((e) => { e.signal_group = 'mainn'; });
  assert.match(validarRede(grupoQuebrado).erros.join(';'),
    /signal_group inválido: mainn/);
  assert.equal(gerarViagensIa({ ...grupoQuebrado, schema: 'boas/road-network-v1' },
    { quantidade: 2 }).resumo.fonte, 'fallback-tours');
  const rotaGrupoQuebrado = structuredClone(rede);
  rotaGrupoQuebrado.routes.forEach((r) => { r.signal_group = 'ped'; });
  assert.equal(gerarRotasIa({ ...rotaGrupoQuebrado, schema: 'boas/road-network-v1' })
    .rotas.length, 0);
  // Posição esparsa [x,,z]: every pulava o buraco e a rede aprovava
  // loaded:true com rota IA de y undefined (Route lançava no boot).
  const esparsa = structuredClone(rede);
  esparsa.nodes[0].position = [rede.nodes[0].position[0], , rede.nodes[0].position[2]];
  assert.match(validarRede(esparsa).erros.join(';'), /posição inválida/);
  assert.equal(resumirRedeRuntime({ ...esparsa, schema: 'boas/road-network-v1' }).loaded, false);
  assert.equal(gerarRotasIa({ ...esparsa, schema: 'boas/road-network-v1' }).rotas.length, 0);
  assert.equal(spawnVeiculoDoDado({ spawns: { vehicle: {
    position: [0, , 0], heading: 0, edge_id: 'e', lane_id: 'l',
    distance_from_player_spawn_m: 1 } } }), null);
  assert.ok(spawnVeiculoDoDado({ spawns: { vehicle: {
    position: [0, 0, 0], heading: 0, edge_id: 'e', lane_id: 'l',
    distance_from_player_spawn_m: 1 } } }));
  // direction fora do contrato ('both' mao dupla que o Dijkstra nao
  // honra, typo, null, numero) aprovava loaded:true e o carro dava a
  // volta no loop em vez do reverso declarado. Faixa divergente idem.
  for (const d of ['both', 'bothh', 'BOTH', null, 123]) {
    const dirQuebrada = structuredClone(rede);
    dirQuebrada.edges.forEach((e) => { e.direction = d; });
    assert.match(validarRede(dirQuebrada).erros.join(';'),
      /direction inválido/);
    assert.equal(resumirRedeRuntime(
      { ...dirQuebrada, schema: 'boas/road-network-v1' }).loaded, false);
    assert.equal(gerarViagensIa(
      { ...dirQuebrada, schema: 'boas/road-network-v1' },
      { quantidade: 2 }).resumo.fonte, 'fallback-tours');
  }
  const faixaDivergente = structuredClone(rede);
  faixaDivergente.lanes[0].direction = 'both';
  assert.match(validarRede(faixaDivergente).erros.join(';'),
    /faixa .* direction inválido: both/);
  // Rede vazia passava por vacuidade (sem orfao/desconexao p/
  // reprovar) e o resumo declarava loaded:true sem rotear nada.
  const vazia = { nodes: [], edges: [], lanes: [], routes: [] };
  assert.match(validarRede(vazia).erros.join(';'), /rede sem nós/);
  assert.match(validarRede(vazia).erros.join(';'), /rede sem arestas/);
  assert.match(validarRede(vazia).erros.join(';'), /rede sem faixas/);
  assert.equal(resumirRedeRuntime(
    { ...vazia, schema: 'boas/road-network-v1' }).loaded, false);
  assert.equal(gerarViagensIa(
    { ...vazia, schema: 'boas/road-network-v1' },
    { quantidade: 2 }).resumo.fonte, 'fallback-tours');
  assert.equal(gerarRotasIa(
    { ...vazia, schema: 'boas/road-network-v1' }).rotas.length, 0);
  // null segue legitimo (aresta/rota sem sinal), main/side intactos.
  const semSinal = structuredClone(rede);
  semSinal.edges[0].signal_group = null; semSinal.routes[0].signal_group = null;
  assert.deepEqual(validarRede(semSinal).erros, []);
  assert.deepEqual(validarRede(rede).erros, []); // dado valido intacto
  // Cabecalho fora do contrato aprovava loaded:true: coordinate_space
  // errado/ausente gerava rotas/viagens interpretando as coordenadas
  // como X,Z,-Y (geometria espelhada sem nomear o dado), como os
  // validadores irmaos pedonal/calcada ja reprovavam. Schema idem no
  // gate SSOT, nao so no resumo/geradores.
  for (const cs of ['Y,X,Z', null, 123]) {
    const d = structuredClone(rede); d.coordinate_space = cs;
    assert.match(validarRede(d).erros.join(';'), /coordinate_space deve ser X,Z,-Y/);
    assert.equal(resumirRedeRuntime(d).loaded, false);
    assert.equal(gerarViagensIa(d, { quantidade: 2 }).viagens.length, 0);
    assert.equal(gerarRotasIa(d).rotas.length, 0);
  }
  const semEspaco = structuredClone(rede); delete semEspaco.coordinate_space;
  assert.match(validarRede(semEspaco).erros.join(';'), /coordinate_space/);
  const semSchema = structuredClone(rede); delete semSchema.schema;
  assert.match(validarRede(semSchema).erros.join(';'), /schema boas\/road-network-v1 ausente/);
  assert.equal(resumirRedeRuntime(semSchema).loaded, false);
  // Slice sem coordinate_space deriva documento que o gate reprova
  // nomeado (pipeline nao escreve), em vez de rede loaded:true.
  const sliceSemEspaco = structuredClone(slice); delete sliceSemEspaco.coordinate_space;
  assert.match(montarDocumento(sliceSemEspaco).validation.erros.join(';'),
    /coordinate_space deve ser X,Z,-Y/);
  assert.deepEqual(validarRede(rede).erros, []); // valido segue exato
});
ok('quantidade de viagens invalida e fallback declarado, nao sucesso vazio', () => {
  const doc = { ...structuredClone(rede), schema: 'boas/road-network-v1' };
  for (const quantidade of [NaN, 0, -3, 2.5, Infinity, '8']) {
    const r = gerarViagensIa(doc, { quantidade });
    assert.equal(r.viagens.length, 0);
    assert.equal(r.resumo.fonte, 'fallback-tours');
    assert.match(r.resumo.erro, /parametros-viagens-invalidos/);
  }
  assert.ok(gerarViagensIa(doc, { quantidade: 2 }).viagens.length > 0);
});
ok('opções null = padrão declarado na rede viária',()=>{
  assert.deepEqual(derivarRede(slice,null),derivarRede(slice,{}));
  assert.deepEqual(spawnVeicular(rede,null),spawnVeicular(rede,{}));
  assert.deepEqual(montarDocumento(slice,null),montarDocumento(slice,{}));
  assert.deepEqual(gerarRotasIa(rede,null),gerarRotasIa(rede,{}));
  assert.equal(planejarRotaIa(rede,null),null);
});
ok('gerador de nomes reprova via duplicada e dado quebrado', () => {
  const hashes = { graph: '0'.repeat(64), global: '1'.repeat(64) };
  const graph = { status: 'candidate', ways: [
    { osm_way_id: 10, name: ' Rua Certa ', blender_xy: [[0, 0], [10, 0]] },
    { osm_way_id: 11, name: null, blender_xy: [[0, 5], [10, 5]] },
  ] };
  const glob = { id: 'mvp-network', road_network: { lanes: [
    { osm_way_id: 10, points: [[0, 0, 0], [7, 0, 0]] },
    { osm_way_id: 11, points: [[0, 0, -5], [7, 0, -5]] },
  ] } };
  const doc = montarDocumentoRuasNomes(graph, glob, hashes);
  assert.deepEqual(doc.nomes, { 10: 'Rua Certa' });
  assert.deepEqual(doc.counts, { lanes: 2, viasAutorais: 2, viasNomeadas: 1, viasSemNome: 1 });
  assert.equal(doc.approved, false);
  // A última cópia vencia no Map e lavava nome/geometria da primeira.
  const duplicado = structuredClone(graph);
  duplicado.ways.push({ osm_way_id: 10, name: 'Rua Lavada', blender_xy: [[0, 0], [10, 0]] });
  assert.throws(() => montarDocumentoRuasNomes(duplicado, glob, hashes),
    /osm_way_id duplicado: 10/);
  const quebrados = [
    [{ ...graph, ways: [{ ...graph.ways[0], osm_way_id: '10' }] }, glob],
    [{ ...graph, ways: [{ ...graph.ways[0], name: 10 }] }, glob],
    [{ ...graph, ways: [{ ...graph.ways[0], blender_xy: [[0, 0], [1e308, 0]] }] }, glob],
    [graph, { ...glob, road_network: { lanes: [] } }],
    [graph, { ...glob, road_network: { lanes: [{ osm_way_id: 10, points: [[0, 0]] }] } }],
    [graph, { ...glob, road_network: { lanes: [{ osm_way_id: true, points: [[0, 0, 0], [1, 0, 0]] }] } }],
  ];
  for (const [g, a] of quebrados) {
    assert.throws(() => montarDocumentoRuasNomes(g, a, hashes), /ruas-nomes:/);
  }
  assert.throws(() => montarDocumentoRuasNomes(graph, glob, { graph: 'x', global: hashes.global }),
    /sha256/);
});
ok('CLI road-network reprova duplicada e argumento quebrado sem escrever', () => {
  const ler = readFileSync;
  const dir = mkdtempSync(join(tmpdir(), 'boas-road-network-'));
  const cli = resolve(raiz, 'scripts/generate-road-network.mjs');
  const rodar = (args) => spawnSync(process.execPath, [cli, ...args],
    { encoding: 'utf8', cwd: raiz });
  const entrada = join(dir, 'slice.json');
  const saida = join(dir, 'out.json');
  writeFileSync(saida, 'sentinela\n');
  // Chave duplicada: a última (39) vencia no JSON.parse cru, rc 0.
  const texto = ler(resolve(raiz, 'fixtures/urban_slice.routes.json'), 'utf8')
    .replace(/"speed_m_s":\s*[\d.]+/, '"speed_m_s": 5, "speed_m_s": 39');
  writeFileSync(entrada, texto);
  let r = rodar(['--input', entrada, '--output', saida]);
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /duplicad/i);
  assert.equal(ler(saida, 'utf8'), 'sentinela\n');
  // "--chek" escrevia em vez de conferir; "--input" sem valor caía
  // no padrão e regravava a saída versionada.
  for (const args of [['--chek', '--output', saida], ['--input'],
    ['--output', saida, '--output', saida], ['--check', '--check']]) {
    r = rodar(args);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.equal(ler(saida, 'utf8'), 'sentinela\n');
  }
  // Válido segue gerando e o --check confere o mesmo byte.
  writeFileSync(entrada, ler(resolve(raiz, 'fixtures/urban_slice.routes.json')));
  r = rodar(['--input', entrada, '--output', saida]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  r = rodar(['--check', '--input', entrada, '--output', saida]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
console.log(`road-network teste ${n}/${n} OK`);
