// Checkpoint da missao, recorde por modo e conflito declarado.
import assert from 'node:assert';
import {criarEstadoObjetivo,avancarObjetivo,criarObjetivoTutorial,
  lerRecorde,gravarRecorde,
  RECORDE_KEY,RECORDE_CURTA_KEY,RESUMO_KEY} from '../src/objetivoTutorial.js';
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
  // Escrita conferida por releitura (mesma regua do save):
  // setItem que engole sem lancar, grava outra coisa ou storage
  // sem getItem nao declara recorde gravado com o velho no disco.
  const velho=JSON.stringify({pontos:100,duracaoMs:5000,completa:true});
  let disco=velho;
  ok(gravarRecorde({getItem:()=>disco,setItem:()=>{}},
      {pontos:935,duracaoMs:1000,completa:true})===false
    &&gravarRecorde({getItem:()=>disco,
        setItem:()=>{disco=velho;}},
      {pontos:935,duracaoMs:1000,completa:true})===false
    &&gravarRecorde({setItem:()=>{}},
      {pontos:935,duracaoMs:1000,completa:true})===false
    &&disco===velho,
    'recorde nao gravado de verdade nao declara sucesso');
  // O painel nao pode anunciar o que gravarRecorde nao provou:
  // storage que engole so a chave do recorde (resumo grava)
  // anunciava novoRecorde no snapshot/resumo com o disco sem
  // recorde nenhum, e o fantasma em memoria bloqueava a sessao.
  const concluirCurta=(storage)=>{
    const painel=criarObjetivoTutorial(null,{corredor,storage});
    let t2=0,s2;
    for(const [x,h] of [[0,0],[0,1],[20,1],[30,1],[0,1]])
      s2=painel.update({jogador:[x,0,0],headingRad:h,agoraMs:t2+=100,
        trafego:true,sinalPedestre:true});
    return s2;};
  const memEngole=new Map();
  const engoleRecorde={getItem:k=>memEngole.get(k)??null,
    setItem:(k,v)=>{if(k!==RECORDE_CURTA_KEY)memEngole.set(k,v);}};
  const sEngole=concluirCurta(engoleRecorde);
  ok(sEngole.concluido&&sEngole.missao.novoRecorde===false
    &&sEngole.missao.recorde===null
    &&lerRecorde(engoleRecorde,false)===null
    &&JSON.parse(memEngole.get(RESUMO_KEY)).novoRecorde===false,
    'recorde engolido pelo storage nao e anunciado nem vira fantasma');
  const memSao=new Map();
  const sSao=concluirCurta({getItem:k=>memSao.get(k)??null,
    setItem:(k,v)=>memSao.set(k,v)});
  ok(sSao.missao.novoRecorde===true
    &&sSao.missao.recorde.pontos===310
    &&JSON.parse(memSao.get(RESUMO_KEY)).novoRecorde===true,
    'recorde gravado de verdade segue anunciado');
  // Recorde e lido na criacao do painel: outra aba/sessao que
  // grava recorde melhor depois nao pode ser apagada por esta
  // sessao concluindo com menos — avaliarRecorde relia so a
  // memoria e anunciava "novo recorde" por cima do melhor.
  const memAbas=new Map();
  const storageAbas={getItem:k=>memAbas.get(k)??null,
    setItem:(k,v)=>memAbas.set(k,v)};
  gravarRecorde(storageAbas,{pontos:100,duracaoMs:1000,completa:false});
  const painelAbas=criarObjetivoTutorial(null,
    {corredor,storage:storageAbas});
  gravarRecorde(storageAbas,{pontos:310,duracaoMs:100,completa:false});
  let tAbas=0,sAbas;
  for(const [x,h] of [[0,0],[0,1],[20,1],[30,1],[0,1]])
    sAbas=painelAbas.update({jogador:[x,0,0],headingRad:h,
      agoraMs:tAbas+=100,trafego:true,sinalPedestre:true});
  ok(sAbas.missao.novoRecorde===false
    &&sAbas.missao.recorde.pontos===310
    &&lerRecorde(storageAbas,false).pontos===310
    &&lerRecorde(storageAbas,false).duracaoMs===100
    &&JSON.parse(memAbas.get(RESUMO_KEY)).novoRecorde===false,
    'recorde melhor de outra aba nao e apagado nem anunciado');
  // E recorde externo pior que o candidato nao bloqueia: a
  // releitura funde pelo melhor, nao congela o da criacao.
  const memAbas2=new Map();
  const storageAbas2={getItem:k=>memAbas2.get(k)??null,
    setItem:(k,v)=>memAbas2.set(k,v)};
  gravarRecorde(storageAbas2,{pontos:100,duracaoMs:1000,completa:false});
  const painelAbas2=criarObjetivoTutorial(null,
    {corredor,storage:storageAbas2});
  gravarRecorde(storageAbas2,{pontos:200,duracaoMs:1000,completa:false});
  let tAbas2=0,sAbas2;
  for(const [x,h] of [[0,0],[0,1],[20,1],[30,1],[0,1]])
    sAbas2=painelAbas2.update({jogador:[x,0,0],headingRad:h,
      agoraMs:tAbas2+=100,trafego:true,sinalPedestre:true});
  ok(sAbas2.missao.novoRecorde===true
    &&lerRecorde(storageAbas2,false).pontos===310,
    'candidato melhor que o recorde externo segue gravando');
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
  // Chave duplicada no storage nao lava o recorde (parser estrito):
  // a ultima pontos vencia e fabricava 9999.
  const dup={getItem:()=>'{"pontos":10,"pontos":9999,"duracaoMs":1000,"completa":true}'};
  ok(lerRecorde(dup,true)===null,'recorde com pontos duplicado e descartado');
  // Pontos do produtor sao inteiros com maximo por modo (completa
  // 1035, curta 310): fracionario ou acima do maximo passava no
  // teto generico e nenhum recorde real jamais o batia.
  const stRec=(chave,v)=>({getItem:k=>k===chave?JSON.stringify(v):null});
  ok(lerRecorde(stRec(RECORDE_KEY,{pontos:935.5,duracaoMs:1000,
      completa:true}),true)===null
    &&lerRecorde(stRec(RECORDE_KEY,{pontos:1036,duracaoMs:1000,
      completa:true}),true)===null
    &&lerRecorde(stRec(RECORDE_CURTA_KEY,{pontos:310.5,duracaoMs:1000,
      completa:false}),false)===null
    &&lerRecorde(stRec(RECORDE_CURTA_KEY,{pontos:311,duracaoMs:1000,
      completa:false}),false)===null,
    'recorde fracionario/acima do maximo do modo e descartado');
  ok(lerRecorde(stRec(RECORDE_KEY,{pontos:1035,duracaoMs:1000,
      completa:true}),true).pontos===1035
    &&lerRecorde(stRec(RECORDE_CURTA_KEY,{pontos:310,duracaoMs:1000,
      completa:false}),false).pontos===310,
    'maximo real de cada modo segue valendo exato');
  // Extra/distancia do recorde na mesma regua do resumo
  // (extraOk/distanciaOk): curta com extra, completa sem extra
  // acima de 935 (maximo sem o extra), completa com extra abaixo
  // de 450 (minimo que o produtor grava: etapas sem Juncao +
  // extra + conclusao - penalidades no teto) e distancia fora do
  // inteiro/teto do save anunciavam recorde que avaliarRecorde
  // nunca produz. Ausente segue legado; fronteiras exatas valem.
  ok(lerRecorde(stRec(RECORDE_CURTA_KEY,{pontos:310,duracaoMs:1000,
      completa:false,extraConcluida:true}),false)===null
    &&lerRecorde(stRec(RECORDE_KEY,{pontos:1035,duracaoMs:1000,
      completa:true,extraConcluida:false}),true)===null
    &&lerRecorde(stRec(RECORDE_KEY,{pontos:449,duracaoMs:1000,
      completa:true,extraConcluida:true}),true)===null
    &&lerRecorde(stRec(RECORDE_KEY,{pontos:935,duracaoMs:1000,
      completa:true,extraConcluida:'sim'}),true)===null
    &&lerRecorde(stRec(RECORDE_KEY,{pontos:935,duracaoMs:1000,
      completa:true,distanciaPercorridaM:1e12}),true)===null
    &&lerRecorde(stRec(RECORDE_KEY,{pontos:935,duracaoMs:1000,
      completa:true,distanciaPercorridaM:123.5}),true)===null,
    'recorde com extra/distancia incoerente e descartado');
  ok(lerRecorde(stRec(RECORDE_KEY,{pontos:935,duracaoMs:1000,
      completa:true,extraConcluida:false,
      distanciaPercorridaM:200000}),true).pontos===935
    &&lerRecorde(stRec(RECORDE_KEY,{pontos:450,duracaoMs:1000,
      completa:true,extraConcluida:true}),true).pontos===450
    &&lerRecorde(stRec(RECORDE_CURTA_KEY,{pontos:310,duracaoMs:1000,
      completa:false,extraConcluida:false}),false).pontos===310,
    'fronteiras reais do extra/distancia seguem valendo exatas');
  ok(gravarRecorde(storage,{pontos:310,duracaoMs:1000,
      completa:false,extraConcluida:true})===false
    &&lerRecorde(storage,false).pontos===310
    &&gravarRecorde(storage,{pontos:1035,duracaoMs:1000,
      completa:true,extraConcluida:false})===false
    // Extra presente nao-booleano era descartado na foto e o
    // 1035 gravava como legado sem extra (lerRecorde rejeita o
    // mesmo campo no disco): nao grava, recorde bom intacto.
    &&gravarRecorde(storage,{pontos:1035,duracaoMs:1000,
      completa:true,extraConcluida:'sim'})===false
    &&lerRecorde(storage,true).pontos===935,
    'gravarRecorde nao grava extra incoerente por cima do bom');
  let gravado=null;
  ok(gravarRecorde({setItem:(k,v)=>{gravado=v;}},
      {pontos:99999,duracaoMs:1000,completa:false})===false
    &&gravado===null
    &&gravarRecorde(storage,{pontos:310,duracaoMs:1000,
      completa:false})===true
    &&lerRecorde(storage,false).pontos===310,
    'gravarRecorde nao grava acima do maximo do modo');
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
// Save direto com getter hostil derrubava restaurar/pontosDoSave, e
// checkpoint.posicao mutante validava [0,0,0] e restaurava
// [9999,0,0] no spread (fora da regua: autosave seguinte null).
// Fotografia campo a campo, uma unica vez: ilegivel vale ausente,
// o validado e o restaurado, campo sao ao lado segue valendo.
{
  const painel=criarObjetivoTutorial(null,{corredor,rota,storage:null});
  const boom=()=>{throw new Error('boom');};
  ok(painel.pontosDoSave({get concluidas(){boom();}})===null
    &&painel.restaurar({get concluidas(){boom();}})===null,
    'concluidas hostil nao derruba pontosDoSave/restaurar');
  const s2=painel.restaurar({concluidas:['olhar'],
    get eventos(){boom();},get checkpoint(){boom();},
    get duracaoMs(){boom();}},1000);
  ok(s2.concluidas.includes('olhar')&&s2.missao.eventos.batidas===0
    &&s2.missao.checkpoint===null&&s2.duracaoMs===0,
    'eventos/checkpoint/duracao hostis valem ausentes no restore');
  let leituras=0;
  const s3=painel.restaurar({concluidas:['olhar'],
    checkpoint:{etapaId:'juncao',
      get posicao(){leituras++;return leituras===1?[0,0,0]:[9999,0,0];}}},
    1000);
  ok(leituras===1&&s3.missao.checkpoint.posicao[0]===0,
    'checkpoint mutante lido 1x, restaurado e o validado');
  ok(montarSaveMissao({concluidas:['olhar'],posicao:[0,0,0],
    checkpoint:s3.missao.checkpoint})!==null,
    'autosave apos restore mutante valida');
  ok(painel.restaurar({concluidas:['olhar']},Symbol('agora'))
    .etapa.id==='juncao','relogio invalido do restore nao lanca');
  const s4=painel.restaurar({concluidas:['olhar'],
    eventos:{batidas:1,quedas:0,vermelhos:0},duracaoMs:60000,
    checkpoint:{etapaId:'juncao',posicao:[0,0,0]}},100000);
  ok(s4.duracaoMs===60000&&s4.missao.eventos.batidas===1
    &&s4.missao.checkpoint.posicao[0]===0,
    'save valido segue restaurando exato');
}
// Fronteira crua restante do objetivo: recorde mutante validava
// 935 e gravava 999999 por cima do bom (ilegivel na leitura),
// campo desconhecido hostil derrubava a gravacao, getter hostil
// em eventos derrubava o update da completa e ruaAtual hostil do
// corredor derrubava update/restaurar. Fotografia campo a campo,
// uma unica vez: o validado e o gravado/usado, ilegivel vale
// ausente e o sao ao lado segue valendo.
{
  let leituras=0;
  const mutante={duracaoMs:1000,completa:true,
    get pontos(){leituras++;return leituras===1?935:999999;}};
  ok(gravarRecorde(storage,mutante)===true&&leituras===1
    &&lerRecorde(storage,true).pontos===935,
    'recorde mutante lido 1x, gravado e o validado');
  const circular={pontos:935,duracaoMs:1000,completa:true,
    distanciaPercorridaM:123,extraConcluida:false};
  circular.eu=circular;
  ok(gravarRecorde(storage,{...circular,
      get extra(){throw new Error('boom');}})===true
    &&lerRecorde(storage,true).pontos===935
    &&lerRecorde(storage,true).distanciaPercorridaM===123,
    'campo desconhecido hostil nao derruba nem viaja no recorde');
  ok(gravarRecorde(storage,{pontos:935,duracaoMs:1000,
      completa:null})===false
    &&lerRecorde(storage,true).pontos===935,
    'completa null explicito segue sem gravar');
  const est=criarEstadoObjetivo(corredor,rota);
  const s2=avancarObjetivo(est,{jogador:[0,0,0],headingRad:0,
    agoraMs:100,eventos:{get batidas(){throw new Error('boom');},
      quedas:2}});
  ok(s2.etapa.id==='olhar'&&s2.missao.eventos.batidas===0,
    'eventos hostil nao derruba o update da completa');
  const corredorHostil={...corredor,
    get ruaAtual(){throw new Error('boom');}};
  const painel=criarObjetivoTutorial(null,
    {corredor:corredorHostil,rota,storage:null});
  ok(painel.update({jogador:[0,0,0],headingRad:0,agoraMs:100})
      .ruaAtual===null
    &&painel.restaurar({concluidas:['olhar']},1000).ruaAtual===null,
    'ruaAtual hostil vale ausente no update/restaurar');
  const painelSao=criarObjetivoTutorial(null,
    {corredor:{...corredor,ruaAtual:{nome:'Rua Chile'}},rota,
     storage:null});
  ok(painelSao.update({jogador:[0,0,0],headingRad:0,agoraMs:100})
      .ruaAtual.nome==='Rua Chile',
    'ruaAtual sa segue publicada exata');
}
// Coerencia de modo no restore/pontosDoSave diretos (sem passar
// por validarSaveMissao): completa ja na descida com sinal
// vermelho sem o evento escapava da penalidade de -20, e retorno
// do tutorial curto com batidas penalizava missao sem conflito.
// Incoerente vale incompativel (null) sem mutar o painel; formas
// legitimas (vermelho com evento na completa, vermelho sem
// evento na curta) seguem exatas.
{
  const painel=criarObjetivoTutorial(null,{corredor,rota,storage:null});
  const base={concluidas:['olhar','juncao','sinal'],duracaoMs:60000};
  const semEvento={...base,sinal:'vermelho',
    eventos:{batidas:0,quedas:0,vermelhos:0}};
  ok(painel.pontosDoSave(semEvento)===null
    &&painel.restaurar(semEvento,100000)===null
    &&painel.snapshot().etapa.id==='olhar',
    'descida vermelha sem evento nao restaura nem pontua');
  const comEvento={...base,sinal:'vermelho',
    eventos:{batidas:0,quedas:0,vermelhos:1}};
  ok(painel.pontosDoSave(comEvento)===90,
    'descida vermelha com evento pontua com penalidade');
  const r=painel.restaurar(comEvento,100000);
  ok(r.etapa.id==='lacerda'&&r.missao.pontos===90
    &&r.missao.penalidades.vermelho===20,
    'restore vermelho com evento aplica a penalidade');
  ok(painel.pontosDoSave({...base,sinal:'verde',
      eventos:{batidas:0,quedas:0,vermelhos:1}})===null
    &&painel.pontosDoSave({...base,sinal:'vermelho',
      eventos:{batidas:0,quedas:0,vermelhos:2}})===null,
    'verde com vermelho e vermelho dobrado nao pontuam');
  const curta=criarObjetivoTutorial(null,{corredor,storage:null});
  const curtaBatida={...base,sinal:'verde',
    eventos:{batidas:6,quedas:0,vermelhos:0}};
  ok(curta.pontosDoSave(curtaBatida)===null
    &&curta.restaurar(curtaBatida,100000)===null
    &&curta.snapshot().etapa.id==='olhar',
    'retorno curto com batida nao restaura nem penaliza');
  const curtaVermelha={...base,sinal:'vermelho',
    eventos:{batidas:0,quedas:0,vermelhos:0}};
  ok(curta.pontosDoSave(curtaVermelha)===110,
    'vermelho sem evento na curta segue legitimo');
  const r2=curta.restaurar(curtaVermelha,100000);
  ok(r2.etapa.id==='retorno'&&r2.missao.pontos===110
    &&r2.missao.penalidades.total===0,
    'restore curto vermelho sem penalidade fantasma');
}
// Etapa declarada do save x modo deste dado: no ponto de
// divergencia as concluidas sao o mesmo prefixo e so o etapaId
// distingue retorno curto de descida. Ignorado, o cartao
// prometia retorno 4/4 e o Continuar restaurava a descida (ou
// prometia a descida e pulava a entrega no retorno curto), e a
// curta vermelha legitima virava incompativel so na completa.
// Save de outro modo vale incompativel declarado nos dois
// sentidos; mesmo modo e etapaId ausente seguem exatos.
{
  const baseSave={versao:2,concluidas:['olhar','juncao','sinal'],
    posicao:[30,0,0],duracaoMs:60000};
  const saveCurta=validarSaveMissao({...baseSave,etapaId:'retorno',
    sinal:'vermelho',eventos:{batidas:0,quedas:0,vermelhos:0},
    checkpoint:{etapaId:'retorno',posicao:[30,0,0]}});
  const saveCompleta=validarSaveMissao({...baseSave,etapaId:'lacerda',
    sinal:'verde',eventos:{batidas:0,quedas:0,vermelhos:0},
    checkpoint:{etapaId:'lacerda',posicao:[30,0,0]}});
  const completa=criarObjetivoTutorial(null,{corredor,rota,storage:null});
  const curta=criarObjetivoTutorial(null,{corredor,storage:null});
  ok(saveCurta?.etapaId==='retorno'&&saveCompleta?.etapaId==='lacerda'
    &&completa.pontosDoSave(saveCurta)===null
    &&completa.restaurar(saveCurta,100000)===null
    &&curta.pontosDoSave(saveCompleta)===null
    &&curta.restaurar(saveCompleta,100000)===null,
    'save de outro modo nao pontua nem restaura na etapa errada');
  ok(curta.pontosDoSave(saveCurta)===110
    &&curta.restaurar(saveCurta,100000).etapa.id==='retorno'
    &&completa.pontosDoSave(saveCompleta)===110
    &&completa.restaurar(saveCompleta,100000).etapa.id==='lacerda',
    'save do mesmo modo segue pontuando e restaurando exato');
  const {etapaId:_omitida,...semEtapa}=saveCompleta;
  ok(completa.pontosDoSave(semEtapa)===110
    &&completa.restaurar(semEtapa,100000).etapa.id==='lacerda',
    'etapaId ausente segue derivando das concluidas');
}
// Save da extra pendente num dado atual sem o marco do Palacio:
// as concluidas sao todas as etapas deste dado e o prefixo
// estrito rejeitava — cartao sem pontos e Continuar null, com o
// autosave seguinte sobrescrevendo o progresso. A principal
// esta concluida neste dado tambem; so a extra nao existe nele.
{
  const semPalacio={marcos:corredor.marcos,
    marcosDistantes:corredor.marcosDistantes
      .filter(m=>m.id!=='palacio-rio-branco')};
  const saveExtra=validarSaveMissao({versao:2,etapaId:'extra-palacio',
    concluidas:['olhar','juncao','sinal','lacerda','mercado','retorno'],
    posicao:[0,0,0],sinal:'verde',
    eventos:{batidas:0,quedas:0,vermelhos:0},duracaoMs:600000,
    entregaAtivaMs:60000,distanciaPercorridaM:2000,
    checkpoint:{etapaId:'extra-palacio',posicao:[0,0,0]}});
  const painel=criarObjetivoTutorial(null,
    {corredor:semPalacio,rota,storage:null});
  ok(saveExtra!==null&&painel.pontosDoSave(saveExtra)===935,
    'extra pendente sem Palacio no dado pontua no cartao');
  const r=painel.restaurar(saveExtra,1000000);
  ok(r?.concluido===true&&r.extraPendente===false&&r.etapa===null
    &&r.missao.pontos===935&&r.concluidas.length===6
    &&r.missao.resumo?.pontos===935,
    'extra pendente sem Palacio restaura principal concluida');
  const u=painel.update({jogador:[0,0,0],headingRad:0,
    agoraMs:1000100});
  ok(u.concluido&&u.indice===6&&u.total===6&&u.progresso===1,
    'update pos-restore mantem principal concluida 6/6');
  // Controles: concluidas de todas as etapas na curta e extra ja
  // concluida com Palacio no dado nao sao save do produtor.
  const curta=criarObjetivoTutorial(null,{corredor,storage:null});
  const todasCurta={concluidas:['olhar','juncao','sinal','retorno'],
    sinal:'verde',duracaoMs:60000};
  const comPalacio=criarObjetivoTutorial(null,
    {corredor,rota,storage:null});
  const extraFeita={...saveExtra,
    concluidas:[...saveExtra.concluidas,'extra-palacio']};
  ok(curta.pontosDoSave(todasCurta)===null
    &&curta.restaurar(todasCurta,100000)===null
    &&comPalacio.pontosDoSave(extraFeita)===null
    &&comPalacio.restaurar(extraFeita,100000)===null
    &&comPalacio.pontosDoSave(saveExtra)===935,
    'todas concluidas fora da extra sem Palacio segue incompativel');
}
// Sinal/entrega/eventos fora da etapa/modo no restore direto
// envenenavam o autosave seguinte (montarSaveMissao null inteiro):
// avaliacao antes do sinal, entrega antes do mercado, sinal
// concluido sem avaliacao e evento na curta entravam crus.
// Degrada p/ o ausente/nao-avaliado declarado; mercado sem
// entrega valida e incompativel (null), como validarSaveMissao.
{
  const painel=criarObjetivoTutorial(null,{corredor,rota,storage:null});
  const autosave=s=>montarSaveMissao({concluidas:s.concluidas,
    posicao:[0,0,0],duracaoMs:s.duracaoMs??0,
    waypointIndice:s.waypointIndice,eventos:s.missao.eventos,
    distanciaPercorridaM:s.distanciaPercorridaM,
    entregaAtivaMs:s.missao.prazo?.entregaAtivaMs??null,
    sinal:s.missao.sinalAvaliacao,checkpoint:s.missao.checkpoint});
  const antecipado=painel.restaurar({concluidas:['olhar'],
    sinal:'verde',entregaAtivaMs:1000,duracaoMs:60000},100000);
  ok(antecipado.missao.sinalAvaliacao===null
    &&antecipado.missao.prazo.entregaAtivaMs===null
    &&autosave(antecipado)!==null,
    'sinal/entrega antecipados degradam e o autosave valida');
  const semAvaliacao=painel.restaurar(
    {concluidas:['olhar','juncao','sinal'],sinal:null,
     duracaoMs:60000},100000);
  ok(semAvaliacao.missao.sinalAvaliacao==='nao-avaliado'
    &&autosave(semAvaliacao)!==null,
    'sinal concluido sem avaliacao vira nao-avaliado e salva');
  const vermelhoCedo=painel.restaurar({concluidas:['olhar'],
    sinal:'vermelho',eventos:{batidas:0,quedas:0,vermelhos:1},
    duracaoMs:60000},100000);
  ok(vermelhoCedo.missao.eventos.vermelhos===0
    &&vermelhoCedo.missao.penalidades.total===0
    &&autosave(vermelhoCedo)!==null,
    'vermelho antes do sinal nao penaliza nem envenena o save');
  const semEntrega={concluidas:['olhar','juncao','sinal','lacerda',
    'mercado'],sinal:'verde',duracaoMs:60000,entregaAtivaMs:null};
  ok(painel.restaurar(semEntrega,100000)===null
    &&painel.pontosDoSave(semEntrega)===null
    &&painel.pontosDoSave({...semEntrega,entregaAtivaMs:70000})===null,
    'mercado sem entrega valida nao restaura nem pontua');
  const comEntrega=painel.restaurar({...semEntrega,
    entregaAtivaMs:30000},100000);
  ok(comEntrega.etapa.id==='retorno'
    &&comEntrega.missao.prazo.entregaAtivaMs===30000
    &&autosave(comEntrega)!==null,
    'mercado com entrega valida segue restaurando exato');
  const curta=criarObjetivoTutorial(null,{corredor,storage:null});
  const curtaCedo=curta.restaurar({concluidas:['olhar'],
    eventos:{batidas:6,quedas:2,vermelhos:0},duracaoMs:60000},100000);
  ok(curtaCedo.missao.eventos.batidas===0
    &&curtaCedo.missao.penalidades.total===0
    &&curta.pontosDoSave({concluidas:['olhar'],
      eventos:{batidas:6,quedas:2,vermelhos:0}})===10,
    'evento na curta antes do retorno nao penaliza missao sem conflito');
}
// Salto anti-travamento (atalho perto de waypoint posterior)
// avancava o indice sem acompanhar o checkpoint: o R/reset
// teleportava p/ o checkpoint antigo (inicio do trecho) com o
// indice ja saltado, e a guia apontava o waypoint posterior em
// linha reta, pulando o trecho da rota. Checkpoint nasce na
// posicao do atalho, com o indice saltado, e o R mantem a guia.
{
  const corredorLongo={marcos:corredor.marcos,marcosDistantes:[
    {id:'elevador-lacerda',label:'Elevador Lacerda',x:300,z:0},
    {id:'mercado-modelo',label:'Mercado Modelo',x:400,z:0,
      bbox:[390,410,-10,10]}]};
  const wps=[];for(let x=30;x<=300;x+=30)wps.push([x,0,0]);
  const rotaLonga={schema:'boas/missao-rota-v1',status:'candidate',
    approved:false,trechos:{
      lacerda:{de:'sinal-1',para:'elevador-lacerda',distanciaM:270,
        waypoints:wps},
      mercado:{de:'elevador-lacerda',para:'mercado-modelo',
        distanciaM:100,waypoints:[[300,0,0],[350,0,0],[400,0,0]]},
      retorno:{de:'mercado-modelo',para:'spawn',distanciaM:400,
        waypoints:[[400,0,0],[350,0,0],[300,0,0],[250,0,0],
          [200,0,0],[150,0,0],[100,0,0],[50,0,0],[0,0,0]]}}};
  const est=criarEstadoObjetivo(corredorLongo,rotaLonga);
  let tt=0;const passoL=(x,h=1)=>avancarObjetivo(est,
    {jogador:[x,0,0],headingRad:h,agoraMs:tt+=100,
     trafego:true,sinalPedestre:true});
  passoL(0,0);passoL(0);passoL(20);passoL(30); // olhar, juncao, sinal
  // Atalho: longe do waypoint atual (30) e perto de posterior.
  const atalho=passoL(180);
  ok(atalho.waypointIndice>0
    &&atalho.missao.checkpoint.posicao[0]===180
    &&atalho.missao.checkpoint.waypointIndice===atalho.waypointIndice
    &&atalho.missao.checkpoint.etapaId==='lacerda',
    'checkpoint acompanha o salto anti-travamento');
  ok(montarSaveMissao({concluidas:atalho.concluidas,
      posicao:[180,0,0],sinal:'verde',
      waypointIndice:atalho.waypointIndice,
      checkpoint:atalho.missao.checkpoint})!==null,
    'autosave apos o atalho valida com o checkpoint novo');
  // R: teleporta p/ o checkpoint e a guia segue no mesmo waypoint.
  const posR=atalho.missao.checkpoint.posicao;
  const depoisR=passoL(posR[0]);
  ok(depoisR.waypointIndice===atalho.waypointIndice
    &&depoisR.etapa.x===atalho.etapa.x,
    'R no checkpoint do atalho mantem a guia no waypoint saltado');
}
// Snapshot do objetivo vazava por referencia: resumo/rota/
// omitidas/ultimaRecompensa/destinoFinal eram os objetos do
// estado — mutar o snapshot envenenava o resumo (texto virava
// null), promovia a rota candidata (approved=true) e inventava
// omitida/destino no snapshot seguinte. Saida e fotografia.
{
  const curta={marcos:corredor.marcos,marcosDistantes:[]};
  const est=criarEstadoObjetivo(curta,null);
  let tt=0;const passoC=(x,h=1)=>avancarObjetivo(est,
    {jogador:[x,0,0],headingRad:h,agoraMs:tt+=100,
     trafego:true,sinalPedestre:true});
  passoC(0,0);
  const naJuncao=passoC(0); // olhar -> juncao
  naJuncao.etapa.destinoFinal.x=99999;
  passoC(20);passoC(30);
  const fim=passoC(0); // retorno: conclui a curta
  fim.missao.resumo.pontos=99999;
  fim.missao.resumo.penalidades.total=999;
  fim.rota.approved=true;
  fim.omitidas.push('inventada');
  fim.missao.ultimaRecompensa.pontos=99999;
  const depois=passoC(0);
  ok(depois.missao.resumo.pontos===310
    &&depois.missao.resumo.penalidades.total===0
    &&depois.rota.approved===false
    &&!depois.omitidas.includes('inventada')
    &&depois.missao.ultimaRecompensa.pontos===200,
    'mutar o snapshot nao envenena resumo/rota/omitidas/recompensa');
  const est2=criarEstadoObjetivo(curta,null);
  let t2=0;const passo2=(x,h=1)=>avancarObjetivo(est2,
    {jogador:[x,0,0],headingRad:h,agoraMs:t2+=100});
  passo2(0,0);passo2(0).etapa.destinoFinal.x=99999;
  ok(passo2(0).etapa.destinoFinal.x===20,
    'mutar destinoFinal do snapshot nao move o destino da etapa');
}
// Recorde do snapshot do painel vazava por referencia: mutar
// missao.recorde.pontos envenenava o recorde interno p/ sempre
// (99999 publicado, novoRecorde morto) com o disco sao, porque a
// releitura de avaliarRecorde funde pelo melhor. Publicado e
// fotografia (update e restaurar); o sao segue exato.
{
  const memFoto=new Map();
  const storageFoto={getItem:k=>memFoto.get(k)??null,
    setItem:(k,v)=>memFoto.set(k,v)};
  const painel=criarObjetivoTutorial(null,
    {corredor,storage:storageFoto});
  const concluir=()=>{let tt=0,s2;
    for(const [x,h] of [[0,0],[0,1],[20,1],[30,1],[0,1]])
      s2=painel.update({jogador:[x,0,0],headingRad:h,agoraMs:tt+=100,
        trafego:true,sinalPedestre:true});
    return s2;};
  const fim=concluir();
  fim.missao.recorde.pontos=99999;
  fim.missao.recorde.duracaoMs=0;
  painel.reset();
  const deNovo=concluir();
  ok(deNovo.missao.recorde.pontos===310
    &&lerRecorde(storageFoto,false).pontos===310,
    'mutar o recorde do snapshot nao envenena o painel');
  const restaurado=painel.restaurar({concluidas:['olhar']},1000);
  restaurado.missao.recorde.pontos=99999;
  ok(painel.update({jogador:[20,0,0],headingRad:1,agoraMs:1100})
      .missao.recorde.pontos===310,
    'recorde do restaurar tambem e fotografia');
}
// Ultimo do painel vazava por referencia: update/snapshot/
// toggle/restaurar devolviam o objeto que o renderizar() le —
// mutar o retorno envenenava o re-render do toggle (pontos/
// titulo adulterados, rota candidata approved=true) e o
// snapshot seguinte sem update real. Publicado e fotografia.
{
  const painel=criarObjetivoTutorial(null,{corredor,storage:null});
  const s=painel.update({jogador:[0,0,0],headingRad:0,agoraMs:100});
  const tituloSao=s.etapa.titulo;
  s.missao.pontos=99999;s.etapa.titulo='ADULTERADO';
  s.concluidas.push('retorno');s.rota.approved=true;
  const t=painel.toggle();
  ok(t.missao.pontos===0&&t.etapa.titulo===tituloSao
    &&t.concluidas.length===0&&t.rota.approved===false
    &&painel.snapshot().missao.pontos===0,
    'mutar o retorno do painel nao envenena toggle/snapshot');
  let tt=100,fim;
  for(const [x,h] of [[0,1],[20,1],[30,1],[0,1]])
    fim=painel.update({jogador:[x,0,0],headingRad:h,agoraMs:tt+=100,
      trafego:true,sinalPedestre:true});
  fim.missao.resumo.pontos=99999;
  fim.missao.checkpoint.posicao[0]=99999;
  ok(painel.snapshot().missao.resumo.pontos===310
    &&painel.checkpoint().posicao[0]!==99999,
    'resumo/checkpoint do painel tambem sao fotografia');
}
console.log(`test-missao-checkpoint: ${n} OK`);
