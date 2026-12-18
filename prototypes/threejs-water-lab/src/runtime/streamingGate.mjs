// Bay of All Saints — gate de prontidão do streaming (núcleo puro).
//
// Depois do fatiamento do terreno, o chão visual não é mais um
// `ground-core` residente: são setores `ground-cell` streamáveis
// (always_loaded=false). Prontidão no ponto do jogador, portanto,
// não pode ser só "residentes carregados" nem "algum setor contendo
// o ponto": precisa exigir explicitamente a(s) ground-cell(s) cujos
// bounds contêm a posição. Bounds de fatias vizinhas se sobrepõem
// ~1 m (triângulo inteiro na célula do centróide), então perto da
// borda duas fatias podem ser exigidas — conservador de propósito.
//
// Sem nenhuma ground-cell contendo o ponto (baía aberta, fora do
// recorte), groundReady=false com reason='no-ground-sector': o gate
// não finge chão onde o manifesto não declara chão. Colisão/suporte
// seguem em surfaces.json integral; este gate é do chão VISUAL do
// loader, para smoke/snapshot não declararem pronto sem terreno.
//
// Engine-neutro: setores são dados do manifesto {id, role,
// always_loaded, bounds:[[minX,minY,minZ],[maxX,maxY,maxZ]]} e os
// conjuntos loaded/pending/errors são ids. Sem three, sem DOM.

export const GROUND_ROLES = new Set(['ground-cell', 'ground-core']);

// Id de setor é texto não-vazio (contrato dos geradores: '0_0').
// Número/booleano/objeto/ausente passavam no gate: loadedIds contendo
// undefined/null/1 casava com o setor sem id válido e readinessAt
// declarava chão pronto sem setor identificável carregado; id
// duplicado idem (uma carga satisfazia dois setores distintos, e as
// chaves de texto colidem 1/'1'). Fonte única p/ gate, controlador
// de setores (reexporta) e manifestos de ruas/costa/cidade.
export const idSetorValido = (id) => typeof id === 'string' && id.length > 0;

// Teto de sanidade de coordenada (mesmos 50 km de setor/coastline/
// rede viária): bounds finitos absurdos (±1e308) passavam e o setor
// "continha" qualquer ponto — readinessAt declarava chão pronto a
// 100 km do setor real, e a cidade carregava o setor em todo lugar.
// Fonte única p/ gate e manifesto da cidade (streamingCity importa).
export const STREAMING_COORD_MAX_M = 50000;
const coordValida = (v) => Number.isFinite(v) && Math.abs(v) <= STREAMING_COORD_MAX_M;

export function isGroundSector(entry) {
  return Boolean(entry && GROUND_ROLES.has(entry.role));
}

// Residente só com booleano de verdade: always_loaded:'false' (string
// do manifesto) é truthy e fazia setor visual distante virar residente
// exigido em todo ponto — readiness nunca pronta, prioridade de
// residente e cidade desejando/nunca descarregando o setor. Mesma
// régua estrita do validador Python (always is True/False). SSOT p/
// gate e StreamingCity.
export function isResidentSector(entry) {
  return entry?.always_loaded === true;
}

// Posicao aceita nos dois formatos que o runtime usa: {x,z} (camera,
// Vector3) e array [x,y,z] (player.feet). Sem normalizar, o snapshot
// passava player.feet (array) e o gate lia position.x/.z = undefined,
// declarando no-ground-sector com o chao carregado (medido no perfil
// de draw calls: groundReady=false com 11/50 e as 4 ground-cells
// desejadas residentes). Invalida retorna null, nunca chuta origem.
export function normalizePositionXZ(position) {
  if (Array.isArray(position)) {
    const [x, , z] = position;
    return coordValida(x) && coordValida(z) ? { x, z } : null;
  }
  if (position && coordValida(position.x) && coordValida(position.z)) {
    return { x: position.x, z: position.z };
  }
  return null;
}

export function distanceToBoundsXZ(position, bounds) {
  const pos = normalizePositionXZ(position);
  if (!pos || !Array.isArray(bounds) || !Array.isArray(bounds[0]) || !Array.isArray(bounds[1])) {
    return Infinity;
  }
  // Bounds invertidos/NaN/absurdos: distancia 0 falsa declararia
  // chao presente (absurdo = setor contendo o mapa inteiro).
  if (![bounds[0][0], bounds[0][2], bounds[1][0], bounds[1][2]].every(coordValida) ||
      bounds[0][0] > bounds[1][0] || bounds[0][2] > bounds[1][2]) return Infinity;
  const dx = Math.max(bounds[0][0] - pos.x, 0, pos.x - bounds[1][0]);
  const dz = Math.max(bounds[0][2] - pos.z, 0, pos.z - bounds[1][2]);
  return Math.hypot(dx, dz);
}

// Conjunto malformado (número/string) não lança nem vira ids de
// caracteres: vazio declarado, prontidão reprova pelo faltante.
const asSet = (value) => (value instanceof Set ? value
  : value instanceof Map ? new Set(value.keys())
  : Array.isArray(value) ? new Set(value) : new Set());

// Prioridade de carga: chão sob os pés primeiro, residente depois,
// chão próximo antes de visual sob os pés, resto por distância.
// Sem isto, com concorrência 2, células visuais grandes podiam
// ocupar as vagas e o terreno chegava depois da fachada.
export function sectorLoadPriority(entry, position) {
  const distance = distanceToBoundsXZ(position, entry?.bounds);
  if (isGroundSector(entry) && distance === 0) return 0;
  if (isResidentSector(entry)) return 1;
  if (isGroundSector(entry)) return 2;
  if (distance === 0) return 3;
  return 4;
}

export function compareSectorsForLoad(position) {
  return (a, b) => sectorLoadPriority(a, position) - sectorLoadPriority(b, position)
    || distanceToBoundsXZ(position, a?.bounds) - distanceToBoundsXZ(position, b?.bounds)
    || String(a?.id).localeCompare(String(b?.id));
}

export function sortSectorsForLoad(sectors, position) {
  return [...(Array.isArray(sectors) ? sectors : [])].sort(compareSectorsForLoad(position));
}

export function readinessAt(sectors, loadedIds, position, { pendingIds, errorIds } = {}) {
  const loaded = asSet(loadedIds);
  const pending = asSet(pendingIds);
  const errors = asSet(errorIds);
  const all = (Array.isArray(sectors) ? sectors : [])
    .filter((s) => s && typeof s === 'object');
  const containing = all.filter((s) => distanceToBoundsXZ(position, s.bounds) === 0);
  const requiredGround = containing.filter(isGroundSector);
  const requiredResident = all.filter(isResidentSector);
  const requiredVisual = containing.filter((s) => !isGroundSector(s) && !isResidentSector(s));

  // Setor exigido com id inválido ou duplicado (em qualquer lugar da
  // lista, mesmo fora do ponto: a carga daquele id pode ser do outro
  // setor) nunca conta como carregado — fail-closed, sem fingir chão.
  const idsVistos = new Map();
  const idsInvalidos = new Set();
  for (const s of all) {
    if (!idSetorValido(s.id)) idsInvalidos.add(s);
    else if (idsVistos.has(s.id)) {
      idsInvalidos.add(s);
      idsInvalidos.add(idsVistos.get(s.id));
    } else idsVistos.set(s.id, s);
  }
  const missing = (list) => list
    .filter((s) => idsInvalidos.has(s) || !loaded.has(s.id)).map((s) => s.id);
  const missingGround = missing(requiredGround);
  const missingResident = missing(requiredResident);
  const missingVisual = missing(requiredVisual);
  const pendingGround = missingGround.filter((id) => pending.has(id));
  const errorGround = missingGround.filter((id) => errors.has(id));

  const groundReady = requiredGround.length > 0 && missingGround.length === 0;
  const residentReady = missingResident.length === 0;
  const visualReady = missingVisual.length === 0;
  const ready = groundReady && residentReady && visualReady;

  const pos = normalizePositionXZ(position);
  let reason = 'ready';
  if (!ready) {
    if (!pos) reason = 'invalid-position';
    else if (requiredGround.length === 0) reason = 'no-ground-sector';
    else if (errorGround.length > 0) reason = 'ground-error';
    else if (pendingGround.length > 0) reason = 'ground-pending';
    else if (missingGround.length > 0) reason = 'ground-missing';
    else if (!residentReady) reason = 'resident-missing';
    else reason = 'visual-missing';
  }

  return {
    position: pos,
    ready,
    groundReady,
    residentReady,
    visualReady,
    reason,
    requiredGround: requiredGround.map((s) => s.id),
    missingGround,
    pendingGround,
    errorGround,
    requiredResident: requiredResident.map((s) => s.id),
    missingResident,
    requiredVisual: requiredVisual.map((s) => s.id),
    missingVisual,
  };
}

export function isReadyAt(sectors, loadedIds, position, opts) {
  return readinessAt(sectors, loadedIds, position, opts).ready;
}
