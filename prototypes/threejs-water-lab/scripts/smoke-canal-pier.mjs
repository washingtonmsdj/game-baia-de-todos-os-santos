// Smoke vivo do som do cais (Bay agente 6): Vite + Chrome CDP headless,
// ?water=1, gesto real via CDP (unlock do AudioContext),
// spawn Rua Chile (silencio declarado) x pier do Cairu (-267,-304,
// margem audivel). Nao edita o repo; mata so os processos que criou.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const lab = 'C:\\Users\\ordax\\Documents\\GitHub\\game-baia-de-todos-os-santos\\prototypes\\threejs-water-lab';
const vitePort = 5246, cdpPort = 9286;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bay6-canal-'));
const result = { tmp, started: new Date().toISOString(), consoleErrors: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const portOpen = port => new Promise(res => {
  const s = net.connect(port, '127.0.0.1');
  s.once('connect', () => { s.destroy(); res(true); });
  s.once('error', () => res(false));
  setTimeout(() => { s.destroy(); res(false); }, 1500);
});
let vite, chrome, ws;
try {
  for (const p of [vitePort, cdpPort]) {
    if (await portOpen(p)) throw new Error(`porta ${p} ocupada`);
  }
  const viteMod = await import(pathToFileURL(path.join(lab, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
  vite = await viteMod.createServer({ root: lab, cacheDir: path.join(tmp, 'vite-cache'), logLevel: 'warn', server: { host: '127.0.0.1', port: vitePort, strictPort: true } });
  await vite.listen();
  result.vite = `http://127.0.0.1:${vitePort}/`;
  const chromeExe = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  ].find(p => fs.existsSync(p));
  if (!chromeExe) throw new Error('chrome.exe nao encontrado');
  chrome = spawn(chromeExe, ['--headless=new', `--remote-debugging-port=${cdpPort}`,
    '--remote-debugging-address=127.0.0.1', `--user-data-dir=${path.join(tmp, 'chrome')}`,
    '--no-first-run', '--disable-gpu-sandbox', '--use-angle=d3d11', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
  result.chromePid = chrome.pid;
  let page;
  for (let i = 0; i < 120 && !page; i++) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      page = pages.find(p => p.type === 'page');
    } catch {}
    if (!page) await sleep(500);
  }
  if (!page) throw new Error('CDP page nao apareceu');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', fail, { once: true }); });
  let nextId = 1; const pending = new Map();
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const h = pending.get(m.id); pending.delete(m.id);
      m.error ? h.reject(new Error(JSON.stringify(m.error))) : h.resolve(m.result);
      return;
    }
    const push = t => { const s = String(t).slice(0, 300); if (!/favicon/i.test(s) && !result.consoleErrors.includes(s)) result.consoleErrors.push(s); };
    if (m.method === 'Runtime.exceptionThrown') push(m.params?.exceptionDetails?.exception?.description ?? m.params?.exceptionDetails?.text ?? 'exception');
    if (m.method === 'Log.entryAdded' && m.params?.entry?.level === 'error') push(m.params.entry.text);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'eval falhou');
    return r.result.value;
  }
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  const target = `http://127.0.0.1:${vitePort}/?water=1`;
  result.target = target;
  const t0 = Date.now();
  await send('Page.navigate', { url: target });
  let ready = false;
  while (Date.now() - t0 < 360000) {
    const s = await Promise.race([evaluate(`(()=>({pronto:window.__ALL_SAINTS__?.version==='urban-slice-v1'&&Boolean(window.__ALL_SAINTS__?.snapshot),version:window.__ALL_SAINTS__?.version??null,keys:Object.keys(window.__ALL_SAINTS__??{}).slice(0,12),title:document.title,loading:(document.body?.innerText??'').slice(0,160)}))()`), sleep(10000).then(() => ({ pronto: false, evalTimeout: true }))]).catch((e) => ({ pronto: false, evalErr: String(e?.message??e).slice(0,160) }));
    if ((Date.now() - t0) % 30000 < 600) console.log('aguardando boot', Date.now() - t0, 'ms', JSON.stringify(s).slice(0,400), 'consoleErrors', result.consoleErrors.slice(0,3));
    if (s.pronto) { ready = true; break; }
    await sleep(500);
  }
  result.bootMs = Date.now() - t0;
  if (!ready) throw new Error('boot nao assentou em 360s');
  const pick = `(()=>{const a=window.__ALL_SAINTS__;const s=a.snapshot();const wr=a.waterRuntime;return{
    player:{position:s.player?.position,grounded:s.player?.grounded,falls:s.player?.falls},
    waterEnabled:s.water?.enabled, boat:s.water?.boat??null, aboard:s.water?.aboard??null,
    channel:s.water?.channel??wr?.channel??null, embark:s.water?.embark??wr?.embark??null,
    boatSpawn:wr?.boatSpawn??null, waterPolygon:wr?.waterPolygon??null,
    channelMesh:wr?.channelMesh?{name:wr.channelMesh.name,visible:wr.channelMesh.visible}:null,
    streaming:{ready:s.streaming?.ready,groundReady:s.streaming?.groundReady,loaded:s.streaming?.loaded,total:s.streaming?.total}}})()`;
  await sleep(1500);
  result.inicial = await evaluate(pick);
  // Embarque: feet simulado na ancora do pier (controller recusa teleporte
  // fisico, sonda anterior), F real via CDP, depois W p/ sair pelo canal.
  await evaluate(`(()=>{const a=window.__ALL_SAINTS__;window.__bay6Desc=Object.getOwnPropertyDescriptor(a.player,'feet')??Object.getOwnPropertyDescriptor(Object.getPrototypeOf(a.player),'feet');Object.defineProperty(a.player,'feet',{configurable:true,get:()=>[-267.43,7.3,-303.8]});return true})()`);
  result.noPier = await evaluate(pick);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 });
  await sleep(800);
  result.aposF = await evaluate(pick);
  const x0 = result.aposF.boat?.x;
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87 });
  await sleep(6000);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87 });
  result.aposSair = await evaluate(pick);
  await evaluate(`(()=>{const a=window.__ALL_SAINTS__;if(window.__bay6Desc)Object.defineProperty(a.player,'feet',window.__bay6Desc);else delete a.player.feet;return a.player.feet})()`);
  const ini=result.inicial, pier=result.noPier, f=result.aposF, out=result.aposSair;
  result.checks = {
    boot: ready,
    spawnAmarracao: ini.boatSpawn?.source==='water-polygon.boat_spawn' && Math.abs(ini.boatSpawn.x+275)<0.01,
    canalOk: ini.channel?.ok===true && ini.channel?.mesh===true && ini.channel?.approved===false,
    canalLigaOceano: ini.channel?.bounds?.minX < -365 && ini.boatSpawn?.x > -365,
    embarkNoPier: pier.embark?.canEmbark===true && pier.embark.distanceM<8,
    aboardAposF: f.aboard===true,
    saiuPeloCanal: typeof x0==='number' && out.boat?.x < x0-3 && out.boat?.z>-318 && out.boat?.z<-290,
    consoleClean: result.consoleErrors.length === 0,
  };
  result.ok = Object.values(result.checks).every(Boolean);
} catch (err) {
  result.ok = false;
  result.error = String(err?.message ?? err).slice(0, 500);
} finally {
  try { ws?.close(); } catch {}
  try { if (chrome?.pid) spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  try { await vite?.close(); } catch {}
  for (let i = 0; i < 20 && (await portOpen(cdpPort)); i++) await sleep(500);
  result.portsAfter = { vite: await portOpen(vitePort), cdp: await portOpen(cdpPort) };
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
