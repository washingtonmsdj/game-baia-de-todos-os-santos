// Smoke Gates D-E (performance/streaming + agua), via Chrome CDP + Vite.
// Uso: TARGET_URL='http://127.0.0.1:5173/?water=1' node runtime-smoke-gates-de.mjs
// Gate E exige ?water=1; sem isso ele reprova de proposito (nao finge agua).
// Tetos D calibraveis: GATE_D_MIN_FPS, GATE_D_MAX_CALLS, GATE_D_MAX_TRIANGLES.
import { evaluateGateD, evaluateGateE } from './gates-de-core.mjs';
const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9223/json';
const targetUrl = process.env.TARGET_URL ?? 'http://127.0.0.1:5173/?water=1';
const pages = await (await fetch(endpoint)).json();
const page = pages.find((i) => i.type === 'page' && i.url.startsWith(targetUrl.split('?')[0]));
if (!page) throw new Error(`Bay of All Saints page not found at ${targetUrl}`);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, fail) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', fail, { once: true }); });
let nextId = 1; const pending = new Map(); const consoleErrors = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params?.exceptionDetails?.text ?? 'exception');
  if (m.method === 'Log.entryAdded' && m.params?.entry?.level === 'error') consoleErrors.push(m.params.entry.text);
  if (!m.id || !pending.has(m.id)) return;
  const h = pending.get(m.id); pending.delete(m.id);
  m.error ? h.reject(new Error(JSON.stringify(m.error))) : h.resolve(m.result);
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
});
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text ?? 'runtime evaluation failed');
  return r.result.value;
}
await send('Runtime.enable'); await send('Log.enable');
let ready = false;
const readyTimeoutMs = Number(process.env.SMOKE_READY_TIMEOUT_MS ?? 120000);
for (let i = 0; i < Math.ceil(readyTimeoutMs / 250); i++) {
  ready = await evaluate(`window.__ALL_SAINTS__?.version==='urban-slice-v1'&&Boolean(window.__ALL_SAINTS__?.snapshot)`);
  if (ready) break;
  await new Promise((r) => setTimeout(r, 250));
}
if (!ready) throw new Error('runtime urban-slice-v1 not ready (runtime.json gerado? Vite de pe?)');

// Gate D: 8 amostras em ~4 s reais de render (fps do snapshot e janela de 1 s).
const samples = [];
for (let i = 0; i < 8; i++) {
  samples.push(await evaluate(`window.__ALL_SAINTS__.snapshot()`));
  await new Promise((r) => setTimeout(r, 500));
}
const gateD = evaluateGateD(samples, {
  minFpsMedian: Number(process.env.GATE_D_MIN_FPS ?? 24),
  maxCalls: Number(process.env.GATE_D_MAX_CALLS ?? 600),
  maxTriangles: Number(process.env.GATE_D_MAX_TRIANGLES ?? 2_500_000),
});

// Gate E: nivel/contrato, query de superficie em grade sobre a baia, uTime vivo.
const waterProbe = await evaluate(`(()=>{
  const a=window.__ALL_SAINTS__, s=a.snapshot();
  const heights=[];
  const sample=a.waterRuntime?.sampleWaterHeight??a.waterApi?.sampleWaterHeight;
  if(sample){
    for(const x of [-1200,-900,-600,-400]) for(const z of [-1000,-300,300,800])
      heights.push(sample(x,z,1.7));
  }
  return {water:s.water, heights, uTime:a.waterRuntime?.mesh?.material?.uniforms?.uTime?.value ?? a.water?.material?.uniforms?.uTime?.value ?? null,
          terrainReview:a.config?.status==='terrain_review'};
})()`);
await new Promise((r) => setTimeout(r, 700));
const uTimeLater = await evaluate(`(window.__ALL_SAINTS__.waterRuntime?.mesh?.material?.uniforms?.uTime?.value ?? window.__ALL_SAINTS__.water?.material?.uniforms?.uTime?.value) ?? null`);
const timeAdvanced = (waterProbe.uTime === null || uTimeLater === null) ? null : uTimeLater > waterProbe.uTime;
const gateE = evaluateGateE(waterProbe.water, waterProbe.heights, timeAdvanced);

const ok = gateD.ok && gateE.ok && consoleErrors.length === 0;
console.log(JSON.stringify({
  ok, gates: ['D', 'E'], version: 'urban-slice-v1',
  terrainReview: waterProbe.terrainReview, gateD, gateE,
  streaming: samples.at(-1)?.streaming ?? null, consoleErrors,
}, null, 2));
ws.close();
if (!ok) process.exit(1);
