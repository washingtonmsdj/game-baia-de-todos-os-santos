// Janela adaptativa de espera do smoke vivo (Bay of All Saints, agente 10).
// Problema medido: janela fixa de 40 s reprova em PC carregado (Vite 60-90 s
// so para subir) mesmo sem defeito do jogo; janela fixa longa, por outro lado,
// esconde travamento real. Regra: base curta, estende so com progresso
// observavel, reprova cedo se parar de progredir ou se o erro for fatal.
export const PADRAO = {
  baseMs: 40_000,        // janela inicial (comportamento atual)
  extensaoMs: 20_000,    // cada extensao concedida por progresso
  tetoMs: 240_000,       // teto absoluto, nunca passa disso
  stallMs: 45_000,       // sem progresso por tanto tempo = travado, reprova
  pollInicialMs: 250,
  pollMaxMs: 1_000,
};
const FATAIS = [
  /pacote de runtime ausente/i,
  /runtime\.json.*(ausente|not found|404)/i,
  /err_connection_refused/i,
  /failed to fetch dynamically imported module/i,
];
export function configDoEnv(env = {}) {
  const n = (k, d) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && v > 0 ? v : d;
  };
  const cfg = {
    baseMs: n('SMOKE_READY_BASE_MS', PADRAO.baseMs),
    extensaoMs: n('SMOKE_READY_EXTENSAO_MS', PADRAO.extensaoMs),
    tetoMs: n('SMOKE_READY_TETO_MS', PADRAO.tetoMs),
    stallMs: n('SMOKE_READY_STALL_MS', PADRAO.stallMs),
    pollInicialMs: PADRAO.pollInicialMs,
    pollMaxMs: PADRAO.pollMaxMs,
  };
  cfg.tetoMs = Math.max(cfg.tetoMs, cfg.baseMs);
  return cfg;
}
// Assinatura de progresso: qualquer mudanca conta como avanco.
// loading: texto da tela; readyState; recursos carregados; versao do runtime.
export function assinatura(s = {}) {
  return [s.loading ?? '', s.readyState ?? '', s.recursos ?? 0, s.versao ?? ''].join('|');
}
export function erroFatal(s = {}) {
  const texto = `${s.loading ?? ''} ${s.body ?? ''}`;
  return FATAIS.some((re) => re.test(texto));
}
// Estado: {inicio, limite, ultimoProgresso, ultimaAssinatura, extensoes}
export function novoEstado(agora, cfg) {
  return { inicio: agora, limite: agora + cfg.baseMs, ultimoProgresso: agora,
           ultimaAssinatura: null, extensoes: 0, polls: 0 };
}
// Decide a cada poll. Retorna {acao:'pronto'|'esperar'|'reprovar', motivo, pollMs}
export function decidir(estado, amostra, agora, cfg) {
  estado.polls += 1;
  const pollMs = Math.min(cfg.pollMaxMs, cfg.pollInicialMs * 2 ** Math.min(2, estado.extensoes));
  if (amostra.pronto) return { acao: 'pronto', motivo: 'runtime pronto', pollMs: 0 };
  if (erroFatal(amostra)) return { acao: 'reprovar', motivo: 'erro fatal na tela, esperar nao resolve', pollMs: 0 };
  const sig = assinatura(amostra);
  if (sig !== estado.ultimaAssinatura) {
    estado.ultimaAssinatura = sig;
    estado.ultimoProgresso = agora;
  }
  if (agora - estado.inicio >= cfg.tetoMs)
    return { acao: 'reprovar', motivo: `teto de ${cfg.tetoMs}ms atingido`, pollMs: 0 };
  if (agora - estado.ultimoProgresso >= cfg.stallMs)
    return { acao: 'reprovar', motivo: `sem progresso por ${cfg.stallMs}ms (travado)`, pollMs: 0 };
  if (agora >= estado.limite) {
    // So estende se houve progresso dentro da janela que esta vencendo.
    if (estado.ultimoProgresso > estado.limite - cfg.extensaoMs) {
      estado.limite = Math.min(estado.inicio + cfg.tetoMs, estado.limite + cfg.extensaoMs);
      estado.extensoes += 1;
      return { acao: 'esperar', motivo: `progresso observado, extensao ${estado.extensoes}`, pollMs };
    }
    return { acao: 'reprovar', motivo: 'janela venceu sem progresso recente', pollMs: 0 };
  }
  return { acao: 'esperar', motivo: 'dentro da janela', pollMs };
}
export function resumo(estado, agora) {
  return { esperaMs: agora - estado.inicio, extensoes: estado.extensoes, polls: estado.polls };
}
