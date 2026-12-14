// Smoke vivo das ruas autorais (candidata) — antes × depois, mesmo ponto de vista.
// Padrão dos smokes do repo: Chrome via CDP + Vite já rodando.
//   CDP_ENDPOINT=http://127.0.0.1:9223/json  BASE_URL=http://127.0.0.1:5173
//   OUT_DIR=../../artifacts/authored-streets-smoke   (gitignored)
// Mede: draw calls/triângulos do frame, FPS (relativo à máquina), spawn,
// caminhada pela calçada + travessia, descer/subir meio-fio fora da faixa,
// volta de carro no corredor. Sem queda, sem entrar em footprint, sem
// ficar preso. Reprova com código 2.
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9223/json';
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const outDir = process.env.OUT_DIR ?? '../../artifacts/authored-streets-smoke';
mkdirSync(outDir, {recursive: true});

async function openPage(url) {
  const created = await (await fetch(endpoint.replace(/\/json$/, '/json/new?') + encodeURI(url), {method: 'PUT'})).json();
  const ws = new WebSocket(created.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.addEventListener('open', ok, {once: true}); ws.addEventListener('error', fail, {once: true}); });
  let id = 1; const pending = new Map(); const errors = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params?.exceptionDetails?.exception?.description ?? m.params?.exceptionDetails?.text);
    // favicon.ico ausente no laboratório não é erro de boot
    if (m.method === 'Log.entryAdded' && m.params?.entry?.level === 'error' && !/favicon\.ico/.test(m.params.entry.url ?? '')) errors.push(m.params.entry.text);
    if (m.id && pending.has(m.id)) { const h = pending.get(m.id); pending.delete(m.id); m.error ? h.rej(new Error(JSON.stringify(m.error))) : h.res(m.result); }
  });
  const send = (method, params = {}) => new Promise((res, rej) => { const k = id++; pending.set(k, {res, rej}); ws.send(JSON.stringify({id: k, method, params})); });
  const evaluate = async (expr) => { const r = await send('Runtime.evaluate', {expression: expr, returnByValue: true, awaitPromise: true}); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 720, deviceScaleFactor: 1, mobile: false});
  return {ws, send, evaluate, errors, targetId: created.id};
}
async function waitReady(p, ms = 300000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await p.evaluate('!!window.__STREETS_LAB_READY__')) return true;
    if (p.errors.length) throw new Error('erro no boot: ' + p.errors.join(' | '));
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error('timeout de boot');
}
async function shot(p, file) {
  const r = await p.send('Page.captureScreenshot', {format: 'png'});
  writeFileSync(join(outDir, file), Buffer.from(r.data, 'base64'));
  return file;
}

// pontos de vista fixos, derivados do dado autoral (mesmos nos dois modos)
const VIEW_EXPR = `(() => {
  const L = window.__STREETS_LAB__;
  return fetch('/data/authored-streets/chile-ajuda-vassouras.json').then(r => r.json()).then(doc => {
    const nav = new Map(doc.navigation.nodes.map(n => [n.id, n]));
    const ch = 'chain:way-231091547-seg-4..way-231091547-seg-6';
    const left = doc.navigation.nodes.filter(n => n.id.startsWith('sw:' + ch + '|left|')).sort((a,b)=>parseFloat(a.id.split('|').pop())-parseFloat(b.id.split('|').pop()));
    const a = left[1].position, b = left[left.length - 1].position;
    const j = doc.junctions.find(x => x.node_id === '34592721');
    const rn = doc.junctions;
    return {
      calcada: {pos: [a[0], a[1] + 1.65, a[2]], target: [b[0], b[1] + 1.2, b[2]]},
      aereo: {pos: [-23.46 + 26, 66.2 + 28, 99.9 + 22], target: [-23.46 + 6, 66.4, 99.9 - 8]},
      cruzamento: {pos: [-23.46 - 9, 66.2 + 3.2, 99.9 + 12], target: [-23.46 + 6, 66.4, 99.9 - 6]},
    };
  });
})()`;

const report = {schema: 'boas/authored-streets-smoke-v1', base, date: new Date().toISOString(), modes: {}, gates: {}};
for (const mode of ['before', 'after']) {
  const p = await openPage(`${base}/authored-streets-lab.html?mode=${mode}`);
  await waitReady(p);
  const views = await p.evaluate(VIEW_EXPR);
  const r = {load_ms: await p.evaluate('window.__STREETS_LAB__.loadMs'), views: {}, errors: p.errors};
  r.scene_triangles = await p.evaluate('window.__STREETS_LAB__.sceneTriangles()');
  r.streets = await p.evaluate('window.__STREETS_LAB__.streets');
  r.recorte = await p.evaluate('window.__STREETS_LAB__.recorte');
  r.aplicado = await p.evaluate('window.__STREETS_LAB__.aplicado');
  for (const [name, v] of (process.env.SKIP_VIEWS ? [] : Object.entries(views))) {
    const frame = await p.evaluate(`window.__STREETS_LAB__.setView(${JSON.stringify(v.pos)}, ${JSON.stringify(v.target)})`);
    const fps = await p.evaluate(`window.__STREETS_LAB__.fps(${Number(process.env.FPS_FRAMES ?? 5)})`);
    r.views[name] = {camera: v, draw_calls: frame.calls, triangles: frame.triangles, context_lost: frame.contextLost, ...fps,
      screenshot: await shot(p, `${mode}-${name}.png`)};
  }
  r.walk = await p.evaluate('window.__STREETS_LAB__.walkSmoke()');
  r.drive = await p.evaluate('window.__STREETS_LAB__.driveSmoke()');
  report.modes[mode] = r;
  p.ws.close();
  await fetch(endpoint.replace(/\/json$/, '/json/close/') + p.targetId).catch(() => {});
}
const a = report.modes.after;
const w = a.walk.sidewalkAndCross;
report.gates = {
  boot_sem_erro: a.errors.length === 0,
  caminhada_completa: w.complete && !w.stuck,
  sem_queda: w.falls === 0 && a.walk.curbDown.falls === 0 && a.walk.curbUp.falls === 0,
  sem_atravessar_footprint: w.wallHits === 0,
  meio_fio_desce_e_sobe: a.walk.curbDown.complete && a.walk.curbUp.complete && !a.walk.curbDown.stuck && !a.walk.curbUp.stuck,
  travessia_sem_degrau: w.maxDyFrame < 0.12,
  volta_de_carro: a.drive.ok,
  carro_rodas_na_pista_pct: a.drive.wheel_samples ? +(100 * (1 - a.drive.wheel_samples_off_road / a.drive.wheel_samples)).toFixed(2) : 0,
  draw_calls_delta_calcada: a.views.calcada ? a.views.calcada.draw_calls - report.modes.before.views.calcada.draw_calls : null,
};
report.passed = ['boot_sem_erro', 'caminhada_completa', 'sem_queda', 'sem_atravessar_footprint',
  'meio_fio_desce_e_sobe', 'travessia_sem_degrau', 'volta_de_carro'].every(k => report.gates[k]);
writeFileSync(join(outDir, 'smoke-report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({passed: report.passed, gates: report.gates}, null, 1));
process.exit(report.passed ? 0 : 2);
