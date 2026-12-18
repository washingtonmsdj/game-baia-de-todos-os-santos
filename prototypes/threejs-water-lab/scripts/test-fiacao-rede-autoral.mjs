// Fiação tráfego/pedestres rede autoral (nº 11+12): decisão única
// fail-closed que o main consome — gates, fallback declarado, clamp
// de ?carros, groundY e simulação integrada curta headless.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolverRedeAutoral,quantidadeCarrosAutoral}
  from '../src/simulation/fiacaoRedeAutoral.js';
import {UrbanSimulation} from '../src/simulation/urban.js';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};
const ler=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const ruasDoc=ler('../public/data/authored-streets/network/global.json');
const config=ler('../public/data/urban_slice.json');
const slice=ler('../public/data/road-network.json');
const marcosDoc=ler('../public/data/marcos.json');
const fixture=ler('../fixtures/urban_slice.routes.json');
const base={ruasOptIn:true,trafficEnabled:true,ruasDoc,ruasFonte:'rede',
  config,sinais:slice.signals,junction:slice.junction,marcosDoc};

ok('quantidadeCarros: padrão 8, clamp 1..24 e inválido declarados',()=>{
  assert.equal(quantidadeCarrosAutoral(null).efetivo,8);
  assert.deepEqual(quantidadeCarrosAutoral('99'),
    {efetivo:24,pedido:99,clamp:{pedido:99,efetivo:24,teto:24}});
  assert.equal(quantidadeCarrosAutoral('0').efetivo,1);
  assert.equal(quantidadeCarrosAutoral('x').clamp.motivo,'carros-invalido');
  assert.deepEqual(quantidadeCarrosAutoral(12),
    {efetivo:12,pedido:12,clamp:null});
  assert.deepEqual(quantidadeCarrosAutoral('12'),
    {efetivo:12,pedido:12,clamp:null});
  // Coagido não vira população: true->[1 carro], [12]->12 e objeto
  // valueOf idem; Symbol lançava em vez de inválido declarado.
  for(const bruto of [true,false,[],[12],{valueOf:()=>12},10n,Symbol('x')]){
    const q=quantidadeCarrosAutoral(bruto);
    assert.equal(q.efetivo,8,String(typeof bruto));
    assert.equal(q.clamp.motivo,'carros-invalido',String(typeof bruto));
  }
});

ok('sem opt-in: nada liga, resumo declara modo null',()=>{
  const r=resolverRedeAutoral(base);
  assert.equal(r.configViagem,null);
  assert.equal(r.fontePedonal,null);
  assert.equal(r.resumo.viagem.fonte,null);
});

ok('gates fail-closed: corredor/sem ruas/traffic desligado',()=>{
  for(const [extra,motivo] of [
    [{ruasFonte:'corredor'},'ruas-sem-rede-global:corredor'],
    [{ruasOptIn:false},'ruas-sem-opt-in'],
    // Booleano coagido não liga gate declarado desligado.
    [{ruasOptIn:'false'},'ruas-sem-opt-in'],
    [{ruasOptIn:1},'ruas-sem-opt-in'],
    [{trafficEnabled:false},'traffic-desligado'],
    [{trafficEnabled:'false'},'traffic-desligado'],
    [{trafficEnabled:[]},'traffic-desligado']]){
    const r=resolverRedeAutoral({...base,viagem:'autoral',...extra});
    assert.equal(r.configViagem,null,motivo);
    assert.equal(r.resumo.viagem.fonte,'fallback-tours');
    assert.equal(r.resumo.viagem.motivo,motivo);
    assert.equal(r.resumo.viagem.approved,false);
  }
  const fallback={fonte:'slice',motivo:null,resumo:{}};
  const r=resolverRedeAutoral({...base,npc:'autoral',
    ruasFonte:'corredor',fallbackPedonal:fallback});
  assert.equal(r.fontePedonal.fonte,'slice');
  assert.match(r.fontePedonal.motivo,/ruas-sem-rede-global:corredor/);
  assert.equal(r.fontePedonal.resumo.autoralRecusada.recusada,true);
  // Idem no npc: ruasOptIn coagido cai no fallback declarado.
  const r2=resolverRedeAutoral({...base,npc:'autoral',
    ruasOptIn:'false',fallbackPedonal:fallback});
  assert.equal(r2.fontePedonal.fonte,'slice');
  assert.match(r2.fontePedonal.motivo,/ruas-sem-opt-in/);
});

let resolvido;
ok('viagem+npc autoral sobre global.json: config e fonte prontas',()=>{
  resolvido=resolverRedeAutoral({...base,viagem:'autoral',
    npc:'autoral',carros:'8',
    groundAmostrador:(x,z)=>null});
  assert.equal(resolvido.resumo.viagem.fonte,'viagem-od-rede-autoral');
  assert.equal(resolvido.configViagem.viagens.length,8);
  assert.equal(resolvido.configViagem.cedenciaCrossings.length,492);
  assert.equal(resolvido.resumo.viagem.cedencia.comConflito,448);
  assert.equal(typeof resolvido.configViagem.planejarProximaViagem,
    'function');
  assert.equal(typeof resolvido.configViagem.groundYNPC,'function');
  assert.equal(resolvido.fontePedonal.fonte,'rede-autoral');
  assert.equal(resolvido.fontePedonal.resumo.rotinasNPC.aplicadas,4);
  assert.equal(resolvido.fontePedonal.resumo.groundY.ligado,true);
});

ok('sim integrada 60 s: carros OD + NPC autoral com rotina/groundY',()=>{
  const fases=[{name:'Chile',group:'main',seconds:14},
    {name:'Amarelo',group:'mainAmber',seconds:3},
    {name:'Limpeza',group:'allRed',seconds:2},
    {name:'Vassouras',group:'side',seconds:12},
    {name:'Amarelo',group:'sideAmber',seconds:3},
    {name:'Limpeza',group:'allRed',seconds:2},
    {name:'Travessia',group:'ped',seconds:12},
    {name:'Limpeza ped',group:'allRed',seconds:3}];
  const sim=new UrbanSimulation(
    {signals:slice.signals,junction:slice.junction,
     crossing:{points:slice.crossings[0].points},phases:fases,
     routes:fixture.routes,...resolvido.configViagem},{comprimento:4.8,largura:2.05},resolvido.fontePedonal);
  assert.equal(sim.modoViagem,true);
  assert.equal(sim.cars.length,8);
  assert.equal(sim.pedestrianSource.fonte,'rede-autoral');
  assert.equal(sim.rotinasNPC.resumo.aplicadas,4);
  assert.ok(sim.rotinaAplicada.slice(0,4).every(Boolean));
  assert.ok(sim.pedestrians.every(p=>typeof p.npc.groundY==='function'));
  // Pré-filtro: só travessias em rota viva, muito abaixo das 492.
  assert.ok(sim.cedenciaResumo.naRotaViva>0,sim.cedenciaResumo.naRotaViva);
  assert.ok(sim.cedenciaResumo.naRotaViva<492,sim.cedenciaResumo.naRotaViva);
  for(let i=0;i<3600;i++)sim.update(1/60,null);
  const snap=sim.snapshot();
  assert.equal(snap.cedencia.total,492);
  // Com npc+viagem autorais, o conflito vem da fonte pedonal (antes a
  // dedup descartava os extras e comConflito ficava 0, pré-filtro morto).
  assert.equal(snap.cedencia.comConflito,448);
  assert.equal(snap.cedencia.semConflito,44);
  assert.ok(snap.cars.every(c=>c.position.every(Number.isFinite)));
  assert.ok(snap.pedestrians.every(p=>p.position.every(Number.isFinite)));
  console.log('   naRotaViva',sim.cedenciaResumo.naRotaViva,
    'groundY',JSON.stringify(resolvido.fontePedonal.resumo.groundY));
});
ok('dimensões inválidas declaradas no resumo, não engolidas',()=>{
  const r=resolverRedeAutoral({...base,viagem:'autoral',
    dimensoesCarro:{largura:-1,comprimento:4.8}});
  assert.equal(r.resumo.viagem.dimensoesCarro,null);
  assert.match(r.resumo.viagem.dimensoesErro,/dimensoes do carro/);
  assert.equal(r.resumo.viagem.rede.faixasEstreitas,null);
});
ok('opções null = padrão declarado (sem opt-in, sem lançar)',()=>{
  assert.deepEqual(resolverRedeAutoral(null),resolverRedeAutoral({}));
});
ok('getter hostil nas opções/fallback vale padrão, são ao lado fica',()=>{
  // viagem ilegível vale ausente; npc são segue pedindo autoral e o
  // fallback com chave hostil degrada sem lançar, motivo fundido.
  const r=resolverRedeAutoral({get viagem(){throw new Error('boom');},
    npc:'autoral',ruasOptIn:false,
    fallbackPedonal:{fonte:'slice',resumo:{a:1},
      get extra(){throw new Error('boom2');}}});
  assert.equal(r.resumo.viagem.modo,null);
  assert.equal(r.resumo.npc.modo,'autoral');
  assert.equal(r.fontePedonal.fonte,'slice');
  assert.equal(r.fontePedonal.resumo.a,1);
  assert.equal(r.fontePedonal.resumo.autoralRecusada.motivo,'ruas-sem-opt-in');
  assert.match(r.fontePedonal.motivo,/fallback slice/);
  // Getter mutante é lido uma única vez: o valor validado é o usado.
  let leituras=0;
  const m=resolverRedeAutoral({get npc(){leituras++;
    return leituras===1?'autoral':'x';},ruasOptIn:false,
    fallbackPedonal:{fonte:'slice',resumo:{}}});
  assert.equal(leituras,1);
  assert.equal(m.resumo.npc.modo,'autoral');
});
console.log(`test-fiacao-rede-autoral ${n}/${n} OK`);
