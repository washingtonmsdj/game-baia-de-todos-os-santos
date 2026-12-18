// Smoke canônico fail-closed do build v0 (onda 2, tarefa 6).
//
// Um comando prova que a URL canônica v0 (docs/BUILD_CANONICO.md) abre
// rodando exatamente a configuração declarada, sem fallback silencioso:
// sobe Vite + Chrome headless em perfil limpo (temporário, sem
// localStorage herdado), afirma snapshot().configEfetiva pelo núcleo puro
// (smoke-canonico-core.mjs), roda os gates A–C e E na mesma sessão e o
// gate D só como registro, e emite JSON arquivável (schema
// boas/smoke-canonico-v1) em stdout. Não aprova candidata nenhuma:
// approved=false segue em tudo; FPS de aceite é no PC com janela focada.
//
// Uso:
//   npm run smoke:canonico
//   npm run smoke:canonico -- --saida docs/reports/canonical/smoke-v0-<data>-<host>.json
//   npm run smoke:canonico -- --negativo=sem-traffic   (também sem-ruas, extra, fallback-npc)
//   npm run smoke:canonico -- --attach --exigir-gate-d (PC focado; CDP_ENDPOINT/TARGET_URL)
//
// Opções: --porta <n> (5291), --cdp <n> (9391), --sem-gpu, --sem-sandbox,
// --exigir-gate-d, --attach, --saida <caminho>, --negativo=<variante>.
// Env: CHROME_BIN (escape p/ localizar o Chrome).
//
// Exit: 0 verde; 1 reprovação de configuração/gate/console (no modo
// --negativo, 0 = reprovou pelo motivo esperado, 1 = fail-closed furou);
// 2 infraestrutura/pré-voo (ex.: pacote de runtime ausente no clone).
// Sem --negativo nenhuma env/arg adultera a URL: ela é constante do núcleo.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDoEnv, novoEstado, decidir, resumo } from './janela-adaptativa-core.mjs';
import { evaluateGateD, evaluateGateE } from './gates-de-core.mjs';
import {
  urlCanonicaAutomacao, urlNegativo, VARIANTES_NEGATIVO,
  avaliarConfigEfetiva, montarRelatorio, validarArgsSmokeCanonico,
} from './smoke-canonico-core.mjs';

const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(LAB, '..', '..');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const opt = (nome, padrao = null) => {
  const i = args.indexOf(nome);
  if (i >= 0) return args[i + 1] ?? padrao;
  const comIgual = args.find((a) => a.startsWith(`${nome}=`));
  return comIgual ? comIgual.slice(nome.length + 1) : padrao;
};
const PORTA = Number(opt('--porta', 5291));
const CDP = Number(opt('--cdp', 9391));
const ATTACH = args.includes('--attach');
const EXIGIR_GATE_D = args.includes('--exigir-gate-d');
const SEM_GPU = args.includes('--sem-gpu');
const SEM_SANDBOX = args.includes('--sem-sandbox');
const SAIDA = opt('--saida');
const NEGATIVO = opt('--negativo');

if (args.includes('--ajuda') || args.includes('-h')) {
  console.log('Uso: npm run smoke:canonico [-- --saida <caminho>] [-- --negativo=sem-traffic|sem-ruas|extra|fallback-npc] [-- --attach --exigir-gate-d] [--porta 5291] [--cdp 9391] [--sem-gpu] [--sem-sandbox]');
  process.exit(0);
}

class ErroInfra extends Error {}

function acharChrome() {
  if (process.env.CHROME_BIN) {
    return existsSync(process.env.CHROME_BIN) ? process.env.CHROME_BIN : null;
  }
  const candidatos = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const achado = candidatos.find((c) => c && existsSync(c));
  if (achado) return achado;
  for (const nome of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome']) {
    for (const dir of (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')) {
      if (!dir) continue;
      const caminho = join(dir, process.platform === 'win32' ? `${nome}.exe` : nome);
      if (existsSync(caminho)) return caminho;
    }
  }
  return null;
}

function portaLivre(porta) {
  return new Promise((resolvePromise) => {
    const servidor = createServer();
    servidor.once('error', () => resolvePromise(false));
    servidor.listen(porta, '127.0.0.1', () => servidor.close(() => resolvePromise(true)));
  });
}

async function esperarHttp(url, ms, rotulo) {
  const fim = Date.now() + ms;
  let ultimoErro = null;
  while (Date.now() < fim) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
      ultimoErro = new Error(`HTTP ${r.status}`);
    } catch (e) { ultimoErro = e; }
    await dormir(400);
  }
  throw new ErroInfra(`timeout esperando ${rotulo} em ${url} (${ultimoErro?.message ?? 'sem resposta'})`);
}

function codigoGit() {
  try {
    const commit = spawnSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
    const status = spawnSync('git', ['-C', REPO, 'status', '--porcelain'], { encoding: 'utf8' });
    if (commit.status !== 0) return null;
    return { commit: commit.stdout.trim(), sujo: status.stdout.trim().length > 0 };
  } catch { return null; }
}

// Pré-voo: falha aqui é infraestrutura (exit 2), nunca reprovação do jogo
// nem "passou". Nomeia o que falta em vez de stack trace cru.
async function preVoo() {
  // Args inválidos são infra nomeada (exit 2) antes de qualquer
  // spawn: flag desconhecida/sem valor não pode virar smoke positivo.
  const errosArgs = validarArgsSmokeCanonico(args);
  if (errosArgs.length > 0) {
    throw new ErroInfra(`argumentos inválidos: ${errosArgs.join('; ')}`);
  }
  if (ATTACH && NEGATIVO) {
    throw new ErroInfra('--negativo não roda em --attach: não adulterar a sessão aberta do Ordax');
  }
  if (ATTACH) return { chrome: null };
  const runtimeJson = join(LAB, 'public', 'world', 'runtime.json');
  if (!existsSync(runtimeJson)) {
    throw new ErroInfra(
      'pacote de runtime ausente: public/world/runtime.json não existe neste clone ' +
      '(gitignored; gerar/sincronizar o pacote — onda 1 tarefa 2 / PC do Ordax). ' +
      'Sem ele o jogo não boota e o smoke não prova nada.');
  }
  const viteBin = join(LAB, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) {
    throw new ErroInfra('vite não instalado em node_modules (rodar npm install no lab)');
  }
  const chrome = acharChrome();
  if (!chrome) {
    throw new ErroInfra('Chrome não localizado (caminhos Windows, /usr/bin e PATH conferidos); defina CHROME_BIN');
  }
  for (const [porta, rotulo] of [[PORTA, 'Vite'], [CDP, 'CDP']]) {
    if (!(await portaLivre(porta))) {
      throw new ErroInfra(`porta ${porta} (${rotulo}) ocupada; use --porta/--cdp livres (strictPort: não cair noutra porta e medir o servidor errado)`);
    }
  }
  return { chrome, viteBin };
}

const filhos = [];
let perfilTmp = null;
async function teardown(ws) {
  try { ws?.close(); } catch { /* já fechado */ }
  for (const filho of filhos.reverse()) {
    if (filho.exitCode !== null) continue;
    try { filho.kill('SIGTERM'); } catch { /* já morreu */ }
  }
  await dormir(600);
  for (const filho of filhos) {
    if (filho.exitCode === null) {
      try { filho.kill('SIGKILL'); } catch { /* já morreu */ }
    }
  }
  if (perfilTmp) {
    try { rmSync(perfilTmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
    catch { /* perfil temporário residual não reprova a rodada */ }
  }
}

async function conectarCdp(webSocketUrl, consoleErrors, falharFetch) {
  const ws = new WebSocket(webSocketUrl);
  await new Promise((ok, fail) => {
    ws.addEventListener('open', ok, { once: true });
    ws.addEventListener('error', fail, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolvePromise, reject) => {
    const id = nextId++;
    pending.set(id, { resolve: resolvePromise, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(message.params?.exceptionDetails?.exception?.description
        ?? message.params?.exceptionDetails?.text ?? 'exception');
    }
    if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error') {
      consoleErrors.push(message.params.entry.text);
    }
    if (message.method === 'Fetch.requestPaused') {
      // Teste negativo fallback-npc: falhar a rede de calçada p/ forçar o
      // fallback declarado e exigir a violação nomeada.
      send('Fetch.failRequest', {
        requestId: message.params.requestId, errorReason: 'Failed',
      }).catch(() => {});
      return;
    }
    if (!message.id || !pending.has(message.id)) return;
    const h = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) h.reject(new Error(JSON.stringify(message.error)));
    else h.resolve(message.result);
  });
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description
        ?? result.exceptionDetails.text ?? 'runtime evaluation failed');
    }
    return result.result.value;
  }
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  if (falharFetch) {
    await send('Fetch.enable', {
      patterns: [{ urlPattern: `*${falharFetch}*`, requestStage: 'Request' }],
    });
  }
  return { ws, send, evaluate };
}

// Espera adaptativa de boot, mesma amostra do runtime-smoke.mjs.
async function esperarRuntimeAdaptativo(evaluate) {
  const cfg = configDoEnv(process.env);
  const estado = novoEstado(Date.now(), cfg);
  for (;;) {
    let amostra;
    try {
      amostra = await evaluate(`(()=>{const a=window.__ALL_SAINTS__;return{pronto:a?.version==='urban-slice-v1'&&Boolean(a?.snapshot),loading:document.querySelector('#loading')?.textContent??null,body:document.body?.innerText?.slice(0,500)??null,readyState:document.readyState,recursos:performance.getEntriesByType('resource').length,versao:a?.version??''}})()`);
    } catch {
      amostra = { pronto: false, loading: null, body: null, readyState: 'navegando', recursos: 0, versao: '' };
    }
    const agora = Date.now();
    const d = decidir(estado, amostra, agora, cfg);
    if (d.acao === 'pronto') return { ...resumo(estado, agora), motivo: d.motivo };
    if (d.acao === 'reprovar') {
      throw new Error(`runtime urban-slice-v1 não ficou pronto (${d.motivo}; ${JSON.stringify({ ...resumo(estado, agora), loading: amostra.loading })})`);
    }
    await dormir(d.pollMs);
  }
}

const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

// Gates A–C replicados do runtime-smoke.mjs (origem declarada; não importar
// o smoke, que executa no top-level, nem refatorá-lo nesta onda — D-6.4).
// Diferença: acumula falhas por gate em vez de parar na primeira.
async function rodarGatesABC(evaluate, inicial) {
  const gates = {
    A: { ok: true, falhas: [] },
    B: { ok: true, falhas: [] },
    C: { ok: true, falhas: [] },
  };
  const afirmar = (gate, condicao, mensagem) => {
    if (!condicao) { gates[gate].ok = false; gates[gate].falhas.push(mensagem); }
  };
  const tentar = async (gate, fn) => {
    try { await fn(); } catch (e) { afirmar(gate, false, `exceção: ${e.message}`); }
  };

  afirmar('C', inicial.cars?.length === 8, `esperados 8 carros, obtidos ${inicial.cars?.length}`);
  afirmar('C', inicial.pedestrians?.length === 6, `esperados 6 pedestres, obtidos ${inicial.pedestrians?.length}`);
  afirmar('C', (inicial.cars ?? []).every((car) => finite3(car.position)), 'posição de carro não finita');
  afirmar('A', finite3(inicial.player?.position), 'spawn do jogador não finito');
  afirmar('A', Boolean(inicial.streaming && typeof inicial.streaming === 'object'), 'streaming ausente no snapshot');
  afirmar('A', inicial.water?.enabled === true, `water.enabled=${inicial.water?.enabled}, esperado true (canônico)`);
  if (Number.isFinite(inicial.water?.level)) {
    afirmar('A', Number.isFinite(inicial.water.heightAtPlayer), 'water.heightAtPlayer ausente/não finito');
    if (Number.isFinite(inicial.water.heightAtPlayer)) {
      afirmar('A', Math.abs(inicial.water.heightAtPlayer - inicial.water.level) <= 0.815 + 1e-6,
        'water.heightAtPlayer fora da faixa da onda em torno do nível');
    }
  }

  // Gate A: assenta no chão em até 3 s simulados, sem cair.
  let settled = null;
  await tentar('A', async () => {
    await evaluate(`(()=>{const a=window.__ALL_SAINTS__;a.reset();for(let i=0;i<180;i++){a.player.update(1/60);a.physics.world.step();}return true})()`);
    settled = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
    afirmar('A', settled.player.grounded === true, 'jogador não assentou grounded');
    afirmar('A', settled.player.falls === 0, `jogador caiu no spawn (${settled.player.falls})`);
  });

  // Gate B: W por 2 s simulados avança > 0,5 m sem cair.
  let walked = null;
  await tentar('B', async () => {
    await evaluate(`(()=>{const a=window.__ALL_SAINTS__;a.player.keys.add('KeyW');for(let i=0;i<120;i++){a.player.update(1/60);a.physics.world.step();}a.player.keys.delete('KeyW');return true})()`);
    walked = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
    if (settled) {
      afirmar('B', walked.player.distance > settled.player.distance + 0.5,
        `distância não avançou (${settled.player.distance} -> ${walked.player.distance})`);
    }
    afirmar('B', walked.player.falls === 0, `jogador caiu andando (${walked.player.falls})`);
  });

  // Gate C: 10 s determinísticos de circulação, sem overlap nem vermelho.
  await tentar('C', async () => {
    const stepsBefore = walked?.metrics?.steps ?? inicial.metrics?.steps ?? 0;
    await evaluate(`(()=>{const a=window.__ALL_SAINTS__;for(let i=0;i<600;i++)a.simulation.update(1/60,a.player.feet);return true})()`);
    const circulated = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
    afirmar('C', circulated.metrics.steps > stepsBefore, 'simulação não avançou');
    afirmar('C', circulated.metrics.overlaps === 0, `overlaps de carros: ${circulated.metrics.overlaps}`);
    afirmar('C', circulated.metrics.redViolations === 0, `violações de vermelho: ${circulated.metrics.redViolations}`);
    gates.C.detalhe = {
      cars: circulated.cars?.length, pedestrians: circulated.pedestrians?.length,
      stepsAdvanced: circulated.metrics.steps - stepsBefore, metrics: circulated.metrics,
      phase: circulated.phase,
    };
  });

  // Render desenhando + reset volta ao spawn a menos de 1 cm (gate A).
  await tentar('A', async () => {
    await dormir(1200);
    const rendered = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
    afirmar('A', rendered.render.calls > 0 && rendered.render.triangles > 0,
      'renderer sem draw calls/triângulos');
    gates.A.detalhe = { render: rendered.render, streaming: rendered.streaming };
    await evaluate(`window.__ALL_SAINTS__.reset()`);
    const reset = await evaluate(`({snapshot: window.__ALL_SAINTS__.snapshot(), spawn: window.__ALL_SAINTS__.config.spawn})`);
    const resetDistance = Math.hypot(
      reset.snapshot.player.position[0] - reset.spawn[0],
      reset.snapshot.player.position[2] - reset.spawn[2]);
    afirmar('A', resetDistance < 0.01, `reset não voltou ao spawn: ${resetDistance}m`);
    gates.A.detalhe.resetDistance = resetDistance;
  });
  if (settled && walked) gates.B.detalhe = { walkDistance: walked.player.distance };
  return gates;
}

// Gate E: sonda do runtime-smoke-gates-de.mjs + evaluateGateE puro.
async function rodarGateE(evaluate) {
  const probe = await evaluate(`(()=>{
    const a=window.__ALL_SAINTS__, s=a.snapshot();
    const heights=[];
    const sample=a.waterRuntime?.sampleWaterHeight??a.waterApi?.sampleWaterHeight;
    if(sample){
      for(const x of [-1200,-900,-600,-400]) for(const z of [-1000,-300,300,800])
        heights.push(sample(x,z,1.7));
    }
    return {water:s.water, heights, uTime:a.waterRuntime?.mesh?.material?.uniforms?.uTime?.value ?? a.water?.material?.uniforms?.uTime?.value ?? null};
  })()`);
  await dormir(700);
  const uTimeLater = await evaluate(`(window.__ALL_SAINTS__.waterRuntime?.mesh?.material?.uniforms?.uTime?.value ?? window.__ALL_SAINTS__.water?.material?.uniforms?.uTime?.value) ?? null`);
  const timeAdvanced = (probe.uTime === null || uTimeLater === null) ? null : uTimeLater > probe.uTime;
  return { ...evaluateGateE(probe.water, probe.heights, timeAdvanced), uTime: probe.uTime, uTimeLater };
}

// Gate D: 8 amostras em ~4 s reais; registro em headless, exigido só com
// --exigir-gate-d (PC focado — D-6.2). Roda depois de A–C e do reset,
// medindo render em estado assentado.
async function rodarGateD(evaluate) {
  const samples = [];
  for (let i = 0; i < 8; i++) {
    samples.push(await evaluate(`window.__ALL_SAINTS__.snapshot()`));
    await dormir(500);
  }
  const gateD = evaluateGateD(samples, {
    minFpsMedian: Number(process.env.GATE_D_MIN_FPS ?? 24),
    maxCalls: Number(process.env.GATE_D_MAX_CALLS ?? 600),
    maxTriangles: Number(process.env.GATE_D_MAX_TRIANGLES ?? 2_500_000),
  });
  return { ...gateD, exigido: EXIGIR_GATE_D };
}

async function main() {
  const quando = new Date().toISOString();
  const consoleErrors = [];
  let ws = null;
  const parcial = {
    quando,
    url: ATTACH ? null
      : (NEGATIVO && Object.hasOwn(VARIANTES_NEGATIVO, NEGATIVO)
        ? urlNegativo(NEGATIVO, PORTA)
        : urlCanonicaAutomacao(PORTA)),
    ambiente: null, codigo: codigoGit(),
    perfilLimpo: !ATTACH, chavesAntesDoBoot: null, chavesAposBoot: null,
    snapshotInicial: null, snapshotFinal: null,
    violacoes: [], violacoesInicial: null, violacoesFinal: null,
    gates: null, consoleErrors, exigirGateD: EXIGIR_GATE_D,
    ordemGates: 'config-inicial -> A -> B -> C -> E -> D(registro, pós-reset) -> config-final',
    esperaBoot: null, esperaBootMs: null, infraErro: null, negativo: null,
  };
  try {
    const { chrome, viteBin } = await preVoo();
    let evaluate; let send; let url;
    if (ATTACH) {
      // Modo PC focado: não spawna nada, usa a página já aberta na URL
      // canônica. Perfil não é garantidamente limpo: registrado, não escondido.
      const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9223/json';
      const targetUrl = process.env.TARGET_URL ?? null;
      let pages;
      try { pages = await (await fetch(endpoint)).json(); }
      catch (e) { throw new ErroInfra(`CDP attach inacessível em ${endpoint} (${e.message}); Chrome com --remote-debugging-port de pé?`); }
      const page = targetUrl
        ? pages.find((i) => i.type === 'page' && i.url.startsWith(targetUrl))
        : pages.find((i) => i.type === 'page' && i.url.includes('ruas=1') && i.url.includes('costa=1'));
      if (!page) {
        throw new ErroInfra(`página do jogo não encontrada via attach em ${endpoint}${targetUrl ? ` para TARGET_URL=${targetUrl}` : ' (nenhuma página com ruas=1&costa=1; defina TARGET_URL)'}`);
      }
      url = page.url;
      ({ ws, send, evaluate } = await conectarCdp(page.webSocketDebuggerUrl, consoleErrors, null));
    } else {
      url = NEGATIVO ? urlNegativo(NEGATIVO, PORTA) : urlCanonicaAutomacao(PORTA);
      const vite = spawn(process.execPath, [viteBin,
        '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'],
        { cwd: LAB, stdio: ['ignore', 'pipe', 'pipe'] });
      filhos.push(vite);
      let viteStderr = '';
      vite.stderr.on('data', (d) => { viteStderr = (viteStderr + d).slice(-2000); });
      await esperarHttp(`http://127.0.0.1:${PORTA}/`, 90000, 'Vite');
      if (vite.exitCode !== null) {
        throw new ErroInfra(`Vite saiu cedo (exit ${vite.exitCode}): ${viteStderr.trim()}`);
      }
      perfilTmp = mkdtempSync(join(tmpdir(), 'boas-smoke-canonico-'));
      const chromeArgs = ['--headless=new', `--remote-debugging-port=${CDP}`,
        '--remote-debugging-address=127.0.0.1', `--user-data-dir=${perfilTmp}`,
        '--no-first-run', '--window-size=1280,720',
        '--autoplay-policy=no-user-gesture-required',
        ...(SEM_GPU ? ['--disable-gpu'] : []),
        ...(SEM_SANDBOX ? ['--no-sandbox'] : []),
        'about:blank'];
      const chromeProc = spawn(chrome, chromeArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
      filhos.push(chromeProc);
      let chromeStderr = '';
      chromeProc.stderr.on('data', (d) => { chromeStderr = (chromeStderr + d).slice(-2000); });
      const lista = await (await esperarHttp(`http://127.0.0.1:${CDP}/json/list`, 30000, 'CDP do Chrome')).json()
        .catch((e) => {
          throw new ErroInfra(`${e.message}; Chrome saiu? exit=${chromeProc.exitCode} stderr=${chromeStderr.trim().slice(-500)} (VM sem sandbox pode pedir --sem-sandbox)`);
        });
      const pagina = lista.find((t) => t.type === 'page');
      if (!pagina?.webSocketDebuggerUrl) throw new ErroInfra('sem página CDP no Chrome headless');
      const falharFetch = NEGATIVO ? VARIANTES_NEGATIVO[NEGATIVO].falharFetch ?? null : null;
      ({ ws, send, evaluate } = await conectarCdp(pagina.webSocketDebuggerUrl, consoleErrors, falharFetch));
      // Chaves do localStorage antes de qualquer script da página: é a
      // prova do perfil limpo pré-boot; o pós-boot é medido junto do
      // snapshot final (autostart somente-leitura não pode criar chave).
      await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `try{window.__BOAS_CHAVES_PRE__=Object.keys(localStorage);}catch(e){window.__BOAS_CHAVES_PRE__=null;}`,
      });
      await send('Page.navigate', { url });
    }
    parcial.url = url;

    const espera = await esperarRuntimeAdaptativo(evaluate);
    parcial.esperaBoot = espera;
    parcial.esperaBootMs = espera.esperaMs;

    parcial.chavesAntesDoBoot = ATTACH
      ? await evaluate(`(()=>{try{return Object.keys(localStorage);}catch{return null;}})()`)
      : await evaluate(`window.__BOAS_CHAVES_PRE__ ?? null`);

    parcial.ambiente = await evaluate(`(()=>{
      let gpu=null;
      try{
        const gl=document.createElement('canvas').getContext('webgl2')||document.createElement('canvas').getContext('webgl');
        const ext=gl?.getExtension('WEBGL_debug_renderer_info');
        gpu=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null;
      }catch{}
      return {userAgent:navigator.userAgent,viewport:[innerWidth,innerHeight],
        dpr:devicePixelRatio,foco:document.hasFocus(),visibilityState:document.visibilityState,gpu};
    })()`).then((env) => ({
      modo: ATTACH ? 'attach' : 'headless',
      perfilLimpo: !ATTACH,
      chrome: env.userAgent, viewport: env.viewport, dpr: env.dpr,
      foco: env.foco, visibilityState: env.visibilityState, gpu: env.gpu,
      semGpu: SEM_GPU, semSandbox: SEM_SANDBOX,
      ...(ATTACH ? {} : { porta: PORTA, cdp: CDP }),
    })).catch(() => ({ modo: ATTACH ? 'attach' : 'headless', perfilLimpo: !ATTACH, semGpu: SEM_GPU }));

    const opcoesAvaliacao = { perfilLimpo: !ATTACH, chavesAntesDoBoot: parcial.chavesAntesDoBoot };
    parcial.snapshotInicial = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
    const avaliacaoInicial = avaliarConfigEfetiva(parcial.snapshotInicial, opcoesAvaliacao);
    parcial.violacoesInicial = avaliacaoInicial.violacoes;

    // Violação de configuração não aborta os gates: roda tudo, reporta tudo.
    const gatesABC = await rodarGatesABC(evaluate, parcial.snapshotInicial);
    let gateE; let gateD;
    try { gateE = await rodarGateE(evaluate); }
    catch (e) { gateE = { gate: 'E', ok: false, failures: [`exceção: ${e.message}`] }; }
    try { gateD = await rodarGateD(evaluate); }
    catch (e) { gateD = { gate: 'D', ok: false, exigido: EXIGIR_GATE_D, failures: [`exceção: ${e.message}`] }; }
    parcial.gates = { ...gatesABC, E: gateE, D: gateD };

    // Snapshot final + chaves pós-boot na mesma leitura: em perfil
    // limpo, chave criada pelo boot reprova (perfilLimpo.posBoot.*).
    const leituraFinal = await evaluate(`(()=>{let chaves=null;try{chaves=Object.keys(localStorage);}catch{}return{snapshot:window.__ALL_SAINTS__.snapshot(),chaves};})()`);
    parcial.snapshotFinal = leituraFinal.snapshot;
    parcial.chavesAposBoot = leituraFinal.chaves;
    const avaliacaoFinal = avaliarConfigEfetiva(parcial.snapshotFinal,
      { ...opcoesAvaliacao, chavesAposBoot: parcial.chavesAposBoot });
    parcial.violacoesFinal = avaliacaoFinal.violacoes;
    const vistas = new Set();
    parcial.violacoes = [...avaliacaoInicial.violacoes, ...avaliacaoFinal.violacoes]
      .filter((v) => {
        const chave = `${v.campo}|${JSON.stringify(v.obtido)}`;
        if (vistas.has(chave)) return false;
        vistas.add(chave);
        return true;
      });
  } catch (e) {
    if (e instanceof ErroInfra) {
      parcial.infraErro = e.message;
    } else {
      // Boot que não fica pronto / erro de sessão: reprovação nomeada
      // (exit 1), não infraestrutura — a sessão existiu e falhou.
      parcial.violacoes = [...parcial.violacoes, {
        campo: 'sessao', esperado: 'boot pronto e gates executáveis',
        obtido: e.message, motivo: 'falha durante a sessão do smoke',
      }];
      if (!parcial.gates) {
        parcial.gates = {
          A: { ok: false, falhas: ['não executado: sessão falhou antes'] },
          B: { ok: false, falhas: ['não executado: sessão falhou antes'] },
          C: { ok: false, falhas: ['não executado: sessão falhou antes'] },
          E: { gate: 'E', ok: false, failures: ['não executado: sessão falhou antes'] },
          D: { gate: 'D', ok: false, exigido: EXIGIR_GATE_D, failures: ['não executado: sessão falhou antes'] },
        };
      }
    }
  } finally {
    await teardown(ws);
  }

  const relatorio = montarRelatorio(parcial);
  let exitCode = relatorio.exitCode;
  if (NEGATIVO && !parcial.infraErro) {
    const esperados = VARIANTES_NEGATIVO[NEGATIVO].camposEsperados;
    const camposObtidos = relatorio.violacoes.map((v) => v.campo);
    const reprovouComoEsperado = relatorio.exitCode === 1
      && esperados.some((campo) => camposObtidos.includes(campo));
    relatorio.negativo = {
      variante: NEGATIVO, reprovouComoEsperado,
      camposEsperados: esperados, camposObtidos,
      exitCodeSmoke: relatorio.exitCode,
    };
    exitCode = reprovouComoEsperado ? 0 : 1;
  }
  if (SAIDA) {
    const destino = resolve(process.cwd(), SAIDA);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, `${JSON.stringify(relatorio, null, 2)}\n`);
  }
  console.log(JSON.stringify(relatorio, null, 2));
  return exitCode;
}

main()
  .then((codigo) => { process.exitCode = codigo; })
  .catch((erro) => {
    console.log(JSON.stringify({
      schema: 'boas/smoke-canonico-v1', ok: false, exitCode: 2,
      infraErro: `erro inesperado do orquestrador: ${erro.message}`,
      violacoes: [], gates: null, consoleErrors: [], negativo: null,
    }, null, 2));
    process.exitCode = 2;
  });
