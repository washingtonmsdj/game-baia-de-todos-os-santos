// Bay of All Saints — NPC na rede de calçada (sidewalk-network-v1).
// Converte a rede candidata gerada pelo pipeline (63 nós/63 arestas,
// paradas ligadas por travessias declaradas) para o grafo do NPC sem
// aprovar nada por inércia: approved=false e support=pending viajam
// junto. Espera na travessia é a regra DECLARADA no dado
// (control.npc_rule de boas/crossing-control-decision-v1), nunca
// inferência de signal_group:
//  - wait_signal_phase (Chile, adaptação candidata): só entra no
//    verde ped, gate do signal-nodes continua mandando;
//  - gap_acceptance (9 candidatas): para no meio-fio, observa e só
//    entra com brecha >= crossing_time_min_s. Sem faixa real ainda;
//  - do_not_cross / control ausente ou contraditório: rede inválida
//    aqui (fallback declarado), nunca vira não semaforizada por omissão.
import {validarGrafoNPC,GrafoNPC,grafoDoSliceUrbano,
  regraControleTravessia,ESPERA_OBSERVACAO_MAX_S,
  posicaoValida,CUSTO_ARESTA_MAX_M,LARGURA_MAX_M,
  ACCESS_ARESTA_NPC,LISTA_GRAFO_NPC_MAX} from './npcGrafo.js';
import {mensagemDeErro} from '../erroCore.mjs';
import {parseJsonEstrito} from '../runtime/jsonEstrito.mjs';

// Padrao declarado p/ dado antigo sem o campo; o gerador declara
// espera_observacao_s=1 nas gap_acceptance (A/B 2026-12-15:
// 0/1/2 s -> espera ped 152,2/163,2/186,4 s, seguranca igual).
export const ESPERA_OBSERVACAO_S=1;

// Lista fotografada por indice com o teto SSOT do grafo NPC: sem ele,
// nodes/edges/stops esparsos de dezenas de milhoes iteravam buraco a
// buraco por dezenas de segundos e geravam dezenas de milhoes de
// erros antes de reprovar (sonda: nodes 20M = 31 s, 40M de erros),
// travando boot/fallback; lista revogada lancava o erro cru no
// Array.isArray. Acima do teto/revogada vale null = lista inteira
// ilegivel, nunca truncada fingindo cobertura: reprova nomeado
// 'nao e lista' e cai no fallback declarado. Real vigente: 63
// nos/arestas — folga p/ cidade maior em qualquer tier, GTX 750 e
// piso, nao teto.
const listaCalcada=v=>{
  let ehLista=false;
  try{ehLista=Array.isArray(v);}catch{return null;}
  if(!ehLista)return null;
  let tamanho;
  try{tamanho=v.length;}catch{return null;}
  if(!Number.isInteger(tamanho)||tamanho<0
    ||tamanho>LISTA_GRAFO_NPC_MAX)return null;
  const itens=new Array(tamanho);
  for(let i=0;i<tamanho;i++){
    try{itens[i]=v[i];}catch{itens[i]=undefined;}
  }
  return itens;
};

export function validarRedeCalcada(doc){
  const erros=[],avisos=[];
  if(doc?.schema!=='boas/sidewalk-network-v1')erros.push('schema boas/sidewalk-network-v1 ausente');
  if(doc?.coordinate_space!=='X,Z,-Y')erros.push('coordinate_space deve ser X,Z,-Y');
  const nodesBrutos=listaCalcada(doc?.nodes);
  const edgesBrutos=listaCalcada(doc?.edges);
  const stopsBrutos=doc?.stops==null?null:listaCalcada(doc.stops);
  if(!nodesBrutos)erros.push('nodes nao e lista');
  if(!edgesBrutos)erros.push('edges nao e lista');
  if(doc?.stops!=null&&!stopsBrutos)erros.push('stops nao e lista');
  // Mesmo contrato do grafo NPC: id string nao-vazia. Id numerico
  // passava aqui e o GrafoNPC rio abaixo lancava sem fallback.
  const idValido=id=>typeof id==='string'&&id.length>0;
  const nodes=new Map();
  for(const n of nodesBrutos??[]){
    if(!idValido(n?.id)||nodes.has(n.id))erros.push(`nó inválido/duplicado: ${n?.id}`);
    if(!posicaoValida(n?.position))erros.push(`posição inválida: ${n?.id}`);
    if(idValido(n?.id))nodes.set(n.id,n);
  }
  if(nodes.size<2)erros.push('rede precisa de ao menos 2 nós');
  const ids=new Set();let crossings=0,sinalizadas=0;
  const porRegra={wait_signal_phase:0,gap_acceptance:0,do_not_cross:0};
  for(const e of edgesBrutos??[]){
    if(!idValido(e?.id)||ids.has(e.id))erros.push(`aresta inválida/duplicada: ${e?.id}`);
    if(idValido(e?.id))ids.add(e.id);
    if(!e)continue;
    if(!nodes.has(e.from)||!nodes.has(e.to))erros.push(`aresta sem nó: ${e.id}`);
    if(e.from===e.to)erros.push(`aresta laço: ${e.id}`);
    // length_m vira cost_m do grafo: NaN/negativo passava aqui e so
    // reprovava rio abaixo (loader declarava loaded:true).
    // Tetos SSOT do grafo NPC: length_m vira cost_m e a posicao vira
    // no rio abaixo — absurdo finito passava aqui e so quebrava (ou
    // andava para o infinito) depois do loader declarar loaded:true.
    if(e.length_m!=null&&!(Number.isFinite(e.length_m)&&e.length_m>0
        &&e.length_m<=CUSTO_ARESTA_MAX_M))
      erros.push(`length_m invalido: ${e.id}`);
    // Comprimento declarado nao e confiado: length_m mentiroso
    // (0,01 ou 20000 em toda aresta) passava na faixa e virava
    // cost_m do grafo — Dijkstra escolhia rota por contagem de
    // arestas, nao por distancia, e o cost_m dos pares/resumo
    // mentia (0,1 m ou 500 km numa rota real de ~280 m) sem nomear
    // o dado. length_m nasce distXZ dos nos no gerador
    // (sidewalk_network.py; divergencia real maxima 0,0005 m):
    // tem de bater com a geometria, folga max(1 m, 20%) como na
    // rede viaria/signal-nodes. Posicao invalida ja reprova pelo
    // erro proprio, sem duplicar.
    else if(e.length_m!=null&&posicaoValida(nodes.get(e.from)?.position)
        &&posicaoValida(nodes.get(e.to)?.position)){
      const a=nodes.get(e.from).position,b=nodes.get(e.to).position;
      const geometrica=Math.hypot(a[0]-b[0],a[2]-b[2]);
      if(Math.abs(e.length_m-geometrica)>Math.max(1,geometrica*0.2))
        erros.push(`length_m ${e.length_m} != distancia entre nos ${Math.round(geometrica*100)/100}: ${e.id}`);
    }
    if(e.width_m!=null&&!(Number.isFinite(e.width_m)&&e.width_m>0
        &&e.width_m<=LARGURA_MAX_M))
      erros.push(`width_m invalido: ${e.id}`);
    // Vocabulario do gerador (tools/runtime/sidewalk_network.py):
    // kind fora dele ('road', 'crossingg', null) caia no ramo da
    // calcada em grafoNPCDaCalcada e o NPC andava na pista sem
    // controle de travessia — fail-open, mesmo padrao ja fechado
    // na rede autoral (authoredPedestrianSource).
    if(!['sidewalk','corner-link','platform-access','crossing'].includes(e.kind))
      erros.push(`kind invalido: ${e.id}:${e.kind}`);
    // access viaja intacto p/ o grafo do NPC: fora do vocabulario
    // SSOT ('no','private','blockedd') so reprovava rio abaixo,
    // depois do loader declarar loaded:true.
    if(e.access!=null&&!ACCESS_ARESTA_NPC.includes(e.access))
      erros.push(`access invalido: ${e.id}:${e.access}`);
    // Idem bidirectional: 'false' nao e false e roteava a mao unica
    // nos dois sentidos rio abaixo.
    if(e.bidirectional!=null&&typeof e.bidirectional!=='boolean')
      erros.push(`bidirectional invalido: ${e.id}:${e.bidirectional}`);
    if(e.kind==='crossing'){
      crossings++;
      const regra=regraControleTravessia(e);
      if(regra.source!=='control'||!regra.valido)
        erros.push(`travessia sem control válido (${regra.motivo??regra.source}): ${e.crossing_id??e.id}`);
      else{
        porRegra[regra.rule]++;
        if(regra.rule==='wait_signal_phase')sinalizadas++;
        if(regra.rule==='gap_acceptance'&&e.espera_observacao_s!=null&&
           !(Number.isFinite(e.espera_observacao_s)&&e.espera_observacao_s>=0
             &&e.espera_observacao_s<=ESPERA_OBSERVACAO_MAX_S))
          erros.push(`espera_observacao_s invalida: ${e.crossing_id??e.id}`);
        if(regra.rule==='gap_acceptance'&&e.espera_observacao_s==null)
          avisos.push(`travessia sem espera_observacao_s declarada (padrao ${ESPERA_OBSERVACAO_S} s): ${e.crossing_id??e.id}`);
        if(regra.rule==='gap_acceptance'&&e.ped_phase_min_s!=null)
          erros.push(`travessia gap_acceptance com ped_phase_min_s: ${e.crossing_id??e.id}`);
        if(regra.rule==='do_not_cross')
          avisos.push(`travessia do_not_cross fora da rota: ${e.crossing_id??e.id}`);
      }
      if(e.approved===true)avisos.push(`travessia aprovada no dado: ${e.crossing_id??e.id}`);
    }
  }
  for(const s of stopsBrutos??[]){
    if(!nodes.has(s?.pedestrian_node_id))erros.push(`parada sem nó pedonal: ${s?.stop_id}`);
    if(s?.sidewalk_node_id&&!nodes.has(s.sidewalk_node_id))erros.push(`parada sem nó de calçada: ${s.stop_id}`);
  }
  if(doc?.validation?.paradas_todas_alcancaveis!==true)
    avisos.push('paradas não declaradas todas alcançáveis na rede');
  return {ok:erros.length===0,erros,avisos,nodes:nodes.size,edges:ids.size,
    crossings,sinalizadas,semSinal:porRegra.gap_acceptance,
    travessias_por_regra:porRegra,
    paradas:stopsBrutos?stopsBrutos.length:0};
}

// Rede de calçada -> grafo pedestrian-runtime-v1 do NPCGrafo.
// kind sidewalk/corner-link/platform-access anda como calçada; crossing
// carrega control/crossing_time_min_s intactos e a espera deriva da
// regra declarada, não da presença/ausência de signal_group.
export function grafoNPCDaCalcada(doc){
  const v=validarRedeCalcada(doc);
  if(!v.ok)throw new Error(v.erros.join('; '));
  // Fotografia unica das listas (mesma regua do validar): reler
  // doc.nodes/edges/stops crus aqui deixava getter mutante trocar a
  // lista validada por revogada (lancava o erro cru) ou esparsa de
  // dezenas de milhoes (grafo com 20M de nos fingindo cobertura).
  // Ilegivel na releitura reprova nomeado, igual ao validar.
  const lerDoc=campo=>{try{return doc?.[campo];}catch{return undefined;}};
  const nodesFoto=listaCalcada(lerDoc('nodes'));
  const edgesFoto=listaCalcada(lerDoc('edges'));
  const stopsBrutos=lerDoc('stops');
  const stopsFoto=stopsBrutos==null?[]:listaCalcada(stopsBrutos);
  if(!nodesFoto)throw new Error('nodes nao e lista');
  if(!edgesFoto)throw new Error('edges nao e lista');
  if(!stopsFoto)throw new Error('stops nao e lista');
  const edges=edgesFoto.map(e=>{
    const base={id:e.id,from:e.from,to:e.to,
      kind:e.kind==='crossing'?'crossing':'sidewalk',
      cost_m:e.length_m??undefined,
      width_m:e.width_m??undefined,
      access:e.access??'candidate',
      approved:e.approved===true,
      // Mao unica declarada viaja: descartar o campo fazia o
      // GrafoNPC rotear a aresta nos dois sentidos.
      ...(e.bidirectional!=null?{bidirectional:e.bidirectional}:{}),
      support:e.support??'pending'};
    if(e.kind!=='crossing')return {...base,origem_kind:e.kind};
    const regra=regraControleTravessia(e);
    const comum={...base,signal_group:e.signal_group??null,
      crossing_id:e.crossing_id??e.id,classification:e.classification??null,
      control:e.control?{...e.control}:null,control_rule:regra.rule,
      crossing_time_min_s:e.crossing_time_min_s??null,
      ped_phase_min_s:e.ped_phase_min_s??null};
    if(regra.rule==='wait_signal_phase')return {...comum,espera:'sinal'};
    if(regra.rule==='gap_acceptance')
      return {...comum,espera:'observacao-trafego',
        espera_observacao_s:e.espera_observacao_s??ESPERA_OBSERVACAO_S,
        exige_trafego_livre:true};
    return {...comum,espera:'bloqueada-controle'};
  });
  return {schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
    approved:doc.approved===true,status:doc.status??'candidate',
    source_schema:doc.schema,
    nodes:nodesFoto.map(n=>({id:n.id,position:n.position.slice(),
      kind:n.kind,support:n.support??'pending',
      ...(n.stop_id?{stop_id:n.stop_id}:{})})),
    edges,
    spawns:stopsFoto.map(s=>({node_id:s.pedestrian_node_id,
      stop_id:s.stop_id,rate_per_min:2}))};
}

// Pares parada->parada determinísticos: ciclo pelas paradas na ordem do
// dado. Lane e relativa ao heading (npcGrafo._comLane): sinal igual =
// todos encostam no mesmo lado do sentido de marcha, entao sentidos
// opostos passam em lados fisicos opostos. Alternar o sinal colocava
// opostos no MESMO lado fisico e gerava o frente a frente da sw-20
// (medido 2026-12-14: npc1 sem-rota ~86 s de sim).
// Rota é conferida no grafo; par sem rota não entra (sem spawn inventado).
export function paresParadasCalcada(doc,quantidade=6){
  if(!Number.isInteger(quantidade)||quantidade<1)
    return {pares:[],grafo:grafoNPCDaCalcada(doc),motivo:'quantidade-pares-calcada-invalida:'+quantidade};
  const grafo=grafoNPCDaCalcada(doc);
  const graph=new GrafoNPC(grafo);
  // Mesma fotografia: stops mutante gigante/revogado na releitura
  // vale sem paradas declaradas, nunca iteracao crua pos-validar.
  let stopsBrutos;try{stopsBrutos=doc?.stops;}catch{stopsBrutos=undefined;}
  const paradas=(stopsBrutos==null?[]:listaCalcada(stopsBrutos)??[])
    .map(s=>s?.pedestrian_node_id);
  const pares=[];
  if(paradas.length<2)return {pares,grafo};
  for(let i=0;pares.length<quantidade&&i<quantidade*paradas.length;i++){
    const origem=paradas[i%paradas.length];
    const destino=paradas[(i+1+Math.floor(i/paradas.length))%paradas.length];
    if(origem===destino)continue;
    const rota=graph.rota(origem,destino);
    if(!rota)continue;
    pares.push({origem,destino,cost_m:Math.round(rota.cost_m*10)/10,
      travessias:rota.edges.filter(e=>e.kind==='crossing').length,
      travessias_sinalizadas:rota.edges.filter(e=>regraControleTravessia(e).rule==='wait_signal_phase').length,
      travessias_brecha:rota.edges.filter(e=>regraControleTravessia(e).rule==='gap_acceptance').length,
      lane:.35,delay_s:pares.length*2});
  }
  return {pares,grafo};
}

// Leitura protegida campo a campo, uma única vez (mesma régua dos
// demais preparadores): getter hostil nas opções derrubava a fonte
// inteira com o erro cru, apagando o campo são ao lado — doc ilegível
// não caía no fallback declarado e config ilegível derrubava até a
// rede válida, que nem usa config. Campo ilegível vale o padrão
// declarado dele (doc ausente, quantidade 6, config ausente).
const campoCalcada=(opcoes,chave,padrao)=>{
  try{const valor=opcoes?.[chave];return valor===undefined?padrao:valor;}
  catch{return padrao;}
};

// Fonte opt-in (?npc=calcada): válida entra com pares parada->parada;
// qualquer falha cai para o slice COM motivo declarado, igual ao real.
export function prepararFonteCalcada(opcoes={}){
  const doc=campoCalcada(opcoes,'doc',null);
  const config=campoCalcada(opcoes,'config',undefined);
  let quantidade=campoCalcada(opcoes,'quantidade',6);
  const fallback=motivo=>{
    const grafo=grafoDoSliceUrbano(config);
    return {fonte:'slice-urbano',motivo,grafo,
      pares:Array.from({length:quantidade},(_,i)=>i%2===0
        ?{origem:'calcada-a-10m',destino:'calcada-b-10m'}
        :{origem:'calcada-b-10m',destino:'calcada-a-10m'}),
      resumo:{fonte:'slice-urbano',motivo,nodes:grafo.nodes.length,
        edges:grafo.edges.length,approved:false}};
  };
  if(!Number.isInteger(quantidade)||quantidade<1){
    quantidade=6;return fallback('quantidade-calcada-invalida: usando 6 pares do slice');}
  if(!doc)return fallback('rede de calçada não carregada');
  const v=validarRedeCalcada(doc);
  if(!v.ok)return fallback(`rede de calçada inválida: ${v.erros[0]}`);
  const {pares,grafo}=paresParadasCalcada(doc,quantidade);
  const vg=validarGrafoNPC(grafo);
  if(!vg.ok)return fallback(`grafo da calçada inválido: ${vg.erros[0]}`);
  if(!pares.length)return fallback('sem rota parada->parada na rede de calçada');
  return {fonte:'rede-calcada',motivo:null,grafo,pares,
    resumo:{fonte:'rede-calcada',motivo:null,nodes:grafo.nodes.length,
      edges:grafo.edges.length,approved:grafo.approved,
      status:grafo.status,crossings:v.crossings,
      travessias_sinalizadas:v.sinalizadas,
      travessias_sem_sinal:v.semSinal,
      travessias_por_regra:v.travessias_por_regra,
      espera_observacao_s:ESPERA_OBSERVACAO_S,
      paradas:v.paradas,
      pares:pares.map(p=>({origem:p.origem,destino:p.destino,
        cost_m:p.cost_m,travessias:p.travessias,
        travessias_sinalizadas:p.travessias_sinalizadas,
        travessias_brecha:p.travessias_brecha,
        delay_s:p.delay_s,lane:p.lane}))}};
}

// Loader do runtime: nunca lança; falha vira resumo honesto.
export async function carregarRedeCalcada(fetchFn,url='/data/sidewalk-network.json'){
  try{
    const resp=await fetchFn(url);
    // ok so vale booleano true: 'false'/1/[] (truthy) carregavam a
    // rede de uma resposta HTTP de erro com JSON valido.
    if(resp?.ok!==true)return {doc:null,resumo:{loaded:false,url,error:`HTTP ${resp?.status??'sem resposta'}`}};
    // Parser estrito SSOT: resp.json() cru lavava "approved" duplicado.
    const doc=parseJsonEstrito(await resp.text());
    const v=validarRedeCalcada(doc);
    if(!v.ok)return {doc:null,resumo:{loaded:false,url,error:v.erros[0]}};
    return {doc,resumo:{loaded:true,url,nodes:v.nodes,edges:v.edges,
      crossings:v.crossings,travessias_sinalizadas:v.sinalizadas,
      travessias_sem_sinal:v.semSinal,travessias_por_regra:v.travessias_por_regra,paradas:v.paradas,
      approved:doc.approved===true,status:doc.status??null}};
  }catch(error){
    return {doc:null,resumo:{loaded:false,url,error:mensagemDeErro(error)}};
  }
}
