// Teste do adaptador Three.js do céu Preetham (headless, sem WebGL:
// construir Scene/Sky/luzes em Node não abre contexto). Prova que o
// estado do núcleo puro chega igual em uniforms, luz, fog e exposição
// — um sol só (antídoto dos três sóis divergentes).
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { estadoCeu } from '../src/ceu-core.mjs';
import {
  NOME_CEU_PREETHAM, criarCeuThree, criarFogDirecional, escalaDomoParaFar,
  normalizarTamanhoIBL, ocultarCeuLegado, criarHookFogSetorCeu,
} from '../src/ceu-three.mjs';
import { createVisualLife } from '../src/visualLife.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (valor, esperado, tol, rotulo) =>
  assert.ok(Math.abs(valor - esperado) <= tol, `${rotulo}: ${valor} vs ${esperado}±${tol}`);

function montar(opcoes = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xbdd5e0);
  scene.fog = new THREE.Fog(0xbdd5e0, 170, 650);
  const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.08, 1100);
  const renderer = { toneMappingExposure: 1 };
  const luzSol = new THREE.DirectionalLight(0xfff0d5, 2.8);
  luzSol.position.set(-80, 200, -100); // sol antigo do main (noroeste)
  const luzHemisferio = new THREE.HemisphereLight(0xd6ebff, 0x726954, 2.5);
  scene.add(luzSol, luzHemisferio);
  const ceu = criarCeuThree({
    scene, renderer, camera, luzSol, luzHemisferio, ...opcoes,
  });
  return { scene, camera, renderer, luzSol, luzHemisferio, ceu };
}

test('domo Sky entra na cena com escala dentro do far', () => {
  const { scene, ceu } = montar();
  assert.equal(ceu.objeto.name, NOME_CEU_PREETHAM);
  assert.equal(ceu.objeto.isSky, true);
  assert.ok(scene.children.includes(ceu.objeto));
  assert.equal(ceu.objeto.scale.x, 1000);
  assert.ok(ceu.objeto.scale.x * 0.866 < 1100, 'canto do domo dentro do far');
  assert.equal(ceu.objeto.frustumCulled, false);
  assert.equal(escalaDomoParaFar(400), 420);
  assert.equal(escalaDomoParaFar(Number.NaN), 1000);
});

test('uniforms do Sky = estado do núcleo (um sol só)', () => {
  const { ceu } = montar({ clima: 'crepusculo' });
  const esperado = estadoCeu({ clima: 'crepusculo' });
  const u = ceu.objeto.material.uniforms;
  assert.equal(u.turbidity.value, esperado.turbidity);
  assert.equal(u.rayleigh.value, esperado.rayleigh);
  assert.equal(u.mieCoefficient.value, esperado.mieCoefficient);
  assert.equal(u.mieDirectionalG.value, esperado.mieDirectionalG);
  perto(u.sunPosition.value.x, esperado.direcaoSol[0], 1e-12, 'sunPosition.x');
  perto(u.sunPosition.value.y, esperado.direcaoSol[1], 1e-12, 'sunPosition.y');
  perto(u.sunPosition.value.z, esperado.direcaoSol[2], 1e-12, 'sunPosition.z');
});

test('luz direcional aponta do mesmo vetor do domo', () => {
  const { ceu, luzSol, luzHemisferio, renderer } = montar();
  const estado = ceu.estado();
  const dirLuz = luzSol.position.clone().normalize();
  perto(dirLuz.x, estado.direcaoSol[0], 1e-9, 'luz.x');
  perto(dirLuz.y, estado.direcaoSol[1], 1e-9, 'luz.y');
  perto(dirLuz.z, estado.direcaoSol[2], 1e-9, 'luz.z');
  assert.equal(luzSol.intensity, estado.intensidadeSol);
  assert.equal(luzSol.color.getHex(), estado.corSol);
  assert.equal(luzHemisferio.intensity, estado.intensidadeHemi);
  assert.equal(luzHemisferio.groundColor.getHex(), 0x726954, 'ground do hemi intacto');
  assert.equal(renderer.toneMappingExposure, estado.exposicao);
});

test('fog e fundo seguem o estado (sem costura domo×fog)', () => {
  const { scene, ceu } = montar({ clima: 'nevoa' });
  const estado = ceu.estado();
  assert.equal(scene.fog.color.getHex(), estado.corFog);
  assert.equal(scene.fog.near, estado.fogNear);
  assert.equal(scene.fog.far, estado.fogFar);
  assert.equal(scene.background.getHex(), estado.corHorizonte);
});

test('definirClima/definirHora reaplicam tudo do núcleo', () => {
  const { scene, ceu, luzSol } = montar();
  ceu.definirClima('chuva');
  assert.equal(ceu.estado().clima, 'chuva');
  assert.equal(scene.fog.far, 620);
  assert.ok(luzSol.intensity < 1, 'sol velado na chuva');
  ceu.definirHora(17.5, { clima: 'dia' });
  perto(ceu.estado().elevacaoDeg, 5.3, 1.5, 'elevacao 17h30');
  assert.ok(ceu.objeto.material.uniforms.sunPosition.value.x < -0.85,
    'disco do Sky sobre a Baia a oeste');
  // C6: trocar clima sem hora preserva a hora viva (não volta ao preset).
  ceu.definirClima('chuva');
  assert.equal(ceu.estado().hora, 17.5, 'definirClima preserva hora');
  ceu.definirClima('dia', { hora: 9 });
  assert.equal(ceu.estado().hora, 9, 'hora explícita vence');
});

test('atualizar segue a câmera (sem parallax/clipping)', () => {
  const { camera, ceu } = montar();
  camera.position.set(300, 40, -520);
  ceu.atualizar();
  assert.deepEqual(ceu.objeto.position.toArray(), [300, 40, -520]);
  ceu.atualizar({ position: { x: -10, y: 2, z: 33 } });
  assert.deepEqual(ceu.objeto.position.toArray(), [-10, 2, 33]);
  // Câmera quebrada num quadro não envenena o domo: NaN/undefined/
  // string e finito absurdo mantêm a última posição sã.
  ceu.atualizar({ position: { x: Number.NaN, y: undefined, z: '5' } });
  assert.deepEqual(ceu.objeto.position.toArray(), [-10, 2, 33],
    'posicao quebrada nao move o domo');
  ceu.atualizar({ position: { x: 1e308, y: 1e308, z: -1e308 } });
  assert.deepEqual(ceu.objeto.position.toArray(), [-10, 2, 33],
    'posicao absurda nao move o domo');
  ceu.atualizar({ position: { x: 50000, y: 5000, z: -50000 } });
  assert.deepEqual(ceu.objeto.position.toArray(), [50000, 5000, -50000],
    'teto exato segue valendo');
});

test('ocultarCeuLegado esconde gradiente+disco, poupa o resto', () => {
  const scene = new THREE.Scene();
  const gradiente = new THREE.Mesh(); gradiente.name = 'ceu-gradiente';
  const disco = new THREE.Mesh(); disco.name = 'sol-disco';
  const nuvens = new THREE.Mesh(); nuvens.name = 'nuvens-instanciadas';
  const grupo = new THREE.Group(); grupo.name = 'vida-visual';
  grupo.add(gradiente, disco, nuvens);
  scene.add(grupo);
  assert.equal(ocultarCeuLegado(scene), 2);
  assert.equal(gradiente.visible, false);
  assert.equal(disco.visible, false);
  assert.equal(nuvens.visible, true, 'puffs ficam ate o item 5 (A/B)');
  assert.equal(ocultarCeuLegado(scene), 0, 'idempotente');
  assert.equal(ocultarCeuLegado(null), 0);
  // Vida visual real: o disco nasce nomeado e some junto do
  // gradiente (sem nome, seguia visível ao lado do Sky: dois sóis).
  const cenaReal = new THREE.Scene();
  const vida = createVisualLife(cenaReal, {});
  const discoReal = vida.object.children.find((c) => c.name === 'sol-disco');
  assert.ok(discoReal, 'disco do sol legado sem nome sol-disco');
  assert.equal(ocultarCeuLegado(cenaReal), 2, 'gradiente+disco reais ocultos');
  assert.equal(discoReal.visible, false);
  vida.dispose();
});

test('snapshot expõe o gate humano do relatório §4', () => {
  const { ceu } = montar({ clima: 'crepusculo' });
  const snap = ceu.snapshot();
  assert.equal(snap.enabled, true);
  assert.equal(snap.clima, 'crepusculo');
  for (const chave of ['hora', 'elevacaoDeg', 'azimuteDeg', 'turbidity', 'coberturaNuvem']) {
    assert.ok(Number.isFinite(snap[chave]), chave);
  }
});

test('sem renderer/luzes não quebra; estado inválido reprova', () => {
  const scene = new THREE.Scene();
  const ceu = criarCeuThree({ scene });
  assert.ok(ceu.estado());
  assert.ok(scene.fog, 'cria fog se nao houver');
  assert.throws(() => ceu.aplicarEstado({ schema: 'x' }), /estado invalido/);
  assert.throws(() => criarCeuThree({}), /scene obrigatoria/);
  ceu.dispose();
  assert.equal(scene.children.includes(ceu.objeto), false);
  assert.equal(scene.fog, null, 'fog criado pelo ceu sai no dispose');
  assert.equal(scene.background, null, 'fundo criado pelo ceu sai no dispose');
});

test('dispose preserva fog/fundo trocados por fora depois da criacao', () => {
  // Sem fog/fundo anteriores, o ceu cria os dele; troca externa
  // posterior nao pode ser apagada pelo dispose (so desfaz o nosso).
  const scene = new THREE.Scene();
  const ceu = criarCeuThree({ scene });
  const fogExterno = new THREE.Fog(0x123456, 10, 20);
  const fundoExterno = new THREE.Color(0x654321);
  scene.fog = fogExterno;
  scene.background = fundoExterno;
  // Aplicar estado depois da troca também não muta o de terceiro:
  // antes o definirClima reescrevia cor/near/far do fog externo e a
  // cor do fundo externo, e o dispose preservava o objeto adulterado.
  ceu.definirClima('chuva');
  assert.equal(fogExterno.color.getHex(), 0x123456, 'fog externo nao mutado');
  assert.equal(fogExterno.near, 10);
  assert.equal(fogExterno.far, 20);
  assert.equal(fundoExterno.getHex(), 0x654321, 'fundo externo nao mutado');
  ceu.dispose();
  assert.equal(scene.fog, fogExterno, 'fog externo preservado');
  assert.equal(scene.background, fundoExterno, 'fundo externo preservado');

  // Fundo textura trocado no meio da vida idem: nao vira cor do ceu
  // nem some no dispose (antes era substituido e perdido).
  const cenaTextura = new THREE.Scene();
  const ceuTextura = criarCeuThree({ scene: cenaTextura });
  const texturaExterna = new THREE.Texture();
  cenaTextura.background = texturaExterna;
  ceuTextura.definirClima('chuva');
  assert.equal(cenaTextura.background, texturaExterna, 'textura externa intacta');
  ceuTextura.dispose();
  assert.equal(cenaTextura.background, texturaExterna, 'textura externa preservada');

  // Anterior removido por fora e recriado pelo ceu: dispose devolve
  // o anterior com os valores fotografados, nao null.
  const { scene: cena2, ceu: ceu2 } = montar();
  const fogAnterior = cena2.fog;
  const fundoAnterior = cena2.background;
  cena2.fog = null;
  cena2.background = null;
  ceu2.definirClima('chuva');
  assert.notEqual(cena2.fog, fogAnterior, 'ceu recriou fog ausente');
  ceu2.dispose();
  assert.equal(cena2.fog, fogAnterior, 'fog anterior devolvido');
  assert.equal(cena2.fog.color.getHex(), 0xbdd5e0);
  assert.equal(cena2.fog.near, 170);
  assert.equal(cena2.fog.far, 650);
  assert.equal(cena2.background, fundoAnterior, 'fundo anterior devolvido');
  assert.equal(cena2.background.getHex(), 0xbdd5e0);
});

// PMREM fake: registra capturas sem WebGL (o real exige contexto).
function fabricaPMREMFake(registro) {
  return () => ({
    fromScene(cena, sigma, near, far, opcoes) {
      registro.capturas.push({
        filhos: cena.children.length,
        escala: cena.children[0]?.scale.x,
        material: cena.children[0]?.material,
        sigma, near, far, size: opcoes?.size,
      });
      const alvo = {
        texture: { id: registro.capturas.length },
        descartado: false,
        dispose() { this.descartado = true; },
      };
      registro.alvos.push(alvo);
      return alvo;
    },
    dispose() { registro.pmremDescartado = true; },
  });
}
const registroNovo = () => ({ capturas: [], alvos: [], pmremDescartado: false });

test('IBL: PMREM so do domo vira scene.environment + recalibracao', () => {
  const registro = registroNovo();
  const { scene, ceu, luzSol, luzHemisferio, renderer } = montar({
    criarPMREM: fabricaPMREMFake(registro),
  });
  const estado = ceu.estado();
  assert.equal(registro.capturas.length, 1, 'gera 1x no boot');
  assert.equal(registro.capturas[0].filhos, 1, 'captura so com domo, sem cidade');
  assert.equal(registro.capturas[0].escala, 50, 'clone pequeno dentro do far da cube camera');
  assert.equal(registro.capturas[0].material, ceu.objeto.material, 'uniforms compartilhados');
  assert.equal(registro.capturas[0].size, 256);
  assert.equal(scene.environment, registro.alvos[0].texture);
  assert.equal(scene.environmentIntensity, estado.intensidadeIBL);
  // Recalibracao conjunta: hemi residual, sol com contraste, exposicao menor.
  assert.equal(luzHemisferio.intensity, estado.intensidadeHemiComIBL);
  assert.ok(luzHemisferio.intensity < estado.intensidadeHemi);
  assert.equal(luzSol.intensity, estado.intensidadeSolComIBL);
  assert.equal(renderer.toneMappingExposure, estado.exposicaoComIBL);
  const snap = ceu.snapshot();
  assert.equal(snap.ibl.ativo, true);
  assert.equal(snap.ibl.geracoes, 1);
  assert.equal(snap.ibl.erro, null);
});

test('IBL: nao regenera sem mudanca; clima regenera e descarta alvo velho', () => {
  const registro = registroNovo();
  const { scene, ceu } = montar({ criarPMREM: fabricaPMREMFake(registro) });
  ceu.definirHora(13.5 + 2 / 60, { clima: 'dia' }); // mesmo balde
  assert.equal(registro.capturas.length, 1, 'poucos min de ciclo sem PMREM novo');
  ceu.definirClima('chuva');
  assert.equal(registro.capturas.length, 2, 'troca de clima regenera');
  assert.equal(registro.alvos[0].descartado, true, 'alvo velho descartado');
  assert.equal(scene.environment, registro.alvos[1].texture);
  assert.equal(scene.environmentIntensity, ceu.estado().intensidadeIBL);
  ceu.atualizarIBL(); // manual forcado
  assert.equal(registro.capturas.length, 3);
});

test('IBL: mistura adia PMREM p/ o fim da transicao', () => {
  const registro = registroNovo();
  const { ceu } = montar({ criarPMREM: fabricaPMREMFake(registro) });
  const dia = estadoCeu({ clima: 'dia' });
  const chuva = estadoCeu({ clima: 'chuva' });
  ceu.aplicarMistura(dia, chuva, 0.5);
  assert.equal(registro.capturas.length, 1, 'meio da mistura sem hitch de PMREM');
  ceu.aplicarMistura(dia, chuva, 1);
  assert.equal(registro.capturas.length, 2, 'fim da mistura regenera');
});

test('IBL: desligar restaura environment anterior e calibracao sem IBL', () => {
  const registro = registroNovo();
  const scene = new THREE.Scene();
  const envAnterior = new THREE.Texture();
  scene.environment = envAnterior;
  scene.environmentIntensity = 0.9;
  const luzHemisferio = new THREE.HemisphereLight(0xd6ebff, 0x726954, 2.5);
  const ceu = criarCeuThree({
    scene, luzHemisferio, criarPMREM: fabricaPMREMFake(registro),
  });
  assert.notEqual(scene.environment, envAnterior);
  assert.equal(ceu.definirIBLHabilitado(false), false);
  assert.equal(scene.environment, envAnterior, 'environment de quem chamou volta');
  assert.equal(scene.environmentIntensity, 0.9);
  assert.equal(luzHemisferio.intensity, ceu.estado().intensidadeHemi, 'hemi cheio sem IBL');
  assert.equal(registro.alvos[0].descartado, true);
  assert.equal(ceu.definirIBLHabilitado(true), true, 'religar regenera');
  assert.equal(luzHemisferio.intensity, ceu.estado().intensidadeHemiComIBL);
  // Environment trocado por fora depois da instalacao nao e do ceu:
  // reaplicar o mesmo estado nao pisa na intensidade dele, desligar
  // nao restaura o anterior por cima dele e dispose idem.
  const envExterno = new THREE.Texture();
  scene.environment = envExterno;
  scene.environmentIntensity = 0.33;
  ceu.definirClima('dia'); // mesma chave: sem PMREM novo
  assert.equal(scene.environment, envExterno, 'externo segue instalado');
  assert.equal(scene.environmentIntensity, 0.33, 'intensidade externa intacta');
  assert.equal(ceu.definirIBLHabilitado(false), false);
  assert.equal(scene.environment, envExterno, 'desligar nao apaga o externo');
  assert.equal(scene.environmentIntensity, 0.33);
  assert.equal(ceu.definirIBLHabilitado(true), true, 'religar explicito retoma');
  const envExterno2 = new THREE.Texture();
  scene.environment = envExterno2;
  scene.environmentIntensity = 0.44;
  ceu.dispose();
  assert.equal(scene.environment, envExterno2, 'dispose nao apaga o externo');
  assert.equal(scene.environmentIntensity, 0.44);
  assert.equal(registro.pmremDescartado, true);
});

test('IBL: falha do PMREM e declarada e nao escurece (fallback item 2)', () => {
  const { scene, ceu, luzHemisferio, renderer } = montar({
    criarPMREM: () => ({ fromScene() { throw new Error('sem contexto'); }, dispose() {} }),
  });
  assert.equal(scene.environment, null);
  assert.equal(ceu.snapshot().ibl.ativo, false);
  assert.match(ceu.snapshot().ibl.erro, /sem contexto/);
  assert.equal(luzHemisferio.intensity, ceu.estado().intensidadeHemi);
  assert.equal(renderer.toneMappingExposure, ceu.estado().exposicao);
});

test('IBL: sem renderer WebGL fica inativo declarado; tamanho normalizado', () => {
  const { ceu, luzHemisferio } = montar(); // renderer fake sem isWebGLRenderer
  assert.equal(ceu.snapshot().ibl.ativo, false);
  assert.equal(ceu.snapshot().ibl.erro, 'sem-renderer-webgl');
  assert.equal(luzHemisferio.intensity, ceu.estado().intensidadeHemi);
  assert.equal(normalizarTamanhoIBL(256), 256);
  assert.equal(normalizarTamanhoIBL(128), 128);
  assert.equal(normalizarTamanhoIBL(9999), 512);
  assert.equal(normalizarTamanhoIBL(Number.NaN), 256);
});


// Shader falso minimo com as ancoras dos materiais padrao do three.
const shaderPadraoFake = () => ({
  uniforms: {},
  vertexShader: 'void main() {\n#include <begin_vertex>\n#include <project_vertex>\n}',
  fragmentShader: 'void main() {\n#include <color_fragment>\n#include <fog_fragment>\n}',
});

test('fog direcional (item 4): injeta, idempotente, preserva anterior', () => {
  const { ceu } = montar({ clima: 'crepusculo' });
  const material = new THREE.MeshStandardMaterial();
  let anteriorChamado = 0;
  material.onBeforeCompile = () => { anteriorChamado++; };
  assert.equal(ceu.aplicarFogMaterial(material), true);
  assert.equal(ceu.aplicarFogMaterial(material), false, 'idempotente');
  const shader = shaderPadraoFake();
  material.onBeforeCompile(shader, null);
  assert.equal(anteriorChamado, 1, 'onBeforeCompile anterior preservado');
  assert.ok(shader.vertexShader.includes('vBoasFogPosMundo'));
  assert.ok(shader.vertexShader.includes('USE_INSTANCING'), 'cidade instanciada');
  assert.ok(shader.fragmentShader.includes('uBoasFogCorQuente'));
  assert.ok(shader.fragmentShader.includes('smoothstep( fogNear, fogFar, vFogDepth )'),
    'mesma conta linear do fog do three');
  assert.ok(!shader.fragmentShader.includes('#include <fog_fragment>'), 'chunk substituido');
  assert.match(material.customProgramCacheKey(), /boas-fog-direcional/);
  // Uniforms compartilhados e vivos: clima novo move o fog sem
  // tocar no material de novo.
  assert.equal(shader.uniforms.uBoasFogForca.value, ceu.estado().forcaFogDirecional);
  assert.ok(shader.uniforms.uBoasFogForca.value > 0.5, 'crepusculo forte');
  ceu.definirClima('chuva', { hora: 13.5 }); // C6: sem hora preservaria o crepúsculo
  assert.ok(shader.uniforms.uBoasFogForca.value < 0.2, 'chuva fraca, mesmo uniform');
  const dir = shader.uniforms.uBoasFogDirecaoSol.value;
  perto(dir.x, ceu.estado().direcaoSol[0], 1e-12, 'direcao fog = direcao sol');
  assert.equal(ceu.snapshot().fog.materiais, 1);
});

test('fog direcional: respeita fog=false e shader customizado; varre subarvore', () => {
  const fog = criarFogDirecional();
  const semFog = new THREE.MeshBasicMaterial({ fog: false });
  assert.equal(fog.aplicar(semFog), false, 'quem optou fora fica fora');
  const custom = new THREE.ShaderMaterial({ vertexShader: '', fragmentShader: '' });
  assert.equal(fog.aplicar(custom), false, 'agua/reflexo nao recebem injecao');
  assert.equal(fog.aplicar(null), false);
  const grupo = new THREE.Group();
  const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  const b = new THREE.Mesh(new THREE.BoxGeometry(),
    [new THREE.MeshLambertMaterial(), new THREE.MeshBasicMaterial({ fog: false })]);
  grupo.add(a, b);
  assert.equal(fog.aplicarEmObjeto(grupo), 2, 'so elegiveis, incl. array de materiais');
  assert.equal(fog.aplicarEmObjeto(grupo), 0, 'segunda varredura nao duplica');
  // Clone de material entra como novo (userData nao marca falso positivo).
  assert.equal(fog.aplicar(a.material.clone()), true);
  // Material sem ancoras (sprite): onBeforeCompile nao injeta nada.
  const sprite = new THREE.SpriteMaterial();
  fog.aplicar(sprite);
  const shaderSprite = { uniforms: {}, vertexShader: 'void main(){}', fragmentShader: 'void main(){}' };
  sprite.onBeforeCompile(shaderSprite, null);
  assert.ok(!shaderSprite.fragmentShader.includes('boasFog'), 'sem ancora, sem injecao');
  // Callback anterior malformado ('false' sombreando o protótipo):
  // aplicar lançava no bind da chave com o material já registrado/
  // contado e meio-aplicado, e o onBeforeCompile lançava na
  // compilação. Agora cai no padrão inócuo, injeta e o remover
  // restaura função válida (nunca a string que o renderer chamaria).
  const malformado = new THREE.MeshStandardMaterial();
  malformado.onBeforeCompile = 'false';
  malformado.customProgramCacheKey = 'false';
  malformado.isShaderMaterial = 'false';
  assert.equal(fog.aplicar(malformado), true, 'malformado nao barra nem lanca');
  assert.match(malformado.customProgramCacheKey(), /boas-fog-direcional/);
  const shaderMal = { uniforms: {}, vertexShader: '#include <project_vertex>',
    fragmentShader: '#include <fog_fragment>' };
  malformado.onBeforeCompile(shaderMal, null);
  assert.ok(shaderMal.fragmentShader.includes('boasFog'), 'injecao com anterior malformado');
  assert.equal(fog.remover(malformado), true);
  assert.equal(typeof malformado.onBeforeCompile, 'function', 'remover restaura funcao');
  assert.equal(typeof malformado.customProgramCacheKey, 'function');
  assert.equal(malformado.customProgramCacheKey(), '');
  // Atômico: material congelado não registra nem conta no aplicar;
  // congelado depois de aplicado, o remover recusa sem apagar o
  // registro (reaplicar envolveria o wrapper de novo).
  const antes = fog.snapshot().materiais;
  const congelado = Object.freeze(new THREE.MeshStandardMaterial());
  assert.equal(fog.aplicar(congelado), false, 'congelado nao aplica');
  assert.equal(fog.snapshot().materiais, antes, 'sem registro fantasma');
  const vivo = new THREE.MeshStandardMaterial();
  assert.equal(fog.aplicar(vivo), true);
  Object.freeze(vivo);
  assert.equal(fog.remover(vivo), false, 'remover congelado recusa sem lancar');
  assert.equal(fog.snapshot().materiais, antes + 1, 'registro segue contando o aplicado');
  assert.equal(fog.removerTodos(), antes, 'removerTodos pula o congelado e remove o resto');
  assert.equal(fog.snapshot().materiais, 1, 'so o congelado segue aplicado');
  // atualizar direto só entra pela régua SSOT: null lançava e direção
  // esparsa/absurda ou força NaN envenenavam os uniforms
  // compartilhados (mix NaN em todo material com fog). Reprovado é
  // no-op com os uniforms anteriores intactos; válido segue exato.
  const estadoValido = estadoCeu({ clima: 'crepusculo' });
  assert.equal(fog.atualizar(estadoValido), true, 'estado valido atualiza');
  const snapValido = fog.snapshot();
  assert.equal(snapValido.forca, estadoValido.forcaFogDirecional);
  for (const quebrado of [null, 'false',
    { ...estadoValido, direcaoSol: [,,] },
    { ...estadoValido, direcaoSol: [1e308, 0, 0] },
    { ...estadoValido, forcaFogDirecional: Number.NaN },
    { ...estadoValido, corFogQuente: 'false' }]) {
    assert.equal(fog.atualizar(quebrado), false, 'estado quebrado nao atualiza');
    assert.deepEqual(fog.snapshot(), snapValido, 'uniforms intactos');
  }
  const getterHostil = { ...estadoValido };
  Object.defineProperty(getterHostil, 'direcaoSol', {
    get() { throw new Error('hostil'); },
  });
  assert.equal(fog.atualizar(getterHostil), false, 'getter que lanca nao atualiza');
  assert.deepEqual(fog.snapshot(), snapValido, 'uniforms intactos apos getter');
});

test('nuvens (item 5): camada no fragmento do domo, uniforms por clima', () => {
  const { ceu } = montar({ clima: 'dia' });
  const frag = ceu.objeto.material.fragmentShader;
  assert.ok(frag.includes('boasNuvens( direction, vSunDirection, retColor )'));
  assert.ok(frag.indexOf('boasNuvens( direction') < frag.indexOf('#include <tonemapping_fragment>'),
    'antes do tonemapping, mesmo espaco do Preetham');
  assert.equal((frag.match(/texture2D\( uBoasNuvemRuido/g) ?? []).length, 3,
    '3 fetches: warp, densidade, gradiente');
  const u = ceu.objeto.material.uniforms;
  assert.equal(u.uBoasNuvemLimiar.value, ceu.estado().limiarNuvem);
  assert.equal(u.uBoasNuvemRuido.value.image.width, 256);
  assert.equal(u.uBoasNuvemRuido.value.wrapS, THREE.RepeatWrapping);
  ceu.definirClima('chuva');
  assert.ok(u.uBoasNuvemLimiar.value < 0.3, 'deck fechado na chuva');
  assert.ok(u.uBoasNuvemOpacidade.value > 0.9);
  const snap = ceu.snapshot();
  assert.equal(snap.nuvens.ativa, true);
  assert.equal(snap.nuvens.cobertura, 1);
  assert.equal(snap.nuvens.erro, null);
  // Deriva por tempo no atualizar; desligar sem recompilar.
  ceu.atualizar(null, 42);
  assert.equal(u.uBoasNuvemTempo.value, 42);
  assert.equal(ceu.definirNuvensHabilitadas(false), false);
  assert.equal(u.uBoasNuvemAtiva.value, 0);
  assert.equal(ceu.definirNuvensHabilitadas(true), true);
});

test('nuvens fora da captura PMREM (IBL item 3 nao muda)', () => {
  const registro = registroNovo();
  let ativaNaCaptura = null;
  const fabrica = () => ({
    fromScene(cena, sigma, near, far, opcoes) {
      ativaNaCaptura = cena.children[0].material.uniforms.uBoasNuvemAtiva.value;
      return fabricaPMREMFake(registro)().fromScene(cena, sigma, near, far, opcoes);
    },
    dispose() {},
  });
  const { ceu } = montar({ criarPMREM: fabrica });
  assert.equal(ativaNaCaptura, 0, 'captura com nuvem desligada');
  assert.equal(ceu.objeto.material.uniforms.uBoasNuvemAtiva.value, 1,
    'restaurada depois da captura');
  assert.equal(ceu.snapshot().ibl.ativo, true);
});

test('nuvens=false nao injeta shader nem gera textura (zero custo)', () => {
  const { ceu } = montar({ nuvens: false });
  assert.ok(!ceu.objeto.material.fragmentShader.includes('boasNuvens'));
  assert.equal(ceu.objeto.material.uniforms.uBoasNuvemRuido, undefined);
  assert.equal(ceu.snapshot().nuvens.ativa, false);
  assert.equal(ceu.snapshot().nuvens.texturaRuido, 0);
  ceu.dispose();
});

test("fronteira booleana estrita: 'false' nao liga nuvem/IBL nem toca fog/exposicao", () => {
  const { scene, renderer, ceu } = montar({
    nuvens: 'false', ibl: 'false', aplicarFog: 'false', aplicarExposicao: 'false',
  });
  assert.equal(ceu.snapshot().nuvens.ativa, false);
  assert.equal(ceu.snapshot().nuvens.texturaRuido, 0);
  assert.equal(ceu.snapshot().ibl.permitido, false);
  assert.equal(ceu.snapshot().ibl.habilitado, false);
  assert.equal(scene.fog.near, 170, 'fog da cena intacto');
  assert.equal(scene.fog.far, 650);
  assert.equal(renderer.toneMappingExposure, 1, 'exposicao intacta');
  ceu.dispose();
  const ligado = montar({ ibl: false });
  assert.equal(ligado.ceu.definirNuvensHabilitadas('false'), false);
  assert.equal(ligado.ceu.objeto.material.uniforms.uBoasNuvemAtiva.value, 0);
  ligado.ceu.definirIBLHabilitado('false');
  assert.equal(ligado.ceu.snapshot().ibl.permitido, false);
  assert.equal(ligado.ceu.snapshot().ibl.habilitado, false);
  assert.equal(ligado.ceu.definirNuvensHabilitadas(true), true, 'true de verdade liga');
  ligado.ceu.dispose();
});

test('parametros numericos de criacao fora do dominio caem no padrao', () => {
  // escalaDomo NaN apagava o domo; distancia negativa punha a luz
  // do lado oposto ao direcaoSol; escalaNuvem NaN ia p/ o uniform.
  const quebrado = montar({
    escalaDomo: Number.NaN, distanciaLuzSol: -260,
    escalaNuvem: Number.NaN, sigmaIBL: Number.NaN, ibl: false,
  });
  assert.equal(quebrado.ceu.objeto.scale.x, 1000, 'domo no padrao do far');
  const dir = quebrado.ceu.estado().direcaoSol;
  const pos = quebrado.luzSol.position;
  assert.ok(pos.x * dir[0] + pos.y * dir[1] + pos.z * dir[2] > 0,
    'luz do mesmo lado do direcaoSol');
  perto(pos.length(), 260, 1e-9, 'distancia padrao da luz');
  assert.equal(
    quebrado.ceu.objeto.material.uniforms.uBoasNuvemEscala.value, 0.35);
  quebrado.ceu.dispose();
  // Valores validos seguem valendo (caminho sao inalterado).
  const valido = montar({
    escalaDomo: 500, distanciaLuzSol: 120, escalaNuvem: 0.8, ibl: false,
  });
  assert.equal(valido.ceu.objeto.scale.x, 500);
  perto(valido.luzSol.position.length(), 120, 1e-9, 'distancia valida');
  assert.equal(valido.ceu.objeto.material.uniforms.uBoasNuvemEscala.value, 0.8);
  valido.ceu.dispose();
});

test('opções null: erro declarado de scene, métodos caem no padrão', () => {
  assert.throws(() => criarCeuThree(null), /scene obrigatoria/);
  const { ceu } = montar();
  assert.equal(ceu.definirClima('chuva', null).clima, 'chuva');
  assert.equal(ceu.definirHora(10, null).hora, 10);
  assert.equal(typeof ceu.atualizarIBL(null), 'boolean');
  ceu.dispose();
});

test('valor lançado ilegível vira erro declarado (fog de setor e IBL)', () => {
  // Object.create(null) no aplicarFogEmObjeto/fromScene: o catch
  // lançava de novo no String(erro?.message ?? erro) e derrubava a
  // conclusão da carga do setor / a criação do céu.
  const resumo = {};
  const hook = criarHookFogSetorCeu({
    obterCeu: () => ({ aplicarFogEmObjeto() { throw Object.create(null); } }),
    resumo,
    aoCarregarSetor() { throw Object.create(null); },
  });
  hook.onLoaded({}, {});
  assert.equal(resumo.errosFogSetor, 2);
  assert.match(resumo.erroFogSetor, /erro sem mensagem/);
  const { ceu } = montar({
    criarPMREM: () => ({
      fromScene() { throw Object.create(null); }, dispose() {},
    }),
  });
  assert.equal(ceu.snapshot().ibl.ativo, false);
  assert.match(ceu.snapshot().ibl.erro, /erro sem mensagem/);
  ceu.dispose();
});

test('hook fog: resumo/callback malformado não derruba a carga do setor', () => {
  // O coletor de erro lançava p/ o streaming com resumo primitivo/
  // congelado/getter hostil, e contador/novos coagidos envenenavam
  // o snapshot ('false2'/NaN) — o hook existe p/ nunca derrubar a
  // conclusão da carga.
  const quebrado = () => { throw new Error('setor quebrou'); };
  for (const resumo of ['false', Object.freeze({})]) {
    criarHookFogSetorCeu({ obterCeu: quebrado, resumo }).onLoaded({}, {});
  }
  const hostil = {};
  Object.defineProperty(hostil, 'errosFogSetor', {
    get() { throw new Error('getter'); },
  });
  criarHookFogSetorCeu({ obterCeu: quebrado, resumo: hostil }).onLoaded({}, {});
  const coagido = { materiaisFogSetor: 'false', errosFogSetor: 'false' };
  criarHookFogSetorCeu({
    obterCeu: () => ({ aplicarFogEmObjeto: () => 2 }), resumo: coagido,
  }).onLoaded({}, {});
  assert.equal(coagido.materiaisFogSetor, 2);
  for (const novos of ['false', Number.NaN, -1, 1.5]) {
    const resumo = { materiaisFogSetor: 3 };
    criarHookFogSetorCeu({
      obterCeu: () => ({ aplicarFogEmObjeto: () => novos }), resumo,
    }).onLoaded({}, {});
    assert.equal(resumo.materiaisFogSetor, 3);
  }
  const semCallback = {};
  criarHookFogSetorCeu({
    obterCeu: 'false', aoCarregarSetor: 'false', resumo: semCallback,
  }).onLoaded({}, {});
  assert.equal(semCallback.errosFogSetor, undefined);
  // Caminho válido inalterado: soma materiais, extra roda, erro conta.
  const valido = { materiaisFogSetor: 3, errosFogSetor: 1 };
  let extras = 0;
  criarHookFogSetorCeu({
    obterCeu: () => ({ aplicarFogEmObjeto: () => 2 }),
    aoCarregarSetor: () => { extras++; },
    resumo: valido,
  }).onLoaded({}, {});
  assert.equal(valido.materiaisFogSetor, 5);
  assert.equal(valido.errosFogSetor, 1);
  assert.equal(extras, 1);
});

console.log(`test-ceu-three: ${passed} testes ok`);
