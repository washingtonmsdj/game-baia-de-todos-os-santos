// Teste da tela de inicio (lane 7): logica pura + fiacao com DOM falso.
// Uso: node scripts/test-tela-inicio.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStartScreen, decidirAutostart, estadoMenu, dicaPara, DICAS_MENU, travaCameraDaUrl,
  lerRecordeMenu, lerCameraSalvaMenu, formatarTempoMs, resumoMissaoMenu, RECORDE_KEY_MENU,
  estimarRestanteBoot,
  salvarCameraModoMenu, decidirAnunciosBoot, storageDaSessao, lerResumoMenu,
  RESUMO_KEY_MENU, OPCOES_CAMERA_MENU, MARCOS_ANUNCIO_BOOT } from '../src/telaInicio.js';
import { gravarRecorde } from '../src/objetivoTutorial.js';
import { CAMERA_KEY, MODOS } from '../src/cameraVocabulario.js';
import { SETTINGS_KEY, defaultSettings, loadSettings } from '../src/pauseMenu.js';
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
  // Coagido nao e automacao: 'false'/1 nao pulam o menu.
  assert.deepEqual(decidirAutostart({ search: '?ruas=1', webdriver: 'false' }), { autostart: false, motivo: 'menu' });
  assert.deepEqual(decidirAutostart({ search: '?ruas=1', webdriver: 1 }), { autostart: false, motivo: 'menu' });
  // Search nao-string nao e URL: URLSearchParams aceita registro/
  // pares e {menu:'0'} inventava autostart somente-leitura sem
  // flag nenhuma; entrada null nao derruba a decisao.
  assert.deepEqual(decidirAutostart({ search: { menu: '0' } }), { autostart: false, motivo: 'menu' });
  assert.deepEqual(decidirAutostart({ search: [['autostart', '1']] }), { autostart: false, motivo: 'menu' });
  assert.deepEqual(decidirAutostart(null), { autostart: false, motivo: 'menu' });
});

t('funcoes puras do menu: getter hostil vale o padrao do campo, sao ao lado vale', () => {
  const hostil = (chave, resto = {}) => Object.defineProperty({ ...resto }, chave,
    { get() { throw new Error('boom'); } });
  assert.deepEqual(decidirAutostart(hostil('search', { webdriver: true })),
    { autostart: true, motivo: 'automacao-webdriver' });
  assert.deepEqual(decidirAutostart(hostil('webdriver', { search: '?autostart=1' })),
    { autostart: true, motivo: 'parametro-autostart' });
  assert.equal(estimarRestanteBoot(hostil('progresso', { decorridoMs: 10000 })).motivo, 'cedo');
  assert.deepEqual(decidirAnunciosBoot(hostil('estado', { progresso: 0.8 })), []);
  const cartao = resumoMissaoMenu(hostil('recorde', { missaoCompleta: true }));
  assert.equal(cartao.missaoCompleta, true);
  assert.equal(cartao.continuar, false);
  // Aninhados: recorde/camera com getter hostil degradam sem lancar;
  // mutante de pontos e lido 1x e publica o valor validado.
  assert.equal(resumoMissaoMenu({ recorde: hostil('pontos', { completa: true }) }).continuar, false);
  assert.equal(resumoMissaoMenu({ camera: hostil('modo') }).cameraTexto, null);
  let leituras = 0;
  const mutante = { get pontos() { return ++leituras === 1 ? 100 : 999999; } };
  assert.match(resumoMissaoMenu({ recorde: mutante }).recordeTexto, /100 pts/);
  assert.equal(leituras, 1);
});

t('estadoMenu: carregando, aguardando, pronto, erro, autostart', () => {
  assert.equal(estadoMenu('carregando', false, false), 'menu-carregando');
  assert.equal(estadoMenu('carregando', true, false), 'aguardando');
  assert.equal(estadoMenu('pronto', false, false), 'menu-pronto');
  assert.equal(estadoMenu('pronto', true, false), 'jogando');
  assert.equal(estadoMenu('erro', true, false), 'erro');
  assert.equal(estadoMenu('carregando', false, true), 'jogando');
  // 'false' coagido nao clica Jogar nem liga autostart.
  assert.equal(estadoMenu('pronto', 'false', false), 'menu-pronto');
  assert.equal(estadoMenu('carregando', 'false', 'false'), 'menu-carregando');
});

t('dicas rotacionam e markup tem titulo/tagline/botoes', () => {
  assert.equal(dicaPara(0), DICAS_MENU[0]);
  assert.equal(dicaPara(7), DICAS_MENU[1]);
  assert.equal(dicaPara(7 * DICAS_MENU.length), DICAS_MENU[0]);
  // Congeladas: mutar dica/marco/opcao mudava o menu em silencio.
  assert.ok(Object.isFrozen(DICAS_MENU) && Object.isFrozen(MARCOS_ANUNCIO_BOOT)
    && Object.isFrozen(OPCOES_CAMERA_MENU));
  assert.throws(() => { MARCOS_ANUNCIO_BOOT[0] = 0.01; }, TypeError);
  assert.deepEqual(decidirAnunciosBoot({ estado: 'menu-carregando', progresso: 0.02 }), [],
    'marco de 25% intacto nao anuncia a 2%');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const trecho of ['Bay of', 'Todos têm um preço. Ninguém é santo.', 'data-menu-jogar', 'data-menu-controles', 'data-menu-opcoes', 'data-menu-opcoes-painel', 'data-menu-creditos', 'data-menu-creditos-painel', 'data-menu-creditos-conteudo', 'aria-label="Créditos e licenças"', 'data-menu-opcao-qualidade', 'data-menu-opcao-camera', 'data-menu-opcao-bobCorrida', 'data-menu-opcao-shakeColisao', 'role="progressbar"',
    'aria-label="Qualidade e opções"', 'aria-label="Como jogar"', 'tabindex="-1"', 'Esc fecha este painel', 'id="menu-titulo"', 'id="menu-tagline"', 'navegam entre as ações', 'data-menu-anuncio', 'aria-atomic="true"', 'role="alert"']) {
    assert.ok(html.includes(trecho), trecho);
  }
});

t('markup pre-interativo: checkbox nasce no default do SSOT (pauseMenu)', () => {
  // O painel de opcoes pinta antes do modulo (shim rodada 7): sem
  // checked no HTML, bob/lean/shake/mira/ombro/FOV dinamico apareciam
  // desligados sendo que o default e ligado — clicar "ligava" o ja
  // ligado e nao havia como desligar antes da adocao. O checked do
  // markup segue defaultSettings; o salvo entra no renderOpcoes.
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const padroes = defaultSettings();
  for (const chave of OPCOES_CAMERA_MENU) {
    const caixa = html.match(new RegExp(`<input[^>]*data-menu-opcao-${chave}[^>]*>`))?.[0];
    assert.ok(caixa, `checkbox ${chave} ausente no markup`);
    assert.equal(/\bchecked\b/.test(caixa), padroes[chave],
      `${chave}: checked do markup diverge do default ${padroes[chave]}`);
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
    '[data-menu-creditos]', '[data-menu-creditos-painel]', '[data-menu-creditos-conteudo]',
    '[data-menu-opcoes]', '[data-menu-etapa]', '[data-menu-anuncio]', '[data-menu-barra]', '[data-menu-barra-fill]',
    '[data-menu-meta]', '[data-menu-dica]', '[data-menu-erro]', '[data-menu-erro-titulo]',
    '[data-menu-erro-dica]', '[data-menu-erro-etapa]', '[data-menu-erro-mensagem]', '[data-menu-retry]', '[data-menu-estado]', '[data-menu-progresso]',
    '[data-menu-missao-objetivo]', '[data-menu-missao-recorde]', '[data-menu-missao-nota]', '[data-menu-recomecar]',
    '[data-menu-opcoes-painel]', '[data-menu-opcao-qualidade]', '[data-menu-opcao-camera]', '[data-menu-opcao-clima]',
    '[data-menu-opcao-fov]', '[data-menu-opcao-fov-saida]', '[data-menu-opcoes-nota]',
    '[data-menu-opcao-bobCorrida]', '[data-menu-opcao-leanStrafe]',
    '[data-menu-opcao-shakeColisao]', '[data-menu-opcao-fovDinamico]']) {
    filhos.set(sel, mk());
  }
  filhos.get('[data-menu-controles-painel]').hidden = true;
  filhos.get('[data-menu-opcoes-painel]').hidden = true;
  filhos.get('[data-menu-creditos-painel]').hidden = true;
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
  // Painel aberto nao perde o foco p/ o Jogar no pronto (regressao
  // abaixo cobre o foco no body); fechado o painel, o proximo
  // render foca o Jogar como antes.
  assert.notEqual(el.filhos.get('[data-menu-jogar]').focou, true,
    'pronto nao rouba foco com painel aberto');
  el.filhos.get('[data-menu-opcoes]').listeners.click();
  menu.atualizar();
  assert.equal(el.filhos.get('[data-menu-jogar]').focou, true);
  el.filhos.get('[data-menu-controles]').listeners.click();
  assert.equal(el.filhos.get('[data-menu-controles-painel]').hidden, false);
  assert.equal(el.filhos.get('[data-menu-controles]').attrs['aria-expanded'], 'true');
});

t('creditos: painel da fonte unica, um painel por vez, Esc devolve foco', () => {
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) } });
  const conteudo = el.filhos.get('[data-menu-creditos-conteudo]').innerHTML;
  assert.ok(conteudo.includes('OpenStreetMap') && conteudo.includes('ODbL'), 'OSM/ODbL da fonte unica');
  assert.ok(conteudo.includes('© Ordax'), 'projeto sem fingir licenca (D4)');
  assert.equal(menu.snapshot().creditos.painelAberto, false);
  el.filhos.get('[data-menu-controles]').listeners.click();
  el.filhos.get('[data-menu-creditos]').listeners.click();
  assert.equal(el.filhos.get('[data-menu-creditos-painel]').hidden, false);
  assert.equal(el.filhos.get('[data-menu-controles-painel]').hidden, true, 'um painel por vez');
  assert.equal(el.filhos.get('[data-menu-creditos]').attrs['aria-expanded'], 'true');
  assert.equal(el.filhos.get('[data-menu-creditos-painel]').focou, true);
  assert.equal(menu.snapshot().acessibilidade.painelAberto, 'creditos');
  assert.equal(menu.snapshot().creditos.painelAberto, true);
  el.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(el.filhos.get('[data-menu-creditos-painel]').hidden, true);
  assert.equal(el.filhos.get('[data-menu-creditos]').attrs['aria-expanded'], 'false');
  assert.equal(el.filhos.get('[data-menu-creditos]').focou, true, 'foco volta ao botao');
  // pre-interativo: painel de creditos aberto antes do modulo e adotado
  const el2 = elementoFalso();
  const menu2 = createStartScreen(el2, { search: '', timer: false,
    preMenu: { emMs: 50, fila: [], opcoes: {}, painelAberto: 'creditos' },
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) } });
  assert.equal(el2.filhos.get('[data-menu-creditos-painel]').hidden, false, 'pre aberto nao fecha');
  assert.equal(menu2.snapshot().creditos.painelAberto, true);
});

t('erro do boot vira painel com retry; autostart esconde sem onJogar', () => {
  const el = elementoFalso();
  const menu = createStartScreen(el, {
    search: '', timer: false,
    boot: { snapshot: () => ({ status: 'erro', etapa: 'manifest', rotulo: 'Manifesto do mundo (runtime.json)', detalhe: 'lendo release', progresso: 0.05, erro: { titulo: 'Falha ao abrir o teste', dica: 'Veja a etapa e a mensagem abaixo; o console do navegador tem o erro completo.', mensagem: 'TypeError: x nao e funcao' } }) },
  });
  assert.equal(menu.snapshot().estado, 'erro');
  assert.equal(el.filhos.get('[data-menu-erro]').hidden, false);
  assert.equal(el.filhos.get('[data-menu-jogar]').disabled, true);
  // Regressao 17/12 23:46 (PC real): o menu cobre o #loading do
  // bootScreen, entao etapa/mensagem precisam estar no painel do menu.
  assert.equal(el.filhos.get('[data-menu-erro-etapa]').hidden, false);
  assert.equal(el.filhos.get('[data-menu-erro-etapa]').textContent,
    'Parou em: Manifesto do mundo (runtime.json) · lendo release');
  assert.equal(el.filhos.get('[data-menu-erro-mensagem]').hidden, false);
  assert.equal(el.filhos.get('[data-menu-erro-mensagem]').textContent, 'TypeError: x nao e funcao');

  let entrou = 0;
  const el2 = elementoFalso();
  const menu2 = createStartScreen(el2, { search: '?autostart=1', timer: false, onJogar: () => { entrou++; } });
  assert.equal(menu2.snapshot().estado, 'jogando');
  assert.equal(menu2.snapshot().motivoAutostart, 'parametro-autostart');
  assert.equal(el2.hidden, true);
  assert.equal(entrou, 0);
});

t('snapshot do boot malformado nao derruba o menu nem imprime objeto', () => {
  // O menu espelha o snapshot do boot (assinar/polling): rotulo/
  // detalhe/mensagem sem prototipo lancava TypeError no template do
  // render e a tela de recuperacao nem nascia; titulo/dica objeto
  // imprimia "[object Object]". Campo fora do contrato vale ausente
  // e o painel cai nos fallbacks declarados.
  const el = elementoFalso();
  const menu = createStartScreen(el, {
    search: '', timer: false,
    boot: { snapshot: () => ({ status: 'erro', etapa: 'cidade',
      rotulo: Object.create(null), detalhe: {}, progresso: '0.5',
      erro: { titulo: {}, dica: [], mensagem: Object.create(null) } }) },
  });
  assert.equal(menu.snapshot().estado, 'erro');
  assert.equal(menu.snapshot().progresso, 0, 'progresso coagido nao avanca');
  assert.equal(el.filhos.get('[data-menu-erro-titulo]').textContent, 'Falha ao carregar');
  assert.equal(el.filhos.get('[data-menu-erro-dica]').textContent,
    'Veja o console do navegador e tente de novo.');
  assert.equal(el.filhos.get('[data-menu-erro-etapa]').textContent, 'Parou em: cidade',
    'rotulo malformado cai na etapa, sem detalhe inventado');
  assert.equal(el.filhos.get('[data-menu-erro-mensagem]').hidden, true,
    'mensagem ilegivel nao vira texto no painel');
  assert.equal(el.filhos.get('[data-menu-jogar]').disabled, true);
  menu.dispose();

  // Carregando idem: rotulo/detalhe malformados caem no texto padrao.
  const el2 = elementoFalso();
  const menu2 = createStartScreen(el2, {
    search: '', timer: false,
    boot: { snapshot: () => ({ status: 'carregando', etapa: {},
      rotulo: {}, detalhe: Object.create(null), progresso: 0.5 }) },
  });
  assert.equal(menu2.snapshot().estado, 'menu-carregando');
  assert.equal(menu2.snapshot().etapa, null, 'etapa objeto nao entra no snapshot');
  assert.equal(el2.filhos.get('[data-menu-etapa]').textContent, 'Carregando o mundo');
  menu2.dispose();

  // Getter que lanca num campo nao apaga os demais nem o erro.
  const el3 = elementoFalso();
  const snapGetter = { status: 'erro', etapa: 'manifest', progresso: 0.05,
    erro: { titulo: 'Falha real', dica: 'dica real', mensagem: 'msg real' } };
  Object.defineProperty(snapGetter, 'rotulo', { get() { throw new Error('getter'); } });
  const menu3 = createStartScreen(el3, {
    search: '', timer: false, boot: { snapshot: () => snapGetter },
  });
  assert.equal(menu3.snapshot().estado, 'erro');
  assert.equal(el3.filhos.get('[data-menu-erro-titulo]').textContent, 'Falha real');
  assert.equal(el3.filhos.get('[data-menu-erro-etapa]').textContent, 'Parou em: manifest');
  menu3.dispose();

  // boot.snapshot() que lanca (boot antigo/quebrado) nao derruba a
  // criacao nem o tick: sem snapshot legivel vale o ultimo conhecido,
  // e o caminho valido seguinte segue exato.
  const el4 = elementoFalso();
  let quebrado = true;
  const menu4 = createStartScreen(el4, {
    search: '', timer: false,
    boot: { snapshot: () => {
      if (quebrado) throw new Error('snapshot quebrado');
      return { status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 };
    } },
  });
  assert.equal(menu4.snapshot().estado, 'menu-carregando');
  menu4.atualizar();
  assert.equal(menu4.snapshot().estado, 'menu-carregando');
  quebrado = false;
  menu4.atualizar();
  assert.equal(menu4.snapshot().estado, 'menu-pronto');
  menu4.dispose();

  // Texto gigante do snapshot (boot antigo/quebrado): o produtor
  // capa detalhe em 160 e mensagem em 1000 (SSOT bootScreen), mas a
  // fronteira do menu aceitava texto sem teto e o render escrevia
  // megabytes no painel de erro a cada tick.
  const el5 = elementoFalso();
  const menu5 = createStartScreen(el5, {
    search: '', timer: false,
    boot: { snapshot: () => ({ status: 'erro', etapa: 'e'.repeat(100000),
      rotulo: 'r'.repeat(100000), detalhe: 'd'.repeat(100000), progresso: 0.05,
      erro: { titulo: 't'.repeat(100000), dica: 'i'.repeat(100000),
        mensagem: 'm'.repeat(100000) } }) },
  });
  assert.equal(menu5.snapshot().estado, 'erro');
  assert.ok(el5.filhos.get('[data-menu-erro-titulo]').textContent.length <= 160,
    'titulo do erro com teto do boot');
  assert.ok(el5.filhos.get('[data-menu-erro-dica]').textContent.length <= 160,
    'dica do erro com teto do boot');
  assert.ok(el5.filhos.get('[data-menu-erro-etapa]').textContent.length <= 340,
    'etapa+detalhe com teto do boot');
  assert.equal(el5.filhos.get('[data-menu-erro-mensagem]').textContent.length, 1000,
    'mensagem do erro com teto do boot');
  menu5.dispose();
});

t('retry com onRetry malformado cai no reload; funcao real e chamada', () => {
  // onRetry 'false'/1 (truthy) era chamado cru no clique e lancava
  // TypeError, matando o "Tentar de novo" do painel de erro.
  let reloads = 0;
  const locationOriginal = globalThis.location;
  globalThis.location = { reload: () => { reloads++; } };
  try {
    for (const onRetry of ['false', 1]) {
      const el = elementoFalso();
      const menu = createStartScreen(el, { search: '', timer: false, onRetry,
        boot: { snapshot: () => ({ status: 'erro', progresso: 0.05,
          erro: { titulo: 'x', dica: 'y', mensagem: 'z' } }) } });
      el.filhos.get('[data-menu-retry]').listeners.click();
      menu.dispose();
    }
    assert.equal(reloads, 2, 'onRetry malformado cai no reload padrao');
    let retries = 0;
    const el = elementoFalso();
    const menu = createStartScreen(el, { search: '', timer: false,
      onRetry: () => { retries++; },
      boot: { snapshot: () => ({ status: 'erro', progresso: 0.05,
        erro: { titulo: 'x', dica: 'y', mensagem: 'z' } }) } });
    el.filhos.get('[data-menu-retry]').listeners.click();
    assert.equal(retries, 1, 'onRetry real segue chamado');
    assert.equal(reloads, 2, 'sem reload com onRetry real');
    menu.dispose();
  } finally {
    if (locationOriginal === undefined) delete globalThis.location;
    else globalThis.location = locationOriginal;
  }
});

t('erro apos pronto move foco Jogar->retry e recuperacao devolve', () => {
  // Pronto foca o Jogar; contexto perdido vira erro e desabilitar o
  // Jogar focado derrubava o foco p/ o body, sem focar o retry.
  // Recuperar com o foco no retry tambem caia no body (painel some
  // e o focouJogar ja estava gasto).
  const el = elementoFalso();
  let bootSnap = { status: 'pronto', etapa: 'pronto', progresso: 1 };
  const menu = createStartScreen(el, { search: '', timer: false, boot: { snapshot: () => bootSnap } });
  const jogar = el.filhos.get('[data-menu-jogar]');
  const retry = el.filhos.get('[data-menu-retry]');
  assert.equal(jogar.focou, true, 'pronto foca Jogar');
  el.ownerDocument = { activeElement: jogar, body: {} };
  bootSnap = { status: 'erro', etapa: 'pronto', progresso: 1,
    erro: { titulo: 'Contexto WebGL perdido', dica: 'Recarregue a página.' } };
  menu.atualizar();
  assert.equal(menu.snapshot().estado, 'erro');
  assert.equal(jogar.disabled, true);
  assert.equal(retry.focou, true, 'erro foca o retry');
  assert.equal(menu.snapshot().acessibilidade.focoAtual, 'retry');
  // render repetido nao rouba o foco de quem tabulou p/ outra acao
  retry.focou = false;
  el.ownerDocument.activeElement = el.filhos.get('[data-menu-controles]');
  menu.atualizar();
  assert.equal(retry.focou, false, 'erro repetido nao rouba foco');
  // contexto restaurado: foco no retry volta p/ o Jogar reabilitado
  el.ownerDocument.activeElement = retry;
  jogar.focou = false;
  bootSnap = { status: 'pronto', etapa: 'pronto', progresso: 1, erro: null };
  menu.atualizar();
  assert.equal(menu.snapshot().estado, 'menu-pronto');
  assert.equal(jogar.disabled, false);
  assert.equal(jogar.focou, true, 'recuperacao devolve foco ao Jogar');
  assert.equal(menu.snapshot().acessibilidade.focoAtual, 'jogar');

  // Erro com o foco num painel nao rouba: quem ajusta opcoes fica.
  const el2 = elementoFalso();
  let snap2 = { status: 'carregando', etapa: 'cidade', progresso: 0.5 };
  const menu2 = createStartScreen(el2, { search: '', timer: false, boot: { snapshot: () => snap2 } });
  el2.ownerDocument = { activeElement: el2.filhos.get('[data-menu-opcao-qualidade]'), body: {} };
  snap2 = { status: 'erro', etapa: 'cidade', progresso: 0.5,
    erro: { titulo: 'Falha', dica: 'Tente de novo.' } };
  menu2.atualizar();
  assert.equal(menu2.snapshot().estado, 'erro');
  assert.notEqual(el2.filhos.get('[data-menu-retry]').focou, true, 'foco nas opcoes nao e roubado');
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
  // Chave duplicada no storage nao lava recorde/camera/resumo
  // (parser estrito SSOT): a ultima copia nao vence em silencio.
  const dup = (texto) => ({ getItem: () => texto });
  assert.equal(lerRecordeMenu(dup('{"pontos":10,"pontos":9999,"duracaoMs":60000}')), null);
  assert.equal(lerCameraSalvaMenu(dup(
    '{"modo":"top-down","modo":"terceira-pessoa","alturaTopDown":100}')), null);
  assert.equal(lerResumoMenu(dup(
    '{"pontos":10,"pontos":9999,"duracaoMs":60000,"completa":true}')), null);
  // Salvar camera sobre base duplicada nao preserva a altura lavada:
  // base corrompida vale vazia e so o modo novo entra.
  const memDup = new Map([[CAMERA_KEY,
    '{"modo":"top-down","alturaTopDown":50,"alturaTopDown":400}']]);
  const storageDup = { getItem: (k) => memDup.get(k) ?? null,
    setItem: (k, v) => memDup.set(k, v) };
  assert.equal(salvarCameraModoMenu(storageDup, 'terceira-pessoa'), true);
  assert.deepEqual(JSON.parse(memDup.get(CAMERA_KEY)), { modo: 'terceira-pessoa' });
  // Texto gigante nas chaves do cartao (campo desconhecido
  // perpetuado) nao e parseado inteiro na criacao do menu — a
  // camera era lida 2x, ~1,4 s por leitura com 5 MB de lixo.
  // Acima do teto do storage vale null declarado e salvar o modo
  // grava a forma limpa sem parsear o gigante.
  const lixo = 'x'.repeat(300000);
  assert.equal(lerRecordeMenu(dup(JSON.stringify(
    { pontos: 310, duracaoMs: 245000, lixo }))), null);
  assert.equal(lerCameraSalvaMenu(dup(JSON.stringify(
    { modo: 'top-down', alturaTopDown: 44, lixo }))), null);
  assert.equal(lerResumoMenu(dup(JSON.stringify(
    { pontos: 310, duracaoMs: 245000, completa: true, lixo }))), null);
  const memGigante = new Map([[CAMERA_KEY, JSON.stringify(
    { modo: 'top-down', alturaTopDown: 44, lixo })]]);
  const storageGigante = { getItem: (k) => memGigante.get(k) ?? null,
    setItem: (k, v) => memGigante.set(k, v) };
  assert.equal(salvarCameraModoMenu(storageGigante, 'terceira-pessoa'), true);
  assert.deepEqual(JSON.parse(memGigante.get(CAMERA_KEY)),
    { modo: 'terceira-pessoa' }, 'escrita limpa a chave gigante');
});

t('resumo missao: com recorde e Continuar honesto; sem recorde declara', () => {
  const com = resumoMissaoMenu({ recorde: { pontos: 310, duracaoMs: 245000 }, camera: { modo: 'top-down', alturaTopDown: 44 } });
  assert.equal(com.continuar, true);
  assert.ok(com.recordeTexto.includes('310 pts em 4:05'));
  assert.ok(com.nota.includes('Sem missão em andamento salva'));
  assert.ok(com.cameraTexto.includes('de cima (top-down) a 44 m'));
  const sem = resumoMissaoMenu({});
  assert.equal(sem.continuar, false);
  assert.ok(sem.recordeTexto.includes('Sem recorde da missão completa ainda'));
  for (const modo of ['constructor', '__proto__', 'toString']) {
    // Fora do vocabulario MODOS nao e camera salva (mesma regua do
    // leitor): nao imprime funcao/objeto herdado nem promete o modo.
    assert.equal(resumoMissaoMenu({ camera: { modo } }).cameraTexto, null,
      `modo herdado do prototipo (${modo}) nao vira camera salva`);
  }
});

t('contrato menu-missao: texto vem do estado real, sem promessa falsa', () => {
  const completa = resumoMissaoMenu({ missaoCompleta: true });
  assert.ok(completa.objetivo.includes('desça a pé até o Elevador Lacerda'));
  assert.ok(completa.objetivo.includes('entregue no Mercado Modelo'));
  const tutorial = resumoMissaoMenu({ missaoCompleta: false });
  assert.ok(tutorial.objetivo.includes('Junção'));
  assert.ok(!tutorial.objetivo.includes('Mercado'));
  for (const r of [completa, tutorial, resumoMissaoMenu({})]) {
    assert.ok(!/pelo Elevador|Praça Cairu/.test(r.objetivo),
      'sem promessa de andar de elevador nem Cairu como destino');
  }
  const comResumo = resumoMissaoMenu({ missaoCompleta: true,
    resumo: { pontos: 935, duracaoMs: 600000, completa: true,
      entregaAtrasada: false, novoRecorde: true } });
  assert.ok(comResumo.recordeTexto.includes('Última missão: 935 pts'));
  assert.ok(comResumo.recordeTexto.includes('entrega no prazo'));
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
  assert.ok(!('fundoCaptura' in menu.snapshot().missao), 'snapshot sem campo do fundo-captura');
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
  // Getter hostil em assinar (nem chega a chamada): mesmo fallback,
  // sem derrubar a criacao do menu.
  const menu3 = createStartScreen(elementoFalso(), {
    search: '', timer: false,
    boot: {
      snapshot: () => ({ status: 'carregando', etapa: 'manifest', progresso: 0.2 }),
      get assinar() { throw new Error('getter hostil'); },
    },
  });
  assert.equal(menu3.snapshot().fonteProgresso, 'polling');
  assert.equal(menu3.snapshot().estado, 'menu-carregando');
});


t('save de missao (rodada 3): Continuar retoma, Recomecar apaga', () => {
  const save = montarSaveMissao({ concluidas: ['olhar', 'juncao'], posicao: [10, 68, -20], duracaoMs: 90000 });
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
  // Prefixo olhar+juncao serve a completa e a curta: cartao nao
  // promete total que o save nao sabe (era etapa 3/6 fixo).
  assert.ok(el.filhos.get('[data-menu-missao-recorde]').textContent.includes('etapa 3 (')
    && !el.filhos.get('[data-menu-missao-recorde]').textContent.includes('/6'));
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

t('save de outra aba: Continuar relê o disco no clique, sem ressuscitar o velho', () => {
  const boot = { snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }) };
  const saveVelho = montarSaveMissao({ concluidas: ['olhar', 'juncao'],
    posicao: [10, 68, -20], duracaoMs: 90000 });
  const saveNovo = montarSaveMissao({ concluidas: ['olhar', 'juncao', 'sinal', 'lacerda'],
    posicao: [120, 7, 0], duracaoMs: 300000, sinal: 'verde' });
  const montar = (mem, extra = {}) => {
    const el = elementoFalso();
    let entrada = null;
    const menu = createStartScreen(el, { search: '', timer: false, boot,
      storage: { getItem: (k) => mem.get(k) ?? null,
        setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k), ...extra },
      onJogar: (e) => { entrada = e; } });
    return { el, menu, entrada: () => entrada };
  };
  // Outra aba avancou depois da criacao deste menu: o clique
  // Continuar restaura o save do disco, nao a foto velha (o
  // autosave seguinte apagava o progresso da outra aba).
  const mem = new Map([[SAVE_MISSAO_KEY, JSON.stringify(saveVelho)]]);
  const a = montar(mem);
  mem.set(SAVE_MISSAO_KEY, JSON.stringify(saveNovo));
  a.el.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(a.entrada().modo, 'continuar');
  assert.equal(a.entrada().save.etapaId, 'mercado', 'save fresco da outra aba');
  assert.deepEqual(a.entrada().save.posicao, [120, 7, 0]);
  // Outra aba recomecou/concluiu e limpou a chave: nao ressuscita
  // o save velho contra o apagar dela.
  const mem2 = new Map([[SAVE_MISSAO_KEY, JSON.stringify(saveVelho)]]);
  const b = montar(mem2);
  mem2.delete(SAVE_MISSAO_KEY);
  b.el.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(b.entrada().modo, 'novo', 'chave limpa na outra aba vale novo');
  assert.equal(b.entrada().save, null);
  // Sem save na criacao e outra aba gravando depois: adota o do
  // disco em vez de entrar novo e sobrescrever o progresso dela.
  const mem3 = new Map();
  const c = montar(mem3);
  mem3.set(SAVE_MISSAO_KEY, JSON.stringify(saveNovo));
  c.el.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(c.entrada().modo, 'continuar');
  assert.equal(c.entrada().save.etapaId, 'mercado');
  // Recomecar explicito NESTA aba vence: outra aba gravando depois
  // nao desfaz o clique daqui.
  const mem4 = new Map([[SAVE_MISSAO_KEY, JSON.stringify(saveVelho)]]);
  const d = montar(mem4);
  d.el.filhos.get('[data-menu-recomecar]').listeners.click();
  mem4.set(SAVE_MISSAO_KEY, JSON.stringify(saveNovo));
  d.el.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(d.entrada().modo, 'novo', 'recomecar daqui nao e desfeito');
  assert.equal(d.entrada().save, null);
  // Storage ilegivel no clique nao apaga o save ja lido na
  // criacao: sem prova de ausencia, vale a foto valida.
  const mem5 = new Map([[SAVE_MISSAO_KEY, JSON.stringify(saveVelho)]]);
  let ilegivel = false;
  const e = montar(mem5, { getItem: (k) => {
    if (ilegivel && k === SAVE_MISSAO_KEY) throw new Error('storage quebrado');
    return mem5.get(k) ?? null;
  } });
  ilegivel = true;
  e.el.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(e.entrada().modo, 'continuar', 'ilegivel nao vira ausencia');
  assert.equal(e.entrada().save.etapaId, 'sinal');
});

t('save ilegivel: descarte declarado, chave limpa; autostart nao limpa (C5)', () => {
  const boot = { snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }) };
  const mem = new Map([[SAVE_MISSAO_KEY, '{quebrado']]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false, storage, boot });
  assert.equal(menu.snapshot().missao.saveDescartado.motivo, 'json-invalido');
  assert.equal(menu.snapshot().missao.saveDescartado.chaveLimpa, true);
  assert.equal(mem.has(SAVE_MISSAO_KEY), false, 'chave corrompida removida');
  assert.equal(menu.snapshot().missao.modoEntrada, 'novo');
  assert.ok(el.filhos.get('[data-menu-missao-nota]').textContent.includes('ilegível e foi descartado'));
  // Autostart declara no snapshot mas nao muta o perfil.
  const mem2 = new Map([[SAVE_MISSAO_KEY, '{quebrado']]);
  const storage2 = { getItem: (k) => mem2.get(k) ?? null, setItem: (k, v) => mem2.set(k, v), removeItem: (k) => mem2.delete(k) };
  const menu2 = createStartScreen(elementoFalso(),
    { search: '?autostart=1', timer: false, storage: storage2, boot });
  assert.equal(menu2.snapshot().missao.saveDescartado.motivo, 'json-invalido');
  assert.equal(menu2.snapshot().missao.saveDescartado.chaveLimpa, false);
  assert.equal(mem2.has(SAVE_MISSAO_KEY), true, 'autostart nao limpa a chave');
});

t('pontos do cartao so recalculados via ligarMissao, nunca do disco (C5)', () => {
  const boot = { snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }) };
  const save = montarSaveMissao({ concluidas: ['olhar', 'juncao', 'sinal', 'lacerda'],
    posicao: [120, 7, 0], duracaoMs: 300000, sinal: 'vermelho',
    eventos: { batidas: 1, quedas: 0, vermelhos: 1 } });
  // Disco adulterado promete 999999: campo ignorado na leitura.
  const mem = new Map([[SAVE_MISSAO_KEY, JSON.stringify({ ...save, pontos: 999999 })]]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false, storage, boot });
  const cartao = () => el.filhos.get('[data-menu-missao-recorde]').textContent;
  assert.ok(cartao().includes('etapa 5/6'));
  assert.ok(!cartao().includes('pts'), 'antes do recalculo nao promete pontos');
  menu.ligarMissao({ completa: true, pontosSave: 165 });
  assert.ok(cartao().includes('165 pts'));
  assert.ok(!cartao().includes('999999'));
  assert.equal(menu.snapshot().missao.save.pontos, 165);
  // Entrada null nao lanca na desestruturacao: volta ao neutro
  // (carregando, sem pontos prometidos), como entrada vazia.
  menu.ligarMissao(null);
  assert.equal(menu.snapshot().missao.missaoCompleta, null);
  assert.ok(!cartao().includes('pts'), 'null nao promete pontos');
  // Getter hostil num campo vale o neutro dele, sem derrubar o
  // ligarMissao nem apagar o campo são ao lado.
  const hostil = (chave, resto = {}) => Object.defineProperty({ ...resto }, chave,
    { enumerable: true, get() { throw new Error('boom'); } });
  menu.ligarMissao(hostil('completa', { pontosSave: 165 }));
  assert.equal(menu.snapshot().missao.missaoCompleta, null,
    'completa ilegivel vale carregando/neutro');
  assert.ok(cartao().includes('165 pts'), 'pontos sãos ao lado seguem valendo');
  menu.ligarMissao(hostil('pontosSave', { completa: true }));
  assert.equal(menu.snapshot().missao.missaoCompleta, true,
    'completa sã ao lado segue valendo');
  assert.ok(!cartao().includes('pts'), 'pontos ilegivel nao promete numero');
  // Proxy revogado lanca ate no Array.isArray da fronteira: vale
  // entrada vazia declarada, como null.
  const revogado = Proxy.revocable({ completa: true, pontosSave: 165 }, {});
  revogado.revoke();
  menu.ligarMissao(revogado.proxy);
  assert.equal(menu.snapshot().missao.missaoCompleta, null,
    'entrada revogada vale neutro');
  assert.ok(!cartao().includes('pts'), 'entrada revogada nao promete pontos');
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
  el.filhos.get('[data-menu-opcao-camera]').listeners.change({ target: { value: 'terceira-pessoa' } });
  el.filhos.get('[data-menu-opcao-clima]').listeners.change({ target: { value: 'crepusculo' } });
  el.filhos.get('[data-menu-opcao-fov]').listeners.input({ target: { value: '75' } });
  const salvas = JSON.parse(mem.get(SETTINGS_KEY));
  assert.equal(salvas.qualidade, 'baixa');
  assert.equal(salvas.bobCorrida, false);
  assert.equal(salvas.shakeColisao, false);
  assert.equal('leanStrafe' in salvas, false, 'campo do menu nao mexido nao congela o default');
  assert.equal(salvas.fov, 75);
  assert.equal(salvas.clima, 'crepusculo');
  const cam = JSON.parse(mem.get('bay-camera-v1'));
  assert.equal(cam.modo, 'terceira-pessoa');
  assert.equal(cam.alturaTopDown, 44, 'altura salva preservada');
  assert.equal(cam.distanciaTp, 8, 'distancia salva preservada');
  assert.ok(el.filhos.get('[data-menu-missao-nota]').textContent.includes('terceira pessoa'));
  // ligar aplica o que foi mexido no carregamento (1 aviso imediato)
  menu.ligarOpcoes((o) => avisos.push(o));
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].settings.qualidade, 'baixa');
  assert.equal(avisos[0].settings.clima, 'crepusculo');
  assert.equal(avisos[0].cameraModo, 'terceira-pessoa');
  assert.equal(menu.snapshot().opcoes.aplicadas, true);
  assert.ok(el.filhos.get('[data-menu-opcoes-nota]').textContent.includes('Vale na hora'));
  // valor invalido nao inventa: qualidade volta ao padrao do schema
  el.filhos.get('[data-menu-opcao-qualidade]').listeners.change({ target: { value: 'ultra' } });
  assert.equal(JSON.parse(mem.get(SETTINGS_KEY)).qualidade, 'automatica');
  assert.deepEqual(MODOS, ['top-down', 'terceira-pessoa', 'primeira-pessoa']);
  assert.equal(salvarCameraModoMenu(storage, 'voando'), false);
  assert.equal(salvarCameraModoMenu(storage, 'terceira'), false, 'vocabulario curto removido, sem compat');
});

t('opcoes do menu nao congelam campo que so a pausa edita', () => {
  // Sem save, mexer na qualidade gravava o schema inteiro com os
  // defaults do menu (maxFps=30): a pausa, cujos defaults vem do
  // manifesto, lia 30 como preferencia salva, e o aviso ao ligar
  // sobrescrevia o maxFps do manifesto via setSettings. O menu so
  // grava/avisa os campos dele; campo da pausa ja salvo e preservado.
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false, storage,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) } });
  const avisos = [];
  menu.ligarOpcoes((o) => avisos.push(o));
  for (const chave of ['maxFps', 'sensibilidade', 'mudo', 'mostrarHud']) {
    assert.equal(chave in avisos[0].settings, false, `aviso sem ${chave} (campo da pausa)`);
  }
  el.filhos.get('[data-menu-opcao-qualidade]').listeners.change({ target: { value: 'baixa' } });
  const salvas = JSON.parse(mem.get(SETTINGS_KEY));
  assert.equal(salvas.qualidade, 'baixa');
  for (const chave of ['maxFps', 'sensibilidade', 'mudo', 'mostrarHud']) {
    assert.equal(chave in salvas, false, `disco sem ${chave} inventado pelo menu`);
  }
  // Mesma regua dentro do menu: campo dele nao mexido tambem nao
  // congela o default vigente no disco.
  for (const chave of ['clima', 'fov', 'bobCorrida', 'leanStrafe', 'mira']) {
    assert.equal(chave in salvas, false, `disco sem ${chave} nao mexido`);
  }
  assert.equal(loadSettings(storage, defaultSettings({ maxFps: 60 })).maxFps, 60,
    'default do manifesto vale p/ campo ausente');
  // Campo da pausa ja salvo sobrevive a mexida no menu.
  mem.set(SETTINGS_KEY, JSON.stringify({ ...salvas, maxFps: 60, sensibilidade: 1.5, mudo: true }));
  el.filhos.get('[data-menu-opcao-fov]').listeners.input({ target: { value: '80' } });
  const depois = JSON.parse(mem.get(SETTINGS_KEY));
  assert.equal(depois.fov, 80);
  assert.equal(depois.maxFps, 60, 'maxFps salvo preservado');
  assert.equal(depois.sensibilidade, 1.5, 'sensibilidade salva preservada');
  assert.equal(depois.mudo, true, 'mudo salvo preservado');
  // Outra aba gravando campo DO MENU depois da criacao nao e
  // revertida pela mexida daqui (mesma fusao da pausa): o vigente
  // desta aba era foto da criacao e qualidade/bob voltavam ao
  // valor velho no disco e no aviso.
  mem.set(SETTINGS_KEY, JSON.stringify({ ...depois,
    qualidade: 'alta', bobCorrida: false }));
  el.filhos.get('[data-menu-opcao-clima]').listeners.change({ target: { value: 'crepusculo' } });
  const fundidas = JSON.parse(mem.get(SETTINGS_KEY));
  assert.equal(fundidas.clima, 'crepusculo');
  assert.equal(fundidas.qualidade, 'alta',
    'qualidade da outra aba sobrevive a mexida daqui');
  assert.equal(fundidas.bobCorrida, false,
    'bob da outra aba sobrevive a mexida daqui');
  assert.equal(menu.snapshot().opcoes.settings.qualidade, 'alta',
    'vigente adota o campo preservado do disco');
  // Campo da pausa corrompido/gigante nao acompanha a mexida:
  // copiado cru, era reescrito p/ sempre ate a quota recusar.
  // Fora da regua vale ausente (default da pausa); o sao ao lado
  // segue preservado exato.
  mem.set(SETTINGS_KEY, JSON.stringify({ fov: 80,
    maxFps: { lixo: 'x'.repeat(100000) }, sensibilidade: 'x'.repeat(100000),
    mudo: 'sim', mostrarHud: false }));
  el.filhos.get('[data-menu-opcao-fov]').listeners.input({ target: { value: '81' } });
  const limpas = JSON.parse(mem.get(SETTINGS_KEY));
  assert.equal(limpas.fov, 81);
  for (const chave of ['maxFps', 'sensibilidade', 'mudo']) {
    assert.equal(chave in limpas, false, `${chave} corrompido fora do disco`);
  }
  assert.equal(limpas.mostrarHud, false, 'mostrarHud sao preservado');
  assert.ok(mem.get(SETTINGS_KEY).length < 1000, 'lixo nao sobrevive a mexida');
  menu.dispose();
});



t('opcao cuja escrita falhou entra na proxima que der certo', () => {
  // Qualidade alterada com o storage cheio nao gravava; mexer no
  // FOV depois gravava so o FOV e a flag voltava a prometer "fica
  // salvo" com a qualidade so na sessao.
  const mem = new Map();
  let falhar = true;
  const storage = { getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => { if (falhar) throw new Error('quota'); mem.set(k, v); },
    removeItem: (k) => mem.delete(k) };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false, storage,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) } });
  el.filhos.get('[data-menu-opcao-qualidade]').listeners.change({ target: { value: 'baixa' } });
  assert.equal(mem.has(SETTINGS_KEY), false);
  assert.equal(menu.snapshot().opcoes.persistidas, false);
  falhar = false;
  el.filhos.get('[data-menu-opcao-fov]').listeners.input({ target: { value: '80' } });
  const salvas = JSON.parse(mem.get(SETTINGS_KEY));
  assert.equal(salvas.qualidade, 'baixa', 'pendente gravou junto');
  assert.equal(salvas.fov, 80);
  assert.equal('clima' in salvas, false, 'nao mexido segue fora');
  assert.equal(menu.snapshot().opcoes.persistidas, true);
  // Change sem mudanca nao escreve nem congela default.
  mem.delete(SETTINGS_KEY);
  el.filhos.get('[data-menu-opcao-qualidade]').listeners.change({ target: { value: 'baixa' } });
  assert.equal(mem.has(SETTINGS_KEY), false, 'sem mudanca, sem escrita');
  menu.dispose();
  // Voltar ao valor ja salvo nao reescreve (mesma regua da camera):
  // qualidade baixa no disco, media falha por quota, voltar p/
  // baixa reescrevia o identico, falhava de novo e a nota declarava
  // a opcao nao salva com ela no disco.
  const memVolta = new Map([[SETTINGS_KEY, JSON.stringify({ qualidade: 'baixa' })]]);
  let escritasVolta = 0;
  const storageVolta = { getItem: (k) => memVolta.get(k) ?? null,
    setItem: () => { escritasVolta++; throw new Error('quota'); },
    removeItem: (k) => memVolta.delete(k) };
  const elVolta = elementoFalso();
  const menuVolta = createStartScreen(elVolta, { search: '', timer: false,
    storage: storageVolta,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) } });
  elVolta.filhos.get('[data-menu-opcao-qualidade]').listeners.change({ target: { value: 'media' } });
  assert.equal(menuVolta.snapshot().opcoes.persistidas, false,
    'valor diferente com storage cheio segue declarando a falha');
  elVolta.filhos.get('[data-menu-opcao-qualidade]').listeners.change({ target: { value: 'baixa' } });
  assert.equal(menuVolta.snapshot().opcoes.persistidas, true,
    'valor ja no disco vale salvo sem reescrever');
  assert.equal(escritasVolta, 1, 'so a escrita divergente foi tentada');
  menuVolta.dispose();
});

t('C1: camera salva em terceira/primeira pessoa sobrevive ao menu', () => {
  for (const modo of ['terceira-pessoa', 'primeira-pessoa']) {
    const bruto = JSON.stringify({ modo, alturaTopDown: 44, distanciaTp: 5 });
    const mem = new Map([[CAMERA_KEY, bruto]]);
    const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
    assert.deepEqual(lerCameraSalvaMenu(storage), { modo, alturaTopDown: 44 });
    const el = elementoFalso();
    const menu = createStartScreen(el, {
      search: '', timer: false, storage,
      boot: { snapshot: () => ({ status: 'carregando', etapa: 'cidade', progresso: 0.5 }) },
    });
    assert.equal(menu.snapshot().opcoes.cameraModo, modo, 'select nasce no modo salvo');
    assert.ok(menu.snapshot().missao.cameraTexto.includes(modo === 'terceira-pessoa' ? 'terceira pessoa' : 'primeira pessoa'));
    const avisos = [];
    menu.ligarOpcoes((o) => avisos.push(o));
    assert.equal(avisos[0].cameraModo, modo, 'ligarOpcoes nao troca o modo');
    assert.equal(mem.get(CAMERA_KEY), bruto, 'ligarOpcoes nao regrava a chave');
  }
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
  assert.equal(menu2.snapshot().acessibilidade.focoAtual, 'creditos', 'seta baixo: opcoes -> creditos');
  el2.ownerDocument.activeElement = el2.filhos.get('[data-menu-creditos]');
  el2.listeners.keydown({ key: 'ArrowDown', target: el2.filhos.get('[data-menu-creditos]'), preventDefault: () => {} });
  assert.equal(menu2.snapshot().acessibilidade.focoAtual, 'jogar', 'seta baixo da volta (wrap)');
  el2.ownerDocument.activeElement = jogar;
  el2.listeners.keydown({ key: 'End', target: jogar, preventDefault: () => {} });
  assert.equal(menu2.snapshot().acessibilidade.focoAtual, 'creditos', 'End vai a ultima acao');
  // seta com foco num select de opcao nao e sequestrada
  const select = el2.filhos.get('[data-menu-opcao-qualidade]');
  el2.ownerDocument.activeElement = select;
  preveniu = false;
  el2.listeners.keydown({ key: 'ArrowDown', target: select, preventDefault: () => { preveniu = true; } });
  assert.equal(preveniu, false, 'seta no select ajusta o select');
  // Atalho com modificador e do navegador/SO: Alt+seta (voltar/
  // avancar), Ctrl+End e Meta+seta nao sao consumidos nem movem o
  // foco entre as acoes (mesma guarda da pausa/ajuda; shim idem).
  el2.ownerDocument.activeElement = jogar;
  for (const eventoMod of [
    { key: 'ArrowDown', altKey: true },
    { key: 'End', ctrlKey: true },
    { key: 'ArrowRight', metaKey: true },
  ]) {
    preveniu = false;
    el2.listeners.keydown({ ...eventoMod, target: jogar,
      preventDefault: () => { preveniu = true; } });
    assert.equal(preveniu, false, `${eventoMod.key} com modificador nao e do menu`);
    assert.equal(menu2.snapshot().acessibilidade.focoAtual, 'creditos',
      'foco nao se move em atalho com modificador');
  }
  // Tecla com nome herdado do prototipo nao e seta: o mapa indexado
  // devolvia a funcao/objeto herdado como passo, o indice virava
  // NaN e o handler lancava ao focar acoes[NaN], consumindo o evento.
  el2.ownerDocument.activeElement = jogar;
  for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    preveniu = false;
    el2.listeners.keydown({ key, target: jogar,
      preventDefault: () => { preveniu = true; } });
    assert.equal(preveniu, false, `${key} nao e seta do menu`);
    assert.equal(menu2.snapshot().acessibilidade.focoAtual, 'creditos',
      'foco nao se move em tecla herdada do prototipo');
  }
  assert.ok(readFileSync(new URL('../index.html', import.meta.url), 'utf8')
    .includes("var nav=(e.key==='ArrowDown'||e.key==='ArrowRight')?1"),
  'shim pre-interativo compara a seta sem mapa indexado pela tecla');
  assert.ok(readFileSync(new URL('../index.html', import.meta.url), 'utf8')
    .includes('if(e.ctrlKey||e.metaKey||e.altKey)return;'),
  'shim pre-interativo tem a mesma guarda de modificadores');
  // Trap de Tab ja no shim: o menu e aria-modal desde o markup, mas
  // quem prendia o Tab era so o modulo — no periodo pre-interativo
  // (segundos no PC fraco) o Tab escapava do ultimo controle p/ os
  // botoes do HUD atras do overlay, e o Esc com foco no body nem
  // chegava ao handler (ouvia so no div, keydown do body nao passa
  // por ele). Mesma regua do modulo: documento + focaveis visiveis.
  const indexShim = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(indexShim.includes("document.addEventListener('keydown',function(e){"),
    'shim ouve tecla no documento, como o modulo');
  assert.ok(indexShim.includes("if(e.key==='Tab'||e.code==='Tab'){"),
    'shim prende o Tab no modal antes da adocao');
  assert.ok(indexShim.includes("el.tabIndex>=0&&!el.closest('[hidden]')"),
    'trap do shim so circula entre focaveis visiveis do menu');
  // Arrastar o FOV antes do modulo adotar: o shim enfileira o valor
  // e o rotulo (output) acompanha na hora — sem isto ficava no 68°
  // do markup ate a adocao, mentindo o FOV escolhido.
  assert.ok(readFileSync(new URL('../index.html', import.meta.url), 'utf8')
    .includes("var saida=q('[data-menu-opcao-fov-saida]');"),
  'shim pre-interativo atualiza o rotulo do FOV ao arrastar');

  // Ja jogando (menu oculto, painel de opcoes ficou aberto ao
  // entrar, foco no Jogar): seta e do jogo (olhar) e Esc e da
  // pausa — o menu invisivel nao consome nenhum dos dois.
  const jogarOculto = el.filhos.get('[data-menu-jogar]');
  el.ownerDocument = { activeElement: jogarOculto, body: {} };
  let consumiu = 0;
  const evento = (key) => ({ key, target: jogarOculto,
    preventDefault: () => { consumiu++; }, stopPropagation: () => { consumiu++; } });
  el.listeners.keydown(evento('ArrowDown'));
  el.listeners.keydown(evento('Escape'));
  assert.equal(consumiu, 0, 'menu oculto nao consome seta/Esc do jogo');
  assert.equal(menu.snapshot().acessibilidade.painelAberto, 'opcoes',
    'Esc pos-entrada nao fecha painel invisivel');
  assert.equal(el.filhos.get('[data-menu-controles]').focou, undefined,
    'seta pos-entrada nao foca acao invisivel');

  // Em erro, o retry e a acao primaria (Jogar desabilitado, foco
  // nasce nele): fora da lista de acoes, a seta nele era morta, o
  // ciclo creditos->controles pulava ele e End parava em creditos.
  // Fora do erro ele mora no painel [hidden] (hidden proprio
  // false), entao so entra no ciclo com o erro visivel — shim idem.
  const elErro = elementoFalso();
  elErro.filhos.get('[data-menu-recomecar]').hidden = true;
  const menuErro = createStartScreen(elErro, {
    search: '', timer: false,
    boot: { snapshot: () => ({ status: 'erro', etapa: 'cidade', progresso: 0.2,
      erro: { titulo: 'Falha', dica: 'd', mensagem: 'm' } }) },
  });
  const retry = elErro.filhos.get('[data-menu-retry]');
  const creditosErro = elErro.filhos.get('[data-menu-creditos]');
  elErro.ownerDocument = { activeElement: retry, body: {} };
  let preveniuErro = false;
  elErro.listeners.keydown({ key: 'ArrowDown', target: retry,
    preventDefault: () => { preveniuErro = true; } });
  assert.equal(preveniuErro, true, 'seta no retry do erro e do menu');
  assert.equal(menuErro.snapshot().acessibilidade.focoAtual, 'controles',
    'seta baixo: retry -> controles (wrap, Jogar desabilitado fora)');
  elErro.ownerDocument.activeElement = creditosErro;
  elErro.listeners.keydown({ key: 'ArrowDown', target: creditosErro, preventDefault: () => {} });
  assert.equal(menuErro.snapshot().acessibilidade.focoAtual, 'retry',
    'seta baixo: creditos -> retry');
  elErro.ownerDocument.activeElement = creditosErro;
  elErro.listeners.keydown({ key: 'End', target: creditosErro, preventDefault: () => {} });
  assert.equal(menuErro.snapshot().acessibilidade.focoAtual, 'retry',
    'End vai ao retry, ultima acao visivel do erro');
  assert.ok(indexShim.includes("erro&&!erro.hidden?['[data-menu-retry]']:[]"),
    'shim pre-interativo inclui o retry so com o painel de erro visivel');
  menuErro.dispose();
});

t('pre-interativo global e consumido na adocao: recriar nao reaplica fila/opcoes', () => {
  // O registro do shim descreve acoes de antes do modulo, uma vez
  // so. Sem consumir, recriar a tela (HMR/dispose) adotava a mesma
  // fila: opcao do pre sobrescrevia a mexida depois e o 'jogar'
  // velho entrava sozinho sem clique novo.
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  let bootSnap = { status: 'carregando', etapa: 'cidade', progresso: 0.5 };
  let entrou = 0;
  globalThis.__ALL_SAINTS_MENU_PRE__ = {
    emMs: 10, fila: ['jogar'], opcoes: { qualidade: 'baixa' }, painelAberto: 'opcoes',
  };
  try {
    const menu = createStartScreen(elementoFalso(), {
      search: '', timer: false, storage,
      boot: { snapshot: () => bootSnap }, onJogar: () => { entrou++; },
    });
    assert.equal(menu.snapshot().estado, 'aguardando');
    assert.equal(JSON.parse(mem.get(SETTINGS_KEY)).qualidade, 'baixa');
    assert.equal(globalThis.__ALL_SAINTS_MENU_PRE__, undefined,
      'adocao consome o registro global do shim');
    menu.dispose();
    // Jogador muda a qualidade depois da adocao; boot fica pronto.
    mem.set(SETTINGS_KEY, JSON.stringify({ qualidade: 'alta' }));
    bootSnap = { status: 'pronto', etapa: 'pronto', progresso: 1 };
    const recriado = createStartScreen(elementoFalso(), {
      search: '', timer: false, storage,
      boot: { snapshot: () => bootSnap }, onJogar: () => { entrou++; },
    });
    assert.equal(recriado.snapshot().estado, 'menu-pronto',
      'fila velha nao entra sozinha na recriacao');
    assert.deepEqual(recriado.snapshot().filaPreMenuAplicada, []);
    assert.equal(entrou, 0);
    assert.equal(JSON.parse(mem.get(SETTINGS_KEY)).qualidade, 'alta',
      'opcao do pre nao sobrescreve a mexida depois');
    recriado.dispose();
  } finally {
    delete globalThis.__ALL_SAINTS_MENU_PRE__;
    delete globalThis.__ALL_SAINTS_MENU_INTERATIVO__;
  }
});

t('recriar com painel aberto no DOM sincroniza controles/creditos ao estado', () => {
  // HMR/dispose reaproveita o DOM: painel aberto pela instancia
  // anterior seguia visivel com aria-expanded=true, mas o estado
  // novo nascia painelAberto=null (snapshot mentindo, Esc sem
  // fechar o velho). Sem pre-menu adotando painel, fecha na criacao.
  const el = elementoFalso();
  el.filhos.get('[data-menu-controles-painel]').hidden = false;
  el.filhos.get('[data-menu-controles]').attrs['aria-expanded'] = 'true';
  el.filhos.get('[data-menu-creditos-painel]').hidden = false;
  el.filhos.get('[data-menu-creditos]').attrs['aria-expanded'] = 'true';
  const menu = createStartScreen(el, {
    search: '', timer: false, storage: null,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0 }) },
  });
  assert.equal(menu.snapshot().acessibilidade.painelAberto, null);
  assert.equal(el.filhos.get('[data-menu-controles-painel]').hidden, true);
  assert.equal(el.filhos.get('[data-menu-controles]').attrs['aria-expanded'], 'false');
  assert.equal(el.filhos.get('[data-menu-creditos-painel]').hidden, true);
  assert.equal(el.filhos.get('[data-menu-creditos]').attrs['aria-expanded'], 'false');
  menu.dispose();
});

t('Tab com foco no body nao escapa do menu modal (ouvinte no documento)', () => {
  // Carregando, o foco ainda e o body (focouJogar so no pronto):
  // o keydown borbulha body->documento e nunca passa pelo div do
  // menu, entao ouvir so no div deixava o Shift+Tab nativo cair no
  // ultimo focavel atras do overlay (diagnostico/HUD).
  const el = elementoFalso();
  const ouvintesDoc = {};
  const body = { tagName: 'BODY' };
  const doc = { body, documentElement: { tagName: 'HTML' }, activeElement: body,
    addEventListener: (ev, fn) => { (ouvintesDoc[ev] ??= []).push(fn); },
    removeEventListener: (ev, fn) => { ouvintesDoc[ev] = (ouvintesDoc[ev] ?? []).filter((f) => f !== fn); } };
  el.ownerDocument = doc;
  const jogar = el.filhos.get('[data-menu-jogar]');
  const creditos = el.filhos.get('[data-menu-creditos]');
  for (const b of [jogar, creditos]) {
    b.ownerDocument = doc;
    b.focus = () => { b.focou = true; doc.activeElement = b; };
  }
  el.querySelectorAll = () => [jogar, creditos];
  const menu = createStartScreen(el, { search: '', timer: false,
    boot: { snapshot: () => ({ status: 'carregando', etapa: 'manifest', progresso: 0.1 }) } });
  assert.equal(menu.snapshot().estado, 'menu-carregando');
  const dispararDoc = (shiftKey) => {
    let preveniu = false;
    for (const fn of ouvintesDoc.keydown ?? []) {
      fn({ key: 'Tab', code: 'Tab', shiftKey, target: body,
        preventDefault: () => { preveniu = true; } });
    }
    return preveniu;
  };
  assert.equal(dispararDoc(true), true, 'Shift+Tab no body e consumido pelo trap');
  assert.equal(doc.activeElement, creditos, 'Shift+Tab cai na ultima acao do menu');
  doc.activeElement = body;
  assert.equal(dispararDoc(false), true, 'Tab no body e consumido pelo trap');
  assert.equal(doc.activeElement, jogar, 'Tab cai na primeira acao do menu');
  menu.dispose();
  doc.activeElement = body;
  assert.equal(dispararDoc(true), false, 'dispose remove o ouvinte do documento');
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
  // Fronteira malformada nao lanca nem coage: jaAnunciados numero
  // lancava no Set e string iterava caracteres (erro repetia a cada
  // render); atrasado/progresso coagidos anunciavam sem o boot
  // declarar; verbo fora do vocabulario imprimia [object Object].
  assert.deepEqual(decidirAnunciosBoot(null), [], 'entrada null nao lanca');
  assert.equal(decidirAnunciosBoot({ estado: 'erro', jaAnunciados: 123 })[0].id, 'erro',
    'jaAnunciados nao-lista nao lanca');
  assert.deepEqual(decidirAnunciosBoot({ estado: 'erro', jaAnunciados: ['erro', 42] }), [],
    'ja anunciado de verdade nao repete');
  assert.deepEqual(decidirAnunciosBoot({ estado: 'menu-carregando', progresso: '0.8',
    atrasado: 'false', semAvancoMs: '99999' }), [],
    'progresso/atrasado/semAvanco coagidos nao anunciam');
  assert.equal(decidirAnunciosBoot({ estado: 'menu-pronto', verbo: {} })[0].texto,
    'Cidade pronta. Aperte Jogar para entrar.', 'verbo malformado cai no Jogar');
  assert.equal(estimarRestanteBoot(null).restanteMs, null, 'ETA entrada null nao lanca');
  assert.equal(estimarRestanteBoot({ progresso: 0.5, decorridoMs: 10000,
    atrasado: 'false' }).restanteMs, 10000, 'ETA sem atraso coagido nao infla 1,5x');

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
  assert.ok(!readFileSync(new URL('../index.html', import.meta.url), 'utf8')
    .includes('data-menu-etapa role="status"'), 'etapa visual nao e live');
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

t('autostart somente-leitura: ligarOpcoes/mudarOpcao nao gravam nada (C4)', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '?autostart=1', timer: false, storage });
  const avisos = [];
  menu.ligarOpcoes((o) => avisos.push(o));
  assert.equal(avisos.length, 1, 'opcoes aplicam em memoria ao ligar');
  el.filhos.get('[data-menu-opcao-qualidade]').listeners.change({ target: { value: 'baixa' } });
  el.filhos.get('[data-menu-opcao-camera]').listeners.change({ target: { value: 'terceira-pessoa' } });
  assert.equal(mem.size, 0, 'nenhuma chave criada em autostart');
  assert.equal(menu.snapshot().somenteLeitura, true);
  assert.equal(menu.snapshot().opcoes.persistidas, false);
  assert.equal(menu.snapshot().opcoes.settings.qualidade, 'baixa', 'vale na sessao');
  assert.equal(menu.snapshot().opcoes.cameraModo, 'terceira-pessoa', 'camera vale na sessao');
  assert.ok(el.filhos.get('[data-menu-opcoes-nota]').textContent.includes('nada é salvo'));
  // gravadores com storage somente-leitura declaram false, nao sucesso falso
  const leitura = storageDaSessao(storage, true);
  assert.equal('setItem' in leitura, false);
  assert.equal('removeItem' in leitura, false);
  assert.equal(salvarCameraModoMenu(leitura, 'terceira-pessoa'), false);
  assert.equal(salvarCameraModoMenu(null, 'terceira-pessoa'), false);
  assert.equal(gravarRecorde(leitura, { pontos: 1, duracaoMs: 1 }), false);
  assert.equal(gravarRecorde(null, { pontos: 1, duracaoMs: 1 }), false);
  assert.equal(storageDaSessao(storage, false), storage, 'humano recebe o real');
  assert.equal(storageDaSessao(storage, 'false'), storage, "'false' coagido nao vira somente-leitura");
  assert.equal(storageDaSessao(null, true), null);
  assert.equal(mem.size, 0);
});

t('setItem nao-funcao nao promete opcoes salvas no menu inicial', () => {
  // 'false' truthy no lugar do setItem: snapshot nascia
  // persistidas=true e a nota prometia "fica salvo neste
  // navegador" num storage que nunca grava (mesma regua da pausa).
  const el = elementoFalso();
  const menu = createStartScreen(el, {
    search: '?ruas=1', timer: false,
    storage: { getItem: () => null, setItem: 'false', removeItem: () => {} },
  });
  assert.equal(menu.snapshot().opcoes.persistidas, false);
  assert.ok(el.filhos.get('[data-menu-opcoes-nota]').textContent.includes('Sem storage'),
    'nota declara sem storage desde a abertura');
  assert.equal(salvarCameraModoMenu(
    { getItem: () => null, setItem: 'false' }, 'terceira-pessoa'), false);
  // setItem que engole sem lancar idem: camera fora do disco nao
  // declara salva (releitura confere, mesma regua do save).
  assert.equal(salvarCameraModoMenu(
    { getItem: () => null, setItem: () => {} }, 'terceira-pessoa'), false,
    'setItem que engole nao declara camera salva');
  menu.dispose();
});

t('persistencia do menu e por chave: sucesso numa nao esconde falha na outra', () => {
  // Settings e camera gravam em chaves separadas: flag unica
  // sobrescrita a cada mudanca fazia qualidade gravada prometer
  // "fica salvo" com a camera so na sessao (e o inverso idem).
  for (const chaveQueFalha of [CAMERA_KEY, SETTINGS_KEY]) {
    const mem = new Map();
    let falhar = true;
    const storage = { getItem: (k) => mem.get(k) ?? null,
      removeItem: (k) => mem.delete(k),
      setItem: (k, v) => {
        if (falhar && k === chaveQueFalha) throw new Error('quota');
        mem.set(k, v);
      } };
    const el = elementoFalso();
    const menu = createStartScreen(el, { search: '?ruas=1', timer: false, storage });
    const nota = () => el.filhos.get('[data-menu-opcoes-nota]').textContent;
    el.filhos.get('[data-menu-opcao-camera]').listeners
      .change({ target: { value: 'terceira-pessoa' } });
    el.filhos.get('[data-menu-opcao-qualidade]').listeners
      .change({ target: { value: 'baixa' } });
    assert.equal(mem.has(chaveQueFalha), false, `${chaveQueFalha} nao gravou`);
    assert.equal(menu.snapshot().opcoes.persistidas, false,
      `falha em ${chaveQueFalha} segue declarada apos sucesso na outra chave`);
    assert.ok(nota().includes('Parte das opções não ficou salva'), nota());
    // Storage volta: repetir a mudanca que falhou restaura a promessa.
    falhar = false;
    if (chaveQueFalha === CAMERA_KEY) {
      el.filhos.get('[data-menu-opcao-camera]').listeners
        .change({ target: { value: 'primeira-pessoa' } });
    } else {
      el.filhos.get('[data-menu-opcao-qualidade]').listeners
        .change({ target: { value: 'alta' } });
    }
    assert.equal(menu.snapshot().opcoes.persistidas, true);
    assert.ok(mem.has(CAMERA_KEY) && mem.has(SETTINGS_KEY));
    menu.dispose();
  }
});


t('watchdog do menu inline (C3): grafo nao adota -> erro + retry no prazo', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const tela = readFileSync(new URL('../src/telaInicio.js', import.meta.url), 'utf8');
  const erroPre = index.indexOf('__ALL_SAINTS_MENU_ERRO_PRE__=function');
  assert.ok(erroPre > 0, 'shim define o erro pre-modulo');
  assert.ok(erroPre < index.indexOf('if(auto)'), 'erro pre-modulo antes do autostart');
  assert.ok(index.includes('if(window.__ALL_SAINTS_MENU_INTERATIVO__||erroPreMostrado)return;'),
    'adocao (ou disparo anterior) torna o erro pre-modulo no-op');
  assert.ok(index.includes("p.get('menuWatchdogMs')"), 'prazo forcavel p/ smoke');
  assert.ok(index.includes(':20000;'), 'prazo padrao declarado: 20 s');
  assert.ok(index.includes('prazoPedido>0&&prazoPedido<2147483648'),
    'prazo absurdo (>=2^31/Infinity) cai no padrao: setTimeout transbordava p/ ~1ms e o watchdog mostrava erro com o modulo ainda carregando');
  assert.ok(index.includes('pre.watchdogTimer=setTimeout'), 'watchdog armado no shim');
  // Autostart tambem arma: o retorno antecipado dele vinha antes do
  // timer e grafo quebrado em ?autostart=1/webdriver era tela preta
  // sem erro (menu oculto, watchdog nenhum). Timer/registro nascem
  // antes do retorno; so os listeners ficam fora do autostart.
  assert.ok(index.indexOf('pre.watchdogTimer=setTimeout') < index.indexOf('if(auto)'),
    'watchdog armado antes do retorno do autostart');
  assert.ok(index.indexOf('window.__ALL_SAINTS_MENU_PRE__=pre;') < index.indexOf('if(auto)'),
    'registro pre existe p/ adocao limpar tambem no autostart');
  assert.ok(index.includes("window.__ALL_SAINTS_MENU_ERRO_PRE__('watchdog')"),
    'watchdog mostra o bloco de erro existente');
  assert.ok(index.includes('location.reload()'), 'retry do shim recarrega');
  // Erro pre-modulo desabilita o Jogar: com o foco nele, o navegador
  // derruba o foco p/ o body e o retry ficava sem foco (mesma classe
  // ja corrigida no render de erro do modulo). O shim captura o foco
  // antes de desabilitar e move p/ o retry so se estava no body/Jogar.
  assert.ok(index.indexOf('var ativo=document.activeElement;')
    < index.indexOf('jogar.disabled=true'), 'foco capturado antes de desabilitar o Jogar');
  assert.ok(index.includes('if(retry&&(!ativo||ativo===document.body||ativo===jogar)')
    && index.includes('&&!(pre&&pre.painelAberto&&ativo!==jogar))retry.focus();'),
    'retry recebe o foco sem roubar de painel aberto');
  // Sem preventScroll no menu: o .menu-painel e rolavel e painel/
  // erro abertos nascem abaixo da dobra em janela baixa; focar com
  // preventScroll deixava o foco fora da vista (mesma regra do
  // dialogoFoco/pausa/ajuda). Shim e modulo seguem a mesma regua.
  assert.equal(index.includes('preventScroll:true'), false,
    'shim nao foca com preventScroll no painel rolavel');
  assert.equal(tela.includes('preventScroll: true'), false,
    'modulo nao foca com preventScroll no painel rolavel');
  assert.ok(tela.includes('clearTimeout(preMenu.watchdogTimer)'),
    'adocao cancela o watchdog');
  assert.ok(tela.includes('delete globalThis.__ALL_SAINTS_MENU_ERRO_PRE__'),
    'adocao apaga o global de erro pre-modulo');

  // Comportamento: watchdog disparou (lento) e o modulo adotou depois —
  // snapshot declara e o render esconde o erro (autocura).
  const el = elementoFalso();
  el.filhos.get('[data-menu-erro]').hidden = false;
  const menu = createStartScreen(el, {
    search: '', timer: false,
    preMenu: { emMs: 100, fila: [], opcoes: {}, painelAberto: null,
      watchdogPrazoMs: 20000, watchdogDisparouEmMs: 20100, watchdogTimer: null },
    boot: { snapshot: () => ({ status: 'carregando', etapa: 'cidade', progresso: 0.5 }) },
  });
  assert.deepEqual(menu.snapshot().watchdogMenu,
    { prazoMs: 20000, disparouEmMs: 20100 }, 'snapshot declara o watchdog');
  assert.equal(el.filhos.get('[data-menu-erro]').hidden, true,
    'adocao apos disparo esconde o erro');
  assert.equal(el.filhos.get('[data-menu-progresso]').hidden, false,
    'adocao apos disparo reexibe o progresso');

  // Adocao em autostart consome o registro/watchdog igual: sem isso
  // o timer armado no shim dispararia erro pre-modulo sobre o jogo
  // ja rodando (interativo nunca marcado no caminho autostart).
  const preAuto = { emMs: 0, fila: ['jogar'], opcoes: {}, painelAberto: null,
    watchdogPrazoMs: 20000, watchdogDisparouEmMs: null,
    watchdogTimer: setTimeout(() => {}, 100000) };
  globalThis.__ALL_SAINTS_MENU_PRE__ = preAuto;
  globalThis.__ALL_SAINTS_MENU_ERRO_PRE__ = () => {};
  try {
    const menuAuto = createStartScreen(elementoFalso(), {
      search: '?autostart=1', timer: false,
      boot: { snapshot: () => ({ status: 'carregando', etapa: 'cidade', progresso: 0.5 }) },
    });
    assert.equal(menuAuto.snapshot().autostart, true);
    assert.deepEqual(menuAuto.snapshot().watchdogMenu,
      { prazoMs: 20000, disparouEmMs: null }, 'watchdog declarado no autostart');
    assert.deepEqual(menuAuto.snapshot().filaPreMenuAplicada, [],
      'fila do pre nao e aplicada no autostart');
    assert.equal(globalThis.__ALL_SAINTS_MENU_INTERATIVO__, true,
      'adocao no autostart marca interativo (watchdog vira no-op)');
    assert.equal('__ALL_SAINTS_MENU_PRE__' in globalThis, false,
      'adocao no autostart consome o registro');
    assert.equal('__ALL_SAINTS_MENU_ERRO_PRE__' in globalThis, false,
      'adocao no autostart apaga o erro pre-modulo');
    menuAuto.dispose();
  } finally {
    delete globalThis.__ALL_SAINTS_MENU_PRE__;
    delete globalThis.__ALL_SAINTS_MENU_ERRO_PRE__;
    delete globalThis.__ALL_SAINTS_MENU_INTERATIVO__;
    clearTimeout(preAuto.watchdogTimer);
  }

  // T0 do shim fora do contrato (null-proto/string/negativo) vale
  // sem T0 declarado: cru, o snapshot lancava TypeError na
  // subtracao ou publicava tempo NaN. T0 sao segue exato.
  try {
    for (const t0Ruim of [Object.create(null), 'lixo', -1, NaN, Infinity]) {
      globalThis.__ALL_SAINTS_MENU_T0__ = t0Ruim;
      const menuT0 = createStartScreen(elementoFalso(), {
        search: '', timer: false, agoraPerf: () => 5000,
        boot: { snapshot: () => ({ status: 'carregando', etapa: 'cidade', progresso: 0.5 }) },
      });
      assert.equal(menuT0.snapshot().menuVisivelEmMs, null,
        'T0 fora do contrato nao entra no snapshot');
      assert.equal(menuT0.snapshot().tempoVisivelAteInterativoMs, null,
        'sem T0 nao ha tempo visivel->interativo inventado');
      menuT0.dispose();
    }
    globalThis.__ALL_SAINTS_MENU_T0__ = 1200;
    const menuT0Sao = createStartScreen(elementoFalso(), {
      search: '', timer: false, agoraPerf: () => 5000,
      boot: { snapshot: () => ({ status: 'carregando', etapa: 'cidade', progresso: 0.5 }) },
    });
    assert.equal(menuT0Sao.snapshot().menuVisivelEmMs, 1200);
    assert.equal(menuT0Sao.snapshot().tempoVisivelAteInterativoMs, 3800,
      'T0 sao segue medindo visivel->interativo exato');
    menuT0Sao.dispose();
  } finally {
    delete globalThis.__ALL_SAINTS_MENU_T0__;
  }
});

t('abrir painel foca sem preventScroll: painel rolavel rola ate o controle', () => {
  // .menu-painel tem max-height + overflow:auto; opcoes/controles
  // abertos nascem abaixo da dobra em janela baixa. focus com
  // preventScroll focava fora da vista (residuo da regra ja fechada
  // no dialogoFoco/pausa/ajuda).
  const el = elementoFalso();
  for (const sel of ['[data-menu-opcao-qualidade]', '[data-menu-controles-painel]']) {
    const alvo = el.filhos.get(sel);
    alvo.focus = (opcoes) => { alvo.focou = true; alvo.focoOpcoes = opcoes; };
  }
  createStartScreen(el, {
    search: '', timer: false,
    boot: { snapshot: () => ({ status: 'carregando', etapa: 'cidade', progresso: 0.1 }) },
  });
  el.filhos.get('[data-menu-opcoes]').listeners.click();
  const qualidade = el.filhos.get('[data-menu-opcao-qualidade]');
  assert.equal(qualidade.focou, true);
  assert.notEqual(qualidade.focoOpcoes?.preventScroll, true,
    'foco nas opcoes sem preventScroll');
  el.filhos.get('[data-menu-controles]').listeners.click();
  const painel = el.filhos.get('[data-menu-controles-painel]');
  assert.equal(painel.focou, true);
  assert.notEqual(painel.focoOpcoes?.preventScroll, true,
    'foco nos controles sem preventScroll');
});

t('erro do boot nao cancela assinatura: pronto posterior recupera o menu (C7)', () => {
  let assinante = null; let cancelou = 0;
  const boot = {
    snapshot: () => ({ status: 'carregando', etapa: 'cidade', rotulo: 'Cidade', progresso: 0.8 }),
    assinar: (fn) => { assinante = fn; return () => { cancelou++; }; },
  };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false, boot });
  assinante({ status: 'erro', etapa: 'pronto', progresso: 1,
    erro: { titulo: 'Renderização WebGL interrompida', dica: 'Recarregue a página.' } });
  assert.equal(menu.snapshot().estado, 'erro');
  assert.equal(el.filhos.get('[data-menu-jogar]').disabled, true);
  assert.equal(cancelou, 0, 'assinatura viva durante o erro');
  assinante({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1, erro: null });
  assert.equal(menu.snapshot().estado, 'menu-pronto');
  assert.equal(el.filhos.get('[data-menu-jogar]').disabled, false);
  assert.equal(el.filhos.get('[data-menu-erro]').hidden, true);
  assert.equal(cancelou, 0, 'so cancela ao entrar');
});

t('sem API morta: menu nao expoe ligarAjuda/marcarPronto (C8)', () => {
  const menu = createStartScreen(elementoFalso(), { search: '', timer: false,
    boot: { snapshot: () => ({ status: 'carregando', etapa: 'cidade', progresso: 0.5 }) } });
  assert.ok(!('ligarAjuda' in menu) && !('marcarPronto' in menu));
  assert.throws(() => createStartScreen(
    { querySelector: () => null, addEventListener() {} }, { search: '', timer: false }),
    /markup do menu ausente/);
});

t('recorde/resumo/camera absurdos nao viram numero no cartao', () => {
  const mem = new Map([
    [RECORDE_KEY_MENU, JSON.stringify({ pontos: 1e9, duracaoMs: 1e12 })],
    [RESUMO_KEY_MENU, JSON.stringify({ pontos: 935, duracaoMs: 600000, completa: 'sim', extra: 1 })],
    [CAMERA_KEY, JSON.stringify({ modo: 'top-down', alturaTopDown: -44 })],
  ]);
  const storage = { getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)) };
  assert.equal(lerRecordeMenu(storage), null, 'recorde acima do teto e corrupcao');
  assert.equal(lerResumoMenu(storage), null,
    'resumo de disco com completa malformada nao vira curta impossivel');
  // O leitor de disco segue a regua unica do escritor
  // (lerResumoMissao): resumo fabricado que o objetivo rejeita
  // (pontos fora da soma possivel, novoRecorde incluso) nao vira
  // "Ultima missao" no cartao; o coerente segue projetado exato.
  for (const resumo of [
    { pontos: 99999, duracaoMs: 600000, completa: true,
      entregaAtrasada: false, novoRecorde: true },
    { pontos: 935, duracaoMs: 600000, completa: false },
  ]) {
    assert.equal(lerResumoMenu({ getItem: () => JSON.stringify(resumo) }), null,
      `resumo fabricado fora do cartao: ${JSON.stringify(resumo)}`);
  }
  assert.deepEqual(lerResumoMenu({ getItem: () => JSON.stringify({
    completa: true, pontos: 935, pontosEtapas: 610, bonusConclusao: 100,
    bonusVariaveis: { prazo: 100, semBatida: 75, semQueda: 50,
      sinalVerde: 0, total: 225 },
    penalidades: { batida: 0, queda: 0, vermelho: 0, total: 0 },
    entregaAtrasada: false, duracaoMs: 600000, novoRecorde: true }) }),
  { pontos: 935, duracaoMs: 600000, completa: true,
    entregaAtrasada: false, novoRecorde: true },
  'resumo coerente do escritor segue no cartao');
  // Avaliacao de entrega so existe na missao completa (forma do
  // escritor): completa sem booleano nao anuncia "no prazo" e curta
  // com true nao anuncia entrega atrasada que nao houve.
  for (const resumo of [
    { pontos: 935, duracaoMs: 600000, completa: true },
    { pontos: 935, duracaoMs: 600000, completa: true, entregaAtrasada: null },
    { pontos: 935, duracaoMs: 600000, completa: false, entregaAtrasada: true },
  ]) {
    const texto = resumoMissaoMenu({ resumo }).recordeTexto;
    assert.ok(!/entrega (atrasada|no prazo)/.test(texto),
      `sem avaliacao valida nao promete prazo: ${texto}`);
  }
  assert.ok(resumoMissaoMenu({ resumo: { pontos: 935, duracaoMs: 600000,
    completa: true, entregaAtrasada: false } }).recordeTexto.includes('entrega no prazo'),
  'completa avaliada no prazo segue anunciada');
  assert.ok(resumoMissaoMenu({ resumo: { pontos: 935, duracaoMs: 600000,
    completa: true, entregaAtrasada: true } }).recordeTexto.includes('entrega atrasada'),
  'completa avaliada atrasada segue anunciada');
  assert.deepEqual(lerCameraSalvaMenu(storage), { modo: 'top-down', alturaTopDown: null });
  // Altura fora da faixa do produtor (clamp 24-150 m do top-down)
  // nao e altura salva: o cartao anunciava "a 500 m" e o restore
  // entrava clampado em 150; 0,4 m arredondava p/ altura 0. Fora
  // da faixa vale sem altura, modo salvo intacto; pontas exatas.
  for (const alturaTopDown of [0.4, 1, 23, 151, 500]) {
    mem.set(CAMERA_KEY, JSON.stringify({ modo: 'top-down', alturaTopDown }));
    assert.deepEqual(lerCameraSalvaMenu(storage),
      { modo: 'top-down', alturaTopDown: null },
      `altura fora da faixa do produtor fora do leitor: ${alturaTopDown}`);
    const texto = resumoMissaoMenu({
      camera: { modo: 'top-down', alturaTopDown } }).cameraTexto;
    assert.ok(!/ a \d+ m/.test(texto),
      `altura impossivel fora do cartao: ${texto}`);
  }
  for (const alturaTopDown of [24, 150]) {
    mem.set(CAMERA_KEY, JSON.stringify({ modo: 'top-down', alturaTopDown }));
    assert.deepEqual(lerCameraSalvaMenu(storage),
      { modo: 'top-down', alturaTopDown },
      `ponta da faixa segue exata: ${alturaTopDown}`);
    assert.ok(resumoMissaoMenu({
      camera: { modo: 'top-down', alturaTopDown } })
      .cameraTexto.includes(`a ${alturaTopDown} m`),
    `ponta da faixa segue no cartao: ${alturaTopDown}`);
  }
  mem.set(CAMERA_KEY, JSON.stringify(['top-down', 44]));
  assert.equal(salvarCameraModoMenu(storage, 'terceira-pessoa'), true);
  assert.deepEqual(JSON.parse(mem.get(CAMERA_KEY)), { modo: 'terceira-pessoa' },
    'array corrompido nao vira spread de indices');
  // Campo desconhecido/corrompido na chave nao e preservado p/
  // sempre: o spread do objeto inteiro reescrevia 100 KB de lixo
  // a cada troca de modo, ate a quota recusar e o modo nunca
  // salvar. So altura/distancia/lado validos acompanham o modo.
  mem.set(CAMERA_KEY, JSON.stringify({ modo: 'top-down',
    alturaTopDown: 44.5, distanciaTp: 5, ladoOmbro: -1,
    lixo: 'x'.repeat(100000) }));
  assert.equal(salvarCameraModoMenu(storage, 'terceira-pessoa'), true);
  assert.deepEqual(JSON.parse(mem.get(CAMERA_KEY)),
    { alturaTopDown: 44.5, distanciaTp: 5, ladoOmbro: -1, modo: 'terceira-pessoa' },
    'lixo desconhecido fora, campos validos exatos');
  mem.set(CAMERA_KEY, JSON.stringify({ modo: 'top-down',
    alturaTopDown: 500, distanciaTp: 1e308, ladoOmbro: 'esquerda' }));
  assert.equal(salvarCameraModoMenu(storage, 'primeira-pessoa'), true);
  assert.deepEqual(JSON.parse(mem.get(CAMERA_KEY)), { modo: 'primeira-pessoa' },
    'campo conhecido fora da regua nao acompanha o modo');
  mem.set(CAMERA_KEY, '{quebrado');
  assert.equal(salvarCameraModoMenu(storage, 'primeira-pessoa'), true,
    'JSON corrompido na chave nao trava o salvar p/ sempre');
  assert.deepEqual(JSON.parse(mem.get(CAMERA_KEY)), { modo: 'primeira-pessoa' },
    'modo novo sobrescreve a corrupcao');
  assert.equal(salvarCameraModoMenu(
    { getItem: () => { throw new Error('ilegivel'); }, setItem: () => { throw new Error('nao devia gravar'); } },
    'top-down'), false, 'storage ilegivel nao sobrescreve o que nao leu');
  // Modo ja salvo nao reescreve: com o storage cheio, reescrever o
  // mesmo modo devolvia false e a nota declarava a camera nao
  // salva com ela ja no disco. Modo diferente segue tentando (e
  // declarando a falha), altura salva segue preservada.
  mem.set(CAMERA_KEY, JSON.stringify({ modo: 'primeira-pessoa', alturaTopDown: 44 }));
  let escritasCamera = 0;
  const storageCheio = { getItem: (k) => mem.get(k) ?? null,
    setItem: () => { escritasCamera++; throw new Error('quota'); } };
  assert.equal(salvarCameraModoMenu(storageCheio, 'primeira-pessoa'), true,
    'modo ja salvo vale salvo sem reescrever');
  assert.equal(escritasCamera, 0, 'sem mudanca nao escreve');
  assert.deepEqual(JSON.parse(mem.get(CAMERA_KEY)),
    { modo: 'primeira-pessoa', alturaTopDown: 44 }, 'disco intacto');
  assert.equal(salvarCameraModoMenu(storageCheio, 'top-down'), false,
    'modo diferente com storage cheio segue declarando a falha');
  assert.equal(escritasCamera, 1);
  // Entrada direta malformada (sem passar pelos leitores) segue a
  // mesma regua: nao imprime NaN/absurdo nem liga Continuar.
  for (const recorde of [{ pontos: Number.NaN, duracaoMs: Infinity },
    { pontos: 1e12, duracaoMs: 1e15 }, { pontos: 0.4, duracaoMs: 1000 }, '310', [310]]) {
    const r = resumoMissaoMenu({ recorde,
      resumo: { pontos: undefined, duracaoMs: Number.NaN, completa: 'sim' } });
    assert.equal(r.continuar, false, `recorde malformado nao liga Continuar: ${JSON.stringify(recorde)}`);
    assert.ok(!/NaN|Infinity|1000000000000|Última missão/.test(r.recordeTexto),
      `cartao sem numero impossivel: ${r.recordeTexto}`);
    assert.ok(r.recordeTexto.includes('Sem recorde da missão completa ainda'));
  }
  assert.equal(lerRecordeMenu({ getItem: () => JSON.stringify({ pontos: 0.4 }) }), null,
    'pontos que arredondam p/ 0 nao sao recorde');
  assert.equal(lerResumoMenu({ getItem: () => JSON.stringify({ pontos: 0.4, duracaoMs: 1000 }) }), null);
  // Fracionario acima de 0.5 tambem nao e recorde/resumo: arredondar
  // inventava 1 pt (ligando o Continuar) e 936 de um 935.6 que o
  // escritor, que soma inteiros, nunca gravou. Inteiro segue exato
  // e a duracao float do tempo ativo segue arredondando.
  assert.equal(lerRecordeMenu({ getItem: () => JSON.stringify({ pontos: 0.6, duracaoMs: 1000 }) }), null);
  assert.equal(lerRecordeMenu({ getItem: () => JSON.stringify({ pontos: 935.6, duracaoMs: 600000 }) }), null);
  assert.equal(lerResumoMenu({ getItem: () => JSON.stringify({ pontos: 935.6, duracaoMs: 600000 }) }), null);
  assert.equal(resumoMissaoMenu({ recorde: { pontos: 0.6, duracaoMs: 1000 } }).continuar, false,
    'recorde fracionario direto nao liga Continuar');
  // A chave do recorde e so da missao completa (a curta tem chave
  // propria em objetivoTutorial.js): completa presente nao-true e
  // recorde curto/corrompido nesta chave e nao anuncia recorde
  // completo nem liga Continuar. Ausente (formato antigo) e true
  // seguem aceitos, como no lerRecorde do objetivo.
  for (const completa of [false, 'sim', null, 1]) {
    assert.equal(lerRecordeMenu({ getItem: () => JSON.stringify(
      { pontos: 310, duracaoMs: 245000, completa }) }), null,
    `recorde completa=${String(completa)} nao e da missao completa`);
    const r = resumoMissaoMenu({ recorde: { pontos: 310, duracaoMs: 245000, completa } });
    assert.equal(r.continuar, false, 'recorde curto nao liga Continuar');
    assert.ok(r.recordeTexto.includes('Sem recorde da missão completa ainda'),
      `sem promessa de recorde completo: ${r.recordeTexto}`);
  }
  assert.deepEqual(lerRecordeMenu({ getItem: () => JSON.stringify(
    { pontos: 935, duracaoMs: 600000, completa: true }) }),
  { pontos: 935, duracaoMs: 600000 }, 'recorde completo declarado segue aceito');
  // Teto por modo da SSOT do objetivo (maximos 1035/310), nao o
  // generico de 100000: recorde completo de 99999/1036 e resumo
  // curto de 935/311 anunciavam resultado que o produtor nunca
  // produz; os maximos reais e o parcial sem modo seguem exatos.
  for (const pontos of [1036, 99999]) {
    assert.equal(lerRecordeMenu({ getItem: () => JSON.stringify(
      { pontos, duracaoMs: 600000, completa: true }) }), null,
    `recorde completo de ${pontos} acima do maximo nao vira cartao`);
    assert.equal(resumoMissaoMenu({ recorde: { pontos, duracaoMs: 600000 } })
      .continuar, false, 'recorde acima do maximo nao liga Continuar');
  }
  assert.deepEqual(lerRecordeMenu({ getItem: () => JSON.stringify(
    { pontos: 1035, duracaoMs: 600000, completa: true }) }),
  { pontos: 1035, duracaoMs: 600000 }, 'maximo real da completa segue aceito');
  for (const resumo of [
    { pontos: 935, duracaoMs: 600000, completa: false },
    { pontos: 311, duracaoMs: 600000, completa: false },
    { pontos: 99999, duracaoMs: 600000, completa: true },
  ]) {
    assert.ok(!resumoMissaoMenu({ resumo }).recordeTexto.includes('Última missão'),
      `resumo acima do maximo do modo fora do cartao: ${JSON.stringify(resumo)}`);
  }
  assert.ok(resumoMissaoMenu({ resumo: { pontos: 310, duracaoMs: 600000,
    completa: false } }).recordeTexto.includes('Última missão: 310 pts'),
  'maximo real da curta segue anunciado');
  assert.ok(resumoMissaoMenu({ resumo: { pontos: 1035, duracaoMs: 600000 } })
    .recordeTexto.includes('Última missão: 1035 pts'),
  'resumo parcial sem modo segue no teto da completa');
  // Presente malformado nao e parcial: completa 'sim'/null/1 caia
  // no teto da completa e saia como curta de 935 pts na entrada
  // direta, furando a regua do leitor de disco. Ilegivel idem.
  for (const completa of ['sim', null, 1]) {
    assert.ok(!resumoMissaoMenu({ resumo: { pontos: 935, duracaoMs: 600000, completa } })
      .recordeTexto.includes('Última missão'),
    `resumo direto completa=${String(completa)} fora do cartao`);
  }
  const resumoHostil = { pontos: 935, duracaoMs: 600000,
    get completa() { throw new Error('ilegivel'); } };
  assert.ok(!resumoMissaoMenu({ resumo: resumoHostil })
    .recordeTexto.includes('Última missão'),
  'completa ilegivel nao prova parcial sem modo');
  assert.deepEqual(lerResumoMenu({ getItem: () => JSON.stringify({
    completa: true, pontos: 935, pontosEtapas: 610, bonusConclusao: 100,
    bonusVariaveis: { prazo: 100, semBatida: 75, semQueda: 50,
      sinalVerde: 0, total: 225 },
    penalidades: { batida: 0, queda: 0, vermelho: 0, total: 0 },
    entregaAtrasada: false, duracaoMs: 600000.4 }) }),
  { pontos: 935, duracaoMs: 600000, completa: true, entregaAtrasada: false, novoRecorde: false },
  'duracao float do tempo ativo segue arredondando no resumo coerente');
  const camRuim = resumoMissaoMenu({ camera: { modo: { nome: 'x' } } });
  assert.equal(camRuim.cameraTexto, null, 'modo nao-string nao imprime [object Object]');
  // Modo string fora do vocabulario tambem nao e camera salva: o
  // cartao prometia "Camera salva: lixo", modo que nao existe.
  for (const modo of ['lixo', 'constructor', '__proto__', '']) {
    assert.equal(resumoMissaoMenu({ camera: { modo } }).cameraTexto, null,
      `modo fora do vocabulario nao vira camera salva: ${modo}`);
  }
  // Descarte/missaoCompleta coagidos nao mentem no cartao nem no
  // retorno: 'false' anunciava save descartado e divergia do
  // objetivo neutro; objeto real do descarte segue declarado.
  for (const saveDescartado of ['false', 1, [], true]) {
    const r = resumoMissaoMenu({ saveDescartado, missaoCompleta: 'false' });
    assert.equal(r.saveDescartado, null);
    assert.ok(!r.nota.includes('ilegível'), `descarte coagido nao anuncia: ${r.nota}`);
    assert.equal(r.missaoCompleta, null, 'missaoCompleta so booleano de verdade');
  }
  const descarteReal = resumoMissaoMenu({
    saveDescartado: { motivo: 'json-invalido', chaveLimpa: true } });
  assert.ok(descarteReal.nota.includes('ilegível'), 'descarte real segue declarado');
  assert.equal(descarteReal.saveDescartado.motivo, 'json-invalido');
  // Objeto qualquer nao e descarte: {} e {descartado:false}
  // anunciavam save ilegivel sem descarte nenhum, e campo extra
  // vazava cru p/ o snapshot. So motivo do vocabulario do leitor
  // (json/schema-invalido) vale, com chaveLimpa booleano de verdade.
  for (const saveDescartado of [{}, { descartado: false },
    { motivo: 'lixo', chaveLimpa: true }]) {
    const r = resumoMissaoMenu({ saveDescartado });
    assert.equal(r.saveDescartado, null);
    assert.ok(!r.nota.includes('ilegível'),
      `objeto sem motivo valido nao anuncia descarte: ${JSON.stringify(saveDescartado)}`);
  }
  assert.deepEqual(resumoMissaoMenu({ saveDescartado: {
    motivo: 'schema-invalido', chaveLimpa: 'false', extra: { x: 1 } } }).saveDescartado,
  { motivo: 'schema-invalido', chaveLimpa: false },
  'descarte normalizado sem campo extra nem chaveLimpa coagido');
  // Pontos recalculados fracionarios nao sao numero do recalculo:
  // sem numero prometido, como antes de ligar a missao.
  const saveFracao = montarSaveMissao({ concluidas: ['olhar'], posicao: [10, 68, -20] });
  assert.ok(!resumoMissaoMenu({ save: saveFracao, pontosSave: 10.5 })
    .recordeTexto.includes('10.5'), 'pontos fracionarios fora do cartao');
  assert.ok(resumoMissaoMenu({ save: saveFracao, pontosSave: 10 })
    .recordeTexto.includes('10 pts'), 'pontos inteiros seguem no cartao');
  // Acima do progresso do save (so olhar concluido recalcula no
  // maximo 10) tambem nao anuncia, mesmo inteiro dentro do teto
  // do modo: a regua do progresso e do resumoSaveMissao.
  assert.ok(!resumoMissaoMenu({ save: saveFracao, pontosSave: 165 })
    .recordeTexto.includes('165 pts'), 'pontos acima do progresso fora do cartao');
  // Entrada null vale o cartao vazio, sem TypeError na desestruturacao.
  assert.equal(resumoMissaoMenu(null).continuar, false);
  assert.ok(resumoMissaoMenu(null).recordeTexto.includes('Sem recorde'));
  for (const alturaTopDown of [Infinity, -44, '44', Number.NaN]) {
    const texto = resumoMissaoMenu({ camera: { modo: 'top-down', alturaTopDown } }).cameraTexto;
    assert.ok(!/Infinity|-44|NaN/.test(texto), `altura malformada fora do cartao: ${texto}`);
  }
  // Caminho valido intacto.
  const valido = resumoMissaoMenu({ recorde: { pontos: 310, duracaoMs: 245000 },
    resumo: { pontos: 935, duracaoMs: 600000, completa: true },
    camera: { modo: 'top-down', alturaTopDown: 44 } });
  assert.equal(valido.continuar, true);
  assert.ok(valido.recordeTexto.includes('Última missão: 935 pts'));
  assert.ok(valido.recordeTexto.includes('310 pts em 4:05'));
  assert.ok(valido.cameraTexto.includes('a 44 m'));
});


t('recomecar com storage que nao apaga declara e mantem Continuar', () => {
  const save = montarSaveMissao({ concluidas: ['olhar'], posicao: [10, 68, -20] });
  const mem = new Map([[SAVE_MISSAO_KEY, JSON.stringify(save)]]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v),
    removeItem() { throw new Error('storage quebrado'); } };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false, storage,
    boot: { snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }) } });
  el.filhos.get('[data-menu-recomecar]').listeners.click();
  assert.equal(menu.snapshot().missao.modoEntrada, 'continuar', 'nao finge recomeco');
  assert.equal(menu.snapshot().missao.recomecarFalhou, true);
  assert.ok(el.filhos.get('[data-menu-missao-nota]').textContent.includes('Não foi possível apagar o save'));
  assert.equal(el.filhos.get('[data-menu-recomecar]').hidden, false, 'botao continua p/ tentar de novo');
  assert.equal(dicaPara(Number.NaN), DICAS_MENU[0], 'dica com tempo invalido nao some');
});


t('anuncio erro/pronto rearma ao sair do estado (contexto perdido 2x)', () => {
  let bootSnap = { status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 };
  const menu = createStartScreen(elementoFalso(), { search: '', timer: false,
    boot: { snapshot: () => bootSnap } });
  const total = () => menu.snapshot().acessibilidade.anuncios.total;
  assert.equal(total(), 1, 'pronto anuncia');
  bootSnap = { status: 'erro', etapa: 'cidade', progresso: 1,
    erro: { titulo: 'WebGL', dica: 'recarregue' } };
  menu.atualizar();
  assert.equal(total(), 2, 'erro apos pronto anuncia');
  bootSnap = { status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 };
  menu.atualizar();
  assert.equal(total(), 3, 'restore anuncia pronto de novo');
  bootSnap = { status: 'erro', etapa: 'cidade', progresso: 1,
    erro: { titulo: 'WebGL', dica: 'recarregue' } };
  menu.atualizar();
  assert.equal(total(), 4, 'segunda perda anuncia de novo');
});

t('eta/dica invalidos nao viram NaN no menu', () => {
  assert.equal(estimarRestanteBoot({ progresso: Number.NaN, decorridoMs: 10000 }).restanteMs, null);
  assert.equal(estimarRestanteBoot({ progresso: 0.5, decorridoMs: Number.NaN }).restanteMs, null);
  assert.equal(dicaPara(0, 'abc'), '');
});

t('eta absurdo nao promete prazo impossivel no menu', () => {
  // Relogio que saltou/boot quebrado: extrapolar decorrido gigante
  // gerava "faltam ~7e+304s"; acima do teto, sem estimativa declarada.
  for (const entrada of [
    { progresso: 0.5, decorridoMs: 1e308 },
    { progresso: 0.15, decorridoMs: 24 * 60 * 60 * 1000 },
    { progresso: 0.5, decorridoMs: 30 * 60 * 1000 + 1 },
  ]) {
    const eta = estimarRestanteBoot(entrada);
    assert.equal(eta.restanteMs, null, JSON.stringify(entrada));
    assert.equal(eta.motivo, 'sem-base');
    assert.ok(!/e\+|Infinity|NaN/.test(eta.texto), eta.texto);
  }
  const parado = estimarRestanteBoot({ progresso: 0.5, decorridoMs: 60000, semAvancoMs: 1e308 });
  assert.equal(parado.restanteMs, null);
  assert.ok(!/e\+|Infinity|NaN/.test(parado.texto), parado.texto);
  // No teto exato a estimativa legitima segue valendo.
  assert.equal(estimarRestanteBoot({ progresso: 0.5, decorridoMs: 30 * 60 * 1000 }).restanteMs,
    30 * 60 * 1000);
});

t('pre-menu malformado nao derruba o menu nem entra sozinho', () => {
  const boot = { snapshot: () => ({ status: 'carregando', progresso: 0.5 }) };
  // fila objeto lancava TypeError na criacao; fila string casava no
  // includes ('jogar') e registrava clique que nunca houve.
  for (const fila of [{}, 'jogar', 42, null]) {
    const menu = createStartScreen(elementoFalso(),
      { search: '', timer: false, boot, preMenu: { fila, opcoes: {} } });
    assert.equal(menu.snapshot().clicouJogar, false, `fila ${JSON.stringify(fila)} nao e clique`);
    assert.equal(menu.snapshot().estado, 'menu-carregando');
    menu.dispose();
  }
  // opcoes string/array virava opcao:0/1/2 aplicada e persistida;
  // chave desconhecida idem. So chave conhecida de objeto plano entra.
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  for (const opcoes of ['abc', ['baixa'], { lixo: 1, qualidade: 'baixa' }]) {
    mem.clear();
    const menu = createStartScreen(elementoFalso(),
      { search: '', timer: false, boot, storage, preMenu: { fila: [], opcoes } });
    const aplicadas = menu.snapshot().filaPreMenuAplicada;
    if (Array.isArray(opcoes) || typeof opcoes === 'string') {
      assert.deepEqual(aplicadas, [], 'opcoes fora do formato nao aplicam nada');
      assert.equal(mem.has(SETTINGS_KEY), false, 'nada persiste');
    } else {
      assert.deepEqual(aplicadas, ['opcao:qualidade'], 'so a chave conhecida entra');
      assert.equal(JSON.parse(mem.get(SETTINGS_KEY)).qualidade, 'baixa');
    }
    menu.dispose();
  }
  // Valor malformado de chave conhecida resetava a preferencia salva
  // para o padrao do schema e persistia o reset (qualidade baixa ->
  // automatica, clima chuva -> dia, fov 80 -> 68, bob desligado ->
  // ligado), ainda declarando a opcao como aplicada na fila.
  const bruto = JSON.stringify({ qualidade: 'baixa', clima: 'chuva', fov: 80, bobCorrida: false, mudo: true });
  mem.clear();
  mem.set(SETTINGS_KEY, bruto);
  const menuMau = createStartScreen(elementoFalso(),
    { search: '', timer: false, boot, storage,
      preMenu: { fila: [], opcoes: { qualidade: 'lixo', clima: 'lixo', fov: 'lixo', bobCorrida: 'false', cameraModo: 'lixo' } } });
  const opcoesMau = menuMau.snapshot().opcoes.settings;
  assert.equal(opcoesMau.qualidade, 'baixa', 'qualidade salva nao reseta');
  assert.equal(opcoesMau.clima, 'chuva', 'clima salvo nao reseta');
  assert.equal(opcoesMau.fov, 80, 'fov salvo nao reseta');
  assert.equal(opcoesMau.bobCorrida, false, 'bob desligado nao religa');
  assert.equal(mem.get(SETTINGS_KEY), bruto, 'nada persiste por valor malformado');
  assert.deepEqual(menuMau.snapshot().filaPreMenuAplicada, [],
    'opcao ignorada nao consta como aplicada');
  menuMau.dispose();
  // FOV numerico fora do range do shim (min 60, max 90, step 1) nao
  // veio do arrastar: o clamp do schema adotava 9999->90, 0->60 e
  // 80.5->81 sobre o 80 salvo, persistindo o reset como aplicada.
  for (const fovPre of [9999, 0, '80.5', 59, 91]) {
    mem.clear();
    mem.set(SETTINGS_KEY, bruto);
    const menuFov = createStartScreen(elementoFalso(),
      { search: '', timer: false, boot, storage,
        preMenu: { fila: [], opcoes: { fov: fovPre } } });
    assert.equal(menuFov.snapshot().opcoes.settings.fov, 80,
      `fov pre ${fovPre} fora do range nao reseta o salvo`);
    assert.equal(mem.get(SETTINGS_KEY), bruto, 'nada persiste por fov fora do range');
    assert.deepEqual(menuFov.snapshot().filaPreMenuAplicada, []);
    menuFov.dispose();
  }
  // O value string do range dentro da faixa segue adotado exato.
  mem.clear();
  mem.set(SETTINGS_KEY, bruto);
  const menuFovOk = createStartScreen(elementoFalso(),
    { search: '', timer: false, boot, storage,
      preMenu: { fila: [], opcoes: { fov: '75' } } });
  assert.equal(menuFovOk.snapshot().opcoes.settings.fov, 75, 'fov do shim adota exato');
  assert.deepEqual(menuFovOk.snapshot().filaPreMenuAplicada, ['opcao:fov']);
  menuFovOk.dispose();
  // Registro primitivo/array nao e o pre-interativo do shim.
  for (const preMenu of ['x', 42, []]) {
    const menu = createStartScreen(elementoFalso(),
      { search: '', timer: false, boot, preMenu });
    assert.equal(menu.snapshot().estado, 'menu-carregando');
    assert.deepEqual(menu.snapshot().filaPreMenuAplicada, []);
    menu.dispose();
  }
  // Getter hostil no registro/opcoes derrubava a criacao na leitura
  // crua: campo ilegivel vale ausente e o são ao lado segue valendo
  // (opcao aplicada, clique adotado, painel nenhum inventado).
  const hostil = (chave, resto = {}) => Object.defineProperty({ ...resto }, chave,
    { enumerable: true, get() { throw new Error('boom'); } });
  mem.clear();
  mem.set(SETTINGS_KEY, JSON.stringify({ qualidade: 'alta', bobCorrida: true }));
  const menuHostil = createStartScreen(elementoFalso(),
    { search: '', timer: false, boot, storage,
      preMenu: hostil('painelAberto', { fila: ['jogar'],
        opcoes: hostil('qualidade', { bobCorrida: false }) }) });
  assert.equal(menuHostil.snapshot().acessibilidade.painelAberto, null,
    'painel ilegivel nao inventa painel aberto');
  assert.equal(menuHostil.snapshot().opcoes.settings.qualidade, 'alta',
    'qualidade ilegivel nao reseta a salva');
  assert.equal(menuHostil.snapshot().opcoes.settings.bobCorrida, false,
    'opcao sã ao lado segue aplicada');
  assert.deepEqual(menuHostil.snapshot().filaPreMenuAplicada,
    ['opcao:bobCorrida', 'jogar'], 'clique são ao lado segue adotado');
  menuHostil.dispose();
  for (const chave of ['watchdogPrazoMs', 'watchdogDisparouEmMs', 'emMs', 'fila']) {
    const menu = createStartScreen(elementoFalso(),
      { search: '', timer: false, boot,
        preMenu: hostil(chave, { fila: [], opcoes: {} }) });
    assert.equal(menu.snapshot().estado, 'menu-carregando',
      `${chave} ilegivel nao derruba a criacao`);
    assert.equal(menu.snapshot().clicouJogar, false,
      `${chave} ilegivel nao inventa clique`);
    menu.dispose();
  }
  // Painel mutante lido uma vez so: a fotografia manda no estado
  // inteiro (antes lia 5x e abria/declarava paineis divergentes).
  let leiturasPainel = 0;
  const menuMutante = createStartScreen(elementoFalso(),
    { search: '', timer: false, boot,
      preMenu: { fila: [], opcoes: {},
        get painelAberto() { return ++leiturasPainel === 1 ? 'opcoes' : 'creditos'; } } });
  assert.equal(leiturasPainel, 1, 'painelAberto fotografado uma vez');
  assert.equal(menuMutante.snapshot().acessibilidade.painelAberto, 'opcoes');
  assert.equal(menuMutante.snapshot().opcoes.painelAberto, true);
  assert.equal(menuMutante.snapshot().creditos.painelAberto, false);
  menuMutante.dispose();
  // Registro revogado (proxy) lanca ate no Array.isArray: sem
  // registro adotavel declarado, menu nasce normal sem clique.
  const revogado = Proxy.revocable({ fila: ['jogar'], opcoes: {} }, {});
  revogado.revoke();
  const menuRevogado = createStartScreen(elementoFalso(),
    { search: '', timer: false, boot, preMenu: revogado.proxy });
  assert.equal(menuRevogado.snapshot().estado, 'menu-carregando');
  assert.equal(menuRevogado.snapshot().clicouJogar, false);
  assert.deepEqual(menuRevogado.snapshot().filaPreMenuAplicada, []);
  menuRevogado.dispose();
});

t('dispose terminal e onJogar que lanca volta ao menu (sem soft-lock)', () => {
  const bootPronto = { snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }) };
  const el = elementoFalso();
  let tentativas = 0;
  const menu = createStartScreen(el, { search: '', timer: false, boot: bootPronto,
    onJogar: () => { tentativas++; if (tentativas === 1) throw new Error('entrada quebrou'); } });
  assert.throws(() => el.filhos.get('[data-menu-jogar]').listeners.click(), /entrada quebrou/);
  assert.equal(menu.snapshot().estado, 'menu-pronto', 'menu volta visivel p/ tentar de novo');
  assert.equal(el.hidden, false);
  el.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(menu.snapshot().estado, 'jogando');
  assert.equal(tentativas, 2);
  menu.dispose();
  menu.dispose(); // idempotente
  assert.equal(menu.snapshot().disposed, true);
  assert.equal(menu.atualizar().estado, 'jogando', 'atualizar apos dispose e no-op');
});

t('onJogar que lanca valor ilegivel volta ao menu (sem soft-lock)', () => {
  const bootPronto = { snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }) };
  const el = elementoFalso();
  const lancado = Object.create(null);
  let tentativas = 0;
  const menu = createStartScreen(el, { search: '', timer: false, boot: bootPronto,
    onJogar: () => { tentativas++; if (tentativas === 1) throw lancado; } });
  // String(lancado) lancaria dentro da reversao, com menu oculto em
  // 'jogando'; a reversao declara a mensagem generica e relanca o
  // valor original.
  assert.throws(() => el.filhos.get('[data-menu-jogar]').listeners.click(),
    (e) => e === lancado);
  assert.equal(menu.snapshot().estado, 'menu-pronto');
  assert.equal(el.hidden, false);
  assert.ok(menu.snapshot().erroEntrada.length > 0, 'erro generico declarado');
  el.filhos.get('[data-menu-jogar]').listeners.click();
  assert.equal(menu.snapshot().estado, 'jogando', 'retry entra');
  menu.dispose();
});

t('onJogar que lanca erro gigante ecoa com o teto do boot', () => {
  const bootPronto = { snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }) };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false, boot: bootPronto,
    onJogar: () => { throw new Error('x'.repeat(100000)); } });
  assert.throws(() => el.filhos.get('[data-menu-jogar]').listeners.click());
  assert.equal(menu.snapshot().estado, 'menu-pronto');
  assert.equal(menu.snapshot().erroEntrada.length, 1000,
    'erroEntrada no teto MENSAGEM_ERRO_BOOT_MAX');
  assert.ok(el.filhos.get('[data-menu-missao-nota]').textContent.length < 1300,
    'cartao nao ecoa o payload inteiro');
  assert.ok(el.filhos.get('[data-menu-anuncio]').textContent.length < 1100,
    'anuncio nao ecoa o payload inteiro');
  menu.dispose();
});

t('handler enfileirado apos dispose nao apaga save nem salva opcao', () => {
  const mapa = new Map([['boas-missao-save-v1',
    '{"versao":2,"concluidas":[],"etapaId":"olhar","posicao":[0,10,0]}']]);
  const storage = {
    getItem: (k) => mapa.get(k) ?? null,
    setItem: (k, v) => mapa.set(k, String(v)),
    removeItem: (k) => mapa.delete(k),
  };
  const el = elementoFalso();
  const menu = createStartScreen(el, { search: '', timer: false, storage,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.5 }) } });
  menu.dispose();
  // Fake nao implementa removeEventListener: simula evento em voo.
  el.filhos.get('[data-menu-recomecar]').listeners.click();
  el.filhos.get('[data-menu-opcao-qualidade]').listeners.change(
    { target: { value: 'baixa' } });
  assert.ok(mapa.has('boas-missao-save-v1'), 'recomecar pos-dispose nao apaga o save');
  assert.equal(mapa.has('boas-settings-v1'), false, 'opcao pos-dispose nao persiste');
  assert.equal(menu.snapshot().opcoes.settings.qualidade, 'automatica');
});

// onJogar do main e async (streaming/restore): rejeicao apos o clique
// nao pode deixar menu oculto em 'jogando' sem retry (soft-lock).
await (async () => {
  const el = elementoFalso();
  let tentativas = 0;
  let assinaturas = 0;
  const bootPronto = {
    snapshot: () => ({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 }),
    assinar: () => { assinaturas++; return () => {}; },
  };
  const menu = createStartScreen(el, { search: '', timer: false, boot: bootPronto,
    onJogar: async () => { tentativas++; if (tentativas === 1) throw new Error('restore quebrou'); } });
  const erroOriginal = console.error;
  const errosLogados = [];
  console.error = (e) => errosLogados.push(e?.message ?? String(e));
  // Navegador: ocultar o menu no entrar() com o Jogar focado derruba
  // o foco p/ o body. Sem rearmar, a reversao nao refocava nada
  // (focouJogar ja gasto no pronto) e o anunciador seguia no
  // "Cidade pronta" ja falado, sem ouvir a falha.
  const corpo = {};
  el.ownerDocument = { activeElement: corpo, body: corpo };
  el.filhos.get('[data-menu-jogar]').focou = false;
  try {
    el.filhos.get('[data-menu-jogar]').listeners.click();
    assert.equal(menu.snapshot().estado, 'jogando', 'entrada async em voo esconde o menu');
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    console.error = erroOriginal;
  }
  assert.equal(menu.snapshot().estado, 'menu-pronto', 'rejeicao async volta ao menu');
  assert.equal(el.hidden, false, 'menu visivel de novo');
  assert.equal(el.filhos.get('[data-menu-jogar]').focou, true,
    'reversao devolve o foco ao Jogar (tinha caido no body)');
  assert.equal(menu.snapshot().acessibilidade.focoAtual, 'jogar');
  assert.ok(el.filhos.get('[data-menu-anuncio]').textContent.includes('restore quebrou'),
    'erro de entrada anunciado ao leitor de tela');
  assert.equal(menu.snapshot().erroEntrada, 'restore quebrou', 'erro declarado no snapshot');
  assert.ok(el.filhos.get('[data-menu-missao-nota]').textContent.includes('restore quebrou'),
    'erro declarado no cartao');
  assert.deepEqual(errosLogados, ['restore quebrou'], 'erro nao some: vai ao console');
  assert.equal(assinaturas, 2, 'assinatura do boot religada apos reverter');
  // O clique que falhou nao reentra sozinho: tick do polling fallback
  // ou evento do boot (atualizar) sem clique novo nao chama onJogar
  // de novo — rejeicao persistente nao vira loop de tentativas.
  assert.equal(menu.snapshot().clicouJogar, false, 'clique que falhou e consumido');
  menu.atualizar();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(tentativas, 1, 'atualizar sem clique nao reentra');
  assert.equal(menu.snapshot().estado, 'menu-pronto');
  el.filhos.get('[data-menu-jogar]').listeners.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(menu.snapshot().estado, 'jogando', 'retry entra');
  assert.equal(menu.snapshot().erroEntrada, null, 'erro limpo na entrada que deu certo');
  assert.equal(tentativas, 2);
  menu.dispose();
  passou++;
  console.log('ok onJogar async que rejeita volta ao menu (sem soft-lock)');
})();

// Boot que vira 'erro' DURANTE a entrada async (contexto WebGL
// perdido no restore): a reversao relia so o snapshot velho e
// anunciava "Cidade pronta" com Jogar habilitado sobre boot em erro.
await (async () => {
  const el = elementoFalso();
  let tentativas = 0;
  let bootSnap = { status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 };
  const boot = { snapshot: () => bootSnap, assinar: () => () => {} };
  const menu = createStartScreen(el, { search: '', timer: false, boot,
    onJogar: async () => {
      tentativas++;
      bootSnap = { status: 'erro', etapa: 'pronto', rotulo: 'Pronto', progresso: 1,
        erro: { titulo: 'Contexto WebGL perdido', dica: 'Recarregue a página.' } };
      throw new Error('restore falhou');
    } });
  const erroOriginal = console.error;
  console.error = () => {};
  try {
    el.filhos.get('[data-menu-jogar]').listeners.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    console.error = erroOriginal;
  }
  assert.equal(menu.snapshot().estado, 'erro', 'reversao le o boot fresco, nao o snapshot velho');
  assert.equal(el.hidden, false, 'menu visivel de novo');
  assert.equal(el.filhos.get('[data-menu-erro]').hidden, false, 'painel de erro visivel');
  assert.equal(el.filhos.get('[data-menu-erro-titulo]').textContent, 'Contexto WebGL perdido');
  assert.equal(el.filhos.get('[data-menu-jogar]').disabled, true, 'Jogar desabilitado em erro');
  assert.equal(menu.snapshot().clicouJogar, false, 'clique que falhou e consumido');
  // Contexto restaurado: volta a menu-pronto sem reentrar sozinho.
  bootSnap = { status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 };
  menu.atualizar();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(menu.snapshot().estado, 'menu-pronto');
  assert.equal(tentativas, 1, 'sem reentrada automatica apos erro');
  menu.dispose();
  passou++;
  console.log('ok reversao de entrada le boot fresco (erro durante onJogar async)');
})();

t('recomecar com foco no botao nao derruba o foco p/ o body', () => {
  // Teclado: Tab ate Recomecar + Enter. O sucesso esconde o botao
  // focado e o navegador derruba o foco p/ o body; o focouJogar ja
  // gasto nao devolvia (focoAtual seguia 'jogar' mentindo).
  const montar = (bootSnap) => {
    const el = elementoFalso();
    const body = { tagName: 'BODY' };
    const doc = { body, documentElement: { tagName: 'HTML' }, activeElement: body,
      addEventListener() {}, removeEventListener() {} };
    el.ownerDocument = doc;
    for (const sel of ['[data-menu-jogar]', '[data-menu-recomecar]', '[data-menu-retry]']) {
      const b = el.filhos.get(sel);
      b.ownerDocument = doc;
      b.focus = () => { b.focou = true; doc.activeElement = b; };
    }
    const mapa = new Map([[SAVE_MISSAO_KEY,
      '{"versao":2,"concluidas":[],"etapaId":"olhar","posicao":[0,10,0]}']]);
    const storage = { getItem: (k) => mapa.get(k) ?? null,
      setItem: (k, v) => mapa.set(k, String(v)), removeItem: (k) => mapa.delete(k) };
    const menu = createStartScreen(el, { search: '', timer: false, storage,
      boot: { snapshot: () => bootSnap } });
    return { el, doc, mapa, menu };
  };
  // Pronto: foco vai p/ Jogar (agora sem Continuar).
  {
    const { el, doc, mapa, menu } = montar(
      { status: 'pronto', etapa: 'pronto', progresso: 1 });
    const recomecar = el.filhos.get('[data-menu-recomecar]');
    doc.activeElement = recomecar;
    recomecar.listeners.click();
    assert.equal(recomecar.hidden, true);
    assert.equal(mapa.has(SAVE_MISSAO_KEY), false, 'save apagado');
    assert.equal(doc.activeElement, el.filhos.get('[data-menu-jogar]'),
      'foco move p/ Jogar, nao cai no body');
    assert.equal(menu.snapshot().acessibilidade.focoAtual, 'jogar');
    menu.dispose();
  }
  // Erro do boot: Jogar desabilitado, foco vai p/ o retry.
  {
    const { el, doc, menu } = montar({ status: 'erro', etapa: 'manifest',
      progresso: 0.05, erro: { titulo: 'Falhou', dica: 'Tente de novo.' } });
    const recomecar = el.filhos.get('[data-menu-recomecar]');
    doc.activeElement = recomecar;
    recomecar.listeners.click();
    assert.equal(recomecar.hidden, true);
    assert.equal(doc.activeElement, el.filhos.get('[data-menu-retry]'),
      'em erro, foco move p/ o retry');
    assert.equal(menu.snapshot().acessibilidade.focoAtual, 'retry');
    menu.dispose();
  }
  // Clique sem foco no botao nao rouba o foco de onde estava.
  {
    const { el, doc, menu } = montar(
      { status: 'pronto', etapa: 'pronto', progresso: 1 });
    const controles = el.filhos.get('[data-menu-controles]');
    doc.activeElement = controles;
    el.filhos.get('[data-menu-recomecar]').listeners.click();
    assert.equal(doc.activeElement, controles, 'sem foco no Recomecar, nao mexe');
    menu.dispose();
  }
});

t('trava de clima/vida deriva da URL sem fiacao explicita (#5)', () => {
  // Menu criado como o main cria (sem climaTravado/vidaLigada) numa
  // sessao ?clima=chuva&vida=0: seletor desabilitado com motivo e
  // fila pre-interativa nao salva clima divergente sem efeito.
  const el = elementoFalso();
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  const menu = createStartScreen(el, {
    search: '?clima=chuva&vida=0', timer: false, storage,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) },
    preMenu: { opcoes: { clima: 'nevoa' }, fila: [] },
  });
  assert.equal(menu.snapshot().opcoes.climaTravado, 'chuva');
  assert.equal(menu.snapshot().opcoes.vidaLigada, false);
  assert.equal(el.filhos.get('[data-menu-opcao-clima]').disabled, true);
  assert.equal(el.filhos.get('[data-menu-opcao-clima]').value, 'chuva');
  assert.match(el.filhos.get('[data-menu-opcoes-nota]').textContent, /Clima fixado pela URL/);
  assert.match(el.filhos.get('[data-menu-opcoes-nota]').textContent, /Sem vida visual/);
  assert.ok(!mem.has(SETTINGS_KEY), 'clima travado nao persiste divergencia da fila pre-menu');
  menu.dispose();
  const livre = createStartScreen(elementoFalso(), {
    search: '?ruas=1', timer: false,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) },
  });
  assert.equal(livre.snapshot().opcoes.climaTravado, null);
  assert.equal(livre.snapshot().opcoes.vidaLigada, true);
  livre.dispose();
  // Explicita malformada nao liga por coercao (mesma regua da pausa):
  // 'false'/0/null declaram sem vida visual, com o aviso na nota;
  // true explicito segue vencendo a URL.
  for (const vidaLigada of ['false', 0, null]) {
    const elMau = elementoFalso();
    const mau = createStartScreen(elMau, {
      search: '?ruas=1', timer: false, vidaLigada,
      boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) },
    });
    assert.equal(mau.snapshot().opcoes.vidaLigada, false,
      `vidaLigada explicita ${JSON.stringify(vidaLigada)} nao liga`);
    assert.match(elMau.filhos.get('[data-menu-opcoes-nota]').textContent,
      /Sem vida visual/);
    mau.dispose();
  }
  const forcada = createStartScreen(elementoFalso(), {
    search: '?vida=0', timer: false, vidaLigada: true,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) },
  });
  assert.equal(forcada.snapshot().opcoes.vidaLigada, true,
    'true explicito vence a URL');
  forcada.dispose();
});

t('trava de camera deriva da URL sem fiacao explicita (?camera=tp)', () => {
  // Canonico ?camera=tp entra em terceira pessoa (main ignora o
  // cameraModo do menu com ?camera=/?topdown=0): seletor desabilita
  // no modo efetivo com motivo, e nem a fila pre-interativa nem o
  // change salvam modo divergente sem efeito nesta sessao.
  assert.equal(travaCameraDaUrl('?camera=tp', 'top-down'), 'terceira-pessoa');
  assert.equal(travaCameraDaUrl('?topdown=0', 'top-down'), 'primeira-pessoa');
  assert.equal(travaCameraDaUrl('?camera=lixo', 'terceira-pessoa'), 'terceira-pessoa',
    'camera invalida cai no salvo, mas segue travada como no main');
  assert.equal(travaCameraDaUrl('?ruas=1', 'top-down'), null);
  // Search objeto/pares nao trava a camera sem ?camera= na URL.
  assert.equal(travaCameraDaUrl({ camera: 'tp' }, 'top-down'), null);
  assert.equal(travaCameraDaUrl([['topdown', '0']], 'top-down'), null);
  const el = elementoFalso();
  const bruto = JSON.stringify({ modo: 'top-down', alturaTopDown: 44 });
  const mem = new Map([[CAMERA_KEY, bruto]]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  const menu = createStartScreen(el, {
    search: '?camera=tp', timer: false, storage,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) },
    preMenu: { opcoes: { cameraModo: 'primeira-pessoa' }, fila: [] },
  });
  assert.equal(menu.snapshot().opcoes.cameraTravada, 'terceira-pessoa');
  assert.equal(menu.snapshot().opcoes.cameraModo, 'terceira-pessoa');
  assert.equal(el.filhos.get('[data-menu-opcao-camera]').disabled, true);
  assert.equal(el.filhos.get('[data-menu-opcao-camera]').value, 'terceira-pessoa');
  assert.match(el.filhos.get('[data-menu-opcoes-nota]').textContent, /Câmera fixada pela URL/);
  assert.match(menu.snapshot().missao.cameraTexto, /Câmera fixada pela URL.*terceira pessoa/);
  assert.equal(mem.get(CAMERA_KEY), bruto, 'fila pre-menu nao salva divergencia');
  el.filhos.get('[data-menu-opcao-camera]').listeners.change({ target: { value: 'primeira-pessoa' } });
  assert.equal(mem.get(CAMERA_KEY), bruto, 'change travado nao salva divergencia');
  assert.equal(el.filhos.get('[data-menu-opcao-camera]').value, 'terceira-pessoa');
  const avisos = [];
  menu.ligarOpcoes((o) => avisos.push(o));
  assert.equal(avisos[0].cameraModo, 'terceira-pessoa', 'aviso declara o modo efetivo');
  menu.dispose();
  const livre = createStartScreen(elementoFalso(), {
    search: '?ruas=1', timer: false,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) },
  });
  assert.equal(livre.snapshot().opcoes.cameraTravada, null);
  livre.dispose();
});

t('nota de opcoes aria-live nao muta a cada input com o mesmo texto', () => {
  // A nota e role=status/aria-live: renderOpcoes atribuia base +
  // sufixos (3 mutacoes) a cada input de FOV, mesmo com o texto
  // final identico — leitor de tela anunciava a nota em loop.
  const el = elementoFalso();
  const nota = el.filhos.get('[data-menu-opcoes-nota]');
  let valorNota = '';
  let atribuicoes = 0;
  Object.defineProperty(nota, 'textContent', {
    get: () => valorNota,
    set: (v) => { atribuicoes++; valorNota = v; },
  });
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  const menu = createStartScreen(el, {
    search: '?clima=chuva&vida=0', timer: false, storage,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.5 }) },
  });
  assert.equal(atribuicoes, 1, 'criacao escreve a nota uma vez, ja com os sufixos');
  menu.ligarOpcoes(() => {});
  assert.equal(atribuicoes, 2, 'texto mudou (vale na hora): uma escrita');
  for (const fov of ['70', '71', '72', '73']) {
    el.filhos.get('[data-menu-opcao-fov]').listeners.input({ target: { value: fov } });
  }
  assert.equal(atribuicoes, 2, 'inputs de FOV nao remutam a regiao live');
  assert.match(valorNota, /Vale na hora/);
  assert.match(valorNota, /Clima fixado pela URL/);
  assert.match(valorNota, /Sem vida visual/);
  menu.dispose();
});

t('opcoes malformadas nao ligam timer nem viram loop ocupado de render', () => {
  // timer:'false'/1 ligava o intervalo invertendo o declarado e
  // relogioMs/timerMs NaN/0/negativo/string iam crus ao setInterval
  // (clamp p/ ~1 ms): render/polling em loop ocupado no menu,
  // saturando o PC fraco justamente durante o boot.
  const original = globalThis.setInterval;
  const periodos = [];
  globalThis.setInterval = (fn, ms) => { periodos.push(ms); return { unref() {} }; };
  const bootAssina = {
    assinar: () => () => {},
    snapshot: () => ({ status: 'carregando', progresso: 0.1 }),
  };
  const bootPolling = { snapshot: bootAssina.snapshot };
  try {
    for (const timer of ['false', 1, false]) {
      periodos.length = 0;
      createStartScreen(elementoFalso(), { search: '', storage: null, boot: bootAssina, timer }).dispose();
      assert.deepEqual(periodos, [], `timer ${JSON.stringify(timer)} nao liga`);
    }
    for (const relogioMs of [NaN, 0, -50, 'abc', Infinity, 2 ** 31]) {
      periodos.length = 0;
      createStartScreen(elementoFalso(), {
        search: '', storage: null, boot: bootAssina, timer: true, relogioMs,
      }).dispose();
      assert.deepEqual(periodos, [1000], `relogioMs ${relogioMs} cai no padrao`);
    }
    for (const timerMs of [NaN, 0, -50, 'abc', Infinity, 2 ** 31]) {
      periodos.length = 0;
      createStartScreen(elementoFalso(), {
        search: '', storage: null, boot: bootPolling, timerMs,
      }).dispose();
      assert.deepEqual(periodos, [200], `timerMs ${timerMs} cai no padrao`);
    }
    // Caminho valido inalterado: periodo legitimo e timer omitido.
    periodos.length = 0;
    createStartScreen(elementoFalso(), {
      search: '', storage: null, boot: bootAssina, relogioMs: 500,
    }).dispose();
    assert.deepEqual(periodos, [500], 'periodo valido respeitado');
    // Opcoes null/agoraPerf malformado nao derrubam a criacao.
    const menu = createStartScreen(elementoFalso(), null);
    menu.dispose();
    const menu2 = createStartScreen(elementoFalso(), {
      search: '', storage: null, boot: bootAssina, timer: false, agoraPerf: 'x',
    });
    assert.equal(typeof menu2.snapshot().menuInterativoEmMs, 'number');
    menu2.dispose();
    // Relogio que e funcao mas devolve lixo/lanca idem: agoraPerf
    // 'x'/NaN virava menuInterativoEmMs cru com interativo=true, e
    // agora quebrado derrubava a criacao ou tempoNoMenuMs NaN.
    for (const opcoesRelogio of [
      { agoraPerf: () => 'x' }, { agoraPerf: () => NaN },
      { agoraPerf: () => { throw new Error('perf'); } },
      { agora: () => NaN }, { agora: () => { throw new Error('clock'); } },
    ]) {
      const menuRelogio = createStartScreen(elementoFalso(), {
        search: '', storage: null, boot: bootAssina, timer: false, ...opcoesRelogio,
      });
      const snap = menuRelogio.snapshot();
      assert.ok(Number.isFinite(snap.menuInterativoEmMs), 'interativo finito');
      assert.ok(Number.isFinite(snap.tempoNoMenuMs), 'tempo no menu finito');
      menuRelogio.dispose();
    }
  } finally {
    globalThis.setInterval = original;
  }
});

t('painel aberto com foco no body: pronto/erro nao roubam o foco', () => {
  // Clique no fundo do painel aberto derruba o foco p/ o body; a
  // guarda antiga so olhava o activeElement e o pronto/erro focava
  // Jogar/retry por cima do painel — o Espaco seguinte (rolar o
  // painel) entrava no jogo ou recarregava a pagina.
  const body = {};
  let bootSnap = { status: 'carregando', etapa: 'cidade', rotulo: 'Cidade', progresso: 0.5 };
  const el = elementoFalso();
  el.ownerDocument = { activeElement: body, body };
  const menu = createStartScreen(el, { search: '', timer: false, boot: { snapshot: () => bootSnap } });
  el.filhos.get('[data-menu-opcoes]').listeners.click();
  el.ownerDocument.activeElement = body;
  bootSnap = { status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 };
  menu.atualizar();
  assert.equal(menu.snapshot().acessibilidade.painelAberto, 'opcoes');
  assert.notEqual(el.filhos.get('[data-menu-jogar]').focou, true,
    'pronto nao foca Jogar com painel aberto e foco no body');
  // Fechado o painel, o foco volta a ser do Jogar no proximo render.
  el.filhos.get('[data-menu-opcoes]').listeners.click();
  el.ownerDocument.activeElement = body;
  menu.atualizar();
  assert.equal(el.filhos.get('[data-menu-jogar]').focou, true);
  menu.dispose();

  bootSnap = { status: 'carregando', etapa: 'cidade', rotulo: 'Cidade', progresso: 0.5 };
  const el2 = elementoFalso();
  el2.ownerDocument = { activeElement: body, body };
  const menu2 = createStartScreen(el2, { search: '', timer: false, boot: { snapshot: () => bootSnap } });
  el2.filhos.get('[data-menu-opcoes]').listeners.click();
  el2.ownerDocument.activeElement = body;
  bootSnap = { status: 'erro', etapa: 'cidade', rotulo: 'Cidade', progresso: 0.5,
    erro: { titulo: 'Falha', dica: 'dica', mensagem: 'x' } };
  menu2.atualizar();
  assert.notEqual(el2.filhos.get('[data-menu-retry]').focou, true,
    'erro nao foca retry com painel aberto e foco no body');
  menu2.dispose();

  // Foco no proprio Jogar com painel aberto: desabilitar derruba p/
  // o body e o retry continua recebendo o foco (captura antes).
  bootSnap = { status: 'carregando', etapa: 'cidade', rotulo: 'Cidade', progresso: 0.5 };
  const el3 = elementoFalso();
  el3.ownerDocument = { activeElement: body, body };
  const menu3 = createStartScreen(el3, { search: '', timer: false, boot: { snapshot: () => bootSnap } });
  el3.filhos.get('[data-menu-opcoes]').listeners.click();
  el3.ownerDocument.activeElement = el3.filhos.get('[data-menu-jogar]');
  bootSnap = { status: 'erro', etapa: 'cidade', rotulo: 'Cidade', progresso: 0.5,
    erro: { titulo: 'Falha', dica: 'dica', mensagem: 'x' } };
  menu3.atualizar();
  assert.equal(el3.filhos.get('[data-menu-retry]').focou, true,
    'erro com foco no Jogar move p/ o retry mesmo com painel aberto');
  menu3.dispose();
});

// Getter hostil nas opcoes derrubava a criacao do menu na leitura
// crua (storage/search/boot/onJogar/travas/...), e trava mutante
// era lida varias vezes. Ilegivel vale o padrao do campo (travas
// derivam da URL como omitidas), campo sao ao lado segue valendo.
t('opcoes com getter hostil nao derrubam a criacao do menu', () => {
  const hostil = (chave) => Object.defineProperty(
    { timer: false, search: '' }, chave,
    { get() { throw new Error('boom'); } });
  for (const chave of ['storage', 'onJogar', 'onOpcoes', 'search',
    'agora', 'boot', 'onRetry', 'timer', 'webdriver', 'climaTravado',
    'vidaLigada', 'cameraTravada', 'preMenu', 'relogioMs', 'timerMs',
    'agoraPerf']) {
    const menu = createStartScreen(null, hostil(chave));
    assert.equal(menu.snapshot().estado, 'menu-carregando', `getter de ${chave}`);
    menu.dispose();
  }
  // Campo sao ao lado do hostil segue valendo: autostart da URL.
  const mista = Object.defineProperty(
    { timer: false, search: '?autostart=1' }, 'storage',
    { get() { throw new Error('boom'); } });
  const menuMisto = createStartScreen(null, mista);
  assert.equal(menuMisto.snapshot().estado, 'jogando', 'search sao preservado');
  menuMisto.dispose();
  let leituras = 0;
  const mutante = { timer: false, search: '' };
  Object.defineProperty(mutante, 'climaTravado', {
    get() { leituras++; return 'dia'; },
  });
  const menuMutante = createStartScreen(null, mutante);
  assert.equal(leituras, 1, 'climaTravado lido uma vez so');
  menuMutante.dispose();
});

// Fronteira de evento fora da regua da pausa/ajuda: getter hostil
// em modificador/key/target/value/checked lancava no handler,
// ctrlKey:'false' engolia Esc/seta, preventDefault nao-funcao
// lancava antes de fechar o painel e checked:'false' (Boolean)
// ligava a opcao sem marcar.
t('evento hostil/coagido nao derruba menu nem inventa opcao', () => {
  const el = elementoFalso();
  const menu = createStartScreen(el, {
    search: '', timer: false,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) },
  });
  const hostil = (chave, base = {}) => Object.defineProperty(
    { ...base }, chave, { get() { throw new Error('boom'); } });
  // Abre controles e fecha com Esc mesmo com modificador coagido/
  // hostil e preventDefault/stopPropagation nao-funcao.
  el.filhos.get('[data-menu-controles]').listeners.click();
  assert.equal(menu.snapshot().acessibilidade.painelAberto, 'controles');
  el.listeners.keydown({ key: 'Escape', ctrlKey: 'false',
    preventDefault: 'false', stopPropagation: 'false' });
  assert.equal(menu.snapshot().acessibilidade.painelAberto, null, "ctrlKey 'false' nao engole o Esc");
  el.filhos.get('[data-menu-controles]').listeners.click();
  el.listeners.keydown(hostil('ctrlKey', { key: 'Escape' }));
  assert.equal(menu.snapshot().acessibilidade.painelAberto, null, 'modificador hostil vale ausente');
  el.listeners.keydown(hostil('key'));
  el.listeners.keydown(hostil('target', { key: 'ArrowDown' }));
  // Change hostil vale sem mudanca; checked coagido nao liga.
  const qualidade = el.filhos.get('[data-menu-opcao-qualidade]');
  qualidade.listeners.change({ target: { value: 'baixa' } });
  assert.equal(menu.snapshot().opcoes.settings.qualidade, 'baixa');
  qualidade.listeners.change(hostil('target'));
  qualidade.listeners.change({ target: hostil('value') });
  assert.equal(menu.snapshot().opcoes.settings.qualidade, 'baixa',
    'change hostil nao muda nem derruba');
  const bob = el.filhos.get('[data-menu-opcao-bobCorrida]');
  bob.listeners.change({ target: { checked: false } });
  assert.equal(menu.snapshot().opcoes.settings.bobCorrida, false);
  bob.listeners.change({ target: { checked: 'false' } });
  assert.equal(menu.snapshot().opcoes.settings.bobCorrida, false,
    "checked 'false' nao liga sem marcar");
  bob.listeners.change({ target: hostil('checked') });
  assert.equal(menu.snapshot().opcoes.settings.bobCorrida, false,
    'checked hostil vale sem mudanca');
  bob.listeners.change({ target: { checked: true } });
  assert.equal(menu.snapshot().opcoes.settings.bobCorrida, true,
    'checked sao segue valendo');
  menu.dispose();
});

// Consulta de sub-elemento fora da regua: querySelector nao-funcao/
// hostil/que lanca e Jogar primitivo lancavam TypeError/erro cru na
// criacao, em vez do erro declarado de markup ausente; filho
// opcional primitivo derrubava o render na escrita de hidden/value.
t('querySelector ilegivel e filho primitivo valem ausente declarado', () => {
  const hostil = Object.defineProperty({}, 'querySelector',
    { get() { throw new Error('boom'); } });
  for (const el of [{ querySelector: 'false' }, hostil,
    { querySelector() { throw new Error('boom'); } },
    { querySelector: (sel) => (sel === '[data-menu-jogar]' ? 'x' : null) },
    { querySelector: (sel) => (sel === '[data-menu-jogar]' ? 42 : null) }]) {
    assert.throws(() => createStartScreen(el, { search: '', timer: false }),
      /markup do menu ausente/, 'Jogar ilegivel e markup ausente, nao erro cru');
  }
  // Filho opcional primitivo vale ausente; o sao ao lado segue exato.
  const el = elementoFalso();
  el.filhos.set('[data-menu-opcoes-painel]', 'x');
  el.filhos.set('[data-menu-opcao-qualidade]', 42);
  el.filhos.set('[data-menu-missao-objetivo]', 'false');
  const menu = createStartScreen(el, { search: '', timer: false });
  assert.equal(menu.snapshot().estado, 'menu-carregando');
  assert.match(el.filhos.get('[data-menu-jogar]').textContent, /Jogar/,
    'Jogar sao segue renderizando');
  menu.dispose();
});

// Sub-elemento objeto com setter hostil/congelado lancava na escrita
// crua do render (disabled/textContent/innerHTML/hidden/value/style)
// e derrubava a criacao inteira; campo ilegivel vale sem DOM, o sao
// ao lado segue renderizando (regua escreverCampo, SSOT das telas).
t('setter hostil/congelado no filho degrada sem derrubar o menu', () => {
  const hostil = (campo) => Object.defineProperty(
    { hidden: false, disabled: false, textContent: '', listeners: {},
      addEventListener(ev, fn) { this.listeners[ev] = fn; }, focus() {} },
    campo, { get() { throw new Error('boom'); }, set() { throw new Error('boom'); } });
  for (const [sel, filho] of [
    ['[data-menu-jogar]', hostil('disabled')],
    ['[data-menu-missao-objetivo]', hostil('textContent')],
    ['[data-menu-creditos-conteudo]', Object.freeze({})],
    ['[data-menu-opcoes-painel]', Object.freeze({ hidden: true })],
    ['[data-menu-opcao-qualidade]', hostil('value')],
    ['[data-menu-barra-fill]', hostil('style')],
  ]) {
    const el = elementoFalso();
    el.filhos.set(sel, filho);
    const menu = createStartScreen(el, { search: '', timer: false });
    assert.equal(menu.snapshot().estado, 'menu-carregando', sel);
    menu.dispose();
  }
  // Raiz com hidden hostil idem; Jogar sao segue exato.
  const el = elementoFalso();
  Object.defineProperty(el, 'hidden',
    { get() { return false; }, set() { throw new Error('boom'); } });
  const menu = createStartScreen(el, { search: '', timer: false });
  assert.match(el.filhos.get('[data-menu-jogar]').textContent, /Jogar/);
  menu.dispose();
});


// Proxy revogado lancava ate no Array.isArray das fronteiras
// puras do menu (dicas/anuncios/descarte/bootSnap/pre-menu) e
// ownerDocument hostil lancava no render; ilegivel vale o
// fallback declarado, sem derrubar a tela de recuperacao.
t('proxy revogado e ownerDocument hostil degradam sem derrubar o menu', () => {
  const revogado = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
  assert.equal(dicaPara(0, revogado()), '');
  assert.equal(dicaPara(0, [{}, 'dica sa']), 'dica sa', 'item nao-texto sai da rotacao');
  assert.equal(decidirAnunciosBoot({ estado: 'erro', jaAnunciados: revogado() }).length, 1);
  assert.equal(resumoMissaoMenu({ saveDescartado: revogado() }).saveDescartado, null);
  const el = elementoFalso();
  Object.defineProperty(el, 'ownerDocument',
    { get() { throw new Error('boom'); } });
  const menu = createStartScreen(el, { search: '', timer: false,
    boot: { snapshot: () => revogado() },
    preMenu: { opcoes: revogado(), fila: revogado() } });
  assert.equal(menu.snapshot().estado, 'menu-carregando');
  menu.atualizar(revogado());
  menu.atualizar({ status: 'erro', erro: revogado() });
  assert.equal(menu.snapshot().estado, 'erro', 'erro sao ao lado segue valendo');
  menu.dispose();
});

t('snapshot e fotografia: mutar eta/save/descarte nao envenena o menu', () => {
  // eta/save/saveDescartado saiam crus (objetos vivos): consumidor
  // do snapshot mutando o recebido envenenava o snapshot seguinte
  // (eta/save com texto/pontos inventados, motivo de descarte
  // mutado sumindo da nota no proximo montarResumoMenu) — mesma
  // regua "snapshot e fotografia" ja fechada no boot.
  const save = montarSaveMissao({ concluidas: ['olhar'], posicao: [10, 68, -20], duracaoMs: 1000 });
  const mem = new Map([[SAVE_MISSAO_KEY, JSON.stringify(save)]]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const menu = createStartScreen(elementoFalso(), { search: '', timer: false, storage,
    boot: { snapshot: () => ({ status: 'carregando', etapa: 'cidade', rotulo: 'Cidade', progresso: 0.5 }) } });
  const s1 = menu.snapshot();
  s1.eta.texto = 'envenenado';
  s1.missao.save.texto = 'envenenado';
  s1.missao.save.pontos = 999999;
  const s2 = menu.snapshot();
  assert.notEqual(s2.eta.texto, 'envenenado');
  assert.match(s2.missao.save.texto, /etapa 2/);
  assert.equal(s2.missao.save.pontos, null);
  menu.dispose();
  const mem2 = new Map([[SAVE_MISSAO_KEY, '{quebrado']]);
  const storage2 = { getItem: (k) => mem2.get(k) ?? null, setItem: (k, v) => mem2.set(k, v), removeItem: (k) => mem2.delete(k) };
  const menu2 = createStartScreen(elementoFalso(), { search: '', timer: false, storage: storage2,
    boot: { snapshot: () => ({ status: 'carregando', progresso: 0.1 }) } });
  menu2.snapshot().missao.saveDescartado.motivo = 'inventado';
  assert.equal(menu2.snapshot().missao.saveDescartado.motivo, 'json-invalido');
  menu2.dispose();
});

console.log(`test-tela-inicio: ${passou}/${passou} ok`);
