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
// Leitura/escrita protegidas campo a campo, uma única vez: getter
// hostil em opções/parâmetros/alvo/estado derrubava o passo inteiro
// (e estado congelado lançava na escrita), em vez de valer o padrão/
// neutro declarado do campo — mesma régua do cameraChaseCore, o
// irmão que já tinha fechado esta fronteira; o lean tinha ficado.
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

// Parâmetros inválidos (tau ≤ 0, rampa invertida, mola negativa)
// divergiam o EMA — strafe para a direita inclina para a esquerda —
// ou faziam o dip crescer sem fim: faixa + padrão declarado, igual
// ao cameraChaseCore/cameraMiraCore.
function parametrosValidos(parametros = {}) {
  const faixa = (chave, lo, hi) => clamp(
    finito(ler(parametros, chave), PARAMETROS_LEAN[chave]), lo, hi);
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
  if (estado === null
    || (typeof estado !== 'object' && typeof estado !== 'function'))
    return criarEstadoLean();
  escrever(estado, 'ultimoAlvo', null);
  escrever(estado, 'velLateral', 0);
  escrever(estado, 'lean', 0);
  escrever(estado, 'dip', 0);
  escrever(estado, 'dipVel', 0);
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
  // Campos lidos uma única vez e protegidos (null = padrão, igual
  // à desestruturação de antes): getter hostil vale o padrão do
  // campo, sem apagar os sãos ao lado.
  const alvoBruto = ler(opcoes, 'alvo');
  const yawBruto = ler(opcoes, 'yaw');
  const yaw = yawBruto === undefined ? 0 : yawBruto;
  const dt = ler(opcoes, 'dt');
  const contextoBruto = ler(opcoes, 'contexto');
  const contexto = contextoBruto === undefined ? 'pe' : contextoBruto;
  const parametrosBruto = ler(opcoes, 'parametros');
  const parametros = parametrosBruto === undefined ? {} : parametrosBruto;
  // Fronteira booleana estrita: 'false' (URL/save) e truthy — virava
  // transicao 'entrar' fantasma com dip e ligava lean/dip desligados.
  const veiculoOcupado = ler(opcoes, 'veiculoOcupado') === true;
  const leanBruto = ler(opcoes, 'leanAtivo');
  const leanAtivo = (leanBruto === undefined ? true : leanBruto) === true;
  const dipBruto = ler(opcoes, 'dipAtivo');
  const dipAtivo = (dipBruto === undefined ? true : dipBruto) === true;
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  // Estado envenenado se recupera p/ neutro; alvo/yaw inválidos não
  // amostram nem gravam ultimoAlvo (antes um único NaN matava o
  // lean pelo resto da sessão, igual ao chase auto). Estado
  // ausente/primitivo vale o neutro declarado, sem lançar, e o
  // passo inteiro roda em locais: estado congelado devolve a
  // saída sem lançar na escrita.
  const estadoOk = estado !== null
    && (typeof estado === 'object' || typeof estado === 'function');
  const ocupadoBruto = ler(estado, 'ocupadoAnterior');
  let ocupadoAnterior = typeof ocupadoBruto === 'boolean'
    ? ocupadoBruto : null;
  let velLateral = clamp(finito(ler(estado, 'velLateral'), 0), -60, 60);
  let lean = clamp(finito(ler(estado, 'lean'), 0), -1, 1);
  let dip = clamp(finito(ler(estado, 'dip'), 0), -0.5, 0.5);
  let dipVel = clamp(finito(ler(estado, 'dipVel'), 0), -5, 5);
  // Contador/evento envenenados vazavam no snapshot: 'x'++ virava
  // NaN e ultimoEvento objeto ia cru p/ quem serializa.
  const transicoesBruto = ler(estado, 'transicoes');
  let transicoes = Number.isInteger(transicoesBruto)
    && transicoesBruto >= 0
    ? Math.min(transicoesBruto, 1e9) : 0;
  const eventoBruto = ler(estado, 'ultimoEvento');
  let ultimoEvento = eventoBruto === 'entrar' || eventoBruto === 'sair'
    ? eventoBruto : null;
  const ultimoBruto = ler(estado, 'ultimoAlvo');
  const ultimo = ehArray(ultimoBruto)
    ? [ler(ultimoBruto, 0), ler(ultimoBruto, 1), ler(ultimoBruto, 2)]
    : null;
  let ultimoAlvo = ultimo && ultimo.every(Number.isFinite) ? ultimo : null;
  const alvo = ehArray(alvoBruto)
    ? [ler(alvoBruto, 0), ler(alvoBruto, 1), ler(alvoBruto, 2)] : null;
  const alvoOk = alvo !== null && alvo.every(Number.isFinite)
    && Number.isFinite(yaw);
  const P = parametrosValidos(parametros);
  const gravar = () => {
    if (!estadoOk) return;
    escrever(estado, 'ultimoAlvo', ultimoAlvo);
    escrever(estado, 'velLateral', velLateral);
    escrever(estado, 'lean', lean);
    escrever(estado, 'ocupadoAnterior', ocupadoAnterior);
    escrever(estado, 'dip', dip);
    escrever(estado, 'dipVel', dipVel);
    escrever(estado, 'transicoes', transicoes);
    escrever(estado, 'ultimoEvento', ultimoEvento);
  };
  const saida = () => SAIDA({ lean, velLateral, dip, transicoes,
    ultimoEvento }, contexto, P);
  if (passo <= 0 || !alvoOk) { gravar(); return saida(); }

  // Transição de ocupação: dispara o dip (sem empilhar) e pula a
  // amostragem de velocidade deste quadro (placePlayer teleporta).
  let transicao = false;
  if (ocupadoAnterior == null) {
    ocupadoAnterior = veiculoOcupado;
  } else if (veiculoOcupado !== ocupadoAnterior) {
    ocupadoAnterior = veiculoOcupado;
    transicao = true;
    transicoes++;
    ultimoEvento = veiculoOcupado ? 'entrar' : 'sair';
    // Já mergulhado (spam de E): não reaplica impulso, senão a
    // posição acumula mesmo sem empilhar velocidade.
    if (dipAtivo && contexto !== 'neutro' && dip > -0.025) {
      const impulso = veiculoOcupado ? P.impulsoEntrar : P.impulsoSair;
      dipVel = Math.min(dipVel, -impulso);
    }
    ultimoAlvo = [alvo[0], alvo[1], alvo[2]];
  }

  const leanLiga = leanAtivo && (contexto === 'pe' || contexto === 'terceira');
  if (!transicao && ultimoAlvo) {
    const dx = alvo[0] - ultimoAlvo[0];
    const dz = alvo[2] - ultimoAlvo[2];
    const distH = Math.hypot(dx, dz);
    const dy = alvo[1] - ultimoAlvo[1];
    // Mesma régua do bob/FOV/impacto: |dy|/dt > 40 é teleporte
    // (restore Alta↔Baixa no mesmo XZ mantinha lean fantasma do
    // strafe); queda real (≤40 m/s) não zera.
    if (distH / passo > 30 || Math.abs(dy) / passo > 40) { // teleporte/respawn
      velLateral = 0; lean = 0;
    } else {
      const velLat = (dx / passo) * Math.cos(yaw) - (dz / passo) * Math.sin(yaw);
      velLateral = ema(velLateral, velLat, passo, P.tauVelLateral);
    }
  }
  ultimoAlvo = [alvo[0], alvo[1], alvo[2]];

  const sinal = Math.sign(velLateral);
  const magnitude = suave((Math.abs(velLateral) - P.velLateralInicio)
    / (P.velLateralCheia - P.velLateralInicio));
  const leanAlvo = leanLiga ? sinal * magnitude : 0;
  lean = ema(lean, leanAlvo, passo, P.tauLean);
  if (Math.abs(lean) < 0.003 && leanAlvo === 0) lean = 0;

  // Mola do dip em subpassos (estável mesmo com dt=0,25).
  if (dip !== 0 || dipVel !== 0) {
    const n = Math.max(1, Math.ceil(passo / (1 / 240)));
    const h = passo / n;
    for (let i = 0; i < n; i++) {
      const acel = -P.rigidezDip * dip - P.amortecimentoDip * dipVel;
      dipVel += acel * h;
      dip += dipVel * h;
    }
    if (Math.abs(dip) < 0.0005 && Math.abs(dipVel) < 0.005) {
      dip = 0; dipVel = 0;
    }
  }

  gravar();
  return saida();
}
