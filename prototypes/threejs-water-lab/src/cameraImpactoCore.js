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
// persistente não vira shake em loop. Rodada 16: batida recebida
// A PÉ (carro IA encosta no pedestre, detector em
// batidaPedestreCore) entra pelo contexto 'ape' — SÓ câmera, sem
// empurrão/dano (decisão de gameplay do dono). Sem carroceria p/
// absorver, o fator é 1,0 (teto 1 a 11,5 m/s+); limiar 1,5 m/s
// (encostada lenta de manobra quase não aparece: trauma ~0) e
// cooldown 1 s (o carro atravessando o corpo leva ~0,7 s a 6 m/s).
// Rodada 17: BARCO (contexto 'barco', a bordo em 1ª/3ª) ganha o
// impacto próprio pelo mesmo sinal do carro — o boatResolve da
// costa para o casco e a velocidade derivada dos pés (que seguem o
// barco) cai num quadro — mas calibrado mais macio por simulação:
// fator 0,8 (água/casco absorvem; teto 0,8) e limiar 2,5 m/s
// (encostar no píer em manobra não sacode; 5 m/s -> trauma 0,27,
// 8 -> 0,51). Sem FOV de freio no barco: soltar o acelerador é
// arrasto na água, não freio. NADO (contexto 'nado'): parar de
// nadar é soltar a tecla, sinal ambíguo igual a correr e parar —
// sem impacto próprio horizontal. O que sacode é a ENTRADA na
// água: transição a pé/barco -> nado com velocidade vertical de
// queda >= 3 m/s (cair de ~0,5 m+; entrar andando pela margem
// tem queda ~0 e não sacode), fator 0,7 (a água amortece: queda
// de 2 m, v=6,3 -> trauma 0,32; de 5 m, v=9,9 -> 0,58), cooldown
// 1,5 s contra flip de modo na superfície ondulada. Calibração
// por simulação na VM (varredura 1,5-12 m/s nos 5 contextos):
// barco/entrada ficam abaixo de carro/pedestre na mesma
// velocidade e duram <0,9 s acima de trauma 0,05.
// Rodada 14: a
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
  velMinRecebidaPedestre: 1.5, // m/s: encostada lenta a pé quase não aparece
  fatorRecebidaPedestre: 1,    // sem carroceria absorvendo: trauma cheio
  cooldownRecebidaPedestre: 1, // s entre batidas a pé (anti-loop de overlap)
  velMinBarco: 2.5,       // m/s: encostar no píer em manobra não sacode
  fatorBarco: 0.8,        // trauma do barco vs carro na mesma velocidade
  velMinEntradaAgua: 3,   // m/s verticais: cair de ~0,5 m+; margem andando não
  fatorEntradaAgua: 0.7,  // água amortece a entrada (teto 0,7)
  cooldownEntradaAgua: 1.5, // s: flip de modo na superfície não repete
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
const finito = (v, padrao) => (Number.isFinite(v) ? v : padrao);
const suave = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const ema = (atual, alvo, dt, tau) => atual + (alvo - atual) * (1 - Math.exp(-dt / tau));

// Parâmetros inválidos (tau ≤ 0, decaimento negativo, escala 0)
// divergiam o EMA e faziam trauma/impulso crescer sem teto — roll
// acima do teto declarado e tranco de quilômetros na câmera:
// faixa + padrão declarado, igual ao cameraChaseCore/cameraBobCore.
function parametrosValidos(parametros = {}) {
  const bruto = { ...PARAMETROS_IMPACTO, ...(parametros ?? {}) };
  const faixa = (chave, lo, hi) =>
    clamp(finito(bruto[chave], PARAMETROS_IMPACTO[chave]), lo, hi);
  const P = {
    velMinImpacto: faixa('velMinImpacto', 0, 30),
    fracaoQueda: faixa('fracaoQueda', 0, 1),
    traumaVelInicio: faixa('traumaVelInicio', 0, 30),
    traumaVelEscala: faixa('traumaVelEscala', 0.1, 100),
    decaimentoTrauma: faixa('decaimentoTrauma', 0.3, 10),
    rollMax: faixa('rollMax', 0, 0.5), pitchMax: faixa('pitchMax', 0, 0.5),
    mergulhoMax: faixa('mergulhoMax', 0, 0.5),
    tauMergulho: faixa('tauMergulho', 0.01, 10),
    deslocYMax: faixa('deslocYMax', 0, 1),
    deslocLateralMax: faixa('deslocLateralMax', 0, 1),
    deslocDirecionalMax: faixa('deslocDirecionalMax', 0, 1),
    tauImpulso: faixa('tauImpulso', 0.01, 10),
    freqImpulso: faixa('freqImpulso', 0, 200),
    velMinRecebida: faixa('velMinRecebida', 0, 30),
    fatorRecebida: faixa('fatorRecebida', 0, 2),
    cooldownRecebida: faixa('cooldownRecebida', 0, 10),
    velMinRecebidaPedestre: faixa('velMinRecebidaPedestre', 0, 30),
    fatorRecebidaPedestre: faixa('fatorRecebidaPedestre', 0, 2),
    cooldownRecebidaPedestre: faixa('cooldownRecebidaPedestre', 0, 10),
    velMinBarco: faixa('velMinBarco', 0, 30),
    fatorBarco: faixa('fatorBarco', 0, 2),
    velMinEntradaAgua: faixa('velMinEntradaAgua', 0, 30),
    fatorEntradaAgua: faixa('fatorEntradaAgua', 0, 2),
    cooldownEntradaAgua: faixa('cooldownEntradaAgua', 0, 10),
    idadeMaxRecebidaMs: faixa('idadeMaxRecebidaMs', 0, 60000),
    freioVelMin: faixa('freioVelMin', 0, 30),
    freioDesacelInicio: faixa('freioDesacelInicio', 0, 50),
    freioDesacelCheia: faixa('freioDesacelCheia', 0, 50),
    fovFreioMax: faixa('fovFreioMax', 0, 30),
    tauVelocidade: faixa('tauVelocidade', 0.01, 10),
    tauDesaceleracao: faixa('tauDesaceleracao', 0.01, 10),
    tauFovFecha: faixa('tauFovFecha', 0.01, 10),
    tauFovVolta: faixa('tauFovVolta', 0.01, 10),
  };
  if (P.freioDesacelCheia <= P.freioDesacelInicio)
    P.freioDesacelCheia = P.freioDesacelInicio + 0.1;
  return P;
}

// Direção unitária sem overflow: componente absurda (1e308) fazia
// hypot virar Infinity e a direção colapsar para [0,0] declarada.
function direcaoUnitaria(d) {
  if (!Array.isArray(d) || ![d[0], d[1]].every(Number.isFinite)) return null;
  const maior = Math.max(Math.abs(d[0]), Math.abs(d[1]));
  if (maior <= 1e-9) return null;
  const x = d[0] / maior, z = d[1] / maior;
  const norma = Math.hypot(x, z);
  return [x / norma, z / norma];
}

export function criarEstadoImpacto() {
  return { ultimoAlvo: null, contextoAnterior: null, velSuave: 0, velAnterior: 0,
    desaceleracao: 0, trauma: 0, fase: 0, mergulho: 0, fovFreio: 0,
    impactos: 0, ultimoImpactoVel: 0, desdeImpacto: Infinity,
    impactosRecebidos: 0, ultimoRecebidoVel: 0, desdeRecebida: Infinity,
    impactosRecebidosPedestre: 0, ultimoRecebidoPedestreVel: 0,
    desdeRecebidaPedestre: Infinity,
    impactosBarco: 0, ultimoBarcoVel: 0,
    entradasAgua: 0, ultimaEntradaVel: 0, desdeEntrada: Infinity,
    velVerticalAnterior: 0,
    origemImpacto: null,
    ultimaDirecao: null, direcaoImpacto: null, impulso: 0 };
}

// Amplitudes do snapshot saem dos parâmetros validados do passo,
// como bob/lean: ler as constantes aqui fazia rollMax/pitchMax/
// desloc* customizados (inclusive 0) serem validados e ignorados —
// shake cheio com amplitude declarada zero.
function snapshot(estado, P = PARAMETROS_IMPACTO) {
  const amp = Math.pow(estado.trauma, 1.5);
  const f = estado.fase;
  return {
    trauma: estado.trauma, amplitude: amp,
    roll: amp * P.rollMax * Math.sin(f * 31 + 1.7),
    pitch: amp * P.pitchMax * Math.sin(f * 37) + estado.mergulho,
    deslocY: amp * P.deslocYMax * Math.sin(f * 43 + 0.6),
    deslocLateral: amp * P.deslocLateralMax * Math.sin(f * 29 + 2.9),
    fovFreio: estado.fovFreio, desaceleracao: estado.desaceleracao,
    velocidade: estado.velSuave, impactos: estado.impactos,
    ultimoImpactoVel: estado.ultimoImpactoVel, desdeImpacto: estado.desdeImpacto,
    impactosRecebidos: estado.impactosRecebidos,
    ultimoRecebidoVel: estado.ultimoRecebidoVel,
    impactosRecebidosPedestre: estado.impactosRecebidosPedestre,
    ultimoRecebidoPedestreVel: estado.ultimoRecebidoPedestreVel,
    impactosBarco: estado.impactosBarco,
    ultimoBarcoVel: estado.ultimoBarcoVel,
    entradasAgua: estado.entradasAgua,
    ultimaEntradaVel: estado.ultimaEntradaVel,
    contexto: estado.contextoAnterior,
    origemImpacto: estado.origemImpacto,
    // direcional (r14): direção unitária [x,z] do movimento pré-impacto,
    // tranco escalar ao longo dela e impulso 0..1 decaindo
    direcaoImpacto: estado.direcaoImpacto ? [...estado.direcaoImpacto] : null,
    deslocDirecional: estado.impulso * P.deslocDirecionalMax
      * Math.cos(Math.min(estado.desdeImpacto, 10) * P.freqImpulso),
    impulso: estado.impulso,
    mergulhoMagnitude: -estado.mergulho,
  };
}

// Um passo. `alvo` é [x,y,z] do carro (ou dos pés a pé/a bordo/
// nadando); `contexto` é 'veiculo' (ocupado em 1ª/3ª), 'barco'
// (a bordo: impacto próprio macio, sem FOV de freio), 'ape'
// (1ª/3ª a pé: só batida recebida de pedestre dispara), 'nado'
// (nadando/mergulho: só a entrada na água sacode) ou 'neutro'
// (top-down: decai sem disparar).
// Teleporte/respawn zera sem shake fantasma.
export function passoImpacto(estado, opcoes = {}) {
  const { alvo, dt, contexto = 'neutro',
    shakeAtivo: shakeAtivoBruto = true, freioAtivo: freioAtivoBruto = true,
    batidaRecebida = null, parametros = {} } = opcoes ?? {}; // null = padrão
  let shakeAtivo = shakeAtivoBruto, freioAtivo = freioAtivoBruto;
  // Fronteira booleana estrita: 'false' (URL/save) e truthy e ligava
  // shake/FOV de freio declarados desligados.
  shakeAtivo = shakeAtivo === true;
  freioAtivo = freioAtivo === true;
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  // Estado envenenado se recupera p/ neutro; alvo inválido não
  // amostra nem grava ultimoAlvo (antes um único NaN matava
  // velSuave/desaceleração — FOV de freio morto e snapshot NaN —
  // e trauma NaN punha roll/pitch NaN na câmera p/ sempre).
  estado.velSuave = clamp(finito(estado.velSuave, 0), 0, 60);
  estado.velAnterior = clamp(finito(estado.velAnterior, 0), 0, 60);
  estado.desaceleracao = clamp(finito(estado.desaceleracao, 0), -60, 60);
  estado.trauma = clamp(finito(estado.trauma, 0), 0, 1);
  estado.fase = finito(estado.fase, 0) % (Math.PI * 2);
  estado.mergulho = clamp(finito(estado.mergulho, 0), -0.5, 0.5);
  estado.fovFreio = clamp(finito(estado.fovFreio, 0), -30, 30);
  estado.impulso = clamp(finito(estado.impulso, 0), 0, 1);
  estado.velVerticalAnterior = clamp(finito(estado.velVerticalAnterior, 0), -60, 60);
  const desde = (v) => (v === Infinity ? Infinity
    : clamp(finito(v, Infinity), 0, 3600));
  estado.desdeImpacto = desde(estado.desdeImpacto);
  estado.desdeRecebida = desde(estado.desdeRecebida);
  estado.desdeRecebidaPedestre = desde(estado.desdeRecebidaPedestre);
  estado.desdeEntrada = desde(estado.desdeEntrada);
  for (const chave of ['impactos', 'impactosRecebidos',
    'impactosRecebidosPedestre', 'impactosBarco', 'entradasAgua'])
    estado[chave] = Math.max(0, finito(estado[chave], 0));
  for (const chave of ['ultimoImpactoVel', 'ultimoRecebidoVel',
    'ultimoRecebidoPedestreVel', 'ultimoBarcoVel', 'ultimaEntradaVel'])
    estado[chave] = clamp(finito(estado[chave], 0), 0, 60);
  if (!Array.isArray(estado.ultimoAlvo)
    || ![estado.ultimoAlvo[0], estado.ultimoAlvo[1], estado.ultimoAlvo[2]]
      .every(Number.isFinite))
    estado.ultimoAlvo = null;
  estado.ultimaDirecao = direcaoUnitaria(estado.ultimaDirecao);
  estado.direcaoImpacto = direcaoUnitaria(estado.direcaoImpacto);
  const alvoOk = Array.isArray(alvo)
    && [alvo[0], alvo[1], alvo[2]].every(Number.isFinite);
  const P = parametrosValidos(parametros);
  if (passo <= 0 || !alvoOk) return snapshot(estado, P);
  const ativo = contexto === 'veiculo';
  const ativoBarco = contexto === 'barco';
  const ativoApe = contexto === 'ape';
  const ativoNado = contexto === 'nado';
  const contextoAnterior = estado.contextoAnterior;
  const trocouContexto = contextoAnterior !== null
    && contextoAnterior !== contexto;
  estado.contextoAnterior = contexto;
  estado.desdeImpacto += passo;
  estado.desdeRecebida += passo;
  estado.desdeRecebidaPedestre += passo;
  estado.desdeEntrada += passo;

  let velInst = 0, velVerticalInst = 0;
  if (estado.ultimoAlvo) {
    velVerticalInst = (alvo[1] - estado.ultimoAlvo[1]) / passo;
    const dx = alvo[0] - estado.ultimoAlvo[0], dz = alvo[2] - estado.ultimoAlvo[2];
    const distH = Math.hypot(dx, dz);
    velInst = distH / passo;
    // direção do movimento deste quadro; no quadro do impacto o delta
    // é ~0 (posição revertida), então vale a do quadro anterior
    if (distH > 0.001) estado.ultimaDirecao = [dx / distH, dz / distH];
    // Teleporte também na vertical: salto de Y num quadro virava
    // "entrada na água" com queda infinita no contexto nado.
    if (velInst > 30 || Math.abs(velVerticalInst) > 40) { // teleporte/respawn/reset: neutro imediato
      estado.velSuave = 0; estado.velAnterior = 0; estado.desaceleracao = 0;
      estado.trauma = 0; estado.mergulho = 0; estado.fovFreio = 0;
      estado.impulso = 0; estado.direcaoImpacto = null; estado.ultimaDirecao = null;
      estado.origemImpacto = null; estado.velVerticalAnterior = 0;
      estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];
      return snapshot(estado, P);
    }
  }
  estado.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];

  // Batida recebida compartilhada (veiculo r15 / pedestre r16):
  // direcao = direcao do agressor; o tranco empurra nesse sentido e
  // quem inverte pitch/roll e o cameraModos via origemImpacto
  // comecando com 'recebido' (batida atras = cabeca para tras).
  // Evento velho/malformado é descartado fail-closed: idade NaN
  // passava no `!(idade > max)` e velocidade Infinity gravava
  // ultimoImpactoVel infinito no snapshot.
  const eventoFresco = (evento) => Number.isFinite(evento?.idadeMs)
    && evento.idadeMs >= 0 && evento.idadeMs <= P.idadeMaxRecebidaMs;
  const aplicarRecebida = (evento, { velMin, fator, origem }) => {
    const velFecha = Number.isFinite(evento.velocidade)
      ? clamp(Math.abs(evento.velocidade), 0, 60) : 0;
    if (velFecha < velMin) return false;
    const ganho = shakeAtivo
      ? fator * clamp((velFecha - P.traumaVelInicio) / P.traumaVelEscala, 0, 1)
      : 0;
    estado.trauma = clamp(estado.trauma + ganho, 0, 1);
    estado.mergulho = -P.mergulhoMax * ganho;
    estado.direcaoImpacto = direcaoUnitaria(evento.direcao);
    estado.impulso = clamp(Math.max(estado.impulso, ganho), 0, 1);
    estado.impactos++;
    estado.ultimoImpactoVel = velFecha;
    estado.desdeImpacto = 0;
    estado.origemImpacto = origem;
    estado.desaceleracao = 0; // recebida nao e freio
    return velFecha;
  };

  // Entrada na água (r17): transição a pé/barco -> nado caindo.
  // A queda vale pelo quadro da transição ou o anterior (o runtime
  // da água já suaviza o Y p/ o alvo de flutuação no mesmo passo).
  const quedaEntrada = Math.max(-velVerticalInst, -estado.velVerticalAnterior);
  const entradaAgua = ativoNado && trocouContexto
    && (contextoAnterior === 'ape' || contextoAnterior === 'barco')
    && quedaEntrada >= P.velMinEntradaAgua
    && estado.desdeEntrada >= P.cooldownEntradaAgua;
  estado.velVerticalAnterior = velVerticalInst;

  if (entradaAgua) {
    const ganho = shakeAtivo
      ? P.fatorEntradaAgua
        * clamp((quedaEntrada - P.traumaVelInicio) / P.traumaVelEscala, 0, 1)
      : 0;
    estado.trauma = clamp(estado.trauma + ganho, 0, 1);
    estado.mergulho = -P.mergulhoMax * ganho;
    estado.direcaoImpacto = estado.ultimaDirecao ? [...estado.ultimaDirecao] : null;
    estado.impulso = clamp(Math.max(estado.impulso, ganho), 0, 1);
    estado.impactos++; estado.entradasAgua++;
    estado.ultimoImpactoVel = quedaEntrada;
    estado.ultimaEntradaVel = quedaEntrada;
    estado.desdeImpacto = 0; estado.desdeEntrada = 0;
    estado.origemImpacto = 'entrada-agua';
    estado.velSuave = velInst; estado.velAnterior = velInst;
    estado.desaceleracao = 0;
    estado.fovFreio = ema(estado.fovFreio, 0, passo, P.tauFovVolta);
    if (Math.abs(estado.fovFreio) < 0.05) estado.fovFreio = 0;
  } else if ((!ativo && !ativoBarco && !ativoApe && !ativoNado) || trocouContexto) {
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
  } else if (ativoApe || ativoNado) {
    // A pe (r16) e nadando (r17): sem impacto proprio (correr/nadar
    // e parar de repente nao e colisao) e sem FOV de freio. A pe
    // vale a batida recebida do detector de pedestre (a velocidade
    // do jogador nao bloqueia: o fechamento ja desconta a fuga no
    // detector); nadando, carro nao atropela — evento ignorado.
    estado.velSuave = velInst; estado.velAnterior = velInst;
    estado.desaceleracao = ema(estado.desaceleracao, 0, passo, P.tauDesaceleracao);
    estado.fovFreio = ema(estado.fovFreio, 0, passo, P.tauFovVolta);
    if (Math.abs(estado.fovFreio) < 0.05) estado.fovFreio = 0;
    if (ativoApe && batidaRecebida
      && estado.desdeRecebidaPedestre >= P.cooldownRecebidaPedestre
      && eventoFresco(batidaRecebida)) {
      const velFecha = aplicarRecebida(batidaRecebida, {
        velMin: P.velMinRecebidaPedestre, fator: P.fatorRecebidaPedestre,
        origem: 'recebido-pedestre' });
      if (velFecha !== false) {
        estado.impactosRecebidosPedestre++;
        estado.ultimoRecebidoPedestreVel = velFecha;
        estado.desdeRecebidaPedestre = 0;
      }
    }
  } else {
    const velAnt = estado.velAnterior;
    const velMinProprio = ativoBarco ? P.velMinBarco : P.velMinImpacto;
    const fatorProprio = ativoBarco ? P.fatorBarco : 1;
    const impacto = velAnt >= velMinProprio
      && velInst <= Math.max(0.6, velAnt * P.fracaoQueda);
    if (impacto) {
      const ganho = shakeAtivo
        ? fatorProprio
          * clamp((velAnt - P.traumaVelInicio) / P.traumaVelEscala, 0, 1) : 0;
      estado.trauma = clamp(estado.trauma + ganho, 0, 1);
      estado.mergulho = -P.mergulhoMax * ganho;
      estado.direcaoImpacto = estado.ultimaDirecao ? [...estado.ultimaDirecao] : null;
      estado.impulso = clamp(Math.max(estado.impulso, ganho), 0, 1);
      estado.impactos++; estado.ultimoImpactoVel = velAnt; estado.desdeImpacto = 0;
      if (ativoBarco) { estado.impactosBarco++; estado.ultimoBarcoVel = velAnt; }
      estado.origemImpacto = ativoBarco ? 'barco' : 'proprio';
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
    if (ativo && batidaRecebida && !impacto && velAnt < P.velMinImpacto
      && estado.desdeRecebida >= P.cooldownRecebida
      && eventoFresco(batidaRecebida)) {
      const velFecha = aplicarRecebida(batidaRecebida, {
        velMin: P.velMinRecebida, fator: P.fatorRecebida, origem: 'recebido' });
      if (velFecha !== false) {
        estado.impactosRecebidos++;
        estado.ultimoRecebidoVel = velFecha;
        estado.desdeRecebida = 0;
      }
    }

    const freando = ativo && freioAtivo && estado.velSuave >= P.freioVelMin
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
  return snapshot(estado, P);
}

export function reiniciarImpacto(estado) {
  estado.ultimoAlvo = null; estado.contextoAnterior = null;
  estado.velSuave = 0; estado.velAnterior = 0; estado.desaceleracao = 0;
  estado.trauma = 0; estado.fase = 0; estado.mergulho = 0; estado.fovFreio = 0;
  estado.impactos = 0; estado.ultimoImpactoVel = 0; estado.desdeImpacto = Infinity;
  estado.impactosRecebidos = 0; estado.ultimoRecebidoVel = 0;
  estado.desdeRecebida = Infinity;
  estado.impactosRecebidosPedestre = 0; estado.ultimoRecebidoPedestreVel = 0;
  estado.desdeRecebidaPedestre = Infinity;
  estado.impactosBarco = 0; estado.ultimoBarcoVel = 0;
  estado.entradasAgua = 0; estado.ultimaEntradaVel = 0;
  estado.desdeEntrada = Infinity; estado.velVerticalAnterior = 0;
  estado.origemImpacto = null;
  estado.ultimaDirecao = null; estado.direcaoImpacto = null; estado.impulso = 0;
  return estado;
}
