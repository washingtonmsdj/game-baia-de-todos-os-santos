// Runtime consome signal-nodes: gate ped fail-closed com fase curta,
// fallback declarado com dado ausente/invalido/velho. Dado real regenerado
// com fase ped 12 s (ciclo 51 s): gate aberto, NPC atravessa no verde.
// No repo, integra com UrbanSimulation real.
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {validarSignalNodes,prepararSignalNodes,carregarSignalNodes,estadoDosFocos} from '../src/simulation/signalNodes.js';

const doc=JSON.parse(readFileSync(new URL('../public/data/signal-nodes.json',import.meta.url),'utf8'));
const sliceUrl=new URL('../public/data/urban_slice.json',import.meta.url);
const config=existsSync(sliceUrl)?JSON.parse(readFileSync(sliceUrl,'utf8'))
  :{id:doc.source_slice,phases:doc.phases,crossing:{id:doc.crossing.id,points:doc.nodes.map(n=>n.position)}};
const clone=(v)=>JSON.parse(JSON.stringify(v));
let n=0;const ok=(nome,fn)=>{fn();n++;console.log(`ok ${n} - ${nome}`);};

ok('doc real valido contra o slice',()=>{
  const v=validarSignalNodes(doc,config,doc.provenance.source_sha256);
  assert.deepEqual(v.erros,[]);assert.equal(v.ok,true);
});
ok('dado real 12 s: gate aberto, ped verde na fase ped',()=>{
  assert.equal(doc.timing.ped_phase_s,12);assert.equal(doc.timing.ped_phase_ok,true);
  assert.equal(config.phases.find(p=>p.group==='ped').seconds,12);
  assert.equal(config.phases.reduce((s,p)=>s+p.seconds,0),51);
  const gate=prepararSignalNodes(doc,config,doc.provenance.source_sha256);
  assert.equal(gate.fonte,'signal-nodes');assert.equal(gate.pedPhaseOk,true);
  assert.equal(estadoDosFocos(gate,'ped').ped,'green');
  assert.equal(estadoDosFocos(gate,'main').main,'green');
  assert.equal(estadoDosFocos(gate,'main').ped,'red');
});
ok('gate fechado sintetico: ped 10 s trava entrada pedonal',()=>{
  const d=clone(doc),c=clone(config);
  d.phases.find(p=>p.group==='ped').seconds=10;c.phases.find(p=>p.group==='ped').seconds=10;
  d.timing.ped_phase_s=10;d.timing.ped_phase_ok=false;
  const gate=prepararSignalNodes(d,c);
  assert.equal(gate.fonte,'signal-nodes');assert.equal(gate.pedPhaseOk,false);
  assert.equal(estadoDosFocos(gate,'ped').ped,'red');
  assert.equal(estadoDosFocos(gate,'main').main,'green');
  assert.match(gate.motivo,/gate ped fechado/);
});
ok('sem conflito ped+carro em nenhuma fase',()=>{
  const gate=prepararSignalNodes(doc,config);
  for(const p of doc.phases){const f=estadoDosFocos(gate,p.group);
    assert.ok(!(f.ped==='green'&&(f.main==='green'||f.side==='green')),p.group);}
});
ok('fase ped 12 s abre o gate',()=>{
  const d=clone(doc),c=clone(config);
  d.phases.find(p=>p.group==='ped').seconds=12;c.phases.find(p=>p.group==='ped').seconds=12;
  d.timing.ped_phase_s=12;d.timing.ped_phase_ok=true;
  const gate=prepararSignalNodes(d,c);
  assert.equal(gate.fonte,'signal-nodes');assert.equal(gate.pedPhaseOk,true);
  assert.equal(estadoDosFocos(gate,'ped').ped,'green');
});
ok('sha de proveniencia velho = fallback declarado',()=>{
  const gate=prepararSignalNodes(doc,config,'0'.repeat(64));
  assert.equal(gate.fonte,'fallback-slice');assert.match(gate.motivo,/velho/);
});
ok('fases divergentes do slice = fallback',()=>{
  const d=clone(doc);d.phases[0].seconds=99;
  assert.equal(prepararSignalNodes(d,config).fonte,'fallback-slice');
});
ok('ausente = fallback sem travar',()=>{
  const gate=prepararSignalNodes(null,config);
  assert.equal(gate.fonte,'fallback-slice');assert.equal(estadoDosFocos(gate,'ped').ped,'green');
});
ok('ambar pedonal reprova',()=>{
  const d=clone(doc);d.heads.find(h=>h.group==='ped').lamps.push('amber');
  assert.equal(validarSignalNodes(d,config).ok,false);
});
ok('timing inconsistente reprova',()=>{
  const d=clone(doc);d.timing.ped_phase_ok=!d.timing.ped_phase_ok;
  assert.equal(validarSignalNodes(d,config).ok,false);
});
ok('foco ped do mesmo lado reprova',()=>{
  const d=clone(doc);const h=d.heads.find(x=>x.group==='ped');
  h.position=doc.nodes.find(x=>x.id===h.waiting_node).position;
  assert.equal(validarSignalNodes(d,config).ok,false);
});
{
  const gate=await carregarSignalNodes(async()=>({ok:true,json:async()=>doc}),{config});
  assert.equal(gate.fonte,'signal-nodes');n++;console.log(`ok ${n} - carregarSignalNodes fetch ok`);
  const falta=await carregarSignalNodes(async()=>({ok:false,status:404}),{config});
  assert.equal(falta.fonte,'fallback-slice');n++;console.log(`ok ${n} - carregarSignalNodes 404 = fallback`);
}
if(existsSync(sliceUrl)){
  const {UrbanSimulation}=await import('../src/simulation/urban.js');
  const gate=prepararSignalNodes(doc,config,doc.provenance.source_sha256);
  const sim=new UrbanSimulation(config,4.8,null,gate);
  let viuFasePed=false,pedVerde=false,pedVerdeForaDaFase=false;
  for(let i=0;i<60*90;i++){sim.update(1/60);
    if(sim.phase.group==='ped'){viuFasePed=true;pedVerde ||= sim.permits('ped');}
    else if(sim.permits('ped'))pedVerdeForaDaFase=true;}
  assert.equal(viuFasePed,true);assert.equal(pedVerde,true);
  assert.equal(pedVerdeForaDaFase,false,'ped so entra na fase ped');
  assert.ok(sim.metrics.pedestrianCrossings>0,'gate aberto deveria atravessar');
  assert.equal(sim.snapshot().signalNodes.ped_phase_ok,true);
  assert.equal(sim.snapshot().signalNodes.ped_phase_s,12);
  assert.equal(sim.snapshot().signalNodes.fonte,'signal-nodes');
  n++;console.log(`ok ${n} - UrbanSimulation 90 s: gate aberto, ${sim.metrics.pedestrianCrossings} travessias, snapshot declara`);
  const d10=clone(doc),c10=clone(config);
  d10.phases.find(p=>p.group==='ped').seconds=10;c10.phases.find(p=>p.group==='ped').seconds=10;
  d10.timing.ped_phase_s=10;d10.timing.ped_phase_ok=false;
  const fechado=new UrbanSimulation(c10,4.8,null,prepararSignalNodes(d10,c10));
  for(let i=0;i<60*70;i++)fechado.update(1/60);
  assert.equal(fechado.metrics.pedestrianCrossings,0);
  assert.equal(fechado.snapshot().signalNodes.ped_phase_ok,false);
  n++;console.log(`ok ${n} - sintetico ped 10 s: gate fechado, 0 travessias/70 s`);
  const livre=new UrbanSimulation(config,4.8,null,null);
  assert.equal(livre.signalGate.fonte,'fallback-slice');
  for(let i=0;i<60*90;i++)livre.update(1/60);
  assert.ok(livre.metrics.pedestrianCrossings>0,'fallback deveria atravessar');
  n++;console.log(`ok ${n} - sem dado: fallback atravessa (${livre.metrics.pedestrianCrossings} travessias/90 s)`);
}
console.log(`${n}/${n} verdes`);
