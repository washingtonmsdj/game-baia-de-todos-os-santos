// Passe visual da agua rodada 8 (agente 6).
// Portas PROPRIAS (nao toca a 5230). Repete pier/canal da R7 com
// streaming ASSENTADO (pending=0 + loaded/byRole estaveis 3 checagens
// de 3 s) e experimento controlado no mesmo enquadramento:
//   base -> ceuPreto (uSkyColor=0: isola planar/corpo)
//        -> corpoMagenta (uDeep/uShallow magenta: peso do corpo)
// restaurando os uniforms ao fim de cada ponto. Uniforms estaticos
// (runtime nao reescreve); uReflectionStrength e reescrito por frame
// e por isso nao e variante. Tambem tenta girar a camera p/ leste
// (cidade no fundo) e registra se a chase aceitou.
// Uso: node scripts/passe-visual-agua-r8.mjs [--porta 5277] [--cdp 9377]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const PORTA = Number(opt('--porta', 5277));
const CDP = Number(opt('--cdp', 9377));
const TIMEOUT = Number(opt('--timeout-ms', 300000));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA_DIR = join(LAB, 'artifacts', 'agua-passe-visual-r8' + opt('--sufixo', ''));
const URL_JOGO = `http://127.0.0.1:${PORTA}/?ruas=1&traffic=1&npc=calcada&vehicle=1&water=1&autostart=1&camera=td`;
const TODOS_PONTOS = [
  { nome: 'pier', x: -267, y: 8.1, z: -304 },
  { nome: 'canal', x: -310, y: 2.0, z: -304 },
  // Oceano de verdade: malha termina em maxX=-365 (R2); pier -267 e
  // canal -310 estao a leste dela — o cinza da foto do pier e terreno
  // placeholder, nao agua (variantes identicas provaram na R8).
  { nome: 'oceano', x: -420, y: 3.0, z: -304 },
];
const PONTOS = TODOS_PONTOS.filter((p) => opt('--pontos', 'pier,canal').split(',').includes(p.nome));
const SEM_GIRO = args.includes('--sem-giro');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), url: URL_JOGO, console: [], excecoes: [], fotos: [], ok: false, erro: null };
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
  const perfil = join(process.env.TEMP ?? LAB, `bay-agua-visual-r8-${CDP}-${Date.now()}`);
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
    const uni=(m)=>m?{deep:m.material.uniforms.uDeepColor.value.getHexString(),
      shallow:m.material.uniforms.uShallowColor.value.getHexString(),
      sky:m.material.uniforms.uSkyColor.value.getHexString(),
      reflStrength:m.material.uniforms.uReflectionStrength?.value??null}:null;
    return {temJogo:!!a,bootStatus:snap?.boot?.status??null,fonte:snap?.ruasAutorais?.fonte??null,
      grounded:snap?.player?.grounded??null,falls:snap?.player?.falls??null,posicao:snap?.player?.position??null,
      waterEnabled:snap?.water?.enabled??null,reflexo:snap?.water?.reflection??null,
      espuma:snap?.water?.foam??null,shore:a?.waterRuntime?.shore??null,
      cameraMode:snap?.cameraMode?.mode??null,streaming:snap?.streaming??null,
      cameraPos:a?.camera?{x:a.camera.position.x,y:a.camera.position.y,z:a.camera.position.z}:null,
      cameraRotY:a?.camera?.rotation?.y??null,
      uniformsOceano:uni(a?.water),uniformsCanal:uni(a?.waterRuntime?.channelMesh)};})())`;
  const estado = async () => JSON.parse(await avaliar(exprEstado));
  // Assentado: pending=0 e assinatura loaded+byRole igual em 3
  // checagens seguidas de 3 s (R7 fotografou com pending=1 no pier).
  const esperarAssentado = async (maxMs) => {
    const fim = Date.now() + maxMs; let assinatura = null; let estavel = 0; let e = null;
    const t0 = Date.now();
    while (Date.now() < fim) {
      await dormir(3000); e = await estado();
      const s = e.streaming;
      const atual = s ? `${s.loaded}|${s.pending}|${JSON.stringify(s.byRole)}` : null;
      if (s && s.pending === 0 && atual === assinatura) { estavel += 1; if (estavel >= 2) break; }
      else estavel = 0;
      assinatura = atual;
    }
    return { estado: e, esperaMs: Date.now() - t0, assentado: estavel >= 2 };
  };
  const fotografar = async (nome) => {
    await dormir(2500);
    const foto = await cdp('Page.captureScreenshot', { format: 'png' });
    const caminho = join(SAIDA_DIR, `${nome}.png`);
    mkdirSync(SAIDA_DIR, { recursive: true });
    writeFileSync(caminho, Buffer.from(foto.result.data, 'base64'));
    return { nome, caminho, bytes: statSync(caminho).size };
  };
  const exprUniforms = (acao) => `(()=>{const a=window.__ALL_SAINTS__;
    const malhas=[a.water,a.waterRuntime?.channelMesh].filter(Boolean);
    if(!window.__bay6r8Orig)window.__bay6r8Orig=malhas.map(m=>({
      deep:m.material.uniforms.uDeepColor.value.clone(),
      shallow:m.material.uniforms.uShallowColor.value.clone(),
      sky:m.material.uniforms.uSkyColor.value.clone()}));
    ${acao}
    return malhas.length;})()`;
  const variantes = [
    ['base', ''],
    ['ceu-preto', 'malhas.forEach(m=>m.material.uniforms.uSkyColor.value.setRGB(0,0,0));'],
    ['corpo-magenta', `malhas.forEach((m,i)=>{const o=window.__bay6r8Orig[i];
      m.material.uniforms.uSkyColor.value.copy(o.sky);
      m.material.uniforms.uDeepColor.value.setRGB(1,0,1);
      m.material.uniforms.uShallowColor.value.setRGB(1,0,1);});`],
  ];
  const restaurar = `malhas.forEach((m,i)=>{const o=window.__bay6r8Orig[i];
    m.material.uniforms.uDeepColor.value.copy(o.deep);
    m.material.uniforms.uShallowColor.value.copy(o.shallow);
    m.material.uniforms.uSkyColor.value.copy(o.sky);});`;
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
  if (!boot?.temJogo || boot.bootStatus !== 'pronto') throw new Error(`boot nao fechou: ${JSON.stringify(boot)}`);
  resultado.uniformsOriginais = { oceano: boot.uniformsOceano, canal: boot.uniformsCanal };
  // C: top-down -> terceira pessoa (rasante, reflexo ligado).
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67 });
  await dormir(3000);
  for (const ponto of PONTOS) {
    await avaliar(`(()=>{const a=window.__ALL_SAINTS__;
      Object.defineProperty(a.player,'feet',{configurable:true,get:()=>[${ponto.x},${ponto.y},${ponto.z}]});return a.player.feet;})()`);
    const assentado = await esperarAssentado(240000);
    // Tentativa de enquadramento leste (cidade ao fundo): gira o yaw
    // da camera; se a chase sobrescrever, cameraPos denuncia.
    const antes = await estado();
    if (!SEM_GIRO) await avaliar(`(()=>{const a=window.__ALL_SAINTS__;a.camera.rotation.y-=Math.PI/2;return a.camera.rotation.y;})()`);
    await dormir(3000);
    const depois = await estado();
    const giro = { cameraPosAntes: antes.cameraPos, cameraPosDepois: depois.cameraPos,
      rotYAntes: antes.cameraRotY, rotYDepois: depois.cameraRotY };
    const fotosPonto = [];
    for (const [variante, acao] of variantes) {
      if (acao) await avaliar(exprUniforms(acao));
      fotosPonto.push(await fotografar(`${ponto.nome}-${variante}`));
    }
    await avaliar(exprUniforms(restaurar));
    const estadoFinal = await estado();
    resultado.fotos.push({ ponto: ponto.nome, assentado: assentado.assentado,
      esperaMs: assentado.esperaMs, streamingAssentado: assentado.estado?.streaming ?? null,
      giro, fotos: fotosPonto, estadoFinal });
    gravar();
  }
  resultado.ok = Boolean(boot.fonte === 'rede' && boot.waterEnabled === true
    && resultado.fotos.length === PONTOS.length
    && resultado.fotos.every((f) => f.assentado && f.fotos.every((x) => x.bytes > 10000)
      && f.estadoFinal.cameraMode === 'terceira-pessoa')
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
  console: resultado.console, excecoes: resultado.excecoes,
  uniformsOriginais: resultado.uniformsOriginais ?? null,
  fotos: resultado.fotos.map((f) => ({ ponto: f.ponto, assentado: f.assentado, esperaMs: f.esperaMs,
    streaming: f.streamingAssentado, giro: f.giro,
    fotos: f.fotos, reflexo: f.estadoFinal.reflexo, shore: f.estadoFinal.shore,
    cameraPos: f.estadoFinal.cameraPos, uniformsOceano: f.estadoFinal.uniformsOceano,
    uniformsCanal: f.estadoFinal.uniformsCanal })) }));
process.exit(resultado.ok ? 0 : 1);
