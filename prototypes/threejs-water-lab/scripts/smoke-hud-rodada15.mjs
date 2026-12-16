// Smoke HUD/vida visual rodada 15 (agente 3): um boot so, mesmo
// enquadramento, foto dos 4 climas; sombra de contato dos props,
// copa por trecho e pocas so na chuva provados no snapshot, calls
// + sobreposicao por clima.
// Uso: node scripts/smoke-hud-rodada15.mjs [--porta 5345 --cdp 9445]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const PORTA = Number(opt('--porta', 5345)), CDP = Number(opt('--cdp', 9445));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(LAB, 'artifacts', 'hud-agente3-rodada15');
const URL_JOGO = `http://127.0.0.1:${PORTA}/?ruas=1&vehicle=1&water=1&audio=1`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), url: URL_JOGO, console: [], excecoes: [], ok: false, erro: null, climas: {} };
const filhos = [];
async function esperarHttp(url, ms) { const fim = Date.now() + ms;
  while (Date.now() < fim) { try { const r = await fetch(url); if (r.ok) return r; } catch {} await dormir(500); }
  throw new Error(`timeout esperando ${url}`); }
function acharChrome() { return ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe')].find((c) => existsSync(c)); }
async function main() {
  const vite = spawn(process.execPath, [join(LAB, 'node_modules', 'vite', 'bin', 'vite.js'),
    '--port', String(PORTA), '--strictPort', '--host', '127.0.0.1'], { cwd: LAB, stdio: 'ignore' });
  filhos.push(vite); await esperarHttp(`http://127.0.0.1:${PORTA}/`, 60000);
  const chrome = spawn(acharChrome(), ['--headless=new', `--remote-debugging-port=${CDP}`,
    `--user-data-dir=${join(process.env.TEMP ?? LAB, `bay-hud3r15-${CDP}`)}`, '--no-first-run',
    '--disable-gpu', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
  filhos.push(chrome);
  const lista = await (await esperarHttp(`http://127.0.0.1:${CDP}/json/list`, 30000)).json();
  const pagina = lista.find((t) => t.type === 'page');
  const ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pendentes = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data);
    if (m.id && pendentes.has(m.id)) { pendentes.get(m.id)(m); pendentes.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      resultado.console.push((m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300));
    if (m.method === 'Runtime.exceptionThrown')
      resultado.excecoes.push(String(m.params.exceptionDetails?.exception?.description ?? '').slice(0, 300)); };
  const cdp = (method, params = {}, timeoutMs = 30000) => Promise.race([
    new Promise((r) => { const i = ++id; pendentes.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }),
    dormir(timeoutMs).then(() => { throw new Error(`timeout CDP ${method}`); })]);
  const avaliar = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true });
    const v = r.result?.result?.value; return v ? JSON.parse(v) : null; };
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  const t0 = Date.now(); await cdp('Page.navigate', { url: URL_JOGO }, 120000);
  const expr = `JSON.stringify((()=>{const a=window.__ALL_SAINTS__;const s=a?.snapshot?.()??null;
    const ids=['minimapa-corredor','bussola-marcos','objetivo-tutorial','runtime-hud'];
    const visiveis=ids.map(id=>{const el=document.getElementById(id);if(!el)return null;
      const r=el.getBoundingClientRect();const cs=getComputedStyle(el);
      return {id,hidden:el.hidden,display:cs.display,x:r.x,y:r.y,w:r.width,h:r.height};})
      .filter(p=>p&&!p.hidden&&p.display!=='none'&&p.w>0&&p.h>0);
    const sobreposicoes=[];
    for(let i=0;i<visiveis.length;i++)for(let j=i+1;j<visiveis.length;j++){
      const A=visiveis[i],B=visiveis[j];
      const ox=Math.min(A.x+A.w,B.x+B.w)-Math.max(A.x,B.x);
      const oy=Math.min(A.y+A.h,B.y+B.h)-Math.max(A.y,B.y);
      if(ox>2&&oy>2)sobreposicoes.push({a:A.id,b:B.id,ox:Math.round(ox),oy:Math.round(oy)});}
    const el=document.getElementById('tela-inicio');
    const botaoJogar=el?[...el.querySelectorAll('button')].find(b=>/jogar|continuar/i.test(b.textContent)&&!b.disabled):null;
    const rb=botaoJogar?.getBoundingClientRect();
    return {temJogo:!!a,grounded:s?.player?.grounded??null,falls:s?.player?.falls??null,
      posicao:s?.player?.position??null,cameraMode:s?.cameraMode?.mode??null,
      fonte:s?.ruasAutorais?.fonte??null,
      clima:s?.visualLife?.clima??null,chuvaPontos:s?.visualLife?.chuvaPontos??null,sombrasContato:s?.visualLife?.sombrasContato??null,sombraOpacidade:s?.visualLife?.sombraOpacidade??null,copasFamilias:s?.visualLife?.copasFamilias??null,pocasChuva:s?.visualLife?.pocasChuva??null,pocasVisiveis:s?.visualLife?.pocasVisiveis??null,reflexosMolhados:s?.visualLife?.reflexosMolhados??null,reflexosMolhadosPostes:s?.visualLife?.reflexosMolhadosPostes??null,reflexosMolhadosBalizadores:s?.visualLife?.reflexosMolhadosBalizadores??null,reflexosMolhadosVisiveis:s?.visualLife?.reflexosMolhadosVisiveis??null,reflexosMolhadosOpacidade:s?.visualLife?.reflexosMolhadosOpacidade??null,lampsComBraco:s?.visualLife?.lampsComBraco??null,bollardsTravessia:s?.visualLife?.bollardsTravessia??null,sombrasPredio:s?.visualLife?.sombrasPredio??null,sombrasPredioTotal:s?.visualLife?.sombrasPredioTotal??null,sombraPredioOpacidade:s?.visualLife?.sombraPredioOpacidade??null,superficiesMolhaveis:s?.visualLife?.superficiesMolhaveis??null,molhado:s?.visualLife?.molhado??null,asfaltoRoughness:s?.visualLife?.asfaltoRoughness??null,trees:s?.visualLife?.trees??null,lamps:s?.visualLife?.lamps??null,planters:s?.visualLife?.planters??null,bollards:s?.visualLife?.bollards??null,
      drawCallsEstimate:s?.visualLife?.drawCallsEstimate??null,
      climaAudio:s?.climaAudio??null,
      calls:s?.render?.calls??s?.render?.drawCalls??null,
      triangles:s?.render?.triangles??null,
      telaInicio:el?{hidden:el.hidden,display:getComputedStyle(el).display,
        jogar:rb?{x:rb.x+rb.width/2,y:rb.y+rb.height/2,texto:botaoJogar.textContent.trim()}:null}:null,
      sobreposicoes};})())`;
  let snap = null, clicouJogar = 0;
  while (Date.now() - t0 < 220000) { await dormir(2000);
    snap = await avaliar(expr);
    if (snap?.temJogo && snap.grounded === true
      && !(snap.telaInicio && !snap.telaInicio.hidden && snap.telaInicio.display !== 'none')) break;
    // Clique REAL (CDP) no Jogar: conta como gesto p/ o audio nascer.
    if (snap?.telaInicio?.jogar && !snap.telaInicio.hidden && snap.telaInicio.display !== 'none') {
      const { x, y } = snap.telaInicio.jogar;
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      clicouJogar++;
    } }
  resultado.clicouJogar = clicouJogar;
  resultado.bootMs = Date.now() - t0; resultado.inicial = snap;
  mkdirSync(DIR, { recursive: true });
  const gravarParcial = () => writeFileSync(join(DIR, 'rodada15.json'), JSON.stringify(resultado, null, 2));
  gravarParcial();
  // Gesto real apos o boot (Shift nao move o jogador): destrava o
  // audio como o primeiro toque/tecla do dono faria ao jogar.
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'ShiftLeft', key: 'Shift', windowsVirtualKeyCode: 16 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'ShiftLeft', key: 'Shift', windowsVirtualKeyCode: 16 });
  await dormir(3000); // streaming assenta um pouco p/ foto comparavel
  // Foto e evidencia, nao gate: timeout de screenshot sob saturacao
  // nao derruba o ok (rodada 15: estourou na foto final com todos os
  // dados ja coletados). Falha fica declarada em resultado.fotosFalhas.
  resultado.fotosFalhas = [];
  const foto = async (nome) => { try {
      const shot = await cdp('Page.captureScreenshot', { format: 'png' }, 60000);
      if (shot.result?.data) writeFileSync(join(DIR, nome), Buffer.from(shot.result.data, 'base64'));
      else resultado.fotosFalhas.push(`${nome}: sem data`);
    } catch (e) { resultado.fotosFalhas.push(`${nome}: ${e.message}`); } };
  const med = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const trocarClima = async (clima) => avaliar(`JSON.stringify((()=>{
    const sel=document.querySelector('#pause-menu [data-setting="clima"]');
    if(!sel)return {ok:false,motivo:'select clima ausente'};
    sel.value=${JSON.stringify(clima)};
    sel.dispatchEvent(new Event('change',{bubbles:true}));
    return {ok:true,valor:sel.value};})())`);
  for (const clima of ['dia', 'crepusculo', 'nevoa', 'chuva']) {
    resultado.climas[clima] = { troca: await trocarClima(clima) };
    await dormir(2200);
    const amostras = [];
    for (let i = 0; i < 3; i++) { await dormir(700); const v = await avaliar(expr); if (v) amostras.push(v); }
    const ultimo = amostras.at(-1) ?? {};
    resultado.climas[clima] = { ...resultado.climas[clima],
      clima: ultimo.clima, chuvaPontos: ultimo.chuvaPontos, sombrasContato: ultimo.sombrasContato, sombraOpacidade: ultimo.sombraOpacidade, copasFamilias: ultimo.copasFamilias, pocasChuva: ultimo.pocasChuva, pocasVisiveis: ultimo.pocasVisiveis, reflexosMolhados: ultimo.reflexosMolhados, reflexosMolhadosPostes: ultimo.reflexosMolhadosPostes, reflexosMolhadosBalizadores: ultimo.reflexosMolhadosBalizadores, reflexosMolhadosVisiveis: ultimo.reflexosMolhadosVisiveis, reflexosMolhadosOpacidade: ultimo.reflexosMolhadosOpacidade, lampsComBraco: ultimo.lampsComBraco, bollardsTravessia: ultimo.bollardsTravessia, sombrasPredio: ultimo.sombrasPredio, sombrasPredioTotal: ultimo.sombrasPredioTotal, sombraPredioOpacidade: ultimo.sombraPredioOpacidade, superficiesMolhaveis: ultimo.superficiesMolhaveis, molhado: ultimo.molhado, asfaltoRoughness: ultimo.asfaltoRoughness, props: { trees: ultimo.trees, lamps: ultimo.lamps, planters: ultimo.planters, bollards: ultimo.bollards },
      drawCallsEstimate: ultimo.drawCallsEstimate,
      climaAudio: ultimo.climaAudio, posicao: ultimo.posicao,
      cameraMode: ultimo.cameraMode, grounded: ultimo.grounded, falls: ultimo.falls,
      sobreposicoes: ultimo.sobreposicoes,
      callsMediana: med(amostras.map((a) => a.calls)),
      trianglesMediana: med(amostras.map((a) => a.triangles)) };
    await foto(`rodada15-${clima}.png`);
    gravarParcial();
  }
  // Mudo na chuva: checkbox real da pausa silencia; desmutar volta.
  const trocarMudo = async (valor) => avaliar(`JSON.stringify((()=>{
    const cb=document.querySelector('#pause-menu [data-setting="mudo"]');
    if(!cb)return {ok:false};
    cb.checked=${valor};
    cb.dispatchEvent(new Event('change',{bubbles:true}));
    return {ok:true,checked:cb.checked};})())`);
  resultado.mudo = { troca: await trocarMudo(true) };
  await dormir(1200); resultado.mudo.snapshot = (await avaliar(expr))?.climaAudio ?? null;
  resultado.desmudo = { troca: await trocarMudo(false) };
  await dormir(1200); resultado.desmudo.snapshot = (await avaliar(expr))?.climaAudio ?? null;
  // 800x600 na chuva: sobreposicao segue zero.
  await cdp('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
  await dormir(1500);
  resultado.apos800 = await avaliar(expr); gravarParcial();
  await foto('rodada15-chuva-800x600.png');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  resultado.voltaDia = { troca: await trocarClima('dia') };
  await dormir(1800); resultado.voltaDia.snapshot = await avaliar(expr); gravarParcial();
  await foto('rodada15-volta-dia.png');
  const c = resultado.climas;
  const pos0 = c.dia?.posicao ?? [0, 0, 0];
  const mesmaPosicao = (p) => Array.isArray(p)
    && Math.hypot(p[0] - pos0[0], p[1] - pos0[1], p[2] - pos0[2]) < 0.1; // settle da fisica = cm
  resultado.ok = Boolean(resultado.inicial?.fonte === 'rede'
    && resultado.console.length === 0 && resultado.excecoes.length === 0
    && ['dia', 'crepusculo', 'nevoa', 'chuva'].every((k) => c[k]?.clima === k
      && c[k]?.grounded === true && (c[k]?.sobreposicoes ?? [1]).length === 0
      && mesmaPosicao(c[k]?.posicao))
    && c.dia.chuvaPontos === 0 && c.crepusculo.chuvaPontos === 0
    && c.nevoa.chuvaPontos === 0 && c.chuva.chuvaPontos === 900
    && c.chuva.drawCallsEstimate === c.dia.drawCallsEstimate + 3
    && c.crepusculo.drawCallsEstimate === c.dia.drawCallsEstimate + 1
    && c.nevoa.drawCallsEstimate === c.dia.drawCallsEstimate + 1
    && c.dia.sombrasContato > 0 && c.dia.sombrasContato === (c.dia.props.trees + c.dia.props.lamps + c.dia.props.planters + c.dia.props.bollards)
    && c.dia.sombraOpacidade > c.chuva.sombraOpacidade
    && Object.keys(c.dia.copasFamilias ?? {}).length >= 2
    && Object.values(c.dia.copasFamilias ?? {}).reduce((a, b) => a + b, 0) === c.dia.props.trees
    && c.dia.pocasVisiveis === 0 && c.crepusculo.pocasVisiveis === 0 && c.nevoa.pocasVisiveis === 0
    && c.chuva.pocasChuva > 0 && c.chuva.pocasVisiveis === c.chuva.pocasChuva
    && c.dia.climaAudio?.estado === 'fora-da-chuva'
    && c.chuva.climaAudio?.enabled === true
    && c.chuva.climaAudio?.estado === 'tocando'
    && c.chuva.climaAudio?.ganhoAlvo > 0
    && resultado.mudo.snapshot?.estado === 'silenciado'
    && resultado.mudo.snapshot?.ganhoAlvo === 0
    && resultado.desmudo.snapshot?.estado === 'tocando'
    && c.dia.sombrasPredio > 0 && c.dia.sombrasPredio <= c.dia.sombrasPredioTotal
    && c.dia.sombraPredioOpacidade > c.chuva.sombraPredioOpacidade
    && c.dia.superficiesMolhaveis >= 3
    && c.dia.asfaltoRoughness > 0.8
    && c.chuva.asfaltoRoughness < c.dia.asfaltoRoughness * 0.6
    && c.nevoa.asfaltoRoughness < c.dia.asfaltoRoughness
    && c.nevoa.asfaltoRoughness > c.chuva.asfaltoRoughness
    && resultado.voltaDia.snapshot?.clima === 'dia'
    && Math.abs((resultado.voltaDia.snapshot?.asfaltoRoughness ?? 0) - c.dia.asfaltoRoughness) < 0.01
    && resultado.voltaDia.snapshot?.pocasVisiveis === 0
    && c.dia.reflexosMolhados > 0
    && c.dia.reflexosMolhados === c.dia.reflexosMolhadosPostes + c.dia.reflexosMolhadosBalizadores
    && c.dia.reflexosMolhadosPostes === c.dia.lampsComBraco
    && c.dia.reflexosMolhadosBalizadores === c.dia.bollardsTravessia
    && c.dia.reflexosMolhadosVisiveis === 0
    && c.crepusculo.reflexosMolhadosVisiveis === c.crepusculo.reflexosMolhados
    && c.nevoa.reflexosMolhadosVisiveis === c.nevoa.reflexosMolhados
    && c.chuva.reflexosMolhadosVisiveis === c.chuva.reflexosMolhados
    && c.dia.reflexosMolhadosOpacidade === 0
    && c.crepusculo.reflexosMolhadosOpacidade === 0.12
    && c.nevoa.reflexosMolhadosOpacidade === 0.06
    && c.chuva.reflexosMolhadosOpacidade === 0.24
    && resultado.voltaDia.snapshot?.reflexosMolhadosVisiveis === 0
    && resultado.voltaDia.snapshot?.reflexosMolhadosOpacidade === 0
    && (resultado.voltaDia.snapshot?.sobreposicoes ?? [1]).length === 0
    && (resultado.apos800?.sobreposicoes ?? [1]).length === 0);
  ws.close();
}
try { await main(); } catch (e) { resultado.erro = String(e?.message ?? e); }
for (const f of filhos) { try { if (f.pid) spawnSync('taskkill', ['/PID', String(f.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); } catch {} }
mkdirSync(DIR, { recursive: true });
writeFileSync(join(DIR, 'rodada15.json'), JSON.stringify(resultado, null, 2));
console.log(JSON.stringify({ ok: resultado.ok, bootMs: resultado.bootMs, erro: resultado.erro,
  clicouJogar: resultado.clicouJogar, climas: resultado.climas,
  mudo: resultado.mudo, desmudo: resultado.desmudo, voltaDia: resultado.voltaDia,
  sobreposicoes800: resultado.apos800?.sobreposicoes ?? null,
  console: resultado.console, excecoes: resultado.excecoes }, null, 2));
process.exit(resultado.ok ? 0 : 1);
