// Teste real dos modos de câmera: cidade GLB, física Rapier, UrbanPlayer real,
// cameraTopDown + cameraModos. Exposto em window.__CAM_LAB__.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import RAPIER from '../vendor/rapier3d-compat/rapier.es.js';
import {createUrbanPhysics} from './physics/urbanWorld.js';
import {UrbanPlayer} from './urbanPlayer.js';
import {createTopDownCamera, createPlayerAvatar} from './cameraTopDown.js';
import {criarCameraModos, criarRaycastRapier} from './cameraModos.js';
import {MODOS} from './cameraVocabulario.js';

const slice = await (await fetch('/data/urban_slice.json')).json();
const scene = new THREE.Scene(); scene.background = new THREE.Color(0xbdd5e0); scene.fog = new THREE.Fog(0xbdd5e0, 220, 900);
const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, .08, 1100); camera.rotation.order = 'YXZ';
const renderer = new THREE.WebGLRenderer({antialias: true, preserveDrawingBuffer: true});
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
document.querySelector('#app').appendChild(renderer.domElement);
scene.add(new THREE.HemisphereLight(0xd6ebff, 0x726954, 2.5));
const sun = new THREE.DirectionalLight(0xfff0d5, 2.8); sun.position.set(-80, 200, -100); scene.add(sun);
scene.add((await new GLTFLoader().loadAsync('/assets/city/salvador_lacerda_mvp_r30a11_full.glb')).scene);

const carDims = (await (await fetch('/assets/vehicles/car-v14.json')).json()).dimensions_m; // SSOT (V8)
const physics = await createUrbanPhysics(slice, carDims);
const player = new UrbanPlayer(camera, {unlock() {}, lock() {}}, physics, slice);
const avatar = createPlayerAvatar(scene);
const topDown = createTopDownCamera({camera, domElement: renderer.domElement});
const raycast = criarRaycastRapier(physics.world, RAPIER, {ignorarCorpo: physics.body});
const cam = criarCameraModos({camera, topDown, avatar, raycast, domElement: renderer.domElement});
cam.set('top-down', player.feet);

const alvo = () => player.feet;
function passo(n = 1, dt = 1 / 60) {
  for (let i = 0; i < n; i++) {
    player.update(dt); physics.world.step();
    if (!cam.update(dt, alvo())) player.syncCamera();
  }
}
const info = () => { const f = alvo(); return {modo: cam.mode, pes: f.map(v => +v.toFixed(3)), cam: camera.position.toArray().map(v => +v.toFixed(3)), snap: cam.snapshot()}; };
function render() { renderer.render(scene, camera); return {calls: renderer.info.render.calls}; }
function set(modo) { return cam.set(modo, alvo()); }
function teleport(p, yaw = null) {
  physics.body.setTranslation({x: p[0], y: p[1] + .82, z: p[2]}, true);
  physics.body.setNextKinematicTranslation({x: p[0], y: p[1] + .82, z: p[2]});
  player.velocityY = 0; physics.world.step(); if (yaw != null) camera.rotation.set(camera.rotation.x, yaw, 0);
}
// câmera livre? raio do pivô (cabeça) até a câmera sem acertar nada e ponto da câmera fora de sólido
function cameraLivre() {
  const f = alvo(), o = [f[0], f[1] + 1.6, f[2]], c = camera.position.toArray();
  const d = [c[0] - o[0], c[1] - o[1], c[2] - o[2]], L = Math.hypot(...d) || 1e-6;
  const hit = raycast(o, d.map(v => v / L), L);
  return {dist: +L.toFixed(3), bloqueio: hit != null && hit < L - 0.05, hit};
}
// andar com W por N s e medir: queda, câmera livre, direção do movimento vs câmera
function andar(segundos, tecla = 'KeyW') {
  const t0 = alvo(), falls0 = player.falls; let minDist = 1e9, bloqueios = 0, quadros = 0, dots = [];
  player.keys.add(tecla); let ant = alvo();
  for (let i = 0; i < segundos * 60; i++) {
    passo(1);
    const a = alvo(), mv = [a[0] - ant[0], a[2] - ant[2]], m = Math.hypot(...mv);
    if (m > 1e-4) { const fw = new THREE.Vector3(); camera.getWorldDirection(fw); fw.y = 0; fw.normalize(); dots.push((mv[0] * fw.x + mv[1] * fw.z) / m); }
    ant = a; const l = cameraLivre(); if (l.bloqueio) bloqueios++; minDist = Math.min(minDist, l.dist); quadros++;
  }
  player.keys.delete(tecla);
  const t1 = alvo();
  return {metros: +Math.hypot(t1[0] - t0[0], t1[2] - t0[2]).toFixed(2), quedas: player.falls - falls0, bloqueios, quadros, distMin: +minDist.toFixed(3),
    dotMedio: dots.length ? +(dots.reduce((a, b) => a + b, 0) / dots.length).toFixed(3) : null};
}
window.__CAM_LAB__ = {info, passo, render, set, teleport, andar, cameraLivre, cam, camera, player, physics, MODOS, spawn: slice.spawn};
document.querySelector('#hud').textContent = 'câmera modos';
window.__CAM_LAB_READY__ = true;
