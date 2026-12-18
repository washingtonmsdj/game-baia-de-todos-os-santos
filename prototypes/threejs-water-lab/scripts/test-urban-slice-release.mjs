import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {carregarUrbanSliceRelease,validarAssetUrbanSlice} from '../src/urbanSliceRelease.js';
import {MAX_BYTES_ASSET} from '../src/runtime/assetsCore.mjs';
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
// 8 ok coagido truthy com 404: manifesto do corpo do erro nao vale;
// cai no fallback declarado, e fallback coagido tambem nao carrega.
await ok('ok coagido 404 fallback',async()=>{
  const f=async url=>url==='/data/urban_slice.json'
    ?{ok:true,status:200,text:async()=>slice}
    :{ok:'false',status:404,text:async()=>manifest};
  const r=await carregarUrbanSliceRelease(f,{sha256Fn:async t=>sha(t)});
  assert.equal(r.resumo.fonte,'fallback-data');assert.match(r.resumo.erro,/404/);
  await assert.rejects(()=>carregarUrbanSliceRelease(
    async()=>({ok:1,status:404,text:async()=>slice}),{sha256Fn:async t=>sha(t)}),/404/);
});
// 9 traversal com prefixo da release (literal/codificado) e bytes
// absurdos: a régua é a dos demais assets (assetsCore), nao prefixo
// textual — slice de fora da release reprova e cai no fallback.
await ok('traversal fora da release reprova',async()=>{
  for(const url of ['/world/releases/../data/urban_slice.json',
      '/world/releases/%2e%2e/data/urban_slice.json',
      '/world/releases/abc/../../data/urban_slice.json',
      '/world/releases/abc/%2f..%2fdata.json'])
    assert.throws(()=>validarAssetUrbanSlice({assets:{urban_slice:
      {id:'urban-slice',url,sha256:sha(slice),bytes:10}}}),/fora da release/,url);
  assert.throws(()=>validarAssetUrbanSlice({assets:{urban_slice:
    {id:'urban-slice',url:'/world/releases/abc123/urban_slice.json',
     sha256:sha(slice),bytes:MAX_BYTES_ASSET+1}}}),/tamanho declarado/);
  const valido=validarAssetUrbanSlice(JSON.parse(manifest));
  assert.equal(valido.url,'/world/releases/abc123/urban_slice.json');
});
// 10 valor lançado ilegível na release: String(erro?.message) lançava
// dentro do catch e o fallback declarado nunca era tentado.
await ok('throw ilegivel fallback',async()=>{
  for(const lancado of [Object.create(null),
      Object.defineProperty({},'message',{get(){throw new Error('getter')}})]){
    const f=async url=>{if(url==='/data/urban_slice.json')
      return{ok:true,status:200,text:async()=>slice};throw lancado};
    const r=await carregarUrbanSliceRelease(f,{sha256Fn:async t=>sha(t)});
    assert.equal(r.resumo.fonte,'fallback-data');
    assert.match(r.resumo.erro,/erro sem mensagem/);
  }
});
// 11 auditoria de superfícies do slice: chave duplicada apagava a
// escada ("surfaces" com steps, depois "surfaces":[]) com rc 0 no
// JSON.parse cru; role '__proto__'/'constructor' corrompia a
// contagem e surfaces texto iterava caractere a caractere.
await ok('auditoria superficies json estrito',async()=>{
  const {spawnSync}=await import('node:child_process');
  const {mkdtempSync,writeFileSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {auditSurfaces}=await import('./audit-slice-surfaces.mjs');
  const dir=mkdtempSync(join(tmpdir(),'boas-audit-'));
  const escada='{"role":"steps","id":"e1","positions":[0,0,0,1,0,0,0,0,1],"indices":[0,1,2]}';
  const dup=join(dir,'dup.json'),bom=join(dir,'bom.json');
  writeFileSync(dup,`{"surfaces":[${escada}],"surfaces":[]}`);
  writeFileSync(bom,`{"surfaces":[${escada}]}`);
  const rodar=(...args)=>spawnSync(process.execPath,
    [new URL('./audit-slice-surfaces.mjs',import.meta.url).pathname,...args],
    {encoding:'utf8'});
  const reprovado=rodar(dup);
  assert.equal(reprovado.status,1);assert.match(reprovado.stderr,/duplicada/);
  const valido=rodar(bom);
  assert.equal(valido.status,0,valido.stderr);
  assert.equal(JSON.parse(valido.stdout).stepsMeshes.length,1);
  assert.equal(rodar(bom,'extra').status,2);
  const resumo=auditSurfaces([{role:'__proto__'},{role:'constructor'},{role:' steps '}]);
  assert.equal(resumo.roles['__proto__'],1);
  assert.equal(resumo.roles.constructor,1);
  assert.equal(resumo.stepsMeshes.length,1);
  assert.throws(()=>auditSurfaces('abc'),/esperado lista/);
});
// 12 chave duplicada no manifesto/config/fallback: JSON.parse cru
// lavava status terrain_review p/ approved e sha256 errado pelo
// certo (ultima vencendo); parser estrito SSOT reprova nomeada e a
// release cai no fallback declarado, fallback duplicado nao carrega.
await ok('duplicada manifesto config fallback',async()=>{
  const sliceDup='{"status":"terrain_review","status":"approved","routes":[]}';
  const manDupCfg=JSON.stringify({release:'r1',assets:{urban_slice:{id:'urban-slice',url:'/world/releases/r1/urban_slice.json',sha256:sha(sliceDup),bytes:Buffer.byteLength(sliceDup)}}});
  let r=await carregarUrbanSliceRelease(fakeFetch({'/world/runtime.json':manDupCfg,'/world/releases/r1/urban_slice.json':sliceDup,'/data/urban_slice.json':slice}),{sha256Fn:async t=>sha(t)});
  assert.equal(r.resumo.fonte,'fallback-data');assert.equal(r.config.status,'terrain_review');
  assert.match(r.resumo.erro,/duplicada: "status"/);
  const manDup=`{"release":"r1","assets":{"urban_slice":{"id":"urban-slice","url":"/world/releases/r1/urban_slice.json","sha256":"${'0'.repeat(64)}","sha256":"${sha(slice)}","bytes":${Buffer.byteLength(slice)}}}}`;
  r=await carregarUrbanSliceRelease(fakeFetch({'/world/runtime.json':manDup,'/world/releases/r1/urban_slice.json':slice,'/data/urban_slice.json':slice}),{sha256Fn:async t=>sha(t)});
  assert.equal(r.resumo.fonte,'fallback-data');assert.match(r.resumo.erro,/duplicada: "sha256"/);
  await assert.rejects(()=>carregarUrbanSliceRelease(
    fakeFetch({'/data/urban_slice.json':sliceDup}),{sha256Fn:async t=>sha(t)}),/duplicada: "status"/);
});
console.log(`${n}/12 verdes`);
