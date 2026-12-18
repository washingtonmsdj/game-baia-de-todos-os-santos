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
import { createAudioBus, busAudioValido } from './audioBus.js';
import { mensagemDeErro } from './bootScreen.js';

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

// Mix fora do núcleo (manual/corrompido) não vai cru ao AudioParam:
// ganho 1e308/-5, pan 1e308 e filtro -100/1e308 Hz estouravam o
// som e o snapshot publicava o absurdo. Mesma régua do núcleo
// (ganhos 0..1 via clamp01, pan do StereoPanner -1..1); filtro só
// frequência audível de verdade, inválida mantém a anterior (como
// o 0 já fazia). Não-finito vira 0, como o setParam já declarava.
const ganho01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const panOk = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(-1, v)) : 0);
const freqOk = (v) => (Number.isFinite(v) && v > 0 ? Math.min(v, 20000) : null);
function normalizarMix(mix) {
  if (!mix || typeof mix !== 'object') return null;
  const f = mix.filters && typeof mix.filters === 'object' ? mix.filters : {};
  return {
    master: ganho01(mix.master), shore: ganho01(mix.shore),
    shoreFar: ganho01(mix.shoreFar), openWater: ganho01(mix.openWater),
    underwater: ganho01(mix.underwater), boat: ganho01(mix.boat),
    pan: panOk(mix.pan),
    source: typeof mix.source === 'string' && mix.source ? mix.source : 'none',
    filters: {
      shoreHz: freqOk(f.shoreHz), openWaterHz: freqOk(f.openWaterHz),
      underwaterHz: freqOk(f.underwaterHz), boatHz: freqOk(f.boatHz),
    },
  };
}

const setParam = (param, value, ctx, tau = 0.25) => {
  // NaN/Infinity em AudioParam lança ou envenena o ganho p/ sempre:
  // valor não-finito vira 0 declarado, nunca exceção no frame.
  if (!param || !Number.isFinite(value)) {
    if (param && Number.isFinite(param.value)) param.value = 0;
    return;
  }
  if (typeof param.setTargetAtTime === 'function' && ctx) {
    param.setTargetAtTime(value, ctx.currentTime || 0, tau);
  } else {
    param.value = value;
  }
};

export function createWaterAmbientAudio(opcoes = {}) {
  // Opções não-objeto (null de save/URL/config) lançavam TypeError
  // opaco na desestruturação; fora do contrato vale o padrão
  // inteiro declarado (mesma régua de planoCsm2/configSombra).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const {
    config = CANDIDATE_WATER_AMBIENT_AUDIO,
    quality = 'medium',
    AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext || null,
    bus = null,
  } = opcoes;
  const preset = audioQualityPreset(quality);
  const valid = validateWaterAmbientAudio(config).ok;
  // Barramento único (audioBus.js): sem bus injetado cria o próprio;
  // o main injeta o compartilhado com a chuva (um só contexto).
  // Injetado malformado vale ausente (régua em audioBus.js): próprio
  // declarado, em vez de snapshot lançando TypeError.
  const busInjetado = busAudioValido(bus) ? bus : null;
  const barramento = busInjetado ?? createAudioBus({ AudioContextCtor });
  let ctx = null;
  let master = null;
  let erro = null;
  const layers = new Map(); // nome -> {source,filter,swell,gain,pan,lfo,lfoGain}
  let lastMix = null;
  let muted = false;
  let suspenso = false;
  let descartado = false; // dispose terminal (como clima/céu/sombra)

  const snapshot = () => ({
    enabled: Boolean(preset?.layers.length && valid),
    approved: config?.approved === true,
    quality,
    state: descartado ? 'descartado'
      : !preset?.layers.length || !valid ? 'disabled'
      : !AudioContextCtor && !busInjetado ? 'unavailable'
      : erro && !ctx ? 'erro'
      : !ctx ? 'locked' : (ctx.state || 'running'),
    erro: ctx ? null : (erro ?? barramento.snapshot().erro),
    bus: barramento.snapshot(),
    unlocked: Boolean(ctx),
    muted,
    suspenso,
    layers: [...layers.keys()],
    gains: lastMix ? {
      master: lastMix.master, shore: lastMix.shore, shoreFar: lastMix.shoreFar,
      openWater: lastMix.openWater, underwater: lastMix.underwater, boat: lastMix.boat,
    } : null,
    pan: lastMix?.pan ?? 0,
    source: lastMix?.source ?? 'none',
  });

  // Desmonta camadas+master (parcial de erro, dispose ou troca de
  // contexto do bus): para fontes/LFOs e desconecta tudo, sem órfão.
  function desmontar() {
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
    ctx = null; master = null;
  }

  // Só chamar de gesto do usuário (clique/tecla): cria e resume o
  // contexto. Idempotente; falha vira estado declarado, não exceção.
  async function unlock() {
    // Gesto tardio pós-dispose (HMR) recriava contexto+camadas e
    // ressuscitava a água sobre o bus já fechado pelo dono — o
    // irmão climaAudio já era terminal, este não.
    if (descartado) return snapshot();
    if (ctx) {
      // Gesto com o jogo pausado (clique na pausa/menu) nao retoma;
      // garantir() do bus respeita a suspensão por origem. Se o bus
      // recriou o contexto (fechado por fora), as camadas apontam p/
      // master morto: desmonta e religa abaixo (onda 12).
      barramento.garantir();
      if (barramento.contexto === ctx) return snapshot();
      desmontar();
    }
    if (!preset?.layers.length || !valid) return snapshot();
    if (!barramento.garantir()) {
      erro = barramento.snapshot().erro;
      return snapshot();
    }
    const c = barramento.contexto;
    try {
      master = c.createGain();
      master.gain.value = 0;
      // Master da água -> master do bus -> compressor comum: a soma
      // chuva+água tem teto único (antes compressor só da água).
      master.connect(barramento.entrada);
      for (const name of preset.layers) {
        const def = LAYER_DEFS[name];
        const source = c.createBufferSource();
        source.buffer = noiseBuffer(c, def.seed);
        source.loop = true;
        const filter = c.createBiquadFilter();
        filter.type = def.type; filter.Q.value = def.q; filter.frequency.value = 600;
        const swell = c.createGain(); swell.gain.value = 1 - def.swellDepth;
        const gain = c.createGain(); gain.gain.value = 0;
        const pan = typeof c.createStereoPanner === 'function'
          ? c.createStereoPanner() : null;
        source.connect(filter); filter.connect(swell); swell.connect(gain);
        if (pan) { gain.connect(pan); pan.connect(master); } else gain.connect(master);
        const lfo = c.createOscillator();
        lfo.type = 'sine'; lfo.frequency.value = def.swellHz;
        const lfoGain = c.createGain(); lfoGain.gain.value = def.swellDepth;
        lfo.connect(lfoGain); lfoGain.connect(swell.gain);
        source.start(); lfo.start();
        layers.set(name, { source, filter, swell, gain, pan, lfo, lfoGain });
      }
      ctx = c;
      erro = null; // sucesso após erro limpa o estado (crítico #4)
    } catch (e) {
      // Para fontes já iniciadas e desconecta o parcial; o contexto
      // é do bus (pode ter a chuva tocando) — quem fecha parcial de
      // criação é o bus, aqui não se vaza nó nem fonte órfã.
      erro = mensagemDeErro(e).slice(0, 160);
      desmontar();
    }
    // Religou em contexto novo com mix conhecido: reaplica já, sem
    // esperar o próximo update do frame p/ sair do silêncio.
    if (ctx && lastMix) update(lastMix);
    return snapshot();
  }

  // Aplica o mix do núcleo com rampas suaves (sem clique/zipper).
  function update(mix) {
    if (descartado) return snapshot(); // frame tardio não grava mix morto
    lastMix = normalizarMix(mix);
    if (!ctx || !master || !lastMix) return snapshot();
    setParam(master.gain, muted ? 0 : lastMix.master, ctx, 0.4);
    const freq = {
      shore: lastMix.filters.shoreHz,
      shoreFar: lastMix.filters.shoreHz ? lastMix.filters.shoreHz * 0.7 : null,
      openWater: lastMix.filters.openWaterHz,
      underwater: lastMix.filters.underwaterHz,
      boat: lastMix.filters.boatHz,
    };
    for (const [name, layer] of layers) {
      setParam(layer.gain.gain, lastMix[name] ?? 0, ctx, 0.35);
      if (freq[name]) setParam(layer.filter.frequency, freq[name], ctx, 0.5);
      // Pan só na margem (é ela que tem rumo); resto fica no centro.
      if (layer.pan && (name === 'shore' || name === 'shoreFar')) {
        setParam(layer.pan.pan, lastMix.pan, ctx, 0.5);
      }
    }
    return snapshot();
  }

  function setMuted(value) {
    if (descartado) return snapshot(); // não comanda o bus compartilhado alheio
    muted = value === true; // 'false' truthy não silencia
    if (ctx && master) setParam(master.gain, muted ? 0 : (lastMix?.master ?? 0), ctx, 0.15);
    // Qualidade off/config inválida não comanda o mudo do bus alheio.
    if (preset?.layers.length && valid) barramento.setMuted(muted);
    return snapshot();
  }

  // Pausa/menu/aba oculta (main.js sincroniza): idempotente, so age
  // na transicao. state ja deriva de ctx.state ('suspended'); o
  // campo suspenso declara a intencao mesmo antes de o contexto
  // existir. retomar() nunca cria contexto (so unlock, no gesto).
  function suspender() {
    if (descartado || !preset?.layers.length || !valid || suspenso) return snapshot();
    suspenso = true;
    barramento.suspender('agua');
    return snapshot();
  }

  function retomar() {
    if (descartado || !suspenso) return snapshot();
    suspenso = false;
    barramento.retomar('agua');
    if (master && lastMix) setParam(master.gain, muted ? 0 : lastMix.master, ctx, 0.15);
    return snapshot();
  }

  function dispose() {
    if (descartado) return snapshot(); // idempotente: não refechar bus alheio
    descartado = true;
    desmontar();
    lastMix = null; // snapshot não declara ganho de camada morta
    // Libera a própria suspensão: dispose suspenso deixava o bus
    // compartilhado suspenso p/ sempre (chuva muda, onda 12).
    if (suspenso) { suspenso = false; barramento.retomar('agua'); }
    erro = null;
    // Bus compartilhado tem dono (main): só o próprio é fechado
    // (inclusive o que substituiu um injetado malformado).
    if (!busInjetado) barramento.dispose();
    return snapshot();
  }

  return { unlock, update, setMuted, suspender, retomar, dispose, bus: barramento, get snapshot() { return snapshot(); } };
}
