// Entrada no veiculo a partir do spawn (rodada 8): o spawn do dado
// (road-network spawns.vehicle) fica a 4,87 m do spawn do jogador, ao
// lado do carro; o raio antigo de 3,2 m fazia o E no spawn nao entrar
// sem aviso. RAIO_ENTRADA_VEICULO_M cobre o spawn; longe segue fora.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {criarVeiculo,podeEntrar} from '../src/veiculoCore.js';
// RAIO_ENTRAR_VEICULO vive no dirigivel (three); le o valor do fonte.
const fonteDirigivel=readFileSync(new URL('../src/veiculoDirigivel.js',import.meta.url),'utf8');
const RAIO_ENTRADA_VEICULO_M=Number(fonteDirigivel.match(/RAIO_ENTRAR_VEICULO=(\d+\.\d+)/)?.[1]);
const RAIO_DICA_VEICULO_M=9;

const rede=JSON.parse(readFileSync(new URL('../public/data/road-network.json',import.meta.url),'utf8'));
const dims=JSON.parse(readFileSync(new URL('../public/assets/vehicles/car-v14.json',import.meta.url),'utf8')).dimensions_m;
const DIM={comprimento:dims[2],largura:dims[0],altura:dims[1]};
const jogador=rede.spawns.player, veiculo=rede.spawns.vehicle;
const dist=Math.hypot(veiculo.position[0]-jogador[0],veiculo.position[2]-jogador[2]);
let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};

ok('dado declara a distancia spawn jogador->veiculo',()=>{
  assert.ok(Math.abs(dist-veiculo.distance_from_player_spawn_m)<0.01,
    `dist ${dist.toFixed(2)} vs dado ${veiculo.distance_from_player_spawn_m}`);
  assert.ok(dist>3.2,'raio antigo nao alcancava o spawn (bug da rodada 7)');
});
ok('E no spawn entra com o raio novo',()=>{
  const v=criarVeiculo({x:veiculo.position[0],y:veiculo.position[1],z:veiculo.position[2],heading:veiculo.heading,...DIM});
  assert.equal(podeEntrar(v,jogador,3.2),false,'antes: nao entrava');
  assert.equal(podeEntrar(v,jogador,RAIO_ENTRADA_VEICULO_M),true,'agora: entra');
  assert.ok(RAIO_ENTRADA_VEICULO_M>=dist&&RAIO_ENTRADA_VEICULO_M<dist+1,
    `raio ${RAIO_ENTRADA_VEICULO_M} cobre ${dist.toFixed(2)} sem folga absurda`);
});
ok('longe segue fora; dica so perto',()=>{
  const v=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});
  assert.equal(podeEntrar(v,[RAIO_ENTRADA_VEICULO_M+0.1,0,0],RAIO_ENTRADA_VEICULO_M),false);
  assert.equal(podeEntrar(v,[20,0,0],RAIO_ENTRADA_VEICULO_M),false);
  assert.ok(RAIO_DICA_VEICULO_M>RAIO_ENTRADA_VEICULO_M);
  v.ocupado=true;
  assert.equal(podeEntrar(v,[0,0,0],RAIO_ENTRADA_VEICULO_M),false,'ocupado nao reentra');
});
console.log(`${n}/${n} verdes (dist spawn ${dist.toFixed(2)} m, raio ${RAIO_ENTRADA_VEICULO_M} m)`);
