// Teste do som da chuva (lane 3 rodada 10) com AudioContext falso:
// opt-in, gesto, mudo, fade por clima e snapshot honesto.
// Uso: node scripts/test-clima-audio.mjs
import assert from 'node:assert/strict';
import { createClimaAudio } from '../src/climaAudio.js';

let n = 0;
const ok = (nome, fn) => { fn(); n++; console.log('ok', nome); };

function contextoFalso() {
  const ganhos = [];
  const ctx = {
    sampleRate: 8000, currentTime: 10, state: 'running', destination: {},
    createBuffer: (canais, len) => ({ getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => ({ buffer: null, loop: false, connect() {}, start() { this.iniciou = true; }, stop() {} }),
    createBiquadFilter: () => ({ type: '', frequency: { value: 0 }, connect() {} }),
    createGain: () => {
      const g = { gain: { value: 0, setTargetAtTime(alvo) { ganhos.push(alvo); this.value = alvo; } }, connect() {} };
      return g;
    },
    resume() { this.state = 'running'; },
    close() { this.state = 'closed'; },
  };
  return { ctx, ganhos };
}

ok('sem ?audio=1 nao nasce contexto e declara motivo', () => {
  const a = createClimaAudio({ enabled: false, clima: 'chuva', createContext: () => { throw new Error('nao devia criar'); } });
  assert.equal(a.unlock().estado, 'desligado-sem-audio-1');
  assert.equal(a.snapshot().ganhoAlvo, 0);
});

ok('aguardando gesto ate unlock; chuva toca com ganho', () => {
  const { ctx, ganhos } = contextoFalso();
  const a = createClimaAudio({ enabled: true, clima: 'chuva', createContext: () => ctx });
  assert.equal(a.snapshot().estado, 'aguardando-gesto');
  const s = a.unlock();
  assert.equal(s.estado, 'tocando');
  assert.ok(s.ganhoAlvo > 0 && s.ganhoAlvo < 0.1);
  assert.equal(ganhos.at(-1), s.ganhoAlvo);
});

ok('sair da chuva zera o ganho; voltar restaura', () => {
  const { ctx, ganhos } = contextoFalso();
  const a = createClimaAudio({ enabled: true, clima: 'chuva', createContext: () => ctx });
  a.unlock();
  assert.equal(a.setClima('dia').estado, 'fora-da-chuva');
  assert.equal(ganhos.at(-1), 0);
  assert.equal(a.setClima('chuva').estado, 'tocando');
  assert.ok(ganhos.at(-1) > 0);
});

ok('mudo silencia mesmo na chuva; desmutar volta', () => {
  const { ctx, ganhos } = contextoFalso();
  const a = createClimaAudio({ enabled: true, clima: 'chuva', createContext: () => ctx });
  a.unlock();
  assert.equal(a.setMuted(true).estado, 'silenciado');
  assert.equal(ganhos.at(-1), 0);
  assert.equal(a.setMuted(false).estado, 'tocando');
});

ok('clima invalido mantem o atual, nao inventa', () => {
  const a = createClimaAudio({ enabled: true, clima: 'nevoa' });
  assert.equal(a.setClima('nevasca').clima, 'nevoa');
  assert.equal(createClimaAudio({ clima: 'x' }).snapshot().clima, 'dia');
});

ok('erro ao criar contexto vira estado declarado, sem quebrar', () => {
  const a = createClimaAudio({ enabled: true, clima: 'chuva', createContext: () => { throw new Error('sem audio'); } });
  const s = a.unlock();
  assert.equal(s.estado, 'erro');
  assert.match(s.erro, /sem audio/);
});

console.log(`test-clima-audio ${n}/${n}`);
