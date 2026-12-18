// Vida da cidade: rotinas praca/mercado/elevador no grafo real.
// Prova: POIs resolvem para nos perto dos marcos, toda perna tem rota,
// NPC anda sem teleporte, chega, fica na atividade (dwell) e segue para
// a proxima parada — ciclo completo de pelo menos 2 paradas por NPC.
import {readFileSync} from 'node:fs';
import {GrafoNPC,NPCGrafo} from '../src/simulation/npcGrafo.js';
import {criarRotinasNPC,RotinaNPC,resolverPoisRotina,poisRotinaDeMarcos} from '../src/simulation/npcRotinas.js';
let ok=0,fail=0;const check=(nome,cond,extra='')=>{cond?ok++:fail++;console.log(cond?'ok':'FALHOU',nome,extra);};
const doc=JSON.parse(readFileSync(new URL('../public/world/pedestrian-runtime.json',import.meta.url),'utf8'));
const graph=new GrafoNPC(doc);
const {pois,rejeitados}=resolverPoisRotina(graph);
check('3 POIs resolvem sem rejeicao',pois.length===3&&rejeitados.length===0,JSON.stringify(pois.map(p=>[p.id,p.node,p.distancia_m])));
check('nos perto dos marcos (<=40 m)',pois.every(p=>p.distancia_m<=40));
const criado=criarRotinasNPC(graph,4);
check('4 rotinas criadas',criado.ok&&criado.rotinas.length===4,criado.motivo??'');
check('papeis variados',new Set(criado.rotinas.map(r=>r.papel)).size===4,criado.rotinas.map(r=>r.papel).join(','));
check('comecam espalhados',new Set(criado.rotinas.map(r=>r.passos[r.indiceInicial].poi)).size>=3,
  criado.rotinas.map(r=>r.passos[r.indiceInicial].poi).join(','));
// Ciclo vivo acelerado: dwell -> anda -> chega -> dwell, 2 chegadas cada.
for(const def of criado.rotinas){
  const rotina=new RotinaNPC(def);const inicio=rotina.comecar();
  const {de,para}=rotina.avancar();
  const npc=new NPCGrafo(graph,{id:def.id,origem:de.node,destino:para.node,speed:1.35,lane:.35});
  let maxStep=0,prev=npc.p.slice(),chegadas=0,atividades=[],passos=0;
  let atual=para;
  while(chegadas<2&&passos<20000){
    const snap=npc.update(0.1,{});
    maxStep=Math.max(maxStep,Math.hypot(npc.p[0]-prev[0],npc.p[2]-prev[2]));prev=npc.p.slice();passos++;
    if(snap.done){
      const passo=rotina.chegou();atividades.push(passo.poi+':'+passo.atividade+':'+passo.dwell_s+'s');chegadas++;
      const prox=rotina.avancar();npc.definirRota(prox.de.node,prox.para.node);atual=prox.para;
    }
  }
  check(`rotina ${def.papel} completa 2 paradas andando`,chegadas===2,`inicio=${inicio.poi} chegadas=${atividades.join(' | ')} passos=${passos}`);
  check(`rotina ${def.papel} sem teleporte`,maxStep<=0.2,`maxStep=${maxStep.toFixed(3)}`);
  check(`rotina ${def.papel} dwell com atividade`,atividades.every(a=>/:.+:[\d.]+s$/.test(a)));
}

// Regressoes varredura trafego/pedestres: quantidade/teto invalidos e
// def vazia nao viram ok silencioso nem crash em undefined.
for(const q of [NaN,0,-1,2.5]){
  const r=criarRotinasNPC(graph,q);
  check('quantidade rotinas invalida recusada '+q,!r.ok&&/quantidade-rotinas-invalida/.test(r.motivo));
}
check('teto POI NaN rejeita nomeado',
  resolverPoisRotina(graph,undefined,NaN).rejeitados.every(r=>/max-distancia-invalida/.test(r.motivo)));
let lancou='';try{new RotinaNPC({papel:'x',passos:[]});}catch(e){lancou=e.message;}
check('RotinaNPC vazia recusa nomeada',/rotina-npc-invalida:passos/.test(lancou));
lancou='';try{new RotinaNPC({papel:'x',passos:[{poi:'a',atividade:'y',dwell_s:5}],indiceInicial:99});}catch(e){lancou=e.message;}
check('RotinaNPC indice fora recusa nomeada',/rotina-npc-invalida:indiceInicial/.test(lancou));
check('marco duplicado nao sobrescreve POI em silencio',
  /poi-duplicado-marcos:praca-cairu/.test(poisRotinaDeMarcos({marcos:[
    {id:'praca-cairu',position:[0,0,0]},{id:'praca-cairu',position:[999,0,999]},
    {id:'mercado-modelo',position:[0,0,0]},{id:'elevador-lacerda',position:[0,0,0]}]}).motivo??''));
check('POI esparso [x,,z] rejeita nomeado (every pulava o buraco, delta_y NaN)',
  resolverPoisRotina(graph,[{id:'x',label:'x',position:[-110,, -103]}])
    .rejeitados[0]?.motivo==='poi-posicao-invalida');
lancou='';try{new RotinaNPC({papel:'x',passos:[
  {poi:'a',atividade:'y',dwell_s:5},,{poi:'b',atividade:'z',dwell_s:5}]});}
catch(e){lancou=e.message;}
check('RotinaNPC passos esparsos recusa nomeada (some pulava o buraco)',
  /rotina-npc-invalida:passos/.test(lancou));
check('marco esparso [x,,z] conta ausente, nao POI com y undefined',
  /poi-ausente-marcos:praca-cairu/.test(poisRotinaDeMarcos({marcos:[
    {id:'praca-cairu',position:[0,,0]},
    {id:'mercado-modelo',position:[0,0,0]},
    {id:'elevador-lacerda',position:[0,0,0]}]}).motivo??''));
const marcosValidos=[
  {id:'praca-cairu',position:[0,0,0]},
  {id:'mercado-modelo',position:[0,0,0]},
  {id:'elevador-lacerda',position:[0,0,0]}];
for(const loaded of ['false',0,1,[],null,false]){
  const r=poisRotinaDeMarcos({loaded,marcos:marcosValidos});
  check('loaded coagido nao vira rotina '+JSON.stringify(loaded),
    r.pois.length===0&&/marcosDoc invalido/.test(r.motivo??''));
}
check('loaded true e documento cru sem loaded seguem aceitos',
  poisRotinaDeMarcos({loaded:true,marcos:marcosValidos}).pois.length===3&&
  poisRotinaDeMarcos({marcos:marcosValidos}).pois.length===3);
check('marco com posicao absurda conta ausente, nao POI a 1e308',
  /poi-ausente-marcos:praca-cairu/.test(poisRotinaDeMarcos({loaded:true,marcos:[
    {id:'praca-cairu',position:[1e308,0,0]},
    ...marcosValidos.slice(1)]}).motivo??''));
check('POI absurdo rejeita nomeado sem distancia Infinity',
  resolverPoisRotina(graph,[{id:'x',label:'x',position:[1e308,0,0]}])
    .rejeitados[0]?.motivo==='poi-posicao-invalida');
console.log(`\n${ok}/${ok+fail} checks`);
process.exit(fail?1:0);
