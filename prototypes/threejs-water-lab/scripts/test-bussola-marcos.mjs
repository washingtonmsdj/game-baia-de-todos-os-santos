import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extrairCorredor} from '../src/minimapaCorredor.js';
import {normalizarAngulo,rumoGraus,pontoCardeal,direcaoRelativa,
  estadoBussola,desenharBussola,criarBussolaMarcos} from '../src/bussolaMarcos.js';
let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',nome);};
const config={status:'terrain_review',spawn:[-16.28,68.359,84.76],junction:[-23.46,66.25,99.9],
  crossing:{id:'slice-crossing-chile',a:[-19.67,66.65,88.43],b:[-12.33,66.68,95.22]},
  routes:[{id:'chile',points:[[-23.46,66.2,99.9],[15.47,69.56,56.79],[89.17,68.42,44.1]]}]};
const rede={status:'terrain_review',junction:config.junction,
  nodes:[{id:'1',position:[-23.46,66.2,99.9]},{id:'2',position:[89.17,68.42,44.1]}],
  edges:[{id:'way-1',from:'1',to:'2'}],
  crossings:[{id:'slice-crossing-chile',points:[config.crossing.a,config.crossing.b]}],
  signals:[{group:'main',position:[-34.57,66.25,106.18]}]};
const corredor=extrairCorredor(config,rede);

ok('rumo e cardeal: 0 norte, pi/2 leste, negativo normaliza',()=>{
  assert.equal(rumoGraus(0),0);assert.equal(pontoCardeal(0),'N');
  assert.equal(Math.round(rumoGraus(Math.PI/2)),90);assert.equal(pontoCardeal(90),'L');
  assert.equal(Math.round(rumoGraus(-Math.PI/2)),270);assert.equal(pontoCardeal(270),'O');
  assert.equal(pontoCardeal(180),'S');assert.equal(pontoCardeal(225),'SO');
  assert.ok(Math.abs(normalizarAngulo(Math.PI*1.5)+Math.PI/2)<1e-9);
  assert.equal(rumoGraus(null),null);assert.equal(pontoCardeal(null),null);
});
ok('direcao relativa em portugues',()=>{
  assert.equal(direcaoRelativa(0),'à frente');
  assert.equal(direcaoRelativa(40),'à frente à direita');
  assert.equal(direcaoRelativa(-90),'à esquerda');
  assert.equal(direcaoRelativa(150),'atrás à direita');
  assert.equal(direcaoRelativa(179),'atrás');
  // Angulo acumulado normaliza como no desenho (350 = -10):
  // marco a frente nao le "atras" no aria. Absurdo alem da regua
  // do rumo nao inventa direcao/cardeal do resto sem precisao.
  assert.equal(direcaoRelativa(350),'à frente');
  assert.equal(direcaoRelativa(-350),'à frente');
  assert.equal(direcaoRelativa(750),'à frente à direita');
  assert.equal(direcaoRelativa(-200),'atrás à direita');
  assert.equal(direcaoRelativa(210),'atrás à esquerda');
  assert.equal(direcaoRelativa(1e308),null);
  assert.equal(pontoCardeal(360+90),'L');
  assert.equal(pontoCardeal(1e308),null);
});
ok('marcos reais do dado com distancia e rumo, sem inventar',()=>{
  const e=estadoBussola(corredor,{jogador:config.spawn,headingRad:0});
  assert.equal(e.enabled,true);assert.equal(e.cardeal,'N');
  assert.deepEqual(e.marcos.map(m=>m.id).sort(),['juncao','sinal-main','spawn']);
  const juncao=e.marcos.find(m=>m.id==='juncao');
  // Juncao fica a sudoeste do spawn: rumo entre 180 e 270, ~16,7 m.
  assert.ok(juncao.rumoGraus>180&&juncao.rumoGraus<270);
  assert.ok(Math.abs(juncao.distanciaM-16.7)<0.6);
  assert.equal(e.maisProximo,'spawn'); // jogador sobre o Inicio
});
ok('janela da faixa: marco atras fica fora e e declarado',()=>{
  const e=estadoBussola(corredor,{jogador:config.spawn,headingRad:0});
  // Olhando para o norte, juncao e sinal (sudoeste) fora da janela de 75.
  assert.ok(e.foraDaVista.includes('juncao')&&e.foraDaVista.includes('sinal-main'));
  assert.ok(e.naVista.includes('spawn'));
  const virado=estadoBussola(corredor,{jogador:config.spawn,headingRad:Math.PI});
  assert.equal(virado.cardeal,'S');
  assert.ok(virado.naVista.includes('juncao'));
  const juncao=virado.marcos.find(m=>m.id==='juncao');
  assert.ok(Math.abs(juncao.relativoGraus)<75&&juncao.xRelativo>=-1&&juncao.xRelativo<=1);
});
ok('sem dado/sem jogador/sem rumo nao finge bussola',()=>{
  assert.equal(estadoBussola(extrairCorredor({},null),{jogador:config.spawn,headingRad:0}).enabled,false);
  assert.match(estadoBussola(corredor,{headingRad:0}).motivo,/sem posição/);
  assert.match(estadoBussola(corredor,{jogador:config.spawn}).motivo,/sem rumo/);
  assert.equal(desenharBussola({},estadoBussola(corredor,{}),360,48),false);
});
ok('desenho rotula cardeais e marcos na vista',()=>{
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},
    stroke(){},arc(){},fill(){},save(){},translate(){},rotate(){},closePath(){},restore(){},
    fillText:t=>textos.push(t)};
  const e=estadoBussola(corredor,{jogador:config.spawn,headingRad:Math.PI});
  assert.equal(desenharBussola(ctx,e,360,48),true);
  assert.ok(textos.includes('S'));
  assert.ok(textos.some(t=>/^Junção \d+m$/.test(t)));
});
ok('componente atualiza dataset/rotulo e alterna visibilidade',()=>{
  const rotulo={textContent:''};
  const el={hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s==='canvas'?null:rotulo};
  const b=criarBussolaMarcos(el,{corredor});
  const e=b.update({jogador:config.spawn,headingRad:Math.PI});
  assert.equal(e.cardeal,'S');assert.equal(el.dataset.cardeal,'S');
  assert.equal(el.dataset.rumo,'180');assert.equal(el.dataset.maisProximo,'spawn');
  assert.match(rotulo.textContent,/rumo 180° S/);
  assert.match(rotulo.textContent,/Início a 0 m/);
  b.toggle();assert.equal(el.hidden,true);assert.equal(b.snapshot().visible,false);
  b.toggle();assert.equal(el.hidden,false);
});
ok('rua atual na bussola: nome do dado ou motivo, sem inventar',()=>{
  const rotulo={textContent:''};
  const el={hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s==='canvas'?null:rotulo};
  const comRua={...corredor,ruaAtual:{nome:'Rua Chile',wayId:'231091547',
    distanciaM:3,fonte:'road-graph-candidato'}};
  const b=criarBussolaMarcos(el,{corredor:comRua});
  const e=b.update({jogador:config.spawn,headingRad:0});
  assert.equal(e.ruaAtual.nome,'Rua Chile');
  assert.equal(el.dataset.ruaAtual,'Rua Chile');
  assert.equal(el.dataset.ruaMotivo,'nomeada');
  assert.match(el.attrs['aria-label'],/rua atual Rua Chile/);
  assert.match(rotulo.textContent,/rua atual Rua Chile/);
  const semRua={...corredor,ruaAtual:{nome:null,motivo:'via-sem-nome-no-dado'}};
  const b2=criarBussolaMarcos(el,{corredor:semRua});
  const e2=b2.update({jogador:config.spawn,headingRad:0});
  assert.equal(e2.ruaAtual.nome,null);
  assert.equal(el.dataset.ruaAtual,'sem-nome');
  assert.equal(el.dataset.ruaMotivo,'via-sem-nome-no-dado');
  assert.match(el.attrs['aria-label'],/sem nome de rua/);
  // Rua publicada malformada no corredor compartilhado nao vira
  // "[object Object]"/"sem nome de rua (undefined)": recalcula e
  // declara o motivo real (sem vias neste corredor).
  for(const ruaRuim of [{nome:{x:1},motivo:{y:2}},'Rua Chile']){
    const b3=criarBussolaMarcos(el,{corredor:{...corredor,ruaAtual:ruaRuim}});
    const e3=b3.update({jogador:config.spawn,headingRad:0});
    assert.equal(e3.ruaAtual.nome,null);
    assert.equal(e3.ruaAtual.motivo,'sem-vias-no-dado');
    assert.equal(el.dataset.ruaAtual,'sem-nome');
    assert.doesNotMatch(el.attrs['aria-label'],/object Object|undefined/);
  }
});
ok('marcador de objetivo (waypoint) na bussola',()=>{
  const objetivo={id:'lacerda',x:config.spawn[0],z:config.spawn[2]-50,label:'Elevador Lacerda'};
  const e=estadoBussola(corredor,{jogador:config.spawn,headingRad:0,objetivo});
  assert.ok(e.objetivo);
  assert.equal(Math.round(e.objetivo.distanciaM),50);
  assert.equal(e.objetivo.naVista,true); // waypoint ao norte, a frente
  assert.equal(e.objetivo.direcao,'à frente');
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},
    lineTo(){},stroke(){},save(){},translate(){},rotate(){},closePath(){},
    fill(){},restore(){},fillText:t=>textos.push(t)};
  assert.equal(desenharBussola(ctx,e,360,48),true);
  assert.ok(textos.some(t=>t.startsWith('Objetivo · 50 m')),
    'rotulo do objetivo desenhado');
  const sem=estadoBussola(corredor,{jogador:config.spawn,headingRad:0});
  assert.equal(sem.objetivo,null);
  // Objetivo valido sem nenhum marco no dado habilita a faixa:
  // exigir marcos escondia o waypoint da missao justamente
  // quando o dado de marcos falhava. Sem marcos e sem objetivo
  // segue desabilitada declarada, e o update nao quebra sem
  // marco mais proximo p/ o rotulo.
  const soObjetivo=estadoBussola({marcos:[],marcosDistantes:[]},
    {jogador:[0,0,0],headingRad:0,objetivo:{id:'mercado',x:0,z:-50}});
  assert.equal(soObjetivo.enabled,true);
  assert.equal(soObjetivo.motivo,null);
  assert.equal(soObjetivo.maisProximo,null);
  assert.equal(soObjetivo.objetivo.distanciaM,50);
  const textosSo=[];const ctxSo={...ctx,fillText:t=>textosSo.push(t)};
  assert.equal(desenharBussola(ctxSo,soObjetivo,360,48),true);
  assert.ok(textosSo.some(t=>t.startsWith('Objetivo · 50 m')),
    'objetivo desenhado sem marcos');
  const semNada=estadoBussola({marcos:[],marcosDistantes:[]},
    {jogador:[0,0,0],headingRad:0});
  assert.equal(semNada.enabled,false);
  assert.equal(semNada.motivo,'sem marcos no dado');
  const bSo=criarBussolaMarcos(null,{corredor:{marcos:[],marcosDistantes:[]}});
  const uSo=bSo.update({jogador:[0,0,0],headingRad:0,
    objetivo:{id:'mercado',x:0,z:-50}});
  assert.equal(uSo.enabled,true);
  assert.equal(uSo.objetivo.distanciaM,50);
});
ok('contrato main/index/css',()=>{
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
  assert.match(index,/id="bussola-marcos"/);assert.match(index,/data-testid="bussola-marcos"/);
  assert.match(css,/#bussola-marcos/);
  assert.match(main,/criarBussolaMarcos/);assert.match(main,/bussola\.update/);
  assert.match(main,/bussola:bussola\.snapshot\(\)/);assert.match(main,/KeyB/);
});
ok('C6 objetivo atras gera seta de borda; distante rebaixado',()=>{
  const c={...corredor,marcosDistantes:[
    {id:'mercado-modelo',label:'Mercado Modelo',
     x:config.spawn[0],z:config.spawn[2]-200}]};
  // Objetivo atras (sul) olhando norte: borda declarada com lado.
  const objetivo={id:'lacerda',x:config.spawn[0]+30,z:config.spawn[2]+80};
  const e=estadoBussola(c,{jogador:config.spawn,headingRad:0,objetivo});
  assert.equal(e.objetivo.naVista,false);
  assert.equal(e.objetivo.borda.lado,'direita');
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},
    lineTo(){},stroke(){},save(){},translate(){},rotate(){},closePath(){},
    fill(){},restore(){},fillText:t=>textos.push(t)};
  assert.equal(desenharBussola(ctx,e,360,48),true);
  assert.ok(textos.some(t=>/^Objetivo · \d+ m$/.test(t)),textos.join('|'));
  // Com objetivo ativo, distante na vista nao mostra distancia reta.
  assert.ok(textos.includes('Mercado Modelo · linha reta'),textos.join('|'));
  assert.ok(!textos.some(t=>/^Mercado Modelo \d+m$/.test(t)));
  const esquerda=estadoBussola(c,{jogador:config.spawn,headingRad:0,
    objetivo:{id:'x',x:config.spawn[0]-30,z:config.spawn[2]+80}});
  assert.equal(esquerda.objetivo.borda.lado,'esquerda');
});
ok('desenho deriva vista/borda do relativo, nao do flag/borda velhos',()=>{
  // Estado montado fora de estadoBussola: objetivo dentro da
  // janela com borda velha desenhava losango E seta duplicados;
  // borda de lado trocado mandava girar p/ o lado errado; dentro
  // com naVista:false sumia da faixa. Vista/lado derivam do
  // relativo normalizado contra a janela (regua do minimapa).
  const desenha=objetivo=>{
    const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},
      moveTo(){},lineTo(){},stroke(){},save(){},translate(){},rotate(){},
      closePath(){},fill(){},restore(){},
      fillText:(t,x)=>textos.push([t,Math.round(x)])};
    assert.equal(desenharBussola(ctx,{enabled:true,rumoGraus:0,
      meiaJanelaGraus:75,maisProximo:null,marcos:[],objetivo},360,48),true);
    return textos.filter(([t])=>t.startsWith('Objetivo'));
  };
  const obj=(relativoGraus,extra={})=>({tipo:'objetivo',label:'Objetivo',
    distanciaM:50,relativoGraus,...extra});
  assert.deepEqual(
    desenha(obj(0,{naVista:true,borda:{lado:'direita',xRelativo:1}})),
    [['Objetivo · 50 m',180]],'dentro nao ganha seta de borda duplicada');
  assert.deepEqual(
    desenha(obj(-170,{naVista:false,borda:{lado:'direita',xRelativo:1}})),
    [['Objetivo · 50 m',22]],'seta no lado do relativo, nao da borda trocada');
  assert.equal(desenha(obj(10,{naVista:false})).length,1,
    'dentro com naVista:false segue na faixa');
  assert.equal(desenha(obj(350,{naVista:false})).length,1,
    'relativo acumulado 350 normaliza p/ dentro da janela');
  assert.deepEqual(
    desenha(obj(170,{naVista:true,borda:null})),
    [['Objetivo · 50 m',338]],'fora sem borda declarada ganha seta derivada');
});
ok('onda7 cardeais aparecem com rumo nao-exato',()=>{
  for(const deg of [1,23,44,137]){
    const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},
      moveTo(){},lineTo(){},stroke(){},save(){},translate(){},rotate(){},
      closePath(){},fill(){},restore(){},fillText:t=>textos.push(t)};
    const e=estadoBussola(corredor,{jogador:config.spawn,
      headingRad:deg*Math.PI/180});
    assert.equal(desenharBussola(ctx,e,360,48),true);
    assert.ok(textos.some(t=>['N','NE','L','SE','S','SO','O','NO'].includes(t)),
      `rumo ${deg}: sem cardeal (${textos.join('|')})`);
  }
});
ok('marco sem label nao vira undefined na faixa',()=>{
  const c={marcos:[{id:'spawn',x:0,z:0},{id:'x',label:{},x:10,z:0}],
    marcosDistantes:[]};
  const e=estadoBussola(c,{jogador:[0,0,10],headingRad:0});
  assert.ok(e.marcos.every(m=>typeof m.label==='string'&&m.label),
    'labels sempre string nao-vazia');
  // Label/id/fonte sem teto (1M de caracteres) ia cru p/ fillText/
  // aria/dataset a cada update: teto SSOT do painel trunca com ….
  const gigante='X'.repeat(1000000);
  const eGigante=estadoBussola({fonte:gigante,marcos:[
    {id:gigante,label:gigante,x:0,z:-10}],marcosDistantes:[]},
    {jogador:[0,0,0],headingRad:0});
  assert.equal(eGigante.marcos[0].id.length,120);
  assert.equal(eGigante.marcos[0].label.length,120);
  assert.equal(eGigante.fonte.length,120);
  assert.equal(eGigante.maisProximo.length,120);
});
ok('lista malformada/id duplicado nao derrubam nem duplicam marco',()=>{
  for(const marcos of [123,'abc',null]){
    const e=estadoBussola({marcos,marcosDistantes:marcos},
      {jogador:[0,0,0],headingRad:0});
    assert.equal(e.enabled,false);assert.equal(e.motivo,'sem marcos no dado');
  }
  const dup=estadoBussola({marcos:[
    {id:'a',label:'A',x:0,z:-10},{id:'a',label:'A2',x:0,z:-20}]},
    {jogador:[0,0,0],headingRad:0});
  assert.deepEqual(dup.marcos.map(m=>m.label),['A'],'primeiro id vence');
  // Primeiro VALIDO vence (regua do minimapa): marco sem
  // coordenada nao ocupa o id do distante valido nem desabilita
  // a bussola declarando "sem marcos no dado".
  const invalidoAntes=estadoBussola({
    marcos:[{id:'mercado',label:'Mercado sem coord'},
      {id:'a',label:'A sem coord',x:NaN,z:0}],
    marcosDistantes:[{id:'mercado',label:'Mercado Modelo',x:0,z:-100},
      {id:'a',label:'A',x:10,z:0}]},
    {jogador:[0,0,0],headingRad:0});
  assert.equal(invalidoAntes.enabled,true);
  assert.deepEqual(invalidoAntes.marcos.map(m=>[m.id,m.label,m.tipo]).sort(),
    [['a','A','distante'],['mercado','Mercado Modelo','distante']].sort(),
    'invalido nao bloqueia o valido de mesmo id');
  // Identidade na regua de validarMarcos (texto aparado): ' y '/'y'
  // sao o mesmo marco, id objeto/numerico nao vira
  // "[object Object]"/"123" em naVista/maisProximo e label com
  // espacos sai aparado; etapaId do objetivo idem.
  const ident=estadoBussola({marcos:[
    {id:' y ',label:'  Y  ',x:0,z:-10},{id:'y',label:'Y2',x:0,z:-20},
    {id:{a:1},label:'Obj',x:5,z:-10},{id:123,x:-5,z:-10},
    {id:'   ',label:'   ',x:2,z:-10}]},
    {jogador:[0,0,0],headingRad:0,objetivo:{id:{y:2},x:0,z:-30}});
  assert.deepEqual(ident.marcos.map(m=>[m.id,m.label]).sort(),
    [['marco','Obj'],['y','Y']].sort(),
    'id/label saneados e duplicado aparado nao duplica');
  const semIdent=estadoBussola({marcos:[{id:'   ',label:'   ',x:0,z:-10}]},
    {jogador:[0,0,0],headingRad:0});
  assert.deepEqual(semIdent.marcos.map(m=>[m.id,m.label]),[['marco','Marco']],
    'sem identidade vira marco generico declarado');
  assert.ok(!ident.naVista.some(id=>/object Object|^\s|\s$/.test(id)),
    ident.naVista.join(','));
  assert.equal(ident.objetivo.etapaId,null,'etapaId objeto nao entra');
  // Lista esparsa: buraco nao e marco nem derruba a bussola
  // (map pula, spread materializa undefined no filtro de ids).
  const esparsa=estadoBussola({marcos:[,{id:'a',label:'A',x:0,z:-10},],
    marcosDistantes:[,,{id:'b',label:'B',x:10,z:0}]},
    {jogador:[0,0,0],headingRad:0});
  assert.equal(esparsa.enabled,true);
  assert.deepEqual(esparsa.marcos.map(m=>m.id).sort(),['a','b']);
  assert.equal(desenharBussola({},dup,NaN,48),false);
  assert.equal(desenharBussola({},{enabled:true,rumoGraus:null,
    meiaJanelaGraus:75,marcos:[]},360,48),false);
});
ok('praca-cairu distante fora da navegacao (C6), como no minimapa',()=>{
  // Corredor montado fora de extrairCorredor: a praca (centro de
  // bbox, nao destino) nao compete com o waypoint na faixa nem
  // vira marco mais proximo; id com espacos nao fura a exclusao.
  const e=estadoBussola({marcos:[{id:'spawn',label:'Início',x:0,z:50}],
    marcosDistantes:[{id:' praca-cairu ',label:'Praça Cairu',x:0,z:0},
      {id:'mercado-modelo',label:'Mercado Modelo',x:0,z:-80}]},
    {jogador:[0,0,10],headingRad:0});
  assert.deepEqual(e.marcos.map(m=>m.id),['spawn','mercado-modelo']);
  assert.equal(e.maisProximo,'spawn');
  assert.ok(!e.naVista.includes('praca-cairu')
    &&!e.foraDaVista.includes('praca-cairu'));
});
ok('update(null)/sem dataset e marco malformado nao derrubam a faixa',()=>{
  const b=criarBussolaMarcos(
    {hidden:false,querySelector:()=>null,setAttribute(){}},{corredor});
  assert.equal(b.update(null).enabled,false,'update(null) degrada declarado');
  assert.equal(estadoBussola(corredor,null).enabled,false);
  // Dataset primitivo truthy lancava na atribuicao: sem dataset.
  const b2=criarBussolaMarcos({hidden:false,dataset:'false',
    querySelector:()=>null,setAttribute(){}},{corredor});
  assert.equal(b2.update({jogador:[0,0,0],headingRad:0}).enabled,true);
  // Elemento/sub-elemento primitivo truthy idem: hidden/textContent/
  // width lancavam no update e 'style' in 'false' ja na criacao;
  // vale sem DOM, snapshot segue.
  assert.equal(criarBussolaMarcos('false',{corredor})
    .update({jogador:[0,0,0],headingRad:0}).enabled,true);
  assert.equal(criarBussolaMarcos({hidden:false,dataset:{},
    querySelector:()=>'false',setAttribute(){}},{corredor})
    .update({jogador:[0,0,0],headingRad:0}).enabled,true);
  // Metodo DOM presente mas nao-funcao idem: querySelector/
  // setAttribute/getContext 'false' passavam no ?. e lancavam
  // TypeError na criacao/update; linha da rua com style primitivo
  // lancava no display. Vale sem sub-elemento/atributo/canvas.
  assert.equal(criarBussolaMarcos({hidden:false,dataset:{},
    querySelector:'false',setAttribute:'false'},{corredor})
    .update({jogador:[0,0,0],headingRad:0}).enabled,true);
  const canvasQuebrado={clientWidth:360,clientHeight:48,width:0,
    height:0,getContext:'false'};
  const linhaQuebrada={style:'false',setAttribute:'false'};
  assert.equal(criarBussolaMarcos({hidden:false,dataset:{},
    setAttribute:'false',
    querySelector:s=>s==='canvas'?canvasQuebrado
      :s.includes('rua')?linhaQuebrada:null},{corredor})
    .update({jogador:[0,0,0],headingRad:0}).enabled,true);
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},
    moveTo(){},lineTo(){},stroke(){},save(){},translate(){},rotate(){},
    closePath(){},fill(){},restore(){},fillText:t=>textos.push(t)};
  assert.equal(desenharBussola(ctx,{enabled:true,rumoGraus:0,
    meiaJanelaGraus:75,maisProximo:'a',marcos:[null,
      {id:'a',label:{},tipo:'circuito',distanciaM:NaN,relativoGraus:0,naVista:true},
      {id:'b',label:'B',tipo:'circuito',distanciaM:12,relativoGraus:0,naVista:true}],
    objetivo:{tipo:'objetivo',distanciaM:NaN,naVista:false,
      borda:{lado:'direita',xRelativo:1}}},360,48),true);
  assert.ok(textos.includes('B 12m'),textos.join('|'));
  assert.ok(!textos.some(t=>/object Object|NaN/.test(t)),textos.join('|'));
});
ok('marco/objetivo com coordenada absurda nao entram na faixa',()=>{
  const e=estadoBussola({marcos:[{id:'a',label:'A',x:0,z:-10},
    {id:'x',label:'X',x:1e308,z:0}]},
    {jogador:[0,0,0],headingRad:0,objetivo:{x:1e308,z:0}});
  assert.deepEqual(e.marcos.map(m=>m.id),['a']);
  assert.equal(e.objetivo,null);
  assert.ok(e.marcos.every(m=>Number.isFinite(m.distanciaM)));
});
ok('rumo absurdo e sem-rumo declarado, nao NaN com tudo a frente',()=>{
  assert.equal(rumoGraus(1e308),null);
  assert.equal(normalizarAngulo(1e308),null);
  const e=estadoBussola(corredor,{jogador:config.spawn,headingRad:1e308});
  assert.equal(e.enabled,false);assert.equal(e.rumoGraus,null);
  assert.match(e.motivo,/sem rumo/);
  assert.ok(e.marcos.every(m=>m.direcao===null&&!m.naVista));
  // Yaw acumulado legitimo segue valendo.
  assert.ok(Number.isFinite(rumoGraus(1000)));
});
ok('desenho com janela/rumo absurdos nao trava a faixa',()=>{
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},
    moveTo(){},lineTo(){},stroke(){},save(){},translate(){},rotate(){},
    closePath(){},fill(){},restore(){},fillText:t=>textos.push(t)};
  // Janela fora da regua do estadoBussola: recusa, sem laco infinito.
  assert.equal(desenharBussola(ctx,{enabled:true,rumoGraus:0,
    meiaJanelaGraus:1e308,marcos:[]},360,48),false);
  assert.equal(desenharBussola(ctx,{enabled:true,rumoGraus:0,
    meiaJanelaGraus:181,marcos:[]},360,48),false);
  // Rumo absurdo normaliza e desenha; marco com relativo fora da
  // janela nao entra mesmo declarando naVista.
  assert.equal(desenharBussola(ctx,{enabled:true,rumoGraus:1e308,
    meiaJanelaGraus:75,maisProximo:'a',marcos:[
      {id:'a',label:'A',tipo:'circuito',distanciaM:12,
        relativoGraus:1e308,naVista:true},
      {id:'b',label:'B',tipo:'circuito',distanciaM:12,
        relativoGraus:0,naVista:true}]},360,48),true);
  assert.ok(textos.includes('B 12m'),textos.join('|'));
  assert.ok(!textos.some(t=>t.startsWith('A ')),textos.join('|'));
  // Janela no teto exato segue desenhando.
  assert.equal(desenharBussola(ctx,{enabled:true,rumoGraus:0,
    meiaJanelaGraus:180,marcos:[]},360,48),true);
});
ok('visivel coagido nao declara painel visivel',()=>{
  // 'false' em string e truthy: Boolean() declarava visible:true
  // com o painel declarado oculto (familia URL/save).
  assert.equal(estadoBussola(corredor,{jogador:config.spawn,headingRad:0,visivel:'false'}).visible,false);
  assert.equal(estadoBussola(corredor,{jogador:config.spawn,headingRad:0,visivel:1}).visible,false);
  assert.equal(estadoBussola(corredor,{jogador:config.spawn,headingRad:0}).visible,true,'omitido segue o padrao visivel');
  assert.equal(estadoBussola(corredor,{jogador:config.spawn,headingRad:0,visivel:true}).visible,true);
});
ok('opcoes null nao derrubam a criacao da bussola',()=>{
  // Desestruturar null lancava TypeError; o padrao declarado e
  // sem marcos = bussola desabilitada, como opcoes omitidas.
  // Opcoes validas seguem montando o corredor real.
  const sem=criarBussolaMarcos(null,null);
  assert.equal(sem.snapshot().enabled,false);
  assert.equal(sem.update(null).enabled,false);
  const com=criarBussolaMarcos(null,{config,rede});
  assert.equal(com.update({jogador:config.spawn,headingRad:0}).enabled,true);
});
ok('desenho nao aceita booleano coagido nem distancia impossivel',()=>{
  // Estado montado fora de estadoBussola: enabled/naVista 'false'
  // (truthy) desenhavam a faixa/marco declarados desligados, e
  // distancia negativa/absurda virava "-5m"/"1e+308 m" no rotulo.
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},
    moveTo(){},lineTo(){},stroke(){},save(){},translate(){},rotate(){},
    closePath(){},fill(){},restore(){},fillText:t=>textos.push(t)};
  assert.equal(desenharBussola(ctx,{enabled:'false',rumoGraus:0,
    meiaJanelaGraus:75,marcos:[]},360,48),false);
  assert.equal(desenharBussola(ctx,{enabled:true,rumoGraus:0,
    meiaJanelaGraus:75,maisProximo:'d',marcos:[
      {id:'a',label:'A',tipo:'circuito',distanciaM:5,relativoGraus:0,naVista:'false'},
      {id:'b',label:'B',tipo:'distante',distanciaM:1e308,relativoGraus:10,naVista:true},
      {id:'d',label:' D ',tipo:'distante',distanciaM:42,relativoGraus:-10,naVista:true}],
    objetivo:'false'},360,48),true);
  assert.ok(textos.includes('D 42m'),textos.join('|'));
  assert.ok(!textos.some(t=>/^-?A |B |1e\+308|linha reta/.test(t)),textos.join('|'));
  // Objetivo objeto sem rumo/distancia desenhavel idem: o losango/
  // seta nao desenhava, mas o distante perdia a distancia p/
  // "linha reta" como se houvesse objetivo ativo (C6 sem waypoint).
  for(const objetivo of [{},{relativoGraus:NaN,distanciaM:10},
    {relativoGraus:0,distanciaM:NaN}]){
    textos.length=0;
    assert.equal(desenharBussola(ctx,{enabled:true,rumoGraus:0,
      meiaJanelaGraus:75,maisProximo:'d',marcos:[
        {id:'d',label:'D',tipo:'distante',distanciaM:42,
         relativoGraus:-10,naVista:true}],objetivo},360,48),true);
    assert.ok(textos.includes('D 42m'),textos.join('|'));
    assert.ok(!textos.some(t=>/linha reta/.test(t)),textos.join('|'));
  }
});
ok('metadado do corredor so vale texto, escopo e vocabulario fechado',()=>{
  // Mesma regua do minimapa: fonte/status objeto ou Symbol iam
  // crus p/ o snapshot da bussola; escopo fora do vocabulario
  // fechado vale o padrao declarado.
  const cru={fonte:Object.create(null),status:{x:1},escopo:Symbol('e'),
    marcos:[{id:'spawn',label:'Inicio',x:0,z:-10}],marcosDistantes:[]};
  const e=estadoBussola(cru,{jogador:[0,0,0],headingRad:0});
  assert.equal(e.enabled,true);
  assert.equal(e.fonte,null);assert.equal(e.status,null);
  assert.equal(e.escopo,'corredor');
  const valido=estadoBussola({...cru,fonte:' rede-autoral ',
    status:' candidate ',escopo:' rede-inteira '},
    {jogador:[0,0,0],headingRad:0});
  assert.equal(valido.fonte,'rede-autoral');
  assert.equal(valido.status,'candidate');
  assert.equal(valido.escopo,'rede-inteira');
});
ok('getter hostil nas opcoes/entrada nao derruba a bussola',()=>{
  const hostil=(campo,extra={})=>({get [campo](){throw new Error('boom');},...extra});
  const e=estadoBussola(corredor,hostil('headingRad',{jogador:config.spawn}));
  assert.equal(e.enabled,false);assert.equal(e.motivo,'sem rumo da câmera');
  assert.equal(estadoBussola(corredor,
    hostil('meiaJanelaGraus',{jogador:config.spawn,headingRad:0})).meiaJanelaGraus,75,
    'janela ilegivel vale o padrao declarado');
  const b=criarBussolaMarcos(null,hostil('corredor',{config,rede}));
  assert.equal(b.update(hostil('jogador',{headingRad:0})).enabled,false);
  assert.equal(b.update({jogador:config.spawn,headingRad:0}).enabled,true,
    'update sao segue exato');
});
ok('getter hostil no dado do corredor nao derruba a bussola',()=>{
  const hostil=(campo,extra={})=>({get [campo](){throw new Error('boom');},...extra});
  const comHostil=(base,campo)=>{const o={...base};
    Object.defineProperty(o,campo,{get(){throw new Error('boom');}});return o;};
  const entrada={jogador:config.spawn,headingRad:0};
  const semMarcos=estadoBussola(comHostil(corredor,'marcos'),entrada);
  assert.equal(semMarcos.enabled,false);
  assert.equal(semMarcos.motivo,'sem marcos no dado');
  const marcoHostil=estadoBussola({...corredor,
    marcos:[hostil('id',{x:0,z:0}),...corredor.marcos]},entrada);
  assert.equal(marcoHostil.enabled,true);
  assert.ok(corredor.marcos.every(m=>
    marcoHostil.marcos.some(x=>x.id===m.id)),
    'vizinhos saos seguem valendo');
  assert.equal(estadoBussola(comHostil(corredor,'fonte'),
    entrada).fonte,null);
  assert.ok(estadoBussola(comHostil(corredor,'vias'),
    entrada).ruaAtual);
});
ok('setter hostil/congelado no DOM nao derruba a bussola',()=>{
  const hostil=campo=>{const el={dataset:{},querySelector:()=>null,
    setAttribute(){}};
    Object.defineProperty(el,campo,
      {set(){throw new Error('boom');},get(){return false;}});return el;};
  const p=criarBussolaMarcos(hostil('hidden'),{config,rede});
  assert.equal(p.update({jogador:config.spawn,headingRad:0}).enabled,true);
  const congelado=criarBussolaMarcos(
    {dataset:Object.freeze({}),querySelector:()=>null,setAttribute(){}},
    {config,rede});
  assert.equal(congelado.update(
    {jogador:config.spawn,headingRad:0}).enabled,true);
  const rotulo={};Object.defineProperty(rotulo,'textContent',
    {set(){throw new Error('boom');}});
  const el={dataset:{},setAttribute(){},
    querySelector:s=>s.includes('rotulo')?rotulo:null};
  const q=criarBussolaMarcos(el,{config,rede});
  assert.equal(q.update({jogador:config.spawn,headingRad:0}).enabled,true);
  assert.ok(el.dataset.cardeal,'campo sao do dataset segue escrito');
});
ok('ctx/estado hostil e canvas hostil nao derrubam desenho/update',()=>{
  const metodos=['setTransform','clearRect','fillRect','beginPath',
    'moveTo','lineTo','stroke','fillText','save','translate','rotate',
    'fill','restore','closePath','arc','setLineDash','strokeRect'];
  const ctxCompleto=()=>Object.fromEntries(metodos.map(m=>[m,()=>{}]));
  const base={enabled:true,rumoGraus:0,meiaJanelaGraus:75,marcos:[],
    maisProximo:null,objetivo:null};
  // Ctx direto incompleto/parcial com estado valido lancava
  // ctx.clearRect is not a function: sem desenho declarado.
  assert.equal(desenharBussola({},base,360,48),false);
  assert.equal(desenharBussola({clearRect(){},fillRect(){}},base,360,48),
    false);
  assert.equal(desenharBussola(ctxCompleto(),base,1e308,48),false);
  assert.equal(desenharBussola(ctxCompleto(),base,360,48),true,
    'caminho valido segue desenhando');
  // Getter hostil no estado derrubava o desenho inteiro; campo
  // ilegivel vale ausente e o sao ao lado segue desenhando.
  assert.equal(desenharBussola(ctxCompleto(),
    {...base,get enabled(){throw new Error('boom');}},360,48),false);
  assert.equal(desenharBussola(ctxCompleto(),
    {...base,get rumoGraus(){throw new Error('boom');}},360,48),false);
  assert.equal(desenharBussola(ctxCompleto(),
    {...base,get marcos(){throw new Error('boom');}},360,48),true);
  assert.equal(desenharBussola(ctxCompleto(),{...base,marcos:[
    {id:'a',label:'A',tipo:'circuito',naVista:true,distanciaM:10,
     get relativoGraus(){throw new Error('boom');}},
    {id:'b',label:'B',tipo:'circuito',naVista:true,distanciaM:10,
     relativoGraus:0,get x(){throw new Error('boom');}}]},360,48),true,
    'marco hostil sai, vizinho sao e chave nao lida nao derrubam');
  // Id sem-prototipo/toString hostil lancava no String(m.id) da cor
  // e derrubava o desenho inteiro: id fora da regua desenha na cor
  // comum e o vizinho sao segue na faixa.
  assert.equal(desenharBussola(ctxCompleto(),{...base,marcos:[
    {id:Object.create(null),label:'A',tipo:'circuito',naVista:true,
     distanciaM:10,relativoGraus:0},
    {id:{toString(){throw new Error('boom');}},label:'B',
     tipo:'circuito',naVista:true,distanciaM:10,relativoGraus:10},
    {id:'sinal-main',label:'Sinal',tipo:'circuito',naVista:true,
     distanciaM:10,relativoGraus:-10}]},360,48),true,
    'id ilegivel nao derruba o desenho nem finge sinal');
  assert.equal(desenharBussola(ctxCompleto(),
    {...base,get objetivo(){throw new Error('boom');}},360,48),true);
  // Canvas hostil no update: clientWidth que lanca, width
  // congelado e dimensao absurda derrubavam o update ou iam crus
  // p/ o backing; vale o padrao declarado 360x48, snapshot igual.
  const comCanvas=canvas=>criarBussolaMarcos(
    {dataset:{},setAttribute(){},
     querySelector:s=>s==='canvas'?canvas:null},{corredor})
    .update({jogador:config.spawn,headingRad:0});
  const hostil={get clientWidth(){throw new Error('boom');},
    clientHeight:48,width:0,height:0,getContext:ctxCompleto};
  assert.equal(comCanvas(hostil).enabled,true);
  assert.equal(hostil.width,360,'clientWidth ilegivel vale o padrao');
  assert.equal(comCanvas(Object.freeze({clientWidth:360,
    clientHeight:48,width:0,height:0,getContext:ctxCompleto}))
    .enabled,true,'width congelado vale sem resize');
  const absurdo={clientWidth:1e308,clientHeight:48,width:0,height:0,
    getContext:ctxCompleto};
  assert.equal(comCanvas(absurdo).enabled,true);
  assert.equal(absurdo.width,360,'dimensao absurda vale o padrao');
  // Ctx completo na checagem, mas metodo que lanca ao ser chamado
  // e setter hostil de fillStyle derrubavam o desenho e o update
  // inteiro (snapshot ja calculado perdido): vale sem desenho
  // (false) e o update devolve o snapshot igual.
  const ctxLanca={...ctxCompleto(),
    fillText(){throw new Error('boom');}};
  assert.equal(desenharBussola(ctxLanca,base,360,48),false,
    'metodo do ctx que lanca vale sem desenho');
  const ctxSetter=ctxCompleto();
  Object.defineProperty(ctxSetter,'fillStyle',
    {set(){throw new Error('boom');}});
  assert.equal(desenharBussola(ctxSetter,base,360,48),false,
    'setter hostil do ctx vale sem desenho');
  assert.equal(comCanvas({clientWidth:360,clientHeight:48,width:0,
    height:0,getContext:()=>ctxLanca}).enabled,true,
    'ctx que lanca no desenho nao derruba o update');
});
ok('posicao do jogador hostil/mutante nao derruba a bussola',()=>{
  // Copia local de xz lia p[0]/p[2] crus: hostil derrubava o
  // estado e mutante validava um ponto e media distancia de outro.
  const hostil=[];Object.defineProperty(hostil,'0',
    {get(){throw new Error('boom');}});
  hostil[1]=0;hostil[2]=0;
  const e=estadoBussola(corredor,{jogador:hostil,headingRad:0});
  assert.equal(e.enabled,false);
  assert.equal(e.motivo,'sem posição do jogador');
  let leituras=0;const mutante=[];
  Object.defineProperty(mutante,'0',
    {get(){leituras++;return leituras===1?config.spawn[0]:99999;}});
  mutante[1]=config.spawn[1];mutante[2]=config.spawn[2];
  assert.equal(estadoBussola(corredor,{jogador:mutante,headingRad:0})
    .enabled,true,'ponto validado e o usado');
  assert.equal(leituras,1,'indice lido uma unica vez');
});
ok('entrada guardada e snapshot sao fotografia, nao referencia viva',()=>{
  // Jogador/objetivo crus guardados: mutar a referencia viva apos
  // o update fazia toggle reaplicar posicao/waypoint de outro
  // instante; retorno/snapshot crus idem, mutacao externa
  // adulterava o estado guardado sem update no meio.
  const c={marcos:[{id:'a',label:'A',x:0,z:-10}],marcosDistantes:[]};
  const b=criarBussolaMarcos(null,{corredor:c});
  const jogador=[0,0,0],objetivo={id:'etapa',x:0,z:-50};
  const e=b.update({jogador,headingRad:0,objetivo});
  assert.equal(e.marcos[0].distanciaM,10);
  assert.equal(e.objetivo.distanciaM,50);
  e.visible=false;e.maisProximo='adulterado';
  e.marcos[0].label='X';e.marcos[0].distanciaM=999;
  e.naVista.push('zzz');e.objetivo.distanciaM=999;
  if(e.ruaAtual)e.ruaAtual.nome='Rua Adulterada';
  const s=b.snapshot();
  assert.equal(s.visible,true);assert.equal(s.maisProximo,'a');
  assert.equal(s.marcos[0].label,'A');assert.equal(s.marcos[0].distanciaM,10);
  assert.deepEqual(s.naVista,['a']);assert.equal(s.objetivo.distanciaM,50);
  assert.notEqual(s.ruaAtual?.nome,'Rua Adulterada');
  s.maisProximo='adulterado';s.marcos[0].distanciaM=999;
  assert.equal(b.snapshot().maisProximo,'a');
  assert.equal(b.snapshot().marcos[0].distanciaM,10);
  jogador[2]=-1000;objetivo.z=1000;
  const t=b.toggle();
  assert.equal(t.visible,false);
  assert.equal(t.marcos[0].distanciaM,10,'toggle nao reaplica jogador mutado');
  assert.equal(t.objetivo.distanciaM,50,'toggle nao reaplica objetivo mutado');
  b.toggle();
  const semObjetivo=b.update({jogador:[0,0,0],headingRad:0});
  assert.equal(semObjetivo.objetivo.distanciaM,50,
    'objetivo omitido mantem a fotografia, nao a referencia viva');
});
console.log(`${n}/${n} testes da bussola verdes`);
