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
  // Freeze fundo: arrays aninhados mutáveis invalidavam/mudavam a
  // candidata p/ todo consumidor (mesma régua das correntes).
  skyZenith: Object.freeze([0.30, 0.52, 0.78]),
  skyHorizon: Object.freeze([0.74, 0.84, 0.90]),
  sunColor: Object.freeze([1.0, 0.95, 0.81]),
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

// Número não-NaN satura na curva (mesma régua do submerso):
// Infinity é o limite, não ausência — blend submerso infinito
// valia superfície e ligava o passe planar caro debaixo d'água,
// viewCos infinito valia sem dado (fator 1) e f0/cos infinitos
// zeravam o Fresnel, enquanto 1e308 já saturava nos três.
const clamp01 = (v) => (typeof v === 'number' && !Number.isNaN(v)
  ? Math.min(1, Math.max(0, v)) : 0);
const numero = (v) => typeof v === 'number' && !Number.isNaN(v);
const smooth = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
// Por índice: every() pula buraco de array esparso e cor/direção
// [, ,] aprovava no gate, zerando canal do céu em silêncio.
const isVec3 = (v) => Array.isArray(v) && v.length === 3
  && finite(v[0]) && finite(v[1]) && finite(v[2]);
const normalize = (v) => {
  // Escala pelo maior componente antes do hypot: direção diagonal
  // finita extrema ([1.5e308,1.5e308,0]) transbordava a magnitude
  // p/ Infinity e colapsava p/ [0,0,0] — Fresnel 1/planar no teto
  // e céu de horizonte p/ uma normal a 45°. Só a direção importa.
  const maior = Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]));
  if (!(maior > 0)) return null;
  const s = [v[0] / maior, v[1] / maior, v[2] / maior];
  const len = Math.hypot(s[0], s[1], s[2]);
  return [s[0] / len, s[1] / len, s[2] / len];
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// Leitura protegida campo a campo, uma única vez: getter hostil na
// entrada/opções/config derrubava o núcleo na desestruturação crua
// (mipBias/glitter/shouldRender lançavam), apagando os campos sãos
// ao lado. Ilegível vale o padrão declarado do campo.
const campo = (obj, nome, padrao) => {
  try {
    const v = obj?.[nome];
    return v === undefined ? padrao : v;
  } catch { return padrao; }
};
// Fotografia do vec3: índice hostil/mutante não lança nem troca a
// direção entre validar e normalizar.
const vec3Foto = (v) => {
  try {
    if (!Array.isArray(v) || v.length !== 3) return null;
    const foto = [v[0], v[1], v[2]];
    return foto.every(finite) ? foto : null;
  } catch { return null; }
};
const smoothstep = (borda0, borda1, x) => smooth((x - borda0) / (borda1 - borda0));

// Filtragem do planar (água item 5 ⭐, §2.7): constantes únicas do
// núcleo e do GLSL gerado em reflexo-three.mjs — distorção por slope
// que acalma com a distância e bias de mip por distância/rugosidade
// (reflexo "molhado" em rasante, não espelho serrilhado cintilante).
export const REFLEXO_FILTRO = Object.freeze({
  alcanceCalmaM: 80,     // distorção /= 1 + dist/80 (perto quebra, longe acalma)
  alcanceMipM: 25,       // bias += log2(1 + dist/25)
  biasPorRugosidade: 4,  // variância aposentada (item 2) borra o planar
  biasMax: 5,
});

// Bias de mip da amostra planar (espelho do GLSL). Sem distância
// válida = 0 (amostra nítida, comportamento anterior).
export function reflectionMipBias(entrada) {
  const distanciaM = campo(entrada, 'distanciaM', 0);
  const rugosidade = campo(entrada, 'rugosidade', 0);
  if (!finite(distanciaM) || distanciaM < 0) return 0;
  const rug = finite(rugosidade) ? Math.max(rugosidade, 0) : 0;
  const bias = Math.log2(1 + distanciaM / REFLEXO_FILTRO.alcanceMipM)
    + rug * REFLEXO_FILTRO.biasPorRugosidade;
  return Math.min(Math.max(bias, 0), REFLEXO_FILTRO.biasMax);
}

// Fotografia única da config: validar e usar leem o mesmo fato.
// Exportada p/ o adaptador (reflexo-three) usar a foto validada nos
// uniformes/força, sem reler a config crua após validar (mutante
// validava strength 0,85 e publicava 1e308 no uniforme).
export function fotografarConfigReflexo(doc) {
  if (!doc || typeof doc !== 'object') return null;
  return {
    schema: campo(doc, 'schema'),
    approved: campo(doc, 'approved'),
    f0: campo(doc, 'f0'),
    strength: campo(doc, 'strength'),
    distortion: campo(doc, 'distortion'),
    roughness: campo(doc, 'roughness'),
    fadeStartM: campo(doc, 'fadeStartM'),
    fadeEndM: campo(doc, 'fadeEndM'),
    skyZenith: vec3Foto(campo(doc, 'skyZenith')),
    skyHorizon: vec3Foto(campo(doc, 'skyHorizon')),
    sunColor: vec3Foto(campo(doc, 'sunColor')),
  };
}

// Fotografia validada p/ os consumidores do núcleo: validar e
// usar leem o MESMO fato. Reler a config crua após o gate deixava
// getter mutante trocar distortion/strength/cores entre validar
// e usar (distortion 1e308 publicado nos pesos, fora do domínio
// (0,0.25] que o gate acabou de aprovar).
const configFotoValida = (config) => {
  const foto = fotografarConfigReflexo(config);
  return foto && validateWaterReflection(foto).ok ? foto : null;
};

export function validateWaterReflection(doc) {
  const errors = [];
  const foto = fotografarConfigReflexo(doc);
  if (!foto) return { ok: false, errors: ['documento ausente'] };
  const { schema, approved, f0, strength, distortion, roughness,
    fadeStartM, fadeEndM } = foto;
  if (schema !== WATER_REFLECTION_SCHEMA) errors.push(`schema esperado ${WATER_REFLECTION_SCHEMA}`);
  if (typeof approved !== 'boolean') errors.push('approved deve ser boolean');
  if (!finite(f0) || f0 < 0 || f0 > 0.2) errors.push('f0 deve ser 0..0,2');
  if (!finite(strength) || strength <= 0 || strength > 1) errors.push('strength deve ser (0,1]');
  if (!finite(distortion) || distortion < 0 || distortion > 0.25) errors.push('distortion deve ser 0..0,25');
  if (!finite(roughness) || roughness <= 0 || roughness > 1) errors.push('roughness deve ser (0,1]');
  // Teto de sanidade (mesma régua dos demais gates da água): sem
  // ele, fadeEndM absurdo do dado (world.water_reflection) passava
  // e o planar nunca perdia p/ o céu — peso cheio a quilômetros,
  // justamente o que o fade existe p/ cortar (resolução da textura).
  // Candidato 260/950 m; teto generoso, não ajuste fino.
  if (!finite(fadeStartM) || !finite(fadeEndM)
      || fadeStartM < 0 || fadeEndM <= fadeStartM
      || fadeEndM > 5000) {
    errors.push('fade exige 0 <= fadeStartM < fadeEndM <= 5000');
  }
  for (const key of ['skyZenith', 'skyHorizon', 'sunColor']) {
    const cor = foto[key];
    if (!cor || cor.some((c) => c < 0 || c > 1)) {
      errors.push(`${key} deve ser [r,g,b] em 0..1`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function qualityPreset(quality = 'medium') {
  // Só texto do vocabulário, mesma régua da espuma/cáusticas:
  // objeto com toString hostil lançava na conversão p/ chave e
  // objeto coagido ({toString:()=>'high'}) escolhia o preset mais
  // caro (1024px/30 Hz) sem qualidade declarada — justamente no
  // PC fraco que o tier existe p/ proteger (GTX 750 é piso, não
  // teto: high só p/ quem declarou high). Só chave própria:
  // 'constructor'/'__proto__' herdados do Object viravam preset
  // fantasma (truthy sem planar/resolution).
  return typeof quality === 'string'
    && Object.hasOwn(REFLECTION_QUALITY, quality)
    ? REFLECTION_QUALITY[quality] : null;
}

// Fresnel de Schlick: de cima quase nada reflete (vê o fundo), no
// rasante vira espelho. cosTheta = N·V.
export function fresnelSchlick(cosTheta, f0 = CANDIDATE_WATER_REFLECTION.f0) {
  if (!numero(cosTheta) || !numero(f0)) return 0;
  const c = clamp01(cosTheta);
  // f0 satura no domínio físico [0,1] antes da fórmula: sem isso,
  // f0 gigante invertia a curva (rasante 0, de cima 1) em vez de
  // saturar como espelho; f0 negativo idem ao contrário. O gate da
  // config já limita 0..0,2 — isto protege o chamador direto.
  const f = clamp01(f0);
  return clamp01(f + (1 - f) * Math.pow(1 - c, 5));
}

// Céu analítico na direção refletida: horizonte claro -> zênite, com
// halo do sol. É o fallback quando não há textura planar (off, longe,
// fora do frustum espelhado) e o fundo que o planar modula.
export function skyReflectionColor(reflectDir, opcoes) {
  const sunDirection = campo(opcoes, 'sunDirection', [0.35, 0.84, 0.42]);
  const sunElevationDeg = campo(opcoes, 'sunElevationDeg', 57);
  const config = configFotoValida(
    campo(opcoes, 'config', CANDIDATE_WATER_REFLECTION));
  const cores = campo(opcoes, 'cores', null);
  const dirFoto = vec3Foto(reflectDir);
  if (!dirFoto || !config) return [0, 0, 0];
  const r = normalize(dirFoto);
  const sunFoto = vec3Foto(sunDirection);
  const sun = sunFoto ? normalize(sunFoto) : null;
  if (!r) return [0, 0, 0];
  // Gradiente compartilhado com o domo (visualLife/ceu-core): MESMA
  // fórmula do fragmento do céu e do shader da água — horizonte ->
  // zênite por smoothstep(0,02;0,55;h), faixa quente abaixo de
  // smoothstep(-0,08;0,16;h). `cores` = {zenite,horizonte,quente}
  // em [r,g,b] 0..1 (quem chama converte do estadoCeu); sem cores,
  // o par do config com quente = horizonte (gradiente de 2 cores).
  const corOk = (v, padrao) => { const f = vec3Foto(v); return f ? f.map(clamp01) : padrao; };
  const zenite = corOk(campo(cores, 'zenite'), config.skyZenith);
  const horizonte = corOk(campo(cores, 'horizonte'), config.skyHorizon);
  const quente = corOk(campo(cores, 'quente'), horizonte);
  const sunColor = config.sunColor;
  if (!zenite || !horizonte || !sunColor) return [0, 0, 0];
  const h = r[1];
  const tTopo = smoothstep(0.02, 0.55, h);
  const tQuente = smoothstep(-0.08, 0.16, h);
  const daylight = smooth(((numero(sunElevationDeg) ? sunElevationDeg : 57) + 4) / 34); // noite apaga
  const halo = sun ? Math.pow(Math.max(dot(r, sun), 0), 24) * 0.55 : 0;
  return [0, 1, 2].map((i) => clamp01(
    ((quente[i] + ((horizonte[i] + (zenite[i] - horizonte[i]) * tTopo) - quente[i]) * tQuente)
      + sunColor[i] * halo) * (0.12 + 0.88 * daylight),
  ));
}

// Glitter do sol: GGX simplificado sobre o half-vector. Rugosidade
// maior espalha e enfraquece o caminho de luz na baía.
export function sunGlitter(entrada) {
  const roughness = campo(entrada, 'roughness', CANDIDATE_WATER_REFLECTION.roughness);
  const nFoto = vec3Foto(campo(entrada, 'normal'));
  const vFoto = vec3Foto(campo(entrada, 'viewDir'));
  const lFoto = vec3Foto(campo(entrada, 'sunDirection', [0.35, 0.84, 0.42]));
  if (!nFoto || !vFoto || !lFoto || !finite(roughness) || roughness <= 0) return 0;
  const n = normalize(nFoto); const v = normalize(vFoto); const l = normalize(lFoto);
  if (!n || !v || !l) return 0;
  const h = normalize([v[0] + l[0], v[1] + l[1], v[2] + l[2]]);
  if (!h) return 0;
  const ndh = Math.max(dot(n, h), 0);
  const a2 = roughness * roughness;
  // Mesma régua do lobeGGX (slope-map): denominador sem
  // cancelamento — ndh²(a2−1)+1 arredondava p/ 0 no pico com
  // rugosidade minúscula válida no gate (0,1] e o glitter sumia
  // (Infinity/NaN clampado p/ 0) em vez de saturar no pico.
  const denom = (1 - ndh * ndh) + ndh * ndh * a2;
  const ndl = Math.max(dot(n, l), 0);
  // a2 subfluído no pico: limite espelho, D→∞ e o clamp satura.
  if (denom === 0) return ndl > 0 ? 1 : 0;
  const d = a2 / (Math.PI * denom * denom);
  const valor = d * ndl * 0.25;
  return valor >= 1 ? 1 : clamp01(valor);
}

// Pesos finais p/ CPU/smoke e p/ os uniforms do shader.
// planarWeight = quanto da textura espelhada entra; skyWeight = resto
// do reflexo analítico. Submerso não reflete a superfície por cima.
export function reflectionWeights(entrada) {
  const distanceM = campo(entrada, 'distanceM', 0);
  const sunElevationDeg = campo(entrada, 'sunElevationDeg', 57);
  const underwaterBlend = campo(entrada, 'underwaterBlend', 0);
  const quality = campo(entrada, 'quality', 'medium');
  const config = configFotoValida(
    campo(entrada, 'config', CANDIDATE_WATER_REFLECTION));
  const zero = { fresnel: 0, planarWeight: 0, skyWeight: 0, distortion: 0 };
  const preset = qualityPreset(quality);
  if (!preset || !config) return zero;
  const nFoto = vec3Foto(campo(entrada, 'normal', [0, 1, 0]));
  const vFoto = vec3Foto(campo(entrada, 'viewDir', [0, 1, 0]));
  if (!nFoto || !vFoto) return zero;
  const n = normalize(nFoto); const v = normalize(vFoto);
  if (!n || !v) return zero;
  if (!numero(underwaterBlend) || !numero(sunElevationDeg)) return zero;
  const view = 1 - clamp01(underwaterBlend);
  if (view <= 0) return zero;
  const cfgF0 = config.f0; const cfgStrength = config.strength;
  const cfgDistortion = config.distortion;
  const cfgFadeStart = config.fadeStartM; const cfgFadeEnd = config.fadeEndM;
  const fresnel = fresnelSchlick(dot(n, v), cfgF0);
  const daylight = 0.15 + 0.85 * smooth((sunElevationDeg + 4) / 34);
  const distFade = finite(distanceM)
    ? 1 - smooth((distanceM - cfgFadeStart) / (cfgFadeEnd - cfgFadeStart))
    : 0;
  const planarWeight = preset.planar
    ? clamp01(fresnel * cfgStrength * distFade * view * daylight) : 0;
  return {
    fresnel,
    planarWeight,
    skyWeight: clamp01(fresnel * view * daylight - planarWeight),
    distortion: preset.planar ? cfgDistortion * (0.4 + 0.6 * distFade) : 0,
  };
}

// UV projetiva distorcida pelo SLOPE de detalhe (item 5: antes era
// N.xz, que mistura a normal geométrica da onda longa; o slope do
// fragmento — ondas curtas + slope map — é o que quebra o reflexo).
// Sinal: N.xz ≈ -slope, logo uv -= slope·d reproduz o sentido antigo.
// A distorção acalma com a distância (1/(1+dist/80)): perto quebra,
// longe o planar estabiliza em vez de ferver. Fora de 0..1 = fora do
// frustum espelhado: quem chama usa o céu gradiente.
export function distortReflectionUv(uv, slopeXZ = [0, 0], distortion = 0, distanciaM = 0) {
  let uvFoto; let sx; let sz;
  try {
    if (!Array.isArray(uv) || uv.length !== 2) return null;
    uvFoto = [uv[0], uv[1]];
    [sx, sz] = Array.isArray(slopeXZ) ? [slopeXZ[0], slopeXZ[1]] : [0, 0];
  } catch { return null; }
  if (!uvFoto.every(finite)) return null;
  const d = finite(distortion) ? distortion : 0;
  const dist = finite(distanciaM) && distanciaM > 0 ? distanciaM : 0;
  const calma = 1 / (1 + dist / REFLEXO_FILTRO.alcanceCalmaM);
  const out = [uvFoto[0] - (finite(sx) ? sx : 0) * d * calma,
    uvFoto[1] - (finite(sz) ? sz : 0) * d * calma];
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
  if (!numero(viewCos)) return 1;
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
export function shouldRenderReflection(entrada) {
  const frame = campo(entrada, 'frame', 0);
  const quality = campo(entrada, 'quality', 'medium');
  const cameraY = campo(entrada, 'cameraY', null);
  const waterLevel = campo(entrada, 'waterLevel', 0.35);
  const underwaterBlend = campo(entrada, 'underwaterBlend', 0);
  const viewCos = campo(entrada, 'viewCos', null);
  const preset = qualityPreset(quality);
  if (!preset?.planar) return false;
  if (!finite(frame) || frame < 0) return false;
  if (clamp01(underwaterBlend) > 0.02) return false;
  if (finite(cameraY) && finite(waterLevel) && cameraY <= waterLevel + 0.05) return false;
  if (reflectionViewFactor(viewCos) <= 0) return false;
  return Math.floor(frame) % campo(preset, 'updateEvery') === 0;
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
  const presetBruto = quality && typeof quality === 'object' ? quality : qualityPreset(quality);
  const preset = presetBruto
    ? { planar: campo(presetBruto, 'planar'), updateHz: campo(presetBruto, 'updateHz') }
    : null;
  // Hz fora da faixa que o adaptador aceita (1..60, setUpdateHz) é
  // sem gate provado: Infinity/'15'/1e308 davam intervalo 0 e due a
  // cada substep (passe planar sem teto, o custo que o gate existe
  // p/ cortar) com acumulador NaN. Fail-closed = não renderiza.
  // planar só boolean true: 'false'/1 coagidos truthy ligavam o
  // passe mais caro sem preset declarado (preset real é boolean).
  if (preset?.planar !== true || !finite(preset.updateHz)
      || preset.updateHz < 1 || preset.updateHz > 60) {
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
    // acc+dt gigantes (1e308+1e308) estouram p/ Infinity e o módulo
    // virava NaN: acumulador NaN caía no fallback de intervalo cheio
    // e rendia due duplicado na chamada seguinte. Overflow = resto 0.
    if (!finite(rest) || rest < 0 || rest > intervalS - 1e-9) rest = 0;
    return { accS: rest, due: true, intervalS };
  }
  return { accS: total, due: false, intervalS };
}

// Amostra analítica completa (sem textura): cor refletida do céu+sol
// já pesada pelo Fresnel. O planar, quando existe, substitui a parte
// skyWeight*... no shader; aqui é a referência testável do fallback.
export function sampleAnalyticReflection(entrada) {
  const sunDirection = campo(entrada, 'sunDirection', [0.35, 0.84, 0.42]);
  const sunElevationDeg = campo(entrada, 'sunElevationDeg', 57);
  const underwaterBlend = campo(entrada, 'underwaterBlend', 0);
  const quality = campo(entrada, 'quality', 'medium');
  const config = configFotoValida(
    campo(entrada, 'config', CANDIDATE_WATER_REFLECTION));
  const nFoto = vec3Foto(campo(entrada, 'normal', [0, 1, 0]));
  const vFoto = vec3Foto(campo(entrada, 'viewDir', [0, 1, 0]));
  if (!nFoto || !vFoto || !config) return [0, 0, 0];
  const n = normalize(nFoto); const v = normalize(vFoto);
  if (!n || !v) return [0, 0, 0];
  const d = dot(n, v);
  const reflectDir = [2 * d * n[0] - v[0], 2 * d * n[1] - v[1], 2 * d * n[2] - v[2]];
  const weights = reflectionWeights({
    normal: n, viewDir: v, sunElevationDeg, underwaterBlend, quality, config,
  });
  const sky = skyReflectionColor(reflectDir, { sunDirection, sunElevationDeg, config });
  const glitter = sunGlitter({ normal: n, viewDir: v, sunDirection, roughness: config.roughness });
  const sunColor = config.sunColor;
  if (!sunColor) return [0, 0, 0];
  const w = weights.planarWeight + weights.skyWeight;
  return [0, 1, 2].map((i) => clamp01(sky[i] * w + sunColor[i] * glitter * w));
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
// Tetos de sanidade do adaptativo (mesma régua do ALVO_FPS_MAX da
// qualidade adaptativa): sem eles, cooldown 1e308 nunca expira
// (1e308-1 === 1e308 em float) e a adaptação trava p/ sempre,
// cfg com avaliações/limiar absurdos nunca desce/sobe, e FPS
// 1e308 subia o degrau sem FPS medido nenhum. Tetos generosos:
// avaliação é janela de ~2 s, 100 avaliações/cooldown já são
// minutos de confirmação; contagem de estado idem.
export const REFLECTION_ADAPTIVE_FPS_MAX = 1000;
const ADAPTIVE_CONTAGEM_MAX = 10000;
const ADAPTIVE_AVALIACOES_MAX = 100;

export function stepAdaptiveReflection(state, fps, cfg = REFLECTION_ADAPTIVE) {
  // Estado/cfg corrompidos não envenenam nem travam: nivel fora da
  // tabela devolvia nivel undefined (runtime quebrava no snapshot),
  // streak/cooldown NaN congelavam a adaptação p/ sempre e cfg
  // null lançava. Saneia campo a campo sobre os padrões SSOT.
  const contagem = (v) => (Number.isFinite(v) && v > 0
    ? Math.min(Math.floor(v), ADAPTIVE_CONTAGEM_MAX) : 0);
  const base = createAdaptiveReflectionState(campo(state, 'nivel'));
  const s = {
    nivel: base.nivel,
    streakBaixo: contagem(campo(state, 'streakBaixo')),
    streakAlto: contagem(campo(state, 'streakAlto')),
    cooldown: contagem(campo(state, 'cooldown')),
    trocas: contagem(campo(state, 'trocas')),
  };
  const limiar = (v, padrao) => (finite(v) && v > 0
    && v <= REFLECTION_ADAPTIVE_FPS_MAX ? v : padrao);
  const avaliacoes = (v, padrao) => (Number.isInteger(v) && v > 0
    && v <= ADAPTIVE_AVALIACOES_MAX ? v : padrao);
  const cooldownCfg = campo(cfg, 'cooldownAvaliacoes',
    REFLECTION_ADAPTIVE.cooldownAvaliacoes);
  cfg = {
    desceAbaixoFps: limiar(campo(cfg, 'desceAbaixoFps'), REFLECTION_ADAPTIVE.desceAbaixoFps),
    sobeAcimaFps: limiar(campo(cfg, 'sobeAcimaFps'), REFLECTION_ADAPTIVE.sobeAcimaFps),
    avaliacoesPDescer: avaliacoes(campo(cfg, 'avaliacoesPDescer'), REFLECTION_ADAPTIVE.avaliacoesPDescer),
    avaliacoesPSubir: avaliacoes(campo(cfg, 'avaliacoesPSubir'), REFLECTION_ADAPTIVE.avaliacoesPSubir),
    cooldownAvaliacoes: Number.isInteger(cooldownCfg) && cooldownCfg >= 0
      && cooldownCfg <= ADAPTIVE_AVALIACOES_MAX
      ? cooldownCfg : REFLECTION_ADAPTIVE.cooldownAvaliacoes,
  };
  if (cfg.sobeAcimaFps <= cfg.desceAbaixoFps) {
    cfg.desceAbaixoFps = REFLECTION_ADAPTIVE.desceAbaixoFps;
    cfg.sobeAcimaFps = REFLECTION_ADAPTIVE.sobeAcimaFps;
  }
  const nivelAtual = REFLECTION_ADAPTIVE_LEVELS[s.nivel];
  // FPS acima do teto de sanidade não é medição (mesma régua do
  // piso de frame da qualidade adaptativa): amostra inválida não
  // move nada, em vez de contar janela boa e subir o degrau.
  if (!finite(fps) || fps <= 0 || fps > REFLECTION_ADAPTIVE_FPS_MAX) {
    return { state: s, mudou: false, nivel: nivelAtual };
  }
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
