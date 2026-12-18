// Overlap carro-carro com dt variavel (medido no vivo headless: overlaps
// 0 -> 56; deterministico de viagens a 60 Hz seguia 0). Causa real, achada
// nas rotas FECHADAS do slice (config padrao sem ?viagem=1): carro parado
// na linha de parada creepava 0,033 m/s -- a velocidade era zerada DEPOIS
// de calcular o move, entao a aceleracao de um passo (2*dt) virava avanco
// constante; ao cruzar a linha, o gap dava a volta no modulo da rota
// fechada, a restricao sumia e o carro entrava no cruzamento na fase
// conflitante (42 overlaps em 120 s a 1/60, primeiro em t=23,1 s).
// Correcao: move=0 parado na restricao + subpasso fixo <=1/60 no update.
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

function novaSim(modo){
  const config={signals:rede.signals,junction:rede.junction,
    crossing:{points:rede.crossings[0].points},phases:fases,routes:fixture.routes};
  if(modo==='viagens'){
    config.viagens=gerarViagensIa(rede,{quantidade:8}).viagens;
    config.planejarProximaViagem=({carId,origem,sequencia})=>planejarProximaViagemIa(rede,{carId,origem,sequencia});
  }
  return new UrbanSimulation(config,{comprimento:4.8,largura:2.05},prepararFonteCalcada({doc,config,quantidade:6}),null);
}
function rodar(modo,dtFn,segundos){
  const sim=novaSim(modo);let t=0,i=0;
  while(t<segundos-1e-9){const dt=Math.min(dtFn(i),segundos-t);sim.update(dt,null);t+=dt;i++;}
  return sim.metrics;
}
const jitter=()=>{let seed=7;return ()=>{seed=(seed*1103515245+12345)%2147483648;return 0.01+(seed/2147483648)*0.24;};};

for(const [nome,dtFn] of [['1/60',()=>1/60],['1/4',()=>1/4],['jitter',jitter()]]){
  ok(`rotas fechadas dt ${nome}: 120 s sem overlap nem vermelho`,()=>{
    const m=rodar('fechadas',dtFn,120);
    console.log('  fechadas',nome,'overlaps',m.overlaps,'red',m.redViolations,'laps',m.laps,'ped',m.pedestrianCrossings);
    assert.equal(m.overlaps,0);
    assert.equal(m.redViolations,0);
    assert.ok(m.laps>=8,`fluxo vivo, laps ${m.laps}`);
    assert.ok(m.pedestrianCrossings>0);
  });
}
for(const [nome,dtFn] of [['1/4',()=>1/4],['jitter',jitter()]]){
  ok(`viagens IA dt ${nome}: 120 s sem overlap nem vermelho`,()=>{
    const m=rodar('viagens',dtFn,120);
    console.log('  viagens',nome,'overlaps',m.overlaps,'red',m.redViolations,'viagens',m.viagensConcluidas,'ped',m.pedestrianCrossings);
    assert.equal(m.overlaps,0);
    assert.equal(m.redViolations,0);
    assert.ok(m.viagensConcluidas>0);
  });
}
console.log(`${n}/${n} verdes`);
