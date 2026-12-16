// Teste da tela de inicio (lane 7): logica pura + fiacao com DOM falso.
// Uso: node scripts/test-tela-inicio.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStartScreen, decidirAutostart, estadoMenu, dicaPara, markupMenu, DICAS_MENU,
  lerRecordeMenu, lerCameraSalvaMenu, formatarTempoMs, resumoMissaoMenu, RECORDE_KEY_MENU,
  estimarRestanteBoot, aplicarFundoCapturaMenu, FUNDO_CAPTURA_MENU,
  salvarCameraModoMenu, MODOS_CAMERA_MENU, decidirAnunciosBoot } from '../src/telaInicio.js';
import { SETTINGS_KEY } from '../src/pauseMenu.js';
import { SAVE_MISSAO_KEY, montarSaveMissao } from '../src/saveMissao.js';
import { regimeDe, decompor } from './prova-t0-livre-saturado.mjs';

let passou = 0;
const t = (nome, fn) => { fn(); passou++; console.log('ok', nome); };

t('autostart: parametro, menu=0, webdriver, menu forcado, padrao', () => {
  assert.deepEqual(decidirAutostart({ search: '?autostart=1' }), { autostart: true, motivo: 'parametro-autostart' });
  assert.deepEqual(decidirAutostart({ search: '?menu=0' }), { autostart: true, motivo: 'parametro-autostart' });
  assert.deepEqual(decidirAutostart({ search: '?ruas=1', webdriver: true }), { autostart: true, motivo: 'automacao-webdriver' });
  assert.deepEqual(decidirAutostart({ search: '?menu=1', webdriver: true }), { autostart: false, motivo: 'menu-forcado' });
  assert.deepEqual(decidirAutostart({ search: '?ruas=1&vehicle=1' }), { autostart: false, motivo: 'menu' });
});

t('estadoMenu: carregando, aguardando, pronto, erro, autostart', () => {
  assert.equal(estadoMenu('carregando', false, false), 'menu-carregando');
  assert.equal(estadoMenu('carregando', true, false), 'aguardando');
  assert.equal(estadoMenu('pronto', false, false), 'menu-pronto');
  assert.equal(estadoMenu('pronto', true, false), 'jogando');
  assert.equal(estadoMenu('erro', true, false), 'erro');
  assert.equal(estadoMenu('carregando', false, true), 'jogando');
});

t('dicas rotacionam e markup tem titulo/tagline/botoes', () => {
  assert.equal(dicaPara(0), DICAS_MENU[0]);
  assert.equal(dicaPara(7), DICAS_MENU[1]);
  assert.equal(dicaPara(7 * DICAS_MENU.length), DICAS_MENU[0]);
  const html = markupMenu();
  for (const trecho of ['Bay of', 'Todos têm um preço. Ninguém é santo.', 'data-menu-jogar', 'data-menu-controles', 'data-menu-opcoes', 'data-menu-opcoes-painel', 'data-menu-opcao-qualidade', 'data-menu-opcao-camera', 'data-menu-opcao-bobCorrida', 'data-menu-opcao-shakeColisao', 'role="progressbar"',
    'aria-label="Qualidade e opções"', 'aria-label="Como jogar"', 'tabindex="-1"', 'Esc fecha este painel', 'id="menu-titulo"', 'id="menu-tagline"', 'navegam entre as ações', 'data-menu-anuncio', 'aria-atomic="true"', 'role="alert"']) {
    assert.ok(html.includes(trecho), trecho);
  }
});

function elementoFalso() {
  const filhos = new Map();
  const mk = () => ({
    hidden: false, disabled: false, textContent: '', title: '', style: {}, value: '', checked: false,
    attrs: {}, listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(ev, fn) { this.listeners[ev] = fn; },
    focus() { this.focou = true; },
  });
  for (const sel of ['[data-menu-jogar]', '[data-menu-controles]', '[data-menu-controles-painel]',
    '[data-menu-opcoes]', '[data-menu-etapa]', '[data-menu-anuncio]', '[data-menu-barra]', '[data-menu-barra-fill]',
    '[data-menu-meta]', '[data-menu-dica]', '[data-menu-erro]', '[data-menu-erro-titulo]',
    '[data-menu-erro-dica]', '[data-menu-retry]', '[data-menu-estado]', '[data-menu-progresso]',
    '[data-menu-missao-objetivo]', '[data-menu-missao-recorde]', '[data-menu-missao-nota]', '[data-menu-recomecar]',
    '[data-menu-opcoes-painel]', '[data-menu-opcao-qualidade]', '[data-menu-opcao-camera]', '[data-menu-opcao-clima]',
    '[data-menu-opcao-fov]', '[data-menu-opcao-fov-saida]', '[data-menu-opcoes-nota]',
    '[data-menu-opcao-bobCorrida]', '[data-menu-opcao-leanStrafe]',
    '[data-menu-opcao-shakeColisao]', '[data-menu-opcao-fovDinamico]']) {
    filhos.set(sel, mk());
  }
  filhos.get('[data-menu-controles-painel]').hidden = true;
  filhos.get('[data-menu-opcoes-painel]').hidden = true;
  filhos.get('[data-menu-erro]').hidden = true;
  return {
    hidden: false, innerHTML: '', filhos, listeners: {},
    addEventListener(ev, fn) { this.listeners[ev] = fn; },
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    querySelector(sel) { return filhos.get(sel) ?? null; },
  };
}

t('fluxo: menu carrega, clicar antes aguarda e entra ao ficar pronto', () => {
  let bootSnap = { status: 'carregando', etapa: 'cidade', rotulo: 'Cidade oficial (setores)', detalhe: '10/25 setores', progresso: 0.5 };
  let entrou = 0;
  const el = elementoFalso();
  const menu = createStartScreen(el, {
    search: '?ruas=1', timer: false, boot: { snapshot: () => bootSnap },
    onJogar: () => { entrou++; },
  });
  assert.equal(menu.snapshot().estado, 'menu-carregando');
  assert.equal(el.filhos.get('[data-menu-jogar]').textContent, 'Jogar · 50%');
  el.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(menu.snapshot().estado, 'aguardando');
  assert.equal(entrou, 0);
  bootSnap = { status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 };
  menu.atualizar();
  assert.equal(menu.snapshot().estado, 'jogando');
  assert.equal(entrou, 1);
  assert.equal(el.hidden, true);
  menu.atualizar();
  assert.equal(entrou, 1, 'nao entra duas vezes');
});

t('fluxo: pronto sem clique foca Jogar; opcoes abre ja carregando', () => {
  let bootSnap = { status: 'carregando', etapa: 'manifest', rotulo: 'Manifesto', progresso: 0.1 };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false, boot: { snapshot: () => bootSnap } });
  assert.equal(el.filhos.get('[data-menu-opcoes]').disabled, false, 'opcoes disponivel durante o boot');
  el.filhos.get('[data-menu-opcoes]').listeners.click();
  assert.equal(el.filhos.get('[data-menu-opcoes-painel]').hidden, false);
  assert.equal(el.filhos.get('[data-menu-opcoes]').attrs['aria-expanded'], 'true');
  bootSnap = { status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 };
  menu.atualizar();
  assert.equal(menu.snapshot().estado, 'menu-pronto');
  assert.equal(el.filhos.get('[data-menu-jogar]').textContent, 'Jogar');
  assert.equal(el.filhos.get('[data-menu-jogar]').focou, true);
  el.filhos.get('[data-menu-controles]').listeners.click();
  assert.equal(el.filhos.get('[data-menu-controles-painel]').hidden, false);
  assert.equal(el.filhos.get('[data-menu-controles]').attrs['aria-expanded'], 'true');
});

t('erro do boot vira painel com retry; autostart esconde sem onJogar', () => {
  const el = elementoFalso();
  const menu = createStartScreen(el, {
    search: '', timer: false,
    boot: { snapshot: () => ({ status: 'erro', etapa: 'manifest', progresso: 0.05, erro: { titulo: 'Arquivo não encontrado', dica: 'Rode o package.' } }) },
  });
  assert.equal(menu.snapshot().estado, 'erro');
  assert.equal(el.filhos.get('[data-menu-erro]').hidden, false);
  assert.equal(el.filhos.get('[data-menu-jogar]').disabled, true);

  let entrou = 0;
  const el2 = elementoFalso();
  const menu2 = createStartScreen(el2, { search: '?autostart=1', timer: false, onJogar: () => { entrou++; } });
  assert.equal(menu2.snapshot().estado, 'jogando');
  assert.equal(menu2.snapshot().motivoAutostart, 'parametro-autostart');
  assert.equal(el2.hidden, true);
  assert.equal(entrou, 0);
});

t('recorde real: parse, invalido vira null, tempo formatado', () => {
  const mem = new Map([[RECORDE_KEY_MENU, JSON.stringify({ pontos: 310, duracaoMs: 245000 })],
    ['bay-camera-v1', JSON.stringify({ modo: 'top-down', alturaTopDown: 44 })]]);
  const storage = { getItem: (k) => mem.get(k) ?? null };
  assert.deepEqual(lerRecordeMenu(storage), { pontos: 310, duracaoMs: 245000 });
  assert.deepEqual(lerCameraSalvaMenu(storage), { modo: 'top-down', alturaTopDown: 44 });
  assert.equal(formatarTempoMs(245000), '4:05');
  assert.equal(formatarTempoMs(null), null);
  const ruim = { getItem: () => '{quebrado' };
  assert.equal(lerRecordeMenu(ruim), null);
  assert.equal(lerRecordeMenu({ getItem: () => JSON.stringify({ pontos: 0 }) }), null);
  assert.equal(lerRecordeMenu(null), null);
});

t('resumo missao: com recorde e Continuar honesto; sem recorde declara', () => {
  const com = resumoMissaoMenu({ recorde: { pontos: 310, duracaoMs: 245000 }, camera: { modo: 'top-down', alturaTopDown: 44 } });
  assert.equal(com.continuar, true);
  assert.ok(com.recordeTexto.includes('310 pts em 4:05'));
  assert.ok(com.nota.includes('Sem missão em andamento salva'));
  assert.ok(com.cameraTexto.includes('top-down a 44 m'));
  const sem = resumoMissaoMenu({});
  assert.equal(sem.continuar, false);
  assert.ok(sem.recordeTexto.includes('Sem recorde ainda'));
});

t('fluxo: com recorde o botao vira Continuar e o cartao mostra o recorde', () => {
  const mem = new Map([[RECORDE_KEY_MENU, JSON.stringify({ pontos: 310, duracaoMs: 245000 })]]);
  const el = elementoFalso();
  const menu = createStartScreen(el, {
    search: '', timer: false, storage: { getItem: (k) => mem.get(k) ?? null },
    boot: { snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }) },
  });
  assert.equal(el.filhos.get('[data-menu-jogar]').textContent, 'Continuar');
  assert.ok(el.filhos.get('[data-menu-missao-recorde]').textContent.includes('310 pts'));
  assert.ok(el.filhos.get('[data-menu-missao-nota]').textContent.includes('Sem missão em andamento salva'));
  assert.equal(menu.snapshot().missao.continuar, true);
  assert.equal(menu.snapshot().missao.fundoCaptura, null);
});

t('assinar (rodada 3): progresso por evento, sem polling, cancela ao entrar', () => {
  let assinante = null;
  let cancelou = 0;
  let leiturasSnapshot = 0;
  const boot = {
    snapshot: () => { leiturasSnapshot++; return { status: 'carregando', etapa: 'manifest', rotulo: 'Manifesto', progresso: 0.1 }; },
    assinar: (fn) => { assinante = fn; return () => { cancelou++; }; },
  };
  const el = elementoFalso();
  let entrou = 0;
  const menu = createStartScreen(el, { search: '', timer: false, boot, onJogar: () => { entrou++; } });
  assert.equal(menu.snapshot().fonteProgresso, 'assinar');
  assert.equal(typeof assinante, 'function');
  const leiturasAposAssinar = leiturasSnapshot;
  assinante({ status: 'carregando', etapa: 'cidade', rotulo: 'Cidade oficial (setores)', detalhe: '20/25 setores', progresso: 0.8 });
  assert.equal(el.filhos.get('[data-menu-jogar]').textContent, 'Jogar · 80%');
  assert.equal(leiturasSnapshot, leiturasAposAssinar, 'evento nao relê snapshot (sem polling)');
  el.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(menu.snapshot().estado, 'aguardando');
  assinante({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 });
  assert.equal(menu.snapshot().estado, 'jogando');
  assert.equal(entrou, 1);
  assert.equal(cancelou, 1, 'assinatura cancelada ao entrar');
});

t('assinar ausente/quebrado: fallback polling declarado, menu segue', () => {
  const el = elementoFalso();
  const menu = createStartScreen(el, {
    search: '', timer: false,
    boot: { snapshot: () => ({ status: 'carregando', etapa: 'manifest', progresso: 0.2 }) },
  });
  assert.equal(menu.snapshot().fonteProgresso, 'polling');
  assert.equal(menu.snapshot().estado, 'menu-carregando');
  const el2 = elementoFalso();
  const menu2 = createStartScreen(el2, {
    search: '', timer: false,
    boot: {
      snapshot: () => ({ status: 'carregando', etapa: 'manifest', progresso: 0.2 }),
      assinar: () => { throw new Error('sem assinatura'); },
    },
  });
  assert.equal(menu2.snapshot().fonteProgresso, 'polling');
  assert.equal(menu2.snapshot().estado, 'menu-carregando');
});


t('save de missao (rodada 3): Continuar retoma, Recomecar apaga', () => {
  const save = montarSaveMissao({ concluidas: ['olhar', 'juncao'], pontos: 60, posicao: [10, 68, -20], duracaoMs: 90000 });
  const mem = new Map([[SAVE_MISSAO_KEY, JSON.stringify(save)]]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const el = elementoFalso();
  let entrada = null;
  const menu = createStartScreen(el, {
    search: '', timer: false, storage,
    boot: { snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }) },
    onJogar: (e) => { entrada = e; },
  });
  assert.equal(el.filhos.get('[data-menu-jogar]').textContent, 'Continuar');
  assert.equal(el.filhos.get('[data-menu-recomecar]').hidden, false);
  assert.ok(el.filhos.get('[data-menu-missao-recorde]').textContent.includes('etapa 3/4'));
  assert.ok(el.filhos.get('[data-menu-missao-nota]').textContent.includes('posição salvas'));
  assert.equal(menu.snapshot().missao.modoEntrada, 'continuar');
  assert.equal(menu.snapshot().missao.save.etapaId, 'sinal');
  el.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(entrada.modo, 'continuar');
  assert.deepEqual(entrada.save.posicao, [10, 68, -20]);

  // Recomecar: apaga o save, volta a Jogar/novo, sem apagar recorde.
  const mem2 = new Map([[SAVE_MISSAO_KEY, JSON.stringify(save)],
    [RECORDE_KEY_MENU, JSON.stringify({ pontos: 310, duracaoMs: 245000 })]]);
  const storage2 = { getItem: (k) => mem2.get(k) ?? null, setItem: (k, v) => mem2.set(k, v), removeItem: (k) => mem2.delete(k) };
  const el2 = elementoFalso();
  let entrada2 = null;
  const menu2 = createStartScreen(el2, {
    search: '', timer: false, storage: storage2,
    boot: { snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }) },
    onJogar: (e) => { entrada2 = e; },
  });
  el2.filhos.get('[data-menu-recomecar]').listeners.click();
  assert.equal(mem2.has(SAVE_MISSAO_KEY), false, 'save apagado');
  assert.equal(mem2.has(RECORDE_KEY_MENU), true, 'recorde preservado');
  assert.equal(el2.filhos.get('[data-menu-recomecar]').hidden, true);
  assert.equal(menu2.snapshot().missao.modoEntrada, 'novo');
  el2.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(entrada2.modo, 'novo');
  assert.equal(entrada2.save, null);
});

t('eta honesto (rodada 4): faixa, cedo sem base, parado sem chute', () => {
  assert.equal(estimarRestanteBoot({ progresso: 1, decorridoMs: 40000 }).restanteMs, 0);
  assert.equal(estimarRestanteBoot({ progresso: 0.1, decorridoMs: 20000 }).motivo, 'cedo');
  assert.equal(estimarRestanteBoot({ progresso: 0.5, decorridoMs: 2000 }).motivo, 'cedo');
  const e = estimarRestanteBoot({ progresso: 0.5, decorridoMs: 20000 });
  assert.equal(e.restanteMs, 20000);
  assert.ok(e.minMs <= 20000 && e.maxMs >= 20000, 'faixa cobre a extrapolacao');
  assert.ok(e.texto.includes('estimativa'));
  const parado = estimarRestanteBoot({ progresso: 0.5, decorridoMs: 60000, semAvancoMs: 15000 });
  assert.equal(parado.restanteMs, null);
  assert.ok(parado.texto.includes('sem avanço há 15s'));
  const atrasado = estimarRestanteBoot({ progresso: 0.5, decorridoMs: 20000, atrasado: true });
  assert.ok(atrasado.restanteMs > e.restanteMs, 'atrasado alarga a estimativa');
});

t('fundo captura preparado (rodada 4): sem aprovacao nao aplica', () => {
  assert.equal(FUNDO_CAPTURA_MENU, null, 'nenhuma captura aprovada ainda');
  const arte = { style: {} };
  const el = { querySelector: (sel) => (sel === '.menu-arte' ? arte : null),
    classList: { _s: new Set(), add(c) { this._s.add(c); } } };
  assert.equal(aplicarFundoCapturaMenu(el), false, 'null nao aplica');
  assert.equal(arte.style.backgroundImage, undefined);
  assert.equal(aplicarFundoCapturaMenu(el, 'fundo-menu.webp'), true);
  assert.ok(arte.style.backgroundImage.includes('fundo-menu.webp'));
  assert.ok(el.classList._s.has('menu-com-captura'));
});

t('opcoes rodada 5: qualidade/camera/bob-shake persistem e avisam', () => {
  const mem = new Map([['bay-camera-v1', JSON.stringify({ modo: 'top-down', alturaTopDown: 44, distanciaTp: 8 })]]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const el = elementoFalso();
  const avisos = [];
  const menu = createStartScreen(el, {
    search: '', timer: false, storage,
    boot: { snapshot: () => ({ status: 'carregando', etapa: 'cidade', progresso: 0.5 }) },
  });
  assert.equal(menu.snapshot().opcoes.aplicadas, false);
  assert.equal(menu.snapshot().opcoes.settings.qualidade, 'automatica');
  assert.equal(el.filhos.get('[data-menu-opcao-bobCorrida]').checked, true);
  // mexer durante o carregamento, antes de ligar: persiste na hora
  el.filhos.get('[data-menu-opcao-qualidade]').listeners.change({ target: { value: 'baixa' } });
  el.filhos.get('[data-menu-opcao-bobCorrida]').listeners.change({ target: { checked: false } });
  el.filhos.get('[data-menu-opcao-shakeColisao]').listeners.change({ target: { checked: false } });
  el.filhos.get('[data-menu-opcao-camera]').listeners.change({ target: { value: 'terceira' } });
  el.filhos.get('[data-menu-opcao-clima]').listeners.change({ target: { value: 'crepusculo' } });
  el.filhos.get('[data-menu-opcao-fov]').listeners.input({ target: { value: '75' } });
  const salvas = JSON.parse(mem.get(SETTINGS_KEY));
  assert.equal(salvas.qualidade, 'baixa');
  assert.equal(salvas.bobCorrida, false);
  assert.equal(salvas.shakeColisao, false);
  assert.equal(salvas.leanStrafe, true);
  assert.equal(salvas.fov, 75);
  assert.equal(salvas.clima, 'crepusculo');
  const cam = JSON.parse(mem.get('bay-camera-v1'));
  assert.equal(cam.modo, 'terceira');
  assert.equal(cam.alturaTopDown, 44, 'altura salva preservada');
  assert.equal(cam.distanciaTp, 8, 'distancia salva preservada');
  assert.ok(el.filhos.get('[data-menu-missao-nota]').textContent.includes('terceira'));
  // ligar aplica o que foi mexido no carregamento (1 aviso imediato)
  menu.ligarOpcoes((o) => avisos.push(o));
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].settings.qualidade, 'baixa');
  assert.equal(avisos[0].settings.clima, 'crepusculo');
  assert.equal(avisos[0].cameraModo, 'terceira');
  assert.equal(menu.snapshot().opcoes.aplicadas, true);
  assert.ok(el.filhos.get('[data-menu-opcoes-nota]').textContent.includes('Vale na hora'));
  // valor invalido nao inventa: qualidade volta ao padrao do schema
  el.filhos.get('[data-menu-opcao-qualidade]').listeners.change({ target: { value: 'ultra' } });
  assert.equal(JSON.parse(mem.get(SETTINGS_KEY)).qualidade, 'automatica');
  assert.deepEqual(MODOS_CAMERA_MENU, ['top-down', 'terceira', 'primeira']);
  assert.equal(salvarCameraModoMenu(storage, 'voando'), false);
});


t('acessibilidade/teclado + visivel vs interativo (rodada 6)', () => {
  const el = elementoFalso();
  let bootSnap = { status: 'carregando', etapa: 'cidade', progresso: 0.5 };
  const menu = createStartScreen(el, {
    search: '', timer: false, agoraPerf: () => 1234,
    boot: { snapshot: () => bootSnap },
  });
  // interativo marcado ao ligar listeners; visivel vem do index (T0)
  assert.equal(menu.snapshot().interativo, true);
  assert.equal(menu.snapshot().menuInterativoEmMs, 1234);
  assert.equal(menu.snapshot().tempoVisivelAteInterativoMs, null, 'sem T0 nao inventa delta');
  assert.equal(menu.snapshot().acessibilidade.painelAberto, null);
  // abrir opcoes: foco vai para o primeiro controle
  el.filhos.get('[data-menu-opcoes]').listeners.click();
  assert.equal(menu.snapshot().acessibilidade.painelAberto, 'opcoes');
  assert.equal(menu.snapshot().acessibilidade.focoAtual, 'opcao-qualidade');
  assert.equal(el.filhos.get('[data-menu-opcao-qualidade]').focou, true);
  // abrir controles fecha opcoes (um painel por vez) e foca o painel
  el.filhos.get('[data-menu-controles]').listeners.click();
  assert.equal(el.filhos.get('[data-menu-opcoes-painel]').hidden, true);
  assert.equal(el.filhos.get('[data-menu-opcoes]').attrs['aria-expanded'], 'false');
  assert.equal(menu.snapshot().acessibilidade.painelAberto, 'controles');
  assert.equal(el.filhos.get('[data-menu-controles-painel]').focou, true);
  // Esc fecha e devolve o foco ao botao que abriu
  let preveniu = false;
  el.listeners.keydown({ key: 'Escape', preventDefault: () => { preveniu = true; }, stopPropagation: () => {} });
  assert.equal(preveniu, true);
  assert.equal(menu.snapshot().acessibilidade.painelAberto, null);
  assert.equal(el.filhos.get('[data-menu-controles-painel]').hidden, true);
  assert.equal(el.filhos.get('[data-menu-controles]').attrs['aria-expanded'], 'false');
  assert.equal(el.filhos.get('[data-menu-controles]').focou, true, 'foco volta ao botao');
  // Esc sem painel nao e interceptado (e do jogo/pausa)
  preveniu = false;
  el.listeners.keydown({ key: 'Escape', preventDefault: () => { preveniu = true; } });
  assert.equal(preveniu, false);
  // pronto nao rouba foco de quem esta nas opcoes
  el.filhos.get('[data-menu-opcoes]').listeners.click();
  el.ownerDocument = { activeElement: el.filhos.get('[data-menu-opcao-qualidade]'), body: {} };
  bootSnap = { status: 'pronto', etapa: 'pronto', progresso: 1 };
  menu.atualizar();
  assert.equal(menu.snapshot().estado, 'menu-pronto');
  assert.notEqual(el.filhos.get('[data-menu-jogar]').focou, true, 'foco fica nas opcoes');
});

t('pre-interativo + setas (rodada 7): fila adotada, painel nao fecha, seta navega', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const el = elementoFalso();
  // jogador abriu opcoes, mexeu qualidade/bob e clicou Jogar ANTES do modulo
  const preMenu = { emMs: 120, fila: ['jogar'], opcoes: { qualidade: 'baixa', bobCorrida: false }, painelAberto: 'opcoes' };
  let bootSnap = { status: 'carregando', etapa: 'cidade', progresso: 0.5 };
  let entrou = 0;
  const menu = createStartScreen(el, {
    search: '', timer: false, storage, preMenu, agoraPerf: () => 5000,
    boot: { snapshot: () => bootSnap }, onJogar: () => { entrou++; },
  });
  const snap = menu.snapshot();
  assert.equal(snap.menuPreInterativoEmMs, 120);
  assert.deepEqual(snap.filaPreMenuAplicada, ['opcao:qualidade', 'opcao:bobCorrida', 'jogar']);
  assert.equal(snap.estado, 'aguardando', 'jogar da fila vira aguardando');
  assert.equal(snap.acessibilidade.painelAberto, 'opcoes', 'painel aberto no pre nao fecha');
  assert.equal(el.filhos.get('[data-menu-opcoes-painel]').hidden, false);
  assert.equal(JSON.parse(mem.get(SETTINGS_KEY)).qualidade, 'baixa', 'opcao da fila persistiu');
  assert.equal(JSON.parse(mem.get(SETTINGS_KEY)).bobCorrida, false);
  bootSnap = { status: 'pronto', etapa: 'pronto', progresso: 1 };
  menu.atualizar();
  assert.equal(menu.snapshot().estado, 'jogando', 'entra sozinho ao ficar pronto');
  assert.equal(entrou, 1);

  // setas entre acoes, sem sequestrar controle de opcao
  const el2 = elementoFalso();
  const menu2 = createStartScreen(el2, {
    search: '', timer: false,
    boot: { snapshot: () => ({ status: 'pronto', etapa: 'pronto', progresso: 1 }) },
  });
  const jogar = el2.filhos.get('[data-menu-jogar]');
  const controles = el2.filhos.get('[data-menu-controles]');
  const opcoesBtn = el2.filhos.get('[data-menu-opcoes]');
  el2.ownerDocument = { activeElement: jogar, body: {} };
  let preveniu = false;
  el2.listeners.keydown({ key: 'ArrowDown', target: jogar, preventDefault: () => { preveniu = true; } });
  assert.equal(preveniu, true);
  assert.equal(controles.focou, true, 'seta baixo: jogar -> controles (recomecar oculto fora)');
  assert.equal(menu2.snapshot().acessibilidade.focoAtual, 'controles');
  el2.ownerDocument.activeElement = opcoesBtn;
  el2.listeners.keydown({ key: 'ArrowDown', target: opcoesBtn, preventDefault: () => {} });
  assert.equal(menu2.snapshot().acessibilidade.focoAtual, 'jogar', 'seta baixo da volta (wrap)');
  el2.ownerDocument.activeElement = jogar;
  el2.listeners.keydown({ key: 'End', target: jogar, preventDefault: () => {} });
  assert.equal(menu2.snapshot().acessibilidade.focoAtual, 'opcoes', 'End vai a ultima acao');
  // seta com foco num select de opcao nao e sequestrada
  const select = el2.filhos.get('[data-menu-opcao-qualidade]');
  el2.ownerDocument.activeElement = select;
  preveniu = false;
  el2.listeners.keydown({ key: 'ArrowDown', target: select, preventDefault: () => { preveniu = true; } });
  assert.equal(preveniu, false, 'seta no select ajusta o select');
});

t('anuncios boot (rodada 8): marcos sem inundar leitor de tela', () => {
  // puro: salto 0->80% fala so 75; ja anunciado nao repete; demorando 1x
  const salto = decidirAnunciosBoot({ estado: 'menu-carregando', progresso: 0.8 });
  assert.deepEqual(salto.filter((a) => a.texto).map((a) => a.id), ['marco-75']);
  assert.deepEqual(decidirAnunciosBoot({ estado: 'menu-carregando', progresso: 0.8,
    jaAnunciados: salto.map((a) => a.id) }), []);
  assert.equal(decidirAnunciosBoot({ estado: 'menu-carregando', progresso: 0.3, atrasado: true })
    .filter((a) => a.id === 'demorando').length, 1);
  assert.equal(decidirAnunciosBoot({ estado: 'menu-pronto', verbo: 'Continuar' })[0].texto,
    'Cidade pronta. Aperte Continuar para entrar.');
  assert.equal(decidirAnunciosBoot({ estado: 'erro' })[0].id, 'erro');
  assert.deepEqual(decidirAnunciosBoot({ estado: 'menu-carregando', progresso: 0.1 }), [],
    'inicio nao anuncia (dialogo ja descrito)');

  // fiacao: detalhe da etapa muda a cada render, anuncio so nos marcos
  let bootSnap = { status: 'carregando', etapa: 'cidade', rotulo: 'Cidade', detalhe: '10/25 setores', progresso: 0.4 };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false, boot: { snapshot: () => bootSnap } });
  const anuncio = el.filhos.get('[data-menu-anuncio]');
  assert.equal(anuncio.textContent, 'Carregando a cidade: 25%.');
  for (const d of ['11/25 setores', '12/25 setores', '13/25 setores']) {
    bootSnap = { ...bootSnap, detalhe: d, progresso: 0.45 };
    menu.atualizar();
  }
  assert.equal(menu.snapshot().acessibilidade.anuncios.total, 1, 'detalhe nao inunda');
  bootSnap = { ...bootSnap, detalhe: '20/25 setores', progresso: 0.8 };
  menu.atualizar();
  assert.equal(anuncio.textContent, 'Carregando a cidade: 75%.');
  assert.equal(menu.snapshot().acessibilidade.anuncios.total, 2, 'salto fala um marco so');
  bootSnap = { status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 };
  menu.atualizar(); menu.atualizar();
  assert.equal(anuncio.textContent, 'Cidade pronta. Aperte Jogar para entrar.');
  assert.equal(menu.snapshot().acessibilidade.anuncios.total, 3, 'pronto uma vez so');
  assert.ok(!markupMenu().includes('data-menu-etapa role="status"'), 'etapa visual nao e live');
});

t('T0 sob saturacao (rodada 9): nucleo visivel antes de arte/paineis ocultos', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const t0 = index.indexOf('__ALL_SAINTS_MENU_T0__');
  assert.ok(t0 > 0, 'shim marca T0');
  // Orcamento: antes do T0 so CSS critico + nucleo visivel do painel.
  // Rodada 8: 13.626 bytes (arte SVG + paineis ocultos antes do shim).
  assert.ok(t0 < 9000, `bytes antes do T0: ${t0} (orcamento 9000)`);
  assert.ok(index.indexOf('class="menu-painel"') < t0, 'painel antes do shim');
  assert.ok(t0 < index.indexOf('data-menu-controles-painel'), 'controles oculto depois do T0');
  assert.ok(t0 < index.indexOf('data-menu-opcoes-painel'), 'opcoes ocultas depois do T0');
  assert.ok(t0 < index.indexOf('class="menu-arte"'), 'arte decorativa depois do T0');
  assert.ok(index.includes('espera=setInterval'), 'clique durante o parse abre ao parsear');
  assert.ok(index.includes('.menu-painel{position:absolute;z-index:1'), 'painel acima da arte tardia');
  // markupMenu (fallback) na mesma ordem do index
  const html = markupMenu();
  assert.ok(html.indexOf('class="menu-painel"') < html.indexOf('class="menu-arte"'),
    'markupMenu: painel antes da arte');
});

t('pre-carregar grafo sem competir (rodada 10): modulepreload low apos o shim', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const t0 = index.indexOf('__ALL_SAINTS_MENU_T0__');
  const main = index.indexOf('<script type="module" src="/src/main.js">');
  // Grafo do menu: entrada + deps diretas do menu (cascata achatada).
  for (const url of ['/src/main.js', '/src/telaInicio.js', '/src/bootScreen.js',
    '/src/pauseMenu.js', '/src/saveMissao.js']) {
    const tag = `<link rel="modulepreload" fetchpriority="low" href="${url}">`;
    assert.ok(index.includes(tag), `modulepreload low de ${url}`);
    assert.ok(index.indexOf(tag) > t0, `${url} depois do T0 (nao infla o nucleo)`);
    assert.ok(index.indexOf(tag) < main, `${url} descoberto antes do script do main`);
  }
  assert.ok(t0 < 9000, `bytes antes do T0 seguem no orcamento: ${t0}`);
  // Nenhum preload de alta prioridade competindo com o menu.
  assert.ok(!/rel="modulepreload"(?! fetchpriority="low")/.test(index),
    'todo modulepreload e fetchpriority=low');
});

t('T0 livre vs saturado (rodada 11): regime e decomposicao entrega/parse', () => {
  assert.equal(regimeDe(73), 'livre');
  assert.equal(regimeDe(299), 'livre');
  assert.equal(regimeDe(300), 'carregado');
  assert.equal(regimeDe(999), 'carregado');
  assert.equal(regimeDe(1000), 'saturado');
  assert.equal(regimeDe(null), 'sem-dado');
  // Corrida livre da r10: entrega 73, T0 192 -> parse/menu 119.
  const livre = decompor({ nav: { responseStart: 73 }, menuT0: 192, preEmMs: 193 });
  assert.deepEqual(livre, { regime: 'livre', entregaMs: 73, parseMenuMs: 119,
    entregaFracT0: 0.38, deltaPreInterativoMs: 1 });
  // Saturado tipo r8/r9: T0 alto e quase tudo entrega, delta pre ~0.
  const sat = decompor({ nav: { responseStart: 6600 }, menuT0: 6720, preEmMs: 6721 });
  assert.equal(sat.regime, 'saturado');
  assert.equal(sat.parseMenuMs, 120);
  assert.ok(sat.entregaFracT0 > 0.98, 'T0 saturado e entrega, nao menu');
  assert.equal(sat.deltaPreInterativoMs, 1);
  // Sem dado nao inventa numero.
  const sem = decompor({ nav: null, menuT0: null, preEmMs: null });
  assert.deepEqual(sem, { regime: 'sem-dado', entregaMs: null, parseMenuMs: null,
    entregaFracT0: null, deltaPreInterativoMs: null });
});

console.log(`test-tela-inicio: ${passou}/${passou} ok`);
