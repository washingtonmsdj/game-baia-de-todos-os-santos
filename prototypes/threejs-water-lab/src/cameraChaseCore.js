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
// Leitura/escrita protegidas campo a campo, uma única vez: getter
// hostil em opções/parâmetros/alvo/estado derrubava o passo inteiro
// (e estado congelado lançava na escrita), em vez de valer o padrão/
// neutro declarado do campo — mesma régua das opções da pausa/áudio.
const ler = (obj, campo) => {
  try { return obj?.[campo]; } catch { return undefined; }
};
// Array.isArray cru lança em proxy revogado: alvo/ultimoAlvo
// revogados derrubavam o passo, em vez de
// valerem o inválido/neutro declarado — mesma régua protegida do
// top-down/avatar/grounding.
const ehArray = (v) => {
  try { return Array.isArray(v); } catch { return false; }
};
const escrever = (obj, campo, valor) => {
  try { obj[campo] = valor; } catch { /* estado só-leitura: saída vale */ }
};
// Parametros invalidos (tau<=0/NaN, rampa invertida) divergiam o EMA
// ou geravam NaN permanente: faixa + padrao declarado.
function parametrosValidos(parametros = {}) {
  const faixa = (chave, lo, hi) => clamp(
    finito(ler(parametros, chave), PARAMETROS_CHASE_AUTO[chave]), lo, hi);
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
// Yaw sempre em [-π, π), mesma régua do avatar/top-down: yaw
// acumulado/absurdo (1e308) gravado cru em ultimoYaw fazia a
// diferença seguinte transbordar p/ Infinity e sin/cos dela
// devolver NaN — yawRate/ombroExtra NaN num quadro correndo.
const normalizarYaw = (yaw) => {
  if (yaw >= -Math.PI && yaw < Math.PI) return yaw;
  const volta = Math.PI * 2;
  return ((yaw + Math.PI) % volta + volta) % volta - Math.PI;
};

export function criarEstadoChaseAuto() {
  return { ultimoAlvo: null, ultimoYaw: null, velocidade: 0, yawRate: 0, fatorZoom: 1, ombroExtra: 0 };
}

// Um passo da chase automática. `alvo` é [x,y,z] dos pés, `yaw` a orientação
// atual da câmera; devolve o fator de zoom e o ombro extra já suavizados.
// Teleporte (salto do alvo) zera velocidade/yawRate e cola no neutro sem
// salto de enquadramento além do próprio teleporte.
export function passoChaseAuto(estado, opcoes = {}) {
  const alvoBruto = ler(opcoes, 'alvo');
  const yawBruto = ler(opcoes, 'yaw');
  const yaw = Number.isFinite(yawBruto) ? normalizarYaw(yawBruto) : yawBruto;
  const dt = ler(opcoes, 'dt');
  const P = parametrosValidos(ler(opcoes, 'parametros') ?? {});
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  // Estado envenenado (frame anterior invalido) se recupera p/ neutro;
  // alvo/yaw invalidos nao atualizam ultimoAlvo/ultimoYaw (antes um
  // unico NaN matava zoom/ombro pelo resto da sessao). Estado
  // ausente/primitivo vale o neutro declarado, sem lançar.
  const estadoOk = estado !== null
    && (typeof estado === 'object' || typeof estado === 'function');
  let velocidade = clamp(finito(ler(estado, 'velocidade'), 0), 0, 60);
  let yawRate = clamp(finito(ler(estado, 'yawRate'), 0), -4, 4);
  let fatorZoom = clamp(finito(ler(estado, 'fatorZoom'), 1), 1, 1 + P.ganhoMax);
  let ombroExtra = clamp(finito(ler(estado, 'ombroExtra'), 0),
    -P.lateralMax, P.lateralMax);
  const ultimoBruto = ler(estado, 'ultimoAlvo');
  const ultimo = ehArray(ultimoBruto)
    ? [ler(ultimoBruto, 0), ler(ultimoBruto, 1), ler(ultimoBruto, 2)] : null;
  let ultimoAlvo = ultimo && ultimo.every(Number.isFinite) ? ultimo : null;
  const ultimoYawBruto = ler(estado, 'ultimoYaw');
  let ultimoYaw = Number.isFinite(ultimoYawBruto)
    ? normalizarYaw(ultimoYawBruto) : null;
  const alvo = ehArray(alvoBruto)
    ? [ler(alvoBruto, 0), ler(alvoBruto, 1), ler(alvoBruto, 2)] : null;
  const alvoOk = alvo !== null && alvo.every(Number.isFinite)
    && Number.isFinite(yaw);
  const gravar = () => {
    if (!estadoOk) return;
    escrever(estado, 'velocidade', velocidade);
    escrever(estado, 'yawRate', yawRate);
    escrever(estado, 'fatorZoom', fatorZoom);
    escrever(estado, 'ombroExtra', ombroExtra);
    escrever(estado, 'ultimoAlvo', ultimoAlvo);
    escrever(estado, 'ultimoYaw', ultimoYaw);
  };
  if (passo <= 0 || !alvoOk) {
    gravar();
    return { fatorZoom, ombroExtra, velocidade, yawRate };
  }
  if (ultimoAlvo) {
    const dx = alvo[0] - ultimoAlvo[0], dz = alvo[2] - ultimoAlvo[2];
    const dy = alvo[1] - ultimoAlvo[1];
    const velInst = Math.hypot(dx, dz) / passo;
    // Mesma régua do bob/FOV/impacto: |dy|/dt > 40 é teleporte
    // (restore Alta↔Baixa no mesmo XZ mantinha zoom/ombro fantasmas
    // de corrida/curva); queda real (≤40 m/s) não zera.
    if (velInst > 30 || Math.abs(dy) / passo > 40) { // teleporte/respawn: neutro
      velocidade = 0; yawRate = 0; fatorZoom = 1; ombroExtra = 0;
    } else {
      velocidade = ema(velocidade, velInst, passo, P.tauVelocidade);
      if (ultimoYaw != null) {
        const yr = anguloCurto(yaw - ultimoYaw) / passo;
        yawRate = ema(yawRate, clamp(yr, -4, 4), passo, P.tauLateral);
      }
    }
  }
  ultimoAlvo = alvo;
  ultimoYaw = yaw;

  const rampa = suave((velocidade - P.velInicio) / (P.velCheia - P.velInicio));
  const fatorAlvo = 1 + P.ganhoMax * rampa;
  fatorZoom = ema(fatorZoom, fatorAlvo, passo,
    fatorAlvo > fatorZoom ? P.tauAfasta : P.tauVolta);

  const excesso = Math.max(0, Math.abs(yawRate) - P.yawRateMin);
  const pesoVel = suave((velocidade - P.velLateralMin) / (P.velCheia - P.velLateralMin));
  const extraAlvo = -Math.sign(yawRate) *
    Math.min(P.lateralMax, excesso * P.ganhoLateral) * pesoVel;
  ombroExtra = ema(ombroExtra, extraAlvo, passo, P.tauLateral);

  gravar();
  return { fatorZoom, ombroExtra, velocidade, yawRate };
}

export function reiniciarChaseAuto(estado) {
  if (estado === null
    || (typeof estado !== 'object' && typeof estado !== 'function'))
    return criarEstadoChaseAuto();
  escrever(estado, 'ultimoAlvo', null);
  escrever(estado, 'ultimoYaw', null);
  escrever(estado, 'velocidade', 0);
  escrever(estado, 'yawRate', 0);
  escrever(estado, 'fatorZoom', 1);
  escrever(estado, 'ombroExtra', 0);
  return estado;
}
