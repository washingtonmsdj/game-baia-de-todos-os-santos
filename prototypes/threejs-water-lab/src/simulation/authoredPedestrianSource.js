// Bay of All Saints — fonte pedonal sobre a rede autoral (?ruas=1&npc=autoral).
// Quarta fonte do NPC, ao lado de slice/real/calçada: adaptador puro em
// runtime sobre ruasDoc.navigation ja carregado (zero fetch novo, hash/
// revisao sempre os do pacote em memoria). Deriva grafo
// boas/pedestrian-runtime-v1 sem inventar dado: largura de calcada nao
// medida e omitida, travessia sem control valido recusa a fonte inteira
// (fail-closed, contrato nº 8), laco geometrico e descartado declarado.
// Nada e aprovado por ser usado: approved viaja como esta no documento.
// Sem Three.js/DOM/fetch — headless-testavel como as fontes irmas.
import {validarGrafoNPC,GrafoNPC,regraControleTravessia,
  COORD_MAX_M,posicaoValida,componentesPedonais,
  LISTA_GRAFO_NPC_MAX} from './npcGrafo.js';
import {criarRotinasNPC} from './npcRotinas.js';
import {spawnJogador} from './spawnNpcAutoral.js';
import {ESPERA_OBSERVACAO_S} from './sidewalkSource.js';
import {mensagemDeErro} from '../erroCore.mjs';

// Custo de rota = comprimento 3D x fator declarado (preferencia de
// Dijkstra, nao fisica nova; velocidade de andar nao muda).
export const CUSTO_TRAVESSIA_MARCADA_M=4;
export const CUSTO_TRAVESSIA_NAO_MARCADA_M=8;
export const CUSTO_DEGRAU_MEIO_FIO_M=2;
// curb_step_m=0,15 em 509/510 travessias vigentes: limiar > (nao >=)
// para o termo so morder em degrau excepcional (revisao prep-12 §3).
export const LIMIAR_DEGRAU_MEIO_FIO_M=0.15;
export const LIMIAR_INCLINACAO=0.12;
export const LANE_AUTORAL_M=0.35;
export const SPAWN_RAIO_MIN_M=6;
export const SPAWN_RAIO_MAX_M=120;
export const ROTA_PAR_MIN_M=25;
export const ROTA_PAR_MAX_M=150;
export const MAIOR_COMPONENTE_MIN_PCT=90;

// Leitura protegida campo a campo, uma unica vez (mesma regua de
// npcRotinas/npcGrafo): getter hostil no doc/nav/no/aresta lancava o
// erro cru na exportacao direta e getter mutante validava um dado e
// publicava outro. Ilegivel vale ausente; o fotografado e o usado.
const ILEGIVEL=Symbol('ilegivel');
const lerCampoAutoral=(obj,campo)=>{
  try{return obj?.[campo];}catch{return ILEGIVEL;}
};
// Rotulo de motivo so ecoa primitivo seguro (Symbol/objeto lancava
// TypeError na interpolacao e quebrava a serializacao do resumo).
const rotuloAutoral=v=>typeof v==='string'||Number.isFinite(v)?v:'ilegivel';
// Lista fotografada por indice: nao-array/revogada vale null, item
// hostil/buraco vale ausente sem apagar o vizinho sao. Acima do
// teto SSOT do grafo vale null inteiro (recusa nomeada/conflito
// desconhecido), nunca truncada: navigation esparsa gigante
// fotografava buraco por segundos antes de recusar.
const itensAutorais=v=>{
  let ehLista=false;
  try{ehLista=Array.isArray(v);}catch{return null;}
  if(!ehLista)return null;
  const tamanho=lerCampoAutoral(v,'length');
  if(!Number.isSafeInteger(tamanho)||tamanho<0
    ||tamanho>LISTA_GRAFO_NPC_MAX)return null;
  const itens=[];
  for(let i=0;i<tamanho;i++){
    const item=lerCampoAutoral(v,i);
    itens.push(item===ILEGIVEL?undefined:item);
  }
  return itens;
};
// Posicao fotografada indice a indice (buraco/hostil vale ausente).
const fotoPosicaoAutoral=p=>{
  const itens=itensAutorais(p);
  return itens&&itens.length===3?itens:null;
};
const finite3=p=>p!==null&&[0,1,2].every(i=>Number.isFinite(p[i]));
const distXZ=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const dist3=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const arred1=v=>Math.round(v*10)/10;
// Hash estavel (FNV-1a) p/ ordenacao deterministica sem RNG e sem
// depender da ordem do JSON.
function hashEstavel(texto){
  let h=0x811c9dc5;
  for(let i=0;i<texto.length;i++){h^=texto.charCodeAt(i);h=Math.imul(h,0x01000193);}
  return h>>>0;
}

export function custoArestaAutoral(edge,fromPos,toPos){
  const comprimento=dist3(fromPos,toPos);
  let custo=comprimento;
  const inclinacao=comprimento>0?Math.abs(toPos[1]-fromPos[1])/comprimento:0;
  if(inclinacao>LIMIAR_INCLINACAO)custo*=1+inclinacao;
  if(lerCampoAutoral(edge,'kind')==='crossing')
    custo+=lerCampoAutoral(edge,'marking')==='marked'
      ?CUSTO_TRAVESSIA_MARCADA_M:CUSTO_TRAVESSIA_NAO_MARCADA_M;
  const degrau=lerCampoAutoral(edge,'curb_step_m');
  if(Number.isFinite(degrau)&&degrau>LIMIAR_DEGRAU_MEIO_FIO_M)
    custo+=CUSTO_DEGRAU_MEIO_FIO_M;
  return custo;
}

// Componentes sobre arestas ROTEAVEIS: fonte unica em npcGrafo.js
// (componentesPedonais) — a componente topologica inclui bolsos que
// o NPC nao alcanca andando (99,56% x 99,03% roteavel no vigente).
export const componentesRoteaveis=componentesPedonais;

// navigation -> grafo pedestrian-runtime-v1. Recusa declarada
// ({ok:false,motivo}) em vez de grafo meio-valido: quem chama decide o
// fallback sabendo o motivo. ruasFonte e o ruasResumo.fonte do main
// ('rede' | 'corredor' | null): corredor nao vira rede global por
// omissao — sem Cairu/Mercado/costura ele mentiria como fonte autoral.
export function grafoNPCDaRedeAutoral(ruasDoc,opcoes={}){
  const ruasFonteBruta=lerCampoAutoral(opcoes,'ruasFonte');
  const ruasFonte=ruasFonteBruta===ILEGIVEL?null:ruasFonteBruta??null;
  const recusado=(motivo,extra={})=>({ok:false,motivo,grafo:null,
    resumo:{fonte:'rede-autoral',recusada:true,motivo,approved:false,...extra}});
  // Doc/nav fotografados campo a campo: o conferido e o publicado.
  const docId=lerCampoAutoral(ruasDoc,'id');
  const docApproved=lerCampoAutoral(ruasDoc,'approved')===true;
  const docStatus=lerCampoAutoral(ruasDoc,'status');
  const docSchema=lerCampoAutoral(ruasDoc,'schema');
  const nav=lerCampoAutoral(ruasDoc,'navigation');
  const navNodes=nav===ILEGIVEL?null:itensAutorais(lerCampoAutoral(nav,'nodes'));
  const navEdges=nav===ILEGIVEL?null:itensAutorais(lerCampoAutoral(nav,'edges'));
  if(!navNodes||!navEdges)
    return recusado('ruas-sem-rede-global:ausente');
  if(ruasFonte!=null&&ruasFonte!=='rede')
    return recusado(`ruas-sem-rede-global:${rotuloAutoral(ruasFonte)}`);
  if(ruasFonte==null&&docId!=='mvp-network'&&navNodes.length<1000)
    return recusado(`ruas-sem-rede-global:${rotuloAutoral(docId??'sem-id')}-escala-${navNodes.length}-nos`);
  const nodes=new Map();
  for(const n of navNodes){
    const id=lerCampoAutoral(n,'id');
    const position=fotoPosicaoAutoral(lerCampoAutoral(n,'position'));
    const kind=lerCampoAutoral(n,'kind');
    if(!id||id===ILEGIVEL||nodes.has(id)||!finite3(position))
      return recusado(`no-autoral-invalido:${rotuloAutoral(id??'sem-id')}`);
    nodes.set(id,{id,position,kind:kind===ILEGIVEL?null:kind??null,
      access:'candidate',approved:docApproved});
  }
  const edges=[],ids=new Set(),lacosDescartados=[];
  const travessiasPorRegra={wait_signal_phase:0,gap_acceptance:0,do_not_cross:0};
  let travessiasSemContrato=0,esperaPadraoAplicada=0;
  for(const eBruta of navEdges){
    // Aresta fotografada so nos campos do contrato, uma leitura por
    // campo; ilegivel vale ausente (bidirectional ilegivel reprova
    // nomeado no gate, nao vira mao dupla por omissao).
    const campo=nome=>{
      const valor=lerCampoAutoral(eBruta,nome);
      return valor===ILEGIVEL?undefined:valor;
    };
    const controlBruto=campo('control');
    let control=null;
    if(controlBruto&&typeof controlBruto==='object'){
      let chaves=[];
      try{chaves=Object.keys(controlBruto);}catch{chaves=[];}
      control={};
      for(const chave of chaves){
        const valor=lerCampoAutoral(controlBruto,chave);
        if(valor!==ILEGIVEL)control[chave]=valor;
      }
    }
    const bidirectionalBruto=lerCampoAutoral(eBruta,'bidirectional');
    const e={id:campo('id'),from:campo('from'),to:campo('to'),
      kind:campo('kind'),access:campo('access'),
      approved:campo('approved'),bidirectional:bidirectionalBruto,
      marking:campo('marking'),classification:campo('classification'),
      signal_group:campo('signal_group'),control,
      crossing_time_min_s:campo('crossing_time_min_s'),
      ped_phase_min_s:campo('ped_phase_min_s'),
      espera_observacao_s:campo('espera_observacao_s'),
      width_m:campo('width_m'),width_status:campo('width_status'),
      curb_step_m:campo('curb_step_m'),
      conflict_lane_ids:itensAutorais(campo('conflict_lane_ids'))};
    // Id so texto/numero viaja; outro tipo sintetiza declarado em
    // vez de quebrar motivo/resumo (validarGrafoNPC reprovaria).
    const idDeclarado=typeof e.id==='string'||Number.isFinite(e.id)?e.id:null;
    if(!nodes.has(e.from)||!nodes.has(e.to))
      return recusado(`aresta-autoral-sem-no:${idDeclarado??`${rotuloAutoral(e.from)}>${rotuloAutoral(e.to)}`}`);
    // Vocabulario do navigation vigente: sidewalk/corner/crossing
    // (+ crossing_unmarked legado, recusado sem contrato abaixo).
    // Kind fora dele ('crossingg', 'road', null) caia no ramo da
    // calcada e roteava sem controle de travessia — fail-open.
    if(!['sidewalk','corner','crossing','crossing_unmarked'].includes(e.kind))
      return recusado(`aresta-autoral-kind-invalido:${idDeclarado??`${rotuloAutoral(e.from)}>${rotuloAutoral(e.to)}`}:${rotuloAutoral(e.kind)}`);
    // Laco (from===to): ruido geometrico sem efeito de rota, divida do
    // gerador — descarta declarado, nao recusa a fonte (revisao §2.1).
    if(e.from===e.to){
      lacosDescartados.push(idDeclarado
        ??`nav:${e.kind}:${rotuloAutoral(e.from)}>${rotuloAutoral(e.to)}`);
      continue;
    }
    const id=idDeclarado??`nav:${e.kind}:${rotuloAutoral(e.from)}>${rotuloAutoral(e.to)}`;
    if(ids.has(id))return recusado(`id-aresta-autoral-colidiu:${id}`);
    ids.add(id);
    const fromPos=nodes.get(e.from).position,toPos=nodes.get(e.to).position;
    const base={id,from:e.from,to:e.to,kind:e.kind,
      cost_m:custoArestaAutoral(e,fromPos,toPos),
      comprimento_m:arred1(dist3(fromPos,toPos)),
      access:e.access??'candidate',approved:e.approved===true,
      // Mao unica declarada viaja (idem calcada): sem o campo o
      // GrafoNPC roteava nos dois sentidos; nao-booleano reprova
      // no validarGrafoNPC abaixo, sem coercao.
      ...(e.bidirectional!=null?{bidirectional:e.bidirectional}:{})};
    if(e.kind==='crossing'||e.kind==='crossing_unmarked'){
      const regra=regraControleTravessia(e);
      if(e.kind!=='crossing'||!regra.valido||regra.source!=='control'){
        travessiasSemContrato++;continue;
      }
      travessiasPorRegra[regra.rule]++;
      const espera=e.espera_observacao_s??(regra.rule==='gap_acceptance'?ESPERA_OBSERVACAO_S:null);
      if(regra.rule==='gap_acceptance'&&e.espera_observacao_s==null)esperaPadraoAplicada++;
      edges.push({...base,
        marking:e.marking??null,classification:e.classification??null,
        signal_group:e.signal_group??null,
        control,control_rule:regra.rule,
        crossing_time_min_s:e.crossing_time_min_s??null,
        ped_phase_min_s:e.ped_phase_min_s??null,
        espera_observacao_s:espera,
        exige_trafego_livre:regra.rule==='gap_acceptance',
        width_m:e.width_m??undefined,width_status:e.width_status??null,
        curb_step_m:e.curb_step_m??null,
        conflict_lane_ids:e.conflict_lane_ids});
    }else{
      // Calcada/esquina/rampa: width_m omitido (nao medido na rede).
      edges.push(base);
    }
  }
  if(travessiasSemContrato)
    return recusado(`travessias-sem-contrato:${travessiasSemContrato}`,
      {travessiasPorRegra,lacosDescartados:lacosDescartados.length});
  const grafo={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
    approved:docApproved,
    status:typeof docStatus==='string'?docStatus:'candidate',
    source_schema:typeof docSchema==='string'?docSchema:null,
    source_id:typeof docId==='string'||Number.isFinite(docId)?docId:null,
    nodes:[...nodes.values()],edges,spawns:[]};
  const v=validarGrafoNPC(grafo);
  if(!v.ok)return recusado(`grafo-autoral-invalido:${v.erros[0]}`);
  const componentes=componentesRoteaveis(grafo);
  const maior=componentes[0]??[];
  const maiorPct=grafo.nodes.length?maior.length/grafo.nodes.length*100:0;
  const resumo={fonte:'rede-autoral',recusada:false,motivo:null,
    nodes:grafo.nodes.length,edges:grafo.edges.length,
    approved:grafo.approved,status:grafo.status,ruasId:grafo.source_id,
    componentes:componentes.length,maiorComponente:maior.length,
    maiorComponentePct:arred1(maiorPct),
    travessiasTotal:Object.values(travessiasPorRegra).reduce((a,b)=>a+b,0),
    travessiasPorRegra,
    travessiasCedenciaTotal:travessiasPorRegra.gap_acceptance,
    lacosDescartados:lacosDescartados.length,lacosDescartadosIds:lacosDescartados,
    larguraCalcada:'nao-medida',esperaObservacaoPadraoAplicada:esperaPadraoAplicada};
  if(maiorPct<MAIOR_COMPONENTE_MIN_PCT)
    return recusado(`maior-componente-roteavel-abaixo-${MAIOR_COMPONENTE_MIN_PCT}:${arred1(maiorPct)}%`,resumo);
  return {ok:true,motivo:null,grafo,maiorComponente:new Set(maior),resumo};
}

// Spawns por regra deterministica (id de no muda entre revisoes):
// candidatos sidewalk da maior componente a 6-120 m do jogador, grau
// >=2, espalhados por bucket de distancia x setor angular com hash
// estavel; destino com rota 25-150 m preferindo <=150 m do jogador.
// Menos pares que o pedido = recusa (nao completa com spawn longe).
export function paresSpawnAutoral(graph,maiorComponente,config,quantidade=6){
  const jogador=spawnJogador(config);
  const rejeicoes={longe:0,popIn:0,foraMaiorComponente:0,grauBaixo:0,semDestino:0};
  const buckets=[[6,30],[30,60],[60,90],[90,120.0001]];
  const celulas=new Map();
  for(const n of graph.nodes.values()){
    if(n.kind!=='sidewalk')continue;
    const d=distXZ(n.position,jogador);
    if(d<SPAWN_RAIO_MIN_M){rejeicoes.popIn++;continue;}
    if(d>SPAWN_RAIO_MAX_M){rejeicoes.longe++;continue;}
    if(!maiorComponente.has(n.id)){rejeicoes.foraMaiorComponente++;continue;}
    if((graph.adj.get(n.id)?.length??0)<2){rejeicoes.grauBaixo++;continue;}
    const bucket=buckets.findIndex(([a,b])=>d>=a&&d<b);
    const setor=Math.floor(((Math.atan2(n.position[2]-jogador[2],n.position[0]-jogador[0])
      +Math.PI)/(Math.PI/4)))%8;
    const chave=bucket+':'+setor;
    if(!celulas.has(chave))celulas.set(chave,[]);
    celulas.get(chave).push({id:n.id,distJogador:d,bucket,setor,hash:hashEstavel(n.id)});
  }
  for(const lista of celulas.values())lista.sort((a,b)=>a.hash-b.hash||a.id.localeCompare(b.id));
  // Ordem de visita das celulas: gira setor e bucket para espalhar os
  // primeiros pares em distancia e direcao ao mesmo tempo.
  const ordemCelulas=[];
  for(let r=0;r<32;r++)ordemCelulas.push(`${r%4}:${(r*3)%8}`);
  const candidatos=[];
  let rodada=0;
  while(candidatos.length<quantidade*10&&rodada<64){
    let avancou=false;
    for(const chave of ordemCelulas){
      const lista=celulas.get(chave);
      if(lista&&lista.length>rodada){candidatos.push(lista[rodada]);avancou=true;}
    }
    if(!avancou)break;
    rodada++;
  }
  const pares=[],origensUsadas=[];
  for(const cand of candidatos){
    if(pares.length>=quantidade)break;
    // Separacao minima entre origens quando ha folga de candidatos.
    const pos=graph.nodes.get(cand.id).position;
    if(origensUsadas.some(o=>distXZ(o,pos)<12)&&candidatos.length>quantidade*2)continue;
    const dist=graph.distancias(cand.id,{limiteM:ROTA_PAR_MAX_M});
    let melhor=null;
    for(const [id,cost] of dist){
      if(id===cand.id||cost<ROTA_PAR_MIN_M||cost>ROTA_PAR_MAX_M)continue;
      if(!maiorComponente.has(id))continue;
      const destinoPos=graph.nodes.get(id).position;
      const distJogadorDestino=distXZ(destinoPos,jogador);
      // Preferencia declarada: destino visivel no corredor (<=150 m do
      // jogador) e rota nao-trivial; desempate por hash estavel.
      const score=(distJogadorDestino<=150?1000:0)+Math.min(cost,120)
        -Math.max(0,distJogadorDestino-150);
      const hash=hashEstavel(cand.id+'>'+id);
      if(!melhor||score>melhor.score||(score===melhor.score&&hash<melhor.hash))
        melhor={id,cost,score,hash,distJogadorDestino};
    }
    if(!melhor){rejeicoes.semDestino++;continue;}
    const rota=graph.rota(cand.id,melhor.id);
    let comprimento=0;
    for(let k=0;k<rota.edges.length;k++)
      comprimento+=dist3(graph.nodes.get(rota.nodes[k]).position,
        graph.nodes.get(rota.nodes[k+1]).position);
    origensUsadas.push(pos);
    pares.push({origem:cand.id,destino:melhor.id,
      cost_m:arred1(rota.cost_m),comprimento_m:arred1(comprimento),
      dist_jogador_m:arred1(cand.distJogador),
      destino_dist_jogador_m:arred1(melhor.distJogadorDestino),
      bucket:cand.bucket,setor:cand.setor,
      travessias:rota.edges.filter(e=>e.kind==='crossing').length,
      lane:LANE_AUTORAL_M,delay_s:pares.length*3});
  }
  return {pares,rejeicoes,candidatos:candidatos.length};
}

// groundY do NPC autoral: amostrador (x,z)->y|null sobre as malhas
// residentes (setores do streaming; fora de cobertura = null e o
// NPCGrafo mantem a interpolacao entre nos). Cache em grade de 1 m,
// teto de correcao por passo (sem salto vertical >0,3 m/tick) e
// contadores p/ o resumo declarar correcoes/nulls/cobertura.
export const TETO_CORRECAO_GROUNDY_MAX_M=2;
// Leitura protegida campo a campo, uma unica vez (mesma regua de
// npcRotinas): getter hostil nas opcoes/posicao lancava no update
// do NPC e getter mutante validava uma celula e amostrava outra.
export function criarGroundYNPC(amostrador,opcoes={}){
  let tetoCorrecaoM=lerCampoAutoral(opcoes,'tetoCorrecaoM');
  if(tetoCorrecaoM===ILEGIVEL)tetoCorrecaoM=undefined;
  tetoCorrecaoM??=0.3;
  // Teto NaN envenenava o Y devolvido (NaN); negativo invertia o clamp
  // e o NPC saltava alem da correcao; finito absurdo (1e308) anulava o
  // clamp e o NPC teleportava vertical ate o Y amostrado. Fora do
  // dominio cai no padrao.
  if(!Number.isFinite(tetoCorrecaoM)||tetoCorrecaoM<0||
     tetoCorrecaoM>TETO_CORRECAO_GROUNDY_MAX_M)tetoCorrecaoM=0.3;
  const cache=new Map();
  const stats={ligado:typeof amostrador==='function',correcoes:0,nulls:0,
    consultas:0,cobertura:'setores-residentes',tetoCorrecaoM};
  const groundY=p=>{
    if(!stats.ligado)return null;
    // Fotografia unica da posicao: a validada e a amostrada/corrigida.
    const fotoBruta=fotoPosicaoAutoral(p);
    const foto=fotoBruta&&fotoBruta.every(v=>v!==ILEGIVEL)?fotoBruta:null;
    if(!foto||!posicaoValida(foto))return null;
    stats.consultas++;
    const chave=Math.round(foto[0])+','+Math.round(foto[2]);
    // Null NÃO entra no cache: fora de cobertura hoje pode ser setor
    // do streaming que ainda não carregou — cachear o null desligava
    // o groundY naquela célula para sempre (até o teto do cache).
    if(!cache.has(chave)){
      let y=null;
      try{y=amostrador(foto[0],foto[2]);}catch{y=null;}
      // Y amostrado absurdo (malha quebrada) entrava no cache e puxava
      // o NPC 0,3 m/tick para sempre (levitacao sem teto). Fora do
      // dominio de coordenada do grafo = sem cobertura, nao cacheia.
      if(!Number.isFinite(y)||Math.abs(y)>COORD_MAX_M){stats.nulls++;return null;}
      if(cache.size>8192)cache.clear();
      cache.set(chave,y);
    }
    const y=cache.get(chave);
    const correcao=y-foto[1];
    if(Math.abs(correcao)>0.01)stats.correcoes++;
    return foto[1]+Math.max(-tetoCorrecaoM,Math.min(tetoCorrecaoM,correcao));
  };
  return {groundY,stats};
}

// Fonte completa: grafo + pares perto do jogador + rotinas Cairu/
// Mercado/Lacerda pre-resolvidas (POIs de marcosDoc, maior componente,
// aplicadas medidas contra as origens dos pares). Rotina que nao
// aplica nao recusa a fonte — fica declarada no resumo. Recusa da
// fonte devolve fallback (se dado) com motivo fundido, ou fonte null
// declarada para o chamador cair para a fonte anterior.
export function prepararFontePedonalAutoral(opcoes={}){
  // Opcoes lidas campo a campo, uma unica vez e protegidas (mesma
  // regua de campoPedonal/campoCalcada nos preparadores irmaos):
  // getter hostil derrubava a decisao inteira com o erro cru,
  // apagando o campo sao ao lado; ilegivel vale o padrao declarado
  // dele, explicito invalido segue recusando nomeado rio abaixo.
  const campoAutoral=(chave,padrao)=>{
    const valor=lerCampoAutoral(opcoes,chave);
    return valor===undefined||valor===ILEGIVEL?padrao:valor;
  };
  const ruasDoc=campoAutoral('ruasDoc',null);
  const ruasFonte=campoAutoral('ruasFonte',null);
  const config=campoAutoral('config',undefined);
  const marcosDoc=campoAutoral('marcosDoc',null);
  const quantidade=campoAutoral('quantidade',6);
  const fallbackBruto=campoAutoral('fallback',null);
  const groundAmostrador=campoAutoral('groundAmostrador',null);
  // Fallback fotografado chave a chave: spread cru lancava em
  // getter hostil de qualquer chave e derrubava a recusa nomeada;
  // ilegivel vale ausente, revogado vale sem fallback declarado.
  const copiaProtegida=obj=>{
    if(!obj||typeof obj!=='object')return null;
    let chaves;
    try{chaves=Object.keys(obj);}catch{return null;}
    const copia={};
    for(const chave of chaves){
      const valor=lerCampoAutoral(obj,chave);
      if(valor!==undefined&&valor!==ILEGIVEL)copia[chave]=valor;
    }
    return copia;
  };
  const fallback=copiaProtegida(fallbackBruto);
  const recusar=(motivo,resumoExtra={})=>{
    const resumo={fonte:'rede-autoral',recusada:true,motivo,approved:false,...resumoExtra};
    if(fallback)return {...fallback,
      motivo:`npc=autoral recusada (${motivo}); fallback ${fallback.fonte}`,
      resumo:{...copiaProtegida(fallback.resumo),autoralRecusada:resumo}};
    return {fonte:null,motivo,grafo:null,pares:[],rotinas:null,resumo};
  };
  // Quantidade inválida recusava nada: NaN/0/-1 gerava fonte
  // 'rede-autoral' com 0 pares e o UrbanSimulation quebrava no
  // par indefinido. Fail-closed nomeado, fallback declarado.
  // Symbol/objeto na interpolacao lancava TypeError cru.
  if(!Number.isInteger(quantidade)||quantidade<1)
    return recusar('quantidade-npc-autoral-invalida:'
      +(typeof quantidade==='number'||typeof quantidade==='string'
        ?quantidade:typeof quantidade));
  let adaptado;
  try{adaptado=grafoNPCDaRedeAutoral(ruasDoc,{ruasFonte});}
  catch{return recusar('ruas-doc-ilegivel');}
  if(!adaptado.ok)return recusar(adaptado.motivo,adaptado.resumo);
  const {grafo,maiorComponente}=adaptado;
  let graph;
  try{graph=new GrafoNPC(grafo);}
  catch(e){return recusar('grafo-autoral-invalido:'+mensagemDeErro(e),adaptado.resumo);}
  let spawn;
  try{spawn=paresSpawnAutoral(graph,maiorComponente,config,quantidade);}
  catch(e){return recusar('spawn-autoral-invalido:'+mensagemDeErro(e),adaptado.resumo);}
  if(spawn.pares.length<quantidade)
    return recusar(`spawns-autorais-insuficientes:${spawn.pares.length}/${quantidade}`,
      {...adaptado.resumo,rejeicoesSpawn:spawn.rejeicoes});
  const rotinas=criarRotinasNPC(graph,4,marcosDoc,{componente:maiorComponente});
  let aplicadas=0;const primeirasParadas=[];
  if(rotinas.ok){
    for(let i=0;i<Math.min(4,spawn.pares.length);i++){
      const primeira=rotinas.rotinas[i].passos[0];
      const rota=graph.rota(spawn.pares[i].origem,primeira.node);
      let comprimento=null;
      if(rota){comprimento=0;
        for(let k=0;k<rota.edges.length;k++)
          comprimento+=dist3(graph.nodes.get(rota.nodes[k]).position,
            graph.nodes.get(rota.nodes[k+1]).position);}
      if(rota)aplicadas++;
      primeirasParadas.push({papel:rotinas.rotinas[i].papel,poi:primeira.poi,
        alcancavel:Boolean(rota),
        comprimento_m:comprimento==null?null:arred1(comprimento)});
    }
    rotinas.resumo={...rotinas.resumo,aplicadas,
      motivoNaoAplicada:aplicadas<4?'poi-inalcancavel-do-spawn-autoral':null,
      primeirasParadas,
      // NPC desce/sobe andando pela rede (ladeira), nao pela cabine.
      costuraAltaBaixa:'andando-pela-rede-autoral',
      poiLacerda:'base-cidade-baixa'};
  }
  const ground=criarGroundYNPC(groundAmostrador);
  const resumo={...adaptado.resumo,motivo:null,
    spawns:spawn.pares.map(p=>({origem:p.origem,destino:p.destino,
      cost_m:p.cost_m,comprimento_m:p.comprimento_m,
      dist_jogador_m:p.dist_jogador_m,delay_s:p.delay_s,lane:p.lane,
      travessias:p.travessias})),
    rejeicoesSpawn:spawn.rejeicoes,
    rotinasNPC:rotinas.ok?rotinas.resumo:{ok:false,motivo:rotinas.motivo,aplicadas:0},
    // Declarado, nao silencioso: geometria autoral ja traz decal/curb
    // proprios; zebra/meio-fio do slice seguem desligados com ruas.
    zebraSlice:'ausente-com-ruas-autorais',
    curbCollision:'ausente-com-ruas-autorais',
    // groundY ligado quando o chamador injeta amostrador das malhas
    // residentes; stats vivos (correcoes/nulls) no resumo. Sem
    // amostrador, declarado desligado — Y interpolado entre nos.
    groundY:ground.stats,
    // naRotaViva e medido pelo UrbanSimulation (cedenciaResumo),
    // que conhece as rotas vivas; aqui so o total do contrato.
    travessiasCedencia:{total:adaptado.resumo.travessiasCedenciaTotal,
      naRotaViva:null,motivo:'medido-no-urban-cedenciaResumo'}};
  return {fonte:'rede-autoral',motivo:null,grafo,pares:spawn.pares,
    rotinas,marcosDoc,groundY:ground.groundY,resumo};
}
