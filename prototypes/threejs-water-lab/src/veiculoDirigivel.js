import * as THREE from 'three';
import RAPIER from '../vendor/rapier3d-compat/rapier.es.js';
import {criarVeiculo,podeEntrar,entrar as entrarCore,sair as sairCore,pontoSaidaVeiculo,segmentoCruzaObstaculo,DELTA_Y_ENTRADA_MAX_M,passoVeiculo,cameraChase,resetVeiculo,VEICULO_LIMITES} from './veiculoCore.js';
import {PARAMETROS_COLISAO_VEICULO,indexarObstaculos,contatosEnvelope,resolverContatosEnvelope,subpassosColisao,identidadeCarroIA} from './veiculoColisaoCore.js';
import {criarEstadoFovPitch,passoFovPitch,reiniciarFovPitch} from './cameraFovPitchCore.js';
import {criarRaycastRapier,resolverSegmentoCamera,posicaoSegmentoChase,passoDistanciaChase,PARAMETROS_CHASE} from './cameraModos.js';
import {criarDetectorAtropelamento,passoDetectorAtropelamento,snapshotDetectorAtropelamento,contatoCarroPedestre} from './batidaPedestreCore.js';
import {apoiarVeiculo,suavizarGrounding} from './veiculoGroundingCore.js';
import {normalizarRumo} from './avatarAnimCore.js';
import {spawnVeiculoDoDado} from './roadNetwork.js';
import {CAMPO_ILEGIVEL,campoEvento,impedirEvento,
  ligarOuvinte,desligarOuvinte} from './dialogoFoco.js';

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
export function createDrivableVehicle(scene,{config,simulation,player,camera,controls,dimensions,sampleGround,trafficEnabled=false,roadNetwork=null,podeInteragir=null}) {
  // Guarda de interacao (V3): dono do estado de UI e o main (menu/pausa/
  // ajuda/overview/top-down/nadando) — o adaptador so consulta o callback
  // injetado. Sem injecao = fail-closed: E nao entra/sai atras do menu
  // nem nadando (E e 'subir' na agua). definirPodeInteragir permite ao
  // main ligar depois que helpOpen/pauseOpen/overview existem.
  let podeInteragirFn=typeof podeInteragir==='function'?podeInteragir:null;
  // Dispose terminal (HMR/recriacao): sem ele os listeners anonimos e a
  // mesh sobreviviam a instancia — cada hot-reload empilhava um carro
  // fantasma ouvindo E/WASD e chamando placePlayer/controls.unlock da
  // instancia velha. dispose() remove listeners/mesh e toda entrada
  // publica vira no-op declarado depois dele.
  let disposed=false;
  const interacaoPermitida=()=>{if(disposed)return false;try{return podeInteragirFn?podeInteragirFn()===true:false;}catch{return false;}};
  function definirPodeInteragir(fn){podeInteragirFn=typeof fn==='function'?fn:null;return interacaoPermitida();}
  // Sampler que lanca (setor malformado), nao-funcao ou devolve
  // altura invalida (NaN/texto/absurda do dado) = sem chao provado
  // (null), mesma semantica que passoVeiculo/apoiarVeiculo ja
  // aplicam: spawn cai no Y do dado/rota, saida no Y do carro e
  // restore no fallback declarado — antes lancava e derrubava
  // criacao/saida/restore com excecao opaca, e o retorno quebrado
  // (so o null era tratado) derrubava a criacao no criarVeiculo.
  const amostrarChao=(x,z)=>{
    try{const y=typeof sampleGround==='function'?sampleGround(x,z):null;
      return Number.isFinite(y)&&Math.abs(y)<=VEICULO_LIMITES.alturaMaxM
        ?y:null;}
    catch{return null;}
  };
  const route=simulation.routes.find(r=>r.id==='chile')||simulation.routes[0];
  // Spawn do dado so vale pela regua do produtor (spawnVeiculoDoDado,
  // SSOT): o adaptador lia o resumo cru — loaded 'false' coagido
  // ligava o spawn, position ausente/curta/absurda e getter hostil
  // lancavam na criacao (ou spawn com undefined no snapshot) em vez
  // de cair na projecao declarada da rota chile. loaded so vale
  // booleano true, mesma regua das demais fronteiras.
  const lerCampo=(obj,campo)=>{try{return obj?.[campo];}catch{return undefined;}};
  // Array.isArray cru lanca em proxy revogado: lista de trafego,
  // direcao de carro IA e posicao de restore revogados derrubavam
  // update/saida/batida/restore em vez do sem-contato/fallback
  // declarado — mesma regua dos nucleos de colisao/camera.
  const ehArray=(valor)=>{try{return Array.isArray(valor);}catch{return false;}};
  const resumoRede=lerCampo(roadNetwork,'resumo');
  const dado=lerCampo(resumoRede,'loaded')===true
    ?spawnVeiculoDoDado({spawns:{vehicle:lerCampo(resumoRede,'vehicleSpawn')}})
    :null;
  let spawn,spawnSource,spawnEdge=null,spawnLane=null;
  if(dado) {
    const groundY=amostrarChao(dado.position[0],dado.position[2]);
    spawn=[dado.position[0],groundY??dado.position[1],dado.position[2],dado.heading];
    spawnSource='road-network';spawnEdge=dado.edge_id;spawnLane=dado.lane_id;
  } else {
    const projection=route.project(config.spawn);
    const at=route.at(projection.s);
    const heading=Math.atan2(at.direction[0],at.direction[2]);
    const groundY=amostrarChao(at.p[0],at.p[2]);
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
  const wheels=[],rodasDianteiras=[];
  for(const [x,z] of [[-1,1],[1,1],[-1,-1],[1,-1]]) {
    const wheel=new THREE.Mesh(wheelGeometry,wheelMaterial);
    wheel.rotation.order='YXZ';
    wheel.position.set(x*(largura/2-.05),.34,z*(state.config.distanciaEixos/2));
    mesh.add(wheel);wheels.push(wheel);
    if(z>0)rodasDianteiras.push(wheel);
  }
  scene.add(mesh);

  // Colisão da câmera chase (onda 2, nº 10): mesmo raycast Rapier da câmera
  // a pé, construído aqui a partir de player.physics para não exigir fiação
  // nova no main.js. ignorarCorpo é obrigatório: a cápsula do jogador fica
  // no centro do carro, onde nasce o raio. Sem física (teste isolado/lab),
  // fail-open declarado no snapshot (chase.colisao.raycast='ausente') e a
  // chase volta ao comportamento sem colisão — nunca silêncio.
  const raycastChase=player?.physics?.world
    ?criarRaycastRapier(player.physics.world,RAPIER,{ignorarCorpo:player.physics.body})
    :null;
  const colisaoChaseInicial=()=>({raycast:raycastChase?'rapier':'ausente',distanciaDesejada:null,distanciaEfetiva:null,colidiu:false,hit:null,elevacao:0});
  let estadoDistanciaChase={distancia:null,espera:0},colisaoChase=colisaoChaseInicial();
  const keys=new Set();let lastBlock=null,collisions=0,distance=0;
  // Batida recebida (r15): overlap NOVO com carro IA enquanto o
  // jogador esta parado/devagar (<3 m/s, limiar do impacto proprio
  // no cameraImpactoCore) vira evento p/ o shake da camera, com
  // velocidade/direcao do agressor. Edge-trigger por id do carro:
  // overlap persistente nao repete; saiu e voltou, repete. O nucleo
  // ainda tem cooldown/limiar proprios. Fila de 1 (o mais recente).
  let overlapIaAntes=new Set(),batidaPendente=null,batidasRecebidas=0,ultimaBatida=null;
  // Contatos ja contados (id -> [x,z] do incremento): segurar W contra a
  // parede oscila entre passo permitido (fora) e bloqueado (dentro) a
  // centimetros do mesmo ponto — sem histerese espacial o contador
  // recontaria a cada oscilacao. Recount so apos afastar >2 m do ponto.
  let bloqueiosContados=new Map();
  // Envelope de colisao (prep-14 fatia A): OBB real do carro contra
  // AABBs de obstaculo e OBBs dos carros de IA, com deslizamento em
  // raspagem e parada em impacto (veiculoColisaoCore). Substitui o
  // ponto central c/ encolhimento de 0,3 m e o circulo de raio
  // comprimento*0,82: fachadas ficam ~0,25 m "mais perto" em contato —
  // e a correcao (a frente nao penetra mais), nao regressao.
  let obstaculosCacheRef=null,obstaculosIndexados=[];
  let colisaoUltimo={tipo:'livre',profundidade:0,normal:null,deslizando:false,subpassos:1};
  function limparColisao(){colisaoUltimo={tipo:'livre',profundidade:0,normal:null,deslizando:false,subpassos:1};}
  // Indice de obstaculos recacheado so quando a referencia da lista
  // muda (streaming pode trocar config.obstacles; nunca presumir a
  // lista completa do boot).
  // Regua unica de obstaculo (SSOT): entrada/saida liam a lista crua
  // e lancavam com item null/esparso ou lista nao-array, enquanto a
  // colisao dirigindo ja ignorava bounds invalido pelo indice. Todos
  // consomem o mesmo indice: obstaculo sem bounds valido nao e volume
  // provado em nenhum caminho (nem prende o jogador dentro do carro).
  function obstaculosAtuais(){
    if(config.obstacles!==obstaculosCacheRef){
      obstaculosCacheRef=config.obstacles;
      obstaculosIndexados=indexarObstaculos(config.obstacles);
    }
    return obstaculosIndexados;
  }
  // Fronteira do trafego (mesma regua booleana estrita das demais):
  // trafficEnabled 'false'/1/[] truthy ligava colisao/saida/batida
  // com o trafego declarado desligado, e simulation.cars nao-array,
  // ilegivel ou revogado (troca de streaming/toggle) lancava no
  // update/sair/restore enquanto o nucleo de colisao ja tratava
  // sem-lista como sem contato provado.
  const trafegoAtivo=trafficEnabled===true;
  const carrosIA=()=>{
    if(!trafegoAtivo)return[];
    const carros=lerCampo(simulation,'cars');
    return ehArray(carros)?carros:[];
  };
  // Mesma fronteira p/ os pedestres do atropelamento: a leitura crua
  // (simulation.pedestrians) era o elo restante — getter hostil/
  // revogado na troca de simulacao lancava em todo update dirigindo,
  // enquanto cars ja valia sem contato provado. Sem lista provada,
  // sem pedestre provado (o detector ja tratava lista quebrada).
  const pedestresIA=()=>{
    const pedestres=lerCampo(simulation,'pedestrians');
    return ehArray(pedestres)?pedestres:[];
  };
  // Fronteira do jogador (mesma regua da simulacao): feet/supported
  // crus eram o elo restante — getter hostil em feet lancava no
  // entrar/snapshot/nearPlayer e supported que lanca (ou getter
  // hostil) derrubava o sair com o jogador preso dentro, enquanto
  // 'false' coagido provava chao e liberava a saida sem suporte.
  // Pes fotografados campo a campo (o nucleo podeEntrar ja reprova
  // coordenada invalida); chao so com true de verdade, sem prova
  // vale saida-sem-chao declarado, nunca excecao.
  const pesJogador=()=>{
    const pes=lerCampo(player,'feet');
    return [lerCampo(pes,0),lerCampo(pes,1),lerCampo(pes,2)];
  };
  const chaoSuportado=(x,z)=>{
    const fn=lerCampo(player,'supported');
    if(typeof fn!=='function')return false;
    try{return fn.call(player,x,z)===true;}catch{return false;}
  };
  function contatosEm(x,y,z,heading){
    return contatosEnvelope({x,y,z,heading,comprimento,largura,altura,
      obstaculosIndexados:obstaculosAtuais(),
      carrosIA:carrosIA()});
  }
  const detectorAtropelamento=criarDetectorAtropelamento({comprimento,largura});
  let ultimoAtropelamento=null;
  // Atropelamento na posicao final do passo: evento + shake pelo
  // mesmo canal da batida recebida. Chamado tambem no caminho
  // sem-chao/degrau: subpassos anteriores ja moveram o carro e a
  // velocidade foi zerada pelo bloqueio — sem isto o contato
  // daquela chegada nunca disparava (quadro seguinte ja nasce
  // parado e o detector marca contato lento). Sem dano/empurrao.
  function registrarAtropelamento(velocidade){
    const atropelamento=passoDetectorAtropelamento(detectorAtropelamento,{
      carro:{p:[state.pos.x,state.pos.y,state.pos.z],heading:state.heading,
        velocidade},
      pedestres:pedestresIA()});
    if(!atropelamento)return;
    ultimoAtropelamento={...atropelamento,quandoMs:performance.now()};
    if(!batidaPendente)batidaPendente={velocidade:atropelamento.velocidade,
      direcao:atropelamento.direcao,carroId:'jogador',
      quandoMs:ultimoAtropelamento.quandoMs};
  }
  function consumirBatidaRecebida(){const b=batidaPendente;batidaPendente=null;
    return b?{...b,idadeMs:performance.now()-b.quandoMs}:null;}
  // Resumo p/ o NPC (gap acceptance): speed sem sinal e heading no sentido
  // do movimento; carro parado = speed:0 = cedendo, igual a IA parada.
  function resumoParaNPC(){
    if(disposed||!state.ocupado)return null;
    const sinal=state.velocidade<0?-1:1;
    return{p:[state.pos.x,state.pos.y,state.pos.z],
      speed:Math.abs(state.velocidade),
      heading:[Math.sin(state.heading)*sinal,0,Math.cos(state.heading)*sinal]};
  }
  // Registro na simulacao (V1): o NPC enxerga o carro ocupado sem
  // depender de o main passar o resumo a cada subpasso. Chamado em
  // toda transicao de ocupacao/posicao e no fim do update; sair/
  // restaurar desocupado limpa (resumo null).
  // Callback da simulacao quebrado nao derruba transicao/quadro/
  // dispose: getter hostil ou definirVeiculoJogador que lanca
  // lancava o erro cru depois do estado ja comprometido (entrar
  // ocupado sem {ok}, update no meio do frame) e no dispose
  // impedia ate o scene.remove da mesh. Sem callback provado,
  // segue sem registrar declarado — mesma regua do podeInteragir.
  function definirNaSimulacao(resumo){
    const fn=lerCampo(simulation,'definirVeiculoJogador');
    if(typeof fn!=='function')return;
    try{fn.call(simulation,resumo);}catch{/* declarado */}
  }
  function registrarNaSimulacao(){
    definirNaSimulacao(resumoParaNPC());
  }
  // Grounding pitch/roll (prep-14 fatia B): só a mesh inclina; pos.y do
  // estado (save/cápsula/câmera) não muda. Sem dt = snap (spawn/restore/
  // reset); dirigindo, suaviza a 8/s. Ordem YXZ: yaw ∘ pitch ∘ roll com
  // sinais do núcleo (pitch>0 nariz p/ cima ⇒ rotation.x=−pitch;
  // roll>0 esquerda alta ⇒ rotation.z=−roll).
  let groundingAtual=null;
  const syncMesh=(dt=0)=>{
    const alvo=apoiarVeiculo({x:state.pos.x,z:state.pos.z,yCentro:state.pos.y,
      heading:state.heading,distanciaEixos:state.config.distanciaEixos,
      largura,sampleGround:amostrarChao});
    groundingAtual=suavizarGrounding(groundingAtual,alvo,dt);
    mesh.position.set(state.pos.x,groundingAtual.yVisual,state.pos.z);
    mesh.rotation.order='YXZ';
    mesh.rotation.set(-groundingAtual.pitch,state.heading,-groundingAtual.roll);
    // Esterço visual: esterco>0 = esquerda (veiculoCore); frente local
    // +Z, girar a roda p/ esquerda é rotation.y positivo.
    for(const wheel of rodasDianteiras)wheel.rotation.y=state.esterco;
  };
  syncMesh();

  function placePlayer(x,y,z) {
    player.physics.body.setTranslation({x,y:y+.82,z},true);
    player.physics.body.setNextKinematicTranslation({x,y:y+.82,z});
    player.velocityY=0;player.syncCamera();
  }
  // Entrada/saida explicitas e idempotentes (V3): devolvem {ok,motivo};
  // restore/enterOnFoot do main tratam a falha declarando o motivo, sem
  // toggle simetrico. forcar=true e so para restore/restart declarados
  // pelo main (nunca para a tecla E). So booleano de verdade forca:
  // 'false'/1 truthy furavam a guarda de interacao (entrar/sair atras
  // do menu/pausa/nadando), e opcoes null lancava TypeError em vez do
  // contrato {ok,motivo} — mesma regua estrita do podeInteragirFn.
  let ultimaRestauracao=null;
  // Fotografia isolada: retorno do restore e snapshot devolviam o
  // objeto interno (e o array posicao) por referencia — quem
  // mutava o retorno/snapshot adulterava o diagnostico guardado e
  // o snapshot seguinte mentia ok/motivo/posicao. Copia rasa dos
  // campos primitivos + posicao fatiada; null segue null.
  const fotoUltimaRestauracao=()=>ultimaRestauracao
    ?{...ultimaRestauracao,posicao:ultimaRestauracao.posicao.slice()}
    :null;
  function limparTransicao(){keys.clear();passoDetectorAtropelamento(detectorAtropelamento,{ativo:false});limparColisao();zerarEstadoCamera();}
  function entrarVeiculo(opcoes={}) {
    const forcar=opcoes?.forcar===true;
    if(disposed)return{ok:false,motivo:'descartado'};
    if(state.ocupado)return{ok:true,motivo:'ja-ocupado'};
    if(!forcar&&!interacaoPermitida()){lastBlock='interacao-bloqueada';return{ok:false,motivo:'interacao-bloqueada'};}
    const pes=pesJogador();
    if(Math.abs(state.pos.y-pes[1])>DELTA_Y_ENTRADA_MAX_M){lastBlock='altura-diferente';return{ok:false,motivo:'altura-diferente'};}
    if(!podeEntrar(state,pes,RAIO_ENTRAR_VEICULO)){lastBlock='longe-do-carro';return{ok:false,motivo:'longe-do-carro'};}
    // Parede entre jogador e carro (V5): raio 2D+deltaY nao bastam.
    const parede=obstaculosAtuais().some(o=>segmentoCruzaObstaculo(pes,[state.pos.x,state.pos.y,state.pos.z],o.bounds));
    if(parede){lastBlock='parede-entre';return{ok:false,motivo:'parede-entre'};}
    entrarCore(state);controls.unlock();limparTransicao();
    bloqueiosContados=new Map();overlapIaAntes=new Set();batidaPendente=null;
    lastBlock=null;placePlayer(state.pos.x,state.pos.y,state.pos.z);
    registrarNaSimulacao();
    return{ok:true,motivo:null};
  }
  // Saida validada nos dois lados (V5): chao suportado + Y amostrado do
  // ponto (ladeira transversal nao enterra/flutua), fora de obstaculo
  // (AABB expandido pelo raio da capsula) e fora da caixa de carro IA
  // (mesma geometria OBB do detector, SSOT). So compromete sairCore
  // depois de achar ponto valido; cercado = continua dentro, com motivo.
  function validarPontoSaida(ponto) {
    const [x,,z]=ponto;
    if(!chaoSuportado(x,z))return{ok:false,motivo:'saida-sem-chao'};
    // Y amostrado do ponto; sampleGround da pista autoral nao cobre
    // calcada suportada — ai vale o Y do carro (diferenca lateral
    // pequena), nunca prender o jogador por falta de amostra.
    const yAmostrado=amostrarChao(x,z);
    const y=Number.isFinite(yAmostrado)?yAmostrado:state.pos.y;
    if(Math.abs(y-state.pos.y)>DELTA_Y_ENTRADA_MAX_M)return{ok:false,motivo:'saida-altura-diferente'};
    for(const o of obstaculosAtuais()) {
      const {lo,hi}=o;
      if(x>lo[0]-.32&&x<hi[0]+.32&&z>lo[2]-.32&&z<hi[2]+.32&&y<hi[1]&&y+1.7>lo[1])
        return{ok:false,motivo:'saida-em-obstaculo'};
    }
    for(const car of carrosIA()) {
      const directionBruta=lerCampo(car,'direction');
      const direction=ehArray(directionBruta)?directionBruta
        :[Math.sin(state.heading),0,Math.cos(state.heading)];
      const contato=contatoCarroPedestre(
        {p:lerCampo(car,'p'),direction,comprimento,largura},[x,y,z]);
      if(contato?.dentro)return{ok:false,motivo:'saida-em-trafego'};
    }
    return{ok:true,posicao:[x,y,z]};
  }
  function sairVeiculo(opcoes={}) {
    const forcar=opcoes?.forcar===true;
    if(disposed)return{ok:false,motivo:'descartado'};
    if(!state.ocupado)return{ok:true,motivo:'ja-fora'};
    if(!forcar&&!interacaoPermitida()){lastBlock='interacao-bloqueada';return{ok:false,motivo:'interacao-bloqueada'};}
    if(Math.abs(state.velocidade)>0.5){lastBlock='em-movimento';return{ok:false,motivo:'em-movimento'};}
    const tentativas=[1,-1].map(lado=>({lado,...validarPontoSaida(pontoSaidaVeiculo(state,lado))}));
    const valida=tentativas.find(t=>t.ok);
    if(!valida){
      const motivo=tentativas.every(t=>t.motivo==='saida-sem-chao')?'saida-sem-chao':'saida-bloqueada';
      lastBlock=motivo;
      return{ok:false,motivo,lados:tentativas.map(t=>({lado:t.lado,motivo:t.motivo}))};
    }
    const r=sairCore(state);if(!r.ok){lastBlock=r.motivo;return r;}
    limparTransicao();lastBlock=null;
    placePlayer(valida.posicao[0],valida.posicao[1],valida.posicao[2]);
    registrarNaSimulacao();
    return{ok:true,motivo:null,posicao:valida.posicao,lado:valida.lado};
  }
  // Restore de save validado (V4): posicao salva nunca entra direto no
  // estado. Chao amostrado manda no Y; centro+canto dentro de obstaculo
  // ou overlap com trafego = fallback declarado para o spawn, com mesh
  // sincronizado na hora (nunca carro logico num lugar e mesh noutro).
  // Nao entra no carro: quem chama decide entrarVeiculo({forcar:true}).
  function restaurar(posicao,headingSalvo) {
    if(disposed)return{ok:false,motivo:'descartado',fallback:null,
      posicao:[state.pos.x,state.pos.y,state.pos.z]};
    const falhar=motivo=>{
      resetVeiculo(state,spawn);state.ocupado=false;limparTransicao();
      overlapIaAntes=new Set();batidaPendente=null;bloqueiosContados=new Map();
      lastBlock=motivo;syncMesh();registrarNaSimulacao();
      ultimaRestauracao={ok:false,motivo,fallback:'spawn',posicao:spawn.slice(0,3)};
      return fotoUltimaRestauracao();
    };
    // slice(0,3).every pula buraco: posicao esparsa/incompleta
    // ([5], new Array(3)) passava, x/z viravam undefined e, com
    // sampler devolvendo chao, o estado nascia envenenado sem
    // contato nenhum (contatosEnvelope devolve {}). Finito absurdo
    // idem: x=1e308 entrava cru. Densa + tetos SSOT do veiculoCore.
    const [x,ySalvo,z]=ehArray(posicao)
      ?[lerCampo(posicao,0),lerCampo(posicao,1),lerCampo(posicao,2)]:[];
    if(![x,z].every(c=>Number.isFinite(c)&&Math.abs(c)<=VEICULO_LIMITES.coordMaxM)
      ||!Number.isFinite(ySalvo)||Math.abs(ySalvo)>VEICULO_LIMITES.alturaMaxM)
      return falhar('restore-posicao-invalida');
    const y=amostrarChao(x,z);
    // Chao amostrado absurdo (1e308 finito) envenenava state.pos.y:
    // mesmo teto de altura, fallback declarado.
    if(y==null||!Number.isFinite(y)||Math.abs(y)>VEICULO_LIMITES.alturaMaxM)
      return falhar('restore-sem-chao');
    // Heading salvo finito absurdo (1e308) entrava cru no estado e o
    // carro nunca mais girava (soma em 1e308): normaliza na fronteira.
    const heading=normalizarRumo(Number.isFinite(headingSalvo)?headingSalvo:spawn[3]);
    // Envelope OBB na posicao/heading salvos (prep-14): substitui o
    // teste centro+cantos contra o contato antigo.
    const contatos=contatosEm(x,y,z,heading);
    if(Object.values(contatos).some(c=>c.tipo==='obstaculo'))
      return falhar('restore-em-obstaculo');
    if(Object.values(contatos).some(c=>c.tipo==='carro-ia'))
      return falhar('restore-em-trafego');
    state.pos={x,y,z};state.heading=heading;state.velocidade=0;state.esterco=0;
    state.ocupado=false;limparTransicao();
    overlapIaAntes=new Set();batidaPendente=null;bloqueiosContados=new Map();
    lastBlock=null;syncMesh();registrarNaSimulacao();
    ultimaRestauracao={ok:true,motivo:null,fallback:null,posicao:[x,y,z]};
    return fotoUltimaRestauracao();
  }
  // Handlers nomeados + guarda disposed: evento ja enfileirado quando o
  // dispose roda nao pode entrar/sair nem preventDefault pela instancia
  // morta (mesma regra dos dialogos).
  const aoKeyDown=e=>{
    if(disposed)return;
    // Mesma fronteira de teclado do jogador (urbanPlayer): atalho com
    // Ctrl/Meta/Alt e do navegador/SO, nao comando — Ctrl+E entrava/
    // saia do carro e Ctrl+W acelerava. Campo editavel retem tudo e
    // botao do HUD focado retem Space/Enter (ativacao nativa; o
    // preventDefault daqui roubava o clique por teclado e ligava o
    // freio de mao). WASD/setas com botao focado seguem dirigindo.
    // Fronteira de evento (SSOT dialogoFoco, mesma regua do
    // jogador): campo ilegivel nao derruba o handler global nem
    // inventa comando, e flag coagida ('false' truthy) nao bloqueia
    // a tecla sa. Modificador/alvo ilegivel bloqueia fail-closed
    // (nao prova que nao e atalho/campo do menu); codigo so texto
    // entra no conjunto; repeat ilegivel nao prova primeiro aperto
    // do E (nao alterna entrar/sair).
    const modificadores=['ctrlKey','metaKey','altKey']
      .map(campo=>campoEvento(e,campo));
    if(modificadores.some(v=>v===CAMPO_ILEGIVEL||v===true))return;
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
    if(tag==='BUTTON'&&['Space','Enter'].includes(codigo))return;
    if(codigo==='KeyE'&&interacaoPermitida()){
      const repeat=campoEvento(e,'repeat');
      if(repeat!==CAMPO_ILEGIVEL&&repeat!==true){
        if(state.ocupado)sairVeiculo();else entrarVeiculo();
      }
    }
    if(state.ocupado&&['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(codigo))impedirEvento(e);
    if(interacaoPermitida())keys.add(codigo);
  };
  const aoKeyUp=e=>{
    if(disposed)return;
    const codigo=campoEvento(e,'code');
    // Soltura ilegivel limpa tudo: tecla presa aceleraria p/ sempre.
    if(typeof codigo==='string')keys.delete(codigo);
    else keys.clear();
  };
  const aoBlur=()=>keys.clear();
  // Registro pela mesma regua: ouvinte global/documento hostil ou
  // quebrado vale sem aquele ouvinte declarado, nao derruba a
  // criacao; documento capturado p/ remover do mesmo alvo.
  const documentoBruto=campoEvento(globalThis,'document');
  const documento=documentoBruto
    &&(typeof documentoBruto==='object'
      ||typeof documentoBruto==='function')?documentoBruto:null;
  ligarOuvinte(globalThis,'keydown',aoKeyDown);
  ligarOuvinte(globalThis,'keyup',aoKeyUp);
  ligarOuvinte(globalThis,'blur',aoBlur);
  // Trocar de aba nao dispara blur da janela e o keyup da tecla solta
  // fora nunca chega: sem limpar na visibilidade (como o jogador ja
  // faz), voltar p/ a aba encontrava o W preso e o carro acelerava
  // sozinho.
  ligarOuvinte(documento,'visibilitychange',aoBlur);

  function update(dt) {
    if(disposed||!state.ocupado)return;
    // Contrato do passo (mesma regua do jogador): dt quebrado/negativo
    // nao move — o nucleo ja saneava o proprio dt, mas a rotacao das
    // rodas somava velocidade*dt cru e um quadro NaN/Infinity punha
    // rotation.x NaN/Infinity p/ sempre (roda some, sem recuperacao);
    // dt negativo girava a roda ao contrario com o carro parado.
    // Teto 0,2 s = subpassosMax(4) x teto do passoVeiculo(1/20): alem
    // disso o carro ja nao andava mais (subpasso capado), so a roda
    // girava pelo dt inteiro — dt=10 girava 10 s de roda p/ 0,2 s de rua.
    if(!Number.isFinite(dt)||dt<=0)return;
    dt=Math.min(dt,0.2);
    const prev={...state.pos},prevVel=state.velocidade;
    const entrada={
      acelerar:keys.has('KeyW')||keys.has('ArrowUp'),
      frear:keys.has('KeyS')||keys.has('ArrowDown'),
      esquerda:keys.has('KeyA')||keys.has('ArrowLeft'),
      direita:keys.has('KeyD')||keys.has('ArrowRight'),
      freioMao:keys.has('Space'),
    };
    // Subpassos anti-tunel + envelope pos-passo (prep-14): cada
    // subpasso roda passoVeiculo e resolve os contatos OBB; sem-chao/
    // degrau para de subdividir e propaga o motivo como antes.
    const subpassos=subpassosColisao(state.velocidade,dt),dtSub=dt/subpassos;
    const prioridade={livre:0,escapando:1,deslizou:2,impacto:3};
    let tipoFrame='livre',contatoFrame=null,profundidadeFrame=0,normalFrame=null,motivoPasso=null;
    const overlapIaAgora=new Set();
    for(let s=0;s<subpassos;s++){
      const antes=contatosEm(state.pos.x,state.pos.y,state.pos.z,state.heading);
      const result=passoVeiculo(state,entrada,dtSub,amostrarChao);
      if(!result.ok){motivoPasso=result.motivo;break;}
      const res=resolverContatosEnvelope({pos:{x:state.pos.x,z:state.pos.z},
        heading:state.heading,velocidade:state.velocidade,dt:dtSub,
        contatosAntes:antes,
        contatosEm:p=>contatosEm(p.x,state.pos.y,p.z,state.heading)});
      state.pos.x=res.pos.x;state.pos.z=res.pos.z;state.velocidade=res.velocidade;
      for(const id of Object.keys(res.contatosIniciais))
        if(id.startsWith('carro-ia:'))overlapIaAgora.add(id.slice('carro-ia:'.length));
      if(res.profundidade>profundidadeFrame){profundidadeFrame=res.profundidade;normalFrame=res.normal;}
      if(prioridade[res.tipo]>prioridade[tipoFrame]){tipoFrame=res.tipo;contatoFrame=res;}
      // Impacto conta collisions com histerese espacial (segurar W
      // contra a parede conta 1, nao 60/s); raspagem nao conta.
      if(res.tipo==='impacto'&&res.contatoId){
        const onde=bloqueiosContados.get(res.contatoId);
        if(!onde||Math.hypot(state.pos.x-onde[0],state.pos.z-onde[1])>2){
          collisions++;bloqueiosContados.set(res.contatoId,[state.pos.x,state.pos.z]);}
      }
    }
    distance+=Math.hypot(state.pos.x-prev.x,state.pos.z-prev.z);
    colisaoUltimo={tipo:tipoFrame,profundidade:profundidadeFrame,normal:normalFrame,
      deslizando:tipoFrame==='deslizou',subpassos};
    if(motivoPasso){
      lastBlock=motivoPasso;
      registrarAtropelamento(prevVel);
      player.physics.body.setNextKinematicTranslation({x:state.pos.x,y:state.pos.y+.82,z:state.pos.z});
      syncMesh();registrarNaSimulacao();return;
    }
    // Batida recebida: overlap OBB novo com carro IA enquanto o
    // jogador esta parado/devagar (<3 m/s); sem o falso positivo lado
    // a lado do circulo antigo. Carro de IA que entra no envelope nao
    // empurra o jogador (resolverContatosEnvelope so resolve contato
    // novo/aprofundando do proprio movimento).
    // Identidade pela regua unica do nucleo de colisao: carro sem id
    // gera contato 'carro-ia:sem-id:<indice>' e String(car.id) aqui
    // ('undefined') nunca casava — batida recebida dele nao disparava.
    // Id duplicado na lista e a mesma identidade declarada: um evento
    // por quadro, nao um por copia.
    const batidasNesteQuadro=new Set();
    if(Math.abs(prevVel)<3)
    for(const [indice,car] of carrosIA().entries()){
      const identidade=identidadeCarroIA(car,indice);
      const chave=String(identidade);
      if(batidasNesteQuadro.has(chave))continue;
      batidasNesteQuadro.add(chave);
      if(!overlapIaAgora.has(chave)||overlapIaAntes.has(chave))continue;
      const directionBruta=lerCampo(car,'direction');
      const posicaoCarro=lerCampo(car,'p');
      const dirBruta=ehArray(directionBruta)
        ?[lerCampo(directionBruta,0),lerCampo(directionBruta,2)]
        :[state.pos.x-lerCampo(posicaoCarro,0),
          state.pos.z-lerCampo(posicaoCarro,2)];
      const dl=Math.hypot(dirBruta[0],dirBruta[1]);
      // Speed coagida/absurda ('5', Infinity, 1e308) virava evento e
      // snapshot com velocidade inventada/infinita: sem prova de
      // velocidade real vale parado, mesmo teto SSOT do detector de
      // batida a pe (velMax da config do veiculoCore).
      const speedBruta=lerCampo(car,'speed');
      const velocidade=Number.isFinite(speedBruta)
        &&Math.abs(speedBruta)<=VEICULO_LIMITES.config.velMax[1]
        ?Math.abs(speedBruta):0;
      const evento={velocidade,
        direcao:dl>0.001?[dirBruta[0]/dl,dirBruta[1]/dl]:null,
        carroId:identidade,quandoMs:performance.now()};
      batidaPendente=evento;ultimaBatida=evento;batidasRecebidas++;
    }
    overlapIaAntes=overlapIaAgora;
    if(tipoFrame==='impacto')lastBlock=contatoFrame.tipoContato==='carro-ia'?'carro-ia':'obstaculo';
    else if(tipoFrame==='deslizou')lastBlock=contatoFrame.tipoContato==='carro-ia'?'raspagem-carro-ia':'raspagem-obstaculo';
    else if(tipoFrame==='escapando')lastBlock='escapando-overlap';
    else lastBlock=null;
    // prevVel cobre parede/IA zerando a velocidade no mesmo quadro.
    registrarAtropelamento(
      Math.abs(state.velocidade)>0?state.velocidade:prevVel);
    for(const wheel of wheels)wheel.rotation.x+=state.velocidade*dt/.34;
    // (esterço visual das dianteiras entra no syncMesh abaixo)
    // Cápsula do jogador acompanha o carro: tráfego enxerga o veículo e a
    // saída devolve o jogador no lugar certo, sem teleporte para o spawn.
    player.physics.body.setNextKinematicTranslation({x:state.pos.x,y:state.pos.y+.82,z:state.pos.z});
    syncMesh(dt);registrarNaSimulacao();
  }
  let headingCam=null,chaseDistancia=null,reCam=0,reLadoCam=0,cameraRe=false;const fovPitchVeiculo=criarEstadoFovPitch();let pitchExtraVeiculo=0,inclinacaoVeiculo=0;
  // Entrada/saída/reset: câmera nasce do estado limpo — inclusive a
  // distância da chase (null = primeiro quadro adota a resolvida, sem
  // nascer curta/longa por estado velho).
  function zerarEstadoCamera(){headingCam=null;reCam=0;reLadoCam=0;cameraRe=false;reiniciarFovPitch(fovPitchVeiculo);pitchExtraVeiculo=0;inclinacaoVeiculo=0;estadoDistanciaChase={distancia:null,espera:0};colisaoChase=colisaoChaseInicial();}
  function syncCamera(dt=1/60) {
    if(disposed)return;
    const chase=cameraChase(state,8.5,3.2,{headingCam,dt,re:reCam,ladoRe:reLadoCam});
    headingCam=chase.headingCam;reCam=chase.re;reLadoCam=chase.ladoRe;cameraRe=chase.cameraRe;chaseDistancia=Math.round(chase.distancia*100)/100;
    // Colisão da chase: raio da âncora (acima do teto) ao destino encurta a
    // distância sob obstrução — fachada, muro, terreno e carro de tráfego
    // (obstrução legítima, anti-pulso na espera do retorno). Aproximação
    // instantânea, retorno suave; encurtamento forte eleva por cima do
    // teto. Sem o lerp posicional antigo (10/s): ele atrasava a
    // aproximação e atravessava a parede no transitório; a suavidade fica
    // no headingCam (9/s), na ré (smoothstep) e no retorno da distância.
    // O shake continua aplicado pelo main depois daqui (tranco + roll/
    // pitch); a margem de 0,28 m o absorve na prática — limitação
    // conhecida: shake forte encostado em parede pode encostar na
    // geometria por alguns quadros.
    const ancora=[state.pos.x,state.pos.y+PARAMETROS_CHASE.alturaAncora,state.pos.z];
    const resolvido=resolverSegmentoCamera({ancora,destino:chase.pos,raycast:raycastChase});
    estadoDistanciaChase=passoDistanciaChase(estadoDistanciaChase,resolvido.distancia,dt);
    const posChase=posicaoSegmentoChase({ancora,direcao:resolvido.direcao,distancia:estadoDistanciaChase.distancia,distanciaDesejada:resolvido.distanciaDesejada});
    camera.position.set(posChase.pos[0],posChase.pos[1],posChase.pos[2]);
    colisaoChase={raycast:raycastChase?'rapier':'ausente',
      distanciaDesejada:Math.round(resolvido.distanciaDesejada*100)/100,
      distanciaEfetiva:Math.round(estadoDistanciaChase.distancia*100)/100,
      colidiu:resolvido.colidiu,
      hit:resolvido.hit==null?null:Math.round(resolvido.hit*100)/100,
      elevacao:Math.round(posChase.elevacao*100)/100};
    // Antecipação de pitch em ladeira: o alvo de olhar sobe/desce com a
    // inclinação derivada do movimento (cameraFovPitchCore); o FOV kick
    // dirigindo é do cameraModos (escritor único do camera.fov).
    const snapPitch=passoFovPitch(fovPitchVeiculo,{alvo:[state.pos.x,state.pos.y,state.pos.z],dt,contexto:'veiculo'});
    pitchExtraVeiculo=snapPitch.pitchExtra;inclinacaoVeiculo=snapPitch.inclinacao;
    const alvoOlhar=[...chase.alvo];
    alvoOlhar[1]+=Math.tan(pitchExtraVeiculo)*(chase.distancia+2);
    camera.lookAt(...alvoOlhar);
  }
  function reset() {
    if(disposed)return;
    // V7: W segurado durante o R nao acelera do spawn e batida pendente
    // pre-reset nao dispara shake pos-reset. Contadores (collisions,
    // distance, batidasRecebidas, atropelamentos) sao metricas de
    // sessao declaradas: nao zeram no reset.
    resetVeiculo(state,spawn);lastBlock=null;keys.clear();
    bloqueiosContados=new Map();overlapIaAntes=new Set();batidaPendente=null;
    passoDetectorAtropelamento(detectorAtropelamento,{ativo:false});
    ultimoAtropelamento=null;limparColisao();zerarEstadoCamera();syncMesh();
    if(state.ocupado)placePlayer(state.pos.x,state.pos.y,state.pos.z);
    registrarNaSimulacao();
  }
  function dispose() {
    if(disposed)return;disposed=true;
    desligarOuvinte(globalThis,'keydown',aoKeyDown);
    desligarOuvinte(globalThis,'keyup',aoKeyUp);
    desligarOuvinte(globalThis,'blur',aoBlur);
    desligarOuvinte(documento,'visibilitychange',aoBlur);
    keys.clear();batidaPendente=null;
    // NPC nao pode seguir cedendo p/ um carro que nao existe mais.
    if(state.ocupado)definirNaSimulacao(null);
    scene.remove(mesh);
    const descartados=new Set();
    mesh.traverse(o=>{
      for(const recurso of [o.geometry,o.material])
        if(recurso&&!descartados.has(recurso)){
          descartados.add(recurso);recurso.dispose?.();}
    });
  }
  function snapshot() {
    const pes=pesJogador();
    const distJogador=Number.isFinite(pes[0])&&Number.isFinite(pes[2])
      ?Math.hypot(state.pos.x-pes[0],state.pos.z-pes[2]):null;
    return {enabled:true,disposed,occupied:state.ocupado,speed:state.velocidade,speedKmh:Math.abs(state.velocidade)*3.6,heading:state.heading,position:[state.pos.x,state.pos.y,state.pos.z],spawn:spawn.slice(),spawnSource,spawnEdge,spawnLane,route:route.id,distance,collisions,lastBlock,batidasRecebidas,atropelamentos:detectorAtropelamento.eventos,ultimoAtropelamento:snapshotDetectorAtropelamento(detectorAtropelamento).ultimoEvento,ultimaBatidaRecebida:ultimaBatida?{velocidade:Math.round(ultimaBatida.velocidade*100)/100,direcao:ultimaBatida.direcao?ultimaBatida.direcao.map(v=>Math.round(v*1000)/1000):null,carroId:ultimaBatida.carroId}:null,nearPlayer:podeEntrar(state,pes,RAIO_ENTRAR_VEICULO),interacaoPermitida:interacaoPermitida(),ultimaRestauracao:fotoUltimaRestauracao(),dimensoesM:[largura,altura,comprimento],distanciaJogadorM:distJogador==null?null:Math.round(distJogador*10)/10,dicaEntrada:!state.ocupado&&distJogador!=null&&distJogador<=9,grounding:groundingAtual?{pitchGraus:Math.round(groundingAtual.pitch*57.2958*100)/100,rollGraus:Math.round(groundingAtual.roll*57.2958*100)/100,apoiosValidos:groundingAtual.apoiosValidos,fonteApoios:'sintetico',yVisual:Math.round(groundingAtual.yVisual*1000)/1000}:null,mesh:{fonte:'placeholder',fallback:true,motivo:'mesh-oficial-nao-ligada-prep14-fatia-c',estercoVisual:true},colisao:{envelopeM:[largura,comprimento],insetM:PARAMETROS_COLISAO_VEICULO.insetM,ultimoTipo:colisaoUltimo.tipo,profundidadeM:Math.round(colisaoUltimo.profundidade*1000)/1000,normal:colisaoUltimo.normal?colisaoUltimo.normal.map(v=>Math.round(v*1000)/1000):null,deslizando:colisaoUltimo.deslizando,subpassos:colisaoUltimo.subpassos},chase:{headingCam:headingCam==null?null:Math.round(headingCam*1000)/1000,distancia:chaseDistancia,re:Math.round(reCam*1000)/1000,cameraRe,ladoRe:reLadoCam,pitchExtraGraus:Math.round(pitchExtraVeiculo*57.2958*100)/100,inclinacao:Math.round(inclinacaoVeiculo*1000)/1000,colisao:{...colisaoChase}}};
  }
  return {mesh,state,spawn,entrar:entrarVeiculo,sair:sairVeiculo,restaurar,definirPodeInteragir,update,syncCamera,reset,dispose,snapshot,consumirBatidaRecebida,resumoParaNPC,get occupied(){return state.ocupado;},get nearPlayer(){return podeEntrar(state,pesJogador(),RAIO_ENTRAR_VEICULO);}};
}
