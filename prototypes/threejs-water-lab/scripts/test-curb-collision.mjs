// Teste da colisão do meio-fio autoral no runtime.
// Uso: node scripts/test-curb-collision.mjs [curb-authoring.json]
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {validarCurbAuthoring, aplicarCurbCollision, criarMeshesCurb,
  carregarCurbAuthoring}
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
check('opções null caem no padrão, sem lançar',
  criarMeshesCurb(fakeTHREE, sintetico, null).renderizadas === 3);

// Dado real versionado (ou caminho passado por argv): ausência reprova.
const caminho = process.argv[2] ?? fileURLToPath(new URL(
  '../public/data/curb-authoring.json', import.meta.url));
{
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
}

check('mesh nula/meshes não-array reprovam sem lançar',
  !validarCurbAuthoring({schema: 'boas/curb-authoring-v1', meshes: [null]}).ok &&
  !validarCurbAuthoring({schema: 'boas/curb-authoring-v1', meshes: 42}).ok);

{
  // Identidade sem régua: 1/'1' e true/'true' validavam e colidiam
  // no nome da malha visual/snapshot; id objeto idem, e role sem
  // protótipo lançava TypeError no template do próprio erro.
  for (const [a, b] of [[1, '1'], [true, 'true'], [{}, 'x'], ['', 'x']]) {
    const d = structuredClone(sintetico);
    d.meshes[0].id = a; d.meshes[1].id = b;
    const vi = validarCurbAuthoring(d);
    check(`id inválido ${JSON.stringify(a)}/${JSON.stringify(b)} reprova nomeado`,
      !vi.ok && vi.erros.some(e => e.includes('mesh inválida/duplicada')),
      vi.erros.join(';'));
  }
  const semProto = structuredClone(sintetico);
  semProto.meshes[0].id = Object.create(null);
  semProto.meshes[1].role = Object.create(null);
  semProto.meshes[2].collision = Object.create(null);
  let vsp = null, lancou = null;
  try { vsp = validarCurbAuthoring(semProto); } catch (e) { lancou = e; }
  check('id/role/collision sem protótipo reprovam sem lançar',
    !lancou && !vsp.ok &&
    vsp.erros.some(e => e.includes('mesh inválida/duplicada: object')) &&
    vsp.erros.some(e => e.includes('role desconhecido')) &&
    vsp.erros.some(e => e.includes('collision divergente')),
    lancou?.message ?? vsp?.erros.join(';'));
  const ref = structuredClone(sintetico);
  ref.meshes[0].edge = 1; ref.meshes[2].crossing = {};
  check('referência edge/crossing não-texto reprova nomeada',
    validarCurbAuthoring(ref).erros
      .filter(e => e.includes('referência inválida')).length === 2);
  check('identidade/referência de texto seguem válidas',
    validarCurbAuthoring(sintetico).ok);
}

{
  const degenerado = structuredClone(sintetico);
  degenerado.meshes[0].quad = [[1,1,1],[1,1,1],[1,1,1],[1,1,1]];
  const vd = validarCurbAuthoring(degenerado);
  check('quad degenerado (vértices iguais) reprova nomeado',
    !vd.ok && vd.erros.some(e => e.includes('quad degenerado')), vd.erros.join(';'));
  const colinear = structuredClone(sintetico);
  colinear.meshes[1].quad = [[0,0,0],[1,0,0],[2,0,0],[3,0,0]];
  check('quad colinear reprova nomeado',
    validarCurbAuthoring(colinear).erros.some(e => e.includes('quad degenerado')));
  // Bow-tie (vértices fora da ordem do perímetro): área dos dois
  // triângulos é grande, mas a triangulação cobre uma cunha em
  // dobro e deixa outra sem laje. Côncavo/torcido seguem válidos.
  const bowtie = structuredClone(sintetico);
  bowtie.meshes[1].quad = [[0,0,0],[2,0,2],[0,0,2],[2,0,0]];
  check('quad bow-tie reprova nomeado',
    validarCurbAuthoring(bowtie).erros.some(e => e.includes('quad degenerado')));
  const concavo = structuredClone(sintetico);
  concavo.meshes[1].quad = [[0,0,0],[2,0,1],[0,0,2],[0.5,0,1]];
  const torcido = structuredClone(sintetico);
  torcido.meshes[1].quad = [[0,0,0],[2,1,0],[2,0,2],[0,1,2]];
  check('quad côncavo/torcido segue válido',
    validarCurbAuthoring(concavo).ok && validarCurbAuthoring(torcido).ok);
}

{
  // Coordenada finita absurda: área Infinity não é degenerada e o quad
  // virava posição Float32 Infinity no visual/colisor.
  const absurdo = structuredClone(sintetico);
  absurdo.meshes[0].quad = [[0,0,0],[1e308,0,0],[1e308,0,1],[0,0,1]];
  const va = validarCurbAuthoring(absurdo);
  check('quad com coordenada absurda reprova nomeado',
    !va.ok && va.erros.some(e => e.includes('quad inválido')), va.erros.join(';'));
  const teto = structuredClone(sintetico);
  teto.meshes[0].quad = [[50000,0,0],[50000,0,1],[49999,0,1],[49999,0,0]];
  check('quad no teto exato de 50 km segue válido',
    validarCurbAuthoring(teto).ok);
}

{
  // Array esparso: every() pula o buraco e o quad com vértice faltando
  // lançava TypeError na área em vez de reprovar nomeado.
  const esparso = structuredClone(sintetico);
  const q = esparso.meshes[0].quad;
  esparso.meshes[0].quad = [q[0], , q[2], q[3]];
  const ve = validarCurbAuthoring(esparso);
  check('quad esparso reprova nomeado sem lançar',
    !ve.ok && ve.erros.some(e => e.includes('quad inválido')),
    ve.erros.join(';'));
  const ponto = structuredClone(sintetico);
  ponto.meshes[0].quad[0] = [0, , 0];
  check('ponto esparso reprova nomeado sem lançar',
    validarCurbAuthoring(ponto).erros.some(e => e.includes('quad inválido')));
}

{
  // ok coagido truthy com 404 carregava do corpo do erro.
  for (const okv of ['false', 1, []]) {
    let erro = null;
    try {
      await carregarCurbAuthoring(async () =>
        ({ok: okv, status: 404, text: async () => JSON.stringify(sintetico)}));
    } catch (e) { erro = e; }
    check('carregar 404 ok=' + JSON.stringify(okv) + ' rejeita',
      /404/.test(erro?.message ?? ''), erro?.message);
  }
  const doc = await carregarCurbAuthoring(async () =>
    ({ok: true, status: 200, text: async () => JSON.stringify(sintetico)}));
  check('carregar ok=true segue carregando', doc.meshes.length === 3);
  // Chave duplicada lavava approved/collision no res.json() cru.
  let erroDup = null;
  try {
    await carregarCurbAuthoring(async () => ({ok: true, status: 200,
      text: async () => '{"schema":"boas/curb-authoring-v1",'
        + '"approved":false,"approved":true,"source_sha256":"abc","meshes":['
        + '{"id":"c1","role":"curb","collision":"ground","collision":"lateral",'
        + '"quad":[[0,0,0],[10,0,0],[10,0.15,0],[0,0.15,0]]}]}'}));
  } catch (e) { erroDup = e; }
  check('carregar chave duplicada reprova nomeada',
    /chave JSON duplicada: "approved"/.test(erroDup?.message ?? ''),
    erroDup?.message);
}

{
  // Getter hostil/mutante: schema/meshes/id/quad que lançam derrubavam
  // o validador com o erro cru; quad mutante validava y=0 e entregava
  // y=999 ao colisor. Fotografia única: ilegível reprova nomeado,
  // mutante lido 1x com o validado aplicado, são ao lado preservado.
  const hostil = (obj, chave) => Object.defineProperty(obj, chave,
    {get() { throw new Error('boom'); }});
  const casos = [
    hostil({meshes: structuredClone(sintetico.meshes)}, 'schema'),
    hostil({schema: sintetico.schema}, 'meshes'),
    {schema: sintetico.schema, meshes: [hostil(
      {role: 'walkable', collision: 'ground',
       quad: sintetico.meshes[1].quad}, 'id')]},
    {schema: sintetico.schema, meshes: [hostil(
      {id: 'a', role: 'walkable', collision: 'ground'}, 'quad')]},
  ];
  const rev = Proxy.revocable(structuredClone(sintetico.meshes), {});
  rev.revoke();
  casos.push({schema: sintetico.schema, meshes: rev.proxy});
  check('getter hostil/revogado reprova nomeado sem lançar',
    casos.every((d) => { try { return !validarCurbAuthoring(d).ok; }
      catch { return false; } }));
  let leituras = 0;
  const quadMutante = sintetico.meshes[1].quad.map((p) => [...p]);
  Object.defineProperty(quadMutante[0], '1',
    {get() { leituras++; return leituras <= 1 ? .15 : 999; }});
  const aplicado = aplicarCurbCollision({surfaces: []},
    {...sintetico, meshes: [{...sintetico.meshes[1], quad: quadMutante}]});
  check('quad mutante lido 1x, aplicado é o validado',
    leituras === 1 && aplicado.ground[0].positions[1] === .15,
    `leituras=${leituras} y=${aplicado.ground[0].positions[1]}`);
  const cfgHostil = {surfaces: [{id: 'terrain'}]};
  hostil(cfgHostil, 'desconhecida');
  check('config com getter hostil não derruba aplicar',
    aplicarCurbCollision(cfgHostil, sintetico).config.surfaces.length === 3);
}

{
  // Identidade sem teto: id/edge/crossing de 100 mil caracteres
  // aprovavam e ecoavam inteiros no quadMesh/nome visual. Acima de
  // 160 reprova nomeado sem ecoar; no teto exato segue válido.
  const gigante = 'x'.repeat(100_000);
  for (const campo of ['id', 'edge', 'crossing']) {
    const doc = structuredClone(sintetico);
    doc.meshes[1][campo] = gigante;
    const v = validarCurbAuthoring(doc);
    check(`identidade gigante em ${campo} reprova sem eco`,
      !v.ok && JSON.stringify(v.erros).length < 1000);
  }
  const noTeto = structuredClone(sintetico);
  noTeto.meshes[1].id = 'y'.repeat(160);
  check('id no teto exato segue válido', validarCurbAuthoring(noTeto).ok);
}

console.log(`${ok}/${ok + fail} testes`);
process.exit(fail ? 1 : 0);
