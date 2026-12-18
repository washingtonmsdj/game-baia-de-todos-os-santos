// Varredura acessibilidade/i18n pt-BR: foco de dialogo modal
// (pausa/ajuda), live region do HUD de diagnostico, decimal pt-BR,
// lang dos labs e contratos do index/styles. Sem navegador.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  focaveisDialogo, abrirDialogoFoco, fecharDialogoFoco, prenderTabDialogo,
} from '../src/dialogoFoco.js';
import { formatarSensibilidade, htmlPausa, defaultSettings } from '../src/pauseMenu.js';
import { creditosHtml } from '../src/creditosCore.mjs';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const ler = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

function fakeBotao(doc, nome) {
  return {
    nome, isConnected: true,
    focus() { doc.activeElement = this; },
    closest() { return null; },
  };
}
function fakeDialogo() {
  const doc = { activeElement: null };
  const botoes = ['continuar', 'reiniciar', 'ajuda'].map((n) => fakeBotao(doc, n));
  const el = {
    ownerDocument: doc,
    querySelectorAll: () => botoes,
    querySelector: (sel) => botoes.find((b) => sel.includes(b.nome)) ?? null,
  };
  return { doc, botoes, el };
}

check('abrir dialogo foca o primario e fechar devolve a quem abriu', () => {
  const { doc, botoes, el } = fakeDialogo();
  const hud = fakeBotao(doc, 'pause-btn');
  doc.activeElement = hud;
  const anterior = abrirDialogoFoco(el, '[data-pause-action="continuar"]');
  assert.equal(doc.activeElement, botoes[0]);
  fecharDialogoFoco(anterior, hud);
  assert.equal(doc.activeElement, hud);
});

check('fechar com anterior oculto cai no botao reserva, nao no body', () => {
  const { doc, el } = fakeDialogo();
  const oculto = fakeBotao(doc, 'ajuda-na-pausa');
  oculto.closest = () => ({ hidden: true });
  const reserva = fakeBotao(doc, 'help-btn');
  fecharDialogoFoco(oculto, reserva);
  assert.equal(doc.activeElement, reserva);
  assert.equal(focaveisDialogo(el).length, 3);
  assert.deepEqual(focaveisDialogo(null), []);
});

check('abrir pelo teclado (foco no body) fecha devolvendo ao botao reserva', () => {
  const { doc, botoes, el } = fakeDialogo();
  const body = fakeBotao(doc, 'body');
  body.tagName = 'BODY';
  body.ownerDocument = doc;
  doc.body = body;
  doc.activeElement = body; // Esc/P/H com mouse capturado
  const reserva = fakeBotao(doc, 'pause-btn');
  const anterior = abrirDialogoFoco(el, '[data-pause-action="continuar"]');
  assert.equal(doc.activeElement, botoes[0]);
  fecharDialogoFoco(anterior, reserva);
  assert.equal(doc.activeElement, reserva, 'foco nao cai no body');
});

check('Tab circula dentro do modal e nao escapa p/ o HUD', () => {
  const { doc, botoes, el } = fakeDialogo();
  const evento = (shiftKey = false) => ({
    code: 'Tab', shiftKey, prevented: false,
    preventDefault() { this.prevented = true; },
  });
  doc.activeElement = botoes[2];
  let e = evento(); assert.equal(prenderTabDialogo(el, e), true);
  assert.equal(e.prevented, true); assert.equal(doc.activeElement, botoes[0]);
  e = evento(true); assert.equal(prenderTabDialogo(el, e), true);
  assert.equal(doc.activeElement, botoes[2]);
  doc.activeElement = fakeBotao(doc, 'fora');
  e = evento(); assert.equal(prenderTabDialogo(el, e), true);
  assert.equal(doc.activeElement, botoes[0]);
  doc.activeElement = botoes[1];
  e = evento(); assert.equal(prenderTabDialogo(el, e), false);
  assert.equal(prenderTabDialogo(el, { code: 'Escape' }), false);
});

check('wrap do Tab foca sem preventScroll: cartao rolavel rola ate o controle', () => {
  // Ajuda/pausa/menu: cartao overflow:auto com max-height na
  // viewport. Shift+Tab do Fechar (topo) salta p/ o ultimo link de
  // creditos (fundo); focus({preventScroll:true}) focava fora da
  // vista sem rolar o cartao — foco invisivel. O salto do trap tem
  // de rolar como o Tab nativo entre vizinhos.
  const doc = { activeElement: null };
  const chamadas = [];
  const mk = (nome) => ({
    nome, isConnected: true, closest: () => null,
    focus(opcoes) { chamadas.push([nome, opcoes]); doc.activeElement = this; },
  });
  const fechar = mk('fechar'); const link = mk('ultimo-link');
  const el = { ownerDocument: doc, querySelectorAll: () => [fechar, link] };
  const evento = (shiftKey) => ({ code: 'Tab', shiftKey, preventDefault() {} });
  doc.activeElement = fechar;
  assert.equal(prenderTabDialogo(el, evento(true)), true);
  assert.equal(doc.activeElement, link);
  doc.activeElement = link;
  assert.equal(prenderTabDialogo(el, evento(false)), true);
  assert.equal(doc.activeElement, fechar);
  assert.deepEqual(chamadas.map(([nome]) => nome), ['ultimo-link', 'fechar']);
  for (const [, opcoes] of chamadas) {
    assert.notEqual(opcoes?.preventScroll, true,
      'foco do trap nao pode impedir a rolagem ate o controle');
  }
});

check('oculto/desabilitado/tabindex-1 fora da volta; primario invalido cai no 1o focavel', () => {
  const { doc, botoes, el } = fakeDialogo();
  const oculto = fakeBotao(doc, 'em-painel-oculto');
  oculto.closest = () => ({ hidden: true });
  const desabilitado = fakeBotao(doc, 'desabilitado');
  desabilitado.disabled = true;
  const painel = fakeBotao(doc, 'painel');
  painel.getAttribute = (k) => (k === 'tabindex' ? '-1' : null);
  el.querySelectorAll = () => [oculto, desabilitado, painel, ...botoes];
  assert.deepEqual(focaveisDialogo(el).map((b) => b.nome),
    ['continuar', 'reiniciar', 'ajuda']);
  // focus() em desabilitado e no-op no navegador: abrir nao pode
  // parar no primario invalido com o foco atras do modal.
  el.querySelector = () => desabilitado;
  abrirDialogoFoco(el, '[data-primario]');
  assert.equal(doc.activeElement, botoes[0]);
  // fechar p/ anterior desabilitado cai na reserva, nao no body.
  const reserva = fakeBotao(doc, 'pause-btn');
  fecharDialogoFoco(desabilitado, reserva);
  assert.equal(doc.activeElement, reserva);
  // focus que nao e funcao / seletor que lanca nao derruba o dialogo.
  fecharDialogoFoco({ focus: 'x', isConnected: true, closest: () => null }, reserva);
  assert.equal(doc.activeElement, reserva);
  el.querySelector = () => { throw new Error('seletor invalido'); };
  abrirDialogoFoco(el, '[');
  assert.equal(doc.activeElement, botoes[0]);
});

check('inert/invisivel por CSS/fieldset desabilitado fora da volta; seletor cobre focaveis reais', () => {
  // focus() em inert, invisivel por CSS (sem [hidden]) e controle
  // em fieldset[disabled] e no-op no navegador: na volta do Tab o
  // wrap morria neles com o foco atras do modal. E textarea/
  // summary/contenteditable/tabindex sao focaveis de verdade: fora
  // do seletor, o trap os pulava e o Tab escapava do modal.
  const { doc, botoes, el } = fakeDialogo();
  const inerte = fakeBotao(doc, 'inerte');
  inerte.inert = true;
  const filhoInerte = fakeBotao(doc, 'filho-de-inerte');
  filhoInerte.closest = (sel) => (sel.includes('[inert]') ? { inert: true } : null);
  const invisivel = fakeBotao(doc, 'invisivel-css');
  invisivel.checkVisibility = () => false;
  const emFieldset = fakeBotao(doc, 'em-fieldset-desabilitado');
  emFieldset.matches = (sel) => sel === ':disabled';
  let seletorUsado = '';
  el.querySelectorAll = (sel) => {
    seletorUsado = sel;
    return [inerte, filhoInerte, invisivel, emFieldset, ...botoes];
  };
  assert.deepEqual(focaveisDialogo(el).map((b) => b.nome),
    ['continuar', 'reiniciar', 'ajuda']);
  for (const trecho of ['textarea', 'summary', 'contenteditable', '[tabindex]']) {
    assert.ok(seletorUsado.includes(trecho), `seletor sem ${trecho}: ${seletorUsado}`);
  }
  // Wrap a partir do ultimo valido volta ao primeiro valido, nao
  // ao inert que encabeca a lista crua.
  doc.activeElement = botoes[2];
  const e = { code: 'Tab', shiftKey: false, preventDefault() {} };
  assert.equal(prenderTabDialogo(el, e), true);
  assert.equal(doc.activeElement, botoes[0]);
  // Fechar p/ anterior inert/invisivel cai na reserva; div sem
  // tabindex (tabIndex -1) nao e focavel nem programatico.
  const reserva = fakeBotao(doc, 'pause-btn');
  fecharDialogoFoco(inerte, reserva);
  assert.equal(doc.activeElement, reserva);
  fecharDialogoFoco(invisivel, reserva);
  assert.equal(doc.activeElement, reserva);
  const div = fakeBotao(doc, 'div-sem-tabindex');
  div.tagName = 'DIV'; div.tabIndex = -1;
  div.getAttribute = () => null;
  fecharDialogoFoco(div, reserva);
  assert.equal(doc.activeElement, reserva, 'div sem tabindex nao finge foco');
});

check('elemento/evento ilegiveis nao derrubam o trap nem os focaveis validos', () => {
  // Getter que lanca num focavel (fake/lab) zerava a lista inteira
  // pelo catch externo: abrir nao focava o valido, fechar lancava
  // em vez de cair na reserva e o Tab com preventDefault
  // nao-funcao lancava sem circular o foco.
  const { doc, botoes, el } = fakeDialogo();
  const mau = { nome: 'mau', focus() {}, get disabled() { throw new Error('boom'); } };
  el.querySelectorAll = () => [mau, ...botoes];
  el.querySelector = () => mau;
  assert.deepEqual(focaveisDialogo(el).map((b) => b.nome),
    ['continuar', 'reiniciar', 'ajuda']);
  abrirDialogoFoco(el, '[data-primario]');
  assert.equal(doc.activeElement, botoes[0], 'primario ilegivel cai no 1o valido');
  const reserva = fakeBotao(doc, 'pause-btn');
  fecharDialogoFoco(mau, reserva);
  assert.equal(doc.activeElement, reserva, 'anterior ilegivel cai na reserva');
  doc.activeElement = botoes[2];
  assert.equal(prenderTabDialogo(el,
    { code: 'Tab', shiftKey: 'false', preventDefault: 'false' }), true);
  assert.equal(doc.activeElement, botoes[0], 'Tab circula sem preventDefault valido');
  // ownerDocument ilegivel nao derruba o abrir.
  const elMau = { get ownerDocument() { throw new Error('boom'); },
    querySelector: () => null, querySelectorAll: () => botoes };
  assert.equal(abrirDialogoFoco(elMau), null);
  assert.equal(doc.activeElement, botoes[0]);
});

check('Tab a partir de painel tabindex=-1 segue a ordem do DOM (links de creditos)', () => {
  // Menu inicial: abrir Creditos foca o painel (tabindex=-1, fora da
  // ordem do Tab) e os links moram dentro dele. O trap pulava p/ o
  // primeiro focavel (Jogar): links inalcancaveis pelo teclado.
  const doc = { activeElement: null };
  const mk = (nome, ordem) => ({
    nome, ordem, isConnected: true, closest: () => null,
    focus() { doc.activeElement = this; },
    compareDocumentPosition(o) { return o.ordem > this.ordem ? 4 : 2; },
  });
  const jogar = mk('jogar', 1); const btn = mk('creditos', 2);
  const painel = mk('painel-creditos', 3);
  painel.getAttribute = (k) => (k === 'tabindex' ? '-1' : null);
  const link1 = mk('link1', 4); const link2 = mk('link2', 5);
  const dentro = [jogar, btn, painel, link1, link2];
  const el = {
    ownerDocument: doc,
    querySelectorAll: () => [jogar, btn, link1, link2],
    contains: (o) => dentro.includes(o),
  };
  const evento = (shiftKey = false) => ({
    code: 'Tab', shiftKey, preventDefault() {},
  });
  doc.activeElement = painel;
  assert.equal(prenderTabDialogo(el, evento()), true);
  assert.equal(doc.activeElement, link1, 'Tab do painel vai ao 1o link, nao ao Jogar');
  doc.activeElement = painel;
  assert.equal(prenderTabDialogo(el, evento(true)), true);
  assert.equal(doc.activeElement, btn, 'Shift+Tab do painel volta ao botao que abriu');
  // Foco fora do dialogo segue voltando p/ a ponta do modal.
  doc.activeElement = mk('hud-atras', 0);
  assert.equal(prenderTabDialogo(el, evento()), true);
  assert.equal(doc.activeElement, jogar);
});

check('menu inicial modal: aria-modal no index e Tab preso via dialogoFoco', () => {
  assert.match(ler('../index.html'),
    /id="tela-inicio"[^>]*role="dialog" aria-modal="true"/);
  const tela = ler('../src/telaInicio.js');
  assert.match(tela, /import \{[^}]*\bprenderTabDialogo\b[^}]*\} from '\.\/dialogoFoco\.js'/);
  assert.match(tela, /prenderTabDialogo\(elemento, e\)/);
});

check('tabindex positivo segue a ordem nativa do Tab, sem escapar do modal', () => {
  // Ordem nativa: positivos crescentes primeiro, depois naturais
  // na ordem do DOM. Com a lista na ordem do DOM, Shift+Tab no
  // primeiro nativo (tabindex=1 no meio) nao era consumido e o
  // foco escapava p/ tras do overlay.
  const { doc, botoes, el } = fakeDialogo();
  const [a, b, c] = botoes;
  a.tabIndex = 2; b.tabIndex = 1; c.tabIndex = 0;
  assert.deepEqual(focaveisDialogo(el).map((x) => x.nome),
    ['reiniciar', 'continuar', 'ajuda']);
  const evento = (shiftKey) => ({
    key: 'Tab', shiftKey, preventDefault() { this.prev = true; },
  });
  doc.activeElement = b; // primeiro nativo
  let e = evento(true);
  assert.equal(prenderTabDialogo(el, e), true);
  assert.equal(e.prev, true);
  assert.equal(doc.activeElement, c); // wrap p/ o ultimo nativo
  e = evento(false);
  assert.equal(prenderTabDialogo(el, e), true);
  assert.equal(doc.activeElement, b); // wrap de volta ao primeiro
  // Empate de tabindex positivo mantem a ordem do DOM; sem
  // tabindex positivo, a ordem e a do DOM como antes.
  a.tabIndex = 1;
  assert.deepEqual(focaveisDialogo(el).map((x) => x.nome),
    ['continuar', 'reiniciar', 'ajuda']);
  a.tabIndex = 0; b.tabIndex = 0;
  assert.deepEqual(focaveisDialogo(el).map((x) => x.nome),
    ['continuar', 'reiniciar', 'ajuda']);
});

check('sensibilidade em pt-BR: virgula decimal no rotulo', () => {
  assert.equal(formatarSensibilidade(1), '1,0×');
  assert.equal(formatarSensibilidade(0.3), '0,3×');
  assert.ok(htmlPausa(defaultSettings()).includes('1,0×'));
  assert.ok(!htmlPausa(defaultSettings()).includes('1.0×'));
  // Slider sem aria-valuetext anuncia o value cru ao leitor de tela
  // (0.3 com ponto, 68 sem unidade), contra o rotulo visivel pt-BR.
  const pausa = htmlPausa({ ...defaultSettings(), sensibilidade: 0.3, fov: 68 });
  assert.match(pausa, /data-setting="sensibilidade"[^>]*aria-valuetext="0,3×"/);
  assert.match(pausa, /data-setting="fov"[^>]*aria-valuetext="68 graus"/);
  assert.match(ler('../index.html'),
    /data-menu-opcao-fov[^>]*aria-valuetext="68 graus"/);
  assert.match(ler('../src/telaInicio.js'),
    /definirAtributo\(el\.opcaoFov, 'aria-valuetext'/);
  assert.match(ler('../src/pauseMenu.js'),
    /definirAtributo\(alvo, 'aria-valuetext'/);
});

check('index: diagnostico sem aria-live, svg decorativo oculto, progressbar', () => {
  const index = ler('../index.html');
  assert.match(index, /<html lang="pt-BR">/);
  assert.doesNotMatch(index, /id="runtime-hud"[^>]*aria-live/);
  assert.match(index, /id="runtime-hud"[^>]*role="region"/);
  assert.match(index, /<svg[^>]*aria-hidden="true"/);
  assert.match(index, /data-objetivo-trilho role="progressbar"[^>]*aria-valuenow="0"/);
  assert.match(index, /<canvas[^>]*aria-hidden="true"/);
});

check('todos os HTML do lab declaram lang pt-BR e viewport', () => {
  const htmls = readdirSync(new URL('..', import.meta.url))
    .filter((n) => n.endsWith('.html'));
  assert.ok(htmls.length >= 6);
  for (const nome of htmls) {
    const html = ler(`../${nome}`);
    assert.match(html, /<html lang="pt-BR">/, nome);
    assert.match(html, /name="viewport"/, nome);
  }
});

check('styles: foco visivel global e movimento reduzido nas barras', () => {
  const css = ler('../src/styles.css');
  // A lista espelha os focaveis do trap (dialogoFoco): link de
  // creditos (a[href] do creditosCore, no menu e na ajuda), textarea,
  // contenteditable e painel [tabindex] recebem o foco pelo Tab e
  // ficavam so com o outline padrao sobre fundo escuro.
  assert.match(css, /button:focus-visible,select:focus-visible,textarea:focus-visible,input:focus-visible,a\[href\]:focus-visible,summary:focus-visible,\[contenteditable\]:not\(\[contenteditable="false"\]\):focus-visible,\[tabindex\]:focus-visible\{outline:3px solid #e5be57;outline-offset:2px\}/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.boot-barra span,\.objetivo-trilho span\{transition:none\}\}/);
  // CSS critico inline pinta antes do styles.css: o shim abre
  // Opcoes focando o select e Creditos tem links alcancaveis por
  // Tab — sem a regra inline, esses focaveis ficavam so com o
  // outline padrao sobre fundo escuro ate o modulo carregar.
  const critico = ler('../index.html').split('</style>')[0];
  assert.match(critico, /\.menu-opcoes select:focus-visible,\.menu-opcoes input:focus-visible,\.menu-creditos a\[href\]:focus-visible\{outline:3px solid #e5be57;outline-offset:2px\}/);
  // Acoes do HUD (~400px) sem wrap e com scale(.92) cortavam o
  // botao Pausa fora da viewport estreita/zoom (overflow:hidden).
  assert.match(css, /@media\(max-width:700px\)\{\.actions\{flex-wrap:wrap;max-width:calc\(100vw - 20px\);transform:none\}\.hud details:has\(>#diagnostics\)\{top:142px\}\}/);
});

check('link de credito em nova aba avisa e tem nome acessivel, nao so a URL crua', () => {
  // Creditos (menu e ajuda, fonte unica creditosCore) abrem em nova
  // aba p/ nao descartar a sessao; sem aria-label o leitor de tela
  // anunciava a URL crua e a troca de aba era surpresa.
  const links = [...creditosHtml().matchAll(/<a [^>]*>[^<]*<\/a>/g)].map((m) => m[0]);
  assert.ok(links.length >= 6);
  for (const link of links) {
    assert.match(link, /target="_blank"/, link);
    assert.match(link, /aria-label="Site de [^"]+ \(abre em nova aba\)"/, link);
  }
  assert.match(links[0], /aria-label="Site de OpenStreetMap \(abre em nova aba\)"/);
});

console.log(`test-acessibilidade-i18n: ${passed} ok`);
