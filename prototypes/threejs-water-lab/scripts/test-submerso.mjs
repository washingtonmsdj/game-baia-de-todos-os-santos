// Teste puro (Node, sem renderer): submerso (água item 7 ⭐) —
// janela de Snell (ângulo crítico 48,6°), marine snow determinístico
// com wrap em volta da câmera, absorção por canal reusando a extinção
// do campo-costa + guardas do shader/runtime (1 draw call declarado,
// blend único, sem passe novo).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CANDIDATE_SUBMERSO, validateSubmerso, anguloCriticoRad,
  fatorJanelaSnell, transmitanciaOlho, corComAbsorcao,
  gerarParticulasSubmersas, posicaoParticula, alphaParticula,
  submersoGLSL, coresLuzesComAbsorcao,
} from '../src/submerso-core.mjs';
import { CANDIDATE_COAST_FIELD } from '../src/campo-costa-core.mjs';
import { criarParticulasSubmersas } from '../src/particulas-submersas.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('candidato válido e não aprovado; inválido reprova', () => {
  assert.equal(CANDIDATE_SUBMERSO.approved, false);
  assert.deepEqual(validateSubmerso(CANDIDATE_SUBMERSO), { ok: true, errors: [] });
  assert.equal(validateSubmerso({ ...CANDIDATE_SUBMERSO, indiceRefracao: 1 }).ok, false);
  assert.equal(validateSubmerso(null).ok, false);
  // approved coagido não promove a candidata; ausente = dado antigo
  // e o snapshot das partículas declara false, nunca undefined.
  assert.equal(validateSubmerso({ ...CANDIDATE_SUBMERSO, approved: 'false' }).ok, false);
  const { approved, ...semApproved } = CANDIDATE_SUBMERSO;
  assert.ok(validateSubmerso(semApproved).ok);
  assert.equal(criarParticulasSubmersas(threeFake(), { config: semApproved })
    .snapshot().approved, false);
});

test('ângulo crítico asin(1/1,333) ≈ 48,6° (cone de ~97°)', () => {
  perto(anguloCriticoRad() * 180 / Math.PI, 48.61, 0.05, 'crítico');
  perto(Math.sin(anguloCriticoRad()), 1 / 1.333, 1e-9, 'sin');
});

test('janela: reto p/ cima = céu, horizontal = reflexão total, borda suave', () => {
  assert.equal(fatorJanelaSnell(1), 1);
  assert.equal(fatorJanelaSnell(0), 0);
  assert.equal(fatorJanelaSnell(-0.5), 0);
  assert.equal(fatorJanelaSnell(NaN), 0);
  const cosCritico = Math.cos(anguloCriticoRad());
  perto(fatorJanelaSnell(cosCritico), 0.5, 1e-9, 'borda');
  assert.ok(fatorJanelaSnell(cosCritico + 0.03) > fatorJanelaSnell(cosCritico - 0.03));
});

test('absorção: vermelho morre primeiro, mesma extinção do campo-costa', () => {
  assert.deepEqual(transmitanciaOlho(0), [1, 1, 1]);
  const t6 = transmitanciaOlho(6);
  assert.ok(t6[0] < t6[1] && t6[1] < t6[2], 'r<g<b');
  perto(t6[0], Math.exp(-6 * CANDIDATE_COAST_FIELD.extincao[0]), 1e-12, 'extinção SSOT');
  assert.deepEqual(transmitanciaOlho(-3), [1, 1, 1]);
  assert.deepEqual(transmitanciaOlho(NaN), [1, 1, 1]);
});

test('corComAbsorcao: blend 0 intacta, fundo perde vermelho primeiro', () => {
  assert.equal(corComAbsorcao(0xbdd5e0, 10, 0), 0xbdd5e0);
  const fundo = corComAbsorcao(0xffffff, 6, 1);
  const [r, g, b] = [(fundo >> 16) & 255, (fundo >> 8) & 255, fundo & 255];
  assert.ok(r < g && g < b, `r${r} g${g} b${b}`);
  assert.equal(corComAbsorcao(0x123456, 0, 1), 0x123456);
  assert.equal(corComAbsorcao(-1, 6, 1), -1);
});

test('marine snow determinístico, dentro da caixa, semente muda', () => {
  const a = gerarParticulasSubmersas();
  const b = gerarParticulasSubmersas();
  assert.equal(a.quantidade, CANDIDATE_SUBMERSO.particulas.quantidade);
  assert.deepEqual([...a.posicoes.slice(0, 9)], [...b.posicoes.slice(0, 9)]);
  for (const v of a.posicoes) assert.ok(v >= 0 && v < a.caixaM);
  const c = gerarParticulasSubmersas(CANDIDATE_SUBMERSO, 42);
  assert.notDeepEqual([...a.posicoes.slice(0, 9)], [...c.posicoes.slice(0, 9)]);
});

test('wrap: partícula sempre na caixa centrada na câmera, em qualquer tempo', () => {
  const { caixaM } = CANDIDATE_SUBMERSO.particulas;
  for (const tempo of [0, 37, 600, 100000]) {
    const cam = [-300 + tempo, -4, 120 - tempo * 0.5];
    const pos = posicaoParticula([3, 20, 7], 1.3, cam, tempo);
    pos.forEach((v, i) => assert.ok(
      Math.abs(v - cam[i]) <= caixaM / 2 + 1e-9, `tempo ${tempo} eixo ${i}`));
  }
});

test('deriva lateral é velocidade limitada, não acelera com o relógio', () => {
  // sin(fase + ωt)·deriva·t punha o snow a ~5,7 m/s com 600 s de
  // relógio da água (deriva declarada: 0,03 m/s). Velocidade por
  // eixo (diferença finita, desenrolando o wrap) nunca passa da
  // deriva declarada, em qualquer tempo; queda segue quedaMps.
  const { caixaM, derivaMps, quedaMps } = CANDIDATE_SUBMERSO.particulas;
  const desenrola = (d) => ((d % caixaM) + caixaM * 1.5) % caixaM - caixaM / 2;
  for (const tempo of [0, 60, 600, 3600]) {
    const a = posicaoParticula([3, 20, 7], 1.3, [0, 0, 0], tempo);
    const b = posicaoParticula([3, 20, 7], 1.3, [0, 0, 0], tempo + 0.1);
    const vel = b.map((v, i) => desenrola(v - a[i]) / 0.1);
    assert.ok(Math.abs(vel[0]) <= derivaMps + 1e-9, `t=${tempo} vx=${vel[0]}`);
    assert.ok(Math.abs(vel[2]) <= derivaMps + 1e-9, `t=${tempo} vz=${vel[2]}`);
    perto(vel[1], -quedaMps, 1e-9, `t=${tempo} queda`);
  }
  // Espelho GLSL na mesma forma integral, sem o termo que acelerava.
  const fonte = readFileSync(
    new URL('../src/particulas-submersas.mjs', import.meta.url), 'utf8');
  assert.ok(fonte.includes('(cos(aFase) - cos(aFase + uTempo * 0.35)) * (uDerivaMps / 0.35)'));
  assert.ok(!fonte.includes('uDerivaMps * uTempo'));
});

test('fronteira inválida não lança nem envenena (extinção/base/fase/luzes)', () => {
  // Extinção malformada cai na candidata SSOT: sem throw, sem
  // amplificar (negativa dava transmitância > 1).
  for (const ext of [null, 'x', [NaN, 0.1, 0.1], [-1, 0.1, 0.1], [0.1, 0.1], ['0.1', 0.1, 0.1],
    new Array(3), [0.1, , 0.1]]) {
    assert.deepEqual(transmitanciaOlho(6, ext), transmitanciaOlho(6));
  }
  // Base/fase quebradas: posição finita dentro da caixa da câmera.
  const { caixaM } = CANDIDATE_SUBMERSO.particulas;
  for (const [base, fase] of [[null, 1], [[NaN, 1, 1], 1], [[1, 1, 1], NaN],
    [[1, 1, 1], '1'], [undefined, undefined]]) {
    const pos = posicaoParticula(base, fase, [10, -3, 20], 5);
    pos.forEach((v, i) => {
      assert.ok(Number.isFinite(v), `eixo ${i} finito`);
      assert.ok(Math.abs(v - [10, -3, 20][i]) <= caixaM / 2 + 1e-9, `eixo ${i} na caixa`);
    });
  }
  assert.deepEqual(coresLuzesComAbsorcao(null, 3, 1), []);
  assert.deepEqual(coresLuzesComAbsorcao('x', 3, 1), []);
});

test('alpha: zero na superfície/lente/longe, cheio no meio', () => {
  assert.equal(alphaParticula(3, 0), 0);
  assert.equal(alphaParticula(0.1, 1), 0);
  assert.equal(alphaParticula(30, 1), 0);
  perto(alphaParticula(3, 1), CANDIDATE_SUBMERSO.particulas.alphaMax, 1e-9, 'meio');
  assert.equal(alphaParticula(NaN, 1), 0);
});

test('GLSL gerado das constantes do núcleo (cos crítico + suavidade)', () => {
  const glsl = submersoGLSL();
  assert.ok(glsl.includes('fatorJanelaSnell'));
  const cosCritico = Math.cos(anguloCriticoRad());
  assert.ok(glsl.includes((cosCritico - 0.05).toFixed(4).slice(0, 5)));
});

// THREE falso mínimo: prova o adaptador sem renderer (duck-typed).
function threeFake() {
  class BufferAttribute { constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; } }
  class BufferGeometry {
    constructor() { this.attributes = {}; }
    setAttribute(nome, attr) { this.attributes[nome] = attr; }
    dispose() { this.disposed = true; }
  }
  class ShaderMaterial { constructor(opts) { Object.assign(this, opts); } dispose() {} }
  class Points {
    constructor(geometry, material) { this.geometry = geometry; this.material = material; }
  }
  class Vector3 { set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } }
  class Color { constructor(hex) { this.hex = hex; } }
  return { BufferAttribute, BufferGeometry, ShaderMaterial, Points, Vector3, Color };
}

test('adaptador: 1 Points, invisível na superfície, +1 draw call submerso', () => {
  const particulas = criarParticulasSubmersas(threeFake());
  assert.equal(particulas.object.visible, false);
  assert.equal(particulas.snapshot().drawCalls, 0);
  const snap = particulas.update({ tempo: 5, cameraPos: { x: -300, y: -3, z: 100 }, blend: 1 });
  assert.equal(snap.visivel, true);
  assert.equal(snap.drawCalls, 1);
  assert.equal(snap.quantidade, CANDIDATE_SUBMERSO.particulas.quantidade);
  assert.equal(particulas.object.geometry.attributes.position.array.length,
    CANDIDATE_SUBMERSO.particulas.quantidade * 3);
  const cam = particulas.object.material.uniforms.uCameraPos.value;
  assert.deepEqual([cam.x, cam.y, cam.z], [-300, -3, 100]);
  assert.equal(particulas.update({ blend: 0 }).drawCalls, 0);
  assert.equal(particulas.update({ blend: NaN }).visivel, false);
  // Dispose terminal: update tardio não ressuscita o Points sobre
  // geometria/material descartados nem declara draw call de novo.
  particulas.update({ tempo: 5, cameraPos: { x: -300, y: -3, z: 100 }, blend: 1 });
  particulas.dispose();
  assert.equal(particulas.object.visible, false);
  const tardio = particulas.update(
    { tempo: 6, cameraPos: { x: 0, y: -3, z: 0 }, blend: 1 });
  assert.equal(tardio.visivel, false);
  assert.equal(tardio.drawCalls, 0);
  assert.equal(tardio.blend, 0);
  assert.equal(particulas.object.material.uniforms.uTempo.value, 5);
  particulas.dispose(); // idempotente
});

test('adaptador: tempo/câmera absurdos não envenenam os uniformes', () => {
  const particulas = criarParticulasSubmersas(threeFake());
  particulas.update({ tempo: 5, cameraPos: { x: -300, y: -3, z: 100 }, blend: 1 });
  const snap = particulas.update(
    { tempo: 1e308, cameraPos: { x: 1e308, y: -3, z: 0 }, blend: 1 });
  assert.equal(snap.visivel, true);
  // Fora do float32 = fase 0 (não Infinity no shader); câmera fora
  // do teto mantém a última válida.
  assert.equal(particulas.object.material.uniforms.uTempo.value, 0);
  const cam = particulas.object.material.uniforms.uCameraPos.value;
  assert.deepEqual([cam.x, cam.y, cam.z], [-300, -3, 100]);
  particulas.update({ tempo: 7, cameraPos: { x: 50000, y: -3, z: -50000 }, blend: 1 });
  assert.equal(particulas.object.material.uniforms.uTempo.value, 7);
  assert.deepEqual([cam.x, cam.y, cam.z], [50000, -3, -50000]); // teto exato vale
  // Array curto/esparso não mistura câmera nova com a antiga nem
  // grava undefined: mantém a última válida inteira.
  particulas.update({ tempo: 8, cameraPos: [10, 20], blend: 1 });
  assert.deepEqual([cam.x, cam.y, cam.z], [50000, -3, -50000]);
  particulas.update({ tempo: 9, cameraPos: new Array(3), blend: 1 });
  assert.deepEqual([cam.x, cam.y, cam.z], [50000, -3, -50000]);
  particulas.update({ tempo: 10, cameraPos: [-300, -3, 100], blend: 1 });
  assert.deepEqual([cam.x, cam.y, cam.z], [-300, -3, 100]); // array são vale
});

test('guarda water.js: janela só no backface, blend 0 = visual anterior', () => {
  const fonte = readFileSync(new URL('../src/water.js', import.meta.url), 'utf8');
  assert.ok(fonte.includes('!gl_FrontFacing && uUnderwaterBlend > 0.001'));
  assert.ok(fonte.includes('fatorJanelaSnell(dot(dirOlho, verticalOnda))'));
  assert.ok(fonte.includes('uUnderwaterBlend: { value: 0 }'));
  assert.ok(fonte.includes('export function setUnderwaterBlend'));
});

test('guarda runtime: blend único, absorção no fog, snapshot submerso', () => {
  const fonte = readFileSync(
    new URL('../src/agua-nado-barco-runtime.js', import.meta.url), 'utf8');
  assert.ok(fonte.includes('criarParticulasSubmersas(THREE'));
  assert.ok(fonte.includes('setUnderwaterBlend(mesh,fogBlend)'));
  assert.ok(fonte.includes('corComAbsorcao(f.color,profundidadeOlhoM,fogBlend)'));
  assert.ok(fonte.includes('get submerso()'));
  assert.ok(fonte.includes('setWaterSkyGradient(mesh,e)'));
});


test('particulas: opcoes null caem no padrao declarado', () => {
  const particulas = criarParticulasSubmersas(threeFake(), null);
  assert.equal(particulas.update(null).visivel, false);
  assert.equal(particulas.update(null).drawCalls, 0);
});

console.log(`\n${passed} testes submerso OK`);
