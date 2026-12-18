import * as THREE from 'three';
import { createAvatarArticulado } from './avatarJogador.js';
import { deltaRodaPixels } from './cameraVocabulario.js';

// Câmera top-down/isométrica alternável (tecla C no main): é o padrão ao abrir
// (decisão do dono; tecla C alterna os modos); no modo elevado a câmera segue o jogador/veículo
// com transição suave, zoom na roda do mouse e rotação arrastando ou Q/E.
// O avatar do jogador só aparece no modo elevado (na primeira pessoa ele
// taparia a vista).
// Avatar do jogador: articulado procedural (prep-19 19B) por padrão;
// { tipo: 'capsula' } mantém a cápsula histórica para A/B em playtest
// (o integrador liga ?avatar=capsula no main). Mesma API nos dois.
// Leitura protegida campo a campo, uma unica vez por campo — mesma
// regua dos nucleos irmaos de veiculo/camera: getter hostil em
// opcoes/posicao/alvo/velocidade derrubava criar/update inteiros
// com o erro cru, apagando o campo sao ao lado. ILEGIVEL distingue
// campo que lanca de campo ausente (canUseE ausente libera, hostil
// bloqueia fail-closed; camera hostil reprova nomeado).
const ILEGIVEL_TOPDOWN = Symbol('ilegivel-topdown');
const lerTopDown = (obj, campo) => {
  try { return obj?.[campo]; } catch { return ILEGIVEL_TOPDOWN; }
};
const ehArrayTopDown = (v) => {
  try { return Array.isArray(v); } catch { return false; }
};
// Fotografia de vetor [x,y,z]/{x,y,z}: cada componente lido 1x
// protegido; ilegivel vira nao-finito e o chamador nao amostra.
const vetorTopDown = (v) => {
  const a = ehArrayTopDown(v);
  return [lerTopDown(v, a ? 0 : 'x'), lerTopDown(v, a ? 1 : 'y'),
    lerTopDown(v, a ? 2 : 'z')];
};

export function createPlayerAvatar(scene, opcoes = {}) {
  // Opcoes null/hostil = padrao declarado (articulado), nao
  // TypeError/boom na desestruturacao.
  const tipo = lerTopDown(opcoes, 'tipo');
  if (tipo !== 'capsula') return createAvatarArticulado(scene);
  return createAvatarCapsula(scene);
}

function createAvatarCapsula(scene) {
  const group = new THREE.Group();
  group.name = 'jogador-avatar-topdown';
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.32, 0.85, 4, 10),
    new THREE.MeshStandardMaterial({ color: 0xe4572e, roughness: 0.55 }));
  body.position.y = 0.95;
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 14, 10),
    new THREE.MeshStandardMaterial({ color: 0xf2c49b, roughness: 0.7 }));
  head.position.y = 1.78;
  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.27, 0.27, 0.1, 14),
    new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.6 }));
  cap.position.y = 1.94;
  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(0.13, 0.42, 10),
    new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.5 }));
  nose.rotation.x = -Math.PI / 2;
  nose.position.set(0, 1.25, -0.48);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.88, 32),
    new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;
  group.add(body, head, cap, nose, ring);
  group.visible = false;
  scene.add(group);
  let anchor = null, heading = null, headingAlvo = null, disposed = false;
  return {
    object: group,
    update(position, visible, dt = 1 / 60) {
      // dispose terminal: update tardio nao ressuscita grupo removido
      // com geometria/material ja descartados.
      if (disposed) return;
      group.visible = visible === true; // 'false' coagido mostrava o avatar
      if (!position) return;
      const [x, y, z] = vetorTopDown(position);
      // Posicao invalida nao amostra (igual ao articulado): um quadro
      // NaN envenenava ancora/heading p/ sempre e a capsula nunca
      // voltava a girar, mesmo com posicao valida depois. Finito
      // absurdo idem (tetos da camera: 50 km/5 km).
      if (![x, y, z].every(Number.isFinite)
        || Math.abs(x) > 50000 || Math.abs(y) > 5000
        || Math.abs(z) > 50000) return;
      if (!anchor) anchor = [x, z];
      // so redefine o rumo apos andar 8 cm desde a ancora: passo lento/curto
      // nao faz o avatar tremer, e a virada e suave (exponencial no dt)
      if (Math.hypot(x - anchor[0], z - anchor[1]) > 0.08) {
        headingAlvo = Math.atan2(x - anchor[0], z - anchor[1]) + Math.PI;
        anchor = [x, z];
        if (heading == null) heading = headingAlvo;
      }
      if (heading != null && headingAlvo != null) {
        const diff = Math.atan2(Math.sin(headingAlvo - heading), Math.cos(headingAlvo - heading));
        // Mesma régua do avatar articulado: dt 0/negativo/quebrado
        // (cameraModos entrega 0) não gira — o piso de 1 ms fazia
        // 600 quadros sem tempo virarem a virada inteira de 90°.
        // Posição/âncora sincronizam; omitido segue o padrão 1/60.
        const passo = Math.min(0.25,
          Math.max(Number.isFinite(dt) ? dt : 0, 0));
        heading += diff * (1 - Math.exp(-passo * 10));
        group.rotation.y = heading;
      }
      group.position.set(x, y, z);
    },
    dispose() {
      if (disposed) return; disposed = true;
      group.visible = false;
      scene.remove(group);
      group.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    },
    snapshot: () => ({ fonte: 'capsula', meshes: 5,
      rumoGraus: Math.round((heading ?? 0) * 1800 / Math.PI) / 10 }),
  };
}

const finitoTopDown = (v, padrao) => (Number.isFinite(v) ? v : padrao);
// Yaw sempre em [-pi, pi): rotate/arrasto/Q-E acumulando sem wrap (ou
// delta absurdo do restore) punha yaw em 1e308 e o snapshot/save
// carregava o absurdo; NaN vira 0 declarado, nunca estado envenenado.
const normalizarYawTopDown = (yaw) => {
  if (!Number.isFinite(yaw)) return 0;
  const volta = Math.PI * 2;
  return ((yaw + Math.PI) % volta + volta) % volta - Math.PI;
};

// Antecipacao do alvo do top-down (look-ahead): desloca o centro da vista na
// direcao do movimento para ver mais rua a frente e compensar o atraso do
// lerp em velocidade. Limitada (teto proporcional a altura, max 11 m) e com
// zona morta em velocidade baixa, para nao enjoar nem derivar parado.
export function antecipacaoTopDown(velocidade, altura, tempo = 0.4) {
  const a = ehArrayTopDown(velocidade);
  const vx = lerTopDown(velocidade, a ? 0 : 'x');
  const vz = lerTopDown(velocidade, a ? 2 : 'z');
  // Velocidade/tempo/altura invalidos nao amostram: NaN aqui envenenava
  // state.antecipacao e o centro da vista p/ sempre. Direcao escalada
  // pelo maior componente: velocidade extrema transbordava o length
  // p/ Infinity e o setLength devolvia vetor NaN/zero sem antecipacao.
  if (!Number.isFinite(vx) || !Number.isFinite(vz)) return new THREE.Vector3();
  const tempoSeguro = Math.min(2, Math.max(0, finitoTopDown(tempo, 0)));
  const teto = Math.min(11,
    Math.max(0, finitoTopDown(altura, 0)) * 0.26);
  const escala = Math.max(Math.abs(vx), Math.abs(vz));
  if (!(escala > 0) || !(tempoSeguro > 0) || !(teto > 0)) {
    return new THREE.Vector3();
  }
  const normaEscalada = Math.hypot(vx / escala, vz / escala);
  // Fator satura em 1,5 m/s: acima disso nao precisa da velocidade crua
  // (que pode transbordar) p/ saber que o fator e 1.
  const velocidadeXZ = escala >= 1.5 ? 1.5 : escala * normaEscalada;
  const fator = Math.min(1, Math.max(0, (velocidadeXZ - 0.3) / 1.2));
  if (!(fator > 0)) return new THREE.Vector3();
  const comprimento = escala > teto / (normaEscalada * tempoSeguro * fator)
    ? teto : escala * normaEscalada * tempoSeguro * fator;
  return new THREE.Vector3(
    (vx / escala / normaEscalada) * comprimento, 0,
    (vz / escala / normaEscalada) * comprimento);
}

// Zoom automatico do top-down por velocidade: dirigindo rapido a vista afasta
// para ver mais rua; ao parar volta. E um FATOR temporario sobre a altura
// manual (a que a roda do mouse ajusta e que fica salva): nunca escreve na
// altura manual, entao o zoom salvo do dono continua sendo a base. Zona
// morta ate 6 m/s (a pe/correndo nao mexe), rampa suave ate 20 m/s, teto de
// +55% e nunca acima do maximo manual (150 m).
export function zoomAutoTopDown(velocidade, alturaManual, ganho = 0.55) {
  // Ganho NaN/Infinity devolvia altura NaN (Infinity x suave 0) e
  // envenenava heightEfetiva p/ sempre: faixa generosa + padrao.
  const v = Math.abs(finitoTopDown(velocidade, 0));
  const base = Math.min(150, Math.max(24, finitoTopDown(alturaManual, 44)));
  const ganhoSeguro = Math.min(2, Math.max(0, finitoTopDown(ganho, 0.55)));
  const t = Math.min(1, Math.max(0, (v - 6) / 14));
  const suave = t * t * (3 - 2 * t);
  return Math.min(150, base * (1 + ganhoSeguro * suave));
}

export function createTopDownCamera(opcoes = {}) {
  // Fotografia das opcoes: cada campo lido 1x protegido. Camera
  // ausente/ilegivel reprova nomeado (antes: boom do getter ou
  // TypeError cru na desestruturacao de null); os demais caem no
  // padrao declarado do campo, com o sao ao lado preservado.
  const camera = lerTopDown(opcoes, 'camera');
  if (!camera || camera === ILEGIVEL_TOPDOWN) {
    throw new Error('createTopDownCamera exige camera');
  }
  const domBruto = lerTopDown(opcoes, 'domElement');
  const domElement = domBruto === ILEGIVEL_TOPDOWN ? null : domBruto;
  const canUseE = lerTopDown(opcoes, 'canUseE');
  const alturaBruta = lerTopDown(opcoes, 'alturaInicial');
  const alturaInicial = alturaBruta === ILEGIVEL_TOPDOWN ? null : alturaBruta;
  const onZoom = lerTopDown(opcoes, 'onZoom');
  const tempoBruto = lerTopDown(opcoes, 'antecipacaoTempo');
  const antecipacaoTempo = tempoBruto === ILEGIVEL_TOPDOWN
    || tempoBruto === undefined ? 0.4 : tempoBruto;
  const zoomBruto = lerTopDown(opcoes, 'zoomAuto');
  const zoomAuto = zoomBruto === ILEGIVEL_TOPDOWN ? undefined : zoomBruto;
  // Fronteira de opcoes: zoomAuto 'false'/1 (settings/URL) ligava o
  // afastamento por truthiness e callback nao-funcao lancava no
  // wheel/update (onZoom?.() so protege null/undefined). So boolean
  // de verdade liga (omitido segue o padrao true); canUseE invalido
  // bloqueia o E (fail-closed, e a guarda de veiculo ocupado) e
  // onZoom invalido vale ausente.
  const zoomAutoAtivo = zoomAuto === undefined || zoomAuto === true;
  // Ausente libera (padrao); presente invalido/hostil bloqueia.
  const canUseESeguro = canUseE === undefined ? () => true
    : typeof canUseE === 'function'
      ? () => { try { return canUseE() === true; } catch { return false; } }
      : () => false;
  const onZoomSeguro = typeof onZoom === 'function'
    ? (h) => { try { onZoom(h); } catch { /* aviso nao derruba a roda */ } }
    : null;
  const state = {
    mode: 'primeira-pessoa', yaw: 0, height: Number.isFinite(alturaInicial) ? alturaInicial : 44, target: new THREE.Vector3(),
    transition: 0, dragging: false, dragPointerId: null, lastX: 0, keys: new Set(),
    velSuave: new THREE.Vector3(), ultimoAlvo: null, antecipacao: new THREE.Vector3(),
    heightEfetiva: Number.isFinite(alturaInicial) ? alturaInicial : 44,
    savedQuaternion: new THREE.Quaternion(),
  };
  // dispose terminal: handler ja enfileirado (wheel/arrasto/Q-E) e
  // update/toggle tardios nao movem a camera nem chamam onZoom pela
  // instancia morta (HMR recria; a velha nao pode disputar a camera).
  let disposed = false;
  // Altura/yaw envenenados (setHeight/rotate/wheel/arrasto com NaN)
  // nao se recuperavam: clamp com NaN e NaN, lerp com NaN e NaN, e a
  // camera ia p/ NaN p/ sempre mesmo com entrada valida depois.
  // Entrada invalida nao amostra (preserva o estado valido); estado
  // ja quebrado volta ao padrao declarado no clamp/update.
  const clampHeight = () => {
    state.height = Number.isFinite(state.height)
      ? Math.min(150, Math.max(24, state.height)) : 44;
  };
  clampHeight();
  state.heightEfetiva = state.height;
  // Eventos tambem sao fronteira: getter hostil em
  // deltaY/clientX/code/target derrubava o handler com o erro cru
  // (e preventDefault nao-funcao idem). Cada campo e lido 1x
  // protegido (lerTopDown); ilegivel vale ausente/sem acao, sem
  // apagar o campo sao ao lado nem inventar comando.
  const onWheel = (event) => {
    if (disposed || state.mode !== 'top-down') return;
    // deltaMode normalizado (SSOT cameraVocabulario): Firefox manda
    // linhas, nao pixels — cru, o zoom morria fora do Chrome.
    const delta = deltaRodaPixels(lerTopDown(event, 'deltaY'),
      lerTopDown(event, 'deltaMode'));
    if (delta == null) return;
    const prevenir = lerTopDown(event, 'preventDefault');
    if (typeof prevenir === 'function') {
      try { prevenir.call(event); } catch { /* zoom segue */ }
    }
    clampHeight();
    state.height *= Math.exp(delta * 0.0011);
    clampHeight();
    onZoomSeguro?.(state.height);
  };
  // Arrasto tem dono (pointerId): sem isso, pointercancel (gesto do
  // SO/scroll assume o toque) ou soltar fora da janela deixava o
  // dragging preso e o proximo pointermove SEM botao girava a vista;
  // e um segundo dedo sobrescrevia o lastX, fazendo o move do
  // primeiro saltar o yaw. Move so do dono e com o botao primario
  // ainda apertado (buttons bit 0; ausente nao bloqueia).
  const encerrarArrasto = () => {
    state.dragging = false; state.dragPointerId = null;
  };
  const onPointerDown = (event) => {
    if (disposed || state.dragging || state.mode !== 'top-down') return;
    const botao = lerTopDown(event, 'button');
    const clientX = lerTopDown(event, 'clientX');
    const pointerId = lerTopDown(event, 'pointerId');
    // Botao/dono ilegivel nao comeca arrasto (fail-closed); ausente
    // segue o padrao historico (primario, sem dono).
    if ((botao ?? 0) !== 0 || pointerId === ILEGIVEL_TOPDOWN
      || !Number.isFinite(clientX)) return;
    state.dragging = true;
    state.dragPointerId = pointerId ?? null;
    state.lastX = clientX;
  };
  const onPointerMove = (event) => {
    if (disposed || !state.dragging || state.mode !== 'top-down') return;
    const pointerId = lerTopDown(event, 'pointerId');
    if (pointerId === ILEGIVEL_TOPDOWN) return; // dono desconhecido nao gira
    if (state.dragPointerId != null && pointerId != null
      && pointerId !== state.dragPointerId) return;
    const botoes = lerTopDown(event, 'buttons');
    if (botoes === ILEGIVEL_TOPDOWN
      || (Number.isFinite(botoes) && (botoes & 1) === 0)) {
      encerrarArrasto(); return;
    }
    const clientX = lerTopDown(event, 'clientX');
    if (!Number.isFinite(clientX) || !Number.isFinite(state.lastX)) {
      encerrarArrasto(); return;
    }
    state.yaw = normalizarYawTopDown(
      state.yaw - (clientX - state.lastX) * 0.006);
    state.lastX = clientX;
  };
  const onPointerUp = (event) => {
    const pointerId = lerTopDown(event, 'pointerId');
    if (pointerId !== ILEGIVEL_TOPDOWN
      && state.dragPointerId != null && pointerId != null
      && pointerId !== state.dragPointerId) return;
    encerrarArrasto(); // dono ilegivel solta: arrasto preso e pior
  };
  const onKeyDown = (event) => {
    if (disposed) return;
    // Mesma fronteira de teclado do jogador/veiculo: atalho com
    // Ctrl/Meta/Alt e do navegador/SO, nao comando — Ctrl+E girava
    // a vista; e Q/E digitados em campo do menu sao do campo, nao
    // rotacao atras da UI. Shift segue valendo.
    const modificadores = ['ctrlKey', 'metaKey', 'altKey']
      .map((campo) => lerTopDown(event, campo));
    if (modificadores.some((v) => v === ILEGIVEL_TOPDOWN || v)) return;
    const alvo = lerTopDown(event, 'target');
    if (alvo === ILEGIVEL_TOPDOWN) return; // nao prova que nao e campo
    if (alvo) {
      const editavel = lerTopDown(alvo, 'isContentEditable');
      const tag = lerTopDown(alvo, 'tagName');
      if (editavel === ILEGIVEL_TOPDOWN || tag === ILEGIVEL_TOPDOWN
        || editavel || ['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
    }
    const codigo = lerTopDown(event, 'code');
    if (typeof codigo === 'string') state.keys.add(codigo);
  };
  const onKeyUp = (event) => {
    const codigo = lerTopDown(event, 'code');
    // Soltura ilegivel limpa tudo: Q/E preso giraria p/ sempre.
    if (typeof codigo === 'string') state.keys.delete(codigo);
    else state.keys.clear();
  };
  // Alt-tab com Q/E segurado: keyup nunca chega e a vista giraria
  // para sempre ao voltar. Blur limpa teclas e arrasto; trocar de
  // aba nao dispara blur da janela (mesma regra do jogador/veiculo/
  // mira), entao visibilitychange limpa igual. Documento capturado
  // p/ remover do mesmo alvo no dispose.
  const onBlur = () => { state.keys.clear(); encerrarArrasto(); };
  const docBruto = lerTopDown(domElement, 'ownerDocument');
  const documento = (docBruto === ILEGIVEL_TOPDOWN ? null : docBruto)
    ?? globalThis.document;
  // domElement com metodo hostil/quebrado vale sem listener dele
  // (a camera segue por toggle/update), nao derruba a criacao.
  const ouvirDom = (tipo, fn, op) => {
    const metodo = lerTopDown(domElement, 'addEventListener');
    if (typeof metodo !== 'function') return;
    try { metodo.call(domElement, tipo, fn, op); } catch { /* sem listener */ }
  };
  ouvirDom('wheel', onWheel, { passive: false });
  ouvirDom('pointerdown', onPointerDown);
  globalThis.addEventListener?.('pointermove', onPointerMove);
  globalThis.addEventListener?.('pointerup', onPointerUp);
  globalThis.addEventListener?.('pointercancel', onPointerUp);
  globalThis.addEventListener?.('keydown', onKeyDown);
  globalThis.addEventListener?.('keyup', onKeyUp);
  globalThis.addEventListener?.('blur', onBlur);
  documento?.addEventListener?.('visibilitychange', onBlur);

  // Alvo finito ou nada: alvo NaN/Infinity envenenava target/velSuave/
  // antecipacao e a camera top-down nunca se recuperava (lerp com NaN
  // e NaN p/ sempre), mesmo com alvo valido nos quadros seguintes —
  // mesma regra dos nucleos de camera (bob/chase/lean nao amostram
  // alvo invalido). Finito nao basta: alvo 1e308 (dado/streaming
  // corrompido) passava, a camera lerpeava p/ ~1e306 num quadro e a
  // volta ao alvo sao levava centenas de quadros de vista quebrada.
  // Mesmos tetos do cameraModos (coord 50 km, altura 5 km).
  const alvoFinito = (target) => {
    if (!target) return null;
    const a = vetorTopDown(target);
    return Number.isFinite(a[0]) && Math.abs(a[0]) <= 50000
      && Number.isFinite(a[1]) && Math.abs(a[1]) <= 5000
      && Number.isFinite(a[2]) && Math.abs(a[2]) <= 50000
      ? new THREE.Vector3(a[0], a[1], a[2]) : null;
  };
  function toggle(target) {
    if (disposed) return state.mode;
    if (state.mode === 'primeira-pessoa') {
      state.savedQuaternion.copy(camera.quaternion);
      const direction = camera.getWorldDirection(new THREE.Vector3());
      // Quaternion/direcao quebrados nao gravam yaw NaN: mantem o yaw
      // valido anterior (0 na primeira entrada).
      if ([direction.x, direction.z].every(Number.isFinite)) {
        state.yaw = normalizarYawTopDown(
          Math.atan2(-direction.x, -direction.z));
      } else {
        state.yaw = normalizarYawTopDown(state.yaw);
      }
      const alvo = alvoFinito(target);
      if (alvo) state.target.copy(alvo);
      state.mode = 'top-down';
    } else {
      state.mode = 'primeira-pessoa';
      camera.quaternion.copy(state.savedQuaternion);
    }
    state.transition = 0;
    encerrarArrasto(); // trocar de modo no meio do arrasto nao o retoma depois
    state.velSuave.set(0, 0, 0); state.ultimoAlvo = null; state.antecipacao.set(0, 0, 0);
    state.heightEfetiva = state.height;
    return state.mode;
  }

  function update(dt, target) {
    if (disposed || state.mode !== 'top-down') return false;
    const targetVector = alvoFinito(target);
    // Quadro com alvo invalido: nao amostra nem move a camera (fica
    // no ultimo enquadramento valido); o proximo alvo valido retoma.
    if (!targetVector) return false;
    // Estado ja envenenado (quadro invalido anterior a esta guarda)
    // se recupera no alvo atual em vez de lerp NaN p/ sempre. Finito
    // absurdo idem: target/ultimoAlvo fora dos tetos do alvo e
    // velSuave/antecipacao fora do que o proprio update produz
    // (velocidade capada em 30 m/s, antecipacao em 11 m) nao sao
    // estado legitimo — lerp deles arrastava a vista p/ longe.
    const vetorValido = (v, tetoXZ, tetoY) => v
      && Number.isFinite(v.x) && Math.abs(v.x) <= tetoXZ
      && Number.isFinite(v.y) && Math.abs(v.y) <= tetoY
      && Number.isFinite(v.z) && Math.abs(v.z) <= tetoXZ;
    if (!vetorValido(state.target, 50000, 5000)
      || !vetorValido(state.velSuave, 30, 30)
      || !vetorValido(state.antecipacao, 11, 11)
      || (state.ultimoAlvo && !vetorValido(state.ultimoAlvo, 50000, 5000))) {
      state.target.copy(targetVector);
      state.velSuave.set(0, 0, 0); state.antecipacao.set(0, 0, 0);
      state.ultimoAlvo = null;
    }
    const dtSeguro = Math.min(0.25, Math.max(Number.isFinite(dt) ? dt : 0.001, 0.001));
    // Estado escalar ja envenenado se recupera no padrao/base em vez
    // de desejar posicao NaN p/ sempre.
    clampHeight();
    state.yaw = normalizarYawTopDown(state.yaw);
    if (!Number.isFinite(state.heightEfetiva)
      || state.heightEfetiva < 24 || state.heightEfetiva > 150) {
      state.heightEfetiva = state.height;
    }
    state.transition = Math.min(1,
      Math.max(0, finitoTopDown(state.transition, 0)));
    if (state.keys.has('KeyQ')) {
      state.yaw = normalizarYawTopDown(state.yaw + dtSeguro * 1.5);
    }
    // Retorno coagido ('false' truthy) nao libera: so true de verdade.
    if (state.keys.has('KeyE') && canUseESeguro() === true) {
      state.yaw = normalizarYawTopDown(state.yaw - dtSeguro * 1.5);
    }
    // velocidade do alvo suavizada (EMA tau 0,35 s): alimenta a antecipacao;
    // salto grande (teleporte/reset) zera a velocidade e cola no alvo
    if (state.ultimoAlvo) {
      const salto = targetVector.distanceTo(state.ultimoAlvo);
      if (salto > 40) { state.velSuave.set(0, 0, 0); state.target.copy(targetVector); }
      else {
        const velInst = targetVector.clone().sub(state.ultimoAlvo).divideScalar(dtSeguro);
        velInst.y = 0;
        if (velInst.length() > 30) velInst.setLength(30);
        state.velSuave.lerp(velInst, 1 - Math.exp(-dtSeguro / 0.35));
      }
    }
    state.ultimoAlvo = targetVector.clone();
    // zoom automatico: afasta com tau 0,8 s e volta mais devagar (tau 1,2 s)
    // para nao bombear em para-e-anda; desligado, a efetiva e a manual
    const alturaAlvo = zoomAutoAtivo ? zoomAutoTopDown(state.velSuave.length(), state.height) : state.height;
    const tauZoom = alturaAlvo > state.heightEfetiva ? 0.8 : 1.2;
    state.heightEfetiva += (alturaAlvo - state.heightEfetiva) * (1 - Math.exp(-dtSeguro / tauZoom));
    state.antecipacao.copy(antecipacaoTopDown(state.velSuave, state.heightEfetiva, antecipacaoTempo));
    const centro = targetVector.clone().add(state.antecipacao);
    const distAlvo = state.target.distanceTo(centro);
    const alpha = 1 - Math.exp(-dtSeguro * (distAlvo > 12 ? 8 : 3.2));
    state.target.lerp(centro, state.transition < 1 ? Math.min(1, alpha * 1.6) : alpha);
    state.transition = Math.min(1, state.transition + dtSeguro / 0.85);
    const distance = state.heightEfetiva * 0.58;
    const desired = state.target.clone().add(new THREE.Vector3(
      Math.sin(state.yaw) * distance, state.heightEfetiva, Math.cos(state.yaw) * distance));
    // Posicao ja envenenada nao se recupera por lerp: cola no desejado.
    // Finito absurdo idem (quadro de alvo absurdo anterior a guarda):
    // lerp de 1e306 levaria centenas de quadros. Teto com folga sobre
    // o desejado maximo (alvo no teto + distancia/altura do top-down).
    const pos = camera.position;
    if (Number.isFinite(pos.x) && Math.abs(pos.x) <= 51000
      && Number.isFinite(pos.y) && Math.abs(pos.y) <= 6000
      && Number.isFinite(pos.z) && Math.abs(pos.z) <= 51000) {
      camera.position.lerp(desired, alpha);
    } else camera.position.copy(desired);
    camera.lookAt(state.target.x, state.target.y + 1, state.target.z);
    return true;
  }

  return {
    toggle, update,
    dispose() {
      if (disposed) return; disposed = true;
      const removerDom = lerTopDown(domElement, 'removeEventListener');
      if (typeof removerDom === 'function') {
        try { removerDom.call(domElement, 'wheel', onWheel); } catch { /* idem */ }
        try { removerDom.call(domElement, 'pointerdown', onPointerDown); } catch { /* idem */ }
      }
      globalThis.removeEventListener?.('pointermove', onPointerMove);
      globalThis.removeEventListener?.('pointerup', onPointerUp);
      globalThis.removeEventListener?.('pointercancel', onPointerUp);
      globalThis.removeEventListener?.('keydown', onKeyDown);
      globalThis.removeEventListener?.('keyup', onKeyUp);
      globalThis.removeEventListener?.('blur', onBlur);
      documento?.removeEventListener?.('visibilitychange', onBlur);
      onBlur();
    },
    get mode() { return state.mode; },
    get active() { return state.mode === 'top-down'; },
    setHeight(value) {
      if (disposed || !Number.isFinite(value)) return;
      state.height = value; clampHeight(); state.heightEfetiva = state.height;
    },
    rotate(delta) {
      if (disposed || !Number.isFinite(delta)) return;
      state.yaw = normalizarYawTopDown(state.yaw + delta);
    },
    snapshot: () => ({ mode: state.mode, active: state.mode === 'top-down',
      // height = altura MANUAL (a salva); heightEfetiva inclui o zoom auto
      height: Math.round(state.height * 10) / 10,
      heightEfetiva: Math.round(state.heightEfetiva * 10) / 10,
      zoomAuto: Math.round((state.heightEfetiva / state.height) * 1000) / 1000,
      yaw: Math.round(state.yaw * 1000) / 1000,
      transition: Math.round(state.transition * 100) / 100,
      target: state.target.toArray().map((v) => Math.round(v * 10) / 10),
      antecipacao: state.antecipacao.toArray().map((v) => Math.round(v * 100) / 100),
      velocidadeAlvo: Math.round(state.velSuave.length() * 100) / 100 }),
  };
}
