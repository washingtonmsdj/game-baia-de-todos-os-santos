import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extrairCorredor} from '../src/minimapaCorredor.js';
import {extrairEtapas,criarEstadoObjetivo,avancarObjetivo,
  criarObjetivoTutorial} from '../src/objetivoTutorial.js';
let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',nome);};
const config={status:'terrain_review',spawn:[-16.28,68.359,84.76],junction:[-23.46,66.25,99.9],
  crossing:{id:'slice-crossing-chile',a:[-19.67,66.65,88.43],b:[-12.33,66.68,95.22]},
  routes:[{id:'chile',points:[[-23.46,66.2,99.9],[15.47,69.56,56.79]]}]};
const rede={status:'terrain_review',junction:config.junction,
  nodes:[{id:'1',position:config.junction},{id:'2',position:[15.47,69.56,56.79]}],
  edges:[{id:'way-1',from:'1',to:'2'}],
  crossings:[{id:'slice-crossing-chile',points:[config.crossing.a,config.crossing.b]}],
  signals:[{group:'main',position:[-34.57,66.25,106.18]},
           {group:'side',position:[80,68,40]}]};
const corredor=extrairCorredor(config,rede);
const pos=id=>{const m=corredor.marcos.find(m=>m.id===id);return [m.x,0,m.z];};

ok('etapas so de marcos reais: olhar, juncao, sinal perto, retorno',()=>{
  const {etapas,omitidas,motivo}=extrairEtapas(corredor);
  assert.equal(motivo,null);assert.deepEqual(omitidas,[]);
  assert.deepEqual(etapas.map(e=>e.id),['olhar','juncao','sinal','retorno']);
  // Sinal main (perto da juncao) vence o side distante; nada inventado.
  assert.equal(etapas[2].marcoId,'sinal-main');
  assert.equal(etapas[3].marcoId,'spawn');
  assert.ok(etapas.every(e=>!/Lacerda|Cairu|Mercado/.test(e.titulo)));
});
ok('tutorial olhar conclui por giro ou por andar, nao parado',()=>{
  let est=criarEstadoObjetivo(corredor);
  let s=avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:1000});
  assert.equal(s.etapa.id,'olhar');assert.equal(s.indice,1);assert.equal(s.total,4);
  s=avancarObjetivo(est,{jogador:config.spawn,headingRad:0.2,agoraMs:2000});
  assert.equal(s.etapa.id,'olhar'); // giro pequeno nao conclui
  s=avancarObjetivo(est,{jogador:config.spawn,headingRad:0.6,agoraMs:3000});
  assert.equal(s.etapa.id,'juncao');assert.deepEqual(s.concluidas,['olhar']);
  est=criarEstadoObjetivo(corredor);
  avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:0});
  s=avancarObjetivo(est,{jogador:[config.spawn[0]+3.5,0,config.spawn[2]],headingRad:0,agoraMs:1000});
  assert.equal(s.etapa.id,'juncao');
});
ok('ida e volta completa na ordem, distancia/direcao do alvo',()=>{
  const est=criarEstadoObjetivo(corredor);
  avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:0});
  let s=avancarObjetivo(est,{jogador:config.spawn,headingRad:1,agoraMs:1000});
  assert.equal(s.etapa.id,'juncao');
  assert.ok(Math.abs(s.distanciaM-16.7)<0.6);assert.ok(s.direcao);
  s=avancarObjetivo(est,{jogador:pos('juncao'),headingRad:1,agoraMs:2000});
  assert.equal(s.etapa.id,'sinal');assert.ok(s.distanciaM>5);
  s=avancarObjetivo(est,{jogador:pos('sinal-main'),headingRad:1,agoraMs:3000});
  assert.equal(s.etapa.id,'retorno');
  s=avancarObjetivo(est,{jogador:config.spawn,headingRad:1,agoraMs:4000});
  assert.equal(s.concluido,true);assert.equal(s.progresso,1);
  assert.deepEqual(s.concluidas,['olhar','juncao','sinal','retorno']);
  assert.equal(s.duracaoMs,4000);assert.match(s.dica,/concluídas/);
});
ok('nao pula etapa: estar no sinal nao conclui a juncao',()=>{
  const est=criarEstadoObjetivo(corredor);
  avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:0});
  avancarObjetivo(est,{jogador:config.spawn,headingRad:1,agoraMs:1});
  const s=avancarObjetivo(est,{jogador:pos('sinal-main'),headingRad:1,agoraMs:2});
  assert.equal(s.etapa.id,'juncao');assert.deepEqual(s.concluidas,['olhar']);
});
ok('dica do sinal honesta: sem trafego, aguardando, verde',()=>{
  const est=criarEstadoObjetivo(corredor);
  avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:0});
  avancarObjetivo(est,{jogador:config.spawn,headingRad:1,agoraMs:1});
  let s=avancarObjetivo(est,{jogador:pos('juncao'),headingRad:1,agoraMs:2});
  assert.match(s.dica,/Tráfego pausado/);
  s=avancarObjetivo(est,{jogador:pos('juncao'),headingRad:1,trafego:true,sinalPedestre:false,agoraMs:3});
  assert.match(s.dica,/Aguarde o verde/);
  s=avancarObjetivo(est,{jogador:pos('juncao'),headingRad:1,trafego:true,sinalPedestre:true,agoraMs:4});
  assert.match(s.dica,/Verde de pedestres/);
});
ok('sem marcos suficientes nao finge objetivo',()=>{
  const vazio=extrairCorredor({},null);
  assert.equal(extrairEtapas(vazio).etapas.length,0);
  const s=avancarObjetivo(criarEstadoObjetivo(vazio),{jogador:config.spawn,headingRad:0});
  assert.equal(s.enabled,false);assert.match(s.motivo,/sem marco/);
  const soInicio=extrairCorredor({spawn:config.spawn},null);
  const r=extrairEtapas(soInicio);
  assert.equal(r.etapas.length,0);assert.deepEqual(r.omitidas,['juncao','sinal']);
  const semJogador=avancarObjetivo(criarEstadoObjetivo(corredor),{});
  assert.equal(semJogador.enabled,false);assert.match(semJogador.motivo,/sem posição/);
});
ok('teleporte nao conta distancia percorrida',()=>{
  const est=criarEstadoObjetivo(corredor);
  avancarObjetivo(est,{jogador:config.spawn,headingRad:0,agoraMs:0});
  let s=avancarObjetivo(est,{jogador:[config.spawn[0]+2,0,config.spawn[2]],headingRad:0,agoraMs:1});
  assert.ok(Math.abs(s.distanciaPercorridaM-2)<1e-9);
  s=avancarObjetivo(est,{jogador:[500,0,500],headingRad:0,agoraMs:2});
  assert.ok(Math.abs(s.distanciaPercorridaM-2)<1e-9);
});
ok('componente atualiza painel/dataset, alterna e reseta',()=>{
  const els={titulo:{textContent:''},texto:{textContent:''},dica:{textContent:''},
    barra:{style:{}}};
  const el={hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s.includes('titulo')?els.titulo:s.includes('texto')?els.texto
      :s.includes('dica')?els.dica:els.barra};
  const o=criarObjetivoTutorial(el,{corredor});
  let s=o.update({jogador:config.spawn,headingRad:0,agoraMs:0});
  assert.equal(el.dataset.etapa,'olhar');assert.match(els.texto.textContent,/Olhe ao redor/);
  s=o.update({jogador:config.spawn,headingRad:1,agoraMs:1000});
  assert.equal(el.dataset.etapa,'juncao');assert.equal(el.dataset.indice,'2');
  assert.match(els.texto.textContent,/Junção — 17 m/);
  assert.equal(els.barra.style.width,'25%');
  o.toggle();assert.equal(el.hidden,true);assert.equal(o.snapshot().visible,false);
  o.toggle();assert.equal(el.hidden,false);
  s=o.reset();assert.equal(s.etapa.id,'olhar');assert.deepEqual(s.concluidas,[]);
});
ok('contrato main/index/css',()=>{
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
  assert.match(index,/id="objetivo-tutorial"/);
  assert.match(index,/data-testid="objetivo-tutorial"/);
  assert.match(css,/#objetivo-tutorial/);
  assert.match(main,/criarObjetivoTutorial/);assert.match(main,/objetivo\.update/);
  assert.match(main,/objetivo:objetivo\.snapshot\(\)/);assert.match(main,/KeyO/);
});
console.log(`${n}/${n} testes do objetivo/tutorial verdes`);
