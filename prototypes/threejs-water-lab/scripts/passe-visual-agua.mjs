// Passe visual da água (agente 6, qualidade da água).
// Sobe Vite + Chrome headless em portas PRÓPRIAS (não toca a 5230),
// abre ?ruas=1&water=1&vehicle=1, espera boot pronto, teleporta o
// jogador para o píer e depois para o canal píer→oceano, tira
// screenshot dos dois enquadramentos (top-down padrão) e grava
// snapshot shore/console em artifacts/agua-passe-visual/resultado.json.
// Conferir nas fotos: banda rasa/espuma encostada na borda do cais,
// sem listra de espuma no meio do oceano, cor da água no mesmo
// pipeline da cidade (ACES+sRGB, rodada 3).
// Uso: node scripts/passe-visual-agua.mjs [--porta 5276] [--cdp 9376]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const PORTA = Number(opt('--porta', 5276));
const CDP = Number(opt('--cdp', 9376));
const TIMEOUT = Number(opt('--timeout-ms', 240000));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA_DIR = join(LAB, 'artifacts', 'agua-passe-visual');
const URL_JOGO = `http://127.0.0.1:${PORTA}/?ruas=1&water=1&vehicle=1`;
// Píer do Cairu (deck ~7,25 m) e meio do canal píer→oceano.
const PONTOS = [
  { nome: 'pier', x: -267, y: 8.1, z: -304 },
  { nome: 'canal', x: -310, y: 2.0, z: -304 },
];
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), url: URL_JOGO, console: [], excecoes: [], fotos: [], snapshot: null, ok: false, erro: null };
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
  await esperarHttp(`http://127.0.0.1:${PORTA}/`, 60000);
  const chromeExe = acharChrome();
  if (!chromeExe) throw new Error('chrome.exe nao encontrado');
  const perfil = join(process.env.TEMP ?? LAB, `bay-agua-visual-${CDP}`);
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
  await cdp('Runtime.enable'); await cdp('Page.enable');
  const t0 = Date.now();
  await cdp('Page.navigate', { url: URL_JOGO });
  const exprBoot = `JSON.stringify((()=>{const a=window.__ALL_SAINTS__;const b=window.__ALL_SAINTS_BOOT__;
    const snap=a?.snapshot?.()??null;const boot=b?.snapshot?.()??b??null;
    return {temJogo:!!a,bootStatus:boot?.status??null,erroRuntime:boot?.erroRuntime??null,
      fonte:snap?.ruasAutorais?.fonte??null,grounded:snap?.player?.grounded??null,
      waterEnabled:snap?.water?.enabled??null};})())`;
  let boot = null;
  while (Date.now() - t0 < TIMEOUT) {
    await dormir(2000);
    const valor = await avaliar(exprBoot);
    if (valor) {
      boot = JSON.parse(valor);
      if (boot.temJogo && boot.bootStatus === 'pronto' && boot.grounded === true) break;
    }
  }
  resultado.boot = boot;
  resultado.bootMs = Date.now() - t0;
  if (!boot?.temJogo || boot.bootStatus !== 'pronto') throw new Error(`boot nao fechou: ${JSON.stringify(boot)}`);
  for (const ponto of PONTOS) {
    await avaliar(`(()=>{const a=window.__ALL_SAINTS__;const t={x:${ponto.x},y:${ponto.y},z:${ponto.z}};
      a.physics.body.setTranslation(t,true);a.physics.body.setNextKinematicTranslation(t);return true;})()`);
    await dormir(15000); // streaming dos setores do píer/canal + camera assentam (3,5 s fotografava placeholder bege)
    const foto = await cdp('Page.captureScreenshot', { format: 'png' });
    const caminho = join(SAIDA_DIR, `${ponto.nome}.png`);
    mkdirSync(SAIDA_DIR, { recursive: true });
    writeFileSync(caminho, Buffer.from(foto.result.data, 'base64'));
    const estado = JSON.parse(await avaliar(`JSON.stringify((()=>{const a=window.__ALL_SAINTS__;
      const snap=a.snapshot();
      return {posicao:snap.player.position,grounded:snap.player.grounded,falls:snap.player.falls,
        modoAgua:snap.water.mode,shore:a.waterRuntime?.shore??null,
        reflexo:snap.water.reflection,espuma:snap.water.foam,
        causticas:snap.water.caustics};})())`));
    resultado.fotos.push({ nome: ponto.nome, caminho, bytes: statSync(caminho).size, estado });
    gravar();
  }
  resultado.snapshot = resultado.fotos.at(-1)?.estado ?? null;
  const shore = resultado.snapshot?.shore;
  resultado.ok = Boolean(boot.fonte === 'rede' && boot.waterEnabled === true
    && resultado.snapshot?.reflexo?.viewFactor === 0
    && resultado.snapshot?.reflexo?.strength === 0
    && shore?.source === 'segmentos-do-dado'
    && (shore?.channelMinDistM ?? 99) < 5
    && resultado.fotos.length === PONTOS.length
    && resultado.fotos.every((f) => f.bytes > 10000)
    && resultado.console.length === 0 && resultado.excecoes.length === 0);
  try { ws.close(); } catch {}
}
try { await main(); } catch (e) { resultado.erro = String(e?.message ?? e); }
gravar();
for (const f of filhos) {
  try {
    if (process.platform === 'win32' && f.pid) {
      spawnSync('taskkill', ['/PID', String(f.pid), '/T', '/F'], { stdio: 'ignore', timeout: 15000 });
    } else f.kill();
  } catch {}
}
console.log(JSON.stringify({ ok: resultado.ok, erro: resultado.erro, bootMs: resultado.bootMs ?? null,
  console: resultado.console.length, excecoes: resultado.excecoes.length,
  fotos: resultado.fotos.map((f) => ({ nome: f.nome, bytes: f.bytes })), shore: resultado.snapshot?.shore ?? null,
  reflexo: resultado.snapshot?.reflexo ?? null, espuma: resultado.snapshot?.espuma ?? null,
  causticas: resultado.snapshot?.causticas ?? null }));
process.exit(resultado.ok ? 0 : 1);
