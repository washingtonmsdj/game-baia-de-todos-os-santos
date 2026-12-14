// Bay of All Saints — quais materiais recebem caústica (fundo/cais).
// Duck-typed, sem importar 'three': testável em Node com objetos planos.
//
// Regra semântica, nunca varredura da cena inteira:
// - setor `ground-core` (contrato core_nodes.py: terreno/cais/contenção/
//   guias residentes) -> todos os materiais padrão, exceto água/foam;
// - setor `visual-cell` -> só mesh com nome de fundo (terreno/cais/píer/
//   contenção/areia/fundo), porque célula visual mistura fachada e rua
//   seca e registrar tudo custaria fragmento sem sentido;
// - setor `water-core` -> nunca: caústica mora no fundo, não na superfície.
// Bounds do manifesto cortam setor inteiro acima da água ou abaixo da
// profundidade máxima: sem bounds, o papel semântico decide (fail-open
// só no papel, o GLSL já apaga por pixel fora da faixa de profundidade).

const norm = (text) => String(text ?? '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const WATER_TOKENS = ['water_surface', 'water', 'foam', 'superficie e recorte costeiro',
  'halo costeiro', 'linha costeira', 'agua'];
const BOTTOM_TOKENS = ['terreno', 'cais', 'contencao', 'pier', 'fundo', 'areia',
  'ground', 'quay', 'gameplay_terrain', 'collision_source', 'curb_boundary',
  'guias continuas', 'seabed', 'sand'];

const hasToken = (text, tokens) => tokens.some((t) => norm(text).includes(t));

// entry = setor do manifesto {id, role, bounds:[[minX,minY,minZ],[maxX,maxY,maxZ]]}
export function sectorRecebeCausticas(entry, { waterLevel = 0.35, maxDepthM = 18 } = {}) {
  if (!entry || entry.role === 'water-core') return false;
  if (entry.role !== 'ground-core' && entry.role !== 'visual-cell') return false;
  const bounds = entry.bounds;
  if (Array.isArray(bounds) && Array.isArray(bounds[0]) && Array.isArray(bounds[1])) {
    const minY = Number(bounds[0][1]);
    const maxY = Number(bounds[1][1]);
    if (Number.isFinite(minY) && minY >= waterLevel) return false; // seco inteiro
    if (Number.isFinite(maxY) && maxY <= waterLevel - maxDepthM) return false; // fundo demais
  }
  return true;
}

// Material que aceita a injeção emissive do causticas-three: padrão do
// GLB (Standard) e Lambert/Phong. ShaderMaterial/Basic ficam fora —
// sem chunk emissivemap a injeção seria custo sem efeito.
export function materialRecebeCausticas(material) {
  return Boolean(material && (material.isMeshStandardMaterial
    || material.isMeshLambertMaterial || material.isMeshPhongMaterial));
}

function meshEhFundo(object, entry) {
  const nome = `${object.name ?? ''} ${object.material?.name ?? ''}`;
  if (hasToken(nome, WATER_TOKENS)) return false;
  if (entry.role === 'ground-core') return true;
  return hasToken(nome, BOTTOM_TOKENS);
}

// Coleta materiais únicos de fundo de UM setor carregado (traverse só
// dele, no ponto do loader — nunca scene.traverse da cidade inteira).
export function collectBottomMaterials(root, entry, opts = {}) {
  const materials = new Set();
  let meshes = 0;
  if (!root?.traverse || !sectorRecebeCausticas(entry, opts)) {
    return { materials: [], meshes: 0, sector: entry?.id ?? null, role: entry?.role ?? null };
  }
  root.traverse((object) => {
    if (!object?.isMesh || !meshEhFundo(object, entry)) return;
    const list = Array.isArray(object.material) ? object.material : [object.material];
    let counted = false;
    for (const material of list) {
      if (!materialRecebeCausticas(material)) continue;
      if (hasToken(material.name, WATER_TOKENS)) continue;
      materials.add(material);
      counted = true;
    }
    if (counted) meshes++;
  });
  return { materials: [...materials], meshes, sector: entry.id ?? null, role: entry.role };
}
