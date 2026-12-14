// Snapshot de performance engine-neutro (sem Three.js): o runtime alimenta
// intervalos de frame e custo de CPU; o snapshot() devolve agregados honestos
// para o gate D / smoke. Campo sem amostra = null, nunca zero inventado.
export function createPerfTracker({ capacity = 240, longFrameMs = 50 } = {}) {
  const intervals = []; // ms entre renders (inclui o teto de FPS)
  const cpu = [];       // ms de CPU do trecho update+render
  let longFrames = 0;
  const pushCapped = (arr, v) => { arr.push(v); if (arr.length > capacity) arr.shift(); };
  const agg = (arr) => {
    if (!arr.length) return { avg: null, p95: null, max: null };
    const s = [...arr].sort((a, b) => a - b);
    return {
      avg: arr.reduce((a, b) => a + b, 0) / arr.length,
      p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))],
      max: s[s.length - 1],
    };
  };
  return {
    push(intervalMs, cpuMs) {
      if (Number.isFinite(intervalMs) && intervalMs > 0) {
        pushCapped(intervals, intervalMs);
        if (intervalMs > longFrameMs) longFrames++;
      }
      if (Number.isFinite(cpuMs) && cpuMs >= 0) pushCapped(cpu, cpuMs);
    },
    snapshot() {
      const f = agg(intervals), c = agg(cpu);
      return {
        samples: intervals.length,
        frameMsAvg: f.avg, frameMsP95: f.p95, frameMsMax: f.max,
        cpuMsAvg: c.avg, cpuMsP95: c.p95, cpuMsMax: c.max,
        longFrames, longFrameMs,
      };
    },
    reset() { intervals.length = 0; cpu.length = 0; longFrames = 0; },
  };
}
