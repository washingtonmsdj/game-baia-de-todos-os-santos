// Zebra/rampas drapadas no runtime: valida, carrega, cria malhas.
// Rampa sem meio-fio medido é omitida com motivo, não vira lombada.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validarCrossingGeometry, resumoCrossingGeometry,
  carregarCrossingGeometry, criarMeshesCrossing}
  from '../src/crossingGeometry.js';

let n = 0; const ok = async (nome, fn) => { await fn(); n++; console.log('ok', n, nome); };

const grid = (y) => ({rows: 2, cols: 3,
  positions: [[0,y,0],[0.2,y,0],[0.4,y,0],[0,y,10],[0.2,y,10],[0.4,y,10]],
  indices: [0,3,1,1,3,4,1,4,2,2,4,5]});
function docSintetico() {
  return {schema: 'boas/crossing-geometry-v1', approved: false,
    status: 'candidate',
    drape: {verdicts: {draped_candidate: 2, curb_not_found: 1}},
    crossings: [{id: 'c1', signal_group: 'ped', approved: false}],
    meshes: [
      {id: 'zebra:c1:0', role: 'zebra', crossing: 'c1', grid: grid(0.02),
       support: 'draped_candidate', approved: false},
      {id: 'curb-ramp:c1:from', role: 'curb-ramp', crossing: 'c1',
       grid: grid(0.1), support: 'draped_candidate', approved: false,
       drape: {rise_m: 0.15}},
      {id: 'curb-ramp:c1:to', role: 'curb-ramp', crossing: 'c1',
       grid: grid(0.1), support: 'curb_not_found', approved: false,
       drape: {rise_m: 0.001}}]};
}
class FakeGroup { constructor(){this.children=[];} add(m){this.children.push(m);} }
class FakeGeo { setAttribute(k,v){this[k]=v;} setIndex(i){this.index=i;}
  computeVertexNormals(){this.normals=true;} }
class FakeMesh { constructor(g,m){this.geometry=g;this.material=m;} }
const FakeTHREE = {Group: FakeGroup, BufferGeometry: FakeGeo, Mesh: FakeMesh,
  Float32BufferAttribute: class { constructor(a,s){this.array=a;this.itemSize=s;} },
  MeshBasicMaterial: class { constructor(o){Object.assign(this,o);} }};

await ok('validar/resumo separa drapada de omitida', () => {
  const v = validarCrossingGeometry(docSintetico());
  assert.equal(v.ok, true, v.erros.join(';'));
  assert.equal(v.zebras, 1); assert.equal(v.rampas, 2); assert.equal(v.drapadas, 2);
  const r = resumoCrossingGeometry(docSintetico());
  assert.equal(r.approved, false);
  assert.equal(r.rampasOmitidas.length, 1);
  assert.equal(r.rampasOmitidas[0].motivo, 'curb_not_found');
});

await ok('criar malhas: zebra + rampa medida, omite sem meio-fio', () => {
  const {grupo, renderizadas, resumo} = criarMeshesCrossing(FakeTHREE, docSintetico());
  assert.equal(renderizadas, 2);
  assert.deepEqual(grupo.children.map(m => m.name),
    ['zebra:c1:0', 'curb-ramp:c1:from']);
  assert.equal(grupo.children[0].userData.signal_group, 'ped');
  assert.equal(grupo.children[0].userData.approved, false);
  assert.equal(resumo.rampasOmitidas[0].id, 'curb-ramp:c1:to');
  const todas = criarMeshesCrossing(FakeTHREE, docSintetico(),
    {incluirRampasNaoMedidas: true});
  assert.equal(todas.renderizadas, 3);
  // Coagido truthy não inclui rampa sem meio-fio medido; opções null
  // caem no padrão, sem lançar.
  for (const v of ['false', 1, []])
    assert.equal(criarMeshesCrossing(FakeTHREE, docSintetico(),
      {incluirRampasNaoMedidas: v}).renderizadas, 2);
  assert.equal(criarMeshesCrossing(FakeTHREE, docSintetico(), null)
    .renderizadas, 2);
});

await ok('carregar valida e falha fechado', async () => {
  const fetchOk = async () => ({ok: true, text: async () => JSON.stringify(docSintetico())});
  assert.equal((await carregarCrossingGeometry(fetchOk)).meshes.length, 3);
  await assert.rejects(() => carregarCrossingGeometry(
    async () => ({ok: false, status: 404})), /404/);
  // ok coagido truthy com 404 carregava do corpo do erro.
  for (const okv of ['false', 1, []])
    await assert.rejects(() => carregarCrossingGeometry(
      async () => ({ok: okv, status: 404, text: async () => JSON.stringify(docSintetico())})), /404/);
  await assert.rejects(() => carregarCrossingGeometry(
    async () => ({ok: true, text: async () => JSON.stringify({schema: 'x'})})), /schema/);
  // Chave duplicada lavava approved/support no res.json() cru.
  await assert.rejects(() => carregarCrossingGeometry(async () => ({ok: true,
    text: async () => '{"schema":"boas/crossing-geometry-v1",'
      + '"approved":false,"approved":true,"crossings":[],"meshes":['
      + '{"id":"z1","role":"zebra","support":"pending",'
      + '"support":"draped_candidate",'
      + '"quad":[[0,0,0],[1,0,0],[1,0,1],[0,0,1]]}]}'})),
    /chave JSON duplicada: "approved"/);
});

await ok('doc real do repo (quando presente) valida e resume', () => {
  const caminho = new URL('../public/data/crossing-geometry.json', import.meta.url);
  const doc = JSON.parse(readFileSync(caminho, 'utf8'));
  const v = validarCrossingGeometry(doc);
  assert.equal(v.ok, true, v.erros.join(';'));
  // Gate anti-regressão silenciosa: regenerar sem o 2º passo (drape)
  // deixa support=pending em tudo e nenhuma rampa renderiza. O doc real
  // versionado tem de estar drapado, com vereditos declarados.
  assert.ok(v.drapadas > 0,
    'doc real sem drape (drapadas=0): rodar drape_crossing_geometry.py');
  assert.ok(doc.drape?.verdicts?.draped_candidate > 0,
    'doc real sem drape.verdicts.draped_candidate');
  assert.equal(doc.meshes.filter(m => m.support === 'pending').length, 0,
    'doc real com support=pending: drape não rodou');
  const {renderizadas, resumo} = criarMeshesCrossing(FakeTHREE, doc);
  assert.equal(renderizadas, v.zebras +
    doc.meshes.filter(m => m.role === 'curb-ramp' &&
      m.support === 'draped_candidate').length);
  console.log('  real:', JSON.stringify(resumo));
});
await ok('grade/quad inválidos reprovam nomeados (não renderizam torto)', () => {
  const quad = [[0,0,0],[1,0,0],[1,0,1],[0,0,1]];
  const base = {schema: 'boas/crossing-geometry-v1'};
  assert.equal(validarCrossingGeometry({...base, meshes: [
    {id: 'a', role: 'zebra', grid: {positions: quad, indices: [0, 1]}}]}).ok, false);
  assert.equal(validarCrossingGeometry({...base, meshes: [
    {id: 'a', role: 'zebra', quad: [...quad, [9, 9, 9]]}]}).ok, false);
});

await ok('mesh nula/meshes não-array reprovam sem lançar', () => {
  const base = {schema: 'boas/crossing-geometry-v1'};
  assert.equal(validarCrossingGeometry({...base, meshes: [null]}).ok, false);
  assert.equal(validarCrossingGeometry({...base, meshes: 42}).ok, false);
});

await ok('crossings não-array reprova nomeado (criar não lança TypeError)', () => {
  const doc = {...docSintetico(), crossings: {}};
  const v = validarCrossingGeometry(doc);
  assert.equal(v.ok, false);
  assert.ok(v.erros.some(e => e.includes('crossings deve ser array')), v.erros.join(';'));
  assert.throws(() => criarMeshesCrossing(FakeTHREE, doc), /crossings deve ser array/);
  assert.equal(resumoCrossingGeometry(doc).crossings, 0);
  const nula = {...docSintetico(), crossings: [null]};
  assert.equal(validarCrossingGeometry(nula).ok, false);
  assert.throws(() => criarMeshesCrossing(FakeTHREE, nula), /crossing inválida/);
});

await ok('quad/grade degenerados reprovam nomeados', () => {
  const base = {schema: 'boas/crossing-geometry-v1'};
  const igual = [[1,1,1],[1,1,1],[1,1,1],[1,1,1]];
  const colinear = [[0,0,0],[1,0,0],[2,0,0],[3,0,0]];
  for (const quad of [igual, colinear]) {
    const v = validarCrossingGeometry({...base, meshes: [
      {id: 'z', role: 'zebra', quad}]});
    assert.equal(v.ok, false);
    assert.ok(v.erros.some(e => e.includes('geometria degenerada: z')), v.erros.join(';'));
  }
  const grade = validarCrossingGeometry({...base, meshes: [
    {id: 'z', role: 'zebra',
     grid: {positions: igual, indices: [0, 1, 2, 0, 2, 3]}}]});
  assert.equal(grade.ok, false);
  assert.ok(grade.erros.some(e => e.includes('geometria degenerada: z')));
  // Bow-tie: área grande, mas a triangulação cobre uma cunha em
  // dobro e deixa outra sem zebra. Côncavo segue válido.
  const bowtie = validarCrossingGeometry({...base, meshes: [
    {id: 'z', role: 'zebra',
     quad: [[0,0,0],[2,0,2],[0,0,2],[2,0,0]]}]});
  assert.equal(bowtie.ok, false);
  assert.ok(bowtie.erros.some(e => e.includes('geometria degenerada: z')));
  const concavo = validarCrossingGeometry({...base, meshes: [
    {id: 'z', role: 'zebra',
     quad: [[0,0,0],[2,0,1],[0,0,2],[0.5,0,1]]}]});
  assert.equal(concavo.ok, true, concavo.erros.join(';'));
});

await ok('coordenada absurda reprova nomeada, teto exato válido', () => {
  const base = {schema: 'boas/crossing-geometry-v1'};
  const absurda = validarCrossingGeometry({...base, meshes: [
    {id: 'z', role: 'zebra',
     quad: [[0,0,0],[1e308,0,0],[1e308,0,1],[0,0,1]]}]});
  assert.equal(absurda.ok, false);
  assert.ok(absurda.erros.some(e => e.includes('geometria inválida: z')),
    absurda.erros.join(';'));
  const teto = validarCrossingGeometry({...base, meshes: [
    {id: 'z', role: 'zebra',
     quad: [[50000,0,0],[50000,0,1],[49999,0,1],[49999,0,0]]}]});
  assert.equal(teto.ok, true, teto.erros.join(';'));
});

await ok('array esparso reprova nomeado sem lançar (every pula buraco)', () => {
  const base = {schema: 'boas/crossing-geometry-v1'};
  const quad = [[0,0,0],[1,0,0],[1,0,1],[0,0,1]];
  const casos = [
    {id: 'z', role: 'zebra', quad: [quad[0], , quad[2], quad[3]]},
    {id: 'z', role: 'zebra', quad: [[0, , 0], quad[1], quad[2], quad[3]]},
    {id: 'z', role: 'zebra',
     grid: {positions: [quad[0], , quad[2]], indices: [0, 1, 2]}},
    {id: 'z', role: 'zebra',
     grid: {positions: quad.slice(0, 3), indices: [0, , 2]}},
  ];
  for (const mesh of casos) {
    const v = validarCrossingGeometry({...base, meshes: [mesh]});
    assert.equal(v.ok, false);
    assert.ok(v.erros.some(e => e.includes('inválid')), v.erros.join(';'));
  }
  const sao = validarCrossingGeometry({...base, meshes: [
    {id: 'z', role: 'zebra', quad}]});
  assert.equal(sao.ok, true, sao.erros.join(';'));
});

await ok('identidade de crossing/mesh é texto único e referência existe', () => {
  const quad = [[0,0,0],[1,0,0],[1,0,1],[0,0,1]];
  const zebra = (id, crossing) => ({id, role: 'zebra', crossing, quad});
  const base = {schema: 'boas/crossing-geometry-v1',
    crossings: [{id: 'c1', signal_group: 'main'}],
    meshes: [zebra('z1', 'c1')]};
  assert.equal(validarCrossingGeometry(base).ok, true);
  // Duplicada com grupo distinto: find() pegava a primeira em silêncio.
  const dup = {...base, crossings: [...base.crossings,
    {id: 'c1', signal_group: 'ped'}]};
  assert.equal(validarCrossingGeometry(dup).ok, false);
  assert.throws(() => criarMeshesCrossing(FakeTHREE, dup),
    /crossing inválida\/duplicada: c1/);
  // Id não-texto colide com o texto (1/'1') e referência órfã some
  // como signal_group null: ambos reprovam nomeados, sem lançar
  // nem com id sem protótipo.
  for (const doc of [
    {...base, meshes: [zebra(1, 'c1'), zebra('1', 'c1')]},
    {...base, meshes: [zebra('z1', 'inexistente')]},
    {...base, crossings: [{id: 'c1', signal_group: 42}]},
    {...base, meshes: [zebra(Object.create(null), 'c1')]},
  ]) assert.equal(validarCrossingGeometry(doc).ok, false);
  // Sem crossing declarado segue válido (quad solto dos testes acima).
  const solta = {schema: base.schema, meshes: [{id: 'z', role: 'zebra', quad}]};
  assert.equal(validarCrossingGeometry(solta).ok, true);
});

await ok('getter hostil/mutante reprova nomeado, grade aplicada é a validada', () => {
  const hostil = (obj, chave) => Object.defineProperty(obj, chave,
    {get() { throw new Error('boom'); }});
  const quad = [[0,0,0],[1,0,0],[1,0,1],[0,0,1]];
  const casos = [
    hostil({meshes: [{id: 'z', role: 'zebra', quad}]}, 'schema'),
    hostil({schema: 'boas/crossing-geometry-v1',
      meshes: [{id: 'z', role: 'zebra', quad}]}, 'crossings'),
    {schema: 'boas/crossing-geometry-v1', meshes: [hostil(
      {id: 'z', role: 'zebra', quad}, 'grid')]},
    {schema: 'boas/crossing-geometry-v1',
     drape: hostil({}, 'verdicts'),
     meshes: [{id: 'z', role: 'zebra', quad}]},
  ];
  for (const doc of casos.slice(0, 3))
    assert.equal(validarCrossingGeometry(doc).ok, false);
  assert.deepEqual(validarCrossingGeometry(casos[3]).vereditos, {});
  let leituras = 0;
  const pos = quad.map((p) => [...p]);
  Object.defineProperty(pos[0], '1',
    {get() { leituras++; return leituras <= 1 ? 0 : 999; }});
  const doc = {schema: 'boas/crossing-geometry-v1',
    meshes: [{id: 'z', role: 'zebra', support: 'draped_candidate',
      grid: {positions: pos, indices: [0, 1, 2, 0, 2, 3]}}]};
  const {grupo} = criarMeshesCrossing(FakeTHREE, doc);
  assert.equal(leituras, 1);
  assert.equal(grupo.children[0].geometry.position.array[1], 0);
});

await ok('veredito declarado diverge das meshes reprova, derivado é o publicado', () => {
  // drape.verdicts/stats eram republicados crus no resumo:
  // draped_candidate:999 + curb_not_found:-5 passava com 3 meshes, e
  // support fora do vocabulário do gerador omitia rampa com motivo
  // inventado. SSOT é a contagem das meshes.
  const fabricado = docSintetico();
  fabricado.drape.verdicts = {draped_candidate: 999, curb_not_found: -5};
  const v = validarCrossingGeometry(fabricado);
  assert.equal(v.ok, false);
  assert.ok(v.erros.some(e => e.includes(
    'vereditos do drape divergem das meshes: drape.verdicts')), v.erros.join(';'));
  assert.deepEqual(v.vereditos, {draped_candidate: 2, curb_not_found: 1});
  assert.deepEqual(resumoCrossingGeometry(fabricado).vereditos, v.vereditos);
  const stats = docSintetico();
  stats.stats = {drape_verdicts: {draped_candidate: 3}};
  assert.equal(validarCrossingGeometry(stats).ok, false);
  const texto = docSintetico();
  texto.drape.verdicts = {draped_candidate: '2', curb_not_found: 1};
  assert.equal(validarCrossingGeometry(texto).ok, false);
  const banana = docSintetico();
  banana.meshes[2].support = 'banana';
  delete banana.drape;
  const vb = validarCrossingGeometry(banana);
  assert.equal(vb.ok, false);
  assert.ok(vb.erros.some(e => e.includes('support desconhecido')), vb.erros.join(';'));
  // São exato e sem mapa declarado seguem válidos, veredito derivado.
  assert.equal(validarCrossingGeometry(docSintetico()).ok, true);
  const semMapa = docSintetico();
  delete semMapa.drape;
  const vs = validarCrossingGeometry(semMapa);
  assert.equal(vs.ok, true, vs.erros.join(';'));
  assert.deepEqual(vs.vereditos, {draped_candidate: 2, curb_not_found: 1});
});

console.log(`${n} testes verdes`);
