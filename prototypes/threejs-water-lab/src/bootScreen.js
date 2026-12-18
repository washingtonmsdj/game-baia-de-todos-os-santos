// Tela de carregamento/erro do boot (Bay of All Saints).
//
// Antes: #loading era só texto solto, progresso só nos setores da
// cidade e o catch mostrava error.message cru — sem etapa, sem dica,
// sem retry, e um fetch travado ficava mudo para sempre (o smoke só
// via timeout). Agora cada etapa do boot é nomeada com progresso
// ponderado, atraso vira aviso visível e erro vira tela com tipo,
// etapa onde parou, dica acionável e botão de tentar de novo.
// O estado fica em window.__ALL_SAINTS_BOOT__ desde o início, então
// smoke/diagnóstico lê etapa/erro mesmo quando o boot morre antes de
// expor __ALL_SAINTS__.
//
// Timeout duro por etapa: cada etapa tem timeoutMs de prazo SEM
// progresso (progressoCidade/setor concluído renova o prazo da cidade;
// nas etapas de fetch único, é o prazo total). Ao estourar, o
// AbortController da etapa aborta os fetches em voo e executar()
// rejeita com BootTimeoutError nomeando a etapa — fetch travado não
// fica mais mudo para sempre. O signal entra por um wrapper temporário
// do fetch global, restaurado ao fim da etapa, para alcançar também
// loaders que chamam fetch direto (manifest/setores/carro) sem mudar
// a assinatura deles — só fetch sem signal no init: quem já traz
// signal no init (prefetch de outra etapa) tem dono/prazo e não
// herda o timeout da etapa em voo; o signal de um Request (loader
// do Three) é combinado com o da etapa. Override p/ smoke:
// opcoes.timeoutMs (main lê
// ?bootTimeoutMs=) troca o prazo de todas as etapas. Cargas disparadas
// antes da etapa (costa/curbs/crossings/NPC) nascem via
// boot.prefetch(id, iniciar) já com signal: o timeout da etapa e o
// falhar() abortam o download em voo; pronto() só limpa o registro.
// Override acima do teto do setTimeout (>= 2^31, ex. ?bootTimeoutMs=
// gigante) reprova nomeado na criação/etapa — sem isso o prazo
// transbordava p/ ~1 ms e o boot morria com timeout mentiroso.

import { TIMEOUT_MAX_MS, timeoutValido } from './runtime/sectorStreamingCore.mjs';
import { mensagemDeErro, escaparHtml } from './erroCore.mjs';
import { elementoUtilizavel, ligarOuvinte, desligarOuvinte, definirAtributo, removerAtributo, mexerClasse, lerDataset, objetoOpcoes, campoOpcoes, campoEvento, CAMPO_ILEGIVEL, escreverCampo } from './dialogoFoco.js';

// Re-export: a régua mora no núcleo puro (erroCore) p/ streaming/
// restore/loaders reusarem sem ciclo com o boot; quem já importava
// daqui (menu/HUD) segue importando daqui.
export { mensagemDeErro };

export const ETAPAS_BOOT = [
  { id: 'manifest', rotulo: 'Manifesto do mundo (runtime.json)', peso: 1, timeoutMs: 45000 },
  { id: 'slice', rotulo: 'Slice urbano da release', peso: 1, timeoutMs: 45000 },
  { id: 'redes', rotulo: 'Redes viária e de semáforo', peso: 1, timeoutMs: 45000 },
  { id: 'veiculo-meta', rotulo: 'Metadados do veículo', peso: 0.5, timeoutMs: 30000 },
  { id: 'renderer', rotulo: 'Renderer WebGL', peso: 0.5, timeoutMs: 30000 },
  { id: 'chao', rotulo: 'Superfície do chão', peso: 1, timeoutMs: 90000 },
  { id: 'cidade', rotulo: 'Cidade oficial (setores)', peso: 6, timeoutMs: 120000 },
  { id: 'costa', rotulo: 'Costa autoral (setores)', peso: 1, timeoutMs: 90000 },
  { id: 'npc', rotulo: 'Fonte de pedestres/NPC', peso: 1, timeoutMs: 45000 },
  { id: 'simulacao', rotulo: 'Simulação urbana', peso: 0.5, timeoutMs: 30000 },
  { id: 'curbs', rotulo: 'Meio-fio autoral (curbs)', peso: 0.5, timeoutMs: 30000 },
  { id: 'fisica-jogador', rotulo: 'Física e jogador', peso: 1, timeoutMs: 90000 },
  { id: 'vista', rotulo: 'Vista de tráfego', peso: 1, timeoutMs: 90000 },
  { id: 'crossings', rotulo: 'Travessias (crossings)', peso: 0.5, timeoutMs: 30000 },
  { id: 'agua', rotulo: 'Água experimental', peso: 1, timeoutMs: 60000 },
  { id: 'pronto', rotulo: 'Pronto', peso: 0.5, timeoutMs: null },
];
// Congelado fundo (mesma regua dos vocabularios clima/camera):
// importador mutando etapa apagava o prazo sem progresso dela
// (timeoutMs null) ou o peso, e o boot voltava a pendurar mudo.
for (const etapa of ETAPAS_BOOT) Object.freeze(etapa);
Object.freeze(ETAPAS_BOOT);

const PESO_TOTAL = ETAPAS_BOOT.reduce((soma, etapa) => soma + etapa.peso, 0);

// Re-export: o escape mora no nucleo puro (erroCore); quem ja
// importava daqui segue importando daqui.
export { escaparHtml };

// Teto de texto da fronteira do boot (mesma regua de eco dos
// snapshots irmaos): detalhe/mensagem gigantes (dado corrompido,
// erro com payload) inchavam innerHTML, historico e o JSON do
// snapshot sem limite (sonda: 5 MB de detalhe + 5 MB de mensagem
// = JSON de 15 MB). Detalhe real e curto ('12/25 setores');
// mensagem de erro segue generosa p/ a causa caber na tela. O eco
// curto (id de etapa, rotulo, valor de override) segue o teto do
// detalhe: id/rotulo/valor de 1 MB viravam mensagem de erro de
// 1 MB, e a etapa publicada do BootTimeoutError idem.
export const DETALHE_BOOT_MAX = 160;
export const MENSAGEM_ERRO_BOOT_MAX = 1000;
const ecoBoot = (texto) => texto.slice(0, DETALHE_BOOT_MAX);

export class BootTimeoutError extends Error {
  constructor(etapaId, rotulo, timeoutMs) {
    // Fronteira do construtor: rotulo/etapa Symbol ou objeto e
    // timeoutMs Symbol/string/NaN/absurdo lancavam na interpolacao
    // ou publicavam prazo mentiroso ('NaNs', string no snapshot)
    // em vez do erro nomeado. So texto nao-vazio e prazo da regua
    // timeoutValido valem; o resto cai no declarado (etapa
    // 'desconhecida', rotulo da etapa, timeoutMs null) — o
    // classificarErroBoot ja omitia etapa/prazo fora do contrato.
    const etapa = typeof etapaId === 'string' && etapaId.trim()
      ? ecoBoot(etapaId) : 'desconhecida';
    const rotuloValido = typeof rotulo === 'string' && rotulo.trim()
      ? ecoBoot(rotulo) : etapa;
    const prazo = timeoutValido(timeoutMs) ? timeoutMs : null;
    super(`Tempo esgotado na etapa "${rotuloValido}" (${etapa}): sem progresso ${prazo === null ? '(prazo inválido)' : `por ${Math.round(prazo / 1000)}s`}; fetch abortado.`);
    this.name = 'BootTimeoutError';
    this.tipo = 'tempo-esgotado';
    this.etapa = etapa;
    this.timeoutMs = prazo;
  }
}

// Relogio injetado so vale numero finito de verdade (regua unica
// boot/menu inicial): agora/agoraPerf malformados (nao-funcao,
// retorno NaN/string ou funcao que lanca) derrubavam a criacao ou
// imprimiam "NaNs" e snapshot com duracao NaN/interativo mentiroso.
// Quebrou depois de valer, congela no ultimo instante valido em
// vez de saltar p/ o relogio real no meio da sessao; sem nenhum
// valido, vale o fallback (Date.now/performance.now) ou null.
// O congelamento so vale p/ o relogio injetado que ja valeu: sem
// injecao (o caminho real do main), o fallback e o relogio vivo e
// precisa avancar a cada leitura — cachear o primeiro fallback
// congelava boot/menu no instante da criacao (atraso nunca
// declarava, ETA/dica/segundos parados, duracao 0 p/ sempre).
// Monotonico: o fallback real e Date.now(), que volta com ajuste
// de relogio/NTP — salto p/ tras zerava o decorrido, suprimia o
// aviso de atraso e fazia o restante do prazo passar do proprio
// timeoutMs (90 s restantes num prazo de 30 s). Leitura menor que
// a ultima vale a ultima, ate o relogio alcancar; avanco segue
// vivo. Injetado que so vale depois do fallback ancora no ultimo
// instante ja publicado (epocas podem diferir, ex.:
// performance.now x Date.now) e avanca a partir dele, sem salto.
export function criarRelogioSeguro(fn, fallback) {
  let ultimo = null;
  let ultimoInjetado = null;
  let deslocamentoInjetado = 0;
  let injetadoJaValeu = false;
  return () => {
    try {
      const valor = fn?.();
      if (Number.isFinite(valor)) {
        if (!injetadoJaValeu) {
          injetadoJaValeu = true;
          deslocamentoInjetado = ultimo === null ? 0 : ultimo - valor;
        }
        const candidato = valor + deslocamentoInjetado;
        ultimoInjetado = ultimoInjetado === null
          ? candidato : Math.max(ultimoInjetado, candidato);
        ultimo = ultimoInjetado;
        return ultimo;
      }
    } catch { /* relogio quebrado: congela/fallback abaixo */ }
    if (injetadoJaValeu && ultimoInjetado !== null) return ultimoInjetado;
    try {
      const valor = fallback?.();
      if (Number.isFinite(valor)) {
        ultimo = ultimo === null ? valor : Math.max(ultimo, valor);
        return ultimo;
      }
    } catch { /* sem relogio utilizavel */ }
    return ultimo;
  };
}

const campoErro = (error, chave) => {
  try { return error?.[chave]; } catch { return undefined; }
};

// Classifica o erro do boot em tipo + dica acionável. Não inventa
// causa: sem padrão conhecido, tipo 'desconhecido' e a mensagem crua
// continua visível na tela.
export function classificarErroBoot(error) {
  // Classifica no texto inteiro; o eco publicado tem teto acima.
  const mensagemBruta = mensagemDeErro(error);
  const mensagem = mensagemBruta.slice(0, MENSAGEM_ERRO_BOOT_MAX);
  const nomeBruto = campoErro(error, 'name');
  const nome = typeof nomeBruto === 'string' ? nomeBruto : '';
  // Timeout estruturado (tipo/nome do proprio boot) classifica antes
  // das heuristicas de mensagem: o rotulo da etapa 'renderer' e
  // "Renderer WebGL" e a mensagem do BootTimeoutError cita WebGL e
  // fetch — sem isto o timeout dela virava 'webgl' (dica de contexto
  // caido) e perdia etapa/timeoutMs do snapshot. AbortError/texto
  // solto seguem depois de LFS/WebGL, como antes.
  const classeTimeout = () => {
    // Etapa/prazo so entram se forem do contrato do boot: erro
    // externo (AbortError de outro sistema) com etapa fora de
    // ETAPAS_BOOT — ou objeto — sobrescrevia a etapa conhecida no
    // falhar() e a tela anunciava "Parou em: [object Object]";
    // timeoutMs fora da regua (string, >= 2^31) idem no snapshot.
    // Sem etapa valida, vale a etapa vigente do boot.
    const etapaBruta = campoErro(error, 'etapa');
    const etapa = ETAPAS_BOOT.some((e) => e.id === etapaBruta)
      ? etapaBruta : null;
    const timeoutMs = campoErro(error, 'timeoutMs');
    return {
      tipo: 'tempo-esgotado',
      titulo: 'Etapa do boot sem progresso',
      dica: 'Uma etapa não respondeu no prazo e o fetch foi abortado. Confira se o servidor local (Vite) está de pé e se o PC não está saturado, depois tente de novo.',
      mensagem,
      ...(etapa ? { etapa } : {}),
      ...(timeoutValido(timeoutMs) ? { timeoutMs } : {}),
    };
  };
  if (campoErro(error, 'tipo') === 'tempo-esgotado' || nome === 'BootTimeoutError') {
    return classeTimeout();
  }
  if (/git-lfs|Unexpected token 'v'|"version https/i.test(mensagemBruta)) {
    return {
      tipo: 'asset-lfs',
      titulo: 'Asset ainda é ponteiro Git LFS',
      dica: 'Um arquivo do boot não foi materializado (ponteiro LFS de ~132 bytes). Materialize com git lfs pull do caminho ou rode o package de novo; recarregar sozinho não resolve.',
      mensagem,
    };
  }
  if (/webgl|context.*lost|renderiza/i.test(mensagemBruta)) {
    return {
      tipo: 'webgl',
      titulo: 'Renderização WebGL interrompida',
      dica: 'O contexto WebGL caiu (GPU/driver ou aba pesada). Recarregue a página; se repetir, feche outras abas/janelas pesadas.',
      mensagem,
    };
  }
  if (nome === 'AbortError' || /timeout|timed out|tempo esgotado/i.test(mensagemBruta)) {
    return classeTimeout();
  }
  if (/\b404\b|not found|não encontrado|nao encontrado|pacote de runtime ausente|manifesto incompleto|contrato de runtime/i.test(mensagemBruta)) {
    return {
      tipo: 'asset-ausente',
      titulo: 'Arquivo do mundo não encontrado',
      dica: 'Falta um asset/dado da release (ex.: runtime.json ou setor). Rode o package (tools/runtime/package_world.py) e tente de novo.',
      mensagem,
    };
  }
  if (/failed to fetch|networkerror|load failed|err_connection|fetch/i.test(mensagemBruta)) {
    return {
      tipo: 'rede',
      titulo: 'Falha de rede ao carregar o mundo',
      dica: 'Um fetch do boot não completou. Confira o servidor local e a URL, depois tente de novo.',
      mensagem,
    };
  }
  let sintaxe = false;
  try { sintaxe = error instanceof SyntaxError; } catch { /* proxy ilegivel */ }
  if (sintaxe || /unexpected token|is not valid json|json/i.test(mensagemBruta)) {
    return {
      tipo: 'dado-invalido',
      titulo: 'Dado do mundo inválido',
      dica: 'Um JSON do boot veio quebrado ou de outra release. Regenere o package e confira a proveniência antes de recarregar.',
      mensagem,
    };
  }
  return {
    tipo: 'desconhecido',
    titulo: 'Falha ao abrir o teste',
    dica: 'Veja a etapa e a mensagem abaixo; o console do navegador tem o erro completo.',
    mensagem,
  };
}

// Fracao so numero finito de verdade: Number(true)=1 e
// Number('0.5'/[0.5])=0.5 coagiam flag/string/array em avanco da
// etapa pesada (cidade "pronta" sem setor nenhum), e Infinity
// idem pelo clamp. Fora da regua vale o inicio da etapa, como
// omitido; finito fora de [0,1] segue clampado.
const fracaoEtapaValida = (fracaoEtapa) => (Number.isFinite(fracaoEtapa)
  ? Math.min(1, Math.max(0, fracaoEtapa)) : 0);

function progressoPonderado(etapaId, fracaoEtapa) {
  const indice = ETAPAS_BOOT.findIndex((etapa) => etapa.id === etapaId);
  if (indice < 0) return null;
  const antes = ETAPAS_BOOT.slice(0, indice).reduce((soma, etapa) => soma + etapa.peso, 0);
  const fracao = fracaoEtapaValida(fracaoEtapa);
  return Math.min(1, (antes + ETAPAS_BOOT[indice].peso * fracao) / PESO_TOTAL);
}

// Ausente/<=0 = sem override (main passa null); presente e acima do
// teto (timeoutValido, SSOT do streaming) é inválido nomeado, nunca
// clamp silencioso nem overflow p/ ~1 ms. Tipo nao-numero presente
// tambem reprova nomeado: Number(true)=1/[30]=30/'30'=30 coagia um
// flag/array/string em prazo de verdade (true matava a etapa em
// 1 ms com timeout mentiroso) — timeoutValido ja exige numero.
function resolverTimeoutOverride(valor, origem) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor !== 'number' || (valor > 0 && !timeoutValido(valor))) {
    // Valor ilegivel (Object.create(null), toString que lanca, array
    // com elemento assim) nao pode trocar a reprovacao nomeada por
    // TypeError cru dentro do String() da propria mensagem.
    let descricao;
    try { descricao = ecoBoot(String(valor)); } catch { descricao = typeof valor; }
    throw new Error(`bootScreen: ${origem} inválido ${descricao} (teto ${TIMEOUT_MAX_MS}ms; >= 2^31 transborda o setTimeout)`);
  }
  return valor > 0 ? valor : null;
}

// Rotulo de id p/ mensagem de erro sem invocar conversao do
// chamador: id Symbol/objeto sem prototipo/toString hostil lancava
// TypeError/boom cru na interpolacao de executar/prefetch (inclusive
// no terminal, antes da validacao do id do prefetch), trocando o
// erro nomeado. So texto e primitivo ecoavel valem; o resto vale
// 'ilegivel' declarado, sem toString alheio.
const rotuloIdBoot = (id) => {
  try {
    if (typeof id === 'string') return ecoBoot(id);
    if (id === null || id === undefined || typeof id === 'number'
      || typeof id === 'boolean' || typeof id === 'bigint') return ecoBoot(String(id));
  } catch { /* proxy revogado: ilegivel abaixo */ }
  return 'ilegivel';
};

// Signal do fetch (SSOT wrapper da etapa/prefetch): so AbortSignal
// de verdade entra na combinacao — objeto falso com
// aborted/addEventListener (fake/lab) fazia o AbortSignal.any
// lancar TypeError sincrono e derrubava a etapa, e getter hostil
// em init.signal/entrada.signal (ou spread do init com getter
// hostil em outra chave) lancava o erro cru antes de o fetch
// existir, em vez de o prazo da etapa/prefetch governar a carga.
// Signal ilegivel/falso vale sem dono declarado: vale o signal
// da etapa/prefetch. A copia do init nao invoca getter do
// chamador (descritores quando o spread lanca): quem le o resto
// do init e o fetch original, com o erro dele se houver.
const sinalRealFetch = (valor) => {
  try {
    return typeof AbortSignal !== 'undefined' && valor instanceof AbortSignal;
  } catch { return false; }
};
const lerSignalFetch = (obj) => {
  try { return obj?.signal; } catch { return undefined; }
};
function combinarSinaisFetch(sinais) {
  const reais = [...new Set(sinais.filter(sinalRealFetch))];
  return reais.length > 1 && AbortSignal.any
    ? AbortSignal.any(reais) : reais[0];
}
function copiarInitFetch(init, sinal) {
  let copia;
  try { copia = { ...init }; } catch {
    copia = {};
    try {
      for (const [chave, descritor]
        of Object.entries(Object.getOwnPropertyDescriptors(init))) {
        if (chave === 'signal' || !descritor.enumerable) continue;
        try { Object.defineProperty(copia, chave, descritor); } catch { /* chave ilegivel vale ausente */ }
      }
    } catch { /* init ilegivel vale {} + signal da etapa/prefetch */ }
  }
  copia.signal = sinal;
  return copia;
}

export function createBootScreen(elemento, opcoesBrutas = {}) {
  elemento = elementoUtilizavel(elemento);
  // Fronteira de opcoes: null/primitivo nao derruba a criacao, e
  // flag ligada por padrao (timer/captura global) so liga omitida
  // ou true de verdade — 'false'/1 coagidos ligavam o timer e os
  // listeners globais que derrubam o boot, invertendo o declarado
  // (mesma regua das flags de audio/ceu/ajuda). Periodo/aviso fora
  // da regua (NaN/<=0/acima do teto do setTimeout) cai no padrao:
  // aviso NaN nunca declarava atraso e negativo declarava na hora.
  // Cada campo lido uma vez e protegido (regua objetoOpcoes/
  // campoOpcoes do dialogoFoco, SSOT das telas): getter hostil nas
  // opcoes derrubava a criacao do boot na leitura crua, e campo
  // mutante (avisoAposMs lido 4x) validava um valor e usava outro.
  // Ilegivel vale o padrao declarado do campo, sem apagar os sãos.
  const opcoes = objetoOpcoes(opcoesBrutas);
  const campo = (chave, padrao) => campoOpcoes(opcoes, chave, padrao);
  const ligadoPorPadrao = (valor) => valor === undefined || valor === true;
  const relogio = criarRelogioSeguro(campo('agora', null), () => Date.now());
  const agora = () => relogio() ?? 0;
  // Retry so vale funcao de verdade: onRetry 'false'/1 (truthy) era
  // chamado cru no clique e lancava TypeError, matando justamente
  // o "Tentar de novo" da tela de erro. Malformado cai no reload
  // padrao, como omitido (mesma regua dos callbacks da pausa/ajuda).
  const onRetryBruto = campo('onRetry', null);
  const aoRetry = typeof onRetryBruto === 'function'
    ? onRetryBruto : () => globalThis.location?.reload?.();
  const avisoBruto = campo('avisoAposMs', null);
  const avisoAposMs = typeof avisoBruto === 'number'
    && Number.isFinite(avisoBruto) && avisoBruto > 0
    && avisoBruto <= TIMEOUT_MAX_MS ? avisoBruto : 20000;
  const timeoutOverrideMs = resolverTimeoutOverride(campo('timeoutMs', null), 'timeoutMs (override ?bootTimeoutMs=)');
  const onChangeBruto = campo('onChange', null);
  const timerBruto = campo('timer', undefined);
  const capturarErrosBruto = campo('capturarErrosGlobais', undefined);
  const estado = {
    status: 'carregando',
    etapa: null,
    rotulo: 'Inicializando',
    detalhe: null,
    progresso: 0,
    erro: null,
    atrasado: false,
    iniciadoEm: agora(),
    atualizadoEm: agora(),
    historico: [],
    timeout: null,
    erroRuntime: null,
    // So o erro que NASCEU de contextoPerdido apos pronto pode ser
    // limpo por contextoRestaurado; falhar() classificado 'webgl'
    // (ex.: renderer nao subiu) nao vira pronto num restore alheio.
    erroDeContexto: false,
  };
  let timer = null;
  let disposed = false;
  let aoErroGlobal = null;
  let aoRejeicaoGlobal = null;
  // Contrato p/ quem espelha o boot (tela de inicio, lane 7): assinar(fn)
  // recebe o snapshot a cada mudanca real (etapa/progresso/atraso/erro/
  // pronto) e devolve a funcao de cancelar; opcoes.onChange e o atalho
  // de um assinante so. Sem assinante, custo zero. Polling de snapshot()
  // continua valendo (compatibilidade), mas nao e mais necessario.
  const assinantes = new Set();
  function notificar() {
    if (!assinantes.size && typeof onChangeBruto !== 'function') return;
    // Foto propria por destinatario, tirada na entrega: o mesmo
    // snapshot compartilhado fazia o onChange/assinante que muta o
    // recebido (status='pronto', progresso=1) envenenar o menu
    // espelho seguinte, que entrava como se a cidade estivesse
    // pronta com o boot ainda carregando — mesma regua "snapshot
    // e fotografia" dos paineis. Tirar na entrega tambem fecha a
    // notificacao aninhada: assinante que avanca a etapa dentro
    // do callback fazia o seguinte receber a etapa nova e depois
    // a velha da notificacao externa, regredindo o espelho.
    try { onChangeBruto?.(api.snapshot()); } catch { /* assinante nao derruba o boot */ }
    for (const fn of [...assinantes]) {
      try { fn(api.snapshot()); } catch { /* idem */ }
    }
  }
  // Execucoes podem se sobrepor (etapas em paralelo): conjunto, nao
  // um slot unico — slot unico vazava o wrapper de fetch da primeira
  // e o progresso so renovava o prazo da ultima.
  const execucoesAtivas = new Set();
  // O snapshot expoe um timeout so, mas execucoes paralelas tem um
  // prazo cada: vale o da ultima etapa iniciada/renovada ainda ativa.
  // Sem restaurar o anterior ao terminar a vigente, a etapa lenta
  // seguia armada com o snapshot declarando timeout null.
  let ordemPrazo = 0;
  function sincronizarTimeoutSnapshot() {
    let vigente = null;
    for (const execucao of execucoesAtivas) {
      if (!execucao.encerrada && execucao.prazoEm != null
        && (!vigente || execucao.ordemPrazo > vigente.ordemPrazo)) {
        vigente = execucao;
      }
    }
    estado.timeout = vigente ? {
      etapa: vigente.id, timeoutMs: vigente.timeoutMs,
      prazoEm: vigente.prazoEm, execucao: vigente,
    } : null;
  }
  let ultimoProgressoCidade = -1;
  // Ultima declaracao de etapa (id+detalhe), declaracoes ja vistas
  // e maior fracao ja vista por etapa: repetir declaracao sem
  // fracao maior nao e progresso (ver etapa()). O conjunto tem teto
  // como o historico: detalhe unico em loop nao infla a memoria do
  // boot, e o ciclo curto (alternar A/B) segue dentro dele.
  let ultimaDeclaracaoEtapa = null;
  const declaracoesEtapaVistas = new Set();
  const maiorFracaoPorEtapa = new Map();
  let fetchOriginalGlobal = null;
  let fetchWrapperGlobal = null;
  function instalarWrapperFetch() {
    if (fetchWrapperGlobal || typeof globalThis.fetch !== 'function') return;
    fetchOriginalGlobal = globalThis.fetch;
    fetchWrapperGlobal = (entrada, init = {}) => {
      // Fetch com signal DE VERDADE no init ja tem dono/prazo
      // (prefetch de outra etapa via fetchComSinal): somar o signal
      // da etapa em voo fazia o timeout dela abortar download
      // alheio — timeout de npc derrubava o prefetch de
      // curbs/crossings, que degradava nomeado sem o prazo dele
      // estourar. Signal falso/ilegivel no init nao e dono (regua
      // acima): desviar por qualquer truthy deixava esse fetch
      // fora do abort do prazo, ao contrario do fetchComSinal.
      if (sinalRealFetch(lerSignalFetch(init))) {
        return fetchOriginalGlobal(entrada, init);
      }
      const sinais = [...execucoesAtivas]
        .map((e) => e.controller?.signal).filter(Boolean);
      // Request sempre traz signal (padrao ou do loader, ex.:
      // FileLoader do Three faz fetch(new Request(url, {signal}))),
      // entao entrada.signal nao prova dono/prazo: desviar por ele
      // deixava o download do loader fora do abort do timeout — a
      // corrida rejeitava, mas o fetch seguia e a tarefa concluía
      // apos o erro. Combina o signal do Request com o da etapa:
      // aborta quem disparar primeiro, sem perder o do loader.
      // Request ja abortado nao ressuscita com o signal da etapa.
      const sinalEntrada = lerSignalFetch(entrada);
      if (sinalRealFetch(sinalEntrada)) {
        if (sinalEntrada.aborted) return fetchOriginalGlobal(entrada, init);
        sinais.push(sinalEntrada);
      }
      return fetchOriginalGlobal(entrada,
        copiarInitFetch(init, combinarSinaisFetch(sinais)));
    };
    globalThis.fetch = fetchWrapperGlobal;
  }
  function removerWrapperFetchSeOcioso() {
    if (execucoesAtivas.size || !fetchWrapperGlobal) return;
    if (globalThis.fetch === fetchWrapperGlobal) globalThis.fetch = fetchOriginalGlobal;
    fetchWrapperGlobal = null;
    fetchOriginalGlobal = null;
  }
  // Historico e diagnostico, nao log infinito: teto com os mais
  // recentes (progresso de setores nao infla snapshot/notificacao).
  function registrarHistorico(item) {
    estado.historico.push(item);
    if (estado.historico.length > 200) {
      estado.historico.splice(0, estado.historico.length - 200);
    }
  }

  function registrarErroRuntime(error, extra = {}) {
    estado.erroRuntime = {
      mensagem: mensagemDeErro(error).slice(0, MENSAGEM_ERRO_BOOT_MAX),
      em: agora(), ...extra };
  }
  // Prefetches nascem ANTES da etapa que os aguarda (paralelismo do main);
  // sem signal na criacao, timeout/erro da etapa nao abortava o download
  // em voo. Cada prefetch registra um AbortController por id de etapa;
  // executar() aborta o prefetch da propria etapa no timeout, falhar()
  // aborta todos os pendentes, pronto() limpa o registro SEM abortar
  // (streaming pos-boot nao pode morrer com o boot).
  const prefetches = new Map(); // id -> Set<AbortController> (mesmo id pode repetir)
  function abortarPrefetches(motivo, filtro = () => true) {
    for (const [id, controllers] of [...prefetches]) {
      if (!filtro(id)) continue;
      prefetches.delete(id);
      for (const controller of controllers) {
        if (!controller.signal.aborted) controller.abort(motivo);
      }
    }
  }
  // Encerra execucoes ativas sem deixar timer/wrapper para tras.
  // falhar: aborta e rejeita a corrida; pronto/dispose: so desarma o
  // prazo (a tarefa segue, mas timeout tardio nao derruba o pronto).
  function encerrarExecucoes(motivo, rejeitar) {
    for (const execucao of [...execucoesAtivas]) {
      execucao.encerrada = true;
      if (execucao.prazoTimer != null) clearTimeout(execucao.prazoTimer);
      execucoesAtivas.delete(execucao);
      if (rejeitar) {
        execucao.controller?.abort(motivo);
        execucao.rejeitar?.(motivo);
      }
    }
    estado.timeout = null;
    removerWrapperFetchSeOcioso();
  }

  function render() {
    if (!elemento) return;
    const pct = estado.progresso == null ? null : Math.round(estado.progresso * 100);
    const segundos = Math.max(0, Math.round((agora() - estado.iniciadoEm) / 1000));
    mexerClasse(elemento, 'toggle', 'boot-erro', estado.status === 'erro');
    if (estado.status === 'erro' && estado.erro) {
      escreverCampo(elemento, 'innerHTML',
        `<div class="boot-titulo" data-testid="boot-erro-titulo">${escaparHtml(estado.erro.titulo)}</div>` +
        `<div class="boot-etapa">Parou em: ${escaparHtml(estado.rotulo)}${estado.detalhe ? ` · ${escaparHtml(estado.detalhe)}` : ''} · ${segundos}s</div>` +
        `<div class="boot-dica">${escaparHtml(estado.erro.dica)}</div>` +
        `<pre class="boot-mensagem">${escaparHtml(estado.erro.mensagem)}</pre>` +
        `<button type="button" class="boot-retry" data-boot-retry="1">Tentar de novo</button>`);
      definirAtributo(elemento, 'role', 'alert');
      return;
    }
    // Carregando NAO e regiao live: render reescreve o innerHTML a
    // cada setor da cidade e role=status/aria-live fazia o leitor
    // de tela anunciar a fila inteira ("10/25 setores", "11/25"...),
    // duplicando os marcos 25/50/75% do anunciador do menu inicial
    // (telaInicio.js, fonte unica dos anuncios). So o erro e alert.
    removerAtributo(elemento, 'role');
    removerAtributo(elemento, 'aria-live');
    escreverCampo(elemento, 'innerHTML',
      `<div class="boot-titulo">Carregando Bay of All Saints…</div>` +
      `<div class="boot-etapa" data-testid="boot-etapa">${escaparHtml(estado.rotulo)}${estado.detalhe ? ` · ${escaparHtml(estado.detalhe)}` : ''}</div>` +
      `<div class="boot-barra" role="progressbar" aria-label="Progresso do carregamento" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct ?? 0}"><span style="width:${pct ?? 0}%"></span></div>` +
      `<div class="boot-meta">${pct == null ? '' : `${pct}% · `}${segundos}s${estado.atrasado ? ' · demorando — servidor/PC lento, ainda tentando…' : ''}</div>`);
  }

  function pararTimer() {
    if (timer != null && typeof clearInterval === 'function') clearInterval(timer);
    timer = null;
  }

  const api = {
    elemento,
    etapa(id, detalhe = null, fracaoEtapa = 0) {
      if (disposed) return api.snapshot();
      // Id fora de ETAPAS_BOOT e typo de fiacao: nao vira etapa sem
      // progresso/timeout em silencio (SSOT da lista).
      if (!ETAPAS_BOOT.some((etapa) => etapa.id === id)) return api.snapshot();
      // Streaming de setores continua chamando progressoCidade depois do
      // boot: etapa tardia nao pode reabrir a tela de carregamento.
      if (estado.status === 'pronto') return api.snapshot();
      // Erro tambem e terminal p/ etapa: erro global no meio do boot
      // (falhar) seguido de etapa() ressuscitava 'carregando' com o
      // erro velho no snapshot e sem timer de atraso (parado no
      // falhar) — spinner mudo de novo. So retry (reload) e o restore
      // de contexto WebGL saem do erro; pronto() nao apaga falhar.
      if (estado.status === 'erro') return api.snapshot();
      const conhecida = ETAPAS_BOOT.find((etapa) => etapa.id === id);
      // Detalhe so texto: objeto cru imprimia "[object Object]" no
      // loading e no menu que espelha o snapshot, e detalhe circular
      // quebrava o JSON do snapshot de diagnostico. Nao-texto vale
      // sem detalhe declarado, como omitido (cobre o detalhe que
      // executar() repassa das opcoes da etapa).
      const detalheNorm = typeof detalhe === 'string'
        ? detalhe.slice(0, DETALHE_BOOT_MAX) : null;
      const fracao = fracaoEtapaValida(fracaoEtapa);
      // Repetir declaracao ja vista (mesma etapa+detalhe, fracao sem
      // avancar alem da maior ja vista) nao e progresso: renovava o
      // prazo sem progresso da execucao e resetava o atraso a cada
      // chamada — loader travado repetindo a etapa em loop mantinha
      // o boot pendurado p/ sempre, sem timeout nomeado nem aviso
      // de demora (mesma regra do progressoCidade repetido, que ja
      // nao renova). Alternar entre duas declaracoes ja vistas
      // (detalhe A/B ou etapa cidade/costa) furava a regra olhando
      // so a ultima: nenhuma das duas e nova, entao o conjunto de
      // vistas decide, nao a ultima. Declaracao nova (detalhe
      // inedito ou fracao maior) segue valendo exata; a repetida so
      // atualiza o rotulo vigente, sem renovar prazo/atraso nem
      // entrar no historico de novo.
      const chaveDeclaracao = JSON.stringify([id, detalheNorm]);
      const repetidaSemAvanco = declaracoesEtapaVistas.has(chaveDeclaracao)
        && fracao <= (maiorFracaoPorEtapa.get(id) ?? 0);
      if (repetidaSemAvanco
        && ultimaDeclaracaoEtapa?.id === id
        && ultimaDeclaracaoEtapa.detalhe === detalheNorm) {
        return api.snapshot();
      }
      if (!declaracoesEtapaVistas.has(chaveDeclaracao)) {
        if (declaracoesEtapaVistas.size >= 1000) {
          declaracoesEtapaVistas.delete(
            declaracoesEtapaVistas.values().next().value);
        }
        declaracoesEtapaVistas.add(chaveDeclaracao);
      }
      ultimaDeclaracaoEtapa = { id, detalhe: detalheNorm };
      if (repetidaSemAvanco) {
        estado.etapa = id;
        estado.rotulo = conhecida?.rotulo ?? String(id);
        estado.detalhe = detalheNorm;
        mexerClasse(elemento, 'remove', 'hidden');
        render();
        notificar();
        return api.snapshot();
      }
      maiorFracaoPorEtapa.set(id,
        Math.max(maiorFracaoPorEtapa.get(id) ?? 0, fracao));
      estado.status = 'carregando';
      estado.etapa = id;
      estado.rotulo = conhecida?.rotulo ?? String(id);
      estado.detalhe = detalheNorm;
      const progresso = progressoPonderado(id, fracaoEtapa);
      // Progresso nunca anda para trás dentro do mesmo boot.
      if (progresso != null) estado.progresso = Math.max(estado.progresso ?? 0, progresso);
      estado.atrasado = false;
      estado.atualizadoEm = agora();
      for (const execucao of execucoesAtivas) {
        if (execucao.id === id) execucao.reiniciarPrazo();
      }
      registrarHistorico({ etapa: id, detalhe: estado.detalhe, em: estado.atualizadoEm });
      mexerClasse(elemento, 'remove', 'hidden');
      render();
      notificar();
      return api.snapshot();
    },
    // Atalho da etapa pesada: setores da cidade oficial. Contagem
    // fora do dominio (NaN/fracao/negativo/carregados>total/absurdo)
    // nao e progresso: exibia "NaN/NaN setores" e, pior, cada chamada
    // renovava o prazo sem progresso da etapa — loader quebrado
    // reportando lixo em loop mantinha o boot pendurado p/ sempre,
    // sem o timeout nomeado. Repetir a mesma contagem tambem nao
    // avanca setor nenhum, entao nao renova nem regride o detalhe.
    progressoCidade(carregados, total) {
      const valido = Number.isInteger(carregados) && Number.isInteger(total)
        && total >= 1 && total <= 1000000
        && carregados >= 0 && carregados <= total;
      if (!valido || carregados <= ultimoProgressoCidade) return api.snapshot();
      ultimoProgressoCidade = carregados;
      return api.etapa('cidade', `${carregados}/${total} setores`, carregados / total);
    },
    // iniciar(fetchComSinal, signal) dispara a carga ja com signal.
    // O catch vazio so evita unhandled rejection se o boot morrer antes
    // do await; o await posterior continua lancando o erro original.
    prefetch(id, iniciar) {
      // Erro/pronto tambem sao terminais p/ trabalho novo: prefetch
      // pos-falhar baixava de novo e etapa opcional com catch no main
      // seguia o boot ate o pronto() apagar o erro fatal.
      if (disposed || estado.status !== 'carregando') {
        const rejeitada = Promise.reject(new Error(disposed
          ? 'bootScreen descartado (dispose): prefetch nao iniciado'
          : `bootScreen: prefetch "${rotuloIdBoot(id)}" nao iniciado: boot ja ${estado.status}`));
        rejeitada.catch(() => {});
        return rejeitada;
      }
      // Id nao-string registrado no Map fazia o timer de timeout da
      // etapa lancar TypeError em idPrefetch.startsWith (nao capturado)
      // e o executar() nunca rejeitava: boot pendurado sem erro.
      // Id gigante idem fora da regua: a identidade era publicada
      // crua em prefetchesPendentes a cada snapshot (sonda: id de
      // 1 milhao de caracteres = JSON de 1.000.242) — mesmo teto de
      // identidade dos ecos irmaos (DETALHE_BOOT_MAX); acima dele
      // vale invalido declarado, nunca truncado fingindo a
      // identidade de outro prefetch com o mesmo prefixo (o abort
      // por etapa/sub-id casa pelo id inteiro). Id real e curto
      // ('npc-real'); teto e sanidade do dado, nao qualidade/tier.
      if (typeof id !== 'string' || !id || id.length > DETALHE_BOOT_MAX) {
        const rejeitada = Promise.reject(new Error(
          `bootScreen: prefetch com id invalido (esperado string nao vazia de ate ${DETALHE_BOOT_MAX} caracteres): nao iniciado`));
        rejeitada.catch(() => {});
        return rejeitada;
      }
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      if (controller) {
        if (!prefetches.has(id)) prefetches.set(id, new Set());
        prefetches.get(id).add(controller);
      }
      const fetchComSinal = (entrada, init = {}) => {
        // O signal de um Request (loader do Three) tambem e dono:
        // so combinar init+prefetch substituia o signal da entrada
        // e ressuscitava Request ja abortado pelo loader, alem de o
        // abort do manager nao derrubar o download do prefetch —
        // mesma regra do wrapper de fetch da etapa acima.
        const sinais = [controller?.signal, lerSignalFetch(init),
          lerSignalFetch(entrada)];
        return globalThis.fetch(entrada,
          copiarInitFetch(init, combinarSinaisFetch(sinais)));
      };
      // iniciar so roda no microtask: falhar/pronto/dispose sincrono
      // logo apos o prefetch (antes do microtask) abortava o signal,
      // mas nao impedia a carga de NASCER depois do terminal — o
      // loader que ignora o signal baixava/mutava com o boot ja em
      // erro/pronto, furando a regra de trabalho novo acima. A
      // admissao vale no instante em que o trabalho comeca.
      const promessa = Promise.resolve().then(() => {
        if (disposed || estado.status !== 'carregando') {
          throw new Error(disposed
            ? 'bootScreen descartado (dispose): prefetch nao iniciado'
            : `bootScreen: prefetch "${rotuloIdBoot(id)}" nao iniciado: boot ja ${estado.status}`);
        }
        return iniciar(fetchComSinal, controller?.signal ?? null);
      });
      promessa.catch(() => {});
      // Concluido sai do registro: prefetchesPendentes e pendente de
      // verdade, nao tudo que ja foi disparado nesta sessao.
      const limpar = () => {
        const controllers = prefetches.get(id);
        if (!controllers) return;
        controllers.delete(controller);
        if (!controllers.size) prefetches.delete(id);
      };
      promessa.then(limpar, limpar);
      return promessa;
    },
    // Roda uma etapa com timeout duro sem progresso. tarefa(signal)
    // pode usar o signal direto; fetches globais da etapa tambem
    // recebem o signal pelo wrapper temporario (restaurado no fim).
    // Progresso na mesma etapa (ex.: progressoCidade) renova o prazo.
    // Tarefa que ignora o signal nao segura o boot: a rejeicao de
    // timeout vence a corrida e a tela de erro aparece com retry.
    async executar(id, tarefa, opcoesEtapa = {}) {
      if (disposed) throw new Error('bootScreen descartado (dispose): etapa nao executada');
      if (estado.status !== 'carregando') {
        throw new Error(`bootScreen: etapa "${rotuloIdBoot(id)}" nao executada: boot ja ${estado.status}`);
      }
      const conhecida = ETAPAS_BOOT.find((etapa) => etapa.id === id);
      if (!conhecida) throw new Error(`bootScreen: etapa desconhecida "${rotuloIdBoot(id)}" (fora de ETAPAS_BOOT)`);
      // Opcoes da etapa malformadas (null/array/primitivo) sao {}
      // como na fronteira de criacao: null lancava TypeError cru
      // lendo timeoutMs, sem rodar a tarefa nem marcar a etapa.
      const opcoes = objetoOpcoes(opcoesEtapa);
      const timeoutMs = resolverTimeoutOverride(campoOpcoes(opcoes, 'timeoutMs', null), `timeoutMs da etapa "${id}"`)
        ?? timeoutOverrideMs ?? conhecida?.timeoutMs ?? null;
      api.etapa(id, campoOpcoes(opcoes, 'detalhe', null) ?? null);
      // etapa() notifica assinantes (menu/smoke): quem fecha o boot
      // nessa notificacao (falhar/pronto/dispose) nao pode ver a
      // tarefa nascer depois do terminal — a admissao do inicio do
      // executar ja tinha passado. Mesma regra do prefetch acima.
      if (disposed) throw new Error('bootScreen descartado (dispose): etapa nao executada');
      if (estado.status !== 'carregando') {
        throw new Error(`bootScreen: etapa "${rotuloIdBoot(id)}" nao executada: boot ja ${estado.status}`);
      }
      // Admissao de execucao nova e atividade do boot mesmo quando a
      // declaracao da etapa ja foi vista (reexecutar a mesma etapa):
      // sem ancorar aqui, o atraso contava da declaracao antiga e o
      // aviso nascia aceso numa execucao que acabou de comecar. O
      // prazo sem progresso da execucao segue o dela, abaixo.
      estado.atualizadoEm = agora();
      estado.atrasado = false;
      if (!timeoutMs) return typeof tarefa === 'function' ? tarefa(null) : tarefa;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const erroTimeout = new BootTimeoutError(id, conhecida?.rotulo ?? String(id), timeoutMs);
      let rejeitarTimeout;
      const promessaTimeout = new Promise((_, rejeitar) => { rejeitarTimeout = rejeitar; });
      const execucao = {
        id, timeoutMs, controller, rejeitar: rejeitarTimeout,
        prazoTimer: null, prazoEm: null, ordemPrazo: 0, encerrada: false,
        reiniciarPrazo() {
          if (execucao.encerrada) return;
          if (execucao.prazoTimer != null) clearTimeout(execucao.prazoTimer);
          execucao.prazoEm = agora() + timeoutMs;
          execucao.ordemPrazo = ++ordemPrazo;
          sincronizarTimeoutSnapshot();
          execucao.prazoTimer = setTimeout(() => {
            if (execucao.encerrada) return;
            registrarHistorico({ etapa: id, detalhe: `timeout sem progresso (${timeoutMs}ms)`, em: agora() });
            controller?.abort(erroTimeout);
            // Aborta tambem o prefetch desta etapa (e sub-ids 'npc-real'
            // da etapa 'npc'), criado antes do wrapper de fetch existir.
            abortarPrefetches(erroTimeout, (idPrefetch) => idPrefetch === id || idPrefetch.startsWith(`${id}-`));
            rejeitarTimeout(erroTimeout);
          }, timeoutMs);
          // Sem unref: o prazo precisa disparar mesmo se nada mais segurar o loop.
        },
      };
      execucoesAtivas.add(execucao);
      execucao.reiniciarPrazo();
      if (controller) instalarWrapperFetch();
      try {
        const resultado = typeof tarefa === 'function' ? tarefa(controller?.signal ?? null) : tarefa;
        return await Promise.race([Promise.resolve(resultado), promessaTimeout]);
      } catch (error) {
        // Fetch abortado pelo nosso prazo vira BootTimeoutError
        // nomeado, nao AbortError generico de loader/fallback.
        if (controller?.signal.aborted && controller.signal.reason === erroTimeout) throw erroTimeout;
        throw error;
      } finally {
        execucao.encerrada = true;
        if (execucao.prazoTimer != null) clearTimeout(execucao.prazoTimer);
        execucoesAtivas.delete(execucao);
        sincronizarTimeoutSnapshot();
        removerWrapperFetchSeOcioso();
      }
    },
    verificarAtraso() {
      if (disposed || estado.status !== 'carregando') return false;
      const atrasado = agora() - estado.atualizadoEm >= avisoAposMs;
      if (atrasado !== estado.atrasado) { estado.atrasado = atrasado; render(); notificar(); }
      return estado.atrasado;
    },
    falhar(error) {
      if (disposed) return api.snapshot();
      abortarPrefetches(error);
      // Etapa em voo nao sobrevive ao falhar: aborta/rejeita a corrida
      // em vez de deixar tarefa orfa concluir e chamar pronto depois.
      encerrarExecucoes(error, true);
      estado.erroDeContexto = false;
      estado.status = 'erro';
      estado.erro = classificarErroBoot(error);
      if (estado.erro.etapa) {
        // Detalhe pertence a etapa que o declarou: timeout de outra
        // etapa (erro externo estruturado) herdava o detalhe vigente
        // e a tela anunciava "Parou em: Fonte de pedestres/NPC ·
        // 10/25 setores". Etapa trocada, detalhe velho cai; mesma
        // etapa mantem o detalhe de onde parou.
        if (estado.erro.etapa !== estado.etapa) estado.detalhe = null;
        estado.etapa = estado.erro.etapa;
        estado.rotulo = ETAPAS_BOOT.find((etapa) => etapa.id === estado.etapa)?.rotulo ?? estado.etapa;
      }
      estado.timeout = null;
      estado.atualizadoEm = agora();
      pararTimer();
      mexerClasse(elemento, 'remove', 'hidden');
      render();
      notificar();
      return api.snapshot();
    },
    // Perda de contexto WebGL nao e erro de boot: e runtime recuperavel.
    // Registra em erroRuntime (tipo 'webgl'); se o mundo ja estava pronto,
    // vira tela de erro acionavel ate o restore. Carregando, nao derruba
    // o boot: as etapas seguem e o restore so limpa o registro.
    contextoPerdido(error) {
      if (disposed) return api.snapshot();
      registrarErroRuntime(error, { tipo: 'webgl', recuperavel: true });
      if (estado.status === 'pronto') {
        estado.status = 'erro';
        estado.erroDeContexto = true;
        estado.erro = classificarErroBoot(error);
        estado.atualizadoEm = agora();
        mexerClasse(elemento, 'remove', 'hidden');
      }
      render();
      notificar();
      return api.snapshot();
    },
    contextoRestaurado() {
      if (disposed) return api.snapshot();
      const eraErroDeContexto = estado.status === 'erro' && estado.erroDeContexto;
      if (estado.erroRuntime?.tipo === 'webgl') estado.erroRuntime = null;
      if (eraErroDeContexto) return api.pronto();
      notificar();
      return api.snapshot();
    },
    pronto() {
      if (disposed) return api.snapshot();
      // Erro fatal (falhar) e terminal: pronto() nao o apaga. Sem
      // isto, erro global DURANTE uma etapa opcional com catch no
      // main (crossings) era tratado como degradado da etapa e o
      // boot.pronto() do fim do main declarava a cidade pronta e
      // habilitava o Jogar sobre o erro fatal — o mesmo erro durante
      // etapa obrigatoria derrubava o boot, so a posicao mudava o
      // veredito. Unica saida sem reload: erro de contexto WebGL
      // (erroDeContexto), limpo por contextoRestaurado -> pronto().
      if (estado.status === 'erro' && !estado.erroDeContexto) {
        return api.snapshot();
      }
      prefetches.clear();
      encerrarExecucoes(null, false);
      estado.etapa = 'pronto';
      estado.rotulo = 'Pronto';
      // Detalhe e da ultima etapa de carga, nao do pronto: sem
      // limpar, contexto perdido no carregamento virava erro com
      // "Parou em: Pronto · 10/25 setores" e o snapshot pronto
      // seguia publicando o detalhe velho p/ o menu espelhar.
      estado.detalhe = null;
      estado.progresso = 1;
      estado.atrasado = false;
      estado.timeout = null;
      estado.atualizadoEm = agora();
      pararTimer();
      // Contexto perdido DURANTE o carregamento e ainda nao
      // restaurado: declarar pronto escondia o loading e habilitava
      // o Jogar sobre um canvas morto (se o restore nunca viesse,
      // soft-lock preto sem erro). Vira o mesmo erro recuperavel de
      // contextoPerdido apos pronto; contextoRestaurado limpa o
      // registro e chama pronto() de novo, ai sim pronto.
      if (estado.erroRuntime?.tipo === 'webgl') {
        estado.erroDeContexto = true;
        estado.status = 'erro';
        estado.erro = classificarErroBoot(new Error(estado.erroRuntime.mensagem));
        mexerClasse(elemento, 'remove', 'hidden');
        render();
      } else {
        estado.erroDeContexto = false;
        estado.status = 'pronto';
        estado.erro = null;
        mexerClasse(elemento, 'add', 'hidden');
      }
      notificar();
      return api.snapshot();
    },
    assinar(fn) {
      if (disposed || typeof fn !== 'function') return () => {};
      assinantes.add(fn);
      return () => assinantes.delete(fn);
    },
    // HMR/recriacao: sem dispose, timer, listeners globais e
    // assinantes da instancia velha seguiam vivos (e falhando o boot
    // novo por erro global). Idempotente.
    dispose() {
      if (disposed) return api.snapshot();
      disposed = true;
      pararTimer();
      assinantes.clear();
      abortarPrefetches(new Error('bootScreen descartado (dispose)'));
      encerrarExecucoes(new Error('bootScreen descartado (dispose)'), true);
      desligarOuvinte(elemento, 'click', aoClicarRetry);
      if (aoErroGlobal) desligarOuvinte(globalThis, 'error', aoErroGlobal);
      if (aoRejeicaoGlobal) desligarOuvinte(globalThis, 'unhandledrejection', aoRejeicaoGlobal);
      aoErroGlobal = null;
      aoRejeicaoGlobal = null;
      return api.snapshot();
    },
    snapshot() {
      return {
        status: estado.status,
        etapa: estado.etapa,
        rotulo: estado.rotulo,
        detalhe: estado.detalhe,
        progresso: estado.progresso,
        atrasado: estado.atrasado,
        erro: estado.erro ? { ...estado.erro } : null,
        erroRuntime: estado.erroRuntime ? { ...estado.erroRuntime } : null,
        timeout: estado.timeout ? {
          etapa: estado.timeout.etapa,
          timeoutMs: estado.timeout.timeoutMs,
          restanteMs: Math.max(0, estado.timeout.prazoEm - agora()),
        } : null,
        prefetchesPendentes: [...prefetches.keys()],
        disposed,
        duracaoMs: Math.max(0, estado.atualizadoEm - estado.iniciadoEm),
        // Vivo (nao congela entre etapas): relogio real p/ menu/progresso.
        decorridoMs: Math.max(0, agora() - estado.iniciadoEm),
        historico: estado.historico.map((item) => ({ ...item })),
      };
    },
  };

  const aoClicarRetry = (evento) => {
    // Handler enfileirado apos o dispose nao recarrega a pagina.
    // Alvo fotografado protegido (campoEvento, SSOT das telas):
    // getter hostil em target lancava no handler em vez de valer
    // clique sem retry declarado, como nos handlers da pausa/ajuda.
    const alvo = campoEvento(evento, 'target');
    if (!disposed && alvo !== CAMPO_ILEGIVEL
      && lerDataset(alvo, 'bootRetry')) aoRetry();
  };
  ligarOuvinte(elemento, 'click', aoClicarRetry);
  if (ligadoPorPadrao(timerBruto) && typeof setInterval === 'function') {
    timer = setInterval(() => api.verificarAtraso(), 1000);
    timer?.unref?.();
  }
  // Rede de seguranca: erro fora do try do boot (animate, tecla, promise
  // solta) nao pode morrer so no console. Carregando -> tela de erro;
  // ja pronto -> registra no snapshot sem derrubar o jogo.
  if (ligadoPorPadrao(capturarErrosBruto) && typeof globalThis.addEventListener === 'function') {
    const registrar = (erro) => {
      if (disposed) return;
      let e;
      try { e = erro instanceof Error ? erro : new Error(mensagemDeErro(erro)); }
      catch { e = new Error(mensagemDeErro(erro)); }
      if (estado.status === 'carregando') api.falhar(e);
      else if (!estado.erroRuntime) registrarErroRuntime(e);
    };
    // Campos do evento fotografados protegidos (campoEvento):
    // getter hostil em error/message/reason lancava DENTRO do
    // handler global e o erro original se perdia sem registro —
    // justamente a rede de seguranca. Ilegivel vale ausente: erro
    // ilegivel cai p/ a message sa ao lado, e sem nenhum dos dois
    // registra o generico declarado em vez de sumir.
    aoErroGlobal = (evento) => {
      const erro = campoEvento(evento, 'error');
      if (erro !== CAMPO_ILEGIVEL && erro != null) { registrar(erro); return; }
      const mensagem = campoEvento(evento, 'message');
      registrar(mensagem === CAMPO_ILEGIVEL ? undefined : mensagem);
    };
    aoRejeicaoGlobal = (evento) => {
      const motivo = campoEvento(evento, 'reason');
      registrar(motivo === CAMPO_ILEGIVEL ? undefined : motivo);
    };
    globalThis.addEventListener('error', aoErroGlobal);
    globalThis.addEventListener('unhandledrejection', aoRejeicaoGlobal);
  }
  render();
  return api;
}
