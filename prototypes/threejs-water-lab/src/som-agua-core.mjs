// Bay of All Saints — som ambiente da água (núcleo engine-neutro).
// Contrato de dado `boas/water-ambient-audio-v1`.
//
// Estado medido do runtime (2026-12-13): não há AudioContext nem
// asset de áudio no slice; água/nado/barco são mudos. Este núcleo
// define QUANTO cada camada soa (margem/cais, água aberta, casco,
// submerso) a partir de estado que o runtime já conhece. Distância
// até a água/margem NÃO é inventada: sem `distanceToWaterM` e fora
// da água, o mix é zero declarado (source:'none') — ouvir a baía
// da Rua Chile sem dado de distância seria fingir proximidade.
// Quem alimenta distância/rumo é um campo futuro da coastline
// (SDF/ponto mais próximo); dentro da água/barco, o som é fato.

export const WATER_AMBIENT_AUDIO_SCHEMA = 'boas/water-ambient-audio-v1';

// Candidato (NÃO aprovado): promoção exige escuta no waterfront com
// ?water=1&audio=1 (margem, nado, barco, mergulho) sem estouro/clique.
export const CANDIDATE_WATER_AMBIENT_AUDIO = Object.freeze({
  schema: WATER_AMBIENT_AUDIO_SCHEMA,
  approved: false,
  masterGain: 0.55,       // teto geral (antes do volume do jogador)
  shoreGain: 0.50,        // ondas batendo em cais/margem
  openWaterGain: 0.34,    // corpo da baía nadando/embarcado
  underwaterGain: 0.42,   // abafado, substitui a superfície
  boatGain: 0.38,         // casco/esteira conforme velocidade
  audibleDistanceM: 90,   // além disso a margem some
  fullDistanceM: 8,       // até aqui a margem está "na cara"
  heightScaleM: 35,       // olho alto (Cidade Alta) ouve mais longe/fraco
  boatFullSpeedMps: 8,
});

// Qualidade = quantas camadas de ruído procedural o adaptador cria.
// `off` = nenhum nó, comportamento atual (mudo).
export const AUDIO_QUALITY = Object.freeze({
  off:    Object.freeze({ layers: Object.freeze([]) }),
  low:    Object.freeze({ layers: Object.freeze(['shore', 'underwater']) }),
  medium: Object.freeze({ layers: Object.freeze(['shore', 'openWater', 'underwater', 'boat']) }),
  high:   Object.freeze({ layers: Object.freeze(['shore', 'shoreFar', 'openWater', 'underwater', 'boat']) }),
});

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

export function validateWaterAmbientAudio(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return { ok: false, errors: ['documento ausente'] };
  if (doc.schema !== WATER_AMBIENT_AUDIO_SCHEMA) errors.push(`schema esperado ${WATER_AMBIENT_AUDIO_SCHEMA}`);
  if (typeof doc.approved !== 'boolean') errors.push('approved deve ser boolean');
  for (const key of ['masterGain', 'shoreGain', 'openWaterGain', 'underwaterGain', 'boatGain']) {
    if (!finite(doc[key]) || doc[key] < 0 || doc[key] > 1) errors.push(`${key} deve ser 0..1`);
  }
  if (!finite(doc.audibleDistanceM) || !finite(doc.fullDistanceM)
      || doc.fullDistanceM < 0 || doc.audibleDistanceM <= doc.fullDistanceM) {
    errors.push('distâncias exigem 0 <= fullDistanceM < audibleDistanceM');
  }
  if (!finite(doc.heightScaleM) || doc.heightScaleM <= 0) errors.push('heightScaleM deve ser > 0');
  if (!finite(doc.boatFullSpeedMps) || doc.boatFullSpeedMps <= 0) errors.push('boatFullSpeedMps deve ser > 0');
  return { ok: errors.length === 0, errors };
}

export function audioQualityPreset(quality = 'medium') {
  return AUDIO_QUALITY[quality] ?? null;
}

const ZERO_MIX = Object.freeze({
  master: 0, shore: 0, shoreFar: 0, openWater: 0, underwater: 0, boat: 0,
  pan: 0, source: 'none', proximity: 0,
  filters: Object.freeze({ shoreHz: 700, openWaterHz: 520, underwaterHz: 220, boatHz: 420 }),
  swell: Object.freeze({ shoreHz: 0.07, shoreDepth: 0.35, openWaterHz: 0.045, openWaterDepth: 0.22 }),
});

// Mix instantâneo das camadas. Entradas são estado do runtime:
// distanceToWaterM (null = sem dado), shoreBearingRad relativo à
// câmera (null = centro), mode/aboard/overWater, velocidade do
// barco/corrente, altura do olho sobre a superfície, blend submerso.
export function ambientWaterMix({
  distanceToWaterM = null, shoreBearingRad = null,
  mode = 'A PÉ', aboard = false, overWater = false,
  boatSpeedMps = 0, currentSpeedMps = 0,
  eyeHeightAboveWaterM = null, underwaterBlend = 0,
  muted = false, volume = 1,
  quality = 'medium', config = CANDIDATE_WATER_AMBIENT_AUDIO,
} = {}) {
  const preset = audioQualityPreset(quality);
  if (!preset || preset.layers.length === 0) return { ...ZERO_MIX };
  if (!validateWaterAmbientAudio(config).ok) return { ...ZERO_MIX };
  if (muted || !finite(volume) || volume <= 0) return { ...ZERO_MIX };

  const inWater = aboard || mode === 'BARCO' || mode === 'NADANDO' || mode === 'MERGULHO';
  const hasDistance = finite(distanceToWaterM) && distanceToWaterM >= 0;
  if (!inWater && !hasDistance) return { ...ZERO_MIX };

  // Proximidade da margem: 1 junto à água, 0 no limite audível.
  // Dentro da água sem distância conhecida, margem não é afirmada.
  const proximity = hasDistance
    ? 1 - smooth((distanceToWaterM - config.fullDistanceM)
        / (config.audibleDistanceM - config.fullDistanceM))
    : 0;
  // Olho alto ouve a baía de longe e fraco (escarpa/Cidade Alta).
  const heightFactor = finite(eyeHeightAboveWaterM)
    ? 1 / (1 + Math.max(eyeHeightAboveWaterM, 0) / config.heightScaleM)
    : 1;
  const blend = clamp01(underwaterBlend);
  const surface = 1 - blend;
  const master = clamp01(config.masterGain * clamp01(volume));

  const shore = config.shoreGain * proximity * heightFactor * surface;
  // Camada distante (high): eco largo da margem, só quando ela existe.
  const shoreFar = preset.layers.includes('shoreFar') ? shore * 0.45 : 0;
  const currentBoost = finite(currentSpeedMps)
    ? 1 + 0.35 * clamp01(Math.abs(currentSpeedMps) / 1.5) : 1;
  const openWater = preset.layers.includes('openWater')
    ? config.openWaterGain * (inWater ? 1 : proximity * 0.55)
      * heightFactor * surface * currentBoost
    : 0;
  const speed01 = finite(boatSpeedMps)
    ? clamp01(Math.abs(boatSpeedMps) / config.boatFullSpeedMps) : 0;
  const boat = preset.layers.includes('boat') && aboard
    ? config.boatGain * (0.18 + 0.82 * speed01) * surface
    : 0;
  const underwater = config.underwaterGain * blend;

  return {
    master,
    shore: clamp01(shore),
    shoreFar: clamp01(shoreFar),
    openWater: clamp01(openWater),
    underwater: clamp01(underwater),
    boat: clamp01(boat),
    // Rumo da margem vira pan; sem rumo, centro (não inventa lado).
    pan: finite(shoreBearingRad) ? clamp(Math.sin(shoreBearingRad), -1, 1) * 0.7 : 0,
    source: inWater ? 'in-water' : 'distance',
    proximity,
    filters: {
      shoreHz: 620 + 260 * proximity,
      openWaterHz: 460 + 180 * speed01,
      underwaterHz: 180 + 90 * (1 - blend),
      boatHz: 340 + 520 * speed01,
    },
    swell: { ...ZERO_MIX.swell },
  };
}
