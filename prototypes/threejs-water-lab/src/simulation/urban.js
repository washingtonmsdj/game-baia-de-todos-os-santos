// Regras independentes do renderizador. Distâncias em metros, tempo em segundos.
// Rota fechada (tour do slice) e rota aberta (viagem origem->destino da IA)
// convivem: fechada usa s modular; aberta tem começo e fim — o carro freia
// no destino, espera, e a próxima viagem nasce do destino (sem teleporte).
import {NPCGrafo,GrafoNPC,RegistroBloqueios,regraControleTravessia} from './npcGrafo.js';
import {prepararFontePedonal} from './pedestrianSource.js';
import {criarRotinasNPC,RotinaNPC} from './npcRotinas.js';
import {prepararSignalNodes,estadoDosFocos} from './signalNodes.js';
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const modulo=(s,length)=>(s%length+length)%length;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
// Headway de seguimento: gap parado (para-choque) + tempo de headway sobre
// a velocidade do lider. A curva antiga tratava o lider como obstaculo
// parado (desired=sqrt(2*b*(gap-s0))): sem gap de equilibrio — qualquer
// gap >= s0+v^2/(2b) ficava (medido 8,49 m a 5 m/s, headway 2,66 s) — e o
// seguidor freava na largada da fila (descarga 2,25 s/carro). Agora o
// desired do seguidor parte da velocidade do lider: equilibrio em
// gap = s0 + T*vLider, e lider parado volta a curva de parada de antes.
const HEADWAY={gapParado:2.2,tempo:0.5,frenagem:3,tau:1.2};

// Cedencia declarada (vehicle_rule=yield_to_pedestrian_in_crossing das
// travessias nao semaforizadas candidatas): pedestre DENTRO do corredor
// (NPC na aresta de travessia ou jogador no segmento) vira linha de
// parada antes da faixa, nao obstaculo generico so quando ja esta na
// frente do carro. Quem espera no meio-fio nao segura o carro; travessia
// sinalizada continua governada pela fase (vehicle_rule=signal_phase).
// Carro que ja passou da linha de parada quando o pedestre entra limpa
// o corredor em vez de parar dentro dele (o obstaculo generico de
// pedestre na frente continua valendo como emergencia).
const CEDENCIA={folgaParadaM:1,alcanceM:45,raioPedestreM:.35};
const finite3=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
function distanciaSegmentoXZ(p,a,b){
  const dx=b[0]-a[0],dz=b[2]-a[2],len2=dx*dx+dz*dz;
  const u=len2>0?clamp(((p[0]-a[0])*dx+(p[2]-a[2])*dz)/len2,0,1):0;
  const q=[a[0]+dx*u,a[1]+(b[1]-a[1])*u,a[2]+dz*u];
  return {distance:Math.hypot(p[0]-q[0],p[2]-q[2]),u,point:q};
}
export function travessiasDeCedencia(grafo){
  const nodes=new Map((grafo?.nodes??[]).map(n=>[n.id,n.position]));
  const out=[];
  for(const e of grafo?.edges??[]){
    if(e.kind!=='crossing'||e.control?.vehicle_rule!=='yield_to_pedestrian_in_crossing')continue;
    const regra=regraControleTravessia(e);
    if(!regra.valido||regra.rule!=='gap_acceptance')continue;
    const from=nodes.get(e.from),to=nodes.get(e.to);
    if(!finite3(from)||!finite3(to))continue;
    const width=Number.isFinite(e.width_m)&&e.width_m>0?clamp(e.width_m,1,4):1.7;
    out.push({id:e.crossing_id??e.id,edgeId:e.id,from:from.slice(),to:to.slice(),
      width_m:width,rule:e.control.vehicle_rule,approved:e.approved===true});
  }
  return out;
}
export function ocupantesCedencia(crossing,pedestrians=[],player=null){
  const dentro=p=>{
    if(!finite3(p))return false;
    const d=distanciaSegmentoXZ(p,crossing.from,crossing.to);
    return d.distance<=crossing.width_m/2+CEDENCIA.raioPedestreM&&Math.abs(p[1]-d.point[1])<3;
  };
  const ocupantes=[];
  for(const ped of pedestrians??[])
    if(ped?.crossing&&ped.edge===crossing.edgeId&&dentro(ped.p))ocupantes.push(ped.id);
  if(player&&dentro(player))ocupantes.push('jogador');
  return ocupantes;
}
function intersecaoSegmentosXZ(a,b,c,d){
  const r=[b[0]-a[0],b[2]-a[2]],s=[d[0]-c[0],d[2]-c[2]];
  const den=r[0]*s[1]-r[1]*s[0];
  if(Math.abs(den)<1e-9)return null;
  const t=((c[0]-a[0])*s[1]-(c[2]-a[2])*s[0])/den;
  const u=((c[0]-a[0])*r[1]-(c[2]-a[2])*r[0])/den;
  return t>=0&&t<=1&&u>=0&&u<=1?{t,u}:null;
}
// Linhas de parada de cedencia da rota: intersecao geometrica da rota
// com o segmento da travessia, recuada meia largura da faixa + meio
// carro + folga. Rota que nao cruza a travessia nao cede nela.
export function paradasCedenciaNaRota(route,crossing,carLength=4.8){
  const paradas=[];
  for(let i=0;i<route.samples.length-1;i++){
    const a=route.samples[i],b=route.samples[i+1];
    const hit=intersecaoSegmentosXZ(a.p,b.p,crossing.from,crossing.to);
    if(!hit)continue;
    const conflitoS=a.s+(b.s-a.s)*hit.t;
    const paradaS=conflitoS-(crossing.width_m/2+carLength/2+CEDENCIA.folgaParadaM);
    if(paradas.some(p=>Math.abs(p.conflitoS-conflitoS)<2))continue;
    paradas.push({crossingId:crossing.id,edgeId:crossing.edgeId,rule:crossing.rule,
      conflitoS,paradaS,width_m:crossing.width_m});
  }
  return paradas;
}
export function paradaCedenciaAdiante(route,crossingId,carS){
  let best=null;
  for(const p of route.cedenciaParadas??[]){
    if(p.crossingId!==crossingId)continue;
    const gapM=route.ahead(carS,p.paradaS);
    if(gapM<0||gapM>CEDENCIA.alcanceM)continue;
    if(!best||gapM<best.gapM)best={...p,gapM};
  }
  return best;
}

export class Route {
  constructor(record) {
    Object.assign(this,record);
    this.fechada=record.fechada!==false;
    const curve=[];
    if(this.fechada) {
      const points=record.points.slice(0,-1);
      for(let i=0;i<points.length;i++) {
        const p=points[i],prev=points[(i+points.length-1)%points.length],next=points[(i+1)%points.length];
        const trim=Math.min(2.1,distance(prev,p)*.28,distance(p,next)*.28);
        const a=lerp(p,prev,trim/distance(prev,p)),b=lerp(p,next,trim/distance(p,next));
        for(let k=0;k<=6;k++) { const t=k/6;curve.push(lerp(lerp(a,p,t),lerp(p,b,t),t)); }
      }
      curve.push(curve[0]);
    } else {
      const points=record.points;
      curve.push(points[0]);
      for(let i=1;i<points.length-1;i++) {
        const p=points[i],prev=points[i-1],next=points[i+1];
        const trim=Math.min(2.1,distance(prev,p)*.28,distance(p,next)*.28);
        const a=lerp(p,prev,trim/distance(prev,p)),b=lerp(p,next,trim/distance(p,next));
        for(let k=0;k<=6;k++) { const t=k/6;curve.push(lerp(lerp(a,p,t),lerp(p,b,t),t)); }
      }
      curve.push(points.at(-1));
    }
    this.samples=[{p:curve[0],s:0}];let s=0;
    for(let i=1;i<curve.length;i++) {
      const a=curve[i-1],b=curve[i],n=Math.max(1,Math.ceil(distance(a,b)/.8));
      for(let j=1;j<=n;j++) {const p=lerp(a,b,j/n);s+=distance(this.samples.at(-1).p,p);this.samples.push({p,s});}
    }
    this.length=s;
  }
  at(position) {
    const s=this.fechada?modulo(position,this.length):clamp(position,0,this.length);
    let low=0,high=this.samples.length-1;
    while(high-low>1) {const mid=(high+low)>>1;if(this.samples[mid].s<s)low=mid;else high=mid;}
    const a=this.samples[low],b=this.samples[high],p=lerp(a.p,b.p,(s-a.s)/Math.max(.0001,b.s-a.s));
    const direction=lerp([0,0,0],b.p,1).map((v,i)=>v-a.p[i]);const l=Math.hypot(...direction);
    return {p,direction:direction.map(v=>v/l)};
  }
  project(p,around=null,range=Infinity) {
    let best=null;
    for(let i=0;i<this.samples.length-1;i++) {
      const a=this.samples[i],b=this.samples[i+1];
      if(around!==null) {
        const delta=this.fechada?modulo(a.s-around,this.length):a.s-around;
        if(this.fechada?delta>range:(delta<-6||delta>range))continue;
      }
      const dx=b.p[0]-a.p[0],dz=b.p[2]-a.p[2],len=dx*dx+dz*dz;
      const t=Math.max(0,Math.min(1,((p[0]-a.p[0])*dx+(p[2]-a.p[2])*dz)/Math.max(.0001,len)));
      const q=lerp(a.p,b.p,t),d=distance(p,q),s=a.s+(b.s-a.s)*t;
      if(!best || d<best.distance)best={s,distance:d};
    }
    return best;
  }
  ahead(s,target) {return this.fechada?modulo(target-s,this.length):target-s;}
}

export class UrbanSimulation {
  // fontePedonal: resultado de prepararFontePedonal() (grafo real drapeado
  // ou slice). Sem ela, o padrão segue o slice urbano — smoke não muda.
  constructor(config,carLength=4.8,fontePedonal=null,signalGate=null) {
    // Gate semaforico do dado (signal-nodes): doc cru e preparado aqui;
    // sem dado valido, fallback declarado para as fases do slice.
    this.signalGate=signalGate?.fonte?signalGate:prepararSignalNodes(signalGate,config);
    this.config=config;this.carLength=carLength;
    this.modoViagem=Array.isArray(config.viagens)&&config.viagens.length>0;
    this.pedestrianSource=fontePedonal??prepararFontePedonal({config});
    this.pedestrianGraph=new GrafoNPC(this.pedestrianSource.grafo);
    this.pedestrianBlockages=new RegistroBloqueios();
    this.travessiasCedencia=travessiasDeCedencia(this.pedestrianSource.grafo);
    // Vida da cidade: no grafo real, 4 dos 6 NPCs tem rotina com sentido
    // (praca/mercado/elevador, dwell com atividade); os outros 2 seguem nos
    // pares perto do jogador. Outras fontes (slice/calcada) nao mudam.
    // Contrato de spawn (rodada 6): a rotina NAO sobrescreve o spawn
    // autoral perto do jogador. Ela so assume o NPC se a primeira parada
    // for alcancavel a pe a partir da origem do par autoral -- no grafo
    // atual os POIs (Cidade Baixa, componente de 125 nos) nao tem ligacao
    // pedonal com o componente do spawn (22 nos, Cidade Alta), e os 4
    // NPCs de rotina nasciam a 160-271 m do jogador (prova-spawns-npc-
    // reais vermelha). Sem rota, o NPC segue o par autoral perto e a
    // rotina fica declarada nao-aplicada no resumo; quando a costura
    // Alta-Baixa entrar no grafo, a rotina volta sozinha, sem teleporte:
    // o NPC nasce no spawn autoral e anda ate a primeira parada.
    this.rotinasNPC=this.pedestrianSource.fonte==='real-drapeado'
      ?criarRotinasNPC(this.pedestrianGraph,4)
      :{ok:false,motivo:'fonte-sem-rotina:'+this.pedestrianSource.fonte,rotinas:[]};
    this.rotinaAplicada=[false,false,false,false,false,false];
    if(this.rotinasNPC.ok){
      let aplicadas=0;
      for(let i=0;i<4;i++){
        const par=this.pedestrianSource.pares[i%this.pedestrianSource.pares.length];
        const primeira=this.rotinasNPC.rotinas[i].passos[0];
        this.rotinaAplicada[i]=!!this.pedestrianGraph.rota(par.origem,primeira.node);
        if(this.rotinaAplicada[i])aplicadas++;
      }
      this.rotinasNPC.resumo={...this.rotinasNPC.resumo,aplicadas,
        motivoNaoAplicada:aplicadas<4?'poi-inalcancavel-do-spawn-autoral':null};
    }
    this.cedenciasAtivas=[];
    this.routes=(this.modoViagem?config.viagens:config.routes).map(r=>this.prepararRota(r));
    this.time=0;this.phaseIndex=0;this.phaseTime=0;this.reservation=null;this.platoon=null;
    this.clearanceBlocked=null;this.ultimaDescarga={};this.headwaySoma=0;
    // Fase ped sob demanda (actuated): sem pedestre esperando/aproximando/
    // cruzando e sem jogador junto a travessia, a fase ped (e a limpeza
    // pedonal seguinte) e pulada; com demanda servida e travessia vazia,
    // o verde ped termina cedo (gap-out) apos o minimo. config.pedSobDemanda
    // ===false volta ao tempo fixo (A/B e fallback declarado).
    this.pedSobDemanda=config.pedSobDemanda!==false;
    this.pedCall=null;this.pedSemDemandaDesde=null;this.pedVazioDesde=null;this.pedDemandaAtual=null;
    // Verde veicular sob demanda (actuated, espelho da fase ped): verde
    // main/side sem carro na aproximacao (detector de 20 m antes da linha
    // de parada, mesmo alcance da admissao de seguidores do platoon) por
    // 2 s apos o minimo de 5 s, com demanda conflitante esperando,
    // termina cedo no amarelo -- amarelo/allRed/clearance rodam inteiros.
    // Diagnostico 240 s viagens tempo fixo: verde main 65,5 s, 43,6 s sem
    // carro proprio e 36,6 s disso com fila side esperando; parado max
    // 43,6 s era vermelho esperando verde vazio, nao fila de descarga
    // (verde proprio parado ~0 nos piores episodios). A/B 240 s viagens:
    // parado max 43,6->28,2 s, espera total 480->300 s, viagens 29->32,
    // travessias 14=14, espera ped max 41,5->36,2 s, overlaps/red 0.
    // Detector 35 m/min 6/gap 3 rendeu pouco (37,8 s): carro longe
    // estendia o verde. config.veiculoSobDemanda===false volta ao tempo
    // fixo (A/B e fallback declarado).
    this.veiculoSobDemanda=config.veiculoSobDemanda!==false;
    this.veiculoVazioDesde=null;
    this.veiculoDetectorM=config.veiculoDetectorM??20;
    this.veiculoVerdeMinS=config.veiculoVerdeMinS??5;
    this.veiculoGapS=config.veiculoGapS??2;
    // Skip de fase veicular sem demanda ja no inicio do verde: se ao
    // chegar a vez do grupo nao ha carro na aproximacao (detector) nem
    // chegando dentro do horizonte ETA, e ha demanda conflitante
    // esperando (outro grupo ou pedestre), o verde e o amarelo do grupo
    // sao pulados -- o allRed/clearance seguinte roda inteiro e a fase
    // ped nao e cortada. Sem conflito esperando nao pula (repousa no
    // verde e quem chegar e servido). Detector de skip de 45 m (maior
    // que os 20 m do gap-out: pular e mais agressivo que terminar cedo,
    // entao exige aproximacao vazia por mais tempo de viagem).
    // A/B viagens: 240 s espera total 300->285 s, viagens 32->34, ped
    // 14=14, overlaps/red 0, mas parado max 28,2->46,5 s e espera ped
    // max 36,2->42,3 s (alinhamento de fase: quem chega logo apos o
    // skip espera o ciclo); 600 s espera 742->676 s, p95 26,5->25,4 s,
    // viagens 85->84, ped 37->35, parado max 37,3->46,5 s. Fechadas
    // 240/600: zero skips (sempre ha demanda no inicio do verde),
    // resultado identico ao da rodada 4. config.veiculoSkipSemDemanda
    // ===false volta so ao gap-out da rodada 4 (A/B e fallback).
    this.veiculoSkipSemDemanda=config.veiculoSkipSemDemanda!==false;
    this.veiculoSkipDetectorM=config.veiculoSkipDetectorM??45;
    this.veiculoSkipEtaS=config.veiculoSkipEtaS??0;
    // Guarda de espera maxima + recall (rodada 6): o skip melhorou a
    // espera total mas o parado maximo subiu (quem chega logo apos o
    // skip espera o ciclo inteiro, 46,5 s). Recall: grupo pulado ganha
    // protecao no proximo verde -- gap-out so com aproximacao vazia no
    // detector largo de 45 m (nao nos 20 m normais). Espera maxima
    // (force-off): carro conflitante parado ha >= veiculoEsperaMaxS
    // antes da linha termina o verde corrente apos o minimo --
    // amarelo/allRed/clearance sempre inteiros.
    // config.veiculoEsperaMaxS===false desliga o force-off (A/B).
    // Medido: force-off veicular cortando a descarga propria piora a
    // espera total (600 s 676->882 s); so com a aproximacao propria
    // vazia no detector largo ele ajuda -- gap-out acelerado pela
    // espera conflitante, sem roubar verde de quem descarrega. Na fase
    // ped, force-off so com travessia vazia (nunca corta quem esta
    // cruzando), apos o minimo de 7 s.
    // A/B viagens (recall sempre ligado): 240 s parado max 46,5->38,8 s,
    // espera total 285->261 s, viagens 34=34, espera ped max 42,3->37,0 s;
    // 600 s parado max 46,5->38,8 s, p95 25,4->20,1 s, espera total
    // 676->703 s (troca declarada), viagens 84->85, travessias 35=35,
    // espera ped max 44,1->48,4 s. Overlaps/red 0 em tudo.
    // Variantes rejeitadas com numero: teto 20/25/40 (igual ou sem
    // efeito), skip so sem demanda ped (parado max volta a 28,2/37,3 s
    // mas a espera total volta ao nivel sem skip, 300/742 s -- flag
    // veiculoSkipSemPed fica para o playtest decidir), detector de skip
    // maior com ped (sem efeito: aproximacao estava vazia de verdade).
    this.veiculoEsperaMaxS=config.veiculoEsperaMaxS===false?null:(config.veiculoEsperaMaxS??30);
    this.veiculoSkipSemPed=config.veiculoSkipSemPed===true;
    this.veiculoSkipDetectorPedM=config.veiculoSkipDetectorPedM??null;
    this.veiculoSkipEsperaConflitanteMinS=config.veiculoSkipEsperaConflitanteMinS??0;
    this.veiculoEsperaMaxSoVazio=config.veiculoEsperaMaxSoVazio!==false;
    this.veiculoEsperaMaxPedS=config.veiculoEsperaMaxPedS===false?null:(config.veiculoEsperaMaxPedS??30);
    this.veiculoRecall={main:false,side:false};
    this.metrics={steps:0,laps:0,stoppedRed:0,releasedGreen:0,pedestrianCrossings:0,overlaps:0,redViolations:0,maxQueue:0,phaseChanges:0,clearanceBlocks:0,clearanceWaitSeconds:0,clearanceTravessiaSeconds:0,clearanceVeiculoSeconds:0,platoonJoins:0,platoonMax:0,platoonFollowersEntered:0,headwayDescargaCount:0,headwayDescargaMeanS:0,headwayDescargaMinS:null,minGapBumperM:null,viagensConcluidas:0,viagensSemDestino:0,distanciaViagensM:0,pedPhaseSkips:0,pedPhaseSkippedSeconds:0,pedPhaseGapOuts:0,pedPhaseSavedSeconds:0,pedCalls:0,pedCallExpiradas:0,pedDemandWaitMaxS:0,cedenciaStops:0,cedenciaWaitSeconds:0,cedenciaAtivasMax:0,veiculoGapOuts:0,veiculoSavedSeconds:0,veiculoSkips:0,veiculoSkippedSeconds:0,veiculoRecalls:0,veiculoForceOffs:0,veiculoForceOffSavedSeconds:0};
    this.cars=Array.from({length:8},(_,i)=>{
      const route=this.routes[i%this.routes.length];
      const s=this.modoViagem?0:26+i*34;
      return {id:i,route,s,speed:0,laps:0,wait:0,wasStopped:false,entered:false,
        viagemSequencia:route.sequencia??0,viagensConcluidas:0,
        estadoViagem:this.modoViagem?'viajando':null,esperaDestino:0,proximaViagem:null,platoonRole:null,cedencia:null,cedendo:false,
        ...route.at(s)};
    });
    this.pedestrians=Array.from({length:6},(_,i)=>{
      const par=this.pedestrianSource.pares[i%this.pedestrianSource.pares.length];
      const lane=par.lane??.48;
      const defRotina=this.rotinasNPC.ok&&this.rotinaAplicada[i]?this.rotinasNPC.rotinas[i]:null;
      if(defRotina){
        // Nasce no spawn autoral perto do jogador e anda ate a primeira
        // parada da rotina; o dwell da parada so comeca ao chegar nela.
        const rotina=new RotinaNPC(defRotina);const passo=rotina.passoAtual();
        const npc=new NPCGrafo(this.pedestrianGraph,{id:i,origem:par.origem,destino:passo.node,speed:1.25+(i%3)*.1,bloqueios:this.pedestrianBlockages,lane:.35});
        return {id:i,npc,rotina,dwell:0,atividade:null,wait:par.delay_s??0,side:i%2===0?0:1,lane:.35,p:npc.p.slice(),heading:npc.heading.slice(),crossing:false,walked:0,estado:'andando'};
      }
      const {origem,destino}=par;
      const npc=new NPCGrafo(this.pedestrianGraph,{id:i,origem,destino,speed:1.25+(i%3)*.1,bloqueios:this.pedestrianBlockages,lane});
      return {id:i,npc,wait:par.delay_s??i*2,side:i%2===0?0:1,lane,p:npc.p.slice(),heading:npc.heading.slice(),crossing:false,walked:0,estado:'aguardando-spawn'};
    });
  }
  prepararRota(record) {
    const route=new Route(record);
    route.stop=null;route.approach=null;
    const signal=route.signal_group?this.config.signals.find(s=>s.group===route.signal_group):null;
    if(signal) {
      const projection=route.project(signal.stop_position);
      if(projection&&projection.distance<=6) {
        route.stop=projection.s;
        // Aproximacao = grupo + linha de parada. Platoon so junta quem vem
        // da MESMA aproximacao; outra perna do mesmo grupo continua parando.
        route.approach=signal.group+'@'+signal.stop_position[0].toFixed(1)+','+signal.stop_position[2].toFixed(1);
      }
    }
    // Segmentos onde a rota aberta entra no raio de conflito do cruzamento
    // (18 m do centro, mesmo raio do clearance). Serve ao anti-bloqueio:
    // nao entrar na caixa se a fila parada a frente prenderia o carro dentro.
    route.conflict=[];
    if(!route.fechada&&this.config.junction) {
      let seg=null;
      for(const sample of route.samples) {
        const dentro=distance(sample.p,this.config.junction)<18;
        if(dentro&&!seg)seg={entry:sample.s,exit:sample.s};
        else if(dentro)seg.exit=sample.s;
        else if(seg){route.conflict.push(seg);seg=null;}
      }
      if(seg)route.conflict.push(seg);
    }
    route.cedenciaParadas=(this.travessiasCedencia??[])
      .flatMap(c=>paradasCedenciaNaRota(route,c,this.carLength));
    return route;
  }
  get phase() {return this.config.phases[this.phaseIndex];}
  get pedestrianGreen() {return this.permits('ped');}
  permits(group) {
    // Clearance estendido e all-red efetivo mesmo se o dado nao tiver fase
    // allRed: ninguem novo entra no conflito enquanto ele nao esvazia.
    if(this.clearanceBlocked&&(group==='main'||group==='side'||group==='ped'))return false;
    return this.phase.group===group && (group!=='ped' || this.signalGate.fonte!=='signal-nodes' || this.signalGate.pedPhaseOk);
  }
  // Clearance (amarelo/allRed do dado): a transicao so espera quem ja esta
  // DENTRO do conflito. Carro parado na fila antes da linha de parada nao
  // bloqueia — a linha fica a 12 m do centro do cruzamento e o raio antigo
  // de 18 m contava a fila legal como ocupacao: a fase travava para sempre
  // (medido: side 188 s, ped bloqueado 176 s pela fila main esperando main).
  passouParada(car) {
    if(car.route.stop===null)return true;
    const gap=car.route.ahead(car.s,car.route.stop);
    return car.route.fechada ? gap>car.route.length-35 : gap<0;
  }
  junctionOccupied() {
    return this.cars.some(c=>distance(c.p,this.config.junction)<18 && this.passouParada(c));
  }
  crossingOccupied(player) {
    const [a,b]=this.config.crossing.points,center=lerp(a,b,.5);
    return this.cars.some(c=>distance(c.p,center)<this.carLength/2+3.2 && this.passouParada(c)) || this.pedestrians.some(p=>p.crossing) || (player && distance(player,center)<5.3);
  }
  concluirViagem(car) {
    car.s=car.route.length;Object.assign(car,car.route.at(car.s));
    car.speed=0;car.cedencia=null;car.cedendo=false;car.viagensConcluidas++;this.metrics.viagensConcluidas++;
    this.metrics.distanciaViagensM+=car.route.length_m??car.route.length;
    this.sairPlatoon(car);
    const origem=car.route.destino,sequencia=car.viagemSequencia+1;
    const proxima=this.config.planejarProximaViagem?.({carId:car.id,origem,sequencia,viagemAnterior:car.route});
    if(proxima&&proxima.origem===origem&&Array.isArray(proxima.points)&&proxima.points.length>1) {
      car.proximaViagem=proxima;car.viagemSequencia=sequencia;
      car.estadoViagem='espera-destino';car.esperaDestino=1;
    } else {
      car.proximaViagem=null;car.estadoViagem='sem-destino';
      this.metrics.viagensSemDestino++;
    }
  }
  iniciarProximaViagem(car) {
    car.route=this.prepararRota(car.proximaViagem);
    if(this.modoViagem)this.routes[car.id]=car.route;
    car.proximaViagem=null;car.s=0;car.speed=0;car.wait=0;car.wasStopped=false;car.entered=false;
    car.estadoViagem='viajando';car.platoonRole=null;Object.assign(car,car.route.at(0));
  }
  // Platoon da mesma aproximacao: a reserva do cruzamento deixa de ser de
  // um carro so (o lider atravessava sozinho ate sair a 17 m do centro e a
  // fila da mesma perna esperava na linha mesmo no verde). Seguidores da
  // mesma aproximacao entram atras do lider mantendo o headway normal de
  // car-following; perna conflitante/outra aproximacao continua parando, e
  // seguidor que nao passou da linha quando o verde acaba sai do platoon e
  // para — a seguranca do clearance nao afrouxa.
  sairPlatoon(car) {
    car.platoonRole=null;car.entered=false;
    if(!this.platoon)return;
    this.platoon.members=this.platoon.members.filter(id=>id!==car.id);
    if(!this.platoon.members.length){this.platoon=null;this.reservation=null;return;}
    if(this.platoon.leader===car.id) {
      this.platoon.leader=this.platoon.members[0];this.reservation=this.platoon.leader;
      const novo=this.cars.find(c=>c.id===this.platoon.leader);
      if(novo)novo.platoonRole='leader';
    }
  }
  podarPlatoon() {
    if(!this.platoon)return;
    for(const id of [...this.platoon.members]) {
      const car=this.cars.find(c=>c.id===id);
      if(!car||car.estadoViagem==='espera-destino'||car.estadoViagem==='sem-destino') {if(car)this.sairPlatoon(car);continue;}
      if(car.entered&&distance(car.p,this.config.junction)>17)this.sairPlatoon(car);
      else if(car.platoonRole==='follower'&&!this.passouParada(car)&&!this.permits(this.platoon.group))this.sairPlatoon(car);
    }
  }
  admitirPlatoon() {
    this.podarPlatoon();
    const elegivel=c=>c.estadoViagem!=='espera-destino'&&c.estadoViagem!=='sem-destino'&&c.route.stop!==null&&c.route.approach!==null;
    if(!this.platoon) {
      const candidates=this.cars.filter(c=>elegivel(c)&&this.permits(c.route.signal_group)&&c.route.ahead(c.s,c.route.stop)>=0&&c.route.ahead(c.s,c.route.stop)<17).sort((a,b)=>b.wait-a.wait||a.id-b.id);
      if(!candidates.length)return;
      const leader=candidates[0];
      leader.platoonRole='leader';this.reservation=leader.id;
      this.platoon={leader:leader.id,group:leader.route.signal_group,approach:leader.route.approach,members:[leader.id]};
      this.metrics.platoonMax=Math.max(this.metrics.platoonMax,1);
    }
    // Seguidores: mesma aproximacao, verde com tempo de atravessar, ordem
    // da fila respeitada e teto de 4 por platoon.
    const restanteVerde=this.phase.seconds-this.phaseTime;
    while(this.platoon&&this.platoon.members.length<4&&this.permits(this.platoon.group)) {
      const fila=this.cars.filter(c=>elegivel(c)&&c.route.approach===this.platoon.approach&&!this.platoon.members.includes(c.id))
        .map(c=>({car:c,gap:c.route.ahead(c.s,c.route.stop)}))
        .filter(x=>x.gap>=0&&x.gap<20)
        .sort((a,b)=>a.gap-b.gap||a.car.id-b.car.id);
      if(!fila.length)break;
      const {car,gap}=fila[0];
      const tempoTravessia=1+(gap+12)/5+(this.platoon.members.length-1)*1.4; // ate o centro do cruzamento
      if(restanteVerde<=tempoTravessia)break;
      car.platoonRole='follower';this.platoon.members.push(car.id);
      this.metrics.platoonJoins++;
      this.metrics.platoonMax=Math.max(this.metrics.platoonMax,this.platoon.members.length);
    }
  }
  // Demanda pedonal detectavel: NPC esperando o sinal, NPC a <=18 m da
  // entrada da travessia sinalizada na propria rota, NPC cruzando, ou
  // jogador junto a um extremo da travessia (<=7 m, proxy da botoeira) /
  // dentro dela. Fora da zona de deteccao nao ha chamada — como detector
  // real, quem chega depois espera o proximo ciclo.
  demandaPedestre(player=null) {
    let esperando=0,aproximando=0,cruzando=0;
    for(const ped of this.pedestrians) {
      if(ped.wait>0)continue;
      if(ped.crossing){cruzando++;continue;}
      if(ped.estado==='aguardando-sinal'){esperando++;continue;}
      const npc=ped.npc,edges=npc.route?.edges??[];
      let restante=null,acumulado=0;
      for(let i=npc.edgeIndex;i<edges.length;i++) {
        const e=edges[i];
        if(e.kind==='crossing'&&e.signal_group==='ped'){restante=acumulado;break;}
        const a=npc.graph.nodes.get(npc.route.nodes[i])?.position,b=npc.graph.nodes.get(npc.route.nodes[i+1])?.position;
        if(!a||!b)break;
        const len=distance(a,b);
        acumulado+=i===npc.edgeIndex?len*(1-npc.t):len;
        if(acumulado>18)break;
      }
      if(restante!==null&&restante<=18)aproximando++;
    }
    let jogador=false;
    if(player&&this.config.crossing?.points) {
      const [a,b]=this.config.crossing.points,centro=lerp(a,b,.5);
      jogador=distance(player,a)<=7||distance(player,b)<=7||distance(player,centro)<5.3;
    }
    const gateOk=this.signalGate.fonte!=='signal-nodes'||this.signalGate.pedPhaseOk;
    return {demanda:esperando+aproximando+cruzando>0||jogador,esperando,aproximando,cruzando,jogador,gateOk};
  }
  // Demanda veicular detectavel de um grupo: carro da aproximacao a
  // <=20 m da linha de parada sem ter passado dela (fila ou chegando).
  // Quem ja passou esta no conflito: amarelo/allRed/clearance protegem.
  demandaVeiculo(group,detectorM=this.veiculoDetectorM,etaS=0) {
    let n=0;
    for(const c of this.cars) {
      if(c.estadoViagem==='espera-destino'||c.estadoViagem==='sem-destino')continue;
      if(c.route.signal_group!==group||c.route.stop===null)continue;
      const gap=c.route.ahead(c.s,c.route.stop);
      if(gap<0||this.passouParada(c))continue;
      if(gap<detectorM||(etaS>0&&c.speed>0.5&&gap/c.speed<=etaS))n++;
    }
    return n;
  }
  // Maior espera continua de carro parado antes da linha de parada num
  // grupo conflitante com o atual (ou qualquer grupo veicular, na fase
  // ped). Fila/cedencia tambem contam em car.wait, por isso o recorte:
  // so carro a <=45 m da linha, sem ter passado dela.
  esperaMaxConflitante(grupoAtual) {
    let maior=0;
    for(const c of this.cars) {
      if(c.estadoViagem==='espera-destino'||c.estadoViagem==='sem-destino')continue;
      const g=c.route.signal_group;
      if((g!=='main'&&g!=='side')||g===grupoAtual||c.route.stop===null)continue;
      const gap=c.route.ahead(c.s,c.route.stop);
      if(gap<0||gap>45||this.passouParada(c))continue;
      if(c.wait>maior)maior=c.wait;
    }
    return maior;
  }
  // Chamada latched (botoeira): demanda durante as fases veiculares fica
  // registrada ate a fase ped servir; se a demanda some por >5 s antes
  // (jogador foi embora, NPC replanejou), a chamada expira declarada em
  // vez de parar o transito por ninguem.
  atualizarChamadaPed(player) {
    const d=this.demandaPedestre(player);
    this.pedDemandaAtual=d;
    if(!this.pedSobDemanda)return d;
    if(this.phase.group==='ped') {
      if(this.pedCall) {
        this.metrics.pedDemandWaitMaxS=Math.max(this.metrics.pedDemandWaitMaxS,this.time-this.pedCall.desde);
        this.pedCall=null;
      }
      this.pedSemDemandaDesde=null;
      return d;
    }
    if(d.demanda) {
      if(!this.pedCall){this.pedCall={desde:this.time};this.metrics.pedCalls++;}
      this.pedSemDemandaDesde=null;
    } else if(this.pedCall) {
      if(this.pedSemDemandaDesde===null)this.pedSemDemandaDesde=this.time;
      else if(this.time-this.pedSemDemandaDesde>5){this.pedCall=null;this.pedSemDemandaDesde=null;this.metrics.pedCallExpiradas++;}
    }
    return d;
  }
  // Passo fixo interno: dt de render variavel (FPS baixo/headless) nao pode
  // mudar a fisica do trafego/NPC -- reserva, headway e fases so enxergam o
  // inicio do passo. dt<=1/60 roda identico ao deterministico; dt maior e
  // fatiado em subpassos <=1/60 (teto de 30 subpassos por chamada).
  update(dt,player=null) {
    if(!(dt>0))return;
    const subpassos=Math.min(30,Math.max(1,Math.ceil(dt*60)));
    const passo=dt/subpassos;
    for(let i=0;i<subpassos;i++)this._updatePasso(passo,player);
  }
  _updatePasso(dt,player=null) {
    this.time+=dt;this.metrics.steps++;this.phaseTime+=dt;
    const demandaPed=this.atualizarChamadaPed(player);
    // Gap-out do verde ped: minimo de 7 s (intervalo de entrada) e
    // travessia vazia/sem demanda por 3 s seguidos terminam a fase cedo;
    // a limpeza pedonal (allRed) seguinte roda inteira e o clearance
    // continua segurando os carros se alguem estiver na travessia.
    if(this.pedSobDemanda&&this.phase.group==='ped'&&this.phaseTime<this.phase.seconds) {
      if(this.veiculoEsperaMaxPedS!==null&&this.phaseTime>=7&&demandaPed.cruzando===0
          &&this.esperaMaxConflitante('ped')>=this.veiculoEsperaMaxPedS) {
        this.metrics.veiculoForceOffs++;
        this.metrics.veiculoForceOffSavedSeconds+=this.phase.seconds-this.phaseTime;
        this.phaseIndex=(this.phaseIndex+1)%this.config.phases.length;
        this.phaseTime=0;this.metrics.phaseChanges++;this.clearanceBlocked=null;this.ultimaDescarga={};this.pedVazioDesde=null;
      } else if(!demandaPed.demanda) {
        if(this.pedVazioDesde===null)this.pedVazioDesde=this.time;
        if(this.phaseTime>=7&&this.time-this.pedVazioDesde>=3) {
          this.metrics.pedPhaseGapOuts++;
          this.metrics.pedPhaseSavedSeconds+=this.phase.seconds-this.phaseTime;
          this.phaseIndex=(this.phaseIndex+1)%this.config.phases.length;
          this.phaseTime=0;this.metrics.phaseChanges++;this.clearanceBlocked=null;this.ultimaDescarga={};this.pedVazioDesde=null;
        }
      } else this.pedVazioDesde=null;
    } else this.pedVazioDesde=null;
    // Gap-out do verde veicular: minimo de 5 s e aproximacao vazia por
    // 2 s seguidos com demanda conflitante (outro grupo ou pedestre)
    // terminam o verde cedo; sem conflito esperando, o verde roda
    // inteiro (nao ha quem beneficiar com a troca).
    if(this.veiculoSobDemanda&&(this.phase.group==='main'||this.phase.group==='side')&&this.phaseTime<this.phase.seconds) {
      const outro=this.phase.group==='main'?'side':'main';
      const propria=this.demandaVeiculo(this.phase.group,this.veiculoRecall[this.phase.group]?this.veiculoSkipDetectorM:this.veiculoDetectorM);
      const conflitante=this.demandaVeiculo(outro)>0||!!this.pedCall||demandaPed.demanda;
      if(this.veiculoEsperaMaxS!==null&&this.phaseTime>=this.veiculoVerdeMinS
          &&(!this.veiculoEsperaMaxSoVazio||this.demandaVeiculo(this.phase.group,this.veiculoSkipDetectorM)===0)
          &&this.esperaMaxConflitante(this.phase.group)>=this.veiculoEsperaMaxS) {
        this.metrics.veiculoForceOffs++;
        this.metrics.veiculoForceOffSavedSeconds+=this.phase.seconds-this.phaseTime;
        this.veiculoRecall[this.phase.group]=false;
        this.phaseIndex=(this.phaseIndex+1)%this.config.phases.length;
        this.phaseTime=0;this.metrics.phaseChanges++;this.clearanceBlocked=null;this.ultimaDescarga={};this.veiculoVazioDesde=null;
      } else if(propria===0&&conflitante) {
        if(this.veiculoVazioDesde===null)this.veiculoVazioDesde=this.time;
        if(this.phaseTime>=this.veiculoVerdeMinS&&this.time-this.veiculoVazioDesde>=this.veiculoGapS) {
          this.metrics.veiculoGapOuts++;
          this.metrics.veiculoSavedSeconds+=this.phase.seconds-this.phaseTime;
          this.veiculoRecall[this.phase.group]=false;
          this.phaseIndex=(this.phaseIndex+1)%this.config.phases.length;
          this.phaseTime=0;this.metrics.phaseChanges++;this.clearanceBlocked=null;this.ultimaDescarga={};this.veiculoVazioDesde=null;
        }
      } else this.veiculoVazioDesde=null;
    } else this.veiculoVazioDesde=null;
    if(this.phaseTime>=this.phase.seconds) {
      let next=(this.phaseIndex+1)%this.config.phases.length,group=this.config.phases[next].group;
      // Skip sob demanda: a proxima fase e ped mas nao ha chamada nem
      // demanda (ou o gate do dado reprova a fase ped) — pula a fase ped
      // e a limpeza pedonal seguinte, que so existe para quem cruzou.
      let pulou=0,pulouVeiculo=0,skipsVeiculo=0;
      // Skip veicular sem demanda no inicio do verde (ver construtor):
      // pode pular main e side em sequencia ate a fase ped se so houver
      // demanda pedonal; o laco e limitado ao numero de fases.
      if(this.veiculoSobDemanda&&this.veiculoSkipSemDemanda) {
        for(let guarda=0;guarda<this.config.phases.length&&(group==='main'||group==='side');guarda++) {
          const outro=group==='main'?'side':'main';
          const conflitante=this.demandaVeiculo(outro)>0||!!this.pedCall||demandaPed.demanda;
          if(this.veiculoSkipSemPed&&(this.pedCall||demandaPed.demanda))break;
          if(this.veiculoSkipEsperaConflitanteMinS>0&&this.esperaMaxConflitante(group)<this.veiculoSkipEsperaConflitanteMinS)break;
          const detectorSkip=(this.pedCall||demandaPed.demanda)&&this.veiculoSkipDetectorPedM!==null?this.veiculoSkipDetectorPedM:this.veiculoSkipDetectorM;
          if(!conflitante||this.demandaVeiculo(group,detectorSkip,this.veiculoSkipEtaS)>0)break;
          pulouVeiculo+=this.config.phases[next].seconds;skipsVeiculo++;
          this.veiculoRecall[group]=true;
          next=(next+1)%this.config.phases.length;
          if(this.config.phases[next].group===group+'Amber'){pulouVeiculo+=this.config.phases[next].seconds;next=(next+1)%this.config.phases.length;}
          group=this.config.phases[next].group;
        }
      }
      if(this.pedSobDemanda&&group==='ped'&&((!this.pedCall&&!demandaPed.demanda)||!demandaPed.gateOk)) {
        const depoisPed=(next+1)%this.config.phases.length;
        pulou=this.config.phases[next].seconds;
        next=depoisPed;
        if(this.config.phases[next].group==='allRed'){pulou+=this.config.phases[next].seconds;next=(next+1)%this.config.phases.length;}
        group=this.config.phases[next].group;
      }
      // Clearance estende (allRed/amarelo seguram) so com conflito real
      // dentro; o motivo fica declarado em snapshot().clearance.
      const reason=group==='ped' ? (this.junctionOccupied()?'veiculo-no-cruzamento':null)
        : (group==='main'||group==='side') && this.crossingOccupied(player) ? 'travessia-ocupada' : null;
      if(!reason) {
        if(pulou>0){this.metrics.pedPhaseSkips++;this.metrics.pedPhaseSkippedSeconds+=pulou;this.pedCall=null;}
        if(skipsVeiculo>0){this.metrics.veiculoSkips+=skipsVeiculo;this.metrics.veiculoSkippedSeconds+=pulouVeiculo;}
        if(this.phase.group==='main'||this.phase.group==='side')this.veiculoRecall[this.phase.group]=false;
        this.phaseIndex=next;this.phaseTime=0;this.metrics.phaseChanges++;this.clearanceBlocked=null;this.ultimaDescarga={};
        if((group==='main'||group==='side')&&this.veiculoRecall[group])this.metrics.veiculoRecalls++;
      }
      else {
        if(this.clearanceBlocked!==reason)this.metrics.clearanceBlocks++;
        this.clearanceBlocked=reason;this.metrics.clearanceWaitSeconds+=dt;if(reason==='travessia-ocupada')this.metrics.clearanceTravessiaSeconds+=dt;else this.metrics.clearanceVeiculoSeconds+=dt;
      }
    } else this.clearanceBlocked=null;
    this.cedenciasAtivas=this.travessiasCedencia
      .map(crossing=>({crossing,ocupantes:ocupantesCedencia(crossing,this.pedestrians,player)}))
      .filter(a=>a.ocupantes.length>0);
    this.metrics.cedenciaAtivasMax=Math.max(this.metrics.cedenciaAtivasMax,this.cedenciasAtivas.length);
    this.admitirPlatoon();
    const previous=this.cars.map(c=>({id:c.id,p:c.p.slice(),speed:c.speed}));
    for(const car of this.cars) {
      if(car.estadoViagem==='espera-destino') {
        car.speed=0;car.wait+=dt;car.esperaDestino-=dt;car.cedencia=null;car.cedendo=false;
        if(car.esperaDestino<=0)this.iniciarProximaViagem(car);
        continue;
      }
      if(car.estadoViagem==='sem-destino') {car.speed=0;car.wait+=dt;car.cedencia=null;car.cedendo=false;continue;}
      let remaining=Infinity,remainingQueueStopped=Infinity,remainingStatic=Infinity,desiredFollow=Infinity,remainingMove=Infinity;
      const stopGap=car.route.stop===null?Infinity:car.route.ahead(car.s,car.route.stop);
      const owns=!!this.platoon&&this.platoon.members.includes(car.id);
      if(stopGap>=0&&stopGap<35 && !owns)remainingStatic=Math.min(remainingStatic,stopGap);
      if(!car.route.fechada)remainingStatic=Math.min(remainingStatic,Math.max(0,car.route.length-car.s));
      remaining=Math.min(remaining,remainingStatic);
      for(const other of previous) {
        if(other.id===car.id)continue;
        const projection=car.route.project(other.p,car.s,32);
        if(projection && projection.distance<3.5) {
          const gap=car.route.ahead(car.s,projection.s);
          if(gap>.2) {
            const gapBumper=gap-this.carLength;
            remaining=Math.min(remaining,gapBumper-HEADWAY.gapParado);
            // O lider anda durante o dt: o teto de movimento nao pode tratar
            // o lider como parado, senao no gap s0 o seguidor nao sai do
            // lugar (move=0) e a fila descarrega em onda lenta. Fator 0,85
            // cobre a frenagem do lider dentro do frame.
            remainingMove=Math.min(remainingMove,gapBumper-HEADWAY.gapParado+other.speed*dt*.85);
            if(gap<25&&(this.metrics.minGapBumperM===null||gapBumper<this.metrics.minGapBumperM))this.metrics.minGapBumperM=gapBumper;
            // Desired do seguidor: parte da velocidade do lider e so pede
            // gap extra alem de s0+T*vLider. Lider parado = curva antiga.
            const folga=gapBumper-HEADWAY.gapParado-HEADWAY.tempo*other.speed;
            // Folga negativa (perto demais p/ a velocidade) reduz o desired
            // abaixo do lider p/ reabrir o gap ate o equilibrio s0+T*v;
            // sem isto o gap congelava no minimo parado mesmo a 5 m/s.
            desiredFollow=Math.min(desiredFollow,folga>=0
              ? Math.sqrt(other.speed*other.speed+2*HEADWAY.frenagem*folga)
              : Math.max(0,other.speed+folga/HEADWAY.tau));
            if(other.speed<.5)remainingQueueStopped=Math.min(remainingQueueStopped,gapBumper-HEADWAY.gapParado);
          }
        }
      }
      for(const p of [player,...this.pedestrians.map(p=>p.p)].filter(Boolean)) {
        const projection=car.route.project(p,car.s,30);
        if(projection && projection.distance<1.55 && Math.abs(p[1]-car.p[1])<2.5) {
          const gap=car.route.ahead(car.s,projection.s);
          if(gap>.1){remainingStatic=Math.min(remainingStatic,gap-this.carLength/2-1.4);remaining=Math.min(remaining,remainingStatic);}
        }
      }
      // Cedencia declarada: travessia nao semaforizada ocupada segura
      // o carro na linha de parada antes do corredor, mesmo com o
      // pedestre ainda fora da faixa dele.
      let cedencia=null;
      for(const ativa of this.cedenciasAtivas){
        const parada=paradaCedenciaAdiante(car.route,ativa.crossing.id,car.s);
        if(parada&&(!cedencia||parada.gapM<cedencia.gapM))
          cedencia={...parada,ocupantes:ativa.ocupantes};
      }
      car.cedencia=cedencia;
      if(cedencia){
        remainingStatic=Math.min(remainingStatic,cedencia.gapM);
        remaining=Math.min(remaining,remainingStatic);
        if(cedencia.gapM<.05&&car.speed<.5){
          if(!car.cedendo){this.metrics.cedenciaStops++;car.cedendo=true;}
          this.metrics.cedenciaWaitSeconds+=dt;
        }
      } else car.cedendo=false;
      // Anti-bloqueio da caixa: se a fila PARADA a frente nao deixa espaco
      // para sair do raio de conflito, para antes de entrar. Sem isto um
      // carro sem grupo semaforico entrava, ficava preso atras da fila da
      // perna seguinte dentro do raio e o clearance do ped nunca liberava
      // (deadlock medido t=222 s). Fila em movimento nao segura: platoon
      // descarregando atras do lider continua entrando.
      for(const seg of car.route.conflict??[]) {
        const ateEntrada=seg.entry-car.s;
        if(ateEntrada>=0&&ateEntrada<35&&remainingQueueStopped<(seg.exit-car.s)+this.carLength)
          remainingStatic=Math.min(remainingStatic,ateEntrada-(this.carLength/2+1)); // centro fora do raio, frente tambem
      remaining=Math.min(remaining,remainingStatic);
      }
      const desired=Math.min(car.route.speed_m_s,Math.sqrt(2*HEADWAY.frenagem*Math.max(0,remainingStatic)),desiredFollow);
      car.speed=Math.max(0,car.speed+Math.max(-5*dt,Math.min(2*dt,desired-car.speed)));
      let move=Math.max(0,Math.min(car.speed*dt,remainingStatic,remainingMove));
      // Parado na restricao (linha de parada/cedencia/fila): move=0, senao
      // a aceleracao de um passo (2*dt) vira creep constante -- a velocidade
      // era zerada DEPOIS do move e o carro atravessava a linha milimetro a
      // milimetro; em rota fechada o gap da a volta no modulo, a restricao
      // some e ele entra no cruzamento na fase conflitante (overlap medido).
      if(Math.min(remainingStatic,remainingMove)<.015) {move=0;car.speed=0;car.wait+=dt;if(!car.wasStopped && !this.permits(car.route.signal_group) && stopGap>=0&&stopGap<1){this.metrics.stoppedRed++;car.wasStopped=true;}}
      else {if(car.wasStopped){this.metrics.releasedGreen++;car.wasStopped=false;}car.wait=0;}
      const s=car.s+move;
      if(car.route.fechada) {
        if(s>=car.route.length){car.laps++;this.metrics.laps++;}
        car.s=modulo(s,car.route.length);Object.assign(car,car.route.at(car.s));
      } else if(car.route.length-s<=.35) {
        this.concluirViagem(car);
      } else {
        car.s=s;Object.assign(car,car.route.at(car.s));
      }
      if(car.route.approach&&stopGap>=0&&stopGap<35&&this.passouParada(car)&&this.permits(car.route.signal_group)) {
        const ultima=this.ultimaDescarga[car.route.approach];
        if(ultima!==undefined) {
          const headway=this.time-ultima;
          if(headway>.3&&headway<15) {
            this.metrics.headwayDescargaCount++;this.headwaySoma+=headway;
            this.metrics.headwayDescargaMeanS=this.headwaySoma/this.metrics.headwayDescargaCount;
            if(this.metrics.headwayDescargaMinS===null||headway<this.metrics.headwayDescargaMinS)this.metrics.headwayDescargaMinS=headway;
          }
        }
        this.ultimaDescarga[car.route.approach]=this.time;
      }
      if(owns && !car.entered && distance(car.p,this.config.junction)<7) {
        car.entered=true;
        if(car.platoonRole==='follower')this.metrics.platoonFollowersEntered++;
      }
    }
    this.filaPorAproximacao={};
    for(const c of this.cars) {
      if(c.estadoViagem==='espera-destino'||c.estadoViagem==='sem-destino')continue;
      if(c.route.approach&&c.speed<1&&!this.passouParada(c))
        this.filaPorAproximacao[c.route.approach]=(this.filaPorAproximacao[c.route.approach]??0)+1;
    }
    const queue=Math.max(0,...Object.values(this.filaPorAproximacao));
    this.metrics.maxQueue=Math.max(queue,this.metrics.maxQueue);
    this.updatePedestrians(dt,player);
    for(let i=0;i<this.cars.length;i++)for(let j=i+1;j<this.cars.length;j++)if(distance(this.cars[i].p,this.cars[j].p)<this.carLength*.85)this.metrics.overlaps++;
  }
  updatePedestrians(dt,player) {
    // NPC por grafo (pedestrian-runtime-v1): destino, sinal, avoidance e
    // replanejamento vêm de npcGrafo.js; aqui só lane lateral, espera de
    // spawn e ida/volta. Sem teleporte: chegou, espera e volta andando.
    const laneP=ped=>ped.npc.p.slice();
    // Heading do carro p/ gap_acceptance: ETA ate o corredor da
    // travessia (control.npc_rule), nao so distancia radial.
    const carsNPC=this.cars.map(c=>({p:c.p,speed:c.speed,heading:c.route.at(c.s).direction}));
    for(const ped of this.pedestrians) {
      if(ped.dwell>0){ped.dwell-=dt;ped.rotina.dwellRestante=Math.max(0,ped.dwell);ped.estado=ped.atividade;ped.p=laneP(ped);
        if(ped.dwell<=0){const {de,para}=ped.rotina.avancar();ped.npc.definirRota(de.node,para.node);ped.estado='andando';ped.p=laneP(ped);}
        continue;}
      if(ped.wait>0){ped.wait-=dt;ped.estado='aguardando-spawn';ped.p=laneP(ped);continue;}
      const others=this.pedestrians.filter(o=>o!==ped&&o.wait<=0).map(o=>({id:o.id,p:o.p,estado:o.estado,crossing:o.crossing,progressoTravessia:o.npc.route.edges[o.npc.edgeIndex]?.kind==='crossing'?o.npc.t:-1,esperaAcumulada:o.npc.esperaAcumulada}));
      const snap=ped.npc.update(dt,{signalGreen:g=>this.permits(g),others,player,cars:carsNPC});
      ped.heading=snap.heading;ped.crossing=snap.crossing;ped.walked=snap.walked;ped.estado=snap.estado;ped.motivoEspera=snap.motivoEspera;ped.regraControle=snap.regraControle;ped.brechaMinima_s=snap.brechaMinima_s;ped.edge=snap.edge;ped.p=laneP(ped);
      if(snap.done&&ped.rotina){
        this.metrics.pedestrianCrossings++;
        const passo=ped.rotina.chegou();ped.dwell=passo.dwell_s;ped.atividade=passo.atividade;
        ped.estado=passo.atividade;ped.crossing=false;ped.p=laneP(ped);
      }else if(snap.done){
        this.metrics.pedestrianCrossings++;
        const origem=ped.npc.destino,destino=ped.npc.origem;
        ped.side=1-ped.side;ped.wait=1+ped.id*.3;
        ped.npc.definirRota(origem,destino);ped.estado='aguardando-spawn';ped.crossing=false;ped.p=laneP(ped);
      }
    }
  }
  snapshot() {return {time:this.time,phase:this.phase.name,group:this.phase.group,phaseTime:this.phaseTime,clearance:{blocked:!!this.clearanceBlocked,reason:this.clearanceBlocked,overrunSeconds:Math.max(0,this.phaseTime-this.phase.seconds),nextGroup:this.config.phases[(this.phaseIndex+1)%this.config.phases.length].group},reservation:this.reservation,fila:{porAproximacao:{...(this.filaPorAproximacao??{})},maxima:Math.max(0,...Object.values(this.filaPorAproximacao??{}))},platoon:this.platoon?{leader:this.platoon.leader,group:this.platoon.group,approach:this.platoon.approach,members:[...this.platoon.members],size:this.platoon.members.length}:null,modoViagem:this.modoViagem,veiculoDemand:{sobDemanda:this.veiculoSobDemanda,skipSemDemanda:this.veiculoSkipSemDemanda,esperaMaxS:this.veiculoEsperaMaxS,esperaMaxPedS:this.veiculoEsperaMaxPedS,recall:{...this.veiculoRecall},esperaMaxConflitanteS:Math.round(this.esperaMaxConflitante(this.phase.group)*10)/10,main:this.demandaVeiculo('main'),side:this.demandaVeiculo('side')},pedDemand:{sobDemanda:this.pedSobDemanda,chamada:!!this.pedCall,chamadaDesde:this.pedCall?.desde??null,...(this.pedDemandaAtual??{demanda:false,esperando:0,aproximando:0,cruzando:0,jogador:false,gateOk:true})},pedestrianGraph:this.pedestrianSource.resumo,cedencia:{travessias:this.travessiasCedencia.map(c=>c.id),ativas:this.cedenciasAtivas.map(a=>({crossingId:a.crossing.id,ocupantes:a.ocupantes}))},signalNodes:{...this.signalGate.resumo,focos:estadoDosFocos(this.signalGate,this.clearanceBlocked?'allRed':this.phase.group)},metrics:{...this.metrics},cars:this.cars.map(c=>({id:c.id,route:c.route.id,s:c.s,speed:c.speed,position:c.p.slice(),laps:c.laps,wait:c.wait,platoon:c.platoonRole,approach:c.route.approach,cedencia:c.cedencia?{crossingId:c.cedencia.crossingId,rule:c.cedencia.rule,gapM:Math.round(c.cedencia.gapM*100)/100,ocupantes:c.cedencia.ocupantes}:null,cedendo:!!c.cedendo,viagem:c.route.fechada?null:{origem:c.route.origem,destino:c.route.destino,estado:c.estadoViagem,sequencia:c.viagemSequencia,concluidas:c.viagensConcluidas,restanteM:Math.max(0,c.route.length-c.s),signal_group:c.route.signal_group}})),rotinasNPC:this.rotinasNPC.ok?this.rotinasNPC.resumo:{ok:false,motivo:this.rotinasNPC.motivo},pedestrians:this.pedestrians.map(p=>({id:p.id,position:p.p.slice(),heading:p.heading.slice(),crossing:p.crossing,walked:p.walked,estado:p.estado,atividade:p.atividade??null,rotina:p.rotina?p.rotina.snapshot():null,motivoEspera:p.motivoEspera??null,regraControle:p.regraControle??null,brechaMinima_s:p.brechaMinima_s??null,edge:p.edge??null,destino:p.npc.destino,replans:p.npc.replans}))};}
}
