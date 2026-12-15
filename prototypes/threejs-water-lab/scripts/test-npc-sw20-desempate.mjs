// Desempate NPC em calcada estreita (sw-20, medido 2026-12-14):
// lane e relativa ao heading; alternar sinal punha opostos no mesmo
// lado fisico -> frente a frente -> voltando/sem-rota em ciclo.
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {NPCGrafo} from '../src/simulation/npcGrafo.js';
import {paresParadasCalcada} from '../src/simulation/sidewalkSource.js';

let ok=0;const teste=(nome,fn)=>{fn();ok++;console.log(`ok ${ok} - ${nome}`);};
// sw-20 real: 33,7 m, width_m 2 declarado no dado.
const grafoSw20=()=>({schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
  nodes:[{id:'a',position:[0,0,0],kind:'sidewalk'},{id:'b',position:[33.7,0,0],kind:'sidewalk'}],
  edges:[{id:'sw-20',from:'a',to:'b',kind:'sidewalk',width_m:2}],spawns:[]});
const outros=o=>[{id:o.id,p:o.p,estado:o.estado,crossing:o.crossing,
  progressoTravessia:-1,esperaAcumulada:o.esperaAcumulada}];

teste('opostos com lane de mesmo sinal passam sem aguardar passagem',()=>{
  const g=grafoSw20();
  const a=new NPCGrafo(g,{id:1,origem:'a',destino:'b',speed:1.35,lane:.35});
  const b=new NPCGrafo(g,{id:2,origem:'b',destino:'a',speed:1.45,lane:.35});
  let t=0,esperas=0;
  while((!a.done||!b.done)&&t<60){
    a.update(.1,{others:outros(b)});b.update(.1,{others:outros(a)});
    if(a.estado==='aguardando-passagem'||b.estado==='aguardando-passagem')esperas++;
    t+=.1;
  }
  assert.equal(a.done,true);assert.equal(b.done,true);
  assert.equal(esperas,0,`esperas frente a frente: ${esperas}`);
  assert.ok(Math.abs(a.p[2]-b.p[2])>=.69,'lados fisicos opostos');
});

teste('pares da calcada usam lane de mesmo sinal (keep-right)',()=>{
  const url=new URL('../public/data/sidewalk-network.json',import.meta.url);
  if(!existsSync(url)){console.log('   (sem sidewalk-network.json neste checkout)');return;}
  const doc=JSON.parse(readFileSync(url,'utf8'));
  const {pares}=paresParadasCalcada(doc,6);
  assert.ok(pares.length>0);
  assert.ok(pares.every(p=>p.lane===.35),JSON.stringify(pares.map(p=>p.lane)));
});

teste('bloqueador parado em outra espera entra no desempate',()=>{
  const g=grafoSw20();
  const npc=new NPCGrafo(g,{id:1,origem:'a',destino:'b',speed:1.35,lane:.35});
  npc.t=.5;npc.p=[16.85,0,-.35];npc.esperaAcumulada=3;
  const snap=npc.update(.1,{others:[{id:2,p:[17.3,0,-.35],
    estado:'aguardando-trafego',crossing:false,progressoTravessia:-1}]});
  assert.equal(snap.estado,'andando');
  assert.ok(npc.p[0]>16.85,'avancou espremido apos espera mutua');
});

teste('acesso unico sem alternativa: espera, nao entra em voltando/sem-rota',()=>{
  const g=grafoSw20();
  const npc=new NPCGrafo(g,{id:2,origem:'a',destino:'b',speed:1.35,lane:.35});
  npc.t=.5;npc.p=[16.85,0,-.35];
  // Bloqueador parado com id menor vence o desempate; npc2 espera >8 s.
  const bloqueador=[{id:1,p:[17.3,0,-.35],estado:'aguardando-passagem',
    crossing:false,progressoTravessia:-1}];
  const estados=new Set();
  for(let i=0;i<200;i++){npc.update(.1,{others:bloqueador});estados.add(npc.estado);}
  assert.deepEqual([...estados],['aguardando-passagem'],[...estados].join(','));
  assert.equal(npc.voltando,false);
  // Liberou: anda e chega, sem teleporte.
  let t=0;while(!npc.done&&t<60){npc.update(.1,{others:[]});t+=.1;}
  assert.equal(npc.done,true);
});

console.log(`${ok}/${ok} testes verdes`);
