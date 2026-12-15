import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SECOES_AJUDA, MODOS_AJUDA, htmlAjuda, createHelpScreen } from '../src/helpScreen.js';

let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log(`ok ${passed} - ${name}`); };

function fakeEl() {
  const listeners = {};
  return {
    innerHTML: '', hidden: true, dataset: {}, attrs: {},
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    setAttribute(k, v) { this.attrs[k] = v; },
    fire(type, event) { for (const fn of listeners[type] ?? []) fn(event); },
  };
}

test('secoes cobrem objetivo, a pe, botoes, carro e agua', () => {
  const titulos = SECOES_AJUDA.map((s) => s.titulo).join(' | ');
  for (const esperado of ['Objetivo', 'A pé', 'Botões', 'Carro experimental', 'Água, nado e barco']) {
    assert.ok(titulos.includes(esperado), titulos);
  }
});

test('teclas reais do codigo estao na ajuda (sem inventar Shift direito)', () => {
  const html = htmlAjuda({});
  for (const tecla of ['W A S D', 'Shift esquerdo', 'Espaço', 'Setas', 'H', 'Esc', 'E', 'Q', 'F', 'freio de mão', 'leme']) {
    assert.ok(html.includes(tecla), tecla);
  }
  assert.ok(!html.includes('Shift direito'));
});

test('modos desligados sao declarados e terrain_review nao e aprovado', () => {
  const html = htmlAjuda({ terrainReview: true });
  assert.ok(html.includes('terrain_review'));
  assert.ok(html.includes('não aprovado'));
  assert.ok(html.includes('desligado — ligue pela URL'));
  for (const [, flag] of MODOS_AJUDA) assert.ok(html.includes(flag.replaceAll('&', '&amp;')), flag);
});

test('modos ligados aparecem como ligados nesta sessao', () => {
  const html = htmlAjuda({ traffic: true, vehicle: true, water: true, audio: true, npcCalcada: true, viagem: true });
  assert.ok(html.includes('ligado nesta sessão'));
  assert.ok(!html.includes('desligado — ligue pela URL'));
  assert.ok(html.includes('<strong>ligado</strong>'));
});

test('html escapa interpolacao e tem dialog acessivel com fechar', () => {
  const html = htmlAjuda({ traffic: '<script>' });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('role="dialog"'));
  assert.ok(html.includes('aria-modal="true"'));
  assert.ok(html.includes('data-help-close'));
});

test('createHelpScreen alterna, pausa via onToggle e snapshot declara estado', () => {
  const el = fakeEl(); const button = fakeEl(); const toggles = [];
  const help = createHelpScreen(el, { modes: { terrainReview: true }, button, onToggle: (o) => toggles.push(o) });
  assert.equal(help.isOpen(), false);
  assert.equal(el.hidden, true);
  assert.equal(el.dataset.open, 'false');
  help.open();
  assert.equal(el.hidden, false);
  assert.equal(button.attrs['aria-expanded'], 'true');
  assert.deepEqual(toggles, [true]);
  help.open(); // idempotente: nao redispara onToggle
  assert.deepEqual(toggles, [true]);
  assert.equal(help.snapshot().open, true);
  assert.equal(help.snapshot().modes.terrainReview, true);
  help.close();
  assert.equal(el.hidden, true);
  assert.deepEqual(toggles, [true, false]);
});

test('clique no fundo e no fechar fecha; clique no cartao nao fecha; botao alterna', () => {
  const el = fakeEl(); const button = fakeEl();
  const help = createHelpScreen(el, { button });
  button.fire('click', {});
  assert.equal(help.isOpen(), true);
  el.fire('click', { target: { dataset: {} } }); // cartao
  assert.equal(help.isOpen(), true);
  el.fire('click', { target: { dataset: { helpClose: '' } } });
  assert.equal(help.isOpen(), false);
  help.open();
  el.fire('click', { target: el }); // fundo
  assert.equal(help.isOpen(), false);
});

test('setModes atualiza badges sem fechar a tela', () => {
  const el = fakeEl();
  const help = createHelpScreen(el, { modes: {} });
  help.open();
  help.setModes({ vehicle: true });
  assert.equal(help.isOpen(), true);
  assert.ok(el.innerHTML.includes('data-modo="vehicle" data-ligado="true"'));
});

test('contrato main/index/css: H nao abre mais o details e ajuda pausa o jogo', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.ok(main.includes("from './helpScreen.js'"));
  assert.ok(main.includes("createHelpScreen(document.querySelector('#help-screen')"));
  assert.ok(main.includes('help:help.snapshot()'));
  assert.ok(main.includes('if(paused||menuAberto||helpOpen||pauseOpen||contextLost)return;'));
  assert.ok(main.includes('if(menuAberto||helpOpen||pauseOpen)return;'));
  assert.ok(!main.includes("querySelector('#details').open"));
  assert.ok(index.includes('id="help-screen"'));
  assert.ok(index.includes('id="help-btn"'));
  assert.ok(index.includes('id="details"')); // stats seguem no details
  assert.ok(css.includes('#help-screen'));
  assert.ok(css.includes('.help-card'));
});

console.log(`\n${passed}/9 testes verdes`);
