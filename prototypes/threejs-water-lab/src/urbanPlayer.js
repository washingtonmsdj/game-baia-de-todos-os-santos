import * as THREE from 'three';
import { createSupportIndex } from './supportIndex.js';
import { partitionCollision } from './lateralCollision.js';
import { resolverDespenetracaoJogador,
  DIMENSAO_CARRO_MAX_M } from './batidaPedestreCore.js';
import { CAMPO_ILEGIVEL as CAMPO_ILEGIVEL_GEO, COORD_MAX_M,
  LISTA_GEOMETRIA_MAX, lerCampo, ehLista } from './geometriaQuadCore.mjs';
import { normalizarRumo } from './avatarAnimCore.js';
import { CAMPO_ILEGIVEL, campoEvento, impedirEvento,
  ligarOuvinte, desligarOuvinte } from './dialogoFoco.js';

// Limite de queda: abaixo do chao jogavel mais baixo declarado nas
// superficies (sem o terreno proxy, que desce a escarpa), nunca relativo
// ao spawn. Antes era spawnY-20: na Cidade Alta (spawn ~68 m) o limite
// caia em ~48 m e resetava o jogador em chao legitimo da Cidade Baixa
// (~7 m) — o "kill plane" que travou a integracao da rede autoral.
// Rede de seguranca declarada, 5 m abaixo do chao autoral/slice.
// Faixa de Y de chao jogavel (generosa: agua 0,35, batimetria candidata
// -16, Cidade Alta ~68). Vertice finito absurdo em mesh valida (dado
// corrompido/streaming) nao pode nascer limite: y=-1e308 punha o limite
// em -1e308 e a queda nunca resetava; y=1e308 sozinho resetava em loop.
export const Y_CHAO_JOGAVEL_MIN_M=-100;
export const Y_CHAO_JOGAVEL_MAX_M=1000;
const yChaoJogavel=y=>Number.isFinite(y)
  &&y>=Y_CHAO_JOGAVEL_MIN_M&&y<=Y_CHAO_JOGAVEL_MAX_M;
const coordJogavel=v=>Number.isFinite(v)&&Math.abs(v)<=COORD_MAX_M;
// O limiteQueda ja saneava spawnY, mas o reset usava spawn/crossing/
// heading crus: dado absurdo teleportava a capsula a 1e308 m e punha
// NaN/1e308 na rotacao da camera, sem recuperacao pelo WASD. Componente
// quebrado cai na origem declarada; o valido segue exato.
// Fotografia do spawn, campo a campo e uma unica vez: getter
// hostil em config.spawn/indice ou proxy revogado lancava o erro cru
// no reset/limite de queda, e spawn mutante era relido entre
// conferir e usar. Ilegivel vale ausente (origem/fallback declarado
// rio abaixo); o valido segue exato.
function fotografarSpawn(config) {
  const s=lerCampo(config,'spawn');
  return ehLista(s)?[lerCampo(s,0),lerCampo(s,1),lerCampo(s,2)]:[];
}
function spawnSaneado(config) {
  const s=fotografarSpawn(config);
  return [coordJogavel(s[0])?s[0]:0,
    yChaoJogavel(s[1])?s[1]:0,
    coordJogavel(s[2])?s[2]:0];
}
// Menor Y de chao jogavel da lista, leitura protegida campo a campo:
// item/role/positions/length/indice hostil ou revogado lancava o
// erro cru e derrubava o limite inteiro — inclusive o chao sao ao
// lado. Item ilegivel vale sem chao provado dele; terreno proxy
// segue fora do minimo; positions so lista/vista tipada (string nao
// itera caractere inventando vertice). Cada campo lido 1x: o
// conferido e o usado, sem copiar a malha inteira. Contagem sem
// teto era o elo restante: lista/positions esparsa de 50 milhoes
// travava a criacao/reset por segundos fotografando buraco. Mesmo
// teto SSOT das listas de geometria (LISTA_GEOMETRIA_MAX, folga
// p/ cidade maior em qualquer tier — GTX 750 e piso, nao teto):
// lista acima do teto vale malformada inteira (nunca truncar em
// silencio e perder o chao mais baixo), positions acima do teto
// vale item sem chao provado e o sao ao lado segue mandando.
function menorYChao(lista) {
  let min=Infinity;
  if(!ehLista(lista))return min;
  const n=lerCampo(lista,'length');
  if(!Number.isInteger(n)||n<0||n>LISTA_GEOMETRIA_MAX)return min;
  for(let k=0;k<n;k++) {
    const s=lerCampo(lista,k);
    if(!s||(typeof s!=='object'&&typeof s!=='function'))continue;
    if(lerCampo(s,'role')==='terrain')continue;
    const p=lerCampo(s,'positions');
    let vista=false;
    try{vista=ArrayBuffer.isView(p);}catch{/* ilegivel: sem chao */}
    if(!ehLista(p)&&!vista)continue;
    const m=lerCampo(p,'length');
    if(!Number.isInteger(m)||m<0||m>LISTA_GEOMETRIA_MAX)continue;
    for(let i=1;i<m;i+=3) {
      const y=lerCampo(p,i);
      if(yChaoJogavel(y)&&y<min)min=y;
    }
  }
  return min;
}
// Fotografia XZ do ponto de crossing, campo a campo e uma unica
// vez: getter hostil em crossing/points/indice ou proxy revogado
// lancava o erro cru na criacao/reset (recuperacao de queda), e
// ponto mutante era relido entre conferir e mirar. Ilegivel vale
// sem ponto provado (heading/frente declarados rio abaixo).
function pontoCrossingFoto(p) {
  if(!ehLista(p))return null;
  const x=lerCampo(p,0),z=lerCampo(p,2);
  return coordJogavel(x)&&coordJogavel(z)?[x,z]:null;
}
export function limiteQueda(config,ground=null) {
  // Mesma particao da fisica/suporte: mesh rejeitada ou lateral nao nasce
  // limite. Terreno proxy fica fora do minimo (desce a escarpa abaixo do
  // jogavel); quem esta em pe nele e protegido pelo guard grounded.
  // Ground explicito malformado (numero/objeto do dado quebrado) ou
  // item null lancava TypeError em vez do fallback spawn-20 abaixo —
  // e item quebrado ao lado de chao valido derrubava o limite
  // inteiro. So lista de verdade e item presente contam, mesma
  // regua da lista de meshes da partitionCollision; getter
  // hostil/revogado idem, pela regua unica menorYChao.
  const lista=ground??partitionCollision(config).ground;
  const min=menorYChao(lista);
  if(Number.isFinite(min))return min-5;
  // Fallback spawn-20 saneado: spawn NaN/absurdo gerava limite NaN/1e308
  // e o reset de queda nunca disparava (comparacao sempre falsa).
  const spawnY=fotografarSpawn(config)[1];
  return (yChaoJogavel(spawnY)?spawnY:0)-20;
}

export class UrbanPlayer {
  constructor(camera,controls,physics,config) {
    this.camera=camera;this.controls=controls;this.physics=physics;this.config=config;this.keys=new Set();this.mode='A PÉ';this.velocityY=0;this.grounded=false;this.falls=0;this.distance=0;this.move=new THREE.Vector3();
    // Suporte de chão só com superfícies de chão particionadas (mesma
    // partição da física em urbanWorld): parede lateral que vazar para
    // config.surfaces não vira chão invisível no supported()/deslize.
    this.partitionedCollision=partitionCollision(config);
    this.supportIndex=createSupportIndex(this.partitionedCollision.ground);this.fallLimit=limiteQueda(config,this.partitionedCollision.ground);
    // Sem KeyR aqui (V3): dono unico do R e o main, que decide veiculo x a
    // pe. O reset incondicional daqui teleportava a capsula dirigindo e
    // so a ordem dos listeners mascarava; reordenar imports quebrava o R.
    this.onDown=e=>{
      if(this.disposed)return;
      // Fronteira de evento (SSOT dialogoFoco, mesma regua das
      // cameras/telas): campo ilegivel nao derruba o handler global
      // nem inventa comando, e flag coagida ('false' truthy) nao
      // bloqueia a tecla sa. Modificador/alvo ilegivel bloqueia
      // fail-closed (nao prova que nao e atalho/campo do menu);
      // codigo so texto entra no conjunto.
      const modificadores=['ctrlKey','metaKey','altKey']
        .map(campo=>campoEvento(e,campo));
      if(modificadores.some(v=>v===CAMPO_ILEGIVEL||v===true))return;
      // Tecla em campo do menu e do menu: preventDefault global de
      // Space/setas roubava a ativacao por teclado (checkbox focado)
      // e o WASD digitado vazava para o jogador ao retomar. Botao
      // focado so retem as teclas nativas dele (Space/Enter/setas):
      // clicar num botao do HUD nao pode matar WASD/Shift do jogador.
      // Atalho com Ctrl/Meta/Alt e do navegador/SO, nao comando:
      // Ctrl+A strafava e Alt+W andava (Shift segue valendo: correr).
      const alvo=campoEvento(e,'target');
      if(alvo===CAMPO_ILEGIVEL)return;
      let tag=null;
      if(alvo){
        const editavel=campoEvento(alvo,'isContentEditable');
        tag=campoEvento(alvo,'tagName');
        if(editavel===CAMPO_ILEGIVEL||tag===CAMPO_ILEGIVEL
          ||editavel===true
          ||['INPUT','SELECT','TEXTAREA'].includes(tag))return;
      }
      const codigo=campoEvento(e,'code');
      if(typeof codigo!=='string')return;
      if(tag==='BUTTON'
        &&['Space','Enter','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(codigo))return;
      if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(codigo))
        impedirEvento(e);
      // Repeat de Space segurado nao rearma o pulo: sem isto, segurar
      // Espaco vira bunny-hop automatico a cada pouso (o delete no salto
      // era desfeito pelo proximo repeat do SO). Repeat ilegivel idem:
      // nao prova que e o primeiro aperto.
      if(codigo==='Space'){
        const repeat=campoEvento(e,'repeat');
        if(repeat===CAMPO_ILEGIVEL||repeat===true)return;
      }
      this.keys.add(codigo);
    };
    this.onUp=e=>{
      const codigo=campoEvento(e,'code');
      // Soltura ilegivel limpa tudo: tecla presa andaria p/ sempre.
      if(typeof codigo==='string')this.keys.delete(codigo);
      else this.keys.clear();
    };
    this.onBlur=()=>this.keys.clear();
    // Registro pela mesma regua: ouvinte global/documento hostil ou
    // quebrado vale sem aquele ouvinte declarado, nao derruba a
    // criacao; documento capturado p/ remover do mesmo alvo.
    const documentoBruto=campoEvento(globalThis,'document');
    this.documentoOuvinte=documentoBruto
      &&(typeof documentoBruto==='object'
        ||typeof documentoBruto==='function')?documentoBruto:null;
    ligarOuvinte(globalThis,'keydown',this.onDown);
    ligarOuvinte(globalThis,'keyup',this.onUp);
    ligarOuvinte(globalThis,'blur',this.onBlur);
    ligarOuvinte(this.documentoOuvinte,'visibilitychange',this.onBlur);
    this.reset();
  }
  reset() {
    // Dispose terminal (igual as cameras): handler/update/reset tardios
    // nao ressuscitam a capsula descartada nem roubam a camera do dono novo.
    if(this.disposed)return;
    const [x,y,z]=spawnSaneado(this.config);this.physics.body.setTranslation({x,y:y+.82,z},true);this.physics.body.setNextKinematicTranslation({x,y:y+.82,z});this.velocityY=0;this.grounded=false;this.keys.clear();this.syncCamera();
    // C6: config so-autoral/streaming pode nao ter crossing — a
    // recuperacao de queda nao pode lancar excecao. Sem crossing, rumo
    // declarado em config.heading (rad) ou frente padrao.
    const pontos=lerCampo(lerCampo(this.config,'crossing'),'points');
    const p0=ehLista(pontos)?pontoCrossingFoto(lerCampo(pontos,0)):null;
    const p1=ehLista(pontos)?pontoCrossingFoto(lerCampo(pontos,1)):null;
    if(p0&&p1) {
      this.camera.lookAt((p0[0]+p1[0])/2,
        this.camera.position.y-.25,(p0[1]+p1[1])/2);
    } else {
      this.camera.rotation.set(0,
        normalizarRumo(lerCampo(this.config,'heading')),0);
    }
    this.camera.rotation.order='YXZ';
    this.physics.world.step();
  }
  dispose() {
    if(this.disposed)return;this.disposed=true;
    desligarOuvinte(globalThis,'keydown',this.onDown);
    desligarOuvinte(globalThis,'keyup',this.onUp);
    desligarOuvinte(globalThis,'blur',this.onBlur);
    desligarOuvinte(this.documentoOuvinte,'visibilitychange',this.onBlur);
    this.keys.clear();
  }
  // C5: sai de dentro de cuboide de carro IA antes do movimento do
  // controlador (penetrado, computeColliderMovement nao garante saida).
  despenetrarCarrosIA() {
    if(this.disposed)return null;
    // Fonte fotografada campo a campo, uma unica vez: carrosIA
    // nao-funcao/que lanca, fonte revogada, getter hostil em
    // carros/length e o spread cru da fonte (chave desconhecida
    // hostil inclusive) lancavam o erro cru e derrubavam o update
    // inteiro — anulando a regua protegida do nucleo. Sem fonte
    // provada, sem empurrao declarado; so os campos do contrato
    // do resolver entram, lidos 1x (o conferido e o usado).
    const buscar=lerCampo(this.physics,'carrosIA');
    if(typeof buscar!=='function')return null;
    let fonte=null;
    try{fonte=buscar.call(this.physics);}catch{return null;}
    const carros=lerCampo(fonte,'carros');
    if(!ehLista(carros))return null;
    const nCarros=lerCampo(carros,'length');
    if(!Number.isInteger(nCarros)||nCarros<=0)return null;
    const comprimento=lerCampo(fonte,'comprimento');
    const largura=lerCampo(fonte,'largura');
    // Dimensao sem prova (hostil/ausente/absurda, mesmo teto SSOT
    // do resolver): sem empurrao, nao excecao no update. Opcional
    // ilegivel vale ausente (padrao do nucleo); invalido explicito
    // segue como veio.
    const dimensaoOk=v=>Number.isFinite(v)&&v>0
      &&v<=DIMENSAO_CARRO_MAX_M;
    if(!dimensaoOk(comprimento)||!dimensaoOk(largura))return null;
    const opcional=campo=>{const v=lerCampo(fonte,campo);
      return v===CAMPO_ILEGIVEL_GEO?undefined:v;};
    const foto={carros,comprimento,largura,
      raio:opcional('raio'),alturaMax:opcional('alturaMax')};
    let ultimo=null;
    for(let i=0;i<4;i++) {
      const p=this.physics.body.translation();
      const empurrao=resolverDespenetracaoJogador({...foto,
        posJogador:[p.x,p.y-.82,p.z],
        suportado:(x,z)=>this.supported(x,z,p.y-.82)});
      if(!empurrao)break;
      ultimo=empurrao;
      const destino={x:p.x+empurrao.dx,y:p.y,z:p.z+empurrao.dz};
      this.physics.body.setTranslation(destino,true);
      this.physics.body.setNextKinematicTranslation(destino);
    }
    if(ultimo)this.despenetracoes=(this.despenetracoes??0)+1;
    return ultimo;
  }
  supported(x,z,y=null) {
    // Fronteira segue as superficies autorais, nao um retangulo decorativo.
    // Com y (pes de quem pergunta), so chao na janela de altura autoriza:
    // patamar da Alta nao suporta quem anda na Baixa e vice-versa.
    // Sem y, consulta de planta XZ (sampleGround de veiculo/vida).
    return this.supportIndex.supported(x,z,y);
  }
  // Suporte dinâmico por chave (streaming de ruas, onda 2 nº 9): chão de
  // setor residente entra/sai do índice sem reconstruí-lo. O limite de
  // queda só desce (setor baixo novo não reseta quem já está lá embaixo);
  // remover setor não sobe o limite — rede de segurança, não fronteira.
  adicionarSuperficiesSuporte(chave,surfaces) {
    if(this.disposed)return 0;
    const chao=partitionCollision({surfaces}).ground;
    this.supportIndex.adicionar(chave,chao);
    // Mesmo teto/regua do limiteQueda (menorYChao): setor streamado
    // com Y absurdo nao derruba o limite para sempre (ele so desce,
    // sem volta) e item ilegivel nao derruba o setor sao.
    const min=menorYChao(chao);
    if(Number.isFinite(min)&&min-5<this.fallLimit)this.fallLimit=min-5;
    return chao.length;
  }
  removerSuperficiesSuporte(chave) {
    return this.disposed?false:this.supportIndex.remover(chave);
  }
  update(dt) {
    if(this.disposed)return;
    // Contrato do passo: dt quebrado/negativo nao move (NaN envenenaria a
    // capsula para sempre) e dt gigante e limitado — passo unico maior
    // que ~0,25 m a pe atravessa parede fina sem o controlador ver.
    if(!Number.isFinite(dt)||dt<=0)return;
    dt=Math.min(dt,1/20);
    // Estado vertical envenenado nao atravessa o passo: velocityY e
    // escrito por varios donos (agua/veiculo/restore zeram), e valor
    // absurdo/NaN no ar teleportava a capsula (1e308*dt) ou envenenava
    // a posicao p/ sempre, sem o limite de queda recuperar (comparacao
    // com NaN e falsa). Faixa do proprio passo: queda terminal -20,
    // subida maxima do pulo 4,2; nao-numero vale 0 declarado.
    // grounded coagido ('false' truthy de save/config) idem: liberava
    // pulo no ar e o deslize de borda sem chao provado.
    this.grounded=this.grounded===true;
    this.velocityY=Number.isFinite(this.velocityY)
      ?Math.min(4.2,Math.max(-20,this.velocityY)):0;
    if(this.keys.has('ArrowLeft'))this.camera.rotation.y+=dt*1.6;if(this.keys.has('ArrowRight'))this.camera.rotation.y-=dt*1.6;
    if(this.keys.has('ArrowUp'))this.camera.rotation.x=Math.min(1.2,this.camera.rotation.x+dt);if(this.keys.has('ArrowDown'))this.camera.rotation.x=Math.max(-1.2,this.camera.rotation.x-dt);
    const forward=new THREE.Vector3();this.camera.getWorldDirection(forward);forward.y=0;
    // Olhar (quase) vertical projeta frente XZ ~zero: normalizar isso
    // devolve vetor nulo/NaN e o WASD morre ou envenena o movimento.
    // O rumo continua existindo no yaw da camera — e dele que o WASD sai.
    if(forward.lengthSq()<1e-6)forward.set(-Math.sin(this.camera.rotation.y),0,-Math.cos(this.camera.rotation.y));
    forward.normalize();const right=new THREE.Vector3().crossVectors(forward,new THREE.Vector3(0,1,0));this.move.set(0,0,0);
    if(this.keys.has('KeyW'))this.move.add(forward);if(this.keys.has('KeyS'))this.move.sub(forward);if(this.keys.has('KeyD'))this.move.add(right);if(this.keys.has('KeyA'))this.move.sub(right);this.move.normalize().multiplyScalar(((this.keys.has('ShiftLeft')||this.keys.has('ShiftRight'))?5:3.8)*dt); // Shift dos dois lados corre: so o esquerdo lia, o direito andava
    this.despenetrarCarrosIA();
    const p=this.physics.body.translation();
    // Desliza ao longo da borda suportada em vez de cancelar o movimento
    // inteiro (diagonal, depois cada eixo) — mas so com os pes no chao:
    // no ar o controle e livre (queda Alta->Baixa mira o pouso, salto
    // sobre vao nao e cancelado no meio; quem pousa e o Rapier). Saltando
    // neste passo tambem libera, senao o primeiro passo do salto da borda
    // nasce cancelado.
    const saltando=this.grounded&&this.keys.has('Space');
    if(this.grounded&&!saltando&&!this.supported(p.x+this.move.x,p.z+this.move.z,p.y-.82)) {
      if(this.supported(p.x+this.move.x,p.z,p.y-.82))this.move.z=0;
      else if(this.supported(p.x,p.z+this.move.z,p.y-.82))this.move.x=0;
      else this.move.set(0,0,0);
    }
    if(this.grounded) {this.velocityY=-.5;if(this.keys.has('Space')){this.velocityY=4.2;this.keys.delete('Space');}}
    else this.velocityY=Math.max(-20,this.velocityY-9.81*dt);
    this.physics.controller.computeColliderMovement(this.physics.capsule,{x:this.move.x,y:this.velocityY*dt,z:this.move.z});
    const movement=this.physics.controller.computedMovement();this.grounded=this.physics.controller.computedGrounded();if(this.grounded&&this.velocityY<0)this.velocityY=-.5;
    this.physics.body.setNextKinematicTranslation({x:p.x+movement.x,y:p.y+movement.y,z:p.z+movement.z});this.distance+=Math.hypot(movement.x,movement.z);
    if(p.y<this.fallLimit&&!this.grounded){this.falls++;this.reset();}
  }
  syncCamera() {
    if(this.disposed)return;
    const p=this.physics.body.translation();this.camera.position.set(p.x,p.y+.9,p.z);
  }
  get feet() {const p=this.physics.body.translation();return [p.x,p.y-.82,p.z];}
}
