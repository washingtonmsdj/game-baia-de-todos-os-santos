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
});

console.log(`\n${passed}/5 testes verdes`);
