// Bay of All Saints — vida da cidade: rotinas NPC praca/mercado, engine-neutro.
// NPC nao e so ida-e-volta: tem papel, destino com sentido (Praca Cairu,
// Mercado Modelo, Elevador Lacerda), fica um tempo fazendo algo (comprando,
// conversando, passeando, esperando o elevador) e segue andando para o
// proximo ponto. Sem teleporte: toda perna e rota real no grafo pedonal.
// POIs sao os marcos reais de public/data/marcos.json (boas/marcos-v1,
// candidate, approved=false); o no usado e o no do grafo mais perto do
// marco, com distancia declarada e teto — marco longe do grafo nao vira
// rotina inventada, vira motivo declarado.
import {posicaoValida} from './npcGrafo.js';
export const POIS_ROTINA=[
  {id:'praca-cairu',label:'Praça Cairu',position:[-110.74,8.711,-103.22]},
  {id:'mercado-modelo',label:'Mercado Modelo',position:[-115.563,16.826,-174.234]},
  {id:'elevador-lacerda',label:'Elevador Lacerda',position:[-47.192,62.787,-50.104]},
];
// Papeis: sequencia de paradas com atividade e permanencia (dwell).
// Tempos sao de simulação; variacao deterministica por NPC evita sincronia.
const PAPEIS=[
  {papel:'feirante',passos:[
    {poi:'mercado-modelo',atividade:'atendendo-banca',dwell_s:50},
    {poi:'praca-cairu',atividade:'conversando',dwell_s:25},
    {poi:'mercado-modelo',atividade:'comprando',dwell_s:35}]},
  {papel:'compradora',passos:[
    {poi:'praca-cairu',atividade:'passeando',dwell_s:20},
    {poi:'mercado-modelo',atividade:'comprando',dwell_s:45},
    {poi:'elevador-lacerda',atividade:'esperando-elevador',dwell_s:30}]},
  {papel:'turista',passos:[
    {poi:'elevador-lacerda',atividade:'observando-baia',dwell_s:35},
    {poi:'praca-cairu',atividade:'passeando',dwell_s:30},
    {poi:'mercado-modelo',atividade:'comprando',dwell_s:40}]},
  {papel:'morador',passos:[
    {poi:'praca-cairu',atividade:'conversando',dwell_s:40},
    {poi:'mercado-modelo',atividade:'comprando',dwell_s:25},
    {poi:'praca-cairu',atividade:'passeando',dwell_s:20}]},
];
const distXZ=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
// Posicao pela regua SSOT do grafo (posicaoValida: por indice, sem
// buraco esparso, teto de coordenada 50 km): finito absurdo (1e308)
// passava no finite3 local e a distancia do POI transbordava p/
// Infinity no rejeitado (JSON null) em vez de poi ausente nomeado.
const dist3=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const arred1=v=>Math.round(v*10)/10;

// POIs a partir de marcos.json (SSOT): aceita o documento cru
// ({marcos:[{id,label,position}]}) ou o resultado de validarMarcos
// ({loaded,marcos:[...]}). Documento presente mas sem um dos ids =
// falha declarada (nao cai para o hardcoded em silencio); so a
// ausencia do documento usa POIS_ROTINA, com motivo no resumo.
export function poisRotinaDeMarcos(marcosDoc=null){
  if(!marcosDoc)return {pois:POIS_ROTINA,fonte:'hardcoded-fallback',
    motivo:'marcosDoc ausente: POIS_ROTINA hardcoded',approved:false};
  const lista=Array.isArray(marcosDoc.marcos)?marcosDoc.marcos:null;
  // loaded presente so vale booleano true (resultado de
  // validarMarcos); documento cru nao traz o campo e segue aceito.
  // 'false'/0/1/[] passavam pelo ===false e rotina nascia de
  // documento declarado nao carregado, mesma familia ja fechada
  // no minimapa/marcosReais.
  if(!lista||(marcosDoc.loaded!==undefined&&marcosDoc.loaded!==true))
    return {pois:[],fonte:'marcos-json',approved:false,
      motivo:'marcosDoc invalido: '+(marcosDoc.motivo??'sem lista de marcos')};
  const porId=new Map(),duplicados=[];
  for(const m of lista){if(porId.has(m?.id))duplicados.push(m.id);else porId.set(m?.id,m);}
  const dupRotina=duplicados.filter(id=>POIS_ROTINA.some(r=>r.id===id));
  if(dupRotina.length)return {pois:[],fonte:'marcos-json',approved:marcosDoc.approved===true,
    motivo:'poi-duplicado-marcos:'+[...new Set(dupRotina)].join(',')};
  const pois=[],ausentes=[];
  for(const ref of POIS_ROTINA){
    const m=porId.get(ref.id);
    const p=m?.position;
    if(!m||!posicaoValida(p)){ausentes.push(ref.id);continue;}
    pois.push({id:ref.id,label:m.label??ref.label,position:p.slice()});
  }
  if(ausentes.length)return {pois,fonte:'marcos-json',approved:marcosDoc.approved===true,
    motivo:'poi-ausente-marcos:'+ausentes.join(',')};
  return {pois,fonte:'marcos-json',motivo:null,approved:marcosDoc.approved===true};
}

// Resolve cada POI para o no mais perto do grafo em XZ, com teto de
// distancia. XZ de proposito: o marco do Lacerda esta no topo da torre
// (Y~62,8) e o no pedonal certo e o da base/praca — ΔY e declarado no
// resultado, nao reprova nem escolhe no da Cidade Alta por proximidade
// 3D espuria. componente (Set de ids roteaveis) opcional: POI fora dela
// e rejeitado com motivo, sem snap.
export function resolverPoisRotina(graph,pois=POIS_ROTINA,maxDistM=40,opcoes={}){
  const {componente=null}=opcoes??{};
  const nodes=[...graph.nodes.values()].filter(n=>posicaoValida(n?.position));
  const resolvidos=[],rejeitados=[];
  // Teto NaN desligava a comparacao (dist>NaN e falso) e POI a 14 km
  // snapava no no mais perto como se estivesse no marco.
  const tetoValido=Number.isFinite(maxDistM)&&maxDistM>=0;
  for(const poi of pois){
    if(!tetoValido){rejeitados.push({id:poi.id,distancia_m:null,motivo:'max-distancia-invalida:'+maxDistM});continue;}
    if(!posicaoValida(poi.position)){
      rejeitados.push({id:poi.id,distancia_m:null,motivo:'poi-posicao-invalida'});continue;}
    let melhor=null,melhorDist=Infinity;
    for(const n of nodes){const d=distXZ(n.position,poi.position);if(d<melhorDist){melhorDist=d;melhor=n;}}
    if(!melhor||melhorDist>maxDistM){rejeitados.push({id:poi.id,distancia_m:arred1(melhorDist),motivo:'sem-no-do-grafo-perto-do-marco'});continue;}
    const deltaY=arred1(melhor.position[1]-poi.position[1]);
    if(componente&&!componente.has(melhor.id)){
      rejeitados.push({id:poi.id,node:melhor.id,distancia_m:arred1(melhorDist),
        delta_y_m:deltaY,motivo:'poi-fora-da-maior-componente-roteavel'});continue;}
    resolvidos.push({...poi,node:melhor.id,distancia_m:arred1(melhorDist),
      delta_y_m:deltaY,naMaiorComponente:componente?true:null});
  }
  return {pois:resolvidos,rejeitados};
}

// Monta as rotinas validando rota real entre paradas consecutivas (inclusive
// o fechamento do ciclo). Sem rota, a rotina nao entra: motivo declarado.
// marcosDoc opcional (SSOT dos POIs); componente opcional restringe o
// no do POI a maior componente roteavel da fonte.
export function criarRotinasNPC(graph,quantidade=4,marcosDoc=null,opcoes={}){
  const {componente=null}=opcoes??{};
  // NaN/0/-1 devolvia ok:true com 0 rotinas (cidade sem vida em silencio);
  // 2.5 arredondava para 3 sem declarar.
  if(!Number.isInteger(quantidade)||quantidade<1){
    const motivo='quantidade-rotinas-invalida:'+quantidade;
    return {ok:false,motivo,pois:[],rejeitados:[],rotinas:[],
      resumo:{ok:false,motivo,poisFonte:null}};}
  const fontePois=poisRotinaDeMarcos(marcosDoc);
  if(fontePois.motivo&&fontePois.fonte==='marcos-json')
    return {ok:false,motivo:fontePois.motivo,pois:[],rejeitados:[],rotinas:[],
      resumo:{ok:false,motivo:fontePois.motivo,poisFonte:fontePois.fonte}};
  const {pois,rejeitados}=resolverPoisRotina(graph,fontePois.pois,40,{componente});
  const porId=new Map(pois.map(p=>[p.id,p]));
  if(rejeitados.length)return {ok:false,motivo:'poi-sem-no:'+rejeitados.map(r=>r.id).join(','),pois,rejeitados,rotinas:[],
    resumo:{ok:false,motivo:'poi-sem-no:'+rejeitados.map(r=>r.id).join(','),poisFonte:fontePois.fonte,rejeitados}};
  // Pernas entre POIs com comprimento geometrico e custo de rota,
  // cacheadas por par dirigido (3 POIs = no maximo 6 rotas).
  const cachePernas=new Map();
  const perna=(dePoi,paraPoi)=>{
    const chave=dePoi+'>'+paraPoi;
    if(!cachePernas.has(chave)){
      const a=porId.get(dePoi),b=porId.get(paraPoi);
      const rota=a.node===b.node?{nodes:[a.node],edges:[],cost_m:0}:graph.rota(a.node,b.node);
      let comprimento=0;
      if(rota)for(let k=0;k<rota.edges.length;k++)
        comprimento+=dist3(graph.nodes.get(rota.nodes[k]).position,
          graph.nodes.get(rota.nodes[k+1]).position);
      cachePernas.set(chave,rota?{de:dePoi,para:paraPoi,
        comprimento_m:arred1(comprimento),cost_m:arred1(rota.cost_m),
        travessias:rota.edges.filter(e=>e.kind==='crossing').length}:null);
    }
    return cachePernas.get(chave);
  };
  const rotinas=[];
  for(let i=0;i<quantidade;i++){
    const def=PAPEIS[i%PAPEIS.length];
    const passos=def.passos.map(p=>({...p,node:porId.get(p.poi).node,
      dwell_s:Math.round(p.dwell_s*(0.8+0.15*(i%3)))}));
    let valida=true;
    for(let k=0;k<passos.length;k++){
      const a=passos[k],b=passos[(k+1)%passos.length];
      if(!perna(a.poi,b.poi)){valida=false;break;}
    }
    if(!valida)return {ok:false,motivo:'sem-rota-entre-pois:'+def.papel,pois,rejeitados,rotinas:[]};
    // Cada papel comeca na sua primeira parada (mercado/praca/elevador/praca):
    // cidade ja nasce com gente espalhada, nao em fila no mesmo no.
    rotinas.push({id:i,papel:def.papel,passos,indiceInicial:0});
  }
  return {ok:true,motivo:null,pois,rejeitados,rotinas,
    resumo:{ok:true,quantidade:rotinas.length,
      poisFonte:fontePois.fonte,poisMotivo:fontePois.motivo,
      pois:pois.map(p=>({id:p.id,node:p.node,distancia_m:p.distancia_m,
        delta_y_m:p.delta_y_m,naMaiorComponente:p.naMaiorComponente})),
      pernas:[...cachePernas.values()].filter(p=>p&&p.de!==p.para),
      papeis:rotinas.map(r=>r.papel)}};
}

// Maquina de estados da rotina de um NPC: parado fazendo algo (dwell) ->
// andando para a proxima parada -> chegou -> dwell de novo.
export class RotinaNPC{
  constructor(def){
    // Def vazia/indice fora da faixa quebrava em undefined no primeiro
    // comecar()/snapshot(); recusa nomeada na construcao. Por índice:
    // some pula buraco de lista esparsa e avancar() caía no undefined.
    let passosOk=Array.isArray(def?.passos)&&def.passos.length>0;
    if(passosOk)for(let i=0;i<def.passos.length;i++){
      const s=def.passos[i];
      if(!s||!Number.isFinite(s.dwell_s)||s.dwell_s<0){passosOk=false;break;}}
    if(!passosOk)
      throw new Error('rotina-npc-invalida:passos');
    const indice=def.indiceInicial??0;
    if(!Number.isInteger(indice)||indice<0||indice>=def.passos.length)
      throw new Error('rotina-npc-invalida:indiceInicial:'+indice);
    this.def=def;this.indice=indice;this.dwellRestante=0;this.chegadas=0;}
  passoAtual(){return this.def.passos[this.indice];}
  proximoPasso(){return this.def.passos[(this.indice+1)%this.def.passos.length];}
  // Comeca parado na parada inicial, ja com atividade (vida desde o boot).
  comecar(){const p=this.passoAtual();this.dwellRestante=p.dwell_s;return p;}
  // Dwell acabou: avanca o indice e devolve {de,para} para definir a rota.
  avancar(){const de=this.passoAtual();this.indice=(this.indice+1)%this.def.passos.length;
    return {de,para:this.passoAtual()};}
  // Chegou andando na parada atual: entra em dwell com a atividade dela.
  chegou(){const p=this.passoAtual();this.dwellRestante=p.dwell_s;this.chegadas++;return p;}
  snapshot(){const p=this.passoAtual();return {papel:this.def.papel,poi:p.poi,
    atividade:this.dwellRestante>0?p.atividade:'andando-para-'+p.poi,
    dwellRestante_s:Math.round(this.dwellRestante*10)/10,chegadas:this.chegadas};}
}
