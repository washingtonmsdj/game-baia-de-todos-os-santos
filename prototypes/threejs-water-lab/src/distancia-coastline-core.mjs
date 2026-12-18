// Bay of All Saints — distância até a coastline (núcleo engine-neutro).
// Contrato `boas/coastline-distance-v1`, candidato approved:false.
//
// Fecha o pendente do som ambiente: a pé, `waterDistanceAt` não existia,
// então a margem era silêncio declarado. Este núcleo mede distância e
// rumo até o segmento de coastline mais próximo a partir de DADO já
// exportado (foundation_runtime.json city.coastline, polígono de água
// boas/water-polygon-v1 ou GeoJSON) — sem coastline no dado, devolve
// null e o silêncio honesto continua; nenhuma margem é inventada.
//
// Convenções (contrato do projeto): Blender X,Y,Z -> runtime X,Z,-Y.
// Foundation declara blender_world_meters: ponto [x,y] vira runtime
// (x,-y). Documento runtime/GeoJSON já em XZ: [x,z] direto. O espaço
// é detectado da declaração do documento ou passado explicitamente;
// ponto {x,z} é runtime, {x,y} segue o espaço declarado.
//
// Distância é SEM sinal: sem orientação de polígono confiável não se
// afirma lado terra/água aqui (quem sabe é isWaterAt/terrain.js).
// bearingRad é relativo ao forward da câmera (0 = frente, + = direita,
// é o que o pan do som consome); sem forward, bearingRad=null e só o
// worldBearingRad (atan2(dx,dz) p/ o ponto mais próximo) é afirmado.

export const COASTLINE_DISTANCE_SCHEMA = 'boas/coastline-distance-v1';

export const CANDIDATE_COASTLINE_DISTANCE = Object.freeze({
  schema: COASTLINE_DISTANCE_SCHEMA,
  approved: false,
  // Acima disto o som já não ouve (audibleDistanceM=90); a medida
  // continua exata, só o snapshot declara fora do alcance audível.
  audibleDistanceM: 90,
});

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// Fotografia protegida, campo a campo e uma única vez (mesma régua
// dos núcleos irmãos): getter hostil em schema/config/cameraForward
// lançava o erro cru no boot/update do som, e config mutante
// validava audibleDistanceM são e depois declarava audível margem
// a 5 km — o conferido não era o usado. Ilegível vale ausente.
const lerCosta = (obj, campo) => {
  try { return obj?.[campo]; } catch { return undefined; }
};
const ehListaCosta = (v) => {
  try { return Array.isArray(v); } catch { return false; }
};
const fotografarConfigCosta = (doc) => ({
  schema: lerCosta(doc, 'schema'),
  approved: lerCosta(doc, 'approved'),
  audibleDistanceM: lerCosta(doc, 'audibleDistanceM'),
});

export function validateCoastlineDistance(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return { ok: false, errors: ['documento ausente'] };
  const foto = fotografarConfigCosta(doc);
  if (foto.schema !== COASTLINE_DISTANCE_SCHEMA) errors.push(`schema esperado ${COASTLINE_DISTANCE_SCHEMA}`);
  if (typeof foto.approved !== 'boolean') errors.push('approved deve ser boolean');
  // Mesmo teto do som/borda (candidato 90 m): alcance absurdo do dado
  // declarava audível margem a quilômetros no snapshot.
  if (!finite(foto.audibleDistanceM) || foto.audibleDistanceM <= 0
    || foto.audibleDistanceM > 500) errors.push('audibleDistanceM deve ser (0, 500]');
  return { ok: errors.length === 0, errors };
}

// Classificador único do espaço declarado (SSOT, reusado pela borda
// do cais): só texto de verdade, ancorado no início. Substring solta
// espelhava a margem — declaração runtime real do repo ("runtime X,
// Y altura, Z = -Y Blender (metros)") contém 'blender' e caía em
// blender, convertendo (x,-y) dado já em XZ; objeto coagido via
// toString inventava o espaço e null-proto lançava no String(...)
// derrubando a criação do campo. Vocabulário real: blender_* é
// Blender; runtime*/three*/'X,Z,-Y' é runtime; resto é não-declarado
// (null) e quem chama cai na heurística/padrão declarado dele.
export function espacoCoordenadaDeclarado(doc) {
  const declared = lerCosta(doc, 'coordinate_space')
    ?? lerCosta(doc, 'coordinateSpace') ?? lerCosta(doc, 'space');
  if (typeof declared !== 'string') return null;
  const s = declared.trim().toLowerCase();
  if (/^blender(?=$|[^a-z])/.test(s)) return 'blender';
  if (/^(runtime|three)(?=$|[^a-z])/.test(s) || /^threejs(?=$|[^a-z])/.test(s)
    || /^x\s*,\s*z\s*,\s*-y(?=$|[^a-z])/.test(s)) return 'runtime';
  return null;
}

function detectSpace(doc, explicit) {
  if (explicit === 'blender' || explicit === 'runtime') return explicit;
  const declared = espacoCoordenadaDeclarado(doc);
  if (declared) return declared;
  // water-polygon-v1 já sai convertido p/ runtime (X,-Y) no export.
  if (lerCosta(doc, 'schema') === 'boas/water-polygon-v1') return 'runtime';
  // Foundation do projeto é blender_world_meters mesmo sem ler o campo.
  const city = lerCosta(doc, 'city');
  if (city && (lerCosta(city, 'coastline') || lerCosta(city, 'waterfront'))) return 'blender';
  return 'runtime';
}

// Teto de sanidade da coordenada (cidade inteira + baía cabem com
// folga a partir da origem do MVP): ponto finito absurdo do dado
// (1e308) passava na extração, inventava segmento até o infinito e
// envenenava os bounds do campo-costa assado a partir destes
// segmentos (texel de ~2e305 m, margem a 2 m lendo shoreDist/depth
// nos tetos — soft edge/espuma de interseção/caústica desligados
// mesmo com margem válida no mesmo documento). Ponto absurdo é
// pulado como ponto ilegível; a polilinha válida segue.
const COORD_MAX_M = 50000;
const coordOk = (v) => finite(v) && Math.abs(v) <= COORD_MAX_M;

// Um ponto qualquer -> {x,z} runtime, ou null se não-finito/ilegível.
function toRuntimePoint(p, space) {
  // Fotografia campo a campo, uma leitura por campo: ponto hostil
  // dentro da polilinha lançava o erro cru e derrubava a criação
  // do campo; ilegível vale ponto inválido (quebra o trecho).
  if (ehListaCosta(p)) {
    const a = lerCosta(p, 0);
    const b = lerCosta(p, 1);
    if (!coordOk(a) || !coordOk(b)) return null;
    return space === 'blender' ? { x: a, z: -b } : { x: a, z: b };
  }
  if (p && typeof p === 'object') {
    const x = lerCosta(p, 'x');
    const z = lerCosta(p, 'z');
    if (coordOk(x) && coordOk(z)) return { x, z };
    const y = lerCosta(p, 'y');
    if (coordOk(x) && coordOk(y)) {
      return space === 'blender' ? { x, z: -y } : { x, z: y };
    }
  }
  return null;
}

const isPointLike = (v) => {
  if (ehListaCosta(v)) return finite(lerCosta(v, 0)) && finite(lerCosta(v, 1));
  if (!v || typeof v !== 'object') return false;
  return finite(lerCosta(v, 'x'))
    && (finite(lerCosta(v, 'y')) || finite(lerCosta(v, 'z')));
};

// Coleta polilinhas de um nó qualquer: lista de pontos, lista de
// polilinhas, {points|coordinates|nodes|ring|polygon}, GeoJSON
// LineString/MultiLineString/Polygon/MultiPolygon/Feature(Collection).
// GeoJSON/foundation aninham ~5 níveis; além disto é dado malformado
// (ou hostil) e a recursão estourava a pilha (RangeError) derrubando
// a criação do campo em vez do silêncio declarado sem margem.
const COLLECT_MAX_DEPTH = 64;
// Tetos de sanidade da coleta: coastline densa real fica em ~200 mil
// pontos; lista acima de 1 milhão ou varredura total acima de
// 2 milhões de itens é dado malformado/hostil (lista esparsa com
// length de dezenas de milhões travava a criação do campo) e vale
// sem margem declarada, nunca loop sem teto. Folga p/ cidade maior
// em qualquer tier — teto do dado, não da GPU.
const COLLECT_LIST_MAX = 1_000_000;
const COLLECT_ITEMS_MAX = 2_000_000;

// Fotografia protegida de uma lista: length e itens lidos uma vez
// via lerCosta (getter hostil/proxy revogado vale item ausente);
// length ilegível/absurdo vale lista malformada (null).
function fotografarListaCosta(node, orcamento) {
  const length = lerCosta(node, 'length');
  if (!Number.isSafeInteger(length) || length < 0
    || length > COLLECT_LIST_MAX) return null;
  const itens = [];
  for (let i = 0; i < length; i += 1) {
    if (orcamento.restante <= 0) return null;
    orcamento.restante -= 1;
    itens.push(lerCosta(node, i));
  }
  return itens;
}

function collectPolylines(node, out, closedHint = false, depth = 0,
  orcamento = { restante: COLLECT_ITEMS_MAX }) {
  if (!node || depth > COLLECT_MAX_DEPTH || orcamento.restante <= 0) return;
  // Orçamento também por nó, não só por item de lista, e mesmo nó
  // só coleta uma vez por closedHint: objeto cíclico/ramificado
  // sem lista (points/coordinates apontando p/ si mesmo ou p/ o
  // mesmo filho) não consumia nada e a recursão explodia
  // exponencial apesar do teto de profundidade (sonda: >3 s sem
  // retornar; DAG com margem válida duplicava 222 mil segmentos).
  // Mesmo nó referenciado de novo é o mesmo dado, não outra
  // margem — documento JSON (árvore) não muda; closedHint entra
  // na chave p/ o mesmo anel aberto/fechado seguir distinto.
  orcamento.restante -= 1;
  if (typeof node === 'object') {
    orcamento.visitados ??= new WeakMap();
    let vistos = orcamento.visitados.get(node);
    if (!vistos) { vistos = new Set(); orcamento.visitados.set(node, vistos); }
    if (vistos.has(closedHint)) return;
    vistos.add(closedHint);
  }
  if (ehListaCosta(node)) {
    const itens = fotografarListaCosta(node, orcamento);
    if (!itens) return;
    // Lista de pontos (aceita ponto inválido no meio: ele é pulado na
    // construção, não derruba a polilinha) vs lista de polilinhas.
    const hasPoint = itens.some(isPointLike);
    const hasNestedLine = itens.some((v) => {
      if (!ehListaCosta(v)) return false;
      const filhos = fotografarListaCosta(v, orcamento);
      return filhos !== null && filhos.some(isPointLike);
    });
    if (hasPoint && !hasNestedLine) {
      out.push({ points: itens, closed: closedHint });
    } else {
      for (const child of itens) {
        collectPolylines(child, out, closedHint, depth + 1, orcamento);
      }
    }
    return;
  }
  if (typeof node !== 'object') return;
  // Nó GeoJSON/objeto fotografado campo a campo: type/coordinates/
  // points/segments hostis valem ausentes, sem lançar no boot.
  const type = lerCosta(node, 'type');
  if (type === 'LineString' || type === 'MultiLineString') {
    return collectPolylines(lerCosta(node, 'coordinates'), out, false, depth + 1, orcamento);
  }
  if (type === 'Polygon' || type === 'MultiPolygon') {
    return collectPolylines(lerCosta(node, 'coordinates'), out, true, depth + 1, orcamento);
  }
  if (type === 'Feature') {
    return collectPolylines(lerCosta(node, 'geometry'), out, closedHint, depth + 1, orcamento);
  }
  if (type === 'FeatureCollection') {
    return collectPolylines(lerCosta(node, 'features'), out, closedHint, depth + 1, orcamento);
  }
  const closed = closedHint || lerCosta(node, 'closed') === true
    || lerCosta(node, 'ring') === true;
  for (const key of ['points', 'coordinates', 'nodes', 'ring', 'polygon', 'polyline', 'line']) {
    const filho = lerCosta(node, key);
    if (filho) collectPolylines(filho, out, closed, depth + 1, orcamento);
  }
  const segments = lerCosta(node, 'segments');
  if (ehListaCosta(segments)) {
    const itens = fotografarListaCosta(segments, orcamento);
    if (!itens) return;
    for (const s of itens) {
      if (ehListaCosta(s)) {
        const length = lerCosta(s, 'length');
        if (Number.isSafeInteger(length) && length >= 2) {
          out.push({ points: [lerCosta(s, 0), lerCosta(s, 1)], closed: false });
        }
      } else if (s && typeof s === 'object') {
        const a = lerCosta(s, 'a');
        const from = lerCosta(s, 'from');
        const b = lerCosta(s, 'b');
        const to = lerCosta(s, 'to');
        if ((a || from) && (b || to)) {
          out.push({ points: [a ?? from, b ?? to], closed: false });
        }
      }
    }
  }
}

// Onde a coastline mora nos documentos reais do projeto, em ordem de
// preferência. `source` nomeia a origem p/ o snapshot não fingir dado.
const SOURCES = [
  ['city.coastline', (d) => d?.city?.coastline],
  ['coastline', (d) => d?.coastline],
  ['water.coastline', (d) => d?.water?.coastline],
  ['water_polygons', (d) => d?.water_polygons ?? d?.waterPolygons],
  ['polygons', (d) => d?.polygons],
  ['city.waterfront', (d) => d?.city?.waterfront],
  ['geometry', (d) => (d?.type ? d : null)],
];

export function extractCoastlineSegments(doc, opcoes) {
  const coordinateSpace = lerCosta(opcoes, 'coordinateSpace') ?? null;
  const space = detectSpace(doc, coordinateSpace);
  // Entrada direta: lista de segmentos/polilinhas já em runtime.
  if (ehListaCosta(doc)) {
    const lines = [];
    collectPolylines(doc, lines, false);
    return buildSegments(lines, space, 'direct');
  }
  for (const [name, pick] of SOURCES) {
    // Fonte ilegível (getter hostil no documento) vale fonte ausente
    // e a próxima preferência ainda pode declarar a margem.
    let node;
    try { node = pick(doc); } catch { node = null; }
    if (!node) continue;
    const lines = [];
    collectPolylines(node, lines, name.includes('polygon'));
    const built = buildSegments(lines, space, name);
    if (built.segments.length) return built;
  }
  return { segments: [], source: null, coordinateSpace: space, skipped: 0, polylines: 0 };
}

function buildSegments(lines, space, source) {
  const segments = [];
  let skipped = 0;
  for (const { points, closed } of lines) {
    // Ponto ilegível QUEBRA a polilinha: só pular ligava os vizinhos
    // válidos com um segmento inventado atravessando a lacuna do
    // dado (margem onde a coastline não declara nada — som, campo-
    // costa e espuma liam essa ponte como margem real). Duplicado
    // válido não quebra: é o mesmo ponto, sem lacuna.
    const trechos = [];
    let pts = [];
    let quebrou = false;
    for (const raw of points) {
      const p = toRuntimePoint(raw, space);
      if (!p) {
        skipped += 1;
        quebrou = true;
        if (pts.length) { trechos.push(pts); pts = []; }
        continue;
      }
      const last = pts[pts.length - 1];
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < 1e-9) { skipped += 1; continue; }
      pts.push(p);
    }
    if (pts.length) trechos.push(pts);
    for (const trecho of trechos) {
      for (let i = 0; i + 1 < trecho.length; i += 1) {
        segments.push({
          ax: trecho[i].x, az: trecho[i].z,
          bx: trecho[i + 1].x, bz: trecho[i + 1].z,
        });
      }
    }
    // Fechar o anel só sem lacuna: com ponto ilegível no meio, o
    // fechamento ligaria as pontas por cima do trecho que falta.
    const anel = trechos.length === 1 ? trechos[0] : [];
    if (closed && !quebrou && anel.length > 2) {
      const a = anel[anel.length - 1];
      const b = anel[0];
      if (Math.hypot(b.x - a.x, b.z - a.z) >= 1e-9) {
        segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
      }
    }
  }
  return { segments, source, coordinateSpace: space, skipped, polylines: lines.length };
}

// --- BVH de segmentos: nearest exato sem varrer a coastline toda ---
function buildBvh(segments) {
  const items = segments.map((s, index) => ({
    index,
    minX: Math.min(s.ax, s.bx), maxX: Math.max(s.ax, s.bx),
    minZ: Math.min(s.az, s.bz), maxZ: Math.max(s.az, s.bz),
    cx: (s.ax + s.bx) / 2, cz: (s.az + s.bz) / 2,
  }));
  const build = (list) => {
    // Bounds por laço, sem spread: Math.min(...lista) com coastline
    // densa (~150 mil segmentos) estourava o limite de argumentos
    // (RangeError) e derrubava a criação do campo no boot da água.
    const node = {
      minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity,
      left: null, right: null, items: null,
    };
    for (const i of list) {
      if (i.minX < node.minX) node.minX = i.minX;
      if (i.maxX > node.maxX) node.maxX = i.maxX;
      if (i.minZ < node.minZ) node.minZ = i.minZ;
      if (i.maxZ > node.maxZ) node.maxZ = i.maxZ;
    }
    if (list.length <= 8) { node.items = list; return node; }
    const axis = (node.maxX - node.minX) >= (node.maxZ - node.minZ) ? 'cx' : 'cz';
    const sorted = [...list].sort((a, b) => a[axis] - b[axis]);
    const mid = sorted.length >> 1;
    node.left = build(sorted.slice(0, mid));
    node.right = build(sorted.slice(mid));
    return node;
  };
  return items.length ? build(items) : null;
}

function boxDist2(node, x, z) {
  const dx = x < node.minX ? node.minX - x : x > node.maxX ? x - node.maxX : 0;
  const dz = z < node.minZ ? node.minZ - z : z > node.maxZ ? z - node.maxZ : 0;
  return dx * dx + dz * dz;
}

function segmentNearest(s, x, z) {
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - s.ax) * dx + (z - s.az) * dz) / len2)) : 0;
  const nx = s.ax + dx * t;
  const nz = s.az + dz * t;
  return { t, nx, nz, dist2: (x - nx) ** 2 + (z - nz) ** 2 };
}

// Campo de distância pronto p/ o runtime: distanceAt(x,z,{cameraForward})
// devolve o contrato que updateAudio já consome {distanceM,bearingRad}
// + nearest/segmentIndex p/ snapshot e smoke. Sem dado: ok=false e
// distanceAt=null sempre (silêncio declarado, nunca margem inventada).
export function createCoastlineDistance(doc, opcoes) {
  const coordinateSpace = lerCosta(opcoes, 'coordinateSpace') ?? null;
  const configCru = lerCosta(opcoes, 'config');
  const config = configCru === undefined
    ? CANDIDATE_COASTLINE_DISTANCE : configCru;
  // Alcance fotografado uma única vez: o audibleDistanceM conferido
  // é o usado em toda consulta (mutante não reabre o teto depois).
  const fotoConfig = fotografarConfigCosta(config);
  const audibleDistanceM = validateCoastlineDistance(fotoConfig).ok
    ? fotoConfig.audibleDistanceM
    : CANDIDATE_COASTLINE_DISTANCE.audibleDistanceM;
  const { segments, source, coordinateSpace: space, skipped, polylines } =
    extractCoastlineSegments(doc, { coordinateSpace });
  const root = buildBvh(segments);
  // Segmentos/bounds publicados congelados: eram as referências
  // internas que distanceAt lê via BVH — mutar coordenada movia a
  // margem sem dado novo (30 -> 9970 m) e truncar a lista derrubava
  // distanceAt no update do som. Consumidor só lê (spread/campo).
  for (const s of segments) Object.freeze(s);
  Object.freeze(segments);
  const bounds = root
    ? Object.freeze({
      minX: root.minX, maxX: root.maxX, minZ: root.minZ, maxZ: root.maxZ,
    })
    : null;
  let last = null;

  function distanceAt(x, z, opcoes) {
    const cameraForward = lerCosta(opcoes, 'cameraForward') ?? null;
    // Mesma régua dos pontos do dado: consulta finita absurda
    // (1e308) transbordava dist2 p/ Infinity e o snapshot declarava
    // distanceM Infinity com bearing inventado, em vez do silêncio
    // declarado (null) da consulta inválida.
    if (!root || !coordOk(x) || !coordOk(z)) { last = null; return null; }
    let best = null;
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      if (best && boxDist2(node, x, z) > best.dist2) continue;
      if (node.items) {
        for (const item of node.items) {
          const hit = segmentNearest(segments[item.index], x, z);
          if (!best || hit.dist2 < best.dist2) best = { ...hit, segmentIndex: item.index };
        }
      } else {
        // Filho mais perto primeiro: poda mais cedo.
        const dl = boxDist2(node.left, x, z);
        const dr = boxDist2(node.right, x, z);
        if (dl <= dr) { stack.push(node.right, node.left); } else { stack.push(node.left, node.right); }
      }
    }
    const distanceM = Math.sqrt(best.dist2);
    const dx = best.nx - x;
    const dz = best.nz - z;
    let bearingRad = null;
    // Forward fotografado campo a campo: hostil vale sem forward
    // provado (bearing null, distância segue), nunca lançamento
    // no update do som.
    const ehArrayForward = ehListaCosta(cameraForward);
    const fx = ehArrayForward
      ? lerCosta(cameraForward, 0) : lerCosta(cameraForward, 'x');
    const fz = ehArrayForward
      ? lerCosta(cameraForward, 1) : lerCosta(cameraForward, 'z');
    if (finite(fx) && finite(fz) && distanceM > 1e-9) {
      // Normalização escalada pelo maior componente: forward
      // diagonal finito absurdo ([1.5e308,1.5e308]) transbordava o
      // hypot p/ Infinity, ux/uz zeravam e o bearing colapsava p/ 0
      // (margem "à frente", pan no centro) em vez do rumo real.
      const escala = Math.max(Math.abs(fx), Math.abs(fz));
      const sx = escala > 0 ? fx / escala : 0;
      const sz = escala > 0 ? fz / escala : 0;
      const norma = Math.hypot(sx, sz);
      if (escala * norma > 1e-9) {
        const ux = sx / norma;
        const uz = sz / norma;
        // right = forward × up em XZ = (-fz, fx); pan>0 = margem à direita.
        const sin = (dx * -uz + dz * ux) / distanceM;
        const cos = (dx * ux + dz * uz) / distanceM;
        bearingRad = Math.atan2(sin, cos);
      }
    }
    last = {
      distanceM,
      bearingRad,
      worldBearingRad: distanceM > 1e-9 ? Math.atan2(dx, dz) : null,
      nearest: { x: best.nx, z: best.nz },
      segmentIndex: best.segmentIndex,
      segmentT: best.t,
      audible: distanceM <= audibleDistanceM,
    };
    // Cópia na saída: devolver o `last` interno deixava o chamador
    // mutar distanceM/nearest e falsificar o snapshot declarado
    // sem consulta nova (vazamento por referência).
    return { ...last, nearest: { ...last.nearest } };
  }

  return {
    ok: segments.length > 0,
    approved: false,
    schema: COASTLINE_DISTANCE_SCHEMA,
    source,
    coordinateSpace: space,
    segmentCount: segments.length,
    polylineCount: polylines,
    skipped,
    bounds,
    segments,
    distanceAt,
    get snapshot() {
      return {
        ok: segments.length > 0,
        approved: false,
        source,
        coordinateSpace: space,
        segments: segments.length,
        distanceM: last?.distanceM ?? null,
        bearingRad: last?.bearingRad ?? null,
        nearest: last ? { ...last.nearest } : null,
        audible: last?.audible ?? null,
      };
    },
  };
}
