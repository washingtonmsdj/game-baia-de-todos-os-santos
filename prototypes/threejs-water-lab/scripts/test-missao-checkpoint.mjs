// Checkpoint da missao, recorde por modo e conflito declarado.
import assert from 'node:assert';
import {criarEstadoObjetivo,avancarObjetivo,criarObjetivoTutorial,
  lerRecorde,gravarRecorde,
  RECORDE_KEY,RECORDE_CURTA_KEY} from '../src/objetivoTutorial.js';
import {montarSaveMissao,validarSaveMissao} from '../src/saveMissao.js';
let n=0;const ok=(c,m)=>{assert(c,m);n++;console.log('ok',m);};
const corredor={marcos:[
 {id:'spawn',label:'Início',x:0,z:0},{id:'juncao',label:'Junção',x:20,z:0},
 {id:'sinal-1',label:'Sinal',x:30,z:0}],
 marcosDistantes:[
 {id:'elevador-lacerda',label:'Elevador Lacerda',x:100,z:0,bbox:[96,104,-4,4]},
 {id:'mercado-modelo',label:'Mercado Modelo',x:200,z:0,bbox:[190,210,-10,10]},
 {id:'palacio-rio-branco',label:'Palácio Rio Branco',x:0,z:100,bbox:[-10,10,90,110]}]};
const rota={schema:'boas/missao-rota-v1',status:'candidate',approved:false,
 trechos:{
  lacerda:{de:'sinal-1',para:'elevador-lacerda',distanciaM:70,
    waypoints:[[30,0,0],[60,0,0],[100,0,0]]},
  mercado:{de:'elevador-lacerda',para:'mercado-modelo',distanciaM:100,
    waypoints:[[100,0,0],[150,0,0],[200,0,0]]},
  retorno:{de:'mercado-modelo',para:'spawn',distanciaM:200,
    waypoints:[[200,0,0],[150,0,0],[100,0,0],[50,0,0],[0,0,0]]}}};
let e=criarEstadoObjetivo(corredor,rota),t=0;
const passo=(x,heading=1)=>avancarObjetivo(e,
  {jogador:[x,0,0],headingRad:heading,agoraMs:t+=100,
   trafego:true,sinalPedestre:true});
let s=passo(0,0);
ok(s.missao.checkpoint===null,'sem etapa concluida, checkpoint null');
ok(s.missao.conflitoAtivo===true,'conflito ativo na missao completa');
s=passo(0); // olhar
ok(s.missao.checkpoint?.etapaId==='juncao'
  &&s.missao.checkpoint.posicao[0]===0,'checkpoint nasce na etapa seguinte');
passo(20);s=passo(30); // juncao, sinal -> lacerda
ok(s.missao.checkpoint.etapaId==='lacerda','checkpoint acompanha a etapa');
passo(35);s=passo(60); // waypoints da descida
ok(s.missao.checkpoint.waypointIndice>=1
  &&s.missao.checkpoint.posicao[0]===60,
  'checkpoint avanca no waypoint alcancado');
// save carrega checkpoint validado; invalido rejeita o save
const save=montarSaveMissao({concluidas:['olhar','juncao','sinal'],
  posicao:[60,0,0],sinal:'nao-avaliado',checkpoint:{posicao:[60,0,0]}});
ok(save?.checkpoint?.posicao[0]===60,'save guarda checkpoint');
ok(validarSaveMissao({...save,checkpoint:{posicao:[99999,0,0]}})===null,
  'checkpoint absurdo rejeita o save (sem clamp)');
ok(montarSaveMissao({concluidas:[],posicao:[0,0,0]})?.checkpoint===null,
  'sem checkpoint, null declarado');
// recorde por modo nao se apaga
const mem=new Map();
const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v)};
gravarRecorde(storage,{pontos:935,duracaoMs:1000,completa:true});
gravarRecorde(storage,{pontos:310,duracaoMs:1000,completa:false});
ok(lerRecorde(storage,true).pontos===935,'recorde completa intacto');
ok(lerRecorde(storage,false).pontos===310,'recorde curta em chave propria');
ok(mem.has(RECORDE_KEY)&&mem.has(RECORDE_CURTA_KEY),'duas chaves de recorde');
// completa:'false' coagido nao grava a curta por cima da completa
// nem le a chave errada; modo gravado divergente da chave e rejeitado.
ok(gravarRecorde(storage,{pontos:310,duracaoMs:1000,completa:'false'})===false
  &&lerRecorde(storage,true).pontos===935
  &&lerRecorde(storage,false).pontos===310,
  "completa:'false' nao apaga recorde de nenhum modo");
ok(lerRecorde(storage,'false')===null&&lerRecorde(storage,1)===null,
  'lerRecorde com modo nao-booleano nao escolhe chave');
// Storage hostil: getter de setItem que lanca (e setItem nao-funcao)
// reprova false declarado, sem derrubar a conclusao da missao;
// storage sao segue gravando e lendo de volta.
{
  const hostil={};Object.defineProperty(hostil,'setItem',
    {get(){throw new Error('getter setItem');}});
  ok(gravarRecorde(hostil,{pontos:10,duracaoMs:1000,completa:true})===false
    &&gravarRecorde({setItem:'false'},{pontos:10,duracaoMs:1000})===false,
    'gravarRecorde com storage hostil nao lanca');
  ok(gravarRecorde(storage,{pontos:935,duracaoMs:1000,completa:true})===true
    &&lerRecorde(storage,true).pontos===935,
    'gravarRecorde valido segue gravando');
}
{
  const trocado=new Map([[RECORDE_KEY,
    JSON.stringify({pontos:310,duracaoMs:1000,completa:false})],
    [RECORDE_CURTA_KEY,
    JSON.stringify({pontos:935,duracaoMs:1000,completa:true})]]);
  const st={getItem:k=>trocado.get(k)??null,setItem:(k,v)=>trocado.set(k,v)};
  ok(lerRecorde(st,true)===null&&lerRecorde(st,false)===null,
    'recorde com modo divergente da chave e descartado');
  // formato antigo sem modo segue valendo na completa
  trocado.set(RECORDE_KEY,JSON.stringify({pontos:660,duracaoMs:1000}));
  ok(lerRecorde(st).pontos===660,'recorde antigo sem modo le como completa');
}
// onda7: olhar sem rumo no 1o update nao trava; checkpoint sem y do
// jogador nao nasce [x,null,z] (rejeitava o save); recorde absurdo
// nao bloqueia novoRecorde para sempre.
{
  const est=criarEstadoObjetivo(corredor,rota);
  avancarObjetivo(est,{jogador:[0,0,0],headingRad:null,agoraMs:0});
  avancarObjetivo(est,{jogador:[0,0,0],headingRad:0,agoraMs:100});
  const s2=avancarObjetivo(est,{jogador:[0,0,0],headingRad:1.2,agoraMs:200});
  ok(s2.etapa.id==='juncao','olhar fecha por giro apos rumo tardio');
  const s3=avancarObjetivo(est,{jogador:[20,null,0],headingRad:1.2,agoraMs:300});
  ok(s3.missao.checkpoint.posicao.every(Number.isFinite),
    'checkpoint sempre com posicao finita');
  ok(montarSaveMissao({concluidas:['olhar','juncao'],
    posicao:[20,0,0],checkpoint:s3.missao.checkpoint})!==null,
    'save com esse checkpoint valida');
  const ruim={getItem:()=>JSON.stringify({pontos:1e12,duracaoMs:-5})};
  ok(lerRecorde(ruim)===null,'recorde absurdo descartado');
}
// Checkpoint fora da regua do save (y finito absurdo, y acima do
// teto, XZ alem de 5 km) nascia assim mesmo e o autosave voltava
// null inteiro: agora nao nasce (mantem o anterior) e o save valida.
{
  for(const jogador of [[0,1e308,0],[0,600,0],[6000,0,0]]){
    const est=criarEstadoObjetivo(corredor,rota);
    avancarObjetivo(est,{jogador:[0,0,0],headingRad:0,agoraMs:0});
    const s2=avancarObjetivo(est,{jogador,headingRad:1.2,agoraMs:100});
    ok(s2.concluidas.includes('olhar')&&s2.missao.checkpoint===null,
      `checkpoint fora da regua nao nasce (${jogador})`);
    ok(montarSaveMissao({concluidas:['olhar'],posicao:[0,0,0],
      checkpoint:s2.missao.checkpoint})!==null,
      'save sem checkpoint envenenado valida');
  }
  const painel=criarObjetivoTutorial(null,{corredor,rota,storage:null});
  const restaurado=painel.restaurar({concluidas:['olhar'],
    checkpoint:{etapaId:'juncao',posicao:[0,1e308,0]}});
  ok(restaurado.missao.checkpoint===null,
    'restore direto nao aceita checkpoint fora da regua');
  // etapaId fora da regua do save (desconhecido/vazio/com espacos/
  // etapa futura/nao-texto) entrava cru no restore direto e o
  // proximo autosave voltava null inteiro: cai na etapa atual.
  // Atual e ja concluida seguem sendo o rotulo dele, sem reescrever.
  for(const etapaId of ['lixo','',' juncao ','retorno',123]){
    const r=painel.restaurar({concluidas:['olhar'],
      checkpoint:{etapaId,posicao:[0,0,0]}});
    ok(r.missao.checkpoint.etapaId==='juncao',
      `checkpoint etapaId invalido cai na atual (${JSON.stringify(etapaId)})`);
    ok(montarSaveMissao({concluidas:['olhar'],posicao:[0,0,0],
      checkpoint:r.missao.checkpoint})!==null,
      'autosave apos restore com etapaId invalido valida');
  }
  for(const etapaId of ['olhar','juncao']){
    const r=painel.restaurar({concluidas:['olhar'],
      checkpoint:{etapaId,posicao:[0,0,0]}});
    ok(r.missao.checkpoint.etapaId===etapaId,
      `checkpoint etapaId valido preservado (${etapaId})`);
  }
}
// Restore direto com duracao/distancia/eventos acima dos tetos do
// save (1e308) envenenava o estado e o proximo autosave voltava
// null inteiro: degrada p/ o padrao/satura no teto, e o save valida.
{
  const painel=criarObjetivoTutorial(null,{corredor,rota,storage:null});
  const s2=painel.restaurar({concluidas:['olhar'],
    eventos:{batidas:1e308,quedas:1e308,vermelhos:0},
    duracaoMs:1e308,distanciaPercorridaM:1e308,
    entregaAtivaMs:1e308,sinal:null},1000);
  ok(s2.duracaoMs===0&&s2.distanciaPercorridaM===0,
    'duracao/distancia absurdas nao entram no restore');
  ok(s2.missao.eventos.batidas===1000&&s2.missao.eventos.quedas===1000,
    'eventos absurdos saturam no teto do save');
  ok(montarSaveMissao({concluidas:['olhar'],posicao:[0,0,0],
    duracaoMs:s2.duracaoMs,eventos:s2.missao.eventos,
    distanciaPercorridaM:s2.distanciaPercorridaM})!==null,
    'autosave apos restore absurdo valida');
  const s3=painel.restaurar({concluidas:['olhar'],
    eventos:{batidas:2,quedas:1,vermelhos:0},
    duracaoMs:60000,distanciaPercorridaM:123,sinal:null},1000);
  ok(s3.duracaoMs===60000&&s3.distanciaPercorridaM===123
    &&s3.missao.eventos.batidas===2,'valores validos do restore intactos');
}
console.log(`test-missao-checkpoint: ${n} OK`);
