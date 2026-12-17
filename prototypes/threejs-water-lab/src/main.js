import * as THREE from 'three';
import {PointerLockControls} from 'three/addons/controls/PointerLockControls.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {loadRuntimeManifest} from './runtime/assets.js';
import {inicializarWorldConfig} from './worldConfig.js';
import {loadOfficialCity} from './officialCity.js';
import {loadGroundSurface} from './groundSurface.js';
import {configureGroundSurface,configureWaterQuery,sampleRoadHeight} from './terrain.js';
import {carregarCostaSetores,aplicarCostaColisao,criarObjetoCosta,recortarCenaPelaCosta,comporChaoComCosta,mundoAguaComCosta} from './coastRuntime.js';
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
import {carregarRuasAutorais,carregarRecortePreparado,aplicarRecortePreparado,aplicarAuthoredStreets,criarObjetoAuthoredStreets,amostradorPista,amostradorMalhas,camadasFisicas} from './authoredStreets.js';
import {createBootScreen} from './bootScreen.js';
import {createStartScreen} from './telaInicio.js';
import {lerSaveMissao,gravarSaveMissao,limparSaveMissao,montarSaveMissao,resumoSaveMissao} from './saveMissao.js';
import {createHelpScreen} from './helpScreen.js';
import {createPauseMenu,defaultSettings,loadSettings,parametrosCameraDeSettings} from './pauseMenu.js';
import {createAdaptiveQuality} from './qualidadeAdaptativa.js';
import {createPixelRatioState} from './pixelRatioAtual.js';
import {createTopDownCamera,createPlayerAvatar} from './cameraTopDown.js';
import {criarCameraModos,criarRaycastRapier,modoPorNome} from './cameraModos.js';
import {criarDetectorBatidaPedestre,passoDetectorBatidaPedestre,snapshotDetectorBatidaPedestre} from './batidaPedestreCore.js';
import RAPIER from '../vendor/rapier3d-compat/rapier.es.js';
import {createVisualLife} from './visualLife.js';
import {createClimaAudio} from './climaAudio.js';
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
// Tela de inicio (lane 7): menu inline no index.html pinta antes do
// grafo de modulos; o mundo pre-carrega atras dele e a simulacao so
// anda depois do Jogar. ?autostart=1/webdriver pula (smokes), com
// motivo no snapshot; ?menu=1 forca o menu.
let menuAberto=true,entrarNoJogo=()=>{};
const menu=createStartScreen(document.querySelector('#tela-inicio'),{boot,onRetry:()=>location.reload(),onJogar:(entrada)=>entrarNoJogo(entrada)});
menuAberto=!menu.snapshot().autostart;
window.__ALL_SAINTS_MENU__=menu;
try {
  const params=new URLSearchParams(location.search);
  // Paralelismo de boot (lane5 r5): cargas independentes disparam cedo e
  // sao aguardadas na etapa/ponto de uso de sempre, entao erro e timeout
  // continuam fail-closed e nomeados por etapa. O catch vazio do prefetch
  // so evita unhandled rejection se o boot morrer antes do await; o await
  // posterior continua lancando o erro original. boot.executar nao roda
  // etapas concorrentes (wrapper global de fetch + timeout unico), por
  // isso o paralelismo e prefetch fora das etapas, nao executar paralelo.
  const prefetch=(p)=>{p.catch(()=>{});return p;};
  const carMetadataPromise=prefetch((async()=>(await fetch('/assets/vehicles/car-v14.json')).json())());
  const orlaPromise=params.get('orla')!=='0'?prefetch((async()=>{try{const r=await fetch('/data/shore-skirt.json');return r.ok&&(r.headers.get('content-type')||'').includes('json')?await r.json():null;}catch(e){console.warn('orla:',e);return null;}})()):Promise.resolve(null);
  // Costa autoral opt-in (?costa=1): cais, fundo, píeres B56, saídas da água e
  // terreno sobre o mar recortado, tudo da coastline OSM (candidata, approved:false).
  const costaOptIn=params.get('costa')==='1';
  const costaPromise=costaOptIn?prefetch(carregarCostaSetores(fetch.bind(window))):null;
  const npcRealPromise=params.get('npc')==='real'?prefetch(carregarGrafoPedonalReal(fetch.bind(window))):null;
  const npcCalcadaPromise=params.get('npc')==='calcada'?prefetch(carregarRedeCalcada(fetch.bind(window))):null;
  const curbsPromise=params.get('curbs')==='1'?prefetch(carregarCurbAuthoring(fetch.bind(window))):null;
  const crossingsPromise=(params.get('crossings')==='1'||params.get('npc')==='calcada')?prefetch(carregarCrossingGeometry(fetch.bind(window))):null;
  const manifest=await boot.executar('manifest',()=>loadRuntimeManifest());
  // WORLD/ROAD_WIDTHS nascem aqui, com timeout/tela de erro do boot; antes
  // era top-level await no worldConfig e manifesto quebrado = pagina muda.
  inicializarWorldConfig(manifest.settings);
  // Urban slice da release: assets.urban_slice do runtime.json (url
  // versionada + sha256/bytes conferidos), mesma release dos setores.
  // Fallback declarado para /data/urban_slice.json no resumo/snapshot.
  const urbanSlice=await boot.executar('slice',()=>carregarUrbanSliceRelease(fetch.bind(window),{manifest}));
  const config=urbanSlice.config;
  const configSha256=urbanSlice.configSha256;
  // Ruas autorais do corredor Chile-Ajuda-Vassouras opt-in (?ruas=1):
  // malha candidata approved=false com gates do gerador; substitui a
  // fita road/curb/walkable e recorta o terreno antigo sob a cobertura.
  // Sem a flag ou com falha de carga/validacao, segue a rua antiga com
  // motivo declarado no snapshot — sem aprovar terrain_review.
  const ruasOptIn=params.get('ruas')==='1';
  // Ruas como dados: rede viaria gerada pelo pipeline, revalidada no runtime.
  // Falha e declarada no snapshot (loaded:false); spawn do veiculo cai para
  // a projecao na rota, sem posicao inventada e sem aprovar terrain_review.
  // Chao (surfaces.json) e cidade (GLBs dos setores) nao dependem das
  // redes: disparam agora, em paralelo com a etapa 'redes', e sao
  // aguardados nas etapas 'chao'/'cidade'. Progresso da cidade fica
  // bufferizado ate a etapa dela para nao trocar o rotulo no meio.
  let progressoCidadePendente=null,cidadeEtapaAtiva=false;
  const groundSurfacePromise=prefetch(loadGroundSurface());
  const cityPromise=prefetch(loadOfficialCity({onProgress:p=>{progressoCidadePendente=p;if(cidadeEtapaAtiva)boot.progressoCidade(p.loaded,p.total);}}));
  const [roadNetwork,signalGate,marcosReais,ruasAutorais]=await boot.executar('redes',async()=>{
    const redePromise=carregarRoadNetwork(fetch.bind(window));
  // Semaforo como dado: signal-nodes revalidado contra o slice vigente
  // (fases, endpoints e sha de proveniencia). Invalido/velho = fallback
  // declarado; valido com ped_phase_ok=false fecha a entrada pedonal.
    const [rede,gate,marcos,ruas]=await Promise.all([redePromise,carregarSignalNodes(fetch.bind(window),{config,configSha256}),carregarMarcos(fetch.bind(window)),ruasOptIn?carregarRuasAutorais(fetch.bind(window),{rede:params.get('rede')!=='0'}):{doc:null,resumo:{loaded:false,erro:null}}]);
    if(ruas.doc&&ruas.resumo.fonte==='rede')ruas.recorte=await carregarRecortePreparado(fetch.bind(window),'/data/authored-streets/network/glb-clip.json');
    return [rede,gate,marcos,ruas];
  });
  // Rotas IA pelo grafo: tour de cada carro nasce de caminhoMaisCurto sobre a
  // rede validada; o loop do slice vira fixture (inicio/aproximacao/semaforo).
  // Rede ausente/invalida ou sem caminho = fallback declarado para os loops,
  // sem aprovar terrain_review.
  const rotasIa=roadNetwork.resumo.loaded?gerarRotasIa(roadNetwork.rede,{ordem:config.routes.map(r=>r.id)}):{rotas:[],resumo:{fonte:'fallback-loops-slice',rotas:[],erro:roadNetwork.resumo.erro??'rede nao carregada'}};
  const configSimulacao=rotasIa.rotas.length?{...config,routes:rotasIa.rotas}:config;
  const carMetadata=await boot.executar('veiculo-meta',()=>carMetadataPromise);
  let scene,camera,renderer;
  await boot.executar('renderer',()=>{
    scene=new THREE.Scene();scene.background=new THREE.Color(0xbdd5e0);scene.fog=new THREE.Fog(0xbdd5e0,170,650);
    camera=new THREE.PerspectiveCamera(68,innerWidth/innerHeight,.08,1100);
    renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
    renderer.setPixelRatio(Math.min(devicePixelRatio,manifest.settings.render.max_pixel_ratio));renderer.setSize(innerWidth,innerHeight);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled=false;document.querySelector('#app').appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xd6ebff,0x726954,2.5));const sun=new THREE.DirectionalLight(0xfff0d5,2.8);sun.position.set(-80,200,-100);scene.add(sun);
  });
  const groundSurface=await boot.executar('chao',()=>groundSurfacePromise);configureGroundSurface(groundSurface);
  // Cidade: progresso por setor renova o prazo; setor travado sem
  // nenhum progresso estoura o timeout e aborta os fetches em voo.
  const city=await boot.executar('cidade',async()=>{cidadeEtapaAtiva=true;if(progressoCidadePendente)boot.progressoCidade(progressoCidadePendente.loaded,progressoCidadePendente.total);return cityPromise;});scene.add(city.object);
  // Rampa de orla procedural (candidata, sem colisao): fecha o corte reto do terreno ate a agua.
  // Desligue com ?orla=0. Gerada por tools/world/build_shore_skirt.py.
  let orlaDoc=null;{const j=await orlaPromise;if(!costaOptIn&&j?.positions?.length){orlaDoc=j;const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(j.positions,3));g.setIndex(j.indices);g.computeVertexNormals();const orla=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:0xcdbb8a,roughness:1,side:THREE.DoubleSide}));orla.name='ORLA | rampa procedural candidata';orla.userData.status='candidate';scene.add(orla);}}
  const ruasDoc=ruasAutorais?.doc??null;
  let ruasObjeto=null,recorteRuas=[];
  const recortePacote=ruasAutorais?.recorte?.pacote??null;
  let recortePreparado={preparadas:0,aoVivo:0,motivoAoVivo:[],erroPacote:ruasAutorais?.recorte?.erro??null};
  const aplicarRecorte=(root)=>{const rel=aplicarRecortePreparado(root,ruasDoc,recortePacote);recortePreparado.preparadas+=rel.preparadas;recortePreparado.aoVivo+=rel.aoVivo;for(const m of rel.motivoAoVivo)if(!recortePreparado.motivoAoVivo.includes(m))recortePreparado.motivoAoVivo.push(m);recorteRuas.push(...rel.malhas);};
  const recortarSetorRuas=(entry,setorScene)=>{if(setorScene.userData.__ruasRecortado)return;setorScene.userData.__ruasRecortado=true;aplicarRecorte(setorScene);};
  if(ruasDoc){
    aplicarRecorte(city.object);
    ruasObjeto=criarObjetoAuthoredStreets(ruasDoc);scene.add(ruasObjeto);
    city.controller.setSectorHooks({onLoaded:recortarSetorRuas});
  }
  let ruasResumo={enabled:ruasOptIn,optIn:ruasOptIn,loaded:Boolean(ruasDoc),erro:ruasAutorais?.resumo?.erro??null,fonte:ruasAutorais?.resumo?.fonte??null,fallback:ruasAutorais?.resumo?.fallback??false,tentativas:ruasAutorais?.resumo?.tentativas??[],setores:ruasAutorais?.resumo?.setores??null,recortePreparado,approved:false,status:ruasDoc?.status??null,id:ruasDoc?.id??null,stats:ruasDoc?.stats??null,drawGroups:ruasObjeto?.userData?.stats?.drawGroups??0,triangulosVisuais:ruasObjeto?.userData?.stats?.triangles??0,recorteCidade:recorteRuas};
  let costa=null,costaObjeto=null,costaResumo={enabled:costaOptIn,optIn:costaOptIn,loaded:false,erro:null};
  if(costaOptIn){const r=await costaPromise;costa=r?.costa??null;costaResumo={...costaResumo,loaded:Boolean(costa),erro:r?.erro??null,setores:r?.setores?.length??0,approved:false};
    if(costa){configureWaterQuery(costa.isWater);configureGroundSurface(comporChaoComCosta(groundSurface,costa));
      // depois do recorte preparado das ruas (indices do bake valem para a malha original)
      costaResumo.recorteCena=recortarCenaPelaCosta(city.object,costa,THREE);costaObjeto=criarObjetoCosta(THREE,costa);scene.add(costaObjeto);costaResumo.objeto=costaObjeto.userData.stats;costaResumo.recorteSetores=0;
      const hooksAntesCosta=city.controller.sectorHooks;city.controller.setSectorHooks({onLoaded:(entry,sectorScene)=>{hooksAntesCosta?.onLoaded?.(entry,sectorScene);costaResumo.recorteSetores+=recortarCenaPelaCosta(sectorScene,costa,THREE).malhas;},onUnloaded:entry=>hooksAntesCosta?.onUnloaded?.(entry)});}}
  // Água experimental opt-in (?water=1): evita duplicar a superfície oficial
  // e o custo da malha no slice urbano até a validação visual no waterfront.
  const waterEnabled=params.get('water')==='1';
  // Som ambiente opt-in (?audio=1): água (com ?water=1) e chuva do
  // clima (lane 3 r10), procedurais, só nascem após gesto do usuário;
  // sem a flag, runtime segue mudo e o snapshot declara o motivo.
  const audioEnabled=params.get('audio')==='1';
  const climaUrl=['dia','crepusculo','nevoa','chuva'].includes(params.get('clima'))?params.get('clima'):params.get('crepusculo')==='1'?'crepusculo':null;
  const climaAudio=createClimaAudio({enabled:audioEnabled,clima:climaUrl??loadSettings((()=>{try{return localStorage;}catch{return null;}})()).clima});
  addEventListener('pointerdown',()=>climaAudio.unlock(),{passive:true});
  addEventListener('keydown',()=>climaAudio.unlock());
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
    npcRealEnabled?await npcRealPromise:null,
    npcCalcadaEnabled?await npcCalcadaPromise:null,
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
      const docCurbs=await (curbsPromise??carregarCurbAuthoring(fetch.bind(window)));
      const aplicado=aplicarCurbCollision(config,docCurbs);
      configColisao=aplicado.config;
      curbCollision=criarMeshesCurb(THREE,docCurbs);
      curbsResumo={enabled:true,optIn:true,erro:null,renderizadas:curbCollision.renderizadas,...aplicado.resumo};
    }catch(e){curbsResumo={enabled:true,optIn:true,loaded:false,erro:String(e?.message??e)};}
  }
  // A rampa de orla e terreno gerado: nasce com colisao da mesma fonte do visual (politica terrain-gameplay).
  if(orlaDoc)configColisao={...configColisao,surfaces:[...(configColisao.surfaces||[]),{name:'ORLA | rampa procedural candidata',role:'terrain',positions:orlaDoc.positions,indices:orlaDoc.indices}]};
  if(costa){const ap=aplicarCostaColisao(configColisao,costa);configColisao=ap.config;costaResumo.colisao=ap.relatorio;}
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
  const minimapa=criarMinimapaCorredor(document.querySelector('#minimapa-corredor'),{config,rede:roadNetwork.resumo.loaded?roadNetwork.rede:null,marcosDoc:marcosReais,authoredDoc:ruasResumo.fonte==='rede'?ruasDoc:null});
  // Bussola de marcos: mesmos marcos reais do minimapa (sem marco
  // inventado), rumo da camera, B alterna, mostrarHud liga junto.
  const bussola=criarBussolaMarcos(document.querySelector('#bussola-marcos'),{corredor:minimapa.corredor});
  // Objetivo/tutorial: ida e volta so com marcos reais do dado
  // (Inicio/Juncao/Sinal), O alterna, mostrarHud liga junto.
  const objetivo=criarObjetivoTutorial(document.querySelector('#objetivo-tutorial'),{corredor:minimapa.corredor});
  // Save de missao (lane 7 rodada 3): grava etapa/pontos/posicao a pe
  // a cada troca de etapa ou 2 s, limpa ao concluir; Continuar no menu
  // restaura. Autostart nao restaura (smokes nascem no spawn).
  const saveStorage=(()=>{try{return localStorage;}catch{return null;}})();
  let missaoSavePronto=false,ultimoSaveMs=0,ultimaEtapaSave=null;
  let ultimoSaveMissao=(()=>{const r=resumoSaveMissao(lerSaveMissao(saveStorage));return r?{presente:true,...r,restaurado:false}:{presente:false};})();
  const salvarMissaoAgora=()=>{
    // Autostart (smoke/dev) nao grava nem sobrescreve o save do menu.
    if(!missaoSavePronto||menuAberto||menu.snapshot().autostart)return;
    const snap=objetivo.snapshot();
    if(!snap?.enabled)return;
    if(snap.concluido){if(ultimoSaveMissao.presente){limparSaveMissao(saveStorage);ultimoSaveMissao={presente:false,concluida:true};}return;}
    const vsnap=vehicle?.occupied?vehicle.snapshot():null;
    const save=montarSaveMissao({concluidas:snap.concluidas??[],pontos:snap.missao?.pontos??0,posicao:player.feet,duracaoMs:snap.duracaoMs??0,contexto:vsnap?'veiculo':'ape',veiculoPosicao:vsnap?.position??null,veiculoHeadingRad:vsnap?.heading??null});
    if(save&&gravarSaveMissao(saveStorage,save)){ultimoSaveMs=Date.now();ultimaEtapaSave=snap.etapa?.id??null;ultimoSaveMissao={presente:true,...resumoSaveMissao(save),restaurado:ultimoSaveMissao.restaurado??false,contextoRestaurado:ultimoSaveMissao.contextoRestaurado??null};}
  };
  const salvarMissaoThrottled=()=>{
    if(!missaoSavePronto||menuAberto)return;
    const etapa=objetivo.snapshot()?.etapa?.id??null;
    if(etapa!==ultimaEtapaSave||Date.now()-ultimoSaveMs>=2000)salvarMissaoAgora();
  };
  addEventListener('beforeunload',salvarMissaoAgora);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)salvarMissaoAgora();});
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
      const docCrossings=await (crossingsPromise??carregarCrossingGeometry(fetch.bind(window)));
      crossingGeometry=criarMeshesCrossing(THREE,docCrossings);
      scene.add(crossingGeometry.grupo);
      crossingsResumo={enabled:true,optIn:crossingsOptIn,loaded:true,renderizadas:crossingGeometry.renderizadas,erro:null,...resumoCrossingGeometry(docCrossings)};
    }catch(e){crossingsResumo={enabled:true,optIn:crossingsOptIn,loaded:false,renderizadas:0,erro:String(e?.message??e)};}
  }
  if(waterEnabled){waterRuntime=await boot.executar('agua',()=>createWaterRuntime(scene,{player,world:costa?mundoAguaComCosta(manifest.settings.world,costa):manifest.settings.world,camera,renderer,audioEnabled,boatResolve:costa?costa.boat.resolveBoat:null}));water=waterRuntime.mesh;
    if(costaObjeto){waterRuntime.registerSector({id:'costa-espuma',role:'water-core'},costaObjeto);waterRuntime.registerSector({id:'costa-fundo',role:'ground-core',bounds:[[-1450,-17,-1620],[760,8,940]]},costaObjeto);}
    // Causticas no fundo real: hook do loader de setores (replay inclui o
    // ground-core residente ja carregado); unload desregistra o setor.
    const hooksAnteriores=city.controller.sectorHooks;
    city.controller.setSectorHooks({onLoaded:(entry,sectorScene)=>{hooksAnteriores?.onLoaded?.(entry,sectorScene);waterRuntime.registerSector(entry,sectorScene);},onUnloaded:entry=>{hooksAnteriores?.onUnloaded?.(entry);waterRuntime.unregisterSector(entry);}});}
  // Veículo dirigível experimental opt-in (?vehicle=1): spawn derivado da rota
  // Chile, chão só onde há superfície suportada; sem fingir gate do terreno.
  const vehicleEnabled=params.get('vehicle')==='1';
  const pistaAutoral=ruasDoc?amostradorPista(ruasDoc):null;
  const vehicle=vehicleEnabled?createDrivableVehicle(scene,{config:configColisao,simulation,player,camera,controls,dimensions:carMetadata.dimensions_m,trafficEnabled,roadNetwork,sampleGround:pistaAutoral?(x,z)=>pistaAutoral(x,z):(x,z)=>player.supported(x,z)?sampleRoadHeight(x,z):null}):null;
  // Batida recebida a pe (r16, lane camera): detector puro de carro
  // IA encostando no pedestre -> shake de camera, SO camera (sem
  // empurrao/dano; gameplay e decisao do dono). Dimensoes do asset
  // oficial do carro; roda mesmo sem ?vehicle=1, so com trafego.
  const batidaPedestre=criarDetectorBatidaPedestre({comprimento:carMetadata.dimensions_m[2],largura:carMetadata.dimensions_m[0]});
  const orbit=new OrbitControls(camera,renderer.domElement);orbit.enabled=false;orbit.enableDamping=true;orbit.minDistance=15;orbit.maxDistance=220;
  // Vida visual barata padrao (?vida=0 desliga): ceu/sol/nuvens/mar, cor nas
  // fachadas e props instanciados. Setores que chegam depois sao tingidos
  // pelo hook, compondo com ruas/agua sem substituir os hooks anteriores.
  const visualLife=params.get('vida')!=='0'?createVisualLife(scene,{config:configColisao,roadNetwork:roadNetwork.rede,cityObject:city.object,authoredDoc:ruasDoc,authoredFonte:ruasResumo.fonte,lightScale:params.has('luzvida')?Number(params.get('luzvida')):0,clima:['dia','crepusculo','nevoa','chuva'].includes(params.get('clima'))?params.get('clima'):params.get('crepusculo')==='1'?'crepusculo':loadSettings((()=>{try{return localStorage;}catch{return null;}})()).clima,sampleGround:(x,z)=>{const autoral=pistaAutoral?pistaAutoral(x,z):null;return Number.isFinite(autoral)?autoral:(player.supported(x,z)?sampleRoadHeight(x,z):null);}}):null;
  if(visualLife){const hooksAntesVida=city.controller.sectorHooks;city.controller.setSectorHooks({onLoaded:(entry,sectorScene)=>{hooksAntesVida?.onLoaded?.(entry,sectorScene);visualLife.tintSector(sectorScene);},onUnloaded:entry=>hooksAntesVida?.onUnloaded?.(entry)});}
  // Camera top-down e o PADRAO ao abrir (decisao do dono); C alterna
  // top-down -> terceira -> primeira. Modo/zoom escolhidos ficam salvos
  // (localStorage bay-camera-v1); ?camera=td|tp|fp e ?topdown=0 vencem o salvo.
  const avatarJogador=createPlayerAvatar(scene);
  const cameraSalva=(()=>{try{return JSON.parse(localStorage.getItem('bay-camera-v1'))||{};}catch{return{};}})();
  const salvarCamera=()=>{try{localStorage.setItem('bay-camera-v1',JSON.stringify({modo:cameraModos.mode,alturaTopDown:topDown.snapshot().height,distanciaTp:cameraModos.snapshot().distancia}));}catch{}};
  const topDown=createTopDownCamera({camera,domElement:renderer.domElement,canUseE:()=>!vehicle?.occupied&&!vehicle?.nearPlayer,alturaInicial:cameraSalva.alturaTopDown,onZoom:()=>salvarCamera()});
  let suppressPauseLock=false;
  const alvoCamera=()=>vehicle?.occupied?vehicle.snapshot().position:player.feet;
  // Modos de camera (cameraModos.js): top-down e o padrao de agora; terceira
  // pessoa (estilo GTA) e o modo final; primeira pessoa continua disponivel.
  // C alterna top-down -> terceira -> primeira. ?camera=td|tp|fp escolhe o inicial
  // (?camera=fp e ?topdown=0 continuam valendo como antes).
  const cameraModos=criarCameraModos({camera,topDown,avatar:avatarJogador,raycast:criarRaycastRapier(physics.world,RAPIER,{ignorarCorpo:physics.body}),domElement:renderer.domElement,parametros:parametrosCameraDeSettings(loadSettings((()=>{try{return localStorage;}catch{return null;}})(),defaultSettings({maxFps:manifest.settings.render.max_fps})))});
  if(Number.isFinite(cameraSalva.distanciaTp))cameraModos.setDistancia(cameraSalva.distanciaTp);
  let salvarCameraTimer=0;renderer.domElement.addEventListener('wheel',()=>{clearTimeout(salvarCameraTimer);salvarCameraTimer=setTimeout(salvarCamera,400);},{passive:true});
  const aplicarModoCamera=(modo)=>{if(modo==='top-down'){suppressPauseLock=true;controls.unlock();overview=false;orbit.enabled=false;}else{lastModoAPe=modo;if(modo==='primeira-pessoa')player.syncCamera();}return modo;};
  let lastModoAPe='terceira-pessoa';
  const capturarMouse=()=>{if(document.pointerLockElement||overview||topDown.active||vehicle?.occupied)return;try{const p=renderer.domElement.requestPointerLock?.();p?.catch?.(()=>{});}catch{}};
  // Jogar no menu libera a simulacao; mouse so captura fora do top-down.
  entrarNoJogo=(entrada)=>{
    missaoSavePronto=true;
    if(entrada?.modo==='continuar'&&entrada.save){
      const restaurado=objetivo.restaurar(entrada.save);
      if(restaurado){
        // Rodada 4: save dirigindo retoma dentro do carro (posicao/
        // rumo salvos, velocidade zero); sem veiculo no mundo ou se
        // entrar falhar, cai para a posicao a pe declarando no snapshot.
        let contextoRestaurado='ape';
        const sv=entrada.save;
        if(sv.contexto==='veiculo'&&vehicle&&Array.isArray(sv.veiculoPosicao)){
          const [vx,vy,vz]=sv.veiculoPosicao;
          vehicle.state.pos={x:vx,y:vy,z:vz};
          if(Number.isFinite(sv.veiculoHeadingRad))vehicle.state.heading=sv.veiculoHeadingRad;
          vehicle.state.velocidade=0;
          player.physics.body.setTranslation({x:vx,y:vy+.82,z:vz},true);
          player.physics.body.setNextKinematicTranslation({x:vx,y:vy+.82,z:vz});
          player.velocityY=0;player.keys?.clear?.();
          contextoRestaurado=vehicle.toggle()?'veiculo':'ape-fallback';
        }
        if(contextoRestaurado!=='veiculo'){
          const [sx,sy,sz]=sv.posicao;
          player.physics.body.setTranslation({x:sx,y:sy+.82,z:sz},true);
          player.physics.body.setNextKinematicTranslation({x:sx,y:sy+.82,z:sz});
          player.velocityY=0;player.keys?.clear?.();player.syncCamera();
          if(sv.contexto==='veiculo'&&contextoRestaurado==='ape')contextoRestaurado='ape-sem-veiculo';
        }
        ultimaEtapaSave=restaurado.etapa?.id??null;
        ultimoSaveMissao={presente:true,...resumoSaveMissao(entrada.save),restaurado:true,contextoRestaurado};
      }
    }
    menuAberto=false;accumulator=0;last=performance.now();if(cameraModos.mode!=='top-down')capturarMouse();};
  const toggleCamera=()=>{if(overview){overview=false;orbit.enabled=false;}const modo=aplicarModoCamera(cameraModos.cycle(alvoCamera()));salvarCamera();if(modo!=='top-down')capturarMouse();return modo;};
  // sair do top-down por outros caminhos (Jogar, visao geral) volta ao ultimo modo a pe
  const sairTopDown=()=>aplicarModoCamera(cameraModos.set(lastModoAPe,alvoCamera()));
  let overview=false,paused=false,accumulator=0,last=performance.now(),lastRender=0,frames=0,frameSeconds=0,fps=0,streamTimer=0;const perf=createPerfTracker();const renderInfo=createRenderInfoTracker();
  // modo inicial so depois de `overview` existir (aplicarModoCamera escreve nele)
  aplicarModoCamera(cameraModos.set(modoPorNome(params.get('camera'),params.get('topdown')==='0'?'primeira-pessoa':modoPorNome(cameraSalva.modo,'top-down')),alvoCamera()));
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
  // Estado do pixelRatio vigente: resize/troca de monitor reaplica a
  // resolucao guardada (escala adaptativa ou teto manual) com o DPR
  // atual, sem sobrescrever a qualidade escolhida.
  const pixelRatioAtual=createPixelRatioState({tetoManifesto:manifest.settings.render.max_pixel_ratio});
  const reaplicarPixelRatio=()=>{renderer.setPixelRatio(pixelRatioAtual.desejado(devicePixelRatio));renderer.setSize(innerWidth,innerHeight);};
  const aplicarPixelRatio=escala=>{pixelRatioAtual.aplicarAutomatica(escala);reaplicarPixelRatio();};
  // Troca de monitor/DPR sem resize: o matchMedia de resolucao nao
  // disparou de forma confiavel no smoke (DSF 2->1 ficou com o
  // pixelRatio velho); conferir o DPR a cada frame e reaplicar.
  let ultimoDpr=devicePixelRatio;
  const verificarDpr=()=>{if(devicePixelRatio!==ultimoDpr){ultimoDpr=devicePixelRatio;reaplicarPixelRatio();}};
  const aplicarConfiguracoes=s=>{
    qualidadeAdaptativa.setTargetFps(s.maxFps);
    if(s.qualidade==='automatica'){qualidadeAdaptativa.setEnabled(true);aplicarPixelRatio(qualidadeAdaptativa.escala());}
    else{qualidadeAdaptativa.setEnabled(false);
      const tetoPixel={baixa:.75,media:1,alta:manifest.settings.render.max_pixel_ratio}[s.qualidade]??manifest.settings.render.max_pixel_ratio;
      pixelRatioAtual.aplicarManual(tetoPixel);reaplicarPixelRatio();}
    maxFpsAtual=s.maxFps;camera.fov=s.fov;camera.updateProjectionMatrix();
    controls.pointerSpeed=s.sensibilidade;waterRuntime?.setAudioMuted?.(s.mudo);climaAudio.setMuted(s.mudo);
    document.querySelector('#runtime-hud').style.display=s.mostrarHud?'':'none';minimapa.setVisible(s.mostrarHud);bussola.setVisible(s.mostrarHud);objetivo.setVisible(s.mostrarHud);
    cameraModos.setParametros(parametrosCameraDeSettings(s));
    if(!climaUrl)visualLife?.setClima?.(s.clima); // ?clima=/?crepusculo=1 vencem a sessao
    climaAudio.setClima(climaUrl??s.clima);
  };
  // Menu de pausa criado ANTES da ajuda de proposito: o listener de
  // Esc dele roda primeiro e, com a ajuda aberta, nao alterna — um Esc
  // fecha so a ajuda, sem abrir/fechar a pausa no mesmo toque.
  let help;
  const pauseMenu=createPauseMenu(document.querySelector('#pause-menu'),{button:document.querySelector('#pause-btn'),defaults:defaultSettings({maxFps:manifest.settings.render.max_fps}),storage:(()=>{try{return localStorage;}catch{return null;}})(),audioLigado:audioEnabled,isBlocked:()=>helpOpen,onSettings:aplicarConfiguracoes,onRestart:()=>{overview=false;orbit.enabled=false;if(vehicle?.occupied)vehicle.reset();else player.reset();},onHelp:()=>help.open(),onToggle:open=>{pauseOpen=open;if(open){if(controls.isLocked)wasLockedBeforePause=true;controls.unlock();accumulator=0;last=performance.now();}else if(wasLockedBeforePause&&!overview&&!topDown.active&&!vehicle?.occupied){wasLockedBeforePause=false;controls.lock();}else wasLockedBeforePause=false;}});
  const helpScreen=createHelpScreen(document.querySelector('#help-screen'),{button:document.querySelector('#help-btn'),modes:{terrainReview,traffic:trafficEnabled,vehicle:vehicleEnabled,water:waterEnabled,audio:audioEnabled,npcReal:npcRealEnabled,npcCalcada:npcCalcadaEnabled,viagem:viagemOptIn},onToggle:open=>{helpOpen=open;if(open)controls.unlock();}});
  help=helpScreen;
  missaoSavePronto=true;
  // Rodada 5: opções do menu inicial (qualidade/câmera/bob-shake) no
  // mesmo schema da pausa; aplicar via pauseMenu.setSettings mantém
  // uma fonte só. ?camera=/?topdown=0 vencem o modo salvo nesta sessão.
  menu.ligarOpcoes(({settings,cameraModo})=>{pauseMenu.setSettings(settings);
    if(params.has('camera')||params.get('topdown')==='0')return;
    const modo=cameraModo==='terceira'?'terceira-pessoa':cameraModo==='primeira'?'primeira-pessoa':cameraModo;
    if(modo&&modo!==cameraModos.mode){aplicarModoCamera(cameraModos.set(modo,alvoCamera()));salvarCamera();}});
  menu.ligarAjuda(()=>help.open());
  // Esc com o mouse capturado nao chega como keydown (o navegador sai
  // do pointer lock): a perda do lock abre a pausa. Desbloqueios
  // intencionais (ajuda aberta, vista do circuito, pausa ja aberta)
  // nao reabrem nada.
  document.addEventListener('pointerlockchange',()=>{if(suppressPauseLock){suppressPauseLock=false;return;}if(!document.pointerLockElement&&!pauseOpen&&!helpOpen&&!overview&&!topDown.active&&!vehicle?.occupied){wasLockedBeforePause=true;pauseMenu.open();}});
  function enterOnFoot(lock=false) {overview=false;orbit.enabled=false;if(vehicle?.occupied)vehicle.toggle();player.reset();if(lock){if(topDown.active)sairTopDown();capturarMouse();}}
  document.querySelector('#play').onclick=()=>enterOnFoot(true);
  document.querySelector('#overview').onclick=()=>{if(overview){enterOnFoot();return;}if(topDown.active)sairTopDown();controls.unlock();overview=true;orbit.enabled=true;orbit.target.fromArray(config.junction);camera.position.copy(orbit.target).add(new THREE.Vector3(-35,65,70));camera.lookAt(orbit.target);};
  document.querySelector('#reset').onclick=()=>enterOnFoot();
  renderer.domElement.addEventListener('click',()=>{if(!menuAberto&&!pauseOpen&&!helpOpen)capturarMouse();});
  let veiculoOcupadoAntes=false;addEventListener('keydown',e=>{if(menuAberto||helpOpen||pauseOpen)return;if(e.code==='KeyE'&&!e.repeat&&veiculoOcupadoAntes&&!vehicle?.occupied&&cameraModos.mode!=='top-down')capturarMouse();veiculoOcupadoAntes=Boolean(vehicle?.occupied);if(e.code==='KeyC'&&!e.repeat)toggleCamera();if(e.code==='KeyM')minimapa.toggle();if(e.code==='KeyB')bussola.toggle();if(e.code==='KeyO')objetivo.toggle();if(e.code==='KeyR') {overview=false;orbit.enabled=false;if(vehicle?.occupied)vehicle.reset();else player.reset();}});
  document.addEventListener('visibilitychange',()=>{paused=document.hidden;accumulator=0;last=performance.now();lastRender=0;});
  let contextLost=false;renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();contextLost=true;boot.falhar(new Error('Renderização interrompida (WebGL context lost).'));});renderer.domElement.addEventListener('webglcontextrestored',()=>{contextLost=false;accumulator=0;last=performance.now();lastRender=0;boot.pronto();});
  boot.pronto();
  // configEfetiva (build canonico v0, docs/BUILD_CANONICO.md): flags da URL
  // resolvidas contra o que realmente carregou, para o smoke afirmar a
  // configuracao em vez de inferir de varios resumos. Somente leitura: nao
  // liga, desliga nem aprova nada (approved:false segue nas candidatas).
  // buildCanonico='v0' so quando a URL bate exatamente com a canonica v0;
  // a automacao pode acrescentar autostart=1 (so pula a tela inicial).
  // Qualquer outro parametro extra, ausente ou divergente => null.
  const PARAMETROS_CANONICO_V0={ruas:'1',costa:'1',water:'1',traffic:'1',vehicle:'1',npc:'calcada',audio:'1',camera:'tp',clima:'dia',vida:'1',instancing:'1'};
  const configEfetiva=()=>{
    const chaves=[...new Set(params.keys())];
    const canonicoV0=Object.entries(PARAMETROS_CANONICO_V0).every(([k,v])=>params.get(k)===v)
      &&chaves.every(k=>k in PARAMETROS_CANONICO_V0||k==='autostart');
    return {
      buildCanonico:canonicoV0?'v0':null,
      approved:false,
      urlSearch:location.search,
      parametros:Object.fromEntries(chaves.map(k=>[k,params.get(k)])),
      resolvido:{
        ruas:{optIn:ruasOptIn,rede:params.get('rede')!=='0',loaded:ruasResumo.loaded,fonte:ruasResumo.fonte,fallback:ruasResumo.fallback,erro:ruasResumo.erro,approved:false},
        costa:{optIn:costaOptIn,loaded:costaResumo.loaded,erro:costaResumo.erro,approved:false},
        orlaProcedural:{optIn:params.get('orla')!=='0',ativa:Boolean(orlaDoc)},
        water:{optIn:waterEnabled,enabled:Boolean(water)},
        traffic:{optIn:trafficOptIn,terrainReview,enabled:trafficEnabled},
        viagem:{optIn:viagemOptIn,fonte:viagensIa.resumo.fonte},
        vehicle:{optIn:vehicleEnabled,enabled:Boolean(vehicle)},
        npc:{modo:params.get('npc')??'slice',real:npcRealEnabled,calcada:npcCalcadaEnabled,fontePedonal:fontePedonal.fonte,motivo:fontePedonal.motivo},
        curbs:{optIn:params.get('curbs')==='1',efetivo:curbsResumo.enabled,loaded:curbsResumo.loaded},
        crossings:{optIn:crossingsOptIn,efetivo:crossingsResumo.enabled,loaded:crossingsResumo.loaded},
        audio:{optIn:audioEnabled,...climaAudio.snapshot()},
        camera:{parametro:params.get('camera'),inicial:modoPorNome(params.get('camera'),params.get('topdown')==='0'?'primeira-pessoa':modoPorNome(cameraSalva.modo,'top-down')),atual:cameraModos.mode},
        clima:{parametro:params.get('clima'),url:climaUrl,efetivo:visualLife?visualLife.snapshot().clima:climaAudio.snapshot().clima},
        vida:{optIn:params.get('vida')!=='0',enabled:Boolean(visualLife)},
        instancing:{optIn:params.get('instancing')!=='0'},
        autostart:menu.snapshot().autostart,
      },
    };
  };
  // carAsset no snapshot: smoke distingue asset real (loaded:true) de
  // fallback declarado (ex.: ponteiro LFS); trafego desligado declara motivo.
  const stats=()=>({configEfetiva:configEfetiva(),...simulation.snapshot(),player:{position:player.feet,grounded:player.grounded,falls:player.falls,distance:player.distance},streaming:city.controller.getStats(player.feet),water:{enabled:Boolean(water),level:water?.userData.waterLevel??null,heightAtPlayer:waterRuntime?.heightAtPlayer??null,mode:waterRuntime?.mode??'A PÉ',aboard:waterRuntime?.aboard??false,underwater:waterRuntime?.underwater??false,fogBlend:waterRuntime?.fogBlend??0,current:waterRuntime?.current??{vx:0,vz:0,speed:0},caustics:waterRuntime?.caustics??null,foam:waterRuntime?.foam??null,reflection:waterRuntime?.reflection??null,audio:waterRuntime?.audio??null},trafficGate:{terrainReview,optIn:trafficOptIn,enabled:trafficEnabled},carAsset:view.carAsset??{loaded:false,fallback:false,reason:trafficEnabled?'view sem carAsset':'trafego desligado (terrain_review sem ?traffic=1)'},pedestrianGraph:{enabled:npcRealEnabled||npcCalcadaEnabled,modo:params.get('npc')??'slice',...(npcCalcadaEnabled?(redeCalcada?.resumo??{loaded:false}):(grafoPedonalReal?.resumo??{loaded:false})),fonte:fontePedonal.fonte,motivo:fontePedonal.motivo,resumo:fontePedonal.resumo},urbanSlice:urbanSlice.resumo,crossings:crossingsResumo,curbs:curbsResumo,ruasAutorais:ruasResumo,roadNetwork:{...roadNetwork.resumo,rotasIa:rotasIa.resumo,viagensIa:{optIn:viagemOptIn,...viagensIa.resumo}},vehicle:vehicle?vehicle.snapshot():{enabled:false},batidaPedestre:snapshotDetectorBatidaPedestre(batidaPedestre),release:manifest.release??null,omittedAssets:manifest.omitted_assets??[],source:manifest.source,render:{fps,...renderInfo.snapshot(),pixelRatio:renderer.getPixelRatio(),pixelRatioAtual:pixelRatioAtual.snapshot(),width:innerWidth,height:innerHeight,maxFps:maxFpsAtual,qualidadeAdaptativa:qualidadeAdaptativa.snapshot(),...perf.snapshot()},overview,contextLost,cameraMode:cameraModos.snapshot(),visualLife:visualLife?visualLife.snapshot():{enabled:false},climaAudio:climaAudio.snapshot(),marcos:resumoMarcos(marcosReais),minimapa:minimapa.snapshot(),bussola:bussola.snapshot(),objetivo:objetivo.snapshot(),help:help.snapshot(),pause:pauseMenu.snapshot(),boot:boot.snapshot(),menu:menu.snapshot(),saveMissao:ultimoSaveMissao});
  window.__ALL_SAINTS__={version:'urban-slice-v1',costa:costaResumo,camera,cameraModos,player,traffic:simulation,simulation,physics,config,roadNetwork,rotasIa,viagensIa,renderer,officialCity:city,groundSurface,view,crossingGeometry,curbCollision,ruasAutorais:{doc:ruasDoc,objeto:ruasObjeto,resumo:ruasResumo},water,waterRuntime,vehicle,batidaPedestre,help,pauseMenu,menu,minimapa,bussola,objetivo,marcosReais,topDown,visualLife,avatarJogador,toggleCamera,enterOnFoot,reset:()=>enterOnFoot(),snapshot:stats};
  function animate(now) {
    requestAnimationFrame(animate);verificarDpr();const elapsed=(now-last)/1000;last=now;if(paused||menuAberto||helpOpen||pauseOpen||contextLost)return;
    accumulator+=Math.min(elapsed,.25);let steps=0;
    while(accumulator>=1/60 && steps++<15) {
      if(!overview){if(vehicle?.occupied)vehicle.update(1/60);else{player.update(1/60);waterRuntime?.update(1/60);}}
      if(trafficEnabled){simulation.update(1/60,overview?null:player.feet);physics.updateCars(simulation);}physics.world.step();accumulator-=1/60;
    }
    if(maxFpsAtual>0&&now-lastRender<1000/maxFpsAtual)return;
    const dt=Math.min((now-lastRender)/1000,.25);lastRender=now;const cpuStart=performance.now();visualLife?.update(dt);if(overview)orbit.update();else if(!cameraModos.update(dt,alvoCamera(),{veiculoOcupado:Boolean(vehicle?.occupied),posAvatar:player.feet,batidaRecebida:vehicle?.consumirBatidaRecebida?.()??null,modoAgua:waterRuntime?.mode??null,batidaRecebidaPedestre:passoDetectorBatidaPedestre(batidaPedestre,{carros:simulation.cars,posJogador:player.feet,dt,ativo:trafficEnabled&&!vehicle?.occupied&&cameraModos.mode!=='top-down'&&(!waterRuntime||waterRuntime.mode==='A PÉ')})})){if(vehicle?.occupied){vehicle.syncCamera(dt);const shakeOff=cameraModos.deslocamentoBobMundo();camera.position.x+=shakeOff[0];camera.position.y+=shakeOff[1];camera.position.z+=shakeOff[2];cameraModos.aplicarShakeVeiculo();}else{player.syncCamera();const bob=cameraModos.deslocamentoBobMundo();camera.position.x+=bob[0];camera.position.y+=bob[1];camera.position.z+=bob[2];}}view.update(dt);
    streamTimer-=dt;if(streamTimer<=0){const interesse=topDown.active?new THREE.Vector3(...alvoCamera()):camera.position;city.controller.update(interesse);streamTimer=.5;}
    minimapaTimer-=dt;if(minimapaTimer<=0){minimapaTimer=.1;camera.getWorldDirection(direcaoCamera);const posHud=vehicle?.occupied?vehicle.snapshot().position:player.feet,rumoHud=Math.atan2(direcaoCamera.x,-direcaoCamera.z);minimapa.update({jogador:posHud,headingRad:rumoHud,objetivo:objetivo.snapshot()?.etapa??null});bussola.update({jogador:posHud,headingRad:rumoHud});objetivo.update({jogador:posHud,headingRad:rumoHud,trafego:trafficEnabled,sinalPedestre:simulation.pedestrianGreen});salvarMissaoThrottled();}
    renderInfo.beginFrame(renderer.info);renderer.render(scene,camera);renderInfo.endFrame(renderer.info);perf.push(dt*1000,performance.now()-cpuStart);frames++;frameSeconds+=dt;
    const decisaoQualidade=(document.hasFocus()&&document.visibilityState==='visible')?qualidadeAdaptativa.push(dt*1000,now):{changed:false};/* sem foco o navegador estrangula o rAF (~1 Hz medido): não é custo do jogo e não pode baixar a resolução */if(decisaoQualidade.changed)aplicarPixelRatio(decisaoQualidade.escala);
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
  const aoRedimensionar=()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();ultimoDpr=devicePixelRatio;reaplicarPixelRatio();};addEventListener('resize',aoRedimensionar);addEventListener('orientationchange',aoRedimensionar);visualViewport?.addEventListener('resize',aoRedimensionar);
} catch(error) {boot.falhar(error);console.error(error);}
