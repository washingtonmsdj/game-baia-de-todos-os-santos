// Soft-lock de overlap (V2): resolverContatoVeiculo puro + passos com
// passoVeiculo replicando a resolucao do adaptador (reverter so o passo
// que aumenta penetracao; contador edge-trigger por contato novo).
import { criarVeiculo, entrar, passoVeiculo,
  resolverContatoVeiculo } from '../src/veiculoCore.js';
let ok = 0, bad = 0; const check = (n, c) => { c ? ok++ : bad++; console.log(c ? 'ok' : 'FAIL', n); };
const COMP = 5.125, RAIO = COMP * 0.82; // fixture declarada, mesmo raio do adaptador
const dt = 1 / 60;

// 1. contrato puro
check('entrar em contato novo bloqueia',
  resolverContatoVeiculo({}, { 'carro-ia:1': 0.1 }).permitido === false);
check('reduzir penetracao permite (escape)',
  resolverContatoVeiculo({ 'carro-ia:1': 2 }, { 'carro-ia:1': 1.9 }).permitido === true);
check('penetracao igual permite (tangencial/parado)',
  resolverContatoVeiculo({ 'carro-ia:1': 2 }, { 'carro-ia:1': 2 }).permitido === true);
check('escapar de um entrando em outro novo bloqueia',
  resolverContatoVeiculo({ 'carro-ia:1': 2 },
    { 'carro-ia:1': 1.9, 'obstaculo:0': 0.1 }).permitido === false);
// Mapa de contatos grande nao estoura a pilha do Math.max com spread.
{
  const muitos = {};
  for (let i = 0; i < 200000; i++) muitos['c' + i] = 0.1;
  muitos['z'] = 0.5;
  const r = resolverContatoVeiculo(muitos, muitos);
  check('200 mil contatos sem RangeError e penetracao exata',
    r.permitido === true && r.penetracaoAntes === 0.5
    && r.penetracaoDepois === 0.5 && r.bloqueios.length === 0);
}

// Harness minimo do adaptador: profundidades -> resolver -> reverte ou aceita.
function simular({ pos, heading, entrada, profundidade, passos, pararAoSair = false }) {
  const v = criarVeiculo({ x: pos[0], y: 0, z: pos[1], heading, comprimento: COMP, largura: 2, altura: 1.5 });
  entrar(v);
  let bloqueiosContados = new Map(), collisions = 0, bloqueados = 0, maiorSalto = 0;
  for (let i = 0; i < passos; i++) {
    const prev = { ...v.pos }, prevHeading = v.heading;
    passoVeiculo(v, entrada, dt, () => 0);
    const antes = profundidade(prev.x, prev.z), depois = profundidade(v.pos.x, v.pos.z);
    const contato = resolverContatoVeiculo(antes, depois);
    if (!contato.permitido) {
      v.pos = prev; v.heading = prevHeading; v.velocidade = 0; bloqueados++;
      for (const id of contato.bloqueios) {
        const onde = bloqueiosContados.get(id);
        if (!onde || Math.hypot(v.pos.x - onde[0], v.pos.z - onde[1]) > 2) {
          collisions++; bloqueiosContados.set(id, [v.pos.x, v.pos.z]); }
      }
    } else {
      maiorSalto = Math.max(maiorSalto, Math.hypot(v.pos.x - prev.x, v.pos.z - prev.z));
    }
    if (pararAoSair && Object.keys(depois).length === 0 && i > 0) return { v, collisions, bloqueados, maiorSalto, passosUsados: i + 1 };
  }
  return { v, collisions, bloqueados, maiorSalto, passosUsados: passos };
}
const circulo = (x, z) => {
  const prof = RAIO - Math.hypot(x, z);
  return prof > 0 ? { 'carro-ia:1': prof } : {};
};

// 2. sobreposto acelerando para longe: sai sem teleporte
{
  const r = simular({ pos: [0, 2], heading: 0, entrada: { acelerar: true },
    profundidade: circulo, passos: 180, pararAoSair: true });
  check(`escape do overlap em <=180 passos (${r.passosUsados})`,
    Math.hypot(r.v.pos.x, r.v.pos.z) >= RAIO && r.passosUsados <= 180);
  check(`escape sem salto >0,5 m/passo (maior ${r.maiorSalto.toFixed(3)})`, r.maiorSalto <= 0.5);
  check('escape sem colisao contada', r.collisions === 0 && r.bloqueados === 0);
}
// 3. sobreposto acelerando para dentro: nao avanca, velocidade zera
{
  const r = simular({ pos: [0, 2], heading: Math.PI, entrada: { acelerar: true },
    profundidade: circulo, passos: 120 });
  check('para dentro: posicao nao avanca alem do inicio', r.v.pos.z >= 2 - 1e-9);
  check('para dentro: velocidade final 0', r.v.velocidade === 0);
}
// 4. parado sobreposto 120 passos: nenhum bloqueio
{
  const r = simular({ pos: [0, 2], heading: 0, entrada: {},
    profundidade: circulo, passos: 120 });
  check('parado sobreposto: 0 bloqueios, collisions <=1',
    r.bloqueados === 0 && r.collisions <= 1);
}
// 5. segurar W contra AABB 120 passos: exatamente 1 incremento
{
  // AABB z em [5,10] encolhida 0,3 (margem do adaptador): dentro se z>5,3
  const aabb = (x, z) => {
    const prof = Math.min(x - (-5 + 0.3), (5 - 0.3) - x, z - (5 + 0.3), (10 - 0.3) - z);
    return prof > 0 ? { 'obstaculo:0': prof } : {};
  };
  const r = simular({ pos: [0, 5.0], heading: 0, entrada: { acelerar: true },
    profundidade: aabb, passos: 120 });
  check(`W contra parede 120 passos: collisions=${r.collisions} (edge-trigger)`,
    r.collisions === 1);
  check('W contra parede: nao penetra alem da margem', r.v.pos.z <= 5.3 + 1e-9);
}
console.log(`${ok}/${ok + bad} checks`);
process.exit(bad ? 1 : 0);
