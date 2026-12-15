// Núcleo puro da chase a pé (3ª pessoa): zoom automático correndo e
// antecipação lateral em curva fechada. Sem three — testável na VM e no PC;
// quem posiciona a câmera continua sendo o cameraModos.js.
//
// Zoom auto: fator temporário sobre a distância manual (a manual nunca é
// escrita aqui). Andar é 3,8 m/s e correr 5,0 m/s no UrbanPlayer: a zona
// morta cobre o andar, a rampa fecha no correr. Afasta com tau curto e
// volta com tau maior (não bombeia em para-e-anda), igual ao top-down r5.
//
// Antecipação lateral: em curva fechada correndo, o ombro desloca para o
// lado de dentro da curva (ombroExtra com sinal oposto ao yawRate: virar
// à esquerda, yawRate > 0, ombro diminui). Em simulação de arco R6 a
// 5 m/s, −0,45 m de ombro reduz o ângulo até o ponto 7 m à frente de
// 25,2° para 22,8° — a saída da curva entra mais cedo no enquadramento
// sem mexer na orientação (que é do mouse/jogador).

export const PARAMETROS_CHASE_AUTO = Object.freeze({
  velInicio: 4.0,       // m/s: acima do andar (3,8), zoom começa
  velCheia: 5.0,        // m/s: correr, zoom cheio
  ganhoMax: 0.5,        // +50% sobre a distância manual
  tauAfasta: 0.7,       // s
  tauVolta: 1.1,        // s
  tauVelocidade: 0.3,   // s, EMA da velocidade derivada do alvo
  yawRateMin: 0.35,     // rad/s: abaixo disso é ajuste de mira, não curva
  ganhoLateral: 0.55,    // m de ombro por rad/s (com velocidade cheia)
  lateralMax: 0.45,     // m
  tauLateral: 0.25,     // s
  velLateralMin: 4.0,   // m/s: antecipação só andando rápido/correndo
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const suave = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const ema = (atual, alvo, dt, tau) => atual + (alvo - atual) * (1 - Math.exp(-dt / tau));
const anguloCurto = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function criarEstadoChaseAuto() {
  return { ultimoAlvo: null, ultimoYaw: null, velocidade: 0, yawRate: 0, fatorZoom: 1, ombroExtra: 0 };
}

// Um passo da chase automática. `alvo` é [x,y,z] dos pés, `yaw` a orientação
// atual da câmera; devolve o fator de zoom e o ombro extra já suavizados.
// Teleporte (salto do alvo) zera velocidade/yawRate e cola no neutro sem
// salto de enquadramento além do próprio teleporte.
export function passoChaseAuto(estado, { alvo, yaw, dt, parametros = {} } = {}) {
  const P = { ...PARAMETROS_CHASE_AUTO, ...parametros };
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  if (passo <= 0 || !alvo) {
    return { fatorZoom: estado.fatorZoom, ombroExtra: estado.ombroExtra,
      velocidade: estado.velocidade, yawRate: estado.yawRate };
  }
  if (estado.ultimoAlvo) {
    const dx = alvo[0] - estado.ultimoAlvo[0], dz = alvo[2] - estado.ultimoAlvo[2];
    const velInst = Math.hypot(dx, dz) / passo;
    if (velInst > 30) { // teleporte/respawn: neutro, sem zoom fantasma
      estado.velocidade = 0; estado.yawRate = 0; estado.fatorZoom = 1; estado.ombroExtra = 0;
    } else {
      estado.velocidade = ema(estado.velocidade, velInst, passo, P.tauVelocidade);
      if (estado.ultimoYaw != null) {
        const yr = anguloCurto(yaw - estado.ultimoYaw) / passo;
        estado.yawRate = ema(estado.yawRate, clamp(yr, -4, 4), passo, P.tauLateral);
      }
    }
  }
  estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];
  estado.ultimoYaw = yaw;

  const rampa = suave((estado.velocidade - P.velInicio) / (P.velCheia - P.velInicio));
  const fatorAlvo = 1 + P.ganhoMax * rampa;
  estado.fatorZoom = ema(estado.fatorZoom, fatorAlvo, passo,
    fatorAlvo > estado.fatorZoom ? P.tauAfasta : P.tauVolta);

  const excesso = Math.max(0, Math.abs(estado.yawRate) - P.yawRateMin);
  const pesoVel = suave((estado.velocidade - P.velLateralMin) / (P.velCheia - P.velLateralMin));
  const extraAlvo = -Math.sign(estado.yawRate) *
    Math.min(P.lateralMax, excesso * P.ganhoLateral) * pesoVel;
  estado.ombroExtra = ema(estado.ombroExtra, extraAlvo, passo, P.tauLateral);

  return { fatorZoom: estado.fatorZoom, ombroExtra: estado.ombroExtra,
    velocidade: estado.velocidade, yawRate: estado.yawRate };
}

export function reiniciarChaseAuto(estado) {
  estado.ultimoAlvo = null; estado.ultimoYaw = null;
  estado.velocidade = 0; estado.yawRate = 0; estado.fatorZoom = 1; estado.ombroExtra = 0;
  return estado;
}
