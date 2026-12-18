import assert from 'node:assert/strict';
import {
  CANDIDATE_WATER_AMBIENT_AUDIO, validateWaterAmbientAudio,
  audioQualityPreset, ambientWaterMix,
} from '../src/som-agua-core.mjs';
import { createWaterAmbientAudio } from '../src/som-agua-webaudio.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const testAsync = async (name, fn) => { await fn(); passed++; console.log(`ok ${passed} - ${name}`); };

test('candidato valida e segue não aprovado', () => {
  assert.equal(validateWaterAmbientAudio(CANDIDATE_WATER_AMBIENT_AUDIO).ok, true);
  assert.equal(CANDIDATE_WATER_AMBIENT_AUDIO.approved, false);
  assert.equal(validateWaterAmbientAudio({ ...CANDIDATE_WATER_AMBIENT_AUDIO, masterGain: 2 }).ok, false);
  assert.equal(validateWaterAmbientAudio(null).ok, false);
  // Regressão: config absurda passava no gate — alcance gigante fazia
  // a margem soar cheia a 5 km e escala de altura gigante anulava o
  // olho alto. Gate reprova; mix com config inválida é silêncio.
  for (const patch of [
    { audibleDistanceM: 1e308 },
    { heightScaleM: 1e308 },
    { heightScaleM: 1e-308 },
    { boatFullSpeedMps: 1e-308 },
    { boatFullSpeedMps: 1e308 },
  ]) {
    const cfg = { ...CANDIDATE_WATER_AMBIENT_AUDIO, ...patch };
    assert.equal(validateWaterAmbientAudio(cfg).ok, false, JSON.stringify(patch));
  }
  const absurdo = { ...CANDIDATE_WATER_AMBIENT_AUDIO, audibleDistanceM: 1e308 };
  assert.equal(ambientWaterMix({ distanceToWaterM: 5000, config: absurdo }).shore, 0);
});

test('qualidade off/inválida/mudo/volume zero = silêncio', () => {
  for (const input of [
    { quality: 'off', distanceToWaterM: 2 },
    { quality: 'ultra', distanceToWaterM: 2 },
    { muted: true, distanceToWaterM: 2 },
    { volume: 0, distanceToWaterM: 2 },
    { config: { schema: 'x' }, distanceToWaterM: 2 },
  ]) {
    const mix = ambientWaterMix(input);
    assert.equal(mix.master + mix.shore + mix.openWater + mix.boat, 0);
  }
  // Regressão: volume infinito silenciava o mix inteiro (finite()
  // o tratava como ilegível), contra o limite da curva — 1e308 já
  // saturava em 1. NaN/-Infinity seguem silêncio declarado.
  assert.equal(ambientWaterMix({ distanceToWaterM: 2, volume: Infinity }).master,
    ambientWaterMix({ distanceToWaterM: 2, volume: 1 }).master);
  for (const volume of [NaN, -Infinity, '1']) {
    assert.equal(ambientWaterMix({ distanceToWaterM: 2, volume }).master, 0,
      String(volume));
  }
  assert.equal(audioQualityPreset('low').layers.length, 2);
  assert.equal(audioQualityPreset('nope'), null);
  // Regressão: chave herdada do protótipo virava preset fantasma.
  for (const quality of ['constructor', '__proto__', 'toString']) {
    assert.equal(audioQualityPreset(quality), null, quality);
  }
});

test('sem distância e fora da água não inventa margem', () => {
  const mix = ambientWaterMix({ mode: 'A PÉ' });
  assert.equal(mix.source, 'none');
  assert.equal(mix.shore, 0);
  assert.equal(mix.openWater, 0);
});

test('sobre a água sem distância: água aberta soa, margem não afirmada', () => {
  // Regressão: overWater era aceito pelo núcleo (e calculado pelo
  // runtime via isWaterAt) mas ignorado — píer/veículo sobre a baía
  // sem campo de margem caía no silêncio 'none'.
  const mix = ambientWaterMix({ mode: 'A PÉ', overWater: true });
  assert.equal(mix.source, 'over-water');
  assert.ok(mix.openWater > 0.25);
  assert.equal(mix.shore, 0);
  assert.equal(mix.proximity, 0);
  // Coagido não inventa o fato; com distância medida, ela segue a fonte.
  for (const overWater of ['false', 'true', 1, []]) {
    assert.equal(ambientWaterMix({ overWater }).source, 'none', JSON.stringify(overWater));
  }
  const comDistancia = ambientWaterMix({ overWater: true, distanceToWaterM: 200 });
  assert.equal(comDistancia.source, 'distance');
  assert.equal(comDistancia.shore, 0);
  assert.ok(comDistancia.openWater > 0.25);
});

test('aboard/muted/blend coagidos não inventam água nem silenciam', () => {
  // Regressão: aboard:'false' truthy declarava in-water + casco sem
  // distância; muted:'false' silenciava; blend '0.5' coagia no clamp.
  for (const aboard of ['false', 'true', 1, []]) {
    const mix = ambientWaterMix({ aboard });
    assert.equal(mix.source, 'none', JSON.stringify(aboard));
    assert.equal(mix.openWater + mix.boat, 0);
  }
  assert.ok(ambientWaterMix({ muted: 'false', distanceToWaterM: 3 }).shore > 0);
  assert.equal(ambientWaterMix({ muted: true, distanceToWaterM: 3 }).shore, 0);
  for (const underwaterBlend of ['0.5', [0.5], true]) {
    const mix = ambientWaterMix({ mode: 'MERGULHO', underwaterBlend });
    assert.equal(mix.underwater, 0, JSON.stringify(underwaterBlend));
    assert.ok(mix.openWater > 0);
  }
  // Caminho válido intacto.
  assert.equal(ambientWaterMix({ aboard: true }).source, 'in-water');
  assert.ok(ambientWaterMix({ mode: 'MERGULHO', underwaterBlend: 0.5 }).underwater > 0);
});

test('margem perto soa, longe some, fade monotônico', () => {
  const near = ambientWaterMix({ distanceToWaterM: 3 });
  const mid = ambientWaterMix({ distanceToWaterM: 45 });
  const far = ambientWaterMix({ distanceToWaterM: 200 });
  assert.ok(near.shore > 0.4);
  assert.ok(mid.shore > 0 && mid.shore < near.shore);
  assert.equal(far.shore, 0);
  assert.equal(near.source, 'distance');
});

test('olho alto ouve mais fraco (Cidade Alta)', () => {
  const low = ambientWaterMix({ distanceToWaterM: 5, eyeHeightAboveWaterM: 2 });
  const high = ambientWaterMix({ distanceToWaterM: 5, eyeHeightAboveWaterM: 70 });
  assert.ok(high.shore < low.shore * 0.6);
  assert.ok(high.shore > 0);
  // Regressão: altura infinita valia dado ausente e a margem soava
  // cheia (0,5), contra o limite da curva (1e308 já ouvia ~0).
  const infinito = ambientWaterMix({ distanceToWaterM: 5, eyeHeightAboveWaterM: Infinity });
  assert.equal(infinito.shore, 0);
  assert.equal(infinito.openWater, 0);
  // Ausente/ilegível segue fator 1 declarado; abaixo da água idem.
  const ausente = ambientWaterMix({ distanceToWaterM: 5 });
  for (const h of [null, NaN, '70', -Infinity, -5]) {
    assert.equal(
      ambientWaterMix({ distanceToWaterM: 5, eyeHeightAboveWaterM: h }).shore,
      ausente.shore, String(h));
  }
});

test('nadando sem distância: água aberta soa, margem não afirmada', () => {
  const mix = ambientWaterMix({ mode: 'NADANDO', overWater: true });
  assert.equal(mix.source, 'in-water');
  assert.ok(mix.openWater > 0.25);
  assert.equal(mix.shore, 0);
});

test('submerso cruza para abafado e apaga superfície', () => {
  const surface = ambientWaterMix({ mode: 'NADANDO', underwaterBlend: 0 });
  const deep = ambientWaterMix({ mode: 'MERGULHO', underwaterBlend: 1 });
  assert.equal(surface.underwater, 0);
  assert.ok(deep.underwater > 0.35);
  assert.equal(deep.openWater, 0);
  assert.ok(deep.filters.underwaterHz < 260);
});

test('blend submerso NaN nao envenena o mix (regressao)', () => {
  const nan = ambientWaterMix({ mode: 'MERGULHO', underwaterBlend: NaN });
  for (const v of [nan.shore, nan.openWater, nan.underwater, nan.filters.underwaterHz]) {
    assert.ok(Number.isFinite(v), `valor nao-finito no mix: ${v}`);
  }
  assert.equal(nan.underwater, 0); // NaN declarado = superficie, nao silencio total
  assert.ok(nan.openWater > 0);
  assert.ok(ambientWaterMix({ mode: 'MERGULHO', underwaterBlend: Infinity }).underwater > 0.35);
});

test('barco: casco cresce com velocidade, parado só lapida', () => {
  const idle = ambientWaterMix({ aboard: true, mode: 'BARCO', boatSpeedMps: 0 });
  const fast = ambientWaterMix({ aboard: true, mode: 'BARCO', boatSpeedMps: 8 });
  const foot = ambientWaterMix({ distanceToWaterM: 3, boatSpeedMps: 8 });
  assert.ok(idle.boat > 0 && idle.boat < fast.boat);
  assert.ok(fast.filters.boatHz > idle.filters.boatHz);
  assert.equal(foot.boat, 0);
  // Regressão: velocidade infinita valia barco parado (finite()),
  // contra o limite da saturação — 1e308 já saturava no teto.
  const infinito = ambientWaterMix({ aboard: true, mode: 'BARCO', boatSpeedMps: Infinity });
  assert.equal(infinito.boat, fast.boat);
  assert.equal(infinito.filters.boatHz, fast.filters.boatHz);
  assert.equal(ambientWaterMix({ aboard: true, mode: 'BARCO', boatSpeedMps: NaN }).boat,
    idle.boat);
});

test('rumo da margem vira pan; sem rumo fica centro', () => {
  assert.ok(ambientWaterMix({ distanceToWaterM: 3, shoreBearingRad: Math.PI / 2 }).pan > 0.6);
  assert.ok(ambientWaterMix({ distanceToWaterM: 3, shoreBearingRad: -Math.PI / 2 }).pan < -0.6);
  assert.equal(ambientWaterMix({ distanceToWaterM: 3 }).pan, 0);
});

test('corrente reforça água aberta sem estourar teto', () => {
  const calm = ambientWaterMix({ mode: 'NADANDO', currentSpeedMps: 0 });
  const flow = ambientWaterMix({ mode: 'NADANDO', currentSpeedMps: 2 });
  assert.ok(flow.openWater > calm.openWater);
  assert.ok(flow.openWater <= 1 && flow.master <= 1);
  // Idem barco: corrente infinita satura no teto, não vale calma.
  assert.equal(ambientWaterMix({ mode: 'NADANDO', currentSpeedMps: Infinity }).openWater,
    flow.openWater);
  assert.equal(ambientWaterMix({ mode: 'NADANDO', currentSpeedMps: NaN }).openWater,
    calm.openWater);
});

test('low não cria água aberta/casco; high adiciona margem distante', () => {
  const low = ambientWaterMix({ quality: 'low', aboard: true, mode: 'BARCO', boatSpeedMps: 5, distanceToWaterM: 3 });
  assert.equal(low.openWater, 0);
  assert.equal(low.boat, 0);
  assert.ok(low.shore > 0);
  const high = ambientWaterMix({ quality: 'high', distanceToWaterM: 3 });
  assert.ok(high.shoreFar > 0 && high.shoreFar < high.shore);
});

// --- adaptador com AudioContext falso (duck-typed) ---
function fakeContextClass() {
  const made = { sources: [], oscs: [], gains: [], filters: [], panners: [], closed: false };
  class FakeParam { constructor(v = 0) { this.value = v; } setTargetAtTime(v) { this.value = v; } }
  class FakeNode {
    constructor(kind) { this.kind = kind; this.gain = new FakeParam(); this.frequency = new FakeParam(); this.Q = new FakeParam(); this.pan = new FakeParam(); this.connections = []; }
    connect(to) { this.connections.push(to); }
    disconnect() { this.connections = []; }
    start() { this.started = true; }
    stop() { this.stopped = true; }
  }
  class FakeAudioContext {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.sampleRate = 8000; this.destination = new FakeNode('destination'); }
    createGain() { const n = new FakeNode('gain'); made.gains.push(n); return n; }
    createBiquadFilter() { const n = new FakeNode('filter'); made.filters.push(n); return n; }
    createStereoPanner() { const n = new FakeNode('panner'); made.panners.push(n); return n; }
    createDynamicsCompressor() { return new FakeNode('compressor'); }
    createBufferSource() { const n = new FakeNode('source'); made.sources.push(n); return n; }
    createOscillator() { const n = new FakeNode('osc'); made.oscs.push(n); return n; }
    createBuffer(ch, len, rate) { const data = new Float32Array(len); return { getChannelData: () => data, length: len, sampleRate: rate }; }
    async resume() { this.state = 'running'; }
    async suspend() { this.state = 'suspended'; }
    async close() { made.closed = true; this.state = 'closed'; }
  }
  return { FakeAudioContext, made };
}

await testAsync('adaptador é preguiçoso: contexto só nasce no unlock', async () => {
  const { FakeAudioContext, made } = fakeContextClass();
  const audio = createWaterAmbientAudio({ AudioContextCtor: FakeAudioContext });
  assert.equal(audio.snapshot.state, 'locked');
  assert.equal(made.sources.length, 0);
  const snap = await audio.unlock();
  assert.equal(snap.state, 'running');
  assert.deepEqual(snap.layers, ['shore', 'openWater', 'underwater', 'boat']);
  assert.equal(made.sources.length, 4);
  assert.ok(made.sources.every((s) => s.started && s.loop));
  audio.dispose();
});

await testAsync('canal maior que o pedido nao estende o preenchimento do ruido', async () => {
  // Mesmo teto da chuva: pediu 32 mil amostras/camada (8 kHz x 4 s),
  // canal devolvido com length de 2 milhoes nao vira laco gigante.
  const { FakeAudioContext } = fakeContextClass();
  let escritas = 0;
  FakeAudioContext.prototype.createBuffer = () => ({
    getChannelData: () => new Proxy({ length: 2_000_000 }, {
      set(alvo, chave, valor) {
        if (chave !== 'length') escritas++;
        alvo[chave] = valor;
        return true;
      },
    }),
  });
  const audio = createWaterAmbientAudio({ AudioContextCtor: FakeAudioContext, quality: 'low' });
  const snap = await audio.unlock();
  assert.equal(snap.state, 'running');
  assert.equal(escritas, 2 * 32000); // low = shore + underwater
  audio.dispose();
});

await testAsync('update aplica ganhos/filtro/pan e mute zera master', async () => {
  const { FakeAudioContext, made } = fakeContextClass();
  const audio = createWaterAmbientAudio({ AudioContextCtor: FakeAudioContext });
  await audio.unlock();
  const mix = ambientWaterMix({ distanceToWaterM: 3, shoreBearingRad: Math.PI / 2 });
  const snap = audio.update(mix);
  assert.ok(snap.gains.shore > 0.4);
  assert.ok(made.panners.some((p) => p.pan.value > 0.6));
  const master = made.gains[0];
  assert.ok(master.gain.value > 0);
  audio.setMuted(true);
  assert.equal(master.gain.value, 0);
  audio.dispose();
  assert.equal(made.closed, true);
  assert.ok(made.sources.every((s) => s.stopped));
});

await testAsync('mix absurdo satura na régua do núcleo, sem estourar o AudioParam', async () => {
  const { FakeAudioContext, made } = fakeContextClass();
  const audio = createWaterAmbientAudio({ AudioContextCtor: FakeAudioContext });
  await audio.unlock();
  // Antes: ganho 1e308/-5, pan 1e308 e filtro -100/1e308 Hz iam
  // crus ao parâmetro (estouro) e ao snapshot.
  const snap = audio.update({
    master: 1e308, shore: -5, shoreFar: 2, openWater: '0.5',
    underwater: true, boat: 1e308, pan: 1e308, source: {},
    filters: { shoreHz: -100, openWaterHz: 1e308, underwaterHz: '220', boatHz: 0 },
  });
  assert.deepEqual(snap.gains, {
    master: 1, shore: 0, shoreFar: 1, openWater: 0, underwater: 0, boat: 1,
  });
  assert.equal(snap.pan, 1);
  assert.equal(snap.source, 'none');
  assert.ok(made.gains.every((g) => g.gain.value >= 0 && g.gain.value <= 1));
  assert.ok(made.panners.every((p) => p.pan.value >= -1 && p.pan.value <= 1));
  // Filtro inválido mantém o anterior (600); absurdo satura audível.
  assert.deepEqual(made.filters.map((f) => f.frequency.value), [600, 20000, 600, 600]);
  // Mix válido do núcleo segue exato.
  const mix = ambientWaterMix({ distanceToWaterM: 3, shoreBearingRad: Math.PI / 2 });
  const valido = audio.update(mix);
  assert.equal(valido.gains.master, mix.master);
  assert.equal(valido.gains.shore, mix.shore);
  assert.equal(valido.pan, mix.pan);
  assert.equal(valido.source, mix.source);
  assert.equal(made.filters[0].frequency.value, mix.filters.shoreHz);
  // Mix não-objeto vale zero declarado e APLICA o zero: antes o
  // update pulava a aplicação e o ganho válido anterior seguia
  // soando com o snapshot declarando gains null/source 'none'.
  for (const quebrado of [null, 'false']) {
    const zerado = audio.update(quebrado);
    assert.deepEqual(zerado.gains, {
      master: 0, shore: 0, shoreFar: 0, openWater: 0, underwater: 0, boat: 0,
    });
    assert.equal(zerado.pan, 0);
    assert.equal(zerado.source, 'none');
    assert.equal(made.gains[1].gain.value, 0); // master da água
    assert.ok(made.panners.every((p) => p.pan.value === 0));
    audio.update(mix); // válido de novo p/ o próximo quebrado zerar
  }
  // Infinito satura no limite, como 1e308 e o volume do núcleo:
  // antes ganho infinito silenciava o mix, pan infinito centrava e
  // filtro infinito mantinha o anterior. NaN segue 0/centro.
  const infinito = audio.update({
    master: Infinity, shore: Infinity, pan: Infinity,
    filters: { shoreHz: Infinity },
  });
  assert.equal(infinito.gains.master, 1);
  assert.equal(infinito.gains.shore, 1);
  assert.equal(infinito.pan, 1);
  assert.equal(made.filters[0].frequency.value, 20000);
  const negativo = audio.update({ master: -Infinity, pan: -Infinity });
  assert.equal(negativo.gains.master, 0);
  assert.equal(negativo.pan, -1);
  const nan = audio.update({ master: NaN, pan: NaN });
  assert.equal(nan.gains.master, 0);
  assert.equal(nan.pan, 0);
  audio.dispose();
});

await testAsync('sem WebAudio ou off: desligado declarado, sem exceção', async () => {
  const none = createWaterAmbientAudio({ AudioContextCtor: null });
  assert.equal(none.snapshot.state, 'unavailable');
  assert.equal((await none.unlock()).unlocked, false);
  const off = createWaterAmbientAudio({ quality: 'off', AudioContextCtor: null });
  assert.equal(off.snapshot.state, 'disabled');
  assert.equal(off.snapshot.enabled, false);
});

await testAsync('suspender/retomar: gesto pausado nao retoma, idempotente', async () => {
  const { FakeAudioContext } = fakeContextClass();
  const audio = createWaterAmbientAudio({ AudioContextCtor: FakeAudioContext });
  assert.equal(audio.suspender().suspenso, true); // antes do gesto: intencao declarada
  assert.equal((await audio.unlock()).state, 'suspended'); // nasce suspenso, nao toca no menu
  await audio.unlock(); // clique na pausa/menu nao retoma
  assert.equal(audio.snapshot.state, 'suspended');
  audio.suspender(); // idempotente
  assert.equal(audio.retomar().state, 'running');
  assert.equal(audio.snapshot.suspenso, false);
  audio.retomar(); // idempotente
  assert.equal(audio.suspender().state, 'suspended');
  assert.equal(audio.snapshot.suspenso, true);
  audio.dispose();
});

await testAsync('dispose terminal: gesto/frame tardios nao ressuscitam (regressao)', async () => {
  const { FakeAudioContext, made } = fakeContextClass();
  const audio = createWaterAmbientAudio({ AudioContextCtor: FakeAudioContext });
  await audio.unlock();
  audio.update(ambientWaterMix({ distanceToWaterM: 3 }));
  assert.equal(made.sources.length, 4);
  const snap = audio.dispose();
  assert.equal(snap.state, 'descartado');
  assert.equal(snap.gains, null);
  assert.equal(made.closed, true);
  // Antes: unlock tardio recriava contexto+4 camadas e voltava a
  // 'running'; setMuted/suspender tardios comandavam o bus.
  const tardio = await audio.unlock();
  assert.equal(tardio.state, 'descartado');
  assert.equal(tardio.unlocked, false);
  assert.deepEqual(tardio.layers, []);
  assert.equal(made.sources.length, 4);
  audio.update(ambientWaterMix({ distanceToWaterM: 3 }));
  assert.equal(audio.snapshot.gains, null);
  assert.equal(audio.setMuted(true).bus.muted, false);
  assert.equal(audio.suspender().suspenso, false);
  assert.deepEqual(audio.snapshot.bus.suspensoes, []);
  audio.dispose(); // idempotente
  assert.equal(audio.snapshot.state, 'descartado');
});

test('opções null caem no padrão declarado (mix/construtor)', () => {
  assert.deepEqual(ambientWaterMix(null), ambientWaterMix());
  const audio = createWaterAmbientAudio(null);
  assert.equal(typeof audio.update, 'function');
  audio.dispose();
});

test('getter hostil nas opções vale o padrão do campo (mix/construtor)', () => {
  const hostil = (campo, extra = {}) => ({
    ...extra, get [campo]() { throw new Error(campo); },
  });
  // Mix: campo ilegível vale o padrão, são ao lado segue falando.
  assert.equal(ambientWaterMix(hostil('distanceToWaterM', { overWater: true })).source, 'over-water');
  assert.equal(ambientWaterMix(hostil('volume', { overWater: true })).master,
    ambientWaterMix({ overWater: true }).master);
  assert.equal(ambientWaterMix(hostil('quality', { overWater: true })).source, 'over-water');
  // Getter mutante é lido uma única vez.
  let leituras = 0;
  const mutante = { overWater: true, get volume() { return ++leituras === 1 ? 1 : 0; } };
  assert.equal(ambientWaterMix(mutante).master, ambientWaterMix({ overWater: true }).master);
  assert.equal(leituras, 1);
  // Construtor: idem, sem apagar o campo são.
  const audio = createWaterAmbientAudio(hostil('quality'));
  assert.equal(audio.snapshot.quality, 'medium');
  assert.equal(audio.snapshot.enabled, true);
  audio.dispose();
  const audio2 = createWaterAmbientAudio(hostil('config', { quality: 'low' }));
  assert.equal(audio2.snapshot.quality, 'low');
  assert.equal(audio2.snapshot.approved, false);
  audio2.dispose();
  const audio3 = createWaterAmbientAudio(hostil('bus', { quality: 'high' }));
  assert.equal(audio3.snapshot.quality, 'high');
  audio3.dispose();
});

test('getter hostil no mix vale ausente sem derrubar o update', () => {
  // Antes: master/filters/source hostis lançavam no frame e
  // apagavam os ganhos sãos ao lado.
  const audio = createWaterAmbientAudio({ AudioContextCtor: null });
  const hostil = (campo, extra = {}) => ({
    ...extra, get [campo]() { throw new Error(campo); },
  });
  const snap = audio.update(hostil('master', { shore: 0.5, source: 'distance' }));
  assert.equal(snap.gains.master, 0);
  assert.equal(snap.gains.shore, 0.5);
  assert.equal(snap.source, 'distance');
  assert.equal(audio.update(hostil('filters', { master: 0.4 })).gains.master, 0.4);
  assert.equal(audio.update(hostil('source', { master: 0.4 })).source, 'none');
  const filtro = audio.update({
    master: 0.4,
    filters: hostil('shoreHz', { openWaterHz: 500 }),
  });
  assert.equal(filtro.gains.master, 0.4);
  // Getter mutante é lido uma única vez: o validado é o publicado.
  let leituras = 0;
  const mutante = { get master() { return ++leituras === 1 ? 0.5 : 0; }, shore: 0.2 };
  assert.equal(audio.update(mutante).gains.master, 0.5);
  assert.equal(leituras, 1);
  audio.dispose();
});

test('getter hostil na config reprova nomeado sem derrubar mix/criação', () => {
  // Antes: masterGain/approved hostis lançavam boom no validador, no
  // mix e na criação; quality BigInt/circular quebrava o JSON do
  // snapshot e toString hostil lançava no preset.
  const hostil = {
    ...CANDIDATE_WATER_AMBIENT_AUDIO,
    get masterGain() { throw new Error('boom'); },
  };
  const veredito = validateWaterAmbientAudio(hostil);
  assert.equal(veredito.ok, false);
  assert.ok(veredito.errors.some((e) => e.includes('masterGain')));
  assert.equal(ambientWaterMix({ mode: 'NADANDO', config: hostil }).master, 0);
  const audio = createWaterAmbientAudio({ config: hostil, AudioContextCtor: null });
  assert.equal(audio.snapshot.state, 'disabled');
  assert.equal(audio.snapshot.approved, false);
  audio.dispose();
  // Getter mutante é lido uma única vez: o validado é o usado.
  let leituras = 0;
  const mutante = {
    ...CANDIDATE_WATER_AMBIENT_AUDIO,
    get masterGain() { return ++leituras === 1 ? 0.55 : 1e308; },
  };
  assert.equal(ambientWaterMix({ mode: 'NADANDO', config: mutante }).master,
    ambientWaterMix({ mode: 'NADANDO' }).master);
  assert.equal(leituras, 1);
  assert.equal(audioQualityPreset({ toString() { throw new Error('boom'); } }), null);
  for (const quality of [10n, { self: null }, Symbol('x')]) {
    if (quality && typeof quality === 'object') quality.self = quality;
    const a = createWaterAmbientAudio({ quality, AudioContextCtor: null });
    assert.equal(a.snapshot.quality, '(nao-texto)');
    assert.doesNotThrow(() => JSON.stringify(a.snapshot));
    a.dispose();
  }
  // Quality/source texto gigante não incham o snapshot: teto 160.
  const gigante = 'z'.repeat(100000);
  const a = createWaterAmbientAudio({ quality: gigante, AudioContextCtor: null });
  assert.equal(a.snapshot.quality.length, 160);
  assert.equal(a.update({ master: 0.5, source: gigante }).source.length, 160);
  a.dispose();
});

await testAsync('valor lançado ilegível no unlock vira erro declarado', async () => {
  // createBuffer lançando Object.create(null): o catch lançava de
  // novo no String(e?.message ?? e) e o unlock rejeitava.
  class CtorIlegivel {
    constructor() {
      this.state = 'running'; this.currentTime = 0; this.sampleRate = 44100;
      this.destination = {};
    }
    createGain() { return { gain: { value: 0 }, connect() {}, disconnect() {} }; }
    createDynamicsCompressor() { return { connect() {}, disconnect() {} }; }
    createBufferSource() {
      return { buffer: null, loop: false, connect() {}, start() {}, stop() {}, disconnect() {} };
    }
    createBuffer() { throw Object.create(null); }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  }
  const audio = createWaterAmbientAudio({ AudioContextCtor: CtorIlegivel });
  const snap = await audio.unlock();
  assert.equal(snap.state, 'erro');
  assert.match(snap.erro, /erro sem mensagem/);
  assert.deepEqual(snap.layers, []);
  audio.dispose();
});


await testAsync('falha no meio da camada nao deixa fonte iniciada orfa', async () => {
  // Regressão: lfo.start da 2ª camada lançando após source.start
  // deixava a fonte fora do mapa de camadas — desmontar/dispose
  // nunca a paravam nem desconectavam (loop órfão no bus).
  const { FakeAudioContext, made } = fakeContextClass();
  let oscs = 0;
  class CtxFalhaLfo extends FakeAudioContext {
    createOscillator() {
      const n = super.createOscillator();
      if (++oscs === 2) n.start = () => { throw new Error('boom-lfo'); };
      return n;
    }
  }
  const audio = createWaterAmbientAudio({ AudioContextCtor: CtxFalhaLfo });
  const snap = await audio.unlock();
  assert.equal(snap.state, 'erro');
  assert.deepEqual(snap.layers, []);
  assert.equal(made.sources.length, 2);
  assert.ok(made.sources.every((s) => s.started && s.stopped
    && s.connections.length === 0), 'toda fonte iniciada parou e desconectou');
  assert.ok(made.oscs.every((o) => o.stopped && o.connections.length === 0));
  audio.dispose();
  assert.ok(made.sources.every((s) => s.stopped && s.connections.length === 0));
});

await testAsync('parametro/contexto que quebra apos unlock nao lanca no update/snapshot', async () => {
  // Regressão: setTargetAtTime que só quebra depois do unlock (e
  // state/currentTime hostis) lançava o erro cru no update() do
  // frame e no snapshot; agora cai na escrita direta declarada e
  // estado ilegível vale 'desconhecido', nunca 'running' fingido.
  const { FakeAudioContext, made } = fakeContextClass();
  const audio = createWaterAmbientAudio({ AudioContextCtor: FakeAudioContext, quality: 'low' });
  await audio.unlock();
  for (const g of made.gains) {
    g.gain.setTargetAtTime = () => { throw new Error('boom-param'); };
  }
  const ctx = audio.bus.contexto;
  Object.defineProperty(ctx, 'currentTime', { get() { throw new Error('boom-tempo'); } });
  const snap = audio.update({ master: 0.5, shore: 0.4, filters: { shoreHz: 800 } });
  assert.equal(snap.gains.master, 0.5);
  assert.ok(made.gains.some((g) => g.gain.value === 0.5), 'escrita direta aplicou');
  Object.defineProperty(ctx, 'state', { get() { throw new Error('boom-state'); } });
  assert.equal(audio.snapshot.state, 'desconhecido');
  assert.doesNotThrow(() => JSON.stringify(audio.snapshot));
  audio.dispose();
});

console.log(`\n${passed}/${passed} verdes`);
