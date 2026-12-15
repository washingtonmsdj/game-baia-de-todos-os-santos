// Núcleo puro de shake de colisão do veículo + FOV ao frear forte.
// Sem three — testável na VM e no PC; quem aplica é o cameraModos.js
// (FOV como escritor único, deslocamento via deslocamentoBobMundo e
// roll/pitch via aplicarShakeVeiculo após o lookAt do veiculoDirigivel).
//
// Sinal de impacto sem acoplar no veículo: colidir (obstáculo, carro
// IA, degrau/sem-chão) zera state.velocidade e reverte a posição no
// mesmo quadro — a velocidade derivada do alvo cai de V para ~0 num
// passo só. Frear forte é 12 m/s² (Δv de 0,2 m/s por quadro a
// 60 Hz) e freio de mão decai exponencial: nenhum dos dois zera num
// quadro. Encostado acelerando contra a parede bate a ~0,1 m/s por
// quadro, abaixo do limiar — não sacode em loop. Rodada 15: batida
// RECEBIDA parado (carro IA encosta no veículo ocupado com velocidade
// própria < limiar) não aparece nesse sinal — quem detecta é o
// veiculoDirigivel (overlap novo com carro IA, velocidade/direção do
// agressor) e entrega o evento `batidaRecebida` aqui. Calibração:
// trauma da recebida é 0,85x o da própria na mesma velocidade de
// fechamento (carro parado absorve parte no balanço da carroceria;
// teto próprio 0,85) e o limiar é 2 m/s (encostada de fila a
// 1-2 m/s não sacode). Cooldown de 0,75 s entre recebidas: overlap
// persistente não vira shake em loop. Rodada 14: a
// direção do impacto é a direção do deslocamento no quadro anterior
// ao stop (o quadro do impacto reverte a posição, delta ~0) — o
// veículo não precisa expor nada novo. O shake ganha um impulso
// direcional ao longo dessa direção (tranco para a frente do
// movimento, oscilando e decaindo) além do ruído determinístico;
// quem decompõe no quadro da câmera (pitch de frente/ré, viés de
// roll lateral) é o cameraModos. Sem direção conhecida (impacto
// sem deslocamento prévio) o impulso é zero, declarado.
//
// Shake por trauma (estilo GTA): impacto soma trauma proporcional à
// velocidade perdida, trauma decai linear e a amplitude é trauma^1,5
// — impacto leve quase não aparece, impacto de rua sacode ~1 s.
// Tetos no impacto máximo: roll 1,5°, pitch 1,0° + mergulho 0,7°,
// deslocamento 5 cm vertical / 4 cm lateral. Desligável.
//
// FOV ao frear forte: desaceleração sustentada acima de 5 m/s² em
// velocidade de rua (>= 7 m/s; ré máxima é 6) fecha o FOV até -4°
// sobre o extra de velocidade — frear fecha rápido o que acelerar
// abriu, sem ir abaixo do base-4,5 (teto do aplicador). Soltar o
// acelerador é só arrasto (~1,6 m/s² a 22 m/s): não fecha. No
// quadro do impacto a desaceleração é zerada: impacto tem shake
// próprio, não vira FOV de freio espúrio. Desligável.

export const PARAMETROS_IMPACTO = Object.freeze({
  velMinImpacto: 3,      // m/s: abaixo disso encostada não sacode
  fracaoQueda: 0.3,       // impacto se velAtual <= max(0.6, velAnt*isto)
  traumaVelInicio: 1.5,   // trauma = clamp((velPerdida-isto)/escala)
  traumaVelEscala: 10,    // 5 m/s→0,35 · 8→0,65 · 10→0,85 · 11,5+→1
  decaimentoTrauma: 0.85, // /s linear: impacto máximo dura ~1,2 s
  rollMax: 0.026,         // rad (1,5°) no trauma cheio
  pitchMax: 0.018,        // rad (1,0°) de ruído
  mergulhoMax: 0.012,     // rad (0,7°) de pitch no instante do impacto
  tauMergulho: 0.16,      // s, recuperação do mergulho
  deslocYMax: 0.05,       // m
  deslocLateralMax: 0.04, // m
  deslocDirecionalMax: 0.045, // m: tranco ao longo da direção do impacto
  tauImpulso: 0.22,       // s, decaimento do impulso direcional
  freqImpulso: 30,        // rad/s da oscilação do tranco (~4,8 Hz)
  velMinRecebida: 2,      // m/s de fechamento: encostada de fila não sacode
  fatorRecebida: 0.85,    // trauma da recebida vs própria na mesma velocidade
  cooldownRecebida: 0.75, // s entre batidas recebidas (anti-loop de overlap)
  idadeMaxRecebidaMs: 750, // evento velho (overview/pausa) é descartado
  freioVelMin: 7,         // m/s: FOV de freio só em velocidade de rua
  freioDesacelInicio: 5,  // m/s²: arrasto sozinho não chega aqui
  freioDesacelCheia: 12,  // m/s²: freio cheio do núcleo (12 + arrasto)
  fovFreioMax: 4,         // graus que o FOV fecha freando forte
  tauVelocidade: 0.12,    // s, EMA curta p/ desaceleração
  tauDesaceleracao: 0.15, // s, suaviza a desaceleração derivada
  tauFovFecha: 0.18,      // s, FOV fechando ao frear
  tauFovVolta: 0.4,       // s, FOV voltando ao soltar
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const suave = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const ema = (atual, alvo, dt, tau) => atual + (alvo - atual) * (1 - Math.exp(-dt / tau));

export function criarEstadoImpacto() {
  return { ultimoAlvo: null, contextoAnterior: null, velSuave: 0, velAnterior: 0,
    desaceleracao: 0, trauma: 0, fase: 0, mergulho: 0, fovFreio: 0,
    impactos: 0, ultimoImpactoVel: 0, desdeImpacto: Infinity,
    impactosRecebidos: 0, ultimoRecebidoVel: 0, desdeRecebida: Infinity,
    origemImpacto: null,
    ultimaDirecao: null, direcaoImpacto: null, impulso: 0 };
}

function snapshot(estado) {
  const amp = Math.pow(estado.trauma, 1.5);
  const f = estado.fase;
  return {
    trauma: estado.trauma, amplitude: amp,
    roll: amp * PARAMETROS_IMPACTO.rollMax * Math.sin(f * 31 + 1.7),
    pitch: amp * PARAMETROS_IMPACTO.pitchMax * Math.sin(f * 37) + estado.mergulho,
    deslocY: amp * PARAMETROS_IMPACTO.deslocYMax * Math.sin(f * 43 + 0.6),
    deslocLateral: amp * PARAMETROS_IMPACTO.deslocLateralMax * Math.sin(f * 29 + 2.9),
    fovFreio: estado.fovFreio, desaceleracao: estado.desaceleracao,
    velocidade: estado.velSuave, impactos: estado.impactos,
    ultimoImpactoVel: estado.ultimoImpactoVel, desdeImpacto: estado.desdeImpacto,
    impactosRecebidos: estado.impactosRecebidos,
    ultimoRecebidoVel: estado.ultimoRecebidoVel,
    origemImpacto: estado.origemImpacto,
    // direcional (r14): direção unitária [x,z] do movimento pré-impacto,
    // tranco escalar ao longo dela e impulso 0..1 decaindo
    direcaoImpacto: estado.direcaoImpacto ? [...estado.direcaoImpacto] : null,
    deslocDirecional: estado.impulso * PARAMETROS_IMPACTO.deslocDirecionalMax
      * Math.cos(Math.min(estado.desdeImpacto, 10) * PARAMETROS_IMPACTO.freqImpulso),
    impulso: estado.impulso,
    mergulhoMagnitude: -estado.mergulho,
  };
}

// Um passo. `alvo` é [x,y,z] do carro; `contexto` é 'veiculo'
// (ocupado em 1ª/3ª) ou 'neutro' (a pé/top-down: decai sem
// disparar). Teleporte/respawn zera sem shake fantasma.
export function passoImpacto(estado, { alvo, dt, contexto = 'neutro',
  shakeAtivo = true, freioAtivo = true, batidaRecebida = null,
  parametros = {} } = {}) {
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  if (passo <= 0 || !alvo) return snapshot(estado);
  const P = { ...PARAMETROS_IMPACTO, ...parametros };
  const ativo = contexto === 'veiculo';
  const trocouContexto = estado.contextoAnterior !== null
    && estado.contextoAnterior !== contexto;
  estado.contextoAnterior = contexto;
  estado.desdeImpacto += passo;
  estado.desdeRecebida += passo;

  let velInst = 0;
  if (estado.ultimoAlvo) {
    const dx = alvo[0] - estado.ultimoAlvo[0], dz = alvo[2] - estado.ultimoAlvo[2];
    const distH = Math.hypot(dx, dz);
    velInst = distH / passo;
    // direção do movimento deste quadro; no quadro do impacto o delta
    // é ~0 (posição revertida), então vale a do quadro anterior
    if (distH > 0.001) estado.ultimaDirecao = [dx / distH, dz / distH];
    if (velInst > 30) { // teleporte/respawn/reset: neutro imediato
      estado.velSuave = 0; estado.velAnterior = 0; estado.desaceleracao = 0;
      estado.trauma = 0; estado.mergulho = 0; estado.fovFreio = 0;
      estado.impulso = 0; estado.direcaoImpacto = null; estado.ultimaDirecao = null;
      estado.origemImpacto = null;
      estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];
      return snapshot(estado);
    }
  }
  estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];

  if (!ativo || trocouContexto) {
    // fora do veículo (ou quadro da troca): só decai, sem disparar.
    // Na troca de contexto a base de velocidade zera: entrar/sair
    // teleporta o alvo (placePlayer) e, com dt grande de headless,
    // o salto não passa do guarda de teleporte — sem zerar, o quadro
    // seguinte lia a queda do salto como impacto fantasma (r14).
    estado.velSuave = trocouContexto ? 0 : velInst;
    estado.velAnterior = trocouContexto ? 0 : velInst;
    estado.desaceleracao = ema(estado.desaceleracao, 0, passo, P.tauDesaceleracao);
    estado.fovFreio = ema(estado.fovFreio, 0, passo, P.tauFovVolta);
    if (Math.abs(estado.fovFreio) < 0.05) estado.fovFreio = 0;
  } else {
    const velAnt = estado.velAnterior;
    const impacto = velAnt >= P.velMinImpacto
      && velInst <= Math.max(0.6, velAnt * P.fracaoQueda);
    if (impacto) {
      const ganho = shakeAtivo
        ? clamp((velAnt - P.traumaVelInicio) / P.traumaVelEscala, 0, 1) : 0;
      estado.trauma = clamp(estado.trauma + ganho, 0, 1);
      estado.mergulho = -P.mergulhoMax * ganho;
      estado.direcaoImpacto = estado.ultimaDirecao ? [...estado.ultimaDirecao] : null;
      estado.impulso = Math.max(estado.impulso, ganho);
      estado.impactos++; estado.ultimoImpactoVel = velAnt; estado.desdeImpacto = 0;
      estado.origemImpacto = 'proprio';
      // impacto não é freio: zera a cadeia de desaceleração
      estado.velSuave = velInst; estado.desaceleracao = 0;
    } else {
      const velSuaveAnt = estado.velSuave;
      estado.velSuave = ema(estado.velSuave, velInst, passo, P.tauVelocidade);
      const desacelInst = (estado.velSuave - velSuaveAnt) / passo;
      estado.desaceleracao = ema(estado.desaceleracao, desacelInst, passo, P.tauDesaceleracao);
    }
    estado.velAnterior = velInst;

    // Batida recebida (r15): evento do veiculoDirigivel, só parado/
    // devagar (velAnt < limiar próprio — acima disso o impacto
    // próprio já disparou pelo stop), fora do cooldown, evento
    // fresco. Direção = direção do agressor; o tranco empurra nesse
    // sentido e quem inverte pitch/roll é o cameraModos via
    // origemImpacto='recebido' (batida atrás = cabeça para trás).
    if (batidaRecebida && !impacto && velAnt < P.velMinImpacto
      && estado.desdeRecebida >= P.cooldownRecebida
      && !(batidaRecebida.idadeMs > P.idadeMaxRecebidaMs)) {
      const velFecha = Math.abs(Number(batidaRecebida.velocidade) || 0);
      if (velFecha >= P.velMinRecebida) {
        const ganho = shakeAtivo
          ? P.fatorRecebida * clamp((velFecha - P.traumaVelInicio) / P.traumaVelEscala, 0, 1)
          : 0;
        estado.trauma = clamp(estado.trauma + ganho, 0, 1);
        estado.mergulho = -P.mergulhoMax * ganho;
        const d = batidaRecebida.direcao;
        const dl = Array.isArray(d) ? Math.hypot(d[0] || 0, d[1] || 0) : 0;
        estado.direcaoImpacto = dl > 0.001 ? [d[0] / dl, d[1] / dl] : null;
        estado.impulso = Math.max(estado.impulso, ganho);
        estado.impactos++; estado.impactosRecebidos++;
        estado.ultimoImpactoVel = velFecha; estado.ultimoRecebidoVel = velFecha;
        estado.desdeImpacto = 0; estado.desdeRecebida = 0;
        estado.origemImpacto = 'recebido';
        estado.desaceleracao = 0; // recebida não é freio
      }
    }

    const freando = freioAtivo && estado.velSuave >= P.freioVelMin
      && estado.desaceleracao <= -P.freioDesacelInicio;
    const fovAlvo = freando
      ? -P.fovFreioMax * suave((-estado.desaceleracao - P.freioDesacelInicio)
        / (P.freioDesacelCheia - P.freioDesacelInicio))
      : 0;
    estado.fovFreio = ema(estado.fovFreio, fovAlvo, passo,
      fovAlvo < estado.fovFreio ? P.tauFovFecha : P.tauFovVolta);
    if (fovAlvo === 0 && Math.abs(estado.fovFreio) < 0.05) estado.fovFreio = 0;
  }

  if (!shakeAtivo) { estado.trauma = 0; estado.mergulho = 0; estado.impulso = 0; }
  estado.impulso *= Math.exp(-passo / P.tauImpulso);
  if (estado.impulso < 0.005) estado.impulso = 0; // resíduo <0,03 cm
  estado.trauma = Math.max(0, estado.trauma - P.decaimentoTrauma * passo);
  estado.mergulho = ema(estado.mergulho, 0, passo, P.tauMergulho);
  if (Math.abs(estado.mergulho) < 0.0002) estado.mergulho = 0;
  if (estado.trauma > 0) estado.fase += passo;
  return snapshot(estado);
}

export function reiniciarImpacto(estado) {
  estado.ultimoAlvo = null; estado.contextoAnterior = null;
  estado.velSuave = 0; estado.velAnterior = 0; estado.desaceleracao = 0;
  estado.trauma = 0; estado.fase = 0; estado.mergulho = 0; estado.fovFreio = 0;
  estado.impactos = 0; estado.ultimoImpactoVel = 0; estado.desdeImpacto = Infinity;
  estado.impactosRecebidos = 0; estado.ultimoRecebidoVel = 0;
  estado.desdeRecebida = Infinity; estado.origemImpacto = null;
  estado.ultimaDirecao = null; estado.direcaoImpacto = null; estado.impulso = 0;
  return estado;
}
