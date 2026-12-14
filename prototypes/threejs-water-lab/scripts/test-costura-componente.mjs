// Teste da costura componente NPC: overlay funde 22+70 sem aprovar.
import assert from 'node:assert';
import {aplicarOverlayCostura,carregarGrafoPedonalReal,componentesPedonais}
  from '../src/simulation/pedestrianSource.js';

const no=(id,x)=>({id,position:[x,66,0],kind:'sidewalk'});
const grafo={schema:'boas/pedestrian-runtime-v1',coordinate_space:'X,Z,-Y',approved:false,nodes:[no('a',0),no('b',10),no('c',70),no('d',80)],
  edges:[{id:'e1',from:'a',to:'b'},{id:'e2',from:'c',to:'d'}]};
const overlay={schema:'boas/pedestrian-stitch-overlay-v1',approved:false,
  edges:[{id:'way-1321755864-seg-7',from:'b',to:'c',kind:'sidewalk',
    points:[[10,66,0],[40,66.5,0],[70,66,0]],length_m:60,approved:false}]};

// 1. funde componentes, approved intacto
let r=aplicarOverlayCostura(grafo,overlay);
assert.equal(r.resumo.aplicada,true);
assert.equal(r.resumo.componentes,1);
assert.equal(r.resumo.maior_componente,4);
assert.equal(r.doc.approved,false);
assert.equal(grafo.edges.length,2); // original intocado

// 2. duplicada recusa
r=aplicarOverlayCostura(r.doc,overlay);
assert.equal(r.resumo.aplicada,false);

// 3. endpoint ausente recusa sem snap
r=aplicarOverlayCostura(grafo,{...overlay,edges:[{...overlay.edges[0],to:'zzz'}]});
assert.equal(r.resumo.aplicada,false);

// 4. loader busca overlay ao lado do grafo e declara no resumo
const fetchFn=async url=>({ok:true,json:async()=>url.includes('overlay')?overlay:grafo});
const carregado=await carregarGrafoPedonalReal(fetchFn);
assert.equal(carregado.resumo.costura.aplicada,true);
assert.equal(carregado.doc.edges.length,3);
assert.equal(componentesPedonais(carregado.doc).length,1);

// 5. sem overlay (404), grafo entra como exportado, motivo declarado
const semOverlay=await carregarGrafoPedonalReal(async url=>
  url.includes('overlay')?{ok:false,status:404}:{ok:true,json:async()=>grafo});
assert.equal(semOverlay.resumo.costura.aplicada,false);
assert.equal(semOverlay.doc.edges.length,2);

console.log('5/5');
