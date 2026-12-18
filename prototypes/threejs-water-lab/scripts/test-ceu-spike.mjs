// Teste do spike céu item 9 (headless, sem WebGL): flag desligada
// por padrão, CSM 2 cascatas/atlas atrás de flag, Hillaire só plano
// com bloqueios, custos declarados como estimativa e veredito
// fail-closed sem medição no hardware-alvo.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { estadoCeu } from '../src/ceu-core.mjs';
import {
  MODOS_CEU_SPIKE, avaliarSpike, custosDeclarados, faseHenyeyGreenstein,
  gerarAtlasNuvem, iluminacaoAtlas, parseCeuSpike, planoCsm2,
  planoHillaire, splitsPraticos,
} from '../src/ceu-spike-core.mjs';
import { criarCeuSpike } from '../src/ceu-spike-three.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (v, e, tol, rotulo) =>
  assert.ok(Math.abs(v - e) <= tol, `${rotulo}: ${v} vs ${e}±${tol}`);

test('flag: desligado por padrão, modos válidos, inválido recusado declarado', () => {
  assert.deepEqual(parseCeuSpike(''), { modo: null, recusado: null });
  assert.deepEqual(parseCeuSpike('?ceuSpike=0'), { modo: null, recusado: null });
  assert.deepEqual(parseCeuSpike(null), { modo: null, recusado: null });
  for (const modo of MODOS_CEU_SPIKE) {
    assert.equal(parseCeuSpike(`?ceuSpike=${modo}`).modo, modo);
    assert.equal(parseCeuSpike(new URLSearchParams(`ceuSpike=${modo}`)).modo, modo);
  }
  const recusado = parseCeuSpike('?ceuSpike=volumetrico');
  assert.equal(recusado.modo, null, 'inválido não liga modo qualquer');
  assert.equal(recusado.recusado, 'volumetrico');
  // Params fingido/valor coagido não inventa opt-in; get/valor
  // ilegível desliga declarado em vez de lançar.
  assert.deepEqual(parseCeuSpike({ get: () => 'csm2' }), { modo: null, recusado: null });
  assert.deepEqual(parseCeuSpike({ get: () => ({ toString: () => 'csm2' }) }),
    { modo: null, recusado: null });
  assert.deepEqual(parseCeuSpike({ get: () => Object.create(null) }),
    { modo: null, recusado: null });
});

test('splits práticos: 2 cascatas crescentes terminando em 1', () => {
  const breaks = splitsPraticos(0.5, 400, 2);
  assert.equal(breaks.length, 2);
  assert.ok(breaks[0] > 0 && breaks[0] < 1, 'primeiro split dentro do frustum');
  assert.equal(breaks[1], 1);
  // Perto nítida: split bem antes da metade do alcance.
  assert.ok(breaks[0] * 400 < 120, `cascata perto até ${breaks[0] * 400}m`);
  // Regressão: frustum fora do domínio quebrava o split — longe
  // absurdo devolvia break Infinity, perto absurdo punha perto >
  // longe ([1,1], cascata perto vazia) e cascatas sem teto
  // alocavam a lista pedida (1e9 = trava/OOM).
  for (const [perto, longe] of [[0.5, 1e308], [1e308, 400], [400, 0.5]]) {
    const absurdos = splitsPraticos(perto, longe, 2);
    assert.ok(absurdos.every((b) => Number.isFinite(b) && b > 0 && b <= 1),
      `breaks finitos p/ perto=${perto} longe=${longe}: ${absurdos}`);
    assert.ok(absurdos[0] < absurdos[1], 'breaks crescentes');
  }
  assert.equal(splitsPraticos(0.5, 400, 1e9).length, 8, 'cascatas com teto');
  assert.equal(splitsPraticos(0.5, 400, 3).length, 3, 'cascatas válidas intactas');
});

test('plano CSM2: memória declarada e draw calls só com casters medidos', () => {
  const semMedicao = planoCsm2();
  assert.equal(semMedicao.cascatas, 2);
  assert.equal(semMedicao.mapa, 1024);
  assert.equal(semMedicao.memoriaMapasBytes, 2 * 1024 * 1024 * 4);
  assert.equal(semMedicao.drawCallsProfundidade, null, 'sem medição não inventa custo');
  const comMedicao = planoCsm2({ castersPorCascata: [120, 260] });
  assert.equal(comMedicao.drawCallsProfundidade, 380, 'cada cascata re-emite os casters');
  // Regressão: casters malformados inventavam custo menor que o
  // real — lista curta/esparsa contava a cascata que falta como 0,
  // Infinity virava 0, fração somava e a 3ª cascata era truncada.
  // Medição malformada é sem medição: null, nunca número fingido.
  for (const castersPorCascata of [
    [50], [100, ,], [, 260], [Infinity, 0], [1.5, 2], [-1, 2],
    ['120', 260], [10, 20, 999], [],
  ]) {
    const plano = planoCsm2({ castersPorCascata });
    assert.equal(plano.drawCallsProfundidade, null,
      `casters ${JSON.stringify(castersPorCascata)} não inventam custo`);
    assert.equal(plano.castersPorCascata, null);
  }
  // Caminho válido intacto, inclusive zero medido de verdade.
  assert.equal(planoCsm2({ castersPorCascata: [0, 0] }).drawCallsProfundidade, 0);
  // Frustum absurdo declara faixa sã (perto < longe <= far) e
  // opções nulas caem no plano padrão, sem lançar.
  const absurdo = planoCsm2({ perto: 1e308, longe: 400 });
  assert.ok(absurdo.perto < absurdo.longe && absurdo.longe <= 1100,
    `faixa sã: ${absurdo.perto}..${absurdo.longe}`);
  assert.ok(absurdo.breaks[0] < 1, 'cascata perto não nasce vazia');
  assert.equal(planoCsm2(null).longe, 400, 'opções nulas = plano padrão');
});

test('atlas: determinístico, tileável, cobertura perto do alvo', () => {
  const a = gerarAtlasNuvem({ tamanho: 128, cobertura: 0.45 });
  const b = gerarAtlasNuvem({ tamanho: 128, cobertura: 0.45 });
  assert.deepEqual(a.dados, b.dados, 'mesma semente, mesmo atlas');
  assert.equal(a.dados.length, 128 * 128 * 4);
  perto(a.coberturaMedida, 0.45, 0.12, 'cobertura medida');
  assert.ok(a.alphaMedio > 0 && a.alphaMedio < 1);
  // Tileável: borda esquerda casa com a direita (wrap da grade).
  for (let y = 0; y < 128; y += 17) {
    const esquerda = a.dados[(y * 128) * 4];
    const direita = a.dados[(y * 128 + 127) * 4];
    assert.ok(Math.abs(esquerda - direita) < 40, `costura horizontal y=${y}`);
  }
  const outra = gerarAtlasNuvem({ tamanho: 128, semente: 99 });
  assert.notDeepEqual(outra.dados, a.dados, 'semente muda o atlas');
});

test('iluminação atlas: Beer cai com espessura, HG brilha p/ o sol', () => {
  const fina = iluminacaoAtlas({ espessura: 0.05, cosSol: 0 });
  const grossa = iluminacaoAtlas({ espessura: 0.9, cosSol: 0 });
  assert.ok(fina.beer > grossa.beer, 'mais espessura, menos transmissão direta');
  assert.ok(grossa.powder > fina.powder, 'powder satura na nuvem grossa');
  const pFrente = faseHenyeyGreenstein(1, 0.65);
  const pTras = faseHenyeyGreenstein(-1, 0.65);
  assert.ok(pFrente > pTras * 3, 'silver lining olhando p/ o sol');
  perto(faseHenyeyGreenstein(0.3, 0), 1, 1e-9, 'g=0 é isotrópico');
});

test('Hillaire: plano com LUTs dimensionadas e bloqueios, não implementado', () => {
  const plano = planoHillaire({ largura: 1920, altura: 1080 });
  assert.equal(plano.implementado, false);
  assert.equal(plano.recomendacao, 'nao-agora');
  assert.ok(plano.bloqueios.length >= 3);
  const esperado = (256 * 64 + 32 * 32 + 200 * 100 + 32 * 32 * 32) * 8;
  assert.equal(plano.memoriaLutsBytes, esperado);
  assert.equal(plano.memoriaBufferHdrBytes, 1920 * 1080 * 8);
});

test('custos declarados são estimativa, nunca medição', () => {
  const custos = custosDeclarados();
  assert.equal(custos.medido, false);
  assert.equal(custos.atlas.drawCallsExtras, 2);
  assert.equal(custos.hillaire.gpuMsEstimado, null, 'número da GTX 1080 não vale aqui');
});

test('avaliarSpike fail-closed: sem medição no alvo não promove', () => {
  for (const modo of MODOS_CEU_SPIKE) {
    const v = avaliarSpike(modo, null);
    assert.equal(v.veredito, 'nao-promover');
    assert.ok(v.faltando.includes('medicao-hardware-alvo'));
    assert.ok(v.faltando.includes('janela-em-foco'));
  }
  assert.equal(avaliarSpike('volumetrico', null).veredito, 'invalido');
  const medicaoBoa = {
    hardwareAlvo: true, janelaEmFoco: true, gpuMsExtra: 0.2, drawCallsExtras: 2,
  };
  assert.equal(avaliarSpike('atlas', medicaoBoa).veredito, 'promovivel');
  assert.equal(
    avaliarSpike('csm2', { ...medicaoBoa, drawCallsExtras: 380 }).veredito,
    'acima-do-teto');
  // Hillaire nem com medição: falta a decisão de pós-HDR.
  assert.equal(avaliarSpike('hillaire', medicaoBoa).veredito, 'nao-promover');
  // Medição impossível (negativa) não é "abaixo do teto": fail-closed.
  const negativa = avaliarSpike('csm2',
    { ...medicaoBoa, gpuMsExtra: -5, drawCallsExtras: -10 });
  assert.equal(negativa.veredito, 'nao-promover');
  assert.ok(negativa.faltando.includes('gpu-ms-extra'));
  assert.ok(negativa.faltando.includes('draw-calls-extras'));
  // Regressão: draw call fracionário (2,5) promovia dentro do teto
  // como custo medido; contagem só vale inteira.
  const fracionaria = avaliarSpike('atlas',
    { ...medicaoBoa, drawCallsExtras: 2.5 });
  assert.equal(fracionaria.veredito, 'nao-promover');
  assert.ok(fracionaria.faltando.includes('draw-calls-extras'));
});

test('adaptador sem flag: inativo, não toca a cena', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 1100);
  const spike = criarCeuSpike({ scene, camera, flag: '' });
  assert.equal(spike.ativo, false);
  assert.equal(scene.children.length, 0);
  assert.equal(spike.snapshot().custos.medido, false);
  const recusado = criarCeuSpike({ scene, camera, flag: '?ceuSpike=xyz' });
  assert.equal(recusado.ativo, false);
  assert.equal(recusado.snapshot().recusado, 'xyz');
});

test('adaptador atlas: 2 camadas, segue câmera, dispose limpa', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 1100);
  camera.position.set(100, 20, -50);
  const spike = criarCeuSpike({
    scene, camera, estado: estadoCeu({ clima: 'dia' }), flag: '?ceuSpike=atlas',
  });
  assert.equal(spike.ativo, true);
  assert.equal(spike.snapshot().drawCalls, 2);
  assert.equal(scene.children.length, 1);
  spike.update(estadoCeu({ clima: 'crepusculo' }), 12, camera.position);
  assert.equal(spike.grupo.position.x, 100, 'canopy segue a câmera em xz');
  assert.equal(spike.grupo.position.z, -50);
  spike.dispose();
  assert.equal(scene.children.length, 0);
});

test('atlas: cor da nuvem vem do estado (clara/sombra) e segue o update', () => {
  // Regressão: lia estado.corNuvem (campo só do preset, undefined no
  // estado) e caía sempre no branco; sombra era fixa e o update não
  // recoloria — chuva/crepúsculo com canopy branco p/ sempre.
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 1100);
  const chuva = estadoCeu({ clima: 'chuva' });
  const spike = criarCeuSpike({
    scene, camera, estado: chuva, flag: '?ceuSpike=atlas',
  });
  for (const camada of spike.grupo.children) {
    assert.equal(camada.material.uniforms.uCorNuvem.value.getHex(),
      chuva.corNuvemClara, 'clara da chuva, não branco');
    assert.equal(camada.material.uniforms.uCorSombra.value.getHex(),
      chuva.corNuvemSombra, 'sombra da chuva, não cinza fixo');
  }
  const crepusculo = estadoCeu({ clima: 'crepusculo' });
  spike.update(crepusculo, 1, camera.position);
  for (const camada of spike.grupo.children) {
    assert.equal(camada.material.uniforms.uCorNuvem.value.getHex(),
      crepusculo.corNuvemClara, 'update recolore p/ o crepúsculo');
    assert.equal(camada.material.uniforms.uCorSombra.value.getHex(),
      crepusculo.corNuvemSombra);
  }
  spike.dispose();
});

test('adaptador CSM2: 2 cascatas oficiais, setupMaterial contado', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 1100);
  camera.updateProjectionMatrix();
  const spike = criarCeuSpike({
    scene, camera, estado: estadoCeu({ clima: 'dia' }), flag: 'csm2',
  });
  assert.equal(spike.ativo, true);
  assert.equal(spike.csm.cascades, 2);
  assert.equal(spike.csm.fade, true);
  assert.equal(spike.registrarMaterial(new THREE.MeshStandardMaterial()), true);
  assert.equal(spike.registrarMaterial(new THREE.MeshBasicMaterial()), false,
    'material sem luz não entra no CSM');
  assert.equal(spike.snapshot().materiaisRegistrados, 1);
  spike.update(estadoCeu({ clima: 'crepusculo' }));
  spike.dispose();
});

test('adaptador Hillaire: plano sem objeto visual', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 1100);
  const spike = criarCeuSpike({ scene, camera, flag: '?ceuSpike=hillaire' });
  assert.equal(spike.ativo, false);
  assert.equal(spike.modo, 'hillaire');
  assert.equal(scene.children.length, 0, 'não finge atmosfera física');
  assert.equal(spike.snapshot().plano.recomendacao, 'nao-agora');
});

test('opções null caem no padrão declarado (spike segue desligado)', () => {
  assert.equal(gerarAtlasNuvem(null).tamanho, gerarAtlasNuvem().tamanho);
  assert.deepEqual(iluminacaoAtlas(null), iluminacaoAtlas());
  assert.deepEqual(planoHillaire(null), planoHillaire());
  assert.equal(criarCeuSpike(null).ativo, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 1100);
  const hillaire = criarCeuSpike({ scene, camera, flag: '?ceuSpike=hillaire', opcoes: null });
  assert.equal(hillaire.modo, 'hillaire');
  assert.equal(hillaire.plano.recomendacao, 'nao-agora');
});

console.log(`\n${passed} testes do spike céu item 9 OK`);
