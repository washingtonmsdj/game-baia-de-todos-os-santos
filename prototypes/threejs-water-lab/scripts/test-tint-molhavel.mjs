import assert from 'node:assert';
import * as THREE from 'three';
import { createVisualLife, tintFacadeMaterials, superficieMolhavel,
  podarRegistrosPorDono, authoredSidewalkPlacements,
  sombrasContatoProps } from '../src/visualLife.js';
import { optimizeSectorScene } from '../src/runtime/cityInstancing.js';

// C4 (críticos cidade/instancing): tint e molhável com cache por material
// de origem + poda por dono no unload. Antes: só o 1º mesh de cada
// material ganhava cor; cada mesh de asfalto gerava clone+registro novo
// e o mapa nunca era podado no ciclo de streaming.

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok', name); };

check('tint: 3 meshes/1 material -> 1 clone, todos tintados', () => {
  const material = new THREE.MeshStandardMaterial({ name: 'reboco', color: 0xcccccc });
  const root = new THREE.Group();
  const meshes = [0, 1, 2].map((i) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material);
    mesh.name = `predio ${i}`;
    root.add(mesh);
    return mesh;
  });
  const cache = new Map();
  assert.equal(tintFacadeMaterials(root, cache), 1);
  assert.equal(cache.size, 1);
  assert.ok(meshes.every((m) => m.material === meshes[0].material));
  assert.notEqual(meshes[0].material, material);
  assert.notEqual(meshes[0].material.color.getHex(), 0xcccccc);
  // Replay não clona de novo nem tinge duas vezes.
  const cor = meshes[0].material.color.getHex();
  assert.equal(tintFacadeMaterials(root, cache), 0);
  assert.equal(meshes[0].material.color.getHex(), cor);
});

const setorComSuperficies = (nome, x) => {
  const setor = new THREE.Group();
  setor.name = nome;
  const asfalto = new THREE.MeshStandardMaterial({ name: 'asfalto', roughness: 0.9 });
  for (let i = 0; i < 3; i++) {
    const pista = new THREE.Mesh(new THREE.BoxGeometry(10, 0.1, 4), asfalto);
    pista.name = `pista ${i}`;
    pista.position.set(x + i * 12, 0, 20);
    setor.add(pista);
  }
  const predio = new THREE.Mesh(new THREE.BoxGeometry(14, 12, 10),
    new THREE.MeshStandardMaterial({ name: 'reboco', color: 0xcccccc }));
  predio.name = 'predio';
  predio.position.set(x, 66, 0);
  setor.add(predio);
  return setor;
};

const scene = new THREE.Scene();
const cidade = new THREE.Group();
scene.add(cidade);
const vida = createVisualLife(scene, { cityObject: cidade });

check('molhavel: 3 meshes/1 material -> 1 registro, clone compartilhado', () => {
  const setor = setorComSuperficies('setor-a', 0);
  cidade.add(setor);
  vida.tintSector(setor);
  assert.equal(vida.snapshot().superficiesMolhaveis, 1);
  const pistas = setor.children.filter((c) => c.name.startsWith('pista'));
  assert.ok(pistas.every((p) => p.material === pistas[0].material));
  // Replay do hook não duplica registro.
  vida.tintSector(setor);
  assert.equal(vida.snapshot().superficiesMolhaveis, 1);
  cidade.remove(setor);
});

check('unload poda registro; ciclo load/unload/load estavel', () => {
  vida.update(1.1); // varredura de poda (dono sem pai)
  assert.equal(vida.snapshot().superficiesMolhaveis, 0);
  for (let ciclo = 0; ciclo < 3; ciclo++) {
    const setor = setorComSuperficies(`setor-ciclo-${ciclo}`, ciclo * 100);
    cidade.add(setor);
    vida.tintSector(setor);
    assert.equal(vida.snapshot().superficiesMolhaveis, 1, `ciclo ${ciclo} load`);
    vida.setClima(ciclo % 2 ? 'dia' : 'chuva');
    cidade.remove(setor);
    vida.releaseSector(setor); // caminho onUnloaded do main
    assert.equal(vida.snapshot().superficiesMolhaveis, 0, `ciclo ${ciclo} unload`);
  }
  vida.setClima('dia');
});

check('tint: material neutro compartilhado nao tinge nao-fachada em nenhuma ordem', () => {
  for (const ordem of [['predio', 'escada'], ['escada', 'predio'], ['predio', 'terreno']]) {
    const material = new THREE.MeshStandardMaterial({ name: 'concreto', color: 0xcccccc });
    const root = new THREE.Group();
    const meshes = {};
    for (const nome of ordem) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material);
      mesh.name = `${nome} x`;
      root.add(mesh);
      meshes[nome] = mesh;
    }
    tintFacadeMaterials(root, new Map());
    assert.notEqual(meshes.predio.material, material, ordem.join('>'));
    const outro = ordem.find((nome) => nome !== 'predio');
    assert.equal(meshes[outro].material, material, ordem.join('>'));
  }
});

check('tint: predio fundido em concreto tinge pela fonte; misto com escada nao', () => {
  const cenaFundida = (nomes) => {
    const material = new THREE.MeshStandardMaterial({ name: 'concreto', color: 0xcccccc });
    const root = new THREE.Group();
    nomes.forEach((nome, i) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(10 + i, 12, 8), material);
      mesh.name = nome;
      mesh.position.set(i * 20, 6, 0);
      root.add(mesh);
    });
    optimizeSectorScene(root, { id: 'city-cell-0-0', role: 'visual-cell' });
    assert.equal(root.children.length, 1, 'merge nao aconteceu');
    return { root, material };
  };
  // Nome sintético do fundido não casa fachada: sem olhar as fontes,
  // o prédio em concreto perdia o tint que o solto ganha (acima).
  const predios = cenaFundida(['predio 0', 'predio 1']);
  assert.equal(tintFacadeMaterials(predios.root, new Map()), 1);
  assert.notEqual(predios.root.children[0].material, predios.material);
  assert.notEqual(predios.root.children[0].material.color.getHex(), 0xcccccc);
  // Grupo misto: tingir o balde tingiria a escada junto — não tinge.
  const misto = cenaFundida(['predio 0', 'escada 1']);
  assert.equal(tintFacadeMaterials(misto.root, new Map()), 0);
  assert.equal(misto.root.children[0].material, misto.material);
});

check('tint: protegido em material de fachada nao tinge (solto e fundido)', () => {
  // A proteção só olhava o nome do material: escada/terreno em reboco
  // ganhava cor de prédio e o grupo fundido prédio+escada em reboco
  // tingia a escada junto (a proteção do misto só valia em concreto).
  for (const [nome, matNome] of [['escada 1', 'reboco'], ['terreno 1', 'fachada']]) {
    const material = new THREE.MeshStandardMaterial({ name: matNome, color: 0xcccccc });
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material);
    mesh.name = nome;
    root.add(mesh);
    assert.equal(tintFacadeMaterials(root, new Map()), 0, nome);
    assert.equal(mesh.material, material, nome);
  }
  const cenaFundida = (nomes) => {
    const material = new THREE.MeshStandardMaterial({ name: 'reboco', color: 0xcccccc });
    const root = new THREE.Group();
    nomes.forEach((nome, i) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(10 + i, 12, 8), material);
      mesh.name = nome;
      mesh.position.set(i * 20, 6, 0);
      root.add(mesh);
    });
    optimizeSectorScene(root, { id: 'city-cell-0-0', role: 'visual-cell' });
    assert.equal(root.children.length, 1, 'merge nao aconteceu');
    return { root, material };
  };
  const misto = cenaFundida(['predio 0', 'escada 1']);
  assert.equal(tintFacadeMaterials(misto.root, new Map()), 0);
  assert.equal(misto.root.children[0].material, misto.material);
  // Fonte genérica em reboco segue tingindo pelo material.
  const generico = cenaFundida(['volume 0', 'volume 1']);
  assert.equal(tintFacadeMaterials(generico.root, new Map()), 1);
  assert.notEqual(generico.root.children[0].material, generico.material);
});

check('molhavel: calcada fundida em material neutro molha pela fonte; misto nao', () => {
  const cenaFundida = (nomes) => {
    const material = new THREE.MeshStandardMaterial(
      { name: 'MVP | percurso pedonal', roughness: 0.9 });
    const root = new THREE.Group();
    nomes.forEach((nome, i) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 0.1, 4), material);
      mesh.name = nome;
      mesh.position.set(i * 12, 0, 20);
      root.add(mesh);
      // Solto, quem decide é o nome do mesh: calçada molha, o resto não.
      assert.equal(superficieMolhavel(mesh), nome.includes('calçada'), nome);
    });
    optimizeSectorScene(root, { id: 'city-cell-0-0', role: 'visual-cell' });
    assert.equal(root.children.length, 1, 'merge nao aconteceu');
    return root.children[0];
  };
  // Nome sintético do fundido não casa calçada: sem olhar as fontes,
  // a calçada em "percurso pedonal" perdia o molhável do mesh solto.
  assert.equal(superficieMolhavel(
    cenaFundida(['MVP | Ladeira | calçada esquerda', 'MVP | Ladeira | calçada direita'])), true);
  // Grupo misto: molhar o balde molharia a fonte não-molhável junto.
  assert.equal(superficieMolhavel(
    cenaFundida(['MVP | Ladeira | calçada esquerda', 'mureta 1'])), false);
});

check('replay apos poda nao molha em dobro nem perde o tint do cache', () => {
  // Mesmo objeto de setor volta depois do unload (releaseSector/poda
  // por dono sem pai): o clone molhado segue no mesh, mas o registro
  // saiu — clonar de novo capturava o molhado como "original".
  const cena2 = new THREE.Scene();
  const cidade2 = new THREE.Group();
  cena2.add(cidade2);
  const vida2 = createVisualLife(cena2, { cityObject: cidade2, clima: 'chuva' });
  const setor = new THREE.Group();
  const asfalto = new THREE.MeshStandardMaterial(
    { name: 'asfalto', roughness: 0.9, color: 0x808080 });
  const pista = new THREE.Mesh(new THREE.BoxGeometry(10, 0.1, 4), asfalto);
  pista.name = 'pista';
  setor.add(pista);
  cidade2.add(setor);
  vida2.tintSector(setor);
  assert.ok(Math.abs(pista.material.roughness - 0.378) < 1e-9, 'chuva molha');
  cidade2.remove(setor);
  vida2.releaseSector(setor);
  assert.equal(vida2.snapshot().superficiesMolhaveis, 0, 'poda no unload');
  cidade2.add(setor);
  vida2.tintSector(setor); // replay do mesmo root
  assert.equal(vida2.snapshot().superficiesMolhaveis, 1, 're-registra 1');
  assert.ok(Math.abs(pista.material.roughness - 0.378) < 1e-9,
    `replay nao molha em dobro: ${pista.material.roughness}`);
  vida2.setClima('dia');
  assert.equal(pista.material.roughness, 0.9, 'dia restaura o seco original');
  assert.equal(pista.material.color.getHex(), 0x808080, 'dia restaura a cor');
  vida2.setClima('chuva');
  assert.ok(Math.abs(pista.material.roughness - 0.378) < 1e-9, 'chuva de novo');
  vida2.dispose();
  // Tint idem: clone fora do cache re-registra no replay; o próximo
  // mesh com o material original reusa o mesmo clone.
  const material = new THREE.MeshStandardMaterial({ name: 'reboco', color: 0xcccccc });
  const root = new THREE.Group();
  const predio = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material);
  predio.name = 'predio 0';
  root.add(predio);
  const cache = new Map();
  tintFacadeMaterials(root, cache);
  const clone = predio.material;
  podarRegistrosPorDono(cache); // dono sem pai: unload
  assert.equal(cache.size, 0, 'cache podado');
  tintFacadeMaterials(root, cache); // replay
  assert.equal(cache.size, 1, 'clone re-registrado');
  assert.equal(predio.material, clone, 'sem clone novo no replay');
  const outro = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material);
  outro.name = 'predio 1';
  root.add(outro);
  tintFacadeMaterials(root, cache);
  assert.equal(outro.material, clone, 'original reusa o clone re-registrado');
});

check('fundido com sourceNames esparso/nao-texto nao tinge nem molha', () => {
  // every() pula buraco de array esparso: identidade só de buracos
  // aprovava por vacuidade nos dois consumidores — tint tingia o
  // grupo de fonte desconhecida e a chuva molhava idem. Fonte
  // não-texto (null) idem: nome vazio caía na regra do material.
  for (const sourceNames of [[, ,], ['predio 0', ,], ['predio 0', null]]) {
    const material = new THREE.MeshStandardMaterial({ name: 'reboco', color: 0xcccccc });
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material);
    mesh.name = 'merged runtime city-cell-0-0 reboco';
    mesh.userData = { boasRuntimeMerged: true, sourceNames };
    root.add(mesh);
    assert.equal(tintFacadeMaterials(root, new Map()), 0,
      `tint com identidade quebrada ${JSON.stringify(sourceNames)}`);
    assert.equal(mesh.material, material);
  }
  for (const sourceNames of [[, ,], ['calçada esquerda', ,], ['calçada esquerda', null]]) {
    const mesh = { isMesh: true, name: 'merged runtime city-cell-0-0 asfalto',
      material: { name: 'asfalto' },
      userData: { boasRuntimeMerged: true, sourceNames } };
    assert.equal(superficieMolhavel(mesh), false,
      `molhavel com identidade quebrada ${JSON.stringify(sourceNames)}`);
  }
  // Identidade íntegra segue decidindo pela fonte, como antes.
  const integro = { isMesh: true, name: 'merged runtime city-cell-0-0',
    material: { name: 'percurso pedonal' },
    userData: { boasRuntimeMerged: true,
      sourceNames: ['calçada esquerda', 'calçada direita'] } };
  assert.equal(superficieMolhavel(integro), true);
  // Lista acima do teto de contagem do tema (1 milhão): esparsa de
  // 50 milhões travava o tint por ~6,8 s fotografando buraco.
  // Identidade acima do teto é quebrada (não tinge nem molha, sem
  // cair na regra do material), e material/props idem contidos.
  const acimaDoTeto = (valor) => new Array(1_000_001).fill(valor);
  const material = new THREE.MeshStandardMaterial(
    { name: 'reboco', color: 0xcccccc });
  const root = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material);
  mesh.name = 'merged runtime city-cell-0-0 reboco';
  mesh.userData = { boasRuntimeMerged: true,
    sourceNames: acimaDoTeto('predio') };
  root.add(mesh);
  assert.equal(tintFacadeMaterials(root, new Map()), 0);
  assert.equal(mesh.material, material);
  assert.equal(superficieMolhavel({ isMesh: true,
    name: 'merged runtime city-cell-0-0 asfalto',
    material: { name: 'asfalto' },
    userData: { boasRuntimeMerged: true,
      sourceNames: acimaDoTeto('calçada') } }), false);
  const materialArray = acimaDoTeto(material);
  const solto = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6),
    materialArray);
  solto.name = 'predio';
  const rootSolto = new THREE.Group();
  rootSolto.add(solto);
  assert.equal(tintFacadeMaterials(rootSolto, new Map()), 0);
  assert.equal(solto.material, materialArray);
  assert.deepEqual(sombrasContatoProps({
    trees: acimaDoTeto({ x: 0, y: 5, z: 0, scale: 1 }) }), []);
  assert.equal(sombrasContatoProps({
    trees: [{ x: 0, y: 5, z: 0, scale: 1 }] }).length, 1);
});

check('tint: cache/registro quebrado cai no padrao sem lancar', () => {
  // Cache null/objeto sem get/set lançava TypeError ao ler .get;
  // registro sem owners derrubava no owners.add e clone sem cor
  // entrava como material inválido. Fora do contrato vale o
  // padrão/registro são, como nas opções null dos outros temas.
  const cena = () => {
    const material = new THREE.MeshStandardMaterial({ name: 'reboco', color: 0xcccccc });
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material);
    mesh.name = 'predio';
    root.add(mesh);
    return { material, root, mesh };
  };
  for (const cacheQuebrado of [null, {}, [], 'cache']) {
    const { root, mesh } = cena();
    assert.equal(tintFacadeMaterials(root, cacheQuebrado), 1);
    assert.ok(mesh.material.color, 'clone são no mesh');
  }
  for (const registro of [{ clone: new THREE.MeshStandardMaterial() },
      { clone: {}, owners: [] }, { clone: null, owners: new Set() }]) {
    const { material, root, mesh } = cena();
    const cache = new Map([[material.uuid, registro]]);
    assert.equal(tintFacadeMaterials(root, cache), 1);
    assert.ok(mesh.material.color, 'registro quebrado nao vira material');
    assert.ok(cache.get(material.uuid).owners instanceof Set,
      'registro substituido pelo sao');
  }
  // Replay com registro quebrado re-registra sem lancar.
  const { root, mesh } = cena();
  tintFacadeMaterials(root, new Map());
  const cacheReplay = new Map([[mesh.material.userData.boasTintOrigem,
    { clone: mesh.material }]]);
  assert.equal(tintFacadeMaterials(root, cacheReplay), 0);
  assert.ok(cacheReplay.get(mesh.material.userData.boasTintOrigem)
    .owners instanceof Set, 'replay re-registra owners');
});

check('opcoes com getter hostil valem o padrao do campo, sao ao lado fica', () => {
  // Desestruturação crua lançava boom e derrubava criação/poda/
  // placements inteiros, apagando o campo são ao lado.
  const hostil = (chave, extras = {}) => Object.defineProperty(
    { ...extras }, chave, { get() { throw new Error('boom'); } });
  const vidaHostil = createVisualLife(new THREE.Scene(),
    hostil('clima', { lightScale: 1 }));
  assert.equal(vidaHostil.snapshot().clima, 'dia', 'clima ilegivel = padrao');
  assert.equal(vidaHostil.snapshot().lightScale, 1, 'lightScale sao preservado');
  vidaHostil.dispose();
  const vidaChuva = createVisualLife(new THREE.Scene(),
    hostil('config', { clima: 'chuva' }));
  assert.equal(vidaChuva.snapshot().clima, 'chuva', 'clima sao preservado');
  vidaChuva.dispose();
  assert.equal(authoredSidewalkPlacements({ meshes: [] }, hostil('spacing')),
    null, 'spacing ilegivel nao lanca');
  const donoVivo = new THREE.Group();
  const pai = new THREE.Group();
  pai.add(donoVivo);
  const cache = new Map([['a', { clone: {}, owners: new Set([donoVivo]) }]]);
  assert.equal(podarRegistrosPorDono(cache, hostil('dono')), 0,
    'dono ilegivel poda so sem pai, sem lancar');
  assert.equal(cache.size, 1);
});

check('poda: registro quebrado nao derruba a poda do sao ao lado', () => {
  // O tint já tolera registro quebrado no cache, mas a poda do
  // mesmo cache lançava (sem owners, owners não-Set, getter
  // hostil em owners/parent) e o registro são ao lado nunca
  // podava — cache vazando a cada unload. Sem dono provado o
  // registro sai; dono vivo/permanente segue exato.
  const hostil = (objeto, chave) => Object.defineProperty(objeto, chave,
    { get() { throw new Error('boom'); } });
  const pai = new THREE.Group();
  const vivo = new THREE.Group();
  pai.add(vivo);
  const morto = new THREE.Group();
  const cache = new Map([
    ['sem-owners', { clone: {} }],
    ['owners-array', { owners: [morto] }],
    ['owners-hostil', hostil({}, 'owners')],
    ['parent-hostil', { owners: new Set([hostil({}, 'parent')]) }],
    ['misto', { owners: new Set([hostil({}, 'parent'), vivo]) }],
    ['morto', { owners: new Set([morto]) }],
    ['vivo', { owners: new Set([vivo]) }],
  ]);
  assert.equal(podarRegistrosPorDono(cache), 5);
  assert.deepEqual([...cache.keys()], ['misto', 'vivo']);
  assert.equal(cache.get('misto').owners.size, 1,
    'parent ilegivel sai, dono vivo fica');
  assert.equal(podarRegistrosPorDono(null), 0);
  assert.equal(podarRegistrosPorDono('cache'), 0);
  const permanente = new Map([['a', { owners: new Set([morto]) }]]);
  assert.equal(podarRegistrosPorDono(permanente,
    { permanente: morto }), 0);
  assert.equal(permanente.size, 1, 'permanente nao poda');
});


check('tint/molhavel: nome Symbol/hostil nao derruba o setor, sao ao lado segue', () => {
  // Nome Symbol lançava na interpolação e getter hostil em
  // name/color/traverse/cache derrubava o tint inteiro, inclusive
  // o prédio são ao lado. Só texto vale nome (material decide sem
  // nome de objeto); campo ilegível vale ausente declarado.
  const hostil = (objeto, chave) => Object.defineProperty(objeto, chave,
    { get() { throw new Error('boom'); } });
  const material = () => new THREE.MeshStandardMaterial(
    { name: 'reboco', color: 0xcccccc });
  const root = new THREE.Group();
  const semNome = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material());
  semNome.name = Symbol('predio');
  const quebrado = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6),
    hostil(material(), 'color'));
  quebrado.name = 'predio quebrado';
  const sao = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material());
  sao.name = 'predio sao';
  root.add(semNome, quebrado, sao);
  assert.equal(tintFacadeMaterials(root, new Map()), 2,
    'sem nome tinge pelo material, sao tinge, quebrado fica');
  assert.notEqual(sao.material.color.getHex(), 0xcccccc, 'sao tingido');
  assert.equal(tintFacadeMaterials(root, hostil({}, 'get')), 0,
    'cache hostil no replay sem lancar');
  assert.equal(tintFacadeMaterials(hostil({}, 'traverse')), 0,
    'root hostil vale sem travessia declarada');
  assert.equal(superficieMolhavel(
    { isMesh: true, name: Symbol('x'), material: { name: 'asfalto' } }), true,
    'molhavel decide pelo material sem nome de objeto');
  assert.equal(superficieMolhavel(hostil(
    { isMesh: true, material: { name: 'asfalto' } }, 'name')), true,
    'nome hostil nao derruba o molhavel');
  // Nome gigante (megabytes) era concatenado/varrido pelas regex
  // e pelo hash a cada mesh: acima do teto vale identidade
  // quebrada — não tinge nem molha — e o são ao lado segue exato.
  const gigante = 'x'.repeat(100_000);
  const rootGigante = new THREE.Group();
  const matGigante = new THREE.MeshStandardMaterial(
    { name: `reboco ${gigante}`, color: 0xcccccc });
  const meshGigante = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6),
    matGigante);
  meshGigante.name = 'predio gigante';
  const sao2 = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material());
  sao2.name = 'predio sao 2';
  rootGigante.add(meshGigante, sao2);
  assert.equal(tintFacadeMaterials(rootGigante, new Map()), 1,
    'nome gigante nao tinge, sao ao lado tinge');
  assert.equal(meshGigante.material, matGigante, 'gigante intacto');
  assert.equal(superficieMolhavel(
    { isMesh: true, name: 'pista', material: { name: `asfalto ${gigante}` } }),
  false, 'material gigante nao molha');
  assert.equal(superficieMolhavel(
    { isMesh: true, name: `pista ${gigante}`, material: { name: 'asfalto' } }),
  false, 'objeto gigante nao molha');
  assert.equal(superficieMolhavel(
    { isMesh: true, name: 'pista', material: { name: 'asfalto' },
      userData: { boasRuntimeMerged: true,
        sourceNames: [`calcada ${gigante}`] } }),
  false, 'fonte gigante nao molha');
  // No teto exato o nome segue valendo (reboco + 1017 = 1024).
  const noTeto = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6),
    new THREE.MeshStandardMaterial(
      { name: `reboco ${'y'.repeat(1017)}`, color: 0xcccccc }));
  noTeto.name = 'predio teto';
  const rootTeto = new THREE.Group();
  rootTeto.add(noTeto);
  assert.equal(tintFacadeMaterials(rootTeto, new Map()), 1,
    'nome no teto exato segue tingindo');
  // Cor fora do domínio: NaN/infinito/texto virava NaN no lerp e
  // o clone quebrado entrava no cache compartilhado; finito
  // absurdo (1e308/-50) e roughness negativo seguiam crus após a
  // mistura. Ilegível não tinge, finito satura em [0,1]/[0,0,92]
  // e o são ao lado segue exato.
  const rootCor = new THREE.Group();
  const quebrados = [Number.NaN, Infinity, '0.5'].map((v, i) => {
    const m = new THREE.MeshStandardMaterial(
      { name: 'reboco', color: 0xcccccc });
    m.color.r = v;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), m);
    mesh.name = `predio cor quebrada ${i}`;
    return mesh;
  });
  const absurdo = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6),
    new THREE.MeshStandardMaterial(
      { name: 'reboco', color: 0xffffff, roughness: -50 }));
  absurdo.material.color.setRGB(1e308, -50, 0.5);
  absurdo.name = 'predio cor absurda';
  const saoCor = new THREE.Mesh(new THREE.BoxGeometry(6, 9, 6), material());
  saoCor.name = 'predio cor sa';
  rootCor.add(...quebrados, absurdo, saoCor);
  const cacheCor = new Map();
  assert.equal(tintFacadeMaterials(rootCor, cacheCor), 2,
    'cor ilegivel nao tinge, absurda e sa tingem');
  for (const mesh of quebrados) {
    assert.equal(cacheCor.has(mesh.material.uuid), false,
      'clone de cor quebrada nao entra no cache');
  }
  assert.ok(absurdo.material.color.toArray()
    .every((v) => Number.isFinite(v) && v >= 0 && v <= 1),
  `cor absurda nao saturou: ${absurdo.material.color.toArray()}`);
  assert.equal(absurdo.material.roughness, 0,
    'roughness negativo nao saturou no piso');
  assert.notEqual(saoCor.material.color.getHex(), 0xcccccc, 'sao tingido');
});

console.log(`${passed}/13`);
