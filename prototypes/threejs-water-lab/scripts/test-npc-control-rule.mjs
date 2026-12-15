// NPC obedece control.npc_rule da travessia (decisão declarada no
// dado), não inferência de signal_group. gap_acceptance exige brecha
// >= crossing_time_min_s; do_not_cross não entra nem roteia;
// signal_group=null sem control nunca vira não semaforizada.
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {NPCGrafo,GrafoNPC,validarGrafoNPC,regraControleTravessia,
  brechaAceitavelTravessia,grafoDoSliceUrbano} from '../src/simulation/npcGrafo.js';
import {validarRedeCalcada,prepararFonteCalcada} from '../src/simulation/sidewalkSource.js';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};
const ctl=(npc_rule,extra={})=>({schema:'boas/crossing-control-decision-v1',
  control_type:'unsignalized_candidate',signal_group:null,
  location_verified:false,fidelity_claim:false,npc_rule,
  vehicle_rule:'yield_to_pedestrian_in_crossing',approved:false,...extra});
const edge=(extra={})=>({id:'x',from:'a',to:'b',kind:'crossing',...extra});

ok('regra resolve do control, legado sinalizado e fail-closed',()=>{
  assert.equal(regraControleTravessia(edge({signal_group:'ped',
    control:ctl('wait_signal_phase',{signal_group:'ped',
      control_type:'signalized_adaptation_candidate'})})).rule,'wait_signal_phase');
  const gap=regraControleTravessia(edge({signal_group:null,
    crossing_time_min_s:12,control:ctl('gap_acceptance')}));
  assert.equal(gap.rule,'gap_acceptance');assert.equal(gap.crossing_time_min_s,12);
  // Sem control e sem grupo: NÃO vira gap por omissão.
  const sem=regraControleTravessia(edge({signal_group:null}));
  assert.equal(sem.rule,'do_not_cross');assert.equal(sem.valido,false);
  // Contradições fecham: brecha com grupo, espera sem grupo, brecha sem tempo.
  assert.equal(regraControleTravessia(edge({signal_group:'ped',
    crossing_time_min_s:12,control:ctl('gap_acceptance')})).rule,'do_not_cross');
  assert.equal(regraControleTravessia(edge({signal_group:null,
    control:ctl('wait_signal_phase',{signal_group:'ped'})})).rule,'do_not_cross');
  assert.equal(regraControleTravessia(edge({signal_group:null,
    control:ctl('gap_acceptance')})).motivo,'control-brecha-sem-tempo-minimo');
  assert.equal(regraControleTravessia(edge({signal_group:null,
    control:ctl('do_not_cross',{control_type:'unknown_fail_closed'})})).rule,'do_not_cross');
  // Legado declarado continua: slice sinalizado e exige_trafego_livre antigo.
  assert.equal(regraControleTravessia(edge({signal_group:'ped'})).source,'legado-signal-group');
  const slice=grafoDoSliceUrbano({crossing:{points:[[0,0,0],[10,0,0]]}});
  const trav=slice.edges.find(e=>e.kind==='crossing');
  assert.equal(regraControleTravessia(trav).source,'control');
  assert.equal(trav.crossing_time_min_s,12);
});

ok('brecha: ETA ao corredor >= crossing_time_min_s',()=>{
  const a=[0,0,0],b=[0,0,10],tempo={tempoMinimoS:12};
  // Aproximando pelo eixo da via: 40 m a 5 m/s = ETA 8 s < 12, segura.
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[-40,0,5],speed:5,heading:[1,0,0]}],tempo),false);
  // 70 m a 5 m/s = ETA 14 s >= 12, aceita.
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[-70,0,5],speed:5,heading:[1,0,0]}],tempo),true);
  // Trajetória que não cruza o corredor não bloqueia.
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[-40,0,25],speed:5,heading:[1,0,0]}],tempo),true);
  // Já passou e se afasta: não bloqueia. Parado cede.
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[10,0,5],speed:3,heading:[1,0,0]}],tempo),true);
  assert.equal(brechaAceitavelTravessia(a,b,
    [{p:[1,0,5],speed:0,heading:[1,0,0]}],tempo),true);
  // Sem heading não prova brecha no entorno imediato.
  assert.equal(brechaAceitavelTravessia(a,b,[{p:[20,0,5],speed:2}],tempo),false);
  assert.equal(brechaAceitavelTravessia(a,b,[{p:[40,0,5],speed:2}],tempo),true);
  // Sem tempo declarado, volta à regra legada do corredor.
  assert.equal(brechaAceitavelTravessia(a,b,[{p:[10,0,5],speed:2}]),true);
});

function grafoGap(){
  return {schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',
    nodes:[{id:'a',position:[0,0,0]},{id:'b',position:[0,0,5]},
      {id:'c',position:[0,0,15]},{id:'d',position:[0,0,20]}],
    edges:[{id:'calc-a',from:'a',to:'b',kind:'sidewalk'},
      {id:'trav',from:'b',to:'c',kind:'crossing',signal_group:null,
        crossing_time_min_s:12,espera_observacao_s:2,exige_trafego_livre:true,
        control:ctl('gap_acceptance')},
      {id:'calc-b',from:'c',to:'d',kind:'sidewalk'}],
    spawns:[]};
}

ok('NPC gap: observa uma vez, espera brecha, entra sem teleporte',()=>{
  const npc=new NPCGrafo(grafoGap(),{origem:'a',destino:'d',speed:1.35});
  const estados=new Map();let t=0,maxPasso=0,antes=npc.p.slice(),motivo=null;
  // Carro aproximando com ETA < 12 s até 12 s; depois some (brecha abre).
  while(!npc.done&&t<120){
    const cars=t<12?[{p:[-40,0,10],speed:5,heading:[1,0,0]}]:[];
    const s=npc.update(.1,{cars});
    estados.set(s.estado,(estados.get(s.estado)??0)+.1);
    if(s.estado==='aguardando-trafego')motivo=s.motivoEspera;
    assert.equal(s.regraControle,s.edge==='trav'?'gap_acceptance':s.regraControle);
    maxPasso=Math.max(maxPasso,Math.hypot(s.position[0]-antes[0],s.position[2]-antes[2]));
    antes=s.position.slice();t+=.1;
  }
  assert.equal(npc.done,true);
  assert.ok(Math.abs((estados.get('aguardando-observacao')??0)-2)<.25,
    JSON.stringify([...estados]));
  assert.ok((estados.get('aguardando-trafego')??0)>0,JSON.stringify([...estados]));
  assert.equal(motivo,'brecha-insuficiente');
  assert.ok(maxPasso<=.14,`passo ${maxPasso}`);
});

ok('do_not_cross não roteia; alternativa é usada, sem alternativa sem rota',()=>{
  const g=grafoGap();
  g.edges[1].control=ctl('do_not_cross',{control_type:'unknown_fail_closed'});
  g.nodes.push({id:'e',position:[10,0,10]});
  g.edges.push({id:'desvio-a',from:'b',to:'e',kind:'sidewalk'},
    {id:'desvio-b',from:'e',to:'c',kind:'sidewalk'});
  const rota=new GrafoNPC(g).rota('a','d');
  assert.ok(rota);assert.ok(!rota.edges.some(e=>e.id==='trav'));
  const semDesvio=grafoGap();
  semDesvio.edges[1].control=ctl('do_not_cross',{control_type:'unknown_fail_closed'});
  assert.equal(new GrafoNPC(semDesvio).rota('a','d'),null);
  assert.ok(validarGrafoNPC(semDesvio).avisos.some(a=>a.includes('do_not_cross')));
});

ok('rede calçada sem control válido cai para fallback declarado',()=>{
  const node=(id,x,z,kind='corner',extra={})=>({id,position:[x,0,z],kind,...extra});
  const doc={schema:'boas/sidewalk-network-v1',status:'candidate',approved:false,
    coordinate_space:'X,Z,-Y',
    nodes:[node('p:a',0,0,'bus-stop-platform',{stop_id:'a'}),
      node('c:a',5,0),node('c:b',5,10),
      node('p:b',0,10,'bus-stop-platform',{stop_id:'b'})],
    edges:[{id:'e0',from:'p:a',to:'c:a',kind:'sidewalk',length_m:5},
      {id:'e1',from:'c:a',to:'c:b',kind:'crossing',length_m:10,
        crossing_id:'x',signal_group:null},
      {id:'e2',from:'c:b',to:'p:b',kind:'sidewalk',length_m:5}],
    stops:[{stop_id:'a',pedestrian_node_id:'p:a'},
      {stop_id:'b',pedestrian_node_id:'p:b'}],
    validation:{paradas_todas_alcancaveis:true}};
  const v=validarRedeCalcada(doc);
  assert.equal(v.ok,false);assert.match(v.erros.join(';'),/sem control válido/);
  const f=prepararFonteCalcada({doc,config:{crossing:{points:[[0,0,0],[10,0,0]]}}});
  assert.equal(f.fonte,'slice-urbano');assert.match(f.motivo,/inválida/);
  // Com control gap + tempo, a mesma rede entra com a regra declarada.
  doc.edges[1].crossing_time_min_s=12;doc.edges[1].ped_phase_min_s=null;
  doc.edges[1].control=ctl('gap_acceptance');
  const v2=validarRedeCalcada(doc);
  assert.equal(v2.ok,true,v2.erros.join(';'));
  assert.deepEqual(v2.travessias_por_regra,
    {wait_signal_phase:0,gap_acceptance:1,do_not_cross:0});
  // Gap carregando fase ped é contradição dura.
  doc.edges[1].ped_phase_min_s=12;
  assert.equal(validarRedeCalcada(doc).ok,false);
});

// Rede real do pipeline, quando o teste roda dentro do repo.
const realUrl=new URL('../public/data/sidewalk-network.json',import.meta.url);
if(existsSync(realUrl)){
  const doc=JSON.parse(readFileSync(realUrl,'utf8'));
  const v=validarRedeCalcada(doc);
  assert.equal(v.ok,true,v.erros.join(';'));
  assert.deepEqual(v.travessias_por_regra,
    {wait_signal_phase:1,gap_acceptance:9,do_not_cross:0});
  const f=prepararFonteCalcada({doc,
    config:{crossing:{points:[[0,0,0],[10,0,0]]}},quantidade:6});
  assert.equal(f.fonte,'rede-calcada');
  assert.deepEqual(f.resumo.travessias_por_regra,v.travessias_por_regra);
  const regras=f.grafo.edges.filter(e=>e.kind==='crossing')
    .map(e=>regraControleTravessia(e));
  assert.ok(regras.every(r=>r.source==='control'&&r.valido));
  assert.ok(regras.filter(r=>r.rule==='gap_acceptance')
    .every(r=>r.crossing_time_min_s>=5&&r.crossing_time_min_s<=7)); // brecha recalibrada c/ cedencia do carro
  console.log('rede real regras',JSON.stringify(v.travessias_por_regra),
    'brechas_s',regras.filter(r=>r.rule==='gap_acceptance')
      .map(r=>r.crossing_time_min_s).join(','));
  n++;console.log('ok',n,'rede real: 1 wait + 9 gap declarados, nenhum inferido');
}else{
  console.log('rede real ausente neste checkout (teste sintético apenas)');
}
console.log(`${n}/${n} verdes`);
