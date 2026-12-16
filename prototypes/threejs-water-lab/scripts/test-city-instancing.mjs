import * as THREE from 'three';
import { optimizeSectorScene, aggregateInstancingStats } from '../src/runtime/cityInstancing.js';
let passed = 0, failed = 0;
const check = (name, condition) => { if (condition) { passed++; console.log('ok', name); } else { failed++; console.log('FAIL', name); } };
const material = new THREE.MeshStandardMaterial({ name: 'escada' });
const scene = new THREE.Group(); scene.name = 'city-cell--1--1';
const shared = new THREE.BoxGeometry(1, 0.2, 0.3);
for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(shared, material); m.name = `degrau ${i}`; m.position.set(i * 0.4, i * 0.17, 0); scene.add(m); }
const otherMaterial = new THREE.MeshStandardMaterial({ name: 'reboco' });
for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(1 + i * 0.1, 2, 1), otherMaterial); m.name = `volume ${i}`; m.position.set(40 + i * 2, 1, 40); scene.add(m); }
const semantic = new THREE.Mesh(shared, material); semantic.name = 'terreno protegido'; semantic.position.set(0, 5, 0); scene.add(semantic);
const elevator = new THREE.Mesh(shared, material); elevator.name = 'cabine'; elevator.userData.elevator_id = 'lacerda'; elevator.position.set(2, 5, 0); scene.add(elevator);
const stats = optimizeSectorScene(scene, { id: 'city-cell--1--1', role: 'visual-cell' });
check('instancing geometria identica', stats.instancedGroups === 1 && stats.instancedMeshes === 8);
check('merge material mesmo balde', stats.mergedGroups === 1);
check('meshes 16 -> 4', stats.meshesBefore === 16 && stats.meshesAfter === 4);
check('triangulos preservados', stats.trianglesBefore === stats.trianglesAfter && stats.trianglesBefore > 0);
check('semantico preservado', scene.children.some((o) => o.name === 'terreno protegido'));
check('elevador preservado', scene.children.some((o) => o.name === 'cabine'));
check('identidade fundida declarada', scene.children.some((o) => o.userData?.sourceCount === 6 && o.userData.sourceNames.length === 6));
const ground = new THREE.Group();
for (let i = 0; i < 6; i++) ground.add(new THREE.Mesh(shared, material));
const groundStats = optimizeSectorScene(ground, { id: 'ground-cell-0-0', role: 'ground-cell' });
check('ground intocado', groundStats.enabled === false && ground.children.length === 6);
const aggregate = aggregateInstancingStats([stats, groundStats]);
check('agregado calls salvos', aggregate.callsSavedEstimate === 12 && aggregate.sectors === 1);
// r11: volumes OSM estaticos fundem; outro game_role segue protegido.
const osmScene = new THREE.Group();
const osmMaterial = new THREE.MeshStandardMaterial({ name: 'MVP | volumes OSM existentes' });
for (let i = 0; i < 10; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(8, 12, 8), osmMaterial);
  m.name = `OSM | predio ${i}`; m.position.set(i * 12, 6, 0);
  m.userData.game_role = 'static_building_blockout';
  osmScene.add(m);
}
const dinamico = new THREE.Mesh(shared, material);
dinamico.name = 'porta movel'; dinamico.userData.game_role = 'dynamic_door';
osmScene.add(dinamico);
const osmStats = optimizeSectorScene(osmScene, { id: 'city-cell-0-0', role: 'visual-cell' });
check('OSM estatico funde balde 256 11 -> 2', osmStats.meshesBefore === 11 && osmStats.meshesAfter === 2);
check('game_role dinamico preservado', osmScene.children.some((o) => o.name === 'porta movel'));
const fundido = osmScene.children.find((o) => o.userData?.sourceCount === 10);
check('sourceBoxes por predio', fundido?.userData.sourceBoxes?.length === 10 &&
  Math.abs(fundido.userData.sourceBoxes[3].min.x - 32) < 0.001 &&
  Math.abs(fundido.userData.sourceBoxes[3].max.y - 12) < 0.001);
// r14: detalhe/esquadria com boas_location_id funde (identidade preservada);
// fachada com location segue protegida (tint por predio).
const detalheScene = new THREE.Group();
const inoxMaterial = new THREE.MeshStandardMaterial({ name: 'LAC R30B | inox escovado' });
for (let i = 0; i < 12; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1, 0.2), inoxMaterial);
  m.name = `guarda-corpo ${i}`; m.position.set(i * 2, 1, 0);
  m.userData.boas_location_id = `loc-inox-${i}`;
  detalheScene.add(m);
}
const fachadaMaterial = new THREE.MeshStandardMaterial({ name: 'reboco marfim' });
for (let i = 0; i < 4; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), fachadaMaterial);
  m.name = `predio ${i}`; m.position.set(60 + i * 10, 4, 40);
  m.userData.boas_location_id = `loc-predio-${i}`;
  detalheScene.add(m);
}
const detalheStats = optimizeSectorScene(detalheScene, { id: 'city-cell-0--1', role: 'visual-cell' });
check('detalhe location funde 16 -> 5', detalheStats.meshesBefore === 16 && detalheStats.meshesAfter === 5);
check('fachada location preservada', [0, 1, 2, 3].every((i) =>
  detalheScene.children.some((o) => o.name === `predio ${i}`)));
const inoxFundido = detalheScene.children.find((o) => o.userData?.sourceCount === 12);
check('sourceLocationIds preservados', inoxFundido?.userData.sourceLocationIds?.length === 12 &&
  inoxFundido.userData.sourceLocationIds[3] === 'loc-inox-3');
check('triangulos detalhe preservados', detalheStats.trianglesBefore === detalheStats.trianglesAfter);
// r16: vidro transparente de detalhe funde (com location); transparente
// nao-detalhe e peca de elevador seguem preservados; volumes OSM usam
// balde de 256 m, fachada segue em 64 m.
const vidroScene = new THREE.Group();
const vidroMaterial = new THREE.MeshStandardMaterial({ name: 'LAC | vidro fachada', transparent: true, opacity: 0.5 });
for (let i = 0; i < 10; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.05), vidroMaterial);
  m.name = `janela_lateral${i}`; m.position.set(i * 3, 4, 0);
  m.userData.boas_location_id = `loc-vidro-${i}`;
  vidroScene.add(m);
}
const aguaMaterial = new THREE.MeshStandardMaterial({ name: 'superficie translucida', transparent: true, opacity: 0.6 });
for (let i = 0; i < 3; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(4, 0.1, 4), aguaMaterial);
  m.name = `lamina ${i}`; m.position.set(i * 5, 0, 30);
  vidroScene.add(m);
}
const batente = new THREE.Mesh(shared, inoxMaterial);
batente.name = 'FUNCIONAL batente'; batente.userData.elevator_id = 'lacerda';
batente.userData.elevator_role = 'batente'; batente.position.set(0, 2, 50);
vidroScene.add(batente);
const vidroStats = optimizeSectorScene(vidroScene, { id: 'city-cell-0--1', role: 'visual-cell' });
check('vidro detalhe funde 14 -> 5', vidroStats.meshesBefore === 14 && vidroStats.meshesAfter === 5);
check('transparente nao-detalhe preservado', [0, 1, 2].every((i) =>
  vidroScene.children.some((o) => o.name === `lamina ${i}`)));
check('batente elevador preservado', vidroScene.children.some((o) => o.name === 'FUNCIONAL batente'));
check('triangulos vidro preservados', vidroStats.trianglesBefore === vidroStats.trianglesAfter);
const baldeScene = new THREE.Group();
for (let i = 0; i < 4; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(8, 12, 8), osmMaterial);
  m.name = `OSM | longe ${i}`; m.position.set(10 + i * 70, 6, 10);
  m.userData.game_role = 'static_building_blockout';
  baldeScene.add(m);
}
for (let i = 0; i < 4; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), fachadaMaterial);
  m.name = `fachada longe ${i}`; m.position.set(10 + i * 70, 4, 120);
  baldeScene.add(m);
}
const baldeStats = optimizeSectorScene(baldeScene, { id: 'city-cell-0-0', role: 'visual-cell' });
check('volumes balde 256 funde longe 8 -> 5', baldeStats.meshesBefore === 8 && baldeStats.meshesAfter === 5);
// r18: detalhe (esquadria) funde em balde 256 m mesmo espalhado >64 m;
// identidade preservada; inox com elevator_id segue fora.
const detScene = new THREE.Group();
const esqMaterial = new THREE.MeshStandardMaterial({ name: 'esquadria clara' });
for (let i = 0; i < 8; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1 + i * 0.05, 1.4, 0.1), esqMaterial);
  m.name = `esquadria janela ${i}`; m.position.set(i * 30, 3, i * 17);
  m.userData.boas_location_id = `loc-${i}`;
  detScene.add(m);
}
const inoxElev = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.1),
  new THREE.MeshStandardMaterial({ name: 'inox escovado' }));
inoxElev.name = 'batente inox'; inoxElev.userData.elevator_id = 'lacerda-3';
detScene.add(inoxElev);
const detStats = optimizeSectorScene(detScene, { id: 'city-cell-0-0', role: 'visual-cell' });
check('r18 esquadria balde 256 funde 9 -> 2', detStats.meshesBefore === 9 && detStats.meshesAfter === 2);
check('r18 identidade esquadria preservada', detScene.children.some((o) =>
  o.userData?.sourceCount === 8 && o.userData.sourceLocationIds?.length === 8 &&
  o.userData.sourceBoxes?.length === 8));
check('r18 inox elevador preservado', detScene.children.some((o) => o.name === 'batente inox'));
check('r18 triangulos preservados', detStats.trianglesBefore === detStats.trianglesAfter);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
