// Teste real dos modos de câmera (Chrome via CDP + Vite). Saída: JSON + capturas.
//   CDP_ENDPOINT=http://127.0.0.1:9223/json BASE_URL=http://127.0.0.1:5173 OUT_DIR=...
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9223/json';
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const outDir = process.env.OUT_DIR ?? '../../artifacts/camera-modos-live';
mkdirSync(outDir, {recursive: true});
const created = await (await fetch(endpoint.replace(/\/json$/, '/json/new?') + encodeURIComponent(`${base}/camera-modos-lab.html`), {method: 'PUT'})).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
await new Promise((ok, fail) => { ws.addEventListener('open', ok, {once: true}); ws.addEventListener('error', fail, {once: true}); });
let id = 1; const pending = new Map(); const errors = [];
ws.addEventListener('message', ev => { const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params?.exceptionDetails?.exception?.description ?? m.params?.exceptionDetails?.text);
  if (m.id && pending.has(m.id)) { const h = pending.get(m.id); pending.delete(m.id); m.error ? h.rej(new Error(JSON.stringify(m.error))) : h.res(m.result); } });
const send = (method, params = {}) => new Promise((res, rej) => { const k = id++; pending.set(k, {res, rej}); ws.send(JSON.stringify({id: k, method, params})); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', {expression: expr, returnByValue: true, awaitPromise: true, timeout: 600000}); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 720, deviceScaleFactor: 1, mobile: false});
for (let i = 0; i < 300; i++) { if (await ev('!!window.__CAM_LAB_READY__')) break; if (errors.length) throw new Error(errors.join('|')); await new Promise(r => setTimeout(r, 1000)); }
const shot = async (f) => { await ev('window.__CAM_LAB__.render()'); const r = await send('Page.captureScreenshot', {format: 'png'}); writeFileSync(join(outDir, f), Buffer.from(r.data, 'base64')); return f; };
const R = {capturas: {}, modos: {}};
const L = 'window.__CAM_LAB__';
R.spawn = await ev(`${L}.spawn`);
// 1) padrão ao abrir = top-down; ciclo C pelos 3 modos, 3 s em cada
await ev(`${L}.passo(120)`); R.padrao = await ev(`${L}.info()`);
R.capturas.topdown = await shot('1-top-down.png');
for (const modo of ['terceira-pessoa', 'primeira-pessoa', 'top-down']) {
  await ev(`${L}.cam.cycle(${L}.player.feet)`); await ev(`${L}.passo(90)`);
  const i = await ev(`${L}.info()`); R.modos[modo] = {...i, livre: await ev(`${L}.cameraLivre()`)};
  R.capturas[modo] = await shot(`2-${modo}.png`);
}
await ev(`${L}.teleport(${L}.spawn)`);
// 2) andando em cada modo (sem queda, câmera livre, W anda para onde a câmera olha)
await ev(`${L}.set('terceira-pessoa'); ${L}.passo(60)`);
R.andar_tp = await ev(`${L}.andar(8)`);
R.capturas.tp_andando = await shot('3-tp-andando.png');
await ev(`${L}.camera.rotation.set(-.28, ${L}.camera.rotation.y + Math.PI / 2, 0); ${L}.passo(20)`);
R.andar_tp_giro = await ev(`${L}.andar(6)`);
await ev(`${L}.set('primeira-pessoa'); ${L}.passo(30)`); R.andar_fp = await ev(`${L}.andar(6)`);
await ev(`${L}.set('top-down'); ${L}.passo(30)`); R.andar_td = await ev(`${L}.andar(6)`);
// 3) encostado em parede/prédio: andar de costas contra a geometria e girar a câmera 360°
await ev(`${L}.set('terceira-pessoa'); ${L}.passo(60)`);
const giro = [];
for (let k = 0; k < 12; k++) { await ev(`${L}.camera.rotation.set(-.2, ${k} * Math.PI / 6, 0); ${L}.passo(40)`); giro.push(await ev(`(() => { const l = ${L}.cameraLivre(); return {...l, colidiu: ${L}.cam.snapshot().colidiu, efetiva: ${L}.cam.snapshot().distanciaEfetiva}; })()`)); }
R.giro360 = giro;
await ev(`${L}.camera.rotation.set(-.2, 0, 0); ${L}.passo(60)`); R.capturas.tp_giro = await shot('4-tp-parado.png');
// 4) pontos de aperto: becos/escadas do slice (spawn, cruzamento, 3 pontos do corredor)
const cfg = await (await fetch(`${base}/data/urban_slice.json`)).json();
const pts = {spawn: cfg.spawn, cruzamento: cfg.junction, faixa_a: cfg.crossing.points[0], faixa_b: cfg.crossing.points[1]};
R.pontos = {};
for (const [nome, p] of Object.entries(pts)) {
  await ev(`${L}.set('terceira-pessoa'); ${L}.teleport(${JSON.stringify(p)}); ${L}.passo(90)`);
  const v = []; let colidiu = 0, bloq = 0, minD = 1e9;
  for (let k = 0; k < 24; k++) {
    const g = await ev(`(() => { ${L}.camera.rotation.set(-.2, ${k} * Math.PI / 12, 0); ${L}.passo(45); const l = ${L}.cameraLivre(); return {...l, colidiu: ${L}.cam.snapshot().colidiu, ate: ${L}.cam.snapshot().distanciaEfetiva}; })()`);
    if (g.colidiu) colidiu++; if (g.bloqueio) bloq++; minD = Math.min(minD, g.dist);
  }
  R.pontos[nome] = {direcoes: 24, camera_encurtou_em: colidiu, bloqueios: bloq, distancia_min_m: +minD.toFixed(3)};
  if (nome === 'cruzamento') { await ev(`${L}.camera.rotation.set(-.28, 0.5, 0); ${L}.passo(60)`); R.capturas.tp_cruzamento = await shot('5-tp-cruzamento.png'); }
}
R.erros = errors;
const colidiuAlgum = giro.some(g => g.colidiu);
R.resumo = {
  padrao_top_down: R.padrao.modo === 'top-down',
  ciclo: Object.keys(R.modos).join(' → '),
  camera_livre_3a_pessoa: !R.modos['terceira-pessoa'].livre.bloqueio,
  pontos_de_aperto: R.pontos,
  tp_andar: `${R.andar_tp.metros} m, ${R.andar_tp.quedas} quedas, ${R.andar_tp.bloqueios}/${R.andar_tp.quadros} quadros com câmera bloqueada`,
  tp_andar_giro: `${R.andar_tp_giro.metros} m, ${R.andar_tp_giro.quedas} quedas, ${R.andar_tp_giro.bloqueios} bloqueios`,
  w_anda_para_onde_a_camera_olha: {tp: R.andar_tp.dotMedio, tp_giro: R.andar_tp_giro.dotMedio, fp: R.andar_fp.dotMedio, td: R.andar_td.dotMedio},
  giro360_bloqueios: giro.filter(g => g.bloqueio).length, giro360_camera_encurtou: colidiuAlgum,
  erros: errors.length,
};
writeFileSync(join(outDir, 'camera-modos-live-report.json'), JSON.stringify(R, null, 1));
console.log(JSON.stringify(R.resumo, null, 1));
await fetch(endpoint.replace(/\/json$/, '/json/close/') + created.id);
process.exit(errors.length ? 2 : 0);
