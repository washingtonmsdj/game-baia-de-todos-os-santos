// Teste marcos reais: validacao fail-closed, carga com fallback
// declarado, minimapa sem esticar bounds e bussola com distante.
import assert from 'node:assert/strict';
import {validarMarcos,carregarMarcos,resumoMarcos} from '../src/marcosReais.js';
import {extrairCorredor,estadoMinimapa,desenharMinimapa} from '../src/minimapaCorredor.js';
import {estadoBussola,desenharBussola} from '../src/bussolaMarcos.js';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',nome);};
const doc={schema:'boas/marcos-v1',status:'candidate',approved:false,
  source_file:'public/assets/city/x.glb',source_sha256:'abc',
  marcos:[
    {id:'elevador-lacerda',label:'Elevador Lacerda',position:[-200,68,40],source:'glb-node:X',kind:'elevador'},
    {id:'praca-cairu',label:'Praça Cairu',position:[-260,7,-300],source:'glb-node:Y',kind:'praca'},
    {id:'sem-fonte',label:'Sem fonte',position:[0,0,0]},
    {id:'elevador-lacerda',label:'Duplicado',position:[1,1,1],source:'glb-node:Z'},
    {id:'quebrado',label:'Quebrado',position:[0,0],source:'glb-node:W'},
  ]};
const config={status:'terrain_review',spawn:[-16,68,85],junction:[-28,66,92],
  routes:[{id:'chile',points:[[-16,68,85],[-28,66,92],[0,66,120]]}],
  crossing:{id:'trav',a:[-20,66,90],b:[-10,66,90]},
  signals:[{group:'ped',position:[-24,66,91]}]};

ok('validar aceita so marco com id/label/position/source, sem duplicar',()=>{
  const r=validarMarcos(doc);
  assert.equal(r.loaded,true);assert.deepEqual(r.marcos.map(m=>m.id),['elevador-lacerda','praca-cairu']);
  assert.equal(r.rejeitados.length,3);assert.equal(r.approved,false);assert.equal(r.status,'candidate');
});
ok('schema errado ou documento ausente nao finge marco',()=>{
  assert.equal(validarMarcos(null).loaded,false);
  assert.equal(validarMarcos({schema:'outro',marcos:[]}).loaded,false);
  assert.equal(validarMarcos({schema:'boas/marcos-v1',marcos:[{id:'x'}]}).loaded,false);
  // Schema nao-texto/ilegivel reprova nomeado, sem lancar na
  // interpolacao do motivo (null-proto/Symbol/toString/getter).
  const getter={};Object.defineProperty(getter,'schema',
    {get(){throw new Error('getter');}});
  for(const docRuim of [{schema:Object.create(null)},{schema:Symbol('x')},
    {schema:{toString(){throw new Error('boom');}}},{schema:{x:1}},getter]){
    const r=validarMarcos(docRuim);
    assert.equal(r.loaded,false);assert.match(r.motivo,/^schema inesperado: /);
    assert.doesNotMatch(r.motivo,/object Object/);
  }
  assert.equal(validarMarcos({schema:'outro'}).motivo,'schema inesperado: outro');
  assert.equal(validarMarcos({}).motivo,'schema inesperado: sem schema');
  // Getter hostil fora do schema (lista/item/position) reprova ou
  // rejeita nomeado sem lancar; metadado ilegivel (status) vira
  // null e o marco valido segue carregando.
  const boom=()=>{throw new Error('boom');};
  const semLista=validarMarcos({schema:doc.schema,get marcos(){boom();}});
  assert.equal(semLista.loaded,false);
  assert.equal(semLista.motivo,'marcos nao e lista');
  for(const marcoRuim of [
    {...doc.marcos[0],get id(){boom();}},
    {...doc.marcos[0],get position(){boom();}}]){
    const r=validarMarcos({...doc,marcos:[marcoRuim]});
    assert.equal(r.loaded,false);assert.equal(r.rejeitados.length,1);
    assert.match(r.motivo,/nenhum marco valido/);
  }
  const semMeta=validarMarcos({...doc,get status(){boom();}});
  assert.equal(semMeta.loaded,true);assert.equal(semMeta.status,null);
  assert.deepEqual(semMeta.marcos.map(m=>m.id),
    ['elevador-lacerda','praca-cairu']);
});
{
  const r404=await carregarMarcos(async()=>({ok:false,status:404}));
  assert.equal(r404.loaded,false);assert.match(r404.motivo,/404/);
  // Status nao-texto nao mascara o HTTP no motivo.
  const rStatus=await carregarMarcos(async()=>({ok:false,
    status:Object.create(null)}));
  assert.equal(rStatus.loaded,false);
  assert.match(rStatus.motivo,/^HTTP object em /);
  const rErro=await carregarMarcos(async()=>{throw new Error('rede caiu');});
  assert.equal(rErro.loaded,false);assert.match(rErro.motivo,/rede caiu/);
  // Valor lancado ilegivel nao rejeita o loader: fallback declarado
  // com motivo generico (mesma regua mensagemDeErro do boot).
  const getter={};Object.defineProperty(getter,'message',
    {get(){throw new Error('getter');}});
  for(const lancado of [Object.create(null),getter]){
    const r=await carregarMarcos(async()=>{throw lancado;});
    assert.equal(r.loaded,false);assert.deepEqual(r.marcos,[]);
    assert.match(r.motivo,/falha ao carregar .*erro sem mensagem/);
  }
  // Chave duplicada nao lava a candidata: resp.json() cru fazia
  // "approved":false,"approved":true carregar como aprovado.
  const rDup=await carregarMarcos(async()=>({ok:true,
    text:async()=>JSON.stringify(doc).replace('"approved":false',
      '"approved":false,"approved":true')}));
  assert.equal(rDup.loaded,false);assert.deepEqual(rDup.marcos,[]);
  assert.match(rDup.motivo,/chave JSON duplicada: "approved"/);
  const rOk=await carregarMarcos(async()=>({ok:true,text:async()=>JSON.stringify(doc)}));
  assert.equal(rOk.loaded,true);assert.equal(resumoMarcos(rOk).marcos.length,2);
  // ok coagido nao carrega de resposta de erro: 'false'/1/[] com
  // 404 e json valido fingiam marco carregado.
  for(const okCoagido of ['false',1,[]]){
    const r=await carregarMarcos(async()=>({ok:okCoagido,status:404,text:async()=>JSON.stringify(doc)}));
    assert.equal(r.loaded,false);assert.match(r.motivo,/404/);
  }
  // URL malformada nao rejeita o loader nem busca recurso errado:
  // Symbol/null-proto/toString que lanca lancava na interpolacao
  // do motivo; vazia/numero/null idem fora da regua de texto.
  // Invalida nem chama o fetch e cai no fallback declarado.
  for(const urlRuim of [Symbol('u'),Object.create(null),
    {toString(){throw new Error('boom');}},'', '   ',123,null]){
    let chamou=false;
    const r=await carregarMarcos(async()=>{chamou=true;
      return {ok:true,text:async()=>JSON.stringify(doc)};},urlRuim);
    assert.equal(chamou,false);
    assert.equal(r.loaded,false);assert.deepEqual(r.marcos,[]);
    assert.equal(r.url,null);
    assert.match(r.motivo,/^URL de marcos invalida: /);
  }
  // URL valida com espacos nas pontas segue exata aparada.
  let urlBuscada=null;
  const rUrl=await carregarMarcos(async(url)=>{urlBuscada=url;
    return {ok:true,text:async()=>JSON.stringify(doc)};},' /data/marcos.json ');
  assert.equal(urlBuscada,'/data/marcos.json');
  assert.equal(rUrl.loaded,true);assert.equal(rUrl.url,'/data/marcos.json');
  // Resumo de resultado malformado nao lanca no snapshot do HUD.
  assert.deepEqual(resumoMarcos({loaded:true,marcos:'abc',rejeitados:'x'}).marcos,[]);
  assert.deepEqual(resumoMarcos({loaded:true,marcos:[null,,{id:'a'}],rejeitados:[null,'b']}),
    {...resumoMarcos({loaded:true,marcos:[{id:'a'}],rejeitados:['b']})});
  assert.deepEqual(
    resumoMarcos({loaded:true,marcos:[{id:'a'},{id:'a'},{id:'b'}]}).marcos,
    ['a','b']);
  n++;console.log('ok carga async fallback/ok');
}
ok('minimapa: distante nao estica bounds do circuito',()=>{
  const sem=extrairCorredor(config,null,null);
  const com=extrairCorredor(config,null,validarMarcos(doc));
  assert.deepEqual(com.bounds,sem.bounds);
  // C6: Cairu segue no dado, fora dos marcos de navegacao do HUD.
  assert.deepEqual(com.marcosDistantes.map(m=>m.id),['elevador-lacerda']);
  const est=estadoMinimapa(com,{jogador:config.spawn,headingRad:0});
  const lac=est.marcosDistantes.find(m=>m.id==='elevador-lacerda');
  assert.ok(Math.abs(lac.distanciaM-Math.hypot(-200+16,40-85))<0.01);
  assert.equal(lac.dentroBounds,false);
  assert.equal(est.marcosFonte,'public/assets/city/x.glb');
});
ok('minimapa sem marcos.json segue como antes, motivo declarado',()=>{
  const c=extrairCorredor(config,null,{loaded:false,marcos:[],motivo:'HTTP 404'});
  assert.deepEqual(c.marcosDistantes,[]);assert.equal(c.marcosMotivo,'HTTP 404');
  assert.ok(c.marcos.map(m=>m.id).includes('spawn'));
});
ok('loaded coagido nao poe marco distante nem apaga motivo',()=>{
  // 'false' truthy entrava como carregado: marco no mapa, fonte
  // declarada e motivo null. So booleano true carrega.
  for(const loaded of ['false',1,[]]){
    const c=extrairCorredor(config,null,{loaded,sourceFile:'marcos.json',
      marcos:[{id:'lacerda',label:'Lacerda',x:500,z:500}]});
    assert.deepEqual(c.marcosDistantes,[]);
    assert.equal(c.marcosFonte,null);
    assert.equal(c.marcosMotivo,'marcos nao carregados');
    assert.equal(resumoMarcos({loaded,marcos:[]}).loaded,false);
  }
  assert.equal(resumoMarcos({loaded:true,marcos:[]}).loaded,true);
});
ok('desenho minimapa com distante nao quebra e rotula distancia',()=>{
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},
    stroke(){},arc(){},fill(){},save(){},restore(){},translate(){},rotate(){},closePath(){},
    strokeRect(){},setLineDash(){},fillText(t){textos.push(t);}};
  const c=extrairCorredor(config,null,validarMarcos(doc));
  const est=estadoMinimapa(c,{jogador:config.spawn,headingRad:0});
  assert.equal(desenharMinimapa(ctx,c,est,180,180),true);
  assert.ok(textos.some(t=>t.startsWith('Elevador Lacerda ')),textos.join('|'));
});
ok('bussola: distante entra com tipo, rumo e distancia reais',()=>{
  const c=extrairCorredor(config,null,validarMarcos(doc));
  // Olhando para oeste (-X): rumo 270; Lacerda fica a oeste-sudoeste.
  const est=estadoBussola(c,{jogador:config.spawn,headingRad:-Math.PI/2});
  const lac=est.marcos.find(m=>m.id==='elevador-lacerda');
  assert.equal(lac.tipo,'distante');assert.ok(lac.distanciaM>180&&lac.distanciaM<200);
  assert.ok(lac.rumoGraus>250&&lac.rumoGraus<290,lac.rumoGraus);
  assert.equal(lac.naVista,true);
  assert.equal(est.marcos.find(m=>m.id==='spawn').tipo,'circuito');
});
ok('desenho bussola rotula distante na janela',()=>{
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},
    stroke(){},fill(){},save(){},restore(){},translate(){},rotate(){},closePath(){},
    fillText(t){textos.push(t);}};
  const c=extrairCorredor(config,null,validarMarcos(doc));
  const est=estadoBussola(c,{jogador:config.spawn,headingRad:-Math.PI/2});
  assert.equal(desenharBussola(ctx,est,360,48),true);
  assert.ok(textos.some(t=>t.startsWith('Elevador Lacerda ')),textos.join('|'));
});
ok('coordenada/bbox absurdos nao entram como marco valido',()=>{
  // 1e308 passava no finito: marco impossivel e bbox gigante que
  // fabricava chegada da missao em qualquer lugar.
  const r=validarMarcos({schema:'boas/marcos-v1',marcos:[
    {id:'absurdo',label:'Absurdo',position:[1e308,0,0],source:'s'},
    {id:'mercado-modelo',label:'Mercado',position:[200,0,0],source:'s',
      bbox_xz:[-1e308,1e308,-1e308,1e308]},
    {id:'longe',label:'Longe',position:[200,0,0],source:'s',
      bbox_xz:[-10,10,-10,10]}]});
  assert.deepEqual(r.marcos.map(m=>m.id),['mercado-modelo','longe']);
  assert.equal(r.marcos[0].bbox,null);assert.equal(r.marcos[1].bbox,null);
  assert.deepEqual(r.rejeitados,['absurdo']);
});
ok('resumo nao aprova sem carregar nem publica campo cru',()=>{
  // loaded:false + approved:true publicava candidata aprovada no
  // snapshot; url/status/fonte/motivo objeto iam crus.
  assert.deepEqual(resumoMarcos({loaded:false,approved:true,url:{},status:{x:1},
    sourceFile:[],sourceSha256:42,motivo:{},marcos:[{id:' a '}],
    rejeitados:[' b ']}),
  {loaded:false,url:'/data/marcos.json',status:null,approved:false,
    sourceFile:null,sourceSha256:null,marcos:['a'],rejeitados:['b'],
    motivo:null});
  const hostil={loaded:true,approved:true};
  Object.defineProperty(hostil,'status',{get(){throw new Error('getter');}});
  assert.equal(resumoMarcos(hostil).approved,true);
  assert.equal(resumoMarcos(hostil).status,null);
  // Caminho sao inalterado: carregado e aprovado de verdade segue.
  assert.equal(resumoMarcos({loaded:true,approved:true,status:'candidate',
    url:' /data/marcos.json '}).status,'candidate');
  // Texto gigante nao vai cru p/ HUD/snapshot: mesma regua unica
  // dos paineis (teto 120, truncado declarado com …) no validador
  // e no resumo; rejeitado duplicado nao infla a lista.
  const gigante='x'.repeat(100000);
  const rG=validarMarcos({schema:'boas/marcos-v1',status:gigante,
    source_file:gigante,marcos:[{id:gigante,label:gigante,
      position:[0,0,0],source:gigante,kind:gigante}]});
  assert.equal(rG.loaded,true);
  for(const campo of [rG.marcos[0].id,rG.marcos[0].label,
    rG.marcos[0].source,rG.marcos[0].kind,rG.status,rG.sourceFile]){
    assert.equal(campo.length,120);assert.ok(campo.endsWith('…'));}
  const resumoG=resumoMarcos({loaded:true,status:gigante,
    marcos:[{id:gigante}],rejeitados:[gigante,gigante,' b ','b']});
  assert.equal(resumoG.status.length,120);
  assert.equal(resumoG.marcos[0].length,120);
  assert.deepEqual(resumoG.rejeitados.map(r=>r.length),[120,1]);
});
ok('lista/posicao revogada ou length hostil nao derruba validar/resumo',()=>{
  const rev=v=>{const {proxy,revoke}=Proxy.revocable(v,{});revoke();return proxy;};
  const lengthHostil=new Proxy([{id:'a'}],
    {get(t,prop,r){if(prop==='length')throw new Error('boom');
      return Reflect.get(t,prop,r);}});
  assert.equal(validarMarcos({schema:'boas/marcos-v1',
    marcos:lengthHostil}).loaded,false);
  assert.equal(validarMarcos({schema:'boas/marcos-v1',
    marcos:rev([])}).motivo,'marcos nao e lista');
  // Posicao revogada rejeita so o marco dela; o sao ao lado entra.
  const r=validarMarcos({schema:'boas/marcos-v1',marcos:[
    {id:'a',label:'A',position:rev([0,0,0]),source:'s'},
    {id:'b',label:'B',position:[1,2,3],source:'s'}]});
  assert.deepEqual(r.marcos.map(m=>m.id),['b']);
  assert.deepEqual(resumoMarcos({loaded:true,marcos:rev([{id:'a'}]),
    rejeitados:lengthHostil}).marcos,[]);
  assert.deepEqual(resumoMarcos({loaded:true,
    marcos:[{id:'a'}]}).marcos,['a'],'caminho valido segue exato');
});
console.log(`${n}/${n} marcos-reais ok`);
