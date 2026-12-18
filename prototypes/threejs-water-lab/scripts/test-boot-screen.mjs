import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBootScreen, classificarErroBoot, BootTimeoutError, ETAPAS_BOOT, criarRelogioSeguro, escaparHtml } from '../src/bootScreen.js';

let passou = 0;
const testes = [];
function teste(nome, fn) { testes.push([nome, fn]); }

// Relógio falso determinístico (C7): o prazo do bootScreen usa o
// setTimeout global; trocar por fila manual elimina o flaky de timer
// real (40/90 ms sob carga de 15 agentes) sem afrouxar prazo nenhum.
// avancar(ms) dispara os timers vencidos na ordem; agora() alimenta a
// opção `agora` do módulo. Restaurar sempre (finally).
function relogioFalso(inicio = 1000) {
  let agora = inicio;
  let seq = 0;
  const pendentes = new Map();
  return {
    agora: () => agora,
    instalar() {
      const originais = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
      globalThis.setTimeout = (fn, ms) => { const id = ++seq; pendentes.set(id, { fn, em: agora + ms }); return id; };
      globalThis.clearTimeout = (id) => pendentes.delete(id);
      return () => { globalThis.setTimeout = originais.setTimeout; globalThis.clearTimeout = originais.clearTimeout; };
    },
    avancar(ms) {
      const alvo = agora + ms;
      for (;;) {
        const devidos = [...pendentes.entries()].filter(([, timer]) => timer.em <= alvo)
          .sort((a, b) => a[1].em - b[1].em);
        if (!devidos.length) break;
        const [id, timer] = devidos[0];
        pendentes.delete(id);
        agora = timer.em;
        timer.fn();
      }
      agora = alvo;
    },
  };
}

function elementoFalso() {
  const classes = new Set();
  const ouvintes = {};
  return {
    innerHTML: '',
    atributos: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, forcar) => (forcar ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    setAttribute(nome, valor) { this.atributos[nome] = valor; },
    removeAttribute(nome) { delete this.atributos[nome]; },
    addEventListener(tipo, fn) { ouvintes[tipo] = fn; },
    clicarRetry() { ouvintes.click?.({ target: { dataset: { bootRetry: '1' } } }); },
  };
}

teste('etapas nomeadas com cidade como etapa pesada', () => {
  const ids = ETAPAS_BOOT.map((e) => e.id);
  assert.deepEqual(ids.slice(0, 3), ['manifest', 'slice', 'redes']);
  assert.ok(ids.includes('cidade') && ids.at(-1) === 'pronto');
  const cidade = ETAPAS_BOOT.find((e) => e.id === 'cidade');
  assert.ok(ETAPAS_BOOT.every((e) => e.id === 'cidade' || e.peso < cidade.peso));
  // Congelado fundo: mutar etapa apagava o prazo sem progresso.
  assert.ok(Object.isFrozen(ETAPAS_BOOT)
    && ETAPAS_BOOT.every((e) => Object.isFrozen(e)));
  assert.throws(() => { cidade.timeoutMs = null; }, TypeError);
  assert.equal(cidade.timeoutMs, 120000);
});

teste('progresso ponderado sobe e nunca anda para tras', () => {
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  const p1 = boot.etapa('manifest').progresso;
  const p2 = boot.etapa('cidade', '0/50 setores', 0).progresso;
  const p3 = boot.progressoCidade(25, 50).progresso;
  assert.ok(p1 < p2 && p2 < p3 && p3 > 0.4 && p3 < 0.85, `${p1} ${p2} ${p3}`);
  assert.match(el.innerHTML, /Cidade oficial/);
  assert.match(el.innerHTML, /25\/50 setores/);
  assert.match(el.innerHTML, /role="progressbar"/);
  const p4 = boot.etapa('manifest').progresso; // regressao nao volta
  assert.equal(p4, p3);
});

teste('fracao/detalhe coagidos nao fabricam avanco nem [object Object]', () => {
  // Number(true)=1 declarava a cidade inteira carregada sem setor
  // nenhum; '0.5'/[0.5]/valueOf idem pela metade. Detalhe objeto
  // imprimia "[object Object]" e o circular quebrava o JSON do
  // snapshot. Fora da regua: inicio da etapa, sem detalhe.
  const inicioCidade = createBootScreen(elementoFalso(), { timer: false })
    .etapa('cidade', '0/25 setores', 0).progresso;
  for (const fracao of [true, '0.5', [0.5], { valueOf: () => 0.5 }, Infinity, Number.NaN]) {
    const boot = createBootScreen(elementoFalso(), { timer: false });
    assert.equal(boot.etapa('cidade', '0/25 setores', fracao).progresso, inicioCidade,
      `fracao coagida nao avanca: ${String(fracao)}`);
    boot.dispose();
  }
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  const circular = {}; circular.self = circular;
  const snap = boot.etapa('cidade', circular, 0);
  assert.equal(snap.detalhe, null, 'detalhe nao-texto vale sem detalhe');
  assert.ok(!el.innerHTML.includes('[object Object]'), el.innerHTML);
  assert.doesNotThrow(() => JSON.stringify(snap), 'snapshot serializavel p/ diagnostico');
  // Caminho valido intacto: fracao numerica e detalhe texto exatos.
  const valido = boot.etapa('cidade', '12/25 setores', 0.48);
  assert.equal(valido.detalhe, '12/25 setores');
  // Detalhe gigante tem teto de eco: 5 MB inchavam innerHTML,
  // historico e o JSON do snapshot sem limite.
  const gigante = boot.etapa('cidade', 'x'.repeat(5000000), 0.5);
  assert.equal(gigante.detalhe.length, 160, 'detalhe truncado no teto');
  assert.ok(el.innerHTML.length < 10000, 'render sem o detalhe gigante');
  assert.ok(JSON.stringify(gigante).length < 10000, 'snapshot sem o detalhe gigante');
  assert.ok(valido.progresso > inicioCidade, 'fracao real segue avancando');
  boot.dispose();
});

teste('erro LFS classifica, mostra etapa/dica e retry chama onRetry', () => {
  const el = elementoFalso();
  let retries = 0;
  const boot = createBootScreen(el, { timer: false, onRetry: () => retries++ });
  boot.etapa('vista');
  const snap = boot.falhar(new Error("Unexpected token 'v', \"version ht\"... is not valid JSON"));
  assert.equal(snap.status, 'erro');
  assert.equal(snap.erro.tipo, 'asset-lfs');
  assert.equal(snap.etapa, 'vista');
  assert.match(el.innerHTML, /ponteiro Git LFS/);
  assert.match(el.innerHTML, /Parou em: Vista de tráfego/);
  assert.match(el.innerHTML, /data-boot-retry/);
  assert.equal(el.atributos.role, 'alert');
  assert.ok(el.classList.contains('boot-erro'));
  el.clicarRetry();
  assert.equal(retries, 1);
});

teste('classificacao cobre rede, 404, json, webgl e desconhecido', () => {
  assert.equal(classificarErroBoot(new TypeError('Failed to fetch')).tipo, 'rede');
  assert.equal(classificarErroBoot(new Error('HTTP 404 runtime.json')).tipo, 'asset-ausente');
  assert.equal(classificarErroBoot(new SyntaxError('Unexpected token < in JSON')).tipo, 'dado-invalido');
  assert.equal(classificarErroBoot(new Error('WebGL context lost')).tipo, 'webgl');
  assert.equal(classificarErroBoot(new Error('boom')).tipo, 'desconhecido');
  // Mensagem gigante tem teto de eco sem perder a classificacao
  // (o padrao conhecido pode estar alem do teto publicado).
  const gigante = classificarErroBoot(
    new Error(`${'y'.repeat(5000000)} Failed to fetch`));
  assert.equal(gigante.tipo, 'rede', 'classifica no texto inteiro');
  assert.equal(gigante.mensagem.length, 1000, 'eco truncado no teto');
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  const snap = boot.falhar(new Error('y'.repeat(5000000)));
  assert.equal(snap.erro.mensagem.length, 1000);
  assert.ok(el.innerHTML.length < 10000, 'tela de erro sem a mensagem gigante');
  assert.ok(JSON.stringify(snap).length < 10000, 'snapshot sem a mensagem gigante');
  assert.equal(boot.contextoPerdido(new Error('z'.repeat(5000000)))
    .erroRuntime.mensagem.length, 1000, 'erroRuntime idem');
  boot.dispose();
});

teste('valor lancado ilegivel nao quebra a tela de erro', () => {
  // throw nao exige Error: objeto sem prototipo, message sem
  // prototipo e getter que lanca faziam String(...) lancar dentro
  // do falhar(), com status 'erro' mas sem painel/retry.
  for (const lancado of [Object.create(null),
    { message: Object.create(null) },
    { get message() { throw new Error('getter'); } },
    { message: 'boom', name: Object.create(null),
      get tipo() { throw new Error('getter'); } }]) {
    const classe = classificarErroBoot(lancado);
    assert.equal(classe.tipo, 'desconhecido');
    assert.ok(classe.mensagem.length > 0, 'mensagem generica declarada');
  }
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  const snap = boot.falhar(Object.create(null));
  assert.equal(snap.status, 'erro');
  assert.ok(snap.erro?.mensagem, 'erro classificado no snapshot');
  assert.match(el.innerHTML, /data-boot-retry/, 'retry renderizado');
  boot.dispose();
  const boot2 = createBootScreen(elementoFalso(), { timer: false });
  assert.equal(boot2.contextoPerdido(Object.create(null)).erroRuntime.tipo, 'webgl',
    'contexto perdido ilegivel registra sem lancar');
  boot2.dispose();
});

teste('mensagem de erro e escapada (sem HTML injetado)', () => {
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  boot.falhar(new Error('<script>alert(1)</script>'));
  assert.ok(!el.innerHTML.includes('<script>'));
  assert.match(el.innerHTML, /&lt;script&gt;/);
});

teste('atraso vira aviso visivel e progresso novo limpa', () => {
  const el = elementoFalso();
  let agora = 1000;
  const boot = createBootScreen(el, { timer: false, agora: () => agora, avisoAposMs: 20000 });
  boot.etapa('manifest');
  agora += 21000;
  assert.equal(boot.verificarAtraso(), true);
  assert.match(el.innerHTML, /demorando/);
  boot.etapa('slice');
  assert.equal(boot.snapshot().atrasado, false);
});

teste('pronto esconde a tela e snapshot fecha em 100%', () => {
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  boot.etapa('cidade', '50/50 setores', 1);
  const snap = boot.pronto();
  assert.equal(snap.status, 'pronto');
  assert.equal(snap.progresso, 1);
  assert.ok(el.classList.contains('hidden'));
  assert.ok(snap.historico.length >= 1);
});

teste('toda etapa de carga tem timeoutMs e pronto nao tem prazo', () => {
  for (const etapa of ETAPAS_BOOT) {
    if (etapa.id === 'pronto') assert.equal(etapa.timeoutMs, null);
    else assert.ok(etapa.timeoutMs >= 30000, `${etapa.id} ${etapa.timeoutMs}`);
  }
  const cidade = ETAPAS_BOOT.find((e) => e.id === 'cidade');
  assert.ok(ETAPAS_BOOT.every((e) => e.id === 'cidade' || (e.timeoutMs ?? 0) <= cidade.timeoutMs));
});

teste('executar resolve, expoe timeout no snapshot e restaura fetch', async () => {
  const fetchAntes = globalThis.fetch;
  const boot = createBootScreen(elementoFalso(), { timer: false });
  const valor = await boot.executar('manifest', async (signal) => {
    assert.ok(signal && !signal.aborted);
    assert.notEqual(globalThis.fetch, fetchAntes); // wrapper da etapa
    const snap = boot.snapshot();
    assert.equal(snap.timeout.etapa, 'manifest');
    assert.equal(snap.timeout.timeoutMs, 45000);
    assert.ok(snap.timeout.restanteMs > 0 && snap.timeout.restanteMs <= 45000);
    return 42;
  });
  assert.equal(valor, 42);
  assert.equal(globalThis.fetch, fetchAntes);
  assert.equal(boot.snapshot().timeout, null);
});

teste('timeout aborta fetch travado e rejeita BootTimeoutError nomeado', async () => {
  const fetchOriginal = globalThis.fetch;
  let sinalVisto = null;
  globalThis.fetch = (entrada, init) => new Promise((_, rejeitar) => {
    sinalVisto = init.signal;
    init.signal.addEventListener('abort', () => rejeitar(init.signal.reason), { once: true });
  });
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    const boot = createBootScreen(elementoFalso(), { timer: false, timeoutMs: 30, agora: relogio.agora });
    const promessa = boot.executar('manifest', () => fetch('/world/runtime.json'));
    relogio.avancar(30);
    await assert.rejects(
      promessa,
      (error) => error instanceof BootTimeoutError && error.etapa === 'manifest' && error.timeoutMs === 30,
    );
    assert.ok(sinalVisto.aborted);
    const snap = boot.falhar(new BootTimeoutError('manifest', 'Manifesto do mundo (runtime.json)', 30));
    assert.equal(snap.erro.tipo, 'tempo-esgotado');
    assert.equal(snap.erro.etapa, 'manifest');
    assert.equal(snap.etapa, 'manifest');
  } finally {
    restaurar();
    globalThis.fetch = fetchOriginal;
  }
});

teste('tarefa que ignora signal nao segura o boot alem do prazo', async () => {
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    const boot = createBootScreen(elementoFalso(), { timer: false, timeoutMs: 30, agora: relogio.agora });
    let resolveu = false;
    const promessa = boot.executar('chao', () => new Promise(() => {}));
    promessa.then(() => { resolveu = true; }, () => {});
    relogio.avancar(29);
    await Promise.resolve();
    assert.equal(resolveu, false); // antes do prazo, nada rejeita
    relogio.avancar(1);
    await assert.rejects(
      promessa,
      (error) => error instanceof BootTimeoutError && error.etapa === 'chao',
    );
  } finally {
    restaurar();
  }
});

teste('progresso na etapa renova o prazo sem progresso', async () => {
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    const boot = createBootScreen(elementoFalso(), { timer: false, timeoutMs: 90, agora: relogio.agora });
    let concluir;
    const promessa = boot.executar('cidade', () => new Promise((resolve) => { concluir = resolve; }));
    // 4 setores a cada 80 ms de relógio falso: total 320 ms >> prazo de
    // 90 ms sem progresso; cada progresso renova, nada estoura.
    for (let i = 1; i <= 4; i++) {
      relogio.avancar(80);
      boot.progressoCidade(i, 4);
    }
    concluir('cidade-ok');
    assert.equal(await promessa, 'cidade-ok');
    // Sem progresso novo, o prazo renovado estoura no tempo certo.
    const promessa2 = boot.executar('cidade', () => new Promise(() => {}));
    relogio.avancar(90);
    await assert.rejects(promessa2, (error) => error instanceof BootTimeoutError && error.etapa === 'cidade');
  } finally {
    restaurar();
  }
});

teste('progresso invalido ou repetido nao renova o prazo nem mente o detalhe', async () => {
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    const el = elementoFalso();
    const boot = createBootScreen(el, { timer: false, timeoutMs: 90, agora: relogio.agora });
    const promessa = boot.executar('cidade', () => new Promise(() => {}));
    boot.progressoCidade(2, 4);
    assert.match(el.innerHTML, /2\/4 setores/);
    // Lixo e repeticao em loop nao sao avanco: detalhe fica no
    // ultimo valido e o prazo de 90 ms estoura mesmo assim.
    for (const [carregados, total] of [[NaN, NaN], [2, 4], [1, 4], [2.5, 4],
      [-1, 4], [5, 4], [1e308, 1], [3, 0], ['3', 4]]) {
      relogio.avancar(80);
      const snap = boot.progressoCidade(carregados, total);
      assert.equal(snap.detalhe, '2/4 setores', `${carregados}/${total}`);
    }
    relogio.avancar(90);
    await assert.rejects(promessa, (error) => error instanceof BootTimeoutError && error.etapa === 'cidade');
    boot.dispose();
  } finally {
    restaurar();
  }
});

teste('etapa repetida sem avanco nao renova prazo nem reseta atraso', async () => {
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    const boot = createBootScreen(elementoFalso(),
      { timer: false, timeoutMs: 90, avisoAposMs: 50, agora: relogio.agora });
    const promessa = boot.executar('cidade', () => new Promise(() => {}),
      { detalhe: '0/25 setores' });
    // Repetir a mesma declaracao em loop nao e progresso: o atraso
    // declara e o prazo original segue correndo.
    relogio.avancar(80);
    boot.etapa('cidade', '0/25 setores', 0);
    assert.equal(boot.verificarAtraso(), true, 'repeticao nao reseta o atraso');
    // Fracao maior e avanco de verdade: renova o prazo e o atraso.
    boot.etapa('cidade', '0/25 setores', 0.5);
    assert.equal(boot.verificarAtraso(), false, 'avanco real reseta o atraso');
    relogio.avancar(80);
    boot.etapa('cidade', '0/25 setores', 0.5);
    boot.etapa('cidade', '0/25 setores', 0.25);
    relogio.avancar(10);
    await assert.rejects(promessa,
      (error) => error instanceof BootTimeoutError && error.etapa === 'cidade');
    boot.dispose();
  } finally {
    restaurar();
  }
});

teste('alternar declaracoes ja vistas nao renova prazo nem reseta atraso', async () => {
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    const boot = createBootScreen(elementoFalso(),
      { timer: false, timeoutMs: 90, avisoAposMs: 50, agora: relogio.agora });
    boot.etapa('cidade', 'aguardando B', 0);
    boot.etapa('costa', 'aguardando costa', 0);
    const promessa = boot.executar('cidade', () => new Promise(() => {}),
      { detalhe: 'aguardando A' });
    // Alternar detalhe A/B (e etapa cidade/costa) ja vistos nao e
    // progresso: olhando so a ultima declaracao, cada alternancia
    // renovava o prazo de 90 ms e resetava o atraso p/ sempre.
    for (let i = 0; i < 4; i++) {
      relogio.avancar(20);
      boot.etapa('cidade', i % 2 ? 'aguardando A' : 'aguardando B', 0);
      boot.etapa('costa', 'aguardando costa', 0);
      boot.etapa('cidade', i % 2 ? 'aguardando B' : 'aguardando A', 0);
    }
    assert.equal(boot.verificarAtraso(), true, 'alternancia nao reseta o atraso');
    assert.equal(boot.snapshot().etapa, 'cidade', 'rotulo vigente segue a ultima declaracao');
    relogio.avancar(10);
    await assert.rejects(promessa,
      (error) => error instanceof BootTimeoutError && error.etapa === 'cidade');
    boot.dispose();
    // Reexecutar a mesma etapa/detalhe e atividade nova: o aviso de
    // atraso ancora na admissao, nao na declaracao antiga.
    const boot2 = createBootScreen(elementoFalso(),
      { timer: false, timeoutMs: 90, avisoAposMs: 50, agora: relogio.agora });
    assert.equal(await boot2.executar('cidade', () => 'ok',
      { detalhe: 'aguardando A' }), 'ok');
    relogio.avancar(80);
    let concluir;
    const promessa2 = boot2.executar('cidade',
      () => new Promise((resolve) => { concluir = resolve; }),
      { detalhe: 'aguardando A' });
    assert.equal(boot2.verificarAtraso(), false,
      'reexecucao nao nasce atrasada pela declaracao antiga');
    concluir('ok2');
    assert.equal(await promessa2, 'ok2');
    boot2.dispose();
  } finally {
    restaurar();
  }
});

teste('relogio seguro sem injecao avanca pelo fallback; injetado quebrado congela', () => {
  // Caminho real do main (sem agora injetado): o fallback e o
  // relogio vivo. Cachear o primeiro valor congelava boot/menu na
  // criacao — atraso/ETA/dica parados e duracao 0 p/ sempre.
  let agoraReal = 1000;
  const semInjecao = criarRelogioSeguro(null, () => agoraReal);
  assert.equal(semInjecao(), 1000);
  agoraReal = 61000;
  assert.equal(semInjecao(), 61000, 'fallback vivo avanca');
  const malformado = criarRelogioSeguro(() => Number.NaN, () => agoraReal);
  assert.equal(malformado(), 61000);
  agoraReal = 62000;
  assert.equal(malformado(), 62000, 'injetado que nunca valeu nao congela o fallback');
  // Injetado que valeu e quebrou congela no ultimo valido, sem
  // saltar p/ o relogio real no meio da sessao.
  let quebrado = false;
  const injetado = criarRelogioSeguro(
    () => { if (quebrado) throw new Error('boom'); return 5000; },
    () => agoraReal);
  assert.equal(injetado(), 5000);
  quebrado = true;
  assert.equal(injetado(), 5000, 'quebrou depois de valer: congela');
  assert.equal(criarRelogioSeguro(null, null)(), null, 'sem relogio nenhum: null');
});

teste('relogio seguro nao anda p/ tras (ajuste de relogio/NTP)', () => {
  // O fallback real e Date.now(): salto p/ tras zerava o decorrido,
  // suprimia o atraso e fazia o restante passar do timeoutMs.
  let agoraReal = 100000;
  const semInjecao = criarRelogioSeguro(null, () => agoraReal);
  assert.equal(semInjecao(), 100000);
  agoraReal = 40000;
  assert.equal(semInjecao(), 100000, 'fallback nao volta');
  agoraReal = 101000;
  assert.equal(semInjecao(), 101000, 'alcancou: avanco vivo segue');
  // Injetado idem, e injetado que so vale depois do fallback
  // ancora no instante ja publicado (epoca diferente nao salta).
  let t = 5000;
  const injetado = criarRelogioSeguro(() => t, () => agoraReal);
  assert.equal(injetado(), 5000);
  t = 1000;
  assert.equal(injetado(), 5000, 'injetado nao volta');
  t = 6000;
  assert.equal(injetado(), 6000);
  let valido = false;
  let perf = 10;
  const tardio = criarRelogioSeguro(
    () => (valido ? perf : Number.NaN), () => agoraReal);
  assert.equal(tardio(), 101000);
  valido = true;
  assert.equal(tardio(), 101000, 'ancora no fallback, sem salto de epoca');
  perf = 2010;
  assert.equal(tardio(), 103000, 'avanca pelo injetado a partir da ancora');
  // Consequencia no boot: restante nunca passa do prazo.
  let relogio = 100000;
  const boot = createBootScreen(elementoFalso(), {
    timer: false, capturarErrosGlobais: false,
    timeoutMs: 30000, avisoAposMs: 20000, agora: () => relogio,
  });
  const pendente = boot.executar('manifest', () => new Promise(() => {}));
  pendente.catch(() => {});
  assert.equal(boot.snapshot().timeout.restanteMs, 30000);
  relogio = 110000;
  assert.equal(boot.snapshot().timeout.restanteMs, 20000);
  relogio = 40000;
  assert.equal(boot.snapshot().timeout.restanteMs, 20000,
    'restante nao passa do timeoutMs apos o salto');
  assert.equal(boot.snapshot().decorridoMs, 10000, 'decorrido nao volta');
  boot.dispose();
});

teste('classificacao de timeout nao vira rede mesmo citando fetch', () => {
  const erro = new BootTimeoutError('cidade', 'Cidade oficial (setores)', 120000);
  const classe = classificarErroBoot(erro);
  assert.equal(classe.tipo, 'tempo-esgotado');
  assert.equal(classe.etapa, 'cidade');
  assert.equal(classe.timeoutMs, 120000);
  assert.match(classe.mensagem, /sem progresso por 120s/);
  // O rotulo da etapa 'renderer' cita WebGL na mensagem do timeout:
  // a heuristica de mensagem classificava 'webgl' (contexto caido)
  // e perdia etapa/timeoutMs. Timeout estruturado vence a heuristica.
  const renderer = ETAPAS_BOOT.find((etapa) => etapa.id === 'renderer');
  const classeRenderer = classificarErroBoot(
    new BootTimeoutError('renderer', renderer.rotulo, renderer.timeoutMs));
  assert.equal(classeRenderer.tipo, 'tempo-esgotado');
  assert.equal(classeRenderer.etapa, 'renderer');
  assert.equal(classeRenderer.timeoutMs, renderer.timeoutMs);
});

teste('timeout externo com etapa/prazo fora do contrato nao sobrescreve a etapa vigente', () => {
  // AbortError de outro sistema pode trazer etapa/timeoutMs proprios:
  // fora de ETAPAS_BOOT (sub-id de prefetch, objeto) ou fora da regua
  // de prazo, nao entram na classificacao — sem isso o falhar()
  // trocava a etapa conhecida e a tela dizia "Parou em: [object
  // Object]", com snapshot fora do vocabulario do boot.
  for (const [etapa, timeoutMs] of [['npc-real', 2 ** 31], [{ x: 1 }, 'abc'],
    ['typo-etapa', -1], [42, Number.NaN]]) {
    const erro = new Error('timeout');
    erro.etapa = etapa;
    erro.timeoutMs = timeoutMs;
    const classe = classificarErroBoot(erro);
    assert.equal(classe.tipo, 'tempo-esgotado');
    assert.equal(classe.etapa, undefined, String(etapa));
    assert.equal(classe.timeoutMs, undefined, String(timeoutMs));
  }
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  boot.etapa('cidade', '2/4 setores', 0.5);
  const erro = new Error('timeout');
  erro.etapa = { x: 1 };
  erro.timeoutMs = 'abc';
  const snap = boot.falhar(erro);
  assert.equal(snap.etapa, 'cidade', 'vale a etapa vigente do boot');
  assert.equal(snap.rotulo, 'Cidade oficial (setores)');
  assert.match(el.innerHTML, /Parou em: Cidade oficial \(setores\)/);
  assert.doesNotMatch(el.innerHTML, /\[object Object\]/);
  boot.dispose();
});

teste('timeout de costa/curbs aborta o fetch do prefetch com BootTimeoutError', async () => {
  const fetchOriginal = globalThis.fetch;
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    for (const etapa of ['costa', 'curbs']) {
      let sinalVisto = null;
      globalThis.fetch = (entrada, init) => new Promise((_, rejeitar) => {
        sinalVisto = init.signal;
        init.signal.addEventListener('abort', () => rejeitar(init.signal.reason), { once: true });
      });
      const boot = createBootScreen(elementoFalso(), { timer: false, agora: relogio.agora });
      const promessa = boot.prefetch(etapa, (f) => f(`/data/${etapa}.json`));
      assert.deepEqual(boot.snapshot().prefetchesPendentes, [etapa]);
      let erroVisto = null;
      const execucao = boot.executar(etapa, () => promessa, { timeoutMs: 30 });
      relogio.avancar(30);
      await assert.rejects(
        execucao,
        (error) => { erroVisto = error; return error instanceof BootTimeoutError && error.etapa === etapa; },
      );
      assert.ok(sinalVisto?.aborted, `${etapa}: fetch do prefetch nao abortado`);
      assert.equal(sinalVisto.reason, erroVisto);
      assert.deepEqual(boot.snapshot().prefetchesPendentes, []);
    }
  } finally {
    restaurar();
    globalThis.fetch = fetchOriginal;
  }
});

teste('falhar aborta prefetches pendentes e pronto nao aborta', async () => {
  const boot = createBootScreen(elementoFalso(), { timer: false });
  const sinais = {};
  for (const id of ['costa', 'curbs']) {
    boot.prefetch(id, (f, signal) => { sinais[id] = signal; return new Promise(() => {}); });
  }
  await Promise.resolve(); await Promise.resolve(); // iniciar roda em microtask
  assert.deepEqual(boot.snapshot().prefetchesPendentes.sort(), ['costa', 'curbs']);
  const erro = new Error('boom');
  const snap = boot.falhar(erro);
  assert.ok(sinais.costa.aborted && sinais.curbs.aborted);
  assert.equal(sinais.costa.reason, erro);
  assert.deepEqual(snap.prefetchesPendentes, []);

  const boot2 = createBootScreen(elementoFalso(), { timer: false });
  let sinalPronto = null;
  boot2.prefetch('costa', (f, signal) => { sinalPronto = signal; return new Promise(() => {}); });
  await Promise.resolve(); await Promise.resolve();
  const snap2 = boot2.pronto();
  assert.equal(sinalPronto.aborted, false); // streaming pos-boot nao morre
  assert.deepEqual(snap2.prefetchesPendentes, []);
});

teste('timeout da etapa npc aborta prefetch npc-real e nao curbs', async () => {
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    const boot = createBootScreen(elementoFalso(), { timer: false, agora: relogio.agora });
    const sinais = {};
    const promessaNpc = boot.prefetch('npc-real', (f, signal) => { sinais['npc-real'] = signal; return new Promise(() => {}); });
    boot.prefetch('curbs', (f, signal) => { sinais.curbs = signal; return new Promise(() => {}); });
    const execucao = boot.executar('npc', () => promessaNpc, { timeoutMs: 30 });
    relogio.avancar(30);
    await assert.rejects(
      execucao,
      (error) => error instanceof BootTimeoutError && error.etapa === 'npc',
    );
    assert.ok(sinais['npc-real'].aborted);
    assert.equal(sinais.curbs.aborted, false);
    assert.deepEqual(boot.snapshot().prefetchesPendentes, ['curbs']);
  } finally {
    restaurar();
  }
});

teste('timeout da etapa nao aborta fetch de prefetch alheio via wrapper', async () => {
  // Caminho real do main: prefetches disparam cedo e o fetch deles
  // (fetchComSinal, com signal proprio) atravessa o wrapper da etapa
  // em voo. Somar o signal da etapa fazia o timeout de npc abortar
  // o download de curbs/crossings, que degradava sem o prazo dele
  // estourar — o contrato acima (npc nao aborta curbs) so valia p/
  // quem usava o signal direto, sem passar pelo fetch.
  const fetchOriginal = globalThis.fetch;
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    const sinais = {};
    globalThis.fetch = (entrada, init) => new Promise((_, rejeitar) => {
      sinais[entrada] = init.signal;
      init.signal?.addEventListener('abort', () => rejeitar(init.signal.reason), { once: true });
    });
    const boot = createBootScreen(elementoFalso(), { timer: false, agora: relogio.agora });
    const promessaNpc = boot.prefetch('npc-real', (f) => f('/data/npc.json'));
    const promessaCurbs = boot.prefetch('curbs', (f) => f('/data/curbs.json'));
    promessaCurbs.catch(() => {}); // limpeza no falhar abaixo
    const execucao = boot.executar('npc', () => promessaNpc, { timeoutMs: 30 });
    await Promise.resolve(); await Promise.resolve(); // prefetches disparam o fetch
    relogio.avancar(30);
    await assert.rejects(
      execucao,
      (error) => error instanceof BootTimeoutError && error.etapa === 'npc',
    );
    assert.ok(sinais['/data/npc.json'].aborted, 'fetch da propria etapa aborta no timeout');
    assert.equal(sinais['/data/curbs.json'].aborted, false,
      'fetch de prefetch alheio nao herda o timeout da etapa em voo');
    assert.deepEqual(boot.snapshot().prefetchesPendentes, ['curbs']);
    boot.falhar(new Error('limpeza do teste'));
  } finally {
    restaurar();
    globalThis.fetch = fetchOriginal;
  }
});

teste('timeout da etapa aborta fetch via Request (loader do Three)', async () => {
  // Request sempre traz signal (padrao ou do FileLoader do Three,
  // que faz fetch(new Request(url, {signal}))): desviar o wrapper
  // por entrada.signal deixava esse download fora do abort do
  // timeout — a corrida rejeitava, mas o fetch seguia e a tarefa
  // concluía apos o erro. O signal do Request combina com o da
  // etapa: aborta quem disparar primeiro, sem perder o do loader.
  const fetchOriginal = globalThis.fetch;
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    const sinais = {};
    globalThis.fetch = (entrada, init) => new Promise((_, rejeitar) => {
      sinais[entrada.url] = init?.signal ?? entrada.signal;
      sinais[entrada.url]?.addEventListener('abort',
        () => rejeitar(sinais[entrada.url].reason), { once: true });
    });
    const boot = createBootScreen(elementoFalso(), { timer: false, agora: relogio.agora });
    const donoLoader = new AbortController();
    const execucao = boot.executar('cidade', () => Promise.all([
      // Forma do FileLoader: Request com signal proprio do loader.
      globalThis.fetch(new Request('http://localhost/setor.glb',
        { signal: donoLoader.signal })),
      // Request sem signal explicito: o padrao tambem escapava.
      globalThis.fetch(new Request('http://localhost/textura.png')),
    ]), { timeoutMs: 30 });
    execucao.catch(() => {});
    await Promise.resolve(); await Promise.resolve();
    assert.equal(sinais['http://localhost/setor.glb'].aborted, false);
    assert.equal(sinais['http://localhost/textura.png'].aborted, false);
    relogio.avancar(30);
    await assert.rejects(execucao,
      (error) => error instanceof BootTimeoutError && error.etapa === 'cidade');
    assert.ok(sinais['http://localhost/setor.glb'].aborted,
      'timeout aborta o fetch via Request com signal do loader');
    assert.ok(sinais['http://localhost/textura.png'].aborted,
      'timeout aborta o fetch via Request sem signal explicito');
    assert.equal(donoLoader.signal.aborted, false,
      'signal do loader nao e abortado pelo wrapper, so combinado');
    boot.falhar(new Error('limpeza do teste'));
    // Abort do dono (manager do loader) tambem derruba o combinado,
    // e Request ja abortado nao ressuscita com o signal da etapa.
    const boot2 = createBootScreen(elementoFalso(), { timer: false, agora: relogio.agora });
    const dono2 = new AbortController();
    const execucao2 = boot2.executar('cidade', () => globalThis.fetch(
      new Request('http://localhost/outro.glb', { signal: dono2.signal })),
    { timeoutMs: 1000 });
    execucao2.catch(() => {});
    await Promise.resolve(); await Promise.resolve();
    dono2.abort(new Error('manager abortou'));
    assert.ok(sinais['http://localhost/outro.glb'].aborted,
      'abort do loader derruba o fetch combinado');
    boot2.falhar(new Error('limpeza do teste'));
  } finally {
    restaurar();
    globalThis.fetch = fetchOriginal;
  }
});

teste('prefetch combina o signal do Request com o do prefetch (loader)', async () => {
  // fetchComSinal so combinava init+prefetch: o signal de um
  // Request (FileLoader do Three) era substituido — Request ja
  // abortado pelo loader ressuscitava e o abort do manager nao
  // derrubava o download. Mesma regra do wrapper da etapa.
  const fetchOriginal = globalThis.fetch;
  try {
    const sinais = {};
    globalThis.fetch = (entrada, init) => {
      sinais[entrada.url] = init?.signal ?? entrada.signal;
      return Promise.resolve({ ok: true });
    };
    const boot = createBootScreen(elementoFalso(), { timer: false });
    const donoAbortado = new AbortController();
    donoAbortado.abort(new Error('loader cancelou'));
    await boot.prefetch('costa', (f) => f(new Request(
      'http://localhost/setor.bin', { signal: donoAbortado.signal })));
    assert.ok(sinais['http://localhost/setor.bin'].aborted,
      'Request ja abortado nao ressuscita no prefetch');
    const dono = new AbortController();
    await boot.prefetch('npc-real', (f) => f(new Request(
      'http://localhost/grafo.json', { signal: dono.signal })));
    assert.equal(sinais['http://localhost/grafo.json'].aborted, false);
    dono.abort(new Error('manager abortou'));
    assert.ok(sinais['http://localhost/grafo.json'].aborted,
      'abort do loader derruba o fetch do prefetch');
    // E o timeout/falhar do boot segue abortando o combinado:
    // falhar aborta o controller do prefetch pendente.
    let sinalPendente = null;
    const pendente = boot.prefetch('curbs', (f) => {
      f(new Request('http://localhost/curbs.json'));
      sinalPendente = sinais['http://localhost/curbs.json'];
      return new Promise(() => {});
    });
    pendente.catch(() => {});
    await Promise.resolve(); await Promise.resolve();
    boot.falhar(new Error('limpeza do teste'));
    assert.ok(sinalPendente?.aborted,
      'falhar aborta o fetch via Request do prefetch');
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

teste('fetch com signal ilegivel/falso vale sem dono, sem derrubar a etapa', async () => {
  // Getter hostil em init.signal/entrada.signal, signal falso
  // (objeto com aborted/addEventListener) no AbortSignal.any e
  // spread do init com getter hostil em outra chave lancavam o
  // erro cru sincrono dentro do wrapper/fetchComSinal e a etapa
  // morria sem fetch nenhum. Ilegivel/falso vale sem dono: o
  // signal da etapa/prefetch governa, e o resto do init so quem
  // le e o fetch original.
  const fetchOriginal = globalThis.fetch;
  try {
    const inits = [];
    globalThis.fetch = (entrada, init) => {
      inits.push(init);
      return Promise.resolve({ ok: true });
    };
    const boot = createBootScreen(elementoFalso(), { timer: false });
    await boot.executar('manifest', async () => {
      await fetch('/a.json', { get signal() { throw new Error('boom-init'); } });
      await fetch({ get signal() { throw new Error('boom-entrada'); } });
      await fetch({ signal: { aborted: false, addEventListener() {} } });
      // Signal falso no init tambem nao e dono: desviar do wrapper
      // por qualquer truthy deixava esse fetch fora do abort do
      // prazo da etapa (a corrida rejeitava, o download seguia).
      await fetch('/f.json', { signal: { aborted: false, addEventListener() {} } });
      await fetch('/g.json', { signal: 'false' });
      await fetch('/b.json', {
        get method() { throw new Error('boom-method'); },
        headers: { a: '1' },
      });
      const revogado = Proxy.revocable({}, {});
      revogado.revoke();
      await fetch('/c.json', revogado.proxy);
    });
    assert.equal(inits.length, 7, 'nenhum fetch morreu no wrapper');
    assert.ok(inits.every((init) => init.signal instanceof AbortSignal),
      'signal da etapa aplicado em todos');
    assert.deepEqual(inits[5].headers, { a: '1' }, 'campo sao do init preservado');
    assert.throws(() => inits[5].method, /boom-method/,
      'getter do chamador nao foi invocado pelo wrapper');
    await boot.prefetch('npc', async (f) => {
      await f('/d.json', { get signal() { throw new Error('boom-prefetch'); } });
      await f({ signal: { aborted: false, addEventListener() {} } });
      await f('/e.json', { signal: { aborted: false, addEventListener() {} } });
    });
    assert.equal(inits.length, 10, 'prefetch idem, sem lancar');
    assert.ok(inits.slice(7).every((init) => init.signal instanceof AbortSignal),
      'signal do prefetch aplicado em todos');
    boot.dispose();
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

teste('main liga etapas via executar, expoe __ALL_SAINTS_BOOT__ e catch usa boot.falhar', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /createBootScreen\(loading/);
  assert.match(main, /bootTimeoutMs/);
  assert.match(main, /window\.__ALL_SAINTS_BOOT__=boot/);
  for (const etapa of ['manifest', 'slice', 'redes', 'veiculo-meta', 'renderer', 'chao', 'cidade', 'costa', 'npc', 'simulacao', 'curbs', 'fisica-jogador', 'vista', 'crossings', 'agua']) {
    assert.ok(main.includes(`boot.executar('${etapa}'`), etapa);
  }
  for (const prefetch of ['veiculo-meta', 'costa', 'npc-real', 'npc-calcada', 'curbs', 'crossings']) {
    assert.ok(main.includes(`boot.prefetch('${prefetch}'`), prefetch);
  }
  assert.ok(!main.includes("boot.etapa('"), 'nenhuma etapa sem timeout');
  assert.match(main, /boot\.progressoCidade\(p\.loaded,p\.total\)/); // prefetch (lane 5) ou direto
  assert.match(main, /boot\.pronto\(\)/);
  assert.match(main, /catch\(error\) \{boot\.falhar\(error\)/);
  assert.ok(!main.includes("loading.textContent=`Falha ao abrir"));
});


teste('contexto perdido apos pronto vira erro recuperavel e restore limpa tudo (C7)', () => {
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  boot.pronto();
  const perdido = boot.contextoPerdido(new Error('Renderização interrompida (WebGL context lost).'));
  assert.equal(perdido.status, 'erro');
  assert.equal(perdido.erro.tipo, 'webgl');
  assert.equal(perdido.erroRuntime.tipo, 'webgl');
  assert.equal(perdido.erroRuntime.recuperavel, true);
  const restaurado = boot.contextoRestaurado();
  assert.equal(restaurado.status, 'pronto');
  assert.equal(restaurado.erro, null);
  assert.equal(restaurado.erroRuntime, null);
  assert.ok(el.classList.contains('hidden'));
});

teste('contexto perdido carregando nao derruba o boot nem o restore finge pronto (C7)', () => {
  const boot = createBootScreen(elementoFalso(), { timer: false });
  boot.etapa('cidade');
  assert.equal(boot.contextoPerdido(new Error('WebGL context lost')).status, 'carregando');
  const snap = boot.contextoRestaurado();
  assert.equal(snap.status, 'carregando');
  assert.equal(snap.erroRuntime, null);
});

teste('pronto com contexto perdido no carregamento vira erro recuperavel, restore fecha pronto', () => {
  // Perda durante o carregamento nao derruba o boot, mas se o
  // restore nao veio ate o fim, pronto() declarava a cidade pronta
  // e escondia o loading sobre um canvas morto: Jogar habilitado
  // p/ tela preta, sem erro nem retry. Pronto so depois do restore.
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  boot.etapa('cidade');
  assert.equal(boot.contextoPerdido(new Error('WebGL context lost')).status, 'carregando');
  const pendente = boot.pronto();
  assert.equal(pendente.status, 'erro', 'pronto nao finge com o contexto perdido');
  assert.equal(pendente.erro.tipo, 'webgl');
  assert.equal(pendente.progresso, 1);
  assert.ok(!el.classList.contains('hidden'), 'tela de erro visivel, nao loading escondido');
  const restaurado = boot.contextoRestaurado();
  assert.equal(restaurado.status, 'pronto');
  assert.equal(restaurado.erro, null);
  assert.equal(restaurado.erroRuntime, null);
  assert.ok(el.classList.contains('hidden'));
});

teste('detalhe velho nao sobrevive a troca de etapa (pronto/falhar externo)', () => {
  // Detalhe pertence a etapa que o declarou. Contexto perdido no
  // carregamento + pronto() anunciava "Parou em: Pronto · 10/25
  // setores"; idem contexto apos pronto e timeout estruturado de
  // outra etapa herdando o detalhe da cidade.
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  boot.progressoCidade(10, 25);
  boot.contextoPerdido(new Error('WebGL context lost'));
  const pendente = boot.pronto();
  assert.equal(pendente.status, 'erro');
  assert.equal(pendente.detalhe, null, 'pronto nao herda detalhe da cidade');
  assert.ok(el.innerHTML.includes('Parou em: Pronto ·'), el.innerHTML);
  assert.ok(!el.innerHTML.includes('10/25 setores'), 'sem detalhe velho na tela');
  assert.equal(boot.contextoRestaurado().detalhe, null, 'pronto limpo segue sem detalhe');

  const el2 = elementoFalso();
  const boot2 = createBootScreen(el2, { timer: false });
  boot2.etapa('agua', 'barco no cais');
  assert.equal(boot2.pronto().detalhe, null, 'snapshot pronto sem detalhe da agua');
  assert.equal(boot2.contextoPerdido(new Error('context lost')).detalhe, null);
  assert.ok(!el2.innerHTML.includes('barco no cais'), 'erro pos-pronto sem detalhe velho');

  const boot3 = createBootScreen(elementoFalso(), { timer: false });
  boot3.progressoCidade(10, 25);
  const externo = new Error('tempo esgotado');
  externo.tipo = 'tempo-esgotado'; externo.etapa = 'npc'; externo.timeoutMs = 45000;
  const falho = boot3.falhar(externo);
  assert.equal(falho.etapa, 'npc');
  assert.equal(falho.detalhe, null, 'etapa trocada nao herda detalhe da cidade');

  // Caminho valido intacto: falhar na MESMA etapa mantem o detalhe
  // de onde parou.
  const boot4 = createBootScreen(elementoFalso(), { timer: false });
  boot4.progressoCidade(10, 25);
  const mesmo = boot4.falhar(new Error('fetch /setor status 404'));
  assert.equal(mesmo.etapa, 'cidade');
  assert.equal(mesmo.detalhe, '10/25 setores', 'mesma etapa mantem o detalhe');
});

teste('pronto apos falhar nao apaga o erro fatal (C7)', () => {
  // falhar() e terminal mesmo classificado webgl: so o erro que
  // nasceu de contextoPerdido (erroDeContexto) sai via restore.
  // Pronto apagando o falhar habilitava o Jogar sobre boot morto.
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false });
  boot.etapa('manifest');
  boot.falhar(new Error('WebGL context lost'));
  const snap = boot.pronto();
  assert.equal(snap.status, 'erro');
  assert.equal(snap.erro.tipo, 'webgl');
  assert.equal(snap.etapa, 'manifest', 'etapa da falha preservada');
  assert.ok(!el.classList.contains('hidden'), 'tela de erro continua visivel');
});

teste('restore de contexto nao limpa falhar webgl que nao veio de contextoPerdido', () => {
  const boot = createBootScreen(elementoFalso(), { timer: false });
  boot.falhar(new Error('WebGL nao subiu no renderer'));
  const snap = boot.contextoRestaurado();
  assert.equal(snap.status, 'erro', 'falha de boot nao vira pronto num restore alheio');
  assert.equal(snap.erro.tipo, 'webgl');
});

teste('executar em paralelo nao vaza wrapper de fetch nem perde prazo', async () => {
  const fetchAntes = globalThis.fetch;
  const boot = createBootScreen(elementoFalso(), { timer: false });
  let liberar;
  const lenta = boot.executar('cidade', () => new Promise((resolve) => { liberar = resolve; }));
  const rapida = await boot.executar('manifest', async () => 'ok');
  assert.equal(rapida, 'ok');
  assert.notEqual(globalThis.fetch, fetchAntes, 'wrapper segue enquanto ha etapa ativa');
  // A rapida era o timeout vigente do snapshot; ao terminar, o prazo
  // da lenta ainda ativa volta a ser declarado (nao timeout null).
  assert.equal(boot.snapshot().timeout?.etapa, 'cidade',
    'timeout da etapa lenta segue no snapshot apos a rapida terminar');
  assert.equal(boot.snapshot().timeout?.timeoutMs, 120000);
  liberar('cidade-ok');
  assert.equal(await lenta, 'cidade-ok');
  assert.equal(boot.snapshot().timeout, null, 'sem etapa ativa, sem timeout');
  assert.equal(globalThis.fetch, fetchAntes, 'wrapper restaurado ao fim da ultima etapa');
});

teste('falhar rejeita etapa em voo e prefetch concluido sai dos pendentes', async () => {
  const boot = createBootScreen(elementoFalso(), { timer: false });
  const pre = boot.prefetch('costa', async () => 'dado');
  assert.equal(await pre, 'dado');
  await Promise.resolve();
  assert.deepEqual(boot.snapshot().prefetchesPendentes, [], 'concluido nao e pendente');
  const emVoo = boot.executar('cidade', () => new Promise(() => {}));
  const erro = new Error('boot abortado');
  boot.falhar(erro);
  await assert.rejects(emVoo, (e) => e === erro);
});

teste('historico tem teto e dispose desarma timer/assinantes', () => {
  const boot = createBootScreen(elementoFalso(), { timer: false });
  for (let i = 0; i < 250; i++) boot.etapa('cidade', `${i}/250 setores`, i / 250);
  assert.ok(boot.snapshot().historico.length <= 200);
  let avisos = 0;
  boot.assinar(() => { avisos++; });
  boot.dispose();
  boot.etapa('manifest');
  assert.equal(avisos, 0, 'assinante removido no dispose');
});


teste('etapa apos falhar nao ressuscita carregando nem apaga o erro', () => {
  const boot = createBootScreen(elementoFalso(), { timer: false });
  boot.etapa('manifest');
  boot.falhar(new Error('fetch /world/runtime.json status 404'));
  const snap = boot.etapa('cidade', '1/25 setores', 0.04);
  assert.equal(snap.status, 'erro', 'erro e terminal p/ etapa');
  assert.equal(snap.erro.tipo, 'asset-ausente', '404 de fetch e asset ausente, nao rede');
  assert.equal(boot.pronto().status, 'erro', 'pronto nao apaga erro fatal');
  assert.equal(boot.snapshot().erro.tipo, 'asset-ausente');
});

teste('dispose e terminal e etapa desconhecida nao vira etapa sem timeout', async () => {
  const boot = createBootScreen(elementoFalso(), { timer: false });
  boot.etapa('manifest');
  assert.equal(boot.etapa('typo-etapa').etapa, 'manifest', 'id fora da lista e ignorado');
  await assert.rejects(boot.executar('typo-etapa', async () => 1), /etapa desconhecida/);
  boot.dispose();
  boot.dispose(); // idempotente
  assert.equal(boot.snapshot().disposed, true);
  assert.equal(boot.etapa('cidade').etapa, 'manifest', 'dispose nao ressuscita');
  assert.equal(boot.pronto().status, 'carregando', 'pronto apos dispose e no-op');
  assert.equal(boot.falhar(new Error('x')).status, 'carregando');
  await assert.rejects(boot.executar('cidade', async () => 1), /descartado/);
  await assert.rejects(boot.prefetch('costa', async () => 1), /descartado/);
  // Clique de retry enfileirado antes do dispose nao recarrega.
  const elRetry = elementoFalso();
  let retries = 0;
  const bootRetry = createBootScreen(elRetry, { timer: false, onRetry: () => retries++ });
  bootRetry.falhar(new Error('fetch /world/runtime.json status 404'));
  bootRetry.dispose();
  elRetry.clicarRetry();
  assert.equal(retries, 0, 'retry pos-dispose e no-op');
});

teste('override de timeout acima do teto reprova nomeado, sem overflow p/ 1ms', async () => {
  // ?bootTimeoutMs= gigante chegava cru ao setTimeout: >= 2^31
  // transborda p/ ~1 ms e a etapa morria com timeout mentiroso.
  for (const invalido of [2 ** 31, Infinity, '99999999999']) {
    assert.throws(
      () => createBootScreen(elementoFalso(), { timer: false, timeoutMs: invalido }),
      /timeoutMs \(override \?bootTimeoutMs=\) inválido/,
      String(invalido),
    );
  }
  // Mesmo teto no timeout por etapa: rejeita sem rodar a tarefa.
  const boot = createBootScreen(elementoFalso(), { timer: false });
  let rodou = false;
  await assert.rejects(
    boot.executar('manifest', async () => { rodou = true; }, { timeoutMs: 2 ** 31 }),
    /timeoutMs da etapa "manifest" inválido/,
  );
  assert.equal(rodou, false);
  // No teto exato continua válido (relógio falso: nada espera de verdade).
  const relogio = relogioFalso();
  const restaurar = relogio.instalar();
  try {
    const bootTeto = createBootScreen(elementoFalso(), { timer: false, timeoutMs: 2 ** 31 - 1, agora: relogio.agora });
    const valor = await bootTeto.executar('manifest', async () => {
      assert.equal(bootTeto.snapshot().timeout.timeoutMs, 2 ** 31 - 1);
      return 'ok';
    });
    assert.equal(valor, 'ok');
  } finally {
    restaurar();
  }
  // Tipo nao-numero presente nao coage em prazo: Number(true)=1
  // matava a etapa em 1 ms, [30]/'30' viravam override de verdade.
  // Reprova nomeado na criacao e na etapa, sem rodar a tarefa.
  for (const coagido of [true, '30', [30]]) {
    assert.throws(
      () => createBootScreen(elementoFalso(), { timer: false, timeoutMs: coagido }),
      /timeoutMs \(override \?bootTimeoutMs=\) inválido/,
      String(coagido),
    );
    let rodouCoagido = false;
    await assert.rejects(
      boot.executar('manifest', async () => { rodouCoagido = true; }, { timeoutMs: coagido }),
      /timeoutMs da etapa "manifest" inválido/,
      String(coagido),
    );
    assert.equal(rodouCoagido, false, String(coagido));
  }
  // Valor ilegivel nao troca a reprovacao nomeada por TypeError cru
  // do String() da mensagem (Object.create(null), toString que
  // lanca e array com elemento assim), na criacao e na etapa.
  for (const ilegiveis of [Object.create(null),
    { toString() { throw new Error('toString hostil'); } },
    [Object.create(null)]]) {
    assert.throws(
      () => createBootScreen(elementoFalso(), { timer: false, timeoutMs: ilegiveis }),
      /timeoutMs \(override \?bootTimeoutMs=\) inválido (object|function)/,
    );
    let rodouIlegivel = false;
    await assert.rejects(
      boot.executar('manifest', async () => { rodouIlegivel = true; }, { timeoutMs: ilegiveis }),
      /timeoutMs da etapa "manifest" inválido (object|function)/,
    );
    assert.equal(rodouIlegivel, false);
  }
  // Opcoes da etapa null/array sao {} (fronteira de criacao): null
  // lancava TypeError cru sem rodar a tarefa nem marcar a etapa.
  for (const opcoesEtapa of [null, []]) {
    const bootOpcoes = createBootScreen(elementoFalso(), { timer: false });
    assert.equal(await bootOpcoes.executar('manifest', async () => 42, opcoesEtapa), 42);
    assert.equal(bootOpcoes.snapshot().etapa, 'manifest');
    bootOpcoes.dispose();
  }
  // Ausente/<=0 segue sem override (main passa null): prazo da etapa.
  const bootPadrao = createBootScreen(elementoFalso(), { timer: false, timeoutMs: null });
  await bootPadrao.executar('manifest', async () => {
    assert.equal(bootPadrao.snapshot().timeout.timeoutMs, 45000);
  });
});

teste('executar/prefetch apos erro ou pronto nao rodam trabalho novo', async () => {
  // Etapa opcional com catch no main (costa/crossings) nao pode
  // continuar o boot depois de um falhar global e apagar o erro no
  // pronto(); pos-pronto idem, sem efeito colateral tardio.
  for (const fechar of [(b) => b.falhar(new Error('fetch /x status 404')), (b) => b.pronto()]) {
    const boot = createBootScreen(elementoFalso(), { timer: false });
    fechar(boot);
    let rodou = 0;
    await assert.rejects(boot.executar('manifest', async () => { rodou++; }), /nao executada: boot ja (erro|pronto)/);
    await assert.rejects(boot.prefetch('costa', async () => { rodou++; }), /nao iniciado: boot ja (erro|pronto)/);
    assert.equal(rodou, 0);
    assert.deepEqual(boot.snapshot().prefetchesPendentes, []);
    boot.dispose();
  }
});

teste('terminal entre admissao e inicio nao deixa prefetch/executar nascer', async () => {
  // A admissao passava no carregando, mas o trabalho so comecava
  // depois: prefetch no microtask seguinte e executar apos a
  // notificacao da etapa. Falhar/pronto/dispose nesse intervalo
  // abortava o signal, mas o loader/tarefa que ignora signal
  // nascia com o boot ja terminal e resolvia como se nada fosse.
  for (const fechar of [
    (b) => b.falhar(new Error('fatal antes do microtask')),
    (b) => b.pronto(),
    (b) => b.dispose(),
  ]) {
    const boot = createBootScreen(elementoFalso(), { timer: false, capturarErrosGlobais: false });
    let rodou = 0;
    const pendente = boot.prefetch('costa', async () => { rodou++; return 'tarde'; });
    fechar(boot);
    await assert.rejects(pendente, /nao iniciado/);
    assert.equal(rodou, 0, 'prefetch nao nasce apos o terminal');
    assert.deepEqual(boot.snapshot().prefetchesPendentes, []);
    boot.dispose();
  }
  for (const fechar of [
    (b) => b.falhar(new Error('fatal no assinante')),
    (b) => b.pronto(),
    (b) => b.dispose(),
  ]) {
    let boot;
    let fechou = false;
    boot = createBootScreen(elementoFalso(), {
      timer: false, capturarErrosGlobais: false,
      onChange: (snap) => {
        if (!fechou && snap.etapa === 'manifest') { fechou = true; fechar(boot); }
      },
    });
    let rodou = 0;
    await assert.rejects(
      boot.executar('manifest', async () => { rodou++; return 'tarde'; }),
      /nao executada/);
    assert.equal(rodou, 0, 'tarefa nao nasce apos o terminal na notificacao');
    boot.dispose();
  }
});

teste('erro global durante etapa opcional nao some no pronto do fim do boot', async () => {
  // Sequencia do main com ?crossings=1 sem agua: executar opcional
  // com catch (degradado declarado) e nenhuma etapa obrigatoria
  // depois ate o boot.pronto(). Erro global durante a etapa rejeita
  // a corrida, o catch trata como falha da etapa e o pronto()
  // apagava o erro fatal, habilitando o Jogar sobre boot morto.
  const el = elementoFalso();
  const boot = createBootScreen(el, { timer: false, capturarErrosGlobais: false });
  const opcional = boot.executar('crossings', () => new Promise(() => {}));
  boot.falhar(new Error('erro global fatal durante crossings'));
  const degradado = await opcional.catch((e) => ({ erro: String(e.message) }));
  assert.match(degradado.erro, /erro global fatal/);
  const snap = boot.pronto();
  assert.equal(snap.status, 'erro', 'pronto nao ressuscita boot com erro fatal');
  assert.match(snap.erro.mensagem, /erro global fatal/);
  assert.ok(!el.classList.contains('hidden'), 'erro continua visivel p/ retry');
  boot.dispose();
});

teste('prefetch com id nao-string rejeita nomeado e nao quebra o timeout da etapa', async () => {
  const boot = createBootScreen(elementoFalso(), { timer: false });
  let rodou = 0;
  for (const id of [42, null, undefined, {}, ['npc'], '', 'x'.repeat(100000)]) {
    await assert.rejects(boot.prefetch(id, async () => { rodou++; }), /prefetch com id invalido/);
  }
  assert.equal(rodou, 0, 'id invalido nao dispara carga');
  assert.deepEqual(boot.snapshot().prefetchesPendentes, [],
    'id gigante nao ecoa em prefetchesPendentes');
  // O timer de timeout varre os prefetches pendentes: sem id
  // envenenado no registro, rejeita BootTimeoutError em vez de
  // lancar TypeError nao capturado e pendurar o executar().
  await assert.rejects(
    boot.executar('npc', () => new Promise(() => {}), { timeoutMs: 20 }),
    (error) => error instanceof BootTimeoutError && error.etapa === 'npc',
  );
  // Id no teto exato (160) segue valendo e pendente declarado.
  const idTeto = 'x'.repeat(160);
  boot.prefetch(idTeto, () => new Promise(() => {}));
  assert.deepEqual(boot.snapshot().prefetchesPendentes, [idTeto]);
  boot.dispose();
});

teste('carregando nao e regiao live: setor a setor nao inunda o leitor de tela', () => {
  // O render reescreve o innerHTML a cada setor; com role=status/
  // aria-live no #loading o leitor anunciava "10/25", "11/25"...
  // duplicando os marcos do anunciador do menu (telaInicio.js).
  const el = elementoFalso();
  el.atributos.role = 'status';
  el.atributos['aria-live'] = 'polite';
  const boot = createBootScreen(el, { timer: false });
  for (let i = 1; i <= 25; i++) boot.progressoCidade(i, 25);
  assert.equal(el.atributos.role, undefined, 'carregando sem role=status');
  assert.equal(el.atributos['aria-live'], undefined, 'carregando sem aria-live');
  assert.match(el.innerHTML, /role="progressbar" aria-label="Progresso do carregamento"/);
  // Erro continua alert (anuncia uma vez, com retry).
  boot.falhar(new Error('boom'));
  assert.equal(el.atributos.role, 'alert');
  boot.dispose();
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(index, /id="loading"[^>]*(aria-live|role="status")/,
    'markup inicial do #loading tambem nao e live');
});

teste('opcoes malformadas nao ligam timer/captura nem envenenam o aviso', () => {
  // 'false'/1 coagidos ligavam timer e listeners globais (que
  // derrubam o boot em erro alheio) invertendo o declarado; aviso
  // NaN nunca declarava atraso e negativo declarava na hora.
  const originais = {
    setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
    addEventListener: globalThis.addEventListener,
    removeEventListener: globalThis.removeEventListener,
  };
  let intervalos = 0;
  let ouvintes = 0;
  globalThis.setInterval = () => { intervalos++; return { unref() {} }; };
  globalThis.clearInterval = () => {};
  globalThis.addEventListener = () => { ouvintes++; };
  globalThis.removeEventListener = () => {};
  try {
    for (const opcoes of [
      { timer: 'false', capturarErrosGlobais: 'false' },
      { timer: 1, capturarErrosGlobais: 1 },
      { timer: false, capturarErrosGlobais: false },
    ]) {
      intervalos = 0; ouvintes = 0;
      createBootScreen(elementoFalso(), opcoes).dispose();
      assert.equal(intervalos, 0, `timer ${JSON.stringify(opcoes.timer)} nao liga`);
      assert.equal(ouvintes, 0, `captura ${JSON.stringify(opcoes.capturarErrosGlobais)} nao liga`);
    }
    // Omitido/true de verdade segue ligando (caminho valido).
    for (const opcoes of [{}, { timer: true, capturarErrosGlobais: true }, null]) {
      intervalos = 0; ouvintes = 0;
      createBootScreen(elementoFalso(), opcoes).dispose();
      assert.equal(intervalos, 1, 'timer padrao/true liga');
      assert.equal(ouvintes, 2, 'captura padrao/true liga error+unhandledrejection');
    }
  } finally {
    Object.assign(globalThis, originais);
  }
  // Elemento primitivo truthy lancava TypeError cru no innerHTML
  // em vez do headless sem elemento (null); ouvinte nao-funcao
  // ('false') idem na criacao/dispose do retry.
  for (const primitivo of ['false', 1, true]) {
    const bootPrimitivo = createBootScreen(primitivo,
      { timer: false, capturarErrosGlobais: false });
    assert.equal(bootPrimitivo.snapshot().status, 'carregando');
    assert.equal(bootPrimitivo.elemento, null);
    assert.equal(bootPrimitivo.dispose().disposed, true);
  }
  const elSemOuvinte = elementoFalso();
  elSemOuvinte.addEventListener = 'false';
  elSemOuvinte.removeEventListener = 'false';
  const bootSemOuvinte = createBootScreen(elSemOuvinte,
    { timer: false, capturarErrosGlobais: false });
  assert.equal(bootSemOuvinte.falhar(new Error('boom')).status, 'erro');
  assert.equal(bootSemOuvinte.dispose().disposed, true);
  // Render: classList/setAttribute/removeAttribute nao-funcao
  // ('false' truthy) lancavam no ?.() do render (carregando e
  // erro); fora da regua vale sem classe/atributo declarado.
  const elRender = elementoFalso();
  elRender.classList = { toggle: 'false', add: 1, remove: {} };
  elRender.setAttribute = 'false';
  elRender.removeAttribute = 'false';
  const bootRender = createBootScreen(elRender,
    { timer: false, capturarErrosGlobais: false });
  assert.equal(bootRender.etapa('cidade').status, 'carregando');
  assert.equal(bootRender.falhar(new Error('boom')).status, 'erro');
  assert.equal(bootRender.dispose().disposed, true);
  // onRetry nao-funcao ('false'/1) era chamado cru no clique e
  // lancava TypeError, matando o "Tentar de novo": cai no reload.
  let reloads = 0;
  const locationOriginal = globalThis.location;
  globalThis.location = { reload: () => { reloads++; } };
  try {
    for (const onRetry of ['false', 1, {}]) {
      const el = elementoFalso();
      const boot = createBootScreen(el, {
        timer: false, capturarErrosGlobais: false, onRetry,
      });
      boot.falhar(new Error('boom'));
      el.clicarRetry();
      boot.dispose();
    }
    assert.equal(reloads, 3, 'onRetry malformado cai no reload padrao');
  } finally {
    if (locationOriginal === undefined) delete globalThis.location;
    else globalThis.location = locationOriginal;
  }
  for (const avisoAposMs of [NaN, -5, 0, '20000', Infinity]) {
    let agora = 1000;
    const boot = createBootScreen(elementoFalso(), {
      timer: false, capturarErrosGlobais: false, agora: () => agora, avisoAposMs,
    });
    boot.etapa('manifest');
    agora += 19999;
    assert.equal(boot.verificarAtraso(), false, `aviso ${avisoAposMs} cai no padrao de 20s`);
    agora += 1;
    assert.equal(boot.verificarAtraso(), true, 'padrao declara atraso aos 20s');
    boot.dispose();
  }
  // Relogio injetado malformado (retorno NaN/string ou funcao que
  // lanca) derrubava a criacao ou imprimia "NaNs" com duracao NaN
  // no snapshot: cai no relogio real, e quebrar depois de valer
  // congela no ultimo instante valido.
  for (const relogio of [() => NaN, () => 'x', () => { throw new Error('clock'); }]) {
    const el = elementoFalso();
    const boot = createBootScreen(el, {
      timer: false, capturarErrosGlobais: false, agora: relogio,
    });
    assert.ok(Number.isFinite(boot.snapshot().duracaoMs), 'duracao finita');
    assert.ok(Number.isFinite(boot.snapshot().decorridoMs), 'decorrido finito');
    assert.doesNotMatch(el.innerHTML, /NaN/, 'sem NaNs na tela');
    boot.dispose();
  }
  let instante = 1000;
  const bootCongela = createBootScreen(elementoFalso(), {
    timer: false, capturarErrosGlobais: false, agora: () => instante,
  });
  instante = NaN;
  assert.equal(bootCongela.snapshot().decorridoMs, 0, 'congela no ultimo valido');
  bootCongela.dispose();
});

// Getter hostil nas opcoes derrubava a criacao na leitura crua
// (agora/onRetry/avisoAposMs/timeoutMs/timer/capturarErrosGlobais),
// e avisoAposMs mutante era lido varias vezes. Ilegivel vale o
// padrao do campo, campo sao ao lado segue valendo, leitura 1x.
teste('opcoes com getter hostil nao derrubam a criacao do boot', async () => {
  const hostil = (chave) => Object.defineProperty(
    { timer: false, capturarErrosGlobais: false }, chave,
    { get() { throw new Error('boom'); } });
  for (const chave of ['agora', 'onRetry', 'avisoAposMs', 'timeoutMs',
    'onChange', 'timer', 'capturarErrosGlobais']) {
    const boot = createBootScreen(elementoFalso(), hostil(chave));
    assert.equal(boot.snapshot().status, 'carregando', `getter de ${chave}`);
    boot.dispose();
  }
  let leituras = 0;
  const mutante = { timer: false, capturarErrosGlobais: false };
  Object.defineProperty(mutante, 'avisoAposMs', {
    get() { leituras++; return 1000; },
  });
  const bootMutante = createBootScreen(elementoFalso(), mutante);
  assert.equal(leituras, 1, 'avisoAposMs lido uma vez so');
  bootMutante.dispose();
  // Opcoes da etapa idem: timeoutMs/detalhe hostis nao derrubam o
  // executar nem a tarefa.
  const bootEtapa = createBootScreen(elementoFalso(),
    { timer: false, capturarErrosGlobais: false });
  const opcoesEtapa = {};
  Object.defineProperty(opcoesEtapa, 'timeoutMs', {
    get() { throw new Error('boom'); },
  });
  Object.defineProperty(opcoesEtapa, 'detalhe', {
    get() { throw new Error('boom'); },
  });
  assert.equal(await bootEtapa.executar('manifest', () => 'ok', opcoesEtapa), 'ok');
  bootEtapa.dispose();
});

// Raiz congelada/setter hostil lancava no innerHTML do render e
// derrubava a criacao; campo ilegivel vale sem DOM (escreverCampo).
teste('raiz congelada/hostil degrada sem derrubar o boot', () => {
  const congelado = createBootScreen(Object.freeze(elementoFalso()), { timer: false });
  assert.equal(congelado.snapshot().status, 'carregando');
  congelado.dispose();
  const el = elementoFalso();
  Object.defineProperty(el, 'innerHTML',
    { get() { return ''; }, set() { throw new Error('boom'); } });
  const hostil = createBootScreen(el, { timer: false });
  assert.equal(hostil.snapshot().status, 'carregando');
  hostil.dispose();
});

// Escape/construtor com entrada ilegivel lancavam na conversao
// (Object.create(null), toString que lanca, Symbol) ou publicavam
// prazo mentiroso (string/NaN/absurdo); vale ausente/declarado.
teste('escaparHtml e BootTimeoutError degradam entrada ilegivel', () => {
  assert.equal(escaparHtml('<a>"q"</a>'), '&lt;a&gt;&quot;q&quot;&lt;/a&gt;');
  assert.equal(escaparHtml(42), '42');
  for (const valor of [Object.create(null), { toString() { throw new Error('boom'); } },
    Symbol('x'), null, undefined, { x: 1 }]) {
    assert.equal(escaparHtml(valor), '');
  }
  const valido = new BootTimeoutError('cidade', 'Cidade', 45000);
  assert.match(valido.message, /sem progresso por 45s/);
  assert.equal(valido.etapa, 'cidade');
  assert.equal(valido.timeoutMs, 45000);
  for (const [etapaId, rotulo, timeoutMs] of [
    ['cidade', Symbol('x'), Symbol('x')], ['cidade', 'Cidade', '45000'],
    [{ x: 1 }, 'Cidade', 45000], ['cidade', 'Cidade', Number.NaN],
    ['cidade', 'Cidade', 1e308], [null, null, null]]) {
    const erro = new BootTimeoutError(etapaId, rotulo, timeoutMs);
    assert.equal(typeof erro.etapa, 'string');
    assert.ok(erro.timeoutMs === null || erro.timeoutMs === 45000);
    assert.doesNotMatch(erro.message, /NaN|object Object|Symbol/);
    assert.equal(classificarErroBoot(erro).tipo, 'tempo-esgotado');
  }
  // Eco curto com o teto do detalhe (160): etapa/rotulo de 1 MB
  // viravam mensagem e etapa publicada de 1 MB.
  const gigante = new BootTimeoutError('e'.repeat(1000000), 'z'.repeat(1000000), 30000);
  assert.equal(gigante.etapa.length, 160);
  assert.ok(gigante.message.length < 500, `mensagem gigante: ${gigante.message.length}`);
});

// Id ilegivel lancava TypeError/boom cru na interpolacao da
// mensagem (executar desconhecido e prefetch/executar no terminal,
// antes da validacao do id); vale o erro nomeado com 'ilegivel'.
teste('id ilegivel reprova nomeado sem conversao do chamador', async () => {
  const revogado = Proxy.revocable(() => {}, {});
  revogado.revoke();
  const ids = [Symbol('x'), Object.create(null),
    { toString() { throw new Error('boom'); } }, revogado.proxy];
  for (const id of ids) {
    const boot = createBootScreen(elementoFalso(),
      { timer: false, capturarErrosGlobais: false });
    let rodou = 0;
    await assert.rejects(boot.executar(id, async () => { rodou++; }),
      /etapa desconhecida "ilegivel" \(fora de ETAPAS_BOOT\)/);
    boot.pronto();
    await assert.rejects(boot.executar(id, async () => { rodou++; }),
      /etapa "ilegivel" nao executada: boot ja pronto/);
    await assert.rejects(boot.prefetch(id, async () => { rodou++; }),
      /prefetch "ilegivel" nao iniciado: boot ja pronto/);
    assert.equal(rodou, 0);
    boot.dispose();
  }
  // Id texto/primitivo segue ecoado exato na mensagem.
  const boot = createBootScreen(elementoFalso(), { timer: false });
  await assert.rejects(boot.executar('typo-etapa', async () => 1),
    /etapa desconhecida "typo-etapa"/);
  await assert.rejects(boot.executar(123, async () => 1),
    /etapa desconhecida "123"/);
  // Id gigante ecoa so ate o teto do detalhe (160), nao 1 MB.
  await assert.rejects(boot.executar('y'.repeat(1000000), async () => 1),
    (erro) => erro.message.length < 300 && erro.message.includes('y'.repeat(160)));
  boot.dispose();
  // Valor de override gigante idem na reprovacao nomeada.
  assert.throws(
    () => createBootScreen(elementoFalso(), { timer: false, timeoutMs: 'x'.repeat(1000000) }),
    (erro) => erro.message.length < 400 && /inválido x{160} /.test(erro.message));
});

// Getter hostil em target/error/message/reason lancava dentro dos
// handlers do boot (retry e rede de seguranca global): o clique
// quebrava em vez de valer sem retry e o erro original se perdia
// sem registro. Ilegivel vale ausente; o campo sao ao lado vale.
teste('evento hostil no retry e no erro global degrada sem lancar', () => {
  const hostil = (chave, extras = {}) => Object.defineProperty(
    { ...extras }, chave, { get() { throw new Error(`boom-${chave}`); } });
  const ouvintes = {};
  const el = elementoFalso();
  el.addEventListener = (tipo, fn) => { ouvintes[tipo] = fn; };
  let retries = 0;
  const boot = createBootScreen(el,
    { timer: false, capturarErrosGlobais: false, onRetry: () => retries++ });
  boot.falhar(new Error('fetch status 404'));
  ouvintes.click(hostil('target'));
  assert.equal(retries, 0, 'target ilegivel nao recarrega nem lanca');
  ouvintes.click({ target: { dataset: { bootRetry: '1' } } });
  assert.equal(retries, 1, 'clique sao segue recarregando');
  boot.dispose();

  const globais = {};
  const addOriginal = globalThis.addEventListener;
  const removeOriginal = globalThis.removeEventListener;
  globalThis.addEventListener = (tipo, fn) => { globais[tipo] = fn; };
  globalThis.removeEventListener = (tipo) => { delete globais[tipo]; };
  try {
    const bootErro = createBootScreen(elementoFalso(), { timer: false });
    globais.error(hostil('error', { message: 'rede caiu' }));
    assert.equal(bootErro.snapshot().status, 'erro',
      'error ilegivel cai p/ a message sa e registra');
    assert.match(bootErro.snapshot().erro.mensagem, /rede caiu/);
    bootErro.dispose();

    const bootRejeicao = createBootScreen(elementoFalso(), { timer: false });
    globais.unhandledrejection(hostil('reason'));
    assert.equal(bootRejeicao.snapshot().status, 'erro',
      'reason ilegivel registra o generico declarado, sem sumir');
    bootRejeicao.dispose();
  } finally {
    globalThis.addEventListener = addOriginal;
    globalThis.removeEventListener = removeOriginal;
  }
});

for (const [nome, fn] of testes) { await fn(); passou++; console.log(`ok - ${nome}`); }
console.log(`boot-screen: ${passou}/${testes.length} verdes`);
