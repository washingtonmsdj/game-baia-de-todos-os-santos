// Adaptador WebAudio — som ambiente da água procedural, sem asset.
// Ruído branco determinístico (seed fixa) filtrado por camada:
// margem = bandpass com swell lento de onda; água aberta = lowpass;
// submerso = lowpass fechado; casco = bandpass que abre com a
// velocidade. Nada soa antes de gesto do usuário (autoplay policy):
// o AudioContext só nasce em unlock(). Sem WebAudio, desligado
// declarado no snapshot — nunca finge som.
import {
  CANDIDATE_WATER_AMBIENT_AUDIO, validateWaterAmbientAudio, audioQualityPreset,
} from './som-agua-core.mjs';

const LAYER_DEFS = {
  shore:     { type: 'bandpass', q: 0.7, swellHz: 0.07,  swellDepth: 0.35, seed: 11 },
  shoreFar:  { type: 'bandpass', q: 0.5, swellHz: 0.045, swellDepth: 0.25, seed: 23 },
  openWater: { type: 'lowpass',  q: 0.4, swellHz: 0.045, swellDepth: 0.22, seed: 37 },
  underwater:{ type: 'lowpass',  q: 0.8, swellHz: 0.03,  swellDepth: 0.15, seed: 53 },
  boat:      { type: 'bandpass', q: 0.9, swellHz: 0.16,  swellDepth: 0.18, seed: 71 },
};

// PRNG determinístico (mulberry32): mesmo buffer em todo load,
// sem Math.random — teste e escuta reproduzíveis.
function noiseBuffer(ctx, seed, seconds = 4) {
  const rate = ctx.sampleRate || 44100;
  const buffer = ctx.createBuffer(1, Math.floor(rate * seconds), rate);
  const data = buffer.getChannelData(0);
  let a = seed >>> 0;
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const white = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
    // Leve integração = ruído rosado-ish, menos chiado de TV.
    last = last * 0.72 + white * 0.28;
    data[i] = last * 2.4;
  }
  return buffer;
}

const setParam = (param, value, ctx, tau = 0.25) => {
  if (!param) return;
  if (typeof param.setTargetAtTime === 'function' && ctx) {
    param.setTargetAtTime(value, ctx.currentTime || 0, tau);
  } else {
    param.value = value;
  }
};

export function createWaterAmbientAudio({
  config = CANDIDATE_WATER_AMBIENT_AUDIO,
  quality = 'medium',
  AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext || null,
} = {}) {
  const preset = audioQualityPreset(quality);
  const valid = validateWaterAmbientAudio(config).ok;
  let ctx = null;
  let master = null;
  const layers = new Map(); // nome -> {source,filter,swell,gain,pan,lfo,lfoGain}
  let lastMix = null;
  let muted = false;

  const snapshot = () => ({
    enabled: Boolean(preset?.layers.length && valid),
    approved: config?.approved === true,
    quality,
    state: !preset?.layers.length || !valid ? 'disabled'
      : !AudioContextCtor ? 'unavailable'
      : !ctx ? 'locked' : (ctx.state || 'running'),
    unlocked: Boolean(ctx),
    muted,
    layers: [...layers.keys()],
    gains: lastMix ? {
      master: lastMix.master, shore: lastMix.shore, shoreFar: lastMix.shoreFar,
      openWater: lastMix.openWater, underwater: lastMix.underwater, boat: lastMix.boat,
    } : null,
    pan: lastMix?.pan ?? 0,
    source: lastMix?.source ?? 'none',
  });

  // Só chamar de gesto do usuário (clique/tecla): cria e resume o
  // contexto. Idempotente; falha vira estado declarado, não exceção.
  async function unlock() {
    if (ctx) {
      try { await ctx.resume?.(); } catch { /* segue suspenso declarado */ }
      return snapshot();
    }
    if (!preset?.layers.length || !valid || !AudioContextCtor) return snapshot();
    try {
      ctx = new AudioContextCtor();
      master = ctx.createGain();
      master.gain.value = 0;
      // Compressor segura soma das camadas sem estourar no fone.
      if (typeof ctx.createDynamicsCompressor === 'function') {
        const comp = ctx.createDynamicsCompressor();
        master.connect(comp); comp.connect(ctx.destination);
      } else {
        master.connect(ctx.destination);
      }
      for (const name of preset.layers) {
        const def = LAYER_DEFS[name];
        const source = ctx.createBufferSource();
        source.buffer = noiseBuffer(ctx, def.seed);
        source.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.type = def.type; filter.Q.value = def.q; filter.frequency.value = 600;
        const swell = ctx.createGain(); swell.gain.value = 1 - def.swellDepth;
        const gain = ctx.createGain(); gain.gain.value = 0;
        const pan = typeof ctx.createStereoPanner === 'function'
          ? ctx.createStereoPanner() : null;
        source.connect(filter); filter.connect(swell); swell.connect(gain);
        if (pan) { gain.connect(pan); pan.connect(master); } else gain.connect(master);
        const lfo = ctx.createOscillator();
        lfo.type = 'sine'; lfo.frequency.value = def.swellHz;
        const lfoGain = ctx.createGain(); lfoGain.gain.value = def.swellDepth;
        lfo.connect(lfoGain); lfoGain.connect(swell.gain);
        source.start(); lfo.start();
        layers.set(name, { source, filter, swell, gain, pan, lfo, lfoGain });
      }
      try { await ctx.resume?.(); } catch { /* idem */ }
    } catch {
      ctx = null; master = null; layers.clear();
    }
    return snapshot();
  }

  // Aplica o mix do núcleo com rampas suaves (sem clique/zipper).
  function update(mix) {
    lastMix = mix;
    if (!ctx || !master || !mix) return snapshot();
    setParam(master.gain, muted ? 0 : mix.master, ctx, 0.4);
    const freq = {
      shore: mix.filters?.shoreHz, shoreFar: (mix.filters?.shoreHz ?? 600) * 0.7,
      openWater: mix.filters?.openWaterHz, underwater: mix.filters?.underwaterHz,
      boat: mix.filters?.boatHz,
    };
    for (const [name, layer] of layers) {
      setParam(layer.gain.gain, mix[name] ?? 0, ctx, 0.35);
      if (freq[name]) setParam(layer.filter.frequency, freq[name], ctx, 0.5);
      // Pan só na margem (é ela que tem rumo); resto fica no centro.
      if (layer.pan && (name === 'shore' || name === 'shoreFar')) {
        setParam(layer.pan.pan, mix.pan ?? 0, ctx, 0.5);
      }
    }
    return snapshot();
  }

  function setMuted(value) {
    muted = Boolean(value);
    if (ctx && master) setParam(master.gain, muted ? 0 : (lastMix?.master ?? 0), ctx, 0.15);
    return snapshot();
  }

  function dispose() {
    for (const layer of layers.values()) {
      try { layer.source.stop(); } catch { /* já parado */ }
      try { layer.lfo.stop(); } catch { /* idem */ }
      for (const node of [layer.source, layer.filter, layer.swell, layer.gain,
        layer.pan, layer.lfo, layer.lfoGain]) {
        try { node?.disconnect?.(); } catch { /* idem */ }
      }
    }
    layers.clear();
    try { master?.disconnect?.(); } catch { /* idem */ }
    const closing = ctx;
    ctx = null; master = null;
    try { closing?.close?.(); } catch { /* idem */ }
    return snapshot();
  }

  return { unlock, update, setMuted, dispose, get snapshot() { return snapshot(); } };
}
