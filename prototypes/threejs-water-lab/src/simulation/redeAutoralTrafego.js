// Tráfego OD sobre a rede autoral (nº 11): adaptador puro, sem
// renderizador e sem fetch — mesmo espírito de roadNetwork.js (que segue
// dono da rede do slice e do fallback; este módulo é irmão, não substitui).
//
// A viagem é uma sequência de faixas + conectores do `road_network`
// (role traffic) do global.json candidato, planejada por caminho mínimo
// no grafo dirigido de faixas e montada como rota aberta no formato que
// UrbanSimulation já consome. Endpoints vivem só na maior componente
// fortemente conexa (SCC): fora dela há stubs sem saída e o carro
// nasceria em `sem-destino` — faixas fora da SCC não recebem tráfego
// nesta tarefa, declarado no resumo (dívida do dado, não teleporte).
//
// Fail-closed: candidata promovida sem gate (approved!==false), role
// errado, id duplicado, conector órfão, ponto não finito ou velocidade
// inválida ⇒ {erro} nomeando o problema; quem chama cai para o fallback
// declarado. Nenhum semáforo novo é inventado: grupo só por geometria
// declarada junto à linha de parada do slice (Chile×Vassouras).
import {travessiasDeCedencia} from './urban.js';

export const VEL_CONVERSAO_M_S=3.5; // teto em conector (conversão a 18 km/h lê errado)
export const COMPRIMENTO_MIN_VIAGEM_M=300;
// Teto declarado: sem ele o destino uniforme na SCC gera viagens de
// até ~2 km (medido) e a cidade vira travessia, não tráfego local.
export const COMPRIMENTO_MAX_VIAGEM_M=900;
const DIST_MIN_SPAWN_M=40;
const MARGEM_DESTINO_M=6; // destino para antes da boca do junction
// Tetos de sanidade do dado (real vigente: coordenada ≤621 m, faixa
// ≤446 m, speed ≤5 m/s, width ≤14,3 m — folga de ordens de magnitude).
// Sem eles, ponto 1e308/speed 1e308 passavam no gate: viagem nascia
// com length_m Infinity e trecho com velocidade-alvo 1e308 m/s.
const COORD_MAX_M=50000; // mesmo teto de coastline/correntes/cidade/Route
const COMPRIMENTO_MAX_TRECHO_M=20000;
const SPEED_MAX_M_S=40;
const WIDTH_MAX_M=100;

const distXZ=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const dist3=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const round=(n,casas=1)=>+n.toFixed(casas);
// Por indice, nao p.every: every pula buraco esparso e ponto [x,,z]
// aprovava — rota saia com y NaN (mesma regua do npcGrafo). Leitura
// protegida: ponto revogado/hostil vale invalido, sem lancar.
const finite3=p=>{
  let ehLista=false;
  try{ehLista=Array.isArray(p);}catch{return false;}
  return ehLista&&lerRede(p,'length')===3
    &&[0,1,2].every(i=>Number.isFinite(lerRede(p,i)));
};
const pontoValido=p=>finite3(p)
  &&[0,1,2].every(i=>Math.abs(lerRede(p,i))<=COORD_MAX_M);
// Opcoes lidas campo a campo, uma unica vez e protegidas (mesma
// regua de campoPedonal/campoCalcada nos preparadores irmaos):
// getter hostil derrubava a decisao inteira com o erro cru,
// apagando o campo sao ao lado; ilegivel vale o padrao declarado
// dele, explicito invalido segue reprovando nomeado rio abaixo.
const campoTrafego=(opcoes,chave,padrao)=>{
  try{const valor=opcoes?.[chave];return valor===undefined?padrao:valor;}
  catch{return padrao;}
};
// Fronteira do doc na mesma regua: getter hostil/revogado em
// approved/road_network/lanes/faixa/conector lancava o erro cru em
// vez do {erro} fail-closed — e a fiacao nao captura excecao daqui,
// entao o boot caia em vez de cair no fallback declarado. Campo
// ilegivel vale ausente (reprova nomeado rio abaixo); o fotografado
// campo a campo, uma unica vez, e o valor conferido/usado (getter
// mutante validava speed/pontos saos e o spread publicava outros).
const ILEGIVEL_REDE=Symbol('ilegivel-rede');
const lerRede=(obj,campo)=>{
  try{return obj?.[campo];}catch{return ILEGIVEL_REDE;}
};
// Teto de contagem das listas do doc (real vigente: 425 faixas,
// 647 conectores, pontos por faixa dezenas — folga de ordens de
// magnitude p/ cidade maior em qualquer tier; GTX 750 e piso, nao
// teto). Lista esparsa gigante fotografava buraco por segundos e
// densa gigante idem na polilinha: acima do teto reprova inteira
// nomeada, nunca trunca fingindo cobertura da rede.
const ITENS_REDE_MAX=1_000_000;
const itensRede=v=>{
  let ehLista=false;
  try{ehLista=Array.isArray(v);}catch{return null;}
  if(!ehLista)return null;
  const tamanho=lerRede(v,'length');
  if(!Number.isSafeInteger(tamanho)||tamanho<0||tamanho>ITENS_REDE_MAX)
    return null;
  const itens=[];
  for(let i=0;i<tamanho;i++){
    const item=lerRede(v,i);
    itens.push(item===ILEGIVEL_REDE?undefined:item);
  }
  return itens;
};
// Eco de diagnostico so primitivo seguro com teto: approved
// BigInt/circular lancava no JSON.stringify, role Symbol no
// template e texto gigante inchava o erro/resumo serializado.
const rotuloRede=v=>(typeof v==='string'||typeof v==='number'
  ||typeof v==='boolean')?String(v).slice(0,160):'ilegivel';
// Debt fotografado saneado p/ o resumo (snapshot/configEfetiva
// serializaveis): cru por referencia, mutar o doc adulterava o
// resumo publicado (e vice-versa), circular/hostil quebrava o
// JSON.stringify do snapshot e texto gigante ecoava inteiro.
// So primitivo JSON sao entra (texto no teto de eco de 160);
// ramo circular/revogado/acima dos tetos vale null declarado,
// chave ilegivel vale ausente e o sao ao lado fica — nunca
// truncar lista/objeto fingindo a divida inteira. Tetos de
// sanidade do dado (real vigente: 3 chaves, lista de 39 larguras
// — folga p/ cidade maior em qualquer tier; GTX 750 e piso).
const DEBT_PROFUNDIDADE_MAX=6,DEBT_CHAVES_MAX=64,
  DEBT_ITENS_MAX=1000,DEBT_NOS_MAX=4096;
const fotoDebt=(valor,profundidade=0,ancestrais=new Set(),orcamento={nos:0})=>{
  if(typeof valor==='string')return valor.slice(0,160);
  if(typeof valor==='boolean'||valor===null)return valor;
  if(typeof valor==='number')
    return Number.isFinite(valor)?valor:ILEGIVEL_REDE;
  if(!valor||typeof valor!=='object'||profundidade>DEBT_PROFUNDIDADE_MAX
     ||ancestrais.has(valor)||++orcamento.nos>DEBT_NOS_MAX)
    return valor&&typeof valor==='object'?null:ILEGIVEL_REDE;
  ancestrais.add(valor);
  try{
    let ehLista=false;
    try{ehLista=Array.isArray(valor);}catch{return null;}
    if(ehLista){
      const tamanho=lerRede(valor,'length');
      if(!Number.isSafeInteger(tamanho)||tamanho<0
         ||tamanho>DEBT_ITENS_MAX)return null;
      const foto=[];
      for(let i=0;i<tamanho;i++){
        const item=lerRede(valor,i);
        const fotoItem=item===ILEGIVEL_REDE?ILEGIVEL_REDE
          :fotoDebt(item,profundidade+1,ancestrais,orcamento);
        foto.push(fotoItem===ILEGIVEL_REDE?null:fotoItem);
      }
      return foto;
    }
    let chaves;
    try{chaves=Object.keys(valor);}catch{return null;}
    if(chaves.length>DEBT_CHAVES_MAX)return null;
    const foto={};
    for(const chave of chaves){
      if(chave.length>160)continue;
      const bruto=lerRede(valor,chave);
      if(bruto===ILEGIVEL_REDE)continue;
      const fotoValor=fotoDebt(bruto,profundidade+1,ancestrais,orcamento);
      if(fotoValor===ILEGIVEL_REDE)continue;
      Object.defineProperty(foto,chave,{value:fotoValor,
        enumerable:true,writable:true,configurable:true});
    }
    return foto;
  }finally{ancestrais.delete(valor);}
};
// Pontos fotografados indice a indice: ponto revogado/hostil vale
// invalido nomeado, sem reler o dado cru na polilinha.
const fotoPontosRede=points=>{
  const lista=itensRede(points);
  if(!lista||lista.length<2)return null;
  const foto=[];
  for(const p of lista){
    let ehLista=false;
    try{ehLista=Array.isArray(p);}catch{return null;}
    if(!ehLista||lerRede(p,'length')!==3)return null;
    const ponto=[lerRede(p,0),lerRede(p,1),lerRede(p,2)];
    if(!pontoValido(ponto))return null;
    foto.push(ponto);
  }
  return foto;
};
const fotoPontoRede=p=>fotoPontosRede([p,p])?.[0]??null;
// Mesmo hash determinístico de escolherDestinoIa (roadNetwork.js).
function hashSeed(seed){
  let h=(seed>>>0)||1;
  h=(h*2654435761)>>>0;h^=h>>15;h=(h*2246822519)>>>0;h^=h>>13;
  return h>>>0;
}
function polilinha(points){
  const cum=[0];
  for(let i=1;i<points.length;i++)cum.push(cum[i-1]+distXZ(points[i-1],points[i]));
  return {points,cum,length:cum.at(-1)};
}
function pontoEm(linha,s){
  const {points,cum}=linha;
  const alvo=Math.max(0,Math.min(linha.length,s));
  let lo=0,hi=points.length-1;
  while(hi-lo>1){const mid=(hi+lo)>>1;if(cum[mid]<alvo)lo=mid;else hi=mid;}
  const t=(alvo-cum[lo])/Math.max(1e-9,cum[hi]-cum[lo]);
  return [0,1,2].map(k=>points[lo][k]+(points[hi][k]-points[lo][k])*t);
}
// Recorta a polilinha entre s0 e s1 (corte depart/join do lab, promovido
// para o adaptador puro): extremos interpolados + vértices interiores.
function cortar(linha,s0,s1){
  const a=Math.max(0,Math.min(linha.length,s0));
  const b=Math.max(a,Math.min(linha.length,s1));
  const out=[pontoEm(linha,a)];
  for(let i=0;i<linha.points.length;i++)
    if(linha.cum[i]>a+1e-6&&linha.cum[i]<b-1e-6)out.push(linha.points[i].slice());
  out.push(pontoEm(linha,b));
  return out;
}

// SCC por Kosaraju iterativo (425 faixas; recursão não é necessária).
function componentesFortes(ids,saidas,entradas){
  const visto=new Set(),ordem=[];
  for(const inicio of ids){
    if(visto.has(inicio))continue;
    const pilha=[[inicio,0]];visto.add(inicio);
    while(pilha.length){
      const topo=pilha.at(-1),vizinhos=saidas.get(topo[0])??[];
      if(topo[1]<vizinhos.length){
        const prox=vizinhos[topo[1]++].to_lane;
        if(!visto.has(prox)){visto.add(prox);pilha.push([prox,0]);}
      }else{ordem.push(topo[0]);pilha.pop();}
    }
  }
  const compDe=new Map(),componentes=[];
  for(let i=ordem.length-1;i>=0;i--){
    const inicio=ordem[i];
    if(compDe.has(inicio))continue;
    const comp=[],pilha=[inicio];compDe.set(inicio,componentes.length);
    while(pilha.length){
      const u=pilha.pop();comp.push(u);
      for(const c of entradas.get(u)??[])
        if(!compDe.has(c.from_lane)){compDe.set(c.from_lane,componentes.length);pilha.push(c.from_lane);}
    }
    componentes.push(comp);
  }
  return componentes.sort((a,b)=>b.length-a.length);
}

export function prepararRedeAutoralTrafego(doc,opcoes={}){
  const larguraCarroM=campoTrafego(opcoes,'larguraCarroM',null);
  const erro=mensagem=>({erro:mensagem});
  if(!doc||typeof doc!=='object')return erro('doc autoral ausente');
  const approved=lerRede(doc,'approved');
  if(approved!==false)
    return erro(`candidata sem approved=false (approved=${rotuloRede(approved??null)}): tráfego autoral não entra em silêncio`);
  // >0 sozinho aceitava Infinity/string/boolean coagidos (1e999 no
  // JSON): largura infinita marcava toda faixa estreita e speed
  // infinita virava velocidade-alvo infinita no trecho da rota.
  if(larguraCarroM!==null&&!(Number.isFinite(larguraCarroM)&&larguraCarroM>0))
    return erro(`larguraCarroM inválida: ${rotuloRede(larguraCarroM)}`);
  const rn=lerRede(doc,'road_network');
  const role=rn&&typeof rn==='object'?lerRede(rn,'role'):undefined;
  if(role!=='traffic')
    return erro(`road_network ausente ou role inesperado: ${role==null?'ausente':rotuloRede(role)}`);
  const lanesBrutas=itensRede(lerRede(rn,'lanes'));
  if(!lanesBrutas||!lanesBrutas.length)return erro('road_network sem faixas');
  const conectoresBrutos=itensRede(lerRede(rn,'connectors'));
  if(!conectoresBrutos)return erro('road_network sem conectores');
  const lanes=new Map();
  for(const bruta of lanesBrutas){
    // Faixa fotografada campo a campo: o registro guarda so o
    // contrato consumido rio abaixo, nao o objeto cru do dado.
    const lane={id:lerRede(bruta,'id'),
      points:fotoPontosRede(lerRede(bruta,'points')),
      speed_m_s:lerRede(bruta,'speed_m_s'),
      width_m:lerRede(bruta,'width_m')};
    // Id numérico passava aqui e explodia em escolherSpawns
    // ([...lane.id] não iterável), sem fallback: id é string ou recusa.
    if(typeof lane.id!=='string'||!lane.id)return erro('faixa sem id');
    if(lanes.has(lane.id))return erro(`faixa duplicada: ${rotuloRede(lane.id)}`);
    if(!lane.points)
      return erro(`faixa ${rotuloRede(lane.id)} com pontos inválidos`);
    if(!(Number.isFinite(lane.speed_m_s)&&lane.speed_m_s>0&&lane.speed_m_s<=SPEED_MAX_M_S))
      return erro(`faixa ${rotuloRede(lane.id)} com speed_m_s inválido`);
    if(lane.width_m!=null&&!(Number.isFinite(lane.width_m)&&lane.width_m>0&&lane.width_m<=WIDTH_MAX_M))
      return erro(`faixa ${rotuloRede(lane.id)} com width_m inválido`);
    const linha=polilinha(lane.points);
    if(!(linha.length>0))return erro(`faixa ${rotuloRede(lane.id)} com comprimento zero`);
    if(!(linha.length<=COMPRIMENTO_MAX_TRECHO_M))
      return erro(`faixa ${rotuloRede(lane.id)} com comprimento absurdo: ${linha.length}`);
    lanes.set(lane.id,{...lane,linha,length_m:linha.length});
  }
  const connectors=new Map(),saidas=new Map(),entradas=new Map();
  for(const bruta of conectoresBrutos){
    const restricaoBruta=lerRede(bruta,'turn_restrictions');
    const conn={id:lerRede(bruta,'id'),
      from_lane:lerRede(bruta,'from_lane'),to_lane:lerRede(bruta,'to_lane'),
      junction:lerRede(bruta,'junction'),
      points:fotoPontosRede(lerRede(bruta,'points')),
      depart_before_end_m:lerRede(bruta,'depart_before_end_m'),
      join_after_start_m:lerRede(bruta,'join_after_start_m'),
      // So o veredito da restricao e consumido (contagem no resumo):
      // objeto/texto gigante cru nao fica retido no registro.
      turn_restrictions:restricaoBruta==='aplicadas'?'aplicadas'
        :restricaoBruta?'nao_aplicadas_pendente':null};
    if(typeof conn.id!=='string'||!conn.id)return erro('conector sem id');
    if(connectors.has(conn.id))return erro(`conector duplicado: ${rotuloRede(conn.id)}`);
    if(!lanes.has(conn.from_lane)||!lanes.has(conn.to_lane))
      return erro(`conector órfão ${rotuloRede(conn.id)}: ${rotuloRede(conn.from_lane)} -> ${rotuloRede(conn.to_lane)}`);
    // Junction presente e id texto nao-vazio por contrato (dado real:
    // 647/647 strings). Numerico/objeto/boolean passava aqui, virava
    // junctionSpan.junctionId na viagem e a Route lancava
    // rota-invalida:trechos na construcao da simulacao — sem o
    // {erro} fail-closed p/ o fallback declarado. '' idem: caia no
    // if(conn.junction) e a reserva sumia em silencio. Ausente/null
    // segue conector sem junction, como antes.
    if(conn.junction!=null&&(typeof conn.junction!=='string'||!conn.junction))
      return erro(`conector ${rotuloRede(conn.id)} com junction inválido`);
    if(!conn.points)
      return erro(`conector ${rotuloRede(conn.id)} com pontos inválidos`);
    for(const campo of ['depart_before_end_m','join_after_start_m'])
      if(!Number.isFinite(conn[campo])||conn[campo]<0)
        return erro(`conector ${rotuloRede(conn.id)} com ${campo} inválido`);
    const linha=polilinha(conn.points);
    if(!(linha.length>0))return erro(`conector ${rotuloRede(conn.id)} com comprimento zero`);
    if(!(linha.length<=COMPRIMENTO_MAX_TRECHO_M))
      return erro(`conector ${rotuloRede(conn.id)} com comprimento absurdo: ${linha.length}`);
    // depart/join além da faixa: o Dijkstra nunca alcançava o destino
    // e a viagem caía em sem-destino sem nomear o dado quebrado.
    if(conn.depart_before_end_m>lanes.get(conn.from_lane).length_m)
      return erro(`conector ${rotuloRede(conn.id)} com depart_before_end_m além da faixa ${rotuloRede(conn.from_lane)}`);
    if(conn.join_after_start_m>lanes.get(conn.to_lane).length_m)
      return erro(`conector ${rotuloRede(conn.id)} com join_after_start_m além da faixa ${rotuloRede(conn.to_lane)}`);
    // Extremos do conector sao o ponto de depart da faixa de origem e
    // o de join da de destino (no dado vigente batem a <1 cm). Sem
    // conferir, conector com points longe das faixas passava e a
    // viagem montada saltava em linha reta pelo mapa (sonda: salto
    // de 1.347 m, length_m 2.974 contra custo ~282 do Dijkstra) —
    // teleporte disfarcado de conversao. Tolerancia de 1 m, mesma
    // regua dos endpoints da polyline de costura pedonal.
    const faixaDe=lanes.get(conn.from_lane),faixaPara=lanes.get(conn.to_lane);
    const inicioEsperado=pontoEm(faixaDe.linha,
      faixaDe.length_m-conn.depart_before_end_m);
    const fimEsperado=pontoEm(faixaPara.linha,conn.join_after_start_m);
    if(dist3(conn.points[0],inicioEsperado)>1||
       dist3(conn.points.at(-1),fimEsperado)>1)
      return erro(`conector ${rotuloRede(conn.id)} com extremos fora do depart/join `
        +`(${round(dist3(conn.points[0],inicioEsperado),1)} m / `
        +`${round(dist3(conn.points.at(-1),fimEsperado),1)} m)`);
    const registro={...conn,linha,length_m:linha.length};
    connectors.set(conn.id,registro);
    if(!saidas.has(conn.from_lane))saidas.set(conn.from_lane,[]);
    saidas.get(conn.from_lane).push(registro);
    if(!entradas.has(conn.to_lane))entradas.set(conn.to_lane,[]);
    entradas.get(conn.to_lane).push(registro);
  }
  const componentes=componentesFortes([...lanes.keys()],saidas,entradas);
  const sccMaior=new Set(componentes[0]??[]);
  if(sccMaior.size<2)return erro('maior SCC com menos de 2 faixas: sem OD possível');
  const junctions=new Set([...connectors.values()].map(c=>c.junction).filter(Boolean));
  const restricoes=[...connectors.values()]
    .filter(c=>c.turn_restrictions&&c.turn_restrictions!=='aplicadas').length;
  const debtBruto=lerRede(rn,'debt');
  const debtBrutoFoto=debtBruto===ILEGIVEL_REDE?null:fotoDebt(debtBruto??null);
  const debt=debtBrutoFoto===ILEGIVEL_REDE?null:debtBrutoFoto;
  // Status lido da foto publicada, nao do dado cru: getter
  // mutante nao declara um status e publica outro no resumo.
  const statusRestricoes=lerRede(lerRede(debt,'turn_restrictions'),'status');
  const resumo={
    fonte:'rede-autoral-candidata',approved:false,erro:null,
    faixas:lanes.size,conectores:connectors.size,junctions:junctions.size,
    componentes:componentes.length,
    tamanhosComponentes:componentes.slice(0,8).map(c=>c.length),
    sccMaiorFaixas:sccMaior.size,
    faixasForaDaScc:lanes.size-sccMaior.size,
    faixasSemSaida:[...lanes.keys()].filter(id=>!saidas.has(id)).length,
    faixasSemEntrada:[...lanes.keys()].filter(id=>!entradas.has(id)).length,
    // Estreita = mais estreita que o carro do asset (V8); sem a
    // largura injetada, null declarado — nunca limiar hardcoded.
    // Faixa sem width_m também vira null: contar só as medidas
    // fingiria que as sem largura não são estreitas.
    faixasSemLargura:[...lanes.values()].filter(l=>l.width_m==null).length,
    faixasEstreitas:larguraCarroM===null
      ||[...lanes.values()].some(l=>l.width_m==null)?null
      :[...lanes.values()].filter(l=>l.width_m<larguraCarroM).length,
    larguraCarroReferenciaM:larguraCarroM,
    // Dívida declarada consumida sem resolver (prep §3.9): o resumo ecoa
    // a estrutura do dado fotografada saneada (fotoDebt); restrição
    // aplicada por conector, um dia, é respeitada pelo grafo sem
    // mudança de API.
    debt,
    restricoesConversao:restricoes
      ?(typeof statusRestricoes==='string'&&statusRestricoes
        ?statusRestricoes.slice(0,160):'nao_aplicadas_pendente'):'aplicadas',
    restricoesConversaoConectores:restricoes,
  };
  return {lanes,connectors,saidas,entradas,sccMaior,componentes,resumo,approved:false};
}

// Ponto de faixa serializado: "<laneId>@<s>". A continuidade sem
// teleporte do desenho atual é preservada: destino vira origem igual.
export function serializarPontoFaixa(ponto){
  return `${ponto.laneId}@${round(ponto.s,3)}`;
}
export function analisarPontoFaixa(texto){
  if(typeof texto!=='string')return null;
  const corte=texto.lastIndexOf('@');
  if(corte<=0)return null;
  // Number('')===0 inventava origem no inicio da faixa ('lane@' e
  // 'lane@ ' viravam s=0) e Number aceitava hex/exponente que o
  // serializador nunca produz. So o decimal que serializarPontoFaixa
  // emite (round a 3 casas) e ponto valido; resto e null nomeado
  // pelo chamador (sem viagem), nunca origem inventada.
  const bruto=texto.slice(corte+1);
  if(!/^-?\d+(\.\d+)?$/.test(bruto))return null;
  const s=Number(bruto);
  return Number.isFinite(s)?{laneId:texto.slice(0,corte),s}:null;
}
// Objeto {laneId,s} tambem e fronteira: s string/boolean coagia nas
// comparacoes do planejador e lancava TypeError no Dijkstra
// (round(s) sem toFixed) em vez de null fail-closed; s NaN passava
// pelos gates (< e > falsos) do mesmo jeito.
const comoPonto=valor=>{
  if(typeof valor==='string')return analisarPontoFaixa(valor);
  if(!valor||typeof valor.laneId!=='string'||!valor.laneId||
     typeof valor.s!=='number'||!Number.isFinite(valor.s))return null;
  return valor;
};

// Dijkstra único a partir da origem. Estado = (faixa, s de entrada): o
// join de cada conector muda onde o carro entra na faixa seguinte e um
// depart pode já ter ficado para trás (faixa curta) — transição só vale
// se o ponto de saída ainda está à frente da entrada.
function dijkstra(rede,origem){
  const chave=(laneId,s)=>`${laneId}@${round(s,3)}`;
  const dist=new Map(),prev=new Map();
  // Heap binário por custo: fila com varredura linear custava ~150 ms
  // por viagem planejada (medido), acima do orçamento de 50 ms.
  const heap=[[0,origem.laneId,origem.s]];
  const empurrar=item=>{
    heap.push(item);let i=heap.length-1;
    while(i>0){const pai=(i-1)>>1;if(heap[pai][0]<=heap[i][0])break;
      [heap[pai],heap[i]]=[heap[i],heap[pai]];i=pai;}
  };
  const retirar=()=>{
    const topo=heap[0],ultimo=heap.pop();
    if(heap.length){heap[0]=ultimo;let i=0;
      for(;;){const e=2*i+1,d=e+1;let m=i;
        if(e<heap.length&&heap[e][0]<heap[m][0])m=e;
        if(d<heap.length&&heap[d][0]<heap[m][0])m=d;
        if(m===i)break;[heap[m],heap[i]]=[heap[i],heap[m]];i=m;}}
    return topo;
  };
  dist.set(chave(origem.laneId,origem.s),0);
  let guarda=0;
  while(heap.length&&guarda++<200000){
    const [d,laneId,sEntrada]=retirar();
    if(d>(dist.get(chave(laneId,sEntrada))??Infinity))continue;
    const lane=rede.lanes.get(laneId);
    for(const conn of rede.saidas.get(laneId)??[]){
      const sSaida=lane.length_m-conn.depart_before_end_m;
      if(sSaida<sEntrada-1e-6)continue; // saída já ficou para trás
      const nd=d+Math.max(0,sSaida-sEntrada)+conn.length_m;
      const k=chave(conn.to_lane,conn.join_after_start_m);
      if(nd<(dist.get(k)??Infinity)){
        dist.set(k,nd);
        prev.set(k,{deLane:laneId,deS:sEntrada,connectorId:conn.id,
          paraLane:conn.to_lane,paraS:conn.join_after_start_m});
        empurrar([nd,conn.to_lane,conn.join_after_start_m]);
      }
    }
  }
  // Estados agrupados por faixa: melhorChegada não varre o mapa inteiro
  // por candidato (197 candidatos × ~1,5 mil estados era o gargalo).
  const porFaixa=new Map();
  for(const [k,d] of dist){
    const ponto=analisarPontoFaixa(k);
    if(!ponto)continue;
    if(!porFaixa.has(ponto.laneId))porFaixa.set(ponto.laneId,[]);
    porFaixa.get(ponto.laneId).push({estado:k,sEntrada:ponto.s,dist:d});
  }
  return {dist,prev,chave,porFaixa};
}
// Melhor chegada a um ponto de destino: menor custo entre os estados da
// faixa destino cuja entrada ainda está antes do ponto.
function melhorChegada(rede,busca,destino){
  let melhor=null;
  for(const estado of busca.porFaixa.get(destino.laneId)??[]){
    if(estado.sEntrada>destino.s)continue;
    const total=estado.dist+(destino.s-estado.sEntrada);
    if(!melhor||total<melhor.total)
      melhor={total,estado:estado.estado,sEntrada:estado.sEntrada};
  }
  return melhor;
}
function reconstruir(busca,estadoDestino,origem){
  const conectores=[];
  let estado=estadoDestino;
  const origemChave=busca.chave(origem.laneId,origem.s);
  while(estado!==origemChave){
    const passo=busca.prev.get(estado);
    if(!passo)return null;
    conectores.unshift(passo);
    estado=busca.chave(passo.deLane,passo.deS);
  }
  return conectores;
}

// Grupo de semáforo por geometria declarada (prep §3.4): linha de
// parada projetada na rota com distância lateral ≤3 m, rumo alinhado
// com a aproximação declarada (stop_position -> junction, ou
// approach_direction do sinal) e projeção antes do centro do junction.
// Exatamente um grupo qualifica ⇒ grupo; nenhum/ambíguo ⇒ null contado.
function atribuirSinal(points,sinais,junction){
  let distanciaMinima=null;
  const qualificados=[];
  // s acumulado da rota e s do ponto mais próximo do centro do junction.
  const cum=[0];
  for(let i=1;i<points.length;i++)cum.push(cum[i-1]+distXZ(points[i-1],points[i]));
  // Junction malformado (sem z, NaN) vale como ausente, sem NaN
  // vazando p/ o gate; sinais nao-lista lancava TypeError no
  // for-of (fiacao nao captura daqui).
  const junctionValido=fotoPontoRede(junction);
  // Projecao no segmento, mesma regua da linha de parada: o s do
  // centro do junction era o do VERTICE mais proximo, entao num
  // trecho longo sem vertice intermediario o gate invertia — linha
  // antes do centro nao qualificava (sJunction no vertice inicial)
  // e linha depois do centro qualificava (sJunction no vertice
  // final), carro parando no sinal ja passado o cruzamento.
  const projetar=ponto=>{
    let melhor=null;
    for(let i=0;i<points.length-1;i++){
      const a=points[i],b=points[i+1];
      const dx=b[0]-a[0],dz=b[2]-a[2],len2=dx*dx+dz*dz;
      const t=len2>0?Math.max(0,Math.min(1,
        ((ponto[0]-a[0])*dx+(ponto[2]-a[2])*dz)/len2)):0;
      const q=[a[0]+dx*t,a[1]+(b[1]-a[1])*t,a[2]+dz*t];
      const d=distXZ(ponto,q);
      if(!melhor||d<melhor.d)
        melhor={d,s:cum[i]+(cum[i+1]-cum[i])*t,dir:[dx,dz]};
    }
    return melhor;
  };
  const sJunction=junctionValido
    ?(projetar(junctionValido)?.s??Infinity):Infinity;
  for(const bruto of itensRede(sinais)??[]){
    // Sinal fotografado campo a campo: getter hostil/revogado vale
    // sinal ausente, sem derrubar a viagem nem o sinal sao ao lado.
    const sinal={group:lerRede(bruto,'group'),
      stop_position:fotoPontoRede(lerRede(bruto,'stop_position')),
      approach_direction:lerRede(bruto,'approach_direction')};
    // Grupo veicular e vocabulario fechado (fases main/side do
    // slice, mesma regua do validarRede): 'ped' fazia o carro
    // arrancar no verde pedonal e typo/numero virava signal_group
    // que nenhuma fase permite — carro parado para sempre na linha.
    // stop_position finito absurdo (1,5e308) passava no finite3 e a
    // distancia minima transbordava p/ Infinity no resumo da viagem
    // (JSON null); teto SSOT de coordenada, como o junction acima.
    if((sinal.group!=='main'&&sinal.group!=='side')||
       !sinal.stop_position)continue;
    const melhor=projetar(sinal.stop_position);
    if(!melhor)continue;
    distanciaMinima=distanciaMinima===null?melhor.d:Math.min(distanciaMinima,melhor.d);
    const refBruta=itensRede(sinal.approach_direction
      ??(junctionValido?[junctionValido[0]-sinal.stop_position[0],junctionValido[2]-sinal.stop_position[2]]:null));
    // Direcao declarada malformada (string, esparsa, NaN) nao
    // qualifica; extrema valida ([1,5e308,1,5e308], diagonal)
    // transbordava a norma p/ Infinity e o alinhamento zerava —
    // escala pelo maior componente, so a direcao importa.
    if(!refBruta||refBruta.length!==2||
       !Number.isFinite(refBruta[0])||!Number.isFinite(refBruta[1]))continue;
    const maiorRef=Math.max(Math.abs(refBruta[0]),Math.abs(refBruta[1]));
    if(!(maiorRef>0))continue;
    const ref=[refBruta[0]/maiorRef,refBruta[1]/maiorRef];
    const normaRota=Math.hypot(...melhor.dir),normaRef=Math.hypot(...ref);
    const alinhamento=normaRota>0&&normaRef>0
      ?(melhor.dir[0]*ref[0]+melhor.dir[1]*ref[1])/(normaRota*normaRef):0;
    if(melhor.d<=3&&alinhamento>0.7&&melhor.s<sJunction)
      qualificados.push(sinal.group);
  }
  const grupos=[...new Set(qualificados)];
  return {signal_group:grupos.length===1?grupos[0]:null,
    ambiguo:grupos.length>1,
    distanciaMinimaM:distanciaMinima===null?null:round(distanciaMinima,2)};
}

export function planejarViagemAutoral(rede,opcoes={}){
  const de=campoTrafego(opcoes,'de',undefined);
  const para=campoTrafego(opcoes,'para',undefined);
  const id=campoTrafego(opcoes,'id',null);
  const sequencia=campoTrafego(opcoes,'sequencia',0);
  const sinais=campoTrafego(opcoes,'sinais',null);
  const junction=campoTrafego(opcoes,'junction',null);
  if(!rede||rede.erro)return null;
  const origem=comoPonto(de),destino=comoPonto(para);
  if(!origem||!destino)return null;
  const laneOrigem=rede.lanes.get(origem.laneId),laneDestino=rede.lanes.get(destino.laneId);
  if(!laneOrigem||!laneDestino)return null;
  if(!rede.sccMaior.has(origem.laneId)||!rede.sccMaior.has(destino.laneId))return null;
  if(origem.s<0||origem.s>laneOrigem.length_m)return null;
  if(destino.s<=0||destino.s>laneDestino.length_m)return null;
  if(origem.laneId===destino.laneId&&destino.s<=origem.s)return null;
  const busca=dijkstra(rede,origem);
  const chegada=melhorChegada(rede,busca,destino);
  if(!chegada||!(chegada.total>0))return null;
  const passos=reconstruir(busca,chegada.estado,origem);
  if(!passos)return null;
  // Montagem dos pontos com corte depart/join (lógica do lab): faixa
  // cortada, conector inteiro, próxima faixa a partir do join.
  const points=[],trechos=[],lane_ids=[origem.laneId],connector_ids=[],junctions=[];
  let sAtual=0;
  const anexar=(pts,trecho)=>{
    const inicio=sAtual;
    for(const p of pts){
      if(points.length&&distXZ(points.at(-1),p)<1e-6)continue;
      if(points.length)sAtual+=distXZ(points.at(-1),p);
      points.push(p.slice());
    }
    trechos.push({s0:round(inicio,2),s1:round(sAtual,2),...trecho});
  };
  let laneAtual=laneOrigem,sEntrada=origem.s;
  for(const passo of passos){
    const conn=rede.connectors.get(passo.connectorId);
    const sSaida=laneAtual.length_m-conn.depart_before_end_m;
    anexar(cortar(laneAtual.linha,sEntrada,sSaida),
      {laneId:laneAtual.id,speed_m_s:laneAtual.speed_m_s});
    const s0Conector=sAtual;
    anexar(conn.linha.points,
      {connectorId:conn.id,speed_m_s:Math.min(laneAtual.speed_m_s,VEL_CONVERSAO_M_S)});
    if(conn.junction){
      junctions.push(conn.junction);
      trechos.at(-1).junctionId=conn.junction;
      trechos.at(-1).junctionSpan={junctionId:conn.junction,
        s0:round(s0Conector,2),s1:round(sAtual,2)};
    }
    connector_ids.push(conn.id);
    laneAtual=rede.lanes.get(conn.to_lane);
    lane_ids.push(laneAtual.id);
    sEntrada=conn.join_after_start_m;
  }
  anexar(cortar(laneAtual.linha,sEntrada,destino.s),
    {laneId:laneAtual.id,speed_m_s:laneAtual.speed_m_s});
  if(points.length<2||!(sAtual>0))return null;
  const sinal=atribuirSinal(points,sinais,junction);
  return {
    id:id??`viagem-autoral-${sequencia}`,
    origem:serializarPontoFaixa(origem),destino:serializarPontoFaixa(destino),
    sequencia,signal_group:sinal.signal_group,
    sinalAmbiguo:sinal.ambiguo,sinalDistanciaMinimaM:sinal.distanciaMinimaM,
    speed_m_s:Math.min(...lane_ids.map(l=>rede.lanes.get(l).speed_m_s)),
    points,length_m:round(sAtual,1),fechada:false,pontosDensos:true,
    origemPlano:'viagem-od-rede-autoral',approved:false,
    lane_ids,connector_ids,junctions,trechos,
  };
}

// Destino determinístico por seed: um Dijkstra só a partir da origem,
// candidatos da SCC maior com viagem ≥ minLengthM e saída utilizável a
// partir do ponto de destino (senão a próxima viagem nasceria morta).
export function escolherDestinoAutoral(rede,opcoes={}){
  const de=campoTrafego(opcoes,'de',undefined);
  const seed=campoTrafego(opcoes,'seed',0);
  const minLengthM=campoTrafego(opcoes,'minLengthM',COMPRIMENTO_MIN_VIAGEM_M);
  const maxLengthM=campoTrafego(opcoes,'maxLengthM',COMPRIMENTO_MAX_VIAGEM_M);
  if(!rede||rede.erro)return null;
  const origem=comoPonto(de);
  if(!origem||!rede.sccMaior.has(origem.laneId))return null;
  const busca=dijkstra(rede,origem);
  const candidatos=[];
  for(const laneId of rede.sccMaior){
    if(laneId===origem.laneId)continue;
    const lane=rede.lanes.get(laneId);
    const sDestino=lane.length_m-MARGEM_DESTINO_M;
    if(sDestino<10)continue;
    const temSaidaUtil=(rede.saidas.get(laneId)??[])
      .some(c=>lane.length_m-c.depart_before_end_m>=sDestino);
    if(!temSaidaUtil)continue;
    const chegada=melhorChegada(rede,busca,{laneId,s:sDestino});
    if(chegada&&chegada.total>=minLengthM)
      candidatos.push({para:serializarPontoFaixa({laneId,s:sDestino}),
        length_m:round(chegada.total,1)});
  }
  if(!candidatos.length)return null;
  // Faixa preferida [min,max]; sem candidato nela, relaxa para ≥min
  // (declarado aqui, nunca viagem curta inventada).
  const naFaixa=candidatos.filter(c=>c.length_m<=maxLengthM);
  const lista=naFaixa.length?naFaixa:candidatos;
  lista.sort((a,b)=>(a.para<b.para?-1:1));
  return lista[hashSeed(seed)%lista.length];
}

export function planejarProximaViagemAutoral(rede,opcoes={}){
  const carId=campoTrafego(opcoes,'carId',0);
  const origem=campoTrafego(opcoes,'origem',undefined);
  const sequencia=campoTrafego(opcoes,'sequencia',1);
  const seedBase=campoTrafego(opcoes,'seedBase',7);
  const minLengthM=campoTrafego(opcoes,'minLengthM',COMPRIMENTO_MIN_VIAGEM_M);
  const maxLengthM=campoTrafego(opcoes,'maxLengthM',COMPRIMENTO_MAX_VIAGEM_M);
  const sinais=campoTrafego(opcoes,'sinais',null);
  const junction=campoTrafego(opcoes,'junction',null);
  const destino=escolherDestinoAutoral(rede,
    {de:origem,seed:seedBase+carId*131+sequencia*17,minLengthM,maxLengthM});
  if(!destino)return null;
  return planejarViagemAutoral(rede,{de:origem,para:destino.para,
    id:`viagem-autoral-${carId}-${sequencia}`,sequencia,sinais,junction});
}

// Spawn inicial espalhado deterministicamente pela SCC maior: ordem por
// hash da seed, distância mínima entre spawns (sem nascer em overlap),
// s inicial dentro da faixa com saída à frente.
function escolherSpawns(rede,quantidade,seedBase){
  const candidatas=[...rede.sccMaior]
    .map(laneId=>rede.lanes.get(laneId))
    .filter(lane=>lane.length_m>=24)
    .map(lane=>({lane,s:Math.min(Math.max(10,lane.length_m*.25),lane.length_m-10),
      ordem:hashSeed(seedBase+lane.id.length*31+[...lane.id].reduce((a,c)=>a+c.charCodeAt(0),0))}))
    .sort((a,b)=>a.ordem-b.ordem);
  const spawns=[];
  for(const candidata of candidatas){
    if(spawns.length>=quantidade)break;
    const p=pontoEm(candidata.lane.linha,candidata.s);
    if(spawns.some(s=>distXZ(s.p,p)<DIST_MIN_SPAWN_M))continue;
    spawns.push({laneId:candidata.lane.id,s:candidata.s,p});
  }
  return spawns;
}

export function gerarViagensAutorais(rede,opcoes={}){
  const quantidade=campoTrafego(opcoes,'quantidade',8);
  const seedBase=campoTrafego(opcoes,'seedBase',7);
  const minLengthM=campoTrafego(opcoes,'minLengthM',COMPRIMENTO_MIN_VIAGEM_M);
  const maxLengthM=campoTrafego(opcoes,'maxLengthM',COMPRIMENTO_MAX_VIAGEM_M);
  const sinais=campoTrafego(opcoes,'sinais',null);
  const junction=campoTrafego(opcoes,'junction',null);
  const fallback=erro=>({viagens:[],resumo:{fonte:'fallback-tours',approved:false,erro,viagens:[]}});
  if(!rede||rede.erro)return fallback(rede?.erro??'rede autoral não preparada');
  // Quantidade NaN/negativa/zero devolvia fonte rede-autoral com 0
  // viagens (sucesso vazio); fracionária gerava ceil e boolean/string
  // coagiam em silêncio — mesma régua de gerarViagensIa (roadNetwork).
  // min/max não finitos idem: NaN esvaziava candidatos ou relaxava a
  // faixa preferida sem declarar.
  if(!Number.isInteger(quantidade)||quantidade<1||
     !Number.isFinite(minLengthM)||minLengthM<0||
     !Number.isFinite(maxLengthM)||maxLengthM<0)
    return fallback(`parametros-viagens-invalidos:${quantidade}/${minLengthM}/${maxLengthM}`);
  const spawns=escolherSpawns(rede,quantidade,seedBase);
  if(spawns.length<quantidade)
    return fallback(`spawns insuficientes na SCC maior: ${spawns.length}/${quantidade} com ${DIST_MIN_SPAWN_M} m entre si`);
  const viagens=[];
  for(let i=0;i<quantidade;i++){
    const origem=serializarPontoFaixa(spawns[i]);
    const destino=escolherDestinoAutoral(rede,{de:origem,seed:seedBase+i*131,minLengthM,maxLengthM});
    const viagem=destino&&planejarViagemAutoral(rede,{de:origem,para:destino.para,
      id:`viagem-autoral-${i}-0`,sequencia:0,sinais,junction});
    if(!viagem)return fallback(`sem viagem alcançável para o carro ${i} a partir de ${origem}`);
    viagens.push(viagem);
  }
  const distancias=viagens.map(v=>v.sinalDistanciaMinimaM).filter(v=>v!==null);
  // Debt refotografado: spread raso compartilharia a foto da rede
  // e mutar este resumo adulteraria o resumo da rede (e vice-versa).
  const debtViagens=fotoDebt(rede.resumo?.debt??null);
  return {viagens,resumo:{...rede.resumo,
    debt:debtViagens===ILEGIVEL_REDE?null:debtViagens,
    viagens:viagens.map(v=>({id:v.id,origem:v.origem,destino:v.destino,
      signal_group:v.signal_group,faixas:v.lane_ids.length,
      conectores:v.connector_ids.length,length_m:v.length_m})),
    viagensComSinal:viagens.filter(v=>v.signal_group).length,
    viagensSinalAmbiguo:viagens.filter(v=>v.sinalAmbiguo).length,
    sinalDistanciaMinimaM:distancias.length?Math.min(...distancias):null,
    spawnDistanciaMinimaM:DIST_MIN_SPAWN_M,minLengthM,maxLengthM}};
}

// Cedência da fonte autoral: travessiasDeCedencia já filtra
// gap_acceptance/yield (semaforizada e do_not_cross ficam fora por
// construção) e carrega conflict_lane_ids saneado p/ o pré-filtro
// de prepararRota não pagar travessias × amostras. Reanexar por
// edgeId aqui sobrescrevia o conflito de travessia com id duplicado
// pelo da última aresta homônima (válido virava o malformado da
// duplicada) e desfazia o saneamento — fonte única é a extração.
export function travessiasCedenciaAutorais(doc){
  const nav=lerRede(doc,'navigation');
  if(!nav||typeof nav!=='object'||!itensRede(lerRede(nav,'edges')))return [];
  return travessiasDeCedencia(nav);
}
