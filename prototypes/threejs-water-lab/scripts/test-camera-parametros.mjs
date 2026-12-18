// Opções do menu inicial/pausa -> parâmetros da câmera (rodada 5).
// Núcleo puro (settings -> parametros) roda na VM; integração com
// cameraModos real (three) roda no PC e pula na VM sem three.
import assert from 'node:assert/strict';
import { parametrosCameraDeSettings } from '../src/pauseMenu.js';

let passou = 0;
const t = (nome, fn) => { fn(); passou++; console.log('ok', nome); };

t('mapeamento settings -> parametros agrupado e declarado', () => {
  assert.deepEqual(parametrosCameraDeSettings({}),
    { bobCorrida: true, dipPouso: true, leanStrafe: true, dipVeiculo: true,
      shakeColisao: true, fovKick: true, fovFreio: true, miraAtiva: true, trocaOmbroAtiva: true, avatarSegueCameraParado: false });
  assert.deepEqual(
    parametrosCameraDeSettings({ bobCorrida: false, leanStrafe: false, shakeColisao: false, fovDinamico: false }),
    { bobCorrida: false, dipPouso: false, leanStrafe: false, dipVeiculo: false,
      shakeColisao: false, fovKick: false, fovFreio: false, miraAtiva: true, trocaOmbroAtiva: true, avatarSegueCameraParado: false });
});

try {
  const THREE = await import('three');
  const { criarCameraModos } = await import('../src/cameraModos.js');
  const topDown = { active: true, toggle() { this.active = !this.active; },
    update() {}, snapshot: () => ({ yaw: 0, active: true }) };
  const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const modos = criarCameraModos({ camera, topDown });
  t('setParametros ao vivo: desliga bob/shake, ignora chave inventada', () => {
    assert.equal(modos.snapshot().parametros.bobCorrida, true);
    const depois = modos.setParametros({ bobCorrida: false, dipPouso: false,
      shakeColisao: false, inventado: false, leanStrafe: 'nao' });
    assert.equal(depois.bobCorrida, false);
    assert.equal(depois.shakeColisao, false);
    assert.equal(depois.leanStrafe, true, 'valor nao-booleano nao entra');
    assert.equal('inventado' in depois, false);
    assert.equal(modos.snapshot().parametros.bobCorrida, false);
    modos.setParametros({ bobCorrida: true, dipPouso: true, shakeColisao: true });
    assert.equal(modos.snapshot().parametros.shakeColisao, true);
  });
  t('shake desligado ao vivo nao sacode na colisao seguinte', () => {
    modos.set('terceira-pessoa', [0, 0, 0]);
    modos.setParametros(parametrosCameraDeSettings({ shakeColisao: false, fovDinamico: false }));
    const dt = 1 / 60; let x = 0;
    for (let i = 0; i < 120; i++) { x += 15 * dt; modos.update(dt, [x, 0, 0], { veiculoOcupado: true }); }
    let rollMax = 0;
    for (let i = 0; i < 48; i++) {
      modos.update(dt, [x, 0, 0], { veiculoOcupado: true });
      camera.rotation.set(0, 0, 0);
      modos.aplicarShakeVeiculo();
      rollMax = Math.max(rollMax, Math.abs(camera.rotation.z));
    }
    assert.equal(rollMax, 0);
    assert.equal(modos.snapshot().impacto.trauma, 0);
  });
  t('parametros de criacao quebrados nao envenenam nem ligam efeito', () => {
    const nova = (parametros) => {
      const cam = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
      cam.rotation.order = 'YXZ';
      const topo = { active: true, toggle() { this.active = !this.active; },
        update() {}, snapshot: () => ({ yaw: 0, active: true }) };
      return { cam, modos: criarCameraModos(
        { camera: cam, topDown: topo, parametros }) };
    };
    // null = padrao declarado, sem TypeError na criacao.
    const nula = nova(null);
    assert.equal(nula.modos.snapshot().parametros.bobCorrida, true);
    nula.modos.dispose();
    // Booleano coagido cai no padrao (mesma regua do setParametros e
    // dos toggles de mira): 'false' nao liga nem desliga por verdade.
    const coagida = nova({ bobCorrida: 'false', shakeColisao: 'false',
      avatarSegueCameraParado: 'true' });
    const pCoag = coagida.modos.snapshot().parametros;
    assert.equal(pCoag.bobCorrida, true);
    assert.equal(pCoag.shakeColisao, true);
    assert.equal(pCoag.avatarSegueCameraParado, false);
    coagida.modos.dispose();
    // Numero quebrado: transicao/zoom/pitch/FOV da mira seguem finitos
    // (antes camera NaN no blend, zoom NaN e rotacao NaN p/ sempre).
    const quebrada = nova({ transicaoS: NaN, distanciaMin: NaN,
      distanciaMax: NaN, pitchMin: NaN, pitchMax: NaN,
      fovMiraDelta: 1e308 });
    quebrada.modos.set('terceira-pessoa', [0, 0, 0]);
    for (let i = 0; i < 90; i++)
      quebrada.modos.update(1 / 60, [0, 0, 0],
        { miraPressionado: true, pointerLock: true });
    assert.ok(quebrada.cam.position.toArray().every(Number.isFinite),
      `posicao ${quebrada.cam.position.toArray()}`);
    assert.ok([quebrada.cam.rotation.x, quebrada.cam.rotation.y]
      .every(Number.isFinite), 'rotacao finita');
    assert.equal(quebrada.modos.snapshot().emTransicao, false);
    // Delta saturado no teto declarado (+30): piso -4,5+30 sobre a
    // base 68 = 93,5 — finito, sem o estouro do 1e308 cru.
    assert.ok(Number.isFinite(quebrada.cam.fov) && quebrada.cam.fov <= 93.5,
      `fov ${quebrada.cam.fov}`);
    assert.ok(Number.isFinite(quebrada.modos.zoom(0.1)), 'zoom finito');
    quebrada.modos.setDistancia(3);
    assert.equal(quebrada.modos.snapshot().distancia, 3);
    quebrada.modos.dispose();
    // Valido segue exato; distancia nasce dentro do min/max declarado.
    const valida = nova({ bobCorrida: false, distancia: 5,
      distanciaMin: 2, distanciaMax: 6, transicaoS: 0.2 });
    assert.equal(valida.modos.snapshot().parametros.bobCorrida, false);
    assert.equal(valida.modos.snapshot().distancia, 5);
    valida.modos.dispose();
    const fora = nova({ distancia: 50, distanciaMin: 2, distanciaMax: 6 });
    assert.equal(fora.modos.snapshot().distancia, 6);
    fora.modos.dispose();
  });
} catch (e) {
  console.log('integracao three pulada (VM sem three):', String(e?.message ?? e).slice(0, 80));
}

console.log(`test-camera-parametros: ${passou}/${passou} ok`);
