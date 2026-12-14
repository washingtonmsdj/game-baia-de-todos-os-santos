import assert from 'node:assert/strict';
import { evaluateGateD, evaluateGateE } from './gates-de-core.mjs';
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const sample = (fps, calls = 120, triangles = 400_000) =>
  ({ render: { fps, calls, triangles }, streaming: { loaded: 3 }, contextLost: false });

ok('D verde: fps sustentado, calls/triangulos no teto', () => {
  const r = evaluateGateD([sample(29), sample(30), sample(28), sample(30), sample(29)]);
  assert.equal(r.ok, true); assert.equal(r.fpsMedian, 29);
});
ok('D vermelho: fps mediano baixo', () => {
  const r = evaluateGateD([sample(12), sample(14), sample(11), sample(13), sample(12)]);
  assert.equal(r.ok, false); assert.match(r.failures.join(), /fps mediano/);
});
ok('D vermelho: draw calls acima do teto', () => {
  const r = evaluateGateD(Array(5).fill(sample(30, 900)));
  assert.equal(r.ok, false); assert.match(r.failures.join(), /draw calls/);
});
ok('D vermelho: contextLost e erro de setor', () => {
  const s = Array(5).fill(sample(30)); s[2] = { ...sample(30), contextLost: true, streaming: { errors: 1 } };
  const r = evaluateGateD(s); assert.equal(r.ok, false); assert.equal(r.failures.length, 2);
});
ok('D vermelho: frameMsP95 acima do teto (hitch)', () => {
  const s = Array(5).fill(sample(30)).map(x => ({ ...x, render: { ...x.render, frameMsP95: 80, cpuMsP95: 12 } }));
  const r = evaluateGateD(s);
  assert.equal(r.ok, false); assert.match(r.failures.join(), /frameMsP95/);
  assert.equal(r.frameMsP95Max, 80); assert.equal(r.cpuMsP95Max, 12);
});
ok('D vermelho: amostra curta nao aprova', () => {
  assert.equal(evaluateGateD([sample(30)]).ok, false);
});
ok('E verde superficie: nivel contrato, altura na faixa, uTime avanca', () => {
  const r = evaluateGateE({ enabled: true, level: 0.35, heightAtPlayer: 0.5 }, [0.1, 0.35, 0.9], true);
  assert.equal(r.ok, true); assert.match(r.pending.join(), /nado\/barco/);
});
ok('E vermelho: agua desligada sem ?water=1', () => {
  assert.equal(evaluateGateE({ enabled: false, level: null }, [], null).ok, false);
});
ok('E vermelho: nivel fora do contrato', () => {
  const r = evaluateGateE({ enabled: true, level: 0.5, heightAtPlayer: 0.5 }, [0.5], true);
  assert.equal(r.ok, false); assert.match(r.failures.join(), /contrato/);
});
ok('E vermelho: altura fora da faixa da onda / uTime congelado', () => {
  const r = evaluateGateE({ enabled: true, level: 0.35, heightAtPlayer: 0.35 }, [2.0], false);
  assert.equal(r.ok, false); assert.equal(r.failures.length, 2);
});

ok('E vermelho: heightAtPlayer ausente reprova mesmo com grade de alturas', () => {
  const r = evaluateGateE({ enabled: true, level: 0.35, mode: 'A PE', aboard: false }, [0.1, 0.35, 0.9], true);
  assert.equal(r.ok, false); assert.match(r.failures.join(), /heightAtPlayer/);
  assert.equal(r.heightAtPlayer, null);
});
ok('E vermelho: heightAtPlayer fora da faixa da onda', () => {
  const r = evaluateGateE({ enabled: true, level: 0.35, heightAtPlayer: 1.5, mode: 'A PE', aboard: false }, [0.35], true);
  assert.equal(r.ok, false); assert.match(r.failures.join(), /faixa da onda/);
  assert.equal(r.heightAtPlayer, 1.5);
});
console.log(`${n}/${n} testes gates D-E verdes`);
