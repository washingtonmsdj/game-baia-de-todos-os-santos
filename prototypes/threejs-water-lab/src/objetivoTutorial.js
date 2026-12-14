// Objetivo/tutorial do corredor do slice: sequencia curta de ida e
// volta usando SOMENTE marcos reais do dado carregado (os mesmos do
// minimapa/bussola: Inicio, Juncao e sinal com coordenada). Nenhum
// destino e inventado — Lacerda/Cairu/Mercado so entram quando o
// runtime trouxer coordenada deles. Sem marcos suficientes, o painel
// some e o motivo e declarado, sem fingir objetivo.
// Nucleo puro (maquina de etapas) + painel DOM, sem Three.js.
import {extrairCorredor} from './minimapaCorredor.js';
import {normalizarAngulo,rumoGraus,direcaoRelativa} from './bussolaMarcos.js';

const finito=v=>typeof v==='number'&&Number.isFinite(v);
const xz=p=>Array.isArray(p)&&finito(p[0])&&finito(p[2])?[p[0],p[2]]:null;
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const RAIO_CHEGADA_PADRAO_M=4;
export const GIRO_TUTORIAL_RAD=0.5; // ~29 graus de mouse/setas
export const ANDAR_TUTORIAL_M=3;

// Etapas derivadas dos marcos: olhar (tutorial) -> Juncao -> Sinal ->
// voltar ao Inicio. Marco ausente pula a etapa e fica declarado em
// `omitidas`; sem Inicio + (Juncao ou Sinal) nao ha objetivo honesto.
export function extrairEtapas(corredor){
  const marcos=new Map((corredor?.marcos??[])
    .filter(m=>finito(m?.x)&&finito(m?.z)).map(m=>[m.id,m]));
  const inicio=marcos.get('spawn')??null;
  const juncao=marcos.get('juncao')??null;
  const sinais=[...marcos.values()].filter(m=>String(m.id).startsWith('sinal-'));
  // Sinal da etapa: o mais perto da Juncao (ou do Inicio, sem Juncao),
  // deterministico; os outros sinais nao viram destino fingido.
  const referencia=juncao??inicio;
  const sinal=referencia&&sinais.length
    ?sinais.sort((a,b)=>dist([a.x,a.z],[referencia.x,referencia.z])
      -dist([b.x,b.z],[referencia.x,referencia.z]))[0]:null;
  const omitidas=[];
  if(!juncao)omitidas.push('juncao');
  if(!sinal)omitidas.push('sinal');
  if(!inicio||(!juncao&&!sinal))
    return {etapas:[],omitidas:[...omitidas,...(inicio?[]:['spawn'])],
      motivo:!inicio?'sem marco Início no dado':'sem Junção nem Sinal no dado'};
  const alvo=(id,titulo,marco,raioM,dica)=>({id,titulo,marcoId:marco.id,
    label:marco.label,x:marco.x,z:marco.z,raioM,dica});
  const etapas=[{id:'olhar',titulo:'Olhe ao redor',marcoId:null,label:null,
    x:null,z:null,raioM:null,
    dica:'Clique em Jogar e gire o mouse (ou use as setas) para conhecer o corredor.'}];
  if(juncao)etapas.push(alvo('juncao','Caminhe até a Junção',juncao,
    RAIO_CHEGADA_PADRAO_M,
    'WASD caminha · Shift corre · Espaço pula. Minimapa (M) e bússola (B) apontam o destino.'));
  if(sinal)etapas.push(alvo('sinal',`Vá até o ${sinal.label}`,sinal,5,
    'Chegue perto do sinal e só atravesse no verde de pedestres.'));
  etapas.push(alvo('retorno','Volte ao Início',inicio,RAIO_CHEGADA_PADRAO_M,
    'Feche a ida e volta seguindo a bússola (B) e o minimapa (M). R volta ao início se travar.'));
  return {etapas,omitidas,motivo:null};
}

export function criarEstadoObjetivo(corredor){
  const {etapas,omitidas,motivo}=extrairEtapas(corredor);
  return {etapas,omitidas,motivo,indice:0,concluidas:[],
    inicioPos:null,inicioRumo:null,ultimaPos:null,distanciaPercorridaM:0,
    comecouEm:null,concluidoEm:null};
}

function dicaDaEtapa(etapa,{trafego=false,sinalPedestre=null}={}){
  if(etapa?.id!=='sinal')return etapa?.dica??null;
  if(!trafego)
    return 'Tráfego pausado nesta revisão (?traffic=1 prova o fluxo): chegue perto do sinal e atravesse com cuidado.';
  return sinalPedestre
    ?'Verde de pedestres: atravesse pela faixa até o sinal.'
    :'Aguarde o verde de pedestres antes de atravessar até o sinal.';
}

// Avanca no maximo uma etapa por update: chegar teleportando por cima
// de varias etapas nao conclui o tutorial de uma vez. Retorna a foto
// publica (snapshot) ja com distancia/direcao do alvo atual.
export function avancarObjetivo(estado,{jogador=null,headingRad=null,
  visivel=true,trafego=false,sinalPedestre=null,agoraMs=null}={}){
  const p=xz(jogador),rumo=rumoGraus(headingRad);
  const agora=finito(agoraMs)?agoraMs:null;
  if(p&&estado.ultimaPos){
    const passo=dist(p,estado.ultimaPos);
    // Salto >10 m entre updates e teleporte/reset: nao conta como andar.
    if(passo<=10)estado.distanciaPercorridaM+=passo;
  }
  if(p)estado.ultimaPos=p;
  if(p&&estado.comecouEm===null&&agora!==null)estado.comecouEm=agora;
  const etapa=estado.etapas[estado.indice]??null;
  let concluiuAgora=null;
  if(etapa&&p){
    if(etapa.id==='olhar'){
      if(!estado.inicioPos){estado.inicioPos=p;estado.inicioRumo=headingRad;}
      const giro=finito(headingRad)&&finito(estado.inicioRumo)
        ?Math.abs(normalizarAngulo(headingRad-estado.inicioRumo)):0;
      const andou=dist(p,estado.inicioPos);
      if(giro>=GIRO_TUTORIAL_RAD)concluiuAgora='giro';
      else if(andou>=ANDAR_TUTORIAL_M)concluiuAgora='andou';
    }else if(dist(p,[etapa.x,etapa.z])<=etapa.raioM){
      concluiuAgora='chegou';
    }
    if(concluiuAgora){
      estado.concluidas.push({id:etapa.id,como:concluiuAgora,emMs:agora});
      estado.indice+=1;
      if(estado.indice>=estado.etapas.length&&agora!==null)
        estado.concluidoEm=agora;
    }
  }
  const atual=estado.etapas[estado.indice]??null;
  const concluido=estado.etapas.length>0&&!atual;
  let distanciaM=null,direcao=null,rumoAlvoGraus=null;
  if(atual&&p&&finito(atual.x)){
    distanciaM=dist(p,[atual.x,atual.z]);
    rumoAlvoGraus=distanciaM<0.5?null
      :rumoGraus(Math.atan2(atual.x-p[0],-(atual.z-p[1])));
    if(rumoAlvoGraus!==null&&rumo!==null)
      direcao=direcaoRelativa(normalizarAngulo((rumoAlvoGraus-rumo)*Math.PI/180)*180/Math.PI);
  }
  const enabled=estado.etapas.length>0&&Boolean(p);
  return {enabled,visible:Boolean(visivel),concluido,
    fonte:estado.etapas.length?'marcos-do-dado':null,
    etapa:atual?{id:atual.id,titulo:atual.titulo,marcoId:atual.marcoId,
      label:atual.label,raioM:atual.raioM}:null,
    indice:Math.min(estado.indice+1,Math.max(estado.etapas.length,1)),
    total:estado.etapas.length,
    progresso:estado.etapas.length
      ?estado.concluidas.length/estado.etapas.length:0,
    concluidas:estado.concluidas.map(c=>c.id),
    omitidas:estado.omitidas,distanciaM,direcao,rumoAlvoGraus,
    dica:concluido
      ?'Ida e volta concluídas. Explore o corredor ou aperte O para esconder o objetivo.'
      :dicaDaEtapa(atual,{trafego,sinalPedestre}),
    distanciaPercorridaM:estado.distanciaPercorridaM,
    duracaoMs:estado.comecouEm!==null&&agora!==null
      ?(estado.concluidoEm??agora)-estado.comecouEm:null,
    motivo:enabled?null:(estado.motivo??'sem posição do jogador')};
}

export function criarObjetivoTutorial(el,{config=null,rede=null,corredor=null}={}){
  const dados=corredor??extrairCorredor(config,rede);
  let estado=criarEstadoObjetivo(dados),visivel=true,ultimaEntrada={};
  let ultimo=avancarObjetivo(estado,{visivel});
  const titulo=el?.querySelector?.('[data-objetivo-titulo]')??null;
  const texto=el?.querySelector?.('[data-objetivo-texto]')??null;
  const dica=el?.querySelector?.('[data-objetivo-dica]')??null;
  const barra=el?.querySelector?.('[data-objetivo-barra]')??null;
  function update(entrada={}){
    ultimaEntrada=entrada;
    ultimo=avancarObjetivo(estado,{...entrada,visivel,
      agoraMs:entrada.agoraMs??Date.now()});
    if(el){
      el.hidden=!visivel||!ultimo.enabled;
      el.dataset.etapa=ultimo.concluido?'concluido':(ultimo.etapa?.id??'sem-objetivo');
      el.dataset.indice=String(ultimo.indice);
      el.dataset.total=String(ultimo.total);
      el.dataset.concluido=String(ultimo.concluido);
      el.dataset.distancia=ultimo.distanciaM===null?'sem-alvo'
        :String(Math.round(ultimo.distanciaM));
      const cabeca=ultimo.concluido?'Objetivo concluído'
        :`Objetivo · etapa ${ultimo.indice}/${ultimo.total}`;
      const corpo=ultimo.concluido?'Ida e volta pelo corredor'
        :ultimo.etapa.titulo
          +(ultimo.distanciaM!==null
            ?` — ${Math.round(ultimo.distanciaM)} m${ultimo.direcao?` ${ultimo.direcao}`:''}`:'');
      if(titulo)titulo.textContent=`${cabeca} · O liga/desliga`;
      if(texto)texto.textContent=corpo;
      if(dica)dica.textContent=ultimo.dica??'';
      if(barra)barra.style.width=`${Math.round(ultimo.progresso*100)}%`;
      el.setAttribute?.('aria-label',`${cabeca}: ${corpo}. ${ultimo.dica??''}`);
    }
    return ultimo;
  }
  return {corredor:dados,update,
    setVisible(v){visivel=Boolean(v);return update(ultimaEntrada);},
    toggle(){return this.setVisible(!visivel);},
    reset(){estado=criarEstadoObjetivo(dados);return update(ultimaEntrada);},
    snapshot:()=>ultimo};
}
