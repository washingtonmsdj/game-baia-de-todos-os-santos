// Prova contra os arquivos reais: runtime.json + asset da release em disco.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {carregarUrbanSliceRelease} from '../src/urbanSliceRelease.js';
import {parseJsonEstrito} from '../src/runtime/jsonEstrito.mjs';
const pub=new URL('../public/',import.meta.url);
// Parser estrito SSOT, como o runtime: release/sha256 duplicados no
// runtime.json não lavam o manifesto com a última chave vencendo.
const manifest=parseJsonEstrito(readFileSync(new URL('world/runtime.json',pub),'utf8'));
const fetchDisco=async url=>{
  try{const texto=readFileSync(new URL('.'+url,pub),'utf8');return {ok:true,status:200,text:async()=>texto};}
  catch{return {ok:false,status:404,text:async()=>''};}
};
const r=await carregarUrbanSliceRelease(fetchDisco,{manifest,sha256Fn:async t=>createHash('sha256').update(t).digest('hex')});
console.log(JSON.stringify(r.resumo));
assert.equal(r.resumo.fonte,'release');
assert.equal(r.resumo.release,manifest.release);
assert.equal(r.configSha256,manifest.assets.urban_slice.sha256);
console.log('prova release ok, status',r.config.status);
