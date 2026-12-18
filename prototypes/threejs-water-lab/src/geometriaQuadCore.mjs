// Bay of All Saints — área de quad/malha p/ validação fail-closed.
// Fonte única da regra "degenerado" das travessias (crossingGeometry),
// do meio-fio (curbCollision), das ruas autorais, da costa e da camada
// lateral: quad/malha com os vértices iguais (ou colineares) passava
// nos validadores e virava peça de área zero — zebra invisível,
// collider sem suporte, setor residente sem chão/visual. Área total
// dos triângulos (0,1,2)+(0,2,3) no quad; soma dos triângulos
// indexados na grade/malha plana. Abaixo de 1e-9 m² é ruído numérico,
// não peça: a menor peça real versionada tem ~0,23 m² (meio-fio),
// ~2,1 m² (travessia) e ~2,29 m² (ruas/costa).
export const AREA_MINIMA_M2 = 1e-9;

// Teto de sanidade de coordenada (mesmos 50 km de coastline/correntes/
// rede viária/cidade): vértice finito absurdo (1e308) passava nos
// validadores de meio-fio/travessia — área Infinity não é degenerada —
// e virava posição Float32 Infinity no visual/colisor.
export const COORD_MAX_M = 50000;
// Laço por índice, não every(): every() pula buraco de array esparso,
// então [0, , 0] passava como ponto válido e quad/grade com vértice
// faltando lançava TypeError no cálculo de área em vez de reprovar
// nomeado nos validadores de travessia/meio-fio.
// Leitura protegida de dado externo (doc de meio-fio/travessia):
// getter hostil/mutante ou proxy revogado lançava o erro cru nos
// validadores e o quad mutante validava um Y e entregava outro ao
// colisor/visual. Campo ilegível vale a sentinela (reprova nomeado
// rio abaixo); a fotografia é lida uma única vez, campo a campo.
export const CAMPO_ILEGIVEL = Symbol('campo-ilegivel');
export function lerCampo(obj, chave) {
  if (!obj || (typeof obj !== 'object' && typeof obj !== 'function'))
    return undefined;
  try { return obj[chave]; } catch { return CAMPO_ILEGIVEL; }
}
export function ehLista(v) {
  try { return Array.isArray(v); } catch { return false; }
}
// Teto de contagem da fotografia (mesma régua das listas irmãs de
// janelas/colisão/coastline): lista esparsa/proxy com length de
// dezenas de milhões travava o boot fotografando buraco a buraco
// (~18 s p/ 50 milhões) em vez de reprovar nomeado. É teto de
// sanidade do dado, não de qualidade: a maior lista real do tema
// tem ~30 mil itens (indices das ruas) e cidade maior escala por
// mais setores no streaming, em qualquer tier — GTX 750 é piso,
// não teto. Acima do teto vale sentinela, nunca truncar em
// silêncio (aprovaria geometria pela metade).
export const LISTA_GEOMETRIA_MAX = 1_000_000;
// Cópia por índice (buraco/hostil vale sentinela); não-lista volta
// como veio p/ o validador reprovar nomeado pelo tipo.
export function itensLista(lista) {
  if (!ehLista(lista)) return lista;
  const n = lerCampo(lista, 'length');
  if (!Number.isInteger(n) || n < 0 || n > LISTA_GEOMETRIA_MAX)
    return CAMPO_ILEGIVEL;
  const copia = new Array(n);
  for (let i = 0; i < n; i++) copia[i] = lerCampo(lista, i);
  return copia;
}
// Pontos [[x,y,z],...] fotografados: null/undefined preservados
// (cadeia ?? dos consumidores), não-lista presente vale sentinela
// (não cai no fallback), ponto fora de 3/coordenada ilegível idem.
export function fotografarPontos3(lista) {
  if (lista == null) return lista;
  if (!ehLista(lista)) return CAMPO_ILEGIVEL;
  const itens = itensLista(lista);
  if (!ehLista(itens)) return itens;
  return itens.map((p) => {
    if (!ehLista(p) || lerCampo(p, 'length') !== 3) return CAMPO_ILEGIVEL;
    return [lerCampo(p, 0), lerCampo(p, 1), lerCampo(p, 2)];
  });
}
// Fotografia do config de colisão (ruas/costa): spread cru
// lançava em getter hostil — inclusive chave desconhecida —, lista
// string iterava caractere a caractere inventando superfícies e
// elemento null derrubava o aplicar inteiro. Campo ilegível vale
// ausente, lista só vale array (elemento não-objeto/hostil sai) e a
// lista sai da fotografia, sem reler o config mutante.
export function fotografarConfigColisao(config) {
  const foto = {};
  if (config && typeof config === 'object' && !ehLista(config)) {
    let chaves = [];
    try { chaves = Object.keys(config); } catch { chaves = []; }
    for (const k of chaves) {
      const valor = lerCampo(config, k);
      if (valor !== CAMPO_ILEGIVEL) foto[k] = valor;
    }
  }
  const lista = (k) => {
    const itens = ehLista(foto[k]) ? itensLista(foto[k]) : [];
    return ehLista(itens)
      ? itens.filter((e) => e && typeof e === 'object') : [];
  };
  return {foto, lista};
}
export function fotografarIndices(indices) {
  if (indices == null) return indices;
  if (!ehLista(indices)) return CAMPO_ILEGIVEL;
  return itensLista(indices);
}

export const pontoValido3 = (p) => ehLista(p) && lerCampo(p, 'length') === 3 &&
  [0, 1, 2].every((i) => {
    const v = lerCampo(p, i);
    return Number.isFinite(v) && Math.abs(v) <= COORD_MAX_M;
  });

export function pontosValidos3(lista) {
  if (!ehLista(lista)) return false;
  const n = lerCampo(lista, 'length');
  if (!Number.isInteger(n) || n < 0 || n > LISTA_GEOMETRIA_MAX)
    return false;
  for (let i = 0; i < n; i++)
    if (!pontoValido3(lerCampo(lista, i))) return false;
  return true;
}

function areaTrianguloM2(a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  return Math.hypot(cx, cy, cz) / 2;
}

// Pré-condição dos chamadores: vértices finite3 já validados.
export function areaQuadM2(quad) {
  return areaTrianguloM2(quad[0], quad[1], quad[2]) +
    areaTrianguloM2(quad[0], quad[2], quad[3]);
}

export function areaMalhaM2(positions, indices) {
  let total = 0;
  for (let i = 0; i + 2 < indices.length; i += 3)
    total += areaTrianguloM2(
      positions[indices[i]], positions[indices[i + 1]], positions[indices[i + 2]]);
  return total;
}

// Distância mínima entre segmentos 3D (p1-q1 × p2-q2), algoritmo
// clássico de pontos mais próximos com parâmetros clampados.
function distanciaSegmentosM(p1, q1, p2, q2) {
  const d1 = [q1[0] - p1[0], q1[1] - p1[1], q1[2] - p1[2]];
  const d2 = [q2[0] - p2[0], q2[1] - p2[1], q2[2] - p2[2]];
  const r = [p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  let s, t;
  if (a <= 0 && e <= 0) { s = 0; t = 0; }
  else if (a <= 0) { s = 0; t = clamp01(f / e); }
  else {
    const c = dot(d1, r);
    if (e <= 0) { t = 0; s = clamp01(-c / a); }
    else {
      const b = dot(d1, d2), denom = a * e - b * b;
      s = denom > 0 ? clamp01((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); }
      else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  const dx = r[0] + d1[0] * s - d2[0] * t;
  const dy = r[1] + d1[1] * s - d2[1] * t;
  const dz = r[2] + d1[2] * s - d2[2] * t;
  return Math.hypot(dx, dy, dz);
}

// Quad é perímetro [a,b,c,d] (contrato dos geradores de meio-fio,
// travessia e decalque). Bow-tie (vértices fora de ordem) tem área
// dos triângulos (0,1,2)+(0,2,3) bem acima do mínimo e aprovava:
// a triangulação cobre uma cunha em dobro e deixa outra sem
// zebra/laje/decalque — chão faltando com documento "válido".
// Arestas opostas que se cruzam/tocam em 3D são a assinatura; quad
// côncavo e quad torcido (arestas opostas reversas, sem tocar)
// seguem válidos. Tolerância de 1e-9 m: peça real mais fina tem
// centímetros entre arestas opostas.
export const quadAutoIntersecta = (quad) =>
  distanciaSegmentosM(quad[0], quad[1], quad[2], quad[3]) <= 1e-9 ||
  distanciaSegmentosM(quad[1], quad[2], quad[3], quad[0]) <= 1e-9;

export const quadDegenerado = (quad) =>
  !(areaQuadM2(quad) > AREA_MINIMA_M2) || quadAutoIntersecta(quad);
export const malhaDegenerada = (positions, indices) =>
  !(areaMalhaM2(positions, indices) > AREA_MINIMA_M2);

// Malha plana (positions [x,y,z,...] + indices), formato das ruas
// autorais, da costa e da camada lateral. Triângulo degenerado ao
// lado de triângulo real segue válido (área total decide); sai cedo
// ao passar da área mínima, sem varrer malha grande inteira.
// Pré-condição dos chamadores: posições finitas e índices no intervalo
// já validados.
export function malhaPlanaDegenerada(positions, indices) {
  let total = 0;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1],
      uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1],
      vz = positions[c + 2] - positions[a + 2];
    total += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz,
      ux * vy - uy * vx) / 2;
    if (total > AREA_MINIMA_M2) return false;
  }
  return true;
}
