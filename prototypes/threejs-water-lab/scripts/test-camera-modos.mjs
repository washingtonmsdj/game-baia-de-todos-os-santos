import * as THREE from 'three';
import { createTopDownCamera, createPlayerAvatar } from '../src/cameraTopDown.js';
import { criarCameraModos, resolverTerceiraPessoa, modoPorNome, MODOS, PARAMETROS_TP } from '../src/cameraModos.js';
let ok = 0, bad = 0; const check = (n, c) => { c ? ok++ : bad++; console.log(c ? 'ok' : 'FAIL', n); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

// raycast contra um plano vertical x = X0 (parede) e chão y = 0
const mundo = (X0 = null) => (o, d, alcance) => {
  let best = null;
  if (X0 != null && d[0] !== 0) { const t = (X0 - o[0]) / d[0]; if (t >= 0 && t <= alcance) best = t; }
  if (d[1] < 0) { const t = (0 - o[1]) / d[1]; if (t >= 0 && t <= alcance && (best == null || t < best)) best = t; }
  return best;
};

// 1) solver puro
const base = { alvo: [0, 10, 0], yaw: 0, pitch: -0.3, distancia: 3.4 };
const livre = resolverTerceiraPessoa({ ...base });
check('sem raycast: câmera atrás do jogador (z+ com yaw 0)', livre.pos[2] > 2.5 && livre.pos[1] > 11.6 && !livre.colidiu);
check('sem raycast: ombro à direita (x+)', livre.pivo[0] > 0.5);
check('olha para o jogador (frente aponta para -z)', livre.frente[2] < -0.9);
const r1 = resolverTerceiraPessoa({ ...base, pitch: 0, raycast: mundo(null) });
check('chão não corta câmera a pé em pitch 0', !r1.colidiu && near(r1.distancia, 3.4));
// parede atrás: x = 1 lado direito? use yaw para a câmera ficar com parede atrás
const parede = resolverTerceiraPessoa({ ...base, yaw: Math.PI / 2, pitch: 0, raycast: mundo(-1.2) });
// yaw=90°: frente = (-1,0,0), atrás = +x ... parede em x=-1.2 fica à frente: não corta
check('parede à frente não encurta', !parede.colidiu);
const parede2 = resolverTerceiraPessoa({ ...base, yaw: -Math.PI / 2, pitch: 0, raycast: mundo(-1.2) });
check('parede atrás encurta a câmera', parede2.colidiu && parede2.distancia < 1.2 && parede2.pos[0] > -1.2);
check('câmera nunca passa da parede (folga)', parede2.pos[0] >= -1.2 + 0 || parede2.pos[0] > -1.2);
const chao = resolverTerceiraPessoa({ alvo: [0, 0.2, 0], yaw: 0, pitch: 0.4, distancia: 6, raycast: mundo(null) });
check('olhando para cima, chão encurta a câmera', chao.colidiu && chao.pos[1] >= 0);
const encostado = resolverTerceiraPessoa({ ...base, yaw: 0, pitch: 0, ombro: 0.55, raycast: (o, d) => (d[0] > 0.9 ? 0.2 : null) });
check('parede ao lado reduz o ombro', encostado.ombro < 0.55 && encostado.ombro >= 0);

// 2) máquina de modos
const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(68, 1.6, .08, 1100);
camera.rotation.order = 'YXZ'; camera.position.set(0, 69.6, 85); camera.rotation.y = 0.4;
const top = createTopDownCamera({ camera, domElement: null });
const avatar = createPlayerAvatar(scene);
const cam = criarCameraModos({ camera, topDown: top, avatar, raycast: mundo(null) });
check('começa em primeira pessoa até o main escolher', cam.mode === 'primeira-pessoa');
cam.set('top-down', [0, 68, 80]); check('padrão top-down ativo', cam.mode === 'top-down' && top.active);
for (let i = 0; i < 120; i++) cam.update(1 / 60, [0, 68, 80]);
check('top-down: câmera alta e avatar visível', camera.position.y > 100 && avatar.object.visible);
const yawTd = top.snapshot().yaw;
cam.cycle([0, 68, 80]); check('C: top-down → terceira pessoa', cam.mode === 'terceira-pessoa' && !top.active);
for (let i = 0; i < 90; i++) cam.update(1 / 60, [0, 68, 80]);
const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
check('3ª pessoa mantém o rumo do top-down', near(e.y, yawTd, 0.02));
check('3ª pessoa: câmera a ~3,4 m e acima da cabeça', Math.hypot(camera.position.x - 0, camera.position.z - 80) > 2.5 && camera.position.y > 68 && camera.position.y < 74);
check('3ª pessoa: avatar visível, transição concluída', avatar.object.visible && !cam.snapshot().emTransicao);
cam.cycle([0, 68, 80]); check('C: 3ª → primeira pessoa', cam.mode === 'primeira-pessoa');
check('1ª pessoa: avatar oculto e update devolve false', cam.update(1 / 60, [0, 68, 80]) === false && !avatar.object.visible);
cam.cycle([0, 68, 80]); check('C: 1ª → top-down (ciclo fecha)', cam.mode === 'top-down' && top.active);
check('ciclo cobre os 3 modos', new Set(['a','b','c'].map(() => { const m = cam.mode; cam.cycle([0,68,80]); return m; })).size === 3 && MODOS.length === 3);

// 3) 3ª pessoa: pitch limitado, zoom limitado, veículo
cam.set('terceira-pessoa', [0, 68, 80]);
for (let i = 0; i < 60; i++) cam.update(1 / 60, [0, 68, 80]);
camera.rotation.set(1.4, 0.2, 0); cam.update(1 / 60, [0, 68, 80]);
check('pitch limitado ao máximo', camera.rotation.x <= PARAMETROS_TP.pitchMax + 1e-6);
camera.rotation.set(-1.5, 0.2, 0); cam.update(1 / 60, [0, 68, 80]);
check('pitch limitado ao mínimo', camera.rotation.x >= PARAMETROS_TP.pitchMin - 1e-6);
check('zoom respeita limites', cam.zoom(-20) === PARAMETROS_TP.distanciaMin && cam.zoom(20) === PARAMETROS_TP.distanciaMax);
cam.setDistancia(3.4);
const p0 = camera.position.clone(); const ret = cam.update(1 / 60, [0, 68, 80], { veiculoOcupado: true });
check('veículo ocupado: devolve false e não mexe na câmera', ret === false && camera.position.equals(p0) && !avatar.object.visible);

// 4) câmera encosta e volta suave
const cam2cam = new THREE.PerspectiveCamera(68, 1.6, .08, 1100); cam2cam.rotation.order = 'YXZ';
const top2 = createTopDownCamera({ camera: cam2cam, domElement: null });
let paredeX = -1.0; const rc = (o, d, a) => { if (d[0] === 0) return null; const t = (paredeX - o[0]) / d[0]; return t >= 0 && t <= a ? t : null; };
const c2 = criarCameraModos({ camera: cam2cam, topDown: top2, raycast: rc });
c2.set('terceira-pessoa', [0, 5, 0]);
for (let i = 0; i < 60; i++) c2.update(1 / 60, [0, 5, 0]);   // termina a transição
cam2cam.rotation.set(-0.2, -Math.PI / 2, 0);
for (let i = 0; i < 90; i++) c2.update(1 / 60, [0, 5, 0]);
check('encostado: distância efetiva curta e colidiu', c2.snapshot().colidiu && c2.snapshot().distanciaEfetiva < 1.2 && cam2cam.position.x > paredeX);
paredeX = -50;
c2.update(1 / 60, [0, 5, 0]); const logo = c2.snapshot().distanciaEfetiva;
for (let i = 0; i < 120; i++) c2.update(1 / 60, [0, 5, 0]);
check('sem parede, a câmera volta devagar e chega à distância normal', logo < 3.4 && near(c2.snapshot().distanciaEfetiva, 3.4, 0.05));

// 4b) entrada com prédio colado atrás: escolhe rumo livre
{
  const c3 = new THREE.PerspectiveCamera(68, 1.6, .08, 1100); c3.rotation.order = 'YXZ';
  const t3 = createTopDownCamera({ camera: c3, domElement: null });
  const wallBehind = (o, d, a) => { if (d[2] === 0) return null; const t = (1.2 - o[2]) / d[2]; return t >= 0 && t <= a ? t : null; };   // parede em z=1.2 (atrás no yaw 0)
  const m3 = criarCameraModos({ camera: c3, topDown: t3, raycast: wallBehind });
  m3.set('top-down', [0, 5, 0]); for (let i = 0; i < 10; i++) m3.update(1 / 60, [0, 5, 0]);
  m3.set('terceira-pessoa', [0, 5, 0]);
  for (let i = 0; i < 60; i++) m3.update(1 / 60, [0, 5, 0]);
  const s3 = m3.snapshot();
  check('entrada com parede atrás gira para rumo livre', Math.abs(s3.yawAjustadoGraus) >= 15 && s3.distanciaEfetiva >= 2.3);
  const m4 = criarCameraModos({ camera: c3, topDown: t3, raycast: () => 0.01 });   // tudo bloqueado: não gira, não quebra
  check('sem rumo livre mantém o rumo (sem erro)', (() => { try { m4.set('primeira-pessoa'); m4.set('terceira-pessoa', [0, 5, 0]); return m4.snapshot().yawAjustadoGraus === 0; } catch { return false; } })());
}
// 5) nomes e erros
check('aliases de ?camera=', modoPorNome('tp') === 'terceira-pessoa' && modoPorNome('FP') === 'primeira-pessoa' && modoPorNome('td') === 'top-down' && modoPorNome('x') === 'top-down');
let lancou = false; try { cam.set('cinema'); } catch { lancou = true; } check('modo desconhecido lança erro', lancou);
// 6) veiculo: avatar some no top-down dirigindo; blend velho nao salta ao sair
{
  const c4 = new THREE.PerspectiveCamera(68, 1.6, .08, 1100); c4.rotation.order = 'YXZ';
  const t4 = createTopDownCamera({ camera: c4, domElement: null });
  const av4 = createPlayerAvatar(new THREE.Scene());
  const m5 = criarCameraModos({ camera: c4, topDown: t4, avatar: av4 });
  m5.set('top-down', [0, 5, 0]); m5.update(1 / 60, [10, 5, 0], { veiculoOcupado: true, posAvatar: [0, 5, 0] });
  check('top-down dirigindo: avatar oculto (nao fica onde entrou)', av4.object.visible === false);
  m5.update(1 / 60, [0, 5, 0], { veiculoOcupado: false, posAvatar: [0, 5, 0] });
  check('top-down a pe: avatar visivel de novo', av4.object.visible === true);
  m5.set('terceira-pessoa', [0, 5, 0]);
  m5.update(1 / 60, [0, 5, 0], { veiculoOcupado: true, posAvatar: [0, 5, 0] });
  check('entrar no carro limpa blend da 3a pessoa', m5.snapshot().emTransicao === false);
  check('snapshot expoe active do top-down', m5.snapshot().active === false);
  check('altura padrao do top-down legivel (44 m)', t4.snapshot().height === 44);
}
console.log(`${ok}/${ok + bad}`); process.exit(bad ? 1 : 0);
