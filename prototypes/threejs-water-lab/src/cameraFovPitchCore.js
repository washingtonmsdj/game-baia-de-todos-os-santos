// Núcleo puro de FOV kick + antecipação de pitch em ladeira/escada.
// Sem three — testável na VM e no PC; quem aplica na câmera é o
// cameraModos.js (FOV em todos os contextos, pitch a pé) e o
// veiculoDirigivel.js (lift do alvo da chase dirigindo).
//
// FOV kick leve: extra temporário sobre o FOV base do usuário (nunca
// escrito aqui; o teto total é do aplicador). A pé só correndo
// (andar 3,8 m/s não mexe, correr 5,0 abre +3,5°); dirigindo só em
// velocidade de rua (9→22 m/s abre +8°; ré máxima é 6 m/s, sem kick).
// Abre com tau curto e fecha com tau maior — não bombeia em
// para-e-anda, igual ao zoom auto das rodadas 5/8.
//
// Pitch em ladeira: inclinação derivada do movimento do alvo numa
// janela acumulada (soma de dy / soma da distância horizontal com
// decaimento). Subindo, a vista levanta uma fração do ângulo da
// rampa (ganho 0,35, teto ~3,7°); descendo, abaixa. Degrau de
// escada/autostep entra na média da janela, não vira solavanco;
// pulo/queda (velocidade vertical média alta) não inclina. Parado
// ou devagar o extra decai para zero — quem manda no pitch é o mouse.

export const PARAMETROS_FOV_PITCH = Object.freeze({
  pe: Object.freeze({ velInicio: 4.2, velCheia: 5.0, ganhoFov: 3.5, tauAbre: 0.7, tauFecha: 1.1,
    ganhoPitch: 0.35, pitchMax: 0.065, velPitchMin: 1.2, velPitchCheia: 2.5, velVerticalMax: 3 }),
  veiculo: Object.freeze({ velInicio: 9, velCheia: 22, ganhoFov: 8, tauAbre: 0.9, tauFecha: 1.2,
    ganhoPitch: 0.25, pitchMax: 0.05, velPitchMin: 3, velPitchCheia: 8, velVerticalMax: 8 }),
  tauVelocidade: 0.3,   // s, EMA da velocidade derivada do alvo
  tauInclinacao: 0.6,   // s, janela acumulada da inclinação (escada vira média)
  tauPitch: 0.45,       // s, suavização do pitch extra
  inclinacaoMorta: 0.04, // |dy/dist| abaixo disso é plano (4%)
  inclinacaoMax: 0.6,   // clamp da inclinação (31°)
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const suave = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const ema = (atual, alvo, dt, tau) => atual + (alvo - atual) * (1 - Math.exp(-dt / tau));

export function criarEstadoFovPitch() {
  return { ultimoAlvo: null, velocidade: 0, inclinacao: 0, fovExtra: 0, pitchExtra: 0, dyJanela: 0, distJanela: 0, velVertical: 0 };
}

const NEUTRO = (estado) => ({ fovExtra: estado.fovExtra, pitchExtra: estado.pitchExtra,
  velocidade: estado.velocidade, inclinacao: estado.inclinacao });

// Um passo. `alvo` é [x,y,z] (pés a pé, posição do carro dirigindo);
// `contexto` é 'pe', 'veiculo' ou 'neutro' (top-down/menu: tudo decai
// para zero). Teleporte zera sem kick fantasma.
export function passoFovPitch(estado, { alvo, dt, contexto = 'pe', parametros = {} } = {}) {
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  if (passo <= 0 || !alvo) return NEUTRO(estado);
  const P = { ...PARAMETROS_FOV_PITCH, ...parametros };
  const C = contexto === 'veiculo' ? P.veiculo : contexto === 'pe' ? P.pe : null;

  if (estado.ultimoAlvo) {
    const dx = alvo[0] - estado.ultimoAlvo[0];
    const dy = alvo[1] - estado.ultimoAlvo[1];
    const dz = alvo[2] - estado.ultimoAlvo[2];
    const distH = Math.hypot(dx, dz);
    const velInst = distH / passo;
    if (velInst > 30) { // teleporte/respawn: neutro imediato
      estado.velocidade = 0; estado.inclinacao = 0;
      estado.fovExtra = 0; estado.pitchExtra = 0;
      estado.dyJanela = 0; estado.distJanela = 0; estado.velVertical = 0;
      estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];
      return NEUTRO(estado);
    }
    estado.velocidade = ema(estado.velocidade, velInst, passo, P.tauVelocidade);
    // Janela acumulada: degrau de escada é spike de dy num quadro só;
    // somando dy e distância com decaimento, a razão é a inclinação
    // média do trecho. Velocidade vertical média da janela separa
    // escada/ladeira de pulo/queda.
    const decaimento = Math.exp(-passo / P.tauInclinacao);
    estado.dyJanela = estado.dyJanela * decaimento + dy;
    estado.distJanela = estado.distJanela * decaimento + distH;
    const velVerticalMedia = Math.abs(estado.dyJanela) / P.tauInclinacao;
    // EMA curta da velocidade vertical: pulo/queda sustentados passam
    // do teto em ~0,2 s; spike de degrau (1 quadro) não passa.
    estado.velVertical = ema(estado.velVertical, Math.abs(dy) / passo, passo, 0.15);
    const velVerticalMax = C ? C.velVerticalMax : 3;
    estado.inclinacao = estado.distJanela > 0.05 && velVerticalMedia <= velVerticalMax
      && estado.velVertical <= velVerticalMax
      ? clamp(estado.dyJanela / estado.distJanela, -P.inclinacaoMax, P.inclinacaoMax) : 0;
  }
  estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];

  if (!C) { // neutro: fecha o kick e o pitch sem salto
    estado.fovExtra = ema(estado.fovExtra, 0, passo, 0.5);
    estado.pitchExtra = ema(estado.pitchExtra, 0, passo, P.tauPitch);
    if (Math.abs(estado.fovExtra) < 0.01) estado.fovExtra = 0;
    if (Math.abs(estado.pitchExtra) < 0.0005) estado.pitchExtra = 0;
    return NEUTRO(estado);
  }

  const rampaFov = suave((estado.velocidade - C.velInicio) / (C.velCheia - C.velInicio));
  const fovAlvo = C.ganhoFov * rampaFov;
  estado.fovExtra = ema(estado.fovExtra, fovAlvo, passo,
    fovAlvo > estado.fovExtra ? C.tauAbre : C.tauFecha);

  const inclinacao = Math.abs(estado.inclinacao) < P.inclinacaoMorta ? 0 : estado.inclinacao;
  const pesoVel = suave((estado.velocidade - C.velPitchMin) / (C.velPitchCheia - C.velPitchMin));
  const pitchAlvo = clamp(Math.atan(inclinacao) * C.ganhoPitch, -C.pitchMax, C.pitchMax) * pesoVel;
  estado.pitchExtra = ema(estado.pitchExtra, pitchAlvo, passo,
    Math.abs(pitchAlvo) < Math.abs(estado.pitchExtra) ? P.tauPitch * 0.6 : P.tauPitch);

  return NEUTRO(estado);
}

export function reiniciarFovPitch(estado) {
  estado.ultimoAlvo = null; estado.velocidade = 0; estado.inclinacao = 0;
  estado.fovExtra = 0; estado.pitchExtra = 0;
  estado.dyJanela = 0; estado.distJanela = 0; estado.velVertical = 0;
  return estado;
}
