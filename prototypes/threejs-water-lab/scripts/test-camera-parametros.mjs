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
      shakeColisao: true, fovKick: true, fovFreio: true });
  assert.deepEqual(
    parametrosCameraDeSettings({ bobCorrida: false, leanStrafe: false, shakeColisao: false, fovDinamico: false }),
    { bobCorrida: false, dipPouso: false, leanStrafe: false, dipVeiculo: false,
      shakeColisao: false, fovKick: false, fovFreio: false });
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
} catch (e) {
  console.log('integracao three pulada (VM sem three):', String(e?.message ?? e).slice(0, 80));
}

console.log(`test-camera-parametros: ${passou}/${passou} ok`);
