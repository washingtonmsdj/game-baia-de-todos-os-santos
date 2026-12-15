// Som da chuva leve (lane 3, rodada 10): procedural, sem asset.
// Só existe com ?audio=1 (opt-in, igual ao som da água), só nasce
// após gesto do usuário (política de autoplay) e respeita o mudo
// das configurações — a mesma fonte única do menu/pausa. Fora do
// clima chuva o ganho cai a zero com fade; nada finge clima real.
export const CLIMAS_AUDIO = ['dia', 'crepusculo', 'nevoa', 'chuva'];
const GANHO_CHUVA = 0.055;

export function createClimaAudio({
  enabled = false,
  muted = false,
  clima = 'dia',
  createContext = null,
} = {}) {
  let climaAtual = CLIMAS_AUDIO.includes(clima) ? clima : 'dia';
  let mudo = Boolean(muted);
  let ctx = null;
  let gain = null;
  let fonte = null;
  let erro = null;

  const ganhoAlvo = () => (enabled && !mudo && climaAtual === 'chuva' ? GANHO_CHUVA : 0);

  function aplicarGanho() {
    if (!ctx || !gain) return;
    const agora = ctx.currentTime ?? 0;
    const alvo = ganhoAlvo();
    if (gain.gain.setTargetAtTime) gain.gain.setTargetAtTime(alvo, agora, 0.6);
    else gain.gain.value = alvo;
  }

  function unlock() {
    if (!enabled || ctx) { if (ctx?.resume) ctx.resume(); aplicarGanho(); return snapshot(); }
    try {
      const fabrica = createContext
        ?? (() => new (window.AudioContext || window.webkitAudioContext)());
      ctx = fabrica();
      // Ruído branco em loop -> passa-altas (tira o ronco) ->
      // passa-baixas (tira o chiado agudo) -> ganho. Chuva leve.
      const segundos = 2;
      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * segundos), ctx.sampleRate);
      const dados = buffer.getChannelData(0);
      let ultimo = 0;
      for (let i = 0; i < dados.length; i++) {
        const branco = Math.random() * 2 - 1;
        ultimo = ultimo * 0.72 + branco * 0.28; // suaviza (chuva, não estática)
        dados[i] = ultimo * 2.4;
      }
      fonte = ctx.createBufferSource();
      fonte.buffer = buffer;
      fonte.loop = true;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500;
      gain = ctx.createGain(); gain.gain.value = 0;
      fonte.connect(hp); hp.connect(lp); lp.connect(gain); gain.connect(ctx.destination);
      fonte.start();
      if (ctx.resume) ctx.resume();
      aplicarGanho();
    } catch (e) {
      erro = String(e?.message ?? e).slice(0, 160);
      ctx = null; gain = null; fonte = null;
    }
    return snapshot();
  }

  function snapshot() {
    const estado = !enabled ? 'desligado-sem-audio-1'
      : erro ? 'erro'
        : !ctx ? 'aguardando-gesto'
          : mudo ? 'silenciado'
            : climaAtual !== 'chuva' ? 'fora-da-chuva'
              : 'tocando';
    return {
      enabled: Boolean(enabled), clima: climaAtual, muted: mudo,
      estado, ganhoAlvo: ganhoAlvo(),
      contexto: ctx ? (ctx.state ?? 'desconhecido') : null,
      erro,
    };
  }

  return {
    unlock,
    setClima(novo) {
      if (CLIMAS_AUDIO.includes(novo)) climaAtual = novo;
      aplicarGanho();
      return snapshot();
    },
    setMuted(valor) {
      mudo = Boolean(valor);
      aplicarGanho();
      return snapshot();
    },
    snapshot,
    dispose() {
      try { fonte?.stop?.(); } catch { /* já parado */ }
      try { ctx?.close?.(); } catch { /* já fechado */ }
      ctx = null; gain = null; fonte = null;
    },
  };
}
