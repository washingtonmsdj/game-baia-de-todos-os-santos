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

// Vocabulário só leitura: Set exportado mutável deixava importador
// apagar 'ground-cell' e somar 'visual-cell' — readiness declarava
// groundReady com só o visual carregado e o chão real virava visual
// (Object.freeze não trava add/delete de Set). Lista pública
// congelada; quem decide é o Set privado. Mesma régua de
// LATERAL_ROLES (lateralCollision.js).
export const GROUND_ROLES = Object.freeze(['ground-cell', 'ground-core']);
const ROLES_CHAO = new Set(GROUND_ROLES);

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

// Leitura protegida, uma única vez por campo: getter que lança em
// role/always_loaded/id/bounds derrubava o gate que existe p/
// reprovar nomeado, e getter mutante validava um valor e publicava
// outro (id 'a' conferido, 'b' exigido; bounds 0 validado, 100 km
// calculado). Fotografia do setor manda em toda a decisão.
const ILEGIVEL = Symbol('campo-ilegivel');
const lerCampo = (obj, campo) => {
  try { return obj?.[campo]; } catch { return ILEGIVEL; }
};

export function isGroundSector(entry) {
  return ROLES_CHAO.has(lerCampo(entry, 'role'));
}

// Residente só com booleano de verdade: always_loaded:'false' (string
// do manifesto) é truthy e fazia setor visual distante virar residente
// exigido em todo ponto — readiness nunca pronta, prioridade de
// residente e cidade desejando/nunca descarregando o setor. Mesma
// régua estrita do validador Python (always is True/False). SSOT p/
// gate e StreamingCity.
export function isResidentSector(entry) {
  return lerCampo(entry, 'always_loaded') === true;
}

// Posicao aceita nos dois formatos que o runtime usa: {x,z} (camera,
// Vector3) e array [x,y,z] (player.feet). Sem normalizar, o snapshot
// passava player.feet (array) e o gate lia position.x/.z = undefined,
// declarando no-ground-sector com o chao carregado (medido no perfil
// de draw calls: groundReady=false com 11/50 e as 4 ground-cells
// desejadas residentes). Invalida retorna null, nunca chuta origem.
export function normalizePositionXZ(position) {
  // Leitura protegida, uma única vez por coordenada: getter que lança
  // derrubava gate/restore em vez de declarar posição inválida, e
  // getter mutante validava uma coordenada e devolvia outra (ex.:
  // valida 0, publica 1e308 fora do teto de sanidade).
  try {
    if (Array.isArray(position)) {
      const [x, , z] = position;
      return coordValida(x) && coordValida(z) ? { x, z } : null;
    }
    if (position && typeof position === 'object') {
      const x = position.x, z = position.z;
      return coordValida(x) && coordValida(z) ? { x, z } : null;
    }
  } catch { /* ilegível vale posição inválida, nunca lança */ }
  return null;
}

// Fotografia dos bounds: cada coordenada lida uma única vez e
// protegida — ilegível vale sem bounds (distância infinita), nunca
// lança nem troca o valor entre validar e calcular.
function fotografarBoundsXZ(bounds) {
  try {
    if (!Array.isArray(bounds)) return null;
    const min = bounds[0], max = bounds[1];
    if (!Array.isArray(min) || !Array.isArray(max)) return null;
    const foto = [min[0], min[2], max[0], max[2]];
    // Bounds invertidos/NaN/absurdos: distancia 0 falsa declararia
    // chao presente (absurdo = setor contendo o mapa inteiro).
    if (!foto.every(coordValida) || foto[0] > foto[2] || foto[1] > foto[3]) return null;
    return foto;
  } catch { return null; }
}

const distanciaFotoXZ = (pos, foto) => {
  if (!pos || !foto) return Infinity;
  const dx = Math.max(foto[0] - pos.x, 0, pos.x - foto[2]);
  const dz = Math.max(foto[1] - pos.z, 0, pos.z - foto[3]);
  return Math.hypot(dx, dz);
};

export function distanceToBoundsXZ(position, bounds) {
  return distanciaFotoXZ(normalizePositionXZ(position), fotografarBoundsXZ(bounds));
}

// Fotografia única do setor p/ gate/prioridade/ordenação: id, role,
// always_loaded e bounds lidos uma vez; campo ilegível vale ausente
// (id inválido reprova fail-closed, role ilegível não é chão).
function fotografarSetor(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return {
    id: lerCampo(entry, 'id'),
    chao: ROLES_CHAO.has(lerCampo(entry, 'role')),
    residente: lerCampo(entry, 'always_loaded') === true,
    bounds: fotografarBoundsXZ(lerCampo(entry, 'bounds')),
  };
}

// Teto de sanidade da lista de setores/ids do manifesto: o gate é
// chamado a cada update/snapshot e a lista crua não tinha fronteira
// — Array.isArray fora de try lançava o erro cru com lista revogada
// (o gate que existe p/ reprovar nomeado derrubava quem chama), e
// lista esparsa de milhões iterava buraco a buraco a cada chamada
// (sonda: readinessAt 5M esparsa ~174 ms; sort 1M de buracos gerava
// 1M de entradas em ~947 ms). Acima do teto vale ilegível inteira,
// nunca truncar fingindo manifesto completo. Teto generoso de
// sanidade do dado, não de qualidade: Salvador inteira em setores
// de 256 m fica na casa de 10 mil; cidade maior escala por mais
// setores em qualquer tier (GTX 750 é piso, não teto).
export const SETORES_STREAMING_MAX = 100_000;

// Fotografia da lista inteira, uma leitura por item: revogada/
// acima do teto vale vazia declarada (fail-closed: sem chão
// provado), item ilegível sai sozinho e o são ao lado segue.
function fotografarSetores(sectors) {
  const entradas = [];
  try {
    if (!Array.isArray(sectors) || sectors.length > SETORES_STREAMING_MAX)
      return entradas;
    for (let i = 0; i < sectors.length; i++) {
      let setor;
      try { setor = sectors[i]; } catch { continue; }
      entradas.push({ setor, foto: fotografarSetor(setor) });
    }
  } catch { return []; }
  return entradas;
}

// Conjunto malformado (número/string) não lança nem vira ids de
// caracteres: vazio declarado, prontidão reprova pelo faltante.
// Acima do teto de setores idem: copiar lista esparsa gigante p/
// Set iterava milhões de buracos por chamada do gate.
const asSet = (value) => {
  try {
    if (value instanceof Set)
      return value.size > SETORES_STREAMING_MAX ? new Set() : value;
    if (value instanceof Map)
      return value.size > SETORES_STREAMING_MAX ? new Set()
        : new Set(value.keys());
    return Array.isArray(value) && value.length <= SETORES_STREAMING_MAX
      ? new Set(value) : new Set();
  } catch { return new Set(); } // ilegível vale vazio: reprova pelo faltante
};

// Prioridade de carga: chão sob os pés primeiro, residente depois,
// chão próximo antes de visual sob os pés, resto por distância.
// Sem isto, com concorrência 2, células visuais grandes podiam
// ocupar as vagas e o terreno chegava depois da fachada.
const prioridadeFoto = (foto, pos) => {
  const distance = distanciaFotoXZ(pos, foto?.bounds);
  if (foto?.chao && distance === 0) return 0;
  if (foto?.residente) return 1;
  if (foto?.chao) return 2;
  if (distance === 0) return 3;
  return 4;
};

export function sectorLoadPriority(entry, position) {
  return prioridadeFoto(fotografarSetor(entry), normalizePositionXZ(position));
}

export function compareSectorsForLoad(position) {
  const pos = normalizePositionXZ(position);
  return (a, b) => {
    const fa = fotografarSetor(a), fb = fotografarSetor(b);
    return prioridadeFoto(fa, pos) - prioridadeFoto(fb, pos)
      || distanciaFotoXZ(pos, fa?.bounds) - distanciaFotoXZ(pos, fb?.bounds)
      || String(fa?.id).localeCompare(String(fb?.id));
  };
}

export function sortSectorsForLoad(sectors, position) {
  const pos = normalizePositionXZ(position);
  const lista = fotografarSetores(sectors)
    .map(({ setor, foto }) => ({
      setor, foto, distancia: distanciaFotoXZ(pos, foto?.bounds),
    }));
  // Chaves fotografadas antes de ordenar: getter mutante não inverte
  // a fila relendo id/bounds a cada comparação.
  return lista.sort((a, b) => prioridadeFoto(a.foto, pos) - prioridadeFoto(b.foto, pos)
    || a.distancia - b.distancia
    || String(a.foto?.id).localeCompare(String(b.foto?.id)))
    .map((item) => item.setor);
}

export function readinessAt(sectors, loadedIds, position, opcoes = {}) {
  const loaded = asSet(loadedIds);
  const pending = asSet(lerCampo(opcoes, 'pendingIds'));
  const errors = asSet(lerCampo(opcoes, 'errorIds'));
  const pos = normalizePositionXZ(position);
  const all = fotografarSetores(sectors)
    .map(({ foto }) => foto).filter(Boolean);
  const containing = all.filter((s) => distanciaFotoXZ(pos, s.bounds) === 0);
  const requiredGround = containing.filter((s) => s.chao);
  const requiredResident = all.filter((s) => s.residente);
  const requiredVisual = containing.filter((s) => !s.chao && !s.residente);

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
  const idPublico = (s) => (s.id === ILEGIVEL ? null : s.id);
  const missing = (list) => list
    .filter((s) => idsInvalidos.has(s) || !loaded.has(s.id)).map(idPublico);
  const missingGround = missing(requiredGround);
  const missingResident = missing(requiredResident);
  const missingVisual = missing(requiredVisual);
  const pendingGround = missingGround.filter((id) => pending.has(id));
  const errorGround = missingGround.filter((id) => errors.has(id));

  const groundReady = requiredGround.length > 0 && missingGround.length === 0;
  const residentReady = missingResident.length === 0;
  const visualReady = missingVisual.length === 0;
  const ready = groundReady && residentReady && visualReady;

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
    requiredGround: requiredGround.map(idPublico),
    missingGround,
    pendingGround,
    errorGround,
    requiredResident: requiredResident.map(idPublico),
    missingResident,
    requiredVisual: requiredVisual.map(idPublico),
    missingVisual,
  };
}

export function isReadyAt(sectors, loadedIds, position, opts) {
  return readinessAt(sectors, loadedIds, position, opts).ready;
}
