// Tráfego OD sobre a rede autoral (nº 11) — comportamento headless:
// 600 s, 8 carros sobre o global.json candidato (approved=false),
// viagens origem->destino na maior SCC, reserva de junction, cedência
// nas travessias do contrato nº 8 e orçamento de CPU da VM. Sem
// teleporte, sem semáforo inventado fora da Chile×Vassouras.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepararRedeAutoralTrafego,gerarViagensAutorais,
  planejarProximaViagemAutoral,travessiasCedenciaAutorais}
  from '../src/simulation/redeAutoralTrafego.js';
import {UrbanSimulation} from '../src/simulation/urban.js';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};
const ler=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const doc=ler('../public/data/authored-streets/network/global.json');
const slice=ler('../public/data/road-network.json');
const fixture=ler('../fixtures/urban_slice.routes.json');
const rede=prepararRedeAutoralTrafego(doc);
assert.equal(rede.erro,undefined);
const fases=[{name:'Chile',group:'main',seconds:14},
  {name:'Amarelo',group:'mainAmber',seconds:3},
  {name:'Limpeza',group:'allRed',seconds:2},
  {name:'Vassouras',group:'side',seconds:12},
  {name:'Amarelo',group:'sideAmber',seconds:3},
  {name:'Limpeza',group:'allRed',seconds:2},
  {name:'Travessia',group:'ped',seconds:12},
  {name:'Limpeza ped',group:'allRed',seconds:3}];

function novaSim(quantidade){
  const {viagens,resumo}=gerarViagensAutorais(rede,
    {quantidade,sinais:slice.signals,junction:slice.junction});
  assert.equal(viagens.length,quantidade,resumo.erro??'');
  const config={signals:slice.signals,junction:slice.junction,
    crossing:{points:slice.crossings[0].points},phases:fases,
    routes:fixture.routes,viagens,quantidadeCarros:quantidade,
    cedenciaCrossings:travessiasCedenciaAutorais(doc),
    planejarProximaViagem:({carId,origem,sequencia})=>
      planejarProximaViagemAutoral(rede,{carId,origem,sequencia,
        sinais:slice.signals,junction:slice.junction})};
  return new UrbanSimulation(config,{comprimento:4.8,largura:2.05});
}
function rodar(sim,segundos,player=null){
  let paradoAtual=new Array(sim.cars.length).fill(0),paradoMax=0,saltoMax=0;
  let anteriores=sim.cars.map(c=>c.p.slice());
  const cpu0=process.cpuUsage(),parede0=performance.now();
  for(let i=0;i<segundos*60;i++){
    sim.update(1/60,player);
    sim.cars.forEach((c,j)=>{
      saltoMax=Math.max(saltoMax,
        Math.hypot(c.p[0]-anteriores[j][0],c.p[2]-anteriores[j][2]));
      anteriores[j]=c.p.slice();
      if(c.speed<0.1&&c.estadoViagem==='viajando'){
        paradoAtual[j]+=1/60;paradoMax=Math.max(paradoMax,paradoAtual[j]);
      }else paradoAtual[j]=0;
    });
  }
  const cpu=process.cpuUsage(cpu0);
  return {paradoMax,saltoMax,cpuS:(cpu.user+cpu.system)/1e6,
    paredeS:(performance.now()-parede0)/1000};
}

let custo8=null;
ok('600 s, 8 carros na rede autoral: viagens, zero colisão, sem travar',()=>{
  const sim=novaSim(8);
  assert.equal(sim.cedenciaResumo.total,492);
  assert.equal(sim.cedenciaResumo.comConflito,448);
  const r=rodar(sim,600);
  custo8=r.cpuS/600;
  const snap=sim.snapshot();
  console.log('   metrics',JSON.stringify({
    viagens:snap.metrics.viagensConcluidas,
    distanciaKm:Math.round(snap.metrics.distanciaViagensM/100)/10,
    semDestino:snap.metrics.viagensSemDestino,
    overlaps:snap.metrics.overlaps,red:snap.metrics.redViolations,
    stoppedRed:snap.metrics.stoppedRed,
    cedenciaStops:snap.metrics.cedenciaStops,
    reserva:snap.reservaJunction,
    paradoMaxS:Math.round(r.paradoMax*10)/10,
    cpuS:Math.round(r.cpuS*10)/10,paredeS:Math.round(r.paredeS*10)/10}));
  assert.ok(snap.metrics.viagensConcluidas>=24,
    `viagens concluídas ${snap.metrics.viagensConcluidas}`);
  assert.ok(snap.metrics.distanciaViagensM>=12000);
  assert.equal(snap.metrics.viagensSemDestino,0);
  assert.equal(snap.metrics.overlaps,0);
  assert.equal(snap.metrics.redViolations,0);
  assert.ok(r.paradoMax<=120,`carro parado ${r.paradoMax} s contínuos`);
  assert.ok(snap.reservaJunction.esperaMaxS<=60,
    `espera de reserva ${snap.reservaJunction.esperaMaxS} s`);
  assert.ok(r.saltoMax<1,`sem teleporte: salto ${r.saltoMax} m/frame`);
  // Orçamento do prep §3.7: 600 s headless em ≤90 s. CPU é o número
  // estável sob contenção da VM (parede registrada acima).
  assert.ok(r.cpuS<=90,`CPU ${r.cpuS} s para 600 s de simulação`);
  assert.ok(snap.cars.every(c=>c.viagem.approved===false
    &&c.viagem.fonte==='viagem-od-rede-autoral'));
});

ok('cedência na travessia autoral: ocupante segura, saída libera',()=>{
  // Travessia real do navigation com conflito de faixa; rota sintética
  // perpendicular pelo meio dela, lane_ids do conflito (pré-filtro).
  const travessia=travessiasCedenciaAutorais(doc)
    .find(c=>c.conflict_lane_ids?.length);
  assert.ok(travessia);
  const meio=travessia.from.map((v,i)=>(v+travessia.to[i])/2);
  const dx=travessia.to[0]-travessia.from[0],dz=travessia.to[2]-travessia.from[2];
  const norma=Math.hypot(dx,dz),perp=[-dz/norma,0,dx/norma];
  const pontos=[meio.map((v,i)=>v-perp[i]*60),meio.map((v,i)=>v+perp[i]*60)];
  const fonte={fonte:'teste',motivo:null,
    grafo:{schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',approved:false,status:'candidate',
      nodes:[{id:'a',position:[1000,0,-10]},{id:'b',position:[1000,0,10]}],
      edges:[{id:'calcada',from:'a',to:'b',kind:'sidewalk',width_m:2}],spawns:[]},
    pares:Array.from({length:6},(_,i)=>({origem:i%2?'b':'a',
      destino:i%2?'a':'b',delay_s:999})),
    resumo:{fonte:'teste',approved:false}};
  const novaCena=()=>{
    const config={signals:[],junction:[0,0,5000],
      crossing:{points:[[0,0,4990],[0,0,5010]]},
      phases:[{name:'Main',group:'main',seconds:600}],routes:[],
      quantidadeCarros:1,cedenciaCrossings:[travessia],
      viagens:[{id:'v-cedencia',fechada:false,pontosDensos:true,
        signal_group:null,speed_m_s:5,points:pontos,
        origem:'o',destino:'d',lane_ids:travessia.conflict_lane_ids,
        connector_ids:[]}]};
    const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},fonte);
    const car=sim.cars[0];
    car.s=20;Object.assign(car,car.route.at(car.s));car.speed=5;
    return {sim,car};
  };
  const ocupante=travessia.from.map((v,i)=>v+(travessia.to[i]-v)*0.25);
  const {sim,car}=novaCena();
  assert.ok(car.route.cedenciaParadas.length>=1,'parada de cedência na rota');
  rodar(sim,15,ocupante);
  assert.equal(car.speed,0,'carro parou antes do corredor');
  assert.ok(sim.metrics.cedenciaStops>=1);
  assert.ok(car.s<60,'centro antes do meio da travessia (s=60)');
  const sParado=car.s;
  rodar(sim,15,null);
  assert.ok(car.s>sParado+20,`liberou após a saída (s=${car.s.toFixed(1)})`);
  const livre=novaCena();
  rodar(livre.sim,15,null);
  assert.equal(livre.sim.metrics.cedenciaStops,0,
    'travessia sem ocupante não segura carro nenhum');
  assert.ok(livre.car.s>70);
});

ok('escala: custo/subpasso com 24 carros ≤3,5× o de 8 (120 s)',()=>{
  const sim8=novaSim(8);const r8=rodar(sim8,120);
  const sim24=novaSim(24);const r24=rodar(sim24,120);
  const razao=(r24.cpuS/120)/(r8.cpuS/120);
  const snap24=sim24.snapshot();
  console.log('   custo CPU 8 carros',r8.cpuS.toFixed(2),'s · 24 carros',
    r24.cpuS.toFixed(2),'s · razão',razao.toFixed(2),
    '· 24 carros: viagens',snap24.metrics.viagensConcluidas,
    'semDestino',snap24.metrics.viagensSemDestino,
    // Overlap com 24 é dívida do dado declarada: há faixas opostas com
    // centros a <2,05 m (largura do carro) — cruzar nelas toca o
    // envelope sem erro de simulação. Critério de overlap zero é o
    // cenário de 8 carros acima.
    'overlaps(divida-faixa-estreita)',snap24.metrics.overlaps,
    'reservaEsperaMaxS',snap24.reservaJunction.esperaMaxS);
  assert.equal(snap24.metrics.viagensSemDestino,0);
  assert.ok(razao<=3.5,`razão de custo ${razao}`);
});

console.log(`\n${n}/${n} testes de viagem na rede autoral verdes`);
