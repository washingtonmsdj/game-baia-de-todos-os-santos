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
const finito = (v, padrao) => (Number.isFinite(v) ? v : padrao);
const suave = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const ema = (atual, alvo, dt, tau) => atual + (alvo - atual) * (1 - Math.exp(-dt / tau));
// Leitura/escrita protegidas campo a campo, uma única vez: getter
// hostil em opções/parâmetros/alvo/estado derrubava o passo inteiro
// (e estado nulo/congelado lançava na leitura/escrita), em vez de
// valer o padrão/neutro declarado do campo — mesma régua do
// chase/lean/bob, os irmãos que já tinham fechado esta fronteira.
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

// Parâmetros inválidos (tau ≤ 0, rampa invertida, ganho absurdo)
// divergiam o EMA — velocidade negativa correndo — ou punham o FOV
// extra em 1e308; contexto parcial ({pe:{ganhoFov}}) apagava os
// demais campos do contexto e gerava NaN: faixa + padrão declarado
// por campo, igual ao cameraChaseCore/cameraMiraCore.
function parametrosValidos(parametros = {}) {
  const bruto = parametros ?? {};
  const contexto = (nome) => {
    const padrao = PARAMETROS_FOV_PITCH[nome];
    const parcialBruto = ler(bruto, nome);
    const faixa = (chave, lo, hi) =>
      clamp(finito(ler(parcialBruto, chave), padrao[chave]), lo, hi);
    const C = {
      velInicio: faixa('velInicio', 0, 60), velCheia: faixa('velCheia', 0, 60),
      ganhoFov: faixa('ganhoFov', 0, 30),
      tauAbre: faixa('tauAbre', 0.01, 10), tauFecha: faixa('tauFecha', 0.01, 10),
      ganhoPitch: faixa('ganhoPitch', 0, 2), pitchMax: faixa('pitchMax', 0, 0.5),
      velPitchMin: faixa('velPitchMin', 0, 60),
      velPitchCheia: faixa('velPitchCheia', 0, 60),
      velVerticalMax: faixa('velVerticalMax', 0, 60),
    };
    if (C.velCheia <= C.velInicio) C.velCheia = C.velInicio + 0.1;
    if (C.velPitchCheia <= C.velPitchMin) C.velPitchCheia = C.velPitchMin + 0.1;
    return C;
  };
  const faixa = (chave, lo, hi) => clamp(
    finito(ler(bruto, chave), PARAMETROS_FOV_PITCH[chave]), lo, hi);
  return {
    pe: contexto('pe'), veiculo: contexto('veiculo'),
    tauVelocidade: faixa('tauVelocidade', 0.01, 10),
    tauInclinacao: faixa('tauInclinacao', 0.01, 10),
    tauPitch: faixa('tauPitch', 0.01, 10),
    inclinacaoMorta: faixa('inclinacaoMorta', 0, 1),
    inclinacaoMax: faixa('inclinacaoMax', 0, 2),
  };
}

export function criarEstadoFovPitch() {
  return { ultimoAlvo: null, velocidade: 0, inclinacao: 0, fovExtra: 0, pitchExtra: 0, dyJanela: 0, distJanela: 0, velVertical: 0 };
}

const NEUTRO = (estado) => ({ fovExtra: estado.fovExtra, pitchExtra: estado.pitchExtra,
  velocidade: estado.velocidade, inclinacao: estado.inclinacao });

// Um passo. `alvo` é [x,y,z] (pés a pé, posição do carro dirigindo);
// `contexto` é 'pe', 'veiculo' ou 'neutro' (top-down/menu: tudo decai
// para zero). Teleporte zera sem kick fantasma.
// `fatorMira` (0..1, do cameraMiraCore) fecha o FOV de `fovMiraDelta`
// graus e suprime o kick de corrida na mesma proporção — a mira entra
// por aqui para este núcleo seguir o único escritor de camera.fov.
export function passoFovPitch(estado, opcoes = {}) {
  // Cada campo lido uma única vez e protegido; ilegível vale o
  // padrão declarado dele sem apagar os sãos ao lado.
  const alvoBruto = ler(opcoes, 'alvo');
  const dt = ler(opcoes, 'dt');
  const contextoLido = ler(opcoes, 'contexto');
  const contexto = contextoLido === undefined ? 'pe' : contextoLido;
  const parametros = ler(opcoes, 'parametros') ?? {};
  const fatorMira = ler(opcoes, 'fatorMira') ?? 0;
  const fovMiraDelta = ler(opcoes, 'fovMiraDelta') ?? -12;
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  // Estado envenenado se recupera p/ neutro; alvo inválido não
  // amostra nem grava ultimoAlvo (antes um único NaN matava o
  // kick/pitch pelo resto da sessão, igual ao chase auto). O passo
  // roda em locais e grava no fim: estado ausente/primitivo vale o
  // neutro declarado e estado congelado devolve a saída sem lançar.
  const ultimoBruto = ler(estado, 'ultimoAlvo');
  const ultimoLido = ehArray(ultimoBruto)
    ? [ler(ultimoBruto, 0), ler(ultimoBruto, 1), ler(ultimoBruto, 2)] : null;
  const s = {
    velocidade: clamp(finito(ler(estado, 'velocidade'), 0), 0, 60),
    inclinacao: clamp(finito(ler(estado, 'inclinacao'), 0), -1, 1),
    fovExtra: clamp(finito(ler(estado, 'fovExtra'), 0), -20, 20),
    pitchExtra: clamp(finito(ler(estado, 'pitchExtra'), 0), -0.2, 0.2),
    dyJanela: clamp(finito(ler(estado, 'dyJanela'), 0), -100, 100),
    distJanela: clamp(finito(ler(estado, 'distJanela'), 0), 0, 1000),
    velVertical: clamp(finito(ler(estado, 'velVertical'), 0), 0, 60),
    ultimoAlvo: ultimoLido && ultimoLido.every(Number.isFinite) ? ultimoLido : null,
  };
  const gravar = () => {
    for (const campo of Object.keys(s)) escrever(estado, campo, s[campo]);
    return NEUTRO(s);
  };
  const alvo = ehArray(alvoBruto)
    ? [ler(alvoBruto, 0), ler(alvoBruto, 1), ler(alvoBruto, 2)] : null;
  const alvoOk = alvo !== null && alvo.every(Number.isFinite);
  if (passo <= 0 || !alvoOk) return gravar();
  const P = parametrosValidos(parametros);
  const C = contexto === 'veiculo' ? P.veiculo : contexto === 'pe' ? P.pe : null;

  if (s.ultimoAlvo) {
    const dx = alvo[0] - s.ultimoAlvo[0];
    const dy = alvo[1] - s.ultimoAlvo[1];
    const dz = alvo[2] - s.ultimoAlvo[2];
    const distH = Math.hypot(dx, dz);
    const velInst = distH / passo;
    // Teleporte vertical (restore/checkpoint Cidade Alta↔Baixa, mesmo
    // XZ) não passava no guarda horizontal: dy gigante envenenava a
    // janela (dyJanela=1000, velVertical~6300) e suprimia o pitch da
    // ladeira por segundos, com o kick fantasma preservado. Mesma
    // régua do bob/impacto: |dy|/dt > 40 é teleporte, queda real
    // (≤40 m/s) segue só suprimindo o pitch pelo velVerticalMax.
    if (velInst > 30 || Math.abs(dy) / passo > 40) { // teleporte/respawn: neutro imediato
      s.velocidade = 0; s.inclinacao = 0;
      s.fovExtra = 0; s.pitchExtra = 0;
      s.dyJanela = 0; s.distJanela = 0; s.velVertical = 0;
      s.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];
      return gravar();
    }
    s.velocidade = ema(s.velocidade, velInst, passo, P.tauVelocidade);
    // Janela acumulada: degrau de escada é spike de dy num quadro só;
    // somando dy e distância com decaimento, a razão é a inclinação
    // média do trecho. Velocidade vertical média da janela separa
    // escada/ladeira de pulo/queda.
    const decaimento = Math.exp(-passo / P.tauInclinacao);
    s.dyJanela = s.dyJanela * decaimento + dy;
    s.distJanela = s.distJanela * decaimento + distH;
    const velVerticalMedia = Math.abs(s.dyJanela) / P.tauInclinacao;
    // EMA curta da velocidade vertical: pulo/queda sustentados passam
    // do teto em ~0,2 s; spike de degrau (1 quadro) não passa.
    s.velVertical = ema(s.velVertical, Math.abs(dy) / passo, passo, 0.15);
    const velVerticalMax = C ? C.velVerticalMax : 3;
    s.inclinacao = s.distJanela > 0.05 && velVerticalMedia <= velVerticalMax
      && s.velVertical <= velVerticalMax
      ? clamp(s.dyJanela / s.distJanela, -P.inclinacaoMax, P.inclinacaoMax) : 0;
  }
  s.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];

  if (!C) { // neutro: fecha o kick e o pitch sem salto
    s.fovExtra = ema(s.fovExtra, 0, passo, 0.5);
    s.pitchExtra = ema(s.pitchExtra, 0, passo, P.tauPitch);
    if (Math.abs(s.fovExtra) < 0.01) s.fovExtra = 0;
    if (Math.abs(s.pitchExtra) < 0.0005) s.pitchExtra = 0;
    return gravar();
  }

  const mira = clamp(Number.isFinite(fatorMira) ? fatorMira : 0, 0, 1);
  const rampaFov = suave((s.velocidade - C.velInicio) / (C.velCheia - C.velInicio));
  // Delta da mira fora da faixa do cameraMiraCore (±30°) não pode
  // pôr o FOV extra em 1e308 num quadro só.
  const fovAlvo = C.ganhoFov * rampaFov * (1 - mira)
    + clamp(finito(fovMiraDelta, -12), -30, 30) * mira;
  // Mirando, o blend já suaviza o alvo: tau curto só acompanha, sem
  // somar o atraso do fecha-kick (1,1 s) por cima da entrada da mira.
  s.fovExtra = ema(s.fovExtra, fovAlvo, passo,
    mira > 0.01 ? 0.08 : fovAlvo > s.fovExtra ? C.tauAbre : C.tauFecha);

  const inclinacao = Math.abs(s.inclinacao) < P.inclinacaoMorta ? 0 : s.inclinacao;
  const pesoVel = suave((s.velocidade - C.velPitchMin) / (C.velPitchCheia - C.velPitchMin));
  const pitchAlvo = clamp(Math.atan(inclinacao) * C.ganhoPitch, -C.pitchMax, C.pitchMax) * pesoVel;
  s.pitchExtra = ema(s.pitchExtra, pitchAlvo, passo,
    Math.abs(pitchAlvo) < Math.abs(s.pitchExtra) ? P.tauPitch * 0.6 : P.tauPitch);

  return gravar();
}

export function reiniciarFovPitch(estado) {
  if (!estado || typeof estado !== 'object') return criarEstadoFovPitch();
  const neutro = criarEstadoFovPitch();
  for (const campo of Object.keys(neutro)) escrever(estado, campo, neutro[campo]);
  return estado;
}
