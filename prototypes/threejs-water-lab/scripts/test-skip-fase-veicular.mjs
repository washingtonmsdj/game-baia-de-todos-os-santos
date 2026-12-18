// Skip de fase veicular sem demanda ja no inicio do verde (rodada 5):
// se ao chegar a vez do grupo nao ha carro a <=45 m da linha de parada
// e ha demanda conflitante esperando (outro grupo ou pedestre), verde
// e amarelo do grupo sao pulados; allRed/clearance seguinte roda
// inteiro e a fase ped nao e cortada. Sem conflito nao pula.
// A/B viagens 240 s: espera total 300->285 s, viagens 32->34, ped
// 14=14, overlaps/red 0; parado max sobe 28,2->46,5 s (alinhamento:
// quem chega logo apos o skip espera o ciclo) -- troca declarada,
// config.veiculoSkipSemDemanda===false volta ao gap-out da rodada 4.
// Fechadas: zero skips (sempre ha demanda no inicio), identico a base.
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
  let esperaTotal=0;
  for(let i=0;i<240*60;i++){
    sim.update(1/60,null);
    for(const c of sim.cars){
      if(c.estadoViagem==='espera-destino'||c.estadoViagem==='sem-destino')continue;
      if(c.wait>0)esperaTotal+=1/60;
    }
  }
  return {sim,esperaTotal,m:sim.metrics};
}

ok('snapshot declara o skip e desligar zera os skips',()=>{
  const sem=rodar('viagens',{veiculoSkipSemDemanda:false});
  assert.equal(sem.m.veiculoSkips,0);
  assert.equal(sem.sim.snapshot().veiculoDemand.skipSemDemanda,false);
});

const base=rodar('viagens',{veiculoSkipSemDemanda:false});
const skip=rodar('viagens');
console.log(`  viagens240 base espera=${base.esperaTotal.toFixed(0)} viagens=${base.m.viagensConcluidas} ped=${base.m.pedestrianCrossings}`);
console.log(`  viagens240 skip espera=${skip.esperaTotal.toFixed(0)} viagens=${skip.m.viagensConcluidas} ped=${skip.m.pedestrianCrossings} skips=${skip.m.veiculoSkips} skipped=${skip.m.veiculoSkippedSeconds.toFixed(0)}s`);
ok('viagens 240 s: skip acontece, espera total cai, ped nao e cortado',()=>{
  assert.ok(skip.m.veiculoSkips>0,'skip aconteceu');
  assert.ok(skip.esperaTotal<base.esperaTotal,`espera ${skip.esperaTotal.toFixed(0)} vs base ${base.esperaTotal.toFixed(0)}`);
  assert.ok(skip.m.viagensConcluidas>=base.m.viagensConcluidas,'viagens nao caem');
  assert.ok(skip.m.pedestrianCrossings>=base.m.pedestrianCrossings,'travessias nao caem');
  assert.equal(skip.m.overlaps,0);assert.equal(skip.m.redViolations,0);
  assert.equal(skip.sim.snapshot().veiculoDemand.skipSemDemanda,true);
});

const fechadas=rodar('fechadas');
console.log(`  fechadas240 skip laps=${fechadas.m.laps} ped=${fechadas.m.pedestrianCrossings} skips=${fechadas.m.veiculoSkips}`);
ok('rotas fechadas 240 s: sem skip (sempre ha demanda), sem overlap/vermelho',()=>{
  assert.equal(fechadas.m.veiculoSkips,0);
  assert.equal(fechadas.m.overlaps,0);assert.equal(fechadas.m.redViolations,0);
  assert.ok(fechadas.m.laps>=17,`laps ${fechadas.m.laps}`);
  assert.ok(fechadas.m.pedestrianCrossings>0);
});
console.log(`${n}/${n} verdes`);
