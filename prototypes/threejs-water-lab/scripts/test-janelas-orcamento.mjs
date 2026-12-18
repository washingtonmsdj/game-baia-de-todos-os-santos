import assert from 'node:assert';
import * as THREE from 'three';
import { ORCAMENTO_JANELAS, tetoJanelasPorDistancia, distanciaBoundsXZ,
  ordenarPorDistancia, deveTrocarOrcamento, comprimentoLista,
  LISTA_MAX_TEMA_JANELAS } from '../src/janelasOrcamentoCore.mjs';
import { createVisualLife } from '../src/visualLife.js';

// Orçamento de janelas por distância ao jogador: teto cheio no raio de
// carga, fração mínima no horizonte, pendente entra do mais perto e
// toma o lugar do janelado mais longe (histerese), setor que ficou
// perto reconstrói com teto maior. Antes era ordem de chegada
// (900/setor, 3000 total): setor longe do boot queimava o orçamento
// dos setores que o jogador estava vendo.

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok', name); };

check('teto por distância: cheio perto, mínimo longe, linear no meio', () => {
  const { porSetor, raioCheioM, raioMinimoM, fracaoMinima } = ORCAMENTO_JANELAS;
  const minimo = Math.round(porSetor * fracaoMinima);
  assert.equal(tetoJanelasPorDistancia(0), porSetor);
  assert.equal(tetoJanelasPorDistancia(raioCheioM), porSetor);
  assert.equal(tetoJanelasPorDistancia(raioMinimoM), minimo);
  assert.equal(tetoJanelasPorDistancia(5000), minimo);
  const meio = tetoJanelasPorDistancia((raioCheioM + raioMinimoM) / 2);
  assert.ok(meio > minimo && meio < porSetor, `meio fora da rampa: ${meio}`);
  // Desconhecida não inventa proximidade.
  assert.equal(tetoJanelasPorDistancia(null), minimo);
  assert.equal(tetoJanelasPorDistancia(NaN), minimo);
  // Negativa é impossível (distanciaBoundsXZ só devolve >= 0 ou
  // null): não ganha o teto cheio de setor colado no jogador.
  assert.equal(tetoJanelasPorDistancia(-1), minimo);
  assert.equal(tetoJanelasPorDistancia(-1e9), minimo);
});

check('distância aos bounds: 0 dentro, euclidiana fora, null inválido', () => {
  const bounds = { minX: 100, maxX: 200, minZ: -50, maxZ: 50 };
  assert.equal(distanciaBoundsXZ({ x: 150, z: 0 }, bounds), 0);
  assert.equal(distanciaBoundsXZ({ x: 100, z: 90 }, bounds), 40);
  assert.equal(Math.round(distanciaBoundsXZ({ x: 70, z: 90 }, bounds)), 50);
  assert.equal(distanciaBoundsXZ({ x: NaN, z: 0 }, bounds), null);
  assert.equal(distanciaBoundsXZ({ x: 0, z: 0 }, null), null);
});

check('ordenar pendentes: mais perto primeiro, desconhecido por último', () => {
  const fila = ordenarPorDistancia([
    { id: 'longe', distanciaM: 800 }, { id: 'sem', distanciaM: null },
    { id: 'perto', distanciaM: 10 }, { id: 'meio', distanciaM: 300 }]);
  assert.deepEqual(fila.map((f) => f.id), ['perto', 'meio', 'longe', 'sem']);
  // Distância negativa impossível vai com as desconhecidas, nunca
  // à frente do setor a 0 m.
  const comNegativa = ordenarPorDistancia([
    { id: 'neg', distanciaM: -500 }, { id: 'zero', distanciaM: 0 },
    { id: 'sem', distanciaM: null }]);
  assert.deepEqual(comNegativa.map((f) => f.id), ['zero', 'neg', 'sem']);
});

check('troca só com folga além da histerese', () => {
  assert.equal(deveTrocarOrcamento(0, 500), true);
  assert.equal(deveTrocarOrcamento(400, 450), false);
  assert.equal(deveTrocarOrcamento(null, 500), false);
  assert.equal(deveTrocarOrcamento(0, null), false);
  // Negativa impossível nunca provoca troca, dos dois lados.
  assert.equal(deveTrocarOrcamento(-1000, 0), false);
  assert.equal(deveTrocarOrcamento(0, -1000), false);
});

// Setor com prédios bastantes para estourar o teto por setor
// (maxPerBox 140 × 10 caixas > 900).
const setorDenso = (nome, x) => {
  const setor = new THREE.Group();
  setor.name = nome;
  for (let i = 0; i < 10; i++) {
    const predio = new THREE.Mesh(
      new THREE.BoxGeometry(30, 30, 20),
      new THREE.MeshStandardMaterial({ name: 'reboco', color: 0xcccccc }));
    predio.name = `predio-${i}`;
    predio.position.set(x + (i % 5) * 40, 75, Math.floor(i / 5) * 40);
    setor.add(predio);
  }
  return setor;
};
const instanciasDoSetor = (setor) => {
  let total = 0;
  setor.traverse((o) => { if (o.name === 'janelas-vidros') total += o.count; });
  return total;
};

check('setor longe nasce com fração mínima; perto, com teto cheio', () => {
  const scene = new THREE.Scene();
  const cidade = new THREE.Group();
  const longe = setorDenso('longe', 2000);
  const perto = setorDenso('perto', 0);
  cidade.add(longe, perto);
  scene.add(cidade);
  const vida = createVisualLife(scene, { cityObject: cidade });
  vida.update(0.016, { x: 0, z: 0 }); // foco = jogador na origem
  vida.tintSector(longe);
  vida.tintSector(perto);
  const minimo = Math.round(ORCAMENTO_JANELAS.porSetor * ORCAMENTO_JANELAS.fracaoMinima);
  assert.ok(instanciasDoSetor(longe) <= minimo,
    `longe estourou o mínimo: ${instanciasDoSetor(longe)} > ${minimo}`);
  assert.equal(instanciasDoSetor(perto), ORCAMENTO_JANELAS.porSetor);
  assert.ok(vida.snapshot().windows <= ORCAMENTO_JANELAS.total);
});

check('orçamento cheio: pendente perto toma o lugar do janelado longe', () => {
  const scene = new THREE.Scene();
  const cidade = new THREE.Group();
  scene.add(cidade);
  const vida = createVisualLife(scene, { cityObject: cidade });
  const setores = [];
  // Cada setor nasce perto do jogador (foco anda junto): 900 cada até
  // encher os 3000; o quinto fica pendente.
  for (let i = 0; i < 5; i++) {
    const setor = setorDenso(`setor-${i}`, i * 1000);
    setores.push(setor);
    cidade.add(setor);
    vida.update(0.016, { x: i * 1000, z: 0 });
    vida.tintSector(setor);
  }
  assert.equal(vida.snapshot().windows, ORCAMENTO_JANELAS.total);
  assert.equal(vida.snapshot().windowsPendingSectors, 1);
  assert.equal(instanciasDoSetor(setores[4]), 0);
  // Jogador fica no setor pendente; tick de poda rebalanceia: o mais
  // longe (setor-0, a 4000 m) cede e vira pendente.
  vida.update(1.1, { x: 4000, z: 0 });
  assert.ok(instanciasDoSetor(setores[4]) > 0, 'pendente perto não entrou');
  assert.equal(instanciasDoSetor(setores[0]), 0, 'longe não cedeu o orçamento');
  assert.equal(vida.snapshot().windowsPendingSectors, 1);
  assert.ok(vida.snapshot().windows <= ORCAMENTO_JANELAS.total);
  assert.ok(vida.snapshot().windowsPendingNearestM > 3000);
});

check('setor que ficou perto reconstrói com teto maior havendo saldo', () => {
  const scene = new THREE.Scene();
  const cidade = new THREE.Group();
  const setor = setorDenso('movel', 2000);
  cidade.add(setor);
  scene.add(cidade);
  const vida = createVisualLife(scene, { cityObject: cidade });
  vida.update(0.016, { x: 0, z: 0 });
  vida.tintSector(setor);
  const antes = instanciasDoSetor(setor);
  assert.ok(antes <= Math.round(ORCAMENTO_JANELAS.porSetor * ORCAMENTO_JANELAS.fracaoMinima));
  vida.update(1.1, { x: 2000, z: 0 }); // jogador chegou; tick rebalanceia
  assert.equal(instanciasDoSetor(setor), ORCAMENTO_JANELAS.porSetor);
});

check('replay no pendente com unload nao podado nao duplica janela', () => {
  const scene = new THREE.Scene();
  const cidade = new THREE.Group();
  scene.add(cidade);
  const vida = createVisualLife(scene, { cityObject: cidade });
  const setores = [];
  for (let i = 0; i < 5; i++) {
    const setor = setorDenso(`replay-${i}`, i * 1000);
    setores.push(setor);
    cidade.add(setor);
    vida.update(0.016, { x: i * 1000, z: 0 });
    vida.tintSector(setor);
  }
  assert.equal(vida.snapshot().windows, ORCAMENTO_JANELAS.total);
  assert.equal(vida.snapshot().windowsPendingSectors, 1);
  // Unload de 2 setores janelados sem tick de poda; replay de
  // tintSector no pendente (setSectorHooks replays onLoaded): a poda
  // interna janela o pendente e o passe externo nao pode criar um
  // segundo grupo no mesmo setor.
  setores[0].removeFromParent();
  setores[1].removeFromParent();
  vida.tintSector(setores[4]);
  assert.equal(instanciasDoSetor(setores[4]), ORCAMENTO_JANELAS.porSetor,
    `pendente duplicado: ${instanciasDoSetor(setores[4])} instancias`);
  assert.equal(vida.snapshot().windowsPendingSectors, 0);
  assert.ok(vida.snapshot().windows <= ORCAMENTO_JANELAS.total);
  // Unload do setor: nenhum grupo orfao sobra nele e o orcamento
  // devolvido e o das janelas que existiam (sem vazamento).
  setores[4].removeFromParent();
  vida.update(1.1, { x: 4000, z: 0 });
  assert.equal(instanciasDoSetor(setores[4]), 0, 'grupo orfao no setor descarregado');
  assert.equal(vida.snapshot().windows,
    instanciasDoSetor(setores[2]) + instanciasDoSetor(setores[3]));
});

check('pendente perto nao fica com o resto de um unico longe despejado', () => {
  const scene = new THREE.Scene();
  const cidade = new THREE.Group();
  scene.add(cidade);
  const vida = createVisualLife(scene, { cityObject: cidade });
  vida.update(0.016, { x: 0, z: 0 }); // jogador na origem
  // 23 setores longe densos enchem os 3000 só com a fração mínima
  // (135 cada, o último com o resto de 30).
  const longes = [];
  for (let i = 0; i < 23; i++) {
    const setor = setorDenso(`longe-${i}`, 2000 + i * 1000);
    longes.push(setor);
    cidade.add(setor);
    vida.tintSector(setor);
  }
  assert.equal(vida.snapshot().windows, ORCAMENTO_JANELAS.total);
  const perto = setorDenso('perto', 0);
  cidade.add(perto);
  vida.tintSector(perto);
  assert.equal(instanciasDoSetor(perto), 0, 'perto nasceu sem orçamento');
  // Um tick: a troca despeja o mais longe (só 30) e o upgrade tem de
  // despejar os seguintes até caber o teto cheio — sem isso o setor
  // do jogador ficava com 30/900 para sempre.
  vida.update(1.1, { x: 0, z: 0 });
  assert.equal(instanciasDoSetor(perto), ORCAMENTO_JANELAS.porSetor,
    `perto ficou com resto: ${instanciasDoSetor(perto)}`);
  assert.ok(vida.snapshot().windows <= ORCAMENTO_JANELAS.total);
  // Estável nos ticks seguintes: sem churn de despejo/reentrada.
  const antes = longes.map(instanciasDoSetor).join(',');
  vida.update(1.1, { x: 0, z: 0 });
  assert.equal(instanciasDoSetor(perto), ORCAMENTO_JANELAS.porSetor);
  assert.equal(longes.map(instanciasDoSetor).join(','), antes, 'churn entre ticks');
  assert.ok(vida.snapshot().windows <= ORCAMENTO_JANELAS.total);
});

// Orçamento null = padrão declarado (não lança ao ler os tetos).
check('orçamento null cai no padrão declarado', () => {
  assert.equal(tetoJanelasPorDistancia(0, null),
    ORCAMENTO_JANELAS.porSetor);
  assert.equal(tetoJanelasPorDistancia(5000, null),
    tetoJanelasPorDistancia(5000));
  assert.equal(deveTrocarOrcamento(0, 500, null), true);
  assert.equal(deveTrocarOrcamento(400, 450, null), false);
});

// Orçamento malformado não inventa teto/troca: campo fora do
// domínio vale o padrão declarado dele, sem apagar os demais.
check('orçamento malformado cai no padrão por campo', () => {
  const minimo = Math.round(ORCAMENTO_JANELAS.porSetor *
    ORCAMENTO_JANELAS.fracaoMinima);
  for (const orcamento of [42, { porSetor: Infinity },
    { porSetor: '900' }, { porSetor: -900 }]) {
    assert.equal(tetoJanelasPorDistancia(0, orcamento),
      ORCAMENTO_JANELAS.porSetor);
    assert.equal(tetoJanelasPorDistancia(5000, orcamento), minimo);
  }
  // Fração fora de [0,1]: longe nunca passa de perto nem negativiza.
  assert.equal(tetoJanelasPorDistancia(5000, { fracaoMinima: 2 }), minimo);
  assert.equal(tetoJanelasPorDistancia(5000, { fracaoMinima: -1 }), minimo);
  // Raios invertidos voltam ao par declarado (rampa do padrão).
  assert.equal(tetoJanelasPorDistancia(400,
    { raioCheioM: 640, raioMinimoM: 160 }), tetoJanelasPorDistancia(400));
  // Histerese negativa/coagida não provoca troca fora da régua.
  assert.equal(deveTrocarOrcamento(500, 400,
    { histereseTrocaM: -1000 }), false);
  assert.equal(deveTrocarOrcamento(0, 50,
    { histereseTrocaM: '10' }), false);
  // Getter hostil vale o padrão do campo; o são ao lado segue.
  assert.equal(tetoJanelasPorDistancia(5000, {
    get porSetor() { throw new Error('boom'); }, fracaoMinima: 0.5,
  }), Math.round(ORCAMENTO_JANELAS.porSetor * 0.5));
  assert.equal(deveTrocarOrcamento(0, 500, {
    get histereseTrocaM() { throw new Error('boom'); },
  }), true);
  // Orçamento válido customizado segue exato.
  const custom = { porSetor: 100, fracaoMinima: 0.5, raioCheioM: 10,
    raioMinimoM: 110, histereseTrocaM: 10 };
  assert.equal(tetoJanelasPorDistancia(0, custom), 100);
  assert.equal(tetoJanelasPorDistancia(60, custom), 75);
  assert.equal(tetoJanelasPorDistancia(1000, custom), 50);
  assert.equal(deveTrocarOrcamento(0, 11, custom), true);
  assert.equal(deveTrocarOrcamento(0, 10, custom), false);
});

// Ponto/bounds/item malformados não derrubam nem invertem o
// rateio: getter hostil vale distância desconhecida, mutante é
// fotografado uma vez e lista que não é array vale vazia.
check('distância e fila com getter hostil/mutante não inventam proximidade', () => {
  const bounds = { minX: 100, maxX: 200, minZ: -50, maxZ: 50 };
  assert.equal(distanciaBoundsXZ(
    { get x() { throw new Error('boom'); }, z: 0 }, bounds), null);
  assert.equal(distanciaBoundsXZ({ x: 0, z: 0 },
    { ...bounds, get minX() { throw new Error('boom'); } }), null);
  // Mutante: validava minX=100 e calculava com -10000, devolvendo
  // 0 (dentro) p/ ponto a 100 m dos bounds declarados.
  let leituras = 0;
  const mutante = { ...bounds,
    get minX() { return leituras++ === 0 ? 100 : -10000; } };
  assert.equal(distanciaBoundsXZ({ x: 0, z: 0 }, mutante), 100);
  assert.equal(leituras, 1);
  // Distância que transborda p/ Infinity é desconhecida, não infinita.
  assert.equal(distanciaBoundsXZ({ x: 1.7e308, z: 1.7e308 }, bounds), null);
  const fila = ordenarPorDistancia([
    { id: 'hostil', get distanciaM() { throw new Error('boom'); } },
    { id: 'longe', distanciaM: 800 },
    { id: 'perto', distanciaM: 10 }]);
  assert.deepEqual(fila.map((f) => f.id), ['perto', 'longe', 'hostil']);
  // Mutante lido uma vez: a primeira leitura manda na ordem.
  let leiturasItem = 0;
  const itemMutante = { id: 'mutante',
    get distanciaM() { return leiturasItem++ === 0 ? 0 : 9999; } };
  assert.deepEqual(ordenarPorDistancia(
    [itemMutante, { id: 'meio', distanciaM: 10 }]).map((f) => f.id),
  ['mutante', 'meio']);
  assert.equal(leiturasItem, 1);
  assert.deepEqual(ordenarPorDistancia('ab'), []);
  assert.deepEqual(ordenarPorDistancia({}), []);
  assert.deepEqual(ordenarPorDistancia(
    [, { id: 'a', distanciaM: 1 }]).map((f) => f.id), ['a']);
});

check('lista revogada/hostil vale vazia sem derrubar a fila sã', () => {
  const revogada = () => {
    const r = Proxy.revocable([], {}); r.revoke(); return r.proxy;
  };
  assert.deepEqual(ordenarPorDistancia(revogada()), []);
  const lengthHostil = new Proxy([{ id: 'a', distanciaM: 1 }], {
    get(t, p, r) {
      if (p === 'length') throw new Error('boom');
      return Reflect.get(t, p, r);
    } });
  assert.deepEqual(ordenarPorDistancia(lengthHostil), []);
  const indiceHostil = [{ id: 'perto', distanciaM: 1 }];
  Object.defineProperty(indiceHostil, '1',
    { get() { throw new Error('boom'); } });
  indiceHostil.length = 2;
  assert.deepEqual(ordenarPorDistancia(indiceHostil).map((f) => f.id),
    ['perto']);
  // Lista esparsa absurda não trava fotografando buraco: acima do
  // teto do tema vale ilegível (fila vazia declarada); no teto
  // exato o item são segue valendo.
  const absurda = new Array(50_000_000);
  absurda[0] = { id: 'perto', distanciaM: 1 };
  assert.equal(comprimentoLista(absurda), null);
  assert.deepEqual(ordenarPorDistancia(absurda), []);
  const noTeto = new Array(LISTA_MAX_TEMA_JANELAS);
  noTeto[LISTA_MAX_TEMA_JANELAS - 1] = { id: 'ultimo', distanciaM: 1 };
  assert.equal(comprimentoLista(noTeto), LISTA_MAX_TEMA_JANELAS);
  assert.deepEqual(ordenarPorDistancia(noTeto).map((f) => f.id),
    ['ultimo']);
});

console.log(`${passed}/13`);
