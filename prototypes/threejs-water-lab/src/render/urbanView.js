import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {DIMENSAO_CARRO_MAX_M} from '../batidaPedestreCore.js';

export const CAR_ASSET_URL='/assets/vehicles/car-v14.glb';
export const CAR_METADATA_URL='/assets/vehicles/car-v14.json';
// SSOT de dimensoes (V8): dimensions_m de car-v14.json (medidas da malha,
// frente +Z), lido em runtime — nenhuma copia a mao neste arquivo.

// Classifica o cabeçalho do asset sem fingir presença: ponteiro Git LFS
// não materializado (132 B, "version https://git-lfs.github.com/spec/v1")
// não é GLB e derrubava o boot no JSON.parse do GLTFLoader.
export function classifyCarAssetHead(bytes) {
  const head=new TextDecoder().decode(bytes.slice(0,64));
  if(head.startsWith('glTF'))return 'glb';
  if(head.trimStart().startsWith('{'))return 'gltf-json';
  if(head.startsWith('version https://git-lfs.github.com/spec/v1'))return 'git-lfs-pointer';
  return 'desconhecido';
}

function fallbackCarBatches(group,count,dimensionsM) {
  // Caixa declarada nas dimensões do asset: placeholder visível, nunca
  // fingindo o carro real. Some sozinha quando o GLB materializar.
  const [w,h,l]=dimensionsM;
  const body=new THREE.BoxGeometry(w*.93,h*.38,l*.96);body.translate(0,h*.38,0);
  const cabin=new THREE.BoxGeometry(w*.82,h*.34,l*.46);cabin.translate(0,h*.72,-l*.04);
  const wheels=[];
  for(const sx of [-1,1])for(const sz of [-1,1]){const wheel=new THREE.CylinderGeometry(h*.22,h*.22,w*.12,12);wheel.rotateZ(Math.PI/2);wheel.translate(sx*w*.44,h*.22,sz*l*.32);wheels.push(wheel);}
  const parts=[
    ['CAR_FALLBACK_BODY',body,new THREE.MeshStandardMaterial({color:0xd97706,roughness:.6})],
    ['CAR_FALLBACK_CABIN',cabin,new THREE.MeshStandardMaterial({color:0x1f2937,roughness:.4})],
    ['CAR_FALLBACK_WHEELS',mergeGeometries(wheels,false),new THREE.MeshStandardMaterial({color:0x111827,roughness:.9})],
  ];
  return parts.map(([name,geometry,material])=>{const mesh=new THREE.InstancedMesh(geometry,material,count);mesh.name=name;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.frustumCulled=false;group.add(mesh);return mesh;});
}

async function loadCarBatches(group,count) {
  let dimensionsM=null;
  try {
    const meta=await fetch(CAR_METADATA_URL);
    if(!meta.ok)throw new Error('HTTP '+meta.status+' em '+CAR_METADATA_URL);
    const dimensoesBrutas=(await meta.json()).dimensions_m;
    // Mesmo teto de sanidade do SSOT de dimensoes (simulacao/fisica/
    // batida): finito>0 sozinho aceitava mm gravado como m (caixa de
    // 1,6 km) e 1e308 (geometria NaN); every() pulava buraco esparso
    // ([2,,5] aprovava com altura undefined). Por indice, e so
    // atribui depois de validar: dimensao invalida nao pode montar
    // a caixa do catch nem sair publicada como se fosse do asset.
    if(!Array.isArray(dimensoesBrutas)||dimensoesBrutas.length!==3
      ||![0,1,2].every(i=>typeof dimensoesBrutas[i]==='number'
        &&Number.isFinite(dimensoesBrutas[i])&&dimensoesBrutas[i]>0
        &&dimensoesBrutas[i]<=DIMENSAO_CARRO_MAX_M))
      throw new Error('dimensions_m invalido em '+CAR_METADATA_URL);
    dimensionsM=[dimensoesBrutas[0],dimensoesBrutas[1],dimensoesBrutas[2]];
    const response=await fetch(CAR_ASSET_URL);
    if(!response.ok)throw new Error('HTTP '+response.status+' em '+CAR_ASSET_URL);
    const buffer=await response.arrayBuffer();
    const kind=classifyCarAssetHead(new Uint8Array(buffer));
    if(kind==='git-lfs-pointer')throw new Error('ponteiro Git LFS não materializado ('+buffer.byteLength+' B); materializar car-v14.glb via Git LFS');
    if(kind==='desconhecido')throw new Error('asset de carro com cabeçalho desconhecido ('+buffer.byteLength+' B)');
    const asset=await new GLTFLoader().parseAsync(buffer,'');
    asset.scene.updateMatrixWorld(true);
    const materials=new Map();
    asset.scene.traverse(o=>{if(!o.isMesh)return;
      const geometry=(o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone()).applyMatrix4(o.matrixWorld);
      for(const name of Object.keys(geometry.attributes))if(!['position','normal','uv'].includes(name))geometry.deleteAttribute(name);
      if(!geometry.attributes.normal)geometry.computeVertexNormals();if(!geometry.attributes.uv)geometry.setAttribute('uv',new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count*2),2));
      if(Array.isArray(o.material))throw new Error('Asset de carro exige divisão por material');
      const batch=materials.get(o.material)||{material:o.material,geometries:[]};batch.geometries.push(geometry);materials.set(o.material,batch);
    });
    const batches=[...materials.values()].map(batch=>{const geometry=mergeGeometries(batch.geometries,false);if(!geometry)throw new Error('Geometrias incompatíveis no carro');const mesh=new THREE.InstancedMesh(geometry,batch.material,count);mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.frustumCulled=false;group.add(mesh);return mesh;});
    if(!batches.length)throw new Error('asset de carro sem malhas');
    return {batches,carAsset:{url:CAR_ASSET_URL,loaded:true,fallback:false,reason:null,bytes:buffer.byteLength,dimensions_m:dimensionsM,dimensoesFonte:CAR_METADATA_URL}};
  } catch(error) {
    const reason=String(error?.message||error);
    console.warn('[urbanView] carro em fallback declarado:',reason);
    // Sem dimensions_m do asset nao ha caixa honesta: batches vazio e
    // motivo declarado, nunca dimensao inventada/copiada.
    return {batches:dimensionsM?fallbackCarBatches(group,count,dimensionsM):[],
      carAsset:{url:CAR_ASSET_URL,loaded:false,fallback:true,reason,
        dimensions_m:dimensionsM,dimensoesFonte:dimensionsM?CAR_METADATA_URL:null}};
  }
}

export async function createUrbanView(scene,simulation,config) {
  const group=new THREE.Group();scene.add(group);
  const {batches,carAsset}=await loadCarBatches(group,simulation.cars.length);
  const cars=simulation.cars.map(()=>new THREE.Object3D());
  // NPC instanciado por parte (corpo/cabeca/pernas): 6 pedestres x 4 meshes
  // = 24 draw calls (48 com o passe de reflexo da agua) viram 3 batches.
  // Cor da roupa vai em instanceColor; pernas mantem o swing via matriz.
  const pedestrians=simulation.pedestrians.map(p=>{const o=new THREE.Object3D();o.name='Pedestre '+p.id;return o;});
  const pedCount=simulation.pedestrians.length;
  const pedBodyGeo=new THREE.CapsuleGeometry(.22,.52,3,6);pedBodyGeo.translate(0,1.12,0);
  const pedHeadGeo=new THREE.SphereGeometry(.14,8,6);pedHeadGeo.translate(0,1.69,0);
  const pedBatches=[
    ['NPC_BODY',pedBodyGeo,new THREE.MeshStandardMaterial({color:0xffffff}),pedCount],
    ['NPC_HEAD',pedHeadGeo,new THREE.MeshStandardMaterial({color:0xa9714f}),pedCount],
    ['NPC_LEGS',new THREE.BoxGeometry(.14,.64,.17),new THREE.MeshStandardMaterial({color:0x243344}),pedCount*2],
  ].map(([name,geometry,material,count])=>{const mesh=new THREE.InstancedMesh(geometry,material,count);mesh.name=name;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.frustumCulled=false;group.add(mesh);return mesh;});
  simulation.pedestrians.forEach((p,i)=>pedBatches[0].setColorAt(i,new THREE.Color([0x346a83,0xa34c40,0xe4be55,0x47614a,0x665581,0xddd6be][p.id%6])));
  if(pedBatches[0].instanceColor)pedBatches[0].instanceColor.needsUpdate=true;
  const legDummy=new THREE.Object3D();
  const lamps=[];const known=new Set();
  function bindSignals() {scene.traverse(o=>{if(!o.isMesh||!o.name.startsWith('SLICE_LAMP')||known.has(o.uuid))return;const match=o.name.match(/SLICE_LAMP_(main|side|ped)_(red|amber|green)/);if(!match)return;o.material=o.material.clone();known.add(o.uuid);lamps.push({o,group:match[1],color:match[2]});});}
  let timer=0;
  function update(dt) {
    simulation.cars.forEach((car,i)=>{const o=cars[i];o.position.fromArray(car.p);o.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),new THREE.Vector3(...car.direction));o.updateMatrix();for(const mesh of batches)mesh.setMatrixAt(i,o.matrix);});
    for(const mesh of batches)mesh.instanceMatrix.needsUpdate=true;
    simulation.pedestrians.forEach((p,i)=>{const o=pedestrians[i];o.position.fromArray(p.p);if(p.heading)o.rotation.y=Math.atan2(p.heading[0],p.heading[2]);o.updateMatrix();
      pedBatches[0].setMatrixAt(i,o.matrix);pedBatches[1].setMatrixAt(i,o.matrix);
      const swing=p.estado==='andando'?Math.sin(p.walked*8)*.34:0;
      for(const [k,sign] of [[0,-1],[1,1]]){legDummy.position.set(sign*.13,.4,0);legDummy.rotation.set(k? -swing:swing,0,0);legDummy.updateMatrix();legDummy.matrix.premultiply(o.matrix);pedBatches[2].setMatrixAt(i*2+k,legDummy.matrix);}});
    for(const mesh of pedBatches)mesh.instanceMatrix.needsUpdate=true;
    timer-=dt;if(timer<=0){bindSignals();timer=.5;}
    for(const {o,group,color} of lamps){const phase=simulation.phase.group;const active=color==='red'?!(phase===group||phase===group+'Amber'):color==='amber'?phase===group+'Amber':phase===group;o.material.emissive.copy(o.material.color);o.material.emissiveIntensity=active?3:.025;}
  }
  return {group,update,cars,pedestrians,pedestrianBatches:pedBatches,lamps,batches,carAsset};
}
