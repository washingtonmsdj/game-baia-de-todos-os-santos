// Teste da qualidade adaptativa por FPS (núcleo puro + contrato
// main/pauseMenu). Sem navegador: relógio simulado frame a frame.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdaptiveQuality, ESCALAS_QUALIDADE } from '../src/qualidadeAdaptativa.js';
import { defaultSettings, htmlPausa, normalizeSettings } from '../src/pauseMenu.js';

let passou = 0;
const check = (nome, fn) => { fn(); passou += 1; console.log(`ok ${passou} - ${nome}`); };

// Alimenta `segundos` de frames a `fps`; devolve decisões com mudança.
function alimentar(q, relogio, fps, segundos) {
  const mudancas = [];
  const frameMs = 1000 / fps;
  const frames = Math.round(fps * segundos);
  for (let i = 0; i < frames; i += 1) {
    relogio.now += frameMs;
    const d = q.push(frameMs, relogio.now);
    if (d.changed) mudancas.push(d);
  }
  return mudancas;
}
const nova = (opts) => {
  const q = createAdaptiveQuality({ targetFps: 30, ...opts });
  q.setEnabled(true);
  return [q, { now: 0 }];
};

check('manual desligada nunca muda escala', () => {
  const q = createAdaptiveQuality({ targetFps: 30 });
  const relogio = { now: 0 };
  assert.equal(alimentar(q, relogio, 10, 10).length, 0);
  assert.equal(q.snapshot().escala, 1);
  assert.equal(q.snapshot().ativo, false);
});

check('aquecimento: FPS baixo no boot nao derruba qualidade', () => {
  const [q, relogio] = nova();
  assert.equal(alimentar(q, relogio, 10, 2.9).length, 0);
  assert.equal(q.snapshot().escala, 1);
});

check('FPS metade do alvo desce 2 degraus (1 -> 0.7)', () => {
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1); // passa o aquecimento
  const mudancas = alimentar(q, relogio, 15, 2.2);
  assert.equal(mudancas.length, 1);
  assert.equal(q.snapshot().escala, 0.7);
  assert.equal(q.snapshot().nivel, 'media');
  assert.match(q.snapshot().ultimoMotivo, /abaixo de 70%/);
});

check('FPS a 77-80% do alvo NAO desce (gargalo nao e pixel)', () => {
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1);
  alimentar(q, relogio, 23, 6); // foto do dono: 23/30 = 77%
  assert.equal(q.snapshot().escala, 1);
  alimentar(q, relogio, 24, 4);
  assert.equal(q.snapshot().escala, 1);
});

check('FPS abaixo de 70% desce 1 degrau (1 -> 0.85)', () => {
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1);
  alimentar(q, relogio, 20, 2.2); // 67%
  assert.equal(q.snapshot().escala, 0.85);
});

check('FPS no alvo sustentado sobe de volta apos resfriamento', () => {
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1);
  alimentar(q, relogio, 15, 2.2); // cai para 0.7
  assert.equal(q.snapshot().escala, 0.7);
  alimentar(q, relogio, 30, 4); // bom, mas em resfriamento
  assert.equal(q.snapshot().escala, 0.7);
  alimentar(q, relogio, 30, 6); // confirma pos-resfriamento e sobe 1 degrau
  assert.equal(q.snapshot().escala, 0.85);
});

check('hitch isolado e frame de pausa nao derrubam', () => {
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1);
  relogio.now += 1000;
  assert.equal(q.push(1000, relogio.now).changed, false); // pausa/carga
  relogio.now += 100;
  q.push(100, relogio.now); // hitch unico dentro da janela boa
  alimentar(q, relogio, 30, 2.2);
  assert.equal(q.snapshot().escala, 1);
});

check('piso minimo 0.7 declarado, nao desce alem', () => {
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1);
  alimentar(q, relogio, 10, 12);
  assert.equal(q.snapshot().escala, ESCALAS_QUALIDADE.at(-1));
  assert.equal(q.snapshot().escala, 0.7);
  assert.equal(q.snapshot().nivel, 'media');
  const antes = q.snapshot().mudancas;
  alimentar(q, relogio, 10, 4);
  assert.equal(q.snapshot().mudancas, antes);
  assert.match(q.snapshot().ultimoMotivo, /escala minima/);
});

check('sem limite (0) vira alvo 60: 40 FPS desce', () => {
  const [q, relogio] = nova();
  q.setTargetFps(0);
  assert.equal(q.snapshot().alvoFps, 60);
  alimentar(q, relogio, 60, 3.1);
  alimentar(q, relogio, 40, 2.2); // 67% de 60
  assert.ok(q.snapshot().escala < 1);
});

check('religar mantem escala aprendida; setEnabled idempotente', () => {
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1);
  alimentar(q, relogio, 15, 2.2);
  assert.equal(q.snapshot().escala, 0.7);
  q.setEnabled(true); // idempotente: nao reinicia aquecimento
  q.setEnabled(false);
  q.setEnabled(true);
  assert.equal(q.snapshot().escala, 0.7);
});

check('contrato menu: automatica e padrao e opcao; manual preservado', () => {
  assert.equal(defaultSettings().qualidade, 'automatica');
  assert.equal(normalizeSettings({ qualidade: 'baixa' }).qualidade, 'baixa');
  assert.equal(normalizeSettings({ qualidade: 'ultra' }).qualidade, 'automatica');
  assert.match(htmlPausa(defaultSettings()), /Automática \(ajusta pelo FPS\)/);
});

check('contrato main: aplica escala, alimenta FPS e expoe snapshot', () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  for (const trecho of [
    "from './qualidadeAdaptativa.js'",
    "s.qualidade==='automatica'",
    'qualidadeAdaptativa.push(dt*1000,now)',
    'qualidadeAdaptativa:qualidadeAdaptativa.snapshot()',
    'aplicarPixelRatio(decisaoQualidade.escala)',
  ]) assert.ok(main.includes(trecho), `main sem: ${trecho}`);
});

console.log(`\n${passou}/${passou} verdes`);
