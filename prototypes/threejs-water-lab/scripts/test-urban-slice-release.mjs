import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {carregarUrbanSliceRelease,validarAssetUrbanSlice} from '../src/urbanSliceRelease.js';
const sha=t=>createHash('sha256').update(t).digest('hex');
const slice=JSON.stringify({status:'terrain_review',routes:[{id:'main'}]});
const manifest=JSON.stringify({release:'abc123',assets:{urban_slice:{id:'urban-slice',url:'/world/releases/abc123/urban_slice.json',sha256:sha(slice),bytes:Buffer.byteLength(slice)}}});
const fakeFetch=mapa=>async url=>({ok:url in mapa,status:url in mapa?200:404,text:async()=>mapa[url]});
let n=0;const ok=(nome,fn)=>fn().then(()=>{n++;console.log('ok',nome)});

// 1 release valida: consome da release, sha confere, status intacto
await ok('release valida',async()=>{
  const r=await carregarUrbanSliceRelease(fakeFetch({'/world/runtime.json':manifest,'/world/releases/abc123/urban_slice.json':slice}),{sha256Fn:async t=>sha(t)});
  assert.equal(r.resumo.fonte,'release');assert.equal(r.resumo.release,'abc123');
  assert.equal(r.configSha256,sha(slice));assert.equal(r.config.status,'terrain_review');assert.equal(r.resumo.erro,null);
});
// 2 sha divergente: fallback declarado, nao usa slice adulterado
await ok('sha divergente fallback',async()=>{
  const r=await carregarUrbanSliceRelease(fakeFetch({'/world/runtime.json':manifest,'/world/releases/abc123/urban_slice.json':slice.replace('terrain_review','playable   '),'/data/urban_slice.json':slice}),{sha256Fn:async t=>sha(t)});
  assert.equal(r.resumo.fonte,'fallback-data');assert.match(r.resumo.erro,/sha256|bytes/);assert.equal(r.config.status,'terrain_review');
});
// 3 manifesto sem asset: fallback com motivo
await ok('sem asset fallback',async()=>{
  const r=await carregarUrbanSliceRelease(fakeFetch({'/world/runtime.json':'{"release":"x","assets":{}}','/data/urban_slice.json':slice}),{sha256Fn:async t=>sha(t)});
  assert.equal(r.resumo.fonte,'fallback-data');assert.match(r.resumo.erro,/sem assets\.urban_slice/);
});
// 4 url fora da release reprova na validacao
await ok('url fora da release',async()=>{
  assert.throws(()=>validarAssetUrbanSlice({assets:{urban_slice:{url:'/data/urban_slice.json',sha256:sha(slice),bytes:10}}}),/fora da release/);
});
// 5 runtime.json ausente (404): fallback, jogo nao morre no boot
await ok('runtime 404 fallback',async()=>{
  const r=await carregarUrbanSliceRelease(fakeFetch({'/data/urban_slice.json':slice}),{sha256Fn:async t=>sha(t)});
  assert.equal(r.resumo.fonte,'fallback-data');assert.match(r.resumo.erro,/404/);
});
// 6 fallback tambem ausente: erro sobe (sem slice nao ha jogo fingido)
await ok('sem slice erro',async()=>{
  await assert.rejects(()=>carregarUrbanSliceRelease(fakeFetch({}),{sha256Fn:async t=>sha(t)}),/404/);
});
// 7 manifest objeto reusado: nao refaz fetch do runtime.json
await ok('manifest reusado',async()=>{
  const urls=[];const f=async url=>{urls.push(url);return fakeFetch({'/world/releases/abc123/urban_slice.json':slice})(url)};
  const r=await carregarUrbanSliceRelease(f,{manifest:JSON.parse(manifest),sha256Fn:async t=>sha(t)});
  assert.equal(r.resumo.fonte,'release');assert.deepEqual(urls,['/world/releases/abc123/urban_slice.json']);
});
console.log(`${n}/7 verdes`);
