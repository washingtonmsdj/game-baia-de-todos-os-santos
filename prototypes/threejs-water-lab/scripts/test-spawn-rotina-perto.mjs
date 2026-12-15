// Spawn perto do jogador x rotina praca/mercado/elevador (rodada 6):
// a rotina nao sobrescreve o spawn autoral. No grafo real atual os POIs
// ficam num componente sem ligacao pedonal com o componente do spawn
// (Cidade Baixa x Cidade Alta), entao nenhum NPC de rotina pode nascer
// longe: todos nascem nos pares autorais (<=121 m) e a rotina fica
// declarada nao-aplicada. Quando a costura entrar no grafo, aplicadas
// sobe sozinho e o NPC nasce perto andando ate a primeira parada.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepararFontePedonal} from '../src/simulation/pedestrianSource.js';
import {UrbanSimulation} from '../src/simulation/urban.js';

const real=JSON.parse(readFileSync(new URL('../public/world/pedestrian-runtime.json',import.meta.url),'utf8'));
const config=JSON.parse(readFileSync(new URL('../public/data/urban_slice.json',import.meta.url),'utf8'));
const fonte=prepararFontePedonal({real,config});
assert.equal(fonte.fonte,'real-drapeado');

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};

const sim=new UrbanSimulation(config,4.8,fonte);
const dist=sim.pedestrians.map(p=>Math.hypot(p.p[0]-config.spawn[0],p.p[2]-config.spawn[2]));
console.log('  dist_inicial_jogador_m',dist.map(d=>Math.round(d*10)/10));
ok('todo NPC inicial nasce a <=121 m do jogador (rotina inclusa)',()=>{
  assert.ok(dist.every(d=>d<=121),dist.join(','));
});

const snap=sim.snapshot();
console.log('  rotinasNPC',JSON.stringify(snap.rotinasNPC));
ok('rotina nao-aplicada declarada com motivo, sem fingir vida longe',()=>{
  assert.equal(snap.rotinasNPC.ok,true);
  assert.equal(snap.rotinasNPC.aplicadas,0);
  assert.equal(snap.rotinasNPC.motivoNaoAplicada,'poi-inalcancavel-do-spawn-autoral');
  assert.ok(snap.pedestrians.every(p=>p.rotina===null));
});

ok('NPCs andam a partir do spawn perto, sem teleporte',()=>{
  let maxPasso=0,antes=sim.pedestrians.map(p=>p.p.slice());
  for(let i=0;i<60*120;i++){
    sim.updatePedestrians(1/60,null);
    sim.pedestrians.forEach((p,j)=>{
      maxPasso=Math.max(maxPasso,Math.hypot(p.p[0]-antes[j][0],p.p[2]-antes[j][2]));
      antes[j]=p.p.slice();
    });
  }
  assert.ok(maxPasso<1,`passo max ${maxPasso}`);
  assert.ok(sim.pedestrians.some(p=>p.walked>20),'alguem andou de verdade');
});
console.log(`${n}/${n} verdes`);
