// Guarda de espera maxima + recall (rodada 6): grupo pulado pelo skip
// ganha recall no proximo verde (gap-out so com aproximacao vazia no
// detector largo de 45 m) e carro conflitante parado ha >=30 s termina
// o verde corrente apos o minimo -- veicular so com a aproximacao
// propria vazia (cortar descarga piora a espera total, medido), ped so
// com travessia vazia. A/B viagens 240 s: parado max 46,5->38,8 s,
// espera total 285->261 s, viagens 34=34, overlaps/red 0.
// config.veiculoEsperaMaxS/PedS===false desliga a guarda (recall fica).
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
    crossing:{points:rede.crossings[0].points},phases:fases,routes:fixture.routes,...extra};
  if(modo==='viagens'){
    config.viagens=gerarViagensIa(rede,{quantidade:8}).viagens;
    config.planejarProximaViagem=({carId,origem,sequencia})=>planejarProximaViagemIa(rede,{carId,origem,sequencia});
  }
  const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},prepararFonteCalcada({doc,config,quantidade:6}),null);
  let esperaTotal=0,paradoMax=0;
  for(let i=0;i<240*60;i++){
    sim.update(1/60,null);
    for(const c of sim.cars){
      if(c.estadoViagem==='espera-destino'||c.estadoViagem==='sem-destino')continue;
      if(c.wait>0){esperaTotal+=1/60;paradoMax=Math.max(paradoMax,c.wait);}
    }
  }
  return {sim,esperaTotal,paradoMax,m:sim.metrics};
}

const semGuarda=rodar('viagens',{veiculoEsperaMaxS:false,veiculoEsperaMaxPedS:false});
const guarda=rodar('viagens');
console.log(`  viagens240 sem-guarda paradoMax=${semGuarda.paradoMax.toFixed(1)} espera=${semGuarda.esperaTotal.toFixed(0)} viagens=${semGuarda.m.viagensConcluidas} recalls=${semGuarda.m.veiculoRecalls}`);
console.log(`  viagens240 guarda     paradoMax=${guarda.paradoMax.toFixed(1)} espera=${guarda.esperaTotal.toFixed(0)} viagens=${guarda.m.viagensConcluidas} recalls=${guarda.m.veiculoRecalls} forceOffs=${guarda.m.veiculoForceOffs}`);
ok('desligar a guarda zera force-offs; recall do skip continua',()=>{
  assert.equal(semGuarda.m.veiculoForceOffs,0);
  assert.ok(semGuarda.m.veiculoRecalls>0,'recall aconteceu');
  assert.equal(semGuarda.sim.snapshot().veiculoDemand.esperaMaxS,null);
});
ok('guarda ataca o parado maximo sem perder espera total nem viagens',()=>{
  assert.ok(guarda.m.veiculoForceOffs>0,'force-off aconteceu');
  assert.ok(guarda.paradoMax<semGuarda.paradoMax,`paradoMax ${guarda.paradoMax.toFixed(1)} vs ${semGuarda.paradoMax.toFixed(1)}`);
  assert.ok(guarda.esperaTotal<semGuarda.esperaTotal,`espera ${guarda.esperaTotal.toFixed(0)} vs ${semGuarda.esperaTotal.toFixed(0)}`);
  assert.ok(guarda.m.viagensConcluidas>=semGuarda.m.viagensConcluidas);
  assert.ok(guarda.m.pedestrianCrossings>=semGuarda.m.pedestrianCrossings,'travessias nao caem');
  assert.equal(guarda.m.overlaps,0);assert.equal(guarda.m.redViolations,0);
  const vd=guarda.sim.snapshot().veiculoDemand;
  assert.equal(vd.esperaMaxS,30);assert.equal(vd.esperaMaxPedS,30);
});
const fechadas=rodar('fechadas');
console.log(`  fechadas240 guarda laps=${fechadas.m.laps} ped=${fechadas.m.pedestrianCrossings} forceOffs=${fechadas.m.veiculoForceOffs}`);
ok('rotas fechadas 240 s: sem overlap/vermelho com a guarda ligada',()=>{
  assert.equal(fechadas.m.overlaps,0);assert.equal(fechadas.m.redViolations,0);
  assert.ok(fechadas.m.laps>=17,`laps ${fechadas.m.laps}`);
  assert.ok(fechadas.m.pedestrianCrossings>0);
});
console.log(`${n}/${n} verdes`);
