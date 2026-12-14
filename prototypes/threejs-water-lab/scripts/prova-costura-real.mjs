// Prova viva da costura: grafo real + overlay do repo, rota do spawn NPC
// perto do jogador até o componente de 70 (antes: sem rota).
import {readFileSync} from 'node:fs';
import {carregarGrafoPedonalReal,componentesPedonais}
  from '../src/simulation/pedestrianSource.js';
import {GrafoNPC} from '../src/simulation/npcGrafo.js';

const fetchFn=async url=>{
  try{return {ok:true,json:async()=>JSON.parse(readFileSync(
    new URL('../public'+url,import.meta.url),'utf8'))};}
  catch{return {ok:false,status:404};}
};
const {doc,resumo}=await carregarGrafoPedonalReal(fetchFn);
const comps=componentesPedonais(doc);
const rota=new GrafoNPC(doc).rota('osm:12230823948','osm:12230823952');
console.log(JSON.stringify({resumo,componentes:comps.length,
  maior:comps[0].length,segundo:comps[1].length,
  rota_spawn_ate_to_m:rota?Math.round(rota.cost_m*10)/10:null,
  rota_arestas:rota?.edges.length??null,
  usa_costura:rota?.edges.some(e=>e.id==='way-1321755864-seg-7')??false}));
if(!resumo.costura.aplicada||!rota)process.exit(1);
