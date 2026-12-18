// Bay of All Saints — espuma de margem (núcleo engine-neutro).
// Contrato de dado `boas/shore-foam-v1`: a geometria existente de
// foam/halo costeiro define ONDE a margem está; este núcleo define
// QUANTO de espuma aparece por distância à margem/profundidade, fase
// da onda, sol e qualidade. Sem textura, determinístico, testável.
// Coordenadas do runtime (X,Z,-Y), metros.

export const SHORE_FOAM_SCHEMA = 'boas/shore-foam-v1';

// Candidato (NÃO aprovado): faixa estreita junto ao cais/praia, pulso
// lento de onda chegando. Promoção exige passe visual no waterfront
// com ?water=1 — número bonito no papel não prova cena.
export const CANDIDATE_SHORE_FOAM = Object.freeze({
  schema: SHORE_FOAM_SCHEMA,
  approved: false,
  widthM: 2.4,        // largura da faixa de espuma a partir da margem
  maxDepthM: 0.55,    // fundo além disso não espuma (proxy sem distância)
  speed: 0.45,        // ciclos/s do pulso que chega à margem
  scale: 0.55,        // frequência espacial do padrão (1/m)
  strength: 0.85,
  color: [0.96, 0.99, 1.0],
});

const QUALITY = { off: 0, low: 0.55, medium: 0.85, high: 1 };

// Vocabulário de qualidade (SSOT): quality vem do dado
// (world.foam_quality) sem validação rio acima. Fora do vocabulário
// vale 'off' declarado — sem isso o núcleo zerava a intensidade mas
// o adaptador injetava o shader mesmo assim (alpha *= 0, halo
// invisível) e o runtime cedia a faixa interna da água p/ esse halo
// morto: espuma sumia dos dois lados. Só chave própria:
// 'constructor'/'__proto__' herdados não são qualidade.
export function shoreFoamQuality(quality) {
  return Object.hasOwn(QUALITY, quality) ? quality : 'off';
}
// NaN vira 0 declarado (mesma régua de wake/som-agua): clamp de NaN
// é NaN e a intensidade envenenava o uniforme do shader.
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const smooth = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

export function validateShoreFoam(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return { ok: false, errors: ['documento ausente'] };
  if (doc.schema !== SHORE_FOAM_SCHEMA) errors.push(`schema esperado ${SHORE_FOAM_SCHEMA}`);
  if (typeof doc.approved !== 'boolean') errors.push('approved deve ser boolean');
  for (const key of ['widthM', 'maxDepthM', 'speed', 'scale', 'strength']) {
    if (!finite(doc[key]) || doc[key] <= 0) errors.push(`${key} deve ser número > 0`);
  }
  if (finite(doc.widthM) && doc.widthM > 30) errors.push('widthM acima de 30 m não é margem');
  if (finite(doc.strength) && doc.strength > 1) errors.push('strength deve ser <= 1');
  // Tetos de sanidade como width/strength: sem eles, speed/scale
  // absurdos do dado (world.shore_foam) passavam no gate e o produto
  // tempo×speed / xz×scale estourava p/ Infinity/NaN no shader
  // (intensidade/força NaN, alpha envenenado no halo).
  if (finite(doc.speed) && doc.speed > 5) errors.push('speed acima de 5 ciclos/s não é pulso de margem');
  if (finite(doc.scale) && doc.scale > 10) errors.push('scale acima de 10/m não é padrão de margem');
  if (finite(doc.maxDepthM) && doc.maxDepthM > 5) errors.push('maxDepthM acima de 5 m não é fundo raso');
  // Por índice: some() pula buraco de array esparso e cor [, ,]
  // aprovava no gate, chegando undefined no uniforme do halo.
  if (!Array.isArray(doc.color) || doc.color.length !== 3
      || [0, 1, 2].some((i) => !finite(doc.color[i])
        || doc.color[i] < 0 || doc.color[i] > 1)) {
    errors.push('color deve ser [r,g,b] em 0..1');
  }
  return { ok: errors.length === 0, errors };
}

// Padrão procedural determinístico 0..1: manchas alongadas que se
// movem com o tempo, sem textura. Espelhado no GLSL do adaptador.
export function foamPattern(x, z, t = 0, scale = CANDIDATE_SHORE_FOAM.scale) {
  if (![x, z, t, scale].every(finite) || scale <= 0) return 0;
  const u = x * scale;
  const v = z * scale;
  const a = Math.sin(u * 3.7 + Math.sin(v * 2.1 + t * 0.9) * 1.4);
  const b = Math.sin(v * 4.3 + Math.cos(u * 1.9 - t * 0.7) * 1.2);
  const c = Math.sin((u - v) * 2.6 + t * 0.5);
  const field = (a + b + c) / 3;
  return clamp01(Math.pow(1 - Math.abs(field), 3));
}

// Intensidade 0..1 num ponto da margem.
// - distanceToShoreM: distância horizontal à linha d'água (preferido);
// - depthM: proxy quando não há distância (fundo raso = perto da margem);
// - seco (depthM<=0 com distância ausente) e fundo demais = zero;
// - pulso: crista que viaja em direção à margem e quebra nela.
export function shoreFoamIntensity(entrada) {
  const {
    distanceToShoreM = null, depthM = null, time = 0,
    sunElevationDeg = 55, underwaterBlend = 0,
    quality = 'medium', config = CANDIDATE_SHORE_FOAM,
  } = entrada ?? {};
  const q = QUALITY[shoreFoamQuality(quality)];
  if (!q || !validateShoreFoam(config).ok || !finite(time)
    || !finite(sunElevationDeg)) return 0;

  let band; // 1 na margem, 0 fora da faixa
  let travel; // 0 na margem, 1 na borda externa (p/ fase do pulso)
  if (finite(distanceToShoreM)) {
    if (distanceToShoreM < 0 || distanceToShoreM > config.widthM) return 0;
    travel = distanceToShoreM / config.widthM;
    band = 1 - smooth(travel);
  } else if (finite(depthM)) {
    if (depthM <= 0 || depthM > config.maxDepthM) return 0;
    travel = depthM / config.maxDepthM;
    band = smooth(depthM / 0.06) * (1 - smooth(travel)); // não cola seco
  } else {
    return 0; // sem distância nem profundidade: não inventar margem
  }

  // Crista chegando: fase anda da borda externa p/ a margem; perto da
  // margem a espuma persiste (resíduo), longe só aparece na crista.
  // Tempo finito absurdo × speed válido no gate (5) transborda p/
  // Infinity e Infinity % 1 = NaN apagava a espuma inteira (resíduo
  // incluso), divergindo do adaptador, que já cai p/ fase 0 no
  // uniforme: produto quebrado vale fase 0 aqui também.
  const ciclos = time * config.speed;
  const phase = (((finite(ciclos) ? ciclos : 0) - travel) % 1 + 1) % 1;
  const crest = Math.exp(-Math.pow((phase - 0.82) / 0.16, 2));
  const residue = 0.45 * band * band;
  const pulse = clamp01(residue + crest * (0.35 + 0.65 * band));

  const sun = smooth((sunElevationDeg + 4) / 34); // noite: espuma some
  // Blend inválido = superfície (0), como nos núcleos irmãos — NaN
  // aqui envenenava a intensidade inteira.
  const view = 1 - 0.75 * clamp01(finite(underwaterBlend) ? underwaterBlend : 0);
  return clamp01(band * pulse * sun * view * q * config.strength);
}

// Amostra completa p/ CPU/smoke: intensidade × padrão no ponto.
export function sampleShoreFoam(entrada) {
  const { x = 0, z = 0, y = null, ...opts } = entrada ?? {};
  const config = opts.config ?? CANDIDATE_SHORE_FOAM;
  const waterLevel = opts.waterLevel ?? 0.35;
  const depthM = opts.depthM ?? (finite(y) ? waterLevel - y : null);
  const intensity = shoreFoamIntensity({ ...opts, depthM, config });
  if (intensity <= 0) return 0;
  // Mesma régua da fase: tempo×speed quebrado vale fase 0 no padrão,
  // não padrão zerado por Infinity fora do domínio do foamPattern.
  const ciclos = (opts.time ?? 0) * config.speed;
  const pattern = foamPattern(x, z, finite(ciclos) ? ciclos : 0, config.scale);
  return clamp01(intensity * (0.35 + 0.65 * pattern));
}
