import assert from 'node:assert';
import { configDoEnv, novoEstado, decidir, resumo, PADRAO, assinatura, erroFatal } from './janela-adaptativa-core.mjs';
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
ok('amostra/env fora do contrato nao aprova, nao pendura e nao lanca', () => {
  // pronto coagido nao e runtime pronto; erro fatal so de texto.
  assert.notEqual(decidir(novoEstado(0, cfg), amostra({ pronto: 'false' }), 100, cfg).acao, 'pronto');
  assert.equal(erroFatal({ loading: { toString: () => 'pacote de runtime ausente' } }), false);
  assert.equal(erroFatal(amostra({ body: 'Pacote de runtime ausente' })), true);
  // Env absurdo/coagido vale o padrao: teto/stall nao somem.
  const absurdo = configDoEnv({ SMOKE_READY_TETO_MS: '1e308', SMOKE_READY_STALL_MS: '1e308', SMOKE_READY_BASE_MS: true });
  assert.equal(absurdo.tetoMs, 240_000); assert.equal(absurdo.stallMs, 45_000); assert.equal(absurdo.baseMs, 40_000);
  assert.equal(configDoEnv({ SMOKE_READY_BASE_MS: '0x10' }).baseMs, 40_000);
  assert.equal(Object.isFrozen(PADRAO), true);
  assert.throws(() => { PADRAO.baseMs = 1; }, TypeError);
  // Amostra null/hostil/Symbol degrada sem lancar; relogio invalido reprova.
  assert.equal(decidir(novoEstado(0, cfg), null, 0, cfg).acao, 'esperar');
  const hostil = { pronto: false };
  Object.defineProperty(hostil, 'loading', { get() { throw new Error('boom'); } });
  assert.equal(decidir(novoEstado(0, cfg), hostil, 0, cfg).acao, 'esperar');
  assert.equal(typeof assinatura({ loading: 'x', recursos: Symbol('r') }), 'string');
  // Texto gigante da amostra (loading cru do textContent, body/
  // versao idem) nao vira assinatura/estado gigante nem varredura
  // sem teto a cada poll: foto capa em 1000, fatal no prefixo segue
  // reprovando cedo e progresso dentro do teto segue contando.
  const gigante = 'x'.repeat(100_000);
  assert.ok(assinatura({ loading: gigante, readyState: gigante, recursos: 1, versao: gigante }).length < 3100);
  assert.equal(erroFatal({ body: `Pacote de runtime ausente ${gigante}` }), true);
  const eGigante = novoEstado(0, cfg);
  assert.equal(decidir(eGigante, amostra({ loading: gigante }), 0, cfg).acao, 'esperar');
  assert.ok(eGigante.ultimaAssinatura.length < 1100);
  assert.equal(decidir(eGigante, amostra({ loading: `outro ${gigante}` }), 1_000, cfg).acao, 'esperar');
  assert.equal(eGigante.ultimoProgresso, 1_000);
  assert.equal(decidir(novoEstado(0, cfg), amostra(), NaN, cfg).acao, 'reprovar');
  // Estado revogado/getter hostil/congelado lancava o erro cru na
  // leitura/escrita direta: reprova nomeado, sem lancar. Pronto de
  // verdade com estado congelado segue pronto (sem escrita).
  const revogado = Proxy.revocable({}, {}); revogado.revoke();
  assert.equal(decidir(revogado.proxy, amostra(), 0, cfg).acao, 'reprovar');
  const getterHostil = { limite: 40_000, ultimoProgresso: 0 };
  Object.defineProperty(getterHostil, 'inicio', { get() { throw new Error('boom'); } });
  assert.equal(decidir(getterHostil, amostra(), 0, cfg).acao, 'reprovar');
  const congelado = Object.freeze(novoEstado(0, cfg));
  const dCongelado = decidir(congelado, amostra(), 0, cfg);
  assert.equal(dCongelado.acao, 'reprovar');
  assert.match(dCongelado.motivo, /nao persiste/);
  assert.equal(decidir(congelado, amostra({ pronto: true }), 0, cfg).acao, 'pronto');
  // Setter que engole sem persistir idem: progresso nao gravado
  // nao prova janela.
  const engole = { ...novoEstado(0, cfg) };
  Object.defineProperty(engole, 'polls', { get: () => 0, set: () => {} });
  assert.equal(decidir(engole, amostra(), 0, cfg).acao, 'reprovar');
  // Cfg cru absurdo nao anula o teto na decisao.
  const e = novoEstado(0, { ...cfg, tetoMs: 1e308, stallMs: NaN });
  assert.equal(decidir(e, amostra({ recursos: 99 }), 240_000, { ...cfg, tetoMs: 1e308 }).acao, 'reprovar');
  // Estado de outra era do relogio (agora << inicio) furava o teto
  // absoluto: agora-inicio negativo nunca atinge teto/stall/limite
  // e, com progresso a cada poll, esperava p/ sempre. Progresso no
  // futuro e limite antes do inicio idem: reprova nomeado.
  const outraEra = novoEstado(1e12, cfg);
  let dEra;
  for (let t = 0; t <= 3_600_000; t += 10_000)
    dEra = decidir(outraEra, amostra({ recursos: t }), t, cfg);
  assert.equal(dEra.acao, 'reprovar');
  assert.match(dEra.motivo, /estado\/relogio/);
  assert.equal(resumo(outraEra, 0).esperaMs, null);
  const futuro = novoEstado(0, cfg);
  decidir(futuro, amostra(), 0, cfg);
  futuro.ultimoProgresso = 1e15;
  assert.equal(decidir(futuro, amostra(), 50_000, cfg).acao, 'reprovar');
  const limiteVelho = novoEstado(100_000, cfg);
  limiteVelho.limite = 0;
  assert.equal(decidir(limiteVelho, amostra({ recursos: 2 }), 100_000, cfg).acao, 'reprovar');
  // Fronteiras sãs seguem exatas: agora == inicio == ultimoProgresso.
  assert.equal(decidir(novoEstado(5_000, cfg), amostra(), 5_000, cfg).acao, 'esperar');
});
console.log(`${n}/9 verdes`);
