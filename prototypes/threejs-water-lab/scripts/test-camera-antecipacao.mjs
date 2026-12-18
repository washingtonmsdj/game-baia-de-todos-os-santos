// Antecipacao de camera (rodada 4): look-ahead do top-down e chase cam de
// 3a pessoa seguindo o heading do carro, provados por simulacao com numeros
// de erro de perseguicao antes/depois a velocidades reais.
import * as THREE from 'three';
import { createTopDownCamera, antecipacaoTopDown } from '../src/cameraTopDown.js';
import { criarVeiculo, cameraChase } from '../src/veiculoCore.js';
let ok=0,bad=0; const check=(n,c)=>{c?ok++:bad++;console.log(c?'ok':'FAIL',n);};
const r2=(v)=>Math.round(v*100)/100;

// --- top-down: alvo em linha reta a velocidade constante ---
function simTopDown(v,dt,tempo,segundos=8){
  const camera=new THREE.PerspectiveCamera(68,1.6,.08,1100);
  const top=createTopDownCamera({camera,domElement:null,antecipacaoTempo:tempo});
  top.toggle([0,68,0]);
  let x=0;
  for(let i=0;i<segundos/dt;i++){ x=v*(i+1)*dt; top.update(dt,[x,68,0]); }
  const snap=top.snapshot();
  return { atrasoCentro:x-snap.target[0], atrasoCamera:x-camera.position.x,
    antecipacao:Math.hypot(snap.antecipacao[0],snap.antecipacao[2]) };
}
console.log('top-down (altura 44 m): v | atraso camera sem -> com | centro sem -> com | antecipacao');
for(const v of [3,6,14,24]){
  const sem=simTopDown(v,1/60,0), com=simTopDown(v,1/60,0.4);
  console.log(`  ${v} m/s (${Math.round(v*3.6)} km/h): ${r2(sem.atrasoCamera)} -> ${r2(com.atrasoCamera)} m | ${r2(sem.atrasoCentro)} -> ${r2(com.atrasoCentro)} m | ${r2(com.antecipacao)} m`);
}
const td14sem=simTopDown(14,1/60,0), td14com=simTopDown(14,1/60,0.4);
check('top-down 50 km/h: atraso da camera cai >55%', td14com.atrasoCamera < td14sem.atrasoCamera*0.45);
check('top-down 50 km/h: centro a frente do jogador, sem exagero (0 a -3 m)', td14com.atrasoCentro<0 && td14com.atrasoCentro>-3);
const tdBaixoFps=simTopDown(14,0.25,0.4), tdBaixoSem=simTopDown(14,0.25,0);
console.log(`  14 m/s dt=0,25 (FPS baixo): atraso camera ${r2(tdBaixoSem.atrasoCamera)} -> ${r2(tdBaixoFps.atrasoCamera)} m`);
check('top-down FPS baixo: antecipacao nao estoura', tdBaixoFps.atrasoCamera<tdBaixoSem.atrasoCamera && tdBaixoFps.antecipacao<=11);
check('antecipacao tem teto 11 m a 44 m de altura', antecipacaoTopDown({x:30,z:0},44).length()<=11+1e-9);
check('antecipacao tem teto proporcional a altura (24 m -> 6,24 m)', antecipacaoTopDown({x:30,z:0},24).length()<=6.24+1e-9);
check('antecipacao zero parado/devagar (zona morta)', antecipacaoTopDown({x:0.2,z:0},44).length()===0);
// Entrada invalida/extrema nao envenena o centro da vista: NaN de
// velocidade/tempo devolvia vetor NaN e velocidade diagonal extrema
// transbordava o length p/ Infinity (antecipacao zerada/NaN).
check('antecipacao invalida e zero declarado, nunca NaN',
  antecipacaoTopDown({x:NaN,z:0},44).length()===0
  && antecipacaoTopDown(null,44).length()===0
  && antecipacaoTopDown({x:10,z:0},44,NaN).length()===0
  && antecipacaoTopDown({x:10,z:0},NaN).length()===0);
const extrema=antecipacaoTopDown({x:1.5e308,z:1.5e308},44);
check('antecipacao extrema satura no teto na direcao certa',
  Math.abs(extrema.length()-11)<1e-9 && extrema.x>0 && extrema.z>0
  && Math.abs(extrema.x-extrema.z)<1e-9);
// parar: antecipacao encolhe suave, sem salto de volta
{
  const camera=new THREE.PerspectiveCamera(68,1.6,.08,1100);
  const top=createTopDownCamera({camera,domElement:null});
  top.toggle([0,68,0]); let x=0; const dt=1/60;
  for(let i=0;i<6/dt;i++){ x=14*(i+1)*dt; top.update(dt,[x,68,0]); }
  const antes=top.snapshot().antecipacao[0];
  let maiorSalto=0, prev=top.snapshot().target[0];
  for(let i=0;i<2/dt;i++){ top.update(dt,[x,68,0]); const t=top.snapshot().target[0]; maiorSalto=Math.max(maiorSalto,Math.abs(t-prev)); prev=t; }
  const depois=Math.hypot(...top.snapshot().antecipacao);
  console.log(`  parar de 50 km/h: antecipacao ${r2(antes)} -> ${r2(depois)} m em 2 s, maior passo do centro ${r2(maiorSalto)} m/quadro`);
  check('parar: antecipacao some suave (sem salto)', depois<0.2 && maiorSalto<0.5);
}

// alvo invalido nao envenena: um quadro NaN matava target/velSuave/
// antecipacao e a camera nunca voltava, mesmo com alvo valido depois
{
  const camera=new THREE.PerspectiveCamera(68,1.6,.08,1100);
  camera.position.set(0,69,85);
  const top=createTopDownCamera({camera,domElement:null});
  top.toggle([0,68,0]);
  for(let i=0;i<60;i++) top.update(1/60,[0,68,0]);
  const antes=camera.position.toArray();
  check('quadro com alvo NaN nao move nem envenena',
    top.update(1/60,[NaN,68,0])===false
    && camera.position.toArray().every((v,i)=>v===antes[i])
    && top.snapshot().target.every(Number.isFinite));
  check('alvo Infinity idem', top.update(1/60,[Infinity,68,0])===false
    && top.snapshot().velocidadeAlvo===0);
  for(let i=0;i<120;i++) top.update(1/60,[10,68,10]);
  check('alvo valido depois retoma o enquadramento',
    camera.position.toArray().every(Number.isFinite)
    && Math.hypot(top.snapshot().target[0]-10,top.snapshot().target[2]-10)<0.5);
  // toggle com alvo invalido nao grava NaN no estado
  const cam2=new THREE.PerspectiveCamera(68,1.6,.08,1100);
  const top2=createTopDownCamera({camera:cam2,domElement:null});
  top2.toggle([NaN,NaN,NaN]);
  for(let i=0;i<60;i++) top2.update(1/60,[5,68,5]);
  check('toggle com alvo NaN nao envenena a sessao',
    cam2.position.toArray().every(Number.isFinite)
    && top2.snapshot().target.every(Number.isFinite));
}

// --- chase cam: carro em curva de raio constante ---
function simChase(v,R,dt=1/60,segundos=14){
  const w=v/R; let camAntes=null,camDepois=null,headingCam=null;
  let erroAntes=0,erroDepois=0,n=0,distDepois=0;
  const angulo=(vx,vz,h)=>Math.acos(Math.max(-1,Math.min(1,(vx*Math.sin(h)+vz*Math.cos(h))/Math.hypot(vx,vz))))*57.2958;
  for(let i=0;i<segundos/dt;i++){
    const t=i*dt,h=w*t,px=R*Math.sin(h),pz=R*(1-Math.cos(h));
    // antes: pos atras do heading instantaneo, alvo no centro do carro, lerp 10/s
    const desAntes=[px-Math.sin(h)*8.5,pz-Math.cos(h)*8.5];
    if(!camAntes)camAntes=desAntes.slice();
    const a=1-Math.exp(-dt*10);
    camAntes=[camAntes[0]+(desAntes[0]-camAntes[0])*a,camAntes[1]+(desAntes[1]-camAntes[1])*a];
    // depois: cameraChase novo (heading suavizado + distancia/antecipacao por velocidade)
    const carro=criarVeiculo({x:px,y:0,z:pz,heading:h,comprimento:5,largura:2,altura:1.5}); carro.velocidade=v;
    const chase=cameraChase(carro,8.5,3.2,{headingCam,dt}); headingCam=chase.headingCam;
    if(!camDepois)camDepois=[chase.pos[0],chase.pos[2]];
    camDepois=[camDepois[0]+(chase.pos[0]-camDepois[0])*a,camDepois[1]+(chase.pos[2]-camDepois[1])*a];
    if(t>6){
      erroAntes+=angulo(px-camAntes[0],pz-camAntes[1],h);
      erroDepois+=angulo(chase.alvo[0]-camDepois[0],chase.alvo[2]-camDepois[1],h);
      distDepois+=Math.hypot(px-camDepois[0],pz-camDepois[1]); n++;
    }
  }
  return {antes:erroAntes/n,depois:erroDepois/n,dist:distDepois/n};
}
console.log('chase 3a pessoa: v/R | erro de vista medio sem -> com (graus) | distancia media');
for(const [v,R] of [[8,25],[14,35],[20,60],[14,20]]){
  const s=simChase(v,R);
  console.log(`  ${v} m/s R=${R} m: ${r2(s.antes)} -> ${r2(s.depois)} graus | ${r2(s.dist)} m`);
}
check('chase 50 km/h curva R35: erro de vista cai >25%', simChase(14,35).depois < simChase(14,35).antes*0.75);
check('chase curva fechada R20: erro nao piora', simChase(14,20).depois < simChase(14,20).antes);
{
  const parado=criarVeiculo({x:0,y:0,z:0,heading:0,comprimento:5,largura:2,altura:1.5});
  const rapido=criarVeiculo({x:0,y:0,z:0,heading:0,comprimento:5,largura:2,altura:1.5}); rapido.velocidade=24;
  const re=criarVeiculo({x:0,y:0,z:0,heading:0,comprimento:5,largura:2,altura:1.5}); re.velocidade=-6;
  const c0=cameraChase(parado), c1=cameraChase(rapido), c2=cameraChase(re);
  console.log(`  distancia chase: parado ${r2(c0.distancia)} m, 86 km/h ${r2(c1.distancia)} m; antecipacao re ${r2(c2.antecipacao)} m`);
  check('chase afasta com a velocidade (8,5 -> 12,5 m)', c0.distancia===8.5 && c1.distancia>12.4);
  check('chase alvo antecipa a frente e de re olha p/ tras', c1.alvo[2]>5.9 && Math.abs(c2.antecipacao+2.1)<1e-9);
  check('chase sem opcoes nasce no heading do carro', c0.headingCam===0 && Math.abs(c0.pos[2]+8.5)<1e-9);
}
console.log(`${ok}/${ok+bad} checks`);
process.exit(bad?1:0);