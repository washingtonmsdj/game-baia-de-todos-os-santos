// Bay of All Saints — NPC por grafo, engine-neutro.
// Coordenadas runtime: [x, y(up), z], metros. Sem Three.js/Rapier/Blender.
// Travessia obedece a regra DECLARADA no dado (control.npc_rule de
// boas/crossing-control-decision-v1), nao inferencia de signal_group:
// wait_signal_phase espera o verde, gap_acceptance observa e exige
// brecha >= crossing_time_min_s, do_not_cross nao entra nem roteia.
const distXZ=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const dist3=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const finite3=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);

// Regra de controle da travessia, resolvida do dado. control presente
// manda e e validado por consistencia; sem control, so o legado
// sinalizado (signal_group declarado, ex. slice) ou o legado explicito
// exige_trafego_livre entram — signal_group=null sozinho NUNCA vira
// nao semaforizada por omissao: e do_not_cross (fail-closed).
export function regraControleTravessia(edge){
  if(edge?.kind!=='crossing')return {rule:null,source:null,valido:true,motivo:null,
    control_type:null,signal_group:null,crossing_time_min_s:null};
  const tempo=Number.isFinite(edge.crossing_time_min_s)&&edge.crossing_time_min_s>0
    ?edge.crossing_time_min_s:null;
  const c=edge.control;
  if(c){
    const base={source:'control',control_type:c.control_type??null,
      signal_group:edge.signal_group??null,crossing_time_min_s:tempo};
    if(c.schema!=='boas/crossing-control-decision-v1')
      return {...base,rule:'do_not_cross',valido:false,motivo:'control-schema-invalido'};
    if(c.npc_rule==='wait_signal_phase'){
      if(!edge.signal_group||c.signal_group!==edge.signal_group)
        return {...base,rule:'do_not_cross',valido:false,motivo:'control-sinal-sem-grupo'};
      return {...base,rule:'wait_signal_phase',valido:true,motivo:null};
    }
    if(c.npc_rule==='gap_acceptance'){
      if(edge.signal_group||c.signal_group)
        return {...base,rule:'do_not_cross',valido:false,motivo:'control-brecha-com-grupo'};
      if(!tempo)
        return {...base,rule:'do_not_cross',valido:false,motivo:'control-brecha-sem-tempo-minimo'};
      return {...base,rule:'gap_acceptance',valido:true,motivo:null};
    }
    if(c.npc_rule==='do_not_cross')
      return {...base,rule:'do_not_cross',valido:true,motivo:'controle-desconhecido'};
    return {...base,rule:'do_not_cross',valido:false,motivo:'control-npc-rule-desconhecida'};
  }
  if(edge.signal_group)
    return {rule:'wait_signal_phase',source:'legado-signal-group',valido:true,motivo:null,
      control_type:null,signal_group:edge.signal_group,crossing_time_min_s:tempo};
  if(edge.exige_trafego_livre||edge.espera_observacao_s>0)
    return {rule:'gap_acceptance',source:'legado-exige-trafego-livre',valido:true,motivo:null,
      control_type:null,signal_group:null,crossing_time_min_s:tempo};
  return {rule:'do_not_cross',source:'ausente',valido:false,motivo:'travessia-sem-control',
    control_type:null,signal_group:null,crossing_time_min_s:tempo};
}

export function validarGrafoNPC(grafo){
  const erros=[],avisos=[];
  if(grafo?.schema!=='boas/pedestrian-runtime-v1')erros.push('schema boas/pedestrian-runtime-v1 ausente');
  if(grafo?.coordinate_space!=='X,Z,-Y')erros.push('coordinate_space deve ser X,Z,-Y');
  const nodes=new Map();
  for(const n of grafo?.nodes??[]){
    if(!n.id||nodes.has(n.id))erros.push(`nó inválido/duplicado: ${n.id}`);
    if(!finite3(n.position))erros.push(`posição inválida: ${n.id}`);
    nodes.set(n.id,n);
  }
  if(nodes.size<2)erros.push('grafo precisa de ao menos 2 nós');
  const ids=new Set();
  for(const e of grafo?.edges??[]){
    if(!e.id||ids.has(e.id))erros.push(`aresta inválida/duplicada: ${e.id}`);
    ids.add(e.id);
    if(!nodes.has(e.from)||!nodes.has(e.to))erros.push(`aresta sem nó: ${e.id}`);
    if(e.from===e.to)erros.push(`aresta laço: ${e.id}`);
    if(e.access==='blocked')avisos.push(`aresta bloqueada fora da rota: ${e.id}`);
    if(e.kind==='crossing'){
      const regra=regraControleTravessia(e);
      if(!regra.valido)erros.push(`travessia com control invalido (${regra.motivo}): ${e.id}`);
      else if(regra.rule==='do_not_cross')avisos.push(`travessia do_not_cross fora da rota: ${e.id}`);
    }
    if(e.width_m!=null&&!(e.width_m>0))erros.push(`largura inválida: ${e.id}`);
  }
  for(const s of grafo?.spawns??[])if(!nodes.has(s.node_id))erros.push(`spawn sem nó: ${s.node_id}`);
  return {ok:erros.length===0,erros,avisos,nodes:nodes.size,edges:ids.size};
}

export class GrafoNPC{
  constructor(grafo){
    const v=validarGrafoNPC(grafo);
    if(!v.ok)throw new Error(v.erros.join('; '));
    this.grafo=grafo;this.nodes=new Map(grafo.nodes.map(n=>[n.id,n]));this.adj=new Map([...this.nodes.keys()].map(id=>[id,[]]));
    for(const e of grafo.edges){
      if(e.access==='blocked'||regraControleTravessia(e).rule==='do_not_cross')continue;
      const custo=e.cost_m??dist3(this.nodes.get(e.from).position,this.nodes.get(e.to).position);
      const item={edge:e,custo};
      this.adj.get(e.from).push({...item,to:e.to});
      if(e.bidirectional!==false)this.adj.get(e.to).push({...item,to:e.from});
    }
  }
  rota(origem,destino,{bloqueadas=null,penalidades=null}={}){
    if(!this.nodes.has(origem)||!this.nodes.has(destino))return null;
    const fora=bloqueadas instanceof Set?bloqueadas:new Set(bloqueadas??[]);
    const dist=new Map([[origem,0]]),prev=new Map(),abertos=new Set([origem]);
    while(abertos.size){
      let atual=null,melhor=Infinity;
      for(const id of abertos)if(dist.get(id)<melhor){melhor=dist.get(id);atual=id;}
      if(atual===destino)break;
      abertos.delete(atual);
      for(const {edge,to,custo} of this.adj.get(atual)){
        if(fora.has(edge.id))continue;
        const nd=melhor+custo+(penalidades?.get?.(edge.id)??0);
        if(nd<(dist.get(to)??Infinity)){dist.set(to,nd);prev.set(to,{from:atual,edge});abertos.add(to);}
      }
    }
    if(!dist.has(destino))return null;
    const nodes=[destino],edges=[];let cur=destino;
    while(cur!==origem){const p=prev.get(cur);edges.unshift(p.edge);cur=p.from;nodes.unshift(cur);}
    return {nodes,edges,cost_m:dist.get(destino)};
  }
}

// Bloqueios dinâmicos compartilhados (obra, alagamento, evento, interdição).
// Tempo em segundos de simulação, o mesmo relógio que o NPC acumula no update.
export class RegistroBloqueios{
  constructor(){this.itens=new Map();this.versao=0;}
  bloquear(edgeId,{agora=0,duracao=null,motivo='fechada',imediato=false}={}){
    this.itens.set(edgeId,{edgeId,motivo,imediato,desde:agora,ate:duracao==null?null:agora+duracao});
    this.versao++;return this.itens.get(edgeId);
  }
  desbloquear(edgeId){if(this.itens.delete(edgeId))this.versao++;}
  limparExpirados(agora){
    let mudou=false;
    for(const [id,b] of this.itens)if(b.ate!=null&&agora>=b.ate){this.itens.delete(id);mudou=true;}
    if(mudou)this.versao++;
    return mudou;
  }
  ativo(edgeId,agora=0){const b=this.itens.get(edgeId);return !!b&&(b.ate==null||agora<b.ate);}
  info(edgeId){return this.itens.get(edgeId)??null;}
  idsAtivos(agora=0){this.limparExpirados(agora);return new Set(this.itens.keys());}
}

// Travessia candidata sem sinal: livre = nenhum carro em movimento no
// corredor da faixa (<4,5 m do segmento) nem aproximando rápido
// (<12 m e >4 m/s). Carro parado conta como cedendo, senão o carro que
// freia pelo pedestre e o pedestre que espera o carro travam um no outro.
export function travessiaLivreDeCarros(from,to,cars=[]){
  const dx=to[0]-from[0],dz=to[2]-from[2],len2=dx*dx+dz*dz;
  for(const car of cars??[]){
    const pos=car?.p??car?.position;if(!finite3(pos))continue;
    const speed=car.speed??0;
    const u=len2>0?Math.max(0,Math.min(1,((pos[0]-from[0])*dx+(pos[2]-from[2])*dz)/len2)):0;
    const d=Math.hypot(pos[0]-(from[0]+dx*u),pos[2]-(from[2]+dz*u));
    if(speed>.5&&d<4.5)return false;
    if(speed>4&&d<12)return false;
  }
  return true;
}

// Gap acceptance: alem do corredor livre agora, nenhum carro em
// movimento pode alcancar o corredor da travessia antes de
// tempoMinimoS (crossing_time_min_s declarado: brecha recalibrada
// pos-cedencia do carro -- entrar, ser reconhecido ocupante e o carro
// frear com margem; nao e mais a travessia inteira do pedestre lento). Com heading/direction do carro, o ETA e ate o
// ponto de conflito (raio do carro x segmento); carro que ja passou ou
// nao cruza o corredor nao bloqueia. Sem heading nao da para provar a
// brecha: conservador num raio imediato de 30 m. Carro parado cede.
export function brechaAceitavelTravessia(from,to,cars=[],{tempoMinimoS=null}={}){
  if(!travessiaLivreDeCarros(from,to,cars))return false;
  if(!(tempoMinimoS>0))return true;
  const dx=to[0]-from[0],dz=to[2]-from[2],len2=dx*dx+dz*dz;
  for(const car of cars??[]){
    const pos=car?.p??car?.position;if(!finite3(pos))continue;
    const speed=car.speed??0;if(!(speed>.5))continue;
    const u0=len2>0?Math.max(0,Math.min(1,((pos[0]-from[0])*dx+(pos[2]-from[2])*dz)/len2)):0;
    const dSeg=Math.hypot(pos[0]-(from[0]+dx*u0),pos[2]-(from[2]+dz*u0));
    const bruto=car.heading??car.direction??car.velocity;
    const hl=Array.isArray(bruto)?Math.hypot(bruto[0]??0,bruto[2]??0):0;
    if(!(hl>.0001)){
      if(dSeg<Math.min(30,speed*tempoMinimoS))return false;
      continue;
    }
    const hx=bruto[0]/hl,hz=bruto[2]/hl;
    // Ponto mais proximo entre o raio do carro (s>=0) e o segmento (u em [0,1]).
    const rx=pos[0]-from[0],rz=pos[2]-from[2];
    const a=hx*hx+hz*hz,b=hx*dx+hz*dz,c=len2,d=hx*rx+hz*rz,e=dx*rx+dz*rz;
    const den=a*c-b*b;
    let s=den>1e-9?(b*e-c*d)/den:0,u=den>1e-9?(a*e-b*d)/den:u0;
    u=Math.max(0,Math.min(1,u));
    s=Math.max(0,(from[0]+dx*u-pos[0])*hx+(from[2]+dz*u-pos[2])*hz);
    u=len2>0?Math.max(0,Math.min(1,((pos[0]+hx*s-from[0])*dx+(pos[2]+hz*s-from[2])*dz)/len2)):0;
    const px=pos[0]+hx*s,pz=pos[2]+hz*s;
    const miss=Math.hypot(px-(from[0]+dx*u),pz-(from[2]+dz*u));
    if(miss>4.5)continue; // nao cruza o corredor da travessia
    if(s/speed<tempoMinimoS)return false;
  }
  return true;
}

export class NPCGrafo{
  constructor(grafo,{id=0,origem,destino,speed=1.35,groundY=null,bloqueios=null,replanCooldown=.5,esperaReplanejar=8,lane=0}={}){
    this.graph=grafo instanceof GrafoNPC?grafo:new GrafoNPC(grafo);
    this.id=id;this.speed=speed;this.lane=lane;this.groundY=groundY;this.walked=0;this.waiting=false;this.done=false;
    this.bloqueios=bloqueios??new RegistroBloqueios();
    this.replanCooldown=replanCooldown;this.esperaReplanejar=esperaReplanejar;
    this.clock=0;this.replans=0;this.ultimoReplan=-Infinity;this.versaoVista=this.bloqueios.versao;
    this.estado='andando';this.motivoEspera=null;this.esperaAcumulada=0;this.voltando=false;this.esperaObservacao=0;
    this.bloqueioLocal=new Map(); // congestionamento: só este NPC evita, com TTL
    this.definirRota(origem,destino);
  }
  _comLane(base,heading=this.heading){return [base[0]+heading[2]*this.lane,base[1],base[2]-heading[0]*this.lane];}
  definirRota(origem,destino){
    this.origem=origem;this.destino=destino;
    this.route=this.graph.rota(origem,destino,{bloqueadas:this._fora()});
    if(!this.route)throw new Error(`sem rota NPC ${origem} -> ${destino}`);
    this.nodeIndex=0;this.edgeIndex=0;this.t=0;
    const base=this.graph.nodes.get(origem).position.slice();
    const prox=this.route.nodes[1]?this.graph.nodes.get(this.route.nodes[1]).position:base;
    const dir=[prox[0]-base[0],0,prox[2]-base[2]],l=Math.hypot(dir[0],dir[2]);
    this.heading=l>.0001?[dir[0]/l,0,dir[2]/l]:[0,0,1];
    // Volta (chegou e inverte o sentido): manter a posicao atual, a lane
    // nova entra suave pelo teto de passo — sem salto lateral no no.
    this.p=(this.p&&dist3(this.p,base)<2)?this.p.slice():this._comLane(base);
    this.crossing=false;this.done=origem===destino;
    this.estado=this.done?'chegou':'andando';this.voltando=false;this.esperaAcumulada=0;this.esperaObservacao=0;
    return this.route;
  }
  _fora(){
    const fora=this.bloqueios.idsAtivos(this.clock);
    for(const [id,ate] of this.bloqueioLocal){if(this.clock>=ate)this.bloqueioLocal.delete(id);else fora.add(id);}
    return fora;
  }
  // Replaneja a partir de um nó, sem teleporte: só troca o trecho ainda não andado.
  replanejar(deNodeId,{forcar=false}={}){
    const versaoMudou=this.bloqueios.versao!==this.versaoVista;
    if(!forcar&&!versaoMudou&&this.clock-this.ultimoReplan<this.replanCooldown)return false;
    this.versaoVista=this.bloqueios.versao;this.ultimoReplan=this.clock;
    const nova=this.graph.rota(deNodeId,this.destino,{bloqueadas:this._fora()});
    if(!nova)return false;
    this.route=nova;this.nodeIndex=0;this.edgeIndex=0;this.t=0;
    this.replans++;this.estado='andando';this.motivoEspera=null;this.esperaAcumulada=0;this.voltando=false;
    this.done=deNodeId===this.destino;if(this.done)this.estado='chegou';
    return true;
  }
  _semRota(motivo){
    this.estado='sem-rota';this.waiting=true;this.motivoEspera=motivo;return this.snapshot();
  }
  update(dt,{signalGreen=()=>true,others=[],player=null,cars=[]}={}){
    this.waiting=false;
    if(this.done||dt<=0)return this.snapshot();
    this.clock+=dt;
    const expirou=this.bloqueios.limparExpirados(this.clock);
    let edge=this.route.edges[this.edgeIndex];
    let fromId=this.route.nodes[this.edgeIndex],toId=this.route.nodes[this.edgeIndex+1];
    const fora=this._fora();
    const restantes=this.route.edges.slice(this.edgeIndex);
    const bloqueadaAdiante=restantes.find(e=>fora.has(e.id));
    // Rota bloqueada: replaneja sem teleporte e sem parar dentro da travessia.
    if(bloqueadaAdiante&&edge.kind!=='crossing'){
      const atualBloqueada=fora.has(edge.id);
      const info=this.bloqueios.info(edge.id);
      if(atualBloqueada&&this.t>0&&info?.imediato)this.voltando=true;
      else if(atualBloqueada&&this.t===0){
        if(!this.replanejar(fromId))return this._semRota(info?.motivo??'rota-bloqueada');
        edge=this.route.edges[this.edgeIndex];fromId=this.route.nodes[this.edgeIndex];toId=this.route.nodes[this.edgeIndex+1];
      }else if(!atualBloqueada&&this.t===0){
        // Bloqueio mais adiante: troca já a partir deste nó, se houver alternativa.
        if(this.replanejar(fromId)){
          edge=this.route.edges[this.edgeIndex];fromId=this.route.nodes[this.edgeIndex];toId=this.route.nodes[this.edgeIndex+1];
        } // sem alternativa: anda até o nó antes do bloqueio e espera lá, não no meio da rua
      }
      // atualBloqueada com t>0 sem imediato: já está dentro, sai pelo fim da aresta.
      // bloqueio adiante com t>0: termina esta aresta e replaneja no próximo nó.
    }
    if(this.estado==='sem-rota'&&(expirou||this.bloqueios.versao!==this.versaoVista||this.clock-this.ultimoReplan>=this.replanCooldown)){
      if(this.replanejar(this.route.nodes[this.nodeIndex],{forcar:true})){
        edge=this.route.edges[this.edgeIndex];fromId=this.route.nodes[this.edgeIndex];toId=this.route.nodes[this.edgeIndex+1];
      }else return this._semRota(this.motivoEspera??'rota-bloqueada');
    }else if(this.estado==='sem-rota')return this._semRota(this.motivoEspera??'rota-bloqueada');
    const from=this.graph.nodes.get(fromId).position,to=this.graph.nodes.get(toId).position;
    const length=Math.max(.0001,dist3(from,to));
    const speed=edge.kind==='steps'?this.speed*.65:this.speed;
    if(this.voltando){
      this.estado='voltando';
      const nextT=Math.max(0,this.t-dt*speed/length);
      const dir=[from[0]-to[0],0,from[2]-to[2]],l=Math.hypot(dir[0],dir[2]);
      if(l>.0001)this.heading=[dir[0]/l,0,dir[2]/l];
      let next=this._comLane(from.map((v,i)=>v+(to[i]-v)*nextT));
      // Mesmo teto de passo do ramo normal: ao inverter o sentido a lane
      // troca de lado (2*lane) e sem teto o NPC saltava ~0,72 m num tick
      // (medido no smoke calcada 2026-12-14, npc1/sw-20).
      const saltoV=dist3(this.p,next),tetoV=speed*dt;
      if(saltoV>tetoV&&saltoV>0)next=this.p.map((v,i)=>v+(next[i]-v)*tetoV/saltoV);
      this.walked+=dist3(this.p,next);this.p=next;this.t=nextT;this.crossing=false;
      if(this.groundY){const y=this.groundY(this.p);if(Number.isFinite(y))this.p[1]=y;}
      if(this.t<=0){this.voltando=false;
        if(!this.replanejar(fromId,{forcar:true}))return this._semRota(this.bloqueios.info(edge.id)?.motivo??'rota-bloqueada');}
      return this.snapshot();
    }
    // Controle da travessia pela regra declarada (control.npc_rule);
    // ja dentro (t>0), termina mesmo se o sinal fechar / brecha sumir.
    if(edge.kind==='crossing'&&this.t===0){
      const regra=regraControleTravessia(edge);
      if(regra.rule==='do_not_cross'){
        this.waiting=true;this.crossing=false;this.estado='aguardando-controle';
        this.motivoEspera=regra.motivo??'controle-desconhecido';return this.snapshot();
      }
      if(regra.rule==='wait_signal_phase'&&!signalGreen(regra.signal_group)){
        this.waiting=true;this.crossing=false;this.estado='aguardando-sinal';this.motivoEspera='sinal-ped';return this.snapshot();
      }
      if(regra.rule==='gap_acceptance'){
        // Observa primeiro no meio-fio; a brecha e conferida na entrada,
        // sem reiniciar a observacao a cada carro que passa.
        const exigido=edge.espera_observacao_s??0;
        if(this.esperaObservacao<exigido){
          this.esperaObservacao+=dt;this.waiting=true;this.crossing=false;
          this.estado='aguardando-observacao';this.motivoEspera='observando-travessia';return this.snapshot();
        }
        if(!brechaAceitavelTravessia(from,to,cars,{tempoMinimoS:regra.crossing_time_min_s})){
          this.waiting=true;this.crossing=false;
          this.estado='aguardando-trafego';this.motivoEspera='brecha-insuficiente';return this.snapshot();
        }
        this.esperaObservacao=0;
      }
    }
    const dir=[to[0]-from[0],0,to[2]-from[2]],l=Math.hypot(dir[0],dir[2]);
    const heading=l>.0001?[dir[0]/l,0,dir[2]/l]:this.heading;
    const nextT=Math.min(1,this.t+dt*speed/length);
    let next=this._comLane(from.map((v,i)=>v+(to[i]-v)*nextT),heading);
    // Lane lateral gira no canto: sem teto de passo a posicao saltaria
    // de lado num tick. Teto = velocidade*dt, o NPC corta o canto suave.
    const salto=dist3(this.p,next),teto=speed*dt;
    if(salto>teto&&salto>0)next=this.p.map((v,i)=>v+(next[i]-v)*teto/salto);
    // Avoidance so bloqueia quem esta A FRENTE: quem espera atras, na entrada
    // da travessia, nao pode prender quem ja entrou — senao crossing=true
    // segura o clearance (allRed) para sempre e o ciclo morre (medido).
    // Corredor, nao circulo: quem esta ao lado (lateral >= 0,45 m) nao
    // bloqueia mesmo a <0,65 m. O circulo criava deadlock circular na
    // saida da travessia: quem ja saiu era bloqueado por quem ainda cruzava
    // atras-lateral, e quem cruzava era bloqueado por quem saiu — a fase
    // ped de 12 s virava 24,5 s de travessia e o clearance segurava o
    // ciclo (medido: travessia-ocupada 31,4 s em 240 s).
    const noCorredor=(p,raio,lateralMax)=>{
      const rx=p[0]-this.p[0],rz=p[2]-this.p[2];
      const longitudinal=rx*heading[0]+rz*heading[2];
      const lateral=Math.abs(rx*heading[2]-rz*heading[0]);
      return longitudinal>0&&lateral<lateralMax&&distXZ(p,next)<raio;
    };
    // Prioridade de quem esta NA travessia: quem ja saiu (ou ainda nao
    // entrou) nao para por quem esta cruzando — parar na saida prende
    // quem cruza atras e o clearance segura o ciclo (deadlock circular
    // medido na saida, travessia de 17-24 s numa fase de 12 s).
    const euNaTravessia=edge.kind==='crossing'&&this.t>0;
    // Deadlock de frente no canto da travessia (medido t=424 s em 600 s):
    // quem esta a 99% de sair e quem acabou de entrar no sentido oposto
    // ficam a <0,65 m um do outro na virada da lane e cada um bloqueia o
    // outro para sempre; crossing=true segura o clearance (allRed) e o
    // ciclo inteiro morre. Desempate deterministico apos 2 s de espera
    // mutua: quem tem mais progresso na travessia (depois, id menor)
    // passa espremido por quem tambem esta aguardando-passagem; o outro
    // continua esperando. Jogador nunca e espremido.
    const meuProgresso=euNaTravessia?this.t:-1;
    const tenhoPrioridade=o=>{
      // Bloqueador parado em qualquer espera (passagem/trafego/observacao/
      // sem-rota) entra no desempate; quem anda ou volta, nao e espremido.
      const parado=o.estado==='sem-rota'||String(o.estado??'').startsWith('aguardando-');
      if(!parado||this.esperaAcumulada<2)return false;
      const progressoO=o.progressoTravessia??-1;
      if(meuProgresso!==progressoO)return meuProgresso>progressoO;
      return this.id<(o.id??Infinity);
    };
    const bloqueadores=others.filter(o=>o!==this&&o.estado!=='aguardando-sinal'&&(euNaTravessia||!o.crossing)&&noCorredor(o.p,.65,.45));
    const bloqueado=bloqueadores.some(o=>!tenhoPrioridade(o))||(player&&noCorredor(player,.75,.55));
    if(!bloqueado&&bloqueadores.length)this.passagensPrioridade=(this.passagensPrioridade??0)+1;
    if(bloqueado){
      this.waiting=true;this.estado='aguardando-passagem';this.esperaAcumulada+=dt;
      // Congestionamento longo fora de travessia: evita esta aresta por um tempo e replaneja.
      if(this.esperaAcumulada>=this.esperaReplanejar&&edge.kind!=='crossing'){
        this.bloqueioLocal.set(edge.id,this.clock+15);this.esperaAcumulada=0;
        // Sem rota alternativa evitando a aresta (acesso unico, ex. sw-20
        // ate a parada), voltar so gera ciclo voltando->sem-rota->reentra
        // (medido npc1/sw-20). Continua esperando o desempate liberar.
        if(!this.graph.rota(fromId,this.destino,{bloqueadas:this._fora()}))
          this.bloqueioLocal.delete(edge.id);
        else if(this.t>0)this.voltando=true;
        else if(this.replanejar(fromId,{forcar:true}))this.estado='andando';
        else this.bloqueioLocal.delete(edge.id); // sem alternativa: continua esperando, sem fingir rota
      }
      return this.snapshot();
    }
    // Espera so zera sem bloqueador: com prioridade ativa, zerar a
    // cada tick fazia o NPC avancar um passo a cada 2 s.
    if(!bloqueadores.length)this.esperaAcumulada=0;
    this.estado='andando';this.motivoEspera=null;
    this.heading=heading;
    this.walked+=dist3(this.p,next);this.p=next;this.t=nextT;this.crossing=edge.kind==='crossing';
    if(this.groundY){const y=this.groundY(this.p);if(Number.isFinite(y))this.p[1]=y;}
    if(this.t>=1){
      this.edgeIndex++;this.nodeIndex++;this.t=0;this.crossing=false;
      if(this.edgeIndex>=this.route.edges.length){this.done=true;this.estado='chegou';}
      else{
        // Chegou a um nó: se o resto da rota está bloqueado, replaneja daqui.
        const resto=this.route.edges.slice(this.edgeIndex),fora2=this._fora();
        if(resto.some(e=>fora2.has(e.id))&&!this.replanejar(this.route.nodes[this.nodeIndex]))
          return this._semRota(this.bloqueios.info(resto.find(e=>fora2.has(e.id)).id)?.motivo??'rota-bloqueada');
      }
    }
    return this.snapshot();
  }
  snapshot(){return {id:this.id,position:this.p.slice(),heading:this.heading.slice(),crossing:this.crossing,waiting:this.waiting,done:this.done,walked:this.walked,node:this.route.nodes[this.nodeIndex],edge:this.route.edges[this.edgeIndex]?.id??null,estado:this.estado,destino:this.destino,replans:this.replans,motivoEspera:this.motivoEspera,regraControle:regraControleTravessia(this.route.edges[this.edgeIndex]).rule,brechaMinima_s:regraControleTravessia(this.route.edges[this.edgeIndex]).crossing_time_min_s,esperaObservacao_s:Math.round(this.esperaObservacao*100)/100,passagensPrioridade:this.passagensPrioridade??0,bloqueadas:[...this._fora()]};}
}

export function grafoDoSliceUrbano(config){
  const [a,b]=config.crossing.points;
  const dir=[b[0]-a[0],0,b[2]-a[2]],l=Math.hypot(dir[0],dir[2])||1;
  const side=[dir[2]/l,0,-dir[0]/l];
  const shift=(p,m)=>[p[0]+side[0]*m,p[1]+.12,p[2]+side[2]*m];
  const nodes=[
    {id:'calcada-a-10m',position:shift(a,10),kind:'sidewalk'},
    {id:'travessia-a',position:shift(a,0),kind:'crossing'},
    {id:'travessia-b',position:shift(b,0),kind:'crossing'},
    {id:'calcada-b-10m',position:shift(b,10),kind:'sidewalk'},
  ];
  return {schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',nodes,edges:[
    {id:'calcada-a',from:'calcada-a-10m',to:'travessia-a',kind:'sidewalk',width_m:1.7,width_verified:false,access:'candidate'},
    {id:'travessia',from:'travessia-a',to:'travessia-b',kind:'crossing',signal_group:'ped',access:'candidate',
      crossing_time_min_s:Math.ceil(l+2),
      control:{schema:'boas/crossing-control-decision-v1',
        control_type:'signalized_adaptation_candidate',signal_group:'ped',
        location_verified:false,fidelity_claim:false,
        npc_rule:'wait_signal_phase',vehicle_rule:'signal_phase',approved:false}},
    {id:'calcada-b',from:'travessia-b',to:'calcada-b-10m',kind:'sidewalk',width_m:1.7,width_verified:false,access:'candidate'},
  ],spawns:[{node_id:'calcada-a-10m',rate_per_min:2},{node_id:'calcada-b-10m',rate_per_min:2}]};
}
