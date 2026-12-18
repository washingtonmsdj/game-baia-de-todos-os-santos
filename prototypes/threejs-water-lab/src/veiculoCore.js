// Núcleo engine-neutro do veículo dirigível mínimo (Bay of All Saints).
// Sem Three/Rapier: estado em metros/radianos, chão via callback sampleGround(x,z)->y|null.
// Heading: frente = (sin(heading), cos(heading)) em XZ, igual ao yaw do runtime Three.js.
import {normalizarRumo} from './avatarAnimCore.js';
// SSOT de dimensoes (V8): comprimento/largura/altura vem SEMPRE do asset
// (public/assets/vehicles/car-v14.json, dimensions_m) via quem cria —
// nenhum default aqui, senao teste/lab prova dirigibilidade com outro
// carro em silencio. VEICULO_PADRAO guarda so dinamica declarada.
export const VEICULO_PADRAO={distanciaEixos:2.7,aceleracao:7,freio:12,reMax:6,velMax:28,arrasto:0.6,estercoMax:0.55};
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
 config:Object.freeze({distanciaEixos:[0.5,15],
  aceleracao:[0,50],freio:[0,50],reMax:[0,30],velMax:[0,80],
  arrasto:[0,10],estercoMax:[0,1.2]})});
const finito=(v,padrao)=>Number.isFinite(v)?v:padrao;
export function criarVeiculo(opcoes={}){
 const {x=0,y=0,z=0,heading=0,comprimento,largura,altura,...cfg}=opcoes??{}; // null = sem dimensoes: reprova nomeado abaixo, nao TypeError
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
 const config={...VEICULO_PADRAO,comprimento,largura,altura,...cfg};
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
 const posOk=p=>p&&[p[0],p[2]].every(c=>Number.isFinite(c)
   &&Math.abs(c)<=VEICULO_LIMITES.coordMaxM)
  &&Number.isFinite(p[1])&&Math.abs(p[1])<=VEICULO_LIMITES.alturaMaxM;
 // Ocupado so vale booleano de verdade: 'false' coagido (URL/save)
 // bloqueava a entrada e, pior, o passoVeiculo dirigia o carro vazio.
 if(!v?.pos||v.ocupado===true||!posOk([v.pos.x,v.pos.y,v.pos.z])||!posOk(jogador)
  ||!Number.isFinite(raio)||raio<0||raio>VEICULO_LIMITES.raioEntradaMaxM
  ||!Number.isFinite(deltaYMax)||deltaYMax<0
  ||deltaYMax>VEICULO_LIMITES.deltaYEntradaMaxM)return false;
 return Math.abs(v.pos.y-jogador[1])<=deltaYMax
  &&Math.hypot(v.pos.x-jogador[0],v.pos.z-jogador[2])<=raio;}
// Transicoes explicitas e idempotentes (V3/V7): entrar/sair devolvem
// {ok,motivo} — nunca toggle simetrico, cujo chamador nao sabe se entrou
// ou saiu (restore de save declarava 'veiculo' com o jogador a pe).
// Velocidade/esterco zeram na transicao: residuo congelado fazia o carro
// vazio mostrar speedKmh>0 e arrancar sozinho ao reentrar.
export function entrar(v){
 if(v.ocupado===true)return{ok:true,motivo:'ja-ocupado'};
 v.ocupado=true;v.velocidade=0;v.esterco=0;return{ok:true,motivo:null};}
// Ponto lateral de saida (lado +1/-1), sem comprometer estado: quem chama
// valida chao/obstaculo/trafego e o Y amostrado antes de sair() (V5).
export function pontoSaidaVeiculo(v,lado=1){
 const heading=normalizarRumo(v.heading);
 const r={x:Math.cos(heading),z:-Math.sin(heading)};
 const d=(lado<0?-1:1)*(v.config.largura/2+0.7);
 return[v.pos.x+r.x*d,v.pos.y,v.pos.z+r.z*d];}
export function sair(v){
 if(v.ocupado!==true)return{ok:true,motivo:'ja-fora',posicao:null};
 // Velocidade nao-finita nao e parado provado: NaN passava na
 // comparacao e o jogador saia de carro em estado quebrado.
 if(!Number.isFinite(v.velocidade)||Math.abs(v.velocidade)>0.5)
  return{ok:false,motivo:'em-movimento',posicao:null};
 const posicao=pontoSaidaVeiculo(v,1);
 v.ocupado=false;v.velocidade=0;v.esterco=0;
 return{ok:true,motivo:null,posicao};}
// Segmento XZ cruza AABB (bounds [[lo],[hi]])? Entrada atraves de fachada
// (V5): jogador a <raio do carro mas do outro lado da parede nao entra.
// Y: so bloqueia se a faixa vertical do obstaculo alcanca jogador/carro.
export function segmentoCruzaObstaculo(a,b,bounds,margem=0){
 if(!bounds)return false;
 // Bounds nao-lista (objeto/numero do dado quebrado) lancava na
 // desestruturacao em vez do fail-closed dos bounds invalidos.
 if(!Array.isArray(bounds))return true;
 const [lo,hi]=bounds;
 // Bounds/pontos invalidos: fail-closed explicito (bloqueia a entrada
 // atraves da fachada) em vez do true acidental das comparacoes NaN.
 const pontoOk=p=>Array.isArray(p)&&[p[0],p[1],p[2]].every(Number.isFinite);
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
 const c=v.config;if(v.ocupado!==true){v.velocidade=0;v.esterco=0;return{ok:true,parado:true};}
 // dt NaN/negativo envenenava pos/heading p/ sempre e dt gigante
 // atravessava parede fina num passo so (anti-tunel e do adaptador,
 // mas o nucleo nao pode confiar): teto 1/20, igual ao jogador.
 dt=Math.max(0,Math.min(0.05,finito(dt,0)));
 // Posicao/config mutadas p/ absurdo fora da criacao (restore/save/
 // dado) passavam so com finito: pos 1e308 dirigia fora do mundo e
 // aceleracao/velMax 1e308 com distanciaEixos ~0 teleportava o carro
 // ~1e305 m num passo. Mesmos tetos SSOT da criacao, fail-closed.
 const posValida=[v.pos?.x,v.pos?.z].every(coord=>
   Number.isFinite(coord)&&Math.abs(coord)<=VEICULO_LIMITES.coordMaxM)
  &&Number.isFinite(v.pos?.y)
  &&Math.abs(v.pos.y)<=VEICULO_LIMITES.alturaMaxM;
 const configValida=!!c&&Object.keys(VEICULO_PADRAO).every(nome=>{
  const [minimo,maximo]=VEICULO_LIMITES.config[nome];
  return Number.isFinite(c[nome])&&c[nome]>=minimo&&c[nome]<=maximo;});
 if(!posValida||!Number.isFinite(v.heading)||!configValida){
  v.velocidade=0;v.esterco=0;return{ok:false,motivo:'estado-invalido'};}
 // Heading mutado/restaurado p/ absurdo fora da criacao: normaliza
 // antes do yawRate, senao o passo soma em 1e308 e nunca gira.
 v.heading=normalizarRumo(v.heading);
 // Velocidade mutada/restaurada fora do dominio que o passo produz
 // ([-reMax,velMax]) saturava no teto: 1e308 sem acelerador arrancava
 // a velMax e -1e308 a re cheia. Fora do dominio vale o parado
 // declarado, mesma semantica do nao-finito; bordas exatas seguem.
 v.velocidade=Number.isFinite(v.velocidade)
  &&v.velocidade>=-c.reMax&&v.velocidade<=c.velMax?v.velocidade:0;
 // Esterco mutado p/ absurdo fora do nucleo ficava preso (a taxa de
 // 3 rad/s nunca alcanca 1e308) e tan() envenenava o heading.
 v.esterco=Math.max(-c.estercoMax,Math.min(c.estercoMax,finito(v.esterco,0)));
 entrada=entrada??{};
 // Entrada coagida ('false' truthy de URL/save) acelerava/esterçava
 // sozinha: comando so vale booleano de verdade, como nos demais gates.
 const acelerar=entrada.acelerar===true,frear=entrada.frear===true;
 const alvoEsterco=(entrada.esquerda===true?1:0)-(entrada.direita===true?1:0);
 v.esterco+=Math.max(-3*dt,Math.min(3*dt,alvoEsterco*c.estercoMax-v.esterco));
 if(acelerar)v.velocidade+=c.aceleracao*dt;
 if(frear)v.velocidade-=(v.velocidade>0.2?c.freio:c.aceleracao*0.7)*dt;
 if(entrada.freioMao===true)v.velocidade*=Math.max(0,1-4*dt);
 v.velocidade-=v.velocidade*c.arrasto*dt*0.12;
 v.velocidade=Math.max(-c.reMax,Math.min(c.velMax,v.velocidade));
 if(!acelerar&&!frear&&Math.abs(v.velocidade)<0.05)v.velocidade=0;
 const yawRate=v.velocidade/c.distanciaEixos*Math.tan(v.esterco);
 const novoHeading=normalizarRumo(v.heading+yawRate*dt);
 const nx=v.pos.x+Math.sin(novoHeading)*v.velocidade*dt;
 const nz=v.pos.z+Math.cos(novoHeading)*v.velocidade*dt;
 // Sampler que lanca (setor malformado) ou nao-funcao derrubava o
 // passo inteiro com a velocidade ja mutada, em vez do sem-chao
 // declarado que amostra null/absurda ja produzia.
 let y=v.pos.y;
 if(sampleGround!=null){
  try{y=typeof sampleGround==='function'?sampleGround(nx,nz):null;}
  catch{y=null;}
 }
 if(y==null||!Number.isFinite(y)||Math.abs(y)>VEICULO_LIMITES.alturaMaxM){
  v.velocidade=0;return{ok:false,motivo:'sem-chao'};}
 if(Math.abs(y-v.pos.y)>0.9){v.velocidade=0;return{ok:false,motivo:'degrau'};}
 // Destino alem do teto nao commita: senao o passo seguinte nasce
 // estado-invalido com o carro ja fora do mundo.
 if(Math.abs(nx)>VEICULO_LIMITES.coordMaxM
  ||Math.abs(nz)>VEICULO_LIMITES.coordMaxM){
  v.velocidade=0;return{ok:false,motivo:'estado-invalido'};}
 v.heading=novoHeading;v.pos={x:nx,y,z:nz};return{ok:true,velocidade:v.velocidade,heading:v.heading};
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
 for(const [id,prof] of Object.entries(depois??{}))
  if(profOk(prof)>profOk(antes?.[id])+1e-9)bloqueios.push(id);
 const penetracao=m=>Math.max(0,...Object.values(m??{}).map(profOk));
 return{permitido:bloqueios.length===0,bloqueios,
  penetracaoAntes:penetracao(antes),penetracaoDepois:penetracao(depois)};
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
 const velocidade=finito(v.velocidade,0),velAbs=Math.abs(velocidade);
 distancia=Number.isFinite(distancia)&&distancia>0
  &&distancia<=VEICULO_LIMITES.chaseDistanciaMaxM?distancia:8.5;
 altura=Number.isFinite(altura)&&altura>0
  &&altura<=VEICULO_LIMITES.chaseAlturaMaxM?altura:3.2;
 opcoes=opcoes??{}; // null = padrao declarado (spread de null passa, ler .dt nao)
 opcoes={...opcoes,dt:Math.max(0,Math.min(0.25,finito(opcoes.dt,0)))};
 let re=Math.max(0,Math.min(1,Number.isFinite(opcoes.re)?opcoes.re:0));
 const alvoRe=velocidade<-0.8?1:velocidade>0.8?0:(re>0?1:0);
 let ladoRe=opcoes.ladoRe===-1||opcoes.ladoRe===1?opcoes.ladoRe:0;
 if(re===0&&alvoRe===1){
  const esterco=Number.isFinite(v.esterco)?v.esterco:0;
  ladoRe=esterco>0.08?-1:esterco<-0.08?1:(ladoRe||1);
 }
 if(!ladoRe)ladoRe=1;
 if(opcoes.dt>0&&alvoRe!==re){
  const passo=opcoes.dt/(alvoRe>re?1.2:1.0);
  re=Math.max(0,Math.min(1,re+Math.sign(alvoRe-re)*passo));
 }
 const ease=re*re*(3-2*re);
 const distFrente=distancia+Math.min(4,velAbs*0.18);
 const altFrente=altura+Math.min(1.2,velAbs*0.05);
 const dist=(distFrente+(Math.max(6,distancia-1.3)-distFrente)*ease)*(1-0.35*Math.sin(Math.PI*re));
 const alt=altFrente+(Math.max(2.2,altura-0.6)-altFrente)*ease;
 // Heading do carro/da camera absurdos (1e308) ficavam presos: a
 // suavizacao somava em 1e308 e o headingCam guardado nunca girava.
 const headingVeiculo=normalizarRumo(finito(v.heading,0));
 let headingCam=normalizarRumo(Number.isFinite(opcoes.headingCam)
  ?opcoes.headingCam:headingVeiculo);
 if(opcoes.dt>0){const diff=Math.atan2(Math.sin(headingVeiculo-headingCam),Math.cos(headingVeiculo-headingCam));headingCam=normalizarRumo(headingCam+diff*(1-Math.exp(-opcoes.dt*9)));}
 const headingPos=headingCam+ladoRe*Math.PI*ease;
 const antecipacao=Math.max(-6,Math.min(6,velocidade*0.35));
 const tras=2+Math.min(3,velAbs*0.5);
 const alvoFrente=[v.pos.x+Math.sin(headingVeiculo)*antecipacao,v.pos.y+1.1,v.pos.z+Math.cos(headingVeiculo)*antecipacao];
 const alvoRePos=[v.pos.x-Math.sin(headingVeiculo)*tras,v.pos.y+1.0,v.pos.z-Math.cos(headingVeiculo)*tras];
 return{pos:[v.pos.x-Math.sin(headingPos)*dist,v.pos.y+alt,v.pos.z-Math.cos(headingPos)*dist],
  alvo:alvoFrente.map((c,i)=>c+(alvoRePos[i]-c)*ease),
  headingCam,distancia:dist,altura:alt,antecipacao,re,cameraRe:re>=0.999,ladoRe};
}
export function resetVeiculo(v,spawn){
 // Spawn invalido nao pode envenenar o estado no reset (recuperacao):
 // componente nao-finita ou absurda mantem a posicao atual / heading 0.
 const s=Array.isArray(spawn)?spawn:[];
 const dentro=(valor,teto,atual)=>Number.isFinite(valor)&&Math.abs(valor)<=teto?valor:atual;
 v.pos={x:dentro(s[0],VEICULO_LIMITES.coordMaxM,v.pos.x),
  y:dentro(s[1],VEICULO_LIMITES.alturaMaxM,v.pos.y),
  z:dentro(s[2],VEICULO_LIMITES.coordMaxM,v.pos.z)};
 v.heading=normalizarRumo(finito(s[3],0));v.velocidade=0;v.esterco=0;}
