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
// ehLista (SSOT geometriaQuadCore): Array.isArray cru lança em proxy
// revogado — nó/proveniência revogados derrubavam a extração com
// TypeError e sombreavam o alias válido ao lado, em vez de valerem
// fonte ausente declarada como o getter hostil já valia.
import { ehLista } from './geometriaQuadCore.mjs';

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

// Leitura protegida campo a campo, uma única vez (mesma régua das
// correntes): getter hostil vale ilegível e reprova/ignora nomeado,
// sem derrubar validador/extrator/criador; getter mutante não valida
// um valor e usa outro — a fotografia conferida é a usada.
const ILEGIVEL = Symbol('ilegivel');
const ler = (obj, chave) => {
  try { return obj?.[chave]; } catch { return ILEGIVEL; }
};
const fotografarConfig = (doc) => ({
  schema: ler(doc, 'schema'),
  approved: ler(doc, 'approved'),
  audibleDistanceM: ler(doc, 'audibleDistanceM'),
  preferShoreEdgeWithinM: ler(doc, 'preferShoreEdgeWithinM'),
});

export function validateShoreEdge(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return { ok: false, errors: ['documento ausente'] };
  const foto = fotografarConfig(doc);
  if (foto.schema !== undefined && foto.schema !== SHORE_EDGE_SCHEMA) {
    errors.push(`schema esperado ${SHORE_EDGE_SCHEMA}`);
  }
  if (foto.approved !== undefined && typeof foto.approved !== 'boolean') {
    errors.push('approved deve ser boolean');
  }
  // Tetos de sanidade (mesma régua da espuma): sem eles, dado absurdo
  // passava no gate — preferShoreEdgeWithinM gigante fazia a borda a
  // quilômetros vencer a coastline a 1 m (silêncio encostado na água)
  // e audibleDistanceM gigante declarava audível a margem inalcançável.
  // Preferência é desempate prático (candidato 2 m), não alcance.
  if (foto.audibleDistanceM !== undefined
    && (!finite(foto.audibleDistanceM) || foto.audibleDistanceM <= 0
      || foto.audibleDistanceM > 500)) {
    errors.push('audibleDistanceM deve ser (0, 500]');
  }
  if (foto.preferShoreEdgeWithinM !== undefined
    && (!finite(foto.preferShoreEdgeWithinM) || foto.preferShoreEdgeWithinM < 0
      || foto.preferShoreEdgeWithinM > 10)) {
    errors.push('preferShoreEdgeWithinM deve ser 0..10');
  }
  return { ok: errors.length === 0, errors };
}

// Onde a borda do cais mora nos documentos, em ordem de preferência.
// Cada campo é lido uma vez e protegido: fonte ilegível não sombreia
// a complementar válida seguinte nem derruba a extração.
function fontesBorda(doc) {
  const city = ler(doc, 'city');
  const schema = ler(doc, 'schema');
  const doSchema = (chave) => (schema === SHORE_EDGE_SCHEMA ? ler(doc, chave) : null);
  // Alias é candidato próprio, na mesma preferência e com o mesmo
  // rótulo: shore_edge vazio/hostil com `??` sombreava o shoreEdge
  // válido ao lado (idem city.shoreEdge/quay) e a margem sumia —
  // preferência é entre fontes com segmento, também entre aliases.
  return [
    ['shore_edge', ler(doc, 'shore_edge')],
    ['shore_edge', ler(doc, 'shoreEdge')],
    ['city.shore_edge', ler(city, 'shore_edge')],
    ['city.shore_edge', ler(city, 'shoreEdge')],
    ['city.cais', ler(city, 'cais')],
    ['city.cais', ler(city, 'quay')],
    ['polylines', doSchema('polylines')],
    ['lines', doSchema('lines')],
    ['segments', doSchema('segments')],
  ];
}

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

// `declared` é publicado no snapshot (serializável): valor cru do
// documento quebrava essa promessa — approved:'false' (truthy) lia
// como aprovado, source:123n/circular derrubava JSON.stringify do
// snapshot inteiro e mutar doc.source depois mudava o já extraído.
// Só o declarado com tipo do produtor entra, fotografado uma vez:
// schema texto, approved boolean e proveniência texto/objeto JSON
// seguro (campos lidos protegidos, circular/hostil omitido, tetos
// de profundidade/itens/texto). Inválido vale ausente e o próximo
// candidato (meta -> documento) ainda pode declarar.
const INDECLARADO = Symbol('indeclarado');
function fotografarProveniencia(valor, vistos = new Set(), profundidade = 0) {
  if (typeof valor === 'string') {
    return valor.length <= 2000 ? valor : INDECLARADO;
  }
  if (typeof valor === 'boolean' || valor === null) return valor;
  if (finite(valor)) return valor;
  if (!valor || typeof valor !== 'object' || profundidade >= 4
    || vistos.has(valor)) return INDECLARADO;
  let chaves;
  try {
    chaves = ehLista(valor)
      ? Array.from({ length: Math.min(valor.length, 32) }, (_, i) => i)
      : Object.keys(valor).slice(0, 32);
  } catch { return INDECLARADO; }
  vistos.add(valor);
  const foto = ehLista(valor) ? [] : {};
  for (const chave of chaves) {
    if (chave === '__proto__' || chave === 'constructor'
      || chave === 'prototype') continue;
    const campo = fotografarProveniencia(
      ler(valor, chave), vistos, profundidade + 1);
    if (campo !== INDECLARADO) foto[chave] = campo;
  }
  vistos.delete(valor);
  return Object.freeze(foto);
}
const declaradoTexto = (v) => (typeof v === 'string' && v.length > 0
  && v.length <= 200 ? v : INDECLARADO);
const declaradoBoolean = (v) => (typeof v === 'boolean' ? v : INDECLARADO);
const declaradoProveniencia = (v) => {
  if (typeof v !== 'string' && (!v || typeof v !== 'object'
    || ehLista(v))) return INDECLARADO;
  return fotografarProveniencia(v);
};
function primeiroDeclarado(candidatos, transformar) {
  const lidos = new Map();
  for (const [obj, chave] of candidatos) {
    if (!obj || obj === ILEGIVEL) continue;
    // meta === documento (raiz): campo lido uma única vez.
    if (lidos.get(obj)?.has(chave)) continue;
    if (!lidos.has(obj)) lidos.set(obj, new Set());
    lidos.get(obj).add(chave);
    const valor = transformar(ler(obj, chave));
    if (valor !== INDECLARADO) return valor;
  }
  return null;
}

function candidatosBorda(node) {
  if (ehLista(node)) return [{ input: node, meta: null }];
  if (!node || typeof node !== 'object') return [];
  // Cada chave é candidata própria: polylines vazio/sem segmento
  // sombreava o lines/segments válido do mesmo nó aninhado.
  const candidatos = [];
  for (const key of ['polylines', 'lines', 'segments']) {
    const valor = ler(node, key);
    if (ehLista(valor)) candidatos.push({ input: valor, meta: node });
  }
  if (candidatos.length) return candidatos;
  // {points|coordinates|...}/GeoJSON: o coletor da coastline lê.
  return [{ input: [node], meta: node }];
}

export function extractShoreEdge(doc) {
  if (!doc || typeof doc !== 'object') {
    return { polylines: null, source: null, coordinateSpace: 'runtime', declared: null };
  }
  const coordinateSpace = espacoDeclarado(doc) ?? 'runtime';
  for (const [name, node] of fontesBorda(doc)) {
    if (!node || node === ILEGIVEL) continue;
    for (const candidato of candidatosBorda(node)) {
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
        declared: Object.freeze({
          schema: primeiroDeclarado(
            [[meta, 'schema'], [doc, 'schema']], declaradoTexto),
          approved: primeiroDeclarado(
            [[meta, 'approved'], [doc, 'approved']], declaradoBoolean),
          provenance: primeiroDeclarado(
            [[meta, 'source'], [meta, 'provenance'],
              [doc, 'source'], [doc, 'provenance']],
            declaradoProveniencia),
        }),
      };
    }
  }
  return { polylines: null, source: null, coordinateSpace, declared: null };
}

// Campo de margem combinado: distanceAt(x,z,{cameraForward}) devolve o
// contrato que updateAudio já consome {distanceM,bearingRad} + source
// ('shore-edge'|'coastline'), as duas distâncias medidas e nearest.
// Injetado continua vencendo no runtime; aqui só dado real decide.
export function createShoreMargin(entrada) {
  const docEntrada = (chave) => {
    const valor = ler(entrada, chave);
    return valor === ILEGIVEL ? null : (valor ?? null);
  };
  const coastlineDoc = docEntrada('coastlineDoc');
  const shoreEdgeDoc = docEntrada('shoreEdgeDoc');
  const configBruta = ler(entrada, 'config');
  const config = configBruta === undefined || configBruta === ILEGIVEL
    ? CANDIDATE_SHORE_EDGE : configBruta;
  // Config parcial: campo undefined é ausente p/ o validador, mas o
  // spread cru o gravava por cima do candidato — preferShoreEdgeWithinM
  // undefined fazia coast+undefined=NaN e a borda a 1 m perdia p/ a
  // coastline a 9 m (distância/pan da margem errados). Só campo
  // definido sobrescreve o padrão declarado. A fotografia validada
  // é a usada: getter mutante validava preferência 2 m e entregava
  // 1e308 no uso — borda a ~5 km vencia a coastline a 1 m.
  const foto = (config && typeof config === 'object')
    ? fotografarConfig(config) : null;
  const cfg = foto && validateShoreEdge(foto).ok
    ? {
      ...CANDIDATE_SHORE_EDGE,
      ...(foto.audibleDistanceM !== undefined
        ? { audibleDistanceM: foto.audibleDistanceM } : null),
      ...(foto.preferShoreEdgeWithinM !== undefined
        ? { preferShoreEdgeWithinM: foto.preferShoreEdgeWithinM } : null),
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
    const forward = ler(opcoes, 'cameraForward');
    const cameraForward = forward === ILEGIVEL ? null : (forward ?? null);
    const shore = shoreEdge.ok ? shoreEdge.distanceAt(x, z, { cameraForward }) : null;
    const coast = coastline.ok ? coastline.distanceAt(x, z, { cameraForward }) : null;
    if (!shore && !coast) { last = null; return null; }
    const useShore = shore && (!coast
      || shore.distanceM <= coast.distanceM + cfg.preferShoreEdgeWithinM);
    const chosen = useShore ? shore : coast;
    last = {
      ...chosen,
      // nearest copiado: o objeto da fonte escolhida não vira o
      // estado interno da margem (mutação do chamador falsificava
      // o snapshot sem consulta nova, mesma régua da coastline).
      nearest: chosen.nearest ? { ...chosen.nearest } : null,
      source: useShore ? 'shore-edge' : 'coastline',
      shoreEdgeDistanceM: shore?.distanceM ?? null,
      coastlineDistanceM: coast?.distanceM ?? null,
    };
    return { ...last, nearest: last.nearest ? { ...last.nearest } : null };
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
        nearest: last?.nearest ? { ...last.nearest } : null,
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
