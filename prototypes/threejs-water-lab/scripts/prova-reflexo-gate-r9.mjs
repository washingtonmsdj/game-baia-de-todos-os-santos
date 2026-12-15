// Prova do gate do reflexo por tempo (agente 6, rodada 9).
// Portas PROPRIAS (nao toca a 5230). Boot tudo-ligado, mede em
// top-down (reflexo pulado), 3a pessoa tecla C real (reflexo ligado,
// gate 15 Hz) e volta ao top-down: renders do passe por segundo e
// por frame exibido (rAF), draw calls amostrados por frame.
// Antes (lane 5 r8): paridade por substep = ~7,3 renders/frame no
// headless, media real 3a pessoa = pico = 911 calls.
// Uso: node scripts/prova-reflexo-gate-r9.mjs [--porta 5279] [--cdp 9379]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const PORTA = Number(opt('--porta', 5279));
const CDP = Number(opt('--cdp', 9379));
const TIMEOUT = Number(opt('--timeout-ms', 300000));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA_DIR = join(LAB, 'artifacts', 'agua-reflexo-gate-r9');
const URL_JOGO = `http://127.0.0.1:${PORTA}/?ruas=1&traffic=1&npc=calcada&vehicle=1&water=1&autostart=1&camera=td`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), url: URL_JOGO, console: [], excecoes: [], fases: {}, ok: false, erro: null };
const filhos = [];
function gravar() { mkdirSync(SAIDA_DIR, { recursive: true }); writeFileSync(join(SAIDA_DIR, 'resultado.json'), JSON.stringify(resultado, null, 2)); }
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
  await esperarHttp(`http://127.0.0.1:${PORTA}/`, 90000);
  const chromeExe = acharChrome();
  if (!chromeExe) throw new Error('chrome.exe nao encontrado');
  const perfil = join(process.env.TEMP ?? LAB, `bay-agua-gate-r9-${CDP}-${Date.now()}`);
  const chrome = spawn(chromeExe, ['--headless=new', `--remote-debugging-port=${CDP}`,
    `--user-data-dir=${perfil}`, '--no-first-run', '--disable-gpu',
    '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
  filhos.push(chrome);
  const lista = await (await esperarHttp(`http://127.0.0.1:${CDP}/json/list`, 30000)).json();
  const pagina = lista.find((t) => t.type === 'page');
  if (!pagina?.webSocketDebuggerUrl) throw new Error('sem pagina CDP');
  const ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pendentes = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pendentes.has(m.id)) { pendentes.get(m.id)(m); pendentes.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
      resultado.console.push({ tipo: m.params.type, texto: (m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300) });
    }
    if (m.method === 'Runtime.exceptionThrown') {
      resultado.excecoes.push(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text ?? '').slice(0, 300));
    }
  };
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pendentes.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const avaliar = async (expression, awaitPromise = false) => {
    const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    return r.result?.result?.value;
  };
  const exprEstado = `JSON.stringify((()=>{const a=window.__ALL_SAINTS__;const snap=a?.snapshot?.()??null;
    return {temJogo:!!a,bootStatus:snap?.boot?.status??null,fonte:snap?.ruasAutorais?.fonte??null,
      grounded:snap?.player?.grounded??null,falls:snap?.player?.falls??null,
      waterEnabled:snap?.water?.enabled??null,reflexo:snap?.water?.reflection??null,
      cameraMode:snap?.cameraMode?.mode??null};})())`;
  const estado = async () => JSON.parse(await avaliar(exprEstado));
  const medir = async (ms) => JSON.parse(await avaliar(`new Promise((resolve)=>{
    const a=window.__ALL_SAINTS__;
    const r0=a.waterRuntime.reflection;
    const calls=[];let frames=0;const t0=performance.now();
    const passo=()=>{frames++;calls.push(a.renderer.info.render.calls);
      if(performance.now()-t0<${ms})requestAnimationFrame(passo);
      else{const r1=a.waterRuntime.reflection;const el=performance.now()-t0;
        const ord=[...calls].sort((x,y)=>x-y);
        resolve(JSON.stringify({frames,elapsedMs:Math.round(el),
          fps:+(frames/(el/1000)).toFixed(2),
          rendersDelta:r1.renders-r0.renders,
          rendersPorSegundo:+(((r1.renders-r0.renders)/(el/1000))).toFixed(2),
          rendersPorFrame:+(((r1.renders-r0.renders)/frames)).toFixed(3),
          skippedGateDelta:(r1.skippedGate??0)-(r0.skippedGate??0),
          skippedTopDownDelta:r1.skippedTopDown-r0.skippedTopDown,
          callsMediana:ord[Math.floor(ord.length/2)]??null,
          callsMax:ord[ord.length-1]??null,
          callsMedia:Math.round(calls.reduce((s,c)=>s+c,0)/Math.max(calls.length,1)),
          reflexo:r1}));}};
    requestAnimationFrame(passo);})`, true));
  const teclaC = async () => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67 });
    await dormir(3000);
  };
  await cdp('Runtime.enable'); await cdp('Page.enable');
  const t0 = Date.now();
  await cdp('Page.navigate', { url: URL_JOGO });
  let boot = null;
  while (Date.now() - t0 < TIMEOUT) {
    await dormir(2000);
    const valor = await avaliar(exprEstado);
    if (valor) { boot = JSON.parse(valor); if (boot.temJogo && boot.bootStatus === 'pronto' && boot.grounded === true) break; }
  }
  resultado.bootMs = Date.now() - t0;
  resultado.boot = boot;
  if (!boot?.temJogo || boot.bootStatus !== 'pronto') throw new Error(`boot nao fechou: ${JSON.stringify(boot)}`);
  resultado.fases.topDown = { estado: await estado(), medida: await medir(6000) };
  gravar();
  await teclaC(); // top-down -> terceira pessoa
  resultado.fases.terceira = { estado: await estado(), medida: await medir(12000) };
  const foto = await cdp('Page.captureScreenshot', { format: 'png' });
  mkdirSync(SAIDA_DIR, { recursive: true });
  const caminhoFoto = join(SAIDA_DIR, 'terceira-pessoa.png');
  writeFileSync(caminhoFoto, Buffer.from(foto.result.data, 'base64'));
  resultado.foto = { caminho: caminhoFoto, bytes: statSync(caminhoFoto).size };
  gravar();
  await teclaC(); await teclaC(); // terceira -> primeira -> top-down
  resultado.fases.voltaTopDown = { estado: await estado(), medida: await medir(6000) };
  const td = resultado.fases.topDown.medida;
  const tp = resultado.fases.terceira.medida;
  const volta = resultado.fases.voltaTopDown.medida;
  resultado.ok = Boolean(boot.fonte === 'rede' && boot.waterEnabled === true
    && td.rendersDelta === 0 && volta.rendersDelta === 0
    && tp.rendersPorSegundo <= 16.5 && tp.rendersDelta > 0
    && tp.reflexo.updateHz === 15 && tp.skippedGateDelta > 0
    && resultado.foto.bytes > 10000
    && resultado.console.every((c) => c.texto.includes('fallback declarado') || c.texto.includes('Pointer Lock'))
    && resultado.excecoes.length === 0);
  try { ws.close(); } catch {}
}
try { await main(); } catch (e) { resultado.erro = String(e?.message ?? e); }
gravar();
for (const f of filhos) {
  try {
    if (process.platform === 'win32' && f.pid) spawnSync('taskkill', ['/PID', String(f.pid), '/T', '/F'], { stdio: 'ignore', timeout: 15000 });
    else f.kill();
  } catch {}
}
console.log(JSON.stringify({ ok: resultado.ok, erro: resultado.erro, bootMs: resultado.bootMs ?? null,
  console: resultado.console, excecoes: resultado.excecoes, foto: resultado.foto ?? null,
  fases: Object.fromEntries(Object.entries(resultado.fases).map(([k, f]) => [k,
    { cameraMode: f.estado.cameraMode, medida: f.medida }])) }));
process.exit(resultado.ok ? 0 : 1);
