// Teste do som da chuva (lane 3 rodada 10) com AudioContext falso:
// opt-in, gesto, mudo, fade por clima e snapshot honesto.
// Uso: node scripts/test-clima-audio.mjs
import assert from 'node:assert/strict';
import { createClimaAudio } from '../src/climaAudio.js';
import { createAudioBus, instalarUnlockPorGesto, MAX_FALHAS_AUDIO, aplicarParamAudio, tetoAmostrasBufferAudio } from '../src/audioBus.js';
import { createWaterAmbientAudio } from '../src/som-agua-webaudio.mjs';
import { CLIMAS, resolverClima, climaDaUrl, escalaLuzVida } from '../src/clima.js';
import { htmlPausa, defaultSettings } from '../src/pauseMenu.js';

let n = 0;
const ok = (nome, fn) => { fn(); n++; console.log('ok', nome); };

function contextoFalso() {
  const ganhos = [];
  const ctx = {
    sampleRate: 8000, currentTime: 10, state: 'running', destination: {},
    createBuffer: (canais, len) => ({ getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => ({ buffer: null, loop: false, connect() {}, start() { this.iniciou = true; }, stop() {} }),
    createBiquadFilter: () => ({ type: '', frequency: { value: 0 }, Q: { value: 0 }, connect() {}, disconnect() {} }),
    createGain: () => {
      const g = { gain: { value: 0, setTargetAtTime(alvo) { ganhos.push(alvo); this.value = alvo; } }, connect() {} };
      return g;
    },
    suspends: 0, resumes: 0,
    resume() { this.resumes++; this.state = 'running'; return Promise.resolve(); },
    suspend() { this.suspends++; this.state = 'suspended'; return Promise.resolve(); },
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

ok('sampleRate absurdo nao dimensiona buffer gigante; sao segue exato', () => {
  for (const [taxa, esperado] of [[50_000_000, 44100], ['48000', 44100], [48000, 48000], [192000, 192000]]) {
    const { ctx } = contextoFalso();
    ctx.sampleRate = taxa;
    const pedidos = [];
    ctx.createBuffer = (canais, len, rate) => {
      pedidos.push({ len, rate });
      return { getChannelData: () => new Float32Array(4) };
    };
    const a = createClimaAudio({ enabled: true, clima: 'chuva', createContext: () => ctx });
    assert.equal(a.unlock().estado, 'tocando');
    assert.deepEqual(pedidos, [{ len: esperado * 2, rate: esperado }]);
  }
});

ok('canal maior que o pedido nao estende o preenchimento do ruido', () => {
  // Antes: o laco lia o length cru do canal devolvido — pediu
  // 16 mil amostras (8 kHz x 2 s) e escreveu 2 milhoes (~1 s).
  const { ctx } = contextoFalso();
  let escritas = 0;
  const dados = new Proxy({ length: 2_000_000 }, {
    set(alvo, chave, valor) {
      if (chave !== 'length') escritas++;
      alvo[chave] = valor;
      return true;
    },
  });
  ctx.createBuffer = () => ({ getChannelData: () => dados });
  const a = createClimaAudio({ enabled: true, clima: 'chuva', createContext: () => ctx });
  assert.equal(a.unlock().estado, 'tocando');
  assert.equal(escritas, 16000);
  // Regressão: length fora do domínio valia cru no Math.min — total
  // negativo/NaN (buffer silencioso) e BigInt/getter hostil lançando.
  assert.equal(tetoAmostrasBufferAudio({ length: 50 }, 100), 50);
  assert.equal(tetoAmostrasBufferAudio({ length: 500 }, 100), 100);
  assert.equal(tetoAmostrasBufferAudio({ length: 50.7 }, 100), 50);
  for (const dadosRuins of [{ length: -5 }, { length: NaN }, { length: '50' },
    { length: 10n }, { length: Infinity }, null, undefined,
    { get length() { throw new Error('boom'); } }]) {
    assert.equal(tetoAmostrasBufferAudio(dadosRuins, 100), 0);
  }
  for (const pedidoRuim of [NaN, -1, Infinity, '100']) {
    assert.equal(tetoAmostrasBufferAudio({ length: 50 }, pedidoRuim), 0);
  }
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

ok('suspenso antes do gesto: unlock cria mas nao toca; retomar restaura', () => {
  const { ctx, ganhos } = contextoFalso();
  const a = createClimaAudio({ enabled: true, clima: 'chuva', createContext: () => ctx });
  assert.equal(a.suspender().suspenso, true);
  const s = a.unlock();
  assert.equal(s.estado, 'suspenso'); assert.equal(s.ganhoAlvo, 0);
  assert.equal(ctx.state, 'suspended');
  a.unlock(); // clique na pausa/menu nao retoma
  assert.equal(ctx.state, 'suspended');
  const r = a.retomar();
  assert.equal(r.estado, 'tocando'); assert.ok(r.ganhoAlvo > 0);
  assert.equal(ganhos.at(-1), r.ganhoAlvo);
});

ok('suspender/retomar idempotentes; retomar nao cria contexto', () => {
  const { ctx } = contextoFalso();
  const a = createClimaAudio({ enabled: true, clima: 'chuva', createContext: () => ctx });
  a.unlock();
  a.suspender(); a.suspender();
  assert.equal(ctx.suspends, 1); assert.equal(a.snapshot().estado, 'suspenso');
  a.retomar(); a.retomar();
  assert.equal(ctx.resumes, 1); // so a retomada: unlock com ctx running nao chama resume (bus, #3)
  assert.equal(a.snapshot().estado, 'tocando');
  const semGesto = createClimaAudio({ enabled: true, clima: 'chuva', createContext: () => { throw new Error('nao devia criar'); } });
  semGesto.suspender();
  assert.equal(semGesto.retomar().estado, 'aguardando-gesto');
});


// --- Onda 5: barramento único + SSOT de clima (#3/#4/#5/#6) ---
function contextoCompleto() {
  const { ctx } = contextoFalso();
  ctx.createDynamicsCompressor = () => ({ connect() {}, disconnect() {} });
  ctx.createStereoPanner = () => ({ pan: { value: 0, setTargetAtTime(v) { this.value = v; } }, connect() {}, disconnect() {} });
  ctx.createOscillator = () => ({ type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {}, disconnect() {} });
  return ctx;
}

ok('bus compartilhado: chuva+agua = 1 contexto, master com compressor', () => {
  let criados = 0;
  const bus = createAudioBus({ createContext: () => { criados++; return contextoCompleto(); } });
  const chuva = createClimaAudio({ enabled: true, clima: 'chuva', bus });
  const agua = createWaterAmbientAudio({ bus });
  chuva.unlock(); agua.unlock();
  assert.equal(criados, 1);
  assert.equal(bus.snapshot().compressor, true);
  assert.equal(chuva.snapshot().estado, 'tocando');
  assert.equal(agua.snapshot.state, 'running');
  assert.equal(agua.snapshot.erro, null);
  // Suspensão por origem: chuva retomar não acorda água pausada.
  chuva.suspender(); agua.suspender();
  assert.equal(bus.snapshot().suspenso, true);
  chuva.retomar();
  assert.equal(bus.snapshot().suspenso, true);
  agua.retomar();
  assert.equal(bus.snapshot().suspenso, false);
  // Mudo único zera o master do bus.
  chuva.setMuted(true);
  assert.equal(bus.snapshot().muted, true);
});

ok('falha fecha parcial, sucesso limpa erro, desiste apos teto', () => {
  let tentativas = 0; let fechados = 0;
  const bus = createAudioBus({ createContext: () => {
    tentativas++;
    if (tentativas === 1) {
      const parcial = contextoCompleto();
      parcial.close = () => { fechados++; };
      parcial.createGain = () => { throw new Error('sem ganho'); };
      return parcial;
    }
    return contextoCompleto();
  } });
  assert.equal(bus.garantir(), false);
  assert.equal(fechados, 1); // parcial fechado, sem vazamento
  assert.equal(bus.snapshot().estado, 'erro');
  assert.equal(bus.garantir(), true);
  assert.equal(bus.snapshot().erro, null);
  const morto = createAudioBus({ createContext: () => { throw new Error('nunca'); } });
  for (let i = 0; i < MAX_FALHAS_AUDIO + 2; i++) morto.garantir();
  assert.equal(morto.snapshot().falhas, MAX_FALHAS_AUDIO);
  assert.equal(morto.snapshot().desistiu, true);
});

ok('compressor que lanca cai no direto declarado, sem matar o bus', () => {
  // Regressão: compressor é opcional (ausente = master direto no
  // destination), mas createDynamicsCompressor/connect lançando
  // derrubava o garantir() inteiro — contexto fechado a cada
  // gesto e desistência após o teto, chuva+água mudas p/ sempre.
  for (const quebrar of [
    (ctx) => { ctx.createDynamicsCompressor = () => { throw new Error('sem compressor'); }; },
    (ctx) => {
      Object.defineProperty(ctx, 'createDynamicsCompressor', {
        get() { throw new Error('getter hostil'); },
      });
    },
    (ctx) => {
      ctx.createDynamicsCompressor = () => ({
        connect() { throw new Error('connect quebrou'); }, disconnect() {},
      });
    },
  ]) {
    let fechados = 0;
    const bus = createAudioBus({ createContext: () => {
      const ctx = contextoCompleto();
      const fechar = ctx.close.bind(ctx);
      ctx.close = () => { fechados++; fechar(); };
      quebrar(ctx);
      return ctx;
    } });
    assert.equal(bus.garantir(), true);
    assert.equal(bus.snapshot().compressor, false);
    assert.equal(bus.snapshot().erro, null);
    assert.equal(fechados, 0); // contexto são não é fechado
    bus.dispose();
  }
  // São segue com compressor, exato.
  const sao = createAudioBus({ createContext: () => contextoCompleto() });
  assert.equal(sao.garantir(), true);
  assert.equal(sao.snapshot().compressor, true);
});

ok('listener de gesto removido apos unlock (sem resume por tecla)', () => {
  const ouvintes = new Map();
  const alvo = {
    addEventListener: (t, fn) => ouvintes.set(t, fn),
    removeEventListener: (t) => ouvintes.delete(t),
  };
  const bus = createAudioBus({ createContext: () => contextoCompleto() });
  instalarUnlockPorGesto(bus, { alvo });
  assert.equal(ouvintes.size, 2);
  ouvintes.get('keydown')();
  assert.equal(ouvintes.size, 0);
});

ok('SSOT clima: resolver declara fallback, URL trava, luzvida tem teto', () => {
  assert.deepEqual([...CLIMAS], ['dia', 'crepusculo', 'nevoa', 'chuva']);
  assert.deepEqual(resolverClima('nevasca'), { clima: 'dia', pedido: 'nevasca', fallback: true });
  assert.equal(climaDaUrl(new URLSearchParams('clima=chuva')), 'chuva');
  assert.equal(climaDaUrl(new URLSearchParams('crepusculo=1')), 'crepusculo');
  assert.equal(climaDaUrl(new URLSearchParams('clima=x')), null);
  assert.equal(escalaLuzVida(1000), 2);
  assert.equal(escalaLuzVida(-1), 0);
  assert.equal(escalaLuzVida('abc'), 0);
  assert.equal(escalaLuzVida(0.5), 0.5); // válido segue exato
  // Coagido não é escala declarada: true/[1.5]/'1.5'/'0x2' ligavam
  // luz duplicada sem ?luzvida numérico, e Symbol/sem-protótipo/
  // valueOf que lança derrubavam a criação da vida visual.
  for (const coagido of [true, [1.5], '1.5', '0x2', Symbol('x'),
    Object.create(null), { valueOf() { throw new Error('boom'); } }]) {
    assert.equal(escalaLuzVida(coagido), 0);
  }
  const a = createClimaAudio({ enabled: true, clima: 'nevasca' });
  assert.equal(a.snapshot().clima, 'dia');
  assert.equal(a.snapshot().climaFallback, 'nevasca');
  // Pedido não-texto não vaza cru p/ o snapshot: BigInt/objeto
  // circular quebravam JSON.stringify do diagnóstico inteiro.
  const circular = {}; circular.self = circular;
  for (const pedido of [10n, circular, Symbol('x'), 42, true]) {
    assert.deepEqual(resolverClima(pedido),
      { clima: 'dia', pedido: '(nao-texto)', fallback: true });
    assert.equal(a.setClima(pedido).climaFallback, '(nao-texto)');
    assert.doesNotThrow(() => JSON.stringify(a.snapshot()));
  }
  assert.equal(resolverClima(null).pedido, null); // ausente segue null
  // Pedido texto gigante não incha o snapshot: teto de 160.
  const gigante = 'x'.repeat(100000);
  assert.equal(resolverClima(gigante).pedido.length, 160);
  assert.equal(a.setClima(gigante).climaFallback.length, 160);
  assert.equal(a.setClima('chuva').climaFallback, null); // válido limpa
});

ok('pausa declara clima travado pela URL e sem vida visual (#5)', () => {
  const html = htmlPausa(defaultSettings(), { climaTravado: 'dia', vidaLigada: false });
  assert.match(html, /data-setting="clima"[^>]*disabled/);
  assert.match(html, /clima fixado pela URL nesta sessão — \?clima=dia/);
  assert.match(html, /sem vida visual nesta sessão/);
  assert.doesNotMatch(htmlPausa(defaultSettings()), /disabled/);
});

// --- Onda 12: críticos novos áudio ---
ok('dispose suspenso libera o bus compartilhado (sem refém)', () => {
  const bus = createAudioBus({ createContext: () => contextoCompleto() });
  const chuva = createClimaAudio({ enabled: true, clima: 'chuva', bus });
  const agua = createWaterAmbientAudio({ bus });
  chuva.unlock(); agua.unlock();
  chuva.suspender();
  assert.equal(bus.snapshot().suspenso, true);
  chuva.dispose();
  assert.equal(bus.snapshot().suspenso, false);
  assert.equal(agua.snapshot.state, 'running');
  agua.suspender(); agua.dispose();
  assert.equal(bus.snapshot().suspenso, false);
  assert.deepEqual(bus.snapshot().suspensoes, []);
});

ok('dispose da chuva e terminal: gesto tardio nao recria contexto', () => {
  let criados = 0;
  const bus = createAudioBus({ createContext: () => { criados++; return contextoCompleto(); } });
  const chuva = createClimaAudio({ enabled: true, clima: 'chuva', bus });
  assert.equal(chuva.unlock().estado, 'tocando');
  chuva.dispose(); bus.dispose(); chuva.dispose(); // idempotente
  const s = chuva.unlock();
  assert.equal(s.estado, 'descartado');
  assert.equal(s.ganhoAlvo, 0);
  assert.equal(criados, 1); // sem contexto novo vazado no HMR
  assert.equal(chuva.setClima('dia').estado, 'descartado');
  assert.equal(chuva.suspender().estado, 'descartado');
  assert.equal(bus.snapshot().suspenso, false);
  assert.equal(chuva.setMuted(true).estado, 'descartado');
  assert.equal(bus.snapshot().muted, false);
});

ok('fonte desligada nao suspende nem muta o bus alheio', () => {
  const bus = createAudioBus({ createContext: () => contextoCompleto() });
  const chuva = createClimaAudio({ enabled: false, clima: 'chuva', bus });
  const agua = createWaterAmbientAudio({ bus });
  agua.unlock();
  chuva.suspender(); chuva.setMuted(true);
  assert.equal(bus.snapshot().suspenso, false);
  assert.equal(bus.snapshot().muted, false);
  const aguaOff = createWaterAmbientAudio({ bus, quality: 'off' });
  aguaOff.suspender(); aguaOff.setMuted(true);
  assert.equal(bus.snapshot().suspenso, false);
  assert.equal(bus.snapshot().muted, false);
});

ok('contexto fechado por fora: bus recria e fontes religam', () => {
  let criados = 0;
  const bus = createAudioBus({ createContext: () => { criados++; return contextoCompleto(); } });
  const chuva = createClimaAudio({ enabled: true, clima: 'chuva', bus });
  const agua = createWaterAmbientAudio({ bus });
  chuva.unlock(); agua.unlock();
  assert.equal(criados, 1);
  bus.contexto.state = 'closed'; // SO/navegador fechou
  chuva.unlock(); // gesto seguinte recria + religa a chuva
  assert.equal(criados, 2);
  assert.equal(chuva.snapshot().estado, 'tocando');
  agua.unlock(); // água detecta contexto novo e religa as camadas
  assert.equal(agua.snapshot.state, 'running');
  assert.ok(agua.snapshot.layers.length > 0);
});

ok('contexto fechado/interrompido nao declara tocando', () => {
  const bus = createAudioBus({ createContext: () => contextoCompleto() });
  const chuva = createClimaAudio({ enabled: true, clima: 'chuva', bus });
  assert.equal(chuva.unlock().estado, 'tocando');
  bus.contexto.state = 'interrupted'; // ligacao/troca de dispositivo
  assert.equal(chuva.snapshot().estado, 'suspenso');
  bus.contexto.state = 'closed'; // SO/navegador fechou, sem gesto ainda
  const s = chuva.snapshot();
  assert.equal(s.estado, 'contexto-fechado');
  assert.equal(s.contexto, 'closed');
  assert.equal(chuva.unlock().estado, 'tocando'); // gesto recria via bus
});

ok('bus dispose limpa suspensao/erro/falhas p/ reuso', () => {
  const bus = createAudioBus({ createContext: () => contextoCompleto() });
  bus.suspender('x'); bus.garantir(); bus.dispose();
  const s = bus.snapshot();
  assert.equal(s.suspenso, false); assert.equal(s.erro, null); assert.equal(s.falhas, 0);
  assert.equal(bus.garantir(), true);
  assert.equal(bus.snapshot().estado, 'running');
});

ok('origem de suspensao malformada vale o padrao e nao prende o bus', () => {
  // suspender(null) prendia p/ sempre (retomar() libera 'bus') e
  // suspender(circular/BigInt) quebrava JSON.stringify do snapshot.
  const circular = {}; circular.eu = circular;
  for (const origem of [null, '', 0, 10n, Symbol('x'), circular]) {
    const bus = createAudioBus({ createContext: () => contextoCompleto() });
    assert.deepEqual(bus.suspender(origem).suspensoes, ['bus']);
    assert.doesNotThrow(() => JSON.stringify(bus.snapshot()));
    assert.equal(bus.retomar().suspenso, false);
  }
  // Origem válida segue distinta: retomar uma não acorda a outra.
  const bus = createAudioBus({ createContext: () => contextoCompleto() });
  bus.suspender('clima'); bus.suspender('agua');
  assert.equal(bus.retomar('clima').suspenso, true);
  assert.equal(bus.retomar('agua').suspenso, false);
  // Origem acima do teto de 160 vale a padrão declarada, nunca
  // truncada: duas distintas com o mesmo prefixo de 160 fundiam
  // numa só e retomar uma liberava a outra ainda pausada. No teto
  // exato segue distinta; gigante declara 'bus' e retomar libera.
  const tetoA = 'x'.repeat(159) + 'A';
  const tetoB = 'x'.repeat(159) + 'B';
  bus.suspender(tetoA); bus.suspender(tetoB);
  assert.equal(bus.retomar(tetoB).suspenso, true);
  assert.equal(bus.retomar(tetoA).suspenso, false);
  const gigante = 'y'.repeat(100000);
  assert.deepEqual(bus.suspender(gigante).suspensoes, ['bus']);
  assert.equal(bus.retomar(gigante).suspenso, false);
  // Origens distintas sem teto cresciam o conjunto e cada
  // suspender() espalhava a lista inteira no snapshot (quadrático:
  // 200 mil origens não fecharam em 20 s). Teto de 256: a 257ª não
  // entra, o bus segue suspenso pelas registradas e retomar todas
  // libera; origem registrada segue idempotente no teto.
  for (let i = 0; i < 300; i++) bus.suspender(`origem-${i}`);
  assert.equal(bus.snapshot().suspensoes.length, 256);
  assert.equal(bus.snapshot().suspenso, true);
  assert.equal(bus.suspender('origem-0').suspensoes.length, 256);
  for (let i = 0; i < 300; i++) bus.retomar(`origem-${i}`);
  assert.equal(bus.snapshot().suspenso, false);
  assert.deepEqual(bus.snapshot().suspensoes, []);
});

ok('gesto com aoDesbloquear lancando remove listeners mesmo assim', () => {
  const ouvintes = new Map();
  const alvo = {
    addEventListener: (t, fn) => ouvintes.set(t, fn),
    removeEventListener: (t) => ouvintes.delete(t),
  };
  const bus = createAudioBus({ createContext: () => contextoCompleto() });
  instalarUnlockPorGesto(bus, { alvo, aoDesbloquear: () => { throw new Error('fonte quebrou'); } });
  assert.throws(() => ouvintes.get('keydown')(), /fonte quebrou/);
  assert.equal(ouvintes.size, 0);
});

ok('gesto com callback/remover malformados nao lanca nem prende listener', () => {
  // aoDesbloquear/removeEventListener 'false' (família save/config):
  // o ?. só protegia null/undefined — o gesto lançava, os listeners
  // ficavam presos lançando a cada tecla e o removedor manual
  // (dispose do HMR) lançava junto. Malformado vale ausente.
  for (const aoDesbloquear of ['false', 1, {}]) {
    const ouvintes = new Map();
    const alvo = {
      addEventListener: (t, fn) => ouvintes.set(t, fn),
      removeEventListener: (t) => ouvintes.delete(t),
    };
    const bus = createAudioBus({ createContext: () => contextoCompleto() });
    instalarUnlockPorGesto(bus, { alvo, aoDesbloquear });
    ouvintes.get('keydown')(); // não lança
    assert.equal(bus.snapshot().estado, 'running');
    assert.equal(ouvintes.size, 0, 'listeners removidos apos o gesto');
  }
  const ouvintes = new Map();
  const alvo = {
    addEventListener: (t, fn) => ouvintes.set(t, fn),
    removeEventListener: 'false',
  };
  const bus = createAudioBus({ createContext: () => contextoCompleto() });
  const remover = instalarUnlockPorGesto(bus, { alvo });
  ouvintes.get('pointerdown')(); // gesto destrava sem lançar no finally
  assert.equal(bus.snapshot().estado, 'running');
  remover(); // removedor manual idem (dispose do HMR não quebra)
  // Callback válido segue rodando e removendo (caminho são exato).
  let desbloqueios = 0;
  const ouvintes2 = new Map();
  const alvo2 = {
    addEventListener: (t, fn) => ouvintes2.set(t, fn),
    removeEventListener: (t) => ouvintes2.delete(t),
  };
  const bus2 = createAudioBus({ createContext: () => contextoCompleto() });
  instalarUnlockPorGesto(bus2, { alvo: alvo2, aoDesbloquear: () => { desbloqueios++; } });
  ouvintes2.get('keydown')();
  assert.equal(desbloqueios, 1);
  assert.equal(ouvintes2.size, 0);
});

ok('gesto com bus/alvo que lancam nao prende listener', () => {
  // Bus com a forma válida mas garantir/snapshot que lançam e alvo
  // cujo add/remove lança: o gesto lançava a cada tecla com os
  // listeners presos, o remove do pointerdown barrando o keydown
  // e o add do keydown deixando o pointerdown órfão. Erro do bus
  // propaga uma vez, já sem listener p/ repetir.
  const busQuebrado = (metodo) => ({
    garantir: () => true, suspender() {}, retomar() {}, setMuted() {},
    snapshot: () => ({ enabled: true, desistiu: false }), dispose() {},
    contexto: null, entrada: null,
    [metodo]() { throw new Error(`${metodo} quebrou`); },
  });
  for (const metodo of ['garantir', 'snapshot']) {
    const ouvintes = new Map();
    const alvo = {
      addEventListener: (t, fn) => ouvintes.set(t, fn),
      removeEventListener: (t) => ouvintes.delete(t),
    };
    let desbloqueios = 0;
    instalarUnlockPorGesto(busQuebrado(metodo),
      { alvo, aoDesbloquear: () => { desbloqueios++; } });
    const gesto = ouvintes.get('keydown');
    assert.throws(() => gesto(), new RegExp(`${metodo} quebrou`));
    assert.equal(ouvintes.size, 0, `${metodo}: listeners removidos`);
    gesto(); // handler capturado não re-dispara
    assert.equal(desbloqueios, metodo === 'snapshot' ? 1 : 0);
  }
  // Getter hostil nos campos do snapshot (desistiu/enabled): a
  // leitura crua no finally lançava antes do remover() e o gesto
  // repetia o erro a cada tecla com os listeners presos. Snapshot
  // ilegível encerra igual ao snapshot() que lança: propaga uma
  // vez, já sem listener p/ repetir.
  for (const campo of ['desistiu', 'enabled']) {
    const ouvintesCampo = new Map();
    const alvoCampo = {
      addEventListener: (t, fn) => ouvintesCampo.set(t, fn),
      removeEventListener: (t) => ouvintesCampo.delete(t),
    };
    const snap = { enabled: true, desistiu: false };
    Object.defineProperty(snap, campo, {
      get() { throw new Error(`${campo} quebrou`); },
    });
    const busCampo = {
      garantir: () => false, suspender() {}, retomar() {}, setMuted() {},
      snapshot: () => snap, dispose() {}, contexto: null, entrada: null,
    };
    instalarUnlockPorGesto(busCampo, { alvo: alvoCampo });
    const gestoCampo = ouvintesCampo.get('keydown');
    assert.throws(() => gestoCampo(), new RegExp(`${campo} quebrou`));
    assert.equal(ouvintesCampo.size, 0, `${campo}: listeners removidos`);
    gestoCampo(); // handler capturado não re-dispara nem relança
  }
  // remove que lança num tipo não barra o outro nem o manual, e o
  // gesto encerrado não re-dispara pelo listener que ficou.
  const ouvintes = new Map();
  const alvo = {
    addEventListener: (t, fn) => ouvintes.set(t, fn),
    removeEventListener: (t) => {
      if (t === 'pointerdown') throw new Error('remove quebrou');
      ouvintes.delete(t);
    },
  };
  const bus = createAudioBus({ createContext: () => contextoCompleto() });
  let desbloqueios = 0;
  const remover = instalarUnlockPorGesto(bus,
    { alvo, aoDesbloquear: () => { desbloqueios++; } });
  ouvintes.get('keydown')(); // destrava sem lançar no finally
  assert.equal(desbloqueios, 1);
  assert.deepEqual([...ouvintes.keys()], ['pointerdown']);
  ouvintes.get('pointerdown')(); // encerrado: não desbloqueia de novo
  assert.equal(desbloqueios, 1);
  remover(); // manual idem, sem lançar
  // add que lança no 2º tipo desfaz o 1º (sem órfão).
  const ouvintes2 = new Map();
  const alvo2 = {
    addEventListener: (t, fn) => {
      if (t === 'keydown') throw new Error('add quebrou');
      ouvintes2.set(t, fn);
    },
    removeEventListener: (t) => ouvintes2.delete(t),
  };
  instalarUnlockPorGesto(bus, { alvo: alvo2 });
  assert.equal(ouvintes2.size, 0);
});

ok('enabled/muted coagidos nao ligam nem silenciam', () => {
  let criados = 0;
  const bus = createAudioBus({
    enabled: 'false', muted: 'false',
    createContext: () => { criados++; return contextoCompleto(); },
  });
  assert.equal(bus.snapshot().enabled, false);
  assert.equal(bus.snapshot().muted, false);
  assert.equal(bus.garantir(), false); // desligado nao cria contexto
  assert.equal(criados, 0);
  assert.equal(bus.setMuted('false').muted, false);
  assert.equal(bus.setMuted(true).muted, true); // booleano segue valendo
  const chuva = createClimaAudio({ enabled: 'false', muted: 'false', clima: 'chuva', bus });
  assert.equal(chuva.snapshot().enabled, false);
  assert.equal(chuva.snapshot().muted, false);
  assert.equal(chuva.snapshot().estado, 'desligado-sem-audio-1');
  assert.equal(chuva.setMuted('false').muted, false);
  const padrao = createAudioBus({ createContext: () => contextoCompleto() });
  assert.equal(padrao.snapshot().enabled, true); // padrao intacto
  assert.equal(padrao.garantir(), true);
});

{
  // Guarda de fiacao (integracao): main cria o bus, injeta nas duas
  // fontes, instala o gesto uma vez e descarta tudo no HMR; runtime
  // da agua expoe unlockAudio p/ o gesto unico construir os nos.
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const runtime = readFileSync(new URL('../src/agua-nado-barco-runtime.js', import.meta.url), 'utf8');
  assert.match(main, /createAudioBus\(\{enabled:audioEnabled/);
  assert.match(main, /createClimaAudio\(\{[^}]*bus:audioBus\}\)/);
  assert.match(main, /audioEnabled,audioBus,boatSpawn:costa\.doc\?\.boat\?\.spawn\?\?null,boatCollision:costa\.boat/);
  assert.match(main, /instalarUnlockPorGesto\(audioBus,\{aoDesbloquear:\(\)=>\{climaAudio\.unlock\(\);waterRuntime\?\.\unlockAudio\?\.\(\);\}\}\)/);
  assert.match(main, /if\(audioBus\.contexto\)waterRuntime\.unlockAudio\?\.\(\);/);
  assert.doesNotMatch(main, /addEventListener\('pointerdown',\(\)=>climaAudio\.unlock\(\)/);
  assert.match(main, /import\.meta\.hot\?\.dispose\(\(\)=>\{helpScreen\.dispose\(\);menu\.dispose\(\);boot\.dispose\(\);pauseMenu\.dispose\(\);removerUnlockAudio\(\);climaAudio\.dispose\(\);waterRuntime\?\.dispose\(\);visualLife\?\.dispose\(\);audioBus\.dispose\(\);\}\);/);
  assert.match(runtime, /unlockAudio:\(\)=>audio\.unlock\(\)/);
  n++; console.log('ok guarda de fiacao main bus unico + dispose');
}

ok('opções null caem no padrão declarado (bus/chuva/climaDaUrl)', () => {
  assert.equal(createAudioBus(null).snapshot().enabled, true);
  assert.equal(createClimaAudio(null).snapshot().enabled, false);
  assert.equal(typeof instalarUnlockPorGesto(createAudioBus(), null), 'function');
  assert.equal(typeof instalarUnlockPorGesto(createAudioBus(),
    { alvo: { addEventListener: 'false' } }), 'function');
  assert.equal(climaDaUrl({ get: 'false' }), null);
  assert.equal(climaDaUrl(null), null);
  // Params fingido não trava clima que a URL não declarou, e get
  // que lança não derruba a criação do menu.
  assert.equal(climaDaUrl({ get: () => 'chuva' }), null);
  assert.equal(climaDaUrl({ get() { throw new Error('x'); } }), null);
  assert.equal(climaDaUrl(new URLSearchParams('clima=chuva')), 'chuva');
  // Proxy revogado lançava no instanceof cru; params real atrás de
  // proxy com get hostil idem. Ilegível vale sem trava declarada.
  const revogado = Proxy.revocable({}, {}); revogado.revoke();
  assert.equal(climaDaUrl(revogado.proxy), null);
  const hostil = new Proxy(new URLSearchParams('clima=chuva'), {
    get() { throw new Error('boom'); },
  });
  assert.equal(climaDaUrl(hostil), null);
});

ok('getter hostil nas opções vale o padrão do campo (bus/chuva/gesto)', () => {
  // Getter que lança derrubava a criação na desestruturação; campo
  // ilegível vale o padrão declarado dele, sem apagar os demais.
  const bus = createAudioBus({
    get enabled() { throw new Error('boom'); },
    muted: true,
    createContext: () => contextoCompleto(),
  });
  assert.equal(bus.snapshot().enabled, true); // padrão do bus
  assert.equal(bus.snapshot().muted, true); // campo são ao lado fica
  assert.equal(bus.garantir(), true);
  bus.dispose();

  const chuva = createClimaAudio({
    enabled: true,
    get clima() { throw new Error('boom'); },
    createContext: () => contextoCompleto(),
  });
  assert.equal(chuva.snapshot().enabled, true);
  assert.equal(chuva.snapshot().clima, 'dia'); // padrão declarado
  chuva.dispose();
  const chuvaSemEnabled = createClimaAudio({
    get enabled() { throw new Error('boom'); },
    clima: 'chuva',
  });
  assert.equal(chuvaSemEnabled.snapshot().enabled, false);
  assert.equal(chuvaSemEnabled.snapshot().clima, 'chuva');
  chuvaSemEnabled.dispose();

  // Getter mutante é lido uma vez só: o valor capturado manda.
  let leituras = 0;
  const mutante = createClimaAudio({
    get enabled() { leituras++; return leituras === 1; },
    clima: 'chuva',
  });
  assert.equal(mutante.snapshot().enabled, true);
  assert.equal(leituras, 1);
  mutante.dispose();

  // Gesto: callback ilegível vale ausente e o gesto segue
  // destravando/removendo; alvo ilegível vale o padrão (globalThis).
  const ouvintes = new Map();
  const alvo = {
    addEventListener: (t, fn) => ouvintes.set(t, fn),
    removeEventListener: (t) => ouvintes.delete(t),
  };
  const busGesto = createAudioBus({ createContext: () => contextoCompleto() });
  instalarUnlockPorGesto(busGesto, {
    alvo,
    get aoDesbloquear() { throw new Error('boom'); },
  });
  assert.equal(ouvintes.size, 2);
  ouvintes.get('pointerdown')();
  assert.equal(busGesto.snapshot().estado, 'running');
  assert.equal(ouvintes.size, 0);
  busGesto.dispose();
  const remover = instalarUnlockPorGesto(createAudioBus(), {
    get alvo() { throw new Error('boom'); },
  });
  assert.equal(typeof remover, 'function');
  remover();
});

ok('bus injetado malformado vale ausente nas duas fontes e no gesto', () => {
  // {} / 'false' / sem snapshot passavam no `bus ??` e o snapshot()
  // da fonte lançava TypeError; agora cai no bus próprio declarado.
  for (const bus of [{}, 'false', { garantir() {}, snapshot: 'false' }]) {
    const chuva = createClimaAudio({
      enabled: true, clima: 'chuva', bus,
      createContext: () => contextoCompleto(),
    });
    assert.equal(chuva.snapshot().estado, 'aguardando-gesto');
    assert.equal(chuva.unlock().estado, 'tocando');
    chuva.dispose();
    const agua = createWaterAmbientAudio({ bus, AudioContextCtor: null });
    assert.equal(agua.snapshot.state, 'unavailable');
    agua.dispose();
  }
  // Gesto com bus malformado nem registra listener (não lança por tecla).
  const ouvintes = new Map();
  const alvo = {
    addEventListener: (t, fn) => ouvintes.set(t, fn),
    removeEventListener: (t) => ouvintes.delete(t),
  };
  instalarUnlockPorGesto(null, { alvo });
  instalarUnlockPorGesto({}, { alvo });
  assert.equal(ouvintes.size, 0);
  // Bus válido segue compartilhado (caminho são inalterado).
  const bus = createAudioBus({ createContext: () => contextoCompleto() });
  const chuva = createClimaAudio({ enabled: true, clima: 'chuva', bus });
  assert.equal(chuva.bus, bus);
  assert.equal(chuva.unlock().estado, 'tocando');
  chuva.dispose();
  assert.equal(bus.snapshot().estado, 'running'); // dispose não fecha o alheio
});

// Bus com a forma válida mas método/getter que lança derrubava
// snapshot()/unlock()/suspender() das duas fontes (e o unlock da
// água rejeitava); agora vira erro declarado e serializável.
{
  const quebrado = (campo) => {
    const b = {
      garantir: () => true, suspender: () => ({}), retomar: () => ({}),
      setMuted: () => ({}), snapshot: () => ({ erro: null }),
      dispose: () => ({}), contexto: null, entrada: null,
    };
    if (campo === 'contexto') {
      Object.defineProperty(b, 'contexto', { get() { throw new Error('boom'); } });
    } else b[campo] = () => { throw new Error('boom'); };
    return b;
  };
  for (const campo of ['contexto', 'snapshot', 'garantir', 'suspender']) {
    const chuva = createClimaAudio({ enabled: true, clima: 'chuva', bus: quebrado(campo) });
    const sChuva = campo === 'garantir' ? chuva.unlock()
      : campo === 'suspender' ? chuva.suspender() : chuva.snapshot();
    assert.equal(sChuva.estado, 'erro', `chuva ${campo}`);
    assert.match(sChuva.erro, /boom/);
    assert.doesNotThrow(() => JSON.stringify(sChuva));
    chuva.dispose();
    const agua = createWaterAmbientAudio({ bus: quebrado(campo) });
    const sAgua = campo === 'suspender' ? agua.suspender() : await agua.unlock();
    assert.equal(sAgua.state, 'erro', `agua ${campo}`);
    assert.match(sAgua.erro, /boom/);
    assert.doesNotThrow(() => JSON.stringify(sAgua));
    agua.dispose();
  }
  // Snapshot do bus com BigInt/circular não quebra a serialização.
  const circular = { erro: 10n, suspensoes: [] };
  circular.suspensoes.push(circular);
  const busCircular = { ...quebrado('garantir'), garantir: () => true, snapshot: () => circular };
  const chuva = createClimaAudio({ enabled: true, clima: 'chuva', bus: busCircular });
  assert.doesNotThrow(() => JSON.stringify(chuva.snapshot()));
  chuva.dispose();
  // Snapshot hostil com suspensoes esparsa gigante travava o
  // snapshot() da fonte no filter e erro sem teto inchava o
  // diagnóstico: varredura com teto, origem sã preservada e
  // texto saneado no mesmo teto do erro registrado.
  const esparsa = new Array(50_000_000);
  esparsa[0] = 'clima';
  Object.defineProperty(esparsa, '1', { get() { throw new Error('boom'); } });
  esparsa[2] = 'agua';
  const busGigante = {
    ...quebrado('garantir'), garantir: () => true,
    snapshot: () => ({ suspensoes: esparsa, erro: 'e'.repeat(100000) }),
  };
  const chuvaGigante = createClimaAudio({
    enabled: true, clima: 'chuva', bus: busGigante,
  });
  const snapGigante = chuvaGigante.snapshot();
  assert.deepEqual(snapGigante.bus.suspensoes, ['clima', 'agua']);
  assert.equal(snapGigante.bus.erro.length, 160);
  assert.doesNotThrow(() => JSON.stringify(snapGigante));
  chuvaGigante.dispose();
  n++; console.log('ok bus com metodo/getter que lanca vira erro declarado nas fontes');
}

ok('fábrica não-função vale ausente e cai no próximo caminho (bus)', () => {
  // createContext 'false' com ctor válido injetado lançava a cada
  // gesto até desistir, sem nunca usar o ctor são; idem ctor
  // 'false' barrando o global. Não-função vale ausente (régua do
  // callback do gesto), sem contar falha.
  class CtorFalso { constructor() { Object.assign(this, contextoCompleto()); } }
  for (const fabricaQuebrada of ['false', 1, {}]) {
    const bus = createAudioBus({
      createContext: fabricaQuebrada, AudioContextCtor: CtorFalso,
    });
    assert.equal(bus.garantir(), true);
    assert.equal(bus.snapshot().estado, 'running');
    assert.equal(bus.snapshot().falhas, 0);
    bus.dispose();
  }
  // Ctor quebrado sem global (Node): erro declarado de WebAudio
  // indisponível, não 'Ctor is not a constructor' fingindo falha
  // de criação do navegador.
  const semCtor = createAudioBus({ AudioContextCtor: 'false' });
  assert.equal(semCtor.garantir(), false);
  assert.match(semCtor.snapshot().erro, /WebAudio indisponivel/);
  // Fábrica sã segue mandando (caminho válido inalterado).
  let criados = 0;
  const busSao = createAudioBus({
    createContext: () => { criados++; return contextoCompleto(); },
    AudioContextCtor: CtorFalso,
  });
  assert.equal(busSao.garantir(), true);
  assert.equal(criados, 1);
  busSao.dispose();
});

ok('valor lançado ilegível vira erro declarado (bus e chuva)', () => {
  // Object.create(null) / getter de message que lança: o
  // String(e?.message ?? e) cru lançava dentro do catch de
  // recuperação (garantir/unlock), quebrando o gesto.
  const ilegivel = () => Object.create(null);
  const comGetter = () => {
    const o = {};
    Object.defineProperty(o, 'message', { get() { throw new Error('getter'); } });
    return o;
  };
  for (const lancar of [ilegivel, comGetter]) {
    const bus = createAudioBus({ createContext: () => { throw lancar(); } });
    assert.equal(bus.garantir(), false);
    assert.match(bus.snapshot().erro, /erro sem mensagem/);
    const { ctx } = contextoFalso();
    ctx.createBuffer = () => { throw lancar(); };
    const chuva = createClimaAudio({
      enabled: true, clima: 'chuva', createContext: () => ctx,
    });
    assert.equal(chuva.unlock().estado, 'erro');
    assert.match(chuva.snapshot().erro, /erro sem mensagem/);
    chuva.dispose();
  }
  // Erro real segue com a mensagem exata (caminho são inalterado).
  const bus = createAudioBus({
    createContext: () => { throw new Error('sem audio'); },
  });
  assert.equal(bus.garantir(), false);
  assert.match(bus.snapshot().erro, /sem audio/);
});

// Rejeição do resume com valor ilegível virava unhandled rejection
// no catch do tentar(); agora só declara o erro no snapshot.
{
  const { ctx } = contextoFalso();
  ctx.state = 'suspended';
  ctx.resume = () => Promise.reject(Object.create(null));
  const bus = createAudioBus({ createContext: () => ctx });
  assert.equal(bus.garantir(), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.match(bus.snapshot().erro, /erro sem mensagem/);
  n++; console.log('ok resume rejeitado ilegível declara erro sem unhandled');
}

// Rejeição assíncrona fora do resume vazava unhandled: close() do
// parcial no garantir() (rejeita se o SO já fechou) e método do
// bus injetado que devolve promise rejeitada. Agora absorvida e
// declarada no snapshot, mesma régua do throw síncrono.
{
  const parcial = createAudioBus({ createContext: () => ({
    state: 'running', destination: {},
    createGain() { throw new Error('sem ganho'); },
    close() { return Promise.reject(new Error('ja fechado')); },
  }) });
  assert.equal(parcial.garantir(), false);
  assert.match(parcial.snapshot().erro, /sem ganho/);
  const busAsync = {
    garantir: () => Promise.reject(new Error('garantir async boom')),
    suspender: () => Promise.reject(new Error('suspender async boom')),
    retomar: () => {}, setMuted: () => {},
    snapshot: () => ({ estado: 'running' }),
    dispose: () => {}, contexto: null, entrada: null,
  };
  const chuva = createClimaAudio({ enabled: true, clima: 'chuva', bus: busAsync });
  assert.equal(chuva.unlock().estado, 'aguardando-gesto');
  await new Promise((r) => setTimeout(r, 0));
  assert.match(chuva.snapshot().erro, /garantir async boom/);
  chuva.suspender();
  await new Promise((r) => setTimeout(r, 0));
  assert.match(chuva.snapshot().erro, /suspender async boom/);
  n++; console.log('ok rejeicao assincrona absorvida e declarada sem unhandled');
}

// O ciclo da promise do resume/suspend fecha dos dois lados:
// sucesso posterior limpa o erro da rejeição anterior (snapshot
// 'running' com erro velho p/ sempre), rejeição tardia de tentativa
// antiga não suja o sucesso da nova e a derivada de thenable
// hostil não vaza unhandled.
{
  const { ctx } = contextoFalso();
  ctx.state = 'suspended';
  let resumes = 0;
  ctx.resume = () => {
    resumes++;
    if (resumes === 1) return Promise.reject(new Error('negado pelo SO'));
    ctx.state = 'running';
    return Promise.resolve();
  };
  const bus = createAudioBus({ createContext: () => ctx });
  assert.equal(bus.garantir(), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.match(bus.snapshot().erro, /negado pelo SO/);
  assert.equal(bus.garantir(), true); // gesto novo: resume são
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(bus.snapshot().estado, 'running');
  assert.equal(bus.snapshot().erro, null);
  // Tentativa antiga rejeitando depois do sucesso da nova: idem.
  const { ctx: ctx2 } = contextoFalso();
  ctx2.state = 'suspended';
  const pendentes = [];
  ctx2.resume = () => new Promise((resolve, reject) => {
    pendentes.push({ resolve, reject });
  });
  const bus2 = createAudioBus({ createContext: () => ctx2 });
  bus2.garantir(); // resume 1 pendente
  bus2.garantir(); // resume 2 pendente (vigente)
  ctx2.state = 'running';
  pendentes[1].resolve();
  await new Promise((r) => setTimeout(r, 0));
  pendentes[0].reject(new Error('rejeicao tardia'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(bus2.snapshot().estado, 'running');
  assert.equal(bus2.snapshot().erro, null);
  // Thenable hostil cuja derivada rejeita: absorvida, sem unhandled
  // (o processo cairia aqui se vazasse) e sem erro fingido.
  const { ctx: ctx3 } = contextoFalso();
  ctx3.state = 'suspended';
  ctx3.resume = () => ({
    then: () => Promise.reject(new Error('derivada rejeitada')),
  });
  const bus3 = createAudioBus({ createContext: () => ctx3 });
  assert.equal(bus3.garantir(), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(bus3.snapshot().erro, null);
  n++; console.log('ok sucesso limpa erro do resume e tardia nao suja');
}


ok('parametro/contexto que quebra apos unlock nao lanca no setClima/snapshot', () => {
  // Regressão: idem água — ganho da chuva e ctx.state crus lançavam
  // no setClima/setMuted/snapshot depois do unlock são.
  const { ctx } = contextoFalso();
  const nos = [];
  const criarGain = ctx.createGain;
  ctx.createGain = () => { const g = criarGain(); nos.push(g); return g; };
  const a = createClimaAudio({ enabled: true, clima: 'chuva', createContext: () => ctx });
  assert.equal(a.unlock().estado, 'tocando');
  for (const no of nos) no.gain.setTargetAtTime = () => { throw new Error('boom-param'); };
  Object.defineProperty(ctx, 'currentTime', { get() { throw new Error('boom-tempo'); } });
  assert.equal(a.setClima('dia').estado, 'fora-da-chuva');
  assert.equal(nos.at(-1).gain.value, 0); // escrita direta declarada
  assert.doesNotThrow(() => a.setMuted(true));
  Object.defineProperty(ctx, 'state', { get() { throw new Error('boom-state'); } });
  const snap = a.snapshot();
  assert.equal(snap.contexto, 'desconhecido');
  assert.equal(snap.estado, 'suspenso'); // sem prova de running, nao finge tocando
  assert.doesNotThrow(() => JSON.stringify(snap));
  a.dispose();
});

ok('estado de contexto inventado/gigante nao vaza cru no snapshot', () => {
  // Regressão: estadoContextoAudio aceitava texto qualquer — estado
  // inventado fingia proveniência e texto de 1 milhão de caracteres
  // saía duplicado (estado+contexto) no snapshot do bus.
  for (const estado of ['tocando-inventado', 'x'.repeat(1_000_000)]) {
    const { ctx } = contextoFalso();
    ctx.state = estado;
    ctx.resume = () => Promise.resolve(); // não "conserta" p/ running
    const bus = createAudioBus({ createContext: () => ctx });
    assert.equal(bus.garantir(), true);
    const snap = bus.snapshot();
    assert.equal(snap.estado, 'desconhecido');
    assert.equal(snap.contexto, 'desconhecido');
    assert.ok(JSON.stringify(snap).length < 1000);
    bus.dispose();
  }
  // Vocabulário real segue exato, inclusive o 'interrupted' do Safari.
  const { ctx } = contextoFalso();
  ctx.state = 'interrupted';
  ctx.resume = () => Promise.resolve();
  const bus = createAudioBus({ createContext: () => ctx });
  assert.equal(bus.garantir(), true);
  assert.equal(bus.snapshot().contexto, 'interrupted');
  bus.dispose();
});

ok('estado/contexto inventados do bus injetado nao vazam no snapshot saneado', () => {
  // Regressão: o snapshot saneado só capava o texto — bus injetado
  // declarando estado 'tocando' (nem é estado do bus) e contexto
  // inventado saía cru nas duas fontes fingindo proveniência, com
  // as fontes ainda aguardando gesto. Vocabulário do contrato ou
  // 'desconhecido' declarado; contexto ausente segue null.
  const busCom = (snap) => ({
    garantir: () => true, suspender: () => ({}), retomar: () => ({}),
    setMuted: () => ({}), snapshot: () => snap, dispose: () => ({}),
    contexto: null, entrada: null,
  });
  const inventado = busCom({
    enabled: true, estado: 'tocando', contexto: 'running-inventado',
    muted: false, suspenso: false, suspensoes: [], compressor: true,
    erro: null, falhas: 0, desistiu: false,
  });
  const chuva = createClimaAudio({ enabled: true, clima: 'chuva', bus: inventado });
  assert.equal(chuva.snapshot().bus.estado, 'desconhecido');
  assert.equal(chuva.snapshot().bus.contexto, 'desconhecido');
  chuva.dispose();
  const agua = createWaterAmbientAudio({ bus: inventado });
  assert.equal(agua.snapshot.bus.estado, 'desconhecido');
  assert.equal(agua.snapshot.bus.contexto, 'desconhecido');
  agua.dispose();
  // Vocabulário do contrato segue exato e ausência segue null.
  const sao = busCom({
    enabled: true, estado: 'suspenso', contexto: 'suspended',
    muted: false, suspenso: true, suspensoes: ['clima'],
    compressor: false, erro: null, falhas: 0, desistiu: false,
  });
  const chuvaSao = createClimaAudio({ enabled: true, clima: 'chuva', bus: sao });
  assert.equal(chuvaSao.snapshot().bus.estado, 'suspenso');
  assert.equal(chuvaSao.snapshot().bus.contexto, 'suspended');
  chuvaSao.dispose();
  const semContexto = busCom({
    enabled: true, estado: 'aguardando-gesto', contexto: null,
    muted: false, suspenso: false, suspensoes: [], compressor: false,
    erro: null, falhas: 0, desistiu: false,
  });
  const chuvaSem = createClimaAudio({
    enabled: true, clima: 'chuva', bus: semContexto,
  });
  assert.equal(chuvaSem.snapshot().bus.estado, 'aguardando-gesto');
  assert.equal(chuvaSem.snapshot().bus.contexto, null);
  chuvaSem.dispose();
});

ok('tau/tempo fora do dominio nao fingem fade aplicado', () => {
  // Regressão: tau NaN/Infinity/texto e tempo 1e308 iam crus ao
  // setTargetAtTime (automação que nunca move, retorno true) e tau
  // negativo só era salvo pelo RangeError na escrita direta.
  const aplicar = (tau, tempo) => {
    const chamadas = [];
    const param = {
      value: 1,
      setTargetAtTime(v, t, tc) {
        if (tc < 0) throw new RangeError('timeConstant negativo');
        chamadas.push([v, t, tc]);
      },
    };
    assert.equal(aplicarParamAudio(param, 0, { currentTime: tempo }, tau), true);
    return { chamadas, value: param.value };
  };
  for (const tau of [NaN, Infinity, -1, 0, '0.5', null]) {
    assert.deepEqual(aplicar(tau, 10).chamadas, [[0, 10, 0.25]]);
  }
  assert.deepEqual(aplicar(1e308, 10).chamadas, [[0, 10, 10]]); // teto do fade
  for (const tempo of [-5, 1e308, NaN, '10']) {
    assert.deepEqual(aplicar(0.6, tempo).chamadas, [[0, 0, 0.6]]);
  }
  // Caminho são exato: tau/tempo reais passam sem clamp.
  assert.deepEqual(aplicar(0.6, 123.5).chamadas, [[0, 123.5, 0.6]]);
});

{
  // Regressão: mudo do bus não aparecia nas fontes — bus nasce
  // mutado do mudo persistido (main) e a água nem tem opção de mudo
  // inicial, então chuva declarava 'tocando'/muted:false e água
  // muted:false/'running' com o master do bus em zero. Mudo
  // efetivo = intenção local OU bus, nos dois sentidos.
  const { ctx } = contextoFalso();
  ctx.createOscillator = () => ({
    type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {}, disconnect() {},
  });
  const bus = createAudioBus({ enabled: true, muted: true, createContext: () => ctx });
  const chuva = createClimaAudio({ enabled: true, muted: false, clima: 'chuva', bus });
  const sChuva = chuva.unlock();
  assert.equal(sChuva.estado, 'silenciado');
  assert.equal(sChuva.muted, true);
  const agua = createWaterAmbientAudio({ quality: 'low', bus });
  assert.equal((await agua.unlock()).muted, true);
  // Desmutar o bus devolve as duas sem mexer na intenção local.
  bus.setMuted(false);
  assert.equal(chuva.snapshot().estado, 'tocando');
  assert.equal(chuva.snapshot().muted, false);
  assert.equal(agua.snapshot.muted, false);
  // E uma fonte comandando o bus silencia a outra no snapshot dela.
  chuva.setMuted(true);
  assert.equal(agua.snapshot.muted, true);
  chuva.dispose(); agua.dispose(); bus.dispose();
  n++; console.log('ok mudo do bus aparece nas duas fontes (efetivo)');
}

console.log(`test-clima-audio ${n}/${n}`);
