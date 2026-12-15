// Prepara offline o recorte da cidade visual sob a rede autoral, com o MESMO
// código do runtime (src/authoredGlbBake.js no Chrome via CDP), e grava
// public/data/authored-streets/network/glb-clip.{json,bin}. Só grava se a
// verificação (remontagem pelo pacote == recorte ao vivo) bater em 100%.
//   CDP_ENDPOINT=http://127.0.0.1:9223/json BASE_URL=http://127.0.0.1:5173 GATE=relatorio(opcional, só lab)
import {writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const endpoint = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9223/json';
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const outBase = process.env.OUT ?? 'public/data/authored-streets/network/glb-clip';
const url = base + '/authored-glb-bake.html' + (process.env.GATE ? '?gate=' + process.env.GATE : '');
const created = await (await fetch(endpoint.replace(/\/json$/, '/json/new?') + encodeURIComponent(url), {method: 'PUT'})).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
await new Promise((ok, fail) => { ws.addEventListener('open', ok, {once: true}); ws.addEventListener('error', fail, {once: true}); });
let id = 1; const pending = new Map(); const errors = [];
ws.addEventListener('message', ev => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params?.exceptionDetails?.exception?.description ?? m.params?.exceptionDetails?.text);
  if (m.id && pending.has(m.id)) { const h = pending.get(m.id); pending.delete(m.id); m.error ? h.rej(new Error(JSON.stringify(m.error))) : h.res(m.result); }
});
const send = (method, params = {}) => new Promise((res, rej) => { const k = id++; pending.set(k, {res, rej}); ws.send(JSON.stringify({id: k, method, params})); });
const ev = async e => { const r = await send('Runtime.evaluate', {expression: e, returnByValue: true, awaitPromise: true}); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
await send('Runtime.enable');
const t = Date.now();
while (!(await ev('!!window.__BAKE_READY__'))) {
  if (errors.length) throw new Error(errors.join(' | '));
  if (Date.now() - t > 1800000) throw new Error('timeout');
  await new Promise(r => setTimeout(r, 2000));
}
const rel = await ev('window.__BAKE__.relatorio');
const json = await ev('window.__BAKE__.json');
const n = await ev('window.__BAKE__.b64.length');
let b64 = '';
for (let i = 0; i < n; i += 4_000_000) b64 += await ev(`window.__BAKE__.b64.slice(${i}, ${i + 4_000_000})`);
const bin = Buffer.from(b64, 'base64');
console.log(JSON.stringify(rel, null, 1));
if (rel.verificacao.malhas_diferentes !== 0 || rel.ao_vivo !== 0 || bin.length !== json.bin_bytes) {
  console.error('verificação falhou: pacote não remonta o recorte ao vivo; nada gravado');
  process.exit(1);
}
json.bin_sha256 = createHash('sha256').update(bin).digest('hex');
json.verificacao = {malhas_iguais: rel.verificacao.malhas_iguais, malhas_diferentes: rel.verificacao.malhas_diferentes,
  preparadas: rel.preparadas, entradas: rel.entradas, intocadas: rel.intocadas};
writeFileSync(outBase + '.bin', bin);
writeFileSync(outBase + '.json', JSON.stringify(json) + '\n');
console.log('gravado', outBase + '.{json,bin}', (bin.length / 1e6).toFixed(2), 'MB');
await fetch(endpoint.replace(/\/json$/, '/json/close/') + created.id).catch(() => {});
ws.close();
process.exit(0);
