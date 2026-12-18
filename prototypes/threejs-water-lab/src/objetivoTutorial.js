// Missao do corredor (onda 2, tarefa 7): uma entrega continua —
// olhar -> Juncao -> Sinal -> descer a pe ao Elevador Lacerda ->
// entregar no Mercado Modelo -> voltar ao Inicio subindo a pe
// (+ extra opcional Palacio Rio Branco pos-conclusao).
// Etapas 4-6 so existem com marcos distantes validados E rota pedonal
// candidata valida (missao-corredor-rota.json, approved=false): o alvo
// publico e o WAYPOINT atual da rota, nunca o destino em linha reta
// pela escarpa. Sem rota/marcos, omitidas com motivo e a missao volta
// ao tutorial curto (olhar/Juncao/Sinal/retorno) — sem fallback reto.
// Conflito sem dano/morte: relogio de tempo ATIVO, prazo suave da
// entrega, penalidades por batida/queda/vermelho com teto e bonus
// variaveis itemizados no resumo. Nucleo puro + painel DOM, sem Three.
import {extrairCorredor,COORD_MAX_M,pontoValido,rumoValido,bboxMarcoValida,
  ruaAtualValida,datasetDoPainel,elementoDoPainel} from './minimapaCorredor.js';
import {normalizarAngulo,rumoGraus,direcaoRelativa} from './bussolaMarcos.js';
import {posicaoValidaSave,TETO_DURACAO_SAVE_MS,TETO_DISTANCIA_SAVE_M,
  TETO_EVENTOS_SAVE} from './saveMissao.js';
import {mensagemDeErro,rotuloValorSeguro} from './erroCore.mjs';

const finito=v=>typeof v==='number'&&Number.isFinite(v);
// Identidade de marco so vale texto nao-vazio aparado (mesma regua
// de validarMarcos/extrairCorredor): id com espacos nao casava
// spawn/juncao/sinal/palacio (missao vazia com marcos no dado) e
// furava a exclusao da Praca Cairu na proxima missao; id objeto
// virava marco 'missao-[object Object]'.
const textoMarco=v=>typeof v==='string'&&v.trim()?v.trim():null;
// Jogador com o mesmo teto SSOT do minimapa/bussola (pontoValido):
// coordenada finita absurda (1e308) concluia 'olhar' por giro,
// anunciava distancia 1e+308 e gravava checkpoint que o save
// rejeita inteiro; envenenava inicioPos p/ o update seguinte.
const xz=p=>Array.isArray(p)&&pontoValido(p[0],p[2])?[p[0],p[2]]:null;
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const RAIO_CHEGADA_PADRAO_M=4;
// C5: chegada exige nivel compativel alem do XZ (escarpa de ~60 m:
// estar sob/sobre o marco no nivel errado nao conclui). Tolerancia
// declarada por etapa; etapa sem y de chegada no dado (centro de
// bbox sem rota) declara toleranciaYM=null e chega so por XZ.
export const TOLERANCIA_Y_CHEGADA_M=10;
// Texto unico do objetivo da missao (C7/SSOT): menu, ajuda e painel
// leem daqui; completa=null = ainda nao se sabe (dado carregando).
export function textoObjetivoMissao(completa){
  if(completa===true)
    return 'Objetivo: pegue o pacote, desça a pé até o Elevador Lacerda, entregue no Mercado Modelo e volte ao Início. O relógio conta — atrasar paga menos.';
  if(completa===false)
    return 'Objetivo: caminhe até a Junção, vá até o sinal atravessando no verde e volte ao Início.';
  return 'Objetivo: siga as etapas do painel do objetivo — o relógio conta e atrasar paga menos.';
}
export const RAIO_WAYPOINT_M=10;
// Ancora da rota candidata nos marcos atuais (mesma regua do
// contrato do dado real): extremo a mais de 40 m do sinal/marco/
// spawn e rota de outro lugar/versao, nao guia desta missao.
export const TOLERANCIA_ANCORA_ROTA_M=40;
export const MARGEM_BBOX_MERCADO_M=10;
export const GIRO_TUTORIAL_RAD=0.5;
export const ANDAR_TUTORIAL_M=3;
// retorno longo (missao completa) paga 150; o retorno curto do
// tutorial mantem 100 via etapa.pontos (total curto segue 310).
export const PONTOS_ETAPA={olhar:10,juncao:50,sinal:50,lacerda:100,
  mercado:200,retorno:150,'extra-palacio':100};
export const BONUS_CONCLUSAO=100;
export const BONUS_VARIAVEIS={semBatida:75,semQueda:50,sinalVerde:50,
  prazoCheio:100,prazoParcial:50};
export const PENALIDADES={batida:{porEvento:25,teto:150},
  queda:{porEvento:15,teto:90},vermelho:{porEvento:20,teto:20}};
// Escala de pontos mudou (310 -> 660 base + variaveis): recorde v2 em
// chave nova; o v1 fica intocado no localStorage.
export const RECORDE_KEY='boas-missao-corredor-recorde-v2';
export const RESUMO_KEY='boas-missao-ultimo-resumo-v2';
export const ROTA_MISSAO_URL='/data/missao-corredor-rota.json';
export const ROTA_MISSAO_SCHEMA='boas/missao-rota-v1';

// Prazo suave calibrado pela rota gerada (prep §9.4): tutorial 2,5 min
// + ida a 3,5 m/s com folga de 40%, arredondado ao minuto. Com a rota
// atual (ida sinal->Mercado 1.576,8 m) da 13 min (+50 ate 15 min) — a
// navigation candidata desvia muito mais que os ~990 m estimados; o
// numero sai da distancia real, nao de chute. Sem distancia, 7 min.
export function prazoEntregaMs(distanciaIdaM){
  if(!finito(distanciaIdaM)||distanciaIdaM<=0)return 7*60000;
  // Distancia absurda nao vira prazo Infinity (painel anunciava
  // "faltam null"): teto de 24 h, mesmo teto de sessao do save.
  return Math.min(24*60*60000,
    Math.round(2.5+(distanciaIdaM/3.5*1.4)/60)*60000);
}
export function bonusPrazoDe(entregaAtivaMs,prazoMs){
  // Entrega infinita e atraso maximo, nao "sem avaliacao".
  if(entregaAtivaMs===Infinity)return {bonus:0,atrasada:true};
  if(!finito(entregaAtivaMs))return {bonus:0,atrasada:false};
  // Entrega negativa/prazo invalido e dado corrompido: nao fingir
  // "no prazo" nem pagar bonus cheio por tempo impossivel.
  if(entregaAtivaMs<0||!finito(prazoMs)||prazoMs<=0)
    return {bonus:0,atrasada:true};
  if(entregaAtivaMs<=prazoMs)return {bonus:BONUS_VARIAVEIS.prazoCheio,atrasada:false};
  if(entregaAtivaMs<=prazoMs+2*60000)
    return {bonus:BONUS_VARIAVEIS.prazoParcial,atrasada:true};
  return {bonus:0,atrasada:true};
}

export function validarRotaMissao(doc){
  if(!doc||typeof doc!=='object')
    return {loaded:false,trechos:null,motivo:'documento de rota ausente ou nao-objeto'};
  // Schema ilegivel (getter que lanca) ou nao-texto (null-proto,
  // Symbol, objeto) reprova nomeado: interpolar cru lancava na
  // propria reprovação. Rotulo SSOT do erroCore.
  let schema;try{schema=doc.schema;}catch{schema='ilegivel';}
  if(schema!==ROTA_MISSAO_SCHEMA)
    return {loaded:false,trechos:null,motivo:`schema inesperado: ${schema==null?'sem schema':rotuloValorSeguro(schema)}`};
  // Campo ilegivel (getter que lanca) fora do schema tambem nao
  // derruba o validador nem a criacao do objetivo: trecho ilegivel
  // reprova nomeado e metadado ilegivel vira null — mesma regua de
  // leitura do resumoMarcos. Cada campo e lido uma unica vez
  // (getter mutante nao valida um valor e publica outro).
  const ler=(obj,campo)=>{try{return obj?.[campo];}catch{return undefined;}};
  const texto=v=>typeof v==='string'&&v.trim()?v.trim():null;
  const trechosDoc=ler(doc,'trechos');
  const trechos={};
  for(const nome of ['lacerda','mercado','retorno']){
    const t=ler(trechosDoc,nome);
    const wpsBrutos=ler(t,'waypoints');
    const distanciaM=ler(t,'distanciaM');
    // every() pula buraco de array esparso: waypoint [0,,0] aprovava
    // com y undefined (salto NaN nunca reprova) e buraco na lista
    // lancava TypeError no salto. Laco por indice le buraco como
    // undefined, invalido.
    const wps=[];
    let wpsValidos=Array.isArray(wpsBrutos)&&wpsBrutos.length>=2;
    if(wpsValidos)for(let i=0;i<wpsBrutos.length;i++){
      const p=ler(wpsBrutos,i);
      const ponto=Array.isArray(p)&&ler(p,'length')===3
        ?[ler(p,0),ler(p,1),ler(p,2)]:null;
      if(!ponto||!ponto.every(finito)){wpsValidos=false;break;}
      wps.push(ponto);
    }
    if(!wpsValidos||!finito(distanciaM)||distanciaM<=0)
      return {loaded:false,trechos:null,
        motivo:`trecho ${nome} invalido (waypoints/distancia) na rota candidata`};
    // Coordenada finita absurda com saltos pequenos passava: o
    // objetivo apontava waypoint a 1e15 m que minimapa/bussola
    // rejeitam (pontoValido), missao impossivel sem fallback.
    // Mesmo teto SSOT do HUD (COORD_MAX_M), nos tres eixos.
    if(!wps.every(p=>p.every(v=>Math.abs(v)<=COORD_MAX_M)))
      return {loaded:false,trechos:null,
        motivo:`trecho ${nome} com coordenada fora do teto de ${COORD_MAX_M} m na rota candidata`};
    // Geometria manda no prazo/guia: distancia declarada absurda
    // contra a polilinha (prazo impossivel ou bonus de graca),
    // salto de waypoint pela escarpa e trecho desconectado do
    // seguinte reprovam nomeados em vez de virar missao quebrada.
    // Dado real: declarada 3-6% acima da polilinha (grafo x
    // simplificacao), saltos <=66 m, emendas exatas.
    let polilinhaM=0;
    for(let i=0;i+1<wps.length;i++){
      const salto=Math.hypot(wps[i+1][0]-wps[i][0],
        wps[i+1][1]-wps[i][1],wps[i+1][2]-wps[i][2]);
      if(salto>90)
        return {loaded:false,trechos:null,
          motivo:`trecho ${nome} com salto de waypoint de ${Math.round(salto)} m (>90 m) na rota candidata`};
      polilinhaM+=salto;
    }
    if(polilinhaM<=0||distanciaM<polilinhaM*0.75
      ||distanciaM>polilinhaM*1.5)
      return {loaded:false,trechos:null,
        motivo:`trecho ${nome} com distancia declarada ${distanciaM} m incompativel com a polilinha de ${Math.round(polilinhaM)} m na rota candidata`};
    trechos[nome]={de:texto(ler(t,'de')),para:texto(ler(t,'para')),
      distanciaM,waypoints:wps};
  }
  for(const [a,b] of [['lacerda','mercado'],['mercado','retorno']]){
    const fim=trechos[a].waypoints.at(-1),inicio=trechos[b].waypoints[0];
    const emenda=Math.hypot(fim[0]-inicio[0],fim[1]-inicio[1],fim[2]-inicio[2]);
    if(emenda>25)
      return {loaded:false,trechos:null,
        motivo:`trechos ${a}->${b} desconectados (${Math.round(emenda)} m entre fim e inicio) na rota candidata`};
  }
  return {loaded:true,trechos,motivo:null,status:texto(ler(doc,'status')),
    approved:ler(doc,'approved')===true};
}
function normalizarRota(rota){
  if(!rota)return {loaded:false,trechos:null,motivo:'rota da missao nao carregada'};
  // Leitura protegida como no validador: getter hostil em
  // loaded/schema/trechos derrubava a criacao do objetivo em vez
  // de cair no tutorial curto com motivo declarado. Schema
  // presente mas ilegivel nao e contornado pela revalidacao dos
  // trechos: quem declara schema passa pelo validador inteiro.
  const ler=campo=>{try{return rota[campo];}catch{return undefined;}};
  const texto=v=>typeof v==='string'&&v.trim()?v.trim():null;
  // loaded presente so vale booleano true (mesma regua dos marcos):
  // 'false'/0/null declarados nao-carregado caiam na revalidacao dos
  // trechos e montavam a missao completa como se tivesse carregado.
  // Sem o campo e o documento cru, que segue para validarRotaMissao.
  let temLoaded=false;try{temLoaded='loaded' in Object(rota);}catch{temLoaded=true;}
  if(temLoaded&&ler('loaded')!==true)
    return {loaded:false,trechos:null,
    motivo:texto(ler('motivo'))??'rota da missao nao carregada',
    status:texto(ler('status')),approved:ler('approved')===true};
  let temSchema=false;try{temSchema='schema' in Object(rota);}catch{temSchema=true;}
  if(temSchema)return validarRotaMissao(rota);
  const trechos=ler('trechos');
  if(trechos)return validarRotaMissao({schema:ROTA_MISSAO_SCHEMA,
    status:ler('status'),approved:ler('approved'),trechos});
  return {loaded:false,trechos:null,motivo:'rota da missao em formato inesperado'};
}
export async function carregarRotaMissao(fetchFn,url=ROTA_MISSAO_URL){
  // URL so vale texto nao-vazio aparado (mesma regua dos marcos):
  // Symbol/objeto sem prototipo/toString que lanca rejeitava o
  // loader na interpolacao do motivo, e vazia/numero buscava o
  // recurso errado em vez do fallback declarado (tutorial curto).
  // Invalida nem chama o fetch; o rotulo seguro nomeia o tipo.
  const urlTexto=typeof url==='string'&&url.trim()?url.trim():null;
  if(!urlTexto)return {loaded:false,trechos:null,url:null,
    motivo:`URL da rota invalida: ${rotuloValorSeguro(url)}`};
  try{
    const resp=await fetchFn(urlTexto);
    // ok so vale booleano true (mesma regua dos marcos): 'false'/1
    // truthy carregava a rota de uma resposta HTTP de erro (404) e
    // montava a missao completa sobre dado nao carregado.
    if(resp?.ok!==true)return {loaded:false,trechos:null,url:urlTexto,
      motivo:`HTTP ${resp?.status==null?'sem resposta':rotuloValorSeguro(resp.status)} em ${urlTexto}`};
    return {...validarRotaMissao(await resp.json()),url:urlTexto};
  }catch(e){
    // Valor lancado ilegivel (Object.create(null), getter de message
    // que lanca) fazia o template lancar dentro do catch: o loader
    // rejeitava em vez do fallback declarado (tutorial curto).
    // Mesma regua SSOT do boot (mensagemDeErro).
    return {loaded:false,trechos:null,url:urlTexto,
      motivo:`falha ao carregar ${urlTexto}: ${mensagemDeErro(e)}`};
  }
}

export function proximaMissaoDe(corredor){
  // Le marcosDistantes (o codigo antigo lia corredor.marcos: morto em
  // producao). Exclui marcos ja usados como etapa e a Praca Cairu
  // (passagem visual, nao destino ate validacao no terreno).
  const excluidos=new Set(['elevador-lacerda','mercado-modelo','praca-cairu']);
  const extras=(Array.isArray(corredor?.marcosDistantes)
    ?corredor.marcosDistantes:[])
    .map(m=>({id:textoMarco(m?.id),label:textoMarco(m?.label),
      x:m?.x,z:m?.z}))
    .filter(m=>pontoValido(m.x,m.z)&&m.id&&!excluidos.has(m.id)
      &&m.label);
  if(!extras.length)return null;
  const m=extras.find(m=>m.id==='palacio-rio-branco')??extras[0];
  return {id:m.id==='palacio-rio-branco'?'extra-palacio':`missao-${m.id}`,
    titulo:`Extra opcional: ${m.label}`,marcoId:m.id,label:m.label,
    x:m.x,z:m.z,raioM:12,recompensa:PONTOS_ETAPA['extra-palacio'],
    desbloqueada:false};
}
// Recorde por modo: curta (310) e completa (660+) nao competem na
// mesma chave — uma apagava a outra. Completa fica na chave v2;
// curta em chave propria. Sem migracao: formato antigo sem modo
// continua lido como completa (era o unico que gravava 660+).
export const RECORDE_CURTA_KEY='boas-missao-corredor-recorde-curta-v2';
// Tetos de sanidade iguais aos do cartao do menu (telaInicio): sem
// eles, recorde corrompido (pontos 1e12/duracao negativa) era aceito
// aqui e nenhum recorde real jamais o batia — novoRecorde morto.
// Modo so vale booleano de verdade: completa:'false' (string truthy
// da familia URL/save) gravava o recorde curto POR CIMA do completo
// e lerRecorde(storage,'false') lia a chave completa. Ausente e o
// formato antigo, que so existia na completa.
const recordeValido=(r,completaEsperada=true)=>r&&typeof r==='object'
  &&!Array.isArray(r)
  &&finito(r.pontos)&&r.pontos>0&&r.pontos<=100000
  &&finito(r.duracaoMs)&&r.duracaoMs>=0&&r.duracaoMs<=24*60*60*1000
  &&(r.completa===completaEsperada
    ||(r.completa===undefined&&completaEsperada===true));
export function lerRecorde(storage,completa=true){
  if(completa!==true&&completa!==false)return null;
  try{const r=JSON.parse(storage?.getItem?.(
    completa?RECORDE_KEY:RECORDE_CURTA_KEY)??'null');
    return recordeValido(r,completa)?r:null;}catch{return null;}
}
export function gravarRecorde(storage,recorde){
  // Nao grava o que lerRecorde rejeitaria (ex.: sessao >24 h):
  // recorde ilegivel no disco virava "novo recorde" a cada leitura.
  // Modo presente nao-booleano nao escolhe chave no chute: nao grava
  // e os dois recordes ficam intactos.
  // Acesso ao metodo tambem pode lancar (getter de setItem,
  // storage hostil/quebrado): fora do try, gravar o recorde na
  // conclusao da missao derrubava o update do objetivo em vez do
  // false declarado — mesma regua de lerRecorde/saveMissao e da
  // escrita do resumo logo abaixo em avaliarRecorde.
  try{
    if(typeof storage?.setItem!=='function'
      ||(recorde?.completa!==undefined&&typeof recorde.completa!=='boolean')
      ||!recordeValido(recorde,recorde?.completa===false?false:true))
      return false;
    storage.setItem(recorde?.completa===false
      ?RECORDE_CURTA_KEY:RECORDE_KEY,JSON.stringify(recorde));return true;
  }catch{return false;}
}
export function lerResumoMissao(storage){
  try{const r=JSON.parse(storage?.getItem?.(RESUMO_KEY)??'null');
    // Shape E coerencia do resumo (montarResumo e a unica fonte):
    // componente absurdo/inconsistente do disco anunciava
    // "etapas 1000000000 · variaveis +500 (prazo 0, sem batida
    // 1000000000)" como resultado real. Tetos saem das constantes
    // da missao e a soma tem que fechar com os pontos.
    const inteiro=(v,teto)=>Number.isInteger(v)&&v>=0&&v<=teto;
    const tetoEtapas=Object.values(PONTOS_ETAPA).reduce((s,v)=>s+v,0);
    const tetoPenalidades=Object.values(PENALIDADES)
      .reduce((s,p)=>s+p.teto,0);
    const pen=r?.penalidades;
    const penOk=pen&&typeof pen==='object'&&!Array.isArray(pen)
      &&inteiro(pen.batida,PENALIDADES.batida.teto)
      &&inteiro(pen.queda,PENALIDADES.queda.teto)
      &&inteiro(pen.vermelho,PENALIDADES.vermelho.teto)
      &&pen.total===pen.batida+pen.queda+pen.vermelho
      &&pen.total<=tetoPenalidades;
    const bv=r?.bonusVariaveis;
    const bvOk=r?.completa===true
      ?bv&&typeof bv==='object'&&!Array.isArray(bv)
        &&[0,BONUS_VARIAVEIS.prazoParcial,BONUS_VARIAVEIS.prazoCheio]
          .includes(bv.prazo)
        &&[0,BONUS_VARIAVEIS.semBatida].includes(bv.semBatida)
        &&[0,BONUS_VARIAVEIS.semQueda].includes(bv.semQueda)
        &&[0,BONUS_VARIAVEIS.sinalVerde].includes(bv.sinalVerde)
        &&bv.total===bv.prazo+bv.semBatida+bv.semQueda+bv.sinalVerde
      :r?.completa===false&&(bv===null||bv===undefined);
    // Modo do resumo manda na regua do recorde: montarResumo grava
    // a curta (completa:false, bonusVariaveis:null) na mesma chave,
    // mas recordeValido(r) sem modo esperava completa e rejeitava o
    // resumo curto legitimo — o ramo bvOk da curta era codigo morto.
    // completa nao-booleano segue rejeitado por bvOk/recordeValido.
    const somaFecha=recordeValido(r,r?.completa===false?false:true)
      &&inteiro(r.pontosEtapas,tetoEtapas)
      &&r.bonusConclusao===BONUS_CONCLUSAO&&penOk&&bvOk
      &&r.pontos===r.pontosEtapas+r.bonusConclusao
        +(r.completa?bv.total:0)-pen.total;
    return somaFecha?r:null;}catch{return null;}
}

// Bbox da chegada: gate unico do HUD (bboxMarcoValida) — caixa
// gigante ou longe do centro fabricava a entrega em qualquer lugar.
export function distanciaBboxM(p,bbox){
  const dx=Math.max(bbox[0]-p[0],0,p[0]-bbox[1]);
  const dz=Math.max(bbox[2]-p[1],0,p[1]-bbox[3]);
  return Math.hypot(dx,dz);
}

export function extrairEtapas(corredor,rota=null){
  // Lista malformada degrada p/ sem marcos (motivo declarado), nao
  // derruba a criacao do objetivo; id duplicado: primeiro vence,
  // como no minimapa/bussola.
  const lista=v=>Array.isArray(v)?v:[];
  const porId=itens=>{const mapa=new Map();
    for(const m of itens){const id=textoMarco(m?.id);
      if(id&&!mapa.has(id))mapa.set(id,{...m,id});}
    return mapa;};
  const marcos=porId(lista(corredor?.marcos)
    .filter(m=>pontoValido(m?.x,m?.z)));
  const distantes=porId(lista(corredor?.marcosDistantes)
    .filter(m=>pontoValido(m?.x,m?.z)));
  const inicio=marcos.get('spawn')??null;
  const juncao=marcos.get('juncao')??null;
  const sinais=[...marcos.values()].filter(m=>String(m.id).startsWith('sinal-'));
  const referencia=juncao??inicio;
  const sinal=referencia&&sinais.length
    ?sinais.sort((a,b)=>dist([a.x,a.z],[referencia.x,referencia.z])
      -dist([b.x,b.z],[referencia.x,referencia.z]))[0]:null;
  const rotaOk=normalizarRota(rota);
  const lacerda=distantes.get('elevador-lacerda')??null;
  const mercado=distantes.get('mercado-modelo')??null;
  const palacio=distantes.get('palacio-rio-branco')??null;
  // Coerencia interna da rota nao basta: deslocada inteira (saltos
  // e emendas sadios) ela montava a missao completa guiando p/
  // waypoints longe dos marcos — e o fim da rota concluia Lacerda/
  // Mercado/retorno no lugar errado. Extremos tem que ancorar no
  // sinal/marcos/spawn DESTE dado; fora disso, tutorial curto com
  // motivo declarado, sem fallback em linha reta.
  const ancora=(ponto,marco)=>dist([ponto[0],ponto[2]],[marco.x,marco.z])
    <=TOLERANCIA_ANCORA_ROTA_M;
  const rotaAncorada=Boolean(inicio&&sinal&&lacerda&&mercado&&rotaOk.loaded
    &&ancora(rotaOk.trechos.lacerda.waypoints[0],sinal)
    &&ancora(rotaOk.trechos.lacerda.waypoints.at(-1),lacerda)
    &&ancora(rotaOk.trechos.mercado.waypoints[0],lacerda)
    &&ancora(rotaOk.trechos.mercado.waypoints.at(-1),mercado)
    &&ancora(rotaOk.trechos.retorno.waypoints[0],mercado)
    &&ancora(rotaOk.trechos.retorno.waypoints.at(-1),inicio));
  const completa=rotaAncorada;
  const omitidas=[],omitidasMotivos={};
  const omitir=(id,motivo)=>{omitidas.push(id);omitidasMotivos[id]=motivo;};
  if(!juncao)omitir('juncao','sem marco Junção no dado');
  if(!sinal)omitir('sinal','sem sinal com coordenada no dado');
  if(!completa){
    const motivo=!rotaOk.loaded?rotaOk.motivo
      :!lacerda||!mercado?'sem marcos distantes Lacerda/Mercado validados'
      :!inicio?'sem marco Início no dado'
      :sinal?'rota candidata desconectada dos marcos/spawn atuais'
      :'sem sinal para partir a descida';
    omitir('lacerda',motivo);omitir('mercado',motivo);
    omitir('extra-palacio','extra so existe na missao completa');
  }else if(!palacio)omitir('extra-palacio','sem marco Palácio Rio Branco validado');
  const rotaResumo={loaded:rotaOk.loaded,approved:rotaOk.approved===true,
    status:rotaOk.status??null,motivo:rotaOk.motivo??null,
    distanciaIdaM:rotaOk.loaded
      ?rotaOk.trechos.lacerda.distanciaM+rotaOk.trechos.mercado.distanciaM:null};
  if(!inicio||(!juncao&&!sinal))
    return {etapas:[],omitidas:[...omitidas,...(inicio?[]:['spawn'])],
      omitidasMotivos,completa:false,rota:rotaResumo,
      motivo:!inicio?'sem marco Início no dado':'sem Junção nem Sinal no dado'};
  // Label do dado so vale como string nao-vazia: ausente/objeto
  // virava "Vá até o undefined"/"[object Object]" no painel.
  const rotuloMarco=(marco,fallback)=>textoMarco(marco?.label)??fallback;
  const alvo=(id,titulo,marco,raioM,dica,extra={})=>{
    const {rotuloFallback,...resto}=extra;
    const label=rotuloMarco(marco,rotuloFallback??marco.id??'Marco');
    return {id,titulo,
    marcoId:marco.id,label,x:marco.x,z:marco.z,raioM,dica,
    // y de chegada: ponto alcancavel (fim da rota quando ha trecho,
    // via extra.y), nao o centro do marco (Lacerda y=62,8 no topo,
    // chegada a pe y~7 na Cidade Baixa).
    y:finito(extra.y)?extra.y:(finito(marco.y)&&Math.abs(marco.y)<=COORD_MAX_M?marco.y:null),
    toleranciaYM:extra.toleranciaYM===null?null
      :(finito(extra.y)||(finito(marco.y)&&Math.abs(marco.y)<=COORD_MAX_M)?TOLERANCIA_Y_CHEGADA_M:null),
    pontos:PONTOS_ETAPA[id]??25,waypoints:[],fimRota:null,bbox:null,opcional:false,
    chegada:'raio',destinoFinal:{label,x:marco.x,z:marco.z},...resto};};
  const etapas=[{id:'olhar',titulo:'Olhe ao redor',marcoId:null,label:null,
    x:null,z:null,raioM:null,pontos:PONTOS_ETAPA.olhar,waypoints:[],
    bbox:null,opcional:false,chegada:null,destinoFinal:null,
    dica:'Pegue o pacote: clique em Jogar e gire o mouse (ou use as setas) para conhecer o corredor.'}];
  if(juncao)etapas.push(alvo('juncao','Caminhe até a Junção',juncao,
    RAIO_CHEGADA_PADRAO_M,
    'WASD caminha · Shift corre · Espaço pula. Minimapa (M) e bússola (B) apontam o próximo waypoint.',
    {rotuloFallback:'Junção'}));
  if(sinal)etapas.push(alvo('sinal',`Vá até o ${rotuloMarco(sinal,'sinal')}`,sinal,5,
    'Chegue perto do sinal e só atravesse no verde de pedestres.',
    {rotuloFallback:'Sinal'}));
  if(completa){
    const wps=nome=>rotaOk.trechos[nome].waypoints.slice(0,-1);
    const yFim=nome=>rotaOk.trechos[nome].waypoints.at(-1)[1];
    // Fim da rota = no da navigation mais perto do marco (gerador),
    // nao o centro do marco: no dado real o fim do trecho lacerda
    // fica a 14,1 m do centro (raio da etapa e 12) e o penultimo
    // waypoint a 56 m. Sem fimRota, esgotar os waypoints trocava a
    // guia p/ linha reta ao centro e seguir a rota ate o fim nao
    // concluia a etapa.
    const fimRota=nome=>{const p=rotaOk.trechos[nome].waypoints.at(-1);
      return {x:p[0],y:p[1],z:p[2]};};
    etapas.push(alvo('lacerda','Desça a pé até o Elevador Lacerda',lacerda,12,
      'Desça a pé até o Elevador Lacerda (marco candidato) seguindo os waypoints no minimapa (M) e na bússola (B) — eles apontam o próximo waypoint, não o destino em linha reta.',
      {waypoints:wps('lacerda'),fimRota:fimRota('lacerda'),y:yFim('lacerda'),rotuloFallback:'Elevador Lacerda'}));
    const bbox=bboxMarcoValida(mercado.bbox,mercado.x,mercado.z);
    etapas.push(alvo('mercado','Entregue o pacote no Mercado Modelo',mercado,
      bbox?MARGEM_BBOX_MERCADO_M:25,
      'Siga os waypoints (M/B) até a quadra do Mercado Modelo (marco candidato) e entregue o pacote. O relógio conta — atrasar paga menos, sem game over.',
      {waypoints:wps('mercado'),fimRota:fimRota('mercado'),y:yFim('mercado'),bbox,chegada:bbox?'bbox':'raio-sem-bbox',rotuloFallback:'Mercado Modelo'}));
    etapas.push(alvo('retorno','Volte ao Início subindo a pé',inicio,
      RAIO_CHEGADA_PADRAO_M,
      'Volte ao Início subindo a pé pelos waypoints (M/B). R volta ao início se travar, sem penalidade.',
      {waypoints:wps('retorno'),fimRota:fimRota('retorno'),y:yFim('retorno'),rotuloFallback:'Início'}));
    if(palacio)etapas.push(alvo('extra-palacio',
      'Extra opcional: Palácio Rio Branco',palacio,12,
      'Extra opcional (marco candidato): chegue perto do Palácio Rio Branco para +100. Não bloqueia a conclusão.',
      // Sem rota: centro de bbox nao e ponto alcancavel — chegada
      // so por XZ, declarada (toleranciaYM=null), nao fingir nivel.
      {opcional:true,toleranciaYM:null,rotuloFallback:'Palácio Rio Branco'}));
  }else{
    etapas.push(alvo('retorno','Volte ao Início',inicio,RAIO_CHEGADA_PADRAO_M,
      'Feche a ida e volta seguindo a bússola (B) e o minimapa (M). R volta ao início se travar.',
      {pontos:100,rotuloFallback:'Início'}));
  }
  return {etapas,omitidas,omitidasMotivos,completa,rota:rotaResumo,motivo:null};
}

export function criarEstadoObjetivo(corredor,rota=null){
  const {etapas,omitidas,omitidasMotivos,motivo,completa,rota:rotaResumo}
    =extrairEtapas(corredor,rota);
  const principal=etapas.filter(e=>!e.opcional);
  return {etapas,omitidas,omitidasMotivos,motivo,completa,rota:rotaResumo,
    totalPrincipal:principal.length,
    prazoEntregaMs:prazoEntregaMs(rotaResumo.distanciaIdaM),
    indice:0,concluidas:[],waypointIndice:0,
    inicioPos:null,inicioRumo:null,ultimaPos:null,distanciaPercorridaM:0,
    comecouEm:null,concluidoEm:null,duracaoAtivaMs:0,ultimoAgoraMs:null,
    pontos:0,ultimaRecompensa:null,ultimaPenalidade:null,
    eventos:{batidas:0,quedas:0,vermelhos:0},
    eventosVistos:{batidas:null,quedas:null},
    penalidades:{batida:0,queda:0,vermelho:0},
    sinalAvaliacao:null,entregaAtivaMs:null,bonusVariaveis:null,
    principalConcluido:false,extraConcluida:false,resumo:null,checkpoint:null,
    proximaMissao:etapas.some(e=>e.opcional)?proximaMissaoDe(corredor):null};
}

function dicaDaEtapa(etapa,{trafego=false,sinalPedestre=null}={}){
  if(etapa?.id!=='sinal')return etapa?.dica??null;
  if(!trafego)
    return 'Tráfego pausado nesta revisão (?traffic=1 prova o fluxo): chegue perto do sinal e atravesse com cuidado.';
  return sinalPedestre
    ?'Verde de pedestres: atravesse pela faixa até o sinal.'
    :'Aguarde o verde de pedestres antes de atravessar até o sinal.';
}
function penalidadeTotal(estado){
  return estado.penalidades.batida+estado.penalidades.queda
    +estado.penalidades.vermelho;
}
function aplicarPenalidade(estado,tipo,quantidade,agora){
  const regra=PENALIDADES[tipo];
  const atual=estado.penalidades[tipo];
  const nova=Math.min(regra.teto,atual+quantidade*regra.porEvento);
  const delta=nova-atual;
  if(delta>0){
    estado.penalidades[tipo]=nova;
    estado.pontos-=delta;
    estado.ultimaPenalidade={tipo,pontos:-delta,emMs:agora};
  }
  return delta;
}
function bonusVariaveisDe(estado){
  const prazo=bonusPrazoDe(estado.entregaAtivaMs,estado.prazoEntregaMs);
  const itens={
    semBatida:estado.eventos.batidas===0?BONUS_VARIAVEIS.semBatida:0,
    semQueda:estado.eventos.quedas===0?BONUS_VARIAVEIS.semQueda:0,
    sinalVerde:estado.sinalAvaliacao==='verde'?BONUS_VARIAVEIS.sinalVerde:0,
    prazo:prazo.bonus,
  };
  return {...itens,total:Object.values(itens).reduce((s,v)=>s+v,0),
    atrasada:prazo.atrasada};
}
// Pontos de um save, recalculados das etapas/eventos/bonus — unica
// fonte p/ restore e cartao do menu (C5: disco nao promete pontos).
// 'etapas' entra porque o retorno curto do tutorial paga 100 via
// etapa.pontos, nao os 150 de PONTOS_ETAPA.retorno.
// Contagem de eventos saneada: negativo/fracionario/NaN do disco
// nao vira penalidade negativa (pontos fabricados no recalculo).
const contagem=v=>finito(v)&&v>0?Math.floor(v):0;
export function pontosRestauradosDe(entrada){
  // Entrada nula/etapas nao-lista degradam p/ recalculo sem etapas
  // (PONTOS_ETAPA canonico), nao lancam no cartao do menu.
  const {concluidas,eventos,sinal,entregaAtivaMs,completa,
    prazoEntregaMs:prazoMs}=entrada??{};
  const etapas=Array.isArray(entrada?.etapas)?entrada.etapas:[];
  const unicas=[...new Set(Array.isArray(concluidas)?concluidas:[])];
  // Etapa desconhecida nao paga: o ??25 fabricava pontos de id
  // inventado no recalculo (prefixo do restore ja barra, a funcao
  // exportada nao pode depender disso).
  const somaEtapas=unicas.reduce((soma,id)=>{
    // Id de etapa so vale texto de verdade: array/objeto com
    // toString ('retorno') coagia na chave de PONTOS_ETAPA e
    // pagava a etapa sem concluir (includes('retorno') nem
    // casava p/ o bonus). Etapa null/esparsa na lista lancava
    // no find (find visita buraco como undefined) em vez de
    // cair no canonico; pontos fracionarios nao sao numero que
    // o recalculo produza (etapas/bonus/penalidades inteiros).
    if(typeof id!=='string')return soma;
    const p=etapas.find(e=>e?.id===id)?.pontos;
    // Id herdado do prototipo ('constructor'/'__proto__') nao e
    // etapa: PONTOS_ETAPA[id] devolvia funcao/objeto herdado e o
    // recalculo virava NaN; pontos de etapa absurdos idem.
    const canonico=Object.hasOwn(PONTOS_ETAPA,id)?PONTOS_ETAPA[id]:0;
    return soma+(Number.isInteger(p)&&p>=0&&p<=100000?p:canonico);},0);
  const penalidades=Math.min(PENALIDADES.batida.teto,contagem(eventos?.batidas)*PENALIDADES.batida.porEvento)
    +Math.min(PENALIDADES.queda.teto,contagem(eventos?.quedas)*PENALIDADES.queda.porEvento)
    +Math.min(PENALIDADES.vermelho.teto,contagem(eventos?.vermelhos)*PENALIDADES.vermelho.porEvento);
  let pontos=somaEtapas-penalidades;
  if(unicas.includes('retorno')){
    pontos+=BONUS_CONCLUSAO;
    // completa so vale booleano de verdade: 'false' em string e
    // truthy e pagava o bonus variavel da missao completa no
    // recalculo de uma curta (mesma regua dos gates do HUD).
    if(completa===true)pontos+=bonusVariaveisDe({eventos:{
        batidas:contagem(eventos?.batidas),quedas:contagem(eventos?.quedas),
        vermelhos:contagem(eventos?.vermelhos)},
      sinalAvaliacao:sinal??null,entregaAtivaMs:entregaAtivaMs??null,
      prazoEntregaMs:prazoMs}).total;
  }
  return pontos;
}
function montarResumo(estado){
  const prazo=bonusPrazoDe(estado.entregaAtivaMs,estado.prazoEntregaMs);
  return {
    completa:estado.completa,
    pontos:estado.pontos,
    pontosEtapas:estado.concluidas.reduce((s,c)=>s+(c.pontosEtapa??0),0),
    bonusConclusao:BONUS_CONCLUSAO,
    bonusVariaveis:estado.bonusVariaveis,
    penalidades:{...estado.penalidades,total:penalidadeTotal(estado)},
    eventos:{...estado.eventos},
    sinalAvaliacao:estado.sinalAvaliacao,
    entregaAtivaMs:estado.entregaAtivaMs,
    prazoEntregaMs:estado.completa?estado.prazoEntregaMs:null,
    entregaAtrasada:estado.completa?prazo.atrasada:null,
    duracaoMs:estado.duracaoAtivaMs,
    distanciaPercorridaM:Math.round(estado.distanciaPercorridaM),
    extraConcluida:estado.extraConcluida,
  };
}

// Chegada pelo fim da rota: raio de waypoint, sem afrouxar etapa
// de raio menor (retorno: 4 m em volta do fim, junto ao spawn).
const fimRotaValido=etapa=>etapa?.fimRota
  &&pontoValido(etapa.fimRota.x,etapa.fimRota.z)?etapa.fimRota:null;
const raioFimRota=etapa=>finito(etapa?.raioM)
  ?Math.min(etapa.raioM,RAIO_WAYPOINT_M):RAIO_WAYPOINT_M;
const chegouFimRota=(etapa,p)=>{const fim=fimRotaValido(etapa);
  return Boolean(fim&&dist(p,[fim.x,fim.z])<=raioFimRota(etapa));};

// Avanca no maximo uma ETAPA por update (waypoints podem avancar
// varios). Relogio: tempo ativo — delta entre updates acima de 500 ms
// e pausa/aba oculta e nao conta (update roda a 10 Hz no main).
export function avancarObjetivo(estado,entrada){
  // Entrada nula degrada p/ update sem jogador (enabled=false,
  // motivo declarado), como o update(null) dos paineis irmaos.
  const {jogador=null,headingRad=null,visivel=true,trafego:trafegoBruto=false,
    sinalPedestre:sinalBruto=null,agoraMs=null,eventos=null}=entrada??{};
  // Trafego/sinal so valem booleanos de verdade: 'false' em string
  // e truthy e avaliava o sinal com trafego declarado desligado
  // (vermelho fantasma) ou declarava verde com sinal desligado
  // (bonus sem verde real). Mesma regua dos gates do HUD.
  const trafego=trafegoBruto===true;
  const sinalPedestre=sinalBruto===true;
  const p=xz(jogador),rumo=rumoGraus(headingRad);
  // Y finito absurdo (1e308) e sampler quebrado, nao prova de
  // nivel errado: so finito passava e a chegada nunca concluia
  // (nivelOk false p/ sempre), enquanto sem y/NaN chega por XZ.
  // Mesmo teto SSOT do XZ e do y do marco (COORD_MAX_M); fora
  // dele vale sem y declarado, checkpoint cai no y da etapa.
  const pY=Array.isArray(jogador)&&finito(jogador[1])
    &&Math.abs(jogador[1])<=COORD_MAX_M?jogador[1]:null;
  // Nivel compativel (C5): sem y do jogador ou sem tolerancia da
  // etapa, nao inventa bloqueio; com os dois, |dy| tem que caber.
  const nivelOk=(y,tolerancia=TOLERANCIA_Y_CHEGADA_M)=>
    tolerancia===null||!finito(y)||pY===null||Math.abs(pY-y)<=tolerancia;
  const agora=finito(agoraMs)?agoraMs:null;
  if(p&&estado.ultimaPos){
    const passo=dist(p,estado.ultimaPos);
    // Satura no teto do save (SSOT, mesma regua dos eventos):
    // sessao longa andando/dirigindo passava de 200 km e o
    // autosave inteiro voltava null (montarSaveMissao reprova
    // distancia acima do teto), perdendo o progresso.
    if(passo<=10)estado.distanciaPercorridaM=Math.min(
      TETO_DISTANCIA_SAVE_M,estado.distanciaPercorridaM+passo);
  }
  if(p)estado.ultimaPos=p;
  if(p&&estado.comecouEm===null&&agora!==null)estado.comecouEm=agora;
  if(agora!==null){
    if(estado.ultimoAgoraMs!==null&&estado.comecouEm!==null
      &&!estado.principalConcluido){
      const delta=agora-estado.ultimoAgoraMs;
      // Idem duracao ativa: acima de 24 h o autosave/recorde/
      // resumo rejeitavam o numero inteiro; satura no teto.
      if(delta>0&&delta<=500)estado.duracaoAtivaMs=Math.min(
        TETO_DURACAO_SAVE_MS,estado.duracaoAtivaMs+delta);
    }
    estado.ultimoAgoraMs=agora;
  }
  // Eventos cumulativos do main (batidas/quedas): diferenca contra o
  // ultimo valor visto; primeira leitura e baseline (sem penalizar o
  // que aconteceu antes da missao/restore).
  if(eventos&&estado.completa&&!estado.principalConcluido){
    for(const [chave,tipo] of [['batidas','batida'],['quedas','queda']]){
      // Contador negativo/fracionario e dado quebrado: baseline
      // negativa faria o contador real seguinte virar penalidade
      // fantasma. Ignora ate vir contagem valida.
      const bruto=eventos[chave];
      if(!finito(bruto)||bruto<0)continue;
      const valor=Math.floor(bruto);
      if(estado.eventosVistos[chave]===null){estado.eventosVistos[chave]=valor;continue;}
      const delta=Math.max(0,Math.round(valor-estado.eventosVistos[chave]));
      estado.eventosVistos[chave]=valor;
      if(delta>0){
        // Satura no teto do save (SSOT, mesma regua do restore):
        // contador ao vivo absurdo (1e9) saturava a penalidade mas
        // envenenava eventos e o autosave inteiro voltava null,
        // perdendo o progresso. Penalidade ja saturava no teto.
        estado.eventos[chave]=Math.min(TETO_EVENTOS_SAVE,
          estado.eventos[chave]+delta);
        aplicarPenalidade(estado,tipo,delta,agora);
      }
    }
  }
  const etapa=estado.etapas[estado.indice]??null;
  let concluiuAgora=null;
  if(etapa&&p){
    if(etapa.waypoints?.length){
      // Anti-travamento: longe do waypoint atual mas perto de um
      // posterior do mesmo trecho = atalho legitimo, salta o indice.
      const atualWp=etapa.waypoints[estado.waypointIndice];
      if(atualWp&&dist(p,[atualWp[0],atualWp[2]])>120){
        for(let i=estado.waypointIndice+1;i<etapa.waypoints.length;i++){
          const w=etapa.waypoints[i];
          if(dist(p,[w[0],w[2]])<60&&nivelOk(w[1])){estado.waypointIndice=i;break;}
        }
      }
      while(estado.waypointIndice<etapa.waypoints.length){
        const w=etapa.waypoints[estado.waypointIndice];
        if(dist(p,[w[0],w[2]])<=RAIO_WAYPOINT_M&&nivelOk(w[1])){
          estado.waypointIndice+=1;
          // Checkpoint: ultimo waypoint alcancado da etapa atual —
          // R/reset retoma daqui, nao do spawn (main consome). So
          // nasce dentro da regua do save (posicaoValidaSave):
          // waypoint com y/XZ fora dela rejeitava o save inteiro
          // no autosave; fora, mantem o checkpoint anterior.
          if(posicaoValidaSave([w[0],w[1],w[2]]))
            estado.checkpoint={etapaId:etapa.id,posicao:[w[0],w[1],w[2]],
              waypointIndice:estado.waypointIndice};
        }
        else break;
      }
    }
    if(etapa.id==='olhar'){
      if(!estado.inicioPos)estado.inicioPos=p;
      // Rumo inicial captura no primeiro heading finito: se o
      // primeiro update veio sem rumo (camera ainda subindo), o
      // giro nunca contava e a etapa so fechava andando.
      // Rumo absurdo nao captura a base do giro: envenenava
      // inicioRumo e o resto arbitrario concluia 'olhar' sozinho.
      if(!rumoValido(estado.inicioRumo)&&rumoValido(headingRad))
        estado.inicioRumo=headingRad;
      const giro=rumoValido(headingRad)&&rumoValido(estado.inicioRumo)
        ?Math.abs(normalizarAngulo(headingRad-estado.inicioRumo)??0):0;
      const andou=dist(p,estado.inicioPos);
      if(giro>=GIRO_TUTORIAL_RAD)concluiuAgora='giro';
      else if(andou>=ANDAR_TUTORIAL_M)concluiuAgora='andou';
    }else if(etapa.chegada==='bbox'&&etapa.bbox){
      if((distanciaBboxM(p,etapa.bbox)<=MARGEM_BBOX_MERCADO_M
        ||chegouFimRota(etapa,p))
        &&nivelOk(etapa.y,etapa.toleranciaYM??null))
        concluiuAgora='chegou-bbox';
    }else if(finito(etapa.x)
      &&(dist(p,[etapa.x,etapa.z])<=etapa.raioM||chegouFimRota(etapa,p))
      &&nivelOk(etapa.y,etapa.toleranciaYM??null)){
      concluiuAgora='chegou';
    }
    if(concluiuAgora){
      if(etapa.id==='sinal'){
        estado.sinalAvaliacao=!trafego?'nao-avaliado'
          :sinalPedestre?'verde':'vermelho';
        if(estado.completa&&estado.sinalAvaliacao==='vermelho'
          &&estado.eventos.vermelhos===0){
          estado.eventos.vermelhos=1;
          aplicarPenalidade(estado,'vermelho',1,agora);
        }
      }
      if(etapa.id==='mercado')estado.entregaAtivaMs=estado.duracaoAtivaMs;
      const ehUltimaPrincipal=!etapa.opcional
        &&estado.concluidas.filter(c=>c.id!=='extra-palacio').length+1
          >=estado.totalPrincipal;
      let paga=etapa.pontos??PONTOS_ETAPA[etapa.id]??25;
      const pontosEtapa=paga;
      if(ehUltimaPrincipal){
        paga+=BONUS_CONCLUSAO;
        if(estado.completa){
          estado.bonusVariaveis=bonusVariaveisDe(estado);
          paga+=estado.bonusVariaveis.total;
        }
      }
      estado.pontos+=paga;
      estado.ultimaRecompensa={etapaId:etapa.id,pontos:paga,
        pontosEtapa,emMs:agora};
      estado.concluidas.push({id:etapa.id,como:concluiuAgora,emMs:agora,
        pontos:paga,pontosEtapa});
      estado.indice+=1;
      estado.waypointIndice=0;
      const proxima=estado.etapas[estado.indice]??null;
      // Checkpoint so dentro da regua do save (posicaoValidaSave):
      // jogador sem y conclui por XZ, mas [x,null,z] rejeitava o
      // save inteiro no montarSaveMissao — e y finito absurdo
      // (1e308, ou 600 acima do teto) idem, XZ idem. Sem y do
      // jogador (ou fora da regua) usa o y da etapa concluida;
      // nenhum candidato valido, mantem o checkpoint anterior.
      const yCheckpoint=[pY,finito(etapa.y)?etapa.y:null]
        .find(y=>y!==null&&posicaoValidaSave([p[0],y,p[1]]))??null;
      if(proxima&&yCheckpoint!==null)
        estado.checkpoint={etapaId:proxima.id,
          posicao:[p[0],yCheckpoint,p[1]],waypointIndice:0};
      if(ehUltimaPrincipal){
        estado.principalConcluido=true;
        if(agora!==null)estado.concluidoEm=agora;
        estado.resumo=montarResumo(estado);
      }
      if(etapa.opcional){
        estado.extraConcluida=true;
        estado.resumo=montarResumo(estado);
      }
    }
  }
  const atual=estado.etapas[estado.indice]??null;
  const concluido=estado.principalConcluido;
  const extraPendente=Boolean(atual?.opcional);
  // Alvo publico: waypoint atual (se houver) senao o marco/destino.
  let alvo=null,waypointInfo=null,rotaRestante=null,distanciaRotaM=null;
  // C5: distancia declarada — 'rota' (soma dos trechos restantes)
  // ou 'linha-reta'/'bbox'; painel nao anuncia reta como se fosse
  // caminho andavel pela escarpa.
  let distanciaTipo=null;
  if(atual&&finito(atual.x)){
    const restantes=(atual.waypoints??[]).slice(estado.waypointIndice);
    const fimRota=fimRotaValido(atual);
    if(restantes.length){
      const w=restantes[0];
      alvo={x:w[0],y:w[1],z:w[2]};distanciaTipo='rota';
      // Rota restante termina no fim da rota (no da navigation),
      // nao no centro do marco: o ultimo segmento desenhado/somado
      // era a reta penultimo waypoint -> centro do edificio.
      rotaRestante=[...restantes.map(q=>[q[0],q[2]]),
        fimRota?[fimRota.x,fimRota.z]
          :[atual.destinoFinal.x,atual.destinoFinal.z]];
      if(p){
        distanciaRotaM=dist(p,[alvo.x,alvo.z]);
        for(let i=0;i+1<rotaRestante.length;i++)
          distanciaRotaM+=dist(rotaRestante[i],rotaRestante[i+1]);
      }
      waypointInfo={indice:estado.waypointIndice+1,
        total:atual.waypoints.length+(fimRota?1:0),
        raioM:RAIO_WAYPOINT_M,
        distanciaTrechoRestanteM:distanciaRotaM};
    }else if(fimRota){
      // Waypoints esgotados: o alvo segue sendo o fim da rota
      // (ultimo ponto do trecho), nunca o centro do marco em
      // linha reta — era o trecho final inteiro da descida.
      alvo={x:fimRota.x,y:fimRota.y??atual.y??null,z:fimRota.z};
      distanciaTipo='rota';
      rotaRestante=[[fimRota.x,fimRota.z]];
      if(p)distanciaRotaM=dist(p,[alvo.x,alvo.z]);
      waypointInfo={indice:(atual.waypoints?.length??0)+1,
        total:(atual.waypoints?.length??0)+1,raioM:raioFimRota(atual),
        distanciaTrechoRestanteM:distanciaRotaM};
    }else{
      alvo={x:atual.x,y:atual.y??null,z:atual.z};
      distanciaTipo=atual.chegada==='bbox'&&atual.bbox?'bbox':'linha-reta';
      if(p)distanciaRotaM=atual.chegada==='bbox'&&atual.bbox
        ?distanciaBboxM(p,atual.bbox):dist(p,[alvo.x,alvo.z]);
    }
  }
  let direcao=null,rumoAlvoGraus=null;
  if(atual&&p&&alvo){
    const dAlvo=dist(p,[alvo.x,alvo.z]);
    rumoAlvoGraus=dAlvo<0.5?null
      :rumoGraus(Math.atan2(alvo.x-p[0],-(alvo.z-p[1])));
    if(rumoAlvoGraus!==null&&rumo!==null)
      direcao=direcaoRelativa(normalizarAngulo((rumoAlvoGraus-rumo)*Math.PI/180)*180/Math.PI);
  }
  const enabled=estado.etapas.length>0&&Boolean(p);
  const prazoInfo=estado.completa?{
    prazoEntregaMs:estado.prazoEntregaMs,
    restanteMs:estado.entregaAtivaMs===null
      ?estado.prazoEntregaMs-estado.duracaoAtivaMs:null,
    atrasada:estado.entregaAtivaMs!==null
      ?bonusPrazoDe(estado.entregaAtivaMs,estado.prazoEntregaMs).atrasada
      :estado.duracaoAtivaMs>estado.prazoEntregaMs,
    entregaAtivaMs:estado.entregaAtivaMs,
    bonusPrazo:estado.entregaAtivaMs===null?null
      :bonusPrazoDe(estado.entregaAtivaMs,estado.prazoEntregaMs).bonus,
  }:null;
  const concluidasPrincipais=estado.concluidas
    .filter(c=>c.id!=='extra-palacio').length;
  return {enabled,visible:visivel===true,concluido,extraPendente,
    extraConcluida:estado.extraConcluida,completa:estado.completa,
    fonte:estado.etapas.length?'marcos-do-dado':null,
    rota:estado.rota,omitidasMotivos:estado.omitidasMotivos,
    etapa:atual?{id:atual.id,titulo:atual.titulo,marcoId:atual.marcoId,
      label:atual.label,raioM:waypointInfo?(waypointInfo.raioM??RAIO_WAYPOINT_M):atual.raioM,
      x:alvo?.x??atual.x,y:alvo?.y??atual.y??null,z:alvo?.z??atual.z,
      toleranciaYM:atual.toleranciaYM??null,
      // nivelOk e do ALVO publicado (etapa.y acima e o y do
      // waypoint atual), nao do fim da etapa: na descida, jogador
      // no nivel certo do waypoint (y=40) lia nivelOk false porque
      // a comparacao era contra o y final da etapa (y=7) — a mesma
      // regua que consome o waypoint (nivelOk(w[1])).
      nivelOk:atual.toleranciaYM==null||!finito(alvo?.y??atual.y)||pY===null
        ?null:Math.abs(pY-(alvo?.y??atual.y))<=atual.toleranciaYM,
      destinoFinal:atual.destinoFinal,waypoint:waypointInfo,
      rotaRestante,chegada:atual.chegada,opcional:Boolean(atual.opcional),
      pontos:atual.pontos}:null,
    indice:Math.min(concluidasPrincipais+1,Math.max(estado.totalPrincipal,1)),
    total:estado.totalPrincipal,
    progresso:estado.totalPrincipal
      ?concluidasPrincipais/estado.totalPrincipal:0,
    concluidas:estado.concluidas.map(c=>c.id),
    omitidas:estado.omitidas,distanciaM:distanciaRotaM,distanciaTipo,
    direcao,rumoAlvoGraus,
    waypointIndice:estado.waypointIndice,
    dica:concluido&&!extraPendente
      ?(estado.completa
        ?'Entrega feita e retorno concluído. Explore a cidade ou aperte O para esconder o objetivo.'
        :'Ida e volta concluídas. Explore o corredor ou aperte O para esconder o objetivo.')
      :dicaDaEtapa(atual,{trafego,sinalPedestre}),
    missao:{pontos:estado.pontos,ultimaRecompensa:estado.ultimaRecompensa,
      ultimaPenalidade:estado.ultimaPenalidade,
      bonusConclusao:BONUS_CONCLUSAO,completa:estado.completa,
      eventos:{...estado.eventos},
      penalidades:{...estado.penalidades,total:penalidadeTotal(estado)},
      sinalAvaliacao:estado.sinalAvaliacao,prazo:prazoInfo,
      checkpoint:estado.checkpoint?{...estado.checkpoint,
        posicao:[...estado.checkpoint.posicao]}:null,
      conflitoAtivo:Boolean(estado.completa&&!estado.principalConcluido),
      resumo:estado.resumo,
      proximaMissao:estado.proximaMissao?{...estado.proximaMissao,
        desbloqueada:concluido}:null},
    distanciaPercorridaM:estado.distanciaPercorridaM,
    duracaoMs:estado.comecouEm!==null?estado.duracaoAtivaMs:null,
    motivo:enabled?null:(estado.motivo??'sem posição do jogador')};
}

function formatarMinutos(ms){
  // Acima do teto de sessao (24 h, mesma regua do save/recorde) e
  // dado quebrado, nao "1666666666666666500000:40" no painel.
  if(!finito(ms)||ms>24*60*60*1000)return null;
  const s=Math.max(0,Math.round(ms/1000));
  return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;
}
export function textoResumoMissao(resumo){
  // Mesma regua de lerResumoMissao/recordeValido, sem depender do
  // chamador: pontos fracionario/negativo/absurdo nao e resumo, e
  // booleano so vale de verdade — completa/entregaAtrasada/
  // extraConcluida 'false' (truthy) anunciavam entrega atrasada e
  // extra concluida de uma missao curta. Componente fora do teto
  // das constantes da missao cai p/ 0, como o negativo ja caia.
  if(!resumo||typeof resumo!=='object'
    ||!Number.isInteger(resumo.pontos)
    ||resumo.pontos<0||resumo.pontos>100000)return null;
  const num=(v,teto)=>Number.isInteger(v)&&v>0&&v<=teto?v:0;
  const tetoEtapas=Object.values(PONTOS_ETAPA).reduce((s,v)=>s+v,0);
  const tetoPenalidades=Object.values(PENALIDADES)
    .reduce((s,p)=>s+p.teto,0);
  const partes=[`+${resumo.pontos} pontos`,
    `etapas ${num(resumo.pontosEtapas,tetoEtapas)}`,
    `bônus ${num(resumo.bonusConclusao,BONUS_CONCLUSAO)}`];
  const bv=resumo.completa===true
    &&resumo.bonusVariaveis&&typeof resumo.bonusVariaveis==='object'
    ?resumo.bonusVariaveis:null;
  if(bv)partes.push(
    `variáveis +${num(bv.total,BONUS_VARIAVEIS.prazoCheio
      +BONUS_VARIAVEIS.semBatida+BONUS_VARIAVEIS.semQueda
      +BONUS_VARIAVEIS.sinalVerde)} `
    +`(prazo ${num(bv.prazo,BONUS_VARIAVEIS.prazoCheio)}, sem batida ${num(bv.semBatida,BONUS_VARIAVEIS.semBatida)}, `
    +`sem queda ${num(bv.semQueda,BONUS_VARIAVEIS.semQueda)}, sinal ${num(bv.sinalVerde,BONUS_VARIAVEIS.sinalVerde)})`);
  const pen=num(resumo.penalidades?.total,tetoPenalidades);
  if(pen>0)partes.push(`penalidades −${pen}`);
  const tempo=formatarMinutos(resumo.duracaoMs);
  if(tempo!==null)partes.push(`tempo ativo ${tempo}`);
  if(resumo.completa===true&&typeof resumo.entregaAtrasada==='boolean')
    partes.push(resumo.entregaAtrasada
      ?'entrega atrasada':'entrega no prazo');
  if(resumo.extraConcluida===true)partes.push('extra Palácio concluída');
  return partes.join(' · ');
}

// Prefixo de concluidas deste dado, por indice: every() pula buraco
// de array esparso e new Array(2) "concluia" olhar/juncao no restore
// direto (saveMissao ja barra no save; aqui e a mesma regua p/
// pontosDoSave/restaurar, sem depender do chamador ter validado).
function prefixoConcluidasValido(concluidas,ids){
  if(!Array.isArray(concluidas)||concluidas.length>=ids.length)return false;
  for(let i=0;i<concluidas.length;i++)if(concluidas[i]!==ids[i])return false;
  return true;
}

export function criarObjetivoTutorial(el,opcoes={}){
  // Opcoes null degradam p/ o padrao declarado (sem etapas,
  // objetivo desabilitado), nao derrubam a criacao na
  // desestruturacao — mesma regra do avancarObjetivo/update(null).
  el=elementoDoPainel(el);
  const {config=null,rede=null,corredor=null,
    storage=null,rota=null}=opcoes??{};
  const dados=corredor??extrairCorredor(config,rede);
  let estado=criarEstadoObjetivo(dados,rota),visivel=true,ultimaEntrada={};
  const cofre=storage??(typeof localStorage!=='undefined'?localStorage:null);
  let recorde=lerRecorde(cofre,estado.completa),novoRecorde=false;
  let recordePrincipalGravado=false,recordeExtraGravado=false;
  let ultimo=avancarObjetivo(estado,{visivel});
  const titulo=elementoDoPainel(el?.querySelector?.('[data-objetivo-titulo]'));
  const texto=elementoDoPainel(el?.querySelector?.('[data-objetivo-texto]'));
  const dica=elementoDoPainel(el?.querySelector?.('[data-objetivo-dica]'));
  const barra=elementoDoPainel(el?.querySelector?.('[data-objetivo-barra]'));
  const trilho=elementoDoPainel(el?.querySelector?.('[data-objetivo-trilho]'))
    ??elementoDoPainel(barra?.parentElement);
  let ultimoProgressoAria=null;
  let linhaRua=elementoDoPainel(el?.querySelector?.('[data-objetivo-rua]'));
  if(linhaRua&&!('style' in linhaRua))linhaRua=null;
  if(!linhaRua&&el?.appendChild&&typeof document!=='undefined'&&document.createElement){
    linhaRua=document.createElement('div');
    linhaRua.setAttribute('data-objetivo-rua','');
    if(el.insertBefore&&dica)el.insertBefore(linhaRua,dica);
    else el.appendChild(linhaRua);
  }
  // Classe unica .hud-rua-atual (styles.css), mesma da bussola.
  if(linhaRua)linhaRua.className='hud-rua-atual';
  function avaliarRecorde(){
    if(ultimo.duracaoMs===null)return;
    novoRecorde=!recorde||ultimo.missao.pontos>recorde.pontos
      ||(ultimo.missao.pontos===recorde.pontos
        &&ultimo.duracaoMs<recorde.duracaoMs);
    if(novoRecorde){
      recorde={pontos:ultimo.missao.pontos,duracaoMs:ultimo.duracaoMs,
        distanciaPercorridaM:Math.round(ultimo.distanciaPercorridaM),
        completa:ultimo.completa,extraConcluida:ultimo.extraConcluida};
      gravarRecorde(cofre,recorde);
    }
    if(ultimo.missao.resumo){
      try{cofre?.setItem?.(RESUMO_KEY,JSON.stringify({
        ...ultimo.missao.resumo,novoRecorde}));}catch{/* sem storage */}
    }
  }
  function update(entrada={}){
    entrada=entrada??{};
    ultimaEntrada=entrada;
    // Relogio do painel so vale finito: agoraMs NaN/texto passava
    // pelo ?? (so null/undefined caem no padrao), a missao concluia
    // com duracaoMs null e avaliarRecorde queimava a flag sem
    // gravar recorde/resumo — nem um relogio valido depois gravava.
    // Invalido vale ausente: o relogio real do painel, como omitido.
    const agoraMs=finito(entrada.agoraMs)?entrada.agoraMs:Date.now();
    ultimo=avancarObjetivo(estado,{...entrada,visivel,agoraMs});
    if(ultimo.concluido&&!recordePrincipalGravado){
      recordePrincipalGravado=true;avaliarRecorde();
    }
    if(ultimo.extraConcluida&&!recordeExtraGravado){
      recordeExtraGravado=true;avaliarRecorde();
    }
    ultimo={...ultimo,ruaAtual:ruaAtualValida(dados?.ruaAtual),
      missao:{...ultimo.missao,recorde,novoRecorde,
        resumo:ultimo.missao.resumo
          ?{...ultimo.missao.resumo,novoRecorde}:null}};
    if(el){
      el.hidden=!visivel||!ultimo.enabled;
      // Elemento sem dataset (fake/lab) nao derruba o update,
      // mesma regra do minimapa/bussola/HUD runtime.
      const ds=datasetDoPainel(el);
      if(ds){
        ds.etapa=ultimo.extraPendente?'extra-palacio'
          :ultimo.concluido?'concluido':(ultimo.etapa?.id??'sem-objetivo');
        ds.indice=String(ultimo.indice);
        ds.total=String(ultimo.total);
        ds.concluido=String(ultimo.concluido);
        ds.completa=String(ultimo.completa);
        ds.pontos=String(ultimo.missao.pontos);
        ds.distancia=ultimo.distanciaM===null?'sem-alvo'
          :String(Math.round(ultimo.distanciaM));
        ds.ruaAtual=ultimo.ruaAtual?.nome??'sem-nome';
        ds.ruaMotivo=ultimo.ruaAtual?.motivo??'nomeada';
      }
      if(linhaRua){
        if(ultimo.ruaAtual?.nome){
          linhaRua.textContent=`Rua atual: ${ultimo.ruaAtual.nome}`;
          linhaRua.style.display='';
          linhaRua.setAttribute?.('title','Rua atual (nome candidato do dado)');
        }else{linhaRua.textContent='';linhaRua.style.display='none';}
      }
      // Sem etapas no dado (sem Início/Junção/Sinal) o estado ja
      // declara enabled:false + motivo, mas o painel lia
      // etapa.titulo de null e derrubava o update inteiro do HUD
      // em vez de esconder o painel com o motivo declarado.
      const cabeca=ultimo.concluido&&!ultimo.extraPendente
        ?'Objetivo concluído'
        :ultimo.extraPendente?'Missão concluída · extra opcional'
        :!ultimo.etapa?'Objetivo indisponível'
        :`Objetivo · etapa ${ultimo.indice}/${ultimo.total}`;
      const resumoTxt=textoResumoMissao(ultimo.missao.resumo);
      const corpo=ultimo.concluido&&!ultimo.extraPendente
        ?`${resumoTxt}${novoRecorde?' · novo recorde!':''}`
        :ultimo.extraPendente
          ?`${resumoTxt}${novoRecorde?' · novo recorde!':''} · `
            +`${ultimo.etapa.titulo}`
            +(ultimo.distanciaM!==null
              ?` — ${Math.round(ultimo.distanciaM)} m${ultimo.direcao?` ${ultimo.direcao}`:''}`:'')
          :!ultimo.etapa?(ultimo.motivo??'sem etapas no dado')
          :ultimo.etapa.titulo
            +(ultimo.distanciaM!==null
              ?` — ${Math.round(ultimo.distanciaM)} m${ultimo.distanciaTipo==='rota'?' de rota':ultimo.distanciaTipo==='linha-reta'?' em linha reta':''}${ultimo.direcao?` ${ultimo.direcao}`:''}`:'')
            +` · ${ultimo.missao.pontos} pts`;
      if(titulo)titulo.textContent=`${cabeca} · O liga/desliga`;
      if(texto)texto.textContent=corpo;
      let dicaTxt=ultimo.dica??'';
      const prazo=ultimo.missao.prazo;
      if(prazo&&!ultimo.concluido&&['lacerda','mercado'].includes(ultimo.etapa?.id)){
        dicaTxt+=prazo.atrasada
          ?' Entrega atrasada: o bônus de prazo diminui, sem game over.'
          :` Prazo suave da entrega: faltam ${formatarMinutos(prazo.restanteMs)} de tempo ativo.`;
      }
      const rec=ultimo.missao.ultimaRecompensa;
      const agoraPainel=agoraMs;
      if(rec&&rec.emMs!==null&&agoraPainel-rec.emMs<4000)
        dicaTxt+=` +${rec.pontos} pts pela etapa concluída.`;
      if(ultimo.missao.penalidades.total>0&&!ultimo.concluido)
        dicaTxt+=` Penalidades até aqui: −${ultimo.missao.penalidades.total} `
          +`(batidas ${ultimo.missao.eventos.batidas}, quedas ${ultimo.missao.eventos.quedas}, `
          +`vermelhos ${ultimo.missao.eventos.vermelhos}).`;
      if(dica)dica.textContent=dicaTxt;
      const progressoPct=Math.round(ultimo.progresso*100);
      if(barra)barra.style.width=`${progressoPct}%`;
      // progressbar (index.html): valor so quando muda (update e 10x/s)
      if(trilho&&ultimoProgressoAria!==progressoPct){
        ultimoProgressoAria=progressoPct;
        trilho.setAttribute?.('aria-valuenow',String(progressoPct));
      }
      const ruaTxt=ultimo.ruaAtual?.nome
        ?` Rua atual ${ultimo.ruaAtual.nome} (nome candidato do dado).`
        :(ultimo.ruaAtual?` Sem nome de rua (${ultimo.ruaAtual.motivo}).`:'');
      el.setAttribute?.('aria-label',`${cabeca}: ${corpo}. ${dicaTxt}${ruaTxt}`);
    }
    return ultimo;
  }
  return {corredor:dados,update,
    setVisible(v){visivel=v===true;return update(ultimaEntrada);},
    // Sem depender de `this`: toggle desestruturado tambem funciona.
    toggle(){visivel=!visivel;return update(ultimaEntrada);},
    reset(){estado=criarEstadoObjetivo(dados,rota);novoRecorde=false;
      recordePrincipalGravado=false;recordeExtraGravado=false;
      return update(ultimaEntrada);},
    // Pontos recalculados de um save p/ o cartao do menu, sem restaurar
    // nada: mesma regra de prefixo do restaurar; incompativel -> null
    // (cartao nao promete numero). Unico dono do recalculo (C5).
    pontosDoSave(save){
      const ids=estado.etapas.map(e=>e.id);
      const concluidas=Array.isArray(save?.concluidas)?save.concluidas:null;
      if(!prefixoConcluidasValido(concluidas,ids))return null;
      return pontosRestauradosDe({concluidas,eventos:save.eventos,
        sinal:save.sinal??null,entregaAtivaMs:save.entregaAtivaMs??null,
        etapas:estado.etapas,completa:estado.completa,
        prazoEntregaMs:estado.prazoEntregaMs});
    },
    // Restaura save v2 validado (saveMissao.js). Concluidas precisam
    // ser prefixo das etapas DESTE dado; pontos recalculados das
    // etapas + penalidades dos eventos + bonus (se principal feita),
    // nunca confiados do disco. Sem jogador no update de restore.
    restaurar(save,agoraMs=Date.now()){
      const ids=estado.etapas.map(e=>e.id);
      const concluidas=Array.isArray(save?.concluidas)?save.concluidas:null;
      if(!prefixoConcluidasValido(concluidas,ids))return null;
      // A entrada anterior e da sessao pre-restore (posicao/agora/
      // eventos de onde o jogador estava antes do teleporte do
      // Continuar): setVisible/toggle reaplicam ultimaEntrada e
      // concluiam a etapa restaurada sem o jogador estar nela.
      // Sem entrada ate o proximo update real, como no restaurar.
      ultimaEntrada={};
      estado=criarEstadoObjetivo(dados,rota);
      estado.indice=concluidas.length;
      estado.concluidas=concluidas.map(id=>{
        const etapa=estado.etapas.find(e=>e.id===id);
        return {id,como:'save',emMs:null,
          pontos:etapa?.pontos??PONTOS_ETAPA[id]??25,
          pontosEtapa:etapa?.pontos??PONTOS_ETAPA[id]??25};});
      // Mesmos tetos do save (SSOT): restore direto com duracao/
      // distancia/eventos absurdos (1e308) envenenava o estado e o
      // proximo autosave voltava null inteiro, como o checkpoint
      // fora da regua. Fora do teto degrada p/ o padrao, sem clamp
      // que fabricaria recorde/bonus; evento satura no teto (a
      // penalidade ja saturava).
      estado.eventos={
        batidas:Math.min(TETO_EVENTOS_SAVE,contagem(save.eventos?.batidas)),
        quedas:Math.min(TETO_EVENTOS_SAVE,contagem(save.eventos?.quedas)),
        vermelhos:Math.min(TETO_EVENTOS_SAVE,contagem(save.eventos?.vermelhos))};
      estado.penalidades={
        batida:Math.min(PENALIDADES.batida.teto,
          estado.eventos.batidas*PENALIDADES.batida.porEvento),
        queda:Math.min(PENALIDADES.queda.teto,
          estado.eventos.quedas*PENALIDADES.queda.porEvento),
        vermelho:Math.min(PENALIDADES.vermelho.teto,
          estado.eventos.vermelhos*PENALIDADES.vermelho.porEvento)};
      // Save validado ja garante; restore direto nao aceita avaliacao
      // inventada nem entrega depois do fim da sessao (bonus fabrica).
      estado.sinalAvaliacao=['verde','vermelho','nao-avaliado']
        .includes(save.sinal)?save.sinal:null;
      estado.duracaoAtivaMs=finito(save.duracaoMs)&&save.duracaoMs>0
        &&save.duracaoMs<=TETO_DURACAO_SAVE_MS?save.duracaoMs:0;
      estado.entregaAtivaMs=finito(save.entregaAtivaMs)
        &&save.entregaAtivaMs>=0
        &&save.entregaAtivaMs<=estado.duracaoAtivaMs
        ?save.entregaAtivaMs:null;
      estado.distanciaPercorridaM=finito(save.distanciaPercorridaM)
        &&save.distanciaPercorridaM>0
        &&save.distanciaPercorridaM<=TETO_DISTANCIA_SAVE_M
        ?save.distanciaPercorridaM:0;
      const atual=estado.etapas[estado.indice]??null;
      // Negativo fatiava waypoints do fim (slice(-1)) e o alvo
      // publico virava o ultimo waypoint com indice -1.
      estado.waypointIndice=Math.max(0,Math.min(
        Number.isInteger(save.waypointIndice)?save.waypointIndice:0,
        atual?.waypoints?.length??0));
      estado.pontos=pontosRestauradosDe({concluidas,eventos:estado.eventos,
        sinal:estado.sinalAvaliacao,entregaAtivaMs:estado.entregaAtivaMs,
        etapas:estado.etapas,completa:estado.completa,
        prazoEntregaMs:estado.prazoEntregaMs});
      // Mesma regua do save: checkpoint finito fora dela (restore
      // direto, sem passar pelo validarSaveMissao) envenenava o
      // proximo autosave, que voltava null inteiro.
      estado.checkpoint=posicaoValidaSave(save.checkpoint?.posicao)
        // etapaId do checkpoint e o dele (validado no save), nao o
        // da etapa atual: rotular errado quebrava o destino do R.
        // Mas so vale na regua do save (etapa atual ou ja concluida):
        // restore direto com etapaId 'lixo'/''/' juncao '/futura
        // entrava cru e o proximo autosave voltava null inteiro,
        // como a posicao fora da regua acima. Invalido cai na atual.
        ?{etapaId:save.checkpoint.etapaId===atual?.id
            ||concluidas.includes(save.checkpoint.etapaId)
            ?save.checkpoint.etapaId:(atual?.id??null),
          posicao:[...save.checkpoint.posicao],
          waypointIndice:estado.waypointIndice}:null;
      estado.principalConcluido=concluidas.includes('retorno');
      if(estado.principalConcluido){
        if(estado.completa)estado.bonusVariaveis=bonusVariaveisDe(estado);
        estado.resumo=montarResumo(estado);
        recordePrincipalGravado=true;
      }else{
        recordePrincipalGravado=false;
      }
      recordeExtraGravado=false;
      novoRecorde=false;
      estado.comecouEm=agoraMs-estado.duracaoAtivaMs;
      estado.ultimoAgoraMs=agoraMs;
      ultimo=avancarObjetivo(estado,{visivel,agoraMs});
      ultimo={...ultimo,ruaAtual:ruaAtualValida(dados?.ruaAtual),
        missao:{...ultimo.missao,recorde,novoRecorde}};
      return ultimo;
    },
    checkpoint:()=>ultimo.missao.checkpoint,
    snapshot:()=>ultimo};
}
