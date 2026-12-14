// Zebra/rampas drapadas no runtime: valida, carrega, cria malhas.
// Rampa sem meio-fio medido é omitida com motivo, não vira lombada.
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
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
});

await ok('carregar valida e falha fechado', async () => {
  const fetchOk = async () => ({ok: true, json: async () => docSintetico()});
  assert.equal((await carregarCrossingGeometry(fetchOk)).meshes.length, 3);
  await assert.rejects(() => carregarCrossingGeometry(
    async () => ({ok: false, status: 404})), /404/);
  await assert.rejects(() => carregarCrossingGeometry(
    async () => ({ok: true, json: async () => ({schema: 'x'})})), /schema/);
});

await ok('doc real do repo (quando presente) valida e resume', () => {
  const caminho = new URL('../public/data/crossing-geometry.json', import.meta.url);
  if (!existsSync(caminho)) { console.log('  (sem doc real local, pulado)'); return; }
  const doc = JSON.parse(readFileSync(caminho, 'utf8'));
  const v = validarCrossingGeometry(doc);
  assert.equal(v.ok, true, v.erros.join(';'));
  const {renderizadas, resumo} = criarMeshesCrossing(FakeTHREE, doc);
  assert.equal(renderizadas, v.zebras +
    doc.meshes.filter(m => m.role === 'curb-ramp' &&
      m.support === 'draped_candidate').length);
  console.log('  real:', JSON.stringify(resumo));
});
console.log(`${n} testes verdes`);
