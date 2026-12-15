import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extrairCorredor,projetar,estadoMinimapa,desenharMinimapa,criarMinimapaCorredor} from '../src/minimapaCorredor.js';
let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',nome);};
const config={status:'terrain_review',spawn:[-16.28,68.359,84.76],junction:[-23.46,66.25,99.9],
  crossing:{id:'slice-crossing-chile',a:[-19.67,66.65,88.43],b:[-12.33,66.68,95.22]},
  routes:[{id:'chile',points:[[-23.46,66.2,99.9],[15.47,69.56,56.79],[89.17,68.42,44.1],[12.55,66.2,131.51],[-23.46,66.2,99.9]]}]};
const rede={status:'terrain_review',junction:config.junction,
  nodes:[{id:'1',position:[-23.46,66.2,99.9]},{id:'2',position:[89.17,68.42,44.1]}],
  edges:[{id:'way-1',from:'1',to:'2'}],
  crossings:[{id:'slice-crossing-chile',points:[config.crossing.a,config.crossing.b]}],
  signals:[{group:'main',position:[-34.57,66.25,106.18]}]};

ok('extrai ruas da rede, travessia e marcos reais',()=>{
  const c=extrairCorredor(config,rede);
  assert.equal(c.fonte,'road-network');assert.equal(c.linhas.length,2);
  assert.deepEqual(c.marcos.map(m=>m.id),['spawn','juncao','sinal-main']);
  assert.ok(c.bounds.minX<-34&&c.bounds.maxX>89);
});
ok('sem rede cai para rotas do slice, sem inventar rua',()=>{
  const c=extrairCorredor(config,null);
  assert.equal(c.fonte,'rotas-do-slice');assert.equal(c.linhas[0].tipo,'rota');
  assert.ok(c.linhas.some(l=>l.tipo==='travessia'));
});
ok('projecao norte para cima: z menor fica acima',()=>{
  const c=extrairCorredor(config,rede);
  const norte=projetar(c.bounds,0,44,180,180),sul=projetar(c.bounds,0,131,180,180);
  assert.ok(norte.y<sul.y);assert.equal(norte.dentro,true);
});
ok('jogador fora do circuito: marcador preso na borda e declarado',()=>{
  const c=extrairCorredor(config,rede);
  const q=projetar(c.bounds,-500,84,180,180);
  assert.equal(q.dentro,false);assert.equal(q.x,10);
  const e=estadoMinimapa(c,{jogador:[-500,70,84],headingRad:1});
  assert.equal(e.jogador.dentro,false);assert.equal(e.status,'terrain_review');
});
ok('sem dado nao finge mapa',()=>{
  const c=extrairCorredor({},null);assert.equal(c.bounds,null);
  assert.equal(estadoMinimapa(c,{}).enabled,false);
  assert.equal(desenharMinimapa({},c,{},180,180),false);
});
ok('desenho usa canvas e rotula marcos/norte',()=>{
  const textos=[];const ctx={clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},
    setLineDash(){},arc(){},fill(){},save(){},translate(){},rotate(){},closePath(){},restore(){},
    fillText:t=>textos.push(t)};
  const c=extrairCorredor(config,rede);
  assert.equal(desenharMinimapa(ctx,c,estadoMinimapa(c,{jogador:config.spawn,headingRad:0}),180,180),true);
  assert.ok(textos.includes('Início')&&textos.includes('N ↑'));
});
ok('componente atualiza dataset/rotulo e alterna visibilidade',()=>{
  const rotulo={textContent:''};
  const el={hidden:false,dataset:{},attrs:{},setAttribute(k,v){this.attrs[k]=v;},
    querySelector:s=>s==='canvas'?null:rotulo};
  const m=criarMinimapaCorredor(el,{config,rede});
  const e=m.update({jogador:config.spawn,headingRad:-2.31});
  assert.equal(e.jogador.dentro,true);assert.equal(el.dataset.dentro,'true');
  assert.match(rotulo.textContent,/dentro do circuito/);
  // M cicla geral -> perto (segue jogador) -> oculto -> geral.
  m.toggle();assert.equal(el.hidden,false);assert.equal(m.snapshot().modoZoom,'perto');
  assert.equal(el.dataset.modoZoom,'perto');
  assert.ok(m.snapshot().boundsVisao.maxX-m.snapshot().boundsVisao.minX<=280);
  m.toggle();assert.equal(el.hidden,true);assert.equal(m.snapshot().visible,false);
  m.toggle();assert.equal(el.hidden,false);assert.equal(m.snapshot().modoZoom,'geral');
});
ok('contrato main/index/css',()=>{
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
  assert.match(index,/id="minimapa-corredor"/);assert.match(index,/data-testid="minimapa-corredor"/);
  assert.match(css,/#minimapa-corredor/);
  assert.match(main,/criarMinimapaCorredor/);assert.match(main,/minimapa\.update/);
  assert.match(main,/minimapa:minimapa\.snapshot\(\)/);assert.match(main,/KeyM/);
});
console.log(`${n}/${n} testes do minimapa verdes`);
