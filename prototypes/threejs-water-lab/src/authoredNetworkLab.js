// Teste real da rede autoral inteira no runtime Three.js: cidade GLB,
// recorte do terreno antigo, física Rapier (createUrbanPhysics), jogador
// real (UrbanPlayer) e veículo (veiculoCore). ?mode=before|after.
// Exposto em window.__NET_LAB__ para scripts/smoke-authored-network-live.mjs.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createUrbanPhysics} from './physics/urbanWorld.js';
import {UrbanPlayer} from './urbanPlayer.js';
import {criarVeiculo, entrar, passoVeiculo} from './veiculoCore.js';
import {createRenderInfoTracker} from './renderInfo.mjs';
import {
  carregarAuthoredStreets, aplicarAuthoredStreets, criarObjetoAuthoredStreets,
  recortarCenaSobAutoral, amostradorPista, carregarRedeAutoral, carregarRecortePreparado,
  aplicarRecortePreparado, AUTHORED_NETWORK_URL,
} from './authoredStreets.js';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') === 'before' ? 'before' : 'after';
const URL_REDE = '/world/releases/authored-streets/mvp-network.json';
// SSOT (V8): dimensoes do asset, nao copia a mao.
const CAR_DIMS = (await (await fetch('/assets/vehicles/car-v14.json')).json()).dimensions_m;
const etapas = {};
let t = performance.now();
const marca = n => { const a = performance.now(); etapas[n] = Math.round(a - t); t = a; };

const slice = await (await fetch('/data/urban_slice.json')).json();
// ?gate=relatorio: SÓ laboratório — mede a jogabilidade de uma candidata que
// ainda reprova gates (status real registrado no relatório). O jogo (?ruas=1)
// continua fail-closed.
// ?fonte=pacote: carrega o pacote setorizado (o mesmo caminho do jogo) e o
// recorte visual preparado offline; ?recorte=vivo força o recorte ao vivo.
const fontePacote = params.get('fonte') === 'pacote';
let doc, cargaPacote = null;
if (fontePacote) {
  const r = await carregarRedeAutoral(fetch.bind(window), AUTHORED_NETWORK_URL,
    {aceitarParcial: params.get('gate') === 'relatorio'});
  cargaPacote = r.resumo;
  if (!r.doc) throw new Error('pacote da rede: ' + r.resumo.erro);
  doc = r.doc;
} else if (params.get('gate') === 'relatorio') {
  doc = await (await fetch(URL_REDE)).json();
} else {
  const rede = await carregarAuthoredStreets(fetch.bind(window), URL_REDE, {aceitarParcial: true});
  if (!rede.resumo.loaded) throw new Error('rede autoral: ' + rede.resumo.erro);
  doc = rede.doc;
}
marca('carregar_json');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbdd5e0); scene.fog = new THREE.Fog(0xbdd5e0, 220, 900);
const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, .08, 1500);
camera.rotation.order = 'YXZ';
const renderer = new THREE.WebGLRenderer({antialias: true, preserveDrawingBuffer: true});
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.querySelector('#app').appendChild(renderer.domElement);
scene.add(new THREE.HemisphereLight(0xd6ebff, 0x726954, 2.5));
const sun = new THREE.DirectionalLight(0xfff0d5, 2.8); sun.position.set(-80, 200, -100); scene.add(sun);

const city = (await new GLTFLoader().loadAsync('/assets/city/salvador_lacerda_mvp_r30a11_full.glb')).scene;
scene.add(city);
marca('carregar_glb');
let config = slice, recorte = null;
if (mode === 'after') {
  config = aplicarAuthoredStreets(slice, doc).config;
  marca('aplicar_fisica');
  if (fontePacote && params.get('recorte') !== 'vivo') {
    const pr = await carregarRecortePreparado(fetch.bind(window), AUTHORED_NETWORK_URL.replace('manifest.json', 'glb-clip.json'));
    marca('carregar_recorte_preparado');
    recorte = aplicarRecortePreparado(city, doc, pr.pacote);
    recorte.erroPacote = pr.erro;
  } else recorte = recortarCenaSobAutoral(city, doc);
  marca('recortar_glb');
  scene.add(criarObjetoAuthoredStreets(doc));
  marca('criar_malha');
  if (params.get('costa') === '1') {
    const {carregarCostaSetores, aplicarCostaColisao, recortarCenaPelaCosta, criarObjetoCosta} = await import('./coastRuntime.js');
    const r = await carregarCostaSetores(fetch.bind(window));
    if (!r.costa) throw new Error('costa: ' + r.erro);
    config = aplicarCostaColisao(config, r.costa).config;
    recortarCenaPelaCosta(city, r.costa, THREE); scene.add(criarObjetoCosta(THREE, r.costa));
    marca('costa');
  }
}
const physics = await createUrbanPhysics(config, CAR_DIMS);
marca('rapier');
const player = new UrbanPlayer(camera, {unlock() {}, lock() {}}, physics, config);
const info = createRenderInfoTracker();

function renderOnce() {
  info.beginFrame(renderer.info); renderer.render(scene, camera); info.endFrame(renderer.info);
  return {calls: renderer.info.render.calls, triangles: renderer.info.render.triangles};
}
function setView(pos, target) {
  camera.position.set(...pos); camera.lookAt(...target);
  return {...renderOnce(), contextLost: renderer.getContext().isContextLost()};
}
function fps(frames = 40) {
  const gl = renderer.getContext(); const px = new Uint8Array(4);
  renderOnce(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const t0 = performance.now();
  for (let i = 0; i < frames; i++) { renderOnce(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
  const ms = (performance.now() - t0) / frames;
  return {frame_ms: ms, fps: 1000 / ms};
}

// --------------------------------------------------------------- navegação
const navNodes = new Map(doc.navigation.nodes.map(n => [n.id, n]));
const adj = new Map();
for (const e of doc.navigation.edges) for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
  if (!adj.has(a)) adj.set(a, []); adj.get(a).push(b);
}
function caminho(a, b) {
  const dist = new Map([[a, 0]]), prev = new Map(), fila = [[0, a]];
  while (fila.length) {
    let bi = 0; for (let i = 1; i < fila.length; i++) if (fila[i][0] < fila[bi][0]) bi = i;
    const [d, u] = fila.splice(bi, 1)[0];
    if (u === b) break; if (d > dist.get(u)) continue;
    for (const to of adj.get(u) || []) {
      const p = navNodes.get(u).position, q = navNodes.get(to).position;
      const nd = d + Math.hypot(p[0] - q[0], p[2] - q[2]);
      if (nd < (dist.get(to) ?? Infinity)) { dist.set(to, nd); prev.set(to, u); fila.push([nd, to]); }
    }
  }
  if (!dist.has(b)) return null;
  const out = [b]; while (out[0] !== a) out.unshift(prev.get(out[0]));
  return {ids: out, metros: dist.get(b)};
}
function teleport(p) {
  physics.body.setTranslation({x: p[0], y: p[1] + .82, z: p[2]}, true);
  physics.body.setNextKinematicTranslation({x: p[0], y: p[1] + .82, z: p[2]});
  player.velocityY = 0; physics.world.step();
}
function walk(aId, bId, maxSeconds = null) {
  const c = caminho(aId, bId); if (!c) return {erro: 'sem caminho'};
  if (maxSeconds == null) maxSeconds = 60 + c.metros / 1.0;   // proporcional à rota
  const pts = c.ids.map(id => navNodes.get(id).position);
  teleport(pts[0]);
  const dt = 1 / 60; const log = {metros_rota: Math.round(c.metros), nos: pts.length, maxDyFrame: 0, falls0: player.falls, reached: 0};
  let k = 1, tt = 0, best = Infinity, lastProg = 0, prevY = player.feet[1], frames = 0, travel = 0;
  let px = player.feet[0], pz = player.feet[2];
  while (k < pts.length && tt < maxSeconds) {
    const f = player.feet, tg = pts[k];
    const dx = tg[0] - f[0], dz = tg[2] - f[2], d = Math.hypot(dx, dz);
    if (d < .45) { k++; log.reached++; best = Infinity; lastProg = tt; continue; }
    if (d < best - .05) { best = d; lastProg = tt; }
    if (tt - lastProg > 3) { log.preso = {em: f.map(v => +v.toFixed(2)), alvo: tg, no: c.ids[k]}; break; }
    camera.rotation.set(0, Math.atan2(-dx, -dz), 0);
    player.keys.clear(); player.keys.add('KeyW');
    player.update(dt); physics.world.step(); player.syncCamera();
    tt += dt; frames++;
    const y = player.feet[1];
    if (frames > 15 && Math.abs(y - prevY) > log.maxDyFrame) { log.maxDyFrame = Math.abs(y - prevY); log.maxDyAt = player.feet.map(v => +v.toFixed(2)); }
    prevY = y;
    travel += Math.hypot(player.feet[0] - px, player.feet[2] - pz); px = player.feet[0]; pz = player.feet[2];
  }
  player.keys.clear();
  log.quedas = player.falls - log.falls0; log.segundos = +tt.toFixed(1); log.completo = k >= pts.length;
  log.metros_andados = Math.round(travel);
  return log;
}

// ----------------------------------------------------------------- direção
const lanes = new Map(doc.road_network.lanes.map(l => [l.id, l]));
const saidas = new Map();
for (const c of doc.road_network.connectors) { if (!saidas.has(c.from_lane)) saidas.set(c.from_lane, []); saidas.get(c.from_lane).push(c); }
const pista = amostradorPista(doc);
function cortarFaixa(pts, inicio = 0, fim = 0) {
  // recorta a polilinha: tira `inicio` m do começo e `fim` m do final
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]));
  const tot = cum[cum.length - 1], a = Math.min(inicio, tot), b = Math.max(a, tot - fim);
  const at = s => { let i = 1; while (i < pts.length - 1 && cum[i] < s) i++;
    const t = Math.min(1, Math.max(0, (s - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1])));
    return [0, 1, 2].map(k => pts[i - 1][k] + (pts[i][k] - pts[i - 1][k]) * t); };
  const out = [at(a)];
  for (let i = 0; i < pts.length; i++) if (cum[i] > a + 1e-6 && cum[i] < b - 1e-6) out.push(pts[i]);
  out.push(at(b));
  return out;
}
function rotaCarro(laneId, nLanes, seed) {
  // conversões do dado podem sair antes do fim da faixa e entrar depois do
  // início (depart_before_end_m / join_after_start_m): a rota corta as faixas
  let rnd = seed >>> 0; const r = () => ((rnd = (rnd * 1664525 + 1013904223) >>> 0) / 4294967296);
  const pts = []; let id = laneId, entrada = 0; const seq = [];
  for (let i = 0; i < nLanes && id; i++) {
    const l = lanes.get(id); seq.push(id);
    const op = (saidas.get(id) || []).filter(c => lanes.has(c.to_lane));
    const c = op.length && i < nLanes - 1 ? op[Math.floor(r() * op.length)] : null;
    const trecho = cortarFaixa(l.points, entrada, c ? (c.depart_before_end_m || 0) : 0);
    pts.push(...(pts.length ? trecho.slice(1) : trecho));
    if (!c) break;
    pts.push(...c.points.slice(1, -1));
    id = c.to_lane; entrada = c.join_after_start_m || 0;
  }
  return {pts, seq};
}

function drive(laneId, nLanes = 12, seed = 1) {
  // motorista de teste: pure pursuit sobre a trajetória (faixas + conversões
  // do dado), esterço pelo entre-eixos real, velocidade pela curvatura
  const {pts, seq} = rotaCarro(laneId, nLanes, seed);
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]));
  const total = cum[cum.length - 1];
  const at = sAlvo => { let i = 1; while (i < pts.length - 1 && cum[i] < sAlvo) i++;
    const t = Math.min(1, Math.max(0, (sAlvo - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1])));
    return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][2] + (pts[i][2] - pts[i - 1][2]) * t]; };
  const s = pts[0]; const h = Math.atan2(pts[1][0] - s[0], pts[1][2] - s[2]);
  const car = criarVeiculo({x: s[0], y: pista(s[0], s[2]) ?? s[1], z: s[2], heading: h,
    comprimento: CAR_DIMS[2], largura: CAR_DIMS[0], altura: CAR_DIMS[1]});
  entrar(car);
  const L = car.config.distanciaEixos;
  const dt = 1 / 60; let tt = 0, dist = 0, maxDy = 0, frames = 0, off = 0, falha = null, maxDyAt = null, sCar = 0, seg = 1;
  while (tt < 900) {
    // projeção na trajetória (só para frente)
    let best = Infinity, bs = sCar;
    for (let i = Math.max(1, seg - 2); i < Math.min(pts.length, seg + 30); i++) {
      const a = pts[i - 1], b = pts[i], ex = b[0] - a[0], ez = b[2] - a[2], L2 = ex * ex + ez * ez || 1e-9;
      const t = Math.max(0, Math.min(1, ((car.pos.x - a[0]) * ex + (car.pos.z - a[2]) * ez) / L2));
      const d = Math.hypot(a[0] + ex * t - car.pos.x, a[2] + ez * t - car.pos.z);
      if (d < best) { best = d; bs = cum[i - 1] + t * Math.sqrt(L2); seg = i; }
    }
    sCar = Math.max(sCar, bs);
    if (sCar >= total - 1.0) break;
    const la = 2.5 + Math.abs(car.velocidade) * 0.45;
    const [tx, tz] = at(sCar + la);
    // ângulo para o alvo no referencial do carro (eixo traseiro ~ centro)
    const ang = Math.atan2(tx - car.pos.x, tz - car.pos.z);
    let alpha = ang - car.heading; while (alpha > Math.PI) alpha -= 2 * Math.PI; while (alpha < -Math.PI) alpha += 2 * Math.PI;
    const ld = Math.hypot(tx - car.pos.x, tz - car.pos.z) || 1e-6;
    const steer = Math.max(-car.config.estercoMax, Math.min(car.config.estercoMax, Math.atan2(2 * L * Math.sin(alpha), ld)));
    // velocidade: curvatura máxima nos próximos 15 m
    let kmax = 0;
    for (let d = 2; d <= 15; d += 2.5) {
      const p0 = at(sCar + d - 2), p1 = at(sCar + d), p2 = at(sCar + d + 2);
      const a1 = Math.atan2(p1[0] - p0[0], p1[1] - p0[1]), a2 = Math.atan2(p2[0] - p1[0], p2[1] - p1[1]);
      let da = a2 - a1; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      kmax = Math.max(kmax, Math.abs(da) / 2);
    }
    const vmax = Math.max(2, Math.min(11, Math.sqrt(2.2 / Math.max(kmax, 1e-4))));
    const y0 = car.pos.y, x0 = car.pos.x, z0 = car.pos.z;
    const r = passoVeiculo(car, {acelerar: car.velocidade < vmax - 0.3, frear: car.velocidade > vmax + 0.5,
      esquerda: steer > car.esterco + 0.01, direita: steer < car.esterco - 0.01}, dt, (x, z) => pista(x, z));
    if (!r.ok) { falha = {motivo: r.motivo, em: [car.pos.x, car.pos.y, car.pos.z].map(v => +v.toFixed(2)), s: +sCar.toFixed(1)}; break; }
    tt += dt; frames++;
    const dy = Math.abs(car.pos.y - y0); if (frames > 5 && dy > maxDy) { maxDy = dy; maxDyAt = [car.pos.x, car.pos.z].map(v => +v.toFixed(1)); }
    dist += Math.hypot(car.pos.x - x0, car.pos.z - z0);
    const c = Math.cos(car.heading), s2 = Math.sin(car.heading);
    for (const [lx, lz] of [[-.9, 1.6], [.9, 1.6], [-.9, -1.6], [.9, -1.6]]) {
      if (pista(car.pos.x + lx * c + lz * s2, car.pos.z - lx * s2 + lz * c) == null) off++;
    }
    if (tt > 20 && dist < 1) { falha = {motivo: 'parado', em: [car.pos.x, car.pos.z]}; break; }
  }
  if (!falha && sCar < total - 1.0) falha = {motivo: 'tempo', s: sCar};
  return {faixas: seq.length, metros_rota: Math.round(total), metros: Math.round(dist), segundos: +tt.toFixed(1), completo: !falha,
    falha, maxDyPasso: +maxDy.toFixed(3), maxDyAt, rodasForaPct: +(100 * off / Math.max(1, frames * 4)).toFixed(2)};
}

const comp = (() => {   // maior componente da navegação
  const seen = new Set(); let best = [];
  for (const id of navNodes.keys()) {
    if (seen.has(id)) continue; const q = [id], cur = []; seen.add(id);
    while (q.length) { const u = q.pop(); cur.push(u); for (const v of adj.get(u) || []) if (!seen.has(v)) { seen.add(v); q.push(v); } }
    if (cur.length > best.length) best = cur;
  }
  return best;
})();

window.__NET_LAB__ = {
  scene, city, camera, mode, etapas, recorte: Array.isArray(recorte) ? recorte.length : recorte, cargaPacote, setView, fps, walk, drive,
  componente: comp, lanes: [...lanes.keys()], status: doc.status, sceneTriangles: () => renderer.info.render.triangles,
};
document.querySelector('#hud').textContent = 'rede autoral ' + mode + ' ' + doc.status;
window.__NET_LAB_READY__ = true;
