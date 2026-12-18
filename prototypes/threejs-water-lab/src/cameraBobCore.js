// Núcleo puro de bob de corrida + landing dip em 1ª pessoa.
// Sem three — testável na VM e no PC; quem aplica na câmera é o
// cameraModos.js (roll/pitch aqui, deslocamento de posição via
// deslocamentoBobMundo() somado pelo main na sincronização da 1ª pessoa).
//
// Bob sutil, só correndo: andar (3,8 m/s) não mexe, correr (5,0 m/s)
// balança ±2,4 cm na vertical e ±1,4 cm lateral, com roll de 0,25°.
// A fase avança pela distância percorrida (passada de 1,75 m ≈
// 2,9 passos/s correndo), não pelo relógio — parar congela a fase e
// o envelope fecha suave, sem salto nem bombeio em para-e-anda.
// No ar (pulo/queda) o envelope fecha e a fase congela.
//
// Landing dip: queda sustentada (velocidade vertical < −2 m/s por
// ≥0,14 s) que para de repente vira um mergulho curto da câmera
// (mola amortecida, pico ~4–7 cm conforme a queda, pitch acompanha
// ~1° para baixo) e recupera em <1 s sem oscilar. Degrau de escada
// é spike de 1 quadro e não dispara; ladeira descendo idem. Sem
// grounded do jogador: a detecção é pela velocidade vertical do
// alvo, igual ao gate de pulo/queda do cameraFovPitchCore.

export const PARAMETROS_BOB = Object.freeze({
  velInicio: 4.2,        // m/s, mesma zona morta do FOV kick: andar não balança
  velCheia: 5.0,         // m/s, correr = envelope cheio
  ampVertical: 0.024,    // m, ±2,4 cm correndo
  ampLateral: 0.014,     // m, ±1,4 cm, um ciclo a cada 2 passos
  rollMax: 0.0044,       // rad, 0,25°
  comprimentoPasso: 1.75, // m por passo correndo (≈2,9 Hz a 5 m/s)
  tauEnvelopeSobe: 0.35, // s
  tauEnvelopeDesce: 0.45, // s
  tauVelocidade: 0.25,   // s, EMA da velocidade horizontal derivada
  tauVelVertical: 0.05,  // s, EMA curta: spike de degrau não vira queda
  velQuedaMin: 2.0,      // m/s para baixo sustentado = no ar caindo
  tempoQuedaMin: 0.14,   // s de queda antes de aceitar pouso
  velPousoMin: 2.4,      // pico de queda mínimo para o dip (pulo ~4,4)
  impulsoPorVel: 0.17,   // m/s de impulso do dip por m/s de queda
  impulsoMax: 1.0,      // m/s, teto (queda longa não afunda sem fim)
  rigidezDip: 95,        // mola do dip (omega ≈ 9,7 rad/s)
  amortecimentoDip: 11,  // zeta ≈ 0,56: volta sem oscilar visível
  pitchDipPorMetro: 0.35, // rad de pitch para baixo por m de dip
  pitchDipMax: 0.026,    // rad, ~1,5°
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finito = (v, padrao) => (Number.isFinite(v) ? v : padrao);
const suave = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const ema = (atual, alvo, dt, tau) => atual + (alvo - atual) * (1 - Math.exp(-dt / tau));

// Parâmetros inválidos (tau ≤ 0, rampa invertida, comprimentoPasso 0,
// mola negativa) divergiam o EMA, punham a fase em Infinity e o bob em
// NaN, ou faziam o dip crescer sem fim: faixa + padrão declarado,
// igual ao cameraChaseCore/cameraMiraCore.
function parametrosValidos(parametros = {}) {
  const bruto = { ...PARAMETROS_BOB, ...(parametros ?? {}) };
  const faixa = (chave, lo, hi) =>
    clamp(finito(bruto[chave], PARAMETROS_BOB[chave]), lo, hi);
  const P = {
    velInicio: faixa('velInicio', 0, 30), velCheia: faixa('velCheia', 0, 30),
    ampVertical: faixa('ampVertical', 0, 0.5),
    ampLateral: faixa('ampLateral', 0, 0.5), rollMax: faixa('rollMax', 0, 0.5),
    comprimentoPasso: faixa('comprimentoPasso', 0.1, 10),
    tauEnvelopeSobe: faixa('tauEnvelopeSobe', 0.01, 10),
    tauEnvelopeDesce: faixa('tauEnvelopeDesce', 0.01, 10),
    tauVelocidade: faixa('tauVelocidade', 0.01, 10),
    tauVelVertical: faixa('tauVelVertical', 0.01, 10),
    velQuedaMin: faixa('velQuedaMin', 0, 30),
    tempoQuedaMin: faixa('tempoQuedaMin', 0, 5),
    velPousoMin: faixa('velPousoMin', 0, 30),
    impulsoPorVel: faixa('impulsoPorVel', 0, 2),
    impulsoMax: faixa('impulsoMax', 0, 5),
    rigidezDip: faixa('rigidezDip', 1, 1000),
    amortecimentoDip: faixa('amortecimentoDip', 0, 100),
    pitchDipPorMetro: faixa('pitchDipPorMetro', 0, 5),
    pitchDipMax: faixa('pitchDipMax', 0, 0.5),
  };
  if (P.velCheia <= P.velInicio) P.velCheia = P.velInicio + 0.1;
  return P;
}

// Fase sempre em [0, 4π): o período completo do bob é 4π (vertical
// usa sin(fase), lateral/roll usam sin(fase/2) — wrap em 2π inverteria
// o lado). Fase finita absurda (1e308 de estado mutado/restaurado)
// adotada crua nunca avançava — 1e308 + passo = 1e308 — e o bob
// ficava congelado num deslocamento fixo; sessão longa idem perdia
// precisão do seno. Mesma régua do wrap de fase do avatar/impacto.
const PERIODO_FASE = Math.PI * 4;
const normalizarFase = (fase) => (Number.isFinite(fase)
  ? ((fase % PERIODO_FASE) + PERIODO_FASE) % PERIODO_FASE : 0);

export function criarEstadoBob() {
  return { ultimoAlvo: null, velocidade: 0, velVertical: 0, envelope: 0, fase: 0,
    tempoQueda: 0, velQuedaPico: 0, dip: 0, dipVel: 0, pousos: 0, ultimoPicoDip: 0 };
}

export function reiniciarBob(estado) {
  estado.ultimoAlvo = null; estado.velocidade = 0; estado.velVertical = 0;
  estado.envelope = 0; estado.fase = 0; estado.tempoQueda = 0;
  estado.velQuedaPico = 0; estado.dip = 0; estado.dipVel = 0;
  return estado;
}

const SAIDA = (estado, pousou = false, P = PARAMETROS_BOB) => {
  const bobY = P.ampVertical * estado.envelope * Math.sin(estado.fase);
  const lateral = P.ampLateral * estado.envelope * Math.sin(estado.fase / 2);
  const roll = P.rollMax * estado.envelope * Math.sin(estado.fase / 2);
  return { deslocamentoY: bobY + estado.dip, bobY, lateral, roll,
    pitchDip: clamp(estado.dip * P.pitchDipPorMetro, -P.pitchDipMax, P.pitchDipMax * 0.3),
    envelope: estado.envelope, fase: estado.fase, velocidade: estado.velocidade,
    dip: estado.dip, pousou, pousos: estado.pousos };
};

// Um passo. `alvo` é [x,y,z] dos pés; `contexto` é 'pe' (bob/dip
// ativos), 'veiculo' ou 'neutro' (top-down/3ª pessoa/menu: envelope
// fecha e dip termina a mola sem aplicar salto ao voltar).
// `bobAtivo`/`dipAtivo` desligam cada efeito sem congelar o outro.
export function passoBob(estado, opcoes = {}) {
  // Opções null (config/save) valem o padrão declarado, sem lançar.
  const { alvo, dt, contexto = 'pe',
    bobAtivo: bobAtivoBruto = true, dipAtivo: dipAtivoBruto = true,
    parametros = {} } = opcoes ?? {};
  let bobAtivo = bobAtivoBruto, dipAtivo = dipAtivoBruto;
  // Fronteira booleana estrita: 'false' (URL/save) e truthy e ligava
  // bob/dip declarados desligados.
  bobAtivo = bobAtivo === true;
  dipAtivo = dipAtivo === true;
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  // Estado envenenado (frame anterior inválido) se recupera p/ neutro;
  // alvo inválido não amostra nem grava ultimoAlvo (antes um único
  // NaN matava bob/dip pelo resto da sessão, igual ao chase auto).
  estado.velocidade = clamp(finito(estado.velocidade, 0), 0, 60);
  estado.velVertical = clamp(finito(estado.velVertical, 0), -60, 60);
  estado.envelope = clamp(finito(estado.envelope, 0), 0, 1);
  estado.fase = normalizarFase(estado.fase);
  estado.tempoQueda = clamp(finito(estado.tempoQueda, 0), 0, 10);
  estado.velQuedaPico = clamp(finito(estado.velQuedaPico, 0), -60, 0);
  estado.dip = clamp(finito(estado.dip, 0), -0.5, 0.5);
  estado.dipVel = clamp(finito(estado.dipVel, 0), -5, 5);
  if (!Array.isArray(estado.ultimoAlvo)
    || ![estado.ultimoAlvo[0], estado.ultimoAlvo[1], estado.ultimoAlvo[2]]
      .every(Number.isFinite))
    estado.ultimoAlvo = null;
  const alvoOk = Array.isArray(alvo)
    && [alvo[0], alvo[1], alvo[2]].every(Number.isFinite);
  const P = parametrosValidos(parametros);
  if (passo <= 0 || !alvoOk) return SAIDA(estado, false, P);
  const ativo = contexto === 'pe';
  let pousou = false;

  if (estado.ultimoAlvo) {
    const dx = alvo[0] - estado.ultimoAlvo[0];
    const dy = alvo[1] - estado.ultimoAlvo[1];
    const dz = alvo[2] - estado.ultimoAlvo[2];
    const distH = Math.hypot(dx, dz);
    if (distH / passo > 30 || Math.abs(dy) / passo > 40) { // teleporte/respawn
      reiniciarBob(estado);
      estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];
      return SAIDA(estado, false, P);
    }
    estado.velocidade = ema(estado.velocidade, distH / passo, passo, P.tauVelocidade);
    estado.velVertical = ema(estado.velVertical, dy / passo, passo, P.tauVelVertical);

    // Queda sustentada × pouso: só conta com a EMA já abaixo do
    // limiar (degrau de escada é 1 quadro e não acumula tempo).
    if (ativo && estado.velVertical < -P.velQuedaMin) {
      estado.tempoQueda += passo;
      estado.velQuedaPico = Math.min(estado.velQuedaPico, estado.velVertical);
    } else if (estado.velVertical > -0.6) {
      if (ativo && dipAtivo && estado.tempoQueda >= P.tempoQuedaMin
        && estado.velQuedaPico < -P.velPousoMin) {
        estado.dipVel -= Math.min(P.impulsoMax,
          Math.abs(estado.velQuedaPico) * P.impulsoPorVel);
        estado.pousos++; pousou = true;
      }
      estado.tempoQueda = 0; estado.velQuedaPico = 0;
    }
    if (!ativo) { estado.tempoQueda = 0; estado.velQuedaPico = 0; }

    const noAr = estado.tempoQueda > 0.05 || estado.velVertical > 2.2;
    if (ativo && !noAr)
      estado.fase = normalizarFase(
        estado.fase + (distH / P.comprimentoPasso) * Math.PI * 2);
    const envelopeAlvo = ativo && bobAtivo && !noAr
      ? suave((estado.velocidade - P.velInicio) / (P.velCheia - P.velInicio)) : 0;
    estado.envelope = ema(estado.envelope, envelopeAlvo, passo,
      envelopeAlvo > estado.envelope ? P.tauEnvelopeSobe : P.tauEnvelopeDesce);
    if (estado.envelope < 0.005 && envelopeAlvo === 0) estado.envelope = 0;
  }
  estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];

  // Mola do dip em subpassos (estável mesmo com dt=0,25).
  if (estado.dip !== 0 || estado.dipVel !== 0) {
    const n = Math.max(1, Math.ceil(passo / (1 / 240)));
    const h = passo / n;
    for (let i = 0; i < n; i++) {
      const acel = -P.rigidezDip * estado.dip - P.amortecimentoDip * estado.dipVel;
      estado.dipVel += acel * h;
      estado.dip += estado.dipVel * h;
    }
    if (Math.abs(estado.dip) < 0.0005 && Math.abs(estado.dipVel) < 0.005) {
      estado.dip = 0; estado.dipVel = 0;
    }
    estado.ultimoPicoDip = Math.min(estado.ultimoPicoDip, estado.dip);
  }

  return SAIDA(estado, pousou, P);
}
