import assert from 'node:assert';
import { configDoEnv, novoEstado, decidir, resumo } from './janela-adaptativa-core.mjs';
const cfg = configDoEnv({});
let n = 0; const ok = (nome, fn) => { fn(); n++; console.log('ok', nome); };
const amostra = (extra = {}) => ({ pronto: false, loading: 'Carregando a cidade oficial…', readyState: 'complete', recursos: 10, versao: '', body: '', ...extra });

ok('pronto imediato nao espera', () => {
  const e = novoEstado(0, cfg);
  assert.equal(decidir(e, amostra({ pronto: true }), 100, cfg).acao, 'pronto');
});
ok('erro fatal reprova cedo, sem gastar a janela', () => {
  const e = novoEstado(0, cfg);
  const d = decidir(e, amostra({ body: 'Pacote de runtime ausente' }), 1_000, cfg);
  assert.equal(d.acao, 'reprovar'); assert.match(d.motivo, /fatal/);
});
ok('PC lento com progresso estende alem dos 40s e fica pronto', () => {
  const e = novoEstado(0, cfg);
  let d;
  for (let t = 0; t <= 90_000; t += 5_000)
    d = decidir(e, amostra({ recursos: 10 + t / 5_000 }), t, cfg);
  assert.equal(d.acao, 'esperar'); assert.ok(e.extensoes >= 2, `extensoes=${e.extensoes}`);
  assert.equal(decidir(e, amostra({ pronto: true }), 95_000, cfg).acao, 'pronto');
  assert.equal(resumo(e, 95_000).esperaMs, 95_000);
});
ok('travado sem progresso reprova por stall, nao pelo teto', () => {
  const e = novoEstado(0, cfg);
  decidir(e, amostra(), 0, cfg);
  const d = decidir(e, amostra(), 46_000, cfg);
  assert.equal(d.acao, 'reprovar'); assert.match(d.motivo, /sem progresso/);
});
ok('progresso infinito respeita o teto absoluto', () => {
  const e = novoEstado(0, cfg);
  let d;
  for (let t = 0; t <= 240_000; t += 10_000)
    d = decidir(e, amostra({ recursos: t }), t, cfg);
  assert.equal(d.acao, 'reprovar'); assert.match(d.motivo, /teto/);
});
ok('janela vence sem progresso recente reprova', () => {
  const c = { ...cfg, stallMs: 999_999 };
  const e = novoEstado(0, c);
  decidir(e, amostra(), 0, c);
  const d = decidir(e, amostra(), 40_000, c);
  assert.equal(d.acao, 'reprovar'); assert.match(d.motivo, /sem progresso recente/);
});
ok('env configura e teto nunca menor que base', () => {
  const c = configDoEnv({ SMOKE_READY_BASE_MS: '60000', SMOKE_READY_TETO_MS: '30000' });
  assert.equal(c.baseMs, 60_000); assert.equal(c.tetoMs, 60_000);
  assert.equal(configDoEnv({ SMOKE_READY_BASE_MS: 'lixo' }).baseMs, 40_000);
});
ok('poll faz backoff com extensoes', () => {
  const e = novoEstado(0, cfg);
  assert.equal(decidir(e, amostra(), 0, cfg).pollMs, 250);
  e.extensoes = 2;
  assert.equal(decidir(e, amostra({ recursos: 99 }), 1_000, cfg).pollMs, 1_000);
});
console.log(`${n}/8 verdes`);
