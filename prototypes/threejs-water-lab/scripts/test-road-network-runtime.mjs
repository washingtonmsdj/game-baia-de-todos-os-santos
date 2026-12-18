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
// Finito absurdo passava com a rede loaded e o criarVeiculo lancava
// no teto de coordenada: spawn invalido vira null (fallback projecao
// da rota chile), nunca posicao/direcao inventada.
for(const mut of [
  d=>{d.spawns.vehicle.position=[1e308,0,0];},
  d=>{d.spawns.vehicle.position=[60000,0,0];},
  d=>{d.spawns.vehicle.position[1]=6000;},
  d=>{d.spawns.vehicle.heading=1e308;},
  d=>{d.spawns.vehicle.distance_from_player_spawn_m=-5;},
  d=>{d.spawns.vehicle.distance_from_player_spawn_m=1e308;},
  d=>{d.spawns.vehicle.edge_id={};},
  // Id gigante ecoava inteiro no snapshot do veiculo (spawnEdge/
  // spawnLane): acima do teto de 160 dos ecos irmaos reprova p/
  // fallback, nunca truncado fingindo a aresta/faixa do prefixo.
  d=>{d.spawns.vehicle.edge_id='e'.repeat(100000);},
  d=>{d.spawns.vehicle.lane_id='l'.repeat(161);},
]){const d=structuredClone(doc);mut(d);
  ok(spawnVeiculoDoDado(d)===null&&resumirRedeRuntime(d).vehicleSpawn===null,
    'spawn absurdo rejeitado sem derrubar a rede');}
ok(spawnVeiculoDoDado(doc).heading===doc.spawns.vehicle.heading,'spawn real segue valido');
{const d=structuredClone(doc);
  d.spawns.vehicle.edge_id='e'.repeat(160);
  d.spawns.vehicle.lane_id='l'.repeat(160);
  d.spawns.vehicle.distance_from_player_spawn_m=2*50000*Math.SQRT2;
  const s=spawnVeiculoDoDado(d);
  ok(s&&s.edge_id.length===160&&s.lane_id.length===160,
    'id no teto exato e distancia na diagonal maxima seguem validos');}
// 3 schema errado reprova declarado
ok(resumirRedeRuntime({schema:'outro'}).loaded===false,'schema errado');
// 4 rede quebrada reprova na revalidação do runtime
const quebrado=structuredClone(doc); quebrado.edges[0].to='no-inexistente';
ok(resumirRedeRuntime(quebrado).loaded===false,'aresta quebrada reprova');
// 5 carregar ok via fetch injetado (text() como o fetch real)
const textoDoc=JSON.stringify(doc);
const bom=await carregarRoadNetwork(async()=>({ok:true,text:async()=>textoDoc}));
ok(bom.resumo.loaded&&bom.resumo.status==='terrain_review','fetch ok');
// Chave duplicada nao lava a candidata: status/schema duplicados
// reprovam nomeados no parser estrito, rede nao entra loaded.
for(const [dup,chave] of [
  [textoDoc.replace('"status":"terrain_review"','"status":"terrain_review","status":"approved"'),'status'],
  [textoDoc.replace('"schema":"boas/road-network-v1"','"schema":"outro","schema":"boas/road-network-v1"'),'schema'],
]){const r=await carregarRoadNetwork(async()=>({ok:true,text:async()=>dup}));
  ok(!r.resumo.loaded&&r.rede===null&&r.resumo.erro.includes(`chave JSON duplicada: "${chave}"`),
    `duplicada ${chave} reprova nomeada`);}
// 6 HTTP 404 é declarado, não escondido
const falta=await carregarRoadNetwork(async()=>({ok:false,status:404}));
ok(!falta.resumo.loaded&&/404/.test(falta.resumo.erro)&&falta.rede===null,'404 declarado');
// ok coagido ('false'/1/[], truthy) nao carrega rede de HTTP de erro.
for(const okCoagido of ['false',1,[]]){
  const r=await carregarRoadNetwork(async()=>({ok:okCoagido,status:404,text:async()=>textoDoc}));
  ok(!r.resumo.loaded&&/404/.test(r.resumo.erro)&&r.rede===null,`ok coagido ${JSON.stringify(okCoagido)} nao carrega`);
}
// Valor lancado ilegiveis nao quebra o catch (loader nunca lanca).
for(const valor of [Object.create(null),{get message(){throw new Error('getter')}}]){
  const r=await carregarRoadNetwork(async()=>{throw valor});
  ok(!r.resumo.loaded&&/ileg/.test(r.resumo.erro)&&r.rede===null,'erro ilegiveis declarado');
}
{
  const r=await carregarRoadNetwork(async()=>{throw new Error('rede caiu')});
  ok(!r.resumo.loaded&&r.resumo.erro==='rede caiu','erro real exato');
}
console.log(`road-network runtime ${n}/${n}`);
