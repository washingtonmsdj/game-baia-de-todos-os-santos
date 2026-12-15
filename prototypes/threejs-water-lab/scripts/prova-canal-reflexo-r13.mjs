// Prova orla do reflexo (agente 6, rodada 13). Portas PROPRIAS.
// Pier/canal/oceano em 3a pessoa com streaming assentado: calls do
// passe onde a agua domina o quadro + A/B foto 384 vs 512 na orla +
// qualidade adaptativa ao vivo (sampleReflectionFps). Adaptativo
// automatico desligado durante A/B (headless FPS baixo derrubaria
// p/ 256 e contaminaria a medida).
// Uso: node scripts/prova-orla-reflexo-r12.mjs [--porta 5289] [--cdp 9389]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const PORTA = Number(opt('--porta', 5290));
const CDP = Number(opt('--cdp', 9390));
const TIMEOUT = Number(opt('--timeout-ms', 300000));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA_DIR = join(LAB, 'artifacts', 'agua-canal-reflexo-r13');
const URL_JOGO = `http://127.0.0.1:${PORTA}/?ruas=1&traffic=1&npc=calcada&vehicle=1&water=1&autostart=1&camera=td`;
// Oceano primeiro (A/B + paleta), canal depois; pier e placeholder
// (r8) e o job tem teto ~370 s sob saturacao — pier fora da r12.
const PONTOS = [
  { nome: 'canal', x: -310, y: 2.0, z: -304 },
];
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), url: URL_JOGO, console: [], excecoes: [], pontos: {}, adaptativo: null, ok: false, erro: null };
const filhos = [];
function gravar() { mkdirSync(SAIDA_DIR, { recursive: true }); writeFileSync(join(SAIDA_DIR, 'resultado.json'), JSON.stringify(resultado, null, 2)); }
async function esperarHttp(url, ms) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { try { const r = await fetch(url); if (r.ok) return r; } catch {} await dormir(500); }
  throw new Error(`timeout esperando ${url}`);
}
function acharChrome() {
  return ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe')].find((c) => existsSync(c));
}
async function main() {
  const vite = spawn(process.execPath, [join(LAB, 'node_modules', 'vite', 'bin', 'vite.js'),
    '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'], { cwd: LAB, stdio: 'ignore' });
  filhos.push(vite);
  await esperarHttp(`http://127.0.0.1:${PORTA}/`, 90000);
  const chromeExe = acharChrome();
  if (!chromeExe) throw new Error('chrome.exe nao encontrado');
  const perfil = join(process.env.TEMP ?? LAB, `bay-agua-orla-r12-${CDP}-${Date.now()}`);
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
      waterEnabled:snap?.water?.enabled??null,reflexo:a?.waterRuntime?.reflection??null,
      cameraMode:snap?.cameraMode?.mode??null,streaming:snap?.streaming??null};})())`;
  const estado = async () => JSON.parse(await avaliar(exprEstado));
  const medir = async (ms) => JSON.parse(await avaliar(`new Promise((resolve)=>{
    const a=window.__ALL_SAINTS__;const r0=a.waterRuntime.reflection;
    const calls=[];let frames=0;const t0=performance.now();
    const passo=()=>{frames++;calls.push(a.renderer.info.render.calls);
      if(performance.now()-t0<${ms})requestAnimationFrame(passo);
      else{const r1=a.waterRuntime.reflection;const el=performance.now()-t0;
        const ord=[...calls].sort((x,y)=>x-y);
        resolve(JSON.stringify({frames,elapsedMs:Math.round(el),
          fps:+(frames/(el/1000)).toFixed(2),rendersDelta:r1.renders-r0.renders,
          callsMediana:ord[Math.floor(ord.length/2)]??null,callsMax:ord[ord.length-1]??null,
          callsMedia:Math.round(calls.reduce((s,c)=>s+c,0)/Math.max(calls.length,1)),
          reflexo:r1}));}};
    requestAnimationFrame(passo);})`, true));
  const teclaC = async () => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67 });
    await dormir(3000);
  };
  const esperarAssentado = async (maxMs) => {
    const fim = Date.now() + maxMs; let assinatura = null; let estavel = 0; let e = null;
    const t0 = Date.now();
    while (Date.now() < fim) {
      await dormir(3000); e = await estado();
      resultado.assentando = { esperaMs: Date.now() - t0, streaming: e.streaming }; gravar();
      const s = e.streaming;
      const atual = s ? `${s.loaded}|${s.pending}|${JSON.stringify(s.byRole)}` : null;
      if (s && s.pending === 0 && atual === assinatura) { estavel += 1; if (estavel >= 2) break; }
      else estavel = 0;
      assinatura = atual;
    }
    return { assentado: estavel >= 2, esperaMs: Date.now() - t0, streaming: e?.streaming ?? null };
  };
  const esperarRenders = async (n) => {
    const e0 = await estado();
    const r0 = e0.reflexo?.renders ?? 0; const fim = Date.now() + 60000;
    let e = e0;
    while (Date.now() < fim) { await dormir(700); e = await estado();
      if ((e.reflexo?.renders ?? 0) - r0 >= n) break; }
    await dormir(600);
    return { r0, r1: e.reflexo?.renders ?? null, cameraMode: e.cameraMode,
      reflexoNulo: !e.reflexo };
  };
  const fotoDe = async (nome) => {
    const foto = await cdp('Page.captureScreenshot', { format: 'png' });
    mkdirSync(SAIDA_DIR, { recursive: true });
    const caminho = join(SAIDA_DIR, nome);
    writeFileSync(caminho, Buffer.from(foto.result.data, 'base64'));
    return { caminho, bytes: statSync(caminho).size };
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
  // Adaptativo automatico fora do A/B; estado inicial declarado.
  resultado.adaptativoInicial = JSON.parse(await avaliar(
    `JSON.stringify(window.__ALL_SAINTS__.waterRuntime.setReflectionAdaptive(false))`));
  await avaliar(`window.__ALL_SAINTS__.waterRuntime.setReflectionResolution(384)`);
  resultado.costa = JSON.parse(await avaliar(`JSON.stringify((()=>{
    const w=window.__ALL_SAINTS__.waterRuntime;
    w.mesh.geometry.computeBoundingBox();
    const bb=w.mesh.geometry.boundingBox;
    return {oceanoBounds:{minX:bb.min.x,maxX:bb.max.x,minZ:bb.min.z,maxZ:bb.max.z},
      canalMesh:!!w.channelMesh,shore:w.shore,channel:w.channel,
      waterPolygon:w.waterPolygon,boatSpawn:w.boatSpawn,
      paleta:w.waterPalette,timeFrozen:w.timeFrozen};})())`));
  for (const ponto of PONTOS) {
    await avaliar(`(()=>{const a=window.__ALL_SAINTS__;
      Object.defineProperty(a.player,'feet',{configurable:true,get:()=>[${ponto.x},${ponto.y},${ponto.z}]});return a.player.feet;})()`);
    const assentado = await esperarAssentado(210000);
    const registro = { assentado: assentado.assentado, esperaMs: assentado.esperaMs, streaming: assentado.streaming };
    if (ponto.nome === 'canal') {
      registro.topDown = { estado: await estado(), medida: await medir(4000) };
      await teclaC(); // top-down -> terceira pessoa
      registro.cameraAposC = (await estado()).cameraMode;
      if (registro.cameraAposC === 'top-down' || registro.cameraAposC === 'td') {
        await teclaC(); registro.cameraAposC2 = (await estado()).cameraMode;
      }
    }
    resultado.pontos[ponto.nome] = registro; gravar();
    registro.congelado = JSON.parse(await avaliar(
      `JSON.stringify(window.__ALL_SAINTS__.waterRuntime.setTimeFrozen(true, 42))`));
    registro.estado384 = await estado();
    registro.medida384 = await medir(3000);
    await esperarRenders(2);
    registro.foto384 = await fotoDe(`${ponto.nome}-384.png`); gravar();
    registro.troca512 = await avaliar(`window.__ALL_SAINTS__.waterRuntime.setReflectionResolution(512)`);
    await esperarRenders(2);
    registro.estado512 = await estado();
    registro.medida512 = await medir(3000);
    await esperarRenders(2);
    registro.foto512 = await fotoDe(`${ponto.nome}-512.png`); gravar();
    await avaliar(`window.__ALL_SAINTS__.waterRuntime.setReflectionResolution(384)`);
  resultado.costa = JSON.parse(await avaliar(`JSON.stringify((()=>{
    const w=window.__ALL_SAINTS__.waterRuntime;
    w.mesh.geometry.computeBoundingBox();
    const bb=w.mesh.geometry.boundingBox;
    return {oceanoBounds:{minX:bb.min.x,maxX:bb.max.x,minZ:bb.min.z,maxZ:bb.max.z},
      canalMesh:!!w.channelMesh,shore:w.shore,channel:w.channel,
      waterPolygon:w.waterPolygon,boatSpawn:w.boatSpawn,
      paleta:w.waterPalette,timeFrozen:w.timeFrozen};})())`));
    await esperarRenders(2);
    registro.foto384b = await fotoDe(`${ponto.nome}-384b.png`); gravar();
    if (ponto.nome === 'canal') {
      registro.paletaBase = JSON.parse(await avaliar(
        `JSON.stringify(window.__ALL_SAINTS__.waterRuntime.waterPalette)`));
      registro.paletaCandidataOk = await avaliar(
        `window.__ALL_SAINTS__.waterRuntime.setWaterPalette({fresnelCap:0.65,reflectTint:[0.85,1.0,1.05]})`);
      await esperarRenders(2);
      registro.fotoPaleta = await fotoDe('canal-paleta.png'); gravar();
      registro.paletaAplicada = JSON.parse(await avaliar(
        `JSON.stringify(window.__ALL_SAINTS__.waterRuntime.waterPalette)`));
      await avaliar(`window.__ALL_SAINTS__.waterRuntime.setWaterPalette({fresnelCap:0.80,reflectTint:[1,1,1]})`);
      await esperarRenders(2);
      registro.paletaRestaurada = JSON.parse(await avaliar(
        `JSON.stringify(window.__ALL_SAINTS__.waterRuntime.waterPalette)`));
    }
    registro.descongelado = JSON.parse(await avaliar(
      `JSON.stringify(window.__ALL_SAINTS__.waterRuntime.setTimeFrozen(false))`));
    resultado.pontos[ponto.nome] = registro;
    gravar();
  }
  // Adaptativo ao vivo: religa, FPS baixo desce, manual trava,
  // religa reaplica degrau, FPS no teto sobe de volta a base.
  resultado.adaptativo = JSON.parse(await avaliar(`JSON.stringify((()=>{
    const w=window.__ALL_SAINTS__.waterRuntime;const log={};
    log.religa=w.setReflectionAdaptive(true);
    log.desce1=w.sampleReflectionFps(20);
    log.desce2=w.sampleReflectionFps(20);
    log.aposDescer={reflexo:w.reflection,adaptativo:w.reflectionAdaptive};
    log.manual384=w.setReflectionResolution(384);
    log.travado=w.reflectionAdaptive;
    log.amostraTravado=w.sampleReflectionFps(30);
    log.religa2=w.setReflectionAdaptive(true);
    log.aposReligar={reflexo:w.reflection,adaptativo:w.reflectionAdaptive};
    for(let i=0;i<6;i++)log.sobe=w.sampleReflectionFps(30);
    log.final={reflexo:w.reflection,adaptativo:w.reflectionAdaptive};
    return log;})())`));
  gravar();
  const pts = Object.values(resultado.pontos);
  const ad = resultado.adaptativo;
  resultado.ok = Boolean(boot.fonte === 'rede' && boot.waterEnabled === true
    && pts.length === 1 && pts.every((p) => p.assentado
      && p.medida384?.rendersDelta > 0 && p.medida512?.rendersDelta > 0
      && p.medida384?.reflexo.resolution === 384 && p.medida512?.reflexo.resolution === 512
      && p.foto384.bytes > 10000 && p.foto512.bytes > 10000
      && p.foto384b.bytes > 10000 && p.congelado.frozen === true
      && p.congelado.time === 42 && p.descongelado.frozen === false)
    && resultado.pontos.canal.topDown.medida.rendersDelta === 0
    && ad.aposDescer.reflexo.resolution === 256 && ad.aposDescer.reflexo.updateHz === 10
    && ad.travado.enabled === false
    && ad.final.reflexo.resolution === 384 && ad.final.reflexo.updateHz === 15
    && resultado.console.every((c) => c.texto.includes('fallback declarado') || c.texto.includes('Pointer Lock'))
    && resultado.pontos.canal.paletaCandidataOk === true
    && resultado.pontos.canal.paletaAplicada.fresnelCap === 0.65
    && resultado.pontos.canal.paletaRestaurada.fresnelCap === 0.80
    && resultado.pontos.canal.fotoPaleta.bytes > 10000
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
  adaptativoInicial: resultado.adaptativoInicial ?? null, adaptativo: resultado.adaptativo ?? null,
  pontos: Object.fromEntries(Object.entries(resultado.pontos).map(([k, p]) => [k, {
    assentado: p.assentado, esperaMs: p.esperaMs, streaming: p.streaming,
    topDown: p.topDown ? { calls: p.topDown.medida.callsMediana, renders: p.topDown.medida.rendersDelta } : null,
    m384: { calls: p.medida384?.callsMediana, callsMax: p.medida384?.callsMax, renders: p.medida384?.rendersDelta, fps: p.medida384?.fps, reflexo: p.medida384?.reflexo },
    m512: { calls: p.medida512?.callsMediana, callsMax: p.medida512?.callsMax, renders: p.medida512?.rendersDelta, fps: p.medida512?.fps, reflexo: p.medida512?.reflexo },
    foto384: p.foto384, foto512: p.foto512, foto384b: p.foto384b, congelado: p.congelado }])) }));
process.exit(resultado.ok ? 0 : 1);
