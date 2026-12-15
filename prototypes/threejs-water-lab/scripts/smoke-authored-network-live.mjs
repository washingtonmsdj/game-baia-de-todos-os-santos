// Teste real da rede autoral no runtime Three.js (Chrome via CDP + Vite).
// Antes × depois nos mesmos pontos de vista; depois: caminhadas com o
// UrbanPlayer + Rapier e voltas de carro com veiculoCore sobre a rede.
//   CDP_ENDPOINT=http://127.0.0.1:9223/json BASE_URL=http://127.0.0.1:5173
//   OUT_DIR=../../artifacts/authored-network-live  WALKS=16 DRIVES=16
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9223/json';
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const outDir = process.env.OUT_DIR ?? '../../artifacts/authored-network-live';
const WALKS = +(process.env.WALKS ?? 16), DRIVES = +(process.env.DRIVES ?? 16);
mkdirSync(outDir, {recursive: true});

async function openPage(url) {
  const created = await (await fetch(endpoint.replace(/\/json$/, '/json/new?') + encodeURIComponent(url), {method: 'PUT'})).json();
  const ws = new WebSocket(created.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.addEventListener('open', ok, {once: true}); ws.addEventListener('error', fail, {once: true}); });
  let id = 1; const pending = new Map(); const errors = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params?.exceptionDetails?.exception?.description ?? m.params?.exceptionDetails?.text);
    if (m.method === 'Log.entryAdded' && m.params?.entry?.level === 'error' && !/favicon\.ico/.test(m.params.entry.url ?? '')) errors.push(m.params.entry.text);
    if (m.id && pending.has(m.id)) { const h = pending.get(m.id); pending.delete(m.id); m.error ? h.rej(new Error(JSON.stringify(m.error))) : h.res(m.result); }
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const k = id++; pending.set(k, {res, rej}); ws.send(JSON.stringify({id: k, method, params})); });
  const evaluate = async (expr) => { const r = await send('Runtime.evaluate', {expression: expr, returnByValue: true, awaitPromise: true, timeout: 3600000}); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 720, deviceScaleFactor: 1, mobile: false});
  return {ws, send, evaluate, errors, targetId: created.id};
}
async function waitReady(p, ms = 900000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await p.evaluate('!!window.__NET_LAB_READY__')) return true;
    if (p.errors.length) throw new Error('erro no boot: ' + p.errors.join(' | '));
    await new Promise(r => setTimeout(r, 2000));
  }
  throw new Error('timeout de boot');
}
async function shot(p, file) {
  const r = await p.send('Page.captureScreenshot', {format: 'png'});
  writeFileSync(join(outDir, file), Buffer.from(r.data, 'base64')); return file;
}
// pontos de vista: centro de cada cruzamento = média dos pontos dos conectores
const ALVOS = [
  ['ladeira-praca-x-ajuda', '4007759718', 22, 12],
  ['largo-pelourinho', '991899860', 24, 14],
  ['cidade-baixa-pistas-encostadas', '7523817812', 26, 14],
  ['taboao', '3940312622', 24, 14],
];
const VIEW_EXPR = `fetch('/world/releases/authored-streets/mvp-network.json').then(r=>r.json()).then(doc=>{
  const out={};
  for (const [nome,node,dist,alt] of ${JSON.stringify(ALVOS)}) {
    const cs=doc.road_network.connectors.filter(c=>c.junction===node);
    const pts=cs.flatMap(c=>c.points); if(!pts.length) continue;
    const c=[0,1,2].map(i=>pts.reduce((a,p)=>a+p[i],0)/pts.length);
    out[nome]={pos:[c[0]+dist*0.7,c[1]+alt,c[2]+dist*0.7],alvo:c};
  }
  return out;})`;
const res = {modes: {}};
const t0 = Date.now();
for (const mode of ['before', 'after']) {
  const gateQ = (process.env.GATE ? `&gate=${process.env.GATE}` : '') + (process.env.FONTE ? `&fonte=${process.env.FONTE}` : '') +
    (process.env.RECORTE ? `&recorte=${process.env.RECORTE}` : '');
  const p = await openPage(`${base}/authored-network-lab.html?mode=${mode}${gateQ}${process.env.EXTRA_Q ?? ''}`);
  await waitReady(p);
  const r = {etapas: await p.evaluate('window.__NET_LAB__.etapas'), carga_pacote: await p.evaluate('window.__NET_LAB__.cargaPacote ?? null'),
    recorte_cidade: await p.evaluate('window.__NET_LAB__.recorte ?? null'), status_documento: await p.evaluate('window.__NET_LAB__.status'), gate_modo: process.env.GATE || 'validado', errors: p.errors, vistas: {}};
  const views = await p.evaluate(VIEW_EXPR);
  for (const [nome, v] of Object.entries(views)) {
    r.vistas[nome] = await p.evaluate(`window.__NET_LAB__.setView(${JSON.stringify(v.pos)}, ${JSON.stringify(v.alvo)})`);
    r.vistas[nome].arquivo = await shot(p, `${mode}-${nome}.png`);
  }
  r.fps = await p.evaluate('window.__NET_LAB__.fps(30)');
  if (mode === 'after') {
    // caminhadas entre pares do maior componente (semente fixa)
    r.walks = await p.evaluate(`(() => { const L=window.__NET_LAB__; const C=L.componente; let s=7;
      const rnd=()=>((s=(s*1664525+1013904223)>>>0)/4294967296); const out=[];
      for (let i=0;i<${WALKS};i++){ const a=C[Math.floor(rnd()*C.length)], b=C[Math.floor(rnd()*C.length)];
        const w=L.walk(a,b); out.push({de:a,para:b,...w}); }
      return out; })()`);
    r.drives = await p.evaluate(`(() => { const L=window.__NET_LAB__; let s=11;
      const rnd=()=>((s=(s*1664525+1013904223)>>>0)/4294967296); const out=[];
      for (let i=0;i<${DRIVES};i++){ const l=L.lanes[Math.floor(rnd()*L.lanes.length)]; out.push({faixa:l,...L.drive(l,14,i+1)}); }
      return out; })()`);
  }
  r.errors = p.errors;
  res.modes[mode] = r;
  await fetch(endpoint.replace(/\/json$/, '/json/close/') + p.targetId);
}
const A = res.modes.after;
const walksOk = A.walks.filter(w => w.completo && !w.quedas).length;
const drivesOk = A.drives.filter(d => d.completo).length;
res.resumo = {
  boot_sem_erro: !res.modes.before.errors.length && !A.errors.length,
  caminhadas: `${walksOk}/${A.walks.length}`, metros_andados: A.walks.reduce((a, w) => a + (w.metros_andados || 0), 0),
  quedas: A.walks.reduce((a, w) => a + (w.quedas || 0), 0), presos: A.walks.filter(w => w.preso).length,
  maior_salto_pedestre_m: Math.max(...A.walks.map(w => w.maxDyFrame || 0)),
  voltas_carro: `${drivesOk}/${A.drives.length}`, metros_dirigidos: A.drives.reduce((a, d) => a + d.metros, 0),
  maior_salto_carro_m: Math.max(...A.drives.map(d => d.maxDyPasso)),
  draw_calls: {antes: Object.values(res.modes.before.vistas).map(v => v.calls), depois: Object.values(A.vistas).map(v => v.calls)},
  fps: {antes: +res.modes.before.fps.fps.toFixed(1), depois: +A.fps.fps.toFixed(1)},
  duracao_s: Math.round((Date.now() - t0) / 1000),
};
writeFileSync(join(outDir, 'network-live-report.json'), JSON.stringify(res, null, 1));
console.log(JSON.stringify(res.resumo, null, 1));
process.exit(res.resumo.boot_sem_erro ? 0 : 2);
