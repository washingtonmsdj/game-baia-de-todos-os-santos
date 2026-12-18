// Props na rede autoral + minimapa/bussola rede inteira (agente 3 rodada 2).
import assert from 'node:assert/strict';
import { authoredSidewalkPlacements } from '../src/visualLife.js';
import { extrairRedeAutoral, criarMinimapaCorredor, janelaZoom, estadoMinimapa, ruaMaisProxima } from '../src/minimapaCorredor.js';
import { readFileSync } from 'node:fs';
import { criarBussolaMarcos, estadoBussola } from '../src/bussolaMarcos.js';
import { criarObjetivoTutorial } from '../src/objetivoTutorial.js';

// Faixa de calcada x[-60,60] z[10,16] y=50; pista z[-6,8]; rampa x[-4,4]
// z[8,16]; predio candidato cobrindo x[30,44] z[9,17].
const quad = (x0, x1, z0, z1, y) => ({
  positions: [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], indices: [0, 1, 2, 0, 2, 3] });
const segmentos = [];
for (let x = -60; x < 60; x += 10) segmentos.push({ layer: 'visual', role: 'sidewalk', ...quad(x, x + 10, 10, 16, 50) });
const doc = { id: 'teste', meshes: [
  ...segmentos,
  { layer: 'visual', role: 'carriageway', ...quad(-60, 60, -6, 8, 49.85) },
  { layer: 'visual', role: 'ramp', ...quad(-4, 4, 8, 16, 50) },
], building_collision: { obstacles: [
  { bounds: [[30, 50, 9], [44, 62, 17]], name: 'predio-teste' }] } };
const r1 = authoredSidewalkPlacements(doc);
const r2 = authoredSidewalkPlacements(doc);
assert.ok(r1.stats.aceitos >= 3, `aceitos=${r1.stats.aceitos}`);
assert.deepEqual(r1.placements, r2.placements, 'deterministico');
const todos = [...r1.placements.trees, ...r1.placements.lamps, ...r1.placements.planters];
for (const p of todos) {
  assert.ok(p.z >= 10 && p.z <= 16 && Math.abs(p.y - 50) < 0.01, `fora da calcada ${JSON.stringify(p)}`);
  assert.ok(!(p.x >= -4 && p.x <= 4), `em rampa ${p.x}`);
  assert.ok(!(p.x >= 29.4 && p.x <= 44.6), `em predio ${p.x}`);
  assert.ok(p.z - 8 >= 1.0, `perto da pista z=${p.z}`);
}
assert.equal(authoredSidewalkPlacements({ meshes: [] }), null, 'sem calcada = null');
// Fronteira building_collision: bounds finito gigante indexava
// bilhoes de celulas da grade e travava a criacao da vida visual
// (sem excecao). A grade so indexa a area das calcadas, mas o
// teste ponto-dentro segue nos bounds inteiros: pegada enorme
// cobrindo tudo continua rejeitando prop e balizador.
const rPredioGigante = authoredSidewalkPlacements({ ...doc,
  building_collision: { obstacles: [
    { bounds: [[-10000000, 0, -10000000], [10000000, 100, 10000000]] }] } });
assert.equal(rPredioGigante.stats.aceitos, 0, 'predio gigante aceitou prop');
assert.equal(rPredioGigante.placements.bollards.length, 0,
  'predio gigante aceitou balizador');
assert.ok(rPredioGigante.stats.emPredio > 0, 'rejeicao por predio nao declarada');
// obstacles nao-lista lancava no forEach; bounds string/esparso/
// invertido entrava cru. Tudo cai p/ sem obstaculo, placements sãos.
for (const obstacles of [42, 'x', { a: 1 },
  [{ bounds: [['30', 50, 9], [44, 62, 17]] }],
  [{ bounds: [[44, 62, 17], [30, 50, 9]] }],
  [{ bounds: [[, ,], [44, 62, 17]] }],
  [null, { bounds: null }]]) {
  const r = authoredSidewalkPlacements({ ...doc,
    building_collision: { obstacles } });
  assert.ok(r.stats.aceitos >= 3,
    `obstacles quebrado derrubou placements: ${JSON.stringify(obstacles)}`);
}
// Streaming do doc só vale pela régua única (streamingAtivoDoc):
// 'false' truthy e true declarado sem controlador/stats declaravam
// parcial e stats() ausente lançava, derrubando a vida visual.
for (const streaming of [{ ativo: 'false' }, { ativo: true },
  { ativo: true, stats: () => ({ residentes: 99 }) }]) {
  const r = authoredSidewalkPlacements({ ...doc, streaming });
  assert.equal(r.stats.parcialStreaming, false, 'streaming sem API nao e parcial');
  assert.equal(r.stats.setoresResidentes, null);
  assert.ok(r.stats.aceitos >= 3, 'placements seguem sem streaming');
}
const streamingValido = (stats) => ({ ativo: true,
  controlador: { registrarHooks() {} }, stats,
  update() {}, ensureReadyAt() {}, prontoEm() {} });
const rParcial = authoredSidewalkPlacements({ ...doc,
  streaming: streamingValido(() => ({ residentes: 7 })) });
assert.equal(rParcial.stats.parcialStreaming, true);
assert.equal(rParcial.stats.setoresResidentes, 7);
for (const stats of [() => { throw new Error('stats quebrou'); },
  () => ({ residentes: -1 }), () => ({ residentes: '7' }), () => null]) {
  const r = authoredSidewalkPlacements({ ...doc, streaming: streamingValido(stats) });
  assert.equal(r.stats.parcialStreaming, true);
  assert.equal(r.stats.setoresResidentes, null, 'residentes ilegivel nao inventa');
}
// Fronteira meshes/decals/navigation: item nulo, lista quebrada,
// zebra sem quad válido e aresta sem kind texto lançavam TypeError
// e derrubavam a vida visual; a fonte quebrada só não gera
// prop/travessia, os placements sãos seguem exatos. spacing fora
// do domínio volta ao padrão (NaN colapsava os candidatos).
for (const docQuebrado of [
  { ...doc, decals: { items: 'lixo' } },
  { ...doc, decals: { items: [null, { kind: 'zebra', quad: [null, null] }] } },
  { ...doc, navigation: { nodes: 'lixo', edges: [null, { kind: 123 },
    { kind: 'crossing_unmarked', from: 'a', to: 'b' }] } },
  { ...doc, meshes: [null, { layer: 'visual', role: 'sidewalk' }, ...doc.meshes] },
]) {
  const r = authoredSidewalkPlacements(docQuebrado);
  assert.deepEqual(r.placements, r1.placements,
    'doc quebrado mudou os placements sãos');
}
assert.equal(authoredSidewalkPlacements({ meshes: 'lixo' }), null,
  'meshes não-lista = sem calcada declarada');
// Proxy revogado/getter hostil na fronteira do doc lançava na
// checagem de tipo crua (Array.isArray/doc.meshes) em vez de a
// fonte quebrada valer ausente: sem calcada provada = null, e
// campo quebrado ao lado da rede sã não muda placement nenhum.
const revogado = (v) => { const r = Proxy.revocable(v, {}); r.revoke();
  return r.proxy; };
assert.equal(authoredSidewalkPlacements({ meshes: revogado([]) }), null,
  'meshes revogado nao e calcada');
assert.equal(authoredSidewalkPlacements(revogado({ meshes: [] })), null,
  'doc revogado nao e calcada');
assert.equal(authoredSidewalkPlacements(
  Object.defineProperty({}, 'meshes', { get() { throw new Error('boom'); } })),
  null, 'getter hostil em meshes nao e calcada');
for (const docQuebrado of [
  { ...doc, meshes: [revogado({}),
    { layer: 'visual', role: 'sidewalk', positions: revogado([]),
      indices: [] }, ...doc.meshes] },
  { ...doc, building_collision: { obstacles: revogado([]) },
    decals: revogado({}), navigation: revogado({}),
    streaming: revogado({}) },
]) {
  const r = authoredSidewalkPlacements(docQuebrado);
  assert.ok(r.stats.aceitos >= 3,
    'campo revogado derrubou os placements sãos');
}
assert.deepEqual(authoredSidewalkPlacements(
  { ...doc, decals: revogado({}), navigation: revogado({}) },
  { focoPontos: revogado([]) }).placements, r1.placements,
  'decals/navigation/foco revogados mudaram os placements sãos');
for (const spacing of [0, -15, Number.NaN, '15']) {
  assert.deepEqual(
    authoredSidewalkPlacements(doc, { spacing }).placements, r1.placements,
    `spacing ${spacing} não caiu no padrão`);
}
// Balizadores: borda calcada z=10 com pista z<=8 abaixo -> fileira em
// z~10,45 com direcao da aresta (ao longo de x, rotacao ~0), fora de
// rampa/predio; borda de fundo z=16 (sem pista) nao gera balizador.
assert.ok(r1.placements.bollards.length >= 3, `balizadores=${r1.placements.bollards.length}`);
for (const b of r1.placements.bollards) {
  assert.ok(Math.abs(b.z - 10.45) < 0.01, `balizador fora da borda z=${b.z}`);
  assert.ok(Math.abs(b.rotation) < 0.01 || Math.abs(Math.abs(b.rotation) - Math.PI) < 0.01,
    `direcao da borda ${b.rotation}`);
  assert.ok(!(b.x >= -4 && b.x <= 4), `balizador em rampa ${b.x}`);
  assert.ok(!(b.x >= 29.4 && b.x <= 44.6), `balizador em predio ${b.x}`);
}
assert.ok(r1.stats.bordasCalcada > 0 && r1.stats.balizadores === r1.placements.bollards.length);
// Braco do poste: pista em z<=8, calcada z[10,16] -> todo poste com
// braco mira -Z (dir=(cos rot,-sin rot), dirZ<-0.3); stats confere.
assert.ok(r1.placements.lamps.length >= 1, `postes=${r1.placements.lamps.length}`);
assert.equal(r1.stats.postesComBraco, r1.placements.lamps.filter((l) => l.braco).length);
assert.ok(r1.stats.postesComBraco >= 1, 'nenhum poste com braco na fixture');
for (const l of r1.placements.lamps.filter((p) => p.braco))
  assert.ok(-Math.sin(l.rotation) < -0.3, `braco nao mira a pista rot=${l.rotation}`);
// Sem pista perto (calcada isolada) = poste simetrico, sem braco.
const docSemPista = { id: 'sem-pista', meshes: segmentos, building_collision: { obstacles: [] } };
const rSem = authoredSidewalkPlacements(docSemPista);
assert.ok(rSem.placements.lamps.every((l) => !l.braco), 'braco sem pista no dado');
assert.equal(rSem.stats.postesComBraco, 0);
// Ceu no pipeline ACES/sRGB (achado lane 6): includes presentes.
const fonteVida = readFileSync(new URL('../src/visualLife.js', import.meta.url), 'utf8');
assert.match(fonteVida, /#include <tonemapping_fragment>/);
assert.match(fonteVida, /#include <colorspace_fragment>/);
// Zoom perto: janela 280m centrada e presa nos bounds; geral intacta.
const boundsRede = { minX: -292, maxX: 550, minZ: -631, maxZ: 294 };
const janela = janelaZoom(boundsRede, 0, 12, 280);
assert.equal(janela.maxX - janela.minX, 280);
assert.ok(janela.minX <= 0 && janela.maxX >= 0 && janela.minZ <= 12 && janela.maxZ >= 12);
const janelaBorda = janelaZoom(boundsRede, -290, 290, 280);
assert.equal(janelaBorda.minX, -292); assert.equal(janelaBorda.maxZ, 294);
assert.ok(r1.stats.emPredio + r1.stats.emRampa + r1.stats.pertoDaPista >= 0);

// Minimapa rede inteira: pontos/bounds do dado, titulo e aria declaram escopo.
const rede = extrairRedeAutoral({ meshes: [
  { layer: 'visual', role: 'carriageway', positions: Array.from({ length: 300 }, (_, i) =>
    [Math.floor(i / 3) * 20 - 500, 50, (i % 3) * 200 - 200]).flat(), indices: [] }] });
assert.ok(rede.pontosRede.length >= 50 && rede.boundsRede.maxX > 400, 'rede extraida');
const elFalso = () => { const filhos = { canvas: null, '[data-minimapa-rotulo]': { textContent: '' },
    '.minimapa-titulo': { innerHTML: '' }, '[data-bussola-rotulo]': { textContent: '' } };
  return { dataset: {}, hidden: false, attrs: {}, filhos,
    querySelector: (s) => filhos[s] ?? null,
    setAttribute(k, v) { this.attrs[k] = v; } }; };
const elMapa = elFalso();
const mapa = criarMinimapaCorredor(elMapa, { config: { spawn: [0, 50, 12], routes: [] },
  authoredDoc: { meshes: [
    { layer: 'visual', role: 'carriageway', positions: Array.from({ length: 300 }, (_, i) =>
      [Math.floor(i / 3) * 20 - 500, 50, (i % 3) * 200 - 200]).flat(), indices: [] }] } });
// Segmentos da rede: conectividade real das arestas entre celulas.
const grade = { meshes: [{ layer: 'visual', role: 'carriageway',
  positions: [], indices: [] }] };
for (let gx = 0; gx < 10; gx++) for (let gz = 0; gz < 10; gz++) {
  const base = grade.meshes[0].positions.length / 3;
  grade.meshes[0].positions.push(gx * 14, 50, gz * 14, gx * 14 + 14, 50, gz * 14,
    gx * 14 + 14, 50, gz * 14 + 14, gx * 14, 50, gz * 14 + 14);
  grade.meshes[0].indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}
const redeGrade = extrairRedeAutoral(grade);
assert.ok(redeGrade.segmentosRede.length >= 50,
  `segmentos=${redeGrade.segmentosRede.length}`);
for (const [a, b] of redeGrade.segmentosRede)
  assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1]) <= 30, 'segmento longo demais');
assert.equal(extrairRedeAutoral({ meshes: [] }).segmentosRede.length, 0);
const est = mapa.update({ jogador: [0, 50, 12], headingRad: 0 });
assert.equal(est.escopo, 'rede-inteira'); assert.ok(est.pontosRede >= 50);
assert.match(elMapa.filhos['.minimapa-titulo'].innerHTML, /Rede inteira/);
assert.match(elMapa.attrs['aria-label'], /Minimapa da rede inteira/);
mapa.toggle();
assert.equal(mapa.snapshot().modoZoom, 'perto');
assert.match(elMapa.filhos['.minimapa-titulo'].innerHTML, /perto de você/);
assert.match(elMapa.attrs['aria-label'], /zoom perto 280m/);
mapa.toggle(); assert.equal(elMapa.hidden, true);
mapa.toggle(); assert.equal(mapa.snapshot().modoZoom, 'geral');
// Objetivo: na vista geral anel (naVista), no perto fora da janela
// vira seta de borda declarada; sem x/z (etapa olhar) nao inventa.
const comObj = mapa.update({ jogador: [0, 50, 12], headingRad: 0,
  objetivo: { x: 400, z: -200, label: 'Junção' } });
assert.equal(comObj.objetivo.naVista, true);
assert.ok(Math.abs(comObj.objetivo.distanciaM - Math.hypot(400, 212)) < 0.01);
assert.equal(elMapa.dataset.objetivo, 'na-vista');
mapa.toggle(); // perto: janela 280m nao alcanca o objetivo
assert.equal(mapa.snapshot().objetivo.naVista, false);
assert.equal(elMapa.dataset.objetivo, 'seta-borda');
assert.match(elMapa.attrs['aria-label'], /objetivo Junção a \d+m \(seta na borda\)/);
mapa.toggle(); mapa.toggle(); // oculto -> geral
const semObj = mapa.update({ jogador: [0, 50, 12], headingRad: 0,
  objetivo: { x: null, z: null, label: null } });
assert.equal(semObj.objetivo, null);
assert.equal(elMapa.dataset.objetivo, 'sem-objetivo');
const elBussola = elFalso();
const bussola = criarBussolaMarcos(elBussola, { corredor: mapa.corredor });
bussola.update({ jogador: [0, 50, 12], headingRad: 0 });
assert.match(elBussola.filhos['[data-bussola-rotulo]'].textContent, /Bússola da rede inteira/);
// Balizadores reforçados perto de travessia: rampa da fixture em
// x[-4,4] z[8,16] e zebra declarada perto de x=40; balizador a <=11 m
// de travessia real ganha travessia=true, longe nao ganha.
const docTrav = { ...doc, decals: { items: [{ kind: 'zebra',
  quad: [[39, 49.9, 6], [41, 49.9, 6], [41, 49.9, 8], [39, 49.9, 8]] }] } };
const rTrav = authoredSidewalkPlacements(docTrav);
assert.ok(rTrav.stats.travessiasDetectadas >= 2,
  `travessias=${rTrav.stats.travessiasDetectadas} fontes=${JSON.stringify(rTrav.stats.fontesTravessia)}`);
assert.ok(rTrav.stats.balizadoresTravessia >= 1,
  `reforcados=${rTrav.stats.balizadoresTravessia}`);
assert.equal(rTrav.stats.balizadoresTravessia,
  rTrav.placements.bollards.filter((b) => b.travessia).length);
for (const b of rTrav.placements.bollards.filter((b) => b.travessia))
  assert.ok(Math.hypot(b.x - 0, b.z - 12) <= 11.5 || Math.hypot(b.x - 40, b.z - 7) <= 11.5,
    `reforcado longe de travessia ${JSON.stringify(b)}`);
assert.ok(rTrav.placements.bollards.some((b) => !b.travessia && Math.abs(b.x) > 25),
  'balizador longe de travessia nao reforca');
// Sem rampa/zebra/nav no dado = nenhuma travessia detectada.
const rSemTrav = authoredSidewalkPlacements({ ...docSemPista,
  meshes: segmentos });
assert.equal(rSemTrav.stats.travessiasDetectadas, 0);
assert.equal(rSemTrav.stats.balizadoresTravessia, 0);

// Nome da rua atual: lanes autorais (osm_way_id) + mapa de nomes do
// road_graph candidato. Via nomeada perto = nome; via sem nome bem
// mais perto = motivo declarado; longe/sem mapa = motivo, sem inventar.
const gradeVias = { meshes: grade.meshes, road_network: { lanes: [
  { osm_way_id: 111, points: [[0, 50, -100], [0, 50, 0], [0, 50, 100]] },
  { osm_way_id: 222, points: [[60, 50, -100], [60, 50, 100]] }] } };
const redeVias = extrairRedeAutoral(gradeVias);
assert.equal(redeVias.vias.length, 2);
assert.equal(ruaMaisProxima(redeVias.vias, { 111: 'Rua Teste Real' }, 2, 12).nome,
  'Rua Teste Real');
assert.equal(ruaMaisProxima(redeVias.vias, { 111: 'Rua Teste Real' }, 58, 12).motivo,
  'via-sem-nome-no-dado');
assert.equal(ruaMaisProxima(redeVias.vias, { 111: 'Rua Teste Real' }, 400, 400).motivo,
  'longe-da-rede');
assert.equal(ruaMaisProxima(redeVias.vias, null, 2, 12).motivo, 'nomes-carregando');
const elRua = elFalso();
const mapaRua = criarMinimapaCorredor(elRua,
  { config: { spawn: [0, 50, 12], routes: [] }, authoredDoc: gradeVias,
    nomesRuas: { nomes: { 111: 'Rua Teste Real' } } });
const estRua = mapaRua.update({ jogador: [2, 50, 12], headingRad: 0 });
assert.equal(estRua.ruaAtual.nome, 'Rua Teste Real');
assert.equal(elRua.dataset.ruaAtual, 'Rua Teste Real');
mapaRua.toggle();
assert.match(elRua.filhos['.minimapa-titulo'].innerHTML, /Perto · Rua Teste Real/);
assert.match(elRua.attrs['aria-label'], /rua atual Rua Teste Real/);
const estSemNome = mapaRua.update({ jogador: [58, 50, 12], headingRad: 0 });
assert.equal(estSemNome.ruaAtual.nome, null);
assert.equal(elRua.dataset.ruaMotivo, 'via-sem-nome-no-dado');
// Par flanqueando a boca da zebra: calcada dos dois lados (z[10,16] e
// z[-16,-10]), pista z[-8,8], zebra x[-1.5,1.5] no centro e eixo de
// travessia da navegacao (0,10)->(0,-10). Cada boca ganha o par em
// x~+-2.05 sobre a calcada; um lado bloqueado por predio = nenhum par.
const segmentosSul = [];
for (let x = -60; x < 60; x += 10)
  segmentosSul.push({ layer: 'visual', role: 'sidewalk', ...quad(x, x + 10, -16, -10, 50) });
const docZebra = { id: 'zebra', meshes: [
  ...segmentos, ...segmentosSul,
  { layer: 'visual', role: 'carriageway', ...quad(-60, 60, -8, 8, 49.85) },
  { layer: 'visual', role: 'ramp', ...quad(-1, 1, 8, 10, 50) },
  { layer: 'visual', role: 'ramp', ...quad(-1, 1, -10, -8, 50) },
], building_collision: { obstacles: [] },
  decals: { items: [{ kind: 'zebra', crossing: 'zebra-teste',
    quad: [[-1.5, 49.9, -0.4], [1.5, 49.9, -0.4], [1.5, 49.9, 0.4], [-1.5, 49.9, 0.4]] }] },
  navigation: { nodes: [
    { id: 'boca-norte', position: [0, 50, 10] },
    { id: 'boca-sul', position: [0, 50, -10] }],
    edges: [{ kind: 'crossing', crossing: 'zebra-teste',
      from: 'boca-norte', to: 'boca-sul' }] } };
const rZebra = authoredSidewalkPlacements(docZebra);
assert.equal(rZebra.stats.bocasZebra, 2, `bocas=${rZebra.stats.bocasZebra}`);
assert.equal(rZebra.stats.bocasZebraConfirmadas, 2,
  `confirmadas=${rZebra.stats.bocasZebraConfirmadas} semPar=${rZebra.stats.bocasZebraSemPar}`);
assert.equal(rZebra.stats.balizadoresBocaZebra, 4,
  `boca=${rZebra.stats.balizadoresBocaZebra}`);
const deBoca = rZebra.placements.bollards.filter((b) => b.bocaZebra);
assert.equal(deBoca.length, 4);
for (const b of deBoca) {
  assert.ok(b.travessia, 'boca tambem e reforcado de travessia');
  assert.ok(Math.abs(Math.abs(b.x) - 2.05) < 1.2, `flanco fora do esperado x=${b.x}`);
  assert.ok(Math.abs(b.z) >= 10 && Math.abs(b.z) <= 16, `boca fora da calcada z=${b.z}`);
}
assert.ok(deBoca.some((b) => b.x > 0 && b.z > 0) && deBoca.some((b) => b.x < 0 && b.z > 0)
  && deBoca.some((b) => b.x > 0 && b.z < 0) && deBoca.some((b) => b.x < 0 && b.z < 0),
  'par dos dois lados nas duas bocas');
// Um lado sem calcada confirmada (predio cobrindo o flanco +x das duas
// bocas) = par nenhum, declarado; nada de meio par inventado.
const docZebraUmLado = { ...docZebra, building_collision: { obstacles: [
  { bounds: [[1.2, 50, 9], [3.4, 62, 17]], name: 'bloqueia-norte' },
  { bounds: [[1.2, 50, -17], [3.4, 62, -9]], name: 'bloqueia-sul' }] } };
const rUmLado = authoredSidewalkPlacements(docZebraUmLado);
assert.equal(rUmLado.stats.bocasZebraConfirmadas, 0,
  `confirmadas=${rUmLado.stats.bocasZebraConfirmadas}`);
assert.equal(rUmLado.stats.bocasZebraSemPar, 2);
assert.equal(rUmLado.stats.balizadoresBocaZebra, 0);
assert.ok(!rUmLado.placements.bollards.some((b) => b.bocaZebra));
// Zebra sem eixo de travessia na navegacao = sem boca inventada.
const rSemEixo = authoredSidewalkPlacements({ ...docZebra, navigation: undefined });
assert.equal(rSemEixo.stats.balizadoresBocaZebra, 0);
assert.equal(rSemEixo.stats.bocasZebraSemPar, 2);
// Zebra com pontos demais no mesmo crossing (listra duplicada/
// corrompida, dentro do teto de contagem das listas): o
// Math.max(...proj) estourava a pilha com RangeError e derrubava
// a vida visual inteira. Min/max por laço: mesmo par confirmado.
const cantosZebra = docZebra.decals.items[0].quad;
const rZebraGrande = authoredSidewalkPlacements({ ...docZebra,
  decals: { items: [{ kind: 'zebra', crossing: 'zebra-teste',
    quad: Array.from({ length: 132000 },
      (_, i) => cantosZebra[i % cantosZebra.length]) }] } });
assert.equal(rZebraGrande.stats.bocasZebraConfirmadas, 2,
  `confirmadas=${rZebraGrande.stats.bocasZebraConfirmadas}`);
assert.equal(rZebraGrande.stats.balizadoresBocaZebra, 4);
// Rua atual na bussola: mesmo nome do minimapa (corredor compartilhado)
// no snapshot/dataset/aria; sem nome, motivo declarado.
const elBussolaRua = elFalso();
const bussolaRua = criarBussolaMarcos(elBussolaRua, { corredor: mapaRua.corredor });
mapaRua.update({ jogador: [2, 50, 12], headingRad: 0 });
const estBussolaRua = bussolaRua.update({ jogador: [2, 50, 12], headingRad: 0 });
assert.equal(estBussolaRua.ruaAtual.nome, 'Rua Teste Real');
assert.equal(elBussolaRua.dataset.ruaAtual, 'Rua Teste Real');
assert.match(elBussolaRua.attrs['aria-label'], /rua atual Rua Teste Real/);
mapaRua.update({ jogador: [58, 50, 12], headingRad: 0 });
const estBussolaSemNome = bussolaRua.update({ jogador: [58, 50, 12], headingRad: 0 });
assert.equal(estBussolaSemNome.ruaAtual.nome, null);
assert.equal(elBussolaRua.dataset.ruaMotivo, 'via-sem-nome-no-dado');
assert.match(elBussolaRua.attrs['aria-label'], /sem nome de rua \(via-sem-nome-no-dado\)/);
// Sem minimapa ter publicado, a bussola calcula das vias+nomes do dado.
const estBussolaDireta = estadoBussola(
  { marcos: [{ id: 'spawn', label: 'Início', x: 0, z: 12 }],
    vias: redeVias.vias, nomesRuas: { 111: 'Rua Teste Real' } },
  { jogador: [2, 50, 12], headingRad: 0 });
assert.equal(estBussolaDireta.ruaAtual.nome, 'Rua Teste Real');
// Par nas bocas SEM zebra (crossing_unmarked): mesma fixture da zebra
// sem decal, aresta unmarked. Par inteiro nas duas bocas, flancos
// sobre a calcada; um lado bloqueado = nenhum par; teto proprio de
// 24 bocas com stride (fora do teto declarado, nao inundar laranja).
const docSemZebra = { ...docZebra, decals: { items: [] },
  navigation: { nodes: docZebra.navigation.nodes,
    edges: [{ kind: 'crossing_unmarked', from: 'boca-norte', to: 'boca-sul' }] } };
const rSemZebra = authoredSidewalkPlacements(docSemZebra);
assert.equal(rSemZebra.stats.arestasSemZebra, 1);
assert.equal(rSemZebra.stats.bocasSemZebra, 2,
  `bocas=${rSemZebra.stats.bocasSemZebra}`);
assert.equal(rSemZebra.stats.bocasSemZebraConfirmadas, 2,
  `confirmadas=${rSemZebra.stats.bocasSemZebraConfirmadas} semPar=${rSemZebra.stats.bocasSemZebraSemPar} motivos=${JSON.stringify(rSemZebra.stats.bocasSemZebraMotivos)}`);
assert.equal(rSemZebra.stats.balizadoresBocaSemZebra, 4);
const deBocaSemZebra = rSemZebra.placements.bollards.filter((b) => b.bocaSemZebra);
assert.equal(deBocaSemZebra.length, 4);
for (const b of deBocaSemZebra) {
  assert.ok(b.travessia, 'boca sem zebra tambem e reforcado');
  assert.ok(Math.abs(b.x) >= 0.9 && Math.abs(b.x) <= 3.0, `flanco x=${b.x}`);
  assert.ok(Math.abs(b.z) >= 10 && Math.abs(b.z) <= 16, `boca fora da calcada z=${b.z}`);
}
assert.ok(deBocaSemZebra.some((b) => b.x > 0 && b.z > 0)
  && deBocaSemZebra.some((b) => b.x < 0 && b.z > 0)
  && deBocaSemZebra.some((b) => b.x > 0 && b.z < 0)
  && deBocaSemZebra.some((b) => b.x < 0 && b.z < 0),
  'par dos dois lados nas duas bocas sem zebra');
// Travessia com zebra perto nao ganha par sem zebra duplicado.
const rComZebraPerto = authoredSidewalkPlacements({ ...docZebra,
  navigation: { nodes: docZebra.navigation.nodes, edges: [
    { kind: 'crossing', crossing: 'zebra-teste', from: 'boca-norte', to: 'boca-sul' },
    { kind: 'crossing_unmarked', from: 'boca-norte', to: 'boca-sul' }] } });
assert.equal(rComZebraPerto.stats.bocasSemZebraComZebra, 1);
assert.equal(rComZebraPerto.stats.balizadoresBocaSemZebra, 0);
// Um lado sem calcada confirmada = par nenhum, declarado.
const rSemZebraUmLado = authoredSidewalkPlacements({ ...docSemZebra,
  building_collision: docZebraUmLado.building_collision });
assert.equal(rSemZebraUmLado.stats.bocasSemZebraConfirmadas, 0,
  `confirmadas=${rSemZebraUmLado.stats.bocasSemZebraConfirmadas}`);
assert.equal(rSemZebraUmLado.stats.bocasSemZebraSemPar, 2);
assert.ok(!rSemZebraUmLado.placements.bollards.some((b) => b.bocaSemZebra));
// Teto proprio: 32 travessias unmarked espacadas = candidatas > 24,
// confirmadas <= 24 e foraDoTeto declarado; balizadores <= 48.
const segLongoN = [], segLongoS = [];
for (let x = -420; x < 420; x += 10) {
  segLongoN.push({ layer: 'visual', role: 'sidewalk', ...quad(x, x + 10, 10, 16, 50) });
  segLongoS.push({ layer: 'visual', role: 'sidewalk', ...quad(x, x + 10, -16, -10, 50) });
}
const nosTeto = [], arestasTeto = [];
for (let i = 0; i < 32; i++) {
  const x = -400 + i * 25;
  nosTeto.push({ id: `n${i}`, position: [x, 50, 10] },
    { id: `s${i}`, position: [x, 50, -10] });
  arestasTeto.push({ kind: 'crossing_unmarked', from: `n${i}`, to: `s${i}` });
}
const rTeto = authoredSidewalkPlacements({ id: 'teto', meshes: [
  ...segLongoN, ...segLongoS,
  { layer: 'visual', role: 'carriageway', ...quad(-420, 420, -8, 8, 49.85) }],
  building_collision: { obstacles: [] },
  navigation: { nodes: nosTeto, edges: arestasTeto } });
assert.ok(rTeto.stats.bocasSemZebraCandidatas > 24,
  `candidatas=${rTeto.stats.bocasSemZebraCandidatas}`);
assert.ok(rTeto.stats.bocasSemZebraConfirmadas <= 24,
  `confirmadas=${rTeto.stats.bocasSemZebraConfirmadas}`);
assert.equal(rTeto.stats.bocasSemZebraForaDoTeto,
  rTeto.stats.bocasSemZebraCandidatas - rTeto.stats.bocasSemZebraConfirmadas);
assert.ok(rTeto.stats.balizadoresBocaSemZebra <= 48,
  `balizadores=${rTeto.stats.balizadoresBocaSemZebra}`);
assert.equal(rTeto.stats.balizadoresBocaSemZebra,
  rTeto.placements.bollards.filter((b) => b.bocaSemZebra).length);
// Rua atual no painel do objetivo: mesmo corredor compartilhado do
// minimapa; nome no snapshot/dataset/aria, sem nome = motivo.
const elObjetivo = () => { const filhos = {
    '[data-objetivo-titulo]': { textContent: '' },
    '[data-objetivo-texto]': { textContent: '' },
    '[data-objetivo-dica]': { textContent: '' },
    '[data-objetivo-barra]': { style: {} } };
  return { dataset: {}, hidden: false, attrs: {}, filhos,
    querySelector: (s) => filhos[s] ?? null,
    setAttribute(k, v) { this.attrs[k] = v; } }; };
const corredorObj = { marcos: [
    { id: 'spawn', label: 'Início', x: 0, z: 12 },
    { id: 'juncao', label: 'Junção', x: 0, z: -40 }],
  ruaAtual: { nome: 'Rua Teste Real', motivo: 'nomeada' } };
const elObj = elObjetivo();
const objetivoRua = criarObjetivoTutorial(elObj,
  { corredor: corredorObj, storage: null });
const estObj = objetivoRua.update({ jogador: [2, 50, 12], headingRad: 0 });
assert.equal(estObj.ruaAtual.nome, 'Rua Teste Real');
assert.equal(elObj.dataset.ruaAtual, 'Rua Teste Real');
assert.match(elObj.attrs['aria-label'], /Rua atual Rua Teste Real/);
corredorObj.ruaAtual = { nome: null, motivo: 'via-sem-nome-no-dado' };
const estObjSemNome = objetivoRua.update({ jogador: [2, 50, 12], headingRad: 0 });
assert.equal(estObjSemNome.ruaAtual.nome, null);
assert.equal(elObj.dataset.ruaMotivo, 'via-sem-nome-no-dado');
assert.match(elObj.attrs['aria-label'], /Sem nome de rua \(via-sem-nome-no-dado\)/);

// Rodada 8: foco do corredor prioriza metade do teto perto do foco,
// metade segue espalhada; sem foco, stride puro (perto=0 declarado).
const docTeto = { id: 'teto', meshes: [
  ...segLongoN, ...segLongoS,
  { layer: 'visual', role: 'carriageway', ...quad(-420, 420, -8, 8, 49.85) }],
  building_collision: { obstacles: [] },
  navigation: { nodes: nosTeto, edges: arestasTeto } };
const rFoco = authoredSidewalkPlacements(docTeto,
  { focoPontos: [[-400, 50, 0]] });
assert.equal(rFoco.stats.focoCorredorPontos, 1);
assert.equal(rFoco.stats.bocasSemZebraPertoCorredor, 12,
  `perto=${rFoco.stats.bocasSemZebraPertoCorredor}`);
assert.equal(rFoco.stats.bocasSemZebraConfirmadas, 24);
assert.ok(rFoco.stats.bocasSemZebraDistFocoMax <= 160,
  `distFocoMax=${rFoco.stats.bocasSemZebraDistFocoMax}`);
const bocaFoco = rFoco.placements.bollards.filter((b) => b.bocaSemZebra);
assert.ok(bocaFoco.some((b) => b.x < -360), 'sem par perto do foco oeste');
assert.ok(bocaFoco.some((b) => b.x > 200), 'metade espalhada sumiu');
const bocaStride = rTeto.placements.bollards.filter((b) => b.bocaSemZebra);
assert.equal(rTeto.stats.bocasSemZebraPertoCorredor, 0);
assert.equal(rTeto.stats.bocasSemZebraDistFocoMax, null);
const pertoDoFoco = (lista) => lista.filter((b) => b.x < -200).length;
assert.ok(pertoDoFoco(bocaFoco) > pertoDoFoco(bocaStride),
  `foco nao priorizou: ${pertoDoFoco(bocaFoco)} vs stride ${pertoDoFoco(bocaStride)}`);
// Foco do corredor com pontos demais (rota longa/duplicada): o
// Math.min(...foco) estourava a pilha igual ao da zebra acima.
// Distância por laço: mesma priorização do foco de 1 ponto.
const rFocoGrande = authoredSidewalkPlacements(docTeto,
  { focoPontos: Array.from({ length: 132000 }, () => [-400, 50, 0]) });
assert.equal(rFocoGrande.stats.focoCorredorPontos, 132000);
assert.equal(rFocoGrande.stats.bocasSemZebraPertoCorredor, 12);
assert.equal(rFocoGrande.stats.bocasSemZebraDistFocoMax,
  rFoco.stats.bocasSemZebraDistFocoMax);
// Clima opt-in declarado (rodada 9): padrao dia, sem fingir hora/clima
// real; crepusculo/nevoa/chuva so por opcao/URL, setClima ao vivo.
assert.match(fonteVida, /CLIMAS_VIDA = CLIMAS; \/\/ reexport do SSOT/);
assert.match(fonteVida, /resolverClima\(clima\)/);
assert.match(fonteVida, /escalaLuzVida\(lightScale\)/);
assert.match(fonteVida, /pruneMolhaveis/);
assert.match(fonteVida, /focoClima/);
assert.match(fonteVida, /update\(dtBruto, foco = null\)/);
assert.match(fonteVida, /focoClima\.x = foco\.x; focoClima\.z = foco\.z/);
assert.match(fonteVida, /setClima\(novo\)/);
assert.match(fonteVida, /chuva\.visible = climaAtual === 'chuva'/);
assert.match(fonteVida, /clima: climaAtual/);
console.log(`test-vida-visual-rede OK aceitos=${r1.stats.aceitos} candidatos=${r1.stats.candidatos} pontosRede=${est.pontosRede} travessias=${rTrav.stats.travessiasDetectadas} reforcados=${rTrav.stats.balizadoresTravessia} bocasZebra=${rZebra.stats.bocasZebraConfirmadas}/${rZebra.stats.bocasZebra} boca=${rZebra.stats.balizadoresBocaZebra} bocasSemZebra=${rSemZebra.stats.bocasSemZebraConfirmadas}/${rSemZebra.stats.bocasSemZebra} teto=${rTeto.stats.bocasSemZebraConfirmadas}/${rTeto.stats.bocasSemZebraCandidatas} foco=${rFoco.stats.bocasSemZebraPertoCorredor}@${rFoco.stats.bocasSemZebraDistFocoMax}m`);

// Rodada 11: copa por trecho, sombra de contato, pocas da chuva.
{
  const { familiaCopaArvore, corCopaArvore, sombrasContatoProps, pocasChuvaProps } =
    await import('../src/visualLife.js');
  // Mesmo trecho (celula 70 m) = mesma familia; tom varia por arvore
  // mas sempre dentro da familia; deterministico.
  const a = { x: 10, y: 50, z: 12 }, b = { x: 28, y: 50, z: 20 };
  assert.equal(familiaCopaArvore(a).nome, familiaCopaArvore(b).nome,
    'trecho nao compartilha familia de copa');
  assert.ok(familiaCopaArvore(a).tons.includes(corCopaArvore(a)));
  assert.equal(corCopaArvore(a), corCopaArvore({ ...a }), 'copa nao deterministica');
  // Tabela SSOT congelada: mutar o retorno de familiaCopaArvore
  // envenenava nome/tons de todo o trecho (tons esvaziado =>
  // corCopaArvore undefined), como MOLHADO_CLIMA antes do freeze.
  const familiaA = familiaCopaArvore(a);
  assert.ok(Object.isFrozen(familiaA) && Object.isFrozen(familiaA.tons),
    'familia de copa mutavel');
  assert.throws(() => { familiaA.nome = 'envenenada'; }, TypeError);
  assert.throws(() => { familiaA.tons.length = 0; }, TypeError);
  assert.ok(familiaCopaArvore(a).tons.includes(corCopaArvore(a)),
    'mutacao do retorno envenenou a copa do trecho');
  // Rede larga usa mais de uma familia (variacao real, nao monocultura).
  const familias = new Set();
  for (let x = -400; x <= 500; x += 37) for (let z = -600; z <= 300; z += 41)
    familias.add(familiaCopaArvore({ x, z }).nome);
  assert.ok(familias.size >= 3, `familias de copa=${[...familias]}`);
  // Sombra: 1 por prop, deslocada p/ +x/+z (oposto ao sol), raio da
  // arvore > poste > balizador, y logo acima do chao do placement.
  const pl = { trees: [{ x: 0, y: 50, z: 0, scale: 1 }],
    lamps: [{ x: 10, y: 50, z: 0 }], planters: [{ x: 20, y: 50, z: 0, scale: 1 }],
    bollards: [{ x: 30, y: 50, z: 0, travessia: true }] };
  const sombras = sombrasContatoProps(pl);
  assert.equal(sombras.length, 4);
  for (const s of sombras) {
    assert.ok(s.x > [0, 10, 20, 30][sombras.indexOf(s)] && s.z > 0,
      `sombra nao deslocada do sol ${JSON.stringify(s)}`);
    assert.ok(Math.abs(s.y - 50.03) < 0.001 && s.raio > 0);
  }
  assert.ok(sombras[0].raio > sombras[1].raio
    && sombras[1].raio > sombras[3].raio, 'raio de sombra sem hierarquia');
  assert.equal(sombrasContatoProps(null).length, 0);
  assert.equal(sombrasContatoProps({}).length, 0);
  // Pocas: subconjunto deterministico de floreira/balizador, teto
  // 140, perto do prop de origem (calcada confirmada), raio saneado.
  const muitos = { planters: [], bollards: [] };
  for (let i = 0; i < 400; i++) muitos.bollards.push({ x: i * 3, y: 50, z: i });
  const pocas = pocasChuvaProps(muitos);
  assert.ok(pocas.length > 0 && pocas.length <= 140, `pocas=${pocas.length}`);
  assert.deepEqual(pocas, pocasChuvaProps(muitos), 'pocas nao deterministicas');
  for (const poca of pocas) {
    assert.ok(poca.raio >= 0.7 && poca.raio <= 1.43, `raio poca ${poca.raio}`);
    assert.ok(Math.abs(poca.y - 50.035) < 0.001);
  }
  assert.equal(pocasChuvaProps(null).length, 0);
  // Fonte: sombra/poca fora do reflexo, pocas so na chuva, snapshot.
  assert.match(fonteVida, /sombras-contato-props/);
  assert.match(fonteVida, /pocas-chuva/);
  assert.match(fonteVida, /boasSemReflexo = true/);
  assert.match(fonteVida, /pocas\.visible = climaAtual === 'chuva'/);
  assert.match(fonteVida, /sombrasContato: sombrasLista\.length/);
  assert.match(fonteVida, /copasFamilias/);
  console.log(`rodada11 OK familias=${[...familias].join('/')} sombras=${sombras.length} pocas=${pocas.length}`);
}

// Rodada 12: brilho molhado do asfalto + sombra de contato de predio.
{
  const THREE = await import('three');
  const { molhadoPorClima, superficieMolhavel, aplicarMolhadoMaterial,
    sombrasPredioContato } = await import('../src/visualLife.js');
  // Chuva molha mais que nevoa/crepusculo; dia nao mexe.
  assert.ok(molhadoPorClima('chuva').roughness < molhadoPorClima('nevoa').roughness);
  assert.ok(molhadoPorClima('nevoa').roughness < molhadoPorClima('dia').roughness);
  assert.equal(molhadoPorClima('dia').escurecer, 0);
  assert.deepEqual(molhadoPorClima('inventado'), molhadoPorClima('dia'),
    'clima invalido nao inventa molhado');
  // Chave herdada do prototipo nao e clima: acesso cru a tabela
  // devolvia a funcao Object e aplicarMolhadoMaterial gravava
  // roughness/cor NaN no material.
  for (const herdado of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.deepEqual(molhadoPorClima(herdado), molhadoPorClima('dia'),
      `clima herdado ${herdado} vazou da tabela de molhado`);
  }
  // So superficie de rua entra; fachada/terreno/agua ficam fora.
  const meshFalso = (name, role = null, matName = '') => ({ isMesh: true, name,
    userData: { role }, material: { name: matName } });
  assert.ok(superficieMolhavel(meshFalso('AUTHORED_STREETS | pista', 'pista')));
  assert.ok(superficieMolhavel(meshFalso('x', 'calcada')));
  assert.ok(superficieMolhavel(meshFalso('rua', null, 'asfalto gasto')));
  assert.ok(!superficieMolhavel(meshFalso('predio', null, 'reboco fachada')));
  assert.ok(!superficieMolhavel(meshFalso('terreno asfalto', null, 'asfalto')));
  assert.ok(!superficieMolhavel({ isMesh: false, name: 'pista' }));
  // Aplicar na chuva baixa roughness/escurece; voltar ao dia restaura.
  const mat = new THREE.MeshStandardMaterial({ color: 0x5b5752, roughness: 0.92 });
  const corOriginal = mat.color.getHex();
  const original = aplicarMolhadoMaterial(mat, 'chuva');
  assert.ok(Math.abs(mat.roughness - 0.92 * 0.42) < 0.001, `roughness chuva=${mat.roughness}`);
  assert.notEqual(mat.color.getHex(), corOriginal, 'chuva nao escureceu');
  aplicarMolhadoMaterial(mat, 'dia', original);
  assert.equal(mat.roughness, 0.92, 'dia nao restaurou roughness');
  assert.equal(mat.color.getHex(), corOriginal, 'dia nao restaurou cor');
  // Original fora do domínio não envenena p/ sempre: roughness
  // NaN/string era capturado cru (chuva e dia seguiam NaN) e cor
  // original não-cor ia ao copy() virando cor NaN. Ilegível cai no
  // padrão declarado/sem escurecer; finito absurdo satura em [0,1].
  for (const roughnessQuebrada of [Number.NaN, '0.5', true, null]) {
    const mQuebrado = new THREE.MeshStandardMaterial(
      { color: 0x5b5752, roughness: roughnessQuebrada });
    const origQuebrado = aplicarMolhadoMaterial(mQuebrado, 'chuva');
    assert.equal(origQuebrado.roughness, 0.9,
      `roughness ${roughnessQuebrada} nao caiu no padrao`);
    assert.ok(Number.isFinite(mQuebrado.roughness), 'chuva gravou roughness NaN');
    aplicarMolhadoMaterial(mQuebrado, 'dia', origQuebrado);
    assert.equal(mQuebrado.roughness, 0.9, 'dia nao restaurou o padrao');
    assert.equal(mQuebrado.color.getHex(), corOriginal,
      'cor valida nao restaurou exata');
  }
  for (const [roughnessAbsurda, saturada] of [[2, 1], [-1, 0], [Infinity, 0.9]]) {
    const mAbsurdo = new THREE.MeshStandardMaterial(
      { color: 0x5b5752, roughness: roughnessAbsurda });
    const origAbsurdo = aplicarMolhadoMaterial(mAbsurdo, 'dia');
    assert.equal(origAbsurdo.roughness, saturada,
      `roughness ${roughnessAbsurda} nao saturou`);
    assert.equal(mAbsurdo.roughness, Math.max(0.16, saturada));
  }
  for (const corQuebrada of ['red', { r: Number.NaN, g: 0, b: 0 }, 42]) {
    const mCor = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    const origCor = aplicarMolhadoMaterial(mCor, 'chuva',
      { roughness: 0.9, color: corQuebrada });
    assert.equal(origCor.color, null, 'cor quebrada virou original');
    assert.equal(mCor.color.getHex(), 0xffffff, 'cor quebrada envenenou o material');
  }
  // Componente finito absurdo satura em [0,1] como o roughness:
  // 1e308/negativo era capturado cru, a chuva gravava 8e307 e o
  // dia restaurava o absurdo p/ sempre.
  for (const [corAbsurda, saturada] of [
    [{ r: 1e308, g: 0.5, b: -50 }, [1, 0.5, 0]],
    [{ r: 2, g: -1, b: 0.25 }, [1, 0, 0.25]],
  ]) {
    const mCorAbsurda = new THREE.MeshStandardMaterial(
      { color: 0xffffff, roughness: 0.9 });
    const origCorAbsurda = aplicarMolhadoMaterial(mCorAbsurda, 'chuva',
      { roughness: 0.9, color: corAbsurda });
    assert.deepEqual(
      [origCorAbsurda.color.r, origCorAbsurda.color.g, origCorAbsurda.color.b],
      saturada, 'componente absurdo nao saturou em [0,1]');
    assert.ok([mCorAbsurda.color.r, mCorAbsurda.color.g, mCorAbsurda.color.b]
      .every((v) => v >= 0 && v <= 1), 'chuva gravou cor fora do dominio');
    aplicarMolhadoMaterial(mCorAbsurda, 'dia', origCorAbsurda);
    assert.deepEqual(
      [mCorAbsurda.color.r, mCorAbsurda.color.g, mCorAbsurda.color.b],
      saturada, 'dia nao restaurou a cor saturada');
  }
  // Material congelado não derruba o setClima dos demais registros.
  const mCongelado = Object.freeze(
    new THREE.MeshStandardMaterial({ color: 0x5b5752, roughness: 0.92 }));
  assert.equal(aplicarMolhadoMaterial(mCongelado, 'chuva').roughness, 0.92);
  // Sombra de predio: pegada deslocada p/ +x/+z, deslocamento pela
  // altura com teto, pegada pequena/baixa fora, teto deterministico.
  const docPredios = { building_collision: { obstacles: [
    { bounds: [[0, 50, 0], [20, 74, 14]],
      vertices: [0, 50, 0, 20, 50, 0, 20, 50, 14, 0, 50, 14] },
    { bounds: [[40, 50, 0], [52, 56, 10]] },
    { bounds: [[70, 50, 0], [72, 52, 2]] },
    { bounds: [[90, 50, 0], [110, 51, 14]] },
  ] } };
  const sombras = sombrasPredioContato(docPredios);
  assert.equal(sombras.total, 2, `elegiveis=${sombras.total}`);
  assert.equal(sombras.lista.length, 2);
  const alta = sombras.lista[0];
  assert.equal(alta.deslocamento, 6, 'deslocamento sem teto');
  assert.ok(alta.centro[0] === 10 && alta.pontos.every(([x, z]) => x > -1 && z > 1),
    'sombra de predio nao deslocada do sol');
  assert.deepEqual(sombrasPredioContato(docPredios), sombras, 'sombra predio nao deterministica');
  assert.equal(sombrasPredioContato(docPredios, { teto: 1 }).lista.length, 1);
  assert.equal(sombrasPredioContato(null).total, 0);
  assert.equal(sombrasPredioContato({}).total, 0);
  // Fronteira do dado candidato: obstacles não-lista lançava no
  // for-of (vida visual inteira caía), bounds string coagido
  // inventava pegada deslocada e pegada/altura absurdas ordenavam
  // na frente das reais roubando o teto; teto Infinity furava o
  // teto declarado. Tudo reprova/fallback nomeado, válido intacto.
  const docObstaculos = (obstacles) => ({ building_collision: { obstacles } });
  for (const quebrado of [42, { a: 1 }, 'x']) {
    assert.equal(sombrasPredioContato(docObstaculos(quebrado)).total, 0,
      `obstacles ${typeof quebrado} nao reprovou`);
  }
  for (const bounds of [
    [['0', '50', '0'], ['20', '74', '14']], // string coagida
    [[0, 50, 0], [40000, 74, 40000]], // pegada de 40 km
    [[0, 50, 0], [20, 1e308, 14]], // altura absurda
    [[0, -1e308, 0], [20, 10, 14]], // baseY absurdo
    [[20, 50, 14], [0, 74, 0]], // bounds invertido
    [[, ,], [20, 74, 14]], // bounds esparso
  ]) {
    assert.equal(sombrasPredioContato(docObstaculos([{ bounds }])).total, 0,
      `bounds quebrado aprovou ${JSON.stringify(bounds)}`);
  }
  // Vértice fora dos bounds/esparso: pegada exata cai no retângulo
  // dos bounds sãos (área 280), sem esticar a sombra p/ 40 km nem
  // ligar vizinhos por cima do buraco.
  for (const vertices of [
    [0, 50, 0, 40000, 50, 0, 40000, 50, 40000, 0, 50, 40000],
    [0, 50, 0, , 50, 0, 20, 50, 14],
  ]) {
    const r = sombrasPredioContato(docObstaculos([
      { bounds: [[0, 50, 0], [20, 74, 14]], vertices }]));
    assert.equal(r.total, 1, 'fallback retangulo sumiu');
    assert.equal(r.lista[0].area, 280, `area inventada ${r.lista[0].area}`);
    assert.deepEqual(r.lista[0].centro, [10, 7]);
  }
  for (const tetoQuebrado of [Infinity, Number.NaN, -1, '1', 2.5]) {
    const r = sombrasPredioContato(docPredios, { teto: tetoQuebrado });
    assert.equal(r.teto, 400, `teto ${tetoQuebrado} nao caiu no padrao`);
    assert.equal(r.lista.length, 2);
  }
  assert.equal(sombrasPredioContato(docPredios, null).total, 2,
    'opcoes null derrubou a sombra de predio');
  // Getter hostil em teto/doc/building_collision/bounds/vertices e
  // lista revogada derrubavam a vida visual inteira, inclusive o
  // prédio são ao lado; bounds mutante era relido entre conferir e
  // deslocar. Ilegível vale padrão/ausente, mutante lido 1×.
  const saoPredio = { bounds: [[0, 50, 0], [20, 74, 14]] };
  const hostil = (chave) => Object.defineProperty({}, chave,
    { get() { throw new Error(`boom-${chave}`); } });
  const rTeto = sombrasPredioContato(docObstaculos([saoPredio]), hostil('teto'));
  assert.equal(rTeto.teto, 400, 'teto hostil nao caiu no padrao');
  assert.equal(rTeto.total, 1, 'teto hostil apagou o predio sao');
  assert.equal(sombrasPredioContato(hostil('building_collision')).total, 0,
    'doc hostil nao valeu ausente');
  assert.equal(sombrasPredioContato(
    { building_collision: hostil('obstacles') }).total, 0,
    'building_collision hostil nao valeu ausente');
  assert.equal(sombrasPredioContato(
    docObstaculos([hostil('bounds'), saoPredio])).total, 1,
    'bounds hostil apagou o predio sao ao lado');
  const boundsIdxHostil = [[0, 50, 0], [20, 74, 14]];
  Object.defineProperty(boundsIdxHostil[0], '0',
    { get() { throw new Error('boom-idx'); } });
  assert.equal(sombrasPredioContato(
    docObstaculos([{ bounds: boundsIdxHostil }, saoPredio])).total, 1,
    'indice hostil de bounds apagou o predio sao ao lado');
  const rVertices = sombrasPredioContato(docObstaculos([
    { bounds: [[0, 50, 0], [20, 74, 14]],
      get vertices() { throw new Error('boom-vertices'); } },
    saoPredio]));
  assert.equal(rVertices.total, 2, 'vertices hostil derrubou a sombra');
  assert.equal(rVertices.lista[0].area, 280,
    'vertices hostil nao caiu no retangulo dos bounds');
  const listaRevogada = Proxy.revocable([saoPredio], {});
  listaRevogada.revoke();
  assert.equal(sombrasPredioContato(docObstaculos(listaRevogada.proxy)).total, 0,
    'obstacles revogado nao valeu ausente');
  // Lista esparsa gigante sem teto fotografava buraco por ~19 s
  // (obstacles) na criação da vida visual: acima do teto do tema
  // vale ilegível — obstacles ausente, vertices no retângulo dos
  // bounds sãos (área 280), sem travar nem inventar pegada.
  const obstaclesGigante = new Array(50_000_000);
  obstaclesGigante[0] = saoPredio;
  assert.equal(sombrasPredioContato(docObstaculos(obstaclesGigante)).total, 0,
    'obstacles gigante nao valeu ilegivel');
  const rVerticesGigante = sombrasPredioContato(docObstaculos([
    { bounds: [[0, 50, 0], [20, 74, 14]],
      vertices: new Array(50_000_000) }]));
  assert.equal(rVerticesGigante.total, 1,
    'vertices gigante derrubou a sombra dos bounds');
  assert.equal(rVerticesGigante.lista[0].area, 280,
    'vertices gigante nao caiu no retangulo dos bounds');
  let leiturasBounds = 0;
  const minMutante = [0, 50, 0];
  Object.defineProperty(minMutante, '0',
    { get() { return leiturasBounds++ ? 9999 : 0; } });
  const rMutante = sombrasPredioContato(
    docObstaculos([{ bounds: [minMutante, [20, 74, 14]] }]));
  assert.equal(leiturasBounds, 1, 'bounds mutante relido');
  assert.equal(rMutante.total, 1, 'bounds mutante nao publicou o conferido');
  assert.deepEqual(rMutante.lista[0].centro, [10, 7]);
  // Fonte: mesh mesclada fora do reflexo, molhado no setClima/snapshot.
  assert.match(fonteVida, /sombras-contato-predios/);
  assert.match(fonteVida, /building_collision-candidate/);
  assert.match(fonteVida, /registrarMolhaveis\(scene, cityObject\)/);
  assert.match(fonteVida, /aplicarMolhadoMaterial\(registro\.material, climaAtual/);
  assert.match(fonteVida, /asfaltoRoughness/);
  console.log(`rodada12 OK molhadoChuva=${molhadoPorClima('chuva').roughness} sombrasPredio=${sombras.lista.length}/${sombras.total}`);
}

// Rodada 13: reflexo de luz no chao molhado (poste com braco +
// balizador de travessia, so na chuva).
{
  const { reflexosMolhadosProps } = await import('../src/visualLife.js');
  const pl = { lamps: [
      { x: 0, y: 50, z: 0, braco: true, rotation: Math.PI / 2 },
      { x: 20, y: 50, z: 0, rotation: 1.1 }],
    bollards: [
      { x: 30, y: 50, z: 5, travessia: true, rotation: 0.3 },
      { x: 40, y: 50, z: 5, rotation: 0 }] };
  const lista = reflexosMolhadosProps(pl);
  assert.equal(lista.length, 2, `reflexos=${lista.length}`);
  const poste = lista.find((r) => r.tipo === 'poste');
  // Braco mira -Z (rotation pi/2): faixa sob a luz, deslocada p/ -Z.
  assert.ok(poste.z < -2 && Math.abs(poste.x) < 0.01, `faixa fora da luz ${JSON.stringify(poste)}`);
  assert.ok(Math.abs(poste.y - 50.045) < 0.001 && poste.alongamento > 4);
  const bal = lista.find((r) => r.tipo === 'balizador-travessia');
  assert.ok(bal.x === 30 && bal.cor !== poste.cor, 'balizador sem cor propria');
  assert.deepEqual(reflexosMolhadosProps(pl), lista, 'reflexo nao deterministico');
  assert.equal(reflexosMolhadosProps(null).length, 0);
  assert.equal(reflexosMolhadosProps({}).length, 0);
  // Placement malformado não lança nem vira matriz NaN: item nulo,
  // lista não-array, coordenada/escala/rotação fora do domínio e
  // braco/travessia coagidos saem; o são ao lado permanece.
  const { sombrasContatoProps, pocasChuvaProps } = await import('../src/visualLife.js');
  const sujo = {
    trees: [null, { x: NaN, y: 50, z: 0 }, { x: 0, y: 50, z: 0, scale: 1e308 },
      { x: 0, y: 50, z: 0, scale: 0 }, { x: 1, y: 50, z: 1, scale: 10 }],
    lamps: { nao: 'lista' },
    planters: [null, { x: 1e308, y: 50, z: 0 }],
    bollards: [{ x: 5, y: 50, z: 5, travessia: 'false' }],
  };
  const sombrasSujas = sombrasContatoProps(sujo);
  assert.equal(sombrasSujas.length, 2, `sombras sujas=${JSON.stringify(sombrasSujas)}`);
  assert.ok(sombrasSujas.every((s) => [s.x, s.y, s.z, s.raio].every(Number.isFinite)));
  assert.equal(pocasChuvaProps({ planters: sujo.planters,
    bollards: [null, { x: 0, y: NaN, z: 0 }] }).length, 0,
    'poca de placement invalido');
  assert.equal(reflexosMolhadosProps({
    lamps: [null, { x: 0, y: 50, z: 0, braco: 'false', rotation: 0 },
      { x: 0, y: 50, z: 0, braco: true, rotation: NaN }],
    bollards: [{ x: 0, y: 50, z: 0, travessia: true, rotation: Infinity }],
  }).length, 0, 'reflexo de placement invalido');
  // Getter hostil/mutante no placement: hostil derrubava sombra/
  // poça/reflexo/copa inteiros (inclusive o são ao lado) e mutante
  // validava x=0 e publicava a sombra em x=1000. Fotografia única
  // protegida: ilegível sai, são fica, mutante lido 1× no validado.
  const { familiaCopaArvore, corCopaArvore } = await import('../src/visualLife.js');
  const hostil = { get x() { throw new Error('boom'); }, y: 50, z: 0, scale: 1 };
  assert.equal(sombrasContatoProps(
    { trees: [hostil, { x: 0, y: 50, z: 0 }] }).length, 1,
  'getter hostil derrubou a sombra do prop sao');
  assert.equal(pocasChuvaProps({ planters: [hostil] }).length, 0);
  assert.equal(reflexosMolhadosProps({ lamps: [
    { get x() { throw new Error('boom'); }, y: 50, z: 0, braco: true, rotation: 0 },
  ] }).length, 0);
  assert.ok(familiaCopaArvore(hostil).tons.includes(corCopaArvore(hostil)),
    'copa de placement hostil lancou ou saiu da familia');
  assert.equal(sombrasContatoProps({
    get trees() { throw new Error('boom'); },
    lamps: [{ x: 0, y: 50, z: 0 }],
  }).length, 1, 'lista hostil derrubou as demais categorias');
  // Lista revogada/índice hostil: Array.isArray/.map crus lançavam
  // e perdiam a categoria sã ao lado; ilegível vale ausente.
  const revogada = Proxy.revocable([], {}); revogada.revoke();
  assert.equal(sombrasContatoProps({ trees: revogada.proxy,
    lamps: [{ x: 0, y: 50, z: 0 }] }).length, 1,
  'lista revogada derrubou a sombra da categoria sa');
  const indiceHostil = [{ x: 0, y: 50, z: 0 }];
  Object.defineProperty(indiceHostil, '1',
    { get() { throw new Error('boom-idx'); } });
  indiceHostil.length = 2;
  assert.equal(sombrasContatoProps({ trees: indiceHostil }).length, 1,
    'indice hostil derrubou o prop sao ao lado');
  assert.equal(pocasChuvaProps({ planters: revogada.proxy }).length, 0);
  assert.equal(reflexosMolhadosProps({ lamps: indiceHostil,
    bollards: [{ x: 0, y: 50, z: 0, travessia: true }] }).length, 1,
  'indice hostil derrubou o reflexo sao ao lado');
  let leiturasX = 0;
  const mutante = { get x() { leiturasX++; return leiturasX === 1 ? 0 : 1000; },
    y: 50, z: 0, scale: 1 };
  const sombraMutante = sombrasContatoProps({ trees: [mutante] });
  assert.equal(leiturasX, 1, 'placement mutante relido');
  assert.ok(sombraMutante[0].x < 1,
    `sombra publicada fora do ponto validado ${sombraMutante[0].x}`);
  // Fonte: 1 InstancedMesh aditivo fora do reflexo planar, so chuva.
  assert.match(fonteVida, /reflexos-molhados-props/);
  assert.match(fonteVida, /AdditiveBlending/);
  assert.match(fonteVida, /reflexosMolhados\.visible = reflexoMolhadoOpacidade\(climaAtual\) > 0/);
  assert.match(fonteVida, /reflexosMolhadosVisiveis/);
  console.log(`rodada13 OK reflexos=${lista.length} posteZ=${poste.z.toFixed(2)}`);
}

// Rodada 14: reflexo no crepusculo fraco opt-in + chuva calibrada.
{
  const { REFLEXO_MOLHADO_OPACIDADE, reflexoMolhadoOpacidade } =
    await import('../src/visualLife.js');
  assert.equal(reflexoMolhadoOpacidade('dia'), 0);
  assert.equal(reflexoMolhadoOpacidade('nevoa'), 0.06); // rodada 15 (era 0 na 14)
  assert.equal(reflexoMolhadoOpacidade('crepusculo'), 0.12);
  assert.equal(reflexoMolhadoOpacidade('chuva'), 0.24);
  assert.ok(reflexoMolhadoOpacidade('chuva') < 0.3, 'chuva nao calibrada p/ baixo');
  assert.equal(reflexoMolhadoOpacidade('crepusculo') * 2,
    reflexoMolhadoOpacidade('chuva'), 'crepusculo nao e metade da chuva');
  assert.equal(reflexoMolhadoOpacidade('inventado'), 0);
  assert.equal(reflexoMolhadoOpacidade(null), 0);
  for (const herdado of ['constructor', '__proto__', 'toString']) {
    assert.equal(reflexoMolhadoOpacidade(herdado), 0,
      `clima herdado ${herdado} vazou como opacidade`);
  }
  assert.deepEqual(Object.keys(REFLEXO_MOLHADO_OPACIDADE).sort(),
    ['chuva', 'crepusculo', 'dia', 'nevoa']);
  // Tabela SSOT exportada é congelada (régua TIERS_CEU): mutação
  // de importador não envenena opacidade/molhado dos próximos
  // setClima — roughness NaN/escurecer absurdo iam crus ao material.
  const { MOLHADO_CLIMA, molhadoPorClima } =
    await import('../src/visualLife.js');
  assert.ok(Object.isFrozen(REFLEXO_MOLHADO_OPACIDADE)
    && Object.isFrozen(MOLHADO_CLIMA)
    && Object.values(MOLHADO_CLIMA).every((v) => Object.isFrozen(v)),
  'tabela de clima molhado mutável');
  assert.throws(() => { REFLEXO_MOLHADO_OPACIDADE.chuva = 1e308; });
  assert.throws(() => { MOLHADO_CLIMA.chuva.roughness = NaN; });
  assert.equal(reflexoMolhadoOpacidade('chuva'), 0.24);
  assert.deepEqual(molhadoPorClima('chuva'),
    { roughness: 0.42, escurecer: 0.2 });
  // Fonte: setClima troca opacidade+visibilidade, snapshot declara.
  assert.match(fonteVida, /reflexosMolhados\.material\.opacity = reflexoMolhadoOpacidade\(climaAtual\)/);
  assert.match(fonteVida, /reflexosMolhadosOpacidade/);
  console.log(`rodada14 OK opacidade crepusculo=${reflexoMolhadoOpacidade('crepusculo')} chuva=${reflexoMolhadoOpacidade('chuva')}`);
}

// Rodada 15: reflexo na nevoa fraco opt-in, calibrado abaixo do
// crepusculo (umidade, nao chuva).
{
  const { reflexoMolhadoOpacidade } = await import('../src/visualLife.js');
  assert.equal(reflexoMolhadoOpacidade('nevoa'), 0.06);
  assert.equal(reflexoMolhadoOpacidade('nevoa') * 2,
    reflexoMolhadoOpacidade('crepusculo'), 'nevoa nao e metade do crepusculo');
  assert.equal(reflexoMolhadoOpacidade('nevoa') * 4,
    reflexoMolhadoOpacidade('chuva'), 'nevoa nao e quarto da chuva');
  assert.ok(reflexoMolhadoOpacidade('nevoa') > 0
    && reflexoMolhadoOpacidade('nevoa') < reflexoMolhadoOpacidade('crepusculo'),
    'nevoa fora da faixa fraca');
  assert.equal(reflexoMolhadoOpacidade('dia'), 0, 'dia ganhou faixa');
  console.log(`rodada15 OK opacidade nevoa=${reflexoMolhadoOpacidade('nevoa')} crepusculo=${reflexoMolhadoOpacidade('crepusculo')} chuva=${reflexoMolhadoOpacidade('chuva')}`);
}

// Onda 12: críticos novos vida visual — dt inválido não envenena,
// domo do céu segue o foco, dispose restaura cena e é idempotente.
{
  const THREE = await import('three');
  const { createVisualLife } = await import('../src/visualLife.js');
  const scene = new THREE.Scene();
  const fundoAntes = new THREE.Color(0x112233);
  scene.background = fundoAntes;
  const vl = createVisualLife(scene, { clima: 'chuva' });
  assert.notEqual(scene.background, fundoAntes);
  assert.ok(scene.children.includes(vl.object));
  // dt NaN/negativo/enorme: sem NaN nas posições, chuva segue viva.
  vl.update(NaN, { x: 1500, z: -1500 });
  vl.update(-5);
  vl.update(1e9);
  vl.update(0.016, { x: 1500, z: -1500 });
  const chuvaMesh = vl.object.children.find((c) => c.name === 'chuva-leve');
  assert.ok([...chuvaMesh.geometry.attributes.position.array].every(Number.isFinite),
    'dt invalido envenenou a chuva com NaN');
  const ceu = vl.object.children.find((c) => c.name === 'ceu-gradiente');
  assert.equal(ceu.position.x, 1500, 'domo do ceu nao seguiu o foco');
  assert.equal(ceu.position.z, -1500);
  // Foco finito absurdo nao e posicao valida: mantem o ultimo foco
  // declarado em vez de por domo/chuva em Float32 Infinity.
  vl.update(0.016, { x: 1e308, z: 60000 });
  assert.deepEqual(vl.snapshot().focoClima, { x: 1500, z: -1500 },
    'foco absurdo substituiu o ultimo foco valido');
  assert.equal(ceu.position.x, 1500, 'foco absurdo moveu o domo do ceu');
  assert.ok([...chuvaMesh.geometry.attributes.position.array].every(Number.isFinite),
    'foco absurdo envenenou a chuva com Infinity');
  assert.equal(vl.snapshot().enabled, true);
  vl.dispose();
  assert.equal(vl.snapshot().enabled, false);
  assert.equal(vl.snapshot().disposed, true);
  assert.equal(vl.snapshot().chuvaPontos, 0);
  assert.ok(!scene.children.includes(vl.object), 'grupo ficou na cena apos dispose');
  assert.equal(scene.background, fundoAntes, 'dispose nao restaurou o fundo anterior');
  assert.equal(scene.fog, null, 'dispose nao restaurou o fog anterior');
  vl.dispose(); // idempotente
  vl.update(0.016, { x: 0, z: 0 }); // no-op declarado, sem lancar
  assert.equal(vl.setClima('dia'), 'chuva');
  // Fog/fundo assumidos por outro dono (ceu) nao sao atropelados.
  const scene2 = new THREE.Scene();
  const vl2 = createVisualLife(scene2, {});
  const fogCeu = new THREE.Fog(0x000000, 1, 2);
  scene2.fog = fogCeu;
  vl2.dispose();
  assert.equal(scene2.fog, fogCeu, 'dispose atropelou fog do ceu');
  // setClima só muta fundo/fog próprios: substituídos por outro
  // dono (céu), cor/near/far dele não são reescritos pela paleta.
  const scene3 = new THREE.Scene();
  const vl3 = createVisualLife(scene3, { clima: 'dia' });
  const fundoProprio = scene3.background.getHex();
  vl3.setClima('chuva');
  assert.notEqual(scene3.background.getHex(), fundoProprio,
    'setClima nao aplicou a paleta no fundo proprio');
  assert.equal(scene3.fog.near, 90, 'setClima nao aplicou a paleta no fog proprio');
  const fundoCeu = new THREE.Color(0x000000);
  const fogCeu3 = new THREE.Fog(0x000000, 1, 2);
  scene3.background = fundoCeu;
  scene3.fog = fogCeu3;
  assert.equal(vl3.setClima('nevoa'), 'nevoa');
  assert.equal(fundoCeu.getHex(), 0x000000, 'setClima atropelou fundo de outro dono');
  assert.equal(fogCeu3.color.getHex(), 0x000000, 'setClima atropelou cor do fog de outro dono');
  assert.equal(fogCeu3.near, 1, 'setClima atropelou near do fog de outro dono');
  assert.equal(fogCeu3.far, 2, 'setClima atropelou far do fog de outro dono');
  vl3.dispose();
  assert.equal(scene3.background, fundoCeu, 'dispose atropelou fundo de outro dono');
  assert.equal(scene3.fog, fogCeu3, 'dispose atropelou fog de outro dono');
  console.log('onda12 vida-visual OK dt/ceu-foco/dispose');
}

// Config/rede candidatos hostis nao desligam a vida visual inteira:
// rota/ponto revogado, getter hostil e coordenada Symbol valem
// ausentes e a rota sa ao lado segue gerando props (routePoints).
{
  const THREE = await import('three');
  const { createVisualLife } = await import('../src/visualLife.js');
  const revogado = (v) => {
    const r = Proxy.revocable(v, {}); r.revoke(); return r.proxy;
  };
  const a = [0, 10, 0], b = [100, 10, 0];
  const propsDe = (opcoes) => {
    const vl = createVisualLife(new THREE.Scene(), opcoes);
    const s = vl.snapshot();
    vl.dispose();
    return s.trees + s.lamps + s.planters;
  };
  const sao = propsDe({ config: { routes: [{ points: [a, b] }] } });
  assert.ok(sao > 0, 'rota sa nao gerou props');
  assert.equal(propsDe({ config: {
    get routes() { throw new Error('boom-routes'); },
    spawn: a, junction: b,
  } }), sao, 'getter hostil em routes derrubou a vida visual');
  assert.equal(propsDe({ config: { routes: [
    revogado({ points: [a, b] }), { points: [a, b] },
  ] } }), sao, 'rota revogada derrubou a rota sa ao lado');
  assert.equal(propsDe({ config: { routes: [
    { points: revogado([a]), path: [a, b] },
  ] } }), sao, 'points revogado nao caiu no path sao');
  assert.equal(propsDe({ config: { routes: [
    { points: [revogado(a), [Symbol('x'), 10, 0], a, b] },
  ] } }), sao, 'ponto revogado/coordenada Symbol derrubou os props');
  assert.equal(propsDe({ config: { routes: [] }, roadNetwork: {
    edges: revogado([]), arestas: [{ points: [a, b] }],
  } }), sao, 'edges revogado nao caiu nas arestas sas');
  assert.equal(propsDe({ config: {
    routes: [{ points: [a, b] }],
    get spawn() { throw new Error('boom-spawn'); },
    crossing: { get points() { throw new Error('boom-crossing'); } },
  } }), sao, 'spawn/crossing hostis derrubaram a vida visual');
  const esparsa = []; esparsa.length = 50_000_000;
  esparsa[0] = { points: [a, b] };
  assert.equal(propsDe({ config: { routes: esparsa, spawn: a, junction: b } }),
    sao, 'routes esparsa gigante travou/derrubou a criacao');
  // sampleGround do chamador que lança (ou não-função) vale sem
  // chão provado: cai no y da âncora e os props sãos seguem, em
  // vez de a criação inteira lançar e desligar a vida visual.
  const rotaSa = { routes: [{ points: [a, b] }] };
  assert.equal(propsDe({ config: rotaSa, sampleGround: () => 10 }), sao,
    'sampleGround sao mudou os props');
  assert.equal(propsDe({ config: rotaSa,
    sampleGround: () => { throw new Error('boom-chao'); } }), sao,
    'sampleGround que lanca derrubou a vida visual');
  assert.equal(propsDe({ config: rotaSa, sampleGround: 'chao' }), sao,
    'sampleGround nao-funcao derrubou a vida visual');
  let amostras = 0;
  assert.equal(propsDe({ config: rotaSa, sampleGround: () => {
    if (++amostras > 2) throw new Error('boom-tarde');
    return 10;
  } }), sao, 'sampleGround que lanca no meio derrubou os props');
  console.log('vida-visual OK config/rede hostis nao desligam props');
}

// Sombra de prédio: a leitura das malhas de chão do doc candidato
// era o elo cru restante — meshes com getter hostil, lista
// revogada ou malha null/layer hostil lançava na criação e
// derrubava a vida visual inteira, inclusive com a malha sã ao
// lado. Ilegível vale ausente só naquela malha (sombra usa a
// baseY declarada) e a sã segue amostrando.
{
  const THREE = await import('three');
  const { createVisualLife } = await import('../src/visualLife.js');
  const obstaculo = { bounds: [[0, 10, 0], [20, 30, 20]] };
  const chaoSao = { layer: 'visual', role: 'sidewalk',
    positions: [0, 10, 0, 30, 10, 0, 30, 10, 30, 0, 10, 30],
    indices: [0, 1, 2, 0, 2, 3] };
  const sombraDe = (authoredDoc) => {
    const vida = createVisualLife(new THREE.Scene(), { authoredDoc });
    const snap = vida.snapshot();
    const mesh = vida.object.children
      .find((c) => c.name === 'sombras-contato-predios');
    vida.dispose();
    return { total: snap.sombrasPredio, mesh: Boolean(mesh) };
  };
  const sao = sombraDe({ meshes: [chaoSao],
    building_collision: { obstacles: [obstaculo] } });
  assert.deepEqual(sao, { total: 1, mesh: true },
    'doc sao nao gerou a sombra de predio');
  assert.deepEqual(sombraDe({ meshes: [null, chaoSao],
    building_collision: { obstacles: [obstaculo] } }), sao,
    'malha null ao lado da sa derrubou a vida visual');
  assert.deepEqual(sombraDe({ meshes: [
    { get layer() { throw new Error('boom-layer'); } }, chaoSao],
    building_collision: { obstacles: [obstaculo] } }), sao,
    'layer hostil ao lado da sa derrubou a vida visual');
  assert.deepEqual(sombraDe({
    get meshes() { throw new Error('boom-meshes'); },
    building_collision: { obstacles: [obstaculo] } }), sao,
    'meshes hostil derrubou a vida visual');
  const revogada = Proxy.revocable([chaoSao], {});
  revogada.revoke();
  assert.deepEqual(sombraDe({ meshes: revogada.proxy,
    building_collision: { obstacles: [obstaculo] } }), sao,
    'meshes revogada derrubou a vida visual');
  console.log('vida-visual OK meshes hostis nao desligam sombra de predio');
}

// Snapshot é fotografia: copasFamilias/propsStats/motivos saíam
// crus e mutar o snapshot recebido envenenava o seguinte.
{
  const THREE = await import('three');
  const { createVisualLife } = await import('../src/visualLife.js');
  const segmentosLongos = [];
  for (let x = -600; x < 600; x += 10) {
    segmentosLongos.push({ layer: 'visual', role: 'sidewalk',
      ...quad(x, x + 10, 10, 16, 50) });
  }
  const vida = createVisualLife(new THREE.Scene(), { authoredDoc: {
    meshes: [...segmentosLongos,
      { layer: 'visual', role: 'carriageway', ...quad(-600, 600, -6, 8, 49.85) }],
    building_collision: { obstacles: [] } } });
  const foto = vida.snapshot();
  assert.ok(foto.trees > 0 && foto.propsStats.aceitos >= 20,
    'fixture autoral nao gerou props p/ o snapshot');
  const copasSas = { ...foto.copasFamilias };
  const aceitosSao = foto.propsStats.aceitos;
  foto.copasFamilias.inventada = 999;
  foto.propsStats.aceitos = 999999;
  foto.propsStats.bounds.minX = 999999;
  foto.propsStats.bocasZebraMotivos.semCalcada = 999999;
  foto.bocasZebraMotivos.semCalcada = 888;
  const depois = vida.snapshot();
  assert.deepEqual(depois.copasFamilias, copasSas,
    'mutar copasFamilias do snapshot envenenou o seguinte');
  assert.equal(depois.propsStats.aceitos, aceitosSao,
    'mutar propsStats do snapshot envenenou o seguinte');
  assert.equal(depois.propsStats.bounds.minX, -600,
    'mutar bounds aninhado do snapshot envenenou o seguinte');
  assert.equal(depois.bocasZebraMotivos.semCalcada, 0,
    'mutar motivos do snapshot envenenou o seguinte');
  vida.dispose();
  console.log('vida-visual OK snapshot e fotografia (copas/propsStats/motivos)');
}
