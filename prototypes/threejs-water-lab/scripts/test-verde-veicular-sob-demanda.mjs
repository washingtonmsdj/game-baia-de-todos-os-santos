// Verde veicular sob demanda (actuated): o parado maximo do carro
// (44,7 s medido) era vermelho esperando verde vazio do outro grupo,
// nao fila de descarga -- nos piores episodios o verde proprio parado
// era ~0. Em 240 s viagens tempo fixo, o verde main somava 65,5 s com
// 43,6 s sem carro na aproximacao, 36,6 s disso com fila side
// esperando. Correcao em urban.js: gap-out do verde main/side apos
// minimo de 5 s com aproximacao vazia (detector 20 m) por 2 s e demanda
// conflitante esperando; amarelo/allRed/clearance intactos e fase ped
// nao encurta. config.veiculoSobDemanda===false volta ao tempo fixo.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {UrbanSimulation} from '../src/simulation/urban.js';
import {prepararFonteCalcada} from '../src/simulation/sidewalkSource.js';
import {gerarViagensIa,planejarProximaViagemIa} from '../src/roadNetwork.js';

const doc=JSON.parse(readFileSync(new URL('../public/data/sidewalk-network.json',import.meta.url),'utf8'));
const rede=JSON.parse(readFileSync(new URL('../public/data/road-network.json',import.meta.url),'utf8'));
const fixture=JSON.parse(readFileSync(new URL('../fixtures/urban_slice.routes.json',import.meta.url),'utf8'));
const fases=[{name:'Chile',group:'main',seconds:14},{name:'Amarelo',group:'mainAmber',seconds:3},
  {name:'Limpeza',group:'allRed',seconds:2},{name:'Vassouras',group:'side',seconds:12},
  {name:'Amarelo',group:'sideAmber',seconds:3},{name:'Limpeza',group:'allRed',seconds:2},
  {name:'Travessia',group:'ped',seconds:12},{name:'Limpeza ped',group:'allRed',seconds:3}];
let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};

function rodar(modo,extra={}){
  const config={signals:rede.signals,junction:rede.junction,
    crossing:{points:rede.crossings[0].points},phases:fases,routes:fixture.routes,veiculoSkipSemDemanda:false,...extra};
  if(modo==='viagens'){
    config.viagens=gerarViagensIa(rede,{quantidade:8}).viagens;
    config.planejarProximaViagem=({carId,origem,sequencia})=>planejarProximaViagemIa(rede,{carId,origem,sequencia});
  }
  const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},prepararFonteCalcada({doc,config,quantidade:6}),null);
  let paradoMax=0,esperaTotal=0,esperaPedMax=0;const esperaPed={};
  for(let i=0;i<240*60;i++){
    sim.update(1/60,null);
    for(const c of sim.cars){
      if(c.estadoViagem==='espera-destino'||c.estadoViagem==='sem-destino')continue;
      paradoMax=Math.max(paradoMax,c.wait);
      if(c.wait>0)esperaTotal+=1/60;
    }
    for(const p of sim.pedestrians){
      if(p.estado==='aguardando-sinal'){esperaPed[p.id]=(esperaPed[p.id]??0)+1/60;esperaPedMax=Math.max(esperaPedMax,esperaPed[p.id]);}
      else esperaPed[p.id]=0;
    }
  }
  return {sim,paradoMax,esperaTotal,esperaPedMax,m:sim.metrics};
}

ok('snapshot declara demanda veicular e tempo fixo desliga o gap-out',()=>{
  const config={signals:rede.signals,junction:rede.junction,
    crossing:{points:rede.crossings[0].points},phases:fases,routes:fixture.routes,
    veiculoSobDemanda:false};
  const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},prepararFonteCalcada({doc,config,quantidade:6}),null);
  for(let i=0;i<60*60;i++)sim.update(1/60,null);
  assert.equal(sim.metrics.veiculoGapOuts,0);
  const snap=sim.snapshot();
  assert.equal(snap.veiculoDemand.sobDemanda,false);
  assert.ok(Number.isInteger(snap.veiculoDemand.main)&&Number.isInteger(snap.veiculoDemand.side));
});

const fixo=rodar('viagens',{veiculoSobDemanda:false});
const demanda=rodar('viagens');
console.log(`  viagens240 fixo paradoMax=${fixo.paradoMax.toFixed(1)} espera=${fixo.esperaTotal.toFixed(0)} viagens=${fixo.m.viagensConcluidas} ped=${fixo.m.pedestrianCrossings} esperaPed=${fixo.esperaPedMax.toFixed(1)}`);
console.log(`  viagens240 demanda paradoMax=${demanda.paradoMax.toFixed(1)} espera=${demanda.esperaTotal.toFixed(0)} viagens=${demanda.m.viagensConcluidas} ped=${demanda.m.pedestrianCrossings} esperaPed=${demanda.esperaPedMax.toFixed(1)} gapOuts=${demanda.m.veiculoGapOuts} saved=${demanda.m.veiculoSavedSeconds.toFixed(1)}`);
ok('viagens 240 s: parado maximo e espera total caem sem perder fluxo',()=>{
  assert.ok(demanda.m.veiculoGapOuts>0,'gap-out aconteceu');
  assert.ok(demanda.paradoMax<fixo.paradoMax-8,`paradoMax ${demanda.paradoMax.toFixed(1)} vs fixo ${fixo.paradoMax.toFixed(1)}`);
  assert.ok(demanda.esperaTotal<fixo.esperaTotal*0.8,`espera ${demanda.esperaTotal.toFixed(0)} vs ${fixo.esperaTotal.toFixed(0)}`);
  assert.ok(demanda.m.viagensConcluidas>=fixo.m.viagensConcluidas,'viagens nao caem');
  assert.ok(demanda.m.pedestrianCrossings>=fixo.m.pedestrianCrossings,'travessias nao caem');
  assert.ok(demanda.esperaPedMax<=fixo.esperaPedMax+1,'espera ped nao piora');
  assert.equal(demanda.m.overlaps,0);assert.equal(demanda.m.redViolations,0);
});

const fechadas=rodar('fechadas');
console.log(`  fechadas240 demanda paradoMax=${fechadas.paradoMax.toFixed(1)} espera=${fechadas.esperaTotal.toFixed(0)} laps=${fechadas.m.laps} ped=${fechadas.m.pedestrianCrossings} esperaPed=${fechadas.esperaPedMax.toFixed(1)} gapOuts=${fechadas.m.veiculoGapOuts}`);
ok('rotas fechadas 240 s: sem overlap/vermelho e fluxo vivo',()=>{
  assert.equal(fechadas.m.overlaps,0);assert.equal(fechadas.m.redViolations,0);
  assert.ok(fechadas.m.laps>=17,`laps ${fechadas.m.laps}`);
  assert.ok(fechadas.m.pedestrianCrossings>0);
  assert.ok(fechadas.paradoMax<40,`paradoMax ${fechadas.paradoMax.toFixed(1)} (fixo 44,9)`);
});
console.log(`${n}/${n} verdes`);
