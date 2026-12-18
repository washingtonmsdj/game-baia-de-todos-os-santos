// Bay of All Saints — caústicas + cais molhado (água item 4 ⭐, núcleo
// puro, engine-neutro). Sem Three/Rapier/textura: padrão procedural
// determinístico no plano XZ do runtime (X,Z,-Y), espelhado no GLSL de
// causticas-three.mjs. Caústica é luz no FUNDO (areia, cais submerso,
// casco, píer), não na superfície: quem aplica é o material do
// chão/objeto submerso. A banda molhada mora no mesmo material: escurece
// o albedo e baixa a rugosidade logo acima da linha d'água, com a crista
// subindo/descendo no swash. A distância à margem NÃO tem campo próprio
// aqui: fundiu no campo-costa (item 3, canal R = shoreDist, mesmo teto
// de 60 m) — uma textura RG8 serve água, caústica e banda molhada.
// Contrato Bay: nível da água 0,35 m; padrão visual não é colisão/gameplay.

export const CAUSTICS_SCHEMA = 'boas/water-caustics-v1';
export const QUALITY_FACTOR = Object.freeze({ off: 0, low: 0.55, medium: 0.85, high: 1 });

// Vocabulário de qualidade (SSOT, mesma régua da espuma): quality vem
// do dado (world.caustics_quality) sem validação rio acima. Fora do
// vocabulário vale 'off' declarado — sem isso a intensidade zerava
// mas o adaptador injetava o shader mesmo assim e a banda molhada
// (albedo/rugosidade, independente da força) ficava ativa num
// material que devia estar desligado. Só chave própria:
// 'constructor'/'__proto__' herdados não são qualidade.
export function causticsQuality(quality) {
  return Object.hasOwn(QUALITY_FACTOR, quality) ? quality : 'off';
}

// NaN vira 0 declarado (mesma régua de espuma/reflexo): clamp de
// NaN é NaN e o padrão/fator saíam fora do contrato 0..1.
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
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
  // Cais molhado (item 4): banda acima do nível que a água já tocou.
  // Crista média 0,28 m + swash ±0,16 m (sobe/desce com fase espacial,
  // não o cais inteiro respirando junto); topo duro em 0,6 m p/ rua
  // baixa perto da margem não virar brejo. Albedo ×0,62 e rugosidade
  // 0,25: concreto molhado escurece e espelha céu/sol. A máscara de
  // proximidade (shoreDist do campo-costa) corta em 6 m — sem campo,
  // só a altura decide (declarado no snapshot).
  wetCrestM: 0.28,
  wetSwashAmpM: 0.16,
  wetSwashSpeed: 0.9, // rad/s da crista (período ~7 s, baía calma)
  wetTopM: 0.6,
  wetAlbedoFactor: 0.62,
  wetRoughness: 0.25,
  wetShoreMaskM: 6,
  // Caústica por normal/sol (item 4): parede vertical (normal.y=0)
  // recebe só o piso (rede de luz é do fundo voltado p/ cima); o
  // padrão é amostrado deslocado ao longo da direção do sol projetada
  // (a luz entra na superfície deslocada do ponto do fundo), com
  // fator de refração aproximado e teto p/ sol baixo não arrastar a
  // rede p/ fora da banda.
  normalFloor: 0.08,
  sunRefraction: 0.35,
  sunOffsetCapM: 6,
});

export function validateCaustics(doc) {
  const errors = [];
  if (!doc || doc.schema !== CAUSTICS_SCHEMA) errors.push('schema');
  // approved coagido ('false' truthy) promovia a candidata sem
  // gate humano; ausente segue dado antigo, presente só booleano.
  if (doc?.approved !== undefined && typeof doc.approved !== 'boolean') {
    errors.push('approved deve ser boolean');
  }
  const inRange = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  if (!inRange(doc?.scale, 0.05, 2)) errors.push('scale fora 0.05..2');
  if (!inRange(doc?.strength, 0, 1)) errors.push('strength fora 0..1');
  if (!inRange(doc?.speed, 0, 3)) errors.push('speed fora 0..3');
  if (!inRange(doc?.turbidity, 0, 2)) errors.push('turbidity fora 0..2');
  if (!inRange(doc?.maxDepthM, 1, 40)) errors.push('maxDepthM fora 1..40');
  // Por índice: some() pula buraco de array esparso e cor [, ,]
  // aprovava no gate, chegando undefined no uniforme da caústica.
  if (!Array.isArray(doc?.color) || doc.color.length !== 3 ||
      [0, 1, 2].some((i) => !inRange(doc.color[i], 0, 1))) errors.push('color [r,g,b] 0..1');
  // Campos da banda da margem são opcionais (dado antigo sem eles usa
  // o candidato); presentes, têm de ser coerentes.
  if (doc?.shoreBandM !== undefined &&
      !(Array.isArray(doc.shoreBandM) && doc.shoreBandM.length === 2 &&
        inRange(doc.shoreBandM[0], 0, 60) && inRange(doc.shoreBandM[1], 1, 120) &&
        doc.shoreBandM[1] > doc.shoreBandM[0])) errors.push('shoreBandM [interno,externo] crescente');
  if (doc?.shoreBoost !== undefined && !inRange(doc.shoreBoost, 0, 3)) {
    errors.push('shoreBoost fora 0..3');
  }
  // Campos do item 4 opcionais (dado antigo usa o candidato); presentes,
  // coerentes: crista+swash não passa do topo da banda.
  const opt = (campo, lo, hi) => {
    if (doc?.[campo] !== undefined && !inRange(doc[campo], lo, hi)) {
      errors.push(`${campo} fora ${lo}..${hi}`);
    }
  };
  opt('wetCrestM', 0, 1.5); opt('wetSwashAmpM', 0, 1);
  opt('wetSwashSpeed', 0, 5); opt('wetTopM', 0.05, 3);
  opt('wetAlbedoFactor', 0.1, 1); opt('wetRoughness', 0, 1);
  opt('wetShoreMaskM', 0.5, 60); opt('normalFloor', 0, 1);
  opt('sunRefraction', 0, 2); opt('sunOffsetCapM', 0, 30);
  const crista = (doc?.wetCrestM ?? CANDIDATE_CAUSTICS.wetCrestM)
    + (doc?.wetSwashAmpM ?? CANDIDATE_CAUSTICS.wetSwashAmpM);
  const topo = doc?.wetTopM ?? CANDIDATE_CAUSTICS.wetTopM;
  if (Number.isFinite(crista) && Number.isFinite(topo) && crista > topo) {
    errors.push('wetCrestM+wetSwashAmpM acima de wetTopM');
  }
  return { ok: errors.length === 0, errors };
}

// Faixas dos campos opcionais (mesma régua do validateCaustics):
// as funções parciais abaixo leem config sem validar o documento
// inteiro (dado antigo sem campo usa o candidato), mas finito fora
// da faixa não é campo válido — sunRefraction 1e308 devolvia
// deslocamento [NaN, NaN], sunOffsetCapM negativo invertia o
// deslocamento, shoreBoost negativo fator negativo e normalFloor
// >1 parede recebendo a rede cheia. Fora da faixa cai no candidato.
const FAIXAS_CFG = Object.freeze({
  shoreBoost: [0, 3], wetCrestM: [0, 1.5], wetSwashAmpM: [0, 1],
  wetSwashSpeed: [0, 5], wetTopM: [0.05, 3], wetShoreMaskM: [0.5, 60],
  normalFloor: [0, 1], sunRefraction: [0, 2], sunOffsetCapM: [0, 30],
});
const cfgNum = (config, campo) => {
  const [lo, hi] = FAIXAS_CFG[campo];
  const v = config?.[campo];
  return Number.isFinite(v) && v >= lo && v <= hi ? v : CANDIDATE_CAUSTICS[campo];
};

// Filamentos por interferência de senos deformados (2 oitavas). Barato:
// sem textura, sem loop de voronoi; low pode usar só a 1ª oitava no GLSL.
// Retorna 0..1, determinístico em (x,z,t) — smoke pode amostrar e comparar.
export function causticPattern(x, z, t = 0, scale = CANDIDATE_CAUSTICS.scale) {
  // Finito não basta: coordenada/escala absurdas (1e308) transbordam
  // x·scale p/ Infinity e sin(Infinity) devolvia padrão NaN (e
  // sampleCaustics.value NaN). Tetos SSOT: coordenada das redes
  // (50 km, geometriaQuadCore) e tempo são do runtime (1e6 s, mesma
  // régua das ondas); fora disso, padrão zero declarado.
  if (![x, z, t, scale].every(Number.isFinite) || scale <= 0
    || Math.abs(x) > 50000 || Math.abs(z) > 50000
    || Math.abs(t) > 1e6 || !Number.isFinite(x * scale)
    || !Number.isFinite(z * scale)) return 0;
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
// 0 no fim da banda. Sem dado devolve 1 — o comportamento anterior,
// só profundidade, sem inventar margem. Sem dado inclui a sentinela
// -1 do GLSL (boasShoreDist sem campo): distância negativa/coagida
// ('1', true, []) não é margem medida e não pode ganhar o reforço
// de junto à costa que o shader não aplica (CPU×GPU divergiam).
// Espelhado no GLSL de causticas-three.mjs (uCausticsShoreBand/Boost).
export function shoreCausticsFactor(distM, config = CANDIDATE_CAUSTICS) {
  if (distM === Infinity) return 0;
  if (typeof distM !== 'number' || Number.isNaN(distM) || distM < 0) return 1;
  // Banda esparsa/quebrada ([,40]) gerava fator NaN: só banda finita
  // crescente vale, resto cai na candidata (como config inválida).
  const band = Array.isArray(config?.shoreBandM) && config.shoreBandM.length === 2
    && Number.isFinite(config.shoreBandM[0])
    && config.shoreBandM[0] >= 0 && config.shoreBandM[0] <= 60
    && Number.isFinite(config.shoreBandM[1])
    && config.shoreBandM[1] >= 1 && config.shoreBandM[1] <= 120
    && config.shoreBandM[1] > config.shoreBandM[0]
    ? config.shoreBandM : CANDIDATE_CAUSTICS.shoreBandM;
  const boost = cfgNum(config, 'shoreBoost');
  return boost * (1 - smooth((distM - band[0]) / (band[1] - band[0])));
}

// --- Item 4: banda molhada + máscara normal/sol (puros, espelhados
// no GLSL de causticas-three.mjs; constantes vêm do candidato) ---

// Fator molhado 0..1 p/ um ponto do cais/fundo. alturaM = y - nível
// (negativo = submerso). Abaixo da crista do swash é 1; a crista sobe
// e desce com o tempo e com fase espacial (x+z do chamador) p/ a faixa
// viajar pela parede em vez de pulsar no lugar; acima do topo é 0.
// Submerso fundo (>3 m) apaga: banda molhada é sinal de margem, não
// tingimento do fundo inteiro (lá quem manda é a caústica/Beer–Lambert).
// shoreDistM (campo-costa) mascara longe da margem; sem dado (null),
// só a altura decide — comportamento declarado, nunca margem inventada.
export function fatorMolhado(entrada) {
  const {
    alturaM, tempo = 0, faseEspacial = 0, shoreDistM = null,
    config = CANDIDATE_CAUSTICS,
  } = entrada ?? {};
  if (!Number.isFinite(alturaM)) return 0;
  const topo = cfgNum(config, 'wetTopM');
  if (alturaM >= topo || alturaM <= -3) return 0;
  // Tempo/fase inválidos = fase 0 (crista média, banda estática):
  // NaN/Infinity/coagido aqui virava fator NaN fora do contrato 0..1
  // (clamp01(NaN) é NaN) e sampleCaustics(t=NaN).molhado idem.
  const t = Number.isFinite(tempo) ? tempo : 0;
  const fase = Number.isFinite(faseEspacial) ? faseEspacial : 0;
  // Tempo+fase finitos absurdos somam p/ Infinity e sin(Infinity)
  // devolvia fator NaN: fase total quebrada vale fase 0 (média).
  const faseTotal = t * cfgNum(config, 'wetSwashSpeed') + fase;
  const crista = cfgNum(config, 'wetCrestM')
    + cfgNum(config, 'wetSwashAmpM')
      * Math.sin(Number.isFinite(faseTotal) ? faseTotal : 0);
  // Transição suave de 0,18 m acima da crista (borda difusa, não régua).
  let fator = 1 - smooth((alturaM - crista) / 0.18);
  if (alturaM < -1.2) fator *= 1 - smooth((-alturaM - 1.2) / 1.8);
  if (Number.isFinite(shoreDistM)) {
    const mascara = cfgNum(config, 'wetShoreMaskM');
    fator *= 1 - smooth((shoreDistM - mascara * 0.5) / (mascara * 0.5));
  }
  return clamp01(fator);
}

// Máscara por normal: fundo voltado p/ cima (normal.y=1) recebe a rede
// cheia; parede vertical do cais (0) só o piso; teto/face p/ baixo, 0.
// Sem normal (null/NaN) devolve 1 — chamador antigo não inventa parede.
export function fatorNormalCaustica(normalY, config = CANDIDATE_CAUSTICS) {
  if (!Number.isFinite(normalY)) return 1;
  if (normalY <= -0.2) return 0;
  const piso = cfgNum(config, 'normalFloor');
  return clamp01(piso + (1 - piso) * smooth(clamp01(normalY)));
}

// Deslocamento XZ onde amostrar o padrão: a luz que acerta o fundo a
// profundidadeM entrou na superfície deslocada na direção do sol
// (direcaoSol = vetor unitário PARA o sol, SSOT do ceu-core). Sol a
// pino = deslocamento zero; sol baixo arrasta, com teto. Direção
// inválida/abaixo do horizonte = [0,0] (padrão no lugar, sem NaN).
export function deslocamentoSolCaustica(entrada) {
  const {
    profundidadeM, direcaoSol = null, config = CANDIDATE_CAUSTICS,
  } = entrada ?? {};
  const d = Array.isArray(direcaoSol) ? direcaoSol : null;
  if (!d || !Number.isFinite(profundidadeM) || profundidadeM <= 0
    || ![d[0], d[1], d[2]].every(Number.isFinite) || d[1] <= 0.05) return [0, 0];
  const teto = cfgNum(config, 'sunOffsetCapM');
  const refracao = cfgNum(config, 'sunRefraction');
  const maior = Math.max(Math.abs(d[0]), Math.abs(d[2]));
  if (!(maior > 0) || !(refracao > 0) || !(teto > 0)) return [0, 0];
  // Magnitude sem transbordar: profundidade/direção finitas extremas
  // (1e308) faziam escala/dx/mag Infinity e o teto/mag zerava p/
  // [NaN, NaN] (Infinity×0), contra o "sem NaN" acima. Direção
  // horizontal normalizada pelo maior componente e magnitude
  // desejada comparada ao teto em log — o caminho válido é a mesma
  // conta: |horizontal|/d[1] × profundidade × refração, capada.
  const ux = d[0] / maior;
  const uz = d[2] / maior;
  const normaH = Math.hypot(ux, uz);
  const logMag = Math.log(maior) + Math.log(normaH) - Math.log(d[1])
    + Math.log(profundidadeM) + Math.log(refracao);
  const mag = logMag >= Math.log(teto) ? teto : Math.exp(logMag);
  return [(ux / normaH) * mag, (uz / normaH) * mag];
}

// Intensidade final 0..1 para um ponto do fundo.
// depthM = waterLevel - y do ponto (<=0 seco: zero, sem cintilar no cais).
// Raso cintila mais; profundidade + turbidez apagam exponencial; sol
// baixo/noite apaga; debaixo d'água (blend da câmera submersa) aparece
// mais que visto de cima através da superfície.
export function causticsIntensity(entrada) {
  const {
    depthM, shoreDistM = null, sunElevationDeg = 55, underwaterBlend = 0,
    normalY = null, quality = 'medium', config = CANDIDATE_CAUSTICS,
  } = entrada ?? {};
  const q = QUALITY_FACTOR[causticsQuality(quality)];
  if (!q || !validateCaustics(config).ok || !Number.isFinite(depthM)
    || depthM <= 0 || depthM > config.maxDepthM
    || !Number.isFinite(sunElevationDeg)) return 0;
  const shoreFade = smooth(depthM / 0.15); // não cola na linha d'água
  const attenuation = Math.exp(-depthM * (0.22 + config.turbidity));
  const sun = Math.pow(clamp01(Math.sin(sunElevationDeg * Math.PI / 180)), 0.7);
  // Blend inválido = superfície (0), como nos núcleos irmãos.
  const view = 0.55 + 0.45 * clamp01(Number.isFinite(underwaterBlend) ? underwaterBlend : 0);
  // Banda da margem: perto reforça, longe apaga; sem dado, fator 1.
  const shore = shoreCausticsFactor(shoreDistM, config);
  // Parede vertical não recebe a rede do fundo (item 4).
  const normal = fatorNormalCaustica(normalY, config);
  return clamp01(config.strength * q * shoreFade * attenuation * sun * view * shore * normal);
}

// Amostra completa p/ CPU (testes, partículas, HUD de debug): padrão ×
// intensidade. O runtime visual usa o GLSL; isto é a referência do contrato.
export function sampleCaustics(x, z, y, t, opcoes) {
  const opts = opcoes ?? {};
  const config = opts.config ?? CANDIDATE_CAUSTICS;
  const waterLevel = opts.waterLevel ?? 0.35;
  const depthM = waterLevel - y;
  const intensity = causticsIntensity({ depthM, config, ...opts });
  // Banda molhada vale também acima da água (intensity=0 lá): quem
  // amostra p/ debug/HUD vê os dois sinais do mesmo material.
  const molhado = fatorMolhado({
    alturaM: y - waterLevel, tempo: t, faseEspacial: (x + z) * 0.08,
    shoreDistM: opts.shoreDistM ?? null, config,
  });
  if (!intensity) return { pattern: 0, intensity: 0, value: 0, molhado };
  const [dx, dz] = deslocamentoSolCaustica({
    profundidadeM: depthM, direcaoSol: opts.direcaoSol ?? null, config,
  });
  const pattern = causticPattern(x + dx, z + dz, t * config.speed, config.scale);
  return { pattern, intensity, value: pattern * intensity, molhado };
}
