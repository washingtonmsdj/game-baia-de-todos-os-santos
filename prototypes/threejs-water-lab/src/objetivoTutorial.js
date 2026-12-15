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
// Loop de gameplay: cada etapa paga pontos (recompensa visivel no
// painel), concluir a ida e volta paga bonus e grava recorde local
// (tempo + pontos) via storage injetavel; marcos reais extras do
// dado (Lacerda/Cairu/Mercado...) viram a proxima missao desbloqueada,
// sem inventar destino: sem marco extra, proximaMissao=null declarado.
export const PONTOS_ETAPA={olhar:10,juncao:50,sinal:50,retorno:100};
export const BONUS_CONCLUSAO=100;
export const RECORDE_KEY='boas-missao-corredor-recorde-v1';
export function proximaMissaoDe(corredor){
  const usados=new Set(['spawn','juncao']);
  const extras=(corredor?.marcos??[]).filter(m=>finito(m?.x)&&finito(m?.z)
    &&!usados.has(m.id)&&!String(m.id).startsWith('sinal-'));
  if(!extras.length)return null;
  const m=extras[0];
  return {id:`missao-${m.id}`,titulo:`Chegue ao marco ${m.label}`,
    marcoId:m.id,label:m.label,x:m.x,z:m.z,raioM:8,
    recompensa:200,desbloqueada:false};
}
export function lerRecorde(storage){
  try{const r=JSON.parse(storage?.getItem?.(RECORDE_KEY)??'null');
    return r&&finito(r.pontos)&&finito(r.duracaoMs)?r:null;}catch{return null;}
}
export function gravarRecorde(storage,recorde){
  try{storage?.setItem?.(RECORDE_KEY,JSON.stringify(recorde));return true;}
  catch{return false;}
}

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
    comecouEm:null,concluidoEm:null,pontos:0,ultimaRecompensa:null,
    proximaMissao:proximaMissaoDe(corredor)};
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
      const paga=(PONTOS_ETAPA[etapa.id]??25)
        +(estado.indice+1>=estado.etapas.length?BONUS_CONCLUSAO:0);
      estado.pontos+=paga;
      estado.ultimaRecompensa={etapaId:etapa.id,pontos:paga,emMs:agora};
      estado.concluidas.push({id:etapa.id,como:concluiuAgora,emMs:agora,pontos:paga});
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
      label:atual.label,raioM:atual.raioM,x:atual.x,z:atual.z}:null,
    indice:Math.min(estado.indice+1,Math.max(estado.etapas.length,1)),
    total:estado.etapas.length,
    progresso:estado.etapas.length
      ?estado.concluidas.length/estado.etapas.length:0,
    concluidas:estado.concluidas.map(c=>c.id),
    omitidas:estado.omitidas,distanciaM,direcao,rumoAlvoGraus,
    dica:concluido
      ?'Ida e volta concluídas. Explore o corredor ou aperte O para esconder o objetivo.'
      :dicaDaEtapa(atual,{trafego,sinalPedestre}),
    missao:{pontos:estado.pontos,ultimaRecompensa:estado.ultimaRecompensa,
      bonusConclusao:BONUS_CONCLUSAO,
      proximaMissao:estado.proximaMissao?{...estado.proximaMissao,
        desbloqueada:concluido}:null},
    distanciaPercorridaM:estado.distanciaPercorridaM,
    duracaoMs:estado.comecouEm!==null&&agora!==null
      ?(estado.concluidoEm??agora)-estado.comecouEm:null,
    motivo:enabled?null:(estado.motivo??'sem posição do jogador')};
}

export function criarObjetivoTutorial(el,{config=null,rede=null,corredor=null,storage=null}={}){
  const dados=corredor??extrairCorredor(config,rede);
  let estado=criarEstadoObjetivo(dados),visivel=true,ultimaEntrada={};
  const cofre=storage??(typeof localStorage!=='undefined'?localStorage:null);
  let recorde=lerRecorde(cofre),novoRecorde=false,recordeGravado=false;
  let ultimo=avancarObjetivo(estado,{visivel});
  const titulo=el?.querySelector?.('[data-objetivo-titulo]')??null;
  const texto=el?.querySelector?.('[data-objetivo-texto]')??null;
  const dica=el?.querySelector?.('[data-objetivo-dica]')??null;
  const barra=el?.querySelector?.('[data-objetivo-barra]')??null;
  // Linha da rua atual criada pelo JS (sem tocar index/styles do
  // agente 7): o minimapa publica corredor.ruaAtual no MESMO objeto
  // que este painel recebe, entao objetivo/bussola/minimapa mostram
  // o mesmo nome com a mesma histerese. Sem nome no dado a linha
  // some e o motivo fica no dataset/aria, nunca nome inventado.
  let linhaRua=el?.querySelector?.('[data-objetivo-rua]')??null;
  if(linhaRua&&!('style' in linhaRua))linhaRua=null;
  if(!linhaRua&&el?.appendChild&&typeof document!=='undefined'&&document.createElement){
    linhaRua=document.createElement('div');
    linhaRua.setAttribute('data-objetivo-rua','');
    linhaRua.style.cssText='margin-top:2px;font-size:11px;font-weight:700;'
      +'letter-spacing:.02em;color:#e5be57;white-space:nowrap;'
      +'overflow:hidden;text-overflow:ellipsis';
    if(el.insertBefore&&dica)el.insertBefore(linhaRua,dica);
    else el.appendChild(linhaRua);
  }
  function update(entrada={}){
    ultimaEntrada=entrada;
    ultimo=avancarObjetivo(estado,{...entrada,visivel,
      agoraMs:entrada.agoraMs??Date.now()});
    if(ultimo.concluido&&!recordeGravado&&ultimo.duracaoMs!==null){
      recordeGravado=true;
      novoRecorde=!recorde||ultimo.missao.pontos>recorde.pontos
        ||(ultimo.missao.pontos===recorde.pontos
          &&ultimo.duracaoMs<recorde.duracaoMs);
      if(novoRecorde){recorde={pontos:ultimo.missao.pontos,
        duracaoMs:ultimo.duracaoMs,
        distanciaPercorridaM:Math.round(ultimo.distanciaPercorridaM)};
        gravarRecorde(cofre,recorde);}
    }
    ultimo={...ultimo,ruaAtual:dados?.ruaAtual??null,
      missao:{...ultimo.missao,recorde,novoRecorde}};
    if(el){
      el.hidden=!visivel||!ultimo.enabled;
      el.dataset.etapa=ultimo.concluido?'concluido':(ultimo.etapa?.id??'sem-objetivo');
      el.dataset.indice=String(ultimo.indice);
      el.dataset.total=String(ultimo.total);
      el.dataset.concluido=String(ultimo.concluido);
      el.dataset.distancia=ultimo.distanciaM===null?'sem-alvo'
        :String(Math.round(ultimo.distanciaM));
      el.dataset.ruaAtual=ultimo.ruaAtual?.nome??'sem-nome';
      el.dataset.ruaMotivo=ultimo.ruaAtual?.motivo??'nomeada';
      if(linhaRua){
        if(ultimo.ruaAtual?.nome){
          linhaRua.textContent=`Rua atual: ${ultimo.ruaAtual.nome}`;
          linhaRua.style.display='';
          linhaRua.setAttribute?.('title','Rua atual (nome candidato do dado)');
        }else{linhaRua.textContent='';linhaRua.style.display='none';}
      }
      const cabeca=ultimo.concluido?'Objetivo concluído'
        :`Objetivo · etapa ${ultimo.indice}/${ultimo.total}`;
      const corpo=ultimo.concluido
        ?`Ida e volta pelo corredor · +${ultimo.missao.pontos} pontos`
          +(novoRecorde?' · novo recorde!':'')
          +(ultimo.missao.proximaMissao
            ?` · Próxima missão: ${ultimo.missao.proximaMissao.titulo}`
              +` (+${ultimo.missao.proximaMissao.recompensa})`:'')
        :ultimo.etapa.titulo
          +(ultimo.distanciaM!==null
            ?` — ${Math.round(ultimo.distanciaM)} m${ultimo.direcao?` ${ultimo.direcao}`:''}`:'');
      if(titulo)titulo.textContent=`${cabeca} · O liga/desliga`;
      if(texto)texto.textContent=corpo;
      if(dica)dica.textContent=ultimo.dica??'';
      if(barra)barra.style.width=`${Math.round(ultimo.progresso*100)}%`;
      const ruaTxt=ultimo.ruaAtual?.nome
        ?` Rua atual ${ultimo.ruaAtual.nome} (nome candidato do dado).`
        :(ultimo.ruaAtual?` Sem nome de rua (${ultimo.ruaAtual.motivo}).`:'');
      el.setAttribute?.('aria-label',`${cabeca}: ${corpo}. ${ultimo.dica??''}${ruaTxt}`);
    }
    return ultimo;
  }
  return {corredor:dados,update,
    setVisible(v){visivel=Boolean(v);return update(ultimaEntrada);},
    toggle(){return this.setVisible(!visivel);},
    reset(){estado=criarEstadoObjetivo(dados);novoRecorde=false;recordeGravado=false;return update(ultimaEntrada);},
    // Save de missao (lane 7 rodada 3): restaura etapa/pontos/tempo de
    // um save validado (saveMissao.js). Concluidas precisam ser prefixo
    // das etapas DESTE dado (marco omitido muda a sequencia); pontos
    // sao recalculados da tabela, nao confiados do disco. Sem jogador
    // no update: a posicao antiga (spawn) nao conclui etapa nenhuma.
    restaurar(save,agoraMs=Date.now()){
      const ids=estado.etapas.map(e=>e.id);
      const concluidas=Array.isArray(save?.concluidas)?save.concluidas:null;
      if(!concluidas||concluidas.length>=ids.length
        ||!concluidas.every((id,i)=>ids[i]===id))return null;
      estado=criarEstadoObjetivo(dados);
      estado.indice=concluidas.length;
      estado.concluidas=concluidas.map(id=>({id,como:'save',emMs:null,
        pontos:PONTOS_ETAPA[id]??25}));
      estado.pontos=estado.concluidas.reduce((s,c)=>s+c.pontos,0);
      const duracao=finito(save.duracaoMs)&&save.duracaoMs>0?save.duracaoMs:0;
      estado.comecouEm=agoraMs-duracao;
      novoRecorde=false;recordeGravado=false;
      ultimo=avancarObjetivo(estado,{visivel,agoraMs});
      ultimo={...ultimo,ruaAtual:dados?.ruaAtual??null,
      missao:{...ultimo.missao,recorde,novoRecorde}};
      return ultimo;
    },
    snapshot:()=>ultimo};
}
