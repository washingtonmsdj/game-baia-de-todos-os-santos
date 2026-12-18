import assert from 'node:assert/strict';
import { evaluateGateD, evaluateGateE } from './gates-de-core.mjs';
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const sample = (fps, calls = 120, triangles = 400_000) =>
  ({ render: { fps, calls, triangles }, streaming: { loaded: 3 }, contextLost: false });

ok('D verde: fps sustentado, calls/triangulos no teto', () => {
  const r = evaluateGateD([sample(29), sample(30), sample(28), sample(30), sample(29)]);
  assert.equal(r.ok, true); assert.equal(r.fpsMedian, 29);
});
ok('D vermelho: fps mediano baixo', () => {
  const r = evaluateGateD([sample(12), sample(14), sample(11), sample(13), sample(12)]);
  assert.equal(r.ok, false); assert.match(r.failures.join(), /fps mediano/);
});
ok('D vermelho: draw calls acima do teto', () => {
  const r = evaluateGateD(Array(5).fill(sample(30, 900)));
  assert.equal(r.ok, false); assert.match(r.failures.join(), /draw calls/);
});
ok('D vermelho: contextLost e erro de setor', () => {
  const s = Array(5).fill(sample(30)); s[2] = { ...sample(30), contextLost: true, streaming: { errors: [['setor-1', '404']] } };
  const r = evaluateGateD(s); assert.equal(r.ok, false); assert.equal(r.failures.length, 2);
});
ok('D vermelho: frameMsP95 acima do teto (hitch)', () => {
  const s = Array(5).fill(sample(30)).map(x => ({ ...x, render: { ...x.render, frameMsP95: 80, cpuMsP95: 12 } }));
  const r = evaluateGateD(s);
  assert.equal(r.ok, false); assert.match(r.failures.join(), /frameMsP95/);
  assert.equal(r.frameMsP95Max, 80); assert.equal(r.cpuMsP95Max, 12);
});
ok('D vermelho: amostra curta nao aprova', () => {
  assert.equal(evaluateGateD([sample(30)]).ok, false);
});
ok('D vermelho: calls/triangulos so numa amostra nao aprovam', () => {
  // Obrigatórios como o fps: 1 amostra sã + 4 sem calls/triangles
  // aprovavam com o teto conferido numa fração da janela.
  const parcial = [sample(30),
    ...Array.from({ length: 4 }, () => ({ render: { fps: 30 }, streaming: { loaded: 3 }, contextLost: false }))];
  const r = evaluateGateD(parcial);
  assert.equal(r.ok, false);
  assert.match(r.failures.join(), /render\.calls ausente/);
  assert.match(r.failures.join(), /render\.triangles ausente/);
  // Janela cheia de verdade segue verde exata.
  assert.equal(evaluateGateD(Array(5).fill(sample(30))).ok, true);
});
ok('D vermelho: cfg/env lixo nao desliga o gate (vale o teto v1)', () => {
  // GATE_D_MIN_FPS=abc -> Number = NaN; vazio -> 0; teto absurdo
  // idem: nenhum pode aprovar 5 FPS/900 calls/9M triângulos.
  const ruins = Array(5).fill(sample(5, 900, 9_000_000));
  for (const cfg of [
    { minFpsMedian: Number('abc'), maxCalls: Number('x'), maxTriangles: Number('y') },
    { minFpsMedian: Number(''), maxCalls: 1e308, maxTriangles: Infinity },
    { minFpsMedian: -24, maxCalls: 0, maxTriangles: '2500000', maxFrameMsP95: NaN },
    { get minFpsMedian() { throw new Error('boom'); }, maxCalls: 900 },
  ]) {
    const r = evaluateGateD(ruins, cfg);
    assert.equal(r.ok, false);
    assert.match(r.failures.join(), /fps mediano 5\.0 < 24/);
  }
  // minSamples NaN nao aprova amostra unica; override sao dentro
  // do dominio segue valendo (operador explicito).
  assert.equal(evaluateGateD([sample(30)], { minSamples: NaN }).ok, false);
  assert.equal(evaluateGateD(Array(5).fill(sample(30, 900)), { maxCalls: 1000 }).ok, true);
});
ok('D vermelho: amostra ilegivel/impossivel reprova nomeado, sem lancar', () => {
  // samples não-lista e getter hostil lançavam o erro cru; fps
  // -100, calls 0.5 e frameMsP95 -5 passavam verdes na
  // mediana/teto (mesma classe do orcamento-runtime-core).
  for (const lixo of ['abc', 123, {}, null]) {
    assert.equal(evaluateGateD(lixo).ok, false);
  }
  const hostil = Array.from({ length: 5 }, () => sample(30));
  Object.defineProperty(hostil[0], 'render', { get() { throw new Error('boom'); } });
  const rHostil = evaluateGateD(hostil);
  assert.equal(rHostil.ok, false);
  assert.match(rHostil.failures.join(), /render\.fps ausente/);
  const impossiveis = [
    (s) => { s[0].render.fps = -100; },
    (s) => s.forEach((x) => { x.render.calls = 0.5; }),
    (s) => s.forEach((x) => { x.render.frameMsP95 = -5; }),
    (s) => s.forEach((x) => { x.streaming = []; }),
  ];
  for (const mutar of impossiveis) {
    const s = Array.from({ length: 6 }, () => sample(30));
    mutar(s);
    assert.equal(evaluateGateD(s).ok, false);
  }
  const s = Array.from({ length: 6 }, () => sample(30));
  s[0].render.fps = -100;
  assert.match(evaluateGateD(s).failures.join(), /render\.fps: valor impossível/);
  // FPS absurdo pelo outro lado: teto "min" aprovava 1e308 como
  // medição; acima do teto de sanidade (1000) reprova nomeado e
  // não entra na mediana. Fronteira 1000 segue válida (escalável
  // p/ monitor rápido, não é teto da GTX 750).
  const absurdo = Array.from({ length: 6 }, () => sample(1e308));
  const rAbsurdo = evaluateGateD(absurdo);
  assert.equal(rAbsurdo.ok, false);
  assert.match(rAbsurdo.failures.join(), /render\.fps: valor impossível/);
  assert.equal(evaluateGateD(Array.from({ length: 6 }, () => sample(1000))).ok, true);
  // cpuMsP95 não tem teto no gate D (só é reportado), mas ms
  // absurdo é medição impossível: 1e308 aprovava ok:true com
  // fps/frame sãos. Acima do domínio de ms (10.000, mesma régua
  // do DOMINIO_TETO.ms do orçamento) reprova nomeado e não entra
  // no máximo reportado; na fronteira segue só reportado, sem
  // inventar teto de qualidade novo p/ qualquer tier/hardware.
  const cpuAbsurda = Array.from({ length: 6 }, () => sample(30));
  cpuAbsurda.forEach((x) => { x.render.cpuMsP95 = 1e308; });
  const rCpuAbsurda = evaluateGateD(cpuAbsurda);
  assert.equal(rCpuAbsurda.ok, false);
  assert.match(rCpuAbsurda.failures.join(), /render\.cpuMsP95: valor impossível/);
  assert.equal(rCpuAbsurda.cpuMsP95Max, null);
  const cpuFronteira = Array.from({ length: 6 }, () => sample(30));
  cpuFronteira.forEach((x) => { x.render.cpuMsP95 = 10_000; });
  const rCpuFronteira = evaluateGateD(cpuFronteira);
  assert.equal(rCpuFronteira.ok, true);
  assert.equal(rCpuFronteira.cpuMsP95Max, 10_000);
  // Lista esparsa absurda travava o gate iterando buraco a
  // buraco: acima do teto reprova nomeado, sem truncar.
  const esparsa = []; esparsa.length = 50_000_000;
  const rEsparsa = evaluateGateD(esparsa);
  assert.equal(rEsparsa.ok, false);
  assert.match(rEsparsa.failures.join(), /amostras malformadas: lista acima do teto/);
  // Caminho válido inalterado: 6 amostras sãs seguem verdes.
  assert.equal(evaluateGateD(Array.from({ length: 6 }, () => sample(30))).ok, true);
});
ok('D vermelho: erro de setor/hook no formato real do getStats', () => {
  // getStats publica errors como [[id, mensagem]] e hookErrors
  // como [{fase, erro}]: o gate lia numero e passava verde com
  // setor falhado. Ausente/vazio segue verde; presente malformado
  // (numero/texto/getter hostil) reprova nomeado, sem lancar.
  const com = (streaming) => Array.from({ length: 5 }, () => ({ ...sample(30), streaming }));
  const rSetor = evaluateGateD(com({ loaded: 3, errors: [['setor-1', '404']], hookErrors: [] }));
  assert.equal(rSetor.ok, false);
  assert.match(rSetor.failures.join(), /erro de setor: 1/);
  const rHook = evaluateGateD(com({ loaded: 3, errors: [], hookErrors: [{ fase: 'onLoaded', erro: 'boom' }] }));
  assert.equal(rHook.ok, false);
  assert.match(rHook.failures.join(), /erro de hook: 1/);
  assert.equal(evaluateGateD(com({ loaded: 3, errors: [], hookErrors: [] })).ok, true);
  assert.equal(evaluateGateD(com({ loaded: 3 })).ok, true);
  // Buraco/null/sem mensagem nao inventa erro (regua do hudRuntime).
  assert.equal(evaluateGateD(com({ loaded: 3, errors: new Array(3), hookErrors: [null] })).ok, true);
  for (const streaming of [
    { errors: -5 }, { errors: '1' }, { hookErrors: {} },
    { get errors() { throw new Error('boom'); } },
  ]) {
    const r = evaluateGateD(com(streaming));
    assert.equal(r.ok, false);
    assert.match(r.failures.join(), /malformado/);
  }
});
ok('E verde superficie: nivel contrato, altura na faixa, uTime avanca', () => {
  const r = evaluateGateE({ enabled: true, level: 0.35, heightAtPlayer: 0.5 }, [0.1, 0.35, 0.9], true);
  assert.equal(r.ok, true); assert.match(r.pending.join(), /nado\/barco/);
});
ok('E vermelho: agua desligada sem ?water=1', () => {
  assert.equal(evaluateGateE({ enabled: false, level: null }, [], null).ok, false);
});
ok('E vermelho: nivel fora do contrato', () => {
  const r = evaluateGateE({ enabled: true, level: 0.5, heightAtPlayer: 0.5 }, [0.5], true);
  assert.equal(r.ok, false); assert.match(r.failures.join(), /contrato/);
});
ok('E vermelho: altura fora da faixa da onda / uTime congelado', () => {
  const r = evaluateGateE({ enabled: true, level: 0.35, heightAtPlayer: 0.35 }, [2.0], false);
  assert.equal(r.ok, false); assert.equal(r.failures.length, 2);
});

ok('E vermelho: heightAtPlayer ausente reprova mesmo com grade de alturas', () => {
  const r = evaluateGateE({ enabled: true, level: 0.35, mode: 'A PE', aboard: false }, [0.1, 0.35, 0.9], true);
  assert.equal(r.ok, false); assert.match(r.failures.join(), /heightAtPlayer/);
  assert.equal(r.heightAtPlayer, null);
});
ok('E vermelho: heightAtPlayer fora da faixa da onda', () => {
  const r = evaluateGateE({ enabled: true, level: 0.35, heightAtPlayer: 1.5, mode: 'A PE', aboard: false }, [0.35], true);
  assert.equal(r.ok, false); assert.match(r.failures.join(), /faixa da onda/);
  assert.equal(r.heightAtPlayer, 1.5);
});
ok('E vermelho: cfg/water/heights ilegíveis reprovam nomeados, sem lançar', () => {
  // Spread cru de cfg com NaN/Infinity aprovava nível/altura 99;
  // getter hostil em cfg/water/heights lançava o erro cru;
  // heights não-lista lançava no spread e lista longa estourava
  // a pilha no Math.min(...all) — mesma régua do gate D.
  const bom = { enabled: true, level: 0.35, heightAtPlayer: 0.5, mode: 'A PE', aboard: false };
  for (const cfg of [
    { waterLevel: NaN, levelTolerance: Infinity, maxWaveAmplitude: Infinity },
    { waterLevel: '0.35', levelTolerance: -1, maxWaveAmplitude: 1e308 },
    { get waterLevel() { throw new Error('boom'); } },
  ]) {
    const r = evaluateGateE({ enabled: true, level: 99, heightAtPlayer: 99 }, [99], true, cfg);
    assert.equal(r.ok, false); assert.match(r.failures.join(), /contrato/);
  }
  // Override são dentro do domínio segue valendo (operador explícito).
  assert.equal(evaluateGateE(
    { enabled: true, level: 0.5, heightAtPlayer: 0.55 }, [0.5], true,
    { waterLevel: 0.5, levelTolerance: 0.01, maxWaveAmplitude: 0.1 },
  ).ok, true);
  const hostil = { level: 0.35, heightAtPlayer: 0.5 };
  Object.defineProperty(hostil, 'enabled', { get() { throw new Error('boom'); } });
  assert.equal(evaluateGateE(hostil, [0.35], true).ok, false);
  for (const heights of [123, '0.35', null, {}]) {
    const r = evaluateGateE(bom, heights, true);
    assert.equal(r.ok, false); assert.match(r.failures.join(), /heights malformado/);
  }
  const indiceHostil = [0.35];
  Object.defineProperty(indiceHostil, '0', { get() { throw new Error('boom'); } });
  assert.equal(evaluateGateE(bom, indiceHostil, true).ok, false);
  // Lista longa sã segue verde sem estourar a pilha.
  assert.equal(evaluateGateE(bom, Array(300_000).fill(0.35), true).ok, true);
  // Mutante lido 1×: o nível conferido é o publicado.
  let leituras = 0;
  const mutante = { enabled: true, heightAtPlayer: 0.5, get level() { leituras += 1; return leituras === 1 ? 0.35 : 99; } };
  const rMutante = evaluateGateE(mutante, [0.35], true);
  assert.equal(rMutante.ok, true); assert.equal(rMutante.level, 0.35); assert.equal(leituras, 1);
  // mode/aboard fora do formato do produtor não ecoam crus
  // (BigInt/circular quebravam o JSON do veredito) nem contam
  // como nado/barco exposto; timeAdvanced lixo é pendente.
  const circular = {}; circular.eu = circular;
  for (const water of [
    { ...bom, mode: 10n, aboard: 10n },
    { ...bom, mode: circular, aboard: 'false' },
  ]) {
    const r = evaluateGateE(water, [0.35], 'false');
    assert.equal(r.mode, null); assert.equal(r.aboard, null);
    assert.match(r.pending.join(), /nado\/barco/);
    assert.match(r.pending.join(), /uTime nao medido/);
    assert.doesNotThrow(() => JSON.stringify(r));
  }
});
console.log(`${n}/${n} testes gates D-E verdes`);
