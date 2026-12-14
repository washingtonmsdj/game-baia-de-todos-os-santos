// Bay of All Saints — caústicas de água (núcleo puro, engine-neutro).
// Sem Three/Rapier/textura: padrão procedural determinístico no plano XZ
// do runtime (X,Z,-Y), espelhado no GLSL de causticas-three.mjs.
// Caústica é luz no FUNDO (areia, cais submerso, casco, píer), não na
// superfície: quem aplica é o material do chão/objeto submerso.
// Contrato Bay: nível da água 0,35 m; padrão visual não é colisão/gameplay.

export const CAUSTICS_SCHEMA = 'boas/water-caustics-v1';
export const QUALITY_FACTOR = Object.freeze({ off: 0, low: 0.55, medium: 0.85, high: 1 });

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };

// Candidato (NÃO aprovado): sol quente do water.js (#fff2cf), escala que
// dá filamento de ~1-3 m no raso. Promover só após passe visual no
// waterfront/píer B56 com ?water=1 — número bonito no papel não prova cena.
export const CANDIDATE_CAUSTICS = Object.freeze({
  schema: CAUSTICS_SCHEMA,
  approved: false,
  scale: 0.32,        // ciclos/m no plano XZ
  strength: 0.65,     // teto de intensidade 0..1
  speed: 0.65,        // multiplicador do tempo
  turbidity: 0.18,    // atenuação extra por metro de profundidade
  maxDepthM: 18,      // além disso nem calcula (baía funda não cintila)
  color: [1.0, 0.95, 0.81],
});

export function validateCaustics(doc) {
  const errors = [];
  if (!doc || doc.schema !== CAUSTICS_SCHEMA) errors.push('schema');
  const inRange = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  if (!inRange(doc?.scale, 0.05, 2)) errors.push('scale fora 0.05..2');
  if (!inRange(doc?.strength, 0, 1)) errors.push('strength fora 0..1');
  if (!inRange(doc?.speed, 0, 3)) errors.push('speed fora 0..3');
  if (!inRange(doc?.turbidity, 0, 2)) errors.push('turbidity fora 0..2');
  if (!inRange(doc?.maxDepthM, 1, 40)) errors.push('maxDepthM fora 1..40');
  if (!Array.isArray(doc?.color) || doc.color.length !== 3 ||
      doc.color.some((c) => !inRange(c, 0, 1))) errors.push('color [r,g,b] 0..1');
  return { ok: errors.length === 0, errors };
}

// Filamentos por interferência de senos deformados (2 oitavas). Barato:
// sem textura, sem loop de voronoi; low pode usar só a 1ª oitava no GLSL.
// Retorna 0..1, determinístico em (x,z,t) — smoke pode amostrar e comparar.
export function causticPattern(x, z, t = 0, scale = CANDIDATE_CAUSTICS.scale) {
  if (![x, z, t, scale].every(Number.isFinite) || scale <= 0) return 0;
  const layer = (s, tt) => {
    let u = x * s, v = z * s;
    u += Math.sin(v * 1.7 + tt * 0.7) * 0.35;
    v += Math.cos(u * 1.5 - tt * 0.6) * 0.35;
    const a = Math.sin(u * 3.1 + Math.sin(v * 2.3 + tt));
    const b = Math.sin(v * 2.7 + Math.cos(u * 2.9 - tt * 0.8));
    const c = Math.sin((u + v) * 1.9 - tt * 0.5);
    const field = (a + b + c) / 3; // -1..1, zero = filamento
    return Math.pow(1 - Math.abs(field), 6);
  };
  return clamp01(layer(scale, t) * 0.75 + layer(scale * 2.3, t * 1.3 + 1.7) * 0.45);
}

// Intensidade final 0..1 para um ponto do fundo.
// depthM = waterLevel - y do ponto (<=0 seco: zero, sem cintilar no cais).
// Raso cintila mais; profundidade + turbidez apagam exponencial; sol
// baixo/noite apaga; debaixo d'água (blend da câmera submersa) aparece
// mais que visto de cima através da superfície.
export function causticsIntensity({
  depthM, sunElevationDeg = 55, underwaterBlend = 0,
  quality = 'medium', config = CANDIDATE_CAUSTICS,
} = {}) {
  const q = QUALITY_FACTOR[quality] ?? 0;
  if (!q || !Number.isFinite(depthM) || depthM <= 0 || depthM > config.maxDepthM) return 0;
  const shoreFade = smooth(depthM / 0.15); // não cola na linha d'água
  const attenuation = Math.exp(-depthM * (0.22 + config.turbidity));
  const sun = Math.pow(clamp01(Math.sin(sunElevationDeg * Math.PI / 180)), 0.7);
  const view = 0.55 + 0.45 * clamp01(underwaterBlend);
  return clamp01(config.strength * q * shoreFade * attenuation * sun * view);
}

// Amostra completa p/ CPU (testes, partículas, HUD de debug): padrão ×
// intensidade. O runtime visual usa o GLSL; isto é a referência do contrato.
export function sampleCaustics(x, z, y, t, opts = {}) {
  const config = opts.config ?? CANDIDATE_CAUSTICS;
  const waterLevel = opts.waterLevel ?? 0.35;
  const intensity = causticsIntensity({ depthM: waterLevel - y, config, ...opts });
  if (!intensity) return { pattern: 0, intensity: 0, value: 0 };
  const pattern = causticPattern(x, z, t * config.speed, config.scale);
  return { pattern, intensity, value: pattern * intensity };
}
