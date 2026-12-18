// Teste da costura componente NPC: overlay funde 22+70 sem aprovar.
import assert from 'node:assert';
import {aplicarOverlayCostura,carregarGrafoPedonalReal,componentesPedonais,
  prepararFontePedonal,escolherParesReais}
  from '../src/simulation/pedestrianSource.js';
import {GrafoNPC,posicaoValida} from '../src/simulation/npcGrafo.js';

const no=(id,x)=>({id,position:[x,66,0],kind:'sidewalk'});
const grafo={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',approved:false,nodes:[no('a',0),no('b',10),no('c',70),no('d',80)],
  edges:[{id:'e1',from:'a',to:'b',kind:'sidewalk'},{id:'e2',from:'c',to:'d',kind:'sidewalk'}]};
const overlay={schema:'boas/pedestrian-stitch-overlay-v1',approved:false,
  edges:[{id:'way-1321755864-seg-7',from:'b',to:'c',kind:'sidewalk',
    points:[[10,66,0],[40,66.5,0],[70,66,0]],length_m:60,approved:false}]};

// 1. funde componentes, approved intacto
let r=aplicarOverlayCostura(grafo,overlay);
assert.equal(r.resumo.aplicada,true);
assert.equal(r.resumo.componentes,1);
assert.equal(r.resumo.maior_componente,4);
assert.equal(r.doc.approved,false);
assert.equal(grafo.edges.length,2); // original intocado

// 2. duplicada recusa
r=aplicarOverlayCostura(r.doc,overlay);
assert.equal(r.resumo.aplicada,false);

// 3. endpoint ausente recusa sem snap
r=aplicarOverlayCostura(grafo,{...overlay,edges:[{...overlay.edges[0],to:'zzz'}]});
assert.equal(r.resumo.aplicada,false);

// 4. loader busca overlay ao lado do grafo e declara no resumo
const fetchFn=async url=>({ok:true,text:async()=>JSON.stringify(url.includes('overlay')?overlay:grafo)});
const carregado=await carregarGrafoPedonalReal(fetchFn);
assert.equal(carregado.resumo.costura.aplicada,true);
assert.equal(carregado.doc.edges.length,3);
assert.equal(componentesPedonais(carregado.doc).length,1);

// 5. sem overlay (404), grafo entra como exportado, motivo declarado
const semOverlay=await carregarGrafoPedonalReal(async url=>
  url.includes('overlay')?{ok:false,status:404}:{ok:true,text:async()=>JSON.stringify(grafo)});
assert.equal(semOverlay.resumo.costura.aplicada,false);
assert.equal(semOverlay.doc.edges.length,2);


// 6. formas invalidas recusam/declaram sem lancar; id duplicado dentro
// do overlay nao entra duas vezes.
assert.equal(aplicarOverlayCostura(null,overlay).resumo.aplicada,false);
assert.equal(aplicarOverlayCostura(grafo,{...overlay,edges:{}}).resumo.aplicada,false);
assert.equal(aplicarOverlayCostura(grafo,{...overlay,edges:[null]}).resumo.aplicada,false);
assert.equal(aplicarOverlayCostura(grafo,{...overlay,
  edges:[overlay.edges[0],{...overlay.edges[0]}]}).resumo.aplicada,false);
assert.deepEqual(componentesPedonais({nodes:'abc',edges:[]}),[]);
assert.deepEqual(componentesPedonais({nodes:[null,{id:'a'}],edges:[null]}),[['a']]);
const fonteQ=prepararFontePedonal({config:{crossing:{points:[[0,0,0],[10,0,0]]}},quantidade:NaN});
assert.equal(fonteQ.fonte,'slice-urbano');assert.equal(fonteQ.pares.length,6);
assert.match(fonteQ.motivo,/quantidade-pedonal-invalida/);
assert.match(escolherParesReais(grafo,NaN).motivo,/parametros-pares-invalidos/);

// 7. id numerico/booleano reprova no validador e cai no fallback
// declarado, sem lancar (localeCompare rio abaixo exige string).
const numerico={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
  approved:false,nodes:[],edges:[]};
for(let c=0;c<2;c++)for(let i=0;i<12;i++){const id=c*100+i+1;
  numerico.nodes.push(no(id,c*500+i*10));
  if(i)numerico.edges.push({id:'e'+id,from:id-1,to:id});}
const fonteNum=prepararFontePedonal({real:numerico,
  config:{crossing:{points:[[0,0,0],[10,0,0]]}}});
assert.equal(fonteNum.fonte,'slice-urbano');
assert.match(fonteNum.motivo,/grafo real inválido: nó inválido/);
const fonteBool=prepararFontePedonal({real:{...grafo,
  nodes:[no(true,0),no('b',10)],edges:[{id:'e1',from:true,to:'b'}]},
  config:{crossing:{points:[[0,0,0],[10,0,0]]}}});
assert.equal(fonteBool.fonte,'slice-urbano');

// 8. gates minComponente/minCostM fora do dominio nao furam o minimo
// declarado: componente de 2 nos com rota longa so entra se o minimo
// explicito permitir; NaN/negativo/fracionario/coagido cai no slice
// com motivo nomeado (antes NaN aceitava como real-drapeado).
const pequeno={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
  approved:false,nodes:[no('a',0),no('b',100)],edges:[{id:'e1',from:'a',to:'b',kind:'sidewalk'}]};
const configSlice={crossing:{points:[[0,0,0],[10,0,0]]}};
assert.equal(prepararFontePedonal({real:pequeno,config:configSlice}).fonte,'slice-urbano');
assert.equal(prepararFontePedonal({real:pequeno,config:configSlice,
  minComponente:2,minCostM:30}).fonte,'real-drapeado');
for(const minComponente of [NaN,-1,2.5,'20',true,null]){
  const f=prepararFontePedonal({real:pequeno,config:configSlice,minComponente});
  assert.equal(f.fonte,'slice-urbano',`minComponente=${minComponente}`);
  assert.match(f.motivo,/parametros-pedonal-invalidos/);}
for(const minCostM of [NaN,-1,'30',Infinity]){
  const f=prepararFontePedonal({real:pequeno,config:configSlice,
    minComponente:2,minCostM});
  assert.equal(f.fonte,'slice-urbano',`minCostM=${minCostM}`);
  assert.match(f.motivo,/parametros-pedonal-invalidos/);}
// 9. polyline é a prova de suporte: string, ponto absurdo, geometria
// longe dos endpoints, degenerada ou length_m mentiroso não fundem
// componentes (antes só points.length era conferido e tudo aplicava).
for(const points of ['ab',[[10,66,0],[1e308,66,0]],
    [[999,66,999],[1000,66,999]],[[10,66,0],[10,66,0]]]){
  const r=aplicarOverlayCostura(grafo,{...overlay,
    edges:[{...overlay.edges[0],points}]});
  assert.equal(r.resumo.aplicada,false,`points=${JSON.stringify(points)}`);
  assert.match(r.resumo.motivo,/polyline drapeada/);}
const lengthMentiroso=aplicarOverlayCostura(grafo,{...overlay,
  edges:[{...overlay.edges[0],length_m:1}]});
assert.equal(lengthMentiroso.resumo.aplicada,false);
assert.match(lengthMentiroso.resumo.motivo,/length_m da costura incoerente/);
// Y drapeado pode diferir do Y do nó; XZ junto aos endpoints aplica.
assert.equal(aplicarOverlayCostura(grafo,{...overlay,edges:[{
  ...overlay.edges[0],points:[[10,64.8,0],[40,65,0],[70,65.9,0]]}]})
  .resumo.aplicada,true);
// 10. bolso pendurado so por travessia do_not_cross nao infla a
// maior componente: roteavel real = 2 nos, gate minComponente=20
// reprova e a fonte cai no slice (antes entrava real-drapeado com
// maior_componente=27 e 2 pares p/ 6 NPCs).
const bolso={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
  approved:false,nodes:[no('a',0),no('b',40)],
  edges:[{id:'ab',from:'a',to:'b',kind:'sidewalk',cost_m:40}]};
for(let i=0;i<25;i++){bolso.nodes.push({id:'x'+i,position:[40+i,66,5],kind:'sidewalk'});
  bolso.edges.push({id:'dc'+i,from:'b',to:'x'+i,kind:'crossing',cost_m:5,
    control:{schema:'boas/crossing-control-decision-v1',
      npc_rule:'do_not_cross',
      vehicle_rule:'yield_to_pedestrian_in_crossing'}});}
assert.equal(Math.max(...componentesPedonais(bolso).map(c=>c.length)),2);
const fonteBolso=prepararFontePedonal({real:bolso,
  config:{spawn:[0,66,0],crossing:{points:[[0,0,0],[10,0,0]]}},
  quantidade:6,minComponente:20,minCostM:30});
assert.equal(fonteBolso.fonte,'slice-urbano');
assert.match(fonteBolso.motivo,/maior componente real tem 2 nós/);
// 11. kind fora do vocabulario do grafo pedonal nao roteia como
// calcada: 'crossingg'/'road'/null/'crossing_unmarked' reprovam no
// validador SSOT e a fonte cai no slice declarado (antes aprovavam
// e o NPC atravessava sem sinal nem brecha). Kinds vigentes dos
// produtores (sidewalk/steps/access/corner) seguem entrando.
for(const kind of ['crossingg','road',null,'crossing_unmarked']){
  const f=prepararFontePedonal({real:{...pequeno,
    edges:[{id:'e1',from:'a',to:'b',kind,signal_group:'ped'}]},
    config:configSlice,minComponente:2,minCostM:30});
  assert.equal(f.fonte,'slice-urbano',`kind=${kind}`);
  assert.match(f.motivo,/grafo real inválido: kind inválido: e1:/);}
for(const kind of ['sidewalk','steps','access','corner']){
  const f=prepararFontePedonal({real:{...pequeno,
    edges:[{id:'e1',from:'a',to:'b',kind}]},
    config:configSlice,minComponente:2,minCostM:30});
  assert.equal(f.fonte,'real-drapeado',`kind=${kind}`);}
// 12. access fora da rota: o gerador do grafo real marca
// foot/access=no|private como 'restricted' e a inspecao Python o
// exclui, mas o runtime so excluia 'blocked' — NPC roteava por
// aresta proibida como calcada comum. restricted/blocked nao ligam
// componente nem rota (desvio entra); access fora do vocabulario
// ('no','private','blockedd') reprova nomeado e cai no slice;
// candidate segue roteando.
for(const access of ['restricted','blocked']){
  const f=prepararFontePedonal({real:{...pequeno,
    edges:[{id:'e1',from:'a',to:'b',kind:'sidewalk',access}]},
    config:configSlice,minComponente:2,minCostM:30});
  assert.equal(f.fonte,'slice-urbano',`access=${access}`);
  assert.match(f.motivo,/maior componente real tem 1 nós/);}
for(const access of ['no','private','blockedd',123]){
  const f=prepararFontePedonal({real:{...pequeno,
    edges:[{id:'e1',from:'a',to:'b',kind:'sidewalk',access}]},
    config:configSlice,minComponente:2,minCostM:30});
  assert.equal(f.fonte,'slice-urbano',`access=${access}`);
  assert.match(f.motivo,/grafo real inválido: access inválido: e1:/);}
const desvio={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
  approved:false,
  nodes:[{id:'a',position:[0,66,0]},{id:'b',position:[100,66,0]},
    {id:'c',position:[50,66,80]}],
  edges:[{id:'direta',from:'a',to:'b',kind:'sidewalk',access:'restricted'},
    {id:'ac',from:'a',to:'c',kind:'sidewalk',access:'candidate'},
    {id:'cb',from:'c',to:'b',kind:'sidewalk',access:'candidate'}]};
assert.deepEqual(new GrafoNPC(desvio).rota('a','b').edges.map(e=>e.id),
  ['ac','cb']);
// 13. polyline esparsa: every pulava o buraco e o comprimento lançava
// TypeError em vez de recusar nomeado; densa segue aplicando.
const esparsa=aplicarOverlayCostura(grafo,{...overlay,
  edges:[{...overlay.edges[0],points:[[10,66,0],,[70,66,0]]}]});
assert.equal(esparsa.resumo.aplicada,false);
assert.match(esparsa.resumo.motivo,/sem polyline drapeada/);
assert.equal(aplicarOverlayCostura(grafo,overlay).resumo.aplicada,true);
// 14. opções null = padrão: erro nomeado do slice, sem TypeError opaco
assert.throws(()=>prepararFontePedonal(null),/config\.crossing\.points inválido/);
assert.equal(prepararFontePedonal({config:{crossing:{points:[[0,0,0],[10,0,0]]}}}).fonte,'slice-urbano');
// 15. costura fora da rota nao funde nada: access blocked/restricted
// e travessia do_not_cross declaravam aplicada:true com componentes
// intactos e rota null nos dois sentidos. Recusa nomeada; a costura
// roteavel segue aplicando.
for(const extra of [{access:'blocked'},{access:'restricted'},
    {kind:'crossing',control:{schema:'boas/crossing-control-decision-v1',
      npc_rule:'do_not_cross'}}]){
  const r=aplicarOverlayCostura(grafo,{...overlay,
    edges:[{...overlay.edges[0],...extra}]});
  assert.equal(r.resumo.aplicada,false,JSON.stringify(extra));
  assert.match(r.resumo.motivo,/costura fora da rota NPC/);
  assert.equal(r.doc.edges.length,2);}
assert.equal(aplicarOverlayCostura(grafo,overlay).resumo.aplicada,true);
// 16. componentes seguem a regua roteavel do validador (fonte unica
// em npcGrafo): kind/access fora do vocabulario e bidirectional
// coagido nao fundem componente que o GrafoNPC reprova; id numerico
// degrada sem lancar no desempate e id duplicado ambiguo nao liga.
// Aresta valida e mao-unica declarada (componente fraca) seguem.
const doisNos=[{id:'a'},{id:'b'}];
for(const extra of [{kind:'road'},{kind:'sidewalk',access:'banana'},
    {kind:'sidewalk',bidirectional:'false'}])
  assert.deepEqual(componentesPedonais({nodes:doisNos,
    edges:[{from:'a',to:'b',...extra}]}),[['a'],['b']],
    JSON.stringify(extra));
assert.deepEqual(componentesPedonais({nodes:doisNos,
  edges:[{from:'a',to:'b',kind:'sidewalk',access:'candidate'}]}),[['a','b']]);
assert.deepEqual(componentesPedonais({nodes:doisNos,
  edges:[{from:'a',to:'b',kind:'sidewalk',bidirectional:false}]}),[['a','b']]);
assert.deepEqual(componentesPedonais({nodes:[{id:2},{id:1},{id:'a'}],
  edges:[]}),[['a']]);
assert.deepEqual(componentesPedonais({nodes:[{id:'a'},{id:'a'},{id:'b'}],
  edges:[{from:'a',to:'b',kind:'sidewalk'}]}),[['b']]);
// 17. getter hostil nas opcoes derrubava a decisao inteira com o erro
// cru; ilegivel vale o padrao declarado, sao ao lado segue valendo e
// mutante e lido 1x.
const configHostil={crossing:{points:[[0,0,0],[10,0,0]]}};
for(const chave of ['real','quantidade','minComponente','minCostM']){
  const f=prepararFontePedonal({config:configHostil,quantidade:4,
    get [chave](){throw new Error('boom');}});
  assert.equal(f.fonte,'slice-urbano',chave);
  assert.equal(f.pares.length,chave==='quantidade'?6:4,chave);}
assert.throws(()=>prepararFontePedonal(
  {get config(){throw new Error('boom');},quantidade:4}),
  /config\.crossing\.points inválido/);
const revogado=Proxy.revocable({config:configHostil},{});revogado.revoke();
assert.throws(()=>prepararFontePedonal(revogado.proxy),
  /config\.crossing\.points inválido/);
let leiturasQ=0;
const mutanteQ=prepararFontePedonal({config:configHostil,
  get quantidade(){return ++leiturasQ===1?2:99;}});
assert.equal(mutanteQ.pares.length,2);assert.equal(leiturasQ,1);
// 18. getter hostil/revogado na posicao e no grafo derrubava a regua
// SSOT com o erro cru; ilegivel vale invalido/ausente, vizinho sao
// segue ligando e mutante e lido 1x.
const hostil=(obj,campo)=>Object.defineProperty(obj,campo,
  {get(){throw new Error('boom');}});
assert.equal(posicaoValida(hostil([0,0,0],'0')),false);
assert.equal(posicaoValida([0,0,0]),true);
assert.equal(posicaoValida([1e308,0,0]),false);
const revPos=Proxy.revocable([0,0,0],{});revPos.revoke();
assert.equal(posicaoValida(revPos.proxy),false);
let leiturasPos=0;const posMut=[0,0,0];
Object.defineProperty(posMut,'0',{get:()=>++leiturasPos===1?0:1e308});
assert.equal(posicaoValida(posMut),true);assert.equal(leiturasPos,1);
assert.deepEqual(componentesPedonais({nodes:[{id:'a'},{id:'b'},hostil({},'id')],
  edges:[{from:'a',to:'b',kind:'sidewalk'},
    hostil({to:'b',kind:'sidewalk'},'from'),
    hostil({from:'a',to:'b',kind:'sidewalk'},'access')]}),[['a','b']]);
assert.deepEqual(componentesPedonais(hostil({edges:[]},'nodes')),[]);
const revGrafo=Proxy.revocable({},{});revGrafo.revoke();
assert.deepEqual(componentesPedonais(revGrafo.proxy),[]);
console.log('18/18');
