// Bay of All Saints — reflexo da água (núcleo engine-neutro).
// Contrato de dado `boas/water-reflection-v1`.
//
// Estado medido do runtime (water.js, 2026-12-13): o shader já tem
// Fresnel de Schlick (F0=0,025), céu analítico e especular do sol,
// mas NADA da cena reflete — Lacerda, cais, barco e prédios não
// aparecem na baía. Este núcleo define QUANTO reflete (Fresnel,
// rugosidade/glitter, distância, sol, submerso, qualidade); o
// adaptador Three gera a textura planar (câmera espelhada) e, sem
// ela, o céu analítico segue como fallback honesto — nunca finge
// reflexo da cidade que não renderizou.
// Coordenadas do runtime (X,Z,-Y), metros, Y para cima.

export const WATER_REFLECTION_SCHEMA = 'boas/water-reflection-v1';

// Candidato (NÃO aprovado): promoção exige passe visual no waterfront
// com ?water=1 conferindo Lacerda/cais refletidos sem tremida.
export const CANDIDATE_WATER_REFLECTION = Object.freeze({
  schema: WATER_REFLECTION_SCHEMA,
  approved: false,
  f0: 0.02,              // refletância normal da água (física ~0,02)
  strength: 0.85,        // peso do reflexo planar sobre o céu analítico
  distortion: 0.035,     // deslocamento de UV pela normal da onda
  roughness: 0.14,       // espalha o glitter do sol (0=espelho)
  fadeStartM: 260,       // além disso o planar perde p/ o céu (resolução)
  fadeEndM: 950,
  skyZenith: [0.30, 0.52, 0.78],
  skyHorizon: [0.74, 0.84, 0.90],
  sunColor: [1.0, 0.95, 0.81],
});

// Planar é o custo: resolução do alvo + frequência máxima do passe.
// `updateHz` é o gate vigente (por TEMPO, ver stepReflectionTimeGate):
// o runtime chama update() dentro de cada substep fixo de 1/60, então
// paridade por frame (updateEvery, legado p/ chamadores sem dt)
// renderizava várias vezes por frame exibido (lane 5 r8: ~7,3x/frame
// no headless, 2x no PC a 30 FPS). `off` = só céu analítico.
// Layer de exclusao do passe planar (lane 5 r10 item 2, rodada 10):
// objeto marcado SO nesta layer (layers.set(2)) some do reflexo e
// continua na vista principal se a camera principal habilitar a
// layer 2 (camera.layers.enable(2)) — a camera virtual do reflexo
// fica so na layer 0. Props/NPC/trafego/balizadores sao detalhe que
// a textura distorcida nao resolve; cidade/ceu/nuvens seguem.
export const REFLECTION_EXCLUDED_LAYER = 2;

export const REFLECTION_QUALITY = Object.freeze({
  off:    Object.freeze({ planar: false, resolution: 0,    updateEvery: 0, updateHz: 0 }),
  low:    Object.freeze({ planar: true,  resolution: 256,  updateEvery: 3, updateHz: 10 }),
  // medium 384 (rodada 10, A/B mesma sessao vs 512: diff medio
  // 0,06-0,09/255, <0,25% pixels acima de 8; fill do passe -44%).
  medium: Object.freeze({ planar: true,  resolution: 384,  updateEvery: 2, updateHz: 15 }),
  high:   Object.freeze({ planar: true,  resolution: 1024, updateEvery: 1, updateHz: 30 }),
});

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(finite);
const normalize = (v) => {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : null;
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function validateWaterReflection(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return { ok: false, errors: ['documento ausente'] };
  if (doc.schema !== WATER_REFLECTION_SCHEMA) errors.push(`schema esperado ${WATER_REFLECTION_SCHEMA}`);
  if (typeof doc.approved !== 'boolean') errors.push('approved deve ser boolean');
  if (!finite(doc.f0) || doc.f0 < 0 || doc.f0 > 0.2) errors.push('f0 deve ser 0..0,2');
  if (!finite(doc.strength) || doc.strength <= 0 || doc.strength > 1) errors.push('strength deve ser (0,1]');
  if (!finite(doc.distortion) || doc.distortion < 0 || doc.distortion > 0.25) errors.push('distortion deve ser 0..0,25');
  if (!finite(doc.roughness) || doc.roughness <= 0 || doc.roughness > 1) errors.push('roughness deve ser (0,1]');
  if (!finite(doc.fadeStartM) || !finite(doc.fadeEndM)
      || doc.fadeStartM < 0 || doc.fadeEndM <= doc.fadeStartM) {
    errors.push('fade exige 0 <= fadeStartM < fadeEndM');
  }
  for (const key of ['skyZenith', 'skyHorizon', 'sunColor']) {
    if (!isVec3(doc[key]) || doc[key].some((c) => c < 0 || c > 1)) {
      errors.push(`${key} deve ser [r,g,b] em 0..1`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function qualityPreset(quality = 'medium') {
  return REFLECTION_QUALITY[quality] ?? null;
}

// Fresnel de Schlick: de cima quase nada reflete (vê o fundo), no
// rasante vira espelho. cosTheta = N·V.
export function fresnelSchlick(cosTheta, f0 = CANDIDATE_WATER_REFLECTION.f0) {
  if (!finite(cosTheta) || !finite(f0)) return 0;
  const c = clamp01(cosTheta);
  return clamp01(f0 + (1 - f0) * Math.pow(1 - c, 5));
}

// Céu analítico na direção refletida: horizonte claro -> zênite, com
// halo do sol. É o fallback quando não há textura planar (off, longe,
// fora do frustum espelhado) e o fundo que o planar modula.
export function skyReflectionColor(reflectDir, {
  sunDirection = [0.35, 0.84, 0.42], sunElevationDeg = 57,
  config = CANDIDATE_WATER_REFLECTION,
} = {}) {
  if (!isVec3(reflectDir) || !validateWaterReflection(config).ok) return [0, 0, 0];
  const r = normalize(reflectDir);
  const sun = isVec3(sunDirection) ? normalize(sunDirection) : null;
  if (!r) return [0, 0, 0];
  const t = smooth(Math.max(r[1], 0) / 0.65); // 0 no horizonte, 1 no zênite
  const daylight = smooth((sunElevationDeg + 4) / 34); // noite apaga
  const halo = sun ? Math.pow(Math.max(dot(r, sun), 0), 24) * 0.55 : 0;
  return [0, 1, 2].map((i) => clamp01(
    (config.skyHorizon[i] + (config.skyZenith[i] - config.skyHorizon[i]) * t
      + config.sunColor[i] * halo) * (0.12 + 0.88 * daylight),
  ));
}

// Glitter do sol: GGX simplificado sobre o half-vector. Rugosidade
// maior espalha e enfraquece o caminho de luz na baía.
export function sunGlitter({ normal, viewDir, sunDirection = [0.35, 0.84, 0.42],
  roughness = CANDIDATE_WATER_REFLECTION.roughness } = {}) {
  if (![normal, viewDir, sunDirection].every(isVec3) || !finite(roughness) || roughness <= 0) return 0;
  const n = normalize(normal); const v = normalize(viewDir); const l = normalize(sunDirection);
  if (!n || !v || !l) return 0;
  const h = normalize([v[0] + l[0], v[1] + l[1], v[2] + l[2]]);
  if (!h) return 0;
  const ndh = Math.max(dot(n, h), 0);
  const a2 = roughness * roughness;
  const denom = ndh * ndh * (a2 - 1) + 1;
  const d = a2 / (Math.PI * denom * denom);
  return clamp01(d * Math.max(dot(n, l), 0) * 0.25);
}

// Pesos finais p/ CPU/smoke e p/ os uniforms do shader.
// planarWeight = quanto da textura espelhada entra; skyWeight = resto
// do reflexo analítico. Submerso não reflete a superfície por cima.
export function reflectionWeights({
  normal = [0, 1, 0], viewDir = [0, 1, 0], distanceM = 0,
  sunElevationDeg = 57, underwaterBlend = 0,
  quality = 'medium', config = CANDIDATE_WATER_REFLECTION,
} = {}) {
  const zero = { fresnel: 0, planarWeight: 0, skyWeight: 0, distortion: 0 };
  const preset = qualityPreset(quality);
  if (!preset || !validateWaterReflection(config).ok) return zero;
  if (!isVec3(normal) || !isVec3(viewDir)) return zero;
  const n = normalize(normal); const v = normalize(viewDir);
  if (!n || !v) return zero;
  const view = 1 - clamp01(underwaterBlend);
  if (view <= 0) return zero;
  const fresnel = fresnelSchlick(dot(n, v), config.f0);
  const daylight = 0.15 + 0.85 * smooth((sunElevationDeg + 4) / 34);
  const distFade = finite(distanceM)
    ? 1 - smooth((distanceM - config.fadeStartM) / (config.fadeEndM - config.fadeStartM))
    : 0;
  const planarWeight = preset.planar
    ? clamp01(fresnel * config.strength * distFade * view * daylight) : 0;
  return {
    fresnel,
    planarWeight,
    skyWeight: clamp01(fresnel * view * daylight - planarWeight),
    distortion: preset.planar ? config.distortion * (0.4 + 0.6 * distFade) : 0,
  };
}

// UV projetiva distorcida pela normal da onda (espelho do GLSL).
// Fora de 0..1 = fora do frustum espelhado: quem chama usa o céu.
export function distortReflectionUv(uv, normalXZ = [0, 0], distortion = 0) {
  if (!Array.isArray(uv) || uv.length !== 2 || !uv.every(finite)) return null;
  const [nx, nz] = Array.isArray(normalXZ) ? normalXZ : [0, 0];
  const d = finite(distortion) ? distortion : 0;
  const out = [uv[0] + (finite(nx) ? nx : 0) * d, uv[1] + (finite(nz) ? nz : 0) * d];
  return out[0] >= 0 && out[0] <= 1 && out[1] >= 0 && out[1] <= 1 ? out : null;
}

// Quanto o reflexo planar importa conforme o ângulo da câmera.
// viewCos = |forward.y|: 0 = olhando na horizontal (3ª/1ª pessoa,
// rasante, Fresnel alto, espelho importa), 1 = olhando reto para
// baixo (top-down, o padrão do jogo). De cima o Fresnel do shader é
// ~0,025 e o reflexo entra com fresnel*0,80 ~= 2% da cor — o passe
// planar, que re-renderiza a cena inteira e dobra os draw calls
// (medido lane 5 r4: 589 calls com water=1, teto 600), compra ~2%
// de cor. Fator 1 até 0,60, fade suave até 0 em 0,80; sem dado
// (null) = 1, comportamento anterior. O fade na força evita pop ao
// alternar de modo com a tecla C.
export const REFLECTION_VIEW_FADE = Object.freeze({ full: 0.60, off: 0.80 });
export function reflectionViewFactor(viewCos) {
  if (!finite(viewCos)) return 1;
  const c = clamp01(Math.abs(viewCos));
  const { full, off } = REFLECTION_VIEW_FADE;
  if (c <= full) return 1;
  if (c >= off) return 0;
  return 1 - smooth((c - full) / (off - full));
}

// Re-renderizar a cena espelhada neste frame? Custo controlado por
// qualidade; câmera no nível/abaixo da água não tem reflexo planar;
// câmera olhando reto para baixo (top-down) também não — ver
// reflectionViewFactor.
export function shouldRenderReflection({
  frame = 0, quality = 'medium', cameraY = null, waterLevel = 0.35,
  underwaterBlend = 0, viewCos = null,
} = {}) {
  const preset = qualityPreset(quality);
  if (!preset?.planar) return false;
  if (!finite(frame) || frame < 0) return false;
  if (clamp01(underwaterBlend) > 0.02) return false;
  if (finite(cameraY) && finite(waterLevel) && cameraY <= waterLevel + 0.05) return false;
  if (reflectionViewFactor(viewCos) <= 0) return false;
  return Math.floor(frame) % preset.updateEvery === 0;
}

// Gate do passe planar por tempo acumulado (patch lane 5 r10).
// Quem chama avança o acumulador com o dt de cada substep; `due`
// sai no máximo 1x por intervalo, independente de quantos substeps
// couberam no frame exibido — a frequência real vira updateHz, não
// updateHz x substeps/frame. Acumulador inicial = intervalo força o
// 1º render; dt gigante (aba voltando) rende 1 due só, sem rajada
// (resto é módulo do intervalo). dt inválido não rende nem zera.
export function stepReflectionTimeGate(accS, dtS, quality = 'medium') {
  // quality pode ser nome do preset ou {planar,updateHz} (gate
  // adaptativo da rodada 11 troca o Hz sem trocar o preset).
  const preset = quality && typeof quality === 'object' ? quality : qualityPreset(quality);
  if (!preset?.planar || !(preset.updateHz > 0)) {
    return { accS: 0, due: false, intervalS: Infinity };
  }
  const intervalS = 1 / preset.updateHz;
  const acc = finite(accS) && accS >= 0 ? accS : intervalS;
  if (!finite(dtS) || dtS < 0) return { accS: acc, due: false, intervalS };
  const total = acc + dtS;
  if (total + 1e-9 >= intervalS) {
    // Resto sem o modulo cru: total a um epsilon abaixo do intervalo
    // (4 substeps de 1/60 vs 1/15) daria resto ~intervalo e um due
    // duplicado na chamada seguinte.
    let rest = total - intervalS;
    if (rest >= intervalS) rest %= intervalS;
    if (rest < 0 || rest > intervalS - 1e-9) rest = 0;
    return { accS: rest, due: true, intervalS };
  }
  return { accS: total, due: false, intervalS };
}

// Amostra analítica completa (sem textura): cor refletida do céu+sol
// já pesada pelo Fresnel. O planar, quando existe, substitui a parte
// skyWeight*... no shader; aqui é a referência testável do fallback.
export function sampleAnalyticReflection({
  normal = [0, 1, 0], viewDir = [0, 1, 0],
  sunDirection = [0.35, 0.84, 0.42], sunElevationDeg = 57,
  underwaterBlend = 0, quality = 'medium',
  config = CANDIDATE_WATER_REFLECTION,
} = {}) {
  if (!isVec3(normal) || !isVec3(viewDir)) return [0, 0, 0];
  const n = normalize(normal); const v = normalize(viewDir);
  if (!n || !v) return [0, 0, 0];
  const d = dot(n, v);
  const reflectDir = [2 * d * n[0] - v[0], 2 * d * n[1] - v[1], 2 * d * n[2] - v[2]];
  const weights = reflectionWeights({
    normal: n, viewDir: v, sunElevationDeg, underwaterBlend, quality, config,
  });
  const sky = skyReflectionColor(reflectDir, { sunDirection, sunElevationDeg, config });
  const glitter = sunGlitter({ normal: n, viewDir: v, sunDirection, roughness: config.roughness });
  const w = weights.planarWeight + weights.skyWeight;
  return [0, 1, 2].map((i) => clamp01(sky[i] * w + config.sunColor[i] * glitter * w));
}

// Qualidade adaptativa do passe (rodada 11): degraus em volta do
// preset medium (384/15 Hz). O teto de FPS do jogo no PC do dono e
// 30, entao "sobra" = encostar no teto (>=29), nao 60. Desce rapido
// (2 avaliacoes <24 FPS), sobe devagar (3 avaliacoes >=29), com
// cooldown entre trocas p/ nao oscilar; degrau alto sobe so a
// resolucao (512, mesmo gate 15 Hz — A/B da r10 mostrou 384~512 no
// spawn; orla decide no playtest), degrau baixo corta resolucao E
// gate (256/10 Hz = preset low). Nucleo puro: quem chama alimenta
// FPS medio da janela; amostra invalida nao move nada.
export const REFLECTION_ADAPTIVE_LEVELS = Object.freeze([
  Object.freeze({ nome: 'baixo', resolution: 256, updateHz: 10 }),
  Object.freeze({ nome: 'base', resolution: 384, updateHz: 15 }),
  Object.freeze({ nome: 'alto', resolution: 512, updateHz: 15 }),
]);
export const REFLECTION_ADAPTIVE = Object.freeze({
  desceAbaixoFps: 24, sobeAcimaFps: 29,
  avaliacoesPDescer: 2, avaliacoesPSubir: 3, cooldownAvaliacoes: 3,
});
export function createAdaptiveReflectionState(nivel = 1) {
  const n = Number.isInteger(nivel)
    ? Math.min(REFLECTION_ADAPTIVE_LEVELS.length - 1, Math.max(0, nivel)) : 1;
  return { nivel: n, streakBaixo: 0, streakAlto: 0, cooldown: 0, trocas: 0 };
}
export function stepAdaptiveReflection(state, fps, cfg = REFLECTION_ADAPTIVE) {
  const s = state && Number.isInteger(state.nivel)
    ? { ...createAdaptiveReflectionState(state.nivel), ...state }
    : createAdaptiveReflectionState();
  const nivelAtual = REFLECTION_ADAPTIVE_LEVELS[s.nivel];
  if (!finite(fps) || fps <= 0) return { state: s, mudou: false, nivel: nivelAtual };
  // Durante o cooldown a janela e ignorada (streak nao acumula):
  // senao streak+cooldown expirando juntos sobem na 3a janela.
  if (s.cooldown > 0) { s.cooldown -= 1; return { state: s, mudou: false, nivel: nivelAtual }; }
  if (fps < cfg.desceAbaixoFps) { s.streakBaixo += 1; s.streakAlto = 0; }
  else if (fps >= cfg.sobeAcimaFps) { s.streakAlto += 1; s.streakBaixo = 0; }
  else { s.streakBaixo = 0; s.streakAlto = 0; }
  let mudou = false;
  if (s.cooldown === 0 && s.streakBaixo >= cfg.avaliacoesPDescer && s.nivel > 0) {
    s.nivel -= 1; mudou = true;
  } else if (s.cooldown === 0 && s.streakAlto >= cfg.avaliacoesPSubir
      && s.nivel < REFLECTION_ADAPTIVE_LEVELS.length - 1) {
    s.nivel += 1; mudou = true;
  }
  if (mudou) {
    s.trocas += 1; s.streakBaixo = 0; s.streakAlto = 0;
    s.cooldown = cfg.cooldownAvaliacoes;
  }
  return { state: s, mudou, nivel: REFLECTION_ADAPTIVE_LEVELS[s.nivel] };
}
