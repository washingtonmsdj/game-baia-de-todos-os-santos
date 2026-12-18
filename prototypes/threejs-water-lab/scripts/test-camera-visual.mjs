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
// setHeight/rotate invalidos nao envenenam altura/yaw p/ sempre:
// antes NaN ficava no estado, a camera ia p/ NaN e entrada valida
// depois nao recuperava (clamp/lerp com NaN sao NaN).
top.setHeight(NaN); top.setHeight(Infinity); top.rotate(NaN); top.rotate(Infinity);
check('setHeight/rotate invalidos preservam estado valido',
  top.snapshot().height===40&&top.snapshot().yaw===yaw);
for(let i=0;i<90;i++)top.update(1/30,[2,68,80]);
check('camera segue finita apos entrada invalida',
  camera.position.toArray().every(Number.isFinite));
top.rotate(1e308);
check('rotate absurdo normaliza yaw p/ [-pi,pi)',
  Math.abs(top.snapshot().yaw)<=Math.PI);
top.toggle([2,68,80]); check('C volta primeira pessoa',!top.active);
const avatar=createPlayerAvatar(scene); avatar.update([1,68,2],true);
check('avatar visivel top-down',avatar.object.visible&&avatar.snapshot().fonte==='procedural'&&avatar.snapshot().meshes<=16);
avatar.update([1,68,2],false); check('avatar oculto primeira pessoa',!avatar.object.visible);
avatar.update([1,68,2],'false'); check("avatar visible 'false' coagido segue oculto",!avatar.object.visible);
// dt 0/negativo/quebrado nao anima nem gira (cameraModos entrega 0):
// o piso de 1 ms fazia 600 quadros sem tempo virarem marcha "correr"
// e 1 rad de virada. Posicao segue sincronizando; dt valido anima.
{const av=createPlayerAvatar(scene);
 av.update([0,68,0],true,0,{velocidade:5,yawForcado:0});
 const fase0=av.snapshot().fase,rot0=av.object.rotation.y;
 for(let i=0;i<600;i++)av.update([2,68,0],true,0,{velocidade:5,yawForcado:1});
 check('dt 0 nao anima nem gira, posicao sincroniza',
   av.snapshot().fase===fase0&&av.object.rotation.y===rot0
   &&av.object.position.x===2&&av.snapshot().estado==='idle');
 const avNeg=createPlayerAvatar(scene);
 avNeg.update([0,68,0],true,-5);
 for(let i=1;i<=60;i++)avNeg.update([i*0.01,68,0],true,-5);
 const avNaN=createPlayerAvatar(scene);
 avNaN.update([0,68,0],true,NaN,{velocidade:5});
 for(let i=0;i<60;i++)avNaN.update([0,68,0],true,NaN,{velocidade:5});
 check('dt negativo/NaN nao inventa velocidade nem marcha',
   avNeg.snapshot().velocidade===0&&avNeg.snapshot().fase===0
   &&avNaN.snapshot().fase===0&&avNaN.snapshot().estado==='idle');
 for(let i=0;i<60;i++)av.update([2,68,0],true,1/60,{velocidade:5,yawForcado:1});
 check('dt valido segue animando e girando',
   av.snapshot().fase>fase0&&av.object.rotation.y!==rot0);}
// heading suave: virada de 90 graus nao e instantanea e converge andando
{const av=createPlayerAvatar(scene);av.update([0,68,0],true,1/60);av.update([0,68,-1],true,1/60);
 const h0=av.object.rotation.y;av.update([1,68,-1],true,1/60);const h1=av.object.rotation.y;
 check('heading nao salta de uma vez',Math.abs(h1-h0)>0.01&&Math.abs(h1-h0)<1.2);
 for(let i=0;i<90;i++)av.update([1+i*0.05,68,-1],true,1/60);
 check('heading converge para o rumo andando',Math.abs(Math.atan2(Math.sin(av.object.rotation.y-(Math.PI/2+Math.PI)),Math.cos(av.object.rotation.y-(Math.PI/2+Math.PI))))<0.05);
 const av2=createPlayerAvatar(scene);av2.update([0,68,0],true,1/60);av2.update([0.01,68,0.01],true,1/60);
 check('passo curto nao gira o avatar',av2.object.rotation.y===0);}
// capsula (A/B ?avatar=capsula): posicao NaN nao envenena ancora/heading
{const cap=createPlayerAvatar(scene,{tipo:'capsula'});
 cap.update([0,68,0],true,1/60); cap.update([NaN,68,NaN],true,1/60);
 check('capsula ignora posicao NaN',cap.object.position.toArray().every(Number.isFinite));
 for(let i=0;i<90;i++)cap.update([i*0.05,68,-1],true,1/60);
 check('capsula volta a girar apos NaN',Number.isFinite(cap.object.rotation.y)
   &&Math.abs(Math.atan2(Math.sin(cap.object.rotation.y-(Math.PI/2+Math.PI)),Math.cos(cap.object.rotation.y-(Math.PI/2+Math.PI))))<0.05);
 // dt 0/negativo/NaN nao gira a capsula (mesma regua do articulado):
 // o piso de 1 ms virava os 90 graus em 600 quadros sem tempo.
 for(const dtRuim of [0,-5,NaN]){
  const c=createPlayerAvatar(scene,{tipo:'capsula'});
  c.update([0,68,0],true,1/60);c.update([0,68,-1],true,1/60);
  const rot0=c.object.rotation.y;
  for(let i=0;i<600;i++)c.update([1,68,-1],true,dtRuim);
  check(`capsula dt ${dtRuim} nao gira, posicao sincroniza`,
    c.object.rotation.y===rot0&&c.object.position.x===1);
  for(let i=0;i<90;i++)c.update([1+i*0.05,68,-1],true,1/60);
  check(`capsula dt valido gira apos dt ${dtRuim}`,
    Math.abs(Math.atan2(Math.sin(c.object.rotation.y-(Math.PI/2+Math.PI)),Math.cos(c.object.rotation.y-(Math.PI/2+Math.PI))))<0.05);}}
// arrasto top-down tem dono: pointercancel/soltar fora nao deixa o
// dragging preso girando sem botao, e segundo dedo nao sequestra o
// lastX do primeiro (salto de yaw).
{const globais={};const addOriginal=globalThis.addEventListener;
 const removeOriginal=globalThis.removeEventListener;
 globalThis.addEventListener=(t,f)=>{(globais[t]??=[]).push(f);};
 globalThis.removeEventListener=(t,f)=>{globais[t]=(globais[t]??[]).filter(g=>g!==f);};
 const locais={};const docLocais={};
 const documento={addEventListener:(t,f)=>{(docLocais[t]??=[]).push(f);},
   removeEventListener:(t,f)=>{docLocais[t]=(docLocais[t]??[]).filter(g=>g!==f);}};
 const dom={addEventListener:(t,f)=>{(locais[t]??=[]).push(f);},
   removeEventListener:()=>{},ownerDocument:documento};
 const td=createTopDownCamera({camera:new THREE.PerspectiveCamera(68,1.6,.08,1100),domElement:dom});
 td.toggle([0,68,0]);
 const down=e=>(locais.pointerdown??[]).forEach(f=>f(e));
 const global_=(t,e)=>(globais[t]??[]).forEach(f=>f(e));
 down({button:0,clientX:100,pointerId:1});
 global_('pointermove',{clientX:200,pointerId:1,buttons:1});
 check('arrasto valido gira',td.snapshot().yaw===-0.6);
 global_('pointercancel',{pointerId:1});
 global_('pointermove',{clientX:400,pointerId:1,buttons:0});
 check('pointercancel encerra: move sem botao nao gira',td.snapshot().yaw===-0.6);
 down({button:0,clientX:100,pointerId:1});
 global_('pointermove',{clientX:300,pointerId:1,buttons:0});
 check('soltar fora da janela encerra no move sem botao',td.snapshot().yaw===-0.6);
 down({button:0,clientX:100,pointerId:1});
 down({button:0,clientX:0,pointerId:2});
 global_('pointermove',{clientX:110,pointerId:1,buttons:1});
 check('segundo dedo nao sequestra o arrasto',td.snapshot().yaw===-0.66);
 global_('pointerup',{pointerId:2});
 global_('pointermove',{clientX:210,pointerId:1,buttons:1});
 check('up do outro dedo nao encerra o arrasto do dono',td.snapshot().yaw===-1.26);
 // Fronteira de teclado Q/E (mesma do jogador/veiculo): digitado em
 // campo editavel ou com Ctrl/Meta/Alt nao gira atras da UI, e
 // trocar de aba (visibilitychange, sem blur) nao deixa Q preso
 // girando ao voltar. Q valido segue girando.
 global_('keydown',{code:'KeyQ',target:{tagName:'INPUT'}});
 td.update(0.1,[0,68,0]);
 check('Q em campo editavel nao gira',td.snapshot().yaw===-1.26);
 global_('keyup',{code:'KeyQ'});
 global_('keydown',{code:'KeyE',ctrlKey:true,target:{tagName:'BODY'}});
 td.update(0.1,[0,68,0]);
 check('Ctrl+E nao gira',td.snapshot().yaw===-1.26);
 global_('keyup',{code:'KeyE'});
 global_('keydown',{code:'KeyQ',target:{tagName:'BODY'}});
 (docLocais.visibilitychange??[]).forEach(f=>f({}));
 td.update(0.1,[0,68,0]);
 check('trocar de aba solta Q preso',td.snapshot().yaw===-1.26);
 global_('keyup',{code:'KeyQ'});
 global_('keydown',{code:'KeyQ',target:{tagName:'BODY'}});
 td.update(0.1,[0,68,0]);
 check('Q valido segue girando',td.snapshot().yaw===-1.11);
 global_('keyup',{code:'KeyQ'});
 td.dispose();
 check('dispose remove visibilitychange',
   (docLocais.visibilitychange??[]).length===0);
 globalThis.addEventListener=addOriginal;
 globalThis.removeEventListener=removeOriginal;}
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
