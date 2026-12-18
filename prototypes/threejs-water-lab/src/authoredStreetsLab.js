// Laboratório isolado das ruas autorais — antes/depois e smoke vivo.
// Reusa a física existente (Rapier via createUrbanPhysics, UrbanPlayer,
// veiculoCore) sem alterá-la. Exposto em window.__STREETS_LAB__ para o
// smoke (scripts/smoke-authored-streets.mjs).
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createUrbanPhysics} from './physics/urbanWorld.js';
import {UrbanPlayer} from './urbanPlayer.js';
import {criarVeiculo, entrar, passoVeiculo} from './veiculoCore.js';
import {createRenderInfoTracker} from './renderInfo.mjs';
import {
  carregarAuthoredStreets, aplicarAuthoredStreets, criarObjetoAuthoredStreets,
  recortarCenaSobAutoral, amostradorPista, amostradorMalhas,
} from './authoredStreets.js';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') === 'before' ? 'before' : 'after';
const hud = document.querySelector('#hud');
// SSOT (V8): dimensoes do asset, nao copia a mao.
const CAR_DIMS = (await (await fetch('/assets/vehicles/car-v14.json')).json()).dimensions_m;

const slice = await (await fetch('/data/urban_slice.json')).json();
const authored = await carregarAuthoredStreets(fetch.bind(window));
if (!authored.resumo.loaded) throw new Error('ruas autorais: ' + authored.resumo.erro);
const doc = authored.doc;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbdd5e0); scene.fog = new THREE.Fog(0xbdd5e0, 170, 650);
const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, .08, 1100);
camera.rotation.order = 'YXZ';
const renderer = new THREE.WebGLRenderer({antialias: true, preserveDrawingBuffer: true});
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.querySelector('#app').appendChild(renderer.domElement);
scene.add(new THREE.HemisphereLight(0xd6ebff, 0x726954, 2.5));
const sun = new THREE.DirectionalLight(0xfff0d5, 2.8); sun.position.set(-80, 200, -100); scene.add(sun);

const t0 = performance.now();
const city = (await new GLTFLoader().loadAsync('/assets/city/salvador_lacerda_mvp_r30a11_full.glb')).scene;
scene.add(city);
let config = slice, recorte = [], aplicado = null, streetsObj = null;
if (mode === 'after') {
  aplicado = aplicarAuthoredStreets(slice, doc);
  config = aplicado.config;
  const tc = performance.now();
  recorte = recortarCenaSobAutoral(city, doc);
  recorte.push({ms: performance.now() - tc});
  streetsObj = criarObjetoAuthoredStreets(doc); scene.add(streetsObj);
}
const loadMs = performance.now() - t0;

const physics = await createUrbanPhysics(config, CAR_DIMS);
const player = new UrbanPlayer(camera, {unlock() {}, lock() {}}, physics, config);
const info = createRenderInfoTracker();

function renderOnce() {
  info.beginFrame(renderer.info); renderer.render(scene, camera); info.endFrame(renderer.info);
  return info.snapshot ? info.snapshot() : {calls: renderer.info.render.calls, triangles: renderer.info.render.triangles};
}
function setView(pos, target) {
  camera.position.set(...pos); camera.lookAt(...target);
  const r = renderOnce(); return {...r, contextLost: renderer.getContext().isContextLost()};
}
function fps(frames = 60) {
  const gl = renderer.getContext(); const px = new Uint8Array(4);
  renderOnce(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const t = performance.now();
  for (let i = 0; i < frames; i++) { renderOnce(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
  const ms = (performance.now() - t) / frames;
  return {frame_ms: ms, fps: 1000 / ms, frames};
}

// ------------------------------------------------------------------ smoke
const footprints = (slice.obstacles || []).map(o => {
  const v = o.vertices || []; const n = v.length / 3 / 2; const ring = [];
  for (let i = 0; i < n; i++) ring.push([v[3 * i], v[3 * i + 2]]);
  return {id: o.name, ring};
});
function inside(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < (xj - xi) * (p[1] - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}
const navNodes = new Map(doc.navigation.nodes.map(n => [n.id, n]));
const adj = new Map();
for (const e of doc.navigation.edges) {
  for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a).push({to: b, kind: e.kind});
  }
}
function caminho(a, b) {
  const dist = new Map([[a, 0]]), prev = new Map(), fila = [[0, a]];
  while (fila.length) {
    fila.sort((x, y) => x[0] - y[0]); const [d, u] = fila.shift();
    if (u === b) break; if (d > dist.get(u)) continue;
    for (const {to} of adj.get(u) || []) {
      const p = navNodes.get(u).position, q = navNodes.get(to).position;
      const nd = d + Math.hypot(p[0] - q[0], p[2] - q[2]);
      if (nd < (dist.get(to) ?? Infinity)) { dist.set(to, nd); prev.set(to, u); fila.push([nd, to]); }
    }
  }
  if (!dist.has(b)) return null;
  const out = [b]; while (out[0] !== a) out.unshift(prev.get(out[0]));
  return out;
}
const ground = config.surfaces;
function teleport(p) {
  physics.body.setTranslation({x: p[0], y: p[1] + .82, z: p[2]}, true);
  physics.body.setNextKinematicTranslation({x: p[0], y: p[1] + .82, z: p[2]});
  player.velocityY = 0; physics.world.step();
}
function walkTo(points, {maxSeconds = 120, tol = .45} = {}) {
  const dt = 1 / 60; const log = {frames: 0, maxDyFrame: 0, wallHits: 0, stuck: null, falls0: player.falls, reached: 0, minY: Infinity, maxY: -Infinity};
  let k = 0, last = null, lastProgressT = 0, bestD = Infinity, t = 0;
  let prevY = player.feet[1];
  while (k < points.length && t < maxSeconds) {
    const f = player.feet, tgt = points[k];
    const dx = tgt[0] - f[0], dz = tgt[2] - f[2], d = Math.hypot(dx, dz);
    if (d < tol) { k++; log.reached++; bestD = Infinity; lastProgressT = t; continue; }
    if (d < bestD - .05) { bestD = d; lastProgressT = t; }
    if (t - lastProgressT > 3) { log.stuck = {at: f, target: tgt, waypoint: k}; break; }
    camera.rotation.set(0, Math.atan2(-dx, -dz), 0);
    player.keys.clear(); player.keys.add('KeyW');
    player.update(dt); physics.world.step(); player.syncCamera();
    t += dt; log.frames++;
    const y = player.feet[1];
    // os 15 primeiros quadros são o assentamento após teletransporte
    if (log.frames > 15 && Math.abs(y - prevY) > log.maxDyFrame) { log.maxDyFrame = Math.abs(y - prevY); log.maxDyAt = player.feet; log.maxDyWaypoint = k; }
    prevY = y;
    log.minY = Math.min(log.minY, y); log.maxY = Math.max(log.maxY, y);
    const p = [player.feet[0], player.feet[2]];
    for (const fp of footprints) if (inside(p, fp.ring)) { log.wallHits++; break; }
  }
  player.keys.clear();
  log.falls = player.falls - log.falls0; log.seconds = t; log.complete = k >= points.length; log.final = player.feet;
  return log;
}
function walkSmoke() {
  const cross = doc.crossings.find(c => c.id === 'slice-crossing-chile');
  const ch = cross.chain;
  const left = [...navNodes.values()].filter(n => n.id.startsWith('sw:' + ch + '|left|')).sort((a, b) => parseFloat(a.id.split('|').pop()) - parseFloat(b.id.split('|').pop()));
  const right = [...navNodes.values()].filter(n => n.id.startsWith('sw:' + ch + '|right|')).sort((a, b) => parseFloat(a.id.split('|').pop()) - parseFloat(b.id.split('|').pop()));
  const start = left[left.length - 1].id, end = right[right.length - 1].id;
  const path = caminho(start, end);
  const pts = path.map(id => navNodes.get(id).position);
  teleport(pts[0]);
  const sidewalkAndCross = walkTo(pts.slice(1));
  // descer e subir o meio-fio fora da travessia (sem parede invisível)
  const mid = right[Math.floor(right.length / 2)].position;
  const sec = doc.sections.find(s => s.chain === ch);
  const roadPt = (() => {
    // ponto 2,2 m para dentro da pista, perpendicular ao meio-fio
    const a = navNodes.get(right[Math.floor(right.length / 2) - 1]?.id || right[0].id).position;
    const dirx = mid[0] - a[0], dirz = mid[2] - a[2], L = Math.hypot(dirx, dirz) || 1;
    const nx = dirz / L, nz = -dirx / L;   // normal (aponta para algum lado)
    const off = sec.sidewalk_right_m / 2 + 2.2;
    const c1 = [mid[0] + nx * off, mid[1], mid[2] + nz * off], c2 = [mid[0] - nx * off, mid[1], mid[2] - nz * off];
    const pista = amostradorPista(doc);
    return pista(c1[0], c1[2]) != null ? [c1[0], pista(c1[0], c1[2]), c1[2]] : [c2[0], pista(c2[0], c2[2]), c2[2]];
  })();
  teleport(mid);
  const curbDown = walkTo([roadPt], {maxSeconds: 15});
  const curbUp = walkTo([mid], {maxSeconds: 15});
  return {path, waypoints: pts.length, sidewalkAndCross, curbDown, curbUp, curbStepM: doc.params.curb_height_m};
}
function driveSmoke() {
  const plano = [
    'chain:way-231091547-seg-4..way-231091547-seg-6', 'chain:way-30968017-seg-0..way-30968017-seg-2',
    'chain:way-231091546-seg-0..way-231091546-seg-1', 'chain:way-158089951-seg-0..way-158089951-seg-1',
    'chain:way-158089951-seg-2..way-158089951-seg-2', 'chain:way-231091558-seg-0..way-231091558-seg-0'];
  const lanes = new Map(doc.road_network.lanes.map(l => [l.id, l]));
  const conns = doc.road_network.connectors;
  const pts = [];
  for (let i = 0; i < plano.length; i++) {
    const lane = lanes.get('lane:' + plano[i] + ':0'); pts.push(...lane.points);
    const next = plano[(i + 1) % plano.length];
    const c = conns.find(c => c.from_lane === lane.id && c.to_lane === 'lane:' + next + ':0');
    if (!c) return {ok: false, erro: 'sem conector ' + lane.id + ' -> ' + next};
    pts.push(...c.points.slice(1, -1));
  }
  // antes: a fita road do slice; depois: pista autoral (pista+sarjeta+cruzamento)
  const pista = mode === 'after' ? amostradorPista(doc) : amostradorMalhas(slice.surfaces.filter(m => m.role === 'road'));
  const s = pts[0]; const h = Math.atan2(pts[1][0] - s[0], pts[1][2] - s[2]);
  const car = criarVeiculo({x: s[0], y: pista(s[0], s[2]) ?? s[1], z: s[2], heading: h,
    comprimento: CAR_DIMS[2], largura: CAR_DIMS[0], altura: CAR_DIMS[1]});
  entrar(car);
  const dt = 1 / 60; let k = 1, t = 0, dist = 0, blocks = [], maxDy = 0, maxDev = 0, maxGrade = 0;
  // apoio das 4 rodas na pista (sem roda no vazio/meio-fio)
  let wheelOff = 0, frames = 0, maxDyAt = null; const offAt = [];
  while (k < pts.length && t < 400) {
    // pure pursuit, lookahead 6 m
    let j = k; while (j < pts.length - 1 && Math.hypot(pts[j][0] - car.pos.x, pts[j][2] - car.pos.z) < 6) j++;
    const tg = pts[j];
    const ang = Math.atan2(tg[0] - car.pos.x, tg[2] - car.pos.z);
    let e = ang - car.heading; while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI;
    const entrada = {acelerar: car.velocidade < 7, frear: car.velocidade > 9, esquerda: e > .02, direita: e < -.02};
    const y0 = car.pos.y, x0 = car.pos.x, z0 = car.pos.z;
    const r = passoVeiculo(car, entrada, dt, pista);
    if (!r.ok) { blocks.push({t, motivo: r.motivo, pos: [car.pos.x, car.pos.y, car.pos.z]}); if (blocks.length > 5) break; car.velocidade = 2; }
    const step = Math.hypot(car.pos.x - x0, car.pos.z - z0); dist += step;
    if (Math.abs(car.pos.y - y0) > maxDy) { maxDy = Math.abs(car.pos.y - y0); maxDyAt = [car.pos.x, car.pos.y, car.pos.z, y0]; }
    if (step > .05) maxGrade = Math.max(maxGrade, Math.abs(car.pos.y - y0) / step);
    // desvio da faixa
    let dmin = Infinity; for (let q = Math.max(0, k - 3); q < Math.min(pts.length, k + 6); q++) dmin = Math.min(dmin, Math.hypot(pts[q][0] - car.pos.x, pts[q][2] - car.pos.z));
    maxDev = Math.max(maxDev, dmin);
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading), rx = fz, rz = -fx;
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const wx = car.pos.x + fx * a * 1.6 + rx * b * .85, wz = car.pos.z + fz * a * 1.6 + rz * b * .85;
      const wy = pista(wx, wz); if (wy == null || Math.abs(wy - car.pos.y) > .3) { wheelOff++; if (offAt.length < 40 && frames % 10 === 0) offAt.push([+wx.toFixed(1), +wz.toFixed(1), wy == null ? null : +(wy - car.pos.y).toFixed(2)]); }
    }
    frames++;
    while (k < pts.length && Math.hypot(pts[k][0] - car.pos.x, pts[k][2] - car.pos.z) < 3) k++;
    t += dt;
  }
  return {ok: k >= pts.length && blocks.length === 0, completed: k >= pts.length, seconds: t, distance_m: dist,
    route_points: pts.length, blocks, max_dy_per_step_m: maxDy, max_grade_driven: maxGrade,
    max_lane_deviation_m: maxDev, wheel_samples_off_road: wheelOff, wheel_samples: frames * 4, max_dy_at: maxDyAt, off_road_samples: offAt};
}

const lab = {
  mode, loadMs, recorte, aplicado: aplicado?.relatorio ?? null,
  streets: streetsObj?.userData?.stats ?? null, renderOnce, setView, fps, walkSmoke, driveSmoke,
  sceneTriangles() { let n = 0; scene.traverse(o => { if (o.isMesh && o.visible) n += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; }); return n; },
  views() {
    const ch = doc.profiles.find(p => p.chain.startsWith('chain:way-231091547-seg-4'));
    return ch;
  },
};
lab.scene = scene;
window.__STREETS_LAB__ = lab;
hud.textContent = `modo ${mode} — ruas autorais candidatas (approved=false)\n` +
  (lab.streets ? `${lab.streets.drawGroups} grupos, ${lab.streets.triangles} tri` : 'fita original do slice');
window.__STREETS_LAB_READY__ = true;
