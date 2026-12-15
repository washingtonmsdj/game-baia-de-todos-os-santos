import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBootScreen, classificarErroBoot, BootTimeoutError, ETAPAS_BOOT } from '../src/bootScreen.js';

let passou = 0;
const testes = [];
function teste(nome, fn) { testes.push([nome, fn]); }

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
  try {
    const boot = createBootScreen(elementoFalso(), { timer: false, timeoutMs: 30 });
    await assert.rejects(
      boot.executar('manifest', () => fetch('/world/runtime.json')),
      (error) => error instanceof BootTimeoutError && error.etapa === 'manifest' && error.timeoutMs === 30,
    );
    assert.ok(sinalVisto.aborted);
    const snap = boot.falhar(new BootTimeoutError('manifest', 'Manifesto do mundo (runtime.json)', 30));
    assert.equal(snap.erro.tipo, 'tempo-esgotado');
    assert.equal(snap.erro.etapa, 'manifest');
    assert.equal(snap.etapa, 'manifest');
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

teste('tarefa que ignora signal nao segura o boot alem do prazo', async () => {
  const boot = createBootScreen(elementoFalso(), { timer: false, timeoutMs: 30 });
  const inicio = Date.now();
  await assert.rejects(
    boot.executar('chao', () => new Promise(() => {})),
    (error) => error instanceof BootTimeoutError && error.etapa === 'chao',
  );
  assert.ok(Date.now() - inicio < 1000);
});

teste('progresso na etapa renova o prazo sem progresso', async () => {
  const boot = createBootScreen(elementoFalso(), { timer: false, timeoutMs: 90 });
  const valor = await boot.executar('cidade', async () => {
    for (let i = 1; i <= 4; i++) {
      await new Promise((r) => setTimeout(r, 40));
      boot.progressoCidade(i, 4); // setor concluido renova o prazo
    }
    return 'cidade-ok';
  });
  assert.equal(valor, 'cidade-ok');
});

teste('classificacao de timeout nao vira rede mesmo citando fetch', () => {
  const erro = new BootTimeoutError('cidade', 'Cidade oficial (setores)', 120000);
  const classe = classificarErroBoot(erro);
  assert.equal(classe.tipo, 'tempo-esgotado');
  assert.equal(classe.etapa, 'cidade');
  assert.equal(classe.timeoutMs, 120000);
  assert.match(classe.mensagem, /sem progresso por 120s/);
});

teste('main liga etapas via executar, expoe __ALL_SAINTS_BOOT__ e catch usa boot.falhar', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /createBootScreen\(loading/);
  assert.match(main, /bootTimeoutMs/);
  assert.match(main, /window\.__ALL_SAINTS_BOOT__=boot/);
  for (const etapa of ['manifest', 'slice', 'redes', 'veiculo-meta', 'renderer', 'chao', 'cidade', 'npc', 'simulacao', 'fisica-jogador', 'vista', 'agua']) {
    assert.ok(main.includes(`boot.executar('${etapa}'`), etapa);
  }
  assert.ok(!main.includes("boot.etapa('"), 'nenhuma etapa sem timeout');
  assert.match(main, /boot\.progressoCidade\(p\.loaded,p\.total\)/); // prefetch (lane 5) ou direto
  assert.match(main, /boot\.pronto\(\)/);
  assert.match(main, /catch\(error\) \{boot\.falhar\(error\)/);
  assert.ok(!main.includes("loading.textContent=`Falha ao abrir"));
});

for (const [nome, fn] of testes) { await fn(); passou++; console.log(`ok - ${nome}`); }
console.log(`boot-screen: ${passou}/${testes.length} verdes`);
