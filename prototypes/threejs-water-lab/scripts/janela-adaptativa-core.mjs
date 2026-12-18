// Janela adaptativa de espera do smoke vivo (Bay of All Saints, agente 10).
// Problema medido: janela fixa de 40 s reprova em PC carregado (Vite 60-90 s
// so para subir) mesmo sem defeito do jogo; janela fixa longa, por outro lado,
// esconde travamento real. Regra: base curta, estende so com progresso
// observavel, reprova cedo se parar de progredir ou se o erro for fatal.
// Congelado como os tetos/presets irmãos: PADRAO mutável por qualquer
// importador mudava a janela de todo smoke em silêncio.
export const PADRAO = Object.freeze({
  baseMs: 40_000,        // janela inicial (comportamento atual)
  extensaoMs: 20_000,    // cada extensao concedida por progresso
  tetoMs: 240_000,       // teto absoluto, nunca passa disso
  stallMs: 45_000,       // sem progresso por tanto tempo = travado, reprova
  pollInicialMs: 250,
  pollMaxMs: 1_000,
});
const FATAIS = [
  /pacote de runtime ausente/i,
  /runtime\.json.*(ausente|not found|404)/i,
  /err_connection_refused/i,
  /failed to fetch dynamically imported module/i,
];
// Leitura protegida, uma vez por campo (mesma régua dos núcleos de
// performance irmãos): getter hostil/proxy revogado vale ausente,
// sem derrubar o smoke nem apagar o campo são ao lado.
const ler = (objeto, campo) => {
  try { return objeto?.[campo]; } catch { return undefined; }
};
// Teto de sanidade dos tempos (mesma família do ALVO_FPS_MAX):
// env finito absurdo (SMOKE_READY_TETO_MS=1e308) passava no "> 0"
// e anulava teto/stall — progresso infinito esperava p/ sempre e
// travamento real nunca reprovava. Acima do teto generoso vale o
// padrão declarado, como env inválido.
const TETO_TEMPO_MS = 600_000;
const tempoValido = (valor, padrao) => (
  typeof valor === 'number' && Number.isFinite(valor)
  && valor > 0 && valor <= TETO_TEMPO_MS ? valor : padrao
);
export function configDoEnv(env = {}) {
  const n = (k, d) => {
    const bruto = ler(env, k);
    // Env é texto: só número ou texto numérico decimal declara
    // tempo; Number() coagia true/'0x10'/[60000] p/ tempo fingido.
    const v = typeof bruto === 'number' ? bruto
      : (typeof bruto === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(bruto)
        ? Number(bruto) : NaN);
    return tempoValido(v, d);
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
// Cfg fotografada na mesma régua do configDoEnv: decidir/novoEstado
// com cfg cru (campo NaN/absurdo/hostil) comparava com NaN (sempre
// falso) e esperava p/ sempre; ilegível vale o padrão declarado.
function fotografarCfg(cfg) {
  const foto = {
    baseMs: tempoValido(ler(cfg, 'baseMs'), PADRAO.baseMs),
    extensaoMs: tempoValido(ler(cfg, 'extensaoMs'), PADRAO.extensaoMs),
    tetoMs: tempoValido(ler(cfg, 'tetoMs'), PADRAO.tetoMs),
    stallMs: tempoValido(ler(cfg, 'stallMs'), PADRAO.stallMs),
    pollInicialMs: tempoValido(ler(cfg, 'pollInicialMs'), PADRAO.pollInicialMs),
    pollMaxMs: tempoValido(ler(cfg, 'pollMaxMs'), PADRAO.pollMaxMs),
  };
  foto.tetoMs = Math.max(foto.tetoMs, foto.baseMs);
  return foto;
}
// Amostra fotografada no formato do produtor (evaluate dos smokes):
// pronto só booleano de verdade ('false' truthy aprovava o smoke
// sem runtime), textos só texto (objeto com toString fingia erro
// fatal/progresso) e recursos só contagem finita >= 0 (Symbol
// lançava no join da assinatura).
// Teto de texto da amostra (mesma régua dos ecos/snapshots irmãos):
// o produtor capa body em 500, mas loading vai cru do textContent —
// loading/body/versao de 5 MB geravam assinatura de 5 MB guardada
// no estado e varredura de regex de 5 MB a cada poll (sonda:
// ~200 ms p/ assinar + ~280 ms p/ erroFatal, num poll de 250 ms),
// saturando a CPU justamente no PC fraco que a janela espera.
// 1000 é o dobro do cap do produtor e ordens acima de qualquer
// status/versão/readyState real, em qualquer tier/hardware.
// Texto além do teto não prova progresso nem erro fatal: a espera
// segue até stall/teto e reprova nomeada, nunca aprova por ele.
export const TEXTO_AMOSTRA_MAX = 1000;
function fotografarAmostra(s) {
  const texto = (campo) => {
    const valor = ler(s, campo);
    return typeof valor === 'string' ? valor.slice(0, TEXTO_AMOSTRA_MAX) : '';
  };
  const recursos = ler(s, 'recursos');
  return {
    pronto: ler(s, 'pronto') === true,
    loading: texto('loading'),
    body: texto('body'),
    readyState: texto('readyState'),
    recursos: typeof recursos === 'number' && Number.isFinite(recursos)
      && recursos >= 0 ? recursos : 0,
    versao: texto('versao'),
  };
}
// Assinatura de progresso: qualquer mudanca conta como avanco.
// loading: texto da tela; readyState; recursos carregados; versao do runtime.
export function assinatura(s = {}) {
  const a = fotografarAmostra(s);
  return JSON.stringify([a.loading, a.readyState, a.recursos, a.versao]);
}
export function erroFatal(s = {}) {
  const a = fotografarAmostra(s);
  const texto = `${a.loading} ${a.body}`;
  return FATAIS.some((re) => re.test(texto));
}
// Estado: {inicio, limite, ultimoProgresso, ultimaAssinatura, extensoes}
export function novoEstado(agora, cfg) {
  const c = fotografarCfg(cfg);
  const inicio = typeof agora === 'number' && Number.isFinite(agora) ? agora : 0;
  return { inicio, limite: inicio + c.baseMs, ultimoProgresso: inicio,
           ultimaAssinatura: null, extensoes: 0, polls: 0 };
}
// Decide a cada poll. Retorna {acao:'pronto'|'esperar'|'reprovar', motivo, pollMs}
export function decidir(estado, amostra, agora, cfg) {
  const c = fotografarCfg(cfg);
  const a = fotografarAmostra(amostra);
  // Estado/relógio fora do contrato reprova nomeado fail-closed:
  // amostra null e agora NaN lançavam ou esperavam p/ sempre
  // (comparação com NaN é sempre falsa), escondendo o travamento.
  // Estado fotografado campo a campo, uma leitura por campo
  // (mesma régua da amostra/cfg): getter hostil/proxy revogado
  // lançava o erro cru na leitura direta, e estado congelado
  // lançava na escrita de polls — o smoke morria sem veredito em
  // vez de reprovar nomeado. Escrita conferida por releitura:
  // estado que não persiste progresso/extensão não prova janela
  // nenhuma (cada poll recomeçaria do mesmo ponto).
  const foto = {
    inicio: ler(estado, 'inicio'),
    limite: ler(estado, 'limite'),
    ultimoProgresso: ler(estado, 'ultimoProgresso'),
    ultimaAssinatura: ler(estado, 'ultimaAssinatura'),
    extensoes: ler(estado, 'extensoes'),
    polls: ler(estado, 'polls'),
  };
  // Invariante de era do relógio: inicio <= ultimoProgresso <= agora
  // e limite >= inicio (é o que novoEstado/decidir produzem).
  // Estado de outra era (agora << inicio, ex.: troca de fonte de
  // tempo entre criar e decidir) furava o teto absoluto —
  // agora-inicio negativo nunca atinge teto/stall/limite e, com
  // progresso a cada poll, o smoke esperava p/ sempre. Progresso
  // no futuro e limite antes do inicio são a mesma quebra.
  if (!estado || typeof estado !== 'object'
    || typeof agora !== 'number' || !Number.isFinite(agora)
    || !Number.isFinite(foto.inicio) || !Number.isFinite(foto.limite)
    || !Number.isFinite(foto.ultimoProgresso)
    || agora < foto.inicio || foto.limite < foto.inicio
    || foto.ultimoProgresso < foto.inicio || foto.ultimoProgresso > agora) {
    return { acao: 'reprovar', motivo: 'estado/relogio da janela invalido', pollMs: 0 };
  }
  if (!Number.isSafeInteger(foto.polls) || foto.polls < 0) foto.polls = 0;
  if (!Number.isSafeInteger(foto.extensoes) || foto.extensoes < 0) foto.extensoes = 0;
  const pollMs = Math.min(c.pollMaxMs, c.pollInicialMs * 2 ** Math.min(2, foto.extensoes));
  if (a.pronto) return { acao: 'pronto', motivo: 'runtime pronto', pollMs: 0 };
  if (erroFatal(a)) return { acao: 'reprovar', motivo: 'erro fatal na tela, esperar nao resolve', pollMs: 0 };
  const gravar = (campo, valor) => {
    try { estado[campo] = valor; } catch { return false; }
    return ler(estado, campo) === valor;
  };
  const semPersistencia = () => ({
    acao: 'reprovar', motivo: 'estado da janela nao persiste progresso', pollMs: 0,
  });
  foto.polls += 1;
  if (!gravar('polls', foto.polls)) return semPersistencia();
  const sig = assinatura(a);
  if (sig !== foto.ultimaAssinatura) {
    foto.ultimaAssinatura = sig;
    foto.ultimoProgresso = agora;
    if (!gravar('ultimaAssinatura', sig) || !gravar('ultimoProgresso', agora))
      return semPersistencia();
  }
  if (agora - foto.inicio >= c.tetoMs)
    return { acao: 'reprovar', motivo: `teto de ${c.tetoMs}ms atingido`, pollMs: 0 };
  if (agora - foto.ultimoProgresso >= c.stallMs)
    return { acao: 'reprovar', motivo: `sem progresso por ${c.stallMs}ms (travado)`, pollMs: 0 };
  if (agora >= foto.limite) {
    // So estende se houve progresso dentro da janela que esta vencendo.
    if (foto.ultimoProgresso > foto.limite - c.extensaoMs) {
      foto.limite = Math.min(foto.inicio + c.tetoMs, foto.limite + c.extensaoMs);
      foto.extensoes += 1;
      if (!gravar('limite', foto.limite) || !gravar('extensoes', foto.extensoes))
        return semPersistencia();
      return { acao: 'esperar', motivo: `progresso observado, extensao ${foto.extensoes}`, pollMs };
    }
    return { acao: 'reprovar', motivo: 'janela venceu sem progresso recente', pollMs: 0 };
  }
  return { acao: 'esperar', motivo: 'dentro da janela', pollMs };
}
export function resumo(estado, agora) {
  const inicio = ler(estado, 'inicio');
  const extensoes = ler(estado, 'extensoes');
  const polls = ler(estado, 'polls');
  return {
    // Espera negativa é relógio de outra era, não medida: null
    // declarado, mesma régua do decidir.
    esperaMs: Number.isFinite(agora) && Number.isFinite(inicio) && agora >= inicio
      ? agora - inicio : null,
    extensoes: Number.isSafeInteger(extensoes) && extensoes >= 0 ? extensoes : 0,
    polls: Number.isSafeInteger(polls) && polls >= 0 ? polls : 0,
  };
}
