// Prova T0 livre vs saturado (lane 7, rodada 11).
// Mesma sessao (mesmo Vite em porta propria + mesmo Chrome): amostras
// sequenciais de 1 aba (livre), rajada de N abas navegando ao mesmo
// tempo (saturacao concorrente DECLARADA, induzida pela propria prova)
// e recuperacao sequencial. Cada amostra separa entrega do HTML
// (responseStart) de parse/menu (T0 - responseStart) e do delta
// visivel -> pre-interativo. Nao espera o boot do mundo: mede o menu.
// Uso: node scripts/prova-t0-livre-saturado.mjs [--porta 5308]
//      [--cdp 9408] [--abas 8] [--timeout-ms 300000]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const PORTA = Number(opt('--porta', 5308));
const CDP = Number(opt('--cdp', 9408));
const ABAS = Number(opt('--abas', 8));
const TIMEOUT = Number(opt('--timeout-ms', 300000));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(LAB, 'artifacts', 'tela-inicio');
const SAIDA = join(DIR, 'prova-t0-livre-saturado.json');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = {
  quando: new Date().toISOString(), porta: PORTA, cdp: CDP, abasRajada: ABAS,
  amostras: [], console: [], excecoes: [], ok: false, fechouLivreSaturado: false, erro: null,
};
const filhos = [];
function gravar() { mkdirSync(DIR, { recursive: true }); writeFileSync(SAIDA, JSON.stringify(resultado, null, 2)); }
async function esperarHttp(url, ms) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { try { const r = await fetch(url); if (r.ok) return r; } catch {} await dormir(500); }
  throw new Error(`timeout esperando ${url}`);
}
function acharChrome() {
  return [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
  ].find((c) => existsSync(c));
}
// Regime pela entrega do HTML: responseStart alto = servidor/fila
// saturados; o menu em si e o resto (T0 - responseStart).
export function regimeDe(responseStart) {
  if (!Number.isFinite(responseStart)) return 'sem-dado';
  if (responseStart >= 1000) return 'saturado';
  if (responseStart >= 300) return 'carregado';
  return 'livre';
}
export function decompor(amostra) {
  const entregaMs = amostra?.nav?.responseStart ?? null;
  const t0Ms = amostra?.menuT0 ?? null;
  const parseMenuMs = (Number.isFinite(entregaMs) && Number.isFinite(t0Ms))
    ? Math.max(0, Math.round(t0Ms - entregaMs)) : null;
  return {
    regime: regimeDe(entregaMs),
    entregaMs,
    parseMenuMs,
    // Fracao do T0 que e entrega do HTML (nao o menu).
    entregaFracT0: (Number.isFinite(entregaMs) && Number.isFinite(t0Ms) && t0Ms > 0)
      ? Math.round((entregaMs / t0Ms) * 1000) / 1000 : null,
    deltaPreInterativoMs: (Number.isFinite(amostra?.preEmMs) && Number.isFinite(t0Ms))
      ? Math.max(0, Math.round(amostra.preEmMs - t0Ms)) : null,
  };
}

const EXPR = `JSON.stringify((()=>{const m=document.querySelector('#tela-inicio');
  const n=performance.getEntriesByType('navigation')[0];
  return {menuVisivel:!!m&&!m.hidden&&getComputedStyle(m).display!=='none',
    menuT0:window.__ALL_SAINTS_MENU_T0__??null,
    preEmMs:window.__ALL_SAINTS_MENU_PRE__?.emMs??null,
    nav:n?{responseStart:Math.round(n.responseStart),responseEnd:Math.round(n.responseEnd),
      domInteractive:Math.round(n.domInteractive),transferSize:n.transferSize}:null,
    preloads:document.querySelectorAll('link[rel="modulepreload"][fetchpriority="low"]').length,
    interativoEmMs:window.__ALL_SAINTS_MENU__?.snapshot?.()?.menuInterativoEmMs??null};})())`;

async function abrirPagina() {
  const r = await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: 'PUT' });
  const alvo = await r.json();
  const ws = new WebSocket(alvo.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pendentes = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pendentes.has(m.id)) { pendentes.get(m.id)(m); pendentes.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      resultado.console.push(String((m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')).slice(0, 300));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      resultado.excecoes.push(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text ?? '').slice(0, 300));
    }
  };
  const cdp = (method, params = {}) => new Promise((res) => { const i = ++id; pendentes.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const avaliar = async () => {
    const r2 = await cdp('Runtime.evaluate', { expression: EXPR, returnByValue: true });
    if (r2.result?.exceptionDetails) return null;
    try { return JSON.parse(r2.result?.result?.value); } catch { return null; }
  };
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  return { alvo, ws, cdp, avaliar };
}

async function amostrar(pagina, fase, indice, prazoMs) {
  const t0 = Date.now();
  await pagina.cdp('Page.navigate', { url: `http://127.0.0.1:${PORTA}/?ruas=1&vehicle=1&water=1&menu=1` });
  let amostra = null;
  while (Date.now() - t0 < prazoMs) {
    await dormir(250);
    const v = await pagina.avaliar();
    if (v?.menuVisivel && Number.isFinite(v.menuT0) && Number.isFinite(v.nav?.responseStart)) { amostra = v; break; }
  }
  const registro = {
    fase, indice, paredeMs: Date.now() - t0,
    menuVisivel: amostra?.menuVisivel ?? false,
    menuT0: amostra?.menuT0 ?? null, preEmMs: amostra?.preEmMs ?? null,
    nav: amostra?.nav ?? null, preloads: amostra?.preloads ?? null,
    interativoEmMs: amostra?.interativoEmMs ?? null,
  };
  Object.assign(registro, decompor(registro));
  resultado.amostras.push(registro); gravar();
  return registro;
}

const mediana = (xs) => {
  const s = [...xs].filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

async function main() {
  const inicio = Date.now();
  const vite = spawn(process.execPath, [join(LAB, 'node_modules', 'vite', 'bin', 'vite.js'),
    '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'], { cwd: LAB, stdio: 'ignore' });
  filhos.push(vite);
  await esperarHttp(`http://127.0.0.1:${PORTA}/`, 60000);
  const chromeExe = acharChrome();
  if (!chromeExe) throw new Error('chrome.exe nao encontrado');
  const perfil = join(process.env.TEMP ?? LAB, `bay-prova-t0-${CDP}`);
  const chrome = spawn(chromeExe, ['--headless=new', `--remote-debugging-port=${CDP}`,
    `--user-data-dir=${perfil}`, '--no-first-run', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
  filhos.push(chrome);
  await esperarHttp(`http://127.0.0.1:${CDP}/json/list`, 30000);

  // Fase livre: 3 navegacoes sequenciais, 1 aba.
  const principal = await abrirPagina();
  for (let i = 0; i < 3; i++) await amostrar(principal, 'livre', i, 90000);

  // Fase saturado: rajada concorrente declarada (N abas ao mesmo tempo,
  // incluindo a principal). E a carga que os smokes das outras lanes
  // fazem no mesmo PC; aqui ela e induzida e declarada.
  const extras = [];
  for (let i = 0; i < ABAS - 1; i++) extras.push(await abrirPagina());
  const rajada = [principal, ...extras];
  await Promise.all(rajada.map((p, i) => amostrar(p, 'rajada', i, 120000)));
  // Foto do menu apos a rajada (aba principal).
  const foto = await principal.cdp('Page.captureScreenshot', { format: 'png' });
  if (foto.result?.data) {
    writeFileSync(join(DIR, 'prova-t0-rajada-1280x720.png'), Buffer.from(foto.result.data, 'base64'));
    resultado.fotoRajada = true;
  }
  for (const p of extras) { try { p.ws.close(); } catch {} }
  await dormir(2000);

  // Recuperacao: volta a 1 aba sequencial na mesma sessao.
  for (let i = 0; i < 2; i++) await amostrar(principal, 'recuperacao', i, 90000);
  try { principal.ws.close(); } catch {}

  const por = (fase) => resultado.amostras.filter((a) => a.fase === fase);
  const resumo = (lista) => ({
    n: lista.length,
    responseStartMediana: mediana(lista.map((a) => a.nav?.responseStart)),
    responseStartMax: Math.max(...lista.map((a) => a.nav?.responseStart ?? 0)),
    t0Mediana: mediana(lista.map((a) => a.menuT0)),
    t0Max: Math.max(...lista.map((a) => a.menuT0 ?? 0)),
    parseMenuMediana: mediana(lista.map((a) => a.parseMenuMs)),
    deltaPreMax: Math.max(...lista.map((a) => a.deltaPreInterativoMs ?? 0)),
    regimes: lista.map((a) => a.regime),
  });
  resultado.resumo = {
    livre: resumo(por('livre')),
    rajada: resumo(por('rajada')),
    recuperacao: resumo(por('recuperacao')),
  };
  resultado.duracaoMs = Date.now() - inicio;
  const algumaSaturada = resultado.amostras.some((a) => a.regime === 'saturado');
  const algumaLivre = resultado.amostras.some((a) => a.regime === 'livre');
  // Fecha livre vs saturado so com os dois regimes na mesma sessao.
  resultado.fechouLivreSaturado = algumaLivre && algumaSaturada;
  resultado.ok = Boolean(
    resultado.amostras.length === 3 + ABAS + 2
    && resultado.amostras.every((a) => a.menuVisivel && Number.isFinite(a.nav?.responseStart)
      && Number.isFinite(a.menuT0) && a.preloads === 5)
    && resultado.amostras.every((a) => (a.deltaPreInterativoMs ?? 999) <= 100)
    && resultado.duracaoMs <= TIMEOUT
    && resultado.excecoes.length === 0);
  gravar();
  console.log(JSON.stringify({
    ok: resultado.ok, fechouLivreSaturado: resultado.fechouLivreSaturado,
    resumo: resultado.resumo, duracaoMs: resultado.duracaoMs,
    amostras: resultado.amostras.map((a) => ({
      fase: a.fase, indice: a.indice, regime: a.regime,
      responseStart: a.nav?.responseStart, menuT0: a.menuT0,
      parseMenuMs: a.parseMenuMs, entregaFracT0: a.entregaFracT0,
      deltaPreInterativoMs: a.deltaPreInterativoMs,
    })),
    excecoes: resultado.excecoes,
  }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main()
    .catch((e) => { resultado.erro = String(e?.stack ?? e); gravar(); console.error(resultado.erro); process.exitCode = 1; })
    .finally(async () => {
      await dormir(500);
      for (const f of filhos) { try { f.kill(); } catch {} }
    });
}
