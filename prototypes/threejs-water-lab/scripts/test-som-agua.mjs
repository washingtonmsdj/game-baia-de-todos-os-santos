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
  assert.equal(audioQualityPreset('low').layers.length, 2);
  assert.equal(audioQualityPreset('nope'), null);
});

test('sem distância e fora da água não inventa margem', () => {
  const mix = ambientWaterMix({ mode: 'A PÉ' });
  assert.equal(mix.source, 'none');
  assert.equal(mix.shore, 0);
  assert.equal(mix.openWater, 0);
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

test('barco: casco cresce com velocidade, parado só lapida', () => {
  const idle = ambientWaterMix({ aboard: true, mode: 'BARCO', boatSpeedMps: 0 });
  const fast = ambientWaterMix({ aboard: true, mode: 'BARCO', boatSpeedMps: 8 });
  const foot = ambientWaterMix({ distanceToWaterM: 3, boatSpeedMps: 8 });
  assert.ok(idle.boat > 0 && idle.boat < fast.boat);
  assert.ok(fast.filters.boatHz > idle.filters.boatHz);
  assert.equal(foot.boat, 0);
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

await testAsync('sem WebAudio ou off: desligado declarado, sem exceção', async () => {
  const none = createWaterAmbientAudio({ AudioContextCtor: null });
  assert.equal(none.snapshot.state, 'unavailable');
  assert.equal((await none.unlock()).unlocked, false);
  const off = createWaterAmbientAudio({ quality: 'off', AudioContextCtor: null });
  assert.equal(off.snapshot.state, 'disabled');
  assert.equal(off.snapshot.enabled, false);
});

console.log(`\n${passed}/${passed} verdes`);
