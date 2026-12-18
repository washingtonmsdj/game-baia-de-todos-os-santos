// Contrato da rota candidata da missao (onda 2, tarefa 7): schema,
// approved=false, trechos, espacamento sem salto pela escarpa,
// encaixe nos marcos/spawn, --check deterministico e etapas reais
// montadas com marcos+rota do dado versionado.
// Uso: node scripts/test-missao-rota.mjs
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {validarRotaMissao,extrairEtapas,proximaMissaoDe,prazoEntregaMs,
  carregarRotaMissao,WAYPOINTS_MAX_POR_TRECHO}
  from '../src/objetivoTutorial.js';
import {validarMarcos} from '../src/marcosReais.js';
import {extrairCorredor} from '../src/minimapaCorredor.js';
import {montarRotaMissao} from './gerar-rota-missao.mjs';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',nome);};
const ler=rel=>JSON.parse(readFileSync(new URL(rel,import.meta.url),'utf8'));
const rotaDoc=ler('../public/data/missao-corredor-rota.json');
const marcosDoc=ler('../public/data/marcos.json');
const slice=ler('../public/data/urban_slice.json');
const distXZ=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);

ok('rota valida no schema e segue candidata approved=false',()=>{
  const v=validarRotaMissao(rotaDoc);
  assert.equal(v.loaded,true);assert.equal(v.approved,false);
  assert.equal(rotaDoc.status,'candidate');assert.equal(rotaDoc.approved,false);
  assert.deepEqual(Object.keys(v.trechos),['lacerda','mercado','retorno']);
  assert.equal(validarRotaMissao({...rotaDoc,schema:'outro'}).loaded,false);
  assert.equal(validarRotaMissao(null).loaded,false);
  // Schema nao-texto/ilegivel reprova nomeado, sem lancar na
  // interpolacao do motivo (null-proto/Symbol/toString/getter).
  const getter={};Object.defineProperty(getter,'schema',
    {get(){throw new Error('getter');}});
  for(const docRuim of [{schema:Object.create(null)},{schema:Symbol('x')},
    {schema:{toString(){throw new Error('boom');}}},{schema:{x:1}},getter]){
    const r=validarRotaMissao(docRuim);
    assert.equal(r.loaded,false);assert.equal(r.trechos,null);
    assert.match(r.motivo,/^schema inesperado: /);
    assert.doesNotMatch(r.motivo,/object Object/);
  }
  assert.equal(validarRotaMissao({schema:'outro'}).motivo,
    'schema inesperado: outro');
  assert.equal(validarRotaMissao({}).motivo,'schema inesperado: sem schema');
  // Getter hostil fora do schema (trechos/trecho/waypoints) reprova
  // nomeado sem lancar — derrubava validarRotaMissao e, via
  // extrairEtapas, a criacao do objetivo inteiro. Metadado
  // ilegivel (status/de) vira null e a rota valida segue carregando.
  const boom=()=>{throw new Error('boom');};
  const trechoOk=rotaDoc.trechos.lacerda;
  for(const docRuim of [
    {schema:rotaDoc.schema,get trechos(){boom();}},
    {schema:rotaDoc.schema,trechos:{get lacerda(){boom();}}},
    {schema:rotaDoc.schema,trechos:{lacerda:
      {...trechoOk,get waypoints(){boom();}}}}]){
    const r=validarRotaMissao(docRuim);
    assert.equal(r.loaded,false);assert.equal(r.trechos,null);
    assert.match(r.motivo,/trecho lacerda invalido/);
  }
  // Lista/ponto revogados e length hostil: a checagem crua
  // lancava na propria validacao em vez de reprovar nomeado.
  const rev=v=>{const q=Proxy.revocable(v,{});q.revoke();return q.proxy;};
  for(const wps of [rev(trechoOk.waypoints),
    [trechoOk.waypoints[0],rev(trechoOk.waypoints[1])],
    new Proxy(trechoOk.waypoints,{get:(o,k)=>{
      if(k==='length')boom();return o[k];}})]){
    const r=validarRotaMissao({schema:rotaDoc.schema,trechos:
      {...rotaDoc.trechos,lacerda:{...trechoOk,waypoints:wps}}});
    assert.equal(r.loaded,false);assert.equal(r.trechos,null);
    assert.match(r.motivo,/trecho lacerda invalido/);
  }
  // Sem teto de contagem, length de dezenas de milhoes com ponto
  // valido por indice travava o validador no boot (>5 s na sonda)
  // em vez de reprovar nomeado: acima do teto nem le os indices;
  // no teto exato a rota sintetica segue valida.
  let leituras=0;
  const wpsAbsurdos=new Proxy([],{get:(o,k)=>{
    if(k==='length')return 50000000;
    leituras++;return [0,0,0];}});
  const rAbsurda=validarRotaMissao({schema:rotaDoc.schema,trechos:
    {...rotaDoc.trechos,lacerda:{...trechoOk,waypoints:wpsAbsurdos}}});
  assert.equal(rAbsurda.loaded,false);assert.equal(rAbsurda.trechos,null);
  assert.match(rAbsurda.motivo,/trecho lacerda invalido/);
  assert.equal(leituras,0);
  const noTeto=Array.from({length:WAYPOINTS_MAX_POR_TRECHO},
    (_,i)=>[i*10,0,0]);
  const fimTeto=noTeto.at(-1)[0];
  const rotaTeto={schema:rotaDoc.schema,trechos:{
    lacerda:{waypoints:noTeto,distanciaM:fimTeto},
    mercado:{waypoints:[[fimTeto,0,0],[fimTeto+10,0,0]],distanciaM:10},
    retorno:{waypoints:[[fimTeto+10,0,0],[fimTeto+20,0,0]],
      distanciaM:10}}};
  assert.equal(validarRotaMissao(rotaTeto).loaded,true);
  rotaTeto.trechos.lacerda.waypoints=[...noTeto,[fimTeto+10,0,0]];
  rotaTeto.trechos.lacerda.distanciaM=fimTeto+10;
  assert.equal(validarRotaMissao(rotaTeto).loaded,false);
  const semMeta=validarRotaMissao({...rotaDoc,get status(){boom();},
    trechos:{...rotaDoc.trechos,
      lacerda:{...trechoOk,get de(){boom();}}}});
  assert.equal(semMeta.loaded,true);
  assert.equal(semMeta.status,null);
  assert.equal(semMeta.trechos.lacerda.de,null);
  assert.equal(semMeta.trechos.lacerda.para,trechoOk.para);
  // Metadado gigante nao vai cru p/ o snapshot (mesma regua
  // textoPainel dos marcos): status/de truncam declarados com …
  // e motivo/status da rota nao carregada idem nas omitidas.
  const gigante='x'.repeat(100000);
  const metaGigante=validarRotaMissao({...rotaDoc,status:gigante,
    trechos:{...rotaDoc.trechos,
      lacerda:{...trechoOk,de:gigante,para:gigante}}});
  assert.equal(metaGigante.loaded,true);
  assert.equal(metaGigante.status.length,120);
  assert.ok(metaGigante.status.endsWith('…'));
  assert.equal(metaGigante.trechos.lacerda.de.length,120);
  assert.equal(metaGigante.trechos.lacerda.para.length,120);
  // Extracao com rota ilegivel cai no tutorial curto, sem lancar.
  const corredor=extrairCorredor(slice,null,validarMarcos(marcosDoc));
  const etapas=extrairEtapas(corredor,
    {schema:rotaDoc.schema,get trechos(){boom();}});
  assert.equal(etapas.completa,false);
  assert.ok(etapas.etapas.length>0);
  assert.match(etapas.omitidasMotivos.lacerda,/trecho lacerda invalido/);
  const etapasMotivoGigante=extrairEtapas(corredor,
    {loaded:false,trechos:null,motivo:gigante,status:gigante});
  assert.equal(etapasMotivoGigante.rota.motivo.length,120);
  assert.equal(etapasMotivoGigante.rota.status.length,120);
  assert.equal(etapasMotivoGigante.omitidasMotivos.lacerda.length,120);
  assert.equal(etapasMotivoGigante.omitidasMotivos.mercado.length,120);
});

ok('waypoints finitos, espacamento <=90 m (sem salto pela escarpa)',()=>{
  for(const [nome,t] of Object.entries(rotaDoc.trechos)){
    assert.ok(t.waypoints.length>=2,nome);
    assert.ok(t.distanciaM>0,nome);
    for(let i=0;i+1<t.waypoints.length;i++){
      const d=distXZ(t.waypoints[i],t.waypoints[i+1]);
      assert.ok(d<=90,`${nome} salto de ${d.toFixed(1)} m entre waypoints`);
    }
  }
});

ok('primeiro/ultimo waypoint a <=40 m dos marcos/spawn do trecho',()=>{
  const marco=id=>marcosDoc.marcos.find(m=>m.id===id).position;
  const sinal=[...slice.signals].sort((a,b)=>
    distXZ(a.position,slice.junction)-distXZ(b.position,slice.junction))[0];
  const extremos={
    lacerda:[sinal.position,marco('elevador-lacerda')],
    mercado:[marco('elevador-lacerda'),marco('mercado-modelo')],
    retorno:[marco('mercado-modelo'),slice.spawn],
  };
  for(const [nome,[de,para]] of Object.entries(extremos)){
    const w=rotaDoc.trechos[nome].waypoints;
    assert.ok(distXZ(w[0],de)<=40,`${nome} inicio longe do marco`);
    assert.ok(distXZ(w[w.length-1],para)<=40,`${nome} fim longe do marco`);
  }
});

ok('gerador --check deterministico (fontes nao mudaram)',()=>{
  const saida=execFileSync(process.execPath,
    ['scripts/gerar-rota-missao.mjs','--check'],{encoding:'utf8'});
  assert.match(saida,/--check ok/);
});

ok('gerador reprova fonte quebrada sem inventar rota',()=>{
  // Sonda 18/12: no gerador cru, no duplicado teleportava o
  // waypoint a 10 km, marco [x,y] gerava encaixe NaN->null e chave
  // JSON duplicada fazia a ultima vencer — tudo gravado com rc 0.
  const hashes={rede:'a'.repeat(64),marcos:'b'.repeat(64),slice:'c'.repeat(64)};
  const rede=()=>({navigation:{
    nodes:[['a',0],['b',80],['c',160],['d',240]]
      .map(([id,x])=>({id,position:[x,0,0]})),
    edges:[['a','b'],['b','c'],['c','d']].map(([from,to])=>({from,to}))}});
  const marcos=()=>({marcos:[
    {id:'elevador-lacerda',position:[80,0,0]},
    {id:'mercado-modelo',position:[160,0,0]}]});
  const sliceDoc=()=>({spawn:[240,0,0],junction:[0,0,0],
    signals:[{group:'main',position:[0,0,0]}]});
  const valida=montarRotaMissao(rede(),marcos(),sliceDoc(),hashes);
  assert.equal(valida.approved,false);
  assert.equal(valida.trechos.mercado.distanciaM,80);
  assert.deepEqual(valida.trechos.retorno.waypoints.at(-1),[240,0,0]);
  assert.equal(validarRotaMissao(valida).loaded,true,
    'rota gerada passa na regua do runtime');
  const quebradas=[
    [/id duplicado/,()=>{const r=rede();
      r.navigation.nodes.push({id:'b',position:[10000,0,0]});
      return [r,marcos(),sliceDoc()];}],
    [/id deve ser texto/,()=>{const r=rede();
      r.navigation.nodes[1].id=1;return [r,marcos(),sliceDoc()];}],
    [/referencia nó inexistente/,()=>{const r=rede();
      r.navigation.edges[0].to='fantasma';return [r,marcos(),sliceDoc()];}],
    [/3 coordenadas finitas/,()=>{const m=marcos();
      m.marcos[1].position=[200,0];return [rede(),m,sliceDoc()];}],
    [/3 coordenadas finitas/,()=>{const r=rede();
      r.navigation.nodes[1].position=[1e308,0,0];
      return [r,marcos(),sliceDoc()];}],
    [/id duplicado/,()=>{const m=marcos();
      m.marcos.push({id:'mercado-modelo',position:[9999,0,9999]});
      return [rede(),m,sliceDoc()];}],
    [/marco mercado-modelo ausente/,()=>{
      const m=marcos();m.marcos.pop();return [rede(),m,sliceDoc()];}],
    [/urban_slice\.spawn deve ter 3/,()=>{const s=sliceDoc();
      s.spawn=[300,0];return [rede(),marcos(),s];}],
    [/signals\[0\]\.group deve ser texto/,()=>{const s=sliceDoc();
      s.signals[0].group={x:1};return [rede(),marcos(),s];}],
  ];
  for(const [padrao,montar] of quebradas)
    assert.throws(()=>montarRotaMissao(...montar(),hashes),padrao);
  assert.throws(()=>montarRotaMissao(rede(),marcos(),sliceDoc(),
    {...hashes,rede:'lixo'}),/hashes\.rede deve ser sha256/);
  // Rota que o runtime rejeita nao sai do gerador com rc 0: aresta
  // longa virava salto de waypoint de 500 m, marco a km da
  // navigation gravava encaixe de 9900 m sem ancorar e trecho
  // degenerado (extremos no mesmo no) gravava distancia 0 com
  // 1 waypoint — --check verde e missao completa caindo p/ o
  // tutorial curto em silencio no carregamento.
  const redeLonga={navigation:{
    nodes:[['a',0],['b',500],['c',1000]]
      .map(([id,x])=>({id,position:[x,0,0]})),
    edges:[['a','b'],['b','c']].map(([from,to])=>({from,to}))}};
  assert.throws(()=>montarRotaMissao(redeLonga,{marcos:[
    {id:'elevador-lacerda',position:[500,0,0]},
    {id:'mercado-modelo',position:[1000,0,0]}]},
    {spawn:[0,0,0],junction:[0,0,0],
      signals:[{group:'main',position:[0,0,0]}]},hashes),
  /salto de waypoint de 500 m/);
  const marcosLonge=marcos();
  marcosLonge.marcos[0].position=[10000,0,0];
  assert.throws(()=>montarRotaMissao(rede(),marcosLonge,sliceDoc(),hashes),
    /encaixe de elevador-lacerda a .* da navigation/);
  // Ancora vertical: navigation em outro datum de Y (nos a
  // 100 m, encaixe XZ zero) gravava com rc 0 e o runtime
  // derrubava a completa p/ o tutorial curto pela ancora Y
  // dos extremos de chao. No do Lacerda nao ancora no marco
  // (topo x base a pe): marco a 100 m do no segue gerando.
  const redeAlta=rede();
  for(const n of redeAlta.navigation.nodes)n.position[1]=100;
  assert.throws(()=>montarRotaMissao(redeAlta,marcos(),sliceDoc(),hashes),
    /encaixe vertical de sinal-main a 100 m do marco/);
  const marcosTopo=marcos();
  marcosTopo.marcos[0].position=[80,100,0];
  assert.equal(validarRotaMissao(
    montarRotaMissao(rede(),marcosTopo,sliceDoc(),hashes)).loaded,true,
    'Lacerda topo/base nao reprova a ancora vertical');
  // Emenda do Lacerda deslocada sozinha (no a 80 m do nivel do
  // Mercado, marcos no nivel certo) gravava rota que o runtime
  // agora rejeita: o gerador reprova nomeado, sem escrever.
  const redeEmendaAlta=rede();
  redeEmendaAlta.navigation.nodes[1].position[1]=80;
  assert.throws(()=>montarRotaMissao(redeEmendaAlta,marcos(),sliceDoc(),
    hashes),/encaixe vertical de elevador-lacerda a 80 m do nivel do Mercado/);
  assert.throws(()=>montarRotaMissao(
    {navigation:{nodes:[{id:'a',position:[0,0,0]}],
      edges:[{from:'a',to:'a'}]}},
    {marcos:[{id:'elevador-lacerda',position:[0,0,0]},
      {id:'mercado-modelo',position:[0,0,0]}]},
    {spawn:[0,0,0],junction:[0,0,0],
      signals:[{group:'main',position:[0,0,0]}]},hashes),
  /rota gerada nao passa na regua do runtime: trecho lacerda invalido/);
});

ok('etapas reais completas + extra; proxima missao e o Palacio',()=>{
  const corredor=extrairCorredor(slice,null,validarMarcos(marcosDoc));
  const {etapas,omitidas,completa,rota}=extrairEtapas(corredor,rotaDoc);
  assert.equal(completa,true);assert.deepEqual(omitidas,[]);
  assert.deepEqual(etapas.map(e=>e.id),
    ['olhar','juncao','sinal','lacerda','mercado','retorno','extra-palacio']);
  assert.ok(etapas.find(e=>e.id==='lacerda').waypoints.length>5);
  assert.equal(etapas.find(e=>e.id==='mercado').chegada,'bbox');
  assert.ok(etapas.find(e=>e.id==='mercado').bbox);
  assert.equal(rota.approved,false);
  const pm=proximaMissaoDe(corredor);
  assert.equal(pm.marcoId,'palacio-rio-branco');
  // Prazo calibrado pela distancia real de ida (prep §9.4).
  const ida=rotaDoc.trechos.lacerda.distanciaM+rotaDoc.trechos.mercado.distanciaM;
  assert.equal(prazoEntregaMs(ida),
    Math.round(2.5+(ida/3.5*1.4)/60)*60000);
  console.log(`  ida real ${ida.toFixed(1)} m · prazo suave ${prazoEntregaMs(ida)/60000} min`);
});

ok('sem rota ou sem marcos distantes: tutorial com omitidas e motivo',()=>{
  const corredor=extrairCorredor(slice,null,validarMarcos(marcosDoc));
  const semRota=extrairEtapas(corredor,null);
  assert.equal(semRota.completa,false);
  assert.deepEqual(semRota.etapas.map(e=>e.id),
    ['olhar','juncao','sinal','retorno']);
  assert.ok(semRota.omitidas.includes('lacerda'));
  assert.match(semRota.omitidasMotivos.lacerda,/rota/);
  const semMarcos=extrairEtapas(extrairCorredor(slice,null,null),rotaDoc);
  assert.equal(semMarcos.completa,false);
  assert.match(semMarcos.omitidasMotivos.mercado,/marcos distantes/);
  // Approved so vale carregado (mesma regua de resumoMarcos):
  // rota nao carregada com approved:true nao publica a candidata
  // aprovada no snapshot; carregada e aprovada segue exata.
  for(const rotaQuebrada of [{loaded:false,approved:true,motivo:'http-404'},
    {loaded:'false',approved:true}]){
    const r=extrairEtapas(corredor,rotaQuebrada);
    assert.equal(r.rota.loaded,false);
    assert.equal(r.rota.approved,false);
    assert.equal(r.completa,false);
  }
  assert.equal(extrairEtapas(corredor,{...rotaDoc,approved:true})
    .rota.approved,true);
});

ok('rota deslocada dos marcos nao monta missao completa',()=>{
  const corredor=extrairCorredor(slice,null,validarMarcos(marcosDoc));
  // Coerencia interna intacta (saltos/emendas/distancias), mas os
  // extremos ficam a ~700 m dos marcos/spawn: guiava a descida e a
  // entrega p/ o lugar errado e o fim da rota concluia as etapas la.
  const deslocada=structuredClone(rotaDoc);
  for(const t of Object.values(deslocada.trechos))
    t.waypoints=t.waypoints.map(([x,y,z])=>[x+500,y,z+500]);
  assert.equal(validarRotaMissao(deslocada).loaded,true,
    'documento segue internamente valido');
  const r=extrairEtapas(corredor,deslocada);
  assert.equal(r.completa,false);
  assert.deepEqual(r.etapas.map(e=>e.id),
    ['olhar','juncao','sinal','retorno']);
  assert.match(r.omitidasMotivos.lacerda,/desconectada dos marcos/);
  assert.match(r.omitidasMotivos.mercado,/desconectada dos marcos/);
  // Deslocada so na vertical (outro datum de Y): XZ ancora nos
  // marcos, mas o waypoint fica uma escarpa acima do chao e o
  // nivelOk da chegada/consumo nunca fecha — missao completa
  // impossivel sem fallback. Ancora Y dos extremos de chao
  // (sinal/Mercado/spawn) reprova; a emenda do Lacerda ancora
  // no nivel do Mercado, nao no topo do marco (~55 m acima da
  // base da chegada no dado real).
  const alta=structuredClone(rotaDoc);
  for(const t of Object.values(alta.trechos))
    t.waypoints=t.waypoints.map(([x,y,z])=>[x,y+60,z]);
  assert.equal(validarRotaMissao(alta).loaded,true,
    'documento segue internamente valido');
  const rAlta=extrairEtapas(corredor,alta);
  assert.equal(rAlta.completa,false);
  assert.deepEqual(rAlta.etapas.map(e=>e.id),
    ['olhar','juncao','sinal','retorno']);
  assert.match(rAlta.omitidasMotivos.lacerda,/desconectada dos marcos/);
  // Emenda Lacerda/Mercado deslocada sozinha (saltos graduais,
  // extremos de chao ancorados): a isencao do topo nao pode
  // deixar passar emenda a 87 m ou -73 m — a chegada do
  // Lacerda e o 1o waypoint do Mercado ficavam inalcancaveis
  // no nivel, com a completa montada e sem fallback.
  for(const dy of [80,-80]){
    const emenda=structuredClone(rotaDoc);
    const lac=emenda.trechos.lacerda.waypoints;
    const mer=emenda.trechos.mercado.waypoints;
    lac.at(-3)[1]+=dy*27/80;lac.at(-2)[1]+=dy*54/80;lac.at(-1)[1]+=dy;
    mer[0][1]+=dy;mer[1][1]+=dy*54/80;mer[2][1]+=dy*27/80;
    assert.equal(validarRotaMissao(emenda).loaded,true,
      'documento segue internamente valido');
    const rEmenda=extrairEtapas(corredor,emenda);
    assert.equal(rEmenda.completa,false,`emenda dy=${dy}`);
    assert.deepEqual(rEmenda.etapas.map(e=>e.id),
      ['olhar','juncao','sinal','retorno']);
    assert.match(rEmenda.omitidasMotivos.lacerda,
      /desconectada dos marcos/);
  }
  // Rota real ancorada segue montando a completa.
  assert.equal(extrairEtapas(corredor,rotaDoc).completa,true);
});

ok('loaded declarado nao-true nao monta missao completa',()=>{
  const corredor=extrairCorredor(slice,null,validarMarcos(marcosDoc));
  // 'false' truthy/0/null caiam na revalidacao dos trechos e a
  // missao completa montava com rota declarada nao carregada.
  for(const loaded of ['false',0,null,1]){
    const r=extrairEtapas(corredor,
      {loaded,trechos:rotaDoc.trechos,motivo:'rota nao carregada (sonda)'});
    assert.equal(r.completa,false,String(loaded));
    assert.equal(r.rota.loaded,false,String(loaded));
    assert.equal(r.rota.motivo,'rota nao carregada (sonda)');
    assert.deepEqual(r.etapas.map(e=>e.id),
      ['olhar','juncao','sinal','retorno']);
  }
  // loaded:true de verdade e documento cru seguem completando.
  assert.equal(extrairEtapas(corredor,
    {loaded:true,trechos:rotaDoc.trechos}).completa,true);
  assert.equal(extrairEtapas(corredor,rotaDoc).completa,true);
});

ok('rota absurda reprova nomeada: distancia x polilinha, salto, emenda',()=>{
  const trecho=(d,wps)=>({distanciaM:d,waypoints:wps});
  const base={schema:'boas/missao-rota-v1',trechos:{
    lacerda:trecho(70,[[30,0,0],[60,0,0],[100,0,0]]),
    mercado:trecho(100,[[100,0,0],[150,0,0],[200,0,0]]),
    retorno:trecho(200,[[200,0,0],[150,0,0],[100,0,0],[50,0,0],[0,0,0]])}};
  assert.equal(validarRotaMissao(base).loaded,true);
  const curta=structuredClone(base);curta.trechos.lacerda.distanciaM=1;
  const vc=validarRotaMissao(curta);
  assert.equal(vc.loaded,false);assert.match(vc.motivo,/incompativel/);
  const longa=structuredClone(base);longa.trechos.mercado.distanciaM=100000;
  assert.equal(validarRotaMissao(longa).loaded,false);
  const salto=structuredClone(base);
  salto.trechos.lacerda.waypoints=[[0,0,0],[100,0,0]];
  salto.trechos.lacerda.distanciaM=100;
  const vs=validarRotaMissao(salto);
  assert.equal(vs.loaded,false);assert.match(vs.motivo,/salto de waypoint/);
  const solta=structuredClone(base);
  solta.trechos.mercado.waypoints=[[5000,0,5000],[5050,0,5000],[5100,0,5000]];
  const ve=validarRotaMissao(solta);
  assert.equal(ve.loaded,false);assert.match(ve.motivo,/desconectados/);
  // Coordenada absurda com saltos pequenos/emendas exatas: passava
  // e o objetivo apontava waypoint que minimapa/bussola rejeitam.
  const longe=structuredClone(base);
  for(const t of Object.values(longe.trechos))
    t.waypoints=t.waypoints.map(([x,y,z])=>[x+1e15,y,z]);
  const vl=validarRotaMissao(longe);
  assert.equal(vl.loaded,false);assert.match(vl.motivo,/coordenada fora do teto/);
  const alto=structuredClone(base);
  for(const t of Object.values(alto.trechos))
    t.waypoints=t.waypoints.map(([x,y,z])=>[x,y+1e15,z]);
  assert.equal(validarRotaMissao(alto).loaded,false,'y absurdo tambem reprova');
  // Array esparso: every() pulava o buraco — [0,,0] aprovava com y
  // undefined e buraco na lista lancava TypeError em vez de reprovar.
  const esparso=structuredClone(base);
  esparso.trechos.lacerda.waypoints=[[30,,0],[60,0,0],[100,0,0]];
  const vEsp=validarRotaMissao(esparso);
  assert.equal(vEsp.loaded,false);assert.match(vEsp.motivo,/invalido/);
  const buraco=structuredClone(base);
  buraco.trechos.lacerda.waypoints=[[30,0,0],,[100,0,0]];
  assert.equal(validarRotaMissao(buraco).loaded,false,
    'buraco na lista reprova nomeado, sem lancar');
});

// resp.ok coagido nao carrega rota de resposta de erro: 'false'/1/[]
// truthy com HTTP 404 e JSON valido montava a missao completa sobre
// dado declarado nao carregado (mesma regua dos marcos reais).
for(const okResp of ['false',1,[]]){
  const r=await carregarRotaMissao(async()=>(
    {ok:okResp,status:404,text:async()=>JSON.stringify(rotaDoc)}));
  assert.equal(r.loaded,false,String(okResp));
  assert.match(r.motivo,/HTTP 404/);
}
assert.equal((await carregarRotaMissao(async()=>(
  {ok:true,status:200,text:async()=>JSON.stringify(rotaDoc)}))).loaded,true,
  'ok:true de verdade segue carregando');
// Chave duplicada nao lava a rota candidata (parser estrito SSOT).
{
  const rDup=await carregarRotaMissao(async()=>({ok:true,status:200,
    text:async()=>JSON.stringify(rotaDoc).replace('"approved":false',
      '"approved":false,"approved":true')}));
  assert.equal(rDup.loaded,false);assert.equal(rDup.trechos,null);
  assert.match(rDup.motivo,/chave JSON duplicada: "approved"/);
}
// Valor lancado ilegivel nao rejeita o loader: fallback declarado
// (tutorial curto) com motivo generico, mesma regua do boot.
{
  const getter={};Object.defineProperty(getter,'message',
    {get(){throw new Error('getter');}});
  for(const lancado of [Object.create(null),getter]){
    const r=await carregarRotaMissao(async()=>{throw lancado;});
    assert.equal(r.loaded,false);assert.equal(r.trechos,null);
    assert.match(r.motivo,/falha ao carregar .*erro sem mensagem/);
  }
}
// URL malformada nao rejeita o loader nem busca recurso errado:
// Symbol/null-proto/toString que lanca lancava na interpolacao do
// motivo; vazia/numero/null idem fora da regua de texto. Invalida
// nem chama o fetch e cai no tutorial curto declarado.
for(const urlRuim of [Symbol('u'),Object.create(null),
  {toString(){throw new Error('boom');}},'', '   ',123,null]){
  let chamou=false;
  const r=await carregarRotaMissao(async()=>{chamou=true;
    return {ok:true,status:200,text:async()=>JSON.stringify(rotaDoc)};},urlRuim);
  assert.equal(chamou,false);
  assert.equal(r.loaded,false);assert.equal(r.trechos,null);
  assert.equal(r.url,null);
  assert.match(r.motivo,/^URL da rota invalida: /);
}
// URL valida com espacos nas pontas segue exata aparada.
{
  let urlBuscada=null;
  const r=await carregarRotaMissao(async(url)=>{urlBuscada=url;
    return {ok:true,status:200,text:async()=>JSON.stringify(rotaDoc)};},
    ' /data/missao-corredor-rota.json ');
  assert.equal(urlBuscada,'/data/missao-corredor-rota.json');
  assert.equal(r.loaded,true);
  assert.equal(r.url,'/data/missao-corredor-rota.json');
}
n++;console.log('ok resp.ok coagido nao carrega rota de HTTP de erro');

console.log(`test-missao-rota ${n}/${n}`);
