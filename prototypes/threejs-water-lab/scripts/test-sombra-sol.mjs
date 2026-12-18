// Teste da sombra real 1 cascata (item 6 céu, headless sem WebGL):
// núcleo puro (snap em texel, decisão de redesenho, orçamento) +
// adaptador que nasce DESLIGADO e mede casters sem ligar shadowMap
// — "medir antes de ligar" provado, não prometido.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { estadoCeu } from '../src/ceu-core.mjs';
import {
  ancorarCaixa, avaliarOrcamentoSombra, baseLuz, configSombra,
  chaveConfigSombra, decidirAtualizacaoSombra, esferaNaCaixaSombra,
  opacidadeSombraFalsa,
} from '../src/sombra-core.mjs';
import { criarSombraSol, marcarSombras } from '../src/sombra-three.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (v, e, tol, rotulo) =>
  assert.ok(Math.abs(v - e) <= tol, `${rotulo}: ${v} vs ${e}±${tol}`);

const solDia = estadoCeu({ clima: 'dia' }).direcaoSol;

test('config padrão do piso: caixa 140, mapa 1024, texel ~13,7cm', () => {
  const c = configSombra();
  assert.equal(c.tamanhoCaixa, 140);
  assert.equal(c.mapa, 1024);
  perto(c.texel, 140 / 1024, 1e-12, 'texel');
  assert.equal(configSombra({ mapa: 1000 }).mapa, 1024, 'mapa vira potência de 2');
  assert.equal(configSombra({ tamanhoCaixa: 9999 }).tamanhoCaixa, 400, 'caixa limitada');
  assert.ok(configSombra({ longe: 10 }).longe > c.distanciaLuz, 'far cobre a luz');
  // Infinito satura no teto como o finito absurdo, não volta ao
  // padrão: caixa/mapa pedidos no limite são o degrau alto, e
  // -Infinity satura no piso. NaN segue o padrão declarado.
  assert.equal(configSombra({ tamanhoCaixa: Infinity }).tamanhoCaixa, 400);
  assert.equal(configSombra({ tamanhoCaixa: -Infinity }).tamanhoCaixa, 40);
  assert.equal(configSombra({ mapa: Infinity }).mapa, 4096);
  assert.equal(configSombra({ tamanhoCaixa: NaN }).tamanhoCaixa, 140);
});

test('base da luz ortonormal, inclusive sol quase a pino', () => {
  for (const dir of [solDia, [0, 1, 0], [0.01, 0.999, -0.02], [-0.6, 0.1, -0.79]]) {
    const { direita, cima, frente } = baseLuz(dir);
    for (const v of [direita, cima, frente]) {
      perto(Math.hypot(...v), 1, 1e-9, 'unitário');
    }
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    perto(dot(direita, cima), 0, 1e-9, 'direita⊥cima');
    perto(dot(direita, frente), 0, 1e-9, 'direita⊥frente');
    perto(dot(cima, frente), 0, 1e-9, 'cima⊥frente');
  }
});

test('snap em texel: andar <1 texel não move a caixa; cruzar salta texel exato', () => {
  const c = configSombra();
  const a = ancorarCaixa([10, 5, -20], solDia, c);
  // Do centro ancorado, andar fração de texel não sai da grade.
  const b = ancorarCaixa(
    [a.centro[0] + c.texel * 0.3, a.centro[1], a.centro[2]], solDia, c);
  assert.deepEqual(b.centro, a.centro, 'mesmo texel, mesmo centro (sem shimmer)');
  const d = ancorarCaixa([10 + 5, 5, -20], solDia, c);
  const salto = d.centro.map((v, i) => v - a.centro[i]);
  const { direita, cima, frente } = baseLuz(solDia);
  for (const eixo of [direita, cima, frente]) {
    const componente = salto[0] * eixo[0] + salto[1] * eixo[1] + salto[2] * eixo[2];
    perto(componente / c.texel, Math.round(componente / c.texel), 1e-6,
      'salto é múltiplo de texel em cada eixo da luz');
  }
  assert.ok(a.deslocamentoSnap <= c.texel, 'snap desloca no máximo ~1 texel');
});

test('esfera na caixa: dentro, fora lateral e atrás da luz', () => {
  const c = configSombra();
  const centro = [0, 0, 0];
  assert.equal(esferaNaCaixaSombra([0, 10, 0], 5, centro, solDia, c), true);
  assert.equal(esferaNaCaixaSombra([500, 10, 0], 5, centro, solDia, c), false);
  // Atrás da luz (sol + distância além da luz) não projeta.
  const atras = solDia.map((v) => v * (c.distanciaLuz + 50));
  assert.equal(esferaNaCaixaSombra(atras, 2, centro, solDia, c), false);
  // Raio grande encostando na borda entra (caster parcial desenha).
  assert.equal(esferaNaCaixaSombra([c.meiaCaixa + 20, 0, 0], 30, centro, [0, 1, 0], c), true);
  // Esfera quebrada não conta na medição: centro NaN (boundingSphere
  // de geometria com vértice NaN) virava 0 e mesh longe entrava na
  // caixa; raio absurdo/Infinity entrava sempre. Fail-closed.
  for (const [centroEsfera, raio] of [
    [[Number.NaN, 0, 0], 5], [[0, Number.NaN, 0], 5], [null, 5],
    [[1e308, 0, 0], 5], [[5000, 0, 0], 1e308],
    [[5000, 0, 0], Number.POSITIVE_INFINITY], [[0, 0, 0], Number.NaN],
    [[0, 0, 0], -1], [[0, 0, 0], '5'],
  ]) {
    assert.equal(esferaNaCaixaSombra(centroEsfera, raio, centro, solDia, c), false,
      `esfera inválida fora: ${JSON.stringify(centroEsfera)} r=${raio}`);
  }
  assert.equal(esferaNaCaixaSombra([0, 0, 0], 5, [Number.NaN, 0, 0], solDia, c), false,
    'centro da caixa inválido não finge origem');
  assert.equal(esferaNaCaixaSombra([0, 0, 0], 5, centro, solDia,
    { ...c, meiaCaixa: Number.NaN }), false, 'config inválida não aprova tudo');
});

test('decisão de redesenho: cache estático, móvel/sol/setor forçam', () => {
  const base = { centro: [0, 0, 0], direcaoSol: solDia, chaveConfig: 'x' };
  assert.equal(decidirAtualizacaoSombra(null, base).redesenhar, true);
  assert.equal(decidirAtualizacaoSombra(base, { ...base }).redesenhar, false,
    'parado = reaproveita o mapa');
  assert.deepEqual(
    decidirAtualizacaoSombra(base, { ...base, castersMoveis: true }).motivos,
    ['casters-moveis']);
  assert.ok(decidirAtualizacaoSombra(base,
    { ...base, centro: [0.14, 0, 0] }).motivos.includes('caixa-moveu'));
  const solMexeu = estadoCeu({ clima: 'dia', hora: 14.5 }).direcaoSol;
  assert.ok(decidirAtualizacaoSombra(base,
    { ...base, direcaoSol: solMexeu }).motivos.includes('sol-moveu'));
});

test('fronteira do dado: direção incompleta/absurda e posição absurda não envenenam', () => {
  // [1,0] devolvia base com NaN e a decisão de redesenho ficava
  // falsa p/ sempre (mapa velho reaproveitado com o sol mexido).
  // Buraco de array esparso: every() pulava o buraco e [0,,1] virava
  // base NaN; centro/direção esparsos idem aprovavam reaproveitar o
  // mapa velho sem redesenhar.
  for (const dir of [[1, 0], [], [0, 0, 0], [Number.NaN, 1, 0], [0, , 1],
    new Array(3), 'sol', null]) {
    const { sol, direita, cima, frente } = baseLuz(dir);
    for (const v of [sol, direita, cima, frente]) {
      assert.ok(v.every(Number.isFinite), `base finita p/ ${JSON.stringify(dir)}`);
      perto(Math.hypot(...v), 1, 1e-9, 'unitário');
    }
  }
  // Magnitude absurda normaliza na direção certa, sem cair no padrão.
  const diagonal = baseLuz([1e308, 1e308, 0]).sol;
  perto(diagonal[0], Math.SQRT1_2, 1e-12, 'diagonal x');
  perto(diagonal[1], Math.SQRT1_2, 1e-12, 'diagonal y');
  assert.deepEqual(
    decidirAtualizacaoSombra(
      { centro: [0, 0, 0], direcaoSol: [1, 0] },
      { centro: [0, 0, 0], direcaoSol: [0, 1, 0] }).motivos,
    ['dados-invalidos']);
  assert.deepEqual(
    decidirAtualizacaoSombra(
      { centro: [0, 0, 0], direcaoSol: [0, 1, 0], chaveConfig: 'x' },
      { centro: [0, , 0], direcaoSol: [0, , 0], chaveConfig: 'x' }),
    { redesenhar: true, motivos: ['dados-invalidos'] },
    'centro/direção esparsos forçam redesenho, não reaproveitam mapa velho');
  assert.equal(esferaNaCaixaSombra([0, , 0], 5, [0, 0, 0], [0, 1, 0],
    configSombra()), false, 'centro de esfera esparso fora da medição');
  // Posição finita absurda transbordava o snap: centro Infinity/NaN.
  const ancorado = ancorarCaixa([1e308, 0, 0], solDia, configSombra());
  assert.ok(ancorado.centro.every(Number.isFinite), 'centro finito');
  assert.ok(Number.isFinite(ancorado.deslocamentoSnap), 'snap finito');
});

test('orçamento: veredito por draw calls/triângulos contra o teto', () => {
  assert.equal(avaliarOrcamentoSombra(
    { drawCallsEstimadas: 120, triangulosEstimados: 100000 }).recomendacao, 'ligar');
  assert.equal(avaliarOrcamentoSombra(
    { drawCallsEstimadas: 900, triangulosEstimados: 100000 }).recomendacao,
  'filtrar-casters');
  assert.equal(avaliarOrcamentoSombra(
    { drawCallsEstimadas: 10, triangulosEstimados: 900000 }).recomendacao,
  'reduzir-caixa-ou-geometria-sombra');
  const ambos = avaliarOrcamentoSombra(
    { drawCallsEstimadas: 900, triangulosEstimados: 900000 });
  assert.equal(ambos.dentroDoTeto, false);
  assert.deepEqual(ambos.excedeu, ['draw-calls', 'triangulos']);
  // Medição ausente/malformada não é zero: sem contagem inteira
  // >= 0 nos dois campos, nunca recomenda ligar (fail-closed).
  for (const medicao of [
    null, {}, { drawCallsEstimadas: 10 },
    { drawCallsEstimadas: Number.NaN, triangulosEstimados: 0 },
    { drawCallsEstimadas: 0, triangulosEstimados: Number.POSITIVE_INFINITY },
    { drawCallsEstimadas: -1, triangulosEstimados: 0 },
    { drawCallsEstimadas: 1.5, triangulosEstimados: 0 },
    { drawCallsEstimadas: '10', triangulosEstimados: true },
  ]) {
    const veredito = avaliarOrcamentoSombra(medicao);
    assert.equal(veredito.dentroDoTeto, false, JSON.stringify(medicao));
    assert.deepEqual(veredito.excedeu, ['medicao-invalida']);
    assert.equal(veredito.recomendacao, 'medir-antes-de-ligar');
  }
  // Zero medido de verdade continua podendo ligar.
  assert.equal(avaliarOrcamentoSombra(
    { drawCallsEstimadas: 0, triangulosEstimados: 0 }).recomendacao, 'ligar');
  // Teto absurdo não é tier: 1e308 aprovava 1e9 calls/1e12
  // triângulos como "ligar"; fora do domínio vale o padrão
  // declarado, como o teto ilegível. Fronteira do domínio exata
  // segue teto declarado de tier alto.
  const tetoAbsurdo = avaliarOrcamentoSombra(
    { drawCallsEstimadas: 1e9, triangulosEstimados: 1e12 },
    { drawCalls: 1e308, triangulos: 1e308 });
  assert.equal(tetoAbsurdo.dentroDoTeto, false);
  assert.deepEqual(tetoAbsurdo.excedeu, ['draw-calls', 'triangulos']);
  assert.deepEqual(tetoAbsurdo.teto, { drawCalls: 200, triangulos: 300000 });
  const tetoMaximo = avaliarOrcamentoSombra(
    { drawCallsEstimadas: 1_000_000, triangulosEstimados: 1_000_000_000 },
    { drawCalls: 1_000_000, triangulos: 1_000_000_000 });
  assert.equal(tetoMaximo.recomendacao, 'ligar');
  assert.deepEqual(tetoMaximo.teto,
    { drawCalls: 1_000_000, triangulos: 1_000_000_000 });
  // Fração de contagem não é teto: vale o padrão, sem fracao
  // Infinity vazando p/ o diagnóstico.
  const tetoFracao = avaliarOrcamentoSombra(
    { drawCallsEstimadas: 0, triangulosEstimados: 0 },
    { drawCalls: 0.5, triangulos: 1e-308 });
  assert.deepEqual(tetoFracao.teto, { drawCalls: 200, triangulos: 300000 });
  assert.ok(Number.isFinite(tetoFracao.fracaoDrawCalls));
});

test('sombra falsa baixa onde a real cobre, cheia fora dela', () => {
  assert.equal(opacidadeSombraFalsa(0.3, {}), 0.3);
  // 'false' truthy não declara sombra real ativa nem força redesenho.
  assert.equal(opacidadeSombraFalsa(0.3, { sombraRealAtiva: 'false' }), 0.3);
  const estado = { centro: [0, 0, 0], direcaoSol: [0, 1, 0], chaveConfig: 'a' };
  assert.deepEqual(decidirAtualizacaoSombra(estado,
    { ...estado, castersMoveis: 'false', castersSujos: 'false' }),
  { redesenhar: false, motivos: [] });
  assert.equal(configSombra(null).mapa, 1024, 'config null cai no padrão');
  perto(opacidadeSombraFalsa(0.3, { sombraRealAtiva: true }), 0.12, 1e-12, 'cobertura total');
  perto(opacidadeSombraFalsa(0.3, { sombraRealAtiva: true, cobertura: 0.5 }),
    0.21, 1e-12, 'cobertura parcial');
  // Infinito satura como o finito absurdo: base infinita é cheia
  // (não some) e cobertura -infinita é zero (não total fingida).
  assert.equal(opacidadeSombraFalsa(Infinity, {}), 1);
  assert.equal(opacidadeSombraFalsa(-Infinity, {}), 0);
  assert.equal(opacidadeSombraFalsa(1, { sombraRealAtiva: true, cobertura: -Infinity }), 1);
  perto(opacidadeSombraFalsa(1, { sombraRealAtiva: true, cobertura: Infinity }),
    0.4, 1e-12, 'cobertura infinita satura total');
});

function montar(opcoes = {}) {
  const scene = new THREE.Scene();
  const renderer = { shadowMap: { enabled: false, autoUpdate: true, type: null, needsUpdate: false } };
  const luzSol = new THREE.DirectionalLight(0xfff0d5, 2.8);
  scene.add(luzSol);
  const sombra = criarSombraSol({ scene, renderer, luzSol, ...opcoes });
  return { scene, renderer, luzSol, sombra };
}

test('nasce desligada: não toca shadowMap nem castShadow (medir antes)', () => {
  // habilitada:'false' truthy ligava a sombra candidata no construtor.
  const coagida = montar({ habilitada: 'false', config: null });
  assert.equal(coagida.sombra.habilitada(), false);
  assert.equal(coagida.renderer.shadowMap.enabled, false);
  assert.equal(coagida.luzSol.castShadow, false);
  coagida.sombra.dispose();
  const { renderer, luzSol, sombra } = montar();
  assert.equal(sombra.habilitada(), false);
  assert.equal(renderer.shadowMap.enabled, false);
  assert.equal(luzSol.castShadow, false);
  assert.equal(sombra.snapshot().veredito, 'nao-medido');
  // Câmera de sombra já configurada p/ a medição ser a caixa real.
  assert.equal(luzSol.shadow.mapSize.x, 1024);
  assert.equal(luzSol.shadow.camera.right, 70);
  assert.equal(luzSol.shadow.camera.left, -70);
});

test('seguirJogador ancora target e recua a luz pelo vetor do sol', () => {
  const { luzSol, sombra } = montar();
  const r = sombra.seguirJogador({ x: 30, y: 8, z: -40 }, solDia);
  assert.deepEqual(luzSol.target.position.toArray(), r.centro);
  const dir = luzSol.position.clone().sub(luzSol.target.position);
  perto(dir.length(), sombra.config.distanciaLuz, 1e-9, 'distância da luz');
  dir.normalize();
  perto(dir.x, solDia[0], 1e-9, 'direção x = SSOT');
  perto(dir.y, solDia[1], 1e-9, 'direção y = SSOT');
  perto(dir.z, solDia[2], 1e-9, 'direção z = SSOT');
  // Parado no mesmo texel: reaproveita; caster móvel força.
  assert.equal(sombra.seguirJogador({ x: 30, y: 8, z: -40 }, solDia).redesenhar, false);
  assert.equal(sombra.seguirJogador({ x: 30, y: 8, z: -40 }, solDia,
    { castersMoveis: true }).redesenhar, true);
  const snap = sombra.snapshot();
  assert.equal(snap.redesenhos, 2);
  assert.equal(snap.framesReaproveitados, 1);
});

test('medirCasters conta só a caixa, instanced=1 call, transparente à parte', () => {
  const { scene, sombra } = montar();
  const caixa = (nome, x, { cast = true, receive = false, transparente = false } = {}) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(10, 20, 10),
      new THREE.MeshStandardMaterial({ transparent: transparente }));
    mesh.name = nome;
    mesh.position.set(x, 10, 0);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    scene.add(mesh);
    return mesh;
  };
  caixa('predio-perto', 0, { receive: true });
  caixa('predio-longe', 600); // fora da caixa de 140
  caixa('puff-nuvem', 20, { transparente: true }); // projetaria sólido!
  caixa('chao', 0, { cast: false, receive: true });
  const oculto = caixa('oculto', 10);
  oculto.visible = false;
  const inst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial(), 50);
  inst.name = 'postes';
  inst.castShadow = true;
  const m = new THREE.Matrix4();
  for (let i = 0; i < 50; i++) inst.setMatrixAt(i, m.setPosition(i - 25, 1, 30));
  inst.instanceMatrix.needsUpdate = true;
  scene.add(inst);

  sombra.seguirJogador([0, 0, 0], solDia);
  const med = sombra.medirCasters();
  assert.equal(med.castersTotal, 4, 'perto+longe+puff+instanced (oculto fora)');
  assert.equal(med.castersNaCaixa, 3);
  assert.equal(med.castersTransparentesNaCaixa, 1);
  assert.equal(med.drawCallsEstimadas, 3, 'instanced conta 1');
  assert.equal(med.instanciasNaCaixa, 52);
  assert.equal(med.receiversNaCaixa, 2);
  // Box = 12 tri; instanced 12*50.
  assert.equal(med.triangulosEstimados, 12 + 12 + 12 * 50);
  assert.equal(med.maiores[0].nome, 'postes');
  assert.equal(med.orcamento.recomendacao, 'ligar');
  assert.equal(sombra.snapshot().veredito, 'ligar');
  assert.ok(Number.isFinite(med.msMedicao));
  // Retorno/snapshot são fotografia: mutar a medição devolvida ou
  // o snapshot não adultera o veredito guardado do gate.
  med.orcamento.recomendacao = 'filtrar-casters';
  med.orcamento.excedeu.push('draw-calls');
  med.drawCallsEstimadas = 99999;
  med.maiores[0].nome = 'adulterado';
  const snapMutado = sombra.snapshot();
  snapMutado.ultimaDecisao.motivos.push('adulterado');
  snapMutado.medicao.orcamento.recomendacao = 'adulterado';
  const snapDepois = sombra.snapshot();
  assert.equal(snapDepois.veredito, 'ligar', 'veredito guardado intacto');
  assert.equal(snapDepois.medicao.drawCallsEstimadas, 3);
  assert.deepEqual(snapDepois.medicao.orcamento.excedeu, []);
  assert.deepEqual(snapDepois.ultimaDecisao.motivos, ['primeira']);
});

test('ligar/desligar: shadowMap PCF + autoUpdate cache + restaura', () => {
  const { renderer, luzSol, sombra } = montar();
  sombra.seguirJogador([0, 0, 0], solDia);
  assert.equal(sombra.definirHabilitada(true), true);
  assert.equal(renderer.shadowMap.enabled, true);
  assert.equal(renderer.shadowMap.type, THREE.PCFShadowMap);
  assert.equal(renderer.shadowMap.autoUpdate, false, 'cache: redesenha sob demanda');
  assert.equal(luzSol.castShadow, true);
  sombra.seguirJogador([0, 0, 0], solDia); // primeiro mapa após ligar
  renderer.shadowMap.needsUpdate = false;
  sombra.seguirJogador([0, 0, 0], solDia); // parado: sem redesenho
  assert.equal(renderer.shadowMap.needsUpdate, false);
  sombra.seguirJogador([50, 0, 0], solDia); // cruzou texels
  assert.equal(renderer.shadowMap.needsUpdate, true);
  sombra.definirHabilitada(false);
  assert.equal(renderer.shadowMap.enabled, false);
  assert.equal(renderer.shadowMap.autoUpdate, true, 'restaura o anterior');
  assert.equal(luzSol.castShadow, false);
});

test('entradas inválidas falham alto, sem sombra inventada', () => {
  assert.throws(() => criarSombraSol({}), /scene obrigatoria/);
  assert.throws(() => criarSombraSol({ scene: new THREE.Scene() }),
    /DirectionalLight/);
});

test('onda nova: domo shader fora, direção normalizada, dispose terminal', () => {
  // Domo Preetham (ShaderMaterial BackSide) não vira caster.
  const cena = new THREE.Scene();
  const domo = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.ShaderMaterial({ side: THREE.BackSide }));
  const predio = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial());
  cena.add(domo, predio);
  const contagem = marcarSombras(cena);
  assert.deepEqual(contagem, { casters: 1, receivers: 1, transparentes: 0, ignorados: 1 });
  assert.equal(domo.castShadow, false);
  assert.equal(predio.castShadow, true);
  // Direção não-unitária/NaN não dobra nem envenena a luz.
  const luzSol = new THREE.DirectionalLight(0xffffff, 1);
  luzSol.castShadow = true; // estado anterior a restaurar
  cena.add(luzSol);
  const sombra = criarSombraSol({ scene: cena, luzSol });
  sombra.seguirJogador([0, 0, 0], [0, 2, 0]);
  perto(luzSol.position.y, 220, 1e-9, 'distanciaLuz com vetor x2');
  sombra.seguirJogador([Number.NaN, 0, 0], [Number.NaN, 1, 0]);
  assert.ok(luzSol.position.toArray().every(Number.isFinite), 'luz finita');
  assert.ok(luzSol.target.position.toArray().every(Number.isFinite), 'target finito');
  // Direção absurda não transborda: hypot cru de [1.5e308,1.5e308,0]
  // é Infinity e a direção zerava (luz no centro, mapa degenerado
  // reaproveitado no quadro válido seguinte).
  sombra.seguirJogador([0, 0, 0], [1.5e308, 1.5e308, 0]);
  perto(luzSol.position.x, 220 * Math.SQRT1_2, 1e-9, 'luz recua na diagonal x');
  perto(luzSol.position.y, 220 * Math.SQRT1_2, 1e-9, 'luz recua na diagonal y');
  perto(sombra.snapshot().direcaoSol[0], Math.SQRT1_2, 1e-12,
    'direção absurda normaliza, não zera');
  perto(sombra.snapshot().direcaoSol[1], Math.SQRT1_2, 1e-12,
    'direção absurda normaliza y');
  // Núcleo: decisão inválida redesenha declarada; bias/teto saneados.
  assert.deepEqual(
    decidirAtualizacaoSombra({ centro: [0, 0, 0], direcaoSol: [0, 1, 0] }, {}),
    { redesenhar: true, motivos: ['dados-invalidos'] });
  assert.equal(configSombra({ bias: -10 }).bias, -0.01);
  assert.equal(avaliarOrcamentoSombra(
    { drawCallsEstimadas: 10, triangulosEstimados: 0 },
    { drawCalls: 0, triangulos: -1 }).dentroDoTeto, true);
  // Dispose restaura e é terminal.
  sombra.dispose();
  assert.equal(luzSol.castShadow, true, 'restaura castShadow anterior');
  assert.equal(sombra.definirHabilitada(true), false);
  assert.equal(sombra.seguirJogador([0, 0, 0], [0, 1, 0]).motivos[0], 'descartada');
  sombra.dispose(); // idempotente
});

test('aplicarMapaSombra: texel/snap/snapshot acompanham o mapa do tier', () => {
  const { luzSol, sombra } = montar();
  assert.equal(sombra.aplicarMapaSombra(2048), 2048);
  assert.equal(luzSol.shadow.mapSize.x, 2048);
  // Antes: mapa 2048 com texel de 1024 — snap na grade errada
  // (shimmer) e snapshot declarando texel que não era o do mapa.
  assert.equal(sombra.config.mapa, 2048);
  perto(sombra.config.texel, 140 / 2048, 1e-12, 'texel do mapa novo');
  perto(sombra.snapshot().texelMetros, 140 / 2048, 1e-12, 'snapshot texel');
  assert.equal(sombra.snapshot().mapa, 2048);
  // Snap usa a grade nova: centro é múltiplo do texel de 2048.
  const r = sombra.seguirJogador([0.05, 0, 0], [0, 1, 0]);
  perto(r.centro[0] / sombra.config.texel,
    Math.round(r.centro[0] / sombra.config.texel), 1e-6, 'centro na grade nova');
  // Voltar p/ 1024 restaura texel; inválido não mexe.
  assert.equal(sombra.aplicarMapaSombra(1024), 1024);
  perto(sombra.snapshot().texelMetros, 140 / 1024, 1e-12, 'texel restaurado');
  assert.equal(sombra.aplicarMapaSombra(Number.NaN), 1024);
  sombra.dispose();
});

test('medirCasters: mesh com vértice NaN longe não infla a medição', () => {
  const { scene, sombra } = montar();
  const geometria = new THREE.BufferGeometry();
  geometria.setAttribute('position', new THREE.Float32BufferAttribute(
    [Number.NaN, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  const quebrado = new THREE.Mesh(geometria, new THREE.MeshStandardMaterial());
  quebrado.position.set(5000, 0, 0);
  quebrado.castShadow = true;
  scene.add(quebrado);
  sombra.seguirJogador([0, 0, 0], [0, 1, 0]);
  const med = sombra.medirCasters();
  assert.equal(med.castersTotal, 1);
  assert.equal(med.castersNaCaixa, 0, 'boundingSphere NaN não vira caster na caixa');
  assert.equal(med.drawCallsEstimadas, 0);
  sombra.dispose();
});

test('medirCasters: material invisível e layers.mask=0 não inflam a medição', () => {
  const { scene, sombra } = montar();
  const caixa = (nome, material = new THREE.MeshStandardMaterial()) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 20, 10), material);
    mesh.name = nome;
    mesh.position.set(0, 10, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  caixa('normal');
  // O WebGLShadowMap pula material.visible=false e mesh sem layer
  // nenhuma: contar os dois cobrava draw calls que o passe real
  // nunca emite, no gate que decide ligar a sombra.
  caixa('material-invisivel').material.visible = false;
  caixa('sem-layer').layers.disableAll();
  // Máscara sem bit efetivo (0,5/'0'/2**32 viram 0 no int32 do
  // teste bitwise do Three) idem: a conferência `mask === 0`
  // contava os três como caster/receiver que o passe nunca emite.
  caixa('mask-fracionaria').layers.mask = 0.5;
  caixa('mask-texto-zero').layers.mask = '0';
  caixa('mask-2-32').layers.mask = 2 ** 32;
  // Com bit efetivo (1,5 -> 1) segue desenhando e contando exato.
  caixa('mask-com-bit').layers.mask = 1.5;
  // Multi-material: só o grupo com material visível desenha (Box =
  // 6 grupos de 6 índices; um grupo invisível sai da conta).
  const multi = caixa('multi', [
    new THREE.MeshStandardMaterial(),
    new THREE.MeshStandardMaterial({ visible: false }),
    new THREE.MeshStandardMaterial(),
    new THREE.MeshStandardMaterial(),
    new THREE.MeshStandardMaterial(),
    new THREE.MeshStandardMaterial(),
  ]);
  assert.equal(multi.geometry.groups.length, 6);
  sombra.seguirJogador([0, 0, 0], [0, 1, 0]);
  const med = sombra.medirCasters();
  assert.equal(med.castersTotal, 3, 'normal + multi + mask com bit');
  assert.equal(med.castersNaCaixa, 3);
  assert.equal(med.drawCallsEstimadas, 1 + 5 + 1, 'grupo invisível fora');
  assert.equal(med.triangulosEstimados, 12 + 10 + 12,
    'triângulos só dos grupos visíveis');
  assert.equal(med.receiversNaCaixa, 3);
  sombra.dispose();
});

test('medirCasters: drawRange parcial não infla a medição', () => {
  const { scene, sombra } = montar();
  const caixa = (nome, material, faixa) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 20, 10), material);
    mesh.name = nome;
    mesh.position.set(0, 10, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.geometry.setDrawRange(faixa[0], faixa[1]);
    scene.add(mesh);
    return mesh;
  };
  // Box = 36 índices/12 tri em 6 grupos de 6. O passe de
  // profundidade respeita o drawRange (renderBufferDirect):
  // contar a geometria inteira inflava o gate "medir antes de
  // ligar" com triângulos que o renderer nunca emite.
  caixa('parcial', new THREE.MeshStandardMaterial(), [0, 6]); // 2 tri
  caixa('multi-parcial',
    Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial()),
    [0, 12]); // 2 grupos cheios = 4 tri
  caixa('vazio', new THREE.MeshStandardMaterial(), [0, 0]); // 0 tri
  sombra.seguirJogador([0, 0, 0], [0, 1, 0]);
  const med = sombra.medirCasters();
  assert.equal(med.triangulosEstimados, 2 + 4 + 0, 'só o trecho desenhado');
  // Chamadas: parcial 1 + multi 3 (2 grupos cheios + o grupo da
  // fronteira, que o renderer emite com drawCount 0) + vazio 1.
  assert.equal(med.drawCallsEstimadas, 1 + 3 + 1);
  assert.equal(med.castersNaCaixa, 3);
  // Contagem não-número não lança nem coage: Symbol/valueOf hostil
  // em drawRange derrubavam marcar/medir com o erro cru, e texto
  // coagia p/ contagem fingida. Vale NaN declarado: marcação pula
  // o mesh e a medição reprova inválida, vizinho são intacto.
  const corrompido = caixa('corrompido', new THREE.MeshStandardMaterial(), [0, 36]);
  corrompido.geometry.drawRange.start = Symbol('inicio');
  const hostil = caixa('hostil', new THREE.MeshStandardMaterial(), [0, 36]);
  hostil.geometry.drawRange.count = {
    valueOf() { throw new Error('boom-count'); },
  };
  const texto = caixa('texto', new THREE.MeshStandardMaterial(), [0, 36]);
  texto.geometry.drawRange.count = '36';
  marcarSombras(scene);
  assert.equal(corrompido.castShadow, false, 'start Symbol não projeta');
  assert.equal(corrompido.receiveShadow, false);
  assert.equal(hostil.castShadow, false, 'count hostil não projeta');
  assert.equal(texto.castShadow, false, 'count texto não coage');
  corrompido.castShadow = true; // marcado antes de corromper
  const medCorrompida = sombra.medirCasters();
  assert.ok(Number.isNaN(medCorrompida.triangulosEstimados),
    'medição com contagem ilegível reprova NaN');
  assert.equal(medCorrompida.orcamento.recomendacao,
    'medir-antes-de-ligar');
  sombra.dispose();
});

test('marcarSombras: grupo shader/BackSide desenhado bloqueia o mesh misto', () => {
  const cena = new THREE.Scene();
  const opaco = () => new THREE.MeshStandardMaterial();
  // Box tem 6 grupos: o grupo 1 usa o shader BackSide. castShadow é
  // do mesh inteiro, então marcar o misto projetaria também esse
  // grupo com o depth material padrão, sólido.
  const misto = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [
    opaco(), new THREE.ShaderMaterial({ side: THREE.BackSide }),
    opaco(), opaco(), opaco(), opaco(),
  ]);
  // Inelegível invisível não é desenhado: não bloqueia o opaco.
  const shaderOculto = new THREE.ShaderMaterial({ side: THREE.BackSide });
  shaderOculto.visible = false;
  const comOculto = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [
    opaco(), shaderOculto, opaco(), opaco(), opaco(), opaco(),
  ]);
  // Inelegível fora dos grupos idem: todos os grupos apontam p/ o
  // material opaco, o shader da lista nunca desenha.
  const geometriaSoOpaco = new THREE.BoxGeometry(1, 1, 1);
  for (const grupo of geometriaSoOpaco.groups) grupo.materialIndex = 0;
  const naoUsado = new THREE.Mesh(geometriaSoOpaco, [
    opaco(), new THREE.ShaderMaterial({ side: THREE.BackSide }),
  ]);
  // visible falsy declarado (0/null/'') também não desenha: o
  // WebGLShadowMap testa material.visible por truthiness, mas o
  // filtro só barrava === false — shader/transparente assim
  // bloqueava o opaco e mesh só com material assim virava caster
  // contado sem emitir fragmento nenhum.
  const shaderOcultoFalsy = new THREE.ShaderMaterial({ side: THREE.BackSide });
  shaderOcultoFalsy.visible = null;
  const comOcultoFalsy = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [
    opaco(), shaderOcultoFalsy, opaco(), opaco(), opaco(), opaco(),
  ]);
  const transparenteOculto = new THREE.MeshStandardMaterial(
    { transparent: true, opacity: 0.5 });
  transparenteOculto.visible = '';
  const comTransparenteOculto = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [
    opaco(), transparenteOculto, opaco(), opaco(), opaco(), opaco(),
  ]);
  const soInvisivel = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), opaco());
  soInvisivel.material.visible = 0;
  // undefined idem (visible deletado/ausente): falsy p/ o
  // WebGLShadowMap, mas o filtro o tratava como desenhado —
  // marcar contava caster/receiver que a medição já excluía.
  const shaderOcultoUndefined = new THREE.ShaderMaterial(
    { side: THREE.BackSide });
  delete shaderOcultoUndefined.visible;
  const comOcultoUndefined = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [
    opaco(), shaderOcultoUndefined, opaco(), opaco(), opaco(), opaco(),
  ]);
  const soInvisivelUndefined = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1), opaco());
  delete soInvisivelUndefined.material.visible;
  cena.add(misto, comOculto, naoUsado,
    comOcultoFalsy, comTransparenteOculto, soInvisivel,
    comOcultoUndefined, soInvisivelUndefined);
  const contagem = marcarSombras(cena);
  assert.equal(misto.castShadow, false, 'grupo shader desenhado não projeta sólido');
  assert.equal(misto.receiveShadow, true, 'grupo opaco segue recebendo');
  assert.equal(comOculto.castShadow, true, 'shader invisível não bloqueia');
  assert.equal(naoUsado.castShadow, true, 'shader fora dos grupos não bloqueia');
  assert.equal(comOcultoFalsy.castShadow, true,
    'shader visible null não bloqueia');
  assert.equal(comTransparenteOculto.castShadow, true,
    'transparente visible vazio não vira só-recebe');
  assert.equal(soInvisivel.castShadow, false,
    'material visible 0 não projeta nem recebe');
  assert.equal(soInvisivel.receiveShadow, false);
  assert.equal(comOcultoUndefined.castShadow, true,
    'shader visible undefined não bloqueia');
  assert.equal(soInvisivelUndefined.castShadow, false,
    'material visible undefined não projeta nem recebe');
  assert.equal(soInvisivelUndefined.receiveShadow, false);
  assert.deepEqual(contagem,
    { casters: 5, receivers: 6, transparentes: 0, ignorados: 3 });
});

test('marcarSombras: grupo vazio/fora do drawRange não bloqueia o opaco', () => {
  // Grupo count 0 ou cortado pelo drawRange não emite fragmento no
  // passe de profundidade: shader/transparentes ali não podem
  // bloquear a projeção do grupo opaco desenhado ao lado.
  const cena = new THREE.Scene();
  const shader = () => new THREE.ShaderMaterial({ side: THREE.BackSide });
  const misto = (inelegivel, faixa = null) => {
    const geometria = new THREE.BoxGeometry(1, 1, 1); // 6 grupos de 6
    if (faixa) geometria.setDrawRange(faixa[0], faixa[1]);
    const mesh = new THREE.Mesh(geometria, [
      new THREE.MeshStandardMaterial(), inelegivel,
      new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial(),
      new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial(),
    ]);
    cena.add(mesh);
    return mesh;
  };
  const grupoVazio = misto(shader());
  grupoVazio.geometry.groups[1].count = 0;
  const foraDaFaixa = misto(shader(), [0, 6]); // só o grupo 0 desenha
  const transparenteVazio = misto(
    new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 }));
  transparenteVazio.geometry.groups[1].count = 0;
  // Material único com drawRange vazio: nada desenha, nada projeta.
  const vazio = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial());
  vazio.geometry.setDrawRange(0, 0);
  cena.add(vazio);
  const contagem = marcarSombras(cena);
  assert.equal(grupoVazio.castShadow, true, 'shader em grupo count 0 não bloqueia');
  assert.equal(foraDaFaixa.castShadow, true, 'shader fora do drawRange não bloqueia');
  assert.equal(transparenteVazio.castShadow, true,
    'transparente em grupo count 0 não vira só-recebe');
  assert.equal(vazio.castShadow, false, 'drawRange vazio não projeta');
  assert.equal(vazio.receiveShadow, false, 'drawRange vazio não recebe');
  assert.deepEqual(contagem,
    { casters: 3, receivers: 3, transparentes: 0, ignorados: 1 });
});

test('marcarSombras: objeto invisível/sem layer não projeta nem conta', () => {
  // O passe de profundidade retorna cedo em visible === false
  // (subárvore inteira) e layers.mask = 0 não passa no teste de
  // layers de câmera nenhuma — mas marcarSombras marcava/contava
  // os dois como caster/receiver, divergindo da medição.
  const cena = new THREE.Scene();
  const caixa = () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };
  const visivel = caixa();
  const oculto = caixa();
  oculto.visible = false;
  const grupoOculto = new THREE.Group();
  grupoOculto.visible = false;
  const filhoOculto = caixa();
  grupoOculto.add(filhoOculto);
  const semLayer = caixa();
  semLayer.layers.disableAll();
  // Máscara sem bit efetivo idem (0,5/'0'/NaN/null/2**32 -> 0 no
  // int32 do teste bitwise): marcava caster/receiver contado.
  const masksSemBit = [0.5, '0', NaN, null, 2 ** 32].map((mask) => {
    const mesh = caixa();
    mesh.layers.mask = mask;
    return mesh;
  });
  const maskComBit = caixa();
  maskComBit.layers.mask = 1.5; // -> 1: desenha, segue projetando
  cena.add(visivel, oculto, grupoOculto, semLayer, maskComBit,
    ...masksSemBit);
  assert.deepEqual(marcarSombras(cena),
    { casters: 2, receivers: 2, transparentes: 0, ignorados: 8 });
  assert.equal(visivel.castShadow, true, 'visível segue projetando');
  assert.equal(maskComBit.castShadow, true, 'mask com bit projeta');
  for (const mesh of [oculto, filhoOculto, semLayer, ...masksSemBit]) {
    assert.equal(mesh.castShadow, false, 'não desenhado não projeta');
    assert.equal(mesh.receiveShadow, false, 'não desenhado não recebe');
  }
});

test('instâncias vazias não projetam nem inflam; geometria instanciada multiplica', () => {
  // Regressão: InstancedMesh count 0/-5/NaN/0,5 não emite instância
  // no primcount, mas era marcado caster/receiver e a medição
  // contava 1 call (triângulos -60/NaN/6); geometria instanciada
  // com instanceCount=50 contava 1 instância (12 tri em vez de 600).
  const medir = (mesh) => {
    const { scene, sombra } = montar();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    sombra.seguirJogador([0, 0, 0], [0, 1, 0]);
    return sombra.medirCasters();
  };
  for (const count of [0, -5, NaN, 0.5]) {
    const inst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial(), 50);
    inst.count = count;
    const med = medir(inst);
    assert.equal(med.castersNaCaixa + med.drawCallsEstimadas
      + med.triangulosEstimados + med.instanciasNaCaixa
      + med.receiversNaCaixa, 0, `count=${String(count)}`);
    const cena = new THREE.Scene();
    cena.add(inst);
    assert.deepEqual(marcarSombras(cena),
      { casters: 0, receivers: 0, transparentes: 0, ignorados: 1 });
    assert.equal(inst.castShadow, false);
    assert.equal(inst.receiveShadow, false);
  }
  const geoInstanciada = (instanceCount, comAtributo = false) => {
    const caixa = new THREE.BoxGeometry(2, 2, 2);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = caixa.index;
    geo.attributes.position = caixa.attributes.position;
    geo.instanceCount = instanceCount;
    if (comAtributo) {
      geo.setAttribute('deslocamento',
        new THREE.InstancedBufferAttribute(new Float32Array(50 * 3), 3));
    }
    return new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  };
  for (const instanceCount of [0, 0.5]) {
    const med = medir(geoInstanciada(instanceCount));
    assert.equal(med.castersNaCaixa + med.drawCallsEstimadas
      + med.triangulosEstimados + med.receiversNaCaixa, 0,
    `instanceCount=${instanceCount}`);
  }
  // Box = 12 tri; 50 instâncias = 600, 1 call só.
  for (const mesh of [geoInstanciada(50), geoInstanciada(Infinity, true)]) {
    const med = medir(mesh);
    assert.equal(med.drawCallsEstimadas, 1);
    assert.equal(med.instanciasNaCaixa, 50);
    assert.equal(med.triangulosEstimados, 600);
    assert.equal(med.maiores[0].instanciado, true);
  }
  // Primcount efetivo GLsizei (conversão int32, régua da fachada):
  // count 2^31/2^32 não desenha instância nenhuma, mas era marcado
  // caster e a medição contava bilhões de triângulos no gate;
  // 2^32+1 desenha só a primeira. '2'/true desenham 2/1.
  for (const count of [2 ** 31, 2 ** 32]) {
    const inst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial(), 50);
    inst.count = count;
    const med = medir(inst);
    assert.equal(med.castersNaCaixa + med.drawCallsEstimadas
      + med.triangulosEstimados + med.instanciasNaCaixa
      + med.receiversNaCaixa, 0, `count=${count}`);
    const cena = new THREE.Scene();
    cena.add(inst);
    assert.deepEqual(marcarSombras(cena),
      { casters: 0, receivers: 0, transparentes: 0, ignorados: 1 });
  }
  for (const [count, instancias] of [[2 ** 32 + 1, 1], ['2', 2], [true, 1]]) {
    const inst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial(), 50);
    inst.count = count;
    const med = medir(inst);
    assert.equal(med.instanciasNaCaixa, instancias, `count=${String(count)}`);
    assert.equal(med.triangulosEstimados, 12 * instancias);
    assert.equal(med.drawCallsEstimadas, 1);
  }
  // Geometria instanciada idem: instanceCount fora da faixa do
  // GLsizei segue a mesma conversão depois do teto de atributo.
  for (const [instanceCount, instancias] of [[2 ** 31, 0], [2 ** 32 + 1, 1]]) {
    const med = medir(geoInstanciada(instanceCount));
    assert.equal(med.instanciasNaCaixa, instancias,
      `instanceCount=${instanceCount}`);
    assert.equal(med.triangulosEstimados, 12 * instancias);
  }
});

test('config/opções null caem no padrão declarado (não lançam)', () => {
  assert.equal(opacidadeSombraFalsa(0.5, null), 0.5);
  assert.deepEqual(ancorarCaixa([10, 0, 0], solDia, null),
    ancorarCaixa([10, 0, 0], solDia));
  // Config crua parcial ganha defaults em vez de texel undefined.
  assert.equal(ancorarCaixa([10, 0, 0], solDia, { tamanhoCaixa: 100 }).texel,
    configSombra({ tamanhoCaixa: 100 }).texel);
  assert.equal(esferaNaCaixaSombra([0, 0, 0], 5, [0, 0, 0], solDia, null),
    esferaNaCaixaSombra([0, 0, 0], 5, [0, 0, 0], solDia));
  assert.equal(chaveConfigSombra(null), chaveConfigSombra(configSombra()));
  // Derivado forjado não contorna o SSOT: texel absurdo ancorava em
  // NaN/origem e meiaCaixa absurda contava caster a 40 km na caixa.
  assert.deepEqual(ancorarCaixa([10, 5, -3], solDia, { texel: 1e-308 }),
    ancorarCaixa([10, 5, -3], solDia));
  assert.deepEqual(ancorarCaixa([10, 5, -3], solDia, { texel: 1e308 }),
    ancorarCaixa([10, 5, -3], solDia));
  assert.equal(esferaNaCaixaSombra([40000, 0, 0], 1, [0, 0, 0], [0, 1, 0],
    { meiaCaixa: 1e308, perto: -1e308, longe: 1e308, distanciaLuz: 220 }), false);
  // Medição fail-closed: derivado incoerente reprova até no centro.
  assert.equal(esferaNaCaixaSombra([0, 0, 0], 5, [0, 0, 0], [0, 1, 0],
    { meiaCaixa: 1e308, perto: -1e308, longe: 1e308, distanciaLuz: 220 }), false);
  assert.equal(esferaNaCaixaSombra([0, 0, 0], 5, [0, 0, 0], [0, 1, 0],
    { tamanhoCaixa: 100 }), true);
  // bias/normalBias mudam o passe: chave diferente redesenha.
  const antes = { centro: [0, 0, 0], direcaoSol: [0, 1, 0],
    chaveConfig: chaveConfigSombra({ bias: -0.01, normalBias: 0 }) };
  const depois = { ...antes,
    chaveConfig: chaveConfigSombra({ bias: 0.01, normalBias: 1 }) };
  assert.deepEqual(decidirAtualizacaoSombra(antes, depois),
    { redesenhar: true, motivos: ['config-mudou'] });
  assert.throws(() => criarSombraSol(null), /scene obrigatoria/);
});

test('getter hostil nas opções da sombra vale o padrão do campo', () => {
  const hostil = (chave, extra = {}) => Object.defineProperty(
    { ...extra }, chave, { get() { throw new Error('boom'); } });
  const c = configSombra(hostil('mapa', { tamanhoCaixa: 200 }));
  assert.equal(c.tamanhoCaixa, 200, 'campo são ao lado preservado');
  assert.equal(c.mapa, 1024, 'mapa ilegível vale o padrão');
  assert.equal(opacidadeSombraFalsa(0.5,
    hostil('cobertura', { sombraRealAtiva: true })), 0.2);
  assert.equal(avaliarOrcamentoSombra(
    { drawCallsEstimadas: 10, triangulosEstimados: 10 },
    hostil('drawCalls')).recomendacao, 'ligar', 'teto ilegível vale o padrão');
  assert.deepEqual(avaliarOrcamentoSombra(
    hostil('drawCallsEstimadas', { triangulosEstimados: 10 })).excedeu,
  ['medicao-invalida'], 'medição ilegível nunca recomenda ligar');
  assert.deepEqual(decidirAtualizacaoSombra(
    { centro: [0, 0, 0], direcaoSol: [0, 1, 0] },
    hostil('centro', { direcaoSol: [0, 1, 0] })),
  { redesenhar: true, motivos: ['dados-invalidos'] });
  assert.equal(esferaNaCaixaSombra([0, 0, 0], 5, [0, 0, 0], [0, 1, 0],
    hostil('meiaCaixa')), false, 'derivado ilegível reprova como incoerente');
  let leituras = 0;
  const mutante = { tamanhoCaixa: 200,
    get mapa() { leituras++; return leituras === 1 ? 2048 : 256; } };
  assert.equal(configSombra(mutante).mapa, 2048);
  assert.equal(leituras, 1, 'opção mutante lida uma vez');
  const scene = new THREE.Scene();
  const luzSol = new THREE.DirectionalLight();
  scene.add(luzSol);
  const sombra = criarSombraSol(hostil('habilitada', { scene, luzSol }));
  assert.equal(sombra.snapshot().enabled, false,
    'habilitada ilegível nasce desligada declarada');
  sombra.dispose();
  // Métodos: getter hostil nas opções derrubava o frame/medição,
  // apagando o campo são ao lado — ilegível vale o padrão do campo.
  const sombra2 = criarSombraSol({ scene: new THREE.Scene(),
    luzSol: new THREE.DirectionalLight() });
  sombra2.seguirJogador([0, 0, 0], [0, 1, 0]);
  const decisao = sombra2.seguirJogador([0, 0, 0], [0, 1, 0],
    hostil('castersMoveis', { castersSujos: true }));
  assert.deepEqual(decisao.motivos, ['casters-sujos'],
    'móveis ilegível vale false, sujos são segue forçando redesenho');
  const medicao = sombra2.medirCasters(undefined,
    hostil('posicao', { direcaoSol: [0, 1, 0] }));
  assert.deepEqual(medicao.centroCaixa, [0, 0, 0],
    'posição ilegível mede no centro vigente, sem lançar');
  let leiturasMoveis = 0;
  const mutanteMoveis = { castersSujos: false,
    get castersMoveis() { leiturasMoveis++; return leiturasMoveis === 1; } };
  assert.deepEqual(sombra2.seguirJogador([0, 0, 0], [0, 1, 0],
    mutanteMoveis).motivos, ['casters-moveis']);
  assert.equal(leiturasMoveis, 1, 'opção mutante lida uma vez');
  sombra2.dispose();
});

test('índice hostil/mutante/revogado no vetor degrada declarado', () => {
  const hostilIdx = (arr, i) => Object.defineProperty(arr, i,
    { get() { throw new Error('boom'); } });
  assert.deepEqual(baseLuz(hostilIdx([0, 1, 0], 1)).sol, [0, 1, 0],
    'sol ilegível vale o padrão vertical');
  assert.deepEqual(ancorarCaixa(hostilIdx([10, 0, 10], 0), [0, 1, 0]),
    ancorarCaixa([0, 0, 10], [0, 1, 0]),
    'coordenada ilegível vale 0, sãs ao lado preservadas');
  assert.deepEqual(ancorarCaixa([10, 0, 10], hostilIdx([0, 1, 0], 2)),
    ancorarCaixa([10, 0, 10], [0, 1, 0]));
  assert.equal(esferaNaCaixaSombra(hostilIdx([0, 0, 0], 0), 5,
    [0, 0, 0], [0, 1, 0]), false);
  assert.equal(esferaNaCaixaSombra([0, 0, 0], 5,
    hostilIdx([0, 0, 0], 1), [0, 1, 0]), false);
  assert.deepEqual(decidirAtualizacaoSombra(
    { centro: [0, 0, 0], direcaoSol: [0, 1, 0] },
    { centro: hostilIdx([0, 0, 0], 0), direcaoSol: [0, 1, 0] }),
  { redesenhar: true, motivos: ['dados-invalidos'] });
  let leiturasSol = 0;
  const solMutante = [0, 1, 0];
  Object.defineProperty(solMutante, 0,
    { get() { leiturasSol++; return leiturasSol === 1 ? 0 : 1e308; } });
  assert.deepEqual(baseLuz(solMutante).sol, [0, 1, 0],
    'mutante publica o vetor conferido');
  assert.equal(leiturasSol, 1, 'índice mutante lido uma vez');
  let leiturasPos = 0;
  const posMutante = [10, 0, 10];
  Object.defineProperty(posMutante, 0,
    { get() { leiturasPos++; return leiturasPos === 1 ? 10 : 99999; } });
  assert.deepEqual(ancorarCaixa(posMutante, [0, 1, 0]),
    ancorarCaixa([10, 0, 10], [0, 1, 0]),
    'âncora não passa do teto pela releitura');
  assert.equal(leiturasPos, 1);
  const revogado = Proxy.revocable([0, 1, 0], {});
  revogado.revoke();
  assert.deepEqual(baseLuz(revogado.proxy).sol, [0, 1, 0]);
  assert.deepEqual(ancorarCaixa(revogado.proxy, [0, 1, 0]),
    ancorarCaixa([0, 0, 0], [0, 1, 0]));
});

test('cena/posição hostil ou congelada degrada declarada no adaptador', () => {
  const hostil = (objeto, chave) => Object.defineProperty(objeto, chave,
    { get() { throw new Error('boom'); } });
  const geometria = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshBasicMaterial();
  // Marcar: congelado/material/visible hostis contam ignorados e o
  // vizinho são projeta/recebe exato, sem derrubar a marcação.
  for (const preparar of [
    (mesh) => Object.freeze(mesh),
    (mesh) => hostil(mesh, 'material'),
    (mesh) => hostil(mesh, 'visible'),
  ]) {
    const cena = new THREE.Scene();
    const quebrado = new THREE.Mesh(geometria, material);
    const sao = new THREE.Mesh(geometria, material);
    cena.add(quebrado, sao);
    preparar(quebrado);
    assert.deepEqual(marcarSombras(cena),
      { casters: 1, receivers: 1, transparentes: 0, ignorados: 1 });
    assert.equal(sao.castShadow, true);
    assert.equal(sao.receiveShadow, true);
  }
  assert.deepEqual(marcarSombras(hostil({ isMesh: false }, 'children')),
    { casters: 0, receivers: 0, transparentes: 0, ignorados: 0 });
  assert.deepEqual(marcarSombras(null),
    { casters: 0, receivers: 0, transparentes: 0, ignorados: 0 });
  // Children esparso gigante: fotografar buraco a buraco travava a
  // marcação por segundos; acima do teto a lista vale ilegível
  // inteira (nem o mesh são do índice 0 finge cobertura) e a
  // medição reprova inválida em vez de subcontar calada.
  const filhosGigantes = [new THREE.Mesh(geometria, material)];
  filhosGigantes.length = 50_000_000;
  assert.deepEqual(
    marcarSombras({ isMesh: false, visible: true, children: filhosGigantes }),
    { casters: 0, receivers: 0, transparentes: 0, ignorados: 0 });
  // Cadeia profunda sem ciclo: a recursão estourava a pilha com
  // RangeError escapando da marcação/medição inteiras (o ciclo já
  // era barrado pelos vistos, a profundidade não) — pilha
  // explícita, mesma régua do percorrerCeu, e o mesh são no fundo
  // marca/conta exato.
  const cadeiaProfunda = (folha) => {
    const raiz = { isMesh: false, visible: true, children: [] };
    let atual = raiz;
    for (let i = 0; i < 30_000; i++) {
      const no = { isMesh: false, visible: true, children: [] };
      atual.children.push(no);
      atual = no;
    }
    atual.children.push(folha);
    return raiz;
  };
  const folhaProfunda = new THREE.Mesh(geometria, material);
  const cenaProfunda = cadeiaProfunda(folhaProfunda);
  assert.deepEqual(marcarSombras(cenaProfunda),
    { casters: 1, receivers: 1, transparentes: 0, ignorados: 0 },
    'cadeia profunda marca o mesh do fundo sem estourar a pilha');
  assert.equal(folhaProfunda.castShadow, true);
  // Seguir: coordenada hostil vale 0 naquela coordenada, direção
  // ilegível vale o sol vertical e mutante é lido uma vez.
  const scene = new THREE.Scene();
  const luzSol = new THREE.DirectionalLight();
  scene.add(luzSol);
  const sombra = criarSombraSol({ scene, luzSol });
  assert.deepEqual(
    sombra.seguirJogador(hostil({ y: 0, z: 0 }, 'x'), [0, 1, 0]).centro,
    [0, 0, 0]);
  sombra.seguirJogador([0, 0, 0], hostil([0, 1, 0], '1'));
  assert.deepEqual(luzSol.position.toArray(), [0, 220, 0],
    'direção ilegível não envenena a luz');
  let leituras = 0;
  const posicaoMutante = { y: 0, z: 0 };
  Object.defineProperty(posicaoMutante, 'x',
    { get() { leituras++; return leituras === 1 ? 10 : 99999; } });
  const centroMutante = sombra.seguirJogador(posicaoMutante, [0, 1, 0]).centro;
  assert.ok(Math.abs(centroMutante[0]) < 20,
    'âncora usa a coordenada conferida, não a releitura');
  assert.equal(leituras, 1, 'coordenada mutante lida uma vez');
  // Medir: raiz nula/material hostil é medição inválida declarada
  // (nunca custo zero que recomenda ligar) e nome circular vira
  // '(sem nome)' serializável.
  const medicaoNula = sombra.medirCasters(null);
  assert.ok(Number.isNaN(medicaoNula.drawCallsEstimadas));
  assert.equal(medicaoNula.orcamento.recomendacao, 'medir-antes-de-ligar');
  const medicaoGigante = sombra.medirCasters(
    { isMesh: false, visible: true, children: filhosGigantes },
    { posicao: [0, 0, 0], direcaoSol: [0, 1, 0] });
  assert.ok(Number.isNaN(medicaoGigante.drawCallsEstimadas),
    'children acima do teto reprova a medição, não subconta');
  assert.equal(medicaoGigante.orcamento.recomendacao,
    'medir-antes-de-ligar');
  const medicaoProfunda = sombra.medirCasters(cenaProfunda,
    { posicao: [0, 0, 0], direcaoSol: [0, 1, 0] });
  assert.equal(medicaoProfunda.drawCallsEstimadas, 1,
    'cadeia profunda mede o caster do fundo sem estourar a pilha');
  const cenaHostil = new THREE.Scene();
  const meshHostil = new THREE.Mesh(geometria, material);
  meshHostil.castShadow = true;
  cenaHostil.add(meshHostil);
  hostil(meshHostil, 'material');
  const medicaoHostil = sombra.medirCasters(cenaHostil,
    { posicao: [0, 0, 0], direcaoSol: [0, 1, 0] });
  assert.ok(Number.isNaN(medicaoHostil.triangulosEstimados));
  assert.equal(medicaoHostil.orcamento.recomendacao, 'medir-antes-de-ligar');
  const cenaNome = new THREE.Scene();
  const meshNome = new THREE.Mesh(geometria, material);
  meshNome.castShadow = true;
  const circular = {};
  circular.eu = circular;
  meshNome.name = circular;
  cenaNome.add(meshNome);
  const medicaoNome = sombra.medirCasters(cenaNome,
    { posicao: [0, 0, 0], direcaoSol: [0, 1, 0] });
  assert.equal(medicaoNome.maiores[0].nome, '(sem nome)');
  assert.doesNotThrow(() => JSON.stringify(medicaoNome));
  // Nome gigante não incha a medição: teto de 160 do diagnóstico.
  meshNome.name = 'x'.repeat(100000);
  const medicaoNomeGigante = sombra.medirCasters(cenaNome,
    { posicao: [0, 0, 0], direcaoSol: [0, 1, 0] });
  assert.equal(medicaoNomeGigante.maiores[0].nome.length, 160);
  assert.ok(JSON.stringify(medicaoNomeGigante).length < 2000);
  // Ciclo/filho compartilhado em children forjado: marcar contava
  // o mesh 2× e ciclo derrubava marcar/medir/recompilar com
  // RangeError. Revisita vale já marcada; na medição é subárvore
  // sem prova (inválida declarada, nunca custo fingido).
  const cenaCiclo = new THREE.Scene();
  const grupoCiclo = new THREE.Group();
  const meshCiclo = new THREE.Mesh(geometria, material);
  grupoCiclo.add(meshCiclo);
  grupoCiclo.children.push(grupoCiclo);
  cenaCiclo.add(grupoCiclo);
  assert.deepEqual(marcarSombras(cenaCiclo),
    { casters: 1, receivers: 1, transparentes: 0, ignorados: 0 });
  const medicaoCiclo = sombra.medirCasters(cenaCiclo,
    { posicao: [0, 0, 0], direcaoSol: [0, 1, 0] });
  assert.ok(Number.isNaN(medicaoCiclo.drawCallsEstimadas));
  assert.equal(medicaoCiclo.orcamento.recomendacao,
    'medir-antes-de-ligar');
  const cenaDag = new THREE.Scene();
  const g1 = new THREE.Group();
  const g2 = new THREE.Group();
  const meshDag = new THREE.Mesh(geometria, material);
  g1.add(meshDag);
  g2.children.push(meshDag);
  cenaDag.add(g1, g2);
  assert.deepEqual(marcarSombras(cenaDag),
    { casters: 1, receivers: 1, transparentes: 0, ignorados: 0 });
  // Recompilar materiais (definirHabilitada) sobre cena com ciclo
  // também não derruba a troca.
  const cenaRecompila = new THREE.Scene();
  const luzRecompila = new THREE.DirectionalLight();
  const grupoRecompila = new THREE.Group();
  grupoRecompila.children.push(grupoRecompila);
  cenaRecompila.add(luzRecompila, grupoRecompila);
  const sombraRecompila = criarSombraSol({
    scene: cenaRecompila, luzSol: luzRecompila,
    renderer: { shadowMap: { enabled: false, autoUpdate: true, type: null, needsUpdate: false } },
  });
  assert.equal(sombraRecompila.definirHabilitada(true), true);
  sombraRecompila.dispose();
  sombra.dispose();
});

test('escrita congelada/hostil no ciclo de vida não finge estado', () => {
  // Renderer congelado: ligar lançava com ativa já true e
  // castShadow ligado sem shadowMap; agora segue desligada exata.
  const congelado = montar();
  Object.freeze(congelado.renderer.shadowMap);
  assert.equal(congelado.sombra.definirHabilitada(true), false);
  assert.equal(congelado.sombra.habilitada(), false);
  assert.equal(congelado.luzSol.castShadow, false);
  congelado.sombra.dispose();
  // Luz congelada: idem, renderer intocado.
  const luzCongelada = montar();
  Object.freeze(luzCongelada.luzSol);
  assert.equal(luzCongelada.sombra.definirHabilitada(true), false);
  assert.deepEqual(luzCongelada.renderer.shadowMap,
    { enabled: false, autoUpdate: true, type: null, needsUpdate: false });
  luzCongelada.sombra.dispose();
  // mapSize congelado: config não vira 2048 com o mapa velho.
  const mapaCongelado = montar();
  Object.freeze(mapaCongelado.luzSol.shadow.mapSize);
  assert.equal(mapaCongelado.sombra.aplicarMapaSombra(2048), 1024);
  assert.equal(mapaCongelado.sombra.config.mapa, 1024);
  assert.equal(mapaCongelado.sombra.snapshot().mapa, 1024);
  mapaCongelado.sombra.dispose();
  // Dispose do mapa que lança não segura a troca nem o dispose.
  const mapaQueLanca = montar();
  mapaQueLanca.luzSol.shadow.map = {
    dispose() { throw new Error('boom'); },
  };
  assert.equal(mapaQueLanca.sombra.aplicarMapaSombra(2048), 2048);
  assert.equal(mapaQueLanca.luzSol.shadow.map, null);
  mapaQueLanca.luzSol.shadow.map = {
    dispose() { throw new Error('boom'); },
  };
  mapaQueLanca.sombra.dispose();
  assert.equal(mapaQueLanca.luzSol.target.parent, null,
    'dispose segue até tirar o target da cena');
  // Câmera congelada no dispose: o resto restaura e segue terminal.
  const cameraCongelada = montar();
  cameraCongelada.sombra.definirHabilitada(true);
  Object.freeze(cameraCongelada.luzSol.shadow.camera);
  cameraCongelada.sombra.dispose();
  assert.equal(cameraCongelada.sombra.habilitada(), false);
  assert.equal(cameraCongelada.renderer.shadowMap.enabled, false);
  assert.equal(cameraCongelada.luzSol.target.parent, null);
  assert.equal(cameraCongelada.sombra.definirHabilitada(true), false);
});

test('internos hostis/congelados na criação reprovam nomeados', () => {
  const hostil = (objeto, chave) => Object.defineProperty(objeto, chave,
    { get() { throw new Error('boom'); } });
  const montarCru = (preparar) => {
    const scene = new THREE.Scene();
    const luzSol = new THREE.DirectionalLight();
    scene.add(luzSol);
    preparar(scene, luzSol);
    return () => criarSombraSol({ scene, luzSol });
  };
  assert.throws(montarCru((scene) => hostil(scene, 'add')),
    /scene obrigatoria/);
  for (const preparar of [
    (_scene, luz) => hostil(luz, 'shadow'),
    (_scene, luz) => hostil(luz.shadow, 'mapSize'),
    (_scene, luz) => hostil(luz.shadow, 'camera'),
    (_scene, luz) => hostil(luz, 'target'),
    (_scene, luz) => hostil(luz, 'castShadow'),
  ]) {
    assert.throws(montarCru(preparar), /luzSol\.shadow ilegivel/);
  }
  for (const preparar of [
    (_scene, luz) => Object.freeze(luz.shadow.mapSize),
    (_scene, luz) => Object.freeze(luz.shadow.camera),
  ]) {
    assert.throws(montarCru(preparar), /luzSol\.shadow nao configuravel/);
  }
  // Sem prova de configuração, o anterior volta e o target não
  // entra na cena: nada meio-configurado fingindo caixa pronta.
  const scene = new THREE.Scene();
  const luzSol = new THREE.DirectionalLight();
  scene.add(luzSol);
  luzSol.shadow.mapSize.set(512, 512);
  luzSol.shadow.bias = -0.001;
  Object.freeze(luzSol.shadow.camera);
  assert.throws(() => criarSombraSol({ scene, luzSol }),
    /luzSol\.shadow nao configuravel/);
  assert.equal(luzSol.shadow.mapSize.x, 512);
  assert.equal(luzSol.shadow.bias, -0.001);
  assert.equal(luzSol.target.parent, null);
});

test('seguirJogador com luz/target hostil ou congelado não derruba o frame', () => {
  const hostil = (objeto, chave) => Object.defineProperty(objeto, chave,
    { get() { throw new Error('boom'); } });
  for (const preparar of [
    (luz) => hostil(luz.target, 'position'),
    (luz) => hostil(luz, 'target'),
    (luz) => { luz.position.set = () => { throw new Error('boom'); }; },
    (luz) => { luz.target.updateMatrixWorld = () => { throw new Error('boom'); }; },
    (luz) => Object.freeze(luz.position),
    // set que finge gravar: sem prova por releitura, não ancora.
    (luz) => { luz.target.position.set = () => {}; },
  ]) {
    const { luzSol, sombra } = montar();
    preparar(luzSol);
    const r = sombra.seguirJogador([30, 8, -40], solDia);
    assert.equal(r.redesenhar, false);
    assert.deepEqual(r.motivos, ['luz-ilegivel']);
    assert.equal(sombra.snapshot().redesenhos, 0,
      'sem ancoragem provada, nenhum redesenho fingido');
    sombra.dispose();
  }
  // São ao lado segue exato: ancora, redesenha na primeira e
  // reaproveita parado, como antes da régua.
  const { luzSol, sombra } = montar();
  const r = sombra.seguirJogador([0, 0, 0], solDia);
  assert.equal(r.redesenhar, true);
  assert.deepEqual(luzSol.target.position.toArray(), r.centro);
  assert.equal(sombra.seguirJogador([0, 0, 0], solDia).redesenhar, false);
  sombra.dispose();
});

console.log(`test-sombra-sol: ${passed} testes ok`);
