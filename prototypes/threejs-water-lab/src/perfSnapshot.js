// Snapshot de performance engine-neutro (sem Three.js): o runtime alimenta
// intervalos de frame e custo de CPU; o snapshot() devolve agregados honestos
// para o gate D / smoke. Campo sem amostra = null, nunca zero inventado.
import { FRAME_MS_MIN } from './qualidadeAdaptativa.js';
// Leitura protegida, uma vez por campo: opções null/getter
// hostil valem ausente (padrão declarado), sem derrubar a
// criação nem apagar o campo são ao lado.
const lerCampo = (opcoes, campo) => {
  try { return opcoes?.[campo]; } catch { return undefined; }
};
// Teto de sanidade do limiar (mesmo domínio de ms do orçamento de
// runtime, DOMINIO_TETO.ms): longFrameMs finito absurdo (1e308)
// passava no "> 0" e desligava a métrica — frame travado de 5 s
// contava 0 long frames e o % do bench aprovava em silêncio.
// Acima do teto vale o padrão declarado, como opção inválida;
// limiar são de qualquer tier/hardware segue valendo exato.
export const LONG_FRAME_MS_MAX = 10_000;

export function createPerfTracker(opcoes) {
  let capacity = lerCampo(opcoes, 'capacity');
  let longFrameMs = lerCampo(opcoes, 'longFrameMs');
  // Opção inválida não vira vazamento: capacity NaN fazia
  // length>NaN ser sempre falso e o array crescer 1x/frame para
  // sempre; capacity<=0 esvaziava toda amostra em silêncio.
  // Teto também: capacity gigante (1e9) era vazamento com outro
  // nome — array e shift() O(n) por frame. 3600 = 2 min a 30 FPS.
  if (!Number.isInteger(capacity) || capacity < 1) capacity = 240;
  capacity = Math.min(capacity, 3600);
  if (!Number.isFinite(longFrameMs) || longFrameMs <= 0
    || longFrameMs > LONG_FRAME_MS_MAX) longFrameMs = 50;
  const intervals = []; // ms entre renders (inclui o teto de FPS)
  const cpu = [];       // ms de CPU do trecho update+render
  let longFrames = 0;
  // Total monotônico de intervalos aceitos: `samples` é o tamanho
  // da janela capada (240) e satura; quem calcula % de long frames
  // num trecho (bench) precisa do denominador real, senão o delta
  // de samples vira 0/pequeno e o % sai null ou fabricado alto.
  let totalSamples = 0;
  const pushCapped = (arr, v) => { arr.push(v); if (arr.length > capacity) arr.shift(); };
  const agg = (arr) => {
    if (!arr.length) return { avg: null, p95: null, max: null };
    const s = [...arr].sort((a, b) => a - b);
    return {
      // Média estável: somar amostras gigantes estourava p/
      // Infinity com avg finito de verdade.
      avg: arr.reduce((a, b) => a + b / arr.length, 0),
      p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))],
      max: s[s.length - 1],
    };
  };
  return {
    push(intervalMs, cpuMs) {
      // Piso de intervalo na mesma régua da qualidade adaptativa:
      // abaixo de 1 ms o FPS instantâneo passa do teto de
      // sanidade (ALVO_FPS_MAX) — dt minúsculo de granularidade
      // do relógio/double rAF não é frame medido. Sem o piso,
      // amostras de 1e-9 ms publicavam frameMsP95 ~0 (aprovando
      // o teto de p95 do gate D sem frame real) e inflavam
      // totalSamples, diluindo o % de long frames do bench.
      // CPU segue sem piso: custo < 1 ms é medição legítima.
      if (Number.isFinite(intervalMs) && intervalMs >= FRAME_MS_MIN) {
        pushCapped(intervals, intervalMs);
        totalSamples++;
        if (intervalMs > longFrameMs) longFrames++;
      }
      if (Number.isFinite(cpuMs) && cpuMs >= 0) pushCapped(cpu, cpuMs);
    },
    snapshot() {
      const f = agg(intervals), c = agg(cpu);
      return {
        samples: intervals.length, totalSamples,
        frameMsAvg: f.avg, frameMsP95: f.p95, frameMsMax: f.max,
        cpuMsAvg: c.avg, cpuMsP95: c.p95, cpuMsMax: c.max,
        longFrames, longFrameMs,
      };
    },
    reset() { intervals.length = 0; cpu.length = 0; longFrames = 0; totalSamples = 0; },
  };
}
