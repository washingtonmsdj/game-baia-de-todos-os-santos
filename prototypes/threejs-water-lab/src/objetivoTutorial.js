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
  ruaAtualValida,elementoDoPainel,subelementoDoPainel,
  definirAtributoPainel,escreverCampoPainel,escreverDatasetPainel,
  estiloDoPainel,linhaRuaDoPainel,campoOpcoesPainel,
  campoDadoPainel,itensDadoPainel,listaDoPainel,marcoDoCorredor,
  posicaoXzPainel,alturaYPainel,textoPainel}
  from './minimapaCorredor.js';
import {normalizarAngulo,rumoGraus,direcaoRelativa} from './bussolaMarcos.js';
import {posicaoValidaSave,TETO_DURACAO_SAVE_MS,TETO_DISTANCIA_SAVE_M,
  TETO_EVENTOS_SAVE} from './saveMissao.js';
import {mensagemDeErro,rotuloValorSeguro} from './erroCore.mjs';
import {parseJsonEstrito} from './runtime/jsonEstrito.mjs';
import {gravarStorageConferido,parseJsonStorage} from './dialogoFoco.js';

const finito=v=>typeof v==='number'&&Number.isFinite(v);
// Identidade de marco so vale texto nao-vazio aparado (mesma regua
// de validarMarcos/extrairCorredor): id com espacos nao casava
// spawn/juncao/sinal/palacio (missao vazia com marcos no dado) e
// furava a exclusao da Praca Cairu na proxima missao; id objeto
// virava marco 'missao-[object Object]'.
const textoMarco=textoPainel;
// Jogador com o mesmo teto SSOT do minimapa/bussola (pontoValido):
// coordenada finita absurda (1e308) concluia 'olhar' por giro,
// anunciava distancia 1e+308 e gravava checkpoint que o save
// rejeita inteiro; envenenava inicioPos p/ o update seguinte.
// Fotografia protegida por indice na regua unica do minimapa:
// copia local lia p[0]/p[2] crus (hostil derrubava, mutante
// validava um ponto e avancava com outro).
const xz=posicaoXzPainel;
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
// Passagem ao lado do waypoint (calcada paralela a rota, fora do
// raio de 10 m): ja passou do plano do waypoint rumo ao proximo
// e esta a ate 20 m dele = waypoint vencido, nao guia p/ tras.
export const RAIO_PASSAGEM_WAYPOINT_M=20;
// Ancora da rota candidata nos marcos atuais (mesma regua do
// contrato do dado real): extremo a mais de 40 m do sinal/marco/
// spawn e rota de outro lugar/versao, nao guia desta missao.
export const TOLERANCIA_ANCORA_ROTA_M=40;
// Ancora vertical dos extremos de chao (sinal/Mercado/spawn): so
// o XZ ancorava e rota deslocada inteira em Y (outro datum/
// versao) montava a completa com waypoint inalcancavel — o
// nivelOk da chegada/consumo nunca fechava e nao havia fallback.
// Dado real: dy max. 9,6 m (fim do Mercado x centro do marco);
// 15 m da margem ao dado e, com as emendas entre trechos, so
// deixa passar deslocamento dentro da tolerancia de nivel da
// chegada. A emenda do Lacerda nao ancora no marco (topo
// y~62,8 x base da chegada y~7,3, ~55 m legitimos), mas ancora
// no nivel do fim do trecho Mercado: os dois sao chao da Cidade
// Baixa (dado real difere 0,08 m) e emenda deslocada sozinha
// (87 m ou -73 m, saltos graduais) montava a completa com a
// chegada do Lacerda e o 1o waypoint do Mercado inalcancaveis.
export const TOLERANCIA_ANCORA_Y_ROTA_M=15;
export const MARGEM_BBOX_MERCADO_M=10;
export const GIRO_TUTORIAL_RAD=0.5;
export const ANDAR_TUTORIAL_M=3;
// retorno longo (missao completa) paga 150; o retorno curto do
// tutorial mantem 100 via etapa.pontos (total curto segue 310).
// Constantes da economia congeladas (fundo nas penalidades): sem
// freeze, importador mutando mercado/prazoCheio/teto da batida
// mudava pagamento, teto do recorde e penalidade de toda missao
// em silencio — recorde de 99999 passava a gravar e ler valido.
export const PONTOS_ETAPA=Object.freeze({olhar:10,juncao:50,sinal:50,
  lacerda:100,mercado:200,retorno:150,'extra-palacio':100});
const PONTOS_RETORNO_CURTO=100;
export const BONUS_CONCLUSAO=100;
export const BONUS_VARIAVEIS=Object.freeze({semBatida:75,semQueda:50,
  sinalVerde:50,prazoCheio:100,prazoParcial:50});
export const PENALIDADES=Object.freeze({
  batida:Object.freeze({porEvento:25,teto:150}),
  queda:Object.freeze({porEvento:15,teto:90}),
  vermelho:Object.freeze({porEvento:20,teto:20})});
// Escala de pontos mudou (310 -> 660 base + variaveis): recorde v2 em
// chave nova; o v1 fica intocado no localStorage.
export const RECORDE_KEY='boas-missao-corredor-recorde-v2';
export const RESUMO_KEY='boas-missao-ultimo-resumo-v2';
export const ROTA_MISSAO_URL='/data/missao-corredor-rota.json';
export const ROTA_MISSAO_SCHEMA='boas/missao-rota-v1';
// Teto de waypoints por trecho (rota real: max. 37): sem teto,
// lista/proxy com length de dezenas de milhoes e ponto valido
// por indice travava validarRotaMissao no boot (sonda: >5 s sem
// retornar), em vez de reprovar o trecho nomeado. Folga de sobra
// p/ rota futura mais densa, sem laco sem fim.
export const WAYPOINTS_MAX_POR_TRECHO=4096;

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
  // Metadado na regua unica dos paineis (textoPainel, teto de
  // 120, mesma de validarMarcos): status/de/para gigantes iam
  // crus p/ o snapshot do objetivo/main serializado a cada
  // stats — o validador dos marcos ja truncava, o da rota nao.
  const texto=textoPainel;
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
    // Lista/ponto revogados e length hostil/mutante: a checagem
    // crua e o .length lancavam (listaDoPainel e a regua SSOT do
    // minimapa) em vez de reprovar o trecho nomeado; o tamanho
    // fotografado uma vez e o percorrido.
    const totalWps=listaDoPainel(wpsBrutos)?ler(wpsBrutos,'length'):null;
    let wpsValidos=Number.isInteger(totalWps)&&totalWps>=2
      &&totalWps<=WAYPOINTS_MAX_POR_TRECHO;
    if(wpsValidos)for(let i=0;i<totalWps;i++){
      const p=ler(wpsBrutos,i);
      const ponto=listaDoPainel(p)&&ler(p,'length')===3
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
  // Idem motivo/status da rota nao carregada: motivo gigante
  // virava omitidasMotivos e rota.motivo crus no snapshot.
  const texto=textoPainel;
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
    // Parser estrito SSOT (mesma regua dos marcos): chave
    // duplicada de approved/status lavava a rota candidata.
    return {...validarRotaMissao(parseJsonEstrito(await resp.text())),
      url:urlTexto};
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
  // Distante que colide com marco do circuito nao e marco distante
  // em painel nenhum (extrairCorredor/marcosDistantesValidos do
  // minimapa e o dedupe da bussola excluem; so circuito com
  // coordenada valida ocupa o id). Corredor montado fora da
  // extracao prometia 'missao-spawn'/'missao-juncao' como proxima
  // missao — marco ja usado como etapa, invisivel no minimapa/
  // bussola sobre o mesmo dado. Duplicado idem: primeiro valido
  // vence, como nos paineis.
  const idsCircuito=new Set();
  for(const bruto of itensDadoPainel(campoDadoPainel(corredor,'marcos'))){
    const m=marcoDoCorredor(bruto),id=textoMarco(m.id);
    if(id&&pontoValido(m.x,m.z))idsCircuito.add(id);
  }
  const vistos=new Set();
  const extras=itensDadoPainel(campoDadoPainel(corredor,'marcosDistantes'))
    .map(bruto=>{const m=marcoDoCorredor(bruto);
      return {id:textoMarco(m.id),label:textoMarco(m.label),x:m.x,z:m.z};})
    .filter(m=>pontoValido(m.x,m.z)&&m.id&&!excluidos.has(m.id)
      &&!idsCircuito.has(m.id)&&m.label
      &&!vistos.has(m.id)&&vistos.add(m.id));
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
// O teto generico de 100000 nao bastava: pontos do produtor sao
// inteiros e tem maximo por modo (completa: etapas + conclusao +
// variaveis = 1035; curta: 310), entao 935.5/1036 na completa e
// 310.5/311 na curta tambem bloqueavam o novoRecorde p/ sempre —
// o menu ja rejeitava o fracionario, aqui passava. Teto derivado
// das constantes da missao, nao numero solto.
// Modo so vale booleano de verdade: completa:'false' (string truthy
// da familia URL/save) gravava o recorde curto POR CIMA do completo
// e lerRecorde(storage,'false') lia a chave completa. Ausente e o
// formato antigo, que so existia na completa.
export const tetoPontosRecorde=completaEsperada=>completaEsperada
  ?Object.values(PONTOS_ETAPA).reduce((s,v)=>s+v,0)+BONUS_CONCLUSAO
    +BONUS_VARIAVEIS.semBatida+BONUS_VARIAVEIS.semQueda
    +BONUS_VARIAVEIS.sinalVerde+BONUS_VARIAVEIS.prazoCheio
  :PONTOS_ETAPA.olhar+PONTOS_ETAPA.juncao+PONTOS_ETAPA.sinal
    +PONTOS_RETORNO_CURTO+BONUS_CONCLUSAO;
// Extra/distancia presentes tem que concordar com o modo/pontos
// (mesma regua extraOk/distanciaOk do resumo): curta nao tem
// extra, completa sem extra teto e 935 (1035 so com o extra) e
// com extra o minimo que avaliarRecorde grava e 450 (etapas sem
// Juncao + extra + conclusao - penalidades no teto, variaveis
// zeradas). So o teto por modo deixava curta com extra e
// completa de 1035 "sem extra"/10 "com extra" anunciarem
// recorde que o produtor nunca produz. Distancia e o inteiro
// arredondado dentro do teto do save, como no resumo: 1e12/
// fracionaria no disco viajava crua no snapshot. Ausente segue
// legado (recorde antigo nao promete o campo).
const recordeValido=(r,completaEsperada=true)=>r&&typeof r==='object'
  &&!listaDoPainel(r)
  &&Number.isInteger(r.pontos)&&r.pontos>0
  &&r.pontos<=tetoPontosRecorde(completaEsperada)
  &&finito(r.duracaoMs)&&r.duracaoMs>=0&&r.duracaoMs<=24*60*60*1000
  &&(r.completa===completaEsperada
    ||(r.completa===undefined&&completaEsperada===true))
  &&(r.distanciaPercorridaM===undefined
    ||(Number.isInteger(r.distanciaPercorridaM)
      &&r.distanciaPercorridaM>=0
      &&r.distanciaPercorridaM<=TETO_DISTANCIA_SAVE_M))
  &&(r.extraConcluida===undefined
    ||(typeof r.extraConcluida==='boolean'
      &&(completaEsperada
        ?r.extraConcluida
          ?r.pontos>=PONTOS_ETAPA.olhar+PONTOS_ETAPA.sinal
            +PONTOS_ETAPA.lacerda+PONTOS_ETAPA.mercado
            +PONTOS_ETAPA.retorno+PONTOS_ETAPA['extra-palacio']
            +BONUS_CONCLUSAO
            -Object.values(PENALIDADES).reduce((s,p)=>s+p.teto,0)
          :r.pontos<=tetoPontosRecorde(true)
            -PONTOS_ETAPA['extra-palacio']
        :r.extraConcluida===false)));
export function lerRecorde(storage,completa=true){
  if(completa!==true&&completa!==false)return null;
  // Parser estrito SSOT (mesma regua do save/menu/pausa): chave
  // duplicada fazia a ultima vencer — "pontos":10,"pontos":9999
  // fabricava recorde que nenhum recorde real batia.
  try{const r=parseJsonStorage(storage?.getItem?.(
    completa?RECORDE_KEY:RECORDE_CURTA_KEY));
    if(!recordeValido(r,completa))return null;
    // So os campos do contrato voltam (mesma foto de
    // gravarRecorde): campo desconhecido do disco vazava cru
    // no snapshot do painel.
    const foto={pontos:r.pontos,duracaoMs:r.duracaoMs};
    if(r.distanciaPercorridaM!==undefined)
      foto.distanciaPercorridaM=r.distanciaPercorridaM;
    if(r.completa!==undefined)foto.completa=r.completa;
    if(r.extraConcluida!==undefined)
      foto.extraConcluida=r.extraConcluida;
    return foto;}catch{return null;}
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
  // Recorde fotografado campo a campo, uma unica vez, so nos
  // campos do contrato: a leitura crua relia pontos/duracao/
  // completa na validacao e de novo no JSON.stringify — getter
  // mutante validava 935 e gravava 999999 por cima do recorde
  // bom (ilegivel na leitura seguinte), e campo desconhecido
  // hostil/circular derrubava a gravacao inteira. Ilegivel vale
  // ausente; distancia fora da regua nao viaja. Extra presente
  // nao-booleano nao e descartado: sem a declaracao, 1035 (que
  // so existe com o extra) gravava como legado sem extra e
  // nenhum recorde real o batia — lerRecorde ja rejeita o
  // mesmo campo no disco. Nao grava, como completa nao-booleano.
  const completa=campoOpcoesPainel(recorde,'completa',undefined);
  const foto={pontos:campoDadoPainel(recorde,'pontos'),
    duracaoMs:campoDadoPainel(recorde,'duracaoMs')};
  const distancia=campoDadoPainel(recorde,'distanciaPercorridaM');
  // Inteiro arredondado do produtor (avaliarRecorde), mesma
  // regua de leitura: fracionario fora dela nao viaja, em vez
  // de gravar recorde que lerRecorde rejeitaria inteiro.
  if(Number.isInteger(distancia)&&distancia>=0
    &&distancia<=TETO_DISTANCIA_SAVE_M)
    foto.distanciaPercorridaM=distancia;
  if(completa!==undefined)foto.completa=completa;
  const extra=campoOpcoesPainel(recorde,'extraConcluida',undefined);
  if(extra!==undefined)foto.extraConcluida=extra;
  // Escrita conferida por releitura (SSOT dialogoFoco, mesma
  // regua do save): setItem que engole sem lancar (ou grava
  // outra coisa) declarava recorde gravado com o velho ainda
  // no disco — o proximo boot lia o antigo e o "novo recorde"
  // sumia sem declaracao. So vale gravado o que a releitura
  // prova exato; sem getItem nao ha prova, vale false.
  if((completa!==undefined&&typeof completa!=='boolean')
    ||!recordeValido(foto,completa===false?false:true))
    return false;
  return gravarStorageConferido(storage,completa===false
    ?RECORDE_CURTA_KEY:RECORDE_KEY,JSON.stringify(foto));
}
export function lerResumoMissao(storage){
  // Parser estrito SSOT idem: "pontos":1,"pontos":310 lavava o
  // resumo e a soma coerente anunciava resultado fabricado.
  try{const r=parseJsonStorage(storage?.getItem?.(RESUMO_KEY));
    // Shape E coerencia do resumo (montarResumo e a unica fonte):
    // componente absurdo/inconsistente do disco anunciava
    // "etapas 1000000000 · variaveis +500 (prazo 0, sem batida
    // 1000000000)" como resultado real. Tetos saem das constantes
    // da missao e a soma tem que fechar com os pontos.
    const inteiro=(v,teto)=>Number.isInteger(v)&&v>=0&&v<=teto;
    // pontosEtapas so vale soma que extrairEtapas realmente monta
    // (mesmas sequencias do save): completa exige sinal e a Juncao
    // e o extra sao opcionais (510/560/610/660); curta e olhar +
    // retorno curto + Juncao e/ou Sinal (160/210). So o teto da
    // soma de todas as etapas deixava completa so com 'olhar'
    // (10 + bonus + variaveis) e curta com as etapas da completa
    // mais o extra (660) anunciarem resultado que montarResumo
    // nunca produz, com a soma fechando.
    const baseCompleta=PONTOS_ETAPA.olhar+PONTOS_ETAPA.sinal
      +PONTOS_ETAPA.lacerda+PONTOS_ETAPA.mercado+PONTOS_ETAPA.retorno;
    const pontosEtapasCurtaComSinal=PONTOS_ETAPA.olhar
      +PONTOS_RETORNO_CURTO+PONTOS_ETAPA.juncao+PONTOS_ETAPA.sinal;
    const pontosEtapasPossiveis=r?.completa===true
      ?[baseCompleta,baseCompleta+PONTOS_ETAPA.juncao,
        baseCompleta+PONTOS_ETAPA['extra-palacio'],
        baseCompleta+PONTOS_ETAPA.juncao+PONTOS_ETAPA['extra-palacio']]
      :r?.completa===false
        ?[PONTOS_ETAPA.olhar+PONTOS_RETORNO_CURTO+PONTOS_ETAPA.juncao,
          pontosEtapasCurtaComSinal]
        :[];
    const tetoPenalidades=Object.values(PENALIDADES)
      .reduce((s,p)=>s+p.teto,0);
    const pen=r?.penalidades;
    // Penalidade so vale valor que aplicarPenalidade produz:
    // multiplo do porEvento ate o teto (batida 1/queda 7/vermelho
    // 1 nao sao penalidade de evento nenhum). Curta nao tem
    // conflito: montarResumo dela sempre grava penalidade zero.
    const penPossivel=(v,regra)=>inteiro(v,regra.teto)
      &&v%regra.porEvento===0;
    const penOk=pen&&typeof pen==='object'&&!listaDoPainel(pen)
      &&penPossivel(pen.batida,PENALIDADES.batida)
      &&penPossivel(pen.queda,PENALIDADES.queda)
      &&penPossivel(pen.vermelho,PENALIDADES.vermelho)
      &&pen.total===pen.batida+pen.queda+pen.vermelho
      &&pen.total<=tetoPenalidades
      &&(r?.completa!==false||pen.total===0);
    const bv=r?.bonusVariaveis;
    // Bonus variavel e penalidade da mesma causa se excluem
    // (bonusVariaveisDe): semBatida/semQueda so pagam com a
    // penalidade zerada — e com ela zerada pagam sempre — e
    // sinalVerde nunca convive com a penalidade do vermelho
    // (o inverso vale: sinal nao-avaliado nao paga nem penaliza).
    // So o teto/soma deixava "sem batida +75" anunciar junto da
    // penalidade de batida, resultado que montarResumo nao produz.
    const bvOk=r?.completa===true
      ?bv&&typeof bv==='object'&&!listaDoPainel(bv)
        &&[0,BONUS_VARIAVEIS.prazoParcial,BONUS_VARIAVEIS.prazoCheio]
          .includes(bv.prazo)
        &&[0,BONUS_VARIAVEIS.semBatida].includes(bv.semBatida)
        &&[0,BONUS_VARIAVEIS.semQueda].includes(bv.semQueda)
        &&[0,BONUS_VARIAVEIS.sinalVerde].includes(bv.sinalVerde)
        &&(bv.semBatida>0)===(pen?.batida===0)
        &&(bv.semQueda>0)===(pen?.queda===0)
        &&(bv.sinalVerde===0||pen?.vermelho===0)
        &&bv.total===bv.prazo+bv.semBatida+bv.semQueda+bv.sinalVerde
      :r?.completa===false&&(bv===null||bv===undefined);
    // Campos que montarResumo grava junto (sinal/entrega/extra)
    // tem que concordar com bonus/penalidade/etapas quando
    // presentes: sinal nao-avaliado com bonus de verde, vermelho
    // sem a penalidade, extra anunciada sem os pontos dela (ou
    // pontos dela sem a extra) e entrega atrasada com prazo
    // cheio anunciavam resultado que o produtor nunca produz,
    // com a soma fechando. Ausente segue aceito (resumo antigo
    // sem o campo nao promete nada dele); presente incoerente
    // rejeita. Na curta, entrega/prazo/extra nao existem: so
    // null/ausente. Avaliacao null e a curta sem etapa de sinal;
    // com Juncao+Sinal nos pontos (210) concluir o sinal grava
    // verde/vermelho/nao-avaliado no mesmo update, entao null
    // presente anunciava resultado que montarResumo nao produz.
    // A soma de uma intermediaria so (160) segue ambigua entre
    // Juncao e Sinal e aceita null/enum, como o produtor monta.
    const extraNosPontos=[baseCompleta+PONTOS_ETAPA['extra-palacio'],
      baseCompleta+PONTOS_ETAPA.juncao+PONTOS_ETAPA['extra-palacio']]
      .includes(r?.pontosEtapas);
    const sinalOk=r?.sinalAvaliacao===undefined
      ||(r?.completa===true
        ?(r.sinalAvaliacao==='verde'
            ?bv?.sinalVerde===BONUS_VARIAVEIS.sinalVerde
              &&pen?.vermelho===0
          :r.sinalAvaliacao==='vermelho'
            ?bv?.sinalVerde===0
              &&pen?.vermelho===PENALIDADES.vermelho.teto
          :r.sinalAvaliacao==='nao-avaliado'
            &&bv?.sinalVerde===0&&pen?.vermelho===0)
        :r?.completa===false
          &&(['verde','vermelho','nao-avaliado']
              .includes(r.sinalAvaliacao)
            ||(r.sinalAvaliacao===null
              &&r.pontosEtapas!==pontosEtapasCurtaComSinal)));
    const entregaOk=r?.completa===true
      ?(r.entregaAtivaMs===undefined
          ||(finito(r.entregaAtivaMs)&&r.entregaAtivaMs>=0
            &&r.entregaAtivaMs<=r.duracaoMs))
        &&(r.prazoEntregaMs===undefined
          ||(Number.isInteger(r.prazoEntregaMs)
            &&r.prazoEntregaMs%60000===0
            &&r.prazoEntregaMs>=180000
            &&r.prazoEntregaMs<=24*60*60000))
        &&(r.entregaAtivaMs===undefined
          ||r.prazoEntregaMs===undefined
          ||bonusPrazoDe(r.entregaAtivaMs,r.prazoEntregaMs).bonus
            ===bv?.prazo)
        &&(bv?.atrasada===undefined
          ||bv.atrasada===(bv.prazo!==BONUS_VARIAVEIS.prazoCheio))
        &&(r.entregaAtrasada===undefined
          ||r.entregaAtrasada
            ===(bv?.prazo!==BONUS_VARIAVEIS.prazoCheio))
      :r?.completa===false
        &&[r.entregaAtivaMs,r.prazoEntregaMs,r.entregaAtrasada]
          .every(v=>v===undefined||v===null);
    const extraOk=r?.extraConcluida===undefined
      ||(r?.completa===true
        ?typeof r.extraConcluida==='boolean'
          &&r.extraConcluida===extraNosPontos
        :r?.completa===false&&r.extraConcluida===false);
    // Restante do shape de montarResumo/avaliarRecorde na mesma
    // regua: eventos presentes tem que produzir as penalidades
    // gravadas (min(teto, n x porEvento); vermelho so 0/1) — sem
    // isso, "sem batida +75" convivia com 999 batidas e a
    // penalidade de batida sem evento nenhum, e a curta (sem
    // conflito) aceitava eventos que ela nunca acumula.
    // distanciaPercorridaM e o inteiro arredondado dentro do
    // teto do save e novoRecorde e booleano de verdade ('false'
    // truthy anunciava recorde no cartao do menu). Ausente segue
    // aceito (resumo antigo nao promete o campo).
    const ev=r?.eventos;
    const eventosOk=ev===undefined
      ||(ev&&typeof ev==='object'&&!listaDoPainel(ev)
        &&inteiro(ev.batidas,TETO_EVENTOS_SAVE)
        &&inteiro(ev.quedas,TETO_EVENTOS_SAVE)
        &&inteiro(ev.vermelhos,1)
        &&pen?.batida===Math.min(PENALIDADES.batida.teto,
          ev.batidas*PENALIDADES.batida.porEvento)
        &&pen?.queda===Math.min(PENALIDADES.queda.teto,
          ev.quedas*PENALIDADES.queda.porEvento)
        &&pen?.vermelho===ev.vermelhos*PENALIDADES.vermelho.porEvento
        &&(r?.completa!==false
          ||(ev.batidas===0&&ev.quedas===0&&ev.vermelhos===0)));
    const distanciaOk=r?.distanciaPercorridaM===undefined
      ||inteiro(r.distanciaPercorridaM,TETO_DISTANCIA_SAVE_M);
    const novoRecordeOk=r?.novoRecorde===undefined
      ||typeof r.novoRecorde==='boolean';
    // Modo do resumo manda na regua do recorde: montarResumo grava
    // a curta (completa:false, bonusVariaveis:null) na mesma chave,
    // mas recordeValido(r) sem modo esperava completa e rejeitava o
    // resumo curto legitimo — o ramo bvOk da curta era codigo morto.
    // completa nao-booleano segue rejeitado por bvOk/recordeValido.
    const somaFecha=recordeValido(r,r?.completa===false?false:true)
      &&pontosEtapasPossiveis.includes(r.pontosEtapas)
      &&r.bonusConclusao===BONUS_CONCLUSAO&&penOk&&bvOk
      &&sinalOk&&entregaOk&&extraOk&&eventosOk&&distanciaOk
      &&novoRecordeOk
      &&r.pontos===r.pontosEtapas+r.bonusConclusao
        +(r.completa?bv.total:0)-pen.total;
    if(!somaFecha)return null;
    // So os campos do contrato voltam (mesma foto de
    // lerRecorde/montarResumo): campo desconhecido do disco —
    // inclusive dentro de bonusVariaveis/penalidades/eventos —
    // vazava cru no retorno (sonda: lixo de 1 MB + 100 KB em
    // cada subobjeto serializava 1,3 MB de "resumo"), inchando
    // snapshot/log de quem consome o leitor. Ausente segue
    // ausente: resumo antigo nao promete o campo opcional.
    const foto={};
    for(const campo of ['completa','pontos','pontosEtapas',
      'bonusConclusao','sinalAvaliacao','entregaAtivaMs',
      'prazoEntregaMs','entregaAtrasada','duracaoMs',
      'distanciaPercorridaM','extraConcluida','novoRecorde'])
      if(r[campo]!==undefined)foto[campo]=r[campo];
    if(bv!==undefined&&bv!==null){
      foto.bonusVariaveis={prazo:bv.prazo,semBatida:bv.semBatida,
        semQueda:bv.semQueda,sinalVerde:bv.sinalVerde,total:bv.total};
      if(bv.atrasada!==undefined)
        foto.bonusVariaveis.atrasada=bv.atrasada;
    }else if(r.bonusVariaveis!==undefined)
      foto.bonusVariaveis=r.bonusVariaveis;
    foto.penalidades={batida:pen.batida,queda:pen.queda,
      vermelho:pen.vermelho,total:pen.total};
    if(ev!==undefined)foto.eventos={batidas:ev.batidas,
      quedas:ev.quedas,vermelhos:ev.vermelhos};
    return foto;}catch{return null;}
}

// Bbox da chegada: gate unico do HUD (bboxMarcoValida) — caixa
// gigante ou longe do centro fabricava a entrega em qualquer lugar.
// Ponto/caixa fotografados indice a indice, uma leitura protegida
// por indice (campoDadoPainel): getter hostil derrubava a chegada
// e o update, mutante validava uma caixa e media outra, e caixa
// invertida/absurda media distancia inventada. Fora da regua
// (pontoValido nos dois cantos, min<=max) vale Infinity declarado:
// nunca conclui a chegada nem finge distancia finita.
export function distanciaBboxM(p,bbox){
  if(!listaDoPainel(p)||!listaDoPainel(bbox))return Infinity;
  const x=campoDadoPainel(p,0),z=campoDadoPainel(p,1);
  const caixa=[0,1,2,3].map(i=>campoDadoPainel(bbox,i));
  if(!pontoValido(x,z)||!pontoValido(caixa[0],caixa[2])
    ||!pontoValido(caixa[1],caixa[3])
    ||caixa[0]>caixa[1]||caixa[2]>caixa[3])return Infinity;
  const dx=Math.max(caixa[0]-x,0,x-caixa[1]);
  const dz=Math.max(caixa[2]-z,0,z-caixa[3]);
  return Math.hypot(dx,dz);
}

export function extrairEtapas(corredor,rota=null){
  // Lista malformada degrada p/ sem marcos (motivo declarado), nao
  // derruba a criacao do objetivo; id duplicado: primeiro vence,
  // como no minimapa/bussola.
  // Marco fotografado campo a campo (marcoDoCorredor): getter
  // hostil no dado/spread derrubava a criacao do objetivo.
  const porId=itens=>{const mapa=new Map();
    for(const bruto of itens){const m=marcoDoCorredor(bruto);
      const id=textoMarco(m.id);
      if(id&&pontoValido(m.x,m.z)&&!mapa.has(id))mapa.set(id,{...m,id});}
    return mapa;};
  const marcos=porId(itensDadoPainel(campoDadoPainel(corredor,'marcos')));
  const distantes=porId(itensDadoPainel(
    campoDadoPainel(corredor,'marcosDistantes')));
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
  // Y do marco so ancora dentro da regua de coordenada do HUD
  // (marco montado fora da extracao com y absurdo nao e
  // referencia de nivel); sem y valido, vale so o XZ, como antes.
  const ancora=(ponto,marco)=>
    dist([ponto[0],ponto[2]],[marco.x,marco.z])
      <=TOLERANCIA_ANCORA_ROTA_M
    &&(!finito(marco.y)||Math.abs(marco.y)>COORD_MAX_M
      ||Math.abs(ponto[1]-marco.y)<=TOLERANCIA_ANCORA_Y_ROTA_M);
  // Emenda Lacerda/Mercado: XZ no marco e Y no nivel do fim do
  // trecho Mercado (ancorado no marco dele logo abaixo), nunca
  // no topo do Lacerda — ver TOLERANCIA_ANCORA_Y_ROTA_M.
  const yFimMercado=rotaOk.loaded
    ?rotaOk.trechos.mercado.waypoints.at(-1)[1]:null;
  const ancoraEmendaLacerda=ponto=>
    dist([ponto[0],ponto[2]],[lacerda.x,lacerda.z])
      <=TOLERANCIA_ANCORA_ROTA_M
    &&Math.abs(ponto[1]-yFimMercado)<=TOLERANCIA_ANCORA_Y_ROTA_M;
  const rotaAncorada=Boolean(inicio&&sinal&&lacerda&&mercado&&rotaOk.loaded
    &&ancora(rotaOk.trechos.lacerda.waypoints[0],sinal)
    &&ancoraEmendaLacerda(rotaOk.trechos.lacerda.waypoints.at(-1))
    &&ancoraEmendaLacerda(rotaOk.trechos.mercado.waypoints[0])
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
  // Approved so vale carregado (mesma regua de resumoMarcos):
  // rota nao carregada com approved:true no objeto montado fora
  // do loader publicava a candidata aprovada no snapshot do
  // objetivo, sem gate nenhum. Carregada e aprovada segue exata.
  const rotaResumo={loaded:rotaOk.loaded,
    approved:rotaOk.loaded===true&&rotaOk.approved===true,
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
      {pontos:PONTOS_RETORNO_CURTO,rotuloFallback:'Início'}));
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
  // Entrada/listas revogadas e getter hostil em campo/evento/
  // etapa derrubavam o recalculo (checagem/.length/find crus)
  // em vez de degradar p/ sem etapas: fotografia campo a campo
  // na regua SSOT do painel, ilegivel vale ausente e a etapa
  // sa ao lado segue pagando.
  const concluidas=campoDadoPainel(entrada,'concluidas');
  const eventosBrutos=campoDadoPainel(entrada,'eventos');
  const eventos={batidas:campoDadoPainel(eventosBrutos,'batidas'),
    quedas:campoDadoPainel(eventosBrutos,'quedas'),
    vermelhos:campoDadoPainel(eventosBrutos,'vermelhos')};
  const sinal=campoDadoPainel(entrada,'sinal');
  const entregaAtivaMs=campoDadoPainel(entrada,'entregaAtivaMs');
  const completa=campoDadoPainel(entrada,'completa');
  const prazoMs=campoDadoPainel(entrada,'prazoEntregaMs');
  const etapas=itensDadoPainel(campoDadoPainel(entrada,'etapas'))
    .map(e=>({id:campoDadoPainel(e,'id'),
      pontos:campoDadoPainel(e,'pontos')}));
  const unicas=[...new Set(itensDadoPainel(concluidas))];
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
    // Pontos da etapa montada fora de extrairEtapas so valem o
    // valor que o produtor monta (canonico da etapa, ou o retorno
    // curto de 100): teto generico de 100000 deixava 'olhar' pagar
    // 999 e 'retorno' 100000 no cartao/restore, pontos que etapa
    // nenhuma paga. Fora disso cai no canonico, como fracionario.
    const canonico=Object.hasOwn(PONTOS_ETAPA,id)?PONTOS_ETAPA[id]:0;
    const pValido=p===canonico
      ||(id==='retorno'&&p===PONTOS_RETORNO_CURTO);
    return soma+(pValido?p:canonico);},0);
  const penalidades=Math.min(PENALIDADES.batida.teto,contagem(eventos.batidas)*PENALIDADES.batida.porEvento)
    +Math.min(PENALIDADES.queda.teto,contagem(eventos.quedas)*PENALIDADES.queda.porEvento)
    +Math.min(PENALIDADES.vermelho.teto,contagem(eventos.vermelhos)*PENALIDADES.vermelho.porEvento);
  let pontos=somaEtapas-penalidades;
  if(unicas.includes('retorno')){
    pontos+=BONUS_CONCLUSAO;
    // completa so vale booleano de verdade: 'false' em string e
    // truthy e pagava o bonus variavel da missao completa no
    // recalculo de uma curta (mesma regua dos gates do HUD).
    if(completa===true)pontos+=bonusVariaveisDe({eventos:{
        batidas:contagem(eventos.batidas),quedas:contagem(eventos.quedas),
        vermelhos:contagem(eventos.vermelhos)},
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
  const jogador=campoOpcoesPainel(entrada,'jogador');
  const headingRad=campoOpcoesPainel(entrada,'headingRad');
  const visivel=campoOpcoesPainel(entrada,'visivel',true);
  const trafegoBruto=campoOpcoesPainel(entrada,'trafego',false);
  const sinalBruto=campoOpcoesPainel(entrada,'sinalPedestre');
  const agoraMs=campoOpcoesPainel(entrada,'agoraMs');
  const eventos=campoOpcoesPainel(entrada,'eventos');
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
  // Altura na mesma fotografia protegida (alturaYPainel):
  // jogador[1] cru era lido 3x — hostil derrubava o update e
  // mutante validava um nivel e conferia chegada com outro.
  const pY=alturaYPainel(jogador);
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
      // fantasma. Ignora ate vir contagem valida. Leitura
      // protegida (campoDadoPainel): getter hostil no contador
      // derrubava o update inteiro em vez de valer sem contagem,
      // com o contador sao ao lado seguindo valendo.
      const bruto=campoDadoPainel(eventos,chave);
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
          if(dist(p,[w[0],w[2]])<60&&nivelOk(w[1])){
            estado.waypointIndice=i;
            // Checkpoint acompanha o salto (posicao do jogador no
            // atalho, mesma regua do checkpoint de conclusao): sem
            // isso ele ficava no waypoint antigo e o R/reset
            // teleportava p/ la com o indice ja saltado — a guia
            // apontava o waypoint posterior em linha reta, pulando
            // o trecho inteiro da rota. Fora da regua do save,
            // mantem o checkpoint anterior, como no waypoint
            // alcancado fora da regua.
            const yCheckpoint=[pY,finito(w[1])?w[1]:null]
              .find(y=>y!==null&&posicaoValidaSave([p[0],y,p[1]]))??null;
            if(yCheckpoint!==null)
              estado.checkpoint={etapaId:etapa.id,
                posicao:[p[0],yCheckpoint,p[1]],waypointIndice:i};
            break;
          }
        }
      }
      while(estado.waypointIndice<etapa.waypoints.length){
        const w=etapa.waypoints[estado.waypointIndice];
        const distanciaWp=dist(p,[w[0],w[2]]);
        // So o raio consumia: quem segue pela calcada paralela a
        // rota (12 m ao lado do no de navigation) passava o
        // waypoint sem consumir e a guia apontava p/ tras por
        // mais de 100 m, com distancia de rota crescendo e o
        // checkpoint preso no inicio do trecho (R voltava tudo),
        // ate o anti-travamento de 120 m disparar. Passou do
        // plano do waypoint rumo ao proximo ponto do trecho,
        // dentro do corredor de passagem e no nivel do
        // waypoint, o waypoint esta vencido.
        const proximoWp=etapa.waypoints[estado.waypointIndice+1]??null;
        const fimPassagem=proximoWp?[proximoWp[0],proximoWp[2]]
          :(()=>{const fim=fimRotaValido(etapa);
            return fim?[fim.x,fim.z]
              :(finito(etapa.destinoFinal?.x)&&finito(etapa.destinoFinal?.z)
                ?[etapa.destinoFinal.x,etapa.destinoFinal.z]:null);})();
        const passouAoLado=fimPassagem!==null
          &&distanciaWp<=RAIO_PASSAGEM_WAYPOINT_M
          &&(p[0]-w[0])*(fimPassagem[0]-w[0])
            +(p[1]-w[2])*(fimPassagem[1]-w[2])>0;
        if((distanciaWp<=RAIO_WAYPOINT_M||passouAoLado)&&nivelOk(w[1])){
          estado.waypointIndice+=1;
          // Checkpoint: ultimo waypoint alcancado da etapa atual —
          // R/reset retoma daqui, nao do spawn (main consome). So
          // nasce dentro da regua do save (posicaoValidaSave):
          // waypoint com y/XZ fora dela rejeitava o save inteiro
          // no autosave; fora, mantem o checkpoint anterior. Na
          // passagem ao lado o checkpoint e a posicao do jogador
          // (chao provado onde ele esta), nao o no da rota.
          if(passouAoLado&&distanciaWp>RAIO_WAYPOINT_M){
            const yCheckpoint=[pY,finito(w[1])?w[1]:null]
              .find(y=>y!==null&&posicaoValidaSave([p[0],y,p[1]]))??null;
            if(yCheckpoint!==null)
              estado.checkpoint={etapaId:etapa.id,
                posicao:[p[0],yCheckpoint,p[1]],
                waypointIndice:estado.waypointIndice};
          }else if(posicaoValidaSave([w[0],w[1],w[2]]))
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
  // Snapshot e fotografia, nao referencia viva do estado (mesma
  // regua do checkpoint/eventos abaixo): resumo/rota/omitidas/
  // recompensa/destinoFinal crus deixavam o consumidor mutar o
  // estado por dentro — resumo envenenado (texto virava null),
  // rota candidata promovida (approved=true) e omitida/destino
  // inventados no snapshot seguinte.
  const resumoFoto=estado.resumo?{...estado.resumo,
    bonusVariaveis:estado.resumo.bonusVariaveis
      ?{...estado.resumo.bonusVariaveis}:estado.resumo.bonusVariaveis,
    penalidades:{...estado.resumo.penalidades},
    eventos:{...estado.resumo.eventos}}:null;
  return {enabled,visible:visivel===true,concluido,extraPendente,
    extraConcluida:estado.extraConcluida,completa:estado.completa,
    fonte:estado.etapas.length?'marcos-do-dado':null,
    rota:{...estado.rota},omitidasMotivos:{...estado.omitidasMotivos},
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
      destinoFinal:atual.destinoFinal?{...atual.destinoFinal}:null,
      waypoint:waypointInfo,
      rotaRestante,chegada:atual.chegada,opcional:Boolean(atual.opcional),
      pontos:atual.pontos}:null,
    indice:Math.min(concluidasPrincipais+1,Math.max(estado.totalPrincipal,1)),
    total:estado.totalPrincipal,
    progresso:estado.totalPrincipal
      ?concluidasPrincipais/estado.totalPrincipal:0,
    concluidas:estado.concluidas.map(c=>c.id),
    omitidas:[...estado.omitidas],distanciaM:distanciaRotaM,distanciaTipo,
    direcao,rumoAlvoGraus,
    waypointIndice:estado.waypointIndice,
    dica:concluido&&!extraPendente
      ?(estado.completa
        ?'Entrega feita e retorno concluído. Explore a cidade ou aperte O para esconder o objetivo.'
        :'Ida e volta concluídas. Explore o corredor ou aperte O para esconder o objetivo.')
      :dicaDaEtapa(atual,{trafego,sinalPedestre}),
    missao:{pontos:estado.pontos,
      ultimaRecompensa:estado.ultimaRecompensa
        ?{...estado.ultimaRecompensa}:null,
      ultimaPenalidade:estado.ultimaPenalidade
        ?{...estado.ultimaPenalidade}:null,
      bonusConclusao:BONUS_CONCLUSAO,completa:estado.completa,
      eventos:{...estado.eventos},
      penalidades:{...estado.penalidades,total:penalidadeTotal(estado)},
      sinalAvaliacao:estado.sinalAvaliacao,prazo:prazoInfo,
      checkpoint:estado.checkpoint?{...estado.checkpoint,
        posicao:[...estado.checkpoint.posicao]}:null,
      conflitoAtivo:Boolean(estado.completa&&!estado.principalConcluido),
      resumo:resumoFoto,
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
  // Resumo fotografado campo a campo, uma leitura protegida por
  // campo (campoDadoPainel, mesma regua do save): getter hostil
  // em pontos/bonus/penalidades/duracao derrubava o texto do
  // painel e do cartao, e mutante validava um total e anunciava
  // outro. Ilegivel vale ausente; o sao ao lado segue anunciado.
  if(!resumo||typeof resumo!=='object')return null;
  const completa=campoDadoPainel(resumo,'completa');
  const pontos=campoDadoPainel(resumo,'pontos');
  // Teto por modo da mesma regua do recorde (tetoPontosRecorde):
  // o generico de 100000 anunciava curta de 99999 pts e completa
  // de 1036, resultado que montarResumo nunca produz (maximos
  // 310/1035) — era o elo restante apos o teto do recorde.
  // Completa ausente/ilegivel (resumo parcial) vale o maximo da
  // completa; so o false de verdade promete o teto da curta.
  if(!Number.isInteger(pontos)||pontos<0
    ||pontos>tetoPontosRecorde(completa!==false))return null;
  const num=(v,teto)=>Number.isInteger(v)&&v>0&&v<=teto?v:0;
  // Teto de etapas tambem por modo (mesma regua de
  // lerResumoMissao): o generico da completa anunciava curta
  // declarada com "etapas 660", soma das etapas da completa que
  // o tutorial curto nunca monta (maximo 210 com Juncao+Sinal).
  // Parcial sem modo segue no teto da completa, como nos pontos.
  const tetoEtapas=completa===false
    ?PONTOS_ETAPA.olhar+PONTOS_ETAPA.juncao+PONTOS_ETAPA.sinal
      +PONTOS_RETORNO_CURTO
    :Object.values(PONTOS_ETAPA).reduce((s,v)=>s+v,0);
  const tetoPenalidades=Object.values(PENALIDADES)
    .reduce((s,p)=>s+p.teto,0);
  const partes=[`+${pontos} pontos`,
    `etapas ${num(campoDadoPainel(resumo,'pontosEtapas'),tetoEtapas)}`,
    `bônus ${num(campoDadoPainel(resumo,'bonusConclusao'),BONUS_CONCLUSAO)}`];
  const bvBruto=campoDadoPainel(resumo,'bonusVariaveis');
  const bv=completa===true&&bvBruto&&typeof bvBruto==='object'
    ?{total:campoDadoPainel(bvBruto,'total'),
      prazo:campoDadoPainel(bvBruto,'prazo'),
      semBatida:campoDadoPainel(bvBruto,'semBatida'),
      semQueda:campoDadoPainel(bvBruto,'semQueda'),
      sinalVerde:campoDadoPainel(bvBruto,'sinalVerde')}:null;
  if(bv)partes.push(
    `variáveis +${num(bv.total,BONUS_VARIAVEIS.prazoCheio
      +BONUS_VARIAVEIS.semBatida+BONUS_VARIAVEIS.semQueda
      +BONUS_VARIAVEIS.sinalVerde)} `
    +`(prazo ${num(bv.prazo,BONUS_VARIAVEIS.prazoCheio)}, sem batida ${num(bv.semBatida,BONUS_VARIAVEIS.semBatida)}, `
    +`sem queda ${num(bv.semQueda,BONUS_VARIAVEIS.semQueda)}, sinal ${num(bv.sinalVerde,BONUS_VARIAVEIS.sinalVerde)})`);
  const pen=num(campoDadoPainel(
    campoDadoPainel(resumo,'penalidades'),'total'),tetoPenalidades);
  // Conflito/extra so existem na completa (mesma regua de
  // lerResumoMissao: curta grava penalidade zero e extra false):
  // curta declarada com penalidade/extra anunciava resultado que
  // montarResumo nunca produz. Parcial sem modo segue anunciando.
  if(pen>0&&completa!==false)partes.push(`penalidades −${pen}`);
  const tempo=formatarMinutos(campoDadoPainel(resumo,'duracaoMs'));
  if(tempo!==null)partes.push(`tempo ativo ${tempo}`);
  const entregaAtrasada=campoDadoPainel(resumo,'entregaAtrasada');
  if(completa===true&&typeof entregaAtrasada==='boolean')
    partes.push(entregaAtrasada
      ?'entrega atrasada':'entrega no prazo');
  if(completa!==false
    &&campoDadoPainel(resumo,'extraConcluida')===true)
    partes.push('extra Palácio concluída');
  return partes.join(' · ');
}

// Prefixo de concluidas deste dado, por indice: every() pula buraco
// de array esparso e new Array(2) "concluia" olhar/juncao no restore
// direto (saveMissao ja barra no save; aqui e a mesma regua p/
// pontosDoSave/restaurar, sem depender do chamador ter validado).
function prefixoConcluidasValido(concluidas,ids){
  // Lista revogada/length hostil idem: prefixo ilegivel vale
  // incompativel declarado (null no cartao/restaurar), sem lancar.
  const total=listaDoPainel(concluidas)
    ?campoDadoPainel(concluidas,'length'):null;
  if(!Number.isInteger(total)||total<0||total>=ids.length)return false;
  for(let i=0;i<total;i++)
    if(campoDadoPainel(concluidas,i)!==ids[i])return false;
  return true;
}
// Save da extra pendente (principal completa, etapa extra-palacio)
// num dado atual sem o marco do Palacio: as concluidas sao TODAS
// as etapas deste dado e o prefixo estrito rejeitava — o cartao
// nao pontuava e o Continuar devolvia null, com o autosave
// seguinte sobrescrevendo o progresso por uma missao nova. A
// principal esta concluida neste dado tambem; so a extra nao
// existe nele. Curta/completa com extra seguem no prefixo
// estrito: concluidas de todas as etapas nao e save que o
// produtor grave nesses modos (principal concluida limpa).
function concluidasDoDadoValidas(concluidas,ids,completa){
  if(prefixoConcluidasValido(concluidas,ids))return true;
  const total=listaDoPainel(concluidas)
    ?campoDadoPainel(concluidas,'length'):null;
  return completa===true&&!ids.includes('extra-palacio')
    &&total===ids.length&&total>0
    &&ids.every((id,i)=>campoDadoPainel(concluidas,i)===id);
}
// Etapa declarada do save tem que ser a etapa derivada NESTE
// dado: no ponto de divergencia curta x completa as concluidas
// sao o mesmo prefixo ([olhar,juncao,sinal]) e so o etapaId
// distingue retorno curto de descida — ignorado, o cartao
// prometia retorno 4/4 e o Continuar restaurava a descida (ou
// prometia a descida 4/6 e restaurava o retorno, pulando a
// entrega), e a curta vermelha legitima (sem evento) virava
// incompativel so na completa. Save de outro modo/versao do
// dado vale incompativel declarado (null), como prefixo que
// nao casa; ausente/null deriva como validarSaveMissao, e a
// extra pendente sem Palacio segue a excecao acima.
function etapaDoSaveCompativel(foto,concluidas,ids,completa){
  const etapaId=foto.etapaId;
  if(etapaId===undefined||etapaId===null)return true;
  if(etapaId===ids[concluidas.length])return true;
  return etapaId==='extra-palacio'&&completa===true
    &&!ids.includes('extra-palacio')
    &&concluidas.length===ids.length;
}
// Save fotografado campo a campo, uma unica vez, na fronteira do
// painel (pontosDoSave/restaurar): getter hostil em concluidas/
// eventos/checkpoint/duracao derrubava o Continuar e o cartao do
// menu, e checkpoint.posicao mutante validava [0,0,0] na regua do
// save e restaurava [9999,0,0] no spread — fora da regua, o
// proximo autosave voltava null inteiro. Ilegivel vale ausente;
// concluidas so copia dentro do prefixo possivel deste dado.
function fotografarSaveObjetivo(save,totalEtapas){
  const lista=(v,teto)=>{
    if(!listaDoPainel(v))return null;
    const tamanho=campoDadoPainel(v,'length');
    if(!Number.isInteger(tamanho)||tamanho<0||tamanho>teto)return null;
    const copia=[];
    for(let i=0;i<tamanho;i++)copia.push(campoDadoPainel(v,i));
    return copia;};
  const objeto=(v,campos)=>{
    if(!v||typeof v!=='object'||listaDoPainel(v))return null;
    const copia={};
    for(const campo of campos)copia[campo]=campoDadoPainel(v,campo);
    return copia;};
  const checkpoint=objeto(campoDadoPainel(save,'checkpoint'),
    ['etapaId','posicao']);
  if(checkpoint)checkpoint.posicao=lista(checkpoint.posicao,3);
  return {etapaId:campoDadoPainel(save,'etapaId'),
    concluidas:lista(campoDadoPainel(save,'concluidas'),
      totalEtapas),
    eventos:objeto(campoDadoPainel(save,'eventos'),
      ['batidas','quedas','vermelhos']),
    sinal:campoDadoPainel(save,'sinal'),
    entregaAtivaMs:campoDadoPainel(save,'entregaAtivaMs'),
    duracaoMs:campoDadoPainel(save,'duracaoMs'),
    distanciaPercorridaM:campoDadoPainel(save,'distanciaPercorridaM'),
    waypointIndice:campoDadoPainel(save,'waypointIndice'),
    checkpoint};
}

// Coerencia sinal/eventos do save direto, mesma regua semantica
// de validarSaveMissao (saveMissao.js): vermelho so acontece uma
// vez e exige avaliacao vermelha; ja na descida (completa
// definitiva) vermelho sem o evento escapava da penalidade de
// -20 no restore/pontosDoSave diretos, sem passar pela validacao
// do save; e retorno sem mercado (tutorial curto) com evento
// penalizava uma missao sem conflito. Incoerente vale
// incompativel declarado (null), como prefixo que nao casa —
// nunca pontos fabricados nem penalidade fantasma.
function saveCoerenteSinalEventos(foto,concluidas,etapaAtualId){
  const eventos={batidas:contagem(foto.eventos?.batidas),
    quedas:contagem(foto.eventos?.quedas),
    vermelhos:contagem(foto.eventos?.vermelhos)};
  if(eventos.vermelhos>1)return false;
  if(eventos.vermelhos===1&&foto.sinal!=='vermelho')return false;
  const completaDefinitiva=['lacerda','mercado','extra-palacio']
    .includes(etapaAtualId)||concluidas.includes('lacerda')
    ||concluidas.includes('mercado');
  if(completaDefinitiva&&foto.sinal==='vermelho'
    &&eventos.vermelhos!==1)return false;
  if(etapaAtualId==='retorno'&&!concluidas.includes('mercado')
    &&(eventos.batidas>0||eventos.quedas>0||eventos.vermelhos>0))
    return false;
  // Mercado concluido sem instante de entrega valido (ausente,
  // fora da regua ou depois da duracao) e a mesma incoerencia que
  // validarSaveMissao rejeita: nao ha degradacao segura (entrega
  // inventada fabricaria bonus de prazo), vale incompativel.
  if(concluidas.includes('mercado')){
    const duracao=finito(foto.duracaoMs)&&foto.duracaoMs>0
      &&foto.duracaoMs<=TETO_DURACAO_SAVE_MS?foto.duracaoMs:0;
    if(!finito(foto.entregaAtivaMs)||foto.entregaAtivaMs<0
      ||foto.entregaAtivaMs>duracao)return false;
  }
  return true;
}

// Sinal/entrega/eventos fora da etapa/modo que o produtor grava
// envenenavam o autosave seguinte (montarSaveMissao voltava null
// inteiro): avaliacao valida antes de concluir o sinal, entrega
// antes do mercado, evento na curta (sem conflito) ou vermelho
// antes do sinal entravam crus no restore direto. Degrada p/ o
// ausente declarado, como checkpoint/duracao fora da regua — a
// avaliacao/entrega real nasce na conclusao da etapa. Sinal ja
// concluido sem avaliacao valida vira nao-avaliado (mesma regua
// da migracao v1: sem bonus nem penalidade fabricados), nao o
// null que o save rejeita p/ sempre nesta sessao.
function normalizarSaveObjetivo(foto,concluidas,completa){
  const concluiuSinal=concluidas.includes('sinal');
  const sinalValido=['verde','vermelho','nao-avaliado']
    .includes(foto.sinal)?foto.sinal:null;
  const eventos=completa
    ?{batidas:contagem(foto.eventos?.batidas),
      quedas:contagem(foto.eventos?.quedas),
      vermelhos:concluiuSinal&&sinalValido==='vermelho'
        ?contagem(foto.eventos?.vermelhos):0}
    :{batidas:0,quedas:0,vermelhos:0};
  return {eventos,
    sinal:concluiuSinal?(sinalValido??'nao-avaliado'):null,
    entregaAtivaMs:concluidas.includes('mercado')
      ?foto.entregaAtivaMs:null};
}

export function criarObjetivoTutorial(el,opcoes={}){
  // Opcoes null degradam p/ o padrao declarado (sem etapas,
  // objetivo desabilitado), nao derrubam a criacao na
  // desestruturacao — mesma regra do avancarObjetivo/update(null).
  el=elementoDoPainel(el);
  const config=campoOpcoesPainel(opcoes,'config');
  const rede=campoOpcoesPainel(opcoes,'rede');
  const corredor=campoOpcoesPainel(opcoes,'corredor');
  const storage=campoOpcoesPainel(opcoes,'storage');
  const rota=campoOpcoesPainel(opcoes,'rota');
  const dados=corredor??extrairCorredor(config,rede);
  let estado=criarEstadoObjetivo(dados,rota),visivel=true,ultimaEntrada={};
  let ultimoAgoraPainel=null;
  const cofre=storage??(typeof localStorage!=='undefined'?localStorage:null);
  let recorde=lerRecorde(cofre,estado.completa),novoRecorde=false;
  let recordePrincipalGravado=false,recordeExtraGravado=false;
  // Persistencia da conclusao ainda nao provada no disco
  // (candidato/resumo fotografados): escrita que engole uma vez
  // queimava a flag e o recorde/resumo se perdiam p/ sempre,
  // mesmo com o storage voltando nos updates seguintes.
  let pendenteRecorde=null;
  let ultimo=avancarObjetivo(estado,{visivel});
  const titulo=subelementoDoPainel(el,'[data-objetivo-titulo]');
  const texto=subelementoDoPainel(el,'[data-objetivo-texto]');
  const dica=subelementoDoPainel(el,'[data-objetivo-dica]');
  const barra=subelementoDoPainel(el,'[data-objetivo-barra]');
  const paiBarra=(()=>{try{return elementoDoPainel(barra?.parentElement);}
    catch{return null;}})();
  const trilho=subelementoDoPainel(el,'[data-objetivo-trilho]')??paiBarra;
  let ultimoProgressoAria=null;
  // Linha da rua na regua unica (linhaRuaDoPainel), mesma da bussola.
  const linhaRua=linhaRuaDoPainel(el,'data-objetivo-rua',dica);
  // Re-render do ultimo snapshot, sem avancar a missao: alternar
  // a visibilidade reaplicava a ultima entrada no avancarObjetivo
  // e concluia a etapa seguinte sem update real — jogador e a
  // referencia viva player.feet do main, entao o toggle lia a
  // posicao nova e ate avaliava o sinal fora do frame da missao.
  function renderizar(){
    if(el){
      escreverCampoPainel(el,'hidden',!visivel||!ultimo.enabled);
      // Elemento sem dataset (fake/lab) nao derruba o update,
      // mesma regra do minimapa/bussola/HUD runtime.
      escreverDatasetPainel(el,{
        etapa:ultimo.extraPendente?'extra-palacio'
          :ultimo.concluido?'concluido':(ultimo.etapa?.id??'sem-objetivo'),
        indice:String(ultimo.indice),
        total:String(ultimo.total),
        concluido:String(ultimo.concluido),
        completa:String(ultimo.completa),
        pontos:String(ultimo.missao.pontos),
        distancia:ultimo.distanciaM===null?'sem-alvo'
          :String(Math.round(ultimo.distanciaM)),
        ruaAtual:ultimo.ruaAtual?.nome??'sem-nome',
        ruaMotivo:ultimo.ruaAtual?.motivo??'nomeada'});
      if(linhaRua){
        const estiloLinha=estiloDoPainel(linhaRua);
        if(ultimo.ruaAtual?.nome){
          escreverCampoPainel(linhaRua,'textContent',`Rua atual: ${ultimo.ruaAtual.nome}`);
          escreverCampoPainel(estiloLinha,'display','');
          definirAtributoPainel(linhaRua,'title',
            'Rua atual (nome candidato do dado)');
        }else{escreverCampoPainel(linhaRua,'textContent','');
          escreverCampoPainel(estiloLinha,'display','none');}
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
      escreverCampoPainel(titulo,'textContent',`${cabeca} · O liga/desliga`);
      escreverCampoPainel(texto,'textContent',corpo);
      let dicaTxt=ultimo.dica??'';
      const prazo=ultimo.missao.prazo;
      if(prazo&&!ultimo.concluido&&['lacerda','mercado'].includes(ultimo.etapa?.id)){
        dicaTxt+=prazo.atrasada
          ?' Entrega atrasada: o bônus de prazo diminui, sem game over.'
          :` Prazo suave da entrega: faltam ${formatarMinutos(prazo.restanteMs)} de tempo ativo.`;
      }
      const rec=ultimo.missao.ultimaRecompensa;
      const agoraPainel=ultimoAgoraPainel??Date.now();
      if(rec&&rec.emMs!==null&&agoraPainel-rec.emMs<4000)
        dicaTxt+=` +${rec.pontos} pts pela etapa concluída.`;
      if(ultimo.missao.penalidades.total>0&&!ultimo.concluido)
        dicaTxt+=` Penalidades até aqui: −${ultimo.missao.penalidades.total} `
          +`(batidas ${ultimo.missao.eventos.batidas}, quedas ${ultimo.missao.eventos.quedas}, `
          +`vermelhos ${ultimo.missao.eventos.vermelhos}).`;
      escreverCampoPainel(dica,'textContent',dicaTxt);
      const progressoPct=Math.round(ultimo.progresso*100);
      const estiloBarra=estiloDoPainel(barra);
      escreverCampoPainel(estiloBarra,'width',`${progressoPct}%`);
      // progressbar (index.html): valor so quando muda (update e 10x/s)
      if(trilho&&ultimoProgressoAria!==progressoPct){
        ultimoProgressoAria=progressoPct;
        definirAtributoPainel(trilho,'aria-valuenow',
          String(progressoPct));
      }
      const ruaTxt=ultimo.ruaAtual?.nome
        ?` Rua atual ${ultimo.ruaAtual.nome} (nome candidato do dado).`
        :(ultimo.ruaAtual?` Sem nome de rua (${ultimo.ruaAtual.motivo}).`:'');
      definirAtributoPainel(el,'aria-label',
        `${cabeca}: ${corpo}. ${dicaTxt}${ruaTxt}`);
    }
  }
  // Avalia e persiste recorde+resumo da conclusao; devolve true
  // so com os dois provados no disco. Escrita que engole (recorde
  // ou resumo) deixa o pendente fotografado p/ retentar nos
  // updates seguintes (1 s ou 10 updates, mesma cadencia do
  // autosave), sem anunciar novo recorde antes da prova e sem
  // reescrever o resumo ja provado com o mesmo valor. A extra
  // substitui o pendente da principal: candidato/resumo dela
  // superam os da principal na mesma chave.
  function avaliarRecorde(fase,agoraMs,forcar=false){
    if(!pendenteRecorde||pendenteRecorde.fase!==fase){
      if(ultimo.duracaoMs===null)return true;
      // Recorde relido do disco na avaliacao, fundido pelo melhor
      // (pontos, depois menor duracao): o lido na criacao do
      // painel envelhece — outra aba/sessao gravando recorde
      // melhor no meio da missao era apagada por esta sessao
      // concluindo com menos, com "novo recorde" anunciado por
      // cima. Disco ilegivel/ausente mantem o da memoria, como
      // antes; so recorde de verdade melhor substitui.
      const doDisco=lerRecorde(cofre,ultimo.completa);
      if(doDisco&&(!recorde||doDisco.pontos>recorde.pontos
        ||(doDisco.pontos===recorde.pontos
          &&doDisco.duracaoMs<recorde.duracaoMs)))
        recorde=doDisco;
      const ehNovo=!recorde||ultimo.missao.pontos>recorde.pontos
        ||(ultimo.missao.pontos===recorde.pontos
          &&ultimo.duracaoMs<recorde.duracaoMs);
      pendenteRecorde={fase,completa:ultimo.completa,
        candidato:ehNovo?{pontos:ultimo.missao.pontos,
          duracaoMs:ultimo.duracaoMs,
          distanciaPercorridaM:Math.round(ultimo.distanciaPercorridaM),
          completa:ultimo.completa,
          extraConcluida:ultimo.extraConcluida}:null,
        resumo:ultimo.missao.resumo?{...ultimo.missao.resumo,
          bonusVariaveis:ultimo.missao.resumo.bonusVariaveis
            ?{...ultimo.missao.resumo.bonusVariaveis}
            :ultimo.missao.resumo.bonusVariaveis,
          penalidades:{...ultimo.missao.resumo.penalidades},
          eventos:{...ultimo.missao.resumo.eventos}}:null,
        novoRecorde:ehNovo,recordeProvado:!ehNovo,
        resumoNovoGravado:null,proximaTentativaMs:agoraMs,
        esperaUpdates:0};
    }else if(!forcar&&agoraMs<pendenteRecorde.proximaTentativaMs
      &&pendenteRecorde.esperaUpdates>0){
      pendenteRecorde.esperaUpdates-=1;
      return false;
    }
    const pendente=pendenteRecorde;
    // Retentativa relê o disco: recorde melhor de outra aba
    // gravado depois da conclusao nao e apagado pelo candidato
    // pendente, e candidato ja exato no disco (a escrita caiu,
    // a releitura e que falhou) conta como provado.
    const doDisco=lerRecorde(cofre,pendente.completa);
    if(doDisco&&(!recorde||doDisco.pontos>recorde.pontos
      ||(doDisco.pontos===recorde.pontos
        &&doDisco.duracaoMs<recorde.duracaoMs)))
      recorde=doDisco;
    if(pendente.candidato&&!pendente.recordeProvado&&doDisco){
      const c=pendente.candidato;
      if(doDisco.pontos===c.pontos&&doDisco.duracaoMs===c.duracaoMs
        &&doDisco.distanciaPercorridaM===c.distanciaPercorridaM
        &&doDisco.completa===c.completa
        &&doDisco.extraConcluida===c.extraConcluida){
        pendente.recordeProvado=true;recorde={...c};
      }else if(doDisco.pontos>c.pontos
        ||(doDisco.pontos===c.pontos
          &&doDisco.duracaoMs<c.duracaoMs)){
        pendente.candidato=null;pendente.novoRecorde=false;
        pendente.recordeProvado=true;recorde=doDisco;
      }
    }
    // So anuncia/atualiza o recorde que a escrita conferida
    // prova no disco (mesma regua de gravarRecorde): setItem
    // que engole sem lancar anunciava "novo recorde!" no
    // painel e no resumo do menu com o recorde velho (ou
    // nenhum) ainda no disco — e o recorde fantasma em
    // memoria bloqueava o proximo da sessao apos o reset.
    if(pendente.candidato&&!pendente.recordeProvado
      &&gravarRecorde(cofre,pendente.candidato)){
      recorde={...pendente.candidato};
      pendente.recordeProvado=true;
    }
    novoRecorde=pendente.novoRecorde&&pendente.recordeProvado;
    // Idem resumo: escrita conferida por releitura; engolida,
    // o pendente retenta em vez de declarar resumo novo com o
    // velho ainda no disco p/ sempre.
    let resumoProvado=!pendente.resumo;
    if(pendente.resumo){
      if(pendente.resumoNovoGravado===novoRecorde)
        resumoProvado=pendente.recordeProvado;
      else if(gravarStorageConferido(cofre,RESUMO_KEY,
        JSON.stringify({...pendente.resumo,novoRecorde}))){
        pendente.resumoNovoGravado=novoRecorde;
        resumoProvado=pendente.recordeProvado;
      }
    }
    if(pendente.recordeProvado&&resumoProvado){
      pendenteRecorde=null;
      return true;
    }
    pendente.proximaTentativaMs=agoraMs+1000;
    pendente.esperaUpdates=10;
    return false;
  }
  // Recorde publicado e fotografia, nao o objeto interno (mesma
  // regua do snapshot do avancarObjetivo): mutar
  // snapshot.missao.recorde.pontos envenenava o recorde do
  // painel p/ sempre (99999 publicado, novoRecorde morto) com o
  // disco sao — a releitura de avaliarRecorde funde pelo melhor
  // e nunca rebaixa o envenenado.
  const fotoRecorde=()=>recorde?{...recorde}:null;
  // Ultimo publicado tambem e fotografia, nao o objeto que o
  // renderizar() le: update/snapshot/toggle/restaurar devolviam
  // o proprio ultimo, entao mutar o retorno (missao.pontos,
  // etapa.titulo, rota.approved, concluidas) envenenava o
  // re-render do toggle (O) e o snapshot seguinte sem update
  // real — rota candidata aparecia approved=true no painel.
  // Copia campo a campo da forma que avancarObjetivo publica;
  // campo ausente (ruaAtual/recorde antes do 1o update) segue
  // ausente.
  const fotoUltimo=()=>{
    const copia=o=>o?{...o}:o;
    const m=ultimo.missao;
    return {...ultimo,
      rota:{...ultimo.rota},
      omitidasMotivos:{...ultimo.omitidasMotivos},
      etapa:ultimo.etapa?{...ultimo.etapa,
        destinoFinal:copia(ultimo.etapa.destinoFinal),
        waypoint:copia(ultimo.etapa.waypoint),
        rotaRestante:ultimo.etapa.rotaRestante
          ?ultimo.etapa.rotaRestante.map(p=>[...p])
          :ultimo.etapa.rotaRestante}:null,
      concluidas:[...ultimo.concluidas],
      omitidas:[...ultimo.omitidas],
      ...(ultimo.ruaAtual!==undefined
        ?{ruaAtual:copia(ultimo.ruaAtual)}:{}),
      missao:{...m,
        ultimaRecompensa:copia(m.ultimaRecompensa),
        ultimaPenalidade:copia(m.ultimaPenalidade),
        eventos:{...m.eventos},penalidades:{...m.penalidades},
        prazo:copia(m.prazo),
        checkpoint:m.checkpoint?{...m.checkpoint,
          posicao:[...m.checkpoint.posicao]}:null,
        resumo:m.resumo?{...m.resumo,
          bonusVariaveis:copia(m.resumo.bonusVariaveis),
          penalidades:{...m.resumo.penalidades},
          eventos:{...m.resumo.eventos}}:null,
        proximaMissao:copia(m.proximaMissao),
        ...(m.recorde!==undefined?{recorde:copia(m.recorde)}:{})}};
  };
  function update(entrada={}){
    entrada=entrada??{};
    // Entrada fotografada campo a campo, uma unica vez: jogador e
    // a referencia viva player.feet do main (muta no lugar a cada
    // frame) e eventos idem — guardar a referencia crua fazia o
    // reset reaplicar posicao/contadores de outro instante, e
    // getter mutante validava um valor e avancava com outro.
    const jogadorBruto=campoOpcoesPainel(entrada,'jogador');
    const eventosBrutos=campoOpcoesPainel(entrada,'eventos');
    const foto={jogador:listaDoPainel(jogadorBruto)
        ?[0,1,2].map(i=>campoDadoPainel(jogadorBruto,i)):jogadorBruto,
      headingRad:campoOpcoesPainel(entrada,'headingRad'),
      trafego:campoOpcoesPainel(entrada,'trafego',false),
      sinalPedestre:campoOpcoesPainel(entrada,'sinalPedestre'),
      eventos:eventosBrutos&&typeof eventosBrutos==='object'
        ?{batidas:campoDadoPainel(eventosBrutos,'batidas'),
          quedas:campoDadoPainel(eventosBrutos,'quedas')}
        :eventosBrutos,
      agoraMs:campoOpcoesPainel(entrada,'agoraMs')};
    ultimaEntrada=foto;
    // Relogio do painel so vale finito: agoraMs NaN/texto passava
    // pelo ?? (so null/undefined caem no padrao), a missao concluia
    // com duracaoMs null e avaliarRecorde queimava a flag sem
    // gravar recorde/resumo — nem um relogio valido depois gravava.
    // Invalido vale ausente: o relogio real do painel, como omitido.
    const agoraMs=finito(foto.agoraMs)?foto.agoraMs:Date.now();
    ultimo=avancarObjetivo(estado,{...foto,visivel,agoraMs});
    // Flag so fecha com recorde+resumo provados no disco:
    // escrita engolida retenta nos updates seguintes, e a
    // extra concluida substitui o pendente da principal.
    if(ultimo.concluido&&!ultimo.extraConcluida
      &&!recordePrincipalGravado)
      recordePrincipalGravado=avaliarRecorde('principal',agoraMs);
    if(ultimo.extraConcluida&&!recordeExtraGravado){
      recordeExtraGravado=avaliarRecorde('extra',agoraMs);
      if(recordeExtraGravado)recordePrincipalGravado=true;
    }
    ultimo={...ultimo,ruaAtual:ruaAtualValida(campoDadoPainel(dados,'ruaAtual')),
      missao:{...ultimo.missao,recorde:fotoRecorde(),novoRecorde,
        resumo:ultimo.missao.resumo
          ?{...ultimo.missao.resumo,novoRecorde}:null}};
    ultimoAgoraPainel=agoraMs;
    renderizar();
    return fotoUltimo();
  }
  // Alternar visibilidade so re-renderiza o ultimo snapshot:
  // nao avanca etapa, relogio, distancia nem eventos — isso e
  // do update real do frame da missao.
  const alternarVisibilidade=v=>{visivel=v===true;
    ultimo={...ultimo,visible:visivel};renderizar();return fotoUltimo();};
  return {corredor:dados,update,
    setVisible:alternarVisibilidade,
    // Sem depender de `this`: toggle desestruturado tambem funciona.
    toggle(){return alternarVisibilidade(!visivel);},
    reset(){
      // Ultima tentativa do pendente antes de zerar a missao:
      // reset nao apaga recorde/resumo ainda nao provados.
      if(pendenteRecorde)avaliarRecorde(pendenteRecorde.fase,
        ultimoAgoraPainel??Date.now(),true);
      estado=criarEstadoObjetivo(dados,rota);novoRecorde=false;
      recordePrincipalGravado=false;recordeExtraGravado=false;
      pendenteRecorde=null;
      return update(ultimaEntrada);},
    // Pontos recalculados de um save p/ o cartao do menu, sem restaurar
    // nada: mesma regra de prefixo do restaurar; incompativel -> null
    // (cartao nao promete numero). Unico dono do recalculo (C5).
    pontosDoSave(save){
      const ids=estado.etapas.map(e=>e.id);
      const foto=fotografarSaveObjetivo(save,ids.length);
      const concluidas=foto.concluidas;
      if(!concluidasDoDadoValidas(concluidas,ids,estado.completa))
        return null;
      if(!etapaDoSaveCompativel(foto,concluidas,ids,estado.completa))
        return null;
      if(!saveCoerenteSinalEventos(foto,concluidas,
        ids[concluidas.length]))return null;
      const norm=normalizarSaveObjetivo(foto,concluidas,
        estado.completa);
      return pontosRestauradosDe({concluidas,eventos:norm.eventos,
        sinal:norm.sinal,entregaAtivaMs:norm.entregaAtivaMs,
        etapas:estado.etapas,completa:estado.completa,
        prazoEntregaMs:estado.prazoEntregaMs});
    },
    // Restaura save v2 validado (saveMissao.js). Concluidas precisam
    // ser prefixo das etapas DESTE dado; pontos recalculados das
    // etapas + penalidades dos eventos + bonus (se principal feita),
    // nunca confiados do disco. Sem jogador no update de restore.
    restaurar(save,agoraBruto=Date.now()){
      // Relogio invalido vale o real do painel, como no update:
      // Symbol lancava e NaN envenenava comecouEm/ultimoAgoraMs.
      const agoraMs=finito(agoraBruto)?agoraBruto:Date.now();
      const ids=estado.etapas.map(e=>e.id);
      const foto=fotografarSaveObjetivo(save,ids.length);
      const concluidas=foto.concluidas;
      if(!concluidasDoDadoValidas(concluidas,ids,estado.completa))
        return null;
      if(!etapaDoSaveCompativel(foto,concluidas,ids,estado.completa))
        return null;
      if(!saveCoerenteSinalEventos(foto,concluidas,
        ids[concluidas.length]))return null;
      // Idem reset: ultima tentativa do pendente da sessao
      // anterior antes de o restore substituir o estado.
      if(pendenteRecorde)avaliarRecorde(pendenteRecorde.fase,
        agoraMs,true);
      pendenteRecorde=null;
      // A entrada anterior e da sessao pre-restore (posicao/agora/
      // eventos de onde o jogador estava antes do teleporte do
      // Continuar): o reset a reaplica e concluiria a etapa
      // restaurada sem o jogador estar nela. Sem entrada ate o
      // proximo update real, como no restaurar.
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
      const norm=normalizarSaveObjetivo(foto,concluidas,
        estado.completa);
      estado.eventos={
        batidas:Math.min(TETO_EVENTOS_SAVE,norm.eventos.batidas),
        quedas:Math.min(TETO_EVENTOS_SAVE,norm.eventos.quedas),
        vermelhos:Math.min(TETO_EVENTOS_SAVE,norm.eventos.vermelhos)};
      estado.penalidades={
        batida:Math.min(PENALIDADES.batida.teto,
          estado.eventos.batidas*PENALIDADES.batida.porEvento),
        queda:Math.min(PENALIDADES.queda.teto,
          estado.eventos.quedas*PENALIDADES.queda.porEvento),
        vermelho:Math.min(PENALIDADES.vermelho.teto,
          estado.eventos.vermelhos*PENALIDADES.vermelho.porEvento)};
      // Save validado ja garante; restore direto nao aceita avaliacao
      // inventada nem entrega depois do fim da sessao (bonus fabrica)
      // — normalizarSaveObjetivo degrada o antecipado/fora do modo
      // e saveCoerenteSinalEventos ja rejeitou mercado sem entrega
      // valida, entao o que chega aqui e o que o autosave aceita.
      estado.sinalAvaliacao=norm.sinal;
      estado.duracaoAtivaMs=finito(foto.duracaoMs)&&foto.duracaoMs>0
        &&foto.duracaoMs<=TETO_DURACAO_SAVE_MS?foto.duracaoMs:0;
      estado.entregaAtivaMs=norm.entregaAtivaMs;
      estado.distanciaPercorridaM=finito(foto.distanciaPercorridaM)
        &&foto.distanciaPercorridaM>0
        &&foto.distanciaPercorridaM<=TETO_DISTANCIA_SAVE_M
        ?foto.distanciaPercorridaM:0;
      const atual=estado.etapas[estado.indice]??null;
      // Negativo fatiava waypoints do fim (slice(-1)) e o alvo
      // publico virava o ultimo waypoint com indice -1.
      estado.waypointIndice=Math.max(0,Math.min(
        Number.isInteger(foto.waypointIndice)?foto.waypointIndice:0,
        atual?.waypoints?.length??0));
      estado.pontos=pontosRestauradosDe({concluidas,eventos:estado.eventos,
        sinal:estado.sinalAvaliacao,entregaAtivaMs:estado.entregaAtivaMs,
        etapas:estado.etapas,completa:estado.completa,
        prazoEntregaMs:estado.prazoEntregaMs});
      // Mesma regua do save: checkpoint finito fora dela (restore
      // direto, sem passar pelo validarSaveMissao) envenenava o
      // proximo autosave, que voltava null inteiro.
      estado.checkpoint=posicaoValidaSave(foto.checkpoint?.posicao)
        // etapaId do checkpoint e o dele (validado no save), nao o
        // da etapa atual: rotular errado quebrava o destino do R.
        // Mas so vale na regua do save (etapa atual ou ja concluida):
        // restore direto com etapaId 'lixo'/''/' juncao '/futura
        // entrava cru e o proximo autosave voltava null inteiro,
        // como a posicao fora da regua acima. Invalido cai na atual.
        ?{etapaId:foto.checkpoint.etapaId===atual?.id
            ||concluidas.includes(foto.checkpoint.etapaId)
            ?foto.checkpoint.etapaId:(atual?.id??null),
          posicao:[...foto.checkpoint.posicao],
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
      ultimoAgoraPainel=agoraMs;
      ultimo={...ultimo,ruaAtual:ruaAtualValida(campoDadoPainel(dados,'ruaAtual')),
        missao:{...ultimo.missao,recorde:fotoRecorde(),novoRecorde}};
      return fotoUltimo();
    },
    checkpoint:()=>fotoUltimo().missao.checkpoint,
    snapshot:()=>fotoUltimo()};
}
