// Gerador offline da rota da missão Lacerda -> Mercado (onda 2, tarefa 7).
//
// Lê SOMENTE dado candidato já versionado: a navigation pedonal autoral
// (public/data/authored-streets/network/global.json, approved=false),
// os marcos candidatos (public/data/marcos.json) e o slice urbano
// (public/data/urban_slice.json: spawn/junção/sinais). Dijkstra pedestre
// (sem mão única) nos trechos sinal->Lacerda, Lacerda->Mercado e
// Mercado->spawn; simplifica a polilinha e grava
// public/data/missao-corredor-rota.json como candidata
// (status:'candidate', approved:false) com sha256 das fontes.
//
// Fail-closed: trecho que não conecta na navigation aborta com o trecho
// nomeado — nunca inventa atalho em linha reta pela escarpa. O sinal da
// partida é o mesmo que extrairEtapas escolhe (o mais perto da junção).
//
// Uso: node scripts/gerar-rota-missao.mjs [--check]
//   --check regenera em memória e falha se divergir do arquivo versionado.
import {readFileSync,renameSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseJsonEstrito} from './gerar-notices.mjs';
import {validarRotaMissao,TOLERANCIA_ANCORA_ROTA_M,
  TOLERANCIA_ANCORA_Y_ROTA_M} from '../src/objetivoTutorial.js';

const raiz=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const FONTES={
  rede:'public/data/authored-streets/network/global.json',
  marcos:'public/data/marcos.json',
  slice:'public/data/urban_slice.json',
};
const SAIDA='public/data/missao-corredor-rota.json';
const COORD_MAX_M=50_000;
const distXZ=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const sha256=buf=>createHash('sha256').update(buf).digest('hex');
const arred=(v,casas=3)=>Math.round(v*10**casas)/10**casas;
const erro=mensagem=>{throw new Error(`gerar-rota-missao: ${mensagem}`);};
const objeto=(valor,rotulo)=>{
  if(!valor||typeof valor!=='object'||Array.isArray(valor))
    erro(`${rotulo} deve ser objeto`);
  return valor;
};
const listaNaoVazia=(valor,rotulo)=>{
  if(!Array.isArray(valor)||valor.length===0)
    erro(`${rotulo} deve ser lista não-vazia`);
  return valor;
};
const idTexto=(valor,rotulo)=>{
  if(typeof valor!=='string'||!valor.trim())
    erro(`${rotulo} deve ser texto não-vazio`);
  return valor;
};
// Ponto só vale [x,y,z] finito dentro do teto SSOT de coordenada:
// [x,y] passava no every(finito) e o encaixe saía NaN -> null no
// JSON gravado; 1e308 finito teleportava o waypoint (sonda 18/12).
const ponto3=(valor,rotulo)=>{
  if(!Array.isArray(valor)||valor.length!==3||
      valor.some(c=>typeof c!=='number'||!Number.isFinite(c)||
        Math.abs(c)>COORD_MAX_M))
    erro(`${rotulo} deve ter 3 coordenadas finitas até ${COORD_MAX_M} m`);
  return valor;
};
const hashFonte=(valor,rotulo)=>{
  if(typeof valor!=='string'||!/^[0-9a-f]{64}$/.test(valor))
    erro(`${rotulo} deve ser sha256 hexadecimal`);
  return valor;
};

function lerJson(rel){
  const buf=readFileSync(resolve(raiz,rel));
  // Parser estrito SSOT: chave duplicada ("position" errada seguida
  // da certa) fazia a última vencer em silêncio no JSON.parse cru.
  let doc;
  try{doc=parseJsonEstrito(buf.toString('utf8'));}
  catch(e){erro(`${rel}: ${e?.message??e}`);}
  return {doc,sha256:sha256(buf)};
}

// Dijkstra com heap binário sobre a navigation (10k nós): peso = distância
// XZ da aresta (pedestre, sem mão única: aresta vale nos dois sentidos).
function dijkstra(adj,inicio,fim){
  const dist=new Map([[inicio,0]]),prev=new Map();
  const heap=[[0,inicio]];
  const push=(d,id)=>{heap.push([d,id]);let i=heap.length-1;
    while(i>0){const p=(i-1)>>1;if(heap[p][0]<=heap[i][0])break;
      [heap[p],heap[i]]=[heap[i],heap[p]];i=p;}};
  const pop=()=>{const topo=heap[0],ult=heap.pop();
    if(heap.length){heap[0]=ult;let i=0;
      for(;;){const e=2*i+1,d=e+1;let m=i;
        if(e<heap.length&&heap[e][0]<heap[m][0])m=e;
        if(d<heap.length&&heap[d][0]<heap[m][0])m=d;
        if(m===i)break;[heap[m],heap[i]]=[heap[i],heap[m]];i=m;}}
    return topo;};
  while(heap.length){
    const [d,id]=pop();
    if(d>(dist.get(id)??Infinity))continue;
    if(id===fim)break;
    for(const [viz,peso] of adj.get(id)??[]){
      const nd=d+peso;
      if(nd<(dist.get(viz)??Infinity)){dist.set(viz,nd);prev.set(viz,id);push(nd,viz);}
    }
  }
  if(!dist.has(fim))return null;
  const caminho=[fim];
  while(caminho[caminho.length-1]!==inicio)caminho.push(prev.get(caminho[caminho.length-1]));
  return {distanciaM:dist.get(fim),ids:caminho.reverse()};
}

// Simplificação da polilinha: mantém vértice se a mudança de rumo for
// >=25° ou o espaçamento desde o último mantido for >=60 m; descarta
// pontos a <15 m do anterior (salvo o último). Primeiro/último ficam.
export function simplificarRota(pontos){
  if(pontos.length<=2)return pontos.map(p=>[...p]);
  const mantidos=[pontos[0]];
  let rumoAnterior=Math.atan2(pontos[1][0]-pontos[0][0],-(pontos[1][2]-pontos[0][2]));
  for(let i=1;i<pontos.length-1;i++){
    const ultimo=mantidos[mantidos.length-1];
    const d=distXZ(pontos[i],ultimo);
    if(d<15)continue;
    const rumo=Math.atan2(pontos[i+1][0]-pontos[i][0],-(pontos[i+1][2]-pontos[i][2]));
    let delta=Math.abs(rumo-rumoAnterior)%(Math.PI*2);
    if(delta>Math.PI)delta=Math.PI*2-delta;
    if(delta>=25*Math.PI/180||d>=60){mantidos.push(pontos[i]);rumoAnterior=rumo;}
  }
  mantidos.push(pontos[pontos.length-1]);
  return mantidos;
}

// Montagem pura a partir dos documentos já parseados (hashes das
// fontes entram declarados): a regressão injeta fonte sintética sem
// tocar nos arquivos versionados.
export function montarRotaMissao(redeBruta,marcosBruto,sliceBruto,hashes={}){
  const rede=objeto(redeBruta,'global autoral');
  const marcosDoc=objeto(marcosBruto,'marcos.json');
  const config=objeto(sliceBruto,'urban_slice.json');
  const fontesHash={
    rede:hashFonte(hashes.rede,'hashes.rede'),
    marcos:hashFonte(hashes.marcos,'hashes.marcos'),
    slice:hashFonte(hashes.slice,'hashes.slice'),
  };
  const nav=objeto(rede.navigation,'global.navigation');
  const nodes=listaNaoVazia(nav.nodes,'global.navigation.nodes');
  const edges=listaNaoVazia(nav.edges,'global.navigation.edges');
  // Nó duplicado fazia a última cópia vencer no Map e teleportava o
  // waypoint (sonda 18/12: cópia a 10 km gravada com rc 0); id
  // numérico colidia com o texto via String(id). Identidade é texto
  // único ou o gerador reprova sem escrever.
  const nos=new Map();
  for(const [i,bruto] of nodes.entries()){
    const n=objeto(bruto,`navigation.nodes[${i}]`);
    const id=idTexto(n.id,`navigation.nodes[${i}].id`);
    if(nos.has(id))erro(`navigation.nodes com id duplicado: ${id}`);
    const p=ponto3(n.position,`navigation.nodes[${i}].position`);
    nos.set(id,[p[0],p[1],p[2]]);
  }
  const adj=new Map([...nos.keys()].map(id=>[id,[]]));
  for(const [i,bruto] of edges.entries()){
    const e=objeto(bruto,`navigation.edges[${i}]`);
    const a=idTexto(e.from,`navigation.edges[${i}].from`);
    const b=idTexto(e.to,`navigation.edges[${i}].to`);
    if(!nos.has(a)||!nos.has(b))
      erro(`navigation.edges[${i}] referencia nó inexistente: ${a} -> ${b}`);
    const peso=distXZ(nos.get(a),nos.get(b));
    adj.get(a).push([b,peso]);adj.get(b).push([a,peso]);
  }
  // Nó da navigation mais perto (XZ) do ponto; desempate determinístico
  // por id para o --check ser estável entre execuções.
  const noMaisPerto=(ponto,nome)=>{
    let melhor=null;
    for(const [id,p] of nos){
      const d=distXZ(p,ponto);
      if(!melhor||d<melhor.d||(d===melhor.d&&id<melhor.id))melhor={id,d,posicao:p};
    }
    if(!melhor)erro(`sem nó da navigation para ${nome}`);
    return melhor;
  };
  // Marco duplicado: o find() pegava o primeiro em silêncio, mesmo
  // com a cópia certa depois. Todos os marcos são validados, não só
  // os dois da rota — fonte quebrada reprova inteira.
  const marcos=new Map();
  for(const [i,bruto] of listaNaoVazia(marcosDoc.marcos,'marcos.json.marcos').entries()){
    const m=objeto(bruto,`marcos[${i}]`);
    const id=idTexto(m.id,`marcos[${i}].id`);
    if(marcos.has(id))erro(`marcos.json com id duplicado: ${id}`);
    ponto3(m.position,`marcos[${i}].position`);
    marcos.set(id,m);
  }
  const marco=id=>{
    const m=marcos.get(id);
    if(!m)erro(`marco ${id} ausente em marcos.json (fail-closed)`);
    return m;
  };
  ponto3(config.spawn,'urban_slice.spawn');
  // Sinal da etapa: o mais perto da junção (mesma regra de extrairEtapas).
  const referencia=config.junction===undefined?config.spawn
    :ponto3(config.junction,'urban_slice.junction');
  const sinais=listaNaoVazia(config.signals,'urban_slice.signals')
    .map((bruto,i)=>{
      const s=objeto(bruto,`urban_slice.signals[${i}]`);
      ponto3(s.position,`urban_slice.signals[${i}].position`);
      if(s.group!==undefined&&s.group!==null)
        idTexto(s.group,`urban_slice.signals[${i}].group`);
      return s;
    });
  const sinal=[...sinais].sort((a,b)=>distXZ(a.position,referencia)-distXZ(b.position,referencia))[0];
  const lacerda=marco('elevador-lacerda'),mercado=marco('mercado-modelo');
  const extremos={
    sinal:{rotulo:`sinal-${sinal.group??'sem-grupo'}`,ponto:sinal.position},
    lacerda:{rotulo:'elevador-lacerda',ponto:lacerda.position},
    mercado:{rotulo:'mercado-modelo',ponto:mercado.position},
    spawn:{rotulo:'spawn',ponto:config.spawn},
  };
  for(const e of Object.values(extremos))e.no=noMaisPerto(e.ponto,e.rotulo);
  // Encaixe sem teto gravava rota que nao ancora: marco a km da
  // navigation entrava com encaixeParaM de 9900 m e rc 0, e o
  // runtime (extrairEtapas, tolerancia SSOT de ancora) derrubava
  // a missao completa p/ o tutorial curto sem o gerador declarar.
  // Extremo fora da ancora reprova nomeado, sem escrever.
  for(const e of Object.values(extremos))
    if(e.no.d>TOLERANCIA_ANCORA_ROTA_M)erro(
      `encaixe de ${e.rotulo} a ${arred(e.no.d,1)} m da navigation `
      +`(>${TOLERANCIA_ANCORA_ROTA_M} m) — rota nao ancora no marco `
      +'(fail-closed, sem waypoint longe do destino)');
  // Idem a ancora vertical dos extremos de chao (sinal/Mercado/
  // spawn, tolerancia SSOT do runtime): so o encaixe XZ conferia
  // e navigation em outro datum de Y (nos a 100 m dos marcos,
  // encaixe XZ zero) gravava com rc 0 e --check verde, mas o
  // extrairEtapas derrubava a completa p/ o tutorial curto pela
  // ancora Y. O no do Lacerda nao ancora no marco (topo x base
  // a pe, ~55 m legitimos), mas ancora no nivel do no do
  // Mercado, como no runtime: emenda deslocada sozinha gravava
  // rota cuja chegada do Lacerda nunca fecha no nivel.
  for(const nome of ['sinal','mercado','spawn']){
    const e=extremos[nome];
    const dy=Math.abs(e.no.posicao[1]-e.ponto[1]);
    if(dy>TOLERANCIA_ANCORA_Y_ROTA_M)erro(
      `encaixe vertical de ${e.rotulo} a ${arred(dy,1)} m do marco `
      +`(>${TOLERANCIA_ANCORA_Y_ROTA_M} m) — rota nao ancora no nivel `
      +'(fail-closed, sem waypoint em outro datum)');
  }
  const dyEmendaLacerda=Math.abs(extremos.lacerda.no.posicao[1]
    -extremos.mercado.no.posicao[1]);
  if(dyEmendaLacerda>TOLERANCIA_ANCORA_Y_ROTA_M)erro(
    `encaixe vertical de elevador-lacerda a ${arred(dyEmendaLacerda,1)} m `
    +`do nivel do Mercado (>${TOLERANCIA_ANCORA_Y_ROTA_M} m) — rota nao `
    +'ancora no nivel (fail-closed, sem waypoint em outro datum)');
  const definicoes=[
    ['lacerda',extremos.sinal,extremos.lacerda],
    ['mercado',extremos.lacerda,extremos.mercado],
    ['retorno',extremos.mercado,extremos.spawn],
  ];
  const trechos={};
  for(const [nome,de,para] of definicoes){
    const r=dijkstra(adj,de.no.id,para.no.id);
    if(!r)erro(
      `trecho ${nome} (${de.rotulo} -> ${para.rotulo}) não conecta na navigation autoral `
      +'(componente desconectado) — fail-closed, sem atalho pela escarpa');
    const pontos=r.ids.map(id=>nos.get(id));
    const waypoints=simplificarRota(pontos)
      .map(p=>[arred(p[0]),arred(p[1]),arred(p[2])]);
    trechos[nome]={
      de:de.rotulo,para:para.rotulo,
      distanciaM:arred(r.distanciaM,1),
      nosCaminho:r.ids.length,
      encaixeDeM:arred(de.no.d,1),encaixeParaM:arred(para.no.d,1),
      waypoints,
    };
  }
  const doc={
    schema:'boas/missao-rota-v1',
    status:'candidate',
    approved:false,
    geradoPor:'scripts/gerar-rota-missao.mjs',
    nota:'Rota pedonal candidata sobre a navigation autoral (approved=false); '
      +'waypoints guiam a missão, não aprovam ruas/marcos nem provam '
      +'alcançabilidade no terreno (gate humano no PC).',
    fontes:Object.entries(FONTES).map(([chave,file])=>({file,sha256:fontesHash[chave]})),
    trechos,
  };
  // O gerador nao grava rota que o runtime rejeita (regua unica
  // validarRotaMissao): aresta longa da navigation virava salto
  // de waypoint de 500 m e trecho degenerado (extremos no mesmo
  // no) gravava distancia 0 com 1 waypoint — os dois com rc 0 e
  // --check verde, e a missao completa caia p/ o tutorial curto
  // em silencio no carregamento. Reprova com o motivo do runtime.
  const validacao=validarRotaMissao(doc);
  if(!validacao.loaded)erro(
    `rota gerada nao passa na regua do runtime: ${validacao.motivo}`);
  return doc;
}

export function gerarRotaMissao(){
  const rede=lerJson(FONTES.rede),marcos=lerJson(FONTES.marcos),slice=lerJson(FONTES.slice);
  return montarRotaMissao(rede.doc,marcos.doc,slice.doc,
    {rede:rede.sha256,marcos:marcos.sha256,slice:slice.sha256});
}

const ehPrincipal=process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(ehPrincipal){
  // Argumento desconhecido reprova: "--chek" digitado errado
  // escrevia o arquivo em vez de só conferir.
  const args=process.argv.slice(2);
  if(args.some(a=>a!=='--check')||args.length>1){
    console.error(`uso: node scripts/gerar-rota-missao.mjs [--check] (recebido: ${args.join(' ')})`);
    process.exit(2);
  }
  try{
    const doc=gerarRotaMissao();
    const texto=JSON.stringify(doc,null,2)+'\n';
    if(args.includes('--check')){
      const atual=readFileSync(resolve(raiz,SAIDA),'utf8');
      if(atual!==texto){
        console.error(`gerar-rota-missao --check: ${SAIDA} diverge da regeneração `
          +'(fonte mudou? rode sem --check e revise a rota/prazo)');
        process.exit(1);
      }
      console.log(`gerar-rota-missao --check ok: ${SAIDA} determinístico`);
    }else{
      // Escrita atômica: reprovação/interrupção não deixa rota
      // truncada no lugar da versionada.
      const destino=resolve(raiz,SAIDA);
      writeFileSync(destino+'.tmp',texto);
      renameSync(destino+'.tmp',destino);
      for(const [nome,t] of Object.entries(doc.trechos))
        console.log(`trecho ${nome}: ${t.de} -> ${t.para} · ${t.distanciaM} m · `
          +`${t.waypoints.length} waypoints (${t.nosCaminho} nós) · `
          +`encaixes ${t.encaixeDeM} m/${t.encaixeParaM} m`);
      console.log(`gravado ${SAIDA} (candidate, approved=false)`);
    }
  }catch(e){
    console.error(e?.message??e);
    process.exit(1);
  }
}
