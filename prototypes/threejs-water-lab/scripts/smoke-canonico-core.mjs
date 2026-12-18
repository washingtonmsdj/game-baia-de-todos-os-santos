// Smoke canônico fail-closed — núcleo puro (onda 2, tarefa 6).
//
// Decide "passou/reprovou" a partir de um snapshot puro, sem I/O nem CDP:
// constantes da URL canônica v0 (docs/BUILD_CANONICO.md), avaliação
// fail-closed de snapshot().configEfetiva, variantes do teste negativo,
// montagem do relatório JSON arquivável e decisão de exit code.
// O orquestrador (smoke-canonico.mjs) é só transporte: spawn, CDP, gates.
//
// Regra geral: campo ausente/undefined é violação nomeada, nunca omissão
// silenciosa. Fallback declarado reprova: fallback é para laboratório,
// não para o build canônico. Nada aqui aprova candidata (approved=false).

export const PARAMETROS_CANONICO_V0 = Object.freeze({
  ruas: '1', costa: '1', water: '1', traffic: '1', vehicle: '1',
  npc: 'calcada', audio: '1', camera: 'tp', clima: 'dia',
  vida: '1', instancing: '1',
});

// Única diferença permitida entre sessão humana e automação: autostart=1
// (pula a tela inicial; não muda mundo, física nem sistemas). As duas
// queries derivam do mesmo mapa — nenhuma cópia manual da URL canônica
// fora daqui (o validador do gate humano importa daqui).
export const QUERY_CANONICA_V0_HUMANA =
  Object.entries(PARAMETROS_CANONICO_V0).map(([k, v]) => `${k}=${v}`).join('&');
export const QUERY_CANONICA_V0_AUTOMACAO = `${QUERY_CANONICA_V0_HUMANA}&autostart=1`;

export function urlCanonicaAutomacao(porta) {
  return `http://127.0.0.1:${porta}/?${QUERY_CANONICA_V0_AUTOMACAO}`;
}

export function urlCanonicaHumana(porta = 5173) {
  return `http://127.0.0.1:${porta}/?${QUERY_CANONICA_V0_HUMANA}`;
}

// Chaves persistidas que um perfil limpo não pode ter antes nem depois
// do boot (autostart é somente-leitura: o boot não pode criar nenhuma).
// src/main.js bay-camera-v1; src/pauseMenu.js SETTINGS_KEY;
// src/saveMissao.js SAVE_MISSAO_KEY; src/objetivoTutorial.js
// RECORDE_KEY/RESUMO_KEY (v2) — a v1 do recorde fica na lista: perfil
// limpo não pode ter nenhuma das duas gerações.
export const CHAVES_PERFIL_LIMPO = Object.freeze([
  'bay-camera-v1',
  'boas-settings-v1',
  'boas-missao-save-v1',
  'boas-missao-corredor-recorde-v1',
  'boas-missao-corredor-recorde-v2',
  'boas-missao-ultimo-resumo-v2',
]);

// Variantes do teste negativo vivo (--negativo=<variante>): adulteram a
// URL só nesse modo e o sucesso é o smoke reprovar nomeando o campo.
// fallback-npc mantém a URL canônica e falha o fetch da rede de calçada
// via CDP (carregarRedeCalcada, src/simulation/sidewalkSource.js).
export const VARIANTES_NEGATIVO = Object.freeze({
  'sem-traffic': { remover: 'traffic', camposEsperados: ['configEfetiva.buildCanonico', 'resolvido.traffic.optIn'] },
  'sem-ruas': { remover: 'ruas', camposEsperados: ['configEfetiva.buildCanonico', 'resolvido.ruas.optIn'] },
  extra: { acrescentar: 'viagem=1', camposEsperados: ['configEfetiva.buildCanonico'] },
  'fallback-npc': { falharFetch: 'sidewalk-network.json', camposEsperados: ['resolvido.npc.fontePedonal'] },
});

export function urlNegativo(variante, porta) {
  // hasOwn: 'constructor'/'__proto__' herdados do protótipo não são
  // variante — sem isto devolviam a URL canônica intacta (negativo
  // que não adultera nada) em vez de reprovar nomeando.
  const def = Object.hasOwn(VARIANTES_NEGATIVO, variante)
    ? VARIANTES_NEGATIVO[variante] : null;
  if (!def) throw new Error(`variante negativa desconhecida: ${variante} (válidas: ${Object.keys(VARIANTES_NEGATIVO).join(', ')})`);
  let query = QUERY_CANONICA_V0_AUTOMACAO;
  if (def.remover) {
    query = query.split('&').filter((par) => !par.startsWith(`${def.remover}=`)).join('&');
  }
  if (def.acrescentar) query = `${query}&${def.acrescentar}`;
  return `http://127.0.0.1:${porta}/?${query}`;
}

// Validação dos argumentos do orquestrador (smoke-canonico.mjs), pura
// p/ ser testável sem CDP: flag desconhecida, duplicada, sem valor ou
// com valor inválido é erro de uso nomeado — nunca ignorada em
// silêncio. Sem isto, `--negativo` sem valor (ou typo de flag) rodava
// o smoke POSITIVO e um verde dele fingia o teste negativo.
const FLAGS_COM_VALOR = new Set(['--porta', '--cdp', '--saida', '--negativo']);
const FLAGS_BOOLEANAS = new Set(['--sem-gpu', '--sem-sandbox', '--exigir-gate-d', '--attach', '--ajuda', '-h']);
export function validarArgsSmokeCanonico(args) {
  if (!Array.isArray(args)) return ['argumentos não são uma lista'];
  const erros = [];
  const vistas = new Set();
  const valores = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (typeof arg !== 'string' || !arg.startsWith('-')) {
      erros.push(`argumento inesperado: ${String(arg)}`);
      continue;
    }
    const igual = arg.indexOf('=');
    const nome = igual >= 0 ? arg.slice(0, igual) : arg;
    if (vistas.has(nome)) { erros.push(`flag duplicada: ${nome}`); continue; }
    vistas.add(nome);
    if (FLAGS_BOOLEANAS.has(nome)) {
      if (igual >= 0) erros.push(`flag booleana não aceita valor: ${arg}`);
      continue;
    }
    if (!FLAGS_COM_VALOR.has(nome)) {
      erros.push(`flag desconhecida: ${nome}`);
      continue;
    }
    let valor = igual >= 0 ? arg.slice(igual + 1) : args[i + 1];
    if (igual < 0) {
      if (valor === undefined || valor.startsWith('--')) {
        erros.push(`${nome} exige um valor`);
        continue;
      }
      i++;
    } else if (valor === '') {
      erros.push(`${nome} exige um valor`);
      continue;
    }
    valores[nome] = valor;
  }
  for (const nome of ['--porta', '--cdp']) {
    if (valores[nome] === undefined) continue;
    const n = Number(valores[nome]);
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      erros.push(`${nome} inválida: ${valores[nome]} (inteiro 1–65535)`);
    }
  }
  if (valores['--porta'] !== undefined && valores['--porta'] === valores['--cdp']) {
    erros.push('--porta e --cdp não podem ser a mesma porta');
  }
  if (valores['--negativo'] !== undefined
    && !Object.hasOwn(VARIANTES_NEGATIVO, valores['--negativo'])) {
    erros.push(`variante negativa desconhecida: ${valores['--negativo']} (válidas: ${Object.keys(VARIANTES_NEGATIVO).join(', ')})`);
  }
  return erros;
}

const mostrar = (v) => (v === undefined ? '<ausente>' : v);

// avaliarConfigEfetiva(snapshot, opcoes) -> { ok, violacoes, buildCanonico,
// approved, terrainReview }. Todas as violações de uma vez (não para na
// primeira). opcoes: { perfilLimpo=true, chavesAntesDoBoot=null,
// chavesAposBoot=undefined } — chavesAntesDoBoot é a lista de chaves do
// localStorage lida antes dos scripts da página rodarem; em perfil
// limpo, não medir também reprova. chavesAposBoot é a mesma lista lida
// junto do snapshot final: undefined = etapa inicial (ainda não é hora
// de medir, nada se afirma), null = tentou medir e falhou (reprova),
// lista = cada chave de CHAVES_PERFIL_LIMPO tem de seguir ausente
// (campo perfilLimpo.posBoot.<chave>) — sem isso, contaminação criada
// pelo próprio boot em autostart voltaria invisível.
// No modo attach (perfilLimpo=false) as chaves são só registro.
export function avaliarConfigEfetiva(snapshot, opcoes = {}) {
  const perfilLimpo = opcoes.perfilLimpo !== false;
  const violacoes = [];
  const afirmar = (campo, condicao, esperado, obtido, motivo) => {
    if (!condicao) violacoes.push({ campo, esperado, obtido: mostrar(obtido), motivo });
  };
  const igual = (campo, obtido, esperado, motivo) =>
    afirmar(campo, obtido === esperado, esperado, obtido, motivo);
  const verdadeiro = (campo, obtido, motivo) => igual(campo, obtido, true, motivo);
  const falso = (campo, obtido, motivo) => igual(campo, obtido, false, motivo);
  const vazio = (campo, obtido, motivo) =>
    afirmar(campo, obtido === null || obtido === undefined || obtido === false || obtido === '',
      'null/ausente', obtido, motivo);

  const cfg = snapshot?.configEfetiva;
  if (!cfg || typeof cfg !== 'object') {
    violacoes.push({
      campo: 'configEfetiva', esperado: 'objeto presente no snapshot',
      obtido: mostrar(cfg),
      motivo: 'snapshot sem configEfetiva (código anterior à onda 1?): não inferir configuração de resumos soltos',
    });
    return { ok: false, violacoes, buildCanonico: null, approved: null, terrainReview: null };
  }
  const r = cfg.resolvido ?? {};

  igual('configEfetiva.buildCanonico', cfg.buildCanonico, 'v0',
    'URL não bate exata com a canônica v0 (parâmetro ausente, divergente ou extra além de autostart)');
  // A URL bruta também é conferida aqui, sem confiar só no main.js:
  // parâmetro duplicado (ruas=1&ruas=0) colapsa em cfg.parametros e o
  // get() lê o primeiro valor, então buildCanonico='v0' sozinho não
  // prova URL exata; autostart com valor != 1 idem.
  const entradasUrl = typeof cfg.urlSearch === 'string'
    ? [...new URLSearchParams(cfg.urlSearch).entries()] : null;
  const esperadoUrl = { ...PARAMETROS_CANONICO_V0, autostart: '1' };
  afirmar('configEfetiva.urlSearch',
    entradasUrl !== null
      && entradasUrl.length === Object.keys(esperadoUrl).length
      && entradasUrl.every(([k, v]) => esperadoUrl[k] === v),
    `exatamente ${QUERY_CANONICA_V0_AUTOMACAO} (ordem livre, sem duplicar)`,
    cfg.urlSearch,
    'URL bruta diverge da canônica de automação (duplicado, extra, ausente ou autostart != 1)');
  igual('configEfetiva.approved', cfg.approved, false,
    'smoke nunca aprova candidata: approved tem de seguir false');

  // Ruas autorais: rede carregada, sem fallback para corredor/slice.
  verdadeiro('resolvido.ruas.optIn', r.ruas?.optIn, 'ruas=1 ausente da URL');
  verdadeiro('resolvido.ruas.rede', r.ruas?.rede, 'rede de ruas desligada (rede=0 é fallback de laboratório)');
  verdadeiro('resolvido.ruas.loaded', r.ruas?.loaded, 'rede autoral não carregou');
  igual('resolvido.ruas.fonte', r.ruas?.fonte, 'rede', 'ruas caíram para fallback (corredor/slice)');
  falso('resolvido.ruas.fallback', r.ruas?.fallback, 'fallback de ruas declarado reprova no canônico');
  vazio('resolvido.ruas.erro', r.ruas?.erro, 'erro de carga das ruas declarado no snapshot');
  igual('resolvido.ruas.approved', r.ruas?.approved, false, 'ruas rev. 10 seguem candidatas');

  // Costa autoral carregada.
  verdadeiro('resolvido.costa.optIn', r.costa?.optIn, 'costa=1 ausente da URL');
  verdadeiro('resolvido.costa.loaded', r.costa?.loaded, 'costa autoral não carregou');
  vazio('resolvido.costa.erro', r.costa?.erro, 'erro de carga da costa declarado no snapshot');
  igual('resolvido.costa.approved', r.costa?.approved, false, 'costa segue candidata');

  // Água ligada com nível finito (contrato de nível é do gate E).
  verdadeiro('resolvido.water.optIn', r.water?.optIn, 'water=1 ausente da URL');
  verdadeiro('resolvido.water.enabled', r.water?.enabled, 'água não instanciou');
  afirmar('water.level', Number.isFinite(snapshot.water?.level),
    'número finito', snapshot.water?.level, 'nível da água ausente/não finito');

  // Tráfego ligado; terrainReview é registrado, não reprova (o slice segue
  // em terrain_review e traffic=1 é opt-in de prova, não aprovação).
  verdadeiro('resolvido.traffic.optIn', r.traffic?.optIn, 'traffic=1 ausente da URL');
  verdadeiro('resolvido.traffic.enabled', r.traffic?.enabled, 'tráfego não ligou');
  afirmar('resolvido.traffic.terrainReview', typeof r.traffic?.terrainReview === 'boolean',
    'boolean registrado', r.traffic?.terrainReview,
    'terrainReview precisa estar declarado no snapshot, mesmo sem reprovar');

  verdadeiro('resolvido.vehicle.optIn', r.vehicle?.optIn, 'vehicle=1 ausente da URL');
  verdadeiro('resolvido.vehicle.enabled', r.vehicle?.enabled, 'veículo experimental não instanciou');

  // NPC na rede de calçada; fallback para slice-urbano reprova (risco
  // assumido da v0 — ver D-6.1 da especificação).
  igual('resolvido.npc.modo', r.npc?.modo, 'calcada', 'npc=calcada ausente/divergente na URL');
  verdadeiro('resolvido.npc.calcada', r.npc?.calcada, 'NPC de calçada não ligou');
  igual('resolvido.npc.fontePedonal', r.npc?.fontePedonal, 'rede-calcada',
    'fonte pedonal caiu para fallback (slice-urbano)');
  vazio('resolvido.npc.motivo', r.npc?.motivo, 'motivo de fallback pedonal declarado no snapshot');

  igual('resolvido.camera.parametro', r.camera?.parametro, 'tp', 'camera=tp ausente/divergente na URL');
  igual('resolvido.camera.inicial', r.camera?.inicial, 'terceira-pessoa',
    'câmera inicial não é terceira pessoa (vocabulário de cameraModos.js)');

  igual('resolvido.clima.parametro', r.clima?.parametro, 'dia', 'clima=dia ausente/divergente na URL');
  igual('resolvido.clima.efetivo', r.clima?.efetivo, 'dia', 'clima efetivo divergiu do declarado');

  // Céu (C10): liga por padrão (ceu!=0) e mudou o visual/custo da URL
  // canônica sem mudar a URL — v0.1 candidato em docs/BUILD_CANONICO.md.
  // O smoke afirma o estado efetivo: céu degradado p/ legado ou IBL
  // inativo (tier médio desliga PMREM) reprova nomeando o campo, em vez
  // de medir um céu diferente do declarado em silêncio.
  verdadeiro('resolvido.ceu.optIn', r.ceu?.optIn, 'céu desligado por padrão mudou (ceu=0 é A/B, fora do canônico)');
  verdadeiro('resolvido.ceu.enabled', r.ceu?.enabled, 'céu Preetham não instanciou (degradou p/ legado)');
  vazio('resolvido.ceu.erro', r.ceu?.erro, 'erro de criação do céu declarado no snapshot');
  verdadeiro('resolvido.ceu.ibl.ativo', r.ceu?.ibl?.ativo, 'IBL/PMREM inativo na sessão canônica (tier/erro mudou o custo declarado)');
  vazio('resolvido.ceu.ibl.erro', r.ceu?.ibl?.erro, 'erro de IBL declarado no snapshot');
  falso('resolvido.ceu.cicloOptIn', r.ceu?.cicloOptIn, 'ciclo=1 está fora do canônico (opt-in até decisão de duração/início)');
  // Defaults que mudaram o canônico sem mudar a URL (mesma classe do
  // C10): se um padrão inverter, o smoke reprova nomeando em vez de
  // medir outro build em silêncio.
  verdadeiro('resolvido.ceu.nuvens.ativa', r.ceu?.nuvens?.ativa,
    'nuvens fbm inativas na sessão canônica (nuvens=0/degradação mudou o visual declarado)');
  vazio('resolvido.ceu.nuvens.erro', r.ceu?.nuvens?.erro, 'erro de nuvens declarado no snapshot');
  igual('resolvido.ceu.toneMapping', r.ceu?.toneMapping, 'aces',
    'tonemap divergiu do padrão declarado (agx/neutro é A/B, fora do canônico)');
  falso('resolvido.ceu.spike.ativo', r.ceu?.spike?.ativo,
    'spike de céu ativo na sessão canônica (ceuSpike é opt-in de medição)');
  falso('resolvido.ceu.sombra.optIn', r.ceu?.sombra?.optIn,
    'sombra do sol ligada na sessão canônica (sombra=1 é opt-in até medição no PC)');
  falso('resolvido.water.raios.optIn', r.water?.raios?.optIn,
    'god rays/lente molhada ligados na sessão canônica (raios=1 é candidato opt-in)');
  verdadeiro('resolvido.streamingAutoral.optIn', r.streamingAutoral?.optIn,
    'streaming autoral desligado na sessão canônica (streaming=0 é carga total de laboratório)');
  igual('resolvido.camera.avatar.tipo', r.camera?.avatar?.tipo, 'articulado',
    'avatar divergiu do padrão declarado (avatar=capsula é A/B, fora do canônico)');
  vazio('resolvido.camera.avatar.erro', r.camera?.avatar?.erro,
    'erro de avatar declarado no snapshot');

  verdadeiro('resolvido.vida.optIn', r.vida?.optIn, 'vida=1 ausente da URL');
  verdadeiro('resolvido.vida.enabled', r.vida?.enabled, 'vida visual não instanciou');
  // Props da rede autoral (#9): com ruas=1, fallback p/ rotas do
  // corredor (props sem calçada confirmada) reprova nomeando a fonte.
  afirmar('visualLife.propsSource',
    typeof snapshot.visualLife?.propsSource === 'string'
      && /^(rede-autoral|corredor-autoral)/.test(snapshot.visualLife.propsSource),
    'rede-autoral*/corredor-autoral*', snapshot.visualLife?.propsSource,
    'props caíram para rotas-corredor com ruas=1: regressão de dado invisível ao gate');
  verdadeiro('resolvido.instancing.optIn', r.instancing?.optIn, 'instancing=1 ausente da URL');

  // Áudio (#11): audibilidade é playtest humano (gesto/autoplay —
  // D-6.3), mas erro declarado reprova: audio=1 mudo por erro não
  // pode ficar verde. 'aguardando-gesto' segue aceito (sem gesto na
  // automação). Água idem: enabled e estado fora de unavailable/erro.
  verdadeiro('resolvido.audio.optIn', r.audio?.optIn, 'audio=1 ausente da URL');
  afirmar('resolvido.audio.enabled', typeof r.audio?.enabled === 'boolean',
    'boolean registrado', r.audio?.enabled, 'estado do climaAudio precisa estar declarado');
  afirmar('resolvido.audio.estado',
    typeof r.audio?.estado === 'string' && r.audio.estado !== 'erro',
    'estado declarado != erro', r.audio?.estado,
    'áudio da chuva em erro declarado com audio=1 no canônico');
  vazio('resolvido.audio.erro', r.audio?.erro, 'erro de áudio declarado no snapshot');
  verdadeiro('water.audio.enabled', snapshot.water?.audio?.enabled,
    'áudio da água não habilitado com audio=1&water=1');
  afirmar('water.audio.state',
    typeof snapshot.water?.audio?.state === 'string'
      && !['unavailable', 'erro', 'disabled'].includes(snapshot.water.audio.state),
    'estado declarado fora de unavailable/erro/disabled',
    snapshot.water?.audio?.state,
    'áudio da água indisponível/em erro com audio=1 no canônico');
  vazio('water.audio.erro', snapshot.water?.audio?.erro,
    'erro do áudio da água declarado no snapshot');

  // Inertes com ruas=1: afirmar a inércia impede fingir cobertura.
  falso('resolvido.curbs.efetivo', r.curbs?.efetivo,
    'curbs efetivo fora do desenho da v0 (inertes com ruas autorais; se entrar, é v1)');
  falso('resolvido.crossings.efetivo', r.crossings?.efetivo,
    'crossings efetivo fora do desenho da v0 (inertes com ruas autorais; se entrar, é v1)');
  falso('resolvido.viagem.optIn', r.viagem?.optIn, 'viagem=1 está fora da v0');

  verdadeiro('resolvido.autostart', r.autostart,
    'sessão de automação sem autostart=1 (menu/save entram na medição)');
  afirmar('saveMissao.restaurado', snapshot.saveMissao?.restaurado !== true,
    'não restaurado', snapshot.saveMissao?.restaurado,
    'save de missão restaurado contamina a sessão canônica');
  if (perfilLimpo) {
    afirmar('saveMissao.presente', snapshot.saveMissao?.presente === false,
      false, snapshot.saveMissao?.presente,
      'perfil limpo não pode ter save de missão pré-existente');
  }

  falso('contextLost', snapshot.contextLost, 'contexto WebGL perdido');
  afirmar('source.sha256', typeof snapshot.source?.sha256 === 'string' && snapshot.source.sha256.length > 0,
    'sha256 presente', snapshot.source?.sha256, 'proveniência do pacote de runtime ausente');
  afirmar('release', snapshot.release !== null && snapshot.release !== undefined && snapshot.release !== '',
    'release presente', snapshot.release, 'release do pacote de runtime ausente');

  // Boot: status pronto e sem erro. Duração por etapa é registrada no
  // relatório; o snapshot do boot não expõe prazo total por etapa (os
  // prazos de bootScreen.js são sem-progresso e renovam), então etapa
  // longa não vira violação inventada aqui — ver relatório da tarefa.
  if (snapshot.boot !== undefined) {
    igual('boot.status', snapshot.boot?.status, 'pronto', 'boot não concluiu');
    vazio('boot.erro', snapshot.boot?.erro, 'erro de boot declarado no snapshot');
  }

  // Perfil limpo: nenhuma chave persistida antes dos scripts da página
  // nem criada pelo boot (autostart somente-leitura).
  if (perfilLimpo) {
    const chaves = opcoes.chavesAntesDoBoot;
    if (!Array.isArray(chaves)) {
      violacoes.push({
        campo: 'perfilLimpo.chavesAntesDoBoot', esperado: 'lista medida antes do boot',
        obtido: mostrar(chaves),
        motivo: 'perfil limpo afirmado sem medir o localStorage pré-boot',
      });
    } else {
      for (const chave of CHAVES_PERFIL_LIMPO) {
        afirmar(`perfilLimpo.${chave}`, !chaves.includes(chave),
          'ausente antes do boot', 'presente',
          'estado persistido herdado contamina a sessão canônica');
      }
    }
    if (opcoes.chavesAposBoot !== undefined) {
      const posBoot = opcoes.chavesAposBoot;
      if (!Array.isArray(posBoot)) {
        violacoes.push({
          campo: 'perfilLimpo.chavesAposBoot', esperado: 'lista medida após o boot',
          obtido: mostrar(posBoot),
          motivo: 'perfil limpo afirmado sem medir o localStorage pós-boot',
        });
      } else {
        for (const chave of CHAVES_PERFIL_LIMPO) {
          afirmar(`perfilLimpo.posBoot.${chave}`, !posBoot.includes(chave),
            'ausente após o boot', 'presente',
            'boot em autostart gravou estado: somente-leitura quebrado');
        }
      }
    }
  }

  return {
    ok: violacoes.length === 0,
    violacoes,
    buildCanonico: cfg.buildCanonico ?? null,
    approved: cfg.approved ?? null,
    terrainReview: typeof r.traffic?.terrainReview === 'boolean' ? r.traffic.terrainReview : null,
  };
}

// Durações aproximadas por etapa do boot a partir do historico
// ({etapa, em} em epoch ms, src/bootScreen.js). Só registro.
export function duracoesBoot(boot) {
  const historico = Array.isArray(boot?.historico) ? boot.historico : [];
  const etapas = {};
  for (let i = 0; i < historico.length; i++) {
    const atual = historico[i];
    const proxima = historico[i + 1];
    if (atual?.etapa && Number.isFinite(atual.em)) {
      etapas[atual.etapa] = proxima && Number.isFinite(proxima.em)
        ? Math.max(0, proxima.em - atual.em)
        : null;
    }
  }
  return etapas;
}

// Decisão de exit code do smoke (sem o modo --negativo, que inverte a
// leitura no orquestrador): 2 infraestrutura, 1 reprovação, 0 verde.
export function decidirExitCode({ infraErro = null, violacoes = [], gates = null,
  consoleErrors = [], exigirGateD = false } = {}) {
  if (infraErro) return 2;
  if (violacoes.length > 0) return 1;
  if (consoleErrors.length > 0) return 1;
  for (const nome of ['A', 'B', 'C', 'E']) {
    if (gates?.[nome]?.ok !== true) return 1;
  }
  if (exigirGateD && gates?.D?.ok !== true) return 1;
  return 0;
}

// Relatório JSON arquivável (schema boas/smoke-canonico-v1). Não sobrescreve
// o registro v0 da onda 1; arquivar é ato humano/coordenação (--saida).
export function montarRelatorio(entrada = {}) {
  const violacoes = entrada.violacoes ?? [];
  const gates = entrada.gates ?? null;
  const consoleErrors = entrada.consoleErrors ?? [];
  const exitCode = decidirExitCode({
    infraErro: entrada.infraErro ?? null,
    violacoes, gates, consoleErrors,
    exigirGateD: entrada.exigirGateD === true,
  });
  const snap = entrada.snapshotFinal ?? entrada.snapshotInicial ?? null;
  return {
    schema: 'boas/smoke-canonico-v1',
    quando: entrada.quando ?? new Date().toISOString(),
    ok: exitCode === 0,
    exitCode,
    infraErro: entrada.infraErro ?? null,
    buildCanonico: snap?.configEfetiva?.buildCanonico ?? null,
    approved: snap?.configEfetiva?.approved ?? null,
    terrainReview: typeof snap?.configEfetiva?.resolvido?.traffic?.terrainReview === 'boolean'
      ? snap.configEfetiva.resolvido.traffic.terrainReview : null,
    url: entrada.url ?? null,
    ambiente: entrada.ambiente ?? null,
    codigo: entrada.codigo ?? null,
    dados: {
      release: snap?.release ?? null,
      sourceSha256: snap?.source?.sha256 ?? null,
      omittedAssets: snap?.omittedAssets ?? null,
    },
    boot: {
      esperaMs: entrada.esperaBootMs ?? null,
      espera: entrada.esperaBoot ?? null,
      status: snap?.boot?.status ?? null,
      duracaoMs: snap?.boot?.duracaoMs ?? null,
      atrasado: snap?.boot?.atrasado ?? null,
      etapasMs: duracoesBoot(snap?.boot),
      historico: snap?.boot?.historico ?? null,
    },
    perfilLimpo: {
      afirmado: entrada.perfilLimpo === true,
      chavesAntesDoBoot: entrada.chavesAntesDoBoot ?? null,
      chavesAposBoot: entrada.chavesAposBoot ?? null,
      chavesConferidas: [...CHAVES_PERFIL_LIMPO],
    },
    configEfetiva: snap?.configEfetiva ?? null,
    violacoes,
    violacoesInicial: entrada.violacoesInicial ?? null,
    violacoesFinal: entrada.violacoesFinal ?? null,
    gates,
    ordemGates: entrada.ordemGates ?? null,
    render: snap?.render ?? null,
    streaming: snap?.streaming ?? null,
    consoleErrors,
    negativo: entrada.negativo ?? null,
  };
}
