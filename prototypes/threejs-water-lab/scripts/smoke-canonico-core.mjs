// Smoke canônico fail-closed — núcleo puro (onda 2, tarefa 6).
//
// Decide "passou/reprovou" a partir de um snapshot puro, sem CDP:
// constantes da URL canônica v0 (docs/BUILD_CANONICO.md), avaliação
// fail-closed de snapshot().configEfetiva, variantes do teste negativo,
// montagem do relatório JSON arquivável, decisão de exit code e o
// transporte HTTP/CDP com prazo dos orquestradores (régua única smoke/bench).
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

// Conjunto exato de entradas da URL de automação (régua única do
// attach e da URL bruta do snapshot): contagem + cada entrada batendo
// não basta — duplicar ruas=1 no lugar de costa=1 mantém a contagem
// e toda entrada confere, mas a URL não é a canônica (sonda 18/12:
// attach selecionava a aba sem costa). Chave repetida reprova.
const ESPERADO_AUTOMACAO = Object.freeze({ ...PARAMETROS_CANONICO_V0, autostart: '1' });
function entradasCanonicasExatas(entradas) {
  return entradas.length === Object.keys(ESPERADO_AUTOMACAO).length
    && new Set(entradas.map(([k]) => k)).size === entradas.length
    && entradas.every(([k, v]) => ESPERADO_AUTOMACAO[k] === v);
}

// Seleção da página no --attach (smoke e bench, régua única): sem
// TARGET_URL, só a URL canônica de automação exata em loopback serve.
// A busca antiga por substring (includes('ruas=1') && includes('costa=1'))
// casava aba de laboratório com ruas=10&costa=10 — e até fragmento de
// página externa — antes da canônica na lista: os gates resetavam e
// simulavam a aba errada da sessão aberta, e a canônica era ignorada
// (sonda 18/12). TARGET_URL segue escape explícito do operador
// (prefixo), mas página sem webSocketDebuggerUrl não é selecionável:
// conectar nela viraria falha de sessão, não infra nomeada.
export function selecionarPaginaAttach(paginas, targetUrl = null) {
  if (!Array.isArray(paginas)) return null;
  const candidatas = paginas.filter((p) => p && typeof p === 'object'
    && p.type === 'page' && typeof p.url === 'string'
    && typeof p.webSocketDebuggerUrl === 'string' && p.webSocketDebuggerUrl.length > 0);
  if (typeof targetUrl === 'string' && targetUrl.length > 0) {
    return candidatas.find((p) => p.url.startsWith(targetUrl)) ?? null;
  }
  return candidatas.find((p) => {
    let u;
    try { u = new URL(p.url); } catch { return false; }
    if (u.protocol !== 'http:'
      || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      || u.pathname !== '/') return false;
    return entradasCanonicasExatas([...u.searchParams.entries()]);
  }) ?? null;
}

// HTTP dos orquestradores com prazo de verdade (régua única smoke e
// bench): fetch cru sem signal só conferia o prazo ENTRE tentativas —
// servidor que aceita a conexão e nunca responde (Vite travado
// escutando sem responder HTTP, caso real 18/12; idem endpoint CDP do
// --attach) pendurava o smoke/bench para sempre em vez de virar infra
// nomeada no prazo (sonda 18/12: os dois >4 s sem sair). O abort cobre
// cabeçalho e corpo: lista CDP que manda cabeçalho e trava no JSON
// também estoura o prazo, não só a conexão.
async function comPrazoHttp(ms, operacao) {
  const controle = new AbortController();
  const timer = setTimeout(
    () => controle.abort(new Error(`sem resposta em ${ms} ms`)), ms);
  try {
    return await operacao(controle.signal);
  } finally {
    clearTimeout(timer);
  }
}

function prazoValido(ms, rotulo = 'HTTP') {
  if (!Number.isFinite(ms) || ms <= 0) {
    throw new Error(`prazo ${rotulo} inválido: ${ms} (número finito > 0)`);
  }
}

// GET JSON único com prazo (endpoint CDP do --attach): HTTP não-ok,
// corpo ilegível ou silêncio além do prazo lançam nomeado.
export async function buscarJsonComPrazo(url, ms) {
  prazoValido(ms);
  return comPrazoHttp(ms, async (signal) => {
    const r = await fetch(url, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status} em ${url}`);
    return r.json();
  });
}

// Espera um serviço HTTP ficar de pé dentro do prazo total, tentando
// de novo a cada 400 ms; cada tentativa tem teto próprio (5 s) para
// um servidor pendurado não consumir o prazo inteiro numa conexão só.
// Com { json: true } devolve o JSON parseado (corpo dentro do prazo);
// sem, devolve a Response ok. Estourar o prazo lança nomeando o rótulo
// — quem chama converte para o erro de infraestrutura dele.
export async function esperarHttpCanonico(url, ms, rotulo, { json = false } = {}) {
  prazoValido(ms);
  const fim = Date.now() + ms;
  let ultimoErro = null;
  while (Date.now() < fim) {
    try {
      return await comPrazoHttp(Math.min(fim - Date.now(), 5000), async (signal) => {
        const r = await fetch(url, { signal });
        if (!r.ok) {
          r.body?.cancel().catch(() => {});
          throw new Error(`HTTP ${r.status}`);
        }
        return json ? r.json() : r;
      });
    } catch (e) {
      ultimoErro = e;
    }
    const espera = Math.min(400, fim - Date.now());
    if (espera > 0) await new Promise((r) => setTimeout(r, espera));
  }
  throw new Error(
    `timeout esperando ${rotulo} em ${url} (${ultimoErro?.message ?? 'sem resposta'})`);
}

// Cliente CDP com prazo de verdade (régua única smoke e bench, mesma
// classe do HTTP acima): o send cru dos orquestradores não tinha
// timer nem handler de close — página pendurada (main thread travada
// no boot/gate) ou Chrome fechando no meio da sessão deixava o
// comando pendente para sempre e o smoke/bench nunca saía nem
// reprovava nomeado (sonda 18/12: send sem assentar após 400 ms de
// silêncio e após o close do WebSocket). Abrir também tem prazo.
// Evento (console/fetch/network) vai p/ aoMensagem(message, send);
// mensagem não-JSON ou erro ao tratar evento encerra a sessão
// rejeitando os pendentes nomeado, nunca crash cru no listener.
// Prazo por comando generoso (30 s): gate determinístico e snapshot
// em hardware fraco (GTX 750 é piso) cabem; silêncio além disso é
// sessão morta, não medição lenta.
export const PRAZO_CDP_PADRAO_MS = 30_000;

export async function conectarCdpCanonico(webSocketUrl,
  { prazoMs = PRAZO_CDP_PADRAO_MS, aoMensagem = null } = {}) {
  prazoValido(prazoMs, 'CDP');
  if (typeof webSocketUrl !== 'string' || webSocketUrl.length === 0) {
    throw new Error(`WebSocket CDP sem URL: ${webSocketUrl}`);
  }
  const ws = new WebSocket(webSocketUrl);
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* já fechado */ }
      fail(new Error(`sem abrir WebSocket CDP em ${prazoMs} ms (${webSocketUrl})`));
    }, prazoMs);
    ws.addEventListener('open', () => { clearTimeout(timer); ok(); }, { once: true });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      fail(new Error(`erro ao abrir WebSocket CDP (${webSocketUrl})`));
    }, { once: true });
  });
  let nextId = 1;
  let fechado = false;
  const pending = new Map();
  const falharPendentes = (erro) => {
    fechado = true;
    for (const h of pending.values()) {
      clearTimeout(h.timer);
      h.reject(erro);
    }
    pending.clear();
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (fechado) {
      reject(new Error(`CDP ${method} não enviado: WebSocket fechado`));
      return;
    }
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP ${method} sem resposta em ${prazoMs} ms`));
    }, prazoMs);
    pending.set(id, { resolve, reject, timer });
    try {
      ws.send(JSON.stringify({ id, method, params }));
    } catch (e) {
      clearTimeout(timer);
      pending.delete(id);
      reject(new Error(`CDP ${method} não enviado: ${e.message}`));
    }
  });
  ws.addEventListener('message', (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      falharPendentes(new Error('mensagem CDP ilegível (não-JSON): sessão encerrada'));
      try { ws.close(); } catch { /* já fechado */ }
      return;
    }
    if (message?.method && aoMensagem) {
      try {
        aoMensagem(message, send);
      } catch (e) {
        falharPendentes(new Error(`erro ao tratar evento CDP ${message.method}: ${e.message}`));
        try { ws.close(); } catch { /* já fechado */ }
        return;
      }
    }
    if (!message?.id || !pending.has(message.id)) return;
    const h = pending.get(message.id);
    pending.delete(message.id);
    clearTimeout(h.timer);
    if (message.error) h.reject(new Error(JSON.stringify(message.error)));
    else h.resolve(message.result);
  });
  ws.addEventListener('close', () => {
    if (pending.size > 0) {
      falharPendentes(new Error('WebSocket CDP fechado com comando pendente'));
    } else {
      fechado = true;
    }
  });
  ws.addEventListener('error', () => {
    if (pending.size > 0) {
      falharPendentes(new Error('erro no WebSocket CDP com comando pendente'));
    } else {
      fechado = true;
    }
  });
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description
        ?? result.exceptionDetails.text ?? 'runtime evaluation failed');
    }
    return result.result.value;
  }
  return { ws, send, evaluate };
}

// Validação dos argumentos do orquestrador (smoke-canonico.mjs), pura
// p/ ser testável sem CDP: flag desconhecida, duplicada, sem valor ou
// com valor inválido é erro de uso nomeado — nunca ignorada em
// silêncio. Sem isto, `--negativo` sem valor (ou typo de flag) rodava
// o smoke POSITIVO e um verde dele fingia o teste negativo.
// Régua única de args dos orquestradores canônicos (smoke e bench):
// flag desconhecida, duplicada, sem valor ou booleana com valor é
// erro nomeado — nunca ignorada em silêncio. Sem isto, typo de flag
// (--negativ=sem-ruas) rodava o bench POSITIVO e um verde dele fingia
// o teste negativo, igual ao defeito já fechado no smoke.
function validarArgsCanonico(args, comValor, booleanas) {
  if (!Array.isArray(args)) return { erros: ['argumentos não são uma lista'], valores: {}, vistas: new Set() };
  const erros = [];
  const vistas = new Set();
  const valores = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (typeof arg !== 'string' || !arg.startsWith('-')) {
      erros.push(`argumento inesperado: ${typeof arg === 'string' ? arg : '(não-texto)'}`);
      continue;
    }
    const igual = arg.indexOf('=');
    const nome = igual >= 0 ? arg.slice(0, igual) : arg;
    if (vistas.has(nome)) { erros.push(`flag duplicada: ${nome}`); continue; }
    vistas.add(nome);
    if (booleanas.has(nome)) {
      if (igual >= 0) erros.push(`flag booleana não aceita valor: ${arg}`);
      continue;
    }
    if (!comValor.has(nome)) {
      erros.push(`flag desconhecida: ${nome}`);
      continue;
    }
    const valor = igual >= 0 ? arg.slice(igual + 1) : args[i + 1];
    if (igual < 0) {
      if (typeof valor !== 'string' || valor.startsWith('--')) {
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
  if (valores['--porta'] !== undefined
    && Number(valores['--porta']) === Number(valores['--cdp'])) {
    erros.push('--porta e --cdp não podem ser a mesma porta');
  }
  return { erros, valores, vistas };
}

export function validarArgsSmokeCanonico(args) {
  const { erros, valores } = validarArgsCanonico(args,
    new Set(['--porta', '--cdp', '--saida', '--negativo']),
    new Set(['--sem-gpu', '--sem-sandbox', '--exigir-gate-d', '--attach', '--ajuda', '-h']));
  if (valores['--negativo'] !== undefined
    && !Object.hasOwn(VARIANTES_NEGATIVO, valores['--negativo'])) {
    erros.push(`variante negativa desconhecida: ${valores['--negativo']} (válidas: ${Object.keys(VARIANTES_NEGATIVO).join(', ')})`);
  }
  return erros;
}

export function validarArgsBenchCanonico(args) {
  const { erros, valores, vistas } = validarArgsCanonico(args,
    new Set(['--porta', '--cdp', '--janela-s', '--warmup-s', '--boot-n', '--saida', '--negativo']),
    new Set(['--registro', '--aceite', '--attach', '--variantes', '--sem-gpu', '--sem-sandbox', '--ajuda', '-h']));
  // Teto de sanidade (sonda 18/12): sem ele, --janela-s/--warmup-s
  // 1e308 e --boot-n 1e9 passavam e o bench pendurava medindo para
  // sempre em vez de reprovar nomeado no pré-voo. Tetos generosos
  // (padrões 30 s/5 s/1–3 boots) p/ qualquer hardware/tier — GTX 750
  // é piso, não teto; medição longa legítima cabe em 1 h/1000 boots.
  for (const [nome, valido, rotulo] of [
    ['--janela-s', (v) => v > 0 && v <= 3600, 'número finito > 0 e <= 3600'],
    ['--warmup-s', (v) => v >= 0 && v <= 3600, 'número finito >= 0 e <= 3600'],
    ['--boot-n', (v) => Number.isInteger(v) && v >= 1 && v <= 1000, 'inteiro 1–1000'],
  ]) {
    if (valores[nome] === undefined) continue;
    const n = Number(valores[nome]);
    if (!Number.isFinite(n) || !valido(n)) {
      erros.push(`${nome} inválido: ${valores[nome]} (${rotulo})`);
    }
  }
  if (valores['--negativo'] !== undefined && valores['--negativo'] !== 'sem-ruas') {
    erros.push(`variante negativa desconhecida: ${valores['--negativo']} (válida: sem-ruas)`);
  }
  if (vistas.has('--registro') && vistas.has('--aceite')) {
    erros.push('--registro e --aceite são modos exclusivos');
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
  afirmar('configEfetiva.urlSearch',
    entradasUrl !== null && entradasCanonicasExatas(entradasUrl),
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
  vazio('resolvido.water.motivo', r.water?.motivo,
    'motivo de indisponibilidade da água declarado no snapshot');
  afirmar('water.level', Number.isFinite(snapshot.water?.level),
    'número finito', snapshot.water?.level, 'nível da água ausente/não finito');
  // Dados da margem carregados, sem fallback silencioso de coastline:
  // createWaterRuntime (agua-nado-barco-runtime.js) carrega
  // foundation_runtime.json (coastline que alimenta margem visual,
  // espuma rasa e som da margem) e shore-edge.json (borda do cais)
  // com loaded/erro declarados em water.dados, e a falha degrada p/
  // margem sem coastline/só coastline sem derrubar a água — sem
  // afirmar aqui, os dois 404 media verde no canônico com water=1
  // (sonda 18/12), contra o "zero fallback" de
  // docs/BUILD_CANONICO.md (mesma régua do carAsset/urbanSlice).
  // Vale também para o bench, que usa a mesma avaliação.
  verdadeiro('water.dados.foundation.loaded',
    snapshot.water?.dados?.foundation?.loaded,
    'foundation_runtime.json não carregou (coastline da margem em fallback no canônico)');
  vazio('water.dados.foundation.erro', snapshot.water?.dados?.foundation?.erro,
    'erro de carga do foundation declarado no snapshot');
  verdadeiro('water.dados.shoreEdge.loaded',
    snapshot.water?.dados?.shoreEdge?.loaded,
    'shore-edge.json não carregou (borda do cais em fallback no canônico)');
  vazio('water.dados.shoreEdge.erro', snapshot.water?.dados?.shoreEdge?.erro,
    'erro de carga do shore-edge declarado no snapshot');

  // Tráfego ligado; terrainReview é registrado, não reprova (o slice segue
  // em terrain_review e traffic=1 é opt-in de prova, não aprovação).
  verdadeiro('resolvido.traffic.optIn', r.traffic?.optIn, 'traffic=1 ausente da URL');
  verdadeiro('resolvido.traffic.enabled', r.traffic?.enabled, 'tráfego não ligou');
  afirmar('resolvido.traffic.terrainReview', typeof r.traffic?.terrainReview === 'boolean',
    'boolean registrado', r.traffic?.terrainReview,
    'terrainReview precisa estar declarado no snapshot, mesmo sem reprovar');

  verdadeiro('resolvido.vehicle.optIn', r.vehicle?.optIn, 'vehicle=1 ausente da URL');
  verdadeiro('resolvido.vehicle.enabled', r.vehicle?.enabled, 'veículo experimental não instanciou');
  // Asset do carro do tráfego: o snapshot expõe carAsset justamente
  // p/ o smoke distinguir asset real de fallback declarado (ponteiro
  // LFS não materializado vira caixa placeholder) — sem afirmar aqui,
  // traffic=1 media carros placeholder e o canônico saía verde com
  // fallback, contra o "zero fallback" de docs/BUILD_CANONICO.md.
  verdadeiro('carAsset.loaded', snapshot.carAsset?.loaded,
    'asset do carro não carregou (fallback placeholder no tráfego canônico)');
  falso('carAsset.fallback', snapshot.carAsset?.fallback,
    'fallback do asset do carro declarado reprova no canônico');
  vazio('carAsset.reason', snapshot.carAsset?.reason,
    'motivo de fallback do asset do carro declarado no snapshot');

  // NPC na rede de calçada; fallback para slice-urbano reprova (risco
  // assumido da v0 — ver D-6.1 da especificação).
  igual('resolvido.npc.modo', r.npc?.modo, 'calcada', 'npc=calcada ausente/divergente na URL');
  verdadeiro('resolvido.npc.calcada', r.npc?.calcada, 'NPC de calçada não ligou');
  igual('resolvido.npc.fontePedonal', r.npc?.fontePedonal, 'rede-calcada',
    'fonte pedonal caiu para fallback (slice-urbano)');
  vazio('resolvido.npc.motivo', r.npc?.motivo, 'motivo de fallback pedonal declarado no snapshot');
  // Rede de calçada carregada e candidata: o snapshot expõe
  // pedestrianGraph (resumo de carregarRedeCalcada, sidewalkSource.js)
  // justamente p/ distinguir a rede carregada do erro de carga — e o
  // dado é candidato (approved=false, travessias declaradas), mas
  // ninguém afirmava: sidewalk-network.json com approved:true (o
  // validador não reprova approved no topo do doc) media verde no
  // canônico como promoção sem gate, e loaded:false + error idem se
  // a fonte declarada divergisse (mesma régua do signalNodes/marcos).
  // Vale também para o bench (loaded entra no filtro de fallbacks).
  verdadeiro('pedestrianGraph.loaded', snapshot.pedestrianGraph?.loaded,
    'rede de calçada não carregou (fallback pedonal no canônico)');
  vazio('pedestrianGraph.error', snapshot.pedestrianGraph?.error,
    'erro de carga da rede de calçada declarado no snapshot');
  igual('pedestrianGraph.approved', snapshot.pedestrianGraph?.approved, false,
    'rede de calçada segue candidata');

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
  // Degradação de setor declarada não é build declarado: o hook de
  // fog (ceu-three.mjs) conta errosFogSetor/erroFogSetor quando a
  // injeção do fog direcional falha num setor que chega depois, e o
  // tint da vida visual idem (errosTintSector/erroTintSector no
  // main.js) — sem afirmar aqui, setor sem fog/tint media verde no
  // canônico com céu/vida enabled, contra o "zero fallback" de
  // docs/BUILD_CANONICO.md (mesma régua do carAsset/marcos).
  igual('resolvido.ceu.errosFogSetor', r.ceu?.errosFogSetor, 0,
    'fog direcional falhou em setor declarado no snapshot');
  vazio('resolvido.ceu.erroFogSetor', r.ceu?.erroFogSetor,
    'erro de fog de setor declarado no snapshot');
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
  // Opt-in não basta: stats() dos objetos autorais declara ativo:false
  // (fallback p/ carga total) quando falta posicaoInicial/setores no
  // pacote (authoredStreets.js/coastRuntime.js) — sem afirmar aqui,
  // pacote sem setores media verde no canônico carregando ruas+costa
  // inteiras, contra o "streaming ligado" de docs/BUILD_CANONICO.md
  // (mesma régua do carAsset/urbanSlice). Vale também para o bench,
  // que usa a mesma avaliação (o motivo entra no filtro de fallbacks).
  verdadeiro('resolvido.streamingAutoral.ruas.ativo',
    r.streamingAutoral?.ruas?.ativo,
    'streaming de ruas inativo: fallback p/ carga total no canônico');
  verdadeiro('resolvido.streamingAutoral.costa.ativo',
    r.streamingAutoral?.costa?.ativo,
    'streaming de costa inativo: fallback p/ carga total no canônico');
  // Ativo não basta: stats() do controlador de setores
  // (sectorStreamingCore.mjs) declara erros (setor que falhou ao
  // carregar, com tentativas) e errosHooks (hook visual/colisão que
  // lançou) mesmo com ativo:true — sem afirmar aqui, setor de
  // ruas/costa ausente ou sem hook media verde no canônico, contra
  // o "zero fallback" de docs/BUILD_CANONICO.md (mesma régua da
  // degradação de setor do fog/tint e do gate D p/ a cidade). Vale
  // também para o bench, que usa a mesma avaliação (o motivo entra
  // no filtro de fallbacks do veredito).
  for (const tema of ['ruas', 'costa']) {
    afirmar(`resolvido.streamingAutoral.${tema}.erros`,
      Array.isArray(r.streamingAutoral?.[tema]?.erros)
        && r.streamingAutoral[tema].erros.length === 0,
      '[] (nenhum erro de setor)', r.streamingAutoral?.[tema]?.erros,
      `erro de setor de streaming de ${tema} declarado no snapshot: setor ausente é fallback parcial no canônico`);
    afirmar(`resolvido.streamingAutoral.${tema}.errosHooks`,
      Array.isArray(r.streamingAutoral?.[tema]?.errosHooks)
        && r.streamingAutoral[tema].errosHooks.length === 0,
      '[] (nenhum erro de hook)', r.streamingAutoral?.[tema]?.errosHooks,
      `erro de hook de streaming de ${tema} declarado no snapshot: setor sem efeito do hook é fallback parcial no canônico`);
  }
  igual('resolvido.camera.avatar.tipo', r.camera?.avatar?.tipo, 'articulado',
    'avatar divergiu do padrão declarado (avatar=capsula é A/B, fora do canônico)');
  vazio('resolvido.camera.avatar.erro', r.camera?.avatar?.erro,
    'erro de avatar declarado no snapshot');

  verdadeiro('resolvido.vida.optIn', r.vida?.optIn, 'vida=1 ausente da URL');
  verdadeiro('resolvido.vida.enabled', r.vida?.enabled, 'vida visual não instanciou');
  vazio('resolvido.vida.erro', r.vida?.erro,
    'erro de criação da vida visual declarado no snapshot');
  igual('resolvido.vida.errosTintSector', r.vida?.errosTintSector, 0,
    'tint da vida visual falhou em setor declarado no snapshot');
  vazio('resolvido.vida.erroTintSector', r.vida?.erroTintSector,
    'erro de tint de setor declarado no snapshot');
  // Props da rede autoral (#9): com ruas=1, fallback p/ rotas do
  // corredor (props sem calçada confirmada) reprova nomeando a fonte.
  // Vocabulário exato do produtor (visualLife.js só emite
  // rede-autoral-calcadas/corredor-autoral-calcadas/rotas-corredor):
  // prefixo aceitava fonte inventada (rede-autoral-*) fingindo
  // proveniência autoral (sonda 18/12).
  afirmar('visualLife.propsSource',
    ['rede-autoral-calcadas', 'corredor-autoral-calcadas']
      .includes(snapshot.visualLife?.propsSource),
    'rede-autoral-calcadas/corredor-autoral-calcadas (vocabulário de visualLife.js)',
    snapshot.visualLife?.propsSource,
    'props caíram para rotas-corredor (ou fonte inventada) com ruas=1: regressão de dado invisível ao gate');
  verdadeiro('resolvido.instancing.optIn', r.instancing?.optIn, 'instancing=1 ausente da URL');

  // Áudio (#11): audibilidade é playtest humano (gesto/autoplay —
  // D-6.3), mas erro declarado reprova: audio=1 mudo por erro não
  // pode ficar verde. 'aguardando-gesto' segue aceito (sem gesto na
  // automação). Desligado/descartado/contexto fechado é o mesmo mudo
  // com outro nome (vocabulário de climaAudio.js/som-agua-webaudio.mjs):
  // enabled=false + 'desligado-sem-audio-1' e 'descartado'/'closed'
  // passavam verdes com audio=1 (sonda 18/12). Água idem. O mudo
  // persistido (settingsAudio.mudo) é o mesmo silêncio e o estado
  // mascara: sem gesto, climaAudio declara 'aguardando-gesto' antes
  // de 'silenciado' e a água declara 'locked' — muted=true nas duas
  // fontes media verde no canônico (sonda 18/12), inclusive no
  // attach, onde o perfil limpo não é afirmado. Estado fora do
  // vocabulário do produtor idem: a lista negra deixava estado
  // inventado/gigante (chuva) e 'desconhecido' de contexto ilegível
  // (água, som-agua-webaudio.mjs) verdes — só o vocabulário são
  // prova a fonte; suspenso segue aceito (pausa/aba oculta).
  verdadeiro('resolvido.audio.optIn', r.audio?.optIn, 'audio=1 ausente da URL');
  verdadeiro('resolvido.audio.enabled', r.audio?.enabled,
    'áudio da chuva não habilitado com audio=1 no canônico');
  falso('resolvido.audio.muted', r.audio?.muted,
    'áudio da chuva silenciado (mudo persistido) com audio=1 no canônico');
  afirmar('resolvido.audio.estado',
    ['aguardando-gesto', 'suspenso', 'fora-da-chuva', 'tocando'].includes(r.audio?.estado),
    'aguardando-gesto/suspenso/fora-da-chuva/tocando (vocabulário de climaAudio.js)',
    r.audio?.estado,
    'áudio da chuva desligado/descartado/silenciado/em erro ou estado inventado com audio=1 no canônico');
  vazio('resolvido.audio.erro', r.audio?.erro, 'erro de áudio declarado no snapshot');
  verdadeiro('water.audio.enabled', snapshot.water?.audio?.enabled,
    'áudio da água não habilitado com audio=1&water=1');
  falso('water.audio.muted', snapshot.water?.audio?.muted,
    'áudio da água silenciado (mudo persistido) com audio=1 no canônico');
  afirmar('water.audio.state',
    ['locked', 'running', 'suspended', 'interrupted'].includes(snapshot.water?.audio?.state),
    'locked/running/suspended/interrupted (vocabulário de som-agua-webaudio.mjs)',
    snapshot.water?.audio?.state,
    'áudio da água indisponível/descartado/em erro ou estado inventado/desconhecido com audio=1 no canônico');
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
  // Persistência da sessão: autostart declara somente-leitura
  // (main.js: autostart ? 'somente-leitura' : 'localStorage') — sem
  // afirmar, sessão gravando settings/save no localStorage media
  // verde fingindo isolamento (sonda 18/12: localStorage e ausente
  // passavam).
  igual('resolvido.persistencia', r.persistencia, 'somente-leitura',
    'sessão canônica gravando persistência (localStorage) ou sem declarar somente-leitura');
  afirmar('saveMissao.restaurado', snapshot.saveMissao?.restaurado !== true,
    'não restaurado', snapshot.saveMissao?.restaurado,
    'save de missão restaurado contamina a sessão canônica');
  if (perfilLimpo) {
    afirmar('saveMissao.presente', snapshot.saveMissao?.presente === false,
      false, snapshot.saveMissao?.presente,
      'perfil limpo não pode ter save de missão pré-existente');
  }

  falso('contextLost', snapshot.contextLost, 'contexto WebGL perdido');
  // Formato do produtor (hashlib hexdigest, mesma régua 64-hex de
  // verificar-canonico.mjs/slice_provenance.py): só presença aceitava
  // sha fingido ('abc123') e gigante fingindo proveniência do pacote
  // (sonda 18/12).
  afirmar('source.sha256',
    typeof snapshot.source?.sha256 === 'string'
      && /^[0-9a-f]{64}$/.test(snapshot.source.sha256),
    'sha256 64-hex', snapshot.source?.sha256,
    'proveniência do pacote de runtime ausente ou sha256 malformado');
  // Formato do produtor (package_world.py: sha256(...)[:20] hex):
  // só presença aceitava release numérica/objeto/gigante fingindo
  // proveniência do pacote (sonda 18/12). Eco truncado: o obtido
  // gigante não incha o relatório arquivável.
  const ecoCurto = (v) => (typeof v === 'string' && v.length > 80
    ? `${v.slice(0, 80)}…(${v.length})` : v);
  afirmar('release',
    typeof snapshot.release === 'string'
      && /^[0-9a-f]{20}$/.test(snapshot.release),
    'release 20-hex (package_world.py)', ecoCurto(snapshot.release),
    'release do pacote de runtime ausente ou fora do formato do produtor');
  // Urban slice da release empacotada, não do /data/ solto: o resumo
  // (urbanSliceRelease.js) declara fonte 'fallback-data' + erro quando
  // manifesto/asset falta ou sha/bytes divergem — sem afirmar aqui, um
  // slice regenerado fora da release media verde no canônico, contra o
  // "zero fallback" de docs/BUILD_CANONICO.md (mesma régua do carAsset).
  igual('urbanSlice.fonte', snapshot.urbanSlice?.fonte, 'release',
    'urban slice caiu para fallback (/data/urban_slice.json fora da release)');
  vazio('urbanSlice.erro', snapshot.urbanSlice?.erro,
    'erro de carga do urban slice da release declarado no snapshot');
  // Proveniência do slice, não só a fonte declarada: o resumo do
  // produtor (urbanSliceRelease.js) carrega release/url/sha256 do
  // asset fotografado (assetsCore: sha 64-hex, url na release;
  // package_world emite urban_slice.json na pasta da release) —
  // sem afirmar, sha fingido ('abc123', a própria fixture), slice
  // de outra release e url fora da release media verde com
  // fonte:'release' (sonda 18/12, mesma régua do source.sha256).
  afirmar('urbanSlice.sha256',
    typeof snapshot.urbanSlice?.sha256 === 'string'
      && /^[0-9a-f]{64}$/.test(snapshot.urbanSlice.sha256),
    'sha256 64-hex', ecoCurto(snapshot.urbanSlice?.sha256),
    'sha256 do urban slice ausente ou malformado');
  igual('urbanSlice.release', snapshot.urbanSlice?.release,
    snapshot.release,
    'urban slice de release divergente da release do pacote');
  afirmar('urbanSlice.url',
    typeof snapshot.release === 'string'
      && snapshot.urbanSlice?.url
        === `/world/releases/${snapshot.release}/urban_slice.json`,
    '/world/releases/<release>/urban_slice.json',
    ecoCurto(snapshot.urbanSlice?.url),
    'url do urban slice fora da pasta da release do pacote');
  // Pacote incompleto declarado: omittedAssets só era registrado no
  // relatório — pacote gerado com --sem-onibus (omitted_assets:
  // ['vehicle'], tools/runtime/package_world.py) media verde no
  // canônico com traffic=1&vehicle=1 e o asset do ônibus fora do
  // pacote, contra o "zero fallback" de docs/BUILD_CANONICO.md
  // (mesma régua do carAsset/urbanSlice). Ausente/não-lista idem:
  // sem a declaração não dá para afirmar pacote completo.
  afirmar('omittedAssets',
    Array.isArray(snapshot.omittedAssets) && snapshot.omittedAssets.length === 0,
    '[] (nenhum asset omitido do pacote)', snapshot.omittedAssets,
    'asset omitido do pacote de runtime declarado no snapshot reprova no canônico');
  // Rota da missão candidata carregada, sem fallback p/ o tutorial
  // curto: carregarRotaMissao (objetivoTutorial.js) declara
  // loaded:false + motivo quando HTTP/schema/emenda dos trechos
  // falham, e o objetivo monta a missão curta — sem afirmar aqui,
  // rota 404 media verde no canônico sem o loop Lacerda–Mercado,
  // contra o "zero fallback" de docs/BUILD_CANONICO.md (mesma régua
  // do carAsset/urbanSlice). approved segue false: smoke não aprova
  // a rota candidata.
  verdadeiro('rotaMissao.loaded', snapshot.rotaMissao?.loaded,
    'rota da missão não carregou (fallback p/ tutorial curto no canônico)');
  vazio('rotaMissao.motivo', snapshot.rotaMissao?.motivo,
    'motivo de fallback da rota da missão declarado no snapshot');
  igual('rotaMissao.approved', snapshot.rotaMissao?.approved, false,
    'rota da missão segue candidata');
  // Marcos reais do corredor carregados, sem fallback p/ só os marcos
  // do circuito: carregarMarcos (marcosReais.js) declara loaded:false
  // + motivo quando HTTP/schema falham, e minimapa/bússola seguem sem
  // Lacerda/Cairu/Mercado — sem afirmar aqui, marcos 404 media verde
  // no canônico, contra o "zero fallback" de docs/BUILD_CANONICO.md
  // (mesma régua do carAsset/urbanSlice/rotaMissao). Marco rejeitado
  // na validação (id duplicado/coordenada inválida) idem: dado do
  // corredor degradado declarado não é o build declarado. approved
  // segue false: smoke não aprova os marcos candidatos.
  verdadeiro('marcos.loaded', snapshot.marcos?.loaded,
    'marcos reais não carregaram (fallback só com marcos do circuito no canônico)');
  vazio('marcos.motivo', snapshot.marcos?.motivo,
    'motivo de fallback dos marcos declarado no snapshot');
  afirmar('marcos.rejeitados',
    Array.isArray(snapshot.marcos?.rejeitados)
      && snapshot.marcos.rejeitados.length === 0,
    '[] (nenhum marco rejeitado)', snapshot.marcos?.rejeitados,
    'marco rejeitado na validação declarado no snapshot reprova no canônico');
  igual('marcos.approved', snapshot.marcos?.approved, false,
    'marcos reais seguem candidatos');
  // Rede viária do slice carregada e rotas IA pelo grafo, sem
  // fallback p/ os loops-fixture: carregarRoadNetwork/gerarRotasIa
  // (roadNetwork.js) declaram loaded:false + erro e fonte
  // 'fallback-loops-slice' quando HTTP/schema/validação/caminho
  // falham, e o main cai p/ config.routes — sem afirmar aqui, rede
  // 404 media verde no canônico com traffic=1 rodando os loops do
  // slice em vez do caminhoMaisCurto, contra o "zero fallback" de
  // docs/BUILD_CANONICO.md (mesma régua do carAsset/urbanSlice/
  // rotaMissao/marcos). Vale também para o bench, que usa a mesma
  // avaliação (os campos entram no filtro de fallbacks do veredito).
  verdadeiro('roadNetwork.loaded', snapshot.roadNetwork?.loaded,
    'rede viária não carregou (fallback p/ loops do slice no canônico)');
  vazio('roadNetwork.erro', snapshot.roadNetwork?.erro,
    'erro de carga da rede viária declarado no snapshot');
  igual('roadNetwork.rotasIa.fonte', snapshot.roadNetwork?.rotasIa?.fonte,
    'caminhoMaisCurto',
    'rotas IA caíram para fallback (loops-fixture do slice)');
  vazio('roadNetwork.rotasIa.erro', snapshot.roadNetwork?.rotasIa?.erro,
    'erro de fallback das rotas IA declarado no snapshot');
  // Coerência do produtor, não só loaded/fonte declarados:
  // resumirRedeRuntime só publica loaded:true com schema
  // boas/road-network-v1 e erros:[] (loaded é erros.length===0), e
  // gerarRotasIa só declara caminhoMaisCurto com ao menos uma rota
  // de arestas/comprimento reais — sem afirmar, rede com erro de
  // validação (grafo desconectado), schema inventado e zero rotas
  // media verde fingindo tráfego pelo grafo (sonda 18/12, mesma
  // régua da proveniência do urbanSlice). Eco por contagem: lista
  // de erros gigante não incha o relatório arquivável.
  igual('roadNetwork.schema', snapshot.roadNetwork?.schema,
    'boas/road-network-v1',
    'schema da rede viária fora do vocabulário do produtor');
  afirmar('roadNetwork.erros',
    Array.isArray(snapshot.roadNetwork?.erros)
      && snapshot.roadNetwork.erros.length === 0,
    '[] (nenhum erro de validação)',
    Array.isArray(snapshot.roadNetwork?.erros)
      ? `${snapshot.roadNetwork.erros.length} erro(s)`
      : snapshot.roadNetwork?.erros,
    'erro de validação da rede viária declarado no snapshot reprova no canônico');
  const rotasIa = snapshot.roadNetwork?.rotasIa?.rotas;
  afirmar('roadNetwork.rotasIa.rotas',
    Array.isArray(rotasIa) && rotasIa.length > 0 && rotasIa.every((rota) =>
      rota && typeof rota === 'object'
      && typeof rota.id === 'string' && rota.id.length > 0
      && Number.isInteger(rota.arestas) && rota.arestas > 0
      && Number.isFinite(rota.length_m) && rota.length_m > 0),
    'ao menos uma rota {id, arestas>0, length_m>0} do produtor',
    Array.isArray(rotasIa) ? `${rotasIa.length} rota(s)` : rotasIa,
    'rotas IA vazias ou sem aresta/comprimento fingindo caminhoMaisCurto no canônico');
  // Semáforos do dado revalidado, sem fallback p/ as fases do slice:
  // carregarSignalNodes/prepararSignalNodes (signalNodes.js) declaram
  // loaded:false + fonte 'fallback-slice' + motivo quando HTTP/schema/
  // sha de proveniência falham, e o gate pedonal segue sem o dado —
  // sem afirmar aqui, signal-nodes 404/velho media verde no canônico
  // com traffic=1, contra o "zero fallback" de docs/BUILD_CANONICO.md
  // (mesma régua do carAsset/urbanSlice/rotaMissao/marcos/roadNetwork).
  // motivo não é vazio no válido ('gate ped aberto/fechado pelo
  // dado'), então quem reprova é loaded/fonte/erros. approved segue
  // false: smoke não aprova o dado candidato. Vale também para o
  // bench, que usa a mesma avaliação (fonte entra no filtro de
  // fallbacks do veredito).
  verdadeiro('signalNodes.loaded', snapshot.signalNodes?.loaded,
    'signal-nodes não carregou/validou (fallback p/ fases do slice no canônico)');
  igual('signalNodes.fonte', snapshot.signalNodes?.fonte, 'signal-nodes',
    'semáforos caíram para fallback (fases do slice)');
  afirmar('signalNodes.erros',
    Array.isArray(snapshot.signalNodes?.erros)
      && snapshot.signalNodes.erros.length === 0,
    '[] (nenhum erro de validação)', snapshot.signalNodes?.erros,
    'erro de validação dos signal-nodes declarado no snapshot reprova no canônico');
  igual('signalNodes.approved', snapshot.signalNodes?.approved, false,
    'signal-nodes segue candidato');

  // Boot: status pronto e sem erro — ausente também reprova (regra do
  // núcleo: campo ausente é violação nomeada; snapshot sem boot saía
  // verde com zero violações, sonda 18/12). Duração por etapa é
  // registrada no relatório; o snapshot do boot não expõe prazo total
  // por etapa (os prazos de bootScreen.js são sem-progresso e
  // renovam), então etapa longa não vira violação inventada aqui.
  igual('boot.status', snapshot.boot?.status, 'pronto', 'boot não concluiu');
  vazio('boot.erro', snapshot.boot?.erro, 'erro de boot declarado no snapshot');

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

// Falhas declaradas que o veredito do bench não pode ignorar: o bench
// coletava consoleErrors e violacoesConfig, mas só o filtro de
// fallback entrava na medição — exceção durante a cena, céu/IBL
// degradado, asset omitido e approved=true saíam no relatório com
// exit 0, contra o "reprova configuração" do cabeçalho do bench (o
// smoke já reprova console via decidirExitCode). Fallback já contado
// pelo orçamento (camposFallback) não duplica; configuração não
// avaliada reprova nomeada, nunca verde silencioso. Eco de console
// com teto: 20 erros exibidos (160 caracteres cada), resto contado.
export function falhasDeclaradasBench(violacoesConfig, consoleErrors,
  camposFallback = []) {
  const falhas = [];
  if (!Array.isArray(violacoesConfig)) {
    falhas.push('configuração canônica não avaliada no bench (violacoesConfig ausente)');
  } else {
    const jaContados = new Set(Array.isArray(camposFallback) ? camposFallback : []);
    for (const v of violacoesConfig) {
      if (jaContados.has(v?.campo)) continue;
      falhas.push(`configuração: ${v?.campo ?? '(sem campo)'} (${v?.motivo ?? 'violação declarada'})`);
    }
  }
  if (!Array.isArray(consoleErrors)) {
    falhas.push('console não medido no bench (consoleErrors ausente)');
  } else if (consoleErrors.length > 0) {
    const exibidos = consoleErrors.slice(0, 20)
      .map((e) => String(e).slice(0, 160));
    const resto = consoleErrors.length > 20
      ? ` (+${consoleErrors.length - 20} outros)` : '';
    falhas.push(
      `console: ${consoleErrors.length} erro(s) declarado(s): ${exibidos.join(' | ')}${resto}`);
  }
  return falhas;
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
