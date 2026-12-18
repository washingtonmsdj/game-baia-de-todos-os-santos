// Bob de corrida sutil + landing dip em 1ª pessoa.
// Simulação determinística do núcleo puro (sem three): roda na VM e no PC.
import { criarEstadoBob, passoBob, reiniciarBob } from '../src/cameraBobCore.js';

let ok = 0, total = 0;
const check = (nome, cond, extra = '') => { total++; if (cond) ok++; else console.log(`FALHOU ${nome} ${extra}`); };
const dt = 1 / 60;
const graus = (rad) => rad * 57.2958;

// corre em linha reta; devolve estatísticas do trecho final
function reta(estado, vel, seg, { grade = 0, contexto = 'pe', ...opts } = {}) {
  let r, x = estado.ultimoAlvo?.[0] ?? 0, y = estado.ultimoAlvo?.[1] ?? 0;
  let bobMin = 1, bobMax = -1, latMax = 0, rollMax = 0, maiorPasso = 0, ant = 0;
  let faseAnt = Number.isFinite(estado.fase)
    ? ((estado.fase % (4 * Math.PI)) + 4 * Math.PI) % (4 * Math.PI) : 0;
  let ciclos = 0;
  for (let t = 0; t < seg; t += dt) {
    x += vel * dt; y += vel * grade * dt;
    r = passoBob(estado, { alvo: [x, y, 0], dt, contexto, ...opts });
    // fase faz wrap em 4π: acumula o delta curto entre quadros
    let dFase = r.fase - faseAnt;
    if (dFase < -2 * Math.PI) dFase += 4 * Math.PI;
    if (dFase > 2 * Math.PI) dFase -= 4 * Math.PI;
    ciclos += dFase / (2 * Math.PI); faseAnt = r.fase;
    if (t > seg - 2) {
      bobMin = Math.min(bobMin, r.bobY); bobMax = Math.max(bobMax, r.bobY);
      latMax = Math.max(latMax, Math.abs(r.lateral));
      rollMax = Math.max(rollMax, Math.abs(r.roll));
    }
    maiorPasso = Math.max(maiorPasso, Math.abs(r.deslocamentoY - ant)); ant = r.deslocamentoY;
  }
  return { r, bobMin, bobMax, latMax, rollMax, maiorPasso, ciclos };
}

// 1) andar (3,8) sem bob; correr (5,0) amplitude/frequência calibradas
let e = criarEstadoBob();
let s = reta(e, 3.8, 5);
check('andar sem bob', s.bobMax < 0.001 && s.r.envelope < 0.02,
  `bobMax=${(s.bobMax * 100).toFixed(2)}cm envelope=${s.r.envelope.toFixed(3)}`);
s = reta(e, 5.0, 6);
check('correr amplitude vertical', s.bobMax > 0.020 && s.bobMax <= 0.0245 && s.bobMin < -0.020,
  `faixa=${(s.bobMin * 100).toFixed(1)}..${(s.bobMax * 100).toFixed(1)}cm`);
check('correr lateral e roll sutis', s.latMax > 0.011 && s.latMax <= 0.0145 && graus(s.rollMax) <= 0.26,
  `lateral=${(s.latMax * 100).toFixed(1)}cm roll=${graus(s.rollMax).toFixed(2)}°`);
const hz = s.ciclos / 6;
check('frequência pela passada', hz > 2.6 && hz < 3.1, `hz=${hz.toFixed(2)} (5 m/s ÷ 1,75 m)`);
check('bob sem salto por quadro', s.maiorPasso < 0.008,
  `maiorPasso=${(s.maiorPasso * 100).toFixed(2)}cm/quadro`);
console.log(`bob correndo: vertical ±${(s.bobMax * 100).toFixed(1)}cm lateral ±${(s.latMax * 100).toFixed(1)}cm roll ${graus(s.rollMax).toFixed(2)}° ${hz.toFixed(2)}Hz`);

// 2) parar fecha o envelope sem salto; desligado não balança
let maiorPasso = 0, ant = s.r.deslocamentoY, r;
for (let t = 0; t < 4; t += dt) {
  r = passoBob(e, { alvo: e.ultimoAlvo, dt, contexto: 'pe' });
  maiorPasso = Math.max(maiorPasso, Math.abs(r.deslocamentoY - ant)); ant = r.deslocamentoY;
}
check('parar fecha o bob', r.envelope === 0 && Math.abs(r.deslocamentoY) < 0.0005,
  `envelope=${r.envelope} dy=${(r.deslocamentoY * 100).toFixed(2)}cm`);
check('fechar sem salto', maiorPasso < 0.004, `maiorPasso=${(maiorPasso * 100).toFixed(2)}cm/quadro`);
e = criarEstadoBob();
s = reta(e, 5.0, 5, { bobAtivo: false });
check('bob desligável', s.bobMax === 0 && s.r.envelope === 0, `bobMax=${s.bobMax}`);

// 3) pulo: sobe, cai, pousa — dip leve com pico e recuperação sem oscilar
function pulo(estado, velQueda, { dipAtivo = true, altura = 0 } = {}) {
  // parado no chão, sobe a 4,4 m/s desacelerando, cai até -velQueda, pousa;
  // com altura, começa caindo dela (queda longa)
  let r = passoBob(estado, { alvo: [0, altura, 0], dt, contexto: 'pe', dipAtivo });
  let y = altura, vy = altura > 0 ? 0 : 4.4, dipMin = 0, dipMaxPos = 0, pousouEm = -1, recuperouEm = -1, pitchMin = 0;
  for (let t = 0; t < 4; t += dt) {
    vy -= 9.8 * dt; y += vy * dt;
    if (y <= 0 && vy < 0) { y = 0; vy = 0; }
    if (vy < -velQueda) vy = -velQueda;
    r = passoBob(estado, { alvo: [0, y, 0], dt, contexto: 'pe', dipAtivo });
    dipMin = Math.min(dipMin, r.dip); dipMaxPos = Math.max(dipMaxPos, r.dip);
    pitchMin = Math.min(pitchMin, r.pitchDip);
    if (r.pousou && pousouEm < 0) pousouEm = t;
    if (pousouEm >= 0 && recuperouEm < 0 && r.dip === 0 && t > pousouEm) recuperouEm = t - pousouEm;
  }
  return { r, dipMin, dipMaxPos, pitchMin, recuperouEm };
}
e = criarEstadoBob();
let p = pulo(e, 4.4);
check('pouso de pulo dispara dip', p.r.pousos === 1 && p.dipMin < -0.03 && p.dipMin > -0.075,
  `pousos=${p.r.pousos} pico=${(p.dipMin * 100).toFixed(1)}cm`);
check('dip pitch para baixo leve', graus(p.pitchMin) < -0.5 && graus(p.pitchMin) > -1.6,
  `pitch=${graus(p.pitchMin).toFixed(2)}°`);
check('dip recupera sem oscilar', p.recuperouEm > 0 && p.recuperouEm < 1.0 && p.dipMaxPos < 0.012,
  `recuperou=${p.recuperouEm.toFixed(2)}s overshoot=${(p.dipMaxPos * 100).toFixed(1)}cm`);
console.log(`dip pulo: pico=${(p.dipMin * 100).toFixed(1)}cm pitch=${graus(p.pitchMin).toFixed(2)}° recupera=${p.recuperouEm.toFixed(2)}s`);
e = criarEstadoBob();
p = pulo(e, 9, { altura: 5 }); // queda de 5 m: teto do impulso
check('queda longa dip com teto', p.dipMin < -0.05 && p.dipMin > -0.095,
  `pico=${(p.dipMin * 100).toFixed(1)}cm`);
e = criarEstadoBob();
p = pulo(e, 4.4, { dipAtivo: false });
check('dip desligável', p.r.pousos === 0 && p.dipMin === 0, `pousos=${p.r.pousos}`);

// 4) sem falso pouso: escada descendo correndo, ladeira descendo, degrau
e = criarEstadoBob();
let x = 0, y = 0;
for (let t = 0; t < 6; t += dt) {
  x += 5 * dt; y = -Math.floor(x / 0.3) * 0.17;
  r = passoBob(e, { alvo: [x, y, 0], dt, contexto: 'pe' });
}
check('escada descendo sem dip', r.pousos === 0 && r.dip === 0, `pousos=${r.pousos}`);
e = criarEstadoBob();
s = reta(e, 5, 5, { grade: -0.20 });
for (let t = 0; t < 2; t += dt) r = passoBob(e, { alvo: e.ultimoAlvo, dt, contexto: 'pe' });
check('ladeira descendo sem dip', r.pousos === 0, `pousos=${r.pousos}`);

// 5) no ar o bob fecha; teleporte/neutro zeram; dt grande estável
e = criarEstadoBob(); reta(e, 5, 4);
for (let t = 0; t < 0.6; t += dt) { // cai correndo para frente
  const a = e.ultimoAlvo;
  r = passoBob(e, { alvo: [a[0] + 5 * dt, a[1] - 4 * dt, 0], dt, contexto: 'pe' });
}
check('no ar envelope fecha', r.envelope < 0.35, `envelope=${r.envelope.toFixed(2)}`);
r = passoBob(e, { alvo: [500, 0, 500], dt, contexto: 'pe' });
check('teleporte neutro', r.envelope === 0 && r.dip === 0 && r.deslocamentoY === 0);
e = criarEstadoBob(); reta(e, 5, 4);
for (let t = 0; t < 3; t += dt) r = passoBob(e, { alvo: e.ultimoAlvo, dt, contexto: 'neutro' });
check('neutro fecha bob', r.envelope === 0 && Math.abs(r.deslocamentoY) < 0.0005);
e = criarEstadoBob();
for (let t = 0; t < 6; t += 0.25) r = passoBob(e, { alvo: [5 * t, 0, 0], dt: 0.25, contexto: 'pe' });
check('dt=0,25 estável', Number.isFinite(r.deslocamentoY) && Math.abs(r.deslocamentoY) <= 0.025
  && r.envelope > 0.9, `dy=${(r.deslocamentoY * 100).toFixed(1)}cm envelope=${r.envelope.toFixed(2)}`);
reiniciarBob(e);
r = passoBob(e, { alvo: [0, 0, 0], dt, contexto: 'pe' });
check('reiniciar neutro', r.envelope === 0 && r.dip === 0 && r.deslocamentoY === 0);

// 6) alvo inválido não envenena: NaN não amostra nem grava ultimoAlvo
{
  const eNaN = criarEstadoBob();
  reta(eNaN, 5, 1);
  const rNaN = passoBob(eNaN, { alvo: [NaN, 0, 0], dt, contexto: 'pe' });
  check('alvo NaN saída finita',
    [rNaN.deslocamentoY, rNaN.envelope, rNaN.velocidade].every(Number.isFinite),
    `dy=${rNaN.deslocamentoY} envelope=${rNaN.envelope}`);
  const rDepois = reta(eNaN, 5, 1);
  check('passo válido depois do NaN recupera envelope', rDepois.r.envelope > 0.9,
    `envelope=${rDepois.r.envelope.toFixed(2)}`);
}

// 7) integração: cameraModos real (three) — 1ª pessoa correndo balança,
// pouso mergulha, desligado não mexe. Na VM sem three pula.
try {
  const THREE = await import('three');
  const { criarCameraModos } = await import('../src/cameraModos.js');
  const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const topDown = { active: true, toggle() { this.active = !this.active; },
    update() {}, snapshot: () => ({ yaw: 0, active: true }) };
  const modos = criarCameraModos({ camera, topDown });
  modos.set('primeira-pessoa', [0, 0, 0]);
  x = 0; let z = 0, dyMin = 1, dyMax = -1, rollMax = 0;
  for (let t = 0; t < 6; t += dt) {
    z -= 5 * dt; modos.update(dt, [0, 0, z]); // frente (-Z): isola o bob do lean de strafe
    if (t > 4) {
      const off = modos.deslocamentoBobMundo();
      dyMin = Math.min(dyMin, off[1]); dyMax = Math.max(dyMax, off[1]);
      rollMax = Math.max(rollMax, Math.abs(camera.rotation.z));
    }
  }
  let snap = modos.snapshot();
  check('integração bob correndo', dyMax > 0.018 && dyMin < -0.018 && snap.bob.envelope > 0.9,
    `dy=${(dyMin * 100).toFixed(1)}..${(dyMax * 100).toFixed(1)}cm envelope=${snap.bob.envelope}`);
  check('integração roll sutil', graus(rollMax) > 0.1 && graus(rollMax) <= 0.26,
    `roll=${graus(rollMax).toFixed(2)}°`);
  // pulo e pouso em 1ª pessoa
  y = 0; let vy = 4.4, dipMin = 0;
  for (let t = 0; t < 4; t += dt) {
    vy -= 9.8 * dt; y += vy * dt;
    if (y <= 0 && vy < 0) { y = 0; vy = 0; }
    modos.update(dt, [x, y, 0]);
    dipMin = Math.min(dipMin, modos.snapshot().bob.dip);
  }
  snap = modos.snapshot();
  check('integração dip no pouso', snap.bob.pousos === 1 && dipMin < -0.03 && dipMin > -0.075,
    `pousos=${snap.bob.pousos} pico=${(dipMin * 100).toFixed(1)}cm`);
  check('integração dip recuperado', snap.bob.dip === 0, `dip=${snap.bob.dip}`);
  // desligado via parâmetros
  const camera2 = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const modos2 = criarCameraModos({ camera: camera2, topDown,
    parametros: { bobCorrida: false, dipPouso: false } });
  modos2.set('primeira-pessoa', [0, 0, 0]);
  z = 0;
  for (let t = 0; t < 5; t += dt) { z -= 5 * dt; modos2.update(dt, [0, 0, z]); }
  const off2 = modos2.deslocamentoBobMundo();
  check('integração desligado neutro', off2[1] === 0 && camera2.rotation.z === 0
    && modos2.snapshot().bob.envelope === 0, `dy=${off2[1]} roll=${camera2.rotation.z}`);
  console.log(`integração: bob=${JSON.stringify(snap.bob)}`);
} catch (err) {
  if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
  console.log('BOAS-PULADO: integração pulada (sem three)');
}

// parâmetros inválidos não divergem: comprimentoPasso 0 punha a fase
// em Infinity e o bob em NaN; tau/mola negativos invertiam o EMA e
// faziam o dip crescer sem fim.
{
  const eInv = criarEstadoBob(); let rInv;
  for (let i = 0; i < 60; i++) rInv = passoBob(eInv, { alvo: [i * 5 * dt, 0, 0], dt,
    contexto: 'pe', parametros: { tauEnvelopeSobe: -0.35, velInicio: 5,
      velCheia: 5, comprimentoPasso: 0, ampVertical: 1e308 } });
  check('parâmetros inválidos: bob finito',
    [rInv.deslocamentoY, rInv.bobY, rInv.lateral, rInv.roll, rInv.fase,
      rInv.envelope].every(Number.isFinite)
      && Math.abs(rInv.bobY) <= 0.5 && rInv.envelope >= 0 && rInv.envelope <= 1,
    `bobY=${rInv.bobY} fase=${rInv.fase} envelope=${rInv.envelope}`);
  const eDip = criarEstadoBob(); eDip.dip = -0.05;
  for (let i = 0; i < 60; i++) rInv = passoBob(eDip, { alvo: [0, 0, 0], dt,
    contexto: 'pe', parametros: { rigidezDip: -95, amortecimentoDip: -11 } });
  check('parâmetros inválidos: dip recupera',
    Number.isFinite(rInv.dip) && Math.abs(rInv.dip) < 0.05,
    `dip=${rInv.dip}`);
}

// 'false' (URL/save) nao liga bob/dip declarados desligados.
{
  const e = criarEstadoBob(); let r;
  for (let i = 0; i < 120; i++) r = passoBob(e,
    { alvo: [i * 5 * dt, 0, 0], dt, contexto: 'pe',
      bobAtivo: 'false', dipAtivo: 'false' });
  check("'false' nao liga bob", r.envelope === 0 && r.bobY === 0,
    `envelope=${r.envelope} bobY=${r.bobY}`);
}

// fase absurda não congela o bob: 1e308 + passo = 1e308, o
// deslocamento ficava fixo correndo. Wrap em 4π (período completo:
// lateral/roll usam fase/2, wrap em 2π inverteria o lado).
{
  const eFase = criarEstadoBob();
  eFase.fase = 3 * Math.PI; eFase.envelope = 1;
  const rLado = passoBob(eFase, { alvo: [0, 0, 0], dt: 0, contexto: 'pe' });
  check('wrap 4π preserva o lado lateral', rLado.lateral < -0.013
    && rLado.fase >= 0 && rLado.fase < 4 * Math.PI,
    `lateral=${rLado.lateral} fase=${rLado.fase}`);
  for (const faseAbsurda of [1e308, -1e308]) {
    const eAbs = criarEstadoBob();
    eAbs.fase = faseAbsurda;
    const sAbs = reta(eAbs, 5.0, 4);
    check(`fase ${faseAbsurda} volta a oscilar`,
      eAbs.fase >= 0 && eAbs.fase < 4 * Math.PI
        && sAbs.bobMax > 0.015 && sAbs.bobMin < -0.015 && sAbs.ciclos > 8,
      `fase=${eAbs.fase} faixa=${sAbs.bobMin}..${sAbs.bobMax} ciclos=${sAbs.ciclos}`);
  }
}

// opções null valem o padrão declarado, sem lançar na desestruturação.
check('opções null = padrão', JSON.stringify(passoBob(criarEstadoBob(), null))
  === JSON.stringify(passoBob(criarEstadoBob(), {})));

// Getter hostil em opções/parâmetros/estado vale o padrão do campo
// sem derrubar o passo nem apagar os sãos ao lado; estado
// primitivo/congelado devolve o neutro sem lançar na escrita, e
// contador/pico envenenados não vazam no snapshot.
{
  const eHostil = criarEstadoBob();
  const sHostil = reta(eHostil, 5.0, 3,
    { bobAtivo: undefined, parametros: { get ampVertical() { throw new Error('boom'); } } });
  check('getter hostil em parâmetros não derruba o bob',
    sHostil.r.envelope > 0.9 && Number.isFinite(sHostil.r.bobY),
    `envelope=${sHostil.r.envelope} bobY=${sHostil.r.bobY}`);
  let leituras = 0;
  const rMutante = passoBob(criarEstadoBob(), {
    get alvo() { leituras++; return [0, 0, 0]; }, dt, contexto: 'pe' });
  check('getter mutante de opções lido uma vez',
    leituras === 1 && Number.isFinite(rMutante.deslocamentoY),
    `leituras=${leituras}`);
  const rPrim = passoBob('false', { alvo: [0, 0, 0], dt, contexto: 'pe' });
  const rCong = passoBob(Object.freeze(criarEstadoBob()),
    { alvo: [0, 0, 0], dt, contexto: 'pe' });
  check('estado primitivo/congelado = neutro sem lançar',
    rPrim.envelope === 0 && rPrim.pousos === 0
      && rCong.envelope === 0 && rCong.pousos === 0);
  const revogado = (o) => { const r = Proxy.revocable(o, {}); r.revoke(); return r.proxy; };
  // alvo/ultimoAlvo revogados: Array.isArray cru lançava no passo.
  const eRev = criarEstadoBob(); eRev.ultimoAlvo = revogado([0, 0, 0]);
  check('alvo/ultimoAlvo revogados valem neutro sem lançar',
    passoBob(criarEstadoBob(), { alvo: revogado([0, 0, 0]), dt }).envelope === 0
      && passoBob(eRev, { alvo: [0, 0, 0], dt }).envelope === 0
      && JSON.stringify(eRev.ultimoAlvo) === '[0,0,0]');
  const eVeneno = criarEstadoBob();
  eVeneno.pousos = 'x'; eVeneno.ultimoPicoDip = 'x';
  const rVeneno = passoBob(eVeneno, { alvo: [0, 0, 0], dt: 0, contexto: 'pe' });
  check('pousos/pico envenenados valem 0',
    rVeneno.pousos === 0 && eVeneno.ultimoPicoDip === 0,
    `pousos=${rVeneno.pousos} pico=${eVeneno.ultimoPicoDip}`);
  check('reiniciar primitivo devolve estado novo',
    reiniciarBob(null).envelope === 0
      && reiniciarBob(Object.freeze(criarEstadoBob())).dip === 0);
}

console.log(`test-camera-bob ${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
