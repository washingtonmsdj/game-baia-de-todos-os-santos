// RESOLVIDO (lane NPC rodada 6, 2026-12-15): o vermelho era a rotina
// praca/mercado/elevador sobrescrevendo o spawn autoral -- os POIs ficam
// num componente do grafo (125 nos, Cidade Baixa) sem ligacao pedonal com
// o componente do spawn do jogador (22 nos, Cidade Alta), e 4 NPCs
// nasciam a 160-271 m. Agora a rotina so assume o NPC se a primeira
// parada for alcancavel do spawn autoral (nasce perto e anda ate ela);
// sem rota, segue o par autoral com motivo declarado no snapshot.
// Asserts intactas, sem afrouxar.
// Prova spawns NPC reais perto do jogador: node scripts/prova-spawns-npc-reais.mjs
// Lê grafo real + urban_slice (spawns.npc autoral), prepara a fonte e simula
// headless: NPC nasce a <=120 m do spawn do jogador, anda sem teleporte.
// Sem browser, sem Blender. approved=false/terrain_review intocados.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {prepararFontePedonal} from '../src/simulation/pedestrianSource.js';
import {UrbanSimulation} from '../src/simulation/urban.js';
import {parseJsonEstrito} from '../src/runtime/jsonEstrito.mjs';

// Parser estrito SSOT: approved/status duplicados não lavam o dado
// real com a última chave vencendo (asserts abaixo leem o aprovado).
const real=parseJsonEstrito(readFileSync(new URL('../public/world/pedestrian-runtime.json',import.meta.url),'utf8'));
const config=parseJsonEstrito(readFileSync(new URL('../public/data/urban_slice.json',import.meta.url),'utf8'));
assert.equal(config.status,'terrain_review');
assert.equal(real.approved,false);
const fonte=prepararFontePedonal({real,config});
console.log('resumo',JSON.stringify(fonte.resumo,null,1));
assert.equal(fonte.fonte,'real-drapeado',fonte.motivo??'');
assert.equal(fonte.resumo.spawn_autoral.aceitos,4,'4 spawns autorais reais aceitos');
assert.equal(fonte.resumo.spawn_autoral.rejeitados,0);
assert.ok(fonte.pares.every(p=>p.dist_jogador_m<=120),'todo par nasce a <=120 m do jogador');

const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},fonte);
const distJogador=p=>Math.hypot(p[0]-config.spawn[0],p[2]-config.spawn[2]);
const distInicial=sim.pedestrians.map(p=>Math.round(distJogador(p.p)*10)/10);
console.log('dist_inicial_jogador_m',distInicial);
assert.ok(distInicial.every(d=>d<=121),'NPC inicial perto do jogador (lane inclusa)');

let maxPasso=0,antes=sim.pedestrians.map(p=>p.p.slice());
for(let i=0;i<60*300;i++){
  sim.updatePedestrians(1/60,null);
  sim.pedestrians.forEach((p,j)=>{
    maxPasso=Math.max(maxPasso,Math.hypot(p.p[0]-antes[j][0],p.p[2]-antes[j][2]));
    antes[j]=p.p.slice();
  });
  if(sim.metrics.pedestrianCrossings>=1)break;
}
const snap=sim.snapshot();
console.log(JSON.stringify({
  chegadas:sim.metrics.pedestrianCrossings,
  passo_max_m:Math.round(maxPasso*1000)/1000,
  pedestres:snap.pedestrians.map(p=>({estado:p.estado,walked:Math.round(p.walked),destino:p.destino})),
},null,1));
assert.ok(sim.metrics.pedestrianCrossings>=1,'pelo menos 1 chegada completa');
assert.ok(maxPasso<1,'sem teleporte');
assert.ok(snap.pedestrians.every(p=>p.position.every(Number.isFinite)));
console.log('prova-spawns-npc-reais OK');
