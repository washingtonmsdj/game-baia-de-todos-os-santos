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
  // Recusado gigante ecoa com o teto de 160 do snapshot saneado,
  // sem ligar modo; valor curto segue exato (acima).
  const gigante = parseCeuSpike(`?ceuSpike=${'x'.repeat(100000)}`);
  assert.equal(gigante.modo, null);
  assert.equal(gigante.recusado, 'x'.repeat(160));
  // Params fingido/valor coagido não inventa opt-in; get/valor
  // ilegível desliga declarado em vez de lançar.
  assert.deepEqual(parseCeuSpike({ get: () => 'csm2' }), { modo: null, recusado: null });
  assert.deepEqual(parseCeuSpike({ get: () => ({ toString: () => 'csm2' }) }),
    { modo: null, recusado: null });
  assert.deepEqual(parseCeuSpike({ get: () => Object.create(null) }),
    { modo: null, recusado: null });
  // Proxy revogado lançava no instanceof cru; params real atrás de
  // proxy com get hostil idem. Ilegível desliga declarado.
  const revogado = Proxy.revocable({}, {}); revogado.revoke();
  assert.deepEqual(parseCeuSpike(revogado.proxy), { modo: null, recusado: null });
  const hostil = new Proxy(new URLSearchParams('ceuSpike=csm2'), {
    get() { throw new Error('boom'); },
  });
  assert.deepEqual(parseCeuSpike(hostil), { modo: null, recusado: null });
  assert.equal(parseCeuSpike(new URLSearchParams('ceuSpike=csm2')).modo, 'csm2');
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
    // Contagem absurda "inteira" somava Infinity no custo.
    [1e308, 1e308], [1_000_001, 0], [0, 1_000_001],
  ]) {
    const plano = planoCsm2({ castersPorCascata });
    assert.equal(plano.drawCallsProfundidade, null,
      `casters ${JSON.stringify(castersPorCascata)} não inventam custo`);
    assert.equal(plano.castersPorCascata, null);
  }
  // Caminho válido intacto, inclusive zero medido de verdade e a
  // fronteira exata do teto de contagem por cascata.
  assert.equal(planoCsm2({ castersPorCascata: [0, 0] }).drawCallsProfundidade, 0);
  assert.equal(
    planoCsm2({ castersPorCascata: [1_000_000, 1_000_000] })
      .drawCallsProfundidade,
    2_000_000);
  // Regressão: a lista era relida crua — mutante validava 120 e
  // publicava Infinity no custo, índice hostil/revogado lançava.
  let leituras = 0;
  const mutante = [0, 10];
  Object.defineProperty(mutante, '0', {
    get() { return leituras++ ? Infinity : 120; },
  });
  const planoMutante = planoCsm2({ castersPorCascata: mutante });
  assert.equal(leituras, 1, 'caster mutante lido uma vez');
  assert.deepEqual(planoMutante.castersPorCascata, [120, 10]);
  assert.equal(planoMutante.drawCallsProfundidade, 130);
  const hostil = [120, 0];
  Object.defineProperty(hostil, '1', { get() { throw new Error('boom'); } });
  assert.equal(planoCsm2({ castersPorCascata: hostil }).drawCallsProfundidade, null,
    'índice hostil vale sem medição, sem lançar');
  const revogado = Proxy.revocable([120, 260], {});
  revogado.revoke();
  assert.equal(planoCsm2({ castersPorCascata: revogado.proxy }).castersPorCascata, null,
    'lista revogada vale sem medição, sem lançar');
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
  // Infinito satura no limite da curva, como 1e308 já saturava —
  // não cai no padrão (espessura fina/cos 0/isotrópico).
  assert.deepEqual(iluminacaoAtlas({ espessura: Infinity, cosSol: 0 }),
    iluminacaoAtlas({ espessura: 1, cosSol: 0 }), 'espessura infinita é nuvem cheia');
  assert.deepEqual(iluminacaoAtlas({ espessura: -Infinity, cosSol: 0 }),
    iluminacaoAtlas({ espessura: 0, cosSol: 0 }), 'espessura -infinita é nuvem fina');
  assert.equal(iluminacaoAtlas({ espessura: Number.NaN }).beer, 1,
    'espessura NaN segue o padrão declarado');
  assert.equal(iluminacaoAtlas({ espessura: '1' }).beer, 1,
    'espessura texto não coage');
  assert.equal(faseHenyeyGreenstein(Infinity, 0.65), pFrente, 'cos infinito satura em 1');
  assert.equal(faseHenyeyGreenstein(-Infinity, 0.65), pTras, 'cos -infinito satura em -1');
  assert.equal(faseHenyeyGreenstein(1, Infinity), faseHenyeyGreenstein(1, 0.95),
    'g infinito satura em 0,95');
  assert.equal(faseHenyeyGreenstein(1, -Infinity), faseHenyeyGreenstein(1, -0.95),
    'g -infinito satura em -0,95');
  assert.equal(faseHenyeyGreenstein(Number.NaN, 0.65), faseHenyeyGreenstein(0, 0.65),
    'cos NaN segue o padrão declarado');
  assert.equal(faseHenyeyGreenstein(1, '0.65'), 1, 'g texto não coage');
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
  // Regressão: modo inválido não-texto ecoava cru e quebrava o
  // JSON do veredito; só texto ecoa, o resto vale null.
  const circular = {}; circular.eu = circular;
  for (const modo of [10n, circular, Symbol('x')]) {
    const v = avaliarSpike(modo, null);
    assert.equal(v.veredito, 'invalido');
    assert.equal(v.modo, null);
    assert.doesNotThrow(() => JSON.stringify(v));
  }
  assert.equal(avaliarSpike('volumetrico', null).modo, 'volumetrico');
  // Regressão: modo inválido gigante ecoava cru no veredito (o
  // recusado do parseCeuSpike já tinha o teto de 160); texto curto
  // segue exato, como o 'volumetrico' acima.
  assert.equal(avaliarSpike('x'.repeat(100000), null).modo, 'x'.repeat(160));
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
  // Coordenada finita absurda (save/teleporte corrompido) não manda
  // o canopy p/ 1e308 — mesma régua do domo: fora do teto de 50 km
  // mantém a anterior, a sã ao lado segue valendo.
  spike.update(null, 13, { x: 1e308, z: -60 });
  assert.equal(spike.grupo.position.x, 100, 'x absurdo mantém o anterior');
  assert.equal(spike.grupo.position.z, -60, 'z são ao lado vale');
  spike.update(null, 14, { x: 60000, z: -60000 });
  assert.equal(spike.grupo.position.x, 100);
  assert.equal(spike.grupo.position.z, -60);
  spike.dispose();
  assert.equal(scene.children.length, 0);
  // Dispose terminal: snapshot/ativo declaram inativo, update
  // pós-dispose não mexe no canopy morto e repetir não lança.
  assert.equal(spike.ativo, false);
  assert.equal(spike.snapshot().ativo, false);
  spike.update(estadoCeu({ clima: 'dia' }), 99, { x: 999, z: 999 });
  assert.equal(spike.grupo.position.x, 100);
  assert.doesNotThrow(() => spike.dispose());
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
  const material = new THREE.MeshStandardMaterial();
  assert.equal(spike.registrarMaterial(material), true);
  assert.equal(spike.registrarMaterial(material), true,
    're-registro do compartilhado é idempotente');
  assert.equal(spike.registrarMaterial(new THREE.MeshBasicMaterial()), false,
    'material sem luz não entra no CSM');
  assert.equal(spike.snapshot().materiaisRegistrados, 1,
    'contagem é por identidade, não por chamada');
  // Fronteira do material streamado: getter hostil/revogado e
  // setup que lança (congelado) valem false declarado, sem lançar
  // p/ a carga do setor nem contar.
  const hostil = {};
  Object.defineProperty(hostil, 'isMeshStandardMaterial', {
    get() { throw new Error('boom'); },
  });
  assert.equal(spike.registrarMaterial(hostil), false);
  const revogado = Proxy.revocable({}, {});
  revogado.revoke();
  assert.equal(spike.registrarMaterial(revogado.proxy), false);
  assert.equal(spike.registrarMaterial(
    Object.freeze(new THREE.MeshStandardMaterial())), false,
    'setup que lança não registra');
  assert.equal(spike.snapshot().materiaisRegistrados, 1);
  spike.update(estadoCeu({ clima: 'crepusculo' }));
  spike.dispose();
  assert.equal(spike.ativo, false);
  assert.equal(spike.snapshot().ativo, false);
  assert.equal(spike.registrarMaterial(new THREE.MeshStandardMaterial()), false,
    'registro pós-dispose não entra no CSM morto');
  assert.doesNotThrow(() => spike.dispose());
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

test('getter hostil nas opções do spike vale o padrão do campo', () => {
  const hostil = (chave, extra = {}) => Object.defineProperty(
    { ...extra }, chave, { get() { throw new Error('boom'); } });
  const plano = planoCsm2(hostil('perto', { mapa: 2048 }));
  assert.equal(plano.perto, 0.5, 'perto ilegível vale o padrão');
  assert.equal(plano.mapa, 2048, 'campo são ao lado preservado');
  const atlas = gerarAtlasNuvem(hostil('tamanho', { semente: 3 }));
  assert.equal(atlas.tamanho, 256);
  assert.equal(atlas.semente, 3);
  assert.equal(iluminacaoAtlas(hostil('espessura')).beer, 1);
  assert.equal(planoHillaire(hostil('largura', { altura: 720 }))
    .memoriaBufferHdrBytes, 1920 * 720 * 8);
  assert.deepEqual(avaliarSpike('csm2', hostil('gpuMsExtra', {
    hardwareAlvo: true, janelaEmFoco: true, drawCallsExtras: 10,
  })).faltando, ['gpu-ms-extra'], 'medição ilegível é nao-promover');
  assert.equal(criarCeuSpike(hostil('flag')).ativo, false,
    'flag ilegível é spike desligado declarado');
});

test('estado hostil/malformado não derruba o spike nem grava NaN', () => {
  const hostil = (chave, extra = {}) => Object.defineProperty(
    { ...extra }, chave, { get() { throw new Error('boom'); } });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 1100);
  // Cobertura ilegível vale o padrão; cor sã ao lado preservada.
  const atlas = criarCeuSpike({
    scene, camera, flag: 'atlas',
    estado: hostil('coberturaNuvem', { corNuvemClara: 0x112233 }),
  });
  assert.equal(atlas.ativo, true);
  assert.equal(atlas.grupo.children[0].material.uniforms.uCorNuvem
    .value.getHex(), 0x112233);
  // Update hostil/curto/tempo NaN: mantém direção e tempo anteriores.
  atlas.update({ direcaoSol: [0, 1, 0] }, 5, camera.position);
  atlas.update(hostil('direcaoSol'), Number.NaN, hostil('x', { z: 7 }));
  atlas.update({ direcaoSol: [1] }, Number.NaN, hostil('x', { z: 7 }));
  const uniforms = atlas.grupo.children[0].material.uniforms;
  assert.deepEqual(uniforms.uDirecaoSol.value.toArray(), [0, 1, 0]);
  assert.equal(uniforms.uTempo.value, 5);
  assert.equal(atlas.grupo.position.z, 7, 'z são ao lado do x hostil vale');
  // Direção revogada/length hostil: Array.isArray/length crus
  // lançavam no update do frame; ilegível mantém a direção e a
  // cor sã ao lado segue aplicando.
  const revogada = Proxy.revocable([1, 0, 0], {}); revogada.revoke();
  atlas.update({ direcaoSol: revogada.proxy, corNuvemClara: 0x445566 }, 6);
  const lengthHostil = new Proxy([1, 0, 0], {
    get(alvo, chave) {
      if (chave === 'length') throw new Error('boom');
      return alvo[chave];
    },
  });
  atlas.update({ direcaoSol: lengthHostil }, 7);
  assert.deepEqual(uniforms.uDirecaoSol.value.toArray(), [0, 1, 0],
    'direção ilegível mantém a anterior, sem lançar');
  assert.equal(uniforms.uCorNuvem.value.getHex(), 0x445566,
    'cor sã ao lado da direção revogada vale');
  // Magnitude também é domínio: direção gigante transbordava o
  // hypot p/ Infinity e entrava crua no uniforme (CSM normalizava
  // p/ zero); fotografada já unitária, sem perder o rumo.
  atlas.update({ direcaoSol: [1.5e308, 1.5e308, 0] }, 8);
  perto(uniforms.uDirecaoSol.value.x, Math.SQRT1_2, 1e-12,
    'direção gigante normalizada x');
  perto(uniforms.uDirecaoSol.value.y, Math.SQRT1_2, 1e-12,
    'direção gigante normalizada y');
  assert.equal(uniforms.uDirecaoSol.value.z, 0);
  atlas.dispose();
  // Na criação idem: direção revogada vale o padrão vertical e o
  // spike nasce, em vez de cair em "nao configuravel".
  const atlasRevogado = criarCeuSpike({
    scene: new THREE.Scene(), camera, flag: 'atlas',
    estado: { direcaoSol: revogada.proxy, corNuvemClara: 0x112233 },
  });
  assert.equal(atlasRevogado.ativo, true);
  assert.deepEqual(atlasRevogado.grupo.children[0].material.uniforms
    .uDirecaoSol.value.toArray(), [0, 1, 0]);
  atlasRevogado.dispose();
  const csm = criarCeuSpike({
    scene: new THREE.Scene(), camera, flag: 'csm2',
    estado: hostil('direcaoSol', { intensidadeSol: 1.5 }),
  });
  assert.equal(csm.ativo, true, 'direção ilegível vale o padrão vertical');
  csm.update(hostil('direcaoSol'));
  csm.dispose();
  // Intensidade fora do teto SSOT não entra crua nas cascatas e a
  // direção gigante não vira lightDirection zero.
  const csmAbsurdo = criarCeuSpike({
    scene: new THREE.Scene(), camera, flag: 'csm2',
    estado: { direcaoSol: [1.5e308, 1.5e308, 0], intensidadeSol: 1e308 },
  });
  assert.equal(csmAbsurdo.ativo, true);
  perto(Math.hypot(...csmAbsurdo.csm.lightDirection.toArray()), 1, 1e-12,
    'lightDirection unitária, não zero');
  for (const luz of csmAbsurdo.csm.lights) {
    assert.ok(luz.intensity <= 2.8,
      `intensidade da cascata no teto SSOT: ${luz.intensity}`);
  }
  csmAbsurdo.dispose();
});

test('scene/camera falsos ou hostis valem spike inativo declarado', () => {
  // Regressão: a entrada só conferia presença — scene:{} lançava
  // "scene.add is not a function", camera:{} lançava dentro do CSM
  // e getter hostil em add lançava o erro cru, em vez de inativo.
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 1100);
  const scene = new THREE.Scene();
  for (const entrada of [
    { scene: {}, camera, flag: 'atlas' },
    { scene, camera: {}, flag: 'csm2' },
    { scene, camera: {}, flag: 'atlas' },
    { scene: { get add() { throw new Error('boom'); } }, camera, flag: 'atlas' },
  ]) {
    const spike = criarCeuSpike(entrada);
    assert.equal(spike.ativo, false);
    assert.equal(spike.snapshot().erro, 'scene/camera ilegiveis');
  }
  assert.equal(scene.children.length, 0, 'nada nasceu na cena sã');
  // Cena de verdade que recusa o canopy: inativo nomeado, sem órfão.
  const recusa = new THREE.Scene();
  recusa.add = () => { throw new Error('boom'); };
  const atlas = criarCeuSpike({ scene: recusa, camera, flag: 'atlas' });
  assert.equal(atlas.ativo, false);
  assert.equal(atlas.snapshot().erro, 'atlas nao configuravel');
  assert.equal(recusa.children.length, 0);
  // Caminho válido inalterado.
  const sao = criarCeuSpike({ scene, camera, flag: 'atlas' });
  assert.equal(sao.ativo, true);
  sao.dispose();
});

test('dispose que lança não vaza os demais recursos (atlas e CSM)', () => {
  // Regressão: dispose é terminal — geometria que lança escapava
  // com o erro cru e vazava material/camada/textura p/ sempre;
  // scene.remove/csm.remove que lança idem (nada descartava).
  const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 1100);
  const scene = new THREE.Scene();
  const atlas = criarCeuSpike({ scene, camera, flag: 'atlas' });
  const descartados = [];
  atlas.grupo.children.forEach((filho, i) => {
    filho.geometry.dispose = () => {
      descartados.push(`geo${i}`);
      if (i === 0) throw new Error('boom');
    };
    filho.material.dispose = () => descartados.push(`mat${i}`);
  });
  atlas.grupo.children[0].material.uniforms.uAtlas.value.dispose =
    () => descartados.push('textura');
  assert.doesNotThrow(() => atlas.dispose());
  assert.deepEqual(descartados, ['geo0', 'mat0', 'geo1', 'mat1', 'textura']);
  assert.equal(scene.children.length, 0);
  assert.equal(atlas.ativo, false);
  // scene.remove que lança não impede descartar geometria/material.
  const scene2 = new THREE.Scene();
  const atlas2 = criarCeuSpike({ scene: scene2, camera, flag: 'atlas' });
  let descartou = 0;
  for (const filho of atlas2.grupo.children) {
    filho.geometry.dispose = () => { descartou++; };
    filho.material.dispose = () => { descartou++; };
  }
  scene2.remove = () => { throw new Error('boom'); };
  assert.doesNotThrow(() => atlas2.dispose());
  assert.equal(descartou, 4);
  // CSM: remove que lança não impede o dispose das cascatas.
  const csm = criarCeuSpike({
    scene: new THREE.Scene(), camera, flag: 'csm2',
  });
  let csmDescartado = false;
  csm.csm.remove = () => { throw new Error('boom'); };
  csm.csm.dispose = () => { csmDescartado = true; };
  assert.doesNotThrow(() => csm.dispose());
  assert.equal(csmDescartado, true);
  assert.equal(csm.ativo, false);
});

console.log(`\n${passed} testes do spike céu item 9 OK`);
