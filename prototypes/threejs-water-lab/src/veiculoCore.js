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
export function cameraChase(v,distancia=8.5,altura=3.2){return{pos:[v.pos.x-Math.sin(v.heading)*distancia,v.pos.y+altura,v.pos.z-Math.cos(v.heading)*distancia],alvo:[v.pos.x,v.pos.y+1.1,v.pos.z]};}
export function resetVeiculo(v,spawn){v.pos={x:spawn[0],y:spawn[1],z:spawn[2]};v.heading=spawn[3]||0;v.velocidade=0;v.esterco=0;}
