// Bay of All Saints — fonte do grafo pedonal do NPC, engine-neutra.
// Troca a fonte (slice urbano -> grafo real drapeado) sem mudar NPC/view:
// quem consome recebe {fonte, grafo, pares, resumo} e anda igual.
// Grafo real candidato (approved=false) NÃO vira aprovado por ser usado;
// a fonte e o motivo de qualquer fallback ficam declarados no resumo.
import {validarGrafoNPC,GrafoNPC,grafoDoSliceUrbano,posicaoValida,
  regraControleTravessia,CUSTO_ARESTA_MAX_M,componentesPedonais,
  accessBloqueiaRotaNPC} from './npcGrafo.js';
export {componentesPedonais};
import {resolverSpawnsAutorais} from './spawnNpcAutoral.js';
import {mensagemDeErro} from '../erroCore.mjs';
import {parseJsonEstrito} from '../runtime/jsonEstrito.mjs';

const PARES_SLICE=[
  {origem:'calcada-a-10m',destino:'calcada-b-10m'},
  {origem:'calcada-b-10m',destino:'calcada-a-10m'},
];

// Componentes sobre arestas roteaveis: fonte unica em npcGrafo.js
// (componentesPedonais, reexportada acima) — sem excluir
// do_not_cross, bolso pendurado so nela inflava a maior componente,
// furava o gate minComponente da fonte real e o resumo declarava
// alcance que o NPC nao anda.
// Dijkstra sobre a adjacência do GrafoNPC: distância (m) de uma origem a todos.
function distancias(graph,origem){
  const dist=new Map([[origem,0]]),abertos=new Set([origem]);
  while(abertos.size){
    let atual=null,melhor=Infinity;
    for(const id of abertos)if(dist.get(id)<melhor){melhor=dist.get(id);atual=id;}
    abertos.delete(atual);
    for(const {to,custo} of graph.adj.get(atual)){
      const nd=melhor+custo;
      if(nd<(dist.get(to)??Infinity)){dist.set(to,nd);abertos.add(to);}
    }
  }
  return dist;
}
const maisDistante=(dist,permitidos)=>{
  let id=null,melhor=-1;
  for(const candidato of permitidos){
    const d=dist.get(candidato);
    if(d!=null&&d>melhor){melhor=d;id=candidato;}
  }
  return {id,cost_m:melhor};
};

// Pares origem/destino determinísticos dentro do maior componente:
// extremos aproximados do diâmetro (A<->B) e nós excêntricos seguintes,
// alternando sentido. Sem spawn inventado: só nó real do grafo exportado.
export function escolherParesReais(grafo,quantidade=6,minCostM=30){
  const componentes=componentesPedonais(grafo);
  if(!Number.isInteger(quantidade)||quantidade<1||!Number.isFinite(minCostM)||minCostM<0)
    return {pares:[],componente:componentes[0]??[],componentes:componentes.length,
      motivo:'parametros-pares-invalidos:'+quantidade+'/'+minCostM};
  const maior=componentes[0]??[];
  if(maior.length<2)return {pares:[],componente:maior,componentes:componentes.length};
  const graph=new GrafoNPC(grafo);
  const distA0=distancias(graph,maior[0]);
  const a=maisDistante(distA0,maior).id;
  const distA=distancias(graph,a);
  const b=maisDistante(distA,maior);
  if(!a||!b.id||b.cost_m<minCostM)return {pares:[],componente:maior,componentes:componentes.length,diametro_m:b.cost_m};
  const distB=distancias(graph,b.id);
  // Excentricidade aproximada: maior distância a um dos extremos do diâmetro.
  const excen=maior
    .map(id=>({id,e:Math.max(distA.get(id)??0,distB.get(id)??0)}))
    .sort((x,y)=>y.e-x.e||x.id.localeCompare(y.id))
    .map(x=>x.id);
  const pares=[],vistos=new Set();
  for(let i=0;pares.length<quantidade&&i<excen.length*2;i++){
    const origem=excen[i%excen.length];
    // Destino: o extremo mais distante da origem (rota longa, sem beco curto).
    const destino=(distA.get(origem)??0)>=(distB.get(origem)??0)?a:b.id;
    const destinoFinal=destino===origem?(origem===a?b.id:a):destino;
    const par=pares.length%2===0?{origem,destino:destinoFinal}
                                :{origem:destinoFinal,destino:origem};
    const chave=`${par.origem}->${par.destino}`;
    if(vistos.has(chave))continue;
    const rota=graph.rota(par.origem,par.destino);
    if(!rota||rota.cost_m<minCostM)continue;
    vistos.add(chave);
    pares.push({...par,cost_m:rota.cost_m});
  }
  return {pares,componente:maior,componentes:componentes.length,diametro_m:b.cost_m};
}

// Leitura protegida das opcoes, campo a campo e uma unica vez (mesma
// regua de campoCalcada no preparador irmao): getter hostil derrubava
// a decisao inteira com o erro cru, apagando o campo sao ao lado;
// ilegivel vale o padrao declarado dele, explicito invalido segue
// reprovando nomeado rio abaixo.
const campoPedonal=(opcoes,chave,padrao)=>{
  try{const valor=opcoes?.[chave];return valor===undefined?padrao:valor;}
  catch{return padrao;}
};

// Decide a fonte. Real só entra válido, com componente utilizável e rota
// longa o bastante; qualquer falha cai para o slice COM motivo declarado.
export function prepararFontePedonal(opcoes={}){
  const real=campoPedonal(opcoes,'real',null);
  const config=campoPedonal(opcoes,'config',undefined);
  let quantidade=campoPedonal(opcoes,'quantidade',6);
  const minComponente=campoPedonal(opcoes,'minComponente',20);
  const minCostM=campoPedonal(opcoes,'minCostM',30);
  const fallback=motivo=>{
    const grafo=grafoDoSliceUrbano(config);
    return {fonte:'slice-urbano',motivo,grafo,
      pares:Array.from({length:quantidade},(_,i)=>PARES_SLICE[i%2]),
      resumo:{fonte:'slice-urbano',motivo,nodes:grafo.nodes.length,edges:grafo.edges.length,approved:false}};
  };
  // Quantidade invalida gerava 0 pares e o UrbanSimulation quebrava no
  // par undefined (i%0); cai para o slice na quantidade padrao, declarado.
  if(!Number.isInteger(quantidade)||quantidade<1){
    quantidade=6;return fallback('quantidade-pedonal-invalida: usando 6 pares do slice');}
  // Gates com parametro fora do dominio furavam em silencio:
  // minComponente NaN fazia componente.length<NaN ser falso e um
  // componente de 2 nos entrava como real-drapeado furando o minimo
  // declarado (negativo/fracionario/string/boolean coagiam igual);
  // minCostM invalido era recusado em escolherParesReais, mas o
  // motivo aqui virava "sem rota >= NaN (diametro undefined)".
  // Fail-closed nomeado, como a quantidade e os gates de spawn.
  if(!Number.isInteger(minComponente)||minComponente<0||
     !Number.isFinite(minCostM)||minCostM<0)
    return fallback(`parametros-pedonal-invalidos:minComponente=${minComponente}/minCostM=${minCostM}`);
  if(!real)return fallback('grafo real não carregado');
  const v=validarGrafoNPC(real);
  if(!v.ok)return fallback(`grafo real inválido: ${v.erros[0]}`);
  // Spawn autoral perto do jogador (config.spawns.npc) tem prioridade:
  // pares por diâmetro andam longe do spawn. Sem autoral válido, o motivo
  // fica no resumo e o diâmetro entra como fallback declarado.
  let autoral=null;
  try{autoral=resolverSpawnsAutorais({grafo:real,config,quantidade});}
  catch(e){autoral={pares:[],resumo:{fonte:'sem-autoral',motivo:mensagemDeErro(e),aceitos:0,rejeitados:0,spawns:[]}};}
  if(autoral.pares.length){
    const comps=componentesPedonais(real);
    return {fonte:'real-drapeado',motivo:null,grafo:real,pares:autoral.pares,
      resumo:{fonte:'real-drapeado',motivo:null,nodes:real.nodes.length,edges:real.edges.length,
        approved:real.approved===true,source_status:real.source_status??null,
        componentes:comps.length,maior_componente:comps[0]?.length??0,
        spawn_autoral:autoral.resumo,
        pares:autoral.pares.map(p=>({origem:p.origem,destino:p.destino,cost_m:p.cost_m,spawn_id:p.spawn_id,dist_jogador_m:p.dist_jogador_m,delay_s:p.delay_s,lane:p.lane}))}};
  }
  const {pares,componente,componentes,diametro_m}=escolherParesReais(real,quantidade,minCostM);
  if(componente.length<minComponente)
    return fallback(`maior componente real tem ${componente.length} nós (< ${minComponente})`);
  if(!pares.length)
    return fallback(`sem rota real >= ${minCostM} m no maior componente (diâmetro ${diametro_m?.toFixed(1)} m)`);
  return {fonte:'real-drapeado',motivo:null,grafo:real,pares,
    resumo:{fonte:'real-drapeado',motivo:null,nodes:real.nodes.length,edges:real.edges.length,
      approved:real.approved===true,source_status:real.source_status??null,
      componentes,maior_componente:componente.length,diametro_m:Math.round(diametro_m*10)/10,
      spawn_autoral:autoral.resumo,
      pares:pares.map(p=>({origem:p.origem,destino:p.destino,cost_m:Math.round(p.cost_m*10)/10}))}};
}

// Overlay de costura candidata (boas/pedestrian-stitch-overlay-v1): aresta
// OSM que caiu no export por salto_suporte, com suporte densificado provado
// nas superfícies oficiais. Funde componentes sem reescrever o grafo gerado
// e sem aprovar: approved segue o do grafo. Aresta duplicada, endpoint
// ausente ou overlay inválido são recusados com motivo, nunca snap.
export function aplicarOverlayCostura(doc,overlay){
  const recusado=motivo=>({doc,resumo:{aplicada:false,motivo}});
  if(!overlay||overlay.schema!=='boas/pedestrian-stitch-overlay-v1')
    return recusado('overlay ausente ou schema desconhecido');
  if(!Array.isArray(doc?.nodes)||!Array.isArray(doc?.edges))
    return recusado('grafo base sem nodes/edges');
  if(!Array.isArray(overlay.edges))return recusado('overlay sem lista de arestas');
  const nodes=new Map(doc.nodes.map(n=>[n?.id,n]));
  const existentes=new Set(doc.edges.map(e=>e?.id));
  const novas=[];
  for(const e of overlay.edges){
    if(!e||!nodes.has(e.from)||!nodes.has(e.to))return recusado(`endpoint ausente: ${e?.id}`);
    if(existentes.has(e.id))return recusado(`aresta já existe: ${e.id}`);
    existentes.add(e.id);
    // Costura que nao roteia nao funde componente: access
    // blocked/restricted e travessia do_not_cross passavam no
    // validarGrafoNPC (aviso, nao erro) e o resumo declarava
    // aplicada:true com componentes intactos e rota null nos dois
    // sentidos — a mesma regua de componentesPedonais/GrafoNPC.
    if(accessBloqueiaRotaNPC(e.access)||
        regraControleTravessia(e).rule==='do_not_cross')
      return recusado(`costura fora da rota NPC: ${e.id}`);
    // A polyline é a prova de suporte da costura, não enfeite: só o
    // length dela era conferido, então points:'ab', ponto absurdo,
    // polyline longe dos endpoints ou degenerada fundia componentes
    // sem suporte algum. Pontos válidos (teto SSOT do grafo),
    // endpoints em XZ junto aos nós (Y drapeado difere do Y do nó no
    // dado vigente), comprimento real positivo dentro do teto e
    // length_m declarado coerente com a geometria.
    const pontos=e.points;
    // Por índice: every pula buraco de lista esparsa e o comprimento
    // lançava TypeError em vez de recusar nomeado.
    let pontosOk=Array.isArray(pontos)&&pontos.length>=2;
    if(pontosOk)for(let i=0;i<pontos.length;i++)
      if(!posicaoValida(pontos[i])){pontosOk=false;break;}
    if(!pontosOk)
      return recusado(`sem polyline drapeada: ${e.id}`);
    const distXZ=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
    const de=nodes.get(e.from).position,para=nodes.get(e.to).position;
    const primeiro=pontos[0],ultimo=pontos[pontos.length-1];
    const junto=(a,b)=>posicaoValida(a)&&posicaoValida(b)&&distXZ(a,b)<=1;
    if(!((junto(primeiro,de)&&junto(ultimo,para))||
         (junto(primeiro,para)&&junto(ultimo,de))))
      return recusado(`polyline drapeada fora dos endpoints: ${e.id}`);
    let comprimento=0;
    for(let i=1;i<pontos.length;i++)
      comprimento+=Math.hypot(pontos[i][0]-pontos[i-1][0],
        pontos[i][1]-pontos[i-1][1],pontos[i][2]-pontos[i-1][2]);
    if(!(comprimento>0)||comprimento>CUSTO_ARESTA_MAX_M)
      return recusado(`polyline drapeada com comprimento inválido: ${e.id}`);
    if(e.length_m!=null&&(!Number.isFinite(e.length_m)||e.length_m<=0||
        e.length_m>CUSTO_ARESTA_MAX_M||
        Math.abs(e.length_m-comprimento)>Math.max(1,comprimento*0.2)))
      return recusado(`length_m da costura incoerente com a polyline: ${e.id}`);
    novas.push(e);
  }
  if(!novas.length)return recusado('overlay sem arestas');
  const fundido={...doc,edges:[...doc.edges,...novas]};
  const v=validarGrafoNPC(fundido);
  if(!v.ok)return recusado(`grafo costurado inválido: ${v.erros[0]}`);
  const comps=componentesPedonais(fundido);
  return {doc:fundido,resumo:{aplicada:true,arestas:novas.map(e=>e.id),
    componentes:comps.length,maior_componente:comps[0]?.length??0,
    approved:fundido.approved===true}};
}

// Loader do runtime: nunca lança. Falha vira resumo honesto e o chamador
// decide o fallback em prepararFontePedonal. O overlay de costura é
// opcional: sem ele, o grafo entra como exportado e o resumo declara.
export async function carregarGrafoPedonalReal(fetchFn,url='/world/pedestrian-runtime.json'){
  try{
    const resp=await fetchFn(url);
    // ok so vale booleano true: 'false'/1/[] (truthy) carregavam o
    // grafo de uma resposta HTTP de erro com JSON valido.
    if(resp?.ok!==true)return {doc:null,resumo:{loaded:false,url,error:`HTTP ${resp?.status??'sem resposta'}`}};
    // Parser estrito SSOT: resp.json() cru fazia a ultima chave vencer
    // ("approved":false,"approved":true lavava a candidata).
    let doc=parseJsonEstrito(await resp.text());
    const v=validarGrafoNPC(doc);
    if(!v.ok)return {doc:null,resumo:{loaded:false,url,error:v.erros[0]}};
    let costura={aplicada:false,motivo:'overlay não carregado'};
    try{
      const overlayUrl=url.replace(/pedestrian-runtime\.json$/,'pedestrian-stitch-overlay.json');
      if(overlayUrl!==url){
        const oresp=await fetchFn(overlayUrl);
        if(oresp?.ok===true){const r=aplicarOverlayCostura(doc,parseJsonEstrito(await oresp.text()));doc=r.doc;costura=r.resumo;}
        else costura={aplicada:false,motivo:`overlay HTTP ${oresp?.status??'sem resposta'}`};
      }
    }catch(e){costura={aplicada:false,motivo:mensagemDeErro(e)};}
    return {doc,resumo:{loaded:true,url,nodes:doc.nodes.length,edges:doc.edges.length,
      approved:doc.approved===true,source_status:doc.source_status??null,costura}};
  }catch(error){
    return {doc:null,resumo:{loaded:false,url,error:mensagemDeErro(error)}};
  }
}
