// Testes puros do núcleo do smoke canônico (onda 2, tarefa 6): snapshots
// sintéticos provam a lógica fail-closed mesmo onde o smoke vivo não roda
// (clone sem pacote de runtime). Válido passa; cada variante negativa gera
// a violação nomeada esperada — é a camada 1 do teste negativo deliberado.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import {
  PARAMETROS_CANONICO_V0, QUERY_CANONICA_V0_AUTOMACAO, urlCanonicaAutomacao,
  urlNegativo, VARIANTES_NEGATIVO, avaliarConfigEfetiva, duracoesBoot,
  decidirExitCode, montarRelatorio, falhasDeclaradasBench,
  validarArgsSmokeCanonico, validarArgsBenchCanonico,
  selecionarPaginaAttach, esperarHttpCanonico, buscarJsonComPrazo,
  conectarCdpCanonico,
} from './smoke-canonico-core.mjs';

let n = 0;
const ok = (nome, fn) => { fn(); n++; console.log('ok', nome); };
const okAsync = async (nome, fn) => { await fn(); n++; console.log('ok', nome); };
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
        water: { optIn: true, enabled: true, motivo: null, raios: { optIn: false } },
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
          errosFogSetor: 0, erroFogSetor: null,
          toneMapping: 'aces', spike: { ativo: false, modo: null },
          sombra: { optIn: false, erro: null },
          nuvens: { ativa: true, erro: null },
          ibl: { habilitado: true, ativo: true, erro: null } },
        streamingAutoral: { optIn: true,
          ruas: { ativo: true, erros: [], errosHooks: [] },
          costa: { ativo: true, erros: [], errosHooks: [] } },
        vida: { optIn: true, enabled: true, erro: null,
          errosTintSector: 0, erroTintSector: null },
        instancing: { optIn: true },
        autostart: true, persistencia: 'somente-leitura',
      },
    },
    water: { enabled: true, level: 0.35, heightAtPlayer: 0.4,
      dados: { foundation: { loaded: true, erro: null },
        shoreEdge: { loaded: true, erro: null }, fetchComSinal: true },
      audio: { enabled: true, state: 'locked', muted: false, erro: null } },
    visualLife: { enabled: true, clima: 'dia', propsSource: 'rede-autoral-calcadas' },
    carAsset: { url: 'car.glb', loaded: true, fallback: false, reason: null },
    urbanSlice: { fonte: 'release', release: '0123456789abcdef0123',
      url: '/world/releases/0123456789abcdef0123/urban_slice.json',
      sha256: 'b'.repeat(64), bytes: 123, status: 'terrain_review', erro: null },
    contextLost: false,
    release: '0123456789abcdef0123',
    source: { sha256: 'a'.repeat(64) },
    omittedAssets: [],
    rotaMissao: { loaded: true, approved: false, status: 'candidate',
      motivo: null, url: '/data/missao-corredor-rota.json' },
    marcos: { loaded: true, approved: false, status: 'candidate',
      url: '/data/marcos.json', motivo: null, rejeitados: [],
      marcos: ['elevador-lacerda', 'praca-cairu', 'mercado-modelo',
        'palacio-rio-branco'] },
    roadNetwork: { loaded: true, schema: 'boas/road-network-v1',
      status: 'terrain_review', erros: [], avisos: [],
      rotasIa: { fonte: 'caminhoMaisCurto', erro: null,
        rotas: [{ id: 'main', signal_group: 'main', arestas: 4, length_m: 100 }] },
      viagensIa: { optIn: false, fonte: 'desligada', viagens: [], erro: null } },
    pedestrianGraph: { enabled: true, modo: 'calcada', loaded: true,
      url: '/data/sidewalk-network.json', approved: false,
      status: 'candidate', fonte: 'rede-calcada', motivo: null,
      resumo: { fonte: 'rede-calcada', motivo: null, approved: false } },
    signalNodes: { loaded: true, fonte: 'signal-nodes',
      schema: 'boas/signal-nodes-v1', status: 'candidate', approved: false,
      motivo: 'gate ped aberto pelo dado', erros: [], avisos: [] },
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

ok('boot ausente: reprova nomeando boot.status (não é omissão silenciosa)', () => {
  const r = variante((s) => { delete s.boot; });
  assert.equal(r.ok, false);
  assert.deepEqual(campos(r), ['boot.status']);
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
  // Mudo com outro nome também reprova: enabled=false/'desligado',
  // 'descartado'/'contexto-fechado' (chuva) e 'descartado'/'closed'
  // (água) passavam verdes com audio=1 — só 'erro' reprovava.
  for (const [mutar, campo] of [
    [(s) => { s.configEfetiva.resolvido.audio.enabled = false; }, 'resolvido.audio.enabled'],
    [(s) => { s.configEfetiva.resolvido.audio.estado = 'desligado-sem-audio-1'; }, 'resolvido.audio.estado'],
    [(s) => { s.configEfetiva.resolvido.audio.estado = 'descartado'; }, 'resolvido.audio.estado'],
    [(s) => { s.configEfetiva.resolvido.audio.estado = 'contexto-fechado'; }, 'resolvido.audio.estado'],
    [(s) => { s.water.audio.state = 'descartado'; }, 'water.audio.state'],
    [(s) => { s.water.audio.state = 'closed'; }, 'water.audio.state'],
    // Mudo persistido mascarado pelo estado sem gesto: chuva declara
    // 'aguardando-gesto' e água 'locked' mesmo silenciadas — só o
    // campo muted denuncia (sonda 18/12: as duas passavam verdes).
    [(s) => { s.configEfetiva.resolvido.audio.muted = true; }, 'resolvido.audio.muted'],
    [(s) => { s.configEfetiva.resolvido.audio.estado = 'silenciado'; }, 'resolvido.audio.estado'],
    [(s) => { s.water.audio.muted = true; }, 'water.audio.muted'],
    // Estado fora do vocabulário do produtor também reprova: a lista
    // negra deixava inventado/gigante (chuva) e 'desconhecido' de
    // contexto ilegível (água) verdes fingindo proveniência.
    [(s) => { s.configEfetiva.resolvido.audio.estado = 'tocando-inventado'; }, 'resolvido.audio.estado'],
    [(s) => { s.configEfetiva.resolvido.audio.estado = 'x'.repeat(100000); }, 'resolvido.audio.estado'],
    [(s) => { s.water.audio.state = 'desconhecido'; }, 'water.audio.state'],
    [(s) => { s.water.audio.state = 'tocando-inventado'; }, 'water.audio.state'],
  ]) {
    const mudo = variante(mutar);
    assert.equal(mudo.ok, false, campo);
    assert.ok(campos(mudo).includes(campo), campo);
  }
  // Sem gesto segue aceito nas duas fontes (automação não tem gesto);
  // suspenso/running do vocabulário são idem (pausa/attach focado).
  assert.equal(avaliarConfigEfetiva(snapshotValido(), LIMPO).ok, true);
  const suspenso = variante((s) => {
    s.configEfetiva.resolvido.audio.estado = 'suspenso';
    s.water.audio.state = 'suspended';
  });
  assert.equal(suspenso.ok, true, JSON.stringify(suspenso.violacoes));
  const tocando = variante((s) => {
    s.configEfetiva.resolvido.audio.estado = 'fora-da-chuva';
    s.water.audio.state = 'running';
  });
  assert.equal(tocando.ok, true, JSON.stringify(tocando.violacoes));
});

ok('sha fingido, propsSource inventado e persistencia gravando reprovam', () => {
  // Resíduos da sonda 18/12: source.sha256 só exigia texto não-vazio
  // ('abc123'/gigante verdes), propsSource aceitava por prefixo
  // (rede-autoral-inventada verde; produtor só emite os dois valores
  // exatos) e resolvido.persistencia não era afirmada (localStorage
  // em autostart e ausente verdes fingindo somente-leitura).
  for (const [mutar, campo] of [
    [(s) => { s.source.sha256 = 'abc123'; }, 'source.sha256'],
    [(s) => { s.source.sha256 = 'a'.repeat(100000); }, 'source.sha256'],
    [(s) => { s.source.sha256 = 'A'.repeat(64); }, 'source.sha256'],
    [(s) => { s.visualLife.propsSource = 'rede-autoral-inventada'; }, 'visualLife.propsSource'],
    [(s) => { s.visualLife.propsSource = 'corredor-autoral-x'; }, 'visualLife.propsSource'],
    [(s) => { s.configEfetiva.resolvido.persistencia = 'localStorage'; }, 'resolvido.persistencia'],
    [(s) => { delete s.configEfetiva.resolvido.persistencia; }, 'resolvido.persistencia'],
  ]) {
    const r = variante(mutar);
    assert.equal(r.ok, false, campo);
    assert.ok(campos(r).includes(campo), campo);
  }
  // Controles sãos: corredor autoral exato e sha 64-hex seguem verdes.
  const corredor = variante((s) => {
    s.visualLife.propsSource = 'corredor-autoral-calcadas';
    s.source.sha256 = '0123456789abcdef'.repeat(4);
  });
  assert.equal(corredor.ok, true, JSON.stringify(corredor.violacoes));
});

ok('carro em fallback (ponteiro LFS) reprova nomeando carAsset', () => {
  // O snapshot expõe carAsset p/ o smoke distinguir asset real de
  // fallback declarado, mas ninguém afirmava: traffic=1 com caixa
  // placeholder saía verde, contra o "zero fallback" do canônico.
  const r = variante((s) => {
    s.carAsset = { url: 'car.glb', loaded: false, fallback: true,
      reason: 'ponteiro LFS nao materializado' };
  });
  assert.equal(r.ok, false);
  for (const campo of ['carAsset.loaded', 'carAsset.fallback', 'carAsset.reason']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  const semAsset = variante((s) => { delete s.carAsset; });
  assert.equal(semAsset.ok, false);
  assert.ok(campos(semAsset).includes('carAsset.loaded'));
});

ok('urban slice em fallback-data reprova nomeando urbanSlice', () => {
  // O snapshot expõe urbanSlice.fonte p/ distinguir o slice da release
  // empacotada do /data/urban_slice.json solto (urbanSliceRelease.js:
  // manifesto/asset ausente ou sha divergente cai p/ 'fallback-data'
  // com erro declarado), mas ninguém afirmava: slice regenerado fora
  // da release entrava no canônico verde, contra o "zero fallback".
  const r = variante((s) => {
    s.urbanSlice = { fonte: 'fallback-data', release: null,
      url: '/data/urban_slice.json', sha256: 'abc123', bytes: 123,
      status: 'terrain_review', erro: 'runtime.json sem assets.urban_slice' };
  });
  assert.equal(r.ok, false);
  for (const campo of ['urbanSlice.fonte', 'urbanSlice.erro']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  const semSlice = variante((s) => { delete s.urbanSlice; });
  assert.equal(semSlice.ok, false);
  assert.ok(campos(semSlice).includes('urbanSlice.fonte'));
  // Proveniência fingida com fonte:'release': sha fora do 64-hex do
  // produtor, slice de outra release, url fora da pasta da release
  // e release do pacote fora do 20-hex do package_world reprovam
  // nomeando o campo (sonda 18/12: todos passavam).
  const fingidos = [
    [(s) => { s.urbanSlice.sha256 = 'abc123'; }, 'urbanSlice.sha256'],
    [(s) => { s.urbanSlice.sha256 = 'B'.repeat(64); }, 'urbanSlice.sha256'],
    [(s) => { s.urbanSlice.release = 'f'.repeat(20); }, 'urbanSlice.release'],
    [(s) => { s.urbanSlice.url = '/data/urban_slice.json'; }, 'urbanSlice.url'],
    [(s) => { s.release = 12345; }, 'release'],
    [(s) => { s.release = 'release-sintetica'; }, 'release'],
    [(s) => { delete s.release; }, 'release'],
  ];
  for (const [mutar, campo] of fingidos) {
    const v = variante(mutar);
    assert.equal(v.ok, false, campo);
    assert.ok(campos(v).includes(campo), campo);
  }
  // Eco do obtido gigante truncado: relatório não incha.
  const gigante = variante((s) => { s.release = 'x'.repeat(100000); });
  const violacao = gigante.violacoes.find((v) => v.campo === 'release');
  assert.ok(violacao && String(violacao.obtido).length < 100);
});

ok('asset omitido do pacote reprova nomeando omittedAssets', () => {
  // omittedAssets só era registrado no relatório: pacote --sem-onibus
  // (omitted_assets: ['vehicle']) media verde com traffic=1&vehicle=1
  // e o ônibus fora do pacote, contra o "zero fallback" do canônico.
  const r = variante((s) => { s.omittedAssets = ['vehicle']; });
  assert.equal(r.ok, false);
  assert.ok(campos(r).includes('omittedAssets'));
  for (const mutar of [
    (s) => { delete s.omittedAssets; },
    (s) => { s.omittedAssets = 'vehicle'; },
    (s) => { s.omittedAssets = null; },
  ]) {
    const invalido = variante(mutar);
    assert.equal(invalido.ok, false);
    assert.ok(campos(invalido).includes('omittedAssets'));
  }
  assert.equal(avaliarConfigEfetiva(snapshotValido(), LIMPO).ok, true);
});

ok('rota da missão em fallback reprova nomeando rotaMissao', () => {
  // O snapshot expõe rotaMissao justamente p/ o smoke distinguir a
  // missão completa da rota candidata do tutorial curto de fallback
  // (carregarRotaMissao: HTTP/schema/emenda falhos viram loaded:false
  // + motivo declarado), mas ninguém afirmava: rota 404 media verde
  // no canônico sem o loop Lacerda–Mercado, e approved:true passava
  // como promoção sem gate (mesma régua do urbanSlice/carAsset).
  const r = variante((s) => {
    s.rotaMissao = { loaded: false, approved: true, status: null,
      motivo: 'HTTP 404 em /data/missao-corredor-rota.json',
      url: '/data/missao-corredor-rota.json' };
  });
  assert.equal(r.ok, false);
  for (const campo of ['rotaMissao.loaded', 'rotaMissao.motivo',
    'rotaMissao.approved']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  const semRota = variante((s) => { delete s.rotaMissao; });
  assert.equal(semRota.ok, false);
  assert.ok(campos(semRota).includes('rotaMissao.loaded'));
  assert.equal(avaliarConfigEfetiva(snapshotValido(), LIMPO).ok, true);
});

ok('marcos reais em fallback reprova nomeando marcos', () => {
  // O snapshot expõe marcos justamente p/ o smoke distinguir os
  // marcos reais do corredor do fallback só com marcos do circuito
  // (carregarMarcos: HTTP/schema falhos viram loaded:false + motivo
  // declarado), mas ninguém afirmava: marcos 404 media verde no
  // canônico sem Lacerda/Cairu/Mercado no minimapa/bússola, marco
  // rejeitado idem, e approved:true passava como promoção sem gate
  // (mesma régua do urbanSlice/carAsset/rotaMissao).
  const r = variante((s) => {
    s.marcos = { loaded: false, approved: true, status: null,
      motivo: 'HTTP 404 em /data/marcos.json',
      url: '/data/marcos.json', marcos: [], rejeitados: ['mercado-modelo'] };
  });
  assert.equal(r.ok, false);
  for (const campo of ['marcos.loaded', 'marcos.motivo',
    'marcos.rejeitados', 'marcos.approved']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  const semMarcos = variante((s) => { delete s.marcos; });
  assert.equal(semMarcos.ok, false);
  assert.ok(campos(semMarcos).includes('marcos.loaded'));
  assert.equal(avaliarConfigEfetiva(snapshotValido(), LIMPO).ok, true);
});

ok('rede viária em fallback reprova nomeando roadNetwork', () => {
  // O snapshot expõe roadNetwork justamente p/ o smoke distinguir as
  // rotas IA pelo grafo (caminhoMaisCurto) do fallback p/ os loops do
  // slice (carregarRoadNetwork/gerarRotasIa em roadNetwork.js:
  // loaded:false + erro e fonte 'fallback-loops-slice' declarados, e
  // o main cai p/ config.routes), mas ninguém afirmava: rede 404
  // media verde no canônico com traffic=1 rodando os loops-fixture,
  // contra o "zero fallback" de docs/BUILD_CANONICO.md (mesma régua
  // do urbanSlice/carAsset/rotaMissao/marcos).
  const r = variante((s) => {
    s.roadNetwork = { loaded: false, erro: 'HTTP 404 em /data/road-network.json',
      rotasIa: { fonte: 'fallback-loops-slice', rotas: [],
        erro: 'HTTP 404 em /data/road-network.json' },
      viagensIa: { optIn: false, fonte: 'desligada', viagens: [], erro: null } };
  });
  assert.equal(r.ok, false);
  for (const campo of ['roadNetwork.loaded', 'roadNetwork.erro',
    'roadNetwork.rotasIa.fonte', 'roadNetwork.rotasIa.erro']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  // Rede carregada mas sem caminho no grafo: rotasIa em fallback idem.
  const semCaminho = variante((s) => {
    s.roadNetwork.rotasIa = { fonte: 'fallback-loops-slice', rotas: [],
      erro: 'sem caminho no grafo para a rota main' };
  });
  assert.equal(semCaminho.ok, false);
  assert.ok(campos(semCaminho).includes('roadNetwork.rotasIa.fonte'));
  const semRede = variante((s) => { delete s.roadNetwork; });
  assert.equal(semRede.ok, false);
  assert.ok(campos(semRede).includes('roadNetwork.loaded'));
  // Coerência fingida: loaded/fonte sãos com erro de validação,
  // schema inventado e rotas vazias/sem aresta media verde — o
  // produtor (resumirRedeRuntime/gerarRotasIa) nunca emite isso.
  for (const [mutar, campo] of [
    [(s) => { s.roadNetwork.erros = ['grafo desconectado 1/99']; },
      'roadNetwork.erros'],
    [(s) => { s.roadNetwork.schema = 'inventado'; }, 'roadNetwork.schema'],
    [(s) => { s.roadNetwork.rotasIa.rotas = []; },
      'roadNetwork.rotasIa.rotas'],
    [(s) => {
      s.roadNetwork.rotasIa.rotas = [{ id: 'main', arestas: 0, length_m: 0 }];
    }, 'roadNetwork.rotasIa.rotas'],
  ]) {
    const fingida = variante(mutar);
    assert.equal(fingida.ok, false, campo);
    assert.ok(campos(fingida).includes(campo), campo);
  }
  assert.equal(avaliarConfigEfetiva(snapshotValido(), LIMPO).ok, true);
});

ok('semáforos em fallback reprova nomeando signalNodes', () => {
  // O snapshot expõe signalNodes justamente p/ o smoke distinguir o
  // dado signal-nodes revalidado do fallback p/ as fases do slice
  // (carregarSignalNodes/prepararSignalNodes em signalNodes.js:
  // loaded:false + fonte 'fallback-slice' + motivo quando HTTP/schema/
  // sha de proveniência falham), mas ninguém afirmava: signal-nodes
  // 404/velho media verde no canônico com traffic=1 e o gate pedonal
  // sem o dado, contra o "zero fallback" de docs/BUILD_CANONICO.md
  // (mesma régua do carAsset/urbanSlice/rotaMissao/marcos/roadNetwork).
  const r = variante((s) => {
    s.signalNodes = { loaded: false, fonte: 'fallback-slice',
      motivo: 'signal-nodes nao carregado: HTTP 404 em /data/signal-nodes.json',
      approved: true, erros: ['provenance.source_sha256 ausente/invalido'] };
  });
  assert.equal(r.ok, false);
  for (const campo of ['signalNodes.loaded', 'signalNodes.fonte',
    'signalNodes.erros', 'signalNodes.approved']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  const semSinais = variante((s) => { delete s.signalNodes; });
  assert.equal(semSinais.ok, false);
  assert.ok(campos(semSinais).includes('signalNodes.loaded'));
  assert.equal(avaliarConfigEfetiva(snapshotValido(), LIMPO).ok, true);
});

ok('rede de calçada não carregada/aprovada reprova nomeando pedestrianGraph', () => {
  // O snapshot expõe pedestrianGraph (resumo de carregarRedeCalcada)
  // justamente p/ distinguir a rede carregada do erro de carga, e o
  // dado é candidato (approved=false), mas ninguém afirmava:
  // sidewalk-network.json com approved:true (o validador não reprova
  // approved no topo do doc) media verde como promoção sem gate, e
  // loaded:false + error idem (mesma régua do signalNodes/marcos).
  const r = variante((s) => {
    s.pedestrianGraph = { enabled: true, modo: 'calcada', loaded: false,
      url: '/data/sidewalk-network.json', error: 'HTTP 404',
      approved: true, fonte: 'rede-calcada', motivo: null };
  });
  assert.equal(r.ok, false);
  for (const campo of ['pedestrianGraph.loaded', 'pedestrianGraph.error',
    'pedestrianGraph.approved']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  const semRede = variante((s) => { delete s.pedestrianGraph; });
  assert.equal(semRede.ok, false);
  assert.ok(campos(semRede).includes('pedestrianGraph.loaded'));
  assert.equal(avaliarConfigEfetiva(snapshotValido(), LIMPO).ok, true);
});

ok('dados da margem da água em fallback reprova nomeando water.dados', () => {
  // O snapshot expõe water.dados (foundation/shoreEdge de
  // createWaterRuntime) justamente p/ distinguir a coastline/borda
  // do cais carregadas da degradação declarada (404 vira
  // loaded:false + erro e a margem segue sem coastline/só
  // coastline, com a água enabled), mas ninguém afirmava: os dois
  // 404 media verde no canônico com water=1, contra o "zero
  // fallback" de docs/BUILD_CANONICO.md (mesma régua do
  // carAsset/urbanSlice/pedestrianGraph).
  const r = variante((s) => {
    s.water.dados = { foundation: { loaded: false, erro: 'http-404' },
      shoreEdge: { loaded: false, erro: 'http-404' }, fetchComSinal: true };
  });
  assert.equal(r.ok, false);
  for (const campo of ['water.dados.foundation.loaded',
    'water.dados.foundation.erro', 'water.dados.shoreEdge.loaded',
    'water.dados.shoreEdge.erro']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  const semDados = variante((s) => { delete s.water.dados; });
  assert.equal(semDados.ok, false);
  assert.ok(campos(semDados).includes('water.dados.foundation.loaded'));
  assert.ok(campos(semDados).includes('water.dados.shoreEdge.loaded'));
  assert.equal(avaliarConfigEfetiva(snapshotValido(), LIMPO).ok, true);
});

ok('streaming autoral inativo (carga total) reprova nomeando ruas/costa', () => {
  // configEfetiva expõe streamingAutoral.ruas/costa (stats() dos
  // objetos autorais) justamente p/ distinguir streaming por setor da
  // carga total declarada (authoredStreets.js/coastRuntime.js:
  // ativo:false + motivo quando falta posicaoInicial/setores), mas o
  // smoke só afirmava optIn: pacote sem setores media verde no
  // canônico carregando ruas+costa inteiras, contra o "streaming
  // ligado (streaming=0 é carga total)" de docs/BUILD_CANONICO.md.
  const r = variante((s) => {
    s.configEfetiva.resolvido.streamingAutoral.ruas = { ativo: false };
    s.configEfetiva.resolvido.streamingAutoral.costa = { ativo: false };
  });
  assert.equal(r.ok, false);
  for (const campo of ['resolvido.streamingAutoral.ruas.ativo',
    'resolvido.streamingAutoral.costa.ativo']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  const semStats = variante((s) => {
    delete s.configEfetiva.resolvido.streamingAutoral.ruas;
    delete s.configEfetiva.resolvido.streamingAutoral.costa;
  });
  assert.equal(semStats.ok, false);
  assert.ok(campos(semStats).includes('resolvido.streamingAutoral.ruas.ativo'));
  assert.ok(campos(semStats).includes('resolvido.streamingAutoral.costa.ativo'));
  // Ativo com erro declarado também reprova: stats() do controlador
  // de setores (sectorStreamingCore.mjs) expõe erros/errosHooks com
  // ativo:true (setor que falhou ao carregar / hook visual-colisão
  // que lançou) — sem afirmar, setor ausente media verde.
  const degradado = variante((s) => {
    s.configEfetiva.resolvido.streamingAutoral.ruas.erros =
      [{ id: 'setor-7', erro: 'HTTP 404', tentativas: 3 }];
    s.configEfetiva.resolvido.streamingAutoral.ruas.errosHooks =
      [{ id: 'setor-7', fase: 'onLoaded', erro: 'hook quebrou' }];
    s.configEfetiva.resolvido.streamingAutoral.costa.erros =
      [{ id: 'costa-2', erro: 'hash divergente', tentativas: 1 }];
    s.configEfetiva.resolvido.streamingAutoral.costa.errosHooks =
      [{ id: 'costa-2', fase: 'onLoaded', erro: 'hook quebrou' }];
  });
  assert.equal(degradado.ok, false);
  for (const campo of ['resolvido.streamingAutoral.ruas.erros',
    'resolvido.streamingAutoral.ruas.errosHooks',
    'resolvido.streamingAutoral.costa.erros',
    'resolvido.streamingAutoral.costa.errosHooks']) {
    assert.ok(campos(degradado).includes(campo), campo);
  }
  assert.equal(avaliarConfigEfetiva(snapshotValido(), LIMPO).ok, true);
});

ok('degradação de setor declarada (fog/tint) reprova nomeando os campos', () => {
  // ceuResumo/vidaResumo declaram errosFogSetor/erroFogSetor (hook de
  // fog de setor, ceu-three.mjs) e errosTintSector/erroTintSector +
  // erro (tint/criação da vida visual, main.js), mas o smoke só
  // afirmava enabled: setor sem fog direcional/tint media verde no
  // canônico, contra o "zero fallback" de docs/BUILD_CANONICO.md.
  // Motivo de indisponibilidade da água idem.
  const r = variante((s) => {
    const res = s.configEfetiva.resolvido;
    res.ceu.errosFogSetor = 3;
    res.ceu.erroFogSetor = 'fog setor boom';
    res.vida.erro = 'vida degradada';
    res.vida.errosTintSector = 2;
    res.vida.erroTintSector = 'tint boom';
    res.water.motivo = 'costa indisponivel';
  });
  assert.equal(r.ok, false);
  for (const campo of ['resolvido.ceu.errosFogSetor',
    'resolvido.ceu.erroFogSetor', 'resolvido.vida.erro',
    'resolvido.vida.errosTintSector', 'resolvido.vida.erroTintSector',
    'resolvido.water.motivo']) {
    assert.ok(campos(r).includes(campo), campo);
  }
  const semContadores = variante((s) => {
    delete s.configEfetiva.resolvido.ceu.errosFogSetor;
    delete s.configEfetiva.resolvido.vida.errosTintSector;
  });
  assert.equal(semContadores.ok, false);
  assert.ok(campos(semContadores).includes('resolvido.ceu.errosFogSetor'));
  assert.ok(campos(semContadores).includes('resolvido.vida.errosTintSector'));
  assert.equal(avaliarConfigEfetiva(snapshotValido(), LIMPO).ok, true);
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

ok('bench: violação de configuração e erro de console reprovam o veredito', () => {
  // O bench coletava consoleErrors e violacoesConfig, mas o veredito
  // só recebia o filtro de fallback: exceção durante a cena, céu/IBL
  // degradado, asset omitido e até approved=true saíam no relatório
  // com exit 0, contra o "reprova configuração" do cabeçalho do bench
  // (o smoke já reprova console via decidirExitCode).
  assert.deepEqual(falhasDeclaradasBench([], [], []), []);
  const falhas = falhasDeclaradasBench([
    { campo: 'resolvido.ceu.ibl.ativo', motivo: 'IBL inativo' },
    { campo: 'omittedAssets', motivo: 'asset omitido do pacote' },
    { campo: 'configEfetiva.approved', motivo: 'smoke nunca aprova candidata' },
    { campo: 'carAsset.fallback', motivo: 'fallback do asset do carro' },
  ], ['Uncaught TypeError: boom'], ['carAsset.fallback']);
  // Fallback já contado no orçamento não duplica; o resto reprova nomeado.
  assert.equal(falhas.length, 4, JSON.stringify(falhas));
  assert.ok(falhas.some((f) => f.includes('resolvido.ceu.ibl.ativo')));
  assert.ok(falhas.some((f) => f.includes('omittedAssets')));
  assert.ok(falhas.some((f) => f.includes('configEfetiva.approved')));
  assert.ok(falhas.some((f) => f.includes('console') && f.includes('boom')));
  assert.ok(!falhas.some((f) => f.includes('carAsset.fallback')));
  // Configuração não avaliada também não é verde silencioso, e o eco
  // de console tem teto (conta o resto, não despeja a lista inteira).
  assert.ok(falhasDeclaradasBench(null, [], [])
    .some((f) => f.includes('não avaliada')));
  const muitos = falhasDeclaradasBench([],
    Array.from({ length: 25 }, (_, i) => `erro-${i}`), []);
  assert.ok(muitos[0].includes('(+5 outros)'), muitos[0]);
  assert.ok(!muitos[0].includes('erro-24'), muitos[0]);
  // Guarda de fiação: o bench liga a régua no veredito e o approved da
  // medição vem do snapshot, não do false fixo do relatório do bench.
  const bench = readFileSync(new URL('./bench-canonico.mjs', import.meta.url), 'utf8');
  assert.ok(bench.includes(
    'falhasDeclaradasBench(relatorio.violacoesConfig, relatorio.consoleErrors, fallbacks)'));
  assert.ok(bench.includes('approved: relatorio.configEfetiva?.approved ?? null'));
  assert.ok(!bench.includes('approved: relatorio.approved,'));
  // A coleta de console do bench é a mesma régua do smoke: só
  // exceptionThrown deixava console.error de degradação/recurso 404
  // (Log.entryAdded nível error) fora do veredito, verde no bench
  // com o console vermelho que o smoke reprova.
  for (const arquivo of ['./smoke-canonico.mjs', './bench-canonico.mjs']) {
    const fonte = readFileSync(new URL(arquivo, import.meta.url), 'utf8');
    assert.ok(fonte.includes("message.method === 'Log.entryAdded'")
      && fonte.includes("entry?.level === 'error'")
      && fonte.includes("send('Log.enable')"),
    `${arquivo} coleta erro de Log do console, mesma régua nos dois orquestradores`);
  }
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
  assert.equal(rel.dados.sourceSha256, 'a'.repeat(64));
  assert.equal(rel.boot.etapasMs.cidade, 3000);
  assert.deepEqual(rel.perfilLimpo.chavesAposBoot, []);
  const infra = montarRelatorio({ infraErro: 'pacote de runtime ausente' });
  assert.equal(infra.exitCode, 2);
  assert.equal(infra.ok, false);
});

ok('URL bruta duplicada/autostart!=1 reprova mesmo com buildCanonico v0', () => {
  for (const urlSearch of [
    `?${QUERY_CANONICA_V0_AUTOMACAO}&ruas=0`,
    // Duplicada no lugar de ausente mantém a contagem e cada entrada
    // bate: sem conjunto exato, passava como canônica sem costa.
    `?${QUERY_CANONICA_V0_AUTOMACAO.replace('costa=1', 'ruas=1')}`,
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

ok('args do bench: typo/duplicada/modos exclusivos reprovam nomeados', () => {
  // O bench era o irmão sem a régua: --negativ=sem-ruas rodava o bench
  // positivo em registro, --porta duplicada valia a primeira e
  // --registro --aceite virava aceite em silêncio (sonda 18/12).
  assert.deepEqual(validarArgsBenchCanonico([]), []);
  assert.deepEqual(validarArgsBenchCanonico(
    ['--aceite', '--attach', '--janela-s', '30', '--warmup-s=5', '--boot-n', '3',
      '--variantes', '--negativo=sem-ruas', '--saida', 'bench.json']), []);
  // Fronteira do teto segue válida (medição longa legítima).
  assert.deepEqual(validarArgsBenchCanonico(
    ['--janela-s', '3600', '--warmup-s', '3600', '--boot-n', '1000']), []);
  for (const [args, trecho] of [
    [['--negativ=sem-ruas'], 'flag desconhecida: --negativ'],
    [['--porta', '5298', '--porta=5299'], 'flag duplicada: --porta'],
    [['--registro', '--aceite', '--attach'], '--registro e --aceite são modos exclusivos'],
    [['--attach=false'], 'flag booleana não aceita valor'],
    [['--negativo'], '--negativo exige um valor'],
    [['--negativo=sem-traffic'], 'variante negativa desconhecida: sem-traffic'],
    [['--janela-s', '0'], '--janela-s inválido: 0'],
    [['--warmup-s=-1'], '--warmup-s inválido: -1'],
    [['--boot-n', '1.5'], '--boot-n inválido: 1.5'],
    // Sem teto, bench pendurava medindo para sempre (sonda 18/12).
    [['--janela-s', '1e308'], '--janela-s inválido: 1e308'],
    [['--warmup-s=3601'], '--warmup-s inválido: 3601'],
    [['--boot-n', '1000000000'], '--boot-n inválido: 1000000000'],
    [['--porta', '5298', '--cdp', '05298'], 'mesma porta'],
    [['solto'], 'argumento inesperado: solto'],
  ]) {
    const erros = validarArgsBenchCanonico(args);
    assert.ok(erros.some((e) => e.includes(trecho)), `${args}: ${erros}`);
  }
  // Guarda de fiação: o bench valida no pré-voo, antes de spawnar.
  const bench = readFileSync(new URL('./bench-canonico.mjs', import.meta.url), 'utf8');
  assert.ok(bench.includes('validarArgsBenchCanonico(args)'));
});

ok('attach: só a URL canônica exata em loopback é selecionada', () => {
  // A busca por substring casava ruas=10&costa=10 (contém ruas=1) e
  // fragmento externo antes da canônica: gates na aba errada.
  const pagina = (url) => ({ type: 'page', url, webSocketDebuggerUrl: 'ws://x' });
  const canonica = pagina(urlCanonicaAutomacao(5173));
  const lab = pagina('http://127.0.0.1:5173/?ruas=10&costa=10&water=0');
  const fragmento = pagina('https://exemplo.test/pagina#ruas=1&costa=1');
  assert.equal(selecionarPaginaAttach([lab, fragmento, canonica]), canonica);
  assert.equal(selecionarPaginaAttach([lab, fragmento]), null);
  // Extra, humana sem autostart, duplicado e host não-loopback: fora.
  for (const url of [
    `${urlCanonicaAutomacao(5173)}&viagem=1`,
    urlCanonicaAutomacao(5173).replace('&autostart=1', ''),
    `${urlCanonicaAutomacao(5173)}&ruas=0`,
    // Duplicada substituindo ausente: mesma contagem, sem costa.
    urlCanonicaAutomacao(5173).replace('costa=1', 'ruas=1'),
    urlCanonicaAutomacao(5173).replace('127.0.0.1', '192.168.0.10'),
    urlCanonicaAutomacao(5173).replace('/?', '/lab?'),
  ]) {
    assert.equal(selecionarPaginaAttach([pagina(url)]), null, url);
  }
  // localhost e ordem livre dos parâmetros seguem a mesma canônica.
  const invertida = pagina(
    `http://localhost:5173/?${QUERY_CANONICA_V0_AUTOMACAO.split('&').reverse().join('&')}`);
  assert.equal(selecionarPaginaAttach([lab, invertida]), invertida);
  // TARGET_URL é escape explícito do operador (prefixo); sem
  // webSocketDebuggerUrl ou lista malformada, nada é selecionável.
  assert.equal(selecionarPaginaAttach([lab, canonica], 'http://127.0.0.1:5173/?ruas=10'), lab);
  assert.equal(selecionarPaginaAttach([{ type: 'page', url: urlCanonicaAutomacao(5173) }]), null);
  assert.equal(selecionarPaginaAttach(null), null);
  // Guarda de fiação: smoke e bench usam a régua única, sem substring.
  for (const arquivo of ['./smoke-canonico.mjs', './bench-canonico.mjs']) {
    const fonte = readFileSync(new URL(arquivo, import.meta.url), 'utf8');
    assert.ok(fonte.includes('selecionarPaginaAttach(pages, targetUrl)'), arquivo);
    assert.ok(!fonte.includes("i.url.includes('ruas=1')"), arquivo);
  }
});

await okAsync('HTTP com prazo: servidor pendurado vira timeout nomeado, não espera infinita', async () => {
  // Fetch cru só conferia o prazo entre tentativas: servidor que
  // aceita e nunca responde (Vite travado real; endpoint CDP do
  // --attach idem) pendurava smoke e bench para sempre.
  let tentativasInstavel = 0;
  const servidor = createServer((req, res) => {
    if (req.url === '/pendura') return; // aceita e silencia
    if (req.url === '/corpo-pendura') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('[{"type":"page"'); // cabeçalho ok, corpo trava
      return;
    }
    if (req.url === '/instavel') {
      tentativasInstavel++;
      if (tentativasInstavel === 1) { res.writeHead(500); res.end(); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  try {
    let t0 = Date.now();
    await assert.rejects(buscarJsonComPrazo(`${base}/pendura`, 300), /sem resposta em 300 ms/);
    assert.ok(Date.now() - t0 < 2000, 'attach pendurado estourou o prazo');
    t0 = Date.now();
    await assert.rejects(buscarJsonComPrazo(`${base}/corpo-pendura`, 300), /sem resposta em 300 ms/);
    assert.ok(Date.now() - t0 < 2000, 'corpo travado estourou o prazo');
    t0 = Date.now();
    await assert.rejects(
      esperarHttpCanonico(`${base}/pendura`, 700, 'Vite'),
      /timeout esperando Vite/);
    assert.ok(Date.now() - t0 < 2500, 'espera do Vite pendurado estourou o prazo');
    // Caminho são inalterado: 500 transitório tenta de novo e o JSON
    // válido volta exato; prazo inválido reprova nomeado sem fetch.
    assert.deepEqual(
      await esperarHttpCanonico(`${base}/instavel`, 5000, 'CDP do Chrome', { json: true }),
      { ok: true });
    await assert.rejects(buscarJsonComPrazo(`${base}/instavel`, 0), /prazo HTTP inválido/);
  } finally {
    servidor.closeAllConnections?.();
    servidor.close();
  }
  // Guarda de fiação: smoke e bench usam a régua única com prazo,
  // sem fetch cru no attach/espera.
  for (const arquivo of ['./smoke-canonico.mjs', './bench-canonico.mjs']) {
    const fonte = readFileSync(new URL(arquivo, import.meta.url), 'utf8');
    assert.ok(fonte.includes('buscarJsonComPrazo(endpoint, 10_000)'), arquivo);
    assert.ok(fonte.includes('esperarHttpCanonico(url, ms, rotulo, opcoes)'), arquivo);
    assert.ok(!fonte.includes('await fetch('), arquivo);
  }
});

await okAsync('CDP com prazo: página pendurada/close vira rejeição nomeada, não espera infinita', async () => {
  // O send cru dos orquestradores não tinha timer nem handler de
  // close: página travada ou Chrome fechado no meio do gate deixava
  // o comando pendente para sempre (sonda 18/12). Régua única no
  // núcleo, mesma classe do HTTP com prazo.
  class WsFalso {
    static instancias = [];
    constructor(url) {
      this.url = url;
      this.ouvintes = {};
      this.enviados = [];
      this.fechou = false;
      this.responder = null;
      WsFalso.instancias.push(this);
    }
    addEventListener(tipo, fn) { (this.ouvintes[tipo] ??= []).push(fn); }
    emitir(tipo, evento = {}) { for (const fn of this.ouvintes[tipo] ?? []) fn(evento); }
    send(texto) {
      const msg = JSON.parse(texto);
      this.enviados.push(msg);
      this.responder?.(msg, this);
    }
    close() { this.fechou = true; this.emitir('close'); }
    responderMsg(msg) { this.emitir('message', { data: JSON.stringify(msg) }); }
  }
  const WebSocketReal = globalThis.WebSocket;
  globalThis.WebSocket = WsFalso;
  try {
    const conectar = async (opcoes = {}) => {
      const promessa = conectarCdpCanonico('ws://127.0.0.1:9391/devtools/page/x',
        { prazoMs: 50, ...opcoes });
      const ws = WsFalso.instancias.at(-1);
      ws.emitir('open');
      return { sessao: await promessa, ws };
    };
    // Caminho são inalterado: evento vai p/ aoMensagem, evaluate
    // devolve o valor e erro CDP rejeita com o erro declarado.
    const eventos = [];
    const { sessao, ws } = await conectar({
      aoMensagem: (m) => eventos.push(m.method),
    });
    ws.responder = (msg, w) => {
      if (msg.method === 'Runtime.evaluate') {
        w.responderMsg({ id: msg.id, result: { result: { value: 42 } } });
      } else if (msg.method === 'Quebra') {
        w.responderMsg({ id: msg.id, error: { code: -1, message: 'boom' } });
      }
    };
    ws.responderMsg({ method: 'Runtime.exceptionThrown', params: {} });
    assert.deepEqual(eventos, ['Runtime.exceptionThrown']);
    assert.equal(await sessao.evaluate('1+1'), 42);
    await assert.rejects(sessao.send('Quebra'), /boom/);
    // Página pendurada: rejeita no prazo nomeando o método; resposta
    // atrasada depois do prazo é ignorada e a sessão segue utilizável.
    ws.responder = null;
    let t0 = Date.now();
    await assert.rejects(sessao.send('Runtime.evaluate'),
      /CDP Runtime\.evaluate sem resposta em 50 ms/);
    assert.ok(Date.now() - t0 < 2000, 'send pendurado estourou o prazo');
    ws.responderMsg({ id: ws.enviados.at(-1).id, result: { result: { value: 1 } } });
    ws.responder = (msg, w) => w.responderMsg(
      { id: msg.id, result: { result: { value: 7 } } });
    assert.equal(await sessao.evaluate('x'), 7);
    // Chrome fecha com comando pendente: rejeita nomeado e send
    // seguinte nem tenta (não pendura de novo).
    ws.responder = null;
    const pendente = sessao.send('Page.navigate');
    ws.close();
    await assert.rejects(pendente, /WebSocket CDP fechado com comando pendente/);
    await assert.rejects(sessao.send('Page.navigate'),
      /não enviado: WebSocket fechado/);
    // Mensagem não-JSON encerra a sessão rejeitando o pendente.
    const segunda = await conectar();
    const pendente2 = segunda.sessao.send('Runtime.evaluate');
    segunda.ws.emitir('message', { data: 'não-json' });
    await assert.rejects(pendente2, /mensagem CDP ilegível/);
    // Abrir pendurado também tem prazo e fecha o socket.
    t0 = Date.now();
    const abertura = conectarCdpCanonico('ws://127.0.0.1:9391/devtools/page/y',
      { prazoMs: 50 });
    const wsAberto = WsFalso.instancias.at(-1);
    await assert.rejects(abertura, /sem abrir WebSocket CDP em 50 ms/);
    assert.ok(Date.now() - t0 < 2000, 'abertura pendurada estourou o prazo');
    assert.equal(wsAberto.fechou, true);
    // Prazo/URL inválidos reprovam nomeados sem conectar.
    await assert.rejects(conectarCdpCanonico('ws://x', { prazoMs: 0 }),
      /prazo CDP inválido/);
    await assert.rejects(conectarCdpCanonico('', { prazoMs: 50 }),
      /WebSocket CDP sem URL/);
  } finally {
    globalThis.WebSocket = WebSocketReal;
  }
  // Guarda de fiação: smoke e bench usam a régua única, sem cliente
  // CDP cru duplicado sem prazo.
  for (const arquivo of ['./smoke-canonico.mjs', './bench-canonico.mjs']) {
    const fonte = readFileSync(new URL(arquivo, import.meta.url), 'utf8');
    assert.ok(fonte.includes('conectarCdpCanonico(webSocketUrl'), arquivo);
    assert.ok(!fonte.includes('new WebSocket('), arquivo);
  }
});

console.log(`test-smoke-canonico: ${n} testes verdes`);
