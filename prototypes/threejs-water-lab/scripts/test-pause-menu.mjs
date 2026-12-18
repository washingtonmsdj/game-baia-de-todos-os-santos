// Teste do menu de pausa/configurações com elemento falso, sem
// navegador: normalização, persistência, HTML honesto, alternar,
// bloqueio com ajuda aberta, ações e contrato main/index/css.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SETTINGS_KEY, defaultSettings, normalizeSettings, loadSettings,
  saveSettings, htmlPausa, createPauseMenu, parametrosCameraDeSettings, formatarSensibilidade,
  travaClimaVidaDaUrl, QUALIDADES, LIMITES_FPS,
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
      bobCorrida: true, leanStrafe: true, shakeColisao: true, fovDinamico: true, mira: true, trocaOmbro: true, avatarSegueCameraParado: false });
  assert.equal(defaultSettings({ maxFps: 999 }).maxFps, 30);
  // Vocabulario congelado: mutar a lista aceitava inventado.
  assert.ok(Object.isFrozen(QUALIDADES) && Object.isFrozen(LIMITES_FPS));
  assert.throws(() => QUALIDADES.push('ultra'), TypeError);
  assert.throws(() => LIMITES_FPS.push(999), TypeError);
  assert.equal(normalizeSettings({ qualidade: 'ultra' }).qualidade, 'automatica');
});

check('normalização limita faixas e recusa valor inventado', () => {
  const s = normalizeSettings({ qualidade: 'ultra', maxFps: 144, fov: 200, sensibilidade: 9, mudo: 'sim', mostrarHud: false, bobCorrida: false, shakeColisao: 'nao' });
  assert.deepEqual(s, { qualidade: 'automatica', clima: 'dia', maxFps: 30, fov: 90, sensibilidade: 2, mudo: false, mostrarHud: false,
    bobCorrida: false, leanStrafe: true, shakeColisao: true, fovDinamico: true, mira: true, trocaOmbro: true, avatarSegueCameraParado: false });
  assert.equal(normalizeSettings({ fov: 10 }).fov, 60);
  assert.equal(normalizeSettings(null).fov, 68);
  assert.equal(normalizeSettings({ maxFps: 0 }).maxFps, 0);
  assert.equal(normalizeSettings({ clima: 'chuva' }).clima, 'chuva');
  assert.equal(normalizeSettings({ clima: 'nevasca' }).clima, 'dia');
  assert.ok(htmlPausa({ ...defaultSettings(), clima: 'nevoa' }).includes('data-setting="clima"'));
  // Getter mutante nao vaza da regua: qualidade/clima/maxFps eram
  // lidos na validacao e de novo no retorno — valido na primeira
  // leitura e inventado na segunda saia cru no schema. Campo
  // ilegivel (getter que lanca) vale a base, sem apagar os demais.
  const mutante = {};
  let leituras = 0;
  for (const [chave, valido, inventado] of [
    ['qualidade', 'baixa', 'ultra'], ['clima', 'chuva', 'lixo'], ['maxFps', 60, 999],
  ]) {
    let primeira = true;
    Object.defineProperty(mutante, chave, {
      get() { leituras++; const v = primeira ? valido : inventado; primeira = false; return v; },
    });
  }
  Object.defineProperty(mutante, 'fov', { get() { throw new Error('getter'); } });
  mutante.mudo = true;
  const normalizado = normalizeSettings(mutante);
  assert.equal(normalizado.qualidade, 'baixa');
  assert.equal(normalizado.clima, 'chuva');
  assert.equal(normalizado.maxFps, 60);
  assert.equal(normalizado.fov, 68, 'getter que lanca vale a base');
  assert.equal(normalizado.mudo, true, 'demais campos nao apagam');
  assert.equal(leituras, 3, 'cada campo validado e lido uma vez so');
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
  // Chave duplicada nao lava qualidade (parser estrito SSOT):
  // settings corrompidas caem no padrao inteiro declarado.
  const dupSettings = loadSettings(fakeStorage({
    [SETTINGS_KEY]: '{"qualidade":"baixa","qualidade":"alta","mudo":true}' }));
  assert.equal(dupSettings.qualidade, 'automatica', 'duplicada nao vence');
  assert.equal(dupSettings.mudo, false, 'base corrompida nao preserva campo');
  // Texto gigante na chave (campo desconhecido perpetuado) nao e
  // parseado inteiro a cada boot: acima do teto do storage vale
  // o padrao declarado, e a primeira mudanca grava a forma limpa.
  const gigante = fakeStorage({ [SETTINGS_KEY]: JSON.stringify(
    { qualidade: 'alta', fov: 80, lixo: 'x'.repeat(300000) }) });
  assert.equal(loadSettings(gigante).qualidade, 'automatica',
    'settings gigante nao congela o boot nem vale como preferencia');
  const pausaGigante = createPauseMenu(fakeEl(), { storage: gigante });
  pausaGigante.setSettings({ fov: 80 });
  assert.equal(pausaGigante.snapshot().persisted, true);
  assert.ok(gigante.map.get(SETTINGS_KEY).length < 1000,
    'escrita limpa a chave gigante sem parsear o lixo');
  pausaGigante.dispose();
  // Somente-leitura (autostart C4): sem setItem, false honesto e
  // snapshot nao nasce prometendo persistencia; aplica em memoria.
  const leitura = { getItem: () => null };
  assert.equal(saveSettings(leitura, defaultSettings()), false, 'somente-leitura nao finge salvar');
  assert.equal(saveSettings(null, defaultSettings()), false);
  const pausaLeitura = createPauseMenu(fakeEl(), { storage: leitura });
  assert.equal(pausaLeitura.snapshot().persisted, false);
  pausaLeitura.setSettings({ fov: 75 });
  assert.equal(pausaLeitura.settings().fov, 75, 'aplica em memoria');
  assert.equal(pausaLeitura.snapshot().persisted, false);
  // setItem presente mas nao-funcao ('false' truthy): o snapshot
  // nascia persisted=true e o rodape prometia salvar num storage
  // que nunca grava; so a primeira mudanca desmentia.
  const naoFuncao = { getItem: () => null, setItem: 'false' };
  assert.equal(saveSettings(naoFuncao, defaultSettings()), false);
  const elNaoFuncao = fakeEl();
  const pausaNaoFuncao = createPauseMenu(elNaoFuncao, { storage: naoFuncao });
  assert.equal(pausaNaoFuncao.snapshot().persisted, false);
  pausaNaoFuncao.open();
  assert.ok(elNaoFuncao.innerHTML.includes('não ficam salvas'),
    'setItem nao-funcao declara no rodape desde a abertura');
  pausaNaoFuncao.dispose();
  // Acesso a setItem que lanca (getter): a leitura da regua
  // derrubava a criacao da pausa em vez de declarar nao-persistido.
  const getterQueLanca = { getItem: () => null };
  Object.defineProperty(getterQueLanca, 'setItem', {
    get() { throw new Error('getter'); },
  });
  assert.equal(saveSettings(getterQueLanca, defaultSettings()), false);
  // setItem que engole sem lancar: releitura nao prova, false
  // declarado (rodape nao promete salvo o que nao esta no disco).
  assert.equal(saveSettings({ getItem: () => null, setItem: () => {} },
    defaultSettings()), false, 'setItem que engole nao declara salvo');
  const elGetter = fakeEl();
  const pausaGetter = createPauseMenu(elGetter, { storage: getterQueLanca });
  assert.equal(pausaGetter.snapshot().persisted, false);
  pausaGetter.open();
  assert.ok(elGetter.innerHTML.includes('não ficam salvas'),
    'getter de setItem que lanca declara no rodape desde a abertura');
  pausaGetter.setSettings({ fov: 75 });
  assert.equal(pausaGetter.settings().fov, 75, 'aplica em memoria sem storage gravavel');
  pausaGetter.dispose();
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

check('rodapé não promete salvar sem persistência (somente-leitura/quebrado)', () => {
  // Somente-leitura (autostart) e setItem que lanca: persisted=false
  // no snapshot, mas o rodape dizia "ficam salvas neste navegador".
  assert.ok(htmlPausa(defaultSettings()).includes('ficam salvas neste navegador'));
  assert.ok(!htmlPausa(defaultSettings()).includes('não ficam salvas'));
  assert.ok(htmlPausa(defaultSettings(), { persistidas: false })
    .includes('valem na hora nesta sessão, mas não ficam salvas'));
  const elLeitura = fakeEl();
  const pausaLeitura = createPauseMenu(elLeitura, { storage: { getItem: () => null } });
  pausaLeitura.open();
  assert.ok(elLeitura.innerHTML.includes('não ficam salvas'), 'somente-leitura declara no rodapé');
  const elQuebrado = fakeEl();
  const pausaQuebrada = createPauseMenu(elQuebrado, {
    storage: { getItem: () => null, setItem() { throw new Error('cheio'); } },
  });
  pausaQuebrada.open();
  pausaQuebrada.setSettings({ fov: 80 });
  assert.equal(pausaQuebrada.snapshot().persisted, false);
  assert.ok(elQuebrado.innerHTML.includes('não ficam salvas'), 'save que falhou declara no rodapé');
  // Range nao re-renderiza (arrastar): o rodape acompanha no input.
  const rodape = { textContent: '' };
  const elRange = fakeEl();
  elRange.querySelector = (sel) => (sel.includes('rodape') ? rodape : null);
  const pausaRange = createPauseMenu(elRange, {
    storage: { getItem: () => null, setItem() { throw new Error('cheio'); } },
  });
  pausaRange.open();
  elRange.emit('input', { target: { dataset: { setting: 'fov' }, type: 'range', value: '80' } });
  assert.ok(rodape.textContent.includes('não ficam salvas'), 'input de range atualiza o rodapé');
  // Voltar ao valor ja salvo nao reescreve: com o storage cheio,
  // reescrever o identico falhava e o rodape declarava nao salvo
  // com o valor no disco (mesma regua do menu inicial/camera).
  const disco = JSON.stringify({ qualidade: 'baixa' });
  let escritas = 0;
  const pausaVolta = createPauseMenu(fakeEl(), {
    storage: { getItem: () => disco,
      setItem() { escritas++; throw new Error('cheio'); } },
  });
  pausaVolta.setSettings({ qualidade: 'media' });
  assert.equal(pausaVolta.snapshot().persisted, false,
    'valor diferente com storage cheio segue declarando a falha');
  pausaVolta.setSettings({ qualidade: 'baixa' });
  assert.equal(pausaVolta.snapshot().persisted, true,
    'valor ja no disco vale salvo sem reescrever');
  assert.equal(escritas, 1, 'so a escrita divergente foi tentada');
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

check('arrastar do cartao e soltar fora nao fecha; gesto inteiro no fundo fecha', () => {
  // O click do navegador cai no ancestral comum de pressionar/
  // soltar: arrastar selecao/scrollbar/slider do cartao e soltar
  // fora gerava click no fundo e fechava a pausa no meio do ajuste.
  const el = fakeEl();
  const menu = createPauseMenu(el, { storage: fakeStorage() });
  const cartao = { dataset: {} };
  menu.open();
  el.emit('pointerdown', { target: cartao, button: 0 });
  el.emit('pointerup', { target: el, button: 0 });
  el.emit('click', { target: el, button: 0 });
  assert.equal(menu.isOpen(), true, 'arrastar p/ fora mantem aberta');
  el.emit('pointerdown', { target: el, button: 0 });
  el.emit('pointerup', { target: cartao, button: 0 });
  el.emit('click', { target: el, button: 0 });
  assert.equal(menu.isOpen(), true, 'soltar no cartao mantem aberta');
  el.emit('pointerdown', { target: el, button: 0 });
  el.emit('pointerup', { target: el, button: 0 });
  el.emit('click', { target: el, button: 0 });
  assert.equal(menu.isOpen(), false, 'gesto inteiro no fundo fecha');
  menu.open();
  el.emit('click', { target: el }); // sintetico, sem gesto: fecha
  assert.equal(menu.isOpen(), false);
  menu.open();
  menu.dispose();
  el.emit('pointerdown', { target: el, button: 0 });
  el.emit('pointerup', { target: el, button: 0 });
  el.emit('click', { target: el, button: 0 });
  assert.equal(menu.isOpen(), true, 'dispose terminal p/ gesto enfileirado');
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
    'isBlocked:()=>menuAberto||helpOpen', 'isBlocked:()=>menuAberto',
    'maxFpsAtual>0']) assert.ok(main.includes(trecho), trecho);
  // Pausa registrada antes da ajuda: Esc com ajuda aberta não alterna a pausa.
  assert.ok(main.indexOf('createPauseMenu(document') < main.indexOf('createHelpScreen(document'));
  // HMR descarta a pausa junto de ajuda/menu/boot: sem dispose, recriar no
  // mesmo elemento duplica listeners (1 clique em Reiniciar dispara 2x).
  assert.ok(main.includes(
    'helpScreen.dispose();menu.dispose();boot.dispose();pauseMenu.dispose();'),
    'cadeia de dispose do HMR sem pauseMenu.dispose()');
  assert.ok(index.includes('id="pause-menu"'));
  assert.ok(index.includes('id="pause-btn"'));
  assert.ok(css.includes('#pause-menu'));
  assert.ok(help.includes('Esc ou P'));
});

check('movimento da câmera (rodada 5): settings viram parâmetros da lane 1', () => {
  assert.deepEqual(parametrosCameraDeSettings({ bobCorrida: false, shakeColisao: false }),
    { bobCorrida: false, dipPouso: false, leanStrafe: true, dipVeiculo: true,
      shakeColisao: false, fovKick: true, fovFreio: true, miraAtiva: true, trocaOmbroAtiva: true, avatarSegueCameraParado: false });
  assert.deepEqual(parametrosCameraDeSettings({ leanStrafe: false, fovDinamico: false }),
    { bobCorrida: true, dipPouso: true, leanStrafe: false, dipVeiculo: false,
      shakeColisao: true, fovKick: false, fovFreio: false, miraAtiva: true, trocaOmbroAtiva: true, avatarSegueCameraParado: false });
  // storage velho sem os campos novos: padrão ligado, sem quebrar
  const velho = fakeStorage({ [SETTINGS_KEY]: JSON.stringify({ qualidade: 'media', fov: 70 }) });
  assert.equal(loadSettings(velho).bobCorrida, true);
  assert.equal(loadSettings(velho).qualidade, 'media');
});


check('numerico corrompido nao vira zero: null/bool/string vazia caem no padrao', () => {
  // Number(null)===0: maxFps null virava 'sem limite', fov null o piso.
  assert.equal(normalizeSettings({ maxFps: null }).maxFps, 30);
  assert.equal(normalizeSettings({ maxFps: '' }).maxFps, 30);
  assert.equal(normalizeSettings({ maxFps: false }).maxFps, 30);
  assert.equal(normalizeSettings({ fov: null }).fov, 68);
  assert.equal(normalizeSettings({ sensibilidade: null }).sensibilidade, 1);
  assert.equal(normalizeSettings({ maxFps: '60' }).maxFps, 60, 'string do DOM continua valendo');
  assert.equal(normalizeSettings({ fov: '80' }).fov, 80);
  // Default invalido nao vaza; default valido do manifesto preserva.
  assert.equal(normalizeSettings({}, { ...defaultSettings(), qualidade: 'ultra' }).qualidade, 'automatica');
  assert.equal(normalizeSettings({}, defaultSettings({ maxFps: 60 })).maxFps, 60);
  // saveSettings persiste so a forma normalizada.
  const storage = fakeStorage();
  saveSettings(storage, { qualidade: 'ultra', maxFps: null, fov: 999 });
  assert.deepEqual(JSON.parse(storage.map.get(SETTINGS_KEY)), normalizeSettings({ fov: 999 }));
});

check('dispose desarma listeners e foco sobrevive ao render', () => {
  const el = fakeEl();
  const removidos = [];
  el.removeEventListener = (type) => removidos.push(type);
  const focou = [];
  el.ownerDocument = { activeElement: { dataset: { setting: 'mudo' } } };
  el.contains = () => true;
  el.querySelector = (sel) => ({ focus(opcoes) { focou.push([sel, opcoes]); } });
  const storage = fakeStorage();
  let reinicios = 0;
  const menu = createPauseMenu(el, { storage, onRestart: () => reinicios++ });
  menu.open();
  // Render devolve o foco ao controle equivalente e, ao abrir o
  // modal, o foco inicial vai p/ Continuar (dialogoFoco.js). Sem
  // preventScroll: o render recria o cartao rolavel (scrollTop a 0)
  // e foco devolvido a controle do fim sem rolar fica invisivel.
  assert.deepEqual(focou, [['[data-setting="mudo"]', undefined],
    ['[data-pause-action="continuar"]', undefined]]);
  menu.dispose();
  menu.dispose(); // idempotente
  assert.deepEqual(removidos.sort(),
    ['change', 'click', 'click', 'input', 'pointercancel', 'pointerdown', 'pointerup']);
  assert.equal(menu.snapshot().disposed, true);
  menu.open();
  assert.equal(menu.isOpen(), true, 'dispose nao fecha nem reabre: estado congelado');
  menu.close();
  assert.equal(menu.isOpen(), true, 'instancia descartada nao alterna mais');
  // Handler enfileirado antes do dispose (emit do fake ignora o
  // removeEventListener): nao reinicia nem salva settings.
  el.emit('click', { target: { dataset: { pauseAction: 'reiniciar' } } });
  el.emit('input', { target: { dataset: { setting: 'fov' }, value: '90' } });
  assert.equal(reinicios, 0, 'clique pos-dispose nao reinicia');
  assert.equal(menu.settings().fov, 68, 'input pos-dispose nao muda settings');
  assert.equal(storage.map.has(SETTINGS_KEY), false, 'input pos-dispose nao persiste');
});

check('ajuda por cima: pausa embaixo nao prende o Tab nem rouba o foco', () => {
  // H com a pausa aberta empilha a ajuda sobre ela (isBlocked). O
  // keydown da pausa roda antes do da ajuda: prender o Tab aqui
  // focava Continuar atras do overlay e o Tab nunca circulava na
  // ajuda. Bloqueada, a pausa nao consome tecla nenhuma.
  const focados = [];
  const mk = (nome) => ({ nome, focus() { focados.push(nome); }, getAttribute: () => null });
  const continuar = mk('continuar-pausa');
  const fecharAjuda = mk('fechar-ajuda');
  const el = fakeEl();
  el.ownerDocument = { activeElement: fecharAjuda };
  el.contains = () => false;
  el.querySelector = (sel) => (sel.includes('continuar') ? continuar : null);
  el.querySelectorAll = () => [continuar];
  let bloqueado = false;
  let tecla = null;
  const addOriginal = globalThis.addEventListener;
  const removeOriginal = globalThis.removeEventListener;
  globalThis.addEventListener = (tipo, fn) => { if (tipo === 'keydown') tecla = fn; };
  globalThis.removeEventListener = () => {};
  try {
    const menu = createPauseMenu(el, { storage: fakeStorage(), isBlocked: () => bloqueado });
    menu.open();
    focados.length = 0;
    bloqueado = true; // ajuda aberta por cima
    let preveniu = false;
    tecla({ code: 'Tab', key: 'Tab', target: fecharAjuda, preventDefault: () => { preveniu = true; } });
    assert.equal(preveniu, false, 'Tab bloqueado nao e consumido pela pausa');
    assert.deepEqual(focados, [], 'foco nao vai p/ controle atras da ajuda');
    // Sem bloqueio, o trap da pausa segue valendo.
    bloqueado = false;
    tecla({ code: 'Tab', key: 'Tab', target: fecharAjuda, preventDefault: () => { preveniu = true; } });
    assert.equal(preveniu, true, 'Tab sem bloqueio continua preso na pausa');
    assert.deepEqual(focados, ['continuar-pausa']);
    menu.dispose();
  } finally {
    globalThis.addEventListener = addOriginal;
    globalThis.removeEventListener = removeOriginal;
  }
});

check('trava de clima/vida deriva da URL sem fiacao explicita (#5)', () => {
  // Search nao-string nao e URL: registro/pares inventavam trava
  // de clima e vida desligada sem ?clima=/?vida=0 declarados.
  assert.deepEqual(travaClimaVidaDaUrl({ clima: 'chuva', vida: '0' }),
    { climaTravado: null, vidaLigada: true });
  assert.deepEqual(travaClimaVidaDaUrl([['clima', 'chuva']]),
    { climaTravado: null, vidaLigada: true });
  // Quem cria sem passar climaTravado/vidaLigada (main) numa sessao
  // ?clima=chuva&vida=0: seletor desabilitado, nota declarada e
  // trocar o clima nao sobrescreve a preferencia salva sem efeito.
  const el = fakeEl(); const storage = fakeStorage();
  const menu = createPauseMenu(el, { storage, search: '?clima=chuva&vida=0' });
  assert.equal(menu.snapshot().climaTravado, 'chuva');
  assert.equal(menu.snapshot().vidaLigada, false);
  assert.match(el.innerHTML, /data-setting="clima"[^>]*disabled/);
  assert.match(el.innerHTML, /sem vida visual nesta sessão/);
  menu.setSettings({ clima: 'nevoa' });
  assert.equal(storage.map.has(SETTINGS_KEY), false,
    'clima travado nao salva divergencia nem congela o padrao no disco');
  assert.equal(loadSettings(storage).clima, 'dia', 'ausente segue o padrao de quem le');
  menu.dispose();
  // Sem trava na URL e com trava explicita invalida: seletor livre.
  const livre = createPauseMenu(fakeEl(), { storage: fakeStorage(), search: '?ruas=1' });
  assert.equal(livre.snapshot().climaTravado, null);
  assert.equal(livre.snapshot().vidaLigada, true);
  livre.dispose();
  const invalida = createPauseMenu(fakeEl(),
    { storage: fakeStorage(), search: '?clima=chuva', climaTravado: 'nevasca' });
  assert.equal(invalida.snapshot().climaTravado, null, 'trava explicita fora do vocabulario nao trava');
  invalida.dispose();
  // Restaurar padrões sob trava (?clima=dia do canônico): o clique
  // explícito apaga a preferência salva — antes a guarda do clima
  // travado mantinha 'chuva' no disco e ela voltava na próxima
  // sessão sem trava, contra o botão. Trocar continua bloqueado e
  // o seletor segue desabilitado no clima da URL.
  const elReset = fakeEl();
  const storageReset = fakeStorage({
    [SETTINGS_KEY]: JSON.stringify({ clima: 'chuva', fov: 90 }),
  });
  const reset = createPauseMenu(elReset, { storage: storageReset, search: '?clima=dia' });
  reset.setSettings({ clima: 'nevoa' });
  assert.equal(reset.settings().clima, 'chuva', 'trocar sob trava nao salva divergencia');
  reset.resetSettings();
  assert.equal(reset.settings().clima, 'dia', 'reset restaura o clima padrao salvo');
  assert.equal(reset.settings().fov, 68);
  assert.equal(JSON.parse(storageReset.map.get(SETTINGS_KEY)).clima, 'dia',
    'reset persiste o padrao, nao o clima antigo');
  assert.match(elReset.innerHTML, /data-setting="clima"[^>]*disabled/,
    'sessao segue travada no clima da URL');
  reset.dispose();
});

check('setSettings parcial nao congela default de campo nao mexido', () => {
  // O aviso imediato do ligarOpcoes do menu inicial (subset dele,
  // sem mudanca) gravava o schema inteiro via pausa: maxFps do
  // manifesto e os demais defaults viravam "preferencia salva" ja
  // no boot, e manifesto novo depois era ignorado p/ sempre —
  // contra a regra do menu de nao congelar campo da pausa.
  const storage = fakeStorage();
  const menu = createPauseMenu(fakeEl(), {
    storage, defaults: defaultSettings({ maxFps: 60 }),
  });
  menu.setSettings({ qualidade: 'automatica', clima: 'dia', fov: 68,
    bobCorrida: true, leanStrafe: true, shakeColisao: true,
    fovDinamico: true, mira: true, trocaOmbro: true,
    avatarSegueCameraParado: false });
  assert.equal(storage.map.has(SETTINGS_KEY), false,
    'aviso sem mudanca nao escreve no disco');
  menu.setSettings({ qualidade: 'baixa' });
  assert.deepEqual(JSON.parse(storage.map.get(SETTINGS_KEY)),
    { qualidade: 'baixa' }, 'so o campo alterado entra no disco');
  menu.setSettings({ sensibilidade: 1.5 });
  assert.deepEqual(JSON.parse(storage.map.get(SETTINGS_KEY)),
    { qualidade: 'baixa', sensibilidade: 1.5 },
    'campo ja salvo sobrevive, default ausente continua ausente');
  assert.equal(loadSettings(storage, defaultSettings({ maxFps: 30 })).maxFps, 30,
    'default novo do manifesto vale p/ campo nunca mexido');
  menu.dispose();
  // Campo ja salvo antes da criacao tambem sobrevive a mexida alheia.
  const storageSalvo = fakeStorage({
    [SETTINGS_KEY]: JSON.stringify({ maxFps: 60, clima: 'chuva' }),
  });
  const menuSalvo = createPauseMenu(fakeEl(), { storage: storageSalvo });
  menuSalvo.setSettings({ fov: 80 });
  assert.deepEqual(JSON.parse(storageSalvo.map.get(SETTINGS_KEY)),
    { clima: 'chuva', maxFps: 60, fov: 80 });
  menuSalvo.dispose();
  // Outra aba gravando depois da criacao nao e apagada nem
  // revertida pela mexida daqui: campo novo la sumia do disco e
  // campo ja salvo nas duas voltava ao valor velho desta aba.
  const storageAbas = fakeStorage();
  const abaA = createPauseMenu(fakeEl(), { storage: storageAbas });
  const abaB = createPauseMenu(fakeEl(), { storage: storageAbas });
  abaA.setSettings({ mudo: true });
  abaB.setSettings({ fov: 80 });
  assert.deepEqual(JSON.parse(storageAbas.map.get(SETTINGS_KEY)),
    { fov: 80, mudo: true }, 'campo da outra aba sobrevive a mexida daqui');
  assert.equal(abaB.settings().mudo, true,
    'vigente adota o campo preservado do disco');
  abaA.setSettings({ qualidade: 'alta', mudo: false });
  abaB.setSettings({ sensibilidade: 1.5 });
  assert.deepEqual(JSON.parse(storageAbas.map.get(SETTINGS_KEY)),
    { qualidade: 'alta', fov: 80, sensibilidade: 1.5, mudo: false },
    'campo ja salvo nao reverte ao valor velho desta aba');
  assert.equal(abaB.settings().qualidade, 'alta');
  abaA.dispose(); abaB.dispose();
});

check('sensibilidade invalida nao vira NaN no rotulo', () => {
  assert.equal(formatarSensibilidade(Number.NaN), '1,0×');
  assert.equal(formatarSensibilidade(99), '2,0×');
  assert.equal(formatarSensibilidade(1), '1,0×');
  // Number(null/' '/false/[]) e 0 finito: caia no piso 0,3x em vez
  // do padrao — ausente/corrompido nao e sensibilidade minima.
  for (const invalida of [null, '', ' ', false, [], {}]) {
    assert.equal(formatarSensibilidade(invalida), '1,0×', String(invalida));
  }
  assert.equal(formatarSensibilidade('0.5'), '0,5×', 'string numerica do DOM segue valendo');
});

check('flags da pausa so booleanas: truthy coagido nao promete nem esconde aviso', () => {
  // persistidas:'false' prometia "ficam salvas" no rodape e
  // audioLigado/vidaLigada:'false' escondiam os avisos de sessao.
  const html = htmlPausa(defaultSettings(),
    { persistidas: 'false', audioLigado: 'false', vidaLigada: 'false' });
  assert.ok(html.includes('não ficam salvas'), 'persistidas coagida nao promete salvar');
  assert.ok(html.includes('áudio desligado nesta sessão'), 'audio coagido declara desligado');
  assert.ok(html.includes('sem vida visual nesta sessão'), 'vida coagida declara desligada');
  const el = fakeEl();
  const menu = createPauseMenu(el,
    { storage: fakeStorage(), audioLigado: 'false', vidaLigada: 'false' });
  assert.equal(menu.snapshot().vidaLigada, false, 'snapshot nao liga vida por coercao');
  menu.open();
  assert.ok(el.innerHTML.includes('áudio desligado nesta sessão'));
  assert.ok(el.innerHTML.includes('sem vida visual nesta sessão'));
  menu.dispose();
  // Booleanos de verdade e padroes omitidos inalterados.
  assert.ok(htmlPausa(defaultSettings()).includes('ficam salvas neste navegador'));
  assert.ok(!htmlPausa(defaultSettings(), { audioLigado: true, vidaLigada: true })
    .includes('áudio desligado nesta sessão'));
});

check('onSettings que lanca na criacao nao deixa menu zumbi', () => {
  // Aplicar o storage no boot pode lancar (subsistema nao pronto):
  // com os listeners ja ligados, Esc abria uma pausa cuja instancia
  // nunca nasceu (sem api p/ dispose) sobre a tela de erro.
  const el = fakeEl();
  const teclas = [];
  const addOriginal = globalThis.addEventListener;
  const removeOriginal = globalThis.removeEventListener;
  globalThis.addEventListener = (tipo, fn) => { if (tipo === 'keydown') teclas.push(fn); };
  globalThis.removeEventListener = () => {};
  try {
    let toggles = 0;
    assert.throws(() => createPauseMenu(el, {
      storage: fakeStorage(),
      onSettings: () => { throw new Error('aplicar quebrou'); },
      onToggle: () => { toggles++; },
    }), /aplicar quebrou/);
    assert.equal(teclas.length, 0, 'nenhum keydown global registrado');
    el.emit('click', { target: el });
    assert.equal(el.hidden, true, 'clique nao abre menu que nao nasceu');
    assert.equal(toggles, 0);
    // Mudanca com onSettings lancando: DOM ja mostra o vigente
    // (render antes do aviso), erro continua visivel p/ quem chamou.
    let lancar = false;
    const menu = createPauseMenu(el, {
      storage: fakeStorage(),
      onSettings: () => { if (lancar) throw new Error('aplicar quebrou'); },
    });
    lancar = true;
    assert.throws(() => menu.setSettings({ fov: 80 }), /aplicar quebrou/);
    assert.match(el.innerHTML, /value="80"/, 'DOM com o FOV vigente, nao o velho');
    assert.equal(menu.settings().fov, 80);
    menu.dispose();
  } finally {
    globalThis.addEventListener = addOriginal;
    globalThis.removeEventListener = removeOriginal;
  }
});

check('opcoes malformadas nao derrubam: null cai no padrao, callback so funcao', () => {
  // Fronteira fora da regua do boot/menu inicial: opcoes null
  // lancava na desestruturacao e callback 'false' (truthy) lancava
  // TypeError ao criar/abrir, com o estado ja mudado.
  assert.equal(defaultSettings(null).maxFps, 30);
  assert.ok(htmlPausa(defaultSettings(), null).includes('ficam salvas neste navegador'));
  for (const brutas of [null, 42, 'pausa', []]) {
    const menu = createPauseMenu(fakeEl(), brutas);
    assert.equal(menu.open(), true, JSON.stringify(brutas));
    assert.equal(menu.close(), false);
    menu.dispose();
  }
  const menu = createPauseMenu(fakeEl(), {
    storage: fakeStorage(),
    isBlocked: 'false', onToggle: 'false', onSettings: 'false',
    onRestart: 'false', onHelp: 'false',
  });
  assert.equal(menu.open(), true, 'isBlocked/onToggle nao-funcao nao travam nem lancam');
  menu.setSettings({ fov: 75 });
  assert.equal(menu.settings().fov, 75);
  menu.dispose();
  // Getter hostil nas opcoes derrubava a desestruturacao de
  // defaultSettings/htmlPausa/createPauseMenu: campo ilegivel vale
  // o padrao declarado dele, sem apagar os demais nem a criacao.
  const hostil = (chave) => Object.defineProperty({}, chave, {
    get() { throw new Error('getter'); },
  });
  assert.equal(defaultSettings(hostil('maxFps')).maxFps, 30);
  assert.ok(htmlPausa(defaultSettings(), hostil('audioLigado'))
    .includes('áudio desligado nesta sessão'));
  assert.ok(htmlPausa(defaultSettings(), hostil('persistidas'))
    .includes('ficam salvas neste navegador'));
  for (const chave of ['button', 'defaults', 'storage', 'audioLigado',
    'climaTravado', 'vidaLigada', 'search', 'isBlocked', 'onToggle',
    'onSettings', 'onRestart', 'onHelp']) {
    const pausaHostil = createPauseMenu(fakeEl(), hostil(chave));
    assert.equal(pausaHostil.open(), true, `getter de ${chave} nao derruba a criacao`);
    assert.equal(pausaHostil.snapshot().persisted, false);
    pausaHostil.dispose();
  }
  // Campo sao ao lado do ilegivel segue valendo.
  const mista = hostil('storage');
  mista.search = '?clima=chuva&vida=0';
  const pausaMista = createPauseMenu(fakeEl(), mista);
  assert.equal(pausaMista.snapshot().climaTravado, 'chuva');
  assert.equal(pausaMista.snapshot().vidaLigada, false);
  pausaMista.dispose();
  // Elemento primitivo truthy passava no if(!el) e lancava
  // TypeError cru no innerHTML, em vez do erro declarado de
  // elemento ausente; ouvinte nao-funcao ('false') idem na
  // criacao/dispose (este antes de remover o keydown global),
  // enquanto metodo ausente ja degradava sem ouvinte.
  for (const primitivo of ['false', 1, true]) {
    assert.throws(() => createPauseMenu(primitivo), /elemento #pause-menu ausente/);
  }
  const semOuvinte = fakeEl();
  semOuvinte.addEventListener = 'false';
  semOuvinte.removeEventListener = 'false';
  const botaoSemOuvinte = fakeEl();
  botaoSemOuvinte.addEventListener = 1;
  botaoSemOuvinte.removeEventListener = {};
  const pausaSemOuvinte = createPauseMenu(semOuvinte,
    { storage: fakeStorage(), button: botaoSemOuvinte });
  assert.equal(pausaSemOuvinte.open(), true);
  assert.equal(pausaSemOuvinte.dispose().disposed, true);
  // Render: dataset primitivo ('false'/1) lancava ao gravar
  // dataset.open e setAttribute nao-funcao lancava no
  // aria-expanded, derrubando a criacao; getter que lanca idem.
  // Fora da regua vale sem dataset/atributo; real segue exato.
  for (const dataset of ['false', 1, true]) {
    const elDataset = fakeEl(); elDataset.dataset = dataset;
    const pausaDataset = createPauseMenu(elDataset, { storage: fakeStorage() });
    assert.equal(pausaDataset.open(), true, String(dataset));
    assert.equal(pausaDataset.dispose().disposed, true);
  }
  const elGetter = fakeEl();
  Object.defineProperty(elGetter, 'dataset', { get() { throw new Error('boom'); } });
  const pausaGetter = createPauseMenu(elGetter, { storage: fakeStorage() });
  assert.equal(pausaGetter.open(), true);
  pausaGetter.dispose();
  const botaoAtributo = fakeEl(); botaoAtributo.setAttribute = 'false';
  const pausaAtributo = createPauseMenu(fakeEl(),
    { storage: fakeStorage(), button: botaoAtributo });
  assert.equal(pausaAtributo.open(), true);
  pausaAtributo.dispose();
  const elReal = fakeEl(); const botaoReal = fakeEl();
  const atributos = {};
  botaoReal.setAttribute = (nome, valor) => { atributos[nome] = valor; };
  const pausaReal = createPauseMenu(elReal,
    { storage: fakeStorage(), button: botaoReal });
  pausaReal.open();
  assert.equal(elReal.dataset.open, 'true');
  assert.equal(atributos['aria-expanded'], 'true');
  pausaReal.dispose();
  // Callback real segue valendo (e o que lanca segue lancando,
  // contrato do teste acima).
  let toggles = 0;
  const real = createPauseMenu(fakeEl(), { onToggle: () => { toggles++; } });
  real.open(); real.close();
  assert.equal(toggles, 2);
  real.dispose();
});

check('entrada da pausa fotografada: getter hostil nao derruba nem apaga o sao', () => {
  // setSettings/handlers liam cru: getter hostil numa chave do
  // parcial derrubava a mudanca inteira (campo sao ao lado perdido),
  // target/type/value/checked hostis derrubavam o handler, checked
  // coagido ('false' truthy) ligava o mudo e repeat coagido engolia
  // o Esc. Ilegivel vale vigente/sem acao; sao ao lado segue valendo.
  const el = fakeEl();
  let tecla = null;
  const addOriginal = globalThis.addEventListener;
  const removeOriginal = globalThis.removeEventListener;
  globalThis.addEventListener = (tipo, fn) => { if (tipo === 'keydown') tecla = fn; };
  globalThis.removeEventListener = () => {};
  try {
    const menu = createPauseMenu(el, { storage: fakeStorage() });
    menu.open();
    menu.setSettings({ qualidade: 'baixa' });
    const parcial = { fov: 80 };
    Object.defineProperty(parcial, 'qualidade', {
      enumerable: true, get() { throw new Error('boom'); },
    });
    menu.setSettings(parcial);
    assert.equal(menu.settings().fov, 80, 'campo sao ao lado do hostil aplica');
    assert.equal(menu.settings().qualidade, 'baixa', 'ilegivel vale o vigente');
    let leituras = 0;
    const mutante = {};
    Object.defineProperty(mutante, 'fov', {
      enumerable: true, get() { leituras++; return leituras === 1 ? 85 : 90; },
    });
    menu.setSettings(mutante);
    assert.equal(menu.settings().fov, 85);
    assert.equal(leituras, 1, 'campo lido uma vez so');
    for (const invalido of [null, 'fov', [85], 42]) menu.setSettings(invalido);
    assert.equal(menu.settings().fov, 85, 'nao-objeto nao muda nada');
    menu.setSettings({ fov: null });
    assert.equal(menu.settings().fov, 68, 'explicito invalido segue p/ o padrao');
    const hostil = (chave, resto = {}) => Object.defineProperty({ ...resto }, chave, {
      get() { throw new Error('boom'); },
    });
    el.emit('click', hostil('target'));
    el.emit('change', hostil('target'));
    el.emit('input', hostil('target'));
    el.emit('change', { target: hostil('type', { dataset: { setting: 'qualidade' }, value: 'alta' }) });
    el.emit('change', { target: hostil('value', { dataset: { setting: 'qualidade' }, type: 'select-one' }) });
    el.emit('change', { target: hostil('checked', { dataset: { setting: 'mudo' }, type: 'checkbox' }) });
    el.emit('input', { target: hostil('value', { dataset: { setting: 'fov' } }) });
    assert.equal(menu.settings().qualidade, 'baixa', 'change ilegivel nao muda');
    assert.equal(menu.settings().mudo, false);
    assert.equal(menu.settings().fov, 68, 'input ilegivel nao muda');
    assert.equal(menu.isOpen(), true, 'click ilegivel nao fecha');
    el.emit('change', { target: { dataset: { setting: 'mudo' }, type: 'checkbox', checked: true } });
    assert.equal(menu.settings().mudo, true);
    el.emit('change', { target: { dataset: { setting: 'mudo' }, type: 'checkbox', checked: 'false' } });
    assert.equal(menu.settings().mudo, false, 'checked coagido nao liga o mudo');
    el.emit('input', { target: { dataset: { setting: 'fov' }, value: '85' } });
    assert.equal(menu.settings().fov, 85, 'input real segue valendo');
    tecla(hostil('code'));
    assert.equal(menu.isOpen(), true, 'code ilegivel nao alterna nem lanca');
    tecla(hostil('repeat', { code: 'Escape' }));
    assert.equal(menu.isOpen(), false, 'repeat ilegivel nao engole o Esc');
    tecla({ code: 'Escape', repeat: 'false' });
    assert.equal(menu.isOpen(), true, 'repeat coagido nao engole o Esc');
    tecla(hostil('target', { code: 'KeyP' }));
    assert.equal(menu.isOpen(), false, 'target ilegivel nao derruba o KeyP');
    // Atalho so pela letra (teclado virtual/layout onde o P mora
    // noutra posicao): so-code ignorava key sem code.
    tecla({ key: 'p', target: { tagName: 'BODY' } });
    assert.equal(menu.isOpen(), true, 'key p sem code abre a pausa');
    tecla({ key: 'Escape', target: { tagName: 'BODY' } });
    assert.equal(menu.isOpen(), false, 'key Escape sem code fecha a pausa');
    tecla({ key: 'P', target: { tagName: 'INPUT' } });
    assert.equal(menu.isOpen(), false, 'P digitado em campo nao alterna');
    tecla({ key: 'P', target: { tagName: 'BODY' } });
    assert.equal(menu.isOpen(), true, 'P maiusculo sem code abre a pausa');
    tecla({ key: 'Escape', target: { tagName: 'BODY' } });
    assert.equal(menu.isOpen(), false);
    menu.dispose();
  } finally {
    globalThis.addEventListener = addOriginal;
    globalThis.removeEventListener = removeOriginal;
  }
});

// Raiz congelada/setter hostil lancava no innerHTML/hidden do render
// e derrubava a criacao; campo ilegivel vale sem DOM (escreverCampo).
check('raiz congelada/hostil degrada sem derrubar a pausa', () => {
  const congelada = createPauseMenu(Object.freeze(fakeEl()), { storage: fakeStorage() });
  assert.equal(congelada.snapshot().open, false);
  congelada.dispose();
  const el = fakeEl();
  Object.defineProperty(el, 'innerHTML',
    { get() { return ''; }, set() { throw new Error('boom'); } });
  const hostil = createPauseMenu(el, { storage: fakeStorage() });
  assert.equal(el.hidden, true, 'hidden sao ao lado segue escrito');
  hostil.dispose();
});


// Proxy revogado lancava ate no Array.isArray das settings
// (entrada e defaults) e no setSettings; ownerDocument hostil e
// querySelector nao-funcao lancavam no render. Ilegivel vale a
// base/sem mudanca/sem foco devolvido, sem derrubar a pausa.
check('proxy revogado e elemento ilegivel degradam sem derrubar a pausa', () => {
  const revogado = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
  assert.equal(normalizeSettings(revogado()).fov, 68);
  assert.equal(normalizeSettings({}, revogado()).fov, 68);
  const el = fakeEl();
  el.ownerDocument = { activeElement: { dataset: { setting: 'fov' } } };
  el.contains = () => true;
  el.querySelector = 'false';
  const menu = createPauseMenu(el, { storage: fakeStorage() });
  menu.open();
  assert.equal(menu.setSettings(revogado()).fov, 68, 'revogado vale sem mudanca');
  assert.equal(menu.setSettings({ fov: 80 }).fov, 80, 'sao ao lado segue valendo');
  menu.dispose();
  const el2 = fakeEl();
  Object.defineProperty(el2, 'ownerDocument',
    { get() { throw new Error('boom'); } });
  const hostil = createPauseMenu(el2, { storage: fakeStorage() });
  hostil.open();
  assert.equal(hostil.snapshot().open, true);
  hostil.dispose();
});

console.log(`\n${passed}/${passed} testes do menu de pausa verdes`);
