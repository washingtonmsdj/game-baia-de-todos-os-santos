import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extrairCorredor,extrairRedeAutoral,projetar,janelaZoom,estadoMinimapa,desenharMinimapa,criarMinimapaCorredor,recortarSegmento,distanciaDaVia,ruaMaisProxima,ruaAtualValida} from '../src/minimapaCorredor.js';
import {validarMarcos} from '../src/marcosReais.js';
let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',nome);};
const config={status:'terrain_review',spawn:[-16.28,68.359,84.76],junction:[-23.46,66.25,99.9],
  crossing:{id:'slice-crossing-chile',a:[-19.67,66.65,88.43],b:[-12.33,66.68,95.22]},
  routes:[{id:'chile',points:[[-23.46,66.2,99.9],[15.47,69.56,56.79],[89.17,68.42,44.1],[12.55,66.2,131.51],[-23.46,66.2,99.9]]}]};
const rede={status:'terrain_review',junction:config.junction,
  nodes:[{id:'1',position:[-23.46,66.2,99.9]},{id:'2',position:[89.17,68.42,44.1]}],
  edges:[{id:'way-1',from:'1',to:'2'}],
  crossings:[{id:'slice-crossing-chile',points:[config.crossing.a,config.crossing.b]}],
  signals:[{group:'main',position:[-34.57,66.25,106.18]}]};

ok('extrai ruas da rede, travessia e marcos reais',()=>{
  const c=extrairCorredor(config,rede);
  assert.equal(c.fonte,'road-network');assert.equal(c.linhas.length,2);
  assert.deepEqual(c.marcos.map(m=>m.id),['spawn','juncao','sinal-main']);
  assert.ok(c.bounds.minX<-34&&c.bounds.maxX>89);
});
ok('sem rede cai para rotas do slice, sem inventar rua',()=>{
  const c=extrairCorredor(config,null);
  assert.equal(c.fonte,'rotas-do-slice');assert.equal(c.linhas[0].tipo,'rota');
  assert.ok(c.linhas.some(l=>l.tipo==='travessia'));
});
ok('projecao norte para cima: z menor fica acima',()=>{
  const c=extrairCorredor(config,rede);
  const norte=projetar(c.bounds,0,44,180,180),sul=projetar(c.bounds,0,131,180,180);
  assert.ok(norte.y<sul.y);assert.equal(norte.dentro,true);
});
ok('jogador fora do circuito: marcador preso na borda e declarado',()=>{
  const c=extrairCorredor(config,rede);
  const q=projetar(c.bounds,-500,84,180,180);
  assert.equal(q.dentro,false);assert.equal(q.x,10);
  const e=estadoMinimapa(c,{jogador:[-500,70,84],headingRad:1});
  assert.equal(e.jogador.dentro,false);assert.equal(e.status,'terrain_review');
});
ok('sem dado nao finge mapa',()=>{
  const c=extrairCorredor({},null);assert.equal(c.bounds,null);
  assert.equal(estadoMinimapa(c,{}).enabled,false);
  assert.equal(desenharMinimapa({},c,{},180,180),false);
});
ok('desenho usa canvas e rotula marcos/norte',()=>{
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},
    setLineDash(){},arc(){},fill(){},save(){},translate(){},rotate(){},closePath(){},restore(){},
    fillText:t=>textos.push(t)};
  const c=extrairCorredor(config,rede);
  assert.equal(desenharMinimapa(ctx,c,estadoMinimapa(c,{jogador:config.spawn,headingRad:0}),180,180),true);
  assert.ok(textos.includes('Início')&&textos.includes('N ↑'));
});
ok('componente atualiza dataset/rotulo e alterna visibilidade',()=>{
  const rotulo={textContent:''};
  const el={hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s==='canvas'?null:rotulo};
  const m=criarMinimapaCorredor(el,{config,rede});
  const e=m.update({jogador:config.spawn,headingRad:-2.31});
  assert.equal(e.jogador.dentro,true);assert.equal(el.dataset.dentro,'true');
  assert.match(rotulo.textContent,/dentro do circuito/);
  // M cicla geral -> perto (segue jogador) -> oculto -> geral.
  m.toggle();assert.equal(el.hidden,false);assert.equal(m.snapshot().modoZoom,'perto');
  assert.equal(el.dataset.modoZoom,'perto');
  assert.ok(m.snapshot().boundsVisao.maxX-m.snapshot().boundsVisao.minX<=280);
  m.toggle();assert.equal(el.hidden,true);assert.equal(m.snapshot().visible,false);
  m.toggle();assert.equal(el.hidden,false);assert.equal(m.snapshot().modoZoom,'geral');
});
ok('bbox do marco distante propagado validado (missao)',()=>{
  const doc=validarMarcos({schema:'boas/marcos-v1',status:'candidate',approved:false,
    marcos:[{id:'mercado-modelo',label:'Mercado Modelo',position:[200,16,0],
      source:'teste',bbox_xz:[190,210,-10,10]},
     {id:'elevador-lacerda',label:'Elevador Lacerda',position:[100,62,0],
      source:'teste',bbox_xz:[104,96,-4,4]}]});
  assert.equal(doc.loaded,true);
  assert.deepEqual(doc.marcos[0].bbox,[190,210,-10,10]);
  assert.equal(doc.marcos[1].bbox,null); // min>=max: null declarado
  const c=extrairCorredor(config,rede,doc);
  assert.deepEqual(c.marcosDistantes[0].bbox,[190,210,-10,10]);
});
ok('rota restante do objetivo no estado e no desenho',()=>{
  const c=extrairCorredor(config,rede);
  const objetivo={x:-23.46,z:99.9,label:'Elevador Lacerda',
    rotaRestante:[[-23.46,99.9],[15.47,56.79],[89.17,44.1]]};
  const e=estadoMinimapa(c,{jogador:config.spawn,headingRad:0,objetivo});
  assert.equal(e.objetivo.rotaRestante.length,3);
  const dashes=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},
    lineTo(){},stroke(){},setLineDash:d=>dashes.push(d),arc(){},fill(){},
    save(){},translate(){},rotate(){},closePath(){},restore(){},fillText(){}};
  assert.equal(desenharMinimapa(ctx,c,e,180,180),true);
  assert.ok(dashes.some(d=>d.length===2&&d[0]===5),'tracejado da rota desenhado');
});
ok('contrato main/index/css',()=>{
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
  assert.match(index,/id="minimapa-corredor"/);assert.match(index,/data-testid="minimapa-corredor"/);
  assert.match(css,/#minimapa-corredor/);
  assert.match(main,/criarMinimapaCorredor/);assert.match(main,/minimapa\.update/);
  assert.match(main,/minimapa:minimapa\.snapshot\(\)/);assert.match(main,/KeyM/);
});
ok('C3 clip: rota cruzando a janela nao liga bordas opostas',()=>{
  const vista={minX:-140,maxX:140,minZ:-140,maxZ:140};
  assert.deepEqual(recortarSegmento([-500,0],[500,0],vista),[[-140,0],[140,0]]);
  assert.equal(recortarSegmento([-500,-500],[-400,-400],vista),null);
  const c=extrairCorredor(config,rede);
  c.bounds={minX:-1000,maxX:1000,minZ:-1000,maxZ:1000};
  c.marcosDistantes=[{id:'mercado-modelo',label:'Mercado Modelo',x:800,z:0}];
  const objetivo={x:800,z:0,label:'Mercado Modelo',
    rotaRestante:[[0,0],[800,0],[800,800]]};
  const e=estadoMinimapa(c,{jogador:[0,0,0],headingRad:0,modoZoom:'perto',objetivo});
  assert.equal(e.marcosDistantes[0].naVista,false);
  const pts=[],textos=[];let profundidade=0;
  const ctx={clearRect(){},fillRect(){},beginPath(){},
    moveTo(x,y){if(!profundidade)pts.push([x,y]);},
    lineTo(x,y){if(!profundidade)pts.push([x,y]);},stroke(){},setLineDash(){},
    arc(){},fill(){},save(){profundidade++;},translate(){},rotate(){},
    closePath(){},restore(){profundidade--;},strokeRect(){},
    fillText:t=>textos.push(t)};
  assert.equal(desenharMinimapa(ctx,c,e,180,180),true);
  // Nenhum ponto de traco fora do retangulo util (pad 10).
  assert.ok(pts.length&&pts.every(([x,y])=>x>=10&&x<=170&&y>=10&&y<=170),
    JSON.stringify(pts));
  // Marco distante fora da janela aparece na borda; com objetivo
  // ativo perde a distancia reta (C6, igual a bussola) e o objetivo
  // anuncia distancia de rota (800+800), nao a reta ao waypoint.
  assert.ok(textos.includes('Mercado Modelo · linha reta'),textos.join('|'));
  assert.ok(!textos.some(t=>/^Mercado Modelo \d+m$/.test(t)),textos.join('|'));
  assert.equal(e.objetivo.distanciaM,800);
  assert.equal(e.objetivo.distanciaRotaM,1600);
  assert.equal(e.objetivo.distanciaTipo,'rota');
  assert.ok(textos.some(t=>/1600m rota/.test(t)),textos.join('|'));
});
ok('C4 rua atual: histerese nao congela nome errado',()=>{
  const laneA={osm_way_id:1,points:Array.from({length:71},(_,i)=>[i*10,0,0])};
  const laneB={osm_way_id:2,points:Array.from({length:71},(_,i)=>[50,0,-350+i*10])};
  const authoredDoc={streaming:{ativo:true},
    road_network:{lanes:[laneA,laneB]}};
  const el={hidden:false,dataset:{},setAttribute(){},
    querySelector:()=>null};
  const m=criarMinimapaCorredor(el,{config,authoredDoc,
    nomesRuas:{1:'Rua A',2:'Rua B'}});
  assert.equal(distanciaDaVia(m.corredor.vias,'1',50,30),30);
  let e=m.update({jogador:[20,0,2],headingRad:0});
  assert.equal(e.ruaAtual.nome,'Rua A'); // capturada a 2 m
  e=m.update({jogador:[52,0,3],headingRad:0});
  assert.equal(e.ruaAtual.nome,'Rua A'); // esquina: histerese segura
  e=m.update({jogador:[50,0,30],headingRad:0});
  assert.equal(e.ruaAtual.nome,'Rua B'); // 30 m pela B: troca (antes congelava)
});
ok('onda7 canvas acompanha altura; nome nao-string nao vira rotulo',()=>{
  const ctx={setTransform(){},clearRect(){},fillRect(){},beginPath(){},
    stroke(){},moveTo(){},lineTo(){},arc(){},fill(){},save(){},
    translate(){},rotate(){},restore(){},fillText(){},setLineDash(){},
    strokeRect(){},closePath(){}};
  const canvas={clientWidth:180,clientHeight:180,width:0,height:0,
    getContext:()=>ctx};
  const el={hidden:false,dataset:{},setAttribute(){},
    querySelector:s=>s==='canvas'?canvas:null};
  const m=criarMinimapaCorredor(el,{config,rede});
  m.update({jogador:config.spawn,headingRad:0});
  assert.equal(canvas.height,180);
  canvas.clientHeight=90;
  m.update({jogador:config.spawn,headingRad:0});
  assert.equal(canvas.height,90,'backing acompanha so-altura');
  const c={...extrairCorredor(config,rede),
    vias:[{wayId:'1',pontos:[[0,0],[10,0]]}],nomesRuas:{1:{x:1}}};
  const e=estadoMinimapa(c,{jogador:[0,0,0]});
  assert.equal(e.ruaAtual.nome,null);
  assert.equal(e.ruaAtual.motivo,'via-sem-nome-no-dado');
  // Nome do mapa com espacos sai aparado (mesma regua do saneador
  // que bussola/objetivo aplicam a rua publicada no corredor).
  assert.equal(ruaMaisProxima(c.vias,{1:'  Rua A  '},0,0).nome,'Rua A');
  // Rua publicada malformada nao e rua: nome/motivo objeto e rua
  // em string viravam "[object Object]"/"(undefined)" nos paineis.
  assert.equal(ruaAtualValida({nome:{x:1},motivo:{y:2}}),null);
  assert.equal(ruaAtualValida('Rua Chile'),null);
  assert.equal(ruaAtualValida({nome:'  Rua Chile  '}).nome,'Rua Chile');
  assert.equal(ruaAtualValida({nome:null,motivo:'via-sem-nome-no-dado'}).motivo,
    'via-sem-nome-no-dado');
});
ok('marco distante duplicado/label invalido e via NaN nao envenenam HUD',()=>{
  const c=extrairCorredor(config,rede,{loaded:true,marcos:[
    {id:'x',label:{},x:1,z:2},{id:'y',label:'Y',x:3,z:4},
    {id:'y',label:'Y duplicado',x:5,z:6}]});
  assert.deepEqual(c.marcosDistantes.map(m=>m.id),['y'],
    'label nao-string fora; id duplicado primeiro vence');
  // Id so vale texto aparado (regua de validarMarcos): objeto/numero
  // nao entra, ' praca-cairu ' nao fura a exclusao C6 e ' y '/'y'
  // sao o mesmo marco (primeiro vence, label aparado).
  const cId=extrairCorredor(config,rede,{loaded:true,marcos:[
    {id:' praca-cairu ',label:'Praça Cairu',x:1,z:1},
    {id:{x:1},label:'Objeto',x:2,z:2},
    {id:42,label:'Numero',x:3,z:3},
    {id:' y ',label:' Y ',x:4,z:4},
    {id:'y',label:'Y duplicado',x:5,z:5}]});
  assert.deepEqual(cId.marcosDistantes.map(m=>[m.id,m.label]),[['y','Y']],
    'id objeto/numero fora; praca-cairu com espacos segue fora; duplicado aparado nao duplica');
  // Corredor montado fora de extrairCorredor segue a mesma regua no
  // estado/dataset: id objeto nao vira "[object Object]", duplicado
  // aparado nao duplica e ' praca-cairu ' nao fura a exclusao C6.
  const eManual=estadoMinimapa(
    {bounds:{minX:-100,minZ:-100,maxX:100,maxZ:100},
     marcos:[{id:{x:1},label:'A',x:0,z:0},{id:' y ',label:' Y ',x:1,z:1},
       {id:'y',label:'Y2',x:2,z:2},{id:123,label:null,x:3,z:3}],
     marcosDistantes:[{id:{x:1},label:'Lacerda',x:10,z:10},
       {id:' praca-cairu ',label:'Cairu',x:20,z:20},
       {id:' mercado ',label:' Mercado ',x:30,z:30},
       {id:'mercado',label:'M2',x:31,z:31},
       {id:'y',label:'Colide circuito',x:40,z:40}]},
    {jogador:[0,0,0]});
  assert.deepEqual(eManual.marcos,['y'],
    'marco do circuito sem id texto fora; duplicado aparado nao duplica');
  assert.deepEqual(eManual.marcosDistantes.map(m=>[m.id,m.label]),
    [['mercado','Mercado']],
    'distante objeto/cairu/duplicado/colisao fora; valido aparado intacto');
  const cSinal=extrairCorredor({spawn:[0,0,0],signals:[
    {group:{x:1},position:[1,0,1]},
    {group:'  main  ',position:[2,0,2]},
    {group:'main',position:[3,0,3]}]});
  assert.deepEqual(cSinal.marcos.map(m=>[m.id,m.label]),
    [['spawn','Início'],['sinal-sem-grupo','Sinal'],
     ['sinal-main','Sinal main'],['sinal-main-2','Sinal main']],
    'grupo objeto nao vira sinal-[object Object]; grupo aparado e o mesmo grupo');
  const r=ruaMaisProxima(
    [{wayId:'nan',pontos:[[NaN,0],[NaN,10]]},
     {wayId:'ok',pontos:[[1,0],[1,10]]}],{ok:'Rua Boa'},0,5);
  assert.equal(r.nome,'Rua Boa','segmento NaN nao rouba a rua nomeada');
  // Finito absurdo idem: [1e308,0]->[-1e308,0] transbordava o
  // produto interno, a distancia virava NaN e 'perto' envenenado
  // declarava via sem nome NaN em cima da rua nomeada a 5 m.
  const viasAbsurdas=[{wayId:'abs',pontos:[[1e308,0],[-1e308,0]]},
    {wayId:'ok',pontos:[[0,5],[10,5]]}];
  const rAbs=ruaMaisProxima(viasAbsurdas,{abs:'Rua Absurda',ok:'Rua Boa'},0,0);
  assert.equal(rAbs.nome,'Rua Boa','segmento absurdo nao rouba a rua nomeada');
  assert.equal(rAbs.distanciaM,5);
  assert.equal(distanciaDaVia(viasAbsurdas,'abs',0,0),null,
    'distancia de via absurda e null, nao NaN');
  assert.equal(distanciaDaVia(viasAbsurdas,'ok',1e308,0),null,
    'jogador absurdo nao fabrica distancia');
  const e=estadoMinimapa(c,{jogador:[0,0,0],objetivo:{x:10,z:10,label:{}}});
  assert.equal(e.objetivo.label,'Objetivo','label do objetivo saneado');
});
ok('dado malformado degrada declarado, sem derrubar o HUD',()=>{
  assert.deepEqual(extrairCorredor({routes:[{points:'abc'}]},{nodes:123}).marcos,[]);
  assert.deepEqual(extrairRedeAutoral({meshes:[
    {layer:'visual',role:'carriageway'}]}).pontosRede,[],
    'malha sem positions nao derruba a extracao');
  const p=[];for(let i=0;i<100;i++)p.push(i*20,0,i*20);p.push(NaN,0,0);
  const redeNaN=extrairRedeAutoral({meshes:[{layer:'visual',
    role:'carriageway',positions:p,indices:[0,1,99999]}]});
  assert.equal(redeNaN.pontosRede.length,100,'vertice NaN fora do mapa');
  assert.ok(Number.isFinite(redeNaN.boundsRede.maxX));
  assert.deepEqual(redeNaN.segmentosRede,[],'indice fora do intervalo fora');
  const sinais=extrairCorredor({spawn:[0,0,0],signals:[
    {group:'main',position:[10,0,0]},{group:'main',position:[20,0,0]}]});
  assert.deepEqual(sinais.marcos.map(m=>m.id),
    ['spawn','sinal-main','sinal-main-2'],'cabecas do mesmo grupo com id unico');
  // Primario malformado nao suprime fallback valido: junction do
  // config objeto/absurda escondia a Juncao da rede e signals da
  // rede malformado escondia o sinal do config (etapas omitidas
  // com dado bom no outro lado). Valido segue com precedencia e
  // lista vazia da rede segue autoritativa.
  const cfgFallback={spawn:[0,0,0],junction:{x:10},
    signals:[{group:'main',position:[20,0,0]}]};
  assert.deepEqual(extrairCorredor(cfgFallback,
    {junction:[10,0,0],signals:'quebrado'}).marcos.map(m=>m.id),
    ['spawn','juncao','sinal-main'],'fallback valido de juncao/sinal');
  assert.equal(extrairCorredor({...cfgFallback,junction:[1e308,0,0]},
    {junction:[10,0,0]}).marcos.find(m=>m.id==='juncao')?.x,10,
    'junction absurda cai p/ a da rede');
  assert.equal(extrairCorredor({...cfgFallback,junction:[5,0,0]},
    {junction:[10,0,0]}).marcos.find(m=>m.id==='juncao')?.x,5,
    'junction valida do config mantem precedencia');
  assert.deepEqual(extrairCorredor(cfgFallback,
    {junction:[10,0,0],signals:[]}).marcos.map(m=>m.id),
    ['spawn','juncao'],'signals vazio da rede nao ressuscita config');
  // Lista da rede so com cabecas ilegiveis tambem nao suprime o
  // config: era lista, vencia a fonte e nenhuma cabeca entrava —
  // etapa do sinal omitida com sinal valido no outro lado.
  for(const sinais of [[{group:'main',position:[1e308,0,0]}],
    [null,{group:'main'}],[{group:'main',position:'x'}],new Array(2)])
    assert.deepEqual(extrairCorredor(cfgFallback,
      {junction:[10,0,0],signals:sinais}).marcos.map(m=>m.id),
      ['spawn','juncao','sinal-main'],
      'signals da rede sem cabeca valida cai p/ o config');
  assert.deepEqual(extrairCorredor(cfgFallback,
    {junction:[10,0,0],signals:[{group:'rede',position:[30,0,0]}]})
    .marcos.map(m=>m.id),['spawn','juncao','sinal-rede'],
    'signals valido da rede mantem precedencia');
  const redeDup=extrairCorredor({spawn:[0,0,0]},{nodes:[
    {id:1,position:[0,0,0]},{id:'1',position:[40000,0,40000]},
    {id:'2',position:[10,0,0]},{position:[20,0,0]},
    {id:true,position:[30,0,0]},
    {id:'3',position:[NaN,0,0]},{id:'3',position:[20,0,0]}],
    edges:[{id:'ok',from:'1',to:2},{id:'sem-id',to:'2'},
      {id:'bool',from:true,to:'2'},{id:'recuperada',from:'2',to:'3'}]});
  assert.deepEqual(redeDup.linhas,[
    {id:'ok',tipo:'rua',pontos:[[0,0],[10,0]]},
    {id:'recuperada',tipo:'rua',pontos:[[10,0],[20,0]]}],
    'no duplicado nao desloca a rua; sem id/booleano nao conecta');
  assert.equal(redeDup.bounds.maxX,28,'bounds nao esticam ate o duplicado');
  // Id com espacos e o mesmo no (regua wayId/marco): sem aparar, a
  // aresta nao casava e a rua sumia; ' 1 '/'1' duplicados furavam
  // o primeiro-vence e deslocavam a rua p/ a posicao repetida.
  const redeEspacos=extrairCorredor({spawn:[0,0,0]},{nodes:[
    {id:' 1 ',position:[0,0,0]},{id:'1',position:[999,0,999]},
    {id:2,position:[10,0,0]}],
    edges:[{id:'espacos',from:1,to:' 2 '}]});
  assert.deepEqual(redeEspacos.linhas,
    [{id:'espacos',tipo:'rua',pontos:[[0,0],[10,0]]}],
    'id de no/extremo com espacos conecta no primeiro valido');
  assert.equal(ruaMaisProxima([{wayId:'1',pontos:[[1000,0],[1010,0]]}],
    {1:'Rua'},0,0,NaN).motivo,'longe-da-rede','raio NaN nao desliga o limite');
  assert.equal(projetar({minX:100,maxX:0,minZ:0,maxZ:10},50,5,180,180),null);
  assert.equal(janelaZoom({minX:100,maxX:0,minZ:0,maxZ:10},50,5),null);
  // Janela finita absurda volta ao padrao declarado (mesma regua
  // distanciaValida do desenho): estado/aria nao anunciam
  // "zoom perto 1e+308m" com a vista nos bounds inteiros.
  const corredorAmplo={bounds:{minX:-1000,maxX:1000,minZ:-1000,maxZ:1000},
    marcos:[],marcosDistantes:[],linhas:[]};
  for(const janelaM of [1e308,2e6,NaN,0,-5,'280'])
    assert.equal(estadoMinimapa(corredorAmplo,
      {jogador:[0,0,0],modoZoom:'perto',janelaM}).janelaM,280,
      `janela ${janelaM} degrada p/ 280`);
  const perto120=estadoMinimapa(corredorAmplo,
    {jogador:[0,0,0],modoZoom:'perto',janelaM:120});
  assert.equal(perto120.janelaM,120,'janela valida segue exata');
  assert.equal(perto120.boundsVisao.maxX-perto120.boundsVisao.minX,120);
  // Bounds retangulares: eixo menor que a janela nao estende a
  // vista p/ fora do dado (100x1000 virava janela -90..190 em X e
  // objetivo fora da area entrava "na vista" no vazio, em vez de
  // seta de borda). Eixo menor usa os bounds inteiros; o maior
  // segue a janela centrada/encostada no jogador.
  assert.deepEqual(janelaZoom({minX:0,maxX:100,minZ:0,maxZ:1000},50,500,280),
    {minX:0,maxX:100,minZ:360,maxZ:640});
  assert.deepEqual(janelaZoom({minX:0,maxX:1000,minZ:0,maxZ:100},500,50,280),
    {minX:360,maxX:640,minZ:0,maxZ:100});
  const retangular=estadoMinimapa(
    {bounds:{minX:0,maxX:100,minZ:0,maxZ:1000},marcos:[],
      marcosDistantes:[],linhas:[]},
    {jogador:[50,0,500],modoZoom:'perto',
      objetivo:{x:150,z:500,label:'Objetivo'}});
  assert.deepEqual(retangular.boundsVisao,
    {minX:0,maxX:100,minZ:360,maxZ:640});
  assert.equal(retangular.objetivo.naVista,false,
    'objetivo fora dos bounds nao entra na vista pelo eixo curto');
  // Bounds menores que a janela nos dois eixos voltam inteiros
  // (mesma referencia: desenho nao trata como zoom perto).
  const boundsPequenos={minX:0,maxX:100,minZ:0,maxZ:100};
  assert.equal(janelaZoom(boundsPequenos,50,50,280),boundsPequenos);
  const e=estadoMinimapa({bounds:{minX:0,maxX:10,minZ:0,maxZ:10},
    marcos:[null],marcosDistantes:[null],linhas:null},{jogador:[0,0,0]});
  assert.deepEqual(e.marcos,[]);assert.deepEqual(e.marcosDistantes,[]);
  const ctx={clearRect(){},fillRect(){},beginPath(){},stroke(){},moveTo(){},
    lineTo(){},arc(){},fill(){},save(){},translate(){},rotate(){},restore(){},
    fillText(){},setLineDash(){},strokeRect(){},closePath(){}};
  assert.equal(desenharMinimapa(ctx,
    {bounds:{minX:0,maxX:10,minZ:0,maxZ:10},marcos:[null]},
    {boundsVisao:{minX:0,maxX:10,minZ:0,maxZ:10}},180,180),true,
    'sem linhas/marcos validos desenha a planta vazia');
});
ok('update(null)/sem dataset e objetivo malformado nao derrubam nem imprimem lixo',()=>{
  const m=criarMinimapaCorredor(
    {hidden:false,querySelector:()=>null,setAttribute(){}},
    {config,rede});
  assert.equal(m.update(null).jogador,null,'update(null) degrada p/ sem jogador');
  assert.equal(estadoMinimapa(extrairCorredor(config,rede),null).jogador,null);
  // Dataset primitivo truthy lancava na atribuicao: sem dataset.
  const m2=criarMinimapaCorredor({hidden:false,dataset:'false',
    querySelector:()=>null,setAttribute(){}},{config,rede});
  assert.equal(m2.update({jogador:config.spawn,headingRad:0}).enabled,true);
  // Elemento/sub-elemento primitivo truthy idem: hidden/innerHTML/
  // textContent/width lancavam na criacao/update; vale sem DOM.
  assert.equal(criarMinimapaCorredor('false',{config,rede})
    .update({jogador:config.spawn,headingRad:0}).enabled,true);
  assert.equal(criarMinimapaCorredor({hidden:false,dataset:{},
    querySelector:()=>'false',setAttribute(){}},{config,rede})
    .update({jogador:config.spawn,headingRad:0}).enabled,true);
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},
    stroke(){},moveTo(){},lineTo(){},arc(){},fill(){},save(){},
    translate(){},rotate(){},restore(){},setLineDash(){},strokeRect(){},
    closePath(){},fillText:t=>textos.push(t)};
  assert.equal(desenharMinimapa(ctx,
    {bounds:{minX:0,maxX:100,minZ:0,maxZ:100},linhas:[],marcos:[],
     marcosDistantes:[]},
    {boundsVisao:{minX:0,maxX:100,minZ:0,maxZ:100},
     objetivo:{x:50,z:50,label:{},distanciaM:NaN,naVista:true},
     jogador:{x:0,z:0}},180,180),true);
  assert.ok(textos.includes('Objetivo'),textos.join('|'));
  assert.ok(!textos.some(t=>/object Object|NaN/.test(t)),textos.join('|'));
});
ok('coordenada absurda nao envenena bounds nem vira distancia 1e+308',()=>{
  const c=extrairCorredor({spawn:[0,0,0],routes:[{id:'r',
    points:[[0,0,0],[100,0,0],[1e308,0,0]]}]},null,
    {loaded:true,marcos:[{id:'x',label:'X',x:1e308,z:0},
      {id:'y',label:'Y',x:50,z:-50}]});
  assert.deepEqual(c.bounds,{minX:-8,maxX:108,minZ:-8,maxZ:8});
  assert.deepEqual(c.marcosDistantes.map(m=>m.id),['y']);
  const e=estadoMinimapa(c,{jogador:[0,0,0],
    objetivo:{x:1e308,z:0,rotaRestante:[[1e308,0],[10,0]]}});
  assert.equal(e.objetivo,null,'objetivo absurdo nao entra');
  assert.equal(estadoMinimapa({bounds:{minX:0,maxX:1e308,minZ:0,maxZ:10}},
    {jogador:[0,0,0]}).enabled,false,'bounds absurdos nao habilitam');
});
ok('rumo absurdo nao entra no snapshot do jogador',()=>{
  const c=extrairCorredor(config,rede);
  assert.equal(estadoMinimapa(c,{jogador:config.spawn,headingRad:1e308})
    .jogador.headingRad,null);
  assert.equal(estadoMinimapa(c,{jogador:config.spawn,headingRad:1000})
    .jogador.headingRad,1000,'yaw acumulado legitimo segue');
});
ok('celula de 14 m nao colide com rede alem de ~7,2 km',()=>{
  // Chave numerica antiga: (14336,0) e (0,14) caiam na mesma
  // celula e o segundo ponto sumia do mapa nos dois ramos.
  const pts=[];for(let i=0;i<60;i++)pts.push([i*20,0,i*20]);
  pts.push([14336,0,0],[0,0,14]);
  const tem=(r,x,z)=>r.pontosRede.some(p=>p[0]===x&&p[1]===z);
  const streaming=extrairRedeAutoral({streaming:{ativo:true},
    road_network:{lanes:[{osm_way_id:1,points:pts}]}});
  assert.ok(tem(streaming,14336,0)&&tem(streaming,0,14),
    'streaming mantem os dois pontos distantes');
  const malha=extrairRedeAutoral({meshes:[{layer:'visual',
    role:'carriageway',positions:pts.flat(),indices:[60,61,0]}]});
  assert.ok(tem(malha,14336,0)&&tem(malha,0,14),
    'malhas mantem os dois pontos distantes');
});
ok('via do streaming mantem o fim real da lane',()=>{
  // Fim a 3 m do ultimo ponto simplificado (<6 m): o ramo streaming
  // encurtava a via e a distancia ao fim real saia 3 m, nao 0 —
  // nome da rua/histerese errados no fim da lane sob streaming.
  const pts=[];for(let i=0;i<60;i++)pts.push([i*10,0,(i%2)*10]);
  pts.push([593,0,10]);
  const r=extrairRedeAutoral({streaming:{ativo:true},
    road_network:{lanes:[{osm_way_id:7,points:pts}]}});
  assert.deepEqual(r.vias[0].pontos.at(-1),[593,10],
    'ultimo ponto da via e o fim real da lane');
  assert.equal(distanciaDaVia(r.vias,'7',593,10),0);
});
ok('rota grande nao estoura a pilha nos bounds do corredor',()=>{
  // Math.min(...pontos) com centenas de milhares de pontos lancava
  // RangeError e derrubava minimapa/bussola/objetivo na criacao.
  const pts=[];
  for(let i=0;i<200000;i++)pts.push([i%1000,0,i%500]);
  const c=extrairCorredor({spawn:[0,0,0],
    routes:[{id:'grande',points:pts}]},null);
  assert.deepEqual(c.bounds,{minX:-8,maxX:1007,minZ:-8,maxZ:507});
});
ok('sem posicao do jogador aria nao inventa distancia do objetivo',()=>{
  const rotulo={textContent:''};
  const el={hidden:false,dataset:{},attrs:{},
    setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s==='canvas'?null:rotulo};
  const m=criarMinimapaCorredor(el,{config,rede});
  const e=m.update({jogador:null,
    objetivo:{x:50,z:50,label:'Mercado Modelo'}});
  assert.equal(e.objetivo.distanciaM,null);
  assert.equal(e.objetivo.distanciaRotaM,null);
  assert.match(el.attrs['aria-label'],/sem posição do jogador/);
  assert.match(el.attrs['aria-label'],/objetivo Mercado Modelo/);
  assert.doesNotMatch(el.attrs['aria-label'],/a 0m/);
  assert.equal(rotulo.textContent,el.attrs['aria-label']);
  // Com posicao, a distancia real segue anunciada.
  m.update({jogador:[0,0,0]});
  assert.match(el.attrs['aria-label'],/objetivo Mercado Modelo a 71m/);
});
ok('ponto ilegivel quebra a polilinha, sem ponte inventada',()=>{
  // Filtrar o ponto invalido ligava os vizinhos: rota desenhada
  // atravessando a lacuna e nome de rua a distancia 0 no meio dela.
  const c=extrairCorredor({routes:[{id:'r',points:
    [[0,0,0],[100,0,0],[1e308,0,0],[100,0,100],[0,0,100]]}]},null);
  assert.deepEqual(c.linhas.map(l=>l.pontos),
    [[[0,0],[100,0]],[[100,100],[0,100]]],
    'rota vira dois trechos, sem segmento pela lacuna');
  const lanes=[{osm_way_id:7,points:
    [[0,0,0],[100,0,0],['x',0,0],[100,0,100],[0,0,100]]}];
  for(let i=0;i<60;i++)lanes.push({osm_way_id:100+i,
    points:[[i*20,0,300],[i*20+10,0,300]]});
  const r=extrairRedeAutoral({streaming:{ativo:true},
    road_network:{lanes}});
  assert.ok(!r.segmentosRede.some(s=>s[0][0]===100&&s[1][0]===100),
    'segmento da ponte inventada fora da rede');
  assert.notEqual(ruaMaisProxima(r.vias,{7:'Rua Ponte'},100,50).nome,
    'Rua Ponte','meio da lacuna nao e a rua');
  assert.equal(distanciaDaVia(r.vias,'7',100,0),0,
    'trecho valido segue nomeavel/medivel');
  // Rota restante do objetivo com waypoint ilegivel: nao soma
  // atravessando a lacuna, cai p/ linha-reta declarada.
  const e=estadoMinimapa(c,{jogador:[0,0,0],objetivo:{x:100,z:100,
    label:'Destino',rotaRestante:[[100,0],[NaN,50],[100,100]]}});
  assert.equal(e.objetivo.rotaRestante,null);
  assert.equal(e.objetivo.distanciaTipo,'linha-reta');
  assert.equal(e.objetivo.distanciaRotaM,null);
  // Buraco na lista (array esparso) idem: every() pulava, a rota
  // aprovava e a soma lancava TypeError no waypoint faltando.
  const esparsa=estadoMinimapa(c,{jogador:[0,0,0],objetivo:{x:100,z:100,
    label:'Destino',rotaRestante:[[100,0],,[100,100]]}});
  assert.equal(esparsa.objetivo.rotaRestante,null);
  assert.equal(esparsa.objetivo.distanciaTipo,'linha-reta');
  assert.equal(esparsa.objetivo.distanciaRotaM,null);
  // Rota zig-zag cuja soma passa do teto exibivel do HUD
  // (DISTANCIA_MAX_M, a regua do desenho): estado/aria nao
  // anunciam distancia de rota impossivel divergindo do desenho,
  // que ja caia na reta. No teto exato segue rota declarada.
  const zigzag=n=>Array.from({length:n},
    (_,i)=>[i%2?-50000:50000,0]);
  const noTeto=estadoMinimapa(c,{jogador:[50000,0,0],objetivo:{x:50000,z:0,
    label:'Destino',rotaRestante:zigzag(11)}});
  assert.equal(noTeto.objetivo.distanciaRotaM,1000000);
  assert.equal(noTeto.objetivo.distanciaTipo,'rota');
  const absurda=estadoMinimapa(c,{jogador:[50000,0,0],objetivo:{x:50000,z:0,
    label:'Destino',rotaRestante:zigzag(12)}});
  assert.equal(absurda.objetivo.distanciaRotaM,null);
  assert.equal(absurda.objetivo.distanciaTipo,'linha-reta');
  assert.equal(absurda.objetivo.distanciaM,0);
});
ok('vista geral com pontosRede desenha sem TDZ e absurdo nao vira ponto',()=>{
  const retangulos=[];
  const ctx={clearRect(){},fillRect:(x,y,w,h)=>retangulos.push([x,y,w,h]),
    beginPath(){},stroke(){},moveTo(){},lineTo(){},arc(){},fill(){},
    save(){},translate(){},rotate(){},restore(){},fillText(){},
    setLineDash(){},strokeRect(){},closePath(){}};
  const corredor={bounds:{minX:-100,maxX:100,minZ:-100,maxZ:100},
    linhas:[{tipo:'rua',pontos:[[1e308,0],[-1e308,0]]}],
    pontosRede:[[0,0],[50,50],[1e308,0]],marcos:[],marcosDistantes:[]};
  assert.equal(desenharMinimapa(ctx,corredor,{modoZoom:'geral'},200,200),true,
    'geral com rede autoral nao lanca ReferenceError');
  // Fundo + 2 pontos validos; o absurdo nao entra preso na borda.
  assert.equal(retangulos.length,3,JSON.stringify(retangulos));
});
ok('visivel coagido nao declara minimapa visivel',()=>{
  assert.equal(estadoMinimapa(extrairCorredor(config,rede),{jogador:config.spawn,visivel:'false'}).visible,false);
  assert.equal(estadoMinimapa(extrairCorredor(config,rede),{jogador:config.spawn,visivel:[]}).visible,false);
  assert.equal(estadoMinimapa(extrairCorredor(config,rede),{jogador:config.spawn}).visible,true,'omitido segue o padrao visivel');
});
ok('streaming coagido nao troca a fonte nem esvazia o minimapa',()=>{
  const pos=[];for(let i=0;i<60;i++)pos.push(i*20,0,i*20);
  const doc={road_network:{lanes:[{osm_way_id:1,
      points:[[0,0,0],[10,0,0]]}]},
    meshes:[{layer:'visual',role:'carriageway',positions:pos,indices:[]}]};
  for(const ativo of ['false',1,[]]){
    const r=extrairRedeAutoral({...doc,streaming:{ativo}});
    assert.equal(r.fonteRede,'malhas-visuais',
      `ativo ${JSON.stringify(ativo)} nao declara streaming`);
    assert.equal(r.pontosRede.length,60,'malhas completas seguem no mapa');
  }
  const streaming=extrairRedeAutoral({...doc,streaming:{ativo:true}});
  assert.equal(streaming.fonteRede,'road_network-global-residente',
    'streaming de verdade segue saindo do global residente');
  assert.equal(streaming.pontosRede.length,0,
    'lane curta sob streaming nao finge rede completa');
});
// Carga dos nomes fora do boot: ok coagido de um 404 nao carrega o
// mapa do corpo do erro, e fetch que lanca sincrono/devolve
// nao-promise/nao-funcao nao derruba a criacao do minimapa — cai no
// motivo declarado, sem nome fingido. Valido segue carregando.
{
  const lane={osm_way_id:1,points:Array.from({length:71},(_,i)=>[i*10,0,0])};
  const authoredDoc={streaming:{ativo:true},road_network:{lanes:[lane]}};
  const elNovo=()=>({hidden:false,dataset:{},setAttribute(){},
    querySelector:()=>null});
  const esperar=()=>new Promise(r=>setTimeout(r,10));
  const m404=criarMinimapaCorredor(elNovo(),{config,authoredDoc,
    fetchFn:async()=>({ok:'false',status:404,
      json:async()=>({nomes:{1:'Rua do Erro'}})})});
  await esperar();
  assert.equal(m404.corredor.nomesRuas,null,'404 com ok coagido nao carrega nomes');
  assert.match(m404.corredor.ruaFonte,/^falhou:HTTP 404/);
  assert.equal(m404.update({jogador:[20,0,2],headingRad:0}).ruaAtual.nome,null);
  for(const fetchFn of [()=>{throw new Error('boom');},()=>null,'false']){
    const m=criarMinimapaCorredor(elNovo(),{config,authoredDoc,fetchFn});
    await esperar();
    assert.equal(m.corredor.nomesRuas,null,'fetch quebrado nao inventa nomes');
    assert.match(m.corredor.ruaFonte,/^(falhou:|sem-fetch)/,
      `motivo declarado: ${m.corredor.ruaFonte}`);
  }
  // Valor lancado ilegivel nao vira rejeicao nao tratada com a fonte
  // presa em 'carregando': motivo generico declarado (regua do boot).
  const mIlegivel=criarMinimapaCorredor(elNovo(),{config,authoredDoc,
    fetchFn:async()=>{throw Object.create(null);}});
  await esperar();
  assert.equal(mIlegivel.corredor.nomesRuas,null);
  assert.match(mIlegivel.corredor.ruaFonte,/^falhou:erro sem mensagem/);
  const mOk=criarMinimapaCorredor(elNovo(),{config,authoredDoc,
    fetchFn:async()=>({ok:true,status:200,
      json:async()=>({schema:{},status:{},nomes:{1:'Rua Boa'}})})});
  await esperar();
  assert.equal(mOk.corredor.ruaFonte,'ruas-nomes:candidate',
    'schema/status nao-texto nao viram [object Object] na fonte');
  assert.equal(mOk.update({jogador:[20,0,2],headingRad:0}).ruaAtual.nome,'Rua Boa',
    'mapa valido segue carregando e nomeando');
  // Mapa injetado malformado nao e mapa: string/numero/array (ou
  // {nomes:malformado}) viravam 'mapa-injetado', bloqueavam o fetch
  // e o nome nunca chegava. Fora da regua, a carga real acontece;
  // injecao valida segue sem buscar.
  for(const nomesRuas of ['lixo',123,['Rua A'],{nomes:'lixo'},{nomes:['Rua A']}]){
    const m=criarMinimapaCorredor(elNovo(),{config,authoredDoc,nomesRuas,
      fetchFn:async()=>({ok:true,status:200,
        json:async()=>({nomes:{1:'Rua Boa'}})})});
    await esperar();
    assert.equal(m.update({jogador:[20,0,2],headingRad:0}).ruaAtual.nome,
      'Rua Boa',`injecao malformada nao bloqueia a carga: ${JSON.stringify(nomesRuas)}`);
  }
  let buscou=false;
  const mInjetado=criarMinimapaCorredor(elNovo(),{config,authoredDoc,
    nomesRuas:{1:'Rua Injetada'},
    fetchFn:async()=>{buscou=true;throw new Error('nao devia buscar');}});
  await esperar();
  assert.equal(buscou,false,'mapa injetado valido nao busca');
  assert.equal(mInjetado.corredor.ruaFonte,'mapa-injetado');
  assert.equal(mInjetado.update({jogador:[20,0,2],headingRad:0}).ruaAtual.nome,
    'Rua Injetada');
  assert.equal(ruaMaisProxima([{wayId:'0',pontos:[[0,0],[10,0]]}],
    ['Rua Zero'],0,0).motivo,'nomes-carregando',
    'array nao e mapa de nomes (wayId 0 nao casa com indice)');
  n++;console.log('ok carga de nomes: ok estrito e fetch quebrado nao derrubam o minimapa');
}
ok('opcoes null nao derrubam a criacao do minimapa',()=>{
  // Desestruturar null lancava TypeError; o padrao declarado e
  // sem dado = mapa desabilitado, como opcoes omitidas. Opcoes
  // validas seguem montando o corredor real.
  const sem=criarMinimapaCorredor(null,null);
  assert.equal(sem.snapshot().enabled,false);
  assert.equal(sem.update(null).enabled,false);
  const com=criarMinimapaCorredor(null,{config,rede});
  assert.equal(com.snapshot().enabled,true);
});
ok('desenho nao aceita objetivo coagido nem distancia impossivel',()=>{
  // Estado montado fora de estadoMinimapa: objetivo 'false'
  // (truthy) rebaixava o distante p/ "linha reta", jogador absurdo
  // gerava distancia 1e+308 e rota absurda/negativa virava rotulo.
  const textos=[],arcos=[],translados=[];
  const ctx={clearRect(){},fillRect(){},beginPath(){},
    stroke(){},moveTo(){},lineTo(){},arc:(x,y,r)=>arcos.push(r),fill(){},save(){},
    translate:(x,y)=>translados.push([x,y]),rotate(){},restore(){},setLineDash(){},strokeRect(){},
    closePath(){},fillText:t=>textos.push(t)};
  const corredor={bounds:{minX:-100,maxX:100,minZ:-100,maxZ:100},linhas:[],
    marcos:[],marcosDistantes:[{id:'mercado',label:'Mercado',x:90,z:90}]};
  assert.equal(desenharMinimapa(ctx,corredor,
    {jogador:{x:0,z:0},objetivo:'false'},280,280),true);
  assert.ok(textos.includes('Mercado 127m'),textos.join('|'));
  textos.length=0;
  assert.equal(desenharMinimapa(ctx,corredor,
    {jogador:{x:1e308,z:0,dentro:'false'},
     objetivo:{label:'Obj',x:50,z:0,naVista:'false',
       distanciaM:-7,distanciaRotaM:1e308}},280,280),true);
  assert.ok(textos.includes('Obj'),textos.join('|'));
  assert.ok(!textos.some(t=>/1e\+308|-7m/.test(t)),textos.join('|'));
  textos.length=0;
  assert.equal(desenharMinimapa(ctx,corredor,
    {jogador:{x:0,z:0,dentro:true},
     objetivo:{label:'Obj',x:50,z:0,naVista:true,
       distanciaM:50,distanciaRotaM:60}},280,280),true);
  assert.ok(textos.includes('Obj 60m rota'),textos.join('|'),
    'caminho valido segue exato');
  // naVista do estado nao manda no desenho: objetivo fora da
  // janela com naVista:true desenhava o anel preso na borda
  // fingindo o lugar real; dentro com naVista:false virava seta
  // de borda no meio do mapa. A vista decide (regua do estado).
  textos.length=0;arcos.length=0;translados.length=0;
  assert.equal(desenharMinimapa(ctx,{...corredor,marcosDistantes:[]},
    {objetivo:{label:'Obj',x:5000,z:0,naVista:true,distanciaM:5000}},
    280,280),true);
  assert.ok(!arcos.includes(7),'fora da janela nao ganha anel na borda');
  assert.equal(translados.length,1,'fora da janela ganha seta de borda');
  textos.length=0;arcos.length=0;translados.length=0;
  assert.equal(desenharMinimapa(ctx,{...corredor,marcosDistantes:[]},
    {objetivo:{label:'Obj',x:0,z:-50,naVista:false,distanciaM:50}},
    280,280),true);
  assert.ok(arcos.includes(7),'dentro da janela ganha anel no lugar real');
  assert.equal(translados.length,0,'dentro da janela nao ganha seta');
});
ok('identidade da via nao coage nome de rua',()=>{
  // wayId objeto/booleano coagido na chave do mapa casava com
  // '[object Object]'/'true' e inventava nome; ' 7 ' nao casava
  // com '7' e a rua nomeada sumia. Mesma regua na extracao dos
  // dois ramos, no nome, na histerese e na rua publicada.
  for(const [wayId,chave] of [[{},'[object Object]'],[true,'true'],[[7],'7']]){
    const r=ruaMaisProxima([{wayId,pontos:[[0,0],[10,0]]}],
      {[chave]:'Rua Falsa'},0,0);
    assert.equal(r.nome,null,'via sem identidade nao ganha nome');
    assert.equal(r.motivo,'via-sem-nome-no-dado');
    assert.equal(r.wayId,null);
    assert.equal(distanciaDaVia([{wayId,pontos:[[0,0],[10,0]]}],wayId,0,5),null,
      'histerese nao casa identidade malformada');
  }
  for(const wayId of [' 7 ',7]){
    const r=ruaMaisProxima([{wayId,pontos:[[0,0],[10,0]]}],{7:'Rua Sete'},0,0);
    assert.equal(r.nome,'Rua Sete','identidade valida segue nomeando');
    assert.equal(r.wayId,'7');
    assert.equal(distanciaDaVia([{wayId:7,pontos:[[0,0],[10,0]]}],wayId,0,5),5);
  }
  assert.equal(ruaAtualValida({nome:'Rua Sete',wayId:' 7 '}).wayId,'7');
  assert.equal(ruaAtualValida({nome:'Rua',wayId:{}}).wayId,null);
  const pts=Array.from({length:60},(_,i)=>[i*20,0,0]);
  const streaming=extrairRedeAutoral({streaming:{ativo:true},
    road_network:{lanes:[{osm_way_id:{},points:pts}]}});
  assert.equal(streaming.vias[0].wayId,null,'streaming nao coage osm_way_id');
  assert.equal(ruaMaisProxima(streaming.vias,
    {'[object Object]':'Rua Falsa'},0,0).nome,null);
  const malha=extrairRedeAutoral({meshes:[{layer:'visual',
    role:'carriageway',positions:pts.flat(),indices:[0,1,2]}],
    road_network:{lanes:[{osm_way_id:true,points:pts}]}});
  assert.equal(malha.vias[0].wayId,null,'malhas nao coagem osm_way_id');
  assert.equal(ruaMaisProxima(malha.vias,{true:'Rua Bool'},0,0).nome,null);
});
ok('metadado do corredor so vale texto, escopo e vocabulario fechado',()=>{
  // fonte/status/escopo/ruaFonte/marcosFonte/marcosMotivo objeto,
  // numero ou Symbol iam crus p/ o snapshot serializado e p/ o
  // dataset do painel; primario malformado ainda suprimia o
  // fallback valido do status/fonte/motivo na extracao.
  const cru={bounds:{minX:-100,maxX:100,minZ:-100,maxZ:100},
    fonte:Object.create(null),status:{x:1},escopo:{},
    ruaFonte:Symbol('r'),marcosFonte:{},marcosMotivo:42,
    linhas:[],marcos:[{id:'spawn',label:'Inicio',x:0,z:0}],
    marcosDistantes:[]};
  const e=estadoMinimapa(cru,{jogador:[0,0,0],
    objetivo:{x:10,z:0,label:' Mercado '}});
  assert.equal(e.fonte,null);assert.equal(e.status,null);
  assert.equal(e.escopo,'corredor');assert.equal(e.ruaFonte,null);
  assert.equal(e.marcosFonte,null);assert.equal(e.marcosMotivo,null);
  assert.equal(e.objetivo.label,'Mercado','label do objetivo aparado');
  const valido=estadoMinimapa({...cru,fonte:' rede-autoral ',
    status:' candidate ',escopo:' rede-inteira ',
    ruaFonte:'mapa-injetado',marcosFonte:'marcos.json',
    marcosMotivo:'sem marcos'},{jogador:[0,0,0]});
  assert.equal(valido.fonte,'rede-autoral');
  assert.equal(valido.status,'candidate');
  assert.equal(valido.escopo,'rede-inteira');
  assert.equal(valido.ruaFonte,'mapa-injetado');
  assert.equal(valido.marcosFonte,'marcos.json');
  assert.equal(valido.marcosMotivo,'sem marcos');
  assert.equal(estadoMinimapa({...cru,escopo:'outro'},
    {jogador:[0,0,0]}).escopo,'corredor','escopo fora do vocabulario');
  const c=extrairCorredor({status:{x:1},spawn:[0,0,0]},
    {status:'terrain_review'},
    {loaded:true,marcos:[],sourceFile:{x:1}});
  assert.equal(c.status,'terrain_review','status malformado nao suprime a rede');
  assert.equal(c.marcosFonte,'marcos.json');
  assert.equal(extrairCorredor({},null,
    {loaded:false,motivo:{x:1}}).marcosMotivo,'marcos nao carregados');
  assert.equal(extrairCorredor({status:' candidate '},null,
    {loaded:false,motivo:' sem arquivo '}).marcosMotivo,'sem arquivo');
});
console.log(`${n}/${n} testes do minimapa verdes`);
