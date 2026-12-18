// Bussola de marcos (rede inteira quando ela esta carregada; senao
// corredor): faixa superior com pontos cardeais e
// os marcos reais do dado carregado (os mesmos do minimapa: Inicio,
// Juncao e sinais com coordenada, mais os marcos distantes validados
// de marcos.json — Lacerda/Cairu/Mercado quando o dado traz a
// coordenada com fonte). Nenhum marco e inventado.
// Convencao igual a do minimapa: headingRad 0 = norte (-Z), positivo
// girando para leste (+X), como atan2(dir.x,-dir.z) da camera no main.
// Nucleo puro + canvas 2D, sem dependencia do Three.js.
import {extrairCorredor,pontoValido,rumoValido,RUMO_MAX_RAD,ruaMaisProxima,ruaAtualValida,distanciaValida,datasetDoPainel,elementoDoPainel,textoMetadado,escopoDoCorredor} from './minimapaCorredor.js';

const finito=v=>typeof v==='number'&&Number.isFinite(v);
const xz=p=>Array.isArray(p)&&pontoValido(p[0],p[2])?[p[0],p[2]]:null;
const GRAU=180/Math.PI, RAD=Math.PI/180;
export const MEIA_JANELA_PADRAO_GRAUS=75;
const CARDEAIS=['N','NE','L','SE','S','SO','O','NO'];

export function normalizarAngulo(rad){
  // Diferenca de dois rumos validos cabe em 2*RUMO_MAX_RAD; acima
  // disso o resto e ruido de precisao, nao direcao.
  if(!finito(rad)||Math.abs(rad)>2*RUMO_MAX_RAD)return null;
  let a=rad%(Math.PI*2);
  if(a>Math.PI)a-=Math.PI*2;
  if(a<=-Math.PI)a+=Math.PI*2;
  return a;
}
export function rumoGraus(headingRad){
  if(!rumoValido(headingRad))return null;
  return ((headingRad*GRAU)%360+360)%360;
}
export function pontoCardeal(graus){
  if(!finito(graus))return null;
  return CARDEAIS[Math.round((((graus%360)+360)%360)/45)%8];
}
export function direcaoRelativa(relativoGraus){
  if(!finito(relativoGraus))return null;
  const a=Math.abs(relativoGraus),lado=relativoGraus>0?'direita':'esquerda';
  if(a<=15)return 'à frente';
  if(a<=60)return `à frente à ${lado}`;
  if(a<=120)return `à ${lado}`;
  if(a<165)return `atrás à ${lado}`;
  return 'atrás';
}

// Estado puro: rumo atual, cardeal e cada marco com distancia, rumo
// absoluto, angulo relativo a camera e se cai na janela da faixa.
export function estadoBussola(corredor,opcoes={}){
  const {jogador=null,headingRad=null,visivel=true,
    meiaJanelaGraus=MEIA_JANELA_PADRAO_GRAUS,objetivo=null}=opcoes??{};
  const p=xz(jogador),rumo=rumoGraus(headingRad);
  const janela=finito(meiaJanelaGraus)&&meiaJanelaGraus>0&&meiaJanelaGraus<=180
    ?meiaJanelaGraus:MEIA_JANELA_PADRAO_GRAUS;
  // Id/label saneados na mesma regua de validarMarcos/extrairCorredor
  // (texto nao-vazio aparado): marco sem label virava "undefined 12m"
  // na faixa e no aria; id objeto virava "[object Object]" em
  // naVista/maisProximo/dataset, id numerico era stringificado e
  // ' y '/'y' duplicavam o mesmo marco (dedupe sobre o id cru).
  const texto=v=>typeof v==='string'&&v.trim()?v.trim():null;
  const saneado=(m,tipo)=>({...m,tipo,
    id:texto(m?.id)??'marco',
    label:texto(m?.label)??texto(m?.id)??'Marco'});
  // Lista malformada (numero/string do dado) nao derruba o HUD;
  // id duplicado: primeiro vence, como nos marcos distantes do
  // minimapa (duplicado duplicava naVista/maisProximo). Lista
  // esparsa idem: map pula o buraco, mas o spread abaixo o
  // materializa como undefined e o filtro de ids lancava —
  // densificar aqui, buraco nao e marco.
  const lista=v=>Array.isArray(v)?v.filter(()=>true):[];
  const idsVistos=new Set();
  // Coordenada valida entra no dedupe, nao depois dele (mesma
  // regua do minimapa, marcosCircuito/DistantesValidos): marco do
  // circuito sem coordenada com o id de um distante valido ocupava
  // o id, o distante sumia e a bussola desabilitava declarando
  // "sem marcos no dado" com marco bom no dado. Primeiro VALIDO
  // vence, como na extracao.
  const todos=[...lista(corredor?.marcos).map(m=>saneado(m,'circuito')),
    ...lista(corredor?.marcosDistantes).map(m=>saneado(m,'distante'))]
    .filter(m=>pontoValido(m?.x,m?.z)
      &&!idsVistos.has(m.id)&&idsVistos.add(m.id));
  const marcos=todos.map(m=>{
    if(!p||rumo===null)return {id:m.id,label:m.label,tipo:m.tipo,distanciaM:null,rumoGraus:null,
      relativoGraus:null,direcao:null,naVista:false,xRelativo:null};
    const dx=m.x-p[0],dz=m.z-p[1];
    const distanciaM=Math.hypot(dx,dz);
    // Marco em cima do jogador: rumo indefinido, nao fingir direcao.
    const rumoMarco=distanciaM<0.5?null:rumoGraus(Math.atan2(dx,-dz));
    const relativoGraus=rumoMarco===null?0:normalizarAngulo((rumoMarco-rumo)*RAD)*GRAU;
    const naVista=Math.abs(relativoGraus)<=janela;
    return {id:m.id,label:m.label,tipo:m.tipo,distanciaM,rumoGraus:rumoMarco,
      relativoGraus,direcao:direcaoRelativa(relativoGraus),naVista,
      xRelativo:naVista?relativoGraus/janela:null};
  }).sort((a,b)=>(a.distanciaM??Infinity)-(b.distanciaM??Infinity));
  // Rua atual: a publicada pelo minimapa no corredor compartilhado
  // (mesma histerese) ou, sem ela, calculada das vias+nomes do dado.
  // Sem nome no dado = motivo declarado, nunca nome inventado.
  // Publicada so vale no formato unico (ruaAtualValida): malformada
  // nao vira "[object Object]"/"(undefined)" no painel — recalcula
  // das vias+nomes, como sem publicacao.
  const ruaAtual=ruaAtualValida(corredor?.ruaAtual)
    ??(p?ruaMaisProxima(corredor?.vias,corredor?.nomesRuas,p[0],p[1]):null);
  // Marcador de objetivo (waypoint atual da missao, nao o destino
  // final em linha reta pela escarpa): mesmo calculo dos marcos.
  let objetivoEstado=null;
  if(objetivo&&pontoValido(objetivo.x,objetivo.z)&&p&&rumo!==null){
    const dx=objetivo.x-p[0],dz=objetivo.z-p[1];
    const distanciaM=Math.hypot(dx,dz);
    const rumoObj=distanciaM<0.5?null:rumoGraus(Math.atan2(dx,-dz));
    const relativoGraus=rumoObj===null?0:normalizarAngulo((rumoObj-rumo)*RAD)*GRAU;
    const naVista=Math.abs(relativoGraus)<=janela;
    objetivoEstado={id:'objetivo',label:'Objetivo',tipo:'objetivo',
      etapaId:texto(objetivo.id),distanciaM,rumoGraus:rumoObj,relativoGraus,
      direcao:direcaoRelativa(relativoGraus),naVista,
      xRelativo:naVista?relativoGraus/janela:null,
      // C6: fora da janela, indicador de borda com lado (waypoint
      // atras nao pode ser nenhum sinal dourado na faixa).
      borda:naVista?null:{lado:relativoGraus>0?'direita':'esquerda',
        xRelativo:relativoGraus>0?1:-1}};
  }
  const enabled=Boolean(p&&rumo!==null&&marcos.length);
  // Metadado na regua unica do minimapa (textoMetadado/
  // escopoDoCorredor): objeto/Symbol nao vai cru p/ o snapshot.
  return {enabled,visible:visivel===true,
    fonte:textoMetadado(corredor?.fonte),
    status:textoMetadado(corredor?.status),
    escopo:escopoDoCorredor(corredor?.escopo),
    rumoGraus:rumo,cardeal:pontoCardeal(rumo),ruaAtual,objetivo:objetivoEstado,
    meiaJanelaGraus:janela,marcos,
    naVista:marcos.filter(m=>m.naVista).map(m=>m.id),
    foraDaVista:marcos.filter(m=>!m.naVista).map(m=>m.id),
    maisProximo:enabled?marcos[0].id:null,
    motivo:enabled?null:(!marcos.length?'sem marcos no dado'
      :!p?'sem posição do jogador':'sem rumo da câmera')};
}

export function desenharBussola(ctx,estado,largura,altura){
  // Estado montado fora de estadoBussola: janela absurda (1e308)
  // punha o laco de tracos de 15 graus iterando para sempre (nessa
  // magnitude gAbs+=15 nem avanca) e rumo absurdo idem. Mesma regua
  // do estado: janela (0,180]; rumo normalizado p/ [0,360).
  if(!ctx||estado?.enabled!==true||!finito(largura)||!finito(altura)
    ||largura<=0||altura<=0||!finito(estado.rumoGraus)
    ||!finito(estado.meiaJanelaGraus)||estado.meiaJanelaGraus<=0
    ||estado.meiaJanelaGraus>180)return false;
  const rumo=((estado.rumoGraus%360)+360)%360;
  ctx.clearRect(0,0,largura,altura);
  ctx.fillStyle='rgba(13,38,50,.92)';ctx.fillRect(0,0,largura,altura);
  const cx=largura/2,janela=estado.meiaJanelaGraus;
  const px=rel=>cx+(rel/janela)*(largura/2-14);
  // Traços a cada 15 graus ABSOLUTOS; rotulo cardeal a cada 45.
  // (Onda 7: traço relativo + abs%45===0 so rotulava cardeal com
  // rumo exato multiplo de 15 — girando de verdade, N/L/S/O sumiam.)
  ctx.textAlign='center';ctx.font='10px system-ui,sans-serif';
  const g0=Math.ceil((rumo-janela)/15)*15;
  for(let gAbs=g0;gAbs<=rumo+janela;gAbs+=15){
    const abs=((gAbs%360)+360)%360,x=px(gAbs-rumo);
    const cardeal=abs%45===0;
    ctx.strokeStyle=cardeal?'#e5be57':'#9fc3d488';ctx.lineWidth=cardeal?2:1;
    ctx.beginPath();ctx.moveTo(x,altura-12);ctx.lineTo(x,altura-(cardeal?20:16));ctx.stroke();
    if(cardeal){ctx.fillStyle=abs===0?'#e5be57':'#e8f2f5';
      ctx.fillText(pontoCardeal(abs),x,12);}
  }
  // Marcos na janela: losango + rotulo com distancia; o mais proximo
  // em laranja, sinal em amarelo, distante em violeta, resto claro.
  // Fora da janela nao
  // aparece na faixa (o rotulo textual declara quantos ficaram fora).
  ctx.font='10px system-ui,sans-serif';
  // Rotulos sem sobreposicao: desenha todos os losangos, mas so rotula
  // quem nao colide com rotulo ja desenhado (o mais proximo tem prioridade).
  const rotulados=[];
  // Prioridade de rotulo: mais proximo, depois marcos distantes
  // (ancoras de orientacao: Elevador/Praca nao podem perder o rotulo
  // para marcos do circuito colados no jogador), resto por distancia.
  // C6: com objetivo ativo, marco distante e rebaixado (abaixo do
  // circuito) e perde a distancia em linha reta do rotulo — seguir
  // o violeta "Mercado 277m" era seguir a reta pela escarpa.
  // Objetivo so vale objeto: 'false' (truthy) rebaixava o marco
  // distante p/ "linha reta" fingindo objetivo ativo sem dado.
  const objetivo=estado.objetivo&&typeof estado.objetivo==='object'
    ?estado.objetivo:null;
  const prioridade=m=>m.tipo==='objetivo'?-1:m.id===estado.maisProximo?0
    :m.tipo==='distante'?(objetivo?3:1):2;
  // Estado montado fora de estadoBussola: marco null/NaN derrubava
  // o desenho ou imprimia "NaNm" na faixa; so entra quem tem
  // relativo/distancia finitos. Na vista deriva do relativo contra
  // a janela, nao do flag booleano do estado (mesma regua do
  // minimapa): objetivo dentro com naVista:false sumia da faixa, e
  // relativo acumulado (350 = -10) idem. Flag nao-booleano segue
  // declarado desligado ('false' truthy nao desenha). Normaliza
  // antes de filtrar/posicionar.
  const relativoNorm=m=>{
    if(!finito(m?.relativoGraus))return null;
    const norm=normalizarAngulo(m.relativoGraus*RAD);
    return norm===null?null:norm*GRAU;
  };
  const listaMarcos=Array.isArray(estado.marcos)?estado.marcos:[];
  const naVista=[...listaMarcos,...(objetivo?[objetivo]:[])]
    .map(m=>{const rel=relativoNorm(m);
      return rel===null?null:{...m,relativoGraus:rel};})
    .filter(m=>m&&typeof m.naVista==='boolean'
      &&Math.abs(m.relativoGraus)<=janela
      &&distanciaValida(m.distanciaM))
    .sort((a,b)=>prioridade(a)-prioridade(b)||a.distanciaM-b.distanciaM);
  for(const m of naVista){
    const x=px(m.relativoGraus),y=altura-24;
    ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);
    ctx.fillStyle=m.tipo==='objetivo'?'#ffd166'
      :m.id===estado.maisProximo?'#e4572e'
      :m.tipo==='distante'?'#b388eb'
      :String(m.id).startsWith('sinal-')?'#e5be57':'#e8f2f5';
    ctx.fillRect(-4,-4,8,8);ctx.restore();
    const nomeMarco=typeof m.label==='string'&&m.label.trim()?m.label.trim():'Marco';
    const rotulo=m.tipo==='objetivo'?`Objetivo · ${Math.round(m.distanciaM)} m`
      :m.tipo==='distante'&&objetivo?`${nomeMarco} · linha reta`
      :`${nomeMarco} ${Math.round(m.distanciaM)}m`;
    const meia=Math.min(largura/2-4,rotulo.length*2.9+4);
    const rx=Math.max(meia,Math.min(largura-meia,x));
    // Colidiu na fileira de baixo: tenta a de cima antes de omitir.
    let fileira=[y-9,y-20].find(ry=>!rotulados.some(r=>r.y===ry&&Math.abs(r.x-rx)<r.meia+meia));
    if(fileira===undefined)continue;
    rotulados.push({x:rx,y:fileira,meia});
    ctx.fillStyle='#e8f2f5';ctx.fillText(rotulo,rx,fileira);
  }
  // Seta de borda do objetivo fora da janela (C6): triangulo
  // dourado na borda do lado certo + distancia; girar para esse
  // lado traz o losango para a faixa. Lado/fora derivam do
  // relativo, nao da borda declarada: borda velha com o objetivo
  // ja dentro duplicava losango+seta, e borda de lado trocado
  // mandava girar p/ o lado errado. Sem relativo legivel, vale a
  // borda declarada como antes.
  const relObjetivo=objetivo?relativoNorm(objetivo):null;
  const dirBorda=!objetivo?0
    :finito(objetivo.relativoGraus)
      ?(relObjetivo!==null&&Math.abs(relObjetivo)>janela
        ?Math.sign(relObjetivo):0)
      :(finito(objetivo.borda?.xRelativo)&&objetivo.borda.xRelativo!==0
        ?Math.sign(objetivo.borda.xRelativo):0);
  if(dirBorda!==0&&distanciaValida(objetivo.distanciaM)){
    const dir=dirBorda;
    const x=dir>0?largura-10:10,y=altura-24;
    ctx.beginPath();ctx.moveTo(x+dir*7,y);ctx.lineTo(x-dir*4,y-6);
    ctx.lineTo(x-dir*4,y+6);ctx.closePath();
    ctx.fillStyle='#ffd166';ctx.fill();
    ctx.strokeStyle='#7a4d00';ctx.lineWidth=1;ctx.stroke();
    ctx.fillStyle='#ffd166';ctx.textAlign=dir>0?'right':'left';
    ctx.fillText(`Objetivo · ${Math.round(objetivo.distanciaM)} m`,
      dir>0?largura-22:22,y-9);
    ctx.textAlign='center';
  }
  // Marcador central: para onde a camera aponta.
  ctx.beginPath();ctx.moveTo(cx-6,2);ctx.lineTo(cx+6,2);ctx.lineTo(cx,10);ctx.closePath();
  ctx.fillStyle='#e4572e';ctx.fill();
  return true;
}

export function criarBussolaMarcos(el,opcoes={}){
  // Opcoes null degradam p/ o padrao declarado (sem marcos,
  // bussola desabilitada), nao derrubam a criacao na
  // desestruturacao — mesma regra do estadoBussola/update(null).
  el=elementoDoPainel(el);
  const {config=null,rede=null,corredor=null}=opcoes??{};
  const dados=corredor??extrairCorredor(config,rede);
  let visivel=true,ultimo=estadoBussola(dados,{visivel}),ultimaEntrada={};
  const canvas=elementoDoPainel(el?.querySelector?.('canvas'));
  const rotulo=elementoDoPainel(el?.querySelector?.('[data-bussola-rotulo]'));
  // Linha da rua atual criada pelo JS (classe unica .hud-rua-atual
  // no styles.css, mesma do objetivo): nome em destaque acima do
  // rotulo de marcos; sem nome no dado a linha some e o motivo
  // fica no dataset/aria.
  let linhaRua=elementoDoPainel(el?.querySelector?.('[data-bussola-rua]'));
  if(linhaRua&&!('style' in linhaRua))linhaRua=null;
  if(!linhaRua&&el?.appendChild&&typeof document!=='undefined'&&document.createElement){
    linhaRua=document.createElement('div');
    linhaRua.setAttribute('data-bussola-rua','');
    if(el.insertBefore&&rotulo)el.insertBefore(linhaRua,rotulo);
    else el.appendChild(linhaRua);
  }
  if(linhaRua)linhaRua.className='hud-rua-atual';
  function update(entrada={}){
    const {jogador=null,headingRad=null,objetivo=undefined}=entrada??{};
    if(objetivo!==undefined)ultimaEntrada={jogador,headingRad,objetivo};
    else ultimaEntrada={jogador,headingRad,objetivo:ultimaEntrada.objetivo??null};
    ultimo=estadoBussola(dados,{jogador,headingRad,visivel,objetivo:ultimaEntrada.objetivo});
    if(el){
      el.hidden=!visivel||!ultimo.enabled;
      // Elemento sem dataset nao derruba o update (regra do HUD runtime).
      const ds=datasetDoPainel(el)??{};
      ds.rumo=ultimo.rumoGraus===null?'sem-rumo':String(Math.round(ultimo.rumoGraus));
      ds.cardeal=ultimo.cardeal??'sem-rumo';
      ds.marcosNaVista=String(ultimo.naVista.length);
      ds.maisProximo=ultimo.maisProximo??'nenhum';
      ds.objetivo=ultimo.objetivo?`${Math.round(ultimo.objetivo.distanciaM)}m${ultimo.objetivo.naVista?'':'-fora-da-vista'}`:'sem-objetivo';
      ds.ruaAtual=ultimo.ruaAtual?.nome??'sem-nome';
      ds.ruaMotivo=ultimo.ruaAtual?.motivo??'nomeada';
      if(linhaRua){
        if(ultimo.ruaAtual?.nome){
          linhaRua.textContent=ultimo.ruaAtual.nome;
          linhaRua.style.display='';
          linhaRua.setAttribute?.('title','Rua atual (nome candidato do dado)');
        }else{linhaRua.textContent='';linhaRua.style.display='none';}
      }
      ds.marcosDistantes=ultimo.marcos.filter(m=>m.tipo==='distante').map(m=>m.id).join(',')||'nenhum';
      const perto=ultimo.marcos[0];
      const ruaTxt=ultimo.ruaAtual?.nome
        ?` · rua atual ${ultimo.ruaAtual.nome} (nome candidato do dado)`
        :(ultimo.ruaAtual?` · sem nome de rua (${ultimo.ruaAtual.motivo})`:'');
      const texto=ultimo.enabled
        ?`Bússola${ultimo.escopo==='rede-inteira'?' da rede inteira':''} · rumo ${Math.round(ultimo.rumoGraus)}° ${ultimo.cardeal} · `
          +`${perto.label} a ${Math.round(perto.distanciaM)} m ${perto.direcao}`
          +(ultimo.objetivo?` · Objetivo a ${Math.round(ultimo.objetivo.distanciaM)} m ${ultimo.objetivo.direcao}`:'')
          +(ultimo.foraDaVista.length?` · ${ultimo.foraDaVista.length} marco(s) fora da vista`:'')
          +ruaTxt
        :`Bússola · ${ultimo.motivo}`;
      el.setAttribute?.('aria-label',texto);
      if(rotulo)rotulo.textContent=texto;
    }
    if(canvas&&visivel&&ultimo.enabled){
      const dpr=Math.min(2,globalThis.devicePixelRatio||1);
      const largura=canvas.clientWidth||360,altura=canvas.clientHeight||48;
      if(canvas.width!==Math.round(largura*dpr)||canvas.height!==Math.round(altura*dpr)){canvas.width=Math.round(largura*dpr);canvas.height=Math.round(altura*dpr);}
      const ctx=canvas.getContext?.('2d');
      if(ctx){ctx.setTransform(dpr,0,0,dpr,0,0);desenharBussola(ctx,ultimo,largura,altura);}
    }
    return ultimo;
  }
  return {corredor:dados,update,
    setVisible(v){visivel=v===true;return update(ultimaEntrada);},
    // Sem depender de `this`: toggle desestruturado tambem funciona.
    toggle(){visivel=!visivel;return update(ultimaEntrada);},
    snapshot:()=>ultimo};
}
