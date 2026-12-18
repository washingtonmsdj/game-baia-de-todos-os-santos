// Camera de re dedicada (rodada 6): engata de re, gira suave olhando para
// tras, histerese p/ estacionar, volta sem salto. Simulacao com numeros.
import { criarVeiculo, cameraChase } from '../src/veiculoCore.js';
let ok=0,bad=0; const check=(n,c)=>{c?ok++:bad++;console.log(c?'ok':'FAIL',n);};
const r2=(v)=>Math.round(v*100)/100;

// Simula o carro em linha reta (heading 0, frente = +z) com velocidade
// dada por funcao do tempo; camera segue com headingCam/re guardados e o
// lerp 10/s que o veiculoDirigivel aplica na posicao.
function sim(velFn,segundos,dt=1/60){
  const carro=criarVeiculo({x:0,y:0,z:0,heading:0,comprimento:5,largura:2,altura:1.5});
  let headingCam=null,re=0,cam=null,prevCam=null,prevVista=null;
  let maiorPasso=0,maiorGiroVista=0,tempoEngate=null,tempoVolta=null,ultima=null;
  for(let i=0;i<segundos/dt;i++){
    const t=i*dt; carro.velocidade=velFn(t); carro.pos.z+=carro.velocidade*dt;
    const chase=cameraChase(carro,8.5,3.2,{headingCam,dt,re});
    headingCam=chase.headingCam; re=chase.re;
    if(!cam)cam=chase.pos.slice();
    const a=1-Math.exp(-dt*10);
    cam=cam.map((c,j)=>c+(chase.pos[j]-c)*a);
    const vista=Math.atan2(chase.alvo[0]-cam[0],chase.alvo[2]-cam[2]);
    if(prevCam&&t>0.2){
      maiorPasso=Math.max(maiorPasso,Math.hypot(cam[0]-prevCam[0],cam[1]-prevCam[1],cam[2]-prevCam[2]));
      let d=Math.abs(vista-prevVista); if(d>Math.PI)d=2*Math.PI-d;
      maiorGiroVista=Math.max(maiorGiroVista,d*57.2958);
    }
    if(tempoEngate===null&&re>=0.999)tempoEngate=t;
    if(tempoEngate!==null&&tempoVolta===null&&re<=0.001)tempoVolta=t;
    prevCam=cam.slice(); prevVista=vista; ultima={chase,cam:cam.slice(),vista,t};
  }
  return {re,tempoEngate,tempoVolta,maiorPasso,maiorGiroVista,ultima,carro};
}

// --- regressao: sem re, identico ao comportamento anterior ---
{
  const parado=criarVeiculo({x:0,y:0,z:0,heading:0,comprimento:5,largura:2,altura:1.5});
  const re6=criarVeiculo({x:0,y:0,z:0,heading:0,comprimento:5,largura:2,altura:1.5}); re6.velocidade=-6;
  const c0=cameraChase(parado), c2=cameraChase(re6);
  check('regressao parado: dist 8,5 pos atras', c0.distancia===8.5&&Math.abs(c0.pos[2]+8.5)<1e-9&&c0.re===0);
  check('regressao re sem dt: antecipacao -2,1 e nao engata', Math.abs(c2.antecipacao+2.1)<1e-9&&c2.re===0&&c2.cameraRe===false);
}

// --- engatar: acelera de re ate -3 m/s e mantem ---
{
  const s=sim(t=>Math.max(-3,-2*t),4);
  const {chase,cam}=s.ultima;
  console.log(`  engatar: re=1 em ${r2(s.tempoEngate)} s, camera z-carro ${r2(cam[2]-s.carro.pos.z)} m (frente), dist ${r2(chase.distancia)} m, alt ${r2(chase.altura)} m, maior passo ${r2(s.maiorPasso)} m/quadro, maior giro de vista ${r2(s.maiorGiroVista)} graus/quadro`);
  check('engata em ~1,2 s apos passar de -0,8 m/s', s.tempoEngate>1.4&&s.tempoEngate<1.9);
  check('de re a camera fica na frente do carro olhando p/ tras', cam[2]>s.carro.pos.z+5&&chase.alvo[2]<s.carro.pos.z&&chase.cameraRe);
  check('de re mais perto e mais baixa (7,2 m/2,6 m)', Math.abs(chase.distancia-7.2)<0.01&&Math.abs(chase.altura-2.6)<0.01);
  check('giro sem salto (passo e vista limitados)', s.maiorPasso<0.45&&s.maiorGiroVista<6);
}

// --- histerese: toque curto nao engata; parar engatado mantem ---
{
  const toque=sim(t=>t<0.3?-0.5:0,2);
  check('toque de re a -0,5 m/s nao engata', toque.re===0);
  const estacionar=sim(t=>t<2?-3:t<4?0:t<5?0.5:0,6);
  console.log(`  estacionar: re final ${r2(estacionar.re)} (parou e andou 0,5 m/s p/ frente sem desengatar)`);
  check('parar/andar devagar p/ frente mantem camera de re', estacionar.re===1);
}

// --- voltar: engata, para, acelera p/ frente ---
{
  const s=sim(t=>t<2?-3:t<3?0:Math.min(6,3*(t-3)),7);
  const {cam}=s.ultima;
  console.log(`  voltar: re=0 em ${r2(s.tempoVolta)} s, camera z-carro ${r2(cam[2]-s.carro.pos.z)} m (atras), maior passo ${r2(s.maiorPasso)} m/quadro`);
  check('volta p/ tras do carro andando p/ frente', s.re===0&&cam[2]<s.carro.pos.z-5);
  check('volta sem salto', s.maiorPasso<0.45&&s.maiorGiroVista<6);
}

// --- reverter no meio do giro ---
{
  const s=sim(t=>t<0.9?-3:4,4);
  console.log(`  reverter no meio: re final ${r2(s.re)}, maior passo ${r2(s.maiorPasso)} m/quadro`);
  check('reverter no meio do giro volta suave', s.re===0&&s.maiorPasso<0.45);
}

// --- FPS baixo: dt 0,25 nao estoura o giro ---
{
  const s=sim(t=>t<2?-3:4,6,0.25);
  console.log(`  dt=0,25: re final ${r2(s.re)}, maior passo ${r2(s.maiorPasso)} m/quadro`);
  check('FPS baixo completa engate e volta', s.re===0&&s.tempoEngate!==null);
}
console.log(`${ok}/${ok+bad} checks`);
process.exit(bad?1:0);
