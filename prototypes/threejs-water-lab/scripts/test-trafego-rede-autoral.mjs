// Tráfego OD sobre a rede autoral (nº 11) — unidade do adaptador puro
// redeAutoralTrafego.js + mecanismos novos do urban.js (projeção com
// janela, pontosDensos/trechos, reserva de junction, pré-filtro de
// cedência, população configurável). Fixture sintética primeiro, dado
// real (global.json candidato, approved=false) depois. Barato, sem
// simulação longa (essa é test-viagem-rede-autoral.mjs).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepararRedeAutoralTrafego,planejarViagemAutoral,
  escolherDestinoAutoral,gerarViagensAutorais,planejarProximaViagemAutoral,travessiasCedenciaAutorais,
  analisarPontoFaixa,serializarPontoFaixa,
  VEL_CONVERSAO_M_S} from '../src/simulation/redeAutoralTrafego.js';
import {UrbanSimulation,Route} from '../src/simulation/urban.js';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};
const ler=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));

// Fixture: quadrado A->B->C->D->A (SCC de 4), stub E->A e isolada F.
const faixa=(id,points)=>({id,points,speed_m_s:5,width_m:3.2,approved:false});
const conector=(id,from,to,junction)=>({id,from_lane:from,to_lane:to,junction,
  depart_before_end_m:2,join_after_start_m:2,turn_restrictions:'nao_aplicadas_pendente',
  points:[],approved:false});
function docFixture(){
  const lanes=[
    faixa('lane:A',[[0,0,0],[100,0,0]]),faixa('lane:B',[[100,0,0],[100,0,100]]),
    faixa('lane:C',[[100,0,100],[0,0,100]]),faixa('lane:D',[[0,0,100],[0,0,0]]),
    faixa('lane:E',[[-50,0,0],[0,0,0]]),faixa('lane:F',[[200,0,200],[260,0,200]])];
  const porId=new Map(lanes.map(l=>[l.id,l]));
  const connectors=[['conn:AB','lane:A','lane:B','J1'],['conn:BC','lane:B','lane:C','J2'],
    ['conn:CD','lane:C','lane:D','J3'],['conn:DA','lane:D','lane:A','J4'],
    ['conn:EA','lane:E','lane:A','J0']].map(([id,from,to,j])=>{
      const c=conector(id,from,to,j);
      // Como no dado real: conector vai do ponto de depart ao de join.
      const a=porId.get(from).points,b=porId.get(to).points;
      const perto=(p,q,d)=>{const n=Math.hypot(q[0]-p[0],q[2]-p[2]);
        return p.map((v,i)=>v+(q[i]-v)*d/n);};
      c.points=[perto(a.at(-1),a.at(-2),2),perto(b[0],b[1],2)];
      return c;});
  const ctl=(npc,vehicle)=>({schema:'boas/crossing-control-decision-v1',
    control_type:npc==='gap_acceptance'?'unsignalized_candidate':'unknown_fail_closed',
    signal_group:null,location_verified:false,fidelity_claim:false,
    npc_rule:npc,vehicle_rule:vehicle,approved:false});
  return {approved:false,status:'candidate',
    road_network:{role:'traffic',lanes,connectors,
      debt:{turn_restrictions:{connectors_affected:5,connectors_total:5,
        status:'nao_aplicadas_pendente'}}},
    navigation:{role:'pedestrian_nav',
      nodes:[{id:'n1',position:[50,0,-10]},{id:'n2',position:[50,0,10]},
        {id:'n3',position:[20,0,-10]},{id:'n4',position:[20,0,10]}],
      edges:[
        {id:'cross:gap',kind:'crossing',from:'n1',to:'n2',width_m:1.7,approved:false,crossing_time_min_s:5,
          conflict_lane_ids:['lane:A','conn:AB'],control:ctl('gap_acceptance','yield_to_pedestrian_in_crossing')},
        {id:'cross:proibida',kind:'crossing',from:'n3',to:'n4',width_m:1.7,approved:false,crossing_time_min_s:5,
          conflict_lane_ids:['lane:A'],control:ctl('do_not_cross','unchanged')} ]}};
}

ok('fixture: SCC maior isola stub/isolada e resumo declara a dívida',()=>{
  const rede=prepararRedeAutoralTrafego(docFixture());
  assert.equal(rede.erro,undefined);
  assert.equal(rede.resumo.faixas,6);
  assert.equal(rede.resumo.sccMaiorFaixas,4);
  assert.equal(rede.resumo.faixasForaDaScc,2);
  assert.equal(rede.resumo.restricoesConversao,'nao_aplicadas_pendente');
  assert.equal(rede.resumo.approved,false);
  // Endpoint fora da SCC não planeja viagem (sem teleporte de stub).
  assert.equal(planejarViagemAutoral(rede,{de:'lane:E@10',para:'lane:B@94'}),null);
  assert.equal(escolherDestinoAutoral(rede,{de:'lane:F@10'}),null);
});

ok('fixture: viagem monta faixas+conectores com corte e teto de conversão',()=>{
  const rede=prepararRedeAutoralTrafego(docFixture());
  const v=planejarViagemAutoral(rede,{de:'lane:A@10',para:'lane:C@94',id:'v1'});
  assert.ok(v);
  assert.deepEqual(v.lane_ids,['lane:A','lane:B','lane:C']);
  assert.deepEqual(v.connector_ids,['conn:AB','conn:BC']);
  assert.deepEqual(v.junctions,['J1','J2']);
  assert.equal(v.fechada,false);assert.equal(v.pontosDensos,true);
  assert.equal(v.approved,false);assert.equal(v.signal_group,null);
  assert.ok(Math.abs(v.length_m-281.7)<2,v.length_m);
  const trechoConn=v.trechos.find(t=>t.connectorId==='conn:AB');
  assert.equal(trechoConn.speed_m_s,VEL_CONVERSAO_M_S);
  assert.equal(trechoConn.junctionSpan.junctionId,'J1');
  const route=new Route(v);
  assert.ok(Math.abs(route.length-v.length_m)<2);
  // Dentro do conector o alvo é o teto; antes dele já freia (curva).
  const meioConn=(trechoConn.s0+trechoConn.s1)/2;
  assert.ok(route.velocidadeAlvoEm(meioConn)<=VEL_CONVERSAO_M_S+1e-9);
  assert.ok(route.velocidadeAlvoEm(trechoConn.s0-2)<5);
  assert.equal(route.velocidadeAlvoEm(10),5);
});

ok('fixture: destino determinístico por seed com comprimento mínimo',()=>{
  const rede=prepararRedeAutoralTrafego(docFixture());
  const a=escolherDestinoAutoral(rede,{de:'lane:A@10',seed:42,minLengthM:150});
  assert.deepEqual(a,escolherDestinoAutoral(rede,{de:'lane:A@10',seed:42,minLengthM:150}));
  assert.ok(a.length_m>=150);
  assert.equal(escolherDestinoAutoral(rede,{de:'lane:A@10',seed:1,minLengthM:100000}),null);
});

ok('fail-closed: ponto de faixa malformado nao inventa origem nem lanca',()=>{
  const rede=prepararRedeAutoralTrafego(docFixture());
  // 'lane:A@' virava s=0 (Number('')===0): origem inventada no
  // inicio da faixa. Hex/exponente idem, fora do formato serializado.
  for(const texto of ['lane:A@','lane:A@ ','lane:A@0x10','lane:A@1e2',
                      'lane:A@NaN','lane:A@Infinity','@10','lane:A'])
    assert.equal(analisarPontoFaixa(texto),null,texto);
  assert.deepEqual(analisarPontoFaixa('lane:A@10.5'),{laneId:'lane:A',s:10.5});
  assert.deepEqual(analisarPontoFaixa(serializarPontoFaixa({laneId:'lane:A',s:10.25})),
    {laneId:'lane:A',s:10.25});
  // Objeto com s coagido passava nos gates e lancava TypeError no
  // Dijkstra; s NaN passava pelos gates (< e > falsos). Null, nao throw.
  for(const de of [{laneId:'lane:A',s:'10'},{laneId:'lane:A',s:true},
                   {laneId:'lane:A',s:NaN},{laneId:'lane:A',s:Infinity},
                   {laneId:42,s:10},'lane:A@',null,42]){
    assert.equal(planejarViagemAutoral(rede,{de,para:'lane:C@94'}),null,
      JSON.stringify(de));
    assert.equal(escolherDestinoAutoral(rede,{de,minLengthM:10}),null,
      JSON.stringify(de));
  }
  assert.equal(planejarViagemAutoral(rede,
    {de:'lane:A@10',para:{laneId:'lane:C',s:'94'}}),null);
  // Caminho valido inalterado nos dois formatos.
  assert.ok(planejarViagemAutoral(rede,{de:{laneId:'lane:A',s:10},para:'lane:C@94'}));
});

ok('fail-closed: approved, role, órfão, duplicada e velocidade recusam',()=>{
  const casos=[
    d=>{d.approved=true;},d=>{d.road_network.role='pedestrian';},
    d=>{d.road_network.connectors[0].to_lane='lane:inexistente';},
    d=>{d.road_network.lanes.push({...d.road_network.lanes[0]});},
    d=>{d.road_network.lanes[0].speed_m_s=0;},
    d=>{d.road_network.lanes[0].width_m=-1;},
    // >0 sozinho aceitava Infinity (1e999 no JSON)/string/boolean:
    // speed infinita virava velocidade-alvo infinita no trecho.
    d=>{d.road_network.lanes[0].speed_m_s=Infinity;},
    d=>{d.road_network.lanes[0].speed_m_s='5';},
    d=>{d.road_network.lanes[0].speed_m_s=true;},
    d=>{d.road_network.lanes[0].width_m=Infinity;},
    d=>{d.road_network.lanes[0].width_m='3.2';},
    // Geometria/velocidade absurdas finitas passavam: viagem com
    // length_m Infinity e trecho com velocidade-alvo 1e308 m/s.
    d=>{d.road_network.lanes[0].points[1]=[1e308,0,0];},
    d=>{d.road_network.connectors[0].points[1]=[1e308,0,0];},
    d=>{d.road_network.lanes[0].speed_m_s=1e308;},
    d=>{d.road_network.lanes[0].width_m=1e308;},
    d=>{d.road_network.lanes[0].points=[[0,0,0],[30000,0,0]];},
    // depart/join além da faixa e conector de comprimento zero:
    // antes a viagem só caía em sem-destino sem nomear o dado.
    d=>{d.road_network.connectors[0].join_after_start_m=999;},
    d=>{d.road_network.connectors[0].depart_before_end_m=999;},
    d=>{const c=d.road_network.connectors[0];c.points=[c.points[0],c.points[0]];},
    // Extremos do conector longe do depart/join: passava e a viagem
    // saltava em linha reta pelo mapa (teleporte na conversao).
    d=>{d.road_network.connectors[0].points=[[1000,0,1000],[1002.828,0,1000]];},
    d=>{d.road_network.connectors[0].points[0][1]=1000;},
    d=>{d.road_network.connectors[0].points.at(-1)[0]+=50;},
    // Id numérico (com refs consistentes) passava na preparação e
    // explodia em gerarViagensAutorais sem fallback nomeado.
    d=>{d.road_network.lanes[0].id=1;
      for(const c of d.road_network.connectors){
        if(c.from_lane==='lane:A')c.from_lane=1;
        if(c.to_lane==='lane:A')c.to_lane=1;}},
    d=>{d.road_network.connectors[0].id=2;},
    // Junction nao-texto passava e virava junctionSpan invalido: a
    // Route lancava rota-invalida:trechos em vez de fallback; ''
    // perdia a reserva em silencio.
    d=>{d.road_network.connectors[0].junction=123;},
    d=>{d.road_network.connectors[0].junction={};},
    d=>{d.road_network.connectors[0].junction=true;},
    d=>{d.road_network.connectors[0].junction='';},
    d=>{delete d.road_network;}];
  for(const mutar of casos){
    const doc=docFixture();mutar(doc);
    const rede=prepararRedeAutoralTrafego(doc);
    assert.ok(rede.erro,`esperava erro, veio ${JSON.stringify(rede.resumo??rede)}`);
    const {viagens,resumo}=gerarViagensAutorais(rede,{quantidade:2});
    assert.equal(viagens.length,0);
    assert.equal(resumo.fonte,'fallback-tours');
    assert.ok(resumo.erro);
  }
  assert.ok(prepararRedeAutoralTrafego(null).erro);
  // Largura do carro coagida/infinita também recusa nomeada.
  for(const larguraCarroM of [Infinity,'2',true,NaN])
    assert.ok(prepararRedeAutoralTrafego(docFixture(),{larguraCarroM}).erro,
      `larguraCarroM ${larguraCarroM} devia recusar`);
  assert.equal(prepararRedeAutoralTrafego(docFixture(),
    {larguraCarroM:2.05}).erro,undefined);
  // Nos tetos de sanidade o dado segue válido (folga sobre o real).
  const nosTetos=docFixture();
  nosTetos.road_network.lanes[0].speed_m_s=40;
  nosTetos.road_network.lanes[0].width_m=100;
  assert.equal(prepararRedeAutoralTrafego(nosTetos).erro,undefined);
  // Extremo do conector dentro da tolerancia de 1 m do depart segue
  // valido (dado real bate a <1 cm; a folga e p/ arredondamento).
  const naTolerancia=docFixture();
  naTolerancia.road_network.connectors[0].points[0][0]-=0.5;
  assert.equal(prepararRedeAutoralTrafego(naTolerancia).erro,undefined);
  // Junction ausente segue conector sem reserva declarada: viagem
  // monta sem o span dele e a Route aceita.
  const semJunction=docFixture();
  delete semJunction.road_network.connectors[0].junction;
  const redeSem=prepararRedeAutoralTrafego(semJunction);
  assert.equal(redeSem.erro,undefined);
  const viagemSem=planejarViagemAutoral(redeSem,{de:'lane:A@10',para:'lane:C@94'});
  assert.deepEqual(viagemSem.junctions,['J2']);
  assert.ok(new Route(viagemSem));
});

ok('fail-closed: quantidade/min/max inválidos recusam, sem sucesso vazio',()=>{
  const rede=prepararRedeAutoralTrafego(docFixture());
  // NaN/-3/0 devolviam fonte rede-autoral com 0 viagens (sucesso vazio);
  // 2.5 gerava 3 e true/'2' coagiam — mesma régua de gerarViagensIa.
  for(const quantidade of [NaN,-3,0,2.5,true,'2',Infinity]){
    const {viagens,resumo}=gerarViagensAutorais(rede,{quantidade,minLengthM:50});
    assert.equal(viagens.length,0,`quantidade ${quantidade}`);
    assert.equal(resumo.fonte,'fallback-tours',`quantidade ${quantidade}`);
    assert.match(resumo.erro,/^parametros-viagens-invalidos:/);
  }
  for(const extra of [{minLengthM:NaN},{minLengthM:-1},{minLengthM:'50'},
                      {maxLengthM:NaN},{maxLengthM:Infinity},{maxLengthM:-1}]){
    const {viagens,resumo}=gerarViagensAutorais(rede,{quantidade:2,...extra});
    assert.equal(viagens.length,0,JSON.stringify(extra));
    assert.match(resumo.erro,/^parametros-viagens-invalidos:/);
  }
  // Caminho válido inalterado.
  const {viagens,resumo}=gerarViagensAutorais(rede,{quantidade:2,minLengthM:50});
  assert.equal(viagens.length,2,resumo.erro??'');
  assert.equal(resumo.erro,null);
});

ok('cedência autoral: só gap_acceptance, conflict_lane_ids reanexado',()=>{
  const lista=travessiasCedenciaAutorais(docFixture());
  assert.equal(lista.length,1);
  assert.equal(lista[0].edgeId,'cross:gap');
  assert.deepEqual(lista[0].conflict_lane_ids,['lane:A','conn:AB']);
  assert.deepEqual(travessiasCedenciaAutorais(null),[]);
  // Entrada malformada na navigation (null em nodes/edges, nodes
  // nao-lista) lancava TypeError e derrubava a fiacao; a travessia
  // valida continua entrando e a malformada nao declara cedencia.
  const comNulos=docFixture();
  comNulos.navigation.nodes.push(null);
  comNulos.navigation.edges.push(null,'abc');
  assert.deepEqual(travessiasCedenciaAutorais(comNulos).map(c=>c.edgeId),
    ['cross:gap']);
  const semNodes=docFixture();
  semNodes.navigation.nodes='abc';
  assert.deepEqual(travessiasCedenciaAutorais(semNodes),[]);
  // Id duplicado: reanexar por edgeId sobrescrevia o conflito
  // valido da primeira pelo malformado da homonima; cada travessia
  // carrega o seu, saneado (malformado vira null, nao [123]).
  const duplicada=docFixture();
  duplicada.navigation.edges.push({...duplicada.navigation.edges[0],
    conflict_lane_ids:[123]});
  assert.deepEqual(
    travessiasCedenciaAutorais(duplicada).map(c=>c.conflict_lane_ids),
    [['lane:A','conn:AB'],null]);
});

// Fonte pedonal mínima para simulações sintéticas (NPCs em espera).
function fonteTeste(){
  const grafo={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',approved:false,status:'candidate',
    nodes:[{id:'a',position:[1000,0,-10]},{id:'b',position:[1000,0,10]}],edges:[{id:'calcada',from:'a',to:'b',kind:'sidewalk',width_m:2}],spawns:[]};
  return {fonte:'teste',motivo:null,grafo,
    pares:Array.from({length:6},(_,i)=>({origem:i%2?'b':'a',destino:i%2?'a':'b',delay_s:999})),
    resumo:{fonte:'teste',approved:false}};
}
const configTeste=extra=>({signals:[],junction:[0,0,500],
  crossing:{points:[[0,0,490],[0,0,510]]},
  phases:[{name:'Main',group:'main',seconds:600}],routes:[],...extra});
const viagemSintetica=(id,points,junctionId)=>({id,fechada:false,pontosDensos:true,
  signal_group:null,speed_m_s:5,points,origem:'o-'+id,destino:'d-'+id,
  lane_ids:['lane:'+id],connector_ids:['conn:'+id],
  trechos:[{s0:0,s1:55,speed_m_s:5,laneId:'lane:'+id},
    {s0:55,s1:65,speed_m_s:VEL_CONVERSAO_M_S,connectorId:'conn:'+id,junctionId,
      junctionSpan:{junctionId,s0:55,s1:65}},
    {s0:65,s1:120,speed_m_s:5,laneId:'lane:'+id}]});

ok('reserva de junction: transversal espera fora da caixa, sem overlap',()=>{
  const viagens=[viagemSintetica('a',[[-60,0,0],[60,0,0]],'JX'),
    viagemSintetica('b',[[0,0,-60],[0,0,60]],'JX')];
  const sim=new UrbanSimulation(configTeste({viagens,quantidadeCarros:2}),{comprimento:4.8,largura:2.05},fonteTeste());
  for(const car of sim.cars){car.s=40;Object.assign(car,car.route.at(car.s));car.speed=5;}
  for(let i=0;i<60*60;i++)sim.update(1/60,null);
  const snap=sim.snapshot();
  assert.equal(snap.metrics.overlaps,0);
  assert.equal(snap.metrics.viagensConcluidas,2);
  assert.ok(snap.reservaJunction.esperas>=1,JSON.stringify(snap.reservaJunction));
  assert.ok(snap.reservaJunction.esperaMaxS<=60);
  console.log('   reserva',JSON.stringify(snap.reservaJunction));
});

ok('reserva de junction: carimbo FIFO nao sobrevive a passagem',()=>{
  const viagens=[viagemSintetica('a',[[-60,0,0],[60,0,0]],'JX'),
    viagemSintetica('b',[[0,0,-60],[0,0,60]],'JX')];
  const sim=new UrbanSimulation(configTeste({viagens,quantidadeCarros:2}),{comprimento:4.8,largura:2.05},fonteTeste());
  const [a,b]=sim.cars;
  // Span JX: sEntrada 51,6 / sSaida 67,4 (trecho 55-65, meio carro+folga).
  sim.time=0;a.s=45;b.s=20;sim.atualizarReservasJunction(1/60);
  assert.equal(sim.esperaJunctionDesde.get(a.id).desde,0);
  assert.equal(sim.reservasJunction.get('JX').carId,a.id);
  // A dentro da caixa, B esperando na zona de registro.
  sim.time=10;a.s=60;b.s=45;sim.atualizarReservasJunction(1/60);
  assert.equal(sim.esperaJunctionDesde.has(a.id),false,
    'quem entrou nao guarda carimbo da fila');
  assert.equal(sim.esperaJunctionDesde.get(b.id).desde,10);
  // A saiu: reserva passa para quem esperava.
  sim.time=20;a.s=80;sim.atualizarReservasJunction(1/60);
  assert.equal(sim.reservasJunction.get('JX').carId,b.id);
  // A volta ao mesmo junction numa viagem seguinte: chegada nova,
  // sem furar a fila com o desde=0 da passagem anterior.
  sim.time=100;a.s=40;
  const restricoes=sim.atualizarReservasJunction(1/60);
  assert.equal(sim.esperaJunctionDesde.get(a.id).desde,100);
  assert.equal(sim.reservasJunction.get('JX').carId,b.id);
  assert.ok(restricoes.has(a.id),'retornante espera fora da caixa');
});

ok('população configurável: clamp declarado, sem reusar viagem inicial',()=>{
  const viagens=[viagemSintetica('a',[[-60,0,0],[60,0,0]],'JX'),
    viagemSintetica('b',[[0,0,-60],[0,0,60]],'JX')];
  const sim=new UrbanSimulation(configTeste({viagens,quantidadeCarros:99}),{comprimento:4.8,largura:2.05},fonteTeste());
  assert.equal(sim.cars.length,2);
  assert.deepEqual(sim.snapshot().quantidadeCarros,
    {efetivo:2,clamp:{pedido:99,efetivo:2,teto:24}});
  // Coagido não vira população (true->1 carro): mesma régua da
  // fiação, inválido declarado e teto de viagens por cima.
  const simBool=new UrbanSimulation(
    configTeste({viagens,quantidadeCarros:true}),
    {comprimento:4.8,largura:2.05},fonteTeste());
  assert.equal(simBool.cars.length,2);
  assert.deepEqual(simBool.snapshot().quantidadeCarros,
    {efetivo:2,clamp:{motivo:'carros-invalido',teto:24,pedido:null,efetivo:2}});
});

ok('pré-filtro de cedência por conflict_lane_ids',()=>{
  const travessia={id:'cross:gap',edgeId:'cross:gap',from:[0,0,-10],to:[0,0,10],
    width_m:1.7,rule:'yield_to_pedestrian_in_crossing',approved:false,
    conflict_lane_ids:['lane:a']};
  const comConflito=new UrbanSimulation(configTeste({
    viagens:[viagemSintetica('a',[[-60,0,0],[60,0,0]],'JX')],quantidadeCarros:1,
    cedenciaCrossings:[travessia]}),{comprimento:4.8,largura:2.05},fonteTeste());
  assert.equal(comConflito.cars[0].route.cedenciaParadas.length,1);
  assert.equal(comConflito.cedenciaResumo.autorais,1);
  const semConflito=new UrbanSimulation(configTeste({
    viagens:[viagemSintetica('z',[[-60,0,0],[60,0,0]],'JX')],quantidadeCarros:1,
    cedenciaCrossings:[travessia]}),{comprimento:4.8,largura:2.05},fonteTeste());
  assert.equal(semConflito.cars[0].route.cedenciaParadas.length,0);
  // Lista malformada nao casa com faixa nenhuma: a parada sumia em
  // silencio (carro nunca cedia) e o resumo contava comConflito
  // pelo length. Malformada = conflito desconhecido (null): o
  // pre-filtro volta p/ geometria e a cedencia continua valendo.
  for(const conflict of [[123],[''],[,'lane:a'],['lane:a',null],'lane:a']){
    const sim=new UrbanSimulation(configTeste({
      viagens:[viagemSintetica('a',[[-60,0,0],[60,0,0]],'JX')],quantidadeCarros:1,
      cedenciaCrossings:[{...travessia,conflict_lane_ids:conflict}]}),
      {comprimento:4.8,largura:2.05},fonteTeste());
    assert.equal(sim.travessiasCedencia[0].conflict_lane_ids,null,
      JSON.stringify(conflict));
    assert.equal(sim.cars[0].route.cedenciaParadas.length,1,
      JSON.stringify(conflict));
    assert.equal(sim.cedenciaResumo.comConflito,0,JSON.stringify(conflict));
  }
  // Vazia segue sem conflito declarado: pre-filtro exclui, resumo conta.
  const vazia=new UrbanSimulation(configTeste({
    viagens:[viagemSintetica('a',[[-60,0,0],[60,0,0]],'JX')],quantidadeCarros:1,
    cedenciaCrossings:[{...travessia,conflict_lane_ids:[]}]}),
    {comprimento:4.8,largura:2.05},fonteTeste());
  assert.equal(vazia.cars[0].route.cedenciaParadas.length,0);
  assert.equal(vazia.cedenciaResumo.semConflito,1);
});

ok('planejador que lança/devolve NaN vira sem-destino nomeado, sem crash/teleporte',()=>{
  for(const [planejarProximaViagem,motivo] of [
    [()=>{throw new Error('boom');},/planejador-lancou:boom/],
    // Valor lancado ilegiveis nao quebra o catch do update.
    [()=>{throw Object.create(null);},/planejador-lancou:.*ileg/],
    [({origem})=>({id:'x',origem,destino:origem,fechada:false,speed_m_s:5,
      points:[[0,0,0],[NaN,0,0]]}),/proxima-viagem-invalida/],
    // Ponto finito absurdo: a reamostragem da Route tentaria ~1e308
    // amostras (trava/OOM); vira sem-destino, nao crash no update.
    [({origem})=>({id:'x',origem,destino:origem,fechada:false,speed_m_s:5,
      points:[[60,0,0],[1e308,0,0]]}),/proxima-viagem-invalida/],
    // Lista esparsa: every pulava o buraco, a viagem era aceita e a
    // Route lancava TypeError ao iniciar a proxima viagem.
    [({origem})=>({id:'x',origem,destino:origem,fechada:false,speed_m_s:5,
      points:[[60,0,0],,[70,0,0]]}),/proxima-viagem-invalida/],
    // Registro alem dos pontos: fechada/pontosDensos coagidos e
    // trecho esparso so lancavam ao iniciar (dentro do update);
    // speed NaN teleportava o carro p/ NaN, negativa/trecho
    // negativo prendia no destino, absurda furava o limite e
    // fechada:true virava tour que nunca conclui.
    ...[{fechada:'false'},{pontosDensos:'false'},{fechada:true},
      {speed_m_s:NaN},{speed_m_s:-5},{speed_m_s:1e308},{speed_m_s:undefined},
      {trechos:[{s0:0,s1:120,speed_m_s:-5}]},
      {trechos:[,{s0:0,s1:120,speed_m_s:5}]},
      {trechos:[{s0:120,s1:0,speed_m_s:5}]},
      // junctionSpan fora do trecho/fora de ordem: a reserva decide
      // pelo primeiro span nao passado, entao o tardio listado
      // antes escondia o cedo e o carro entrava sem esperar
      // (sonda: esperas 0 contra 1 no registro ordenado).
      {trechos:[{s0:0,s1:120,speed_m_s:5,
          junctionSpan:{junctionId:'J-tarde',s0:100,s1:110}},
        {s0:120,s1:130,speed_m_s:5,
          junctionSpan:{junctionId:'J-cedo',s0:55,s1:65}}]},
      // s0 fora de ordem: trecho lento listado atras de trecho
      // distante sumia da varredura de velocidadeAlvoEm (break no
      // primeiro s0 a >30 m) e o carro nao freava p/ ele.
      {trechos:[{s0:0,s1:100,speed_m_s:10},
        {s0:1000,s1:1001,speed_m_s:10},
        {s0:10,s1:2000,speed_m_s:1}]},
      {lane_ids:5}].map(extra=>[({origem})=>({id:'x',origem,
        destino:origem,fechada:false,pontosDensos:true,speed_m_s:5,
        points:[[60,0,0],[180,0,0]],...extra}),
      /proxima-viagem-invalida/])]){
    const sim=new UrbanSimulation(configTeste({
      viagens:[viagemSintetica('a',[[-60,0,0],[60,0,0]],'JX')],
      quantidadeCarros:1,planejarProximaViagem}),
      {comprimento:4.8,largura:2.05},fonteTeste());
    const car=sim.cars[0];car.s=car.route.length-0.01;car.speed=5;
    Object.assign(car,car.route.at(car.s));
    for(let i=0;i<600;i++)sim.update(1/60,null);
    assert.equal(car.estadoViagem,'sem-destino');
    assert.match(car.motivoSemDestino,motivo);
    assert.ok(car.p.every(Number.isFinite));
    assert.ok(Math.hypot(car.p[0]-60,car.p[2])<1,'fica no destino, sem teleporte');
    assert.equal(sim.snapshot().cars[0].viagem.motivoSemDestino,car.motivoSemDestino);
  }
});

ok('Route: ponto consecutivo repetido em XZ não zera a rota nem gera NaN',()=>{
  // Regressão: duplicado no meio zerava trim/distance do suavizador
  // e a rota nascia length 0/direção NaN (inclusive via planejador,
  // cuja validação só exigia algum ponto distante do primeiro).
  const aberta=new Route({id:'r',fechada:false,speed_m_s:5,
    points:[[0,0,0],[10,0,0],[10,0,0],[20,0,0]]});
  assert.ok(Math.abs(aberta.length-20)<1e-9,aberta.length);
  assert.ok(aberta.at(5).p.every(Number.isFinite));
  assert.ok(aberta.at(5).direction.every(Number.isFinite));
  const fechada=new Route({id:'f',fechada:true,speed_m_s:5,
    points:[[0,0,0],[10,0,0],[10,0,0],[10,0,10],[0,0,10],[0,0,0]]});
  assert.ok(fechada.length>30,fechada.length);
  assert.ok(fechada.at(3).direction.every(Number.isFinite));
  // Sem 2 pontos distintos em XZ / ponto não-finito: recusa nomeada.
  assert.throws(()=>new Route({fechada:false,points:[[0,0,0],[0,9,0]]}),
    /rota-degenerada/);
  assert.throws(()=>new Route({fechada:false,points:[[0,0,0],[NaN,0,0]]}),
    /rota-invalida:points/);
  assert.throws(()=>new Route({fechada:false,points:[[0,0,0],,[10,0,0]]}),
    /rota-invalida:points/);
  // Coordenada finita absurda idem (teto 50 km, como coastline/
  // correntes/cidade); no teto a rota segue valida.
  assert.throws(()=>new Route({fechada:false,points:[[0,0,0],[1e308,0,0]]}),
    /rota-invalida:points/);
  assert.throws(()=>new Route({fechada:false,points:[[0,0,0],[0,0,-50001]]}),
    /rota-invalida:points/);
  const noTeto=new Route({fechada:false,speed_m_s:5,
    points:[[50000,0,0],[50000,0,10]]});
  assert.ok(Math.abs(noTeto.length-10)<1e-9,noTeto.length);
  // fechada/pontosDensos coagidos: 'false'/0/1/[] viravam tour
  // fechado em loop (viagem que nunca chega) / caminho denso.
  // Presente nao-booleano recusa nomeado; omitido segue tour do
  // slice e booleano de verdade segue exato.
  for(const fechada of ['false',0,1,[]])
    assert.throws(()=>new Route({fechada,speed_m_s:5,
      points:[[0,0,0],[100,0,0]]}),/rota-invalida:fechada/);
  for(const pontosDensos of ['false',1,[]])
    assert.throws(()=>new Route({fechada:false,pontosDensos,speed_m_s:5,
      points:[[0,0,0],[100,0,0]]}),/rota-invalida:pontosDensos/);
  // speed/trechos/ids presentes quebrados recusam nomeados (mesma
  // regua do planejador); omitidos seguem rota geometrica valida.
  for(const speed_m_s of [NaN,-5,0,1e308,'5'])
    assert.throws(()=>new Route({fechada:false,speed_m_s,
      points:[[0,0,0],[100,0,0]]}),/rota-invalida:speed_m_s/);
  for(const trechos of ['x',[{s0:0,s1:10,speed_m_s:NaN}],
      [{s0:10,s1:0,speed_m_s:5}],[,{s0:0,s1:10,speed_m_s:5}],
      [{s0:0,s1:50,speed_m_s:5},{s0:50,s1:40,speed_m_s:5}],
      // Span fora do proprio trecho, sobreposto ou fora de ordem
      // fura a reserva de junction (ver planejador acima).
      [{s0:0,s1:50,speed_m_s:5,junctionSpan:{junctionId:'J',s0:40,s1:60}}],
      [{s0:0,s1:70,speed_m_s:5,junctionSpan:{junctionId:'J1',s0:50,s1:65}},
       {s0:60,s1:100,speed_m_s:5,junctionSpan:{junctionId:'J2',s0:60,s1:70}}],
      // s0 fora de ordem esconde o trecho lento da frenagem.
      [{s0:0,s1:100,speed_m_s:10},{s0:1000,s1:1001,speed_m_s:10},
       {s0:10,s1:2000,speed_m_s:1}]])
    assert.throws(()=>new Route({fechada:false,speed_m_s:5,trechos,
      points:[[0,0,0],[100,0,0]]}),/rota-invalida:trechos/);
  // Span ordenado dentro do trecho (forma do produtor autoral) e
  // spans encostados seguem validos.
  const comSpans=new Route({fechada:false,pontosDensos:true,speed_m_s:5,
    points:[[0,0,0],[100,0,0]],
    trechos:[{s0:0,s1:60,speed_m_s:5,junctionSpan:{junctionId:'J1',s0:50,s1:60}},
      {s0:60,s1:100,speed_m_s:5,junctionSpan:{junctionId:'J2',s0:60,s1:70}}]});
  assert.equal(comSpans.trechos.length,2);
  // Trecho lento sobreposto com s0 em ordem segue valido e manda na
  // frenagem (curva p/ 1 m/s a 10 m: sqrt(1+2*3*10)).
  const lento=new Route({fechada:false,pontosDensos:true,speed_m_s:10,
    points:[[0,0,0],[200,0,0]],
    trechos:[{s0:0,s1:100,speed_m_s:10},{s0:10,s1:200,speed_m_s:1},
      {s0:1000,s1:1001,speed_m_s:10}]});
  assert.ok(Math.abs(lento.velocidadeAlvoEm(0)-Math.sqrt(61))<1e-9,
    lento.velocidadeAlvoEm(0));
  assert.throws(()=>new Route({fechada:false,speed_m_s:5,lane_ids:5,
    points:[[0,0,0],[100,0,0]]}),/rota-invalida:lane_ids/);
  const geometrica=new Route({fechada:false,points:[[-40,0,0],[40,0,0]]});
  assert.ok(Math.abs(geometrica.length-80)<1e-9,geometrica.length);
  const tour=new Route({speed_m_s:5,points:[[0,0,0],[10,0,0],[10,0,10],[0,0,10]]});
  assert.equal(tour.fechada,true);assert.equal(tour.pontosDensos,false);
  const viagem=new Route({fechada:false,pontosDensos:true,speed_m_s:5,
    points:[[0,0,0],[100,0,0]]});
  assert.equal(viagem.fechada,false);assert.equal(viagem.pontosDensos,true);
  assert.ok(Math.abs(viagem.length-100)<1e-9,viagem.length);
});

ok('project com janela = varredura inteira (equivalência)',()=>{
  const dist=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
  const modulo=(s,l)=>(s%l+l)%l;
  const antigo=(route,p,around,range)=>{
    let best=null;
    for(let i=0;i<route.samples.length-1;i++){
      const a=route.samples[i],b=route.samples[i+1];
      const delta=route.fechada?modulo(a.s-around,route.length):a.s-around;
      if(route.fechada?delta>range:(delta<-6||delta>range))continue;
      const dx=b.p[0]-a.p[0],dz=b.p[2]-a.p[2],len=dx*dx+dz*dz;
      const tt=Math.max(0,Math.min(1,((p[0]-a.p[0])*dx+(p[2]-a.p[2])*dz)/Math.max(.0001,len)));
      const d=dist(p,[a.p[0]+dx*tt,0,a.p[2]+dz*tt]),s=a.s+(b.s-a.s)*tt;
      if(!best||d<best.distance)best={s,distance:d};
    }return best;};
  let seed=42;const rnd=()=>((seed=(seed*1664525+1013904223)>>>0)/4294967296);
  for(const fechada of [true,false]){
    const pts=Array.from({length:40},(_,i)=>[i*23*Math.cos(i*.7),i*.3,i*23*Math.sin(i*.7)]);
    if(fechada)pts.push(pts[0].slice());
    const route=new Route({id:'r',fechada,points:pts,speed_m_s:5});
    for(let k=0;k<600;k++){
      const p=[(rnd()-.5)*900,0,(rnd()-.5)*900];
      const around=rnd()*route.length,range=[30,32,5,100][k%4];
      const novo=route.project(p,around,range),velho=antigo(route,p,around,range);
      assert.equal(novo?.s,velho?.s,`fechada=${fechada} k=${k}`);
      assert.equal(novo?.distance,velho?.distance,`fechada=${fechada} k=${k}`);
    }
  }
});

// --- Dado real ---
const doc=ler('../public/data/authored-streets/network/global.json');
const slice=ler('../public/data/road-network.json');
const rede=prepararRedeAutoralTrafego(doc);

ok('dado real: contagens, SCC e dívida batem com a revisão prep-11',()=>{
  assert.equal(rede.erro,undefined);
  const r=rede.resumo;
  assert.equal(r.faixas,425);assert.equal(r.conectores,647);
  assert.equal(r.junctions,148);assert.equal(r.componentes,226);
  assert.equal(r.sccMaiorFaixas,197);assert.equal(r.faixasForaDaScc,228);
  assert.equal(r.faixasSemSaida,55);assert.equal(r.faixasSemEntrada,58);
  assert.equal(r.restricoesConversao,'nao_aplicadas_pendente');
  assert.equal(r.restricoesConversaoConectores,647);
  assert.equal(r.approved,false);
  const trav=travessiasCedenciaAutorais(doc);
  assert.equal(trav.length,492);
  assert.equal(trav.filter(c=>c.conflict_lane_ids?.length).length,448);
  assert.equal(trav.filter(c=>Array.isArray(c.conflict_lane_ids)
    &&!c.conflict_lane_ids.length).length,44);
});

ok('dado real: 8 viagens determinísticas, spawn espalhado, sinal só na Chile',()=>{
  const opts={quantidade:8,sinais:slice.signals,junction:slice.junction};
  const a=gerarViagensAutorais(rede,opts),b=gerarViagensAutorais(rede,opts);
  assert.equal(a.viagens.length,8);
  assert.deepEqual(a.viagens.map(v=>[v.id,v.origem,v.destino,v.length_m]),
    b.viagens.map(v=>[v.id,v.origem,v.destino,v.length_m]));
  for(const v of a.viagens){
    assert.ok(v.length_m>=300&&v.length_m<=900,`${v.id} ${v.length_m} m`);
    assert.equal(v.approved,false);
    assert.ok(v.lane_ids.every(id=>rede.sccMaior.has(id)));
    if(v.signal_group)assert.ok(v.sinalDistanciaMinimaM<=3,
      `${v.id} grupo ${v.signal_group} a ${v.sinalDistanciaMinimaM} m da linha`);
  }
  for(let i=0;i<8;i++)for(let j=i+1;j<8;j++){
    const p=a.viagens[i].points[0],q=a.viagens[j].points[0];
    assert.ok(Math.hypot(p[0]-q[0],p[2]-q[2])>=40,`spawn ${i}x${j}`);
  }
  console.log('   viagens',a.viagens.map(v=>
    `${v.length_m}m/${v.signal_group??'sem-sinal'}`).join(' · '));
  console.log('   resumo sinal',JSON.stringify({
    comSinal:a.resumo.viagensComSinal,ambiguo:a.resumo.viagensSinalAmbiguo,
    distanciaMinimaM:a.resumo.sinalDistanciaMinimaM}));
  // Distância mínima de qualquer faixa à linha de parada de cada grupo:
  // side encosta (grupo atribuível), main fica >3 m (risco nomeado do
  // prep §3.4 — calibrar no dado, nunca afrouxar o limiar no runtime).
  for(const sinal of slice.signals){
    let melhor=Infinity;
    for(const lane of rede.lanes.values())
      for(const p of lane.linha.points)
        melhor=Math.min(melhor,Math.hypot(
          p[0]-sinal.stop_position[0],p[2]-sinal.stop_position[2]));
    console.log(`   stop ${sinal.group}: vértice de faixa mais próximo a ${melhor.toFixed(2)} m`);
    if(sinal.group==='side')assert.ok(melhor<=3);
    if(sinal.group==='main')assert.ok(melhor>3&&melhor<5,
      `main a ${melhor} m: se o dado mudou, revisitar a calibração`);
  }
});

ok('ponto esparso [x,,z] em faixa/conector reprova (every pulava o buraco, rota com y NaN)',()=>{
  const docFaixa=docFixture();
  docFaixa.road_network.lanes[0].points[0]=[0,,0];
  assert.match(prepararRedeAutoralTrafego(docFaixa).erro,/pontos inválidos/);
  const docConector=docFixture();
  docConector.road_network.connectors[0].points[0]=[98,,0];
  assert.match(prepararRedeAutoralTrafego(docConector).erro,/pontos inválidos/);
  // Buraco na LISTA de pontos (nao dentro do ponto): every pulava o
  // indice ausente e a polilinha lancava TypeError em vez de {erro}.
  const docListaFaixa=docFixture();
  docListaFaixa.road_network.lanes[0].points=[[0,0,0],,[100,0,0]];
  assert.match(prepararRedeAutoralTrafego(docListaFaixa).erro,/pontos inválidos/);
  const docListaConector=docFixture();
  const pts=docListaConector.road_network.connectors[0].points;
  docListaConector.road_network.connectors[0].points=[pts[0],,pts[1]];
  assert.match(prepararRedeAutoralTrafego(docListaConector).erro,/pontos inválidos/);
  assert.equal(prepararRedeAutoralTrafego(docFixture()).erro,undefined);
});

ok('sinal fora do vocabulario main/side nao vira signal_group da viagem',()=>{
  const rede=prepararRedeAutoralTrafego(docFixture());
  const planejar=(sinais,junction=[100,0,0])=>planejarViagemAutoral(rede,
    {de:'lane:A@10',para:'lane:C@94',sinais,junction});
  const naLinha=group=>[{group,stop_position:[50,0,0],approach_direction:[1,0]}];
  // Controle: main qualifica geometricamente como antes.
  assert.equal(planejar(naLinha('main')).signal_group,'main');
  // 'ped' arrancava no verde pedonal; typo/numero nenhuma fase
  // permite (carro parado para sempre). Sem grupo, sem parada.
  for(const group of ['ped','mainn',123,null])
    assert.equal(planejar(naLinha(group)).signal_group,null,`group=${group}`);
  // Sinais nao-lista nao lanca; junction malformado vale como
  // ausente (mesma semantica de junction null), sem NaN no gate.
  assert.equal(planejar({group:'main'}).signal_group,null);
  const depois=[{group:'main',stop_position:[100,0,50],approach_direction:[0,1]}];
  assert.equal(planejar(depois,[100,0]).signal_group,
    planejar(depois,null).signal_group);
  // Com junction valido, sinal depois do cruzamento nao qualifica.
  assert.equal(planejar(depois,[100,0,0]).signal_group,null);
  // stop_position finito absurdo transbordava a distancia minima
  // p/ Infinity no resumo; fora do teto de coordenada nao declara.
  const absurdo=planejar([{group:'main',
    stop_position:[1.5e308,0,1.5e308],approach_direction:[1,0]}]);
  assert.equal(absurdo.signal_group,null);
  assert.equal(absurdo.sinalDistanciaMinimaM,null);
  // approach_direction extrema valida qualifica como a unitaria
  // (norma transbordava e o alinhamento zerava); malformada nao.
  assert.equal(planejar([{group:'main',stop_position:[50,0,0],
    approach_direction:[1.5e308,0]}]).signal_group,'main');
  for(const approach_direction of ['ab',[1,,],[0,0],[NaN,0]])
    assert.equal(planejar([{group:'main',stop_position:[50,0,0],
      approach_direction}]).signal_group,null,
      `approach=${approach_direction}`);
  // Centro do junction no meio de trecho longo sem vertice: o s do
  // centro era o do vertice mais proximo e o gate invertia — linha
  // antes do centro (x=20, centro x=40) nao qualificava e linha
  // depois do centro (x=80, centro x=60) qualificava. Projecao no
  // segmento, mesma regua da linha de parada.
  const noTrecho=(stopX,junctionX)=>planejar(
    [{group:'main',stop_position:[stopX,0,0],approach_direction:[1,0]}],
    [junctionX,0,0]).signal_group;
  assert.equal(noTrecho(20,40),'main');
  assert.equal(noTrecho(80,60),null);
});

ok('opções null = padrão declarado nos planejadores autorais',()=>{
  assert.deepEqual(prepararRedeAutoralTrafego(null,null),{erro:'doc autoral ausente'});
  assert.equal(planejarViagemAutoral(null,null),null);
  assert.equal(escolherDestinoAutoral(null,null),null);
  assert.equal(planejarProximaViagemAutoral(null,null),null);
  assert.deepEqual(gerarViagensAutorais(null,null),gerarViagensAutorais(null,{}));
});

ok('opções hostis degradam no padrão, campo são ao lado segue valendo',()=>{
  const hostil=chave=>({get [chave](){throw new Error('boom')}});
  // Sem spread (spread leria o getter): define sem ler.
  const comHostil=(base,chave)=>Object.defineProperty({...base},chave,
    {get(){throw new Error('boom');}});
  // largura ilegivel vale o padrao null: rede valida entra; largura
  // explicita invalida segue reprovando nomeada rio abaixo.
  assert.equal(prepararRedeAutoralTrafego(docFixture(),hostil('larguraCarroM')).erro,undefined);
  assert.ok(prepararRedeAutoralTrafego(docFixture(),{larguraCarroM:-1}).erro);
  const rede=prepararRedeAutoralTrafego(docFixture());
  // de ilegivel = sem origem declarada; sinais ilegivel nao derruba
  // a viagem sa ao lado.
  assert.equal(planejarViagemAutoral(rede,comHostil({para:'lane:C@94'},'de')),null);
  assert.ok(planejarViagemAutoral(rede,
    comHostil({de:'lane:A@10',para:'lane:C@94'},'sinais')));
  assert.deepEqual(escolherDestinoAutoral(rede,
    comHostil({de:'lane:A@10',minLengthM:150},'seed')),
    escolherDestinoAutoral(rede,{de:'lane:A@10',minLengthM:150,seed:0}));
  assert.equal(planejarProximaViagemAutoral(rede,hostil('origem')),null);
  assert.equal(planejarProximaViagemAutoral(rede,
    comHostil({origem:'lane:A@10',minLengthM:100},'carId')).id,'viagem-autoral-0-1');
  // quantidade ilegivel vale o padrao 8 (fallback nomeado de spawns,
  // sem lancar); quantidade sa com sinais hostil gera a viagem.
  assert.match(gerarViagensAutorais(rede,hostil('quantidade')).resumo.erro,
    /spawns insuficientes/);
  assert.equal(gerarViagensAutorais(rede,
    comHostil({quantidade:1,minLengthM:100},'sinais')).viagens.length,1);
  // Mutante lido 1x: o valor conferido e o usado.
  let leituras=0;
  const mutante={minLengthM:100,get quantidade(){leituras++;return leituras===1?1:99;}};
  assert.equal(gerarViagensAutorais(rede,mutante).viagens.length,1);
  assert.equal(leituras,1);
  const {proxy,revoke}=Proxy.revocable({},{});revoke();
  assert.deepEqual(prepararRedeAutoralTrafego(null,proxy),{erro:'doc autoral ausente'});
  assert.deepEqual(gerarViagensAutorais(null,proxy),gerarViagensAutorais(null,{}));
  // Doc hostil/revogado reprova {erro} nomeado, sem lancar: a
  // fiacao nao captura excecao daqui e o boot caia em vez de cair
  // no fallback declarado. approved BigInt/circular idem (JSON
  // lancava), role Symbol/gigante idem no eco do erro.
  const revogada=()=>{const r=Proxy.revocable([],{});r.revoke();return r.proxy;};
  const circular={};circular.self=circular;
  for(const doc of [{approved:10n},{approved:circular},
      {get approved(){throw new Error('boom');}},proxy,
      {approved:false,get road_network(){throw new Error('boom');}},
      {approved:false,road_network:{role:Symbol('x')}},
      {approved:false,road_network:{role:'traffic',lanes:revogada(),connectors:[]}},
      {approved:false,road_network:{role:'traffic',lanes:[],connectors:revogada()}}])
    assert.ok(prepararRedeAutoralTrafego(doc).erro);
  assert.ok(prepararRedeAutoralTrafego(
    {approved:false,road_network:{role:'x'.repeat(100000)}}).erro.length<300);
  assert.ok(prepararRedeAutoralTrafego(docFixture(),
    {larguraCarroM:Symbol('x')}).erro);
  // Faixa/conector hostis e lista acima do teto reprovam nomeados;
  // mutante de speed e lido 1x (conferido = publicado no registro).
  const faixaHostil=docFixture();
  Object.defineProperty(faixaHostil.road_network.lanes[0],'speed_m_s',
    {get(){throw new Error('boom');}});
  assert.match(prepararRedeAutoralTrafego(faixaHostil).erro,/speed_m_s inválido/);
  const connHostil=docFixture();
  Object.defineProperty(connHostil.road_network.connectors[0],'junction',
    {get(){throw new Error('boom');}});
  assert.match(prepararRedeAutoralTrafego(connHostil).erro,/junction inválido/);
  const listaGigante=docFixture();
  listaGigante.road_network.lanes.length=1_000_001;
  assert.match(prepararRedeAutoralTrafego(listaGigante).erro,/sem faixas/);
  let leiturasSpeed=0;
  const mutanteSpeed=docFixture();
  Object.defineProperty(mutanteSpeed.road_network.lanes[0],'speed_m_s',
    {get(){leiturasSpeed++;return leiturasSpeed===1?5:1e308;}});
  const redeMutante=prepararRedeAutoralTrafego(mutanteSpeed);
  assert.equal(redeMutante.erro,undefined);
  assert.equal(redeMutante.lanes.get('lane:A').speed_m_s,5);
  assert.equal(leiturasSpeed,1);
  // Debt do resumo e fotografia saneada, nao o objeto cru do doc:
  // mutar doc/resumo nao adultera o outro lado, circular/hostil/
  // gigante nao quebra nem incha o JSON do snapshot, e o resumo
  // das viagens nao compartilha a foto com o resumo da rede.
  const docDebt=docFixture();
  docDebt.road_network.debt.extra={lista:[1,2],texto:'y'.repeat(100000)};
  docDebt.road_network.debt.self=docDebt.road_network.debt;
  Object.defineProperty(docDebt.road_network.debt,'boom',
    {enumerable:true,get(){throw new Error('boom-debt');}});
  const redeDebt=prepararRedeAutoralTrafego(docDebt);
  assert.equal(redeDebt.erro,undefined);
  assert.notEqual(redeDebt.resumo.debt,docDebt.road_network.debt);
  assert.equal(redeDebt.resumo.debt.self,null);
  assert.equal('boom' in redeDebt.resumo.debt,false);
  assert.equal(redeDebt.resumo.debt.extra.texto.length,160);
  assert.ok(JSON.stringify(redeDebt.resumo).length<2000);
  docDebt.road_network.debt.turn_restrictions.status='ADULTERADO';
  docDebt.road_network.debt.extra.lista.push(999);
  assert.equal(redeDebt.resumo.debt.turn_restrictions.status,
    'nao_aplicadas_pendente');
  assert.deepEqual(redeDebt.resumo.debt.extra.lista,[1,2]);
  redeDebt.resumo.debt.turn_restrictions.connectors_affected=777;
  assert.equal(docDebt.road_network.debt.turn_restrictions
    .connectors_affected,5);
  const geradoDebt=gerarViagensAutorais(redeDebt,
    {quantidade:1,minLengthM:100});
  assert.notEqual(geradoDebt.resumo.debt,redeDebt.resumo.debt);
  geradoDebt.resumo.debt.turn_restrictions.status='ADULTERADO';
  assert.equal(redeDebt.resumo.debt.turn_restrictions.status,
    'nao_aplicadas_pendente');
  // Travessia autoral com navigation hostil/revogado: sem cedencia
  // declarada, sem lancar; doc sao segue declarando.
  assert.deepEqual(travessiasCedenciaAutorais(
    {get navigation(){throw new Error('boom');}}),[]);
  assert.deepEqual(travessiasCedenciaAutorais(
    {navigation:{edges:revogada()}}),[]);
  assert.equal(travessiasCedenciaAutorais(docFixture()).length,1);
  // Sinais/junction hostis no planejador: sem grupo declarado, sem
  // lancar; sinal sao ao lado segue qualificando.
  const viagemHostil=planejarViagemAutoral(rede,
    {de:'lane:A@10',para:'lane:C@94',sinais:revogada(),junction:revogada()});
  assert.equal(viagemHostil.signal_group,null);
  const sinalHostil={get group(){throw new Error('boom');}};
  assert.equal(planejarViagemAutoral(rede,{de:'lane:A@10',para:'lane:C@94',
    sinais:[sinalHostil,{group:'main',stop_position:[50,0,0],
      approach_direction:[1,0]}],junction:[100,0,0]}).signal_group,'main');
});
console.log(`\n${n}/${n} testes de tráfego na rede autoral (unidade) verdes`);
