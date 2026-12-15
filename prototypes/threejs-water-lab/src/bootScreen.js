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
// a assinatura deles. Override p/ smoke: opcoes.timeoutMs (main lê
// ?bootTimeoutMs=) troca o prazo de todas as etapas.

export const ETAPAS_BOOT = [
  { id: 'manifest', rotulo: 'Manifesto do mundo (runtime.json)', peso: 1, timeoutMs: 45000 },
  { id: 'slice', rotulo: 'Slice urbano da release', peso: 1, timeoutMs: 45000 },
  { id: 'redes', rotulo: 'Redes viária e de semáforo', peso: 1, timeoutMs: 45000 },
  { id: 'veiculo-meta', rotulo: 'Metadados do veículo', peso: 0.5, timeoutMs: 30000 },
  { id: 'renderer', rotulo: 'Renderer WebGL', peso: 0.5, timeoutMs: 30000 },
  { id: 'chao', rotulo: 'Superfície do chão', peso: 1, timeoutMs: 90000 },
  { id: 'cidade', rotulo: 'Cidade oficial (setores)', peso: 6, timeoutMs: 120000 },
  { id: 'npc', rotulo: 'Fonte de pedestres/NPC', peso: 1, timeoutMs: 45000 },
  { id: 'simulacao', rotulo: 'Simulação urbana', peso: 0.5, timeoutMs: 30000 },
  { id: 'fisica-jogador', rotulo: 'Física e jogador', peso: 1, timeoutMs: 90000 },
  { id: 'vista', rotulo: 'Vista de tráfego', peso: 1, timeoutMs: 90000 },
  { id: 'agua', rotulo: 'Água experimental', peso: 1, timeoutMs: 60000 },
  { id: 'pronto', rotulo: 'Pronto', peso: 0.5, timeoutMs: null },
];

const PESO_TOTAL = ETAPAS_BOOT.reduce((soma, etapa) => soma + etapa.peso, 0);

export class BootTimeoutError extends Error {
  constructor(etapaId, rotulo, timeoutMs) {
    super(`Tempo esgotado na etapa "${rotulo}" (${etapaId}): sem progresso por ${Math.round(timeoutMs / 1000)}s; fetch abortado.`);
    this.name = 'BootTimeoutError';
    this.tipo = 'tempo-esgotado';
    this.etapa = etapaId;
    this.timeoutMs = timeoutMs;
  }
}

export function escaparHtml(texto) {
  return String(texto ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// Classifica o erro do boot em tipo + dica acionável. Não inventa
// causa: sem padrão conhecido, tipo 'desconhecido' e a mensagem crua
// continua visível na tela.
export function classificarErroBoot(error) {
  const mensagem = String(error?.message ?? error ?? 'erro sem mensagem');
  const nome = String(error?.name ?? '');
  if (/git-lfs|Unexpected token 'v'|"version https/i.test(mensagem)) {
    return {
      tipo: 'asset-lfs',
      titulo: 'Asset ainda é ponteiro Git LFS',
      dica: 'Um arquivo do boot não foi materializado (ponteiro LFS de ~132 bytes). Materialize com git lfs pull do caminho ou rode o package de novo; recarregar sozinho não resolve.',
      mensagem,
    };
  }
  if (/webgl|context.*lost|renderiza/i.test(mensagem)) {
    return {
      tipo: 'webgl',
      titulo: 'Renderização WebGL interrompida',
      dica: 'O contexto WebGL caiu (GPU/driver ou aba pesada). Recarregue a página; se repetir, feche outras abas/janelas pesadas.',
      mensagem,
    };
  }
  if (error?.tipo === 'tempo-esgotado' || nome === 'BootTimeoutError' || nome === 'AbortError' || /timeout|timed out|tempo esgotado/i.test(mensagem)) {
    return {
      tipo: 'tempo-esgotado',
      titulo: 'Etapa do boot sem progresso',
      dica: 'Uma etapa não respondeu no prazo e o fetch foi abortado. Confira se o servidor local (Vite) está de pé e se o PC não está saturado, depois tente de novo.',
      mensagem,
      ...(error?.etapa ? { etapa: error.etapa } : {}),
      ...(error?.timeoutMs ? { timeoutMs: error.timeoutMs } : {}),
    };
  }
  if (/failed to fetch|networkerror|load failed|err_connection|fetch/i.test(mensagem)) {
    return {
      tipo: 'rede',
      titulo: 'Falha de rede ao carregar o mundo',
      dica: 'Um fetch do boot não completou. Confira o servidor local e a URL, depois tente de novo.',
      mensagem,
    };
  }
  if (/\b404\b|not found|não encontrado|nao encontrado|pacote de runtime ausente|manifesto incompleto|contrato de runtime/i.test(mensagem)) {
    return {
      tipo: 'asset-ausente',
      titulo: 'Arquivo do mundo não encontrado',
      dica: 'Falta um asset/dado da release (ex.: runtime.json ou setor). Rode o package (tools/runtime/package_world.py) e tente de novo.',
      mensagem,
    };
  }
  if (error instanceof SyntaxError || /unexpected token|is not valid json|json/i.test(mensagem)) {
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

function progressoPonderado(etapaId, fracaoEtapa) {
  const indice = ETAPAS_BOOT.findIndex((etapa) => etapa.id === etapaId);
  if (indice < 0) return null;
  const antes = ETAPAS_BOOT.slice(0, indice).reduce((soma, etapa) => soma + etapa.peso, 0);
  const fracao = Math.min(1, Math.max(0, Number(fracaoEtapa) || 0));
  return Math.min(1, (antes + ETAPAS_BOOT[indice].peso * fracao) / PESO_TOTAL);
}

export function createBootScreen(elemento, opcoes = {}) {
  const agora = opcoes.agora ?? (() => Date.now());
  const avisoAposMs = opcoes.avisoAposMs ?? 20000;
  const timeoutOverrideMs = Number(opcoes.timeoutMs) > 0 ? Number(opcoes.timeoutMs) : null;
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
  };
  let timer = null;
  // Contrato p/ quem espelha o boot (tela de inicio, lane 7): assinar(fn)
  // recebe o snapshot a cada mudanca real (etapa/progresso/atraso/erro/
  // pronto) e devolve a funcao de cancelar; opcoes.onChange e o atalho
  // de um assinante so. Sem assinante, custo zero. Polling de snapshot()
  // continua valendo (compatibilidade), mas nao e mais necessario.
  const assinantes = new Set();
  function notificar() {
    if (!assinantes.size && typeof opcoes.onChange !== 'function') return;
    const snap = api.snapshot();
    try { opcoes.onChange?.(snap); } catch { /* assinante nao derruba o boot */ }
    for (const fn of [...assinantes]) { try { fn(snap); } catch { /* idem */ } }
  }
  let execucaoAtiva = null; // {id, timeoutMs, controller, reiniciarPrazo}

  function render() {
    if (!elemento) return;
    const pct = estado.progresso == null ? null : Math.round(estado.progresso * 100);
    const segundos = Math.max(0, Math.round((agora() - estado.iniciadoEm) / 1000));
    elemento.classList?.toggle?.('boot-erro', estado.status === 'erro');
    if (estado.status === 'erro' && estado.erro) {
      elemento.innerHTML =
        `<div class="boot-titulo" data-testid="boot-erro-titulo">${escaparHtml(estado.erro.titulo)}</div>` +
        `<div class="boot-etapa">Parou em: ${escaparHtml(estado.rotulo)}${estado.detalhe ? ` · ${escaparHtml(estado.detalhe)}` : ''} · ${segundos}s</div>` +
        `<div class="boot-dica">${escaparHtml(estado.erro.dica)}</div>` +
        `<pre class="boot-mensagem">${escaparHtml(estado.erro.mensagem)}</pre>` +
        `<button type="button" class="boot-retry" data-boot-retry="1">Tentar de novo</button>`;
      elemento.setAttribute?.('role', 'alert');
      return;
    }
    elemento.setAttribute?.('role', 'status');
    elemento.innerHTML =
      `<div class="boot-titulo">Carregando Bay of All Saints…</div>` +
      `<div class="boot-etapa" data-testid="boot-etapa">${escaparHtml(estado.rotulo)}${estado.detalhe ? ` · ${escaparHtml(estado.detalhe)}` : ''}</div>` +
      `<div class="boot-barra" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct ?? 0}"><span style="width:${pct ?? 0}%"></span></div>` +
      `<div class="boot-meta">${pct == null ? '' : `${pct}% · `}${segundos}s${estado.atrasado ? ' · demorando — servidor/PC lento, ainda tentando…' : ''}</div>`;
  }

  function pararTimer() {
    if (timer != null && typeof clearInterval === 'function') clearInterval(timer);
    timer = null;
  }

  const api = {
    elemento,
    etapa(id, detalhe = null, fracaoEtapa = 0) {
      // Streaming de setores continua chamando progressoCidade depois do
      // boot: etapa tardia nao pode reabrir a tela de carregamento.
      if (estado.status === 'pronto') return api.snapshot();
      const conhecida = ETAPAS_BOOT.find((etapa) => etapa.id === id);
      estado.status = 'carregando';
      estado.etapa = id;
      estado.rotulo = conhecida?.rotulo ?? String(id);
      estado.detalhe = detalhe;
      const progresso = progressoPonderado(id, fracaoEtapa);
      // Progresso nunca anda para trás dentro do mesmo boot.
      if (progresso != null) estado.progresso = Math.max(estado.progresso ?? 0, progresso);
      estado.atrasado = false;
      estado.atualizadoEm = agora();
      if (execucaoAtiva && execucaoAtiva.id === id) execucaoAtiva.reiniciarPrazo();
      estado.historico.push({ etapa: id, detalhe, em: estado.atualizadoEm });
      elemento?.classList?.remove?.('hidden');
      render();
      notificar();
      return api.snapshot();
    },
    // Atalho da etapa pesada: setores da cidade oficial.
    progressoCidade(carregados, total) {
      const fracao = total > 0 ? carregados / total : 0;
      return api.etapa('cidade', `${carregados}/${total} setores`, fracao);
    },
    // Roda uma etapa com timeout duro sem progresso. tarefa(signal)
    // pode usar o signal direto; fetches globais da etapa tambem
    // recebem o signal pelo wrapper temporario (restaurado no fim).
    // Progresso na mesma etapa (ex.: progressoCidade) renova o prazo.
    // Tarefa que ignora o signal nao segura o boot: a rejeicao de
    // timeout vence a corrida e a tela de erro aparece com retry.
    async executar(id, tarefa, opcoesEtapa = {}) {
      const conhecida = ETAPAS_BOOT.find((etapa) => etapa.id === id);
      const timeoutMs = Number(opcoesEtapa.timeoutMs) > 0
        ? Number(opcoesEtapa.timeoutMs)
        : (timeoutOverrideMs ?? conhecida?.timeoutMs ?? null);
      api.etapa(id, opcoesEtapa.detalhe ?? null);
      if (!timeoutMs) return typeof tarefa === 'function' ? tarefa(null) : tarefa;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const erroTimeout = new BootTimeoutError(id, conhecida?.rotulo ?? String(id), timeoutMs);
      let rejeitarTimeout;
      const promessaTimeout = new Promise((_, rejeitar) => { rejeitarTimeout = rejeitar; });
      let prazoTimer = null;
      const execucao = {
        id, timeoutMs, controller,
        reiniciarPrazo() {
          if (prazoTimer != null) clearTimeout(prazoTimer);
          estado.timeout = { etapa: id, timeoutMs, prazoEm: agora() + timeoutMs };
          prazoTimer = setTimeout(() => {
            estado.historico.push({ etapa: id, detalhe: `timeout sem progresso (${timeoutMs}ms)`, em: agora() });
            controller?.abort(erroTimeout);
            rejeitarTimeout(erroTimeout);
          }, timeoutMs);
          // Sem unref: o prazo precisa disparar mesmo se nada mais segurar o loop.
        },
      };
      execucaoAtiva = execucao;
      execucao.reiniciarPrazo();
      const fetchOriginal = globalThis.fetch;
      let fetchWrapper = null;
      if (controller && typeof fetchOriginal === 'function') {
        fetchWrapper = (entrada, init = {}) => {
          const sinal = init?.signal && typeof AbortSignal !== 'undefined' && AbortSignal.any
            ? AbortSignal.any([init.signal, controller.signal])
            : controller.signal;
          return fetchOriginal(entrada, { ...init, signal: sinal });
        };
        globalThis.fetch = fetchWrapper;
      }
      try {
        const resultado = typeof tarefa === 'function' ? tarefa(controller?.signal ?? null) : tarefa;
        return await Promise.race([Promise.resolve(resultado), promessaTimeout]);
      } catch (error) {
        // Fetch abortado pelo nosso prazo vira BootTimeoutError
        // nomeado, nao AbortError generico de loader/fallback.
        if (controller?.signal.aborted && controller.signal.reason === erroTimeout) throw erroTimeout;
        throw error;
      } finally {
        if (prazoTimer != null) clearTimeout(prazoTimer);
        if (execucaoAtiva === execucao) execucaoAtiva = null;
        if (estado.timeout?.etapa === id) estado.timeout = null;
        if (fetchWrapper && globalThis.fetch === fetchWrapper) globalThis.fetch = fetchOriginal;
      }
    },
    verificarAtraso() {
      if (estado.status !== 'carregando') return false;
      const atrasado = agora() - estado.atualizadoEm >= avisoAposMs;
      if (atrasado !== estado.atrasado) { estado.atrasado = atrasado; render(); notificar(); }
      return estado.atrasado;
    },
    falhar(error) {
      estado.status = 'erro';
      estado.erro = classificarErroBoot(error);
      if (estado.erro.etapa) {
        estado.etapa = estado.erro.etapa;
        estado.rotulo = ETAPAS_BOOT.find((etapa) => etapa.id === estado.etapa)?.rotulo ?? estado.etapa;
      }
      estado.timeout = null;
      estado.atualizadoEm = agora();
      pararTimer();
      elemento?.classList?.remove?.('hidden');
      render();
      notificar();
      return api.snapshot();
    },
    pronto() {
      estado.status = 'pronto';
      estado.etapa = 'pronto';
      estado.rotulo = 'Pronto';
      estado.progresso = 1;
      estado.atrasado = false;
      estado.atualizadoEm = agora();
      pararTimer();
      elemento?.classList?.add?.('hidden');
      notificar();
      return api.snapshot();
    },
    assinar(fn) {
      if (typeof fn !== 'function') return () => {};
      assinantes.add(fn);
      return () => assinantes.delete(fn);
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
        duracaoMs: Math.max(0, estado.atualizadoEm - estado.iniciadoEm),
        // Vivo (nao congela entre etapas): relogio real p/ menu/progresso.
        decorridoMs: Math.max(0, agora() - estado.iniciadoEm),
        historico: estado.historico.map((item) => ({ ...item })),
      };
    },
  };

  elemento?.addEventListener?.('click', (evento) => {
    if (evento?.target?.dataset?.bootRetry) (opcoes.onRetry ?? (() => globalThis.location?.reload?.()))();
  });
  if (opcoes.timer !== false && typeof setInterval === 'function') {
    timer = setInterval(() => api.verificarAtraso(), 1000);
    timer?.unref?.();
  }
  // Rede de seguranca: erro fora do try do boot (animate, tecla, promise
  // solta) nao pode morrer so no console. Carregando -> tela de erro;
  // ja pronto -> registra no snapshot sem derrubar o jogo.
  if (opcoes.capturarErrosGlobais !== false && typeof globalThis.addEventListener === 'function') {
    const registrar = (erro) => {
      const e = erro instanceof Error ? erro : new Error(String(erro?.message ?? erro));
      if (estado.status === 'carregando') api.falhar(e);
      else if (!estado.erroRuntime) estado.erroRuntime = { mensagem: e.message, em: agora() };
    };
    globalThis.addEventListener('error', (evento) => registrar(evento?.error ?? evento?.message));
    globalThis.addEventListener('unhandledrejection', (evento) => registrar(evento?.reason));
  }
  render();
  return api;
}
