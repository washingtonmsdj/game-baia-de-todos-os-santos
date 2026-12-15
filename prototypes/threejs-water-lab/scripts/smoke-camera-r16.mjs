// Smoke vivo rodada 16 (lane 1): batida recebida A PE (carro IA encosta no pedestre, so camera, sem empurrao). Harness declarado: congela simulation.update e physics.updateCars (senao a rota sobrescreve o teleporte e o corpo Rapier empurra a capsula, confundindo a prova) e teleporta um carro IA para tras/lado do jogador parado com velocidade/direcao do agressor — detector OBB, nucleo e cameraModos sao os reais do main.
// Vite+Chrome headless portas proprias, ?autostart=1. Amostrador na
// pagina registra min/max de TODOS os campos numericos de
// cameraModos.snapshot()+topDown.snapshot() por fase (zoom auto,
// re/esterco, chase, FOV/pitch, bob/dip, lean, impacto/freio),
// dirigindo e a pe com teclas reais via CDP.
// Uso: node scripts/smoke-camera-r16.mjs [--porta 5316] [--cdp 9416]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const PORTA = Number(opt('--porta', 5316)), CDP = Number(opt('--cdp', 9416));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(LAB, 'artifacts', 'camera-r16');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), console: [], excecoes: [], fases: {}, ok: false, erro: null };
const filhos = [];
const gravar = () => { mkdirSync(DIR, { recursive: true }); writeFileSync(join(DIR, 'smoke.json'), JSON.stringify(resultado, null, 2)); };
async function esperarHttp(url, ms) { const fim = Date.now() + ms; while (Date.now() < fim) { try { const r = await fetch(url); if (r.ok) return r; } catch {} await dormir(500); } throw new Error(`timeout ${url}`); }
const acharChrome = () => ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe')].find((c) => existsSync(c));

async function main() {
  const vite = spawn(process.execPath, [join(LAB, 'node_modules', 'vite', 'bin', 'vite.js'),
    '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'], { cwd: LAB, stdio: 'ignore' });
  filhos.push(vite);
  await esperarHttp(`http://127.0.0.1:${PORTA}/`, 60000);
  const chromeExe = acharChrome(); if (!chromeExe) throw new Error('chrome nao encontrado');
  const perfil = join(process.env.TEMP ?? LAB, `bay-smoke-cam16-${CDP}`);
  const chrome = spawn(chromeExe, ['--headless=new', `--remote-debugging-port=${CDP}`,
    `--user-data-dir=${perfil}`, '--no-first-run', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
  filhos.push(chrome);
  const lista = await (await esperarHttp(`http://127.0.0.1:${CDP}/json/list`, 30000)).json();
  const ws = new WebSocket(lista.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      resultado.console.push((m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
    if (m.method === 'Runtime.exceptionThrown')
      resultado.excecoes.push(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text ?? '').slice(0, 300)); };
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const avaliar = async (e) => { const r = await cdp('Runtime.evaluate', { expression: e, returnByValue: true }); return r.result?.result?.value; };
  const foto = async (nome) => { const r = await cdp('Page.captureScreenshot', { format: 'png' });
    if (r.result?.data) writeFileSync(join(DIR, nome), Buffer.from(r.result.data, 'base64')); return Boolean(r.result?.data); };
  mkdirSync(DIR, { recursive: true });
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  const VK = { KeyW: 87, KeyA: 65, KeyS: 83, KeyD: 68, KeyC: 67, KeyE: 69, KeyR: 82, Space: 32, ShiftLeft: 16 };
  const tecla = async (code, down) => cdp('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp',
    key: code === 'Space' ? ' ' : code === 'ShiftLeft' ? 'Shift' : code.slice(3).toLowerCase(),
    code, windowsVirtualKeyCode: VK[code], nativeVirtualKeyCode: VK[code] });
  const segurar = async (codes, ms) => { for (const c of codes) await tecla(c, true); await dormir(ms); for (const c of [...codes].reverse()) await tecla(c, false); };
  const toque = async (code, ms = 250) => { await tecla(code, true); await dormir(ms); await tecla(code, false); };

  const t0 = Date.now();
  await cdp('Page.navigate', { url: `http://127.0.0.1:${PORTA}/?ruas=1&vehicle=1&traffic=1&water=1&autostart=1` });
  let boot = null;
  while (Date.now() - t0 < 150000) { await dormir(2000);
    const v = await avaliar(`JSON.stringify((()=>{const s=window.__ALL_SAINTS__?.snapshot?.();return s?{boot:s.boot?.status,grounded:s.player?.grounded,falls:s.player?.falls,fonte:s.ruasAutorais?.fonte,modo:s.cameraMode?.mode}:null;})())`);
    if (v) { const b = JSON.parse(v); if (b) { boot = b; if (boot.boot === 'pronto' && boot.grounded) break; } } }
  resultado.boot = { ...boot, emMs: Date.now() - t0 }; gravar();
  if (boot?.boot !== 'pronto') throw new Error(`boot nao pronto: ${JSON.stringify(boot)}`);
  // clique no canvas p/ foco/teclas (pointer lock pode falhar headless, declarado)
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 360, button: 'left', clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 360, button: 'left', clickCount: 1 });
  await dormir(1000);

  // Amostrador: min/max de todo campo numerico dos snapshots de camera.
  await avaliar(`(()=>{window.__CAM16__={fase:null,dados:{}};
    const achatar=(o,p,out)=>{if(!o||typeof o!=='object')return;for(const[k,v]of Object.entries(o)){
      const c=p?p+'.'+k:k; if(typeof v==='number'&&isFinite(v))out[c]=v;
      else if(Array.isArray(v))v.forEach((n,i)=>{if(typeof n==='number'&&isFinite(n))out[c+'.'+i]=n;});
      else if(v&&typeof v==='object')achatar(v,c,out);}};
    window.__CAM16__.timer=setInterval(()=>{const C=window.__CAM16__;if(!C.fase)return;
      const a=window.__ALL_SAINTS__;if(!a)return;
      const d=C.dados[C.fase]??={amostras:0,modos:{},extremos:{},velMaxKmh:0,ocupado:false};
      d.amostras++; const cm=a.cameraModos?.snapshot?.()??{};
      d.modos[cm.mode]=(d.modos[cm.mode]??0)+1;
      const campos={}; achatar(cm,'cm',campos); achatar(a.topDown?.snapshot?.()??{},'td',campos); achatar(a.vehicle?.snapshot?.()?.chase??{},'veh.chase',campos);
      for(const[k,v]of Object.entries(campos)){const e=d.extremos[k]??={min:v,max:v};
        e.min=Math.min(e.min,v);e.max=Math.max(e.max,v);d.extremos[k]=e;}
      const vs=a.vehicle?.snapshot?.(); if(vs){d.velMaxKmh=Math.max(d.velMaxKmh,Math.abs(vs.speedKmh??0));d.ocupado=d.ocupado||!!vs.occupied;}
      d.ultimo={cm,td:a.topDown?.snapshot?.()??null,veiculo:vs?{occupied:vs.occupied,speedKmh:vs.speedKmh,nearPlayer:vs.nearPlayer,batidasRecebidas:vs.batidasRecebidas,ultimaBatidaRecebida:vs.ultimaBatidaRecebida,collisions:vs.collisions}:null,
        player:a.player?{feet:a.player.feet,grounded:a.player.grounded,falls:a.player.falls,distance:a.player.distance}:null,batidaPedestre:a.snapshot?.()?.batidaPedestre??null};
    },100); return true;})()`);
  const fase = async (nome, fn) => { await avaliar(`window.__CAM16__.fase=${JSON.stringify(nome)}`);
    await fn(); await avaliar(`window.__CAM16__.fase=null`);
    let bruto = null;
    for (let t = 0; t < 5 && !bruto; t++) { bruto = await avaliar(`JSON.stringify(window.__CAM16__.dados[${JSON.stringify(nome)}]??null)`); if (!bruto) await dormir(1000); }
    resultado.fases[nome] = bruto ? JSON.parse(bruto) : null;
    gravar(); };

  await foto('1-top-down.png');
  // harness declarado: congela simulacao + corpos dos carros e
  // teleporta o carro IA mais longe p/ tras/lado do pedestre parado.
  await avaliar(`(()=>{const a=window.__ALL_SAINTS__;
    a.simulation.update=()=>{}; if(a.physics) a.physics.updateCars=()=>{};
    return true;})()`);
  const bater = async (lado, velocidade) => JSON.parse(await avaliar(`JSON.stringify((()=>{
    const a=window.__ALL_SAINTS__; const pe=a.player.feet;
    const yaw=a.camera.rotation.y;
    const frente=[-Math.sin(yaw),-Math.cos(yaw)], direita=[Math.cos(yaw),-Math.sin(yaw)];
    const cars=a.simulation.cars;
    const car=[...cars].sort((c1,c2)=>Math.hypot(c2.p[0]-pe[0],c2.p[2]-pe[2])-Math.hypot(c1.p[0]-pe[0],c1.p[2]-pe[2]))[0];
    const ladoHarness=${JSON.stringify(lado)};
    const off=ladoHarness==='tras'?[-frente[0]*2.2,-frente[1]*2.2]
      :ladoHarness==='lado'?[direita[0]*1.0,direita[1]*1.0]:[60,60];
    const dir=ladoHarness==='tras'?frente:[-direita[0],-direita[1]];
    car.p=[pe[0]+off[0],pe[1],pe[2]+off[1]]; car.speed=${velocidade};
    car.direction=[dir[0],0,dir[1]];
    return {carroId:car.id,velocidade:car.speed,direcao:dir,pe:pe.slice(),yaw,
      modo:a.cameraModos.snapshot().mode,
      pedestreAntes:a.snapshot().batidaPedestre,
      impactoAntes:a.cameraModos.snapshot().impacto};
  })())`));
  const limpar = async () => { await bater('longe', 0); await dormir(1600); };
  // terceira pessoa a pe
  await toque('KeyC'); await dormir(1500); await foto('2-terceira.png');
  await fase('base-terceira', async () => { await dormir(1500); });
  resultado.harnessTras = await bater('tras', 6);
  await fase('pedestre-tras', async () => { await dormir(2500); });
  await foto('3-pedestre-tras.png');
  await limpar(); // overlap limpo + cooldown de 1 s
  resultado.harnessLado = await bater('lado', 8);
  await fase('pedestre-lado', async () => { await dormir(2500); });
  await foto('4-pedestre-lado.png');
  await limpar();
  // primeira pessoa a pe
  await toque('KeyC'); await dormir(1500); await foto('5-primeira.png');
  resultado.harnessPrimeira = await bater('tras', 6);
  await fase('pedestre-primeira', async () => { await dormir(2500); });
  await foto('6-pedestre-primeira.png');
  await dormir(1000);
  resultado.final = JSON.parse(await avaliar(`JSON.stringify((()=>{const s=window.__ALL_SAINTS__?.snapshot?.();
    return {modo:s?.cameraMode?.mode,grounded:s?.player?.grounded,falls:s?.player?.falls,
      fonte:s?.ruasAutorais?.fonte,batidaPedestre:s?.batidaPedestre??null,
      impacto:s?.cameraMode?.impacto??null,player:s?.player??null};})())`));
  const todos = {};
  for (const f of Object.values(resultado.fases)) for (const [k, e] of Object.entries(f?.extremos ?? {})) {
    const t = todos[k] ??= { min: e.min, max: e.max }; t.min = Math.min(t.min, e.min); t.max = Math.max(t.max, e.max); }
  resultado.camposCamera = Object.keys(todos).sort();
  resultado.extremosChave = Object.fromEntries(Object.entries(todos).filter(([k]) =>
    /impacto|trauma|bob|lean/i.test(k)));
  const rec = (n) => resultado.fases[n]?.extremos ?? {};
  const ultimoImp = (n) => resultado.fases[n]?.ultimo?.cm?.impacto ?? null;
  const peDe = (n) => resultado.fases[n]?.ultimo?.player?.feet ?? null;
  const peBase = peDe('base-terceira');
  const deslocPe = (n) => { const pe = peDe(n); return pe && peBase
    ? Math.round(Math.hypot(pe[0]-peBase[0], pe[2]-peBase[2]) * 1000) / 1000 : null; };
  resultado.resumo16 = {
    harnessTras: resultado.harnessTras, harnessLado: resultado.harnessLado,
    harnessPrimeira: resultado.harnessPrimeira,
    pedestreTras: rec('pedestre-tras')['cm.impacto.impactosRecebidosPedestre']?.max ?? null,
    pedestreLado: rec('pedestre-lado')['cm.impacto.impactosRecebidosPedestre']?.max ?? null,
    pedestrePrimeira: rec('pedestre-primeira')['cm.impacto.impactosRecebidosPedestre']?.max ?? null,
    traumaMaxTras: rec('pedestre-tras')['cm.impacto.trauma']?.max ?? null,
    traumaMaxLado: rec('pedestre-lado')['cm.impacto.trauma']?.max ?? null,
    traumaMaxPrimeira: rec('pedestre-primeira')['cm.impacto.trauma']?.max ?? null,
    impulsoMaxTras: rec('pedestre-tras')['cm.impacto.impulso']?.max ?? null,
    trancoMaxTras: rec('pedestre-tras')['cm.impacto.deslocDirecional']?.max ?? null,
    ultimoImpactoTras: ultimoImp('pedestre-tras'),
    ultimoImpactoPrimeira: ultimoImp('pedestre-primeira'),
    batidaPedestreFinal: resultado.final?.batidaPedestre ?? null,
    deslocamentoPeTrasM: deslocPe('pedestre-tras'),
    deslocamentoPePrimeiraM: deslocPe('pedestre-primeira'),
  };
  resultado.ok = Boolean(resultado.boot?.fonte === 'rede' && resultado.excecoes.length === 0
    && (resultado.resumo16.pedestreTras ?? 0) >= 1
    && (resultado.resumo16.pedestreLado ?? 0) >= 2
    // contador do nucleo zera na troca de modo (ir reinicia impacto):
    // na 1a pessoa conta 1 de novo; o total e do detector (eventos)
    && (resultado.resumo16.pedestrePrimeira ?? 0) >= 1
    && (resultado.resumo16.batidaPedestreFinal?.eventos ?? 0) >= 3
    && (resultado.resumo16.traumaMaxTras ?? 0) > 0.15
    && (resultado.resumo16.deslocamentoPePrimeiraM ?? 99) < 0.5);
  gravar();
  console.log(JSON.stringify({ ok: resultado.ok, boot: resultado.boot,
    fases: Object.fromEntries(Object.entries(resultado.fases).map(([n, f]) => [n,
      { amostras: f?.amostras, modos: f?.modos }])),
    resumo16: resultado.resumo16, extremosChave: resultado.extremosChave, final: resultado.final,
    console: resultado.console, excecoes: resultado.excecoes }, null, 2));
  ws.close();
}
main().catch((e) => { resultado.erro = String(e?.stack ?? e); gravar(); console.error(resultado.erro); process.exitCode = 1; })
  .finally(async () => { await dormir(500); for (const f of filhos) { try { f.kill(); } catch {} } });
