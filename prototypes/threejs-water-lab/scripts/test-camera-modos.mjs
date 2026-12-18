import * as THREE from 'three';
import { createTopDownCamera, createPlayerAvatar } from '../src/cameraTopDown.js';
import { criarCameraModos, resolverTerceiraPessoa, PARAMETROS_TP } from '../src/cameraModos.js';
import { modoPorNome, MODOS } from '../src/cameraVocabulario.js';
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
// hit além do alcance pedido não é obstrução provada: antes o ombro
// virava hit-margem (~99,7 m) e a câmera teleportava para longe.
const hitAlem = resolverTerceiraPessoa({ ...base, pitch: 0, raycast: () => 100 });
check('hit além do alcance: ombro/distância intactos, sem colisão fingida',
  near(hitAlem.ombro, 0.55) && near(hitAlem.distancia, 3.4) && !hitAlem.colidiu
  && hitAlem.pos.every(Number.isFinite));
const hitNegativo = resolverTerceiraPessoa({ ...base, pitch: 0, raycast: () => -5 });
check('hit negativo: ignorado, câmera no lugar normal',
  near(hitNegativo.ombro, 0.55) && near(hitNegativo.distancia, 3.4)
  && !hitNegativo.colidiu);
// Raycast que lanca (mundo quebrado) ou nao-funcao nao derruba o
// resolver: sem obstrucao provada, camera no lugar normal.
for (const rayRuim of [() => { throw new Error('rapier quebrou'); }, 'false']) {
  const semProva = resolverTerceiraPessoa({ ...base, pitch: 0, raycast: rayRuim });
  check('raycast que lanca/nao-funcao: sem colisao fingida, posicao sa',
    near(semProva.ombro, 0.55) && near(semProva.distancia, 3.4)
    && !semProva.colidiu && semProva.pos.every(Number.isFinite));
}
const absurdo = resolverTerceiraPessoa({ alvo: [1e308, 0, 0], yaw: 1e308,
  pitch: 1e308, distancia: 1e308, ombro: 1e308, alturaPivo: 1e308,
  margem: NaN, distanciaMinColisao: 1e308, raycast: () => 0.01 });
check('entrada absurda: posição/distância finitas e limitadas',
  absurdo.pos.every(Number.isFinite) && absurdo.distancia <= 100
  && Math.abs(absurdo.ombro) <= 5);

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
check('?camera=constructor/__proto__ cai no padrao (sem heranca de prototipo)', modoPorNome('constructor') === 'top-down' && modoPorNome('__proto__') === 'top-down' && modoPorNome('constructor', null) === null);
check('modo so texto aparado; padrao na mesma regua, null sentinela', modoPorNome(' tp ') === 'terceira-pessoa' && modoPorNome({ toString: () => 'tp' }) === 'top-down' && modoPorNome(Object.create(null)) === 'top-down' && modoPorNome('x', ' fp ') === 'primeira-pessoa' && modoPorNome('x', 'lixo') === 'top-down' && modoPorNome('x', Object.create(null)) === 'top-down' && modoPorNome('x', null) === null);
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
// 7) dispose terminal: handler enfileirado/update tardio nao ressuscita
{
  const ouvDom = {}, ouvGlobal = {};
  const dom = { addEventListener: (t, f) => { ouvDom[t] = f; },
    removeEventListener: () => {}, ownerDocument: null };
  dom.ownerDocument = { pointerLockElement: dom };
  const addOriginal = globalThis.addEventListener;
  globalThis.addEventListener = (t, f) => { ouvGlobal[t] = f; };
  const c5 = new THREE.PerspectiveCamera(68, 1.6, .08, 1100);
  c5.rotation.order = 'YXZ';
  let zooms = 0;
  const t5 = createTopDownCamera({ camera: c5, domElement: dom,
    onZoom: () => { zooms++; } });
  const av5 = createPlayerAvatar(new THREE.Scene());
  const cap5 = createPlayerAvatar(new THREE.Scene(), { tipo: 'capsula' });
  const m6 = criarCameraModos({ camera: c5, topDown: t5, avatar: av5,
    domElement: dom });
  globalThis.addEventListener = addOriginal;
  m6.set('top-down', [0, 5, 0]); m6.update(1 / 60, [0, 5, 0]);
  const alturaAntes = t5.snapshot().height;
  t5.dispose(); t5.dispose();
  ouvDom.wheel({ deltaY: 500, preventDefault: () => {} });
  check('top-down: wheel enfileirado apos dispose nao zooma nem salva',
    t5.snapshot().height === alturaAntes && zooms === 0);
  const posAntes = c5.position.clone();
  check('top-down: update/toggle tardios nao movem a camera',
    t5.update(1 / 60, [50, 5, 50]) === false
    && t5.toggle([50, 5, 50]) === 'top-down'
    && c5.position.equals(posAntes));
  m6.set('terceira-pessoa', [0, 5, 0]);
  for (let i = 0; i < 30; i++) m6.update(1 / 60, [0, 5, 0]);
  const ladoAntes = m6.ladoOmbro, distAntes = m6.snapshot().distancia;
  m6.dispose(); m6.dispose();
  ouvGlobal.keydown({ code: 'KeyV', repeat: false });
  ouvDom.wheel({ deltaY: 500, preventDefault: () => {} });
  const posModos = c5.position.clone();
  check('modos: V/wheel enfileirados apos dispose nao atuam',
    m6.ladoOmbro === ladoAntes && m6.snapshot().distancia === distAntes);
  check('modos: update/set tardios nao movem nem trocam modo',
    m6.update(1 / 60, [50, 5, 50]) === false
    && m6.set('primeira-pessoa', [50, 5, 50]) === 'terceira-pessoa'
    && c5.position.equals(posModos));
  av5.update([1, 5, 1], true); cap5.update([1, 5, 1], true);
  av5.dispose(); cap5.dispose();
  av5.update([9, 5, 9], true); cap5.update([9, 5, 9], true);
  check('avatar articulado/capsula: update tardio nao ressuscita',
    !av5.object.visible && !cap5.object.visible
    && av5.object.position.x === 1 && cap5.object.position.x === 1);
}
// 8) alvo finito absurdo nao amostra (finito nao basta)
{
  const c6 = new THREE.PerspectiveCamera(68, 1.6, .08, 1100);
  c6.rotation.order = 'YXZ'; c6.position.set(0, 2, 10);
  const t6 = createTopDownCamera({ camera: c6, domElement: null });
  t6.toggle([0, 0, 0]);
  t6.update(1 / 60, [0, 0, 0]);
  const posSadia = c6.position.clone();
  check('top-down: alvo 1e308 nao move a camera nem o target',
    t6.update(1 / 60, [1e308, 0, 0]) === false
    && c6.position.equals(posSadia)
    && t6.snapshot().target.every(Number.isFinite));
  check('top-down: altura absurda idem, alvo no teto segue valido',
    t6.update(1 / 60, [0, 1e308, 0]) === false
    && t6.update(1 / 60, [50000, 5000, -50000]) === true
    && t6.snapshot().target.every(Number.isFinite));
  // toggle com alvo absurdo nao grava target envenenado: o update
  // seguinte com alvo sao enquadra perto dele, sem lerp de 1e306.
  const c7 = new THREE.PerspectiveCamera(68, 1.6, .08, 1100);
  c7.rotation.order = 'YXZ'; c7.position.set(0, 2, 10);
  const t7 = createTopDownCamera({ camera: c7, domElement: null });
  t7.toggle([1e308, 0, 0]);
  t7.update(1 / 60, [0, 0, 0]);
  check('top-down: toggle absurdo + alvo sao = camera perto do alvo',
    Math.abs(c7.position.x) < 100 && Math.abs(c7.position.z) < 100
    && t7.snapshot().target.every(Number.isFinite));
}
{
  // Avatar: yaw forçado absurdo no 1º quadro gravava heading 1e308
  // sem volta; posição absurda punha o grupo a 1e308 m (articulado
  // e cápsula, mesma régua da câmera 50 km/5 km).
  const avAbs = createPlayerAvatar(new THREE.Scene());
  avAbs.update([0, 0, 0], true, 1 / 60, { yawForcado: 1e308 });
  check('avatar: yaw absurdo não envenena o rumo',
    Math.abs(avAbs.object.rotation.y) <= Math.PI
    && Number.isFinite(avAbs.snapshot().rumoGraus));
  for (let i = 0; i < 120; i++) avAbs.update([0, 0, 0], true, 1 / 60, { yawForcado: 0 });
  check('avatar: rumo recupera p/ o yaw são',
    Math.abs(Math.abs(avAbs.object.rotation.y) - Math.PI) < 0.01);
  avAbs.update([1e308, 1e308, -1e308], true, 1 / 60, {});
  check('avatar: posição absurda não amostra',
    avAbs.object.position.toArray().every((v) => Math.abs(v) <= 50000));
  const capAbs = createPlayerAvatar(new THREE.Scene(), { tipo: 'capsula' });
  capAbs.update([0, 0, 0], true, 1 / 60);
  capAbs.update([1e308, 0, 0], true, 1 / 60);
  check('cápsula: posição absurda não amostra',
    capAbs.object.position.x === 0);
  // Opções null = padrão declarado nas duas fronteiras do avatar:
  // criar lançava na desestruturação e o update do articulado lia
  // .velocidade de null (a cápsula já ignorava opções).
  const avNull = createPlayerAvatar(new THREE.Scene(), null);
  avNull.update([3, 0, 4], true, 1 / 60, null);
  check('avatar: opções null criam articulado e atualizam no padrão',
    avNull.snapshot().fonte === 'procedural'
    && avNull.object.visible && avNull.object.position.x === 3
    && avNull.object.position.z === 4);
}
{
  // Quadro inválido na 3ª pessoa não envenena o estado: dt NaN ou
  // alvo com Y NaN/absurdo punha alvoSuave[1] em NaN p/ sempre e a
  // câmera caía p/ o pivô no chão (y≈1,6) sem recuperar nos quadros
  // válidos seguintes. Zoom/setDistancia NaN idem na distância.
  const c8 = new THREE.PerspectiveCamera(68, 1.6, .08, 1100);
  c8.rotation.order = 'YXZ';
  const t8 = createTopDownCamera({ camera: c8, domElement: null });
  const m8 = criarCameraModos({ camera: c8, topDown: t8 });
  m8.set('terceira-pessoa', [10, 68, 80]);
  for (let i = 0; i < 90; i++) m8.update(1 / 60, [10, 68, 80]);
  const ySao = c8.position.y;
  m8.update(NaN, [10, 68, 80]);
  m8.update(1 / 60, [10, NaN, 80]);
  m8.update(1 / 60, [10, 1e308, 80]);
  m8.update(-1, [10, 68, 80]);
  for (let i = 0; i < 120; i++) m8.update(1 / 60, [10, 68, 80]);
  check('3ª pessoa: dt/alvo inválidos não derrubam a câmera p/ o chão',
    near(c8.position.y, ySao, 0.05)
    && c8.position.toArray().every(Number.isFinite));
  const distAntes = m8.snapshot().distancia;
  m8.zoom(NaN); m8.setDistancia(NaN); m8.setDistancia(Infinity);
  check('zoom/setDistancia não-finitos preservam a distância',
    m8.snapshot().distancia === distAntes
    && Number.isFinite(m8.zoom(0)));
}
{
  // Roda: deltaMode muda a unidade por navegador (Chrome pixels
  // ~100/notch, Firefox linhas 3/notch, pagina 1/notch). Ler o
  // deltaY cru fazia 1 notch valer +11,6% no Chrome e +0,33% no
  // Firefox — zoom morto nos dois modos. Normalizado, o notch de
  // linha/pagina zooma na mesma ordem do de pixel; pixel segue exato.
  const domFalso = () => {
    const ouv = {};
    return { ouv, addEventListener: (t, f) => { ouv[t] = f; },
      removeEventListener: () => {}, ownerDocument: null };
  };
  const alturaAposRoda = (deltaY, deltaMode) => {
    const dom = domFalso();
    const c = new THREE.PerspectiveCamera(68, 1.6, .08, 1100);
    c.rotation.order = 'YXZ';
    const t = createTopDownCamera({ camera: c, domElement: dom });
    t.toggle([0, 0, 0]);
    dom.ouv.wheel({ deltaY, deltaMode, preventDefault: () => {} });
    const h = t.snapshot().height; t.dispose(); return h;
  };
  check('top-down: notch pixel segue exato (100px = +11,6%)',
    near(alturaAposRoda(100, 0), 44 * Math.exp(0.11), 0.06));
  check('top-down: notch linha (Firefox) zooma como notch, nao 0,33%',
    near(alturaAposRoda(3, 1), 44 * Math.exp(0.132), 0.06)
    && near(alturaAposRoda(-3, 1), 44 * Math.exp(-0.132), 0.06));
  check('top-down: notch pagina zooma (clamp segura o teto)',
    alturaAposRoda(1, 2) > 44 && alturaAposRoda(-1, 2) === 24);
  // Delta finito gigante saturava p/ Infinity no exp() e o clamp de
  // estado quebrado resetava a altura p/ 44 em vez do teto de 150.
  check('top-down: roda gigante satura nos limites, sem resetar p/ 44',
    alturaAposRoda(1e308, 2) === 150 && alturaAposRoda(-1e308, 2) === 24
    && alturaAposRoda(1e6, 0) === 150);
  const distanciaAposRoda = (deltaY, deltaMode) => {
    const dom = domFalso();
    dom.ownerDocument = { pointerLockElement: dom };
    const c = new THREE.PerspectiveCamera(68, 1.6, .08, 1100);
    c.rotation.order = 'YXZ';
    const t = createTopDownCamera({ camera: c, domElement: null });
    const m = criarCameraModos({ camera: c, topDown: t, domElement: dom });
    m.set('terceira-pessoa', [0, 5, 0]);
    const antes = m.snapshot().distancia;
    dom.ouv.wheel({ deltaY, deltaMode, preventDefault: () => {} });
    const depois = m.snapshot().distancia;
    m.dispose(); t.dispose(); return [antes, depois];
  };
  const [dAntes, dLinha] = distanciaAposRoda(3, 1);
  const [, dPixel] = distanciaAposRoda(100, 0);
  check('3ª pessoa: notch linha zooma como notch pixel',
    dLinha > dAntes * 1.1 && near(dPixel, dAntes * Math.exp(0.11), 0.02));
  check('3ª pessoa: roda gigante satura nos limites da distância',
    distanciaAposRoda(1e308, 2)[1] === PARAMETROS_TP.distanciaMax
    && distanciaAposRoda(-1e308, 2)[1] === PARAMETROS_TP.distanciaMin);
}
console.log(`${ok}/${ok + bad}`); process.exit(bad ? 1 : 0);
