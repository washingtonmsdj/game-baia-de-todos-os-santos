// Teste do núcleo da costa: recorte exato do terreno pelo mar, isWater, sampler.
import fs from 'fs';
import {createCoast} from '../src/coastCore.mjs';
const root=process.argv[2]||'public';
const doc=(()=>{const d=root+'/data/coast/setores/';const g=JSON.parse(fs.readFileSync(d+'global.json'));const meshes=[];for(const e of g.setores){const s=JSON.parse(fs.readFileSync(d+e.file));for(const m of s.meshes)meshes.push({...m,setor:s.id});}return {...g,meshes};})();
const coast=createCoast(doc); if(!coast.ok){console.log(coast.problems);process.exit(1);}
const surf=JSON.parse(fs.readFileSync(root+'/data/official_surfaces.json'));
const m=surf.meshes.find(m=>m.role==='terrain');
const P=Float32Array.from(m.positions); for(let i=2;i<P.length;i+=3)P[i]=-P[i];
const area=(P,I)=>{let s=0,sw=0;for(let k=0;k<I.length;k+=3){const a=I[k]*3,b=I[k+1]*3,c=I[k+2]*3;
  const ux=P[b]-P[a],uy=P[b+1]-P[a+1],uz=P[b+2]-P[a+2],vx=P[c]-P[a],vy=P[c+1]-P[a+1],vz=P[c+2]-P[a+2];
  const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const ar=Math.hypot(nx,ny,nz)/2;s+=ar;
  const cx=(P[a]+P[b]+P[c])/3,cz=(P[a+2]+P[b+2]+P[c+2])/3; if(coast.isWater(cx,cz))sw+=ar;}return {s,sw};};
const before=area(P,m.indices);
const t0=performance.now();const r=coast.clip(P,m.indices);const ms=performance.now()-t0;
const after=area(r.positions,r.indices);
// planta: área projetada no mar depois deve ser ~0
let seaPlan=0;{const Q=r.positions,I=r.indices;for(let k=0;k<I.length;k+=3){const a=I[k]*3,b=I[k+1]*3,c=I[k+2]*3;
 const cx=(Q[a]+Q[b]+Q[c])/3,cz=(Q[a+2]+Q[b+2]+Q[c+2])/3;if(coast.isWater(cx,cz))seaPlan+=Math.abs((Q[b]-Q[a])*(Q[c+2]-Q[a+2])-(Q[b+2]-Q[a+2])*(Q[c]-Q[a]))/2;}}
const out={malha:m.name,ms:Math.round(ms),stats:r.stats,area_antes:Math.round(before.s),sobre_mar_antes:Math.round(before.sw),
 area_depois:Math.round(after.s),sobre_mar_depois_planta_m2:+seaPlan.toFixed(3),
 conservacao_terra_m2:+(after.s-(before.s-before.sw)).toFixed(1)};
// sampler da costa
out.fundo_em_mar_aberto=coast.sample(-380,-400);out.deck_cairu=coast.sample(-300,-330);
out.isWater={oceano:coast.isWater(-380,-400),cidade_alta:coast.isWater(200,0),comercio:coast.isWater(-150,-200)};
console.log(JSON.stringify(out,null,1));
const ok=out.sobre_mar_depois_planta_m2<1&&out.isWater.oceano&&!out.isWater.cidade_alta&&!out.isWater.comercio&&out.fundo_em_mar_aberto<-5;
console.log(ok?'OK':'FALHA');process.exit(ok?0:1);
