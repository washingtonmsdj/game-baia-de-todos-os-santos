// Agente7: rotulos bussola/minimapa sem sobreposicao + CSS zonas HUD.
import {desenharBussola} from '../src/bussolaMarcos.js';
import {desenharMinimapa} from '../src/minimapaCorredor.js';
import {readFileSync} from 'node:fs';
import {formatarHudRuntime} from '../src/hudRuntime.js';
let ok=0,fail=0;const t=(n,c)=>{c?ok++:fail++;console.log(c?'ok':'FALHOU',n)};
const ctxFake=textos=>({clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},save(){},restore(){},translate(){},rotate(){},arc(){},fill(){},closePath(){},strokeRect(){},setLineDash(){},fillText:(s,x,y)=>textos.push({s,x,y})});
// Bussola: 6 marcos colados no mesmo rumo -> 2 rotulos (1 por fileira,
// o mais proximo incluso), sem sobreposicao e sem sumir com o 2o marco
let textos=[];
const marcos=Array.from({length:6},(_,i)=>({id:'m'+i,label:'Marco Numero '+i,distanciaM:40+i,relativoGraus:i*2,naVista:true,tipo:'corredor'}));
desenharBussola(ctxFake(textos),{enabled:true,rumoGraus:42,meiaJanelaGraus:75,marcos,maisProximo:'m3'},340,40);
const rot=textos.filter(x=>x.s.startsWith('Marco'));
t('bussola rotulos colados viram 2 fileiras',rot.length===2&&rot.some(x=>x.s.includes('Numero 3'))&&rot[0].y!==rot[1].y);
t('bussola rotulo dentro da faixa',rot[0].x>30&&rot[0].x<310);
// Minimapa: marcos no mesmo ponto -> 1 rotulo; distante colado cede
textos=[];
const corredor={bounds:{minX:0,maxX:100,minZ:0,maxZ:100},linhas:[],
 marcos:[{id:'spawn',label:'Inicio',x:50,z:50},{id:'a',label:'Juncao',x:51,z:50},{id:'b',label:'Sinal',x:90,z:10}],
 marcosDistantes:[{id:'d',label:'Mercado Modelo',x:50,z:52}]};
desenharMinimapa(ctxFake(textos),corredor,{jogador:{x:50,z:50,dentro:true,headingRad:0}},150,150);
const nomes=textos.map(x=>x.s);
// Colado pode ceder OU deslocar em y (minimapa atual desloca); o que
// nao pode e duplicar nem sobrepor caixa de outro rotulo.
t('minimapa sem rotulo duplicado colado',nomes.filter(s=>s==='Inicio').length===1
  &&textos.filter(x=>x.s==='Juncao').length<=1
  &&textos.filter(x=>/Inicio|Juncao|Mercado/.test(x.s))
    .every((a,i,arr)=>arr.every((b,j)=>i===j
      ||Math.abs(a.x-b.x)>=20||Math.abs(a.y-b.y)>=11)));
t('minimapa rotulo afastado aparece',nomes.includes('Sinal'));
const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
t('css diagnostico top auto',css.includes('details:has(>#diagnostics){display:block;top:auto'));
t('css ajuda some em tela media',css.includes('@media(max-width:1180px){.help{display:none}'));
// HUD runtime: rua atual (nome candidato) na linha de extras; sem
// nome no dado, nenhuma rua inventada na linha.
const hudRua=formatarHudRuntime({minimapa:{ruaAtual:{nome:'Rua Chile'}}});
t('hud runtime mostra rua atual',hudRua.linhas.join(' ').includes('rua Rua Chile (nome candidato)'));
const hudSemRua=formatarHudRuntime({minimapa:{ruaAtual:{nome:null,motivo:'via-sem-nome-no-dado'}}});
t('hud runtime sem nome nao inventa rua',!hudSemRua.linhas.join(' ').includes('rua '));
console.log(`HUD ${ok}/${ok+fail}`);process.exit(fail?1:0);
