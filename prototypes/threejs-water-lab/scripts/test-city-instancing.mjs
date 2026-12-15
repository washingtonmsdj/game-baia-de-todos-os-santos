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
console.log(`${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);
