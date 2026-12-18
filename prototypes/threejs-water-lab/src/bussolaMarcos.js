// Bussola de marcos (rede inteira quando ela esta carregada; senao
// corredor): faixa superior com pontos cardeais e
// os marcos reais do dado carregado (os mesmos do minimapa: Inicio,
// Juncao e sinais com coordenada, mais os marcos distantes validados
// de marcos.json — Lacerda/Mercado quando o dado traz a coordenada
// com fonte; Praca Cairu fora da navegacao ate validacao, C6).
// Nenhum marco e inventado.
// Convencao igual a do minimapa: headingRad 0 = norte (-Z), positivo
// girando para leste (+X), como atan2(dir.x,-dir.z) da camera no main.
// Nucleo puro + canvas 2D, sem dependencia do Three.js.
import {extrairCorredor,pontoValido,rumoValido,RUMO_MAX_RAD,ruaMaisProxima,ruaAtualValida,distanciaValida,elementoDoPainel,subelementoDoPainel,definirAtributoPainel,escreverCampoPainel,escreverDatasetPainel,estiloDoPainel,contextoDesenhoPainel,prepararCanvasPainel,CANVAS_PAINEL_MAX_PX,linhaRuaDoPainel,textoMetadado,textoPainel,escopoDoCorredor,campoOpcoesPainel,campoDadoPainel,itensDadoPainel,marcoDoCorredor,posicaoXzPainel} from './minimapaCorredor.js';

const finito=v=>typeof v==='number'&&Number.isFinite(v);
// Posicao do jogador na regua unica do minimapa (fotografia
// protegida por indice): copia local lia p[0]/p[2] crus.
const xz=posicaoXzPainel;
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
// Graus acumulados valem na mesma regua do rumo em radianos
// (RUMO_MAX_RAD): acima disso a precisao do double ja apagou a
// direcao e o resto inventava cardeal/direcao. Dentro da regua,
// angulo acumulado normaliza como no desenho (350 = -10): sem
// isso, marco a frente com relativo acumulado lia "atras" no
// aria, divergindo da faixa sobre o mesmo dado.
const grausValidos=g=>finito(g)&&Math.abs(g)<=RUMO_MAX_RAD*GRAU;
export function pontoCardeal(graus){
  if(!grausValidos(graus))return null;
  return CARDEAIS[Math.round((((graus%360)+360)%360)/45)%8];
}
export function direcaoRelativa(relativoGraus){
  if(!grausValidos(relativoGraus))return null;
  const relativo=normalizarAngulo(relativoGraus*RAD)*GRAU;
  const a=Math.abs(relativo),lado=relativo>0?'direita':'esquerda';
  if(a<=15)return 'à frente';
  if(a<=60)return `à frente à ${lado}`;
  if(a<=120)return `à ${lado}`;
  if(a<165)return `atrás à ${lado}`;
  return 'atrás';
}

// Estado puro: rumo atual, cardeal e cada marco com distancia, rumo
// absoluto, angulo relativo a camera e se cai na janela da faixa.
export function estadoBussola(corredor,opcoes={}){
  const jogador=campoOpcoesPainel(opcoes,'jogador');
  const headingRad=campoOpcoesPainel(opcoes,'headingRad');
  const visivel=campoOpcoesPainel(opcoes,'visivel',true);
  const meiaJanelaGraus=campoOpcoesPainel(opcoes,'meiaJanelaGraus',
    MEIA_JANELA_PADRAO_GRAUS);
  const objetivo=campoOpcoesPainel(opcoes,'objetivo');
  const p=xz(jogador),rumo=rumoGraus(headingRad);
  const janela=finito(meiaJanelaGraus)&&meiaJanelaGraus>0&&meiaJanelaGraus<=180
    ?meiaJanelaGraus:MEIA_JANELA_PADRAO_GRAUS;
  // Id/label saneados na mesma regua de validarMarcos/extrairCorredor
  // (texto nao-vazio aparado): marco sem label virava "undefined 12m"
  // na faixa e no aria; id objeto virava "[object Object]" em
  // naVista/maisProximo/dataset, id numerico era stringificado e
  // ' y '/'y' duplicavam o mesmo marco (dedupe sobre o id cru).
  const texto=textoPainel;
  // Marco fotografado campo a campo (marcoDoCorredor): getter
  // hostil no dado/spread derrubava a bussola inteira.
  const saneado=(bruto,tipo)=>{const m=marcoDoCorredor(bruto);
    return {...m,tipo,id:texto(m.id)??'marco',
      label:texto(m.label)??texto(m.id)??'Marco'};};
  // Lista malformada (numero/string do dado) nao derruba o HUD;
  // id duplicado: primeiro vence, como nos marcos distantes do
  // minimapa (duplicado duplicava naVista/maisProximo). Lista
  // esparsa idem: buraco nao e marco (itensDadoPainel).
  const idsVistos=new Set();
  // Coordenada valida entra no dedupe, nao depois dele (mesma
  // regua do minimapa, marcosCircuito/DistantesValidos): marco do
  // circuito sem coordenada com o id de um distante valido ocupava
  // o id, o distante sumia e a bussola desabilitava declarando
  // "sem marcos no dado" com marco bom no dado. Primeiro VALIDO
  // vence, como na extracao.
  // Praca Cairu distante fora da navegacao (C6, mesma regua de
  // extrairCorredor/marcosDistantesValidos do minimapa): centro
  // de bbox nao e destino e nao compete com o waypoint no HUD.
  // Corredor montado fora da extracao punha a praca na faixa como
  // marco mais proximo/na vista, divergindo do minimapa sobre o
  // mesmo dado; ' praca-cairu ' aparado nao fura a exclusao.
  const todos=[...itensDadoPainel(campoDadoPainel(corredor,'marcos'))
      .map(m=>saneado(m,'circuito')),
    ...itensDadoPainel(campoDadoPainel(corredor,'marcosDistantes'))
      .map(m=>saneado(m,'distante'))]
    .filter(m=>pontoValido(m?.x,m?.z)
      &&!(m.tipo==='distante'&&m.id==='praca-cairu')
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
  const ruaAtual=ruaAtualValida(campoDadoPainel(corredor,'ruaAtual'))
    ??(p?ruaMaisProxima(campoDadoPainel(corredor,'vias'),
      campoDadoPainel(corredor,'nomesRuas'),p[0],p[1]):null);
  // Marcador de objetivo (waypoint atual da missao, nao o destino
  // final em linha reta pela escarpa): mesmo calculo dos marcos.
  let objetivoEstado=null;
  const objX=campoDadoPainel(objetivo,'x'),
    objZ=campoDadoPainel(objetivo,'z');
  if(pontoValido(objX,objZ)&&p&&rumo!==null){
    const dx=objX-p[0],dz=objZ-p[1];
    const distanciaM=Math.hypot(dx,dz);
    const rumoObj=distanciaM<0.5?null:rumoGraus(Math.atan2(dx,-dz));
    const relativoGraus=rumoObj===null?0:normalizarAngulo((rumoObj-rumo)*RAD)*GRAU;
    const naVista=Math.abs(relativoGraus)<=janela;
    objetivoEstado={id:'objetivo',label:'Objetivo',tipo:'objetivo',
      etapaId:texto(campoDadoPainel(objetivo,'id')),
      distanciaM,rumoGraus:rumoObj,relativoGraus,
      direcao:direcaoRelativa(relativoGraus),naVista,
      xRelativo:naVista?relativoGraus/janela:null,
      // C6: fora da janela, indicador de borda com lado (waypoint
      // atras nao pode ser nenhum sinal dourado na faixa).
      borda:naVista?null:{lado:relativoGraus>0?'direita':'esquerda',
        xRelativo:relativoGraus>0?1:-1}};
  }
  // Objetivo valido habilita a faixa mesmo sem marco no dado:
  // exigir marcos escondia o waypoint da missao (losango/seta de
  // borda ja calculados) justamente quando o dado de marcos
  // falhava, e o jogador perdia a direcao do objetivo. Sem
  // marcos e sem objetivo segue desabilitada declarada.
  const enabled=Boolean(p&&rumo!==null&&(marcos.length||objetivoEstado));
  // Metadado na regua unica do minimapa (textoMetadado/
  // escopoDoCorredor): objeto/Symbol nao vai cru p/ o snapshot.
  return {enabled,visible:visivel===true,
    fonte:textoMetadado(campoDadoPainel(corredor,'fonte')),
    status:textoMetadado(campoDadoPainel(corredor,'status')),
    escopo:escopoDoCorredor(campoDadoPainel(corredor,'escopo')),
    rumoGraus:rumo,cardeal:pontoCardeal(rumo),ruaAtual,objetivo:objetivoEstado,
    meiaJanelaGraus:janela,marcos,
    naVista:marcos.filter(m=>m.naVista).map(m=>m.id),
    foraDaVista:marcos.filter(m=>!m.naVista).map(m=>m.id),
    maisProximo:enabled&&marcos.length?marcos[0].id:null,
    motivo:enabled?null:(!p?'sem posição do jogador'
      :rumo===null?'sem rumo da câmera'
      :'sem marcos no dado')};
}

// Metodos que o desenho da bussola pode chamar (regua unica
// contextoDesenhoPainel do minimapa, sem setTransform do preparo).
const METODOS_CTX_BUSSOLA=['clearRect','fillRect','beginPath',
  'moveTo','lineTo','stroke','fillText','save','translate',
  'rotate','fill','restore','closePath'];
export function desenharBussola(ctx,estado,largura,altura){
  // Estado montado fora de estadoBussola: janela absurda (1e308)
  // punha o laco de tracos de 15 graus iterando para sempre (nessa
  // magnitude gAbs+=15 nem avanca) e rumo absurdo idem. Mesma regua
  // do estado: janela (0,180]; rumo normalizado p/ [0,360).
  // Estado/ctx fotografados na fronteira (campoDadoPainel/
  // contextoDesenhoPainel, a regua do minimapa): getter hostil em
  // enabled/rumoGraus/marcos/objetivo ou ctx incompleto lancava e
  // derrubava o desenho inteiro; ilegivel vale ausente/sem desenho.
  const enabled=campoDadoPainel(estado,'enabled');
  const rumoGrausBruto=campoDadoPainel(estado,'rumoGraus');
  const meiaJanelaGraus=campoDadoPainel(estado,'meiaJanelaGraus');
  const maisProximo=campoDadoPainel(estado,'maisProximo');
  if(!contextoDesenhoPainel(ctx,METODOS_CTX_BUSSOLA)
    ||enabled!==true||!finito(largura)||!finito(altura)
    ||largura<=0||altura<=0
    ||largura>CANVAS_PAINEL_MAX_PX||altura>CANVAS_PAINEL_MAX_PX
    ||!finito(rumoGrausBruto)
    ||!finito(meiaJanelaGraus)||meiaJanelaGraus<=0
    ||meiaJanelaGraus>180)return false;
  const rumo=((rumoGrausBruto%360)+360)%360;
  // Mesma regua do desenho do minimapa: metodo do ctx que lanca
  // ao ser chamado e setter hostil/congelado de
  // fillStyle/strokeStyle/font derrubavam o update inteiro
  // (snapshot ja calculado perdido). Desenho que lanca vale sem
  // desenho (false); o proximo update redesenha.
  try{
  ctx.clearRect(0,0,largura,altura);
  ctx.fillStyle='rgba(13,38,50,.92)';ctx.fillRect(0,0,largura,altura);
  const cx=largura/2,janela=meiaJanelaGraus;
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
  // Objetivo so vale objeto desenhavel (relativo/borda + distancia
  // validos, abaixo): 'false' (truthy) e objeto vazio/sem rumo nem
  // distancia rebaixavam o marco distante p/ "linha reta" fingindo
  // objetivo ativo sem dado — o losango/seta nem desenhava, mas a
  // distancia do distante sumia.
  // Marco/objetivo fotografados campo a campo (so os campos que o
  // desenho le): spread cru {...m} lancava em getter hostil de
  // qualquer chave, ate das que ninguem le, e getter mutante
  // validava um relativo e desenhava outro.
  const marcoDesenho=m=>{
    if(!m||typeof m!=='object')return null;
    const borda=campoDadoPainel(m,'borda');
    // Id so vale texto (mesma regua do estado): id sem-prototipo ou
    // com toString hostil lancava no String(m.id).startsWith('sinal-')
    // da cor e derrubava o desenho inteiro, apagando o marco sao ao
    // lado. Fora da regua vale null: desenha na cor comum, sem fingir
    // sinal nem mais proximo.
    const idBruto=campoDadoPainel(m,'id');
    return {id:typeof idBruto==='string'?idBruto:null,
      label:campoDadoPainel(m,'label'),
      tipo:campoDadoPainel(m,'tipo'),naVista:campoDadoPainel(m,'naVista'),
      distanciaM:campoDadoPainel(m,'distanciaM'),
      relativoGraus:campoDadoPainel(m,'relativoGraus'),
      borda:borda&&typeof borda==='object'
        ?{xRelativo:campoDadoPainel(borda,'xRelativo')}:null};};
  const objetivoBruto=campoDadoPainel(estado,'objetivo');
  const objetivo=objetivoBruto&&typeof objetivoBruto==='object'
    ?marcoDesenho(objetivoBruto):null;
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
  const objetivoAtivo=Boolean(objetivo
    &&distanciaValida(objetivo.distanciaM)
    &&(relativoNorm(objetivo)!==null
      ||(finito(objetivo.borda?.xRelativo)
        &&objetivo.borda.xRelativo!==0)));
  const prioridade=m=>m.tipo==='objetivo'?-1:m.id===maisProximo?0
    :m.tipo==='distante'?(objetivoAtivo?3:1):2;
  const listaMarcos=itensDadoPainel(campoDadoPainel(estado,'marcos'))
    .map(marcoDesenho);
  const naVista=[...listaMarcos,...(objetivo?[objetivo]:[])]
    .map(m=>{const rel=m?relativoNorm(m):null;
      return rel===null?null:{...m,relativoGraus:rel};})
    .filter(m=>m&&typeof m.naVista==='boolean'
      &&Math.abs(m.relativoGraus)<=janela
      &&distanciaValida(m.distanciaM))
    .sort((a,b)=>prioridade(a)-prioridade(b)||a.distanciaM-b.distanciaM);
  for(const m of naVista){
    const x=px(m.relativoGraus),y=altura-24;
    ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);
    ctx.fillStyle=m.tipo==='objetivo'?'#ffd166'
      :m.id===maisProximo?'#e4572e'
      :m.tipo==='distante'?'#b388eb'
      :m.id?.startsWith('sinal-')?'#e5be57':'#e8f2f5';
    ctx.fillRect(-4,-4,8,8);ctx.restore();
    const nomeMarco=textoPainel(m.label)??'Marco';
    const rotulo=m.tipo==='objetivo'?`Objetivo · ${Math.round(m.distanciaM)} m`
      :m.tipo==='distante'&&objetivoAtivo?`${nomeMarco} · linha reta`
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
  }catch{return false;}
}

export function criarBussolaMarcos(el,opcoes={}){
  // Opcoes null degradam p/ o padrao declarado (sem marcos,
  // bussola desabilitada), nao derrubam a criacao na
  // desestruturacao — mesma regra do estadoBussola/update(null).
  el=elementoDoPainel(el);
  const config=campoOpcoesPainel(opcoes,'config');
  const rede=campoOpcoesPainel(opcoes,'rede');
  const corredor=campoOpcoesPainel(opcoes,'corredor');
  const dados=corredor??extrairCorredor(config,rede);
  let visivel=true,ultimo=estadoBussola(dados,{visivel}),ultimaEntrada={};
  const canvas=subelementoDoPainel(el,'canvas');
  const rotulo=subelementoDoPainel(el,'[data-bussola-rotulo]');
  // Linha da rua atual criada pelo JS (regua unica linhaRuaDoPainel,
  // mesma do objetivo): nome em destaque acima do rotulo de
  // marcos; sem nome no dado a linha some e o motivo fica no
  // dataset/aria.
  const linhaRua=linhaRuaDoPainel(el,'data-bussola-rua',rotulo);
  // Estado publicado e fotografia (mesma regua do objetivo):
  // update/snapshot devolviam o objeto guardado cru e mutar o
  // retorno (visible/maisProximo/marco/naVista) adulterava o
  // snapshot seguinte sem update nenhum no meio.
  const fotoUltimo=()=>({...ultimo,
    ruaAtual:ultimo.ruaAtual?{...ultimo.ruaAtual}:null,
    objetivo:ultimo.objetivo?{...ultimo.objetivo,
      borda:ultimo.objetivo.borda?{...ultimo.objetivo.borda}:null}:null,
    marcos:ultimo.marcos.map(m=>({...m})),
    naVista:[...ultimo.naVista],foraDaVista:[...ultimo.foraDaVista]});
  function update(entrada={}){
    // Entrada guardada fotografada (mesma regua do objetivo):
    // jogador e a referencia viva player.feet e objetivo a etapa
    // viva — guardar crus fazia toggle/setVisible reaplicar
    // posicao/waypoint de outro instante sem update novo.
    const jogadorXz=xz(campoOpcoesPainel(entrada,'jogador'));
    const jogador=jogadorXz?[jogadorXz[0],0,jogadorXz[1]]:null;
    const headingRad=campoOpcoesPainel(entrada,'headingRad');
    const objetivoBruto=campoOpcoesPainel(entrada,'objetivo',undefined);
    const objetivo=objetivoBruto===undefined?undefined
      :objetivoBruto==null?null
      :{id:campoDadoPainel(objetivoBruto,'id'),
        x:campoDadoPainel(objetivoBruto,'x'),
        z:campoDadoPainel(objetivoBruto,'z')};
    if(objetivo!==undefined)ultimaEntrada={jogador,headingRad,objetivo};
    else ultimaEntrada={jogador,headingRad,objetivo:ultimaEntrada.objetivo??null};
    ultimo=estadoBussola(dados,{jogador,headingRad,visivel,objetivo:ultimaEntrada.objetivo});
    if(el){
      escreverCampoPainel(el,'hidden',!visivel||!ultimo.enabled);
      // Elemento sem dataset nao derruba o update (regra do HUD runtime).
      escreverDatasetPainel(el,{
        rumo:ultimo.rumoGraus===null?'sem-rumo':String(Math.round(ultimo.rumoGraus)),
        cardeal:ultimo.cardeal??'sem-rumo',
        marcosNaVista:String(ultimo.naVista.length),
        maisProximo:ultimo.maisProximo??'nenhum',
        objetivo:ultimo.objetivo?`${Math.round(ultimo.objetivo.distanciaM)}m${ultimo.objetivo.naVista?'':'-fora-da-vista'}`:'sem-objetivo',
        ruaAtual:ultimo.ruaAtual?.nome??'sem-nome',
        ruaMotivo:ultimo.ruaAtual?.motivo??'nomeada',
        marcosDistantes:ultimo.marcos.filter(m=>m.tipo==='distante').map(m=>m.id).join(',')||'nenhum'});
      if(linhaRua){
        const estiloLinha=estiloDoPainel(linhaRua);
        if(ultimo.ruaAtual?.nome){
          escreverCampoPainel(linhaRua,'textContent',ultimo.ruaAtual.nome);
          escreverCampoPainel(estiloLinha,'display','');
          definirAtributoPainel(linhaRua,'title',
            'Rua atual (nome candidato do dado)');
        }else{escreverCampoPainel(linhaRua,'textContent','');
          escreverCampoPainel(estiloLinha,'display','none');}
      }
      const perto=ultimo.marcos[0];
      const ruaTxt=ultimo.ruaAtual?.nome
        ?` · rua atual ${ultimo.ruaAtual.nome} (nome candidato do dado)`
        :(ultimo.ruaAtual?` · sem nome de rua (${ultimo.ruaAtual.motivo})`:'');
      const texto=ultimo.enabled
        ?`Bússola${ultimo.escopo==='rede-inteira'?' da rede inteira':''} · rumo ${Math.round(ultimo.rumoGraus)}° ${ultimo.cardeal} · `
          +(perto?`${perto.label} a ${Math.round(perto.distanciaM)} m ${perto.direcao}`:'sem marcos no dado')
          +(ultimo.objetivo?` · Objetivo a ${Math.round(ultimo.objetivo.distanciaM)} m ${ultimo.objetivo.direcao}`:'')
          +(ultimo.foraDaVista.length?` · ${ultimo.foraDaVista.length} marco(s) fora da vista`:'')
          +ruaTxt
        :`Bússola · ${ultimo.motivo}`;
      definirAtributoPainel(el,'aria-label',texto);
      escreverCampoPainel(rotulo,'textContent',texto);
    }
    if(canvas&&visivel&&ultimo.enabled){
      const preparado=prepararCanvasPainel(canvas,360,48);
      if(preparado)desenharBussola(preparado.ctx,ultimo,
        preparado.largura,preparado.altura);
    }
    return fotoUltimo();
  }
  return {corredor:dados,update,
    setVisible(v){visivel=v===true;return update(ultimaEntrada);},
    // Sem depender de `this`: toggle desestruturado tambem funciona.
    toggle(){visivel=!visivel;return update(ultimaEntrada);},
    snapshot:fotoUltimo};
}
