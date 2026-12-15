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
  // Banda da margem (distância horizontal à costa/cais do dado, a
  // mesma shoreDist da água): caústica de fundo raso mora perto da
  // margem, onde a água é transparente e o fundo aparece. Dentro de
  // 8 m reforço leve; fade até zero em 40 m (longe da margem o fundo
  // é fundo e a atenuação por profundidade já apaga — e o GLSL nem
  // calcula o padrão lá). Sem dado de margem, fator 1 (como antes).
  shoreBandM: [8, 40],
  shoreBoost: 1.25,
  shoreFieldCapM: 60, // teto do campo de distância pré-calculado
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
  // Campos da banda da margem são opcionais (dado antigo sem eles usa
  // o candidato); presentes, têm de ser coerentes.
  if (doc?.shoreBandM !== undefined &&
      !(Array.isArray(doc.shoreBandM) && doc.shoreBandM.length === 2 &&
        inRange(doc.shoreBandM[0], 0, 60) && inRange(doc.shoreBandM[1], 1, 120) &&
        doc.shoreBandM[1] > doc.shoreBandM[0])) errors.push('shoreBandM [interno,externo] crescente');
  if (doc?.shoreBoost !== undefined && !inRange(doc.shoreBoost, 0, 3)) {
    errors.push('shoreBoost fora 0..3');
  }
  if (doc?.shoreFieldCapM !== undefined && !inRange(doc.shoreFieldCapM, 10, 200)) {
    errors.push('shoreFieldCapM fora 10..200');
  }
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

// Fator da banda da margem: 1,25 junto à costa/cais, fade suave até
// 0 no fim da banda. Sem dado (null/undefined/NaN) devolve 1 — o
// comportamento anterior, só profundidade, sem inventar margem.
// Espelhado no GLSL de causticas-three.mjs (uCausticsShoreBand/Boost).
export function shoreCausticsFactor(distM, config = CANDIDATE_CAUSTICS) {
  if (distM === null || distM === undefined || Number.isNaN(distM)) return 1;
  const band = Array.isArray(config?.shoreBandM) && config.shoreBandM.length === 2
    ? config.shoreBandM : CANDIDATE_CAUSTICS.shoreBandM;
  const boost = Number.isFinite(config?.shoreBoost)
    ? config.shoreBoost : CANDIDATE_CAUSTICS.shoreBoost;
  if (distM === Infinity) return 0;
  return boost * (1 - smooth((distM - band[0]) / (band[1] - band[0])));
}

// Campo de distância à margem pré-calculado (CPU, uma vez): o fundo
// não tem aShoreDist como a malha da água, então a distância aos
// mesmos segmentos do dado (coastline + borda do cais) vira textura
// R8 que o GLSL amostra por pixel. Bounds = bbox dos segmentos +
// margem maior que a banda: ponto dentro da banda está sempre dentro
// do campo; fora dele é longe por construção (distância = teto).
// Sem segmentos válidos devolve null e o runtime segue só com o
// fade por profundidade, declarado no snapshot.
export function createShoreDistanceField(segments, {
  capM = CANDIDATE_CAUSTICS.shoreFieldCapM, paddingM = 44, cellM = 3.5, maxRes = 320,
} = {}) {
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  const segs = (segments ?? []).filter((s) => s
    && finite(s.ax) && finite(s.az) && finite(s.bx) && finite(s.bz));
  if (!segs.length || !(capM > 0)) return null;
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const s of segs) {
    minX = Math.min(minX, s.ax, s.bx); maxX = Math.max(maxX, s.ax, s.bx);
    minZ = Math.min(minZ, s.az, s.bz); maxZ = Math.max(maxZ, s.az, s.bz);
  }
  minX -= paddingM; minZ -= paddingM; maxX += paddingM; maxZ += paddingM;
  const width = Math.min(maxRes, Math.max(2, Math.round((maxX - minX) / cellM)));
  const height = Math.min(maxRes, Math.max(2, Math.round((maxZ - minZ) / cellM)));
  const boxes = segs.map((s) => ({
    ...s,
    minX: Math.min(s.ax, s.bx) - capM, maxX: Math.max(s.ax, s.bx) + capM,
    minZ: Math.min(s.az, s.bz) - capM, maxZ: Math.max(s.az, s.bz) + capM,
    dx: s.bx - s.ax, dz: s.bz - s.az,
  }));
  for (const b of boxes) b.len2 = b.dx * b.dx + b.dz * b.dz;
  const data = new Uint8Array(width * height);
  const cap2 = capM * capM;
  for (let j = 0; j < height; j += 1) {
    const z = minZ + ((j + 0.5) / height) * (maxZ - minZ);
    // Pré-filtro por linha: segmento longe em Z não entra no loop X.
    const rowBoxes = boxes.filter((b) => z >= b.minZ && z <= b.maxZ);
    for (let i = 0; i < width; i += 1) {
      const x = minX + ((i + 0.5) / width) * (maxX - minX);
      let best2 = cap2;
      for (const b of rowBoxes) {
        if (x < b.minX || x > b.maxX) continue;
        const t = b.len2 > 0
          ? Math.min(1, Math.max(0, ((x - b.ax) * b.dx + (z - b.az) * b.dz) / b.len2))
          : 0;
        const ex = x - (b.ax + b.dx * t);
        const ez = z - (b.az + b.dz * t);
        const d2 = ex * ex + ez * ez;
        if (d2 < best2) best2 = d2;
      }
      data[j * width + i] = Math.round((Math.sqrt(best2) / capM) * 255);
    }
  }
  return {
    data, width, height, capM, segmentCount: segs.length,
    bounds: { minX, minZ, maxX, maxZ },
    texelM: { x: (maxX - minX) / width, z: (maxZ - minZ) / height },
  };
}

// Amostra bilinear do campo (referência CPU do que o GLSL faz com
// LinearFilter). Fora dos bounds = teto (longe da margem).
export function sampleShoreDistanceField(field, x, z) {
  if (!field || !Number.isFinite(x) || !Number.isFinite(z)) return null;
  const { bounds, width, height, data, capM } = field;
  const u = ((x - bounds.minX) / (bounds.maxX - bounds.minX)) * width - 0.5;
  const v = ((z - bounds.minZ) / (bounds.maxZ - bounds.minZ)) * height - 0.5;
  if (u < -0.5 || v < -0.5 || u > width - 0.5 || v > height - 0.5) return capM;
  const i0 = Math.min(width - 1, Math.max(0, Math.floor(u)));
  const j0 = Math.min(height - 1, Math.max(0, Math.floor(v)));
  const i1 = Math.min(width - 1, i0 + 1);
  const j1 = Math.min(height - 1, j0 + 1);
  const fu = Math.min(1, Math.max(0, u - i0));
  const fv = Math.min(1, Math.max(0, v - j0));
  const at = (i, j) => (data[j * width + i] / 255) * capM;
  return (at(i0, j0) * (1 - fu) + at(i1, j0) * fu) * (1 - fv)
    + (at(i0, j1) * (1 - fu) + at(i1, j1) * fu) * fv;
}

// Intensidade final 0..1 para um ponto do fundo.
// depthM = waterLevel - y do ponto (<=0 seco: zero, sem cintilar no cais).
// Raso cintila mais; profundidade + turbidez apagam exponencial; sol
// baixo/noite apaga; debaixo d'água (blend da câmera submersa) aparece
// mais que visto de cima através da superfície.
export function causticsIntensity({
  depthM, shoreDistM = null, sunElevationDeg = 55, underwaterBlend = 0,
  quality = 'medium', config = CANDIDATE_CAUSTICS,
} = {}) {
  const q = QUALITY_FACTOR[quality] ?? 0;
  if (!q || !Number.isFinite(depthM) || depthM <= 0 || depthM > config.maxDepthM) return 0;
  const shoreFade = smooth(depthM / 0.15); // não cola na linha d'água
  const attenuation = Math.exp(-depthM * (0.22 + config.turbidity));
  const sun = Math.pow(clamp01(Math.sin(sunElevationDeg * Math.PI / 180)), 0.7);
  const view = 0.55 + 0.45 * clamp01(underwaterBlend);
  // Banda da margem: perto reforça, longe apaga; sem dado, fator 1.
  const shore = shoreCausticsFactor(shoreDistM, config);
  return clamp01(config.strength * q * shoreFade * attenuation * sun * view * shore);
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
