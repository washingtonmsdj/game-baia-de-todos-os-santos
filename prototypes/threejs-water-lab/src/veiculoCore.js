// Núcleo engine-neutro do veículo dirigível mínimo (Bay of All Saints).
// Sem Three/Rapier: estado em metros/radianos, chão via callback sampleGround(x,z)->y|null.
// Heading: frente = (sin(heading), cos(heading)) em XZ, igual ao yaw do runtime Three.js.
import {normalizarRumo} from './avatarAnimCore.js';
// SSOT de dimensoes (V8): comprimento/largura/altura vem SEMPRE do asset
// (public/assets/vehicles/car-v14.json, dimensions_m) via quem cria —
// nenhum default aqui, senao teste/lab prova dirigibilidade com outro
// carro em silencio. VEICULO_PADRAO guarda so dinamica declarada.
// Congelado como os PARAMETROS irmaos: importador mutando o padrao
// mudava a dinamica de todo veiculo novo em silencio — e chave nova
// (sem faixa em VEICULO_LIMITES.config) derrubava criarVeiculo com
// TypeError na desestruturacao da faixa.
export const VEICULO_PADRAO=Object.freeze({distanciaEixos:2.7,aceleracao:7,freio:12,reMax:6,velMax:28,arrasto:0.6,estercoMax:0.55});
// V5: entrada exige proximidade vertical tambem — distancia 2D pura
// deixava entrar de viaduto/Cidade Alta sobre o carro na Baixa (teleporte
// atraves da geometria). 2,5 m cobre ladeira/Calcada sem abrir o exploit.
export const DELTA_Y_ENTRADA_MAX_M=2.5;
// Tetos de sanidade (finito nao basta): distanciaEixos ~0 dividia o
// yawRate p/ Infinity e a posicao virava NaN; velMax/aceleracao absurdos
// teleportavam o carro ~1e305 m num passo; dimensao/posicao absurdas
// punham ponto de saida/camera fora do mundo. Faixas generosas p/
// qualquer veiculo rodoviario do slice (carro real bem abaixo delas);
// coordenada segue o teto de 50 km das redes/costa.
export const VEICULO_LIMITES=Object.freeze({dimensaoMaxM:30,coordMaxM:50000,
 alturaMaxM:5000,raioEntradaMaxM:50,deltaYEntradaMaxM:10,
 chaseDistanciaMaxM:100,chaseAlturaMaxM:50,
 // Faixas congeladas uma a uma: o freeze raso deixava o teto
 // mutavel (config.velMax[1]=1e308 aceitava velMax absurdo).
 config:Object.freeze({distanciaEixos:Object.freeze([0.5,15]),
  aceleracao:Object.freeze([0,50]),freio:Object.freeze([0,50]),
  reMax:Object.freeze([0,30]),velMax:Object.freeze([0,80]),
  arrasto:Object.freeze([0,10]),estercoMax:Object.freeze([0,1.2])})});
const finito=(v,padrao)=>Number.isFinite(v)?v:padrao;
// Leitura/escrita protegidas campo a campo, uma unica vez por campo
// — mesma regua dos nucleos irmaos de camera: getter hostil em
// opcoes/entrada/estado derrubava criar/passo/podeEntrar/chase/
// contato inteiros (inclusive chave desconhecida no spread da
// config), estado null lancava nas transicoes e estado congelado
// na escrita. Campo ilegivevel vale ausente/padrao dele.
const ler=(obj,campo)=>{try{return obj?.[campo];}catch{return undefined;}};
// Array.isArray cru lanca em proxy revogado: bounds/spawn revogados
// derrubavam segmento/reset em vez do fail-closed/ausente declarado.
const ehArray=v=>{try{return Array.isArray(v);}catch{return false;}};
const escrever=(obj,campo,valor)=>{
 try{obj[campo]=valor;}catch{/* estado so-leitura: saida vale */}};
export function criarVeiculo(opcoes={}){
 // null = sem dimensoes: reprova nomeado abaixo, nao TypeError.
 // So campos conhecidos sao lidos: chave desconhecida (mesmo com
 // getter hostil) nao entra na config nem derruba a criacao.
 const x=ler(opcoes,'x')??0,y=ler(opcoes,'y')??0,z=ler(opcoes,'z')??0;
 const heading=ler(opcoes,'heading')??0;
 const comprimento=ler(opcoes,'comprimento');
 const largura=ler(opcoes,'largura'),altura=ler(opcoes,'altura');
 for(const [nome,valor] of [['comprimento',comprimento],['largura',largura],['altura',altura]])
  if(!(Number.isFinite(valor)&&valor>0&&valor<=VEICULO_LIMITES.dimensaoMaxM))
   throw new Error(`criarVeiculo exige ${nome} do asset (sem default)`);
 // Posicao/heading/dinamica invalidos envenenavam o estado p/ sempre
 // (NaN propaga p/ pos/camera/save): reprova nomeado na criacao.
 for(const [nome,valor,teto] of [['x',x,VEICULO_LIMITES.coordMaxM],
   ['y',y,VEICULO_LIMITES.alturaMaxM],['z',z,VEICULO_LIMITES.coordMaxM],
   ['heading',heading,Infinity]])
  if(!Number.isFinite(valor)||Math.abs(valor)>teto)
   throw new Error(`criarVeiculo exige ${nome} finito`);
 const config={comprimento,largura,altura};
 for(const nome of Object.keys(VEICULO_PADRAO)){
  const valor=ler(opcoes,nome);
  config[nome]=valor===undefined?VEICULO_PADRAO[nome]:valor;}
 for(const nome of Object.keys(VEICULO_PADRAO)){
  const valor=config[nome],[minimo,maximo]=VEICULO_LIMITES.config[nome];
  if(!Number.isFinite(valor)||valor<minimo||valor>maximo)
   throw new Error(`criarVeiculo exige config.${nome} finito e >= ${minimo}`);}
 // Heading finito absurdo (1e308 de dado/save) adotado cru nunca gira:
 // 1e308+yawRate=1e308, esterco cheio andava reto p/ sempre. Rumo
 // sempre em [-pi,pi), mesma regua SSOT do avatar/top-down.
 return{pos:{x,y,z},heading:normalizarRumo(heading),velocidade:0,esterco:0,ocupado:false,config};}
export function podeEntrar(v,jogador,raio=2.6,deltaYMax=DELTA_Y_ENTRADA_MAX_M){
 // Raio/deltaY absurdos (Infinity/1e308) derrotavam o gate V5: entrar
 // de 10 km ou de 1 km acima teleportava p/ dentro do carro. Gate
 // fail-closed: parametro fora da faixa generosa nao entra, e posicao
 // fora do mundo (teto SSOT) tambem nao — mesmo com os dois coincidentes.
 const posOk=p=>[p[0],p[2]].every(c=>Number.isFinite(c)
   &&Math.abs(c)<=VEICULO_LIMITES.coordMaxM)
  &&Number.isFinite(p[1])&&Math.abs(p[1])<=VEICULO_LIMITES.alturaMaxM;
 // Fotografia unica: getter mutante nao valida um ponto e mede outro.
 const pos=ler(v,'pos');
 const carro=[ler(pos,'x'),ler(pos,'y'),ler(pos,'z')];
 const jog=[ler(jogador,0),ler(jogador,1),ler(jogador,2)];
 // Ocupado so vale booleano de verdade: 'false' coagido (URL/save)
 // bloqueava a entrada e, pior, o passoVeiculo dirigia o carro vazio.
 if(!pos||ler(v,'ocupado')===true||!posOk(carro)||!posOk(jog)
  ||!Number.isFinite(raio)||raio<0||raio>VEICULO_LIMITES.raioEntradaMaxM
  ||!Number.isFinite(deltaYMax)||deltaYMax<0
  ||deltaYMax>VEICULO_LIMITES.deltaYEntradaMaxM)return false;
 return Math.abs(carro[1]-jog[1])<=deltaYMax
  &&Math.hypot(carro[0]-jog[0],carro[2]-jog[2])<=raio;}
// Transicoes explicitas e idempotentes (V3/V7): entrar/sair devolvem
// {ok,motivo} — nunca toggle simetrico, cujo chamador nao sabe se entrou
// ou saiu (restore de save declarava 'veiculo' com o jogador a pe).
// Velocidade/esterco zeram na transicao: residuo congelado fazia o carro
// vazio mostrar speedKmh>0 e arrancar sozinho ao reentrar.
export function entrar(v){
 if(!v||typeof v!=='object')return{ok:false,motivo:'sem-veiculo'};
 if(ler(v,'ocupado')===true)return{ok:true,motivo:'ja-ocupado'};
 escrever(v,'ocupado',true);escrever(v,'velocidade',0);
 escrever(v,'esterco',0);return{ok:true,motivo:null};}
// Ponto lateral de saida (lado +1/-1), sem comprometer estado: quem chama
// valida chao/obstaculo/trafego e o Y amostrado antes de sair() (V5).
export function pontoSaidaVeiculo(v,lado=1){
 const heading=normalizarRumo(finito(ler(v,'heading'),0));
 const r={x:Math.cos(heading),z:-Math.sin(heading)};
 const pos=ler(v,'pos');
 // Finito nao basta: posicao mutada/restaurada absurda (1e308)
 // saia crua no ponto de saida (e no posicao do sair), pondo o
 // jogador fora do mundo — era o elo restante dos tetos SSOT ja
 // fechados em podeEntrar/passo/chase. Fora do teto vale a origem
 // saneada, mesma regua da cameraChase.
 const coord=(valor,teto)=>Number.isFinite(valor)&&Math.abs(valor)<=teto?valor:0;
 const px=coord(ler(pos,'x'),VEICULO_LIMITES.coordMaxM);
 const py=coord(ler(pos,'y'),VEICULO_LIMITES.alturaMaxM);
 const pz=coord(ler(pos,'z'),VEICULO_LIMITES.coordMaxM);
 const largura=ler(ler(v,'config'),'largura');
 // Sem largura do asset nao ha lateral provada: vale a posicao do
 // carro saneada, nunca ponto NaN no snapshot/restore.
 if(!(Number.isFinite(largura)&&largura>0
   &&largura<=VEICULO_LIMITES.dimensaoMaxM))return[px,py,pz];
 const d=(lado<0?-1:1)*(largura/2+0.7);
 return[px+r.x*d,py,pz+r.z*d];}
export function sair(v){
 if(!v||typeof v!=='object')
  return{ok:false,motivo:'sem-veiculo',posicao:null};
 if(ler(v,'ocupado')!==true)return{ok:true,motivo:'ja-fora',posicao:null};
 // Velocidade nao-finita nao e parado provado: NaN passava na
 // comparacao e o jogador saia de carro em estado quebrado.
 const velocidade=ler(v,'velocidade');
 if(!Number.isFinite(velocidade)||Math.abs(velocidade)>0.5)
  return{ok:false,motivo:'em-movimento',posicao:null};
 const posicao=pontoSaidaVeiculo(v,1);
 escrever(v,'ocupado',false);escrever(v,'velocidade',0);
 escrever(v,'esterco',0);
 return{ok:true,motivo:null,posicao};}
// Segmento XZ cruza AABB (bounds [[lo],[hi]])? Entrada atraves de fachada
// (V5): jogador a <raio do carro mas do outro lado da parede nao entra.
// Y: so bloqueia se a faixa vertical do obstaculo alcanca jogador/carro.
export function segmentoCruzaObstaculo(a,b,bounds,margem=0){
 if(!bounds)return false;
 // Bounds nao-lista (objeto/numero do dado quebrado) lancava na
 // desestruturacao em vez do fail-closed dos bounds invalidos.
 if(!ehArray(bounds))return true;
 // Fotografia unica de cada ponto: getter mutante nao valida uma
 // geometria e cruza outra.
 const foto=p=>[ler(p,0),ler(p,1),ler(p,2)];
 const lo=foto(ler(bounds,0)),hi=foto(ler(bounds,1));
 a=foto(a);b=foto(b);
 // Bounds/pontos invalidos: fail-closed explicito (bloqueia a entrada
 // atraves da fachada) em vez do true acidental das comparacoes NaN.
 const pontoOk=p=>p.every(Number.isFinite);
 if(!pontoOk(a)||!pontoOk(b)||!pontoOk(lo)||!pontoOk(hi)
  ||!Number.isFinite(margem)||margem<0)return true;
 const yMin=Math.min(a[1],b[1]),yMax=Math.max(a[1],b[1]);
 if(hi[1]<=yMin||lo[1]>yMax+2)return false;
 let t0=0,t1=1;
 for(const eixo of [0,2]){
  const d=b[eixo]-a[eixo],mn=lo[eixo]-margem,mx=hi[eixo]+margem;
  if(Math.abs(d)<1e-9){if(a[eixo]<mn||a[eixo]>mx)return false;continue;}
  let ta=(mn-a[eixo])/d,tb=(mx-a[eixo])/d;if(ta>tb)[ta,tb]=[tb,ta];
  t0=Math.max(t0,ta);t1=Math.min(t1,tb);if(t0>t1)return false;}
 return true;}
export function passoVeiculo(v,entrada={},dt,sampleGround){
 // Fotografia unica do estado/entrada/config: getter hostil ou
 // mutante nao derruba o passo nem valida um carro e dirige outro;
 // escrita protegida no fim (estado congelado devolve a saida).
 const cBruta=ler(v,'config');
 const c={};
 for(const nome of Object.keys(VEICULO_PADRAO))c[nome]=ler(cBruta,nome);
 const pos=ler(v,'pos');
 const px=ler(pos,'x'),py=ler(pos,'y'),pz=ler(pos,'z');
 if(ler(v,'ocupado')!==true){
  escrever(v,'velocidade',0);escrever(v,'esterco',0);
  return{ok:true,parado:true};}
 // dt NaN/negativo envenenava pos/heading p/ sempre e dt gigante
 // atravessava parede fina num passo so (anti-tunel e do adaptador,
 // mas o nucleo nao pode confiar): teto 1/20, igual ao jogador.
 dt=Math.max(0,Math.min(0.05,finito(dt,0)));
 // Posicao/config mutadas p/ absurdo fora da criacao (restore/save/
 // dado) passavam so com finito: pos 1e308 dirigia fora do mundo e
 // aceleracao/velMax 1e308 com distanciaEixos ~0 teleportava o carro
 // ~1e305 m num passo. Mesmos tetos SSOT da criacao, fail-closed.
 const posValida=[px,pz].every(coord=>
   Number.isFinite(coord)&&Math.abs(coord)<=VEICULO_LIMITES.coordMaxM)
  &&Number.isFinite(py)&&Math.abs(py)<=VEICULO_LIMITES.alturaMaxM;
 const configValida=!!cBruta&&Object.keys(VEICULO_PADRAO).every(nome=>{
  const [minimo,maximo]=VEICULO_LIMITES.config[nome];
  return Number.isFinite(c[nome])&&c[nome]>=minimo&&c[nome]<=maximo;});
 let heading=ler(v,'heading');
 if(!posValida||!Number.isFinite(heading)||!configValida){
  escrever(v,'velocidade',0);escrever(v,'esterco',0);
  return{ok:false,motivo:'estado-invalido'};}
 // Heading mutado/restaurado p/ absurdo fora da criacao: normaliza
 // antes do yawRate, senao o passo soma em 1e308 e nunca gira.
 heading=normalizarRumo(heading);
 // Velocidade mutada/restaurada fora do dominio que o passo produz
 // ([-reMax,velMax]) saturava no teto: 1e308 sem acelerador arrancava
 // a velMax e -1e308 a re cheia. Fora do dominio vale o parado
 // declarado, mesma semantica do nao-finito; bordas exatas seguem.
 const velocidadeBruta=ler(v,'velocidade');
 let velocidade=Number.isFinite(velocidadeBruta)
  &&velocidadeBruta>=-c.reMax&&velocidadeBruta<=c.velMax
  ?velocidadeBruta:0;
 // Esterco mutado p/ absurdo fora do nucleo ficava preso (a taxa de
 // 3 rad/s nunca alcanca 1e308) e tan() envenenava o heading.
 let esterco=Math.max(-c.estercoMax,
  Math.min(c.estercoMax,finito(ler(v,'esterco'),0)));
 // Entrada coagida ('false' truthy de URL/save) acelerava/estercava
 // sozinha: comando so vale booleano de verdade, como nos demais gates.
 const acelerar=ler(entrada,'acelerar')===true;
 const frear=ler(entrada,'frear')===true;
 const freioMao=ler(entrada,'freioMao')===true;
 const alvoEsterco=(ler(entrada,'esquerda')===true?1:0)
  -(ler(entrada,'direita')===true?1:0);
 esterco+=Math.max(-3*dt,Math.min(3*dt,alvoEsterco*c.estercoMax-esterco));
 if(acelerar)velocidade+=c.aceleracao*dt;
 if(frear)velocidade-=(velocidade>0.2?c.freio:c.aceleracao*0.7)*dt;
 if(freioMao)velocidade*=Math.max(0,1-4*dt);
 velocidade-=velocidade*c.arrasto*dt*0.12;
 velocidade=Math.max(-c.reMax,Math.min(c.velMax,velocidade));
 if(!acelerar&&!frear&&Math.abs(velocidade)<0.05)velocidade=0;
 const yawRate=velocidade/c.distanciaEixos*Math.tan(esterco);
 const novoHeading=normalizarRumo(heading+yawRate*dt);
 const nx=px+Math.sin(novoHeading)*velocidade*dt;
 const nz=pz+Math.cos(novoHeading)*velocidade*dt;
 // Sampler que lanca (setor malformado) ou nao-funcao derrubava o
 // passo inteiro com a velocidade ja mutada, em vez do sem-chao
 // declarado que amostra null/absurda ja produzia.
 let y=py;
 if(sampleGround!=null){
  try{y=typeof sampleGround==='function'?sampleGround(nx,nz):null;}
  catch{y=null;}
 }
 const gravar=(velFinal)=>{
  escrever(v,'esterco',esterco);escrever(v,'velocidade',velFinal);};
 if(y==null||!Number.isFinite(y)||Math.abs(y)>VEICULO_LIMITES.alturaMaxM){
  gravar(0);return{ok:false,motivo:'sem-chao'};}
 if(Math.abs(y-py)>0.9){gravar(0);return{ok:false,motivo:'degrau'};}
 // Destino alem do teto nao commita: senao o passo seguinte nasce
 // estado-invalido com o carro ja fora do mundo.
 if(Math.abs(nx)>VEICULO_LIMITES.coordMaxM
  ||Math.abs(nz)>VEICULO_LIMITES.coordMaxM){
  gravar(0);return{ok:false,motivo:'estado-invalido'};}
 escrever(v,'heading',novoHeading);
 escrever(v,'pos',{x:nx,y,z:nz});gravar(velocidade);
 return{ok:true,velocidade,heading:novoHeading};
}
// Resolucao de contato por PENETRACAO (profundidade por contato, m):
// bloqueia so o passo que AUMENTA a penetracao de algum contato. Estado
// ja sobreposto (carro IA encostou, spawn/restore dentro) escapa
// dirigindo para longe ou deslizando tangencial (penetracao igual ou
// menor); dirigir para dentro continua bloqueado. Sem isto, reversao
// total vira soft-lock: sair do raio exige um passo maior que a
// distancia ate a borda, impossivel partindo do zero.
export function resolverContatoVeiculo(antes={},depois={}){
 const bloqueios=[];
 // Profundidade NaN/negativa nao e contato provado nem penetracao:
 // ignorada nomeada no calculo (antes passava e devolvia NaN).
 const profOk=p=>Number.isFinite(p)&&p>0?p:0;
 // Fotografia unica por id: getter hostil/mutante nao derruba a
 // resolucao nem valida uma penetracao e publica outra.
 const foto=m=>{
  const mapa=new Map();
  let chaves=[];try{chaves=Object.keys(m??{});}catch{chaves=[];}
  for(const id of chaves)mapa.set(id,profOk(ler(m,id)));
  return mapa;};
 const antesFoto=foto(antes),depoisFoto=foto(depois);
 for(const [id,prof] of depoisFoto)
  if(prof>(antesFoto.get(id)??0)+1e-9)bloqueios.push(id);
 // Maximo por laco, sem spread: mapa de contatos grande (cidade/
 // tier maior, mais colisores ao redor) estourava a pilha de
 // argumentos do Math.max(...values) com RangeError cru no frame.
 const penetracao=mapa=>{let maior=0;
  for(const prof of mapa.values())if(prof>maior)maior=prof;
  return maior;};
 return{permitido:bloqueios.length===0,bloqueios,
  penetracaoAntes:penetracao(antesFoto),
  penetracaoDepois:penetracao(depoisFoto)};
}
// Chase cam da 3a pessoa dirigindo: posicao atras do heading do carro com
// heading da camera suavizado (taxa 9/s, filtra tremor de esterco sem ficar
// de lado na curva), distancia/altura crescem com a velocidade e o alvo de
// olhar antecipa a rua a frente (0,35 s, teto 6 m, sinal da velocidade:
// de re olha para tras). Sem opcoes, headingCam nasce no heading do carro.
//
// Camera de re dedicada (rodada 6): blend `re` 0..1 guardado pelo chamador
// (igual ao headingCam). Engata andando de re abaixo de -0,8 m/s e so
// desengata andando para frente acima de +0,8 m/s (histerese: parar no
// meio da manobra de estacionar nao fica balancando a camera). A fase
// avanca linear (1,2 s p/ engatar, 1,0 s p/ voltar) e o giro de 180 graus
// usa smoothstep da fase: comeca e termina devagar, sem salto nem na ida
// nem na volta, inclusive revertendo no meio do giro. No meio do arco a
// camera aproxima (dolly -35%) para nao varrer a rua vizinha; de re ela
// fica mais perto e mais baixa (7,2 m/2,6 m nos padroes) olhando para
// tras do carro. Com re=0 o resultado e identico ao de antes da rodada 6.
//
// Lado do giro pelo esterco (rodada 7): o lado e escolhido uma vez, no
// quadro em que o engate comeca (re=0 e alvo=1), e fica travado ate a
// camera voltar de vez (re=0) — virar o volante no meio da manobra, parar
// ou desengatar nao troca o lado, entao nao balanca. De re, a traseira
// varre para o lado oposto ao sinal do esterco (yawRate troca de sinal com
// a velocidade), e a camera gira por esse mesmo lado: esterco positivo
// pede ladoRe=-1, negativo pede +1. Esterco pequeno (<=0,08, ~15% do max)
// nao decide: mantem o lado anterior guardado, ou +1 (lado fixo da
// rodada 6) se nao houver anterior. `ladoRe` e estado do chamador, igual
// a `re`/`headingCam`; sem ele o comportamento e o da rodada 6.
export function cameraChase(v,distancia=8.5,altura=3.2,opcoes={}){
 // Velocidade/distancia/altura/dt invalidos geravam pos/alvo NaN e a
 // camera sumia: caem no neutro/padrao declarado. Finito absurdo idem:
 // distancia/altura 1e308 punham a camera a 1e308 m do carro.
 // Fotografia unica do carro/opcoes: getter hostil/mutante nao
 // derruba a chase nem valida um carro e enquadra outro; posicao
 // ilegivevel/absurda vale origem saneada, nunca camera NaN.
 const velocidade=finito(ler(v,'velocidade'),0),velAbs=Math.abs(velocidade);
 const posBruta=ler(v,'pos');
 const coord=(valor,teto)=>Number.isFinite(valor)&&Math.abs(valor)<=teto?valor:0;
 const px=coord(ler(posBruta,'x'),VEICULO_LIMITES.coordMaxM);
 const py=coord(ler(posBruta,'y'),VEICULO_LIMITES.alturaMaxM);
 const pz=coord(ler(posBruta,'z'),VEICULO_LIMITES.coordMaxM);
 const estercoBruto=ler(v,'esterco'),headingBruto=ler(v,'heading');
 distancia=Number.isFinite(distancia)&&distancia>0
  &&distancia<=VEICULO_LIMITES.chaseDistanciaMaxM?distancia:8.5;
 altura=Number.isFinite(altura)&&altura>0
  &&altura<=VEICULO_LIMITES.chaseAlturaMaxM?altura:3.2;
 // null = padrao declarado; so campos conhecidos, lidos uma vez.
 const dtOpcoes=Math.max(0,Math.min(0.25,finito(ler(opcoes,'dt'),0)));
 const reBruto=ler(opcoes,'re'),ladoReBruto=ler(opcoes,'ladoRe');
 const headingCamBruto=ler(opcoes,'headingCam');
 let re=Math.max(0,Math.min(1,Number.isFinite(reBruto)?reBruto:0));
 const alvoRe=velocidade<-0.8?1:velocidade>0.8?0:(re>0?1:0);
 let ladoRe=ladoReBruto===-1||ladoReBruto===1?ladoReBruto:0;
 if(re===0&&alvoRe===1){
  const esterco=Number.isFinite(estercoBruto)?estercoBruto:0;
  ladoRe=esterco>0.08?-1:esterco<-0.08?1:(ladoRe||1);
 }
 if(!ladoRe)ladoRe=1;
 if(dtOpcoes>0&&alvoRe!==re){
  const passo=dtOpcoes/(alvoRe>re?1.2:1.0);
  re=Math.max(0,Math.min(1,re+Math.sign(alvoRe-re)*passo));
 }
 const ease=re*re*(3-2*re);
 const distFrente=distancia+Math.min(4,velAbs*0.18);
 const altFrente=altura+Math.min(1.2,velAbs*0.05);
 const dist=(distFrente+(Math.max(6,distancia-1.3)-distFrente)*ease)*(1-0.35*Math.sin(Math.PI*re));
 const alt=altFrente+(Math.max(2.2,altura-0.6)-altFrente)*ease;
 // Heading do carro/da camera absurdos (1e308) ficavam presos: a
 // suavizacao somava em 1e308 e o headingCam guardado nunca girava.
 const headingVeiculo=normalizarRumo(finito(headingBruto,0));
 let headingCam=normalizarRumo(Number.isFinite(headingCamBruto)
  ?headingCamBruto:headingVeiculo);
 if(dtOpcoes>0){const diff=Math.atan2(Math.sin(headingVeiculo-headingCam),Math.cos(headingVeiculo-headingCam));headingCam=normalizarRumo(headingCam+diff*(1-Math.exp(-dtOpcoes*9)));}
 const headingPos=headingCam+ladoRe*Math.PI*ease;
 const antecipacao=Math.max(-6,Math.min(6,velocidade*0.35));
 const tras=2+Math.min(3,velAbs*0.5);
 const alvoFrente=[px+Math.sin(headingVeiculo)*antecipacao,py+1.1,pz+Math.cos(headingVeiculo)*antecipacao];
 const alvoRePos=[px-Math.sin(headingVeiculo)*tras,py+1.0,pz-Math.cos(headingVeiculo)*tras];
 return{pos:[px-Math.sin(headingPos)*dist,py+alt,pz-Math.cos(headingPos)*dist],
  alvo:alvoFrente.map((c,i)=>c+(alvoRePos[i]-c)*ease),
  headingCam,distancia:dist,altura:alt,antecipacao,re,cameraRe:re>=0.999,ladoRe};
}
export function resetVeiculo(v,spawn){
 // Spawn invalido nao pode envenenar o estado no reset (recuperacao):
 // componente nao-finita ou absurda mantem a posicao atual / heading 0.
 if(!v||typeof v!=='object')return;
 const s=ehArray(spawn)?spawn:[];
 const posAtual=ler(v,'pos');
 // O fallback tambem precisa provar o teto: posicao atual mutada/
 // restaurada absurda (1e308) era mantida crua quando o spawn vinha
 // invalido, embora saida/chase/passo ja a tratassem como fora do
 // mundo. Atual valida segue exata; invalida vale a origem saneada.
 const dentro=(valor,teto,atual)=>Number.isFinite(valor)&&Math.abs(valor)<=teto?valor
  :Number.isFinite(atual)&&Math.abs(atual)<=teto?atual:0;
 escrever(v,'pos',{x:dentro(ler(s,0),VEICULO_LIMITES.coordMaxM,ler(posAtual,'x')),
  y:dentro(ler(s,1),VEICULO_LIMITES.alturaMaxM,ler(posAtual,'y')),
  z:dentro(ler(s,2),VEICULO_LIMITES.coordMaxM,ler(posAtual,'z'))});
 escrever(v,'heading',normalizarRumo(finito(ler(s,3),0)));
 escrever(v,'velocidade',0);escrever(v,'esterco',0);}
