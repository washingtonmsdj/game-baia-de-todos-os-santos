// Integração prep-19 19A/19B: cameraModos compõe ombro/mira do núcleo
// puro (sem main.js: tecla/botão/persistência são do integrador) e o
// avatar articulado é o padrão de createPlayerAvatar, cápsula via tipo.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createTopDownCamera, createPlayerAvatar } from '../src/cameraTopDown.js';
import { criarCameraModos } from '../src/cameraModos.js';

let n = 0;
const check = (nome, cond) => { assert.ok(cond, nome); n++; };
const perto = (a, b, tol) => Math.abs(a - b) <= tol;

function montar() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 500);
  camera.position.set(0, 12, 84);
  const topDown = createTopDownCamera({ camera, domElement: null });
  const avatar = createPlayerAvatar(scene);
  const cam = criarCameraModos({ camera, topDown, avatar, raycast: () => null });
  cam.set('terceira-pessoa', [0, 10, 80]);
  return { scene, camera, avatar, cam };
}
const rodar = (cam, segundos, opts = {}) => {
  for (let t = 0; t < segundos; t += 1 / 60) {
    cam.update(1 / 60, [0, 10, 80], opts);
  }
};

// Avatar articulado padrão, ≤16 meshes, snapshot procedural; cápsula A/B.
{
  const { avatar } = montar();
  rodar(montar().cam, 0.1);
  avatar.update([0, 10, 80], true, 1 / 60, { velocidade: 3.8 });
  const snap = avatar.snapshot();
  check('avatar padrao procedural', snap.fonte === 'procedural');
  check('avatar <=16 meshes', snap.meshes <= 16 && snap.meshes > 5);
  const capsula = createPlayerAvatar(new THREE.Scene(), { tipo: 'capsula' });
  capsula.update([0, 10, 80], true, 1 / 60);
  check('capsula A/B preservada', capsula.snapshot().fonte === 'capsula');
  // Marcha: andar 2 s avança fase e estado sai de idle.
  for (let t = 0; t < 2; t += 1 / 60) {
    avatar.update([0, 10, 80 - t * 3.8], true, 1 / 60, { velocidade: 3.8 });
  }
  check('marcha avanca fase', avatar.snapshot().fase > 1);
  check('estado andar', avatar.snapshot().estado === 'andar');
}

// Troca de ombro espelha a câmera; fora da 3ª pessoa não troca.
{
  const { camera, cam } = montar();
  rodar(cam, 1);
  const xDireita = camera.position.x;
  check('ombro direito x+', xDireita > 0.4);
  check('trocarOmbro devolve -1', cam.trocarOmbro() === -1);
  rodar(cam, 1);
  check('ombro esquerdo espelha', perto(camera.position.x, -xDireita, 0.05));
  check('snapshot ladoOmbro', cam.snapshot().ladoOmbro === -1
    && cam.snapshot().ombroEfetivo < -0.4);
  cam.set('primeira-pessoa', [0, 10, 80]);
  check('troca fora da 3a ignorada', cam.trocarOmbro() === -1);
  cam.setLadoOmbro(1);
  check('setLadoOmbro persistencia', cam.ladoOmbro === 1);
}

// Mira: blend, distância, FOV −12 (piso não corta), retículo, ponto;
// soltar restaura; sem pointer lock não entra (fail-closed).
{
  const { camera, cam } = montar();
  rodar(cam, 1);
  const distAntes = cam.snapshot().distancia;
  rodar(cam, 1, { miraPressionado: true, pointerLock: true });
  const snap = cam.snapshot();
  check('mira blend cheio', snap.mira.blend > 0.95 && snap.mira.ativa);
  check('reticulo visivel', cam.reticuloVisivel === true);
  check('distancia mira ~1,8', perto(snap.distanciaEfetiva, 1.9, 0.35));
  check('FOV fecha ~12', perto(camera.fov, 58, 1.5));
  check('sensibilidade 0,6x', perto(cam.fatorSensibilidadeMira, 0.6, 0.05));
  check('ponto de mira presente', snap.mira.ponto != null
    && snap.mira.ponto.acertou === false);
  rodar(cam, 1, { miraPressionado: false, pointerLock: true });
  check('soltar restaura FOV', perto(camera.fov, 70, 1.5));
  check('zoom manual preservado', cam.snapshot().distancia === distAntes);
  check('ponto some fora da mira', cam.snapshot().mira.ponto === null);
  rodar(cam, 1, { miraPressionado: true, pointerLock: false });
  check('sem pointer lock nao mira', cam.miraBlend < 0.05);
  // Cancelamento: pausa durante a mira derruba o blend.
  rodar(cam, 1, { miraPressionado: true, pointerLock: true });
  rodar(cam, 1, { miraPressionado: true, pointerLock: true, pausado: true });
  check('pausa cancela mira', cam.miraBlend < 0.05);
}
// Yaw coagido no adaptador: true inventava rumo de 1 rad e
// '1'/NaN resetavam a âncora todo quadro (avatar deslizava de
// frente andando de lado). Sem yaw de verdade, manda a âncora:
// andando +X o rumo fecha em -π/2, igual ao sem-yaw.
{
  const andarX = (opcoes) => {
    const avatar = createPlayerAvatar(new THREE.Scene());
    for (let i = 0; i <= 60; i++) {
      avatar.update([i * 0.0633, 0, 0], true, 1 / 60,
        { velocidade: 3.8, ...opcoes });
    }
    return avatar.object.rotation.y;
  };
  check('yawCamera string andando vira pela âncora',
    perto(andarX({ yawCamera: '1' }), -Math.PI / 2, 0.01));
  check('yawForcado true não inventa rumo',
    perto(andarX({ yawForcado: true }), -Math.PI / 2, 0.01));
  check('yawForcado válido segue mandando',
    perto(andarX({ yawForcado: 1 }), 1 - Math.PI, 0.01));
}
console.log(`test-ombro-mira-avatar-fiacao: ${n} OK`);
