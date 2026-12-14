import assert from 'node:assert';
import {readFileSync} from 'node:fs';
import {carregarRoadNetwork,resumirRedeRuntime,spawnVeiculoDoDado} from '../src/roadNetwork.js';
const doc=JSON.parse(readFileSync(new URL('../public/data/road-network.json',import.meta.url),'utf8'));
let n=0; const ok=(c,m)=>{assert(c,m);n++;};
// 1 resumo do dado real
const r=resumirRedeRuntime(doc);
ok(r.loaded&&r.stats.nodes===14&&r.stats.edges===15,'stats');
ok(r.status==='terrain_review','status preservado, nada aprovado por inércia');
ok(r.vehicleSpawn.edge_id==='way-231091547-seg-5'&&Math.abs(r.vehicleSpawn.distance_from_player_spawn_m-4.871)<1e-9,'spawn do dado');
ok(r.rotas.length===2&&r.rotas.every(x=>x.length_m>0&&x.arestas>0),'rotas somadas no grafo');
// 2 spawn inválido não vira posição inventada
ok(spawnVeiculoDoDado({spawns:{vehicle:{position:[1,2],heading:0}}})===null,'spawn curto rejeitado');
ok(spawnVeiculoDoDado(null)===null,'sem doc, sem spawn');
// 3 schema errado reprova declarado
ok(resumirRedeRuntime({schema:'outro'}).loaded===false,'schema errado');
// 4 rede quebrada reprova na revalidação do runtime
const quebrado=structuredClone(doc); quebrado.edges[0].to='no-inexistente';
ok(resumirRedeRuntime(quebrado).loaded===false,'aresta quebrada reprova');
// 5 carregar ok via fetch injetado
const bom=await carregarRoadNetwork(async()=>({ok:true,json:async()=>doc}));
ok(bom.resumo.loaded&&bom.rede===doc,'fetch ok');
// 6 HTTP 404 é declarado, não escondido
const falta=await carregarRoadNetwork(async()=>({ok:false,status:404}));
ok(!falta.resumo.loaded&&/404/.test(falta.resumo.erro)&&falta.rede===null,'404 declarado');
console.log(`road-network runtime ${n}/${n}`);
