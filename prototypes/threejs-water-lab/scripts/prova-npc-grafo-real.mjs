// Prova com o grafo real instalado: node scripts/prova-npc-grafo-real.mjs
// Lê public/world/pedestrian-runtime.json + public/data/urban_slice.json,
// prepara a fonte, simula os 6 NPCs e imprime o resumo. Sem browser.
import {readFileSync} from 'node:fs';
import {prepararFontePedonal} from '../src/simulation/pedestrianSource.js';
import {UrbanSimulation} from '../src/simulation/urban.js';
import {parseJsonEstrito} from '../src/runtime/jsonEstrito.mjs';

// Parser estrito SSOT: approved/status duplicados não lavam o dado
// real com a última chave vencendo (asserts abaixo leem o aprovado).
const real=parseJsonEstrito(readFileSync(new URL('../public/world/pedestrian-runtime.json',import.meta.url),'utf8'));
const config=parseJsonEstrito(readFileSync(new URL('../public/data/urban_slice.json',import.meta.url),'utf8'));
const fonte=prepararFontePedonal({real,config});
console.log('fonte',JSON.stringify(fonte.resumo,null,1));
if(fonte.fonte!=='real-drapeado'){console.error('FALHOU: caiu para slice:',fonte.motivo);process.exit(1);}
const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},fonte);
let maxPasso=0,antes=sim.pedestrians.map(p=>p.p.slice());
for(let i=0;i<60*600;i++){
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
  pedestres:snap.pedestrians.map(p=>({estado:p.estado,walked:Math.round(p.walked),pos:p.position.map(v=>Math.round(v))})),
},null,1));
if(!(sim.metrics.pedestrianCrossings>=1&&maxPasso<1&&snap.pedestrians.every(p=>p.position.every(Number.isFinite))))
  process.exit(1);
console.log('prova-npc-grafo-real OK');
