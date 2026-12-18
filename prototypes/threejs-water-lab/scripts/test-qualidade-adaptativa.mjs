// Teste da qualidade adaptativa por FPS (núcleo puro + contrato
// main/pauseMenu). Sem navegador: relógio simulado frame a frame.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAdaptiveQuality, ESCALAS_QUALIDADE, NIVEIS_QUALIDADE, tierCeu } from '../src/qualidadeAdaptativa.js';
import { defaultSettings, htmlPausa, normalizeSettings } from '../src/pauseMenu.js';
import { createPerfTracker } from '../src/perfSnapshot.js';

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

check('alvo baixo de PC fraco: FPS real metade do alvo desce', () => {
  // Cap fixo de 100 ms criava piso de 10 FPS na janela: alvo 10
  // (manifesto de PC fraco) com 5 FPS reais nunca descia — preso
  // em alta/tier do céu cheio justamente no PC que não aguenta.
  const [q, relogio] = nova({ targetFps: 10 });
  alimentar(q, relogio, 10, 3.1); // passa o aquecimento no alvo
  alimentar(q, relogio, 5, 6); // metade do alvo sustentado
  assert.equal(q.snapshot().escala, 0.7);
  assert.equal(q.snapshot().nivel, 'media');
  assert.ok(q.snapshot().fpsJanela <= 5.5, `fpsJanela ${q.snapshot().fpsJanela}`);
  // Hitch isolado em alvo baixo segue sem derrubar sozinho.
  const [q2, r2] = nova({ targetFps: 10 });
  alimentar(q2, r2, 10, 3.1);
  r2.now += 1000;
  q2.push(1000, r2.now);
  alimentar(q2, r2, 10, 4);
  assert.equal(q2.snapshot().escala, 1);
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

check('opcoes NaN caem no padrao (aquecimento/janela vivos)', () => {
  const [q, relogio] = nova({ warmupMs: NaN, windowMs: NaN, cooldownMs: NaN });
  const mudancas = alimentar(q, relogio, 10, 2); // dentro do aquecimento
  assert.equal(mudancas.length, 0);
  assert.equal(q.escala(), 1);
});

check('relogio para tras reinicia sem travar a decisao', () => {
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 5);
  const d = q.push(33, 10); // fonte de tempo trocou
  assert.equal(d.changed, false);
  assert.match(d.motivo, /relogio reiniciado/);
});

check('perf tracker: capacity invalida nao vaza nem esvazia', () => {
  const p = createPerfTracker({ capacity: NaN, longFrameMs: NaN });
  for (let i = 0; i < 1000; i += 1) p.push(16, 1);
  assert.equal(p.snapshot().samples, 240);
  const p2 = createPerfTracker({ capacity: 0 });
  p2.push(100, 1);
  assert.equal(p2.snapshot().samples, 1);
  assert.equal(p2.snapshot().longFrames, 1);
});

check('tier do ceu: nome herdado do Object cai p/ alta declarado', () => {
  assert.equal(tierCeu('constructor').nivel, 'alta');
  assert.equal(tierCeu('__proto__').nivel, 'alta');
  assert.equal(tierCeu('media').nivel, 'media');
  // Objeto não é nível: toString hostil lançava no hasOwn e objeto
  // coagido escolhia tier sem ser nome declarado.
  assert.equal(tierCeu({ toString() { throw new Error('hostil'); } }).nivel, 'alta');
  assert.equal(tierCeu({ toString: () => 'media' }).nivel, 'alta');
  assert.equal(tierCeu(Symbol('media')).nivel, 'alta');
  assert.equal(tierCeu(2).nivel, 'media');
});

check('regua congelada e targetFps 0 do construtor = sem limite (60)', () => {
  assert.ok(Object.isFrozen(ESCALAS_QUALIDADE) && Object.isFrozen(NIVEIS_QUALIDADE));
  assert.equal(createAdaptiveQuality({ targetFps: 0 }).snapshot().alvoFps, 60);
});

check('buraco longo descarta janela velha sem decidir na volta', () => {
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1);
  alimentar(q, relogio, 15, 2.2); // cai p/ 0.7
  alimentar(q, relogio, 30, 1.9); // janela boa quase fechando
  relogio.now += 60000; // alt-tab: main nem chama push sem foco
  const d = q.push(33, relogio.now);
  assert.equal(d.changed, false);
  assert.match(d.motivo, /janela velha descartada/);
  assert.equal(q.snapshot().escala, 0.7);
  assert.equal(q.snapshot().fpsJanela, 0);
});

check('buraco repetido e FPS extremo sustentado: desce a escala', () => {
  // Frame a cada 11 s: todo push caía no descarte de janela velha
  // e a escala ficava em alta p/ sempre (a 9 s/frame descia p/
  // 0,7). O 1º buraco descarta (volta de alt-tab); do 2º seguido
  // em diante a amostra conta capada e a janela fecha descendo.
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1); // passa o aquecimento
  relogio.now += 11000;
  assert.match(q.push(250, relogio.now).motivo, /janela velha descartada/);
  assert.equal(q.snapshot().escala, 1, 'buraco isolado puniu a escala');
  for (let i = 0; i < 25; i += 1) { relogio.now += 11000; q.push(250, relogio.now); }
  assert.equal(q.snapshot().escala, 0.7, 'buraco repetido nunca desceu');
  assert.equal(q.snapshot().nivel, 'media');
  // Volta isolada depois de ritmo normal descarta de novo, sem
  // punir: sequência de buracos zera no push normal.
  const [q2, r2] = nova();
  alimentar(q2, r2, 30, 3.1);
  r2.now += 60000;
  assert.match(q2.push(33, r2.now).motivo, /janela velha descartada/);
  alimentar(q2, r2, 30, 4); // ritmo normal de volta
  r2.now += 60000;
  assert.match(q2.push(33, r2.now).motivo, /janela velha descartada/);
  assert.equal(q2.snapshot().escala, 1, 'voltas isoladas de alt-tab puniram');
});

check('alt-tab curto (9 s) nao fecha janela velha na volta', () => {
  // O descarte de janela velha só valia p/ buraco > 10 s: alt-tab
  // de 9 s (main não chama push sem foco) escapava e o 1º push da
  // volta fechava a janela de antes da pausa, derrubando escala
  // 1 -> 0,7 e o tier do céu p/ media (sem PMREM) por FPS de
  // outra era. Buraco maior que a própria janela já descarta.
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1); // passa o aquecimento
  alimentar(q, relogio, 15, 1.27); // 19 frames: janela quase fechando
  relogio.now += 9000; // alt-tab curto
  const d = q.push(250, relogio.now); // volta, dt clampado no main
  assert.equal(d.changed, false, 'volta de alt-tab curto derrubou a escala');
  assert.match(d.motivo, /janela velha descartada/);
  assert.equal(q.snapshot().escala, 1);
  assert.equal(q.snapshot().tierCeu.nivel, 'alta');
  // FPS bom fresco depois da volta não herda a janela velha:
  // nenhuma descida tardia pela era anterior.
  assert.equal(alimentar(q, relogio, 30, 4).length, 0);
  assert.equal(q.snapshot().escala, 1);
  // Simétrico: janela boa velha não conta p/ subir na volta.
  const [q2, r2] = nova();
  alimentar(q2, r2, 30, 3.1);
  alimentar(q2, r2, 15, 2.2); // desce p/ 0,7
  alimentar(q2, r2, 30, 1.9); // janela boa quase fechando
  r2.now += 3000; // buraco > janela (2 s), abaixo do limiar antigo
  const d2 = q2.push(33, r2.now);
  assert.equal(d2.changed, false);
  assert.match(d2.motivo, /janela velha descartada/);
  assert.equal(q2.snapshot().escala, 0.7);
});

check('perf tracker: capacity gigante limitada e media nao estoura', () => {
  const p = createPerfTracker({ capacity: 1e9 });
  for (let i = 0; i < 4000; i += 1) p.push(16, 1);
  assert.equal(p.snapshot().samples, 3600);
  const p2 = createPerfTracker();
  p2.push(1e308, 1e308); p2.push(1e308, 1e308);
  assert.ok(Number.isFinite(p2.snapshot().frameMsAvg));
  assert.ok(Number.isFinite(p2.snapshot().cpuMsAvg));
});

check('perf tracker: totalSamples monotônico além do cap, reset zera', () => {
  const p = createPerfTracker();
  for (let i = 0; i < 1000; i += 1) p.push(16, 1);
  assert.equal(p.snapshot().samples, 240);
  assert.equal(p.snapshot().totalSamples, 1000);
  p.push(NaN, 1); // intervalo inválido não conta no denominador
  assert.equal(p.snapshot().totalSamples, 1000);
  // Intervalo abaixo de 1 ms (FPS > teto de sanidade) idem:
  // não publica p95 ~0 nem dilui o % de long frames; no piso
  // exato (1 ms = 1000 FPS) a amostra segue valendo.
  const pMin = createPerfTracker();
  for (let i = 0; i < 240; i += 1) pMin.push(1e-9, 0.5);
  assert.equal(pMin.snapshot().samples, 0);
  assert.equal(pMin.snapshot().totalSamples, 0);
  assert.equal(pMin.snapshot().frameMsP95, null);
  assert.ok(pMin.snapshot().cpuMsAvg > 0); // CPU < 1 ms é legítima
  pMin.push(1, 0.5);
  assert.equal(pMin.snapshot().totalSamples, 1);
  assert.equal(pMin.snapshot().frameMsP95, 1);
  p.reset();
  assert.equal(p.snapshot().totalSamples, 0);
});

check('opcoes null/coagidas nao inventam alvo nem apagam histerese', () => {
  // null lançava na desestruturação; Number(null/false/'') === 0
  // inventava "sem limite" (alvo 60) e zerava warmup/window/
  // cooldown — a escala despencava p/ media (tier do céu sem
  // PMREM) no boot, sem aquecimento nenhum.
  assert.equal(createAdaptiveQuality(null).snapshot().alvoFps, 30);
  for (const lixo of [null, false, '', '0', '30', []]) {
    assert.equal(createAdaptiveQuality({ targetFps: lixo }).snapshot().alvoFps, 30,
      `targetFps ${JSON.stringify(lixo)} coagiu`);
  }
  const q = createAdaptiveQuality({
    targetFps: null, warmupMs: null, windowMs: false, cooldownMs: '',
  });
  q.setEnabled(true);
  const relogio = { now: 0 };
  assert.equal(alimentar(q, relogio, 20, 2).length, 0, 'aquecimento padrao vivo');
  assert.equal(q.snapshot().escala, 1);
  assert.equal(q.snapshot().tierCeu.nivel, 'alta');
  // setTargetFps idem: lixo mantém o alvo; 0 numérico segue sem limite.
  assert.equal(q.setTargetFps(null).alvoFps, 30);
  assert.equal(q.setTargetFps('60').alvoFps, 30);
  assert.equal(q.setTargetFps(0).alvoFps, 60);
  // Alvo acima do teto do contrato de produção (1000) é dado
  // absurdo, não meta: 9999/1e308 derrubavam escala e tier do céu
  // p/ media mesmo a 60 FPS sustentados. Construtor cai no padrão
  // declarado, setTargetFps mantém o alvo vigente; 1000 exato vale.
  for (const absurdo of [1001, 9999, 1e308]) {
    assert.equal(createAdaptiveQuality({ targetFps: absurdo }).snapshot().alvoFps, 30,
      `targetFps ${absurdo} virou meta inalcançável`);
  }
  assert.equal(createAdaptiveQuality({ targetFps: 1000 }).snapshot().alvoFps, 1000);
  assert.equal(q.setTargetFps(9999).alvoFps, 60, 'setTargetFps absurdo trocou o alvo');
  assert.equal(q.setTargetFps(1000).alvoFps, 1000);
  // Piso simétrico: alvo abaixo de 1 FPS é manifesto quebrado,
  // não meta — 0,001 nascia mirando o trivial e, a 1 FPS
  // sustentado, escala/tier nunca desciam do alta. Construtor
  // cai no padrão, setTargetFps mantém o vigente; 1 exato e alvo
  // baixo são de PC fraco (15) seguem valendo.
  for (const minusculo of [0.999, 0.001, 1e-308]) {
    assert.equal(createAdaptiveQuality({ targetFps: minusculo }).snapshot().alvoFps, 30,
      `targetFps ${minusculo} virou meta trivial`);
  }
  assert.equal(createAdaptiveQuality({ targetFps: 1 }).snapshot().alvoFps, 1);
  assert.equal(createAdaptiveQuality({ targetFps: 15 }).snapshot().alvoFps, 15);
  assert.equal(q.setTargetFps(0.001).alvoFps, 1000, 'setTargetFps minusculo trocou o alvo');
  // Booleano estrito e amostra só numérica.
  const manual = createAdaptiveQuality({ targetFps: 30 });
  assert.equal(manual.setEnabled('false').ativo, false, "'false' ligou a automatica");
  manual.setEnabled(true);
  assert.match(manual.push('16', 1000).motivo, /amostra ignorada/);
  assert.match(manual.push(16, '1000').motivo, /amostra ignorada/);
  // Zero numérico legítimo segue valendo (sem aquecimento declarado).
  const semWarmup = createAdaptiveQuality({ targetFps: 30, warmupMs: 0, windowMs: 0 });
  semWarmup.setEnabled(true);
  const r2 = { now: 0 };
  alimentar(semWarmup, r2, 15, 1.5);
  assert.ok(semWarmup.snapshot().escala < 1, 'warmup/window 0 declarados quebraram');
});

check('tempos absurdos caem no padrao (decisao nao trava p/ sempre)', () => {
  // warmup/window 1e308 passavam no ">= 0" e a janela nunca
  // fechava: escala/tier do céu presos em alta no PC fraco.
  // Cooldown 1e308 idem no sentido inverso: nunca subia de volta.
  const [q, relogio] = nova({ warmupMs: 1e308, windowMs: 1e9 });
  alimentar(q, relogio, 30, 3.1);
  alimentar(q, relogio, 15, 2.2);
  assert.equal(q.snapshot().escala, 0.7, 'warmup/window absurdos travaram a descida');
  const [q2, r2] = nova({ cooldownMs: 1e308 });
  alimentar(q2, r2, 30, 3.1);
  alimentar(q2, r2, 15, 2.2); // desce p/ 0.7
  assert.equal(q2.snapshot().escala, 0.7);
  alimentar(q2, r2, 30, 14); // FPS bom: resfriamento padrao + 2 janelas
  assert.ok(q2.snapshot().escala > 0.7, 'cooldown absurdo travou a subida');
  // Teto exato segue declarado e respeitado (não cai no padrão).
  const [q3, r3] = nova({ warmupMs: 60000 });
  alimentar(q3, r3, 15, 10);
  assert.equal(q3.snapshot().escala, 1, 'warmup no teto exato foi ignorado');
  const [q4, r4] = nova({ warmupMs: 0, windowMs: 30000 });
  alimentar(q4, r4, 15, 10);
  assert.equal(q4.snapshot().escala, 1, 'window no teto exato foi ignorada');
});

check('getter hostil nas opcoes vale o padrao do campo, sem apagar os saos', () => {
  // Getter que lança derrubava a criação na desestruturação: alvo
  // ilegível vale o padrão 30 e o warmup são ao lado segue valendo;
  // tempos ilegíveis valem os padrões (aquecimento vivo, sem tombo).
  const q = createAdaptiveQuality({
    get targetFps() { throw new Error('boom'); },
    warmupMs: 0, windowMs: 0,
  });
  assert.equal(q.snapshot().alvoFps, 30);
  q.setEnabled(true);
  const relogio = { now: 0 };
  alimentar(q, relogio, 15, 1.5); // sem aquecimento declarado: desce
  assert.ok(q.snapshot().escala < 1, 'warmup/window saos foram apagados');
  const q2 = createAdaptiveQuality({
    targetFps: 60,
    get warmupMs() { throw new Error('boom'); },
    get windowMs() { throw new Error('boom'); },
    get cooldownMs() { throw new Error('boom'); },
  });
  assert.equal(q2.snapshot().alvoFps, 60, 'alvo sao apagado por tempo ilegivel');
  q2.setEnabled(true);
  const r2 = { now: 0 };
  assert.equal(alimentar(q2, r2, 20, 2).length, 0, 'aquecimento padrao nao valeu');
  assert.equal(q2.snapshot().escala, 1);
  assert.equal(q2.snapshot().tierCeu.nivel, 'alta');
  // Getter mutante é lido uma vez só: vale a primeira leitura.
  let leituras = 0;
  const q3 = createAdaptiveQuality({
    get targetFps() { leituras += 1; return leituras === 1 ? 60 : 30; },
  });
  assert.equal(q3.snapshot().alvoFps, 60);
  assert.equal(leituras, 1);
});

check('relogio de outra era nao prende a subida no resfriamento velho', () => {
  // Descida com relógio grande grava resfriarAteMs daquela era;
  // relógio voltando p/ perto de 0 nunca alcançava o carimbo e a
  // escala ficava em media (tier do céu sem PMREM) p/ sempre,
  // mesmo com 30 s de FPS bom no relógio novo.
  const q = createAdaptiveQuality({ targetFps: 30 });
  q.setEnabled(true);
  const r = { now: 1000000 };
  alimentar(q, r, 30, 3.1);
  alimentar(q, r, 15, 2.2); // desce p/ 0.7
  assert.equal(q.snapshot().escala, 0.7);
  const volta = q.push(33, 10); // fonte de tempo trocou
  assert.match(volta.motivo, /relogio reiniciado/);
  assert.equal(volta.fpsJanela, 0, 'snapshot declarou FPS da era antiga');
  const r2 = { now: 10 };
  alimentar(q, r2, 30, 14); // aquecimento + janelas boas confirmam
  assert.ok(q.snapshot().escala > 0.7, 'resfriamento da era antiga prendeu a subida');
  // Idem desligando/religando entre eras: inicioMs zera e a volta
  // p/ trás não passa pela detecção do push.
  const q2 = createAdaptiveQuality({ targetFps: 30 });
  q2.setEnabled(true);
  const r3 = { now: 1000000 };
  alimentar(q2, r3, 30, 3.1);
  alimentar(q2, r3, 15, 2.2);
  assert.equal(q2.snapshot().escala, 0.7);
  q2.setEnabled(false);
  q2.setEnabled(true);
  const r4 = { now: 0 };
  alimentar(q2, r4, 30, 14);
  assert.ok(q2.snapshot().escala > 0.7, 'prazo de outra era prendeu a subida apos religar');
  // Resfriamento legítimo na mesma era segue bloqueando (teste
  // 'FPS no alvo sustentado sobe de volta apos resfriamento').
});

check('perf tracker: opcoes null/hostis valem padrao sem apagar o sao', () => {
  assert.equal(createPerfTracker(null).snapshot().longFrameMs, 50);
  const p = createPerfTracker({
    get capacity() { throw new Error('boom'); },
    longFrameMs: 80,
  });
  p.push(100, 1);
  assert.equal(p.snapshot().longFrameMs, 80); // são ao lado preservado
  assert.equal(p.snapshot().longFrames, 1);
  const p2 = createPerfTracker({
    capacity: 2,
    get longFrameMs() { throw new Error('boom'); },
  });
  p2.push(10, 1); p2.push(10, 1); p2.push(10, 1);
  assert.equal(p2.snapshot().samples, 2); // capacity sã preservada
  assert.equal(p2.snapshot().longFrameMs, 50);
  // Limiar absurdo desligava a métrica: frame de 5 s contava 0
  // long frames. Fora do domínio de ms (teto 10.000) vale o
  // padrão; no teto exato o limiar declarado segue valendo.
  const p3 = createPerfTracker({ longFrameMs: 1e308 });
  p3.push(5000, 1);
  assert.equal(p3.snapshot().longFrameMs, 50);
  assert.equal(p3.snapshot().longFrames, 1);
  const p4 = createPerfTracker({ longFrameMs: 10_000 });
  p4.push(5000, 1); p4.push(10_001, 1);
  assert.equal(p4.snapshot().longFrameMs, 10_000);
  assert.equal(p4.snapshot().longFrames, 1);
});

check('frame minusculo nao finge FPS nem sobe escala', () => {
  // dt de 1e-308 ms com o relógio avançando normal fechava janela
  // com fpsJanela Infinity (null no JSON) e contava janela boa:
  // a escala subia de 0.7 p/ 0.85 sem FPS medido nenhum. Abaixo
  // de 1 ms (> teto de sanidade de 1000 FPS) é amostra inválida.
  const [q, relogio] = nova();
  alimentar(q, relogio, 30, 3.1);
  alimentar(q, relogio, 15, 2.2); // desce p/ 0.7
  assert.equal(q.snapshot().escala, 0.7);
  for (let i = 0; i < 100; i += 1) {
    relogio.now += 100;
    assert.match(q.push(1e-308, relogio.now).motivo, /amostra ignorada/);
  }
  assert.equal(q.snapshot().escala, 0.7, 'frame minusculo subiu a escala');
  assert.ok(Number.isFinite(q.snapshot().fpsJanela));
  assert.equal(JSON.parse(JSON.stringify(q.snapshot())).fpsJanela,
    q.snapshot().fpsJanela, 'fpsJanela nao sobrevive ao JSON');
  // Frame no piso (1 ms = 1000 FPS) segue amostra válida exata.
  const [q2, r2] = nova();
  alimentar(q2, r2, 30, 3.1); // passa o aquecimento
  let d;
  // 50 pushes: a 1ª janela fecha mista com o resto do aquecimento,
  // a 2ª é só frame no piso e fecha em 1000 FPS exatos.
  for (let i = 0; i < 50; i += 1) { r2.now += 100; d = q2.push(1, r2.now); }
  assert.equal(d.fpsJanela, 1000);
});

console.log(`\n${passou}/${passou} verdes`);
