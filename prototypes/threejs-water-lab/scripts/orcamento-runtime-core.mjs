// Orçamento de runtime v1 — núcleo puro (onda 5, tarefa nº 15, Fase A).
//
// Régua formal de performance do build canônico v0, sem navegador e sem
// I/O: avaliarOrcamento(medicao, orcamento) devolve veredito fail-closed
// com falhas/avisos nomeados. O espelho legível por máquina é
// docs/reports/perf/orcamento-runtime-v1.json; o teste
// test-orcamento-runtime.mjs afirma que JSON e esta constante são
// idênticos (SSOT: trocar teto = nova versão nos dois, com justificativa
// em docs/PERFORMANCE_BUDGET.md — nunca editar teto p/ medição passar).
//
// Regras:
// - campo ausente/não-finito = falha nomeada, nunca zero silencioso;
// - teto com calibrado=false (origem "proposto"/"derivado") gera aviso,
//   não falha, até a primeira medição de aceite calibrar;
// - modo "registro" (VM/headless) reprova o determinístico (calls,
//   triângulos, bytes, fallback, configuração) e só registra FPS/frame/
//   CPU/long-frames/escala — GPU da VM não é o piso (GTX 750, PC focado);
// - fallback declarado, buildCanonico != 'v0', approved != false e, em
//   aceite, janela sem foco/oculta reprovam mesmo com FPS bonito.

const teto = (valor, origem, calibrado, nota = null) =>
  ({ valor, origem, calibrado, ...(nota ? { nota } : {}) });

// Congelamento profundo: freeze raso deixava tetosCena/cenas
// mutáveis por qualquer importador — afrouxar o teto em runtime
// dessincronizava o gate do JSON SSOT em silêncio.
const congelarProfundo = (valor) => {
  if (valor && typeof valor === 'object') {
    for (const filho of Object.values(valor)) congelarProfundo(filho);
    Object.freeze(valor);
  }
  return valor;
};

export const ORCAMENTO_V1 = congelarProfundo({
  schema: 'boas/perf-budget-v1',
  versao: 1,
  data: '2026-12-17',
  status: 'candidate',
  approved: false,
  buildCanonico: 'v0',
  hardwareAlvo: {
    piso: 'GTX 750',
    resolucao: [1920, 1080],
    pixelRatioMax: 1.25,
    janelaFocada: true,
    sombras: 'desligadas',
    nota: 'D5 pendente: piso = única máquina com medição (16/12); aceite de FPS só no PC focado.',
  },
  // Alvos por cena nomeada. spawn-chuva é variante de estresse declarada
  // (clima=chuva, buildCanonico=null por desenho), não o canônico.
  cenas: [
    { nome: 'spawn-dia', canonica: true, callsMax: teto(500, 'proposto', false, 'spawn-dia medido 408 pré-canônico completo (16/12); calibrar na remedida') },
    { nome: 'waterfront', canonica: true, callsMax: teto(600, 'gate-d-atual', true) },
    { nome: 'spawn-chuva', canonica: false, callsMax: teto(600, 'comentario-599-de-600', true, 'confirmar/derrubar o 599/600 na remedida') },
    { nome: 'overview-topdown', canonica: true, callsMax: teto(600, 'gate-d-atual', true, 'passe de reflexo entra na conta') },
  ],
  tetosCena: {
    fpsMedianoMin: teto(30, 'proposto', false, 'perfil declara max_fps=30; 60 sustentado inviável com >=2 substeps (teto medido ~53)'),
    frameMsP95Max: teto(40, 'proposto', false),
    cpuMsP95Max: teto(26, 'derivado', false, '33,3 ms (30 FPS) menos margem p/ GC/compositor'),
    triangulosMax: teto(2_500_000, 'gate-d-atual', true, 'meta pós-remedida: <=1,5 M'),
    longFramesPctMax: teto(1, 'proposto', false, 'long frame = >50 ms, fora do warmup'),
    escalaQualidadeMin: teto(0.75, 'proposto', false, 'piso do código hoje é 0,7 (qualidadeAdaptativa.js); não passar degradando'),
  },
  boot: {
    duracaoMsMax: teto(45_000, 'proposto', false, 'p95 alvo; p50 alvo 20 s; episódio de 89 s vira regressão detectável'),
    bytesAteJogavelMax: teto(null, 'pendente-pos-streaming', false, 'sem teto honesto antes da 1ª medição pós-nº 9; baseline pré-streaming ~45 MB ruas+costa'),
  },
  chunk: {
    inicialGzipBytesMax: teto(600_000, 'proposto', false, 'grafo inicial sem Rapier; dist VM 17/12: chunk index 3.680.257 B/gzip 1.264.503 B, soma assets gzip 1.308.836 B'),
    rapierGzipBytesMax: teto(900_000, 'proposto', false, 'Rapier em chunk próprio cacheável (Fase C)'),
  },
  // Gate D (smoke) lê daqui: piso de gate != alvo de aceite enquanto o
  // alvo não calibra. Proibido teto divergente solto em gates-de-core.
  gateD: {
    minFpsMedian: teto(24, 'gate-d-atual', true, 'piso sustentado do smoke; alvo de aceite é 30 (tetosCena)'),
    maxCalls: teto(600, 'gate-d-atual', true),
    maxTriangles: teto(2_500_000, 'gate-d-atual', true),
    maxFrameMsP95: teto(50, 'gate-d-atual', true, 'alvo de aceite é 40 (tetosCena)'),
    minSamples: 5,
  },
  memoria: {
    nota: 'v1 só registra geometries/textures/programs/setores residentes e heap JS; teto na v2 após medir.',
  },
});

const finito = (v) => typeof v === 'number' && Number.isFinite(v);

// Fotografia protegida, uma leitura por campo (mesma régua dos
// orçamentos irmãos de streaming/sombra): getter hostil/mutante ou
// proxy revogado na medição/orçamento/amostra derrubava o gate com
// o erro cru — ou validava um valor e comparava outro — em vez de
// reprovar nomeado fail-closed. Ilegível vale a sentinela, que não
// casa com nenhum valor válido e só ecoa como '<ilegivel>'.
const ILEGIVEL = Symbol('ilegivel');
const ler = (objeto, campo) => {
  try { return objeto?.[campo]; } catch { return ILEGIVEL; }
};
// Teto de 160 no texto ecoado (mesma régua do snapshot saneado
// do bus/céu): modo/buildCanonico/cache/origem/fallback de 1 MB
// saíam crus nas falhas/avisos e inchavam o veredito serializado
// inteiro (sonda: 6 campos de 1 MB = 6 MB de falhas). Valor real
// (modo, 'v0', origem do teto, nome de fallback) é curto e segue
// exato; acima do teto trunca declarado no eco, sem mudar a
// decisão — é sanidade do diagnóstico, não teto de qualidade.
const textoSeguro = (valor) => {
  if (valor === null || valor === undefined) return '<ausente>';
  if (typeof valor === 'string') return valor.slice(0, 160);
  if (typeof valor === 'number' || typeof valor === 'boolean') return String(valor);
  return '<ilegivel>';
};
// Lista fotografada por índice: não-lista/revogada vale null,
// buraco/índice ilegível vale a sentinela naquela posição.
// Teto de contagem (mesma família do teto de heights do gate E):
// sem ele, lista esparsa/proxy com length de 50 milhões travava
// percentil/agregação/gate por >5 s iterando buraco a buraco —
// cenas/fallback/amostras reais são ordens de magnitude menores
// (amostra do bench a ~10 Hz: 100 mil = quase 3 h de cena).
// Acima do teto vale null, e cada chamador já reprova fail-closed
// com null (orçamento malformado, fallback ilegível, percentil
// null, agregação sem amostras) — nunca truncar em silêncio,
// que aprovaria medição pela metade.
const LISTA_MAX = 100_000;
// Cenas da medição são vistas nomeadas do bench (4 hoje): teto
// generoso p/ vistas futuras em qualquer tier/hardware. Sem ele,
// medição com 200 mil cenas extras fotografava 10 campos de cada
// uma e gerava 200 mil avisos (3,8 s em sonda) — o elo restante
// da régua de teto de contagem das listas irmãs. Acima do teto
// reprova nomeado fail-closed, sem truncar em silêncio. O mesmo
// teto vale p/ as cenas do orçamento: sem ele, orçamento com
// 100 mil cenas gerava 100 mil falhas/porCena (1,3 s em sonda) e
// cena acima do teto nem poderia ser medida (a medição reprova).
const CENAS_MEDICAO_MAX = 1_000;
const fotografarLista = (valor) => {
  let ehLista = false;
  try { ehLista = Array.isArray(valor); } catch { return null; }
  if (!ehLista) return null;
  const total = ler(valor, 'length');
  if (!Number.isSafeInteger(total) || total < 0 || total > LISTA_MAX) return null;
  const itens = [];
  for (let i = 0; i < total; i += 1) itens.push(ler(valor, i));
  return itens;
};
const fotografarTeto = (bruto) => {
  if (!bruto || typeof bruto !== 'object') return null;
  return {
    valor: ler(bruto, 'valor'),
    origem: textoSeguro(ler(bruto, 'origem')),
    calibrado: ler(bruto, 'calibrado'),
  };
};

// Domínio físico de cada teto (mesma família dos tetos de sanidade
// do qualidadeAdaptativa/pixelRatioAtual: FPS <= 1000, pixelRatio
// <= 4): teto finito fora do domínio é régua quebrada — fpsMedianoMin
// negativo, frameMsP95Max 1e308 ou escalaQualidadeMin -1 aprovavam
// medição péssima em aceite, e maxCalls 1e308 no gate D anulava o
// teto. [min, max, minExclusivo]; tetos generosos p/ v2 calibrar,
// absurdo reprova/cai no v1 em vez de afrouxar em silêncio.
const DOMINIO_TETO = {
  fps: [0, 1000, true],
  ms: [0, 10_000, true],
  calls: [0, 1_000_000, true],
  triangulos: [0, 1_000_000_000, true],
  pct: [0, 100, false],
  escala: [0, 1, true],
  bytes: [0, 1e12, true],
  bootMs: [0, 600_000, true],
  pixelRatio: [0, 4, true],
};
const valorNoDominio = (valor, [min, max, minExclusivo]) => finito(valor)
  && valor <= max && (minExclusivo ? valor > min : valor >= min);

export function tetosGateD(orcamento = ORCAMENTO_V1) {
  const g = ler(orcamento, 'gateD');
  const padrao = ORCAMENTO_V1.gateD;
  // Campo ilegível/fora do domínio vale o teto v1 declarado —
  // nunca lança nem inventa teto mais frouxo que o SSOT.
  const tetoGate = (campo, dominio) => {
    const valor = ler(ler(g, campo), 'valor');
    return valorNoDominio(valor, DOMINIO_TETO[dominio])
      ? valor : padrao[campo].valor;
  };
  const minSamples = ler(g, 'minSamples');
  return {
    minFpsMedian: tetoGate('minFpsMedian', 'fps'),
    maxCalls: tetoGate('maxCalls', 'calls'),
    maxTriangles: tetoGate('maxTriangles', 'triangulos'),
    maxFrameMsP95: tetoGate('maxFrameMsP95', 'ms'),
    // 0 amostras não prova nada e teto absurdo nunca fecha: fora
    // de 1..3600 (capacidade do perfSnapshot) vale o v1 declarado.
    minSamples: Number.isSafeInteger(minSamples)
      && minSamples >= 1 && minSamples <= 3600
      ? minSamples : padrao.minSamples,
  };
}

// Compara um valor com um teto; devolve null se dentro, senão a mensagem.
// direcao: 'max' (valor <= teto) ou 'min' (valor >= teto).
function violar(rotulo, valor, t, direcao) {
  if (!t || t.valor === null || t.valor === undefined) return null;
  const estourou = direcao === 'max' ? valor > t.valor : valor < t.valor;
  return estourou ? `${rotulo}: ${valor} ${direcao === 'max' ? '>' : '<'} teto ${t.valor} (origem ${t.origem})` : null;
}

// Orçamento fotografado e conferido na forma: teto sem objeto,
// calibrado não-booleano, valor não-finito (exceto null declarado
// de "sem teto"), cena sem nome/duplicada, canonica não-booleana
// ou pixelRatioMax inválido é orçamento malformado — reprova
// nomeado, nunca vira aviso nem teto frouxo silencioso. Sem a
// régua do canonica, 'true' coagido rebaixava a cena canônica a
// variante e buildCanonico errado por cena virava só aviso:
// aceite ok:true medindo outro build.
function fotografarOrcamento(bruto) {
  const tetosDe = (objeto, campos) => Object.fromEntries(
    campos.map((campo) => [campo, fotografarTeto(ler(objeto, campo))]));
  // Valor no domínio físico do campo; null ("sem teto") só onde
  // declarado — bytesAteJogavelMax pendente. Null nos demais virava
  // aviso e o aceite passava sem aquele gate (fps sem teto nenhum).
  const tetoValido = (t, dominio, aceitaNull = false) => t !== null
    && ((aceitaNull && t.valor === null)
      || valorNoDominio(t.valor, DOMINIO_TETO[dominio]))
    && (t.calibrado === true || t.calibrado === false);
  const cenasBrutas = fotografarLista(ler(bruto, 'cenas'));
  const cenas = (cenasBrutas ?? []).map((cena) => ({
    nome: ler(cena, 'nome'),
    canonica: ler(cena, 'canonica'),
    callsMax: fotografarTeto(ler(cena, 'callsMax')),
  }));
  const foto = {
    buildCanonico: ler(bruto, 'buildCanonico'),
    cenas,
    tetosCena: tetosDe(ler(bruto, 'tetosCena'),
      ['fpsMedianoMin', 'frameMsP95Max', 'cpuMsP95Max', 'triangulosMax',
        'longFramesPctMax', 'escalaQualidadeMin']),
    boot: tetosDe(ler(bruto, 'boot'), ['duracaoMsMax', 'bytesAteJogavelMax']),
    chunk: tetosDe(ler(bruto, 'chunk'), ['inicialGzipBytesMax', 'rapierGzipBytesMax']),
    pixelRatioMax: ler(ler(bruto, 'hardwareAlvo'), 'pixelRatioMax'),
  };
  const nomes = cenas.map((c) => c.nome);
  const dominiosCena = {
    fpsMedianoMin: 'fps', frameMsP95Max: 'ms', cpuMsP95Max: 'ms',
    triangulosMax: 'triangulos', longFramesPctMax: 'pct',
    escalaQualidadeMin: 'escala',
  };
  foto.malformado = typeof foto.buildCanonico !== 'string' || !foto.buildCanonico
    || cenasBrutas === null || cenas.length === 0
    || cenas.length > CENAS_MEDICAO_MAX
    || nomes.some((nome) => typeof nome !== 'string' || !nome)
    || new Set(nomes).size !== nomes.length
    || cenas.some((c) => typeof c.canonica !== 'boolean')
    || cenas.some((c) => !tetoValido(c.callsMax, 'calls'))
    || Object.entries(dominiosCena)
      .some(([campo, dominio]) => !tetoValido(foto.tetosCena[campo], dominio))
    || !tetoValido(foto.boot.duracaoMsMax, 'bootMs')
    || !tetoValido(foto.boot.bytesAteJogavelMax, 'bytes', true)
    || !tetoValido(foto.chunk.inicialGzipBytesMax, 'bytes')
    || !tetoValido(foto.chunk.rapierGzipBytesMax, 'bytes')
    || !valorNoDominio(foto.pixelRatioMax, DOMINIO_TETO.pixelRatio);
  return foto;
}

// Medição fotografada campo a campo: o conferido é o fotografado,
// ilegível reprova no nome do campo sem apagar o são ao lado.
function fotografarMedicao(bruta) {
  const camposCena = ['naoMedida', 'buildCanonico', 'fpsMediano', 'frameMsP95',
    'cpuMsP95', 'callsMax', 'triangulosMax', 'longFramesPct',
    'escalaQualidadeFinal', 'pixelRatioFinal'];
  const cenasBrutas = ler(bruta, 'cenas');
  let nomesCenas = [];
  try {
    if (cenasBrutas && typeof cenasBrutas === 'object') {
      nomesCenas = Object.keys(cenasBrutas);
    }
  } catch { nomesCenas = []; }
  const cenasExcedentes = nomesCenas.length > CENAS_MEDICAO_MAX;
  if (cenasExcedentes) nomesCenas = nomesCenas.slice(0, CENAS_MEDICAO_MAX);
  const cenas = {};
  for (const nome of nomesCenas) {
    const cena = ler(cenasBrutas, nome);
    cenas[nome] = cena && typeof cena === 'object'
      ? Object.fromEntries(camposCena.map((campo) => [campo, ler(cena, campo)]))
      : null;
  }
  const fallbackBruto = ler(bruta, 'fallback');
  let ehLista = false;
  try { ehLista = Array.isArray(fallbackBruto); } catch { ehLista = false; }
  const listaFallback = ehLista ? fotografarLista(fallbackBruto) : null;
  const fallbacks = ehLista
    ? (listaFallback ?? [ILEGIVEL]).map(textoSeguro)
    : (fallbackBruto ? [textoSeguro(fallbackBruto)] : []);
  const foco = ler(bruta, 'foco');
  const boot = ler(bruta, 'boot');
  const chunk = ler(bruta, 'chunk');
  return {
    modo: ler(bruta, 'modo'),
    buildCanonico: ler(bruta, 'buildCanonico'),
    approved: ler(bruta, 'approved'),
    contextLost: ler(bruta, 'contextLost'),
    fallbacks,
    cache: ler(bruta, 'cache'),
    foco: {
      hasFocus: ler(foco, 'hasFocus'),
      visibilityState: ler(foco, 'visibilityState'),
    },
    boot: {
      naoMedido: ler(boot, 'naoMedido'),
      duracaoMs: ler(boot, 'duracaoMs'),
      bytesAteJogavel: ler(boot, 'bytesAteJogavel'),
    },
    chunk: {
      inicialGzipBytes: ler(chunk, 'inicialGzipBytes'),
      rapierGzipBytes: ler(chunk, 'rapierGzipBytes'),
    },
    cenas,
    nomesCenas,
    cenasExcedentes,
  };
}

// medicao: { modo:'registro'|'aceite', buildCanonico, approved,
//   contextLost:false, fallback: boolean|string[],
//   foco:{hasFocus,visibilityState} (durante as cenas, não só no boot),
//   cache:'frio'|'quente',
//   boot:{duracaoMs(p95),bytesAteJogavel} | {naoMedido:motivo},
//   chunk:{inicialGzipBytes,rapierGzipBytes},
//   cenas:{ [nome]: { fpsMediano, frameMsP95, cpuMsP95, callsMax,
//     triangulosMax, longFramesPct, escalaQualidadeFinal,
//     pixelRatioFinal, buildCanonico? } | { naoMedida:motivo } } }
export function avaliarOrcamento(medicao, orcamento = ORCAMENTO_V1) {
  const falhas = [];
  const avisos = [];
  const porCena = {};
  const orc = fotografarOrcamento(orcamento);
  const m = fotografarMedicao(medicao ?? {});
  if (orc.malformado) {
    falhas.push('orçamento malformado: teto/cena/hardware fora do contrato (gate não decide com régua quebrada)');
    return {
      ok: false, falhas, avisos, porCena,
      modo: typeof m.modo === 'string' ? m.modo : null,
    };
  }
  const registro = m.modo === 'registro';
  if (m.modo !== 'registro' && m.modo !== 'aceite')
    falhas.push(`modo ausente/inválido: ${textoSeguro(m.modo)} (esperado registro|aceite)`);
  if (m.buildCanonico !== orc.buildCanonico)
    falhas.push(`buildCanonico: ${textoSeguro(m.buildCanonico)} != ${textoSeguro(orc.buildCanonico)} (pré-condição do bench)`);
  if (m.approved !== false)
    falhas.push(`approved: ${textoSeguro(m.approved)} != false (bench nunca aprova candidata)`);
  if (m.contextLost !== false)
    falhas.push(`contextLost: ${textoSeguro(m.contextLost)} != false (contexto WebGL perdido/omito invalida a medição)`);
  if (m.fallbacks.length) {
    // Eco limitado: a lista fotografada vai até LISTA_MAX itens e
    // o join cru gerava uma falha de dezenas de MB; os primeiros
    // nomeiam o fallback e o resto conta declarado, sem esconder
    // que houve mais (reprovação é a mesma).
    const exibidos = m.fallbacks.slice(0, 20).join(', ');
    const resto = m.fallbacks.length > 20
      ? ` (+${m.fallbacks.length - 20} outros)` : '';
    falhas.push(`fallback declarado reprova: ${exibidos}${resto}`);
  }
  if (m.cenasExcedentes)
    falhas.push(`cenas da medição acima do teto de ${CENAS_MEDICAO_MAX}: medição malformada`);
  if (m.cache !== 'frio' && m.cache !== 'quente')
    falhas.push(`cache não declarado: ${textoSeguro(m.cache)} (frio|quente faz parte da medição)`);
  const focoOk = m.foco.hasFocus === true && m.foco.visibilityState === 'visible';
  if (!focoOk) {
    const msg = `janela sem foco/oculta (hasFocus=${textoSeguro(m.foco.hasFocus)}, visibilityState=${textoSeguro(m.foco.visibilityState)})`;
    if (registro) avisos.push(`${msg} — registro headless, FPS não vale como aceite`);
    else falhas.push(`${msg} — execução de aceite inválida, não "FPS baixo"`);
  }

  // Dimensões só-aceite: em registro viram aviso mesmo calibradas.
  // bootDuracao também: tempo de boot na VM/headless não é o piso;
  // bytes de boot e chunk são determinísticos e reprovam nos dois modos.
  const soAceite = new Set(['fpsMedianoMin', 'frameMsP95Max', 'cpuMsP95Max', 'longFramesPctMax', 'escalaQualidadeMin', 'bootDuracao']);
  const conferir = (rotulo, valor, t, direcao, chave, faixa = null) => {
    if (!finito(valor)) { falhas.push(`${rotulo}: campo ausente/não-finito`); return; }
    // Domínio físico da medição: quantidade negativa (calls, ms, bytes),
    // % fora de 0..100 ou escala fora de (0,1] é medição impossível —
    // reprova nomeado nos dois modos, mesmo com teto não calibrado.
    // Sem isto, valor negativo passava em todo teto "max" e o aceite
    // aprovava com frameMsP95/calls/chunk negativos.
    if (faixa && (valor < faixa.min || (faixa.minExclusivo && valor === faixa.min) || valor > faixa.max)) {
      falhas.push(`${rotulo}: valor impossível ${valor} (esperado ${faixa.minExclusivo ? '>' : '>='} ${faixa.min}${faixa.max !== Infinity ? ` e <= ${faixa.max}` : ''})`);
      return;
    }
    if (!t || t.valor === null || t.valor === undefined) {
      avisos.push(`${rotulo}: sem teto v1 (${t?.origem ?? 'sem origem'}), só registro: ${valor}`);
      return;
    }
    const msg = violar(rotulo, valor, t, direcao);
    if (!msg) return;
    if (t.calibrado !== true) avisos.push(`${msg} — teto não calibrado, aviso até a 1ª medição de aceite`);
    else if (registro && soAceite.has(chave)) avisos.push(`${msg} — modo registro, só registro (aceite é PC focado)`);
    else falhas.push(msg);
  };

  for (const cenaDef of orc.cenas) {
    const nome = cenaDef.nome;
    const nomeEco = textoSeguro(nome); // eco no teto de 160, chave/lookup exatos
    const cena = m.cenas[nome];
    const falhasAntes = falhas.length;
    if (!cena) {
      falhas.push(`cena ${nomeEco}: ausente na medição`);
      porCena[nome] = { ok: false };
      continue;
    }
    // Não medida declarada (ex.: chuva no attach, sem adulterar a sessão):
    // uma falha nomeada de incompletude, não spam de campo ausente nem
    // número inventado. Aceite incompleto não passa.
    if (cena.naoMedida) {
      falhas.push(`cena ${nomeEco}: não medida (${textoSeguro(cena.naoMedida)}) — medição incompleta`);
      porCena[nome] = { ok: false, naoMedida: textoSeguro(cena.naoMedida) };
      continue;
    }
    if (cenaDef.canonica === true && cena.buildCanonico !== undefined && cena.buildCanonico !== orc.buildCanonico)
      falhas.push(`cena ${nomeEco}: buildCanonico ${textoSeguro(cena.buildCanonico)} != ${textoSeguro(orc.buildCanonico)}`);
    if (cenaDef.canonica !== true && cena.buildCanonico !== undefined && cena.buildCanonico !== null)
      avisos.push(`cena ${nomeEco}: variante declarada com buildCanonico=${textoSeguro(cena.buildCanonico)} (esperado null)`);
    const t = orc.tetosCena;
    // Medição acima do domínio físico (DOMINIO_TETO, a mesma
    // régua dos tetos) é impossível, não só estouro de teto:
    // FPS 1e308 aprovava pelo "min", e frame/cpu/boot/chunk/
    // bytes/calls 1e308 aprovavam o aceite com teto não
    // calibrado/sem teto (só aviso). Domínios generosos p/
    // qualquer jogador/hardware (escalável; GTX 750 é piso,
    // não teto) — valor são acima do teto segue aviso/falha
    // conforme calibração, como antes.
    conferir(`cena ${nomeEco} fpsMediano`, cena.fpsMediano, t.fpsMedianoMin, 'min', 'fpsMedianoMin', { min: 0, max: DOMINIO_TETO.fps[1] });
    conferir(`cena ${nomeEco} frameMsP95`, cena.frameMsP95, t.frameMsP95Max, 'max', 'frameMsP95Max', { min: 0, max: DOMINIO_TETO.ms[1] });
    conferir(`cena ${nomeEco} cpuMsP95`, cena.cpuMsP95, t.cpuMsP95Max, 'max', 'cpuMsP95Max', { min: 0, max: DOMINIO_TETO.ms[1] });
    conferir(`cena ${nomeEco} callsMax`, cena.callsMax, cenaDef.callsMax, 'max', 'callsMax', { min: 0, max: DOMINIO_TETO.calls[1] });
    conferir(`cena ${nomeEco} triangulosMax`, cena.triangulosMax, t.triangulosMax, 'max', 'triangulosMax', { min: 0, max: DOMINIO_TETO.triangulos[1] });
    conferir(`cena ${nomeEco} longFramesPct`, cena.longFramesPct, t.longFramesPctMax, 'max', 'longFramesPctMax', { min: 0, max: 100 });
    conferir(`cena ${nomeEco} escalaQualidadeFinal`, cena.escalaQualidadeFinal, t.escalaQualidadeMin, 'min', 'escalaQualidadeMin', { min: 0, max: 1, minExclusivo: true });
    conferir(`cena ${nomeEco} pixelRatioFinal`, cena.pixelRatioFinal,
      { valor: orc.pixelRatioMax, origem: 'hardware-alvo', calibrado: true },
      'max', 'pixelRatioFinal', { min: 0, max: DOMINIO_TETO.pixelRatio[1], minExclusivo: true });
    porCena[nome] = { ok: falhas.length === falhasAntes };
  }
  for (const nome of m.nomesCenas) {
    if (!orc.cenas.some((c) => c.nome === nome))
      avisos.push(`cena ${textoSeguro(nome)}: fora do orçamento v1 (vista nova = linha nova na tabela)`);
  }

  if (m.boot.naoMedido) {
    falhas.push(`boot: não medido (${textoSeguro(m.boot.naoMedido)}) — medição incompleta`);
  } else {
    // duracaoMs da medição é o p95 das repetições (teto é p95); p50 vai
    // registrado à parte no relatório do bench.
    conferir('boot duracaoMs (p95)', m.boot.duracaoMs, orc.boot.duracaoMsMax, 'max', 'bootDuracao', { min: 0, max: DOMINIO_TETO.bootMs[1] });
    conferir('boot bytesAteJogavel', m.boot.bytesAteJogavel, orc.boot.bytesAteJogavelMax, 'max', 'bootBytes', { min: 0, max: DOMINIO_TETO.bytes[1] });
  }
  conferir('chunk inicialGzipBytes', m.chunk.inicialGzipBytes, orc.chunk.inicialGzipBytesMax, 'max', 'chunkInicial', { min: 0, max: DOMINIO_TETO.bytes[1] });
  // Rapier sem chunk próprio (pré-Fase C) é registro honesto, não falha:
  // null declarado vira aviso; número acima do teto segue a regra normal.
  if (m.chunk.rapierGzipBytes === null || m.chunk.rapierGzipBytes === undefined)
    avisos.push('chunk rapierGzipBytes: sem chunk próprio ainda (Fase C pendente), só registro');
  else conferir('chunk rapierGzipBytes', m.chunk.rapierGzipBytes, orc.chunk.rapierGzipBytesMax, 'max', 'chunkRapier', { min: 0, max: DOMINIO_TETO.bytes[1] });

  return {
    ok: falhas.length === 0, falhas, avisos, porCena,
    modo: typeof m.modo === 'string' ? m.modo : null,
  };
}

export function percentil(valores, p) {
  // Lista ilegível/não-lista e p fora de [0,1] valem null declarado:
  // null lançava no filter e p NaN/negativo devolvia undefined, que
  // rio abaixo virava campo ausente sem nome.
  if (!finito(p) || p < 0 || p > 1) return null;
  const s = (fotografarLista(valores) ?? []).filter(finito).sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}
export const mediana = (valores) => percentil(valores, 0.5);

// Agrega amostras do bench (snapshot resumido a ~10 Hz) numa cena da
// medição. frameMsP95/cpuMsP95 são o máximo do p95 de janela do
// perfSnapshot (240 frames) — p50/p99 por frame exigem hook no jogo
// (main.js, integrador), registrado como pendência, não inventado aqui.
export function agregarAmostras(amostras) {
  // Amostras fotografadas campo a campo, uma leitura por campo:
  // getter hostil derrubava a agregação inteira e mutante entrava
  // com um valor na mediana e outro no máximo. Ilegível vale
  // ausente naquela amostra, a sã ao lado segue contando.
  const campos = ['fps', 'calls', 'triangles', 'frameMsP95', 'cpuMsP95',
    'geometries', 'textures', 'programs', 'longFrames', 'samples',
    'totalSamples', 'escala', 'pixelRatio', 'contextLost', 'foco',
    'visibilityState'];
  const a = (fotografarLista(amostras) ?? []).map((amostra) => (
    amostra && typeof amostra === 'object'
      ? Object.fromEntries(campos.map((campo) => [campo, ler(amostra, campo)]))
      : {}));
  const campo = (k) => a.map((s) => s[k]).filter(finito);
  // Sem spread: Math.max(...v) estoura a pilha com amostra longa.
  const max = (k) => {
    const v = campo(k);
    return v.length ? v.reduce((maior, x) => Math.max(maior, x)) : null;
  };
  const primeira = a[0] ?? {};
  const ultima = a[a.length - 1] ?? {};
  const dLong = finito(ultima.longFrames) && finito(primeira.longFrames)
    ? ultima.longFrames - primeira.longFrames : null;
  // Denominador é o total monotônico: `samples` do perfSnapshot é a
  // janela capada (240) e satura — delta dele dava % null ou
  // fabricado alto (48% medido em sonda p/ ~3% real). Gravação
  // antiga sem totalSamples cai p/ samples, declarado pelo campo.
  const chaveTotal = finito(ultima.totalSamples) && finito(primeira.totalSamples)
    ? 'totalSamples' : 'samples';
  const dSamples = finito(ultima[chaveTotal]) && finito(primeira[chaveTotal])
    ? ultima[chaveTotal] - primeira[chaveTotal] : null;
  return {
    amostras: a.length,
    fpsMediano: mediana(campo('fps')),
    fpsMin: campo('fps').length
      ? campo('fps').reduce((menor, x) => Math.min(menor, x)) : null,
    frameMsP95: max('frameMsP95'),
    cpuMsP95: max('cpuMsP95'),
    callsMax: max('calls'),
    callsMediano: mediana(campo('calls')),
    triangulosMax: max('triangles'),
    geometriesMax: max('geometries'),
    texturesMax: max('textures'),
    programsMax: max('programs'),
    // dLong negativo = contador resetado no meio da cena: % negativo
    // passava no teto em silêncio; vira null (reprova nomeado).
    longFramesPct: dLong !== null && dLong >= 0 && dSamples > 0 ? (dLong / dSamples) * 100 : null,
    escalaQualidadeFinal: finito(ultima.escala) ? ultima.escala : null,
    pixelRatioFinal: finito(ultima.pixelRatio) ? ultima.pixelRatio : null,
    contextLostAlgum: a.some((s) => s?.contextLost === true),
    focoSempre: a.length > 0 && a.every((s) => s?.foco === true && s?.visibilityState === 'visible'),
  };
}
