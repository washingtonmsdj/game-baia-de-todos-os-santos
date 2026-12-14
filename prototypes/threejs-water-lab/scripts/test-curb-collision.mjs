// Teste da colisão do meio-fio autoral no runtime.
// Uso: node scripts/test-curb-collision.mjs [curb-authoring.json]
import {readFileSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {validarCurbAuthoring, aplicarCurbCollision, criarMeshesCurb}
  from '../src/curbCollision.js';
import {partitionCollision} from '../src/lateralCollision.js';
import {createSupportIndex} from '../src/supportIndex.js';

let ok = 0, fail = 0;
const check = (nome, cond, extra = '') => {
  if (cond) { ok++; console.log(`ok ${nome}`); }
  else { fail++; console.log(`FALHA ${nome} ${extra}`); }
};

const sintetico = {
  schema: 'boas/curb-authoring-v1', approved: false, status: 'candidate',
  source_sha256: 'abc', skipped: [{edge: 'x'}],
  meshes: [
    {id: 'curb:e1', role: 'curb', edge: 'e1', collision: 'lateral',
     approved: false, quad: [[0, 0, 0], [10, 0, 0], [10, .15, 0], [0, .15, 0]]},
    {id: 'walkable-slab:e1', role: 'walkable', edge: 'e1', collision: 'ground',
     approved: false, quad: [[0, .15, 0], [10, .15, 0], [10, .15, 2], [0, .15, 2]]},
    {id: 'curb-ramp-authored:c1:from', role: 'curb-ramp', crossing: 'c1',
     collision: 'ground', approved: false,
     quad: [[-1.8, 0, -.85], [-1.8, 0, .85], [0, .15, .85], [0, .15, -.85]]},
  ],
};

const v = validarCurbAuthoring(sintetico);
check('valida sintetico', v.ok && v.curbs === 1 && v.slabs === 1 && v.ramps === 1,
  JSON.stringify(v.erros));
check('recusa schema errado', !validarCurbAuthoring({schema: 'x', meshes: []}).ok);
const divergente = structuredClone(sintetico);
divergente.meshes[0].collision = 'ground';
check('recusa curb como ground', !validarCurbAuthoring(divergente).ok);
const duplicado = structuredClone(sintetico);
duplicado.meshes[1].id = duplicado.meshes[0].id;
check('recusa id duplicado', !validarCurbAuthoring(duplicado).ok);

const base = {surfaces: [{id: 'terrain', role: 'terrain',
  positions: [-5, 0, -5, 15, 0, -5, 15, 0, 5, -5, 0, 5],
  indices: [0, 1, 2, 0, 2, 3]}]};
const {config, ground, lateral, resumo} = aplicarCurbCollision(base, sintetico);
check('nao muta config original', base.surfaces.length === 1 &&
  !('lateralCollision' in base));
check('laje+rampa viram ground', ground.length === 2 &&
  ground.every(m => m.indices.length === 6 && m.positions.length === 12));
check('face vira lateral_collision', lateral.length === 1 &&
  lateral[0].role === 'lateral_collision' && lateral[0].sourceRole === 'curb');
check('resumo honesto', resumo.loaded && resumo.approved === false &&
  resumo.status === 'candidate' && resumo.triangles === 6 && resumo.skipped === 1);

const part = partitionCollision(config);
check('partition: parede fora do chao', part.stats.lateralMeshes === 1 &&
  part.ground.length === 3 && part.stats.rejected === 0,
  JSON.stringify(part.stats));
const support = createSupportIndex(part.ground);
check('support na laje', support.supported(5, 1));
check('support na rampa', support.supported(-0.9, 0));
check('sem support fora do terreno', !support.supported(50, 50));
check('face nao suporta sozinha', (() => {
  const soParede = createSupportIndex(partitionCollision(
    {surfaces: [], lateralCollision: lateral}).ground);
  return !soParede.supported(5, 0);
})());

// Visual duck-typed: grupo com uma malha por peca, sem THREE real.
class FakeGroup { constructor() { this.children = []; } add(m) { this.children.push(m); } }
class FakeGeo { setAttribute() {} setIndex() {} computeVertexNormals() {} }
const fakeTHREE = {Group: FakeGroup, BufferGeometry: FakeGeo,
  Float32BufferAttribute: class {}, Mesh: class {
    constructor(g, m) { this.geometry = g; this.material = m; } },
  MeshBasicMaterial: class { constructor(o) { Object.assign(this, o); } },
  DoubleSide: 2};
const vis = criarMeshesCurb(fakeTHREE, sintetico);
check('visual renderiza tudo', vis.renderizadas === 3 &&
  vis.grupo.children.length === 3 &&
  vis.grupo.children[0].userData.collision === 'lateral');

// Dado real gerado no PC, quando presente ao lado do prototipo.
const caminho = process.argv[2] ?? fileURLToPath(new URL(
  '../public/data/curb-authoring.json', import.meta.url));
if (existsSync(caminho)) {
  const doc = JSON.parse(readFileSync(caminho, 'utf8'));
  const vr = validarCurbAuthoring(doc);
  const real = aplicarCurbCollision({surfaces: []}, doc);
  const pr = partitionCollision(real.config);
  check('dado real valida', vr.ok, vr.erros.join('; '));
  check('dado real 28/28/20', vr.curbs === 28 && vr.slabs === 28 && vr.ramps === 20,
    JSON.stringify(vr));
  check('dado real partition sem rejeicao', pr.stats.rejected === 0 &&
    pr.stats.lateralMeshes === 28 && pr.ground.length === 48,
    JSON.stringify(pr.stats));
  check('dado real candidate', real.resumo.approved === false &&
    real.resumo.triangles === 152);
} else {
  console.log(`(sem dado real em ${caminho}; so sintetico)`);
}

console.log(`${ok}/${ok + fail} testes`);
process.exit(fail ? 1 : 0);
