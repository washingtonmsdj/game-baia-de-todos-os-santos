// Núcleo puro de troca de ombro + base de mira (nº 19A, prontidão).
// Sem three/DOM — testável na VM e no PC; quem aplica é o integrador
// (cameraModos.js compõe ombro/distância/pivô no resolver existente,
// main.js liga tecla V, botão direito, persistência e retículo).
//
// Ombro: ladoOmbro ∈ {+1 direita, −1 esquerda}; ombroSuave persegue
// ladoOmbro × ombroAlvo com 1−exp(−dt·taxaTrocaOmbro), passando por 0
// no meio da troca (comportamento GTA, sem salto). O resolver de
// terceira pessoa já é ciente de sinal e encolhe |ombro| contra
// parede — aqui não há colisão nova. Os extras de chase/lean
// espelham com o lado (são relativos ao ombro ativo).
//
// Mira: segurar botão direito (sem toggle na v1). Blend 0..1 sobe
// com taxaMiraEntrada e desce com taxaMiraSaida (sair um pouco mais
// rápido). Contexto inválido (fora da terceira pessoa, veículo,
// água ≠ 'A PÉ'/null, pausa, sem pointer lock, mira desativada nas
// opções) força pressionado=false — fail-closed, nunca mira sozinho.
// Efeitos compostos pelo blend: distância-alvo, ombro-alvo, altura
// do pivô, delta de FOV (via fatorMira no cameraFovPitchCore, único
// escritor de FOV) e fator de sensibilidade. A distância manual do
// jogador é preservada: este núcleo só devolve o alvo composto, quem
// integra não sobrescreve o zoom salvo.

import { COORD_MAX_M } from './geometriaQuadCore.mjs';

export const PARAMETROS_MIRA = Object.freeze({
  ombro: 0.55,              // m, ombro fora da mira (mesmo default do PARAMETROS_TP)
  ombroMira: 0.75,          // m, afasta o avatar do centro/retículo mirando
  distanciaMira: 1.8,       // m, distância-alvo mirando
  alturaPivo: 1.6,          // m, pivô fora da mira
  alturaPivoMira: 1.55,     // m, altura do olho mirando
  fovMiraDelta: -12,        // graus sobre o FOV base, mirando cheio
  sensibilidadeMira: 0.6,   // × sobre a sensibilidade base, mirando cheio
  taxaTrocaOmbro: 10,       // /s (8/s deixava resíduo de 0,02 m em 0,5 s; 10/s fecha ±0,01)
  taxaMiraEntrada: 10,      // /s, blend ≥0,95 em ~0,30 s
  taxaMiraSaida: 12,        // /s, blend ≤0,05 em ~0,25 s
  miraAtiva: true,          // toggle das opções: desliga a mira inteira
  trocaOmbroAtiva: true,    // toggle das opções: desliga a tecla V
  avatarSegueCameraParado: false, // parado sem mirar, girar o mouse não gira o avatar
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finito = (v, padrao) => (Number.isFinite(v) ? v : padrao);
const lerp = (a, b, t) => a + (b - a) * t;

// Parâmetros vêm de opções/settings: valor inválido (NaN, taxa
// negativa) não pode divergir o blend nem inverter a sensibilidade.
// Fora da faixa cai no clamp; não-finito cai no padrão declarado.
function parametrosValidos(parametros = {}) {
  const bruto = { ...PARAMETROS_MIRA, ...parametros };
  const faixa = (chave, lo, hi) =>
    clamp(finito(bruto[chave], PARAMETROS_MIRA[chave]), lo, hi);
  return {
    ombro: faixa('ombro', 0, 2), ombroMira: faixa('ombroMira', 0, 2),
    distanciaMira: faixa('distanciaMira', 0.3, 10),
    alturaPivo: faixa('alturaPivo', 0, 3),
    alturaPivoMira: faixa('alturaPivoMira', 0, 3),
    fovMiraDelta: faixa('fovMiraDelta', -30, 30),
    sensibilidadeMira: faixa('sensibilidadeMira', 0, 2),
    taxaTrocaOmbro: faixa('taxaTrocaOmbro', 0, 60),
    taxaMiraEntrada: faixa('taxaMiraEntrada', 0, 60),
    taxaMiraSaida: faixa('taxaMiraSaida', 0, 60),
    // Booleano coagido ('false' de settings/URL) nao desliga nem liga:
    // so booleano de verdade vale, resto cai no padrao declarado —
    // mesma regua do normalizeSettings (pauseMenu).
    miraAtiva: typeof bruto.miraAtiva === 'boolean'
      ? bruto.miraAtiva : PARAMETROS_MIRA.miraAtiva,
    trocaOmbroAtiva: typeof bruto.trocaOmbroAtiva === 'boolean'
      ? bruto.trocaOmbroAtiva : PARAMETROS_MIRA.trocaOmbroAtiva,
    avatarSegueCameraParado: bruto.avatarSegueCameraParado === true,
  };
}

// Persistência (bay-camera-v1.ladoOmbro): ausente/inválido → +1
// (direita, comportamento histórico); saves antigos abrem iguais.
export function normalizarLadoOmbro(valor) {
  return valor === -1 || valor === '-1' ? -1 : 1;
}

export function criarEstadoOmbroMira(opcoes = {}) {
  const { ladoOmbro = 1, parametros = {} } = opcoes ?? {}; // null = padrão
  const P = parametrosValidos(parametros);
  const lado = normalizarLadoOmbro(ladoOmbro);
  return {
    ladoOmbro: lado,
    ombroSuave: lado * P.ombro,
    miraBlend: 0,
    pressionado: false,
    trocas: 0,
  };
}

// Estado envenenado (frame anterior inválido, save adulterado) se
// recupera nos domínios que o próprio núcleo produz — como os
// núcleos irmãos (chase/bob/lean). Sem isso, miraBlend/ombroSuave
// NaN com dt=0 devolvia a saída inteira NaN e ladoOmbro=0 travava
// a troca em -0 para sempre.
function sanearEstado(estado, P) {
  estado.ladoOmbro = normalizarLadoOmbro(estado.ladoOmbro);
  estado.miraBlend = clamp(finito(estado.miraBlend, 0), 0, 1);
  const alvo = estado.ladoOmbro * lerp(P.ombro, P.ombroMira, estado.miraBlend);
  estado.ombroSuave = clamp(finito(estado.ombroSuave, alvo), -2, 2);
  estado.trocas = Number.isSafeInteger(estado.trocas) && estado.trocas >= 0
    ? estado.trocas : 0;
}

// Só atua em terceira pessoa a pé; fora disso a tecla é ignorada
// (não enfileira troca para depois). Devolve o lado resultante.
export function trocarOmbro(estado, contexto = {}, parametros = {}) {
  const P = parametrosValidos(parametros);
  sanearEstado(estado, P);
  if (!P.trocaOmbroAtiva || !contextoValidoOmbro(contexto)) return estado.ladoOmbro;
  estado.ladoOmbro = -estado.ladoOmbro;
  estado.trocas++;
  return estado.ladoOmbro;
}

// Para persistência/teste: define o lado sem animar a partir do zero
// (ombroSuave parte do lado novo — abrir o jogo já no ombro salvo).
export function setLadoOmbro(estado, lado, parametros = {}) {
  const P = parametrosValidos(parametros);
  sanearEstado(estado, P);
  estado.ladoOmbro = normalizarLadoOmbro(lado);
  const alvo = estado.ladoOmbro * lerp(P.ombro, P.ombroMira, estado.miraBlend);
  estado.ombroSuave = alvo;
  return estado.ladoOmbro;
}

function contextoValidoOmbro(contexto) {
  return contexto?.modo === 'terceira-pessoa'
    && contexto.veiculoOcupado !== true;
}

// Mira só com: terceira pessoa, a pé (água null/'A PÉ'), sem veículo,
// sem pausa/menu e com pointer lock. Qualquer desvio cancela.
export function contextoValidoMira(contexto) {
  return contexto?.modo === 'terceira-pessoa'
    && contexto.veiculoOcupado !== true
    && (contexto.modoAgua == null || contexto.modoAgua === 'A PÉ')
    && contexto.pausado !== true
    && contexto.pointerLock === true;
}

// Um passo. `distanciaBase` é a distância manual/zoom atual do
// jogador (preservada fora da mira); `extras` são chase.ombroExtra +
// lean.ombroExtra já somados pelo integrador (espelham com o lado).
export function passoOmbroMira(estado, opcoes = {}) {
  const { dt, pressionado = false, contexto = {},
    distanciaBase = 3.4, extras = 0, parametros = {} } = opcoes ?? {}; // null = padrão
  const P = parametrosValidos(parametros);
  sanearEstado(estado, P);
  const passo = clamp(finito(dt, 0), 0, 0.25);

  // 'false' truthy mirava sozinho: botao so vale booleano de verdade.
  const querMirar = pressionado === true && P.miraAtiva && contextoValidoMira(contexto);
  estado.pressionado = querMirar;
  if (passo > 0) {
    const taxa = querMirar ? P.taxaMiraEntrada : P.taxaMiraSaida;
    const alvoBlend = querMirar ? 1 : 0;
    estado.miraBlend += (alvoBlend - estado.miraBlend) * (1 - Math.exp(-passo * taxa));
    if (Math.abs(estado.miraBlend - alvoBlend) < 0.001) estado.miraBlend = alvoBlend;

    const ombroAlvo = estado.ladoOmbro * lerp(P.ombro, P.ombroMira, estado.miraBlend);
    estado.ombroSuave += (ombroAlvo - estado.ombroSuave)
      * (1 - Math.exp(-passo * P.taxaTrocaOmbro));
    if (Math.abs(estado.ombroSuave - ombroAlvo) < 0.0005) estado.ombroSuave = ombroAlvo;
    estado.miraBlend = clamp(finito(estado.miraBlend, 0), 0, 1);
    estado.ombroSuave = finito(estado.ombroSuave, ombroAlvo);
  }

  const blend = estado.miraBlend;
  return {
    ladoOmbro: estado.ladoOmbro,
    ombroSuave: estado.ombroSuave,
    // Composição para o resolver: extras espelham com o lado ativo.
    // Extras legítimos somam ≤2,45 m (chase 0,45 + lean ≤2) e a
    // distância manual vive em 0..100 no resolver: finito absurdo
    // (1e308) ia cru para ombro/distância da câmera.
    ombroEfetivo: estado.ombroSuave
      + clamp(finito(extras, 0), -5, 5) * estado.ladoOmbro,
    miraBlend: blend,
    miraAtiva: blend > 0.5,
    reticuloVisivel: blend > 0.5,
    distanciaAlvo: lerp(clamp(finito(distanciaBase, 3.4), 0, 100),
      P.distanciaMira, blend),
    alturaPivo: lerp(P.alturaPivo, P.alturaPivoMira, blend),
    fovDelta: P.fovMiraDelta * blend,
    fatorMira: blend, // para o cameraFovPitchCore (escritor único de FOV)
    fatorSensibilidade: lerp(1, P.sensibilidadeMira, blend),
  };
}

// Sensibilidade efetiva sem deriva: sempre base × fator do blend
// atual, nunca multiplicação acumulada sobre o valor anterior.
export function sensibilidadeEfetiva(base, miraBlend, parametros = {}) {
  const P = parametrosValidos(parametros);
  return finito(base, 1) * lerp(1, P.sensibilidadeMira, clamp(finito(miraBlend, 0), 0, 1));
}

// Consulta unica ao raycast injetado (origem, direcao, alcance) ->
// distancia|null, reusada pelo ponto de mira e pelos resolvers de
// colisao da camera (cameraModos). Raycast que lanca (mundo Rapier em
// estado quebrado) ou nao-funcao ('false' coagido) nao e obstrucao
// provada: vale null, igual a hit fora do contrato e a sem-raycast
// (fail-open declarado) — antes a excecao derrubava o update da
// camera inteiro, e o proximo quadro nem tentava de novo.
export function consultarRaycast(raycast, origem, direcao, alcance) {
  try {
    return typeof raycast === 'function'
      ? raycast(origem, direcao, alcance) : null;
  } catch { return null; }
}

// Ponto de mira (prepara combate futuro, sem implementá-lo): raio do
// centro da câmera pelo mesmo raycast injetado do resolver
// (origem, direção, alcance) → distância|null. Só chamar mirando —
// fora da mira o snapshot expõe ponto=null e nenhum raio é disparado.
export function pontoDeMira(origem, frente, raycast, alcance = 100) {
  // Origem/frente/alcance inválidos geravam ponto NaN no snapshot:
  // sem raio disparado e ponto = origem saneada, declarado sem acerto.
  // Finito absurdo idem: origem/alcance 1e308 punham o ponto a
  // 1e308 m no snapshot e frente diagonal absurda transbordava o
  // hypot para Infinity, colapsando a direção. Teto de coordenada
  // SSOT (50 km) na origem/alcance e normalização escalada pelo
  // maior componente, como nos núcleos irmãos.
  const o = [origem?.[0], origem?.[1], origem?.[2]];
  if (!o.every((v) => Number.isFinite(v) && Math.abs(v) <= COORD_MAX_M))
    return { ponto: [0, 0, 0], distancia: 0, acertou: false };
  const comp = [frente?.[0], frente?.[1], frente?.[2]];
  if (!comp.every(Number.isFinite))
    return { ponto: o, distancia: 0, acertou: false };
  const maior = Math.max(Math.abs(comp[0]), Math.abs(comp[1]), Math.abs(comp[2]));
  const normaEscalada = maior > 0
    ? Math.hypot(comp[0] / maior, comp[1] / maior, comp[2] / maior) : 0;
  if (!(maior * normaEscalada > 1e-9))
    return { ponto: o, distancia: 0, acertou: false };
  alcance = Number.isFinite(alcance) && alcance > 0
    ? Math.min(alcance, COORD_MAX_M) : 100;
  const f = comp.map((v) => v / maior / normaEscalada);
  const dist = consultarRaycast(raycast, o, f, alcance);
  const acertou = Number.isFinite(dist) && dist >= 0 && dist <= alcance;
  const d = acertou ? dist : alcance;
  return {
    ponto: [o[0] + f[0] * d, o[1] + f[1] * d, o[2] + f[2] * d],
    distancia: d,
    acertou,
  };
}

export function snapshotOmbroMira(estado, saida, ponto = null) {
  return {
    ladoOmbro: estado.ladoOmbro,
    ombroEfetivo: Math.round(saida.ombroEfetivo * 1000) / 1000,
    mira: {
      blend: Math.round(saida.miraBlend * 1000) / 1000,
      ativa: saida.miraAtiva,
      ponto: saida.miraAtiva ? ponto : null,
    },
  };
}
