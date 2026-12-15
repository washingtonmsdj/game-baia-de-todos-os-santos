// Minimapa: com a rede autoral inteira carregada (?ruas=1 fonte rede),
// desenha a area do jogo toda a partir dos vertices reais da pista;
// sem ela, o circuito do corredor do slice (Chile / Ajuda / Vassouras).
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

// Pontos da rede autoral p/ o minimapa: vertices da pista (carriageway/
// intersection) deduplicados em grade de 14 m — dado real, sem linha
// inventada; bounds da rede inteira substituem os do circuito.
export function extrairRedeAutoral(doc){
  const celulas=new Map();let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  const chaveCelula=(x,z)=>(Math.round(x/14)+512)+(Math.round(z/14)+512)*1024;
  const malhas=(doc?.meshes??[]).filter(m=>m.layer==='visual'
    &&['carriageway','intersection'].includes(m.role));
  for(const m of malhas){
    const p=m.positions;
    for(let i=0;i+2<p.length;i+=3){
      const x=p[i],z=p[i+2];
      if(x<minX)minX=x;if(x>maxX)maxX=x;if(z<minZ)minZ=z;if(z>maxZ)maxZ=z;
      const k=chaveCelula(x,z);
      if(!celulas.has(k))celulas.set(k,[x,z]);
    }
  }
  // Segmentos da rede p/ desenhar LINHAS no zoom perto: conectividade
  // real das arestas dos triangulos da pista entre celulas vizinhas de
  // 14 m (sem ligar pontos que a malha nao liga; aresta longa >30 m e
  // salto de dado, nao rua, e fica fora).
  const segVistos=new Set();let segmentosRede=[];
  for(const m of malhas){
    const p=m.positions,idx=m.indices??[];
    for(let i=0;i+2<idx.length;i+=3){
      const vs=[idx[i],idx[i+1],idx[i+2]];
      for(let e=0;e<3;e++){
        const a=vs[e]*3,b=vs[(e+1)%3]*3;
        const ka=chaveCelula(p[a],p[a+2]),kb=chaveCelula(p[b],p[b+2]);
        if(ka===kb)continue;
        const k=ka<kb?ka*1048576+kb:kb*1048576+ka;
        if(segVistos.has(k))continue;
        segVistos.add(k);
        const pa=celulas.get(ka),pb=celulas.get(kb);
        if(pa&&pb&&Math.hypot(pb[0]-pa[0],pb[1]-pa[1])<=30)segmentosRede.push([pa,pb]);
      }
    }
  }
  if(segmentosRede.length>6000)segmentosRede=segmentosRede
    .filter((_,i)=>i%Math.ceil(segmentosRede.length/6000)===0);
  // Vias p/ nome da rua atual: centerlines das lanes do pacote autoral
  // (road_network.lanes, osm_way_id real), simplificadas a cada ~6 m.
  // O NOME nao vem no pacote: vem do mapa ruas-nomes.json (join por
  // osm_way_id com o road_graph candidato, gerado por
  // scripts/gerar-ruas-nomes.mjs). Via sem nome no dado = sem nome na
  // tela, declarado — nunca nome inventado.
  const vias=[];
  for(const lane of doc?.road_network?.lanes??[]){
    const pts=[];
    for(const p of lane.points??[]){
      const q=xz(p);if(!q)continue;
      const ult=pts[pts.length-1];
      if(!ult||Math.hypot(q[0]-ult[0],q[1]-ult[1])>=6)pts.push(q);
    }
    const fim=xz((lane.points??[])[(lane.points??[]).length-1]);
    if(fim&&pts.length&&Math.hypot(fim[0]-pts[pts.length-1][0],fim[1]-pts[pts.length-1][1])>0.5)pts.push(fim);
    if(pts.length>1&&lane.osm_way_id!=null)vias.push({wayId:String(lane.osm_way_id),pontos:pts});
  }
  let pontosRede=[...celulas.values()];
  if(pontosRede.length>4000)pontosRede=pontosRede.filter((_,i)=>i%Math.ceil(pontosRede.length/4000)===0);
  if(pontosRede.length<50)return{pontosRede:[],segmentosRede:[],vias:[],boundsRede:null};
  return{pontosRede,segmentosRede,vias,boundsRede:{minX:minX-8,maxX:maxX+8,minZ:minZ-8,maxZ:maxZ+8}};
}

const distPontoSegmento=(px,pz,ax,az,bx,bz)=>{
  const dx=bx-ax,dz=bz-az,den=dx*dx+dz*dz;
  const t=den?Math.max(0,Math.min(1,((px-ax)*dx+(pz-az)*dz)/den)):0;
  return Math.hypot(px-(ax+dx*t),pz-(az+dz*t));};
// Rua atual = via autoral mais proxima com nome no mapa candidato.
// Se a via mais proxima nao tem nome e esta bem mais perto que a
// nomeada (>6 m de vantagem), o honesto e "via sem nome no dado",
// nao pegar o nome da rua do lado. Longe de qualquer via = fora da
// rede. Sem mapa carregado = motivo declarado, sem nome fingido.
export function ruaMaisProxima(vias,nomes,x,z,raioMax=32){
  if(!vias?.length||!finito(x)||!finito(z))return{nome:null,motivo:'sem-vias-no-dado'};
  if(!nomes)return{nome:null,motivo:'nomes-carregando'};
  let perto=null,pertoNomeada=null;
  for(const via of vias){
    const nome=nomes[via.wayId]??null;
    for(let i=0;i+1<via.pontos.length;i++){
      const a=via.pontos[i],b=via.pontos[i+1];
      if(Math.min(a[0],b[0])-x>raioMax||x-Math.max(a[0],b[0])>raioMax
        ||Math.min(a[1],b[1])-z>raioMax||z-Math.max(a[1],b[1])>raioMax)continue;
      const d=distPontoSegmento(x,z,a[0],a[1],b[0],b[1]);
      if(!perto||d<perto.distanciaM)perto={wayId:via.wayId,nome,distanciaM:d};
      if(nome&&(!pertoNomeada||d<pertoNomeada.distanciaM))
        pertoNomeada={wayId:via.wayId,nome,distanciaM:d};
    }
  }
  if(!perto||perto.distanciaM>raioMax)return{nome:null,motivo:'longe-da-rede',
    distanciaM:perto?Math.round(perto.distanciaM*10)/10:null};
  if(pertoNomeada&&pertoNomeada.distanciaM<=raioMax
    &&(perto.nome||perto.distanciaM>=pertoNomeada.distanciaM-6))
    return{nome:pertoNomeada.nome,wayId:pertoNomeada.wayId,
      distanciaM:Math.round(pertoNomeada.distanciaM*10)/10,fonte:'road-graph-candidato'};
  return{nome:null,motivo:'via-sem-nome-no-dado',wayId:perto.wayId,
    distanciaM:Math.round(perto.distanciaM*10)/10};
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

// Janela de zoom 'perto': quadrado de `tamanho` m centrado no jogador,
// preso dentro dos bounds da rede (na borda da area a janela encosta,
// nao mostra vazio fora do dado). Bounds menores que a janela voltam
// inteiros (corredor nao precisa de zoom).
export function janelaZoom(bounds,x,z,tamanho=280){
  if(!bounds||!finito(x)||!finito(z)||!finito(tamanho)||tamanho<=0)return bounds??null;
  const larg=bounds.maxX-bounds.minX,alt=bounds.maxZ-bounds.minZ;
  if(larg<=tamanho&&alt<=tamanho)return bounds;
  const clampCentro=(c,min,max)=>max-min<=tamanho?(min+max)/2
    :Math.max(min+tamanho/2,Math.min(max-tamanho/2,c));
  const cx=clampCentro(x,bounds.minX,bounds.maxX),cz=clampCentro(z,bounds.minZ,bounds.maxZ);
  return {minX:cx-tamanho/2,maxX:cx+tamanho/2,minZ:cz-tamanho/2,maxZ:cz+tamanho/2};
}

// headingRad: 0 = norte (-Z), positivo girando para leste (+X),
// como atan2(dir.x,-dir.z) da camera no main.
export function estadoMinimapa(corredor,{jogador=null,headingRad=null,visivel=true,modoZoom='geral',janelaM=280,objetivo=null}={}){
  const p=xz(jogador);
  const zoom=modoZoom==='perto'?'perto':'geral';
  const boundsVisao=zoom==='perto'&&p&&corredor?.bounds
    ?janelaZoom(corredor.bounds,p[0],p[1],janelaM):(corredor?.bounds??null);
  const dentro=Boolean(p&&corredor?.bounds&&p[0]>=corredor.bounds.minX&&p[0]<=corredor.bounds.maxX
    &&p[1]>=corredor.bounds.minZ&&p[1]<=corredor.bounds.maxZ);
  // Objetivo atual (etapa do tutorial com x/z do dado): na vista vira
  // anel no lugar real; fora da janela do perto vira seta de borda
  // declarada com distancia — nunca marcador fingindo posicao.
  const obj=objetivo&&finito(objetivo.x)&&finito(objetivo.z)?{
    x:objetivo.x,z:objetivo.z,label:objetivo.label??'Objetivo',
    distanciaM:p?Math.hypot(objetivo.x-p[0],objetivo.z-p[1]):null,
    naVista:Boolean(boundsVisao&&objetivo.x>=boundsVisao.minX&&objetivo.x<=boundsVisao.maxX
      &&objetivo.z>=boundsVisao.minZ&&objetivo.z<=boundsVisao.maxZ)}:null;
  return {enabled:Boolean(corredor?.bounds),visible:Boolean(visivel),
    fonte:corredor?.fonte??null,status:corredor?.status??null,
    escopo:corredor?.escopo??'corredor',pontosRede:corredor?.pontosRede?.length??0,
    segmentosRede:corredor?.segmentosRede?.length??0,objetivo:obj,
    ruaAtual:p?ruaMaisProxima(corredor?.vias,corredor?.nomesRuas,p[0],p[1]):null,
    ruaFonte:corredor?.ruaFonte??null,
    linhas:corredor?.linhas?.length??0,marcos:corredor?.marcos?.map(m=>m.id)??[],
    marcosDistantes:(corredor?.marcosDistantes??[]).map(m=>({id:m.id,label:m.label,
      distanciaM:p?Math.hypot(m.x-p[0],m.z-p[1]):null,
      dentroBounds:Boolean(corredor?.bounds&&m.x>=corredor.bounds.minX&&m.x<=corredor.bounds.maxX
        &&m.z>=corredor.bounds.minZ&&m.z<=corredor.bounds.maxZ)})),
    marcosFonte:corredor?.marcosFonte??null,marcosMotivo:corredor?.marcosMotivo??null,
    modoZoom:zoom,janelaM,boundsVisao,
    bounds:corredor?.bounds??null,
    jogador:p?{x:p[0],z:p[1],dentro,headingRad:finito(headingRad)?headingRad:null}:null};
}

export function desenharMinimapa(ctx,corredor,estado,largura,altura){
  if(!ctx||!corredor?.bounds)return false;
  const vista=estado?.boundsVisao??corredor.bounds;
  const perto=estado?.modoZoom==='perto'&&vista!==corredor.bounds;
  const foraVista=(x,z)=>perto&&(x<vista.minX||x>vista.maxX||z<vista.minZ||z>vista.maxZ);
  ctx.clearRect(0,0,largura,altura);
  ctx.fillStyle='rgba(13,38,50,.92)';ctx.fillRect(0,0,largura,altura);
  const tracar=(pontos,cor,larguraLinha,tracejado=[])=>{
    ctx.beginPath();ctx.strokeStyle=cor;ctx.lineWidth=larguraLinha;ctx.setLineDash(tracejado);
    pontos.forEach(([x,z],i)=>{const q=projetar(vista,x,z,largura,altura);
      if(q)i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y);});
    ctx.stroke();ctx.setLineDash([]);
  };
  if(perto&&corredor.segmentosRede?.length){
    // Perto: ruas como linhas (conectividade real da malha da pista).
    ctx.beginPath();ctx.strokeStyle='rgba(159,195,212,.85)';
    ctx.lineWidth=3;ctx.lineCap='round';
    for(const [a,b] of corredor.segmentosRede){
      if(foraVista(a[0],a[1])&&foraVista(b[0],b[1]))continue;
      const qa=projetar(vista,a[0],a[1],largura,altura);
      const qb=projetar(vista,b[0],b[1],largura,altura);
      if(qa&&qb){ctx.moveTo(qa.x,qa.y);ctx.lineTo(qb.x,qb.y);}
    }
    ctx.stroke();
  }else{
    ctx.fillStyle='rgba(127,182,201,.75)';
    for(const [x,z] of corredor.pontosRede??[]){
      if(foraVista(x,z))continue;
      const q=projetar(vista,x,z,largura,altura);
      if(q)ctx.fillRect(q.x-1,q.y-1,2,2);
    }
  }
  for(const l of corredor.linhas){
    if(perto&&l.pontos.every(([x,z])=>foraVista(x,z)))continue;
    tracar(l.pontos,l.tipo==='travessia'?'#e5be57':'#9fc3d4',l.tipo==='travessia'?3:4,l.tipo==='travessia'?[4,3]:[]);
  }
  ctx.font='10px system-ui,sans-serif';ctx.textAlign='center';
  // Rotulos sem sobreposicao: caixa ocupada nao recebe outro rotulo
  // (marco distante desenhado depois pode ceder; ponto/losango ficam).
  const caixas=[];
  const rotular=(texto,x,y)=>{
    const meia=Math.min(largura/2-2,texto.length*2.9+3);
    const rx=Math.max(meia,Math.min(largura-meia,x));
    // Colidiu: tenta deslocar em y antes de ceder (marco distante
    // nao pode perder o rotulo so porque o circuito rotulou antes).
    for(const dy of [0,-12,12,-24,24]){
      const ry=Math.max(10,Math.min(altura-3,y+dy));
      if(caixas.some(c=>Math.abs(c.x-rx)<c.meia+meia&&Math.abs(c.y-ry)<11))continue;
      caixas.push({x:rx,y:ry,meia});ctx.fillText(texto,rx,ry);return;
    }};
  for(const m of corredor.marcos){
    if(foraVista(m.x,m.z))continue;
    const q=projetar(vista,m.x,m.z,largura,altura);if(!q)continue;
    ctx.beginPath();ctx.fillStyle=m.id==='spawn'?'#7fb069':'#e8f2f5';
    ctx.arc(q.x,q.y,m.id==='spawn'?4:3,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#e8f2f5';rotular(m.label,q.x,q.y-7);
  }
  // Marcos distantes: losango violeta preso na borda (projetar ja
  // limita ao retangulo) + rotulo com distancia ao jogador quando
  // ha posicao; dentro dos bounds desenha no lugar real.
  for(const m of corredor.marcosDistantes??[]){
    if(foraVista(m.x,m.z))continue;
    const q=projetar(vista,m.x,m.z,largura,altura);if(!q)continue;
    ctx.save();ctx.translate(q.x,q.y);ctx.rotate(Math.PI/4);
    ctx.fillStyle='#b388eb';ctx.fillRect(-4,-4,8,8);
    ctx.strokeStyle='#fff';ctx.lineWidth=1;ctx.strokeRect(-4,-4,8,8);ctx.restore();
    const dist=estado?.jogador?Math.round(Math.hypot(m.x-estado.jogador.x,m.z-estado.jogador.z)):null;
    ctx.fillStyle='#e6dcf5';
    rotular(dist===null?m.label:`${m.label} ${dist}m`,q.x,q.y+14);
  }
  // Objetivo: anel dourado no lugar real quando esta na vista; fora
  // da janela, seta dourada na borda apontando o rumo + distancia.
  const obj=estado?.objetivo;
  if(obj){
    const q=projetar(vista,obj.x,obj.z,largura,altura);
    const distTxt=obj.distanciaM===null?'':` ${Math.round(obj.distanciaM)}m`;
    if(q&&obj.naVista){
      ctx.beginPath();ctx.strokeStyle='#ffd166';ctx.lineWidth=2;
      ctx.arc(q.x,q.y,7,0,Math.PI*2);ctx.stroke();
      ctx.beginPath();ctx.fillStyle='#ffd166';ctx.arc(q.x,q.y,2.5,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#ffd166';rotular(`${obj.label}${distTxt}`,q.x,q.y-11);
    }else if(q){
      const j0=estado?.jogador;
      const ang=j0?Math.atan2(obj.z-j0.z,obj.x-j0.x)
        :Math.atan2(q.y-altura/2,q.x-largura/2);
      ctx.save();ctx.translate(q.x,q.y);ctx.rotate(ang);
      ctx.beginPath();ctx.moveTo(9,0);ctx.lineTo(-5,-6);ctx.lineTo(-2,0);
      ctx.lineTo(-5,6);ctx.closePath();
      ctx.fillStyle='#ffd166';ctx.fill();
      ctx.strokeStyle='#7a4d00';ctx.lineWidth=1;ctx.stroke();ctx.restore();
      ctx.fillStyle='#ffd166';rotular(`${obj.label}${distTxt}`,q.x,q.y+16);
    }
  }
  // Norte declarado: sem bussola fingida, so a orientacao da planta.
  ctx.fillStyle='#e5be57';ctx.textAlign='right';ctx.fillText('N ↑',largura-8,14);
  if(perto){ctx.textAlign='left';ctx.fillText(`${estado.janelaM??280}m`,8,altura-8);}
  const j=estado?.jogador;
  if(j){
    const q=projetar(vista,j.x,j.z,largura,altura);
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

export function criarMinimapaCorredor(el,{config,rede=null,marcosDoc=null,authoredDoc=null,
    nomesRuas=null,fetchFn=null,urlNomes='/data/ruas-nomes.json'}={}){
  let corredor=extrairCorredor(config,rede,marcosDoc);
  const redeAutoral=authoredDoc?extrairRedeAutoral(authoredDoc):null;
  if(redeAutoral?.boundsRede)corredor={...corredor,pontosRede:redeAutoral.pontosRede,
    segmentosRede:redeAutoral.segmentosRede??[],vias:redeAutoral.vias??[],
    bounds:redeAutoral.boundsRede,escopo:'rede-inteira',fonte:'rede-autoral'};
  corredor.nomesRuas=nomesRuas?.nomes??nomesRuas??null;
  corredor.ruaFonte=corredor.nomesRuas?'mapa-injetado'
    :(corredor.vias?.length?'carregando':'sem-vias');
  const titulo=el?.querySelector?.('.minimapa-titulo')??null;
  let visivel=true,modoZoom='geral',ruaTitulo=null;
  const escapar=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const atualizarTitulo=()=>{if(!titulo)return;
    const base=corredor.escopo==='rede-inteira'?'Rede inteira':'Corredor Chile · Ajuda · Vassouras';
    titulo.innerHTML=modoZoom==='perto'
      ?(ruaTitulo?`Perto · ${escapar(ruaTitulo)} <span>M esconde</span>`
        :`${base} · perto de você <span>M esconde</span>`)
      :`${base} · área do jogo <span>M aproxima</span>`;};
  atualizarTitulo();
  let ultimo=estadoMinimapa(corredor,{visivel,modoZoom}),ultimoObjetivo=null,ultimaRua=null;
  // Mapa de nomes (pequeno, candidato) carrega fora do caminho do boot:
  // ate chegar, ruaAtual declara 'nomes-carregando'; se falhar, o motivo
  // fica no snapshot/dataset e o minimapa segue sem nome fingido.
  const aplicarNomes=doc=>{
    corredor.nomesRuas=doc?.nomes??null;
    corredor.ruaFonte=corredor.nomesRuas
      ?`${doc.schema??'ruas-nomes'}:${doc.status??'candidate'}`:'mapa-vazio';
    update({jogador:ultimo.jogador?[ultimo.jogador.x,0,ultimo.jogador.z]:null,
      headingRad:ultimo.jogador?.headingRad});};
  if(!corredor.nomesRuas&&corredor.vias?.length){
    const buscar=fetchFn??(typeof fetch==='function'?fetch.bind(globalThis):null);
    if(buscar)buscar(urlNomes).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.json();})
      .then(aplicarNomes)
      .catch(e=>{corredor.ruaFonte='falhou:'+String(e?.message??e).slice(0,60);});
    else corredor.ruaFonte='sem-fetch';
  }
  const canvas=el?.querySelector?.('canvas')??null;
  const rotulo=el?.querySelector?.('[data-minimapa-rotulo]')??null;
  function update({jogador=null,headingRad=null,objetivo=undefined}={}){
    if(objetivo!==undefined)ultimoObjetivo=objetivo;
    ultimo=estadoMinimapa(corredor,{jogador,headingRad,visivel,modoZoom,objetivo:ultimoObjetivo});
    // Histerese do nome: em esquina nao troca de rua a cada update;
    // so troca se a nova estiver claramente mais perto ou a antiga
    // ficou longe. Nome some (sem nome/longe) sempre declara.
    if(ultimo.ruaAtual?.nome&&ultimaRua?.nome
      &&ultimo.ruaAtual.nome!==ultimaRua.nome
      &&ultimaRua.distanciaM<20
      &&ultimo.ruaAtual.distanciaM>ultimaRua.distanciaM-3)
      ultimo.ruaAtual=ultimaRua;
    ultimaRua=ultimo.ruaAtual?.nome?ultimo.ruaAtual:null;
    corredor.ruaAtual=ultimo.ruaAtual;
    if((ultimo.ruaAtual?.nome??null)!==ruaTitulo){
      ruaTitulo=ultimo.ruaAtual?.nome??null;atualizarTitulo();}
    if(el){
      el.hidden=!visivel||!ultimo.enabled;
      el.dataset.dentro=ultimo.jogador?String(ultimo.jogador.dentro):'sem-jogador';
      el.dataset.fonte=ultimo.fonte??'sem-dado';
      el.dataset.modoZoom=ultimo.modoZoom;
      el.dataset.objetivo=ultimo.objetivo
        ?(ultimo.objetivo.naVista?'na-vista':'seta-borda'):'sem-objetivo';
      el.dataset.marcosDistantes=ultimo.marcosDistantes.map(m=>m.id).join(',')||'nenhum';
      el.dataset.ruaAtual=ultimo.ruaAtual?.nome??'sem-nome';
      el.dataset.ruaMotivo=ultimo.ruaAtual?.motivo??'nomeada';
      const escopoTxt=ultimo.escopo==='rede-inteira'?'da rede inteira':'do corredor';
      const dentroTxt=ultimo.escopo==='rede-inteira'
        ?(ultimo.jogador?.dentro?'dentro da área do jogo':'fora da área do jogo (marcador na borda)')
        :(ultimo.jogador?.dentro?'dentro do circuito':'fora do circuito (marcador na borda)');
      const zoomTxt=ultimo.modoZoom==='perto'?` · zoom perto ${ultimo.janelaM}m seguindo o jogador`:' · vista geral';
      const ruaTxt=ultimo.ruaAtual?.nome
        ?` · rua atual ${ultimo.ruaAtual.nome} (nome candidato do dado)`
        :(ultimo.ruaAtual?` · sem nome de rua (${ultimo.ruaAtual.motivo})`:'');
      const objTxt=ultimo.objetivo
        ?` · objetivo ${ultimo.objetivo.label} a ${Math.round(ultimo.objetivo.distanciaM??0)}m${ultimo.objetivo.naVista?'':' (seta na borda)'}`:'';
      const texto=ultimo.jogador
        ?`Minimapa ${escopoTxt} · jogador ${ultimo.jogador.x.toFixed(0)}, ${ultimo.jogador.z.toFixed(0)} · ${dentroTxt}${ruaTxt}${zoomTxt}${objTxt}`
        :`Minimapa ${escopoTxt} · sem posição do jogador${zoomTxt}${objTxt}`;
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
  return {corredor,update,setNomesRuas:aplicarNomes,
    setVisible(v){visivel=Boolean(v);return update({jogador:ultimo.jogador?[ultimo.jogador.x,0,ultimo.jogador.z]:null,headingRad:ultimo.jogador?.headingRad});},
    // M cicla: vista geral -> perto (segue o jogador) -> oculto -> geral.
    toggle(){
      if(!visivel){visivel=true;modoZoom='geral';}
      else if(modoZoom==='geral')modoZoom='perto';
      else visivel=false;
      atualizarTitulo();
      return update({jogador:ultimo.jogador?[ultimo.jogador.x,0,ultimo.jogador.z]:null,
        headingRad:ultimo.jogador?.headingRad});
    },
    snapshot:()=>ultimo};
}
