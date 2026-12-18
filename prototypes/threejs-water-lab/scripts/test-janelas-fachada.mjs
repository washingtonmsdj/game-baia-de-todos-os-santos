import assert from 'node:assert';
import * as THREE from 'three';
import { computeWindowPlacements, hash01, orientedFootprint, estimateEaveY,
  encodeSourceBoxes, decodeSourceBoxes, estadoLOD, transformacaoEmPe,
  indicesVerticesReferenciados, nomeObjeto, NOME_OBJETO_MAX,
  maiorVerticeSubmetido,
  amostrarComExtremosSuportados } from '../src/windowPlacements.mjs';
import { collectBuildingBoxes, createFacadeWindows,
  boundsCaixasJanela, orientedBoxFromSamples } from '../src/facadeWindows.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok', name); };

check('prédio plausível ganha janelas nas 4 faces', () => {
  const p = computeWindowPlacements([{ name: 'casarao', min: { x: 0, y: 60, z: 0 }, max: { x: 14, y: 72, z: 10 } }]);
  assert.ok(p.length > 20, p.length);
  assert.ok(new Set(p.map((i) => i.rotationY)).size >= 3);
});
check('caixa baixa/estreita/enorme é ignorada', () => {
  assert.equal(computeWindowPlacements([{ name: 'x', min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 3, z: 10 } }]).length, 0);
  assert.equal(computeWindowPlacements([{ name: 'x', min: { x: 0, y: 0, z: 0 }, max: { x: 200, y: 30, z: 200 } }]).length, 0);
  assert.equal(computeWindowPlacements([]).length, 0);
  assert.equal(computeWindowPlacements(null).length, 0);
});
check('determinístico e teto respeitado', () => {
  const boxes = Array.from({ length: 80 }, (_, i) => ({ name: `p${i}`,
    min: { x: i * 20, y: 50, z: 0 }, max: { x: i * 20 + 16, y: 68, z: 12 } }));
  const a = computeWindowPlacements(boxes, { maxTotal: 500 });
  const b = computeWindowPlacements(boxes, { maxTotal: 500 });
  assert.equal(a.length, 500);
  assert.deepEqual(a, b);
});
check('janela fora da parede e dentro da altura', () => {
  const p = computeWindowPlacements([{ name: 'mercado', min: { x: -5, y: 8, z: -5 }, max: { x: 5, y: 20, z: 5 } }]);
  for (const item of p) {
    assert.ok(item.y > 8 && item.y < 20);
    assert.ok(Math.abs(item.x) > 5 || Math.abs(item.z) > 5, JSON.stringify(item));
  }
});
check('hash estável em [0,1)', () => {
  assert.equal(hash01('abc'), hash01('abc'));
  assert.ok(hash01('abc') >= 0 && hash01('abc') < 1);
  // Nome sem teto não é relido por candidata: o estado do prefixo
  // é fotografado uma vez por caixa e a seed segue exata à chave
  // inteira (nome de 100 mil custava ~60 ms relendo por candidata).
  const nome = `predio-${'a'.repeat(100000)}`;
  const p = computeWindowPlacements([{ name: nome,
    min: { x: -7, y: 0, z: -5 }, max: { x: 7, y: 15, z: 5 },
    center: { x: 0, z: 0 }, halfExtents: { x: 7, z: 5 },
    yaw: 0, eaveY: 15, footprintRatio: 1 }]);
  const frente = p.find((i) => i.rotationY === 0);
  assert.ok(frente);
  assert.equal(frente.seed,
    hash01(`${nome}|z1|${Math.round(frente.x * 2)}|${Math.round(frente.y)}`));
  // Nome de mesh/material tem teto na fronteira (nomeObjeto): sem
  // ele, nome corrompido de 20 MB era relido inteiro em cada regex
  // de fachada/SKIP da coleta/merge (~0,93 s em 4 regex, sonda).
  // Token no prefixo segue provando, token além do teto não prova
  // e nome são segue exato.
  assert.equal(nomeObjeto({ name: 'predio comum' }), 'predio comum');
  assert.equal(nomeObjeto({ name: `predio ${'x'.repeat(100000)}` }).length,
    NOME_OBJETO_MAX);
  assert.ok(!nomeObjeto({ name: `${'x'.repeat(100000)} predio` })
    .includes('predio'));
  assert.equal(nomeObjeto({ name: Symbol('n') }), '');
  const cenaNome = (nomeMesh) => {
    const geo = new THREE.BoxGeometry(14, 15, 10);
    geo.translate(0, 7.5, 0);
    const mesh = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'concreto' }));
    mesh.name = nomeMesh;
    const root = new THREE.Group(); root.add(mesh);
    return root;
  };
  const [caixaGigante] = collectBuildingBoxes(
    cenaNome(`predio ${'x'.repeat(100000)}`));
  assert.ok(caixaGigante);
  assert.ok(caixaGigante.name.length <= NOME_OBJETO_MAX);
  assert.equal(collectBuildingBoxes(
    cenaNome(`${'x'.repeat(100000)} predio`)).length, 0);
});

// C2: prédio rotacionado 30° — janela a <=10 cm do plano da fachada real,
// não nos cantos da bbox axis-aligned.
check('C2 rotacionado 30 graus cola na fachada', () => {
  const yaw = Math.PI / 6, hx = 7, hz = 5, cx = 100, cz = -40;
  const p = computeWindowPlacements([{ name: 'diag', yaw,
    center: { x: cx, z: cz }, halfExtents: { x: hx, z: hz },
    min: { x: cx - 10, y: 10, z: cz - 10 }, max: { x: cx + 10, y: 25, z: cz + 10 },
    eaveY: 25, footprintRatio: 1 }]);
  assert.ok(p.length > 20, p.length);
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  for (const item of p) {
    const dx = item.x - cx, dz = item.z - cz;
    const localX = dx * cos - dz * sin, localZ = dx * sin + dz * cos;
    const distFachada = Math.min(
      Math.abs(Math.abs(localX) - hx), Math.abs(Math.abs(localZ) - hz));
    assert.ok(distFachada <= 0.1, `dist ${distFachada} em ${JSON.stringify(item)}`);
    assert.ok(Math.abs(localX) <= hx + 0.1 && Math.abs(localZ) <= hz + 0.1);
  }
});
check('C2 pegada de retangulo rotacionado recupera yaw/extensao', () => {
  const yaw = Math.PI / 6, cos = Math.cos(yaw), sin = Math.sin(yaw);
  const cantos = [[-7, -5], [7, -5], [7, 5], [-7, 5]]
    .map(([lx, lz]) => [100 + lx * cos + lz * sin, -40 - lx * sin + lz * cos]);
  const fp = orientedFootprint(cantos);
  assert.ok(Math.abs(fp.footprintRatio - 1) < 1e-6, fp.footprintRatio);
  assert.ok(Math.abs(Math.abs(fp.halfExtents.x) - 7) < 1e-6 || Math.abs(Math.abs(fp.halfExtents.x) - 5) < 1e-6);
  assert.ok(Math.abs(fp.center.x - 100) < 1e-6 && Math.abs(fp.center.z + 40) < 1e-6);
});
check('C2 caixa gorda (pegada L) e rejeitada, nao inventa fachada', () => {
  const p = computeWindowPlacements([{ name: 'ele', yaw: 0,
    center: { x: 7, z: 7 }, halfExtents: { x: 7, z: 7 },
    min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 15, z: 14 },
    eaveY: 15, footprintRatio: 0.4 }]);
  assert.equal(p.length, 0);
});
check('C2 beiral: nenhuma janela sobre o telhado', () => {
  const p = computeWindowPlacements([{ name: 'telhado',
    min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 20, z: 10 }, eaveY: 12 }]);
  assert.ok(p.length > 0);
  assert.ok(p.every((i) => i.y < 12 - 1.1), JSON.stringify(p.map((i) => i.y)));
  // estimateEaveY: parede ate 12 (pegada cheia), cumeeira em 16 (pegada fina).
  const amostras = [];
  for (const y of [0, 6, 12]) for (const [x, z] of [[0, 0], [14, 0], [14, 10], [0, 10]])
    amostras.push({ x, y, z });
  amostras.push({ x: 2, y: 16, z: 5 }, { x: 12, y: 16, z: 5 });
  assert.equal(estimateEaveY(amostras, 140), 12);
});
check('topo acima do beiral nao mata a fachada sa', () => {
  // Teto de altura é da fachada (base..beiral): antena/cumeeira
  // acima do beiral esticava max.y e o prédio de beiral 15 m
  // perdia todas as janelas ao cruzar 70 m de topo (48 -> 0).
  const caixa = (maxY, eaveY) => ({ name: 'predio',
    min: { x: -7, y: 0, z: -5 }, max: { x: 7, y: maxY, z: 5 },
    center: { x: 0, z: 0 }, halfExtents: { x: 7, z: 5 },
    yaw: 0, eaveY, footprintRatio: 1 });
  const sao = computeWindowPlacements([caixa(15, 15)]);
  assert.ok(sao.length > 0);
  for (const topo of [70, 71, 100]) {
    assert.equal(computeWindowPlacements([caixa(topo, 15)]).length,
      sao.length, `topo ${topo}`);
  }
  // Fachada de verdade acima do teto segue rejeitada, com ou sem
  // beiral declarado (sem beiral, top = max.y).
  assert.equal(computeWindowPlacements([caixa(100, 100)]).length, 0);
  const semBeiral = caixa(100, undefined);
  assert.equal(computeWindowPlacements([semBeiral]).length, 0);
  // Ponta a ponta: mesh com triângulo de antena até 100 m coleta
  // beiral 15 e gera igual ao prédio sem antena.
  const cena = (topo) => {
    const geo = new THREE.BoxGeometry(14, 15, 10);
    geo.translate(0, 7.5, 0);
    if (topo !== null) {
      const pos = geo.attributes.position;
      const arr = new Float32Array(pos.array.length + 9);
      arr.set(pos.array);
      arr.set([-1, 15, 0, 1, 15, 0, 0, topo, 0], pos.array.length);
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      for (const nome of ['normal', 'uv']) {
        const a = geo.attributes[nome];
        const n = new Float32Array(a.array.length + 3 * a.itemSize);
        n.set(a.array);
        geo.setAttribute(nome, new THREE.BufferAttribute(n, a.itemSize));
      }
      geo.setIndex([...geo.index.array,
        pos.count, pos.count + 1, pos.count + 2]);
    }
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio';
    root.add(mesh);
    return root;
  };
  const semAntena = createFacadeWindows(cena(null)).count;
  assert.ok(semAntena > 0);
  const comAntena = cena(100);
  const [box] = collectBuildingBoxes(comAntena);
  assert.equal(box.max.y, 100);
  assert.equal(box.eaveY, 15);
  assert.equal(createFacadeWindows(comAntena).count, semAntena);
});
// C3: teto estourado distribui pelas 4 faces e todos os andares.
check('C3 teto por caixa rateado nas 4 faces e andares', () => {
  const p = computeWindowPlacements(
    [{ name: 'torre', min: { x: 0, y: 0, z: 0 }, max: { x: 30, y: 45, z: 30 } }],
    { maxPerBox: 60, maxTotal: 60 });
  assert.equal(p.length, 60);
  assert.equal(new Set(p.map((i) => i.rotationY)).size, 4);
  const andares = new Set(p.map((i) => Math.round(i.y)));
  assert.ok(andares.size >= 12, `andares ${andares.size}`);
  assert.ok(Math.max(...p.map((i) => i.y)) > 38, 'topo sem janela');
});
check('C3 teto total rateado entre caixas, nao monopolizado', () => {
  const boxes = Array.from({ length: 10 }, (_, i) => ({ name: `p${i}`,
    min: { x: i * 40, y: 0, z: 0 }, max: { x: i * 40 + 16, y: 18, z: 12 } }));
  const p = computeWindowPlacements(boxes, { maxTotal: 100 });
  assert.equal(p.length, 100);
  for (let i = 0; i < 10; i++) {
    const doPredio = p.filter((j) => j.x >= i * 40 - 1 && j.x <= i * 40 + 17);
    assert.ok(doPredio.length >= 5, `predio ${i} com ${doPredio.length}`);
  }
});
check('C5 sourceBoxes compacto ida e volta', () => {
  const data = encodeSourceBoxes([{ name: 'a',
    min: { x: 1, y: 2, z: 3 }, max: { x: 4, y: 5, z: 6 },
    center: { x: 2.5, z: 4.5 }, halfExtents: { x: 1.5, z: 1.5 },
    yaw: 0.5, eaveY: 4.5, footprintRatio: 0.9 }]);
  assert.ok(data instanceof Float32Array && data.length === 13);
  const [box] = decodeSourceBoxes(data, ['a']);
  assert.equal(box.name, 'a');
  assert.ok(Math.abs(box.yaw - 0.5) < 1e-6 && Math.abs(box.eaveY - 4.5) < 1e-6);
});
// Codec das sourceBoxes é a identidade pareada com
// sourceNames/sourceLocationIds: caixa quebrada lançava no merge
// inteiro ou era lavada (yaw coagido virava 0), dado string virava
// caixa de caracteres, registro parcial truncava a última fonte e
// nome Symbol/string derrubava/trocava a identidade na coleta.
// Quebrado vira registro NaN no mesmo índice (pareamento intacto,
// rejeitado rio abaixo) e o são ao lado segue exato.
check('C5 codec sourceBoxes quebrado nao desloca identidade', () => {
  const fonte = { name: 'predio', min: { x: -7, y: 0, z: -5 },
    max: { x: 7, y: 12, z: 5 }, center: { x: 0, z: 0 },
    halfExtents: { x: 7, z: 5 }, yaw: 0, eaveY: 12, footprintRatio: 1 };
  const data = encodeSourceBoxes([fonte, null,
    { get min() { throw new Error('boom'); } },
    { ...fonte, yaw: '0' }]);
  assert.equal(data.length, 4 * 13);
  const boxes = decodeSourceBoxes(data,
    ['predio', 'quebrada', Symbol('predio'), 'coagida']);
  assert.deepEqual(boxes.map((b) => b.name),
    ['predio', 'quebrada', 'fonte-2', 'coagida']);
  assert.ok(Number.isNaN(boxes[1].min.x) && Number.isNaN(boxes[2].min.x));
  assert.ok(Number.isNaN(boxes[3].yaw));
  assert.equal(computeWindowPlacements(boxes).length,
    computeWindowPlacements([fonte]).length);
  assert.ok(computeWindowPlacements(boxes).length > 0);
  assert.deepEqual(decodeSourceBoxes('1234567890123', ['predio']), []);
  assert.deepEqual(decodeSourceBoxes(data.slice(0, 18),
    ['predio', 'parcial']), []);
  assert.equal(decodeSourceBoxes(encodeSourceBoxes([fonte]),
    'predio')[0].name, 'fonte-0');
  assert.ok(Number.isNaN(decodeSourceBoxes(
    ['-7', 0, -5, 7, 12, 5, 0, 0, 7, 5, 0, 12, 1], ['predio'])[0].min.x));
  assert.equal(encodeSourceBoxes('predio').length, 0);
  // Nome de fonte acima do teto do produtor (NOME_OBJETO_MAX) é
  // identidade quebrada: vale o inventado por índice, sem reter/
  // hashar megabytes; nome no teto exato segue exato e a caixa
  // segue gerando janela.
  const nomeTeto = 'p'.repeat(NOME_OBJETO_MAX);
  assert.equal(decodeSourceBoxes(encodeSourceBoxes([fonte]),
    [nomeTeto])[0].name, nomeTeto);
  const [caixaNomeGigante] = decodeSourceBoxes(
    encodeSourceBoxes([fonte]), ['p'.repeat(100000)]);
  assert.equal(caixaNomeGigante.name, 'fonte-0');
  // Seed muda com o nome inventado (parede cega), contagem não é
  // a mesma do são — o que vale é seguir gerando janela.
  assert.ok(computeWindowPlacements([caixaNomeGigante]).length > 0);
});
// Revisão pós-ondas: mesmo volume coletado duas vezes (OSM + detalhe)
// não duplica janela nem queima orçamento; razão NaN e teto inválido
// rejeitam em vez de inventar fachada.
check('caixa duplicada nao duplica janela', () => {
  const box = { name: 'predio', min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 15, z: 10 } };
  const uma = computeWindowPlacements([box]);
  assert.ok(uma.length > 0);
  assert.equal(computeWindowPlacements([box, { ...box, name: 'osm' }]).length, uma.length);
});
check('footprintRatio NaN e rejeitado', () => {
  assert.equal(computeWindowPlacements([{ name: 'x', footprintRatio: NaN,
    min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 15, z: 10 } }]).length, 0);
});
check('teto invalido nao gera janela', () => {
  const box = { name: 'predio', min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 15, z: 10 } };
  assert.equal(computeWindowPlacements([box], { maxPerBox: -5 }).length, 0);
  assert.equal(computeWindowPlacements([box], { maxTotal: NaN }).length, 0);
  // Teto coagido não inventa orçamento (true -> 1, '10' -> 10) nem
  // lança (Symbol); fracionário vale o piso, sem furar o declarado
  // (maxPerBox 10,9 gerava 11). Válido e Infinity seguem exatos.
  for (const valor of [true, '10', [10], Symbol('teto')]) {
    assert.equal(computeWindowPlacements([box], { maxTotal: valor }).length, 0);
    assert.equal(computeWindowPlacements([box], { maxPerBox: valor }).length, 0);
  }
  assert.equal(computeWindowPlacements([box], { maxPerBox: 10.9 }).length, 10);
  assert.equal(computeWindowPlacements([box], { maxTotal: 10.9 }).length, 10);
  assert.equal(computeWindowPlacements([box], { maxPerBox: 0.9 }).length, 0);
  assert.equal(computeWindowPlacements([box], { maxTotal: 10 }).length, 10);
  assert.equal(computeWindowPlacements([box], { maxTotal: Infinity }).length,
    computeWindowPlacements([box]).length);
});
check('onda8 caixa parcialmente NaN/invertida nao gera placement NaN', () => {
  const base = { name: 'predio', min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 15, z: 10 } };
  assert.equal(computeWindowPlacements([{ ...base, center: { x: 7, z: NaN } }]).length, 0);
  assert.equal(computeWindowPlacements([{ ...base, halfExtents: { x: 7, z: -5 } }]).length, 0);
  assert.equal(computeWindowPlacements([{ ...base, yaw: NaN }]).length, 0);
  assert.equal(computeWindowPlacements([{ ...base,
    min: { x: 14, y: 0, z: 0 }, max: { x: 0, y: 15, z: 10 } }]).length, 0);
  const okPlacements = computeWindowPlacements([base]);
  assert.ok(okPlacements.every((p) => [p.x, p.y, p.z].every(Number.isFinite)));
});
check('caixa invalida nao envenena duplicata valida', () => {
  const box = { name: 'predio', min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 15, z: 10 } };
  const uma = computeWindowPlacements([box]);
  assert.ok(uma.length > 0);
  assert.equal(computeWindowPlacements([{ ...box, footprintRatio: NaN }, box]).length, uma.length);
  assert.equal(computeWindowPlacements([{ ...box, yaw: NaN }, box]).length, uma.length);
  assert.equal(computeWindowPlacements([{ ...box, eaveY: NaN }, box]).length, uma.length);
});
check('caixa hostil/mutante nao derruba a sa ao lado', () => {
  const box = { name: 'predio', min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 15, z: 10 } };
  const vizinho = { name: 'vizinho', min: { x: 30, y: 0, z: 0 }, max: { x: 44, y: 15, z: 10 } };
  const uma = computeWindowPlacements([box]).length;
  assert.ok(uma > 0);
  // Nome nao-texto e so semente do hash: vale '' e a caixa sã gera
  // igual a sem nome, sem lancar nem derrubar o vizinho.
  const semNome = computeWindowPlacements([{ ...box, name: '' }]).length;
  for (const name of [Symbol('predio'), 42,
    { toString() { throw new Error('boom'); } }]) {
    assert.equal(computeWindowPlacements([{ ...box, name }]).length, semNome);
  }
  assert.equal(computeWindowPlacements(
    [{ ...box, name: Symbol('predio') }, vizinho]).length,
    semNome + computeWindowPlacements([vizinho]).length);
  // Getter hostil em campo de geometria rejeita so aquela caixa.
  for (const campo of ['min', 'center', 'yaw', 'eaveY', 'footprintRatio']) {
    const hostil = { ...box, get [campo]() { throw new Error('boom'); } };
    assert.equal(computeWindowPlacements([hostil, vizinho]).length,
      computeWindowPlacements([vizinho]).length, campo);
  }
  // Getter mutante e lido uma vez: a fotografia validada manda na
  // geracao e no dedupe, nao a leitura seguinte.
  let leituras = 0;
  const mutante = { ...box, center: { x: 7, z: 5 }, halfExtents: { x: 7, z: 5 },
    get yaw() { leituras++; return leituras === 1 ? 0 : 0.3; } };
  assert.equal(computeWindowPlacements([mutante]).length, uma);
  assert.equal(leituras, 1);
  // Opcao hostil vale o padrao do campo, sem apagar a sa ao lado.
  assert.equal(computeWindowPlacements([box],
    { get maxTotal() { throw new Error('boom'); }, maxPerBox: 10 }).length, 10);
});
check('duplicata rotacionada 90 graus nao duplica janela', () => {
  const a = { name: 'a', center: { x: 7, z: 5 }, halfExtents: { x: 7, z: 5 }, yaw: 0,
    min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 15, z: 10 }, eaveY: 15, footprintRatio: 1 };
  const b = { ...a, name: 'b', halfExtents: { x: 5, z: 7 }, yaw: Math.PI / 2 };
  assert.equal(computeWindowPlacements([a, b]).length, computeWindowPlacements([a]).length);
});
check('beiral acima do topo nao escapa do dedupe; razao >1 rejeita', () => {
  const box = { name: 'a', min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 15, z: 10 },
    eaveY: 15, footprintRatio: 1 };
  const uma = computeWindowPlacements([box]);
  assert.ok(uma.length > 0);
  assert.equal(computeWindowPlacements([box, { ...box, eaveY: 100 }]).length, uma.length);
  assert.equal(computeWindowPlacements([{ ...box, footprintRatio: 5 }]).length, 0);
});
check('mesma pegada com beiral/altura diferentes nao duplica janela', () => {
  // OSM + detalhe sobrepostos nem sempre têm o mesmo topo: a cópia
  // baixa (beiral 9) e a alta (12) escapavam do dedupe de caixa e
  // emitiam as janelas dos andares comuns duas vezes, no mesmo plano
  // (z-fighting + orçamento queimado). Vale a união das candidatas
  // (a parede cega é hash por nome, então a cópia baixa pode ter
  // janela onde a alta não tem), sem posição repetida e sem depender
  // da ordem das cópias.
  const alta = { name: 'alta', min: { x: -7, y: 0, z: -5 },
    max: { x: 7, y: 12, z: 5 }, center: { x: 0, z: 0 },
    halfExtents: { x: 7, z: 5 }, yaw: 0, eaveY: 12, footprintRatio: 1 };
  const baixa = { ...alta, name: 'baixa', eaveY: 9 };
  const soAlta = computeWindowPlacements([alta]);
  const soBaixa = computeWindowPlacements([baixa]);
  assert.ok(soAlta.length > soBaixa.length);
  const chavesDe = (ps) => ps
    .map((p) => [p.x, p.y, p.z].map((v) => v.toFixed(3)).join('|')).sort();
  const uniaoAB = chavesDe(computeWindowPlacements([alta, baixa]));
  const uniaoBA = chavesDe(computeWindowPlacements([baixa, alta]));
  assert.deepEqual(uniaoAB, uniaoBA);
  assert.equal(new Set(uniaoAB).size, uniaoAB.length);
  assert.ok(uniaoAB.length >= soAlta.length
    && uniaoAB.length < soAlta.length + soBaixa.length);
});
check('filho distante nao estica a caixa do predio solto', () => {
  const cena = (filhoY) => {
    const root = new THREE.Group();
    const predio = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 10),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    predio.name = 'predio';
    predio.position.y = 7.5;
    if (filhoY !== null) {
      const filho = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ name: 'antena' }));
      filho.position.y = filhoY;
      predio.add(filho);
    }
    root.add(predio);
    return root;
  };
  const sozinho = createFacadeWindows(cena(null)).count;
  assert.ok(sozinho > 0);
  // Filho abaixo gerava andar subterrâneo (140 janelas); acima do
  // teto de altura, o prédio perdia todas. Caixa é a do mesh próprio.
  for (const filhoY of [-50, 100]) {
    const root = cena(filhoY);
    const [box] = collectBuildingBoxes(root);
    assert.equal(box.min.y, 0);
    assert.equal(box.max.y, 15);
    assert.equal(createFacadeWindows(root).count, sozinho);
  }
});
check('centro/meia inconsistentes com o bbox nao inventam fachada', () => {
  const box = { name: 'a', min: { x: 0, y: 0, z: 0 }, max: { x: 14, y: 15, z: 10 },
    eaveY: 15, footprintRatio: 1 };
  const uma = computeWindowPlacements([box]);
  assert.ok(uma.length > 0);
  // Centro a 1 km do bbox: 47 janelas no ar antes da correção.
  assert.equal(computeWindowPlacements([{ ...box,
    center: { x: 1000, z: 5 }, halfExtents: { x: 7, z: 5 } }]).length, 0);
  // Meia de 44 m num prédio de 14x10: 140 janelas queimando orçamento.
  assert.equal(computeWindowPlacements([{ ...box,
    center: { x: 7, z: 5 }, halfExtents: { x: 44, z: 44 } }]).length, 0);
  // Meia longa e fina tem a mesma área do bbox (passava no teto de
  // área) mas o lado passa da diagonal: 99 de 140 janelas fora do
  // prédio antes da correção, nos dois eixos.
  assert.equal(computeWindowPlacements([{ ...box,
    center: { x: 7, z: 5 }, halfExtents: { x: 20, z: 1.75 } }]).length, 0);
  assert.equal(computeWindowPlacements([{ ...box,
    center: { x: 7, z: 5 }, halfExtents: { x: 1.75, z: 20 } }]).length, 0);
  // Yaw inconsistente com o bbox passava em área/diagonal: meia 7x5
  // com yaw 0,3 (ou 90° sem trocar as meias) num bbox 14x10 gerava
  // 47 janelas com 18 (21 no 90°) fora do prédio. O retângulo
  // orientado tem de caber no bbox que envolve a pegada.
  assert.equal(computeWindowPlacements([{ ...box,
    center: { x: 7, z: 5 }, halfExtents: { x: 7, z: 5 }, yaw: 0.3 }]).length, 0);
  assert.equal(computeWindowPlacements([{ ...box,
    center: { x: 7, z: 5 }, halfExtents: { x: 7, z: 5 },
    yaw: Math.PI / 2 }]).length, 0);
  assert.equal(boundsCaixasJanela([{ ...box,
    center: { x: 7, z: 5 }, halfExtents: { x: 7, z: 5 }, yaw: 0.3 }]), null);
  // Prédio girado legítimo: bbox é o AABB do retângulo orientado
  // (meia 7x5 a 45° -> AABB de meia ~8,49) e segue gerando.
  assert.ok(computeWindowPlacements([{ name: 'diag', yaw: Math.PI / 4,
    center: { x: 7, z: 5 }, halfExtents: { x: 7, z: 5 },
    min: { x: -1.5, y: 0, z: -3.5 }, max: { x: 15.5, y: 15, z: 13.5 },
    eaveY: 15, footprintRatio: 1 }]).length > 0);
  // Inconsistente não envenena o dedupe da cópia válida do mesmo prédio.
  assert.equal(computeWindowPlacements([{ ...box,
    center: { x: 1000, z: 5 }, halfExtents: { x: 7, z: 5 } }, box]).length,
    uma.length);
  // Orientada legítima (área do retângulo = área do bbox) segue gerando.
  assert.ok(computeWindowPlacements([{ ...box,
    center: { x: 7, z: 5 }, halfExtents: { x: 7, z: 5 }, yaw: 0 }]).length > 0);
});
check('coordenada absurda nao gera janela nem bounds', () => {
  const caixa = (cx, cy, cz) => ({ name: 'predio',
    min: { x: cx - 7, y: cy, z: cz - 5 }, max: { x: cx + 7, y: cy + 15, z: cz + 5 },
    center: { x: cx, z: cz }, halfExtents: { x: 7, z: 5 },
    yaw: 0, eaveY: cy + 15, footprintRatio: 1 });
  assert.ok(computeWindowPlacements([caixa(0, 0, 0)]).length > 0);
  // Centro/Y finitos mas absurdos passavam nas checagens relativas
  // ao bbox: 72 janelas a x=1e9 (Float32 deslocando metros da
  // fachada) e 67 a y=1e9, queimando a fração mínima do orçamento.
  for (const absurda of [caixa(1e9, 0, 0), caixa(0, 1e9, 0), caixa(0, 0, -60000)]) {
    assert.equal(computeWindowPlacements([absurda]).length, 0);
    assert.equal(boundsCaixasJanela([absurda]), null);
  }
  // Teto exato (max.x = 50 km, mesmo das redes/cidade) segue gerando.
  assert.ok(computeWindowPlacements([caixa(49993, 0, 0)]).length > 0);
  // Bbox XZ esticado por vértice-spike não mata a fachada sã: o
  // teto é sobre o centro de onde as janelas nascem, não min/max crus.
  assert.ok(computeWindowPlacements([{ ...caixa(1000, 0, 0),
    min: { x: -60000, y: 0, z: -5 } }]).length > 0);
});
check('material invisivel nao ganha janela flutuando', () => {
  const cena = (materials) => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(14, 12, 10), materials);
    mesh.name = 'predio'; mesh.position.set(0, 6, 0);
    root.add(mesh);
    return root;
  };
  const reboco = (visible) => {
    const m = new THREE.MeshStandardMaterial({ name: 'reboco' });
    m.visible = visible;
    return m;
  };
  // Antes: 36 janelas onde o renderer não desenha o prédio.
  assert.equal(collectBuildingBoxes(cena(reboco(false))).length, 0);
  assert.equal(createFacadeWindows(cena(reboco(false))).count, 0);
  assert.equal(collectBuildingBoxes(cena([reboco(false), reboco(false)])).length, 0);
  // Visível segue coletando. Array parcialmente visível desenhando
  // uma face só da caixa (grupo 1 do BoxGeometry) não ganha janela
  // nas faces não desenhadas; com os grupos cobrindo o volume todo
  // no material visível, coleta igual ao são.
  assert.equal(collectBuildingBoxes(cena(reboco(true))).length, 1);
  assert.equal(collectBuildingBoxes(cena([reboco(false), reboco(true)])).length, 0);
  const volumeTodo = cena([reboco(false), reboco(true)]);
  volumeTodo.children[0].geometry.groups.forEach((g) => { g.materialIndex = 1; });
  assert.equal(collectBuildingBoxes(volumeTodo).length, 1);
  // Invisível efetivo sem visible=false: transparente opacidade 0
  // (alpha 0 do GLB), colorWrite desligado e alphaTest acima da
  // opacidade também flutuavam 36 janelas sem prédio desenhado.
  const variante = (props) => new THREE.MeshStandardMaterial({ name: 'reboco', ...props });
  assert.equal(collectBuildingBoxes(cena(
    variante({ transparent: true, opacity: 0 }))).length, 0);
  assert.equal(createFacadeWindows(cena(
    variante({ transparent: true, opacity: 0 }))).count, 0);
  assert.equal(collectBuildingBoxes(cena(
    variante({ colorWrite: false }))).length, 0);
  // visible/colorWrite falsy sem ser false (0/null/''): o renderer
  // testa material.visible por truthiness e o gl.colorMask
  // converte p/ booleano — não desenha, mas a coleta só barrava
  // `=== false` e flutuava 48 janelas. Truthy segue coletando.
  for (const props of [{ visible: 0 }, { visible: null }, { visible: '' },
    { colorWrite: 0 }, { colorWrite: null }]) {
    assert.equal(collectBuildingBoxes(cena(variante(props))).length, 0,
      JSON.stringify(props));
    assert.equal(createFacadeWindows(cena(variante(props))).count, 0,
      JSON.stringify(props));
  }
  assert.equal(collectBuildingBoxes(cena(
    variante({ visible: 1, colorWrite: 1 }))).length, 1);
  assert.equal(collectBuildingBoxes(cena(
    variante({ alphaTest: 0.5, opacity: 0.3 }))).length, 0);
  // Opacidade 0 sem transparent desenha (blending desligado) e
  // alphaTest abaixo da opacidade segue coletando. Idem com
  // NoBlending explícito mesmo transparent (renderer desliga o
  // gl.BLEND, alpha ignorado): coletava 0 de um prédio desenhado
  // sólido. alphaTest acima da opacidade segue descartando no
  // shader mesmo sem blending.
  assert.equal(collectBuildingBoxes(cena(variante({ opacity: 0 }))).length, 1);
  assert.equal(collectBuildingBoxes(cena(
    variante({ transparent: false, opacity: 0 }))).length, 1);
  // Mas o renderer só força NoBlending com `transparent === false`
  // exato: falsy declarado (0/null/'') mantém o blending Normal
  // ligado e opacidade 0 devolve o fundo intacto — coletava e
  // flutuava 42 janelas sem fachada desenhada. Opacidade positiva
  // com o mesmo falsy desenha e segue coletando.
  for (const transparent of [0, null, '']) {
    assert.equal(collectBuildingBoxes(cena(
      variante({ transparent, opacity: 0 }))).length, 0,
      `transparent ${JSON.stringify(transparent)}`);
    assert.equal(createFacadeWindows(cena(
      variante({ transparent, opacity: 0 }))).count, 0,
      `transparent ${JSON.stringify(transparent)}`);
  }
  assert.equal(collectBuildingBoxes(cena(
    variante({ transparent: 0, opacity: 0.5 }))).length, 1);
  // Blending não-Normal é aplicado mesmo sem transparent (o
  // renderer só força NoBlending p/ Normal opaco): aditivo e
  // subtrativo/multiplicativo premultiplicados com opacidade 0
  // não alteram o fundo, mas coletavam e flutuavam 36 janelas.
  for (const props of [
    { opacity: 0, blending: THREE.AdditiveBlending },
    { opacity: 0, blending: THREE.AdditiveBlending, premultipliedAlpha: true },
    { opacity: 0, blending: THREE.SubtractiveBlending, premultipliedAlpha: true },
    { opacity: 0, blending: THREE.MultiplyBlending, premultipliedAlpha: true },
  ]) {
    assert.equal(collectBuildingBoxes(cena(variante(props))).length, 0,
      JSON.stringify(props));
    assert.equal(createFacadeWindows(cena(variante(props))).count, 0,
      JSON.stringify(props));
  }
  // Aditivo com opacidade positiva desenha e segue coletando.
  assert.equal(collectBuildingBoxes(cena(variante(
    { opacity: 0.5, blending: THREE.AdditiveBlending }))).length, 1);
  assert.equal(collectBuildingBoxes(cena(variante(
    { transparent: true, opacity: 0, blending: THREE.NoBlending }))).length, 1);
  assert.ok(createFacadeWindows(cena(variante(
    { transparent: true, opacity: 0, blending: THREE.NoBlending }))).count > 0);
  assert.equal(collectBuildingBoxes(cena(variante(
    { transparent: true, opacity: 0, blending: THREE.NoBlending,
      alphaTest: 0.5 }))).length, 0);
  assert.equal(collectBuildingBoxes(cena(
    variante({ alphaTest: 0.5, opacity: 0.8 }))).length, 1);
  // CustomBlending identidade: fonte zerada + destino unitário
  // com Add/Max/ReverseSubtract devolve o fundo intacto, mas
  // coletava 36 janelas flutuando. Min/Subtract com os mesmos
  // fatores pintam preto e fonte não-zerada desenha — coletam.
  for (const props of [
    { blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor },
    { blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation,
      blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor },
    { blending: THREE.CustomBlending,
      blendEquation: THREE.ReverseSubtractEquation,
      blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor },
    { blending: THREE.CustomBlending, opacity: 0,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor },
    { blending: THREE.CustomBlending, opacity: 0,
      premultipliedAlpha: true,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor },
    { blending: THREE.CustomBlending,
      blendSrc: THREE.ConstantAlphaFactor,
      blendDst: THREE.OneMinusConstantAlphaFactor },
  ]) {
    assert.equal(collectBuildingBoxes(cena(variante(props))).length, 0,
      JSON.stringify(props));
    assert.equal(createFacadeWindows(cena(variante(props))).count, 0,
      JSON.stringify(props));
  }
  for (const props of [
    { blending: THREE.CustomBlending, blendEquation: THREE.MinEquation,
      blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor },
    { blending: THREE.CustomBlending,
      blendEquation: THREE.SubtractEquation,
      blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor },
    { blending: THREE.CustomBlending, opacity: 0.5,
      blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor },
    { blending: THREE.CustomBlending, opacity: 0,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor },
    { blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor, blendDst: THREE.ZeroFactor },
  ]) {
    assert.equal(collectBuildingBoxes(cena(variante(props))).length, 1,
      JSON.stringify(props));
  }
  // alphaHash descarta no shader pelo limiar clampado em
  // [1e-6, 1]: opacidade abaixo disso não deixa fragmento, mesmo
  // opaco ou NoBlending, mas coletava 36 janelas flutuando. O
  // renderer liga o chunk por truthiness; opacidade positiva
  // desenha a fração do hash e material sem o chunk (Normal)
  // ignora a flag — os dois seguem coletando.
  for (const props of [
    { alphaHash: true, opacity: 0 },
    { alphaHash: 'false', opacity: 0 },
    { alphaHash: true, opacity: 0, blending: THREE.NoBlending },
  ]) {
    assert.equal(collectBuildingBoxes(cena(variante(props))).length, 0,
      JSON.stringify(props));
    assert.equal(createFacadeWindows(cena(variante(props))).count, 0,
      JSON.stringify(props));
  }
  assert.equal(collectBuildingBoxes(cena(
    variante({ alphaHash: true, opacity: 0.5 }))).length, 1);
  assert.equal(collectBuildingBoxes(cena(
    new THREE.MeshNormalMaterial({ name: 'reboco',
      alphaHash: true, opacity: 0 }))).length, 1);
  // alphaToCoverage === true tira o define OPAQUE e liga
  // SAMPLE_ALPHA_TO_COVERAGE: o alfa do fragmento vira máscara
  // MSAA, então opacidade 0/negativa não cobre amostra nenhuma
  // mesmo opaco ou NoBlending, mas coletava 36 janelas. Só
  // === true liga o estado ('false' truthy desenha sólido via
  // NoBlending) e opacidade positiva cobre a fração dela. O
  // Normal usa a opacidade como diffuse.a e entra na régua,
  // diferente do alphaHash.
  for (const props of [
    { alphaToCoverage: true, opacity: 0 },
    { alphaToCoverage: true, opacity: 0, blending: THREE.NoBlending },
    { alphaToCoverage: true, opacity: -1 },
  ]) {
    assert.equal(collectBuildingBoxes(cena(variante(props))).length, 0,
      JSON.stringify(props));
    assert.equal(createFacadeWindows(cena(variante(props))).count, 0,
      JSON.stringify(props));
  }
  assert.equal(collectBuildingBoxes(cena(
    new THREE.MeshNormalMaterial({ name: 'reboco',
      alphaToCoverage: true, opacity: 0 }))).length, 0);
  assert.equal(collectBuildingBoxes(cena(
    variante({ alphaToCoverage: true, opacity: 0.5 }))).length, 1);
  assert.equal(collectBuildingBoxes(cena(
    variante({ alphaToCoverage: 'false', opacity: 0 }))).length, 1);
  // Alfa de vértice zerado (COLOR_0 vec4) com vertexColors zera
  // diffuseColor.a no shader: transparente devolve o fundo e
  // alphaTest descarta tudo, mas a coleta só olhava a opacidade
  // do material e flutuava 36 janelas. Opaco/NoBlending ignora o
  // alfa, alfa positivo/itemSize 3/vertexColors desligado não
  // zeram nada e Normal nem inclui o chunk — coletam.
  const cenaCor = (material, alfa, itemSize = 4) => {
    const root = cena(material);
    const mesh = root.children[0];
    const pos = mesh.geometry.attributes.position;
    const cor = new Float32Array(pos.count * itemSize);
    for (let i = 0; i < pos.count; i++) {
      cor.set(itemSize === 4 ? [1, 1, 1, alfa] : [1, 1, 1], i * itemSize);
    }
    mesh.geometry.setAttribute('color',
      new THREE.BufferAttribute(cor, itemSize));
    return root;
  };
  for (const props of [
    { vertexColors: true, transparent: true },
    { vertexColors: true, alphaTest: 0.5 },
    { vertexColors: true, alphaHash: true },
    // Alfa de vértice 0 com alphaToCoverage: cobertura zero
    // mesmo opaco (opacidade 1), pela máscara MSAA acima.
    { vertexColors: true, alphaToCoverage: true },
  ]) {
    assert.equal(collectBuildingBoxes(cenaCor(variante(props), 0)).length, 0,
      JSON.stringify(props));
    assert.equal(createFacadeWindows(cenaCor(variante(props), 0)).count, 0,
      JSON.stringify(props));
  }
  assert.equal(collectBuildingBoxes(cenaCor(
    variante({ vertexColors: true }), 0)).length, 1);
  assert.equal(collectBuildingBoxes(cenaCor(
    variante({ vertexColors: true, transparent: true,
      blending: THREE.NoBlending }), 0)).length, 1);
  assert.equal(collectBuildingBoxes(cenaCor(
    variante({ vertexColors: true, transparent: true }), 1)).length, 1);
  assert.equal(collectBuildingBoxes(cenaCor(
    variante({ transparent: true }), 0)).length, 1);
  assert.equal(collectBuildingBoxes(cenaCor(
    variante({ vertexColors: true, transparent: true }), 0, 3)).length, 1);
  assert.equal(collectBuildingBoxes(cenaCor(
    new THREE.MeshNormalMaterial({ name: 'reboco',
      vertexColors: true, transparent: true }), 0)).length, 1);
  // Só contam os vértices desenhados (drawRange × grupo):
  // triângulo alfa 1 fora do drawRange salvava a coleta da caixa
  // alfa 0 desenhada (36 janelas flutuando); caixa alfa 1 com
  // triângulo alfa 0 fora segue coletando.
  const cenaCorDrawRange = (alfaCaixa, alfaFora) => {
    const caixa = new THREE.BoxGeometry(14, 12, 10);
    caixa.deleteAttribute('normal'); caixa.deleteAttribute('uv');
    const corCaixa = new Float32Array(caixa.attributes.position.count * 4);
    for (let i = 0; i < caixa.attributes.position.count; i++) {
      corCaixa.set([1, 1, 1, alfaCaixa], i * 4);
    }
    caixa.setAttribute('color', new THREE.BufferAttribute(corCaixa, 4));
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.BufferAttribute(
      new Float32Array([100, 0, 0, 101, 0, 0, 100, 1, 0]), 3));
    tri.setAttribute('color', new THREE.BufferAttribute(
      new Float32Array([1, 1, 1, alfaFora, 1, 1, 1, alfaFora,
        1, 1, 1, alfaFora]), 4));
    tri.setIndex([0, 1, 2]);
    const geo = mergeGeometries([caixa, tri]);
    geo.setDrawRange(0, 36);
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(geo, variante(
      { vertexColors: true, transparent: true }));
    mesh.name = 'predio'; mesh.position.set(0, 6, 0);
    root.add(mesh);
    return root;
  };
  assert.equal(collectBuildingBoxes(cenaCorDrawRange(0, 1)).length, 0);
  assert.equal(createFacadeWindows(cenaCorDrawRange(0, 1)).count, 0);
  assert.equal(collectBuildingBoxes(cenaCorDrawRange(1, 0)).length, 1);
  // Side só-BackSide desenha o interior da casca, nunca a fachada
  // externa, e depthFunc NeverDepth não deixa fragmento passar:
  // os dois flutuavam 36 janelas sem prédio desenhado por fora.
  // DoubleSide segue coletando.
  assert.equal(collectBuildingBoxes(cena(
    variante({ side: THREE.BackSide }))).length, 0);
  assert.equal(createFacadeWindows(cena(
    variante({ side: THREE.BackSide }))).count, 0);
  assert.equal(collectBuildingBoxes(cena(
    variante({ depthFunc: THREE.NeverDepth }))).length, 0);
  // NeverDepth só barra com o teste ligado: depthTest desligado
  // (false/0) desliga o DEPTH_TEST no renderer, o prédio desenha e
  // perdia as janelas. Stencil idem ao contrário: stencilWrite liga
  // o teste e função que nunca passa (Never, ou máscara 0 com
  // Less/Greater/NotEqual) descartava todo fragmento coletando 36
  // janelas flutuando; sem stencilWrite o teste nem liga, e
  // Equal com máscara 0 passa sempre.
  for (const depthTest of [false, 0]) {
    assert.equal(collectBuildingBoxes(cena(
      variante({ depthFunc: THREE.NeverDepth, depthTest }))).length, 1,
      `depthTest ${depthTest}`);
    assert.ok(createFacadeWindows(cena(
      variante({ depthFunc: THREE.NeverDepth, depthTest }))).count > 0);
  }
  for (const stencilFunc of [THREE.NeverStencilFunc,
    THREE.LessStencilFunc, THREE.GreaterStencilFunc,
    THREE.NotEqualStencilFunc]) {
    const props = { stencilWrite: true, stencilFunc,
      ...(stencilFunc === THREE.NeverStencilFunc
        ? {} : { stencilFuncMask: 0 }) };
    assert.equal(collectBuildingBoxes(cena(variante(props))).length, 0,
      `stencilFunc ${stencilFunc}`);
    assert.equal(createFacadeWindows(cena(variante(props))).count, 0);
  }
  assert.equal(collectBuildingBoxes(cena(variante(
    { stencilFunc: THREE.NeverStencilFunc }))).length, 1);
  assert.equal(collectBuildingBoxes(cena(variante(
    { stencilWrite: true, stencilFunc: THREE.EqualStencilFunc,
      stencilFuncMask: 0 }))).length, 1);
  // Máscara efetiva: o gl.stencilFunc converte p/ GLuint
  // (ToUint32), então 0,5/'0'/NaN/null/2^32 mascaram p/ 0 igual
  // ao 0 exato e Less nunca passa — só conferir `=== 0` flutuava
  // 36 janelas. Bit efetivo (1,5/'1'/-1) e Equal com máscara
  // efetiva 0 seguem coletando.
  for (const stencilFuncMask of [0.5, '0', NaN, null, 2 ** 32]) {
    const props = { stencilWrite: true,
      stencilFunc: THREE.LessStencilFunc, stencilFuncMask };
    assert.equal(collectBuildingBoxes(cena(variante(props))).length, 0,
      `stencilFuncMask ${String(stencilFuncMask)}`);
    assert.equal(createFacadeWindows(cena(variante(props))).count, 0,
      `stencilFuncMask ${String(stencilFuncMask)}`);
  }
  for (const stencilFuncMask of [1, 1.5, '1', -1]) {
    assert.equal(collectBuildingBoxes(cena(variante(
      { stencilWrite: true, stencilFunc: THREE.LessStencilFunc,
        stencilFuncMask }))).length, 1,
      `stencilFuncMask ${String(stencilFuncMask)}`);
  }
  assert.equal(collectBuildingBoxes(cena(variante(
    { stencilWrite: true, stencilFunc: THREE.EqualStencilFunc,
      stencilFuncMask: 0.5 }))).length, 1);
  // Ref extremo idem: Greater com ref mascarado 0 (default do
  // Three) e Less com ref mascarado no teto da máscara nunca
  // passam p/ buffer nenhum; máscara só fora dos 8 bits do
  // stencil (0x100) também não. Ref fora do extremo segue
  // coletando (existe buffer que satisfaz).
  for (const props of [
    { stencilWrite: true, stencilFunc: THREE.GreaterStencilFunc },
    { stencilWrite: true, stencilFunc: THREE.GreaterStencilFunc,
      stencilRef: 0xf0, stencilFuncMask: 0x0f },
    { stencilWrite: true, stencilFunc: THREE.LessStencilFunc,
      stencilRef: 0xff, stencilFuncMask: 0xff },
    { stencilWrite: true, stencilFunc: THREE.LessStencilFunc,
      stencilRef: 0x0f, stencilFuncMask: 0x0f },
    { stencilWrite: true, stencilFunc: THREE.NotEqualStencilFunc,
      stencilRef: 0xff, stencilFuncMask: 0x100 },
  ]) {
    assert.equal(collectBuildingBoxes(cena(variante(props))).length, 0,
      JSON.stringify(props));
    assert.equal(createFacadeWindows(cena(variante(props))).count, 0,
      JSON.stringify(props));
  }
  for (const props of [
    { stencilWrite: true, stencilFunc: THREE.GreaterStencilFunc,
      stencilRef: 1, stencilFuncMask: 0xff },
    { stencilWrite: true, stencilFunc: THREE.LessStencilFunc,
      stencilRef: 0xfe, stencilFuncMask: 0xff },
    { stencilWrite: true, stencilFunc: THREE.LessStencilFunc,
      stencilRef: -1, stencilFuncMask: 0xff },
    { stencilWrite: true, stencilFunc: THREE.NotEqualStencilFunc,
      stencilRef: 0, stencilFuncMask: 0xff },
  ]) {
    assert.equal(collectBuildingBoxes(cena(variante(props))).length, 1,
      JSON.stringify(props));
  }
  assert.equal(collectBuildingBoxes(cena(
    variante({ side: THREE.DoubleSide }))).length, 1);
  // Wireframe desenha só arestas, sem superfície de fachada:
  // janela sólida flutuava sobre as linhas (36 na sonda). O
  // renderer só liga com `wireframe === true`; 'false'/1
  // desenham sólido e seguem coletando.
  assert.equal(collectBuildingBoxes(cena(
    variante({ wireframe: true }))).length, 0);
  assert.equal(createFacadeWindows(cena(
    variante({ wireframe: true }))).count, 0);
  for (const wireframe of ['false', 1]) {
    assert.equal(collectBuildingBoxes(cena(
      variante({ wireframe }))).length, 1, JSON.stringify(wireframe));
  }
});
check('posicao itemSize 1/2 nao inventa pegada nem janela', () => {
  const cena = (itemSize) => {
    const root = new THREE.Group();
    const geo = new THREE.BoxGeometry(14, 12, 10);
    geo.translate(0, 6, 0);
    const pos = geo.attributes.position;
    const dados = [];
    for (let i = 0; i < pos.count; i++) {
      const v = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      dados.push(...v.slice(0, itemSize));
      if (itemSize === 4) dados.push(999);
    }
    geo.setAttribute('position',
      new THREE.BufferAttribute(new Float32Array(dados), itemSize));
    const mesh = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio';
    root.add(mesh);
    return root;
  };
  // Renderer desenha plano (z=0) com itemSize 2; a coleta lia o x
  // do vértice seguinte como z e inventava pegada z ±7.
  for (const itemSize of [1, 2]) {
    assert.equal(collectBuildingBoxes(cena(itemSize)).length, 0,
      `itemSize ${itemSize}`);
    assert.equal(createFacadeWindows(cena(itemSize)).count, 0,
      `itemSize ${itemSize}`);
  }
  // itemSize 3 (são) e 4 (xyz+w, w ignorado) seguem coletando.
  for (const itemSize of [3, 4]) {
    assert.equal(collectBuildingBoxes(cena(itemSize)).length, 1,
      `itemSize ${itemSize}`);
    assert.ok(createFacadeWindows(cena(itemSize)).count > 0,
      `itemSize ${itemSize}`);
  }
});
check('bbox presetado mentiroso nao desloca janela do predio solto', () => {
  const cena = (bbox) => {
    const root = new THREE.Group();
    const geo = new THREE.BoxGeometry(14, 15, 10);
    if (bbox) geo.boundingBox = bbox;
    const mesh = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio'; mesh.position.y = 7.5;
    root.add(mesh);
    return root;
  };
  const sao = createFacadeWindows(cena(null)).count;
  assert.ok(sao > 0);
  // Vértices em 0..15; bbox declarado deslocado p/ -92,5..-82,5
  // gerava 23 janelas subterrâneas e padding p/ baixo gerava 140.
  for (const bbox of [
    new THREE.Box3(new THREE.Vector3(-7, -100, -5), new THREE.Vector3(7, -90, 5)),
    new THREE.Box3(new THREE.Vector3(-7, -57.5, -5), new THREE.Vector3(7, 7.5, 5)),
  ]) {
    const root = cena(bbox);
    const [box] = collectBuildingBoxes(root);
    assert.equal(box.min.y, 0);
    assert.equal(box.max.y, 15);
    assert.equal(createFacadeWindows(root).count, sao);
  }
});
check('mesh que o renderer nao desenha nao ganha janela flutuando', () => {
  const cena = (montar) => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 10),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio'; mesh.position.y = 7.5;
    montar(mesh);
    root.add(mesh);
    return root;
  };
  const sao = createFacadeWindows(cena(() => {})).count;
  assert.ok(sao > 0);
  // Array de materiais sem grupo desenhável: o renderer itera os
  // grupos da geometria — array vazio, geometria sem grupos ou
  // grupo só com material invisível (visível não usado no array)
  // não desenha nada, mas gerava 44 janelas flutuando.
  assert.equal(collectBuildingBoxes(cena((m) => { m.material = []; })).length, 0);
  assert.equal(collectBuildingBoxes(cena((m) => {
    m.material = [m.material]; m.geometry.groups = [];
  })).length, 0);
  assert.equal(collectBuildingBoxes(cena((m) => {
    const invisivel = m.material.clone(); invisivel.visible = false;
    m.material = [m.material, invisivel];
    m.geometry.groups = [{ start: 0, count: 36, materialIndex: 1 }];
  })).length, 0);
  // drawRange/índice vazios idem: nada desenhado, nada coletado.
  assert.equal(collectBuildingBoxes(cena((m) => {
    m.geometry.setDrawRange(0, 0);
  })).length, 0);
  assert.equal(createFacadeWindows(cena((m) => {
    m.geometry.setIndex([]);
  })).count, 0);
  // drawRange NaN/-Infinity também não desenha nada no renderer
  // (drawCount NaN vira 0 no GL), mas a coleta tratava como desenho
  // inteiro e gerava as janelas do são flutuando sem fachada.
  // start +Infinity idem: janela clampada no total é vazia, mas
  // tratar como 0 coletava o prédio inteiro (48 janelas na sonda).
  for (const [start, count] of [[0, NaN], [NaN, 36],
      [-Infinity, 36], [0, -Infinity],
      [Infinity, 36], [Infinity, Infinity]]) {
    assert.equal(collectBuildingBoxes(cena((m) => {
      m.geometry.setDrawRange(start, count);
    })).length, 0, `drawRange ${start}/${count}`);
    assert.equal(createFacadeWindows(cena((m) => {
      m.geometry.setDrawRange(start, count);
    })).count, 0, `drawRange ${start}/${count}`);
  }
  // count +Infinity com start são é o padrão do Three: desenha tudo.
  assert.equal(createFacadeWindows(cena((m) => {
    m.geometry.setDrawRange(0, Infinity);
  })).count, sao);
  // Grupo com count +Infinity é o padrão do addGroup do Three
  // (até o fim da geometria) e desenha o prédio inteiro — a coleta
  // exigia count finito e apagava todas as janelas dele.
  assert.equal(createFacadeWindows(cena((m) => {
    m.material = [m.material];
    m.geometry.clearGroups();
    m.geometry.addGroup(0, Infinity, 0);
  })).count, sao);
  // Count declarado acima da capacidade do array: o renderer
  // clampia o fim só em index.count/position.count, mas o buffer
  // vem do array — intervalo submetido fora dele rejeita o draw
  // inteiro no WebGL, e a coleta gerava as janelas do são
  // flutuando. drawRange/grupo que limita o intervalo p/ dentro
  // do buffer desenha e segue coletando igual ao são.
  assert.equal(collectBuildingBoxes(cena((m) => {
    m.geometry.index.count = 360;
  })).length, 0);
  assert.equal(createFacadeWindows(cena((m) => {
    m.geometry.index.count = 360;
  })).count, 0);
  assert.equal(createFacadeWindows(cena((m) => {
    m.geometry.index.count = 360;
    m.geometry.setDrawRange(0, 36);
  })).count, sao);
  assert.equal(createFacadeWindows(cena((m) => {
    m.geometry = m.geometry.toNonIndexed();
    m.geometry.attributes.position.count = 360;
  })).count, 0);
  assert.equal(createFacadeWindows(cena((m) => {
    m.geometry = m.geometry.toNonIndexed();
    m.geometry.attributes.position.count = 360;
    m.geometry.setDrawRange(0, 36);
  })).count, sao);
  assert.equal(createFacadeWindows(cena((m) => {
    m.geometry.index.count = 360;
    m.material = [m.material];
    m.geometry.groups = [{ start: 0, count: 360, materialIndex: 0 }];
  })).count, 0);
  assert.equal(createFacadeWindows(cena((m) => {
    m.geometry.index.count = 360;
    m.material = [m.material];
    m.geometry.groups = [{ start: 0, count: 36, materialIndex: 0 }];
  })).count, sao);
  // Atributo que o programa usa truncado aquém do maior vértice
  // submetido rejeita o draw inteiro igual à sequência: índice
  // referenciando vértice além da posição, normal de 1 vértice
  // com count são, uv truncado com map, color truncado com
  // vertexColors e tangent truncado com normalMap geravam as
  // janelas do são flutuando. Atributo fora do programa (normal
  // no Basic/flatShading, uv sem map, color sem vertexColors,
  // tangent sem normalMap), ausente (valor genérico) e count
  // inflado com array são desenham e seguem coletando igual.
  const truncar = (m, nome, itemSize) => m.geometry.setAttribute(nome,
    new THREE.BufferAttribute(new Float32Array(itemSize), itemSize));
  for (const montar of [
    (m) => truncar(m, 'normal', 3),
    (m) => { m.material.map = new THREE.Texture(); truncar(m, 'uv', 2); },
    (m) => {
      const textura = new THREE.Texture(); textura.channel = 1;
      m.material.map = textura; truncar(m, 'uv1', 2);
    },
    (m) => { m.material.vertexColors = true; truncar(m, 'color', 3); },
    (m) => {
      m.material.normalMap = new THREE.Texture(); truncar(m, 'tangent', 4);
    },
    (m) => {
      const indices = [...m.geometry.index.array]; indices[0] = 999;
      m.geometry.setIndex(indices);
    },
    (m) => {
      m.material = [m.material];
      m.geometry.groups = [{ start: 0, count: 36, materialIndex: 0 }];
      truncar(m, 'normal', 3);
    },
  ]) {
    assert.equal(collectBuildingBoxes(cena(montar)).length, 0);
    assert.equal(createFacadeWindows(cena(montar)).count, 0);
  }
  for (const montar of [
    (m) => { m.geometry.attributes.normal.count = 360; },
    (m) => m.geometry.deleteAttribute('normal'),
    (m) => { m.material.flatShading = true; truncar(m, 'normal', 3); },
    (m) => {
      m.material = new THREE.MeshBasicMaterial({ name: 'reboco' });
      truncar(m, 'normal', 3);
    },
    (m) => truncar(m, 'uv', 2),
    (m) => {
      m.material.map = new THREE.Texture();
      m.geometry.deleteAttribute('uv');
    },
    (m) => truncar(m, 'color', 3),
    (m) => truncar(m, 'tangent', 4),
    (m) => {
      const indices = [...m.geometry.index.array]; indices[35] = 999;
      m.geometry.setIndex(indices);
      m.geometry.setDrawRange(0, 33);
    },
  ]) {
    assert.equal(collectBuildingBoxes(cena(montar)).length, 1);
    assert.equal(createFacadeWindows(cena(montar)).count, sao);
  }
  // Layers com máscara 0 (disableAll): nenhuma câmera desenha o
  // prédio, mas a coleta gerava 66 janelas flutuando. Só na layer 2
  // (exclusão do reflexo; a câmera principal habilita) segue
  // coletando — quem coleta não conhece as layers da câmera.
  assert.equal(collectBuildingBoxes(cena((m) => {
    m.layers.disableAll();
  })).length, 0);
  assert.equal(createFacadeWindows(cena((m) => {
    m.layers.disableAll();
  })).count, 0);
  // O teste de layers do Three é bitwise (int32): máscara declarada
  // sem bit efetivo (0,5/'0'/NaN/null/2^32) não desenha p/ câmera
  // nenhuma, mas a coleta só conferia `=== 0` e flutuava as janelas
  // do são. Com bit efetivo (1,5/'1'/2^32+1) desenha e coleta igual.
  for (const mask of [0.5, '0', NaN, null, 2 ** 32]) {
    assert.equal(collectBuildingBoxes(cena((m) => {
      m.layers.mask = mask;
    })).length, 0, `mask ${String(mask)}`);
    assert.equal(createFacadeWindows(cena((m) => {
      m.layers.mask = mask;
    })).count, 0, `mask ${String(mask)}`);
  }
  for (const mask of [1.5, '1', 2 ** 32 + 1]) {
    assert.equal(collectBuildingBoxes(cena((m) => {
      m.layers.mask = mask;
    })).length, 1, `mask ${String(mask)}`);
    assert.equal(createFacadeWindows(cena((m) => {
      m.layers.mask = mask;
    })).count, sao, `mask ${String(mask)}`);
  }
  assert.equal(collectBuildingBoxes(cena((m) => {
    m.layers.set(2);
  })).length, 1);
  // Layers do ancestral intermediário NÃO escondem o prédio: o
  // projectObject do Three testa layers por nó e sempre desce nos
  // filhos, então grupo máscara 0 ou só layer 2 com mesh na layer 0
  // desenha o prédio — e a coleta tem de gerar as mesmas janelas do
  // são (barrar aqui apagava as 48). visible=false do ancestral,
  // esse sim, esconde a subárvore.
  const cenaGrupo = (montar) => {
    const root = new THREE.Group();
    const grupo = new THREE.Group(); montar(grupo); root.add(grupo);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 10),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio'; mesh.position.y = 7.5;
    grupo.add(mesh);
    return root;
  };
  assert.equal(collectBuildingBoxes(cenaGrupo((g) => g.layers.disableAll())).length, 1);
  assert.equal(createFacadeWindows(cenaGrupo((g) => g.layers.disableAll())).count, sao);
  assert.equal(collectBuildingBoxes(cenaGrupo((g) => g.layers.set(2))).length, 1);
  assert.equal(createFacadeWindows(cenaGrupo((g) => g.layers.set(2))).count, sao);
  assert.equal(collectBuildingBoxes(cenaGrupo((g) => g.layers.enable(2))).length, 1);
  assert.equal(collectBuildingBoxes(cenaGrupo((g) => { g.visible = false; })).length, 0);
  // Array com grupo visível e drawRange parcial que desenha seguem
  // coletando a mesma caixa do são.
  assert.equal(collectBuildingBoxes(cena((m) => {
    const invisivel = m.material.clone(); invisivel.visible = false;
    m.material = [invisivel, m.material];
    m.geometry.groups = [{ start: 0, count: 36, materialIndex: 1 }];
  })).length, 1);
  assert.equal(createFacadeWindows(cena((m) => {
    m.geometry.setDrawRange(0, 18);
  })).count, sao);
});
check('bounds do rateio seguem o retangulo, nao o bbox com spike', () => {
  // Prédio denso longe (x=1000) com 1 vértice-spike num índice que a
  // amostragem com stride não visita: centro/meia/beiral sãos e
  // caixa elegível, mas min.x esticado até -2000. Bounds pelo
  // min/max cru tocavam o jogador na origem (distância 0, teto
  // cheio 900); pelo retângulo orientado ficam no prédio.
  const geo = new THREE.BoxGeometry(14, 12, 10, 40, 40, 40);
  geo.attributes.position.setX(1, -3000);
  const predio = new THREE.Mesh(geo,
    new THREE.MeshStandardMaterial({ name: 'reboco' }));
  predio.name = 'predio'; predio.position.set(1000, 66, 0);
  const root = new THREE.Group(); root.add(predio);
  const boxes = collectBuildingBoxes(root);
  assert.equal(boxes.length, 1);
  assert.ok(boxes[0].min.x < 0, 'sonda sem spike no bbox');
  assert.deepEqual(boundsCaixasJanela(boxes),
    { minX: 993, maxX: 1007, minZ: -5, maxZ: 5 });
  // Caixa legada sem centro/meia/yaw: bounds = o próprio bbox.
  assert.deepEqual(boundsCaixasJanela([
    { name: 'x', min: { x: 0, y: 60, z: 0 }, max: { x: 14, y: 72, z: 10 } }]),
    { minX: 0, maxX: 14, minZ: 0, maxZ: 10 });
  // Sem caixa elegível, null (fração mínima, nunca proximidade).
  assert.equal(boundsCaixasJanela([
    { name: 'x', min: { x: -2000, y: 60, z: -5 },
      max: { x: 2000, y: 72, z: 5 } }]), null);
});
check('vértice solto não referenciado não derruba janela do prédio', () => {
  // Loose vertex do dado (fora de qualquer face, índice não o
  // referencia): não desenha, mas entrava na amostragem/bbox,
  // esticava a pegada até (500,500), derrubava a razão de pegada e
  // o prédio perdia todas as janelas (36 -> 0).
  const montar = (comSolto) => {
    const geo = new THREE.BoxGeometry(14, 12, 10);
    if (comSolto) {
      const pos = geo.attributes.position;
      const arr = new Float32Array(pos.count * 3 + 3);
      arr.set(pos.array); arr.set([500, 0, 500], pos.count * 3);
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    }
    const predio = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    predio.name = 'predio'; predio.position.set(0, 6, 0);
    const root = new THREE.Group(); root.add(predio);
    return root;
  };
  const sao = createFacadeWindows(montar(false)).count;
  assert.ok(sao > 0);
  assert.equal(createFacadeWindows(montar(true)).count, sao);
  const boxes = collectBuildingBoxes(montar(true));
  assert.equal(boxes.length, 1);
  assert.deepEqual(
    { min: boxes[0].min, max: boxes[0].max, center: boxes[0].center },
    { min: { x: -7, y: 0, z: -5 }, max: { x: 7, y: 12, z: 5 },
      center: { x: 0, z: 0 } });
});
check('vértice só em triângulo degenerado/incompleto não derruba janela', () => {
  // Mesmo defeito do vértice solto, referenciado: spike em (500,500)
  // só num triângulo de área zero (índice repetido, vértices
  // coincidentes ou colineares exatos) ou no resto incompleto do
  // índice não desenha fragmento nenhum, mas esticava a pegada,
  // derrubava a razão e o prédio perdia todas as janelas
  // (48 -> 0 na sonda; colinear idem, 36 -> 0).
  const montar = (extra) => {
    const geo = new THREE.BoxGeometry(14, 12, 10);
    const pos = geo.attributes.position;
    const spike = pos.count;
    const arr = new Float32Array(pos.count * 3 + 15);
    arr.set(pos.array);
    arr.set([500, 0, 500], spike * 3);
    // Dois vértices coincidentes com o canto 0, p/ o degenerado por
    // posição (índices distintos, área zero).
    arr.set([pos.getX(0), pos.getY(0), pos.getZ(0)], (spike + 1) * 3);
    arr.set([pos.getX(0), pos.getY(0), pos.getZ(0)], (spike + 2) * 3);
    // Ponto médio canto 0 -> spike: triângulo colinear exato com o
    // spike; o vizinho deslocado 1 cm tem área não-zero (lasca que
    // o renderer desenha) e segue contando, sem tolerância.
    const meio = [(pos.getX(0) + 500) / 2, pos.getY(0) / 2,
      (pos.getZ(0) + 500) / 2];
    arr.set(meio, (spike + 3) * 3);
    arr.set([meio[0], meio[1] + 0.01, meio[2]], (spike + 4) * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    // Normal/uv acompanham a posição estendida: truncados, o draw
    // inteiro seria rejeitado e não sobraria fachada p/ coletar.
    for (const nome of ['normal', 'uv']) {
      const atributo = geo.attributes[nome];
      const dados = new Float32Array(
        (pos.count + 5) * atributo.itemSize);
      dados.set(atributo.array);
      geo.setAttribute(nome,
        new THREE.BufferAttribute(dados, atributo.itemSize));
    }
    geo.setIndex([...geo.index.array, ...extra(spike)]);
    const predio = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    predio.name = 'predio'; predio.position.set(0, 6, 0);
    const root = new THREE.Group(); root.add(predio);
    return root;
  };
  const sao = createFacadeWindows(montar(() => [])).count;
  assert.ok(sao > 0);
  for (const extra of [
    (spike) => [0, 0, spike],
    (spike) => [0, spike, spike],
    (spike) => [spike],
    (spike) => [spike, spike + 1],
    (spike) => [spike, spike + 1, spike + 2],
    (spike) => [0, spike + 3, spike],
  ]) {
    assert.equal(createFacadeWindows(montar(extra)).count, sao);
    const boxes = collectBuildingBoxes(montar(extra));
    assert.equal(boxes.length, 1);
    assert.deepEqual(
      { min: boxes[0].min, max: boxes[0].max, center: boxes[0].center },
      { min: { x: -7, y: 0, z: -5 }, max: { x: 7, y: 12, z: 5 },
        center: { x: 0, z: 0 } });
  }
  // Lasca fina de área não-zero até o spike desenha e segue
  // esticando a pegada (sem tolerância que apague fachada fina).
  assert.equal(
    createFacadeWindows(montar((spike) => [0, spike + 4, spike])).count, 0);
  // Prédio só de triângulos colineares (linhas verticais nos 4
  // cantos) não desenha fragmento nenhum: sem caixa, sem as 36
  // janelas flutuando da sonda.
  const pts = [], idx = [];
  for (const [x, z] of [[-7, -5], [7, -5], [7, 5], [-7, 5]]) {
    const b = pts.length / 3;
    pts.push(x, 0, z, x, 6, z, x, 12, z);
    idx.push(b, b + 1, b + 2);
  }
  const geoLinhas = new THREE.BufferGeometry();
  geoLinhas.setAttribute('position',
    new THREE.BufferAttribute(new Float32Array(pts), 3));
  geoLinhas.setIndex(idx);
  const linhas = new THREE.Mesh(geoLinhas,
    new THREE.MeshStandardMaterial({ name: 'reboco' }));
  linhas.name = 'predio';
  const rootLinhas = new THREE.Group(); rootLinhas.add(linhas);
  assert.equal(collectBuildingBoxes(rootLinhas).length, 0);
  assert.equal(createFacadeWindows(rootLinhas).count, 0);
});
check('material em array sem grupo desenhado não decide fachada', () => {
  // Quem decide fachada/SKIP é o material que o renderer desenha
  // (grupo dentro do drawRange), não o array inteiro: reboco sem
  // grupo fazia volume genérico em concreto ganhar janela, e telha
  // sem grupo vetava pelo SKIP o reboco desenhado.
  const montar = (materiais, grupos) => {
    const geo = new THREE.BoxGeometry(14, 12, 10);
    geo.clearGroups();
    for (const [start, count, materialIndex] of grupos) {
      geo.addGroup(start, count, materialIndex);
    }
    const volume = new THREE.Mesh(geo, materiais);
    volume.name = 'volume generico'; volume.position.set(0, 6, 0);
    const root = new THREE.Group(); root.add(volume);
    return root;
  };
  const reboco = new THREE.MeshStandardMaterial({ name: 'reboco' });
  const concreto = new THREE.MeshStandardMaterial({ name: 'concreto' });
  const telha = new THREE.MeshStandardMaterial({ name: 'telha' });
  assert.equal(collectBuildingBoxes(montar([concreto, reboco], [[0, 36, 0]])).length, 0);
  assert.equal(collectBuildingBoxes(montar([reboco, concreto], [[0, 0, 0], [0, 36, 1]])).length, 0);
  assert.equal(collectBuildingBoxes(montar([reboco, telha], [[0, 36, 0]])).length, 1);
  assert.equal(collectBuildingBoxes(montar([reboco], [[0, 36, 0]])).length, 1);
});
check('volume nao desenhado nao estica caixa nem derruba janela', () => {
  // Prédio desenhado + volume longe em grupo count 0 ou de material
  // invisível: o renderer não desenha o volume, mas a amostra/caixa
  // da geometria inteira esticava até ele e o prédio perdia todas
  // as janelas (36 -> 0). Amostra/caixa só dos intervalos desenhados
  // (drawRange × grupos de material visível).
  const cena = (fantasma) => {
    const predio = new THREE.BoxGeometry(14, 12, 10);
    predio.translate(0, 6, 0);
    const longe = new THREE.BoxGeometry(14, 12, 10);
    longe.translate(100, 6, 100);
    const geo = fantasma ? mergeGeometries([predio, longe], true) : predio;
    const reboco = new THREE.MeshStandardMaterial({ name: 'reboco' });
    const concreto = new THREE.MeshStandardMaterial({
      name: 'concreto', visible: fantasma !== 'invisivel' });
    const mesh = new THREE.Mesh(geo, fantasma ? [reboco, concreto] : reboco);
    if (fantasma === 'count0') geo.groups[1].count = 0;
    mesh.name = 'predio';
    const root = new THREE.Group(); root.add(mesh);
    return root;
  };
  const sao = createFacadeWindows(cena(null)).count;
  assert.ok(sao > 0);
  for (const fantasma of ['count0', 'invisivel']) {
    assert.equal(createFacadeWindows(cena(fantasma)).count, sao, fantasma);
    const boxes = collectBuildingBoxes(cena(fantasma));
    assert.equal(boxes.length, 1, fantasma);
    assert.deepEqual(
      { min: boxes[0].min, max: boxes[0].max, center: boxes[0].center },
      { min: { x: -7, y: 0, z: -5 }, max: { x: 7, y: 12, z: 5 },
        center: { x: 0, z: 0 } }, fantasma);
  }
});
check('geometria instanciada sem instância desenhada não ganha janela', () => {
  // Primcount efetivo 0: instanceCount < 1 (0/negativo/NaN/
  // fracionário), Infinity (o padrão) sem atributo instanciado
  // que o limite — primcount Infinity vira 0 no GL — e atributo
  // instanciado vazio não desenham, mas a coleta gerava 48
  // janelas flutuando. Contagem finita >= 1 e Infinity limitado
  // por atributo instanciado desenham e seguem coletando.
  const cena = (instanceCount, attrCount) => {
    const base = new THREE.BoxGeometry(14, 15, 10);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    for (const nome of ['position', 'normal', 'uv']) {
      geo.setAttribute(nome, base.attributes[nome]);
    }
    if (attrCount !== undefined) {
      geo.setAttribute('offset', new THREE.InstancedBufferAttribute(
        new Float32Array(attrCount * 3), 3));
    }
    geo.instanceCount = instanceCount;
    const mesh = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio'; mesh.position.y = 7.5;
    const root = new THREE.Group(); root.add(mesh);
    return root;
  };
  for (const invalida of [0, -1, NaN, 0.5, Infinity]) {
    assert.equal(createFacadeWindows(cena(invalida)).count, 0, String(invalida));
    assert.equal(collectBuildingBoxes(cena(invalida)).length, 0, String(invalida));
  }
  assert.equal(createFacadeWindows(cena(5, 0)).count, 0);
  assert.equal(collectBuildingBoxes(cena(Infinity, 0)).length, 0);
  assert.ok(createFacadeWindows(cena(1)).count > 0);
  assert.ok(createFacadeWindows(cena(5)).count > 0);
  assert.ok(createFacadeWindows(cena(Infinity, 3)).count > 0);
});
check('InstancedMesh fundido sem instância desenhada não ganha janela', () => {
  // count < 1 no InstancedMesh do merge não desenha instância
  // nenhuma, mas a coleta pelas sourceBoxes gerava 36 janelas
  // flutuando; count parcial só desenha as primeiras instâncias,
  // então fonte além do count também não coleta. Idem fora da
  // faixa do GLsizei: o renderer passa count cru ao primcount
  // (int32), então Infinity/'Infinity'/2^31/2^32 desenham zero
  // e 2^32+1 desenha só a primeira — a coleta gerava as duas
  // fontes (72 janelas) em todos esses casos.
  const caixa = (x) => ({ name: 'predio',
    min: { x: x - 7, y: 0, z: -5 }, max: { x: x + 7, y: 12, z: 5 },
    center: { x, z: 0 }, halfExtents: { x: 7, z: 5 },
    yaw: 0, eaveY: 12, footprintRatio: 1 });
  const cena = (count, capacidade = 2, fontes = 2) => {
    const geo = new THREE.BoxGeometry(14, 12, 10);
    geo.translate(0, 6, 0);
    const mesh = new THREE.InstancedMesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }), capacidade);
    mesh.name = 'instanced runtime';
    for (let i = 1; i < capacidade; i++) {
      mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 100, 0, 0));
    }
    // Esfera já calculada, como o merge de cidade deixa o fundido:
    // corrigir a esfera não pode iterar o count cru (2^32+1
    // travava a coleta em loop de bilhões).
    mesh.computeBoundingSphere();
    mesh.count = count;
    mesh.userData.sourceBoxes = encodeSourceBoxes(
      Array.from({ length: fontes }, (_, i) => caixa(i * 100)));
    mesh.userData.sourceNames = Array.from({ length: fontes }, () => 'predio');
    const root = new THREE.Group(); root.add(mesh);
    return root;
  };
  for (const invalida of [0, -1, NaN, 0.5, Infinity, 'Infinity',
    2 ** 31, 2 ** 32]) {
    assert.equal(collectBuildingBoxes(cena(invalida)).length, 0, String(invalida));
    assert.equal(createFacadeWindows(cena(invalida)).count, 0, String(invalida));
  }
  assert.equal(collectBuildingBoxes(cena(1)).length, 1);
  assert.equal(collectBuildingBoxes(cena(1))[0].center.x, 0);
  // Primcount efetivo 1 por conversão/truncamento: só a primeira
  // fonte coleta, como no desenho.
  for (const uma of [1.5, true, 2 ** 32 + 1]) {
    assert.equal(collectBuildingBoxes(cena(uma)).length, 1, String(uma));
    assert.equal(collectBuildingBoxes(cena(uma))[0].center.x, 0, String(uma));
  }
  // Esfera recalculada só da instância desenhada (a primeira):
  // centro na origem, sem inchar até a segunda fonte.
  const gigante = cena(2 ** 32 + 1);
  assert.equal(collectBuildingBoxes(gigante).length, 1);
  const esferaGigante = gigante.children[0].boundingSphere;
  assert.ok(Math.abs(esferaGigante.center.x) < 0.001 &&
    esferaGigante.radius < 11, JSON.stringify(esferaGigante));
  assert.equal(collectBuildingBoxes(cena(2)).length, 2);
  assert.equal(collectBuildingBoxes(cena('2')).length, 2);
  assert.ok(createFacadeWindows(cena(2)).count >
    createFacadeWindows(cena(1)).count);
  // count acima da capacidade do instanceMatrix: instância sem
  // matriz no buffer colapsa na origem, fonte além da capacidade
  // não coleta (capacidade 2/count 3 coletava 3 fontes, 108
  // janelas p/ 2 prédios desenhados).
  assert.equal(collectBuildingBoxes(cena(3, 2, 3)).length, 2);
  assert.equal(createFacadeWindows(cena(3, 2, 3)).count,
    createFacadeWindows(cena(2)).count);
  assert.equal(collectBuildingBoxes(cena(2, 1, 2)).length, 1);
  assert.equal(collectBuildingBoxes(cena(2, 1, 2))[0].center.x, 0);
});
check('morph de posicao ativo nao ganha janela na geometria base', () => {
  // Amostra/caixa leem a geometria base; morph com influência ativa
  // desenha o prédio deslocado (100 m na sonda) e gerava 48 janelas
  // flutuando na origem — mesma família do skinned/instanced solto.
  const cena = (influencias) => {
    const geo = new THREE.BoxGeometry(14, 15, 10);
    const disp = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < geo.attributes.position.count; i++) disp[i * 3] = 100;
    geo.morphAttributes.position = [new THREE.Float32BufferAttribute(disp, 3)];
    geo.morphTargetsRelative = true;
    const mesh = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio'; mesh.position.y = 7.5;
    mesh.morphTargetInfluences = influencias;
    const root = new THREE.Group(); root.add(mesh);
    return root;
  };
  for (const ativa of [[1], [0.5], [NaN], [,]]) {
    assert.equal(collectBuildingBoxes(cena(ativa)).length, 0, JSON.stringify(ativa));
    assert.equal(createFacadeWindows(cena(ativa)).count, 0, JSON.stringify(ativa));
  }
  // Influência zero desenha a base exata e sem influences o
  // renderer não aplica morph: os dois coletam igual ao são.
  assert.equal(collectBuildingBoxes(cena([0])).length, 1);
  assert.ok(createFacadeWindows(cena([0])).count > 0);
  assert.equal(collectBuildingBoxes(cena(undefined)).length, 1);
  assert.ok(createFacadeWindows(cena(undefined)).count > 0);
});
check('esfera de culling presetada nao culla predio com janela', () => {
  // Esfera deslocada/pequena/NaN no dado: o renderer cullava o
  // prédio solto na vista da fachada, mas a coleta gerava 34
  // janelas flutuando (a esfera do grupo cobre as placements).
  // A coleta recalcula a esfera dos vértices desenhados; esfera
  // legítima maior não encolhe.
  const cena = (esfera) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(14, 12, 10),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio'; mesh.position.y = 6;
    mesh.geometry.boundingSphere = esfera;
    const root = new THREE.Group(); root.add(mesh);
    return { root, mesh };
  };
  const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  cam.position.set(0, 6, 40); cam.lookAt(0, 6, 0);
  cam.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(
      cam.projectionMatrix, cam.matrixWorldInverse));
  for (const esfera of [
    new THREE.Sphere(new THREE.Vector3(1000, 0, 0), 1),
    new THREE.Sphere(new THREE.Vector3(0, 0, 0), 0.01),
    new THREE.Sphere(new THREE.Vector3(NaN, 0, 0), NaN),
  ]) {
    const { root, mesh } = cena(esfera);
    assert.equal(collectBuildingBoxes(root).length, 1);
    assert.ok(createFacadeWindows(root).count > 0);
    const corrigida = mesh.geometry.boundingSphere;
    assert.ok(Number.isFinite(corrigida.radius) &&
      corrigida.radius >= 10.4, String(corrigida.radius));
    root.updateMatrixWorld(true);
    assert.ok(frustum.intersectsObject(mesh));
  }
  const legitima = cena(new THREE.Sphere(new THREE.Vector3(0, 0, 0), 100));
  assert.equal(collectBuildingBoxes(legitima.root).length, 1);
  assert.equal(legitima.mesh.geometry.boundingSphere.radius, 100);
  // InstancedMesh fundido: esfera própria presetada deslocada idem.
  const geo = new THREE.BoxGeometry(14, 12, 10);
  geo.translate(0, 6, 0);
  const inst = new THREE.InstancedMesh(geo,
    new THREE.MeshStandardMaterial({ name: 'reboco' }), 1);
  inst.name = 'instanced runtime';
  inst.setMatrixAt(0, new THREE.Matrix4());
  inst.boundingSphere = new THREE.Sphere(new THREE.Vector3(1000, 0, 0), 1);
  inst.userData.sourceBoxes = encodeSourceBoxes([{ name: 'predio',
    min: { x: -7, y: 0, z: -5 }, max: { x: 7, y: 12, z: 5 },
    center: { x: 0, z: 0 }, halfExtents: { x: 7, z: 5 },
    yaw: 0, eaveY: 12, footprintRatio: 1 }]);
  inst.userData.sourceNames = ['predio'];
  const rootInst = new THREE.Group(); rootInst.add(inst);
  assert.equal(collectBuildingBoxes(rootInst).length, 1);
  assert.ok(Math.abs(inst.boundingSphere.center.x) < 0.001 &&
    inst.boundingSphere.radius >= 10.4,
    JSON.stringify(inst.boundingSphere));
});
check('LOD coleta só o nível mais próximo do prédio', () => {
  // Traverse visita todos os níveis, mas o renderer desenha um por
  // distância: coletar alto+baixo gerava caixa/janela duplicada do
  // mesmo prédio simplificado. Só o nível próximo representa.
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ name: 'reboco' });
  const lod = new THREE.LOD();
  const alto = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 10), mat);
  alto.name = 'predio lod alto'; alto.position.y = 7.5;
  const baixo = new THREE.Mesh(new THREE.BoxGeometry(13, 15, 10), mat);
  baixo.name = 'predio lod baixo'; baixo.position.y = 7.5;
  lod.addLevel(baixo, 100); lod.addLevel(alto, 0); root.add(lod);
  const comum = new THREE.Mesh(new THREE.BoxGeometry(12, 15, 10), mat);
  comum.name = 'predio comum'; comum.position.set(30, 7.5, 0); root.add(comum);
  assert.deepEqual(collectBuildingBoxes(root).map((b) => b.name),
    ['predio lod alto', 'predio comum']);
  assert.ok(createFacadeWindows(root).count > 0);
});
check('inclinado/cisalhado nao inventa fachada vertical', () => {
  // Pitch/roll 30° esticava a pegada XZ com razão 1 e gerava
  // 61–77 janelas verticais fora da fachada inclinada (36 no reto);
  // shear XY idem (70). Yaw + escala não-uniforme e inclinação
  // dentro da folga seguem coletando.
  const cena = (setup) => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(14, 12, 10),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio'; setup(mesh, root);
    if (!mesh.parent) root.add(mesh);
    return root;
  };
  for (const setup of [
    (m) => { m.position.y = 6; m.rotation.x = Math.PI / 6; },
    (m) => { m.position.y = 6; m.rotation.z = Math.PI / 6; },
    (m) => { m.matrixAutoUpdate = false;
      m.matrix.makeShear(0.5, 0, 0, 0, 0, 0).setPosition(0, 6, 0); },
    (m, root) => { const g = new THREE.Group();
      g.rotation.x = Math.PI / 6; root.add(g); g.add(m); m.position.y = 6; },
  ]) {
    const root = cena(setup);
    assert.equal(collectBuildingBoxes(root).length, 0);
    assert.equal(createFacadeWindows(root).count, 0);
  }
  for (const setup of [
    (m) => { m.position.y = 6; },
    (m) => { m.position.y = 6; m.rotation.y = Math.PI / 6;
      m.scale.set(1.5, 1, 0.8); },
    (m) => { m.position.y = 6; m.rotation.x = 0.035; },
  ]) {
    const root = cena(setup);
    assert.equal(collectBuildingBoxes(root).length, 1);
    assert.ok(createFacadeWindows(root).count > 0);
  }
});
check('BatchedMesh solto nao inventa fachada na origem', () => {
  // A amostra de vértice ignora as matrizes internas do batch:
  // instâncias em x=100/130 coletavam caixa em x=0 e a janela
  // flutuava onde não há prédio. Sem tratamento por instância,
  // não coleta — vizinho comum segue coletando.
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ name: 'reboco' });
  const batched = new THREE.BatchedMesh(2, 24, 36, mat);
  const gid = batched.addGeometry(new THREE.BoxGeometry(14, 15, 10));
  batched.setMatrixAt(batched.addInstance(gid),
    new THREE.Matrix4().setPosition(100, 7.5, 0));
  batched.setMatrixAt(batched.addInstance(gid),
    new THREE.Matrix4().setPosition(130, 7.5, 0));
  batched.name = 'predio batched';
  root.add(batched);
  const comum = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 10), mat);
  comum.name = 'predio comum'; comum.position.set(160, 7.5, 0);
  root.add(comum);
  assert.deepEqual(collectBuildingBoxes(root).map((b) => b.name),
    ['predio comum']);
});
check('grupo SKIP desenhado nao veta parede multi-material', () => {
  // Paredes reboco + laje de telha no mesmo mesh multi-material: o
  // nome juntado dos materiais desenhados caía no SKIP e o prédio
  // inteiro perdia as janelas (0 na sonda). O grupo SKIP só sai da
  // decisão e da amostra/caixa — caixa é a da parede, sem a laje.
  const cena = (nomeObjeto, nomesMat) => {
    const paredes = new THREE.BoxGeometry(14, 12, 10);
    paredes.translate(0, 6, 0);
    const laje = new THREE.BoxGeometry(15, 0.5, 11);
    laje.translate(0, 12.25, 0);
    const mats = nomesMat.map((name) =>
      new THREE.MeshStandardMaterial({ name }));
    const mesh = new THREE.Mesh(mergeGeometries([paredes, laje], true),
      mats.length === 1 ? mats[0] : mats);
    mesh.name = nomeObjeto;
    const root = new THREE.Group(); root.add(mesh);
    return root;
  };
  for (const [obj, mats] of [['predio', ['reboco', 'telha']],
      ['predio', ['concreto', 'telha']],
      ['volume', ['reboco', 'telha']]]) {
    const boxes = collectBuildingBoxes(cena(obj, mats));
    assert.equal(boxes.length, 1, `${obj} ${mats}`);
    assert.deepEqual(
      { min: boxes[0].min, max: boxes[0].max, center: boxes[0].center },
      { min: { x: -7, y: 0, z: -5 }, max: { x: 7, y: 12, z: 5 },
        center: { x: 0, z: 0 } }, `${obj} ${mats}`);
    assert.ok(createFacadeWindows(cena(obj, mats)).count > 0,
      `${obj} ${mats}`);
  }
  // Só material SKIP, nome SKIP do objeto, material único ambíguo e
  // volume genérico sem nome de fachada seguem sem coletar.
  for (const [obj, mats] of [['predio', ['telha', 'telha']],
      ['escada', ['reboco', 'concreto']],
      ['predio', ['reboco telha']],
      ['volume', ['concreto', 'telha']]]) {
    assert.equal(collectBuildingBoxes(cena(obj, mats)).length, 0,
      `${obj} ${mats}`);
    assert.equal(createFacadeWindows(cena(obj, mats)).count, 0,
      `${obj} ${mats}`);
  }
  // Fundido (sourceBoxes) multi-material idem: o veto pelo nome
  // juntado seguia vivo só nesse caminho — reboco+telha coletava
  // 0 caixas/0 janelas contra 1/36 do mesmo volume são. Só SKIP
  // segue sem coletar.
  const cenaFundida = (nomesMat) => {
    const root = cena('merged runtime setor reboco x1', nomesMat);
    const mesh = root.children[0];
    mesh.userData = { boasRuntimeMerged: true, sourceNames: ['predio'],
      sourceBoxes: encodeSourceBoxes([{ name: 'predio',
        min: { x: -7, y: 0, z: -5 }, max: { x: 7, y: 12, z: 5 },
        center: { x: 0, z: 0 }, halfExtents: { x: 7, z: 5 },
        yaw: 0, eaveY: 12, footprintRatio: 1 }]) };
    return root;
  };
  for (const mats of [['reboco', 'telha'], ['concreto', 'telha']]) {
    assert.equal(collectBuildingBoxes(cenaFundida(mats)).length, 1,
      `fundido ${mats}`);
    assert.ok(createFacadeWindows(cenaFundida(mats)).count > 0,
      `fundido ${mats}`);
  }
  assert.equal(collectBuildingBoxes(
    cenaFundida(['telha', 'telha'])).length, 0);
  assert.equal(createFacadeWindows(
    cenaFundida(['telha', 'telha'])).count, 0);
});
// Opções/nomes null = padrão declarado (não lança na
// desestruturação/indexação), válido segue exato.
check('opções null caem no padrão declarado', () => {
  const caixa = { name: 'casarao', min: { x: 0, y: 60, z: 0 },
    max: { x: 14, y: 72, z: 10 } };
  assert.deepEqual(computeWindowPlacements([caixa], null),
    computeWindowPlacements([caixa]));
  assert.ok(computeWindowPlacements([caixa], null).length > 0);
  const cena = () => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(14, 12, 10),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio'; mesh.position.y = 6; root.add(mesh);
    return root;
  };
  assert.equal(createFacadeWindows(cena(), null).count,
    createFacadeWindows(cena()).count);
  assert.ok(createFacadeWindows(cena(), null).count > 0);
  const fonte = { name: 'predio', min: { x: -7, y: 0, z: -5 },
    max: { x: 7, y: 12, z: 5 }, center: { x: 0, z: 0 },
    halfExtents: { x: 7, z: 5 }, yaw: 0, eaveY: 12, footprintRatio: 1 };
  assert.equal(decodeSourceBoxes(encodeSourceBoxes([fonte]), null)[0].name,
    'fonte-0');
  assert.equal(
    decodeSourceBoxes(encodeSourceBoxes([fonte]), ['predio'])[0].name,
    'predio');
});
// Lista de caixas malformada não derruba o prédio são ao lado:
// não-array lançava no for-of (objeto) ou iterava caractere
// (string), elemento com getter hostil lançava no cálculo/bounds
// e getter hostil nas opções de createFacadeWindows apagava o
// campo são. Ilegível vale ausente/padrão do campo.
check('lista de caixas e opcoes hostis nao derrubam o sao', () => {
  const caixa = { name: 'predio', min: { x: -7, y: 0, z: -5 },
    max: { x: 7, y: 15, z: 5 }, center: { x: 0, z: 0 },
    halfExtents: { x: 7, z: 5 }, yaw: 0, eaveY: 15,
    footprintRatio: 1 };
  const sao = computeWindowPlacements([caixa]).length;
  assert.ok(sao > 0);
  assert.equal(computeWindowPlacements({}).length, 0);
  assert.equal(computeWindowPlacements('predio').length, 0);
  assert.equal(boundsCaixasJanela({}), null);
  assert.equal(boundsCaixasJanela('predio'), null);
  const lista = [caixa, caixa];
  Object.defineProperty(lista, '0', { get() { throw new Error('boom'); } });
  assert.equal(computeWindowPlacements(lista).length, sao);
  assert.deepEqual(boundsCaixasJanela(lista), boundsCaixasJanela([caixa]));
  const cena = () => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 10),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio'; mesh.position.y = 7.5; root.add(mesh);
    return root;
  };
  const padrao = createFacadeWindows(cena()).count;
  assert.ok(padrao > 0);
  assert.equal(createFacadeWindows(cena(), { boxes: {} }).count, padrao);
  assert.equal(createFacadeWindows(null, {
    get maxTotal() { throw new Error('boom'); }, boxes: [caixa],
  }).count, sao);
  assert.equal(createFacadeWindows(cena(), {
    maxTotal: 5, get boxes() { throw new Error('boom'); },
  }).count, 5);
});
// Mesh densa: o stride da amostra depende da ordem dos vértices e
// pulava os cantos do volume (grade interna de 20 mil vértices em
// y=7 + caixa 14x15x10 no fim da geometria): centro deslocado,
// meia trocada, yaw 90° e beiral na grade interna. Extremos
// direcionais suportados (base/beiral no mesmo XZ) recuperam a
// caixa exata do volume são; spike isolado segue fora (teste de
// bounds acima).
check('predio denso nao perde canto nem beiral na amostra', () => {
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
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const cena = (geometria, y = 0) => {
    const root = new THREE.Group();
    const mesh = new THREE.Mesh(geometria,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mesh.name = 'predio';
    mesh.position.y = y;
    root.add(mesh);
    return root;
  };
  const denso = cena(geo);
  const controle = cena(new THREE.BoxGeometry(14, 15, 10), 7.5);
  assert.deepEqual(collectBuildingBoxes(denso),
    collectBuildingBoxes(controle));
  assert.equal(createFacadeWindows(denso).count,
    createFacadeWindows(controle).count);
  assert.ok(createFacadeWindows(denso).count > 0);
});
// A janela nasce em grupo irmão do prédio: sem herdar a máscara de
// layers da fonte, prédio só na layer 2 (exclusão do reflexo)
// ganhava moldura/vidro na layer 0, visíveis p/ câmera que não vê
// o prédio. Máscara viaja caixa -> placement -> InstancedMesh, e
// setor misto separa um par moldura/vidro por máscara.
check('janela herda a mascara de layers do predio', () => {
  const cena = (mascaras) => {
    const root = new THREE.Group();
    mascaras.forEach((mask, i) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 10),
        new THREE.MeshStandardMaterial({ name: 'reboco' }));
      mesh.name = 'predio'; mesh.position.set(i * 30, 7.5, 0);
      mesh.layers.mask = mask; root.add(mesh);
    });
    return root;
  };
  const sao = createFacadeWindows(cena([1])).count;
  assert.ok(sao > 0);
  const soLayer2 = cena([4]);
  assert.deepEqual(collectBuildingBoxes(soLayer2).map((b) => b.layersMask),
    [4]);
  const feito2 = createFacadeWindows(soLayer2);
  assert.equal(feito2.count, sao);
  assert.deepEqual(feito2.object.children.map((o) => o.layers.mask), [4, 4]);
  const misto = createFacadeWindows(cena([1, 4]));
  assert.equal(misto.count, sao * 2);
  assert.deepEqual(misto.object.children.map((o) => [o.layers.mask, o.count]),
    [[1, sao], [1, sao], [4, sao], [4, sao]]);
  // Caixa manual: ausente vale layer padrão, sem bit efetivo ou
  // ilegível rejeita, e o mesmo volume em máscaras distintas não
  // é duplicata (câmeras distintas veem cada cópia).
  const caixa = { name: 'predio', min: { x: -7, y: 0, z: -5 },
    max: { x: 7, y: 15, z: 5 }, center: { x: 0, z: 0 },
    halfExtents: { x: 7, z: 5 }, yaw: 0, eaveY: 15, footprintRatio: 1 };
  assert.equal(computeWindowPlacements([caixa]).length, sao);
  for (const mask of [0, '0', 0.5]) {
    assert.equal(computeWindowPlacements([{ ...caixa, layersMask: mask }])
      .length, 0, `mask ${String(mask)}`);
  }
  assert.equal(computeWindowPlacements([{ ...caixa,
    get layersMask() { throw new Error('boom'); } }]).length, 0);
  const duplicata = computeWindowPlacements([
    { ...caixa, layersMask: 1 }, { ...caixa, layersMask: 4 }]);
  assert.equal(duplicata.length, sao * 2);
  assert.deepEqual([...new Set(duplicata.map((p) => p.layersMask))], [1, 4]);
});
check('lista revogada/hostil vale vazia sem derrubar o são', () => {
  const revogada = () => {
    const r = Proxy.revocable([], {}); r.revoke(); return r.proxy;
  };
  const caixa = { name: 'predio', min: { x: -7, y: 0, z: -5 },
    max: { x: 7, y: 15, z: 5 }, center: { x: 0, z: 0 },
    halfExtents: { x: 7, z: 5 }, yaw: 0, eaveY: 15, footprintRatio: 1 };
  const sao = computeWindowPlacements([caixa]).length;
  assert.ok(sao > 0);
  assert.equal(computeWindowPlacements(revogada()).length, 0);
  assert.equal(boundsCaixasJanela(revogada()), null);
  assert.deepEqual(boundsCaixasJanela([caixa]),
    { minX: -7, maxX: 7, minZ: -5, maxZ: 5 });
  assert.equal(createFacadeWindows(null, { boxes: revogada() }).count, 0);
  assert.equal(encodeSourceBoxes(revogada()).length, 0);
  assert.equal(decodeSourceBoxes(revogada()).length, 0);
  assert.equal(decodeSourceBoxes(encodeSourceBoxes([caixa]),
    revogada())[0].name, 'fonte-0');
  const lengthHostil = new Proxy([caixa], {
    get(t, p, r) {
      if (p === 'length') throw new Error('boom');
      return Reflect.get(t, p, r);
    } });
  assert.equal(computeWindowPlacements(lengthHostil).length, 0);
  assert.equal(orientedFootprint(revogada()), null);
  assert.equal(estimateEaveY(revogada(), 100), null);
  // Material revogado não coleta nem derruba o vizinho são.
  const cena = new THREE.Group();
  const geo = new THREE.BoxGeometry(14, 15, 10); geo.translate(0, 7.5, 0);
  const bom = new THREE.Mesh(geo,
    new THREE.MeshStandardMaterial({ name: 'reboco' }));
  bom.name = 'predio';
  const mau = new THREE.Mesh(geo.clone(),
    new THREE.MeshStandardMaterial({ name: 'reboco' }));
  mau.name = 'predio'; mau.position.x = 40;
  Object.defineProperty(mau, 'material', { get: revogada });
  cena.add(bom, mau);
  assert.equal(collectBuildingBoxes(cena).length, 1);
});
// Campos do material que decidem se a fachada desenha eram lidos
// crus: getter hostil em visible/opacity/wireframe/etc. lançava e
// derrubava a coleta do setor inteiro, inclusive o prédio são ao
// lado, e opacity mutante era relido entre as réguas. Fotografia
// protegida uma única vez: ilegível vale sem prova de desenho só
// naquele material/grupo, o fotografado é o conferido.
check('material hostil/mutante nao derruba o predio sao', () => {
  const cena = (mutar) => {
    const root = new THREE.Group();
    const geo = new THREE.BoxGeometry(14, 15, 10);
    geo.translate(0, 7.5, 0);
    const bom = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    bom.name = 'predio';
    const mau = new THREE.Mesh(geo.clone(),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mau.name = 'predio'; mau.position.x = 40;
    mutar(mau);
    root.add(bom, mau);
    return root;
  };
  assert.equal(collectBuildingBoxes(cena(() => {})).length, 2);
  for (const campo of ['visible', 'opacity', 'wireframe', 'side',
    'blending', 'alphaTest', 'transparent', 'colorWrite',
    'depthTest', 'vertexColors', 'blendColor', 'stencilFuncMask',
    'alphaToCoverage', 'isMeshStandardMaterial']) {
    assert.equal(collectBuildingBoxes(cena((mau) =>
      Object.defineProperty(mau.material, campo,
        { get() { throw new Error('boom'); } }))).length, 1, campo);
  }
  assert.equal(collectBuildingBoxes(cena((mau) =>
    Object.defineProperty(mau.material.blendColor, 'r',
      { get() { throw new Error('boom'); } }))).length, 1);
  // Mutante lido 1x: o validado é o usado nos dois sentidos.
  for (const [primeiro, esperado] of [[1, 2], [0, 1]]) {
    let leituras = 0;
    const boxes = collectBuildingBoxes(cena((mau) => {
      mau.material.transparent = true;
      Object.defineProperty(mau.material, 'opacity', {
        get() { leituras++; return leituras === 1 ? primeiro : 1 - primeiro; },
      });
    }));
    assert.equal(leituras, 1);
    assert.equal(boxes.length, esperado);
  }
  // Grupo são ao lado do grupo de material hostil segue coletando.
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry(14, 15, 10);
  geo.translate(0, 7.5, 0);
  geo.clearGroups(); geo.addGroup(0, 36, 0); geo.addGroup(0, 36, 1);
  const hostil = new THREE.MeshStandardMaterial({ name: 'reboco' });
  Object.defineProperty(hostil, 'opacity',
    { get() { throw new Error('boom'); } });
  const mesh = new THREE.Mesh(geo, [
    new THREE.MeshStandardMaterial({ name: 'reboco' }), hostil]);
  mesh.name = 'predio';
  root.add(mesh);
  assert.equal(collectBuildingBoxes(root).length, 1);
});

// Fronteira da coleta além do material: geometry/drawRange/morph/
// userData/matrixWorld/visible/parent hostil num mesh lançava e
// derrubava a coleta do setor inteiro, inclusive o prédio são ao
// lado; geometria congelada lançava na correção da esfera e
// grupo/drawRange mutante era relido entre conferir e usar.
// Fotografia protegida por mesh: ilegível vale sem prova só
// naquele mesh, o fotografado é o conferido.
check('geometria/morph/userData hostil nao derruba o predio sao', () => {
  const cena = (mutar) => {
    const root = new THREE.Group();
    const geo = new THREE.BoxGeometry(14, 15, 10);
    geo.translate(0, 7.5, 0);
    const bom = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    bom.name = 'predio';
    const mau = new THREE.Mesh(geo.clone(),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mau.name = 'predio'; mau.position.x = 40;
    root.add(bom, mau);
    mutar(mau);
    return root;
  };
  const hostil = (objeto, campo) => Object.defineProperty(objeto, campo,
    { get() { throw new Error('boom'); } });
  assert.equal(collectBuildingBoxes(cena(() => {})).length, 2);
  for (const campo of ['geometry', 'userData', 'visible', 'parent',
    'matrixWorld', 'isMesh']) {
    assert.equal(collectBuildingBoxes(cena((mau) =>
      hostil(mau, campo))).length, 1, campo);
  }
  for (const campo of ['attributes', 'index', 'morphAttributes',
    'drawRange']) {
    assert.equal(collectBuildingBoxes(cena((mau) =>
      hostil(mau.geometry, campo))).length, 1, campo);
  }
  assert.equal(collectBuildingBoxes(cena((mau) => {
    mau.geometry.drawRange = { get start() { throw new Error('boom'); },
      count: Infinity };
  })).length, 1);
  assert.equal(collectBuildingBoxes(cena((mau) => {
    mau.material = [mau.material];
    hostil(mau.geometry, 'groups');
  })).length, 1);
  assert.equal(collectBuildingBoxes(cena((mau) =>
    hostil(mau.userData, 'sourceBoxes'))).length, 1);
  assert.equal(collectBuildingBoxes(cena((mau) => {
    mau.geometry.morphAttributes.position =
      [mau.geometry.attributes.position];
    hostil(mau, 'morphTargetInfluences');
  })).length, 1);
  // Geometria congelada com esfera errada: sem correção neste
  // mesh, coleta dele e do são seguem.
  assert.equal(collectBuildingBoxes(cena((mau) => {
    mau.geometry.boundingSphere =
      new THREE.Sphere(new THREE.Vector3(999, 999, 999), 1);
    Object.freeze(mau.geometry);
  })).length, 2);
  // Grupo/drawRange mutante lido 1x: o conferido é o usado.
  for (const mutar of [
    (mau, contar) => {
      mau.material = [mau.material];
      mau.geometry.groups = [{ get start() { return contar(); },
        count: 36, materialIndex: 0 }];
    },
    (mau, contar) => {
      mau.geometry.drawRange = { get start() { return contar(); },
        count: Infinity };
    },
  ]) {
    let leituras = 0;
    const boxes = collectBuildingBoxes(cena((mau) =>
      mutar(mau, () => (leituras++ === 0 ? 0 : 9999))));
    assert.equal(leituras, 1);
    assert.equal(boxes.length, 2);
  }
  // Helpers puros da mesma fronteira.
  assert.deepEqual(indicesVerticesReferenciados(
    { get attributes() { throw new Error('boom'); } }), []);
  const geo = new THREE.BoxGeometry(14, 15, 10);
  assert.ok(indicesVerticesReferenciados(geo,
    [{ get 0() { throw new Error('boom'); }, 1: 36 }, [0, 36]]).length > 0);
  // Sequência varrida sem teto travava o passe: índice esparso de
  // 50 milhões levava >8 s e position.count Infinity nunca
  // retornava. Acima do teto vale sem prova ([]), count
  // não-inteiro idem, e trecho pequeno da mesma geometria grande
  // segue provando o triângulo são.
  const posicaoTriangulo = { count: 3, itemSize: 3,
    getX: (i) => [0, 14, 0][i], getY: (i) => [0, 0, 15][i],
    getZ: () => 0 };
  const indiceEsparso = [];
  indiceEsparso.length = 50_000_001;
  indiceEsparso[0] = 0; indiceEsparso[1] = 1; indiceEsparso[2] = 2;
  const geoEsparsa = { attributes: { position: posicaoTriangulo },
    index: { array: indiceEsparso, count: indiceEsparso.length },
    morphAttributes: {} };
  assert.deepEqual(indicesVerticesReferenciados(geoEsparsa), []);
  assert.deepEqual(indicesVerticesReferenciados(geoEsparsa, [[0, 3]]),
    [0, 1, 2]);
  for (const count of [Infinity, '3', 3.5]) {
    assert.deepEqual(indicesVerticesReferenciados(
      { attributes: { position: { ...posicaoTriangulo, count } },
        index: null, morphAttributes: {} }), [], String(count));
  }
  assert.equal(transformacaoEmPe([1n, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]),
    false);
  assert.equal(transformacaoEmPe(
    { length: 16, get 0() { throw new Error('boom'); } }), false);
  assert.equal(transformacaoEmPe(
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), true);
  // Comprimento comparado cru: length Symbol lançava na conversão
  // e derrubava a coleta inteira (prédio são ao lado incluso), e
  // BigInt/texto/fracionário coagidos provavam em pé sem elements
  // de verdade. Fora do inteiro seguro vale fora da régua; o
  // mínimo são (11, até o índice 10) segue provando.
  const elementosSao = { 0: 1, 1: 0, 2: 0, 4: 0, 5: 1, 6: 0,
    8: 0, 9: 0, 10: 1 };
  for (const length of [Symbol('x'), 16n, '16', 16.5, null]) {
    assert.equal(transformacaoEmPe({ ...elementosSao, length }),
      false, String(length));
  }
  assert.equal(transformacaoEmPe({ ...elementosSao, length: 11 }),
    true);
  assert.deepEqual(estadoLOD({ parent: { isLOD: true,
    get levels() { throw new Error('boom'); } } }),
    { representante: false });
  const cicloA = {}; const cicloB = { parent: cicloA };
  cicloA.parent = cicloB;
  assert.deepEqual(estadoLOD({ parent: cicloA }),
    { representante: false });
  assert.equal(estimateEaveY([
    { x: 0, y: 15, z: 0 }, { x: 14, y: 15, z: 0 },
    { x: 14, y: 15, z: 10 }, { x: 0, y: 15, z: 10 },
    { get x() { throw new Error('boom'); }, y: 15, z: 0 }], 140), 15);
  assert.equal(orientedFootprint(
    [[0, 0], [1e308, 0], [1e308, 1e308], [0, 1e308]]), null);
  assert.equal(amostrarComExtremosSuportados(3, 4096, (i) => i === 1
    ? { get x() { throw new Error('boom'); }, y: 0, z: 0 }
    : { x: i, y: 0, z: 0 }).length, 2);
  assert.equal(orientedBoxFromSamples('predio',
    [{ x: 0, y: 0, z: 0 }, { x: 14, y: 0, z: 0 },
     { x: 14, y: 15, z: 10 }, { x: 0, y: 15, z: 10 }],
    { get min() { throw new Error('boom'); },
      max: { x: 14, y: 15, z: 10 } }), null);
});
// Matriz do substituto fundido fotografada de verdade: o clone
// sozinho não continha determinant()/elements hostis do clone —
// lançavam fora do try, abortavam o traverse e o prédio são
// seguinte perdia a caixa junto (0 na sonda, contra 1). Foto dos
// 16 elementos uma única vez: ilegível vale sem pose só no
// substituto; determinante/em-pé/transformação saem da foto.
check('matriz fundida hostil nao derruba o predio sao seguinte', () => {
  const cena = (mutar) => {
    const root = new THREE.Group();
    const geo = new THREE.BoxGeometry(14, 15, 10);
    geo.translate(0, 7.5, 0);
    const mau = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    mau.name = 'merged runtime reboco';
    mau.userData.sourceBoxes = encodeSourceBoxes([{ name: 'predio',
      min: { x: -7, y: 0, z: -5 }, max: { x: 7, y: 15, z: 5 },
      center: { x: 0, z: 0 }, halfExtents: { x: 7, z: 5 },
      yaw: 0, eaveY: 15, footprintRatio: 1 }]);
    mau.userData.sourceNames = ['predio'];
    const bom = new THREE.Mesh(geo.clone(),
      new THREE.MeshStandardMaterial({ name: 'reboco' }));
    bom.name = 'predio'; bom.position.x = 40;
    root.add(mau, bom);
    mutar(mau);
    return root;
  };
  assert.equal(collectBuildingBoxes(cena(() => {})).length, 2);
  const identidade = () => new THREE.Matrix4().elements;
  // determinant hostil/ausente com elementos sãos: a foto prova a
  // pose sem chamar o método cru — os dois coletam.
  for (const clone of [
    () => ({ determinant() { throw new Error('boom'); },
      elements: identidade() }),
    () => ({ elements: identidade() }),
  ]) {
    assert.equal(collectBuildingBoxes(cena((mau) => {
      mau.matrixWorld.clone = clone;
    })).length, 2);
  }
  // Sem elementos prováveis: só o substituto fica fora.
  for (const clone of [
    () => 'x',
    () => ({ get elements() { throw new Error('boom'); } }),
    () => { const e = identidade(); e[12] = NaN; return { elements: e }; },
    () => { const e = identidade(); e[0] = Infinity;
      return { elements: e }; },
  ]) {
    assert.equal(collectBuildingBoxes(cena((mau) => {
      mau.matrixWorld.clone = clone;
    })).length, 1);
  }
  // Elemento mutante lido 1x: o fotografado é o transformado.
  let leituras = 0;
  const boxes = collectBuildingBoxes(cena((mau) => {
    mau.matrixWorld.clone = () => {
      const elements = identidade();
      Object.defineProperty(elements, 0, {
        get() { leituras++; return leituras === 1 ? 1 : 9999; },
      });
      return { elements };
    };
  }));
  assert.equal(leituras, 1);
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].center.x, 0);
});
check('maior vertice submetido sem indice nao estoura a pilha', () => {
  // Trechos dentro dos tetos vigentes (lista/varredura até
  // 1 milhão): 200 mil intervalos de 1 vértice estouravam a
  // pilha no Math.max(...trechos) com RangeError, derrubando a
  // coleta em vez de provar o maior vértice submetido.
  const intervalos = Array.from({ length: 200000 },
    (_, i) => [i, i + 1]);
  assert.equal(maiorVerticeSubmetido({ index: null }, intervalos),
    199999);
  // São exato: maior fim dos trechos, menos 1.
  assert.equal(maiorVerticeSubmetido({ index: null },
    [[0, 3], [10, 12]]), 11);
  assert.equal(maiorVerticeSubmetido({ index: null }, []), null);
});
console.log(`${passed}/52`);
