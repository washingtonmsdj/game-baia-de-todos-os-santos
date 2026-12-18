import assert from 'node:assert/strict';
import {UrbanSimulation} from '../src/simulation/urban.js';
const config={status:'terrain_review',junction:[0,0,0],
 routes:[{id:'main',signal_group:'main',speed_m_s:8,points:[[-40,0,-20],[40,0,-20],[40,0,-28],[-40,0,-28],[-40,0,-20]]},
         {id:'side',signal_group:'side',speed_m_s:6,points:[[-20,0,-40],[-12,0,-40],[-12,0,40],[-20,0,40],[-20,0,-40]]}],
 signals:[{group:'main',stop_position:[0,0,-20]},{group:'side',stop_position:[-16,0,0]}],
 phases:[{name:'ped',group:'ped',seconds:1000},{name:'main',group:'main',seconds:5}],
 crossing:{points:[[0,0,-4],[0,0,4]]}};
const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05});
assert.equal(sim.pedestrians.length,6);
let crossed=false;
for(let i=0;i<60*90;i++){sim.updatePedestrians(1/60,null);if(sim.pedestrians.some(p=>p.crossing))crossed=true;if(sim.metrics.pedestrianCrossings>=1)break;}
assert(crossed,'pedestre entrou na travessia no verde');
assert(sim.metrics.pedestrianCrossings>=1,'pedestre completou rota por grafo e voltou a esperar');
const snap=sim.snapshot();
assert(snap.pedestrians.every(p=>p.position.every(Number.isFinite)&&p.heading&&p.estado));
console.log('npc-grafo 4/4',JSON.stringify({crossings:sim.metrics.pedestrianCrossings,pedestrians:snap.pedestrians.map(p=>p.estado)}));
