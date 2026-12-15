import {readFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {carregarRedeAutoral, amostradorMalhas, amostradorPista} from './src/authoredStreets.js';
import {authoredSidewalkPlacements} from './src/visualLife.js';
const fetchFn=async(url)=>{
  const p=join(process.cwd(),'public',url.replace(/^\//,''));
  if(!existsSync(p)) return {ok:false,status:404,json:async()=>({}),arrayBuffer:async()=>new ArrayBuffer(0)};
  const buf=readFileSync(p);
  return {ok:true,status:200,json:async()=>JSON.parse(buf.toString('utf8')),
    arrayBuffer:async()=>buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),
    text:async()=>buf.toString('utf8')};
};
const rede=await carregarRedeAutoral(fetchFn);
console.log('resumo',JSON.stringify(rede.resumo).slice(0,400));
const doc=rede.doc;
console.log('meshes',doc.meshes?.length,'decals',doc.decals?.items?.length,'navEdges',doc.navigation?.edges?.length);
const r=authoredSidewalkPlacements(doc);
console.log('stats boca',r.stats.bocasZebra,r.stats.bocasZebraConfirmadas,r.stats.bocasZebraSemPar,r.stats.balizadoresBocaZebra,'balizadores',r.placements.bollards.length,'trav',r.placements.bollards.filter(b=>b.travessia).length);
// replicate flank checks
const meshes=doc.meshes||[];
const calcadas=meshes.filter(m=>m.layer==='visual'&&m.role==='sidewalk');
const rampas=meshes.filter(m=>m.layer==='visual'&&m.role==='ramp');
const amostraCalcada=amostradorMalhas(calcadas);
const amostraRampa=rampas.length?amostradorMalhas(rampas):()=>null;
const amostraPista=amostradorPista(doc);
const zebras=(doc.decals?.items??[]).filter(i=>i.kind==='zebra');
console.log('zebras',zebras.length,[...new Set(zebras.map(z=>z.crossing))]);
const pts=zebras.flatMap(i=>i.quad);
const cx=pts.reduce((a,p)=>a+p[0],0)/pts.length, cz=pts.reduce((a,p)=>a+p[2],0)/pts.length;
console.log('centro zebra',cx,cz);
const nos=new Map((doc.navigation?.nodes??[]).map(n=>[n.id,n.position]));
for(const e of doc.navigation.edges.filter(e=>/cross|travess/i.test(e.kind??''))){
  const a=nos.get(e.from),b=nos.get(e.to);
  const d=Math.hypot((a[0]+b[0])/2-cx,(a[2]+b[2])/2-cz);
  if(e.crossing||d<=10) console.log('edge',e.kind,e.crossing,'dCentro',d.toFixed(2),'a',a,'b',b);
}
const eixo=doc.navigation.edges.find(e=>e.crossing==='slice-crossing-chile');
const a=nos.get(eixo.from),b=nos.get(eixo.to);
const dx=b[0]-a[0],dz=b[2]-a[2],comp=Math.hypot(dx,dz),ux=dx/comp,uz=dz/comp,px=-uz,pz=ux;
const proj=pts.map(p=>(p[0]-cx)*px+(p[2]-cz)*pz);
const meia=(Math.max(...proj)-Math.min(...proj))/2;
console.log('eixo u',ux,uz,'meiaLargura',meia);
for(const boca of [a,b]){
  const fora=Math.sign((boca[0]-cx)*ux+(boca[2]-cz)*uz)||1;
  console.log('boca',boca,'fora',fora,'calcadaBoca',amostraCalcada(boca[0],boca[2]),'rampaBoca',amostraRampa(boca[0],boca[2]),'pistaBoca',amostraPista(boca[0],boca[2]));
  for(const lado of [1,-1]) for(const recuo of [0.25,0.85,1.45]) for(const extra of [0,0.6,1.2]){
    const af=meia+0.55+extra;
    const x=boca[0]+px*lado*af+ux*fora*recuo, z=boca[2]+pz*lado*af+uz*fora*recuo;
    console.log(` lado${lado} recuo${recuo} extra${extra} x${x.toFixed(2)} z${z.toFixed(2)} calc=${amostraCalcada(x,z)} rampa=${amostraRampa(x,z)} pista=${amostraPista(x,z)}`);
  }
}
