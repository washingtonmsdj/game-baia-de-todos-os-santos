// Teste do menu de pausa/configurações com elemento falso, sem
// navegador: normalização, persistência, HTML honesto, alternar,
// bloqueio com ajuda aberta, ações e contrato main/index/css.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SETTINGS_KEY, defaultSettings, normalizeSettings, loadSettings,
  saveSettings, htmlPausa, createPauseMenu, parametrosCameraDeSettings,
} from '../src/pauseMenu.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };

function fakeEl() {
  const listeners = {};
  return {
    innerHTML: '', hidden: true, dataset: {},
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    emit(type, event) { for (const fn of listeners[type] ?? []) fn(event); },
    querySelector() { return null; },
  };
}
function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    map,
  };
}

check('padrões: automática, FPS do manifesto, FOV 68, sensibilidade 1', () => {
  assert.deepEqual(defaultSettings({ maxFps: 30 }),
    { qualidade: 'automatica', clima: 'dia', maxFps: 30, fov: 68, sensibilidade: 1, mudo: false, mostrarHud: true,
      bobCorrida: true, leanStrafe: true, shakeColisao: true, fovDinamico: true });
  assert.equal(defaultSettings({ maxFps: 999 }).maxFps, 30);
});

check('normalização limita faixas e recusa valor inventado', () => {
  const s = normalizeSettings({ qualidade: 'ultra', maxFps: 144, fov: 200, sensibilidade: 9, mudo: 'sim', mostrarHud: false, bobCorrida: false, shakeColisao: 'nao' });
  assert.deepEqual(s, { qualidade: 'automatica', clima: 'dia', maxFps: 30, fov: 90, sensibilidade: 2, mudo: false, mostrarHud: false,
    bobCorrida: false, leanStrafe: true, shakeColisao: true, fovDinamico: true });
  assert.equal(normalizeSettings({ fov: 10 }).fov, 60);
  assert.equal(normalizeSettings(null).fov, 68);
  assert.equal(normalizeSettings({ maxFps: 0 }).maxFps, 0);
  assert.equal(normalizeSettings({ clima: 'chuva' }).clima, 'chuva');
  assert.equal(normalizeSettings({ clima: 'nevasca' }).clima, 'dia');
  assert.ok(htmlPausa({ ...defaultSettings(), clima: 'nevoa' }).includes('data-setting="clima"'));
});

check('persistência: salva, recarrega e storage quebrado não derruba', () => {
  const storage = fakeStorage();
  assert.equal(saveSettings(storage, { ...defaultSettings(), fov: 75 }), true);
  assert.equal(loadSettings(storage).fov, 75);
  assert.ok(storage.map.has(SETTINGS_KEY));
  const quebrado = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  assert.equal(loadSettings(quebrado).fov, 68);
  assert.equal(saveSettings(quebrado, defaultSettings()), false);
  assert.equal(loadSettings(fakeStorage({ [SETTINGS_KEY]: '{lixo' })).fov, 68);
});

check('HTML: ações, controles com valores vigentes e áudio honesto', () => {
  const html = htmlPausa({ ...defaultSettings(), qualidade: 'baixa', maxFps: 60, fov: 75, mudo: true });
  for (const trecho of ['Pausado', 'Continuar · Esc', 'Reiniciar · R', 'Ajuda · H',
    'data-setting="qualidade"', 'data-setting="maxFps"', 'data-setting="fov"',
    'data-setting="sensibilidade"', 'data-setting="mudo"', 'data-setting="mostrarHud"',
    'data-setting="bobCorrida"', 'data-setting="leanStrafe"', 'data-setting="shakeColisao"', 'data-setting="fovDinamico"',
    'Restaurar padrões', 'role="dialog"']) assert.ok(html.includes(trecho), trecho);
  assert.ok(html.includes('value="baixa" selected'));
  assert.ok(html.includes('value="60" selected'));
  assert.ok(html.includes('75°'));
  assert.ok(html.includes('áudio desligado nesta sessão'));
  assert.ok(!htmlPausa(defaultSettings(), { audioLigado: true }).includes('áudio desligado nesta sessão'));
});

check('abrir/fechar avisa onToggle e snapshot declara estado', () => {
  const el = fakeEl(); const toggles = []; const aplicadas = [];
  const menu = createPauseMenu(el, {
    storage: fakeStorage(),
    onToggle: (open) => toggles.push(open),
    onSettings: (s) => aplicadas.push(s),
  });
  assert.equal(aplicadas.length, 1); // aplica o carregado já no boot
  assert.equal(menu.isOpen(), false);
  assert.equal(el.hidden, true);
  menu.open();
  assert.equal(el.hidden, false);
  assert.equal(el.dataset.open, 'true');
  menu.close();
  assert.deepEqual(toggles, [true, false]);
  assert.equal(menu.snapshot().open, false);
  assert.equal(menu.snapshot().persisted, true);
});

check('mudar configuração aplica, persiste e restaurar volta ao padrão', () => {
  const el = fakeEl(); const storage = fakeStorage(); const aplicadas = [];
  const menu = createPauseMenu(el, { storage, onSettings: (s) => aplicadas.push({ ...s }) });
  menu.open();
  el.emit('change', { target: { dataset: { setting: 'qualidade' }, type: 'select-one', value: 'media' } });
  el.emit('change', { target: { dataset: { setting: 'mudo' }, type: 'checkbox', checked: true } });
  el.emit('input', { target: { dataset: { setting: 'fov' }, type: 'range', value: '80' } });
  assert.equal(menu.settings().qualidade, 'media');
  assert.equal(menu.settings().mudo, true);
  assert.equal(menu.settings().fov, 80);
  assert.equal(loadSettings(storage).fov, 80);
  assert.equal(aplicadas.at(-1).fov, 80);
  el.emit('click', { target: { dataset: { pauseAction: 'padroes' } } });
  assert.deepEqual(menu.settings(), defaultSettings());
});

check('ações continuar/reiniciar/ajuda e clique no fundo fecham', () => {
  const el = fakeEl(); let reiniciou = 0; let ajudou = 0;
  const menu = createPauseMenu(el, {
    storage: fakeStorage(),
    onRestart: () => reiniciou++,
    onHelp: () => ajudou++,
  });
  menu.open();
  el.emit('click', { target: { dataset: { pauseAction: 'reiniciar' } } });
  assert.equal(reiniciou, 1);
  assert.equal(menu.isOpen(), false);
  menu.open();
  el.emit('click', { target: { dataset: { pauseAction: 'ajuda' } } });
  assert.equal(ajudou, 1);
  assert.equal(menu.isOpen(), false);
  menu.open();
  el.emit('click', { target: el });
  assert.equal(menu.isOpen(), false);
});

check('bloqueio (ajuda aberta) impede abrir pelo botão/API', () => {
  const el = fakeEl(); let bloqueado = true;
  const menu = createPauseMenu(el, { storage: fakeStorage(), isBlocked: () => bloqueado });
  assert.equal(menu.open(), false);
  assert.equal(menu.isOpen(), false);
  bloqueado = false;
  assert.equal(menu.open(), true);
});

check('contrato main/index/css: pausa ligada de verdade', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const help = readFileSync(new URL('../src/helpScreen.js', import.meta.url), 'utf8');
  for (const trecho of ['createPauseMenu', "querySelector('#pause-menu')", 'aplicarConfiguracoes',
    'renderer.setPixelRatio', 'controls.pointerSpeed', 'camera.fov=s.fov',
    'setAudioMuted', 'pauseOpen', 'pointerlockchange', 'pause:pauseMenu.snapshot()',
    'parametrosCameraDeSettings', 'cameraModos.setParametros', 'menu.ligarOpcoes',
    'maxFpsAtual>0']) assert.ok(main.includes(trecho), trecho);
  // Pausa registrada antes da ajuda: Esc com ajuda aberta não alterna a pausa.
  assert.ok(main.indexOf('createPauseMenu(document') < main.indexOf('createHelpScreen(document'));
  assert.ok(index.includes('id="pause-menu"'));
  assert.ok(index.includes('id="pause-btn"'));
  assert.ok(css.includes('#pause-menu'));
  assert.ok(help.includes('Esc ou P'));
});

check('movimento da câmera (rodada 5): settings viram parâmetros da lane 1', () => {
  assert.deepEqual(parametrosCameraDeSettings({ bobCorrida: false, shakeColisao: false }),
    { bobCorrida: false, dipPouso: false, leanStrafe: true, dipVeiculo: true,
      shakeColisao: false, fovKick: true, fovFreio: true });
  assert.deepEqual(parametrosCameraDeSettings({ leanStrafe: false, fovDinamico: false }),
    { bobCorrida: true, dipPouso: true, leanStrafe: false, dipVeiculo: false,
      shakeColisao: true, fovKick: false, fovFreio: false });
  // storage velho sem os campos novos: padrão ligado, sem quebrar
  const velho = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ qualidade: 'media', fov: 70 }) });
  assert.equal(loadSettings(velho).bobCorrida, true);
  assert.equal(loadSettings(velho).qualidade, 'media');
});

console.log(`\n${passed}/10 testes do menu de pausa verdes`);
