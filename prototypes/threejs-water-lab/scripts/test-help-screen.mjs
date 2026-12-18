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

test('links de creditos abrem em nova aba, sem descartar a sessao do jogo', () => {
  // Creditos sao modal do menu/ajuda (creditosCore, fonte unica):
  // link externo na mesma aba navegava para fora e perdia boot/
  // posicao/estado em memoria por um clique de consulta.
  const links = [...htmlAjuda({}).matchAll(/<a [^>]+>/g)].map((m) => m[0]);
  assert.ok(links.length >= 6, links.join('\n'));
  for (const link of links) {
    assert.ok(link.includes('target="_blank"'), link);
    assert.ok(link.includes('rel="noopener noreferrer"'), link);
  }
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

test('setModes/open idempotente com ajuda aberta nao derrubam o foco p/ o body', () => {
  // DOM falso fiel: reescrever innerHTML destroi os filhos; o focado
  // cai p/ body e nasce um Fechar novo (outro objeto), como no
  // navegador. Sem preservar, o foco ficava atras do modal.
  const body = { tagName: 'BODY' };
  const doc = { body, activeElement: body };
  const opcoesFoco = [];
  let fechar = null;
  const novoFechar = () => ({
    tagName: 'BUTTON', dataset: { helpClose: '' }, ownerDocument: doc,
    getAttribute: () => null, closest: () => null,
    focus(opcoes) { opcoesFoco.push(opcoes); doc.activeElement = this; },
  });
  const el = {
    dataset: {}, ownerDocument: doc,
    addEventListener() {}, removeEventListener() {},
    contains: (alvo) => alvo === fechar,
    querySelector: (sel) => (sel === '[data-help-close]' ? fechar : null),
    querySelectorAll: () => (fechar ? [fechar] : []),
  };
  let oculto = true;
  Object.defineProperty(el, 'hidden', {
    get() { return oculto; },
    set(v) { // esconder o focado derruba o foco p/ body no navegador
      oculto = v;
      if (v && doc.activeElement === fechar) doc.activeElement = body;
    },
  });
  Object.defineProperty(el, 'innerHTML', {
    get() { return this._html ?? ''; },
    set(v) {
      this._html = v;
      if (doc.activeElement === fechar) doc.activeElement = body;
      fechar = novoFechar();
    },
  });
  const help = createHelpScreen(el, { modes: {} });
  help.open();
  assert.equal(doc.activeElement, fechar, 'abrir foca o Fechar');
  help.setModes({ vehicle: true });
  assert.equal(doc.activeElement, fechar, 'setModes devolve o foco ao Fechar novo');
  // Sem preventScroll: o render recria o cartao rolavel (scrollTop
  // a 0) e foco devolvido a controle do fim sem rolar fica invisivel.
  assert.equal(opcoesFoco.at(-1), undefined, 'restauracao de foco rola ate o controle');
  help.open(); // idempotente re-renderiza: idem
  assert.equal(doc.activeElement, fechar, 'open idempotente nao perde o foco');
  help.close();
  assert.equal(doc.activeElement, body, 'fechar sem botao de reserva cai no body (declarado)');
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
  assert.ok(!index.includes('id="details"')); // duplicava ajuda/objetivo: removido
  assert.ok(index.includes('id="world-stats"')&&index.includes('id="fps"')); // stats seguem
  assert.ok(css.includes('#help-screen'));
  assert.ok(css.includes('.help-card'));
});


test('isBlocked (menu aberto) impede abrir por API/botao, nunca impede fechar (C6)', () => {
  const el = fakeEl(); const button = fakeEl(); let bloqueado = true;
  const help = createHelpScreen(el, { button, isBlocked: () => bloqueado });
  assert.equal(help.open(), false);
  button.fire('click', {});
  assert.equal(help.isOpen(), false);
  bloqueado = false;
  assert.equal(help.open(), true);
  bloqueado = true;
  assert.equal(help.close(), false); // fechar nunca e vetado
  assert.equal(help.isOpen(), false);
});

test('C7 ajuda ensina M/B/O e objetivo vem da fonte unica', () => {
  const html = htmlAjuda({ missaoCompleta: true });
  assert.ok(html.includes('Mapa e objetivo'));
  for (const tecla of ['<kbd>M</kbd>', '<kbd>B</kbd>', '<kbd>O</kbd>']) {
    assert.ok(html.includes(tecla), tecla);
  }
  assert.ok(html.includes('desça a pé até o Elevador Lacerda'));
  assert.ok(!html.includes('pelo Elevador'));
  assert.ok(html.includes('próximo waypoint'));
  const curta = htmlAjuda({ missaoCompleta: false });
  assert.ok(curta.includes('caminhe até a Junção'));
});

test('dispose e terminal: H da instancia velha nao alterna junto', () => {
  const el = fakeEl(); const button = fakeEl(); const toggles = [];
  const removidos = [];
  el.removeEventListener = (t) => removidos.push(t);
  button.removeEventListener = (t) => removidos.push(t);
  const help = createHelpScreen(el, { button, onToggle: (o) => toggles.push(o) });
  help.open();
  help.dispose();
  help.dispose(); // idempotente
  assert.equal(help.snapshot().disposed, true);
  assert.deepEqual(removidos.sort(), ['click', 'click']);
  assert.equal(help.close(), true, 'fechado congelado no dispose, sem onToggle novo');
  help.setModes({ vehicle: true });
  assert.equal(help.snapshot().modes.vehicle, undefined);
  assert.deepEqual(toggles, [true]);
});

test('dispose e terminal p/ handler enfileirado: Tab da instancia morta nao prende o foco', () => {
  const el = fakeEl(); const button = fakeEl();
  let aoTecla = null;
  const addOriginal = globalThis.addEventListener;
  const removeOriginal = globalThis.removeEventListener;
  globalThis.addEventListener = (tipo, fn) => { if (tipo === 'keydown') aoTecla = fn; };
  globalThis.removeEventListener = () => {};
  try {
    const help = createHelpScreen(el, { button });
    help.open();
    let consumidoVivo = false;
    aoTecla({ code: 'Tab', key: 'Tab', target: { tagName: 'BUTTON' }, preventDefault: () => { consumidoVivo = true; } });
    assert.equal(consumidoVivo, true, 'viva, a ajuda prende o Tab no modal');
    help.dispose();
    // removeEventListener nao cancela evento ja enfileirado/capturado:
    // a instancia morta nao pode seguir consumindo o Tab (a pausa ja
    // guardava; a ajuda nao, e o foco ficava preso atras do modal).
    let consumidoMorto = false;
    aoTecla({ code: 'Tab', key: 'Tab', target: { tagName: 'BUTTON' }, preventDefault: () => { consumidoMorto = true; } });
    assert.equal(consumidoMorto, false, 'morta, nao consome tecla nenhuma');
    aoTecla({ code: 'KeyH', target: { tagName: 'BODY' } });
    assert.equal(help.isOpen(), true, 'H enfileirado nao alterna a instancia morta');
  } finally {
    globalThis.addEventListener = addOriginal;
    globalThis.removeEventListener = removeOriginal;
  }
});

test('modos malformados nao ligam nem lancam: so true liga', () => {
  // Truthy coagido declarava modo ligado que nao esta; null lancava.
  for (const bruto of [null, 42, 'vehicle', [], { vehicle: 'false' }, { vehicle: 1 }]) {
    const html = htmlAjuda(bruto);
    assert.ok(html.includes('data-modo="vehicle" data-ligado="false"'), JSON.stringify(bruto));
    assert.ok(!html.includes('<strong>ligado</strong>'), JSON.stringify(bruto));
  }
  assert.ok(htmlAjuda({ vehicle: true }).includes('data-modo="vehicle" data-ligado="true"'));
  // missaoCompleta fora de true/false e o neutro (carregando), sem
  // prometer elevador nem tutorial curto.
  const neutro = htmlAjuda({ missaoCompleta: 'sim' });
  assert.ok(!neutro.includes('desça a pé até o Elevador Lacerda'));
  assert.ok(!neutro.includes('caminhe até a Junção'));
  const el = fakeEl();
  const help = createHelpScreen(el, { modes: { vehicle: 'false', inventado: true } });
  assert.equal(help.snapshot().modes.vehicle, false);
  assert.equal(help.snapshot().modes.inventado, undefined, 'chave desconhecida nao vaza');
  help.setModes({ vehicle: true });
  assert.equal(help.snapshot().modes.vehicle, true);
  help.setModes(null); // nao apaga nem lanca
  assert.equal(help.snapshot().modes.vehicle, true);
  help.setModes({ vehicle: 'false' });
  assert.equal(help.snapshot().modes.vehicle, false);
  assert.ok(el.innerHTML.includes('data-modo="vehicle" data-ligado="false"'));
  // Getter hostil/mutante nao derruba a ajuda nem inventa estado:
  // campo ilegivel vale ausente (desligado/neutro) sem apagar os
  // demais, e missaoCompleta e lido uma vez so.
  const hostil = {
    get vehicle() { throw new Error('boom'); },
    get missaoCompleta() { throw new Error('boom'); },
    water: true,
  };
  const htmlHostil = htmlAjuda(hostil);
  assert.ok(htmlHostil.includes('data-modo="vehicle" data-ligado="false"'));
  assert.ok(htmlHostil.includes('data-modo="water" data-ligado="true"'),
    'campo sao ao lado do ilegivel segue valendo');
  assert.ok(htmlAjuda(new Proxy({}, { has() { throw new Error('boom'); } }))
    .includes('data-modo="vehicle" data-ligado="false"'));
  let leituras = 0;
  const mutante = { get missaoCompleta() { leituras += 1; return leituras === 1 ? false : true; } };
  const curta = htmlAjuda(mutante);
  assert.equal(leituras, 1, 'missaoCompleta lido uma vez so');
  assert.ok(curta.includes('caminhe até a Junção'), 'false da 1a leitura e o declarado');
  help.setModes(hostil); // nao lanca nem apaga o vigente
  assert.equal(help.snapshot().modes.vehicle, false);
  assert.equal(help.snapshot().modes.water, true);
});

test('opcoes malformadas nao derrubam: null cai no padrao, callback so funcao', () => {
  // Fronteira fora da regua do boot/menu inicial/pausa: opcoes null
  // lancava na desestruturacao e isBlocked/onToggle 'false'
  // (truthy) lancavam TypeError ao abrir, com o estado ja mudado.
  for (const brutas of [null, 42, 'ajuda', []]) {
    const help = createHelpScreen(fakeEl(), brutas);
    assert.equal(help.open(), true, JSON.stringify(brutas));
    assert.equal(help.close(), false);
    help.dispose();
  }
  const help = createHelpScreen(fakeEl(), { isBlocked: 'false', onToggle: 'false' });
  assert.equal(help.open(), true, 'callback nao-funcao nao trava nem lanca');
  assert.equal(help.close(), false);
  help.dispose();
  // Elemento primitivo truthy passava no if(!el) e lancava
  // TypeError cru no innerHTML, em vez do erro declarado de
  // elemento ausente; ouvinte nao-funcao idem na criacao/dispose.
  for (const primitivo of ['false', 1, true]) {
    assert.throws(() => createHelpScreen(primitivo), /elemento #help-screen ausente/);
  }
  const semOuvinte = fakeEl();
  semOuvinte.addEventListener = 1;
  semOuvinte.removeEventListener = 'false';
  const ajudaSemOuvinte = createHelpScreen(semOuvinte);
  assert.equal(ajudaSemOuvinte.open(), true);
  assert.equal(ajudaSemOuvinte.dispose().disposed, true);
  // Callback real segue valendo: isBlocked veta, onToggle avisa.
  let toggles = 0;
  const vetada = createHelpScreen(fakeEl(),
    { isBlocked: () => true, onToggle: () => { toggles++; } });
  assert.equal(vetada.open(), false, 'isBlocked real segue vetando');
  assert.equal(toggles, 0);
  vetada.dispose();
});

console.log(`\n${passed}/${passed} testes verdes`);
