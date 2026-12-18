// Teste puro (Node, sem three): wake-core (água item 6 ⭐) — V de
// Kelvin 19,47°, colar de casco, trilha de 6 s, splash de nado +
// guarda do shader em water.js (GLSL gerado do núcleo, gate por
// distância, sem passe/draw call novo).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  WAKE, intensidadeWake, alcanceWakeM, criarEstadoWake,
  registrarBarcoWake, registrarSplashWake, snapshotWake,
  amostrarWake, wakeGLSL,
} from '../src/wake-core.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

// Barco na origem, proa p/ +Z (heading 0 ⇒ proa (0,1), bordo (1,0)).
// Ponto em coordenadas do casco: longitudinal + = proa, lateral + = bordo.
const pontoCasco = (longitudinal, lateral) => [lateral, longitudinal];

function cenario(velocidade, tempo = 10) {
  const estado = criarEstadoWake();
  registrarBarcoWake(estado, { x: 0, z: 0, heading: 0, speed: velocidade }, tempo);
  return { estado, snap: snapshotWake(estado, tempo), tempo };
}

test('ângulo de Kelvin é asin(1/3) ≈ 19,47°', () => {
  perto(WAKE.anguloKelvinRad * 180 / Math.PI, 19.471, 0.001, 'kelvin');
  perto(Math.tan(WAKE.anguloKelvinRad), 0.35355, 1e-4, 'tan');
});

test('parado/lento = sem rastro; cruzeiro 5–9 m/s = intensidade cheia', () => {
  assert.equal(intensidadeWake(0), 0);
  assert.equal(intensidadeWake(0.5), 0);
  assert.equal(intensidadeWake(5), 1);
  assert.equal(intensidadeWake(9), 1);
  assert.ok(intensidadeWake(2.5) > 0.3 && intensidadeWake(2.5) < 0.8);
  const { snap, tempo } = cenario(0);
  assert.equal(snap.ativo, false);
  assert.deepEqual(amostrarWake(0, -10, snap, tempo), { espuma: 0, turbidez: 0 });
});

test('V de Kelvin: pico de espuma sobre o braço a 19,47°, simétrico', () => {
  const { snap, tempo } = cenario(7);
  // 20 m atrás da proa (longitudinal −17): braço em |lateral| = tan·20.
  const braco = Math.tan(WAKE.anguloKelvinRad) * 20;
  for (const lado of [1, -1]) {
    const noBraco = amostrarWake(...pontoCasco(-17, lado * braco), snap, tempo, 1);
    const dentro = amostrarWake(...pontoCasco(-17, lado * braco * 0.4), snap, tempo, 1);
    const fora = amostrarWake(...pontoCasco(-17, lado * (braco + 4)), snap, tempo, 1);
    assert.ok(noBraco.espuma > 0.25, `braço lado ${lado}: ${noBraco.espuma}`);
    assert.ok(noBraco.espuma > dentro.espuma, 'braço > interior');
    assert.ok(fora.espuma < 0.02, `fora do V: ${fora.espuma}`);
  }
  // À frente da proa não há wake (só o colar, que acaba no casco).
  assert.ok(amostrarWake(...pontoCasco(12, 0), snap, tempo, 1).espuma < 1e-6);
  // Interior do V atrás da popa é turvo.
  assert.ok(amostrarWake(...pontoCasco(-12, 0), snap, tempo, 1).turbidez > 0.15);
});

test('de ré o V e o carimbo viram p/ trás do movimento', () => {
  // Heading 0 (proa +Z) com velocidade negativa: o barco anda p/ −Z,
  // a popa lidera e o rastro fica do lado +Z. Antes o padrão seguia
  // a proa: espuma no braço à frente do movimento e nada na trilha.
  const { estado, snap, tempo } = cenario(-4.2);
  const braco = Math.tan(WAKE.anguloKelvinRad) * 16;
  const naTrilha = amostrarWake(braco, 13, snap, tempo, 1);
  const naFrente = amostrarWake(braco, -13, snap, tempo, 1);
  assert.ok(naTrilha.espuma > 0.25, `braço na trilha: ${naTrilha.espuma}`);
  assert.ok(naFrente.espuma < 1e-6, `frente do movimento limpa: ${naFrente.espuma}`);
  assert.ok(amostrarWake(0, 12, snap, tempo, 1).turbidez > 0.15,
    'interior do V turvo atrás (lado da proa)');
  // Carimbo nasce na extremidade traseira do movimento (proa, z=+3).
  const carimbo = estado.carimbos.find((c) => c.intensidade > 0);
  assert.equal(carimbo.z, WAKE.cascoComprimentoM / 2);
  // GLSL espelha o sinal da velocidade assinada (CPU=GPU).
  assert.ok(wakeGLSL().includes('uWakeParams.x < 0.0 ? -1.0 : 1.0'));
});

test('colar de casco: anel na linha d’água, proa mais forte que o meio', () => {
  const { snap, tempo } = cenario(6);
  const bordo = amostrarWake(...pontoCasco(0, WAKE.cascoBocaM / 2 + 0.28), snap, tempo, 1);
  const proa = amostrarWake(...pontoCasco(WAKE.cascoComprimentoM / 2 + 0.38, 0), snap, tempo, 1);
  const centro = amostrarWake(0, 0, snap, tempo, 1);
  assert.ok(bordo.espuma > 0.4, `colar bordo: ${bordo.espuma}`);
  assert.ok(proa.espuma > bordo.espuma, 'proa > bordo');
  assert.ok(centro.espuma < bordo.espuma * 0.5, 'centro do casco sem anel');
  // Parado: colar some junto (aceite: parado = sem rastro).
  const parado = cenario(0);
  assert.equal(amostrarWake(...pontoCasco(0, 1.38), parado.snap, parado.tempo, 1).espuma, 0);
});

test('trilha: carimbos guardam a curva e somem em ~6 s', () => {
  const estado = criarEstadoWake();
  // Barco anda p/ +Z a 6 m/s por 2 s, carimbando; depois para longe.
  for (let t = 0; t <= 2.01; t += 0.25) {
    registrarBarcoWake(estado, { x: 0, z: t * 6, heading: 0, speed: 6 }, t);
  }
  registrarBarcoWake(estado, { x: 0, z: 40, heading: 0, speed: 0 }, 2.5);
  const snap = snapshotWake(estado, 2.5);
  assert.ok(snap.carimbosVivos >= 4, `carimbos: ${snap.carimbosVivos}`);
  assert.equal(snap.ativo, true, 'trilha viva mesmo com barco parado');
  // Sobre a trilha velha (popa em z≈−3 no início) ainda há espuma/turvo.
  const naTrilha = amostrarWake(0, -3, snap, 2.5, 1);
  assert.ok(naTrilha.espuma > 0.05 || naTrilha.turbidez > 0.05,
    `trilha: ${JSON.stringify(naTrilha)}`);
  // Aos 9 s (>6 s do último carimbo) tudo some e o gate desliga.
  const snapVelho = snapshotWake(estado, 9);
  assert.equal(snapVelho.ativo, false);
  assert.equal(snapVelho.centro.raioM, 0);
  assert.deepEqual(amostrarWake(0, -3, snapVelho, 9, 1), { espuma: 0, turbidez: 0 });
});

test('histórico é anel de 16 e não carimba parado nem em rajada', () => {
  const estado = criarEstadoWake();
  for (let i = 0; i < 40; i += 1) {
    registrarBarcoWake(estado,
      { x: 0, z: i * 3, heading: 0, speed: 7 }, i * 0.5);
  }
  assert.equal(estado.carimbos.length, WAKE.historicoN);
  const vivos = estado.carimbos.filter((c) => c.intensidade > 0).length;
  assert.equal(vivos, WAKE.historicoN);
  const antes = estado.proximo;
  registrarBarcoWake(estado, { x: 0, z: 200, heading: 0, speed: 0 }, 30);
  assert.equal(estado.proximo, antes, 'parado não carimba');
  // Rajada no mesmo instante/lugar: 1 carimbo só.
  const e2 = criarEstadoWake();
  for (let i = 0; i < 10; i += 1) {
    registrarBarcoWake(e2, { x: 5, z: 5, heading: 0, speed: 7 }, 1);
  }
  assert.equal(e2.carimbos.filter((c) => c.intensidade > 0).length, 1);
});

test('splash de nado: anel expande e some em 1,4 s', () => {
  const estado = criarEstadoWake();
  registrarBarcoWake(estado, { x: 100, z: 100, heading: 0, speed: 0 }, 0);
  registrarSplashWake(estado, 0, 0, 0, 1);
  const snap = snapshotWake(estado, 0.5);
  assert.equal(snap.ativo, true);
  assert.equal(snap.splashVivo, true);
  const raio = 0.4 + WAKE.splashVelocidadeMps * 0.5;
  assert.ok(amostrarWake(raio, 0, snap, 0.5, 1).espuma > 0.3, 'anel do splash');
  assert.ok(amostrarWake(0, 0, snap, 0.5, 1).espuma < 0.1, 'centro calmo');
  const snapDepois = snapshotWake(estado, 2);
  assert.equal(snapDepois.ativo, false);
});

test('gate por distância: fora do raio é zero exato; alcance cresce c/ velocidade', () => {
  const { snap, tempo } = cenario(9);
  assert.ok(snap.centro.raioM >= alcanceWakeM(9));
  assert.deepEqual(amostrarWake(500, 500, snap, tempo, 1),
    { espuma: 0, turbidez: 0 });
  assert.ok(alcanceWakeM(9) > alcanceWakeM(5));
  perto(alcanceWakeM(9), 64, 1e-9, 'alcance 9 m/s');
});

test('GLSL gerado das constantes, com gate e loop fixo de 16', () => {
  const glsl = wakeGLSL();
  assert.match(glsl, /uniform vec4 uWakeHistorico\[16\]/);
  assert.match(glsl, /0\.353553/); // tan(19,47°)
  assert.match(glsl, /uWakeParams\.w < 0\.5/);
  assert.match(glsl, /for \(int i = 0; i < 16; i\+\+\)/);
  assert.doesNotMatch(glsl, /texture|sampler/); // zero fetch/passe novo
  // Regressão 2026-12-18: constante inteira (meio casco = 3) emitida crua
  // quebrava a compilação GLSL no PC (int - float). Todo literal numérico
  // fora do índice/loop int tem de ser float (com ponto decimal).
  assert.match(glsl, /float atrasDaProa = 3\.0 - longitudinal;/);
  assert.match(glsl, /float atrasDaPopa = -longitudinal - 3\.0;/);
  const semInt = glsl.split('\n')
    .filter((l) => !l.includes('uWakeHistorico[') && !l.includes('for (int')
      && !l.trim().startsWith('//')).join('\n');
  assert.doesNotMatch(semInt, /(?<![\w.])\d+(?![\w.])/);
});

test('water.js liga o wake sem tocar reflexo (item 5 é de outro agente)', () => {
  const src = readFileSync(new URL('../src/water.js', import.meta.url), 'utf8');
  assert.match(src, /from '\.\/wake-core\.mjs'/);
  assert.match(src, /\$\{wakeGLSL\(\)\}/);
  assert.match(src, /wakeAgua\(vWorldPos\.xz, uTime, foamNoise\)/);
  assert.match(src, /export function setWake\(/);
  assert.match(src, /uWakeHistorico: \{ value:/);
  const runtime = readFileSync(
    new URL('../src/agua-nado-barco-runtime.js', import.meta.url), 'utf8');
  assert.match(runtime, /from '\.\/wake-core\.mjs'/);
  assert.match(runtime, /registrarBarcoWake\(wakeEstado,boat,time\)/);
  assert.match(runtime, /registrarSplashWake\(wakeEstado/);
  assert.match(runtime, /setWake\(mesh,wakeSnapshot\)/);
});

test('onda nova: NaN não vira espuma/turbidez nem snapshot ativo fantasma', () => {
  const { snap, tempo } = cenario(7);
  assert.deepEqual(amostrarWake(Number.NaN, 0, snap, tempo, Number.NaN),
    { espuma: 0, turbidez: 0 });
  assert.equal(snapshotWake(null, 0).ativo, false);
  assert.equal(snapshotWake(criarEstadoWake(), Number.NaN).ativo, false);
  const estado = criarEstadoWake();
  registrarSplashWake(estado, 0, 0, 0, Number.NaN);
  assert.equal(snapshotWake(estado, 0).splashVivo, false);
});

test('carimbo futuro não mantém wake ativo; estado/snapshot malformado é vazio/zero', () => {
  // Relógio rebobinado (freeze): carimbo em t=100 visto em t=0 tem
  // idade negativa — não está vivo (mesma régua do splash), sem
  // ativo/raio fantasmas.
  const estado = criarEstadoWake();
  registrarBarcoWake(estado, { x: 0, z: 0, heading: 0, speed: 5 }, 100);
  registrarBarcoWake(estado, { x: 0, z: 0, heading: 0, speed: 0 }, 0);
  const futuro = snapshotWake(estado, 0);
  assert.equal(futuro.carimbosVivos, 0);
  assert.equal(futuro.ativo, false);
  assert.equal(futuro.centro.raioM, 0);
  // Estado interno malformado cai no vazio declarado, sem lançar
  // nem centro NaN p/ o uniforme.
  for (const quebrar of [
    (e) => { e.carimbos[0] = null; },
    (e) => { e.carimbos = new Array(WAKE.historicoN); },
    (e) => { delete e.carimbos[3]; },
    (e) => { e.carimbos = e.carimbos.slice(0, 3); },
    (e) => { e.barco.x = Number.NaN; },
    (e) => { e.barco.velocidade = '5'; },
    (e) => { e.splash = null; },
    (e) => { e.splash.intensidade = Number.POSITIVE_INFINITY; },
  ]) {
    const e = criarEstadoWake();
    registrarBarcoWake(e, { x: 0, z: 0, heading: 0, speed: 7 }, 1);
    quebrar(e);
    const snap = snapshotWake(e, 1);
    assert.equal(snap.ativo, false);
    assert.ok(Number.isFinite(snap.centro.x) && Number.isFinite(snap.centro.raioM));
    assert.equal(snap.historico.length, WAKE.historicoN);
  }
  // Velocidade absurda não vai crua ao uniforme float32.
  const rapido = criarEstadoWake();
  registrarBarcoWake(rapido, { x: 0, z: 0, heading: 0, speed: 1e308 }, 1);
  assert.equal(snapshotWake(rapido, 1).barco.velocidade, 9);
  assert.equal(alcanceWakeM('5'), 10);
  assert.equal(alcanceWakeM(Number.POSITIVE_INFINITY), 10);
  // Espelho CPU com snapshot manual malformado: zero, sem lançar.
  const { snap, tempo } = cenario(7);
  for (const quebrado of [
    { ...snap, historico: [null] },
    { ...snap, historico: new Array(2) },
    { ...snap, historico: [[0, , 0, 1]] },
    { ...snap, splash: null },
    { ...snap, splash: [, , 0, 1] },
    { ...snap, barco: { ...snap.barco, heading: Number.NaN } },
    { ...snap, barco: { ...snap.barco, alcanceM: 0 } },
    { ...snap, centro: { ...snap.centro, raioM: Number.NaN } },
  ]) {
    assert.deepEqual(amostrarWake(0, -10, quebrado, tempo, 1),
      { espuma: 0, turbidez: 0 });
  }
  // Histórico acima dos 16 slots do shader: o 17º carimbo vivo
  // contava espuma na CPU que a GPU nunca recebe (e lista gigante
  // travava a amostra). Acima do teto vale malformado (zero); no
  // teto exato o carimbo vivo segue contando.
  const morto = [0, 0, -1e9, 0];
  const semBarco = {
    ...snap, ativo: true,
    barco: { ...snap.barco, intensidade: 0 },
    splash: [0, 0, -1e9, 0],
  };
  const noTeto = Array.from({ length: WAKE.historicoN - 1 },
    () => [...morto]);
  noTeto.push([0, -10, tempo, 1]);
  assert.ok(amostrarWake(0, -10,
    { ...semBarco, historico: noTeto }, tempo, 1).espuma > 0.5);
  assert.deepEqual(amostrarWake(0, -10,
    { ...semBarco, historico: [...noTeto, [0, -10, tempo, 1]] },
    tempo, 1), { espuma: 0, turbidez: 0 });
  // Escalares absurdos no snapshot manual: o setter GPU clampa
  // velocidade ±9/alcance ≤64/raio ≤50 km nos uniformes, mas o
  // espelho CPU lia os crus e divergia (alcance 1e308 dobrava a
  // turbidez, velocidade 1e308 esticava o λ). Amostra absurda =
  // amostra no teto do domínio, exata.
  const noTetoEscalar = {
    ...snap,
    barco: { ...snap.barco, velocidade: 9, alcanceM: 64 },
    centro: { ...snap.centro, raioM: 50000 },
  };
  assert.deepEqual(amostrarWake(0, -20, {
    ...snap,
    barco: { ...snap.barco, velocidade: 1e308, alcanceM: 1e308 },
    centro: { ...snap.centro, raioM: 1e308 },
  }, tempo, 1), amostrarWake(0, -20, noTetoEscalar, tempo, 1));
  // Caminho válido inalterado.
  assert.ok(amostrarWake(0, -12, snap, tempo, 1).turbidez > 0.15);
});

test('estado malformado no registro repara sem lançar nem explodir o anel', () => {
  // Fronteira irmã do snapshot malformado: registrar sobre estado
  // corrompido lançava (carimbos ausente), explodia o anel
  // (proximo=1e9 virava length bilionário, snapshot vazio eterno)
  // ou matava a trilha (proximo NaN/'3', ultimoCarimbo quebrado).
  for (const quebrar of [
    (e) => { e.carimbos = undefined; },
    (e) => { e.carimbos = new Array(WAKE.historicoN); },
    (e) => { e.carimbos = e.carimbos.slice(0, 3); },
    (e) => { e.proximo = 1e9; },
    (e) => { e.proximo = Number.NaN; },
    (e) => { e.proximo = '3'; },
    (e) => { e.ultimoCarimbo = { x: undefined, z: undefined, tempo: undefined }; },
  ]) {
    const e = criarEstadoWake();
    quebrar(e);
    assert.equal(registrarBarcoWake(e, { x: 0, z: 0, heading: 0, speed: 7 }, 1), true);
    assert.equal(e.carimbos.length, WAKE.historicoN);
    const snap = snapshotWake(e, 1);
    assert.equal(snap.ativo, true);
    assert.equal(snap.carimbosVivos, 1);
  }
  // Estado que nem aceita escrita reprova sem lançar, nos dois registros.
  const congelado = Object.freeze(criarEstadoWake());
  assert.equal(registrarBarcoWake(congelado, { x: 0, z: 0, heading: 0, speed: 7 }, 1), false);
  assert.equal(registrarSplashWake(congelado, 0, 0, 1, 1), false);
  assert.equal(registrarSplashWake('lixo', 0, 0, 1, 1), false);
  // Caminho válido inalterado: anel sadio segue carimbando em sequência.
  const e = criarEstadoWake();
  registrarBarcoWake(e, { x: 0, z: 0, heading: 0, speed: 7 }, 1);
  registrarBarcoWake(e, { x: 0, z: 10, heading: 0, speed: 7 }, 2);
  assert.equal(snapshotWake(e, 2).carimbosVivos, 2);
});

test('XZ absurdo não registra barco/splash nem publica raio gigante', () => {
  // Finito absurdo (1e308) passava no isFinite: snapshot com
  // centro/raio absurdos, setter de water.js rejeitando sem mexer
  // (wake velho congelado no shader) e splash absurdo ligando
  // ativo com gate cobrindo a cidade. Teto SSOT de coordenada
  // (50 km) no registro, no snapshot e no espelho CPU.
  const e = criarEstadoWake();
  assert.equal(registrarBarcoWake(e, { x: 1e308, z: 0, heading: 0, speed: 5 }, 0), false);
  assert.equal(snapshotWake(e, 0).ativo, false);
  registrarBarcoWake(e, { x: 0, z: 0, heading: 0, speed: 0 }, 0);
  assert.equal(registrarSplashWake(e, 1e308, 0, 0, 1), false);
  const parado = snapshotWake(e, 0);
  assert.equal(parado.ativo, false);
  assert.equal(parado.centro.raioM, 0);
  // Estado manual absurdo cai no vazio; snapshot manual idem no zero.
  const manual = criarEstadoWake();
  registrarBarcoWake(manual, { x: 0, z: 0, heading: 0, speed: 7 }, 1);
  manual.splash = { x: 1e308, z: 0, tempo: 1, intensidade: 1 };
  assert.equal(snapshotWake(manual, 1).ativo, false);
  const { snap, tempo } = cenario(7);
  assert.deepEqual(
    amostrarWake(0, -10, { ...snap, splash: [1e308, 0, tempo, 1] }, tempo, 1),
    { espuma: 0, turbidez: 0 });
  // Borda do teto segue válida: carimbo nasce meio-casco além dela.
  const borda = criarEstadoWake();
  assert.equal(registrarBarcoWake(borda,
    { x: 50000, z: 0, heading: -Math.PI / 2, speed: 5 }, 0), true);
  assert.equal(snapshotWake(borda, 0).carimbosVivos, 1);
  // Caminho válido inalterado.
  assert.ok(amostrarWake(0, -12, snap, tempo, 1).turbidez > 0.15);
});

test('getter hostil/mutante não lança nem troca o ponto validado', () => {
  // Mutante: barco.x válido na conferência e 1e308 nas leituras
  // seguintes carimbava/ultimoCarimbo fora do mundo (snapshot
  // vazio eterno). Fotografia única: lido 1×, carimbo no ponto são.
  let leituras = 0;
  const mutante = {
    get x() { leituras += 1; return leituras <= 1 ? 0 : 1e308; },
    z: 0, heading: 0, speed: 7,
  };
  const e = criarEstadoWake();
  assert.equal(registrarBarcoWake(e, mutante, 1), true);
  assert.equal(leituras, 1);
  assert.deepEqual(e.ultimoCarimbo, { x: 0, z: 0, tempo: 1 });
  assert.equal(snapshotWake(e, 1).carimbosVivos, 1);
  // Hostil no barco: reprova sem lançar, estado intacto.
  const hostil = { get x() { throw new Error('boom'); }, z: 0, speed: 7 };
  assert.equal(registrarBarcoWake(criarEstadoWake(), hostil, 1), false);
  // Hostil no estado/carimbo: snapshot vazio declarado, sem lançar.
  const e2 = criarEstadoWake();
  registrarBarcoWake(e2, { x: 0, z: 0, heading: 0, speed: 7 }, 1);
  e2.carimbos[0] = { get x() { throw new Error('boom'); }, z: 0, tempo: 1, intensidade: 1 };
  assert.equal(snapshotWake(e2, 1).ativo, false);
  const e3 = criarEstadoWake();
  Object.defineProperty(e3, 'barco', { get() { throw new Error('boom'); } });
  assert.equal(snapshotWake(e3, 1).ativo, false);
  // Carimbo hostil no registro: anel reparado e barco novo carimba.
  const e4 = criarEstadoWake();
  e4.carimbos[0] = { get x() { throw new Error('boom'); }, z: 0, tempo: 0, intensidade: 1 };
  assert.equal(registrarBarcoWake(e4, { x: 0, z: 0, heading: 0, speed: 7 }, 1), true);
  assert.equal(snapshotWake(e4, 1).carimbosVivos, 1);
  // Anel revogado/length hostil: Array.isArray/length crus lançavam
  // no snapshot do frame; protegido vale vazio declarado e o
  // registro repara o anel e carimba o barco novo.
  const e5 = criarEstadoWake();
  const revogavel = Proxy.revocable([...e5.carimbos], {});
  e5.carimbos = revogavel.proxy;
  revogavel.revoke();
  assert.equal(snapshotWake(e5, 1).ativo, false);
  const e6 = criarEstadoWake();
  e6.carimbos = new Proxy([...e6.carimbos], {
    get(alvo, chave) {
      if (chave === 'length') throw new Error('boom');
      return alvo[chave];
    },
  });
  assert.equal(snapshotWake(e6, 1).ativo, false);
  assert.equal(registrarBarcoWake(e6, { x: 0, z: 0, heading: 0, speed: 7 }, 1), true);
  assert.equal(snapshotWake(e6, 1).carimbosVivos, 1);
  // Caminho válido inalterado.
  const { snap, tempo } = cenario(7);
  assert.ok(amostrarWake(0, -12, snap, tempo, 1).turbidez > 0.15);
});

test('amostrarWake fotografa o snapshot: hostil/mutante/ativo coagido', () => {
  const { snap, tempo } = cenario(7);
  const valido = amostrarWake(0, -12, snap, tempo, 1);
  assert.ok(valido.turbidez > 0.15);
  // Hostil em barco/histórico: zero declarado, sem lançar o cru.
  const barcoHostil = {
    ...snap,
    barco: { ...snap.barco, get x() { throw new Error('boom'); } },
  };
  assert.deepEqual(amostrarWake(0, -12, barcoHostil, tempo, 1),
    { espuma: 0, turbidez: 0 });
  const itemHostil = [0, -12, tempo, 1];
  Object.defineProperty(itemHostil, '0',
    { get() { throw new Error('boom'); } });
  assert.deepEqual(amostrarWake(0, -12,
    { ...snap, historico: [itemHostil] }, tempo, 1),
  { espuma: 0, turbidez: 0 });
  // Mutante: barco.x e carimbo lidos 1×; o conferido é o amostrado
  // (antes validava em 0 e amostava em 40000 na releitura).
  let leiturasX = 0;
  const barcoMutante = {
    ...snap,
    barco: {
      ...snap.barco,
      get x() { leiturasX += 1; return leiturasX === 1 ? 0 : 40000; },
    },
  };
  assert.deepEqual(amostrarWake(0, -12, barcoMutante, tempo, 1), valido);
  assert.equal(leiturasX, 1);
  let leiturasItem = 0;
  const itemMutante = [0, -12, tempo, 1];
  Object.defineProperty(itemMutante, '0', {
    get() { leiturasItem += 1; return leiturasItem === 1 ? 0 : 40000; },
  });
  const comCarimbo = amostrarWake(0, -12,
    { ...snap, historico: [itemMutante] }, tempo, 1);
  assert.ok(comCarimbo.turbidez > 0.15);
  assert.equal(leiturasItem, 1);
  // ativo coagido não liga a amostra (splash vivo não vaza).
  assert.deepEqual(amostrarWake(0.4, 0,
    { ...snap, ativo: 'false', splash: [0, 0, tempo, 1] }, tempo, 1),
  { espuma: 0, turbidez: 0 });
});

console.log(`\n${passed} testes wake ok`);
