// Smoke Gates A-C do runtime urbano atual (urban-slice-v1), via Chrome CDP + Vite.
// A: abre/assenta/reset. B: anda no chao. C: circulacao sem overlap/vermelho.
// Nao valida onibus/barco/nado: sistemas fora deste slice.
// Espera adaptativa: base 40s, estende so com progresso observavel (PC lento
// sob a onda nao reprova por relogio); stall/erro fatal reprova cedo.
import { configDoEnv, novoEstado, decidir, resumo } from './janela-adaptativa-core.mjs';
const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9223/json';
const targetUrl = process.env.TARGET_URL ?? 'http://127.0.0.1:5173/';
const pages = await (await fetch(endpoint)).json();
const page = pages.find((item) => item.type === 'page' && item.url.startsWith(targetUrl));
if (!page) throw new Error(`Bay of All Saints page not found at ${targetUrl}`);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, fail) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', fail, { once: true }); });
let nextId = 1; const pending = new Map(); const consoleErrors = [];
ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.method === 'Runtime.exceptionThrown') consoleErrors.push(message.params?.exceptionDetails?.text ?? 'exception');
  if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error') consoleErrors.push(message.params.entry.text);
  if (!message.id || !pending.has(message.id)) return;
  const h = pending.get(message.id); pending.delete(message.id);
  message.error ? h.reject(new Error(JSON.stringify(message.error))) : h.resolve(message.result);
});
function send(method, params = {}) { return new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function evaluate(expression) { const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? 'runtime evaluation failed'); return result.result.value; }
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
await send('Runtime.enable'); await send('Log.enable');
async function esperarRuntimeAdaptativo() {
  const cfg = configDoEnv(process.env);
  const estado = novoEstado(Date.now(), cfg);
  for (;;) {
    const amostra = await evaluate(`(()=>{const a=window.__ALL_SAINTS__;return{pronto:a?.version==='urban-slice-v1'&&Boolean(a?.snapshot),loading:document.querySelector('#loading')?.textContent??null,body:document.body?.innerText?.slice(0,500)??null,readyState:document.readyState,recursos:performance.getEntriesByType('resource').length,versao:a?.version??''}})()`);
    const agora = Date.now();
    const d = decidir(estado, amostra, agora, cfg);
    if (d.acao === 'pronto') return { ...resumo(estado, agora), motivo: d.motivo };
    if (d.acao === 'reprovar') throw new Error(`runtime urban-slice-v1 not ready (${d.motivo}; ${JSON.stringify({ ...resumo(estado, agora), loading: amostra.loading })})`);
    await new Promise((r) => setTimeout(r, d.pollMs));
  }
}
const espera = await esperarRuntimeAdaptativo();
const initial = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
assert(initial.cars?.length === 8, `Gate C: expected 8 cars, got ${initial.cars?.length}`);
assert(initial.pedestrians?.length === 6, `Gate C: expected 6 pedestrians, got ${initial.pedestrians?.length}`);
assert(initial.cars.every((car) => finite3(car.position)), 'Gate C: car position is not finite');
assert(finite3(initial.player?.position), 'Gate A: player spawn is not finite');
assert(initial.streaming && typeof initial.streaming === 'object', 'streaming stats missing');
assert(initial.source?.sha256, 'runtime source sha256 missing');
assert(initial.contextLost === false, 'WebGL context is lost');
const expectWater = new URL(targetUrl).searchParams.get('water') === '1';
assert(initial.water?.enabled === expectWater, `water.enabled=${initial.water?.enabled}, expected ${expectWater}`);
if (expectWater) { assert(Number.isFinite(initial.water.level), 'water level not finite'); assert(Number.isFinite(initial.water.heightAtPlayer), 'water.heightAtPlayer missing/not finite in snapshot'); assert(Math.abs(initial.water.heightAtPlayer - initial.water.level) <= 0.815 + 1e-6, 'water.heightAtPlayer outside wave band around level'); }
// Gate A: assenta no chao em ate 3s simulados, sem cair.
await evaluate(`(()=>{const a=window.__ALL_SAINTS__;a.reset();for(let i=0;i<180;i++){a.player.update(1/60);a.physics.world.step();}return true})()`);
const settled = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
assert(settled.player.grounded === true, 'Gate A: player did not settle grounded');
assert(settled.player.falls === 0, `Gate A: player fell at spawn (${settled.player.falls})`);
// Gate B: W por 2s simulados avanca >0,5m sem cair.
await evaluate(`(()=>{const a=window.__ALL_SAINTS__;a.player.keys.add('KeyW');for(let i=0;i<120;i++){a.player.update(1/60);a.physics.world.step();}a.player.keys.delete('KeyW');return true})()`);
const walked = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
assert(walked.player.distance > settled.player.distance + 0.5, `Gate B: walk distance did not advance (${settled.player.distance} -> ${walked.player.distance})`);
assert(walked.player.falls === 0, `Gate B: player fell while walking (${walked.player.falls})`);
// Gate C: 10s deterministicos de circulacao, sem overlap nem violacao de vermelho.
// Atualizacao direta prova a simulacao mesmo se a view estiver em terrain_review;
// o campo terrainReview no relatorio deixa esse bloqueio visivel, nao escondido.
const stepsBefore = walked.metrics.steps;
await evaluate(`(()=>{const a=window.__ALL_SAINTS__;for(let i=0;i<600;i++)a.simulation.update(1/60,a.player.feet);return true})()`);
const circulated = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
assert(circulated.metrics.steps > stepsBefore, 'Gate C: simulation did not advance');
assert(circulated.metrics.overlaps === 0, `Gate C: car overlaps: ${circulated.metrics.overlaps}`);
assert(circulated.metrics.redViolations === 0, `Gate C: red violations: ${circulated.metrics.redViolations}`);
await new Promise((r) => setTimeout(r, 1200));
const rendered = await evaluate(`window.__ALL_SAINTS__.snapshot()`);
assert(rendered.render.calls > 0 && rendered.render.triangles > 0, 'renderer produced no draw calls/triangles');
// Gate A (reset): volta ao spawn a menos de 1cm no plano XZ.
await evaluate(`window.__ALL_SAINTS__.reset()`);
const reset = await evaluate(`({snapshot: window.__ALL_SAINTS__.snapshot(), spawn: window.__ALL_SAINTS__.config.spawn, terrainReview: window.__ALL_SAINTS__.config.status==='terrain_review'})`);
const resetDistance = Math.hypot(reset.snapshot.player.position[0] - reset.spawn[0], reset.snapshot.player.position[2] - reset.spawn[2]);
assert(resetDistance < 0.01, `Gate A: reset did not return to spawn: ${resetDistance}m`);
assert(consoleErrors.length === 0, `console errors: ${consoleErrors.join(' | ')}`);
console.log(JSON.stringify({ ok: true, gates: ['A','B','C'], version: 'urban-slice-v1', terrainReview: reset.terrainReview, espera, phase: circulated.phase, cars: circulated.cars.length, pedestrians: circulated.pedestrians.length, walkDistance: walked.player.distance, stepsAdvanced: circulated.metrics.steps - stepsBefore, metrics: circulated.metrics, render: rendered.render, streaming: rendered.streaming, water: rendered.water, resetDistance }, null, 2));
ws.close();
