import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extrairCorredor} from '../src/minimapaCorredor.js';
import {extrairEtapas,criarEstadoObjetivo,avancarObjetivo,
  criarObjetivoTutorial,pontosRestauradosDe,proximaMissaoDe,
  RECORDE_CURTA_KEY,RESUMO_KEY}
  from '../src/objetivoTutorial.js';
import {montarSaveMissao,TETO_DURACAO_SAVE_MS,TETO_DISTANCIA_SAVE_M}
  from '../src/saveMissao.js';
let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',nome);};
const config={status:'terrain_review',spawn:[-16.28,68.359,84.76],junction:[-23.46,66.25,99.9],
  crossing:{id:'slice-crossing-chile',a:[-19.67,66.65,88.43],b:[-12.33,66.68,95.22]},
  routes:[{id:'chile',points:[[-23.46,66.2,99.9],[15.47,69.56,56.79]]}]};
const rede={status:'terrain_review',junction:config.junction,
  nodes:[{id:'1',position:config.junction},{id:'2',position:[15.47,69.56,56.79]}],
  edges:[{id:'way-1',from:'1',to:'2'}],
  crossings:[{id:'slice-crossing-chile',points:[config.crossing.a,config.crossing.b]}],
  signals:[{group:'main',position:[-34.57,66.25,106.18]},
           {group:'side',position:[80,68,40]}]};
const corredor=extrairCorredor(config,rede);
const pos=id=>{const m=corredor.marcos.find(m=>m.id===id);return [m.x,m.y??0,m.z];};

ok('etapas so de marcos reais: olhar, juncao, sinal perto, retorno',()=>{
  const {etapas,omitidas,motivo}=extrairEtapas(corredor);
  assert.equal(motivo,null);
  // Sem rota/marcos distantes, descida/entrega/extra omitidas c/ motivo.
  assert.deepEqual(omitidas,['lacerda','mercado','extra-palacio']);
  assert.deepEqual(etapas.map(e=>e.id),['olhar','juncao','sinal','retorno']);
  // Sinal main (perto da juncao) vence o side distante; nada inventado.
  assert.equal(etapas[2].marcoId,'sinal-main');
  assert.equal(etapas[3].marcoId,'spawn');
  assert.ok(etapas.every(e=>!/Lacerda|Cairu|Mercado/.test(e.titulo)));
});
ok('tutorial olhar conclui por giro ou por andar, nao parado',()=>{
  let est=criarEstadoObjetivo(corredor);
  let s=avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:1000});
  assert.equal(s.etapa.id,'olhar');assert.equal(s.indice,1);assert.equal(s.total,4);
  s=avancarObjetivo(est,{jogador:config.spawn,headingRad:0.2,agoraMs:2000});
  assert.equal(s.etapa.id,'olhar'); // giro pequeno nao conclui
  s=avancarObjetivo(est,{jogador:config.spawn,headingRad:0.6,agoraMs:3000});
  assert.equal(s.etapa.id,'juncao');assert.deepEqual(s.concluidas,['olhar']);
  est=criarEstadoObjetivo(corredor);
  avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:0});
  s=avancarObjetivo(est,{jogador:[config.spawn[0]+3.5,0,config.spawn[2]],headingRad:0,agoraMs:1000});
  assert.equal(s.etapa.id,'juncao');
});
ok('ida e volta completa na ordem, distancia/direcao do alvo',()=>{
  const est=criarEstadoObjetivo(corredor);
  avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:0});
  let s=avancarObjetivo(est,{jogador:config.spawn,headingRad:1,agoraMs:100});
  assert.equal(s.etapa.id,'juncao');
  assert.ok(Math.abs(s.distanciaM-16.7)<0.6);assert.ok(s.direcao);
  s=avancarObjetivo(est,{jogador:pos('juncao'),headingRad:1,agoraMs:200});
  assert.equal(s.etapa.id,'sinal');assert.ok(s.distanciaM>5);
  s=avancarObjetivo(est,{jogador:pos('sinal-main'),headingRad:1,agoraMs:300});
  assert.equal(s.etapa.id,'retorno');
  s=avancarObjetivo(est,{jogador:config.spawn,headingRad:1,agoraMs:400});
  assert.equal(s.concluido,true);assert.equal(s.progresso,1);
  assert.deepEqual(s.concluidas,['olhar','juncao','sinal','retorno']);
  assert.equal(s.duracaoMs,400);assert.match(s.dica,/concluídas/);
});
ok('nao pula etapa: estar no sinal nao conclui a juncao',()=>{
  const est=criarEstadoObjetivo(corredor);
  avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:0});
  avancarObjetivo(est,{jogador:config.spawn,headingRad:1,agoraMs:1});
  const s=avancarObjetivo(est,{jogador:pos('sinal-main'),headingRad:1,agoraMs:2});
  assert.equal(s.etapa.id,'juncao');assert.deepEqual(s.concluidas,['olhar']);
});
ok('dica do sinal honesta: sem trafego, aguardando, verde',()=>{
  const est=criarEstadoObjetivo(corredor);
  avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:0});
  avancarObjetivo(est,{jogador:config.spawn,headingRad:1,agoraMs:1});
  let s=avancarObjetivo(est,{jogador:pos('juncao'),headingRad:1,agoraMs:2});
  assert.match(s.dica,/Tráfego pausado/);
  s=avancarObjetivo(est,{jogador:pos('juncao'),headingRad:1,trafego:true,sinalPedestre:false,agoraMs:3});
  assert.match(s.dica,/Aguarde o verde/);
  s=avancarObjetivo(est,{jogador:pos('juncao'),headingRad:1,trafego:true,sinalPedestre:true,agoraMs:4});
  assert.match(s.dica,/Verde de pedestres/);
  // 'false' em string e truthy: trafego desligado nao avalia o
  // sinal e sinal desligado nao vira verde (bonus sem verde real).
  s=avancarObjetivo(est,{jogador:pos('juncao'),headingRad:1,trafego:'false',sinalPedestre:false,agoraMs:5});
  assert.match(s.dica,/Tráfego pausado/);
  s=avancarObjetivo(est,{jogador:pos('juncao'),headingRad:1,trafego:true,sinalPedestre:'false',agoraMs:6});
  assert.match(s.dica,/Aguarde o verde/);
  s=avancarObjetivo(est,{jogador:pos('sinal-main'),headingRad:1,trafego:'false',sinalPedestre:'false',agoraMs:7});
  assert.equal(s.missao.sinalAvaliacao,'nao-avaliado');
});
ok('sem marcos suficientes nao finge objetivo',()=>{
  const vazio=extrairCorredor({},null);
  assert.equal(extrairEtapas(vazio).etapas.length,0);
  const s=avancarObjetivo(criarEstadoObjetivo(vazio),{jogador:config.spawn,headingRad:0});
  assert.equal(s.enabled,false);assert.match(s.motivo,/sem marco/);
  const soInicio=extrairCorredor({spawn:config.spawn},null);
  const r=extrairEtapas(soInicio);
  assert.equal(r.etapas.length,0);assert.deepEqual(r.omitidas,['juncao','sinal','lacerda','mercado','extra-palacio']);
  const semJogador=avancarObjetivo(criarEstadoObjetivo(corredor),{});
  assert.equal(semJogador.enabled,false);assert.match(semJogador.motivo,/sem posição/);
});
ok('teleporte nao conta distancia percorrida',()=>{
  const est=criarEstadoObjetivo(corredor);
  avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:0});
  let s=avancarObjetivo(est,{jogador:[config.spawn[0]+2,0,config.spawn[2]],headingRad:0,agoraMs:1});
  assert.ok(Math.abs(s.distanciaPercorridaM-2)<1e-9);
  s=avancarObjetivo(est,{jogador:[500,0,500],headingRad:0,agoraMs:2});
  assert.ok(Math.abs(s.distanciaPercorridaM-2)<1e-9);
  // Sessao longa satura distancia/duracao nos tetos do save:
  // acima deles o autosave inteiro voltava null e o progresso
  // parava de salvar (mesma regua da saturacao dos eventos).
  const longo=criarEstadoObjetivo(corredor);
  longo.distanciaPercorridaM=TETO_DISTANCIA_SAVE_M-1;
  longo.duracaoAtivaMs=TETO_DURACAO_SAVE_MS-100;
  avancarObjetivo(longo,{jogador:config.spawn,headingRad:0,agoraMs:0});
  const sl=avancarObjetivo(longo,
    {jogador:[config.spawn[0]+5,0,config.spawn[2]],headingRad:0,agoraMs:500});
  assert.equal(sl.distanciaPercorridaM,TETO_DISTANCIA_SAVE_M);
  assert.equal(sl.duracaoMs,TETO_DURACAO_SAVE_MS);
  assert.ok(montarSaveMissao({concluidas:sl.concluidas,
    posicao:config.spawn,headingRad:0,agoraMs:1000,
    duracaoMs:sl.duracaoMs,
    distanciaPercorridaM:sl.distanciaPercorridaM}));
});
ok('componente atualiza painel/dataset, alterna e reseta',()=>{
  const els={titulo:{textContent:''},texto:{textContent:''},dica:{textContent:''},
    barra:{style:{}}};
  const el={hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s.includes('titulo')?els.titulo:s.includes('texto')?els.texto
      :s.includes('dica')?els.dica:els.barra};
  const o=criarObjetivoTutorial(el,{corredor});
  let s=o.update({jogador:config.spawn,headingRad:0,agoraMs:0});
  assert.equal(el.dataset.etapa,'olhar');assert.match(els.texto.textContent,/Olhe ao redor/);
  s=o.update({jogador:config.spawn,headingRad:1,agoraMs:100});
  assert.equal(el.dataset.etapa,'juncao');assert.equal(el.dataset.indice,'2');
  assert.match(els.texto.textContent,/Junção — 17 m/);
  assert.equal(els.barra.style.width,'25%');
  o.toggle();assert.equal(el.hidden,true);assert.equal(o.snapshot().visible,false);
  o.toggle();assert.equal(el.hidden,false);
  s=o.reset();assert.equal(s.etapa.id,'olhar');assert.deepEqual(s.concluidas,[]);
});
ok('relogio invalido nao queima recorde/resumo da conclusao',()=>{
  // agoraMs NaN/texto passava pelo ?? do painel: a missao concluia
  // com duracaoMs null, avaliarRecorde queimava a flag sem gravar
  // e nem um relogio valido depois gravava recorde/resumo.
  // Invalido vale ausente (relogio real do painel, como omitido).
  for(const agoraMs of [NaN,'agora',Infinity]){
    const mem=new Map();
    const storage={getItem:k=>mem.get(k)??null,
      setItem:(k,v)=>mem.set(k,v)};
    const o=criarObjetivoTutorial(null,{corredor,storage});
    let s;
    for(const [jogador,headingRad] of [[config.spawn,0],[config.spawn,1],
      [pos('juncao'),1],[pos('sinal-main'),1],[config.spawn,1]])
      s=o.update({jogador,headingRad,agoraMs});
    assert.equal(s.concluido,true);
    assert.ok(Number.isFinite(s.duracaoMs)&&s.duracaoMs>=0);
    assert.equal(s.missao.novoRecorde,true);
    assert.ok(mem.has(RECORDE_CURTA_KEY),'recorde gravado');
    assert.ok(mem.has(RESUMO_KEY),'resumo gravado');
  }
});
ok('restaurar nao reaplica entrada pre-restore no setVisible/toggle',()=>{
  const o=criarObjetivoTutorial(null,{corredor});
  o.update({jogador:config.spawn,headingRad:0,agoraMs:0});
  o.update({jogador:config.spawn,headingRad:1,agoraMs:100});
  // Ultima entrada com o jogador ja na Juncao (etapa concluida).
  let s=o.update({jogador:pos('juncao'),headingRad:1,agoraMs:200});
  assert.equal(s.etapa.id,'sinal');
  assert.deepEqual(s.concluidas,['olhar','juncao']);
  // Continuar restaura so 'olhar' e teleporta p/ o spawn: alternar
  // a visibilidade antes do proximo update real nao pode concluir
  // a Juncao com a posicao velha da entrada pre-restore.
  s=o.restaurar({concluidas:['olhar'],posicao:config.spawn,
    duracaoMs:0,entregaAtivaMs:null,sinal:null,waypointIndice:0,
    eventos:{batidas:0,quedas:0,vermelhos:0},
    distanciaPercorridaM:0,checkpoint:null},5000);
  assert.equal(s.etapa.id,'juncao');
  s=o.setVisible(false);
  assert.equal(s.etapa.id,'juncao');assert.deepEqual(s.concluidas,['olhar']);
  s=o.toggle();
  assert.equal(s.etapa.id,'juncao');assert.deepEqual(s.concluidas,['olhar']);
  // Update real na Juncao segue concluindo normalmente.
  s=o.update({jogador:pos('juncao'),headingRad:1,agoraMs:5100});
  assert.equal(s.etapa.id,'sinal');
  assert.deepEqual(s.concluidas,['olhar','juncao']);
});
ok('alternar visibilidade nao avanca a missao sem update real',()=>{
  // jogador e a referencia viva player.feet do main (muta no
  // lugar): toggle/setVisible reaplicavam a ultima entrada no
  // avancarObjetivo e concluiam a etapa seguinte — ate avaliando
  // o sinal — fora do frame da missao. Visibilidade so
  // re-renderiza o ultimo snapshot.
  const o=criarObjetivoTutorial(null,{corredor});
  const feet=[...config.spawn];
  o.update({jogador:feet,headingRad:0,agoraMs:0});
  let s=o.update({jogador:feet,headingRad:1,agoraMs:100});
  assert.equal(s.etapa.id,'juncao');
  // Anda ate a Juncao sem update do objetivo (feet muta no lugar).
  feet.splice(0,3,...pos('juncao'));
  s=o.toggle();
  assert.equal(s.visible,false);
  assert.equal(s.etapa.id,'juncao');
  assert.deepEqual(s.concluidas,['olhar']);
  feet.splice(0,3,...pos('sinal-main'));
  s=o.setVisible(true);
  assert.equal(s.visible,true);
  assert.equal(s.etapa.id,'juncao');
  assert.equal(s.missao.sinalAvaliacao,null);
  // Update real na Juncao segue concluindo normalmente.
  feet.splice(0,3,...pos('juncao'));
  s=o.update({jogador:feet,headingRad:1,agoraMs:200});
  assert.equal(s.etapa.id,'sinal');
  assert.deepEqual(s.concluidas,['olhar','juncao']);
});
ok('rua atual malformada no corredor nao vira [object Object] no painel',()=>{
  const els={titulo:{textContent:''},texto:{textContent:''},dica:{textContent:''},
    barra:{style:{}}};
  const el={hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s.includes('titulo')?els.titulo:s.includes('texto')?els.texto
      :s.includes('dica')?els.dica:els.barra};
  const corredorRua={...corredor,ruaAtual:{nome:{x:1},motivo:{y:2}}};
  const o=criarObjetivoTutorial(el,{corredor:corredorRua});
  let s=o.update({jogador:config.spawn,headingRad:0,agoraMs:0});
  assert.equal(s.ruaAtual,null);
  assert.equal(el.dataset.ruaAtual,'sem-nome');
  assert.doesNotMatch(el.attrs['aria-label'],/object Object|undefined/);
  corredorRua.ruaAtual={nome:'  Rua Chile  ',wayId:'231091547',distanciaM:3};
  s=o.update({jogador:config.spawn,headingRad:0,agoraMs:100});
  assert.equal(s.ruaAtual.nome,'Rua Chile');
  assert.equal(el.dataset.ruaAtual,'Rua Chile');
  assert.match(el.attrs['aria-label'],/Rua atual Rua Chile/);
});
const corredorCompleto={marcos:[
  {id:'spawn',label:'Início',x:0,z:0},{id:'juncao',label:'Junção',x:20,z:0},
  {id:'sinal-1',label:'Sinal',x:30,z:0}],
 marcosDistantes:[
  {id:'elevador-lacerda',label:'Elevador Lacerda',x:100,z:0,bbox:[96,104,-4,4]},
  {id:'mercado-modelo',label:'Mercado Modelo',x:200,z:0,bbox:[190,210,-10,10]},
  {id:'praca-cairu',label:'Praça Cairu',x:150,z:50,bbox:[100,200,0,100]},
  {id:'palacio-rio-branco',label:'Palácio Rio Branco',x:0,z:100,bbox:[-10,10,90,110]}]};
const rotaSintetica={schema:'boas/missao-rota-v1',status:'candidate',approved:false,
 trechos:{
  lacerda:{de:'sinal-1',para:'elevador-lacerda',distanciaM:70,
    waypoints:[[30,0,0],[60,0,0],[100,0,0]]},
  mercado:{de:'elevador-lacerda',para:'mercado-modelo',distanciaM:100,
    waypoints:[[100,0,0],[150,0,0],[200,0,0]]},
  retorno:{de:'mercado-modelo',para:'spawn',distanciaM:200,
    waypoints:[[200,0,0],[150,0,0],[100,0,0],[50,0,0],[0,0,0]]}}};
function ateLacerda(){
  const est=criarEstadoObjetivo(corredorCompleto,rotaSintetica);
  let t=0;const passo=(x,z=0,h=1)=>avancarObjetivo(est,
    {jogador:[x,0,z],headingRad:h,agoraMs:t+=100});
  passo(0,0,0);passo(0);passo(20);const s=passo(30);
  return {est,passo,s};
}
ok('missao completa: alvo e waypoint, distancia e de rota',()=>{
  const {passo,s}=ateLacerda();
  assert.equal(s.completa,true);assert.equal(s.total,6);
  assert.equal(s.etapa.id,'lacerda');
  assert.equal(s.etapa.x,30); // waypoint atual, nao o marco (100)
  assert.equal(s.etapa.destinoFinal.label,'Elevador Lacerda');
  assert.ok(Math.abs(s.distanciaM-70)<0.01); // rota: 0+30+40
  let s2=passo(32); // raio do waypoint inicial (30): avanca p/ o 60
  assert.equal(s2.etapa.waypoint.indice,2);assert.equal(s2.etapa.x,60);
  s2=passo(55); // dentro do raio do waypoint 60: resta o fim da rota
  assert.equal(s2.etapa.waypoint.indice,3);
  assert.equal(s2.etapa.waypoint.total,3);
  assert.equal(s2.etapa.x,100); // alvo e o fim da rota, nao linha reta
  assert.equal(s2.distanciaTipo,'rota');
  s2=passo(92); // raio 12 do centro do Lacerda
  assert.equal(s2.etapa.id,'mercado');
});
ok('chegada no Mercado por bbox+margem, sem entrar no centro',()=>{
  const {passo}=ateLacerda();
  passo(100); // conclui lacerda
  passo(105); // raio do waypoint inicial do trecho mercado
  let s=passo(150); // waypoint do trecho mercado
  assert.equal(s.etapa.id,'mercado');
  s=passo(182); // 8 m da borda do bbox (190), 18 m do centro
  assert.equal(s.etapa.id,'retorno');
  assert.deepEqual(s.concluidas,['olhar','juncao','sinal','lacerda','mercado']);
});
ok('fim da rota fora do raio do marco guia e conclui a etapa',()=>{
  // Dado real: fim do trecho lacerda a 14,1 m do centro do marco
  // (raio 12) e penultimo waypoint a 56 m — esgotar os waypoints
  // trocava a guia p/ linha reta ao centro e seguir a rota ate o
  // fim nao concluia a etapa.
  const est=criarEstadoObjetivo(corredorCompleto,{
    ...rotaSintetica,trechos:{...rotaSintetica.trechos,
      lacerda:{de:'sinal-1',para:'elevador-lacerda',distanciaM:56,
        waypoints:[[30,0,0],[60,0,0],[86,0,0]]}}});
  let t=0;const passo=(x,h=1)=>avancarObjetivo(est,
    {jogador:[x,0,0],headingRad:h,agoraMs:t+=100});
  passo(0,0);passo(0);passo(20);passo(30); // entra na etapa lacerda
  let s=passo(32); // waypoint 30 -> 60; rota restante termina no fim
  assert.deepEqual(s.etapa.rotaRestante,[[60,0],[86,0]]);
  s=passo(60); // esgota os waypoints: alvo segue o fim da rota
  assert.equal(s.etapa.id,'lacerda');
  assert.equal(s.etapa.x,86);
  assert.equal(s.distanciaTipo,'rota');
  assert.equal(s.etapa.waypoint.indice,3);
  assert.equal(s.etapa.waypoint.total,3);
  s=passo(86); // fim da rota, a 14 m do centro (fora do raio 12)
  assert.equal(s.etapa.id,'mercado');
  assert.deepEqual(s.concluidas,['olhar','juncao','sinal','lacerda']);
});
ok('anti-travamento: atalho perto de waypoint posterior salta indice',()=>{
  const est=criarEstadoObjetivo(corredorCompleto,{
    ...rotaSintetica,trechos:{...rotaSintetica.trechos,
      lacerda:{de:'sinal-1',para:'elevador-lacerda',distanciaM:260,
        waypoints:[[30,0,0],[85,0,0],[140,0,0],[195,0,0],[140,0,0],[100,0,0]]}}});
  let t=0;const passo=(x,h=1)=>avancarObjetivo(est,
    {jogador:[x,0,0],headingRad:h,agoraMs:t+=100});
  passo(0,0);passo(0);passo(20);passo(30); // entra na etapa lacerda
  const s=passo(190); // >120 do wp atual (30), <60 do posterior (200)
  assert.equal(s.waypointIndice,2);assert.equal(s.etapa.x,140);
});
ok('waypoint vencido pela calcada paralela nao guia p/ tras',()=>{
  // Jogador a 12 m ao lado da rota (fora do raio de 10 m do no):
  // so o raio consumia e a guia apontava p/ tras por >100 m, com
  // o checkpoint preso no inicio do trecho.
  const {est,passo}=ateLacerda();
  passo(32); // consome o waypoint 30, alvo vira o de 60
  let s=passo(55,12); // ainda nao passou do plano do waypoint 60
  assert.equal(s.waypointIndice,1);assert.equal(s.etapa.x,60);
  s=passo(65,25); // passou do plano, mas fora do corredor (25 m)
  assert.equal(s.waypointIndice,1);assert.equal(s.etapa.x,60);
  s=avancarObjetivo(est,{jogador:[65,50,12],headingRad:1,
    agoraMs:10000}); // passou ao lado, mas 50 m acima do nivel
  assert.equal(s.waypointIndice,1);assert.equal(s.etapa.x,60);
  s=passo(65,12); // calcada paralela, ja passou do waypoint 60
  assert.equal(s.waypointIndice,2);
  assert.equal(s.etapa.x,100); // alvo segue p/ o fim da rota
  // Checkpoint na posicao provada do jogador, nao no no da rota.
  assert.deepEqual(s.missao.checkpoint.posicao,[65,0,12]);
  assert.equal(s.missao.checkpoint.waypointIndice,2);
});
ok('contrato main/index/css',()=>{
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
  assert.match(index,/id="objetivo-tutorial"/);
  assert.match(index,/data-testid="objetivo-tutorial"/);
  assert.match(css,/#objetivo-tutorial/);
  assert.match(main,/criarObjetivoTutorial/);assert.match(main,/objetivo\.update/);
  assert.match(main,/objetivo:objetivo\.snapshot\(\)/);assert.match(main,/KeyO/);
  assert.match(main,/carregarRotaMissao/);assert.match(main,/ligarMissao/);
  assert.match(main,/eventos:\{batidas:/);
});
ok('C5 chegada exige nivel: XZ certo no nivel errado nao conclui',()=>{
  const corredorNivel={marcos:[
    {id:'spawn',label:'Início',x:0,y:66,z:0},{id:'juncao',label:'Junção',x:20,y:66,z:0},
    {id:'sinal-1',label:'Sinal',x:30,y:66,z:0}],
   marcosDistantes:[
    {id:'elevador-lacerda',label:'Elevador Lacerda',x:100,y:62,z:0,bbox:[96,104,-4,4]},
    {id:'mercado-modelo',label:'Mercado Modelo',x:200,y:16,z:0,bbox:[190,210,-10,10]}]};
  const rotaNivel={schema:'boas/missao-rota-v1',status:'candidate',approved:false,
   trechos:{
    lacerda:{de:'sinal-1',para:'elevador-lacerda',distanciaM:70,
      waypoints:[[30,66,0],[60,40,0],[95,7,0]]},
    mercado:{de:'elevador-lacerda',para:'mercado-modelo',distanciaM:100,
      waypoints:[[95,7,0],[150,7,0],[195,7,0]]},
    retorno:{de:'mercado-modelo',para:'spawn',distanciaM:200,
      waypoints:[[195,7,0],[150,20,0],[100,40,0],[50,55,0],[0,66,0]]}}};
  const {etapas}=extrairEtapas(corredorNivel,rotaNivel);
  const lac=etapas.find(e=>e.id==='lacerda');
  assert.equal(lac.y,7); // fim da rota alcancavel, nao centro y=62
  assert.equal(lac.toleranciaYM,10);
  const est=criarEstadoObjetivo(corredorNivel,rotaNivel);
  let t=0;const passo=(x,y,h=1)=>avancarObjetivo(est,
    {jogador:[x,y,0],headingRad:h,agoraMs:t+=100});
  passo(0,66,0);passo(0,66);passo(20,66);
  let s=passo(30,66);
  assert.equal(s.etapa.id,'lacerda');assert.equal(s.distanciaTipo,'rota');
  s=passo(32,66); // consome waypoint inicial, alvo vira o de x=60
  assert.equal(s.etapa.x,60);
  // nivelOk e do alvo publicado (waypoint y=40), nao do fim da
  // etapa (y=7): jogador a y=40 esta no nivel do waypoint e lia
  // nivelOk false durante toda a descida.
  assert.equal(s.etapa.y,40);assert.equal(s.etapa.nivelOk,false);
  s=passo(32,40);
  assert.equal(s.etapa.x,60);assert.equal(s.etapa.nivelOk,true);
  s=passo(60,90); // XZ do waypoint, 50 m acima: nao avanca
  assert.equal(s.etapa.x,60);
  s=passo(60,40);
  assert.equal(s.etapa.waypoint.indice,3); // resta o fim da rota (95)
  assert.equal(s.etapa.x,95);
  s=passo(100,57); // XZ do marco, nivel errado: nao conclui
  assert.equal(s.etapa.id,'lacerda');assert.equal(s.etapa.nivelOk,false);
  assert.equal(s.distanciaTipo,'rota');
  s=passo(95,7); // waypoint final da rota, nivel certo: conclui
  assert.equal(s.etapa.id,'mercado');
});
ok('entrada nula e painel sem dataset degradam, nao lancam',()=>{
  // avancarObjetivo(estado,null): update sem jogador declarado.
  const est=criarEstadoObjetivo(corredor);
  const s=avancarObjetivo(est,null);
  assert.equal(s.enabled,false);
  assert.equal(s.motivo,'sem posição do jogador');
  assert.deepEqual(s.concluidas,[]);
  // pontosRestauradosDe nulo/sem etapas: recalculo canonico.
  assert.equal(pontosRestauradosDe(null),0);
  assert.equal(pontosRestauradosDe({etapas:null}),0);
  assert.equal(pontosRestauradosDe({concluidas:['retorno'],etapas:null}),
    250); // retorno canonico 150 + bonus de conclusao 100
  // Painel sem dataset (fake/lab) atualiza sem derrubar.
  const el={querySelector:()=>null,hidden:false,setAttribute(){}};
  const painel=criarObjetivoTutorial(el,{corredor});
  const u=painel.update({jogador:pos('spawn')});
  assert.equal(u.enabled,true);
  assert.equal(el.hidden,false);
  assert.equal(painel.update(null).enabled,false);
  // Dataset primitivo truthy lancava na atribuicao: sem dataset.
  const painel2=criarObjetivoTutorial({querySelector:()=>null,hidden:false,
    dataset:'false',setAttribute(){}},{corredor});
  assert.equal(painel2.update({jogador:pos('spawn')}).enabled,true);
  // Elemento/sub-elemento primitivo truthy idem: hidden/textContent
  // lancavam no update e 'style' in 'false' ja na criacao; sem DOM.
  assert.equal(criarObjetivoTutorial('false',{corredor})
    .update({jogador:pos('spawn')}).enabled,true);
  assert.equal(criarObjetivoTutorial({querySelector:()=>'false',
    hidden:false,dataset:{},setAttribute(){}},{corredor})
    .update({jogador:pos('spawn')}).enabled,true);
  // Metodo DOM presente mas nao-funcao idem: querySelector/
  // setAttribute 'false' passavam no ?. e lancavam TypeError na
  // criacao/update; barra sem style lancava no width e linha da
  // rua com style primitivo no display. Vale sem sub-elemento/
  // atributo/barra, snapshot segue.
  assert.equal(criarObjetivoTutorial({querySelector:'false',
    hidden:false,dataset:{},setAttribute:'false'},{corredor})
    .update({jogador:pos('spawn')}).enabled,true);
  assert.equal(criarObjetivoTutorial({hidden:false,dataset:{},
    setAttribute:'false',
    querySelector:s=>s.includes('barra')?{}
      :s.includes('trilho')?{setAttribute:'false'}
      :s.includes('rua')?{style:'false',setAttribute:'false'}:null},
    {corredor}).update({jogador:pos('spawn')}).enabled,true);
});
ok('bbox gigante/longe do centro nao fabrica chegada no Mercado',()=>{
  // Bbox [-1e308,1e308] fazia distancia a caixa = 0 em qualquer
  // lugar: entrega concluida a 100 m do Mercado. Gate unico do HUD
  // reprova e a chegada volta ao raio declarado (raio-sem-bbox).
  for(const bbox of [[-1e308,1e308,-1e308,1e308],[-10,10,-10,10],
      [190,210,-10,10]]){
    const corredorBbox={...corredorCompleto,marcosDistantes:
      corredorCompleto.marcosDistantes.map(m=>m.id==='mercado-modelo'
        ?{...m,bbox}:m)};
    const mercado=extrairEtapas(corredorBbox,rotaSintetica)
      .etapas.find(e=>e.id==='mercado');
    if(bbox[0]===190){assert.equal(mercado.chegada,'bbox');}
    else{assert.equal(mercado.chegada,'raio-sem-bbox');
      assert.equal(mercado.bbox,null);}
  }
  const corredorGigante={...corredorCompleto,marcosDistantes:
    corredorCompleto.marcosDistantes.map(m=>m.id==='mercado-modelo'
      ?{...m,bbox:[-1e308,1e308,-1e308,1e308]}:m)};
  const est=criarEstadoObjetivo(corredorGigante,rotaSintetica);
  let t=0;const passo=(x,h=1)=>avancarObjetivo(est,
    {jogador:[x,0,0],headingRad:h,agoraMs:t+=100});
  passo(0,0);passo(0);passo(20);passo(30);passo(100);
  assert.equal(passo(100).etapa.id,'mercado'); // longe: nao conclui
  // Marco absurdo fora do gate nao vira etapa/proxima missao.
  assert.equal(proximaMissaoDe({marcosDistantes:
    [{id:'x',label:'X',x:1e308,z:0}]}),null);
  // Identidade com espacos segue a regua de validarMarcos (id/label
  // aparados): spawn/juncao/sinal casam e a missao monta; a Cairu
  // com espacos nao fura a exclusao, o Palacio vira extra-palacio
  // (nao 'missao- palacio-rio-branco ') e id objeto nao vira marco.
  const corredorEspacos={marcos:[
    {id:' spawn ',label:' Início ',x:0,y:60,z:0},
    {id:' juncao ',label:' Junção ',x:10,z:0},
    {id:' sinal-main ',label:' Sinal ',x:20,z:0}],
    marcosDistantes:[{id:' palacio-rio-branco ',label:' Palácio ',x:30,z:0}]};
  const etapasEspacos=extrairEtapas(corredorEspacos).etapas;
  assert.deepEqual(etapasEspacos.map(e=>e.id),
    ['olhar','juncao','sinal','retorno']);
  assert.deepEqual(etapasEspacos.map(e=>e.marcoId),
    [null,'juncao','sinal-main','spawn']);
  assert.equal(etapasEspacos[1].label,'Junção');
  assert.equal(proximaMissaoDe({marcosDistantes:
    [{id:' praca-cairu ',label:'Praça Cairu',x:1,z:2}]}),null);
  const pmEspacos=proximaMissaoDe(corredorEspacos);
  assert.equal(pmEspacos.id,'extra-palacio');
  assert.equal(pmEspacos.marcoId,'palacio-rio-branco');
  assert.equal(pmEspacos.titulo,'Extra opcional: Palácio');
  assert.equal(proximaMissaoDe({marcosDistantes:
    [{id:{x:1},label:'X',x:1,z:2}]}),null);
  // Distante que colide com marco do circuito nao vira proxima
  // missao (mesma regua de extrairCorredor/minimapa/bussola):
  // 'missao-spawn' prometia etapa ja usada, invisivel nos paineis.
  // Circuito sem coordenada nao ocupa o id; duplicado, o primeiro
  // valido vence.
  const corredorColisao={marcos:[
    {id:'spawn',label:'Início',x:0,z:0},
    {id:'juncao',label:'Junção',x:10,z:0},
    {id:'sinal-main',label:'Sinal sem coord'}],
    marcosDistantes:[
      {id:' spawn ',label:'Spawn distante',x:30,z:30},
      {id:'juncao',label:'Junção distante',x:35,z:35},
      {id:'sinal-main',label:'Sinal distante',x:20,z:0},
      {id:'sinal-main',label:'Sinal duplicado',x:99,z:99}]};
  const pmColisao=proximaMissaoDe(corredorColisao);
  assert.equal(pmColisao.marcoId,'sinal-main');
  assert.equal(pmColisao.label,'Sinal distante');
  assert.deepEqual([pmColisao.x,pmColisao.z],[20,0]);
  assert.equal(proximaMissaoDe({marcos:corredorColisao.marcos,
    marcosDistantes:corredorColisao.marcosDistantes.slice(0,2)}),null,
    'so colisao com circuito: nenhuma proxima missao prometida');
});
ok('jogador absurdo nao conclui nem envenena; id herdado nao vira NaN',()=>{
  // Coordenada finita absurda passava no xz local (so finito):
  // giro concluia 'olhar' a 1e308 m, distancia anunciada 1e+308 e
  // checkpoint [1e308,0,0] rejeitava o save inteiro. Mesmo teto
  // SSOT do minimapa/bussola: sem posicao declarada, nada conclui
  // e o update seguinte nasce limpo.
  const est=criarEstadoObjetivo(corredor);
  let s=avancarObjetivo(est,{jogador:[1e308,0,0],headingRad:0,agoraMs:1000});
  assert.equal(s.enabled,false);
  assert.equal(s.motivo,'sem posição do jogador');
  s=avancarObjetivo(est,{jogador:[1e308,0,0],headingRad:1,agoraMs:1100});
  assert.deepEqual(s.concluidas,[]);
  assert.equal(s.missao.checkpoint,null);
  s=avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:1200});
  assert.equal(s.etapa.id,'olhar'); // inicioPos nao envenenado
  assert.deepEqual(s.concluidas,[]);
  // Y finito absurdo e sampler quebrado, nao nivel errado provado:
  // so finito passava e a Juncao nunca concluia (nivelOk false),
  // enquanto sem y/NaN chega por XZ. Fora do teto vale sem y:
  // conclui, nivelOk null e checkpoint usa o y da etapa.
  for(const y of [1e308,-1e308,60000]){
    const estY=criarEstadoObjetivo(corredor);
    avancarObjetivo(estY,{jogador:config.spawn,headingRad:0,agoraMs:0});
    avancarObjetivo(estY,{jogador:config.spawn,headingRad:1,agoraMs:100});
    const juncao=pos('juncao');
    const sY=avancarObjetivo(estY,
      {jogador:[juncao[0],y,juncao[2]],headingRad:1,agoraMs:200});
    assert.equal(sY.etapa.id,'sinal',`y absurdo ${y} nao trava a chegada`);
    assert.equal(sY.etapa.nivelOk,null);
    assert.deepEqual(sY.missao.checkpoint.posicao,juncao);
  }
  // Nivel errado de verdade (dentro do teto) segue bloqueando.
  const estNivel=criarEstadoObjetivo(corredor);
  avancarObjetivo(estNivel,{jogador:config.spawn,headingRad:0,agoraMs:0});
  avancarObjetivo(estNivel,{jogador:config.spawn,headingRad:1,agoraMs:100});
  const juncaoNivel=pos('juncao');
  const sNivel=avancarObjetivo(estNivel,
    {jogador:[juncaoNivel[0],juncaoNivel[1]+60,juncaoNivel[2]],
      headingRad:1,agoraMs:200});
  assert.equal(sNivel.etapa.id,'juncao');
  assert.equal(sNivel.etapa.nivelOk,false);
  // Recalculo: id herdado do prototipo e pontos absurdos nao
  // fabricam NaN/1e308 no cartao do menu.
  for(const id of ['constructor','__proto__','toString'])
    assert.equal(pontosRestauradosDe({concluidas:[id]}),0);
  assert.equal(pontosRestauradosDe({concluidas:['olhar'],
    etapas:[{id:'olhar',pontos:1e308}]}),10);
  // Id coagido (array/objeto com toString) nao paga etapa, etapa
  // null/esparsa na lista nao lanca e pontos fracionarios caem
  // no canonico; valido segue exato.
  assert.equal(pontosRestauradosDe({concluidas:[['retorno']]}),0);
  assert.equal(pontosRestauradosDe(
    {concluidas:[{toString:()=>'retorno'}]}),0);
  assert.equal(pontosRestauradosDe({concluidas:['olhar'],
    etapas:[null,,{id:'olhar',pontos:10}]}),10);
  assert.equal(pontosRestauradosDe({concluidas:['olhar'],
    etapas:[{id:'olhar',pontos:10.5}]}),10);
  // Pontos de etapa acima do canonico (mas abaixo do teto
  // generico antigo) nao fabricam pontos: so o valor que
  // extrairEtapas monta vale, incl. o retorno curto de 100.
  assert.equal(pontosRestauradosDe({concluidas:['olhar'],
    etapas:[{id:'olhar',pontos:999}]}),10);
  assert.equal(pontosRestauradosDe({concluidas:['retorno'],
    etapas:[{id:'retorno',pontos:100000}]}),250);
  assert.equal(pontosRestauradosDe({concluidas:['retorno'],
    etapas:[{id:'retorno',pontos:100}]}),200);
  assert.equal(pontosRestauradosDe({concluidas:['retorno'],
    etapas:[{id:'retorno',pontos:150}]}),250);
  // completa coagida ('false' truthy) nao paga bonus variavel da
  // missao completa no recalculo da curta; true de verdade paga.
  const base={concluidas:['retorno'],
    eventos:{batidas:0,quedas:0,vermelhos:0},sinal:'verde',
    entregaAtivaMs:1000,prazoEntregaMs:60000};
  assert.equal(pontosRestauradosDe({...base,completa:false}),250);
  assert.equal(pontosRestauradosDe({...base,completa:'false'}),250);
  assert.equal(pontosRestauradosDe({...base,completa:true}),525);
});
ok('rumo absurdo nao captura a base do giro nem conclui olhar',()=>{
  const est=criarEstadoObjetivo(extrairCorredor(config,rede));
  let s=avancarObjetivo(est,{jogador:config.spawn,headingRad:1e308,agoraMs:0});
  assert.equal(s.etapa.id,'olhar');assert.equal(est.inicioRumo,null);
  s=avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:100});
  assert.equal(s.etapa.id,'olhar','base captura no primeiro rumo valido');
  s=avancarObjetivo(est,{jogador:config.spawn,headingRad:0.6,agoraMs:200});
  assert.equal(s.etapa.id,'juncao','giro real segue concluindo');
});
ok('visivel coagido nao declara objetivo visivel',()=>{
  const est=criarEstadoObjetivo(extrairCorredor(config,rede));
  assert.equal(avancarObjetivo(est,{jogador:config.spawn,visivel:'false'}).visible,false);
  assert.equal(avancarObjetivo(est,{jogador:config.spawn,visivel:1}).visible,false);
  assert.equal(avancarObjetivo(est,{jogador:config.spawn}).visible,true,'omitido segue o padrao visivel');
});
ok('opcoes null nao derrubam a criacao do objetivo',()=>{
  // Desestruturar null lancava TypeError; o padrao declarado e
  // sem etapas = objetivo desabilitado, como opcoes omitidas.
  // Opcoes validas seguem montando as etapas reais.
  const sem=criarObjetivoTutorial(null,null);
  assert.equal(sem.snapshot().enabled,false);
  assert.equal(sem.update(null).enabled,false);
  const com=criarObjetivoTutorial(null,{config,rede});
  assert.equal(com.update({jogador:config.spawn,headingRad:0}).enabled,true);
});
ok('painel sem etapas declara o motivo, nao lanca no update',()=>{
  // Sem marcos no dado nao ha etapa atual: o estado declara
  // enabled:false + motivo, mas o painel lia etapa.titulo de null
  // e derrubava o update do HUD. Painel escondido, motivo no texto.
  const els={titulo:{textContent:''},texto:{textContent:''},dica:{textContent:''},
    barra:{style:{}}};
  const el={hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s.includes('titulo')?els.titulo:s.includes('texto')?els.texto
      :s.includes('dica')?els.dica:els.barra};
  const o=criarObjetivoTutorial(el,{config:{}});
  const s=o.update({jogador:[0,0,0],headingRad:0,agoraMs:0});
  assert.equal(s.enabled,false);assert.equal(s.etapa,null);
  assert.equal(el.hidden,true);assert.equal(el.dataset.etapa,'sem-objetivo');
  assert.match(els.titulo.textContent,/Objetivo indisponível/);
  assert.match(els.texto.textContent,/sem marco Início no dado/);
  assert.doesNotMatch(el.attrs['aria-label'],/undefined|etapa 1\/0/);
  // So o Início, sem Junção nem Sinal: idem, motivo proprio.
  const o2=criarObjetivoTutorial(el,
    {corredor:{marcos:[{id:'spawn',label:'Início',x:0,z:0}],marcosDistantes:[]}});
  assert.equal(o2.update({jogador:[0,0,0],agoraMs:0}).enabled,false);
  assert.match(els.texto.textContent,/sem Junção nem Sinal no dado/);
});
ok('getter hostil nas opcoes/entrada nao derruba o objetivo',()=>{
  const hostil=(campo,extra={})=>({get [campo](){throw new Error('boom');},...extra});
  const est=criarEstadoObjetivo(corredor);
  assert.equal(avancarObjetivo(est,hostil('jogador',{headingRad:0})).enabled,false);
  const s=avancarObjetivo(est,hostil('trafego',
    {jogador:config.spawn,headingRad:0,agoraMs:0}));
  assert.equal(s.enabled,true,'campo sao ao lado segue valendo');
  const o=criarObjetivoTutorial(null,hostil('corredor',{config,rede}));
  assert.equal(o.update(hostil('jogador',{headingRad:0,agoraMs:0})).enabled,false);
  assert.equal(o.update({jogador:config.spawn,headingRad:0,agoraMs:100}).enabled,true,
    'update sao segue exato');
  // Spread cru da entrada lancava ate em chave que o painel nem le.
  assert.equal(o.update(hostil('lixo',
    {jogador:config.spawn,headingRad:0,agoraMs:200})).enabled,true);
});
ok('getter hostil no dado do corredor nao derruba o objetivo',()=>{
  const hostil=(campo,extra={})=>({get [campo](){throw new Error('boom');},...extra});
  const comHostil=(base,campo)=>{const o={...base};
    Object.defineProperty(o,campo,{get(){throw new Error('boom');}});return o;};
  assert.deepEqual(extrairEtapas(comHostil(corredor,'marcos')).etapas,[]);
  const marcoHostil=extrairEtapas({...corredor,
    marcos:[hostil('id',{x:0,z:0}),...corredor.marcos]});
  assert.ok(marcoHostil.etapas.length>0,'vizinhos saos seguem valendo');
  assert.equal(proximaMissaoDe(comHostil(corredor,'marcosDistantes')),null);
  assert.equal(criarEstadoObjetivo(comHostil(corredor,'marcosDistantes')).etapas.length>0,true);
});
ok('setter hostil/congelado no DOM nao derruba o objetivo',()=>{
  const hostil=campo=>{const el={dataset:{},querySelector:()=>null,
    setAttribute(){}};
    Object.defineProperty(el,campo,
      {set(){throw new Error('boom');},get(){return false;}});return el;};
  const entrada={jogador:config.spawn,headingRad:0,agoraMs:1000};
  const p=criarObjetivoTutorial(hostil('hidden'),{config,rede});
  assert.equal(p.update(entrada).enabled,true);
  const congelado=criarObjetivoTutorial(
    {dataset:Object.freeze({}),querySelector:()=>null,setAttribute(){}},
    {config,rede});
  assert.equal(congelado.update(entrada).enabled,true);
  const texto={};Object.defineProperty(texto,'textContent',
    {set(){throw new Error('boom');}});
  const el={dataset:{},setAttribute(){},
    querySelector:s=>s.includes('texto')?texto:null};
  const q=criarObjetivoTutorial(el,{config,rede});
  assert.equal(q.update(entrada).enabled,true);
  assert.ok(el.dataset.etapa,'campo sao do dataset segue escrito');
});
ok('posicao/altura do jogador hostil/mutante nao derruba o objetivo',()=>{
  // xz local e jogador[1] crus: hostil derrubava o update e
  // mutante validava um ponto/nivel e avancava com outro.
  const hostil=[];Object.defineProperty(hostil,'0',
    {get(){throw new Error('boom');}});
  hostil[1]=0;hostil[2]=0;
  assert.equal(avancarObjetivo(criarEstadoObjetivo(corredor),
    {jogador:hostil,headingRad:0,agoraMs:0}).enabled,false);
  const yHostil=[...config.spawn];
  Object.defineProperty(yHostil,'1',
    {get(){throw new Error('boom');}});
  assert.equal(avancarObjetivo(criarEstadoObjetivo(corredor),
    {jogador:yHostil,headingRad:0,agoraMs:0}).enabled,true,
    'y ilegivel vale sem nivel, XZ sao segue valendo');
  let leituras=0;const mutante=[];
  Object.defineProperty(mutante,'0',
    {get(){leituras++;return leituras===1?config.spawn[0]:99999;}});
  mutante[1]=config.spawn[1];mutante[2]=config.spawn[2];
  assert.equal(avancarObjetivo(criarEstadoObjetivo(corredor),
    {jogador:mutante,headingRad:0,agoraMs:0}).enabled,true,
    'ponto validado e o usado');
  assert.equal(leituras,1,'indice lido uma unica vez');
});
ok('listas revogadas/hostis no recalculo e no restore degradam',()=>{
  // Checagem/.length/find crus: entrada/etapas/concluidas
  // revogadas e evento hostil derrubavam pontosRestauradosDe e
  // o Continuar (fotografarSaveObjetivo) em vez de degradar.
  const rev=v=>{const q=Proxy.revocable(v,{});q.revoke();return q.proxy;};
  assert.equal(pontosRestauradosDe(rev({concluidas:['olhar']})),0);
  assert.equal(pontosRestauradosDe({concluidas:rev(['olhar'])}),0);
  assert.equal(pontosRestauradosDe({concluidas:['olhar'],
    etapas:rev([{id:'olhar',pontos:10}])}),10,'canonico sem etapas');
  assert.equal(pontosRestauradosDe({concluidas:['olhar'],
    etapas:[rev({id:'x'}),{id:'olhar',pontos:10}]}),10,
    'etapa sa ao lado da revogada segue pagando');
  assert.equal(pontosRestauradosDe({concluidas:['olhar'],
    eventos:{get batidas(){throw new Error('boom');},quedas:1}}),-5,
    'evento ilegivel vale ausente, sao ao lado penaliza');
  const o=criarObjetivoTutorial(null,{corredor});
  assert.equal(o.pontosDoSave({concluidas:rev(['olhar'])}),null);
  assert.equal(o.pontosDoSave(rev({concluidas:['olhar']})),null);
  assert.equal(o.restaurar({concluidas:rev(['olhar'])}),null);
  assert.equal(o.pontosDoSave({concluidas:['olhar'],
    eventos:{batidas:0,quedas:0,vermelhos:0}}),10,'save sao exato');
});
console.log(`${n}/${n} testes do objetivo/tutorial verdes`);
