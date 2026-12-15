// Smoke HUD/vida visual (agente 3): boot ?ruas=1&vehicle=1 em porta propria,
// mede draw calls/triangulos (mediana de 3 amostras), snapshot visualLife/
// minimapa/bussola, rotulos do DOM e screenshot comparavel 1280x720.
// Uso: node scripts/smoke-hud-vida-visual.mjs --rotulo antes [--extra &luzvida=0]
// Portas proprias 5294/9394 (5293/9393 colidia com smoke-camera-r13; pente fino r10).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const PORTA = Number(opt('--porta', 5294)), CDP = Number(opt('--cdp', 9394));
const ROTULO = opt('--rotulo', 'smoke'), EXTRA = opt('--extra', '');
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(LAB, 'artifacts', 'hud-agente3-rodada2');
const URL_JOGO = `http://127.0.0.1:${PORTA}/?ruas=1&vehicle=1&traffic=1&water=1&npc=calcada${EXTRA}`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), rotulo: ROTULO, url: URL_JOGO, console: [], excecoes: [], ok: false, erro: null };
const filhos = [];
async function esperarHttp(url, ms) { const fim = Date.now() + ms;
  while (Date.now() < fim) { try { const r = await fetch(url); if (r.ok) return r; } catch {} await dormir(500); }
  throw new Error(`timeout esperando ${url}`); }
function acharChrome() { return ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe')].find((c) => existsSync(c)); }
async function main() {
  const vite = spawn(process.execPath, [join(LAB, 'node_modules', 'vite', 'bin', 'vite.js'),
    '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'], { cwd: LAB, stdio: 'ignore' });
  filhos.push(vite); await esperarHttp(`http://127.0.0.1:${PORTA}/`, 60000);
  const chrome = spawn(acharChrome(), ['--headless=new', `--remote-debugging-port=${CDP}`,
    `--user-data-dir=${join(process.env.TEMP ?? LAB, `bay-hud3-${CDP}`)}`, '--no-first-run',
    '--disable-gpu', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
  filhos.push(chrome);
  const lista = await (await esperarHttp(`http://127.0.0.1:${CDP}/json/list`, 30000)).json();
  const pagina = lista.find((t) => t.type === 'page');
  const ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pendentes = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data);
    if (m.id && pendentes.has(m.id)) { pendentes.get(m.id)(m); pendentes.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      resultado.console.push((m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
    if (m.method === 'Runtime.exceptionThrown')
      resultado.excecoes.push(String(m.params.exceptionDetails?.exception?.description ?? '').slice(0, 300)); };
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pendentes.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  const t0 = Date.now(); await cdp('Page.navigate', { url: URL_JOGO });
  const expr = `JSON.stringify((()=>{const a=window.__ALL_SAINTS__;const s=a?.snapshot?.()??null;
    return {temJogo:!!a,grounded:s?.player?.grounded??null,falls:s?.player?.falls??null,
      fonte:s?.ruasAutorais?.fonte??null,fallback:s?.ruasAutorais?.fallback??null,
      visualLife:s?.visualLife??null,render:s?.render?{calls:s.render.calls??s.render.drawCalls??null,
      triangles:s.render.triangles??null,pixelRatio:s.render.pixelRatio,fps:s.render.fps}:null,
      cameraMode:s?.cameraMode?.mode??s?.cameraMode??null,
      minimapa:s?.minimapa?{fonte:s.minimapa.fonte,escopo:s.minimapa.escopo??null,linhas:s.minimapa.linhas,
        pontosRede:s.minimapa.pontosRede??null,bounds:s.minimapa.bounds}:null,
      bussola:s?.bussola?{escopo:s.bussola.escopo??null,maisProximo:s.bussola.maisProximo}:null,
      tituloMinimapa:document.querySelector('.minimapa-titulo')?.textContent?.trim()??null,
      ariaMinimapa:document.querySelector('#minimapa-corredor')?.getAttribute('aria-label')??null,
      rotuloBussola:document.querySelector('[data-bussola-rotulo]')?.textContent?.trim()??null};})())`;
  let snap = null;
  while (Date.now() - t0 < 240000) { await dormir(2000);
    const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true });
    const v = r.result?.result?.value; if (v) { snap = JSON.parse(v);
      if (snap.temJogo && snap.grounded === true && snap.visualLife?.enabled) break; } }
  resultado.bootMs = Date.now() - t0; resultado.snapshot = snap;
  await dormir(4000); // streaming assenta p/ medida comparavel
  const amostras = [];
  for (let i = 0; i < 3; i++) { await dormir(1000);
    const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true });
    const v = r.result?.result?.value; if (v) amostras.push(JSON.parse(v)); }
  const med = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  resultado.amostras = amostras.map((a) => a.render);
  resultado.renderMediana = { calls: med(amostras.map((a) => a.render?.calls)),
    triangles: med(amostras.map((a) => a.render?.triangles)) };
  if (amostras.length) resultado.snapshot = amostras[amostras.length - 1];
  mkdirSync(DIR, { recursive: true });
  const shot = await cdp('Page.captureScreenshot', { format: 'png' });
  if (shot.result?.data) writeFileSync(join(DIR, `${ROTULO}.png`), Buffer.from(shot.result.data, 'base64'));
  resultado.screenshot = `artifacts/hud-agente3-rodada2/${ROTULO}.png`;
  const s = resultado.snapshot ?? {};
  resultado.ok = Boolean(s.temJogo && s.fonte === 'rede' && s.grounded === true
    && resultado.console.length === 0 && resultado.excecoes.length === 0);
  ws.close();
}
try { await main(); } catch (e) { resultado.erro = String(e?.message ?? e); }
for (const f of filhos) { try { if (f.pid) spawnSync('taskkill', ['/PID', String(f.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} }
mkdirSync(DIR, { recursive: true });
writeFileSync(join(DIR, `${ROTULO}.json`), JSON.stringify(resultado, null, 2));
console.log(JSON.stringify({ ok: resultado.ok, erro: resultado.erro, bootMs: resultado.bootMs,
  renderMediana: resultado.renderMediana, visualLife: resultado.snapshot?.visualLife,
  minimapa: resultado.snapshot?.minimapa, titulo: resultado.snapshot?.tituloMinimapa,
  console: resultado.console, excecoes: resultado.excecoes }));
process.exit(resultado.ok ? 0 : 1);
