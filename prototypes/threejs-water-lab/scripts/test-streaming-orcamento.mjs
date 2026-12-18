// N5: orçamento de streaming medido/declarado (prep-9 §6, R4/R5).
import { criarControladorSetores } from '../src/runtime/sectorStreamingCore.mjs';
import { avaliarOrcamentoStreaming, medicaoDeStats, ORCAMENTO_STREAMING }
  from '../src/runtime/streamingOrcamentoCore.mjs';

let n = 0;
const ok = (cond, msg) => { n++; if (!cond) throw new Error('FALHOU: ' + msg); };
const setor = (id, x, bytes) => ({ id, bounds_xz: [x, 0, x + 256, 256], ...(bytes ? { bytes } : {}) });

// Montagem separada do fetch: carregar lento não vira hitch.
{
  let t = 0;
  const c = criarControladorSetores({
    setores: [setor('a', 0, 100)],
    carregar: async () => { t += 500; return {}; }, // fetch/hash 500 ms
    onCarregado: () => { t += 3; },                // montagem 3 ms
    agora: () => t,
  });
  await c.ensureReadyAt({ x: 10, z: 10 });
  const st = c.stats();
  ok(st.montagemMs.p95 === 3, 'montagem p95 só síncrona: ' + st.montagemMs.p95);
  ok(st.fetchMs.p95 === 500, 'fetch p95 separado: ' + st.fetchMs.p95);
  // bytesBoot congelado: valor, não fórmula viva.
  const boot = c.marcarBoot();
  ok(boot.bytesBaixadosTotal === 100 && boot.residentes.length === 1, 'boot congelado');
  ok(c.marcarBoot() === boot, 'marcarBoot idempotente (mesmo objeto)');
}

// Sem metadado de bytes: null declarado, nunca 0 falso (R4).
{
  const c = criarControladorSetores({
    setores: [setor('sem-bytes', 0)],
    carregar: async () => ({}),
  });
  await c.ensureReadyAt({ x: 10, z: 10 });
  const st = c.stats();
  ok(st.bytesResidentes === null && st.bytesBaixadosTotal === null,
    'sem bytes = null, não 0');
  ok(st.setoresSemBytes.length === 1, 'setor sem bytes nomeado');
}

// Avaliação fail-closed: sem medição reprova nomeando; dentro reprova nada.
{
  const vazia = avaliarOrcamentoStreaming({});
  ok(!vazia.ok && vazia.falhas.length >= 8, 'medição vazia reprova nomeada: ' + vazia.falhas.length);
  const boa = avaliarOrcamentoStreaming({
    ruas: { bytesBoot: 10_000_000, bytesBootBaseline: 45_000_000,
      bytesResidentes: 9_000_000, drawsExtras: 20, montagemMsP95: 4 },
    costa: { bytesBoot: 915_000, bytesResidentes: 400_000,
      drawsExtras: 6, montagemMsP95: 2 },
  });
  ok(boa.ok && boa.falhas.length === 0, 'medição dentro dos tetos passa');
  const estourada = avaliarOrcamentoStreaming({
    ruas: { bytesBoot: 40_000_000, bytesBootBaseline: 45_000_000,
      bytesResidentes: 30_000_000, drawsExtras: 80, montagemMsP95: 30 },
    costa: { bytesBoot: 915_000, bytesResidentes: 400_000,
      drawsExtras: 6, montagemMsP95: 2 },
  });
  ok(estourada.avisos.length === 4, 'estouro de teto não calibrado = aviso nomeado');
  ok(ORCAMENTO_STREAMING.approved === false, 'orçamento não aprova candidata');
  // Freeze fundo: teto mutável afrouxava o orçamento em silêncio
  // (bytesBootCostaMax.valor = 1e308 aprovava boot de 999 MB).
  for (const [nome, t] of Object.entries(ORCAMENTO_STREAMING)) {
    if (t && typeof t === 'object') {
      ok(Object.isFrozen(t), `teto ${nome} congelado`);
    }
  }
  let lancou = false;
  try { ORCAMENTO_STREAMING.bytesBootCostaMax.valor = 1e308; } catch { lancou = true; }
  ok(lancou && ORCAMENTO_STREAMING.bytesBootCostaMax.valor === 1_200_000,
    'mutar teto da costa lança e valor declarado segue exato');
}

// medicaoDeStats não inventa: draws sem PC = null e reprova nomeado.
{
  const med = medicaoDeStats({
    ruas: { stats: { bytesResidentes: 1, montagemMs: { p95: 1 }, boot: { bytesBaixadosTotal: 5 } },
      resumo: { bytesBoot: 5, bytesBootBaseline: 45_000_000 } },
    costa: { stats: { bytesResidentes: 1, montagemMs: { p95: 1 } }, resumo: { bytesBoot: 915_000 } },
  });
  ok(med.ruas.drawsExtras === null && med.costa.drawsExtras === null, 'draws sem medição = null');
  const v = avaliarOrcamentoStreaming(med);
  ok(!v.ok && v.falhas.some((f) => f.includes('drawsExtras')), 'falta de draws reprova nomeada');
}

// Medicao negativa impossivel reprova; drawsExtras negativo e ganho.
{
  const neg = avaliarOrcamentoStreaming({
    ruas: { bytesBoot: -1, bytesBootBaseline: 45_000_000,
      bytesResidentes: -5, drawsExtras: -100, montagemMsP95: -1 },
    costa: { bytesBoot: -1, bytesResidentes: -1, drawsExtras: -1, montagemMsP95: -1 },
  });
  ok(!neg.ok && neg.falhas.some(f => f.includes('negativa')),
    'bytes/montagem negativos reprovam nomeados: ' + neg.falhas.join('; '));
  ok(!neg.falhas.some(f => f.includes('drawsExtras')),
    'drawsExtras negativo nao reprova (ganho real)');
  // drawsExtras é diferença de contagens: negativo absurdo ou
  // fracionário é medição impossível, não ganho — na direção 'max'
  // ele nunca estourava e aprovava ok:true em silêncio.
  const boa = () => ({
    ruas: { bytesBoot: 10_000_000, bytesBootBaseline: 45_000_000,
      bytesResidentes: 9_000_000, drawsExtras: 20, montagemMsP95: 4 },
    costa: { bytesBoot: 915_000, bytesResidentes: 400_000,
      drawsExtras: 6, montagemMsP95: 2 },
  });
  const absurdo = boa();
  absurdo.ruas.drawsExtras = -1e308;
  absurdo.costa.drawsExtras = -1_000_001;
  const va = avaliarOrcamentoStreaming(absurdo);
  ok(!va.ok && va.falhas.filter((f) => f.includes('drawsExtras: medição impossível')).length === 2,
    'drawsExtras negativo absurdo reprova nomeado nos dois lados: ' + va.falhas.join('; '));
  const frac = boa();
  frac.ruas.drawsExtras = 20.5;
  const vf = avaliarOrcamentoStreaming(frac);
  ok(!vf.ok && vf.falhas.some((f) => f.includes('ruas drawsExtras: medição impossível')),
    'drawsExtras fracionário reprova nomeado');
  // Bytes também são contagem: fracionário em boot/baseline/
  // residentes aprovava ok:true, mesma régua do drawsExtras.
  const fracBytes = boa();
  fracBytes.ruas.bytesBoot = 10_000_000.5;
  fracBytes.ruas.bytesResidentes = 9_000_000.5;
  fracBytes.costa.bytesBoot = 915_000.5;
  fracBytes.costa.bytesResidentes = 400_000.5;
  const vfb = avaliarOrcamentoStreaming(fracBytes);
  ok(!vfb.ok && vfb.falhas.filter((f) => f.includes('medição impossível')).length === 4,
    'bytes fracionários reprovam nomeados: ' + vfb.falhas.join('; '));
  const fracBaseline = boa();
  fracBaseline.ruas.bytesBootBaseline = 45_000_000.5;
  ok(!avaliarOrcamentoStreaming(fracBaseline).ok,
    'baseline fracionário reprova nomeado');
  const piso = boa();
  piso.ruas.drawsExtras = -1_000_000;
  ok(avaliarOrcamentoStreaming(piso).ok,
    'drawsExtras no piso do domínio segue ganho válido');
  // Bytes zerados = nada carregado/residente: zero passa em todo
  // teto "max" e a redução vira 100% — medição vazia aprovava
  // ok:true (mesma régua do calls/boot/chunk zerados do
  // orçamento de runtime). drawsExtras/montagem zerados seguem
  // legítimos e o menor byte positivo segue medição sã.
  const zerada = {
    ruas: { bytesBoot: 0, bytesBootBaseline: 45_000_000,
      bytesResidentes: 0, drawsExtras: 0, montagemMsP95: 0 },
    costa: { bytesBoot: 0, bytesResidentes: 0,
      drawsExtras: 0, montagemMsP95: 0 },
  };
  const vz = avaliarOrcamentoStreaming(zerada);
  ok(!vz.ok && vz.falhas.length === 4 &&
    vz.falhas.every((f) => f.includes('medição impossível')) &&
    !vz.falhas.some((f) => f.includes('drawsExtras') || f.includes('montagem')),
    'bytes zerados reprovam nomeados, draws/montagem zerados não: ' +
    vz.falhas.join('; '));
  const minima = {
    ruas: { bytesBoot: 1, bytesBootBaseline: 45_000_000,
      bytesResidentes: 1, drawsExtras: 0, montagemMsP95: 0 },
    costa: { bytesBoot: 1, bytesResidentes: 1,
      drawsExtras: 0, montagemMsP95: 0 },
  };
  ok(avaliarOrcamentoStreaming(minima).ok,
    'menor byte positivo com draws/montagem zerados segue válido');
  // Medição acima do domínio físico (bytes 1e12, ms 10000, draws
  // 1e6 — mesma régua do orçamento de runtime) é impossível, não
  // estouro de teto não calibrado: 1e308 em tudo saía ok:true só
  // com avisos, snapshot corrompido fingindo medição de aceite.
  const impossivel = {
    ruas: { bytesBoot: 1e308, bytesBootBaseline: 1e308,
      bytesResidentes: 1e308, drawsExtras: 1e308, montagemMsP95: 1e308 },
    costa: { bytesBoot: 1e308, bytesResidentes: 1e308,
      drawsExtras: 1_000_001, montagemMsP95: 10_001 },
  };
  const vi = avaliarOrcamentoStreaming(impossivel);
  ok(!vi.ok && vi.falhas.length === 8 &&
    vi.falhas.every((f) => f.includes('medição impossível')),
    'medição 1e308 reprova nomeada nos 8 campos: ' + vi.falhas.join('; '));
  // Fronteira exata do domínio segue medição sã: estoura o teto
  // não calibrado como aviso, sem reprovar como impossível.
  const fronteira = boa();
  fronteira.ruas.bytesResidentes = 1e12;
  fronteira.ruas.montagemMsP95 = 10_000;
  fronteira.costa.drawsExtras = 1_000_000;
  const vfr = avaliarOrcamentoStreaming(fronteira);
  ok(vfr.ok && vfr.avisos.length === 3 &&
    !vfr.falhas.some((f) => f.includes('impossível')),
    'fronteira do domínio é aviso de teto, não impossível: ' + JSON.stringify(vfr));
}

// Redução negativa (boot pior que o baseline) é medição legítima:
// estouro do teto mínimo — aviso até calibrar, falha depois — nunca
// "medição negativa impossível" (os bytes em si são >= 0).
{
  const pior = {
    ruas: { bytesBoot: 90_000_000, bytesBootBaseline: 45_000_000,
      bytesResidentes: 9_000_000, drawsExtras: 20, montagemMsP95: 4 },
    costa: { bytesBoot: 915_000, bytesResidentes: 400_000,
      drawsExtras: 6, montagemMsP95: 2 },
  };
  const r = avaliarOrcamentoStreaming(pior);
  ok(r.ok && r.falhas.length === 0 &&
    r.avisos.some((a) => a.includes('redução bytesBoot: -1 < teto')),
    'redução negativa = aviso de estouro, não impossível: ' + JSON.stringify(r));
  const calibrado = { ...ORCAMENTO_STREAMING,
    reducaoBytesBootRuasMin: { ...ORCAMENTO_STREAMING.reducaoBytesBootRuasMin,
      calibrado: true } };
  const rc = avaliarOrcamentoStreaming(pior, calibrado);
  ok(!rc.ok && rc.falhas.some((f) => f.includes('redução bytesBoot: -1 < teto')) &&
    !rc.falhas.some((f) => f.includes('impossível')),
    'redução negativa calibrada reprova pelo teto: ' + JSON.stringify(rc));
}

// Orçamento malformado não aprova: teto NaN fazia toda comparação dar
// falso e medição estourada saía ok:true mesmo calibrado; orçamento
// null/{} lançava em vez de reprovar nomeado. medicaoDeStats null
// idem: padrão declarado, medição null reprova na avaliação.
{
  const estourada = {
    ruas: { bytesBoot: 40_000_000, bytesBootBaseline: 45_000_000,
      bytesResidentes: 30_000_000, drawsExtras: 80, montagemMsP95: 30 },
    costa: { bytesBoot: 9_000_000, bytesResidentes: 9_000_000,
      drawsExtras: 80, montagemMsP95: 30 },
  };
  const tetos = Object.entries(ORCAMENTO_STREAMING)
    .filter(([, v]) => v && typeof v === 'object');
  for (const mutacao of [
    (v) => ({ ...v, valor: NaN, calibrado: true }),
    (v) => ({ ...v, valor: '999999999999', calibrado: true }),
    (v) => ({ ...v, valor: -1, calibrado: true }),
    // Teto finito absurdo calibrado anulava o gate: 1e308 em
    // bytes/draws/montagem aprovava medição péssima em silêncio
    // (domínio físico por campo, mesma régua do orçamento runtime).
    (v) => ({ ...v, valor: 1e308, calibrado: true }),
    (v) => ({ ...v, calibrado: 'false' }),
    () => null,
  ]) {
    const orc = Object.fromEntries(tetos.map(([k, v]) => [k, mutacao(v)]));
    const r = avaliarOrcamentoStreaming(estourada, orc);
    ok(!r.ok && r.falhas.some((f) => f.includes('teto inválido')),
      'teto malformado reprova nomeado: ' + JSON.stringify(r));
  }
  for (const orc of [null, {}, 'lixo']) {
    const r = avaliarOrcamentoStreaming(estourada, orc);
    ok(!r.ok && r.falhas.some((f) => f.includes('teto inválido')),
      'orçamento malformado reprova sem lançar: ' + JSON.stringify(orc));
  }
  // Teto válido calibrado segue reprovando estouro como falha.
  const calibrado = Object.fromEntries(
    tetos.map(([k, v]) => [k, { ...v, calibrado: true }]));
  const rc = avaliarOrcamentoStreaming(estourada, calibrado);
  ok(!rc.ok && rc.avisos.length === 0 && rc.falhas.length === 8,
    'teto válido calibrado: estouro é falha, não aviso');
  const medNull = medicaoDeStats(null);
  ok(medNull.ruas.bytesBoot === null && medNull.costa.drawsExtras === null,
    'medicaoDeStats(null) = padrão declarado');
  ok(medicaoDeStats({ drawsExtras: null }).ruas.drawsExtras === null,
    'drawsExtras null = sem medição declarada');
  ok(!avaliarOrcamentoStreaming(medNull).ok,
    'medição do padrão null reprova nomeada');
}

// Getter hostil/mutante: teto calibrado mutante validava 0 e
// comparava com valor enorme — estouro real saía ok:true; campo
// ilegível de medição/orçamento/stats lançava em vez de reprovar
// nomeado com o campo são ao lado valendo.
{
  const boa = {
    ruas: { bytesBoot: 10_000_000, bytesBootBaseline: 45_000_000,
      bytesResidentes: 9_000_000, drawsExtras: 20, montagemMsP95: 4 },
    costa: { bytesBoot: 915_000, bytesResidentes: 400_000,
      drawsExtras: 6, montagemMsP95: 2 },
  };
  let leituras = 0;
  const tetoMutante = {
    get valor() { leituras++; return leituras === 1 ? 0 : 1e12; },
    origem: 'sonda', calibrado: true,
  };
  const rMut = avaliarOrcamentoStreaming(boa,
    { ...ORCAMENTO_STREAMING, bytesResidentesRuasMax: tetoMutante });
  ok(!rMut.ok && leituras === 1 &&
    rMut.falhas.some((f) => f.includes('bytesResidentes: 9000000 > teto 0')),
    'teto mutante lido 1x, fotografia comparada: ' + JSON.stringify(rMut));
  const rHostil = avaliarOrcamentoStreaming({
    ruas: { ...boa.ruas, get bytesResidentes() { throw new Error('boom'); } },
    costa: boa.costa,
  }, { ...ORCAMENTO_STREAMING,
    get drawsExtrasCostaMax() { throw new Error('boom'); } });
  ok(!rHostil.ok &&
    rHostil.falhas.some((f) => f.includes('ruas bytesResidentes: sem medição')) &&
    rHostil.falhas.some((f) => f.includes('costa drawsExtras: teto inválido')) &&
    !rHostil.falhas.some((f) => f.includes('costa bytesBoot')),
    'hostil reprova nomeado, são ao lado vale: ' + JSON.stringify(rHostil));
  let leiturasBoot = 0;
  const med = medicaoDeStats({
    ruas: { stats: { bytesResidentes: 1, montagemMs: { p95: 1 },
        boot: { get bytesBaixadosTotal() {
          leiturasBoot++; return leiturasBoot === 1 ? 5 : 999; } } },
      resumo: { get bytesBoot() { throw new Error('boom'); },
        bytesBootBaseline: 45_000_000 } },
    costa: { stats: { bytesResidentes: 1, montagemMs: { p95: 1 } },
      resumo: { bytesBoot: 915_000 } },
    drawsExtras: { ruas: 20, get costa() { throw new Error('boom'); } },
  });
  ok(med.ruas.bytesBoot === 5 && leiturasBoot === 1 &&
    med.ruas.drawsExtras === 20 && med.costa.drawsExtras === null &&
    med.costa.bytesBoot === 915_000,
    'stats hostil/mutante: fallback são, ilegível null: ' + JSON.stringify(med));
  // Origem gigante ecoava crua na falha (1 MB = veredito de
  // 1 MB): teto de 160 no eco, mesma régua do orçamento de
  // runtime; origem curta segue exata e a decisão não muda.
  const rOrigem = avaliarOrcamentoStreaming(boa,
    { ...ORCAMENTO_STREAMING, bytesResidentesRuasMax: {
      valor: 0, origem: 'x'.repeat(100_000), calibrado: true } });
  ok(!rOrigem.ok && rOrigem.falhas.length === 1 &&
    rOrigem.falhas[0].length < 300 &&
    rOrigem.falhas[0].includes('x'.repeat(160)),
    'origem gigante trunca no eco: ' + rOrigem.falhas[0]?.length);
}

console.log(`test-streaming-orcamento: ${n} OK`);
