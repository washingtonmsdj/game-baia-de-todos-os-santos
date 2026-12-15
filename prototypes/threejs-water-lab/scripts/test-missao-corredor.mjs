import assert from 'node:assert';
import {criarEstadoObjetivo,avancarObjetivo,criarObjetivoTutorial,
  proximaMissaoDe,lerRecorde,PONTOS_ETAPA,BONUS_CONCLUSAO,RECORDE_KEY}
  from '../src/objetivoTutorial.js';
let n=0;const ok=(c,m)=>{assert(c,m);n++;console.log('ok',m);};
const corredor={marcos:[
 {id:'spawn',label:'Início',x:0,z:0},{id:'juncao',label:'Junção',x:20,z:0},
 {id:'sinal-1',label:'Sinal',x:30,z:0},
 {id:'lacerda',label:'Elevador Lacerda',x:-100,z:200}]};
// 1 proxima missao so de marco real extra
const pm=proximaMissaoDe(corredor);
ok(pm.marcoId==='lacerda'&&pm.recompensa===200&&!pm.desbloqueada,'proxima missao do marco real');
ok(proximaMissaoDe({marcos:corredor.marcos.slice(0,3)})===null,'sem marco extra, null declarado');
// 2 loop completo paga por etapa + bonus
let e=criarEstadoObjetivo(corredor),t=1000;
const passo=(x,heading=0)=>avancarObjetivo(e,{jogador:[x,0,0],headingRad:heading,agoraMs:t+=1000});
let s=passo(0); s=passo(0,1);
ok(s.missao.pontos===PONTOS_ETAPA.olhar&&s.missao.ultimaRecompensa.etapaId==='olhar','olhar paga 10');
s=passo(20); ok(s.missao.pontos===60,'juncao paga 50');
s=passo(30); ok(s.missao.pontos===110,'sinal paga 50');
ok(!s.missao.proximaMissao.desbloqueada,'proxima travada antes de concluir');
s=passo(0);
ok(s.concluido&&s.missao.pontos===110+PONTOS_ETAPA.retorno+BONUS_CONCLUSAO,'retorno+bonus = 310');
ok(s.missao.proximaMissao.desbloqueada,'concluir desbloqueia proxima missao');
// 3 recorde persiste e so melhora
const mem=new Map();const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v)};
const el=null;
function jogar(tempoFinal){
  const o=criarObjetivoTutorial(el,{corredor,storage});
  let tt=0;const up=(x,h=0)=>o.update({jogador:[x,0,0],headingRad:h,agoraMs:tt+=tempoFinal/5});
  up(0);up(0,1);up(20);up(30);return up(0);
}
let r=jogar(50000);
ok(r.missao.novoRecorde&&lerRecorde(storage).pontos===310,'recorde gravado');
r=jogar(90000);
ok(!r.missao.novoRecorde&&lerRecorde(storage).duracaoMs===40000,'pior tempo nao sobrescreve');
r=jogar(30000);
ok(r.missao.novoRecorde&&lerRecorde(storage).duracaoMs===24000,'melhor tempo vira recorde');
ok(mem.has(RECORDE_KEY),'chave de recorde presente');
console.log(`test-missao-corredor ${n}/${n}`);
