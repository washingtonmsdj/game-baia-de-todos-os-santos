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
// Bounds do manifesto cortam setor inteiro acima da banda molhada
// (item 4: nível + wetTopM — parede de cais que nunca submerge ainda
// recebe a faixa úmida) ou abaixo da profundidade máxima: sem bounds,
// o papel semântico decide (fail-open só no papel, o GLSL já apaga
// por pixel fora da faixa).
import {
  objetoDesenha, materialDesenha, materiaisDesenhados,
} from './espuma-margem.mjs';

const norm = (text) => String(text ?? '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const WATER_TOKENS = ['water_surface', 'water', 'foam', 'superficie e recorte costeiro',
  'halo costeiro', 'linha costeira', 'agua'];
const BOTTOM_TOKENS = ['terreno', 'cais', 'contencao', 'pier', 'fundo', 'areia',
  'ground', 'quay', 'gameplay_terrain', 'collision_source', 'curb_boundary',
  'guias continuas', 'seabed', 'sand'];

const hasToken = (text, tokens) => tokens.some((t) => norm(text).includes(t));

// entry = setor do manifesto {id, role, bounds:[[minX,minY,minZ],[maxX,maxY,maxZ]]}
export function sectorRecebeCausticas(entry, opts = {}) {
  if (!entry || entry.role === 'water-core') return false;
  if (entry.role !== 'ground-core' && entry.role !== 'visual-cell') return false;
  const { waterLevel = 0.35, maxDepthM = 18, faixaMolhadaM = 0.6 } =
    opts && typeof opts === 'object' ? opts : {};
  // Nível/profundidade vêm do dado (world.waterLevel/causticsConfig):
  // inválidos caíam nas comparações com NaN e o corte por bounds
  // desligava inteiro — setor seco da Cidade Alta e fundo demais
  // registravam caústica. Finito fora do contrato idem: nível 100
  // cortava até a parede do cais, profundidade/faixa absurdas
  // registravam fundo demais e rua seca. Fora das faixas SSOT
  // (water.js: nível -10..10; validateCaustics: maxDepthM 1..40,
  // wetTopM até 3) vale o padrão declarado.
  const nivel = Number.isFinite(waterLevel)
    && waterLevel >= -10 && waterLevel <= 10 ? waterLevel : 0.35;
  const profundidade = Number.isFinite(maxDepthM)
    && maxDepthM >= 1 && maxDepthM <= 40 ? maxDepthM : 18;
  const faixa = Number.isFinite(faixaMolhadaM)
    && faixaMolhadaM >= 0 && faixaMolhadaM <= 3 ? faixaMolhadaM : 0.6;
  const bounds = entry.bounds;
  if (Array.isArray(bounds) && Array.isArray(bounds[0]) && Array.isArray(bounds[1])) {
    // Só número de verdade corta: Number(null)=0/Number(true)=1
    // inventavam bounds que o manifesto não declarou.
    const minY = typeof bounds[0][1] === 'number' ? bounds[0][1] : NaN;
    const maxY = typeof bounds[1][1] === 'number' ? bounds[1][1] : NaN;
    // Seco inteiro acima da banda molhada: nem caústica nem umidade.
    const topoMolhado = nivel + faixa;
    if (Number.isFinite(minY) && minY >= topoMolhado) return false;
    if (Number.isFinite(maxY) && maxY <= nivel - profundidade) return false; // fundo demais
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

// Elegibilidade por MATERIAL, não por mesh: mesh multi-material
// (array, grupos do GLB) com nome genérico e material 'cais' perdia
// a caústica em silêncio — `object.material?.name` é undefined em
// array — enquanto o mesmo par nome/material único coletava. Nome
// de fundo no mesh vale p/ todos os materiais dele; nome de fundo
// só num material coleta só esse (fachada vizinha não ganha caústica).
function materialEhFundo(object, material, entry) {
  if (hasToken(object.name, WATER_TOKENS)) return false;
  if (hasToken(material?.name, WATER_TOKENS)) return false;
  if (entry.role === 'ground-core') return true;
  return hasToken(object.name, BOTTOM_TOKENS)
    || hasToken(material?.name, BOTTOM_TOKENS);
}

// Coleta materiais únicos de fundo de UM setor carregado (traverse só
// dele, no ponto do loader — nunca scene.traverse da cidade inteira).
// Só fundo que a câmera principal de fato desenha (mesma régua SSOT
// da espuma de margem): mesh/ancestral invisível, fora da layer 0,
// material invisível/transparente opacidade 0, sem grupo no
// drawRange ou instanciado sem instância era coletado igual —
// injeção de shader e contagem do snapshot p/ fundo que não
// aparece, fingindo cobertura de caústica/cais molhado.
export function collectBottomMaterials(root, entry, opts = {}) {
  const materials = new Set();
  let meshes = 0;
  if (!root?.traverse || !sectorRecebeCausticas(entry, opts)) {
    return { materials: [], meshes: 0, sector: entry?.id ?? null, role: entry?.role ?? null };
  }
  root.traverse((object) => {
    if (!object?.isMesh || !objetoDesenha(object)) return;
    const list = materiaisDesenhados(object);
    let counted = false;
    for (const material of list) {
      if (!materialRecebeCausticas(material) || !materialDesenha(material)) continue;
      if (!materialEhFundo(object, material, entry)) continue;
      materials.add(material);
      counted = true;
    }
    if (counted) meshes++;
  });
  return { materials: [...materials], meshes, sector: entry.id ?? null, role: entry.role };
}
