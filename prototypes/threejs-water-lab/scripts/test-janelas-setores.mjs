import assert from 'node:assert';
import * as THREE from 'three';
import { createVisualLife } from '../src/visualLife.js';

// C1 (criticos-cidade-instancing): janelas têm um único dono — o setor.
// Antes havia um grupo permanente sobre a cidade inteira + cópia por setor
// no replay de setSectorHooks: duplicata no boot e janelas flutuando após
// o unload. Aqui o wiring replica o main.js: createVisualLife com a cidade
// já carregada e depois tintSector por setor (replay dos hooks).

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok', name); };

const setorComPredio = (nome, x) => {
  const setor = new THREE.Group();
  setor.name = nome;
  const predio = new THREE.Mesh(
    new THREE.BoxGeometry(14, 12, 10),
    new THREE.MeshStandardMaterial({ name: 'reboco', color: 0xcccccc }));
  predio.name = 'predio';
  predio.position.set(x, 66, 0);
  setor.add(predio);
  return setor;
};

const gruposJanela = (raiz) => {
  const achados = [];
  raiz.traverse((o) => { if (o.name === 'janelas-fachada') achados.push(o); });
  return achados;
};
const instancias = (grupo) =>
  grupo.children.find((c) => c.name === 'janelas-vidros')?.count ?? 0;

const scene = new THREE.Scene();
const cidade = new THREE.Group();
const setorA = setorComPredio('setor-a', 0);
const setorB = setorComPredio('setor-b', 100);
cidade.add(setorA, setorB);
scene.add(cidade);

const vida = createVisualLife(scene, { cityObject: cidade });

check('boot sem grupo permanente: nenhuma janela antes do hook por setor', () => {
  assert.equal(vida.snapshot().windows, 0);
  assert.equal(gruposJanela(scene).length, 0);
});

let totalA = 0, totalB = 0;
check('replay por setor: um grupo por setor, sem duplicata', () => {
  vida.tintSector(setorA);
  vida.tintSector(setorB);
  const grupos = gruposJanela(scene);
  assert.equal(grupos.length, 2);
  assert.ok(grupos.every((g) => g.parent === setorA || g.parent === setorB),
    'grupo de janelas fora do setor dono');
  assert.equal(gruposJanela(vida.object).length, 0, 'grupo órfão na vida visual');
  totalA = instancias(grupos.find((g) => g.parent === setorA));
  totalB = instancias(grupos.find((g) => g.parent === setorB));
  assert.ok(totalA > 0 && totalB > 0);
  assert.equal(vida.snapshot().windows, totalA + totalB);
  // Replay repetido do mesmo setor não duplica.
  vida.tintSector(setorA);
  assert.equal(gruposJanela(scene).length, 2);
  assert.equal(vida.snapshot().windows, totalA + totalB);
});

check('unload devolve orçamento e não deixa janela flutuando', () => {
  cidade.remove(setorA);
  vida.update(1.1); // dispara pruneWindows
  assert.equal(vida.snapshot().windows, totalB);
  assert.equal(vida.snapshot().windowsRemaining, 3000 - totalB);
  assert.equal(gruposJanela(scene).length, 1);
  cidade.remove(setorB);
  vida.update(1.1);
  assert.equal(vida.snapshot().windows, 0);
  assert.equal(vida.snapshot().windowsRemaining, 3000);
  assert.equal(gruposJanela(scene).length, 0);
});

check('recarregar setor recria uma única cópia', () => {
  cidade.add(setorA);
  vida.tintSector(setorA);
  assert.equal(gruposJanela(scene).length, 1);
  assert.equal(vida.snapshot().windows, totalA);
});

check('setor rotacionado: janela continua na fachada em mundo', () => {
  const setorC = setorComPredio('setor-c', 0);
  setorC.position.set(200, 0, -100);
  setorC.rotation.y = Math.PI / 3;
  cidade.add(setorC);
  cidade.updateMatrixWorld(true);
  vida.tintSector(setorC);
  const grupo = gruposJanela(setorC)[0];
  assert.ok(grupo, 'sem grupo de janelas no setor rotacionado');
  // Centro do prédio em mundo: setor * (0,66,0). Toda janela deve
  // ficar a no máximo meia diagonal da caixa (14x10) + offset dela.
  const centro = new THREE.Vector3(0, 66, 0).applyMatrix4(setorC.matrixWorld);
  const vidros = grupo.children.find((c) => c.name === 'janelas-vidros');
  const m = new THREE.Matrix4(), p = new THREE.Vector3();
  grupo.updateMatrixWorld(true);
  for (let i = 0; i < vidros.count; i++) {
    vidros.getMatrixAt(i, m);
    p.setFromMatrixPosition(m).applyMatrix4(vidros.matrixWorld);
    assert.ok(Math.hypot(p.x - centro.x, p.z - centro.z) <= 9,
      `janela longe da fachada: ${p.x},${p.z} centro ${centro.x},${centro.z}`);
    assert.ok(Math.abs(p.y - 66) <= 6, `janela fora da altura: ${p.y}`);
  }
});

check('mesh absurdo no setor longe nao estica bounds nem teto', () => {
  // Setor a 1 km do foco (origem): fração mínima = 135. Terreno
  // gigante e prédio gigante rejeitado pelo cálculo de janelas
  // esticavam os bounds do setor até o jogador (setFromObject) e o
  // setor longe recebia o teto cheio de perto (360 na sonda).
  const cena2 = new THREE.Scene();
  const cidade2 = new THREE.Group();
  const setorLonge = new THREE.Group();
  for (let i = 0; i < 10; i++) {
    const predio = new THREE.Mesh(new THREE.BoxGeometry(14, 12, 10),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    predio.name = 'predio';
    predio.position.set(1000 + i * 30, 66, 0);
    setorLonge.add(predio);
  }
  const terreno = new THREE.Mesh(new THREE.BoxGeometry(4000, 1, 4000),
    new THREE.MeshStandardMaterial({ name: 'terreno' }));
  terreno.name = 'terreno';
  terreno.position.set(1000, 0, 0);
  const gigante = new THREE.Mesh(new THREE.BoxGeometry(4000, 12, 10),
    new THREE.MeshStandardMaterial({ name: 'reboco' }));
  gigante.name = 'predio';
  gigante.position.set(1000, 66, 500);
  setorLonge.add(terreno, gigante);
  cidade2.add(setorLonge);
  cena2.add(cidade2);
  const vida2 = createVisualLife(cena2, { cityObject: cidade2 });
  vida2.tintSector(setorLonge);
  assert.equal(vida2.snapshot().windows, 135,
    'setor longe fora da fração mínima: bounds envenenados');
});

console.log(`${passed}/6`);
