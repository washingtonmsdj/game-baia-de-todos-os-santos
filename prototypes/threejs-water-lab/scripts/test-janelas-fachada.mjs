import assert from 'node:assert';
import { computeWindowPlacements, hash01 } from '../src/windowPlacements.mjs';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok', name); };

check('prédio plausível ganha janelas nas 4 faces', () => {
  const p = computeWindowPlacements([{ name: 'casarao', min: { x: 0, y: 60, z: 0 }, max: { x: 14, y: 72, z: 10 } }]);
  assert.ok(p.length > 20, p.length);
  assert.ok(new Set(p.map((i) => i.rotationY)).size >= 3);
});
check('caixa baixa/estreita/enorme é ignorada', () => {
  assert.equal(computeWindowPlacements([{ name: 'x', min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 3, z: 10 } }]).length, 0);
  assert.equal(computeWindowPlacements([{ name: 'x', min: { x: 0, y: 0, z: 0 }, max: { x: 200, y: 30, z: 200 } }]).length, 0);
  assert.equal(computeWindowPlacements([]).length, 0);
  assert.equal(computeWindowPlacements(null).length, 0);
});
check('determinístico e teto respeitado', () => {
  const boxes = Array.from({ length: 80 }, (_, i) => ({ name: `p${i}`,
    min: { x: i * 20, y: 50, z: 0 }, max: { x: i * 20 + 16, y: 68, z: 12 } }));
  const a = computeWindowPlacements(boxes, { maxTotal: 500 });
  const b = computeWindowPlacements(boxes, { maxTotal: 500 });
  assert.equal(a.length, 500);
  assert.deepEqual(a, b);
});
check('janela fora da parede e dentro da altura', () => {
  const p = computeWindowPlacements([{ name: 'mercado', min: { x: -5, y: 8, z: -5 }, max: { x: 5, y: 20, z: 5 } }]);
  for (const item of p) {
    assert.ok(item.y > 8 && item.y < 20);
    assert.ok(Math.abs(item.x) > 5 || Math.abs(item.z) > 5, JSON.stringify(item));
  }
});
check('hash estável em [0,1)', () => {
  assert.equal(hash01('abc'), hash01('abc'));
  assert.ok(hash01('abc') >= 0 && hash01('abc') < 1);
});
console.log(`${passed}/5`);
