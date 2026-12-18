// Teste puro (Node, sem three): render info por frame.
import assert from 'node:assert/strict';
import { createRenderInfoTracker } from '../src/renderInfo.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };

// Simula o WebGLInfo do three: acumulador com autoReset/reset.
function fakeInfo() {
  return {
    autoReset: true,
    render: { calls: 0, triangles: 0, points: 0, lines: 0 },
    memory: { geometries: 336, textures: 4 },
    programs: new Array(17),
    reset() { this.render = { calls: 0, triangles: 0, points: 0, lines: 0 }; },
    draw(calls, triangles) { this.render.calls += calls; this.render.triangles += triangles; },
  };
}

test('sem frame ainda declara source honesto, nao numero inventado', () => {
  const s = createRenderInfoTracker().snapshot();
  assert.equal(s.calls, 0);
  assert.equal(s.frame, 0);
  assert.equal(s.source, 'sem-frame-ainda');
});

test('frame capturado nao soma o frame seguinte (bug ~2x do spawn)', () => {
  const info = fakeInfo();
  const tracker = createRenderInfoTracker();
  tracker.beginFrame(info);
  assert.equal(info.autoReset, false);
  info.draw(334, 494375); // passe estimado no frustum do spawn
  const f1 = tracker.endFrame(info);
  assert.equal(f1.calls, 334);
  assert.equal(f1.triangles, 494375);
  assert.equal(f1.frame, 1);
  // Frame seguinte sem reset manual somaria 668 no acumulador;
  // a captura do frame 1 continua 334 e o frame 2 mede so ele.
  tracker.beginFrame(info);
  info.draw(334, 494375);
  const f2 = tracker.endFrame(info);
  assert.equal(f2.calls, 334);
  assert.equal(f2.triangles, 494375);
  assert.equal(tracker.snapshot().frame, 2);
});

test('passe extra dentro do frame (reflexo) entra no custo do frame', () => {
  const info = fakeInfo();
  const tracker = createRenderInfoTracker();
  tracker.beginFrame(info);
  info.draw(100, 1000); // cena ate a agua
  info.draw(50, 500); // reflexo em onBeforeRender, sem reset no meio
  info.draw(184, 2000); // resto da cena
  const s = tracker.endFrame(info);
  assert.equal(s.calls, 334);
  assert.equal(s.triangles, 3500);
});

test('snapshot e copia: mexer nele nao contamina o tracker', () => {
  const info = fakeInfo();
  const tracker = createRenderInfoTracker();
  tracker.beginFrame(info);
  info.draw(10, 20);
  tracker.endFrame(info);
  const s = tracker.snapshot();
  s.calls = 99999;
  assert.equal(tracker.snapshot().calls, 10);
  assert.equal(s.geometries, 336);
  assert.equal(s.programs, 17);
  assert.equal(s.source, 'ultimo-frame-reset-manual');
});

test('info ausente/incompleto nao quebra', () => {
  const tracker = createRenderInfoTracker();
  tracker.beginFrame(null);
  const s = tracker.endFrame(undefined);
  assert.equal(s.calls, 0);
  assert.equal(s.programs, null);
  // Sem info não houve frame: não inventa frame/source nem apaga
  // a captura real anterior (334 calls viravam 0, frame 2).
  assert.equal(s.frame, 0);
  assert.equal(s.source, 'sem-frame-ainda');
  const info = fakeInfo();
  tracker.beginFrame(info);
  info.draw(334, 494375);
  tracker.endFrame(info);
  for (const ausente of [undefined, null, 'x', 42]) {
    const mantido = tracker.endFrame(ausente);
    assert.equal(mantido.calls, 334);
    assert.equal(mantido.triangles, 494375);
    assert.equal(mantido.frame, 1);
    assert.equal(mantido.source, 'ultimo-frame-reset-manual');
  }
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  assert.equal(tracker.endFrame(proxy).calls, 334);
  assert.equal(tracker.snapshot().frame, 1);
});

test('contador cru/hostil nao vaza nem derruba o frame', () => {
  const tracker = createRenderInfoTracker();
  // Texto/NaN/negativo/fracionario/BigInt/objeto crus vazavam p/
  // o snapshot fingindo medida (BigInt quebrava o JSON.stringify
  // do diagnostico); fora do contrato vale 0, sao ao lado fica.
  const s = tracker.endFrame({
    render: { calls: '334', triangles: NaN, points: -5, lines: 12 },
    memory: { geometries: 10n, textures: 4 },
    programs: new Array(17),
  });
  assert.equal(s.calls, 0);
  assert.equal(s.triangles, 0);
  assert.equal(s.points, 0);
  assert.equal(s.lines, 12); // sao preservado
  assert.equal(s.geometries, 0);
  assert.equal(s.textures, 4);
  assert.equal(s.programs, 17);
  assert.doesNotThrow(() => JSON.stringify(s));
  // Contador finito absurdo (1e308) passava no "inteiro >= 0" e
  // o snapshot declarava a medida impossivel (smoke calls>0
  // aprovava): acima do teto de sanidade vale 0/null declarado,
  // fronteira exata do teto segue valendo em qualquer tier.
  const absurdo = tracker.endFrame({
    render: { calls: 1e308, triangles: 1e308, points: 1e308, lines: 1e308 },
    memory: { geometries: 1e308, textures: 1e308 },
    programs: new Array(4294967295),
  });
  assert.equal(absurdo.calls, 0);
  assert.equal(absurdo.triangles, 0);
  assert.equal(absurdo.points, 0);
  assert.equal(absurdo.lines, 0);
  assert.equal(absurdo.geometries, 0);
  assert.equal(absurdo.textures, 0);
  assert.equal(absurdo.programs, null);
  const fronteira = tracker.endFrame({
    render: {
      calls: 1_000_000, triangles: 1_000_000_000,
      points: 1_000_000_000, lines: 1_000_000_000,
    },
    memory: { geometries: 1_000_000, textures: 1_000_000 },
    programs: new Array(1_000_000),
  });
  assert.equal(fronteira.calls, 1_000_000);
  assert.equal(fronteira.triangles, 1_000_000_000);
  assert.equal(fronteira.geometries, 1_000_000);
  assert.equal(fronteira.programs, 1_000_000);
  const acima = tracker.endFrame({
    render: { calls: 1_000_001, triangles: 1_000_000_001 },
    programs: new Array(1_000_001),
  });
  assert.equal(acima.calls, 0);
  assert.equal(acima.triangles, 0);
  assert.equal(acima.programs, null);
  // Getter hostil em render/campo e programs revogado degradam
  // sem lancar (begin/end rodam inline no animate do main).
  const hostil = tracker.endFrame({
    get render() { throw new Error('boom'); },
    memory: { geometries: 336, textures: 4 },
  });
  assert.equal(hostil.calls, 0);
  assert.equal(hostil.geometries, 336);
  const campoHostil = tracker.endFrame({
    render: { get calls() { throw new Error('boom'); }, triangles: 3500 },
  });
  assert.equal(campoHostil.calls, 0);
  assert.equal(campoHostil.triangles, 3500);
  const { proxy, revoke } = Proxy.revocable([], {});
  revoke();
  assert.equal(tracker.endFrame({ render: { calls: 1 }, programs: proxy }).programs, null);
  // beginFrame: info congelado/reset hostil nao derrubam, e
  // autoReset hostil nao impede o reset sao ao lado.
  assert.doesNotThrow(() => tracker.beginFrame(Object.freeze({ reset() {} })));
  assert.doesNotThrow(() => tracker.beginFrame({ reset() { throw new Error('boom'); } }));
  let resets = 0;
  const info = {
    set autoReset(_) { throw new Error('boom'); },
    reset() { resets += 1; },
  };
  tracker.beginFrame(info);
  assert.equal(resets, 1);
  // Caminho valido inalterado apos as formas hostis.
  const ok = fakeInfo();
  tracker.beginFrame(ok);
  ok.draw(334, 494375);
  assert.equal(tracker.endFrame(ok).calls, 334);
});

console.log(`\n${passed}/${passed} testes verdes`);
