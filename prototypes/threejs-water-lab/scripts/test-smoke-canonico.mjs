// Testes puros do núcleo do smoke canônico (onda 2, tarefa 6): snapshots
// sintéticos provam a lógica fail-closed mesmo onde o smoke vivo não roda
// (clone sem pacote de runtime). Válido passa; cada variante negativa gera
// a violação nomeada esperada — é a camada 1 do teste negativo deliberado.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PARAMETROS_CANONICO_V0, QUERY_CANONICA_V0_AUTOMACAO, urlCanonicaAutomacao,
  urlNegativo, VARIANTES_NEGATIVO, avaliarConfigEfetiva, duracoesBoot,
  decidirExitCode, montarRelatorio, validarArgsSmokeCanonico,
} from './smoke-canonico-core.mjs';

let n = 0;
const ok = (nome, fn) => { fn(); n++; console.log('ok', nome); };
const campos = (r) => r.violacoes.map((v) => v.campo);

// Snapshot sintético válido: forma final do configEfetiva pós-onda-1
// (src/main.js), com os literais conferidos no código (câmera
// 'terceira-pessoa' de cameraModos.js; fontePedonal 'rede-calcada').
function snapshotValido() {
  return {
    configEfetiva: {
      buildCanonico: 'v0',
      approved: false,
      urlSearch: `?${QUERY_CANONICA_V0_AUTOMACAO}`,
      parametros: { ...PARAMETROS_CANONICO_V0, autostart: '1' },
      resolvido: {
        ruas: { optIn: true, rede: true, loaded: true, fonte: 'rede', fallback: false, erro: null, approved: false },
        costa: { optIn: true, loaded: true, erro: null, approved: false },
        water: { optIn: true, enabled: true, raios: { optIn: false } },
        traffic: { optIn: true, terrainReview: true, enabled: true },
        viagem: { optIn: false, fonte: null },
        vehicle: { optIn: true, enabled: true },
        npc: { modo: 'calcada', real: false, calcada: true, fontePedonal: 'rede-calcada', motivo: null },
        curbs: { optIn: false, efetivo: false, loaded: false },
        crossings: { optIn: true, efetivo: false, loaded: false },
        audio: { optIn: true, enabled: true, clima: 'dia', muted: false, estado: 'aguardando-gesto', contexto: null, erro: null },
        camera: { parametro: 'tp', inicial: 'terceira-pessoa', atual: 'terceira-pessoa',
          avatar: { parametro: null, tipo: 'articulado', erro: null } },
        clima: { parametro: 'dia', url: 'dia', efetivo: 'dia' },
        ceu: { optIn: true, enabled: true, erro: null, cicloOptIn: false,
          toneMapping: 'aces', spike: { ativo: false, modo: null },
          sombra: { optIn: false, erro: null },
          nuvens: { ativa: true, erro: null },
          ibl: { habilitado: true, ativo: true, erro: null } },
        streamingAutoral: { optIn: true },
        vida: { optIn: true, enabled: true },
        instancing: { optIn: true },
        autostart: true,
      },
    },
    water: { enabled: true, level: 0.35, heightAtPlayer: 0.4,
      audio: { enabled: true, state: 'locked', erro: null } },
    visualLife: { enabled: true, clima: 'dia', propsSource: 'rede-autoral-calcadas' },
    contextLost: false,
    release: 'release-sintetica',
    source: { sha256: 'abc123' },
    omittedAssets: [],
    boot: { status: 'pronto', erro: null, duracaoMs: 5000, atrasado: false,
      historico: [{ etapa: 'manifest', em: 1000 }, { etapa: 'cidade', em: 3000 }, { etapa: 'pronto', em: 6000 }] },
    menu: { autostart: true },
    saveMissao: { presente: false },
    render: { fps: 30, calls: 200, triangles: 500000, pixelRatio: 1 },
    streaming: { loaded: 10, pending: 0 },
  };
}
const LIMPO = { perfilLimpo: true, chavesAntesDoBoot: [], chavesAposBoot: [] };
const variante = (mutar, opcoes = LIMPO) => {
  const s = snapshotValido(); mutar(s); return avaliarConfigEfetiva(s, opcoes);
};

ok('URL canônica de automação bate com docs/BUILD_CANONICO.md', () => {
  assert.equal(urlCanonicaAutomacao(5291),
    'http://127.0.0.1:5291/?ruas=1&costa=1&water=1&traffic=1&vehicle=1&npc=calcada&audio=1&camera=tp&clima=dia&vida=1&instancing=1&autostart=1');
});

ok('snapshot válido: zero violações, terrainReview e approved registrados', () => {
  const r = avaliarConfigEfetiva(snapshotValido(), LIMPO);
  assert.equal(r.ok, true, JSON.stringify(r.violacoes));
  assert.equal(r.buildCanonico, 'v0');
  assert.equal(r.approved, false);
  assert.equal(r.terrainReview, true);
});

ok('sem traffic (buildCanonico null): reprova nomeando flag e build', () => {
  const r = variante((s) => {
    s.configEfetiva.buildCanonico = null;
    s.configEfetiva.resolvido.traffic.optIn = false;
    s.configEfetiva.resolvido.traffic.enabled = false;
  });
  assert.equal(r.ok, false);
  assert.ok(campos(r).includes('configEfetiva.buildCanonico'));
  assert.ok(campos(r).includes('resolvido.traffic.optIn'));
  assert.ok(campos(r).includes('resolvido.traffic.enabled'));
});

ok('ruas em fallback corredor: reprova fonte, fallback e loaded', () => {
  const r = variante((s) => {
    Object.assign(s.configEfetiva.resolvido.ruas,
      { loaded: false, fonte: 'corredor', fallback: true, erro: 'rede ausente' });
  });
  for (const campo of ['resolvido.ruas.loaded', 'resolvido.ruas.fonte',
    'resolvido.ruas.fallback', 'resolvido.ruas.erro']) {
    assert.ok(campos(r).includes(campo), campo);
  }
});

ok('NPC slice-urbano com motivo: reprova fonte pedonal (D-6.1)', () => {
  const r = variante((s) => {
    s.configEfetiva.resolvido.npc.fontePedonal = 'slice-urbano';
    s.configEfetiva.resolvido.npc.motivo = 'rede de calcada indisponivel';
  });
  assert.ok(campos(r).includes('resolvido.npc.fontePedonal'));
  assert.ok(campos(r).includes('resolvido.npc.motivo'));
});

ok('costa não carregada: reprova nomeando o campo', () => {
  const r = variante((s) => {
    s.configEfetiva.resolvido.costa.loaded = false;
  });
  assert.ok(campos(r).includes('resolvido.costa.loaded'));
});

ok('parâmetro extra (buildCanonico null) e viagem ligada: reprova', () => {
  const r = variante((s) => {
    s.configEfetiva.buildCanonico = null;
    s.configEfetiva.resolvido.viagem.optIn = true;
  });
  assert.ok(campos(r).includes('configEfetiva.buildCanonico'));
  assert.ok(campos(r).includes('resolvido.viagem.optIn'));
});

ok('campo ausente é violação, não omissão (fail-closed)', () => {
  const r = variante((s) => { delete s.configEfetiva.resolvido.vehicle; });
  assert.ok(campos(r).includes('resolvido.vehicle.optIn'));
  assert.ok(campos(r).includes('resolvido.vehicle.enabled'));
  const semBloco = avaliarConfigEfetiva({ water: {} }, LIMPO);
  assert.equal(semBloco.ok, false);
  assert.deepEqual(campos(semBloco), ['configEfetiva']);
});

ok('céu degradado/IBL inativo/ciclo ligado: reprova nomeando (C10)', () => {
  const r = variante((s) => {
    Object.assign(s.configEfetiva.resolvido.ceu,
      { enabled: false, erro: 'falha Preetham', cicloOptIn: true });
    s.configEfetiva.resolvido.ceu.ibl = { habilitado: true, ativo: false, erro: 'pmrem' };
  });
  for (const campo of ['resolvido.ceu.enabled', 'resolvido.ceu.erro',
    'resolvido.ceu.ibl.ativo', 'resolvido.ceu.ibl.erro', 'resolvido.ceu.cicloOptIn']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  const semCeu = variante((s) => { delete s.configEfetiva.resolvido.ceu; });
  assert.ok(campos(semCeu).includes('resolvido.ceu.enabled'));
  assert.ok(campos(semCeu).includes('resolvido.ceu.ibl.ativo'));
});

ok('approved=true reprova: smoke nunca aprova candidata', () => {
  const r = variante((s) => { s.configEfetiva.approved = true; });
  assert.ok(campos(r).includes('configEfetiva.approved'));
});

ok('câmera/clima divergentes e curbs efetivo: reprova nomeando', () => {
  const r = variante((s) => {
    s.configEfetiva.resolvido.camera.inicial = 'top-down';
    s.configEfetiva.resolvido.clima.efetivo = 'chuva';
    s.configEfetiva.resolvido.curbs.efetivo = true;
  });
  for (const campo of ['resolvido.camera.inicial', 'resolvido.clima.efetivo', 'resolvido.curbs.efetivo']) {
    assert.ok(campos(r).includes(campo), campo);
  }
});

ok('contextLost, sha256 ausente e boot com erro: reprova', () => {
  const r = variante((s) => {
    s.contextLost = true; s.source = {}; s.boot.status = 'erro'; s.boot.erro = { tipo: 'x' };
  });
  for (const campo of ['contextLost', 'source.sha256', 'boot.status', 'boot.erro']) {
    assert.ok(campos(r).includes(campo), campo);
  }
});

ok('perfil limpo: chave herdada reprova; não medir também reprova', () => {
  const herdado = avaliarConfigEfetiva(snapshotValido(),
    { perfilLimpo: true, chavesAntesDoBoot: ['bay-camera-v1', 'outra'] });
  assert.ok(campos(herdado).includes('perfilLimpo.bay-camera-v1'));
  const naoMedido = avaliarConfigEfetiva(snapshotValido(), { perfilLimpo: true });
  assert.ok(campos(naoMedido).includes('perfilLimpo.chavesAntesDoBoot'));
});

ok('perfil limpo pós-boot: chave criada pelo boot reprova nomeando posBoot', () => {
  const contaminado = avaliarConfigEfetiva(snapshotValido(),
    { perfilLimpo: true, chavesAntesDoBoot: [], chavesAposBoot: ['boas-settings-v1'] });
  assert.equal(contaminado.ok, false);
  assert.ok(campos(contaminado).includes('perfilLimpo.posBoot.boas-settings-v1'));
  // Chaves v2 do objetivo entram na lista (v1 mantida: nenhuma geração).
  for (const chave of ['boas-missao-corredor-recorde-v2', 'boas-missao-ultimo-resumo-v2']) {
    const r = avaliarConfigEfetiva(snapshotValido(),
      { perfilLimpo: true, chavesAntesDoBoot: [chave], chavesAposBoot: [] });
    assert.ok(campos(r).includes(`perfilLimpo.${chave}`), chave);
  }
  // Medição pós-boot que falhou (null) reprova; etapa inicial (ausente) não afirma.
  const falhou = avaliarConfigEfetiva(snapshotValido(),
    { perfilLimpo: true, chavesAntesDoBoot: [], chavesAposBoot: null });
  assert.ok(campos(falhou).includes('perfilLimpo.chavesAposBoot'));
  const inicial = avaliarConfigEfetiva(snapshotValido(),
    { perfilLimpo: true, chavesAntesDoBoot: [] });
  assert.equal(inicial.ok, true, JSON.stringify(inicial.violacoes));
});

ok('attach (perfil não limpo): chaves são registro, save restaurado reprova', () => {
  const attach = avaliarConfigEfetiva(snapshotValido(),
    { perfilLimpo: false, chavesAntesDoBoot: ['bay-camera-v1'] });
  assert.equal(attach.ok, true, JSON.stringify(attach.violacoes));
  const restaurado = variante((s) => { s.saveMissao = { presente: true, restaurado: true }; },
    { perfilLimpo: false });
  assert.ok(campos(restaurado).includes('saveMissao.restaurado'));
});

ok('todas as violações de uma vez, sem parar na primeira', () => {
  const r = variante((s) => {
    s.configEfetiva.buildCanonico = null;
    s.configEfetiva.resolvido.costa.loaded = false;
    s.configEfetiva.resolvido.npc.fontePedonal = 'slice-urbano';
    s.contextLost = true;
  });
  assert.ok(r.violacoes.length >= 4, JSON.stringify(campos(r)));
  for (const v of r.violacoes) {
    assert.ok(v.campo && 'esperado' in v && 'obtido' in v && v.motivo);
  }
});

ok('props rotas-corredor e audio em erro reprovam nomeando campo (#9/#11)', () => {
  const r = variante((snap) => {
    snap.visualLife.propsSource = 'rotas-corredor';
    snap.configEfetiva.resolvido.audio.estado = 'erro';
    snap.configEfetiva.resolvido.audio.erro = 'sem audio';
    snap.water.audio = { enabled: true, state: 'unavailable', erro: 'sem webaudio' };
  });
  for (const campo of ['visualLife.propsSource', 'resolvido.audio.estado',
    'resolvido.audio.erro', 'water.audio.state', 'water.audio.erro']) {
    assert.ok(campos(r).includes(campo), campo);
  }
});

ok('variantes negativas montam URL adulterada só no modo negativo', () => {
  assert.ok(!urlNegativo('sem-traffic', 5291).includes('traffic='));
  assert.ok(!urlNegativo('sem-ruas', 5291).includes('ruas='));
  assert.ok(urlNegativo('extra', 5291).endsWith('&viagem=1'));
  assert.equal(urlNegativo('fallback-npc', 5291), urlCanonicaAutomacao(5291));
  assert.equal(VARIANTES_NEGATIVO['fallback-npc'].falharFetch, 'sidewalk-network.json');
  assert.throws(() => urlNegativo('inexistente', 5291), /desconhecida/);
});

ok('duracoesBoot deriva etapas do historico (só registro)', () => {
  assert.deepEqual(duracoesBoot(snapshotValido().boot),
    { manifest: 2000, cidade: 3000, pronto: null });
  assert.deepEqual(duracoesBoot(null), {});
});

ok('exit code: 2 infra, 1 reprovação/console/gate, D só se exigido', () => {
  const gatesOk = { A: { ok: true }, B: { ok: true }, C: { ok: true }, E: { ok: true }, D: { ok: false } };
  assert.equal(decidirExitCode({ infraErro: 'sem runtime.json' }), 2);
  assert.equal(decidirExitCode({ violacoes: [{ campo: 'x' }], gates: gatesOk }), 1);
  assert.equal(decidirExitCode({ gates: gatesOk, consoleErrors: ['erro'] }), 1);
  assert.equal(decidirExitCode({ gates: { ...gatesOk, C: { ok: false } } }), 1);
  assert.equal(decidirExitCode({ gates: gatesOk }), 0);
  assert.equal(decidirExitCode({ gates: gatesOk, exigirGateD: true }), 1);
  assert.equal(decidirExitCode({ gates: null }), 1);
});

ok('relatório arquivável: schema, approved=false, sem aprovar nada', () => {
  const rel = montarRelatorio({
    url: urlCanonicaAutomacao(5291), perfilLimpo: true, chavesAntesDoBoot: [], chavesAposBoot: [],
    snapshotFinal: snapshotValido(), violacoes: [],
    gates: { A: { ok: true }, B: { ok: true }, C: { ok: true }, E: { ok: true }, D: { ok: false, exigido: false } },
    consoleErrors: [], esperaBootMs: 1234,
  });
  assert.equal(rel.schema, 'boas/smoke-canonico-v1');
  assert.equal(rel.ok, true);
  assert.equal(rel.exitCode, 0);
  assert.equal(rel.buildCanonico, 'v0');
  assert.equal(rel.approved, false);
  assert.equal(rel.terrainReview, true);
  assert.equal(rel.dados.sourceSha256, 'abc123');
  assert.equal(rel.boot.etapasMs.cidade, 3000);
  assert.deepEqual(rel.perfilLimpo.chavesAposBoot, []);
  const infra = montarRelatorio({ infraErro: 'pacote de runtime ausente' });
  assert.equal(infra.exitCode, 2);
  assert.equal(infra.ok, false);
});

ok('URL bruta duplicada/autostart!=1 reprova mesmo com buildCanonico v0', () => {
  for (const urlSearch of [
    `?${QUERY_CANONICA_V0_AUTOMACAO}&ruas=0`,
    `?${QUERY_CANONICA_V0_AUTOMACAO.replace('autostart=1', 'autostart=0')}`,
    null,
  ]) {
    const r = variante((s) => { s.configEfetiva.urlSearch = urlSearch; });
    assert.equal(r.ok, false);
    assert.ok(campos(r).includes('configEfetiva.urlSearch'), String(urlSearch));
  }
});

ok('main.js: buildCanonico estrito (entradas brutas, sem duplicar, autostart=1)', () => {
  // Guarda de fiação: o snapshot sozinho não prova a regra do main —
  // duplicado colapsa em parametros e get() lê o primeiro valor.
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(main.includes('const entradas=[...params.entries()];'));
  assert.ok(main.includes("const esperadoCanonicoV0={...PARAMETROS_CANONICO_V0,autostart:'1'};"));
  assert.ok(main.includes("entradas.length===Object.keys(PARAMETROS_CANONICO_V0).length+(params.has('autostart')?1:0)"));
  assert.ok(main.includes('entradas.every(([k,v])=>esperadoCanonicoV0[k]===v)'));
});

ok('defaults invertidos (sombra/spike/nuvens/streaming/avatar/raios) reprovam nomeados', () => {
  const r = variante((s) => {
    const res = s.configEfetiva.resolvido;
    res.ceu.sombra.optIn = true;
    res.ceu.spike.ativo = true;
    res.ceu.nuvens.ativa = false;
    res.ceu.toneMapping = 'agx';
    res.water.raios.optIn = true;
    res.streamingAutoral.optIn = false;
    res.camera.avatar.tipo = 'capsula';
  });
  for (const campo of ['resolvido.ceu.sombra.optIn', 'resolvido.ceu.spike.ativo',
    'resolvido.ceu.nuvens.ativa', 'resolvido.ceu.toneMapping',
    'resolvido.water.raios.optIn', 'resolvido.streamingAutoral.optIn',
    'resolvido.camera.avatar.tipo']) {
    assert.ok(campos(r).includes(campo), campo);
  }
});

ok('args do smoke: desconhecida/sem valor/duplicada reprovam nomeadas', () => {
  // Sem isto, `--negativo` sem valor (ou typo) rodava o smoke positivo
  // e o verde dele fingia o teste negativo.
  assert.deepEqual(validarArgsSmokeCanonico([]), []);
  assert.deepEqual(validarArgsSmokeCanonico(
    ['--negativo=sem-ruas', '--porta', '5291', '--cdp=9391', '--sem-gpu']), []);
  for (const [args, trecho] of [
    [['--negativo'], '--negativo exige um valor'],
    [['--negativo='], '--negativo exige um valor'],
    [['--saida'], '--saida exige um valor'],
    [['--flag-inventada'], 'flag desconhecida: --flag-inventada'],
    [['--attach=true'], 'flag booleana não aceita valor'],
    [['--porta', '5291', '--porta=5292'], 'flag duplicada: --porta'],
    [['--porta', '99999'], '--porta inválida: 99999'],
    [['--porta', '0'], '--porta inválida: 0'],
    [['--porta', '5291', '--cdp', '5291'], 'mesma porta'],
    [['solto'], 'argumento inesperado: solto'],
    // Herdadas do protótipo não são variante (devolviam URL intacta).
    [['--negativo=constructor'], 'variante negativa desconhecida: constructor'],
    [['--negativo=__proto__'], 'variante negativa desconhecida: __proto__'],
  ]) {
    const erros = validarArgsSmokeCanonico(args);
    assert.ok(erros.some((e) => e.includes(trecho)), `${args}: ${erros}`);
  }
  for (const variante of ['constructor', '__proto__', 'toString']) {
    assert.throws(() => urlNegativo(variante, 5291), /desconhecida/, variante);
  }
  // Guarda de fiação: o orquestrador valida antes de spawnar.
  const orquestrador = readFileSync(new URL('./smoke-canonico.mjs', import.meta.url), 'utf8');
  assert.ok(orquestrador.includes('validarArgsSmokeCanonico(args)'));
});

console.log(`test-smoke-canonico: ${n} testes verdes`);
