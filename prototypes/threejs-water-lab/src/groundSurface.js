import { loadRuntimeManifest, loadJsonAsset } from './runtime/assets.js';
import { COORD_MAX_M } from './geometriaQuadCore.mjs';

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

const lista = (v) => Array.isArray(v) || ArrayBuffer.isView(v);

function validarMesh(item, i) {
  const nome = item?.role ?? item?.name ?? i;
  const p = item?.positions, idx = item?.indices;
  let posOk = lista(p) && p.length > 0 && p.length % 3 === 0;
  if (posOk) for (let k = 0; k < p.length; k++)
    if (!Number.isFinite(p[k]) || Math.abs(p[k]) > COORD_MAX_M) { posOk = false; break; }
  if (!posOk) throw new Error(`superfícies oficiais: positions inválido na mesh ${nome}`);
  let idxOk = lista(idx) && idx.length > 0 && idx.length % 3 === 0;
  if (idxOk) {
    const vertices = p.length / 3;
    for (let k = 0; k < idx.length; k++)
      if (!Number.isInteger(idx[k]) || idx[k] < 0 || idx[k] >= vertices) { idxOk = false; break; }
  }
  if (!idxOk) throw new Error(`superfícies oficiais: indices inválido na mesh ${nome}`);
}

// Amostrador puro (sem fetch/Three, testável headless): maior Y do chão
// no ponto até o teto; roadOnly restringe às meshes role 'road'.
export function criarAmostradorChao(meshes) {
  if (!Array.isArray(meshes) || !meshes.length)
    throw new Error('superfícies oficiais: meshes ausente/vazio');
  const cells = new Map();
  const grandes = [];
  let triangulos = 0;
  // Laço por índice, não forEach: buraco em array esparso era pulado
  // e a mesh faltante sumia em silêncio (chão faltando sem erro);
  // [,,] ainda nascia amostrador vazio "válido". Buraco lê undefined
  // e validarMesh reprova nomeado.
  for (let i = 0; i < meshes.length; i++) {
    const item = meshes[i];
    validarMesh(item, i);
    const p = item.positions, idx = item.indices;
    for (let k = 0; k + 2 < idx.length; k += 3) {
      const v = [0, 1, 2].map((j) => {
        const b = idx[k + j] * 3;
        return [p[b], p[b + 1], p[b + 2]];
      });
      const [a, b, c] = v;
      const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(denominator) < 1e-8) continue; // degenerado em XZ: nunca é chão
      const triangle = { v, denominator, role: item.role };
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
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    if (typeof ceiling !== 'number' || Number.isNaN(ceiling)) return null;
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
