// Lado do giro da camera de re pelo esterco (rodada 7): escolhe no inicio
// do engate pelo lado para onde a traseira varre, trava ate voltar de vez
// (virar o volante no meio nao balanca), esterco pequeno mantem o lado
// anterior/padrao da rodada 6. Simulacao com numeros, incl. fisica real.
import { criarVeiculo, entrar, passoVeiculo, cameraChase } from '../src/veiculoCore.js';
let ok=0,bad=0; const check=(n,c)=>{c?ok++:bad++;console.log(c?'ok':'FAIL',n);};
const r2=(v)=>Math.round(v*100)/100;

// Carro em linha reta (heading 0, frente +z); velocidade/esterco por tempo.
// Camera com headingCam/re/ladoRe guardados + lerp 10/s do chamador.
function sim(velFn,estercoFn,segundos,{dt=1/60,lado0=0}={}){
  const carro=criarVeiculo({x:0,y:0,z:0,heading:0,comprimento:5,largura:2,altura:1.5});
  let headingCam=null,re=0,ladoRe=lado0,cam=null,prevCam=null,prevVista=null;
  let maiorPasso=0,maiorGiroVista=0,meio=null,meioVolta=null,lados=new Set(),ultima=null;
  for(let i=0;i<segundos/dt;i++){
    const t=i*dt; carro.velocidade=velFn(t); carro.esterco=estercoFn(t);
    carro.pos.z+=carro.velocidade*dt;
    const chase=cameraChase(carro,8.5,3.2,{headingCam,dt,re,ladoRe});
    headingCam=chase.headingCam; re=chase.re; ladoRe=chase.ladoRe;
    if(re>0)lados.add(ladoRe);
    if(!cam)cam=chase.pos.slice();
    const a=1-Math.exp(-dt*10);
    cam=cam.map((c,j)=>c+(chase.pos[j]-c)*a);
    const vista=Math.atan2(chase.alvo[0]-cam[0],chase.alvo[2]-cam[2]);
    if(prevCam&&t>0.2){
      maiorPasso=Math.max(maiorPasso,Math.hypot(cam[0]-prevCam[0],cam[1]-prevCam[1],cam[2]-prevCam[2]));
      let d=Math.abs(vista-prevVista); if(d>Math.PI)d=2*Math.PI-d;
      maiorGiroVista=Math.max(maiorGiroVista,d*57.2958);
    }
    if(!meio&&re>=0.5)meio={x:cam[0]-carro.pos.x,t};
    if(meio&&!meioVolta&&t>meio.t+1&&re<=0.5&&re>0)meioVolta={x:cam[0]-carro.pos.x,t};
    prevCam=cam.slice(); prevVista=vista; ultima={chase,cam:cam.slice(),t};
  }
  return {re,ladoRe,lados,maiorPasso,maiorGiroVista,meio,meioVolta,ultima,carro};
}
const reAte=(v)=>t=>Math.max(v,-2*t);

// --- esterco positivo: traseira varre p/ +x, camera gira por +x ---
{
  const s=sim(reAte(-3),()=>0.4,4);
  console.log(`  esterco +0,4: ladoRe ${s.ladoRe}, meio do giro x ${r2(s.meio.x)} m, maior passo ${r2(s.maiorPasso)} m/quadro, maior giro ${r2(s.maiorGiroVista)} graus/quadro`);
  check('esterco positivo escolhe ladoRe=-1', s.ladoRe===-1&&s.re===1);
  check('giro passa pelo lado da traseira (+x)', s.meio.x>2);
  check('giro sem salto', s.maiorPasso<0.45&&s.maiorGiroVista<6);
}
// --- esterco negativo: espelho ---
{
  const s=sim(reAte(-3),()=>-0.4,4);
  console.log(`  esterco -0,4: ladoRe ${s.ladoRe}, meio do giro x ${r2(s.meio.x)} m`);
  check('esterco negativo escolhe ladoRe=+1', s.ladoRe===1&&s.re===1);
  check('giro passa pelo lado da traseira (-x)', s.meio.x<-2);
}
// --- sem esterco: lado fixo da rodada 6 ---
{
  const s=sim(reAte(-3),()=>0,4);
  check('sem esterco mantem lado da rodada 6 (+1, giro por -x)', s.ladoRe===1&&s.meio.x<-2);
  const c=cameraChase(criarVeiculo({x:0,y:0,z:0,heading:0,comprimento:5,largura:2,altura:1.5}));
  check('regressao sem opcoes: ladoRe=1 e pos atras', c.ladoRe===1&&Math.abs(c.pos[2]+8.5)<1e-9);
}
// --- virar o volante no meio do giro nao troca o lado (sem balanco) ---
{
  const s=sim(reAte(-3),t=>t<1.0?0.4:-0.4,4);
  console.log(`  flip no meio: lados vistos ${[...s.lados]}, maior passo ${r2(s.maiorPasso)} m/quadro`);
  check('flip de esterco no meio nao troca o lado', s.lados.size===1&&s.ladoRe===-1);
  check('flip sem salto de camera', s.maiorPasso<0.45&&s.maiorGiroVista<6);
}
// --- estacionar + voltar: mesmo lado na volta; proximo engate reescolhe ---
{
  const vel=t=>t<2?-3:t<3?0:t<5?Math.min(6,3*(t-3)):t<6?0:Math.max(-3,-2*(t-6));
  const est=t=>t<5?-0.4:0.4; // engata com -0,4 (lado +1), volta e reengata com +0,4
  const s=sim(vel,est,9);
  console.log(`  volta+reengate: meio da volta x ${s.meioVolta?r2(s.meioVolta.x):'n/a'} m, lado final ${s.ladoRe}, re final ${r2(s.re)}`);
  check('volta pelo mesmo lado do engate (-x)', s.meioVolta&&s.meioVolta.x<-2);
  check('novo engate reescolhe pelo esterco atual', s.ladoRe===-1&&s.re===1);
  check('manobra inteira sem salto', s.maiorPasso<0.45&&s.maiorGiroVista<6);
}
// --- esterco pequeno nao decide: mantem anterior; sem anterior, padrao ---
{
  const mantem=sim(reAte(-3),()=>0.05,4,{lado0:-1});
  check('esterco 0,05 mantem lado anterior (-1)', mantem.ladoRe===-1&&mantem.meio.x>2);
  const padrao=sim(reAte(-3),()=>-0.05,4);
  check('esterco -0,05 sem anterior cai no padrao (+1)', padrao.ladoRe===1);
}
// --- fisica real: re + esquerda/direita com passoVeiculo ---
for(const [nome,entrada,ladoEsperado,sinalLat] of [
  ['esquerda',{frear:true,esquerda:true},-1,1],
  ['direita',{frear:true,direita:true},1,-1],
]){
  const carro=criarVeiculo({x:0,y:0,z:0,heading:0,comprimento:5,largura:2,altura:1.5}); entrar(carro);
  let headingCam=null,re=0,ladoRe=0,meio=null;
  for(let i=0;i<5*60;i++){
    passoVeiculo(carro,entrada,1/60,()=>0);
    const chase=cameraChase(carro,8.5,3.2,{headingCam,dt:1/60,re,ladoRe});
    headingCam=chase.headingCam; re=chase.re; ladoRe=chase.ladoRe;
    if(!meio&&re>=0.5){
      // lateral da camera no referencial do carro: r=(cos h,-sin h)
      const lat=(chase.pos[0]-carro.pos.x)*Math.cos(carro.heading)
               -(chase.pos[2]-carro.pos.z)*Math.sin(carro.heading);
      meio={lat,heading:carro.heading,esterco:carro.esterco,vel:carro.velocidade};
    }
  }
  console.log(`  fisica re+${nome}: ladoRe ${ladoRe}, meio lateral ${r2(meio.lat)} m, heading ${r2(meio.heading)} rad, esterco ${r2(meio.esterco)}, vel ${r2(meio.vel)} m/s`);
  check(`fisica re+${nome}: lado pelo esterco`, ladoRe===ladoEsperado&&re===1);
  check(`fisica re+${nome}: camera pelo lado da traseira`, Math.sign(meio.lat)===sinalLat&&Math.abs(meio.lat)>2);
}
// --- FPS baixo com esterco: completa e trava o lado ---
{
  const s=sim(t=>t<2?-3:4,()=>0.4,6,{dt:0.25});
  check('dt=0,25 engata/volta com lado travado', s.re===0&&s.ladoRe===-1&&s.lados.size===1);
}
console.log(`${ok}/${ok+bad} checks`);
process.exit(bad?1:0);
