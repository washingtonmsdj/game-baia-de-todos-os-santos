import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { validarEntradaAsset } from './assetsCore.mjs';

let manifestPromise;
export function loadRuntimeManifest() {
  if (!manifestPromise) manifestPromise = fetch('/world/runtime.json', {cache:'no-store'})
    .then(async response => {
      // ok só vale booleano true (mesma régua dos loaders de
      // ruas/costa): 404 com ok:'false'/1/[] e JSON válido no corpo
      // de erro carregava o manifesto como se o pacote existisse.
      if (response?.ok !== true) throw new Error('Pacote de runtime ausente. Execute tools/runtime/package_world.py após exportar a fonte ativa.');
      const data = await response.json();
      if (data.schema !== 'boas/runtime-world-v1' || data.coordinates?.runtime !== 'X,Z,-Y') {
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

export async function loadAssetBytes(entry) {
  const url = validarEntradaAsset(entry);
  const response = await fetch(url);
  if (response?.ok !== true) throw new Error(`${entry.id}: HTTP ${response?.status}`);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== entry.bytes) throw new Error(`${entry.id}: tamanho divergente`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = [...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');
  if (hash !== entry.sha256) throw new Error(`${entry.id}: hash divergente`);
  return bytes;
}

export async function loadJsonAsset(entry) {
  return JSON.parse(new TextDecoder().decode(await loadAssetBytes(entry)));
}

export async function loadGlbAsset(entry) {
  const url = validarEntradaAsset(entry);
  return new GLTFLoader().parseAsync(await loadAssetBytes(entry), url.slice(0,url.lastIndexOf('/')+1));
}

export function disposeScene(root) {
  const geometries=new Set(), materials=new Set(), textures=new Set();
  const coletarTextura=(value)=>{
    if(value?.isTexture) textures.add(value);
    else if(Array.isArray(value)) for(const item of value) coletarTextura(item);
  };
  root.traverse(object=>{
    if(object.geometry) geometries.add(object.geometry);
    if(object.skeleton?.boneTexture) textures.add(object.skeleton.boneTexture);
    for(const material of object.material ? (Array.isArray(object.material)?object.material:[object.material]) : []) {
      materials.add(material);
      for(const value of Object.values(material)) coletarTextura(value);
      // ShaderMaterial: textura vive em uniforms.{nome}.value, fora
      // das propriedades diretas — vazava GPU a cada unload/reload.
      for(const uniform of Object.values(material.uniforms??{})) coletarTextura(uniform?.value);
    }
  });
  for(const resource of [...geometries,...materials,...textures]) resource.dispose();
  root.removeFromParent();
}
