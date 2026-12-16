// Smoke vivo rodada 17 (lane 1): shake de BARCO (impacto proprio
// macio a bordo) e ENTRADA NA AGUA (queda -> nado). Fases reais:
// teleporta o jogador acima da agua perto do barco e cai de verdade
// (gravidade + classifyPlayer reais); embarca com F real, navega
// com W real e o casco para — se o boatResolve nao parar o barco
// contra a costa/pier na janela, harness declarado congela
// waterRuntime.update com o barco em velocidade (o alvo para num
// quadro, mesmo sinal da colisao; nucleo/modos/main reais).
// Vite+Chrome headless portas proprias, ?autostart=1&water=1.
// Uso: node scripts/smoke-camera-r17.mjs [--porta 5317] [--cdp 9417]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const PORTA = Number(opt('--porta', 5317)), CDP = Number(opt('--cdp', 9417));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(LAB, 'artifacts', 'camera-r17');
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
  const perfil = join(process.env.TEMP ?? LAB, `bay-smoke-cam17-${CDP}`);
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
  const avaliarJson = async (e) => JSON.parse(await avaliar(`JSON.stringify(${e})`));
  const foto = async (nome) => { const r = await cdp('Page.captureScreenshot', { format: 'png' });
    if (r.result?.data) writeFileSync(join(DIR, nome), Buffer.from(r.result.data, 'base64')); return Boolean(r.result?.data); };
  mkdirSync(DIR, { recursive: true });
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  const VK = { KeyW: 87, KeyA: 65, KeyS: 83, KeyD: 68, KeyC: 67, KeyE: 69, KeyF: 70, KeyR: 82, Space: 32, ShiftLeft: 16 };
  const tecla = async (code, down) => cdp('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp',
    key: code === 'Space' ? ' ' : code === 'ShiftLeft' ? 'Shift' : code.slice(3).toLowerCase(),
    code, windowsVirtualKeyCode: VK[code], nativeVirtualKeyCode: VK[code] });
  const toque = async (code, ms = 250) => { await tecla(code, true); await dormir(ms); await tecla(code, false); };

  const t0 = Date.now();
  await cdp('Page.navigate', { url: `http://127.0.0.1:${PORTA}/?ruas=1&vehicle=1&traffic=1&water=1&autostart=1` });
  let boot = null;
  while (Date.now() - t0 < 150000) { await dormir(2000);
    const v = await avaliar(`JSON.stringify((()=>{const s=window.__ALL_SAINTS__?.snapshot?.();return s?{boot:s.boot?.status,grounded:s.player?.grounded,falls:s.player?.falls,fonte:s.ruasAutorais?.fonte,modo:s.cameraMode?.mode,agua:s.water?.mode,aboard:s.water?.aboard}:null;})())`);
    if (v) { const b = JSON.parse(v); if (b) { boot = b; if (boot.boot === 'pronto' && boot.grounded) break; } } }
  resultado.boot = { ...boot, emMs: Date.now() - t0 }; gravar();
  if (boot?.boot !== 'pronto') throw new Error(`boot nao pronto: ${JSON.stringify(boot)}`);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 360, button: 'left', clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 360, button: 'left', clickCount: 1 });
  await dormir(1000);

  // Amostrador: min/max de todo campo numerico dos snapshots de camera.
  await avaliar(`(()=>{window.__CAM17__={fase:null,dados:{}};
    const achatar=(o,p,out)=>{if(!o||typeof o!=='object')return;for(const[k,v]of Object.entries(o)){
      const c=p?p+'.'+k:k; if(typeof v==='number'&&isFinite(v))out[c]=v;
      else if(Array.isArray(v))v.forEach((n,i)=>{if(typeof n==='number'&&isFinite(n))out[c+'.'+i]=n;});
      else if(v&&typeof v==='object')achatar(v,c,out);}};
    window.__CAM17__.timer=setInterval(()=>{const C=window.__CAM17__;if(!C.fase)return;
      const a=window.__ALL_SAINTS__;if(!a)return;
      const d=C.dados[C.fase]??={amostras:0,modos:{},modosAgua:{},extremos:{}};
      d.amostras++; const cm=a.cameraModos?.snapshot?.()??{};
      d.modos[cm.mode]=(d.modos[cm.mode]??0)+1;
      const ma=a.waterRuntime?.mode??'sem-agua';
      d.modosAgua[ma]=(d.modosAgua[ma]??0)+1;
      const campos={}; achatar(cm,'cm',campos); achatar(a.topDown?.snapshot?.()??{},'td',campos);
      for(const[k,v]of Object.entries(campos)){const e=d.extremos[k]??={min:v,max:v};
        e.min=Math.min(e.min,v);e.max=Math.max(e.max,v);d.extremos[k]=e;}
      const bp=a.waterRuntime?.boatMesh?.position;
      d.ultimo={cm,agua:{mode:ma,aboard:a.waterRuntime?.aboard??null,
        boatPos:bp?[bp.x,bp.y,bp.z]:null,embark:a.waterRuntime?.embark??null,
        boatSpawn:a.waterRuntime?.boatSpawn??null},
        player:a.player?{feet:a.player.feet,grounded:a.player.grounded,falls:a.player.falls,velocityY:a.player.velocityY}:null};
    },100); return true;})()`);
  const fase = async (nome, fn) => { await avaliar(`window.__CAM17__.fase=${JSON.stringify(nome)}`);
    await fn(); await avaliar(`window.__CAM17__.fase=null`);
    let bruto = null;
    for (let t = 0; t < 5 && !bruto; t++) { bruto = await avaliar(`JSON.stringify(window.__CAM17__.dados[${JSON.stringify(nome)}]??null)`); if (!bruto) await dormir(1000); }
    resultado.fases[nome] = bruto ? JSON.parse(bruto) : null;
    gravar(); };
  const estado = () => avaliarJson(`(()=>{const a=window.__ALL_SAINTS__;const bp=a.waterRuntime?.boatMesh?.position;
    return {modoAgua:a.waterRuntime?.mode??null,aboard:a.waterRuntime?.aboard??null,
      boatPos:bp?[bp.x,bp.y,bp.z]:null,embark:a.waterRuntime?.embark??null,
      boatSpawn:a.waterRuntime?.boatSpawn??null,feet:a.player.feet.slice(),
      grounded:a.player.grounded,falls:a.player.falls,velocityY:a.player.velocityY,
      impacto:a.cameraModos.snapshot().impacto,modoCamera:a.cameraModos.snapshot().mode};})()`);
  const teleportar = (x, y, z) => avaliar(`(()=>{const a=window.__ALL_SAINTS__;
    a.player.physics.body.setTranslation({x:${x},y:${y},z:${z}},true);
    a.player.physics.body.setNextKinematicTranslation({x:${x},y:${y},z:${z}});
    a.player.velocityY=0; a.player.keys?.clear?.(); return true;})()`);

  await foto('1-top-down.png');
  await toque('KeyC'); await dormir(1500); await foto('2-terceira.png');
  resultado.antes = await estado(); gravar();

  // ENTRADA NA AGUA: cai de ~3,2 m acima da superficie perto do
  // barco; tenta offsets ate cair em agua de verdade (modo nado).
  resultado.tentativasEntrada = [];
  await fase('entrada-agua', async () => {
    const offsets = [[-14, 0], [0, -14], [-8, 0], [8, 0], [0, -8], [0, 8], [14, 0], [0, 14]];
    for (const [ox, oz] of offsets) {
      const bp = (await estado()).boatPos;
      if (!bp) break;
      const x = bp[0] + ox, z = bp[2] + oz;
      const sup = await avaliar(`window.__ALL_SAINTS__.waterRuntime.sampleWaterHeight(${x},${z})`);
      await teleportar(x, (sup ?? 0.35) + 5, z);
      await dormir(2600);
      const e = await estado();
      resultado.tentativasEntrada.push({ offset: [ox, oz], x, z, superficieY: sup,
        modoAgua: e.modoAgua, entradasAgua: e.impacto?.entradasAgua ?? null,
        ultimaEntradaVel: e.impacto?.ultimaEntradaVel ?? null, feet: e.feet, falls: e.falls });
      gravar();
      if ((e.impacto?.entradasAgua ?? 0) >= 1) break;
      await dormir(1800); // cooldown da entrada
    }
  });
  await foto('3-entrada-agua.png');

  // BARCO: teleporta p/ o barco, embarca com F real, navega com W.
  {
    // teleporta e embarca na hora, com retry: a logica de queda do
    // jogador reseta p/ o spawn se esperar a bordo do pier (achado
    // das execucoes 1-2, fora da lane de camera)
    for (let tent = 0; tent < 6; tent++) {
      const bp = (await estado()).boatPos;
      if (!bp) break;
      await teleportar(bp[0], bp[1] + 1.6, bp[2]);
      await dormir(150);
      await toque('KeyF', 200);
      await dormir(700);
      resultado.embarque = await estado();
      if (resultado.embarque.aboard) break;
    }
    gravar();
  }
  resultado.navegacao = [];
  await fase('barco-navegando', async () => {
    await tecla('KeyW', true);
    let anterior = (await estado()).boatPos, tAnt = Date.now();
    for (let i = 0; i < 6; i++) {
      await dormir(2000);
      const e = await estado(); const agora = Date.now();
      const bp = e.boatPos;
      const vel = bp && anterior
        ? Math.hypot(bp[0] - anterior[0], bp[2] - anterior[2]) / ((agora - tAnt) / 1000) : null;
      resultado.navegacao.push({ i, velDerivada: vel, boatPos: bp, modoAgua: e.modoAgua,
        impactosBarco: e.impacto?.impactosBarco ?? null, trauma: e.impacto?.trauma ?? null });
      gravar();
      anterior = bp; tAnt = agora;
      if ((e.impacto?.impactosBarco ?? 0) >= 1) break; // casco parou na costa
      if (vel !== null && vel >= 3.5 && i >= 1) break; // velocidade p/ harness
    }
    // harness declarado se o casco nao parou sozinho: congela o
    // update da agua com o barco em velocidade (alvo para num quadro)
    const e = await estado();
    await tecla('KeyW', false);
    if ((e.impacto?.impactosBarco ?? 0) < 1) {
      // congela agua + player: sem isso o WASD do UrbanPlayer move
      // os pes com o barco congelado e a gravidade derruba o corpo
      // a bordo (velocityY -20, pinado pelo runtime da agua)
      resultado.harnessBarco = 'congelar waterRuntime.update+player.update em velocidade';
      await avaliar(`(()=>{const a=window.__ALL_SAINTS__;
        a.__waterUpdateOriginal=a.waterRuntime.update;
        a.__playerUpdateOriginal=a.player.update;
        a.waterRuntime.update=()=>{}; a.player.update=()=>{}; return true;})()`);
      await dormir(2200);
      await avaliar(`(()=>{const a=window.__ALL_SAINTS__;
        if(a.__waterUpdateOriginal)a.waterRuntime.update=a.__waterUpdateOriginal;
        if(a.__playerUpdateOriginal)a.player.update=a.__playerUpdateOriginal;
        return true;})()`);
    } else resultado.harnessBarco = 'casco parou no boatResolve (natural)';
    await dormir(1200);
  });
  await foto('4-barco.png');
  await toque('KeyF', 300); await dormir(1500);

  resultado.final = await avaliarJson(`(()=>{const a=window.__ALL_SAINTS__;const s=a.snapshot?.();
    return {modo:s?.cameraMode?.mode,grounded:s?.player?.grounded,falls:s?.player?.falls,
      fonte:s?.ruasAutorais?.fonte,agua:s?.water??null,
      impacto:s?.cameraMode?.impacto??null,player:s?.player??null};})()`);
  const rec = (n) => resultado.fases[n]?.extremos ?? {};
  resultado.resumo17 = {
    tentativasEntrada: resultado.tentativasEntrada,
    entradasAgua: rec('entrada-agua')['cm.impacto.entradasAgua']?.max ?? null,
    ultimaEntradaVel: rec('entrada-agua')['cm.impacto.ultimaEntradaVel']?.max ?? null,
    traumaMaxEntrada: rec('entrada-agua')['cm.impacto.trauma']?.max ?? null,
    modosAguaEntrada: resultado.fases['entrada-agua']?.modosAgua ?? null,
    embarque: resultado.embarque ?? null,
    navegacao: resultado.navegacao,
    harnessBarco: resultado.harnessBarco ?? null,
    impactosBarco: rec('barco-navegando')['cm.impacto.impactosBarco']?.max ?? null,
    ultimoBarcoVel: rec('barco-navegando')['cm.impacto.ultimoBarcoVel']?.max ?? null,
    traumaMaxBarco: rec('barco-navegando')['cm.impacto.trauma']?.max ?? null,
    modosAguaBarco: resultado.fases['barco-navegando']?.modosAgua ?? null,
    impactoFinal: resultado.final?.impacto ?? null,
  };
  resultado.ok = Boolean(resultado.boot?.fonte === 'rede' && resultado.excecoes.length === 0
    && (resultado.resumo17.entradasAgua ?? 0) >= 1
    && (resultado.resumo17.traumaMaxEntrada ?? 0) > 0.1
    && (resultado.resumo17.impactosBarco ?? 0) >= 1
    && (resultado.resumo17.traumaMaxBarco ?? 0) > 0.08
    && (resultado.resumo17.modosAguaBarco?.BARCO ?? 0) > 0);
  gravar();
  console.log(JSON.stringify({ ok: resultado.ok, boot: resultado.boot,
    fases: Object.fromEntries(Object.entries(resultado.fases).map(([n, f]) =>
      [n, { amostras: f?.amostras, modos: f?.modos, modosAgua: f?.modosAgua }])),
    resumo17: resultado.resumo17, final: resultado.final,
    console: resultado.console, excecoes: resultado.excecoes }, null, 2));
  ws.close();
}
main().catch((e) => { resultado.erro = String(e?.stack ?? e); gravar(); console.error(resultado.erro); process.exitCode = 1; })
  .finally(async () => { await dormir(500); for (const f of filhos) { try { f.kill(); } catch {} } });
