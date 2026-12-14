// Núcleo puro (sem Three.js): decisão pé/nado/mergulho e empuxo do barco.
// Contrato: nível 0,35 m; query de superfície obrigatória; onda visual não é colisão.
export const WATER_LEVEL = 0.35;
export function classifyPlayer({feetY, groundY, surfaceY, overWater, diveKey=false}) {
  if (!overWater || groundY != null && groundY >= surfaceY - 0.05) return 'A PÉ';
  const depth = surfaceY - feetY;
  if (depth > 1.35 || diveKey && depth > 0.45) return 'MERGULHO';
  if (depth > 0.45) return 'NADANDO';
  return 'A PÉ'; // água rasa no tornozelo continua caminhável
}
export function swimTargetY(surfaceY, mode) {
  return mode === 'MERGULHO' ? surfaceY - 1.4 : surfaceY - 0.55; // pés; câmera ~+1,72
}
export function boatBuoyancy({x,z,heading=0,length=6,beam=2.2,sampleHeight,time=0}) {
  const c=Math.cos(heading), s=Math.sin(heading), pts=[];
  for (const [lz,lx] of [[length/2,beam/2],[length/2,-beam/2],[-length/2,beam/2],[-length/2,-beam/2]]) {
    const wx=x+lx*c-lz*s, wz=z+lx*s+lz*c;
    pts.push(sampleHeight(wx,wz,time));
  }
  const y=pts.reduce((a,b)=>a+b,0)/4;
  const pitch=Math.atan2((pts[0]+pts[1])/2-(pts[2]+pts[3])/2,length);
  const roll=Math.atan2((pts[0]+pts[2])/2-(pts[1]+pts[3])/2,beam);
  return {y,pitch,roll,corners:pts};
}
export function stepBoat(state,input,dt,sampleHeight,time=0) {
  const accel=(input.throttle||0)*2.2, turn=(input.rudder||0)*0.55;
  const speed=Math.max(-2,Math.min(9,(state.speed||0)+accel*dt-(state.speed||0)*0.35*dt));
  const heading=(state.heading||0)+turn*dt*Math.min(1,Math.abs(speed)/3+0.15);
  const x=state.x+Math.sin(heading)*speed*dt, z=state.z+Math.cos(heading)*speed*dt;
  const b=boatBuoyancy({x,z,heading,sampleHeight,time});
  return {...state,x,z,heading,speed,y:b.y+0.18,pitch:b.pitch,roll:b.roll};
}
