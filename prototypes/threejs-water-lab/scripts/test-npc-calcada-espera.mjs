// NPC na rede de calçada com espera nas travessias.
// Sinalizada (Chile): verde ped. Candidata sem sinal: observação no
// meio-fio + tráfego livre. Nada aprovado por inércia.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {NPCGrafo,GrafoNPC,travessiaLivreDeCarros} from '../src/simulation/npcGrafo.js';
import {validarRedeCalcada,grafoNPCDaCalcada,prepararFonteCalcada,
  carregarRedeCalcada,ESPERA_OBSERVACAO_S} from '../src/simulation/sidewalkSource.js';

let n=0;const ok=async(nome,fn)=>{await fn();n++;console.log('ok',n,nome);};
const config={crossing:{points:[[0,0,0],[10,0,0]]}};

// Rede sintética no schema real: 2 paradas, 1 travessia sinalizada e
// 1 candidata sem sinal ligando os lados.
function redeSintetica(){
  const node=(id,x,z,kind='corner',extra={})=>({id,position:[x,0,z],kind,
    support:'pending',drape_required:true,...extra});
  return {schema:'boas/sidewalk-network-v1',status:'candidate',approved:false,
    coordinate_space:'X,Z,-Y',
    nodes:[node('bus-stop:a',0,0,'bus-stop-platform',{stop_id:'a'}),
      node('calcada-a',5,0,'bus-stop-sidewalk',{stop_id:'a'}),
      node('canto-a',10,0),node('canto-b',10,10),node('calcada-b',5,10,'bus-stop-sidewalk',{stop_id:'b'}),
      node('bus-stop:b',0,10,'bus-stop-platform',{stop_id:'b'}),
      node('canto-c',20,0),node('canto-d',20,10)],
    edges:[
      {id:'sw-0',from:'bus-stop:a',to:'calcada-a',kind:'platform-access',length_m:5,width_m:2},
      {id:'sw-1',from:'calcada-a',to:'canto-a',kind:'sidewalk',length_m:5,width_m:2},
      {id:'sw-2',from:'canto-a',to:'canto-b',kind:'crossing',length_m:10,width_m:1.7,
        access:'candidate',approved:false,support:'pending',
        crossing_id:'slice-crossing-chile',signal_group:'ped',
        crossing_time_min_s:12,ped_phase_min_s:12,
        control:{schema:'boas/crossing-control-decision-v1',
          control_type:'signalized_adaptation_candidate',signal_group:'ped',
          location_verified:false,fidelity_claim:false,
          npc_rule:'wait_signal_phase',vehicle_rule:'signal_phase',approved:false}},
      {id:'sw-3',from:'canto-b',to:'calcada-b',kind:'sidewalk',length_m:5,width_m:2},
      {id:'sw-4',from:'calcada-b',to:'bus-stop:b',kind:'platform-access',length_m:5,width_m:2},
      {id:'sw-5',from:'canto-a',to:'canto-c',kind:'corner-link',length_m:10,width_m:2},
      {id:'sw-6',from:'canto-c',to:'canto-d',kind:'crossing',length_m:10,width_m:1.7,
        access:'candidate',approved:false,support:'pending',
        crossing_id:'crossing-declarada:x',signal_group:null,
        crossing_time_min_s:12,ped_phase_min_s:null,
        control:{schema:'boas/crossing-control-decision-v1',
          control_type:'unsignalized_candidate',signal_group:null,
          location_verified:false,fidelity_claim:false,
          npc_rule:'gap_acceptance',vehicle_rule:'yield_to_pedestrian_in_crossing',
          approved:false}},
      {id:'sw-7',from:'canto-d',to:'canto-b',kind:'corner-link',length_m:10,width_m:2}],
    stops:[{stop_id:'a',pedestrian_node_id:'bus-stop:a',sidewalk_node_id:'calcada-a'},
      {stop_id:'b',pedestrian_node_id:'bus-stop:b',sidewalk_node_id:'calcada-b'}],
    crossings:[],stats:{},validation:{paradas_todas_alcancaveis:true}};
}

await ok('validar/converter preserva candidate e separa sinal de observação',()=>{
  const doc=redeSintetica(),v=validarRedeCalcada(doc);
  assert.equal(v.ok,true,v.erros.join(';'));
  assert.equal(v.crossings,2);assert.equal(v.sinalizadas,1);assert.equal(v.semSinal,1);
  const g=grafoNPCDaCalcada(doc);
  assert.equal(g.approved,false);
  const sinal=g.edges.find(e=>e.crossing_id==='slice-crossing-chile');
  const cand=g.edges.find(e=>e.crossing_id==='crossing-declarada:x');
  assert.equal(sinal.espera,'sinal');assert.equal(sinal.signal_group,'ped');
  assert.equal(cand.espera,'observacao-trafego');
  assert.equal(cand.signal_group,null);
  assert.equal(ESPERA_OBSERVACAO_S,1); // A/B 0/1/2 s 2026-12-15
  assert.equal(cand.espera_observacao_s,ESPERA_OBSERVACAO_S);
  assert.equal(cand.exige_trafego_livre,true);
  assert.equal(cand.approved,false);
  assert.equal(sinal.control_rule,'wait_signal_phase');
  assert.equal(cand.control_rule,'gap_acceptance');
  assert.equal(cand.crossing_time_min_s,12);
  assert.deepEqual(v.travessias_por_regra,
    {wait_signal_phase:1,gap_acceptance:1,do_not_cross:0});
});

await ok('fonte calcada: pares parada->parada com travessia na rota',()=>{
  const f=prepararFonteCalcada({doc:redeSintetica(),config,quantidade:2});
  assert.equal(f.fonte,'rede-calcada');
  assert.equal(f.resumo.approved,false);
  assert.equal(f.pares.length,2);
  assert.ok(f.pares.every(p=>p.travessias>=1));
});

await ok('fallback declarado sem doc/inválido',()=>{
  assert.equal(prepararFonteCalcada({doc:null,config}).fonte,'slice-urbano');
  const f=prepararFonteCalcada({doc:{schema:'x'},config});
  assert.equal(f.fonte,'slice-urbano');assert.match(f.motivo,/inválida/);
  // Id numerico reprova nomeado e cai no fallback, sem lancar no GrafoNPC.
  const numerica=redeSintetica();
  numerica.nodes[0]={...numerica.nodes[0],id:1};
  assert.equal(validarRedeCalcada(numerica).ok,false);
  assert.equal(prepararFonteCalcada({doc:numerica,config}).fonte,'slice-urbano');
});

await ok('travessia livre: movimento bloqueia, parado cede, rápido aproxima bloqueia',()=>{
  const a=[0,0,0],b=[0,0,10];
  assert.equal(travessiaLivreDeCarros(a,b,[]),true);
  assert.equal(travessiaLivreDeCarros(a,b,[{p:[1,0,5],speed:3}]),false);
  assert.equal(travessiaLivreDeCarros(a,b,[{p:[1,0,5],speed:0}]),true);
  assert.equal(travessiaLivreDeCarros(a,b,[{p:[10,0,5],speed:6}]),false);
  assert.equal(travessiaLivreDeCarros(a,b,[{p:[10,0,5],speed:2}]),true);
});

// Anda um NPC até chegar; devolve estados vistos e maior passo.
function andar(npc,{dt=.1,maxS=300,signalGreen=()=>true,cars=()=>[]}={}){
  const estados=new Map();let maxPasso=0,antes=npc.p.slice(),t=0;
  while(!npc.done&&t<maxS){
    const s=npc.update(dt,{signalGreen,cars:cars(t)});
    estados.set(s.estado,(estados.get(s.estado)??0)+dt);
    maxPasso=Math.max(maxPasso,Math.hypot(s.position[0]-antes[0],s.position[2]-antes[2]));
    antes=s.position.slice();t+=dt;
  }
  return {estados,maxPasso,t,done:npc.done,walked:npc.walked};
}

await ok('candidata sem sinal: espera observação no meio-fio antes de entrar',()=>{
  const g=grafoNPCDaCalcada(redeSintetica());
  // Força a rota pela candidata bloqueando a sinalizada no grafo.
  g.edges=g.edges.filter(e=>e.crossing_id!=='slice-crossing-chile');
  const npc=new NPCGrafo(g,{origem:'bus-stop:a',destino:'bus-stop:b',speed:1.35});
  const r=andar(npc);
  assert.equal(r.done,true);
  assert.ok((r.estados.get('aguardando-observacao')??0)>=ESPERA_OBSERVACAO_S-.11,
    JSON.stringify([...r.estados]));
  assert.ok(r.maxPasso<=.14,`passo ${r.maxPasso}`);
});

await ok('candidata sem sinal: tráfego em movimento segura, depois libera',()=>{
  const g=grafoNPCDaCalcada(redeSintetica());
  g.edges=g.edges.filter(e=>e.crossing_id!=='slice-crossing-chile');
  const npc=new NPCGrafo(g,{origem:'bus-stop:a',destino:'bus-stop:b',speed:1.35});
  // Carro em movimento sobre a travessia candidata (x=20,z=5) ate 18 s (NPC chega ao meio-fio ~15 s).
  const r=andar(npc,{cars:t=>t<18?[{p:[20,0,5],speed:3}]:[]});
  assert.equal(r.done,true);
  assert.ok((r.estados.get('aguardando-trafego')??0)>0,JSON.stringify([...r.estados]));
  assert.ok((r.estados.get('aguardando-observacao')??0)>=ESPERA_OBSERVACAO_S-.11);
});

await ok('sinalizada: espera o verde ped, sem observação extra',()=>{
  const g=grafoNPCDaCalcada(redeSintetica());
  g.edges=g.edges.filter(e=>e.crossing_id!=='crossing-declarada:x');
  const npc=new NPCGrafo(g,{origem:'bus-stop:a',destino:'bus-stop:b',speed:1.35});
  let t=0;
  const r=andar(npc,{signalGreen:()=>{t+=.1;return t>8;}});
  assert.equal(r.done,true);
  assert.ok((r.estados.get('aguardando-sinal')??0)>0,JSON.stringify([...r.estados]));
  assert.equal(r.estados.get('aguardando-observacao')??0,0);
});

await ok('loader: ok e HTTP erro viram resumo honesto',async()=>{
  const doc=redeSintetica();
  const bom=await carregarRedeCalcada(async()=>({ok:true,text:async()=>JSON.stringify(doc)}));
  assert.equal(bom.resumo.loaded,true);assert.equal(bom.resumo.crossings,2);
  // Chave duplicada nao lava approved (parser estrito SSOT no loader).
  const texto=JSON.stringify(doc).replace(/"approved":(true|false)/,'"approved":false,"approved":true');
  const dup=await carregarRedeCalcada(async()=>({ok:true,text:async()=>texto}));
  assert.equal(dup.doc,null);assert.equal(dup.resumo.loaded,false);
  assert.match(dup.resumo.error,/duplicada.*"approved"/);
  const ruim=await carregarRedeCalcada(async()=>({ok:false,status:404}));
  assert.equal(ruim.doc,null);assert.match(ruim.resumo.error,/404/);
  // ok coagido ('false'/1/[], truthy) nao carrega rede de HTTP de erro.
  for(const okCoagido of ['false',1,[]]){
    const r=await carregarRedeCalcada(async()=>({ok:okCoagido,status:404,text:async()=>JSON.stringify(doc)}));
    assert.equal(r.doc,null);assert.equal(r.resumo.loaded,false);assert.match(r.resumo.error,/404/);
  }
  // Valor lancado ilegiveis nao quebra o catch (loader nunca lanca).
  for(const valor of [Object.create(null),{get message(){throw new Error('getter')}}]){
    const r=await carregarRedeCalcada(async()=>{throw valor});
    assert.equal(r.doc,null);assert.match(r.resumo.error,/ileg/);
  }
  const real=await carregarRedeCalcada(async()=>{throw new Error('rede caiu')});
  assert.equal(real.resumo.error,'rede caiu');
});

// Rede real versionada: ausência reprova (fail-closed).
const realUrl=new URL('../public/data/sidewalk-network.json',import.meta.url);
{
  const doc=JSON.parse(readFileSync(realUrl,'utf8'));
  const v=validarRedeCalcada(doc);
  assert.equal(v.ok,true,v.erros.join(';'));
  const f=prepararFonteCalcada({doc,config,quantidade:6});
  assert.equal(f.fonte,'rede-calcada');
  console.log('rede real',JSON.stringify({nodes:v.nodes,edges:v.edges,
    crossings:v.crossings,sinalizadas:v.sinalizadas,semSinal:v.semSinal,
    pares:f.pares.map(p=>({cost_m:p.cost_m,travessias:p.travessias,
      sinalizadas:p.travessias_sinalizadas}))}));
  // 6 NPCs parada->parada, fase ped 12 s a cada 51 s, sem carros:
  // todos chegam andando, esperando sinal/observação onde a rota pede.
  let esperaSinal=0,esperaObs=0,chegaram=0,maxPasso=0;
  for(const [i,par] of f.pares.entries()){
    const npc=new NPCGrafo(f.grafo,{id:i,origem:par.origem,destino:par.destino,
      speed:1.25+(i%3)*.1,lane:par.lane});
    let t=par.delay_s??0,antes=npc.p.slice();
    while(!npc.done&&t<900){
      const s=npc.update(.1,{signalGreen:g=>g==='ped'&&(t%51)>=39});
      if(s.estado==='aguardando-sinal')esperaSinal+=.1;
      if(s.estado==='aguardando-observacao')esperaObs+=.1;
      maxPasso=Math.max(maxPasso,Math.hypot(s.position[0]-antes[0],s.position[2]-antes[2]));
      antes=s.position.slice();t+=.1;
    }
    if(npc.done)chegaram++;
    console.log('npc',i,par.origem,'->',par.destino,
      JSON.stringify({done:npc.done,walked:Math.round(npc.walked),t:Math.round(t)}));
  }
  assert.equal(chegaram,f.pares.length);
  assert.ok(maxPasso<=.16,`passo máximo ${maxPasso}`);
  console.log('esperas reais',JSON.stringify({sinal_s:Math.round(esperaSinal),
    observacao_s:Math.round(esperaObs),maxPasso_m:Math.round(maxPasso*1000)/1000}));
  n++;console.log('ok',n,'rede real: NPCs parada->parada chegam esperando nas travessias');
}

await ok('validador calcada: entradas nulas/length invalido reprovam sem lancar',()=>{
  const base=()=>({schema:'boas/sidewalk-network-v1',coordinate_space:'X,Z,-Y',
    nodes:[{id:'a',position:[0,0,0]},{id:'b',position:[10,0,0]}],
    edges:[{id:'e1',from:'a',to:'b',kind:'sidewalk',length_m:10}],
    stops:[{stop_id:'s1',pedestrian_node_id:'a'}]});
  assert.equal(validarRedeCalcada(base()).ok,true);
  for(const mut of [d=>d.nodes.push(null),d=>d.edges.push(null),d=>d.stops.push(null),
    d=>{d.edges[0].length_m=NaN;},d=>{d.edges[0].length_m=-5;},d=>{d.edges[0].width_m=NaN;},
    // Kind fora do vocabulario do gerador virava sidewalk andavel
    // (pista sem controle de travessia): reprova nomeado.
    d=>{d.edges[0].kind='road';},d=>{d.edges[0].kind='crossing_unmarked';},
    d=>{d.edges[0].kind=null;},
    d=>{d.nodes='ab';}]){
    const d=base();mut(d);assert.equal(validarRedeCalcada(d).ok,false);}
  const pista=base();pista.edges[0].kind='road';
  assert.match(validarRedeCalcada(pista).erros.join(';'),/kind invalido: e1:road/);
  assert.equal(prepararFonteCalcada({doc:pista,config}).fonte,'slice-urbano');
  // length_m mentiroso virava cost_m: 0,01/20000 numa aresta real
  // de 10 m passavam na faixa e a rota nascia com custo ficticio.
  for(const mentiroso of [0.01,20000]){
    const d=base();d.edges[0].length_m=mentiroso;
    assert.equal(validarRedeCalcada(d).ok,false);
    assert.match(validarRedeCalcada(d).erros.join(';'),
      new RegExp(`length_m ${mentiroso} != distancia entre nos 10: e1`));
    assert.equal(prepararFonteCalcada({doc:d,config}).fonte,'slice-urbano');
  }
  const folga=base();folga.edges[0].length_m=11; // dentro de max(1,20%)
  assert.equal(validarRedeCalcada(folga).ok,true);
  // Mao unica declarada nao pode sumir na conversao: sem o campo o
  // GrafoNPC roteava b->a numa aresta so a->b; 'false' nao e false.
  const maoUnica=base();maoUnica.edges[0].bidirectional=false;
  assert.equal(validarRedeCalcada(maoUnica).ok,true);
  const grafoMaoUnica=new GrafoNPC(grafoNPCDaCalcada(maoUnica));
  assert.ok(grafoMaoUnica.rota('a','b'));
  assert.equal(grafoMaoUnica.rota('b','a'),null);
  const coagido=base();coagido.edges[0].bidirectional='false';
  assert.equal(validarRedeCalcada(coagido).ok,false);
  assert.match(validarRedeCalcada(coagido).erros.join(';'),
    /bidirectional invalido: e1:false/);
  assert.equal(prepararFonteCalcada({doc:coagido,config}).fonte,'slice-urbano');
  // Lista esparsa gigante iterava buraco a buraco e gerava milhoes
  // de erros antes de reprovar; acima do teto SSOT vale ilegivel
  // inteira, reprova nomeado e cai no fallback declarado.
  for(const campo of ['nodes','edges','stops']){
    const d=base();const gigante=[];gigante.length=2_000_000;d[campo]=gigante;
    const v=validarRedeCalcada(d);
    assert.equal(v.ok,false);
    assert.match(v.erros.join(';'),new RegExp(`${campo} nao e lista`));
    assert.ok(v.erros.length<5,`erros ${v.erros.length}`);
    assert.equal(prepararFonteCalcada({doc:d,config}).fonte,'slice-urbano');
  }
  const revogada=Proxy.revocable([],{});revogada.revoke();
  const dRev=base();dRev.nodes=revogada.proxy;
  assert.equal(validarRedeCalcada(dRev).ok,false);
  assert.match(validarRedeCalcada(dRev).erros.join(';'),/nodes nao e lista/);
  // Getter mutante trocando a lista entre validar e converter:
  // reler cru lancava o erro do proxy revogado ou montava grafo
  // com milhoes de nos esparsos; fotografia reprova nomeado.
  for(const [campo,troca] of [['edges',revogada.proxy],
      ['nodes',Object.assign([],{length:2_000_000})]]){
    const d=base();const sa=d[campo];let leituras=0;
    Object.defineProperty(d,campo,{get(){leituras++;
      return leituras<=1?sa:troca;}});
    assert.throws(()=>grafoNPCDaCalcada(d),
      new RegExp(`${campo} nao e lista`));
  }
  assert.equal(grafoNPCDaCalcada(base()).nodes.length,2);
  const f=prepararFonteCalcada({doc:base(),config,quantidade:NaN});
  assert.equal(f.fonte,'slice-urbano');assert.equal(f.pares.length,6);
  assert.match(f.motivo,/quantidade-calcada-invalida/);
});
await ok('opções null = padrão: erro nomeado do slice, sem TypeError opaco',async()=>{
  assert.throws(()=>prepararFonteCalcada(null),/config\.crossing\.points inválido/);
  assert.equal(prepararFonteCalcada({doc:null,config}).fonte,'slice-urbano');
});
await ok('opções hostis degradam no padrão, sem apagar o campo são',()=>{
  // doc ilegível vale ausente: fallback declarado com a quantidade sã.
  const semDoc=prepararFonteCalcada(
    {get doc(){throw new Error('boom');},config,quantidade:2});
  assert.equal(semDoc.fonte,'slice-urbano');assert.equal(semDoc.pares.length,2);
  assert.match(semDoc.motivo,/não carregada/);
  // quantidade ilegível vale o padrão 6, doc/config sãos preservados.
  const qtdPadrao=prepararFonteCalcada(
    {doc:null,config,get quantidade(){throw new Error('boom');}});
  assert.equal(qtdPadrao.fonte,'slice-urbano');assert.equal(qtdPadrao.pares.length,6);
  // config ilegível não derruba a rede válida, que nem usa config;
  // sem doc, vale ausente e o slice reprova nomeado, sem vazar o boom.
  const valida=prepararFonteCalcada({doc:redeSintetica(),
    get config(){throw new Error('boom');},quantidade:2});
  assert.equal(valida.fonte,'rede-calcada');assert.equal(valida.pares.length,2);
  assert.throws(()=>prepararFonteCalcada({doc:null,
    get config(){throw new Error('boom');}}),
    /config\.crossing\.points inválido/);
  // Proxy revogado nas opções idem: padrão inteiro, erro nomeado.
  const revogado=Proxy.revocable({},{});revogado.revoke();
  assert.throws(()=>prepararFonteCalcada(revogado.proxy),
    /config\.crossing\.points inválido/);
  // Getter mutante de quantidade é lido 1x: o valor fotografado manda.
  let leituras=0;
  const mutante=prepararFonteCalcada({doc:null,config,
    get quantidade(){leituras++;return leituras===1?2:99;}});
  assert.equal(mutante.pares.length,2);assert.equal(leituras,1);
});
console.log(`${n}/${n} verdes`);
