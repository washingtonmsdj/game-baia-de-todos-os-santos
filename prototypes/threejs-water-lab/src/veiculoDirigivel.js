import * as THREE from 'three';
import {criarVeiculo,podeEntrar,entrar,sair,passoVeiculo,cameraChase,resetVeiculo} from './veiculoCore.js';
import {criarEstadoFovPitch,passoFovPitch,reiniciarFovPitch} from './cameraFovPitchCore.js';

// Veículo dirigível mínimo do slice urbano (experimental, opt-in ?vehicle=1).
// Spawn vindo do dado: road-network.json (spawns.vehicle, gerado pelo
// pipeline) quando a rede carregou e validou; fallback declarado = projeção
// do spawn do jogador na rota 'chile'. Nenhuma posição inventada no código.
// Chão: sampleGround(x,z)->y|null vindo do main (superfície suportada + altura
// da rua oficial); sem chão ou degrau >0,9 m o núcleo bloqueia sem chão invisível.
// Raio de entrada (r14): o spawn do dado fica a 4,85 m do spawn do
// jogador (centro do carro aos pés; para-choque a ~2,6 m) e o raio
// antigo de 3,2 m fazia E não entrar no spawn nem o prompt aparecer.
// 5,2 m cobre o spawn sem inventar posição; entrar continua exigindo
// carro parado e desocupado (podeEntrar).
export const RAIO_ENTRAR_VEICULO=5.2;
export function createDrivableVehicle(scene,{config,simulation,player,camera,controls,dimensions,sampleGround,trafficEnabled=false,roadNetwork=null}) {
  const route=simulation.routes.find(r=>r.id==='chile')||simulation.routes[0];
  const dado=roadNetwork?.resumo?.loaded?roadNetwork.resumo.vehicleSpawn:null;
  let spawn,spawnSource,spawnEdge=null,spawnLane=null;
  if(dado) {
    const groundY=sampleGround(dado.position[0],dado.position[2]);
    spawn=[dado.position[0],groundY??dado.position[1],dado.position[2],dado.heading];
    spawnSource='road-network';spawnEdge=dado.edge_id;spawnLane=dado.lane_id;
  } else {
    const projection=route.project(config.spawn);
    const at=route.at(projection.s);
    const heading=Math.atan2(at.direction[0],at.direction[2]);
    const groundY=sampleGround(at.p[0],at.p[2]);
    spawn=[at.p[0],groundY??at.p[1],at.p[2],heading];
    spawnSource='projecao-rota-chile';
  }
  const heading=spawn[3];
  const [largura,altura,comprimento]=dimensions;
  const state=criarVeiculo({x:spawn[0],y:spawn[1],z:spawn[2],heading,comprimento,largura,altura});

  // Mesh placeholder de gameplay nas dimensões do asset oficial do carro;
  // refinamento de modelagem/GLB vem depois do gate jogável.
  const mesh=new THREE.Group();mesh.name='Veiculo dirigivel (experimental)';
  const body=new THREE.Mesh(new THREE.BoxGeometry(largura,altura*.62,comprimento),new THREE.MeshStandardMaterial({color:0xb03a2e,roughness:.55,metalness:.15}));
  body.position.y=altura*.45;mesh.add(body);
  const cabin=new THREE.Mesh(new THREE.BoxGeometry(largura*.86,altura*.42,comprimento*.45),new THREE.MeshStandardMaterial({color:0x22303c,roughness:.3,metalness:.2}));
  cabin.position.set(0,altura*.82,-comprimento*.04);mesh.add(cabin);
  const wheelGeometry=new THREE.CylinderGeometry(.34,.34,.24,12);wheelGeometry.rotateZ(Math.PI/2);
  const wheelMaterial=new THREE.MeshStandardMaterial({color:0x17191c,roughness:.9});
  const wheels=[];
  for(const [x,z] of [[-1,1],[1,1],[-1,-1],[1,-1]]) {
    const wheel=new THREE.Mesh(wheelGeometry,wheelMaterial);
    wheel.position.set(x*(largura/2-.05),.34,z*(comprimento/2-.85));mesh.add(wheel);wheels.push(wheel);
  }
  scene.add(mesh);

  const keys=new Set();let lastBlock=null,collisions=0,distance=0;
  // Batida recebida (r15): overlap NOVO com carro IA enquanto o
  // jogador esta parado/devagar (<3 m/s, limiar do impacto proprio
  // no cameraImpactoCore) vira evento p/ o shake da camera, com
  // velocidade/direcao do agressor. Edge-trigger por id do carro:
  // overlap persistente nao repete; saiu e voltou, repete. O nucleo
  // ainda tem cooldown/limiar proprios. Fila de 1 (o mais recente).
  let overlapIaAntes=new Set(),batidaPendente=null,batidasRecebidas=0,ultimaBatida=null;
  function consumirBatidaRecebida(){const b=batidaPendente;batidaPendente=null;
    return b?{...b,idadeMs:performance.now()-b.quandoMs}:null;}
  const syncMesh=()=>{mesh.position.set(state.pos.x,state.pos.y,state.pos.z);mesh.rotation.set(0,state.heading,0);};
  syncMesh();

  function placePlayer(x,y,z) {
    player.physics.body.setTranslation({x,y:y+.82,z},true);
    player.physics.body.setNextKinematicTranslation({x,y:y+.82,z});
    player.velocityY=0;player.syncCamera();
  }
  function toggle() {
    if(!state.ocupado) {
      if(!podeEntrar(state,player.feet,RAIO_ENTRAR_VEICULO)){lastBlock='longe-do-carro';return false;}
      entrar(state);controls.unlock();keys.clear();overlapIaAntes=new Set();batidaPendente=null;headingCam=null;reCam=0;reLadoCam=0;cameraRe=false;reiniciarFovPitch(fovPitchVeiculo);pitchExtraVeiculo=0;inclinacaoVeiculo=0;placePlayer(state.pos.x,state.pos.y,state.pos.z);return true;
    }
    if(Math.abs(state.velocidade)>0.5)return false;
    const exit=sair(state);if(!exit)return false;
    // Só devolve o jogador em ponto suportado; senão tenta o outro lado,
    // e se nenhum lado tiver chão, continua no carro.
    const mirror=[2*state.pos.x-exit[0],exit[1],2*state.pos.z-exit[2]];
    const spot=player.supported(exit[0],exit[2])?exit:player.supported(mirror[0],mirror[2])?mirror:null;
    if(!spot){state.ocupado=true;lastBlock='saida-sem-chao';return false;}
    keys.clear();headingCam=null;reCam=0;reLadoCam=0;cameraRe=false;reiniciarFovPitch(fovPitchVeiculo);pitchExtraVeiculo=0;inclinacaoVeiculo=0;placePlayer(spot[0],spot[1],spot[2]);return true;
  }
  addEventListener('keydown',e=>{
    if(e.code==='KeyE'&&!e.repeat)toggle();
    if(state.ocupado&&['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))e.preventDefault();
    keys.add(e.code);
  });
  addEventListener('keyup',e=>keys.delete(e.code));
  addEventListener('blur',()=>keys.clear());

  function blockedByObstacle(x,y,z) {
    for(const obstacle of config.obstacles||[]) {
      if(!obstacle.bounds)continue;
      const [lo,hi]=obstacle.bounds;
      if(x>lo[0]+.3&&x<hi[0]-.3&&z>lo[2]+.3&&z<hi[2]-.3&&y<hi[1]&&y+altura>lo[1])return true;
    }
    return false;
  }
  function update(dt) {
    if(!state.ocupado)return;
    const prev={...state.pos},prevHeading=state.heading,prevVel=state.velocidade;
    const result=passoVeiculo(state,{
      acelerar:keys.has('KeyW')||keys.has('ArrowUp'),
      frear:keys.has('KeyS')||keys.has('ArrowDown'),
      esquerda:keys.has('KeyA')||keys.has('ArrowLeft'),
      direita:keys.has('KeyD')||keys.has('ArrowRight'),
      freioMao:keys.has('Space'),
    },dt,sampleGround);
    if(!result.ok){lastBlock=result.motivo;syncMesh();return;}
    const hitObstacle=blockedByObstacle(state.pos.x,state.pos.y,state.pos.z);
    const carrosOverlap=trafficEnabled?simulation.cars.filter(car=>Math.hypot(car.p[0]-state.pos.x,car.p[2]-state.pos.z)<comprimento*.82&&Math.abs(car.p[1]-state.pos.y)<2):[];
    const hitCar=carrosOverlap.length>0;
    // batida recebida: so com velocidade propria abaixo do limiar do
    // impacto proprio; acima disso quem sacode e o stop (nucleo)
    if(Math.abs(prevVel)<3)for(const car of carrosOverlap){
      if(overlapIaAntes.has(car.id))continue;
      const dirBruta=Array.isArray(car.direction)?[car.direction[0],car.direction[2]]
        :[state.pos.x-car.p[0],state.pos.z-car.p[2]];
      const dl=Math.hypot(dirBruta[0],dirBruta[1]);
      const evento={velocidade:Math.abs(car.speed??0),
        direcao:dl>0.001?[dirBruta[0]/dl,dirBruta[1]/dl]:null,
        carroId:car.id,quandoMs:performance.now()};
      batidaPendente=evento;ultimaBatida=evento;batidasRecebidas++;
    }
    overlapIaAntes=new Set(carrosOverlap.map(car=>car.id));
    if(hitObstacle||hitCar) {
      state.pos=prev;state.heading=prevHeading;state.velocidade=0;collisions++;lastBlock=hitObstacle?'obstaculo':'carro-ia';
    } else {
      distance+=Math.hypot(state.pos.x-prev.x,state.pos.z-prev.z);lastBlock=null;
    }
    for(const wheel of wheels)wheel.rotation.x+=state.velocidade*dt/.34;
    // Cápsula do jogador acompanha o carro: tráfego enxerga o veículo e a
    // saída devolve o jogador no lugar certo, sem teleporte para o spawn.
    player.physics.body.setNextKinematicTranslation({x:state.pos.x,y:state.pos.y+.82,z:state.pos.z});
    syncMesh();
  }
  let headingCam=null,chaseDistancia=null,reCam=0,reLadoCam=0,cameraRe=false;const fovPitchVeiculo=criarEstadoFovPitch();let pitchExtraVeiculo=0,inclinacaoVeiculo=0;
  function syncCamera(dt=1/60) {
    const chase=cameraChase(state,8.5,3.2,{headingCam,dt,re:reCam,ladoRe:reLadoCam});
    headingCam=chase.headingCam;reCam=chase.re;reLadoCam=chase.ladoRe;cameraRe=chase.cameraRe;chaseDistancia=Math.round(chase.distancia*100)/100;
    camera.position.lerp(new THREE.Vector3(...chase.pos),1-Math.exp(-Math.max(dt,.001)*10));
    // Antecipação de pitch em ladeira: o alvo de olhar sobe/desce com a
    // inclinação derivada do movimento (cameraFovPitchCore); o FOV kick
    // dirigindo é do cameraModos (escritor único do camera.fov).
    const snapPitch=passoFovPitch(fovPitchVeiculo,{alvo:[state.pos.x,state.pos.y,state.pos.z],dt,contexto:'veiculo'});
    pitchExtraVeiculo=snapPitch.pitchExtra;inclinacaoVeiculo=snapPitch.inclinacao;
    const alvoOlhar=[...chase.alvo];
    alvoOlhar[1]+=Math.tan(pitchExtraVeiculo)*(chase.distancia+2);
    camera.lookAt(...alvoOlhar);
  }
  function reset() {resetVeiculo(state,spawn);lastBlock=null;headingCam=null;reCam=0;reLadoCam=0;cameraRe=false;reiniciarFovPitch(fovPitchVeiculo);pitchExtraVeiculo=0;inclinacaoVeiculo=0;syncMesh();if(state.ocupado)placePlayer(state.pos.x,state.pos.y,state.pos.z);}
  function snapshot() {
    return {enabled:true,occupied:state.ocupado,speed:state.velocidade,speedKmh:Math.abs(state.velocidade)*3.6,heading:state.heading,position:[state.pos.x,state.pos.y,state.pos.z],spawn:spawn.slice(),spawnSource,spawnEdge,spawnLane,route:route.id,distance,collisions,lastBlock,batidasRecebidas,ultimaBatidaRecebida:ultimaBatida?{velocidade:Math.round(ultimaBatida.velocidade*100)/100,direcao:ultimaBatida.direcao?ultimaBatida.direcao.map(v=>Math.round(v*1000)/1000):null,carroId:ultimaBatida.carroId}:null,nearPlayer:podeEntrar(state,player.feet,RAIO_ENTRAR_VEICULO),distanciaJogadorM:Math.round(Math.hypot(state.pos.x-player.feet[0],state.pos.z-player.feet[2])*10)/10,dicaEntrada:!state.ocupado&&Math.hypot(state.pos.x-player.feet[0],state.pos.z-player.feet[2])<=9,chase:{headingCam:headingCam==null?null:Math.round(headingCam*1000)/1000,distancia:chaseDistancia,re:Math.round(reCam*1000)/1000,cameraRe,ladoRe:reLadoCam,pitchExtraGraus:Math.round(pitchExtraVeiculo*57.2958*100)/100,inclinacao:Math.round(inclinacaoVeiculo*1000)/1000}};
  }
  return {mesh,state,spawn,toggle,update,syncCamera,reset,snapshot,consumirBatidaRecebida,get occupied(){return state.ocupado;},get nearPlayer(){return podeEntrar(state,player.feet,RAIO_ENTRAR_VEICULO);}};
}
