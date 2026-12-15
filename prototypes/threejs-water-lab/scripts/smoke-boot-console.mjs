// Smoke curto de boot/console (lane pente fino runtime).
// Sobe Vite + Chrome headless em portas proprias, abre ?ruas=1&vehicle=1,
// coleta console/excecoes via CDP e grava o resultado em
// artifacts/pente-fino-runtime/smoke-boot-console.json (nao depende de stdout).
// Uso: node scripts/smoke-boot-console.mjs [--porta 5273] [--cdp 9373] [--timeout-ms 180000]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const PORTA = Number(opt('--porta', 5273));
const CDP = Number(opt('--cdp', 9373));
const TIMEOUT = Number(opt('--timeout-ms', 180000));
const CONTEXTO = args.includes('--contexto');
const MANIFESTO_QUEBRADO = args.includes('--manifesto-quebrado');
const DPR = args.includes('--dpr');
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA = join(LAB, 'artifacts', 'pente-fino-runtime', MANIFESTO_QUEBRADO ? 'smoke-manifesto-quebrado.json' : 'smoke-boot-console.json');
const URL_JOGO = `http://127.0.0.1:${PORTA}/?ruas=1&vehicle=1`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), url: URL_JOGO, console: [], excecoes: [], snapshot: null, ok: false, erro: null };
const filhos = [];
function gravar() { mkdirSync(dirname(SAIDA), { recursive: true }); writeFileSync(SAIDA, JSON.stringify(resultado, null, 2)); }
async function esperarHttp(url, ms) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { try { const r = await fetch(url); if (r.ok) return r; } catch {} await dormir(500); }
  throw new Error(`timeout esperando ${url}`);
}
function acharChrome() {
  const candidatos = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
  ];
  return candidatos.find((c) => existsSync(c));
}
async function main() {
  const vite = spawn(process.execPath, [join(LAB, 'node_modules', 'vite', 'bin', 'vite.js'),
    '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'], { cwd: LAB, stdio: 'ignore' });
  filhos.push(vite);
  await esperarHttp(`http://127.0.0.1:${PORTA}/`, 60000);
  const chromeExe = acharChrome();
  if (!chromeExe) throw new Error('chrome.exe nao encontrado');
  const perfil = join(process.env.TEMP ?? LAB, `bay-smoke-boot-${CDP}`);
  const chrome = spawn(chromeExe, ['--headless=new', `--remote-debugging-port=${CDP}`,
    `--user-data-dir=${perfil}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
  filhos.push(chrome);
  const lista = await (await esperarHttp(`http://127.0.0.1:${CDP}/json/list`, 30000)).json();
  const pagina = lista.find((t) => t.type === 'page');
  if (!pagina?.webSocketDebuggerUrl) throw new Error('sem pagina CDP');
  const ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pendentes = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Fetch.requestPaused') {
      resultado.manifestoInterceptado = (resultado.manifestoInterceptado ?? 0) + 1;
      ws.send(JSON.stringify({ id: ++id, method: 'Fetch.fulfillRequest', params: {
        requestId: m.params.requestId, responseCode: 404,
        responseHeaders: [{ name: 'Content-Type', value: 'text/plain' }],
        body: Buffer.from('nao encontrado (smoke manifesto quebrado)').toString('base64') } }));
      return;
    }
    if (m.id && pendentes.has(m.id)) { pendentes.get(m.id)(m); pendentes.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
      resultado.console.push({ tipo: m.params.type, texto: (m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300) });
    }
    if (m.method === 'Runtime.exceptionThrown') {
      resultado.excecoes.push(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text ?? '').slice(0, 300));
    }
    if (m.method === 'Log.entryAdded' && ['error', 'warning'].includes(m.params.entry.level)) {
      resultado.console.push({ tipo: `log-${m.params.entry.level}`, texto: String(m.params.entry.text).slice(0, 300) });
    }
  };
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pendentes.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Page.enable');
  if (MANIFESTO_QUEBRADO) await cdp('Fetch.enable', { patterns: [{ urlPattern: '*runtime.json*', requestStage: 'Request' }] });
  const t0 = Date.now();
  await cdp('Page.navigate', { url: URL_JOGO });
  const expr = `JSON.stringify((()=>{const a=window.__ALL_SAINTS__;const b=window.__ALL_SAINTS_BOOT__;
    const snap=a?.snapshot?.()??null;const boot=b?.snapshot?.()??b??null;
    return {temJogo:!!a,bootStatus:boot?.status??null,bootErro:boot?.erro??null,loadingTexto:document.querySelector('#loading')?.innerText?.slice(0,400)??null,erroRuntime:boot?.erroRuntime??snap?.erroRuntime??null,
      ruasAutorais:snap?.ruasAutorais?{fonte:snap.ruasAutorais.fonte,fallback:snap.ruasAutorais.fallback,setores:snap.ruasAutorais.setores,loaded:snap.ruasAutorais.loaded,erro:snap.ruasAutorais.erro}:null,grounded:snap?.player?.grounded??a?.player?.grounded??null,
      falls:snap?.player?.falls??a?.player?.falls??null,contextLost:snap?.contextLost??null,render:snap?.render?{width:snap.render.width,height:snap.render.height,fps:snap.render.fps,pixelRatio:snap.render.pixelRatio,pixelRatioAtual:snap.render.pixelRatioAtual,dpr:window.devicePixelRatio}:null};})())`;
  while (Date.now() - t0 < TIMEOUT) {
    await dormir(2000);
    const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true });
    const valor = r.result?.result?.value;
    if (valor) {
      resultado.snapshot = JSON.parse(valor);
      gravar(); // evidencia incremental se o job morrer
      if (MANIFESTO_QUEBRADO && resultado.snapshot.bootStatus === 'erro') break;
      if (resultado.snapshot.temJogo && resultado.snapshot.bootStatus !== 'carregando' && resultado.snapshot.grounded === true) break;
    }
  }
  resultado.bootMs = Date.now() - t0;
  if (CONTEXTO && resultado.snapshot?.temJogo) {
    const avaliar = async (expression) => {
      const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
      return r.result?.result?.value;
    };
    const lerSnap = async () => JSON.parse(await avaliar(expr));
    const consoleAntes = resultado.console.length;
    const temExt = await avaliar(`(()=>{const gl=window.__ALL_SAINTS__.renderer.getContext();const ext=gl.getExtension('WEBGL_lose_context');window.__loseExt=ext;if(ext)ext.loseContext();return Boolean(ext);})()`);
    await dormir(1500);
    const perdido = await lerSnap();
    await avaliar(`window.__loseExt?.restoreContext();true`);
    let restaurado = null;
    for (let i = 0; i < 20; i++) { await dormir(1000); restaurado = await lerSnap(); if (restaurado.contextLost === false && restaurado.bootStatus === 'pronto') break; }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 900, height: 600, deviceScaleFactor: 1, mobile: false });
    await dormir(1500);
    const redimensionado = await lerSnap();
    await cdp('Emulation.clearDeviceMetricsOverride');
    resultado.contexto = { temExt, perdido: { contextLost: perdido.contextLost, bootStatus: perdido.bootStatus },
      restaurado: { contextLost: restaurado?.contextLost, bootStatus: restaurado?.bootStatus, grounded: restaurado?.grounded },
      resize: redimensionado.render, consoleNovos: resultado.console.slice(consoleAntes) };
    resultado.snapshot = restaurado;
  }
  if (DPR && resultado.snapshot?.temJogo) {
    const avaliar = async (expression) => {
      const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
      return r.result?.result?.value;
    };
    const lerSnap = async () => JSON.parse(await avaliar(expr));
    const consoleAntes = resultado.console.length;
    const antes = resultado.snapshot.render;
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 2, mobile: false });
    await dormir(2000);
    const alto = (await lerSnap()).render;
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await dormir(2000);
    const baixo = (await lerSnap()).render;
    await cdp('Emulation.clearDeviceMetricsOverride');
    resultado.dpr = { antes, alto, baixo, consoleNovos: resultado.console.slice(consoleAntes) };
    resultado.snapshot = await lerSnap();
  }
  const s = resultado.snapshot ?? {};
  resultado.ok = MANIFESTO_QUEBRADO
    ? Boolean(s.bootStatus === 'erro' && s.bootErro && (resultado.manifestoInterceptado ?? 0) >= 1 && !s.temJogo)
    : Boolean(s.temJogo && s.ruasAutorais?.fonte === 'rede' && !s.erroRuntime
    && s.grounded === true && resultado.excecoes.length === 0
    && (CONTEXTO
      ? resultado.contexto?.perdido?.contextLost === true && resultado.contexto?.restaurado?.contextLost === false
        && resultado.contexto?.restaurado?.bootStatus === 'pronto' && resultado.contexto?.resize?.width === 900
      : resultado.console.length === 0
        && (!DPR || (resultado.dpr?.alto?.dpr === 2 && resultado.dpr?.baixo?.dpr === 1
          && resultado.dpr.alto.pixelRatio > resultado.dpr.baixo.pixelRatio
          && resultado.dpr.alto.pixelRatioAtual?.modo === resultado.dpr.baixo.pixelRatioAtual?.modo
          && resultado.dpr.consoleNovos.length === 0))));
  try { ws.close(); } catch {}
}
try { await main(); } catch (e) { resultado.erro = String(e?.message ?? e); }
// Grava ANTES de matar filhos: taskkill da arvore do Chrome ja pendurou o
// smoke apos boot pronto (rodada 4), e o resultado final nao pode depender
// da limpeza. spawnSync com timeout pelo mesmo motivo.
gravar();
for (const f of filhos) {
  try {
    if (process.platform === 'win32' && f.pid) {
      const { spawnSync } = await import('node:child_process');
      spawnSync('taskkill', ['/PID', String(f.pid), '/T', '/F'], { stdio: 'ignore', timeout: 15000 });
    } else f.kill();
  } catch {}
}
console.log(JSON.stringify({ ok: resultado.ok, erro: resultado.erro, bootMs: resultado.bootMs ?? null,
  console: resultado.console.length, excecoes: resultado.excecoes.length, snapshot: resultado.snapshot, contexto: resultado.contexto ?? null, dpr: resultado.dpr ?? null, saida: SAIDA }));
process.exit(resultado.ok ? 0 : 1);
