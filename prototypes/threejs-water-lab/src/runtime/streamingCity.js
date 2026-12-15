import * as THREE from 'three';
import { loadGlbAsset, disposeScene } from './assets.js';
import { readinessAt, sortSectorsForLoad } from './streamingGate.mjs';
import { optimizeSectorScene, aggregateInstancingStats } from './cityInstancing.js';

function distanceToBounds(position,bounds) {
  const dx=Math.max(bounds[0][0]-position.x,0,position.x-bounds[1][0]);
  const dz=Math.max(bounds[0][2]-position.z,0,position.z-bounds[1][2]);
  return Math.hypot(dx,dz);
}

export class StreamingCity {
  constructor(manifest,onProgress=()=>{},options={}) {
    this.instancingEnabled=options.instancing!==false;
    this.manifest=manifest;
    this.object=new THREE.Group();
    this.object.name='Cidade oficial | setores de runtime';
    this.object.userData={sourceFile:manifest.source.file,sourceSha256:manifest.source.sha256,
      sourceKind:'official_blender_sector_package',release:manifest.release,coordinateMapping:manifest.coordinates.runtime};
    this.options=manifest.settings.streaming;
    this.loaded=new Map(); this.pending=new Map(); this.errors=new Map();
    this.desired=new Set(); this.active=0; this.disposed=false;
    this.onProgress=onProgress;
    this.sectorHooks=null; // {onLoaded(entry,scene),onUnloaded(entry,scene)}
    this.position=new THREE.Vector3();
    this.overview=false;
  }
  async initialize(position) {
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
  async load(entry) {
    if(this.loaded.has(entry.id)) return;
    if(this.pending.has(entry.id)) return this.pending.get(entry.id);
    const work=(async()=>{
      this.active++;
      try {
        const gltf=await loadGlbAsset(entry);
        if(this.disposed || !this.desired.has(entry.id)) { disposeScene(gltf.scene); return; }
        gltf.scene.traverse(object=>{
          if(!object.isMesh) return;
          object.castShadow=true; object.receiveShadow=true;
          // Mantém sidedness e materiais definidos no Blender.
        });
        gltf.scene.name=entry.id;
        // Instancing/merge visual antes dos hooks: hooks de ruas/agua
        // veem a cena final; ground/water nao sao otimizados aqui.
        if(this.instancingEnabled) optimizeSectorScene(gltf.scene,entry);
        this.object.add(gltf.scene);
        this.loaded.set(entry.id,gltf.scene);
        this.errors.delete(entry.id);
        this.sectorHooks?.onLoaded?.(entry,gltf.scene);
      } catch(error) {
        this.errors.set(entry.id,error.message);
        throw error;
      } finally {
        this.active--;
        this.pending.delete(entry.id);
        this.onProgress(this.getStats());
      }
    })();
    this.pending.set(entry.id,work);
    return work;
  }
  setInterest(position,overview) {
    this.position.copy(position); this.overview=overview;
    this.desired=new Set(this.manifest.sectors.filter(s=>s.always_loaded || overview ||
      distanceToBounds(position,s.bounds)<=this.options.load_radius_m).map(s=>s.id));
  }
  update(position,overview=false) {
    this.setInterest(position,overview);
    for(const entry of this.manifest.sectors) {
      if(!entry.always_loaded && !overview && this.loaded.has(entry.id) &&
         distanceToBounds(position,entry.bounds)>this.options.unload_radius_m) {
        this.sectorHooks?.onUnloaded?.(entry,this.loaded.get(entry.id));
        disposeScene(this.loaded.get(entry.id)); this.loaded.delete(entry.id);
      }
    }
    const queue=sortSectorsForLoad(this.manifest.sectors.filter(s=>this.desired.has(s.id) &&
      !this.loaded.has(s.id) && !this.pending.has(s.id) && !this.errors.has(s.id)),position);
    for(const entry of queue.slice(0,Math.max(0,this.options.concurrency-this.active))) {
      this.load(entry).catch(error=>console.error('Falha de setor oficial:',entry.id,error));
    }
    this.onProgress(this.getStats());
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
  // Hooks de setor p/ quem precisa dos materiais reais do loader (ex.:
  // causticas no fundo) sem varrer a cena. Replay imediato dos ja
  // carregados: setores residentes/chao ja prontos entram antes.
  setSectorHooks(hooks) {
    this.sectorHooks=hooks;
    if(hooks?.onLoaded) for(const entry of this.manifest.sectors)
      if(this.loaded.has(entry.id)) hooks.onLoaded(entry,this.loaded.get(entry.id));
  }
  // position opcional: snapshot deve passar os pes do jogador; sem
  // argumento usa a posicao de interesse do streaming (camera).
  getStats(position=this.position) {
    const byRole={};
    for(const entry of this.manifest.sectors) {
      const role=entry.role??'sem-papel';
      byRole[role]??={loaded:0,total:0};
      byRole[role].total++;
      if(this.loaded.has(entry.id)) byRole[role].loaded++;
    }
    const readiness=this.readinessAt(position);
    return {loaded:this.loaded.size,total:this.manifest.sectors.length,pending:this.active,instancing:aggregateInstancingStats([...this.loaded.values()].map(scene=>scene.userData.instancing)),
      errors:[...this.errors.entries()],byRole,ready:readiness.ready,
      groundReady:readiness.groundReady,readiness};
  }
  dispose() { this.disposed=true;
    for(const entry of this.manifest.sectors) if(this.loaded.has(entry.id)) {
      this.sectorHooks?.onUnloaded?.(entry,this.loaded.get(entry.id));
      disposeScene(this.loaded.get(entry.id));
    }
    this.loaded.clear(); }
}
