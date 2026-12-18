import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fotografarEntradaAsset } from './assetsCore.mjs';
import { parseJsonEstrito } from './jsonEstrito.mjs';
import { lerCampo, ehLista, itensLista, CAMPO_ILEGIVEL }
  from '../geometriaQuadCore.mjs';

let manifestPromise;
export function loadRuntimeManifest() {
  if (!manifestPromise) manifestPromise = fetch('/world/runtime.json', {cache:'no-store'})
    .then(async response => {
      // ok só vale booleano true (mesma régua dos loaders de
      // ruas/costa): 404 com ok:'false'/1/[] e JSON válido no corpo
      // de erro carregava o manifesto como se o pacote existisse.
      if (response?.ok !== true) throw new Error('Pacote de runtime ausente. Execute tools/runtime/package_world.py após exportar a fonte ativa.');
      // Parser estrito SSOT: response.json() cru fazia a última chave
      // duplicada vencer — "schema" velho seguido do certo (idem
      // sha256/sectors) carregava o manifesto lavado.
      const data = parseJsonEstrito(await response.text());
      if (data?.schema !== 'boas/runtime-world-v1' || data.coordinates?.runtime !== 'X,Z,-Y') {
        throw new Error('Contrato de runtime/coordenadas incompatível');
      }
      if (!data.source?.sha256 || !data.assets?.surfaces || !Array.isArray(data.sectors)) {
        throw new Error('Manifesto incompleto');
      }
      return data;
    }).catch(error => {
      manifestPromise = undefined; // nao cachear rejeicao: retry busca de novo
      const loading = document.querySelector('#loading');
      if (loading) loading.textContent = error.message;
      throw error;
    });
  return manifestPromise;
}

async function baixarBytesAsset(foto) {
  const response = await fetch(foto.url);
  if (response?.ok !== true) throw new Error(`${foto.id}: HTTP ${response?.status}`);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== foto.bytes) throw new Error(`${foto.id}: tamanho divergente`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = [...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');
  if (hash !== foto.sha256) throw new Error(`${foto.id}: hash divergente`);
  return bytes;
}

export async function loadAssetBytes(entry) {
  // Fotografia única: o validado é o conferido no download.
  return baixarBytesAsset(fotografarEntradaAsset(entry));
}

export async function loadJsonAsset(entry) {
  // Idem: JSON.parse cru lavava "approved":false seguido de true nas
  // superfícies oficiais mesmo com hash conferindo.
  return parseJsonEstrito(new TextDecoder().decode(await loadAssetBytes(entry)));
}

export async function loadGlbAsset(entry) {
  const foto = fotografarEntradaAsset(entry);
  return new GLTFLoader().parseAsync(await baixarBytesAsset(foto),
    foto.url.slice(0, foto.url.lastIndexOf('/') + 1));
}

// Descarga de setor é limpeza, não pode falhar no meio: um recurso
// cujo dispose() lança (ou getter hostil em geometry/material/
// uniforms, traverse que quebra) abortava a descarga inteira — os
// recursos seguintes vazavam GPU, a raiz nem saía da cena e o erro
// subia pelo update/dispose do StreamingCity, parando a descarga dos
// setores seguintes. Cada leitura/chamada é protegida (lerCampo,
// SSOT): ilegível vale ausente, o são ao lado segue descartado e a
// remoção da raiz é tentada sempre.
export function disposeScene(root) {
  const geometries=new Set(), materials=new Set(), textures=new Set();
  const listasVistas=new Set();
  const coletarTextura=(value)=>{
    if(value && typeof value==='object' && lerCampo(value,'isTexture')===true)
      textures.add(value);
    else if(ehLista(value) && !listasVistas.has(value)) {
      listasVistas.add(value);
      const itens=itensLista(value);
      if(ehLista(itens)) for(const item of itens) coletarTextura(item);
    }
  };
  const valores=(obj)=>{
    if(!obj || typeof obj!=='object') return [];
    let chaves=[];
    try { chaves=Object.keys(obj); } catch { return []; }
    return chaves.map((k)=>lerCampo(obj,k))
      .filter((v)=>v!==CAMPO_ILEGIVEL);
  };
  const traverse=lerCampo(root,'traverse');
  if(typeof traverse==='function') {
    try {
      traverse.call(root,(object)=>{
        const geometry=lerCampo(object,'geometry');
        if(geometry && geometry!==CAMPO_ILEGIVEL) geometries.add(geometry);
        const boneTexture=lerCampo(lerCampo(object,'skeleton'),'boneTexture');
        if(boneTexture && boneTexture!==CAMPO_ILEGIVEL)
          textures.add(boneTexture);
        const materialBruto=lerCampo(object,'material');
        const lista=ehLista(materialBruto) ? itensLista(materialBruto)
          : (materialBruto && materialBruto!==CAMPO_ILEGIVEL
            ? [materialBruto] : []);
        for(const material of ehLista(lista) ? lista : []) {
          if(!material || typeof material!=='object' ||
             material===CAMPO_ILEGIVEL) continue;
          materials.add(material);
          for(const value of valores(material)) coletarTextura(value);
          // ShaderMaterial: textura vive em uniforms.{nome}.value, fora
          // das propriedades diretas — vazava GPU a cada unload/reload.
          for(const uniform of valores(lerCampo(material,'uniforms')))
            coletarTextura(lerCampo(uniform,'value'));
        }
      });
    } catch { /* coleta parcial segue p/ o descarte abaixo */ }
  }
  for(const resource of [...geometries,...materials,...textures]) {
    const dispose=lerCampo(resource,'dispose');
    if(typeof dispose!=='function') continue;
    try { dispose.call(resource); } catch { /* são ao lado segue */ }
  }
  const removeFromParent=lerCampo(root,'removeFromParent');
  if(typeof removeFromParent==='function') {
    try { removeFromParent.call(root); } catch { /* idem */ }
  }
}
