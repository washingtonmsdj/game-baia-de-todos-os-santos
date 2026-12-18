// Teste puro (Node, sem three): ondas-core (água item 1 ⭐) + guarda do
// shader em water.js (GLSL gerado do núcleo, sem hash/ripple antigos).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  GRAVIDADE, FATOR_BAIA, ONDAS_VERTICE, ONDAS_FRAGMENTO,
  AMPLITUDE_VERTICE_TOTAL, ONDAS_MAX_AMOSTRA, amostrarOndas, amostrarSuperficie,
  slopeOndasFragmento, ondasVerticeGLSL, ondasFragmentoGLSL, smoothstep,
} from '../src/ondas-core.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('dispersão física: ω=√(g·k)·fatorBaía, onda longa mais rápida', () => {
  const todas = [...ONDAS_VERTICE, ...ONDAS_FRAGMENTO];
  for (const o of todas) {
    perto(o.omega, Math.sqrt(GRAVIDADE * o.k) * FATOR_BAIA, 1e-12, 'omega');
    perto(o.velocidadeFase, Math.sqrt(GRAVIDADE / o.k) * FATOR_BAIA, 1e-12, 'c');
    perto(Math.hypot(o.dirX, o.dirZ), 1, 1e-12, 'dir unitária');
  }
  // Ordem física (antes invertida: 3,9/1,5/0,57/0,19 m/s).
  const c = todas.map((o) => o.velocidadeFase);
  for (let i = 1; i < c.length; i += 1) assert.ok(c[i] < c[i - 1], `c[${i}]=${c[i]}`);
  perto(c[0], 3.71, 0.02, 'c L=18');
  perto(c[3], 1.27, 0.02, 'c L=2,1');
});

test('divisão vértice×fragmento: malha de 8 m só resolve as longas', () => {
  assert.deepEqual(ONDAS_VERTICE.map((o) => o.comprimento), [18, 9]);
  assert.deepEqual(ONDAS_FRAGMENTO.map((o) => o.comprimento), [4.4, 2.1, 1.15, 0.62]);
  perto(AMPLITUDE_VERTICE_TOTAL, 0.64, 1e-12, 'amp vértice');
  assert.ok(ONDAS_FRAGMENTO.every((o) => o.chop === 0));
});

// Superfície deslocada P(x,z) reconstruída da amostra, p/ diferença finita.
const ponto = (x, z, t) => {
  const a = amostrarOndas(x, z, t);
  return [x + a.deslocX, a.altura, z + a.deslocZ];
};

test('normal exata (com chop) confere com diferença finita da superfície', () => {
  const eps = 1e-4;
  for (const [x, z, t] of [[0, 0, 0], [37.5, -112.25, 3.7], [-400, 220, 19.3]]) {
    const px1 = ponto(x + eps, z, t); const px0 = ponto(x - eps, z, t);
    const pz1 = ponto(x, z + eps, t); const pz0 = ponto(x, z - eps, t);
    const tx = px1.map((v, i) => (v - px0[i]) / (2 * eps));
    const tz = pz1.map((v, i) => (v - pz0[i]) / (2 * eps));
    // cross(tz, tx) normalizado, mesma convenção do núcleo.
    let n = [
      tz[1] * tx[2] - tz[2] * tx[1],
      tz[2] * tx[0] - tz[0] * tx[2],
      tz[0] * tx[1] - tz[1] * tx[0],
    ];
    const norma = Math.hypot(...n);
    n = n.map((v) => v / norma);
    const { normal } = amostrarOndas(x, z, t);
    perto(normal.x, n[0], 1e-5, 'nx');
    perto(normal.y, n[1], 1e-5, 'ny');
    perto(normal.z, n[2], 1e-5, 'nz');
    perto(Math.hypot(normal.x, normal.y, normal.z), 1, 1e-12, '|n|');
    assert.ok(normal.y > 0.9, `ny=${normal.y}`);
    // Jacobiano horizontal também confere com a diferença finita.
    const jacFD = tx[0] * tz[2] - tx[2] * tz[0];
    perto(amostrarOndas(x, z, t).jacobiano, jacFD, 1e-5, 'jacobiano');
  }
});

test('Jacobiano: compressão acende na crista que dobra, some no vale', () => {
  let maxComp = -Infinity; let minComp = Infinity; let alturaNaMaxComp = 0;
  for (let i = 0; i < 4000; i += 1) {
    const a = amostrarOndas(i * 0.37, i * -0.19, i * 0.011);
    if (a.compressao > maxComp) { maxComp = a.compressao; alturaNaMaxComp = a.altura; }
    minComp = Math.min(minComp, a.compressao);
    assert.ok(a.jacobiano > 0.7 && a.jacobiano < 1.25, `J=${a.jacobiano}`);
    assert.ok(Math.abs(a.altura) <= AMPLITUDE_VERTICE_TOTAL + 1e-9);
  }
  assert.ok(maxComp > 0.08, `compressão máx=${maxComp} (limiar de espuma 0,035–0,13)`);
  assert.ok(minComp < -0.03, `expansão mín=${minComp}`);
  assert.ok(alturaNaMaxComp > 0.1, `altura na compressão máx=${alturaNaMaxComp}`);
});

test('CPU sincronizada: ponto fixo devolve a crista visual sobre (x,z)', () => {
  for (const [x, z, t] of [[10, -30, 2.5], [-500, 300, 47.1], [0, 0, 0]]) {
    const s = amostrarSuperficie(x, z, t, 0.35);
    // O ponto da geometria que está sobre (x,z) nasceu em
    // (x−deslocX, z−deslocZ) e o chop o traz de volta p/ (x,z).
    const volta = amostrarOndas(x - s.deslocX, z - s.deslocZ, t);
    perto(x - s.deslocX + volta.deslocX, x, 1e-3, 'volta x');
    perto(z - s.deslocZ + volta.deslocZ, z, 1e-3, 'volta z');
    // volta é uma iteração extra do ponto fixo: já convergiu.
    perto(s.altura, 0.35 + volta.altura, 1e-5, 'altura = nível + onda');
  }
});

test('slope curto: fade por footprint aposenta p/ variância', () => {
  const perto0 = slopeOndasFragmento(3, -7, 1.2, 0);
  assert.equal(perto0.varianciaAposentada, 0);
  assert.ok(Math.hypot(perto0.slopeX, perto0.slopeZ) > 0);
  const longe = slopeOndasFragmento(3, -7, 1.2, 50);
  perto(longe.slopeX, 0, 1e-12, 'slope longe x');
  perto(longe.slopeZ, 0, 1e-12, 'slope longe z');
  const varTotal = ONDAS_FRAGMENTO
    .reduce((s, o) => s + (o.amp * o.k) ** 2 * 0.5, 0);
  perto(longe.varianciaAposentada, varTotal, 1e-12, 'variância total aposentada');
  // Footprint intermediário aposenta primeiro as mais curtas.
  const meio = slopeOndasFragmento(3, -7, 1.2, 0.8);
  assert.ok(meio.varianciaAposentada > 0 && meio.varianciaAposentada < varTotal);
});

test('GLSL gerado das constantes (fonte única CPU=GPU)', () => {
  const vert = ondasVerticeGLSL();
  for (const o of ONDAS_VERTICE) {
    assert.ok(vert.includes(o.omega.toFixed(7)), `omega ${o.omega} no vertex`);
    assert.ok(vert.includes(o.k.toFixed(7)), `k ${o.k} no vertex`);
  }
  assert.ok(vert.includes('cross(dPdz, dPdx)'));
  assert.ok(vert.includes('dot(dir, baseXZ)'), 'fase no XZ não deslocado (CPU=GPU)');
  assert.ok(!vert.includes('dot(dir, p.xz)'));
  assert.ok(vert.includes('compressao'));
  const frag = ondasFragmentoGLSL();
  for (const o of ONDAS_FRAGMENTO) assert.ok(frag.includes(o.omega.toFixed(7)));
  assert.ok(frag.includes('varianciaAposentada'));
});

test('water.js: sem hash/ripple antigos, com slope map + Jacobiano + GGX', () => {
  const fonte = readFileSync(new URL('../src/water.js', import.meta.url), 'utf8');
  assert.ok(!fonte.includes('rippleSlope'), 'ripple-senos removido');
  assert.ok(!fonte.includes('43758.5453'), 'hash removido');
  assert.ok(!fonte.includes('pow(sunDot, 190'), 'pow190 substituído por GGX');
  for (const trecho of ['ondasVerticeGLSL()', 'ondasFragmentoGLSL()',
    'uSlopeMap', 'fwidth(vWorldPos.xz)', 'vCompressao', 'denomGGX',
    'amostrarSuperficie', 'receiveShadow = false']) {
    assert.ok(fonte.includes(trecho), `water.js contém ${trecho}`);
  }
});

test('onda nova: entrada quebrada não vira NaN (superfície plana declarada)', () => {
  const plana = amostrarOndas(Number.NaN, 0, 0);
  assert.equal(plana.altura, 0);
  assert.deepEqual(plana.normal, { x: 0, y: 1, z: 0 });
  assert.ok(Number.isFinite(amostrarSuperficie(0, 0, Number.NaN, Number.NaN).altura));
  const aposentado = slopeOndasFragmento(0, 0, 0, Number.NaN);
  assert.equal(aposentado.slopeX, 0);
  assert.ok(aposentado.varianciaAposentada > 0);
  // Finito absurdo transbordava a fase p/ Infinity: altura/normal/
  // slope NaN em vez da superfície plana/aposentada declarada.
  for (const [x, z, t] of [[0, 0, 1e308], [1e308, 1e308, 0], [60000, 0, 0]]) {
    const absurda = amostrarOndas(x, z, t);
    assert.equal(absurda.altura, 0);
    assert.deepEqual(absurda.normal, { x: 0, y: 1, z: 0 });
    const slopeAbsurdo = slopeOndasFragmento(x, z, t, 0);
    assert.equal(slopeAbsurdo.slopeX, 0);
    assert.equal(slopeAbsurdo.slopeZ, 0);
    assert.ok(slopeAbsurdo.varianciaAposentada > 0);
  }
  assert.ok(Number.isFinite(amostrarSuperficie(0, 0, 0, 1e308).altura));
  // Coordenada não-número não lança nem coage: superfície plana no
  // nível declarado, slope aposentado com variância — como NaN.
  for (const quebrada of [Symbol('x'), 10n, '10', null, true]) {
    const superficie = amostrarSuperficie(quebrada, 0, 0, 0.35);
    assert.equal(superficie.altura, 0.35);
    assert.deepEqual(superficie.normal, { x: 0, y: 1, z: 0 });
    const slopeQuebrado = slopeOndasFragmento(quebrada, 0, 0, 0);
    assert.equal(slopeQuebrado.slopeX, 0);
    assert.equal(slopeQuebrado.slopeZ, 0);
    assert.ok(slopeQuebrado.varianciaAposentada > 0);
  }
  assert.equal(slopeOndasFragmento(0, 0, 1n, 0).slopeX, 0);
  // Onda customizada absurda é ignorada, não envenena a soma.
  const custom = amostrarOndas(10, 10, 1,
    [{ dirX: 1e308, dirZ: 0, amp: 1e308, chop: 1e308, k: 1e308, omega: 1e308 }]);
  assert.equal(custom.altura, 0);
  // Regressão: onda hostil/mutante e lista revogada/índice hostil.
  // Getter hostil lançava derrubando a onda sã ao lado; mutante
  // validava amp 0,42 e o laço relia 1e308 (normal/Jacobiano NaN).
  const sa = amostrarOndas(1, 2, 3, [ONDAS_VERTICE[1]]);
  const hostil = { ...ONDAS_VERTICE[0] };
  Object.defineProperty(hostil, 'amp', {
    enumerable: true, get() { throw new Error('boom'); },
  });
  assert.deepEqual(amostrarOndas(1, 2, 3, [hostil, ONDAS_VERTICE[1]]), sa);
  let leituras = 0;
  const mutante = { ...ONDAS_VERTICE[0] };
  Object.defineProperty(mutante, 'amp', {
    enumerable: true,
    get() { leituras += 1; return leituras === 1 ? ONDAS_VERTICE[0].amp : 1e308; },
  });
  assert.deepEqual(amostrarOndas(1, 2, 3, [mutante]),
    amostrarOndas(1, 2, 3, [ONDAS_VERTICE[0]]));
  assert.equal(leituras, 1);
  const revogada = Proxy.revocable([], {});
  revogada.revoke();
  assert.deepEqual(amostrarOndas(1, 2, 3, revogada.proxy).normal, { x: 0, y: 1, z: 0 });
  const indiceHostil = [ONDAS_VERTICE[1]];
  Object.defineProperty(indiceHostil, '1', {
    enumerable: true, get() { throw new Error('boom'); },
  });
  indiceHostil.length = 2;
  assert.deepEqual(amostrarOndas(1, 2, 3, indiceHostil), sa);
  // Lista sem teto travava a amostragem e somava altura absurda:
  // length de milhões para no teto, onda sã dentro dele exata e
  // nenhuma leitura de índice além dele.
  let leiturasIndice = 0;
  const gigante = new Proxy([ONDAS_VERTICE[1]], {
    get(alvo, prop) {
      if (prop === 'length') return 5000000;
      if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        leiturasIndice += 1;
        return Number(prop) === 0 ? ONDAS_VERTICE[1] : null;
      }
      return alvo[prop];
    },
  });
  assert.deepEqual(amostrarOndas(1, 2, 3, gigante), sa);
  assert.equal(leiturasIndice, ONDAS_MAX_AMOSTRA);
  // No teto exato todas entram; uma acima não entra.
  const noTeto = Array.from({ length: ONDAS_MAX_AMOSTRA },
    () => ONDAS_VERTICE[1]);
  const acimaDoTeto = [...noTeto, ONDAS_VERTICE[0]];
  assert.deepEqual(amostrarOndas(1, 2, 3, acimaDoTeto),
    amostrarOndas(1, 2, 3, noTeto));
  // Teto exato segue amostrando (não é rejeição disfarçada).
  assert.ok(Number.isFinite(amostrarOndas(50000, -50000, 1e6).altura));
  assert.equal(smoothstep(1, 1, 0.5), 0);
  assert.equal(smoothstep(1, 1, 1), 1);
});

console.log(`\n${passed} testes de ondas OK`);
