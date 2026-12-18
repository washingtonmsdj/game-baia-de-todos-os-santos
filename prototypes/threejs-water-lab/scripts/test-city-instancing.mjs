import * as THREE from 'three';
import { optimizeSectorScene, aggregateInstancingStats } from '../src/runtime/cityInstancing.js';
import { decodeSourceBoxes } from '../src/windowPlacements.mjs';
import { collectBuildingBoxes } from '../src/facadeWindows.js';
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
// Agregado do snapshot: enabled coagido nao conta setor e contagem
// malformada vale o ausente (0), sem texto concatenado/Infinity.
const statsSao = { enabled: true, meshesBefore: 10, meshesAfter: 4, removedMeshes: 6,
  mergedGroups: 1, instancedGroups: 1, instancedMeshes: 8 };
const agregadoQuebrado = aggregateInstancingStats([
  { ...statsSao, enabled: 'false' }, { ...statsSao, enabled: 1 },
  { ...statsSao, meshesBefore: '10', meshesAfter: Infinity, removedMeshes: -6,
    mergedGroups: 1.5, instancedGroups: null, instancedMeshes: true },
  { get enabled() { throw new Error('ilegivel'); } },
  { ...statsSao, get meshesBefore() { throw new Error('ilegivel'); } },
]);
check('agregado enabled/contagem estritos', agregadoQuebrado.sectors === 2 &&
  agregadoQuebrado.meshesBefore === 0 && agregadoQuebrado.meshesAfter === 4 &&
  agregadoQuebrado.removedMeshes === 6 && agregadoQuebrado.mergedGroups === 1 &&
  agregadoQuebrado.instancedGroups === 1 && agregadoQuebrado.instancedMeshes === 8 &&
  agregadoQuebrado.callsSavedEstimate === -4);
check('agregado lista nao-array vazia',
  aggregateInstancingStats(42).sectors === 0 &&
  aggregateInstancingStats('abc').sectors === 0 &&
  aggregateInstancingStats(null).callsSavedEstimate === 0);
// Lista revogada/length ou indice hostil lancava na checagem/
// iterador; ilegivel vale vazia/ausente e o stats sao soma.
{
  const revogada = () => {
    const r = Proxy.revocable([], {}); r.revoke(); return r.proxy;
  };
  const indiceHostil = [{ ...statsSao }];
  Object.defineProperty(indiceHostil, '1',
    { get() { throw new Error('boom'); } });
  indiceHostil.length = 2;
  const agregadoIndice = aggregateInstancingStats(indiceHostil);
  check('agregado lista revogada/indice hostil nao lanca',
    aggregateInstancingStats(revogada()).sectors === 0 &&
    agregadoIndice.sectors === 1 &&
    agregadoIndice.callsSavedEstimate === 6);
  // Material revogado fica mesh comum sem derrubar o merge dos saos.
  const cenaRevogada = new THREE.Group();
  const materialRevogado = new THREE.MeshStandardMaterial({ name: 'reboco' });
  const geoRevogada = new THREE.BoxGeometry(14, 15, 10);
  geoRevogada.translate(0, 7.5, 0);
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(geoRevogada, materialRevogado);
    m.name = 'predio'; m.position.x = i * 30;
    cenaRevogada.add(m);
  }
  Object.defineProperty(cenaRevogada.children[2], 'material',
    { get: revogada });
  const statsRevogado = optimizeSectorScene(cenaRevogada,
    { id: 'revogado', role: 'visual-cell' });
  check('merge material revogado contido, saos instanciam',
    statsRevogado.enabled === true &&
    statsRevogado.instancedGroups === 1 &&
    statsRevogado.meshesAfter === 2);
  // Parent mutante (raiz nas primeiras leituras, o proprio mesh
  // depois) travava o passe p/ sempre nos lacos de ancestral que
  // reliam parent cru; ciclo estatico idem. Cadeia fotografada uma
  // vez: mutante instancia pela foto, ciclico fica solto e os saos
  // ao lado instanciam nos dois casos.
  const cenaMutante = new THREE.Group();
  const materialMutante = new THREE.MeshStandardMaterial({ name: 'reboco' });
  const geoMutante = new THREE.BoxGeometry(14, 15, 10);
  geoMutante.translate(0, 7.5, 0);
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(geoMutante, materialMutante);
    m.name = 'predio'; m.position.x = i * 30;
    cenaMutante.add(m);
  }
  const mutante = cenaMutante.children[2];
  mutante.updateWorldMatrix = () => {};
  mutante.matrixWorld.makeTranslation(60, 0, 0);
  let leiturasParent = 0;
  Object.defineProperty(mutante, 'parent', {
    get() { leiturasParent++; return leiturasParent <= 2 ? cenaMutante : mutante; },
    set() {},
  });
  const statsMutante = optimizeSectorScene(cenaMutante,
    { id: 'parent-mutante', role: 'visual-cell' });
  check('merge parent mutante nao trava, instancia pela foto',
    statsMutante.instancedMeshes === 3 && statsMutante.meshesAfter === 1);
  const cenaCiclo = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(geoMutante, materialMutante);
    m.name = 'predio'; m.position.x = i * 30;
    cenaCiclo.add(m);
  }
  const grupoCiclo = new THREE.Group();
  const ciclico = cenaCiclo.children[2];
  ciclico.updateWorldMatrix = () => {};
  ciclico.matrixWorld.makeTranslation(60, 0, 0);
  ciclico.parent = grupoCiclo;
  grupoCiclo.parent = ciclico;
  const statsCiclo = optimizeSectorScene(cenaCiclo,
    { id: 'parent-ciclo', role: 'visual-cell' });
  check('merge parent ciclico contido, saos instanciam',
    statsCiclo.instancedMeshes === 2 && statsCiclo.meshesAfter === 2);
}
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
const caixasFonte = decodeSourceBoxes(fundido?.userData.sourceBoxes, fundido?.userData.sourceNames);
check('sourceBoxes compactos por predio (C5)', fundido?.userData.sourceBoxes instanceof Float32Array &&
  caixasFonte.length === 10 &&
  Math.abs(caixasFonte[3].min.x - 32) < 0.001 &&
  Math.abs(caixasFonte[3].max.y - 12) < 0.001 &&
  Math.abs(caixasFonte[3].footprintRatio - 1) < 0.001 &&
  Math.abs(caixasFonte[3].eaveY - 12) < 0.001);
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
  decodeSourceBoxes(o.userData.sourceBoxes).length === 8));
check('r18 inox elevador preservado', detScene.children.some((o) => o.name === 'batente inox'));
check('r18 triangulos preservados', detStats.trianglesBefore === detStats.trianglesAfter);

// C6: mesh espelhado (escala -1) nao funde/instancia; normais fundem.
const espelhoScene = new THREE.Group();
const espelhoMaterial = new THREE.MeshStandardMaterial({ name: 'reboco espelho' });
for (let i = 0; i < 4; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), espelhoMaterial);
  m.name = `normal ${i}`; m.position.set(i * 10, 4, 0); espelhoScene.add(m);
}
for (let i = 0; i < 2; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), espelhoMaterial);
  m.name = `espelhado ${i}`; m.position.set(60 + i * 10, 4, 0); m.scale.x = -1;
  espelhoScene.add(m);
}
const espelhoStats = optimizeSectorScene(espelhoScene, { id: 'city-cell-0-0', role: 'visual-cell' });
check('C6 espelhado preservado, normal funde 6 -> 3',
  espelhoStats.meshesBefore === 6 && espelhoStats.meshesAfter === 3 &&
  espelhoScene.children.filter((o) => o.name.startsWith('espelhado')).length === 2);
check('C6 triangulos preservados', espelhoStats.trianglesBefore === espelhoStats.trianglesAfter);
// C7: cast/receive divergente nao fragmenta grupo (sombra morta).
const sombraScene = new THREE.Group();
for (let i = 0; i < 4; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(2 + i * 0.1, 3, 2), espelhoMaterial);
  m.name = `sombra ${i}`; m.position.set(i * 5, 1, 30);
  m.castShadow = i % 2 === 0; m.receiveShadow = i % 2 === 1;
  sombraScene.add(m);
}
const sombraStats = optimizeSectorScene(sombraScene, { id: 'city-cell-0-0', role: 'visual-cell' });
check('C7 sombra nao fragmenta grupo 4 -> 1', sombraStats.meshesAfter === 1 &&
  sombraScene.children[0].castShadow === false);
// Callback de sombra é estado do mesh como o de render: fundir
// descartava onBeforeShadow/onAfterShadow no substituto sem
// declarar. Quem tem callback fica mesh comum; são ao lado funde.
const callbackSombraScene = new THREE.Group();
for (let i = 0; i < 5; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(6 + i * 0.1, 9, 6),
    espelhoMaterial);
  m.name = `callback sombra ${i}`; m.position.set(i * 10, 4, 60);
  if (i === 3) m.onBeforeShadow = () => {};
  if (i === 4) m.onAfterShadow = () => {};
  callbackSombraScene.add(m);
}
const callbackSombraStats = optimizeSectorScene(callbackSombraScene,
  { id: 'city-cell-0-0', role: 'visual-cell' });
check('callback de sombra preservado, sao funde 5 -> 3',
  callbackSombraStats.meshesAfter === 3 &&
  callbackSombraScene.children.filter((o) =>
    Object.hasOwn(o, 'onBeforeShadow') ||
    Object.hasOwn(o, 'onAfterShadow')).length === 2);
// C5: setor sintetico de 4000 meshes removiveis sem crescimento
// quadratico no descarte (stats exatos; tempo com folga larga, so
// reprova regressao O(R^2) grosseira).
const grandeScene = new THREE.Group();
const grandeMaterial = new THREE.MeshStandardMaterial({ name: 'reboco grande' });
for (let i = 0; i < 4000; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1 + (i % 7) * 0.01, 2, 1), grandeMaterial);
  m.name = `massa ${i}`; m.position.set((i % 60) * 0.9, 1, Math.floor(i / 60) * 0.9);
  grandeScene.add(m);
}
const t0 = performance.now();
const grandeStats = optimizeSectorScene(grandeScene, { id: 'city-cell-0-0', role: 'visual-cell' });
const grandeMs = performance.now() - t0;
check(`C5 4000 meshes fundem 4000 -> 1 em ${Math.round(grandeMs)}ms`,
  grandeStats.removedMeshes === 4000 && grandeStats.meshesAfter === 1 && grandeMs < 15000);
// Revisão pós-ondas: drawRange parcial não funde (merge devolveria a
// geometria inteira); prédio fundido sob material não-fachada mantém
// caixa de janela pela fonte; sourceNames completo além de 50.
const rangeScene = new THREE.Group();
for (let i = 0; i < 3; i++) {
  const geo = new THREE.BoxGeometry(6, 9, 6); geo.setDrawRange(0, 6);
  const m = new THREE.Mesh(geo, fachadaMaterial);
  m.name = `recortado ${i}`; m.position.set(i * 10, 4, 0); rangeScene.add(m);
}
const rangeStats = optimizeSectorScene(rangeScene, { id: 'city-cell-0-0', role: 'visual-cell' });
check('drawRange parcial preservado', rangeStats.meshesAfter === 3 &&
  rangeScene.children.every((o) => o.geometry.drawRange.count === 6));
// drawRange malformado idem: start negativo desenha só o rabo do
// intervalo no renderer (start=-30, count=36 -> 6 índices) e NaN em
// start/count não desenha nada; fundir ressuscitava o volume inteiro.
for (const [rotulo, inicio, contagem] of [['start negativo', -30, 36],
  ['start NaN', NaN, Infinity], ['count NaN', 0, NaN]]) {
  const cenaRange = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const geo = new THREE.BoxGeometry(6, 9, 6); geo.setDrawRange(inicio, contagem);
    const m = new THREE.Mesh(geo, fachadaMaterial);
    m.name = `recortado ${rotulo} ${i}`; m.position.set(i * 10, 4, 0); cenaRange.add(m);
  }
  const statsRange = optimizeSectorScene(cenaRange,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check(`drawRange ${rotulo} nao funde`, statsRange.meshesAfter === 3 &&
    statsRange.removedMeshes === 0);
}
const concretoScene = new THREE.Group();
const concretoMaterial = new THREE.MeshStandardMaterial({ name: 'concreto' });
for (let i = 0; i < 60; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(10, 12, 8), concretoMaterial);
  m.name = `predio ${i}`; m.position.set((i % 10) * 6, 6, Math.floor(i / 10) * 6);
  concretoScene.add(m);
}
optimizeSectorScene(concretoScene, { id: 'city-cell-0-0', role: 'visual-cell' });
const concretoFundido = concretoScene.children.find((o) => o.userData?.sourceCount === 60);
check('sourceNames completo alem de 50', concretoFundido?.userData.sourceNames.length === 60 &&
  concretoFundido.userData.sourceNames[59] === 'predio 59');
check('predio fundido em concreto coleta caixa de janela',
  collectBuildingBoxes(concretoScene).length === 60);
// Onda 8: pai fundido nao leva filho nao-fundido junto; predio oculto
// nao coleta janela; caixa-fonte sob escala nao-uniforme do setor
// transforma eixo/meia-extensao de verdade.
{
  const paiScene = new THREE.Group();
  const paiMaterial = new THREE.MeshStandardMaterial({ name: 'reboco pai' });
  for (let i = 0; i < 3; i++) {
    const pai = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), paiMaterial);
    pai.name = `predio pai ${i}`; pai.position.set(i * 12, 4, 0);
    const filho = new THREE.Mesh(new THREE.BoxGeometry(1 + i, 0.2, 0.3),
      new THREE.MeshStandardMaterial({ name: `escada marquise ${i}` }));
    filho.name = `marquise ${i}`; filho.position.set(0, 5, 0);
    pai.add(filho); paiScene.add(pai);
  }
  optimizeSectorScene(paiScene, { id: 'city-cell-0-0', role: 'visual-cell' });
  const nomes = [];
  paiScene.traverse((o) => nomes.push(o.name));
  check('onda8 pai com filho preservado, marquise nao some',
    [0, 1, 2].every((i) => nomes.includes(`predio pai ${i}`) && nomes.includes(`marquise ${i}`)));
}
{
  const ocultaScene = new THREE.Group();
  const oculto = new THREE.Mesh(new THREE.BoxGeometry(10, 12, 8),
    new THREE.MeshStandardMaterial({ name: 'reboco oculto' }));
  oculto.name = 'predio oculto'; oculto.position.set(0, 6, 0); oculto.visible = false;
  const visivel = oculto.clone(); visivel.name = 'predio visivel';
  visivel.position.set(30, 6, 0); visivel.visible = true;
  ocultaScene.add(oculto, visivel);
  const caixas = collectBuildingBoxes(ocultaScene);
  check('onda8 predio oculto nao coleta janela, visivel coleta',
    caixas.length === 1 && caixas[0].name === 'predio visivel');
}
{
  // Fonte yaw 0 (meia 7x5) sob setor escala x2/z0.5: meia vira 14x2.5.
  const escalaScene = new THREE.Group();
  const escalaMaterial = new THREE.MeshStandardMaterial({ name: 'concreto escala' });
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(14, 12, 10), escalaMaterial);
    m.name = `predio escala ${i}`; m.position.set(i * 30, 6, 0); escalaScene.add(m);
  }
  optimizeSectorScene(escalaScene, { id: 'city-cell-0-0', role: 'visual-cell' });
  escalaScene.scale.set(2, 1, 0.5); escalaScene.updateMatrixWorld(true);
  const caixas = collectBuildingBoxes(escalaScene);
  check('onda8 caixa-fonte sob escala nao-uniforme',
    caixas.length === 2 && Math.abs(caixas[0].halfExtents.x - 14) < 0.01 &&
    Math.abs(caixas[0].halfExtents.z - 2.5) < 0.01 && Math.abs(caixas[0].yaw) < 0.01);
}
{
  // Segundo passe nao refunde o ja fundido: sourceBoxes/identidade e
  // caixas de janela dos predios originais sobrevivem; meshes novos
  // do mesmo material fundem entre si.
  const reScene = new THREE.Group();
  const reMaterial = new THREE.MeshStandardMaterial({ name: 'concreto re' });
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(10 + i, 12, 8), reMaterial);
    m.name = `predio re ${i}`; m.position.set(i * 20, 6, 0); reScene.add(m);
  }
  optimizeSectorScene(reScene, { id: 'city-cell-0-0', role: 'visual-cell' });
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(9, 12, 8), reMaterial);
    m.name = `predio novo ${i}`; m.position.set(30 + i * 20, 6, 30); reScene.add(m);
  }
  optimizeSectorScene(reScene, { id: 'city-cell-0-0', role: 'visual-cell' });
  const nomesFonte = reScene.children.flatMap((o) => o.userData?.sourceNames || []);
  check('segundo passe preserva fundido e caixas de janela',
    collectBuildingBoxes(reScene).length === 6 &&
    nomesFonte.includes('predio re 3') && nomesFonte.includes('predio novo 1'));
}
{
  // InstancedMesh solto de predio nao coleta caixa na origem (amostra
  // ignora matriz de instancia); fundido instanciado com sourceBoxes
  // segue coletando (coberto acima).
  const instScene = new THREE.Group();
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(10, 12, 8),
    new THREE.MeshStandardMaterial({ name: 'reboco inst' }), 3);
  inst.name = 'predio instanciado';
  const matriz = new THREE.Matrix4();
  [0, 40, 80].forEach((x, i) => { matriz.makeTranslation(x, 6, 0); inst.setMatrixAt(i, matriz); });
  instScene.add(inst);
  check('instanced solto nao coleta caixa de janela',
    collectBuildingBoxes(instScene).length === 0);
}
{
  // Ancestral semântico protege o mesh genérico: peça sob grupo do
  // elevador/gameplay não funde nem é arrancada para a raiz do setor;
  // mesh comum do mesmo material segue fundindo.
  const semScene = new THREE.Group();
  const semMaterial = new THREE.MeshStandardMaterial({ name: 'reboco sem' });
  const pais = [];
  [['elevador lacerda', { elevator_id: 'lacerda' }],
   ['gameplay spawn', {}],
   ['grupo comum', { game_role: 'dynamic_door' }]].forEach(([nome, dados], i) => {
    const pai = new THREE.Group(); pai.name = nome; Object.assign(pai.userData, dados);
    const m = new THREE.Mesh(new THREE.BoxGeometry(6 + i, 9, 6), semMaterial);
    m.name = `peca semantica ${i}`; m.position.set(i * 12, 4, 0);
    pai.add(m); semScene.add(pai); pais.push(pai);
  });
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(5 + i, 9, 6), semMaterial);
    m.name = `predio comum ${i}`; m.position.set(40 + i * 12, 4, 0); semScene.add(m);
  }
  const semStats = optimizeSectorScene(semScene, { id: 'city-cell-0-0', role: 'visual-cell' });
  check('ancestral semantico preservado, comum funde 5 -> 4',
    semStats.meshesBefore === 5 && semStats.meshesAfter === 4 &&
    pais.every((pai, i) => pai.children.length === 1 &&
      pai.children[0].name === `peca semantica ${i}`) &&
    semScene.children.some((o) => o.userData?.sourceCount === 2));
}
{
  // frustumCulled é semântica viva: peça com culling desligado fundida
  // em substituto com culling ligado sumia com o balde fora da tela.
  // Grupo misto separa por culling; grupo uniforme sem culling preserva.
  const cullScene = new THREE.Group();
  const cullMaterial = new THREE.MeshStandardMaterial({ name: 'concreto cull' });
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1 + i, 2, 1), cullMaterial);
    m.name = `peca cull ${i}`; m.position.set(i * 3, 1, 0);
    if (i < 2) m.frustumCulled = false;
    cullScene.add(m);
  }
  const cullStats = optimizeSectorScene(cullScene, { id: 'city-cell-0-0', role: 'visual-cell' });
  const substitutos = cullScene.children.filter((o) => o.userData?.sourceCount === 2);
  check('frustumCulled preservado, misto separa 4 -> 2',
    cullStats.meshesBefore === 4 && cullStats.meshesAfter === 2 &&
    substitutos.length === 2 &&
    substitutos.some((o) => o.frustumCulled === false) &&
    substitutos.some((o) => o.frustumCulled === true));
}
{
  // Geometria malformada não funde nem contamina o saudável: normal
  // truncado concatenava no merge (48 posições x 25 normais, normais do
  // prédio bom deslocadas), índice fora da posição e bbox NaN idem.
  // Quebrados ficam soltos; os dois saudáveis fundem entre si.
  const malScene = new THREE.Group();
  const malMaterial = new THREE.MeshStandardMaterial({ name: 'reboco mal' });
  const addMal = (nome, geo, x) => {
    const m = new THREE.Mesh(geo, malMaterial);
    m.name = nome; m.position.set(x, 6, 0); malScene.add(m);
  };
  addMal('predio bom 0', new THREE.BoxGeometry(10, 12, 8), 0);
  addMal('predio bom 1', new THREE.BoxGeometry(11, 12, 8), 20);
  const truncada = new THREE.BoxGeometry(10, 12, 8);
  truncada.setAttribute('normal',
    new THREE.BufferAttribute(new Float32Array(3), 3));
  addMal('predio normal truncado', truncada, 40);
  const indiceFora = new THREE.BoxGeometry(10, 12, 8);
  const idx = indiceFora.index.array.slice(); idx[0] = 9999;
  indiceFora.setIndex(new THREE.BufferAttribute(idx, 1));
  addMal('predio indice fora', indiceFora, 60);
  const bboxNaN = new THREE.BoxGeometry(10, 12, 8);
  bboxNaN.boundingBox = new THREE.Box3(
    new THREE.Vector3(NaN, 0, 0), new THREE.Vector3(5, 12, 4));
  addMal('predio bbox nan', bboxNaN, 80);
  const malStats = optimizeSectorScene(malScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundidoMal = malScene.children.find((o) => o.userData?.sourceCount === 2);
  check('geometria malformada preservada, saudavel funde 5 -> 4',
    malStats.meshesBefore === 5 && malStats.meshesAfter === 4 &&
    fundidoMal?.geometry.attributes.position.count ===
      fundidoMal?.geometry.attributes.normal.count &&
    ['predio normal truncado', 'predio indice fora', 'predio bbox nan']
      .every((nome) => malScene.children.some((o) => o.name === nome)));
}
{
  // Transform absurdo não funde nem envenena o balde: escala 1e39 com
  // centro na origem caía no mesmo balde do prédio bom e o merge
  // gerava posição Float32 Infinity + bounding sphere NaN (culling
  // do balde derrotado) e sourceBoxes Infinity. Quebrado fica solto;
  // os dois saudáveis fundem com esfera finita. Translação absurda
  // idem; prédio grande dentro do teto (40 km) segue fundindo.
  const absScene = new THREE.Group();
  const absMaterial = new THREE.MeshStandardMaterial({ name: 'reboco abs' });
  const addAbs = (nome, x, escala = 1) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(10, 12, 8), absMaterial);
    m.name = nome; m.position.set(x, 6, 0); m.scale.setScalar(escala);
    absScene.add(m);
  };
  addAbs('predio bom abs 0', 0);
  addAbs('predio bom abs 1', 20);
  addAbs('predio escala absurda', 0, 1e39);
  addAbs('predio longe absurdo', 1e39);
  addAbs('predio longe legitimo 0', 40000);
  addAbs('predio longe legitimo 1', 40020);
  const absStats = optimizeSectorScene(absScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundidosAbs = absScene.children
    .filter((o) => o.userData?.sourceCount === 2);
  check('transform absurdo preservado, saudavel funde 6 -> 4',
    absStats.meshesBefore === 6 && absStats.meshesAfter === 4 &&
    fundidosAbs.length === 2 &&
    fundidosAbs.every((o) => Number.isFinite(o.geometry.boundingSphere?.radius) &&
      [...o.userData.sourceBoxes].every(Number.isFinite)) &&
    ['predio escala absurda', 'predio longe absurdo']
      .every((nome) => absScene.children.some((o) => o.name === nome)));
}
{
  // Bbox declarado mentiroso não funde nem envenena o balde: o
  // GLTFLoader grava o min/max do accessor sem conferir vértices;
  // vértice NaN/1e30 com caixa sã passava e o merge gerava posição
  // não-finita + bounding sphere NaN no grupo saudável. Quebrados
  // ficam soltos; os dois saudáveis fundem com esfera finita.
  const mentiraScene = new THREE.Group();
  const mentiraMaterial = new THREE.MeshStandardMaterial({ name: 'reboco mentira' });
  const addMentira = (nome, x, vertice = null) => {
    const geo = new THREE.BoxGeometry(10, 12, 8);
    if (vertice !== null) {
      geo.attributes.position.setX(0, vertice);
      geo.boundingBox = new THREE.Box3(
        new THREE.Vector3(-5, -6, -4), new THREE.Vector3(5, 6, 4));
    }
    const m = new THREE.Mesh(geo, mentiraMaterial);
    m.name = nome; m.position.set(x, 6, 0); mentiraScene.add(m);
  };
  addMentira('predio bom mentira 0', 0);
  addMentira('predio bom mentira 1', 20);
  addMentira('predio vertice nan', 40, NaN);
  addMentira('predio vertice absurdo', 60, 1e30);
  const mentiraStats = optimizeSectorScene(mentiraScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundidoMentira = mentiraScene.children
    .find((o) => o.userData?.sourceCount === 2);
  const posMentira = fundidoMentira?.geometry.attributes.position;
  let posFinita = !!posMentira;
  if (posMentira) {
    for (let i = 0; i < posMentira.count; i++) {
      if (!Number.isFinite(posMentira.getX(i))) posFinita = false;
    }
  }
  check('bbox mentiroso preservado, saudavel funde 4 -> 3',
    mentiraStats.meshesBefore === 4 && mentiraStats.meshesAfter === 3 &&
    posFinita &&
    Number.isFinite(fundidoMentira?.geometry.boundingSphere?.radius) &&
    ['predio vertice nan', 'predio vertice absurdo']
      .every((nome) => mentiraScene.children.some((o) => o.name === nome)));
}
{
  // Bbox presetado com padding p/ baixo funde (eligible aceita caixa
  // maior), mas sourceBoxes tem de guardar a caixa exata dos
  // vértices: padding em min.y gerava andar de janela subterrâneo
  // no prédio fundido.
  const padScene = new THREE.Group();
  const padMaterial = new THREE.MeshStandardMaterial({ name: 'reboco pad' });
  for (let i = 0; i < 2; i++) {
    const geo = new THREE.BoxGeometry(10, 12, 8);
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(-5, -57.5, -4), new THREE.Vector3(5, 6, 4));
    const m = new THREE.Mesh(geo, padMaterial);
    m.name = `predio pad ${i}`; m.position.set(i * 20, 6, 0);
    padScene.add(m);
  }
  const padStats = optimizeSectorScene(padScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const caixasPad = collectBuildingBoxes(padScene);
  check('bbox com padding funde e sourceBox guarda caixa exata',
    padStats.meshesBefore === 2 && padStats.meshesAfter === 1 &&
    caixasPad.length === 2 &&
    caixasPad.every((c) => Math.abs(c.min.y) < 0.001 &&
      Math.abs(c.max.y - 12) < 0.001));
}
{
  // Cisalhamento em geometria compartilhada não instancia: o shader
  // de instancing não suporta shear na matriz de instância (normal
  // 45° errada num shear unitário). O grupo funde — applyMatrix4
  // corrige a normal pela inversa-transposta — mantendo 1 draw call.
  // Escala não-uniforme (base ortogonal) segue instanciada: o shader
  // divide por |coluna|² e a normal sai exata.
  const shearScene = new THREE.Group();
  const shearMaterial = new THREE.MeshStandardMaterial({ name: 'reboco shear' });
  const shearGeo = new THREE.BoxGeometry(10, 12, 8);
  const reto = new THREE.Mesh(shearGeo, shearMaterial);
  reto.name = 'predio reto'; reto.position.set(0, 6, 0); shearScene.add(reto);
  const cisalhado = new THREE.Mesh(shearGeo, shearMaterial);
  cisalhado.name = 'predio cisalhado';
  cisalhado.matrixAutoUpdate = false;
  cisalhado.matrix.makeShear(1, 0, 0, 0, 0, 0).setPosition(20, 6, 0);
  shearScene.add(cisalhado);
  const shearStats = optimizeSectorScene(shearScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundidoShear = shearScene.children
    .find((o) => o.userData?.sourceCount === 2);
  const normais = fundidoShear?.geometry.attributes.normal;
  let normalCorrigida = false;
  if (normais) {
    for (let i = 0; i < normais.count; i++) {
      if (Math.abs(normais.getX(i) + Math.SQRT1_2) < 1e-6 &&
          Math.abs(normais.getY(i) - Math.SQRT1_2) < 1e-6 &&
          Math.abs(normais.getZ(i)) < 1e-6) normalCorrigida = true;
    }
  }
  check('cisalhamento funde em vez de instanciar, normal corrigida',
    shearStats.instancedGroups === 0 && shearStats.mergedGroups === 1 &&
    shearStats.meshesBefore === 2 && shearStats.meshesAfter === 1 &&
    !shearScene.children.some((o) => o.isInstancedMesh) &&
    normalCorrigida);
  // A sourceBox da fonte cisalhada não inventa fachada vertical:
  // razão 0 rejeita só a janela dela; a fonte reta segue elegível.
  const razoesShear = decodeSourceBoxes(fundidoShear.userData.sourceBoxes,
    fundidoShear.userData.sourceNames)
    .map((c) => [c.name, c.footprintRatio]);
  check('sourceBox cisalhada sem fachada inventada, reta intacta',
    razoesShear.length === 2 && razoesShear[0][1] === 1 &&
    razoesShear[1][1] === 0);
  const escalaNuScene = new THREE.Group();
  const escalaNuMaterial = new THREE.MeshStandardMaterial({ name: 'reboco escala nu' });
  const escalaNuGeo = new THREE.BoxGeometry(10, 12, 8);
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(escalaNuGeo, escalaNuMaterial);
    m.name = `predio escala nu ${i}`;
    m.position.set(i * 40, 6, 0);
    if (i === 1) { m.scale.set(3, 1, 0.5); m.rotation.y = 0.7; }
    escalaNuScene.add(m);
  }
  const escalaNuStats = optimizeSectorScene(escalaNuScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('escala nao-uniforme com rotacao segue instanciada',
    escalaNuStats.instancedGroups === 1 && escalaNuStats.mergedGroups === 0);
}
{
  // Esfera presetada mentirosa/NaN na geometria compartilhada: o
  // computeBoundingSphere do InstancedMesh reusava a esfera do dado
  // (raio 0,01 / NaN) e o substituto sumia na borda do frustum ou
  // perdia o culling. O passe recalcula a esfera exata dos vértices.
  for (const esfera of [
    new THREE.Sphere(new THREE.Vector3(0, 0, 0), 0.01),
    new THREE.Sphere(new THREE.Vector3(NaN, 0, 0), NaN),
  ]) {
    const esferaScene = new THREE.Group();
    const esferaMaterial = new THREE.MeshStandardMaterial({ name: 'reboco esfera' });
    const esferaGeo = new THREE.BoxGeometry(6, 9, 6);
    esferaGeo.boundingSphere = esfera;
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(esferaGeo, esferaMaterial);
      m.name = `predio esfera ${i}`;
      m.position.set(i * 20, 4.5, 0);
      esferaScene.add(m);
    }
    const esferaStats = optimizeSectorScene(esferaScene,
      { id: 'city-cell-0-0', role: 'visual-cell' });
    const instanciado = esferaScene.children.find((o) => o.isInstancedMesh);
    // Instâncias em x=0/20/40: esfera do grupo tem de cobrir as três
    // caixas 6x9x6 (centro x=20, raio >= 20 + meia-diagonal ~6,2).
    check('esfera presetada nao envenena culling do instanciado',
      esferaStats.instancedGroups === 1 && !!instanciado &&
      Number.isFinite(instanciado.boundingSphere?.radius) &&
      instanciado.boundingSphere.radius >= 26 &&
      Math.abs(instanciado.boundingSphere.center.x - 20) < 0.001);
  }
}
// Layers do ancestral intermediário não escondem o mesh: o
// projectObject do Three testa layers por nó e sempre desce nos
// filhos — grupo máscara 0/só layer 2 com mesh na layer 0 desenha
// igual, e o substituto na raiz com a máscara do mesh desenha para
// as mesmas câmeras. Barrar o merge só perdia a otimização.
for (const [nome, montar, funde] of [
  ['mascara 0', (g) => g.layers.disableAll(), true],
  ['so layer 2', (g) => g.layers.set(2), true],
  ['layer 0+2', (g) => g.layers.enable(2), true],
]) {
  const layerScene = new THREE.Group();
  const grupo = new THREE.Group(); montar(grupo); layerScene.add(grupo);
  const layerMaterial = new THREE.MeshStandardMaterial({ name: 'reboco layer' });
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(14, 12, 10), layerMaterial);
    m.name = `predio layer ${i}`; m.position.set(i * 20, 6, 0); grupo.add(m);
  }
  const layerStats = optimizeSectorScene(layerScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check(`ancestral ${nome} ${funde ? 'funde' : 'nao escapa do merge'}`,
    funde ? layerStats.mergedGroups === 1
      : layerStats.mergedGroups === 0 && layerStats.removedMeshes === 0 &&
        grupo.children.length === 2);
}
{
  // Vértice solto não referenciado (loose vertex do dado) nos dois
  // prédios fundidos: sourceBoxes/pegada esticavam até (500,500),
  // razão de pegada caía e o fundido perdia as janelas; a esfera da
  // geometria fundida inchava até o vértice solto (culling morto).
  const soltoScene = new THREE.Group();
  const soltoMaterial = new THREE.MeshStandardMaterial({ name: 'reboco solto' });
  for (const x of [0, 5]) {
    const geo = new THREE.BoxGeometry(14, 12, 10);
    const pos = geo.attributes.position;
    const arr = new Float32Array(pos.count * 3 + 3);
    arr.set(pos.array); arr.set([500, 0, 500], pos.count * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const nor = geo.attributes.normal;
    const narr = new Float32Array(nor.count * 3 + 3); narr.set(nor.array);
    geo.setAttribute('normal', new THREE.BufferAttribute(narr, 3));
    const uv = geo.attributes.uv;
    const uarr = new Float32Array(uv.count * 2 + 2); uarr.set(uv.array);
    geo.setAttribute('uv', new THREE.BufferAttribute(uarr, 2));
    const m = new THREE.Mesh(geo, soltoMaterial);
    m.name = 'predio solto'; m.position.set(x, 6, 0);
    soltoScene.add(m);
  }
  const soltoStats = optimizeSectorScene(soltoScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundido = soltoScene.children.find((o) => o.userData?.boasRuntimeMerged);
  const caixas = collectBuildingBoxes(soltoScene);
  check('vertice solto nao envenena sourceBoxes/esfera do fundido',
    soltoStats.mergedGroups === 1 && !!fundido &&
    caixas.length === 2 &&
    caixas.every((c) => c.max.x <= 12 && c.max.z <= 5 &&
      c.footprintRatio > 0.99) &&
    fundido.geometry.boundingSphere.radius < 20);
}
{
  // Atributo interleaved (glTF com byteStride) tem gpuType undefined
  // e o regular FloatType: sem gpuType na assinatura os dois caíam
  // no mesmo balde, o mergeAttributes falhava inteiro (erro no
  // console) e nem os meshes regulares saudáveis fundiam. Cada
  // família funde entre si: 2 regulares + 2 interleaved = 2 grupos.
  const caixaInterleaved = () => {
    const g = new THREE.BoxGeometry(10, 10, 10);
    const { position: pos, normal: nor, uv } = g.attributes;
    const arr = new Float32Array(pos.count * 8);
    for (let i = 0; i < pos.count; i++) {
      arr.set([pos.getX(i), pos.getY(i), pos.getZ(i),
        nor.getX(i), nor.getY(i), nor.getZ(i),
        uv.getX(i), uv.getY(i)], i * 8);
    }
    const buf = new THREE.InterleavedBuffer(arr, 8);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.InterleavedBufferAttribute(buf, 3, 0));
    geo.setAttribute('normal', new THREE.InterleavedBufferAttribute(buf, 3, 3));
    geo.setAttribute('uv', new THREE.InterleavedBufferAttribute(buf, 2, 6));
    geo.setIndex(g.index);
    return geo;
  };
  const mistoScene = new THREE.Group();
  const mistoMaterial = new THREE.MeshStandardMaterial({ name: 'concreto misto' });
  const geometrias = [new THREE.BoxGeometry(10, 10, 10),
    new THREE.BoxGeometry(10, 10, 10), caixaInterleaved(), caixaInterleaved()];
  geometrias.forEach((geo, i) => {
    const m = new THREE.Mesh(geo, mistoMaterial);
    m.name = `peca mista ${i}`; m.position.set(i * 15, 5, 0);
    mistoScene.add(m);
  });
  const mistoStats = optimizeSectorScene(mistoScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('interleaved nao envenena o balde regular (gpuType na assinatura)',
    mistoStats.mergedGroups === 2 && mistoStats.meshesAfter === 2 &&
    mistoStats.removedMeshes === 4);
}
{
  // Bbox presetado com padding convergindo p/ o mesmo centro: dois
  // prédios a 40 km caíam no mesmo balde espacial (centro do balde
  // vinha do bbox presetado) e fundiam num substituto só, esfera de
  // culling de 20 km — frustum culling do balde morto. Centro do
  // balde é o da caixa exata dos vértices desenhados: baldes
  // distintos, nenhum merge entre os dois; par vizinho com o mesmo
  // padding segue fundindo.
  const baldePadScene = new THREE.Group();
  const baldePadMaterial = new THREE.MeshStandardMaterial({ name: 'reboco balde pad' });
  const addBaldePad = (x, minX, maxX) => {
    const geo = new THREE.BoxGeometry(10, 12, 8);
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(minX, -6, -4), new THREE.Vector3(maxX, 6, 4));
    const m = new THREE.Mesh(geo, baldePadMaterial);
    m.name = `predio balde pad ${x}`; m.position.set(x, 6, 0);
    baldePadScene.add(m);
  };
  addBaldePad(0, -5, 40005);
  addBaldePad(40000, -40005, 5);
  addBaldePad(20, -25, 40005);
  const baldePadStats = optimizeSectorScene(baldePadScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundidoBaldePad = baldePadScene.children
    .find((o) => o.userData?.boasRuntimeMerged);
  check('padding do bbox nao funde predio distante no mesmo balde',
    baldePadStats.mergedGroups === 1 && baldePadStats.meshesAfter === 2 &&
    fundidoBaldePad?.userData.sourceCount === 2 &&
    fundidoBaldePad.geometry.boundingSphere.radius < 30 &&
    baldePadScene.children.some((o) => o.name === 'predio balde pad 40000'));
}
{
  // Posição normalizada/inteira: o merge assa a transformação no
  // array (clone + applyMatrix4) — int8 normalizado com escala do
  // nó compensando encolhia o prédio fundido p/ ~2 m na origem
  // (janelas flutuando na fachada original) e uint16 truncava a
  // translação fracionária. Fica mesh solto: renderiza e coleta
  // janela corretos; par Float32 vizinho segue fundindo.
  const tipoScene = new THREE.Group();
  const tipoMaterial = new THREE.MeshStandardMaterial({ name: 'reboco tipo' });
  for (let i = 0; i < 2; i++) {
    const geo = new THREE.BoxGeometry(2, 2, 2);
    const pos = geo.attributes.position;
    const arr = new Int8Array(pos.count * 3);
    for (let j = 0; j < pos.count * 3; j++) arr[j] = pos.array[j] * 127;
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3, true));
    const m = new THREE.Mesh(geo, tipoMaterial);
    m.name = `predio norm ${i}`;
    m.scale.set(7, 6, 5);
    m.position.set(i * 20, 6, 0);
    tipoScene.add(m);
  }
  for (let i = 0; i < 2; i++) {
    const geo = new THREE.BoxGeometry(14, 12, 10);
    const pos = geo.attributes.position;
    geo.setAttribute('position', new THREE.BufferAttribute(
      new Uint16Array(pos.array.map((v) => v + 20)), 3));
    geo.computeBoundingBox();
    const m = new THREE.Mesh(geo, tipoMaterial);
    m.name = `predio int ${i}`;
    m.position.set(i * 20 - 19.4, -13.6, -19.7);
    tipoScene.add(m);
  }
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(14, 12, 10), tipoMaterial);
    m.name = `predio float ${i}`;
    m.position.set(100 + i * 20, 6, 0);
    tipoScene.add(m);
  }
  const tipoStats = optimizeSectorScene(tipoScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('posicao normalizada/inteira nao funde (bake truncaria)',
    tipoStats.mergedGroups === 1 && tipoStats.instancedGroups === 0 &&
    tipoStats.removedMeshes === 2 && tipoStats.meshesAfter === 5 &&
    tipoScene.children.some((o) => o.name === 'predio norm 0') &&
    tipoScene.children.some((o) => o.name === 'predio int 0') &&
    collectBuildingBoxes(tipoScene).length === 6);
}
{
  // Group.renderOrder do ancestral vira o groupOrder dos
  // descendentes (chave primária da ordenação no projectObject):
  // vidro transparente sob grupo renderOrder 10 fundia e o
  // substituto nascia na raiz desenhando na ordem 0, antes de
  // transparentes que deviam vir antes dele. Substituto nasce sob
  // grupo com a mesma ordem/layers; ordens distintas não fundem
  // entre si; ordem igual à da raiz não ganha grupo novo.
  const ordemScene = new THREE.Group();
  const ordemMaterial = new THREE.MeshStandardMaterial(
    { name: 'vidro ordem', transparent: true, opacity: 0.5 });
  const addVidros = (ordem, mask = 1) => {
    const grupo = new THREE.Group();
    grupo.renderOrder = ordem;
    grupo.layers.mask = mask;
    ordemScene.add(grupo);
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(4, 6, 4), ordemMaterial);
      m.name = `vidro ordem ${ordem} ${i}`;
      m.position.set(i * 10, 3, ordem);
      grupo.add(m);
    }
  };
  addVidros(10, 5);
  addVidros(20);
  addVidros(0);
  const ordemStats = optimizeSectorScene(ordemScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundidosOrdem = [];
  ordemScene.traverse((o) => {
    if (o.userData?.boasRuntimeMerged) fundidosOrdem.push(o);
  });
  const porOrdem = new Map(fundidosOrdem.map((o) => [
    o.parent === ordemScene ? 0 : o.parent.renderOrder, o]));
  check('merge preserva groupOrder do grupo ancestral',
    ordemStats.mergedGroups === 3 && ordemStats.meshesAfter === 3 &&
    porOrdem.get(10)?.parent.layers.mask === 5 &&
    porOrdem.get(20)?.parent.isGroup &&
    porOrdem.get(0)?.parent === ordemScene);
  // Cadeia aninhada: grupo interno só na layer 2 (mask 4) não
  // sobrescreve o externo renderOrder 20 p/ a câmera da layer 0.
  // Wrapper único com o grupo interno fazia o substituto cair p/ a
  // ordem da raiz (0) nessa câmera; a cadeia inteira vira wrappers
  // aninhados e cadeia distinta não funde com a do grupo interno só.
  const cadeiaScene = new THREE.Group();
  const addCadeia = (comExterno, z) => {
    const interno = new THREE.Group();
    interno.renderOrder = 10;
    interno.layers.mask = 4;
    if (comExterno) {
      const externo = new THREE.Group();
      externo.renderOrder = 20;
      externo.layers.mask = 1;
      externo.add(interno);
      cadeiaScene.add(externo);
    } else cadeiaScene.add(interno);
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(4, 6, 4), ordemMaterial);
      m.name = `vidro cadeia ${comExterno} ${i}`;
      m.position.set(i * 10, 3, z);
      interno.add(m);
    }
  };
  addCadeia(true, 0);
  addCadeia(false, 10);
  const cadeiaStats = optimizeSectorScene(cadeiaScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundidosCadeia = [];
  cadeiaScene.traverse((o) => {
    if (o.userData?.boasRuntimeMerged) fundidosCadeia.push(o);
  });
  const aninhado = fundidosCadeia.find((o) =>
    o.parent?.parent?.renderOrder === 20);
  const simples = fundidosCadeia.find((o) => o.parent?.parent === cadeiaScene);
  check('merge preserva cadeia de groupOrder aninhada',
    cadeiaStats.mergedGroups === 2 && cadeiaStats.meshesAfter === 2 &&
    aninhado?.parent.renderOrder === 10 &&
    aninhado.parent.layers.mask === 4 &&
    aninhado.parent.parent.layers.mask === 1 &&
    simples?.parent.renderOrder === 10 &&
    simples.parent.layers.mask === 4);
}
{
  // Normal/tangent inteiras NÃO-normalizadas: direção certa no
  // mesh solto (shader normaliza), mas o bake do merge escrevia o
  // vetor unitário transformado de volta no array inteiro —
  // 0,707 truncava p/ 0 e o prédio rotacionado fundia com
  // normal/tangente zeradas. Clone do merge converte p/ Float32;
  // normalizada (desquantiza no setXYZ) segue fundindo como está.
  const inteiroScene = new THREE.Group();
  const inteiroMaterial = new THREE.MeshStandardMaterial({ name: 'reboco inteiro' });
  const addInteiro = (x, rot, normalizado) => {
    const geo = new THREE.BoxGeometry(14, 15, 10);
    const escala = normalizado ? 32767 : 30000;
    const normal = geo.attributes.normal;
    const narr = new Int16Array(normal.count * 3);
    for (let j = 0; j < normal.count * 3; j++) {
      narr[j] = Math.round(normal.array[j] * escala);
    }
    geo.setAttribute('normal', new THREE.BufferAttribute(narr, 3, normalizado));
    const tarr = new Int16Array(normal.count * 4);
    for (let j = 0; j < normal.count; j++) {
      tarr[j * 4] = escala;
      tarr[j * 4 + 3] = normalizado ? 32767 : 1;
    }
    geo.setAttribute('tangent', new THREE.BufferAttribute(tarr, 4, normalizado));
    const m = new THREE.Mesh(geo, inteiroMaterial);
    m.name = `predio inteiro ${x}`;
    m.position.set(x, 7.5, 0);
    m.rotation.y = rot;
    inteiroScene.add(m);
  };
  addInteiro(0, 0, false);
  addInteiro(20, Math.PI / 4, false);
  addInteiro(100, 0, true);
  addInteiro(120, Math.PI / 4, true);
  const inteiroStats = optimizeSectorScene(inteiroScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundidosInteiro = inteiroScene.children
    .filter((o) => o.userData?.boasRuntimeMerged);
  const cru = fundidosInteiro.find((o) =>
    o.geometry.attributes.normal.array instanceof Float32Array);
  const norm = fundidosInteiro.find((o) =>
    o.geometry.attributes.normal.array instanceof Int16Array);
  const diag = Math.SQRT1_2;
  // Vértice 24 = primeiro do 2º prédio (face +X rotacionada 45°).
  check('normal/tangent inteiras nao zeram no bake do merge',
    inteiroStats.mergedGroups === 2 && inteiroStats.meshesAfter === 2 &&
    Math.abs(cru.geometry.attributes.normal.getX(24) - diag) < 1e-6 &&
    Math.abs(cru.geometry.attributes.normal.getZ(24) + diag) < 1e-6 &&
    Math.abs(cru.geometry.attributes.tangent.getX(24) - diag) < 1e-6 &&
    Math.abs(cru.geometry.attributes.tangent.getZ(24) + diag) < 1e-6 &&
    cru.geometry.attributes.tangent.getW(24) === 1 &&
    Math.abs(norm.geometry.attributes.normal.getX(24) - diag) < 1e-3 &&
    Math.abs(norm.geometry.attributes.normal.getZ(24) + diag) < 1e-3);
}
{
  // Normal/tangent itemSize 2: o renderer supre o componente
  // ausente com 0 (tangent ganha w=1), mas o applyMatrix4 do bake
  // lia o z do vértice seguinte e escrevia sobreposto — prédio
  // alinhado fundia com normal diagonal 0,707. Clone completa
  // p/ 3 componentes (ausente = 0) antes do bake.
  const curtoScene = new THREE.Group();
  const curtoMaterial = new THREE.MeshStandardMaterial({ name: 'reboco curto' });
  const addCurto = (x, rot) => {
    const geo = new THREE.BoxGeometry(14, 15, 10);
    const normal = geo.attributes.normal;
    const narr = new Float32Array(normal.count * 2);
    const tarr = new Float32Array(normal.count * 2);
    for (let j = 0; j < normal.count; j++) {
      narr[j * 2] = normal.getX(j);
      narr[j * 2 + 1] = normal.getY(j);
      tarr[j * 2] = 1;
    }
    geo.setAttribute('normal', new THREE.BufferAttribute(narr, 2));
    geo.setAttribute('tangent', new THREE.BufferAttribute(tarr, 2));
    const m = new THREE.Mesh(geo, curtoMaterial);
    m.name = `predio curto ${x}`;
    m.position.set(x, 7.5, 0);
    m.rotation.y = rot;
    curtoScene.add(m);
  };
  addCurto(0, 0);
  addCurto(20, Math.PI / 4);
  const curtoStats = optimizeSectorScene(curtoScene,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundidoCurto = curtoScene.children
    .find((o) => o.userData?.boasRuntimeMerged);
  const diagCurto = Math.SQRT1_2;
  // Vértice 0/24 = face +X do 1º/2º prédio: normal (1,0,0) alinhada
  // e rotacionada 45°, sem o 0,707 espúrio do bake sobreposto.
  check('normal/tangent itemSize 2 nao corrompem no bake do merge',
    curtoStats.mergedGroups === 1 && curtoStats.meshesAfter === 1 &&
    fundidoCurto.geometry.attributes.normal.itemSize === 3 &&
    fundidoCurto.geometry.attributes.tangent.itemSize === 3 &&
    fundidoCurto.geometry.attributes.normal.getX(0) === 1 &&
    fundidoCurto.geometry.attributes.normal.getZ(0) === 0 &&
    Math.abs(fundidoCurto.geometry.attributes.normal.getX(24) - diagCurto) < 1e-6 &&
    Math.abs(fundidoCurto.geometry.attributes.normal.getZ(24) + diagCurto) < 1e-6 &&
    Math.abs(fundidoCurto.geometry.attributes.tangent.getX(24) - diagCurto) < 1e-6 &&
    Math.abs(fundidoCurto.geometry.attributes.tangent.getZ(24) + diagCurto) < 1e-6);
}
{
  // Geometria instanciada com primcount efetivo 0 (instanceCount
  // < 1, ou Infinity — o padrão — sem atributo instanciado que o
  // limite) não desenha instância nenhuma, mas o merge
  // ressuscitava o volume inteiro no substituto. Fica mesh solto
  // (defeito contido); primcount exatamente 1 segue
  // fundindo/instanciando. Primcount > 1 idem: o mesh comum
  // desenha instanceCount cópias sobrepostas, mas o substituto
  // (merge regular ou InstancedMesh, que ignora
  // geometry.instanceCount) desenharia 1 por volume.
  const cenaInstanciada = (instanceCount) => {
    const base = new THREE.BoxGeometry(14, 15, 10);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    for (const nome of ['position', 'normal', 'uv']) {
      geo.setAttribute(nome, base.attributes[nome]);
    }
    geo.instanceCount = instanceCount;
    const cena = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ name: 'reboco' });
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.name = `predio instanciado ${i}`;
      m.position.set(i * 20, 7.5, 0);
      cena.add(m);
    }
    return cena;
  };
  let ok = true;
  for (const invalida of [0, -1, NaN, 0.5, Infinity]) {
    const cena = cenaInstanciada(invalida);
    const stats = optimizeSectorScene(cena,
      { id: 'city-cell-0-0', role: 'visual-cell' });
    ok = ok && stats.meshesAfter === 2 && stats.mergedGroups === 0 &&
      stats.instancedGroups === 0 &&
      cena.children.every((o) => !o.userData?.boasRuntimeMerged);
  }
  const cenaSa = cenaInstanciada(1);
  const statsSa = optimizeSectorScene(cenaSa,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('instanceCount < 1 nao ressuscita no merge',
    ok && statsSa.meshesAfter === 1 && statsSa.instancedGroups === 1);
  // instanceCount 3: 2 meshes x 3 cópias desenhadas (72 triângulos
  // nos stats, não 24) e nenhum substituto apagando cópias — nem
  // instanciando a geometria idêntica nem fundindo geometrias
  // distintas do mesmo material/balde.
  const cenaTres = cenaInstanciada(3);
  const statsTres = optimizeSectorScene(cenaTres,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const cenaTresMerge = new THREE.Group();
  const matVidro = new THREE.MeshStandardMaterial(
    { name: 'vidro esquadria', transparent: true, opacity: 0.4 });
  for (let i = 0; i < 2; i++) {
    const base = new THREE.BoxGeometry(14 + i, 15, 10);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    for (const nome of ['position', 'normal', 'uv']) {
      geo.setAttribute(nome, base.attributes[nome]);
    }
    geo.instanceCount = 3;
    const m = new THREE.Mesh(geo, matVidro);
    m.name = `vidro ${i}`;
    m.position.set(i * 20, 7.5, 0);
    cenaTresMerge.add(m);
  }
  const statsTresMerge = optimizeSectorScene(cenaTresMerge,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('instanceCount > 1 nao apaga copias no merge/instancing',
    statsTres.meshesAfter === 2 && statsTres.instancedGroups === 0 &&
    statsTres.mergedGroups === 0 &&
    statsTres.trianglesBefore === 72 &&
    statsTres.trianglesAfter === 72 &&
    cenaTres.children.every((o) => !o.userData?.boasRuntimeMerged) &&
    statsTresMerge.meshesAfter === 2 &&
    statsTresMerge.mergedGroups === 0 &&
    statsTresMerge.trianglesBefore === 72 &&
    cenaTresMerge.children.every(
      (o) => !o.userData?.boasRuntimeMerged));
}
{
  // Atributo instanciado interleaved não tem a flag do regular
  // (quem declara é o buffer): com a contagem coincidindo com a da
  // posição ele escapava do gate e o merge o virava atributo por
  // vértice, perdendo as cópias por instância. Fica mesh solto,
  // como o regular; interleaved comum segue fundindo (teste acima).
  const cenaOffset = (interleaved) => {
    const cena = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ name: 'reboco' });
    for (let i = 0; i < 2; i++) {
      const base = new THREE.BoxGeometry(14, 15, 10);
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = base.index;
      for (const nome of ['position', 'normal', 'uv']) {
        geo.setAttribute(nome, base.attributes[nome]);
      }
      const count = base.attributes.position.count;
      if (interleaved) {
        const buf = new THREE.InstancedInterleavedBuffer(
          new Float32Array(count * 3), 3);
        geo.setAttribute('offset',
          new THREE.InterleavedBufferAttribute(buf, 3, 0));
      } else {
        geo.setAttribute('offset', new THREE.InstancedBufferAttribute(
          new Float32Array(count * 3), 3));
      }
      geo.instanceCount = count;
      const m = new THREE.Mesh(geo, mat);
      m.name = `predio offset ${i}`;
      m.position.set(i * 20, 7.5, 0);
      cena.add(m);
    }
    return cena;
  };
  let ok = true;
  for (const interleaved of [false, true]) {
    const cena = cenaOffset(interleaved);
    const stats = optimizeSectorScene(cena,
      { id: 'city-cell-0-0', role: 'visual-cell' });
    ok = ok && stats.meshesAfter === 2 && stats.mergedGroups === 0 &&
      stats.instancedGroups === 0 &&
      cena.children.every((o) => !o.userData?.boasRuntimeMerged);
  }
  check('atributo instanciado interleaved nao funde', ok);
}
{
  // Triângulo incompleto (resto count % 3): o renderer ignora o
  // resto de cada mesh, mas o merge concatena as sequências e os
  // restos se juntam num triângulo fantasma cruzando os meshes
  // (4+5 vértices: 2 triângulos desenhados viram 3 no fundido).
  // Malformada fica solta; contagem múltipla de 3 segue fundindo.
  const geoResto = (n, dx, indexada) => {
    const geo = new THREE.BufferGeometry();
    const pos = [];
    for (let i = 0; i < (indexada ? 9 : n); i++) pos.push(dx + i, i % 2, 0);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(
      pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
    if (indexada) geo.setIndex(Array.from({ length: n }, (_, i) => i));
    geo.computeBoundingBox();
    return geo;
  };
  const cenaResto = (na, nb, indexada) => {
    const cena = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ name: 'reboco' });
    const a = new THREE.Mesh(geoResto(na, 0, indexada), mat);
    a.name = 'predio resto a'; cena.add(a);
    const b = new THREE.Mesh(geoResto(nb, 10, indexada), mat);
    b.name = 'predio resto b'; cena.add(b);
    return cena;
  };
  let ok = true;
  for (const indexada of [false, true]) {
    const cena = cenaResto(4, 5, indexada);
    const stats = optimizeSectorScene(cena,
      { id: 'city-cell-0-0', role: 'visual-cell' });
    ok = ok && stats.meshesAfter === 2 && stats.mergedGroups === 0 &&
      stats.instancedGroups === 0 && stats.trianglesBefore === 2 &&
      cena.children.every((o) => !o.userData?.boasRuntimeMerged);
  }
  const cenaSa = cenaResto(6, 6, false);
  const statsSa = optimizeSectorScene(cenaSa,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('triangulo incompleto nao funde nem inventa triangulo',
    ok && statsSa.meshesAfter === 1 && statsSa.mergedGroups === 1 &&
    cenaSa.children[0].geometry.attributes.position.count === 12);
}
{
  // LOD desenha um nível por distância, mas o merge arrancava
  // alto+baixo do LOD e fundia os dois no substituto: volumes
  // sobrepostos p/ sempre e LOD vazio. Nível de LOD fica mesh
  // comum sob o LOD; vizinho fora dele funde normal.
  const cena = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ name: 'reboco' });
  const lod = new THREE.LOD();
  const alto = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 10), mat);
  alto.name = 'predio lod alto'; alto.position.y = 7.5;
  const baixo = new THREE.Mesh(new THREE.BoxGeometry(13, 15, 10), mat);
  baixo.name = 'predio lod baixo'; baixo.position.y = 7.5;
  lod.addLevel(alto, 0); lod.addLevel(baixo, 100); cena.add(lod);
  for (const [nome, largura, x] of [['predio comum', 12, 30],
      ['predio comum 2', 11, 55]]) {
    const comum = new THREE.Mesh(new THREE.BoxGeometry(largura, 15, 10), mat);
    comum.name = nome; comum.position.set(x, 7.5, 0); cena.add(comum);
  }
  const stats = optimizeSectorScene(cena,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundido = cena.children.find((o) => o.userData?.boasRuntimeMerged);
  check('nivel de LOD nao funde nem esvazia o LOD',
    stats.mergedGroups === 1 && stats.meshesAfter === 3 &&
    alto.parent === lod && baixo.parent === lod &&
    fundido?.userData.sourceNames.join() === 'predio comum,predio comum 2');
}
{
  // BatchedMesh: as instâncias vivem nas matrizes internas do
  // batch, não na geometria. Dois batches no mesmo balde fundiam
  // assando só a geometria-base na origem — 4 prédios (x=0/30/
  // 100/130) viravam 2 sobrepostos. Fica mesh comum, como
  // skinned/instanced; vizinho comum segue fundindo.
  const cena = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ name: 'reboco' });
  for (const baseX of [0, 100]) {
    const batched = new THREE.BatchedMesh(2, 24, 36, mat);
    const gid = batched.addGeometry(new THREE.BoxGeometry(14, 15, 10));
    batched.setMatrixAt(batched.addInstance(gid),
      new THREE.Matrix4().setPosition(baseX, 7.5, 0));
    batched.setMatrixAt(batched.addInstance(gid),
      new THREE.Matrix4().setPosition(baseX + 30, 7.5, 0));
    batched.name = `predio batched ${baseX}`;
    cena.add(batched);
  }
  const stats = optimizeSectorScene(cena,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('BatchedMesh nao funde nem perde instancia',
    stats.meshesAfter === 2 && stats.mergedGroups === 0 &&
    stats.instancedGroups === 0 &&
    cena.children.every((o) => o.isBatchedMesh &&
      o.instanceCount === 2 && !o.userData?.boasRuntimeMerged));
}
{
  // boasSemReflexo declarado (mesh ou grupo ancestral) é a exclusão
  // do reflexo planar: o substituto nasce na raiz do setor e, sem
  // preservar a marca, o volume fundido voltava ao espelho da água.
  // Marcado não funde com não-marcado no mesmo balde — um substituto
  // só excluiria quem devia refletir ou incluiria quem foi excluído.
  const cena = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ name: 'reboco generico' });
  const grupoMarcado = new THREE.Group();
  grupoMarcado.userData.boasSemReflexo = true;
  const grupoLivre = new THREE.Group();
  cena.add(grupoMarcado, grupoLivre);
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(2 + i * 0.1, 3, 2), mat);
    m.name = `volume ${i}`;
    m.position.set(i * 5, 1, 0);
    // 0: grupo marcado; 1: mesh marcado; 2-3: sem marca. Todos sob
    // grupo equivalente p/ a cadeia de groupOrder não separar o
    // balde antes da marca ser a única diferença.
    if (i === 0) grupoMarcado.add(m);
    else {
      if (i === 1) m.userData.boasSemReflexo = true;
      grupoLivre.add(m);
    }
  }
  const stats = optimizeSectorScene(cena,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const fundidos = cena.children.filter((o) => o.userData?.boasRuntimeMerged);
  const marcado = fundidos.find((o) => o.userData.boasSemReflexo === true);
  const livre = fundidos.find((o) => !('boasSemReflexo' in o.userData));
  check('merge preserva boasSemReflexo sem excluir o nao-marcado',
    stats.meshesBefore === 4 && stats.meshesAfter === 2 &&
    fundidos.length === 2 &&
    marcado?.userData.sourceNames.join() === 'volume 0,volume 1' &&
    livre?.userData.sourceNames.join() === 'volume 2,volume 3');
}
// options null = padrão declarado (não lança ao ler minGroup) e
// visual-cell funde exato; entry null não prova visual-cell e
// não funde (só visual-cell otimiza, ver bloco do role abaixo).
{
  const cenaRole = () => {
    const cena = new THREE.Group(); cena.name = 'city-cell-0-0';
    const geo = new THREE.BoxGeometry(1, 2, 1);
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(geo, otherMaterial);
      m.name = `volume ${i}`; m.position.set(i * 2, 1, 0); cena.add(m);
    }
    return cena;
  };
  const stats = optimizeSectorScene(cenaRole(),
    { id: 'city-cell-0-0', role: 'visual-cell' }, null);
  check('options null cai no padrão e visual-cell funde',
    stats.sector === 'city-cell-0-0' && stats.role === 'visual-cell' &&
    stats.instancedGroups === 1 && stats.meshesBefore === 3 &&
    stats.meshesAfter === 1);
  const semEntry = optimizeSectorScene(cenaRole(), null, null);
  check('entry null sem prova de visual-cell nao funde',
    semEntry.sector === 'city-cell-0-0' && semEntry.role === null &&
    semEntry.enabled === false && semEntry.skipped === 'role-ausente' &&
    semEntry.meshesAfter === 3);
}
// Opções fora do contrato caem no padrão declarado: minGroup
// NaN/0/1/texto não instancia mesh solitário e bucketM
// NaN/Infinity/absurdo/texto não funde prédios a 5 km num balde só
// (frustum culling do balde espacial). Valor são segue exato:
// minGroup 3 segura o par e bucketM 128 junta o que o padrão separa.
{
  const cenaOpcoes = (xs) => {
    const cena = new THREE.Group();
    for (const x of xs) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 10),
        otherMaterial);
      m.name = 'predio'; m.position.set(x, 7.5, 0); cena.add(m);
    }
    return cena;
  };
  let ok = true;
  for (const minGroup of [NaN, 0, 1, '1', 2.5]) {
    const cena = cenaOpcoes([0]);
    const stats = optimizeSectorScene(cena,
      { id: 'city-cell-0-0', role: 'visual-cell' }, { minGroup });
    ok = ok && stats.meshesAfter === 1 && stats.instancedGroups === 0 &&
      cena.children[0].name === 'predio';
  }
  for (const bucketM of [NaN, Infinity, 1e308, 0, -64, '5000']) {
    const cena = cenaOpcoes([0, 5000]);
    const stats = optimizeSectorScene(cena,
      { id: 'city-cell-0-0', role: 'visual-cell' }, { bucketM });
    ok = ok && stats.meshesAfter === 2 && stats.mergedGroups === 0 &&
      stats.instancedGroups === 0;
  }
  const cenaMin = cenaOpcoes([0, 20]);
  const statsMin = optimizeSectorScene(cenaMin,
    { id: 'city-cell-0-0', role: 'visual-cell' }, { minGroup: 3 });
  const cenaBalde = cenaOpcoes([0, 100]);
  const statsBalde = optimizeSectorScene(cenaBalde,
    { id: 'city-cell-0-0', role: 'visual-cell' }, { bucketM: 128 });
  check('opcoes malformadas do merge caem no padrao', ok &&
    statsMin.meshesAfter === 2 && statsBalde.meshesAfter === 1);
}
// Mesh quebrado não derruba o passe: sem geometria (null) ou com
// geometria vazia (sem position) lançava TypeError na pré-passagem
// de stats, antes da contenção do eligible(), e o setor inteiro
// perdia o merge. InstancedMesh com count malformado idem nos
// stats: primcount efetivo 0, sem trianglesBefore Infinity/NaN.
// Os saudáveis do mesmo balde fundem normal e o quebrado fica solto.
{
  const cenaQuebrada = (quebrado) => {
    const cena = new THREE.Group();
    cena.add(quebrado);
    for (const x of [20, 40]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 10),
        otherMaterial);
      m.name = 'predio'; m.position.set(x, 7.5, 0); cena.add(m);
    }
    return cena;
  };
  const semGeometria = new THREE.Mesh(
    new THREE.BoxGeometry(14, 15, 10), otherMaterial);
  semGeometria.geometry = null;
  const vazia = new THREE.Mesh(new THREE.BufferGeometry(), otherMaterial);
  let ok = true;
  for (const quebrado of [semGeometria, vazia]) {
    const cena = cenaQuebrada(quebrado);
    const stats = optimizeSectorScene(cena,
      { id: 'city-cell-0-0', role: 'visual-cell' });
    ok = ok && stats.mergedGroups === 1 && stats.meshesBefore === 3 &&
      stats.meshesAfter === 2 && cena.children.includes(quebrado) &&
      stats.trianglesBefore === 24 &&
      stats.trianglesAfter === stats.trianglesBefore;
  }
  for (const count of [Infinity, 'false', 2 ** 31, -1]) {
    const instanciado = new THREE.InstancedMesh(
      new THREE.BoxGeometry(14, 15, 10), otherMaterial, 2);
    instanciado.count = count;
    const cena = cenaQuebrada(instanciado);
    const stats = optimizeSectorScene(cena,
      { id: 'city-cell-0-0', role: 'visual-cell' });
    ok = ok && stats.mergedGroups === 1 &&
      stats.trianglesBefore === 24 &&
      stats.trianglesAfter === stats.trianglesBefore;
  }
  // Count são segue exato nos stats (2 instâncias × 12 triângulos).
  const sao = new THREE.InstancedMesh(
    new THREE.BoxGeometry(14, 15, 10), otherMaterial, 2);
  const statsSao = optimizeSectorScene(cenaQuebrada(sao),
    { id: 'city-cell-0-0', role: 'visual-cell' });
  // count acima da capacidade do instanceMatrix: instância sem
  // matriz colapsa na origem e não conta triângulo (capacidade 1,
  // count 10 publicava 120 triângulos p/ 12 desenhados).
  const semMatriz = new THREE.InstancedMesh(
    new THREE.BoxGeometry(14, 15, 10), otherMaterial, 1);
  semMatriz.count = 10;
  const statsSemMatriz = optimizeSectorScene(cenaQuebrada(semMatriz),
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('mesh quebrado contido sem derrubar o merge', ok &&
    statsSao.trianglesBefore === 48 &&
    statsSao.trianglesAfter === 48 &&
    statsSemMatriz.trianglesBefore === 36 &&
    statsSemMatriz.trianglesAfter === 36);
}
// Prédio denso fundido/instanciado: sourceBoxOf duplicava o stride
// da coleta solta e pulava os cantos do volume (grade interna de
// 20 mil vértices em y=7 + caixa 14x15x10 no fim): centro
// deslocado, meia trocada, yaw 90° e beiral na grade interna nos
// dois substitutos. A régua única de extremos suportados preserva
// centro/meia/beiral exatos por fonte.
{
  const nx = 200, nz = 100, pos = [], idx = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    pos.push(-6 + 12 * i / (nx - 1), 7, -4 + 8 * j / (nz - 1));
  }
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const base = nx * nz;
  for (const y of [0, 15]) for (const z of [-5, 5]) for (const x of [-7, 7]) {
    pos.push(x, y, z);
  }
  for (const face of [[0, 1, 5, 0, 5, 4], [3, 2, 6, 3, 6, 7],
      [2, 0, 4, 2, 4, 6], [1, 3, 7, 1, 7, 5],
      [4, 5, 7, 4, 7, 6], [2, 3, 1, 2, 1, 0]]) {
    for (const i of face) idx.push(base + i);
  }
  const geoDensa = new THREE.BufferGeometry();
  geoDensa.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geoDensa.setIndex(idx);
  geoDensa.computeVertexNormals();
  let ok = true;
  for (const instanciar of [false, true]) {
    const cena = new THREE.Group();
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(instanciar ? geoDensa : geoDensa.clone(),
        otherMaterial);
      m.name = `predio denso ${i}`;
      m.position.x = i * 30;
      cena.add(m);
    }
    const stats = optimizeSectorScene(cena,
      { id: 'city-cell-0-0', role: 'visual-cell' });
    const caixas = collectBuildingBoxes(cena);
    ok = ok && (instanciar
      ? stats.instancedGroups === 1 : stats.mergedGroups === 1) &&
      caixas.length === 2 &&
      caixas.every((caixa, i) =>
        Math.abs(caixa.center.x - i * 30) < 1e-6 &&
        Math.abs(caixa.center.z) < 1e-6 &&
        Math.abs(caixa.halfExtents.x - 7) < 1e-6 &&
        Math.abs(caixa.halfExtents.z - 5) < 1e-6 &&
        Math.abs(caixa.yaw) < 1e-6 &&
        Math.abs(caixa.eaveY - 15) < 1e-6 &&
        Math.abs(caixa.footprintRatio - 1) < 1e-6);
  }
  check('predio denso fundido/instanciado preserva canto e beiral', ok);
}
// Count de atributo divergente da capacidade do array: todos os
// atributos com count truncado passavam na igualdade de contagens e
// o mergeAttributes estourava RangeError, derrubando o passe do
// setor inteiro. Mesh quebrado fica solto; o par saudável funde.
// Idem spike referenciado só além de index.count: o renderer não o
// submete e a caixa-fonte do fundido não pode incluí-lo.
{
  const cena = new THREE.Group();
  for (let i = 0; i < 2; i++) {
    const geo = new THREE.BoxGeometry(10, 15, 10).toNonIndexed();
    for (const nome of Object.keys(geo.attributes)) {
      geo.attributes[nome].count = 12;
    }
    const m = new THREE.Mesh(geo, otherMaterial);
    m.name = `predio count truncado ${i}`;
    m.position.set(i * 30, 7.5, 0);
    cena.add(m);
  }
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(10, 15, 10),
      otherMaterial);
    m.name = `predio sao ${i}`;
    m.position.set(100 + i * 20, 7.5, 0);
    cena.add(m);
  }
  const stats = optimizeSectorScene(cena,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('count divergente do array nao derruba o passe nem funde',
    stats.mergedGroups === 1 && stats.removedMeshes === 2 &&
    cena.children.filter((o) =>
      o.name.startsWith('predio count truncado')).length === 2);
  const cenaSpike = new THREE.Group();
  for (let i = 0; i < 2; i++) {
    const geo = new THREE.BoxGeometry(10, 15, 10);
    const pos = geo.attributes.position;
    const posNovo = new Float32Array(pos.array.length + 3);
    posNovo.set(pos.array);
    posNovo.set([100, 0, 0], pos.array.length);
    geo.setAttribute('position',
      new THREE.BufferAttribute(posNovo, 3));
    for (const nome of ['normal', 'uv']) {
      const attr = geo.attributes[nome];
      const arr = new Float32Array(attr.array.length + attr.itemSize);
      arr.set(attr.array);
      geo.setAttribute(nome,
        new THREE.BufferAttribute(arr, attr.itemSize));
    }
    const idx = new Uint16Array(geo.index.array.length + 3);
    idx.set(geo.index.array);
    idx.set([24, 0, 1], geo.index.array.length);
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.index.count = 36;
    const m = new THREE.Mesh(geo, otherMaterial);
    m.name = `predio spike fora do count ${i}`;
    m.position.set(i * 30, 7.5, 0);
    cenaSpike.add(m);
  }
  optimizeSectorScene(cenaSpike,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  const caixasSpike = collectBuildingBoxes(cenaSpike);
  check('spike alem de index.count fora da caixa-fonte',
    caixasSpike.length === 2 &&
    caixasSpike.every((caixa, i) =>
      Math.abs(caixa.max.x - (i * 30 + 5)) < 1e-6 &&
      Math.abs(caixa.center.x - i * 30) < 1e-6 &&
      caixa.footprintRatio > 0.99));
  // index.count acima da capacidade do array (360 num array de
  // 36): o draw do mesh solto submete intervalo fora do buffer e
  // o WebGL rejeita, mas o merge concatenava o array real e
  // ressuscitava o prédio no substituto, com stats declarando
  // 240 triângulos. Fica solto; stats contam a capacidade real.
  const cenaInflada = new THREE.Group();
  for (let i = 0; i < 2; i++) {
    const geo = new THREE.BoxGeometry(10, 15, 10);
    geo.index.count = 360;
    const m = new THREE.Mesh(geo, otherMaterial);
    m.name = `predio count inflado ${i}`;
    m.position.set(i * 20, 7.5, 0);
    cenaInflada.add(m);
  }
  const statsInflada = optimizeSectorScene(cenaInflada,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('index.count acima do array nao funde nem infla stats',
    statsInflada.mergedGroups === 0 &&
    statsInflada.instancedGroups === 0 &&
    statsInflada.removedMeshes === 0 &&
    statsInflada.trianglesBefore === 24 &&
    statsInflada.trianglesAfter === 24 &&
    cenaInflada.children.length === 2);
}
// Nome Symbol/getter hostil de mesh/material lançava TypeError na
// interpolação/RegExp e derrubava merge e coleta do setor inteiro;
// ilegível vale sem nome, o são ao lado funde/coleta igual.
{
  const cenaNome = (nomeMesh, nomeMaterial) => {
    const cena = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial();
    mat.name = nomeMaterial;
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(8, 12, 8), mat);
      m.name = i === 0 ? nomeMesh : `predio ${i}`;
      m.position.set(i * 12, 6, 0);
      cena.add(m);
    }
    return cena;
  };
  const cenaSymbolMesh = cenaNome(Symbol('x'), 'reboco');
  const statsSymbolMesh = optimizeSectorScene(cenaSymbolMesh,
    { id: 'city-cell-0-0', role: 'visual-cell' });
  check('nome Symbol de mesh nao derruba merge nem coleta',
    statsSymbolMesh.meshesAfter === 1 &&
    cenaSymbolMesh.children[0].userData.sourceNames[0] === '(sem nome)' &&
    collectBuildingBoxes(cenaSymbolMesh).length === 3);
  const cenaSymbolMat = cenaNome('predio 0', Symbol('y'));
  const statsSymbolMat = optimizeSectorScene(cenaSymbolMat,
    { id: Symbol('setor'), role: 'visual-cell' });
  check('nome Symbol de material/setor nao derruba merge nem coleta',
    statsSymbolMat.meshesAfter === 1 && statsSymbolMat.sector === null &&
    cenaSymbolMat.children[0].userData.materialName === null &&
    collectBuildingBoxes(cenaSymbolMat).length === 3);
  const cenaHostil = cenaNome('predio 0', 'reboco');
  Object.defineProperty(cenaHostil.children[0], 'name',
    { get() { throw new Error('boom'); } });
  check('getter hostil de nome nao derruba merge nem coleta',
    optimizeSectorScene(cenaHostil,
      { id: 'city-cell-0-0', role: 'visual-cell' }).meshesAfter === 1 &&
    collectBuildingBoxes(cenaHostil).length === 3);
}
// Só visual-cell otimiza: role ausente/vazio/não-texto fundia igual
// (3 -> 1) e o manifesto não valida role na carga — setor de chão
// com role faltando perdia a identidade no merge. Getter hostil em
// id/role/opções e role Symbol lançavam e derrubavam a carga do
// setor inteiro. Ilegível vale ausente/padrão, sem fundir sem prova.
{
  const cenaRole = () => {
    const cena = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ name: 'concreto' });
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(8, 12, 8), mat);
      m.name = `volume ${i}`;
      m.position.set(i * 12, 6, 0);
      cena.add(m);
    }
    return cena;
  };
  const semProva = [
    { id: 'c' }, { id: 'c', role: '' }, { id: 'c', role: null },
    { id: 'c', role: 0 }, { id: 'c', role: Symbol('x') },
    { id: 'c', get role() { throw new Error('boom'); } }, null, {},
  ];
  check('role sem prova de visual-cell nao funde nem lanca',
    semProva.every((entry) => {
      const stats = optimizeSectorScene(cenaRole(), entry);
      return stats.enabled === false && stats.skipped === 'role-ausente' &&
        stats.role === null && stats.meshesAfter === 3;
    }));
  let leiturasRole = 0;
  const statsMutante = optimizeSectorScene(cenaRole(), {
    id: 'c',
    get role() { return ++leiturasRole === 1 ? 'ground-cell' : 'visual-cell'; },
  });
  check('role mutante lido 1x e o conferido e o usado',
    leiturasRole === 1 && statsMutante.enabled === false &&
    statsMutante.skipped === 'role-ground-cell' &&
    statsMutante.meshesAfter === 3);
  const statsHostil = optimizeSectorScene(cenaRole(),
    { get id() { throw new Error('boom'); }, role: 'visual-cell' },
    { get minGroup() { throw new Error('boom'); },
      get bucketM() { throw new Error('boom'); } });
  check('id/opcoes hostis caem no padrao e visual-cell funde',
    statsHostil.enabled === true && statsHostil.sector === null &&
    statsHostil.meshesAfter === 1);
}
// Mesh hostil nao derruba o passe: isMesh/geometry/userData/
// renderOrder/layers/visible/material/matrixWorld com getter que
// lanca derrubavam o merge do setor inteiro na pre-passagem/
// agrupamento, inclusive os predios saos ao lado. Ilegivel fica
// solto so nele; os saos instanciam e os stats contam 3 -> 2.
{
  const camposHostis = ['isMesh', 'geometry', 'userData',
    'renderOrder', 'layers', 'visible', 'material', 'matrixWorld'];
  check('mesh hostil contido, saos instanciam', camposHostis.every(
    (campo) => {
      const cena = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ name: 'reboco' });
      const geo = new THREE.BoxGeometry(14, 15, 10);
      geo.translate(0, 7.5, 0);
      for (let i = 0; i < 3; i++) {
        const m = new THREE.Mesh(geo, mat);
        m.name = 'predio'; m.position.x = i * 30;
        cena.add(m);
      }
      Object.defineProperty(cena.children[2], campo,
        { get() { throw new Error('boom'); } });
      const stats = optimizeSectorScene(cena,
        { id: 'hostil', role: 'visual-cell' });
      return stats.enabled === true && stats.instancedGroups === 1 &&
        stats.meshesBefore === 3 && stats.meshesAfter === 2 &&
        cena.children.length === 2;
    }));
  // Grupo que lanca (geometria congelada) fica solto inteiro sem
  // derrubar o grupo sao nem contar substituto que nao nasceu.
  const cenaGrupos = new THREE.Group();
  const matA = new THREE.MeshStandardMaterial({ name: 'reboco' });
  const geoA = new THREE.BoxGeometry(14, 15, 10);
  geoA.translate(0, 7.5, 0);
  Object.freeze(geoA);
  const matB = new THREE.MeshStandardMaterial({ name: 'concreto' });
  const geoB = new THREE.BoxGeometry(10, 12, 10);
  geoB.translate(0, 6, 0);
  for (let i = 0; i < 2; i++) {
    const a = new THREE.Mesh(geoA, matA);
    a.name = 'predio a'; a.position.x = i * 30;
    cenaGrupos.add(a);
    const b = new THREE.Mesh(geoB, matB);
    b.name = 'predio b'; b.position.x = 200 + i * 30;
    cenaGrupos.add(b);
  }
  const statsGrupos = optimizeSectorScene(cenaGrupos,
    { id: 'grupos', role: 'visual-cell' });
  check('grupo hostil contido, grupo sao instancia',
    statsGrupos.instancedGroups === 1 &&
    statsGrupos.meshesBefore === 4 && statsGrupos.meshesAfter === 3 &&
    cenaGrupos.children.length === 3);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
