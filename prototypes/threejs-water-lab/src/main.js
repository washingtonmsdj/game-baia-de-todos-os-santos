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
import {resolverRedeAutoral} from './simulation/fiacaoRedeAutoral.js';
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
import {criarObjetivoTutorial,carregarRotaMissao} from './objetivoTutorial.js';
import {carregarMarcos,resumoMarcos} from './marcosReais.js';
import {carregarUrbanSliceRelease} from './urbanSliceRelease.js';
import {carregarRedeCalcada,prepararFonteCalcada} from './simulation/sidewalkSource.js';
import {carregarCrossingGeometry,criarMeshesCrossing,resumoCrossingGeometry} from './crossingGeometry.js';
import {carregarCurbAuthoring,aplicarCurbCollision,criarMeshesCurb} from './curbCollision.js';
import {carregarRuasAutorais,carregarRecortePreparado,aplicarRecortePreparado,aplicarAuthoredStreets,criarObjetoAuthoredStreets,ligarColisaoStreaming,amostradorPista,amostradorMalhas,camadasFisicas} from './authoredStreets.js';
import {createBootScreen} from './bootScreen.js';
import {createStartScreen,decidirAutostart,storageDaSessao} from './telaInicio.js';
import {lerSaveMissaoDetalhado,resolverPosicaoRestore,gravarSaveMissao,limparSaveMissao,montarSaveMissao,resumoSaveMissao} from './saveMissao.js';
import {createHelpScreen} from './helpScreen.js';
import {createPauseMenu,defaultSettings,loadSettings,parametrosCameraDeSettings} from './pauseMenu.js';
import {createAdaptiveQuality,tierCeu} from './qualidadeAdaptativa.js';
import {createPixelRatioState} from './pixelRatioAtual.js';
import {createTopDownCamera,createPlayerAvatar} from './cameraTopDown.js';
import {criarCameraModos,criarRaycastRapier} from './cameraModos.js';
import {modoPorNome} from './cameraVocabulario.js';
import {criarDetectorBatidaPedestre,passoDetectorBatidaPedestre,snapshotDetectorBatidaPedestre} from './batidaPedestreCore.js';
import RAPIER from '../vendor/rapier3d-compat/rapier.es.js';
import {createVisualLife} from './visualLife.js';
import {createClimaAudio} from './climaAudio.js';
import {createAudioBus,instalarUnlockPorGesto} from './audioBus.js';
import {criarCeuThree,ocultarCeuLegado,criarHookFogSetorCeu} from './ceu-three.mjs';
import {criarSombraSol,marcarSombras,resolverFlagSombra} from './sombra-three.mjs';
import {criarCicloDia,atualizarCicloDia,avancarCicloDia,estadoCeuDoCiclo,resumoCicloDia,HORA_PADRAO_JOGAVEL,HORA_VITRINE_DOURADA} from './ceu-core.mjs';
import {criarContratoRestore} from './restoreStreamingCore.mjs';
import {criarCeuSpike} from './ceu-spike-three.mjs';
import {CANDIDATE_RAIOS_LENTE} from './raios-lente-core.mjs';
import {coresLuzesComAbsorcao} from './submerso-core.mjs';
import {avaliarOrcamentoStreaming,medicaoDeStats} from './runtime/streamingOrcamentoCore.mjs';
import './styles.css';

const loading=document.querySelector('#loading');
let boot,menu,menuAberto=true,entrarNoJogo=()=>{},autostart=false,storageSessao=null;
try {
// Tela de boot: etapas nomeadas + progresso ponderado + erro com dica
// e retry. Exposta desde ja para smoke ler etapa/erro mesmo se o boot
// morrer antes de __ALL_SAINTS__ existir.
// Timeout duro por etapa (sem progresso, aborta fetch travado).
// ?bootTimeoutMs= troca o prazo de todas as etapas p/ smoke forcado.
const bootTimeoutMs=Number(new URLSearchParams(location.search).get('bootTimeoutMs'));
boot=createBootScreen(loading,{onRetry:()=>location.reload(),timeoutMs:bootTimeoutMs>0?bootTimeoutMs:null});
window.__ALL_SAINTS_BOOT__=boot;
// Tela de inicio (lane 7): menu inline no index.html pinta antes do
// grafo de modulos; o mundo pre-carrega atras dele e a simulacao so
// anda depois do Jogar. ?autostart=1/webdriver pula (smokes), com
// motivo no snapshot; ?menu=1 forca o menu.
// Autostart = somente-leitura (C4): um unico storage de sessao para menu,
// pausa, camera, objetivo e save. Automacao le o perfil, nunca grava
// (perfil limpo do canonico continua limpo apos o boot).
autostart=decidirAutostart({search:location.search,webdriver:Boolean(navigator.webdriver)}).autostart;
storageSessao=storageDaSessao((()=>{try{return localStorage;}catch{return null;}})(),autostart);
menu=createStartScreen(document.querySelector('#tela-inicio'),{boot,storage:storageSessao,onRetry:()=>location.reload(),onJogar:(entrada)=>entrarNoJogo(entrada)});
menuAberto=!autostart;
window.__ALL_SAINTS_MENU__=menu;
} catch(error) {
  // C3: sem menu/boot nao ha quem mostre erro — o shim inline mostra
  // o mesmo bloco [data-menu-erro] com retry (fonte unica no index).
  window.__ALL_SAINTS_MENU_ERRO_PRE__?.('inicio');
  console.error(error);
  throw error;
}
try {
  const params=new URLSearchParams(location.search);
  // Paralelismo de boot (lane5 r5) + timeout real (C2): cargas
  // independentes disparam cedo via boot.prefetch, que registra um
  // AbortController por etapa desde a criacao; timeout da etapa e
  // boot.falhar abortam o download em voo, nao so a corrida. Os awaits
  // de costa/curbs/crossings rodam dentro de boot.executar, com
  // fallback declarado no resumo (degradado nomeado, nao hang mudo).
  // Chao/cidade ainda sem signal (passo 2 do C2, pos-streaming).
  const carMetadataPromise=boot.prefetch('veiculo-meta',async(fetchSinal)=>(await fetchSinal('/assets/vehicles/car-v14.json')).json());
  // Costa autoral opt-in (?costa=1): cais, fundo, píeres B56, saídas da água e
  // terreno sobre o mar recortado, tudo da coastline OSM (candidata, approved:false).
  const costaOptIn=params.get('costa')==='1';
  const costaPromise=costaOptIn?boot.prefetch('costa',(fetchSinal)=>carregarCostaSetores(fetchSinal)):null;
  const npcRealPromise=params.get('npc')==='real'?boot.prefetch('npc-real',(fetchSinal)=>carregarGrafoPedonalReal(fetchSinal)):null;
  const npcCalcadaPromise=params.get('npc')==='calcada'?boot.prefetch('npc-calcada',(fetchSinal)=>carregarRedeCalcada(fetchSinal)):null;
  const curbsPromise=params.get('curbs')==='1'?boot.prefetch('curbs',(fetchSinal)=>carregarCurbAuthoring(fetchSinal)):null;
  const crossingsPromise=(params.get('crossings')==='1'||params.get('npc')==='calcada')?boot.prefetch('crossings',(fetchSinal)=>carregarCrossingGeometry(fetchSinal)):null;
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
  // Streaming autoral (onda 2 nº 9, fiacao I1): ruas/costa por setor a
  // partir do spawn; ?streaming=0 = carga total declarada no snapshot.
  const streamingAutoral=params.get('streaming')!=='0';
  // Ruas como dados: rede viaria gerada pelo pipeline, revalidada no runtime.
  // Falha e declarada no snapshot (loaded:false); spawn do veiculo cai para
  // a projecao na rota, sem posicao inventada e sem aprovar terrain_review.
  // Chao (surfaces.json) e cidade (GLBs dos setores) nao dependem das
  // redes: disparam agora, em paralelo com a etapa 'redes', e sao
  // aguardados nas etapas 'chao'/'cidade'. Progresso da cidade fica
  // bufferizado ate a etapa dela para nao trocar o rotulo no meio.
  let progressoCidadePendente=null,cidadeEtapaAtiva=false;
  const groundSurfacePromise=loadGroundSurface();groundSurfacePromise.catch(()=>{});
  const cityPromise=loadOfficialCity({onProgress:p=>{progressoCidadePendente=p;if(cidadeEtapaAtiva)boot.progressoCidade(p.loaded,p.total);}});cityPromise.catch(()=>{});
  const [roadNetwork,signalGate,marcosReais,ruasAutorais,rotaMissao]=await boot.executar('redes',async()=>{
    const redePromise=carregarRoadNetwork(fetch.bind(window));
  // Semaforo como dado: signal-nodes revalidado contra o slice vigente
  // (fases, endpoints e sha de proveniencia). Invalido/velho = fallback
  // declarado; valido com ped_phase_ok=false fecha a entrada pedonal.
    const [rede,gate,marcos,ruas,rota]=await Promise.all([redePromise,carregarSignalNodes(fetch.bind(window),{config,configSha256}),carregarMarcos(fetch.bind(window)),ruasOptIn?carregarRuasAutorais(fetch.bind(window),{rede:params.get('rede')!=='0',streaming:streamingAutoral,posicaoInicial:config.spawn}):{doc:null,resumo:{loaded:false,erro:null}},carregarRotaMissao(fetch.bind(window))]);
    if(ruas.doc&&ruas.resumo.fonte==='rede')ruas.recorte=await carregarRecortePreparado(fetch.bind(window),'/data/authored-streets/network/glb-clip.json');
    return [rede,gate,marcos,ruas,rota];
  });
  // Rotas IA pelo grafo: tour de cada carro nasce de caminhoMaisCurto sobre a
  // rede validada; o loop do slice vira fixture (inicio/aproximacao/semaforo).
  // Rede ausente/invalida ou sem caminho = fallback declarado para os loops,
  // sem aprovar terrain_review.
  const rotasIa=roadNetwork.resumo.loaded?gerarRotasIa(roadNetwork.rede,{ordem:config.routes.map(r=>r.id)}):{rotas:[],resumo:{fonte:'fallback-loops-slice',rotas:[],erro:roadNetwork.resumo.erro??'rede nao carregada'}};
  const configSimulacao=rotasIa.rotas.length?{...config,routes:rotasIa.rotas}:config;
  const carMetadata=await boot.executar('veiculo-meta',()=>carMetadataPromise);
  let scene,camera,renderer,luzSol=null,luzHemisferio=null;const corBaseSol=0xfff0d5,corBaseHemi=0xd6ebff;let absorcaoLuzesAtiva=false;
  await boot.executar('renderer',()=>{
    scene=new THREE.Scene();scene.background=new THREE.Color(0xbdd5e0);scene.fog=new THREE.Fog(0xbdd5e0,170,650);
    camera=new THREE.PerspectiveCamera(68,innerWidth/innerHeight,.08,1100);
    renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
    renderer.setPixelRatio(Math.min(devicePixelRatio,manifest.settings.render.max_pixel_ratio));renderer.setSize(innerWidth,innerHeight);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled=false;document.querySelector('#app').appendChild(renderer.domElement);
    luzHemisferio=new THREE.HemisphereLight(corBaseHemi,0x726954,2.5);scene.add(luzHemisferio);luzSol=new THREE.DirectionalLight(corBaseSol,2.8);luzSol.position.set(-80,200,-100);scene.add(luzSol);scene.add(luzSol.target);
  });
  const groundSurface=await boot.executar('chao',()=>groundSurfacePromise);configureGroundSurface(groundSurface);
  // Cidade: progresso por setor renova o prazo; setor travado sem
  // nenhum progresso estoura o timeout e aborta os fetches em voo.
  const city=await boot.executar('cidade',async()=>{cidadeEtapaAtiva=true;if(progressoCidadePendente)boot.progressoCidade(progressoCidadePendente.loaded,progressoCidadePendente.total);return cityPromise;});scene.add(city.object);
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
  if(costaOptIn){const r=await boot.executar('costa',()=>costaPromise).catch(e=>({costa:null,erro:String(e?.message??e)}));costa=r?.costa??null;costaResumo={...costaResumo,loaded:Boolean(costa),erro:r?.erro??null,setores:r?.setores?.length??0,approved:false};
    if(costa){configureWaterQuery(costa.isWater);configureGroundSurface(comporChaoComCosta(groundSurface,costa));
      // depois do recorte preparado das ruas (indices do bake valem para a malha original)
      costaResumo.recorteCena=recortarCenaPelaCosta(city.object,costa,THREE);costaObjeto=criarObjetoCosta(THREE,costa,{streaming:streamingAutoral,posicaoInicial:config.spawn});scene.add(costaObjeto);costaResumo.objeto=costaObjeto.userData.stats;costaResumo.streaming=costaObjeto.userData.streaming.stats();costaResumo.recorteSetores=0;
      const hooksAntesCosta=city.controller.sectorHooks;city.controller.setSectorHooks({onLoaded:(entry,sectorScene)=>{hooksAntesCosta?.onLoaded?.(entry,sectorScene);costaResumo.recorteSetores+=recortarCenaPelaCosta(sectorScene,costa,THREE).malhas;},onUnloaded:entry=>hooksAntesCosta?.onUnloaded?.(entry)});}}
  // Água experimental opt-in (?water=1): evita duplicar a superfície oficial
  // e o custo da malha no slice urbano até a validação visual no waterfront.
  const waterEnabled=params.get('water')==='1';
  // Som ambiente opt-in (?audio=1): água (com ?water=1) e chuva do
  // clima (lane 3 r10), procedurais, só nascem após gesto do usuário;
  // sem a flag, runtime segue mudo e o snapshot declara o motivo.
  const audioEnabled=params.get('audio')==='1';
  const climaUrl=['dia','crepusculo','nevoa','chuva'].includes(params.get('clima'))?params.get('clima'):params.get('crepusculo')==='1'?'crepusculo':null;
  // Barramento único (audioBus.js): um só AudioContext/master/
  // compressor p/ chuva+água; o main é o dono (cria, injeta nas duas
  // fontes, instala o unlock por gesto uma vez e fecha no dispose).
  // Antes cada fonte criava o próprio contexto e o listener de gesto
  // do clima nunca era removido (resume a cada tecla).
  const settingsAudio=loadSettings(storageSessao);
  const audioBus=createAudioBus({enabled:audioEnabled,muted:settingsAudio.mudo});
  const climaAudio=createClimaAudio({enabled:audioEnabled,muted:settingsAudio.mudo,clima:climaUrl??settingsAudio.clima,bus:audioBus});
  let water=null,waterRuntime=null,aguaMotivo=null;
  // Gesto único destrava o bus e constrói os nós das duas fontes;
  // waterRuntime nasce depois (boot) — se o gesto vier antes, a
  // criação dele abaixo chama unlockAudio com o contexto já vivo.
  const removerUnlockAudio=audioEnabled?instalarUnlockPorGesto(audioBus,{aoDesbloquear:()=>{climaAudio.unlock();waterRuntime?.unlockAudio?.();}}):()=>{};
  const terrainReview=config.status==='terrain_review';
  // Gate de tráfego: em terrain_review o tráfego só liga opt-in (?traffic=1),
  // para prova/smoke, sem fingir que o terreno foi aprovado. Fora de revisão, liga normal.
  const trafficOptIn=params.get('traffic')==='1';
  const trafficEnabled=!terrainReview||trafficOptIn;
  // Viagem origem->destino da IA opt-in (?viagem=1 grafo viario;
  // ?viagem=autoral rede autoral, fiacao abaixo): carro nasce numa origem,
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
  // Trafego/pedestres sobre a rede autoral opt-in (?viagem=autoral,
  // ?npc=autoral, ?carros=N; nucleos no 11/12, decisao unica fail-closed
  // em fiacaoRedeAutoral.js): exige ?ruas=1 com rede global (corredor
  // recusa declarado) e, p/ viagem, trafego ligado; sem gate, fallback
  // tours/slice com motivo no snapshot. approved=false, fora do canonico
  // v0 (npc=calcada, sem viagem autoral) ate decisao formal.
  const pistaAutoral=ruasDoc?amostradorPista(ruasDoc):null;
  const redeAutoral=resolverRedeAutoral({viagem:params.get('viagem'),npc:params.get('npc'),carros:params.get('carros'),ruasOptIn,trafficEnabled,ruasDoc,ruasFonte:ruasResumo.fonte,config,sinais:config.signals,junction:config.junction,marcosDoc:marcosReais,fallbackPedonal:fontePedonal,groundAmostrador:pistaAutoral,dimensoesCarro:carMetadata.dimensions_m});
  const fontePedonalFinal=redeAutoral.fontePedonal??fontePedonal;
  const configViagemFinal=redeAutoral.configViagem?{...configViagem,...redeAutoral.configViagem}:configViagem;
  const simulation=await boot.executar('simulacao',()=>new UrbanSimulation(configViagemFinal,carMetadata.dimensions_m,fontePedonalFinal,signalGate));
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
      const docCurbs=await boot.executar('curbs',()=>curbsPromise);
      const aplicado=aplicarCurbCollision(config,docCurbs);
      configColisao=aplicado.config;
      curbCollision=criarMeshesCurb(THREE,docCurbs);
      curbsResumo={enabled:true,optIn:true,erro:null,renderizadas:curbCollision.renderizadas,...aplicado.resumo};
    }catch(e){curbsResumo={enabled:true,optIn:true,loaded:false,erro:String(e?.message??e)};}
  }
  if(costa){const ap=aplicarCostaColisao(configColisao,costa);configColisao=ap.config;costaResumo.colisao=ap.relatorio;}
  let physics,controls,player;
  await boot.executar('fisica-jogador',async()=>{
    physics=await createUrbanPhysics(configColisao,carMetadata.dimensions_m);
    controls=new PointerLockControls(camera,renderer.domElement);
    player=new UrbanPlayer(camera,controls,physics,configColisao);
  });
  // Colisao/suporte das ruas por setor residente (replay dos ja
  // carregados no boot; setor que entra/sai ganha/perde colliders).
  if(ruasDoc)ruasResumo.colisaoStreaming=ligarColisaoStreaming(ruasDoc,{physics,player});
  if(curbCollision)scene.add(curbCollision.grupo);
  const view=await boot.executar('vista',()=>trafficEnabled?createUrbanView(scene,simulation,config):{update(){}});
  // Minimapa do corredor: geometria do dado carregado (rede viaria
  // valida ou rotas do slice), jogador com rumo da camera, M alterna.
  // Titulo declara o slice real; marco sem coordenada no dado nao entra.
  const minimapa=criarMinimapaCorredor(document.querySelector('#minimapa-corredor'),{config,rede:roadNetwork.resumo.loaded?roadNetwork.rede:null,marcosDoc:marcosReais,authoredDoc:ruasResumo.fonte==='rede'?ruasDoc:null});
  // Bussola de marcos: mesmos marcos reais do minimapa (sem marco
  // inventado), rumo da camera, B alterna (toggle persistido abaixo).
  const bussola=criarBussolaMarcos(document.querySelector('#bussola-marcos'),{corredor:minimapa.corredor});
  // Missao Lacerda->Mercado (onda 2 tarefa 7): etapas 4-6 so com
  // marcos distantes + rota pedonal candidata validada (waypoints,
  // nunca linha reta pela escarpa); sem rota/marcos, tutorial curto
  // com omitidas declaradas no snapshot. O alterna (toggle persistido).
  // Menu recebe o estado real (completa x tutorial) p/ nao prometer
  // elevador-transporte nem Cairu como destino.
  const objetivo=criarObjetivoTutorial(document.querySelector('#objetivo-tutorial'),{corredor:minimapa.corredor,rota:rotaMissao,storage:storageSessao});
  // Paineis de gameplay (M minimapa, B bussola, O objetivo) tem estado
  // proprio persistido, separado do HUD diagnostico de runtime
  // (mostrarHud da pausa so liga/desliga o #runtime-hud). Sem isto,
  // qualquer mudanca de settings sobrescrevia os toggles M/B/O e eles
  // nao sobreviviam ao reload. Autostart le mas nao grava
  // (storageSessao somente-leitura, como o restante da sessao).
  const CHAVE_PAINEIS_HUD='boas-paineis-hud-v1';
  const paineisHudSalvos=(()=>{try{const p=JSON.parse(storageSessao?.getItem(CHAVE_PAINEIS_HUD));return p&&typeof p==='object'?p:{};}catch{return{};}})();
  const estadoPaineisHud=()=>({minimapa:{visible:minimapa.snapshot().visible,modoZoom:minimapa.snapshot().modoZoom},bussola:{visible:bussola.snapshot().visible},objetivo:{visible:objetivo.snapshot().visible}});
  const salvarPaineisHud=()=>{try{storageSessao?.setItem?.(CHAVE_PAINEIS_HUD,JSON.stringify(estadoPaineisHud()));}catch{}};
  if(typeof paineisHudSalvos.minimapa?.visible==='boolean'){minimapa.setVisible(paineisHudSalvos.minimapa.visible);if(paineisHudSalvos.minimapa.visible&&paineisHudSalvos.minimapa.modoZoom==='perto'&&minimapa.snapshot().modoZoom!=='perto')minimapa.toggle();}
  if(typeof paineisHudSalvos.bussola?.visible==='boolean')bussola.setVisible(paineisHudSalvos.bussola.visible);
  if(typeof paineisHudSalvos.objetivo?.visible==='boolean')objetivo.setVisible(paineisHudSalvos.objetivo.visible);
  const alternarPainelHud=painel=>{painel.toggle();salvarPaineisHud();};
  menu.ligarMissao({completa:objetivo.snapshot().completa});
  // Save de missao (lane 7 rodada 3): grava etapa/pontos/posicao a pe
  // a cada troca de etapa ou 2 s, limpa ao concluir; Continuar no menu
  // restaura. Autostart nao restaura (smokes nascem no spawn).
  const saveStorage=storageSessao;
  let missaoSavePronto=false,ultimoSaveMs=0,ultimaEtapaSave=null;
  let ultimoSaveMissao=(()=>{const d=lerSaveMissaoDetalhado(saveStorage);const r=resumoSaveMissao(d.save);return r?{presente:true,...r,restaurado:false}:{presente:false,descartado:d.descartado,motivoDescarte:d.motivo};})();
  const salvarMissaoAgora=()=>{
    // Autostart (smoke/dev) nao grava nem sobrescreve o save do menu.
    if(!missaoSavePronto||menuAberto||autostart)return;
    const snap=objetivo.snapshot();
    if(!snap?.enabled)return;
    // Principal concluida limpa o save, salvo extra opcional em
    // andamento (sair no meio da extra retoma nela).
    if(snap.concluido&&!snap.extraPendente){if(ultimoSaveMissao.presente){limparSaveMissao(saveStorage);ultimoSaveMissao={presente:false,concluida:true};}return;}
    const vsnap=vehicle?.occupied?vehicle.snapshot():null;
    // Contexto aquatico (agua/barco) vem do runtime da agua (SSOT do
    // rotulo); veiculo ocupado manda. Sem runtime, a pe declarado.
    const aguaSave=!vsnap?waterRuntime?.estadoParaSave():null;
    const save=montarSaveMissao({concluidas:snap.concluidas??[],pontos:snap.missao?.pontos??0,posicao:player.feet,headingRad:rumoHudAtual,duracaoMs:snap.duracaoMs??0,contexto:vsnap?'veiculo':aguaSave?.contexto??'ape',veiculoPosicao:vsnap?.position??null,veiculoHeadingRad:vsnap?.heading??null,barcoPosicao:aguaSave?.barcoPosicao??null,barcoHeadingRad:aguaSave?.barcoHeadingRad??null,waypointIndice:snap.waypointIndice??0,eventos:snap.missao?.eventos??null,distanciaPercorridaM:snap.distanciaPercorridaM??0,entregaAtivaMs:snap.missao?.prazo?.entregaAtivaMs??null,sinal:snap.missao?.sinalAvaliacao??null,checkpoint:snap.missao?.checkpoint??null});
    if(save&&gravarSaveMissao(saveStorage,save)){ultimoSaveMs=Date.now();ultimaEtapaSave=snap.etapa?.id??null;ultimoSaveMissao={presente:true,...resumoSaveMissao(save),restaurado:ultimoSaveMissao.restaurado??false,contextoRestaurado:ultimoSaveMissao.contextoRestaurado??null};}
  };
  const salvarMissaoThrottled=()=>{
    if(!missaoSavePronto||menuAberto)return;
    const etapa=objetivo.snapshot()?.etapa?.id??null;
    if(etapa!==ultimaEtapaSave||Date.now()-ultimoSaveMs>=2000)salvarMissaoAgora();
  };
  addEventListener('beforeunload',salvarMissaoAgora);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)salvarMissaoAgora();});
  let minimapaTimer=0,rumoHudAtual=null;const direcaoCamera=new THREE.Vector3();
  // Zebra/rampas drapadas (?crossings=1 ou junto de ?npc=calcada):
  // zebra vira decalque na grade drapada; rampa sem meio-fio medido e
  // omitida com motivo no snapshot, sem lombada inventada. Falha de
  // carga e declarada, nao derruba o boot nem aprova terrain_review.
  const crossingsOptIn=params.get('crossings')==='1';
  const crossingsEnabled=(crossingsOptIn||npcCalcadaEnabled)&&!ruasDoc;
  let crossingGeometry=null,crossingsResumo={enabled:crossingsEnabled,optIn:crossingsOptIn,loaded:false,renderizadas:0,erro:null};
  if(crossingsEnabled){
    try{
      const docCrossings=await boot.executar('crossings',()=>crossingsPromise);
      crossingGeometry=criarMeshesCrossing(THREE,docCrossings);
      scene.add(crossingGeometry.grupo);
      crossingsResumo={enabled:true,optIn:crossingsOptIn,loaded:true,renderizadas:crossingGeometry.renderizadas,erro:null,...resumoCrossingGeometry(docCrossings)};
    }catch(e){crossingsResumo={enabled:true,optIn:crossingsOptIn,loaded:false,renderizadas:0,erro:String(e?.message??e)};}
  }
  // Água exige a costa: spawn e colisão do barco nascem dela
  // (costa.doc.boat.spawn + costa.boat hullClear/resolveBoat/
  // pointBlocked, fonte única build_coast.py). Sem costa (flag
  // ausente ou carga falhou com fallback declarado), a água não
  // sobe e o motivo vai no snapshot — degradado nomeado, nunca
  // boot morto nem spawn inventado. Canônico costa=1+water=1
  // passa spawn/colisão reais e o runtime valida fail-closed.
  if(waterEnabled&&!costa)aguaMotivo=costaOptIn?`costa indisponivel: ${costaResumo.erro??'sem costa'}`:'water=1 exige costa=1 (spawn/colisao do barco da costa)';
  if(waterEnabled&&costa){waterRuntime=await boot.executar('agua',(signal)=>createWaterRuntime(scene,{player,fetchSinal:(url)=>fetch(url,{signal}),world:(()=>{const mundoBase=mundoAguaComCosta(manifest.settings.world,costa);return params.get('raios')==='1'?{...mundoBase,water_rays_lens:{...CANDIDATE_RAIOS_LENTE,enabled:true}}:mundoBase;})(),camera,renderer,audioEnabled,audioBus,boatSpawn:costa.doc?.boat?.spawn??null,boatCollision:costa.boat}));water=waterRuntime.mesh;
    // Gesto durante o boot ja destravou o bus antes de a agua existir:
    // constroi os nos dela agora (contexto vivo, suspensao por origem
    // do menu respeitada pelo garantir dentro do unlock).
    if(audioBus.contexto)waterRuntime.unlockAudio?.();
    if(costaObjeto){waterRuntime.registerSector({id:'costa-espuma',role:'water-core'},costaObjeto);waterRuntime.registerSector({id:'costa-fundo',role:'ground-core',bounds:[[-1450,-17,-1620],[760,8,940]]},costaObjeto);}
    // Causticas no fundo real: hook do loader de setores (replay inclui o
    // ground-core residente ja carregado); unload desregistra o setor.
    const hooksAnteriores=city.controller.sectorHooks;
    city.controller.setSectorHooks({onLoaded:(entry,sectorScene)=>{hooksAnteriores?.onLoaded?.(entry,sectorScene);waterRuntime.registerSector(entry,sectorScene);},onUnloaded:entry=>{hooksAnteriores?.onUnloaded?.(entry);waterRuntime.unregisterSector(entry);}});}
  // Veículo dirigível experimental opt-in (?vehicle=1): spawn derivado da rota
  // Chile, chão só onde há superfície suportada; sem fingir gate do terreno.
  const vehicleEnabled=params.get('vehicle')==='1';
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
  // Isolamento (critico vida #2): decoracao nao derruba o boot. Falha na
  // criacao degrada para sem vida visual DECLARADA (vidaResumo.erro no
  // snapshot/configEfetiva), jogo abre; objetos parciais ja adicionados a
  // cena podem restar (sem handle p/ limpar) - declarado, nao fingido.
  const climaInicial=climaUrl??loadSettings(storageSessao).clima;
  let visualLife=null;
  let ceu=null,tempoCeu=0,cicloDia=null,tempoDesdeIblCiclo=0,ceuSpike=null,sombraSol=null;const sombraFlag=resolverFlagSombra(location.search);const registrarMateriaisSpike=objeto=>{if(ceuSpike?.modo!=='csm2')return;const vistos=new Set();objeto?.traverse?.(no=>{for(const m of[no.material].flat()){if(m&&!vistos.has(m)){vistos.add(m);ceuSpike.registrarMaterial(m);}}});};
  const ceuResumo={optIn:params.get('ceu')!=='0',enabled:false,erro:null,legadoOcultos:0,materiaisFog:0,materiaisFogSetor:0,errosFogSetor:0,erroFogSetor:null,sombraErro:null,toneMapping:params.get('tonemap')??'aces',cicloOptIn:params.get('ciclo')==='1'};
  const vidaResumo={optIn:params.get('vida')!=='0',enabled:false,criacaoMs:null,erro:null,errosTintSector:0,erroTintSector:null};
  if(vidaResumo.optIn){const inicioVida=performance.now();try{visualLife=createVisualLife(scene,{config:configColisao,roadNetwork:roadNetwork.rede,cityObject:city.object,authoredDoc:ruasDoc,authoredFonte:ruasResumo.fonte,lightScale:params.has('luzvida')?Number(params.get('luzvida')):0,clima:climaInicial,sampleGround:(x,z)=>{const autoral=pistaAutoral?pistaAutoral(x,z):null;return Number.isFinite(autoral)?autoral:(player.supported(x,z)?sampleRoadHeight(x,z):null);}});}catch(e){visualLife=null;vidaResumo.erro=String(e?.message??e).slice(0,200);console.error('Vida visual desligada nesta sessao (falha na criacao):',e);}vidaResumo.criacaoMs=Math.round((performance.now()-inicioVida)*10)/10;vidaResumo.enabled=Boolean(visualLife);}
  if(visualLife){const hooksAntesVida=city.controller.sectorHooks;city.controller.setSectorHooks({onLoaded:(entry,sectorScene)=>{hooksAntesVida?.onLoaded?.(entry,sectorScene);try{visualLife.tintSector(sectorScene);}catch(e){vidaResumo.errosTintSector++;vidaResumo.erroTintSector=String(e?.message??e).slice(0,200);}},onUnloaded:entry=>hooksAntesVida?.onUnloaded?.(entry)});}
  // C7: fog de setor novo independente da vida visual (?vida=0 nao
  // pode deixar setor sem fog direcional); closure viva p/ ceu que
  // nasce depois. Residentes cobertos pelo aplicarFogEmObjeto(scene)
  // pos-criacao; hook cobre os futuros. Spike/sombra marcam no mesmo.
  {const hookFogCeu=criarHookFogSetorCeu({obterCeu:()=>ceu,resumo:ceuResumo,aoCarregarSetor:(entry,sectorScene)=>{registrarMateriaisSpike(sectorScene);if(sombraSol)marcarSombras(sectorScene);}});const hooksAntesCeu=city.controller.sectorHooks;city.controller.setSectorHooks({onLoaded:(entry,sectorScene)=>{hooksAntesCeu?.onLoaded?.(entry,sectorScene);hookFogCeu.onLoaded(entry,sectorScene);},onUnloaded:entry=>hooksAntesCeu?.onUnloaded?.(entry)});}
  // Ceu Preetham+IBL+fog direcional+nuvens (ceu-core SSOT, onda 4 A2):
  // padrao ligado (?ceu=0 volta ao gradiente do visualLife p/ A/B;
  // ?ibl=0/?nuvens=0 tiers, ?hora=0..24). Falha degrada DECLARADA p/
  // ceu legado, nao derruba boot. Luzes sao as do main (sem duplicar).
  // Hora (decisão Ordax 2026-12-18): ?hora= explícito vence; menu
  // aberto sem ciclo = vitrine dourada 17h10 (clima dia); jogando/
  // autostart = padrão do preset (dia 16h30). Ao Jogar, entrarNoJogo
  // devolve 16h30. Ciclo opt-in manda na própria hora inicial.
  const horaExplicita=params.has('hora')&&Number.isFinite(Number(params.get('hora')));
  const vitrineDourada=menuAberto&&!horaExplicita&&!ceuResumo.cicloOptIn&&climaInicial==='dia';
  if(ceuResumo.optIn){try{const horaParam=Number(params.get('hora'));ceu=criarCeuThree({scene,renderer,camera,luzSol,luzHemisferio,clima:climaInicial,hora:horaExplicita?horaParam:(vitrineDourada?HORA_VITRINE_DOURADA:null),ibl:params.get('ibl')!=='0',nuvens:params.get('nuvens')!=='0'});ceuResumo.legadoOcultos=ocultarCeuLegado(scene);ceuResumo.materiaisFog=ceu.aplicarFogEmObjeto(scene);ceuResumo.enabled=true;}catch(e){ceu=null;ceuResumo.erro=String(e?.message??e).slice(0,200);console.error('Ceu Preetham desligado nesta sessao (vale legado):',e);}}
  // N1: agua/causticas/espuma leem o MESMO estado do ceu (sem 57 fixo).
  if(ceu)waterRuntime?.definirCeu(()=>ceu.estado());
  // Tone mapping opt-in (?tonemap=aces|agx|neutro; padrao aces de hoje).
  const TONEMAP={aces:THREE.ACESFilmicToneMapping,agx:THREE.AgXToneMapping,neutro:THREE.NeutralToneMapping};
  if(TONEMAP[ceuResumo.toneMapping])renderer.toneMapping=TONEMAP[ceuResumo.toneMapping];else ceuResumo.toneMapping='aces';
  // Ciclo do dia opt-in (?ciclo=1&hora=17.5&velocidade=1), desligado por
  // padrao ate decisao de duracao/inicio; crepusculo vira base dia+17.35.
  if(ceu&&ceuResumo.cicloOptIn){const horaCiclo=Number(params.get('hora')),velCiclo=Number(params.get('velocidade'));cicloDia=criarCicloDia({horaInicial:params.has('hora')&&Number.isFinite(horaCiclo)?horaCiclo:(climaInicial==='crepusculo'?17.35:HORA_PADRAO_JOGAVEL),clima:climaInicial==='crepusculo'?'dia':climaInicial,velocidade:params.has('velocidade')&&Number.isFinite(velCiclo)?velCiclo:1});ceu.aplicarEstado(estadoCeuDoCiclo(cicloDia));}
  // Spike ceu opt-in (?ceuSpike=csm2|atlas|hillaire; ausente=desligado,
  // invalido recusado declarado no snapshot). Custo nao medido nao promove.
  try{ceuSpike=criarCeuSpike({scene,camera,estado:ceu?.estado()??null,flag:location.search});registrarMateriaisSpike(scene);}catch(e){ceuSpike=null;ceuResumo.spikeErro=String(e?.message??e).slice(0,200);console.error('Ceu spike desligado nesta sessao:',e);}
  // C11: sombra real atras de ?sombra=1 (padrao desligado ate
  // medicao no PC); sem ceu, sem sombra declarada. Falha degrada.
  if(sombraFlag.optIn&&ceu){try{marcarSombras(scene);sombraSol=criarSombraSol({scene,renderer,luzSol,habilitada:true});}catch(e){sombraSol=null;ceuResumo.sombraErro=String(e?.message??e).slice(0,200);console.error('Sombra do sol desligada nesta sessao:',e);}}
  // Camera top-down e o PADRAO ao abrir (decisao do dono); C alterna
  // top-down -> terceira -> primeira. Modo/zoom escolhidos ficam salvos
  // (localStorage bay-camera-v1); ?camera=td|tp|fp e ?topdown=0 vencem o salvo.
  // Avatar articulado procedural e o padrao; ?avatar=capsula volta a
  // capsula p/ A/B. Valor invalido cai no articulado com erro declarado
  // no snapshot/configEfetiva (nunca silencioso).
  const avatarParametro=params.get('avatar');
  const avatarTipo=avatarParametro==='capsula'?'capsula':'articulado';
  const avatarErro=avatarParametro&&!['capsula','articulado'].includes(avatarParametro)?`avatar-invalido:${avatarParametro}`:null;
  const avatarJogador=createPlayerAvatar(scene,{tipo:avatarTipo});
  const cameraSalva=(()=>{try{return JSON.parse(storageSessao?.getItem('bay-camera-v1'))||{};}catch{return{};}})();
  const salvarCamera=()=>{try{storageSessao?.setItem?.('bay-camera-v1',JSON.stringify({modo:cameraModos.mode,alturaTopDown:topDown.snapshot().height,distanciaTp:cameraModos.snapshot().distancia,ladoOmbro:cameraModos.ladoOmbro}));}catch{}};
  const topDown=createTopDownCamera({camera,domElement:renderer.domElement,canUseE:()=>!vehicle?.occupied&&!vehicle?.nearPlayer,alturaInicial:cameraSalva.alturaTopDown,onZoom:()=>salvarCamera()});
  let suppressPauseLock=false;
  const alvoCamera=()=>vehicle?.occupied?vehicle.snapshot().position:player.feet;
  // Modos de camera (cameraModos.js): top-down e o padrao de agora; terceira
  // pessoa (estilo GTA) e o modo final; primeira pessoa continua disponivel.
  // C alterna top-down -> terceira -> primeira. ?camera=td|tp|fp escolhe o inicial
  // (?camera=fp e ?topdown=0 continuam valendo como antes).
  const cameraModos=criarCameraModos({camera,topDown,avatar:avatarJogador,raycast:criarRaycastRapier(physics.world,RAPIER,{ignorarCorpo:physics.body}),domElement:renderer.domElement,parametros:{...parametrosCameraDeSettings(loadSettings(storageSessao,defaultSettings({maxFps:manifest.settings.render.max_fps}))),ladoOmbro:cameraSalva.ladoOmbro}});
  if(Number.isFinite(cameraSalva.distanciaTp))cameraModos.setDistancia(cameraSalva.distanciaTp);
  let salvarCameraTimer=0;renderer.domElement.addEventListener('wheel',()=>{clearTimeout(salvarCameraTimer);salvarCameraTimer=setTimeout(salvarCamera,400);},{passive:true});
  const aplicarModoCamera=(modo)=>{if(modo==='top-down'){suppressPauseLock=true;controls.unlock();overview=false;orbit.enabled=false;}else{lastModoAPe=modo;if(modo==='primeira-pessoa')player.syncCamera();}return modo;};
  let lastModoAPe='terceira-pessoa';
  const capturarMouse=()=>{if(document.pointerLockElement||overview||topDown.active||vehicle?.occupied)return;try{const p=renderer.domElement.requestPointerLock?.();p?.catch?.(()=>{});}catch{}};
  // Jogar no menu libera a simulacao; mouse so captura fora do top-down.
  // N2/C3: restore/reset/teleporte so soltam o jogador com os setores
  // de cidade/ruas/costa prontos no destino (ensureReadyAt fail-closed;
  // sistema desligado declara esperado:false -> optOut, nunca silencioso).
  // Restore sobre agua/barco: cidade oficial nao tem ground-cell na
  // baia; dispensa so com destino provado pelo runtime da agua
  // (fail-closed sem runtime/prova). Ruas/costa seguem exigidos.
  // Save em restore (continuar): a prova de barco compara com a pose
  // SALVA do barco, nao com o barco no spawn (senao reprova
  // destino-fora-do-casco). Preenchido em entrarNoJogo, limpo ao sair.
  let saveRestoreAtual=null;
  const contratoRestore=criarContratoRestore([
    {nome:'cidade',ensureReadyAt:(p,o)=>city.controller.ensureReadyAt(p,o),dispensavelEm:['agua','barco']},
    {nome:'ruas',ensureReadyAt:ruasObjeto?.userData?.streaming?.ensureReadyAt,esperado:Boolean(ruasObjeto)},
    {nome:'costa',ensureReadyAt:costaObjeto?.userData?.streaming?.ensureReadyAt,esperado:Boolean(costaObjeto)}],
    {esperados:['cidade'],
     classificarDestino:(p,ctx)=>waterRuntime
       ?waterRuntime.classificarDestinoRestore(p,ctx,ctx==='barco'&&Array.isArray(saveRestoreAtual?.barcoPosicao)?{x:saveRestoreAtual.barcoPosicao[0],z:saveRestoreAtual.barcoPosicao[2],heading:saveRestoreAtual.barcoHeadingRad||0}:null)
       :{ok:false,motivo:'sem-runtime-agua'}});
  let ultimoRestoreStreaming=null;
  const spawnRestore=()=>({x:configColisao.spawn[0],z:configColisao.spawn[2]});
  // Checkpoint da missao (etapa/waypoint alcancado) e o destino do
  // reset/R; sem checkpoint, spawn. Posicao invalida nao teleporta:
  // cai no spawn declarado, nunca em coordenada inventada.
  const destinoReset=()=>{const cp=objetivo.checkpoint?.();const pos=cp?.posicao;return Array.isArray(pos)&&pos.length>=3&&pos.slice(0,3).every(Number.isFinite)?{posicao:pos,destino:{x:pos[0],z:pos[2]},checkpoint:true,etapaId:cp.etapaId??null}:{posicao:configColisao.spawn,destino:spawnRestore(),checkpoint:false,etapaId:null};};
  const teleportarCheckpoint=d=>{if(!d.checkpoint)return null;const r=resolverPosicaoRestore(d.posicao,{suportado:(x,z)=>player.supported(x,z),alturaChao:(x,z)=>{const a=pistaAutoral?pistaAutoral(x,z):null;return Number.isFinite(a)?a:sampleRoadHeight(x,z);},spawn:configColisao.spawn});const [sx,sy,sz]=r.posicao;player.physics.body.setTranslation({x:sx,y:sy+.82,z:sz},true);player.physics.body.setNextKinematicTranslation({x:sx,y:sy+.82,z:sz});player.velocityY=0;player.keys?.clear?.();player.syncCamera();return r;};
  entrarNoJogo=async(entrada)=>{
    missaoSavePronto=true;
    // Vitrine -> jogável: sai da hora dourada do menu p/ 16h30.
    if(vitrineDourada&&ceu&&!cicloDia)ceu.definirHora(HORA_PADRAO_JOGAVEL,{clima:climaInicial});
    if(entrada?.modo==='continuar'&&entrada.save){
      const svPre=entrada.save;
      // Destino do preparo: barco usa a pose salva do barco (a prova
      // e o streaming miram onde o barco vai nascer), veiculo idem.
      const posDestino=svPre.contexto==='veiculo'&&Array.isArray(svPre.veiculoPosicao)?{x:svPre.veiculoPosicao[0],z:svPre.veiculoPosicao[2]}:svPre.contexto==='barco'&&Array.isArray(svPre.barcoPosicao)?{x:svPre.barcoPosicao[0],z:svPre.barcoPosicao[2]}:(Array.isArray(svPre.posicao)?{x:svPre.posicao[0],z:svPre.posicao[2]}:spawnRestore());
      const contextoRestore=svPre.contexto==='barco'?'barco':svPre.contexto==='agua'?'agua':'terra';
      saveRestoreAtual=svPre;
      const preparo=await contratoRestore.prepararComFallback(posDestino,spawnRestore(),{contexto:contextoRestore}).finally(()=>{saveRestoreAtual=null;});
      ultimoRestoreStreaming={tipo:'continuar',contexto:preparo.contexto??contextoRestore,ok:preparo.ok,usouFallback:Boolean(preparo.usouFallback),motivo:preparo.motivo??null,falhas:preparo.falhas??[],prontos:preparo.prontos??[],ausentes:preparo.ausentes??contratoRestore.ausentes,optOuts:preparo.optOuts??contratoRestore.optOuts,optOutsCondicionais:preparo.optOutsCondicionais??preparo.destinoFalhou?.optOutsCondicionais??[],destinoProvado:preparo.destinoProvado??preparo.destinoFalhou?.destinoProvado??null};
      if(!preparo.ok){ultimoSaveMissao={presente:true,...resumoSaveMissao(entrada.save),restaurado:false,motivoRestore:preparo.motivo,restoreStreaming:ultimoRestoreStreaming};menuAberto=false;accumulator=0;last=performance.now();if(cameraModos.mode!=='top-down')capturarMouse();return;}
      const restaurado=objetivo.restaurar(entrada.save);
      if(restaurado){
        // Rodada 4: save dirigindo retoma dentro do carro (posicao/
        // rumo salvos, velocidade zero); sem veiculo no mundo ou se
        // entrar falhar, cai para a posicao a pe declarando no snapshot.
        let contextoRestaurado='ape';
        const sv=entrada.save;
        let restoreVeiculo=null;
        if(!preparo.usouFallback&&sv.contexto==='veiculo'&&vehicle&&Array.isArray(sv.veiculoPosicao)){
          // V4: posicao salva nunca entra direto no estado; restaurar()
          // valida chao/obstaculo/trafego e cai p/ spawn declarado.
          restoreVeiculo=vehicle.restaurar(sv.veiculoPosicao,sv.veiculoHeadingRad);
          if(restoreVeiculo.ok){
            const [vx,vy,vz]=restoreVeiculo.posicao;
            player.physics.body.setTranslation({x:vx,y:vy+.82,z:vz},true);
            player.physics.body.setNextKinematicTranslation({x:vx,y:vy+.82,z:vz});
            player.velocityY=0;player.keys?.clear?.();
            contextoRestaurado=vehicle.entrar({forcar:true}).ok?'veiculo':'ape-fallback';
          }else contextoRestaurado='ape-fallback';
        }
        // Restore aquatico: runtime prova o destino de novo e so
        // posiciona (nadando/a bordo) com prova ok; sem prova cai no
        // ramo a pe declarado (ape-fallback), sem mutacao aquatica.
        let restoreAgua=null;
        if(!preparo.usouFallback&&(sv.contexto==='agua'||sv.contexto==='barco')&&waterRuntime){
          restoreAgua=waterRuntime.restaurarContexto(sv);
          if(restoreAgua.ok){contextoRestaurado=restoreAgua.contextoRestaurado;player.syncCamera();}
          else contextoRestaurado='ape-fallback';
        }
        let rumoRestaurado=false;
        let restoreApe=null;
        if(contextoRestaurado!=='veiculo'&&contextoRestaurado!=='agua'&&contextoRestaurado!=='barco'){
          // C5: posicao a pe so vale com suporte no dado carregado;
          // y divergente nasce no chao amostrado, sem suporte no spawn.
          restoreApe=resolverPosicaoRestore(preparo.usouFallback?configColisao.spawn:sv.posicao,{suportado:(x,z)=>player.supported(x,z),alturaChao:(x,z)=>{const a=pistaAutoral?pistaAutoral(x,z):null;return Number.isFinite(a)?a:sampleRoadHeight(x,z);},spawn:configColisao.spawn});
          const [sx,sy,sz]=restoreApe.posicao;
          player.physics.body.setTranslation({x:sx,y:sy+.82,z:sz},true);
          player.physics.body.setNextKinematicTranslation({x:sx,y:sy+.82,z:sz});
          player.velocityY=0;player.keys?.clear?.();player.syncCamera();
          // Rumo a pe salvo (headingRad do HUD): yaw da camera e
          // -heading (convencao atan2(dir.x,-dir.z)); top-down gira
          // pelo rotate() proprio. Sem heading salvo, declara false.
          if(Number.isFinite(sv.headingRad)){
            camera.rotation.order='YXZ';camera.rotation.y=-sv.headingRad;
            if(topDown.active)topDown.rotate(-sv.headingRad-topDown.snapshot().yaw);
            rumoRestaurado=true;
          }
          if(preparo.usouFallback)contextoRestaurado='ape-fallback-streaming';
          else if(sv.contexto==='veiculo'&&contextoRestaurado==='ape')contextoRestaurado='ape-sem-veiculo';
        }
        ultimaEtapaSave=restaurado.etapa?.id??null;
        ultimoSaveMissao={presente:true,...resumoSaveMissao(entrada.save),restaurado:true,contextoRestaurado,rumoRestaurado,restoreVeiculo,restoreAgua,restoreApe,restoreStreaming:ultimoRestoreStreaming};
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
  let helpOpen=false,pauseOpen=false,wasLockedBeforePause=false,contextLost=false;
  // Ciclo de vida do audio = mesmo predicado que pausa o loop (animate):
  // menu inicial, pausa, ajuda, aba oculta ou WebGL perdido suspendem o
  // barramento unico (origens clima/agua contam separadas); voltar
  // retoma. Idempotente nos modulos (so age na
  // transicao), entao o animate chama a cada frame e nenhuma transicao
  // (toggle, Jogar, pointer lock) precisa lembrar de avisar o audio.
  const sincronizarAudio=()=>{
    if(paused||menuAberto||helpOpen||pauseOpen||contextLost){
      climaAudio.suspender();waterRuntime?.suspenderAudio();
    }else{
      climaAudio.retomar();waterRuntime?.retomarAudio();
    }
  };
  sincronizarAudio(); // menu inicial: gesto no menu nao nasce tocando
  // Configuracoes do menu de pausa aplicadas de verdade: teto de
  // pixelRatio por qualidade, teto de FPS do animate, FOV da camera,
  // sensibilidade do PointerLockControls, mudo do som da agua e
  // visibilidade do HUD de runtime. Persistidas no navegador.
  let maxFpsAtual=manifest.settings.render.max_fps;
  let sensibilidadeBase=1; // settings mandam na base; mira multiplica por frame
  // Qualidade automatica: escala de pixelRatio sobre o teto do
  // manifesto, ajustada pelo FPS real (nucleo puro com histerese).
  // Manual (baixa/media/alta) continua fixa como antes.
  const qualidadeAdaptativa=createAdaptiveQuality({targetFps:manifest.settings.render.max_fps});
  // Tier do ceu na mesma regua do adaptativo (item 8); mapa de sombra
  // so muda quando a sombra real estiver ligada (item 6).
  const aplicarTierCeuMain=tier=>{const t=ceu?.aplicarTierCeu(tier)||tier;if(t){waterRuntime?.definirQualidadeEfeitos?.(t);if(sombraSol)sombraSol.aplicarMapaSombra(t.mapaSombra);else if(luzSol?.shadow&&renderer.shadowMap.enabled){luzSol.shadow.mapSize.setScalar(t.mapaSombra);luzSol.shadow.map?.dispose();luzSol.shadow.map=null;}}return t;};
  aplicarTierCeuMain(qualidadeAdaptativa.tierCeu());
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
    if(s.qualidade==='automatica'){qualidadeAdaptativa.setEnabled(true);aplicarPixelRatio(qualidadeAdaptativa.escala());aplicarTierCeuMain(qualidadeAdaptativa.tierCeu());}
    else{qualidadeAdaptativa.setEnabled(false);aplicarTierCeuMain(tierCeu(s.qualidade==='baixa'?'media':s.qualidade==='media'?'media-alta':'alta'));
      const tetoPixel={baixa:.75,media:1,alta:manifest.settings.render.max_pixel_ratio}[s.qualidade]??manifest.settings.render.max_pixel_ratio;
      pixelRatioAtual.aplicarManual(tetoPixel);reaplicarPixelRatio();}
    maxFpsAtual=s.maxFps;camera.fov=s.fov;camera.updateProjectionMatrix();
    sensibilidadeBase=s.sensibilidade;controls.pointerSpeed=sensibilidadeBase*cameraModos.fatorSensibilidadeMira;waterRuntime?.setAudioMuted?.(s.mudo);climaAudio.setMuted(s.mudo);
    // mostrarHud e so o HUD diagnostico de runtime; os paineis de
    // gameplay (M/B/O) tem toggles proprios persistidos e nao sao
    // sobrescritos por mudanca de settings.
    document.querySelector('#runtime-hud').style.display=s.mostrarHud?'':'none';
    cameraModos.setParametros(parametrosCameraDeSettings(s));
    if(!climaUrl)visualLife?.setClima?.(s.clima); // ?clima=/?crepusculo=1 vencem a sessao
    if(cicloDia&&ceu){cicloDia=atualizarCicloDia(cicloDia,{clima:(climaUrl??s.clima)==='crepusculo'?'dia':(climaUrl??s.clima)});ceu.aplicarEstado(estadoCeuDoCiclo(cicloDia));}else ceu?.definirClima(climaUrl??s.clima);
    climaAudio.setClima(climaUrl??s.clima);
  };
  // Menu de pausa criado ANTES da ajuda de proposito: o listener de
  // Esc dele roda primeiro e, com a ajuda aberta, nao alterna — um Esc
  // fecha so a ajuda, sem abrir/fechar a pausa no mesmo toque.
  let help;
  const pauseMenu=createPauseMenu(document.querySelector('#pause-menu'),{button:document.querySelector('#pause-btn'),defaults:defaultSettings({maxFps:manifest.settings.render.max_fps}),storage:storageSessao,audioLigado:audioEnabled,isBlocked:()=>menuAberto||helpOpen,onSettings:aplicarConfiguracoes,onRestart:()=>{resetComStreaming();},onHelp:()=>help.open(),onToggle:open=>{pauseOpen=open;if(open){if(controls.isLocked)wasLockedBeforePause=true;controls.unlock();accumulator=0;last=performance.now();}else if(wasLockedBeforePause&&!overview&&!topDown.active&&!vehicle?.occupied){wasLockedBeforePause=false;controls.lock();}else wasLockedBeforePause=false;}});
  const helpScreen=createHelpScreen(document.querySelector('#help-screen'),{button:document.querySelector('#help-btn'),isBlocked:()=>menuAberto,modes:{terrainReview,traffic:trafficEnabled,vehicle:vehicleEnabled,water:waterEnabled,audio:audioEnabled,npcReal:npcRealEnabled,npcCalcada:npcCalcadaEnabled,viagem:viagemOptIn||params.get('viagem')==='autoral'},onToggle:open=>{helpOpen=open;if(open)controls.unlock();}});
  help=helpScreen;
  // V3: E so entra/sai com jogo liberado (sem menu/pausa/ajuda/overview,
  // fora do top-down e fora da agua, onde E e 'subir'). Sem isto o
  // adaptador e fail-closed e o E nunca funcionaria.
  vehicle?.definirPodeInteragir(()=>!menuAberto&&!helpOpen&&!pauseOpen&&!overview&&cameraModos.mode!=='top-down'&&(!waterRuntime||waterRuntime.mode==='A PÉ'));
  // C5: F/R/barco da agua so com jogo liberado (sem menu/ajuda/pausa/
  // overview e fora do veiculo); sem injecao o runtime e fail-closed.
  waterRuntime?.definirPodeInteragir(()=>!menuAberto&&!helpOpen&&!pauseOpen&&!overview&&!vehicle?.occupied);
  // Ombro/mira (19A): entrada V/botao direito vive em cameraModos.js
  // (entradaOmbroMira, fail-closed sem pointer lock/pausa/agua/veiculo);
  // ao main restam persistir ladoOmbro apos o V (listener registrado
  // depois do de cameraModos, logo le o lado ja trocado), o reticulo
  // DOM e a sensibilidade base x fatorSensibilidadeMira por frame.
  addEventListener('keydown',e=>{if(e.code==='KeyV'&&!e.repeat&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!menuAberto&&!helpOpen&&!pauseOpen)salvarCamera();});
  const reticuloMira=document.createElement('div');reticuloMira.id='reticulo-mira';reticuloMira.setAttribute('aria-hidden','true');
  reticuloMira.style.cssText='position:fixed;left:50%;top:50%;width:18px;height:18px;transform:translate(-50%,-50%);pointer-events:none;z-index:12;display:none;background:linear-gradient(#fff,#fff) center/2px 18px no-repeat,linear-gradient(#fff,#fff) center/18px 2px no-repeat;filter:drop-shadow(0 0 2px #000)';
  document.body.appendChild(reticuloMira);
  const atualizarReticuloMira=()=>{reticuloMira.style.display=cameraModos.reticuloVisivel&&!menuAberto&&!helpOpen&&!pauseOpen&&!overview?'':'none';controls.pointerSpeed=sensibilidadeBase*cameraModos.fatorSensibilidadeMira;};
  missaoSavePronto=true;
  // Rodada 5: opções do menu inicial (qualidade/câmera/bob-shake) no
  // mesmo schema da pausa; aplicar via pauseMenu.setSettings mantém
  // uma fonte só. ?camera=/?topdown=0 vencem o modo salvo nesta sessão.
  menu.ligarOpcoes(({settings,cameraModo})=>{pauseMenu.setSettings(settings);
    if(params.has('camera')||params.get('topdown')==='0')return;
    const modo=cameraModo==='terceira'?'terceira-pessoa':cameraModo==='primeira'?'primeira-pessoa':cameraModo;
    if(modo&&modo!==cameraModos.mode){aplicarModoCamera(cameraModos.set(modo,alvoCamera()));salvarCamera();}});
  // Esc com o mouse capturado nao chega como keydown (o navegador sai
  // do pointer lock): a perda do lock abre a pausa. Desbloqueios
  // intencionais (ajuda aberta, vista do circuito, pausa ja aberta)
  // nao reabrem nada.
  document.addEventListener('pointerlockchange',()=>{if(suppressPauseLock){suppressPauseLock=false;return;}if(!document.pointerLockElement&&!pauseOpen&&!helpOpen&&!overview&&!topDown.active&&!vehicle?.occupied){wasLockedBeforePause=true;pauseMenu.open();}});
  // Reset (R/pausa/botao) tambem passa pelo contrato: sem setor pronto
  // no spawn, nao reseta e declara em ultimoRestoreStreaming.
  async function resetComStreaming(){const d=destinoReset();const preparo=await contratoRestore.preparar(d.destino);ultimoRestoreStreaming={tipo:'reset',destino:d.checkpoint?'checkpoint':'spawn',etapaId:d.etapaId,ok:preparo.ok,usouFallback:false,motivo:preparo.motivo??null,falhas:preparo.falhas??[],prontos:preparo.prontos??[],ausentes:preparo.ausentes??contratoRestore.ausentes,optOuts:preparo.optOuts??contratoRestore.optOuts};if(!preparo.ok)return false;overview=false;orbit.enabled=false;if(vehicle?.occupied&&!d.checkpoint)vehicle.reset();else{if(vehicle?.occupied){const saida=vehicle.sair({forcar:true});if(!saida.ok){vehicle.reset();return true;}}player.reset();ultimoRestoreStreaming.checkpointRestore=teleportarCheckpoint(d);}return true;}
  async function enterOnFoot(lock=false) {const d=destinoReset();const preparo=await contratoRestore.preparar(d.destino);ultimoRestoreStreaming={tipo:'reset',destino:d.checkpoint?'checkpoint':'spawn',etapaId:d.etapaId,ok:preparo.ok,usouFallback:false,motivo:preparo.motivo??null,falhas:preparo.falhas??[],prontos:preparo.prontos??[],ausentes:preparo.ausentes??contratoRestore.ausentes,optOuts:preparo.optOuts??contratoRestore.optOuts};if(!preparo.ok)return false;overview=false;orbit.enabled=false;if(vehicle?.occupied){const saida=vehicle.sair({forcar:true});if(!saida.ok)vehicle.reset();}player.reset();ultimoRestoreStreaming.checkpointRestore=teleportarCheckpoint(d);if(lock){if(topDown.active)sairTopDown();capturarMouse();}return true;}
  document.querySelector('#play').onclick=()=>enterOnFoot(true);
  document.querySelector('#overview').onclick=()=>{if(overview){enterOnFoot();return;}if(topDown.active)sairTopDown();controls.unlock();overview=true;orbit.enabled=true;orbit.target.fromArray(config.junction);camera.position.copy(orbit.target).add(new THREE.Vector3(-35,65,70));camera.lookAt(orbit.target);};
  document.querySelector('#reset').onclick=()=>enterOnFoot();
  renderer.domElement.addEventListener('click',()=>{if(!menuAberto&&!pauseOpen&&!helpOpen)capturarMouse();});
  let veiculoOcupadoAntes=false;addEventListener('keydown',e=>{if(menuAberto||helpOpen||pauseOpen)return;if(e.code==='KeyE'&&!e.repeat&&veiculoOcupadoAntes&&!vehicle?.occupied&&cameraModos.mode!=='top-down')capturarMouse();veiculoOcupadoAntes=Boolean(vehicle?.occupied);if(e.code==='KeyC'&&!e.repeat)toggleCamera();if(e.code==='KeyM'&&!e.repeat)alternarPainelHud(minimapa);if(e.code==='KeyB'&&!e.repeat)alternarPainelHud(bussola);if(e.code==='KeyO'&&!e.repeat)alternarPainelHud(objetivo);if(e.code==='KeyR'&&!e.repeat) {resetComStreaming();}});
  document.addEventListener('visibilitychange',()=>{paused=document.hidden;accumulator=0;last=performance.now();lastRender=0;sincronizarAudio();});
  renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();contextLost=true;sincronizarAudio();boot.contextoPerdido(new Error('Renderização interrompida (WebGL context lost).'));});renderer.domElement.addEventListener('webglcontextrestored',()=>{contextLost=false;accumulator=0;last=performance.now();lastRender=0;sincronizarAudio();boot.contextoRestaurado();});
  boot.pronto();
  // configEfetiva (build canonico v0, docs/BUILD_CANONICO.md): flags da URL
  // resolvidas contra o que realmente carregou, para o smoke afirmar a
  // configuracao em vez de inferir de varios resumos. Somente leitura: nao
  // liga, desliga nem aprova nada (approved:false segue nas candidatas).
  // buildCanonico='v0' so quando a URL bate exatamente com a canonica v0;
  // a automacao pode acrescentar autostart=1 (so pula a tela inicial).
  // Qualquer outro parametro extra, ausente, divergente ou duplicado
  // => null: a conferencia e sobre as entradas brutas (params.entries),
  // nao sobre chaves unicas — get() le o primeiro valor e esconderia um
  // ruas=1&ruas=0; autostart com valor != 1 tambem nao e canonico.
  const PARAMETROS_CANONICO_V0={ruas:'1',costa:'1',water:'1',traffic:'1',vehicle:'1',npc:'calcada',audio:'1',camera:'tp',clima:'dia',vida:'1',instancing:'1'};
  const configEfetiva=()=>{
    const chaves=[...new Set(params.keys())];
    const entradas=[...params.entries()];
    const esperadoCanonicoV0={...PARAMETROS_CANONICO_V0,autostart:'1'};
    const canonicoV0=Object.entries(PARAMETROS_CANONICO_V0).every(([k,v])=>params.get(k)===v)
      &&entradas.length===Object.keys(PARAMETROS_CANONICO_V0).length+(params.has('autostart')?1:0)
      &&entradas.every(([k,v])=>esperadoCanonicoV0[k]===v);
    return {
      buildCanonico:canonicoV0?'v0':null,
      approved:false,
      urlSearch:location.search,
      parametros:Object.fromEntries(chaves.map(k=>[k,params.get(k)])),
      resolvido:{
        ruas:{optIn:ruasOptIn,rede:params.get('rede')!=='0',loaded:ruasResumo.loaded,fonte:ruasResumo.fonte,fallback:ruasResumo.fallback,erro:ruasResumo.erro,approved:false},
        costa:{optIn:costaOptIn,loaded:costaResumo.loaded,erro:costaResumo.erro,approved:false},
        water:{optIn:waterEnabled,enabled:Boolean(water),motivo:aguaMotivo,raios:{optIn:params.get('raios')==='1',...(waterRuntime?.submerso?.raiosLente??{enabled:false})}},
        traffic:{optIn:trafficOptIn,terrainReview,enabled:trafficEnabled},
        viagem:{optIn:viagemOptIn,fonte:redeAutoral.resumo.viagem.fonte??viagensIa.resumo.fonte,modo:redeAutoral.resumo.viagem.modo,approved:false,motivo:redeAutoral.resumo.viagem.motivo},
        vehicle:{optIn:vehicleEnabled,enabled:Boolean(vehicle)},
        npc:{modo:params.get('npc')??'slice',real:npcRealEnabled,calcada:npcCalcadaEnabled,autoral:params.get('npc')==='autoral',fontePedonal:fontePedonalFinal.fonte,motivo:fontePedonalFinal.motivo},
        redeAutoral:redeAutoral.resumo,
        curbs:{optIn:params.get('curbs')==='1',efetivo:curbsResumo.enabled,loaded:curbsResumo.loaded},
        crossings:{optIn:crossingsOptIn,efetivo:crossingsResumo.enabled,loaded:crossingsResumo.loaded},
        audio:{optIn:audioEnabled,...climaAudio.snapshot()},
        camera:{parametro:params.get('camera'),inicial:modoPorNome(params.get('camera'),params.get('topdown')==='0'?'primeira-pessoa':modoPorNome(cameraSalva.modo,'top-down')),atual:cameraModos.mode,avatar:{parametro:avatarParametro,tipo:avatarTipo,erro:avatarErro},ladoOmbro:cameraModos.ladoOmbro,mira:{blend:Math.round(cameraModos.miraBlend*1000)/1000,reticuloVisivel:cameraModos.reticuloVisivel}},
        clima:{parametro:params.get('clima'),url:climaUrl,efetivo:ceu?ceu.snapshot().clima:(visualLife?visualLife.snapshot().clima:climaAudio.snapshot().clima)},
        ceu:{...ceuResumo,enabled:Boolean(ceu),...(ceu?ceu.snapshot():{}),ciclo:cicloDia?resumoCicloDia(cicloDia):null,spike:ceuSpike?ceuSpike.snapshot():{ativo:false,modo:null,erro:ceuResumo.spikeErro??null},sombra:{optIn:sombraFlag.optIn,erro:sombraFlag.erro??ceuResumo.sombraErro,...(sombraSol?sombraSol.snapshot():{enabled:false,veredito:'nao-medido'})}},
        vida:{...vidaResumo,enabled:Boolean(visualLife)},
        instancing:{optIn:params.get('instancing')!=='0'},
        autostart,persistencia:autostart?'somente-leitura':'localStorage',
        streamingAutoral:{optIn:streamingAutoral,ruas:ruasObjeto?.userData?.streaming?.stats?.()??{ativo:false},costa:costaObjeto?.userData?.streaming?.stats?.()??{ativo:false}},
      },
    };
  };
  // carAsset no snapshot: smoke distingue asset real (loaded:true) de
  // fallback declarado (ex.: ponteiro LFS); trafego desligado declara motivo.
  const stats=()=>({configEfetiva:configEfetiva(),...simulation.snapshot(),player:{position:player.feet,grounded:player.grounded,falls:player.falls,distance:player.distance},streaming:city.controller.getStats(player.feet),water:{enabled:Boolean(water),level:water?.userData.waterLevel??null,heightAtPlayer:waterRuntime?.heightAtPlayer??null,mode:waterRuntime?.mode??'A PÉ',aboard:waterRuntime?.aboard??false,underwater:waterRuntime?.underwater??false,fogBlend:waterRuntime?.fogBlend??0,current:waterRuntime?.current??{vx:0,vz:0,speed:0},caustics:waterRuntime?.caustics??null,foam:waterRuntime?.foam??null,reflection:waterRuntime?.reflection??null,audio:waterRuntime?.audio??null,ceu:waterRuntime?.ceu??null,raiosLente:waterRuntime?.submerso?.raiosLente??null,submerso:waterRuntime?.submerso??null,dados:waterRuntime?.dados??null},trafficGate:{terrainReview,optIn:trafficOptIn,enabled:trafficEnabled},carAsset:view.carAsset??{loaded:false,fallback:false,reason:trafficEnabled?'view sem carAsset':'trafego desligado (terrain_review sem ?traffic=1)'},pedestrianGraph:{enabled:npcRealEnabled||npcCalcadaEnabled||params.get('npc')==='autoral',modo:params.get('npc')??'slice',...(npcCalcadaEnabled?(redeCalcada?.resumo??{loaded:false}):(grafoPedonalReal?.resumo??{loaded:false})),fonte:fontePedonalFinal.fonte,motivo:fontePedonalFinal.motivo,resumo:fontePedonalFinal.resumo},urbanSlice:urbanSlice.resumo,crossings:crossingsResumo,curbs:curbsResumo,ruasAutorais:ruasResumo,roadNetwork:{...roadNetwork.resumo,rotasIa:rotasIa.resumo,viagensIa:{optIn:viagemOptIn,...viagensIa.resumo}},redeAutoral:redeAutoral.resumo,vehicle:vehicle?vehicle.snapshot():{enabled:false},batidaPedestre:snapshotDetectorBatidaPedestre(batidaPedestre),release:manifest.release??null,omittedAssets:manifest.omitted_assets??[],source:manifest.source,render:{fps,...renderInfo.snapshot(),pixelRatio:renderer.getPixelRatio(),pixelRatioAtual:pixelRatioAtual.snapshot(),width:innerWidth,height:innerHeight,maxFps:maxFpsAtual,qualidadeAdaptativa:qualidadeAdaptativa.snapshot(),...perf.snapshot()},overview,contextLost,cameraMode:cameraModos.snapshot(),visualLife:visualLife?{...visualLife.snapshot(),criacaoMs:vidaResumo.criacaoMs,errosTintSector:vidaResumo.errosTintSector,erroTintSector:vidaResumo.erroTintSector}:{enabled:false,criacaoMs:vidaResumo.criacaoMs,erro:vidaResumo.erro,errosTintSector:vidaResumo.errosTintSector,erroTintSector:vidaResumo.erroTintSector},climaAudio:climaAudio.snapshot(),ceu:{...(ceu?{...ceu.snapshot(),...ceuResumo,enabled:true}:{enabled:false,...ceuResumo}),ciclo:ceu&&cicloDia?resumoCicloDia(cicloDia):null,spike:ceuSpike?ceuSpike.snapshot():{ativo:false,modo:null},sombra:{optIn:sombraFlag.optIn,erro:sombraFlag.erro??ceuResumo.sombraErro,...(sombraSol?sombraSol.snapshot():{enabled:false,veredito:'nao-medido'})}},
streamingOrcamento:avaliarOrcamentoStreaming(medicaoDeStats({ruas:{stats:ruasObjeto?.userData?.streaming?.stats?.()??null,resumo:{bytesBoot:ruasAutorais?.resumo?.bytesBoot??null,bytesBootBaseline:45_000_000/* prep-9: ~45 MB ruas+clip pre-streaming, declarado */}},costa:{stats:costaObjeto?.userData?.streaming?.stats?.()??null,resumo:costa?.resumoStreaming??null}})),
restoreStreaming:{controladores:contratoRestore.controladores,dispensaveis:contratoRestore.dispensaveis,ausentes:contratoRestore.ausentes,optOuts:contratoRestore.optOuts,ultimo:ultimoRestoreStreaming},marcos:resumoMarcos(marcosReais),rotaMissao:{loaded:Boolean(rotaMissao?.loaded),approved:rotaMissao?.approved===true,status:rotaMissao?.status??null,motivo:rotaMissao?.motivo??null,url:rotaMissao?.url??null},minimapa:minimapa.snapshot(),bussola:bussola.snapshot(),objetivo:objetivo.snapshot(),paineisHud:estadoPaineisHud(),help:help.snapshot(),pause:pauseMenu.snapshot(),boot:boot.snapshot(),menu:menu.snapshot(),saveMissao:ultimoSaveMissao});
  // C5: HMR/recriacao descarta ajuda/menu inicial/boot, agua, vida
  // visual e audio sem vazar listeners/timer/rAF/GPU/contexto (sem
  // isto, keydown da ajuda e timer do menu velhos seguiam vivos na
  // instancia nova). UI primeiro; fontes de audio liberam a suspensao
  // por origem sem fechar o bus compartilhado, bus por ultimo.
  import.meta.hot?.dispose(()=>{helpScreen.dispose();menu.dispose();boot.dispose();pauseMenu.dispose();removerUnlockAudio();climaAudio.dispose();waterRuntime?.dispose();visualLife?.dispose();audioBus.dispose();});
  window.__ALL_SAINTS__={version:'urban-slice-v1',costa:costaResumo,camera,cameraModos,player,traffic:simulation,simulation,physics,config,roadNetwork,rotasIa,viagensIa,redeAutoral:redeAutoral.resumo,renderer,officialCity:city,groundSurface,view,crossingGeometry,curbCollision,ruasAutorais:{doc:ruasDoc,objeto:ruasObjeto,resumo:ruasResumo},water,waterRuntime,vehicle,batidaPedestre,help,pauseMenu,menu,minimapa,bussola,objetivo,marcosReais,topDown,visualLife,audioBus,climaAudio,ceu,ceuSpike,sombraSol,contratoRestore,cicloDia:()=>cicloDia?resumoCicloDia(cicloDia):null,avatarJogador,toggleCamera,enterOnFoot,reset:()=>enterOnFoot(),snapshot:stats};
  // C13: absorção por canal nas luzes — base é a cor viva do céu
  // (clima/ciclo mandam); sem céu, as constantes de criação. Blend 0
  // restaura exato; só escreve submerso ou na transição de volta.
  function aplicarAbsorcaoLuzesSubmerso(){const sub=waterRuntime?.submerso??null;if(!sub&&!absorcaoLuzesAtiva)return;const estado=ceu?.estado?.()??null;const[cs,ch]=coresLuzesComAbsorcao([estado?.corSol??corBaseSol,estado?.corCeuHemi??corBaseHemi],sub?.profundidadeOlhoM??0,sub?.blend??0);luzSol?.color.setHex(cs);luzHemisferio?.color.setHex(ch);absorcaoLuzesAtiva=(sub?.blend??0)>0;}
  function animate(now) {
    requestAnimationFrame(animate);verificarDpr();sincronizarAudio();atualizarReticuloMira();const elapsed=(now-last)/1000;last=now;if(paused||menuAberto||helpOpen||pauseOpen||contextLost)return;
    accumulator+=Math.min(elapsed,.25);let steps=0;
    while(accumulator>=1/60 && steps++<15) {
      if(!overview){if(vehicle?.occupied)vehicle.update(1/60);else{player.update(1/60);waterRuntime?.update(1/60);}}
      if(trafficEnabled){simulation.update(1/60,overview?null:player.feet);physics.updateCars(simulation);}physics.world.step();accumulator-=1/60;
    }
    if(maxFpsAtual>0&&now-lastRender<1000/maxFpsAtual)return;
    const dt=Math.min((now-lastRender)/1000,.25);lastRender=now;const cpuStart=performance.now();visualLife?.update(dt,{x:player.feet[0],z:player.feet[2]});tempoCeu+=dt;ceu?.atualizar(camera,tempoCeu);ceuSpike?.update(ceu?.estado()??null,tempoCeu,camera.position);if(sombraSol&&ceu)sombraSol.seguirJogador(player.feet,ceu.estado().direcaoSol,{castersMoveis:trafficEnabled});
    if(cicloDia&&ceu){const horaAntes=cicloDia.hora;const avanco=avancarCicloDia(cicloDia,dt);cicloDia=avanco.ciclo;tempoDesdeIblCiclo+=dt;if(Math.abs(cicloDia.hora-horaAntes)>0.001||avanco.eventos.length){ceu.aplicarEstado(estadoCeuDoCiclo(cicloDia),{adiarIBL:true});if(avanco.eventos.length||tempoDesdeIblCiclo>=30){ceu.atualizarIBL();tempoDesdeIblCiclo=0;}}}if(overview)orbit.update();else if(!cameraModos.update(dt,alvoCamera(),{veiculoOcupado:Boolean(vehicle?.occupied),posAvatar:player.feet,batidaRecebida:vehicle?.consumirBatidaRecebida?.()??null,modoAgua:waterRuntime?.mode??null,pointerLock:Boolean(document.pointerLockElement),pausado:pauseOpen||helpOpen||menuAberto,avatarOpcoes:{velocidade:vehicle?.occupied?0:player.move.length()*60,grounded:player.grounded,velocityY:player.velocityY},batidaRecebidaPedestre:passoDetectorBatidaPedestre(batidaPedestre,{carros:simulation.cars,posJogador:player.feet,dt,ativo:trafficEnabled&&!vehicle?.occupied&&cameraModos.mode!=='top-down'&&(!waterRuntime||waterRuntime.mode==='A PÉ')})})){if(vehicle?.occupied){vehicle.syncCamera(dt);const shakeOff=cameraModos.deslocamentoBobMundo();camera.position.x+=shakeOff[0];camera.position.y+=shakeOff[1];camera.position.z+=shakeOff[2];cameraModos.aplicarShakeVeiculo();}else{player.syncCamera();const bob=cameraModos.deslocamentoBobMundo();camera.position.x+=bob[0];camera.position.y+=bob[1];camera.position.z+=bob[2];}}view.update(dt);
    streamTimer-=dt;if(streamTimer<=0){const interesse=topDown.active?new THREE.Vector3(...alvoCamera()):camera.position;city.controller.update(interesse);ruasObjeto?.userData?.streaming?.update?.(interesse);costaObjeto?.userData?.streaming?.update?.(interesse);streamTimer=.5;}
    minimapaTimer-=dt;if(minimapaTimer<=0){minimapaTimer=.1;camera.getWorldDirection(direcaoCamera);
      const posHud=vehicle?.occupied?vehicle.snapshot().position:player.feet,rumoHud=Math.atan2(direcaoCamera.x,-direcaoCamera.z);rumoHudAtual=rumoHud;objetivo.update({jogador:posHud,headingRad:rumoHud,trafego:trafficEnabled,sinalPedestre:simulation.pedestrianGreen,eventos:{batidas:snapshotDetectorBatidaPedestre(batidaPedestre).eventos,quedas:player.falls}});const etapaHud=objetivo.snapshot()?.etapa??null;minimapa.update({jogador:posHud,headingRad:rumoHud,objetivo:etapaHud});bussola.update({jogador:posHud,headingRad:rumoHud,objetivo:etapaHud});salvarMissaoThrottled();}
    // C14: mix da agua 1x/frame incondicional (update fisico nao chama
    // mais updateAudio) — a pe, no carro ou overview. Ouvinte: orbit
    // no overview, posicao do veiculo ocupado, senao pes do jogador
    // (arrays [x,y,z]; orbit.target e Vector3).
    {const posOuvinte=vehicle?.occupied?vehicle.snapshot().position:player.feet;const ouvinte=overview?orbit.target:{x:posOuvinte[0],z:posOuvinte[2]};waterRuntime?.updateAudio({x:ouvinte.x,z:ouvinte.z,eyeY:overview?null:camera.position.y,emVeiculo:Boolean(vehicle?.occupied)});}
    aplicarAbsorcaoLuzesSubmerso();renderInfo.beginFrame(renderer.info);renderer.render(scene,camera);renderInfo.endFrame(renderer.info);perf.push(dt*1000,performance.now()-cpuStart);frames++;frameSeconds+=dt;
    const decisaoQualidade=(document.hasFocus()&&document.visibilityState==='visible')?qualidadeAdaptativa.push(dt*1000,now):{changed:false};/* sem foco o navegador estrangula o rAF (~1 Hz medido): não é custo do jogo e não pode baixar a resolução */if(decisaoQualidade.changed){aplicarPixelRatio(decisaoQualidade.escala);aplicarTierCeuMain(decisaoQualidade.tierCeu);}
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
