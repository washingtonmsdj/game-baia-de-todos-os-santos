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
  regraControleTravessia} from './npcGrafo.js';

// Padrao declarado p/ dado antigo sem o campo; o gerador declara
// espera_observacao_s=1 nas gap_acceptance (A/B 2026-12-15:
// 0/1/2 s -> espera ped 152,2/163,2/186,4 s, seguranca igual).
export const ESPERA_OBSERVACAO_S=1;

const finite3=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);

export function validarRedeCalcada(doc){
  const erros=[],avisos=[];
  if(doc?.schema!=='boas/sidewalk-network-v1')erros.push('schema boas/sidewalk-network-v1 ausente');
  if(doc?.coordinate_space!=='X,Z,-Y')erros.push('coordinate_space deve ser X,Z,-Y');
  const nodes=new Map();
  for(const n of doc?.nodes??[]){
    if(!n.id||nodes.has(n.id))erros.push(`nó inválido/duplicado: ${n.id}`);
    if(!finite3(n.position))erros.push(`posição inválida: ${n.id}`);
    nodes.set(n.id,n);
  }
  if(nodes.size<2)erros.push('rede precisa de ao menos 2 nós');
  const ids=new Set();let crossings=0,sinalizadas=0;
  const porRegra={wait_signal_phase:0,gap_acceptance:0,do_not_cross:0};
  for(const e of doc?.edges??[]){
    if(!e.id||ids.has(e.id))erros.push(`aresta inválida/duplicada: ${e.id}`);
    ids.add(e.id);
    if(!nodes.has(e.from)||!nodes.has(e.to))erros.push(`aresta sem nó: ${e.id}`);
    if(e.from===e.to)erros.push(`aresta laço: ${e.id}`);
    if(e.kind==='crossing'){
      crossings++;
      const regra=regraControleTravessia(e);
      if(regra.source!=='control'||!regra.valido)
        erros.push(`travessia sem control válido (${regra.motivo??regra.source}): ${e.crossing_id??e.id}`);
      else{
        porRegra[regra.rule]++;
        if(regra.rule==='wait_signal_phase')sinalizadas++;
        if(regra.rule==='gap_acceptance'&&e.espera_observacao_s!=null&&
           !(Number.isFinite(e.espera_observacao_s)&&e.espera_observacao_s>=0))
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
  for(const s of doc?.stops??[]){
    if(!nodes.has(s.pedestrian_node_id))erros.push(`parada sem nó pedonal: ${s.stop_id}`);
    if(s.sidewalk_node_id&&!nodes.has(s.sidewalk_node_id))erros.push(`parada sem nó de calçada: ${s.stop_id}`);
  }
  if(doc?.validation?.paradas_todas_alcancaveis!==true)
    avisos.push('paradas não declaradas todas alcançáveis na rede');
  return {ok:erros.length===0,erros,avisos,nodes:nodes.size,edges:ids.size,
    crossings,sinalizadas,semSinal:porRegra.gap_acceptance,
    travessias_por_regra:porRegra,
    paradas:(doc?.stops??[]).length};
}

// Rede de calçada -> grafo pedestrian-runtime-v1 do NPCGrafo.
// kind sidewalk/corner-link/platform-access anda como calçada; crossing
// carrega control/crossing_time_min_s intactos e a espera deriva da
// regra declarada, não da presença/ausência de signal_group.
export function grafoNPCDaCalcada(doc){
  const v=validarRedeCalcada(doc);
  if(!v.ok)throw new Error(v.erros.join('; '));
  const edges=doc.edges.map(e=>{
    const base={id:e.id,from:e.from,to:e.to,
      kind:e.kind==='crossing'?'crossing':'sidewalk',
      cost_m:e.length_m??undefined,
      width_m:e.width_m??undefined,
      access:e.access??'candidate',
      approved:e.approved===true,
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
    nodes:doc.nodes.map(n=>({id:n.id,position:n.position.slice(),
      kind:n.kind,support:n.support??'pending',
      ...(n.stop_id?{stop_id:n.stop_id}:{})})),
    edges,
    spawns:(doc.stops??[]).map(s=>({node_id:s.pedestrian_node_id,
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
  const grafo=grafoNPCDaCalcada(doc);
  const graph=new GrafoNPC(grafo);
  const paradas=(doc.stops??[]).map(s=>s.pedestrian_node_id);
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

// Fonte opt-in (?npc=calcada): válida entra com pares parada->parada;
// qualquer falha cai para o slice COM motivo declarado, igual ao real.
export function prepararFonteCalcada({doc=null,config,quantidade=6}={}){
  const fallback=motivo=>{
    const grafo=grafoDoSliceUrbano(config);
    return {fonte:'slice-urbano',motivo,grafo,
      pares:Array.from({length:quantidade},(_,i)=>i%2===0
        ?{origem:'calcada-a-10m',destino:'calcada-b-10m'}
        :{origem:'calcada-b-10m',destino:'calcada-a-10m'}),
      resumo:{fonte:'slice-urbano',motivo,nodes:grafo.nodes.length,
        edges:grafo.edges.length,approved:false}};
  };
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
    if(!resp?.ok)return {doc:null,resumo:{loaded:false,url,error:`HTTP ${resp?.status??'sem resposta'}`}};
    const doc=await resp.json();
    const v=validarRedeCalcada(doc);
    if(!v.ok)return {doc:null,resumo:{loaded:false,url,error:v.erros[0]}};
    return {doc,resumo:{loaded:true,url,nodes:v.nodes,edges:v.edges,
      crossings:v.crossings,travessias_sinalizadas:v.sinalizadas,
      travessias_sem_sinal:v.semSinal,travessias_por_regra:v.travessias_por_regra,paradas:v.paradas,
      approved:doc.approved===true,status:doc.status??null}};
  }catch(error){
    return {doc:null,resumo:{loaded:false,url,error:String(error?.message??error)}};
  }
}
