// Passe visual da água rodada 7 (agente 6).
// Portas PRÓPRIAS (não toca a 5230). Boot tudo ligado no top-down
// (re-medição draw calls pós-corte do reflexo, lane 5 r4: 589),
// depois tecla C -> 3ª pessoa, teleporta píer e canal, espera o
// streaming assentar (loaded estável) e fotografa rasante com
// reflexo ligado p/ julgar banda/espuma/paleta/reflexo da cidade.
// Uso: node scripts/passe-visual-agua-r7.mjs [--porta 5276] [--cdp 9376]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const PORTA = Number(opt('--porta', 5276));
const CDP = Number(opt('--cdp', 9376));
const TIMEOUT = Number(opt('--timeout-ms', 300000));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA_DIR = join(LAB, 'artifacts', 'agua-passe-visual-r7');
const URL_JOGO = `http://127.0.0.1:${PORTA}/?ruas=1&traffic=1&npc=calcada&vehicle=1&water=1&autostart=1&camera=td`;
const PONTOS = [
  { nome: 'pier-tp', x: -267, y: 8.1, z: -304 },
  { nome: 'canal-tp', x: -310, y: 2.0, z: -304 },
];
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), url: URL_JOGO, console: [], excecoes: [], fotos: [], topDown: null, ok: false, erro: null };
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
const mediana = (v) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? null; };
async function main() {
  const vite = spawn(process.execPath, [join(LAB, 'node_modules', 'vite', 'bin', 'vite.js'),
    '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'], { cwd: LAB, stdio: 'ignore' });
  filhos.push(vite);
  await esperarHttp(`http://127.0.0.1:${PORTA}/`, 90000);
  const chromeExe = acharChrome();
  if (!chromeExe) throw new Error('chrome.exe nao encontrado');
  const perfil = join(process.env.TEMP ?? LAB, `bay-agua-visual-r7-${CDP}-${Date.now()}`); // perfil novo: localStorage nao herda modo de camera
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
  const avaliar = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, returnByValue: true });
    return r.result?.result?.value;
  };
  const exprEstado = `JSON.stringify((()=>{const a=window.__ALL_SAINTS__;const snap=a?.snapshot?.()??null;
    return {temJogo:!!a,bootStatus:snap?.boot?.status??null,fonte:snap?.ruasAutorais?.fonte??null,
      grounded:snap?.player?.grounded??null,falls:snap?.player?.falls??null,posicao:snap?.player?.position??null,
      waterEnabled:snap?.water?.enabled??null,reflexo:snap?.water?.reflection??null,
      espuma:snap?.water?.foam??null,causticas:snap?.water?.caustics??null,
      shore:a?.waterRuntime?.shore??null,cameraMode:snap?.cameraMode??null,
      render:snap?.render??null,streaming:snap?.streaming??null,
      cameraPos:a?.camera?{x:a.camera.position.x,y:a.camera.position.y,z:a.camera.position.z}:null};})())`;
  const estado = async () => JSON.parse(await avaliar(exprEstado));
  const esperarStreaming = async (maxMs) => {
    const fim = Date.now() + maxMs; let ultimo = -1; let estavel = 0; let e = null;
    while (Date.now() < fim) {
      await dormir(3000); e = await estado();
      const loaded = e.streaming?.loaded ?? null;
      if (loaded !== null && loaded === ultimo) { estavel += 1; if (estavel >= 2) break; }
      else estavel = 0;
      ultimo = loaded;
    }
    return e;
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
  resultado.boot = boot; resultado.bootMs = Date.now() - t0;
  if (!boot?.temJogo || boot.bootStatus !== 'pronto') throw new Error(`boot nao fechou: ${JSON.stringify(boot)}`);
  // Top-down tudo ligado: streaming assentado + amostras de draw calls.
  await esperarStreaming(120000);
  const amostras = [];
  for (let i = 0; i < 3; i += 1) { await dormir(2000); const e = await estado(); amostras.push(e); }
  resultado.topDown = {
    callsAmostras: amostras.map((e) => e.render?.calls ?? null),
    callsMediana: mediana(amostras.map((e) => e.render?.calls).filter((v) => typeof v === 'number')),
    triangulosMediana: mediana(amostras.map((e) => e.render?.triangles).filter((v) => typeof v === 'number')),
    fps: amostras.at(-1)?.render?.fps ?? null,
    reflexo: amostras.at(-1)?.reflexo ?? null,
    cameraMode: amostras.at(-1)?.cameraMode ?? null,
    streaming: amostras.at(-1)?.streaming ?? null,
  };
  gravar();
  // C: top-down -> terceira pessoa (rasante, reflexo ligado).
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67 });
  await dormir(3000);
  for (const ponto of PONTOS) {
    // Controller recusa teleporte fisico (provado R7 v1: feet ficou no
    // spawn); injeta player.feet simulado no ponto (mesmo metodo do
    // smoke do som do cais) p/ camera/avatar/streaming irem ao pier.
    await avaliar(`(()=>{const a=window.__ALL_SAINTS__;
      if(!window.__bay6Desc)window.__bay6Desc=Object.getOwnPropertyDescriptor(a.player,'feet')??Object.getOwnPropertyDescriptor(Object.getPrototypeOf(a.player),'feet')??null;
      Object.defineProperty(a.player,'feet',{configurable:true,get:()=>[${ponto.x},${ponto.y},${ponto.z}]});return a.player.feet;})()`);
    const e = await esperarStreaming(120000);
    await dormir(4000);
    const foto = await cdp('Page.captureScreenshot', { format: 'png' });
    const caminho = join(SAIDA_DIR, `${ponto.nome}.png`);
    mkdirSync(SAIDA_DIR, { recursive: true });
    writeFileSync(caminho, Buffer.from(foto.result.data, 'base64'));
    const estadoFinal = await estado();
    resultado.fotos.push({ nome: ponto.nome, caminho, bytes: statSync(caminho).size, estado: estadoFinal, streamingAntesFoto: e?.streaming ?? null });
    gravar();
  }
  const pier = resultado.fotos[0]?.estado;
  resultado.ok = Boolean(boot.fonte === 'rede' && boot.waterEnabled === true
    && resultado.topDown.reflexo?.viewFactor === 0
    && typeof resultado.topDown.callsMediana === 'number'
    && resultado.fotos.length === PONTOS.length
    && resultado.fotos.every((f) => f.bytes > 10000)
    && pier?.cameraMode?.mode === 'terceira-pessoa'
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
  console: resultado.console.length, excecoes: resultado.excecoes.length,
  topDown: resultado.topDown,
  fotos: resultado.fotos.map((f) => ({ nome: f.nome, bytes: f.bytes, cameraMode: f.estado?.cameraMode ?? null,
    reflexo: f.estado?.reflexo ?? null, espuma: f.estado?.espuma ?? null, shore: f.estado?.shore ?? null,
    streaming: f.estado?.streaming ?? null, cameraPos: f.estado?.cameraPos ?? null, posicao: f.estado?.posicao ?? null })) }));
process.exit(resultado.ok ? 0 : 1);
