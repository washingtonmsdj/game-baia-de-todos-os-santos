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
import {prepararFontePedonalAutoral} from '../src/simulation/authoredPedestrianSource.js';
import {UrbanSimulation} from '../src/simulation/urban.js';

const real=JSON.parse(readFileSync(new URL('../public/world/pedestrian-runtime.json',import.meta.url),'utf8'));
const config=JSON.parse(readFileSync(new URL('../public/data/urban_slice.json',import.meta.url),'utf8'));
const fonte=prepararFontePedonal({real,config});
assert.equal(fonte.fonte,'real-drapeado');

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};

const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},fonte);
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
// Nº 12: na rede autoral a costura Alta↔Baixa e a propria malha — a
// trava acima (aplicadas=0) continua valendo p/ npc=real, e aqui a
// expectativa autoral medida e aplicadas=4 com spawn perto. Prova no
// nucleo (adaptador); a fiacao urban/main e patch de integracao.
ok('rede autoral: aplicadas=4 com spawns a <=120 m do jogador',()=>{
  const ruasDoc=JSON.parse(readFileSync(new URL(
    '../public/data/authored-streets/network/global.json',import.meta.url),'utf8'));
  const marcosDoc=JSON.parse(readFileSync(new URL(
    '../public/data/marcos.json',import.meta.url),'utf8'));
  const autoral=prepararFontePedonalAutoral({ruasDoc,ruasFonte:'rede',config,marcosDoc});
  assert.equal(autoral.fonte,'rede-autoral',autoral.motivo);
  assert.equal(autoral.pares.length,6);
  assert.ok(autoral.pares.every(p=>p.dist_jogador_m>=6&&p.dist_jogador_m<=120));
  assert.equal(autoral.resumo.rotinasNPC.aplicadas,4);
  assert.equal(autoral.resumo.rotinasNPC.motivoNaoAplicada,null);
  console.log('  autoral spawns',autoral.pares.map(p=>p.dist_jogador_m),
    'primeirasParadas',JSON.stringify(autoral.resumo.rotinasNPC.primeirasParadas));
});
console.log(`${n}/${n} verdes`);
