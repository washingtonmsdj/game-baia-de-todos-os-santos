// Runtime consome signal-nodes: gate ped fail-closed com fase curta,
// fallback declarado com dado ausente/invalido/velho. Dado real regenerado
// com fase ped 12 s (ciclo 51 s): gate aberto, NPC atravessa no verde.
// No repo, integra com UrbanSimulation real.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validarSignalNodes,prepararSignalNodes,carregarSignalNodes,estadoDosFocos,gatePedAberto} from '../src/simulation/signalNodes.js';

const doc=JSON.parse(readFileSync(new URL('../public/data/signal-nodes.json',import.meta.url),'utf8'));
const sliceUrl=new URL('../public/data/urban_slice.json',import.meta.url);
// Slice versionado: ausência reprova; fallback inventado aqui
// esconderia remoção/renomeação do dado real.
const config=JSON.parse(readFileSync(sliceUrl,'utf8'));
const clone=(v)=>JSON.parse(JSON.stringify(v));
let n=0;const ok=(nome,fn)=>{fn();n++;console.log(`ok ${n} - ${nome}`);};

ok('doc real valido contra o slice',()=>{
  const v=validarSignalNodes(doc,config,doc.provenance.source_sha256);
  assert.deepEqual(v.erros,[]);assert.equal(v.ok,true);
});
ok('dado real 12 s: gate aberto, ped verde na fase ped',()=>{
  assert.equal(doc.timing.ped_phase_s,12);assert.equal(doc.timing.ped_phase_ok,true);
  assert.equal(config.phases.find(p=>p.group==='ped').seconds,12);
  assert.equal(config.phases.reduce((s,p)=>s+p.seconds,0),51);
  const gate=prepararSignalNodes(doc,config,doc.provenance.source_sha256);
  assert.equal(gate.fonte,'signal-nodes');assert.equal(gate.pedPhaseOk,true);
  assert.equal(estadoDosFocos(gate,'ped').ped,'green');
  assert.equal(estadoDosFocos(gate,'main').main,'green');
  assert.equal(estadoDosFocos(gate,'main').ped,'red');
});
ok('gate fechado sintetico: ped 10 s trava entrada pedonal',()=>{
  const d=clone(doc),c=clone(config);
  d.phases.find(p=>p.group==='ped').seconds=10;c.phases.find(p=>p.group==='ped').seconds=10;
  d.timing.ped_phase_s=10;d.timing.ped_phase_ok=false;
  const gate=prepararSignalNodes(d,c);
  assert.equal(gate.fonte,'signal-nodes');assert.equal(gate.pedPhaseOk,false);
  assert.equal(estadoDosFocos(gate,'ped').ped,'red');
  assert.equal(estadoDosFocos(gate,'main').main,'green');
  assert.match(gate.motivo,/gate ped fechado/);
});
ok('sem conflito ped+carro em nenhuma fase',()=>{
  const gate=prepararSignalNodes(doc,config);
  for(const p of doc.phases){const f=estadoDosFocos(gate,p.group);
    assert.ok(!(f.ped==='green'&&(f.main==='green'||f.side==='green')),p.group);}
});
ok('fase ped 12 s abre o gate',()=>{
  const d=clone(doc),c=clone(config);
  d.phases.find(p=>p.group==='ped').seconds=12;c.phases.find(p=>p.group==='ped').seconds=12;
  d.timing.ped_phase_s=12;d.timing.ped_phase_ok=true;
  const gate=prepararSignalNodes(d,c);
  assert.equal(gate.fonte,'signal-nodes');assert.equal(gate.pedPhaseOk,true);
  assert.equal(estadoDosFocos(gate,'ped').ped,'green');
});
ok('sha de proveniencia velho = fallback declarado',()=>{
  const gate=prepararSignalNodes(doc,config,'0'.repeat(64));
  assert.equal(gate.fonte,'fallback-slice');assert.match(gate.motivo,/velho/);
});
ok('fases divergentes do slice = fallback',()=>{
  const d=clone(doc);d.phases[0].seconds=99;
  assert.equal(prepararSignalNodes(d,config).fonte,'fallback-slice');
});
ok('ausente = fallback sem travar',()=>{
  const gate=prepararSignalNodes(null,config);
  assert.equal(gate.fonte,'fallback-slice');assert.equal(estadoDosFocos(gate,'ped').ped,'green');
});
ok('ambar pedonal reprova',()=>{
  const d=clone(doc);d.heads.find(h=>h.group==='ped').lamps.push('amber');
  assert.equal(validarSignalNodes(d,config).ok,false);
});
ok('timing inconsistente reprova',()=>{
  const d=clone(doc);d.timing.ped_phase_ok=!d.timing.ped_phase_ok;
  assert.equal(validarSignalNodes(d,config).ok,false);
});
ok('foco ped do mesmo lado reprova',()=>{
  const d=clone(doc);const h=d.heads.find(x=>x.group==='ped');
  h.position=doc.nodes.find(x=>x.id===h.waiting_node).position;
  assert.equal(validarSignalNodes(d,config).ok,false);
});
{
  const gate=await carregarSignalNodes(async()=>({ok:true,text:async()=>JSON.stringify(doc)}),{config});
  assert.equal(gate.fonte,'signal-nodes');n++;console.log(`ok ${n} - carregarSignalNodes fetch ok`);
  const falta=await carregarSignalNodes(async()=>({ok:false,status:404}),{config});
  assert.equal(falta.fonte,'fallback-slice');n++;console.log(`ok ${n} - carregarSignalNodes 404 = fallback`);
  // Chave duplicada nao lava ped_phase_ok (parser estrito SSOT):
  // false seguido de true cai p/ fallback nomeando a duplicada.
  const texto=JSON.stringify(doc).replace('"ped_phase_ok":true','"ped_phase_ok":false,"ped_phase_ok":true');
  const dup=await carregarSignalNodes(async()=>({ok:true,text:async()=>texto}),{config});
  assert.equal(dup.fonte,'fallback-slice');assert.match(dup.motivo,/duplicada.*"ped_phase_ok"/);
  n++;console.log(`ok ${n} - carregarSignalNodes ped_phase_ok duplicado = fallback`);
  // ok coagido ('false'/1/[], truthy) nao abre gate de HTTP de erro.
  for(const okCoagido of ['false',1,[]]){
    const r=await carregarSignalNodes(async()=>({ok:okCoagido,status:404,text:async()=>JSON.stringify(doc)}),{config});
    assert.equal(r.fonte,'fallback-slice');assert.match(r.motivo,/404/);
  }
  n++;console.log(`ok ${n} - carregarSignalNodes ok coagido = fallback`);
  // Valor lancado ilegiveis (null-proto/getter) nao quebram o catch:
  // fallback declarado, nao rejeicao (loader nunca lanca).
  for(const valor of [Object.create(null),{get message(){throw new Error('getter')}}]){
    const r=await carregarSignalNodes(async()=>{throw valor},{config});
    assert.equal(r.fonte,'fallback-slice');assert.match(r.motivo,/ileg/);
  }
  const real=await carregarSignalNodes(async()=>{throw new Error('rede caiu')},{config});
  assert.match(real.motivo,/rede caiu/);
  n++;console.log(`ok ${n} - carregarSignalNodes erro ilegiveis = fallback`);
}
{
  const {UrbanSimulation}=await import('../src/simulation/urban.js');
  const gate=prepararSignalNodes(doc,config,doc.provenance.source_sha256);
  const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},null,gate);
  let viuFasePed=false,pedVerde=false,pedVerdeForaDaFase=false;
  for(let i=0;i<60*90;i++){sim.update(1/60);
    if(sim.phase.group==='ped'){viuFasePed=true;pedVerde ||= sim.permits('ped');}
    else if(sim.permits('ped'))pedVerdeForaDaFase=true;}
  assert.equal(viuFasePed,true);assert.equal(pedVerde,true);
  assert.equal(pedVerdeForaDaFase,false,'ped so entra na fase ped');
  assert.ok(sim.metrics.pedestrianCrossings>0,'gate aberto deveria atravessar');
  assert.equal(sim.snapshot().signalNodes.ped_phase_ok,true);
  assert.equal(sim.snapshot().signalNodes.ped_phase_s,12);
  assert.equal(sim.snapshot().signalNodes.fonte,'signal-nodes');
  n++;console.log(`ok ${n} - UrbanSimulation 90 s: gate aberto, ${sim.metrics.pedestrianCrossings} travessias, snapshot declara`);
  const d10=clone(doc),c10=clone(config);
  d10.phases.find(p=>p.group==='ped').seconds=10;c10.phases.find(p=>p.group==='ped').seconds=10;
  d10.timing.ped_phase_s=10;d10.timing.ped_phase_ok=false;
  const fechado=new UrbanSimulation(c10,{comprimento:4.8,largura:2.05},null,prepararSignalNodes(d10,c10));
  for(let i=0;i<60*70;i++)fechado.update(1/60);
  assert.equal(fechado.metrics.pedestrianCrossings,0);
  assert.equal(fechado.snapshot().signalNodes.ped_phase_ok,false);
  n++;console.log(`ok ${n} - sintetico ped 10 s: gate fechado, 0 travessias/70 s`);
  const livre=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},null,null);
  assert.equal(livre.signalGate.fonte,'fallback-slice');
  for(let i=0;i<60*90;i++)livre.update(1/60);
  assert.ok(livre.metrics.pedestrianCrossings>0,'fallback deveria atravessar');
  n++;console.log(`ok ${n} - sem dado: fallback atravessa (${livre.metrics.pedestrianCrossings} travessias/90 s)`);
}

{
  // Timing fora do dominio nao abre o gate: velocidade/folga negativas
  // recalculavam minimo negativo "consistente"; entradas nulas e avisos
  // nao-lista lancavam em vez de reprovar nomeado.
  const clone2=o=>JSON.parse(JSON.stringify(o));
  for(const mut of [
    d=>{d.timing={ped_phase_s:20,ped_speed_mps:-1,ped_clearance_s:0,ped_minimum_s:-10,ped_phase_ok:true};},
    d=>{d.timing={ped_phase_s:1,ped_speed_mps:1.2,ped_clearance_s:-100,ped_minimum_s:-91.67,ped_phase_ok:true};},
    d=>{d.nodes.push(null);},d=>{d.heads.push(null);},d=>{d.avisos='abc';},
  ]){const d=clone2(doc);mut(d);assert.equal(validarSignalNodes(d).ok,false);}
  n++;console.log(`ok ${n} - timing fora do dominio/entradas nulas reprovam sem lancar`);
}
{
  // length_m mentiroso / velocidade absurda nao abrem o gate: fase de
  // 5 s e curta p/ a travessia real de 10 m, mas length_m=0,12 (ou
  // ped_speed_mps=1e308) recalculava minimo ~2,1/0 s "consistente" e
  // o gate abria como dado valido. Agora reprova nomeado -> fallback
  // declarado, nunca gate aberto pelo dado.
  const curto=(mut)=>{const d=clone(doc),c=clone(config);
    d.phases.find(p=>p.group==='ped').seconds=5;
    c.phases.find(p=>p.group==='ped').seconds=5;
    d.timing.ped_phase_s=5;mut(d);return [d,c];};
  const [d1,c1]=curto(d=>{d.crossing.length_m=0.12;
    d.timing.ped_minimum_s=2.1;d.timing.ped_phase_ok=true;});
  assert.equal(validarSignalNodes(d1,c1).ok,false);
  assert.match(validarSignalNodes(d1,c1).erros.join(';'),/length_m/);
  assert.equal(prepararSignalNodes(d1,c1).fonte,'fallback-slice');
  const [d2,c2]=curto(d=>{d.timing={ped_phase_s:5,ped_speed_mps:1e308,
    ped_clearance_s:0,ped_minimum_s:0,ped_phase_ok:true};});
  assert.equal(validarSignalNodes(d2,c2).ok,false);
  assert.equal(prepararSignalNodes(d2,c2).fonte,'fallback-slice');
  // Comprimento dentro da folga geometrica segue valido.
  const d3=clone(doc);d3.crossing.length_m=10.4;
  d3.timing.ped_minimum_s=Math.round((10.4/1.2+2)*100)/100;
  d3.timing.ped_phase_ok=true;
  assert.equal(validarSignalNodes(d3,config).ok,true);
  n++;console.log(`ok ${n} - length_m mentiroso/velocidade absurda nao abrem o gate`);
}
{
  // Dois focos pedonais servindo o mesmo no de espera: a posicao no
  // lado oposto conferia para ambos, o outro sentido ficava sem foco
  // e o gate abria pelo dado. Idem lamps vazia/so-green (foco que nao
  // sinaliza) e crossing_id de outra travessia. Reprova nomeado ->
  // fallback declarado, nunca gate aberto pelo dado.
  const pedDe=(d)=>d.heads.filter(h=>h.group==='ped');
  const mesmoNo=clone(doc);const [h0,h1]=pedDe(mesmoNo);
  h1.waiting_node=h0.waiting_node;h1.position=[...h0.position];
  assert.equal(validarSignalNodes(mesmoNo,config).ok,false);
  assert.match(validarSignalNodes(mesmoNo,config).erros.join(';'),/dois nos de espera/);
  assert.equal(prepararSignalNodes(mesmoNo,config).fonte,'fallback-slice');
  for(const mut of [
    d=>pedDe(d).forEach(h=>{h.lamps=[];}),
    d=>pedDe(d).forEach(h=>{h.lamps=['green'];}),
    d=>pedDe(d).forEach(h=>{h.lamps=['red'];}),
    d=>pedDe(d).forEach(h=>{h.crossing_id='outra-travessia';}),
  ]){const d=clone(doc);mut(d);
    assert.equal(validarSignalNodes(d,config).ok,false);
    assert.equal(prepararSignalNodes(d,config).fonte,'fallback-slice');}
  n++;console.log(`ok ${n} - foco ped duplicado por sentido/lamps incompletas nao abrem o gate`);
}
{
  // source_sha256 nao-string lancava TypeError no slice do validador
  // (prepararSignalNodes roda sem captura no construtor da simulacao):
  // dado malformado tem de reprovar nomeado e cair no fallback
  // declarado, nunca derrubar a construcao. Idem configSha256
  // nao-string do chamador; sha valido segue abrindo o gate.
  for(const sha of [123,{},['a'],true]){
    const d=clone(doc);d.provenance.source_sha256=sha;
    const v=validarSignalNodes(d,config,doc.provenance.source_sha256);
    assert.equal(v.ok,false);
    assert.match(v.erros.join(';'),/source_sha256 ausente\/invalido/);
    assert.equal(prepararSignalNodes(d,config,doc.provenance.source_sha256).fonte,'fallback-slice');
  }
  for(const esperado of [123,{},true]){
    const v=validarSignalNodes(doc,config,esperado);
    assert.equal(v.ok,false);
    assert.match(v.erros.join(';'),/configSha256 invalido/);
    assert.equal(prepararSignalNodes(doc,config,esperado).fonte,'fallback-slice');
  }
  assert.equal(validarSignalNodes(doc,config,doc.provenance.source_sha256).ok,true);
  n++;console.log(`ok ${n} - sha de proveniencia nao-string reprova nomeado sem lancar`);
}
{
  // coordinate_space fora do contrato nao abre o gate: posicoes de
  // nos/focos sao interpretadas X,Z,-Y; espaco trocado/ausente/
  // nao-texto aprovava com os numeros batendo no slice e o gate ped
  // abria sobre geometria espelhada. Valido segue exato.
  for(const espaco of ['Y,X,Z',null,123,undefined]){
    const d=clone(doc);
    if(espaco===undefined)delete d.coordinate_space;
    else d.coordinate_space=espaco;
    const v=validarSignalNodes(d,config,doc.provenance.source_sha256);
    assert.equal(v.ok,false,String(espaco));
    assert.match(v.erros.join(';'),/coordinate_space deve ser X,Z,-Y/);
    assert.equal(prepararSignalNodes(d,config).fonte,'fallback-slice');
  }
  assert.equal(validarSignalNodes(doc,config,doc.provenance.source_sha256).ok,true);
  n++;console.log(`ok ${n} - coordinate_space fora do contrato nao abre o gate`);
}
{
  // Gate coagido nao abre: pedPhaseOk 'false'/1/[] (familia URL/save)
  // lia por truthiness nos tres consumidores — foco ped verde,
  // permits('ped') devolvendo a propria string truthy e gateOk da
  // demanda idem — com o gate declarado fechado. So booleano true
  // abre; fallback declarado segue sem travar.
  const {UrbanSimulation}=await import('../src/simulation/urban.js');
  for(const v of ['false',1,[],null,undefined]){
    const gate={fonte:'signal-nodes',pedPhaseOk:v,resumo:{fonte:'signal-nodes'}};
    assert.equal(gatePedAberto(gate),false,String(v));
    assert.equal(estadoDosFocos(gate,'ped').ped,'red',String(v));
    const sim=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},null,gate);
    sim.phaseIndex=config.phases.findIndex(p=>p.group==='ped');
    assert.equal(sim.permits('ped'),false,String(v));
    assert.equal(sim.pedestrianGreen,false,String(v));
    assert.equal(sim.demandaPedestre(null).gateOk,false,String(v));
  }
  const aberto={fonte:'signal-nodes',pedPhaseOk:true,resumo:{fonte:'signal-nodes'}};
  assert.equal(gatePedAberto(aberto),true);
  assert.equal(estadoDosFocos(aberto,'ped').ped,'green');
  const simAberta=new UrbanSimulation(config,{comprimento:4.8,largura:2.05},null,aberto);
  simAberta.phaseIndex=config.phases.findIndex(p=>p.group==='ped');
  assert.equal(simAberta.permits('ped'),true);
  assert.equal(simAberta.demandaPedestre(null).gateOk,true);
  assert.equal(gatePedAberto({fonte:'fallback-slice',pedPhaseOk:null}),true);
  assert.equal(gatePedAberto(null),true);
  n++;console.log(`ok ${n} - pedPhaseOk coagido nao abre foco/permits/demanda`);
}
{
  const r=await carregarSignalNodes(async()=>({ok:false,status:404}),null);
  assert.equal(r.fonte,'fallback-slice');
  assert.match(r.motivo,/HTTP 404 em \/data\/signal-nodes\.json/);
  n++;console.log(`ok ${n} - carregarSignalNodes opções null = padrão (fallback, sem lançar)`);
}
{
  // Falha declarada pelo gerador nao abre o gate: status 'blocked',
  // erros[] nao-vazio e validation{ok:false} eram ignorados e o
  // recalculo do resto aprovava o dado que a fonte declarou quebrado.
  // Limpo (dado real) e ausente seguem exatos.
  for(const mut of [
    d=>{d.status='blocked';},
    d=>{d.erros=['foco sem suporte'];},
    d=>{d.erros='quebrado';},
    d=>{d.erros=[null];},
    d=>{d.validation={ok:false,erros:['x']};},
    d=>{d.validation={ok:'true',erros:[]};},
    d=>{d.validation={ok:true,erros:['x']};},
    d=>{d.validation='ok';},
  ]){const d=clone(doc);mut(d);
    assert.equal(validarSignalNodes(d,config).ok,false);
    assert.equal(prepararSignalNodes(d,config).fonte,'fallback-slice');}
  const semDeclaracao=clone(doc);
  delete semDeclaracao.erros;delete semDeclaracao.validation;
  assert.equal(validarSignalNodes(semDeclaracao,config).ok,true);
  assert.equal(validarSignalNodes(doc,config).ok,true);
  n++;console.log(`ok ${n} - falha declarada (blocked/erros/validation) nao abre o gate`);
}
{
  // Foco veicular fora do mapa / identidade duplicada nao abrem o
  // gate: so a existencia dos grupos main/side era conferida, entao
  // position/stop_position a 1e308 m, node extra absurdo e id
  // numerico/duplicado aprovavam com o slice real. Posicao segue a
  // regua SSOT do grafo NPC (teto 50 km); dado real segue exato.
  for(const mut of [
    d=>{for(const h of d.heads)if(h.group!=='ped')h.position=[1e308,0,1e308];},
    d=>{d.heads.find(h=>h.group==='main').stop_position=[0,0,100000];},
    d=>{d.nodes.push({id:'extra',kind:'foo',position:[1e308,0,0]});},
    d=>{d.heads.push({...clone(d.heads[2])});},
    d=>{d.nodes[0].id=123;},
    d=>{d.heads[0].id='';},
  ]){const d=clone(doc);mut(d);
    assert.equal(validarSignalNodes(d,config).ok,false);
    assert.equal(prepararSignalNodes(d,config).fonte,'fallback-slice');}
  assert.equal(validarSignalNodes(doc,config,doc.provenance.source_sha256).ok,true);
  n++;console.log(`ok ${n} - foco veicular absurdo/id duplicado nao abrem o gate`);
}
{
  // Ordem dos nos de espera na lista nao e contrato: invertidos (ids,
  // posicoes e focos intactos) reprovavam como dado velho e o gate
  // caia p/ fallback. Casa um no por endpoint; os dois nos no mesmo
  // endpoint seguem reprovando.
  const invertido=clone(doc);
  const idx=invertido.nodes.map((no,i)=>no.kind==='crossing'?i:-1).filter(i=>i>=0);
  [invertido.nodes[idx[0]],invertido.nodes[idx[1]]]=
    [invertido.nodes[idx[1]],invertido.nodes[idx[0]]];
  assert.equal(validarSignalNodes(invertido,config,doc.provenance.source_sha256).ok,true);
  assert.equal(prepararSignalNodes(invertido,config).fonte,'signal-nodes');
  const mesmoEndpoint=clone(doc);
  const espera=mesmoEndpoint.nodes.filter(no=>no.kind==='crossing');
  espera[1].position=[...espera[0].position];
  for(const h of mesmoEndpoint.heads)if(h.group==='ped')h.position=[...espera[0].position];
  assert.equal(validarSignalNodes(mesmoEndpoint,config).ok,false);
  assert.match(validarSignalNodes(mesmoEndpoint,config).erros.join(';'),
    /fora dos endpoints/);
  assert.equal(prepararSignalNodes(mesmoEndpoint,config).fonte,'fallback-slice');
  n++;console.log(`ok ${n} - nos de espera invertidos na lista seguem validos; mesmo endpoint reprova`);
}
{
  // Texto gigante e arvore ramificada nao abrem o gate nem incham o
  // snapshot: aviso/id/schema de 1 MB aprovavam (resumo/erro de
  // 1.000.431/1.000.019 caracteres) e recipiente dentro do teto de
  // itens/profundidade ainda explodia no total de nos. Acima do teto
  // vale ilegivel nomeado e cai no fallback; dado real segue exato.
  for(const mut of [
    d=>{d.avisos=['x'.repeat(100000)];},
    d=>{d.nodes.push({id:'y'.repeat(100000),kind:'extra',position:[0,0,0]});},
    d=>{d.schema='z'.repeat(100000);},
    d=>{d.erros=['e'.repeat(100000)];},
    d=>{d['k'.repeat(100000)]=1;},
  ]){const d=clone(doc);mut(d);
    const v=validarSignalNodes(d,config);
    assert.equal(v.ok,false);
    assert.ok(v.erros.join(';').length<1000,'erro sem eco gigante');
    const gate=prepararSignalNodes(d,config);
    assert.equal(gate.fonte,'fallback-slice');
    assert.ok(JSON.stringify(gate.resumo).length<5000,'resumo sem texto gigante');}
  const arvore=(prof)=>prof===0?1:Array.from({length:20},()=>arvore(prof-1));
  const ramificado=clone(doc);ramificado.extra=arvore(5);
  const t0=Date.now();
  assert.equal(validarSignalNodes(ramificado,config).ok,false);
  assert.ok(Date.now()-t0<5000,'orcamento total de nos barra a arvore');
  assert.equal(prepararSignalNodes(ramificado,config).fonte,'fallback-slice');
  assert.equal(validarSignalNodes(doc,config,doc.provenance.source_sha256).ok,true);
  n++;console.log(`ok ${n} - texto gigante/arvore ramificada nao abrem o gate nem incham o resumo`);
}
console.log(`${n}/${n} verdes`);
