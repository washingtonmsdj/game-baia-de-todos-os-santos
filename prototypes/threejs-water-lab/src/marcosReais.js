// Marcos reais do corredor maior (Elevador Lacerda, Praca Cairu,
// Mercado Modelo...) como dado: public/data/marcos.json gerado pelo
// pipeline (tools/runtime/marcos_reais.py) a partir de fonte nomeada
// do repo, com proveniencia por sha256. Aqui so valida e carrega:
// marco sem coordenada finita, sem fonte ou com id duplicado nao
// entra; documento ausente/invalido vira fallback declarado
// (loaded:false + motivo) e minimapa/bussola seguem so com os
// marcos do circuito. Nada e aprovado por inercia: approved/status
// do documento sao repassados como estao.
const finito=v=>typeof v==='number'&&Number.isFinite(v);
export const MARCOS_SCHEMA='boas/marcos-v1';
export const MARCOS_URL='/data/marcos.json';

export function validarMarcos(doc){
  if(!doc||typeof doc!=='object')
    return {loaded:false,marcos:[],motivo:'documento de marcos ausente ou nao-objeto'};
  if(doc.schema!==MARCOS_SCHEMA)
    return {loaded:false,marcos:[],motivo:`schema inesperado: ${doc.schema??'sem schema'}`};
  if(!Array.isArray(doc.marcos))
    return {loaded:false,marcos:[],motivo:'marcos nao e lista'};
  const vistos=new Set(),marcos=[],rejeitados=[];
  for(const m of doc.marcos){
    const id=typeof m?.id==='string'&&m.id.trim()?m.id.trim():null;
    const label=typeof m?.label==='string'&&m.label.trim()?m.label.trim():null;
    const p=Array.isArray(m?.position)&&finito(m.position[0])&&finito(m.position[1])&&finito(m.position[2])
      ?[m.position[0],m.position[1],m.position[2]]:null;
    const fonte=typeof m?.source==='string'&&m.source.trim()?m.source.trim():null;
    if(!id||!label||!p||!fonte){rejeitados.push(id??label??'sem-id');continue;}
    if(vistos.has(id)){rejeitados.push(id);continue;}
    vistos.add(id);
    marcos.push({id,label,x:p[0],y:p[1],z:p[2],position:p,source:fonte,
      kind:typeof m.kind==='string'?m.kind:null});
  }
  if(!marcos.length)
    return {loaded:false,marcos:[],rejeitados,
      motivo:'nenhum marco valido (id/label/position/source) no documento'};
  return {loaded:true,marcos,rejeitados,motivo:null,
    status:doc.status??null,approved:doc.approved===true,
    sourceSha256:typeof doc.source_sha256==='string'?doc.source_sha256:null,
    sourceFile:typeof doc.source_file==='string'?doc.source_file:null};
}

export async function carregarMarcos(fetchFn,url=MARCOS_URL){
  try{
    const resp=await fetchFn(url);
    if(!resp?.ok)
      return {loaded:false,marcos:[],url,motivo:`HTTP ${resp?.status??'sem resposta'} em ${url}`};
    const doc=await resp.json();
    return {...validarMarcos(doc),url};
  }catch(e){
    return {loaded:false,marcos:[],url,motivo:`falha ao carregar ${url}: ${e?.message??e}`};
  }
}

export function resumoMarcos(resultado){
  return {loaded:Boolean(resultado?.loaded),url:resultado?.url??MARCOS_URL,
    status:resultado?.status??null,approved:resultado?.approved===true,
    sourceFile:resultado?.sourceFile??null,sourceSha256:resultado?.sourceSha256??null,
    marcos:(resultado?.marcos??[]).map(m=>m.id),
    rejeitados:resultado?.rejeitados??[],motivo:resultado?.motivo??null};
}
