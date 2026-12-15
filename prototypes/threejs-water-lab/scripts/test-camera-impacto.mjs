// Shake de colisão do veículo + FOV ao frear forte.
// Simulação determinística do núcleo puro (sem three): roda na VM e no PC.
// Física conferida no veiculoCore: freio 12 m/s², freio de mão ×(1-4dt),
// arrasto 0,072·v, colisão zera a velocidade e reverte a posição no quadro.
import { criarEstadoImpacto, passoImpacto, reiniciarImpacto } from '../src/cameraImpactoCore.js';

let ok = 0, total = 0;
const check = (nome, cond, extra = '') => { total++; if (cond) ok++; else console.log(`FALHOU ${nome} ${extra}`); };
const dt = 1 / 60;
const graus = (rad) => rad * 57.2958;

// dirige com perfil de velocidade v(t) para +X; devolve estatísticas
function dirigir(estado, perfil, seg, opts = {}) {
  let r, x = estado.ultimoAlvo?.[0] ?? 0;
  const st = { rollMax: 0, pitchMin: 0, yMax: 0, traumaMax: 0, fovFreioMin: 0, desacelMin: 0 };
  for (let t = 0; t < seg; t += dt) {
    x += perfil(t) * dt;
    r = passoImpacto(estado, { alvo: [x, 0, 0], dt, contexto: 'veiculo', ...opts });
    st.rollMax = Math.max(st.rollMax, Math.abs(graus(r.roll)));
    st.pitchMin = Math.min(st.pitchMin, graus(r.pitch));
    st.yMax = Math.max(st.yMax, Math.abs(r.deslocY));
    st.traumaMax = Math.max(st.traumaMax, r.trauma);
    st.fovFreioMin = Math.min(st.fovFreioMin, r.fovFreio);
    st.desacelMin = Math.min(st.desacelMin, r.desaceleracao);
  }
  return { r, ...st };
}
const constante = (v) => () => v;
// acelera até v, mantém, e no instante tc a posição congela (colisão)
const bate = (v, tc) => (t) => (t < tc ? v : 0);

// 1) impacto proporcional: 5 m/s sacode pouco, 12 m/s sacode cheio,
//    tetos respeitados, recupera em ~1,2 s sem resíduo
let e = criarEstadoImpacto();
dirigir(e, constante(5), 1);
let s = dirigir(e, bate(5, 0), 0.6);
check('impacto 5 m/s leve', s.r.impactos === 1 && s.traumaMax > 0.25 && s.traumaMax < 0.45
  && s.rollMax > 0.15 && s.rollMax < 0.5,
  `trauma=${s.traumaMax.toFixed(2)} roll=${s.rollMax.toFixed(2)}°`);
console.log(`impacto 5 m/s: trauma=${s.traumaMax.toFixed(2)} rollMax=${s.rollMax.toFixed(2)}° pitchMin=${s.pitchMin.toFixed(2)}°`);
e = criarEstadoImpacto();
dirigir(e, constante(12), 1);
s = dirigir(e, bate(12, 0), 0.6);
check('impacto 12 m/s cheio nos tetos', s.r.impactos === 1 && s.traumaMax > 0.9
  && s.rollMax > 0.9 && s.rollMax <= 1.51 && s.yMax <= 0.051 && s.pitchMin < -0.5,
  `trauma=${s.traumaMax.toFixed(2)} roll=${s.rollMax.toFixed(2)}° y=${(s.yMax * 100).toFixed(1)}cm pitch=${s.pitchMin.toFixed(2)}°`);
console.log(`impacto 12 m/s: trauma=${s.traumaMax.toFixed(2)} rollMax=${s.rollMax.toFixed(2)}° yMax=${(s.yMax * 100).toFixed(1)}cm pitchMin=${s.pitchMin.toFixed(2)}°`);
s = dirigir(e, constante(0), 1.5);
check('shake recupera sem resíduo', s.r.trauma === 0 && s.r.roll === 0 && s.r.deslocY === 0
  && Math.abs(s.r.pitch) < 0.001, `trauma=${s.r.trauma}`);

// 2) encostada leve e encostado acelerando contra a parede não sacodem
e = criarEstadoImpacto();
dirigir(e, constante(2.5), 1);
s = dirigir(e, bate(2.5, 0), 0.5);
check('encostada 2,5 m/s sem shake', s.r.impactos === 0 && s.traumaMax === 0,
  `impactos=${s.r.impactos}`);
e = criarEstadoImpacto();
// parede: cada quadro anda o que acelerou (7·dt) e a posição reverte
s = dirigir(e, (t) => (Math.floor(t / dt) % 2 === 0 ? 7 * dt : 0), 2);
check('acelerando encostado não sacode em loop', s.r.impactos === 0 && s.traumaMax === 0,
  `impactos=${s.r.impactos}`);

// 3) frear forte não é impacto, mas fecha o FOV; soltar o acelerador
//    (só arrasto) não fecha; freio de mão fecha sem impacto
e = criarEstadoImpacto();
dirigir(e, constante(20), 2);
s = dirigir(e, (t) => Math.max(0, 20 - 12.7 * t), 1.2); // freio cheio + arrasto
check('freio forte sem impacto', s.r.impactos === 0 && s.traumaMax === 0,
  `impactos=${s.r.impactos}`);
check('freio forte fecha FOV', s.fovFreioMin < -3 && s.fovFreioMin >= -4.01,
  `fovFreioMin=${s.fovFreioMin.toFixed(2)}° desacel=${s.desacelMin.toFixed(1)}`);
console.log(`freio 20→0: fovFreioMin=${s.fovFreioMin.toFixed(2)}° desacelMin=${s.desacelMin.toFixed(1)} m/s²`);
s = dirigir(e, constante(0), 2);
check('parado FOV de freio volta', s.r.fovFreio === 0, `fovFreio=${s.r.fovFreio}`);
e = criarEstadoImpacto();
dirigir(e, constante(20), 2);
s = dirigir(e, (t) => 20 * Math.exp(-0.072 * t), 2); // só arrasto
check('soltar acelerador não fecha FOV', s.fovFreioMin > -0.05 && s.r.impactos === 0,
  `fovFreioMin=${s.fovFreioMin.toFixed(2)}° desacel=${s.desacelMin.toFixed(1)}`);
e = criarEstadoImpacto();
dirigir(e, constante(20), 2);
s = dirigir(e, (t) => 20 * Math.pow(Math.max(0, 1 - 4 * dt), t / dt), 1); // freio de mão
check('freio de mão fecha sem impacto', s.r.impactos === 0 && s.fovFreioMin < -3,
  `impactos=${s.r.impactos} fovFreioMin=${s.fovFreioMin.toFixed(2)}°`);

// 4) impacto não vira FOV de freio espúrio; ré batendo sacode;
//    parar a ré rápido não fecha FOV (abaixo da velocidade de rua)
e = criarEstadoImpacto();
dirigir(e, constante(15), 1);
s = dirigir(e, bate(15, 0), 0.8);
check('impacto sem FOV de freio espúrio', s.r.impactos === 1 && s.fovFreioMin > -0.05,
  `fovFreioMin=${s.fovFreioMin.toFixed(2)}°`);
e = criarEstadoImpacto();
dirigir(e, constante(-6), 1); // ré máxima
s = dirigir(e, bate(-6, 0), 0.6);
check('batida de ré sacode', s.r.impactos === 1 && s.traumaMax > 0.35 && s.traumaMax < 0.6,
  `trauma=${s.traumaMax.toFixed(2)}`);
e = criarEstadoImpacto();
dirigir(e, constante(-6), 1);
s = dirigir(e, (t) => Math.min(0, -6 + 7 * t), 1); // para a ré com W
check('parar a ré não fecha FOV', s.fovFreioMin > -0.05 && s.r.impactos === 0,
  `fovFreioMin=${s.fovFreioMin.toFixed(2)}°`);

// 5) contexto neutro/top-down não dispara; teleporte/reset zera;
//    desligado conta o impacto mas não sacode nem fecha FOV
e = criarEstadoImpacto();
dirigir(e, constante(12), 1, { contexto: 'neutro' });
s = dirigir(e, bate(12, 0), 0.5, { contexto: 'neutro' });
check('neutro não dispara', s.r.impactos === 0 && s.traumaMax === 0, `impactos=${s.r.impactos}`);
e = criarEstadoImpacto();
dirigir(e, constante(12), 1);
let r = passoImpacto(e, { alvo: [500, 0, 0], dt, contexto: 'veiculo' }); // reset
check('teleporte sem shake fantasma', r.impactos === 0 && r.trauma === 0 && r.fovFreio === 0,
  `impactos=${r.impactos}`);
e = criarEstadoImpacto();
dirigir(e, constante(12), 1, { shakeAtivo: false, freioAtivo: false });
s = dirigir(e, bate(12, 0), 0.6, { shakeAtivo: false, freioAtivo: false });
check('desligado conta sem sacudir', s.r.impactos === 1 && s.traumaMax === 0
  && s.rollMax === 0 && s.fovFreioMin === 0,
  `impactos=${s.r.impactos} trauma=${s.traumaMax}`);

// 6) dt grande estável; reiniciar zera
e = criarEstadoImpacto();
let x = 0;
for (let t = 0; t < 2; t += 0.25) { x += 12 * 0.25; r = passoImpacto(e, { alvo: [x, 0, 0], dt: 0.25, contexto: 'veiculo' }); }
r = passoImpacto(e, { alvo: [x, 0, 0], dt: 0.25, contexto: 'veiculo' });
check('dt=0,25 detecta impacto estável', r.impactos === 1 && Number.isFinite(r.roll)
  && Math.abs(graus(r.roll)) <= 1.51, `impactos=${r.impactos} roll=${graus(r.roll).toFixed(2)}°`);
reiniciarImpacto(e);
r = passoImpacto(e, { alvo: [x, 0, 0], dt, contexto: 'veiculo' });
check('reiniciar zera', r.impactos === 0 && r.trauma === 0, `impactos=${r.impactos}`);

// 6b) direcional (r14): direção = deslocamento pré-impacto; tranco
//     ao longo dela oscila e decai; ré inverte a direção; segundo
//     impacto oposto atualiza; sem movimento prévio não inventa direção
{
  const dirigirDir = (estado, dir, v, seg) => {
    let r; let [x, z] = estado.ultimoAlvo ? [estado.ultimoAlvo[0], estado.ultimoAlvo[2]] : [0, 0];
    for (let t = 0; t < seg; t += dt) { x += dir[0] * v * dt; z += dir[1] * v * dt;
      r = passoImpacto(estado, { alvo: [x, 0, z], dt, contexto: 'veiculo' }); }
    return r;
  };
  let e = criarEstadoImpacto();
  dirigirDir(e, [1, 0], 10, 1);
  let r = dirigirDir(e, [1, 0], 0, dt); // quadro do impacto
  check('direcional frente +X', r.impactos === 1 && r.direcaoImpacto?.[0] > 0.99
    && Math.abs(r.direcaoImpacto[1]) < 0.01 && r.impulso > 0.7
    && r.deslocDirecional > 0.03 && r.deslocDirecional <= 0.046,
    `dir=${r.direcaoImpacto} impulso=${r.impulso.toFixed(2)} tranco=${(r.deslocDirecional*100).toFixed(1)}cm`);
  let minTranco = 0, maxTranco = 0;
  for (let t = 0; t < 1.2; t += dt) { r = passoImpacto(e, { alvo: e.ultimoAlvo, dt, contexto: 'veiculo' });
    minTranco = Math.min(minTranco, r.deslocDirecional); maxTranco = Math.max(maxTranco, r.deslocDirecional); }
  check('direcional oscila e decai sem resíduo', minTranco < -0.005 && r.impulso === 0
    && r.deslocDirecional === 0, `min=${(minTranco*100).toFixed(1)}cm impulso=${r.impulso}`);
  console.log(`direcional +X: tranco max=${(maxTranco*100).toFixed(1)}cm min=${(minTranco*100).toFixed(1)}cm`);
  // diagonal e ré: direção acompanha o movimento, não o heading
  e = criarEstadoImpacto();
  dirigirDir(e, [0.6, -0.8], 10, 1);
  r = dirigirDir(e, [0.6, -0.8], 0, dt);
  check('direcional diagonal', Math.abs(r.direcaoImpacto[0] - 0.6) < 0.01
    && Math.abs(r.direcaoImpacto[1] + 0.8) < 0.01, `dir=${r.direcaoImpacto}`);
  dirigirDir(e, [-0.6, 0.8], 0, 1.5); // espera decair parado
  dirigirDir(e, [-0.6, 0.8], 8, 1);   // ré no sentido oposto
  r = dirigirDir(e, [-0.6, 0.8], 0, dt);
  check('direcional ré atualiza direção', r.impactos === 2
    && Math.abs(r.direcaoImpacto[0] + 0.6) < 0.01
    && Math.abs(r.direcaoImpacto[1] - 0.8) < 0.01, `dir=${r.direcaoImpacto} impactos=${r.impactos}`);
  // troca de contexto com salto do alvo (entrar no carro, dt grande
  // de headless) não vira impacto fantasma no quadro seguinte
  e = criarEstadoImpacto();
  passoImpacto(e, { alvo: [0, 0, 0], dt: 0.25, contexto: 'neutro' });
  passoImpacto(e, { alvo: [4.85, 0, 0], dt: 0.25, contexto: 'veiculo' });
  r = passoImpacto(e, { alvo: [4.85, 0, 0], dt: 0.25, contexto: 'veiculo' });
  check('entrar no carro sem impacto fantasma', r.impactos === 0 && r.trauma === 0,
    `impactos=${r.impactos} trauma=${r.trauma}`);
  // desligado: conta impacto, impulso zero
  e = criarEstadoImpacto();
  dirigirDir(e, [1, 0], 10, 1);
  r = passoImpacto(e, { alvo: e.ultimoAlvo, dt, contexto: 'veiculo', shakeAtivo: false });
  check('direcional desligado neutro', r.impactos === 1 && r.impulso === 0
    && r.deslocDirecional === 0, `impulso=${r.impulso}`);
}

// 6c) batida recebida parado (r15): evento do veiculoDirigivel com
//     velocidade/direcao do agressor. Calibracao: trauma 0,85x o da
//     propria, limiar 2 m/s, cooldown 0,75 s, evento velho descartado
{
  const parado = (estado, seg, opts = {}) => {
    let r;
    for (let t = 0; t < seg; t += dt)
      r = passoImpacto(estado, { alvo: [0, 0, 0], dt, contexto: 'veiculo', ...opts });
    return r;
  };
  let e = criarEstadoImpacto();
  parado(e, 0.5);
  let r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 6, direcao: [1, 0], idadeMs: 16 } });
  check('recebida 6 m/s parado sacode calibrado', r.impactosRecebidos === 1
    && r.origemImpacto === 'recebido' && r.trauma > 0.3 && r.trauma < 0.42
    && r.direcaoImpacto?.[0] > 0.99 && r.deslocDirecional > 0.01,
    `trauma=${r.trauma.toFixed(3)} impulso=${r.impulso.toFixed(3)} tranco=${(r.deslocDirecional*100).toFixed(1)}cm`);
  console.log(`recebida 6 m/s: trauma=${r.trauma.toFixed(3)} (propria seria 0,45) tranco=${(r.deslocDirecional*100).toFixed(1)}cm`);
  // overlap persistente: evento repetido no cooldown nao empilha
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 6, direcao: [1, 0], idadeMs: 16 } });
  check('recebida cooldown anti-loop', r.impactosRecebidos === 1,
    `recebidos=${r.impactosRecebidos}`);
  parado(e, 0.9);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 6, direcao: [0, 1], idadeMs: 16 } });
  check('recebida apos cooldown conta de novo', r.impactosRecebidos === 2
    && Math.abs(r.direcaoImpacto[1] - 1) < 0.01, `recebidos=${r.impactosRecebidos}`);
  // encostada de fila, evento velho, neutro: nada
  e = criarEstadoImpacto(); parado(e, 0.5);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 1.5, direcao: [1, 0], idadeMs: 16 } });
  check('recebida encostada 1,5 m/s sem shake', r.impactosRecebidos === 0 && r.trauma === 0,
    `recebidos=${r.impactosRecebidos}`);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 8, direcao: [1, 0], idadeMs: 2000 } });
  check('recebida evento velho descartado', r.impactosRecebidos === 0 && r.trauma === 0,
    `recebidos=${r.impactosRecebidos}`);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'neutro',
    batidaRecebida: { velocidade: 8, direcao: [1, 0], idadeMs: 16 } });
  check('recebida neutro nao dispara', r.impactosRecebidos === 0 && r.trauma === 0,
    `recebidos=${r.impactosRecebidos}`);
  // teto calibrado: recebida a 12 m/s nao passa de 0,85 de trauma
  e = criarEstadoImpacto(); parado(e, 0.5);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 12, direcao: [1, 0], idadeMs: 16 } });
  check('recebida 12 m/s teto 0,85', r.trauma > 0.75 && r.trauma <= 0.851,
    `trauma=${r.trauma.toFixed(3)}`);
  // desligado: conta, nao sacode
  e = criarEstadoImpacto(); parado(e, 0.5, { shakeAtivo: false });
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo', shakeAtivo: false,
    batidaRecebida: { velocidade: 8, direcao: [1, 0], idadeMs: 16 } });
  check('recebida desligado conta sem sacudir', r.impactosRecebidos === 1
    && r.trauma === 0 && r.impulso === 0, `trauma=${r.trauma}`);
}

// 7) integração: cameraModos real (three) — dirigindo ocupado, colisão
//    sacode via aplicarShakeVeiculo + deslocamento, freio fecha o FOV
//    líquido. Na VM sem three pula.
try {
  const THREE = await import('three');
  const { criarCameraModos } = await import('../src/cameraModos.js');
  const topDown = { active: true, toggle() { this.active = !this.active; },
    update() {}, snapshot: () => ({ yaw: 0, active: true }) };
  const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const modos = criarCameraModos({ camera, topDown });
  modos.set('terceira-pessoa', [0, 0, 0]);
  // dirige a 20 m/s ocupado; main posiciona via syncCamera (lookAt) —
  // aqui o lookAt é simulado zerando a rotação antes do shake
  x = 0;
  for (let t = 0; t < 3; t += dt) { x += 20 * dt; modos.update(dt, [x, 0, 0], { veiculoOcupado: true }); }
  let snap = modos.snapshot();
  check('integração kick dirigindo', snap.fov.extra > 6 && snap.impacto.impactos === 0,
    `fovExtra=${snap.fov.extra} atual=${snap.fov.atual}`);
  // freia forte 20→8: FOV líquido fecha bem abaixo do kick sozinho
  let fovFreioMin = 0, fovMin = Infinity;
  for (let t = 0; t < 1; t += dt) {
    x += Math.max(8, 20 - 12.7 * t) * dt;
    modos.update(dt, [x, 0, 0], { veiculoOcupado: true });
    fovFreioMin = Math.min(fovFreioMin, modos.snapshot().fov.freio);
    fovMin = Math.min(fovMin, camera.fov);
  }
  snap = modos.snapshot();
  check('integração freio fecha FOV líquido', fovFreioMin < -2.5 && snap.impacto.impactos === 0
    && fovMin >= 68 - 4.51,
    `freio=${fovFreioMin.toFixed(2)}° fovMin=${fovMin.toFixed(2)}`);
  // volta a 12 m/s e bate: shake roll/pitch + deslocamento Y
  for (let t = 0; t < 2; t += dt) { x += 12 * dt; modos.update(dt, [x, 0, 0], { veiculoOcupado: true }); }
  let rollMax = 0, yOsc = 0;
  for (let t = 0; t < 0.8; t += dt) {
    modos.update(dt, [x, 0, 0], { veiculoOcupado: true }); // posição congelada = colisão
    camera.rotation.set(0, 0, 0); // lookAt do syncCamera
    modos.aplicarShakeVeiculo();
    rollMax = Math.max(rollMax, Math.abs(graus(camera.rotation.z)));
    yOsc = Math.max(yOsc, Math.abs(modos.deslocamentoBobMundo()[1]));
  }
  snap = modos.snapshot();
  check('integração colisão sacode', snap.impacto.impactos === 1
    && snap.impacto.ultimoImpactoVel > 11 && rollMax > 0.5 && rollMax <= 1.51 && yOsc > 0.01,
    `impactos=${snap.impacto.impactos} vel=${snap.impacto.ultimoImpactoVel} roll=${rollMax.toFixed(2)}° y=${(yOsc * 100).toFixed(1)}cm`);
  for (let t = 0; t < 2; t += dt) modos.update(dt, [x, 0, 0], { veiculoOcupado: true });
  snap = modos.snapshot();
  camera.rotation.set(0, 0, 0); modos.aplicarShakeVeiculo();
  check('integração shake recupera', snap.impacto.trauma === 0 && camera.rotation.z === 0,
    `trauma=${snap.impacto.trauma}`);

  // batida recebida parado (r15): agressor empurrando no sentido do
  // olhar (-Z com yaw 0, batida atras) joga a cabeca para tras
  // (pitch +), tranco desloca no sentido do empurrao (-Z)
  {
    const camera3 = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
    const modos3 = criarCameraModos({ camera: camera3, topDown });
    modos3.set('terceira-pessoa', [0, 0, 0]);
    for (let t = 0; t < 0.5; t += dt) modos3.update(dt, [0, 0, 0], { veiculoOcupado: true });
    modos3.update(dt, [0, 0, 0], { veiculoOcupado: true,
      batidaRecebida: { velocidade: 8, direcao: [0, -1], idadeMs: 16 } });
    let pitchMax = 0, trancoZMin = 0;
    for (let t = 0; t < 0.4; t += dt) {
      modos3.update(dt, [0, 0, 0], { veiculoOcupado: true });
      camera3.rotation.set(0, 0, 0); modos3.aplicarShakeVeiculo();
      pitchMax = Math.max(pitchMax, graus(camera3.rotation.x));
      trancoZMin = Math.min(trancoZMin, modos3.deslocamentoBobMundo()[2]);
    }
    const snap3 = modos3.snapshot();
    check('integração recebida atrás cabeça p/ trás', snap3.impacto.impactosRecebidos === 1
      && snap3.impacto.origemImpacto === 'recebido' && pitchMax > 0.15
      && pitchMax <= 1.71 && trancoZMin < -0.005,
      `recebidos=${snap3.impacto.impactosRecebidos} pitchMax=${pitchMax.toFixed(2)}° trancoZ=${(trancoZMin*100).toFixed(1)}cm`);
    console.log(`integração recebida: pitchMax=${pitchMax.toFixed(2)}° trancoZMin=${(trancoZMin*100).toFixed(1)}cm`);
  }
  // desligado via parâmetros
  const camera2 = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const modos2 = criarCameraModos({ camera: camera2, topDown,
    parametros: { shakeColisao: false, fovFreio: false } });
  modos2.set('terceira-pessoa', [0, 0, 0]);
  x = 0;
  for (let t = 0; t < 2; t += dt) { x += 15 * dt; modos2.update(dt, [x, 0, 0], { veiculoOcupado: true }); }
  rollMax = 0;
  for (let t = 0; t < 0.8; t += dt) {
    modos2.update(dt, [x, 0, 0], { veiculoOcupado: true });
    camera2.rotation.set(0, 0, 0); modos2.aplicarShakeVeiculo();
    rollMax = Math.max(rollMax, Math.abs(camera2.rotation.z));
  }
  check('integração desligado neutro', rollMax === 0
    && modos2.snapshot().impacto.trauma === 0 && modos2.snapshot().fov.freio === 0,
    `roll=${rollMax}`);
  console.log(`integração: impacto=${JSON.stringify(snap.impacto)} fov=${JSON.stringify(snap.fov)}`);
} catch (err) {
  if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
  console.log('integração pulada (sem three)');
}

console.log(`test-camera-impacto ${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
