// Bay of All Saints — correntes/marés/chuva VISUAIS (água item 8, núcleo puro).
// O gameplay já amostra correntes-core (deriva barco/nadador); aqui o
// MESMO dado vira visual sem fonte paralela: o vetor base (maré=1) é
// assado nos canais B/A do campo-costa (campo-costa-core) e a maré
// entra como uniforme por frame (fator + nível ±0,15 m). Chuva lê o
// clima do ceu-core (SSOT) no runtime e vira anéis procedurais no
// slope perto da câmera. Zero passe/draw call novo.

import {
  CORRENTE_LIMITES, mareValida, sampleCurrent, tideFactor,
  zonaCorrenteAmostravel,
} from './correntes-core.mjs';

// Candidato (NÃO aprovado): promover só com foto/vídeo no PC — espuma
// derivando no sentido da zona e anéis de chuva perto da câmera.
export const CANDIDATE_CORRENTES_VISUAIS = Object.freeze({
  schema: 'boas/correntes-visuais-v1',
  approved: false,
  capCorrenteMS: 2.5,     // mesmo teto de sampleCurrent (codificação B/A)
  amplitudeMareM: 0.15,   // nível visual da maré (±), spec §2.11
  derivaSlope: 0.55,      // fração da corrente que arrasta slope/espuma
  periodoFluxoS: 14,      // crossfade do flow map (sem salto de fase)
  chuvaCelulaM: 0.85,     // grade dos anéis de chuva
  chuvaRaioM: 0.34,       // raio final do anel
  chuvaDuracaoS: 0.9,     // vida de cada anel
  chuvaAlcanceM: 70,      // anéis só perto da câmera (fade até aqui)
  chuvaForcaSlope: 0.16,  // slope máximo do anel (antes do fade)
});

const TAU = Math.PI * 2;
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function validateCorrentesVisuais(doc) {
  const errors = [];
  if (!doc || doc.schema !== CANDIDATE_CORRENTES_VISUAIS.schema) errors.push('schema');
  // approved coagido ('false' truthy) promovia a candidata sem
  // gate humano; ausente segue dado antigo, presente só booleano.
  if (doc?.approved !== undefined && typeof doc.approved !== 'boolean') {
    errors.push('approved deve ser boolean');
  }
  const inRange = (v, lo, hi) => finite(v) && v >= lo && v <= hi;
  if (!inRange(doc?.capCorrenteMS, 0.1, 3)) errors.push('capCorrenteMS fora 0.1..3');
  if (!inRange(doc?.amplitudeMareM, 0, 0.5)) errors.push('amplitudeMareM fora 0..0.5');
  if (!inRange(doc?.derivaSlope, 0, 2)) errors.push('derivaSlope fora 0..2');
  if (!inRange(doc?.periodoFluxoS, 2, 60)) errors.push('periodoFluxoS fora 2..60');
  if (!inRange(doc?.chuvaCelulaM, 0.2, 3)) errors.push('chuvaCelulaM fora 0.2..3');
  if (!inRange(doc?.chuvaRaioM, 0.05, 1)) errors.push('chuvaRaioM fora 0.05..1');
  if (!inRange(doc?.chuvaDuracaoS, 0.2, 3)) errors.push('chuvaDuracaoS fora 0.2..3');
  if (!inRange(doc?.chuvaAlcanceM, 5, 300)) errors.push('chuvaAlcanceM fora 5..300');
  if (!inRange(doc?.chuvaForcaSlope, 0, 1)) errors.push('chuvaForcaSlope fora 0..1');
  return { ok: errors.length === 0, errors };
}

const cfgDe = (config) => (validateCorrentesVisuais(config).ok
  ? config : CANDIDATE_CORRENTES_VISUAIS);

// Vetor base p/ assar: sampleCurrent com a maré removida das zonas
// (fator 1). O shader multiplica pelo fator de maré do frame — uma
// textura estática serve enchente e vazante (reversão incluída).
export function vetorBaseCorrente(doc, x, z) {
  // Mesma defesa do sampleCurrent/estadoMare: zones não-array ou zona
  // nula/primitiva no dado não lança nem derruba o bake do campo-costa
  // (o correnteAt que lança é desligado na 1ª texel e a corrente
  // visual some inteira, divergindo do gameplay que ignora a zona
  // quebrada e soma as válidas).
  const zonas = (Array.isArray(doc?.zones) ? doc.zones : [])
    .filter((z) => z && typeof z === 'object' && !Array.isArray(z));
  if (!zonas.length) return { vx: 0, vz: 0, speed: 0 };
  const semMare = { ...doc, zones: zonas.map(({ tide, ...zona }) => zona) };
  return sampleCurrent(semMare, x, z, 0);
}

// Estado visual da maré no instante t: fator (multiplica o vetor
// assado) + nível visual. Zona dominante = maior speed_m_s (o dado
// candidato tem uma; zonas com fases distintas aproximam pela
// dominante, declarado). Canal reversível: corrente ~ sin(fase),
// nível ~ -cos(fase) (corrente máxima na meia-maré, nível no extremo
// com corrente zero). Enseada (pulso): nível acompanha o pulso.
// Sem dado/maré: fator 1, nível 0 — visual anterior exato.
export function estadoMare(doc, t_s = 0, config = CANDIDATE_CORRENTES_VISUAIS) {
  const cfg = cfgDe(config);
  const zonas = (Array.isArray(doc?.zones) ? doc.zones : [])
    .filter((z) => z && typeof z === 'object'
      // Mesma régua do sampler: zona não-amostrável (velocidade fora
      // de 0..3, shape/bounds/direção/feather inválidos) é ignorada
      // pelo gameplay e pelo bake — não pode roubar a dominância da
      // zona válida e reverter fator/nível da maré visual.
      && zonaCorrenteAmostravel(z));
  if (!zonas.length || !finite(t_s)) {
    return { fator: 1, nivelM: 0, zonaId: null, approved: false };
  }
  const velocidade = (z) => z.speed_m_s;
  const zona = zonas.reduce((a, b) => (velocidade(b) > velocidade(a) ? b : a));
  // Dominante é a maior speed entre TODAS as amostráveis, não só as
  // com maré: filtrar por tide antes fazia zona fraca com maré
  // reversível (0,1 m/s) impor fator -1 ao vetor assado dominado
  // por zona forte sem maré (3 m/s) — visual revertia a corrente
  // que o gameplay mantém constante. Dominante sem maré = fator 1
  // e nível 0, o visual anterior exato. Maré presente na dominante
  // entra mesmo não-objeto: presente e inválida cai no fator 0
  // abaixo, mesma régua do sampler.
  if (zona.tide == null) {
    return { fator: 1, nivelM: 0, zonaId: null, approved: false };
  }
  // Identidade aparada, mesma régua do validateCurrents: id só de
  // espaços não identifica a zona dominante no snapshot.
  const zonaId = typeof zona.id === 'string' && zona.id.trim()
    ? zona.id.trim() : null;
  // Maré malformada = fator 0 (mesma semântica de tideFactor no
  // gameplay) e nível neutro 0: clamp de NaN daria nivelM NaN no
  // uniforme do shader, e período <= 0 inventaria nível extremo.
  if (!mareValida(zona.tide)) {
    return { fator: 0, nivelM: 0, zonaId, approved: false };
  }
  const periodo = zona.tide.period_s ?? 21600;
  const phase0 = zona.tide.phase0 ?? 0;
  const fator = tideFactor(zona.tide, t_s);
  const fase = TAU * (t_s / Math.max(1, periodo)) + phase0;
  const nivelM = cfg.amplitudeMareM * (zona.tide.reverse
    ? -Math.cos(fase)
    : 2 * fator - 1);
  return {
    fator: clamp(fator, -1, 1),
    nivelM: clamp(nivelM, -cfg.amplitudeMareM, cfg.amplitudeMareM),
    zonaId,
    approved: false,
  };
}

// Codificação B/A do campo-costa: vetor assinado -> [0,1] por canal.
export function codificarVetorCorrente(vx, vz, config = CANDIDATE_CORRENTES_VISUAIS) {
  const { capCorrenteMS: cap } = cfgDe(config);
  const enc = (v) => clamp((finite(v) ? v : 0) / cap, -1, 1) * 0.5 + 0.5;
  return [enc(vx), enc(vz)];
}

export function decodificarVetorCorrente(b, a, config = CANDIDATE_CORRENTES_VISUAIS) {
  const { capCorrenteMS: cap } = cfgDe(config);
  const dec = (v) => (clamp(finite(v) ? v : 0.5, 0, 1) * 2 - 1) * cap;
  const vx = dec(b); const vz = dec(a);
  return { vx, vz, speed: Math.hypot(vx, vz) };
}

// Hash de célula dos anéis de chuva — MESMA fórmula no GLSL gerado
// (espelho CPU p/ teste; fract(sin(dot)) clássico, sem textura).
function hashCelula(ix, iz, semente) {
  const s = Math.sin(ix * 127.1 + iz * 311.7 + semente * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

// Anel de chuva CPU (referência do GLSL): grade de células, cada uma
// com centro jitterado e fase própria; anel expande e desvanece.
// Devolve slope (direção radial × derivada do anel) e máscara 0..1.
// distCameraM governa o fade de alcance; footprint aposenta o detalhe
// abaixo do pixel (longe vira só rugosidade via variância do shader).
export function anelChuva(x, z, t_s, opcoes) {
  const {
    distCameraM = 0, footprintM = 0, config = CANDIDATE_CORRENTES_VISUAIS,
  } = opcoes ?? {};
  const cfg = cfgDe(config);
  // Distância/footprint inválidos aposentam o anel (zero), mesma
  // semântica do footprint quebrado em ondas-core: clamp de NaN é
  // NaN, escapava do fade<=0 e devolvia slope/máscara NaN.
  // Finito absurdo idem: x/z 1e308 transbordava a célula/hash e
  // devolvia slope/máscara NaN; tempo gigante perde a fase. Tetos
  // SSOT: coordenada das correntes (50 km) e tempo das ondas (1e6 s).
  if (![x, z, t_s, distCameraM, footprintM].every(finite)
    || Math.abs(x) > CORRENTE_LIMITES.coordMaxM
    || Math.abs(z) > CORRENTE_LIMITES.coordMaxM
    || Math.abs(t_s) > 1e6) {
    return { slopeX: 0, slopeZ: 0, mascara: 0 };
  }
  const fadeAlcance = 1 - clamp((distCameraM - cfg.chuvaAlcanceM * 0.55)
    / (cfg.chuvaAlcanceM * 0.45), 0, 1);
  const fadeFootprint = 1 - clamp((footprintM - 0.05) / 0.25, 0, 1);
  const fade = fadeAlcance * fadeFootprint;
  if (fade <= 0) return { slopeX: 0, slopeZ: 0, mascara: 0 };
  const cel = cfg.chuvaCelulaM;
  const cx = Math.floor(x / cel); const cz = Math.floor(z / cel);
  let slopeX = 0; let slopeZ = 0; let mascara = 0;
  for (let j = -1; j <= 1; j += 1) {
    for (let i = -1; i <= 1; i += 1) {
      const ix = cx + i; const iz = cz + j;
      const px = (ix + 0.15 + 0.7 * hashCelula(ix, iz, 1)) * cel;
      const pz = (iz + 0.15 + 0.7 * hashCelula(ix, iz, 2)) * cel;
      // fract do GLSL é sempre 0..1; o % do JS guarda o sinal e
      // tempo negativo (relógio deslocado) dava fase negativa —
      // raio negativo e anel apagado no espelho CPU, divergindo do
      // shader na mesma fase. Mesma régua da fase da espuma.
      const fase = ((t_s / cfg.chuvaDuracaoS + hashCelula(ix, iz, 3)) % 1 + 1) % 1;
      const raio = 0.04 + fase * (cfg.chuvaRaioM - 0.04);
      const dx = x - px; const dz = z - pz;
      const dist = Math.hypot(dx, dz);
      if (dist < 1e-5) continue;
      const largura = 0.035 + fase * 0.05;
      const anel = Math.exp(-((dist - raio) ** 2) / (2 * largura * largura))
        * (1 - fase) * (1 - fase);
      // Derivada radial: dentro do anel inclina p/ fora, fora p/ dentro.
      const derivada = anel * (raio - dist) / (largura * largura) * 0.02;
      slopeX += (dx / dist) * derivada;
      slopeZ += (dz / dist) * derivada;
      mascara = Math.max(mascara, anel);
    }
  }
  const forca = cfg.chuvaForcaSlope * fade;
  return {
    slopeX: clamp(slopeX, -1, 1) * forca,
    slopeZ: clamp(slopeZ, -1, 1) * forca,
    mascara: clamp(mascara, 0, 1) * fade,
  };
}

const glslFloat = (v) => {
  const s = Number(v).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0');
  return s.includes('.') ? s : `${s}.0`;
};

// GLSL gerado das MESMAS constantes (CPU=GPU): decodificação do vetor
// B/A, advecção flow-map (2 fases em crossfade, sem salto) e anéis de
// chuva. Quem chama só avalia chuva com uChuva>0 e perto da câmera.
export function correntesVisuaisGLSL(config = CANDIDATE_CORRENTES_VISUAIS) {
  const cfg = cfgDe(config);
  return /* glsl */`
vec2 vetorCorrenteCampo(vec2 ba, float fatorMare) {
  return (ba * 2.0 - 1.0) * ${glslFloat(cfg.capCorrenteMS)} * fatorMare;
}
// Flow map: duas fases defasadas de meio período em crossfade — o
// slope/espuma derivam ao longo da corrente sem salto quando a fase
// vira. Corrente zero = as duas amostras coincidem (visual anterior).
vec2 deslocamentoFluxo(vec2 corrente, float tempo, out float pesoFase) {
  float fase = fract(tempo / ${glslFloat(cfg.periodoFluxoS)});
  pesoFase = 1.0 - abs(2.0 * fase - 1.0);
  return corrente * (${glslFloat(cfg.derivaSlope)} * ${glslFloat(cfg.periodoFluxoS)} * fase);
}
vec2 deslocamentoFluxoB(vec2 corrente, float tempo) {
  float fase = fract(tempo / ${glslFloat(cfg.periodoFluxoS)});
  return corrente * (${glslFloat(cfg.derivaSlope)} * ${glslFloat(cfg.periodoFluxoS)})
    * (fase - 1.0);
}
float hashCelulaChuva(vec2 celula, float semente) {
  return fract(sin(dot(celula, vec2(127.1, 311.7)) + semente * 74.7) * 43758.5453);
}
// Anéis de chuva: slope radial + máscara (out). Gate de alcance/
// footprint quem chama aplica multiplicando pelo fade devolvido em
// mascara; aqui o custo é 3x3 células só no pixel com chuva.
vec2 aneisChuva(vec2 xz, float tempo, float distCameraM, float footprintM,
    out float mascara) {
  float fade = (1.0 - smoothstep(${glslFloat(cfg.chuvaAlcanceM * 0.55)},
      ${glslFloat(cfg.chuvaAlcanceM)}, distCameraM))
    * (1.0 - smoothstep(0.05, 0.30, footprintM));
  mascara = 0.0;
  if (fade <= 0.001) return vec2(0.0);
  float cel = ${glslFloat(cfg.chuvaCelulaM)};
  vec2 base = floor(xz / cel);
  vec2 slope = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 celula = base + vec2(float(i), float(j));
      vec2 centro = (celula + 0.15 + 0.7 * vec2(
        hashCelulaChuva(celula, 1.0), hashCelulaChuva(celula, 2.0))) * cel;
      float fase = fract(tempo / ${glslFloat(cfg.chuvaDuracaoS)}
        + hashCelulaChuva(celula, 3.0));
      float raio = 0.04 + fase * ${glslFloat(cfg.chuvaRaioM - 0.04)};
      vec2 delta = xz - centro;
      float dist = length(delta);
      if (dist < 0.00001) continue;
      float largura = 0.035 + fase * 0.05;
      float anel = exp(-pow(dist - raio, 2.0) / (2.0 * largura * largura))
        * (1.0 - fase) * (1.0 - fase);
      float derivada = anel * (raio - dist) / (largura * largura) * 0.02;
      slope += (delta / dist) * derivada;
      mascara = max(mascara, anel);
    }
  }
  mascara *= fade;
  return clamp(slope, vec2(-1.0), vec2(1.0))
    * (${glslFloat(cfg.chuvaForcaSlope)} * fade);
}`;
}
