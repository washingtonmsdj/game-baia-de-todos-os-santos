import * as THREE from 'three';
import { loadGlbAsset, disposeScene } from './assets.js';
import { readinessAt, sortSectorsForLoad, normalizePositionXZ, isResidentSector,
  distanceToBoundsXZ as distanceToBounds, STREAMING_COORD_MAX_M } from './streamingGate.mjs';
import { optimizeSectorScene, aggregateInstancingStats } from './cityInstancing.js';
import { STREAMING_PADRAO, timeoutValido, CONCORRENCIA_MAX, idSetorValido } from './sectorStreamingCore.mjs';
import { validarEntradaAsset } from './assetsCore.mjs';
import { mensagemDeErro } from '../erroCore.mjs';
import { lerCampo, ehLista, itensLista, CAMPO_ILEGIVEL }
  from '../geometriaQuadCore.mjs';
// Distância é a do gate (SSOT): a cópia local não defendia bounds
// invertidos/absurdos e divergia da prontidão declarada.

// Fotografia única do manifesto/opções: o construtor validava o
// objeto do chamador, mas update/readiness/loader releriam o mesmo
// objeto para sempre — mutar id/bounds/raios/concurrency depois da
// validação órfãva o setor residente (loaded com id antigo, entrada
// nova fora do desejado, nunca descarregava) e derrubava a prontidão
// com a cidade carregada. Getter hostil/mutante idem: validava um
// valor e o runtime usava outro. Campo ilegível vale ausente e
// reprova no nome dele; chave desconhecida hostil é omitida.
const fotografarObjeto = (obj) => {
  const foto = {};
  if (!obj || typeof obj !== 'object' || ehLista(obj)) return foto;
  let chaves = [];
  try { chaves = Object.keys(obj); } catch { return foto; }
  for (const chave of chaves) {
    const valor = lerCampo(obj, chave);
    if (valor !== CAMPO_ILEGIVEL) foto[chave] = valor;
  }
  return foto;
};
const fotografarBounds = (bounds) => {
  if (!ehLista(bounds)) return bounds;
  const pontos = itensLista(bounds);
  if (!ehLista(pontos)) return pontos;
  return pontos.map((ponto) => ehLista(ponto) ? itensLista(ponto) : ponto);
};
const fotografarSetorManifesto = (entry) => {
  const foto = fotografarObjeto(entry);
  if ('bounds' in foto) foto.bounds = fotografarBounds(foto.bounds);
  return foto;
};

export class StreamingCity {
  constructor(manifest,onProgress=()=>{},options={}) {
    if(!manifest||typeof manifest!=='object')
      throw new Error('StreamingCity: manifesto inválido');
    if(typeof onProgress!=='function')
      throw new Error('StreamingCity: onProgress deve ser função');
    if(!options||typeof options!=='object')
      throw new Error('StreamingCity: options inválidas');
    const opcoesFoto=fotografarObjeto(options);
    // Padrao-ligado so vale omitido ou true de verdade (regua das
    // opcoes das ruas autorais): instancing:'false'/1/[] e truthy e
    // ligava o merge que o escape ?instancing=0 declarou desligado.
    this.instancingEnabled=opcoesFoto.instancing===undefined||opcoesFoto.instancing===true;
    const manifestoFoto=fotografarObjeto(manifest);
    manifestoFoto.source=fotografarObjeto(manifestoFoto.source);
    manifestoFoto.coordinates=fotografarObjeto(manifestoFoto.coordinates);
    const settingsFoto=fotografarObjeto(manifestoFoto.settings);
    settingsFoto.streaming=fotografarObjeto(settingsFoto.streaming);
    manifestoFoto.settings=settingsFoto;
    if(ehLista(manifestoFoto.sectors)) {
      const setoresBrutos=itensLista(manifestoFoto.sectors);
      manifestoFoto.sectors=ehLista(setoresBrutos)
        ? setoresBrutos.map(fotografarSetorManifesto) : setoresBrutos;
    }
    this.manifest=manifestoFoto;
    this.object=new THREE.Group();
    this.object.name='Cidade oficial | setores de runtime';
    this.object.userData={sourceFile:manifestoFoto.source.file??null,sourceSha256:manifestoFoto.source.sha256??null,
      sourceKind:'official_blender_sector_package',release:manifestoFoto.release,coordinateMapping:manifestoFoto.coordinates.runtime??null};
    this.options=settingsFoto.streaming;
    // Manifesto invalido nao vira streaming morto silencioso:
    // concorrencia 0 fazia initialize() resolver sem carregar nada e
    // o boot declarar pronto sem cidade; id duplicado colidia nos
    // mapas de residente/pendente.
    const {load_radius_m:raioCarga,unload_radius_m:raioDescarga,concurrency}=this.options??{};
    if(!Number.isFinite(raioCarga)||raioCarga<0||!Number.isFinite(raioDescarga)||raioDescarga<raioCarga||raioDescarga>STREAMING_COORD_MAX_M)
      throw new Error('StreamingCity: raios de streaming inválidos carga='+raioCarga+' descarga='+raioDescarga);
    // Mesmo teto do núcleo de setores (CONCORRENCIA_MAX, SSOT):
    // initialize/ensureReadyAt alocam um worker por unidade, então
    // concurrency absurda do manifesto (1e9) travava/OOM no boot.
    if(!Number.isInteger(concurrency)||concurrency<1||concurrency>CONCORRENCIA_MAX)
      throw new Error('StreamingCity: concurrency inválida '+concurrency);
    // sectors vazio idem: initialize() resolvia sem carregar nada e
    // loadOfficialCity devolvia cidade vazia como se tivesse subido
    // (mesma régua de ruas/costa/chão oficial: pacote vazio reprova
    // nomeado, fallback declarado — nunca boot sem cidade em silêncio).
    if(!Array.isArray(manifestoFoto.sectors)||!manifestoFoto.sectors.length)
      throw new Error('StreamingCity: manifesto sem sectors');
    const ids=new Set();
    const urls=new Set();
    for(const entry of manifestoFoto.sectors){
      // Id é texto não-vazio (idSetorValido, SSOT de ruas/costa):
      // 1 e '1' são distintos no Set/Map, mas colidem em toda chave
      // de texto (scene.name, hooks de colisão/visual concatenados)
      // — a descarga de um removeria o registro do outro residente.
      if(!idSetorValido(entry?.id)||ids.has(entry.id)) throw new Error('StreamingCity: setor sem id ou duplicado '+(entry?.id??null));
      ids.add(entry.id);
      // Um GLB por setor (contrato do empacotador: emit(id, id+'.glb')):
      // dois setores com bounds distintos e a mesma url carregavam a
      // geometria de um no lugar do outro e readinessAt declarava
      // pronto onde o chão daquele setor não está — mesma régua do
      // manifesto das ruas autorais. A chave é o pathname normalizado
      // do validador de asset (SSOT): './x.glb'/'%67x.glb' não escapam
      // da duplicidade, e bytes/sha256 quebrados reprovam nomeados na
      // carga do manifesto em vez de retry por setor. Setor sem url
      // (loader injetado em teste) segue como antes.
      if(entry.url!==undefined){
        const pathname=validarEntradaAsset(entry);
        // O servidor decodifica %67 p/ 'g': a chave decodifica igual
        // (%2f/%5c já reprovam no validador, sem virar separador).
        let url=pathname;
        try { url=decodeURIComponent(pathname); } catch { /* percentual malformado: chave crua */ }
        if(urls.has(url)) throw new Error('StreamingCity: setor com url duplicada '+entry.id);
        urls.add(url);
      }
      // always_loaded presente tem de ser booleano exato (régua do
      // gate/validador): 'false' truthy virava residente eterno.
      if(entry.always_loaded!==undefined&&typeof entry.always_loaded!=='boolean')
        throw new Error('StreamingCity: always_loaded não-booleano no setor '+entry.id);
      const b=entry.bounds;
      // Bounds são 3D no contrato do manifesto: validar só XZ deixava
      // Y NaN/invertido/absurdo/texto entrar, e quem lê o Y (caústicas
      // no fundo) decidia coleta/exclusão sobre dado quebrado em vez
      // de o manifesto reprovar nomeado na carga.
      if(!Array.isArray(b)||!Array.isArray(b[0])||!Array.isArray(b[1])||
         b[0].length!==3||b[1].length!==3||
         ![...b[0],...b[1]].every((v)=>Number.isFinite(v)&&Math.abs(v)<=STREAMING_COORD_MAX_M)||
         b[0][0]>b[1][0]||b[0][1]>b[1][1]||b[0][2]>b[1][2])
        throw new Error('StreamingCity: bounds inválidos no setor '+entry.id);
    }
    // O validado é o usado: congela a fotografia p/ loader/hooks
    // também não trocarem identidade/bounds do setor residente.
    for(const entry of manifestoFoto.sectors) {
      for(const ponto of entry.bounds) Object.freeze(ponto);
      Object.freeze(entry.bounds); Object.freeze(entry);
    }
    Object.freeze(manifestoFoto.sectors);
    Object.freeze(settingsFoto.streaming); Object.freeze(settingsFoto);
    Object.freeze(manifestoFoto.source); Object.freeze(manifestoFoto.coordinates);
    Object.freeze(manifestoFoto);
    this.carregarSetor=opcoesFoto.carregarSetor??loadGlbAsset;
    this.agora=opcoesFoto.agora??(()=>Date.now());
    if(typeof this.carregarSetor!=='function'||typeof this.agora!=='function')
      throw new Error('StreamingCity: carregarSetor/agora devem ser funções');
    this.loaded=new Map(); this.pending=new Map(); this.errors=new Map();
    this.errorState=new Map(); // id -> {tentativas,proximaTentativaEm}
    this.desired=new Set(); this.active=0; this.disposed=false;
    // Setores exigidos pelo ensureReadyAt (restore/boot): id -> prazo
    // da proteção (Infinity enquanto carrega). Sem isto o update() do
    // interesse antigo — que segue rodando durante o restore —
    // removia o destino do desejado, a anti-corrida descartava a
    // carga e o ensureReadyAt rejeitava "não pronto"; residente, o
    // mesmo update descarregava o destino enquanto os outros
    // controladores do restore ainda esperavam. Mesma proteção do
    // núcleo de setores (forcarPendente), com a permanência mínima
    // dele como graça pós-carga p/ não vazar setor pinado para sempre.
    this.forcados=new Map();
    this.slotWaiters=[]; // semaforo unico de carga (ver adquirirSlot)
    this.onProgress=onProgress;
    this.sectorHooks=null; // {onLoaded(entry,scene),onUnloaded(entry,scene)}
    this.hookErrors=[]; // C8: erro de hook coletado/declarado, nunca vaza setor
    this.position=new THREE.Vector3();
    this.overview=false;
  }
  async initialize(position) {
    if(this.disposed) throw new Error('StreamingCity: initialize em controlador descartado');
    if(!normalizePositionXZ(position)) throw new Error('StreamingCity: initialize com posição inválida');
    this.setInterest(position,false);
    // Chao sob os pes primeiro (ground-cell), residente depois: a
    // ordem do manifesto nao pode por fachada antes do terreno.
    const essential=sortSectorsForLoad(
      this.manifest.sectors.filter(s=>this.desired.has(s.id)),position);
    // Duas cargas no máximo, inclusive na inicialização.
    let cursor=0;
    await Promise.all(Array.from({length:this.options.concurrency},async()=>{
      while(cursor<essential.length) await this.load(essential[cursor++]);
    }));
  }
  // Semaforo unico: initialize/update/ensureReadyAt dividem o mesmo
  // teto. Antes cada caminho tinha o seu limite e o ensureReadyAt do
  // restore somava `concurrency` cargas por cima das do update —
  // hitch de fetch+parse+merge dobrado justamente no teleporte.
  async adquirirSlot(entry) {
    while(this.active>=this.options.concurrency&&!this.disposed)
      await new Promise(resolve=>this.slotWaiters.push(resolve));
    if(this.disposed||!this.desired.has(entry.id)) {
      this.slotWaiters.shift()?.(); // vaga livre nao fica presa na fila
      return false;
    }
    this.active++;
    return true;
  }
  liberarSlot() {
    this.active--;
    this.slotWaiters.shift()?.();
  }
  async load(entry) {
    if(this.loaded.has(entry.id)) return;
    if(this.pending.has(entry.id)) return this.pending.get(entry.id);
    const work=(async()=>{
      let slot=false, gltf=null;
      try {
        slot=await this.adquirirSlot(entry);
        if(!slot) { this.forcados.delete(entry.id); return; }
        gltf=await this.carregarSetor(entry);
        if(!gltf?.scene) throw new Error('StreamingCity: carregarSetor sem cena no setor '+entry.id);
        if(this.disposed || !this.desired.has(entry.id)) { disposeScene(gltf.scene); return; }
        // C7: sem marcar cast/receiveShadow — renderer.shadowMap está
        // desligado no main e não há decisão de sombra (D5/FPS); a
        // marcação morta fragmentava os grupos do merge e, se alguém
        // ligasse sombras, a cidade inteira entraria no shadow pass
        // sem decisão. Sidedness/materiais seguem os do Blender.
        gltf.scene.name=entry.id;
        // Instancing/merge visual antes dos hooks: hooks de ruas/agua
        // veem a cena final; ground/water nao sao otimizados aqui.
        if(this.instancingEnabled) optimizeSectorScene(gltf.scene,entry);
        this.object.add(gltf.scene);
        this.loaded.set(entry.id,gltf.scene);
        this.errors.delete(entry.id); this.errorState.delete(entry.id);
        // Forçado residente: proteção vira graça de permanência
        // mínima (SSOT do núcleo) até o interesse chegar ou expirar.
        if(this.forcados.has(entry.id)) {
          const agoraMs=this.agora();
          this.forcados.set(entry.id,Number.isFinite(agoraMs)
            ?agoraMs+STREAMING_PADRAO.permanenciaMinimaMs:0);
        }
        // C8: hook que lança não transforma setor residente em erro de
        // carga nem vaza a cena — coletado e declarado em getStats.
        try { this.sectorHooks?.onLoaded?.(entry,gltf.scene); }
        catch(hookError) { this.registrarErroHook(entry,'onLoaded',hookError); }
      } catch(error) {
        // Erro limpa o forçado (régua do núcleo): retry volta ao
        // backoff/interesse normal, sem setor pinado em falha.
        this.forcados.delete(entry.id);
        // Merge/hook primario lancando depois do parse nao vaza a cena.
        if(gltf?.scene&&!this.loaded.has(entry.id)) disposeScene(gltf.scene);
        this.errors.set(entry.id,mensagemDeErro(error));
        // Retry com o mesmo backoff do nucleo de setores (SSOT): falha
        // transitoria de fetch nao vira buraco permanente na cidade.
        const tentativas=(this.errorState.get(entry.id)?.tentativas??0)+1;
        const backoff=STREAMING_PADRAO.retryBackoffMs;
        this.errorState.set(entry.id,{tentativas,
          proximaTentativaEm:tentativas>backoff.length?Infinity
            :this.agora()+backoff[tentativas-1]});
        throw error;
      } finally {
        if(slot) this.liberarSlot();
        this.pending.delete(entry.id);
        this.notificarProgresso();
      }
    })();
    this.pending.set(entry.id,work);
    return work;
  }
  setInterest(position,overview) {
    const pos=normalizePositionXZ(position);
    if(!pos) return false;
    this.position.set(pos.x,Number.isFinite(position?.y)?position.y:this.position.y,pos.z);
    // Overview so com true de verdade: 'false' (string de URL/save)
    // e truthy e desejava a cidade inteira, sem descarregar nunca.
    this.overview=overview===true;
    const antes=this.desired;
    // Forçado sai da proteção quando o interesse chega (residente
    // dentro do raio de descarga: regra normal volta a valer) ou
    // quando a graça expira longe (restore que falhou em outro
    // controlador não pina o setor para sempre). Pendente
    // (prazo Infinity) nunca expira: update longe não cancela a
    // carga do destino.
    const agoraMs=this.agora();
    for(const [id,ate] of [...this.forcados]) {
      const entry=this.manifest.sectors.find(s=>s.id===id);
      const distancia=entry?distanceToBounds(pos,entry.bounds):Infinity;
      if(!entry || (this.loaded.has(id)&&distancia<=this.options.unload_radius_m) ||
         (Number.isFinite(ate)&&agoraMs>=ate&&distancia>this.options.unload_radius_m))
        this.forcados.delete(id);
    }
    this.desired=new Set(this.manifest.sectors.filter(s=>isResidentSector(s) || this.overview ||
      this.forcados.has(s.id) ||
      distanceToBounds(pos,s.bounds)<=this.options.load_radius_m).map(s=>s.id));
    // Saiu do raio: proximo retorno tenta de novo do zero (backoff).
    for(const id of antes) if(!this.desired.has(id)) this.errorState.delete(id);
    return true;
  }
  update(position,overview=false) {
    if(this.disposed) return this.getStats();
    // Posicao invalida nao apaga o interesse nem descarrega a cidade.
    if(!this.setInterest(position,overview)) return this.getStats();
    position=this.position;
    for(const entry of this.manifest.sectors) {
      if(!isResidentSector(entry) && !this.overview && !this.forcados.has(entry.id) &&
         this.loaded.has(entry.id) &&
         distanceToBounds(position,entry.bounds)>this.options.unload_radius_m) {
        this.descarregarSetor(entry);
      }
    }
    const agora=this.agora();
    const queue=sortSectorsForLoad(this.manifest.sectors.filter(s=>this.desired.has(s.id) &&
      !this.loaded.has(s.id) && !this.pending.has(s.id) &&
      agora>=(this.errorState.get(s.id)?.proximaTentativaEm??0)),position);
    const vagas=Math.max(0,this.options.concurrency-this.active-this.slotWaiters.length);
    for(const entry of queue.slice(0,vagas)) {
      this.load(entry).catch(error=>console.error('Falha de setor oficial:',entry.id,error));
    }
    this.notificarProgresso();
  }
  // C8 (mesma régua dos hooks de setor): progresso é observação, não
  // parte da carga. onProgress que lança (HUD/boot) no finally do
  // load rejeitava initialize/ensureReadyAt com a cidade já pronta
  // — restore caía no fallback declarando setor falhado — e no
  // update lançava dentro do loop do main. Erro coletado/declarado
  // em hookErrors, carga e prontidão intactas.
  notificarProgresso() {
    try { this.onProgress(this.getStats()); }
    catch(error) { this.registrarErroHook(null,'onProgress',error); }
  }
  // Gate de prontidao: exige a(s) ground-cell(s) contendo o ponto
  // (chao visual fatiado, nao residente), os residentes e o visual
  // contendo o ponto. Sem ground-cell no ponto, nao esta pronto e o
  // motivo vem declarado (ver streamingGate.mjs).
  readinessAt(position) {
    return readinessAt(this.manifest.sectors,this.loaded,position,
      {pendingIds:this.pending,errorIds:this.errors});
  }
  isReadyAt(position) { return this.readinessAt(position).ready; }
  // C3: adaptador p/ o contrato de restore — a cidade oficial entra
  // no mesmo ensureReadyAt de ruas/costa. Exige só os setores do ponto
  // (ground+residentes+visual contendo; raio inteiro só com
  // incluirRaioCarga, uso do boot — C9), respeita options.concurrency,
  // retenta setor com erro e rejeita nomeado em falha/timeout. Não
  // move o interesse da câmera: só soma os exigidos ao desejado.
  async ensureReadyAt(position,opcoesEspera={}) {
    // Opções lidas protegidas, uma única vez (mesma régua do núcleo
    // de setores): opções null ou getter hostil em
    // timeoutMs/incluirRaioCarga derrubava a espera com erro cru em
    // vez do padrão declarado do campo; mutante validava um prazo e
    // o timer usava outro.
    const campoEspera=(nome,padrao)=>{
      try {
        const v=opcoesEspera?.[nome];
        return v===undefined?padrao:v;
      } catch { return padrao; }
    };
    // Só booleano de verdade liga o raio (mesma régua do restore e
    // do núcleo de setores): 'false' truthy carregava o raio inteiro.
    const incluirRaioCarga=campoEspera('incluirRaioCarga',false)===true;
    const timeoutMs=campoEspera('timeoutMs',30000);
    // Fotografia única da posição pela régua SSOT do gate: a cópia
    // local relia x/z crus — getter hostil derrubava com o erro cru,
    // mutante validava x=50 e exigia/carregava o setor de x=1050
    // (restore pronto no ponto errado) e coordenada absurda caía em
    // "sem ground-cell" em vez de posição inválida nomeada.
    const pos=normalizePositionXZ(position);
    if(!pos)
      throw new Error('ensureReadyAt(cidade): posição inválida');
    // Timeout inválido desligava o prazo e pendurava o restore;
    // >= 2^31 transborda o setTimeout p/ ~1 ms (timeoutValido, SSOT).
    if(!timeoutValido(timeoutMs))
      throw new Error('ensureReadyAt(cidade): timeoutMs inválido '+timeoutMs);
    if(this.disposed) throw new Error('ensureReadyAt(cidade): controlador descartado');
    const gate=this.readinessAt(pos);
    const ids=new Set([...gate.requiredGround,...gate.requiredResident,...gate.requiredVisual]);
    if(incluirRaioCarga) for(const entry of this.manifest.sectors)
      if(isResidentSector(entry)||distanceToBounds(pos,entry.bounds)<=this.options.load_radius_m) ids.add(entry.id);
    if(!gate.requiredGround.length)
      throw new Error('ensureReadyAt(cidade): sem ground-cell no ponto '+JSON.stringify(pos));
    const exigidos=this.manifest.sectors.filter(s=>ids.has(s.id));
    for(const entry of exigidos){
      this.desired.add(entry.id);this.errors.delete(entry.id);this.errorState.delete(entry.id);
      // Proteção contra o update do interesse antigo (ver forcados):
      // pendente sem prazo; já residente, graça de permanência.
      const agoraMs=this.agora();
      this.forcados.set(entry.id,this.loaded.has(entry.id)
        ?(Number.isFinite(agoraMs)?agoraMs+STREAMING_PADRAO.permanenciaMinimaMs:0)
        :Infinity);
    }
    const faltantes=exigidos.filter(s=>!this.loaded.has(s.id));
    const carregar=async()=>{
      let cursor=0; const falhas=[];
      await Promise.all(Array.from({length:Math.max(1,this.options.concurrency)},async()=>{
        while(cursor<faltantes.length){
          const entry=faltantes[cursor++];
          try{await this.load(entry);}catch(error){falhas.push(entry.id+' ('+mensagemDeErro(error)+')');}
        }
      }));
      if(falhas.length) throw new Error('ensureReadyAt(cidade): setor(es) falharam: '+falhas.join('; '));
    };
    {
      let timer=null;
      try{
        await Promise.race([carregar(),new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(new Error(`ensureReadyAt(cidade): timeout:${timeoutMs}ms`)),timeoutMs);
        })]);
      }finally{clearTimeout(timer);}
    }
    const depois=this.readinessAt(pos);
    if(!depois.ready)
      throw new Error('ensureReadyAt(cidade): não pronto ('+depois.reason+') faltando='+
        [...depois.missingGround,...depois.missingResident,...depois.missingVisual].join(','));
    return ids;
  }
  // Hooks de setor p/ quem precisa dos materiais reais do loader (ex.:
  // causticas no fundo) sem varrer a cena. Replay imediato dos ja
  // carregados: setores residentes/chao ja prontos entram antes.
  registrarErroHook(entry,fase,error) {
    this.hookErrors.push({id:entry?.id??null,fase,erro:mensagemDeErro(error)});
    if(this.hookErrors.length>32) this.hookErrors.shift();
  }
  // C8: descarte garantido mesmo se onUnloaded lançar (finally).
  descarregarSetor(entry) {
    const scene=this.loaded.get(entry.id);
    if(!scene) return;
    this.loaded.delete(entry.id);
    try { this.sectorHooks?.onUnloaded?.(entry,scene); }
    catch(error) { this.registrarErroHook(entry,'onUnloaded',error); }
    finally { disposeScene(scene); }
  }
  setSectorHooks(hooks) {
    if(hooks!==null&&hooks!==undefined&&(typeof hooks!=='object'||
        (hooks.onLoaded!==undefined&&typeof hooks.onLoaded!=='function')||
        (hooks.onUnloaded!==undefined&&typeof hooks.onUnloaded!=='function')))
      throw new Error('StreamingCity: hooks inválidos');
    const anteriores=this.sectorHooks;
    this.sectorHooks=hooks;
    if(hooks?.onLoaded) {
      // C8: replay que lança não deixa hook meio-registrado — e os
      // setores que o replay já montou recebem onUnloaded de rollback
      // (senão o hook novo vaza: volta o anterior e o novo nunca é
      // chamado na descarga). Inclui o que lançou (montagem parcial).
      let primeiroErro=null;
      const montados=[];
      for(const entry of this.manifest.sectors) {
        if(!this.loaded.has(entry.id)) continue;
        montados.push(entry);
        try { hooks.onLoaded(entry,this.loaded.get(entry.id)); }
        catch(error) { this.registrarErroHook(entry,'replay-onLoaded',error); primeiroErro??=error; }
      }
      if(primeiroErro) {
        this.sectorHooks=anteriores;
        for(const entry of montados.reverse()) {
          try { hooks.onUnloaded?.(entry,this.loaded.get(entry.id)); }
          catch(error) { this.registrarErroHook(entry,'rollback-replay-onUnloaded',error); }
        }
        throw primeiroErro;
      }
    }
  }
  // position opcional: snapshot deve passar os pes do jogador; sem
  // argumento usa a posicao de interesse do streaming (camera).
  getStats(position=this.position) {
    // Sem protótipo: role '__proto__'/'constructor' do manifesto
    // herdava do Object, o ??= não criava a entrada e o total++
    // gravava NaN em Object.prototype (poluição global) com o setor
    // sumindo das estatísticas. Papel não-texto cai em 'sem-papel'.
    const byRole=Object.create(null);
    for(const entry of this.manifest.sectors) {
      const role=typeof entry.role==='string'&&entry.role?entry.role:'sem-papel';
      byRole[role]??={loaded:0,total:0};
      byRole[role].total++;
      if(this.loaded.has(entry.id)) byRole[role].loaded++;
    }
    const readiness=this.readinessAt(position);
    return {loaded:this.loaded.size,total:this.manifest.sectors.length,pending:this.pending.size,active:this.active,waitingSlot:this.slotWaiters.length,instancing:aggregateInstancingStats([...this.loaded.values()].map(scene=>scene.userData.instancing)),
      errors:[...this.errors.entries()],hookErrors:[...this.hookErrors],byRole,ready:readiness.ready,
      groundReady:readiness.groundReady,readiness};
  }
  dispose() { this.disposed=true;
    this.desired.clear(); this.forcados.clear();
    // Quem espera slot acorda e desiste; carga em voo descarta a cena
    // no anti-corrida. Sem isto initialize/ensure penduravam no dispose.
    for(const acordar of this.slotWaiters.splice(0)) acordar();
    for(const entry of this.manifest.sectors) this.descarregarSetor(entry);
    this.loaded.clear(); }
}
