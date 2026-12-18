// Carro cede a pedestre DENTRO da travessia nao semaforizada declarada
// (vehicle_rule=yield_to_pedestrian_in_crossing): para antes do
// corredor mesmo com o pedestre fora da faixa dele, libera quando o
// corredor esvazia, e nao inventa cedencia para meio-fio, travessia
// sinalizada ou rota que nao cruza a faixa.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {UrbanSimulation,Route,travessiasDeCedencia,ocupantesCedencia,
  paradasCedenciaNaRota} from '../src/simulation/urban.js';
import {prepararFonteCalcada} from '../src/simulation/sidewalkSource.js';
import {NPCGrafo} from '../src/simulation/npcGrafo.js';
import {gerarViagensIa,planejarProximaViagemIa} from '../src/roadNetwork.js';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};
const ctl=(npc,vehicle,extra={})=>({schema:'boas/crossing-control-decision-v1',
  control_type:npc==='gap_acceptance'?'unsignalized_candidate':'signalized_adaptation_candidate',
  signal_group:npc==='wait_signal_phase'?'ped':null,location_verified:false,
  fidelity_claim:false,npc_rule:npc,vehicle_rule:vehicle,approved:false,...extra});

function fonte(vehicle='yield_to_pedestrian_in_crossing'){
  const sinalizada=vehicle==='signal_phase';
  const grafo={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
    approved:false,status:'candidate',
    nodes:[{id:'a',position:[0,0,-10]},{id:'b',position:[0,0,10]}],
    edges:[{id:'trav',crossing_id:'trav-x',from:'a',to:'b',kind:'crossing',
      width_m:1.7,signal_group:sinalizada?'ped':null,
      crossing_time_min_s:sinalizada?null:12,ped_phase_min_s:sinalizada?12:null,
      espera_observacao_s:sinalizada?undefined:2,exige_trafego_livre:!sinalizada,
      control:ctl(sinalizada?'wait_signal_phase':'gap_acceptance',vehicle)}],
    spawns:[]};
  return {fonte:'teste',motivo:null,grafo,
    pares:Array.from({length:6},(_,i)=>({origem:i%2?'b':'a',destino:i%2?'a':'b',delay_s:999})),
    resumo:{fonte:'teste',approved:false}};
}
function novaSim({vehicle,routeZ=0,cedenciaCrossings=null}={}){
  const config={signals:[],junction:[0,0,200],cedenciaCrossings,
    crossing:{points:[[0,0,-5],[0,0,5]]},
    phases:[{name:'Main',group:'main',seconds:600}],
    viagens:[{id:'v',fechada:false,signal_group:null,speed_m_s:6,
      points:[[-40,0,routeZ],[40,0,routeZ]],origem:'o',destino:'d'}],
    routes:[]};
  const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},fonte(vehicle));
  sim.pedestrians.forEach(p=>{p.wait=999;p.crossing=false;p.edge=null;p.p=[0,0,-10];});
  sim.cars.forEach((c,i)=>{if(i>0){c.estadoViagem='sem-destino';c.p=[1000+i*20,0,1000];}});
  const car=sim.cars[0];
  car.s=20;Object.assign(car,car.route.at(car.s));car.speed=6; // x=-20, 6 m/s
  return {sim,car};
}
const rodar=(sim,segundos,player=null)=>{
  for(let i=0;i<segundos*60;i++)sim.update(1/60,player);
};

ok('extrai so travessia gap com vehicle_rule de cedencia',()=>{
  const lista=travessiasDeCedencia(fonte().grafo);
  assert.equal(lista.length,1);assert.equal(lista[0].id,'trav-x');
  assert.equal(travessiasDeCedencia(fonte('signal_phase').grafo).length,0);
  const rota=new Route({id:'r',fechada:false,points:[[-40,0,0],[40,0,0]]});
  const paradas=paradasCedenciaNaRota(rota,lista[0],4.8);
  assert.equal(paradas.length,1);
  // Conflito em s=40 (x=0); parada recuada .85+2.4+1=4.25 m.
  assert.ok(Math.abs(paradas[0].conflitoS-40)<.01,paradas[0].conflitoS);
  assert.ok(Math.abs(paradas[0].paradaS-35.75)<.01,paradas[0].paradaS);
  const paralela=new Route({id:'p',fechada:false,points:[[-40,0,20],[40,0,20]]});
  assert.equal(paradasCedenciaNaRota(paralela,lista[0],4.8).length,0);
});

ok('endpoint absurdo nao declara cedencia que nunca segura o carro',()=>{
  // 1e308 passava no finite3: entrava no resumo, mas parada na rota
  // e ocupante davam vazio (NaN) — cedencia declarada sem efeito.
  for(const absurdo of [[1e308,0,10],[0,0,60000]]){
    const grafo=fonte().grafo;
    grafo.nodes[1].position=absurdo;
    assert.equal(travessiasDeCedencia(grafo).length,0,
      `endpoint ${absurdo} declarou cedencia`);
  }
  // No teto exato do grafo NPC (50 km) continua declarando.
  const noTeto=fonte().grafo;
  noTeto.nodes[1].position=[0,0,50000];
  assert.equal(travessiasDeCedencia(noTeto).length,1);
});

ok('crossing_id malformado/repetido nao derruba cedencia valida',()=>{
  // crossing_id cru (123/''/{}/true) entrava como id e
  // normalizarCedencia descartava a travessia inteira rio abaixo;
  // repetido entre arestas caia na dedup por id do construtor e a
  // segunda nunca cedia. Identidade cai no id da aresta, unica.
  for(const cid of [123,'',{},true,null,undefined]){
    const grafo=fonte().grafo;grafo.edges[0].crossing_id=cid;
    const lista=travessiasDeCedencia(grafo);
    assert.equal(lista.length,1,`crossing_id ${JSON.stringify(cid)}`);
    assert.equal(lista[0].id,'trav');assert.equal(lista[0].edgeId,'trav');
  }
  const espacos=fonte().grafo;espacos.edges[0].crossing_id=' trav-x ';
  assert.equal(travessiasDeCedencia(espacos)[0].id,'trav-x');
  const dup=fonte().grafo;
  dup.nodes.push({id:'c',position:[20,0,-10]},{id:'d',position:[20,0,10]});
  dup.edges.push({...dup.edges[0],id:'trav2',from:'c',to:'d'});
  assert.deepEqual(travessiasDeCedencia(dup).map(c=>[c.id,c.edgeId]),
    [['trav-x','trav'],['trav2','trav2']]);
  // Aresta sem id texto nao casa ocupante: nao declara.
  const semId=fonte().grafo;semId.edges[0].id=123;
  assert.equal(travessiasDeCedencia(semId).length,0);
});

ok('no/aresta duplicados ou numericos nao declaram cedencia ambigua',()=>{
  // Identidade fora da regua do validarGrafoNPC: no duplicado fazia
  // a ultima copia vencer (endpoint a 1000 m, cedencia declarada
  // onde o carro nunca cede), no numerico casava com from numerico
  // e aresta duplicada declarava duas cedencias com o mesmo edgeId
  // (ocupante de uma ativava as duas). Duplicado nao declara;
  // travessia valida ao lado segue declarando.
  const dupNo=fonte().grafo;
  dupNo.nodes.push({id:'a',position:[1000,0,-10]});
  assert.equal(travessiasDeCedencia(dupNo).length,0);
  const numerico=fonte().grafo;
  numerico.nodes=[{id:1,position:[0,0,-10]},{id:2,position:[0,0,10]}];
  numerico.edges[0].from=1;numerico.edges[0].to=2;
  assert.equal(travessiasDeCedencia(numerico).length,0);
  const dupAresta=fonte().grafo;
  dupAresta.nodes.push({id:'c',position:[100,0,-10]},{id:'d',position:[100,0,10]});
  dupAresta.edges.push({...dupAresta.edges[0],crossing_id:'trav-y',from:'c',to:'d'},
    {...dupAresta.edges[0],id:'trav2',crossing_id:'trav-z',from:'c',to:'d'});
  assert.deepEqual(travessiasDeCedencia(dupAresta).map(c=>[c.id,c.edgeId]),
    [['trav-z','trav2']]);
  // Homonima no mesmo segmento segue declarando as duas (cada
  // uma com o seu conflito, comportamento da cedencia autoral).
  const mesmoSegmento=fonte().grafo;
  mesmoSegmento.edges.push({...mesmoSegmento.edges[0],crossing_id:'trav-y'});
  assert.equal(travessiasDeCedencia(mesmoSegmento).length,2);
  // Valida intacta segue declarando exata.
  assert.deepEqual(travessiasDeCedencia(fonte().grafo).map(c=>[c.id,c.edgeId,c.from]),
    [['trav-x','trav',[0,0,-10]]]);
});

ok('grafo hostil/revogado/esparso nao derruba a extracao de cedencia',()=>{
  // nodes/edges eram lidos crus: getter hostil em nodes/id/control
  // e proxy revogado lancavam o erro cru derrubando a extracao (e
  // o construtor), e lista esparsa gigante travava fotografando
  // buraco. Ilegivel vale ausente; a travessia sa ao lado segue.
  const getterNodes=fonte().grafo;
  Object.defineProperty(getterNodes,'nodes',
    {get(){throw new Error('boom-nodes');}});
  assert.equal(travessiasDeCedencia(getterNodes).length,0);
  const revogado=Proxy.revocable([],{});
  const edgesRevogadas=fonte().grafo;
  edgesRevogadas.edges=revogado.proxy;revogado.revoke();
  assert.equal(travessiasDeCedencia(edgesRevogadas).length,0);
  const idHostil=fonte().grafo;
  const mau={position:[5,0,0]};
  Object.defineProperty(mau,'id',{get(){throw new Error('boom-id');}});
  idHostil.nodes.push(mau);
  assert.equal(travessiasDeCedencia(idHostil).length,1);
  const controlHostil=fonte().grafo;
  const aresta={...controlHostil.edges[0]};delete aresta.control;
  Object.defineProperty(aresta,'control',
    {get(){throw new Error('boom-control');}});
  controlHostil.edges=[aresta];
  assert.equal(travessiasDeCedencia(controlHostil).length,0);
  const esparso=fonte().grafo;
  const nodesEsparsos=new Array(50_000_000);
  nodesEsparsos[0]=esparso.nodes[0];nodesEsparsos[1]=esparso.nodes[1];
  esparso.nodes=nodesEsparsos;
  assert.equal(travessiasDeCedencia(esparso).length,0);
  // Conflito esparso gigante: desconhecido declarado (null), a
  // cedencia segue declarando pela geometria.
  const conflito=fonte().grafo;
  conflito.edges[0].conflict_lane_ids=new Array(50_000_000);
  const lista=travessiasDeCedencia(conflito);
  assert.equal(lista.length,1);
  assert.equal(lista[0].conflict_lane_ids,null);
});

ok('cedencia extra fora do contrato nao declara nem derruba a simulacao',()=>{
  // config.cedenciaCrossings entrava sem a validacao de
  // travessiasDeCedencia: sem from/to derrubava o construtor, width
  // NaN/absurda declarava parada NaN/-5e307, endpoint absurdo
  // contava no resumo sem parada, rule sinalizada virava cedencia
  // e id duplicado era sobrescrito no cedenciaPorId (pedestre na
  // primeira travessia nunca ativava).
  const valida={id:'extra',edgeId:'extra-edge',from:[0,0,-10],to:[0,0,10],
    width_m:2,rule:'yield_to_pedestrian_in_crossing'};
  const malformadas=[
    {id:'x',edgeId:'x'},
    {...valida,id:'w-nan',edgeId:'w-nan',width_m:NaN},
    {...valida,id:'w-abs',edgeId:'w-abs',width_m:1e308},
    {...valida,id:'e-abs',edgeId:'e-abs',from:[1e308,0,-10]},
    {...valida,id:undefined,edgeId:'sem-id'},
    {...valida,id:'sinal',edgeId:'sinal',rule:'signal_phase'},
  ];
  // width fora do dominio nao reprova: mesma regua de
  // travessiasDeCedencia (padrao 1,7 / clamp 1..4), parada finita.
  const {sim}=novaSim({vehicle:'signal_phase',
    cedenciaCrossings:[...malformadas,valida]});
  assert.deepEqual(sim.travessiasCedencia.map(c=>c.id),
    ['w-nan','w-abs','extra']);
  assert.equal(sim.cedenciaResumo.total,3);
  assert.equal(sim.cedenciaResumo.autorais,3);
  for(const parada of sim.cars[0].route.cedenciaParadas)
    assert.ok(Number.isFinite(parada.paradaS),`parada ${parada.paradaS}`);
  // Id duplicado com edgeId distinto: a primeira fica, a segunda
  // nao sobrescreve — ocupante da primeira ativa a cedencia.
  const dup=novaSim({vehicle:'signal_phase',cedenciaCrossings:[
    {...valida,id:'dup',edgeId:'e1'},
    {...valida,id:'dup',edgeId:'e2',from:[20,0,-10],to:[20,0,10]}]});
  assert.equal(dup.sim.travessiasCedencia.length,1);
  assert.equal(dup.sim.cedenciaPorId.get('dup').edgeId,'e1');
  const ped=dup.sim.pedestrians[0];
  ped.crossing=true;ped.edge='e1';ped.p=[0,0,-5];
  const ativas=dup.sim.calcularCedenciasAtivas(null);
  assert.equal(ativas.length,1);
  assert.equal(ativas[0].crossing.edgeId,'e1');
  assert.deepEqual(ativas[0].ocupantes,[0]);
});

ok('NPC na faixa fora da lane do carro: para antes do corredor e libera',()=>{
  const {sim,car}=novaSim();
  const ped=sim.pedestrians[0];
  ped.crossing=true;ped.edge='trav';ped.p=[0,0,-5]; // dentro, longe da lane z=0
  rodar(sim,10);
  const snap=sim.snapshot();
  assert.equal(car.speed,0);
  assert.ok(car.p[0]>-4.6&&car.p[0]<-3.9,`centro parou em x=${car.p[0]}`);
  assert.ok(car.p[0]+2.4<-0.85,'frente fora do corredor da faixa');
  assert.equal(sim.metrics.cedenciaStops,1);
  assert.ok(sim.metrics.cedenciaWaitSeconds>1);
  assert.equal(snap.cedencia.ativas[0].crossingId,'trav-x');
  assert.equal(snap.cars[0].cedendo,true);
  assert.equal(snap.cars[0].cedencia.rule,'yield_to_pedestrian_in_crossing');
  ped.crossing=false;ped.edge=null;ped.p=[0,0,10];
  rodar(sim,8);
  assert.ok(car.p[0]>10,`liberou e cruzou, x=${car.p[0]}`);
  assert.equal(sim.metrics.overlaps,0);
});

ok('jogador dentro do corredor tambem faz ceder; fora nao',()=>{
  const {sim,car}=novaSim();
  rodar(sim,10,[0,0,4]);
  assert.equal(car.speed,0);assert.ok(car.p[0]<-3.9);
  assert.deepEqual(sim.snapshot().cedencia.ativas[0].ocupantes,['jogador']);
  const fora=novaSim();
  rodar(fora.sim,8,[0,0,12]);
  assert.ok(fora.car.p[0]>10);assert.equal(fora.sim.metrics.cedenciaStops,0);
});

ok('meio-fio, sinalizada e rota paralela nao seguram o carro',()=>{
  const meio=novaSim();
  meio.sim.pedestrians[0].p=[0,0,-10]; // esperando, crossing=false
  rodar(meio.sim,8);
  assert.ok(meio.car.p[0]>10);assert.equal(meio.sim.metrics.cedenciaStops,0);
  const sinal=novaSim({vehicle:'signal_phase'});
  sinal.sim.pedestrians[0].crossing=true;
  sinal.sim.pedestrians[0].edge='trav';
  sinal.sim.pedestrians[0].p=[0,0,-5];
  rodar(sinal.sim,8);
  assert.ok(sinal.car.p[0]>10,'fase governa, sem cedencia declarada');
  assert.equal(sinal.sim.metrics.cedenciaStops,0);
  const paralela=novaSim({routeZ:20});
  paralela.sim.pedestrians[0].crossing=true;
  paralela.sim.pedestrians[0].edge='trav';
  paralela.sim.pedestrians[0].p=[0,0,-5];
  rodar(paralela.sim,8);
  assert.ok(paralela.car.p[0]>10);assert.equal(paralela.sim.metrics.cedenciaStops,0);
});

ok('carro ja dentro do corredor limpa em vez de parar dentro',()=>{
  const {sim,car}=novaSim();
  car.s=40;Object.assign(car,car.route.at(car.s));car.speed=6; // x=0
  sim.pedestrians[0].crossing=true;sim.pedestrians[0].edge='trav';
  sim.pedestrians[0].p=[0,0,-5];
  rodar(sim,4);
  assert.ok(car.p[0]>10,`limpou o corredor, x=${car.p[0]}`);
  assert.equal(sim.metrics.cedenciaStops,0);
});

ok('NPCs opostos na mesma travessia nao travam um no outro',()=>{
  // Deadlock medido na rede real: encontro perto da saida, ambos
  // aguardando-passagem, carro cedendo por 49,3 s. Lane oposta com
  // sinal trocado cai no mesmo lado fisico — o pior caso.
  const grafo=fonte().grafo;
  const a=new NPCGrafo(grafo,{id:0,origem:'a',destino:'b',speed:1.35,lane:.35});
  const b=new NPCGrafo(grafo,{id:1,origem:'b',destino:'a',speed:1.35,lane:-.35});
  const outros=(eu,outro)=>[{id:outro.id,p:outro.p,estado:outro.estado,
    crossing:outro.crossing,edge:outro.route.edges[outro.edgeIndex]?.id??null,t:outro.t,
    progressoTravessia:outro.route.edges[outro.edgeIndex]?.kind==='crossing'?outro.t:-1,
    esperaAcumulada:outro.esperaAcumulada}];
  let t=0,maxPasso=0;const antes=new Map([[0,a.p.slice()],[1,b.p.slice()]]);
  while((!a.done||!b.done)&&t<60){
    a.update(1/60,{cars:[],others:outros(a,b)});
    b.update(1/60,{cars:[],others:outros(b,a)});
    for(const npc of [a,b]){
      maxPasso=Math.max(maxPasso,Math.hypot(npc.p[0]-antes.get(npc.id)[0],
        npc.p[2]-antes.get(npc.id)[2]));
      antes.set(npc.id,npc.p.slice());
    }
    t+=1/60;
  }
  assert.equal(a.done,true,`a nao chegou em ${t.toFixed(1)} s (${a.estado})`);
  assert.equal(b.done,true,`b nao chegou em ${t.toFixed(1)} s (${b.estado})`);
  assert.ok(t<30,`travessia oposta levou ${t.toFixed(1)} s`);
  assert.ok(maxPasso<=.03,`passo ${maxPasso}`);
});

// Rede real do pipeline, quando o teste roda dentro do repo: as 9
// candidatas entram como travessias de cedencia e a simulacao com
// NPC de calcada + viagens nao trava nem sobrepoe.
const realUrl=new URL('../public/data/sidewalk-network.json',import.meta.url);
const redeUrl=new URL('../public/data/road-network.json',import.meta.url);
// Dado versionado: ausência reprova (fail-closed), nunca skip-verde.
{
  const doc=JSON.parse(readFileSync(realUrl,'utf8'));
  const rede=JSON.parse(readFileSync(redeUrl,'utf8'));
  const fases=[{name:'Chile',group:'main',seconds:14},{name:'Amarelo',group:'mainAmber',seconds:3},
    {name:'Limpeza',group:'allRed',seconds:2},{name:'Vassouras',group:'side',seconds:12},
    {name:'Amarelo',group:'sideAmber',seconds:3},{name:'Limpeza',group:'allRed',seconds:2},
    {name:'Travessia',group:'ped',seconds:12},{name:'Limpeza ped',group:'allRed',seconds:3}];
  const config={signals:rede.signals,junction:rede.junction,
    crossing:{points:rede.crossings[0].points},phases:fases,routes:[],
    viagens:gerarViagensIa(rede,{quantidade:8}).viagens,
    planejarProximaViagem:({carId,origem,sequencia})=>planejarProximaViagemIa(rede,{carId,origem,sequencia})};
  const fonteReal=prepararFonteCalcada({doc,config,quantidade:6});
  assert.equal(fonteReal.fonte,'rede-calcada');
  const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},fonteReal);
  assert.equal(sim.travessiasCedencia.length,9,
    JSON.stringify(sim.travessiasCedencia.map(c=>c.id)));
  const paradasRotas=sim.cars.reduce((s,c)=>s+c.route.cedenciaParadas.length,0);
  for(let i=0;i<240*60;i++)sim.update(1/60,null);
  const snap=sim.snapshot();
  console.log('rede real cedencia travessias',sim.travessiasCedencia.length,
    'paradas nas rotas iniciais',paradasRotas,
    'stops',snap.metrics.cedenciaStops,
    'espera_s',Math.round(snap.metrics.cedenciaWaitSeconds*10)/10,
    'ativasMax',snap.metrics.cedenciaAtivasMax,
    'viagens',snap.metrics.viagensConcluidas,
    'pedCrossings',snap.metrics.pedestrianCrossings,
    'overlaps',snap.metrics.overlaps,'red',snap.metrics.redViolations);
  assert.equal(snap.metrics.overlaps,0);
  assert.equal(snap.metrics.redViolations,0);
  assert.ok(snap.metrics.viagensConcluidas>=8);
  assert.ok(snap.metrics.pedestrianCrossings>0);
  n++;console.log('ok',n,'rede real: 9 cedencias declaradas, 240 s sem travar');
}
ok('registro do carro do jogador chega ao NPC sem argumento no update (V1)',()=>{
  const {sim}=novaSim();
  let carrosVistos=null;
  sim.pedestrians.forEach(p=>{p.wait=0;p.dwell=0;
    p.npc.update=(dt,ctx)=>{carrosVistos=ctx.cars;
      return {heading:[0,0,1],crossing:false,walked:0,estado:'andando',
        motivoEspera:null,regraControle:null,brechaMinima_s:null,
        edge:null,done:false};};});
  sim.definirVeiculoJogador({p:[-15,0,0],speed:9,heading:[1,0,0]});
  sim.update(1/60,null); // main nao passa o 3o argumento
  assert.ok(carrosVistos.some(c=>c.speed===9&&c.p[0]===-15),
    'NPC nao enxergou o carro do jogador registrado');
  assert.equal(sim.snapshot().veiculoJogador.speed,9);
  sim.definirVeiculoJogador(null);
  sim.update(1/60,null);
  assert.ok(!carrosVistos.some(c=>c.speed===9&&c.p[0]===-15),
    'registro limpo continua visivel ao NPC');
  assert.equal(sim.snapshot().veiculoJogador,null);
  // Resumo quebrado limpa em vez de virar carro fantasma.
  sim.definirVeiculoJogador({p:[0,0,0],speed:9,heading:[1,0,0]});
  assert.equal(sim.definirVeiculoJogador({p:[NaN,0,0],speed:9,heading:[1,0,0]}),null);
});
console.log(`${n}/${n} verdes`);
