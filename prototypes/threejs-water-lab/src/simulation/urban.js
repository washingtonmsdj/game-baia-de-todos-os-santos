// Regras independentes do renderizador. Distâncias em metros, tempo em segundos.
// Rota fechada (tour do slice) e rota aberta (viagem origem->destino da IA)
// convivem: fechada usa s modular; aberta tem começo e fim — o carro freia
// no destino, espera, e a próxima viagem nasce do destino (sem teleporte).
import {NPCGrafo,GrafoNPC,RegistroBloqueios,regraControleTravessia,posicaoValida} from './npcGrafo.js';
import {prepararFontePedonal} from './pedestrianSource.js';
import {criarRotinasNPC,RotinaNPC} from './npcRotinas.js';
import {prepararSignalNodes,estadoDosFocos,gatePedAberto} from './signalNodes.js';
import {DIMENSAO_CARRO_MAX_M} from '../batidaPedestreCore.js';
import {mensagemDeErro} from '../erroCore.mjs';
import {lerCampo,ehLista,itensLista} from '../geometriaQuadCore.mjs';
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
// Tráfego na rede autoral (nº 11): grade espacial de agentes (célula
// 36 m, vizinhança 3x3 cobre o alcance de interação de 32 m + margem),
// reserva exclusiva de junction não semaforizado e teto de população.
const GRADE={celulaM:36,raioCelulas:1};
const RESERVA_JUNCTION={alcanceRegistroM:15,alcanceParadaM:35,expiraParadoS:10};
export const CARROS_AUTORAL_PADRAO=8;
export const CARROS_AUTORAL_TETO=24;
const MAX_CARROS=CARROS_AUTORAL_TETO;
// Régua única da população (?carros=N na fiação e
// config.quantidadeCarros aqui): inteiro clampado 1..24 com clamp
// declarado; inválido cai no padrão declarado, nunca em silêncio.
// Só número ou texto numérico (URL) valem: booleano/array/objeto
// coagiam via Number() (true->1 carro, [12]->12) e Symbol lançava
// em vez de inválido declarado.
export function quantidadeCarrosAutoral(bruto){
  if(bruto===null||bruto===undefined||bruto==='')
    return {efetivo:CARROS_AUTORAL_PADRAO,pedido:null,clamp:null};
  if(typeof bruto!=='number'&&typeof bruto!=='string')
    return {efetivo:CARROS_AUTORAL_PADRAO,pedido:null,
      clamp:{motivo:'carros-invalido',teto:CARROS_AUTORAL_TETO}};
  const pedido=Number(bruto);
  if(!Number.isFinite(pedido))
    return {efetivo:CARROS_AUTORAL_PADRAO,pedido:String(bruto),
      clamp:{motivo:'carros-invalido',teto:CARROS_AUTORAL_TETO}};
  const efetivo=Math.max(1,Math.min(CARROS_AUTORAL_TETO,Math.floor(pedido)));
  return {efetivo,pedido,
    clamp:efetivo!==pedido?{pedido,efetivo,teto:CARROS_AUTORAL_TETO}:null};
}
// SSOT de dimensões (V8): quem cria passa dimensions_m do asset
// (car-v14.json: [largura,altura,comprimento]) ou {largura,comprimento}.
// Sem default: número solto (só comprimento) não inventa largura.
// Teto generoso p/ qualquer veiculo rodoviario (onibus articulado
// ~18 m): acima disso e erro de unidade/dado absurdo, nao veiculo.
// SSOT do teto em batidaPedestreCore.js (detector de batida/
// despenetracao consome dimensions_m cru e precisa do mesmo teto).
export {DIMENSAO_CARRO_MAX_M};
export function resolverDimensoesCarro(dimensoes){
  const d=Array.isArray(dimensoes)
    ?{largura:dimensoes[0],altura:dimensoes[1],comprimento:dimensoes[2]}
    :dimensoes;
  // >0 sozinho aceitava Infinity (dimensions_m 1e999 no JSON) e
  // string/boolean coagidos: comprimento infinito fazia todo par de
  // carros "sobreposto" a qualquer distancia e gap/cedencia -Infinity.
  // Finito absurdo (1e308, ou mm gravado como m: 1800x4800) tinha o
  // mesmo efeito sem ser Infinity: sobreposicao a 10 km. Teto de
  // sanidade fecha os dois, recusa nomeada igual.
  const positivaFinita=v=>typeof v==='number'&&Number.isFinite(v)&&v>0
    &&v<=DIMENSAO_CARRO_MAX_M;
  if(!d||!positivaFinita(d.largura)||!positivaFinita(d.comprimento)
    ||(d.altura!==undefined&&!positivaFinita(d.altura)))
    throw new Error('dimensoes do carro exigidas do asset '
      +'(dimensions_m ou {largura,comprimento}), sem default');
  return Object.freeze({largura:d.largura,
    altura:d.altura??null,comprimento:d.comprimento});
}
// Por indice: every pula buraco esparso ([x,,z] aprovava, y NaN).
const finite3=p=>Array.isArray(p)&&p.length===3
  &&[0,1,2].every(i=>Number.isFinite(p[i]));
// Mesmo teto de sanidade de coordenada da coastline/correntes/cidade
// (50 km): ponto de rota finito mas absurdo (1e308) passava na
// validacao do planejador e a reamostragem da Route (0,8-1 m/amostra)
// tentava criar ~1e308 amostras — trava/OOM no update em vez de
// sem-destino nomeado. SSOT do ponto de rota: construtor e
// concluirViagem conferem o mesmo predicado.
const COORD_MAX_M=50000;
const pontoRotaValido=p=>finite3(p)&&p.every(v=>Math.abs(v)<=COORD_MAX_M);
// Flags sob demanda ligadas por padrão: só omissão (null/undefined)
// ou true de verdade ligam. 'false'/1/[] (família URL/save) liam
// !==false e ligavam o actuated declarado desligado — pedSobDemanda
// 'false' pulava a fase ped em vez do tempo fixo do A/B. Inválido
// cai no tempo fixo, nunca no actuated por coerção.
const flagSobDemanda=v=>v==null||v===true;
// Limiar da guarda de espera máxima: false desliga (null), número
// finito >=0 vale; resto ('false'/true/[]/NaN/negativo) caía cru na
// comparação — 'false' desligava em silêncio com snapshot mentindo o
// limiar e [] coagia p/ 0 (force-off imediato). Inválido volta ao
// padrão declarado de 30 s.
const esperaMaximaS=v=>v===false?null
  :(Number.isFinite(v)&&v>=0?v:30);
// Parametros numericos do actuated (detector/minimo/gap/skip/ETA):
// mesma regua do limiar acima. Crus, 'false'/[]/NaN/-5/true caiam
// nas comparacoes do gap-out/skip — detector 'false' nunca via o
// carro na aproximacao (gap<'false' e falso) e o verde terminava
// cedo com fila descarregando; verde minimo NaN desligava o
// gap-out/force-off em silencio; gap negativo terminava o verde no
// primeiro tick vazio. Invalido volta ao padrao declarado de cada
// parametro; numero finito >=0 (inclusive 0) e respeitado.
const parametroActuated=(v,padrao)=>
  Number.isFinite(v)&&v>=0?v:padrao;
// Por indice, nao points.every: every pula buraco de lista esparsa,
// entao [[0,0,0],,[10,0,0]] aprovava no construtor e na validacao
// da proxima viagem e a Route lancava TypeError no dedup/update em
// vez de rota-invalida/sem-destino nomeados.
const pontosRotaValidos=points=>{
  if(!Array.isArray(points))return false;
  for(let i=0;i<points.length;i++)
    if(!pontoRotaValido(points[i]))return false;
  return true;
};
// Contrato do registro de rota alem dos pontos (mesmos campos que
// Route/prepararRota/update consomem): speed_m_s presente fora de
// (0,40] (teto dos produtores viario/autoral) envenenava o desired
// (NaN teleportava o carro p/ NaN, negativo prendia no destino,
// 1e308 furava o limite da via); trecho esparso/malformado lancava
// em prepararRota (junctionSpan) ou velocidadeAlvoEm, trecho com
// velocidade negativa prendia e s1 fora de ordem quebrava a busca
// binaria; s0 fora de ordem escondia trecho lento atras de trecho
// distante (velocidadeAlvoEm para a varredura no primeiro s0 a mais
// de 30 m: sonda 10 m/s em vez de frear p/ 7,81); junctionSpan fora
// do proprio trecho ou fora de ordem
// furava a reserva (atualizarReservasJunction decide pelo primeiro
// span nao passado: span tardio listado antes escondia o cedo e o
// carro entrava no junction sem esperar); lane_ids/connector_ids
// nao-lista lancava no spread do
// pre-filtro de cedencia. Predicado unico: construtor recusa
// nomeado e concluirViagem confere o planejador com a mesma regua
// antes de aceitar — sem isto a viagem quebrada so explodia ao
// iniciar, dentro do update. speed_m_s omitido segue valido na
// Route geometrica (project/at); viagem do planejador exige.
const SPEED_ROTA_MAX_M_S=40;
const velocidadeRotaValida=v=>Number.isFinite(v)&&v>0&&v<=SPEED_ROTA_MAX_M_S;
const idsRotaValidos=ids=>{
  if(ids==null)return true;
  if(!Array.isArray(ids))return false;
  for(let i=0;i<ids.length;i++)
    if(typeof ids[i]!=='string'||!ids[i])return false;
  return true;
};
const trechosRotaValidos=trechos=>{
  if(trechos==null)return true;
  if(!Array.isArray(trechos))return false;
  let s0Anterior=-Infinity,s1Anterior=-Infinity,spanS1Anterior=-Infinity;
  for(let i=0;i<trechos.length;i++){
    const t=trechos[i];
    if(!t||typeof t!=='object'||Array.isArray(t))return false;
    // s0 tambem em ordem (produtor autoral emite sequencial, s0 do
    // seguinte = s1 do anterior): fora de ordem, o break por
    // distancia de velocidadeAlvoEm nunca alcanca o trecho lento.
    if(!Number.isFinite(t.s0)||!Number.isFinite(t.s1)
        ||t.s0<0||t.s1<t.s0||t.s0<s0Anterior||t.s1<s1Anterior
        ||!velocidadeRotaValida(t.speed_m_s))return false;
    s0Anterior=t.s0;s1Anterior=t.s1;
    const span=t.junctionSpan;
    if(span!=null){
      // Span e o trecho do conector (produtor autoral emite os
      // mesmos s0/s1): fora dele, ou sobreposto/fora de ordem em
      // relacao ao span anterior, a reserva enxergava o junction
      // errado primeiro e o cedo ficava sem dono nem espera.
      if(!span||typeof span!=='object'||Array.isArray(span)
          ||typeof span.junctionId!=='string'||!span.junctionId
          ||!Number.isFinite(span.s0)||!Number.isFinite(span.s1)
          ||span.s0<t.s0||span.s1>t.s1||span.s1<span.s0
          ||span.s0<spanS1Anterior)return false;
      spanS1Anterior=span.s1;
    }
  }
  return true;
};
const erroRegistroRota=record=>{
  if(record?.fechada!=null&&typeof record.fechada!=='boolean')
    return 'fechada';
  if(record?.pontosDensos!=null&&typeof record.pontosDensos!=='boolean')
    return 'pontosDensos';
  if(record?.speed_m_s!=null&&!velocidadeRotaValida(record.speed_m_s))
    return 'speed_m_s';
  if(!trechosRotaValidos(record?.trechos))return 'trechos';
  if(!idsRotaValidos(record?.lane_ids))return 'lane_ids';
  if(!idsRotaValidos(record?.connector_ids))return 'connector_ids';
  return null;
};
function distanciaSegmentoXZ(p,a,b){
  const dx=b[0]-a[0],dz=b[2]-a[2],len2=dx*dx+dz*dz;
  const u=len2>0?clamp(((p[0]-a[0])*dx+(p[2]-a[2])*dz)/len2,0,1):0;
  const q=[a[0]+dx*u,a[1]+(b[1]-a[1])*u,a[2]+dz*u];
  return {distance:Math.hypot(p[0]-q[0],p[2]-q[2]),u,point:q};
}
// conflict_lane_ids so vale lista densa de ids texto nao-vazios
// (vazia = sem conflito declarado, pre-filtro exclui). Lista
// malformada ([123], [''], esparsa, mista) vira null = conflito
// desconhecido: o pre-filtro de prepararRota volta p/ geometria e
// a cedencia continua valendo. Antes a lista crua nao casava com
// lane/connector nenhum da rota, a parada sumia em silencio (carro
// nunca cedia) e o resumo ainda contava comConflito pelo length.
const conflictLaneIdsValidos=ids=>{
  // Fotografia com teto (itensLista): lista esparsa gigante ou
  // indice hostil travava/lancava na extracao em vez de conflito
  // desconhecido declarado; acima do teto idem, nunca truncado.
  const itens=itensLista(ids);
  if(!ehLista(itens))return null;
  for(let i=0;i<itens.length;i++)
    if(typeof itens[i]!=='string'||!itens[i])return null;
  return itens;
};
export function travessiasDeCedencia(grafo){
  // Fronteira do dado (navigation autoral nao passa por validador
  // antes da fiacao): entrada nula ou nodes nao-lista lancava
  // TypeError e derrubava a viagem autoral inteira em vez de manter
  // as travessias validas. Malformada nao declara cedencia; valida
  // continua entrando, como em componentesPedonais.
  // Identidade pela regua SSOT do validarGrafoNPC/componentes:
  // id de no texto nao-vazio e unico. Numerico casava com from
  // numerico e duplicado fazia a ultima copia vencer no Map —
  // travessia declarada com endpoint da copia longe (sonda: 1000 m)
  // e o carro nunca cedia na travessia real, com o resumo contando
  // a cedencia. Duplicado e ambiguo: nenhuma copia declara.
  // Fronteira fotografada campo a campo, uma leitura protegida por
  // campo (mesma regua SSOT lerCampo/itensLista dos irmaos): getter
  // hostil em nodes/edges/id/control e proxy revogado lancavam o
  // erro cru derrubando a extracao inteira (e o construtor da
  // simulacao), e lista esparsa gigante travava fotografando
  // buraco. Ilegivel vale ausente: a travessia sa ao lado segue
  // declarando; acima do teto a lista inteira vale ausente, nunca
  // truncada fingindo cobertura. A foto e o valor conferido/usado
  // nas duas passagens (mutante nao troca endpoint entre elas) e
  // e o que regraControleTravessia recebe.
  const listaGrafo=campo=>{
    const itens=itensLista(lerCampo(grafo,campo));
    return ehLista(itens)?itens:[];
  };
  const fotoPosicaoCedencia=p=>ehLista(p)&&lerCampo(p,'length')===3
    ?[lerCampo(p,0),lerCampo(p,1),lerCampo(p,2)]:null;
  const fotoArestaCedencia=e=>{
    const foto={};
    for(const campo of ['id','from','to','kind','signal_group',
      'crossing_time_min_s','exige_trafego_livre','espera_observacao_s',
      'crossing_id','width_m','approved'])
      foto[campo]=lerCampo(e,campo);
    const control=lerCampo(e,'control');
    if(control&&typeof control==='object'){
      foto.control={};
      for(const campo of ['schema','control_type','signal_group',
        'npc_rule','vehicle_rule','location_verified','fidelity_claim',
        'approved'])
        foto.control[campo]=lerCampo(control,campo);
    }else foto.control=control;
    foto.conflict_lane_ids=itensLista(lerCampo(e,'conflict_lane_ids'));
    return foto;
  };
  const nodes=new Map(),nosDuplicados=new Set();
  for(const n of listaGrafo('nodes')){
    const id=lerCampo(n,'id');
    if(typeof id!=='string'||!id||nosDuplicados.has(id))continue;
    if(nodes.has(id)){nodes.delete(id);nosDuplicados.add(id);continue;}
    nodes.set(id,fotoPosicaoCedencia(lerCampo(n,'position')));
  }
  // Idem aresta homonima em lugares distintos: declarava duas
  // cedencias com o mesmo edgeId e ocupante de uma ativava as
  // duas (ocupantesCedencia casa por edgeId) — carro cedendo na
  // travessia errada. Homonima no mesmo segmento segue declarando
  // as duas, cada uma com o seu conflito (comportamento vigente
  // da cedencia autoral); endpoints divergentes = edgeId nao
  // identifica o lugar, nenhuma homonima declara e a valida ao
  // lado segue.
  const arestas=listaGrafo('edges').map(fotoArestaCedencia);
  const segmentoPorAresta=new Map(),arestasDuplicadas=new Set();
  for(const e of arestas){
    if(typeof e?.id!=='string'||!e.id)continue;
    const segmento=typeof e.from==='string'&&typeof e.to==='string'
      ?[e.from,e.to].sort().join('>'):null;
    if(segmentoPorAresta.has(e.id)){
      if(segmentoPorAresta.get(e.id)!==segmento)arestasDuplicadas.add(e.id);
    }else segmentoPorAresta.set(e.id,segmento);
  }
  const out=[],ids=new Set();
  for(const e of arestas){
    if(e?.kind!=='crossing'||e.control?.vehicle_rule!=='yield_to_pedestrian_in_crossing')continue;
    const regra=regraControleTravessia(e);
    if(!regra.valido||regra.rule!=='gap_acceptance')continue;
    // Identidade e texto nao-vazio por contrato (normalizarCedencia/
    // cedenciaPorId rio abaixo): crossing_id numerico/vazio/objeto
    // entrava cru aqui e a travessia valida era descartada na
    // normalizacao — carro nunca cedia. crossing_id malformado ou
    // repetido entre arestas cai no id da aresta (unico aqui);
    // aresta sem id texto nao casa ocupante e nao declara.
    if(typeof e.id!=='string'||!e.id||arestasDuplicadas.has(e.id))continue;
    const from=nodes.get(e.from),to=nodes.get(e.to);
    // Endpoint finito absurdo (1e308) passava no finite3: a
    // travessia entrava no resumo como cedencia declarada, mas a
    // intersecao com a rota e o teste de ocupante davam NaN/vazio —
    // carro nunca cedia e o resumo mentia. Teto SSOT do grafo NPC
    // (posicaoValida): fora dele nao declara cedencia, como a
    // malformada acima.
    if(!posicaoValida(from)||!posicaoValida(to))continue;
    const crossingId=typeof e.crossing_id==='string'?e.crossing_id.trim():'';
    let id=crossingId&&!ids.has(crossingId)?crossingId:e.id;
    if(ids.has(id)){let k=2;while(ids.has(`${e.id}#${k}`))k++;id=`${e.id}#${k}`;}
    ids.add(id);
    const width=Number.isFinite(e.width_m)&&e.width_m>0?clamp(e.width_m,1,4):1.7;
    out.push({id,edgeId:e.id,from:from.slice(),to:to.slice(),
      width_m:width,rule:e.control.vehicle_rule,approved:e.approved===true,
      // Sem isto, com npc=autoral a dedup por edgeId descartava os
      // extras que trazem o conflito e o pré-filtro de prepararRota
      // nunca ligava (492 travessias × rota, resumo comConflito=0).
      conflict_lane_ids:conflictLaneIdsValidos(e.conflict_lane_ids)});
  }
  return out;
}
// Contrato da cedencia ja extraida (saida de travessiasDeCedencia e
// config.cedenciaCrossings da rede autoral): quem consome
// (paradasCedenciaNaRota/ocupantesCedencia/cedenciaPorId) confia em
// id/edgeId, endpoints, width_m e rule. Extra fora do contrato
// derrubava o construtor (sem from/to), declarava parada NaN ou a
// -5e307 (width NaN/absurda), contava no resumo sem parada
// (endpoint absurdo), virava cedencia sinalizada (rule errada) ou,
// com id duplicado/ausente, era sobrescrito no cedenciaPorId e o
// pedestre na primeira travessia nunca ativava a cedencia.
// Malformada nao declara cedencia, como em travessiasDeCedencia;
// width segue a mesma regua dela (clamp 1..4, padrao 1,7).
function normalizarCedencia(c){
  if(typeof c?.id!=='string'||!c.id||typeof c.edgeId!=='string'||!c.edgeId)
    return null;
  if(c.rule!=='yield_to_pedestrian_in_crossing')return null;
  if(!posicaoValida(c.from)||!posicaoValida(c.to))return null;
  const width=Number.isFinite(c.width_m)&&c.width_m>0?clamp(c.width_m,1,4):1.7;
  return {...c,from:c.from.slice(),to:c.to.slice(),width_m:width,
    approved:c.approved===true,
    conflict_lane_ids:conflictLaneIdsValidos(c.conflict_lane_ids)};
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
    // fechada/pontosDensos sao booleanos por contrato (viagem OD
    // emite fechada:false/pontosDensos:true; tour do slice omite
    // fechada). 'false'/0/1/[]/null presente caia no !==false e a
    // viagem aberta virava tour fechado em loop (s modular, carro
    // nunca chega); pontosDensos:'false' ligava o caminho denso.
    // Presente nao-booleano recusa nomeado, como points invalido.
    const erroRegistro=erroRegistroRota(record);
    if(erroRegistro)throw new Error('rota-invalida:'+erroRegistro);
    Object.assign(this,record);
    this.fechada=record.fechada!==false;
    this.pontosDensos=record.pontosDensos===true;
    // Fronteira do dado: ponto consecutivo repetido em XZ (ou só com
    // ΔY) zerava o denominador do suavizador (trim/distance) e a rota
    // inteira nascia com length 0 e direção NaN — inclusive viagem
    // devolvida pelo planejador, cuja validação só exigia algum ponto
    // distante do primeiro. Repetido é redundância, não geometria:
    // dedup aqui (SSOT), como o caminho denso já fazia. Sem 2 pontos
    // distintos em XZ não há rota: recusa nomeada, nunca NaN.
    if(!pontosRotaValidos(record.points))
      throw new Error('rota-invalida:points');
    const distintos=[];
    for(const p of record.points)
      if(!distintos.length||distance(distintos.at(-1),p)>1e-9)distintos.push(p);
    // Fechada não-densa: o ponto de fechamento (= primeiro) sai da
    // lista de vértices; o suavizador fecha o laço sozinho. Na densa
    // ele é a última perna amostrada e fica.
    if(this.fechada&&!this.pontosDensos&&distintos.length>1
      &&distance(distintos[0],distintos.at(-1))<=1e-9)distintos.pop();
    if(distintos.length<2)throw new Error('rota-degenerada:sem-dois-pontos-xz');
    const curve=[];
    if(this.pontosDensos) {
      // Geometria autoral já é curva amostrada: o suavizador de cantos
      // distorceria a conversão. Pontos como vêm (deduplicados <0,05 m),
      // reamostragem a 1,0 m abaixo.
      for(const p of distintos)
        if(!curve.length||distance(curve.at(-1),p)>=.05)curve.push(p);
      if(curve.length<2)curve.push(distintos.at(-1));
    } else if(this.fechada) {
      const points=distintos;
      for(let i=0;i<points.length;i++) {
        const p=points[i],prev=points[(i+points.length-1)%points.length],next=points[(i+1)%points.length];
        const trim=Math.min(2.1,distance(prev,p)*.28,distance(p,next)*.28);
        const a=lerp(p,prev,trim/distance(prev,p)),b=lerp(p,next,trim/distance(p,next));
        for(let k=0;k<=6;k++) { const t=k/6;curve.push(lerp(lerp(a,p,t),lerp(p,b,t),t)); }
      }
      curve.push(curve[0]);
    } else {
      const points=distintos;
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
      const a=curve[i-1],b=curve[i],n=Math.max(1,Math.ceil(distance(a,b)/(this.pontosDensos?1:.8)));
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
  // Velocidade alvo por trecho (rede autoral): teto de conversão no
  // conector já entra freando antes dele (curva de frenagem), não só
  // dentro. Sem trechos (slice), velocidade única da rota, como antes.
  velocidadeAlvoEm(s) {
    if(!this.trechos?.length)return this.speed_m_s;
    let alvo=Infinity;
    let lo=0,hi=this.trechos.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(this.trechos[mid].s1<=s)lo=mid+1;else hi=mid;}
    for(let i=lo;i<this.trechos.length;i++) {
      const trecho=this.trechos[i];
      if(trecho.s0-s>30)break;
      const limite=trecho.s0<=s?trecho.speed_m_s
        :Math.sqrt(trecho.speed_m_s*trecho.speed_m_s+2*HEADWAY.frenagem*(trecho.s0-s));
      if(limite<alvo)alvo=limite;
    }
    return Number.isFinite(alvo)?alvo:this.speed_m_s;
  }
  // Projeção com janela por busca binária: amostras ordenadas por s, só
  // a janela [around-6, around+range] (aberta) ou [around, around+range]
  // modular (fechada) é varrida — mesmo resultado da varredura inteira,
  // custo independente do comprimento da viagem (rota autoral ~800 m).
  project(p,around=null,range=Infinity) {
    let intervalos=null; // [iInicio,iFim] de segmentos, ordem crescente
    if(around!==null&&Number.isFinite(range)) {
      const limite=this.samples.length-2;
      const primeiroDesde=sAlvo=>{ // primeiro segmento com a.s>=sAlvo
        let lo=0,hi=this.samples.length;
        while(lo<hi){const mid=(lo+hi)>>1;if(this.samples[mid].s<sAlvo-1e-9)lo=mid+1;else hi=mid;}
        return lo;
      };
      const ultimoAte=sAlvo=>{ // último segmento com a.s<=sAlvo
        let lo=0,hi=this.samples.length;
        while(lo<hi){const mid=(lo+hi)>>1;if(this.samples[mid].s<=sAlvo+1e-9)lo=mid+1;else hi=mid;}
        return lo-1;
      };
      if(this.fechada) {
        const inicio=modulo(around,this.length),fim=inicio+range;
        intervalos=fim<=this.length
          ?[[primeiroDesde(inicio),Math.min(limite,ultimoAte(fim))]]
          :[[0,Math.min(limite,ultimoAte(fim-this.length))],
            [primeiroDesde(inicio),limite]];
      } else {
        intervalos=[[primeiroDesde(around-6),
          Math.min(limite,ultimoAte(around+range))]];
      }
    } else intervalos=[[0,this.samples.length-2]];
    let best=null;
    for(const [i0,i1] of intervalos)
      for(let i=Math.max(0,i0);i<=i1;i++) {
        const a=this.samples[i],b=this.samples[i+1];
        const dx=b.p[0]-a.p[0],dz=b.p[2]-a.p[2],len=dx*dx+dz*dz;
        const tt=Math.max(0,Math.min(1,((p[0]-a.p[0])*dx+(p[2]-a.p[2])*dz)/Math.max(.0001,len)));
        const d=Math.hypot(p[0]-(a.p[0]+dx*tt),p[2]-(a.p[2]+dz*tt)),s=a.s+(b.s-a.s)*tt;
        if(!best || d<best.distance){
          const norma=Math.sqrt(len)||1;
          best={s,distance:d,direction:[dx/norma,0,dz/norma]};
        }
      }
    return best;
  }
  ahead(s,target) {return this.fechada?modulo(target-s,this.length):target-s;}
}

export class UrbanSimulation {
  // fontePedonal: resultado de prepararFontePedonal() (grafo real drapeado
  // ou slice). Sem ela, o padrão segue o slice urbano — smoke não muda.
  constructor(config,dimensoesCarro,fontePedonal=null,signalGate=null) {
    // Gate semaforico do dado (signal-nodes): doc cru e preparado aqui;
    // sem dado valido, fallback declarado para as fases do slice.
    this.signalGate=signalGate?.fonte?signalGate:prepararSignalNodes(signalGate,config);
    this.config=config;
    this.dimensoesCarro=resolverDimensoesCarro(dimensoesCarro);
    this.carLength=this.dimensoesCarro.comprimento;
    this.carWidth=this.dimensoesCarro.largura;
    // Carro do jogador registrado pelo adaptador do veiculo (V1):
    // update() sem o 3o argumento usa este registro — o main nao
    // precisa lembrar de passar resumoParaNPC() a cada subpasso
    // (era a lacuna: resumo existia, ninguem chamava, NPC atravessava
    // na frente do carro ocupado a qualquer velocidade).
    this.veiculoJogador=null;
    this.modoViagem=Array.isArray(config.viagens)&&config.viagens.length>0;
    this.pedestrianSource=fontePedonal??prepararFontePedonal({config});
    this.pedestrianGraph=new GrafoNPC(this.pedestrianSource.grafo);
    this.pedestrianBlockages=new RegistroBloqueios();
    this.travessiasCedencia=travessiasDeCedencia(this.pedestrianSource.grafo);
    // Cedência da rede autoral (nº 11): config.cedenciaCrossings já vem
    // no formato de travessiasDeCedencia (com conflict_lane_ids) e é
    // SOMADA às da fonte pedonal, deduplicada por edgeId. Quando a
    // fonte pedonal autoral (nº 12) ligar o NPC ao navigation,
    // ocupantesCedencia casa por edgeId sem mudança aqui.
    const cedenciaExtras=Array.isArray(config.cedenciaCrossings)?config.cedenciaCrossings:[];
    // Dedup por edgeId E por id (cedenciaPorId e chaveado por id:
    // id repetido com edgeId distinto sobrescrevia a primeira
    // travessia e o ocupante dela nunca ativava). Vale tambem para
    // a fonte pedonal, cujo crossing_id pode repetir entre arestas.
    const cedenciaEdgeIds=new Set(),cedenciaIds=new Set(),cedencias=[];
    for(const bruta of this.travessiasCedencia){
      const c=normalizarCedencia(bruta);
      if(!c||cedenciaEdgeIds.has(c.edgeId)||cedenciaIds.has(c.id))continue;
      cedenciaEdgeIds.add(c.edgeId);cedenciaIds.add(c.id);cedencias.push(c);
    }
    this.travessiasCedencia=cedencias;
    let cedenciaAutorais=0;
    for(const bruta of cedenciaExtras){
      const c=normalizarCedencia(bruta);
      if(c&&!cedenciaEdgeIds.has(c.edgeId)&&!cedenciaIds.has(c.id)){
        cedenciaEdgeIds.add(c.edgeId);cedenciaIds.add(c.id);
        this.travessiasCedencia.push(c);cedenciaAutorais++;
      }
    }
    this.cedenciaPorId=new Map(this.travessiasCedencia.map(c=>[c.id,c]));
    this.cedenciaResumo={total:this.travessiasCedencia.length,autorais:cedenciaAutorais,
      comConflito:this.travessiasCedencia.filter(c=>c.conflict_lane_ids?.length).length,
      semConflito:this.travessiasCedencia.filter(c=>Array.isArray(c.conflict_lane_ids)&&!c.conflict_lane_ids.length).length};
    // População configurável (nº 11): padrão 8, teto declarado 24 com
    // clamp no snapshot — nunca erro silencioso nem overlap de spawn
    // por reusar a mesma viagem inicial.
    const carrosQtd=quantidadeCarrosAutoral(config.quantidadeCarros);
    let carrosEfetivo=carrosQtd.efetivo;
    if(this.modoViagem)carrosEfetivo=Math.min(carrosEfetivo,config.viagens.length);
    this.quantidadeCarros=carrosEfetivo;
    this.quantidadeCarrosClamp=carrosEfetivo!==carrosQtd.efetivo
      ?{...(carrosQtd.clamp??{}),
        pedido:carrosQtd.pedido??(carrosQtd.clamp?null:CARROS_AUTORAL_PADRAO),
        efetivo:carrosEfetivo,teto:MAX_CARROS}
      :carrosQtd.clamp;
    this.reservasJunction=new Map(); // junctionId -> {carId,paradoS}
    this.esperaJunctionDesde=new Map(); // carId -> {junctionId,desde}
    this.reservaJunctionMetrics={esperas:0,esperaSegundos:0,esperaMaxS:0,expiradas:0};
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
    // Rede autoral (nº 12) já entrega rotinas pré-resolvidas na fonte
    // (POIs de marcos.json, maior componente roteável); real-drapeado
    // resolve aqui. Aplicação segue a mesma trava: só assume o NPC
    // se a primeira parada é alcançável do spawn autoral.
    this.rotinasNPC=this.pedestrianSource.fonte==='rede-autoral'
        &&this.pedestrianSource.rotinas
      ?this.pedestrianSource.rotinas
      :this.pedestrianSource.fonte==='real-drapeado'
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
    // Pré-filtro de cedência medido: travessias que intersectam
    // alguma rota viva (as demais nunca pagam ocupantesCedencia).
    this.cedenciaResumo.naRotaViva=new Set(this.routes
      .flatMap(r=>(r.cedenciaParadas??[]).map(p=>p.crossingId))).size;
    this.time=0;this.phaseIndex=0;this.phaseTime=0;this.reservation=null;this.platoon=null;
    this.clearanceBlocked=null;this.ultimaDescarga={};this.headwaySoma=0;
    // Fase ped sob demanda (actuated): sem pedestre esperando/aproximando/
    // cruzando e sem jogador junto a travessia, a fase ped (e a limpeza
    // pedonal seguinte) e pulada; com demanda servida e travessia vazia,
    // o verde ped termina cedo (gap-out) apos o minimo. config.pedSobDemanda
    // ===false volta ao tempo fixo (A/B e fallback declarado).
    this.pedSobDemanda=flagSobDemanda(config.pedSobDemanda);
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
    this.veiculoSobDemanda=flagSobDemanda(config.veiculoSobDemanda);
    this.veiculoVazioDesde=null;
    this.veiculoDetectorM=parametroActuated(config.veiculoDetectorM,20);
    this.veiculoVerdeMinS=parametroActuated(config.veiculoVerdeMinS,5);
    this.veiculoGapS=parametroActuated(config.veiculoGapS,2);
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
    this.veiculoSkipSemDemanda=flagSobDemanda(config.veiculoSkipSemDemanda);
    this.veiculoSkipDetectorM=parametroActuated(config.veiculoSkipDetectorM,45);
    this.veiculoSkipEtaS=parametroActuated(config.veiculoSkipEtaS,0);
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
    this.veiculoEsperaMaxS=esperaMaximaS(config.veiculoEsperaMaxS);
    this.veiculoSkipSemPed=config.veiculoSkipSemPed===true;
    this.veiculoSkipDetectorPedM=parametroActuated(config.veiculoSkipDetectorPedM,null);
    this.veiculoSkipEsperaConflitanteMinS=parametroActuated(config.veiculoSkipEsperaConflitanteMinS,0);
    this.veiculoEsperaMaxSoVazio=flagSobDemanda(config.veiculoEsperaMaxSoVazio);
    this.veiculoEsperaMaxPedS=esperaMaximaS(config.veiculoEsperaMaxPedS);
    this.veiculoRecall={main:false,side:false};
    this.metrics={steps:0,laps:0,stoppedRed:0,releasedGreen:0,pedestrianCrossings:0,overlaps:0,redViolations:0,maxQueue:0,phaseChanges:0,clearanceBlocks:0,clearanceWaitSeconds:0,clearanceTravessiaSeconds:0,clearanceVeiculoSeconds:0,platoonJoins:0,platoonMax:0,platoonFollowersEntered:0,headwayDescargaCount:0,headwayDescargaMeanS:0,headwayDescargaMinS:null,minGapBumperM:null,viagensConcluidas:0,viagensSemDestino:0,distanciaViagensM:0,pedPhaseSkips:0,pedPhaseSkippedSeconds:0,pedPhaseGapOuts:0,pedPhaseSavedSeconds:0,pedCalls:0,pedCallExpiradas:0,pedDemandWaitMaxS:0,cedenciaStops:0,cedenciaWaitSeconds:0,cedenciaAtivasMax:0,veiculoGapOuts:0,veiculoSavedSeconds:0,veiculoSkips:0,veiculoSkippedSeconds:0,veiculoRecalls:0,veiculoForceOffs:0,veiculoForceOffSavedSeconds:0};
    this.cars=Array.from({length:this.quantidadeCarros},(_,i)=>{
      const route=this.routes[i%this.routes.length];
      const s=this.modoViagem?0:26+i*34;
      return {id:i,route,s,speed:0,laps:0,wait:0,wasStopped:false,entered:false,
        viagemSequencia:route.sequencia??0,viagensConcluidas:0,
        estadoViagem:this.modoViagem?'viajando':null,esperaDestino:0,proximaViagem:null,platoonRole:null,cedencia:null,cedendo:false,esperandoJunction:null,esperaJunctionAtualS:0,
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
        const npc=new NPCGrafo(this.pedestrianGraph,{id:i,origem:par.origem,destino:passo.node,speed:1.25+(i%3)*.1,bloqueios:this.pedestrianBlockages,lane:.35,groundY:config.groundYNPC??null});
        return {id:i,npc,rotina,dwell:0,atividade:null,wait:par.delay_s??0,side:i%2===0?0:1,lane:.35,p:npc.p.slice(),heading:npc.heading.slice(),crossing:false,walked:0,estado:'andando'};
      }
      const {origem,destino}=par;
      const npc=new NPCGrafo(this.pedestrianGraph,{id:i,origem,destino,speed:1.25+(i%3)*.1,bloqueios:this.pedestrianBlockages,lane,groundY:config.groundYNPC??null});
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
    // Spans de junction da rota autoral (trechos de conector): entrada
    // recuada meio carro + folga, saída com meio carro. O junction do
    // cruzamento semaforizado (raio de conflito de 18 m) é excluído da
    // reserva — quem governa é a fase + clearance existentes.
    route.junctionSpans=[];
    for(const trecho of route.trechos??[]) {
      const span=trecho.junctionSpan;
      if(!span)continue;
      if(this.config.junction
          &&distance(route.at((span.s0+span.s1)/2).p,this.config.junction)<18)continue;
      route.junctionSpans.push({junctionId:span.junctionId,
        sEntrada:span.s0-(this.carLength/2+1),sSaida:span.s1+this.carLength/2});
    }
    // Pré-filtro por conflict_lane_ids (contrato nº 8): só travessia
    // cujo conflito intersecta as faixas/conectores da viagem paga a
    // varredura geométrica. Sem o campo (slice), comportamento de antes.
    const idsRota=(route.lane_ids||route.connector_ids)
      ?new Set([...(route.lane_ids??[]),...(route.connector_ids??[])]):null;
    route.cedenciaParadas=(this.travessiasCedencia??[])
      .filter(c=>!idsRota||!Array.isArray(c.conflict_lane_ids)
        ||c.conflict_lane_ids.some(id=>idsRota.has(id)))
      .flatMap(c=>paradasCedenciaNaRota(route,c,this.carLength))
      .sort((a,b)=>a.paradaS-b.paradaS);
    return route;
  }
  get phase() {return this.config.phases[this.phaseIndex];}
  get pedestrianGreen() {return this.permits('ped');}
  permits(group) {
    // Clearance estendido e all-red efetivo mesmo se o dado nao tiver fase
    // allRed: ninguem novo entra no conflito enquanto ele nao esvazia.
    if(this.clearanceBlocked&&(group==='main'||group==='side'||group==='ped'))return false;
    return this.phase.group===group && (group!=='ped' || gatePedAberto(this.signalGate));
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
    car.speed=0;car.cedencia=null;car.cedendo=false;car.esperandoJunction=null;car.esperaJunctionAtualS=0;car.viagensConcluidas++;this.metrics.viagensConcluidas++;
    this.metrics.distanciaViagensM+=car.route.length_m??car.route.length;
    this.sairPlatoon(car);
    const origem=car.route.destino,sequencia=car.viagemSequencia+1;
    // Planejador é fronteira: lançar ou devolver pontos não finitos
    // (ou finitos absurdos, fora do teto de coordenada) derrubava o
    // update / teleportava o carro para points[0] com comprimento
    // NaN. Idem o resto do registro: fechada:'false'/trecho esparso
    // so lancava ao iniciar a viagem (dentro do update), speed
    // NaN/negativa/absurda envenenava/prendia/furava o limite e
    // fechada:true virava tour que nunca conclui. Mesma regua do
    // construtor (erroRegistroRota) + viagem aberta com velocidade:
    // invalido vira sem-destino nomeado, sem crash.
    let proxima=null,motivoSemDestino=null;
    try{
      proxima=this.config.planejarProximaViagem?.({carId:car.id,origem,sequencia,viagemAnterior:car.route})??null;
    }catch(e){motivoSemDestino='planejador-lancou:'+mensagemDeErro(e);}
    const pontosValidos=proxima&&pontosRotaValidos(proxima.points)
      &&proxima.points.length>1
      &&proxima.points.some((p,i)=>i>0&&distance(p,proxima.points[0])>0);
    if(proxima&&proxima.origem===origem&&pontosValidos
        &&proxima.fechada===false
        &&velocidadeRotaValida(proxima.speed_m_s)
        &&!erroRegistroRota(proxima)) {
      car.proximaViagem=proxima;car.viagemSequencia=sequencia;
      car.estadoViagem='espera-destino';car.esperaDestino=1;car.motivoSemDestino=null;
    } else {
      car.proximaViagem=null;car.estadoViagem='sem-destino';
      car.motivoSemDestino=motivoSemDestino
        ??(proxima?'proxima-viagem-invalida':'sem-proxima-viagem');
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
      // Antes da linha sem verde sai qualquer membro, nao so o
      // seguidor: o lider admitido a 16 m com 0,1 s de verde restante
      // (admissao nao exige tempo de travessia do lider) e o seguidor
      // promovido a lider quando o lider sai do raio mantinham o
      // owns do platoon, que dispensa a restricao da linha de parada
      // — os dois cruzavam no vermelho da perna conflitante. Quem ja
      // passou da linha fica: esta no conflito e o clearance protege.
      else if(!this.passouParada(car)&&!this.permits(this.platoon.group))this.sairPlatoon(car);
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
    const gateOk=gatePedAberto(this.signalGate);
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
  // Cedências ativas relevantes ao tráfego: só travessia com parada à
  // frente de algum carro dentro do alcance pode segurar alguém. Varrer
  // as 492 travessias autorais × pedestres a cada subpasso era o custo
  // escondido da rede autoral; o snapshot declara as ativas relevantes
  // (mesma semântica de parada, sem listar ocupação longe de todo carro).
  calcularCedenciasAtivas(player) {
    const relevantes=new Set();
    for(const car of this.cars) {
      if(car.estadoViagem==='espera-destino'||car.estadoViagem==='sem-destino')continue;
      const paradas=car.route.cedenciaParadas??[];
      if(car.route.fechada) {
        for(const parada of paradas) {
          const gap=car.route.ahead(car.s,parada.paradaS);
          if(gap>=0&&gap<=CEDENCIA.alcanceM)relevantes.add(parada.crossingId);
        }
      } else {
        let lo=0,hi=paradas.length;
        while(lo<hi){const mid=(lo+hi)>>1;if(paradas[mid].paradaS<car.s)lo=mid+1;else hi=mid;}
        for(let i=lo;i<paradas.length&&paradas[i].paradaS-car.s<=CEDENCIA.alcanceM;i++)
          relevantes.add(paradas[i].crossingId);
      }
    }
    const ativas=[];
    for(const id of relevantes) {
      const crossing=this.cedenciaPorId.get(id);
      if(!crossing)continue;
      const ocupantes=ocupantesCedencia(crossing,this.pedestrians,player);
      if(ocupantes.length)ativas.push({crossing,ocupantes});
    }
    return ativas;
  }
  // Reserva exclusiva de junction não semaforizado (nº 11): um carro por
  // junction, fila FIFO por ordem de chegada à zona de registro. Quem
  // espera, espera FORA da caixa (linha virtual em sEntrada); quem já
  // está dentro nunca espera por reserva (anti-deadlock por construção).
  // Reserva de quem ficou parado sem entrar expira declarada (spillback
  // não pode travar a cidade com o junction vazio).
  atualizarReservasJunction(dt) {
    const restricoes=new Map(); // carId -> gap até sEntrada
    const info=new Map();
    for(const car of this.cars) {
      car.esperandoJunction=null;
      if(car.estadoViagem==='espera-destino'||car.estadoViagem==='sem-destino'
          ||car.route.fechada)continue;
      let dentro=null,proximo=null;
      for(const span of car.route.junctionSpans??[]) {
        if(span.sSaida<car.s)continue;
        if(car.s>=span.sEntrada)dentro=span;
        else proximo={span,gap:span.sEntrada-car.s};
        break; // spans em ordem de rota: o primeiro não passado decide
      }
      info.set(car.id,{car,dentro,proximo});
    }
    const ocupados=new Set([...info.values()].filter(i=>i.dentro).map(i=>i.dentro.junctionId));
    // Libera/expira reservas de quem saiu, concluiu ou travou fora.
    for(const [junctionId,reserva] of [...this.reservasJunction]) {
      const dono=info.get(reserva.carId);
      const aindaVale=dono&&(dono.dentro?.junctionId===junctionId
        ||dono.proximo?.span.junctionId===junctionId);
      if(!aindaVale){this.reservasJunction.delete(junctionId);continue;}
      if(!dono.dentro&&dono.car.speed<.1&&dono.proximo.gap>.5) {
        reserva.paradoS+=dt;
        if(reserva.paradoS>RESERVA_JUNCTION.expiraParadoS&&!ocupados.has(junctionId)) {
          this.reservasJunction.delete(junctionId);
          this.reservaJunctionMetrics.expiradas++;
          this.esperaJunctionDesde.set(reserva.carId,{junctionId,desde:this.time});
        }
      } else reserva.paradoS=0;
    }
    // Registro FIFO e concessão: ordem de chegada à zona, depois gap.
    const candidatos=[...info.values()]
      .filter(i=>!i.dentro&&i.proximo&&i.proximo.gap<=RESERVA_JUNCTION.alcanceRegistroM);
    for(const i of candidatos) {
      const atual=this.esperaJunctionDesde.get(i.car.id);
      if(!atual||atual.junctionId!==i.proximo.span.junctionId)
        this.esperaJunctionDesde.set(i.car.id,
          {junctionId:i.proximo.span.junctionId,desde:this.time});
    }
    // Carimbo FIFO so vale enquanto o carro e candidato deste
    // junction: nunca era limpo, entao quem ja passou (dentro/saiu/
    // concluiu) e voltava ao mesmo junction numa viagem seguinte
    // reentrava com o desde da passagem anterior e furava a fila de
    // quem esperava de verdade. Fora da zona de registro, sem
    // carimbo; reentrar registra a chegada nova.
    const candidatosPorCarro=new Map(candidatos.map(i=>
      [i.car.id,i.proximo.span.junctionId]));
    for(const [carId,espera] of this.esperaJunctionDesde)
      if(candidatosPorCarro.get(carId)!==espera.junctionId)
        this.esperaJunctionDesde.delete(carId);
    candidatos.sort((a,b)=>
      (this.esperaJunctionDesde.get(a.car.id).desde-this.esperaJunctionDesde.get(b.car.id).desde)
      ||a.proximo.gap-b.proximo.gap||a.car.id-b.car.id);
    for(const i of candidatos) {
      const junctionId=i.proximo.span.junctionId;
      if(!ocupados.has(junctionId)&&!this.reservasJunction.has(junctionId))
        this.reservasJunction.set(junctionId,{carId:i.car.id,paradoS:0});
    }
    const esperaMaisAntiga=new Map();
    for(const c of candidatos) {
      const junctionId=c.proximo.span.junctionId;
      const desde=this.esperaJunctionDesde.get(c.car.id).desde;
      if(desde<(esperaMaisAntiga.get(junctionId)??Infinity))
        esperaMaisAntiga.set(junctionId,desde);
    }
    for(const i of info.values()) {
      if(i.dentro) {
        if(!this.reservasJunction.has(i.dentro.junctionId))
          this.reservasJunction.set(i.dentro.junctionId,{carId:i.car.id,paradoS:0});
        i.car.esperaJunctionAtualS=0;
        continue;
      }
      if(!i.proximo)continue;
      const junctionId=i.proximo.span.junctionId;
      const reserva=this.reservasJunction.get(junctionId);
      const souDono=reserva?.carId===i.car.id;
      const bloqueado=!souDono&&(ocupados.has(junctionId)||!!reserva
        ||(esperaMaisAntiga.get(junctionId)??Infinity)
          <(this.esperaJunctionDesde.get(i.car.id)?.desde??Infinity));
      if(bloqueado&&i.proximo.gap<=RESERVA_JUNCTION.alcanceParadaM) {
        restricoes.set(i.car.id,i.proximo.gap);
        i.car.esperandoJunction=junctionId;
        if(i.proximo.gap<1&&i.car.speed<.5) {
          if(i.car.esperaJunctionAtualS===0)this.reservaJunctionMetrics.esperas++;
          i.car.esperaJunctionAtualS+=dt;
          this.reservaJunctionMetrics.esperaSegundos+=dt;
          this.reservaJunctionMetrics.esperaMaxS=Math.max(
            this.reservaJunctionMetrics.esperaMaxS,i.car.esperaJunctionAtualS);
        }
      } else if(souDono||i.proximo.gap>RESERVA_JUNCTION.alcanceParadaM)
        i.car.esperaJunctionAtualS=0;
    }
    return restricoes;
  }
  // Grade espacial de agentes por subpasso: o laço de car-following só
  // projeta candidatos das células vizinhas (mesmos vizinhos da
  // varredura inteira dentro do alcance de interação, sem custo
  // quadrático ao crescer a população).
  gradeEspacial(itens) {
    const grade=new Map();
    for(const item of itens) {
      const chave=(Math.floor(item.p[0]/GRADE.celulaM)+512)*1024
        +(Math.floor(item.p[2]/GRADE.celulaM)+512);
      if(!grade.has(chave))grade.set(chave,[]);
      grade.get(chave).push(item);
    }
    return grade;
  }
  candidatosGrade(grade,p) {
    const cx=Math.floor(p[0]/GRADE.celulaM),cz=Math.floor(p[2]/GRADE.celulaM);
    const out=[];
    for(let dx=-GRADE.raioCelulas;dx<=GRADE.raioCelulas;dx++)
      for(let dz=-GRADE.raioCelulas;dz<=GRADE.raioCelulas;dz++) {
        const celula=grade.get((cx+dx+512)*1024+(cz+dz+512));
        if(celula)for(const item of celula)out.push(item);
      }
    return out;
  }
  // Passo fixo interno: dt de render variavel (FPS baixo/headless) nao pode
  // mudar a fisica do trafego/NPC -- reserva, headway e fases so enxergam o
  // inicio do passo. dt<=1/60 roda identico ao deterministico; dt maior e
  // fatiado em subpassos <=1/60 (teto de 30 subpassos por chamada).
  // Registro do carro do jogador p/ gap acceptance do NPC (V1).
  // Resumo invalido limpa o registro (fail-closed: NPC nao espera
  // por carro fantasma nem ignora carro real por dado quebrado).
  definirVeiculoJogador(resumo=null) {
    const valido=resumo&&finite3(resumo.p)
      &&Number.isFinite(resumo.speed)&&resumo.speed>=0
      &&Array.isArray(resumo.heading)
      &&Number.isFinite(resumo.heading[0])&&Number.isFinite(resumo.heading[2])
      &&Math.hypot(resumo.heading[0],resumo.heading[2])>0.001;
    this.veiculoJogador=valido
      ?{p:resumo.p.slice(),speed:resumo.speed,
        heading:[resumo.heading[0],0,resumo.heading[2]]}
      :null;
    return this.veiculoJogador;
  }
  update(dt,player=null,veiculoJogador=null) {
    // dt Infinity passava no dt>0: 30 subpassos infinitos envenenavam
    // time/phaseTime e a posicao dos carros (NaN permanente, sem
    // recuperacao no dt seguinte); dt gigante (3600) virava 30
    // subpassos de 120 s e teleportava o trafego (87 voltas numa
    // chamada). Invalido nao anda; valido capa no teto dos subpassos
    // (30 x 1/60 = 0,5 s), mesma regua do dt do NPCGrafo/barco.
    if(!(typeof dt==='number'&&Number.isFinite(dt)&&dt>0))return;
    dt=Math.min(dt,.5);
    const subpassos=Math.min(30,Math.max(1,Math.ceil(dt*60)));
    const passo=dt/subpassos;
    const veiculo=veiculoJogador??this.veiculoJogador;
    for(let i=0;i<subpassos;i++)this._updatePasso(passo,player,veiculo);
  }
  _updatePasso(dt,player=null,veiculoJogador=null) {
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
    this.cedenciasAtivas=this.calcularCedenciasAtivas(player);
    this.metrics.cedenciaAtivasMax=Math.max(this.metrics.cedenciaAtivasMax,this.cedenciasAtivas.length);
    this.admitirPlatoon();
    const restricoesJunction=this.atualizarReservasJunction(dt);
    const previous=this.cars.map(c=>({id:c.id,p:c.p.slice(),speed:c.speed,direction:c.direction}));
    const gradeCarros=this.gradeEspacial(previous);
    const pontosPedestres=[player,...this.pedestrians.map(p=>p.p)].filter(Boolean)
      .map(p=>({p}));
    const gradePedestres=this.gradeEspacial(pontosPedestres);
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
      for(const other of this.candidatosGrade(gradeCarros,car.p)) {
        if(other.id===car.id)continue;
        // Fora do alcance de interação nem projeta (grade é quadrada).
        if(Math.hypot(other.p[0]-car.p[0],other.p[2]-car.p[2])>36)continue;
        const projection=car.route.project(other.p,car.s,32);
        // Carro em sentido contrário na faixa ao lado (centros a ~2,8 m
        // na rede autoral) não é líder: tratá-lo como obstáculo à frente
        // gerava impasse frontal medido (pares parados a 7,6 m). Tráfego
        // transversal (dot~0) continua obstáculo; junction é da reserva.
        const contrario=projection&&other.direction&&projection.direction
          &&projection.direction[0]*other.direction[0]
            +projection.direction[2]*other.direction[2]<-0.3;
        if(projection && projection.distance<3.5 && !contrario) {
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
      for(const {p} of this.candidatosGrade(gradePedestres,car.p)) {
        if(Math.hypot(p[0]-car.p[0],p[2]-car.p[2])>32)continue;
        const projection=car.route.project(p,car.s,30);
        if(projection && projection.distance<1.55 && Math.abs(p[1]-car.p[1])<2.5) {
          const gap=car.route.ahead(car.s,projection.s);
          if(gap>.1){remainingStatic=Math.min(remainingStatic,gap-this.carLength/2-1.4);remaining=Math.min(remaining,remainingStatic);}
        }
      }
      // Reserva de junction: linha de parada virtual fora da caixa.
      const gapJunction=restricoesJunction.get(car.id);
      if(gapJunction!==undefined){
        remainingStatic=Math.min(remainingStatic,gapJunction);
        remaining=Math.min(remaining,remainingStatic);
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
      const desired=Math.min(car.route.velocidadeAlvoEm(car.s),Math.sqrt(2*HEADWAY.frenagem*Math.max(0,remainingStatic)),desiredFollow);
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
    this.updatePedestrians(dt,player,veiculoJogador);
    for(let i=0;i<this.cars.length;i++)for(let j=i+1;j<this.cars.length;j++)
      if(this.carrosSobrepostos(this.cars[i],this.cars[j]))this.metrics.overlaps++;
  }
  // Sobreposição por retângulos orientados (SAT): distância pura entre
  // centros (<0,85×comprimento) marcava como colisão dois carros
  // cruzando em faixas opostas da rede autoral (centros a ~2,8 m, sem
  // toque visual com a largura do asset). Meio-comprimento preserva o
  // limiar longitudinal antigo; a largura separa lado-a-lado de toque.
  carrosSobrepostos(a,b) {
    const dx=b.p[0]-a.p[0],dz=b.p[2]-a.p[2];
    const meiaLong=this.carLength*.85/2,meiaLat=this.carWidth/2;
    if(dx*dx+dz*dz>(2*meiaLong)*(2*meiaLong))return false;
    const eixos=[];
    for(const car of [a,b]) {
      const d=car.direction??[0,0,1],n=Math.hypot(d[0],d[2])||1;
      eixos.push([d[0]/n,d[2]/n],[-d[2]/n,d[0]/n]);
    }
    const raio=(car,eixo)=>{
      const d=car.direction??[0,0,1],n=Math.hypot(d[0],d[2])||1;
      const ux=d[0]/n,uz=d[2]/n;
      return meiaLong*Math.abs(ux*eixo[0]+uz*eixo[1])
        +meiaLat*Math.abs(-uz*eixo[0]+ux*eixo[1]);
    };
    for(const eixo of eixos) {
      const separacao=Math.abs(dx*eixo[0]+dz*eixo[1]);
      if(separacao>=raio(a,eixo)+raio(b,eixo))return false;
    }
    return true;
  }
  updatePedestrians(dt,player,veiculoJogador=null) {
    // NPC por grafo (pedestrian-runtime-v1): destino, sinal, avoidance e
    // replanejamento vêm de npcGrafo.js; aqui só lane lateral, espera de
    // spawn e ida/volta. Sem teleporte: chegou, espera e volta andando.
    const laneP=ped=>ped.npc.p.slice();
    // Heading do carro p/ gap_acceptance: ETA ate o corredor da
    // travessia (control.npc_rule), nao so distancia radial.
    const carsNPC=this.cars.map(c=>({p:c.p,speed:c.speed,heading:c.direction}));
    // Carro do jogador ocupado e um carro para o NPC (gap acceptance):
    // sem isto o pedestre atravessa na frente a qualquer velocidade.
    if(veiculoJogador)carsNPC.push(veiculoJogador);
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
  snapshot() {return {dimensoesCarro:{...this.dimensoesCarro},veiculoJogador:this.veiculoJogador?{p:this.veiculoJogador.p.slice(),speed:this.veiculoJogador.speed,heading:this.veiculoJogador.heading.slice()}:null,time:this.time,phase:this.phase.name,group:this.phase.group,phaseTime:this.phaseTime,clearance:{blocked:!!this.clearanceBlocked,reason:this.clearanceBlocked,overrunSeconds:Math.max(0,this.phaseTime-this.phase.seconds),nextGroup:this.config.phases[(this.phaseIndex+1)%this.config.phases.length].group},reservation:this.reservation,fila:{porAproximacao:{...(this.filaPorAproximacao??{})},maxima:Math.max(0,...Object.values(this.filaPorAproximacao??{}))},platoon:this.platoon?{leader:this.platoon.leader,group:this.platoon.group,approach:this.platoon.approach,members:[...this.platoon.members],size:this.platoon.members.length}:null,modoViagem:this.modoViagem,veiculoDemand:{sobDemanda:this.veiculoSobDemanda,skipSemDemanda:this.veiculoSkipSemDemanda,esperaMaxS:this.veiculoEsperaMaxS,esperaMaxPedS:this.veiculoEsperaMaxPedS,recall:{...this.veiculoRecall},esperaMaxConflitanteS:Math.round(this.esperaMaxConflitante(this.phase.group)*10)/10,main:this.demandaVeiculo('main'),side:this.demandaVeiculo('side')},pedDemand:{sobDemanda:this.pedSobDemanda,chamada:!!this.pedCall,chamadaDesde:this.pedCall?.desde??null,...(this.pedDemandaAtual??{demanda:false,esperando:0,aproximando:0,cruzando:0,jogador:false,gateOk:true})},pedestrianGraph:this.pedestrianSource.resumo,cedencia:{travessias:this.travessiasCedencia.map(c=>c.id),...this.cedenciaResumo,ativas:this.cedenciasAtivas.map(a=>({crossingId:a.crossing.id,ocupantes:a.ocupantes}))},reservaJunction:{esperas:this.reservaJunctionMetrics.esperas,esperaSegundos:Math.round(this.reservaJunctionMetrics.esperaSegundos*10)/10,esperaMaxS:Math.round(this.reservaJunctionMetrics.esperaMaxS*10)/10,expiradas:this.reservaJunctionMetrics.expiradas,junctionsAtivos:this.reservasJunction.size},quantidadeCarros:{efetivo:this.quantidadeCarros,clamp:this.quantidadeCarrosClamp},signalNodes:{...this.signalGate.resumo,focos:estadoDosFocos(this.signalGate,this.clearanceBlocked?'allRed':this.phase.group)},metrics:{...this.metrics},cars:this.cars.map(c=>({id:c.id,route:c.route.id,s:c.s,speed:c.speed,position:c.p.slice(),laps:c.laps,wait:c.wait,platoon:c.platoonRole,approach:c.route.approach,cedencia:c.cedencia?{crossingId:c.cedencia.crossingId,rule:c.cedencia.rule,gapM:Math.round(c.cedencia.gapM*100)/100,ocupantes:c.cedencia.ocupantes}:null,cedendo:!!c.cedendo,esperandoJunction:c.esperandoJunction??null,viagem:c.route.fechada?null:{origem:c.route.origem,destino:c.route.destino,estado:c.estadoViagem,sequencia:c.viagemSequencia,concluidas:c.viagensConcluidas,restanteM:Math.max(0,c.route.length-c.s),signal_group:c.route.signal_group,fonte:c.route.origemPlano??null,approved:c.route.approved??null,motivoSemDestino:c.motivoSemDestino??null}})),rotinasNPC:this.rotinasNPC.ok?this.rotinasNPC.resumo:{ok:false,motivo:this.rotinasNPC.motivo},pedestrians:this.pedestrians.map(p=>({id:p.id,position:p.p.slice(),heading:p.heading.slice(),crossing:p.crossing,walked:p.walked,estado:p.estado,atividade:p.atividade??null,rotina:p.rotina?p.rotina.snapshot():null,motivoEspera:p.motivoEspera??null,regraControle:p.regraControle??null,brechaMinima_s:p.brechaMinima_s??null,edge:p.edge??null,destino:p.npc.destino,replans:p.npc.replans}))};}
}
