// Teste do estado de pixelRatio (nucleo puro + contrato do main).
// Resize/troca de monitor reaplica a resolucao guardada sem
// sobrescrever qualidade manual nem a escala adaptativa aprendida.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPixelRatioState } from '../src/pixelRatioAtual.js';

let passou = 0;
const check = (nome, fn) => { fn(); passou += 1; console.log(`ok ${passou} - ${nome}`); };
const perto = (a, b) => Math.abs(a - b) < 1e-9;

check('automatica escala 1: teto do manifesto limita o DPR', () => {
  const s = createPixelRatioState({ tetoManifesto: 1.25 });
  assert.ok(perto(s.desejado(2), 1.25));
  assert.ok(perto(s.desejado(1), 1));
});

check('escala adaptativa guardada reaplica em DPR novo (troca de monitor)', () => {
  const s = createPixelRatioState({ tetoManifesto: 1.25 });
  s.aplicarAutomatica(0.7);
  assert.ok(perto(s.desejado(1), 0.7)); // monitor DPR 1
  assert.ok(perto(s.desejado(2), 0.875)); // monitor DPR 2: 1.25*0.7
  assert.ok(perto(s.desejado(1), 0.7)); // volta sem perder a escala
  assert.equal(s.snapshot().escalaAtual, 0.7);
  assert.equal(s.snapshot().modo, 'automatica');
});

check('manual nao e sobrescrita pelo resize/DPR', () => {
  const s = createPixelRatioState({ tetoManifesto: 1.25 });
  s.aplicarAutomatica(0.4);
  s.aplicarManual(0.75); // qualidade baixa
  assert.ok(perto(s.desejado(2), 0.75));
  assert.ok(perto(s.desejado(1), 0.75));
  assert.ok(perto(s.desejado(0.5), 0.5)); // DPR menor limita
  assert.equal(s.snapshot().modo, 'manual');
});

check('voltar p/ automatica mantem escala aprendida; manual alta = teto', () => {
  const s = createPixelRatioState({ tetoManifesto: 1.25 });
  s.aplicarAutomatica(0.55);
  s.aplicarManual(1.25);
  s.aplicarAutomatica(s.snapshot().escalaAtual);
  assert.ok(perto(s.desejado(2), 0.6875));
});

check('piso 0.35 na automatica e entradas invalidas nao quebram', () => {
  const s = createPixelRatioState({ tetoManifesto: 1.25 });
  s.aplicarAutomatica(0.4);
  assert.ok(perto(s.desejado(0.5), 0.35));
  assert.ok(perto(s.desejado(undefined), 0.4));
  s.aplicarAutomatica(NaN);
  assert.equal(s.snapshot().escalaAtual, 0.4);
  s.aplicarManual(0);
  assert.equal(s.snapshot().tetoManualAtual, 1.25);
});

check('contrato main: guarda estado, reaplica no resize e vigia DPR', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  for (const trecho of [
    "from './pixelRatioAtual.js'",
    'createPixelRatioState({tetoManifesto:manifest.settings.render.max_pixel_ratio})',
    'pixelRatioAtual.aplicarAutomatica(escala)',
    'pixelRatioAtual.aplicarManual(tetoPixel)',
    'renderer.setPixelRatio(pixelRatioAtual.desejado(devicePixelRatio))',
    'pixelRatioAtual:pixelRatioAtual.snapshot()',
    'verificarDpr();sincronizarAudio();',
  ]) assert.ok(main.includes(trecho), `main sem: ${trecho}`);
});

check('escala >1 e manual acima do manifesto nao furam o teto', () => {
  const s = createPixelRatioState({ tetoManifesto: 1.25 });
  s.aplicarAutomatica(10);
  assert.ok(perto(s.desejado(2), 1.25));
  const fraco = createPixelRatioState({ tetoManifesto: 0.75 });
  fraco.aplicarManual(1); // manual media nao passa do manifesto
  assert.ok(perto(fraco.desejado(2), 0.75));
});

check('piso 0.35 nao fura teto do manifesto nem DPR menor', () => {
  const fraco = createPixelRatioState({ tetoManifesto: 0.25 });
  fraco.aplicarAutomatica(0.7);
  assert.ok(perto(fraco.desejado(2), 0.25));
  assert.ok(perto(fraco.desejado(0.2), 0.2));
  const s = createPixelRatioState({ tetoManifesto: 1.25 });
  s.aplicarAutomatica(0.7);
  assert.ok(perto(s.desejado(0.2), 0.2)); // DPR limita, piso nao sobe
});

console.log(`\n${passou}/${passou} verdes`);
