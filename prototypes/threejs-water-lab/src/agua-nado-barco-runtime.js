// Adaptador Three.js — copiar para prototypes/threejs-water-lab/src/
// Não substitui UrbanPlayer: sobrepõe água/nado/barco ao corpo físico existente.
import * as THREE from 'three';
import {createWaterMesh,sampleWaterHeight} from './water.js';
import {classifyPlayer,swimTargetY,stepBoat} from './agua-nado-barco-core.mjs';
import {sampleGameplayGround,isWaterAt,configureTerrain} from './terrain.js';
import {stepUnderwater,underwaterBlend,fogForBlend} from './camera-submersa-core.mjs';
import {sampleCurrent,driftForMode,validateCurrents} from './correntes-core.mjs';
import {CANDIDATE_CAUSTICS,validateCaustics} from './causticas-core.mjs';
import {createCausticsController} from './causticas-three.mjs';
import {collectBottomMaterials} from './causticas-fundo.mjs';
import {CANDIDATE_SHORE_FOAM,validateShoreFoam} from './espuma-core.mjs';
import {collectFoamMaterials,createShoreFoamController} from './espuma-margem.mjs';
import {CANDIDATE_WATER_REFLECTION,validateWaterReflection} from './reflexo-core.mjs';
import {createPlanarReflection} from './reflexo-three.mjs';
import {CANDIDATE_WATER_AMBIENT_AUDIO,validateWaterAmbientAudio,ambientWaterMix} from './som-agua-core.mjs';
import {createWaterAmbientAudio} from './som-agua-webaudio.mjs';
import {CANDIDATE_COASTLINE_DISTANCE,validateCoastlineDistance} from './distancia-coastline-core.mjs';
import {CANDIDATE_SHORE_EDGE,validateShoreEdge,createShoreMargin} from './borda-cais-core.mjs';
import {parseWaterPolygon,validateBoatSpawnPolygon} from './waterPolygonCore.mjs';

export async function createWaterRuntime(scene,{player,world,camera,renderer,boatSpawn={x:-390,z:120,heading:0},causticsMaterials=[],audioEnabled=false,audioVolume=1,waterDistanceAt=null}={}) {
  // Coastline é dado, não retângulo: sem ela isWaterAt() é sempre falso.
  // O mesmo documento alimenta o campo de distância da margem (som a pé):
  // city.coastline em blender_world_meters -> segmentos runtime + BVH.
  // Sem coastline no dado, campo ok=false e o som segue silêncio declarado.
  let foundationDoc=null;
  try { foundationDoc=await (await fetch('/data/foundation_runtime.json')).json();
    configureTerrain(foundationDoc); } catch {}
  // Borda do cais: fonte complementar à coastline (que passa a 1,0 m
  // do píer em runtime (-267,-304)); fallback onde o OSM falha/some.
  // shore-edge.json é gerado da geometria exportada (tools/runtime/
  // shore_edge.py); ausente/404 = só coastline, como antes.
  let shoreEdgeDoc=null;
  try { const r=await fetch('/data/shore-edge.json');
    if(r.ok) shoreEdgeDoc=await r.json(); } catch {}
  const coastlineConfig=world?.coastline_distance&&validateCoastlineDistance(world.coastline_distance).ok
    ?world.coastline_distance:CANDIDATE_COASTLINE_DISTANCE;
  const shoreMarginConfig=world?.shore_margin&&validateShoreEdge(world.shore_margin).ok
    ?{...CANDIDATE_SHORE_EDGE,...world.shore_margin,
      audibleDistanceM:coastlineConfig.audibleDistanceM}
    :{...CANDIDATE_SHORE_EDGE,audibleDistanceM:coastlineConfig.audibleDistanceM};
  const margin=createShoreMargin({coastlineDoc:foundationDoc,
    shoreEdgeDoc,config:shoreMarginConfig});
  const coastline=margin.coastline;
  const cameraForwardVec=new THREE.Vector3();
  const mesh=createWaterMesh(world); const waterLevel=mesh.userData.waterLevel; scene.add(mesh);
  const boatMesh=new THREE.Group();
  const hull=new THREE.Mesh(new THREE.BoxGeometry(2.2,.7,6),new THREE.MeshStandardMaterial({color:0x8a4b2a}));
  hull.position.y=.1; boatMesh.add(hull); scene.add(boatMesh);
  // Spawn do barco e dado: water-polygon.json boat_spawn candidato validado
  // contra o poligono; sem dado valido, fallback legado declarado no snapshot.
  let waterPolygon=null, boatSpawnInfo={...boatSpawn,source:'fallback-legado',approved:false};
  try { const r=await fetch('/data/water-polygon.json');
    if(r.ok) waterPolygon=parseWaterPolygon(await r.json()); } catch {}
  const spawnCheck=validateBoatSpawnPolygon(waterPolygon);
  if(spawnCheck.ok) boatSpawnInfo={...waterPolygon.boatSpawn};
  else console.warn('[agua] boat_spawn sem dado valido, fallback legado',spawnCheck.problems);
  let boat={x:boatSpawnInfo.x,z:boatSpawnInfo.z,heading:boatSpawnInfo.heading||0,speed:0,y:.53,pitch:0,roll:0}, aboard=false, time=0, mode='A PÉ';
  let underwater=false, fogBlend=0; let heightAtPlayer=player?sampleWaterHeight(player.feet[0],player.feet[2],0,waterLevel):null;
  // Correntes: dado engine-neutro world.water_currents; ausente/inválido = sem corrente.
  const currentsDoc=world?.water_currents&&validateCurrents(world.water_currents).ok?world.water_currents:null;
  let current={vx:0,vz:0,speed:0};
  // Caústicas: dado engine-neutro world.water_caustics; ausente = candidato
  // (approved:false) porque ?water=1 já é opt-in visual. Só materiais
  // explícitos do fundo/cais + casco: nunca a cidade inteira (custo/falso).
  const causticsConfig=world?.water_caustics&&validateCaustics(world.water_caustics).ok
    ?world.water_caustics:CANDIDATE_CAUSTICS;
  const caustics=createCausticsController({config:causticsConfig,waterLevel,
    quality:world?.caustics_quality??'medium'});
  caustics.register(hull.material);
  for(const m of causticsMaterials) caustics.register(m);
  // Fundo real: materiais dos setores do loader (ground-core terreno/
  // cais/contencao + mesh de fundo em visual-cell), nunca varredura da
  // cena. Streaming registra ao carregar e desregistra ao descarregar;
  // refcount do controlador protege material compartilhado entre setores.
  // Espuma de margem: anima os meshes foam/halo oficiais do water-core
  // (sem plano overlay novo). Dado world.shore_foam; ausente = candidato
  // approved:false, porque ?water=1 já é opt-in visual.
  const foamConfig=world?.shore_foam&&validateShoreFoam(world.shore_foam).ok
    ?world.shore_foam:CANDIDATE_SHORE_FOAM;
  const foam=createShoreFoamController({config:foamConfig,waterLevel,
    quality:world?.foam_quality??world?.caustics_quality??'medium'});
  // Reflexo planar: cena espelhada (Lacerda/cais/barco) sobre o céu
  // analítico do shader. Dado world.water_reflection; ausente =
  // candidato approved:false (?water=1 já é opt-in). Sem renderer,
  // controlador desligado declarado e o céu segue sozinho.
  const reflectionConfig=world?.water_reflection&&validateWaterReflection(world.water_reflection).ok
    ?world.water_reflection:CANDIDATE_WATER_REFLECTION;
  const reflection=createPlanarReflection({THREE,renderer,scene,camera,
    waterMesh:mesh,waterLevel,config:reflectionConfig,
    quality:world?.reflection_quality??world?.caustics_quality??'medium'});
  let reflectionFrame=0;
  // Som ambiente da água: opt-in (?water=1&audio=1), procedural sem
  // asset. Dado world.water_audio; ausente = candidato approved:false.
  // Sem gesto do usuário o AudioContext nem nasce (autoplay policy);
  // sem distância da margem e fora da água, silêncio declarado.
  const audioConfig=world?.water_audio&&validateWaterAmbientAudio(world.water_audio).ok
    ?world.water_audio:CANDIDATE_WATER_AMBIENT_AUDIO;
  const audio=createWaterAmbientAudio({config:audioConfig,
    quality:audioEnabled?(world?.audio_quality??'medium'):'off'});
  if(audioEnabled){
    const unlock=()=>audio.unlock();
    addEventListener('pointerdown',unlock);
    addEventListener('keydown',unlock);
  }
  let audioMix=ambientWaterMix({quality:'off'});
  function updateAudio({x=null,z=null,eyeY=null}={}) {
    let distanceToWaterM=null,shoreBearingRad=null;
    if(x!==null&&z!==null){
      // Injetado (main/teste) vence; senão o campo da coastline do dado.
      // Rumo é relativo ao forward da câmera (pan do som); sem câmera,
      // bearingRad=null e a margem soa no centro, sem inventar lado.
      try{
        let cameraForward=null;
        if(camera?.getWorldDirection){camera.getWorldDirection(cameraForwardVec);
          cameraForward={x:cameraForwardVec.x,z:cameraForwardVec.z};}
        const d=waterDistanceAt?waterDistanceAt(x,z)
          :margin.distanceAt(x,z,{cameraForward});
        if(typeof d==='number') distanceToWaterM=d;
        else if(d){distanceToWaterM=d.distanceM??null;shoreBearingRad=d.bearingRad??null;}
      }catch{distanceToWaterM=null;shoreBearingRad=null;}
    }
    audioMix=ambientWaterMix({distanceToWaterM,shoreBearingRad,mode,aboard,
      overWater:x!==null&&z!==null?isWaterAt(x,z):false,
      boatSpeedMps:boat.speed,currentSpeedMps:current.speed,
      eyeHeightAboveWaterM:eyeY!==null?eyeY-waterLevel:null,
      underwaterBlend:fogBlend,volume:audioVolume,
      quality:audioEnabled?(world?.audio_quality??'medium'):'off',config:audioConfig});
    audio.update(audioMix);
    return audioSnapshot();
  }
  const audioSnapshot=()=>({...audio.snapshot,enabled:audioEnabled,
    distanceSource:audioMix.source,proximity:audioMix.proximity,
    margin:margin.snapshot,coastline:coastline.snapshot});
  const bottomSectors=new Map(); // sectorId -> {materials,meshes,role}
  const foamSectors=new Map(); // sectorId -> {materials,meshes,role}
  function registerSector(entry,sectorScene) {
    if(!entry?.id || bottomSectors.has(entry.id) || foamSectors.has(entry.id)) return null;
    const found=collectBottomMaterials(sectorScene,entry,
      {waterLevel,maxDepthM:causticsConfig.maxDepthM});
    for(const m of found.materials) caustics.register(m);
    bottomSectors.set(entry.id,found);
    const foamFound=collectFoamMaterials(sectorScene,entry);
    for(const m of foamFound.materials) foam.register(m);
    foamSectors.set(entry.id,foamFound);
    return found;
  }
  function unregisterSector(entry) {
    const found=bottomSectors.get(entry?.id);
    const foamFound=foamSectors.get(entry?.id);
    if(!found && !foamFound) return null;
    if(found) for(const m of found.materials) caustics.unregister(m);
    if(foamFound) for(const m of foamFound.materials) foam.unregister(m);
    bottomSectors.delete(entry.id); foamSectors.delete(entry.id);
    return found;
  }
  const foamSnapshot=()=>({...foam.snapshot,
    foamSectors:[...foamSectors.values()].filter(f=>f.meshes>0).length,
    foamMaterials:[...foamSectors.values()].reduce((s,f)=>s+f.materials.length,0),
    foamMeshes:[...foamSectors.values()].reduce((s,f)=>s+f.meshes,0)});
  const causticsSnapshot=()=>({...caustics.snapshot,
    bottomSectors:bottomSectors.size,
    bottomMaterials:[...bottomSectors.values()].reduce((s,f)=>s+f.materials.length,0),
    bottomMeshes:[...bottomSectors.values()].reduce((s,f)=>s+f.meshes,0)});
  const keys=new Set();
  addEventListener('keydown',e=>{keys.add(e.code);
    if(e.code==='KeyF'&&player){const [x,,z]=player.feet;
      if(aboard){aboard=false;player.physics.body.setTranslation({x:boat.x+3,y:boat.y+1,z:boat.z},true);}
      else if(Math.hypot(x-boat.x,z-boat.z)<8) aboard=true;}
  });
  addEventListener('keyup',e=>keys.delete(e.code));
  function update(dt) {
    time+=dt; mesh.material.uniforms.uTime.value=time;
    boat=stepBoat(boat,aboard?{throttle:(keys.has('KeyW')?1:0)-(keys.has('KeyS')?1:0),rudder:(keys.has('KeyA')?1:0)-(keys.has('KeyD')?1:0)}:{},dt,(x,z,t)=>sampleWaterHeight(x,z,t,waterLevel),time);
    if(currentsDoc){const bc=sampleCurrent(currentsDoc,boat.x,boat.z,time);const bd=driftForMode('boat',bc,dt);boat.x+=bd.dx;boat.z+=bd.dz;}
    boatMesh.position.set(boat.x,boat.y,boat.z); boatMesh.rotation.set(boat.pitch,boat.heading,boat.roll);
    if(!player){caustics.update({time,sunElevationDeg:57});foam.update({time,sunElevationDeg:57});
      reflection.update(reflectionFrame++,{cameraY:camera?.position?.y,underwaterBlend:fogBlend});
      return {mode,aboard,boat,time,underwater,fogBlend,current:{...current},caustics:causticsSnapshot(),foam:foamSnapshot(),reflection:reflection.snapshot,audio:updateAudio()};}
    const [x,feetY,z]=player.feet, surfaceY=sampleWaterHeight(x,z,time,waterLevel); heightAtPlayer=surfaceY;
    const overWater=isWaterAt(x,z);
    // Câmera submersa: olho cruzou a superfície sobre água -> fog/background
    // migram p/ submerso (histerese+blend); emergir restaura o fog do main.js.
    const eyeY=camera?.position?.y ?? feetY+1.72;
    underwater=overWater&&stepUnderwater(underwater,eyeY,surfaceY);
    const targetBlend=underwater?Math.max(underwaterBlend(eyeY,surfaceY),0.35):0;
    fogBlend+=(targetBlend-fogBlend)*Math.min(1,dt*5);
    if(targetBlend===0&&fogBlend<0.001) fogBlend=0;
    if(scene.fog){const f=fogForBlend(fogBlend);
      scene.fog.color.setHex(f.color);scene.fog.near=f.near;scene.fog.far=f.far;
      scene.background?.setHex?.(f.color);}
    // Sol fixo do water.js ~= 57°; com ciclo dia/noite, passar elevação real.
    caustics.update({time,sunElevationDeg:57,underwaterBlend:fogBlend});
    foam.update({time,sunElevationDeg:57,underwaterBlend:fogBlend});
    reflection.update(reflectionFrame++,{cameraY:eyeY,underwaterBlend:fogBlend});
    mode=aboard?'BARCO':classifyPlayer({feetY,groundY:sampleGameplayGround(x,z),surfaceY,overWater,diveKey:keys.has('KeyQ')});
    player.mode=mode;
    current=currentsDoc?sampleCurrent(currentsDoc,aboard?boat.x:x,aboard?boat.z:z,time):{vx:0,vz:0,speed:0};
    const drift=driftForMode(aboard?'boat':mode==='NADANDO'?'swim':mode==='MERGULHO'?'dive':'foot',current,dt);
    if(aboard){player.physics.body.setNextKinematicTranslation({x:boat.x,y:boat.y+1.35,z:boat.z});}
    else if(mode!=='A PÉ'){
      // Nado/mergulho: corpo cinemático segue alvo de flutuação; UrbanPlayer
      // continua dono de WASD/câmera. Q desce, E/Espaço sobe.
      const p=player.physics.body.translation();
      const target=swimTargetY(surfaceY,mode)+.82+(keys.has('KeyQ')?-1.2:0)+((keys.has('KeyE')||keys.has('Space'))?.8:0);
      player.physics.body.setNextKinematicTranslation({x:p.x+drift.dx,y:p.y+(target-p.y)*Math.min(1,dt*4),z:p.z+drift.dz});
      player.velocityY=0;
    }
    return {mode,aboard,boat:{...boat},surfaceY,heightAtPlayer,time,underwater,fogBlend,current:{...current},caustics:causticsSnapshot(),foam:foamSnapshot(),reflection:reflection.snapshot,audio:updateAudio({x,z,eyeY})};
  }
  return {mesh,boatMesh,update,sampleWaterHeight:(x,z,t=time)=>sampleWaterHeight(x,z,t,waterLevel),get mode(){return mode},get aboard(){return aboard},get underwater(){return underwater},get fogBlend(){return fogBlend},get heightAtPlayer(){return heightAtPlayer},get current(){return {...current}},get caustics(){return causticsSnapshot()},get foam(){return foamSnapshot()},get reflection(){return reflection.snapshot},get audio(){return audioSnapshot()},get coastline(){return coastline.snapshot},get margin(){return margin.snapshot},get boatSpawn(){return {...boatSpawnInfo}},get waterPolygon(){return waterPolygon?{approved:waterPolygon.approved,level:waterPolygon.level,polygons:waterPolygon.polygons.length,spawnCheck}:null},unlockAudio:()=>audio.unlock(),setAudioMuted:v=>audio.setMuted(v),registerSector,unregisterSector};
}
