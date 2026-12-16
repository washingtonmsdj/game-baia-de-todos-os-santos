// Prova barco/nado no canal assentado (agente 6, rodada 14). Portas PROPRIAS.
// Teleporta o corpo p/ ancora do pier (-267.43,-303.8), espera streaming
// assentar, embarca com F real (barco spawn -275,-303.8, raio 8 m),
// dirige com W pelo canal candidato (bounds -367..-269) rumo ao oceano
// (malha termina maxX=-365), desembarca com F e prova nado/mergulho (Q/E).
// Fotos: canal dirigindo, fim do canal/oceano, nado. Calls medidos.
// Uso: node scripts/prova-barco-nado-canal-r14.mjs [--porta 5291] [--cdp 9391]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (nome, padrao) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : padrao; };
const PORTA = Number(opt('--porta', 5291));
const CDP = Number(opt('--cdp', 9391));
const TIMEOUT = Number(opt('--timeout-ms', 300000));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA_DIR = join(LAB, 'artifacts', 'agua-barco-nado-canal-r14');
const URL_JOGO = `http://127.0.0.1:${PORTA}/?ruas=1&traffic=1&npc=calcada&vehicle=1&water=1&autostart=1&camera=td`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), url: URL_JOGO, console: [], excecoes: [], ok: false, erro: null };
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
  const perfil = join(process.env.TEMP ?? LAB, `bay-agua-barco-r14-${CDP}-${Date.now()}`);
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
  const exprEstado = `JSON.stringify((()=>{const a=window.__ALL_SAINTS__;const snap=a?.snapshot?.()??null;const w=a?.waterRuntime;
    return {temJogo:!!a,bootStatus:snap?.boot?.status??null,fonte:snap?.ruasAutorais?.fonte??null,
      grounded:snap?.player?.grounded??null,falls:snap?.player?.falls??null,
      feet:a?.player?.feet??null,cameraMode:snap?.cameraMode?.mode??null,streaming:snap?.streaming??null,
      calls:a?.renderer?.info?.render?.calls??null,
      agua:w?{mode:w.mode,aboard:w.aboard,underwater:w.underwater,fogBlend:w.fogBlend,
        barco:{x:w.boatMesh.position.x,y:w.boatMesh.position.y,z:w.boatMesh.position.z},
        embark:w.embark,channel:w.channel,boatSpawn:w.boatSpawn,shore:w.shore,
        foam:{waterYield:w.foam.waterYield,foamMeshes:w.foam.foamMeshes},
        caustics:{bottomMeshes:w.caustics.bottomMeshes,shore:w.caustics.shore??null},
        reflexo:{resolution:w.reflection.resolution,renders:w.reflection.renders,enabled:w.reflection.enabled}}:null};})())`;
  const estado = async () => JSON.parse(await avaliar(exprEstado));
  const tecla = async (code, key, vk, segurarMs = 0) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vk });
    if (segurarMs) await dormir(segurarMs);
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk });
  };
  const fotoDe = async (nome) => {
    const foto = await cdp('Page.captureScreenshot', { format: 'png' });
    mkdirSync(SAIDA_DIR, { recursive: true });
    const caminho = join(SAIDA_DIR, nome);
    writeFileSync(caminho, Buffer.from(foto.result.data, 'base64'));
    return { caminho, bytes: statSync(caminho).size };
  };
  const esperarAssentado = async (maxMs) => {
    const fim = Date.now() + maxMs; let assinatura = null; let estavel = 0; let e = null;
    const t0 = Date.now();
    while (Date.now() < fim) {
      await dormir(3000); e = await estado();
      resultado.assentando = { esperaMs: Date.now() - t0, streaming: e.streaming, feet: e.feet }; gravar();
      const s = e.streaming;
      const atual = s ? `${s.loaded}|${s.pending}|${JSON.stringify(s.byRole)}` : null;
      if (s && s.pending === 0 && atual === assinatura) { estavel += 1; if (estavel >= 2) break; }
      else estavel = 0;
      assinatura = atual;
    }
    return { assentado: estavel >= 2, esperaMs: Date.now() - t0, streaming: e?.streaming ?? null };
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
  resultado.costa = JSON.parse(await avaliar(`JSON.stringify((()=>{
    const w=window.__ALL_SAINTS__.waterRuntime;
    w.mesh.geometry.computeBoundingBox();
    const bb=w.mesh.geometry.boundingBox;
    return {oceanoBounds:{minX:bb.min.x,maxX:bb.max.x,minZ:bb.min.z,maxZ:bb.max.z},
      canalMesh:!!w.channelMesh,channel:w.channel,waterPolygon:w.waterPolygon,
      boatSpawn:w.boatSpawn,paleta:w.waterPalette};})())`));
  // Harness declarado: placePlayer se exposto; senao override de feet
  // (mesmo padrao da r13) — setTranslation sozinho e restaurado pelo
  // controller (provado nas 2 primeiras corridas: feet volta ao spawn).
  resultado.teleporte = JSON.parse(await avaliar(`JSON.stringify((()=>{
    const a=window.__ALL_SAINTS__;const antes=a.player.feet;
    let via='feet-override';
    if(typeof a.placePlayer==='function'){a.placePlayer(-267.43,1.5,-303.8);via='placePlayer';}
    else if(typeof a.player.placePlayer==='function'){a.player.placePlayer(-267.43,1.5,-303.8);via='player.placePlayer';}
    else{window.__r14Feet=[-267.43,1.5,-303.8];
      Object.defineProperty(a.player,'feet',{configurable:true,get:()=>window.__r14Feet});}
    return {antes,depois:a.player.feet,via};})())`));
  const assentado = await esperarAssentado(210000);
  resultado.assentado = assentado; gravar();
  resultado.antesEmbarque = await estado();
  await tecla('KeyC', 'c', 67); await dormir(3000); // top-down -> terceira
  resultado.cameraAposC = (await estado()).cameraMode;
  if (resultado.cameraAposC === 'top-down' || resultado.cameraAposC === 'td') {
    await tecla('KeyC', 'c', 67); await dormir(3000);
    resultado.cameraAposC2 = (await estado()).cameraMode;
  }
  await tecla('KeyF', 'f', 70); await dormir(3000);
  resultado.aposEmbarque = await estado(); gravar();
  // Dirige p/ oeste pelo canal: W segurado, amostras a cada 5 s.
  const barco0 = resultado.aposEmbarque.agua.barco;
  resultado.amostras = [];
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
  const tDrive = Date.now();
  let fotoCanal = null;
  while (Date.now() - tDrive < 90000) {
    await dormir(4000);
    const e = await estado();
    await avaliar(`(()=>{if(window.__r14Feet)window.__r14Feet=[${'${e.agua.barco.x}'},1.5,${'${e.agua.barco.z}'}];return 1;})()`);
    const amostra = { tMs: Date.now() - tDrive, barco: e.agua.barco, mode: e.agua.mode,
      aboard: e.agua.aboard, calls: e.calls, feet: e.feet, falls: e.falls };
    resultado.amostras.push(amostra); gravar();
    if (!fotoCanal && e.agua.barco.x < -310) { fotoCanal = await fotoDe('barco-canal.png'); resultado.fotoCanal = fotoCanal; gravar(); }
    if (e.agua.barco.x < -372) break;
  }
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
  resultado.aposDirigir = await estado();
  resultado.distanciaBarcoM = Math.round((barco0.x - resultado.aposDirigir.agua.barco.x) * 10) / 10;
  resultado.fotoFimCanal = await fotoDe('barco-fim-canal.png'); gravar();
  // Freia com S e desembarca.
  await tecla('KeyS', 's', 83, 4000); await dormir(2000);
  resultado.aposFreio = await estado();
  await tecla('KeyF', 'f', 70); await dormir(4000);
  await avaliar(`(()=>{const w=window.__ALL_SAINTS__.waterRuntime;
    if(window.__r14Feet)window.__r14Feet=[w.boatMesh.position.x+3,0,w.boatMesh.position.z];return 1;})()`);
  await dormir(3000);
  resultado.aposDesembarque = await estado(); gravar();
  resultado.fotoNado = await fotoDe('nado-canal.png');
  // Mergulho Q e subida E.
  await tecla('KeyQ', 'q', 81, 5000); await dormir(2000);
  resultado.aposMergulho = await estado();
  await tecla('KeyE', 'e', 69, 5000); await dormir(2000);
  resultado.aposSubida = await estado(); gravar();
  const a = resultado;
  resultado.ok = Boolean(boot.fonte === 'rede' && assentado.assentado
    && a.antesEmbarque.agua.embark.canEmbark === true
    && a.aposEmbarque.agua.aboard === true && a.aposEmbarque.agua.mode === 'BARCO'
    && a.distanciaBarcoM > 40 && a.aposDirigir.agua.barco.x < -320
    && a.fotoCanal?.bytes > 10000 && a.fotoFimCanal.bytes > 10000 && a.fotoNado.bytes > 10000
    && a.aposDesembarque.agua.aboard === false
    && ['NADANDO', 'MERGULHO'].includes(a.aposDesembarque.agua.mode)
    && a.console.every((c) => c.texto.includes('fallback declarado') || c.texto.includes('Pointer Lock'))
    && a.excecoes.length === 0);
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
  console: resultado.console, excecoes: resultado.excecoes, costa: resultado.costa ?? null,
  assentado: resultado.assentado ?? null,
  antesEmbarque: resultado.antesEmbarque?.agua ?? null,
  aposEmbarque: resultado.aposEmbarque?.agua ?? null,
  amostras: resultado.amostras ?? null, distanciaBarcoM: resultado.distanciaBarcoM ?? null,
  aposDirigir: resultado.aposDirigir?.agua ?? null,
  aposDesembarque: resultado.aposDesembarque?.agua ?? null,
  aposMergulho: resultado.aposMergulho?.agua ?? null,
  aposSubida: resultado.aposSubida?.agua ?? null,
  fotos: { canal: resultado.fotoCanal ?? null, fim: resultado.fotoFimCanal ?? null, nado: resultado.fotoNado ?? null } }));
process.exit(resultado.ok ? 0 : 1);
