// Teste marcos reais: validacao fail-closed, carga com fallback
// declarado, minimapa sem esticar bounds e bussola com distante.
import assert from 'node:assert/strict';
import {validarMarcos,carregarMarcos,resumoMarcos} from '../src/marcosReais.js';
import {extrairCorredor,estadoMinimapa,desenharMinimapa} from '../src/minimapaCorredor.js';
import {estadoBussola,desenharBussola} from '../src/bussolaMarcos.js';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',nome);};
const doc={schema:'boas/marcos-v1',status:'candidate',approved:false,
  source_file:'public/assets/city/x.glb',source_sha256:'abc',
  marcos:[
    {id:'elevador-lacerda',label:'Elevador Lacerda',position:[-200,68,40],source:'glb-node:X',kind:'elevador'},
    {id:'praca-cairu',label:'Praça Cairu',position:[-260,7,-300],source:'glb-node:Y',kind:'praca'},
    {id:'sem-fonte',label:'Sem fonte',position:[0,0,0]},
    {id:'elevador-lacerda',label:'Duplicado',position:[1,1,1],source:'glb-node:Z'},
    {id:'quebrado',label:'Quebrado',position:[0,0],source:'glb-node:W'},
  ]};
const config={status:'terrain_review',spawn:[-16,68,85],junction:[-28,66,92],
  routes:[{id:'chile',points:[[-16,68,85],[-28,66,92],[0,66,120]]}],
  crossing:{id:'trav',a:[-20,66,90],b:[-10,66,90]},
  signals:[{group:'ped',position:[-24,66,91]}]};

ok('validar aceita so marco com id/label/position/source, sem duplicar',()=>{
  const r=validarMarcos(doc);
  assert.equal(r.loaded,true);assert.deepEqual(r.marcos.map(m=>m.id),['elevador-lacerda','praca-cairu']);
  assert.equal(r.rejeitados.length,3);assert.equal(r.approved,false);assert.equal(r.status,'candidate');
});
ok('schema errado ou documento ausente nao finge marco',()=>{
  assert.equal(validarMarcos(null).loaded,false);
  assert.equal(validarMarcos({schema:'outro',marcos:[]}).loaded,false);
  assert.equal(validarMarcos({schema:'boas/marcos-v1',marcos:[{id:'x'}]}).loaded,false);
});
{
  const r404=await carregarMarcos(async()=>({ok:false,status:404}));
  assert.equal(r404.loaded,false);assert.match(r404.motivo,/404/);
  const rErro=await carregarMarcos(async()=>{throw new Error('rede caiu');});
  assert.equal(rErro.loaded,false);assert.match(rErro.motivo,/rede caiu/);
  const rOk=await carregarMarcos(async()=>({ok:true,json:async()=>doc}));
  assert.equal(rOk.loaded,true);assert.equal(resumoMarcos(rOk).marcos.length,2);
  n++;console.log('ok carga async fallback/ok');
}
ok('minimapa: distante nao estica bounds do circuito',()=>{
  const sem=extrairCorredor(config,null,null);
  const com=extrairCorredor(config,null,validarMarcos(doc));
  assert.deepEqual(com.bounds,sem.bounds);
  assert.deepEqual(com.marcosDistantes.map(m=>m.id),['elevador-lacerda','praca-cairu']);
  const est=estadoMinimapa(com,{jogador:config.spawn,headingRad:0});
  const lac=est.marcosDistantes.find(m=>m.id==='elevador-lacerda');
  assert.ok(Math.abs(lac.distanciaM-Math.hypot(-200+16,40-85))<0.01);
  assert.equal(lac.dentroBounds,false);
  assert.equal(est.marcosFonte,'public/assets/city/x.glb');
});
ok('minimapa sem marcos.json segue como antes, motivo declarado',()=>{
  const c=extrairCorredor(config,null,{loaded:false,marcos:[],motivo:'HTTP 404'});
  assert.deepEqual(c.marcosDistantes,[]);assert.equal(c.marcosMotivo,'HTTP 404');
  assert.ok(c.marcos.map(m=>m.id).includes('spawn'));
});
ok('desenho minimapa com distante nao quebra e rotula distancia',()=>{
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},
    stroke(){},arc(){},fill(){},save(){},restore(){},translate(){},rotate(){},closePath(){},
    strokeRect(){},setLineDash(){},fillText(t){textos.push(t);}};
  const c=extrairCorredor(config,null,validarMarcos(doc));
  const est=estadoMinimapa(c,{jogador:config.spawn,headingRad:0});
  assert.equal(desenharMinimapa(ctx,c,est,180,180),true);
  assert.ok(textos.some(t=>t.startsWith('Elevador Lacerda ')),textos.join('|'));
});
ok('bussola: distante entra com tipo, rumo e distancia reais',()=>{
  const c=extrairCorredor(config,null,validarMarcos(doc));
  // Olhando para oeste (-X): rumo 270; Lacerda fica a oeste-sudoeste.
  const est=estadoBussola(c,{jogador:config.spawn,headingRad:-Math.PI/2});
  const lac=est.marcos.find(m=>m.id==='elevador-lacerda');
  assert.equal(lac.tipo,'distante');assert.ok(lac.distanciaM>180&&lac.distanciaM<200);
  assert.ok(lac.rumoGraus>250&&lac.rumoGraus<290,lac.rumoGraus);
  assert.equal(lac.naVista,true);
  assert.equal(est.marcos.find(m=>m.id==='spawn').tipo,'circuito');
});
ok('desenho bussola rotula distante na janela',()=>{
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},
    stroke(){},fill(){},save(){},restore(){},translate(){},rotate(){},closePath(){},
    fillText(t){textos.push(t);}};
  const c=extrairCorredor(config,null,validarMarcos(doc));
  const est=estadoBussola(c,{jogador:config.spawn,headingRad:-Math.PI/2});
  assert.equal(desenharBussola(ctx,est,360,48),true);
  assert.ok(textos.some(t=>t.startsWith('Elevador Lacerda ')),textos.join('|'));
});
console.log(`${n}/8 marcos-reais ok`);
