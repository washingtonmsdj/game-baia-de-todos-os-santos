// Núcleo puro de lean lateral ao strafar + dip ao entrar/sair do veículo.
// Sem three — testável na VM e no PC; quem aplica na câmera é o
// cameraModos.js (roll/ombro aqui, deslocamento de posição via
// deslocamentoBobMundo() somado pelo main na sincronização).
//
// Lean: a velocidade do alvo é decomposta no referencial da câmera
// (direita = [cos yaw, 0, -sin yaw]); só a componente lateral conta.
// Andar para frente não inclina; strafar inclina o corpo para o lado
// do strafe — roll de até 1,2° em 1ª pessoa (0,72° em 3ª, onde o
// ombro também desloca até 14 cm para o lado do strafe, com o
// raycast do resolver cuidando da colisão). Zona morta de 0,6 m/s
// ignora deriva/diagonal leve; saturação em 3,8 m/s (strafe
// andando já inclina cheio, correndo não inclina mais). Virar o
// mouse correndo gera componente lateral aparente transitória: as
// duas EMAs (velocidade e lean) limitam a resposta a um inclinar
// suave para dentro da curva, sem oscilação.
//
// Dip de veículo: a transição de ocupação (entrar/sair) dispara um
// mergulho curto da câmera (mesma mola amortecida do landing dip:
// pico ~3–5 cm, recupera em <1 s sem oscilar) — o "assentar" no
// banco ao entrar e o "firmar" ao sair, este menor. O impulso não
// empilha (spam de E não afunda a câmera sem fim) e a primeira
// observação de ocupação não dispara (spawn já no veículo não
// mergulha). Entrar/sair teleporta o jogador (placePlayer): o
// quadro da transição não amostra velocidade, para o salto de
// posição não virar lean fantasma.

export const PARAMETROS_LEAN = Object.freeze({
  velLateralInicio: 0.6,  // m/s, zona morta: deriva não inclina
  velLateralCheia: 3.8,   // m/s, strafe andando = lean cheio
  rollMax: 0.021,         // rad, 1,2° em 1ª pessoa
  fatorRollTerceira: 0.6, // 3ª pessoa inclina menos (0,72°)
  deslocLateralMax: 0.035, // m, olhos deslocam 3,5 cm para o strafe (1ª)
  ombroMax: 0.14,         // m, ombro desloca 14 cm para o strafe (3ª)
  tauVelLateral: 0.12,    // s, EMA da velocidade lateral derivada
  tauLean: 0.16,          // s, EMA do lean normalizado -1..1
  impulsoEntrar: 0.65,    // m/s de impulso do dip ao entrar
  impulsoSair: 0.5,       // m/s ao sair (menor: já está em pé)
  rigidezDip: 95,         // mesma mola do landing dip (omega ≈ 9,7)
  amortecimentoDip: 11,   // zeta ≈ 0,56: volta sem oscilar visível
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finito = (v, padrao) => (Number.isFinite(v) ? v : padrao);
const suave = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const ema = (atual, alvo, dt, tau) => atual + (alvo - atual) * (1 - Math.exp(-dt / tau));

// Parâmetros inválidos (tau ≤ 0, rampa invertida, mola negativa)
// divergiam o EMA — strafe para a direita inclina para a esquerda —
// ou faziam o dip crescer sem fim: faixa + padrão declarado, igual
// ao cameraChaseCore/cameraMiraCore.
function parametrosValidos(parametros = {}) {
  const bruto = { ...PARAMETROS_LEAN, ...(parametros ?? {}) };
  const faixa = (chave, lo, hi) =>
    clamp(finito(bruto[chave], PARAMETROS_LEAN[chave]), lo, hi);
  const P = {
    velLateralInicio: faixa('velLateralInicio', 0, 30),
    velLateralCheia: faixa('velLateralCheia', 0, 30),
    rollMax: faixa('rollMax', 0, 0.5),
    fatorRollTerceira: faixa('fatorRollTerceira', 0, 2),
    deslocLateralMax: faixa('deslocLateralMax', 0, 1),
    ombroMax: faixa('ombroMax', 0, 2),
    tauVelLateral: faixa('tauVelLateral', 0.01, 10),
    tauLean: faixa('tauLean', 0.01, 10),
    impulsoEntrar: faixa('impulsoEntrar', 0, 5),
    impulsoSair: faixa('impulsoSair', 0, 5),
    rigidezDip: faixa('rigidezDip', 1, 1000),
    amortecimentoDip: faixa('amortecimentoDip', 0, 100),
  };
  if (P.velLateralCheia <= P.velLateralInicio)
    P.velLateralCheia = P.velLateralInicio + 0.1;
  return P;
}

export function criarEstadoLean() {
  return { ultimoAlvo: null, velLateral: 0, lean: 0,
    ocupadoAnterior: null, dip: 0, dipVel: 0,
    transicoes: 0, ultimoEvento: null };
}

export function reiniciarLean(estado) {
  estado.ultimoAlvo = null; estado.velLateral = 0; estado.lean = 0;
  estado.dip = 0; estado.dipVel = 0;
  // ocupadoAnterior NÃO zera: trocar de modo não é entrar/sair do
  // veículo e não pode disparar dip ao voltar.
  return estado;
}

const SAIDA = (estado, contexto, P = PARAMETROS_LEAN) => {
  const fatorRoll = contexto === 'terceira' ? P.fatorRollTerceira : 1;
  return {
    // roll aplicado na câmera: strafe para a direita (lean > 0)
    // inclina para a direita = roll negativo no YXZ do three.
    roll: -P.rollMax * fatorRoll * estado.lean,
    deslocLateral: P.deslocLateralMax * estado.lean,
    ombroExtra: P.ombroMax * estado.lean,
    lean: estado.lean, velLateral: estado.velLateral,
    dipVeiculo: estado.dip, transicoes: estado.transicoes,
    ultimoEvento: estado.ultimoEvento,
  };
};

// Um passo. `alvo` é [x,y,z] dos pés, `yaw` o rumo da câmera,
// `contexto` é 'pe' (1ª pessoa), 'terceira', 'veiculo' ou 'neutro'
// (top-down/menu: lean decai, dip termina a mola sem aplicar).
// `veiculoOcupado` é observado em todos os contextos para a
// transição ser detectada uma única vez, no quadro em que acontece.
export function passoLean(estado, opcoes = {}) {
  const { alvo, yaw = 0, dt, contexto = 'pe',
    veiculoOcupado: veiculoOcupadoBruto = false,
    leanAtivo: leanAtivoBruto = true, dipAtivo: dipAtivoBruto = true,
    parametros = {} } = opcoes ?? {}; // null = padrão
  let veiculoOcupado = veiculoOcupadoBruto;
  let leanAtivo = leanAtivoBruto, dipAtivo = dipAtivoBruto;
  // Fronteira booleana estrita: 'false' (URL/save) e truthy — virava
  // transicao 'entrar' fantasma com dip e ligava lean/dip desligados.
  veiculoOcupado = veiculoOcupado === true;
  leanAtivo = leanAtivo === true;
  dipAtivo = dipAtivo === true;
  if (typeof estado.ocupadoAnterior !== 'boolean')
    estado.ocupadoAnterior = null;
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  // Estado envenenado se recupera p/ neutro; alvo/yaw inválidos não
  // amostram nem gravam ultimoAlvo (antes um único NaN matava o
  // lean pelo resto da sessão, igual ao chase auto).
  estado.velLateral = clamp(finito(estado.velLateral, 0), -60, 60);
  estado.lean = clamp(finito(estado.lean, 0), -1, 1);
  estado.dip = clamp(finito(estado.dip, 0), -0.5, 0.5);
  estado.dipVel = clamp(finito(estado.dipVel, 0), -5, 5);
  if (!Array.isArray(estado.ultimoAlvo)
    || ![estado.ultimoAlvo[0], estado.ultimoAlvo[1], estado.ultimoAlvo[2]]
      .every(Number.isFinite))
    estado.ultimoAlvo = null;
  const alvoOk = Array.isArray(alvo)
    && [alvo[0], alvo[1], alvo[2]].every(Number.isFinite)
    && Number.isFinite(yaw);
  const P = parametrosValidos(parametros);
  if (passo <= 0 || !alvoOk) return SAIDA(estado, contexto, P);

  // Transição de ocupação: dispara o dip (sem empilhar) e pula a
  // amostragem de velocidade deste quadro (placePlayer teleporta).
  let transicao = false;
  if (estado.ocupadoAnterior == null) {
    estado.ocupadoAnterior = veiculoOcupado;
  } else if (veiculoOcupado !== estado.ocupadoAnterior) {
    estado.ocupadoAnterior = veiculoOcupado;
    transicao = true;
    estado.transicoes++;
    estado.ultimoEvento = veiculoOcupado ? 'entrar' : 'sair';
    // Já mergulhado (spam de E): não reaplica impulso, senão a
    // posição acumula mesmo sem empilhar velocidade.
    if (dipAtivo && contexto !== 'neutro' && estado.dip > -0.025) {
      const impulso = veiculoOcupado ? P.impulsoEntrar : P.impulsoSair;
      estado.dipVel = Math.min(estado.dipVel, -impulso);
    }
    estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];
  }

  const leanLiga = leanAtivo && (contexto === 'pe' || contexto === 'terceira');
  if (!transicao && estado.ultimoAlvo) {
    const dx = alvo[0] - estado.ultimoAlvo[0];
    const dz = alvo[2] - estado.ultimoAlvo[2];
    const distH = Math.hypot(dx, dz);
    const dy = alvo[1] - estado.ultimoAlvo[1];
    // Mesma régua do bob/FOV/impacto: |dy|/dt > 40 é teleporte
    // (restore Alta↔Baixa no mesmo XZ mantinha lean fantasma do
    // strafe); queda real (≤40 m/s) não zera.
    if (distH / passo > 30 || Math.abs(dy) / passo > 40) { // teleporte/respawn
      estado.velLateral = 0; estado.lean = 0;
    } else {
      const velLat = (dx / passo) * Math.cos(yaw) - (dz / passo) * Math.sin(yaw);
      estado.velLateral = ema(estado.velLateral, velLat, passo, P.tauVelLateral);
    }
  }
  estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];

  const sinal = Math.sign(estado.velLateral);
  const magnitude = suave((Math.abs(estado.velLateral) - P.velLateralInicio)
    / (P.velLateralCheia - P.velLateralInicio));
  const leanAlvo = leanLiga ? sinal * magnitude : 0;
  estado.lean = ema(estado.lean, leanAlvo, passo, P.tauLean);
  if (Math.abs(estado.lean) < 0.003 && leanAlvo === 0) estado.lean = 0;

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
  }

  return SAIDA(estado, contexto, P);
}
