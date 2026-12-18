import RAPIER from '../../vendor/rapier3d-compat/rapier.es.js';
import { collisionSurfaces } from '../stepsRamp.js';
import { partitionCollision } from '../lateralCollision.js';
import { createLateralColliders, adicionarColisoresLaterais, removerColisoresRapier, criarCollidersTrimeshRapier } from '../lateralCollisionRapier.js';
import { DIMENSAO_CARRO_MAX_M } from '../batidaPedestreCore.js';
import { CAMPO_ILEGIVEL, COORD_MAX_M, LISTA_GEOMETRIA_MAX, ehLista,
  lerCampo } from '../geometriaQuadCore.mjs';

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
  // Fotografia unica: getter mutante validava 1,8 e entregava 1e308
  // no cuboide do updateCars/carrosIA; revogado lancava cru.
  const dimensoes=[0,1,2].map(i=>lerCampo(dimensions,i));
  if(!ehLista(dimensions)||!(lerCampo(dimensions,'length')>=3)
    ||!dimensoes.every(v=>Number.isFinite(v)
      &&v>0&&v<=DIMENSAO_CARRO_MAX_M))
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
  // Fronteira fotografada campo a campo, uma unica vez (mesma regua
  // do updateCars): getter hostil em obstacles/vertices/bounds/id e
  // lista revogada lancavam o erro cru no boot, e obstacles esparsa
  // de milhoes iterava buraco a buraco com um aviso por buraco
  // (42 s p/ 5 milhoes na sonda). Lista acima do teto SSOT vale
  // malformada inteira (nunca truncar fingindo a camada), item
  // ilegivel vale sem collider e o sao ao lado segue entrando; o
  // fotografado e o entregue ao Rapier (mutante nao troca vertices
  // entre conferir e criar). Teto de sanidade do dado, nao de
  // qualidade: cidade maior escala por setores em qualquer tier —
  // GTX 750 e piso, nao teto.
  const obstaculosBrutos=lerCampo(config,'obstacles');
  const totalObstaculos=ehLista(obstaculosBrutos)
    ?lerCampo(obstaculosBrutos,'length'):0;
  const listaObstaculosOk=ehLista(obstaculosBrutos)
    &&Number.isInteger(totalObstaculos)
    &&totalObstaculos>=0&&totalObstaculos<=LISTA_GEOMETRIA_MAX;
  const nObstaculos=listaObstaculosOk?totalObstaculos:0;
  if(obstaculosBrutos!=null&&!listaObstaculosOk)
    console.warn('[urbanWorld] obstacles nao-array/ilegivel ignorado');
  for(let o=0;o<nObstaculos;o++) {
    const obstacle=lerCampo(obstaculosBrutos,o);
    const idBruto=lerCampo(obstacle,'id');
    const id=(typeof idBruto==='string'&&idBruto.length<=160)
      ||Number.isFinite(idBruto)?idBruto:null;
    const verticesBrutos=lerCampo(obstacle,'vertices');
    const totalVertices=ehLista(verticesBrutos)
      ?lerCampo(verticesBrutos,'length'):0;
    // Por indice e com teto: esparso/absurdo passava no every() e o
    // convexHull lancava erro opaco do Rapier, derrubando o boot que
    // este gate existe para proteger; bounds idem (esparso lancava
    // na translacao, absurdo criava cuboide de 1e308 m).
    let vertices=null;
    if(Number.isInteger(totalVertices)&&totalVertices>=9
      &&totalVertices%3===0&&totalVertices<=LISTA_GEOMETRIA_MAX) {
      const foto=new Array(totalVertices);
      let ok=true;
      for(let i=0;i<totalVertices;i++) {
        foto[i]=lerCampo(verticesBrutos,i);
        if(!coordOk(foto[i])){ok=false;break;}
      }
      if(ok)vertices=foto;
    }
    if(vertices) {
      const desc=RAPIER.ColliderDesc.convexHull(new Float32Array(vertices));if(desc)world.createCollider(desc);
      continue;
    }
    const boundsBrutos=lerCampo(obstacle,'bounds');
    const fotoPonto=(p)=>ehLista(p)&&lerCampo(p,'length')===3
      ?[0,1,2].map(i=>lerCampo(p,i)):null;
    const lo=fotoPonto(lerCampo(boundsBrutos,0));
    const hi=fotoPonto(lerCampo(boundsBrutos,1));
    if(lo&&hi&&[0,1,2].every(i=>coordOk(lo[i])&&coordOk(hi[i])
        &&hi[i]>lo[i])) {
      world.createCollider(RAPIER.ColliderDesc.cuboid(...lo.map((v,i)=>(hi[i]-v)/2)).setTranslation(...lo.map((v,i)=>(hi[i]+v)/2)));
    } else console.warn('[urbanWorld] obstaculo sem vertices/bounds validos ignorado',id);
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
    // Fronteira fotografada campo a campo, uma unica vez (mesma
    // regua do veiculoDirigivel/supportIndex): simulation/cars
    // revogado ou com getter hostil, e id/p/direction hostis,
    // lancavam o erro cru em todo frame do main; lista esparsa com
    // length de 50 milhoes travava ~7 s iterando buraco. Sem lista
    // provada (ilegivel ou acima do teto SSOT, nunca truncar
    // fingindo trafego), sem carro vivo: corpos saem, sem parede
    // fantasma. So a foto valida entra no corpo e no carrosIA
    // (despenetração le id/p/direction da mesma foto).
    const bruta=lerCampo(simulation,'cars');
    const total=ehLista(bruta)?lerCampo(bruta,'length'):0;
    const n=Number.isInteger(total)&&total>=0
      &&total<=LISTA_GEOMETRIA_MAX?total:0;
    const foto=[];
    const vivos=new Set();
    for(let i=0;i<n;i++) {
      const car=lerCampo(bruta,i);
      if(!car||typeof car!=='object')continue;
      const id=lerCampo(car,'id');
      const pBruto=lerCampo(car,'p');
      const dirBruta=lerCampo(car,'direction');
      const p=[0,1,2].map(k=>lerCampo(pBruto,k));
      const dir=[0,1,2].map(k=>lerCampo(dirBruta,k));
      // Posicao fora do teto de mundo envenenava a translacao
      // cinematica; hypot de direcao absurda transbordava p/
      // Infinity e passava — maior componente decide o degenerado.
      const valido=id!==CAMPO_ILEGIVEL&&p.every(coordOk)
        &&[dir[0],dir[2]].every(Number.isFinite)
        &&Math.max(Math.abs(dir[0]),Math.abs(dir[2]))>1e-6;
      if(!valido)continue;
      // Identidade na mesma regua do batidaPedestreCore (texto
      // 1..160 ou numero finito): id ausente/duplicado fundia dois
      // carros num corpo so no Map (segundo sem collider, parede
      // faltando) e id gigante/BigInt/objeto ecoava cru no
      // carrosIA (JSON de 100 mil / serializacao lancando). Fora
      // da regua ou repetido no frame vale sem-id:<indice>
      // declarado — cada carro visivel mantem o proprio corpo,
      // nunca truncado fingindo outro carro de mesmo prefixo.
      // Getter hostil segue fora (CAMPO_ILEGIVEL acima): ilegivel
      // nao e identidade ausente provada.
      let idPublico=(typeof id==='string'&&id!==''&&id.length<=160)
        ||Number.isFinite(id)?id:`sem-id:${i}`;
      if(vivos.has(idPublico))idPublico=`sem-id:${i}`;
      while(vivos.has(idPublico))idPublico=`${idPublico}:${i}`;
      const carro={id:idPublico,p,direction:[dir[0],
        Number.isFinite(dir[1])?dir[1]:0,dir[2]]};
      foto.push(carro);
      vivos.add(idPublico);
      if(!cars.has(idPublico)) {const b=world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());world.createCollider(RAPIER.ColliderDesc.cuboid(dimensoes[0]/2,dimensoes[1]/2,dimensoes[2]/2),b);cars.set(idPublico,b);}
      const yaw=Math.atan2(dir[0],dir[2]);const b=cars.get(idPublico);
      b.setNextKinematicTranslation({x:p[0],y:p[1]+dimensoes[1]/2,z:p[2]});b.setNextKinematicRotation({x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)});
    }
    ultimosCarrosIA=foto;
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
    carrosIA:()=>({carros:ultimosCarrosIA.map(c=>({id:c.id,p:[...c.p],
      direction:[...c.direction]})),
      comprimento:dimensoes[2],largura:dimensoes[0]}),
    stepsReports:()=>[...stepsReports.values()],
    adicionarColisores,removerColisores,
    colisoresDinamicosStats:()=>({chaves:[...colisoresDinamicos.keys()],
      colliders:[...colisoresDinamicos.values()].reduce((a,l)=>a+l.length,0)})};
}
