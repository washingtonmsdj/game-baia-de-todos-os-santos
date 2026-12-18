// Smoke de cobertura da rede autoral inteira (perfil network) — Node, sem render.
//   node scripts/smoke-authored-network.mjs [caminho.json] [--walk N]
// Carro: TODAS as faixas e TODOS os conectores (fim da faixa -> conversão
// -> início da próxima) com o núcleo veiculoCore e chão = pista autoral.
// Pedestre: amostra determinística de arestas da navegação com a física
// Rapier existente (createUrbanPhysics/UrbanPlayer não são usados: o
// controlador é o mesmo de urbanWorld — autostep 0,24 m, snap 0,35 m).
// Reprova (código 2) com bloqueio de carro, roda fora da pista acima do
// limite, pedestre preso/queda. Relatório em OUT_DIR.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import RAPIER from '../vendor/rapier3d-compat/rapier.es.js';
import {criarVeiculo, entrar, passoVeiculo} from '../src/veiculoCore.js';
import {amostradorPista, camadasFisicas} from '../src/authoredStreets.js';
import {COORD_MAX_M} from '../src/geometriaQuadCore.mjs';
// Parser estrito SSOT: com JSON.parse cru, "lanes":[{...}],"lanes":[]
// fazia a última vencer e o smoke aprovava rede vazia (0/0, rc 0);
// argumento desconhecido (--chek) e --walk quebrado idem, ignorados.
import {parseJsonEstrito} from './gerar-notices.mjs';

const USO = 'uso: node scripts/smoke-authored-network.mjs [caminho.json] [--walk N]';
function reprovar(motivo) {
  console.error(`smoke-authored-network: ${motivo}\n${USO}`);
  process.exit(2);
}
let file = 'public/world/releases/authored-streets/mvp-network.json';
let walkN = 120;
{
  const args = process.argv.slice(2);
  let viuArquivo = false, viuWalk = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--walk') {
      if (viuWalk) reprovar('--walk repetido');
      viuWalk = true;
      const bruto = args[++i];
      if (!/^[1-9]\d*$/.test(bruto ?? '')) reprovar(`--walk exige inteiro positivo, veio ${JSON.stringify(bruto ?? null)}`);
      walkN = Number(bruto);
    } else if (args[i].startsWith('-')) reprovar(`argumento desconhecido: ${args[i]}`);
    else if (viuArquivo) reprovar(`arquivo repetido: ${args[i]}`);
    else { viuArquivo = true; file = args[i]; }
  }
}
const outDir = process.env.OUT_DIR ?? '../../artifacts/authored-streets-smoke';
let doc, CAR;
try {
  doc = parseJsonEstrito(readFileSync(file, 'utf8'));
  // SSOT (V8): dimensoes lidas do asset; fonte declarada no relatorio.
  CAR = parseJsonEstrito(readFileSync(
    new URL('../public/assets/vehicles/car-v14.json', import.meta.url), 'utf8')).dimensions_m;
} catch (e) { reprovar(`leitura inválida de ${file}: ${e.message}`); }
// Rede vazia/órfã não é cobertura: sem esta régua, lanes/connectors/
// walks 0/0 aprovavam (passed:true) e aresta órfã era filtrada em
// silêncio, podendo zerar os walks do mesmo jeito.
{
  const objeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const listaCheia = (v) => Array.isArray(v) && v.length > 0;
  const idOk = (v) => (typeof v === 'string' && v.trim() !== '')
    || (typeof v === 'number' && Number.isFinite(v));
  const pontoOk = (p) => Array.isArray(p) && p.length >= 3
    && p.slice(0, 3).every((v) => typeof v === 'number'
      && Number.isFinite(v) && Math.abs(v) <= COORD_MAX_M);
  const pontosOk = (pts) => Array.isArray(pts) && pts.length >= 2 && pts.every(pontoOk);
  const rn = objeto(doc) ? doc.road_network : null;
  const nav = objeto(doc) ? doc.navigation : null;
  if (!objeto(rn) || !listaCheia(rn.lanes) || !listaCheia(rn.connectors)
    || !objeto(nav) || !listaCheia(nav.nodes) || !listaCheia(nav.edges)
    || !listaCheia(doc.meshes))
    reprovar('rede vazia/incompleta: lanes, connectors, nodes, edges e meshes precisam ser listas não-vazias');
  const ids = (itens, rotulo) => {
    const vistos = new Set();
    for (const item of itens) {
      if (!objeto(item) || !idOk(item.id)) reprovar(`${rotulo} sem id válido`);
      if (vistos.has(item.id)) reprovar(`${rotulo} com id duplicado: ${item.id}`);
      vistos.add(item.id);
    }
    return vistos;
  };
  const laneIds = ids(rn.lanes, 'lane');
  for (const lane of rn.lanes)
    if (!pontosOk(lane.points)) reprovar(`lane ${lane.id} sem points válidos`);
  for (const c of rn.connectors) {
    if (!objeto(c) || !laneIds.has(c.from_lane) || !laneIds.has(c.to_lane))
      reprovar(`connector órfão: ${c?.from_lane} -> ${c?.to_lane}`);
    if (!pontosOk(c.points)) reprovar(`connector ${c.id ?? '?'} sem points válidos`);
  }
  const nodeIds = ids(nav.nodes, 'nó de navegação');
  for (const no of nav.nodes)
    if (!pontoOk(no.position)) reprovar(`nó ${no.id} sem position válida`);
  for (const e of nav.edges)
    if (!objeto(e) || !nodeIds.has(e.from) || !nodeIds.has(e.to))
      reprovar(`aresta de navegação órfã: ${e?.from} -> ${e?.to}`);
  if (!Array.isArray(CAR) || CAR.length !== 3
    || !CAR.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0))
    reprovar('dimensions_m do car-v14.json inválido');
}
mkdirSync(outDir, {recursive: true});
const pista = amostradorPista(doc);
console.log('dimensoes do carro (car-v14.json):', CAR.join(' x '), 'm');

function drive(pts) {
  if (pts.length < 2) return {ok: true, skipped: true};
  const s = pts[0]; const h = Math.atan2(pts[1][0] - s[0], pts[1][2] - s[2]);
  const y0 = pista(s[0], s[2]);
  if (y0 == null) return {ok: false, motivo: 'inicio-sem-pista', at: s};
  const car = criarVeiculo({x: s[0], y: y0, z: s[2], heading: h, comprimento: CAR[2], largura: CAR[0], altura: CAR[1]});
  entrar(car);
  const dt = 1 / 60; let k = 1, t = 0, maxDy = 0, off = 0, samples = 0, blocks = [];
  const L = pts.reduce((a, p, i) => i ? a + Math.hypot(p[0] - pts[i - 1][0], p[2] - pts[i - 1][2]) : 0, 0);
  while (k < pts.length && t < 20 + L / 2) {
    let j = k; const look = Math.max(2.5, Math.min(5, car.velocidade * .8));
    while (j < pts.length - 1 && Math.hypot(pts[j][0] - car.pos.x, pts[j][2] - car.pos.z) < look) j++;
    const tg = pts[j]; let e = Math.atan2(tg[0] - car.pos.x, tg[2] - car.pos.z) - car.heading;
    while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI;
    const yb = car.pos.y;
    // motorista freia para conversão: curvatura à frente define a velocidade-alvo
    let turn = 0;
    for (let q = k; q < Math.min(pts.length - 1, k + 8); q++) {
      const a1 = Math.atan2(pts[q][0] - pts[q - 1][0], pts[q][2] - pts[q - 1][2]);
      const a2 = Math.atan2(pts[q + 1][0] - pts[q][0], pts[q + 1][2] - pts[q][2]);
      let da = a2 - a1; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      turn += Math.abs(da);
    }
    const vAlvo = turn > .6 ? 2.5 : turn > .3 ? 4 : 7;
    const r = passoVeiculo(car, {acelerar: car.velocidade < vAlvo, frear: car.velocidade > vAlvo + 1, esquerda: e > .02, direita: e < -.02}, dt, pista);
    if (!r.ok) { blocks.push({motivo: r.motivo, at: [car.pos.x, car.pos.y, car.pos.z].map(v => +v.toFixed(2))}); if (blocks.length > 2) break; car.velocidade = 2; }
    maxDy = Math.max(maxDy, Math.abs(car.pos.y - yb));
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const wx = car.pos.x + fx * a * 1.6 + fz * b * .85, wz = car.pos.z + fz * a * 1.6 - fx * b * .85;
      const wy = pista(wx, wz); samples++; if (wy == null || Math.abs(wy - car.pos.y) > .35) off++;
    }
    while (k < pts.length && Math.hypot(pts[k][0] - car.pos.x, pts[k][2] - car.pos.z) < 2.5) k++;
    t += dt;
  }
  return {ok: k >= pts.length && !blocks.length, completed: k >= pts.length, blocks, maxDy, off, samples, length_m: L};
}

const lanes = new Map(doc.road_network.lanes.map(l => [l.id, l]));
const res = {lanes: [], connectors: []};
for (const l of doc.road_network.lanes) res.lanes.push({id: l.id, ...drive(l.points)});
const tail = (pts, m, fromEnd) => {
  const out = []; let acc = 0; const seq = fromEnd ? [...pts].reverse() : pts;
  for (let i = 0; i < seq.length; i++) { if (i) acc += Math.hypot(seq[i][0] - seq[i - 1][0], seq[i][2] - seq[i - 1][2]); out.push(seq[i]); if (acc > m) break; }
  return fromEnd ? out.reverse() : out;
};
for (const c of doc.road_network.connectors) {
  const a = lanes.get(c.from_lane), b = lanes.get(c.to_lane);
  const pts = [...tail(a.points, 12, true), ...c.points.slice(1, -1), ...tail(b.points, 12, false)];
  res.connectors.push({id: c.id, junction: c.junction, ...drive(pts)});
}

// pedestre: física Rapier com chão + lateral autorais
await RAPIER.init();
const world = new RAPIER.World({x: 0, y: -9.81, z: 0}); world.timestep = 1 / 60;
const {ground, lateral} = camadasFisicas(doc);
for (const m of [...ground, ...lateral]) world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(m.positions), new Uint32Array(m.indices)));
const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
const capsule = world.createCollider(RAPIER.ColliderDesc.capsule(.5, .32), body);
const ctl = world.createCharacterController(.025);
ctl.enableAutostep(.24, .3, false); ctl.enableSnapToGround(.35); ctl.setMaxSlopeClimbAngle(Math.PI / 4); ctl.setMinSlopeSlideAngle(Math.PI / 3);
const nodes = new Map(doc.navigation.nodes.map(n => [n.id, n]));
const edges = doc.navigation.edges.filter(e => nodes.has(e.from) && nodes.has(e.to));
const step = Math.max(1, Math.floor(edges.length / walkN));
const walks = [];
for (let i = 0; i < edges.length && walks.length < walkN; i += step) {
  const e = edges[i]; const a = nodes.get(e.from).position, b = nodes.get(e.to).position;
  body.setTranslation({x: a[0], y: a[1] + 1.2, z: a[2]}, true); body.setNextKinematicTranslation({x: a[0], y: a[1] + 1.2, z: a[2]});
  world.step();
  let vy = 0, t = 0, best = Infinity, lastProg = 0, minY = Infinity, stuck = false; const dt = 1 / 60;
  const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
  while (t < 10 + L / 1.5) {
    const p = body.translation(); const dx = b[0] - p.x, dz = b[2] - p.z, d = Math.hypot(dx, dz);
    if (d < .45) break;
    if (d < best - .05) { best = d; lastProg = t; }
    if (t - lastProg > 3) { stuck = true; break; }
    const sp = 3.8 * dt; vy = Math.max(-20, vy - 9.81 * dt);
    ctl.computeColliderMovement(capsule, {x: dx / d * sp, y: vy * dt, z: dz / d * sp});
    const mv = ctl.computedMovement(); if (ctl.computedGrounded()) vy = -.5;
    body.setNextKinematicTranslation({x: p.x + mv.x, y: p.y + mv.y, z: p.z + mv.z}); world.step();
    minY = Math.min(minY, p.y - .82); t += dt;
  }
  const p = body.translation();
  const fell = minY < Math.min(a[1], b[1]) - 1.0;
  walks.push({edge: `${e.from} -> ${e.to}`, kind: e.kind, ok: !stuck && !fell && Math.hypot(b[0] - p.x, b[2] - p.z) < .6, stuck, fell, seconds: +t.toFixed(2)});
}

const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);
const report = {
  schema: 'boas/authored-network-smoke-v1', file, date: new Date().toISOString(),
  lanes: {total: res.lanes.length, ok: res.lanes.filter(r => r.ok).length,
    km: +(sum(res.lanes, r => r.length_m || 0) / 1000).toFixed(2),
    wheel_off_pct: +(100 * sum(res.lanes, r => r.off || 0) / Math.max(1, sum(res.lanes, r => r.samples || 0))).toFixed(2),
    max_dy_step_m: +Math.max(0, ...res.lanes.map(r => r.maxDy || 0)).toFixed(3),
    failures: res.lanes.filter(r => !r.ok).slice(0, 60)},
  connectors: {total: res.connectors.length, ok: res.connectors.filter(r => r.ok).length,
    wheel_off_pct: +(100 * sum(res.connectors, r => r.off || 0) / Math.max(1, sum(res.connectors, r => r.samples || 0))).toFixed(2),
    max_dy_step_m: +Math.max(0, ...res.connectors.map(r => r.maxDy || 0)).toFixed(3),
    failures: res.connectors.filter(r => !r.ok).slice(0, 60)},
  walks: {total: walks.length, ok: walks.filter(w => w.ok).length, stuck: walks.filter(w => w.stuck).length,
    fell: walks.filter(w => w.fell).length, failures: walks.filter(w => !w.ok).slice(0, 60)},
};
report.passed = report.lanes.ok === report.lanes.total && report.connectors.ok === report.connectors.total &&
  report.walks.ok === report.walks.total;
writeFileSync(join(outDir, 'network-smoke-report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({passed: report.passed,
  lanes: `${report.lanes.ok}/${report.lanes.total} (${report.lanes.km} km, rodas fora ${report.lanes.wheel_off_pct}%)`,
  connectors: `${report.connectors.ok}/${report.connectors.total} (rodas fora ${report.connectors.wheel_off_pct}%)`,
  walks: `${report.walks.ok}/${report.walks.total} (presos ${report.walks.stuck}, quedas ${report.walks.fell})`}, null, 1));
process.exit(report.passed ? 0 : 2);
