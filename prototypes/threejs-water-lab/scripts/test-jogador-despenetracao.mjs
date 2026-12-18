// C5/C6/C7 criticos-jogador-fisica: despenetração jogador x carro IA
// (núcleo puro), reset sem crossing e stepsReports expostos (guardas de
// fonte, sem main.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolverDespenetracaoJogador, contatoCarroPedestre,
  criarDetectorBatidaPedestre, passoDetectorBatidaPedestre,
  criarDetectorAtropelamento, passoDetectorAtropelamento }
  from '../src/batidaPedestreCore.js';
import { removerColisoresRapier } from '../src/lateralCollisionRapier.js';

let n = 0;
const check = (name, fn) => { fn(); n++; console.log('ok -', name); };
const carro = (x = 0, z = 0, direction = [0, 0, 1]) =>
  ({ id: 1, p: [x, 0, z], direction, speed: 0 });
const base = { comprimento: 4.4, largura: 1.8 };

check('carro parado sobre o jogador empurra pelo eixo menor (lateral)', () => {
  const e = resolverDespenetracaoJogador(
    { ...base, carros: [carro()], posJogador: [0, 0, 0] });
  assert.equal(e.eixo, 'lateral');
  assert.ok(Math.abs(Math.abs(e.dx) - (0.9 + 0.32)) < 1e-9);
  assert.ok(e.dz === 0);
});
check('fora do carro não empurra; borda exata não empurra', () => {
  assert.equal(resolverDespenetracaoJogador(
    { ...base, carros: [carro(10, 0)], posJogador: [0, 0, 0] }), null);
  assert.equal(resolverDespenetracaoJogador(
    { ...base, carros: [carro()], posJogador: [0.9 + 0.32, 0, 0] }), null);
});
check('outro nível (ponte/escarpa) não empurra', () => {
  assert.equal(resolverDespenetracaoJogador(
    { ...base, carros: [carro()], posJogador: [0, 5, 0] }), null);
});
check('destino lateral sem suporte prefere longitudinal suportado', () => {
  const e = resolverDespenetracaoJogador({ ...base, carros: [carro()],
    posJogador: [0, 0, 0], suportado: (x, z) => Math.abs(z) > 2 });
  assert.equal(e.eixo, 'longitudinal');
  assert.ok(Math.abs(Math.abs(e.dz) - (2.2 + 0.32)) < 1e-9);
});
check('carro girado empurra perpendicular à direção', () => {
  const e = resolverDespenetracaoJogador({ ...base,
    carros: [carro(0, 0, [1, 0, 0])], posJogador: [0, 0, 0] });
  assert.equal(e.eixo, 'lateral');
  assert.ok(e.dx === 0);
  assert.ok(Math.abs(e.dz) > 1);
});
check('dimensão infinita reprova nomeada; contato infinito é null', () => {
  // 1e999 no JSON do asset vira Infinity: passava no > 0 e o empurrão
  // saía NaN/Infinity (cápsula envenenada no setTranslation), com
  // pedestre a 1 km contando como dentro do carro.
  for (const dims of [{ comprimento: Infinity, largura: 1.8 },
    { comprimento: 4.4, largura: Infinity },
    { comprimento: Infinity, largura: Infinity }]) {
    assert.throws(() => resolverDespenetracaoJogador(
      { ...dims, carros: [carro()], posJogador: [0, 0, 0] }),
      /comprimento\/largura do asset/);
    assert.throws(() => criarDetectorBatidaPedestre(dims),
      /comprimento\/largura do asset/);
  }
  assert.equal(contatoCarroPedestre(
    { p: [0, 0, 0], direction: [0, 0, 1], comprimento: Infinity, largura: 1.8 },
    [0, 0, 1000]), null);
  assert.equal(contatoCarroPedestre(
    { p: [0, 0, 0], direction: [0, 0, 1], ...base, raio: Infinity },
    [500, 0, 0]), null);
  assert.equal(contatoCarroPedestre(
    { p: [0, 0, 0], direction: [0, 0, 1], ...base, alturaMax: Infinity },
    [0, 500, 0]), null);
  // Dimensão real segue empurrando finito.
  const e = resolverDespenetracaoJogador(
    { ...base, carros: [carro()], posJogador: [0, 0, 0] });
  assert.ok(Number.isFinite(e.dx) && Number.isFinite(e.dz));
});
check('dimensão absurda finita reprova; contato absurdo é null', () => {
  // mm gravado como m (1800x4800) ou 1e308: finito, passava no
  // > 0 — batida disparava a 1,5 km e a despenetração empurrava
  // 900 m. Mesmo teto SSOT de resolverDimensoesCarro (30 m).
  for (const dims of [{ comprimento: 4800, largura: 1800 },
    { comprimento: 1e308, largura: 1.8 },
    { comprimento: 4.4, largura: 31 }]) {
    assert.throws(() => resolverDespenetracaoJogador(
      { ...dims, carros: [carro()], posJogador: [0, 0, 0] }),
      /comprimento\/largura do asset/);
    assert.throws(() => criarDetectorBatidaPedestre(dims),
      /comprimento\/largura do asset/);
    assert.equal(contatoCarroPedestre(
      { p: [0, 0, 0], direction: [0, 0, 1], ...dims },
      [500, 0, 1500]), null);
  }
  assert.equal(contatoCarroPedestre(
    { p: [0, 0, 0], direction: [0, 0, 1], ...base, raio: 1e308 },
    [500, 0, 0]), null);
  assert.equal(contatoCarroPedestre(
    { p: [0, 0, 0], direction: [0, 0, 1], ...base, alturaMax: 1e308 },
    [0, 500, 0]), null);
  assert.throws(() => criarDetectorBatidaPedestre(
    { ...base, parametros: { raioJogador: 1e308 } }),
    /parametro raioJogador invalido/);
  // Teto exato segue válido (ônibus articulado cabe).
  assert.ok(criarDetectorBatidaPedestre(
    { comprimento: 30, largura: 30 }));
});
check('posição absurda coincidente não é contato/batida/despenetração', () => {
  // Finito nao basta: carro e pedestre ambos em 1e308 contavam como
  // dentro (relativo 0) — detector disparava e a despenetracao
  // empurrava fora do mundo. Tetos SSOT: coord 50 km, altura 5 km.
  for (const p of [[1e308, 0, 0], [0, 1e308, 0], [0, 0, -1e308],
    [50000.1, 0, 0], [0, 5000.1, 0]]) {
    assert.equal(contatoCarroPedestre(
      { p, direction: [0, 0, 1], ...base }, p), null);
    assert.equal(resolverDespenetracaoJogador(
      { ...base, carros: [{ id: 1, p, direction: [0, 0, 1] }],
        posJogador: p }), null);
    const det = criarDetectorBatidaPedestre(base);
    assert.equal(passoDetectorBatidaPedestre(det, {
      carros: [{ id: 1, p, direction: [0, 0, 1], speed: 10 }],
      posJogador: p, dt: 1 / 60 }), null);
    assert.equal(det.eventos, 0);
    const detA = criarDetectorAtropelamento(base);
    assert.equal(passoDetectorAtropelamento(detA, {
      carro: { p, heading: 0, velocidade: 10 },
      pedestres: [{ id: 'npc', p }] }), null);
    assert.equal(detA.eventos, 0);
  }
  // Teto exato segue válido: contato dentro no limite do mundo.
  const teto = contatoCarroPedestre(
    { p: [50000, 5000, -50000], direction: [0, 0, 1], ...base },
    [50000, 5000, -50000]);
  assert.equal(teto.dentro, true);
});
check('direção extrema/minúscula normaliza sem contato fantasma', () => {
  // Diagonal 1.5e308 transbordava o hypot para Infinity, a direção
  // colapsava para [0,0] e pedestre a ~1,4 km contava como dentro
  // (batida fantasma); 1e-308 era recusada pelo piso de magnitude.
  const longe = contatoCarroPedestre(
    { p: [0, 0, 0], direction: [1.5e308, 0, 1.5e308], ...base },
    [1000, 0, 1000]);
  assert.equal(longe.dentro, false);
  assert.ok(Math.abs(longe.direcao[0] - Math.SQRT1_2) < 1e-12);
  assert.ok(Math.abs(longe.direcao[1] - Math.SQRT1_2) < 1e-12);
  const perto = contatoCarroPedestre(
    { p: [0, 0, 0], direction: [1.5e308, 0, 1.5e308], ...base },
    [1, 0, 1]);
  assert.equal(perto.dentro, true);
  const minuscula = contatoCarroPedestre(
    { p: [0, 0, 0], direction: [1e-308, 0, 0], ...base }, [0, 0, 0]);
  assert.deepEqual(minuscula.direcao, [1, 0]);
  assert.equal(contatoCarroPedestre(
    { p: [0, 0, 0], direction: [0, 0, 0], ...base }, [0, 0, 0]), null);
});
check('guardas de fonte: fiação sem main.js', () => {
  const player = readFileSync(new URL('../src/urbanPlayer.js', import.meta.url), 'utf8');
  const world = readFileSync(new URL('../src/physics/urbanWorld.js', import.meta.url), 'utf8');
  assert.match(player, /despenetrarCarrosIA\(\)/);
  assert.match(player, /lerCampo\(lerCampo\(this\.config,'crossing'\),'points'\)/);
  assert.match(player, /dispose\(\)/);
  assert.match(world, /carrosIA:/);
  assert.match(world, /stepsReports:/);
});

// --- Criticos novos (varredura jogador/fisica pos-C1..C8): entrada e
// contrato do passo do UrbanPlayer, com harness falso (sem main.js).
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.document = { addEventListener: () => {}, removeEventListener: () => {} };
const THREE = await import('three');
const { UrbanPlayer } = await import('../src/urbanPlayer.js');

function harnessJogador(configExtra = {}) {
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 100);
  camera.rotation.order = 'YXZ';
  let pos = { x: 0, y: 10.82, z: 0 };
  let desejado = null, chamadas = 0;
  const physics = {
    body: {
      translation: () => ({ ...pos }),
      setTranslation: (t) => { pos = { ...t }; },
      setNextKinematicTranslation: (t) => { pos = { ...t }; },
    },
    capsule: {},
    controller: {
      computeColliderMovement: (_c, m) => { desejado = { ...m }; chamadas++; },
      computedMovement: () => desejado,
      computedGrounded: () => true,
    },
    world: { step: () => {} },
    carrosIA: () => ({ carros: [], comprimento: 4.4, largura: 1.8 }),
  };
  const quad = { id: 'chao', role: 'walkable',
    positions: [-20, 10, -20, 20, 10, -20, 20, 10, 20, -20, 10, 20],
    indices: [0, 1, 2, 0, 2, 3] };
  // Descritores, nao spread: getter hostil/mutante do configExtra
  // tem que chegar ao jogador, nao estourar no harness.
  const config = { spawn: [0, 10, 0], surfaces: [quad], obstacles: [] };
  Object.defineProperties(config,
    Object.getOwnPropertyDescriptors(configExtra));
  const player = new UrbanPlayer(camera, {}, physics, config);
  player.grounded = true;
  return { player, camera, estado: () => ({ desejado, chamadas, pos: { ...pos } }) };
}
const tecla = (code, extra = {}) =>
  ({ code, repeat: false, target: { tagName: 'BODY' }, preventDefault() {}, ...extra });

check('Space segurado (repeat) nao rearma o pulo', () => {
  const { player } = harnessJogador();
  player.onDown(tecla('Space'));
  assert.ok(player.keys.has('Space'));
  player.keys.delete('Space'); // salto consumiu
  player.onDown(tecla('Space', { repeat: true }));
  assert.ok(!player.keys.has('Space'), 'repeat rearmou o pulo (bunny-hop)');
});

check('tecla em botao/campo do menu nao e roubada pelo jogador', () => {
  const { player } = harnessJogador();
  let preveniu = false;
  player.onDown({ code: 'Space', repeat: false,
    target: { tagName: 'BUTTON' }, preventDefault: () => { preveniu = true; } });
  assert.equal(preveniu, false);
  assert.ok(!player.keys.has('Space'));
  player.onDown(tecla('KeyW', { target: { tagName: 'INPUT' } }));
  assert.ok(!player.keys.has('KeyW'));
  // Botao do HUD focado (clique em Reiniciar/Jogar) so retem as
  // teclas nativas dele: WASD/Shift seguem do jogador, senao o
  // movimento morria ate clicar no canvas.
  player.onDown(tecla('KeyW', { target: { tagName: 'BUTTON' } }));
  player.onDown(tecla('ShiftLeft', { target: { tagName: 'BUTTON' } }));
  assert.ok(player.keys.has('KeyW') && player.keys.has('ShiftLeft'));
  player.onDown(tecla('ArrowLeft', { target: { tagName: 'BUTTON' } }));
  assert.ok(!player.keys.has('ArrowLeft'));
  // Atalho com Ctrl/Meta/Alt e do navegador/SO: nao comanda o
  // jogador (Ctrl+A strafava). Shift+W segue correndo.
  for (const mod of ['ctrlKey', 'metaKey', 'altKey'])
    player.onDown(tecla('KeyA', { [mod]: true }));
  assert.ok(!player.keys.has('KeyA'), 'modificador comandou o jogador');
  player.onDown(tecla('KeyW', { shiftKey: true }));
  assert.ok(player.keys.has('KeyW'), 'Shift+W segue valendo');
});

check('evento hostil/coagido nao derruba nem bloqueia a tecla sa', () => {
  // Fronteira crua: evento null, getter hostil em modificador/
  // alvo/tag/codigo e preventDefault nao-funcao lancavam no
  // handler global; flag 'false' truthy bloqueava W/Space e code
  // Symbol entrava no conjunto. Mesma regua campoEvento das
  // cameras/telas: ilegivel vale sem comando, sao ao lado segue.
  const boom = () => { throw new Error('boom'); };
  const { player } = harnessJogador();
  player.onDown(null);
  player.onDown({ code: 'KeyA', get ctrlKey() { boom(); },
    target: { tagName: 'BODY' }, preventDefault() {} });
  player.onDown({ code: 'KeyA', get target() { boom(); },
    preventDefault() {} });
  player.onDown({ code: 'KeyA',
    target: { get tagName() { boom(); } }, preventDefault() {} });
  player.onDown({ code: Symbol('x'), target: { tagName: 'BODY' },
    preventDefault() {} });
  assert.equal(player.keys.size, 0, 'evento ilegivel inventou tecla');
  // Coagido nao bloqueia; preventDefault quebrado nao impede a tecla.
  player.onDown(tecla('KeyW', { ctrlKey: 'false',
    target: { tagName: 'DIV', isContentEditable: 'false' } }));
  player.onDown({ code: 'Space', repeat: 'false',
    target: { tagName: 'BODY' }, preventDefault: 'false' });
  assert.ok(player.keys.has('KeyW') && player.keys.has('Space'),
    "flag 'false' bloqueou tecla sa");
  // Soltura valida tira so a dela; ilegivel limpa tudo (sem tecla presa).
  player.onUp({ code: 'Space' });
  assert.ok(player.keys.has('KeyW') && !player.keys.has('Space'));
  player.onUp({ get code() { boom(); } });
  assert.equal(player.keys.size, 0, 'soltura ilegivel deixou tecla presa');
  player.onDown(tecla('KeyW'));
  player.onUp(null);
  assert.equal(player.keys.size, 0);
  // Registro/dispose com ouvinte global/documento quebrado nao
  // derruba criacao nem dispose (sem ouvinte declarado).
  const addOriginal = globalThis.addEventListener;
  const removeOriginal = globalThis.removeEventListener;
  const documentoOriginal = globalThis.document;
  globalThis.addEventListener = () => { boom(); };
  globalThis.removeEventListener = () => { boom(); };
  globalThis.document = { get addEventListener() { boom(); },
    get removeEventListener() { boom(); } };
  try {
    const semOuvinte = harnessJogador().player;
    semOuvinte.onDown(tecla('KeyW'));
    assert.ok(semOuvinte.keys.has('KeyW'));
    semOuvinte.dispose();
    assert.equal(semOuvinte.keys.size, 0);
  } finally {
    globalThis.addEventListener = addOriginal;
    globalThis.removeEventListener = removeOriginal;
    globalThis.document = documentoOriginal;
  }
});

check('dt quebrado nao move; dt gigante e limitado (sem tunneling)', () => {
  const { player, estado } = harnessJogador();
  player.onDown(tecla('KeyW'));
  player.update(NaN); player.update(-1); player.update(0);
  assert.equal(estado().chamadas, 0);
  player.update(10);
  const d = estado().desejado;
  assert.ok(Math.hypot(d.x, d.z) <= 5 / 20 + 1e-9, JSON.stringify(d));
});

check('Shift dos dois lados corre; sem Shift anda', () => {
  // So ShiftLeft lia: quem corre com o Shift direito (mao no mouse
  // ou teclado compacto) andava a 3,8 m/s com a tecla apertada.
  for (const [shift, vel] of [['ShiftLeft', 5], ['ShiftRight', 5], [null, 3.8]]) {
    const { player, estado } = harnessJogador();
    player.onDown(tecla('KeyW'));
    if (shift) player.onDown(tecla(shift));
    player.update(1 / 60);
    const d = estado().desejado;
    assert.ok(Math.abs(Math.hypot(d.x, d.z) * 60 - vel) < 1e-9,
      shift + ' vel=' + Math.hypot(d.x, d.z) * 60);
  }
});

check('velocityY/grounded envenenados nao teleportam nem pulam no ar', () => {
  // velocityY e escrito por varios donos (agua/veiculo/restore zeram):
  // absurdo no ar virava deslocamento 1e306 num passo e NaN envenenava
  // a capsula p/ sempre (limite de queda nao recupera NaN).
  const absurdo = harnessJogador();
  absurdo.player.grounded = false;
  absurdo.player.velocityY = 1e308;
  absurdo.player.update(1 / 60);
  assert.ok(Number.isFinite(absurdo.estado().desejado.y),
    'vy absurdo teleportou: ' + JSON.stringify(absurdo.estado().desejado));
  assert.ok(Math.abs(absurdo.player.velocityY - (4.2 - 9.81 / 60)) < 1e-9,
    'vy absurdo nao saturou no pulo: ' + absurdo.player.velocityY);
  for (const v of [NaN, Infinity, -Infinity, '4.2', null, true]) {
    const h = harnessJogador();
    h.player.grounded = false;
    h.player.velocityY = v;
    h.player.update(1 / 60);
    assert.ok(Number.isFinite(h.estado().desejado.y), 'vy ' + String(v));
    // vy saneado 0 + gravidade do passo (o harness pousa no fim e
    // volta vy p/ -0,5; o desejado guarda o passo de verdade).
    assert.ok(Math.abs(h.estado().desejado.y + (9.81 / 60) / 60) < 1e-9,
      'vy nao-numero nao valeu 0: ' + String(v)
      + ' -> desejado.y=' + h.estado().desejado.y);
  }
  // grounded coagido ('false' truthy) liberava pulo no ar.
  const coagido = harnessJogador();
  coagido.player.grounded = 'false';
  coagido.player.keys.add('Space');
  coagido.player.update(1 / 60);
  assert.ok(coagido.player.velocityY < 0,
    "grounded 'false' pulou no ar: vy=" + coagido.player.velocityY);
  assert.ok(coagido.player.keys.has('Space'), 'Space consumido sem pulo');
  // Validos exatos: pulo cheio e queda terminal seguem os mesmos.
  const pulo = harnessJogador();
  pulo.player.grounded = false;
  pulo.player.velocityY = 4.2;
  pulo.player.update(1 / 60);
  assert.ok(Math.abs(pulo.player.velocityY - (4.2 - 9.81 / 60)) < 1e-9);
  const queda = harnessJogador();
  queda.player.grounded = false;
  queda.player.velocityY = -20;
  queda.player.update(1 / 60);
  assert.ok(Math.abs(queda.estado().desejado.y + 20 / 60) < 1e-9,
    'queda terminal nao seguiu exata: ' + queda.estado().desejado.y);
});

check('olhar vertical: WASD sai do yaw, movimento finito', () => {
  const { player, camera, estado } = harnessJogador();
  camera.rotation.set(-Math.PI / 2, 0, 0); // olhando p/ baixo
  player.onDown(tecla('KeyW'));
  player.update(1 / 60);
  const d = estado().desejado;
  assert.ok([d.x, d.y, d.z].every(Number.isFinite), JSON.stringify(d));
  assert.ok(d.z < 0, 'frente do yaw 0 e -Z: ' + JSON.stringify(d));
});

check('reset saneia spawn/crossing/heading absurdos sem envenenar camera', () => {
  const absurdo = harnessJogador({
    spawn: [1e308, 1e308, -1e308], heading: 1e308,
    crossing: { points: [[1e308, 0, 0], [1e308, 0, 0]] },
  });
  assert.deepEqual(absurdo.estado().pos, { x: 0, y: 0.82, z: 0 });
  assert.ok(absurdo.camera.position.toArray().every(Number.isFinite));
  assert.ok(Math.abs(absurdo.camera.rotation.y) < Math.PI,
    'heading absurdo ficou cru: ' + absurdo.camera.rotation.y);
  const valido = harnessJogador({
    spawn: [3, 10, -4], heading: 0.5,
    crossing: { points: [[3, 10, -14], [5, 10, -14]] },
  });
  assert.deepEqual(valido.estado().pos, { x: 3, y: 10.82, z: -4 },
    'spawn valido segue exato');
  assert.ok(valido.camera.rotation.toArray().slice(0, 3).every(Number.isFinite));
});

check('crossing/heading hostil nao derruba reset; fonte IA hostil nao derruba update', () => {
  // Fronteira crua restante: getter hostil em crossing/points/
  // heading e proxy revogado lancavam o erro cru na criacao/reset
  // (recuperacao de queda); carrosIA que lanca/nao-funcao, fonte
  // revogada, carros/length/comprimento hostis e o spread cru da
  // fonte idem no despenetrar. Ilegivel vale ausente declarado;
  // heading sao ao lado e empurrao valido seguem exatos.
  const boom = () => { throw new Error('boom'); };
  const revogado = (obj) => {
    const r = Proxy.revocable(obj, {}); r.revoke(); return r.proxy;
  };
  for (const extra of [
    { get crossing() { boom(); }, heading: 0.5 },
    { crossing: { get points() { boom(); } }, heading: 0.5 },
    { crossing: revogado({ points: [[0, 10, -10], [2, 10, -10]] }),
      heading: 0.5 },
    { crossing: { points: [revogado([0, 10, -10]), [2, 10, -10]] },
      heading: 0.5 },
  ]) {
    const h = harnessJogador(extra);
    assert.deepEqual(h.estado().pos, { x: 0, y: 10.82, z: 0 });
    assert.ok(Math.abs(h.camera.rotation.y - 0.5) < 1e-9,
      'heading sao nao mandou: ' + h.camera.rotation.y);
  }
  const semHeading = harnessJogador({ get heading() { boom(); } });
  assert.equal(semHeading.camera.rotation.y, 0);
  // Mutante: points lido 1x, o conferido e o mirado.
  let leituras = 0;
  const mutante = harnessJogador({ crossing: { get points() {
    leituras++;
    return leituras === 1 ? [[0, 10, -10], [2, 10, -10]]
      : [[1e308, 0, 0], [1e308, 0, 0]];
  } } });
  assert.equal(leituras, 1);
  assert.ok(mutante.camera.rotation.toArray().slice(0, 3)
    .every(Number.isFinite));
  // Fonte IA quebrada: sem empurrao, sem lancar, posicao intacta.
  for (const fonte of [
    () => { boom(); }, 'x',
    () => revogado({ carros: [carro()], ...base }),
    () => ({ get carros() { boom(); }, ...base }),
    () => ({ carros: { get length() { boom(); } }, ...base }),
    () => ({ carros: [carro()], get comprimento() { boom(); },
      largura: 1.8 }),
    () => ({ carros: [carro()], comprimento: 1e308, largura: 1.8 }),
  ]) {
    const h = harnessJogador();
    h.player.physics.carrosIA = fonte;
    assert.equal(h.player.despenetrarCarrosIA(), null);
    assert.deepEqual(h.estado().pos, { x: 0, y: 10.82, z: 0 });
  }
  // Chave desconhecida hostil nao anula o empurrao valido (spread
  // cru lancava); carro sobre os pes (y=10) empurra lateral exato.
  const valido = harnessJogador();
  valido.player.physics.carrosIA = () => ({
    carros: [{ id: 1, p: [0, 10, 0], direction: [0, 0, 1] }], ...base,
    get desconhecida() { boom(); },
  });
  const empurrao = valido.player.despenetrarCarrosIA();
  assert.equal(empurrao.eixo, 'lateral');
  assert.ok(Math.abs(Math.abs(valido.estado().pos.x) - (0.9 + 0.32)) < 1e-9,
    'empurrao valido nao saiu exato: ' + JSON.stringify(valido.estado().pos));
});

check('dispose do jogador e terminal (tecla/update/reset tardios)', () => {
  const { player, camera, estado } = harnessJogador();
  player.dispose(); player.dispose();
  player.onDown(tecla('KeyW'));
  assert.ok(!player.keys.has('KeyW'), 'tecla enfileirada rearmou o jogador morto');
  player.update(1 / 60);
  assert.equal(estado().chamadas, 0, 'update tardio moveu a capsula');
  camera.position.set(9, 9, 9);
  player.reset(); player.syncCamera();
  assert.deepEqual(camera.position.toArray(), [9, 9, 9],
    'reset/sync tardio roubou a camera');
  assert.equal(player.despenetrarCarrosIA(), null);
  assert.equal(player.adicionarSuperficiesSuporte('setor', []), 0);
  assert.equal(player.removerSuperficiesSuporte('setor'), false);
});

check('guardas de fonte: carros IA e colliders transacionais', () => {
  const world = readFileSync(new URL('../src/physics/urbanWorld.js', import.meta.url), 'utf8');
  const lateral = readFileSync(new URL('../src/lateralCollisionRapier.js', import.meta.url), 'utf8');
  assert.match(world, /const cars=new Map\(\)/);
  assert.match(world, /removeRigidBody/);
  assert.match(world, /criarCollidersTrimeshRapier/);
  assert.match(world, /dimensions_m \[largura,altura,comprimento\]/);
  assert.match(lateral, /export function criarCollidersTrimeshRapier/);
  assert.match(lateral, /removerColisoresRapier\(world, colliders\)/);
});

check('remover colliders: item hostil nao orfana os seguintes', () => {
  // Handle hostil no meio lancava e o collider seguinte ficava no
  // mundo (parede invisivel orfa, registro do streaming ja apagado);
  // lista revogada idem e string "removia" handles undefined.
  const removidos = [];
  const vivos = new Set([1, 3]);
  const world = {
    getCollider: (h) => (vivos.has(h) ? { handle: h } : null),
    removeCollider: (c) => { vivos.delete(c.handle); removidos.push(c.handle); },
  };
  const hostil = { get handle() { throw new Error('boom-handle'); } };
  assert.equal(removerColisoresRapier(world,
    [{ handle: 1 }, hostil, null, { handle: 3 }, { handle: 3 }]), 2);
  assert.deepEqual(removidos, [1, 3], 'sao apos o hostil nao saiu');
  const rev = Proxy.revocable([{ handle: 1 }], {}); rev.revoke();
  assert.equal(removerColisoresRapier(world, rev.proxy), 0);
  assert.equal(removerColisoresRapier(world, 'abc'), 0);
  assert.equal(removerColisoresRapier(world, null), 0);
  assert.deepEqual(removidos, [1, 3], 'remocao inventada');
});


// Fisica real (Rapier vendorizado roda em Node): corpo de carro IA e
// colliders dinamicos sem fantasma/orfao.
{
  const { createUrbanPhysics } = await import('../src/physics/urbanWorld.js');
  const quad = (id, y = 0) => ({ id, role: 'walkable',
    positions: [-20, y, -20, 20, y, -20, 20, y, 20, -20, y, 20],
    indices: [0, 1, 2, 0, 2, 3] });
  const ph = await createUrbanPhysics(
    { surfaces: [quad('chao')], obstacles: [] }, [1.8, 1.5, 4.4]);
  const contar = () => { let c = 0; ph.world.forEachCollider(() => c++); return c; };
  const base = contar();
  check('carro IA que sai/quebra perde o corpo (sem parede invisivel)', () => {
    ph.updateCars({ cars: [{ id: 7, p: [0, 0, 0], direction: [0, 0, 1] }] });
    assert.equal(contar(), base + 1);
    ph.updateCars({ cars: [{ id: 7, p: [NaN, 0, 0], direction: [0, 0, 1] }] });
    assert.equal(contar(), base, 'carro NaN manteve corpo');
    ph.updateCars({ cars: [{ id: 9, p: [5, 0, 5], direction: [0, 0, 1] }] });
    assert.equal(contar(), base + 1);
    ph.updateCars({ cars: [] });
    assert.equal(contar(), base, 'carro removido deixou corpo fantasma');
    ph.updateCars(null);
    assert.equal(contar(), base);
  });
  check('updateCars hostil nao derruba o frame nem deixa fantasma', () => {
    // Fronteira crua: getter hostil em cars/id/p/direction e lista
    // revogada lancavam em todo frame; esparsa de 50 milhoes
    // travava ~7 s iterando buraco. Sem lista/carro provado, sem
    // corpo; o sao ao lado segue entrando e a foto do carrosIA
    // nao vaza por referencia.
    const sao = { id: 7, p: [0, 0, 0], direction: [0, 0, 1] };
    ph.updateCars({ cars: [sao] });
    assert.equal(contar(), base + 1);
    const revogada = Proxy.revocable([], {}); revogada.revoke();
    for (const sim of [
      { get cars() { throw new Error('boom-cars'); } },
      { cars: revogada.proxy },
      { cars: [{ id: 8, get p() { throw new Error('boom-p'); },
        direction: [0, 0, 1] }] },
      { cars: [{ get id() { throw new Error('boom-id'); },
        p: [0, 0, 0], direction: [0, 0, 1] }] },
      { cars: [{ id: 8, p: [0, 0, 0],
        get direction() { throw new Error('boom-dir'); } }] },
    ]) {
      ph.updateCars(sim);
      assert.equal(contar(), base, 'hostil manteve corpo fantasma');
    }
    const esparsa = [sao]; esparsa.length = 50_000_000;
    ph.updateCars({ cars: esparsa });
    assert.equal(contar(), base, 'lista acima do teto truncou em silencio');
    ph.updateCars({ cars: [sao,
      { id: 8, get p() { throw new Error('boom-p'); },
        direction: [0, 0, 1] }] });
    assert.equal(contar(), base + 1, 'sao ao lado do hostil nao entrou');
    const foto = ph.carrosIA();
    assert.deepEqual(foto.carros,
      [{ id: 7, p: [0, 0, 0], direction: [0, 0, 1] }]);
    foto.carros[0].p[0] = 999;
    assert.equal(ph.carrosIA().carros[0].p[0], 0, 'foto vazou por referencia');
    ph.updateCars({ cars: [] });
    assert.equal(contar(), base);
  });
  check('updateCars sem identidade nao funde carros nem ecoa id cru', () => {
    // Id ausente/duplicado fundia dois carros num corpo so no Map
    // (segundo sem collider) e id gigante/BigInt/objeto ecoava cru
    // no carrosIA (JSON inchado/serializacao lancando). Mesma regua
    // do batidaPedestreCore: fora dela vale sem-id:<indice>, cada
    // carro visivel com o proprio corpo; id sao segue exato.
    const carro = (id, x) => ({ id, p: [x, 0, 0], direction: [0, 0, 1] });
    ph.updateCars({ cars: [carro(undefined, 0), carro(undefined, 10),
      carro(7, 20), carro(7, 30)] });
    assert.equal(contar(), base + 4, 'carro sem/duplicado id perdeu o corpo');
    assert.deepEqual(ph.carrosIA().carros.map(c => c.id),
      ['sem-id:0', 'sem-id:1', 7, 'sem-id:3']);
    ph.updateCars({ cars: [carro('x'.repeat(100000), 0), carro(10n, 10),
      carro(Symbol('s'), 20), carro({}, 30), carro('sao', 40)] });
    assert.equal(contar(), base + 5);
    assert.deepEqual(ph.carrosIA().carros.map(c => c.id),
      ['sem-id:0', 'sem-id:1', 'sem-id:2', 'sem-id:3', 'sao']);
    assert.ok(JSON.stringify(ph.carrosIA()).length < 1000,
      'carrosIA ecoou identidade crua');
    ph.updateCars({ cars: [] });
    assert.equal(contar(), base, 'corpo sem-id virou fantasma');
  });
  check('adicionarColisores com falha no meio nao deixa orfao', () => {
    const orig = ph.world.createCollider.bind(ph.world);
    let chamadas = 0;
    ph.world.createCollider = (...a) => {
      chamadas++; if (chamadas === 2) throw new Error('boom-teste');
      return orig(...a);
    };
    assert.throws(
      () => ph.adicionarColisores('setor-x', [quad('a', 1), quad('b', 2)], []),
      /boom-teste/);
    ph.world.createCollider = orig;
    assert.equal(contar(), base, 'collider orfao apos rollback');
    assert.deepEqual(ph.colisoresDinamicosStats(), { chaves: [], colliders: 0 });
    // Retry limpo entra uma vez so.
    ph.adicionarColisores('setor-x', [quad('a', 1)], []);
    assert.equal(contar(), base + 1);
    assert.equal(ph.removerColisores('setor-x'), 1);
    assert.equal(contar(), base);
  });
  await assert.rejects(
    () => createUrbanPhysics({ surfaces: [], obstacles: [] }, [NaN, 1, 1]),
    /dimensions_m/);
  n++; console.log('ok - dimensions_m invalida reprova nomeada');
  // Obstaculo quebrado nao derruba o boot (convexHull lancava erro
  // opaco do Rapier p/ vertices NaN/curtos; obstacles nao-array, idem).
  const caixa = [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1,
    0, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1];
  const phObs = await createUrbanPhysics({ surfaces: [quad('chao')], obstacles: [
    { id: 'valido', vertices: caixa },
    { id: 'nan', vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, NaN] },
    { id: 'curto', vertices: [0, 0, 0, 1, 0] },
    { id: 'bounds-curto', bounds: [[0, 0], [1, 1]] },
    null,
  ] }, [1.8, 1.5, 4.4]);
  let cObs = 0; phObs.world.forEachCollider(() => cObs++);
  assert.equal(cObs, base + 1, 'so o obstaculo valido vira collider');
  phObs.world.step();
  const phSemLista = await createUrbanPhysics(
    { surfaces: [quad('chao')], obstacles: { id: 'x' } }, [1.8, 1.5, 4.4]);
  let cSem = 0; phSemLista.world.forEachCollider(() => cSem++);
  assert.equal(cSem, base, 'obstacles nao-array ignorado sem lancar');
  n++; console.log('ok - obstaculo quebrado rejeitado sem derrubar o boot');
  // Dimensao esparsa/absurda passava no slice().every() (buraco
  // pulado, finito>0 sem teto) e criava cuboide NaN/1e308 do carro
  // IA; vertices/bounds esparsos ou absurdos lancavam erro opaco do
  // Rapier em vez de rejeitar nomeado. Teto exato segue valido.
  for (const dims of [[1.8, , 4.4], [1e308, 1.5, 4.4], [1800, 1500, 4400], [30.1, 1, 1]])
    await assert.rejects(
      () => createUrbanPhysics({ surfaces: [], obstacles: [] }, dims),
      /dimensions_m/);
  const phTeto = await createUrbanPhysics(
    { surfaces: [quad('chao')], obstacles: [] }, [30, 30, 30]);
  let cTeto = 0; phTeto.world.forEachCollider(() => cTeto++);
  assert.equal(cTeto, base, 'teto exato de dimensao recusado');
  const caixaEsparsa = [...caixa]; delete caixaEsparsa[3];
  const phGate = await createUrbanPhysics({ surfaces: [quad('chao')], obstacles: [
    { id: 'vertices-esparso', vertices: caixaEsparsa },
    { id: 'vertices-absurdo', vertices: caixa.map((v, i) => i === 0 ? 1e308 : v) },
    { id: 'bounds-absurdo', bounds: [[-1e308, 0, 0], [1e308, 1, 1]] },
    { id: 'bounds-esparso', bounds: [[0, , 0], [1, 1, 1]] },
    { id: 'bounds-valido', bounds: [[2, 0, 2], [3, 1, 3]] },
  ] }, [1.8, 1.5, 4.4]);
  let cGate = 0; phGate.world.forEachCollider(() => cGate++);
  assert.equal(cGate, base + 1, 'so o bounds valido vira collider');
  phGate.world.step();
  // Carro IA fora do teto de mundo perde o corpo; direcao absurda
  // nao transborda o gate de degenerado.
  phGate.updateCars({ cars: [{ id: 1, p: [1e308, 0, 0], direction: [0, 0, 1] }] });
  let cCarro = 0; phGate.world.forEachCollider(() => cCarro++);
  assert.equal(cCarro, base + 1, 'carro absurdo ganhou corpo');
  phGate.updateCars({ cars: [{ id: 1, p: [0, 0, 0], direction: [1e308, 0, 1e308] }] });
  cCarro = 0; phGate.world.forEachCollider(() => cCarro++);
  assert.equal(cCarro, base + 2, 'direcao absurda nao-degenerada recusada');
  n++; console.log('ok - dimensao/obstaculo/carro absurdos rejeitados nos gates');
  // Fronteira de obstacles crua: getter hostil em
  // obstacles/vertices/bounds/id e lista revogada lancavam no boot
  // (contra o gate declarado), e obstacles esparsa de milhoes
  // iterava buraco com aviso por buraco. Ilegivel vale sem
  // collider, sao ao lado entra, acima do teto nao trunca.
  const contarDe = (ph) => { let c = 0; ph.world.forEachCollider(() => c++); return c; };
  const revObs = Proxy.revocable([], {}); revObs.revoke();
  const revVert = Proxy.revocable(caixa, {}); revVert.revoke();
  for (const cfg of [
    { surfaces: [quad('chao')],
      get obstacles() { throw new Error('boom-obstacles'); } },
    { surfaces: [quad('chao')], obstacles: revObs.proxy },
  ]) {
    const ph = await createUrbanPhysics(cfg, [1.8, 1.5, 4.4]);
    assert.equal(contarDe(ph), base, 'obstacles ilegivel derrubou/inventou');
  }
  const phHostil = await createUrbanPhysics({ surfaces: [quad('chao')],
    obstacles: [
      { id: 'sao', vertices: caixa },
      { id: 'x', get vertices() { throw new Error('boom-vertices'); } },
      { id: 'y', vertices: [0],
        get bounds() { throw new Error('boom-bounds'); } },
      { get id() { throw new Error('boom-id'); }, vertices: [0] },
      { id: 'revogado', vertices: revVert.proxy },
      { id: 'bounds-sao', bounds: [[2, 0, 2], [3, 1, 3]] },
    ] }, [1.8, 1.5, 4.4]);
  assert.equal(contarDe(phHostil), base + 2,
    'hostil derrubou o boot ou apagou o sao ao lado');
  phHostil.world.step();
  const obsEsparsa = [{ id: 'sao', vertices: caixa }];
  obsEsparsa.length = 5_000_000;
  const phEsparsa = await createUrbanPhysics(
    { surfaces: [quad('chao')], obstacles: obsEsparsa }, [1.8, 1.5, 4.4]);
  assert.equal(contarDe(phEsparsa), base,
    'obstacles acima do teto truncou em silencio');
  n++; console.log('ok - obstacles hostil/esparsa nao derruba o boot');
}

console.log(`${n} testes OK`);
