// Guardas do veiculo dirigivel (V3/V4/V5/V7/V8): nucleo puro + contrato
// do adaptador lido do fonte (Three/Rapier nao rodam em Node aqui).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {criarVeiculo,podeEntrar,entrar,sair,pontoSaidaVeiculo,
  segmentoCruzaObstaculo,passoVeiculo,cameraChase,resetVeiculo,
  resolverContatoVeiculo,VEICULO_PADRAO,VEICULO_LIMITES} from '../src/veiculoCore.js';

const DIM={comprimento:5,largura:2,altura:1.5}; // fixture declarada
let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};

// V8: dimensao obrigatoria, sem default de outro carro
ok('criarVeiculo sem dimensoes lanca',()=>{
  assert.throws(()=>criarVeiculo({x:0,y:0,z:0}),/exige comprimento/);
  assert.throws(()=>criarVeiculo({comprimento:5,largura:2}),/exige altura/);
  // Opcoes null: reprova nomeado (dimensao), nao TypeError opaco da
  // desestruturacao; cameraChase null = padrao declarado.
  assert.throws(()=>criarVeiculo(null),/exige comprimento/);
  const vNull=criarVeiculo({...DIM});
  assert.deepEqual(cameraChase(vNull,8.5,3.2,null).pos,
    cameraChase(vNull,8.5,3.2,{}).pos);
  assert.equal('comprimento' in VEICULO_PADRAO,false);
  assert.equal('largura' in VEICULO_PADRAO,false);
  // Padrao/faixas congelados: mutar VEICULO_PADRAO mudava a dinamica
  // de todo veiculo novo (chave nova derrubava criarVeiculo com
  // TypeError) e config.velMax[1]=1e308 derrotava o teto de sanidade.
  assert.equal(Object.isFrozen(VEICULO_PADRAO),true);
  assert.throws(()=>{VEICULO_PADRAO.velMax=79;},TypeError);
  assert.throws(()=>{VEICULO_PADRAO.novo=1;},TypeError);
  for(const faixa of Object.values(VEICULO_LIMITES.config))
    assert.equal(Object.isFrozen(faixa),true);
  assert.throws(()=>{VEICULO_LIMITES.config.velMax[1]=1e308;},TypeError);
  assert.equal(criarVeiculo({...DIM}).config.velMax,28,'padrao intacto');
  assert.throws(()=>criarVeiculo({...DIM,velMax:1e307}),
    /exige config\.velMax/,'teto intacto');
});

// V5: deltaY na entrada
ok('podeEntrar exige proximidade vertical',()=>{
  const v=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});
  assert.equal(podeEntrar(v,[0,30,0],5.2),false,'30 m acima nao entra');
  assert.equal(podeEntrar(v,[0,-30,0],5.2),false,'30 m abaixo nao entra');
  assert.equal(podeEntrar(v,[1,2.5,0],5.2),true,'ladeira dentro do teto entra');
  assert.equal(podeEntrar(v,[1,2.6,0],5.2),false,'acima do teto nao entra');
  assert.equal(podeEntrar(v,[1,0,0],5.2),true);
  // Raio/deltaY absurdos derrotavam o gate: entrar de longe/do alto
  // teleportava p/ dentro. Fail-closed, teto exato segue valendo.
  assert.equal(podeEntrar(v,[10000,0,0],Infinity),false,'raio Infinity nao entra');
  assert.equal(podeEntrar(v,[10000,0,0],1e308),false,'raio absurdo nao entra');
  assert.equal(podeEntrar(v,[0,1000,0],5.2,Infinity),false,'deltaY Infinity nao entra');
  assert.equal(podeEntrar(v,[0,1000,0],5.2,1e308),false,'deltaY absurdo nao entra');
  assert.equal(podeEntrar(v,[50,10,0],50,10),true,'tetos exatos entram');
  assert.equal(podeEntrar(v,[0,0,0],NaN),false,'raio NaN nao entra');
  const fora=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});
  fora.pos={x:1e308,y:0,z:0};
  assert.equal(podeEntrar(fora,[1e308,0,0],5.2),false,'fora do mundo nao entra');
});

// V3/V7: transicoes explicitas, idempotentes, zeram residuo
ok('entrar/sair idempotentes com motivo e residuo zerado',()=>{
  const v=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});
  assert.deepEqual(sair(v),{ok:true,motivo:'ja-fora',posicao:null});
  assert.deepEqual(entrar(v),{ok:true,motivo:null});
  assert.deepEqual(entrar(v),{ok:true,motivo:'ja-ocupado'});
  v.velocidade=0.5;v.esterco=0.4;
  const r=sair(v);
  assert.equal(r.ok,true);assert.equal(v.ocupado,false);
  assert.equal(v.velocidade,0,'sair a 0,5 m/s zera velocidade');
  assert.equal(v.esterco,0,'sair zera esterco');
  entrar(v);
  for(let i=0;i<60;i++)passoVeiculo(v,{},1/60,()=>0);
  assert.equal(v.velocidade,0,'reentrar sem tecla: parado por 60 passos');
  assert.deepEqual([v.pos.x,v.pos.z],[0,0]);
});
ok('sair em movimento recusa com motivo e mantem ocupado',()=>{
  const v=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});
  entrar(v);v.velocidade=3;
  assert.deepEqual(sair(v),{ok:false,motivo:'em-movimento',posicao:null});
  assert.equal(v.ocupado,true);
});
ok('ocupado coagido nao dirige nem bloqueia; sair sem velocidade provada recusa',()=>{
  // 'false' truthy: podeEntrar bloqueava, entrar fingia ja-ocupado e
  // passoVeiculo acelerava o carro declarado vazio.
  const v=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});
  v.ocupado='false';
  assert.equal(podeEntrar(v,[0,0,0]),true,'declarado vazio aceita entrada');
  assert.deepEqual(passoVeiculo(v,{acelerar:true},0.05,()=>0),
    {ok:true,parado:true},'carro vazio nao anda');
  assert.deepEqual([v.pos.x,v.pos.z,v.velocidade],[0,0,0]);
  assert.deepEqual(sair(v),{ok:true,motivo:'ja-fora',posicao:null});
  assert.deepEqual(entrar(v),{ok:true,motivo:null});
  assert.equal(v.ocupado,true,'entrar grava booleano de verdade');
  // Velocidade NaN nao e parado provado (comparacao sempre falsa).
  v.velocidade=NaN;
  assert.deepEqual(sair(v),{ok:false,motivo:'em-movimento',posicao:null});
  assert.equal(v.ocupado,true,'segue dentro ate o passo sanear');
  passoVeiculo(v,{},1/60,()=>0);
  assert.equal(sair(v).ok,true,'passo saneou a velocidade, sai');
});
ok('pontoSaidaVeiculo dos dois lados, sem comprometer estado',()=>{
  const v=criarVeiculo({x:10,y:2,z:20,heading:0,...DIM});
  assert.deepEqual(pontoSaidaVeiculo(v,1),[11.7,2,20]);
  assert.deepEqual(pontoSaidaVeiculo(v,-1),[8.3,2,20]);
  assert.equal(v.ocupado,false);
  // Posicao finita absurda (mutada/restaurada) saia crua no ponto
  // de saida e no posicao do sair: tetos SSOT, origem saneada.
  const absurdo={pos:{x:1e308,y:1e308,z:-1e308},heading:0,
    velocidade:0,ocupado:true,config:{largura:2}};
  assert.deepEqual(pontoSaidaVeiculo(absurdo,1),[1.7,0,0]);
  assert.deepEqual(sair(absurdo).posicao,[1.7,0,0]);
});

// V5: parede entre jogador e carro
ok('segmentoCruzaObstaculo detecta fachada entre os pontos',()=>{
  const bounds=[[2,0,-2],[4,10,2]];
  assert.equal(segmentoCruzaObstaculo([0,0,0],[6,0,0],bounds),true);
  assert.equal(segmentoCruzaObstaculo([0,0,5],[6,0,5],bounds),false,'ao lado nao cruza');
  assert.equal(segmentoCruzaObstaculo([0,30,0],[6,30,0],bounds),false,'acima do predio nao cruza');
  assert.equal(segmentoCruzaObstaculo([0,0,0],[1,0,0],bounds),false,'curto nao alcanca');
});

// Contrato do adaptador (fonte): sem toggle, guarda fail-closed, saida
// validada, restaurar com fallback, reset limpa contato/teclas.
const fonte=readFileSync(new URL('../src/veiculoDirigivel.js',import.meta.url),'utf8');
ok('adaptador sem toggle e com API explicita',()=>{
  assert.equal(/function toggle/.test(fonte),false);
  for(const nome of ['entrar:entrarVeiculo','sair:sairVeiculo','restaurar','definirPodeInteragir'])
    assert.ok(fonte.includes(nome),nome);
  assert.ok(fonte.includes('interacao-bloqueada'));
  assert.ok(fonte.includes('podeInteragirFn?podeInteragirFn()===true:false'),'fail-closed sem injecao');
});
ok('saida validada e restore com fallback declarado',()=>{
  for(const trecho of ['saida-sem-chao','saida-em-obstaculo','saida-em-trafego',
    'restore-sem-chao','restore-em-obstaculo','restore-em-trafego',"fallback:'spawn'"])
    assert.ok(fonte.includes(trecho),trecho);
  // Restore aceitava posicao esparsa/incompleta (slice().every pula
  // buraco) e coordenada/Y amostrado absurdos finitos: densa + tetos
  // SSOT antes de tocar o estado, fallback declarado.
  assert.equal(fonte.includes('posicao.slice(0,3).every'),false,
    'sem every sobre slice esparso');
  for(const trecho of ["'restore-posicao-invalida'",
    'Math.abs(c)<=VEICULO_LIMITES.coordMaxM',
    'Math.abs(y)>VEICULO_LIMITES.alturaMaxM'])
    assert.ok(fonte.includes(trecho),trecho);
});
ok('reset limpa teclas/overlap/batida pendente',()=>{
  const reset=fonte.slice(fonte.indexOf('function reset()'));
  for(const trecho of ['keys.clear()','overlapIaAntes=new Set()','batidaPendente=null'])
    assert.ok(reset.includes(trecho),trecho);
});
ok('dispose terminal: listeners/mesh fora, entradas viram no-op',()=>{
  // Sem dispose, cada HMR empilhava instancia fantasma ouvindo E/WASD
  // e chamando placePlayer/controls.unlock da instancia velha.
  for(const trecho of ['function dispose()',
    "desligarOuvinte(globalThis,'keydown',aoKeyDown)",
    "desligarOuvinte(globalThis,'keyup',aoKeyUp)",
    "desligarOuvinte(globalThis,'blur',aoBlur)",
    'scene.remove(mesh)','reset,dispose,snapshot'])
    assert.ok(fonte.includes(trecho),trecho);
  assert.equal((fonte.match(/motivo:'descartado'/g)||[]).length,3,
    'entrar/sair/restaurar recusam depois do dispose');
  for(const trecho of ['if(disposed||!state.ocupado)return;',
    'if(disposed)return;\n    const chase=cameraChase',
    'if(disposed)return;\n    // V7:'])
    assert.ok(fonte.includes(trecho),trecho);
});
ok('sampler de chao quebrado nao derruba spawn/saida/restore',()=>{
  // passoVeiculo/apoiarVeiculo ja degradavam sampler que lanca/
  // nao-funcao p/ sem-chao; o adaptador chamava sampleGround cru no
  // spawn, na validacao de saida e no restore — os tres lancavam
  // excecao opaca em vez do fallback declarado (Y do dado/rota, Y do
  // carro, spawn). Fonte unica: amostrarChao com try/catch.
  assert.ok(fonte.includes('const amostrarChao=(x,z)=>{'));
  assert.ok(fonte.includes(
    "typeof sampleGround==='function'?sampleGround(x,z):null"));
  assert.ok(fonte.includes('catch{return null;}'));
  // Nenhuma chamada crua fora do helper: spawn x2, saida, restore,
  // passo e grounding passam pelo amostrarChao.
  assert.equal((fonte.match(/\?sampleGround\(x,z\)/g)||[]).length,1,
    'so o helper chama sampleGround cru');
  for(const trecho of ['amostrarChao(dado.position[0],dado.position[2])',
    'amostrarChao(at.p[0],at.p[2])','sampleGround:amostrarChao',
    'const yAmostrado=amostrarChao(x,z);','const y=amostrarChao(x,z);',
    'passoVeiculo(state,entrada,dtSub,amostrarChao)'])
    assert.ok(fonte.includes(trecho),trecho);
});
ok('urbanPlayer sem dono duplicado do R',()=>{
  const up=readFileSync(new URL('../src/urbanPlayer.js',import.meta.url),'utf8');
  assert.equal(up.includes("e.code==='KeyR'"),false);
});
ok('SSOT: nenhuma copia das dimensoes do asset fora do JSON/fixtures',()=>{
  for(const arquivo of ['../src/veiculoCore.js','../src/authoredNetworkLab.js',
    '../src/authoredStreetsLab.js','../src/cameraModosLab.js',
    '../src/render/urbanView.js','smoke-authored-network.mjs']){
    const texto=readFileSync(new URL(arquivo,import.meta.url),'utf8');
    assert.equal(/2\.05|5\.125|1\.514/.test(texto),false,arquivo);
    assert.ok(texto.includes('car-v14.json')||arquivo.includes('veiculoCore'),arquivo+' le o JSON');
  }
});
ok('entrada invalida nao envenena veiculo/camera',()=>{
  assert.throws(()=>criarVeiculo({x:NaN,...DIM}),/exige x finito/);
  assert.throws(()=>criarVeiculo({velMax:NaN,...DIM}),/config\.velMax/);
  assert.throws(()=>criarVeiculo({distanciaEixos:0,...DIM}),/config\.distanciaEixos/);
  // Finito absurdo tambem envenenava: eixos ~0 -> heading Infinity/pos
  // NaN; velMax/aceleracao 1e308 -> teleporte de ~1e305 m num passo;
  // dimensao/posicao absurdas punham saida/camera fora do mundo.
  assert.throws(()=>criarVeiculo({distanciaEixos:1e-308,...DIM}),/config\.distanciaEixos/);
  assert.throws(()=>criarVeiculo({velMax:1e308,...DIM}),/config\.velMax/);
  assert.throws(()=>criarVeiculo({aceleracao:1e308,...DIM}),/config\.aceleracao/);
  assert.throws(()=>criarVeiculo({estercoMax:1e308,...DIM}),/config\.estercoMax/);
  assert.throws(()=>criarVeiculo({comprimento:1e308,largura:2,altura:1.5}),/exige comprimento/);
  assert.throws(()=>criarVeiculo({x:1e308,...DIM}),/exige x finito/);
  assert.throws(()=>criarVeiculo({y:1e308,...DIM}),/exige y finito/);
  // Tetos exatos seguem validos (faixa generosa, nao o carro atual).
  assert.ok(criarVeiculo({x:50000,y:5000,z:-50000,comprimento:30,largura:30,
    altura:30,distanciaEixos:15,velMax:80,estercoMax:1.2}));
  const v=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});entrar(v);
  passoVeiculo(v,{acelerar:true},NaN,()=>0);
  assert.deepEqual([v.pos.x,v.pos.z,v.velocidade],[0,0,0],'dt NaN nao move nem envenena');
  v.velocidade=20;passoVeiculo(v,{acelerar:true},10,()=>0);
  assert.ok(v.pos.z<=1.5,'dt gigante limitado a 1/20: '+v.pos.z);
  v.velocidade=NaN;
  const chase=cameraChase(v,-5,NaN,{dt:NaN});
  assert.ok([...chase.pos,...chase.alvo].every(Number.isFinite),'chase finita');
  // Distancia/altura finitas absurdas punham a camera a 1e308 m:
  // caem no padrao declarado, teto exato segue valendo.
  const chaseAbsurda=cameraChase(v,1e308,1e308,{});
  assert.equal(chaseAbsurda.distancia,8.5,'distancia absurda cai no padrao');
  assert.equal(chaseAbsurda.altura,3.2,'altura absurda cai no padrao');
  assert.ok([...chaseAbsurda.pos,...chaseAbsurda.alvo].every(Number.isFinite));
  assert.equal(cameraChase(v,100,50,{}).distancia,100,'teto exato vale');
  assert.deepEqual(resolverContatoVeiculo({a:0},{a:NaN}),
    {permitido:true,bloqueios:[],penetracaoAntes:0,penetracaoDepois:0});
  assert.equal(segmentoCruzaObstaculo([0,0,0],[6,0,0],[[NaN,0,NaN],[NaN,2,NaN]]),true,
    'bounds invalido fail-closed');
  // Bounds nao-lista lancava na desestruturacao em vez de fail-closed.
  for(const boundsQuebrado of [{},42,true])
   assert.equal(segmentoCruzaObstaculo([0,0,0],[6,0,0],boundsQuebrado),true,
    'bounds nao-lista fail-closed sem lancar');
  // Bounds/spawn revogados: Array.isArray cru lancava no segmento/reset.
  const revogado=o=>{const r=Proxy.revocable(o,{});r.revoke();return r.proxy;};
  assert.equal(segmentoCruzaObstaculo([0,0,0],[6,0,0],revogado([])),true,
   'bounds revogado fail-closed sem lancar');
  const posAntesSpawnRev={...v.pos};
  resetVeiculo(v,revogado([9,9,9,9]));
  assert.deepEqual(v.pos,posAntesSpawnRev,'spawn revogado mantem posicao');
  resetVeiculo(v,[NaN,0,NaN,NaN]);
  assert.ok([v.pos.x,v.pos.z,v.heading].every(Number.isFinite),'reset nao envenena');
  const antesReset={...v.pos};
  resetVeiculo(v,[1e308,1e308,-1e308,0]);
  assert.deepEqual(v.pos,antesReset,'spawn absurdo mantem posicao atual');
  // O fallback do reset tambem prova o teto: posicao atual mutada/
  // restaurada absurda nao volta crua quando o spawn e invalido;
  // atual no teto exato segue exata e spawn sao continua vencendo.
  v.pos={x:VEICULO_LIMITES.coordMaxM,y:VEICULO_LIMITES.alturaMaxM,
   z:-VEICULO_LIMITES.coordMaxM};
  resetVeiculo(v,[NaN,Infinity,'x',0]);
  assert.deepEqual(v.pos,{x:VEICULO_LIMITES.coordMaxM,
   y:VEICULO_LIMITES.alturaMaxM,z:-VEICULO_LIMITES.coordMaxM},
   'atual no teto exato mantida');
  v.pos={x:1e308,y:-1e308,z:VEICULO_LIMITES.coordMaxM+1};
  resetVeiculo(v,[NaN,Infinity,'x',0]);
  assert.deepEqual(v.pos,{x:0,y:0,z:0},
   'atual absurda cai na origem saneada');
  resetVeiculo(v,[12,7,-3,0]);
  assert.deepEqual(v.pos,{x:12,y:7,z:-3},'spawn sao vence o fallback');
  // Esterco mutado p/ absurdo fora do nucleo: passo capa no estercoMax
  // em vez de prender o volante e envenenar o heading via tan().
  entrar(v);v.velocidade=10;v.esterco=1e308;
  const passo=passoVeiculo(v,{},1/60,()=>v.pos.y);
  assert.equal(passo.ok,true);
  assert.ok(Math.abs(v.esterco)<=VEICULO_PADRAO.estercoMax,'esterco capado');
  assert.ok([v.pos.x,v.pos.z,v.heading].every(Number.isFinite),'passo finito');
  // Entrada coagida ('false' truthy) acelerava/estercava sozinha e
  // sampler que lanca/nao-funcao derrubava o passo com a velocidade
  // ja mutada, em vez do sem-chao declarado.
  const v2=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});entrar(v2);
  passoVeiculo(v2,{acelerar:'false',esquerda:'false',freioMao:'false'},1/60,()=>0);
  assert.deepEqual([v2.velocidade,v2.esterco],[0,0],'entrada coagida nao comanda');
  for(const sampler of [()=>{throw new Error('setor');},'chao',42]){
    v2.velocidade=5;
    const r=passoVeiculo(v2,{acelerar:true},1/60,sampler);
    assert.deepEqual([r.ok,r.motivo,v2.velocidade],[false,'sem-chao',0],
      'sampler quebrado vira sem-chao declarado');
    assert.deepEqual([v2.pos.x,v2.pos.z],[0,0],'sem-chao nao move');
  }
  // Sem sampler segue plano declarado; booleano de verdade comanda.
  v2.velocidade=5;
  assert.equal(passoVeiculo(v2,{},1/60).ok,true,'sem sampler plano');
  const v3=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});entrar(v3);
  passoVeiculo(v3,{acelerar:true,esquerda:true},1/60,()=>0);
  assert.ok(v3.velocidade>0&&v3.esterco>0,'entrada verdadeira comanda');
});
// Heading finito absurdo (1e308 de dado/save/restore) adotado cru
// nunca girava: 1e308+yawRate=1e308, esterco cheio andava reto p/
// sempre e o headingCam guardado idem. Rumo em [-pi,pi) em toda
// fronteira do nucleo; heading sao segue exato.
ok('heading absurdo normaliza e volta a girar',()=>{
  const v=criarVeiculo({x:0,y:0,z:0,heading:1e308,...DIM});
  assert.ok(Math.abs(v.heading)<=Math.PI,'criacao normaliza: '+v.heading);
  entrar(v);v.velocidade=10;
  const inicial=v.heading;
  for(let i=0;i<20;i++)passoVeiculo(v,{acelerar:true,esquerda:true},0.05,()=>0);
  assert.notEqual(v.heading,inicial,'esterco cheio gira de novo');
  assert.ok(Math.abs(v.heading)<=Math.PI,'passo mantem [-pi,pi)');
  // Mutado/restaurado fora da criacao: o passo recupera igual.
  v.heading=1e308;const antes=v.heading;
  passoVeiculo(v,{acelerar:true,esquerda:true},0.05,()=>0);
  assert.ok(Math.abs(v.heading)<=Math.PI&&v.heading!==antes,'mutado recupera');
  resetVeiculo(v,[0,0,0,1e308]);
  assert.ok(Math.abs(v.heading)<=Math.PI,'reset normaliza');
  resetVeiculo(v,[0,0,0,0.5]);
  assert.equal(v.heading,0.5,'heading sao exato');
  const chase=cameraChase(v,8.5,3.2,{headingCam:1e308,dt:0.016});
  assert.ok(Math.abs(chase.headingCam)<=Math.PI,'headingCam normaliza');
  v.heading=1e308;
  const chase2=cameraChase(v,8.5,3.2,{headingCam:0,dt:0.016});
  assert.ok([...chase2.pos,...chase2.alvo].every(Number.isFinite),'chase finita');
  assert.ok(Math.abs(chase2.headingCam)<=Math.PI);
  // Restore do adaptador grava o heading ja normalizado no estado.
  const fonte=readFileSync(new URL('../src/veiculoDirigivel.js',import.meta.url),'utf8');
  assert.ok(fonte.includes('normalizarRumo(Number.isFinite(headingSalvo)'),
    'restore normaliza heading salvo');
});
// Posicao/config mutadas p/ absurdo fora da criacao passavam so com
// finito no passo: pos 1e308 dirigia fora do mundo e aceleracao/
// velMax 1e308 com distanciaEixos ~0 teleportava ~1e305 m num passo.
// Mesmos tetos SSOT da criacao no passo, fail-closed nomeado.
ok('passo com pos/config absurdas reprova sem teleportar',()=>{
  const v=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});entrar(v);
  v.pos={x:1e308,y:1e308,z:-1e308};v.velocidade=10;
  assert.deepEqual(passoVeiculo(v,{acelerar:true},0.05,()=>1e308),
    {ok:false,motivo:'estado-invalido'});
  assert.deepEqual([v.velocidade,v.esterco],[0,0],'residuo zerado');
  for(const [nome,valor] of [['aceleracao',1e308],['velMax',1e308],
    ['distanciaEixos',1e-308],['estercoMax',1e308],['arrasto',NaN]]){
    const w=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});entrar(w);
    w.config[nome]=valor;w.velocidade=10;
    assert.deepEqual(passoVeiculo(w,{acelerar:true,esquerda:true},0.05,()=>0),
      {ok:false,motivo:'estado-invalido'},nome+' absurda reprova');
    assert.deepEqual([w.pos.x,w.pos.z,w.velocidade],[0,0,0],
      nome+' nao teleporta');
  }
  const semConfig=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});
  entrar(semConfig);semConfig.config=null;
  assert.deepEqual(passoVeiculo(semConfig,{acelerar:true},0.05,()=>0),
    {ok:false,motivo:'estado-invalido'},'config ausente reprova sem lancar');
  // Tetos exatos de config/posicao seguem dirigindo; destino alem do
  // teto e amostra acima da altura nao commitam.
  const teto=criarVeiculo({x:50000,y:0,z:0,heading:-Math.PI/2,...DIM,
    distanciaEixos:15,aceleracao:50,freio:50,reMax:30,velMax:80,
    arrasto:10,estercoMax:1.2});
  entrar(teto);teto.velocidade=10;
  assert.equal(passoVeiculo(teto,{},0.05,()=>0).ok,true,'tetos exatos dirigem');
  assert.ok(teto.pos.x<50000,'voltou p/ dentro do mundo');
  const borda=criarVeiculo({x:50000,y:0,z:0,heading:Math.PI/2,...DIM});
  entrar(borda);borda.velocidade=10;
  assert.deepEqual(passoVeiculo(borda,{},0.05,()=>0),
    {ok:false,motivo:'estado-invalido'},'destino alem do teto nao commita');
  assert.deepEqual([borda.pos.x,borda.velocidade],[50000,0]);
  const alto=criarVeiculo({x:0,y:5000,z:0,heading:0,...DIM});
  entrar(alto);alto.velocidade=10;
  assert.deepEqual(passoVeiculo(alto,{},0.05,()=>5000.5),
    {ok:false,motivo:'sem-chao'},'amostra acima da altura e sem-chao');
  assert.equal(alto.pos.y,5000,'Y nao commitou alem do teto');
});
// Velocidade mutada/restaurada fora do dominio que o passo produz
// ([-reMax,velMax]) saturava no teto pelo clamp final: 1e308 sem
// acelerador arrancava a velMax (28 m/s) e -1e308 a re cheia.
// Fora do dominio vale o parado declarado; bordas exatas seguem.
ok('velocidade fora do dominio vale parado, nao satura no teto',()=>{
  for(const vel of [1e308,-1e308,100,-100]){
    const v=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});entrar(v);
    v.velocidade=vel;
    const r=passoVeiculo(v,{},1/60,()=>0);
    assert.deepEqual([r.ok,v.velocidade,v.pos.x,v.pos.z],[true,0,0,0],
      'velocidade '+vel+' sem acelerador fica parada');
  }
  // Com acelerador, parte do parado declarado (nao do teto).
  const v=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});entrar(v);
  v.velocidade=1e308;
  passoVeiculo(v,{acelerar:true},1/60,()=>0);
  assert.ok(v.velocidade>0&&v.velocidade<1,
    'acelerando do parado: '+v.velocidade);
  // Bordas exatas do dominio seguem andando.
  for(const [vel,sinal] of [[VEICULO_PADRAO.velMax,1],[-VEICULO_PADRAO.reMax,-1]]){
    const w=criarVeiculo({x:0,y:0,z:0,heading:0,...DIM});entrar(w);
    w.velocidade=vel;
    assert.equal(passoVeiculo(w,{},1/60,()=>0).ok,true);
    assert.ok(Math.sign(w.pos.z)===sinal&&Math.abs(w.velocidade)>1,
      'borda '+vel+' segue andando');
  }
});
// Obstaculo malformado na lista crua (null/esparso/nao-lista) lancava
// TypeError no entrar/sair, enquanto a colisao dirigindo ja ignorava
// bounds invalido pelo indice. Entrada/saida consomem o mesmo indice:
// sem volume provado nao lanca nem prende; parede valida segue barrando.
{
  globalThis.addEventListener??=()=>{};
  globalThis.removeEventListener??=()=>{};
  const {createDrivableVehicle}=await import('../src/veiculoDirigivel.js');
  const montar=obstacles=>{
    const config={spawn:[0,0,0],obstacles};
    const simulation={routes:[{id:'chile',project:()=>({s:0}),
      at:()=>({p:[0,0,0],direction:[0,0,1]})}],cars:[],pedestrians:[],
      definirVeiculoJogador(){}};
    const player={feet:[1,0,0],velocityY:0,supported:()=>true,syncCamera(){},
      physics:{body:{setTranslation(){},setNextKinematicTranslation(){}}}};
    return {config,v:createDrivableVehicle({add(){},remove(){}},
      {config,simulation,player,camera:{position:{set(){}},lookAt(){}},
        controls:{unlock(){}},dimensions:[2,1.5,5],sampleGround:()=>0,
        podeInteragir:()=>true})};
  };
  for(const [nome,obs] of [['null',[null]],['esparso',[,]],
      ['objeto',{}],['string','x']]){
    const {v}=montar(obs);
    assert.equal(v.entrar().ok,true,'entrar com obstaculo '+nome);
    assert.equal(v.sair().ok,true,'sair com obstaculo '+nome);
    v.dispose();
  }
  // Lista trocada depois de entrar (streaming) idem, sem prender.
  const {config,v}=montar([]);
  assert.equal(v.entrar().ok,true);
  config.obstacles=[,,];
  assert.equal(v.sair().ok,true,'sair apos lista esparsa');
  v.dispose();
  // Parede valida entre jogador e carro segue barrando a entrada, e
  // obstaculo valido sobre o ponto de saida segue barrando aquele lado.
  const parede=montar([{bounds:[[0.4,0,-1],[0.6,2,1]]}]);
  assert.deepEqual(parede.v.entrar(),{ok:false,motivo:'parede-entre'});
  parede.v.dispose();
  const cercado=montar([{bounds:[[1.2,0,-1],[2.2,2,1]]},
    {bounds:[[-2.2,0,-1],[-1.2,2,1]]}]);
  cercado.config.obstacles=[];
  assert.equal(cercado.v.entrar().ok,true);
  cercado.config.obstacles=[{bounds:[[1.2,0,-1],[2.2,2,1]]},
    {bounds:[[-2.2,0,-1],[-1.2,2,1]]}];
  assert.equal(cercado.v.sair().ok,false,'cercado nao sai p/ dentro da parede');
  cercado.v.dispose();
  n++;console.log('ok',n,'obstaculo malformado nao lanca no entrar/sair');
}
// Fronteira de teclado do adaptador: o handler nao tinha a guarda que
// o jogador ja tinha — Ctrl+E entrava/saia, Ctrl+W acelerava, Space
// com botao do HUD focado roubava a ativacao (preventDefault + freio
// de mao) e tecla em campo editavel comandava o carro.
{
  const ouvintes={},ouvintesDoc={};
  globalThis.addEventListener=(t,f)=>{(ouvintes[t]??=[]).push(f);};
  globalThis.document={hidden:false,
    addEventListener:(t,f)=>{(ouvintesDoc[t]??=[]).push(f);},
    removeEventListener(){}};
  const {createDrivableVehicle}=await import('../src/veiculoDirigivel.js');
  const config={spawn:[0,0,0],obstacles:[]};
  const simulation={routes:[{id:'chile',project:()=>({s:0}),
    at:()=>({p:[0,0,0],direction:[0,0,1]})}],cars:[],pedestrians:[],
    definirVeiculoJogador(){}};
  const player={feet:[1,0,0],velocityY:0,supported:()=>true,syncCamera(){},
    physics:{body:{setTranslation(){},setNextKinematicTranslation(){}}}};
  const v=createDrivableVehicle({add(){},remove(){}},{config,simulation,
    player,camera:{position:{set(){}},lookAt(){}},controls:{unlock(){}},
    dimensions:[2,1.5,5],sampleGround:()=>0,podeInteragir:()=>true});
  const kd=ouvintes.keydown.at(-1),ku=ouvintes.keyup.at(-1);
  const ev=(code,extra={})=>({code,repeat:false,
    target:{tagName:'BODY'},preventDefault(){this.preveniu=true;},...extra});
  kd(ev('KeyE',{ctrlKey:true}));
  assert.equal(v.occupied,false,'Ctrl+E nao entra');
  kd(ev('KeyE',{target:{tagName:'INPUT'}}));
  assert.equal(v.occupied,false,'E em campo nao entra');
  kd(ev('KeyE'));
  assert.equal(v.occupied,true,'E limpo entra');
  const spaceBotao=ev('Space',{target:{tagName:'BUTTON'}});
  kd(spaceBotao);
  assert.equal(spaceBotao.preveniu,undefined,'Space do botao nao e roubado');
  kd(ev('KeyW',{ctrlKey:true}));kd(ev('KeyW',{altKey:true}));
  for(let i=0;i<10;i++)v.update(0.05);
  assert.equal(v.state.velocidade,0,'Ctrl/Alt+W nao acelera');
  // Trocar de aba segurando W e soltar fora: sem keyup nem blur, a
  // tecla ficava presa e o carro acelerava ao voltar (jogador ja
  // limpava em visibilitychange; o veiculo nao).
  kd(ev('KeyW'));
  for(const f of ouvintesDoc.visibilitychange??[])f();
  for(let i=0;i<10;i++)v.update(0.05);
  assert.equal(v.state.velocidade,0,'W solto fora da aba nao acelera ao voltar');
  // WASD com botao focado segue dirigindo (clicar no HUD nao mata o
  // volante), e Shift+E segue saindo.
  kd(ev('KeyW',{target:{tagName:'BUTTON'}}));
  for(let i=0;i<10;i++)v.update(0.05);
  assert.ok(v.state.velocidade>0,'W com botao focado acelera');
  // dt quebrado no adaptador: o nucleo saneava o passo, mas a roda
  // somava velocidade*dt cru — NaN/Infinity envenenava rotation.x p/
  // sempre, negativo girava ao contrario parado e dt gigante girava
  // a roda pelo dt inteiro p/ so 0,2 s de rua (subpassos capados).
  v.state.velocidade=10;
  const rodas=v.mesh.children.filter(o=>o.geometry?.type==='CylinderGeometry');
  assert.equal(rodas.length,4);
  const posAntes={...v.state.pos},rodaAntes=rodas[0].rotation.x;
  for(const dtRuim of [NaN,Infinity,-1,0])v.update(dtRuim);
  assert.deepEqual(v.state.pos,posAntes,'dt invalido nao move o carro');
  assert.equal(v.state.velocidade,10,'dt invalido nao mexe na velocidade');
  assert.equal(rodas[0].rotation.x,rodaAntes,'dt invalido nao gira/envenena a roda');
  v.update(10);
  assert.ok(Number.isFinite(rodas[0].rotation.x),'dt gigante: roda finita');
  assert.ok(rodas[0].rotation.x-rodaAntes<7,
    'dt gigante gira no maximo o teto de 0,2 s de rua');
  assert.ok(v.state.pos.z-posAntes.z<2.3,'dt gigante anda no maximo 0,2 s');
  ku(ev('KeyW'));v.state.velocidade=0;
  kd(ev('KeyE',{shiftKey:true}));
  assert.equal(v.occupied,false,'Shift+E sai');
  // Fronteira de evento (SSOT dialogoFoco, mesma regua do jogador):
  // getter hostil em modificador/target/code/repeat/tagName lancava
  // o erro cru no handler global, flag coagida ('false' truthy)
  // bloqueava a tecla sa e keyup hostil idem. Ilegivel nao inventa
  // comando; coagido nao bloqueia; soltura ilegivel limpa tudo.
  const hostil=campo=>{
    const e=ev('KeyE');
    Object.defineProperty(e,campo,{get(){throw new Error('boom');}});
    return e;
  };
  for(const campo of ['ctrlKey','target','code','repeat']){
    kd(hostil(campo));
    assert.equal(v.occupied,false,'hostil em '+campo+' nao entra nem lanca');
  }
  kd(ev('KeyE',{target:Object.defineProperty({},
    'tagName',{get(){throw new Error('boom');}})}));
  assert.equal(v.occupied,false,'tagName hostil nao entra nem lanca');
  kd(ev('KeyE',{ctrlKey:'false'}));
  assert.equal(v.occupied,true,"ctrlKey 'false' coagido nao bloqueia o E");
  kd(ev('Space',{preventDefault:'false'}));
  ku(ev('Space'));
  kd(ev('KeyW'));
  ku(hostil('code'));
  for(let i=0;i<10;i++)v.update(0.05);
  assert.equal(v.state.velocidade,0,'keyup ilegivel limpa o W preso');
  kd(ev('KeyE'));
  assert.equal(v.occupied,false,'E limpo segue saindo');
  v.dispose();
  globalThis.addEventListener=()=>{};
  delete globalThis.document;
  n++;console.log('ok',n,'teclado: modificador/campo/botao/aba nao comandam o carro');
}
// forcar coagido furava a guarda de interacao: 'false'/1 truthy
// entravam/saiam atras do menu/pausa/nadando, e opcoes null lancava
// TypeError em vez do contrato {ok,motivo}. So forcar===true forca
// (restore/restart declarados do main), mesma regua do podeInteragir.
{
  globalThis.addEventListener=()=>{};
  const {createDrivableVehicle}=await import('../src/veiculoDirigivel.js');
  const montar=()=>createDrivableVehicle({add(){},remove(){}},
    {config:{spawn:[0,0,0],obstacles:[]},
     simulation:{routes:[{id:'chile',project:()=>({s:0}),
       at:()=>({p:[0,0,0],direction:[0,0,1]})}],cars:[],pedestrians:[],
       definirVeiculoJogador(){}},
     player:{feet:[1,0,0],velocityY:0,supported:()=>true,syncCamera(){},
       physics:{body:{setTranslation(){},setNextKinematicTranslation(){}}}},
     camera:{position:{set(){}},lookAt(){}},controls:{unlock(){}},
     dimensions:[2,1.5,5],sampleGround:()=>0,podeInteragir:()=>false});
  const v=montar();
  for(const ruim of [{forcar:'false'},{forcar:1},{forcar:'true'},null,'false',1]){
    assert.deepEqual(v.entrar(ruim),{ok:false,motivo:'interacao-bloqueada'},
      'entrar nao forca com '+JSON.stringify(ruim));
    assert.equal(v.occupied,false);
  }
  assert.equal(v.entrar({forcar:true}).ok,true,'forcar:true legitimo entra');
  for(const ruim of [{forcar:'false'},{forcar:1},null]){
    assert.deepEqual(v.sair(ruim),{ok:false,motivo:'interacao-bloqueada'},
      'sair nao forca com '+JSON.stringify(ruim));
    assert.equal(v.occupied,true);
  }
  assert.equal(v.sair({forcar:true}).ok,true,'forcar:true legitimo sai');
  v.dispose();
  n++;console.log('ok',n,'forcar coagido nao fura guarda; null nao lanca');
}
// Batida recebida: a identidade do carro IA e a do contato OBB
// (sem id = 'sem-id:<indice>'). O adaptador derivava String(car.id)
// e o contato 'carro-ia:sem-id:0' nunca casava com 'undefined' —
// carro sem id encostando nao gerava evento nenhum; id duplicado
// na lista contava duas batidas no mesmo quadro.
{
  globalThis.addEventListener=()=>{};
  const {createDrivableVehicle}=await import('../src/veiculoDirigivel.js');
  const montar=(cars,trafficEnabled=true)=>createDrivableVehicle({add(){},remove(){}},{
    config:{spawn:[0,0,0],obstacles:[]},
    simulation:{routes:[{id:'chile',project:()=>({s:0}),
      at:()=>({p:[0,0,0],direction:[0,0,1]})}],cars,pedestrians:[],
      definirVeiculoJogador(){}},
    player:{feet:[1,0,0],velocityY:0,supported:()=>true,syncCamera(){},
      physics:{body:{setTranslation(){},setNextKinematicTranslation(){}}}},
    camera:{position:{set(){}},lookAt(){}},controls:{unlock(){}},
    dimensions:[2,1.5,5],sampleGround:()=>0,trafficEnabled,
    podeInteragir:()=>true});
  const semId=montar([{p:[0,0,0],direction:[0,0,1],speed:5}]);
  assert.equal(semId.entrar({forcar:true}).ok,true);
  semId.update(1/60);
  assert.equal(semId.snapshot().batidasRecebidas,1,'sem id dispara');
  assert.equal(semId.consumirBatidaRecebida()?.carroId,'sem-id:0');
  semId.update(1/60);
  assert.equal(semId.snapshot().batidasRecebidas,1,'overlap persistente nao repete');
  semId.dispose();
  const duplicado=montar([
    {id:7,p:[0,0,0],direction:[0,0,1],speed:5},
    {id:7,p:[0,0,1],direction:[0,0,1],speed:6}]);
  assert.equal(duplicado.entrar({forcar:true}).ok,true);
  duplicado.update(1/60);
  assert.equal(duplicado.snapshot().batidasRecebidas,1,
    'id duplicado e uma identidade: uma batida por quadro');
  assert.equal(duplicado.consumirBatidaRecebida()?.carroId,7);
  duplicado.dispose();
  // Fronteira do trafego: trafficEnabled coagido ('false'/1/[])
  // ligava colisao/batida com o trafego declarado desligado;
  // simulation.cars nao-array lancava no update/sair; speed
  // coagida/absurda virava evento/snapshot com velocidade
  // inventada/infinita. So true liga, sem lista nao ha contato
  // provado e sem velocidade provada vale parado (0).
  for(const desligado of ['false',1,[]]){
    const v=montar([{id:1,p:[0,0,0],direction:[0,0,1],speed:5}],desligado);
    assert.equal(v.entrar({forcar:true}).ok,true);
    v.update(1/60);
    assert.equal(v.snapshot().batidasRecebidas,0,
      'trafficEnabled '+JSON.stringify(desligado)+' nao dispara');
    assert.equal(v.sair().ok,true,'sair sem trafego nao prende');
    v.dispose();
  }
  for(const carsRuim of ['x',{},42,null]){
    const v=montar(carsRuim);
    assert.equal(v.entrar({forcar:true}).ok,true);
    v.update(1/60);
    assert.equal(v.sair().ok,true,
      'cars '+JSON.stringify(carsRuim)+' nao lanca nem prende');
    v.dispose();
  }
  // Proxy revogado: Array.isArray/get crus lancavam no adaptador,
  // embora os nucleos ja tratassem lista/direcao ilegivel como sem
  // contato provado. Lista/carro/direcao revogados nao prendem nem
  // derrubam update/sair; posicao de restore revogada cai no
  // fallback declarado.
  const revogado=o=>{const r=Proxy.revocable(o,{});r.revoke();return r.proxy;};
  for(const [nome,cars] of [['lista revogada',revogado([])],
      ['carro revogado',[revogado({})]],
      ['direcao revogada',[{id:3,p:[20,0,20],
        direction:revogado([0,0,1]),speed:5}]]]){
    const v=montar(cars);
    assert.equal(v.entrar({forcar:true}).ok,true,nome+' entra');
    v.update(1/60);
    assert.equal(v.sair().ok,true,nome+' nao lanca nem prende');
    v.dispose();
  }
  const batidaRevogada=montar([{id:4,p:[0,0,0],
    direction:revogado([0,0,1]),speed:5}]);
  assert.equal(batidaRevogada.entrar({forcar:true}).ok,true);
  batidaRevogada.update(1/60);
  assert.equal(batidaRevogada.snapshot().batidasRecebidas,1,
    'direcao revogada nao derruba a batida');
  assert.equal(batidaRevogada.consumirBatidaRecebida()?.velocidade,5);
  batidaRevogada.dispose();
  const restoreRevogado=montar([]);
  assert.deepEqual(restoreRevogado.restaurar(revogado([0,0,0]),0),
    {ok:false,motivo:'restore-posicao-invalida',fallback:'spawn',
      posicao:[0,0,0]},'restore revogado cai no spawn declarado');
  restoreRevogado.dispose();
  for(const speedRuim of ['5',Infinity,1e308,NaN]){
    const v=montar([{id:1,p:[0,0,0],direction:[0,0,1],speed:speedRuim}]);
    assert.equal(v.entrar({forcar:true}).ok,true);
    v.update(1/60);
    assert.equal(v.consumirBatidaRecebida()?.velocidade,0,
      'speed '+String(speedRuim)+' vale parado provado');
    assert.equal(v.snapshot().ultimaBatidaRecebida.velocidade,0);
    v.dispose();
  }
  const legitimo=montar([{id:2,p:[0,0,0],direction:[0,0,1],speed:-5}]);
  assert.equal(legitimo.entrar({forcar:true}).ok,true);
  legitimo.update(1/60);
  assert.equal(legitimo.consumirBatidaRecebida()?.velocidade,5,
    'speed real (re) segue exata');
  legitimo.dispose();
  n++;console.log('ok',n,'batida recebida usa a identidade do contato (sem-id/duplicado)');
}
// Getter hostil/mutante e estado ausente/congelado: mesma regua dos
// nucleos irmaos de camera — campo ilegivevel vale ausente/padrao,
// fotografia unica manda, transicao sem veiculo reprova nomeada.
ok('getter hostil nao derruba o nucleo do veiculo',()=>{
  const hostil=(base,campo)=>Object.defineProperty({...base},campo,
    {get(){throw new Error('boom');}});
  assert.deepEqual(criarVeiculo(hostil(DIM,'x')).pos,{x:0,y:0,z:0});
  assert.equal(criarVeiculo(hostil(DIM,'desconhecido')).config.velMax,28);
  assert.equal(criarVeiculo(hostil(DIM,'velMax')).config.velMax,28);
  const v=criarVeiculo({...DIM});entrar(v);
  assert.equal(passoVeiculo(v,hostil({},'acelerar'),0.016,()=>0).ok,true);
  assert.equal(passoVeiculo(hostil({ocupado:true,
    config:v.config,heading:0,velocidade:0,esterco:0},'pos'),
    {},0.016,()=>0).motivo,
    'estado-invalido');
  assert.equal(podeEntrar(hostil({ocupado:false},'pos'),[0,0,0]),false);
  assert.deepEqual(cameraChase(v,8.5,3.2,hostil({},'dt')).pos,
    cameraChase(v,8.5,3.2,{}).pos);
  assert.equal(cameraChase(hostil({
    pos:{x:0,y:0,z:0},heading:0,esterco:0},'velocidade'))
    .pos.every(Number.isFinite),true);
  assert.deepEqual(resolverContatoVeiculo({a:1},hostil({},'a')),
    {permitido:true,bloqueios:[],penetracaoAntes:1,penetracaoDepois:0});
  assert.deepEqual(entrar(null),{ok:false,motivo:'sem-veiculo'});
  assert.deepEqual(sair(null),{ok:false,motivo:'sem-veiculo',posicao:null});
  assert.deepEqual(pontoSaidaVeiculo(null),[0,0,0]);
  resetVeiculo(null,[0,0,0,0]); // sem veiculo: no-op, nao lanca
  let leituras=0;
  const mutante={ocupado:true,config:v.config,heading:0,velocidade:5,
    esterco:0,get pos(){leituras++;
      return leituras===1?{x:0,y:0,z:0}:{x:1e308,y:0,z:0};}};
  assert.equal(passoVeiculo(mutante,{acelerar:true},0.016,()=>0).ok,true);
  assert.equal(leituras,1,'pos lida uma vez');
  const congelado=Object.freeze({...criarVeiculo({...DIM}),ocupado:true});
  assert.equal(passoVeiculo(congelado,{acelerar:true},0.016,()=>0).ok,true);
});
// Spawn do dado na criacao do adaptador: o resumo era lido cru —
// loaded 'false' coagido ligava o spawn, position ausente/curta/
// absurda e getter hostil lancavam (ou spawn com undefined no
// snapshot) em vez de cair na projecao declarada da rota chile.
// So loaded===true + spawnVeiculoDoDado (SSOT do produtor) vale;
// mutante e lido uma vez e o fotografado e o spawn usado.
{
  globalThis.addEventListener=()=>{};
  const {createDrivableVehicle}=await import('../src/veiculoDirigivel.js');
  const montar=roadNetwork=>createDrivableVehicle({add(){},remove(){}},{
    config:{spawn:[0,0,0],obstacles:[]},
    simulation:{routes:[{id:'chile',project:()=>({s:0}),
      at:()=>({p:[10,0,20],direction:[0,0,1]})}],cars:[],pedestrians:[],
      definirVeiculoJogador(){}},
    player:{feet:[11,0,20],velocityY:0,supported:()=>true,syncCamera(){},
      physics:{body:{setTranslation(){},setNextKinematicTranslation(){}}}},
    camera:{position:{set(){}},lookAt(){}},controls:{unlock(){}},
    dimensions:[2,1.5,5],sampleGround:()=>0,podeInteragir:()=>true,
    roadNetwork});
  const spawnValido={position:[100,0,100],heading:0,edge_id:'e1',lane_id:'l1'};
  const bom=montar({resumo:{loaded:true,vehicleSpawn:spawnValido}});
  assert.deepEqual(bom.snapshot().spawn,[100,0,100,0],'spawn do dado exato');
  assert.equal(bom.snapshot().spawnSource,'road-network');
  assert.equal(bom.snapshot().spawnEdge,'e1');
  bom.dispose();
  for(const [nome,rn] of [
    ['loaded coagido',{resumo:{loaded:'false',vehicleSpawn:spawnValido}}],
    ['sem position',{resumo:{loaded:true,vehicleSpawn:{heading:0}}}],
    ['position curta',{resumo:{loaded:true,
      vehicleSpawn:{position:[100],heading:0}}}],
    ['heading NaN',{resumo:{loaded:true,
      vehicleSpawn:{position:[100,0,100],heading:NaN}}}],
    ['position absurda',{resumo:{loaded:true,
      vehicleSpawn:{position:[60000,0,0],heading:0}}}],
    ['y acima do teto',{resumo:{loaded:true,
      vehicleSpawn:{position:[100,6000,100],heading:0}}}],
    ['edge Symbol',{resumo:{loaded:true,
      vehicleSpawn:{...spawnValido,edge_id:Symbol('e')}}}],
    ['resumo hostil',{get resumo(){throw new Error('boom');}}],
    ['position hostil',{resumo:{loaded:true,vehicleSpawn:{
      get position(){throw new Error('boom');},heading:0}}}],
  ]){
    const v=montar(rn);
    assert.deepEqual(v.snapshot().spawn,[10,0,20,0],
      nome+' cai na projecao declarada');
    assert.equal(v.snapshot().spawnSource,'projecao-rota-chile',nome);
    assert.equal(v.snapshot().spawnEdge,null,nome);
    v.dispose();
  }
  let leituras=0;
  const posMutante=[100,0,100];
  Object.defineProperty(posMutante,'0',{get(){leituras++;
    return leituras===1?100:99999;}});
  const mutante=montar({resumo:{loaded:true,
    vehicleSpawn:{position:posMutante,heading:0,edge_id:'e1',lane_id:'l1'}}});
  assert.equal(leituras,1,'position do spawn lida uma vez');
  assert.deepEqual(mutante.snapshot().spawn,[100,0,100,0],
    'mutante publica o fotografado');
  mutante.dispose();
  n++;console.log('ok',n,'spawn do dado malformado cai na projecao, sem lancar');
}
// Sampler que devolve altura quebrada (NaN/absurda/texto) em vez de
// lancar/null: so o null era tratado e o spawn derrubava a criacao
// no criarVeiculo, em vez de cair no Y declarado do dado/rota —
// mesma semantica do sampler que lanca, na regua unica amostrarChao.
{
  globalThis.addEventListener=()=>{};
  const {createDrivableVehicle}=await import('../src/veiculoDirigivel.js');
  const montar=(sampleGround,roadNetwork=null)=>createDrivableVehicle(
    {add(){},remove(){}},{
    config:{spawn:[0,7,0],obstacles:[]},
    simulation:{routes:[{id:'chile',project:()=>({s:0}),
      at:()=>({p:[0,7,0],direction:[0,0,1]})}],cars:[],pedestrians:[],
      definirVeiculoJogador(){}},
    player:{feet:[1,7,0],velocityY:0,supported:()=>true,syncCamera(){},
      physics:{body:{setTranslation(){},setNextKinematicTranslation(){}}}},
    camera:{position:{set(){}},lookAt(){}},controls:{unlock(){}},dimensions:[2,1.5,5],sampleGround,roadNetwork,podeInteragir:()=>true});
  for(const [nome,sg] of [['NaN',()=>NaN],['absurda',()=>1e308],
      ['texto',()=>'3'],['infinita',()=>Infinity]]){
    const v=montar(sg);
    assert.deepEqual(v.snapshot().spawn,[0,7,0,0],
      nome+' cai no Y da rota');
    v.dispose();
  }
  const rn={resumo:{loaded:true,vehicleSpawn:
    {position:[10,9,10],heading:0,edge_id:'e',lane_id:'l'}}};
  const dado=montar(()=>NaN,rn);
  assert.deepEqual(dado.snapshot().spawn,[10,9,10,0],
    'dado com sampler quebrado cai no Y do dado');
  dado.dispose();
  const sao=montar(()=>3);
  assert.deepEqual(sao.snapshot().spawn,[0,3,0,0],
    'amostra sa segue mandando no Y do spawn');
  sao.dispose();
  n++;console.log('ok',n,'sampler com retorno quebrado nao derruba o spawn');
}
// Retorno do restore e snapshot vazavam ultimaRestauracao (e o
// array posicao) por referencia: mutar o retorno adulterava o
// diagnostico guardado e o snapshot seguinte mentia.
{
  globalThis.addEventListener=()=>{};
  const {createDrivableVehicle}=await import('../src/veiculoDirigivel.js');
  const v=createDrivableVehicle({add(){},remove(){}},{
    config:{spawn:[0,0,0],obstacles:[]},
    simulation:{routes:[{id:'chile',project:()=>({s:0}),
      at:()=>({p:[0,0,0],direction:[0,0,1]})}],cars:[],pedestrians:[],
      definirVeiculoJogador(){}},
    player:{feet:[0,0,0],velocityY:0,supported:()=>true,syncCamera(){},
      physics:{body:{setTranslation(){},setNextKinematicTranslation(){}}}},
    camera:{position:{set(){}},lookAt(){}},controls:{unlock(){}},
    dimensions:[2,1.5,5],sampleGround:()=>0,podeInteragir:()=>true});
  assert.equal(v.snapshot().ultimaRestauracao,null,'sem restore, null');
  const r=v.restaurar([10,0,20],0);
  assert.deepEqual(r,{ok:true,motivo:null,fallback:null,posicao:[10,0,20]});
  r.ok=false;r.posicao[0]=999;
  assert.deepEqual(v.snapshot().ultimaRestauracao,
    {ok:true,motivo:null,fallback:null,posicao:[10,0,20]},
    'mutar o retorno nao adultera o guardado');
  const s=v.snapshot();
  s.ultimaRestauracao.motivo='adulterado';s.ultimaRestauracao.posicao[2]=888;
  assert.deepEqual(v.snapshot().ultimaRestauracao,
    {ok:true,motivo:null,fallback:null,posicao:[10,0,20]},
    'mutar o snapshot nao adultera o guardado');
  const falho=v.restaurar([NaN,0,0],0);
  falho.posicao[0]=777;
  assert.deepEqual(v.snapshot().ultimaRestauracao.posicao,[0,0,0],
    'fallback tambem fotografado');
  v.dispose();
  n++;console.log('ok',n,'ultimaRestauracao fotografada no retorno e no snapshot');
}
// Fronteira restante da simulacao: cars ja era fotografado, mas
// pedestrians cru lancava em todo update dirigindo e
// definirVeiculoJogador cru (getter hostil ou callback que lanca)
// derrubava entrar/update e impedia o scene.remove no dispose.
// Sem lista/callback provado, sem atropelamento/registro declarado;
// callback sao segue recebendo resumo ao entrar e null ao sair.
{
  globalThis.addEventListener=()=>{};
  const {createDrivableVehicle}=await import('../src/veiculoDirigivel.js');
  const montar=()=>{
    const simulation={routes:[{id:'chile',project:()=>({s:0}),
      at:()=>({p:[0,0,0],direction:[0,0,1]})}],cars:[],pedestrians:[],
      definirVeiculoJogador(){}};
    let removidos=0;
    const v=createDrivableVehicle({add(){},remove(){removidos++;}},{
      config:{spawn:[0,0,0],obstacles:[]},simulation,
      player:{feet:[1,0,0],velocityY:0,supported:()=>true,syncCamera(){},
        physics:{body:{setTranslation(){},setNextKinematicTranslation(){}}}},
      camera:{position:{set(){}},lookAt(){}},controls:{unlock(){}},dimensions:[2,1.5,5],sampleGround:()=>0,podeInteragir:()=>true});
    return {v,simulation,removidos:()=>removidos};
  };
  const pedHostil=montar();
  Object.defineProperty(pedHostil.simulation,'pedestrians',
    {get(){throw new Error('boom-ped');}});
  assert.equal(pedHostil.v.entrar().ok,true,'pedestrians hostil entra');
  pedHostil.v.update(1/60);
  assert.equal(pedHostil.v.sair().ok,true,'pedestrians hostil nao prende');
  pedHostil.v.dispose();
  const pedRuim=montar();
  pedRuim.simulation.pedestrians='x';
  assert.equal(pedRuim.v.entrar().ok,true);
  pedRuim.v.update(1/60);
  assert.equal(pedRuim.v.sair().ok,true,'pedestrians nao-lista nao lanca');
  pedRuim.v.dispose();
  const defQuebrado=montar();
  defQuebrado.simulation.definirVeiculoJogador=
    ()=>{throw new Error('boom-def');};
  assert.equal(defQuebrado.v.entrar().ok,true,
    'callback que lanca nao derruba o entrar ja comprometido');
  defQuebrado.v.update(1/60);
  assert.equal(defQuebrado.v.sair().ok,true,'callback que lanca nao prende');
  assert.equal(defQuebrado.v.entrar().ok,true);
  defQuebrado.v.dispose();
  assert.equal(defQuebrado.removidos(),1,
    'dispose remove a mesh mesmo com callback quebrado');
  const defHostil=montar();
  Object.defineProperty(defHostil.simulation,'definirVeiculoJogador',
    {get(){throw new Error('boom-get');}});
  assert.equal(defHostil.v.entrar().ok,true,'getter hostil nao derruba');
  defHostil.v.update(1/60);
  defHostil.v.dispose();
  assert.equal(defHostil.removidos(),1);
  const sao=montar(),resumos=[];
  sao.simulation.definirVeiculoJogador=r=>resumos.push(r);
  assert.equal(sao.v.entrar().ok,true);
  assert.deepEqual(resumos.at(-1),{p:[0,0,0],speed:0,heading:[0,0,1]},
    'callback sao recebe o resumo ao entrar');
  assert.equal(sao.v.sair().ok,true);
  assert.equal(resumos.at(-1),null,'callback sao recebe null ao sair');
  sao.v.dispose();
  n++;console.log('ok',n,'fronteira da simulacao (pedestres/callback) nao derruba');
}
// Fronteira do jogador: feet/supported crus eram o elo restante —
// getter hostil em feet lancava no entrar/snapshot/nearPlayer,
// supported que lanca (ou getter hostil) derrubava o sair com o
// jogador preso e 'false' coagido provava chao sem suporte. Sem
// prova vale longe-do-carro/saida-sem-chao declarados; sao exato.
{
  globalThis.addEventListener=()=>{};
  const {createDrivableVehicle}=await import('../src/veiculoDirigivel.js');
  const montar=()=>{
    const player={feet:[1,0,0],velocityY:0,supported:()=>true,
      syncCamera(){},physics:{body:{setTranslation(){},
        setNextKinematicTranslation(){}}}};
    const v=createDrivableVehicle({add(){},remove(){}},{
      config:{spawn:[0,0,0],obstacles:[]},
      simulation:{routes:[{id:'chile',project:()=>({s:0}),
        at:()=>({p:[0,0,0],direction:[0,0,1]})}],cars:[],pedestrians:[],
        definirVeiculoJogador(){}},
      player,camera:{position:{set(){}},lookAt(){}},controls:{unlock(){}},
      dimensions:[2,1.5,5],sampleGround:()=>0,podeInteragir:()=>true});
    return {v,player};
  };
  for(const [nome,quebrar] of [
      ['lanca',p=>{p.supported=()=>{throw new Error('boom');};}],
      ['getter hostil',p=>Object.defineProperty(p,'supported',
        {get(){throw new Error('boom');}})],
      ["'false' coagido",p=>{p.supported=()=>'false';}]]){
    const {v,player}=montar();
    assert.equal(v.entrar().ok,true);
    quebrar(player);
    assert.deepEqual(v.sair(),{ok:false,motivo:'saida-sem-chao',lados:[
      {lado:1,motivo:'saida-sem-chao'},{lado:-1,motivo:'saida-sem-chao'}]},
      'supported '+nome+' declara sem-chao, nao lanca nem libera');
    assert.equal(v.occupied,true);
    v.dispose();
  }
  const feetHostil=montar();
  Object.defineProperty(feetHostil.player,'feet',
    {get(){throw new Error('boom-feet');}});
  assert.deepEqual(feetHostil.v.entrar(),{ok:false,motivo:'longe-do-carro'},
    'feet hostil nao entra nem lanca');
  assert.equal(feetHostil.v.nearPlayer,false);
  const snap=feetHostil.v.snapshot();
  assert.equal(snap.nearPlayer,false);
  assert.equal(snap.distanciaJogadorM,null,'sem pes provado, sem distancia');
  assert.equal(snap.dicaEntrada,false);
  feetHostil.v.dispose();
  const sao=montar();
  assert.equal(sao.v.nearPlayer,true,'pes sao segue perto');
  assert.equal(sao.v.snapshot().distanciaJogadorM,1);
  assert.equal(sao.v.entrar().ok,true);
  assert.equal(sao.v.sair().ok,true,'supported sao segue saindo');
  sao.v.dispose();
  n++;console.log('ok',n,'fronteira do jogador (feet/supported) nao derruba');
}
console.log(`${n}/${n} verdes (guardas V3-V5/V7/V8)`);
