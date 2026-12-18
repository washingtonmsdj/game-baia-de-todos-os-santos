import assert from 'node:assert/strict';
import {prepararFontePedonal,carregarGrafoPedonalReal,componentesPedonais} from '../src/simulation/pedestrianSource.js';
import {UrbanSimulation} from '../src/simulation/urban.js';

const config={status:'terrain_review',junction:[0,0,0],
 routes:[{id:'main',signal_group:'main',speed_m_s:8,points:[[-40,0,-20],[40,0,-20],[40,0,-28],[-40,0,-28],[-40,0,-20]]},
         {id:'side',signal_group:'side',speed_m_s:6,points:[[-20,0,-40],[-12,0,-40],[-12,0,40],[-20,0,40],[-20,0,-40]]}],
 signals:[{group:'main',stop_position:[0,0,-20]},{group:'side',stop_position:[-16,0,0]}],
 phases:[{name:'ped',group:'ped',seconds:1000},{name:'main',group:'main',seconds:5}],
 crossing:{points:[[0,0,-4],[0,0,4]]}};

// Grafo "real" sintético: grade 6x6 (36 nós, espaçamento 15 m) + fragmento
// isolado de 3 nós + 1 aresta bloqueada. approved=false como o export B56.
function grafoRealSintetico(){
  const nodes=[],edges=[];
  for(let x=0;x<6;x++)for(let z=0;z<6;z++)
    nodes.push({id:`osm:${x}-${z}`,position:[x*15,7,z*15],kind:'sidewalk'});
  for(let x=0;x<6;x++)for(let z=0;z<6;z++){
    if(x<5)edges.push({id:`e-x-${x}-${z}`,from:`osm:${x}-${z}`,to:`osm:${x+1}-${z}`,kind:'sidewalk',access:'candidate'});
    if(z<5)edges.push({id:`e-z-${x}-${z}`,from:`osm:${x}-${z}`,to:`osm:${x}-${z+1}`,kind:'sidewalk',access:'candidate'});
  }
  nodes.push({id:'osm:iso-1',position:[500,7,500]},{id:'osm:iso-2',position:[515,7,500]},{id:'osm:iso-3',position:[530,7,500]});
  edges.push({id:'e-iso-1',from:'osm:iso-1',to:'osm:iso-2',kind:'sidewalk'},
             {id:'e-iso-2',from:'osm:iso-2',to:'osm:iso-3',kind:'sidewalk'},
             {id:'e-bloqueada',from:'osm:0-0',to:'osm:5-5',kind:'sidewalk',access:'blocked'});
  return {schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
    source_status:'candidate',approved:false,nodes,edges,spawns:[]};
}
const real=grafoRealSintetico();
let n=0;const ok=(cond,msg)=>{assert(cond,msg);n++;};

// 1 componentes: maior 36, fragmento fora
const comps=componentesPedonais(real);
ok(comps[0].length===36&&comps.length===2,'componentes 36+3');
// 2 fonte real escolhida, pares no maior componente, rota longa, approved honesto
const fonte=prepararFontePedonal({real,config});
ok(fonte.fonte==='real-drapeado'&&fonte.pares.length===6,'fonte real com 6 pares');
ok(fonte.pares.every(p=>p.cost_m>=30&&!p.origem.includes('iso')&&!p.destino.includes('iso')),'pares longos, sem fragmento');
ok(fonte.resumo.approved===false&&fonte.resumo.maior_componente===36,'approved=false preservado');
// 3 determinismo
ok(JSON.stringify(prepararFontePedonal({real,config}).pares)===JSON.stringify(fonte.pares),'pares determinísticos');
// 4 fallback declarado: sem real / inválido / componente pequeno
ok(prepararFontePedonal({config}).fonte==='slice-urbano','sem real cai p/ slice');
const invalido=prepararFontePedonal({real:{schema:'x'},config});
ok(invalido.fonte==='slice-urbano'&&/inválido/.test(invalido.motivo),'inválido cai com motivo');
const pequeno=prepararFontePedonal({real:{schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',approved:false,
  nodes:[0,1,2,3,4].map(i=>({id:`osm:p${i}`,position:[i*15,7,0]})),
  edges:[0,1,2,3].map(i=>({id:`e-p${i}`,from:`osm:p${i}`,to:`osm:p${i+1}`,kind:'sidewalk'})),spawns:[]},config});
ok(pequeno.fonte==='slice-urbano'&&/componente/.test(pequeno.motivo),'componente pequeno cai com motivo');
// 5 loader nunca lança: 404, JSON inválido, sucesso
const r404=await carregarGrafoPedonalReal(async()=>({ok:false,status:404}));
ok(!r404.resumo.loaded&&/404/.test(r404.resumo.error),'loader 404 honesto');
const rOk=await carregarGrafoPedonalReal(async()=>({ok:true,text:async()=>JSON.stringify(real)}));
ok(rOk.resumo.loaded&&rOk.resumo.nodes===39&&rOk.resumo.approved===false,'loader sucesso');
// Chave duplicada nao lava approved (parser estrito SSOT no loader):
// "approved":false seguido de true reprova nomeado, sem carregar.
{
  const texto=JSON.stringify(real).replace('"approved":false','"approved":false,"approved":true');
  const r=await carregarGrafoPedonalReal(async()=>({ok:true,text:async()=>texto}));
  ok(!r.resumo.loaded&&r.doc===null&&/duplicada.*"approved"/.test(r.resumo.error),
    'approved duplicado nao carrega');
  // Overlay duplicado idem: grafo entra, costura recusada com motivo.
  let chamada=0;
  const r2=await carregarGrafoPedonalReal(async()=>(++chamada===1
    ?{ok:true,text:async()=>JSON.stringify(real)}
    :{ok:true,text:async()=>'{"schema":"boas/pedestrian-stitch-overlay-v1","schema":"boas/pedestrian-stitch-overlay-v1","edges":[]}'}));
  ok(r2.resumo.loaded&&r2.resumo.costura.aplicada===false&&/duplicada/.test(r2.resumo.costura.motivo),
    'overlay duplicado nao e aplicado');
}
// ok coagido ('false'/1/[], truthy) nao carrega grafo de HTTP de erro,
// nem aplica overlay de resposta de erro.
for(const okCoagido of ['false',1,[]]){
  const r=await carregarGrafoPedonalReal(async()=>({ok:okCoagido,status:404,text:async()=>JSON.stringify(real)}));
  ok(!r.resumo.loaded&&r.doc===null&&/404/.test(r.resumo.error),`ok coagido ${JSON.stringify(okCoagido)} nao carrega`);
}
{
  let chamada=0;
  const r=await carregarGrafoPedonalReal(async()=>(++chamada===1
    ?{ok:true,text:async()=>JSON.stringify(real)}
    :{ok:'false',status:404,text:async()=>JSON.stringify({schema:'boas/pedestrian-stitch-overlay-v1',edges:[]})}));
  ok(r.resumo.loaded&&r.resumo.costura.aplicada===false&&/overlay HTTP 404/.test(r.resumo.costura.motivo),
    'overlay de HTTP de erro nao e aplicado');
}
// Valor lancado ilegiveis nao quebra o catch do loader (nunca lanca).
for(const valor of [Object.create(null),{get message(){throw new Error('getter')}}]){
  const r=await carregarGrafoPedonalReal(async()=>{throw valor});
  ok(!r.resumo.loaded&&/ileg/.test(r.resumo.error),'loader erro ilegiveis honesto');
}
{
  const r=await carregarGrafoPedonalReal(async()=>{throw new Error('rede caiu')});
  ok(!r.resumo.loaded&&r.resumo.error==='rede caiu','loader erro real exato');
}
// 6 simulação no grafo real: 6 NPCs andam, posição finita, sem teleporte
const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},fonte);
ok(sim.snapshot().pedestrianGraph.fonte==='real-drapeado','snapshot declara fonte real');
let maxPasso=0,antes=sim.pedestrians.map(p=>p.p.slice());
for(let i=0;i<60*120;i++){
  sim.updatePedestrians(1/60,null);
  sim.pedestrians.forEach((p,j)=>{maxPasso=Math.max(maxPasso,Math.hypot(p.p[0]-antes[j][0],p.p[2]-antes[j][2]));antes[j]=p.p.slice();});
  if(sim.metrics.pedestrianCrossings>=1)break;
}
ok(sim.pedestrians.every(p=>p.p.every(Number.isFinite)&&p.walked>0),'NPCs reais andaram');
// <1 m: o maior passo é a troca de lane lateral (0,48 m) ao inverter o
// sentido na chegada, comportamento já existente no slice — não teleporte.
ok(maxPasso<1,`sem teleporte (passo máx ${maxPasso.toFixed(3)} m)`);
ok(sim.metrics.pedestrianCrossings>=1,'ao menos 1 NPC completou rota real e voltou');
// 7 padrão sem fonte = slice (smoke atual intacto)
const simSlice=new UrbanSimulation(config,{comprimento:4.8,largura:2.05});
ok(simSlice.snapshot().pedestrianGraph.fonte==='slice-urbano','padrão segue slice');

console.log(`npc-grafo-real ${n}/${n}`,JSON.stringify({
  fonte:fonte.fonte,diametro_m:fonte.resumo.diametro_m,
  pares:fonte.resumo.pares.map(p=>p.cost_m),chegadas:sim.metrics.pedestrianCrossings}));
