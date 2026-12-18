// Bay of All Saints — borda do cais como margem do som (núcleo engine-neutro).
// Contrato `boas/shore-edge-v1`, candidato approved:false.
//
// Correção medida nesta frente: o píer do Cairu em runtime é
// (-267,-304) — a coastline candidata passa a 1,0 m dele (os 144 m da
// frente anterior eram o sinal de Z trocado). A borda autoral do
// cais/contenção entra como fonte complementar/fallback onde a
// coastline OSM falha ou some, sem substituir dado bom. Este núcleo
// aceita essa borda como fonte `shore_edge` (polilinhas runtime XZ
// geradas de dado real por tools/runtime/shore_edge.py) e combina com
// a coastline: vence a margem mais perto, com a fonte declarada no
// resultado/snapshot. Sem borda no dado, cai p/ coastline como antes;
// sem nenhuma das duas, null e o silêncio honesto continua — nenhuma
// margem é inventada nem o alcance audível é inflacionado p/ fingir.
import {
  createCoastlineDistance, espacoCoordenadaDeclarado, extractCoastlineSegments,
} from './distancia-coastline-core.mjs';

export const SHORE_EDGE_SCHEMA = 'boas/shore-edge-v1';

export const CANDIDATE_SHORE_EDGE = Object.freeze({
  schema: SHORE_EDGE_SCHEMA,
  approved: false,
  audibleDistanceM: 90,
  // Empate prático: borda do cais até isto além da coastline ainda
  // vence, porque é a estrutura que o jogador vê encostando na água.
  preferShoreEdgeWithinM: 2,
});

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

export function validateShoreEdge(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return { ok: false, errors: ['documento ausente'] };
  if (doc.schema !== undefined && doc.schema !== SHORE_EDGE_SCHEMA) {
    errors.push(`schema esperado ${SHORE_EDGE_SCHEMA}`);
  }
  if (doc.approved !== undefined && typeof doc.approved !== 'boolean') {
    errors.push('approved deve ser boolean');
  }
  // Tetos de sanidade (mesma régua da espuma): sem eles, dado absurdo
  // passava no gate — preferShoreEdgeWithinM gigante fazia a borda a
  // quilômetros vencer a coastline a 1 m (silêncio encostado na água)
  // e audibleDistanceM gigante declarava audível a margem inalcançável.
  // Preferência é desempate prático (candidato 2 m), não alcance.
  if (doc.audibleDistanceM !== undefined
    && (!finite(doc.audibleDistanceM) || doc.audibleDistanceM <= 0
      || doc.audibleDistanceM > 500)) {
    errors.push('audibleDistanceM deve ser (0, 500]');
  }
  if (doc.preferShoreEdgeWithinM !== undefined
    && (!finite(doc.preferShoreEdgeWithinM) || doc.preferShoreEdgeWithinM < 0
      || doc.preferShoreEdgeWithinM > 10)) {
    errors.push('preferShoreEdgeWithinM deve ser 0..10');
  }
  return { ok: errors.length === 0, errors };
}

// Onde a borda do cais mora nos documentos, em ordem de preferência.
const SHORE_SOURCES = [
  ['shore_edge', (d) => d?.shore_edge ?? d?.shoreEdge],
  ['city.shore_edge', (d) => d?.city?.shore_edge ?? d?.city?.shoreEdge],
  ['city.cais', (d) => d?.city?.cais ?? d?.city?.quay],
  ['polylines', (d) => (d?.schema === SHORE_EDGE_SCHEMA ? d?.polylines : null)],
  ['lines', (d) => (d?.schema === SHORE_EDGE_SCHEMA ? d?.lines : null)],
  ['segments', (d) => (d?.schema === SHORE_EDGE_SCHEMA ? d?.segments : null)],
];

// Extrai as polilinhas da borda já em runtime XZ. Documento gerado
// (boas/shore-edge-v1) declara coordinate_space:'runtime_xz'; fundação
// blender_world_meters converte (x,-y). Devolve também a proveniência
// declarada (source/approved do documento) p/ o snapshot não fingir.
//
// Fonte preferida só vence se gerar segmento: nó presente mas vazio/
// inválido ({}, 'lixo', array de pontos ilegíveis/absurdos) sombreava
// a fonte complementar válida seguinte e a margem sumia (silêncio
// encostado no cais) mesmo com dado bom no mesmo documento — mesma
// régua do extractCoastlineSegments. Nó objeto com polylines/lines/
// segments (documento gerado aninhado em shore_edge) é desembrulhado,
// com espaço/proveniência dele quando declarados.
// Mesma régua única da coastline: substring solta espelhava borda
// runtime que menciona Blender no texto e String(null-proto) lançava.
const espacoDeclarado = (node) => espacoCoordenadaDeclarado(node);

function candidatoBorda(node) {
  if (Array.isArray(node)) return { input: node, meta: null };
  if (!node || typeof node !== 'object') return null;
  for (const key of ['polylines', 'lines', 'segments']) {
    if (Array.isArray(node[key])) return { input: node[key], meta: node };
  }
  // {points|coordinates|...}/GeoJSON: o coletor da coastline lê.
  return { input: [node], meta: node };
}

export function extractShoreEdge(doc) {
  if (!doc || typeof doc !== 'object') {
    return { polylines: null, source: null, coordinateSpace: 'runtime', declared: null };
  }
  const coordinateSpace = espacoDeclarado(doc) ?? 'runtime';
  for (const [name, pick] of SHORE_SOURCES) {
    const node = pick(doc);
    if (!node) continue;
    const candidato = candidatoBorda(node);
    if (!candidato) continue;
    const space = espacoDeclarado(candidato.meta) ?? coordinateSpace;
    const { segments } = extractCoastlineSegments(candidato.input, {
      coordinateSpace: space,
    });
    if (!segments.length) continue;
    const meta = candidato.meta;
    return {
      polylines: candidato.input,
      source: name,
      coordinateSpace: space,
      declared: {
        schema: meta?.schema ?? doc.schema ?? null,
        approved: meta?.approved ?? doc.approved ?? null,
        provenance: meta?.source ?? meta?.provenance
          ?? doc.source ?? doc.provenance ?? null,
      },
    };
  }
  return { polylines: null, source: null, coordinateSpace, declared: null };
}

// Campo de margem combinado: distanceAt(x,z,{cameraForward}) devolve o
// contrato que updateAudio já consome {distanceM,bearingRad} + source
// ('shore-edge'|'coastline'), as duas distâncias medidas e nearest.
// Injetado continua vencendo no runtime; aqui só dado real decide.
export function createShoreMargin(entrada) {
  const {
    coastlineDoc = null,
    shoreEdgeDoc = null,
    config = CANDIDATE_SHORE_EDGE,
  } = entrada ?? {};
  // Config parcial: campo undefined é ausente p/ o validador, mas o
  // spread cru o gravava por cima do candidato — preferShoreEdgeWithinM
  // undefined fazia coast+undefined=NaN e a borda a 1 m perdia p/ a
  // coastline a 9 m (distância/pan da margem errados). Só campo
  // definido sobrescreve o padrão declarado.
  const cfg = validateShoreEdge(config).ok
    ? {
      ...CANDIDATE_SHORE_EDGE,
      ...(config.audibleDistanceM !== undefined
        ? { audibleDistanceM: config.audibleDistanceM } : null),
      ...(config.preferShoreEdgeWithinM !== undefined
        ? { preferShoreEdgeWithinM: config.preferShoreEdgeWithinM } : null),
    }
    : CANDIDATE_SHORE_EDGE;
  const fieldConfig = {
    schema: 'boas/coastline-distance-v1',
    approved: false,
    audibleDistanceM: cfg.audibleDistanceM,
  };
  const coastline = createCoastlineDistance(coastlineDoc, { config: fieldConfig });
  const extracted = extractShoreEdge(shoreEdgeDoc);
  const shoreEdge = extracted.polylines
    ? createCoastlineDistance(extracted.polylines, {
      coordinateSpace: extracted.coordinateSpace,
      config: fieldConfig,
    })
    : createCoastlineDistance(null, { config: fieldConfig });
  let last = null;

  function distanceAt(x, z, opcoes) {
    const { cameraForward = null } = opcoes ?? {};
    const shore = shoreEdge.ok ? shoreEdge.distanceAt(x, z, { cameraForward }) : null;
    const coast = coastline.ok ? coastline.distanceAt(x, z, { cameraForward }) : null;
    if (!shore && !coast) { last = null; return null; }
    const useShore = shore && (!coast
      || shore.distanceM <= coast.distanceM + cfg.preferShoreEdgeWithinM);
    const chosen = useShore ? shore : coast;
    last = {
      ...chosen,
      source: useShore ? 'shore-edge' : 'coastline',
      shoreEdgeDistanceM: shore?.distanceM ?? null,
      coastlineDistanceM: coast?.distanceM ?? null,
    };
    return last;
  }

  return {
    ok: shoreEdge.ok || coastline.ok,
    approved: false,
    schema: SHORE_EDGE_SCHEMA,
    coastline,
    shoreEdge,
    shoreEdgeSource: extracted.source,
    declared: extracted.declared,
    distanceAt,
    get snapshot() {
      return {
        ok: shoreEdge.ok || coastline.ok,
        approved: false,
        source: last?.source ?? null,
        distanceM: last?.distanceM ?? null,
        bearingRad: last?.bearingRad ?? null,
        nearest: last?.nearest ?? null,
        audible: last?.audible ?? null,
        shoreEdge: {
          ...shoreEdge.snapshot,
          source: extracted.source,
          declared: extracted.declared,
        },
        coastline: coastline.snapshot,
      };
    },
  };
}
