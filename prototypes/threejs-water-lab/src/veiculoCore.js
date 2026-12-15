// Núcleo engine-neutro do veículo dirigível mínimo (Bay of All Saints).
// Sem Three/Rapier: estado em metros/radianos, chão via callback sampleGround(x,z)->y|null.
// Heading: frente = (sin(heading), cos(heading)) em XZ, igual ao yaw do runtime Three.js.
export const VEICULO_PADRAO={comprimento:4.4,largura:1.8,altura:1.45,distanciaEixos:2.7,aceleracao:7,freio:12,reMax:6,velMax:28,arrasto:0.6,estercoMax:0.55};
export function criarVeiculo({x=0,y=0,z=0,heading=0,...cfg}={}){return{pos:{x,y,z},heading,velocidade:0,esterco:0,ocupado:false,config:{...VEICULO_PADRAO,...cfg}};}
export function podeEntrar(v,jogador,raio=2.6){return !v.ocupado&&Math.hypot(v.pos.x-jogador[0],v.pos.z-jogador[2])<=raio;}
export function entrar(v){if(v.ocupado)return false;v.ocupado=true;return true;}
export function sair(v){if(!v.ocupado||Math.abs(v.velocidade)>0.5)return null;v.ocupado=false;const r={x:Math.cos(v.heading),z:-Math.sin(v.heading)};return[v.pos.x+r.x*(v.config.largura/2+0.7),v.pos.y,v.pos.z+r.z*(v.config.largura/2+0.7)];}
export function passoVeiculo(v,entrada,dt,sampleGround){
 const c=v.config;if(!v.ocupado){v.velocidade=0;return{ok:true,parado:true};}
 const alvoEsterco=(entrada.esquerda?1:0)-(entrada.direita?1:0);
 v.esterco+=Math.max(-3*dt,Math.min(3*dt,alvoEsterco*c.estercoMax-v.esterco));
 if(entrada.acelerar)v.velocidade+=c.aceleracao*dt;
 if(entrada.frear)v.velocidade-=(v.velocidade>0.2?c.freio:c.aceleracao*0.7)*dt;
 if(entrada.freioMao)v.velocidade*=Math.max(0,1-4*dt);
 v.velocidade-=v.velocidade*c.arrasto*dt*0.12;
 v.velocidade=Math.max(-c.reMax,Math.min(c.velMax,v.velocidade));
 if(!entrada.acelerar&&!entrada.frear&&Math.abs(v.velocidade)<0.05)v.velocidade=0;
 const yawRate=v.velocidade/c.distanciaEixos*Math.tan(v.esterco);
 const novoHeading=v.heading+yawRate*dt;
 const nx=v.pos.x+Math.sin(novoHeading)*v.velocidade*dt;
 const nz=v.pos.z+Math.cos(novoHeading)*v.velocidade*dt;
 const y=sampleGround?sampleGround(nx,nz):v.pos.y;
 if(y==null||!Number.isFinite(y)){v.velocidade=0;return{ok:false,motivo:'sem-chao'};}
 if(Math.abs(y-v.pos.y)>0.9){v.velocidade=0;return{ok:false,motivo:'degrau'};}
 v.heading=novoHeading;v.pos={x:nx,y,z:nz};return{ok:true,velocidade:v.velocidade,heading:v.heading};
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
 const velocidade=v.velocidade??0,velAbs=Math.abs(velocidade);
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
 let headingCam=Number.isFinite(opcoes.headingCam)?opcoes.headingCam:v.heading;
 if(opcoes.dt>0){const diff=Math.atan2(Math.sin(v.heading-headingCam),Math.cos(v.heading-headingCam));headingCam+=diff*(1-Math.exp(-opcoes.dt*9));}
 const headingPos=headingCam+ladoRe*Math.PI*ease;
 const antecipacao=Math.max(-6,Math.min(6,velocidade*0.35));
 const tras=2+Math.min(3,velAbs*0.5);
 const alvoFrente=[v.pos.x+Math.sin(v.heading)*antecipacao,v.pos.y+1.1,v.pos.z+Math.cos(v.heading)*antecipacao];
 const alvoRePos=[v.pos.x-Math.sin(v.heading)*tras,v.pos.y+1.0,v.pos.z-Math.cos(v.heading)*tras];
 return{pos:[v.pos.x-Math.sin(headingPos)*dist,v.pos.y+alt,v.pos.z-Math.cos(headingPos)*dist],
  alvo:alvoFrente.map((c,i)=>c+(alvoRePos[i]-c)*ease),
  headingCam,distancia:dist,altura:alt,antecipacao,re,cameraRe:re>=0.999,ladoRe};
}
export function resetVeiculo(v,spawn){v.pos={x:spawn[0],y:spawn[1],z:spawn[2]};v.heading=spawn[3]||0;v.velocidade=0;v.esterco=0;}
