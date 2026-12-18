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
import {mensagemDeErro} from './bootScreen.js';
const finito=v=>typeof v==='number'&&Number.isFinite(v);
// Teto de sanidade de coordenada (mesmo das redes viaria/pedonal):
// ponto finito absurdo (1e308) envenenava os bounds e colapsava o
// minimapa inteiro (escala ~0) e imprimia distancia "1e+308m".
export const COORD_MAX_M=50000;
export const pontoValido=(x,z)=>finito(x)&&finito(z)
  &&Math.abs(x)<=COORD_MAX_M&&Math.abs(z)<=COORD_MAX_M;
// Teto de sanidade do rumo (SSOT do HUD): a fonte real e atan2
// ([-pi,pi]); yaw acumulado legitimo fica ordens abaixo de 1e6 rad
// (~159 mil voltas). Acima disso a precisao do double ja apagou a
// direcao e heading*180/pi transborda p/ Infinity: a bussola
// anunciava rumo NaN com todos os marcos "a frente". Rumo absurdo
// e sem-rumo declarado, nunca direcao inventada do resto.
export const RUMO_MAX_RAD=1e6;
export const rumoValido=v=>finito(v)&&Math.abs(v)<=RUMO_MAX_RAD;
// Distancia exibivel no HUD (SSOT bussola/minimapa): negativa ou
// absurda e snapshot quebrado, nao "-5m"/"1e+308m" no rotulo. O
// teto fica ordens acima de qualquer reta entre pontos validos
// (~141 km) e de rota do corredor, so barra o impossivel.
export const DISTANCIA_MAX_M=1e6;
export const distanciaValida=v=>finito(v)&&v>=0&&v<=DISTANCIA_MAX_M;
// Bbox de marco (grupo do predio/quadra; real <=~109 m): gigante ou
// longe do centro fabricava chegada da missao em qualquer lugar
// (distancia a caixa = 0). Teto generoso de 500 m por lado e o
// centro do marco dentro da caixa, senao null declarado e a
// chegada volta ao raio em volta do centro.
export const BBOX_MARCO_MAX_M=500;
export const bboxMarcoValida=(b,x,z)=>Array.isArray(b)&&b.length===4
  &&pontoValido(b[0],b[2])&&pontoValido(b[1],b[3])
  &&b[0]<b[1]&&b[2]<b[3]
  &&b[1]-b[0]<=BBOX_MARCO_MAX_M&&b[3]-b[2]<=BBOX_MARCO_MAX_M
  &&pontoValido(x,z)&&x>=b[0]&&x<=b[1]&&z>=b[2]&&z<=b[3]?[...b]:null;
const xz=p=>Array.isArray(p)&&pontoValido(p[0],p[2])?[p[0],p[2]]:null;
// Dataset de painel (SSOT minimapa/bussola/objetivo/HUD runtime):
// so objeto de verdade recebe os campos do snapshot. Elemento
// fake/lab sem dataset ja degradava, mas dataset primitivo
// ('false'/1, truthy) passava no if e a atribuicao lancava
// TypeError no update inteiro; getter que lanca idem. Fora da
// regua e null declarado: o painel segue sem dataset, como o
// elemento sem dataset.
export const datasetDoPainel=el=>{
  try{const ds=el?.dataset;
    return ds&&typeof ds==='object'?ds:null;}catch{return null;}
};
// Elemento de painel (SSOT minimapa/bussola/objetivo/HUD runtime):
// so objeto de verdade recebe hidden/textContent/innerHTML. O
// elemento primitivo truthy ('false'/1, fake/lab) passava no
// if(el) e a atribuicao lancava TypeError no update inteiro —
// mesmo elo ja fechado p/ o dataset primitivo, um nivel acima;
// sub-elemento primitivo (canvas/rotulo/titulo/barra/linha da
// rua vindos do querySelector) idem, e 'style' in 'false' lancava
// ja na criacao. Fora da regua e null declarado: o painel segue
// sem DOM, snapshot/update nao mudam.
export const elementoDoPainel=el=>
  el&&(typeof el==='object'||typeof el==='function')?el:null;

const lista=v=>Array.isArray(v)?v:[];
// Identidade da via (SSOT extracao/nome/histerese/publicacao): so
// texto nao-vazio aparado ou numero finito (7 e '7' sao a mesma
// via OSM). Objeto/booleano/array coagidos na chave do mapa de
// nomes casavam com '[object Object]'/'true' e inventavam nome de
// rua; ' 7 ' nao casava com a chave '7' e a rua nomeada sumia.
// Fora da regua e null declarado: a geometria segue via sem nome,
// nunca nome por coercao.
const wayIdValido=v=>typeof v==='string'&&v.trim()?v.trim()
  :finito(v)?String(v):null;
// Mapa de nomes de rua (SSOT injecao/carga/consulta): so objeto
// nao-array e mapa wayId->nome. String/numero/array injetados
// viravam 'mapa-injetado', bloqueavam a carga do mapa real e o
// nome da rua nunca chegava (motivo 'nomes-carregando' eterno ou
// via sem nome com o mapa bom no fetch); array ainda casava
// wayId '0' com o indice. Fora da regua e null declarado.
const mapaNomesValido=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:null;
// Metadado do corredor (fonte/status/escopo/ruaFonte/marcosFonte/
// marcosMotivo) so vale texto nao-vazio aparado (SSOT minimapa/
// bussola, mesma regua de validarMarcos/resumoMarcos): objeto/
// numero/Symbol do dado ou de corredor montado fora da extracao
// ia cru p/ o snapshot que o main serializa e p/ o dataset do
// painel ("[object Object]", ou TypeError na conversao DOMString
// de null-proto/Symbol). Fora da regua e null declarado; escopo e
// vocabulario fechado, fora dele vale o padrao 'corredor'.
export const textoMetadado=v=>
  typeof v==='string'&&v.trim()?v.trim():null;
export const escopoDoCorredor=v=>
  textoMetadado(v)==='rede-inteira'?'rede-inteira':'corredor';
// Ponto ilegivel no meio da polilinha QUEBRA a linha em trechos:
// filtrar e ligar os vizinhos inventava segmento atravessando a
// lacuna do dado — rota desenhada onde nao ha rua e nome de rua
// com distancia 0 no meio da ponte inventada (mesma regra do
// desenho, que ja nao liga ponto invalido, e da coastline).
const trechosValidos=pontosBrutos=>{
  const trechos=[];let atual=[];
  for(const p of lista(pontosBrutos)){
    const q=xz(p);
    if(q)atual.push(q);
    else if(atual.length){trechos.push(atual);atual=[];}
  }
  if(atual.length)trechos.push(atual);
  return trechos.filter(t=>t.length>1);
};
export function extrairCorredor(config,rede=null,marcosDoc=null){
  const linhas=[],marcos=[];
  // Dado malformado (campo numero/string) degrada p/ vazio declarado,
  // nao derruba o boot do HUD com TypeError.
  // Id de no so vale texto nao-vazio aparado ou numero finito
  // (1, '1' e ' 1 ' sao o mesmo no OSM, mesma regua de
  // wayId/marco): sem id/booleano/objeto virava a chave
  // 'undefined'/'true'/'[object Object]' e aresta sem extremo
  // conectava nela; id com espacos nao casava com o extremo da
  // aresta e a rua sumia do mapa. Duplicado: primeiro valido
  // vence, como nos marcos — o ultimo deslocava a rua p/ a
  // posicao repetida e esticava os bounds do minimapa ate ela.
  const idNo=v=>typeof v==='string'&&v.trim()?v.trim()
    :finito(v)?String(v):null;
  const nos=new Map();
  for(const n of lista(rede?.nodes)){
    const id=idNo(n?.id),p=xz(n?.position);
    if(id!==null&&p&&!nos.has(id))nos.set(id,p);
  }
  for(const e of lista(rede?.edges)){
    const de=idNo(e?.from),para=idNo(e?.to);
    const a=de===null?null:nos.get(de),b=para===null?null:nos.get(para);
    if(a&&b)linhas.push({id:e.id??'rua',tipo:'rua',pontos:[a,b]});
  }
  if(!linhas.length){
    for(const r of lista(config?.routes))
      for(const pontos of trechosValidos(r?.points))
        linhas.push({id:r.id??'rota',tipo:'rota',pontos});
  }
  for(const c of lista(rede?.crossings))
    for(const pontos of trechosValidos(c?.points))
      linhas.push({id:c.id??'travessia',tipo:'travessia',pontos});
  const travessiaConfig=[xz(config?.crossing?.a),xz(config?.crossing?.b)].filter(Boolean);
  if(travessiaConfig.length===2&&!linhas.some(l=>l.tipo==='travessia'))
    linhas.push({id:config.crossing.id??'travessia',tipo:'travessia',pontos:travessiaConfig});
  const marco=(id,label,p)=>{const q=xz(p);if(q)marcos.push({id,label,x:q[0],z:q[1],
    y:Array.isArray(p)&&finito(p[1])?p[1]:null});};
  marco('spawn','Início',config?.spawn);
  // Primario malformado nao suprime o fallback valido: junction do
  // config objeto/absurda (nao-nula) vencia o ?? e a Juncao sumia
  // do HUD/missao mesmo com a da rede valida no dado. Precedencia
  // segue a do config quando ele e ponto valido.
  marco('juncao','Junção',xz(config?.junction)?config.junction:rede?.junction);
  // Grupo com varias cabecas: id unico por cabeca (sinal-main,
  // sinal-main-2) — id repetido duplicava marco na bussola e
  // tornava maisProximo ambiguo; a etapa segue achando o mais perto.
  const sinaisVistos=new Map();
  // Idem sinais: rede.signals malformado (string/numero) degradava
  // p/ lista vazia e suprimia os sinais validos do config — etapa
  // do sinal omitida com dado bom no outro lado. Lista da rede so
  // com cabecas ilegiveis (sem posicao valida nenhuma) idem: era
  // lista, entao vencia a fonte e nenhuma cabeca entrava. Lista
  // vazia segue autoritativa (sem ressuscitar config) e lista com
  // cabeca valida mantem a precedencia da rede.
  const sinaisRede=Array.isArray(rede?.signals)?rede.signals:null;
  const sinaisFonte=sinaisRede&&(sinaisRede.length===0
    ||sinaisRede.some(s=>xz(s?.position)))?sinaisRede:config?.signals;
  for(const s of lista(sinaisFonte)){
    // Grupo so vale texto nao-vazio aparado: objeto virava
    // id 'sinal-[object Object]' e rotulo idem no HUD; ' main '
    // e 'main' eram grupos distintos p/ o id unico por cabeca.
    const grupo=typeof s?.group==='string'&&s.group.trim()
      ?s.group.trim():'sem-grupo';
    const base=`sinal-${grupo}`;
    const n=(sinaisVistos.get(base)??0)+1;sinaisVistos.set(base,n);
    marco(n===1?base:`${base}-${n}`,
      grupo==='sem-grupo'?'Sinal':`Sinal ${grupo}`,s?.position);
  }
  // Marcos distantes validados (marcos.json): fora dos bounds de
  // proposito; id que colide com marco do circuito nao duplica.
  const idsCircuito=new Set(marcos.map(m=>m.id));
  // Praca Cairu fora dos marcos de NAVEGACAO ate validacao no terreno
  // (C6): centro de bbox ~109x101 m nao e destino; segue no dado
  // (marcos.json/marcosReais), so nao compete com o waypoint no HUD.
  // Id duplicado = mesmo marco repetido no dado: primeiro vence em
  // todo o HUD (minimapa desenhava dois, etapas liam o ultimo,
  // proxima missao o primeiro). Label so string nao-vazia.
  const idsDistantes=new Set();
  // loaded so vale booleano de verdade: 'false' coagido punha marco
  // distante no mapa, declarava a fonte e apagava o motivo.
  const marcosCarregados=marcosDoc?.loaded===true;
  // Id/label so valem texto nao-vazio aparado (mesma regua de
  // validarMarcos, que esta extracao nao pode presumir): id objeto/
  // numero entrava no snapshot/dataset, ' praca-cairu ' furava a
  // exclusao C6 acima e ' y '/'y' duplicavam o mesmo marco.
  const texto=v=>typeof v==='string'&&v.trim()?v.trim():null;
  const marcosDistantes=[];
  for(const m of lista(marcosCarregados?marcosDoc.marcos:[])){
    const id=texto(m?.id),label=texto(m?.label);
    if(!m||!pontoValido(m.x,m.z)||!id||!label
      ||idsCircuito.has(id)||id==='praca-cairu'
      ||idsDistantes.has(id))continue;
    idsDistantes.add(id);
    marcosDistantes.push({id,label,x:m.x,z:m.z,
      y:finito(m.y)&&Math.abs(m.y)<=COORD_MAX_M?m.y:null,
      source:texto(m.source),kind:texto(m.kind),
      bbox:bboxMarcoValida(m.bbox,m.x,m.z)});
  }
  // Bounds em laco, sem Math.min(...pontos): spread de rota/rede
  // grande (centenas de milhares de pontos na expansao da area)
  // estourava a pilha (RangeError) e derrubava a criacao do HUD
  // inteiro — minimapa/bussola/objetivo leem este corredor.
  let bounds=null;
  const incluir=(x,z)=>{
    if(!bounds)bounds={minX:x,maxX:x,minZ:z,maxZ:z};
    else{
      if(x<bounds.minX)bounds.minX=x;
      if(x>bounds.maxX)bounds.maxX=x;
      if(z<bounds.minZ)bounds.minZ=z;
      if(z>bounds.maxZ)bounds.maxZ=z;
    }};
  for(const l of linhas)for(const p of l.pontos)incluir(p[0],p[1]);
  for(const m of marcos)incluir(m.x,m.z);
  if(bounds){
    // Folga de 8 m para o marcador nao colar na borda do circuito.
    bounds.minX-=8;bounds.maxX+=8;bounds.minZ-=8;bounds.maxZ+=8;
  }
  // Status/fonte/motivo dos marcos na regua de metadado: primario
  // malformado (objeto/em branco) nao suprime o fallback valido,
  // como junction/sinais acima.
  return {linhas,marcos,marcosDistantes,bounds,
    status:textoMetadado(config?.status)??textoMetadado(rede?.status),
    fonte:linhas.some(l=>l.tipo==='rua')?'road-network':'rotas-do-slice',
    marcosFonte:marcosCarregados
      ?(textoMetadado(marcosDoc.sourceFile)??'marcos.json'):null,
    marcosMotivo:marcosDoc&&!marcosCarregados
      ?(textoMetadado(marcosDoc.motivo)??'marcos nao carregados'):null};
}

// Chave da celula de 14 m (SSOT dos dois ramos da extracao): texto,
// nao o numero (round(x/14)+512)+(round(z/14)+512)*1024 — esse so
// era unico com |x|,|z| < ~7,2 km; rede expandida alem disso (teto
// do HUD e 50 km) colidia celulas distantes: ponto real sumia do
// mapa e o segmento buscava a celula errada.
const chaveCelula=(x,z)=>`${Math.round(x/14)},${Math.round(z/14)}`;

// Simplificacao da centerline p/ nome da rua (SSOT dos dois ramos da
// extracao): pontos a cada ~6 m E o fim real da lane. O ramo
// streaming nao anexava o fim: lane terminando a <6 m do ultimo
// ponto simplificado encurtava a via e a distancia ao fim real
// saia ate ~6 m maior (nome/histerese errados no fim da rua).
const simplificarVia=pts=>{
  const simpl=[];
  for(const p of pts){
    const ult=simpl[simpl.length-1];
    if(!ult||Math.hypot(p[0]-ult[0],p[1]-ult[1])>=6)simpl.push(p);
  }
  const fim=pts[pts.length-1];
  if(fim&&simpl.length
    &&Math.hypot(fim[0]-simpl[simpl.length-1][0],
      fim[1]-simpl[simpl.length-1][1])>0.5)simpl.push(fim);
  return simpl;
};

// Pontos da rede autoral p/ o minimapa: vertices da pista (carriageway/
// intersection) deduplicados em grade de 14 m — dado real, sem linha
// inventada; bounds da rede inteira substituem os do circuito.
export function extrairRedeAutoral(doc){
  // Sob streaming as malhas visuais residentes são parciais; o mapa sai do
  // road_network do global residente (completo), nunca dos setores do
  // momento — minimapa parcial fingido é defeito declarado na prep-9.
  // ativo so vale booleano de verdade (mesma regua do authoredStreets):
  // 'false' coagido trocava a fonte p/ as lanes e, com lane curta,
  // esvaziava o mapa mesmo com as malhas completas no documento.
  if(doc?.streaming?.ativo===true&&lista(doc.road_network?.lanes).length){
    const celulas=new Map();let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    const segmentosRede=[];const vias=[];
    for(const lane of lista(doc.road_network.lanes)){
      const pts=lista(lane?.points).map(xz).filter(Boolean);
      for(const [x,z] of pts){
        if(x<minX)minX=x;if(x>maxX)maxX=x;if(z<minZ)minZ=z;if(z>maxZ)maxZ=z;
        const k=chaveCelula(x,z);if(!celulas.has(k))celulas.set(k,[x,z]);
      }
      // Segmentos/via por trecho: lacuna no dado nao vira rua.
      for(const trecho of trechosValidos(lane?.points)){
        for(let i=0;i+1<trecho.length;i++)segmentosRede.push([trecho[i],trecho[i+1]]);
        const simpl=simplificarVia(trecho);
        if(simpl.length>1)vias.push({wayId:wayIdValido(lane?.osm_way_id),pontos:simpl});
      }
    }
    let pontosRede=[...celulas.values()];
    if(pontosRede.length>4000)pontosRede=pontosRede.filter((_,i)=>i%Math.ceil(pontosRede.length/4000)===0);
    if(pontosRede.length<50)return{pontosRede:[],segmentosRede:[],vias:[],boundsRede:null,
      fonteRede:'road_network-global-residente',parcialStreaming:false};
    return{pontosRede,segmentosRede:segmentosRede.length>6000
      ?segmentosRede.filter((_,i)=>i%Math.ceil(segmentosRede.length/6000)===0):segmentosRede,
      vias,boundsRede:{minX:minX-8,maxX:maxX+8,minZ:minZ-8,maxZ:maxZ+8},
      fonteRede:'road_network-global-residente',parcialStreaming:false};
  }
  const celulas=new Map();let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  // Malha sem positions/indice valido e vertice NaN nao entram:
  // positions ausente derrubava a extracao e NaN virava ponto do mapa.
  const posicoes=m=>(Array.isArray(m?.positions)
    ||ArrayBuffer.isView(m?.positions))?m.positions:[];
  const malhas=lista(doc?.meshes).filter(m=>m?.layer==='visual'
    &&['carriageway','intersection'].includes(m.role));
  for(const m of malhas){
    const p=posicoes(m);
    for(let i=0;i+2<p.length;i+=3){
      const x=p[i],z=p[i+2];
      if(!pontoValido(x,z))continue;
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
    const p=posicoes(m);
    const idx=(Array.isArray(m.indices)||ArrayBuffer.isView(m.indices))
      ?m.indices:[];
    const nVertices=Math.floor(p.length/3);
    for(let i=0;i+2<idx.length;i+=3){
      const vs=[idx[i],idx[i+1],idx[i+2]];
      if(!vs.every(v=>Number.isInteger(v)&&v>=0&&v<nVertices))continue;
      for(let e=0;e<3;e++){
        const a=vs[e]*3,b=vs[(e+1)%3]*3;
        const ka=chaveCelula(p[a],p[a+2]),kb=chaveCelula(p[b],p[b+2]);
        if(ka===kb)continue;
        const k=ka<kb?`${ka}|${kb}`:`${kb}|${ka}`;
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
  for(const lane of lista(doc?.road_network?.lanes))
    for(const trecho of trechosValidos(lane?.points)){
      const pts=simplificarVia(trecho);
      if(pts.length>1)vias.push({wayId:wayIdValido(lane?.osm_way_id),pontos:pts});
    }
  let pontosRede=[...celulas.values()];
  if(pontosRede.length>4000)pontosRede=pontosRede.filter((_,i)=>i%Math.ceil(pontosRede.length/4000)===0);
  if(pontosRede.length<50)return{pontosRede:[],segmentosRede:[],vias:[],boundsRede:null,fonteRede:'malhas-visuais'};
  return{pontosRede,segmentosRede,vias,boundsRede:{minX:minX-8,maxX:maxX+8,minZ:minZ-8,maxZ:maxZ+8},fonteRede:'malhas-visuais'};
}

const distPontoSegmento=(px,pz,ax,az,bx,bz)=>{
  const dx=bx-ax,dz=bz-az,den=dx*dx+dz*dz;
  const t=den?Math.max(0,Math.min(1,((px-ax)*dx+(pz-az)*dz)/den)):0;
  return Math.hypot(px-(ax+dx*t),pz-(az+dz*t));};
// Formato unico da rua atual publicada no corredor compartilhado
// (minimapa publica; bussola/objetivo leem): nome so vale texto
// nao-vazio e, sem nome, o motivo declarado e texto nao-vazio.
// Rua montada fora de ruaMaisProxima (nome/motivo objeto, rua em
// string) virava "[object Object]" na linha da rua e "sem nome de
// rua (undefined)" no aria dos paineis irmaos. Invalida = null,
// quem le recalcula ou declara ausencia — nunca nome fingido.
export function ruaAtualValida(v){
  if(!v||typeof v!=='object'||Array.isArray(v))return null;
  const nome=typeof v.nome==='string'&&v.nome.trim()?v.nome.trim():null;
  const motivo=typeof v.motivo==='string'&&v.motivo.trim()?v.motivo.trim():null;
  if(!nome&&!motivo)return null;
  return {nome,motivo:nome?null:motivo,
    wayId:wayIdValido(v.wayId),
    distanciaM:finito(v.distanciaM)&&v.distanciaM>=0?v.distanciaM:null,
    fonte:typeof v.fonte==='string'&&v.fonte.trim()?v.fonte.trim():null};
}
// Rua atual = via autoral mais proxima com nome no mapa candidato.
// Se a via mais proxima nao tem nome e esta bem mais perto que a
// nomeada (>6 m de vantagem), o honesto e "via sem nome no dado",
// nao pegar o nome da rua do lado. Longe de qualquer via = fora da
// rede. Sem mapa carregado = motivo declarado, sem nome fingido.
export function ruaMaisProxima(vias,nomes,x,z,raioMax=32){
  if(!lista(vias).length||!pontoValido(x,z))return{nome:null,motivo:'sem-vias-no-dado'};
  if(!mapaNomesValido(nomes))return{nome:null,motivo:'nomes-carregando'};
  // Raio invalido nao desliga o limite (NaN fazia via a 1 km virar
  // "via sem nome" em vez de longe-da-rede): volta ao padrao.
  if(!finito(raioMax)||raioMax<=0)raioMax=32;
  let perto=null,pertoNomeada=null;
  for(const via of vias){
    if(!Array.isArray(via?.pontos))continue;
    // Nome do mapa candidato so vale como string nao-vazia: valor
    // corrompido (objeto/numero) virava "[object Object]" no HUD.
    // A chave tambem: wayId fora da regua nao consulta o mapa por
    // coercao; a via segue contando como sem nome na proximidade.
    const wayId=wayIdValido(via.wayId);
    const bruto=wayId===null?null:nomes[wayId];
    const nome=typeof bruto==='string'&&bruto.trim()?bruto.trim():null;
    for(let i=0;i+1<via.pontos.length;i++){
      const a=via.pontos[i],b=via.pontos[i+1];
      // Segmento com NaN envenenava 'perto' (comparacao com NaN e
      // falsa: a via real nunca tomava o lugar) e o HUD declarava
      // via sem nome com distancia NaN em cima da rua nomeada.
      // Finito absurdo idem: [1e308,0]->[-1e308,0] transborda o
      // produto interno e a distancia vira NaN. Mesmo teto SSOT
      // de coordenada do resto do HUD (pontoValido).
      if(!pontoValido(a?.[0],a?.[1])||!pontoValido(b?.[0],b?.[1]))continue;
      if(Math.min(a[0],b[0])-x>raioMax||x-Math.max(a[0],b[0])>raioMax
        ||Math.min(a[1],b[1])-z>raioMax||z-Math.max(a[1],b[1])>raioMax)continue;
      const d=distPontoSegmento(x,z,a[0],a[1],b[0],b[1]);
      if(!perto||d<perto.distanciaM)perto={wayId,nome,distanciaM:d};
      if(nome&&(!pertoNomeada||d<pertoNomeada.distanciaM))
        pertoNomeada={wayId,nome,distanciaM:d};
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

// Distancia atual a uma via pelo wayId (C4: a histerese da rua atual
// recalcula a distancia da rua segurada a cada update; guardar a
// distancia original congelava o nome errado para sempre).
export function distanciaDaVia(vias,wayId,x,z){
  // Mesma regua de identidade: String({}) casava via e alvo
  // malformados em '[object Object]' e a histerese segurava o
  // nome por uma via que nao e a rua publicada.
  const alvo=wayIdValido(wayId);
  if(!lista(vias).length||alvo===null||!pontoValido(x,z))return null;
  let menor=null;
  for(const via of vias){
    if(!Array.isArray(via?.pontos)||wayIdValido(via.wayId)!==alvo)continue;
    for(let i=0;i+1<via.pontos.length;i++){
      const a=via.pontos[i],b=via.pontos[i+1];
      // Mesmo teto de ruaMaisProxima: segmento absurdo devolvia
      // NaN (nao null) e a histerese comparava contra NaN.
      if(!pontoValido(a?.[0],a?.[1])||!pontoValido(b?.[0],b?.[1]))continue;
      const d=distPontoSegmento(x,z,a[0],a[1],b[0],b[1]);
      if(menor===null||d<menor)menor=d;
    }
  }
  return menor===null?null:Math.round(menor*10)/10;
}

// Recorte de segmento contra a janela de vista (Liang-Barsky, C3):
// sem ele, projetar() limitava cada ponto ao canvas e o traco ligava
// pontos limitados de bordas opostas — rota falsa pelo quarteirao/
// escarpa no zoom perto. Devolve [a,b] recortados ou null (fora).
export function recortarSegmento(a,b,vista){
  if(!vista)return [a,b];
  const dx=b[0]-a[0],dz=b[1]-a[1];
  let t0=0,t1=1;
  const lados=[[-dx,a[0]-vista.minX],[dx,vista.maxX-a[0]],
    [-dz,a[1]-vista.minZ],[dz,vista.maxZ-a[1]]];
  for(const [p,q] of lados){
    if(p===0){if(q<0)return null;continue;}
    const r=q/p;
    if(p<0){if(r>t1)return null;if(r>t0)t0=r;}
    else{if(r<t0)return null;if(r<t1)t1=r;}
  }
  return [[a[0]+dx*t0,a[1]+dz*t0],[a[0]+dx*t1,a[1]+dz*t1]];
}

const boundsValidos=b=>b&&pontoValido(b.minX,b.minZ)
  &&pontoValido(b.maxX,b.maxZ)&&b.maxX>=b.minX&&b.maxZ>=b.minZ;
export function projetar(bounds,x,z,largura,altura,pad=10){
  if(!boundsValidos(bounds)||!finito(x)||!finito(z)
    ||!finito(largura)||!finito(altura)||largura<=0||altura<=0)return null;
  // Pad maior que o canvas invertia a escala e prendia o marcador
  // fora da area util: limita a metade da menor dimensao.
  pad=finito(pad)&&pad>=0?Math.min(pad,largura/2,altura/2):10;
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
  if(!boundsValidos(bounds))return null;
  if(!finito(x)||!finito(z)||!finito(tamanho)||tamanho<=0)return bounds;
  const larg=bounds.maxX-bounds.minX,alt=bounds.maxZ-bounds.minZ;
  if(larg<=tamanho&&alt<=tamanho)return bounds;
  // Eixo menor que a janela usa os bounds inteiros naquele eixo:
  // centrar o quadrado nele estendia a vista p/ fora do dado
  // (bounds 100x1000 viravam janela -90..190 em X) e objetivo fora
  // da area entrava "na vista" no vazio, em vez de seta de borda.
  const eixo=(c,min,max)=>{
    if(max-min<=tamanho)return [min,max];
    const centro=Math.max(min+tamanho/2,Math.min(max-tamanho/2,c));
    return [centro-tamanho/2,centro+tamanho/2];};
  const [minX,maxX]=eixo(x,bounds.minX,bounds.maxX);
  const [minZ,maxZ]=eixo(z,bounds.minZ,bounds.maxZ);
  return {minX,maxX,minZ,maxZ};
}

// Identidade dos marcos na leitura do corredor (estado/desenho):
// corredor montado fora de extrairCorredor nao pode furar a regua
// que a extracao ja aplica — id objeto virava "[object Object]" no
// snapshot/dataset, ' y '/'y' duplicavam o mesmo marco e
// ' praca-cairu ' furava a exclusao C6 dos marcos de navegacao.
// Id/label so valem texto nao-vazio aparado; duplicado e colisao
// com o circuito: primeiro vence, como na extracao.
const textoMarco=v=>typeof v==='string'&&v.trim()?v.trim():null;
const marcosCircuitoValidos=corredor=>{
  const vistos=new Set(),validos=[];
  for(const m of lista(corredor?.marcos)){
    const id=textoMarco(m?.id);
    if(!id||!pontoValido(m.x,m.z)||vistos.has(id))continue;
    vistos.add(id);
    validos.push({...m,id,label:textoMarco(m.label)??id});
  }
  return validos;
};
const marcosDistantesValidos=corredor=>{
  const idsCircuito=new Set(marcosCircuitoValidos(corredor).map(m=>m.id));
  const vistos=new Set(),validos=[];
  for(const m of lista(corredor?.marcosDistantes)){
    const id=textoMarco(m?.id),label=textoMarco(m?.label);
    if(!id||!label||!pontoValido(m.x,m.z)||id==='praca-cairu'
      ||idsCircuito.has(id)||vistos.has(id))continue;
    vistos.add(id);
    validos.push({...m,id,label});
  }
  return validos;
};

// headingRad: 0 = norte (-Z), positivo girando para leste (+X),
// como atan2(dir.x,-dir.z) da camera no main.
export function estadoMinimapa(corredor,opcoes={}){
  // Opcoes null/malformadas degradam p/ padrao, nao derrubam o HUD
  // (mesma regra do update(null) do objetivo).
  const {jogador=null,headingRad=null,visivel=true,modoZoom='geral',
    janelaM: janelaBruta=280,objetivo=null}=opcoes??{};
  let janelaM=janelaBruta;
  const p=xz(jogador);
  const zoom=modoZoom==='perto'?'perto':'geral';
  // Bounds invertidos/NaN nao habilitam mapa fingido; janela invalida
  // volta ao padrao (snapshot nao anuncia "NaNm"). Finita absurda
  // (1e308) idem: passava no >0, a vista virava os bounds inteiros
  // e o aria anunciava "zoom perto 1e+308m seguindo o jogador"
  // enquanto o desenho ja declarava 280m (distanciaValida) — mesma
  // regua SSOT do desenho, estado e rotulo nao divergem.
  const bounds=boundsValidos(corredor?.bounds)?corredor.bounds:null;
  if(!distanciaValida(janelaM)||janelaM<=0)janelaM=280;
  const boundsVisao=zoom==='perto'&&p&&bounds
    ?janelaZoom(bounds,p[0],p[1],janelaM):bounds;
  const dentro=Boolean(p&&bounds&&p[0]>=bounds.minX&&p[0]<=bounds.maxX
    &&p[1]>=bounds.minZ&&p[1]<=bounds.maxZ);
  // Objetivo atual (etapa do tutorial com x/z do dado): na vista vira
  // anel no lugar real; fora da janela do perto vira seta de borda
  // declarada com distancia — nunca marcador fingindo posicao.
  // Rota com waypoint ilegivel nao e filtrada ligando os vizinhos:
  // a soma/desenho atravessaria a lacuna fingindo caminho andavel.
  // Rota so vale integra; quebrada cai p/ linha-reta declarada.
  // Conferencia por indice: every()/map() pulam buraco de array
  // esparso, a rota aprovava com waypoint faltando e a soma da
  // distancia lancava TypeError em vez de cair p/ linha-reta.
  const rotaBruta=objetivo&&Array.isArray(objetivo.rotaRestante)
    &&objetivo.rotaRestante.length?objetivo.rotaRestante:null;
  let rotaRestante=rotaBruta?[]:null;
  if(rotaBruta){
    for(let i=0;i<rotaBruta.length;i++){
      const q=rotaBruta[i];
      if(!Array.isArray(q)||!pontoValido(q[0],q[1])){rotaRestante=null;break;}
      rotaRestante.push([q[0],q[1]]);
    }
  }
  // Distancia de rota (jogador -> waypoint -> ... -> destino), a
  // mesma soma que o painel do objetivo anuncia (C5): rotulo/aria do
  // minimapa nao podem mostrar a reta ao waypoint como se fosse o
  // caminho andavel. distanciaM segue sendo a reta ao waypoint.
  let distanciaRotaM=null;
  if(p&&rotaRestante?.length){
    distanciaRotaM=Math.hypot(rotaRestante[0][0]-p[0],rotaRestante[0][1]-p[1]);
    for(let i=0;i+1<rotaRestante.length;i++){
      distanciaRotaM+=Math.hypot(rotaRestante[i+1][0]-rotaRestante[i][0],
        rotaRestante[i+1][1]-rotaRestante[i][1]);
      // Rota zig-zag longa soma acima do teto exibivel do HUD
      // (distanciaValida, a regua do desenho): o estado/aria
      // anunciavam "a 1999950000m de rota" enquanto o desenho ja
      // omitia a distancia de rota e caia na reta. Acima do teto
      // nao e distancia de rota declaravel: null e o tipo volta
      // a linha-reta, como rota quebrada. Parar a soma no teto
      // tambem nao varre rota gigante a cada update.
      if(distanciaRotaM>DISTANCIA_MAX_M){distanciaRotaM=null;break;}
    }
    if(distanciaRotaM!==null&&!distanciaValida(distanciaRotaM))
      distanciaRotaM=null;
  }
  const obj=objetivo&&pontoValido(objetivo.x,objetivo.z)?{
    x:objetivo.x,z:objetivo.z,
    label:textoMetadado(objetivo.label)??'Objetivo',
    distanciaM:p?Math.hypot(objetivo.x-p[0],objetivo.z-p[1]):null,
    distanciaRotaM,distanciaTipo:distanciaRotaM===null?'linha-reta':'rota',
    naVista:Boolean(boundsVisao&&objetivo.x>=boundsVisao.minX&&objetivo.x<=boundsVisao.maxX
      &&objetivo.z>=boundsVisao.minZ&&objetivo.z<=boundsVisao.maxZ),
    // Polilinha do trecho restante da missao (waypoints futuros +
    // destino final), quando o objetivo a publica; sem rota, null.
    rotaRestante}:null;
  return {enabled:Boolean(bounds),visible:visivel===true,
    fonte:textoMetadado(corredor?.fonte),
    status:textoMetadado(corredor?.status),
    escopo:escopoDoCorredor(corredor?.escopo),
    pontosRede:lista(corredor?.pontosRede).length,
    segmentosRede:lista(corredor?.segmentosRede).length,objetivo:obj,
    ruaAtual:p?ruaMaisProxima(corredor?.vias,corredor?.nomesRuas,p[0],p[1]):null,
    ruaFonte:textoMetadado(corredor?.ruaFonte),
    linhas:lista(corredor?.linhas).length,
    marcos:marcosCircuitoValidos(corredor).map(m=>m.id),
    marcosDistantes:marcosDistantesValidos(corredor)
      .map(m=>({id:m.id,label:m.label,
      distanciaM:p?Math.hypot(m.x-p[0],m.z-p[1]):null,
      dentroBounds:Boolean(bounds&&m.x>=bounds.minX&&m.x<=bounds.maxX
        &&m.z>=bounds.minZ&&m.z<=bounds.maxZ),
      naVista:Boolean(boundsVisao&&m.x>=boundsVisao.minX&&m.x<=boundsVisao.maxX
        &&m.z>=boundsVisao.minZ&&m.z<=boundsVisao.maxZ)})),
    marcosFonte:textoMetadado(corredor?.marcosFonte),
    marcosMotivo:textoMetadado(corredor?.marcosMotivo),
    modoZoom:zoom,janelaM,boundsVisao,
    bounds,
    jogador:p?{x:p[0],z:p[1],dentro,headingRad:rumoValido(headingRad)?headingRad:null}:null};
}

export function desenharMinimapa(ctx,corredor,estado,largura,altura){
  if(!ctx||!boundsValidos(corredor?.bounds)
    ||!finito(largura)||!finito(altura)||largura<=0||altura<=0)return false;
  const vista=boundsValidos(estado?.boundsVisao)
    ?estado.boundsVisao:corredor.bounds;
  const perto=estado?.modoZoom==='perto'&&vista!==corredor.bounds;
  const foraVista=(x,z)=>perto&&(x<vista.minX||x>vista.maxX||z<vista.minZ||z>vista.maxZ);
  ctx.clearRect(0,0,largura,altura);
  ctx.fillStyle='rgba(13,38,50,.92)';ctx.fillRect(0,0,largura,altura);
  // Mesmo teto SSOT do resto do HUD: finito absurdo (1e308) nao
  // vira ponto preso na borda nem segmento NaN no recorte.
  const parValido=q=>Array.isArray(q)&&pontoValido(q[0],q[1]);
  const tracar=(pontosBrutos,cor,larguraLinha,tracejado=[])=>{
    const pontos=lista(pontosBrutos);
    // Segmento a segmento recortado contra a vista (C3): so o trecho
    // real dentro da janela e desenhado, nunca a ligacao entre
    // pontos limitados ao canvas.
    ctx.beginPath();ctx.strokeStyle=cor;ctx.lineWidth=larguraLinha;ctx.setLineDash(tracejado);
    for(let i=0;i+1<pontos.length;i++){
      // Ponto invalido quebra a linha, nao liga os vizinhos por cima.
      if(!parValido(pontos[i])||!parValido(pontos[i+1]))continue;
      const seg=recortarSegmento(pontos[i],pontos[i+1],vista);
      if(!seg)continue;
      const qa=projetar(vista,seg[0][0],seg[0][1],largura,altura);
      const qb=projetar(vista,seg[1][0],seg[1][1],largura,altura);
      if(qa&&qb){ctx.moveTo(qa.x,qa.y);ctx.lineTo(qb.x,qb.y);}
    }
    ctx.stroke();ctx.setLineDash([]);
  };
  if(perto&&lista(corredor.segmentosRede).length){
    // Perto: ruas como linhas (conectividade real da malha da pista).
    ctx.beginPath();ctx.strokeStyle='rgba(159,195,212,.85)';
    ctx.lineWidth=3;ctx.lineCap='round';
    for(const segBruto of lista(corredor.segmentosRede)){
      if(!Array.isArray(segBruto)||!parValido(segBruto[0])
        ||!parValido(segBruto[1]))continue;
      const seg=recortarSegmento(segBruto[0],segBruto[1],vista);
      if(!seg)continue;
      const qa=projetar(vista,seg[0][0],seg[0][1],largura,altura);
      const qb=projetar(vista,seg[1][0],seg[1][1],largura,altura);
      if(qa&&qb){ctx.moveTo(qa.x,qa.y);ctx.lineTo(qb.x,qb.y);}
    }
    ctx.stroke();
  }else{
    ctx.fillStyle='rgba(127,182,201,.75)';
    for(const ponto of lista(corredor.pontosRede)){
      if(!parValido(ponto))continue;
      const [x,z]=ponto;
      if(foraVista(x,z))continue;
      // Nome distinto do ponto do laco: redeclarar `q` no bloco
      // punha o `q` do for em TDZ e o desenho geral com pontosRede
      // (rede autoral) lancava ReferenceError a cada update.
      const proj=projetar(vista,x,z,largura,altura);
      if(proj)ctx.fillRect(proj.x-1,proj.y-1,2,2);
    }
  }
  for(const l of lista(corredor.linhas)){
    const pontos=lista(l?.pontos);
    if(perto&&pontos.length&&pontos.every(q=>!parValido(q)||foraVista(q[0],q[1])))continue;
    tracar(pontos,l?.tipo==='travessia'?'#e5be57':'#9fc3d4',l?.tipo==='travessia'?3:4,l?.tipo==='travessia'?[4,3]:[]);
  }
  ctx.font='10px system-ui,sans-serif';ctx.textAlign='center';
  // Rotulos sem sobreposicao: caixa ocupada nao recebe outro rotulo
  // (marco distante desenhado depois pode ceder; ponto/losango ficam).
  const caixas=[];
  const rotular=(textoBruto,x,y)=>{
    const texto=typeof textoBruto==='string'?textoBruto
      :typeof textoBruto==='number'&&finito(textoBruto)?String(textoBruto):'';
    if(!texto)return;
    const meia=Math.min(largura/2-2,texto.length*2.9+3);
    const rx=Math.max(meia,Math.min(largura-meia,x));
    // Colidiu: tenta deslocar em y antes de ceder (marco distante
    // nao pode perder o rotulo so porque o circuito rotulou antes).
    for(const dy of [0,-12,12,-24,24]){
      const ry=Math.max(10,Math.min(altura-3,y+dy));
      if(caixas.some(c=>Math.abs(c.x-rx)<c.meia+meia&&Math.abs(c.y-ry)<11))continue;
      caixas.push({x:rx,y:ry,meia});ctx.fillText(texto,rx,ry);return;
    }};
  for(const m of marcosCircuitoValidos(corredor)){
    if(foraVista(m.x,m.z))continue;
    const q=projetar(vista,m.x,m.z,largura,altura);if(!q)continue;
    ctx.beginPath();ctx.fillStyle=m.id==='spawn'?'#7fb069':'#e8f2f5';
    ctx.arc(q.x,q.y,m.id==='spawn'?4:3,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#e8f2f5';rotular(m.label,q.x,q.y-7);
  }
  // Objetivo so vale objeto: 'false' (truthy) rebaixava o marco
  // distante p/ "linha reta" e fingia objetivo ativo sem dado.
  const obj=estado?.objetivo&&typeof estado.objetivo==='object'
    ?estado.objetivo:null;
  // Marcos distantes: losango violeta preso na borda (projetar ja
  // limita ao retangulo) + rotulo com distancia ao jogador quando
  // ha posicao; dentro dos bounds desenha no lugar real.
  for(const m of marcosDistantesValidos(corredor)){
    // Fora da janela do perto NAO some (C3): projetar prende o
    // losango na borda na direcao certa e o rotulo traz a distancia,
    // mesmo tratamento de borda do objetivo.
    const q=projetar(vista,m.x,m.z,largura,altura);if(!q)continue;
    ctx.save();ctx.translate(q.x,q.y);ctx.rotate(Math.PI/4);
    ctx.fillStyle='#b388eb';ctx.fillRect(-4,-4,8,8);
    ctx.strokeStyle='#fff';ctx.lineWidth=1;ctx.strokeRect(-4,-4,8,8);ctx.restore();
    const distBruta=estado?.jogador&&pontoValido(estado.jogador.x,estado.jogador.z)
      ?Math.hypot(m.x-estado.jogador.x,m.z-estado.jogador.z):null;
    const dist=distanciaValida(distBruta)?Math.round(distBruta):null;
    const rotuloMarco=m.label;
    ctx.fillStyle='#e6dcf5';
    // C6 igual a bussola: com objetivo ativo, marco distante perde a
    // distancia em linha reta (seguir o violeta era seguir a reta
    // pela escarpa); sem objetivo, a distancia reta segue declarada.
    rotular(obj?`${rotuloMarco} · linha reta`
      :dist===null?rotuloMarco:`${rotuloMarco} ${dist}m`,q.x,q.y+14);
  }
  // Objetivo: anel dourado no lugar real quando esta na vista; fora
  // da janela, seta dourada na borda apontando o rumo + distancia.
  // Rota restante da missao: tracejado fino pelos waypoints futuros
  // ate o destino final (o anel/seta segue no waypoint atual).
  if(obj?.rotaRestante?.length>1)
    tracar(obj.rotaRestante,'rgba(255,209,102,.75)',2,[5,4]);
  if(obj){
    // Estado montado fora de estadoMinimapa: label objeto virava
    // "[object Object]" no rotulo do anel/seta.
    const rotuloObj=typeof obj.label==='string'&&obj.label.trim()
      ?obj.label:'Objetivo';
    // Coordenada absurda nao prende anel/seta na borda fingindo
    // direcao; distancia impossivel nao vira rotulo.
    const q=pontoValido(obj.x,obj.z)
      ?projetar(vista,obj.x,obj.z,largura,altura):null;
    const distTxt=distanciaValida(obj.distanciaRotaM)
      ?` ${Math.round(obj.distanciaRotaM)}m rota`
      :distanciaValida(obj.distanciaM)?` ${Math.round(obj.distanciaM)}m`:'';
    // naVista deriva da vista, nao do flag do estado: estado
    // montado fora de estadoMinimapa com naVista:true p/ objetivo
    // fora da janela desenhava o anel preso na borda fingindo o
    // lugar real (projetar limita ao canvas), e naVista:false
    // dentro da janela virava seta de borda no meio do mapa.
    // Mesma regua de estadoMinimapa (dentro de boundsVisao).
    const objNaVista=Boolean(q&&obj.x>=vista.minX&&obj.x<=vista.maxX
      &&obj.z>=vista.minZ&&obj.z<=vista.maxZ);
    if(q&&objNaVista){
      ctx.beginPath();ctx.strokeStyle='#ffd166';ctx.lineWidth=2;
      ctx.arc(q.x,q.y,7,0,Math.PI*2);ctx.stroke();
      ctx.beginPath();ctx.fillStyle='#ffd166';ctx.arc(q.x,q.y,2.5,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#ffd166';rotular(`${rotuloObj}${distTxt}`,q.x,q.y-11);
    }else if(q){
      const j0=estado?.jogador;
      const ang=j0&&pontoValido(j0.x,j0.z)?Math.atan2(obj.z-j0.z,obj.x-j0.x)
        :Math.atan2(q.y-altura/2,q.x-largura/2);
      ctx.save();ctx.translate(q.x,q.y);ctx.rotate(ang);
      ctx.beginPath();ctx.moveTo(9,0);ctx.lineTo(-5,-6);ctx.lineTo(-2,0);
      ctx.lineTo(-5,6);ctx.closePath();
      ctx.fillStyle='#ffd166';ctx.fill();
      ctx.strokeStyle='#7a4d00';ctx.lineWidth=1;ctx.stroke();ctx.restore();
      ctx.fillStyle='#ffd166';rotular(`${rotuloObj}${distTxt}`,q.x,q.y+16);
    }
  }
  // Norte declarado: sem bussola fingida, so a orientacao da planta.
  ctx.fillStyle='#e5be57';ctx.textAlign='right';ctx.fillText('N ↑',largura-8,14);
  if(perto){ctx.textAlign='left';
    ctx.fillText(`${distanciaValida(estado.janelaM)&&estado.janelaM>0
      ?Math.round(estado.janelaM):280}m`,8,altura-8);}
  const j=estado?.jogador;
  if(j&&pontoValido(j.x,j.z)){
    const q=projetar(vista,j.x,j.z,largura,altura);
    if(q){
      const a=rumoValido(j.headingRad)?j.headingRad:0;
      ctx.save();ctx.translate(q.x,q.y);ctx.rotate(a);
      ctx.beginPath();ctx.moveTo(0,-8);ctx.lineTo(5,6);ctx.lineTo(0,3);ctx.lineTo(-5,6);ctx.closePath();
      ctx.fillStyle=j.dentro===true?'#e4572e':'#e5be57';ctx.fill();
      ctx.strokeStyle='#fff';ctx.lineWidth=1.5;ctx.stroke();ctx.restore();
    }
  }
  return true;
}

export function criarMinimapaCorredor(el,opcoes={}){
  // Opcoes null degradam p/ o padrao declarado (sem dado, mapa
  // desabilitado), nao derrubam a criacao na desestruturacao —
  // mesma regra do estadoMinimapa/update(null).
  el=elementoDoPainel(el);
  const {config,rede=null,marcosDoc=null,authoredDoc=null,
    nomesRuas=null,fetchFn=null,urlNomes='/data/ruas-nomes.json'}=opcoes??{};
  let corredor=extrairCorredor(config,rede,marcosDoc);
  const redeAutoral=authoredDoc?extrairRedeAutoral(authoredDoc):null;
  if(redeAutoral?.boundsRede)corredor={...corredor,pontosRede:redeAutoral.pontosRede,
    segmentosRede:redeAutoral.segmentosRede??[],vias:redeAutoral.vias??[],
    bounds:redeAutoral.boundsRede,escopo:'rede-inteira',fonte:'rede-autoral'};
  corredor.nomesRuas=mapaNomesValido(nomesRuas?.nomes??nomesRuas);
  corredor.ruaFonte=corredor.nomesRuas?'mapa-injetado'
    :(corredor.vias?.length?'carregando':'sem-vias');
  const titulo=elementoDoPainel(el?.querySelector?.('.minimapa-titulo'));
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
    corredor.nomesRuas=mapaNomesValido(doc?.nomes);
    // Schema/status so valem texto nao-vazio: objeto virava
    // '[object Object]:[object Object]' na fonte declarada.
    const texto=v=>typeof v==='string'&&v.trim()?v.trim():null;
    corredor.ruaFonte=corredor.nomesRuas
      ?`${texto(doc.schema)??'ruas-nomes'}:${texto(doc.status)??'candidate'}`:'mapa-vazio';
    update({jogador:ultimo.jogador?[ultimo.jogador.x,0,ultimo.jogador.z]:null,
      headingRad:ultimo.jogador?.headingRad});};
  if(!corredor.nomesRuas&&corredor.vias?.length){
    // fetchFn presente so vale funcao de verdade; malformado e
    // 'sem-fetch' declarado, nao outra fonte no chute. E a carga
    // e fora do boot de verdade: fetch que lanca sincrono ou
    // devolve nao-promise derrubava a criacao do minimapa inteiro
    // em vez de cair no 'falhou:' declarado. ok so vale booleano
    // true (mesma regua dos marcos/rota): 'false' truthy carregava
    // o mapa de nomes do corpo de um HTTP 404.
    const buscar=fetchFn===null||fetchFn===undefined
      ?(typeof fetch==='function'?fetch.bind(globalThis):null)
      :(typeof fetchFn==='function'?fetchFn:null);
    if(buscar)Promise.resolve().then(()=>buscar(urlNomes))
      .then(r=>{if(r?.ok!==true)throw new Error('HTTP '+(r?.status??'sem resposta'));return r.json();})
      .then(aplicarNomes)
      // Valor lancado ilegivel lancava dentro do catch (rejeicao
      // nao tratada, ruaFonte preso em 'carregando'): mesma regua
      // SSOT do boot (mensagemDeErro) p/ o motivo declarado.
      .catch(e=>{corredor.ruaFonte='falhou:'+mensagemDeErro(e).slice(0,60);});
    else corredor.ruaFonte='sem-fetch';
  }
  const canvas=elementoDoPainel(el?.querySelector?.('canvas'));
  const rotulo=elementoDoPainel(el?.querySelector?.('[data-minimapa-rotulo]'));
  function update(entrada={}){
    const {jogador=null,headingRad=null,objetivo=undefined}=entrada??{};
    if(objetivo!==undefined)ultimoObjetivo=objetivo;
    ultimo=estadoMinimapa(corredor,{jogador,headingRad,visivel,modoZoom,objetivo:ultimoObjetivo});
    // Histerese do nome: em esquina nao troca de rua a cada update;
    // so troca se a nova estiver claramente mais perto ou a antiga
    // ficou longe. Nome some (sem nome/longe) sempre declara.
    if(ultimo.ruaAtual?.nome&&ultimaRua?.nome
      &&ultimo.ruaAtual.nome!==ultimaRua.nome&&jogador){
      // C4: distancia da rua segurada RECALCULADA agora (a guardada
      // congelava o nome: capturada a <=3 m, o limiar era <=0 e a
      // condicao valia para sempre). Sem via/distancia, nao segura.
      const segurada=distanciaDaVia(corredor.vias,ultimaRua.wayId,
        jogador[0],jogador[2]);
      if(segurada!==null&&segurada<20
        &&ultimo.ruaAtual.distanciaM>segurada-3)
        ultimo.ruaAtual={...ultimaRua,distanciaM:segurada};
    }
    ultimaRua=ultimo.ruaAtual?.nome?ultimo.ruaAtual:null;
    corredor.ruaAtual=ultimo.ruaAtual;
    if((ultimo.ruaAtual?.nome??null)!==ruaTitulo){
      ruaTitulo=ultimo.ruaAtual?.nome??null;atualizarTitulo();}
    if(el){
      el.hidden=!visivel||!ultimo.enabled;
      // Elemento sem dataset (fake/lab) nao derruba o update,
      // mesma regra de aplicarHudRuntime.
      const ds=datasetDoPainel(el);
      if(ds){
        ds.dentro=ultimo.jogador?String(ultimo.jogador.dentro):'sem-jogador';
        ds.fonte=ultimo.fonte??'sem-dado';
        ds.modoZoom=ultimo.modoZoom;
        ds.objetivo=ultimo.objetivo
          ?(ultimo.objetivo.naVista?'na-vista':'seta-borda'):'sem-objetivo';
        ds.marcosDistantes=ultimo.marcosDistantes.map(m=>m.id).join(',')||'nenhum';
        ds.ruaAtual=ultimo.ruaAtual?.nome??'sem-nome';
        ds.ruaMotivo=ultimo.ruaAtual?.motivo??'nomeada';
      }
      const escopoTxt=ultimo.escopo==='rede-inteira'?'da rede inteira':'do corredor';
      const dentroTxt=ultimo.escopo==='rede-inteira'
        ?(ultimo.jogador?.dentro?'dentro da área do jogo':'fora da área do jogo (marcador na borda)')
        :(ultimo.jogador?.dentro?'dentro do circuito':'fora do circuito (marcador na borda)');
      const zoomTxt=ultimo.modoZoom==='perto'?` · zoom perto ${ultimo.janelaM}m seguindo o jogador`:' · vista geral';
      const ruaTxt=ultimo.ruaAtual?.nome
        ?` · rua atual ${ultimo.ruaAtual.nome} (nome candidato do dado)`
        :(ultimo.ruaAtual?` · sem nome de rua (${ultimo.ruaAtual.motivo})`:'');
      // Sem posicao do jogador as distancias sao null: anunciar
      // "a 0m" inventava chegada. So distancia finita entra no texto.
      const distObj=ultimo.objetivo
        ?ultimo.objetivo.distanciaRotaM??ultimo.objetivo.distanciaM:null;
      const objTxt=ultimo.objetivo
        ?` · objetivo ${ultimo.objetivo.label}${finito(distObj)?` a ${Math.round(distObj)}m${ultimo.objetivo.distanciaTipo==='rota'?' de rota':''}`:''}${ultimo.objetivo.naVista?'':' (seta na borda)'}`:'';
      const texto=ultimo.jogador
        ?`Minimapa ${escopoTxt} · jogador ${ultimo.jogador.x.toFixed(0)}, ${ultimo.jogador.z.toFixed(0)} · ${dentroTxt}${ruaTxt}${zoomTxt}${objTxt}`
        :`Minimapa ${escopoTxt} · sem posição do jogador${zoomTxt}${objTxt}`;
      el.setAttribute?.('aria-label',texto);
      if(rotulo)rotulo.textContent=texto;
    }
    if(canvas&&visivel&&ultimo.enabled){
      const dpr=Math.min(2,globalThis.devicePixelRatio||1);
      const largura=canvas.clientWidth||180,altura=canvas.clientHeight||180;
      if(canvas.width!==Math.round(largura*dpr)||canvas.height!==Math.round(altura*dpr)){canvas.width=Math.round(largura*dpr);canvas.height=Math.round(altura*dpr);}
      const ctx=canvas.getContext?.('2d');
      if(ctx){ctx.setTransform(dpr,0,0,dpr,0,0);desenharMinimapa(ctx,corredor,ultimo,largura,altura);}
    }
    return ultimo;
  }
  return {corredor,update,setNomesRuas:aplicarNomes,
    setVisible(v){visivel=v===true;return update({jogador:ultimo.jogador?[ultimo.jogador.x,0,ultimo.jogador.z]:null,headingRad:ultimo.jogador?.headingRad});},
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
