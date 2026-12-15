// Bay of All Saints — vida da cidade: rotinas NPC praca/mercado, engine-neutro.
// NPC nao e so ida-e-volta: tem papel, destino com sentido (Praca Cairu,
// Mercado Modelo, Elevador Lacerda), fica um tempo fazendo algo (comprando,
// conversando, passeando, esperando o elevador) e segue andando para o
// proximo ponto. Sem teleporte: toda perna e rota real no grafo pedonal.
// POIs sao os marcos reais de public/data/marcos.json (boas/marcos-v1,
// candidate, approved=false); o no usado e o no do grafo mais perto do
// marco, com distancia declarada e teto — marco longe do grafo nao vira
// rotina inventada, vira motivo declarado.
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

// Resolve cada POI para o no mais perto do grafo, com teto de distancia.
export function resolverPoisRotina(graph,pois=POIS_ROTINA,maxDistM=40){
  const nodes=[...graph.nodes.values()];
  const resolvidos=[],rejeitados=[];
  for(const poi of pois){
    let melhor=null,melhorDist=Infinity;
    for(const n of nodes){const d=distXZ(n.position,poi.position);if(d<melhorDist){melhorDist=d;melhor=n;}}
    if(!melhor||melhorDist>maxDistM){rejeitados.push({id:poi.id,distancia_m:Math.round(melhorDist*10)/10,motivo:'sem-no-do-grafo-perto-do-marco'});continue;}
    resolvidos.push({...poi,node:melhor.id,distancia_m:Math.round(melhorDist*10)/10});
  }
  return {pois:resolvidos,rejeitados};
}

// Monta as rotinas validando rota real entre paradas consecutivas (inclusive
// o fechamento do ciclo). Sem rota, a rotina nao entra: motivo declarado.
export function criarRotinasNPC(graph,quantidade=4){
  const {pois,rejeitados}=resolverPoisRotina(graph);
  const porId=new Map(pois.map(p=>[p.id,p]));
  if(rejeitados.length)return {ok:false,motivo:'poi-sem-no:'+rejeitados.map(r=>r.id).join(','),pois,rejeitados,rotinas:[]};
  const rotinas=[];
  for(let i=0;i<quantidade;i++){
    const def=PAPEIS[i%PAPEIS.length];
    const passos=def.passos.map(p=>({...p,node:porId.get(p.poi).node,
      dwell_s:Math.round(p.dwell_s*(0.8+0.15*(i%3)))}));
    let valida=true;
    for(let k=0;k<passos.length;k++){
      const a=passos[k],b=passos[(k+1)%passos.length];
      if(a.node!==b.node&&!graph.rota(a.node,b.node)){valida=false;break;}
    }
    if(!valida)return {ok:false,motivo:'sem-rota-entre-pois:'+def.papel,pois,rejeitados,rotinas:[]};
    // Cada papel comeca na sua primeira parada (mercado/praca/elevador/praca):
    // cidade ja nasce com gente espalhada, nao em fila no mesmo no.
    rotinas.push({id:i,papel:def.papel,passos,indiceInicial:0});
  }
  return {ok:true,motivo:null,pois,rejeitados,rotinas,
    resumo:{ok:true,quantidade:rotinas.length,
      pois:pois.map(p=>({id:p.id,node:p.node,distancia_m:p.distancia_m})),
      papeis:rotinas.map(r=>r.papel)}};
}

// Maquina de estados da rotina de um NPC: parado fazendo algo (dwell) ->
// andando para a proxima parada -> chegou -> dwell de novo.
export class RotinaNPC{
  constructor(def){this.def=def;this.indice=def.indiceInicial??0;this.dwellRestante=0;this.chegadas=0;}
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
