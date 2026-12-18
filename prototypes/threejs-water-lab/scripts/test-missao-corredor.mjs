// Loop da missao: tutorial curto (310), missao completa com prazo
// suave/penalidades/bonus variaveis/resumo, extra opcional e recorde
// v2. Relogio de tempo ativo (delta>500 ms = pausa, nao conta).
import assert from 'node:assert';
import {criarEstadoObjetivo,avancarObjetivo,criarObjetivoTutorial,
  proximaMissaoDe,lerRecorde,PONTOS_ETAPA,BONUS_VARIAVEIS,PENALIDADES,
  tetoPontosRecorde,RECORDE_KEY,prazoEntregaMs,
  bonusPrazoDe,pontosRestauradosDe,extrairEtapas,textoResumoMissao,
  distanciaBboxM,
  lerResumoMissao}
  from '../src/objetivoTutorial.js';
import {montarSaveMissao,TETO_EVENTOS_SAVE} from '../src/saveMissao.js';
let n=0;const ok=(c,m)=>{assert(c,m);n++;console.log('ok',m);};
const corredor={marcos:[
 {id:'spawn',label:'Início',x:0,z:0},{id:'juncao',label:'Junção',x:20,z:0},
 {id:'sinal-1',label:'Sinal',x:30,z:0}],
 marcosDistantes:[
 {id:'elevador-lacerda',label:'Elevador Lacerda',x:100,z:0,bbox:[96,104,-4,4]},
 {id:'mercado-modelo',label:'Mercado Modelo',x:200,z:0,bbox:[190,210,-10,10]},
 {id:'praca-cairu',label:'Praça Cairu',x:150,z:50,bbox:[100,200,0,100]},
 {id:'palacio-rio-branco',label:'Palácio Rio Branco',x:0,z:100,bbox:[-10,10,90,110]}]};
// Ida sintetica de 170 m (polilinha 70+100, distancia declarada
// compativel) => prazo suave de 4 min (conta da prep §9.4).
const rota={schema:'boas/missao-rota-v1',status:'candidate',approved:false,
 trechos:{
  lacerda:{de:'sinal-1',para:'elevador-lacerda',distanciaM:70,
    waypoints:[[30,0,0],[60,0,0],[100,0,0]]},
  mercado:{de:'elevador-lacerda',para:'mercado-modelo',distanciaM:100,
    waypoints:[[100,0,0],[150,0,0],[200,0,0]]},
  retorno:{de:'mercado-modelo',para:'spawn',distanciaM:200,
    waypoints:[[200,0,0],[150,0,0],[100,0,0],[50,0,0],[0,0,0]]}}};
ok(prazoEntregaMs(675)===7*60000,'prazo calibrado: ida 675 m = 7 min');
{ // economia da missao congelada: mutar constante exportada nao
  // muda pagamento/teto/penalidade (recorde absurdo nao grava)
  const mutar=fn=>{try{fn();return false;}catch(e){return e instanceof TypeError;}};
  ok(Object.isFrozen(PONTOS_ETAPA)&&Object.isFrozen(BONUS_VARIAVEIS)
    &&Object.isFrozen(PENALIDADES)&&Object.isFrozen(PENALIDADES.batida)
    &&Object.isFrozen(PENALIDADES.queda)
    &&Object.isFrozen(PENALIDADES.vermelho)
    &&mutar(()=>{PONTOS_ETAPA.mercado=99999;})
    &&mutar(()=>{BONUS_VARIAVEIS.prazoCheio=99999;})
    &&mutar(()=>{PENALIDADES.batida.teto=0;})
    &&PONTOS_ETAPA.mercado===200&&BONUS_VARIAVEIS.prazoCheio===100
    &&PENALIDADES.batida.teto===150
    &&tetoPontosRecorde(true)===1035&&tetoPontosRecorde(false)===310
    &&bonusPrazoDe(0,60000).bonus===100,
    'constantes de pontos/bonus/penalidades congeladas fundo');
}
const pm=proximaMissaoDe(corredor);
ok(pm.marcoId==='palacio-rio-branco'&&pm.recompensa===100&&!pm.desbloqueada,
  'proxima missao e o Palacio (nao Cairu, nao marco ja usado)');
ok(proximaMissaoDe({marcos:corredor.marcos,marcosDistantes:[]})===null,
  'sem marco distante extra, null declarado');
{ // tutorial curto sem rota: 310 pts, sem bonus variaveis
  let e=criarEstadoObjetivo(corredor),t=0;
  const passo=(x,heading=1)=>avancarObjetivo(e,
    {jogador:[x,0,0],headingRad:heading,agoraMs:t+=100});
  passo(0,0);let s=passo(0);
  ok(s.missao.pontos===PONTOS_ETAPA.olhar,'olhar paga 10');
  s=passo(20);ok(s.missao.pontos===60,'juncao paga 50');
  s=passo(30);ok(s.missao.pontos===110,'sinal paga 50');
  ok(s.missao.proximaMissao===null,'tutorial sem extra nao promete proxima');
  s=passo(0);
  ok(s.concluido&&s.missao.pontos===310,'retorno curto+bonus = 310');
  ok(s.missao.resumo.pontos===310&&s.missao.resumo.bonusVariaveis===null,
    'resumo do tutorial sem variaveis');
}
function jogarCompleta({entregaMin=3,sinalVerde=true,trafego=true,extra=false}={}){
  const e=criarEstadoObjetivo(corredor,rota);
  let t=0;
  const passo=(x,opts={})=>avancarObjetivo(e,{jogador:[x,0,opts.z??0],
    headingRad:opts.h??1,agoraMs:t+=opts.dt??100,trafego,
    sinalPedestre:sinalVerde,eventos:{batidas:0,quedas:0}});
  passo(0,{h:0});passo(0);passo(20);passo(30);
  passo(32);passo(60);passo(100);
  let s=passo(105);
  while(s.duracaoMs<entregaMin*60000-500)s=passo(105,{dt:500});
  s=passo(200);
  const entrega=s.missao.prazo;
  passo(150);passo(100);s=passo(0);
  if(extra)s=passo(0,{z:100});
  return {s,entrega};
}
{
  const {s,entrega}=jogarCompleta({entregaMin:3,extra:true});
  ok(entrega.bonusPrazo===100&&!entrega.atrasada,'entrega aos 3 min: +100 no prazo');
  ok(s.concluido&&s.extraConcluida,'principal + extra concluidas');
  ok(s.missao.resumo.pontosEtapas===660,'etapas 560 principais + 100 extra');
  ok(s.missao.pontos===935+100,'limpo no prazo + extra = 1035');
  const r=s.missao.resumo;
  ok(r.pontosEtapas+r.bonusConclusao+r.bonusVariaveis.total
    -r.penalidades.total===r.pontos,'breakdown do resumo soma o total');
}
{
  const a=jogarCompleta({entregaMin:5});
  ok(a.entrega.bonusPrazo===50&&a.entrega.atrasada,'entrega aos 5 min: +50 atrasada');
  ok(a.s.concluido&&a.s.missao.pontos===935-50,'atraso parcial nao bloqueia');
  const b=jogarCompleta({entregaMin:7});
  ok(b.entrega.bonusPrazo===0&&b.entrega.atrasada,'entrega aos 7 min: +0 atrasada');
  ok(b.s.concluido&&b.s.missao.pontos===935-100,'atraso total sem game over');
}
{ // penalidades com teto + vermelho sem bloquear
  const e=criarEstadoObjetivo(corredor,rota);
  let t=0;
  const passo=(x,opts={})=>avancarObjetivo(e,{jogador:[x,0,0],
    headingRad:opts.h??1,agoraMs:t+=100,trafego:true,sinalPedestre:false,
    eventos:opts.eventos??{batidas:0,quedas:0}});
  passo(0,{h:0});passo(0);passo(20);
  let s=passo(30);
  ok(s.etapa.id==='lacerda'&&s.missao.eventos.vermelhos===1
    &&s.missao.penalidades.vermelho===20,'vermelho penaliza sem bloquear');
  ok(s.missao.pontos===110-20,'penalidade aplicada na hora');
  s=passo(32,{eventos:{batidas:10,quedas:10}});
  ok(s.missao.penalidades.batida===150&&s.missao.penalidades.queda===90,
    'tetos de batida/queda respeitados');
  passo(60);passo(100);passo(105);passo(200);passo(150);passo(100);
  s=passo(0);
  ok(s.missao.resumo.bonusVariaveis.semBatida===0
    &&s.missao.resumo.bonusVariaveis.sinalVerde===0,
    'sem bonus limpo/verde com eventos');
  ok(s.missao.pontos<935,'run com eventos pontua menos que run limpo');
}
{
  const {s}=jogarCompleta({trafego:false});
  ok(s.missao.sinalAvaliacao==='nao-avaliado'
    &&s.missao.resumo.bonusVariaveis.sinalVerde===0,
    'trafego desligado: sinal nao avaliado, sem bonus verde');
}
{ // relogio ativo: pausa de 60 s entre updates nao conta
  const e=criarEstadoObjetivo(corredor,rota);
  avancarObjetivo(e,{jogador:[0,0,0],headingRad:0,agoraMs:0});
  let s=avancarObjetivo(e,{jogador:[0,0,0],headingRad:1,agoraMs:100});
  const antes=s.duracaoMs;
  s=avancarObjetivo(e,{jogador:[0,0,0],headingRad:1,agoraMs:60100});
  ok(s.duracaoMs===antes,'pausa simulada de 60 s nao altera tempo ativo');
  s=avancarObjetivo(e,{jogador:[0,0,0],headingRad:1,agoraMs:60200});
  ok(s.duracaoMs===antes+100,'update normal volta a contar');
}
{ // recorde v2 persiste e extra reavalia; v1 intocado
  const mem=new Map();
  const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v)};
  mem.set('boas-missao-corredor-recorde-v1',
    JSON.stringify({pontos:310,duracaoMs:1000}));
  const o=criarObjetivoTutorial(null,{corredor,rota,storage});
  let t=0;
  const passo=(x,z=0,h=1)=>o.update({jogador:[x,0,z],headingRad:h,
    agoraMs:t+=100,trafego:true,sinalPedestre:true,
    eventos:{batidas:0,quedas:0}});
  passo(0,0,0);passo(0);passo(20);passo(30);passo(32);passo(60);
  passo(100);passo(105);passo(200);passo(150);passo(100);
  let s=passo(0);
  ok(s.concluido&&s.extraPendente,'principal concluida, extra pendente');
  ok(s.missao.novoRecorde&&lerRecorde(storage).pontos===935,
    'recorde v2 gravado (935)');
  ok(mem.get('boas-missao-corredor-recorde-v1').includes('310'),
    'recorde v1 intocado');
  s=passo(0,100);
  ok(s.extraConcluida&&lerRecorde(storage).pontos===1035,
    'extra soma +100 e reavalia o recorde');
  ok(mem.has(RECORDE_KEY)&&RECORDE_KEY.endsWith('v2'),'chave de recorde v2');
}
{ // dado corrompido nao fabrica bonus/pontos nem proxima missao
  ok(bonusPrazoDe(-1,60000).bonus===0&&bonusPrazoDe(-1,60000).atrasada,
    'entrega negativa nao paga bonus de prazo');
  ok(bonusPrazoDe(0,0).bonus===0,'prazo invalido nao paga bonus');
  const pts=pontosRestauradosDe({concluidas:['olhar','olhar'],
    eventos:{batidas:-100,quedas:-100,vermelhos:-100},
    etapas:[{id:'olhar',pontos:10}],completa:true,prazoEntregaMs:60000});
  ok(pts===10,'eventos negativos/duplicata nao fabricam pontos');
  ok(proximaMissaoDe({marcosDistantes:[{id:'x',x:1,z:2}]})===null,
    'marco extra sem label nao vira missao "undefined"');
  const e=criarEstadoObjetivo(corredor,rota);
  let t=0;
  const passo=(x,eventos)=>avancarObjetivo(e,{jogador:[x,0,0],
    headingRad:1,agoraMs:t+=100,trafego:true,sinalPedestre:true,eventos});
  passo(0,{batidas:-5,quedas:0});
  const s=passo(0,{batidas:0,quedas:0});
  ok(s.missao.eventos.batidas===0&&s.missao.penalidades.batida===0,
    'baseline negativa de eventos nao vira penalidade fantasma');
  // Contador ao vivo absurdo: penalidade ja saturava no teto, mas
  // eventos=1e9 envenenava o autosave inteiro (montarSaveMissao
  // null, progresso perdido). Satura no teto do save, como o restore.
  const sAbs=passo(0,{batidas:1e9,quedas:1e9});
  ok(sAbs.missao.eventos.batidas===TETO_EVENTOS_SAVE
    &&sAbs.missao.eventos.quedas===TETO_EVENTOS_SAVE
    &&sAbs.missao.penalidades.batida===150
    &&sAbs.missao.penalidades.queda===90,
    'contador absurdo satura eventos no teto do save');
  ok(montarSaveMissao({concluidas:sAbs.concluidas,posicao:[0,0,0],
    eventos:sAbs.missao.eventos,duracaoMs:sAbs.duracaoMs})!==null,
    'autosave com contador absurdo nao volta null inteiro');
}
{ // label corrompido/ausente nao vira "undefined" no painel
  const ruim={marcos:[{id:'spawn',label:{x:1},x:0,z:0},
    {id:'juncao',label:42,x:20,z:0},{id:'sinal-1',x:30,z:0}],
    marcosDistantes:corredor.marcosDistantes};
  const {etapas}=extrairEtapas(ruim);
  ok(etapas.every(e=>e.label===null||typeof e.label==='string'),
    'labels de etapa sempre string ou null');
  ok(etapas.find(e=>e.id==='sinal').titulo==='Vá até o sinal',
    'titulo do sinal sem label usa fallback, nao undefined');
  ok(pontosRestauradosDe({concluidas:['foo','bar'],eventos:{},
    etapas:[],completa:false})===0,'etapa desconhecida nao fabrica pontos');
  ok(textoResumoMissao({pontos:10,duracaoMs:null})!==null
    &&!textoResumoMissao({pontos:10}).includes('undefined'),
    'resumo parcial nao quebra nem imprime undefined');
  ok(lerResumoMissao({getItem:()=>JSON.stringify({pontos:10,duracaoMs:1000})})===null,
    'resumo do disco sem shape completo e rejeitado');
  const o=criarObjetivoTutorial(null,{corredor,rota});
  const snap=o.restaurar({concluidas:['olhar','juncao','sinal','lacerda'],
    eventos:{batidas:0,quedas:0,vermelhos:0},sinal:'verde',
    checkpoint:{etapaId:'lacerda',posicao:[60,0,0]}},100000);
  ok(snap.missao.checkpoint.etapaId==='lacerda',
    'restore preserva etapaId do checkpoint, nao rotula com a atual');
}
{ // prazo/resumo/restore corrompidos nao fabricam numero no painel
  ok(bonusPrazoDe(Infinity,60000).atrasada
    &&bonusPrazoDe(Infinity,60000).bonus===0,
    'entrega infinita e atraso, nao sem avaliacao');
  ok(Number.isFinite(prazoEntregaMs(1e308)),
    'prazo de distancia absurda segue finito');
  ok(lerResumoMissao({getItem:()=>JSON.stringify({pontos:100,
    duracaoMs:1000,pontosEtapas:-999,bonusConclusao:-50,
    penalidades:{total:-10}})})===null,
    'resumo com componente negativo e rejeitado');
  const resumoValido={pontos:935,duracaoMs:600000,completa:true,
    pontosEtapas:560,bonusConclusao:100,
    bonusVariaveis:{prazo:100,semBatida:75,semQueda:50,sinalVerde:50,
      total:275,atrasada:false},
    penalidades:{batida:0,queda:0,vermelho:0,total:0}};
  ok(lerResumoMissao({getItem:()=>JSON.stringify(resumoValido)})!==null,
    'resumo coerente de montarResumo segue aceito');
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    pontosEtapas:1e9,bonusConclusao:1e9,
    bonusVariaveis:{prazo:-999,semBatida:1e9,semQueda:0,sinalVerde:0,
      total:500},
    penalidades:{batida:0,queda:0,vermelho:0,total:1e9}})})===null,
    'resumo absurdo/inconsistente nao anuncia bilhoes no painel');
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    pontos:9999})})===null,
    'resumo cuja soma nao fecha com os pontos e rejeitado');
  // Bonus variavel e penalidade da mesma causa se excluem, mesmo
  // com a soma fechando: "sem batida/queda/sinal verde" junto da
  // penalidade correspondente nao e resumo de montarResumo.
  // Penalidade fora dos multiplos da regra e curta penalizada idem.
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    pontos:875,penalidades:{batida:25,queda:15,vermelho:20,total:60}})})
    ===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      pontos:859,bonusVariaveis:{prazo:100,semBatida:0,semQueda:50,
        sinalVerde:50,total:200,atrasada:false},
      penalidades:{batida:1,queda:0,vermelho:0,total:1}})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({pontos:285,
      duracaoMs:120000,completa:false,pontosEtapas:210,
      bonusConclusao:100,bonusVariaveis:null,
      penalidades:{batida:25,queda:0,vermelho:0,total:25}})})===null,
    'resumo com bonus e penalidade da mesma causa e rejeitado');
  // Penalidade coerente segue aceita: batida perde o semBatida,
  // sinal nao-avaliado nao paga sinalVerde nem penaliza vermelho.
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    pontos:785,bonusVariaveis:{prazo:100,semBatida:0,semQueda:50,
      sinalVerde:0,total:150,atrasada:false},
    penalidades:{batida:25,queda:0,vermelho:0,total:25}})})?.pontos===785,
    'resumo com penalidade coerente segue aceito');
  // Curta que montarResumo grava na mesma chave (210 etapas + 100
  // bonus, sem variaveis): leitor nao pode esperar completa dela.
  const resumoCurto={pontos:310,duracaoMs:120000,completa:false,
    pontosEtapas:210,bonusConclusao:100,bonusVariaveis:null,
    penalidades:{batida:0,queda:0,vermelho:0,total:0}};
  ok(lerResumoMissao({getItem:()=>JSON.stringify(resumoCurto)})
    ?.pontos===310,'resumo curto legitimo de montarResumo e aceito');
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
    completa:'false'})})===null,
    'resumo curto com completa coagido e rejeitado');
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
    bonusVariaveis:{prazo:100,semBatida:0,semQueda:0,sinalVerde:0,
      total:100},pontos:410})})===null,
    'resumo curto nao aceita bonus variavel da completa');
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
    pontos:311})})===null,
    'resumo curto cuja soma nao fecha e rejeitado');
  // pontosEtapas fora das sequencias reais do modo, mesmo com a
  // soma fechando: completa so com 'olhar' e curta com as etapas
  // da completa + extra nao sao resumo que montarResumo produza.
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    pontosEtapas:10,pontos:385,
    penalidades:{batida:0,queda:0,vermelho:0,total:0}})})===null,
    'resumo completo so com olhar e rejeitado');
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
    pontosEtapas:660,pontos:760})})===null,
    'resumo curto com etapas da completa e rejeitado');
  // Somas legitimas das sequencias opcionais seguem aceitas:
  // completa sem Juncao (510), com extra (660) e curta de uma
  // etapa intermediaria so (160).
  // Sem penalidade, semBatida/semQueda pagam sempre (sinal
  // nao-avaliado e prazo estourado zeram os outros dois).
  const bonusLimpo={prazo:0,semBatida:75,semQueda:50,sinalVerde:0,
    total:125,atrasada:true};
  const semPenalidade={batida:0,queda:0,vermelho:0,total:0};
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    pontosEtapas:510,pontos:735,bonusVariaveis:bonusLimpo,
    penalidades:semPenalidade})})?.pontos===735,
    'resumo completo sem Juncao segue aceito');
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    pontosEtapas:660,pontos:885,bonusVariaveis:bonusLimpo,
    penalidades:semPenalidade,extraConcluida:true})})?.pontos===885,
    'resumo completo com extra segue aceito');
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
    pontosEtapas:160,pontos:260})})?.pontos===260,
    'resumo curto de 160 segue aceito');
  // Sinal/entrega/extra presentes tem que concordar com
  // bonus/penalidade/etapas: nao-avaliado com bonus de verde,
  // vermelho sem penalidade, extra sem os pontos dela (e o
  // inverso) e entrega atrasada com prazo cheio nao sao resumo
  // de montarResumo, mesmo com a soma fechando.
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    sinalAvaliacao:'nao-avaliado'})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      sinalAvaliacao:'vermelho',pontos:885,
      bonusVariaveis:{...resumoValido.bonusVariaveis,sinalVerde:0,
        total:225}})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      extraConcluida:true})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      pontosEtapas:660,pontos:1035,extraConcluida:false})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      entregaAtrasada:true})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      bonusVariaveis:{...resumoValido.bonusVariaveis,
        atrasada:true}})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      entregaAtivaMs:999999,prazoEntregaMs:780000,
      entregaAtrasada:false})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
      extraConcluida:true})})===null
    // Curta com Juncao+Sinal nos pontos (210) concluiu o sinal:
    // avaliacao null presente nao e o shape de montarResumo.
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
      sinalAvaliacao:null,entregaAtivaMs:null,prazoEntregaMs:null,
      entregaAtrasada:null,extraConcluida:false})})===null,
    'resumo com sinal/entrega/extra incoerentes e rejeitado');
  // Shape real completo de montarResumo segue aceito, e a curta
  // com avaliacao do sinal e entrega/prazo nulos idem.
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    sinalAvaliacao:'verde',entregaAtivaMs:300000,
    prazoEntregaMs:780000,entregaAtrasada:false,
    extraConcluida:false})})?.pontos===935
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
      sinalAvaliacao:'vermelho',entregaAtivaMs:null,
      prazoEntregaMs:null,entregaAtrasada:null,
      extraConcluida:false})})?.pontos===310
    // Curta de uma intermediaria so (160, sem Sinal no dado)
    // grava avaliacao null de verdade e segue aceita exata.
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
      pontosEtapas:160,pontos:260,sinalAvaliacao:null,
      entregaAtivaMs:null,prazoEntregaMs:null,
      entregaAtrasada:null,extraConcluida:false})})?.pontos===260,
    'resumo com sinal/entrega/extra coerentes segue aceito');
  // Eventos/distancia/novoRecorde presentes tem que ser os que
  // montarResumo/avaliarRecorde gravam: bonus limpo com 999
  // batidas, penalidade sem evento, curta com eventos (sem
  // conflito), distancia fora do teto/fracionaria e novoRecorde
  // coagido nao sao resumo do produtor, com a soma fechando.
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    eventos:{batidas:999,quedas:50,vermelhos:1}})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      pontos:785,bonusVariaveis:{prazo:100,semBatida:0,semQueda:50,
        sinalVerde:0,total:150,atrasada:false},
      penalidades:{batida:25,queda:0,vermelho:0,total:25},
      eventos:{batidas:0,quedas:0,vermelhos:0}})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
      eventos:{batidas:3,quedas:2,vermelhos:1}})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      distanciaPercorridaM:1e12})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      distanciaPercorridaM:1234.5})})===null
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      novoRecorde:'false'})})===null,
    'resumo com eventos/distancia/novoRecorde incoerentes e rejeitado');
  // Shape real completo segue aceito: eventos produzindo as
  // penalidades (saturadas no teto inclusive), distancia inteira
  // no teto e novoRecorde booleano; curta com eventos zerados idem.
  ok(lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
    eventos:{batidas:0,quedas:0,vermelhos:0},
    distanciaPercorridaM:200000,novoRecorde:true})})?.pontos===935
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoValido,
      pontos:585,bonusVariaveis:{prazo:100,semBatida:0,semQueda:0,
        sinalVerde:50,total:150,atrasada:false},
      penalidades:{batida:150,queda:75,vermelho:0,total:225},
      eventos:{batidas:1000,quedas:5,vermelhos:0}})})?.pontos===585
    &&lerResumoMissao({getItem:()=>JSON.stringify({...resumoCurto,
      eventos:{batidas:0,quedas:0,vermelhos:0},
      distanciaPercorridaM:850,novoRecorde:false})})?.pontos===310,
    'resumo com eventos/distancia/novoRecorde coerentes segue aceito');
  // Campo desconhecido do disco nao volta no resumo (mesma foto
  // de lerRecorde): lixo gigante no topo e dentro de
  // bonusVariaveis/penalidades/eventos vazava cru no retorno,
  // inchando snapshot/log de quem consome o leitor. O contrato
  // sao segue exato e opcional ausente segue ausente. Lixo de
  // 50 mil por campo (200 mil no total) fica abaixo do teto do
  // parseJsonStorage (262144): acima dele o leitor reprova o
  // texto inteiro antes da foto, que e outra regua ja provada.
  const resumoFoto=lerResumoMissao({getItem:()=>JSON.stringify(
    {...resumoValido,lixo:'w'.repeat(50000),
      bonusVariaveis:{...resumoValido.bonusVariaveis,
        lixo:'x'.repeat(50000)},
      penalidades:{...resumoValido.penalidades,
        lixo:'y'.repeat(50000)},
      eventos:{batidas:0,quedas:0,vermelhos:0,
        lixo:'z'.repeat(50000)}})});
  ok(resumoFoto?.pontos===935&&!('lixo' in resumoFoto)
    &&!('lixo' in resumoFoto.bonusVariaveis)
    &&!('lixo' in resumoFoto.penalidades)
    &&!('lixo' in resumoFoto.eventos)
    &&resumoFoto.bonusVariaveis.total===275
    &&resumoFoto.penalidades.total===0
    &&resumoFoto.eventos.batidas===0
    &&!('novoRecorde' in resumoFoto)
    &&JSON.stringify(resumoFoto).length<1000,
    'resumo do disco volta so com os campos do contrato');
  // Chave duplicada nao lava o resumo (parser estrito): pontos
  // duplicado com soma coerente anunciava resultado fabricado.
  ok(lerResumoMissao({getItem:()=>'{"pontos":1,"pontos":310,'
    +'"pontosEtapas":210,"bonusConclusao":100,"bonusVariaveis":null,'
    +'"penalidades":{"batida":0,"queda":0,"vermelho":0,"total":0},'
    +'"duracaoMs":120000,"completa":false}'})===null,
    'resumo com pontos duplicado e rejeitado');
  ok(!textoResumoMissao({pontos:10,pontosEtapas:-5,bonusConclusao:-1})
    .includes('-'),'texto do resumo nao imprime componente negativo');
  // Booleano coagido/absurdo nao anuncia resultado: 'false' truthy
  // virava entrega atrasada + extra concluida, e pontos/tempo
  // impossiveis iam crus p/ o painel.
  const textoCoagido=textoResumoMissao({pontos:310,completa:'false',
    entregaAtrasada:'false',extraConcluida:'false',
    bonusVariaveis:{total:1e308,prazo:100},duracaoMs:1e308});
  ok(!/entrega|extra|variáveis|tempo ativo|1e\+/.test(textoCoagido),
    'resumo com booleano coagido nao anuncia entrega/extra/variaveis');
  // Curta declarada nao tem conflito nem extra (lerResumoMissao
  // rejeita os dois): texto nao anuncia penalidade/extra dela,
  // e a completa segue anunciando os dois exatos.
  const textoCurtaIncoerente=textoResumoMissao({pontos:50,
    completa:false,pontosEtapas:210,bonusConclusao:100,
    penalidades:{total:260},extraConcluida:true});
  ok(!/penalidades|extra/.test(textoCurtaIncoerente)
    &&/penalidades −260/.test(textoResumoMissao({pontos:675,
      completa:true,pontosEtapas:560,bonusConclusao:100,
      penalidades:{total:260},extraConcluida:true}))
    &&textoResumoMissao({pontos:675,completa:true,
      penalidades:{total:260},extraConcluida:true})
      .includes('extra Palácio concluída'),
    'curta nao anuncia penalidade/extra, completa segue exata');
  // Teto de etapas por modo: curta declarada com a soma da
  // completa (660) anunciava etapas que ela nunca monta; o
  // maximo real da curta (210), o da completa e o parcial sem
  // modo seguem exatos.
  ok(textoResumoMissao({pontos:310,completa:false,pontosEtapas:660,
      bonusConclusao:100}).includes('etapas 0')
    &&textoResumoMissao({pontos:310,completa:false,pontosEtapas:210,
      bonusConclusao:100}).includes('etapas 210')
    &&textoResumoMissao({pontos:1035,completa:true,pontosEtapas:660,
      bonusConclusao:100}).includes('etapas 660')
    &&textoResumoMissao({pontos:760,pontosEtapas:660,
      bonusConclusao:100}).includes('etapas 660'),
    'texto do resumo respeita o teto de etapas por modo');
  ok(textoResumoMissao({pontos:-50.5})===null
    &&textoResumoMissao({pontos:1e12})===null,
    'pontos fracionario/negativo/absurdo nao e resumo');
  // Teto por modo (mesma regua do recorde): curta acima de 310 e
  // completa acima de 1035 nao sao resumo que montarResumo
  // produz; os maximos reais e o parcial sem modo seguem exatos.
  ok(textoResumoMissao({pontos:311,completa:false})===null
    &&textoResumoMissao({pontos:99999,completa:false})===null
    &&textoResumoMissao({pontos:1036,completa:true})===null
    &&textoResumoMissao({pontos:310,completa:false})
      .startsWith('+310 pontos')
    &&textoResumoMissao({pontos:1035,completa:true})
      .startsWith('+1035 pontos')
    &&textoResumoMissao({pontos:1035}).startsWith('+1035 pontos'),
    'texto do resumo respeita o teto de pontos por modo');
  ok(textoResumoMissao({...resumoValido,entregaAtrasada:false})
    .includes('variáveis +275')&&textoResumoMissao(
      {...resumoValido,entregaAtrasada:false})
      .includes('entrega no prazo'),
    'resumo completo valido segue anunciando variaveis e prazo');
  // Getter hostil/mutante no resumo e na bbox da chegada: texto e
  // distancia degradam declarados, sem lancar nem anunciar o
  // valor da segunda leitura; campo sao ao lado segue valendo.
  const boom=()=>{throw new Error('boom');};
  ok(textoResumoMissao({get pontos(){boom();}})===null
    &&textoResumoMissao({pontos:310,pontosEtapas:210,completa:true,
      get bonusVariaveis(){boom();},duracaoMs:60000})
      .includes('tempo ativo 1:00')
    &&textoResumoMissao({pontos:310,completa:true,
      bonusVariaveis:{get total(){boom();},prazo:100}})
      .includes('prazo 100')
    &&textoResumoMissao({pontos:10,get penalidades(){boom();},
      get duracaoMs(){boom();}}).startsWith('+10 pontos'),
    'resumo hostil degrada sem lancar, sao ao lado preservado');
  let leiturasPontos=0;
  ok(textoResumoMissao({get pontos(){
      leiturasPontos++;return leiturasPontos===1?310:99999;}})
      .startsWith('+310 pontos')&&leiturasPontos===1,
    'pontos mutante lido 1x, anuncia o validado');
  const bboxHostil=[-1,1,-1,1];
  Object.defineProperty(bboxHostil,'0',{get:boom});
  let leiturasBbox=0;const bboxMutante=[-1,1,-1,1];
  Object.defineProperty(bboxMutante,'0',
    {get:()=>{leiturasBbox++;return leiturasBbox===1?-1:1e308;}});
  ok(distanciaBboxM([0,0],[-1,1,-1,1])===0
    &&distanciaBboxM([4,5],[-1,1,-1,1])===5
    &&distanciaBboxM([0,0],bboxHostil)===Infinity
    &&distanciaBboxM([0,0],bboxMutante)===0&&leiturasBbox===1
    &&distanciaBboxM(null,null)===Infinity
    &&distanciaBboxM([1e308,0],[-1,1,-1,1])===Infinity
    &&distanciaBboxM([0,0],[1,-1,-1,1])===Infinity,
    'bbox hostil/mutante/invalida nao conclui chegada nem lanca');
  ok(extrairEtapas({marcos:123,marcosDistantes:'x'}).etapas.length===0,
    'lista de marcos malformada degrada com motivo, sem lancar');
  const o=criarObjetivoTutorial(null,{corredor,rota});
  ok(o.update(null).etapa.id==='olhar','update(null) nao derruba o painel');
  const snap=o.restaurar({concluidas:['olhar','juncao','sinal'],
    eventos:{batidas:0,quedas:0,vermelhos:0},sinal:'banana',
    entregaAtivaMs:999999,duracaoMs:1000},100000);
  ok(snap.missao.sinalAvaliacao==='nao-avaliado',
    'avaliacao inventada com sinal concluido vira nao-avaliado');
}
console.log(`test-missao-corredor ${n}/${n}`);
