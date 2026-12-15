import * as THREE from 'three';

// Câmera top-down/isométrica alternável (tecla C no main): é o padrão ao abrir
// (decisão do dono; tecla C alterna os modos); no modo elevado a câmera segue o jogador/veículo
// com transição suave, zoom na roda do mouse e rotação arrastando ou Q/E.
// O avatar do jogador só aparece no modo elevado (na primeira pessoa ele
// taparia a vista).
export function createPlayerAvatar(scene) {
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
  let anchor = null, heading = null, headingAlvo = null;
  return {
    object: group,
    update(position, visible, dt = 1 / 60) {
      group.visible = Boolean(visible);
      if (!position) return;
      const [x, y, z] = Array.isArray(position) ? position : [position.x, position.y, position.z];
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
        heading += diff * (1 - Math.exp(-Math.max(dt, 0.001) * 10));
        group.rotation.y = heading;
      }
      group.position.set(x, y, z);
    },
  };
}

// Antecipacao do alvo do top-down (look-ahead): desloca o centro da vista na
// direcao do movimento para ver mais rua a frente e compensar o atraso do
// lerp em velocidade. Limitada (teto proporcional a altura, max 11 m) e com
// zona morta em velocidade baixa, para nao enjoar nem derivar parado.
export function antecipacaoTopDown(velocidade, altura, tempo = 0.4) {
  const vx = Array.isArray(velocidade) ? velocidade[0] : velocidade.x;
  const vz = Array.isArray(velocidade) ? velocidade[2] : velocidade.z;
  const v = new THREE.Vector3(vx, 0, vz);
  const velocidadeXZ = v.length();
  const fator = Math.min(1, Math.max(0, (velocidadeXZ - 0.3) / 1.2));
  v.multiplyScalar(tempo * fator);
  const teto = Math.min(11, Math.max(0, altura) * 0.26);
  if (v.length() > teto) v.setLength(teto);
  return v;
}

// Zoom automatico do top-down por velocidade: dirigindo rapido a vista afasta
// para ver mais rua; ao parar volta. E um FATOR temporario sobre a altura
// manual (a que a roda do mouse ajusta e que fica salva): nunca escreve na
// altura manual, entao o zoom salvo do dono continua sendo a base. Zona
// morta ate 6 m/s (a pe/correndo nao mexe), rampa suave ate 20 m/s, teto de
// +55% e nunca acima do maximo manual (150 m).
export function zoomAutoTopDown(velocidade, alturaManual, ganho = 0.55) {
  const v = Math.abs(Number(velocidade) || 0);
  const base = Math.min(150, Math.max(24, Number(alturaManual) || 44));
  const t = Math.min(1, Math.max(0, (v - 6) / 14));
  const suave = t * t * (3 - 2 * t);
  return Math.min(150, base * (1 + Math.max(0, ganho) * suave));
}

export function createTopDownCamera({ camera, domElement, canUseE = () => true, alturaInicial = null, onZoom = null, antecipacaoTempo = 0.4, zoomAuto = true } = {}) {
  const state = {
    mode: 'primeira-pessoa', yaw: 0, height: Number.isFinite(alturaInicial) ? alturaInicial : 44, target: new THREE.Vector3(),
    transition: 0, dragging: false, lastX: 0, keys: new Set(),
    velSuave: new THREE.Vector3(), ultimoAlvo: null, antecipacao: new THREE.Vector3(),
    heightEfetiva: Number.isFinite(alturaInicial) ? alturaInicial : 44,
    savedQuaternion: new THREE.Quaternion(),
  };
  const clampHeight = () => { state.height = Math.min(150, Math.max(24, state.height)); };
  clampHeight();
  state.heightEfetiva = state.height;
  const onWheel = (event) => {
    if (state.mode !== 'top-down') return;
    event.preventDefault();
    state.height *= Math.exp(event.deltaY * 0.0011);
    clampHeight();
    onZoom?.(state.height);
  };
  const onPointerDown = (event) => {
    if (state.mode !== 'top-down') return;
    state.dragging = true; state.lastX = event.clientX;
  };
  const onPointerMove = (event) => {
    if (!state.dragging || state.mode !== 'top-down') return;
    state.yaw -= (event.clientX - state.lastX) * 0.006;
    state.lastX = event.clientX;
  };
  const onPointerUp = () => { state.dragging = false; };
  const onKeyDown = (event) => { state.keys.add(event.code); };
  const onKeyUp = (event) => { state.keys.delete(event.code); };
  domElement?.addEventListener('wheel', onWheel, { passive: false });
  domElement?.addEventListener('pointerdown', onPointerDown);
  globalThis.addEventListener?.('pointermove', onPointerMove);
  globalThis.addEventListener?.('pointerup', onPointerUp);
  globalThis.addEventListener?.('keydown', onKeyDown);
  globalThis.addEventListener?.('keyup', onKeyUp);

  function toggle(target) {
    if (state.mode === 'primeira-pessoa') {
      state.savedQuaternion.copy(camera.quaternion);
      const direction = camera.getWorldDirection(new THREE.Vector3());
      state.yaw = Math.atan2(-direction.x, -direction.z);
      if (target) state.target.fromArray(Array.isArray(target) ? target : [target.x, target.y, target.z]);
      state.mode = 'top-down';
    } else {
      state.mode = 'primeira-pessoa';
      camera.quaternion.copy(state.savedQuaternion);
    }
    state.transition = 0;
    state.velSuave.set(0, 0, 0); state.ultimoAlvo = null; state.antecipacao.set(0, 0, 0);
    state.heightEfetiva = state.height;
    return state.mode;
  }

  function update(dt, target) {
    if (state.mode !== 'top-down' || !target) return false;
    const targetVector = Array.isArray(target)
      ? new THREE.Vector3(target[0], target[1], target[2])
      : new THREE.Vector3(target.x, target.y, target.z);
    if (state.keys.has('KeyQ')) state.yaw += dt * 1.5;
    if (state.keys.has('KeyE') && canUseE()) state.yaw -= dt * 1.5;
    // velocidade do alvo suavizada (EMA tau 0,35 s): alimenta a antecipacao;
    // salto grande (teleporte/reset) zera a velocidade e cola no alvo
    const dtSeguro = Math.max(dt, 0.001);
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
    const alturaAlvo = zoomAuto ? zoomAutoTopDown(state.velSuave.length(), state.height) : state.height;
    const tauZoom = alturaAlvo > state.heightEfetiva ? 0.8 : 1.2;
    state.heightEfetiva += (alturaAlvo - state.heightEfetiva) * (1 - Math.exp(-dtSeguro / tauZoom));
    state.antecipacao.copy(antecipacaoTopDown(state.velSuave, state.heightEfetiva, antecipacaoTempo));
    const centro = targetVector.clone().add(state.antecipacao);
    const distAlvo = state.target.distanceTo(centro);
    const alpha = 1 - Math.exp(-dtSeguro * (distAlvo > 12 ? 8 : 3.2));
    state.target.lerp(centro, state.transition < 1 ? Math.min(1, alpha * 1.6) : alpha);
    state.transition = Math.min(1, state.transition + dt / 0.85);
    const distance = state.heightEfetiva * 0.58;
    const desired = state.target.clone().add(new THREE.Vector3(
      Math.sin(state.yaw) * distance, state.heightEfetiva, Math.cos(state.yaw) * distance));
    camera.position.lerp(desired, alpha);
    camera.lookAt(state.target.x, state.target.y + 1, state.target.z);
    return true;
  }

  return {
    toggle, update,
    get mode() { return state.mode; },
    get active() { return state.mode === 'top-down'; },
    setHeight(value) { state.height = value; clampHeight(); state.heightEfetiva = state.height; },
    rotate(delta) { state.yaw += delta; },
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
