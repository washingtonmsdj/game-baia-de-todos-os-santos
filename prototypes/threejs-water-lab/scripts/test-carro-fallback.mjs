// Fallback do carro: ponteiro Git LFS não derruba a view; caixa declarada
// nas dimensões de car-v14.json, carAsset expõe loaded/fallback/reason.
import assert from 'node:assert/strict';
import {classifyCarAssetHead,createUrbanView,CAR_METADATA_URL} from '../src/render/urbanView.js';

const enc=s=>new TextEncoder().encode(s);
assert.equal(classifyCarAssetHead(enc('version https://git-lfs.github.com/spec/v1\noid sha256:ad75ee')),'git-lfs-pointer');
assert.equal(classifyCarAssetHead(new Uint8Array([0x67,0x6c,0x54,0x46,2,0,0,0])),'glb');
assert.equal(classifyCarAssetHead(enc(' {"asset":{}}')),'gltf-json');
assert.equal(classifyCarAssetHead(enc('lixo')),'desconhecido');

// Fetch devolve o ponteiro LFS real (132 B): view nasce em fallback.
const pointer='version https://git-lfs.github.com/spec/v1\noid sha256:ad75ee78e0f5d8e8ca25baad4a31438ba695133fac71a71f5629c75439ec218a\nsize 1234567\n';
const DIMS_FIXTURE=[2,1.5,5]; // fixture: prova que a caixa segue o JSON, nao copia
globalThis.fetch=async(url)=>url===CAR_METADATA_URL
  ?{ok:true,json:async()=>({dimensions_m:DIMS_FIXTURE})}
  :{ok:true,arrayBuffer:async()=>enc(pointer).buffer};
const scene={children:[],add(o){this.children.push(o);},traverse(){}};
const simulation={cars:[{p:[0,0,0],direction:[0,0,1]},{p:[3,0,0],direction:[1,0,0]}],pedestrians:[],phase:{group:'main'}};
const view=await createUrbanView(scene,simulation,{});
assert.equal(view.carAsset.loaded,false);
assert.equal(view.carAsset.fallback,true);
assert.match(view.carAsset.reason,/Git LFS não materializado/);
assert.deepEqual(view.carAsset.dimensions_m,DIMS_FIXTURE);
assert.equal(view.carAsset.dimensoesFonte,CAR_METADATA_URL);
assert.equal(view.batches.length,3);
assert.deepEqual(view.batches.map(b=>b.name),['CAR_FALLBACK_BODY','CAR_FALLBACK_CABIN','CAR_FALLBACK_WHEELS']);
for(const batch of view.batches){assert.equal(batch.count,2);batch.geometry.computeBoundingBox();}
const body=view.batches[0].geometry.boundingBox;
assert.ok(Math.abs((body.max.z-body.min.z)-DIMS_FIXTURE[2]*.96)<1e-6,'comprimento da caixa segue car-v14.json');
view.update(0.016); // instâncias posicionadas sem erro

// Fetch quebrado também degrada declarado, nunca lança.
globalThis.fetch=async()=>{throw new Error('rede caiu');};
const view2=await createUrbanView({add(){},traverse(){}},simulation,{});
assert.equal(view2.carAsset.fallback,true);
assert.match(view2.carAsset.reason,/rede caiu/);
assert.equal(view2.carAsset.dimensions_m,null,'sem JSON nao inventa dimensao');
assert.equal(view2.batches.length,0,'sem dimensao nao ha caixa honesta');

// dimensions_m fora do dominio do SSOT (mm como m, absurdo, buraco
// esparso, texto coagido) reprova nomeado e NAO monta caixa nem
// publica a dimensao invalida como se fosse do asset.
for(const dimsInvalidas of [[1800,1500,4800],[1e308,1.5,5],[2,,5],['2',1.5,5]]){
  globalThis.fetch=async(url)=>url===CAR_METADATA_URL
    ?{ok:true,json:async()=>({dimensions_m:dimsInvalidas})}
    :{ok:true,arrayBuffer:async()=>enc(pointer).buffer};
  const viewInvalida=await createUrbanView({add(){},traverse(){}},simulation,{});
  assert.equal(viewInvalida.carAsset.fallback,true);
  assert.match(viewInvalida.carAsset.reason,/dimensions_m invalido/);
  assert.equal(viewInvalida.carAsset.dimensions_m,null,'dimensao invalida nao publica');
  assert.equal(viewInvalida.carAsset.dimensoesFonte,null);
  assert.equal(viewInvalida.batches.length,0,'dimensao invalida nao monta caixa');
}
// Fronteira do teto SSOT (30 m, onibus articulado) segue valida.
globalThis.fetch=async(url)=>url===CAR_METADATA_URL
  ?{ok:true,json:async()=>({dimensions_m:[30,30,30]})}
  :{ok:true,arrayBuffer:async()=>enc(pointer).buffer};
const viewTeto=await createUrbanView({add(){},traverse(){}},simulation,{});
assert.deepEqual(viewTeto.carAsset.dimensions_m,[30,30,30]);
assert.equal(viewTeto.batches.length,3,'teto exato segue montando fallback declarado');

console.log('test-carro-fallback: 8/8 ok (classify x4, ponteiro LFS, fetch quebrado, dimensions_m invalido, teto)');
