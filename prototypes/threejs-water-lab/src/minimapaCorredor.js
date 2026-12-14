// Minimapa do corredor do slice (Rua Chile / Ajuda / Vassouras).
// Nucleo puro + desenho em canvas 2D, sem dependencia do Three.js:
// a geometria vem do dado ja carregado no runtime (config do slice e,
// quando valida, a rede viaria) — nenhum marco e inventado. Marco do
// corredor maior (Lacerda/Cairu/Mercado) entra como marco distante
// quando marcos.json (validado em marcosReais.js) traz coordenada com
// fonte: ele NAO estica os bounds do circuito (o slice viraria um
// ponto), aparece preso na borda na direcao certa, com distancia.
// Norte para cima: runtime e X,Z,-Y (Blender), logo norte = -Z e o
// eixo Z cresce para baixo no mapa, como numa planta.
const finito=v=>typeof v==='number'&&Number.isFinite(v);
const xz=p=>Array.isArray(p)&&finito(p[0])&&finito(p[2])?[p[0],p[2]]:null;

export function extrairCorredor(config,rede=null,marcosDoc=null){
  const linhas=[],marcos=[];
  const nos=new Map((rede?.nodes??[]).map(n=>[String(n.id),xz(n.position)]).filter(([,p])=>p));
  for(const e of rede?.edges??[]){
    const a=nos.get(String(e.from)),b=nos.get(String(e.to));
    if(a&&b)linhas.push({id:e.id??'rua',tipo:'rua',pontos:[a,b]});
  }
  if(!linhas.length){
    for(const r of config?.routes??[]){
      const pontos=(r.points??[]).map(xz).filter(Boolean);
      if(pontos.length>1)linhas.push({id:r.id??'rota',tipo:'rota',pontos});
    }
  }
  for(const c of rede?.crossings??[]){
    const pontos=(c.points??[]).map(xz).filter(Boolean);
    if(pontos.length>1)linhas.push({id:c.id??'travessia',tipo:'travessia',pontos});
  }
  const travessiaConfig=[xz(config?.crossing?.a),xz(config?.crossing?.b)].filter(Boolean);
  if(travessiaConfig.length===2&&!linhas.some(l=>l.tipo==='travessia'))
    linhas.push({id:config.crossing.id??'travessia',tipo:'travessia',pontos:travessiaConfig});
  const marco=(id,label,p)=>{const q=xz(p);if(q)marcos.push({id,label,x:q[0],z:q[1]});};
  marco('spawn','Início',config?.spawn);
  marco('juncao','Junção',config?.junction??rede?.junction);
  for(const s of rede?.signals??config?.signals??[])
    marco(`sinal-${s.group??'sem-grupo'}`,`Sinal ${s.group??''}`.trim(),s.position);
  // Marcos distantes validados (marcos.json): fora dos bounds de
  // proposito; id que colide com marco do circuito nao duplica.
  const idsCircuito=new Set(marcos.map(m=>m.id));
  const marcosDistantes=(marcosDoc?.loaded?marcosDoc.marcos??[]:[])
    .filter(m=>m&&finito(m.x)&&finito(m.z)&&m.id&&m.label&&!idsCircuito.has(m.id))
    .map(m=>({id:m.id,label:m.label,x:m.x,z:m.z,source:m.source??null,kind:m.kind??null}));
  const todos=[...linhas.flatMap(l=>l.pontos),...marcos.map(m=>[m.x,m.z])];
  let bounds=null;
  if(todos.length){
    const xs=todos.map(p=>p[0]),zs=todos.map(p=>p[1]);
    bounds={minX:Math.min(...xs),maxX:Math.max(...xs),minZ:Math.min(...zs),maxZ:Math.max(...zs)};
    // Folga de 8 m para o marcador nao colar na borda do circuito.
    bounds.minX-=8;bounds.maxX+=8;bounds.minZ-=8;bounds.maxZ+=8;
  }
  return {linhas,marcos,marcosDistantes,bounds,status:config?.status??rede?.status??null,
    fonte:linhas.some(l=>l.tipo==='rua')?'road-network':'rotas-do-slice',
    marcosFonte:marcosDoc?.loaded?(marcosDoc.sourceFile??'marcos.json'):null,
    marcosMotivo:marcosDoc&&!marcosDoc.loaded?(marcosDoc.motivo??'marcos nao carregados'):null};
}

export function projetar(bounds,x,z,largura,altura,pad=10){
  if(!bounds||!finito(x)||!finito(z))return null;
  const escala=Math.min((largura-2*pad)/Math.max(1,bounds.maxX-bounds.minX),
    (altura-2*pad)/Math.max(1,bounds.maxZ-bounds.minZ));
  const ox=(largura-(bounds.maxX-bounds.minX)*escala)/2;
  const oy=(altura-(bounds.maxZ-bounds.minZ)*escala)/2;
  const px=ox+(x-bounds.minX)*escala,py=oy+(z-bounds.minZ)*escala;
  const dentro=x>=bounds.minX&&x<=bounds.maxX&&z>=bounds.minZ&&z<=bounds.maxZ;
  return {x:Math.max(pad,Math.min(largura-pad,px)),
    y:Math.max(pad,Math.min(altura-pad,py)),dentro,escala};
}

// headingRad: 0 = norte (-Z), positivo girando para leste (+X),
// como atan2(dir.x,-dir.z) da camera no main.
export function estadoMinimapa(corredor,{jogador=null,headingRad=null,visivel=true}={}){
  const p=xz(jogador);
  const dentro=Boolean(p&&corredor?.bounds&&p[0]>=corredor.bounds.minX&&p[0]<=corredor.bounds.maxX
    &&p[1]>=corredor.bounds.minZ&&p[1]<=corredor.bounds.maxZ);
  return {enabled:Boolean(corredor?.bounds),visible:Boolean(visivel),
    fonte:corredor?.fonte??null,status:corredor?.status??null,
    linhas:corredor?.linhas?.length??0,marcos:corredor?.marcos?.map(m=>m.id)??[],
    marcosDistantes:(corredor?.marcosDistantes??[]).map(m=>({id:m.id,label:m.label,
      distanciaM:p?Math.hypot(m.x-p[0],m.z-p[1]):null,
      dentroBounds:Boolean(corredor?.bounds&&m.x>=corredor.bounds.minX&&m.x<=corredor.bounds.maxX
        &&m.z>=corredor.bounds.minZ&&m.z<=corredor.bounds.maxZ)})),
    marcosFonte:corredor?.marcosFonte??null,marcosMotivo:corredor?.marcosMotivo??null,
    bounds:corredor?.bounds??null,
    jogador:p?{x:p[0],z:p[1],dentro,headingRad:finito(headingRad)?headingRad:null}:null};
}

export function desenharMinimapa(ctx,corredor,estado,largura,altura){
  if(!ctx||!corredor?.bounds)return false;
  ctx.clearRect(0,0,largura,altura);
  ctx.fillStyle='rgba(13,38,50,.92)';ctx.fillRect(0,0,largura,altura);
  const tracar=(pontos,cor,larguraLinha,tracejado=[])=>{
    ctx.beginPath();ctx.strokeStyle=cor;ctx.lineWidth=larguraLinha;ctx.setLineDash(tracejado);
    pontos.forEach(([x,z],i)=>{const q=projetar(corredor.bounds,x,z,largura,altura);
      if(q)i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y);});
    ctx.stroke();ctx.setLineDash([]);
  };
  for(const l of corredor.linhas)
    tracar(l.pontos,l.tipo==='travessia'?'#e5be57':'#9fc3d4',l.tipo==='travessia'?3:4,l.tipo==='travessia'?[4,3]:[]);
  ctx.font='10px system-ui,sans-serif';ctx.textAlign='center';
  for(const m of corredor.marcos){
    const q=projetar(corredor.bounds,m.x,m.z,largura,altura);if(!q)continue;
    ctx.beginPath();ctx.fillStyle=m.id==='spawn'?'#7fb069':'#e8f2f5';
    ctx.arc(q.x,q.y,m.id==='spawn'?4:3,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#e8f2f5';ctx.fillText(m.label,q.x,Math.max(10,q.y-7));
  }
  // Marcos distantes: losango violeta preso na borda (projetar ja
  // limita ao retangulo) + rotulo com distancia ao jogador quando
  // ha posicao; dentro dos bounds desenha no lugar real.
  for(const m of corredor.marcosDistantes??[]){
    const q=projetar(corredor.bounds,m.x,m.z,largura,altura);if(!q)continue;
    ctx.save();ctx.translate(q.x,q.y);ctx.rotate(Math.PI/4);
    ctx.fillStyle='#b388eb';ctx.fillRect(-4,-4,8,8);
    ctx.strokeStyle='#fff';ctx.lineWidth=1;ctx.strokeRect(-4,-4,8,8);ctx.restore();
    const dist=estado?.jogador?Math.round(Math.hypot(m.x-estado.jogador.x,m.z-estado.jogador.z)):null;
    ctx.fillStyle='#e6dcf5';
    ctx.fillText(dist===null?m.label:`${m.label} ${dist}m`,
      Math.max(34,Math.min(largura-34,q.x)),Math.min(altura-4,q.y+14));
  }
  // Norte declarado: sem bussola fingida, so a orientacao da planta.
  ctx.fillStyle='#e5be57';ctx.textAlign='right';ctx.fillText('N ↑',largura-8,14);
  const j=estado?.jogador;
  if(j){
    const q=projetar(corredor.bounds,j.x,j.z,largura,altura);
    if(q){
      const a=finito(j.headingRad)?j.headingRad:0;
      ctx.save();ctx.translate(q.x,q.y);ctx.rotate(a);
      ctx.beginPath();ctx.moveTo(0,-8);ctx.lineTo(5,6);ctx.lineTo(0,3);ctx.lineTo(-5,6);ctx.closePath();
      ctx.fillStyle=j.dentro?'#e4572e':'#e5be57';ctx.fill();
      ctx.strokeStyle='#fff';ctx.lineWidth=1.5;ctx.stroke();ctx.restore();
    }
  }
  return true;
}

export function criarMinimapaCorredor(el,{config,rede=null,marcosDoc=null}={}){
  const corredor=extrairCorredor(config,rede,marcosDoc);
  let visivel=true,ultimo=estadoMinimapa(corredor,{visivel});
  const canvas=el?.querySelector?.('canvas')??null;
  const rotulo=el?.querySelector?.('[data-minimapa-rotulo]')??null;
  function update({jogador=null,headingRad=null}={}){
    ultimo=estadoMinimapa(corredor,{jogador,headingRad,visivel});
    if(el){
      el.hidden=!visivel||!ultimo.enabled;
      el.dataset.dentro=ultimo.jogador?String(ultimo.jogador.dentro):'sem-jogador';
      el.dataset.fonte=ultimo.fonte??'sem-dado';
      el.dataset.marcosDistantes=ultimo.marcosDistantes.map(m=>m.id).join(',')||'nenhum';
      const texto=ultimo.jogador
        ?`Minimapa do corredor · jogador ${ultimo.jogador.x.toFixed(0)}, ${ultimo.jogador.z.toFixed(0)} · ${ultimo.jogador.dentro?'dentro do circuito':'fora do circuito (marcador na borda)'}`
        :'Minimapa do corredor · sem posição do jogador';
      el.setAttribute?.('aria-label',texto);
      if(rotulo)rotulo.textContent=texto;
    }
    if(canvas&&visivel&&ultimo.enabled){
      const dpr=Math.min(2,globalThis.devicePixelRatio||1);
      const largura=canvas.clientWidth||180,altura=canvas.clientHeight||180;
      if(canvas.width!==Math.round(largura*dpr)){canvas.width=Math.round(largura*dpr);canvas.height=Math.round(altura*dpr);}
      const ctx=canvas.getContext?.('2d');
      if(ctx){ctx.setTransform(dpr,0,0,dpr,0,0);desenharMinimapa(ctx,corredor,ultimo,largura,altura);}
    }
    return ultimo;
  }
  return {corredor,update,
    setVisible(v){visivel=Boolean(v);return update({jogador:ultimo.jogador?[ultimo.jogador.x,0,ultimo.jogador.z]:null,headingRad:ultimo.jogador?.headingRad});},
    toggle(){return this.setVisible(!visivel);},
    snapshot:()=>ultimo};
}
