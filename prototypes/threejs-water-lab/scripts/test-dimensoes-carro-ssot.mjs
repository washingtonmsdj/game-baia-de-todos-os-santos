// V8: largura do carro vem do asset (dimensions_m), nunca hardcoded
// na simulação. Número solto (só comprimento) reprova nomeado.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {UrbanSimulation,resolverDimensoesCarro}
  from '../src/simulation/urban.js';
import {prepararRedeAutoralTrafego}
  from '../src/simulation/redeAutoralTrafego.js';

const dimsAsset=JSON.parse(readFileSync(
  new URL('../public/assets/vehicles/car-v14.json',import.meta.url),
  'utf8')).dimensions_m;
assert.deepEqual(resolverDimensoesCarro(dimsAsset),
  {largura:dimsAsset[0],altura:dimsAsset[1],comprimento:dimsAsset[2]});
assert.deepEqual(resolverDimensoesCarro({largura:2,comprimento:5}),
  {largura:2,altura:null,comprimento:5});
// Teto exato segue valido (veiculo grande nao e dado absurdo).
assert.deepEqual(resolverDimensoesCarro({largura:2.6,altura:4,comprimento:30}),
  {largura:2.6,altura:4,comprimento:30});
for(const invalido of [undefined,null,4.8,{},[2.05],{largura:0,comprimento:5},
  {largura:2,comprimento:-1},
  // >0 aceitava Infinity/string/boolean: comprimento infinito fazia
  // carrosSobrepostos true a 1 km e gap de cedencia -Infinity.
  [Infinity,1.5,4.8],[1.8,Infinity,4.8],[1.8,1.5,Infinity],
  {largura:'1.8',comprimento:4.8},{largura:true,comprimento:4.8},
  {largura:1.8,altura:NaN,comprimento:4.8},
  // Finito absurdo tinha o mesmo efeito do Infinity (sobreposicao a
  // 10 km) e mm gravado como m passava: teto de sanidade reprova.
  [1e308,1.5,4.8],[1.8,1e308,4.8],[1.8,1.5,1e308],
  {largura:1800,comprimento:4800}])
  assert.throws(()=>resolverDimensoesCarro(invalido),/sem default/,
    `inválido deveria reprovar: ${JSON.stringify(invalido)}`);

const config={status:'terrain_review',junction:[0,0,0],
  routes:[{id:'main',signal_group:'main',speed_m_s:8,
    points:[[-40,0,-20],[40,0,-20],[40,0,-28],[-40,0,-28],[-40,0,-20]]}],
  signals:[{group:'main',stop_position:[0,0,-20]}],
  phases:[{name:'main',group:'main',seconds:5}],
  crossing:{points:[[0,0,-4],[0,0,4]]}};
assert.throws(()=>new UrbanSimulation(config,4.8),/sem default/);
const sim=new UrbanSimulation(config,dimsAsset);
assert.equal(sim.carWidth,dimsAsset[0]);
assert.equal(sim.carLength,dimsAsset[2]);
assert.deepEqual(sim.snapshot().dimensoesCarro,
  {largura:dimsAsset[0],altura:dimsAsset[1],comprimento:dimsAsset[2]});

// Overlap usa a largura injetada: centros a 2,8 m lado a lado não
// tocam com a largura do asset, tocam com carro largo de 3 m.
const a={p:[0,0,0],direction:[1,0,0]},b={p:[0,0,2.8],direction:[1,0,0]};
assert.equal(sim.carrosSobrepostos(a,b),false);
const simLargo=new UrbanSimulation(config,{largura:3,comprimento:5.125});
assert.equal(simLargo.carrosSobrepostos(a,b),true);

// Faixas estreitas: limiar é a largura injetada; sem injeção, null.
const lane=(id,x,width_m)=>({id,width_m,speed_m_s:8,
  points:[[x,0,0],[x,0,50]]});
// Extremos no depart/join das faixas (gate do adaptador): fim da
// faixa de origem -> inicio da faixa de destino.
const xFaixa={A:0,B:10,C:20};
const conn=(id,from_lane,to_lane)=>({id,from_lane,to_lane,
  points:[[xFaixa[from_lane],0,50],[xFaixa[to_lane],0,0]],
  depart_before_end_m:0,join_after_start_m:0});
const doc={approved:false,road_network:{role:'traffic',
  lanes:[lane('A',0,2.5),lane('B',10,1.8),lane('C',20,3.2)],
  connectors:[conn('AB','A','B'),conn('BA','B','A'),
    conn('BC','B','C'),conn('CB','C','B')]}};
const semLargura=prepararRedeAutoralTrafego(doc);
assert.equal(semLargura.resumo.faixasEstreitas,null);
assert.equal(semLargura.resumo.larguraCarroReferenciaM,null);
const comLargura=prepararRedeAutoralTrafego(doc,
  {larguraCarroM:dimsAsset[0]});
assert.equal(comLargura.resumo.faixasEstreitas,1); // só a de 1,8 m
assert.equal(comLargura.resumo.larguraCarroReferenciaM,dimsAsset[0]);
assert.ok(prepararRedeAutoralTrafego(doc,{larguraCarroM:0}).erro);
console.log('dimensoes-carro-ssot OK');
