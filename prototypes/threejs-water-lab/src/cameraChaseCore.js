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
const finito = (v, padrao) => (Number.isFinite(v) ? v : padrao);
// Parametros invalidos (tau<=0/NaN, rampa invertida) divergiam o EMA
// ou geravam NaN permanente: faixa + padrao declarado.
function parametrosValidos(parametros = {}) {
  const bruto = { ...PARAMETROS_CHASE_AUTO, ...(parametros ?? {}) };
  const faixa = (chave, lo, hi) => clamp(
    finito(bruto[chave], PARAMETROS_CHASE_AUTO[chave]), lo, hi);
  const P = {
    velInicio: faixa('velInicio', 0, 30), velCheia: faixa('velCheia', 0, 30),
    ganhoMax: faixa('ganhoMax', 0, 2),
    tauAfasta: faixa('tauAfasta', 0.01, 10), tauVolta: faixa('tauVolta', 0.01, 10),
    tauVelocidade: faixa('tauVelocidade', 0.01, 10),
    yawRateMin: faixa('yawRateMin', 0, 10),
    ganhoLateral: faixa('ganhoLateral', 0, 5), lateralMax: faixa('lateralMax', 0, 5),
    tauLateral: faixa('tauLateral', 0.01, 10),
    velLateralMin: faixa('velLateralMin', 0, 30),
  };
  if (P.velCheia <= P.velInicio) P.velCheia = P.velInicio + 0.1;
  if (P.velLateralMin >= P.velCheia) P.velLateralMin = Math.max(0, P.velCheia - 0.1);
  return P;
}
const suave = (t) => { const x = clamp(finito(t, 0), 0, 1); return x * x * (3 - 2 * x); };
const ema = (atual, alvo, dt, tau) => atual + (alvo - atual) * (1 - Math.exp(-dt / tau));
const anguloCurto = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function criarEstadoChaseAuto() {
  return { ultimoAlvo: null, ultimoYaw: null, velocidade: 0, yawRate: 0, fatorZoom: 1, ombroExtra: 0 };
}

// Um passo da chase automática. `alvo` é [x,y,z] dos pés, `yaw` a orientação
// atual da câmera; devolve o fator de zoom e o ombro extra já suavizados.
// Teleporte (salto do alvo) zera velocidade/yawRate e cola no neutro sem
// salto de enquadramento além do próprio teleporte.
export function passoChaseAuto(estado, opcoes = {}) {
  const { alvo, yaw, dt, parametros = {} } = opcoes ?? {}; // null = padrão
  const P = parametrosValidos(parametros);
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  // Estado envenenado (frame anterior invalido) se recupera p/ neutro;
  // alvo/yaw invalidos nao atualizam ultimoAlvo/ultimoYaw (antes um
  // unico NaN matava zoom/ombro pelo resto da sessao).
  estado.velocidade = clamp(finito(estado.velocidade, 0), 0, 60);
  estado.yawRate = clamp(finito(estado.yawRate, 0), -4, 4);
  estado.fatorZoom = clamp(finito(estado.fatorZoom, 1), 1, 1 + P.ganhoMax);
  estado.ombroExtra = clamp(finito(estado.ombroExtra, 0), -P.lateralMax, P.lateralMax);
  if (!Array.isArray(estado.ultimoAlvo)
    || ![estado.ultimoAlvo[0], estado.ultimoAlvo[1], estado.ultimoAlvo[2]]
      .every(Number.isFinite))
    estado.ultimoAlvo = null;
  if (!Number.isFinite(estado.ultimoYaw)) estado.ultimoYaw = null;
  const alvoOk = Array.isArray(alvo)
    && [alvo[0], alvo[1], alvo[2]].every(Number.isFinite)
    && Number.isFinite(yaw);
  if (passo <= 0 || !alvoOk) {
    return { fatorZoom: estado.fatorZoom, ombroExtra: estado.ombroExtra,
      velocidade: estado.velocidade, yawRate: estado.yawRate };
  }
  if (estado.ultimoAlvo) {
    const dx = alvo[0] - estado.ultimoAlvo[0], dz = alvo[2] - estado.ultimoAlvo[2];
    const dy = alvo[1] - estado.ultimoAlvo[1];
    const velInst = Math.hypot(dx, dz) / passo;
    // Mesma régua do bob/FOV/impacto: |dy|/dt > 40 é teleporte
    // (restore Alta↔Baixa no mesmo XZ mantinha zoom/ombro fantasmas
    // de corrida/curva); queda real (≤40 m/s) não zera.
    if (velInst > 30 || Math.abs(dy) / passo > 40) { // teleporte/respawn: neutro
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
