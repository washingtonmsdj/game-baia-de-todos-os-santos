// Lean lateral ao strafar (1ª/3ª pessoa) + dip ao entrar/sair do veículo.
// Simulação determinística do núcleo puro (sem three): roda na VM e no PC.
import { criarEstadoLean, passoLean, reiniciarLean } from '../src/cameraLeanCore.js';

let ok = 0, total = 0;
const check = (nome, cond, extra = '') => { total++; if (cond) ok++; else console.log(`FALHOU ${nome} ${extra}`); };
const dt = 1 / 60;
const graus = (rad) => rad * 57.2958;

// move com velocidade constante [vx,vz] e yaw fixo; estatísticas do fim
function mover(estado, vx, vz, seg, { yaw = 0, contexto = 'pe', ocupado = false, ...opts } = {}) {
  let r, [x, y, z] = estado.ultimoAlvo ?? [0, 0, 0];
  let maiorPassoRoll = 0, ant = 0;
  for (let t = 0; t < seg; t += dt) {
    x += vx * dt; z += vz * dt;
    r = passoLean(estado, { alvo: [x, y, z], yaw, dt, contexto, veiculoOcupado: ocupado, ...opts });
    maiorPassoRoll = Math.max(maiorPassoRoll, Math.abs(graus(r.roll - ant))); ant = r.roll;
  }
  return { r, maiorPassoRoll };
}

// 1) strafe andando (3,8 m/s) inclina cheio para o lado do strafe;
//    esquerda espelha; 3ª pessoa inclina menos e desloca o ombro
let e = criarEstadoLean();
let s = mover(e, 3.8, 0, 3); // yaw 0: direita = +X
check('strafe direita lean cheio', s.r.lean > 0.95 && graus(s.r.roll) < -1.1 && graus(s.r.roll) >= -1.21,
  `lean=${s.r.lean.toFixed(2)} roll=${graus(s.r.roll).toFixed(2)}°`);
check('strafe direita desloca olhos', s.r.deslocLateral > 0.033 && s.r.deslocLateral <= 0.035,
  `desloc=${(s.r.deslocLateral * 100).toFixed(1)}cm`);
check('lean sem salto por quadro', s.maiorPassoRoll < 0.15,
  `maiorPasso=${s.maiorPassoRoll.toFixed(3)}°/quadro`);
console.log(`strafe dir 1ª: lean=${s.r.lean.toFixed(2)} roll=${graus(s.r.roll).toFixed(2)}° desloc=${(s.r.deslocLateral * 100).toFixed(1)}cm`);
e = criarEstadoLean();
s = mover(e, -3.8, 0, 3);
check('strafe esquerda espelha', s.r.lean < -0.95 && graus(s.r.roll) > 1.1 && s.r.deslocLateral < -0.033,
  `lean=${s.r.lean.toFixed(2)} roll=${graus(s.r.roll).toFixed(2)}°`);
e = criarEstadoLean();
s = mover(e, 3.8, 0, 3, { contexto: 'terceira' });
check('3ª pessoa roll menor + ombro', graus(s.r.roll) < -0.65 && graus(s.r.roll) >= -0.73
  && s.r.ombroExtra > 0.13 && s.r.ombroExtra <= 0.14,
  `roll=${graus(s.r.roll).toFixed(2)}° ombro=${(s.r.ombroExtra * 100).toFixed(0)}cm`);
console.log(`strafe dir 3ª: roll=${graus(s.r.roll).toFixed(2)}° ombro=+${(s.r.ombroExtra * 100).toFixed(0)}cm`);

// 2) frente correndo não inclina; deriva na zona morta não inclina;
//    diagonal inclina parcial; parar fecha sem salto
e = criarEstadoLean();
s = mover(e, 0, -5, 3); // yaw 0: frente = -Z
check('frente correndo sem lean', Math.abs(s.r.lean) < 0.02 && Math.abs(graus(s.r.roll)) < 0.03,
  `lean=${s.r.lean.toFixed(3)}`);
e = criarEstadoLean();
s = mover(e, 0.5, -3.8, 3);
check('deriva lateral na zona morta', Math.abs(s.r.lean) < 0.02, `lean=${s.r.lean.toFixed(3)}`);
e = criarEstadoLean();
s = mover(e, 2.69, -2.69, 3); // diagonal andando: lateral 2,69 m/s
check('diagonal lean parcial', s.r.lean > 0.55 && s.r.lean < 0.9, `lean=${s.r.lean.toFixed(2)}`);
s = mover(e, 0, 0, 3);
check('parar fecha o lean', s.r.lean === 0 && s.r.roll === 0, `lean=${s.r.lean}`);

// 3) virar o mouse correndo para frente (velocidade acompanha o yaw)
//    não gera lean; velocidade fixa com yaw girando satura sem oscilar
e = criarEstadoLean();
{
  let [x, z] = [0, 0], yaw = 0, r, leanMax = 0;
  for (let t = 0; t < 3; t += dt) {
    yaw += 1.0 * dt; // 57°/s
    x += -Math.sin(yaw) * 5 * dt; z += -Math.cos(yaw) * 5 * dt;
    r = passoLean(e, { alvo: [x, 0, z], yaw, dt, contexto: 'pe' });
    leanMax = Math.max(leanMax, Math.abs(r.lean));
  }
  check('virar correndo para frente sem lean', leanMax < 0.15, `leanMax=${leanMax.toFixed(3)}`);
}
e = criarEstadoLean();
{
  let [x, z] = [0, 0], yaw = 0, r, sinais = 0, ant = 0;
  for (let t = 0; t < 1.6; t += dt) {
    yaw += 1.0 * dt; z -= 5 * dt; // velocidade fixa -Z, vista gira
    r = passoLean(e, { alvo: [x, 0, z], yaw, dt, contexto: 'pe' });
    if (Math.sign(r.lean) !== ant && Math.abs(r.lean) > 0.05) { sinais++; ant = Math.sign(r.lean); }
  }
  check('vista girando satura sem oscilar', r.lean > 0.9 && sinais <= 1,
    `lean=${r.lean.toFixed(2)} trocasDeSinal=${sinais}`);
}

// 4) dip entrar/sair: pico, recuperação, sair menor que entrar
function transicao(estado, ocupado, alvo, contexto = 'veiculo', seg = 2) {
  let dipMin = 0, r;
  for (let t = 0; t < seg; t += dt) {
    r = passoLean(estado, { alvo, dt, contexto, veiculoOcupado: ocupado });
    dipMin = Math.min(dipMin, r.dipVeiculo);
  }
  return { r, dipMin };
}
e = criarEstadoLean();
let tr = transicao(e, false, [0, 0, 0], 'pe', 1);
check('a pé sem dip', tr.dipMin === 0 && tr.r.transicoes === 0);
tr = transicao(e, true, [10, 0, 0]); // entrar: placePlayer teleporta
check('entrar mergulha e recupera', tr.dipMin < -0.025 && tr.dipMin > -0.07 && tr.r.dipVeiculo === 0
  && tr.r.transicoes === 1 && tr.r.ultimoEvento === 'entrar',
  `pico=${(tr.dipMin * 100).toFixed(1)}cm`);
const picoEntrar = tr.dipMin;
tr = transicao(e, false, [12, 0, 0], 'pe'); // sair ao lado do carro
check('sair mergulha menor e recupera', tr.dipMin < -0.015 && tr.dipMin > picoEntrar
  && tr.r.dipVeiculo === 0 && tr.r.ultimoEvento === 'sair',
  `pico=${(tr.dipMin * 100).toFixed(1)}cm entrar=${(picoEntrar * 100).toFixed(1)}cm`);
console.log(`dip veículo: entrar pico=${(picoEntrar * 100).toFixed(1)}cm sair pico=${(tr.dipMin * 100).toFixed(1)}cm`);

// 5) spam de E não empilha; spawn ocupado não mergulha; top-down
//    (neutro) conta a transição sem dip; desligado idem
e = criarEstadoLean();
transicao(e, false, [0, 0, 0], 'pe', 0.5);
let dipMinSpam = 0;
for (let i = 0; i < 10; i++) {
  const t2 = transicao(e, i % 2 === 0, [i, 0, 0], i % 2 === 0 ? 'veiculo' : 'pe', 0.1);
  dipMinSpam = Math.min(dipMinSpam, t2.dipMin);
}
check('spam entrar/sair não empilha', dipMinSpam > -0.07, `pico=${(dipMinSpam * 100).toFixed(1)}cm`);
e = criarEstadoLean();
tr = transicao(e, true, [0, 0, 0], 'veiculo', 1);
check('spawn já no veículo sem dip', tr.dipMin === 0 && tr.r.transicoes === 0);
e = criarEstadoLean();
transicao(e, false, [0, 0, 0], 'neutro', 0.5);
tr = transicao(e, true, [10, 0, 0], 'neutro', 1);
check('top-down conta transição sem dip', tr.dipMin === 0 && tr.r.transicoes === 1);
e = criarEstadoLean();
transicao(e, false, [0, 0, 0], 'pe', 0.5);
tr = transicao(e, true, [10, 0, 0], 'veiculo', 1);
check('dip desligável', (() => {
  const e2 = criarEstadoLean();
  transicao(e2, false, [0, 0, 0], 'pe', 0.5);
  let m = 0, r;
  for (let t = 0; t < 1; t += dt) {
    r = passoLean(e2, { alvo: [10, 0, 0], dt, contexto: 'veiculo', veiculoOcupado: true, dipAtivo: false });
    m = Math.min(m, r.dipVeiculo);
  }
  return m === 0 && r.transicoes === 1;
})());

// 6) teleporte zera lean; dt grande estável; reiniciar não redispara dip
e = criarEstadoLean();
mover(e, 3.8, 0, 2);
let r = passoLean(e, { alvo: [500, 0, 500], dt, contexto: 'pe' });
for (let t = 0; t < 1; t += dt) r = passoLean(e, { alvo: [500, 0, 500], dt, contexto: 'pe' });
check('teleporte zera lean', r.lean === 0, `lean=${r.lean}`);
// teleporte vertical no mesmo XZ (restore Alta↔Baixa) idem, já no
// quadro do salto; queda real de 20 m/s strafando não zera.
e = criarEstadoLean();
mover(e, 3.8, 0, 2);
r = passoLean(e, { alvo: [e.ultimoAlvo[0], 70, 0], dt, contexto: 'pe' });
check('teleporte vertical zera lean', r.lean === 0 && r.velLateral === 0,
  `lean=${r.lean} velLateral=${r.velLateral}`);
e = criarEstadoLean();
mover(e, 3.8, 0, 2);
r = passoLean(e, { alvo: [e.ultimoAlvo[0] + 3.8 * dt, -20 * dt, 0], dt, contexto: 'pe' });
check('queda real não zera lean', r.lean > 0.9, `lean=${r.lean}`);
e = criarEstadoLean();
{
  let x = 0;
  for (let t = 0; t < 3; t += 0.25) { x += 3.8 * 0.25; r = passoLean(e, { alvo: [x, 0, 0], dt: 0.25, contexto: 'pe' }); }
  check('dt=0,25 estável', r.lean > 0.9 && r.lean <= 1, `lean=${r.lean.toFixed(2)}`);
}
e = criarEstadoLean();
transicao(e, false, [0, 0, 0], 'pe', 0.5);
transicao(e, true, [10, 0, 0], 'veiculo', 2);
reiniciarLean(e);
tr = transicao(e, true, [10, 0, 0], 'veiculo', 1);
check('reiniciar (troca de modo) não redispara dip', tr.dipMin === 0 && tr.r.transicoes === 1);

// 7) alvo/yaw inválidos não envenenam: NaN não amostra nem grava
{
  const eNaN = criarEstadoLean();
  mover(eNaN, 3.8, 0, 1);
  const rNaN = passoLean(eNaN, { alvo: [NaN, 0, 0], yaw: NaN, dt, contexto: 'pe' });
  check('alvo/yaw NaN saída finita',
    [rNaN.roll, rNaN.lean, rNaN.velLateral].every(Number.isFinite),
    `roll=${rNaN.roll} lean=${rNaN.lean}`);
  const sDepois = mover(eNaN, 3.8, 0, 1);
  check('passo válido depois do NaN recupera lean', sDepois.r.lean > 0.9,
    `lean=${sDepois.r.lean.toFixed(2)}`);
}

// 8) integração: cameraModos real (three) — strafe inclina em 1ª/3ª,
//    entrar/sair mergulha via deslocamentoBobMundo. Na VM sem three pula.
try {
  const THREE = await import('three');
  const { criarCameraModos } = await import('../src/cameraModos.js');
  const topDown = { active: true, toggle() { this.active = !this.active; },
    update() {}, snapshot: () => ({ yaw: 0, active: true }) };
  const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const modos = criarCameraModos({ camera, topDown });
  modos.set('primeira-pessoa', [0, 0, 0]);
  let x = 0;
  for (let t = 0; t < 3; t += dt) { x += 3.8 * dt; modos.update(dt, [x, 0, 0]); }
  let snap = modos.snapshot();
  const off = modos.deslocamentoBobMundo();
  check('integração strafe 1ª inclina', graus(camera.rotation.z) < -1.0
    && snap.lean.lean > 0.95 && off[0] > 0.03,
    `roll=${graus(camera.rotation.z).toFixed(2)}° lean=${snap.lean.lean} offX=${(off[0] * 100).toFixed(1)}cm`);
  // entrar no veículo (alvo teleporta para o carro), dip via offset Y
  let dipMin = 0;
  for (let t = 0; t < 2; t += dt) {
    modos.update(dt, [x + 2, 0, 0], { veiculoOcupado: true });
    dipMin = Math.min(dipMin, modos.deslocamentoBobMundo()[1]);
  }
  snap = modos.snapshot();
  check('integração dip entrar', dipMin < -0.025 && dipMin > -0.07
    && snap.lean.ultimoEvento === 'entrar' && snap.lean.dipVeiculo === 0,
    `pico=${(dipMin * 100).toFixed(1)}cm`);
  dipMin = 0;
  for (let t = 0; t < 2; t += dt) {
    modos.update(dt, [x + 4, 0, 0], { veiculoOcupado: false });
    dipMin = Math.min(dipMin, modos.deslocamentoBobMundo()[1]);
  }
  snap = modos.snapshot();
  check('integração dip sair', dipMin < -0.015 && dipMin > -0.06
    && snap.lean.ultimoEvento === 'sair' && snap.lean.transicoes === 2,
    `pico=${(dipMin * 100).toFixed(1)}cm`);
  // 3ª pessoa strafando: roll menor, ombro desloca
  const camera3 = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const modos3 = criarCameraModos({ camera: camera3, topDown });
  modos3.set('terceira-pessoa', [0, 0, 0]);
  x = 0;
  for (let t = 0; t < 4; t += dt) { x += 3.8 * dt; modos3.update(dt, [x, 0, 0]); }
  snap = modos3.snapshot();
  check('integração strafe 3ª', graus(camera3.rotation.z) < -0.6
    && graus(camera3.rotation.z) >= -0.8 && snap.lean.ombroExtra > 0.13,
    `roll=${graus(camera3.rotation.z).toFixed(2)}° ombro=${snap.lean.ombroExtra}`);
  // desligado via parâmetros
  const camera2 = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const modos2 = criarCameraModos({ camera: camera2, topDown,
    parametros: { leanStrafe: false, dipVeiculo: false } });
  modos2.set('primeira-pessoa', [0, 0, 0]);
  x = 0;
  for (let t = 0; t < 3; t += dt) { x += 3.8 * dt; modos2.update(dt, [x, 0, 0]); }
  dipMin = 0;
  for (let t = 0; t < 1; t += dt) {
    modos2.update(dt, [x + 2, 0, 0], { veiculoOcupado: true });
    dipMin = Math.min(dipMin, modos2.deslocamentoBobMundo()[1]);
  }
  check('integração desligado neutro', camera2.rotation.z === 0 && dipMin === 0
    && modos2.snapshot().lean.lean === 0,
    `roll=${camera2.rotation.z} dip=${dipMin}`);
  console.log(`integração: lean=${JSON.stringify(snap.lean)}`);
} catch (err) {
  if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
  console.log('BOAS-PULADO: integração pulada (sem three)');
}

// parâmetros inválidos não divergem: tau negativo invertia o EMA
// (strafe para a direita inclina para a esquerda, velLateral −69).
{
  const eInv = criarEstadoLean(); let rInv;
  for (let i = 0; i < 60; i++) rInv = passoLean(eInv,
    { alvo: [i * 3.8 * dt, 0, 0], yaw: 0, dt, contexto: 'pe',
      parametros: { tauVelLateral: -0.12, tauLean: 0,
        velLateralInicio: 3.8, velLateralCheia: 3.8, rollMax: 1e308 } });
  check('parâmetros inválidos: lean finito e no sinal certo',
    [rInv.roll, rInv.deslocLateral, rInv.ombroExtra, rInv.lean,
      rInv.velLateral].every(Number.isFinite)
      && rInv.velLateral > 0 && rInv.lean >= 0 && Math.abs(rInv.roll) <= 0.5,
    `velLateral=${rInv.velLateral} lean=${rInv.lean} roll=${rInv.roll}`);
}

// 'false' (URL/save) nao vira transicao 'entrar' nem liga lean/dip.
{
  const e = criarEstadoLean();
  passoLean(e, { alvo: [0, 0, 0], yaw: 0, dt, contexto: 'pe',
    veiculoOcupado: false });
  const r = passoLean(e, { alvo: [0, 0, 0], yaw: 0, dt, contexto: 'pe',
    veiculoOcupado: 'false', leanAtivo: 'false', dipAtivo: 'false' });
  check("'false' nao entra no veiculo", r.transicoes === 0
    && r.ultimoEvento === null && r.dipVeiculo === 0,
    `transicoes=${r.transicoes} evento=${r.ultimoEvento} dip=${r.dipVeiculo}`);
}

check('opções null = padrão', JSON.stringify(passoLean(criarEstadoLean(), null))
  === JSON.stringify(passoLean(criarEstadoLean(), {})));

// getter hostil em opções/parâmetros/alvo/estado não derruba o
// passo: campo ilegível vale o padrão/neutro declarado, campo são
// ao lado segue valendo e estado congelado devolve a saída sem
// lançar (mesma régua do chase auto; o lean tinha ficado).
{
  const neutro = { roll: 0, deslocLateral: 0, ombroExtra: 0, lean: 0,
    velLateral: 0, dipVeiculo: 0, transicoes: 0, ultimoEvento: null };
  const alvoHostil = [0, 0, 0];
  Object.defineProperty(alvoHostil, '0',
    { get() { throw new Error('boom'); } });
  const casos = [
    passoLean(criarEstadoLean(), { alvo: [0, 0, 0], dt,
      parametros: { get rollMax() { throw new Error('boom'); } } }),
    passoLean(criarEstadoLean(),
      { get alvo() { throw new Error('boom'); }, dt }),
    passoLean(criarEstadoLean(), { alvo: alvoHostil, dt }),
    passoLean(criarEstadoLean(), { alvo: [0, 0, 0], dt,
      get contexto() { throw new Error('boom'); } }),
    passoLean({ get lean() { throw new Error('boom'); },
      get ultimoAlvo() { throw new Error('boom'); } },
      { alvo: [0, 0, 0], dt }),
    passoLean(null, { alvo: [0, 0, 0], dt }),
    passoLean(Object.freeze(criarEstadoLean()),
      { alvo: [0, 0, 0], dt }),
  ];
  check('getter hostil vale neutro sem lançar',
    casos.every((r) => JSON.stringify(r) === JSON.stringify(neutro)),
    JSON.stringify(casos));
  const revogado = (o) => { const r = Proxy.revocable(o, {}); r.revoke(); return r.proxy; };
  const eRev = criarEstadoLean(); eRev.ultimoAlvo = revogado([0, 0, 0]);
  check('alvo/ultimoAlvo revogados valem neutro sem lançar',
    JSON.stringify(passoLean(criarEstadoLean(),
      { alvo: revogado([0, 0, 0]), dt })) === JSON.stringify(neutro)
      && JSON.stringify(passoLean(eRev, { alvo: [0, 0, 0], dt }))
        === JSON.stringify(neutro)
      && JSON.stringify(eRev.ultimoAlvo) === '[0,0,0]');
  check('reiniciar estado ausente/congelado sem lançar',
    JSON.stringify(reiniciarLean(null))
      === JSON.stringify(criarEstadoLean())
      && JSON.stringify(reiniciarLean(Object.freeze(criarEstadoLean())))
        === JSON.stringify(criarEstadoLean()));
  // contador/evento envenenados não vazam: 'x'++ virava NaN no
  // snapshot e ultimoEvento objeto ia cru.
  const eEnv = criarEstadoLean();
  eEnv.transicoes = 'x'; eEnv.ultimoEvento = {};
  passoLean(eEnv, { alvo: [0, 0, 0], dt, veiculoOcupado: false });
  const rEnv = passoLean(eEnv,
    { alvo: [0, 0, 0], dt, veiculoOcupado: true });
  check('transicoes/ultimoEvento envenenados saneiam',
    rEnv.transicoes === 1 && rEnv.ultimoEvento === 'entrar'
      && eEnv.transicoes === 1,
    `transicoes=${rEnv.transicoes} evento=${rEnv.ultimoEvento}`);
  // parâmetro mutante é lido uma única vez: a 1ª leitura (0) manda
  // no roll mesmo com lean cheio de strafe sustentado.
  const eMut = criarEstadoLean();
  mover(eMut, 3.8, 0, 2);
  let leituras = 0;
  const rMut = passoLean(eMut,
    { alvo: [eMut.ultimoAlvo[0] + 3.8 * dt, 0, 0], dt, contexto: 'pe',
      parametros: { get rollMax() {
        leituras++; return leituras === 1 ? 0 : 0.5; } } });
  check('parâmetro mutante lido uma vez',
    leituras === 1 && rMut.roll === 0 && rMut.lean > 0.9,
    `leituras=${leituras} roll=${rMut.roll} lean=${rMut.lean}`);
}

console.log(`test-camera-lean ${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
