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

export const ORCAMENTO_V1 = Object.freeze({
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

export function tetosGateD(orcamento = ORCAMENTO_V1) {
  const g = orcamento.gateD;
  return {
    minFpsMedian: g.minFpsMedian.valor,
    maxCalls: g.maxCalls.valor,
    maxTriangles: g.maxTriangles.valor,
    maxFrameMsP95: g.maxFrameMsP95.valor,
    minSamples: g.minSamples,
  };
}

const finito = (v) => typeof v === 'number' && Number.isFinite(v);

// Compara um valor com um teto; devolve null se dentro, senão a mensagem.
// direcao: 'max' (valor <= teto) ou 'min' (valor >= teto).
function violar(rotulo, valor, t, direcao) {
  if (!t || t.valor === null || t.valor === undefined) return null;
  const estourou = direcao === 'max' ? valor > t.valor : valor < t.valor;
  return estourou ? `${rotulo}: ${valor} ${direcao === 'max' ? '>' : '<'} teto ${t.valor} (origem ${t.origem})` : null;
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
  const m = medicao ?? {};
  const registro = m.modo === 'registro';
  if (m.modo !== 'registro' && m.modo !== 'aceite')
    falhas.push(`modo ausente/inválido: ${m.modo ?? '<ausente>'} (esperado registro|aceite)`);
  if (m.buildCanonico !== orcamento.buildCanonico)
    falhas.push(`buildCanonico: ${m.buildCanonico ?? '<ausente>'} != ${orcamento.buildCanonico} (pré-condição do bench)`);
  if (m.approved !== false)
    falhas.push(`approved: ${m.approved ?? '<ausente>'} != false (bench nunca aprova candidata)`);
  if (m.contextLost !== false)
    falhas.push(`contextLost: ${m.contextLost ?? '<ausente>'} != false (contexto WebGL perdido/omito invalida a medição)`);
  const fallbacks = Array.isArray(m.fallback) ? m.fallback : (m.fallback ? [String(m.fallback)] : []);
  if (fallbacks.length) falhas.push(`fallback declarado reprova: ${fallbacks.join(', ')}`);
  if (m.cache !== 'frio' && m.cache !== 'quente')
    falhas.push(`cache não declarado: ${m.cache ?? '<ausente>'} (frio|quente faz parte da medição)`);
  const focoOk = m.foco?.hasFocus === true && m.foco?.visibilityState === 'visible';
  if (!focoOk) {
    const msg = `janela sem foco/oculta (hasFocus=${m.foco?.hasFocus ?? '<ausente>'}, visibilityState=${m.foco?.visibilityState ?? '<ausente>'})`;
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

  for (const cenaDef of orcamento.cenas) {
    const nome = cenaDef.nome;
    const cena = m.cenas?.[nome];
    const falhasAntes = falhas.length;
    if (!cena || typeof cena !== 'object') {
      falhas.push(`cena ${nome}: ausente na medição`);
      porCena[nome] = { ok: false };
      continue;
    }
    // Não medida declarada (ex.: chuva no attach, sem adulterar a sessão):
    // uma falha nomeada de incompletude, não spam de campo ausente nem
    // número inventado. Aceite incompleto não passa.
    if (cena.naoMedida) {
      falhas.push(`cena ${nome}: não medida (${cena.naoMedida}) — medição incompleta`);
      porCena[nome] = { ok: false, naoMedida: cena.naoMedida };
      continue;
    }
    if (cenaDef.canonica && cena.buildCanonico !== undefined && cena.buildCanonico !== orcamento.buildCanonico)
      falhas.push(`cena ${nome}: buildCanonico ${cena.buildCanonico} != ${orcamento.buildCanonico}`);
    if (!cenaDef.canonica && cena.buildCanonico !== undefined && cena.buildCanonico !== null)
      avisos.push(`cena ${nome}: variante declarada com buildCanonico=${cena.buildCanonico} (esperado null)`);
    const t = orcamento.tetosCena;
    conferir(`cena ${nome} fpsMediano`, cena.fpsMediano, t.fpsMedianoMin, 'min', 'fpsMedianoMin', { min: 0, max: Infinity });
    conferir(`cena ${nome} frameMsP95`, cena.frameMsP95, t.frameMsP95Max, 'max', 'frameMsP95Max', { min: 0, max: Infinity });
    conferir(`cena ${nome} cpuMsP95`, cena.cpuMsP95, t.cpuMsP95Max, 'max', 'cpuMsP95Max', { min: 0, max: Infinity });
    conferir(`cena ${nome} callsMax`, cena.callsMax, cenaDef.callsMax, 'max', 'callsMax', { min: 0, max: Infinity });
    conferir(`cena ${nome} triangulosMax`, cena.triangulosMax, t.triangulosMax, 'max', 'triangulosMax', { min: 0, max: Infinity });
    conferir(`cena ${nome} longFramesPct`, cena.longFramesPct, t.longFramesPctMax, 'max', 'longFramesPctMax', { min: 0, max: 100 });
    conferir(`cena ${nome} escalaQualidadeFinal`, cena.escalaQualidadeFinal, t.escalaQualidadeMin, 'min', 'escalaQualidadeMin', { min: 0, max: 1, minExclusivo: true });
    conferir(`cena ${nome} pixelRatioFinal`, cena.pixelRatioFinal,
      { valor: orcamento.hardwareAlvo.pixelRatioMax, origem: 'hardware-alvo', calibrado: true },
      'max', 'pixelRatioFinal', { min: 0, max: Infinity, minExclusivo: true });
    porCena[nome] = { ok: falhas.length === falhasAntes };
  }
  for (const nome of Object.keys(m.cenas ?? {})) {
    if (!orcamento.cenas.some((c) => c.nome === nome))
      avisos.push(`cena ${nome}: fora do orçamento v1 (vista nova = linha nova na tabela)`);
  }

  if (m.boot?.naoMedido) {
    falhas.push(`boot: não medido (${m.boot.naoMedido}) — medição incompleta`);
  } else {
    // duracaoMs da medição é o p95 das repetições (teto é p95); p50 vai
    // registrado à parte no relatório do bench.
    conferir('boot duracaoMs (p95)', m.boot?.duracaoMs, orcamento.boot.duracaoMsMax, 'max', 'bootDuracao', { min: 0, max: Infinity });
    conferir('boot bytesAteJogavel', m.boot?.bytesAteJogavel, orcamento.boot.bytesAteJogavelMax, 'max', 'bootBytes', { min: 0, max: Infinity });
  }
  conferir('chunk inicialGzipBytes', m.chunk?.inicialGzipBytes, orcamento.chunk.inicialGzipBytesMax, 'max', 'chunkInicial', { min: 0, max: Infinity });
  // Rapier sem chunk próprio (pré-Fase C) é registro honesto, não falha:
  // null declarado vira aviso; número acima do teto segue a regra normal.
  if (m.chunk?.rapierGzipBytes === null || m.chunk?.rapierGzipBytes === undefined)
    avisos.push('chunk rapierGzipBytes: sem chunk próprio ainda (Fase C pendente), só registro');
  else conferir('chunk rapierGzipBytes', m.chunk.rapierGzipBytes, orcamento.chunk.rapierGzipBytesMax, 'max', 'chunkRapier', { min: 0, max: Infinity });

  return { ok: falhas.length === 0, falhas, avisos, porCena, modo: m.modo ?? null };
}

export function percentil(valores, p) {
  const s = valores.filter(finito).sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}
export const mediana = (valores) => percentil(valores, 0.5);

// Agrega amostras do bench (snapshot resumido a ~10 Hz) numa cena da
// medição. frameMsP95/cpuMsP95 são o máximo do p95 de janela do
// perfSnapshot (240 frames) — p50/p99 por frame exigem hook no jogo
// (main.js, integrador), registrado como pendência, não inventado aqui.
export function agregarAmostras(amostras) {
  const a = Array.isArray(amostras) ? amostras : [];
  const campo = (k) => a.map((s) => s?.[k]).filter(finito);
  const max = (k) => { const v = campo(k); return v.length ? Math.max(...v) : null; };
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
    fpsMin: campo('fps').length ? Math.min(...campo('fps')) : null,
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
