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
// Leitura/escrita protegidas campo a campo, uma única vez: getter
// hostil em opções/parâmetros/alvo/evento/estado derrubava o passo
// inteiro (e estado nulo/primitivo/congelado lançava na
// leitura/escrita), em vez de valer o padrão/neutro declarado do
// campo — mesma régua do chase/lean/bob/FOV, os irmãos que já
// tinham fechado esta fronteira.
const ler = (obj, campo) => {
  try { return obj?.[campo]; } catch { return undefined; }
};
// Array.isArray cru lança em proxy revogado: alvo/ultimoAlvo (e a
// direção do impacto) revogados derrubavam o passo, em vez de
// valerem o inválido/neutro declarado — mesma régua protegida do
// top-down/avatar/grounding.
const ehArray = (v) => {
  try { return Array.isArray(v); } catch { return false; }
};
const escrever = (obj, campo, valor) => {
  try { obj[campo] = valor; } catch { /* estado só-leitura: saída vale */ }
};

// Parâmetros inválidos (tau ≤ 0, decaimento negativo, escala 0)
// divergiam o EMA e faziam trauma/impulso crescer sem teto — roll
// acima do teto declarado e tranco de quilômetros na câmera:
// faixa + padrão declarado, igual ao cameraChaseCore/cameraBobCore.
function parametrosValidos(parametros = {}) {
  const bruto = parametros ?? {};
  const faixa = (chave, lo, hi) =>
    clamp(finito(ler(bruto, chave), PARAMETROS_IMPACTO[chave]), lo, hi);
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
  if (!ehArray(d)) return null;
  const d0 = ler(d, 0), d1 = ler(d, 1);
  if (![d0, d1].every(Number.isFinite)) return null;
  const maior = Math.max(Math.abs(d0), Math.abs(d1));
  if (maior <= 1e-9) return null;
  const x = d0 / maior, z = d1 / maior;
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
  // Cada campo lido uma única vez e protegido; ilegível vale o
  // padrão declarado dele sem apagar os sãos ao lado.
  const alvoBruto = ler(opcoes, 'alvo');
  const alvo = ehArray(alvoBruto)
    ? [ler(alvoBruto, 0), ler(alvoBruto, 1), ler(alvoBruto, 2)] : null;
  const dt = ler(opcoes, 'dt');
  const contextoLido = ler(opcoes, 'contexto');
  const contexto = contextoLido === undefined ? 'neutro' : contextoLido;
  const shakeLido = ler(opcoes, 'shakeAtivo');
  const freioLido = ler(opcoes, 'freioAtivo');
  const batidaRecebida = ler(opcoes, 'batidaRecebida') ?? null;
  const parametros = ler(opcoes, 'parametros') ?? {};
  // Fronteira booleana estrita: 'false' (URL/save) e truthy e ligava
  // shake/FOV de freio declarados desligados.
  const shakeAtivo = (shakeLido === undefined ? true : shakeLido) === true;
  const freioAtivo = (freioLido === undefined ? true : freioLido) === true;
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  // Estado envenenado se recupera p/ neutro; alvo inválido não
  // amostra nem grava ultimoAlvo (antes um único NaN matava
  // velSuave/desaceleração — FOV de freio morto e snapshot NaN —
  // e trauma NaN punha roll/pitch NaN na câmera p/ sempre). O
  // passo roda em locais e grava no fim: estado ausente/primitivo
  // vale o neutro declarado e estado congelado devolve a saída
  // sem lançar.
  const desde = (v) => (v === Infinity || v === undefined ? Infinity
    : clamp(finito(v, Infinity), 0, 3600));
  const contador = (campo) => Math.max(0, finito(ler(estado, campo), 0));
  const velGuardada = (campo) => clamp(finito(ler(estado, campo), 0), 0, 60);
  const ultimoBruto = ler(estado, 'ultimoAlvo');
  const ultimoLido = ehArray(ultimoBruto)
    ? [ler(ultimoBruto, 0), ler(ultimoBruto, 1), ler(ultimoBruto, 2)] : null;
  const contextoAntLido = ler(estado, 'contextoAnterior');
  const origemLida = ler(estado, 'origemImpacto');
  const s = {
    ultimoAlvo: ultimoLido && ultimoLido.every(Number.isFinite) ? ultimoLido : null,
    contextoAnterior: typeof contextoAntLido === 'string' ? contextoAntLido : null,
    velSuave: clamp(finito(ler(estado, 'velSuave'), 0), 0, 60),
    velAnterior: clamp(finito(ler(estado, 'velAnterior'), 0), 0, 60),
    desaceleracao: clamp(finito(ler(estado, 'desaceleracao'), 0), -60, 60),
    trauma: clamp(finito(ler(estado, 'trauma'), 0), 0, 1),
    fase: finito(ler(estado, 'fase'), 0) % (Math.PI * 2),
    mergulho: clamp(finito(ler(estado, 'mergulho'), 0), -0.5, 0.5),
    fovFreio: clamp(finito(ler(estado, 'fovFreio'), 0), -30, 30),
    impactos: contador('impactos'),
    ultimoImpactoVel: velGuardada('ultimoImpactoVel'),
    desdeImpacto: desde(ler(estado, 'desdeImpacto')),
    impactosRecebidos: contador('impactosRecebidos'),
    ultimoRecebidoVel: velGuardada('ultimoRecebidoVel'),
    desdeRecebida: desde(ler(estado, 'desdeRecebida')),
    impactosRecebidosPedestre: contador('impactosRecebidosPedestre'),
    ultimoRecebidoPedestreVel: velGuardada('ultimoRecebidoPedestreVel'),
    desdeRecebidaPedestre: desde(ler(estado, 'desdeRecebidaPedestre')),
    impactosBarco: contador('impactosBarco'),
    ultimoBarcoVel: velGuardada('ultimoBarcoVel'),
    entradasAgua: contador('entradasAgua'),
    ultimaEntradaVel: velGuardada('ultimaEntradaVel'),
    desdeEntrada: desde(ler(estado, 'desdeEntrada')),
    velVerticalAnterior: clamp(finito(ler(estado, 'velVerticalAnterior'), 0), -60, 60),
    origemImpacto: typeof origemLida === 'string' ? origemLida : null,
    ultimaDirecao: direcaoUnitaria(ler(estado, 'ultimaDirecao')),
    direcaoImpacto: direcaoUnitaria(ler(estado, 'direcaoImpacto')),
    impulso: clamp(finito(ler(estado, 'impulso'), 0), 0, 1),
  };
  const gravar = () => {
    for (const chave of Object.keys(s)) escrever(estado, chave, s[chave]);
  };
  const alvoOk = alvo !== null && alvo.every(Number.isFinite);
  const P = parametrosValidos(parametros);
  if (passo <= 0 || !alvoOk) { gravar(); return snapshot(s, P); }
  const ativo = contexto === 'veiculo';
  const ativoBarco = contexto === 'barco';
  const ativoApe = contexto === 'ape';
  const ativoNado = contexto === 'nado';
  const contextoAnterior = s.contextoAnterior;
  const trocouContexto = contextoAnterior !== null
    && contextoAnterior !== contexto;
  s.contextoAnterior = contexto;
  s.desdeImpacto += passo;
  s.desdeRecebida += passo;
  s.desdeRecebidaPedestre += passo;
  s.desdeEntrada += passo;

  let velInst = 0, velVerticalInst = 0;
  if (s.ultimoAlvo) {
    velVerticalInst = (alvo[1] - s.ultimoAlvo[1]) / passo;
    const dx = alvo[0] - s.ultimoAlvo[0], dz = alvo[2] - s.ultimoAlvo[2];
    const distH = Math.hypot(dx, dz);
    velInst = distH / passo;
    // direção do movimento deste quadro; no quadro do impacto o delta
    // é ~0 (posição revertida), então vale a do quadro anterior
    if (distH > 0.001) s.ultimaDirecao = [dx / distH, dz / distH];
    // Teleporte também na vertical: salto de Y num quadro virava
    // "entrada na água" com queda infinita no contexto nado.
    if (velInst > 30 || Math.abs(velVerticalInst) > 40) { // teleporte/respawn/reset: neutro imediato
      s.velSuave = 0; s.velAnterior = 0; s.desaceleracao = 0;
      s.trauma = 0; s.mergulho = 0; s.fovFreio = 0;
      s.impulso = 0; s.direcaoImpacto = null; s.ultimaDirecao = null;
      s.origemImpacto = null; s.velVerticalAnterior = 0;
      s.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];
      gravar(); return snapshot(s, P);
    }
  }
  s.ultimoAlvo = [alvo[0], alvo[1], alvo[2]];

  // Batida recebida compartilhada (veiculo r15 / pedestre r16):
  // direcao = direcao do agressor; o tranco empurra nesse sentido e
  // quem inverte pitch/roll e o cameraModos via origemImpacto
  // comecando com 'recebido' (batida atras = cabeca para tras).
  // Evento velho/malformado é descartado fail-closed: idade NaN
  // passava no `!(idade > max)` e velocidade Infinity gravava
  // ultimoImpactoVel infinito no snapshot.
  const eventoFresco = (evento) => {
    const idadeMs = ler(evento, 'idadeMs');
    return Number.isFinite(idadeMs)
      && idadeMs >= 0 && idadeMs <= P.idadeMaxRecebidaMs;
  };
  const aplicarRecebida = (evento, { velMin, fator, origem }) => {
    const velocidadeEvento = ler(evento, 'velocidade');
    const velFecha = Number.isFinite(velocidadeEvento)
      ? clamp(Math.abs(velocidadeEvento), 0, 60) : 0;
    if (velFecha < velMin) return false;
    const ganho = shakeAtivo
      ? fator * clamp((velFecha - P.traumaVelInicio) / P.traumaVelEscala, 0, 1)
      : 0;
    s.trauma = clamp(s.trauma + ganho, 0, 1);
    s.mergulho = -P.mergulhoMax * ganho;
    s.direcaoImpacto = direcaoUnitaria(ler(evento, 'direcao'));
    s.impulso = clamp(Math.max(s.impulso, ganho), 0, 1);
    s.impactos++;
    s.ultimoImpactoVel = velFecha;
    s.desdeImpacto = 0;
    s.origemImpacto = origem;
    s.desaceleracao = 0; // recebida nao e freio
    return velFecha;
  };

  // Entrada na água (r17): transição a pé/barco -> nado caindo.
  // A queda vale pelo quadro da transição ou o anterior (o runtime
  // da água já suaviza o Y p/ o alvo de flutuação no mesmo passo).
  const quedaEntrada = Math.max(-velVerticalInst, -s.velVerticalAnterior);
  const entradaAgua = ativoNado && trocouContexto
    && (contextoAnterior === 'ape' || contextoAnterior === 'barco')
    && quedaEntrada >= P.velMinEntradaAgua
    && s.desdeEntrada >= P.cooldownEntradaAgua;
  s.velVerticalAnterior = velVerticalInst;

  if (entradaAgua) {
    const ganho = shakeAtivo
      ? P.fatorEntradaAgua
        * clamp((quedaEntrada - P.traumaVelInicio) / P.traumaVelEscala, 0, 1)
      : 0;
    s.trauma = clamp(s.trauma + ganho, 0, 1);
    s.mergulho = -P.mergulhoMax * ganho;
    s.direcaoImpacto = s.ultimaDirecao ? [...s.ultimaDirecao] : null;
    s.impulso = clamp(Math.max(s.impulso, ganho), 0, 1);
    s.impactos++; s.entradasAgua++;
    s.ultimoImpactoVel = quedaEntrada;
    s.ultimaEntradaVel = quedaEntrada;
    s.desdeImpacto = 0; s.desdeEntrada = 0;
    s.origemImpacto = 'entrada-agua';
    s.velSuave = velInst; s.velAnterior = velInst;
    s.desaceleracao = 0;
    s.fovFreio = ema(s.fovFreio, 0, passo, P.tauFovVolta);
    if (Math.abs(s.fovFreio) < 0.05) s.fovFreio = 0;
  } else if ((!ativo && !ativoBarco && !ativoApe && !ativoNado) || trocouContexto) {
    // fora do veículo (ou quadro da troca): só decai, sem disparar.
    // Na troca de contexto a base de velocidade zera: entrar/sair
    // teleporta o alvo (placePlayer) e, com dt grande de headless,
    // o salto não passa do guarda de teleporte — sem zerar, o quadro
    // seguinte lia a queda do salto como impacto fantasma (r14).
    s.velSuave = trocouContexto ? 0 : velInst;
    s.velAnterior = trocouContexto ? 0 : velInst;
    s.desaceleracao = ema(s.desaceleracao, 0, passo, P.tauDesaceleracao);
    s.fovFreio = ema(s.fovFreio, 0, passo, P.tauFovVolta);
    if (Math.abs(s.fovFreio) < 0.05) s.fovFreio = 0;
  } else if (ativoApe || ativoNado) {
    // A pe (r16) e nadando (r17): sem impacto proprio (correr/nadar
    // e parar de repente nao e colisao) e sem FOV de freio. A pe
    // vale a batida recebida do detector de pedestre (a velocidade
    // do jogador nao bloqueia: o fechamento ja desconta a fuga no
    // detector); nadando, carro nao atropela — evento ignorado.
    s.velSuave = velInst; s.velAnterior = velInst;
    s.desaceleracao = ema(s.desaceleracao, 0, passo, P.tauDesaceleracao);
    s.fovFreio = ema(s.fovFreio, 0, passo, P.tauFovVolta);
    if (Math.abs(s.fovFreio) < 0.05) s.fovFreio = 0;
    if (ativoApe && batidaRecebida
      && s.desdeRecebidaPedestre >= P.cooldownRecebidaPedestre
      && eventoFresco(batidaRecebida)) {
      const velFecha = aplicarRecebida(batidaRecebida, {
        velMin: P.velMinRecebidaPedestre, fator: P.fatorRecebidaPedestre,
        origem: 'recebido-pedestre' });
      if (velFecha !== false) {
        s.impactosRecebidosPedestre++;
        s.ultimoRecebidoPedestreVel = velFecha;
        s.desdeRecebidaPedestre = 0;
      }
    }
  } else {
    const velAnt = s.velAnterior;
    const velMinProprio = ativoBarco ? P.velMinBarco : P.velMinImpacto;
    const fatorProprio = ativoBarco ? P.fatorBarco : 1;
    const impacto = velAnt >= velMinProprio
      && velInst <= Math.max(0.6, velAnt * P.fracaoQueda);
    if (impacto) {
      const ganho = shakeAtivo
        ? fatorProprio
          * clamp((velAnt - P.traumaVelInicio) / P.traumaVelEscala, 0, 1) : 0;
      s.trauma = clamp(s.trauma + ganho, 0, 1);
      s.mergulho = -P.mergulhoMax * ganho;
      s.direcaoImpacto = s.ultimaDirecao ? [...s.ultimaDirecao] : null;
      s.impulso = clamp(Math.max(s.impulso, ganho), 0, 1);
      s.impactos++; s.ultimoImpactoVel = velAnt; s.desdeImpacto = 0;
      if (ativoBarco) { s.impactosBarco++; s.ultimoBarcoVel = velAnt; }
      s.origemImpacto = ativoBarco ? 'barco' : 'proprio';
      // impacto não é freio: zera a cadeia de desaceleração
      s.velSuave = velInst; s.desaceleracao = 0;
    } else {
      const velSuaveAnt = s.velSuave;
      s.velSuave = ema(s.velSuave, velInst, passo, P.tauVelocidade);
      const desacelInst = (s.velSuave - velSuaveAnt) / passo;
      s.desaceleracao = ema(s.desaceleracao, desacelInst, passo, P.tauDesaceleracao);
    }
    s.velAnterior = velInst;

    // Batida recebida (r15): evento do veiculoDirigivel, só parado/
    // devagar (velAnt < limiar próprio — acima disso o impacto
    // próprio já disparou pelo stop), fora do cooldown, evento
    // fresco. Direção = direção do agressor; o tranco empurra nesse
    // sentido e quem inverte pitch/roll é o cameraModos via
    // origemImpacto='recebido' (batida atrás = cabeça para trás).
    if (ativo && batidaRecebida && !impacto && velAnt < P.velMinImpacto
      && s.desdeRecebida >= P.cooldownRecebida
      && eventoFresco(batidaRecebida)) {
      const velFecha = aplicarRecebida(batidaRecebida, {
        velMin: P.velMinRecebida, fator: P.fatorRecebida, origem: 'recebido' });
      if (velFecha !== false) {
        s.impactosRecebidos++;
        s.ultimoRecebidoVel = velFecha;
        s.desdeRecebida = 0;
      }
    }

    const freando = ativo && freioAtivo && s.velSuave >= P.freioVelMin
      && s.desaceleracao <= -P.freioDesacelInicio;
    const fovAlvo = freando
      ? -P.fovFreioMax * suave((-s.desaceleracao - P.freioDesacelInicio)
        / (P.freioDesacelCheia - P.freioDesacelInicio))
      : 0;
    s.fovFreio = ema(s.fovFreio, fovAlvo, passo,
      fovAlvo < s.fovFreio ? P.tauFovFecha : P.tauFovVolta);
    if (fovAlvo === 0 && Math.abs(s.fovFreio) < 0.05) s.fovFreio = 0;
  }

  if (!shakeAtivo) { s.trauma = 0; s.mergulho = 0; s.impulso = 0; }
  s.impulso *= Math.exp(-passo / P.tauImpulso);
  if (s.impulso < 0.005) s.impulso = 0; // resíduo <0,03 cm
  s.trauma = Math.max(0, s.trauma - P.decaimentoTrauma * passo);
  s.mergulho = ema(s.mergulho, 0, passo, P.tauMergulho);
  if (Math.abs(s.mergulho) < 0.0002) s.mergulho = 0;
  if (s.trauma > 0) s.fase += passo;
  gravar();
  return snapshot(s, P);
}

export function reiniciarImpacto(estado) {
  if (!estado || (typeof estado !== 'object' && typeof estado !== 'function'))
    return criarEstadoImpacto();
  const neutro = criarEstadoImpacto();
  for (const chave of Object.keys(neutro)) escrever(estado, chave, neutro[chave]);
  return estado;
}
