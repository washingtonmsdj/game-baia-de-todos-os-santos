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
  CAMPO_ILEGIVEL_ESPUMA, lerCampoEspuma, nomeObjetoEspuma,
  identidadeSetorPublica,
  objetoDesenha, materialDesenha, materiaisDesenhados,
  temTokenNomeEspuma,
} from './espuma-margem.mjs';
import { CAUSTICS_RASO_ZERO_M } from './causticas-core.mjs';

const WATER_TOKENS = ['water_surface', 'water', 'foam', 'superficie e recorte costeiro',
  'halo costeiro', 'linha costeira', 'agua'];
const BOTTOM_TOKENS = ['terreno', 'cais', 'contencao', 'pier', 'fundo', 'areia',
  'ground', 'quay', 'gameplay_terrain', 'collision_source', 'curb_boundary',
  'guias continuas', 'seabed', 'sand'];

// Mesma régua SSOT da espuma (nome capado + normalização única).
const hasToken = temTokenNomeEspuma;

// entry = setor do manifesto {id, role, bounds:[[minX,minY,minZ],[maxX,maxY,maxZ]]}
// Leitura protegida campo a campo, uma única vez (régua SSOT da
// espuma): getter hostil em entry/opts/bounds derrubava a coleta
// inteira, inclusive o setor são ao lado.
export function sectorRecebeCausticas(entry, opts = {}) {
  const role = lerCampoEspuma(entry, 'role');
  if (role !== 'ground-core' && role !== 'visual-cell') return false;
  const campoOpt = (chave, padrao) => {
    const valor = lerCampoEspuma(opts, chave);
    return valor === undefined || valor === CAMPO_ILEGIVEL_ESPUMA
      ? padrao : valor;
  };
  const waterLevel = campoOpt('waterLevel', 0.35);
  const maxDepthM = campoOpt('maxDepthM', 18);
  const faixaMolhadaM = campoOpt('faixaMolhadaM', 0.6);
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
  const bounds = lerCampoEspuma(entry, 'bounds');
  let boundsValidos = false;
  try {
    boundsValidos = Array.isArray(bounds)
      && Array.isArray(lerCampoEspuma(bounds, 0))
      && Array.isArray(lerCampoEspuma(bounds, 1));
  } catch { boundsValidos = false; }
  if (boundsValidos) {
    // Só número de verdade corta: Number(null)=0/Number(true)=1
    // inventavam bounds que o manifesto não declarou. Índice
    // ilegível vale sem corte declarado daquele lado.
    const min = lerCampoEspuma(bounds, 0);
    const max = lerCampoEspuma(bounds, 1);
    const minYBruto = lerCampoEspuma(min, 1);
    const maxYBruto = lerCampoEspuma(max, 1);
    const minY = typeof minYBruto === 'number' ? minYBruto : NaN;
    const maxY = typeof maxYBruto === 'number' ? maxYBruto : NaN;
    // Seco inteiro acima da banda molhada: nem caústica nem umidade.
    const topoMolhado = nivel + faixa;
    if (Number.isFinite(minY) && minY >= topoMolhado) return false;
    // Fundo demais p/ qualquer visual: a máscara de raso zera a
    // caústica a 3,5 m e a banda molhada já zerou a -3 m — setor
    // inteiro abaixo disso só pagava injeção/fragmento. Config
    // com maxDepthM menor segue mandando (min, nunca afrouxa).
    const profundidadeVisual = Math.min(profundidade, CAUSTICS_RASO_ZERO_M);
    if (Number.isFinite(maxY) && maxY <= nivel - profundidadeVisual) return false;
  }
  return true;
}

// Material que aceita a injeção emissive do causticas-three: padrão do
// GLB (Standard) e Lambert/Phong. ShaderMaterial/Basic ficam fora —
// sem chunk emissivemap a injeção seria custo sem efeito.
export function materialRecebeCausticas(material) {
  if (!material || typeof material !== 'object') return false;
  // Só `true` de verdade prova o tipo (mesma régua da espuma):
  // flag coagida ('false'/1) coletava fundo sem os chunks como
  // cobertura de caústica/cais molhado.
  return ['isMeshStandardMaterial', 'isMeshLambertMaterial',
    'isMeshPhongMaterial']
    .some((chave) => lerCampoEspuma(material, chave) === true);
}

// Elegibilidade por MATERIAL, não por mesh: mesh multi-material
// (array, grupos do GLB) com nome genérico e material 'cais' perdia
// a caústica em silêncio — `object.material?.name` é undefined em
// array — enquanto o mesmo par nome/material único coletava. Nome
// de fundo no mesh vale p/ todos os materiais dele; nome de fundo
// só num material coleta só esse (fachada vizinha não ganha caústica).
// Nome ilegível/não-texto vale sem nome declarado (régua da espuma).
function materialEhFundo(object, material, role) {
  const nomeObjeto = nomeObjetoEspuma(object);
  const nomeMaterial = nomeObjetoEspuma(material);
  if (hasToken(nomeObjeto, WATER_TOKENS)) return false;
  if (hasToken(nomeMaterial, WATER_TOKENS)) return false;
  if (role === 'ground-core') return true;
  return hasToken(nomeObjeto, BOTTOM_TOKENS)
    || hasToken(nomeMaterial, BOTTOM_TOKENS);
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
  const roleBruto = lerCampoEspuma(entry, 'role');
  const idBruto = lerCampoEspuma(entry, 'id');
  const sector = identidadeSetorPublica(idBruto);
  const role = identidadeSetorPublica(roleBruto);
  const traverse = lerCampoEspuma(root, 'traverse');
  if (typeof traverse !== 'function'
    || !sectorRecebeCausticas(entry, opts)) {
    return { materials: [], meshes: 0, sector, role };
  }
  try {
    traverse.call(root, (object) => {
      // isMesh coagido ('false' truthy) não é mesh provado.
      if (lerCampoEspuma(object, 'isMesh') !== true
        || !objetoDesenha(object)) return;
      const list = materiaisDesenhados(object);
      let counted = false;
      for (const material of list) {
        if (!materialRecebeCausticas(material)
          || !materialDesenha(material)) continue;
        if (!materialEhFundo(object, material, role)) continue;
        materials.add(material);
        counted = true;
      }
      if (counted) meshes++;
    });
  } catch { /* traverse que lança: vale o já coletado declarado */ }
  return { materials: [...materials], meshes, sector, role };
}
