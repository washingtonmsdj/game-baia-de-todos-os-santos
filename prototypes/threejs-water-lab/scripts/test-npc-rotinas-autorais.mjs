// Nº 12 — rotinas Cairu/Mercado/Lacerda sobre a rede autoral.
// A costura Alta↔Baixa e a propria malha pedonal (ladeiras): POIs de
// marcos.json resolvem na maior componente roteavel, aplicadas=4
// medido contra os spawns perto do jogador, e cada NPC de rotina
// chega andando a 1ª parada e completa a perna seguinte sem
// teleporte (dwell zerado por parametro do teste, producao intacta).
// NPC desce andando pela rede, nao pela cabine do elevador (D7).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {GrafoNPC,NPCGrafo} from '../src/simulation/npcGrafo.js';
import {criarRotinasNPC,RotinaNPC,poisRotinaDeMarcos,resolverPoisRotina} from '../src/simulation/npcRotinas.js';
import {prepararFontePedonalAutoral} from '../src/simulation/authoredPedestrianSource.js';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};
const ler=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const ruasDoc=ler('../public/data/authored-streets/network/global.json');
const config=ler('../public/data/urban_slice.json');
const marcosDoc=ler('../public/data/marcos.json');
const fonte=prepararFontePedonalAutoral({ruasDoc,ruasFonte:'rede',config,marcosDoc});
assert.equal(fonte.fonte,'rede-autoral',fonte.motivo);
const graph=new GrafoNPC(fonte.grafo);

ok('POIs vem de marcos.json por id, <=40 m XZ, ΔY e componente declarados',()=>{
  const {pois,fonte:fontePois}=poisRotinaDeMarcos(marcosDoc);
  assert.equal(fontePois,'marcos-json');
  assert.deepEqual(pois.map(p=>p.id),['praca-cairu','mercado-modelo','elevador-lacerda']);
  // Posicao e a do documento, nao a hardcoded (SSOT, sem divergencia).
  for(const poi of pois){
    const marco=marcosDoc.marcos.find(m=>m.id===poi.id);
    assert.deepEqual(poi.position,marco.position);
  }
  for(const poi of fonte.resumo.rotinasNPC.pois){
    assert.ok(poi.distancia_m<=40,poi.id+' '+poi.distancia_m);
    assert.equal(typeof poi.delta_y_m,'number');
    assert.equal(poi.naMaiorComponente,true);
  }
  const lacerda=fonte.resumo.rotinasNPC.pois.find(p=>p.id==='elevador-lacerda');
  // Base da Cidade Baixa: ΔY grande e declarado, nao escondido.
  assert.ok(lacerda.delta_y_m<-40,'ΔY Lacerda '+lacerda.delta_y_m);
  assert.equal(fonte.resumo.rotinasNPC.poiLacerda,'base-cidade-baixa');
  assert.equal(fonte.resumo.rotinasNPC.costuraAltaBaixa,'andando-pela-rede-autoral');
});

ok('marcosDoc ausente = fallback hardcoded declarado; incompleto = falha',()=>{
  const semDoc=poisRotinaDeMarcos(null);
  assert.equal(semDoc.fonte,'hardcoded-fallback');
  assert.match(semDoc.motivo,/hardcoded/);
  const incompleto={...marcosDoc,marcos:marcosDoc.marcos.filter(m=>m.id!=='mercado-modelo')};
  const criado=criarRotinasNPC(graph,4,incompleto);
  assert.equal(criado.ok,false);
  assert.equal(criado.motivo,'poi-ausente-marcos:mercado-modelo');
  // Sem marcosDoc a rotina ainda monta (fallback), mas declara a fonte.
  const fallback=criarRotinasNPC(graph,4,null);
  assert.equal(fallback.ok,true);
  assert.equal(fallback.resumo.poisFonte,'hardcoded-fallback');
});

ok('pernas entre POIs completas com comprimento registrado',()=>{
  const pernas=fonte.resumo.rotinasNPC.pernas;
  const busca=(de,para)=>pernas.find(p=>p.de===de&&p.para===para);
  // Referencias da revisao R2 (sem fatores): 710/568/142 m.
  assert.ok(Math.abs(busca('elevador-lacerda','praca-cairu').comprimento_m-710)<15);
  assert.ok(Math.abs(busca('mercado-modelo','elevador-lacerda').comprimento_m-568)<15);
  assert.ok(Math.abs(busca('mercado-modelo','praca-cairu').comprimento_m-142)<15);
  console.log('  pernas',JSON.stringify(pernas));
});

ok('aplicadas=4: 1ª parada alcancavel andando de cada spawn perto',()=>{
  assert.equal(fonte.resumo.rotinasNPC.aplicadas,4);
  assert.equal(fonte.resumo.rotinasNPC.motivoNaoAplicada,null);
  for(const p of fonte.resumo.rotinasNPC.primeirasParadas){
    assert.equal(p.alcancavel,true,p.papel);
    assert.ok(p.comprimento_m>0);
  }
  console.log('  primeirasParadas',JSON.stringify(fonte.resumo.rotinasNPC.primeirasParadas));
});

ok('ciclo acelerado: spawn -> 1ª parada -> perna seguinte, sem teleporte',()=>{
  const dt=0.5;
  fonte.rotinas.rotinas.forEach((def,i)=>{
    const rotina=new RotinaNPC(def);
    const primeira=rotina.passoAtual();
    const npc=new NPCGrafo(graph,{id:i,origem:fonte.pares[i].origem,
      destino:primeira.node,speed:1.35,lane:0.35});
    let maxPasso=0,antes=npc.p.slice(),chegadas=0,passos=0;
    // Dwell zerado no teste: chegou -> avanca na hora para a proxima.
    while(chegadas<2&&passos<20000){
      npc.update(dt,{cars:[]});
      maxPasso=Math.max(maxPasso,
        Math.hypot(npc.p[0]-antes[0],npc.p[1]-antes[1],npc.p[2]-antes[2]));
      antes=npc.p.slice();passos++;
      if(npc.done){
        chegadas++;
        if(chegadas<2){
          const {de,para}=rotina.avancar();
          npc.definirRota(de.node,para.node);
        }
      }
    }
    console.log(' ',def.papel,'chegadas',chegadas,'passos',passos,
      'walked',Math.round(npc.walked),'maxPasso',maxPasso.toFixed(3));
    assert.equal(chegadas,2,def.papel);
    assert.ok(maxPasso<=1.35*dt+0.02,def.papel+' passo '+maxPasso);
    assert.ok(npc.walked>500,def.papel+' andou de verdade: '+npc.walked);
  });
});
ok('opções null = padrão declarado nas rotinas',()=>{
  const {pois}=poisRotinaDeMarcos(marcosDoc);
  assert.deepEqual(resolverPoisRotina(graph,pois,40,null),
    resolverPoisRotina(graph,pois,40,{}));
  assert.equal(criarRotinasNPC(graph,4,marcosDoc,null).ok,true);
});
console.log(`${n}/${n} verdes`);
