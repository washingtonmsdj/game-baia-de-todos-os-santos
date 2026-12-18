// NPC obedece control.npc_rule da travessia (decisão declarada no
// dado), não inferência de signal_group. gap_acceptance exige brecha
// >= crossing_time_min_s; do_not_cross não entra nem roteia;
// signal_group=null sem control nunca vira não semaforizada.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {NPCGrafo,GrafoNPC,RegistroBloqueios,validarGrafoNPC,regraControleTravessia,
  travessiaLivreDeCarros,brechaAceitavelTravessia,grafoDoSliceUrbano,
  componentesPedonais,LISTA_GRAFO_NPC_MAX} from '../src/simulation/npcGrafo.js';
import {validarRedeCalcada,prepararFonteCalcada} from '../src/simulation/sidewalkSource.js';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};
const ctl=(npc_rule,extra={})=>({schema:'boas/crossing-control-decision-v1',
  control_type:'unsignalized_candidate',signal_group:null,
  location_verified:false,fidelity_claim:false,npc_rule,
  vehicle_rule:'yield_to_pedestrian_in_crossing',approved:false,...extra});
const edge=(extra={})=>({id:'x',from:'a',to:'b',kind:'crossing',...extra});

ok('regra resolve do control, legado sinalizado e fail-closed',()=>{
  assert.equal(regraControleTravessia(edge({signal_group:'ped',
    control:ctl('wait_signal_phase',{signal_group:'ped',
      control_type:'signalized_adaptation_candidate'})})).rule,'wait_signal_phase');
  const gap=regraControleTravessia(edge({signal_group:null,
    crossing_time_min_s:12,control:ctl('gap_acceptance')}));
  assert.equal(gap.rule,'gap_acceptance');assert.equal(gap.crossing_time_min_s,12);
  // Sem control e sem grupo: NÃO vira gap por omissão.
  const sem=regraControleTravessia(edge({signal_group:null}));
  assert.equal(sem.rule,'do_not_cross');assert.equal(sem.valido,false);
  // Contradições fecham: brecha com grupo, espera sem grupo, brecha sem tempo.
  assert.equal(regraControleTravessia(edge({signal_group:'ped',
    crossing_time_min_s:12,control:ctl('gap_acceptance')})).rule,'do_not_cross');
  assert.equal(regraControleTravessia(edge({signal_group:null,
    control:ctl('wait_signal_phase',{signal_group:'ped'})})).rule,'do_not_cross');
  assert.equal(regraControleTravessia(edge({signal_group:null,
    control:ctl('gap_acceptance')})).motivo,'control-brecha-sem-tempo-minimo');
  assert.equal(regraControleTravessia(edge({signal_group:null,
    control:ctl('do_not_cross',{control_type:'unknown_fail_closed'})})).rule,'do_not_cross');
  // Legado declarado continua: slice sinalizado e exige_trafego_livre antigo.
  assert.equal(regraControleTravessia(edge({signal_group:'ped'})).source,'legado-signal-group');
  const slice=grafoDoSliceUrbano({crossing:{points:[[0,0,0],[10,0,0]]}});
  const trav=slice.edges.find(e=>e.kind==='crossing');
  assert.equal(regraControleTravessia(trav).source,'control');
  assert.equal(trav.crossing_time_min_s,12);
});

ok('brecha: ETA ao corredor >= crossing_time_min_s',()=>{
  const a=[0,0,0],b=[0,0,10],tempo={tempoMinimoS:12};
  // Aproximando pelo eixo da via: 40 m a 5 m/s = ETA 8 s < 12, segura.
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[-40,0,5],speed:5,heading:[1,0,0]}],tempo),false);
  // 70 m a 5 m/s = ETA 14 s >= 12, aceita.
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[-70,0,5],speed:5,heading:[1,0,0]}],tempo),true);
  // Trajetória que não cruza o corredor não bloqueia.
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[-40,0,25],speed:5,heading:[1,0,0]}],tempo),true);
  // Já passou e se afasta: não bloqueia. Parado cede.
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[10,0,5],speed:3,heading:[1,0,0]}],tempo),true);
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[1,0,5],speed:0,heading:[1,0,0]}],tempo),true);
  // Heading diagonal finito absurdo: hypot transbordava p/ Infinity,
  // a direcao colapsava p/ [0,0] e o carro rapido era ignorado.
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[-20,0,-15],speed:10,heading:[1.7e308,0,1.7e308]}],tempo),false);
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[-20,0,-15],speed:10,heading:[1,0,1]}],tempo),false);
  // Sem heading não prova brecha no entorno imediato.
  assert.equal(brechaAceitavelTravessia(a,b,[{p:[20,0,5],speed:2}],tempo),false);
  assert.equal(brechaAceitavelTravessia(a,b,[{p:[40,0,5],speed:2}],tempo),true);
  // Sem tempo declarado, volta à regra legada do corredor.
  assert.equal(brechaAceitavelTravessia(a,b,[{p:[10,0,5],speed:2}]),true);
  // Speed fora do domínio não é carro parado cedendo: NaN/negativa/
  // string/ausente no corredor bloqueia, e rumo que cruza o corredor
  // com ETA improvável não abre a brecha. Parado provado segue cedendo
  // e velocidade desconhecida se afastando não prende o NPC.
  for(const speed of [NaN,-9,'9',undefined,Infinity]){
    assert.equal(travessiaLivreDeCarros(a,b,[{p:[1,0,5],speed}]),false,
      `speed=${speed}`);
    assert.equal(brechaAceitavelTravessia(a,b,
      [{p:[-70,0,5],speed,heading:[1,0,0]}],tempo),false,`speed=${speed}`);
  }
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[20,0,5],speed:NaN,heading:[1,0,0]}],tempo),true);
  // Posicao desconhecida nao e carro longe: sem p, p NaN/esparsa,
  // item null/primitivo e buraco esparso sumiam da conta (continue)
  // e o NPC entrava na faixa. Lista nao-lista lancava no for-of ou
  // iterava caractere a caractere. Sem provar longe, bloqueia;
  // lista ausente/vazia e parado provado seguem livres.
  for(const cars of [[{p:[NaN,0,5],speed:9}],[{speed:9}],[null],['x'],
      [{p:[1,,5],speed:9}],[,,],{},'abc',42]){
    assert.equal(travessiaLivreDeCarros(a,b,cars),false,
      `cars=${JSON.stringify(cars)}`);
    assert.equal(brechaAceitavelTravessia(a,b,cars,tempo),false,
      `cars=${JSON.stringify(cars)}`);
  }
  assert.equal(travessiaLivreDeCarros(a,b,null),true);
  assert.equal(travessiaLivreDeCarros(a,b,[{p:[1,0,5],speed:0}]),true);
  // Getter hostil nao lanca no update: p ilegivel bloqueia e heading
  // ilegivel vale sem rumo provado (conservador no raio imediato).
  assert.equal(travessiaLivreDeCarros(a,b,
    [{speed:9,get p(){throw new Error('boom');}}]),false);
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[-20,0,5],speed:9,get heading(){throw new Error('boom');}}],tempo),false);
  assert.equal(travessiaLivreDeCarros(null,b,[]),false);
});

function grafoGap(){
  return {schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
    nodes:[{id:'a',position:[0,0,0]},{id:'b',position:[0,0,5]},
      {id:'c',position:[0,0,15]},{id:'d',position:[0,0,20]}],
    edges:[{id:'calc-a',from:'a',to:'b',kind:'sidewalk'},
      {id:'trav',from:'b',to:'c',kind:'crossing',signal_group:null,
        crossing_time_min_s:12,espera_observacao_s:2,exige_trafego_livre:true,
        control:ctl('gap_acceptance')},
      {id:'calc-b',from:'c',to:'d',kind:'sidewalk'}],
    spawns:[]};
}

ok('NPC gap: observa uma vez, espera brecha, entra sem teleporte',()=>{
  const npc=new NPCGrafo(grafoGap(),{origem:'a',destino:'d',speed:1.35});
  const estados=new Map();let t=0,maxPasso=0,antes=npc.p.slice(),motivo=null;
  // Carro aproximando com ETA < 12 s até 12 s; depois some (brecha abre).
  while(!npc.done&&t<120){
    const cars=t<12?[{p:[-40,0,10],speed:5,heading:[1,0,0]}]:[];
    const s=npc.update(.1,{cars});
    estados.set(s.estado,(estados.get(s.estado)??0)+.1);
    if(s.estado==='aguardando-trafego')motivo=s.motivoEspera;
    assert.equal(s.regraControle,s.edge==='trav'?'gap_acceptance':s.regraControle);
    maxPasso=Math.max(maxPasso,Math.hypot(s.position[0]-antes[0],s.position[2]-antes[2]));
    antes=s.position.slice();t+=.1;
  }
  assert.equal(npc.done,true);
  assert.ok(Math.abs((estados.get('aguardando-observacao')??0)-2)<.25,
    JSON.stringify([...estados]));
  assert.ok((estados.get('aguardando-trafego')??0)>0,JSON.stringify([...estados]));
  assert.equal(motivo,'brecha-insuficiente');
  assert.ok(maxPasso<=.14,`passo ${maxPasso}`);
});

ok('do_not_cross não roteia; alternativa é usada, sem alternativa sem rota',()=>{
  const g=grafoGap();
  g.edges[1].control=ctl('do_not_cross',{control_type:'unknown_fail_closed'});
  g.nodes.push({id:'e',position:[10,0,10]});
  g.edges.push({id:'desvio-a',from:'b',to:'e',kind:'sidewalk'},
    {id:'desvio-b',from:'e',to:'c',kind:'sidewalk'});
  const rota=new GrafoNPC(g).rota('a','d');
  assert.ok(rota);assert.ok(!rota.edges.some(e=>e.id==='trav'));
  const semDesvio=grafoGap();
  semDesvio.edges[1].control=ctl('do_not_cross',{control_type:'unknown_fail_closed'});
  assert.equal(new GrafoNPC(semDesvio).rota('a','d'),null);
  assert.ok(validarGrafoNPC(semDesvio).avisos.some(a=>a.includes('do_not_cross')));
});

ok('validarGrafoNPC reprova nomeado sem lançar em dado malformado',()=>{
  assert.equal(validarGrafoNPC(grafoGap()).ok,true);
  // Entrada nula lançava TypeError e derrubava o fallback declarado
  // de prepararFontePedonal em vez de reprovar com motivo.
  for(const mut of [
    g=>{g.nodes=[null,...g.nodes];},
    g=>{g.edges=[null,...g.edges];},
    g=>{g.spawns=[null];},
    g=>{g.nodes='ab';},
    g=>{g.edges={};},
    g=>{g.spawns='a';},
    // width_m Infinity/string/boolean passava no >0 sozinho.
    g=>{g.edges[0].width_m=Infinity;},
    g=>{g.edges[0].width_m='2';},
    g=>{g.edges[0].width_m=true;},
  ]){
    const g=grafoGap();mut(g);
    const v=validarGrafoNPC(g);
    assert.equal(v.ok,false,JSON.stringify(v));
    assert.ok(v.erros.length>0);
  }
  const largura=grafoGap();largura.edges[0].width_m=1.7;
  assert.equal(validarGrafoNPC(largura).ok,true);
  // Geometria/custo finitos absurdos passavam no gate e a rota saia
  // com custo 1e308 (NPC andando para o infinito sem fallback).
  for(const [mut,padrao] of [
    [g=>{g.nodes[1].position=[1e308,0,0];},/posição inválida/],
    [g=>{g.edges[0].cost_m=1e308;},/custo inválido/],
    [g=>{g.edges[0].width_m=1e308;},/largura inválida/],
  ]){
    const g=grafoGap();mut(g);
    const v=validarGrafoNPC(g);
    assert.equal(v.ok,false,JSON.stringify(v));
    assert.match(v.erros.join(';'),padrao);
  }
  // Nos tetos exatos (50 km/20 km/100 m) segue valido. Custo no teto
  // vai na aresta de 20 km (coerente com a geometria); o nó a 50 km
  // é o teto de coordenada, sem cost_m declarado na aresta dele.
  const teto=grafoGap();teto.nodes[1].position=[20000,0,0];
  teto.nodes[3].position=[50000,0,0];
  teto.edges[0].cost_m=20000;teto.edges[0].width_m=100;
  assert.equal(validarGrafoNPC(teto).ok,true);
  // Posicao esparsa: p.every pula buraco, entao [,,] e [0,,0]
  // aprovavam no gate SSOT e o NPC nascia [NaN,undefined,NaN]
  // andando no lugar, sem fallback. Buraco reprova nomeado.
  for(const posicao of [new Array(3),[0,,0],[,0,0],[0,0,]]){
    const g=grafoGap();g.nodes[0].position=posicao;
    const v=validarGrafoNPC(g);
    assert.equal(v.ok,false,JSON.stringify(v));
    assert.match(v.erros.join(';'),/posição inválida/);
  }
});

ok('rede calçada sem control válido cai para fallback declarado',()=>{
  const node=(id,x,z,kind='corner',extra={})=>({id,position:[x,0,z],kind,...extra});
  const doc={schema:'boas/sidewalk-network-v1',status:'candidate',approved:false,
    coordinate_space:'X,Z,-Y',
    nodes:[node('p:a',0,0,'bus-stop-platform',{stop_id:'a'}),
      node('c:a',5,0),node('c:b',5,10),
      node('p:b',0,10,'bus-stop-platform',{stop_id:'b'})],
    edges:[{id:'e0',from:'p:a',to:'c:a',kind:'sidewalk',length_m:5},
      {id:'e1',from:'c:a',to:'c:b',kind:'crossing',length_m:10,
        crossing_id:'x',signal_group:null},
      {id:'e2',from:'c:b',to:'p:b',kind:'sidewalk',length_m:5}],
    stops:[{stop_id:'a',pedestrian_node_id:'p:a'},
      {stop_id:'b',pedestrian_node_id:'p:b'}],
    validation:{paradas_todas_alcancaveis:true}};
  const v=validarRedeCalcada(doc);
  assert.equal(v.ok,false);assert.match(v.erros.join(';'),/sem control válido/);
  const f=prepararFonteCalcada({doc,config:{crossing:{points:[[0,0,0],[10,0,0]]}}});
  assert.equal(f.fonte,'slice-urbano');assert.match(f.motivo,/inválida/);
  // Com control gap + tempo, a mesma rede entra com a regra declarada.
  doc.edges[1].crossing_time_min_s=12;doc.edges[1].ped_phase_min_s=null;
  doc.edges[1].control=ctl('gap_acceptance');
  const v2=validarRedeCalcada(doc);
  assert.equal(v2.ok,true,v2.erros.join(';'));
  assert.deepEqual(v2.travessias_por_regra,
    {wait_signal_phase:0,gap_acceptance:1,do_not_cross:0});
  // Gap carregando fase ped é contradição dura.
  doc.edges[1].ped_phase_min_s=12;
  assert.equal(validarRedeCalcada(doc).ok,false);
  doc.edges[1].ped_phase_min_s=null;
  // length_m/posicao absurdos: reprovam aqui (loader nao declara
  // loaded) e a fonte cai no fallback sem lancar no GrafoNPC.
  doc.edges[0].length_m=1e308;
  assert.match(validarRedeCalcada(doc).erros.join(';'),/length_m invalido: e0/);
  const f2=prepararFonteCalcada({doc,config:{crossing:{points:[[0,0,0],[10,0,0]]}}});
  assert.equal(f2.fonte,'slice-urbano');assert.match(f2.motivo,/inválida/);
  doc.edges[0].length_m=5;doc.nodes[1].position=[1e308,0,0];
  assert.match(validarRedeCalcada(doc).erros.join(';'),/posição inválida/);
});

ok('tempos de travessia absurdos reprovam nomeados (NPC nao espera para sempre)',()=>{
  const grafo={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
    nodes:[{id:'a',position:[0,0,0]},{id:'b',position:[10,0,0]}],
    edges:[{id:'cross',from:'a',to:'b',kind:'crossing',width_m:1.7,
      crossing_time_min_s:1e308,espera_observacao_s:1e308,
      control:ctl('gap_acceptance')}],spawns:[]};
  const v=validarGrafoNPC(grafo);
  assert.equal(v.ok,false);
  assert.match(v.erros.join(';'),/espera_observacao_s inválida: cross/);
  assert.match(v.erros.join(';'),/crossing_time_min_s inválido: cross/);
  // Regra direta tambem fecha: brecha absurda nao vira gap_acceptance.
  const regra=regraControleTravessia(grafo.edges[0]);
  assert.equal(regra.rule,'do_not_cross');assert.equal(regra.valido,false);
  // Dentro dos tetos generosos (brecha 120 s, observacao 60 s) segue valido.
  grafo.edges[0].crossing_time_min_s=120;grafo.edges[0].espera_observacao_s=60;
  assert.equal(validarGrafoNPC(grafo).ok,true);
  assert.equal(regraControleTravessia(grafo.edges[0]).rule,'gap_acceptance');
});

ok('legado estrito: truthy coagido nao abre travessia',()=>{
  // exige_trafego_livre:'false' e espera:'5' coagiam p/ gap valido
  // sem brecha declarada; signal_group:123 virava wait de grupo que
  // nenhuma fase emite. Tudo fecha do_not_cross invalido (fallback).
  for(const extra of [{exige_trafego_livre:'false'},{exige_trafego_livre:1},
      {espera_observacao_s:'5'},{espera_observacao_s:1e308},
      {signal_group:123},{signal_group:{}}]){
    const regra=regraControleTravessia(edge(extra));
    assert.equal(regra.rule,'do_not_cross',JSON.stringify(extra));
    assert.equal(regra.valido,false,JSON.stringify(extra));
  }
  assert.equal(regraControleTravessia(edge({signal_group:123,
    control:ctl('wait_signal_phase',{signal_group:123})})).valido,false);
  // Legado de verdade continua: boolean true, espera numerica, grupo string.
  assert.equal(regraControleTravessia(edge({exige_trafego_livre:true})).rule,
    'gap_acceptance');
  assert.equal(regraControleTravessia(edge({espera_observacao_s:2})).rule,
    'gap_acceptance');
  assert.equal(regraControleTravessia(edge({signal_group:'ped'})).rule,
    'wait_signal_phase');
  // Grafo com o legado coagido reprova no validador (fallback, nao NPC preso).
  const grafo={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
    nodes:[{id:'a',position:[0,0,0]},{id:'b',position:[0,0,10]}],
    edges:[edge({exige_trafego_livre:'false'})],spawns:[]};
  assert.equal(validarGrafoNPC(grafo).ok,false);
});

// Rede real versionada: ausência reprova (fail-closed).
const realUrl=new URL('../public/data/sidewalk-network.json',import.meta.url);
{
  const doc=JSON.parse(readFileSync(realUrl,'utf8'));
  const v=validarRedeCalcada(doc);
  assert.equal(v.ok,true,v.erros.join(';'));
  assert.deepEqual(v.travessias_por_regra,
    {wait_signal_phase:1,gap_acceptance:9,do_not_cross:0});
  const f=prepararFonteCalcada({doc,
    config:{crossing:{points:[[0,0,0],[10,0,0]]}},quantidade:6});
  assert.equal(f.fonte,'rede-calcada');
  assert.deepEqual(f.resumo.travessias_por_regra,v.travessias_por_regra);
  const regras=f.grafo.edges.filter(e=>e.kind==='crossing')
    .map(e=>regraControleTravessia(e));
  assert.ok(regras.every(r=>r.source==='control'&&r.valido));
  assert.ok(regras.filter(r=>r.rule==='gap_acceptance')
    .every(r=>r.crossing_time_min_s>=5&&r.crossing_time_min_s<=7)); // brecha recalibrada c/ cedencia do carro
  console.log('rede real regras',JSON.stringify(v.travessias_por_regra),
    'brechas_s',regras.filter(r=>r.rule==='gap_acceptance')
      .map(r=>r.crossing_time_min_s).join(','));
  n++;console.log('ok',n,'rede real: 1 wait + 9 gap declarados, nenhum inferido');
}
ok('opções null = padrão declarado no grafo NPC',()=>{
  assert.equal(brechaAceitavelTravessia([0,0,0],[0,0,10],[],null),true);
  assert.throws(()=>grafoDoSliceUrbano(null),/config\.crossing\.points inválido/);
  assert.throws(()=>grafoDoSliceUrbano({crossing:{points:[[0,0,0],[1e308,0,0]]}}),
    /config\.crossing\.points inválido/);
  const g=new GrafoNPC(grafoGap());
  assert.deepEqual(g.rota('a','d',null),g.rota('a','d',{}));
  assert.deepEqual([...g.distancias('a',null)],[...g.distancias('a',{})]);
  const reg=new RegistroBloqueios();
  reg.bloquear('e1',null);assert.equal(reg.ativo('e1',0),true);
  assert.throws(()=>new NPCGrafo(grafoGap(),null),/sem rota NPC undefined -> undefined/);
  const npc=new NPCGrafo(grafoGap(),{origem:'a',destino:'d'});
  assert.equal(npc.replanejar('a',null),true); // padrão sem forcar, sem lançar
  assert.ok(npc.update(0.1,null).position.every(Number.isFinite));
});

ok('getter hostil/mutante no grafo reprova nomeado sem lançar',()=>{
  // Fotografia SSOT: schema/no/aresta/control hostis lancavam o erro
  // cru no gate e na regra; id/kind Symbol lancavam na interpolacao.
  const boom=()=>{throw new Error('boom');};
  const hostil=(mut)=>{const g=grafoGap();mut(g);return validarGrafoNPC(g);};
  for(const [mut,padrao] of [
    [g=>Object.defineProperty(g,'schema',{get:boom}),/schema .* ausente/],
    [g=>Object.defineProperty(g,'nodes',{get:boom}),/nodes não é lista/],
    [g=>Object.defineProperty(g.nodes[0],'id',{get:boom}),/nó inválido\/duplicado: ilegivel/],
    [g=>Object.defineProperty(g.edges[0],'kind',{get:boom}),/kind inválido: calc-a:ilegivel/],
    [g=>{g.nodes[0].id=Symbol('a');},/nó inválido\/duplicado: ilegivel/],
    [g=>{g.edges[0].kind=Symbol('x');},/kind inválido: calc-a:ilegivel/],
  ]){
    const v=hostil(mut);
    assert.equal(v.ok,false,JSON.stringify(v));
    assert.match(v.erros.join(';'),padrao);
  }
  const {p:revogado,revoke}=Proxy.revocable(grafoGap(),{});revoke();
  assert.equal(validarGrafoNPC(revogado).ok,false);
  // Regra direta: signal/control hostis fecham do_not_cross invalido,
  // sem vazar sentinela no snapshot; kind mutante e lido 1x.
  const sinal=edge({});Object.defineProperty(sinal,'signal_group',{get:boom});
  const regraSinal=regraControleTravessia(sinal);
  assert.equal(regraSinal.rule,'do_not_cross');
  assert.equal(regraSinal.motivo,'signal-group-invalido');
  const controle=edge({signal_group:'ped',
    control:ctl('wait_signal_phase',{signal_group:'ped'})});
  Object.defineProperty(controle.control,'npc_rule',{get:boom});
  const regraControle=regraControleTravessia(controle);
  assert.equal(regraControle.rule,'do_not_cross');
  assert.equal(regraControle.valido,false);
  assert.doesNotThrow(()=>JSON.stringify(regraControle));
  let leiturasKind=0;const mutante={signal_group:'ped'};
  Object.defineProperty(mutante,'kind',
    {get:()=>++leiturasKind===1?'crossing':'sidewalk'});
  assert.equal(regraControleTravessia(mutante).rule,'wait_signal_phase');
  assert.equal(leiturasKind,1);
  // GrafoNPC: a fotografia validada e a roteada (cost_m mutante
  // lido 1x, custo conferido e o da rota).
  const g=grafoGap();let leiturasCusto=0;
  Object.defineProperty(g.edges[0],'cost_m',
    {get:()=>++leiturasCusto===1?5:1e308});
  const rota=new GrafoNPC(g).rota('a','d');
  assert.equal(leiturasCusto,1);
  assert.ok(rota.cost_m<100,`custo ${rota.cost_m}`);
  assert.equal(validarGrafoNPC(grafoGap()).ok,true);
});
ok('lista do grafo acima do teto reprova inteira sem fotografar buraco',()=>{
  // nodes/edges esparsos gigantes fotografavam buraco a buraco por
  // segundos (20M = 3,1 s em componentes) antes de reprovar/degradar.
  const gigante=new Array(LISTA_GRAFO_NPC_MAX+1);
  gigante[0]={id:'a',position:[0,0,0]};
  assert.deepEqual(componentesPedonais({nodes:gigante,edges:[]}),[]);
  const v=validarGrafoNPC({schema:'boas/pedestrian-runtime-v1',
    coordinate_space:'X,Z,-Y',
    nodes:[{id:'a',position:[0,0,0]},{id:'b',position:[10,0,0]}],
    edges:gigante});
  assert.equal(v.ok,false);
  assert.deepEqual(v.erros,['edges não é lista']);
  assert.equal(validarGrafoNPC(grafoGap()).ok,true);
});
console.log(`${n}/${n} verdes`);
