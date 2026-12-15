// Lab visual da costa: cidade GLB oficial + costa autoral + água do runtime (water.js da lane da água, sem mudança).
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {carregarCostaSetores,criarObjetoCosta,recortarCenaPelaCosta,mundoAguaComCosta} from './coastRuntime.js';
import {createWaterMesh} from './water.js';
const params=new URLSearchParams(location.search);const costaOn=params.get('costa')!=='0';
const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(innerWidth,innerHeight);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;document.querySelector('#app').appendChild(renderer.domElement);
const scene=new THREE.Scene();scene.background=new THREE.Color(0xbdd5e0);scene.fog=new THREE.Fog(0xbdd5e0,220,900);
scene.add(new THREE.HemisphereLight(0xd6ebff,0x726954,2.5));const sun=new THREE.DirectionalLight(0xfff0d5,2.8);sun.position.set(-80,200,-100);scene.add(sun);
const camera=new THREE.PerspectiveCamera(60,innerWidth/innerHeight,.1,2500);camera.rotation.order='YXZ';
const hud=document.querySelector('#hud');
const gltf=await new GLTFLoader().loadAsync('/assets/city/salvador_lacerda_mvp_r30a11_full.glb');scene.add(gltf.scene);
const fnd=await (await fetch('/data/foundation_runtime.json')).json();
const segs=[];const addPl=(pl,flip)=>{for(let i=0;i+1<pl.length;i++){const a=pl[i],b=pl[i+1];segs.push({ax:a[0],az:flip?-a[1]:a[1],bx:b[0],bz:flip?-b[1]:b[1]});}};
for(const c of fnd.city.coastline)addPl(c.points,true);
let world={},info={costa:costaOn};
if(costaOn){const r=await carregarCostaSetores(fetch.bind(window));if(!r.costa)throw new Error('costa: '+r.erro);const costa=r.costa;
  info.recorte=recortarCenaPelaCosta(gltf.scene,costa,THREE);info.recorte.escondidos=info.recorte.escondidos.length;
  const obj=criarObjetoCosta(THREE,costa);scene.add(obj);info.objeto=obj.userData.stats;world=mundoAguaComCosta({},costa);
  const e=await (await fetch('/data/coast/shore-edge.json')).json();for(const pl of e.polylines)addPl(pl,false);}
else{const e=await (await fetch('/data/shore-edge.json')).json();for(const pl of e.polylines)addPl(pl,false);}
const water=createWaterMesh({...world,shoreSegments:segs});scene.add(water);info.agua={bounds:world.oceanBounds??'padrao',shore:water.userData.shoreSource,segmentos:water.userData.shoreSegments};
let t=0;
window.__COAST_LAB__={info,
 view(pos,look){camera.position.set(...pos);camera.lookAt(...look);t+=0.016;water.material.uniforms.uTime.value=t;renderer.render(scene,camera);const ri=renderer.info.render;return {draw:ri.calls,tris:ri.triangles};},
};
hud.textContent=costaOn?'costa autoral ?costa=1 (candidata)':'antes (sem costa)';
window.__COAST_LAB_READY__=true;
