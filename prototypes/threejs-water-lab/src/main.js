import * as THREE from 'three';
import {PointerLockControls} from 'three/addons/controls/PointerLockControls.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {loadRuntimeManifest} from './runtime/assets.js';
import {loadOfficialCity} from './officialCity.js';
import {loadGroundSurface} from './groundSurface.js';
import {configureGroundSurface,sampleRoadHeight} from './terrain.js';
import {UrbanSimulation} from './simulation/urban.js';
import {carregarGrafoPedonalReal,prepararFontePedonal} from './simulation/pedestrianSource.js';
import {createUrbanPhysics} from './physics/urbanWorld.js';
import {UrbanPlayer} from './urbanPlayer.js';
import {createUrbanView} from './render/urbanView.js';
import {createWaterRuntime} from './agua-nado-barco-runtime.js';
import {createPerfTracker} from './perfSnapshot.js';
import {createRenderInfoTracker} from './renderInfo.mjs';
import {createDrivableVehicle} from './veiculoDirigivel.js';
import {carregarRoadNetwork,gerarRotasIa,gerarViagensIa,planejarProximaViagemIa} from './roadNetwork.js';
import {carregarSignalNodes} from './simulation/signalNodes.js';
import {aplicarHudRuntime} from './hudRuntime.js';
import {criarMinimapaCorredor} from './minimapaCorredor.js';
import {criarBussolaMarcos} from './bussolaMarcos.js';
import {criarObjetivoTutorial} from './objetivoTutorial.js';
import {carregarMarcos,resumoMarcos} from './marcosReais.js';
import {carregarUrbanSliceRelease} from './urbanSliceRelease.js';
import {carregarRedeCalcada,prepararFonteCalcada} from './simulation/sidewalkSource.js';
import {carregarCrossingGeometry,criarMeshesCrossing,resumoCrossingGeometry} from './crossingGeometry.js';
import {carregarCurbAuthoring,aplicarCurbCollision,criarMeshesCurb} from './curbCollision.js';
import {carregarAuthoredStreets,aplicarAuthoredStreets,criarObjetoAuthoredStreets,recortarCenaSobAutoral,amostradorPista,amostradorMalhas,camadasFisicas} from './authoredStreets.js';
import {createBootScreen} from './bootScreen.js';
import {createHelpScreen} from './helpScreen.js';
import {createPauseMenu,defaultSettings} from './pauseMenu.js';
import {createAdaptiveQuality} from './qualidadeAdaptativa.js';
import './styles.css';

const loading=document.querySelector('#loading');
// Tela de boot: etapas nomeadas + progresso ponderado + erro com dica
// e retry. Exposta desde ja para smoke ler etapa/erro mesmo se o boot
// morrer antes de __ALL_SAINTS__ existir.
// Timeout duro por etapa (sem progresso, aborta fetch travado).
// ?bootTimeoutMs= troca o prazo de todas as etapas p/ smoke forcado.
const bootTimeoutMs=Number(new URLSearchParams(location.search).get('bootTimeoutMs'));
const boot=createBootScreen(loading,{onRetry:()=>location.reload(),timeoutMs:bootTimeoutMs>0?bootTimeoutMs:null});
window.__ALL_SAINTS_BOOT__=boot;
try {
  const manifest=await boot.executar('manifest',()=>loadRuntimeManifest());
  // Urban slice da release: assets.urban_slice do runtime.json (url
  // versionada + sha256/bytes conferidos), mesma release dos setores.
  // Fallback declarado para /data/urban_slice.json no resumo/snapshot.
  const urbanSlice=await boot.executar('slice',()=>carregarUrbanSliceRelease(fetch.bind(window),{manifest}));
  const config=urbanSlice.config;
  const configSha256=urbanSlice.configSha256;
  const params=new URLSearchParams(location.search);
  // Ruas autorais do corredor Chile-Ajuda-Vassouras opt-in (?ruas=1):
  // malha candidata approved=false com gates do gerador; substitui a
  // fita road/curb/walkable e recorta o terreno antigo sob a cobertura.
  // Sem a flag ou com falha de carga/validacao, segue a rua antiga com
  // motivo declarado no snapshot — sem aprovar terrain_review.
  const ruasOptIn=params.get('ruas')==='1';
  // Ruas como dados: rede viaria gerada pelo pipeline, revalidada no runtime.
  // Falha e declarada no snapshot (loaded:false); spawn do veiculo cai para
  // a projecao na rota, sem posicao inventada e sem aprovar terrain_review.
  const [roadNetwork,signalGate,marcosReais,ruasAutorais]=await boot.executar('redes',async()=>{
    const rede=await carregarRoadNetwork(fetch.bind(window));
  // Semaforo como dado: signal-nodes revalidado contra o slice vigente
  // (fases, endpoints e sha de proveniencia). Invalido/velho = fallback
  // declarado; valido com ped_phase_ok=false fecha a entrada pedonal.
    const gate=await carregarSignalNodes(fetch.bind(window),{config,configSha256});
    const marcos=await carregarMarcos(fetch.bind(window));
    const ruas=ruasOptIn?await carregarAuthoredStreets(fetch.bind(window)):{doc:null,resumo:{loaded:false,erro:null}};
    return [rede,gate,marcos,ruas];
  });
  // Rotas IA pelo grafo: tour de cada carro nasce de caminhoMaisCurto sobre a
  // rede validada; o loop do slice vira fixture (inicio/aproximacao/semaforo).
  // Rede ausente/invalida ou sem caminho = fallback declarado para os loops,
  // sem aprovar terrain_review.
  const rotasIa=roadNetwork.resumo.loaded?gerarRotasIa(roadNetwork.rede,{ordem:config.routes.map(r=>r.id)}):{rotas:[],resumo:{fonte:'fallback-loops-slice',rotas:[],erro:roadNetwork.resumo.erro??'rede nao carregada'}};
  const configSimulacao=rotasIa.rotas.length?{...config,routes:rotasIa.rotas}:config;
  const carMetadata=await boot.executar('veiculo-meta',async()=>(await fetch('/assets/vehicles/car-v14.json')).json());
  let scene,camera,renderer;
  await boot.executar('renderer',()=>{
    scene=new THREE.Scene();scene.background=new THREE.Color(0xbdd5e0);scene.fog=new THREE.Fog(0xbdd5e0,170,650);
    camera=new THREE.PerspectiveCamera(68,innerWidth/innerHeight,.08,1100);
    renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
    renderer.setPixelRatio(Math.min(devicePixelRatio,manifest.settings.render.max_pixel_ratio));renderer.setSize(innerWidth,innerHeight);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled=false;document.querySelector('#app').appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xd6ebff,0x726954,2.5));const sun=new THREE.DirectionalLight(0xfff0d5,2.8);sun.position.set(-80,200,-100);scene.add(sun);
  });
  const groundSurface=await boot.executar('chao',()=>loadGroundSurface());configureGroundSurface(groundSurface);
  // Cidade: progresso por setor renova o prazo; setor travado sem
  // nenhum progresso estoura o timeout e aborta os fetches em voo.
  const city=await boot.executar('cidade',()=>loadOfficialCity({onProgress:p=>boot.progressoCidade(p.loaded,p.total)}));scene.add(city.object);
  const ruasDoc=ruasAutorais?.doc??null;
  let ruasObjeto=null,recorteRuas=[];
  const recortarSetorRuas=(entry,setorScene)=>{if(setorScene.userData.__ruasRecortado)return;setorScene.userData.__ruasRecortado=true;recorteRuas.push(...recortarCenaSobAutoral(setorScene,ruasDoc));};
  if(ruasDoc){
    recorteRuas=recortarCenaSobAutoral(city.object,ruasDoc);
    ruasObjeto=criarObjetoAuthoredStreets(ruasDoc);scene.add(ruasObjeto);
    city.controller.setSectorHooks({onLoaded:recortarSetorRuas});
  }
  let ruasResumo={enabled:ruasOptIn,optIn:ruasOptIn,loaded:Boolean(ruasDoc),erro:ruasAutorais?.resumo?.erro??null,approved:false,status:ruasDoc?.status??null,id:ruasDoc?.id??null,stats:ruasDoc?.stats??null,drawGroups:ruasObjeto?.userData?.stats?.drawGroups??0,triangulosVisuais:ruasObjeto?.userData?.stats?.triangles??0,recorteCidade:recorteRuas};
  // Água experimental opt-in (?water=1): evita duplicar a superfície oficial
  // e o custo da malha no slice urbano até a validação visual no waterfront.
  const waterEnabled=params.get('water')==='1';
  // Som ambiente da água opt-in (?water=1&audio=1): procedural, só
  // nasce após gesto do usuário; sem a flag, runtime segue mudo.
  const audioEnabled=waterEnabled&&params.get('audio')==='1';
  let water=null,waterRuntime=null;
  const terrainReview=config.status==='terrain_review';
  // Gate de tráfego: em terrain_review o tráfego só liga opt-in (?traffic=1),
  // para prova/smoke, sem fingir que o terreno foi aprovado. Fora de revisão, liga normal.
  const trafficOptIn=params.get('traffic')==='1';
  const trafficEnabled=!terrainReview||trafficOptIn;
  // Viagem origem->destino da IA opt-in (?viagem=1): carro nasce numa origem,
  // freia no destino, espera e a proxima viagem nasce do destino pelo grafo.
  // Sem a flag (ou rede invalida) segue o tour derivado; fallback declarado
  // no snapshot, sem aprovar terrain_review.
  const viagemOptIn=params.get('viagem')==='1';
  const viagensIa=viagemOptIn&&roadNetwork.resumo.loaded?gerarViagensIa(roadNetwork.rede,{quantidade:8}):{viagens:[],resumo:{fonte:viagemOptIn?'fallback-tours':'desligada',viagens:[],erro:viagemOptIn?(roadNetwork.resumo.erro??'rede nao carregada'):null}};
  const configViagem=viagensIa.viagens.length?{...configSimulacao,viagens:viagensIa.viagens,planejarProximaViagem:({carId,origem,sequencia})=>planejarProximaViagemIa(roadNetwork.rede,{carId,origem,sequencia})}:configSimulacao;
  // NPC no grafo real drapeado, opt-in (?npc=real): consome
  // /world/pedestrian-runtime.json (candidato, approved=false). Sem a flag
  // ou com falha de carga/validação, cai para o grafo do slice com motivo
  // declarado no snapshot — nada aprovado por inércia.
  const npcRealEnabled=params.get('npc')==='real';
  // NPC na rede de calcada opt-in (?npc=calcada): paradas ligadas por
  // travessias declaradas candidatas (approved=false). Chile espera o
  // sinal ped; as sem sinal esperam observacao + trafego livre no
  // meio-fio. Sem a flag ou com falha, slice/real seguem como antes.
  const npcCalcadaEnabled=params.get('npc')==='calcada';
  const [grafoPedonalReal,redeCalcada]=await boot.executar('npc',async()=>[
    npcRealEnabled?await carregarGrafoPedonalReal(fetch.bind(window)):null,
    npcCalcadaEnabled?await carregarRedeCalcada(fetch.bind(window)):null,
  ]);
  const fontePedonal=npcCalcadaEnabled
    ?prepararFonteCalcada({doc:redeCalcada?.doc??null,config})
    :prepararFontePedonal({real:grafoPedonalReal?.doc??null,config});
  const simulation=await boot.executar('simulacao',()=>new UrbanSimulation(configViagem,carMetadata.dimensions_m[2],fontePedonal,signalGate));
  // Colisao do meio-fio autoral opt-in (?curbs=1): laje/rampa viram chao,
  // face curb vira camada lateral, visual declarado acompanha. Autoria
  // candidata (approved=false, fora do .blend ainda); sem a flag ou com
  // falha de carga, fisica/jogador seguem no config do slice e o
  // snapshot declara o motivo — sem degrau invisivel nem aprovacao.
  const curbsOptIn=params.get('curbs')==='1'&&!ruasDoc;
  let configColisao=config,curbCollision=null;
  if(ruasDoc){
    const aplicadoRuas=aplicarAuthoredStreets(config,ruasDoc);
    configColisao=aplicadoRuas.config;
    const chaoSpawn=amostradorMalhas(camadasFisicas(ruasDoc).ground)(config.spawn[0],config.spawn[2]);
    const spawnYAjustado=chaoSpawn!==null&&Math.abs(chaoSpawn-config.spawn[1])<3?chaoSpawn:config.spawn[1];
    configColisao={...configColisao,spawn:[config.spawn[0],spawnYAjustado,config.spawn[2]]};
    ruasResumo={...ruasResumo,relatorio:aplicadoRuas.relatorio,spawnYAntes:config.spawn[1],spawnYDepois:spawnYAjustado,chaoAutoralNoSpawn:chaoSpawn};
  }
  let curbsResumo={enabled:curbsOptIn,optIn:curbsOptIn,loaded:false,erro:null};
  if(curbsOptIn){
    try{
      const docCurbs=await carregarCurbAuthoring(fetch.bind(window));
      const aplicado=aplicarCurbCollision(config,docCurbs);
      configColisao=aplicado.config;
      curbCollision=criarMeshesCurb(THREE,docCurbs);
      curbsResumo={enabled:true,optIn:true,erro:null,renderizadas:curbCollision.renderizadas,...aplicado.resumo};
    }catch(e){curbsResumo={enabled:true,optIn:true,loaded:false,erro:String(e?.message??e)};}
  }
  let physics,controls,player;
  await boot.executar('fisica-jogador',async()=>{
    physics=await createUrbanPhysics(configColisao,carMetadata.dimensions_m);
    controls=new PointerLockControls(camera,renderer.domElement);
    player=new UrbanPlayer(camera,controls,physics,configColisao);
  });
  if(curbCollision)scene.add(curbCollision.grupo);
  const view=await boot.executar('vista',()=>trafficEnabled?createUrbanView(scene,simulation,config):{update(){}});
  // Minimapa do corredor: geometria do dado carregado (rede viaria
  // valida ou rotas do slice), jogador com rumo da camera, M alterna.
  // Titulo declara o slice real; marco sem coordenada no dado nao entra.
  const minimapa=criarMinimapaCorredor(document.querySelector('#minimapa-corredor'),{config,rede:roadNetwork.resumo.loaded?roadNetwork.rede:null,marcosDoc:marcosReais});
  // Bussola de marcos: mesmos marcos reais do minimapa (sem marco
  // inventado), rumo da camera, B alterna, mostrarHud liga junto.
  const bussola=criarBussolaMarcos(document.querySelector('#bussola-marcos'),{corredor:minimapa.corredor});
  // Objetivo/tutorial: ida e volta so com marcos reais do dado
  // (Inicio/Juncao/Sinal), O alterna, mostrarHud liga junto.
  const objetivo=criarObjetivoTutorial(document.querySelector('#objetivo-tutorial'),{corredor:minimapa.corredor});
  let minimapaTimer=0;const direcaoCamera=new THREE.Vector3();
  // Zebra/rampas drapadas (?crossings=1 ou junto de ?npc=calcada):
  // zebra vira decalque na grade drapada; rampa sem meio-fio medido e
  // omitida com motivo no snapshot, sem lombada inventada. Falha de
  // carga e declarada, nao derruba o boot nem aprova terrain_review.
  const crossingsOptIn=params.get('crossings')==='1';
  const crossingsEnabled=(crossingsOptIn||npcCalcadaEnabled)&&!ruasDoc;
  let crossingGeometry=null,crossingsResumo={enabled:crossingsEnabled,optIn:crossingsOptIn,loaded:false,renderizadas:0,erro:null};
  if(crossingsEnabled){
    try{
      const docCrossings=await carregarCrossingGeometry(fetch.bind(window));
      crossingGeometry=criarMeshesCrossing(THREE,docCrossings);
      scene.add(crossingGeometry.grupo);
      crossingsResumo={enabled:true,optIn:crossingsOptIn,loaded:true,renderizadas:crossingGeometry.renderizadas,erro:null,...resumoCrossingGeometry(docCrossings)};
    }catch(e){crossingsResumo={enabled:true,optIn:crossingsOptIn,loaded:false,renderizadas:0,erro:String(e?.message??e)};}
  }
  if(waterEnabled){waterRuntime=await boot.executar('agua',()=>createWaterRuntime(scene,{player,world:manifest.settings.world,camera,renderer,audioEnabled}));water=waterRuntime.mesh;
    // Causticas no fundo real: hook do loader de setores (replay inclui o
    // ground-core residente ja carregado); unload desregistra o setor.
    const hooksAnteriores=city.controller.sectorHooks;
    city.controller.setSectorHooks({onLoaded:(entry,sectorScene)=>{hooksAnteriores?.onLoaded?.(entry,sectorScene);waterRuntime.registerSector(entry,sectorScene);},onUnloaded:entry=>{hooksAnteriores?.onUnloaded?.(entry);waterRuntime.unregisterSector(entry);}});}
  // Veículo dirigível experimental opt-in (?vehicle=1): spawn derivado da rota
  // Chile, chão só onde há superfície suportada; sem fingir gate do terreno.
  const vehicleEnabled=params.get('vehicle')==='1';
  const pistaAutoral=ruasDoc?amostradorPista(ruasDoc):null;
  const vehicle=vehicleEnabled?createDrivableVehicle(scene,{config:configColisao,simulation,player,camera,controls,dimensions:carMetadata.dimensions_m,trafficEnabled,roadNetwork,sampleGround:pistaAutoral?(x,z)=>pistaAutoral(x,z):(x,z)=>player.supported(x,z)?sampleRoadHeight(x,z):null}):null;
  const orbit=new OrbitControls(camera,renderer.domElement);orbit.enabled=false;orbit.enableDamping=true;orbit.minDistance=15;orbit.maxDistance=220;
  let overview=false,paused=false,accumulator=0,last=performance.now(),lastRender=0,frames=0,frameSeconds=0,fps=0,streamTimer=0;const perf=createPerfTracker();const renderInfo=createRenderInfoTracker();
  // Tela de ajuda/controles (H ou botao Ajuda): lista as teclas reais e
  // os modos opt-in ligados nesta sessao; aberta, pausa o jogo e solta
  // o mouse para ler/fechar. Snapshot expoe help {open,modes} p/ smoke.
  let helpOpen=false,pauseOpen=false,wasLockedBeforePause=false;
  // Configuracoes do menu de pausa aplicadas de verdade: teto de
  // pixelRatio por qualidade, teto de FPS do animate, FOV da camera,
  // sensibilidade do PointerLockControls, mudo do som da agua e
  // visibilidade do HUD de runtime. Persistidas no navegador.
  let maxFpsAtual=manifest.settings.render.max_fps;
  // Qualidade automatica: escala de pixelRatio sobre o teto do
  // manifesto, ajustada pelo FPS real (nucleo puro com histerese).
  // Manual (baixa/media/alta) continua fixa como antes.
  const qualidadeAdaptativa=createAdaptiveQuality({targetFps:manifest.settings.render.max_fps});
  const aplicarPixelRatio=escala=>{
    renderer.setPixelRatio(Math.max(.35,Math.min(devicePixelRatio,manifest.settings.render.max_pixel_ratio)*escala));
    renderer.setSize(innerWidth,innerHeight);
  };
  const aplicarConfiguracoes=s=>{
    qualidadeAdaptativa.setTargetFps(s.maxFps);
    if(s.qualidade==='automatica'){qualidadeAdaptativa.setEnabled(true);aplicarPixelRatio(qualidadeAdaptativa.escala());}
    else{qualidadeAdaptativa.setEnabled(false);
      const tetoPixel={baixa:.75,media:1,alta:manifest.settings.render.max_pixel_ratio}[s.qualidade]??manifest.settings.render.max_pixel_ratio;
      renderer.setPixelRatio(Math.min(devicePixelRatio,tetoPixel));renderer.setSize(innerWidth,innerHeight);}
    maxFpsAtual=s.maxFps;camera.fov=s.fov;camera.updateProjectionMatrix();
    controls.pointerSpeed=s.sensibilidade;waterRuntime?.setAudioMuted?.(s.mudo);
    document.querySelector('#runtime-hud').style.display=s.mostrarHud?'':'none';minimapa.setVisible(s.mostrarHud);bussola.setVisible(s.mostrarHud);objetivo.setVisible(s.mostrarHud);
  };
  // Menu de pausa criado ANTES da ajuda de proposito: o listener de
  // Esc dele roda primeiro e, com a ajuda aberta, nao alterna — um Esc
  // fecha so a ajuda, sem abrir/fechar a pausa no mesmo toque.
  let help;
  const pauseMenu=createPauseMenu(document.querySelector('#pause-menu'),{button:document.querySelector('#pause-btn'),defaults:defaultSettings({maxFps:manifest.settings.render.max_fps}),storage:(()=>{try{return localStorage;}catch{return null;}})(),audioLigado:audioEnabled,isBlocked:()=>helpOpen,onSettings:aplicarConfiguracoes,onRestart:()=>{overview=false;orbit.enabled=false;if(vehicle?.occupied)vehicle.reset();else player.reset();},onHelp:()=>help.open(),onToggle:open=>{pauseOpen=open;if(open){if(controls.isLocked)wasLockedBeforePause=true;controls.unlock();accumulator=0;last=performance.now();}else if(wasLockedBeforePause&&!overview&&!vehicle?.occupied){wasLockedBeforePause=false;controls.lock();}else wasLockedBeforePause=false;}});
  const helpScreen=createHelpScreen(document.querySelector('#help-screen'),{button:document.querySelector('#help-btn'),modes:{terrainReview,traffic:trafficEnabled,vehicle:vehicleEnabled,water:waterEnabled,audio:audioEnabled,npcReal:npcRealEnabled,npcCalcada:npcCalcadaEnabled,viagem:viagemOptIn},onToggle:open=>{helpOpen=open;if(open)controls.unlock();}});
  help=helpScreen;
  // Esc com o mouse capturado nao chega como keydown (o navegador sai
  // do pointer lock): a perda do lock abre a pausa. Desbloqueios
  // intencionais (ajuda aberta, vista do circuito, pausa ja aberta)
  // nao reabrem nada.
  document.addEventListener('pointerlockchange',()=>{if(!document.pointerLockElement&&!pauseOpen&&!helpOpen&&!overview){wasLockedBeforePause=true;pauseMenu.open();}});
  function enterOnFoot(lock=false) {overview=false;orbit.enabled=false;if(vehicle?.occupied)vehicle.toggle();player.reset();if(lock)controls.lock();}
  document.querySelector('#play').onclick=()=>enterOnFoot(true);
  document.querySelector('#overview').onclick=()=>{if(overview){enterOnFoot();return;}controls.unlock();overview=true;orbit.enabled=true;orbit.target.fromArray(config.junction);camera.position.copy(orbit.target).add(new THREE.Vector3(-35,65,70));camera.lookAt(orbit.target);};
  document.querySelector('#reset').onclick=()=>enterOnFoot();
  renderer.domElement.addEventListener('click',()=>{if(!overview&&!pauseOpen&&!helpOpen&&!vehicle?.occupied)controls.lock();});
  addEventListener('keydown',e=>{if(helpOpen||pauseOpen)return;if(e.code==='KeyM')minimapa.toggle();if(e.code==='KeyB')bussola.toggle();if(e.code==='KeyO')objetivo.toggle();if(e.code==='KeyR') {overview=false;orbit.enabled=false;if(vehicle?.occupied)vehicle.reset();else player.reset();}});
  document.addEventListener('visibilitychange',()=>{paused=document.hidden;accumulator=0;last=performance.now();});
  let contextLost=false;renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();contextLost=true;boot.falhar(new Error('Renderização interrompida (WebGL context lost).'));});
  boot.pronto();
  // carAsset no snapshot: smoke distingue asset real (loaded:true) de
  // fallback declarado (ex.: ponteiro LFS); trafego desligado declara motivo.
  const stats=()=>({...simulation.snapshot(),player:{position:player.feet,grounded:player.grounded,falls:player.falls,distance:player.distance},streaming:city.controller.getStats(player.feet),water:{enabled:Boolean(water),level:water?.userData.waterLevel??null,heightAtPlayer:waterRuntime?.heightAtPlayer??null,mode:waterRuntime?.mode??'A PÉ',aboard:waterRuntime?.aboard??false,underwater:waterRuntime?.underwater??false,fogBlend:waterRuntime?.fogBlend??0,current:waterRuntime?.current??{vx:0,vz:0,speed:0},caustics:waterRuntime?.caustics??null,foam:waterRuntime?.foam??null,reflection:waterRuntime?.reflection??null,audio:waterRuntime?.audio??null},trafficGate:{terrainReview,optIn:trafficOptIn,enabled:trafficEnabled},carAsset:view.carAsset??{loaded:false,fallback:false,reason:trafficEnabled?'view sem carAsset':'trafego desligado (terrain_review sem ?traffic=1)'},pedestrianGraph:{enabled:npcRealEnabled||npcCalcadaEnabled,modo:params.get('npc')??'slice',...(npcCalcadaEnabled?(redeCalcada?.resumo??{loaded:false}):(grafoPedonalReal?.resumo??{loaded:false})),fonte:fontePedonal.fonte,motivo:fontePedonal.motivo,resumo:fontePedonal.resumo},urbanSlice:urbanSlice.resumo,crossings:crossingsResumo,curbs:curbsResumo,ruasAutorais:ruasResumo,roadNetwork:{...roadNetwork.resumo,rotasIa:rotasIa.resumo,viagensIa:{optIn:viagemOptIn,...viagensIa.resumo}},vehicle:vehicle?vehicle.snapshot():{enabled:false},release:manifest.release??null,omittedAssets:manifest.omitted_assets??[],source:manifest.source,render:{fps,...renderInfo.snapshot(),pixelRatio:renderer.getPixelRatio(),width:innerWidth,height:innerHeight,maxFps:maxFpsAtual,qualidadeAdaptativa:qualidadeAdaptativa.snapshot(),...perf.snapshot()},overview,contextLost,marcos:resumoMarcos(marcosReais),minimapa:minimapa.snapshot(),bussola:bussola.snapshot(),objetivo:objetivo.snapshot(),help:help.snapshot(),pause:pauseMenu.snapshot(),boot:boot.snapshot()});
  window.__ALL_SAINTS__={version:'urban-slice-v1',camera,player,traffic:simulation,simulation,physics,config,roadNetwork,rotasIa,viagensIa,renderer,officialCity:city,groundSurface,view,crossingGeometry,curbCollision,ruasAutorais:{doc:ruasDoc,objeto:ruasObjeto,resumo:ruasResumo},water,waterRuntime,vehicle,help,pauseMenu,minimapa,bussola,objetivo,marcosReais,enterOnFoot,reset:()=>enterOnFoot(),snapshot:stats};
  function animate(now) {
    requestAnimationFrame(animate);const elapsed=(now-last)/1000;last=now;if(paused||helpOpen||pauseOpen||contextLost)return;
    accumulator+=Math.min(elapsed,.25);let steps=0;
    while(accumulator>=1/60 && steps++<15) {
      if(!overview){if(vehicle?.occupied)vehicle.update(1/60);else{player.update(1/60);waterRuntime?.update(1/60);}}
      if(trafficEnabled){simulation.update(1/60,overview?null:player.feet);physics.updateCars(simulation);}physics.world.step();accumulator-=1/60;
    }
    if(maxFpsAtual>0&&now-lastRender<1000/maxFpsAtual)return;
    const dt=(now-lastRender)/1000;lastRender=now;const cpuStart=performance.now();if(overview)orbit.update();else if(vehicle?.occupied)vehicle.syncCamera();else player.syncCamera();view.update(dt);
    streamTimer-=dt;if(streamTimer<=0){city.controller.update(camera.position);streamTimer=.5;}
    minimapaTimer-=dt;if(minimapaTimer<=0){minimapaTimer=.1;camera.getWorldDirection(direcaoCamera);const posHud=vehicle?.occupied?vehicle.snapshot().position:player.feet,rumoHud=Math.atan2(direcaoCamera.x,-direcaoCamera.z);minimapa.update({jogador:posHud,headingRad:rumoHud});bussola.update({jogador:posHud,headingRad:rumoHud});objetivo.update({jogador:posHud,headingRad:rumoHud,trafego:trafficEnabled,sinalPedestre:simulation.pedestrianGreen});}
    renderInfo.beginFrame(renderer.info);renderer.render(scene,camera);renderInfo.endFrame(renderer.info);perf.push(dt*1000,performance.now()-cpuStart);frames++;frameSeconds+=dt;
    const decisaoQualidade=qualidadeAdaptativa.push(dt*1000,now);if(decisaoQualidade.changed)aplicarPixelRatio(decisaoQualidade.escala);
    if(frameSeconds>=1) {
      fps=frames/frameSeconds;frames=0;frameSeconds=0;
      document.querySelector('#status').textContent=vehicle?.occupied?`Dirigindo · ${vehicle.snapshot().speedKmh.toFixed(0)} km/h · E sai parado · R volta ao spawn`:vehicle&&vehicle.snapshot().nearPlayer?'E entra no carro experimental':terrainReview?(trafficEnabled?'Revisão do terreno · tráfego experimental (?traffic=1)':'Revisão do terreno · tráfego pausado (?traffic=1 para provar)'):simulation.pedestrianGreen?'Travessia liberada':'Aguarde o sinal de pedestres';
      document.querySelector('#world-stats').textContent=`${simulation.phase.name} · ${simulation.cars.length} carros · ${simulation.pedestrians.length} pedestres`;
      document.querySelector('#fps').textContent=`${fps.toFixed(0)} FPS · ${simulation.modoViagem?simulation.metrics.viagensConcluidas+' viagens':simulation.metrics.laps+' voltas'} · ${simulation.metrics.pedestrianCrossings} travessias`;
      const snapshotAtual=stats();
      aplicarHudRuntime(document.querySelector('#runtime-hud'),snapshotAtual);
      document.querySelector('#diagnostics').textContent=JSON.stringify(snapshotAtual);
    }
  }
  requestAnimationFrame(animate);
  addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
} catch(error) {boot.falhar(error);console.error(error);}
