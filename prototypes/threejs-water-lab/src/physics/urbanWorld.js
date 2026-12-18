import RAPIER from '../../vendor/rapier3d-compat/rapier.es.js';
import { collisionSurfaces } from '../stepsRamp.js';
import { partitionCollision } from '../lateralCollision.js';
import { createLateralColliders, adicionarColisoresLaterais, removerColisoresRapier, criarCollidersTrimeshRapier } from '../lateralCollisionRapier.js';
import { DIMENSAO_CARRO_MAX_M } from '../batidaPedestreCore.js';
import { COORD_MAX_M } from '../geometriaQuadCore.mjs';

// Coordenada de mundo na regua unica das redes (50 km), por indice:
// every() pula buraco de array esparso e finito absurdo (1e308) vira
// Infinity no Float32 do Rapier — collider envenenado ou erro opaco.
const coordOk=(v)=>Number.isFinite(v)&&Math.abs(v)<=COORD_MAX_M;

export async function createUrbanPhysics(config,dimensions) {
  // Dimensoes do asset sao SSOT (V8): sem elas o cuboide do carro IA
  // nasceria NaN e envenenaria o broadphase inteiro em silencio.
  // slice().every() pulava buraco ([1.8,,4.4] aceitava altura
  // undefined) e finito>0 aceitava 1e308/mm-como-m: mesmo teto de
  // sanidade do SSOT de dimensoes (batidaPedestreCore/urban.js).
  if(!Array.isArray(dimensions)||dimensions.length<3
    ||![0,1,2].every(i=>Number.isFinite(dimensions[i])
      &&dimensions[i]>0&&dimensions[i]<=DIMENSAO_CARRO_MAX_M))
    throw new Error('createUrbanPhysics exige dimensions_m [largura,altura,comprimento] positivos do asset');
  await RAPIER.init();
  const world=new RAPIER.World({x:0,y:-9.81,z:0});world.timestep=1/60;
  // Escada (role steps): colisão é rampa contínua sobre o footprint autoral,
  // visual segue degrau a degrau. Rampa íngreme/desviada é sinalizada, não achatada.
  // Camada lateral separada do chão: parede não entra em surfaces/support,
  // entra como trimesh estático (preserva o entalhe/abertura B57).
  const partitioned=partitionCollision(config);
  const lateral=createLateralColliders(RAPIER,world,config);
  const collision=collisionSurfaces(partitioned.ground);
  // C7: reports de escada expostos (snapshot/smoke), nao so console.warn —
  // escada nao-subivel virava parede invisivel sem sinal observavel.
  const stepsReports=new Map();
  // Chave unica por report (sufixo sequencial): duas escadas com o mesmo
  // id no mesmo setor nao se sobrescrevem no snapshot.
  let stepsSeq=0;
  const registrarSteps=(chave,reports)=>{for(const report of reports){stepsReports.set(`${chave}:${report.id??'sem-id'}:${stepsSeq++}`,{chave,...report});if(!report.climbable||!report.deviationOk)console.warn('[steps-ramp]',report);}};
  const limparSteps=(chave)=>{for(const k of [...stepsReports.keys()])if(k.startsWith(`${chave}:`))stepsReports.delete(k);};
  registrarSteps('boot',collision.reports);
  for(const mesh of collision.surfaces)world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(mesh.positions),new Uint32Array(mesh.indices)));
  // Obstaculo quebrado nao derruba o boot: vertices NaN/curtos faziam o
  // convexHull do Rapier lancar erro opaco (RuntimeError) e obstacles
  // nao-array lancava TypeError — bounds invalido ja era rejeitado com
  // aviso, vertices nao. Rejeita nomeado e segue sem o collider.
  if(config?.obstacles!=null&&!Array.isArray(config.obstacles))
    console.warn('[urbanWorld] obstacles nao-array ignorado');
  for(const obstacle of Array.isArray(config?.obstacles)?config.obstacles:[]) {
    const vertices=obstacle?.vertices;
    // Por indice e com teto: esparso/absurdo passava no every() e o
    // convexHull lancava erro opaco do Rapier, derrubando o boot que
    // este gate existe para proteger; bounds idem (esparso lancava
    // na translacao, absurdo criava cuboide de 1e308 m).
    let verticesOk=Array.isArray(vertices)&&vertices.length>=9&&vertices.length%3===0;
    if(verticesOk)for(let i=0;i<vertices.length;i++)if(!coordOk(vertices[i])){verticesOk=false;break;}
    if(verticesOk) {
      const desc=RAPIER.ColliderDesc.convexHull(new Float32Array(vertices));if(desc)world.createCollider(desc);
    }
    else if(Array.isArray(obstacle?.bounds?.[0])&&Array.isArray(obstacle?.bounds?.[1])
      &&obstacle.bounds[0].length===3&&obstacle.bounds[1].length===3
      &&[0,1,2].every(i=>coordOk(obstacle.bounds[0][i])&&coordOk(obstacle.bounds[1][i])
        &&obstacle.bounds[1][i]>obstacle.bounds[0][i])) {
      const [lo,hi]=obstacle.bounds;world.createCollider(RAPIER.ColliderDesc.cuboid(...lo.map((v,i)=>(hi[i]-v)/2)).setTranslation(...lo.map((v,i)=>(hi[i]+v)/2)));
    } else console.warn('[urbanWorld] obstaculo sem vertices/bounds validos ignorado',obstacle?.id??null);
  }
  const body=world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
  const capsule=world.createCollider(RAPIER.ColliderDesc.capsule(.5,.32),body);
  const controller=world.createCharacterController(.025);
  // Slide alinhado a subida (45 graus): encosta mais ingreme que o subivel
  // desliza de volta em vez de virar chao ficavel (banda 45-60 escalava a
  // escarpa fora das escadarias). Rua/ladeira legitima do slice: 0
  // triangulos road/walkable/curb acima de 45 graus fora da face do curb.
  controller.enableAutostep(.24,.3,false);controller.enableSnapToGround(.35);controller.setMaxSlopeClimbAngle(Math.PI/4);controller.setMinSlopeSlideAngle(Math.PI/4);
  // Corpos dos carros IA por id (Map, nao array indexado: id fora da
  // faixa 0..n-1 nao vira array esparso gigante). Carro que sai da
  // simulacao ou chega com dado quebrado perde o corpo — corpo orfao e
  // parede invisivel no meio da rua, e translacao NaN envenena o mundo.
  const cars=new Map();let ultimosCarrosIA=[];
  function updateCars(simulation) {
    const lista=Array.isArray(simulation?.cars)?simulation.cars:[];
    ultimosCarrosIA=lista;
    const vivos=new Set();
    for(const car of lista) {
      // Posicao fora do teto de mundo envenenava a translacao
      // cinematica; hypot de direcao absurda transbordava p/
      // Infinity e passava — maior componente decide o degenerado.
      const valido=car&&[car.p?.[0],car.p?.[1],car.p?.[2]].every(coordOk)
        &&[car.direction?.[0],car.direction?.[2]].every(Number.isFinite)
        &&Math.max(Math.abs(car.direction[0]),Math.abs(car.direction[2]))>1e-6;
      if(!valido)continue;
      vivos.add(car.id);
      if(!cars.has(car.id)) {const b=world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());world.createCollider(RAPIER.ColliderDesc.cuboid(dimensions[0]/2,dimensions[1]/2,dimensions[2]/2),b);cars.set(car.id,b);}
      const yaw=Math.atan2(car.direction[0],car.direction[2]);const b=cars.get(car.id);
      b.setNextKinematicTranslation({x:car.p[0],y:car.p[1]+dimensions[1]/2,z:car.p[2]});b.setNextKinematicRotation({x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)});
    }
    for(const [id,b] of [...cars])if(!vivos.has(id)){cars.delete(id);world.removeRigidBody(b);}
  }
  // Colisão dinâmica por chave (streaming de ruas, onda 2 nº 9): setores
  // residentes entram/saem sem reconstruir o mundo. Chão passa pela mesma
  // partição/rampa de escada do boot; lateral idem. Premissa declarada:
  // NPC/tráfego atuais rodam no slice, não sobre a rede autoral — agentes
  // longe do jogador não dependem destes colliders (dívida registrada
  // para quando a simulação ligar à rede autoral).
  const colisoresDinamicos=new Map();
  function adicionarColisores(chave,surfaces=[],lateralMeshes=[]) {
    if(colisoresDinamicos.has(chave))removerColisores(chave);
    const part=partitionCollision({surfaces,lateralCollision:lateralMeshes});
    const col=collisionSurfaces(part.ground);
    registrarSteps(chave,col.reports);
    // Transacional: falhar no meio (chao ou lateral) nao deixa collider
    // orfao nem report de escada de setor que nao entrou — o hook de
    // descarga do streaming chama removerColisores, que so alcanca o
    // que esta registrado em colisoresDinamicos.
    let chao=[];
    try {
      chao=criarCollidersTrimeshRapier(RAPIER,world,col.surfaces);
      const lat=adicionarColisoresLaterais(RAPIER,world,part.lateral);
      colisoresDinamicos.set(chave,[...chao,...lat.colliders]);
      return {chao:chao.length,lateral:lat.colliders.length};
    } catch(erro) {
      removerColisoresRapier(world,chao);
      limparSteps(chave);
      throw erro;
    }
  }
  function removerColisores(chave) {
    const lista=colisoresDinamicos.get(chave);
    if(!lista)return 0;
    colisoresDinamicos.delete(chave);
    limparSteps(chave);
    return removerColisoresRapier(world,lista);
  }
  return {world,body,capsule,controller,updateCars,lateralStats:lateral.stats,
    // Fonte unica p/ despenetracao do jogador (C5): carros do ultimo
    // updateCars + dimensoes do asset (comprimento=z, largura=x).
    carrosIA:()=>({carros:ultimosCarrosIA,comprimento:dimensions[2],largura:dimensions[0]}),
    stepsReports:()=>[...stepsReports.values()],
    adicionarColisores,removerColisores,
    colisoresDinamicosStats:()=>({chaves:[...colisoresDinamicos.keys()],
      colliders:[...colisoresDinamicos.values()].reduce((a,l)=>a+l.length,0)})};
}
