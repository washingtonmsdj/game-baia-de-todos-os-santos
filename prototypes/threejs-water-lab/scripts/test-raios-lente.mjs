// Teste puro (Node, sem renderer): god rays falsos + lente molhada
// (água item 9, condicional/opt-in) — desligado por padrão, raios só
// submerso com sol e olho raso, lente só na emergência por ~1,5 s,
// adaptador com no máximo 2 draw calls declarados e guardas do runtime.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CANDIDATE_RAIOS_LENTE, validateRaiosLente, intensidadeRaios,
  gerarAncorasRaios, posicaoAncora, alphaRaio, criarEstadoLente,
  registrarTransicaoLente, intensidadeLente,
} from '../src/raios-lente-core.mjs';
import { criarRaiosLente } from '../src/raios-lente-three.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const LIGADO = { ...CANDIDATE_RAIOS_LENTE, enabled: true };

test('candidato válido, não aprovado e DESLIGADO por padrão', () => {
  assert.equal(CANDIDATE_RAIOS_LENTE.approved, false);
  assert.equal(CANDIDATE_RAIOS_LENTE.enabled, false);
  assert.deepEqual(validateRaiosLente(CANDIDATE_RAIOS_LENTE), { ok: true, errors: [] });
  assert.equal(validateRaiosLente({ ...LIGADO, enabled: 'sim' }).ok, false);
  assert.equal(validateRaiosLente(null).ok, false);
  // approved coagido não promove a candidata; ausente = dado antigo
  // e o snapshot do adaptador declara false, nunca undefined.
  assert.equal(validateRaiosLente({ ...LIGADO, approved: 'false' }).ok, false);
  const { approved, ...semApproved } = LIGADO;
  assert.ok(validateRaiosLente(semApproved).ok);
  assert.equal(criarRaiosLente(threeFake(), { config: semApproved })
    .snapshot().approved, false);
});

test('raios: desligado/superfície/noite/fundo = 0 exato; raso com sol acende', () => {
  const base = { blend: 1, elevacaoDeg: 55, profundidadeOlhoM: 2 };
  assert.equal(intensidadeRaios(base), 0); // padrão desligado
  assert.ok(intensidadeRaios(base, LIGADO) > 0);
  assert.equal(intensidadeRaios({ ...base, blend: 0 }, LIGADO), 0);
  assert.equal(intensidadeRaios({ ...base, elevacaoDeg: 5 }, LIGADO), 0);
  assert.equal(intensidadeRaios({ ...base, profundidadeOlhoM: 20 }, LIGADO), 0);
  assert.equal(intensidadeRaios({ ...base, blend: NaN }, LIGADO), 0);
  // Blend/elevação infinitos saturam cheios como 1e308 (mesma
  // régua do submerso-core); −infinito segue sem raio.
  assert.equal(intensidadeRaios({ ...base, blend: Infinity }, LIGADO),
    intensidadeRaios(base, LIGADO));
  assert.equal(intensidadeRaios({ ...base, elevacaoDeg: Infinity }, LIGADO),
    intensidadeRaios({ ...base, elevacaoDeg: 1e308 }, LIGADO));
  assert.equal(intensidadeRaios({ ...base, blend: -Infinity }, LIGADO), 0);
  assert.equal(intensidadeRaios({ ...base, elevacaoDeg: -Infinity }, LIGADO), 0);
  assert.ok(intensidadeRaios({ ...base, profundidadeOlhoM: 1 }, LIGADO)
    > intensidadeRaios({ ...base, profundidadeOlhoM: 7 }, LIGADO));
});

test('âncoras determinísticas na caixa, wrap centrado na câmera', () => {
  const a = gerarAncorasRaios(LIGADO);
  assert.equal(a.length, LIGADO.raios.quantidade);
  assert.deepEqual(gerarAncorasRaios(LIGADO), a);
  for (const anc of a) {
    assert.ok(anc.x >= 0 && anc.x < LIGADO.raios.caixaM);
    const [x, z] = posicaoAncora(anc, [-300, -3, 120], LIGADO);
    assert.ok(Math.abs(x - -300) <= LIGADO.raios.caixaM / 2 + 1e-9);
    assert.ok(Math.abs(z - 120) <= LIGADO.raios.caixaM / 2 + 1e-9);
  }
});

test('âncora quebrada não lança nem devolve NaN/coagido', () => {
  assert.deepEqual(posicaoAncora(null, [0, 0, 0], LIGADO), [0, 0]);
  assert.deepEqual(posicaoAncora({ x: NaN, z: '5' }, [0, 0, 0], LIGADO), [0, 0]);
  assert.deepEqual(posicaoAncora({ x: 5, z: -5 }, [0, 0, 0], LIGADO), [5, -5]);
});

test('alpha do feixe: centro > borda, superfície > ponta, fora = 0', () => {
  assert.ok(alphaRaio(0.5, 0.3, 0, 0) > alphaRaio(0.02, 0.3, 0, 0));
  assert.ok(alphaRaio(0.5, 0.3, 0, 0) > alphaRaio(0.5, 0.95, 0, 0));
  assert.equal(alphaRaio(0, 0.3, 0, 0), 0);
  assert.equal(alphaRaio(NaN, 0.3), 0);
});

test('lente: só emergência dispara, envelope some em duracaoS', () => {
  let e = criarEstadoLente();
  e = registrarTransicaoLente(e, true, 10); // mergulhou: não molha
  assert.equal(intensidadeLente(e, 10.2, LIGADO), 0);
  e = registrarTransicaoLente(e, false, 20); // emergiu
  assert.ok(intensidadeLente(e, 20.3, LIGADO) > 0);
  assert.ok(intensidadeLente(e, 20.3, LIGADO)
    > intensidadeLente(e, 21.2, LIGADO));
  assert.equal(intensidadeLente(e, 21.6, LIGADO), 0);
  assert.equal(intensidadeLente(e, 20.3), 0); // desligado por padrão
  // Re-mergulhar dentro da janela apaga a lente na hora (overlay
  // não desenha submerso) e reemergir reinicia o envelope.
  e = registrarTransicaoLente(e, true, 20.4);
  assert.equal(e.emergiuEmS, null);
  assert.equal(intensidadeLente(e, 20.5, LIGADO), 0);
  assert.equal(intensidadeLente(
    { submerso: true, emergiuEmS: 20 }, 20.5, LIGADO), 0);
  e = registrarTransicaoLente(e, false, 21);
  assert.ok(intensidadeLente(e, 21.3, LIGADO) > 0);
  // 'false' coagido não declara submerso: sem mergulho real, a
  // transição não fabrica emergência; mergulho real + 'false'
  // (declarado fora d'água) emerge e dispara.
  let c = registrarTransicaoLente(criarEstadoLente(), 'false', 10);
  assert.equal(c.submerso, false);
  c = registrarTransicaoLente(c, false, 20);
  assert.equal(c.emergiuEmS, null);
  c = registrarTransicaoLente(criarEstadoLente(), true, 10);
  c = registrarTransicaoLente(c, 'false', 20);
  assert.equal(c.submerso, false);
  assert.ok(intensidadeLente(c, 20.3, LIGADO) > 0);
});

// THREE falso mínimo: prova o adaptador sem renderer (duck-typed).
function threeFake() {
  class BufferAttribute { constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; } }
  class BufferGeometry {
    constructor() { this.attributes = {}; }
    setAttribute(nome, attr) { this.attributes[nome] = attr; }
    dispose() {}
  }
  class ShaderMaterial { constructor(opts) { Object.assign(this, opts); } dispose() {} }
  class Mesh { constructor(geometry, material) { this.geometry = geometry; this.material = material; } }
  class Group { constructor() { this.children = []; } add(o) { this.children.push(o); } }
  class Vector3 { set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } }
  class Color { constructor(hex) { this.hex = hex; } }
  return {
    BufferAttribute, BufferGeometry, ShaderMaterial, Mesh, Group,
    Vector3, Color, DoubleSide: 2, AdditiveBlending: 2,
  };
}

test('adaptador desligado: zero draw call mesmo submerso com sol', () => {
  const fx = criarRaiosLente(threeFake(), { waterLevel: 0 });
  const snap = fx.update({
    tempo: 5, dt: 0.016, cameraPos: { x: 0, y: -2, z: 0 }, blend: 1,
    elevacaoDeg: 55, direcaoSol: [0.3, 0.9, 0.2], profundidadeOlhoM: 2,
    submerso: true,
  });
  assert.equal(snap.enabled, false);
  assert.equal(snap.drawCalls, 0);
});

test('adaptador ligado: raios submerso, lente ao emergir, teto 2 draws', () => {
  const fx = criarRaiosLente(threeFake(), { config: LIGADO, waterLevel: 0 });
  const base = {
    tempo: 5, dt: 0.5, cameraPos: { x: -300, y: -2, z: 100 }, blend: 1,
    elevacaoDeg: 55, direcaoSol: [0.3, 0.9, 0.2], profundidadeOlhoM: 2,
  };
  let snap = fx.update({ ...base, submerso: true });
  assert.equal(snap.raios.visivel, true);
  assert.equal(snap.raios.drawCalls, 1);
  assert.equal(snap.lente.visivel, false);
  snap = fx.update({ ...base, blend: 0, submerso: false }); // emergiu
  snap = fx.update({ ...base, dt: 0.1, blend: 0, submerso: false });
  assert.equal(snap.raios.visivel, false);
  assert.equal(snap.lente.visivel, true);
  assert.equal(snap.lente.drawCalls, 1);
  for (let i = 0; i < 6; i += 1) snap = fx.update({ ...base, blend: 0, submerso: false });
  assert.equal(snap.drawCalls, 0); // envelope acabou, custo volta a zero
});

test('adaptador: direção do sol degenerada não envenena o uniforme', () => {
  const fx = criarRaiosLente(threeFake(), { config: LIGADO, waterLevel: 0 });
  const base = {
    tempo: 5, dt: 0.016, cameraPos: { x: 0, y: -2, z: 0 }, blend: 1,
    elevacaoDeg: 55, profundidadeOlhoM: 2, submerso: true,
  };
  const uniforme = () => {
    const u = fx.object.children[0].material.uniforms.uDirecaoSol.value;
    return [u.x, u.y, u.z];
  };
  fx.update({ ...base, direcaoSol: [3, 4, 0] });
  assert.deepEqual(uniforme(), [0.6, 0.8, 0]); // normalizada na CPU
  fx.update({ ...base, direcaoSol: [0, 0, 0] });
  assert.deepEqual(uniforme(), [0.6, 0.8, 0]); // zero mantém a válida
  fx.update({ ...base, direcaoSol: [1e308, 1e308, 0] });
  assert.ok(uniforme().every((v) => Number.isFinite(Math.fround(v))));
  assert.ok(Math.abs(Math.hypot(...uniforme()) - 1) < 1e-12);
  fx.update({ ...base, direcaoSol: [1e-308, 0, 0] });
  assert.deepEqual(uniforme(), [1, 0, 0]); // ínfima não vira nula no float32
});

test('adaptador: tempo/câmera/nível absurdos não envenenam os uniformes', () => {
  const fx = criarRaiosLente(threeFake(), { config: LIGADO, waterLevel: 1e308 });
  const base = {
    tempo: 5, dt: 0.016, cameraPos: { x: -300, y: -2, z: 100 }, blend: 1,
    elevacaoDeg: 55, direcaoSol: [0.3, 0.9, 0.2], profundidadeOlhoM: 2,
    submerso: true,
  };
  const u = fx.object.children[0].material.uniforms;
  assert.equal(u.uNivelAgua.value, 0); // nível absurdo = padrão declarado
  fx.update(base);
  assert.equal(u.uTempo.value, 5);
  const snap = fx.update(
    { ...base, tempo: 1e308, cameraPos: { x: 1e308, y: -2, z: 0 } });
  assert.equal(snap.raios.visivel, true);
  assert.equal(u.uTempo.value, 0); // fora do float32 = fase 0
  assert.deepEqual(
    [u.uCameraPos.value.x, u.uCameraPos.value.y, u.uCameraPos.value.z],
    [-300, -2, 100]); // câmera fora do teto mantém a última válida
  fx.update({ ...base, tempo: 7, cameraPos: { x: 50000, y: -2, z: -50000 } });
  assert.equal(u.uTempo.value, 7);
  assert.deepEqual(
    [u.uCameraPos.value.x, u.uCameraPos.value.z], [50000, -50000]);
  // Array curto/esparso não mistura câmera nova com a antiga nem
  // grava undefined: mantém a última válida inteira.
  fx.update({ ...base, tempo: 8, cameraPos: [10, 20] });
  assert.deepEqual(
    [u.uCameraPos.value.x, u.uCameraPos.value.y, u.uCameraPos.value.z],
    [50000, -2, -50000]);
  fx.update({ ...base, tempo: 9, cameraPos: new Array(3) });
  assert.deepEqual(
    [u.uCameraPos.value.x, u.uCameraPos.value.y, u.uCameraPos.value.z],
    [50000, -2, -50000]);
  fx.update({ ...base, tempo: 10, cameraPos: [-300, -2, 100] });
  assert.deepEqual(
    [u.uCameraPos.value.x, u.uCameraPos.value.y, u.uCameraPos.value.z],
    [-300, -2, 100]); // array são vale
});

test('adaptador: dispose é terminal, update tardio não ressuscita', () => {
  const fx = criarRaiosLente(threeFake(), { config: LIGADO, waterLevel: 0 });
  const base = {
    tempo: 5, dt: 0.016, cameraPos: { x: 0, y: -2, z: 0 }, blend: 1,
    elevacaoDeg: 55, direcaoSol: [0.3, 0.9, 0.2], profundidadeOlhoM: 2,
    submerso: true,
  };
  assert.equal(fx.update(base).drawCalls, 1);
  let descartes = 0;
  for (const filho of fx.object.children) {
    filho.geometry.dispose = () => { descartes += 1; };
    filho.material.dispose = () => { descartes += 1; };
  }
  fx.dispose();
  fx.dispose(); // idempotente: não redispara descarte
  assert.equal(descartes, 4);
  assert.deepEqual(fx.object.children.map((c) => c.visible), [false, false]);
  const tardio = fx.update(base);
  assert.equal(tardio.drawCalls, 0);
  assert.equal(tardio.raios.visivel, false);
  assert.equal(tardio.lente.visivel, false);
  assert.equal(tardio.raios.intensidade, 0);
  assert.equal(tardio.lente.intensidade, 0);
  // Dispose que lança não vaza os outros recursos nem escapa:
  // terminal não tem segunda tentativa p/ recuperar o vazamento.
  const fx2 = criarRaiosLente(threeFake(), { config: LIGADO, waterLevel: 0 });
  let descartes2 = 0;
  fx2.object.children[0].geometry.dispose = () => { throw new Error('boom-geo'); };
  fx2.object.children[0].material.dispose = () => { descartes2 += 1; };
  fx2.object.children[1].geometry.dispose = () => { descartes2 += 1; };
  fx2.object.children[1].material.dispose = () => { descartes2 += 1; };
  fx2.dispose();
  assert.equal(descartes2, 3);
  assert.equal(fx2.snapshot().drawCalls, 0);
});

test('guarda runtime: opt-in por dado, mesmo blend/sol, snapshot', () => {
  const fonte = readFileSync(
    new URL('../src/agua-nado-barco-runtime.js', import.meta.url), 'utf8');
  assert.ok(fonte.includes('mundo.water_rays_lens'));
  assert.ok(fonte.includes('criarRaiosLente(THREE'));
  assert.ok(fonte.includes('raiosLente:raiosLente.snapshot()'));
  assert.ok(fonte.includes('direcaoSol:ceuAtual.direcaoSol'));
  assert.ok(!fonte.includes('EffectComposer'));
});


test('opcoes null caem no padrao declarado, sem lancar', () => {
  assert.equal(intensidadeRaios(null, null), 0);
  const fx = criarRaiosLente(threeFake(), null);
  assert.equal(fx.update(null).enabled, false);
  assert.equal(fx.update(null).drawCalls, 0);
});


test('getter hostil/mutante degrada sem lancar, sao ao lado segue', () => {
  const boom = () => { throw new Error('boom'); };
  // Config hostil reprova nomeado no gate e cai no candidato nos
  // consumidores; approved ilegivel nao e ausente (dado antigo).
  assert.equal(validateRaiosLente({ ...LIGADO, get enabled() { boom(); } }).ok, false);
  assert.equal(validateRaiosLente({ ...LIGADO, get approved() { boom(); } }).ok, false);
  assert.equal(validateRaiosLente({ ...LIGADO, get raios() { boom(); } }).ok, false);
  assert.equal(gerarAncorasRaios({ ...LIGADO, get raios() { boom(); } }).length,
    CANDIDATE_RAIOS_LENTE.raios.quantidade);
  // Entrada/ancora/camera/estado hostis valem ausente, vizinho sao fica.
  assert.equal(intensidadeRaios(
    { get blend() { boom(); }, elevacaoDeg: 55, profundidadeOlhoM: 1 }, LIGADO), 0);
  assert.ok(intensidadeRaios(
    { blend: 1, elevacaoDeg: 55, get profundidadeOlhoM() { boom(); } }, LIGADO) > 0);
  assert.deepEqual(posicaoAncora({ get x() { boom(); }, z: 5 }, [0, 0, 0], LIGADO), [0, 5]);
  const camera = [];
  Object.defineProperty(camera, '0', { get: boom });
  camera[2] = 0;
  assert.deepEqual(posicaoAncora({ x: 5, z: -5 }, camera, LIGADO), [5, -5]);
  assert.deepEqual(registrarTransicaoLente(
    { get submerso() { boom(); }, get emergiuEmS() { boom(); } }, false, 10),
  { submerso: false, emergiuEmS: null });
  assert.ok(intensidadeLente(
    { get submerso() { boom(); }, emergiuEmS: 0 }, 0.5, LIGADO) > 0);
  assert.equal(gerarAncorasRaios(LIGADO, Symbol('s')).length,
    LIGADO.raios.quantidade);
  // Mutante lido 1x: o validado e o usado (alpha e emergencia).
  let leiturasAlpha = 0;
  const cfgMutante = {
    ...LIGADO,
    raios: { ...LIGADO.raios, get alphaMax() { return ++leiturasAlpha === 1 ? 0.16 : 0.6; } },
  };
  assert.ok(intensidadeRaios(
    { blend: 1, elevacaoDeg: 80, profundidadeOlhoM: 0 }, cfgMutante) <= 0.16);
  assert.equal(leiturasAlpha, 1);
  let leiturasEmergiu = 0;
  const estadoMutante = {
    submerso: false,
    get emergiuEmS() { return ++leiturasEmergiu === 1 ? 0 : 1e308; },
  };
  assert.ok(intensidadeLente(estadoMutante, 0.5, LIGADO) > 0);
  assert.equal(leiturasEmergiu, 1);
  const revogado = Proxy.revocable({}, {});
  revogado.revoke();
  assert.equal(validateRaiosLente(revogado.proxy).ok, false);
  assert.equal(intensidadeRaios(revogado.proxy, LIGADO), 0);
});

test('adaptador: opcoes/config/update hostis degradam, foto validada e a usada', () => {
  const boom = () => { throw new Error('boom'); };
  // config hostil nas opcoes cai no candidato; waterLevel sao fica.
  const fxHostil = criarRaiosLente(threeFake(),
    { get config() { boom(); }, waterLevel: 2 });
  assert.equal(fxHostil.snapshot().enabled, false);
  assert.equal(
    fxHostil.object.children[0].material.uniforms.uNivelAgua.value, 2);
  // waterLevel hostil vale o padrao, config sa segue ligada.
  const fxNivel = criarRaiosLente(threeFake(),
    { config: LIGADO, get waterLevel() { boom(); } });
  assert.equal(fxNivel.snapshot().enabled, true);
  assert.equal(
    fxNivel.object.children[0].material.uniforms.uNivelAgua.value, 0);
  // Mutante: caixa validada e a do uniforme; approved nao promove.
  let leiturasCaixa = 0;
  const cfgCaixa = { ...LIGADO, raios: { ...LIGADO.raios,
    get caixaM() { return ++leiturasCaixa === 1 ? 36 : 1e308; } } };
  const fxCaixa = criarRaiosLente(threeFake(), { config: cfgCaixa });
  assert.equal(
    fxCaixa.object.children[0].material.uniforms.uCaixaM.value, 36);
  let leiturasApproved = 0;
  const cfgApproved = { ...LIGADO,
    get approved() { return ++leiturasApproved === 1 ? false : true; } };
  assert.equal(criarRaiosLente(threeFake(), { config: cfgApproved })
    .snapshot().approved, false);
  // gotas hostil na segunda leitura nao derruba criacao/snapshot.
  let leiturasGotas = 0;
  const cfgGotas = { ...LIGADO, lente: { ...LIGADO.lente,
    get gotas() { if (++leiturasGotas > 1) boom(); return 90; } } };
  assert.equal(criarRaiosLente(threeFake(), { config: cfgGotas })
    .snapshot().enabled, true);
  // Update: tempo/camera/direcao hostis nao derrubam; sao ao lado vale.
  const fx = criarRaiosLente(threeFake(), { config: LIGADO });
  const base = { tempo: 5, dt: 0.016, blend: 1, elevacaoDeg: 55,
    profundidadeOlhoM: 1, submerso: true,
    cameraPos: { x: 0, y: -2, z: 0 }, direcaoSol: [0, 1, 0] };
  assert.equal(fx.update({ ...base, get tempo() { boom(); } })
    .raios.visivel, true);
  assert.equal(fx.update({ ...base,
    cameraPos: { get x() { boom(); }, y: -2, z: 0 } }).raios.visivel, true);
  const dirHostil = [0, 1, 0];
  Object.defineProperty(dirHostil, '0', { get: boom });
  assert.equal(fx.update({ ...base, direcaoSol: dirHostil })
    .raios.visivel, true);
});

console.log(`\n${passed} testes raios-lente OK`);
