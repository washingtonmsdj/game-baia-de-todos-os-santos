// Bench comparável do build canônico v0 (onda 5, tarefa nº 15, Fase B).
//
// Mede a URL canônica v0 contra o orçamento de runtime v1
// (docs/PERFORMANCE_BUDGET.md + orcamento-runtime-core.mjs): boot
// (tempo/etapas/bytes por tipo via CDP Network), cenas nomeadas
// (spawn-dia, waterfront, spawn-chuva variante declarada,
// overview-topdown) amostradas a ~10 Hz do snapshot(), e veredito
// fail-closed do núcleo puro. JSON boas/perf-bench-v1 em stdout;
// approved=false sempre — bench não aprova candidata nenhuma.
//
// Modos:
//   --registro (padrão, VM/headless): perfil limpo temporário, cache
//     frio declarado; reprova o determinístico (calls/triângulos/
//     bytes/fallback/configuração), FPS só registro.
//   --aceite --attach (PC, janela focada GTX 750): usa a página já
//     aberta via CDP_ENDPOINT/TARGET_URL; sem foco = inválido.
// Opções: --porta 5298 --cdp 9398 --janela-s 30 --warmup-s 5
//   --boot-n 1 (repetições de boot c/ cache desligado, rotuladas)
//   --variantes (remedidas: instancing=0, water=0/reflexo, chuva já é cena)
//   --negativo=sem-ruas (sucesso = reprovar nomeando buildCanonico)
//   --saida <arquivo.json> --sem-sandbox --sem-gpu
// Exit: 0 dentro do orçamento (ou negativo reprovou como esperado);
//   1 fora do orçamento/pré-condição violada; 2 infraestrutura
//   (ex.: pacote de runtime ausente — fail-closed nomeado, não crash).
//
// Orquestração própria mínima: smoke-canonico.mjs executa no top-level
// (não importável) e refatorá-lo não é desta entrega (prep §3.3).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDoEnv, novoEstado, decidir, resumo } from './janela-adaptativa-core.mjs';
import { urlCanonicaAutomacao, avaliarConfigEfetiva, duracoesBoot } from './smoke-canonico-core.mjs';
import { ORCAMENTO_V1, avaliarOrcamento, agregarAmostras, percentil } from './orcamento-runtime-core.mjs';
import { medirChunks } from './check-chunk-budget.mjs';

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
const MODO = args.includes('--aceite') ? 'aceite' : 'registro';
const ATTACH = args.includes('--attach');
const PORTA = Number(opt('--porta', 5298));
const CDP = Number(opt('--cdp', 9398));
const JANELA_S = Number(opt('--janela-s', 30));
const WARMUP_S = Number(opt('--warmup-s', 5));
const BOOT_N = Math.max(1, Number(opt('--boot-n', 1)));
const VARIANTES = args.includes('--variantes');
const NEGATIVO = opt('--negativo');
const SAIDA = opt('--saida');

if (args.includes('--ajuda') || args.includes('-h')) {
  console.log('Uso: npm run bench:canonico [-- --registro|--aceite --attach] [--janela-s 30] [--warmup-s 5] [--boot-n 3] [--variantes] [--negativo=sem-ruas] [--saida <json>] [--porta 5298] [--cdp 9398] [--sem-sandbox] [--sem-gpu]');
  process.exit(0);
}
class ErroInfra extends Error {}

function acharChrome() {
  if (process.env.CHROME_BIN) return existsSync(process.env.CHROME_BIN) ? process.env.CHROME_BIN : null;
  const candidatos = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidatos.find((c) => c && existsSync(c)) ?? null;
}
const portaLivre = (porta) => new Promise((res) => {
  const s = createServer();
  s.once('error', () => res(false));
  s.listen(porta, '127.0.0.1', () => s.close(() => res(true)));
});
async function esperarHttp(url, ms, rotulo) {
  const fim = Date.now() + ms;
  let ultimo = null;
  while (Date.now() < fim) {
    try { const r = await fetch(url); if (r.ok) return r; ultimo = new Error(`HTTP ${r.status}`); }
    catch (e) { ultimo = e; }
    await dormir(400);
  }
  throw new ErroInfra(`timeout esperando ${rotulo} em ${url} (${ultimo?.message ?? 'sem resposta'})`);
}
function codigoGit() {
  const commit = spawnSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  const status = spawnSync('git', ['-C', REPO, 'status', '--porcelain'], { encoding: 'utf8' });
  return commit.status === 0
    ? { commit: commit.stdout.trim(), sujo: status.stdout.trim().length > 0 } : null;
}

async function preVoo() {
  // Args inválidos são infra nomeada (exit 2), nunca NaN silencioso
  // virando cena vazia/campo ausente.
  for (const flag of ['--porta', '--cdp', '--janela-s', '--warmup-s', '--boot-n', '--saida', '--negativo']) {
    const i = args.indexOf(flag);
    if (i >= 0 && (args[i + 1] === undefined || args[i + 1].startsWith('--')))
      throw new ErroInfra(`${flag} exige um valor`);
  }
  const numericos = [
    ['--porta', PORTA, (v) => Number.isInteger(v) && v >= 1 && v <= 65535],
    ['--cdp', CDP, (v) => Number.isInteger(v) && v >= 1 && v <= 65535],
    ['--janela-s', JANELA_S, (v) => v > 0],
    ['--warmup-s', WARMUP_S, (v) => v >= 0],
    ['--boot-n', Number(opt('--boot-n', 1)), (v) => Number.isInteger(v) && v >= 1],
  ];
  for (const [flag, valor, valido] of numericos)
    if (!Number.isFinite(valor) || !valido(valor))
      throw new ErroInfra(`${flag} inválido: ${opt(flag)}`);
  if (NEGATIVO && NEGATIVO !== 'sem-ruas')
    throw new ErroInfra(`variante negativa desconhecida: ${NEGATIVO} (válida: sem-ruas)`);
  if (MODO === 'aceite' && !ATTACH)
    throw new ErroInfra('--aceite exige --attach (janela real focada no PC; headless não é aceite)');
  if (ATTACH) return {};
  if (!existsSync(join(LAB, 'public', 'world', 'runtime.json')))
    throw new ErroInfra('pacote de runtime ausente: public/world/runtime.json não existe neste clone (gitignored; gerar/sincronizar — D1/PC). Sem ele o bench não mede nada: fail-closed.');
  const viteBin = join(LAB, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) throw new ErroInfra('vite não instalado em node_modules (rodar npm install no lab)');
  const chrome = acharChrome();
  if (!chrome) throw new ErroInfra('Chrome não localizado; defina CHROME_BIN');
  for (const [porta, rotulo] of [[PORTA, 'Vite'], [CDP, 'CDP']])
    if (!(await portaLivre(porta))) throw new ErroInfra(`porta ${porta} (${rotulo}) ocupada; use --porta/--cdp livres`);
  return { chrome, viteBin };
}

// Bytes por tipo via CDP Network (encodedDataLength ao loadingFinished).
function classificar(url) {
  const caminho = url.split('?')[0].toLowerCase();
  if (/\.(js|mjs|css|html)$/.test(caminho)) return 'js-css-html';
  if (caminho.endsWith('.json')) return 'json';
  if (caminho.endsWith('.bin')) return 'bin';
  if (/\.(glb|gltf)$/.test(caminho)) return 'glb';
  return 'outros';
}

async function conectarCdp(webSocketUrl, rede, consoleErrors) {
  const ws = new WebSocket(webSocketUrl);
  await new Promise((ok, fail) => {
    ws.addEventListener('open', ok, { once: true });
    ws.addEventListener('error', fail, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = nextId++;
    pending.set(id, { resolve: res, reject: rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.method === 'Network.responseReceived')
      rede.urls.set(message.params.requestId, message.params.response?.url ?? '');
    if (message.method === 'Network.loadingFinished' && rede.coletando) {
      const tipo = classificar(rede.urls.get(message.params.requestId) ?? '');
      const bytes = message.params.encodedDataLength ?? 0;
      rede.bytesPorTipo[tipo] = (rede.bytesPorTipo[tipo] ?? 0) + bytes;
      rede.bytesTotal += bytes;
      rede.requisicoes++;
    }
    if (message.method === 'Runtime.exceptionThrown')
      consoleErrors.push(message.params?.exceptionDetails?.exception?.description ?? 'exception');
    if (!message.id || !pending.has(message.id)) return;
    const h = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) h.reject(new Error(JSON.stringify(message.error)));
    else h.resolve(message.result);
  });
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails)
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'evaluate falhou');
    return result.result.value;
  }
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  return { ws, send, evaluate };
}

async function esperarPronto(evaluate) {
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
    if (d.acao === 'reprovar')
      throw new Error(`runtime não ficou pronto (${d.motivo}; loading=${amostra.loading})`);
    await dormir(d.pollMs);
  }
}

const AMOSTRA = `(()=>{const a=window.__ALL_SAINTS__,s=a.snapshot(),r=s.render??{};
  return {t:Date.now(),fps:r.fps??null,calls:r.calls??null,triangles:r.triangles??null,
  geometries:r.geometries??null,textures:r.textures??null,programs:r.programs??null,
  frameMsP95:r.frameMsP95??null,cpuMsP95:r.cpuMsP95??null,longFrames:r.longFrames??null,
  samples:r.samples??null,totalSamples:r.totalSamples??null,escala:r.qualidadeAdaptativa?.escala??null,pixelRatio:r.pixelRatio??null,
  maxFps:r.maxFps??null,streaming:s.streaming??null,contextLost:s.contextLost,
  foco:document.hasFocus(),visibilityState:document.visibilityState,
  posicao:s.player?.position??null,cameraMode:s.cameraMode??null,
  heapJs:performance.memory?.usedJSHeapSize??null};})()`;

async function medirCena(evaluate, nome, preparar, afirmar) {
  const prep = preparar ? await evaluate(preparar) : null;
  await dormir(WARMUP_S * 1000);
  const amostras = [];
  const fim = Date.now() + JANELA_S * 1000;
  while (Date.now() < fim) {
    amostras.push(await evaluate(AMOSTRA));
    await dormir(100);
  }
  const agregado = agregarAmostras(amostras);
  const problemas = afirmar ? afirmar(prep, amostras) : [];
  return { nome, preparacao: prep, ...agregado, problemas, amostras };
}

async function main() {
  const relatorio = {
    schema: 'boas/perf-bench-v1', status: 'candidate', approved: false,
    quando: new Date().toISOString(), modo: MODO, attach: ATTACH,
    orcamento: `boas/perf-budget-v${ORCAMENTO_V1.versao}`,
    codigo: codigoGit(), url: null, ambiente: null, cache: ATTACH ? 'quente' : 'frio',
    boot: null, boots: [], cenas: {}, variantes: {}, chunk: null,
    configEfetiva: null, violacoesConfig: null, consoleErrors: [],
    veredito: null, infraErro: null, negativo: null,
  };
  const filhos = [];
  let perfilTmp = null;
  let ws = null;
  const rede = { urls: new Map(), bytesPorTipo: {}, bytesTotal: 0, requisicoes: 0, coletando: false };
  const zerarRede = () => { rede.bytesPorTipo = {}; rede.bytesTotal = 0; rede.requisicoes = 0; };
  const urlBase = urlCanonicaAutomacao(PORTA);
  const url = NEGATIVO === 'sem-ruas'
    ? urlBase.split('&').filter((p) => !p.startsWith('ruas=')).join('&') : urlBase;
  if (!ATTACH) relatorio.url = url;
  try {
    const { chrome, viteBin } = await preVoo();
    let evaluate; let send;
    if (ATTACH) {
      const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9223/json';
      const targetUrl = process.env.TARGET_URL ?? null;
      let pages;
      try { pages = await (await fetch(endpoint)).json(); }
      catch (e) { throw new ErroInfra(`CDP attach inacessível em ${endpoint} (${e.message})`); }
      const page = targetUrl
        ? pages.find((i) => i.type === 'page' && i.url.startsWith(targetUrl))
        : pages.find((i) => i.type === 'page' && i.url.includes('ruas=1') && i.url.includes('costa=1'));
      if (!page) throw new ErroInfra(`página do jogo não encontrada via attach em ${endpoint} (defina TARGET_URL)`);
      relatorio.url = page.url;
      ({ ws, send, evaluate } = await conectarCdp(page.webSocketDebuggerUrl, rede, relatorio.consoleErrors));
    } else {
      relatorio.url = url;
      const vite = spawn(process.execPath, [viteBin, '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'],
        { cwd: LAB, stdio: ['ignore', 'pipe', 'pipe'] });
      filhos.push(vite);
      await esperarHttp(`http://127.0.0.1:${PORTA}/`, 90_000, 'Vite');
      perfilTmp = mkdtempSync(join(tmpdir(), 'boas-bench-canonico-'));
      const chromeProc = spawn(chrome, ['--headless=new', `--remote-debugging-port=${CDP}`,
        '--remote-debugging-address=127.0.0.1', `--user-data-dir=${perfilTmp}`,
        '--no-first-run', '--window-size=1920,1080',
        '--autoplay-policy=no-user-gesture-required',
        ...(args.includes('--sem-gpu') ? ['--disable-gpu'] : []),
        ...(args.includes('--sem-sandbox') ? ['--no-sandbox'] : []),
        'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
      filhos.push(chromeProc);
      const lista = await (await esperarHttp(`http://127.0.0.1:${CDP}/json/list`, 30_000, 'CDP do Chrome')).json();
      const pagina = lista.find((t) => t.type === 'page');
      if (!pagina?.webSocketDebuggerUrl) throw new ErroInfra('sem página CDP no Chrome headless');
      ({ ws, send, evaluate } = await conectarCdp(pagina.webSocketDebuggerUrl, rede, relatorio.consoleErrors));
    }

    // Boot(s): navegação -> pronto + primeiro frame desenhado. Repetições
    // usam cache desligado via CDP (rotulado; perfil limpo é a 1ª).
    for (let i = 0; i < BOOT_N; i++) {
      if (i > 0) await send('Network.setCacheDisabled', { cacheDisabled: true });
      zerarRede();
      rede.coletando = true;
      const t0 = Date.now();
      if (!ATTACH) await send('Page.navigate', { url });
      else if (i > 0) await send('Page.reload', { ignoreCache: true });
      const espera = await esperarPronto(evaluate);
      let snap = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
      const limite = Date.now() + 30_000;
      while (!(snap.render?.calls > 0) && Date.now() < limite) {
        await dormir(250);
        snap = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
      }
      rede.coletando = false;
      relatorio.boots.push({
        repeticao: i + 1, cache: i === 0 && !ATTACH ? 'frio-perfil-limpo' : 'desligado-cdp',
        duracaoMs: Date.now() - t0, esperaBootMs: espera.esperaMs,
        bootDuracaoMs: snap.boot?.duracaoMs ?? null, bootStatus: snap.boot?.status ?? null,
        etapasMs: duracoesBoot(snap.boot),
        bytesAteJogavel: rede.bytesTotal, bytesPorTipo: { ...rede.bytesPorTipo },
        requisicoes: rede.requisicoes,
      });
      relatorio.configEfetiva = snap.configEfetiva ?? null;
      relatorio.dados = { release: snap.release ?? null, sourceSha256: snap.source?.sha256 ?? null };
    }
    // Attach sem reload não mede boot (a 1ª "repetição" é só snapshot da
    // sessão já aberta): declarado não medido, sem número falso. Com
    // --boot-n>=2 os reloads medem boot quente de verdade.
    const bootsMedidos = ATTACH ? relatorio.boots.slice(1) : relatorio.boots;
    if (!bootsMedidos.length) {
      relatorio.boot = { naoMedido: 'attach sem reload (--boot-n>=2 mede boot quente via reload)' };
    } else {
      const duracoes = bootsMedidos.map((b) => b.duracaoMs);
      relatorio.boot = {
        repeticoes: bootsMedidos.length,
        duracaoP50Ms: percentil(duracoes, 0.5),
        duracaoP95Ms: percentil(duracoes, 0.95), duracaoMaxMs: Math.max(...duracoes),
        bytesAteJogavel: bootsMedidos[0].bytesAteJogavel,
        bytesPorTipo: bootsMedidos[0].bytesPorTipo,
      };
    }
    relatorio.violacoesConfig = avaliarConfigEfetiva(
      await evaluate(`window.__ALL_SAINTS__.snapshot()`),
      { perfilLimpo: false }).violacoes;
    relatorio.ambiente = await evaluate(`(()=>{let gpu=null;try{const gl=document.createElement('canvas').getContext('webgl2');const ext=gl?.getExtension('WEBGL_debug_renderer_info');gpu=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null;}catch{}return{userAgent:navigator.userAgent,viewport:[innerWidth,innerHeight],dpr:devicePixelRatio,foco:document.hasFocus(),visibilityState:document.visibilityState,gpu};})()`)
      .catch(() => null);

    // Cenas canônicas na sessão do boot frio.
    relatorio.cenas['spawn-dia'] = await medirCena(evaluate, 'spawn-dia',
      `(()=>{window.__ALL_SAINTS__.reset();return{spawn:window.__ALL_SAINTS__.config.spawn};})()`,
      (prep, amostras) => {
        const p = amostras.at(-1)?.posicao;
        return p && prep?.spawn && Math.hypot(p[0] - prep.spawn[0], p[2] - prep.spawn[2]) > 25
          ? [`posição final longe do spawn: ${JSON.stringify(p)}`] : [];
      });
    relatorio.cenas.waterfront = await medirCena(evaluate, 'waterfront',
      `(()=>{const a=window.__ALL_SAINTS__;const marcos=a.marcosReais?.marcos??[];
        const m=marcos.find((x)=>/cairu|mercado/i.test(x.id))??null;
        if(!m)return{marco:null};
        const body=a.player?.physics?.body;
        if(body?.setTranslation){body.setTranslation({x:m.x,y:m.y+3,z:m.z},true);body.setLinvel?.({x:0,y:0,z:0},true);}
        return{marco:m.id,destino:[m.x,m.y,m.z],teleporte:Boolean(body?.setTranslation)};})()`,
      (prep, amostras) => {
        if (!prep?.marco) return ['marco Cairu/Mercado não exposto em marcosReais: cena não posicionada (hook ?bench=1 pendente do integrador)'];
        if (!prep.teleporte) return ['player.physics.body.setTranslation indisponível: teleporte inseguro, cena inválida'];
        const p = amostras.at(-1)?.posicao;
        return p && Math.hypot(p[0] - prep.destino[0], p[2] - prep.destino[2]) > 40
          ? [`posição final longe do marco ${prep.marco}: ${JSON.stringify(p)}`] : [];
      });
    relatorio.cenas['overview-topdown'] = await medirCena(evaluate, 'overview-topdown',
      `(()=>{const a=window.__ALL_SAINTS__;const modos=[];
        for(let i=0;i<4;i++){modos.push(a.toggleCamera());const s=JSON.stringify(a.snapshot().cameraMode??'');
          if(/top/i.test(s))break;}
        return{modos,cameraMode:a.snapshot().cameraMode??null};})()`,
      (prep) => (/top/i.test(JSON.stringify(prep?.cameraMode ?? ''))
        ? [] : [`câmera não chegou ao top-down: ${JSON.stringify(prep)}`]));
    // Volta p/ terceira pessoa antes das variantes (best-effort registrado).
    await evaluate(`(()=>{const a=window.__ALL_SAINTS__;for(let i=0;i<4;i++){a.toggleCamera();if(/terceira|third|tp/i.test(JSON.stringify(a.snapshot().cameraMode??'')))break;}return a.snapshot().cameraMode??null;})()`)
      .catch(() => null);

    // Variante de estresse declarada: chuva (buildCanonico=null).
    if (!ATTACH) {
      await send('Page.navigate', { url: urlBase.replace('clima=dia', 'clima=chuva') });
      await esperarPronto(evaluate);
      const chuva = await medirCena(evaluate, 'spawn-chuva',
        `(()=>{window.__ALL_SAINTS__.reset();return{};})()`, null);
      chuva.buildCanonico = (await evaluate(`window.__ALL_SAINTS__.snapshot().configEfetiva?.buildCanonico ?? null`));
      chuva.cache = 'quente-mesma-sessao';
      relatorio.cenas['spawn-chuva'] = chuva;
      if (VARIANTES) {
        for (const [nome, troca] of [
          ['spawn-sem-instancing', (u) => u.replace('instancing=1', 'instancing=0')],
          ['spawn-sem-agua-reflexo', (u) => u.replace('water=1', 'water=0')],
        ]) {
          await send('Page.navigate', { url: troca(urlBase) });
          await esperarPronto(evaluate);
          relatorio.variantes[nome] = await medirCena(evaluate, nome,
            `(()=>{window.__ALL_SAINTS__.reset();return{};})()`, null);
        }
      }
    } else {
      relatorio.cenas['spawn-chuva'] = { nome: 'spawn-chuva', problemas: ['attach: variante chuva exige navegação própria, não adulterar a sessão do Ordax'], amostras: [] };
    }
  } catch (e) {
    if (e instanceof ErroInfra) relatorio.infraErro = e.message;
    else relatorio.erroSessao = e.message;
  } finally {
    try { ws?.close(); } catch { /* já fechado */ }
    for (const filho of filhos.reverse()) {
      if (filho.exitCode === null) { try { filho.kill('SIGTERM'); } catch { /* já morreu */ } }
    }
    await dormir(600);
    for (const filho of filhos)
      if (filho.exitCode === null) { try { filho.kill('SIGKILL'); } catch { /* já morreu */ } }
    if (perfilTmp) {
      try { rmSync(perfilTmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
      catch { /* residual não reprova */ }
    }
  }

  relatorio.chunk = medirChunks();
  const cenaMedicao = (c) => {
    if (!c) return undefined;
    if (!c.amostras?.length)
      return { naoMedida: c.problemas?.[0] ?? 'sem amostras' };
    return {
      fpsMediano: c.fpsMediano ?? null, frameMsP95: c.frameMsP95 ?? null,
      cpuMsP95: c.cpuMsP95 ?? null, callsMax: c.callsMax ?? null,
      triangulosMax: c.triangulosMax ?? null, longFramesPct: c.longFramesPct ?? null,
      escalaQualidadeFinal: c.escalaQualidadeFinal ?? null,
      pixelRatioFinal: c.pixelRatioFinal ?? null,
      ...(c.buildCanonico !== undefined ? { buildCanonico: c.buildCanonico } : {}),
    };
  };
  // Foco/contextLost valem durante as cenas, não só no snapshot do boot.
  const cenasMedidas = Object.values(relatorio.cenas).filter((c) => c.amostras?.length);
  const focoDuranteCenas = cenasMedidas.length
    ? { hasFocus: cenasMedidas.every((c) => c.focoSempre),
        visibilityState: cenasMedidas.every((c) => c.focoSempre) ? 'visible' : 'hidden' }
    : { hasFocus: relatorio.ambiente?.foco ?? false, visibilityState: relatorio.ambiente?.visibilityState ?? null };
  const fallbacks = (relatorio.violacoesConfig ?? [])
    .filter((v) => /fallback|fonte/.test(`${v.campo} ${v.motivo}`))
    .map((v) => v.campo);
  const medicao = {
    modo: MODO,
    buildCanonico: relatorio.configEfetiva?.buildCanonico ?? null,
    approved: relatorio.approved,
    contextLost: cenasMedidas.some((c) => c.contextLostAlgum),
    fallback: fallbacks,
    foco: focoDuranteCenas,
    cache: relatorio.cache,
    // Teto de boot é p95: a medição compara o p95, não o p50.
    boot: relatorio.boot?.naoMedido
      ? { naoMedido: relatorio.boot.naoMedido }
      : { duracaoMs: relatorio.boot?.duracaoP95Ms ?? null,
          duracaoP50Ms: relatorio.boot?.duracaoP50Ms ?? null,
          bytesAteJogavel: relatorio.boot?.bytesAteJogavel ?? null },
    chunk: {
      inicialGzipBytes: relatorio.chunk?.inicialGzipBytes ?? null,
      rapierGzipBytes: relatorio.chunk?.rapierGzipBytes ?? null,
    },
    cenas: Object.fromEntries(Object.entries(relatorio.cenas).map(([k, v]) => [k, cenaMedicao(v)])),
  };
  relatorio.medicao = medicao;
  relatorio.veredito = relatorio.infraErro ? null : avaliarOrcamento(medicao);
  const problemasCena = Object.values(relatorio.cenas).flatMap((c) => c.problemas ?? []);
  if (relatorio.veredito && problemasCena.length) {
    relatorio.veredito.falhas.push(...problemasCena.map((p) => `cena inválida: ${p}`));
    relatorio.veredito.ok = false;
  }
  if (relatorio.erroSessao && relatorio.veredito) {
    relatorio.veredito.falhas.push(`sessão: ${relatorio.erroSessao}`);
    relatorio.veredito.ok = false;
  }
  let exitCode = relatorio.infraErro ? 2 : (relatorio.veredito?.ok ? 0 : 1);
  if (NEGATIVO && !relatorio.infraErro) {
    const reprovouComoEsperado = exitCode === 1
      && (relatorio.veredito?.falhas ?? []).some((f) => /buildCanonico/.test(f));
    relatorio.negativo = { variante: NEGATIVO, reprovouComoEsperado, exitCodeBench: exitCode };
    exitCode = reprovouComoEsperado ? 0 : 1;
  }
  relatorio.ok = exitCode === 0;
  relatorio.exitCode = exitCode;
  if (SAIDA) {
    const destino = resolve(process.cwd(), SAIDA);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, `${JSON.stringify(relatorio, null, 2)}\n`);
  }
  console.log(JSON.stringify(relatorio, null, 2));
  return exitCode;
}

main().then((codigo) => { process.exitCode = codigo; })
  .catch((erro) => {
    console.log(JSON.stringify({
      schema: 'boas/perf-bench-v1', ok: false, approved: false, exitCode: 2,
      infraErro: `erro inesperado do bench: ${erro.message}`,
    }, null, 2));
    process.exitCode = 2;
  });
