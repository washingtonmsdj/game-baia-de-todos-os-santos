// Adaptador Three.js — copiar para prototypes/threejs-water-lab/src/
// Não substitui UrbanPlayer: sobrepõe água/nado/barco ao corpo físico existente.
import * as THREE from 'three';
import {createWaterMesh,sampleWaterHeight,setHaloFoamYield,setWaterPalette,setCoastField,setWake,setWaterSkyGradient,setUnderwaterBlend,setCorrentesVisuais,setQualidadeEfeitosAgua} from './water.js';
import {CANDIDATE_SUBMERSO,validateSubmerso,corComAbsorcao,transmitanciaOlho,anguloCriticoRad} from './submerso-core.mjs';
import {criarParticulasSubmersas} from './particulas-submersas.mjs';
import {CANDIDATE_RAIOS_LENTE,validateRaiosLente} from './raios-lente-core.mjs';
import {criarRaiosLente} from './raios-lente-three.mjs';
import {criarEstadoWake,registrarBarcoWake,registrarSplashWake,snapshotWake} from './wake-core.mjs';
import {estadoCeu,validarEstadoCeu} from './ceu-core.mjs';
import {createCoastField,criarTexturaCampoCosta} from './campo-costa-core.mjs';
import {classifyPlayer,swimTargetY,stepBoat,embarkCheck,EMBARK_RADIUS_M,disembarkCandidates,classificarDestinoRestoreAgua,contextoSaveAgua,planejarRestoreAgua} from './agua-nado-barco-core.mjs';
import {sampleGameplayGround,isWaterAt} from './terrain.js';
import {stepUnderwater,underwaterBlend,fogForBlend} from './camera-submersa-core.mjs';
import {sampleCurrent,driftForMode,validateCurrents} from './correntes-core.mjs';
import {criarAmostradorVetorBase,estadoMare} from './correntes-visuais-core.mjs';
import {CANDIDATE_CAUSTICS,validateCaustics} from './causticas-core.mjs';
import {createCausticsController} from './causticas-three.mjs';
import {collectBottomMaterials} from './causticas-fundo.mjs';
import {CANDIDATE_SHORE_FOAM,validateShoreFoam,shoreFoamQuality} from './espuma-core.mjs';
import {collectFoamMaterials,createShoreFoamController} from './espuma-margem.mjs';
import {CANDIDATE_WATER_REFLECTION,validateWaterReflection,createAdaptiveReflectionState,stepAdaptiveReflection,REFLECTION_ADAPTIVE_LEVELS,REFLECTION_ADAPTIVE_FPS_MAX} from './reflexo-core.mjs';
import {createPlanarReflection} from './reflexo-three.mjs';
import {CANDIDATE_WATER_AMBIENT_AUDIO,validateWaterAmbientAudio,ambientWaterMix} from './som-agua-core.mjs';
import {createWaterAmbientAudio} from './som-agua-webaudio.mjs';
import {instalarUnlockPorGesto} from './audioBus.js';
import {CANDIDATE_COASTLINE_DISTANCE,validateCoastlineDistance} from './distancia-coastline-core.mjs';
import {CANDIDATE_SHORE_EDGE,validateShoreEdge,createShoreMargin} from './borda-cais-core.mjs';
import {mensagemDeErro,rotuloValorSeguro} from './erroCore.mjs';
import {CAMPO_ILEGIVEL,campoEvento,ligarOuvinte,desligarOuvinte} from './dialogoFoco.js';
import {normalizarRumo} from './avatarAnimCore.js';
import {COORD_MAX_M} from './geometriaQuadCore.mjs';

// C4: fetch de dado da água declarado — r.ok checado, erro nomeado,
// nunca catch mudo. Quem chama injeta fetchSinal do boot.prefetch
// (signal/timeout da etapa alcançam o fetch); sem injeção, fetch cru
// mas ainda declarado no snapshot.
export async function carregarJsonDeclarado(fetchFn,url){
  try{
    const r=await fetchFn(url);
    // ok só vale booleano true (mesma régua dos demais loaders):
    // 404 com ok:'false'/1/[] truthy carregava o corpo de erro
    // como foundation/shore-edge válido.
    if(r?.ok!==true){
      // Status cru na interpolação lançava (Symbol/sem-protótipo/
      // toString hostil) e o catch declarava o erro trocado em vez
      // do http-; texto gigante ecoava inteiro no snapshot. Mesma
      // régua rotuloValorSeguro dos loaders irmãos, teto de 160 do
      // diagnóstico; getter hostil vale status ilegível declarado.
      let status,ilegivel=false;try{status=r?.status;}catch{ilegivel=true;}
      const rotulo=ilegivel?'status-ilegivel'
        :status==null?'sem-resposta':rotuloValorSeguro(status).slice(0,160);
      return {doc:null,loaded:false,erro:`http-${rotulo}`};
    }
    return {doc:await r.json(),loaded:true,erro:null};
  }catch(e){
    // Valor lançado ilegível (Object.create(null), getter de
    // name/message que lança) fazia String(...) lançar dentro do
    // catch: o loader rejeitava em vez de declarar loaded:false e
    // derrubava a criação do runtime sem fallback de margem.
    // mensagemDeErro (SSOT) nunca relança; abort segue nomeado.
    let nome=null;try{nome=e?.name;}catch{nome=null;}
    return {doc:null,loaded:false,erro:nome==='AbortError'?'abortado':mensagemDeErro(e)};
  }
}

export async function createWaterRuntime(scene,{player,world,camera,renderer,boatSpawn=null,causticsMaterials=[],audioEnabled=false,audioVolume=1,waterDistanceAt=null,boatCollision=null,ceu=null,audioBus=null,fetchSinal=null,podeInteragir=null}={}) {
  // Coastline é dado, não retângulo: sem ela isWaterAt() é sempre falso.
  // O mesmo documento alimenta o campo de distância da margem (som a pé):
  // city.coastline em blender_world_meters -> segmentos runtime + BVH.
  // Sem coastline no dado, campo ok=false e o som segue silêncio declarado.
  const buscar=typeof fetchSinal==='function'?fetchSinal:(url)=>fetch(url);
  // Fronteira do dado world fotografada uma vez, campo a campo:
  // getter hostil em qualquer campo (shore_edge_url, correntes,
  // qualidades...) derrubava a criação do runtime com o erro cru,
  // mutante validava uma config e entregava outra no uso, e o
  // spread do documento inteiro p/ a malha copiava chave
  // hostil/gigante inclusa p/ ler só bounds/nível. Campo ilegível
  // vale ausente: cada config cai no candidato/padrão declarado
  // dela, sem apagar as sãs ao lado.
  const lerMundo=(campo)=>{try{return world?.[campo];}catch{return undefined;}};
  const mundo={};
  for(const campo of ['shore_edge_url','coastline_distance','shore_margin',
    'oceanBounds','waterLevel','water_currents','water_underwater',
    'water_rays_lens','water_caustics','caustics_quality','shore_foam',
    'foam_quality','water_reflection','reflection_quality',
    'reflection_resolution','reflection_adaptive','water_audio',
    'audio_quality']) mundo[campo]=lerMundo(campo);
  const foundation=await carregarJsonDeclarado(buscar,'/data/foundation_runtime.json');
  const foundationDoc=foundation.doc;
  // Borda do cais: fonte complementar à coastline (que passa a 1,0 m
  // do píer em runtime (-267,-304)); fallback onde o OSM falha/some.
  // shore-edge.json é gerado da geometria exportada (tools/runtime/
  // shore_edge.py); ausente/404 = só coastline, declarado no snapshot.
  const shoreEdge=await carregarJsonDeclarado(buscar,mundo.shore_edge_url??'/data/shore-edge.json');
  const shoreEdgeDoc=shoreEdge.doc;
  const dadosSnapshot=()=>({foundation:{loaded:foundation.loaded,erro:foundation.erro},
    shoreEdge:{loaded:shoreEdge.loaded,erro:shoreEdge.erro},
    fetchComSinal:typeof fetchSinal==='function'});
  const coastlineConfig=mundo.coastline_distance&&validateCoastlineDistance(mundo.coastline_distance).ok
    ?mundo.coastline_distance:CANDIDATE_COASTLINE_DISTANCE;
  // Só os campos do contrato da margem: spread da config crua
  // copiava chave desconhecida hostil/gigante junto.
  const lerMargem=(campo)=>{try{return mundo.shore_margin?.[campo];}catch{return undefined;}};
  const shoreMarginConfig=mundo.shore_margin&&validateShoreEdge(mundo.shore_margin).ok
    ?{...CANDIDATE_SHORE_EDGE,schema:lerMargem('schema'),
      approved:lerMargem('approved'),
      preferShoreEdgeWithinM:lerMargem('preferShoreEdgeWithinM'),
      audibleDistanceM:coastlineConfig.audibleDistanceM}
    :{...CANDIDATE_SHORE_EDGE,audibleDistanceM:coastlineConfig.audibleDistanceM};
  const margin=createShoreMargin({coastlineDoc:foundationDoc,
    shoreEdgeDoc,config:shoreMarginConfig});
  const coastline=margin.coastline;
  const cameraForwardVec=new THREE.Vector3();
  // Mesmos segmentos do som alimentam a margem visual: faixa rasa e
  // espuma seguem a coastline/borda do cais do dado, não a reta do
  // retângulo do oceano (que termina ~80 m antes da costa).
  const shoreSegments=[...(margin.coastline.segments??[]),
    ...(margin.shoreEdge.segments??[])];
  const mesh=createWaterMesh({oceanBounds:mundo.oceanBounds,waterLevel:mundo.waterLevel,shoreSegments}); const waterLevel=mesh.userData.waterLevel; scene.add(mesh);
  // Sol SSOT (N1): estado do ceu-core (objeto ou funcao viva, ex.
  // ()=>ceu.estado() do ceu-three). Sem injecao vale estadoCeu() dia —
  // nunca elevacao hardcoded. Agua (uSunDirection), causticas
  // (direcaoSol+elevacao) e espuma (elevacao) leem o MESMO estado.
  let ceuFonte=ceu;
  // Gate SSOT do ceu-core, não régua local: direcaoSol esparsa/curta
  // passava no every() (pula buraco) e gravava NaN no uSunDirection,
  // direção absurda/zero zerava o sol e elevação 1e308 ia p/ caústicas/
  // espuma. Fonte viva que lança idem: cai no padrão declarado.
  const resolverCeu=()=>{let e=null;try{e=typeof ceuFonte==='function'?ceuFonte():ceuFonte;}catch{e=null;}
    const v=validarEstadoCeu(e);return v.ok?v.estado:estadoCeu();};
  // C14: update() roda por substep de fisica (ate 15x/frame lento);
  // uniform+gradiente so reaplicam quando a chave do estado muda.
  // definirCeu troca a fonte e forca reaplicacao (chave zerada).
  let chaveSolCeu=null;
  const aplicarSolCeu=()=>{const e=resolverCeu();
    const chave=[e.clima,e.elevacaoDeg,e.azimuteDeg,e.corSol,...e.direcaoSol].join('|');
    if(chave!==chaveSolCeu){chaveSolCeu=chave;
      mesh.material.uniforms.uSunDirection?.value.set(e.direcaoSol[0],e.direcaoSol[1],e.direcaoSol[2]).normalize();
      setWaterSkyGradient(mesh,e);}
    return e;};
  aplicarSolCeu();
  // Campo assado profundidade+shoreDist (água item 3): mesmos segmentos
  // do dado; fundo medido pelo sampler oficial com teto no nível da água
  // (só superfície submersa conta). Sem segmentos/fundo, campo inativo
  // declarado no snapshot e a água segue no proxy anterior.
  // Correntes: dado engine-neutro world.water_currents; ausente/inválido
  // = sem corrente (gameplay e visual). Definido antes do campo-costa
  // porque o vetor base é assado nos canais B/A (item 8).
  const currentsDoc=mundo.water_currents&&validateCurrents(mundo.water_currents).ok?mundo.water_currents:null;
  const coastField=createCoastField(shoreSegments,{depthAt:(x,z)=>{
    const fundo=sampleGameplayGround(x,z,waterLevel);
    return fundo==null?null:waterLevel-fundo;
  },correnteAt:currentsDoc?criarAmostradorVetorBase(currentsDoc):null});
  // Uma textura RG8 só: água e caústicas amostram o mesmo campo-costa.
  const coastTexture=criarTexturaCampoCosta(THREE,coastField);
  if(coastField)setCoastField(mesh,coastField,coastTexture);
  const boatMesh=new THREE.Group();
  boatMesh.rotation.order='YXZ'; // yaw primeiro: pitch/roll locais do casco, não dos eixos do mundo
  const hull=new THREE.Mesh(new THREE.BoxGeometry(2.2,.7,6),new THREE.MeshStandardMaterial({color:0x8a4b2a}));
  hull.position.y=.1; boatMesh.add(hull); scene.add(boatMesh);
  // Spawn do barco: fonte única costa.doc.boat.spawn (build_coast.py),
  // validado contra o casco e o fundo que o runtime realmente usa.
  // Inválido = não sobe (fail-closed), nunca fallback legado silencioso.
  // Fronteira do spawn lida uma vez e protegida: getter hostil
  // vazava cru, ok:'false' do hullClear aprovava casco colidindo
  // (mesma régua booleana do restore) e heading coagido/absurdo
  // validava o casco num rumo e o passo usava outro (normalizado).
  // Heading finito normaliza ANTES da consulta e é o guardado;
  // coagido/não-finito e coordenada fora do teto SSOT reprovam
  // nomeados, como o resto do fail-closed. Consulta que lança
  // vale sem prova, nunca exceção crua no boot.
  const spawnLido=(()=>{try{return {x:boatSpawn?.x,z:boatSpawn?.z,heading:boatSpawn?.heading};}catch{return null;}})();
  const spawnHeading=spawnLido&&(spawnLido.heading==null||Number.isFinite(spawnLido.heading))
    ?normalizarRumo(spawnLido.heading??0):null;
  const spawnCheck=(()=>{
    const problems=[];
    const coordOk=(v)=>Number.isFinite(v)&&Math.abs(v)<=COORD_MAX_M;
    if(!spawnLido||!coordOk(spawnLido.x)||!coordOk(spawnLido.z))problems.push('sem boat.spawn da costa');
    else if(spawnHeading===null)problems.push('heading do boat.spawn invalido');
    else{
      let c=null;try{c=typeof boatCollision?.hullClear==='function'
        ?boatCollision.hullClear(spawnLido.x,spawnLido.z,spawnHeading):null;}catch{c=null;}
      if(c?.ok!==true){let hit=null;try{hit=c?.hit;}catch{hit=null;}
        // Hit gigante ecoava inteiro no erro do boot; teto de
        // 160 do diagnóstico, mesma régua do restore.
        problems.push(`spawn colide (${typeof hit==='string'&&hit?hit.slice(0,160):'sem colisao da costa'})`);}
      let fundo=null;try{fundo=sampleGameplayGround(spawnLido.x,spawnLido.z,waterLevel+0.75);}catch{fundo=null;}
      if(!Number.isFinite(fundo)||waterLevel-fundo<0.8)problems.push('profundidade insuficiente no sampler da costa');
    }
    return {ok:problems.length===0,problems};
  })();
  if(!spawnCheck.ok)throw new Error('[agua] spawn do barco invalido: '+spawnCheck.problems.join('; '));
  const boatSpawnInfo={x:spawnLido.x,z:spawnLido.z,heading:spawnHeading,source:'coast.boat.spawn',approved:false};
  let boat={x:boatSpawnInfo.x,z:boatSpawnInfo.z,heading:boatSpawnInfo.heading,speed:0,y:.53,pitch:0,roll:0}, aboard=false, time=0, mode='A PÉ';
  // Tempo da agua congelavel (rodada 12): A/B de resolucao do reflexo
  // na orla exige a mesma fase de onda/espuma nas duas fotos — sem
  // congelar, o diff de pixel mede a onda andando, nao a resolucao
  // (r11: diff 17,7/42,3 invalido). Congelado, uTime/causticas/espuma/
  // altura do barco param no mesmo instante; dt segue p/ camera/fog.
  // Uso de prova/debug declarado no snapshot, padrao desligado.
  let timeFrozen=false, disposed=false;
  const setTimeFrozen=(on,at=null)=>{
    if(disposed)return {frozen:timeFrozen,time}; // dispose terminal
    // Instante absurdo (1e308/-1e308) envenenava time/uTime igual ao
    // dt gigante: só aceita instante são, senão congela no vigente.
    // Booleano estrito: setTimeFrozen('false') congelava a água.
    if(on===true&&Number.isFinite(at)&&at>=0&&at<=1e6) time=at;
    timeFrozen=on===true;
    mesh.material.uniforms.uTime.value=time;
    return {frozen:timeFrozen,time};
  };
  let embarkBlock=null;
  // Wake analítico (água item 6): estado puro do wake-core; o runtime
  // só registra barco/splash e copia o snapshot p/ uniformes 1x/frame.
  const wakeEstado=criarEstadoWake();
  let wakeSnapshot=snapshotWake(wakeEstado,0), modoAnterior='A PÉ', splashBracadaEm=-1e9;
  const wakeSnapshotPublico=()=>({ativo:wakeSnapshot.ativo,intensidade:wakeSnapshot.barco.intensidade,carimbosVivos:wakeSnapshot.carimbosVivos,splashVivo:wakeSnapshot.splashVivo,raioM:wakeSnapshot.centro.raioM});
  const atualizarWake=()=>{
    // Tempo congelado (A/B): não carimba nem splasha; snapshot no
    // mesmo instante mantém o padrão parado junto das ondas.
    if(!timeFrozen) registrarBarcoWake(wakeEstado,boat,time);
    wakeSnapshot=snapshotWake(wakeEstado,time);
    setWake(mesh,wakeSnapshot);
  };
  const embarkSnapshot=()=>player?{...embarkCheck(player.feet[0],player.feet[2],boat,{isWaterAt}),aboard,block:embarkBlock}
    :{ok:false,distanceM:null,radiusM:EMBARK_RADIUS_M,canEmbark:false,blockedByLand:false,aboard,block:embarkBlock};
  let underwater=false, fogBlend=0, profundidadeOlhoM=0, fogEscrito=false;
  // Submerso (água item 7): janela de Snell no shader da água +
  // marine snow (1 Points = 1 draw call, só visível com blend>0) +
  // absorção por canal no fog/background. Dado world.water_underwater;
  // ausente = candidato approved:false (?water=1 já é opt-in visual).
  // Um blend só governa fog, janela, partículas, cáustica e espuma.
  const submersoConfig=mundo.water_underwater&&validateSubmerso(mundo.water_underwater).ok
    ?mundo.water_underwater:CANDIDATE_SUBMERSO;
  const particulas=criarParticulasSubmersas(THREE,{config:submersoConfig});
  scene.add(particulas.object);
  // God rays falsos + lente molhada (água item 9, condicional):
  // DESLIGADO por padrão — só liga com world.water_rays_lens válido e
  // enabled:true (opt-in declarado no snapshot, approved:false).
  const raiosLenteConfig=mundo.water_rays_lens&&validateRaiosLente(mundo.water_rays_lens).ok
    ?mundo.water_rays_lens:CANDIDATE_RAIOS_LENTE;
  const raiosLente=criarRaiosLente(THREE,{config:raiosLenteConfig,waterLevel});
  scene.add(raiosLente.object);
  const submersoSnapshot=()=>({approved:submersoConfig.approved===true,blend:fogBlend,
    profundidadeOlhoM,transmitancia:transmitanciaOlho(profundidadeOlhoM),
    janelaSnell:{anguloCriticoDeg:anguloCriticoRad(submersoConfig)*180/Math.PI},
    particulas:particulas.snapshot(),raiosLente:raiosLente.snapshot(),fogDono:fogEscrito?'agua-submersa':'ceu'});
  const atualizarSubmerso=(eyeY,surfaceY,dt,ativo)=>{
    underwater=ativo&&stepUnderwater(underwater,eyeY,surfaceY);
    profundidadeOlhoM=underwater?Math.max(0,surfaceY-eyeY):0;
    const targetBlend=underwater?Math.max(underwaterBlend(eyeY,surfaceY),0.35):0;
    fogBlend+=(targetBlend-fogBlend)*Math.min(1,dt*5);
    if(targetBlend===0&&fogBlend<0.001) fogBlend=0;
    // C1: água só escreve fog/background com blend>0 (ou na transição de
    // volta, uma vez, restaurando o fog vivo do céu). Em terra o dono é
    // o céu — snapshot e fog efetivo voltam a concordar.
    if(scene.fog&&(fogBlend>0||fogEscrito)){
      const ceuFog=resolverCeu();
      const f=fogForBlend(fogBlend,{color:ceuFog.corFog,near:ceuFog.fogNear,far:ceuFog.fogFar});
      if(f){const cor=corComAbsorcao(f.color,profundidadeOlhoM,fogBlend);
        scene.fog.color.setHex(cor);scene.fog.near=f.near;scene.fog.far=f.far;
        scene.background?.setHex?.(cor);fogEscrito=fogBlend>0;}}
    setUnderwaterBlend(mesh,fogBlend);
    particulas.update({tempo:time,cameraPos:camera?.position??null,blend:fogBlend});
    // Mesmo blend/sol SSOT: raios somem na superfície/noite/fundo e a
    // lente só acende na emergência (underwater true->false).
    const ceuAtual=resolverCeu();
    raiosLente.update({tempo:time,dt,cameraPos:camera?.position??null,blend:fogBlend,
      elevacaoDeg:ceuAtual.elevacaoDeg,direcaoSol:ceuAtual.direcaoSol,
      profundidadeOlhoM,submerso:underwater});
    return submersoSnapshot();
  }; let heightAtPlayer=player?sampleWaterHeight(player.feet[0],player.feet[2],0,waterLevel):null;
  let current={vx:0,vz:0,speed:0};
  // Correntes/marés/chuva visuais (item 8): maré do mesmo dado das
  // correntes, chuva do clima do ceu-core — sem fonte paralela.
  let mareVisual=estadoMare(currentsDoc,0);
  const atualizarCorrentesVisuais=()=>{
    mareVisual=estadoMare(currentsDoc,time);
    setCorrentesVisuais(mesh,{mareFator:mareVisual.fator,
      nivelMareM:mareVisual.nivelM,
      chuva:resolverCeu().clima==='chuva'?1:0});
    return mareVisual;
  };
  // Caústicas: dado engine-neutro world.water_caustics; ausente = candidato
  // (approved:false) porque ?water=1 já é opt-in visual. Só materiais
  // explícitos do fundo/cais + casco: nunca a cidade inteira (custo/falso).
  const causticsConfig=mundo.water_caustics&&validateCaustics(mundo.water_caustics).ok
    ?mundo.water_caustics:CANDIDATE_CAUSTICS;
  // Banda da margem das caústicas: mesmo campo-costa fundido da água
  // (canal R = shoreDist, item 4) — sem campo R8 próprio. Sem campo,
  // fade segue só por profundidade (snapshot campoCosta.enabled=false).
  const caustics=createCausticsController({config:causticsConfig,waterLevel,
    quality:mundo.caustics_quality??'medium',
    coastField:coastField?{...coastField,texture:coastTexture}:null});
  caustics.register(hull.material);
  for(const m of causticsMaterials) caustics.register(m);
  // Fundo real: materiais dos setores do loader (ground-core terreno/
  // cais/contencao + mesh de fundo em visual-cell), nunca varredura da
  // cena. Streaming registra ao carregar e desregistra ao descarregar;
  // refcount do controlador protege material compartilhado entre setores.
  // Espuma de margem: anima os meshes foam/halo oficiais do water-core
  // (sem plano overlay novo). Dado world.shore_foam; ausente = candidato
  // approved:false, porque ?water=1 já é opt-in visual.
  const foamConfig=mundo.shore_foam&&validateShoreFoam(mundo.shore_foam).ok
    ?mundo.shore_foam:CANDIDATE_SHORE_FOAM;
  // Qualidade fora do vocabulário = 'off' (SSOT espuma-core): sem
  // normalizar aqui, syncHaloYield cedia a faixa interna da água
  // p/ um halo com força 0 permanente e a espuma sumia dos dois lados.
  const foamQuality=shoreFoamQuality(mundo.foam_quality??mundo.caustics_quality??'medium');
  const foam=createShoreFoamController({config:foamConfig,waterLevel,
    quality:foamQuality});
  // Reflexo planar: cena espelhada (Lacerda/cais/barco) sobre o céu
  // analítico do shader. Dado world.water_reflection; ausente =
  // candidato approved:false (?water=1 já é opt-in). Sem renderer,
  // controlador desligado declarado e o céu segue sozinho.
  const reflectionConfig=mundo.water_reflection&&validateWaterReflection(mundo.water_reflection).ok
    ?mundo.water_reflection:CANDIDATE_WATER_REFLECTION;
  const reflection=createPlanarReflection({THREE,renderer,scene,camera,
    waterMesh:mesh,waterLevel,config:reflectionConfig,
    quality:mundo.reflection_quality??mundo.caustics_quality??'medium',
    resolution:mundo.reflection_resolution??null});
  // Qualidade adaptativa do passe (rodada 11): FPS real via rAF
  // (update(dt) e substep fixo, nao mede frame). So no preset medium
  // sem override explicito — config do dado/opcoes manda; troca
  // manual de resolucao trava o adaptativo ate religar. Janela de
  // 2 s apos 5 s de aquecimento; janela isolada com buraco >0,5 s
  // (aba oculta/engasgo) e descartada, nao vira FPS baixo falso.
  // Buraco em janelas seguidas, porem, e FPS baixo sustentado
  // (abaixo de 2 FPS todo gap passa de 0,5 s): descartar todas
  // prendia o passe em base 384/15 Hz justamente no PC que nao
  // aguenta — mesma regua do buraco repetido da qualidade
  // adaptativa. Da 2a janela com buraco em diante a amostra
  // conta (frames/duracao ja inclui os gaps); janela limpa zera
  // a sequencia e a proxima volta isolada descarta de novo.
  const reflectionQuality=mundo.reflection_quality??mundo.caustics_quality??'medium';
  let adaptiveState=createAdaptiveReflectionState(1);
  let adaptiveEnabled=Boolean(reflection.enabled&&reflectionQuality==='medium'
    &&mundo.reflection_resolution==null
    &&(mundo.reflection_adaptive==null||mundo.reflection_adaptive===true));
  let adaptiveMotivo=adaptiveEnabled?'ativo'
    :!reflection.enabled?'reflexo-desligado'
    :reflectionQuality!=='medium'?'preset-explicito-'+reflectionQuality
    :mundo.reflection_resolution!=null?'resolucao-explicita':'desligado-no-dado';
  let adaptiveFps=null,adaptiveAvaliacoes=0;
  const adaptiveSnapshot=()=>({enabled:adaptiveEnabled,motivo:adaptiveMotivo,
    nivel:REFLECTION_ADAPTIVE_LEVELS[adaptiveState.nivel].nome,
    fpsJanela:adaptiveFps,avaliacoes:adaptiveAvaliacoes,trocas:adaptiveState.trocas});
  const sampleReflectionFps=(fps)=>{
    if(disposed||!adaptiveEnabled)return adaptiveSnapshot();
    // Mesma régua do núcleo (REFLECTION_ADAPTIVE_FPS_MAX): amostra
    // fora do domínio não é medição — 1e308 publicava fpsJanela
    // Infinity (null no JSON), negativo/acima do teto saíam crus e
    // a janela inválida contava como avaliação. Inválida declara
    // fpsJanela null sem contar nem mover o adaptativo.
    if(typeof fps!=='number'||!Number.isFinite(fps)||fps<=0
      ||fps>REFLECTION_ADAPTIVE_FPS_MAX){
      adaptiveFps=null;return adaptiveSnapshot();
    }
    const r=stepAdaptiveReflection(adaptiveState,fps);
    adaptiveState=r.state;adaptiveFps=Math.round(fps*10)/10;
    adaptiveAvaliacoes++;
    if(r.mudou){reflection.setResolution(r.nivel.resolution);reflection.setUpdateHz(r.nivel.updateHz);}
    return adaptiveSnapshot();
  };
  const setReflectionAdaptive=(on)=>{
    if(disposed)return adaptiveSnapshot();
    if(on===true&&reflection.enabled&&reflectionQuality==='medium'){
      adaptiveEnabled=true;adaptiveMotivo='ativo-manual';
      const n=REFLECTION_ADAPTIVE_LEVELS[adaptiveState.nivel];
      reflection.setResolution(n.resolution);reflection.setUpdateHz(n.updateHz);
    }else{adaptiveEnabled=false;adaptiveMotivo='desligado-manual';}
    return adaptiveSnapshot();
  };
  let adaptiveRafId=null;
  if(adaptiveEnabled&&typeof requestAnimationFrame==='function'){
    let frames=0,inicioJanela=null,ultimo=null,nascido=null,buraco=false;
    let janelasBuracoSeguidas=0;
    const tick=(agora)=>{
      if(disposed)return;
      if(nascido===null){nascido=agora;inicioJanela=agora;ultimo=agora;}
      if(agora-ultimo>500)buraco=true;
      ultimo=agora;frames++;
      if(agora-inicioJanela>=2000){
        janelasBuracoSeguidas=buraco?janelasBuracoSeguidas+1:0;
        if(agora-nascido>=5000&&adaptiveEnabled
          &&(!buraco||janelasBuracoSeguidas>=2))
          sampleReflectionFps(frames/((agora-inicioJanela)/1000));
        frames=0;inicioJanela=agora;buraco=false;
      }
      adaptiveRafId=requestAnimationFrame(tick);
    };
    adaptiveRafId=requestAnimationFrame(tick);
  }
  // Sem contador de frame: o passe planar é gateado por tempo (dt)
  // dentro do controlador — update() roda em cada substep de 1/60 e
  // paridade por substep renderizava várias vezes por frame exibido.
  // |forward.y| da câmera: 1 = top-down reto p/ baixo (reflexo planar
  // vale ~2% da cor e dobra draw calls — controlador pula o passe),
  // 0 = horizontal. Sem câmera/direção, null = comportamento anterior.
  const reflectionViewCos=()=>{
    try{
      if(!camera?.getWorldDirection) return null;
      camera.getWorldDirection(cameraForwardVec);
      return Math.abs(cameraForwardVec.y);
    }catch{return null;}
  };
  // Som ambiente da água: opt-in (?water=1&audio=1), procedural sem
  // asset. Dado world.water_audio; ausente = candidato approved:false.
  // Sem gesto do usuário o AudioContext nem nasce (autoplay policy);
  // sem distância da margem e fora da água, silêncio declarado.
  const audioConfig=mundo.water_audio&&validateWaterAmbientAudio(mundo.water_audio).ok
    ?mundo.water_audio:CANDIDATE_WATER_AMBIENT_AUDIO;
  const audio=createWaterAmbientAudio({config:audioConfig,
    quality:audioEnabled?(mundo.audio_quality??'medium'):'off',bus:audioBus});
  // Gesto: com bus compartilhado quem instala (e remove) o listener é
  // o main, uma vez para chuva+água; sem bus, instala aqui e remove
  // após o primeiro gesto — nada de resume() a cada tecla (#3).
  let removerUnlock=null;
  if(audioEnabled&&!audioBus){
    removerUnlock=instalarUnlockPorGesto(audio.bus,{aoDesbloquear:()=>audio.unlock()});
  }
  let audioMix=ambientWaterMix({quality:'off'});
  function updateAudio({x=null,z=null,eyeY=null,emVeiculo=false}={}) {
    if(disposed)return audioSnapshot();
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
    // Dirigindo, mode/aboard/fogBlend sao o ultimo estado a pe: o mix
    // usa ouvinte no carro sem fingir nado/submerso/barco (nao muta o
    // estado fisico, so o mix).
    audioMix=ambientWaterMix({distanceToWaterM,shoreBearingRad,
      mode:emVeiculo?'A PÉ':mode,aboard:emVeiculo?false:aboard,
      overWater:x!==null&&z!==null?isWaterAt(x,z):false,
      boatSpeedMps:boat.speed,currentSpeedMps:current.speed,
      eyeHeightAboveWaterM:eyeY!==null?eyeY-waterLevel:null,
      underwaterBlend:emVeiculo?0:fogBlend,volume:audioVolume,
      quality:audioEnabled?(mundo.audio_quality??'medium'):'off',config:audioConfig});
    audio.update(audioMix);
    return audioSnapshot();
  }
  const audioSnapshot=()=>({...audio.snapshot,enabled:audioEnabled,
    distanceSource:audioMix.source,proximity:audioMix.proximity,
    margin:margin.snapshot,coastline:coastline.snapshot});
  const bottomSectors=new Map(); // sectorId -> {materials,meshes,role}
  const foamSectors=new Map(); // sectorId -> {materials,meshes,role}
  // Espuma sem duplicar: halo oficial carregado cobre a faixa interna
  // da margem; a água cede essa faixa (uHaloFoam) e mantém o anel de
  // lavagem fora dela. Sem mesh de halo ou quality off, cessão
  // desligada e a espuma da água segue como antes (fallback).
  let haloYieldActive=false;
  const syncHaloYield=()=>{
    const meshes=[...foamSectors.values()].reduce((n,f)=>n+f.meshes,0);
    haloYieldActive=foamQuality!=='off'&&meshes>0;
    setHaloFoamYield(mesh,haloYieldActive,foamConfig.widthM);
    return haloYieldActive;
  };
  // Identidade do setor fotografada uma única vez e protegida:
  // entry.id cru era relido a cada has/set/get/delete — getter
  // hostil derrubava o hook de streaming (onLoaded/onUnloaded) e
  // id mutante registrava sob uma chave e desregistrava outra,
  // vazando caústicas/espuma do setor p/ sempre. Só texto são
  // (teto de 160 da identidade, mesma régua do nome de
  // controlador do restore) prova setor; o conferido é o usado,
  // inclusive role/bounds entregues às coletas na mesma foto.
  const lerSetor=(campo)=>{try{return campo();}catch{return undefined;}};
  const fotoSetor=(entry)=>{
    const id=lerSetor(()=>entry?.id);
    if(typeof id!=='string'||!id||id.length>160) return null;
    return {id,role:lerSetor(()=>entry?.role),
      bounds:lerSetor(()=>entry?.bounds)};
  };
  function registerSector(entry,sectorScene) {
    // Dispose terminal: registrar setor tardio ressuscitava
    // caústicas/espuma e escrevia uniforme em malha descartada.
    const foto=fotoSetor(entry);
    if(disposed||!foto || bottomSectors.has(foto.id) || foamSectors.has(foto.id)) return null;
    const found=collectBottomMaterials(sectorScene,foto,
      {waterLevel,maxDepthM:causticsConfig.maxDepthM});
    for(const m of found.materials) caustics.register(m);
    bottomSectors.set(foto.id,found);
    const foamFound=collectFoamMaterials(sectorScene,foto);
    for(const m of foamFound.materials) foam.register(m);
    foamSectors.set(foto.id,foamFound);
    syncHaloYield();
    return found;
  }
  function unregisterSector(entry) {
    const foto=fotoSetor(entry);
    if(!foto) return null;
    const found=bottomSectors.get(foto.id);
    const foamFound=foamSectors.get(foto.id);
    if(!found && !foamFound) return null;
    if(found) for(const m of found.materials) caustics.unregister(m);
    if(foamFound) for(const m of foamFound.materials) foam.unregister(m);
    bottomSectors.delete(foto.id); foamSectors.delete(foto.id);
    syncHaloYield();
    return found;
  }
  const foamSnapshot=()=>({...foam.snapshot,waterYield:haloYieldActive,
    foamSectors:[...foamSectors.values()].filter(f=>f.meshes>0).length,
    foamMaterials:[...foamSectors.values()].reduce((s,f)=>s+f.materials.length,0),
    foamMeshes:[...foamSectors.values()].reduce((s,f)=>s+f.meshes,0)});
  const causticsSnapshot=()=>({...caustics.snapshot,
    bottomSectors:bottomSectors.size,
    bottomMaterials:[...bottomSectors.values()].reduce((s,f)=>s+f.materials.length,0),
    bottomMeshes:[...bottomSectors.values()].reduce((s,f)=>s+f.meshes,0)});
  const keys=new Set();
  // Desembarque validado (mesmo padrão da saída do carro): candidato em
  // água livre ou com suporte perto do nível do barco; nenhum válido =
  // continua a bordo com motivo declarado, nunca teleporte cego.
  // Consultas externas do barco (costa/terreno/água/suporte) são
  // fronteira, mesma régua do hullClear do spawn/restore: consulta
  // que lança ou retorno coagido não prova ponto livre — candidato
  // bloqueado/sem suporte/sem água, nunca exceção no handler do F
  // nem desembarque por 'false' truthy. Só `true` de verdade prova.
  const consultaBarco=(fn,...args)=>{
    try{return typeof fn==='function'?fn(...args):undefined;}
    catch{return undefined;}
  };
  const pontoDesembarque=()=>{
    for(const p of disembarkCandidates(boat)){
      let pointBlocked=null;
      try{pointBlocked=boatCollision?.pointBlocked;}catch{pointBlocked=null;}
      if(consultaBarco(pointBlocked,p.x,p.z)!==false) continue;
      const ground=consultaBarco(sampleGameplayGround,p.x,p.z,boat.y+1.2);
      const chao=Number.isFinite(ground)?ground:null;
      let supported=null;
      try{supported=player?.supported?.bind(player);}catch{supported=null;}
      if(chao!=null&&chao>=waterLevel-0.45&&Math.abs(chao-boat.y)<=1.2
        &&consultaBarco(supported,p.x,p.z)===true)
        return {...p,y:chao+0.82,meio:'suporte'};
      if(consultaBarco(isWaterAt,p.x,p.z)===true
        &&(chao==null||chao<waterLevel-0.45))
        return {...p,y:boat.y+1,meio:'agua'};
    }
    return null;
  };
  // Resolve da costa no passo: retorno é fronteira igual ao
  // hullClear — resolveBoat que lança, state ausente/getter hostil
  // ou pose fora do domínio que o próprio passo produz (coord no
  // teto SSOT, speed -2..9, y/pitch/roll sãos) derrubava o update
  // ou publicava barco NaN/1e308 no snapshot/uniforme. Sem prova
  // de casco livre no destino, encosta na pose anterior com speed
  // zerada (mesma régua do destino além do teto no stepBoat);
  // estado válido entra fotografado campo a campo, só os 7 campos
  // do barco vivo — extra hostil não se perpetua no estado.
  const resolverColisaoBarco=(prev,next)=>{
    const encostado={...prev,speed:0};
    let resolve=null;
    try{resolve=boatCollision?.resolveBoat;}catch{resolve=null;}
    if(typeof resolve!=='function')return encostado;
    let estado=null;
    try{estado=resolve.call(boatCollision,prev,next)?.state;}
    catch{return encostado;}
    if(!estado||typeof estado!=='object')return encostado;
    const foto={};
    for(const campo of ['x','z','heading','speed','y','pitch','roll']){
      try{foto[campo]=estado[campo];}catch{foto[campo]=undefined;}
    }
    const coordOk=(v)=>Number.isFinite(v)&&Math.abs(v)<=COORD_MAX_M;
    if(!coordOk(foto.x)||!coordOk(foto.z)
      ||!Number.isFinite(foto.heading)
      ||!Number.isFinite(foto.speed)||foto.speed<-2||foto.speed>9
      ||!coordOk(foto.y)
      ||!Number.isFinite(foto.pitch)||Math.abs(foto.pitch)>Math.PI
      ||!Number.isFinite(foto.roll)||Math.abs(foto.roll)>Math.PI)
      return encostado;
    return {...foto,heading:normalizarRumo(foto.heading)};
  };
  // C5: guarda injetada pelo dono (menu/pausa/ajuda/veículo/overview),
  // mesmo padrão fail-closed do veículo: sem injeção, F/R/teclas de
  // barco não agem. definirPodeInteragir permite injetar pós-criação.
  let podeInteragirFn=typeof podeInteragir==='function'?podeInteragir:null;
  const interacaoPermitida=()=>{try{return podeInteragirFn?podeInteragirFn()===true:false;}catch{return false;}};
  const definirPodeInteragir=(fn)=>{if(disposed)return false;podeInteragirFn=typeof fn==='function'?fn:null;if(!interacaoPermitida())keys.clear();return interacaoPermitida();};
  const aoTeclaBaixo=(e)=>{
    if(disposed||!interacaoPermitida())return;
    // Mesma fronteira de teclado do jogador/veículo (SSOT
    // dialogoFoco): atalho com Ctrl/Meta/Alt é do navegador/SO, não
    // comando — Ctrl+F (buscar na página) embarcava/desembarcava e
    // Ctrl+R saía do barco; campo editável retém a tecla e botão do
    // HUD focado retém Space/Enter (ativação nativa, sem subir o
    // nado junto). Campo ilegível não derruba o handler global nem
    // inventa comando, flag coagida ('false' truthy) não bloqueia a
    // tecla sã, modificador/alvo ilegível bloqueia fail-closed e
    // repeat ilegível não prova primeiro aperto do F.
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
    keys.add(codigo);
    if(codigo==='KeyR')aboard=false; // saída de emergência: reset não volta ao barco
    const repeat=codigo==='KeyF'?campoEvento(e,'repeat'):null;
    if(codigo==='KeyF'&&player&&repeat!==CAMPO_ILEGIVEL&&repeat!==true){const [x,,z]=player.feet;
      if(aboard){const spot=pontoDesembarque();
        if(!spot){embarkBlock='desembarque-sem-ponto-valido';}
        else{aboard=false;embarkBlock=null;
          player.physics.body.setTranslation({x:spot.x,y:spot.y,z:spot.z},true);
          player.physics.body.setNextKinematicTranslation({x:spot.x,y:spot.y,z:spot.z});
          player.velocityY=0;}}
      else{const chk=embarkCheck(x,z,boat,{isWaterAt});
        if(chk.canEmbark){aboard=true;embarkBlock=null;}
        else embarkBlock=chk.blockedByLand?'embarque-bloqueado-por-terra':'embarque-longe-do-barco';}}
  };
  const aoTeclaCima=(e)=>{
    if(disposed)return;
    const codigo=campoEvento(e,'code');
    // Soltura ilegível limpa tudo: W preso aceleraria o barco p/ sempre.
    if(typeof codigo==='string')keys.delete(codigo);
    else keys.clear();
  };
  const aoBlur=()=>keys.clear(); // tecla presa não fica no barco p/ sempre
  // Registro pela mesma régua: ouvinte global/documento hostil ou
  // quebrado vale sem aquele ouvinte declarado, não derruba a
  // criação; documento capturado p/ remover do mesmo alvo. Trocar
  // de aba não dispara blur e o keyup solto fora nunca chega: sem
  // limpar na visibilidade (como jogador/veículo), voltar p/ a aba
  // encontrava o W preso e o barco acelerava sozinho.
  const documentoBruto=campoEvento(globalThis,'document');
  const documentoOuvinte=documentoBruto
    &&(typeof documentoBruto==='object'
      ||typeof documentoBruto==='function')?documentoBruto:null;
  ligarOuvinte(globalThis,'keydown',aoTeclaBaixo);
  ligarOuvinte(globalThis,'keyup',aoTeclaCima);
  ligarOuvinte(globalThis,'blur',aoBlur);
  ligarOuvinte(documentoOuvinte,'visibilitychange',aoBlur);
  // C5: dispose completo — listeners, rAF adaptativo, cena, GPU,
  // reflexo/partículas/raios/áudio e registro de caústicas/espuma.
  const dispose=()=>{
    if(disposed)return false;
    disposed=true;
    adaptiveEnabled=false;adaptiveMotivo='descartado';
    desligarOuvinte(globalThis,'keydown',aoTeclaBaixo);
    desligarOuvinte(globalThis,'keyup',aoTeclaCima);
    desligarOuvinte(globalThis,'blur',aoBlur);
    desligarOuvinte(documentoOuvinte,'visibilitychange',aoBlur);
    keys.clear();
    if(adaptiveRafId!==null&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(adaptiveRafId);
    adaptiveRafId=null;
    removerUnlock?.(); removerUnlock=null;
    for(const id of [...bottomSectors.keys(),...foamSectors.keys()])unregisterSector({id});
    caustics.unregister(hull.material);
    for(const m of causticsMaterials)caustics.unregister(m);
    reflection.dispose?.();
    particulas.dispose?.();
    raiosLente.dispose?.();
    audio.dispose?.();
    scene.remove(mesh); scene.remove(boatMesh);
    scene.remove(particulas.object); scene.remove(raiosLente.object);
    mesh.geometry?.dispose?.(); mesh.material?.dispose?.();
    coastTexture?.dispose?.();
    hull.geometry?.dispose?.(); hull.material?.dispose?.();
    return true;
  };
  // Reflexo planar: o update roda por substep de física; com frame lento
  // (até 15 substeps) o passe saía ~4x por frame exibido (medido: 3,75).
  // Agora sai no máximo 1x por tarefa do loop, com o dt acumulado: a 60 FPS
  // (1 substep/frame) o comportamento é idêntico ao anterior.
  let reflexoDt=0,reflexoNesteFrame=false;
  const atualizarReflexo=(opts)=>{reflexoDt+=opts.dt||0;if(reflexoNesteFrame)return;reflexoNesteFrame=true;queueMicrotask(()=>{reflexoNesteFrame=false;});reflection.update(0,{...opts,dt:reflexoDt});reflexoDt=0;};
  function update(dt) {
    // Dispose terminal + dt provado: update tardio (HMR/loop velho)
    // seguia avançando tempo, escrevendo uniforme em material
    // descartado e transladando o corpo do nadador; dt NaN envenenava
    // `time` p/ sempre (uTime/ondas/wake NaN, sem recuperação).
    // No-op com snapshot do estado vigente, sem mutação.
    if(disposed||!Number.isFinite(dt)||dt<=0)
      return {mode,aboard,boat:{...boat},time,underwater,fogBlend,current:{...current},embark:embarkSnapshot(),caustics:causticsSnapshot(),foam:foamSnapshot(),reflection:reflection.snapshot,wake:wakeSnapshotPublico(),submerso:submersoSnapshot(),audio:audioSnapshot()};
    // Teto de passo igual ao stepBoat/main (0,25 s): dt finito gigante
    // (engasgo/chamador errado) punha time/uTime em 1e308 — Infinity
    // no float32 do shader e tempo congelado p/ sempre (somar 1/60
    // não move 1e308), com o barco já capado incoerente com as ondas.
    dt=Math.min(dt,0.25);
    if(!timeFrozen) time+=dt; mesh.material.uniforms.uTime.value=time;
    {const prevBoat=boat;boat=stepBoat(boat,aboard?{throttle:(keys.has('KeyW')?1:0)-(keys.has('KeyS')?1:0),rudder:(keys.has('KeyA')?1:0)-(keys.has('KeyD')?1:0)}:{},dt,(x,z,t)=>sampleWaterHeight(x,z,t,waterLevel),time);
    // Deriva entra ANTES do resolve: corrente não empurra o casco para
    // dentro de terra/estrutura sem revalidação.
    if(currentsDoc){const bc=sampleCurrent(currentsDoc,boat.x,boat.z,time);const bd=driftForMode('boat',bc,dt);boat={...boat,x:boat.x+bd.dx,z:boat.z+bd.dz};}
    // Costa autoral: casco contra terra/estruturas do dado (encosta, não atravessa).
    if(boatCollision)boat=resolverColisaoBarco(prevBoat,boat);}
    boatMesh.position.set(boat.x,boat.y,boat.z); boatMesh.rotation.set(boat.pitch,boat.heading,boat.roll);
    atualizarWake();
    if(!player){const camY=camera?.position?.y;if(Number.isFinite(camY))atualizarSubmerso(camY,sampleWaterHeight(camera.position.x,camera.position.z,time,waterLevel),dt,true);const ceuAtual=aplicarSolCeu();caustics.update({time,sunElevationDeg:ceuAtual.elevacaoDeg,direcaoSol:ceuAtual.direcaoSol,nivelMareM:atualizarCorrentesVisuais().nivelM});foam.update({time,sunElevationDeg:ceuAtual.elevacaoDeg});
      atualizarReflexo({dt,cameraY:camera?.position?.y,underwaterBlend:fogBlend,viewCos:reflectionViewCos()});
      return {mode,aboard,boat,time,underwater,fogBlend,current:{...current},embark:embarkSnapshot(),caustics:causticsSnapshot(),foam:foamSnapshot(),reflection:reflection.snapshot,wake:wakeSnapshotPublico(),submerso:submersoSnapshot(),audio:audioSnapshot()};} // C14: mix so pelo HUD (main chama updateAudio 1x/frame)
    const [x,feetY,z]=player.feet, surfaceY=sampleWaterHeight(x,z,time,waterLevel); heightAtPlayer=surfaceY;
    const overWater=isWaterAt(x,z);
    // Câmera submersa: olho cruzou a superfície sobre água -> fog/background
    // migram p/ submerso (histerese+blend); emergir restaura o fog do main.js.
    const eyeY=camera?.position?.y ?? feetY+1.72;
    atualizarSubmerso(eyeY,surfaceY,dt,overWater);
    const ceuAtual=aplicarSolCeu();
    caustics.update({time,sunElevationDeg:ceuAtual.elevacaoDeg,direcaoSol:ceuAtual.direcaoSol,underwaterBlend:fogBlend,nivelMareM:atualizarCorrentesVisuais().nivelM});
    foam.update({time,sunElevationDeg:ceuAtual.elevacaoDeg,underwaterBlend:fogBlend});
    atualizarReflexo({dt,cameraY:eyeY,underwaterBlend:fogBlend,viewCos:reflectionViewCos()});
    // Teto relativo à superfície: deck/passarela acima da água não é chão
    // do nadador (sem teto, nadar sob o píer virava A PÉ e caía p/ o fundo).
    // +0,75 mantém a rampa de saída detectável p/ a transição nado→pé.
    mode=aboard?'BARCO':classifyPlayer({feetY,groundY:sampleGameplayGround(x,z,surfaceY+0.75),surfaceY,overWater,diveKey:keys.has('KeyQ')});
    player.mode=mode;
    // Splash de entrada (anel procedural no shader da água) e braçada
    // periódica nadando na superfície; mergulho não splasha.
    if(!timeFrozen&&!aboard){
      if((mode==='NADANDO'||mode==='MERGULHO')&&modoAnterior!=='NADANDO'&&modoAnterior!=='MERGULHO'){
        registrarSplashWake(wakeEstado,x,z,time,1); splashBracadaEm=time;
      }else if(mode==='NADANDO'&&time-splashBracadaEm>=1.4){
        registrarSplashWake(wakeEstado,x,z,time,.35); splashBracadaEm=time;
      }
    }
    modoAnterior=mode;
    current=currentsDoc?sampleCurrent(currentsDoc,aboard?boat.x:x,aboard?boat.z:z,time):{vx:0,vz:0,speed:0};
    const drift=driftForMode(aboard?'boat':mode==='NADANDO'?'swim':mode==='MERGULHO'?'dive':'foot',current,dt);
    if(aboard){player.physics.body.setNextKinematicTranslation({x:boat.x,y:boat.y+1.35,z:boat.z});}
    else if(mode!=='A PÉ'){
      // Nado/mergulho: corpo cinemático segue alvo de flutuação; UrbanPlayer
      // continua dono de WASD/câmera. Q desce, E/Espaço sobe.
      // nextTranslation = movimento WASD já resolvido pelo controller neste passo;
      // translation() descartava o deslocamento horizontal do nado (teste da costa).
      const p=player.physics.body.nextTranslation?.()??player.physics.body.translation();
      const target=swimTargetY(surfaceY,mode)+.82+(keys.has('KeyQ')?-1.2:0)+((keys.has('KeyE')||keys.has('Space'))?.8:0);
      player.physics.body.setNextKinematicTranslation({x:p.x+drift.dx,y:p.y+(target-p.y)*Math.min(1,dt*4),z:p.z+drift.dz});
      player.velocityY=0;
    }
    atualizarWake(); // splash deste frame entra já
    return {mode,aboard,boat:{...boat},surfaceY,heightAtPlayer,time,underwater,fogBlend,current:{...current},embark:embarkSnapshot(),caustics:causticsSnapshot(),foam:foamSnapshot(),reflection:reflection.snapshot,wake:wakeSnapshotPublico(),submerso:submersoSnapshot(),audio:audioSnapshot()}; // C14: idem, sem duplicar por substep
  }
  return {mesh,boatMesh,update,sampleWaterHeight:(x,z,t=time)=>sampleWaterHeight(x,z,t,waterLevel),get mode(){return mode},get aboard(){return aboard},get underwater(){return underwater},get fogBlend(){return fogBlend},get heightAtPlayer(){return heightAtPlayer},get current(){return {...current}},get caustics(){return causticsSnapshot()},get foam(){return foamSnapshot()},get reflection(){return {...reflection.snapshot,adaptive:adaptiveSnapshot()}},get reflectionAdaptive(){return adaptiveSnapshot()},sampleReflectionFps,setReflectionAdaptive,setTimeFrozen,
    setWaterPalette:(opts)=>disposed?false:setWaterPalette(mesh,opts),
    // Forças por tier dos efeitos Reddit 1/3/4 (SSOT TIERS_CEU):
    // integrador chama junto do aplicarTierCeu, manual/adaptativo.
    // Transacional como o setter da água: causticasRaso é
    // fotografado e validado ANTES de aplicar — inválido/hostil
    // recusa o tier inteiro sem tocar uniforme nem força vigente
    // (antes a água aplicava, o retorno dizia true com a caústica
    // velha, e getter hostil lançava já com a água trocada).
    definirQualidadeEfeitos:(tier)=>{
      if(disposed)return false;
      let causticasRaso;
      try{causticasRaso=tier&&typeof tier==='object'?tier.causticasRaso:undefined;}
      catch{return false;}
      if(causticasRaso!==undefined&&(typeof causticasRaso!=='number'
        ||!Number.isFinite(causticasRaso)||causticasRaso<0||causticasRaso>1))return false;
      const ok=setQualidadeEfeitosAgua(mesh,tier);
      if(ok&&causticasRaso!==undefined)caustics.definirForcaTier(causticasRaso);
      return ok;
    },
    // Fotografia, nunca o snapshot vivo (mesma régua do
    // aplicarTierCeu/current/boatSpawn): mutar o retorno não
    // declara força fora da tabela nem approved:true por cima
    // do uniforme do tier aplicado.
    get qualidadeEfeitos(){const q=mesh.userData.qualidadeEfeitos;return q&&typeof q==='object'?{...q}:null},
    get waterPalette(){return {fresnelCap:mesh.material.uniforms.uFresnelCap.value,
      reflectTint:[mesh.material.uniforms.uReflectTint.value.x,
        mesh.material.uniforms.uReflectTint.value.y,
        mesh.material.uniforms.uReflectTint.value.z]}},get timeFrozen(){return {frozen:timeFrozen,time}},setReflectionResolution:px=>{if(disposed)return false;const ok=reflection.setResolution?.(px)??false;if(ok&&adaptiveEnabled){adaptiveEnabled=false;adaptiveMotivo='trava-manual-resolucao';}return ok;},get audio(){return audioSnapshot()},get coastline(){return coastline.snapshot},get margin(){return margin.snapshot},get shore(){return {source:mesh.userData.shoreSource,segments:mesh.userData.shoreSegments,minDistM:mesh.userData.shoreMinDistM,campoCosta:mesh.userData.campoCosta}},get wake(){return wakeSnapshotPublico()},get correntesVisuais(){return {...mesh.userData.correntesVisuais,correnteAssada:coastField?.hasCurrent===true,zonaMare:mareVisual.zonaId}},get submerso(){return submersoSnapshot()},get boatSpawn(){return {...boatSpawnInfo}},get embark(){return embarkSnapshot()},resetAboard:()=>{if(!disposed){aboard=false;embarkBlock=null;}},
    // Save/restore aquatico: estadoParaSave e a fonte do contexto+
    // pose do barco p/ o autosave; restaurarContexto so posiciona
    // com prova (planejarRestoreAgua), senao fallback sem mutar nada.
    estadoParaSave:()=>({contexto:contextoSaveAgua({aboard,mode}),
      barcoPosicao:aboard?[boat.x,boat.y,boat.z]:null,
      barcoHeadingRad:aboard?boat.heading:null}),
    restaurarContexto:(save)=>{
      // Save fotografado campo a campo, uma leitura por campo: os
      // núcleos já protegem a fronteira deles, mas a casca lia
      // contexto/posicao/índices/heading crus antes — getter hostil
      // no save derrubava o restore com o erro cru em vez do
      // fallback a pé declarado, e mutante provava um destino e
      // planejava outro. Ilegível vale ausente; contexto fora de
      // agua/barco não ecoa cru (gigante idem) nem após dispose.
      const ler=(obj,chave)=>{try{return obj?.[chave];}catch{return undefined;}};
      const contexto=ler(save,'contexto');
      const contextoEco=contexto==='agua'||contexto==='barco'?contexto:null;
      // Dispose terminal: restore tardio teleportava o jogador e
      // religava modo/barco de um runtime já removido da cena.
      if(disposed)return {ok:false,contexto:contextoEco,motivo:'runtime-descartado',contextoRestaurado:'ape-fallback'};
      const posicao=ler(save,'posicao');
      const barcoPosicao=ler(save,'barcoPosicao');
      const barcoHeadingRad=ler(save,'barcoHeadingRad');
      const destino=contexto==='barco'?barcoPosicao:posicao;
      // Destino fotografado na mesma precedência do núcleo
      // ({x,z} vence índice): fundo/barco/prova leem o mesmo fato.
      const destinoFoto=destino?{x:ler(destino,'x')??ler(destino,0),
        z:ler(destino,'z')??ler(destino,2)}:null;
      const prova=destinoFoto?classificarDestinoRestoreAgua({posicao:destinoFoto,contexto,isWaterAt,
        groundY:sampleGameplayGround(destinoFoto.x,destinoFoto.z,waterLevel),waterLevel,
        barco:contexto==='barco'?{x:destinoFoto.x,z:destinoFoto.z,heading:barcoHeadingRad||0}:boat,
        hullClear:boatCollision?(bx,bz,h)=>boatCollision.hullClear(bx,bz,h):null}):null;
      const plano=planejarRestoreAgua({contexto,posicao,barcoPosicao,barcoHeadingRad},prova);
      if(!plano.ok||!player)return {...plano,ok:false,motivo:plano.ok?'sem-jogador':plano.motivo,contextoRestaurado:'ape-fallback'};
      if(plano.contexto==='barco'){boat={...boat,...plano.barco,pitch:0,roll:0};aboard=true;embarkBlock=null;
        boatMesh.position.set(boat.x,boat.y,boat.z);boatMesh.rotation.set(0,boat.heading,0);}
      else aboard=false;
      mode=plano.modo;player.mode=mode;
      const [jx,jy,jz]=plano.jogadorPosicao;
      player.physics.body.setTranslation({x:jx,y:jy+.82,z:jz},true);
      player.physics.body.setNextKinematicTranslation({x:jx,y:jy+.82,z:jz});
      player.velocityY=0;player.keys?.clear?.();
      return plano;},
    // Prova p/ opt-out condicional do restore (cidade dispensável só
    // com destino água/barco provado aqui: isWaterAt + fundo medido +
    // casco livre). barcoDestino = pose salva; padrão = barco atual.
    classificarDestinoRestore:(posicao,contexto,barcoDestino=null)=>{
      // Mesma fotografia protegida do restaurarContexto: posição
      // com getter hostil em x/índice lançava aqui antes de o
      // núcleo reprovar nomeado; fundo e prova leem a mesma foto.
      const ler=(obj,chave)=>{try{return obj?.[chave];}catch{return undefined;}};
      const foto={x:ler(posicao,'x')??ler(posicao,0),
        z:ler(posicao,'z')??ler(posicao,2)};
      return classificarDestinoRestoreAgua({
        posicao:foto,contexto,isWaterAt,
        groundY:sampleGameplayGround(foto.x,foto.z,waterLevel),
        waterLevel,barco:barcoDestino??boat,
        hullClear:boatCollision?(bx,bz,h)=>boatCollision.hullClear(bx,bz,h):null});},definirCeu:(fonte)=>{if(disposed){const e=resolverCeu();return {clima:e.clima,elevacaoDeg:e.elevacaoDeg,direcaoSol:[...e.direcaoSol]};}ceuFonte=fonte;chaveSolCeu=null;const e=aplicarSolCeu();return {clima:e.clima,elevacaoDeg:e.elevacaoDeg,direcaoSol:[...e.direcaoSol]};},get ceu(){const e=resolverCeu();return {clima:e.clima,elevacaoDeg:e.elevacaoDeg,azimuteDeg:e.azimuteDeg,direcaoSol:[...e.direcaoSol],fonte:ceuFonte?'injetado':'ceu-core-padrao'};},setAudioMuted:v=>audio.setMuted(v),updateAudio,unlockAudio:()=>audio.unlock(),suspenderAudio:()=>audio.suspender(),retomarAudio:()=>audio.retomar(),registerSector,unregisterSector,definirPodeInteragir,dispose,get disposed(){return disposed},get dados(){return dadosSnapshot()}};
}
