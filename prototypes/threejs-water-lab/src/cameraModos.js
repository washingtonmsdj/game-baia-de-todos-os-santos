import * as THREE from 'three';
import { criarEstadoChaseAuto, passoChaseAuto, reiniciarChaseAuto } from './cameraChaseCore.js';
import { criarEstadoFovPitch, passoFovPitch } from './cameraFovPitchCore.js';
import { criarEstadoBob, passoBob, reiniciarBob } from './cameraBobCore.js';
import { criarEstadoLean, passoLean, reiniciarLean } from './cameraLeanCore.js';
import { criarEstadoImpacto, passoImpacto, reiniciarImpacto } from './cameraImpactoCore.js';

// Modos de câmera do jogo: top-down (padrão atual), terceira pessoa (estilo
// GTA, o modo final) e primeira pessoa. Este módulo não substitui o
// cameraTopDown.js: ele o compõe (o top-down continua sendo dele) e acrescenta
// a terceira pessoa e a troca entre os três modos.
//
// Convenções (as mesmas do runtime): X, Y altura, Z; yaw = camera.rotation.y
// com ordem 'YXZ', direção de olhar = (-sin yaw cos pitch, sin pitch,
// -cos yaw cos pitch); pitch > 0 olha para cima.
//
// A terceira pessoa NÃO usa lookAt: a orientação continua vindo do
// PointerLockControls (mouse) / setas do UrbanPlayer, e o módulo só posiciona a
// câmera atrás do jogador. Assim o "para frente" do UrbanPlayer (direção da
// câmera projetada no plano) continua certo sem mexer nele.

export const MODOS = Object.freeze(['top-down', 'terceira-pessoa', 'primeira-pessoa']);
export const ALIASES = Object.freeze({
  td: 'top-down', 'top-down': 'top-down', topdown: 'top-down',
  tp: 'terceira-pessoa', '3p': 'terceira-pessoa', 'terceira-pessoa': 'terceira-pessoa',
  fp: 'primeira-pessoa', '1p': 'primeira-pessoa', 'primeira-pessoa': 'primeira-pessoa',
});
export const PARAMETROS_TP = Object.freeze({
  distancia: 3.4,        // m atrás do ombro (a pé)
  distanciaMin: 1.8,
  distanciaMax: 7.5,
  ombro: 0.55,           // m para a direita (câmera "over the shoulder")
  alturaPivo: 1.6,       // m acima dos pés (altura da cabeça da cápsula)
  margem: 0.28,          // folga entre a câmera e a geometria
  distanciaMinColisao: 0,   // encostado de costas a câmera pode colapsar na cabeça
  distanciaAvatar: 0.9,     // abaixo disso a câmera está dentro do corpo: esconde o avatar
  pitchMin: -1.1,        // olhando para baixo
  pitchMax: 0.4,         // olhando para cima (limitado: a câmera desce)
  pitchInicial: -0.28,
  transicaoS: 0.45,
  fovKick: true,         // FOV abre leve correndo/dirigindo rápido (cameraFovPitchCore)
  pitchLadeira: true,    // vista antecipa a inclinação subindo/descendo a pé
  bobCorrida: true,      // bob sutil correndo em 1ª pessoa (cameraBobCore)
  dipPouso: true,        // mergulho leve da câmera ao pousar de pulo/queda
  leanStrafe: true,      // inclina para o lado do strafe em 1ª/3ª pessoa (cameraLeanCore)
  dipVeiculo: true,      // mergulho leve ao entrar/sair do veículo
  shakeColisao: true,    // shake proporcional ao impacto do veículo (cameraImpactoCore)
  fovFreio: true,        // FOV fecha leve ao frear forte dirigindo
  fovMaxTotal: 92,       // teto do FOV base do usuário + kick
});

export function modoPorNome(nome, padrao = 'top-down') {
  return ALIASES[String(nome ?? '').toLowerCase()] ?? padrao;
}

const suave = (t) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Resolve a posição da câmera de terceira pessoa. `raycast(origem, direcao,
// alcance)` devolve a distância até a primeira geometria sólida ou null; sem
// ele a câmera não colide (testes e modo de depuração).
export function resolverTerceiraPessoa({ alvo, yaw, pitch, distancia, ombro = PARAMETROS_TP.ombro,
  alturaPivo = PARAMETROS_TP.alturaPivo, margem = PARAMETROS_TP.margem,
  distanciaMinColisao = PARAMETROS_TP.distanciaMinColisao, raycast = null }) {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const direita = [cy, 0, -sy];
  const frente = [-sy * cp, sp, -cy * cp];
  const cabeca = [alvo[0], alvo[1] + alturaPivo, alvo[2]];
  // 1) ombro: a câmera só desloca para o lado até onde há espaço livre
  let lado = ombro;
  if (raycast && ombro !== 0) {
    const sinal = Math.sign(ombro);
    const hit = raycast(cabeca, [direita[0] * sinal, 0, direita[2] * sinal], Math.abs(ombro) + margem);
    if (hit != null) lado = sinal * Math.max(0, hit - margem);
  }
  const pivo = [cabeca[0] + direita[0] * lado, cabeca[1], cabeca[2] + direita[2] * lado];
  // 2) recuo: encurta até a primeira parede/chão/prédio atrás do pivô
  const atras = [-frente[0], -frente[1], -frente[2]];
  let d = distancia, colidiu = false;
  if (raycast) {
    const hit = raycast(pivo, atras, distancia + margem);
    if (hit != null) { d = Math.max(distanciaMinColisao, hit - Math.min(margem, hit * 0.5)); colidiu = d < distancia - 1e-6; }
  }
  let pos = [pivo[0] + atras[0] * d, pivo[1] + atras[1] * d, pivo[2] + atras[2] * d];
  // 3) segurança: o segmento cabeça → câmera também precisa estar livre (canto
  // entre o ombro e a parede). Se não estiver, recolhe a câmera por esse raio.
  if (raycast) {
    const v = [pos[0] - cabeca[0], pos[1] - cabeca[1], pos[2] - cabeca[2]], L = Math.hypot(v[0], v[1], v[2]);
    if (L > 1e-6) {
      const u = [v[0] / L, v[1] / L, v[2] / L], hit = raycast(cabeca, u, L + margem);
      if (hit != null && hit < L + Math.min(margem, hit * 0.5)) {
        const nl = Math.max(0, hit - Math.min(margem, hit * 0.5));
        pos = [cabeca[0] + u[0] * nl, cabeca[1] + u[1] * nl, cabeca[2] + u[2] * nl];
        d = Math.hypot(pos[0] - pivo[0], pos[1] - pivo[1], pos[2] - pivo[2]); colidiu = true;
      }
    }
  }
  return { pos, pivo, distancia: d, ombro: lado, colidiu, frente, ate_cabeca: Math.hypot(pos[0] - cabeca[0], pos[1] - cabeca[1], pos[2] - cabeca[2]) };
}

// Adaptador de raycast para o Rapier do jogo (physics.world). Ignora o corpo do
// jogador. RAPIER é passado para o módulo não importar o vendor (testável).
export function criarRaycastRapier(world, RAPIER, { ignorarCorpo = null } = {}) {
  return (origem, direcao, alcance) => {
    const ray = new RAPIER.Ray({ x: origem[0], y: origem[1], z: origem[2] }, { x: direcao[0], y: direcao[1], z: direcao[2] });
    const hit = world.castRay(ray, alcance, true, undefined, undefined, undefined, ignorarCorpo ?? undefined);
    return hit ? hit.timeOfImpact ?? hit.toi ?? null : null;
  };
}

export function criarCameraModos({ camera, topDown, avatar = null, raycast = null, domElement = null, parametros = {} } = {}) {
  if (!camera || !topDown) throw new Error('criarCameraModos exige camera e topDown (cameraTopDown.js)');
  const P = { ...PARAMETROS_TP, ...parametros };
  const st = {
    modo: topDown.active ? 'top-down' : 'primeira-pessoa', distancia: P.distancia, distSuave: P.distancia, alvoSuave: null,
    blend: null, yawAjustado: 0, colidiu: false, ultimoResolvido: null, trocas: 0, chaseAuto: criarEstadoChaseAuto(), chase: null,
    fovPitch: criarEstadoFovPitch(), fovSnap: null, fovBase: null, fovAplicado: null, pitchExtraAplicado: 0,
    bob: criarEstadoBob(), bobSnap: null,
    lean: criarEstadoLean(), leanSnap: null, veiculoOcupado: false,
    impacto: criarEstadoImpacto(), impactoSnap: null,
  };
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  const toArr = (t) => (Array.isArray(t) ? t : [t.x, t.y, t.z]);

  // roda do mouse = zoom da 3ª pessoa (no top-down o cameraTopDown.js já trata)
  domElement?.addEventListener('wheel', (e) => {
    if (st.modo !== 'terceira-pessoa') return;
    e.preventDefault(); st.distancia = clamp(st.distancia * Math.exp(e.deltaY * 0.0011), P.distanciaMin, P.distanciaMax);
  }, { passive: false });

  function orientacaoDaCamera() { euler.setFromQuaternion(camera.quaternion, 'YXZ'); return { yaw: euler.y, pitch: euler.x }; }
  function aplicarOrientacao(yaw, pitch, roll = 0) { camera.rotation.order = 'YXZ'; camera.rotation.set(pitch, yaw, roll); }

  // Bob de corrida + landing dip (cameraBobCore), só em 1ª pessoa a pé:
  // roll/pitch aplicados aqui; o deslocamento de posição quem soma é o
  // main (deslocamentoBobMundo), porque é ele que sincroniza a câmera
  // nos olhos neste modo. Nos outros contextos o núcleo decai neutro.
  function atualizarBob(dt, alvo, contexto) {
    st.bobSnap = passoBob(st.bob, { alvo, dt, contexto,
      bobAtivo: P.bobCorrida, dipAtivo: P.dipPouso });
    return st.bobSnap;
  }

  // Lean lateral ao strafar + dip ao entrar/sair do veículo
  // (cameraLeanCore). A ocupação é observada em todos os contextos
  // para a transição disparar uma única vez; no top-down o contexto
  // é neutro e não há dip visual.
  function atualizarLean(dt, alvo, yaw, contexto, veiculoOcupado) {
    st.veiculoOcupado = veiculoOcupado;
    st.leanSnap = passoLean(st.lean, { alvo, yaw, dt, contexto, veiculoOcupado,
      leanAtivo: P.leanStrafe, dipAtivo: P.dipVeiculo });
    return st.leanSnap;
  }

  // FOV kick + pitch de ladeira (cameraFovPitchCore). Escritor único do
  // camera.fov em todos os contextos (a pé, dirigindo, top-down): o FOV
  // base é do usuário (configurações escrevem camera.fov direto no main;
  // mudança externa é adotada como novo base) e o kick é extra temporário
  // com teto total. No top-down o contexto é neutro: o kick fecha e o
  // enquadramento volta ao base.
  // Shake de colisão + FOV de freio (cameraImpactoCore): impacto
  // próprio dirigindo (r12) e a bordo do barco (r17, contexto
  // 'barco', mais macio e sem FOV de freio); batida recebida conta
  // dirigindo (r15) e A PÉ (r16, só câmera sem empurrão); nadando
  // (r17, contexto 'nado') só a entrada na água sacode. No
  // top-down o contexto é neutro (decai sem disparar, igual ao
  // dip de veículo). O deslocamento do shake
  // entra no deslocamentoBobMundo (1ª/veículo) ou na posição da 3ª
  // a pé, e roll/pitch na decomposicaoShake.
  function atualizarImpacto(dt, alvo, contexto, batidaRecebida = null) {
    st.impactoSnap = passoImpacto(st.impacto, { alvo, dt, contexto,
      shakeAtivo: P.shakeColisao, freioAtivo: P.fovFreio,
      batidaRecebida: contexto === 'veiculo' || contexto === 'ape'
        ? batidaRecebida : null });
    return st.impactoSnap;
  }

  // Decomposicao pitch/roll do shake no quadro da camera (r14/r15,
  // reusada a pe na r16): longitudinal +1 (olhando p/ onde ia) =
  // mergulho de frente; -1 inverte p/ cabeca p/ tras. Recebida
  // (veiculo ou pedestre): a direcao e a do agressor empurrando; o
  // corpo vai com o empurrao (tranco segue a direcao), mas a cabeca
  // reage ao contrario — sinal invertido so aqui. Tetos totais por
  // clamp (roll 1,5°, pitch 1,7° = ruido 1,0° + mergulho 0,7°).
  function decomposicaoShake(yaw) {
    const snap = st.impactoSnap;
    if (!snap || (snap.roll === 0 && snap.pitch === 0 && !snap.impulso))
      return { pitch: 0, roll: 0 };
    let pitch = snap.pitch, roll = snap.roll;
    const dir = snap.direcaoImpacto;
    if (dir && snap.impulso > 0) {
      const sinal = String(snap.origemImpacto ?? '').startsWith('recebido') ? -1 : 1;
      const longitudinal = sinal * (dir[0] * -Math.sin(yaw) + dir[1] * -Math.cos(yaw));
      const lateral = sinal * (dir[0] * Math.cos(yaw) + dir[1] * -Math.sin(yaw));
      pitch = (snap.pitch + snap.mergulhoMagnitude)
        - snap.mergulhoMagnitude * longitudinal;
      roll = snap.roll - lateral * 0.017 * snap.impulso;
    }
    return { pitch: clamp(pitch, -0.03, 0.03), roll: clamp(roll, -0.026, 0.026) };
  }

  // Tranco do shake em mundo [x,z]: ruido lateral no quadro da
  // camera + tranco direcional ao longo da direcao do impacto.
  function trancoShakeMundo(yaw) {
    const lateral = st.impactoSnap?.deslocLateral ?? 0;
    const dir = st.impactoSnap?.direcaoImpacto;
    const tranco = dir ? (st.impactoSnap?.deslocDirecional ?? 0) : 0;
    return [Math.cos(yaw) * lateral + (dir ? dir[0] * tranco : 0),
      -Math.sin(yaw) * lateral + (dir ? dir[1] * tranco : 0)];
  }

  function atualizarFovPitch(dt, alvo, contexto) {
    const snap = passoFovPitch(st.fovPitch, { alvo, dt, contexto });
    if (st.fovBase == null || Math.abs(camera.fov - st.fovAplicado) > 0.05) st.fovBase = camera.fov;
    const kick = P.fovKick ? Math.min(snap.fovExtra, Math.max(0, P.fovMaxTotal - st.fovBase)) : 0;
    // frear forte fecha o FOV sobre o kick (líquido), com piso base-4,5
    const freio = P.fovFreio && contexto === 'veiculo' ? (st.impactoSnap?.fovFreio ?? 0) : 0;
    const extraEfetivo = Math.max(-4.5, kick + freio);
    const fovAlvo = st.fovBase + extraEfetivo;
    if (Math.abs(fovAlvo - camera.fov) > 0.01) { camera.fov = fovAlvo; camera.updateProjectionMatrix(); }
    st.fovAplicado = camera.fov;
    st.fovSnap = { ...snap, fovBase: st.fovBase, fovExtraEfetivo: extraEfetivo, fovFreio: freio };
    return st.fovSnap;
  }

  function ir(destino, alvo) {
    const novo = modoPorNome(destino, null);
    if (!novo || !MODOS.includes(novo)) throw new Error(`modo de câmera desconhecido: ${destino}`);
    if (novo === st.modo) return st.modo;
    const antes = st.modo;
    const from = camera.position.clone(), fromQ = camera.quaternion.clone();
    const yawTopDown = topDown.snapshot().yaw;
    // fronteira do top-down: delega ao cameraTopDown.js (guarda/restaura a orientação)
    if (antes === 'top-down') topDown.toggle(alvo);
    if (novo === 'top-down') topDown.toggle(alvo);
    st.modo = novo; st.trocas++; reiniciarChaseAuto(st.chaseAuto); st.chase = null; st.pitchExtraAplicado = 0;
    reiniciarBob(st.bob); st.bobSnap = null;
    reiniciarLean(st.lean); st.leanSnap = null;
    reiniciarImpacto(st.impacto); st.impactoSnap = null;
    if (novo === 'top-down') { st.blend = null; }
    else {
      // saindo do top-down mantém o rumo que o jogador estava vendo
      let yaw, pitch;
      if (antes === 'top-down') { yaw = yawTopDown; pitch = novo === 'terceira-pessoa' ? P.pitchInicial : 0; }
      else { ({ yaw, pitch } = orientacaoDaCamera()); if (novo === 'primeira-pessoa') pitch = clamp(pitch, -1.2, 1.2); }
      let yawAjustado = 0;
      if (novo === 'terceira-pessoa' && raycast && alvo) {
        // entrar com um prédio colado atrás deixaria a câmera colapsada na cabeça:
        // procura o rumo livre mais próximo (±90°, passo 15°) e avisa no snapshot
        const a = toArr(alvo), p0 = clamp(pitch, P.pitchMin, P.pitchMax), meta = Math.min(P.distancia, 2.6) * 0.9;
        const livre = (y) => resolverTerceiraPessoa({ alvo: a, yaw: y, pitch: p0, distancia: P.distancia, raycast, ombro: P.ombro,
          alturaPivo: P.alturaPivo, margem: P.margem, distanciaMinColisao: P.distanciaMinColisao }).ate_cabeca >= meta;
        if (!livre(yaw)) {
          for (let k = 1; k <= 6; k++) for (const sg of [1, -1]) { const y = yaw + sg * k * (Math.PI / 12); if (livre(y)) { yawAjustado = y - yaw; yaw = y; k = 99; break; } }
        }
      }
      st.yawAjustado = yawAjustado;
      aplicarOrientacao(yaw, novo === 'terceira-pessoa' ? clamp(pitch, P.pitchMin, P.pitchMax) : pitch);
      st.blend = { t: 0, from, fromQ, yaw, pitch: novo === 'terceira-pessoa' ? clamp(pitch, P.pitchMin, P.pitchMax) : pitch };
      st.alvoSuave = null; st.distSuave = P.distancia;
    }
    return st.modo;
  }

  function alvoSuavizado(alvo, dt) {
    if (!st.alvoSuave || st.blend) { st.alvoSuave = alvo.slice(); return st.alvoSuave; }
    // XZ cola no jogador (sem atraso: a câmera nunca fica atrás de uma quina que
    // o jogador já passou); só o Y é suavizado, para o autostep de 0,24 m e as
    // escadas não sacudirem a imagem
    st.alvoSuave[0] = alvo[0]; st.alvoSuave[2] = alvo[2];
    st.alvoSuave[1] += (alvo[1] - st.alvoSuave[1]) * (1 - Math.exp(-dt * 9));
    return st.alvoSuave;
  }

  // Retorna true se o módulo posicionou a câmera neste quadro (top-down ou 3ª
  // pessoa); false = primeira pessoa/veículo: quem chama sincroniza como antes.
  function update(dt, alvo, { veiculoOcupado = false, posAvatar = null,
    batidaRecebida = null, batidaRecebidaPedestre = null,
    modoAgua = null } = {}) {
    const a = toArr(alvo), pa = posAvatar ? toArr(posAvatar) : a;
    // modo do runtime da água (main passa waterRuntime.mode):
    // BARCO/NADANDO/MERGULHO viram contexto do núcleo de impacto;
    // sem água ou 'A PÉ' segue o contexto a pé de sempre
    const contextoAgua = modoAgua === 'BARCO' ? 'barco'
      : (modoAgua === 'NADANDO' || modoAgua === 'MERGULHO') ? 'nado' : 'ape';
    if (st.modo === 'top-down') {
      atualizarImpacto(dt, a, 'neutro');
      atualizarFovPitch(dt, a, 'neutro'); atualizarBob(dt, a, 'neutro');
      atualizarLean(dt, a, topDown.snapshot().yaw, 'neutro', veiculoOcupado);
      st.pitchExtraAplicado = 0;
      topDown.update(dt, a); avatar?.update(pa, !veiculoOcupado, dt); return true;
    }
    if (st.modo === 'primeira-pessoa' || veiculoOcupado) {
      atualizarImpacto(dt, a, veiculoOcupado ? 'veiculo' : contextoAgua,
        veiculoOcupado ? batidaRecebida
          : contextoAgua === 'ape' ? batidaRecebidaPedestre : null);
      const snap = atualizarFovPitch(dt, a, veiculoOcupado ? 'veiculo' : 'pe');
      const snapBob = atualizarBob(dt, a,
        veiculoOcupado || st.modo !== 'primeira-pessoa' ? 'neutro' : 'pe');
      const snapLean = atualizarLean(dt, a, orientacaoDaCamera().yaw,
        veiculoOcupado ? 'veiculo' : 'pe', veiculoOcupado);
      if (veiculoOcupado) st.pitchExtraAplicado = 0; // pitch dirigindo é o lift do alvo no veiculoDirigivel
      else if (st.modo === 'primeira-pessoa') {
        // 1ª pessoa: pitch do mouse + antecipação da ladeira + dip do
        // pouso, sem realimentar (desconta o extra do quadro anterior);
        // roll é o balanço lateral do bob correndo
        const ori = orientacaoDaCamera();
        const pitchBase = ori.pitch - st.pitchExtraAplicado;
        // shake de batida a pe (r16) entra no pitch/roll e no
        // pitchExtraAplicado: o quadro seguinte desconta, sem
        // realimentar a orientacao do mouse
        const shake = decomposicaoShake(ori.yaw);
        const pitchEfetivo = clamp(pitchBase
          + (P.pitchLadeira ? snap.pitchExtra : 0) + snapBob.pitchDip
          + shake.pitch, -1.45, 1.45);
        aplicarOrientacao(ori.yaw, pitchEfetivo,
          snapBob.roll + snapLean.roll + shake.roll);
        st.pitchExtraAplicado = pitchEfetivo - pitchBase;
      }
      avatar?.update(pa, st.modo === 'terceira-pessoa' && !veiculoOcupado, dt);
      if (st.blend && (st.modo === 'primeira-pessoa' || veiculoOcupado)) st.blend = null;
      return false;
    }
    // terceira pessoa a pé (ou a bordo/nadando: alvo segue o corpo)
    const ori = st.blend ? { yaw: st.blend.yaw, pitch: st.blend.pitch } : orientacaoDaCamera();
    // pitch base = mouse (desconta o extra de ladeira do quadro anterior);
    // o efetivo soma a antecipação e pode passar um fio dos limites
    const pitchBase = st.blend ? ori.pitch : ori.pitch - st.pitchExtraAplicado;
    const pitch = clamp(pitchBase, P.pitchMin, P.pitchMax);
    atualizarImpacto(dt, a, contextoAgua,
      contextoAgua === 'ape' ? batidaRecebidaPedestre : null);
    const snapFov = atualizarFovPitch(dt, a, 'pe');
    atualizarBob(dt, a, 'neutro');
    const snapLean = atualizarLean(dt, a, ori.yaw, 'terceira', false);
    const pitchEfetivo = st.blend ? pitch
      : clamp(pitch + (P.pitchLadeira ? snapFov.pitchExtra : 0), P.pitchMin - 0.07, P.pitchMax + 0.07);
    const centro = alvoSuavizado(a, Math.max(dt, 0.001));
    // zoom auto correndo + antecipação lateral em curva (cameraChaseCore):
    // fator temporário sobre a distância manual, que nunca é escrita aqui
    st.chase = passoChaseAuto(st.chaseAuto, { alvo: a, yaw: ori.yaw, dt });
    const distManual = Math.min(P.distanciaMax, st.distancia * st.chase.fatorZoom);
    const ombroEfetivo = P.ombro + st.chase.ombroExtra + snapLean.ombroExtra;
    const r = resolverTerceiraPessoa({ alvo: centro, yaw: ori.yaw, pitch: pitchEfetivo, distancia: st.distSuave, raycast,
      ombro: ombroEfetivo, alturaPivo: P.alturaPivo, margem: P.margem, distanciaMinColisao: P.distanciaMinColisao });
    // aproxima instantâneo (nunca atravessar), afasta suave
    const alvoDist = Math.min(distManual, r.colidiu ? r.distancia : distManual);
    if (alvoDist < st.distSuave) st.distSuave = alvoDist;
    else st.distSuave += (alvoDist - st.distSuave) * (1 - Math.exp(-dt * 5));
    const final = resolverTerceiraPessoa({ alvo: centro, yaw: ori.yaw, pitch: pitchEfetivo, distancia: Math.min(st.distSuave, distManual), raycast,
      ombro: ombroEfetivo, alturaPivo: P.alturaPivo, margem: P.margem, distanciaMinColisao: P.distanciaMinColisao });
    st.colidiu = final.colidiu; st.ultimoResolvido = final;
    // shake de batida a pe (r16) na 3a: tranco na posicao (quem
    // posiciona e este modulo; o main nao soma deslocamento aqui)
    // e pitch/roll na orientacao, tetos do decomposicaoShake
    const shake3 = decomposicaoShake(ori.yaw);
    const tranco3 = trancoShakeMundo(ori.yaw);
    if (st.blend) {
      st.blend.t += dt / P.transicaoS;
      const k = suave(st.blend.t);
      camera.position.copy(st.blend.from).lerp(v3(final.pos), k);
      camera.position.x += tranco3[0]; camera.position.z += tranco3[1];
      camera.position.y += snapLean.dipVeiculo + (st.impactoSnap?.deslocY ?? 0);
      euler.set(st.blend.pitch, st.blend.yaw, 0, 'YXZ');
      camera.quaternion.copy(st.blend.fromQ).slerp(new THREE.Quaternion().setFromEuler(euler), k);
      if (shake3.pitch || shake3.roll) {
        camera.rotateX(shake3.pitch); camera.rotateZ(shake3.roll);
      }
      if (st.blend.t >= 1) { st.blend = null; aplicarOrientacao(ori.yaw, pitch); st.pitchExtraAplicado = 0; }
    } else {
      camera.position.set(final.pos[0] + tranco3[0],
        final.pos[1] + snapLean.dipVeiculo + (st.impactoSnap?.deslocY ?? 0),
        final.pos[2] + tranco3[1]);
      aplicarOrientacao(ori.yaw, pitchEfetivo + shake3.pitch,
        snapLean.roll + shake3.roll);
      st.pitchExtraAplicado = pitchEfetivo + shake3.pitch - pitch;
    }
    avatar?.update(pa, final.ate_cabeca > P.distanciaAvatar, dt);
    return true;
  }

  return {
    update,
    set: (modo, alvo) => ir(modo, alvo),
    cycle: (alvo) => ir(MODOS[(MODOS.indexOf(st.modo) + 1) % MODOS.length], alvo),
    get mode() { return st.modo; },
    get topDownActive() { return st.modo === 'top-down'; },
    get terceiraPessoa() { return st.modo === 'terceira-pessoa'; },
    get primeiraPessoa() { return st.modo === 'primeira-pessoa'; },
    // Deslocamento de posição em coordenadas do mundo para o main
    // somar após sincronizar a câmera: em 1ª pessoa a pé, bob +
    // lean lateral + dips (pouso e veículo); com veículo ocupado
    // (1ª/3ª), só o dip de entrar/sair — a posição é do
    // veiculoDirigivel. Na 3ª a pé quem posiciona é este módulo
    // (ombro/roll/dip já aplicados no update), então aqui só o dip
    // é exposto, sem somar de novo. Top-down: zero.
    deslocamentoBobMundo() {
      if (st.modo === 'top-down' || !st.leanSnap) return [0, 0, 0];
      if (st.veiculoOcupado) {
        // dip de entrar/sair + deslocamento do shake de colisão
        const { yaw } = orientacaoDaCamera();
        const tranco = trancoShakeMundo(yaw);
        return [tranco[0],
          st.leanSnap.dipVeiculo + (st.impactoSnap?.deslocY ?? 0),
          tranco[1]];
      }
      if (st.modo !== 'primeira-pessoa') {
        return [0, st.leanSnap.dipVeiculo, 0];
      }
      // 1a a pe: bob + lean + shake de batida recebida (r16)
      const { yaw } = orientacaoDaCamera();
      const lateral = (st.bobSnap?.lateral ?? 0) + st.leanSnap.deslocLateral;
      const tranco = trancoShakeMundo(yaw);
      return [Math.cos(yaw) * lateral + tranco[0],
        (st.bobSnap?.deslocamentoY ?? 0) + st.leanSnap.dipVeiculo
          + (st.impactoSnap?.deslocY ?? 0),
        -Math.sin(yaw) * lateral + tranco[1]];
    },
    // Roll/pitch do shake de colisão sobre a orientação que o
    // veiculoDirigivel acabou de aplicar (lookAt da chase): o main
    // chama logo após vehicle.syncCamera(dt). Sem trauma é no-op
    // exato; no top-down o contexto neutro nunca gera trauma.
    aplicarShakeVeiculo() {
      const { yaw } = orientacaoDaCamera();
      const shake = decomposicaoShake(yaw);
      if (!shake.pitch && !shake.roll) return;
      camera.rotateX(shake.pitch);
      camera.rotateZ(shake.roll);
    },
    zoom(delta) { st.distancia = clamp(st.distancia * Math.exp(delta), P.distanciaMin, P.distanciaMax); return st.distancia; },
    setDistancia(v) { st.distancia = clamp(v, P.distanciaMin, P.distanciaMax); st.distSuave = Math.min(st.distSuave, st.distancia); },
    // Rodada 5 da tela de início: opções do menu inicial/pausa ligam e
    // desligam os efeitos de movimento ao vivo, sem recriar a câmera.
    // Só chaves booleanas conhecidas de PARAMETROS_TP entram; o resto é
    // ignorado (nunca inventa parâmetro). Desligar decai neutro pelos
    // próprios núcleos (bob/lean/shake), sem salto.
    setParametros(parcial = {}) {
      for (const chave of ['fovKick', 'pitchLadeira', 'bobCorrida', 'dipPouso',
        'leanStrafe', 'dipVeiculo', 'shakeColisao', 'fovFreio']) {
        if (typeof parcial?.[chave] === 'boolean') P[chave] = parcial[chave];
      }
      return { fovKick: P.fovKick, pitchLadeira: P.pitchLadeira,
        bobCorrida: P.bobCorrida, dipPouso: P.dipPouso,
        leanStrafe: P.leanStrafe, dipVeiculo: P.dipVeiculo,
        shakeColisao: P.shakeColisao, fovFreio: P.fovFreio };
    },
    snapshot: () => ({ mode: st.modo, active: st.modo === 'top-down', trocas: st.trocas,
      parametros: { fovKick: P.fovKick, pitchLadeira: P.pitchLadeira,
        bobCorrida: P.bobCorrida, dipPouso: P.dipPouso,
        leanStrafe: P.leanStrafe, dipVeiculo: P.dipVeiculo,
        shakeColisao: P.shakeColisao, fovFreio: P.fovFreio }, distancia: Math.round(st.distancia * 100) / 100,
      distanciaEfetiva: Math.round((st.ultimoResolvido?.ate_cabeca ?? st.distSuave) * 100) / 100, colidiu: st.colidiu, yawAjustadoGraus: Math.round(st.yawAjustado * 57.2958), emTransicao: Boolean(st.blend),
      chase: st.chase ? { fatorZoom: Math.round(st.chase.fatorZoom * 1000) / 1000,
        ombroExtra: Math.round(st.chase.ombroExtra * 1000) / 1000,
        velocidade: Math.round(st.chase.velocidade * 100) / 100,
        yawRate: Math.round(st.chase.yawRate * 1000) / 1000 } : null,
      fov: st.fovSnap ? { base: Math.round(st.fovSnap.fovBase * 10) / 10,
        extra: Math.round(st.fovSnap.fovExtraEfetivo * 100) / 100,
        atual: Math.round(camera.fov * 100) / 100,
        pitchExtraGraus: Math.round(st.fovSnap.pitchExtra * 57.2958 * 100) / 100,
        inclinacao: Math.round(st.fovSnap.inclinacao * 1000) / 1000,
        velocidade: Math.round(st.fovSnap.velocidade * 100) / 100,
        freio: Math.round((st.fovSnap.fovFreio ?? 0) * 100) / 100 } : null,
      impacto: st.impactoSnap ? { trauma: Math.round(st.impactoSnap.trauma * 1000) / 1000,
        rollGraus: Math.round(st.impactoSnap.roll * 57.2958 * 100) / 100,
        pitchGraus: Math.round(st.impactoSnap.pitch * 57.2958 * 100) / 100,
        deslocY: Math.round(st.impactoSnap.deslocY * 1000) / 1000,
        fovFreio: Math.round(st.impactoSnap.fovFreio * 100) / 100,
        desaceleracao: Math.round(st.impactoSnap.desaceleracao * 100) / 100,
        impactos: st.impactoSnap.impactos,
        impactosRecebidos: st.impactoSnap.impactosRecebidos ?? 0,
        ultimoRecebidoVel: Math.round((st.impactoSnap.ultimoRecebidoVel ?? 0) * 100) / 100,
        impactosRecebidosPedestre: st.impactoSnap.impactosRecebidosPedestre ?? 0,
        ultimoRecebidoPedestreVel: Math.round((st.impactoSnap.ultimoRecebidoPedestreVel ?? 0) * 100) / 100,
        impactosBarco: st.impactoSnap.impactosBarco ?? 0,
        ultimoBarcoVel: Math.round((st.impactoSnap.ultimoBarcoVel ?? 0) * 100) / 100,
        entradasAgua: st.impactoSnap.entradasAgua ?? 0,
        ultimaEntradaVel: Math.round((st.impactoSnap.ultimaEntradaVel ?? 0) * 100) / 100,
        contextoImpacto: st.impactoSnap.contexto ?? null,
        origemImpacto: st.impactoSnap.origemImpacto ?? null,
        ultimoImpactoVel: Math.round(st.impactoSnap.ultimoImpactoVel * 100) / 100,
        impulso: Math.round((st.impactoSnap.impulso ?? 0) * 1000) / 1000,
        deslocDirecional: Math.round((st.impactoSnap.deslocDirecional ?? 0) * 1000) / 1000,
        direcaoImpacto: st.impactoSnap.direcaoImpacto
          ? st.impactoSnap.direcaoImpacto.map((v) => Math.round(v * 1000) / 1000) : null } : null,
      bob: st.bobSnap ? { envelope: Math.round(st.bobSnap.envelope * 1000) / 1000,
        deslocamentoY: Math.round(st.bobSnap.deslocamentoY * 1000) / 1000,
        lateral: Math.round(st.bobSnap.lateral * 1000) / 1000,
        rollGraus: Math.round(st.bobSnap.roll * 57.2958 * 100) / 100,
        dip: Math.round(st.bobSnap.dip * 1000) / 1000,
        pousos: st.bobSnap.pousos,
        velocidade: Math.round(st.bobSnap.velocidade * 100) / 100 } : null,
      lean: st.leanSnap ? { lean: Math.round(st.leanSnap.lean * 1000) / 1000,
        velLateral: Math.round(st.leanSnap.velLateral * 100) / 100,
        rollGraus: Math.round(st.leanSnap.roll * 57.2958 * 100) / 100,
        deslocLateral: Math.round(st.leanSnap.deslocLateral * 1000) / 1000,
        ombroExtra: Math.round(st.leanSnap.ombroExtra * 1000) / 1000,
        dipVeiculo: Math.round(st.leanSnap.dipVeiculo * 1000) / 1000,
        transicoes: st.leanSnap.transicoes,
        ultimoEvento: st.leanSnap.ultimoEvento } : null,
      topDown: topDown.snapshot() }),
  };
}
