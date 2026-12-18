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

check('opcoes null/hostis e coerção nao derrubam nem inventam escala', () => {
  assert.equal(createPixelRatioState(null).snapshot().tetoManifesto, 1);
  const hostil = createPixelRatioState({ get tetoManifesto() { throw new Error('boom'); } });
  assert.equal(hostil.snapshot().tetoManifesto, 1);
  // Só número de verdade: texto/booleano valem ausente/padrão.
  assert.equal(createPixelRatioState({ tetoManifesto: '0.7' }).snapshot().tetoManifesto, 1);
  const s = createPixelRatioState({ tetoManifesto: 1.25 });
  s.aplicarAutomatica(0.7);
  assert.ok(perto(s.desejado(Symbol('dpr')), 0.7)); // DPR ilegível = 1
  assert.ok(perto(s.desejado('0.5'), 0.7));
  s.aplicarAutomatica('0.5');
  assert.equal(s.snapshot().escalaAtual, 0.7);
  s.aplicarManual(Symbol('teto'));
  assert.equal(s.snapshot().tetoManualAtual, 1.25);
});

check('teto do manifesto absurdo nao anula o teto declarado', () => {
  // max_pixel_ratio 9999/1e308 passava no finito positivo: manual
  // alta (= teto do manifesto) renderizava no DPR cheio e
  // desejado(DPR absurdo) devolvia 1e308 p/ o setPixelRatio.
  for (const absurdo of [9999, 1e308, 4.5]) {
    const s = createPixelRatioState({ tetoManifesto: absurdo });
    assert.equal(s.snapshot().tetoManifesto, 1);
    assert.ok(perto(s.desejado(2), 1));
    s.aplicarManual(absurdo);
    assert.ok(perto(s.desejado(1e308), 1));
  }
  // Teto generoso de verdade segue valendo exato.
  const retina = createPixelRatioState({ tetoManifesto: 4 });
  assert.equal(retina.snapshot().tetoManifesto, 4);
  assert.ok(perto(retina.desejado(3), 3));
});

check('pixelRatio minusculo nao apaga o canvas (piso simetrico ao teto)', () => {
  // max_pixel_ratio/DPR/manual de 1e-308 passava no "finito
  // positivo" e desejado() devolvia 1e-308 p/ o setPixelRatio.
  for (const minusculo of [1e-308, 1e-9, 0.001, 0.09]) {
    const s = createPixelRatioState({ tetoManifesto: minusculo });
    assert.equal(s.snapshot().tetoManifesto, 1);
    assert.ok(perto(s.desejado(2), 1));
    const dpr = createPixelRatioState({ tetoManifesto: 1.25 });
    assert.ok(perto(dpr.desejado(minusculo), 1)); // DPR ilegível = 1
    dpr.aplicarManual(minusculo);
    assert.equal(dpr.snapshot().tetoManualAtual, 1.25);
    assert.ok(perto(dpr.desejado(2), 1.25));
    dpr.aplicarAutomatica(minusculo);
    assert.equal(dpr.snapshot().escalaAtual, 1);
  }
  // Piso generoso de verdade segue valendo exato em qualquer tier.
  const fraco = createPixelRatioState({ tetoManifesto: 0.1 });
  assert.equal(fraco.snapshot().tetoManifesto, 0.1);
  assert.ok(perto(fraco.desejado(2), 0.1));
  const s = createPixelRatioState({ tetoManifesto: 1.25 });
  assert.ok(perto(s.desejado(0.2), 0.2)); // DPR de zoom baixo limita
  s.aplicarManual(0.1);
  assert.ok(perto(s.desejado(2), 0.1));
});

console.log(`\n${passou}/${passou} verdes`);
