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

// NaN vira 0 declarado: blend submerso NaN envenenava ganhos/filtros
// do mix (adaptador zerava tudo no setParam, água muda no mergulho).
// Não-número idem: '0.5'/[0.5]/true coagiam no Math.min e fingiam
// blend medido; Infinity segue saturando em 1 (contrato do teste).
const clamp01 = (v) => (typeof v !== 'number' || Number.isNaN(v)
  ? 0 : Math.min(1, Math.max(0, v)));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// Fotografia única e protegida da config: getter hostil derrubava
// validador/mix/criação com o erro cru, e getter mutante validava
// um ganho e o mix usava outro. Campo ilegível vale ausente (reprova
// nomeado no gate); o validado é o usado, lido uma única vez.
export function fotografarConfigAudio(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const foto = {};
  for (const chave of ['schema', 'approved', 'masterGain', 'shoreGain',
    'openWaterGain', 'underwaterGain', 'boatGain', 'audibleDistanceM',
    'fullDistanceM', 'heightScaleM', 'boatFullSpeedMps']) {
    try { foto[chave] = doc[chave]; } catch { foto[chave] = undefined; }
  }
  return foto;
}

export function validateWaterAmbientAudio(doc) {
  const errors = [];
  doc = fotografarConfigAudio(doc);
  if (!doc) return { ok: false, errors: ['documento ausente'] };
  if (doc.schema !== WATER_AMBIENT_AUDIO_SCHEMA) errors.push(`schema esperado ${WATER_AMBIENT_AUDIO_SCHEMA}`);
  if (typeof doc.approved !== 'boolean') errors.push('approved deve ser boolean');
  for (const key of ['masterGain', 'shoreGain', 'openWaterGain', 'underwaterGain', 'boatGain']) {
    if (!finite(doc[key]) || doc[key] < 0 || doc[key] > 1) errors.push(`${key} deve ser 0..1`);
  }
  // Tetos de sanidade (mesma régua da espuma): sem eles, dado absurdo
  // passava no gate — audibleDistanceM gigante fazia a margem soar
  // cheia a quilômetros, heightScaleM gigante anulava o olho alto e
  // boatFullSpeedMps ínfimo saturava o casco parado. Candidatos:
  // 90 m / 35 m / 8 m/s; tetos generosos, não ajuste fino.
  if (!finite(doc.audibleDistanceM) || !finite(doc.fullDistanceM)
      || doc.fullDistanceM < 0 || doc.audibleDistanceM <= doc.fullDistanceM
      || doc.audibleDistanceM > 500) {
    errors.push('distâncias exigem 0 <= fullDistanceM < audibleDistanceM <= 500');
  }
  if (!finite(doc.heightScaleM) || doc.heightScaleM < 1 || doc.heightScaleM > 500) {
    errors.push('heightScaleM deve ser 1..500');
  }
  if (!finite(doc.boatFullSpeedMps) || doc.boatFullSpeedMps < 1
      || doc.boatFullSpeedMps > 30) {
    errors.push('boatFullSpeedMps deve ser 1..30');
  }
  return { ok: errors.length === 0, errors };
}

export function audioQualityPreset(quality = 'medium') {
  // Só chave própria: 'constructor'/'__proto__' herdados do Object
  // viravam preset fantasma (truthy sem layers). Não-texto nem entra:
  // objeto com toString hostil lançava no hasOwn.
  return typeof quality === 'string' && Object.hasOwn(AUDIO_QUALITY, quality)
    ? AUDIO_QUALITY[quality] : null;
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
export function ambientWaterMix(opcoes = {}) {
  // Opções não-objeto (null de save/URL/config) lançavam TypeError
  // opaco na desestruturação; fora do contrato vale o padrão
  // inteiro declarado (mesma régua de planoCsm2/configSombra).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  // Getter hostil derrubava o mix inteiro na desestruturação (elo
  // restante da régua do audioBus/climaAudio): campo ilegível vale
  // o padrão declarado dele, sem apagar os sãos ao lado; leitura
  // única por campo (getter mutante não troca o fato no meio).
  const campo = (chave, padrao) => {
    try {
      const valor = opcoes[chave];
      return valor === undefined ? padrao : valor;
    } catch { return padrao; }
  };
  const distanceToWaterM = campo('distanceToWaterM', null);
  const shoreBearingRad = campo('shoreBearingRad', null);
  const mode = campo('mode', 'A PÉ');
  const aboard = campo('aboard', false);
  const overWater = campo('overWater', false);
  const boatSpeedMps = campo('boatSpeedMps', 0);
  const currentSpeedMps = campo('currentSpeedMps', 0);
  const eyeHeightAboveWaterM = campo('eyeHeightAboveWaterM', null);
  const underwaterBlend = campo('underwaterBlend', 0);
  const muted = campo('muted', false);
  const volume = campo('volume', 1);
  const quality = campo('quality', 'medium');
  const config = fotografarConfigAudio(
    campo('config', CANDIDATE_WATER_AMBIENT_AUDIO));
  const preset = audioQualityPreset(quality);
  if (!preset || preset.layers.length === 0) return { ...ZERO_MIX };
  if (!validateWaterAmbientAudio(config).ok) return { ...ZERO_MIX };
  // Booleanos estritos (família URL/save): aboard:'false' truthy
  // declarava 'in-water' e ligava casco/água aberta sem distância
  // nenhuma — ouvir a baía sem fato, o que o núcleo promete não
  // inventar. muted:'false' idem silenciava o não-mudo.
  // Volume infinito é o limite da mesma curva do clamp01 (como o
  // blend submerso e o olho alto): finite() o tratava como ilegível
  // e silenciava o mix inteiro, enquanto 1e308 já saturava em 1.
  // NaN/não-número/-Infinity seguem 0 declarado.
  const volumeOk = clamp01(volume);
  if (muted === true || volumeOk <= 0) return { ...ZERO_MIX };
  const embarcado = aboard === true;

  const inWater = embarcado || mode === 'BARCO' || mode === 'NADANDO' || mode === 'MERGULHO';
  // Sobre a água (píer/ponte/veículo sobre a baía) também é fato
  // medido pelo runtime (isWaterAt), não proximidade inventada: sem
  // distância da margem, a água aberta soa e a margem segue não
  // afirmada. Antes overWater era aceito e ignorado — silêncio
  // declarado encostado/sobre a água quando o campo da margem faltava.
  // Booleano estrito, mesma régua de aboard/muted.
  const sobreAgua = overWater === true;
  const hasDistance = finite(distanceToWaterM) && distanceToWaterM >= 0;
  if (!inWater && !sobreAgua && !hasDistance) return { ...ZERO_MIX };

  // Proximidade da margem: 1 junto à água, 0 no limite audível.
  // Dentro da água sem distância conhecida, margem não é afirmada.
  const proximity = hasDistance
    ? 1 - smooth((distanceToWaterM - config.fullDistanceM)
        / (config.audibleDistanceM - config.fullDistanceM))
    : 0;
  // Olho alto ouve a baía de longe e fraco (escarpa/Cidade Alta).
  // Altura infinita é o limite da mesma curva (fator 0), não dado
  // ausente: finite() a tratava como null e a margem soava cheia
  // (shore 0,5), enquanto 1e308 já ouvia ~0. NaN/não-número segue
  // ausente declarado (fator 1); -Infinity cai no max(...,0) = 1.
  const heightFactor = typeof eyeHeightAboveWaterM === 'number'
      && !Number.isNaN(eyeHeightAboveWaterM)
    ? 1 / (1 + Math.max(eyeHeightAboveWaterM, 0) / config.heightScaleM)
    : 1;
  const blend = clamp01(underwaterBlend);
  const surface = 1 - blend;
  const master = clamp01(config.masterGain * volumeOk);

  const shore = config.shoreGain * proximity * heightFactor * surface;
  // Camada distante (high): eco largo da margem, só quando ela existe.
  const shoreFar = preset.layers.includes('shoreFar') ? shore * 0.45 : 0;
  // Velocidade infinita idem: limite da saturação, não dado ausente
  // (finite() fazia corrente/barco infinitos valerem parados,
  // enquanto 1e308 já saturava). NaN/não-número segue 0 declarado.
  const saturacaoVelocidade = (v, escala) => (typeof v === 'number'
    && !Number.isNaN(v) ? clamp01(Math.abs(v) / escala) : 0);
  const currentBoost = 1 + 0.35 * saturacaoVelocidade(currentSpeedMps, 1.5);
  const openWater = preset.layers.includes('openWater')
    ? config.openWaterGain * (inWater || sobreAgua ? 1 : proximity * 0.55)
      * heightFactor * surface * currentBoost
    : 0;
  const speed01 = saturacaoVelocidade(boatSpeedMps, config.boatFullSpeedMps);
  const boat = preset.layers.includes('boat') && embarcado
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
    source: inWater ? 'in-water' : (hasDistance ? 'distance' : 'over-water'),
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
