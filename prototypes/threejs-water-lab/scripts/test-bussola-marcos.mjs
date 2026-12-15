import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extrairCorredor} from '../src/minimapaCorredor.js';
import {normalizarAngulo,rumoGraus,pontoCardeal,direcaoRelativa,
  estadoBussola,desenharBussola,criarBussolaMarcos} from '../src/bussolaMarcos.js';
let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',nome);};
const config={status:'terrain_review',spawn:[-16.28,68.359,84.76],junction:[-23.46,66.25,99.9],
  crossing:{id:'slice-crossing-chile',a:[-19.67,66.65,88.43],b:[-12.33,66.68,95.22]},
  routes:[{id:'chile',points:[[-23.46,66.2,99.9],[15.47,69.56,56.79],[89.17,68.42,44.1]]}]};
const rede={status:'terrain_review',junction:config.junction,
  nodes:[{id:'1',position:[-23.46,66.2,99.9]},{id:'2',position:[89.17,68.42,44.1]}],
  edges:[{id:'way-1',from:'1',to:'2'}],
  crossings:[{id:'slice-crossing-chile',points:[config.crossing.a,config.crossing.b]}],
  signals:[{group:'main',position:[-34.57,66.25,106.18]}]};
const corredor=extrairCorredor(config,rede);

ok('rumo e cardeal: 0 norte, pi/2 leste, negativo normaliza',()=>{
  assert.equal(rumoGraus(0),0);assert.equal(pontoCardeal(0),'N');
  assert.equal(Math.round(rumoGraus(Math.PI/2)),90);assert.equal(pontoCardeal(90),'L');
  assert.equal(Math.round(rumoGraus(-Math.PI/2)),270);assert.equal(pontoCardeal(270),'O');
  assert.equal(pontoCardeal(180),'S');assert.equal(pontoCardeal(225),'SO');
  assert.ok(Math.abs(normalizarAngulo(Math.PI*1.5)+Math.PI/2)<1e-9);
  assert.equal(rumoGraus(null),null);assert.equal(pontoCardeal(null),null);
});
ok('direcao relativa em portugues',()=>{
  assert.equal(direcaoRelativa(0),'à frente');
  assert.equal(direcaoRelativa(40),'à frente à direita');
  assert.equal(direcaoRelativa(-90),'à esquerda');
  assert.equal(direcaoRelativa(150),'atrás à direita');
  assert.equal(direcaoRelativa(179),'atrás');
});
ok('marcos reais do dado com distancia e rumo, sem inventar',()=>{
  const e=estadoBussola(corredor,{jogador:config.spawn,headingRad:0});
  assert.equal(e.enabled,true);assert.equal(e.cardeal,'N');
  assert.deepEqual(e.marcos.map(m=>m.id).sort(),['juncao','sinal-main','spawn']);
  const juncao=e.marcos.find(m=>m.id==='juncao');
  // Juncao fica a sudoeste do spawn: rumo entre 180 e 270, ~16,7 m.
  assert.ok(juncao.rumoGraus>180&&juncao.rumoGraus<270);
  assert.ok(Math.abs(juncao.distanciaM-16.7)<0.6);
  assert.equal(e.maisProximo,'spawn'); // jogador sobre o Inicio
});
ok('janela da faixa: marco atras fica fora e e declarado',()=>{
  const e=estadoBussola(corredor,{jogador:config.spawn,headingRad:0});
  // Olhando para o norte, juncao e sinal (sudoeste) fora da janela de 75.
  assert.ok(e.foraDaVista.includes('juncao')&&e.foraDaVista.includes('sinal-main'));
  assert.ok(e.naVista.includes('spawn'));
  const virado=estadoBussola(corredor,{jogador:config.spawn,headingRad:Math.PI});
  assert.equal(virado.cardeal,'S');
  assert.ok(virado.naVista.includes('juncao'));
  const juncao=virado.marcos.find(m=>m.id==='juncao');
  assert.ok(Math.abs(juncao.relativoGraus)<75&&juncao.xRelativo>=-1&&juncao.xRelativo<=1);
});
ok('sem dado/sem jogador/sem rumo nao finge bussola',()=>{
  assert.equal(estadoBussola(extrairCorredor({},null),{jogador:config.spawn,headingRad:0}).enabled,false);
  assert.match(estadoBussola(corredor,{headingRad:0}).motivo,/sem posição/);
  assert.match(estadoBussola(corredor,{jogador:config.spawn}).motivo,/sem rumo/);
  assert.equal(desenharBussola({},estadoBussola(corredor,{}),360,48),false);
});
ok('desenho rotula cardeais e marcos na vista',()=>{
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},
    stroke(){},arc(){},fill(){},save(){},translate(){},rotate(){},closePath(){},restore(){},
    fillText:t=>textos.push(t)};
  const e=estadoBussola(corredor,{jogador:config.spawn,headingRad:Math.PI});
  assert.equal(desenharBussola(ctx,e,360,48),true);
  assert.ok(textos.includes('S'));
  assert.ok(textos.some(t=>/^Junção \d+m$/.test(t)));
});
ok('componente atualiza dataset/rotulo e alterna visibilidade',()=>{
  const rotulo={textContent:''};
  const el={hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s==='canvas'?null:rotulo};
  const b=criarBussolaMarcos(el,{corredor});
  const e=b.update({jogador:config.spawn,headingRad:Math.PI});
  assert.equal(e.cardeal,'S');assert.equal(el.dataset.cardeal,'S');
  assert.equal(el.dataset.rumo,'180');assert.equal(el.dataset.maisProximo,'spawn');
  assert.match(rotulo.textContent,/rumo 180° S/);
  assert.match(rotulo.textContent,/Início a 0 m/);
  b.toggle();assert.equal(el.hidden,true);assert.equal(b.snapshot().visible,false);
  b.toggle();assert.equal(el.hidden,false);
});
ok('rua atual na bussola: nome do dado ou motivo, sem inventar',()=>{
  const rotulo={textContent:''};
  const el={hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s==='canvas'?null:rotulo};
  const comRua={...corredor,ruaAtual:{nome:'Rua Chile',wayId:'231091547',
    distanciaM:3,fonte:'road-graph-candidato'}};
  const b=criarBussolaMarcos(el,{corredor:comRua});
  const e=b.update({jogador:config.spawn,headingRad:0});
  assert.equal(e.ruaAtual.nome,'Rua Chile');
  assert.equal(el.dataset.ruaAtual,'Rua Chile');
  assert.equal(el.dataset.ruaMotivo,'nomeada');
  assert.match(el.attrs['aria-label'],/rua atual Rua Chile/);
  assert.match(rotulo.textContent,/rua atual Rua Chile/);
  const semRua={...corredor,ruaAtual:{nome:null,motivo:'via-sem-nome-no-dado'}};
  const b2=criarBussolaMarcos(el,{corredor:semRua});
  const e2=b2.update({jogador:config.spawn,headingRad:0});
  assert.equal(e2.ruaAtual.nome,null);
  assert.equal(el.dataset.ruaAtual,'sem-nome');
  assert.equal(el.dataset.ruaMotivo,'via-sem-nome-no-dado');
  assert.match(el.attrs['aria-label'],/sem nome de rua/);
});
ok('contrato main/index/css',()=>{
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
  assert.match(index,/id="bussola-marcos"/);assert.match(index,/data-testid="bussola-marcos"/);
  assert.match(css,/#bussola-marcos/);
  assert.match(main,/criarBussolaMarcos/);assert.match(main,/bussola\.update/);
  assert.match(main,/bussola:bussola\.snapshot\(\)/);assert.match(main,/KeyB/);
});
console.log(`${n}/${n} testes da bussola verdes`);
