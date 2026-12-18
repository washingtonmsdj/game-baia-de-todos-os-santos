// Gates D (performance/streaming) e E (agua) — avaliacao pura, sem browser.
// Engine-neutro: recebe amostras do snapshot() e devolve veredito + motivos.
// Nao inventa numero: campo ausente vira falha nomeada, nao zero silencioso.
// Tetos do gate D vêm do orçamento de runtime v1 (nº 15, Fase A):
// orcamento-runtime-core.mjs / docs/PERFORMANCE_BUDGET.md. Piso de gate
// (24 FPS, p95 50 ms) != alvo de aceite (30 FPS, p95 40 ms) enquanto o
// alvo não calibra na primeira medição do PC — um teto só, uma fonte só.
import { tetosGateD } from './orcamento-runtime-core.mjs';
export const GATE_D_DEFAULTS = Object.freeze(tetosGateD());
export const GATE_E_DEFAULTS = Object.freeze({
  waterLevel: 0.35,        // contrato de agua do projeto
  levelTolerance: 0.001,
  maxWaveAmplitude: 0.815, // soma das amplitudes de WAVES em water.js
});

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

// samples: [{render:{fps,calls,triangles}, streaming:{...}, contextLost}]
export function evaluateGateD(samples, cfg = {}) {
  const c = { ...GATE_D_DEFAULTS, ...cfg };
  const failures = [];
  if (!Array.isArray(samples) || samples.length < c.minSamples)
    failures.push(`amostras insuficientes: ${samples?.length ?? 0} < ${c.minSamples}`);
  const fps = (samples ?? []).map((s) => s?.render?.fps).filter(Number.isFinite);
  const calls = (samples ?? []).map((s) => s?.render?.calls).filter(Number.isFinite);
  const tris = (samples ?? []).map((s) => s?.render?.triangles).filter(Number.isFinite);
  if (fps.length < c.minSamples) failures.push('render.fps ausente/nao finito nas amostras');
  if (!calls.length || Math.max(...calls) <= 0) failures.push('render.calls zero/ausente: nada desenhado');
  if (!tris.length || Math.max(...tris) <= 0) failures.push('render.triangles zero/ausente');
  const fpsMedian = fps.length ? median(fps) : null;
  if (fpsMedian !== null && fpsMedian < c.minFpsMedian)
    failures.push(`fps mediano ${fpsMedian.toFixed(1)} < ${c.minFpsMedian}`);
  if (calls.length && Math.max(...calls) > c.maxCalls)
    failures.push(`draw calls ${Math.max(...calls)} > teto ${c.maxCalls}`);
  if (tris.length && Math.max(...tris) > c.maxTriangles)
    failures.push(`triangulos ${Math.max(...tris)} > teto ${c.maxTriangles}`);
  // Perf detalhada (perfSnapshot): se o runtime expor, p95 tem teto; ausente
  // nao reprova aqui (fps/calls/triangulos acima ja sao obrigatorios).
  const p95 = (samples ?? []).map((s) => s?.render?.frameMsP95).filter(Number.isFinite);
  if (p95.length && Math.max(...p95) > c.maxFrameMsP95)
    failures.push(`frameMsP95 ${Math.max(...p95).toFixed(1)} > teto ${c.maxFrameMsP95}`);
  if ((samples ?? []).some((s) => s?.contextLost !== false))
    failures.push('contextLost nao e false em todas as amostras');
  if ((samples ?? []).some((s) => !s?.streaming || typeof s.streaming !== 'object'))
    failures.push('streaming ausente em alguma amostra');
  // Erro de setor, se o controller expuser, reprova; ausencia do campo nao reprova.
  const sectorErrors = (samples ?? []).flatMap((s) =>
    [s?.streaming?.errors, s?.streaming?.failed, s?.streaming?.errorCount]
      .filter((v) => Number.isFinite(v) && v > 0));
  if (sectorErrors.length) failures.push(`streaming com erro de setor: ${Math.max(...sectorErrors)}`);
  return {
    gate: 'D', ok: failures.length === 0, failures,
    fpsMedian, fpsMin: fps.length ? Math.min(...fps) : null,
    callsMax: calls.length ? Math.max(...calls) : null,
    trianglesMax: tris.length ? Math.max(...tris) : null,
    frameMsP95Max: p95.length ? Math.max(...p95) : null,
    cpuMsP95Max: (() => { const v = (samples ?? []).map((s) => s?.render?.cpuMsP95).filter(Number.isFinite); return v.length ? Math.max(...v) : null; })(),
    samples: samples?.length ?? 0,
  };
}

// water: {enabled, level, heightAtPlayer, mode?, aboard?} — heightAtPlayer
// e obrigatorio com agua ligada: e a query de superficie na posicao do
// jogador (sampleWaterHeight), nao um extra opcional do snapshot.
// heights: alturas amostradas da query de superficie (sampleWaterHeight)
// timeAdvanced: uTime da malha avancou entre duas leituras
export function evaluateGateE(water, heights = [], timeAdvanced = null, cfg = {}) {
  const c = { ...GATE_E_DEFAULTS, ...cfg };
  const failures = []; const pending = [];
  if (water?.enabled !== true) failures.push('agua desligada: gate E exige ?water=1');
  if (!Number.isFinite(water?.level)) failures.push('water.level ausente/nao finito');
  else if (Math.abs(water.level - c.waterLevel) > c.levelTolerance)
    failures.push(`water.level ${water.level} != contrato ${c.waterLevel}`);
  if (water?.enabled === true && !Number.isFinite(water?.heightAtPlayer))
    failures.push('water.heightAtPlayer ausente/nao finito: snapshot nao expoe a query de superficie no jogador');
  const all = [...heights, ...(Number.isFinite(water?.heightAtPlayer) ? [water.heightAtPlayer] : [])];
  if (!all.length) failures.push('nenhuma altura de superficie amostrada');
  if (all.some((h) => !Number.isFinite(h))) failures.push('altura de superficie nao finita');
  const bound = c.waterLevel + c.maxWaveAmplitude + 1e-6;
  if (all.some((h) => Number.isFinite(h) && Math.abs(h - c.waterLevel) > c.maxWaveAmplitude + 1e-6))
    failures.push(`altura fora da faixa da onda [${(2 * c.waterLevel - bound).toFixed(3)}, ${bound.toFixed(3)}]`);
  if (timeAdvanced === false) failures.push('uTime da agua nao avancou: malha congelada');
  if (timeAdvanced === null) pending.push('uTime nao medido');
  // Nado/barco: so conta se o runtime expuser mode/aboard (patch agente 6).
  // Ausente = pendente honesto, nao aprovado nem reprovado.
  if (water?.mode === undefined && water?.aboard === undefined)
    pending.push('nado/barco nao expostos no snapshot (patch agua agente 6 nao aplicado)');
  return {
    gate: 'E', ok: failures.length === 0, failures, pending,
    level: water?.level ?? null,
    heightMin: all.length ? Math.min(...all) : null,
    heightMax: all.length ? Math.max(...all) : null,
    heightAtPlayer: Number.isFinite(water?.heightAtPlayer) ? water.heightAtPlayer : null,
    mode: water?.mode ?? null, aboard: water?.aboard ?? null,
  };
}
