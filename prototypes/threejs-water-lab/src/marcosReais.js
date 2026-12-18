// Marcos reais do corredor maior (Elevador Lacerda, Praca Cairu,
// Mercado Modelo...) como dado: public/data/marcos.json gerado pelo
// pipeline (tools/runtime/marcos_reais.py) a partir de fonte nomeada
// do repo, com proveniencia por sha256. Aqui so valida e carrega:
// marco sem coordenada finita, sem fonte ou com id duplicado nao
// entra; documento ausente/invalido vira fallback declarado
// (loaded:false + motivo) e minimapa/bussola seguem so com os
// marcos do circuito. Nada e aprovado por inercia: approved/status
// do documento sao repassados como estao.
import {pontoValido,bboxMarcoValida,COORD_MAX_M,listaDoPainel,
  itensDadoPainel,textoPainel} from './minimapaCorredor.js';
import {mensagemDeErro,rotuloValorSeguro} from './erroCore.mjs';
import {parseJsonEstrito} from './runtime/jsonEstrito.mjs';
const finito=v=>typeof v==='number'&&Number.isFinite(v);
export const MARCOS_SCHEMA='boas/marcos-v1';
export const MARCOS_URL='/data/marcos.json';

export function validarMarcos(doc){
  if(!doc||typeof doc!=='object')
    return {loaded:false,marcos:[],motivo:'documento de marcos ausente ou nao-objeto'};
  // Schema ilegivel (getter que lanca) ou nao-texto (null-proto,
  // Symbol, objeto) reprova nomeado: interpolar cru lancava na
  // propria reprovação. Rotulo SSOT do erroCore.
  let schema;try{schema=doc.schema;}catch{schema='ilegivel';}
  if(schema!==MARCOS_SCHEMA)
    return {loaded:false,marcos:[],motivo:`schema inesperado: ${schema==null?'sem schema':rotuloValorSeguro(schema)}`};
  // Campo ilegivel (getter que lanca) fora do schema tambem nao
  // derruba o validador: lista ilegivel reprova nomeada, marco
  // ilegivel entra nos rejeitados e metadado ilegivel vira null —
  // mesma regua de leitura do resumoMarcos. Cada campo e lido uma
  // unica vez (getter mutante nao valida um valor e publica outro).
  const ler=(obj,campo)=>{try{return obj?.[campo];}catch{return undefined;}};
  // Texto na regua unica dos paineis (textoPainel, teto de 120):
  // id/label/source/status gigantes iam crus p/ fillText/aria/
  // dataset/snapshot a cada update — o minimapa/bussola ja
  // truncavam na leitura, mas o validador/resumo publicavam o
  // texto inteiro. Acima do teto trunca declarado com …; id
  // truncado entra no dedupe truncado, como rio abaixo.
  const texto=textoPainel;
  const listaMarcos=ler(doc,'marcos');
  if(!listaDoPainel(listaMarcos))
    return {loaded:false,marcos:[],motivo:'marcos nao e lista'};
  const vistos=new Set(),marcos=[],rejeitados=[];
  // Lista fotografada na regua unica dos paineis: length hostil
  // ou proxy revogado lancava e derrubava o validador inteiro,
  // apagando o marco sao ao lado.
  for(const m of itensDadoPainel(listaMarcos)){
    const id=texto(ler(m,'id'));
    const label=texto(ler(m,'label'));
    // Coordenada finita absurda (1e308) passava: marco impossivel
    // no HUD/missao. Mesmo teto SSOT do minimapa, nos tres eixos.
    const pos=itensDadoPainel(ler(m,'position'));
    const px=pos[0]??null,py=pos[1]??null,pz=pos[2]??null;
    const p=pontoValido(px,pz)&&finito(py)&&Math.abs(py)<=COORD_MAX_M
      ?[px,py,pz]:null;
    const fonte=texto(ler(m,'source'));
    if(!id||!label||!p||!fonte){rejeitados.push(id??label??'sem-id');continue;}
    if(vistos.has(id)){rejeitados.push(id);continue;}
    vistos.add(id);
    // bbox_xz [minX,maxX,minZ,maxZ] do grupo do marco (centro != porta):
    // propagado validado p/ a chegada da missao; invalido vira null
    // declarado, nunca caixa inventada (marco segue candidato).
    let b=null;try{b=bboxMarcoValida(ler(m,'bbox_xz'),p[0],p[2]);}catch{b=null;}
    marcos.push({id,label,x:p[0],y:p[1],z:p[2],position:p,source:fonte,
      kind:texto(ler(m,'kind')),bbox:b});
  }
  if(!marcos.length)
    return {loaded:false,marcos:[],rejeitados,
      motivo:'nenhum marco valido (id/label/position/source) no documento'};
  return {loaded:true,marcos,rejeitados,motivo:null,
    status:texto(ler(doc,'status')),approved:ler(doc,'approved')===true,
    sourceSha256:texto(ler(doc,'source_sha256')),
    sourceFile:texto(ler(doc,'source_file'))};
}

export async function carregarMarcos(fetchFn,url=MARCOS_URL){
  // URL so vale texto nao-vazio aparado (mesma regua do metadado):
  // Symbol/objeto sem prototipo/toString que lanca rejeitava o
  // loader na interpolacao do motivo, e vazia/numero buscava o
  // recurso errado em vez do fallback declarado. Invalida nem
  // chama o fetch; o rotulo seguro nomeia o tipo sem lancar.
  const urlTexto=typeof url==='string'&&url.trim()?url.trim():null;
  if(!urlTexto)return {loaded:false,marcos:[],url:null,
    motivo:`URL de marcos invalida: ${rotuloValorSeguro(url)}`};
  try{
    const resp=await fetchFn(urlTexto);
    // ok so vale booleano true (mesma regua do loaded): 'false'/1
    // truthy carregava marcos de uma resposta HTTP de erro (404).
    if(resp?.ok!==true)
      return {loaded:false,marcos:[],url:urlTexto,motivo:`HTTP ${resp?.status==null?'sem resposta':rotuloValorSeguro(resp.status)} em ${urlTexto}`};
    // Parser estrito SSOT: resp.json() cru fazia a ultima chave
    // duplicada vencer — "approved":false,"approved":true
    // promovia a candidata no snapshot sem gate nenhum.
    const doc=parseJsonEstrito(await resp.text());
    return {...validarMarcos(doc),url:urlTexto};
  }catch(e){
    // Valor lancado ilegivel (Object.create(null), getter de message
    // que lanca) fazia o template lancar dentro do catch: o loader
    // rejeitava em vez do fallback declarado. Mesma regua SSOT do
    // boot (mensagemDeErro), nunca uma segunda excecao.
    return {loaded:false,marcos:[],url:urlTexto,
      motivo:`falha ao carregar ${urlTexto}: ${mensagemDeErro(e)}`};
  }
}

export function resumoMarcos(resultado){
  // Resultado montado fora de validarMarcos: marcos nao-lista ou
  // item null/esparso lancava no snapshot do HUD em vez de resumir
  // vazio declarado. So id texto nao-vazio entra no resumo.
  // Campo cru tambem nao entra: approved:true com loaded:false
  // publicava marco aprovado sem carregar (candidata promovida no
  // snapshot) e url/status/fonte/motivo objeto iam crus. Approved
  // so vale carregado; texto so vale string nao-vazia aparada.
  const ler=campo=>{try{return resultado?.[campo];}catch{return undefined;}};
  // Mesma regua de texto do validador (textoPainel): resumo
  // montado fora nao publica id/url/status gigante cru no snapshot.
  const texto=textoPainel;
  const listaMarcos=ler('marcos'),listaRejeitados=ler('rejeitados');
  // Id duplicado nao conta duas vezes (validarMarcos rejeita
  // duplicado; resumo montado fora nao infla a lista). Rejeitado
  // duplicado idem.
  const ids=[...new Set(itensDadoPainel(listaMarcos)
    .map(m=>{try{return texto(m?.id);}catch{return null;}})
    .filter(Boolean))];
  const rejeitados=[...new Set(itensDadoPainel(listaRejeitados)
    .map(texto).filter(Boolean))];
  const loaded=ler('loaded')===true;
  return {loaded,url:texto(ler('url'))??MARCOS_URL,
    status:texto(ler('status')),approved:loaded&&ler('approved')===true,
    sourceFile:texto(ler('sourceFile')),sourceSha256:texto(ler('sourceSha256')),
    marcos:ids,rejeitados,motivo:texto(ler('motivo'))};
}
