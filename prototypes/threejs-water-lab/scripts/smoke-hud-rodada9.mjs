// Smoke HUD/vida visual rodada 8 (agente 3): boot ?ruas=1 em porta propria,
// ciclo da tecla M (geral -> perto -> oculto -> geral), sobreposicao de
// paineis HUD, draw calls mediana, screenshots geral/perto comparaveis.
// Uso: node scripts/smoke-hud-rodada3.mjs --rotulo luz0 [--extra &luzvida=0.5]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const PORTA = Number(opt('--porta', 5339)), CDP = Number(opt('--cdp', 9439));
const ROTULO = opt('--rotulo', 'smoke'), EXTRA = opt('--extra', '&clima=chuva');
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(LAB, 'artifacts', 'hud-agente3-rodada9');
const URL_JOGO = `http://127.0.0.1:${PORTA}/?ruas=1&vehicle=1${EXTRA}`;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const resultado = { quando: new Date().toISOString(), rotulo: ROTULO, url: URL_JOGO, console: [], excecoes: [], ok: false, erro: null };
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
    `--user-data-dir=${join(process.env.TEMP ?? LAB, `bay-hud3r8-${CDP}`)}`, '--no-first-run',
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
    const paineis=ids.map(id=>{const el=document.getElementById(id);if(!el)return null;
      const r=el.getBoundingClientRect();const cs=getComputedStyle(el);
      return {id,hidden:el.hidden,display:cs.display,x:r.x,y:r.y,w:r.width,h:r.height};}).filter(Boolean);
    const visiveis=paineis.filter(p=>!p.hidden&&p.display!=='none'&&p.w>0&&p.h>0);
    const sobreposicoes=[];
    for(let i=0;i<visiveis.length;i++)for(let j=i+1;j<visiveis.length;j++){
      const A=visiveis[i],B=visiveis[j];
      const ox=Math.min(A.x+A.w,B.x+B.w)-Math.max(A.x,B.x);
      const oy=Math.min(A.y+A.h,B.y+B.h)-Math.max(A.y,B.y);
      if(ox>2&&oy>2)sobreposicoes.push({a:A.id,b:B.id,ox:Math.round(ox),oy:Math.round(oy)});}
    return {temJogo:!!a,grounded:s?.player?.grounded??null,falls:s?.player?.falls??null,
      fonte:s?.ruasAutorais?.fonte??null,fallback:s?.ruasAutorais?.fallback??null,
      visualLife:s?.visualLife??null,render:s?.render?{calls:s.render.calls??s.render.drawCalls??null,
      triangles:s.render.triangles??null,pixelRatio:s.render.pixelRatio,fps:s.render.fps}:null,
      cameraMode:s?.cameraMode?.mode??s?.cameraMode??null,
      minimapa:s?.minimapa?{fonte:s.minimapa.fonte,escopo:s.minimapa.escopo??null,
        modoZoom:s.minimapa.modoZoom??null,janelaM:s.minimapa.janelaM??null,
        segmentosRede:s.minimapa.segmentosRede??null,objetivo:s.minimapa.objetivo??null,
        datasetObjetivo:document.getElementById('minimapa-corredor')?.dataset?.objetivo??null,
        ruaAtual:s.minimapa.ruaAtual??null,ruaFonte:s.minimapa.ruaFonte??null,
        datasetRua:document.getElementById('minimapa-corredor')?.dataset?.ruaAtual??null,
        datasetRuaMotivo:document.getElementById('minimapa-corredor')?.dataset?.ruaMotivo??null,
        boundsVisao:s.minimapa.boundsVisao??null,pontosRede:s.minimapa.pontosRede??null,
        visible:s.minimapa.visible}:null,
      telaInicio:(()=>{const el=document.getElementById('tela-inicio');if(!el)return null;
        const cs=getComputedStyle(el);return {hidden:el.hidden,display:cs.display,
        botoes:[...el.querySelectorAll('button')].map(b=>b.textContent.trim()).slice(0,6)};})(),
      bussola:s?.bussola?{ruaAtual:s.bussola.ruaAtual??null,
        datasetRua:document.getElementById('bussola-marcos')?.dataset?.ruaAtual??null,
        datasetRuaMotivo:document.getElementById('bussola-marcos')?.dataset?.ruaMotivo??null,
        linhaRua:(()=>{const el=document.querySelector('[data-bussola-rua]');if(!el)return null;
          const r=el.getBoundingClientRect();const cs=getComputedStyle(el);
          return {texto:el.textContent,display:cs.display,w:r.width,h:r.height};})(),
        aria:document.getElementById('bussola-marcos')?.getAttribute('aria-label')??null}:null,
      objetivo:s?.objetivo?{ruaAtual:s.objetivo.ruaAtual??null,etapa:s.objetivo.etapa?.id??null,
        datasetRua:document.getElementById('objetivo-tutorial')?.dataset?.ruaAtual??null,
        datasetRuaMotivo:document.getElementById('objetivo-tutorial')?.dataset?.ruaMotivo??null,
        linhaRua:(()=>{const el=document.querySelector('[data-objetivo-rua]');if(!el)return null;
          const r=el.getBoundingClientRect();const cs=getComputedStyle(el);
          return {texto:el.textContent,display:cs.display,w:r.width,h:r.height};})(),
        aria:document.getElementById('objetivo-tutorial')?.getAttribute('aria-label')??null}:null,
      hudRuntimeTexto:document.getElementById('runtime-hud')?.textContent??null,
      tituloMinimapa:document.querySelector('.minimapa-titulo')?.textContent?.trim()??null,
      ariaMinimapa:document.querySelector('#minimapa-corredor')?.getAttribute('aria-label')??null,
      paineis,sobreposicoes};})())`;
  let snap = null, clicouJogar = 0;
  while (Date.now() - t0 < 200000) { await dormir(2000);
    snap = await avaliar(expr);
    if (snap?.temJogo && snap.grounded === true && snap.visualLife?.enabled
      && !(snap.telaInicio && !snap.telaInicio.hidden && snap.telaInicio.display !== 'none')) break;
    // Tela de inicio (agente 7): clica Jogar quando ela esta visivel.
    if (snap?.telaInicio && !snap.telaInicio.hidden && snap.telaInicio.display !== 'none') {
      const clicou = await avaliar(`JSON.stringify((()=>{const el=document.getElementById('tela-inicio');
        const b=[...el.querySelectorAll('button')].find(x=>/jogar/i.test(x.textContent)&&!x.disabled);
        if(b){b.click();return {clicou:b.textContent.trim()};}return {clicou:null};})())`);
      if (clicou?.clicou) clicouJogar++;
    } }
  resultado.clicouJogar = clicouJogar;
  resultado.bootMs = Date.now() - t0; resultado.snapshot = snap;
  mkdirSync(DIR, { recursive: true });
  const gravarParcial = () => writeFileSync(join(DIR, `${ROTULO}.json`),
    JSON.stringify(resultado, null, 2));
  gravarParcial();
  await dormir(2500);
  const amostras = [];
  for (let i = 0; i < 3; i++) { await dormir(1000); const v = await avaliar(expr); if (v) amostras.push(v); }
  const med = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  resultado.amostras = amostras.map((a) => a.render);
  resultado.renderMediana = { calls: med(amostras.map((a) => a.render?.calls)),
    triangles: med(amostras.map((a) => a.render?.triangles)) };
  if (amostras.length) resultado.snapshot = amostras[amostras.length - 1];
  mkdirSync(DIR, { recursive: true });
  const foto = async (nome) => { const shot = await cdp('Page.captureScreenshot', { format: 'png' });
    if (shot.result?.data) writeFileSync(join(DIR, nome), Buffer.from(shot.result.data, 'base64')); };
  await foto(`${ROTULO}-geral.png`);
  // Avanca a etapa 'olhar' andando 3m+ p/ o objetivo ter alvo (juncao)
  // e a seta/anel do minimapa aparecer com dado real.
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
  await dormir(6000);
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 });
  await dormir(1500);
  resultado.aposAndar = await avaliar(expr); gravarParcial();
  const exprLeve = `JSON.stringify((()=>{const s=window.__ALL_SAINTS__?.snapshot?.()??null;
    const el=document.getElementById('minimapa-corredor');
    const ids=['minimapa-corredor','bussola-marcos','objetivo-tutorial','runtime-hud'];
    const visiveis=ids.map(id=>{const e=document.getElementById(id);if(!e)return null;
      const r=e.getBoundingClientRect();const cs=getComputedStyle(e);
      return {id,hidden:e.hidden,display:cs.display,x:r.x,y:r.y,w:r.width,h:r.height};})
      .filter(p=>p&&!p.hidden&&p.display!=='none'&&p.w>0&&p.h>0);
    const sobreposicoes=[];
    for(let i=0;i<visiveis.length;i++)for(let j=i+1;j<visiveis.length;j++){
      const A=visiveis[i],B=visiveis[j];
      const ox=Math.min(A.x+A.w,B.x+B.w)-Math.max(A.x,B.x);
      const oy=Math.min(A.y+A.h,B.y+B.h)-Math.max(A.y,B.y);
      if(ox>2&&oy>2)sobreposicoes.push({a:A.id,b:B.id,ox:Math.round(ox),oy:Math.round(oy)});}
    return {minimapa:{modoZoom:el?.dataset?.modoZoom??null,visible:el?!el.hidden:null},
      telaInicio:(()=>{const el=document.getElementById('tela-inicio');if(!el)return null;
        const cs=getComputedStyle(el);return {hidden:el.hidden,display:cs.display,
        botoes:[...el.querySelectorAll('button')].map(b=>b.textContent.trim()).slice(0,6)};})(),
      objetivo:s?.objetivo?{ruaAtual:s.objetivo.ruaAtual??null,etapa:s.objetivo.etapa?.id??null,
        datasetRua:document.getElementById('objetivo-tutorial')?.dataset?.ruaAtual??null,
        datasetRuaMotivo:document.getElementById('objetivo-tutorial')?.dataset?.ruaMotivo??null,
        linhaRua:(()=>{const el=document.querySelector('[data-objetivo-rua]');if(!el)return null;
          const r=el.getBoundingClientRect();const cs=getComputedStyle(el);
          return {texto:el.textContent,display:cs.display,w:r.width,h:r.height};})(),
        aria:document.getElementById('objetivo-tutorial')?.getAttribute('aria-label')??null}:null,
      hudRuntimeTexto:document.getElementById('runtime-hud')?.textContent??null,
      tituloMinimapa:document.querySelector('.minimapa-titulo')?.textContent?.trim()??null,
      ariaMinimapa:el?.getAttribute('aria-label')??null,sobreposicoes};})())`;
  const teclaM = async () => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyM', key: 'm', windowsVirtualKeyCode: 77 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyM', key: 'm', windowsVirtualKeyCode: 77 });
    await dormir(900); return avaliar(exprLeve); };
  resultado.aposM1 = await teclaM(); gravarParcial();   // perto
  await foto(`${ROTULO}-perto.png`);
  resultado.aposM2 = await teclaM(); gravarParcial();   // oculto
  resultado.aposM3 = await teclaM(); gravarParcial();   // geral de novo
  // Janela menor: rua na bussola nao pode sobrepor painel em 800x600.
  await cdp('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
  await dormir(1500);
  resultado.apos800 = await avaliar(expr); gravarParcial();
  await foto(`${ROTULO}-800x600.png`);
  const s = resultado.snapshot ?? {};
  resultado.ok = Boolean(s.temJogo && s.fonte === 'rede' && s.grounded === true
    && resultado.console.length === 0 && resultado.excecoes.length === 0
    && resultado.aposM1?.minimapa?.modoZoom === 'perto'
    && resultado.aposM2?.minimapa?.visible === false
    && resultado.aposM3?.minimapa?.modoZoom === 'geral'
    && (s.sobreposicoes ?? []).length === 0
    && (resultado.aposM1?.sobreposicoes ?? []).length === 0
    && (s.minimapa?.segmentosRede ?? 0) > 100
    && (s.visualLife?.lampsComBraco ?? 0) > 0
    && (s.visualLife?.travessiasDetectadas ?? 0) > 0
    && (s.visualLife?.bollardsTravessia ?? 0) > 0
    && Boolean(s.minimapa?.ruaFonte && !String(s.minimapa.ruaFonte).startsWith('falhou'))
    && Boolean(s.minimapa?.ruaAtual?.nome || s.minimapa?.ruaAtual?.motivo)
    && Boolean(resultado.aposAndar?.minimapa?.objetivo)
    && Boolean(s.bussola?.ruaAtual?.nome)
    && s.bussola.ruaAtual.nome === s.minimapa?.ruaAtual?.nome
    && s.bussola.datasetRua === s.bussola.ruaAtual.nome
    && s.bussola.linhaRua?.texto === s.bussola.ruaAtual.nome
    && s.bussola.linhaRua?.display !== 'none' && s.bussola.linhaRua?.h > 0
    && ((s.visualLife?.bocasZebraConfirmadas ?? 0) + (s.visualLife?.bocasZebraSemPar ?? 0)) > 0
    && (s.visualLife?.bollardsBocaZebra ?? -1) === (s.visualLife?.bocasZebraConfirmadas ?? 0) * 2
    && Boolean(s.objetivo?.ruaAtual?.nome)
    && s.objetivo.ruaAtual.nome === s.minimapa?.ruaAtual?.nome
    && s.objetivo.datasetRua === s.objetivo.ruaAtual.nome
    && s.objetivo.linhaRua?.texto === `Rua atual: ${s.objetivo.ruaAtual.nome}`
    && s.objetivo.linhaRua?.display !== 'none' && s.objetivo.linhaRua?.h > 0
    && Boolean(s.hudRuntimeTexto?.includes(`rua ${s.objetivo.ruaAtual.nome} (nome candidato)`))
    && (s.visualLife?.bocasSemZebraConfirmadas ?? 0) > 0
    && (s.visualLife?.bocasSemZebraConfirmadas ?? 99) <= 24
    && (s.visualLife?.bollardsBocaSemZebra ?? -1) === (s.visualLife?.bocasSemZebraConfirmadas ?? 0) * 2
    && s.visualLife?.clima === 'chuva' && s.visualLife?.chuvaPontos === 900
    && (s.visualLife?.focoCorredorPontos ?? 0) > 0
    && (s.visualLife?.bocasSemZebraPertoCorredor ?? 0) > 0
    && (s.visualLife?.bocasSemZebraDistFocoMax ?? Infinity) < 1000
    && (resultado.apos800?.sobreposicoes ?? [1]).length === 0
    && resultado.apos800?.objetivo?.linhaRua?.texto === s.objetivo.linhaRua.texto
    && resultado.apos800?.bussola?.linhaRua?.texto === s.bussola.ruaAtual.nome);
  ws.close();
}
try { await main(); } catch (e) { resultado.erro = String(e?.message ?? e); }
for (const f of filhos) { try { if (f.pid) spawnSync('taskkill', ['/PID', String(f.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); } catch {} }
mkdirSync(DIR, { recursive: true });
writeFileSync(join(DIR, `${ROTULO}.json`), JSON.stringify(resultado, null, 2));
console.log(JSON.stringify({ ok: resultado.ok, bootMs: resultado.bootMs, erro: resultado.erro,
  renderMediana: resultado.renderMediana,
  visualLife: resultado.snapshot?.visualLife ?? null,
  minimapa: resultado.snapshot?.minimapa ?? null,
  aposM1: resultado.aposM1?.minimapa ?? null, tituloPerto: resultado.aposM1?.tituloMinimapa ?? null,
  aposM2visible: resultado.aposM2?.minimapa?.visible ?? null,
  aposM3: resultado.aposM3?.minimapa?.modoZoom ?? null,
  sobreposicoes: resultado.snapshot?.sobreposicoes ?? null,
  sobreposicoesPerto: resultado.aposM1?.sobreposicoes ?? null,
  bussola: resultado.snapshot?.bussola ?? null,
  objetivo: resultado.snapshot?.objetivo ?? null,
  sobreposicoes800: resultado.apos800?.sobreposicoes ?? null,
  paineis800: resultado.apos800?.paineis ?? null,
  console: resultado.console, excecoes: resultado.excecoes }, null, 2));
process.exit(resultado.ok ? 0 : 1);
