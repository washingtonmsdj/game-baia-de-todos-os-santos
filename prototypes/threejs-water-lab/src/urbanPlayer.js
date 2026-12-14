import * as THREE from 'three';
import { createSupportIndex } from './supportIndex.js';
import { partitionCollision } from './lateralCollision.js';

// Limite de queda: abaixo do chao jogavel mais baixo declarado nas
// superficies (sem o terreno proxy, que desce a escarpa), nunca relativo
// ao spawn. Antes era spawnY-20: na Cidade Alta (spawn ~68 m) o limite
// caia em ~48 m e resetava o jogador em chao legitimo da Cidade Baixa
// (~7 m) — o "kill plane" que travou a integracao da rede autoral.
// Rede de seguranca declarada, 5 m abaixo do chao autoral/slice.
export function limiteQueda(config) {
  let min=Infinity;
  for(const s of config?.surfaces||[]) {
    if(s.role==='terrain')continue;
    const p=s.positions||[];
    for(let i=1;i<p.length;i+=3)if(p[i]<min)min=p[i];
  }
  return Number.isFinite(min)?min-5:(config?.spawn?.[1]??0)-20;
}

export class UrbanPlayer {
  constructor(camera,controls,physics,config) {
    this.camera=camera;this.controls=controls;this.physics=physics;this.config=config;this.keys=new Set();this.mode='A PÉ';this.velocityY=0;this.grounded=false;this.falls=0;this.distance=0;this.move=new THREE.Vector3();
    // Suporte de chão só com superfícies de chão particionadas (mesma
    // partição da física em urbanWorld): parede lateral que vazar para
    // config.surfaces não vira chão invisível no supported()/deslize.
    this.partitionedCollision=partitionCollision(config);
    this.supportIndex=createSupportIndex(this.partitionedCollision.ground);this.fallLimit=limiteQueda(config);
    this.onDown=e=>{if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))e.preventDefault();this.keys.add(e.code);if(e.code==='KeyR'&&!e.repeat)this.reset();};
    this.onUp=e=>this.keys.delete(e.code);this.onBlur=()=>this.keys.clear();
    addEventListener('keydown',this.onDown);addEventListener('keyup',this.onUp);addEventListener('blur',this.onBlur);document.addEventListener('visibilitychange',this.onBlur);this.reset();
  }
  reset() {
    const [x,y,z]=this.config.spawn;this.physics.body.setTranslation({x,y:y+.82,z},true);this.physics.body.setNextKinematicTranslation({x,y:y+.82,z});this.velocityY=0;this.keys.clear();this.syncCamera();
    const target=this.config.crossing.points[0].map((v,i)=>(v+this.config.crossing.points[1][i])/2);this.camera.lookAt(target[0],this.camera.position.y-.25,target[2]);this.camera.rotation.order='YXZ';
    this.physics.world.step();
  }
  supported(x,z) {
    // Boundary follows the authored gameplay surfaces, not a decorative
    // rectangle. Spatial index: only the point's cell (+ large triangles)
    // is tested, instead of scanning every surface triangle per frame.
    return this.supportIndex.supported(x,z);
  }
  update(dt) {
    if(this.keys.has('ArrowLeft'))this.camera.rotation.y+=dt*1.6;if(this.keys.has('ArrowRight'))this.camera.rotation.y-=dt*1.6;
    if(this.keys.has('ArrowUp'))this.camera.rotation.x=Math.min(1.2,this.camera.rotation.x+dt);if(this.keys.has('ArrowDown'))this.camera.rotation.x=Math.max(-1.2,this.camera.rotation.x-dt);
    const forward=new THREE.Vector3();this.camera.getWorldDirection(forward);forward.y=0;forward.normalize();const right=new THREE.Vector3().crossVectors(forward,new THREE.Vector3(0,1,0));this.move.set(0,0,0);
    if(this.keys.has('KeyW'))this.move.add(forward);if(this.keys.has('KeyS'))this.move.sub(forward);if(this.keys.has('KeyD'))this.move.add(right);if(this.keys.has('KeyA'))this.move.sub(right);this.move.normalize().multiplyScalar((this.keys.has('ShiftLeft')?5:3.8)*dt);
    const p=this.physics.body.translation();
    // Slide along the supported strip edge instead of cancelling the whole
    // movement; no invisible floor outside the slice. Try the full diagonal,
    // then each axis, so the player glides along borders/corners.
    if(!this.supported(p.x+this.move.x,p.z+this.move.z)) {
      if(this.supported(p.x+this.move.x,p.z))this.move.z=0;
      else if(this.supported(p.x,p.z+this.move.z))this.move.x=0;
      else this.move.set(0,0,0);
    }
    if(this.grounded) {this.velocityY=-.5;if(this.keys.has('Space')){this.velocityY=4.2;this.keys.delete('Space');}}
    else this.velocityY=Math.max(-20,this.velocityY-9.81*dt);
    this.physics.controller.computeColliderMovement(this.physics.capsule,{x:this.move.x,y:this.velocityY*dt,z:this.move.z});
    const movement=this.physics.controller.computedMovement();this.grounded=this.physics.controller.computedGrounded();if(this.grounded&&this.velocityY<0)this.velocityY=-.5;
    this.physics.body.setNextKinematicTranslation({x:p.x+movement.x,y:p.y+movement.y,z:p.z+movement.z});this.distance+=Math.hypot(movement.x,movement.z);
    if(p.y<this.fallLimit){this.falls++;this.reset();}
  }
  syncCamera() {const p=this.physics.body.translation();this.camera.position.set(p.x,p.y+.9,p.z);}
  get feet() {const p=this.physics.body.translation();return [p.x,p.y-.82,p.z];}
}
