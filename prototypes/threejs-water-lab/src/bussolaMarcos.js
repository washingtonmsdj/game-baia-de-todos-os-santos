// Bussola de marcos (rede inteira quando ela esta carregada; senao
// corredor): faixa superior com pontos cardeais e
// os marcos reais do dado carregado (os mesmos do minimapa: Inicio,
// Juncao e sinais com coordenada, mais os marcos distantes validados
// de marcos.json — Lacerda/Cairu/Mercado quando o dado traz a
// coordenada com fonte). Nenhum marco e inventado.
// Convencao igual a do minimapa: headingRad 0 = norte (-Z), positivo
// girando para leste (+X), como atan2(dir.x,-dir.z) da camera no main.
// Nucleo puro + canvas 2D, sem dependencia do Three.js.
import {extrairCorredor,ruaMaisProxima} from './minimapaCorredor.js';

const finito=v=>typeof v==='number'&&Number.isFinite(v);
const xz=p=>Array.isArray(p)&&finito(p[0])&&finito(p[2])?[p[0],p[2]]:null;
const GRAU=180/Math.PI, RAD=Math.PI/180;
export const MEIA_JANELA_PADRAO_GRAUS=75;
const CARDEAIS=['N','NE','L','SE','S','SO','O','NO'];

export function normalizarAngulo(rad){
  if(!finito(rad))return null;
  let a=rad%(Math.PI*2);
  if(a>Math.PI)a-=Math.PI*2;
  if(a<=-Math.PI)a+=Math.PI*2;
  return a;
}
export function rumoGraus(headingRad){
  if(!finito(headingRad))return null;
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
export function estadoBussola(corredor,{jogador=null,headingRad=null,visivel=true,
  meiaJanelaGraus=MEIA_JANELA_PADRAO_GRAUS}={}){
  const p=xz(jogador),rumo=rumoGraus(headingRad);
  const janela=finito(meiaJanelaGraus)&&meiaJanelaGraus>0&&meiaJanelaGraus<=180
    ?meiaJanelaGraus:MEIA_JANELA_PADRAO_GRAUS;
  const todos=[...(corredor?.marcos??[]).map(m=>({...m,tipo:'circuito'})),
    ...(corredor?.marcosDistantes??[]).map(m=>({...m,tipo:'distante'}))];
  const marcos=todos.filter(m=>finito(m?.x)&&finito(m?.z)).map(m=>{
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
  const ruaAtual=corredor?.ruaAtual
    ??(p?ruaMaisProxima(corredor?.vias,corredor?.nomesRuas,p[0],p[1]):null);
  const enabled=Boolean(p&&rumo!==null&&marcos.length);
  return {enabled,visible:Boolean(visivel),fonte:corredor?.fonte??null,
    status:corredor?.status??null,escopo:corredor?.escopo??'corredor',
    rumoGraus:rumo,cardeal:pontoCardeal(rumo),ruaAtual,
    meiaJanelaGraus:janela,marcos,
    naVista:marcos.filter(m=>m.naVista).map(m=>m.id),
    foraDaVista:marcos.filter(m=>!m.naVista).map(m=>m.id),
    maisProximo:enabled?marcos[0].id:null,
    motivo:enabled?null:(!marcos.length?'sem marcos no dado'
      :!p?'sem posição do jogador':'sem rumo da câmera')};
}

export function desenharBussola(ctx,estado,largura,altura){
  if(!ctx||!estado?.enabled)return false;
  ctx.clearRect(0,0,largura,altura);
  ctx.fillStyle='rgba(13,38,50,.92)';ctx.fillRect(0,0,largura,altura);
  const cx=largura/2,janela=estado.meiaJanelaGraus;
  const px=rel=>cx+(rel/janela)*(largura/2-14);
  // Traços a cada 15 graus relativos; rotulo cardeal a cada 45.
  ctx.textAlign='center';ctx.font='10px system-ui,sans-serif';
  for(let g=-Math.floor(janela/15)*15;g<=janela;g+=15){
    const abs=((estado.rumoGraus+g)%360+360)%360,x=px(g);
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
  const prioridade=m=>m.id===estado.maisProximo?0:m.tipo==='distante'?1:2;
  const naVista=estado.marcos.filter(m=>m.naVista)
    .sort((a,b)=>prioridade(a)-prioridade(b)||a.distanciaM-b.distanciaM);
  for(const m of naVista){
    const x=px(m.relativoGraus),y=altura-24;
    ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);
    ctx.fillStyle=m.id===estado.maisProximo?'#e4572e'
      :m.tipo==='distante'?'#b388eb'
      :String(m.id).startsWith('sinal-')?'#e5be57':'#e8f2f5';
    ctx.fillRect(-4,-4,8,8);ctx.restore();
    const rotulo=`${m.label} ${Math.round(m.distanciaM)}m`;
    const meia=Math.min(largura/2-4,rotulo.length*2.9+4);
    const rx=Math.max(meia,Math.min(largura-meia,x));
    // Colidiu na fileira de baixo: tenta a de cima antes de omitir.
    let fileira=[y-9,y-20].find(ry=>!rotulados.some(r=>r.y===ry&&Math.abs(r.x-rx)<r.meia+meia));
    if(fileira===undefined)continue;
    rotulados.push({x:rx,y:fileira,meia});
    ctx.fillStyle='#e8f2f5';ctx.fillText(rotulo,rx,fileira);
  }
  // Marcador central: para onde a camera aponta.
  ctx.beginPath();ctx.moveTo(cx-6,2);ctx.lineTo(cx+6,2);ctx.lineTo(cx,10);ctx.closePath();
  ctx.fillStyle='#e4572e';ctx.fill();
  return true;
}

export function criarBussolaMarcos(el,{config=null,rede=null,corredor=null}={}){
  const dados=corredor??extrairCorredor(config,rede);
  let visivel=true,ultimo=estadoBussola(dados,{visivel}),ultimaEntrada={};
  const canvas=el?.querySelector?.('canvas')??null;
  const rotulo=el?.querySelector?.('[data-bussola-rotulo]')??null;
  // Linha da rua atual criada pelo JS (sem tocar index/styles do
  // agente 7): nome em destaque acima do rotulo de marcos; sem nome
  // no dado a linha some e o motivo fica no dataset/aria.
  let linhaRua=el?.querySelector?.('[data-bussola-rua]')??null;
  if(linhaRua&&!('style' in linhaRua))linhaRua=null;
  if(!linhaRua&&el?.appendChild&&typeof document!=='undefined'&&document.createElement){
    linhaRua=document.createElement('div');
    linhaRua.setAttribute('data-bussola-rua','');
    linhaRua.style.cssText='margin-top:2px;font-size:11px;font-weight:700;'
      +'letter-spacing:.02em;color:#e5be57;text-align:center;'
      +'white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
    if(el.insertBefore&&rotulo)el.insertBefore(linhaRua,rotulo);
    else el.appendChild(linhaRua);
  }
  function update({jogador=null,headingRad=null}={}){
    ultimaEntrada={jogador,headingRad};
    ultimo=estadoBussola(dados,{jogador,headingRad,visivel});
    if(el){
      el.hidden=!visivel||!ultimo.enabled;
      el.dataset.rumo=ultimo.rumoGraus===null?'sem-rumo':String(Math.round(ultimo.rumoGraus));
      el.dataset.cardeal=ultimo.cardeal??'sem-rumo';
      el.dataset.marcosNaVista=String(ultimo.naVista.length);
      el.dataset.maisProximo=ultimo.maisProximo??'nenhum';
      el.dataset.ruaAtual=ultimo.ruaAtual?.nome??'sem-nome';
      el.dataset.ruaMotivo=ultimo.ruaAtual?.motivo??'nomeada';
      if(linhaRua){
        if(ultimo.ruaAtual?.nome){
          linhaRua.textContent=ultimo.ruaAtual.nome;
          linhaRua.style.display='';
          linhaRua.setAttribute?.('title','Rua atual (nome candidato do dado)');
        }else{linhaRua.textContent='';linhaRua.style.display='none';}
      }
      el.dataset.marcosDistantes=ultimo.marcos.filter(m=>m.tipo==='distante').map(m=>m.id).join(',')||'nenhum';
      const perto=ultimo.marcos[0];
      const ruaTxt=ultimo.ruaAtual?.nome
        ?` · rua atual ${ultimo.ruaAtual.nome} (nome candidato do dado)`
        :(ultimo.ruaAtual?` · sem nome de rua (${ultimo.ruaAtual.motivo})`:'');
      const texto=ultimo.enabled
        ?`Bússola${ultimo.escopo==='rede-inteira'?' da rede inteira':''} · rumo ${Math.round(ultimo.rumoGraus)}° ${ultimo.cardeal} · `
          +`${perto.label} a ${Math.round(perto.distanciaM)} m ${perto.direcao}`
          +(ultimo.foraDaVista.length?` · ${ultimo.foraDaVista.length} marco(s) fora da vista`:'')
          +ruaTxt
        :`Bússola · ${ultimo.motivo}`;
      el.setAttribute?.('aria-label',texto);
      if(rotulo)rotulo.textContent=texto;
    }
    if(canvas&&visivel&&ultimo.enabled){
      const dpr=Math.min(2,globalThis.devicePixelRatio||1);
      const largura=canvas.clientWidth||360,altura=canvas.clientHeight||48;
      if(canvas.width!==Math.round(largura*dpr)){canvas.width=Math.round(largura*dpr);canvas.height=Math.round(altura*dpr);}
      const ctx=canvas.getContext?.('2d');
      if(ctx){ctx.setTransform(dpr,0,0,dpr,0,0);desenharBussola(ctx,ultimo,largura,altura);}
    }
    return ultimo;
  }
  return {corredor:dados,update,
    setVisible(v){visivel=Boolean(v);return update(ultimaEntrada);},
    toggle(){return this.setVisible(!visivel);},
    snapshot:()=>ultimo};
}
