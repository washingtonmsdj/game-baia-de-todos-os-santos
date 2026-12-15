import * as THREE from 'three';
import { createTopDownCamera, createPlayerAvatar } from '../src/cameraTopDown.js';
import { createVisualLife, tintFacadeMaterials } from '../src/visualLife.js';
let passed=0,failed=0; const check=(n,c)=>{c?passed++:failed++;console.log(c?'ok':'FAIL',n);};
const scene=new THREE.Scene(); const camera=new THREE.PerspectiveCamera(68,1.6,.08,1100);
camera.position.set(0,69,85); camera.lookAt(0,68,60);
const top=createTopDownCamera({camera,domElement:null});
check('padrao primeira pessoa',top.mode==='primeira-pessoa'&&!top.active);
top.toggle([0,68,85]); check('C liga top-down',top.active);
for(let i=0;i<90;i++)top.update(1/30,[2,68,80]);
check('camera elevada segue alvo',camera.position.y>100&&Math.hypot(camera.position.x-2,camera.position.z-80)>15);
top.setHeight(40); for(let i=0;i<90;i++)top.update(1/30,[2,68,80]);
check('zoom reduz altura',camera.position.y<125);
top.rotate(.7); const yaw=top.snapshot().yaw; check('rotacao registrada',Math.abs(yaw)>.1);
top.toggle([2,68,80]); check('C volta primeira pessoa',!top.active);
const avatar=createPlayerAvatar(scene); avatar.update([1,68,2],true);
check('avatar visivel top-down',avatar.object.visible&&avatar.object.children.length===5);
avatar.update([1,68,2],false); check('avatar oculto primeira pessoa',!avatar.object.visible);
// heading suave: virada de 90 graus nao e instantanea e converge andando
{const av=createPlayerAvatar(scene);av.update([0,68,0],true,1/60);av.update([0,68,-1],true,1/60);
 const h0=av.object.rotation.y;av.update([1,68,-1],true,1/60);const h1=av.object.rotation.y;
 check('heading nao salta de uma vez',Math.abs(h1-h0)>0.01&&Math.abs(h1-h0)<1.2);
 for(let i=0;i<90;i++)av.update([1+i*0.05,68,-1],true,1/60);
 check('heading converge para o rumo andando',Math.abs(Math.atan2(Math.sin(av.object.rotation.y-(Math.PI/2+Math.PI)),Math.cos(av.object.rotation.y-(Math.PI/2+Math.PI))))<0.05);
 const av2=createPlayerAvatar(scene);av2.update([0,68,0],true,1/60);av2.update([0.01,68,0.01],true,1/60);
 check('passo curto nao gira o avatar',av2.object.rotation.y===0);}
const facade=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({name:'Mercado MCP | reboco',color:0xcccccc}));
const terrain=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({name:'MVP | terreno continuo',color:0x777777}));
const city=new THREE.Group(); city.add(facade,terrain);
check('fachada ganha cor',tintFacadeMaterials(city)===1&&facade.material.color.getHex()!==0xcccccc);
check('terreno nao tingido',terrain.material.color.getHex()===0x777777);
const config={spawn:[0,68,85],junction:[10,66,60],crossing:{points:[[0,66,70],[10,66,70]]},
 routes:[{points:[[0,68,85],[0,67,40],[25,66,20],[60,66,20]]}]};
const life=createVisualLife(scene,{config,cityObject:city,sampleGround:()=>67});
const snap=life.snapshot();
check('props instanciados',snap.trees>0&&snap.lamps>0&&snap.drawCallsEstimate<=12);
check('ceu mar nuvens',snap.sky&&snap.sea&&snap.clouds===42&&scene.fog!==null);
life.update(.016); check('update vida sem erro',true);
console.log(`${passed}/${passed+failed}`); process.exit(failed?1:0);
