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
// Máscara de raso (Reddit item 7): cheia até 2,5 m, zero a 3,5 m+.
// SSOT p/ núcleo, GLSL e seleção de setor — sem ela o setor todo
// abaixo de 3,5 m registrava material e o fragmento calculava o
// padrão p/ multiplicar por zero (custo sem visual, pior no piso).
export const CAUSTICS_RASO_CHEIO_M = 2.5;
export const CAUSTICS_RASO_ZERO_M = 3.5;
export const QUALITY_FACTOR = Object.freeze({ off: 0, low: 0.55, medium: 0.85, high: 1 });

// Vocabulário de qualidade (SSOT, mesma régua da espuma): quality vem
// do dado (world.caustics_quality) sem validação rio acima. Fora do
// vocabulário vale 'off' declarado — sem isso a intensidade zerava
// mas o adaptador injetava o shader mesmo assim e a banda molhada
// (albedo/rugosidade, independente da força) ficava ativa num
// material que devia estar desligado. Só chave própria:
// 'constructor'/'__proto__' herdados não são qualidade.
export function causticsQuality(quality) {
  // Só texto do vocabulário: objeto com toString que lança (ou
  // BigInt) derrubava o hasOwn na conversão p/ chave.
  return typeof quality === 'string' && Object.hasOwn(QUALITY_FACTOR, quality)
    ? quality : 'off';
}

// Getter hostil derrubava validador/intensidade/banda/amostra na
// leitura crua (elo restante da régua da espuma): campo ilegível
// vale ausente/padrão declarado dele, sem apagar os sãos ao lado, e
// cada campo é lido uma única vez (getter mutante não troca o fato
// entre validar e usar).
const ler = (obj, chave) => {
  try { return obj?.[chave]; } catch { return undefined; }
};
const campo = (obj, chave, padrao) => {
  const valor = ler(obj, chave);
  return valor === undefined ? padrao : valor;
};
const ehArray = (v) => { try { return Array.isArray(v); } catch { return false; } };

// NaN vira 0 declarado (mesma régua de espuma/reflexo): clamp de
// NaN é NaN e o padrão/fator saíam fora do contrato 0..1.
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
// Número não-NaN satura na curva (mesma régua do submerso): blend
// submerso infinito é o limite, não ausência — valia superfície
// (view 0,55) enquanto 1e308 já saturava no blend 1 (view 1).
const saturacao01 = (v) => (typeof v === 'number' && !Number.isNaN(v)
  ? Math.min(1, Math.max(0, v)) : 0);

// Candidato (NÃO aprovado): sol quente (corSol do céu, P0 2026-12-18), escala que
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
  color: Object.freeze([1.0, 0.95, 0.81]), // freeze fundo (ver campo-costa)
  // Banda da margem (distância horizontal à costa/cais do dado, a
  // mesma shoreDist da água): caústica de fundo raso mora perto da
  // margem, onde a água é transparente e o fundo aparece. Dentro de
  // 8 m reforço leve; fade até zero em 40 m (longe da margem o fundo
  // é fundo e a atenuação por profundidade já apaga — e o GLSL nem
  // calcula o padrão lá). Sem dado de margem, fator 1 (como antes).
  shoreBandM: Object.freeze([8, 40]),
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

// Fotografia única da config: validar e usar leem o mesmo fato.
// Cor/banda fora da forma viram null (inválidas nomeadas no gate),
// sem reler array/proxy do chamador; campo opcional ilegível vale
// ausente (dado antigo usa o candidato), obrigatório reprova.
// Exportada p/ o adaptador Three usar a foto validada (mutante não
// troca scale/approved entre validar e gravar uniforme/snapshot).
export function fotografarConfigCausticas(doc) {
  if (!doc || (typeof doc !== 'object' && typeof doc !== 'function')) return null;
  const corBruta = ler(doc, 'color');
  const color = ehArray(corBruta) && ler(corBruta, 'length') === 3
    ? [ler(corBruta, 0), ler(corBruta, 1), ler(corBruta, 2)] : null;
  const bandaBruta = ler(doc, 'shoreBandM');
  const shoreBandM = bandaBruta === undefined ? undefined
    : ehArray(bandaBruta) && ler(bandaBruta, 'length') === 2
      ? [ler(bandaBruta, 0), ler(bandaBruta, 1)] : null;
  const foto = { color, shoreBandM };
  for (const chave of [
    'schema', 'approved', 'scale', 'strength', 'speed', 'turbidity',
    'maxDepthM', 'shoreBoost', 'wetCrestM', 'wetSwashAmpM',
    'wetSwashSpeed', 'wetTopM', 'wetAlbedoFactor', 'wetRoughness',
    'wetShoreMaskM', 'normalFloor', 'sunRefraction', 'sunOffsetCapM',
  ]) foto[chave] = ler(doc, chave);
  return foto;
}

export function validateCaustics(docBruto) {
  const doc = fotografarConfigCausticas(docBruto);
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
  if (!doc?.color || [0, 1, 2].some((i) => !inRange(doc.color[i], 0, 1))) {
    errors.push('color [r,g,b] 0..1');
  }
  // Campos da banda da margem são opcionais (dado antigo sem eles usa
  // o candidato); presentes, têm de ser coerentes.
  if (doc?.shoreBandM !== undefined &&
      !(doc.shoreBandM && inRange(doc.shoreBandM[0], 0, 60) &&
        inRange(doc.shoreBandM[1], 1, 120) &&
        doc.shoreBandM[1] > doc.shoreBandM[0])) errors.push('shoreBandM [interno,externo] crescente');
  if (doc?.shoreBoost !== undefined && !inRange(doc.shoreBoost, 0, 3)) {
    errors.push('shoreBoost fora 0..3');
  }
  // Campos do item 4 opcionais (dado antigo usa o candidato); presentes,
  // coerentes: crista+swash não passa do topo da banda.
  const opt = (chave, lo, hi) => {
    if (doc?.[chave] !== undefined && !inRange(doc[chave], lo, hi)) {
      errors.push(`${chave} fora ${lo}..${hi}`);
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
const cfgNum = (config, chave) => {
  const [lo, hi] = FAIXAS_CFG[chave];
  const v = ler(config, chave);
  return Number.isFinite(v) && v >= lo && v <= hi ? v : CANDIDATE_CAUSTICS[chave];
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
  const bandaBruta = ler(config, 'shoreBandM');
  const banda = ehArray(bandaBruta) && ler(bandaBruta, 'length') === 2
    ? [ler(bandaBruta, 0), ler(bandaBruta, 1)] : null;
  const band = banda && Number.isFinite(banda[0])
    && banda[0] >= 0 && banda[0] <= 60
    && Number.isFinite(banda[1])
    && banda[1] >= 1 && banda[1] <= 120
    && banda[1] > banda[0]
    ? banda : CANDIDATE_CAUSTICS.shoreBandM;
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
  const alturaM = ler(entrada, 'alturaM');
  const tempo = campo(entrada, 'tempo', 0);
  const faseEspacial = campo(entrada, 'faseEspacial', 0);
  const shoreDistM = campo(entrada, 'shoreDistM', null);
  const config = campo(entrada, 'config', CANDIDATE_CAUSTICS);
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
  const profundidadeM = ler(entrada, 'profundidadeM');
  const direcaoSol = campo(entrada, 'direcaoSol', null);
  const config = campo(entrada, 'config', CANDIDATE_CAUSTICS);
  const d = ehArray(direcaoSol)
    ? [ler(direcaoSol, 0), ler(direcaoSol, 1), ler(direcaoSol, 2)] : null;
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
  const depthM = ler(entrada, 'depthM');
  const shoreDistM = campo(entrada, 'shoreDistM', null);
  const sunElevationDeg = campo(entrada, 'sunElevationDeg', 55);
  const underwaterBlend = campo(entrada, 'underwaterBlend', 0);
  const normalY = campo(entrada, 'normalY', null);
  const quality = campo(entrada, 'quality', 'medium');
  // Fotografia única: o config validado é o config usado (getter
  // mutante de maxDepthM/strength não troca o fato depois do gate).
  const config = fotografarConfigCausticas(campo(entrada, 'config', CANDIDATE_CAUSTICS));
  const q = QUALITY_FACTOR[causticsQuality(quality)];
  if (!q || !config || !validateCaustics(config).ok || !Number.isFinite(depthM)
    || depthM <= 0 || depthM > config.maxDepthM
    || !Number.isFinite(sunElevationDeg)) return 0;
  const shoreFade = smooth(depthM / 0.15); // não cola na linha d'água
  // Máscara de raso (Reddit item 7, 2026-12-18): caústica falsa só
  // onde o fundo aparece (<2,5 m cheio, some até 3,5 m) — sem
  // passe novo, nos materiais de fundo já registrados. Espelhado
  // no GLSL de causticas-three.mjs.
  const mascaraRaso = 1 - smooth(
    (depthM - CAUSTICS_RASO_CHEIO_M) / (CAUSTICS_RASO_ZERO_M - CAUSTICS_RASO_CHEIO_M));
  const attenuation = Math.exp(-depthM * (0.22 + config.turbidity));
  const sun = Math.pow(clamp01(Math.sin(sunElevationDeg * Math.PI / 180)), 0.7);
  // Blend inválido = superfície (0), como nos núcleos irmãos.
  const view = 0.55 + 0.45 * saturacao01(underwaterBlend);
  // Banda da margem: perto reforça, longe apaga; sem dado, fator 1.
  const shore = shoreCausticsFactor(shoreDistM, config);
  // Parede vertical não recebe a rede do fundo (item 4).
  const normal = fatorNormalCaustica(normalY, config);
  return clamp01(config.strength * q * shoreFade * mascaraRaso * attenuation * sun * view * shore * normal);
}

// Amostra completa p/ CPU (testes, partículas, HUD de debug): padrão ×
// intensidade. O runtime visual usa o GLSL; isto é a referência do contrato.
export function sampleCaustics(x, z, y, t, opcoes) {
  // Campos explícitos, lidos uma vez e protegidos: spread cru
  // lançava até em chave que a amostra nem lê, e waterLevel/config
  // mutantes eram relidos entre profundidade, intensidade e padrão.
  const configBruta = ler(opcoes, 'config') ?? CANDIDATE_CAUSTICS;
  const config = fotografarConfigCausticas(configBruta) ?? configBruta;
  // Nível/eixos/tempo não-número (Symbol/BigInt/objeto hostil de
  // save/config) lançavam na subtração/soma crua abaixo, contra o
  // zero declarado dos núcleos irmãos: nível inválido vale o
  // padrão 0,35 (régua da espuma), eixo quebrado vale profundidade/
  // altura/fase inválidas — intensidade e molhado zeram sem
  // coerção ('0.35'/'-1' não fingem medição).
  const nivelBruto = ler(opcoes, 'waterLevel');
  const waterLevel = Number.isFinite(nivelBruto) ? nivelBruto : 0.35;
  const shoreDistM = ler(opcoes, 'shoreDistM') ?? null;
  const depthM = Number.isFinite(y) ? waterLevel - y : NaN;
  const intensity = causticsIntensity({
    depthM, config, shoreDistM,
    sunElevationDeg: campo(opcoes, 'sunElevationDeg', 55),
    underwaterBlend: campo(opcoes, 'underwaterBlend', 0),
    normalY: campo(opcoes, 'normalY', null),
    quality: campo(opcoes, 'quality', 'medium'),
  });
  // Banda molhada vale também acima da água (intensity=0 lá): quem
  // amostra p/ debug/HUD vê os dois sinais do mesmo material.
  const molhado = fatorMolhado({
    alturaM: Number.isFinite(y) ? y - waterLevel : NaN, tempo: t,
    faseEspacial: Number.isFinite(x) && Number.isFinite(z)
      ? (x + z) * 0.08 : NaN,
    shoreDistM, config,
  });
  if (!intensity) return { pattern: 0, intensity: 0, value: 0, molhado };
  const [dx, dz] = deslocamentoSolCaustica({
    profundidadeM: depthM, direcaoSol: ler(opcoes, 'direcaoSol') ?? null, config,
  });
  // Deslocamento/tempo só somam em eixo/tempo finitos: o padrão
  // recebe o quebrado como está e devolve o zero declarado dele.
  const pattern = causticPattern(
    Number.isFinite(x) ? x + dx : x,
    Number.isFinite(z) ? z + dz : z,
    Number.isFinite(t) ? t * config.speed : t, config.scale);
  return { pattern, intensity, value: pattern * intensity, molhado };
}
