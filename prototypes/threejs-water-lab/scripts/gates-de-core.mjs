// Gates D (performance/streaming) e E (agua) — avaliacao pura, sem browser.
// Engine-neutro: recebe amostras do snapshot() e devolve veredito + motivos.
// Nao inventa numero: campo ausente vira falha nomeada, nao zero silencioso.
// Tetos do gate D vêm do orçamento de runtime v1 (nº 15, Fase A):
// orcamento-runtime-core.mjs / docs/PERFORMANCE_BUDGET.md. Piso de gate
// (24 FPS, p95 50 ms) != alvo de aceite (30 FPS, p95 40 ms) enquanto o
// alvo não calibra na primeira medição do PC — um teto só, uma fonte só.
import { tetosGateD } from './orcamento-runtime-core.mjs';
import { FRAME_MS_MIN } from '../src/qualidadeAdaptativa.js';
export const GATE_D_DEFAULTS = Object.freeze(tetosGateD());
export const GATE_E_DEFAULTS = Object.freeze({
  waterLevel: 0.35,        // contrato de agua do projeto
  levelTolerance: 0.001,
  maxWaveAmplitude: 0.815, // soma das amplitudes de WAVES em water.js
});

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

// Override de cfg (env GATE_D_* dos chamadores) fora do domínio
// vale o teto v1 declarado — mesma régua/domínios de tetosGateD
// em orcamento-runtime-core.mjs. Sem isto, env lixo
// (GATE_D_MIN_FPS=abc -> Number = NaN, vazio -> 0) desligava o
// gate inteiro em silêncio: comparação com NaN é sempre falsa e
// 5 FPS/900 calls/9M triângulos passavam verdes. Leitura
// protegida campo a campo: getter hostil vale ausente, sem
// apagar o override são ao lado.
const DOMINIO_CFG_D = {
  minFpsMedian: 1000, maxCalls: 1_000_000,
  maxTriangles: 1_000_000_000, maxFrameMsP95: 10_000,
};
function cfgGateD(cfg) {
  const c = { ...GATE_D_DEFAULTS };
  for (const [campo, teto] of Object.entries(DOMINIO_CFG_D)) {
    let valor;
    try { valor = cfg?.[campo]; } catch { valor = undefined; }
    if (typeof valor === 'number' && Number.isFinite(valor)
      && valor > 0 && valor <= teto) c[campo] = valor;
  }
  let minSamples;
  try { minSamples = cfg?.minSamples; } catch { minSamples = undefined; }
  if (Number.isSafeInteger(minSamples) && minSamples >= 1 && minSamples <= 3600)
    c.minSamples = minSamples;
  return c;
}

// Amostras fotografadas campo a campo, uma leitura por campo
// (mesma régua do orcamento-runtime-core): samples não-lista,
// getter hostil/mutante ou proxy revogado lançava o erro cru em
// vez de reprovar nomeado fail-closed, e valor impossível
// (fps -100, calls 0.5, frameMsP95 -5) passava verde na mediana/
// teto. Ilegível vale ausente naquela amostra; fora do domínio
// físico reprova nomeado, sem apagar a amostra sã ao lado.
const lerAmostra = (objeto, campo) => {
  try { return objeto?.[campo]; } catch { return undefined; }
};
// Erro de setor no formato que o produtor publica (getStats do
// streamingCity): errors é lista de [id, mensagem] e hookErrors
// lista de {fase, erro} — mesma régua de contagem do hudRuntime.
// O gate lia errors/failed/errorCount como número: erro real de
// setor (lista) era ignorado e o gate D passava verde com setor
// falhado. Ausente não reprova (controller sem o campo); presente
// malformado/ilegível reprova nomeado, nunca vira zero silencioso.
const ILEGIVEL = Symbol('ilegivel');
const lerProtegido = (objeto, campo) => {
  try { return objeto?.[campo]; } catch { return ILEGIVEL; }
};
function contarErrosStreaming(streaming) {
  const resultado = { setor: 0, hook: 0, malformado: false };
  const contar = (bruto, entradaValida) => {
    if (bruto === undefined) return 0;
    let ehLista = false;
    try { ehLista = Array.isArray(bruto); } catch { ehLista = false; }
    const total = ehLista ? lerProtegido(bruto, 'length') : null;
    if (!ehLista || !Number.isSafeInteger(total) || total < 0 || total > 10000) {
      resultado.malformado = true;
      return 0;
    }
    let conta = 0;
    for (let i = 0; i < total; i += 1) {
      let entrada;
      try { entrada = i in bruto ? bruto[i] : undefined; }
      catch { entrada = ILEGIVEL; }
      if (entrada !== undefined && entradaValida(entrada)) conta += 1;
    }
    return conta;
  };
  resultado.setor = contar(lerProtegido(streaming, 'errors'), (e) => {
    let ehLista = false;
    try { ehLista = Array.isArray(e); } catch { ehLista = false; }
    if (!ehLista) return false;
    const mensagem = lerProtegido(e, 1);
    return lerProtegido(e, 0) != null
      && typeof mensagem === 'string' && mensagem.trim().length > 0;
  });
  resultado.hook = contar(lerProtegido(streaming, 'hookErrors'), (e) => {
    if (!e || typeof e !== 'object') return false;
    let ehLista = false;
    try { ehLista = Array.isArray(e); } catch { ehLista = true; }
    if (ehLista) return false;
    const fase = lerProtegido(e, 'fase');
    const erro = lerProtegido(e, 'erro');
    return typeof fase === 'string' && fase.trim().length > 0
      && typeof erro === 'string' && erro.trim().length > 0;
  });
  return resultado;
}
// Teto de contagem (mesma régua do LISTA_MAX do
// orcamento-runtime-core): sem ele, lista esparsa/proxy com
// length de 50 milhões travava o gate iterando buraco a buraco
// (sonda morta por timeout) — o smoke real coleta 8 amostras e
// minSamples capa em 3600. Acima do teto reprova nomeado
// fail-closed, nunca truncar em silêncio aprovando pela metade.
const AMOSTRAS_D_MAX = 100_000;
function fotografarAmostrasD(samples) {
  let ehLista = false;
  try { ehLista = Array.isArray(samples); } catch { ehLista = false; }
  if (!ehLista) return { fotos: [], malformado: false };
  const total = lerAmostra(samples, 'length');
  if (!Number.isSafeInteger(total) || total < 0)
    return { fotos: [], malformado: false };
  if (total > AMOSTRAS_D_MAX) return { fotos: [], malformado: true };
  const fotos = [];
  for (let i = 0; i < total; i += 1) {
    let presente = false, s;
    try { presente = i in samples; if (presente) s = samples[i]; }
    catch { presente = false; }
    if (!presente || !s || typeof s !== 'object') { fotos.push(null); continue; }
    const render = lerAmostra(s, 'render');
    const streaming = lerAmostra(s, 'streaming');
    let streamingOk = false;
    try {
      streamingOk = !!streaming && typeof streaming === 'object'
        && !Array.isArray(streaming);
    } catch { streamingOk = false; }
    fotos.push({
      fps: lerAmostra(render, 'fps'),
      calls: lerAmostra(render, 'calls'),
      triangles: lerAmostra(render, 'triangles'),
      frameMsP95: lerAmostra(render, 'frameMsP95'),
      cpuMsP95: lerAmostra(render, 'cpuMsP95'),
      contextLost: lerAmostra(s, 'contextLost'),
      streamingOk,
      errosStreaming: streamingOk
        ? contarErrosStreaming(streaming)
        : { setor: 0, hook: 0, malformado: false },
    });
  }
  return { fotos, malformado: false };
}

// samples: [{render:{fps,calls,triangles}, streaming:{...}, contextLost}]
export function evaluateGateD(samples, cfg = {}) {
  const c = cfgGateD(cfg);
  const failures = [];
  const { fotos, malformado } = fotografarAmostrasD(samples);
  if (malformado)
    failures.push(`amostras malformadas: lista acima do teto de ${AMOSTRAS_D_MAX}`);
  if (fotos.length < c.minSamples)
    failures.push(`amostras insuficientes: ${fotos.length} < ${c.minSamples}`);
  // Domínio físico: fps/ms >= 0, calls/triângulos contagem inteira
  // >= 0 (régua do renderInfo). Fora dele é medição impossível:
  // reprova nomeado e não entra na mediana/teto fingindo medida.
  const valores = (campo, valido) => {
    const bons = [];
    let impossiveis = 0;
    for (const f of fotos) {
      const v = f?.[campo];
      // Ausente/null é o "sem amostra" declarado do produtor
      // (perfSnapshot publica p95 null antes do 1º frame) e segue
      // fora da conta; presente fora do formato (texto/NaN/
      // Infinity/booleano) é medição impossível, não ausência:
      // sem a distinção, frameMsP95 '80'/Infinity em todas as
      // amostras evadia o teto e saía ok:true com max null, e
      // cpuMsP95 idem — o elo restante do domínio já fechado p/
      // o valor finito absurdo. fps/calls/triângulos já reprovavam
      // pela contagem mínima; agora nomeiam o impossível também.
      if (v === undefined || v === null) continue;
      if (!Number.isFinite(v)) { impossiveis += 1; continue; }
      if (valido(v)) bons.push(v); else impossiveis += 1;
    }
    if (impossiveis) failures.push(`render.${campo}: valor impossível em ${impossiveis} amostra(s)`);
    return bons;
  };
  // Teto de sanidade do FPS medido (mesma régua do ALVO_FPS_MAX
  // do qualidadeAdaptativa e do DOMINIO_TETO.fps do orçamento):
  // fps é teto "min" aqui, então valor absurdo (1e308 de snapshot
  // corrompido) passava verde como se fosse medição. 1000 é
  // generoso p/ qualquer jogador/monitor — piso GTX 750 não vira
  // teto de qualidade, só absurdo reprova nomeado.
  const fps = valores('fps', (v) => v >= 0 && v <= DOMINIO_CFG_D.minFpsMedian);
  const calls = valores('calls', (v) => Number.isInteger(v) && v >= 0);
  const tris = valores('triangles', (v) => Number.isInteger(v) && v >= 0);
  // Sem spread: Math.max(...v) estoura a pilha com amostra longa.
  const maior = (v) => v.reduce((m, x) => Math.max(m, x));
  if (fps.length < c.minSamples) failures.push('render.fps ausente/nao finito nas amostras');
  // Calls/triângulos são obrigatórios como o fps: sem a mesma
  // régua de minSamples, 1 amostra sã + 4 sem o campo aprovavam
  // o gate com o teto conferido numa fração da janela (campo
  // ausente vira falha nomeada, não some da conta).
  if (calls.length < c.minSamples) failures.push('render.calls ausente/nao finito nas amostras');
  else if (maior(calls) <= 0) failures.push('render.calls zero/ausente: nada desenhado');
  if (tris.length < c.minSamples) failures.push('render.triangles ausente/nao finito nas amostras');
  else if (maior(tris) <= 0) failures.push('render.triangles zero/ausente');
  const fpsMedian = fps.length ? median(fps) : null;
  if (fpsMedian !== null && fpsMedian < c.minFpsMedian)
    failures.push(`fps mediano ${fpsMedian.toFixed(1)} < ${c.minFpsMedian}`);
  if (calls.length && maior(calls) > c.maxCalls)
    failures.push(`draw calls ${maior(calls)} > teto ${c.maxCalls}`);
  if (tris.length && maior(tris) > c.maxTriangles)
    failures.push(`triangulos ${maior(tris)} > teto ${c.maxTriangles}`);
  // Perf detalhada (perfSnapshot): se o runtime expor, p95 tem teto; ausente
  // nao reprova aqui (fps/calls/triangulos acima ja sao obrigatorios).
  // Domínio de ms medido (mesma régua do DOMINIO_TETO.ms do
  // orçamento, teto do maxFrameMsP95): cpuMsP95 não tem teto no
  // gate D, só é reportado — sem o domínio, 1e308 aprovava
  // ok:true com fps/frame sãos, snapshot corrompido fingindo
  // medição. É sanidade do dado, não teto de qualidade novo:
  // ms são de qualquer tier/hardware segue só reportado.
  // Piso do produtor (FRAME_MS_MIN, mesma régua do orçamento):
  // p95 presente abaixo de 1 ms não vem do perfSnapshot e
  // aprovava pelo teto "max" como medição perfeita.
  const p95 = valores('frameMsP95', (v) => v >= FRAME_MS_MIN && v <= DOMINIO_CFG_D.maxFrameMsP95);
  if (p95.length && maior(p95) > c.maxFrameMsP95)
    failures.push(`frameMsP95 ${maior(p95).toFixed(1)} > teto ${c.maxFrameMsP95}`);
  if (fotos.some((f) => f?.contextLost !== false))
    failures.push('contextLost nao e false em todas as amostras');
  if (fotos.some((f) => !f?.streamingOk))
    failures.push('streaming ausente em alguma amostra');
  // Erro de setor/hook no formato do getStats reprova; ausencia
  // dos campos nao reprova, presenca malformada reprova nomeada.
  const errosSetor = fotos.reduce((m, f) => Math.max(m, f?.errosStreaming?.setor ?? 0), 0);
  const errosHook = fotos.reduce((m, f) => Math.max(m, f?.errosStreaming?.hook ?? 0), 0);
  if (errosSetor > 0) failures.push(`streaming com erro de setor: ${errosSetor}`);
  if (errosHook > 0) failures.push(`streaming com erro de hook: ${errosHook}`);
  if (fotos.some((f) => f?.errosStreaming?.malformado))
    failures.push('streaming.errors/hookErrors malformado em alguma amostra');
  const cpuP95 = valores('cpuMsP95', (v) => v >= 0 && v <= DOMINIO_CFG_D.maxFrameMsP95);
  return {
    gate: 'D', ok: failures.length === 0, failures,
    fpsMedian, fpsMin: fps.length ? fps.reduce((m, x) => Math.min(m, x)) : null,
    callsMax: calls.length ? maior(calls) : null,
    trianglesMax: tris.length ? maior(tris) : null,
    frameMsP95Max: p95.length ? maior(p95) : null,
    cpuMsP95Max: cpuP95.length ? maior(cpuP95) : null,
    samples: fotos.length,
  };
}

// Override de cfg fora do domínio vale o contrato declarado —
// mesma régua do cfgGateD: spread cru com waterLevel NaN e
// tolerância/amplitude Infinity aprovava nível/altura 99, e
// getter hostil lançava o erro cru. Domínios generosos em metros;
// absurdo cai no padrão, override são segue valendo.
const DOMINIO_CFG_E = {
  waterLevel: [-100, 100], levelTolerance: [0, 10], maxWaveAmplitude: [0, 10],
};
function cfgGateE(cfg) {
  const c = { ...GATE_E_DEFAULTS };
  for (const [campo, [min, max]] of Object.entries(DOMINIO_CFG_E)) {
    const valor = lerAmostra(cfg, campo);
    if (typeof valor === 'number' && Number.isFinite(valor)
      && valor >= min && valor <= max) c[campo] = valor;
  }
  return c;
}

// water: {enabled, level, heightAtPlayer, mode?, aboard?} — heightAtPlayer
// e obrigatorio com agua ligada: e a query de superficie na posicao do
// jogador (sampleWaterHeight), nao um extra opcional do snapshot.
// heights: alturas amostradas da query de superficie (sampleWaterHeight)
// timeAdvanced: uTime da malha avancou entre duas leituras
export function evaluateGateE(water, heights = [], timeAdvanced = null, cfg = {}) {
  const c = cfgGateE(cfg);
  const failures = []; const pending = [];
  // Fotografia protegida, uma leitura por campo (mesma régua do
  // gate D): getter hostil/mutante lançava ou validava um nível e
  // publicava outro; mode/aboard crus (BigInt/circular) quebravam
  // até o JSON do veredito. Mode só vale o vocabulário do produtor
  // (classifyPlayer + BARCO do runtime, agua-nado-barco-*) e aboard
  // só booleano: texto qualquer ecoava cru — mode inventado ou de
  // 100 mil caracteres saía ok:true sem pendência, fingindo
  // nado/barco exposto, e par incoerente (BARCO sem aboard, A PÉ
  // com aboard) idem (sonda 18/12, mesma régua da whitelist de
  // estado de áudio do smoke canônico). Presente fora do formato
  // reprova nomeado sem ecoar o valor; ausente dos dois segue
  // pendente honesto abaixo.
  const enabled = lerAmostra(water, 'enabled');
  const level = lerAmostra(water, 'level');
  const heightAtPlayer = lerAmostra(water, 'heightAtPlayer');
  const modeBruto = lerProtegido(water, 'mode');
  const aboardBruto = lerProtegido(water, 'aboard');
  const mode = ['A PÉ', 'NADANDO', 'MERGULHO', 'BARCO'].includes(modeBruto)
    ? modeBruto : null;
  const aboard = typeof aboardBruto === 'boolean' ? aboardBruto : null;
  if (modeBruto !== undefined && mode === null)
    failures.push('water.mode fora do vocabulário do produtor (A PÉ/NADANDO/MERGULHO/BARCO)');
  if (aboardBruto !== undefined && aboard === null)
    failures.push('water.aboard nao booleano no snapshot');
  if ((modeBruto === undefined) !== (aboardBruto === undefined))
    failures.push('water.mode/aboard parcial: produtor expoe os dois ou nenhum');
  else if (mode !== null && aboard !== null && (mode === 'BARCO') !== aboard)
    failures.push(`water.mode/aboard incoerente: mode ${mode} com aboard ${aboard}`);
  // heights não-lista lançava no spread e lista longa estourava a
  // pilha no Math.min(...all): fotografada por índice protegido,
  // malformada reprova nomeada e min/max saem por reduce.
  const alturas = [];
  let alturasMalformadas = false;
  let ehLista = false;
  try { ehLista = Array.isArray(heights); } catch { ehLista = false; }
  if (!ehLista) alturasMalformadas = true;
  else {
    const total = lerAmostra(heights, 'length');
    if (!Number.isSafeInteger(total) || total < 0 || total > 1_000_000)
      alturasMalformadas = true;
    else for (let i = 0; i < total; i += 1) alturas.push(lerAmostra(heights, i));
  }
  if (enabled !== true) failures.push('agua desligada: gate E exige ?water=1');
  if (!Number.isFinite(level)) failures.push('water.level ausente/nao finito');
  else if (Math.abs(level - c.waterLevel) > c.levelTolerance)
    failures.push(`water.level ${level} != contrato ${c.waterLevel}`);
  if (enabled === true && !Number.isFinite(heightAtPlayer))
    failures.push('water.heightAtPlayer ausente/nao finito: snapshot nao expoe a query de superficie no jogador');
  if (alturasMalformadas)
    failures.push('heights malformado: esperado lista de alturas amostradas');
  const all = [...alturas, ...(Number.isFinite(heightAtPlayer) ? [heightAtPlayer] : [])];
  if (!all.length) failures.push('nenhuma altura de superficie amostrada');
  if (all.some((h) => !Number.isFinite(h))) failures.push('altura de superficie nao finita');
  const bound = c.waterLevel + c.maxWaveAmplitude + 1e-6;
  if (all.some((h) => Number.isFinite(h) && Math.abs(h - c.waterLevel) > c.maxWaveAmplitude + 1e-6))
    failures.push(`altura fora da faixa da onda [${(2 * c.waterLevel - bound).toFixed(3)}, ${bound.toFixed(3)}]`);
  if (timeAdvanced === false) failures.push('uTime da agua nao avancou: malha congelada');
  else if (timeAdvanced !== true) pending.push('uTime nao medido');
  // Nado/barco: so conta se o runtime expuser mode/aboard (patch agente 6).
  // Ausente dos dois = pendente honesto, nao aprovado nem reprovado;
  // presente malformado já reprovou nomeado acima, sem virar pendente.
  if (modeBruto === undefined && aboardBruto === undefined)
    pending.push('nado/barco nao expostos no snapshot (patch agua agente 6 nao aplicado)');
  const finitas = all.filter((h) => Number.isFinite(h));
  return {
    gate: 'E', ok: failures.length === 0, failures, pending,
    level: Number.isFinite(level) ? level : null,
    heightMin: finitas.length ? finitas.reduce((m, x) => Math.min(m, x)) : null,
    heightMax: finitas.length ? finitas.reduce((m, x) => Math.max(m, x)) : null,
    heightAtPlayer: Number.isFinite(heightAtPlayer) ? heightAtPlayer : null,
    mode, aboard,
  };
}
