// Bay of All Saints — NPC por grafo, engine-neutro.
// Coordenadas runtime: [x, y(up), z], metros. Sem Three.js/Rapier/Blender.
// Travessia obedece a regra DECLARADA no dado (control.npc_rule de
// boas/crossing-control-decision-v1), nao inferencia de signal_group:
// wait_signal_phase espera o verde, gap_acceptance observa e exige
// brecha >= crossing_time_min_s, do_not_cross nao entra nem roteia.
const distXZ=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const dist3=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
// Leitura protegida campo a campo, uma unica vez (mesma regua dos
// preparadores irmaos): getter hostil/revogado na posicao, no no ou
// na aresta lancava o erro cru e derrubava a decisao inteira,
// apagando o vizinho sao; ilegivel vale ausente/invalido declarado.
const ILEGIVEL_GRAFO=Symbol('ilegivel-grafo');
const lerCampoGrafo=(obj,campo)=>{
  try{return obj?.[campo];}catch{return ILEGIVEL_GRAFO;}
};
// Teto de contagem da fotografia (mesma regua das listas irmas de
// geometria/rede viaria: 1 milhao; real vigente 459 nos, rede autoral
// 10.672 nos — folga p/ cidade maior em qualquer tier, GTX 750 e
// piso, nao teto). Sem ele, nodes/edges esparsos de dezenas de
// milhoes fotografavam buraco a buraco por segundos (sonda: 20M =
// 3,1 s so em componentesPedonais) travando o boot/fallback.
// Acima do teto vale null = lista inteira ilegivel/ausente, nunca
// truncada fingindo cobertura: validar reprova 'nao e lista',
// componentes nao fundem nada e conflict_lane_ids vira null
// (conflito desconhecido, cedencia por geometria). SSOT exportado
// p/ fonte autoral e spawn usarem o mesmo teto.
export const LISTA_GRAFO_NPC_MAX=1_000_000;
const itensGrafo=lista=>{
  let ehLista=false;
  try{ehLista=Array.isArray(lista);}catch{ehLista=false;}
  if(!ehLista)return [];
  const tamanho=lerCampoGrafo(lista,'length');
  if(!Number.isInteger(tamanho)||tamanho<0)return [];
  if(tamanho>LISTA_GRAFO_NPC_MAX)return null;
  const itens=[];
  for(let i=0;i<tamanho;i++){
    const item=lerCampoGrafo(lista,i);
    itens.push(item===ILEGIVEL_GRAFO?undefined:item);
  }
  return itens;
};
// Por indice, nao p.every: every pula buraco de array esparso e
// posicao [,,] aprovava no gate SSOT — NPC nascia [NaN,undefined,NaN]
// e ficava andando no lugar, sem fallback declarado. Fotografia
// unica: o conferido e o valor lido, sem reler indice mutante.
const fotoPosicao=p=>{
  let ehLista=false;
  try{ehLista=Array.isArray(p);}catch{ehLista=false;}
  if(!ehLista||lerCampoGrafo(p,'length')!==3)return null;
  const foto=[lerCampoGrafo(p,0),lerCampoGrafo(p,1),lerCampoGrafo(p,2)];
  return foto.every(v=>Number.isFinite(v))?foto:null;
};
// Tetos de sanidade dos tempos de travessia declarados no dado (real
// vigente: brecha 3-11 s, observacao 1 s). Sem teto, 1e308 passava no
// gate e o NPC esperava a observacao/brecha para sempre no meio-fio.
export const BRECHA_TRAVESSIA_MAX_S=120;
export const ESPERA_OBSERVACAO_MAX_S=60;
// Tetos de sanidade da geometria/custo declarados (mesmos da rede
// viaria/autoral: coordenada 50 km, trecho 20 km, largura 100 m).
// Sem teto, posicao/cost_m/width_m finitos absurdos (1e308) passavam
// no gate e a rota saia com custo 1e308 — NPC andando para o infinito
// em vez de a fonte cair no fallback declarado. SSOT: a rede de
// calcada importa estes tetos (length_m dela vira cost_m aqui).
export const COORD_MAX_M=50000;
export const CUSTO_ARESTA_MAX_M=20000;
export const LARGURA_MAX_M=100;
// Tetos dos parametros do NPC (real vigente: speed 1,25-1,45 m/s,
// lane 0,35-0,48 m, replanCooldown 0,5 s, esperaReplanejar 8 s).
// Finito absurdo passava no gate de finitude: speed 1e308 cruzava
// a aresta inteira num tick (o teto de passo e speed*dt) e lane
// 1e308 nascia o NPC a 1e308 m da calcada, fora do mapa para
// sempre — o teto de passo so escala o avanco, nunca traz de
// volta. Cooldown/espera absurdos desligavam o replanejamento.
export const SPEED_NPC_MAX_M_S=10;
export const LANE_NPC_MAX_M=5;
export const REPLAN_COOLDOWN_MAX_S=60;
export const ESPERA_REPLANEJAR_MAX_S=300;
export const posicaoValida=p=>{
  const foto=fotoPosicao(p);
  return foto!==null&&foto.every(v=>Math.abs(v)<=COORD_MAX_M);
};

// Fotografia do grafo/aresta: so campos do contrato, uma leitura
// protegida por campo. Getter hostil/revogado em schema/no/aresta/
// control lancava o erro cru no gate SSOT (validarGrafoNPC) e na
// regra de travessia em vez de reprovar nomeado/fechar do_not_cross,
// e mutante validava um valor e o GrafoNPC roteava com outro
// (cost_m lido 4x). Ilegivel vale sentinela: reprova no nome do
// campo sem apagar o vizinho sao; id/kind Symbol nao lancam na
// interpolacao do erro (rotulo so ecoa primitivo seguro).
const rotuloGrafo=v=>['string','number','boolean'].includes(typeof v)
  ?String(v):'ilegivel';
const fotoCampos=(bruto,campos)=>{
  const foto={};
  for(const campo of campos){
    const valor=lerCampoGrafo(bruto,campo);
    if(valor!==undefined)foto[campo]=valor;
  }
  return foto;
};
const fotoControl=bruto=>{
  if(!bruto||typeof bruto!=='object')return bruto;
  return fotoCampos(bruto,['schema','control_type','signal_group',
    'npc_rule','vehicle_rule','location_verified','fidelity_claim',
    'approved']);
};
const fotoAresta=bruto=>{
  const foto=fotoCampos(bruto,['id','from','to','kind','access',
    'bidirectional','signal_group','crossing_time_min_s',
    'exige_trafego_livre','espera_observacao_s','width_m','cost_m',
    'marking','classification','control_rule','ped_phase_min_s',
    'width_status','curb_step_m','comprimento_m','approved',
    'crossing_id']);
  const control=lerCampoGrafo(bruto,'control');
  if(control!==undefined)foto.control=fotoControl(control);
  const conflitos=lerCampoGrafo(bruto,'conflict_lane_ids');
  if(conflitos!==undefined){
    let ehLista=false;
    try{ehLista=Array.isArray(conflitos);}catch{ehLista=false;}
    foto.conflict_lane_ids=ehLista?itensGrafo(conflitos):conflitos;
  }
  return foto;
};
const fotoNo=bruto=>{
  const foto=fotoCampos(bruto,['id','kind','access','approved','stop_id']);
  foto.position=fotoPosicao(lerCampoGrafo(bruto,'position'));
  return foto;
};
const fotoSpawn=bruto=>fotoCampos(bruto,['node_id','rate_per_min']);
const listaFotoGrafo=(valor,fotoItem)=>{
  let ehLista=false;
  try{ehLista=Array.isArray(valor);}catch{return ILEGIVEL_GRAFO;}
  if(!ehLista)return valor;
  const itens=itensGrafo(valor);
  return itens?itens.map(fotoItem):ILEGIVEL_GRAFO;
};
const fotoGrafo=bruto=>{
  const foto=fotoCampos(bruto,['schema','coordinate_space','approved',
    'status','source_schema','source_id','source_status']);
  foto.nodes=listaFotoGrafo(lerCampoGrafo(bruto,'nodes'),fotoNo);
  foto.edges=listaFotoGrafo(lerCampoGrafo(bruto,'edges'),fotoAresta);
  const spawns=lerCampoGrafo(bruto,'spawns');
  if(spawns!==undefined)foto.spawns=listaFotoGrafo(spawns,fotoSpawn);
  return foto;
};

// Vocabulario de kind da aresta pedestrian-runtime-v1 (uniao dos
// produtores: grafo real sidewalk/steps/access, rede autoral
// sidewalk/corner/crossing, calcada/slice sidewalk/crossing).
// Kind fora dele ('crossingg', 'road', null, 'crossing_unmarked'
// sem contrato) nao e travessia para regraControleTravessia e
// roteava como calcada — NPC atravessando a pista sem sinal nem
// brecha. Mesma familia ja fechada nas fontes autoral/calcada;
// aqui e o gate SSOT de todas.
// Congelados: vocabulario exportado mutavel envenenava o gate SSOT
// (push('road') fazia validarGrafoNPC aprovar e o GrafoNPC rotear
// NPC pela pista; remover 'crossing' quebrava travessia valida).
export const KINDS_ARESTA_NPC=Object.freeze(['sidewalk','steps','access','corner','crossing']);
// Vocabulario de access da aresta (gerador do grafo real,
// tools/world/build_pedestrian_graph.py: foot/access=no|private vira
// 'restricted', resto 'candidate'; 'blocked' e o bloqueio declarado
// das demais fontes). So candidate/ausente roteia: restricted e
// blocked ficam fora da rota — o runtime so excluía 'blocked', entao
// aresta foot=no/private roteava como calcada comum. Access fora do
// vocabulario ('no','private','blockedd') reprova nomeado no gate
// SSOT em vez de rotear por omissao. Predicado unico p/ todos os
// consumidores (GrafoNPC, componentes, spawn, fonte autoral).
export const ACCESS_ARESTA_NPC=Object.freeze(['candidate','blocked','restricted']);
export const accessBloqueiaRotaNPC=access=>
  access==='blocked'||access==='restricted';

// Componentes conexos sobre arestas ROTEAVEIS, fonte unica das fontes
// pedonais (real/costura e rede autoral tinham copias divergentes):
// mesma regua do validarGrafoNPC/spawn — id de no texto nao-vazio e
// unico (duplicado e ambiguo, nenhuma copia liga), kind/access no
// vocabulario, bidirectional booleano e travessia do_not_cross fora.
// Antes so blocked/do_not_cross eram excluidos: aresta kind 'road',
// access 'banana' ou bidirectional 'false' fundia componente que o
// GrafoNPC reprova inteiro (maior componente inflada no resumo/gate),
// e id numerico lancava no localeCompare do desempate em vez de
// degradar como o resto da fronteira malformada. bidirectional:false
// segue ligando como componente fraca (decisao declarada da costura:
// exigir ida-e-volta e gate humano, nao esta regua).
export function componentesPedonais(grafo){
  const adj=new Map(),duplicados=new Set();
  for(const n of itensGrafo(lerCampoGrafo(grafo,'nodes'))??[]){
    const id=lerCampoGrafo(n,'id');
    if(typeof id!=='string'||!id||duplicados.has(id))continue;
    if(adj.has(id)){adj.delete(id);duplicados.add(id);continue;}
    adj.set(id,[]);
  }
  for(const bruto of itensGrafo(lerCampoGrafo(grafo,'edges'))??[]){
    if(!bruto||typeof bruto!=='object')continue;
    // Fotografia dos campos que a regua le, uma vez cada: ilegivel
    // em access/bidirectional exclui a aresta (fail-closed, nao
    // vale o padrao candidate/ida-e-volta), vizinha sa segue.
    const e=fotoAresta(bruto);
    if(!adj.has(e.from)||!adj.has(e.to)||e.from===e.to)continue;
    if(!KINDS_ARESTA_NPC.includes(e.kind))continue;
    if(e.access===ILEGIVEL_GRAFO)continue;
    if(e.access!=null&&!ACCESS_ARESTA_NPC.includes(e.access))continue;
    if(accessBloqueiaRotaNPC(e.access))continue;
    if(e.bidirectional===ILEGIVEL_GRAFO)continue;
    if(e.bidirectional!=null&&typeof e.bidirectional!=='boolean')continue;
    if(regraControleTravessia(e).rule==='do_not_cross')continue;
    adj.get(e.from).push(e.to);
    if(e.bidirectional!==false)adj.get(e.to).push(e.from);
  }
  const visto=new Set(),componentes=[];
  for(const id of adj.keys()){
    if(visto.has(id))continue;
    const comp=[],fila=[id];visto.add(id);
    while(fila.length){
      const atual=fila.pop();comp.push(atual);
      for(const viz of adj.get(atual))if(!visto.has(viz)){visto.add(viz);fila.push(viz);}
    }
    componentes.push(comp.sort());
  }
  return componentes.sort((a,b)=>b.length-a.length||a[0].localeCompare(b[0]));
}

// Regra de controle da travessia, resolvida do dado. control presente
// manda e e validado por consistencia; sem control, so o legado
// sinalizado (signal_group declarado, ex. slice) ou o legado explicito
// exige_trafego_livre entram — signal_group=null sozinho NUNCA vira
// nao semaforizada por omissao: e do_not_cross (fail-closed).
export function regraControleTravessia(edgeBruto){
  const edge=fotoAresta(edgeBruto);
  if(edge.kind!=='crossing')return {rule:null,source:null,valido:true,motivo:null,
    control_type:null,signal_group:null,crossing_time_min_s:null};
  const tempo=Number.isFinite(edge.crossing_time_min_s)&&edge.crossing_time_min_s>0
    &&edge.crossing_time_min_s<=BRECHA_TRAVESSIA_MAX_S
    ?edge.crossing_time_min_s:null;
  // signal_group e string por contrato: 123/{} truthy virava
  // wait_signal_phase valido (legado) ou casava com o control, e o
  // NPC esperava um grupo que nenhuma fase emite — grafo aprovado
  // no validador, NPC preso no meio-fio em vez de fallback.
  if(edge.signal_group!=null&&(typeof edge.signal_group!=='string'
      ||!edge.signal_group))
    return {rule:'do_not_cross',source:edge.control?'control':'ausente',
      valido:false,motivo:'signal-group-invalido',control_type:null,
      signal_group:null,crossing_time_min_s:tempo};
  const c=edge.control;
  if(c){
    const base={source:'control',
      control_type:typeof c.control_type==='string'?c.control_type:null,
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
  // Legado explicito e estrito: exige_trafego_livre:'false' (string
  // truthy) e espera_observacao_s:'5' coagiam e abriam gap_acceptance
  // valido sem brecha declarada — NPC entrava na travessia so com o
  // corredor livre no instante, carro aproximando a 20 m ignorado.
  // Boolean true de verdade, ou espera numerica dentro do teto.
  if(edge.exige_trafego_livre===true||
     (Number.isFinite(edge.espera_observacao_s)&&edge.espera_observacao_s>0
      &&edge.espera_observacao_s<=ESPERA_OBSERVACAO_MAX_S))
    return {rule:'gap_acceptance',source:'legado-exige-trafego-livre',valido:true,motivo:null,
      control_type:null,signal_group:null,crossing_time_min_s:tempo};
  return {rule:'do_not_cross',source:'ausente',valido:false,motivo:'travessia-sem-control',
    control_type:null,signal_group:null,crossing_time_min_s:tempo};
}

export function validarGrafoNPC(grafoBruto){
  const grafo=fotoGrafo(grafoBruto);
  const erros=[],avisos=[];
  if(grafo.schema!=='boas/pedestrian-runtime-v1')erros.push('schema boas/pedestrian-runtime-v1 ausente');
  if(grafo.coordinate_space!=='X,Z,-Y')erros.push('coordinate_space deve ser X,Z,-Y');
  // Entrada nula/não-lista lançava TypeError aqui e derrubava quem
  // esperava {ok,erros} para cair no fallback declarado
  // (prepararFontePedonal); validarRedeCalcada já reprovava nomeado.
  if(!Array.isArray(grafo.nodes))erros.push('nodes não é lista');
  if(!Array.isArray(grafo.edges))erros.push('edges não é lista');
  if(grafo.spawns!=null&&!Array.isArray(grafo.spawns))erros.push('spawns não é lista');
  // Id e string por contrato (localeCompare/hashEstavel rio abaixo):
  // id numerico/booleano passava aqui e componentesPedonais lancava
  // TypeError em vez de prepararFontePedonal cair no fallback.
  const idValido=id=>typeof id==='string'&&id.length>0;
  const nodes=new Map();
  for(const n of Array.isArray(grafo.nodes)?grafo.nodes:[]){
    if(!idValido(n.id)||nodes.has(n.id))erros.push(`nó inválido/duplicado: ${rotuloGrafo(n.id)}`);
    if(!posicaoValida(n.position))erros.push(`posição inválida: ${rotuloGrafo(n.id)}`);
    if(idValido(n.id))nodes.set(n.id,n);
  }
  if(nodes.size<2)erros.push('grafo precisa de ao menos 2 nós');
  const ids=new Set();
  for(const e of Array.isArray(grafo.edges)?grafo.edges:[]){
    if(!idValido(e.id)||ids.has(e.id))erros.push(`aresta inválida/duplicada: ${rotuloGrafo(e.id)}`);
    if(idValido(e.id))ids.add(e.id);
    if(!e)continue;
    if(!nodes.has(e.from)||!nodes.has(e.to))erros.push(`aresta sem nó: ${rotuloGrafo(e.id)}`);
    if(e.from===e.to)erros.push(`aresta laço: ${rotuloGrafo(e.id)}`);
    if(!KINDS_ARESTA_NPC.includes(e.kind))erros.push(`kind inválido: ${rotuloGrafo(e.id)}:${rotuloGrafo(e.kind)}`);
    if(e.access!=null&&!ACCESS_ARESTA_NPC.includes(e.access))
      erros.push(`access inválido: ${rotuloGrafo(e.id)}:${rotuloGrafo(e.access)}`);
    else if(accessBloqueiaRotaNPC(e.access))
      avisos.push(`aresta ${e.access} fora da rota: ${rotuloGrafo(e.id)}`);
    // bidirectional e booleano por contrato: 'false'/0/null nao sao
    // false, entao o GrafoNPC (bidirectional!==false) roteava a
    // aresta de mao unica declarada nos dois sentidos.
    if(e.bidirectional!=null&&typeof e.bidirectional!=='boolean')
      erros.push(`bidirectional inválido: ${rotuloGrafo(e.id)}:${rotuloGrafo(e.bidirectional)}`);
    if(e.kind==='crossing'){
      const regra=regraControleTravessia(e);
      if(!regra.valido)erros.push(`travessia com control invalido (${regra.motivo}): ${rotuloGrafo(e.id)}`);
      else if(regra.rule==='do_not_cross')avisos.push(`travessia do_not_cross fora da rota: ${rotuloGrafo(e.id)}`);
    }
    // >0 sozinho aceitava Infinity (1e999 no JSON) e string/boolean
    // coagidos; a fonte da calçada já exigia finito no mesmo campo.
    if(e.width_m!=null&&!(Number.isFinite(e.width_m)&&e.width_m>0
        &&e.width_m<=LARGURA_MAX_M))
      erros.push(`largura inválida: ${rotuloGrafo(e.id)}`);
    // cost_m negativo/NaN passava na validação e o Dijkstra devolvia
    // rota null (NPC nascia sem rota) sem nomear o dado quebrado.
    if(e.cost_m!=null&&!(Number.isFinite(e.cost_m)&&e.cost_m>=0
        &&e.cost_m<=CUSTO_ARESTA_MAX_M))
      erros.push(`custo inválido: ${rotuloGrafo(e.id)}`);
    // cost_m dentro da faixa mas mentiroso contra a geometria
    // passava: 0,01 numa aresta de 1 km virava atalho do Dijkstra
    // (NPC anda 1 km com custo declarado de centímetros, limite de
    // spawn/pares medido no custo falso) e 20000 numa de 10 m fazia
    // par curto declarar rota longa. cost_m nasce da geometria nos
    // produtores (real = dist3 exata; calçada = distXZ, diff real
    // máxima 0,35 m; autoral = dist3 x (1+inclinação<=1) + penalidade
    // de travessia/meio-fio <=10 m): banda [dist-folga, 2*dist+10+1],
    // folga max(1 m, 20%) como nas redes viária/calçada. Aresta fora
    // da rota (blocked/restricted/do_not_cross) não roteia: custo dela não mente
    // rota nenhuma e fica fora da banda.
    else if(e.cost_m!=null&&!accessBloqueiaRotaNPC(e.access)
        &&regraControleTravessia(e).rule!=='do_not_cross'
        &&posicaoValida(nodes.get(e.from)?.position)
        &&posicaoValida(nodes.get(e.to)?.position)){
      const geometrica=dist3(nodes.get(e.from).position,
        nodes.get(e.to).position);
      if(e.cost_m<geometrica-Math.max(1,geometrica*0.2)
          ||e.cost_m>2*geometrica+11)
        erros.push(`custo incoerente com a geometria: ${rotuloGrafo(e.id)} cost_m=${e.cost_m} distancia=${Math.round(geometrica*100)/100}`);
    }
    // espera_observacao_s NaN/negativa passava (a fonte autoral não
    // validava como a da calçada) e a comparação espera<exigido era
    // sempre falsa: o NPC entrava na travessia gap_acceptance sem
    // observar. SSOT aqui reprova para todas as fontes.
    if(e.espera_observacao_s!=null&&
       !(Number.isFinite(e.espera_observacao_s)&&e.espera_observacao_s>=0
         &&e.espera_observacao_s<=ESPERA_OBSERVACAO_MAX_S))
      erros.push(`espera_observacao_s inválida: ${rotuloGrafo(e.id)}`);
    // Brecha absurda idem: crossing_time_min_s gigante passava e
    // nenhum carro a qualquer distancia satisfazia a brecha.
    if(e.crossing_time_min_s!=null&&
       !(Number.isFinite(e.crossing_time_min_s)&&e.crossing_time_min_s>=0
         &&e.crossing_time_min_s<=BRECHA_TRAVESSIA_MAX_S))
      erros.push(`crossing_time_min_s inválido: ${rotuloGrafo(e.id)}`);
  }
  for(const s of Array.isArray(grafo.spawns)?grafo.spawns:[])
    if(!nodes.has(s.node_id))erros.push(`spawn sem nó: ${rotuloGrafo(s.node_id)}`);
  return {ok:erros.length===0,erros,avisos,nodes:nodes.size,edges:ids.size};
}

// Heap binário (dist, nodeId): desempate determinístico independente da
// ordem de inserção/JSON. A varredura linear antiga era O(V²) — ok no
// grafo real (459 nós), 77–385 ms numa rota longa da rede autoral
// (10.672 nós, medido na revisão prep-12). Mesma semântica de rota:
// bloqueios, penalidades, parada ao fechar o destino, null sem rota.
class HeapDijkstra{
  constructor(){this.itens=[];}
  get size(){return this.itens.length;}
  _antes(a,b){return a.dist<b.dist||(a.dist===b.dist&&a.id<b.id);}
  push(id,dist){
    const itens=this.itens;itens.push({id,dist});
    let i=itens.length-1;
    while(i>0){const pai=(i-1)>>1;if(!this._antes(itens[i],itens[pai]))break;
      [itens[i],itens[pai]]=[itens[pai],itens[i]];i=pai;}
  }
  pop(){
    const itens=this.itens,topo=itens[0],ultimo=itens.pop();
    if(itens.length){
      itens[0]=ultimo;let i=0;
      for(;;){const e=2*i+1,d=e+1;let menor=i;
        if(e<itens.length&&this._antes(itens[e],itens[menor]))menor=e;
        if(d<itens.length&&this._antes(itens[d],itens[menor]))menor=d;
        if(menor===i)break;
        [itens[i],itens[menor]]=[itens[menor],itens[i]];i=menor;}
    }
    return topo;
  }
}

export class GrafoNPC{
  constructor(grafoBruto){
    // Mesma fotografia validada e roteada: mutante nao valida um
    // cost_m/posicao e constroi a adjacencia com outro.
    const grafo=fotoGrafo(grafoBruto);
    const v=validarGrafoNPC(grafo);
    if(!v.ok)throw new Error(v.erros.join('; '));
    this.grafo=grafo;this.nodes=new Map(grafo.nodes.map(n=>[n.id,n]));this.adj=new Map([...this.nodes.keys()].map(id=>[id,[]]));
    for(const e of grafo.edges){
      if(accessBloqueiaRotaNPC(e.access)||regraControleTravessia(e).rule==='do_not_cross')continue;
      const custo=e.cost_m??dist3(this.nodes.get(e.from).position,this.nodes.get(e.to).position);
      const item={edge:e,custo};
      this.adj.get(e.from).push({...item,to:e.to});
      if(e.bidirectional!==false)this.adj.get(e.to).push({...item,to:e.from});
    }
  }
  // Dijkstra de fonte única com heap. destino!=null para ao fechar o
  // destino; limiteM corta a expansão (spawn local não varre a cidade).
  _dijkstra(origem,opcoes={}){
    const {destino=null,bloqueadas=null,penalidades=null,limiteM=null}=opcoes??{};
    const fora=bloqueadas instanceof Set?bloqueadas:new Set(bloqueadas??[]);
    // Opcao fora do dominio envenenava o Dijkstra: penalidade NaN
    // anulava a rota, negativa gerava custo/distancia negativos e
    // limiteM NaN esvaziava distancias(). Penalidade invalida nao
    // conta (sem coercao); limite invalido corta na origem
    // (fail-closed local), Infinity e "sem corte" explicito.
    const limite=limiteM==null||limiteM===Infinity?null
      :(Number.isFinite(limiteM)&&limiteM>=0?limiteM:0);
    const dist=new Map([[origem,0]]),prev=new Map(),fechados=new Set();
    const heap=new HeapDijkstra();heap.push(origem,0);
    while(heap.size){
      const {id:atual,dist:melhor}=heap.pop();
      if(fechados.has(atual)||melhor>(dist.get(atual)??Infinity))continue;
      if(limite!=null&&melhor>limite)break;
      fechados.add(atual);
      if(atual===destino)break;
      for(const {edge,to,custo} of this.adj.get(atual)){
        if(fora.has(edge.id))continue;
        const pen=penalidades?.get?.(edge.id);
        const nd=melhor+custo+(Number.isFinite(pen)&&pen>0?pen:0);
        if(nd<(dist.get(to)??Infinity)){dist.set(to,nd);prev.set(to,{from:atual,edge});heap.push(to,nd);}
      }
    }
    return {dist,prev,limite};
  }
  rota(origem,destino,opcoes={}){
    const {bloqueadas=null,penalidades=null}=opcoes??{};
    if(!this.nodes.has(origem)||!this.nodes.has(destino))return null;
    const {dist,prev}=this._dijkstra(origem,{destino,bloqueadas,penalidades});
    if(!dist.has(destino))return null;
    const nodes=[destino],edges=[];let cur=destino;
    while(cur!==origem){const p=prev.get(cur);if(!p)return null;edges.unshift(p.edge);cur=p.from;nodes.unshift(cur);}
    return {nodes,edges,cost_m:dist.get(destino)};
  }
  // Distâncias (custo) de uma origem a todos os nós alcançáveis, com
  // corte opcional. Quem escolhe destino de spawn usa isto uma vez por
  // origem — nunca rota() em laço sobre candidatos.
  distancias(origem,opcoes={}){
    const {bloqueadas=null,penalidades=null,limiteM=null}=opcoes??{};
    if(!this.nodes.has(origem))return new Map();
    const {dist,limite}=this._dijkstra(origem,{bloqueadas,penalidades,limiteM});
    if(limite==null)return dist;
    // Tentativas alem do corte nao entram no resultado.
    return new Map([...dist].filter(([,d])=>d<=limite));
  }
}

// Bloqueios dinâmicos compartilhados (obra, alagamento, evento, interdição).
// Tempo em segundos de simulação, o mesmo relógio que o NPC acumula no update.
// Régua única do relógio: finito >= 0, sem coerção ('5'/true não são
// segundos de simulação). Fora dela, ninguém expira nem declara
// inativo — ativo() e idsAtivos() concordam sempre (fail-closed).
const relogioBloqueioValido=agora=>Number.isFinite(agora)&&agora>=0;
export class RegistroBloqueios{
  constructor(){this.itens=new Map();this.versao=0;}
  bloquear(edgeId,opcoes={}){
    const {agora=0,duracao=null,motivo='fechada',imediato=false}=opcoes??{};
    // duracao/agora NaN gravava ate=NaN: ativo() dizia false
    // (agora<NaN e falso), mas limparExpirados nunca expirava
    // (agora>=NaN tambem e falso) e idsAtivos() — o que o NPC
    // consome — bloqueava a aresta para sempre, inclusive
    // derrubando a construcao do NPC com "sem rota". Infinito e
    // negativo tinham o mesmo destino por outra via (ate=Infinity
    // permanente sem declarar, ate no passado nascendo expirado).
    // Fora do dominio recusa nomeado, sem gravar nada; bloqueio
    // permanente e duracao=null, declarado.
    if(typeof edgeId!=='string'||!edgeId)
      throw new Error('bloqueio-invalido:edgeId:'+edgeId);
    if(!relogioBloqueioValido(agora))
      throw new Error('bloqueio-invalido:agora:'+agora);
    if(duracao!=null&&!(Number.isFinite(duracao)&&duracao>=0
        &&Number.isFinite(agora+duracao)))
      throw new Error('bloqueio-invalido:duracao:'+duracao);
    this.itens.set(edgeId,{edgeId,motivo,imediato:imediato===true,
      desde:agora,ate:duracao==null?null:agora+duracao});
    this.versao++;return {...this.itens.get(edgeId)};
  }
  desbloquear(edgeId){if(this.itens.delete(edgeId))this.versao++;}
  limparExpirados(agora){
    // Relogio invalido nao expira nada (fail-closed: mantem o
    // bloqueio) nem finge limpeza.
    if(!relogioBloqueioValido(agora))return false;
    let mudou=false;
    for(const [id,b] of this.itens)if(b.ate!=null&&agora>=b.ate){this.itens.delete(id);mudou=true;}
    if(mudou)this.versao++;
    return mudou;
  }
  ativo(edgeId,agora=0){
    const b=this.itens.get(edgeId);
    // Relógio inválido (NaN/Infinity/negativo/'5') dizia inativo
    // (agora<ate falso ou coagido) enquanto idsAtivos() — o que o
    // NPC consome — mantinha o bloqueio: quem consultava ativo()
    // via a aresta livre e o NPC seguia sem rota por ela. Sem
    // relógio provado, bloqueio presente segue ativo, como em
    // limparExpirados (fail-closed, mesma régua).
    if(!b)return false;
    if(!relogioBloqueioValido(agora))return true;
    return b.ate==null||agora<b.ate;
  }
  // Copia: devolver o item vivo deixava o chamador mutar ate=NaN e
  // reintroduzir o bloqueio eterno por fora da validacao.
  info(edgeId){const b=this.itens.get(edgeId);return b?{...b}:null;}
  idsAtivos(agora=0){this.limparExpirados(agora);return new Set(this.itens.keys());}
}

// Travessia candidata sem sinal: livre = nenhum carro em movimento no
// corredor da faixa (<4,5 m do segmento) nem aproximando rápido
// (<12 m e >4 m/s). Carro parado conta como cedendo, senão o carro que
// freia pelo pedestre e o pedestre que espera o carro travam um no outro.
const velocidadeCarroValida=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
// Leitura protegida do carro, uma vez por campo: getter hostil em
// p/position/speed lancava no update do NPC em vez de bloquear a
// travessia como dado nao provado.
const lerCarro=car=>{
  try{return {pos:car?.p??car?.position,speed:car?.speed};}
  catch{return null;}
};
export function travessiaLivreDeCarros(from,to,cars=[]){
  if(!posicaoValida(from)||!posicaoValida(to))return false;
  // Lista ausente (null/undefined) e sem carros declarado; nao-lista
  // (objeto/string/numero) lancava no for-of ou iterava caractere a
  // caractere como carro sem posicao — sem provar a lista, bloqueia.
  if(cars==null)cars=[];
  if(!Array.isArray(cars))return false;
  const dx=to[0]-from[0],dz=to[2]-from[2],len2=dx*dx+dz*dz;
  // Por indice: buraco esparso e item ausente, nao carro provado longe.
  for(let i=0;i<cars.length;i++){
    const lido=lerCarro(cars[i]);
    // Posicao fora do dominio era ignorada (continue): carro sem p,
    // p NaN/esparsa ou item null sumia da conta e o NPC entrava na
    // faixa — irmao da speed desconhecida abaixo. Sem provar longe
    // nem parado, bloqueia.
    if(!lido||!posicaoValida(lido.pos))return false;
    const pos=lido.pos,speed=lido.speed;
    const u=len2>0?Math.max(0,Math.min(1,((pos[0]-from[0])*dx+(pos[2]-from[2])*dz)/len2)):0;
    const d=Math.hypot(pos[0]-(from[0]+dx*u),pos[2]-(from[2]+dz*u));
    // Speed fora do dominio (NaN/negativa/string/ausente) caia nas
    // comparacoes como carro parado cedendo: NPC entrava na faixa
    // com carro de velocidade desconhecida no corredor. Sem provar
    // parado, bloqueia no raio de aproximacao rapida.
    if(!velocidadeCarroValida(speed)){if(d<12)return false;continue;}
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
export function brechaAceitavelTravessia(from,to,cars=[],opcoes={}){
  const {tempoMinimoS=null}=opcoes??{};
  if(!travessiaLivreDeCarros(from,to,cars))return false;
  if(!(tempoMinimoS>0))return true;
  const dx=to[0]-from[0],dz=to[2]-from[2],len2=dx*dx+dz*dz;
  // Mesma regua da travessia livre (que ja barrou lista/item
  // malformados): getter mutante/hostil entre as duas leituras nao
  // reabre a brecha nem lanca.
  const lista=Array.isArray(cars)?cars:[];
  for(let i=0;i<lista.length;i++){
    const car=lista[i],lido=lerCarro(car);
    if(!lido||!posicaoValida(lido.pos))return false;
    const pos=lido.pos;
    const speed=lido.speed,speedValida=velocidadeCarroValida(speed);
    if(speedValida&&speed<=.5)continue; // parado provado cede
    const u0=len2>0?Math.max(0,Math.min(1,((pos[0]-from[0])*dx+(pos[2]-from[2])*dz)/len2)):0;
    const dSeg=Math.hypot(pos[0]-(from[0]+dx*u0),pos[2]-(from[2]+dz*u0));
    let bruto=null;
    try{bruto=car.heading??car.direction??car.velocity;}catch{bruto=null;}
    // Normalizar pelo maior componente antes do hypot: heading
    // diagonal finito absurdo ([1.7e308,0,1.7e308], aceito pelo
    // registro do veiculo do jogador) transbordava o hypot p/
    // Infinity e hx/hz colapsavam p/ [0,0] — o raio nao cruzava o
    // corredor, o carro rapido era ignorado e a brecha abria.
    const bx=Array.isArray(bruto)?bruto[0]:null;
    const bz=Array.isArray(bruto)?bruto[2]:null;
    const escala=Number.isFinite(bx)&&Number.isFinite(bz)
      ?Math.max(Math.abs(bx),Math.abs(bz)):0;
    const sx=escala>0?bx/escala:0,sz=escala>0?bz/escala:0;
    const hl=escala*Math.hypot(sx,sz);
    if(!(hl>.0001)){
      if(dSeg<(speedValida?Math.min(30,speed*tempoMinimoS):30))return false;
      continue;
    }
    const norma=Math.hypot(sx,sz),hx=sx/norma,hz=sz/norma;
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
    // Rumo cruza o corredor mas a velocidade e desconhecida: ETA
    // improvável, brecha nao abre (antes NaN/negativa virava parado).
    if(!speedValida)return false;
    if(s/speed<tempoMinimoS)return false;
  }
  return true;
}

export class NPCGrafo{
  constructor(grafo,opcoes={}){
    const {id=0,origem,destino,speed=1.35,groundY=null,bloqueios=null,replanCooldown=.5,esperaReplanejar=8,lane=0}=opcoes??{};
    // Parametro fora do dominio envenenava a posicao em silencio:
    // speed/lane NaN ou Infinity geravam p NaN/Infinity permanente,
    // speed negativa andava para frente pelo teto de passo negativo
    // e groundY nao-funcao lancava opaco no primeiro update. Recusa
    // nomeada na construcao, mesmo padrao da RotinaNPC.
    if(!(Number.isFinite(speed)&&speed>0&&speed<=SPEED_NPC_MAX_M_S))
      throw new Error('npc-grafo-invalido:speed:'+speed);
    if(!(Number.isFinite(lane)&&Math.abs(lane)<=LANE_NPC_MAX_M))
      throw new Error('npc-grafo-invalido:lane:'+lane);
    if(!(Number.isFinite(replanCooldown)&&replanCooldown>=0
        &&replanCooldown<=REPLAN_COOLDOWN_MAX_S))
      throw new Error('npc-grafo-invalido:replanCooldown:'+replanCooldown);
    if(!(Number.isFinite(esperaReplanejar)&&esperaReplanejar>=0
        &&esperaReplanejar<=ESPERA_REPLANEJAR_MAX_S))
      throw new Error('npc-grafo-invalido:esperaReplanejar:'+esperaReplanejar);
    if(groundY!=null&&typeof groundY!=='function')
      throw new Error('npc-grafo-invalido:groundY');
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
  // Y amostrado fora do dominio de coordenada do grafo (1e308 de
  // malha quebrada) entrava direto na posicao: NPC sumia do mapa
  // no eixo vertical. Mesma regua do amostrador autoral
  // (criarGroundYNPC): fora do teto = sem cobertura, mantem o Y
  // interpolado entre nos.
  _aplicarGroundY(){
    if(!this.groundY)return;
    const y=this.groundY(this.p);
    if(Number.isFinite(y)&&Math.abs(y)<=COORD_MAX_M)this.p[1]=y;
  }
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
  replanejar(deNodeId,opcoes={}){
    const {forcar=false}=opcoes??{};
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
  update(dt,opcoes={}){
    const {signalGreen=()=>true,others=[],player=null,cars=[]}=opcoes??{};
    this.waiting=false;
    // dt NaN passava no dt<=0 e envenenava clock/posicao para sempre;
    // dt gigante teleportava o NPC ate o fim da aresta num passo so.
    // Invalido nao anda; valido capa em 0,25 s, teto dos nucleos irmaos.
    if(this.done||!(typeof dt==='number'&&Number.isFinite(dt)&&dt>0))
      return this.snapshot();
    dt=Math.min(dt,.25);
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
      this._aplicarGroundY();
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
    this._aplicarGroundY();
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
  const pontos=config?.crossing?.points;
  if(!Array.isArray(pontos)||pontos.length!==2||
     !posicaoValida(pontos[0])||!posicaoValida(pontos[1]))
    throw new Error('config.crossing.points inválido: esperado [pontoA,pontoB] dentro do teto de coordenada');
  const [a,b]=pontos;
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
