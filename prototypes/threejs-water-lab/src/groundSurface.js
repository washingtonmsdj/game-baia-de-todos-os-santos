import { loadRuntimeManifest, loadJsonAsset } from './runtime/assets.js';
import { COORD_MAX_M, LISTA_GEOMETRIA_MAX } from './geometriaQuadCore.mjs';

// Índice espacial das superfícies jogáveis da cena oficial.
// A arte é carregada exclusivamente do GLB; este módulo não cria cenário.
//
// O dado (official_surfaces.json do pacote de runtime) entra fail-closed:
// sem validação, coordenada finita absurda (1e308) fazia o laço de
// células iterar ~1e306 vezes (x++ nem avança nessa magnitude: boot
// travado para sempre), NaN/índice fora do intervalo sumia em silêncio
// (chão faltando sem erro) e indices não-múltiplo de 3 lançava TypeError
// opaco. Mesmo teto de coordenada dos validadores de meio-fio/travessia
// (SSOT geometriaQuadCore) e mesmo padrão do supportIndex/costa:
// triângulo cujo AABB cobriria células demais vai para a lista `grandes`,
// sempre testada no sample — teto de memória sem perder correção.
const CELULA_M = 16;
export const MAX_CELULAS_POR_TRIANGULO = 1024;

// Leitura protegida campo a campo, uma única vez (mesma régua do
// supportIndex): a validação lia positions/indices/role crus e a
// montagem relia tudo — getter mutante validava chão em y=2 e
// amostava y=999, e getter hostil (inclusive no role, só usado no
// rótulo do erro) lançava o erro cru em vez de reprovar nomeado.
// A fotografia validada é a montada; campo ilegível vale ausente
// (role) ou reprova nomeado (positions/indices), como o buraco
// esparso já reprovava.
const ILEGIVEL = Symbol('campo-ilegivel');
const ler = (obj, campo) => {
  try { return obj?.[campo]; } catch { return ILEGIVEL; }
};
const lista = (v) => {
  try { return Array.isArray(v) || ArrayBuffer.isView(v); }
  catch { return false; } // proxy revogado: nem Array.isArray responde
};
// Cópia por índice com leitura única: elemento hostil vira ILEGIVEL
// e a validação da fotografia reprova nomeado, sem reler o dado cru.
function fotografarLista(v) {
  if (!lista(v)) return null;
  const total = ler(v, 'length');
  // Teto de contagem SSOT (LISTA_GEOMETRIA_MAX): positions/indices
  // esparsos com length de dezenas de milhões travavam o boot
  // copiando buraco a buraco. Acima do teto vale ilegível e a
  // fotografia reprova nomeado, nunca truncando em silêncio.
  if (!Number.isInteger(total) || total < 0 ||
      total > LISTA_GEOMETRIA_MAX) return null;
  const copia = new Array(total);
  for (let k = 0; k < total; k++) copia[k] = ler(v, k);
  return copia;
}

function fotografarMesh(item, i) {
  const roleCru = ler(item, 'role');
  const role = typeof roleCru === 'string' && roleCru ? roleCru : undefined;
  const nomeCru = role ?? ler(item, 'name');
  const nome = typeof nomeCru === 'string' && nomeCru ? nomeCru : i;
  const p = fotografarLista(ler(item, 'positions'));
  const idx = fotografarLista(ler(item, 'indices'));
  let posOk = p !== null && p.length > 0 && p.length % 3 === 0;
  if (posOk) for (let k = 0; k < p.length; k++)
    if (!Number.isFinite(p[k]) || Math.abs(p[k]) > COORD_MAX_M) { posOk = false; break; }
  if (!posOk) throw new Error(`superfícies oficiais: positions inválido na mesh ${nome}`);
  let idxOk = idx !== null && idx.length > 0 && idx.length % 3 === 0;
  if (idxOk) {
    const vertices = p.length / 3;
    for (let k = 0; k < idx.length; k++)
      if (!Number.isInteger(idx[k]) || idx[k] < 0 || idx[k] >= vertices) { idxOk = false; break; }
  }
  if (!idxOk) throw new Error(`superfícies oficiais: indices inválido na mesh ${nome}`);
  return { role, positions: p, indices: idx };
}

// Amostrador puro (sem fetch/Three, testável headless): maior Y do chão
// no ponto até o teto; roadOnly restringe às meshes role 'road'.
export function criarAmostradorChao(meshes) {
  const totalMeshes = lista(meshes) && Array.isArray(meshes)
    ? ler(meshes, 'length') : 0;
  if (!Number.isInteger(totalMeshes) || totalMeshes <= 0)
    throw new Error('superfícies oficiais: meshes ausente/vazio');
  if (totalMeshes > LISTA_GEOMETRIA_MAX)
    throw new Error('superfícies oficiais: meshes acima do teto de contagem');
  const cells = new Map();
  const grandes = [];
  let triangulos = 0;
  // Laço por índice, não forEach: buraco em array esparso era pulado
  // e a mesh faltante sumia em silêncio (chão faltando sem erro);
  // [,,] ainda nascia amostrador vazio "válido". Buraco lê undefined
  // e a fotografia reprova nomeado; elemento hostil idem.
  for (let i = 0; i < totalMeshes; i++) {
    const item = ler(meshes, i);
    if (item === ILEGIVEL)
      throw new Error(`superfícies oficiais: mesh ${i} ilegível`);
    const { role, positions: p, indices: idx } = fotografarMesh(item, i);
    for (let k = 0; k + 2 < idx.length; k += 3) {
      const v = [0, 1, 2].map((j) => {
        const b = idx[k + j] * 3;
        return [p[b], p[b + 1], p[b + 2]];
      });
      const [a, b, c] = v;
      const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(denominator) < 1e-8) continue; // degenerado em XZ: nunca é chão
      const triangle = { v, denominator, role };
      triangulos++;
      const x0 = Math.floor(Math.min(a[0], b[0], c[0]) / CELULA_M);
      const x1 = Math.floor(Math.max(a[0], b[0], c[0]) / CELULA_M);
      const z0 = Math.floor(Math.min(a[2], b[2], c[2]) / CELULA_M);
      const z1 = Math.floor(Math.max(a[2], b[2], c[2]) / CELULA_M);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > MAX_CELULAS_POR_TRIANGULO) {
        grandes.push(triangle);
        continue;
      }
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          const key = `${x},${z}`;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(triangle);
        }
      }
    }
  }
  // Gate vácuo: meshes válidas mas só com triângulo degenerado em XZ
  // (parede vertical) geravam amostrador sem chão nenhum, sample null
  // em todo ponto e boot declarando superfícies carregadas. Degenerado
  // ao lado de chão real segue ignorado; sem nenhum, reprova nomeado.
  if (!triangulos)
    throw new Error('superfícies oficiais: nenhum triângulo de chão (só degenerado em XZ)');

  function sample(x, z, ceiling = Infinity, roadOnly = false) {
    // Mesmo teto de coordenada da validação: ponto absurdo não é
    // chão de mesh nenhuma (todas dentro do teto) — null declarado
    // sem chave de célula/baricêntrica em magnitude absurda.
    // roadOnly só true de verdade: 'false' truthy restringia à pista
    // e escondia o terreno mais alto da consulta geral.
    if (!Number.isFinite(x) || !Number.isFinite(z) ||
        Math.abs(x) > COORD_MAX_M || Math.abs(z) > COORD_MAX_M) return null;
    if (typeof ceiling !== 'number' || Number.isNaN(ceiling)) return null;
    roadOnly = roadOnly === true;
    let height = null;
    const candidatos = [
      ...(cells.get(`${Math.floor(x / CELULA_M)},${Math.floor(z / CELULA_M)}`) ?? []),
      ...grandes,
    ];
    for (const { v: [a, b, c], denominator, role } of candidatos) {
      if (roadOnly && role !== 'road') continue;
      const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
      const w = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
      if (u < -1e-6 || w < -1e-6 || u + w > 1.000001) continue;
      const y = u * a[1] + w * b[1] + (1 - u - w) * c[1];
      if (y <= ceiling && (height === null || y > height)) height = y;
    }
    return height;
  }
  return { sample, triangulos, grandes: grandes.length };
}

export async function loadGroundSurface() {
  const manifest = await loadRuntimeManifest();
  const data = await loadJsonAsset(manifest.assets.surfaces);
  if (!data || typeof data !== 'object' ||
      data.coordinates !== manifest.coordinates.runtime ||
      data.source_sha256 !== manifest.source.sha256) {
    throw new Error('Superfícies de outra revisão ou sistema de coordenadas');
  }
  const { sample, triangulos, grandes } = criarAmostradorChao(data.meshes);
  return { sample, source: data.source, triangulos, grandes };
}
