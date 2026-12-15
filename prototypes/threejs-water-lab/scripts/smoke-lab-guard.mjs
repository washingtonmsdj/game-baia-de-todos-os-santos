// Smoke curto do guard dos labs (lane pente fino runtime, rodada 7).
// Sobe Vite + Chrome headless em portas proprias, abre um lab com
// top-level await quebrando os fetches de .json/.glb via CDP e confere
// que o guard inline escreve "Erro no laboratorio: ..." no HUD/log em
// vez de deixar a pagina muda. Grava artifacts/pente-fino-runtime/
// smoke-lab-guard.json (nao depende de stdout).
// Uso: node scripts/smoke-lab-guard.mjs [--porta 5291] [--cdp 9391]
//      [--lab authored-network-lab.html] [--timeout-ms 90000]
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const PORTA = Number(opt('--porta', 5291));
const CDP = Number(opt('--cdp', 9391));
const LAB_HTML = opt('--lab', 'authored-network-lab.html');
const TIMEOUT = Number(opt('--timeout-ms', 90000));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA = join(LAB, 'artifacts', 'pente-fino-runtime', 'smoke-lab-guard.json');
const URL_LAB = `http://127.0.0.1:${PORTA}/${LAB_HTML}`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), url: URL_LAB, console: [], excecoes: [], interceptados: 0, hud: null, titulo: null, ok: false, erro: null };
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
  const perfil = join(process.env.TEMP ?? LAB, `bay-smoke-lab-guard-${CDP}`);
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
      resultado.interceptados++;
      ws.send(JSON.stringify({ id: ++id, method: 'Fetch.fulfillRequest', params: {
        requestId: m.params.requestId, responseCode: 404,
        responseHeaders: [{ name: 'Content-Type', value: 'text/plain' }],
        body: Buffer.from('nao encontrado (smoke lab guard)').toString('base64') } }));
      return;
    }
    if (m.id && pendentes.has(m.id)) { pendentes.get(m.id)(m); pendentes.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      resultado.console.push((m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      resultado.excecoes.push(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text ?? '').slice(0, 300));
    }
  };
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pendentes.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Fetch.enable', { patterns: [
    { urlPattern: '*.json*', requestStage: 'Request' },
    { urlPattern: '*.glb*', requestStage: 'Request' },
  ] });
  const t0 = Date.now();
  await cdp('Page.navigate', { url: URL_LAB });
  const expr = `JSON.stringify({titulo:document.title,hud:(document.querySelector('#hud')?.innerText??document.querySelector('#log')?.innerText??document.body?.innerText??'').slice(0,500)})`;
  while (Date.now() - t0 < TIMEOUT) {
    await dormir(1500);
    const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true });
    const valor = r.result?.result?.value;
    if (valor) {
      const lido = JSON.parse(valor);
      resultado.titulo = lido.titulo; resultado.hud = lido.hud;
      gravar();
      if (/Erro no laborat/i.test(lido.hud) || /Erro no laborat/i.test(lido.titulo)) break;
    }
  }
  resultado.ms = Date.now() - t0;
  resultado.ok = resultado.interceptados > 0 &&
    (/Erro no laborat/i.test(resultado.hud ?? '') || /Erro no laborat/i.test(resultado.titulo ?? ''));
  gravar();
  console.log(JSON.stringify(resultado, null, 2));
  ws.close();
}
main().catch((e) => { resultado.erro = String(e?.stack ?? e).slice(0, 500); gravar(); console.error(resultado.erro); })
  .finally(() => {
    for (const f of filhos) {
      try { execFileSync('taskkill', ['/PID', String(f.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); }
      catch { try { f.kill(); } catch {} }
    }
    process.exit(resultado.ok ? 0 : 1);
  });
