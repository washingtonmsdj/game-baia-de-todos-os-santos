// Barramento de áudio único (onda 5, críticos #3/#4/#10): um só
// AudioContext para chuva + água (+ o que nascer), master gain ->
// compressor -> destination. Antes cada fonte criava o próprio
// contexto, a chuva ligava direto no destination contornando o
// compressor da água, mudo/suspensão eram dois caminhos e listener
// de gesto nunca era removido (resume() a cada tecla, WASD incluso).
//
// Contrato: contexto só nasce em unlock() (gesto do usuário, política
// de autoplay). Fontes chamam garantir() no próprio unlock e ligam o
// ganho delas em `entrada` (o master). suspender/retomar/setMuted são
// do barramento inteiro; fontes mantêm só a intenção local declarada.
// Falha de criação fecha o contexto parcial (sem vazar), limpa o erro
// no sucesso seguinte e para de tentar após MAX_FALHAS — estado e
// erro sempre declarados no snapshot, nunca 'tocando' com contexto
// suspenso.
import { mensagemDeErro } from './bootScreen.js';

export const MAX_FALHAS_AUDIO = 3;

// Contrato do bus injetado (SSOT): as fontes (chuva/água) e o gesto
// só aceitam quem tem a interface inteira. Bus malformado ({},
// 'false' de save/URL/config, versão velha sem método) passava no
// `bus ??` e o snapshot() da fonte lançava TypeError
// (barramento.snapshot is not a function) em vez de cair no bus
// próprio declarado, como bus ausente já fazia.
export function busAudioValido(bus) {
  if (!bus || typeof bus !== 'object') return false;
  try {
    return ['garantir', 'suspender', 'retomar', 'setMuted', 'snapshot', 'dispose']
      .every((metodo) => typeof bus[metodo] === 'function')
      && 'contexto' in bus && 'entrada' in bus;
  } catch { return false; } // getter que lança = interface quebrada
}

// Leitura de opção campo a campo, uma única vez e protegida
// (SSOT p/ bus/chuva/gesto): getter que lança derrubava a criação
// inteira na desestruturação, e getter mutante era relido. Campo
// ilegível vale o padrão declarado dele, sem apagar os demais —
// mesma régua das opções da pausa/ajuda.
export function campoOpcoesAudio(opcoes, chave, padrao) {
  try {
    const valor = opcoes[chave];
    return valor === undefined ? padrao : valor;
  } catch { return padrao; }
}

export function createAudioBus(opcoes = {}) {
  // Opções não-objeto (null de save/URL/config) lançavam TypeError
  // opaco na desestruturação; fora do contrato vale o padrão
  // inteiro declarado (mesma régua de planoCsm2/configSombra).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  let enabled = campoOpcoesAudio(opcoes, 'enabled', true);
  const muted = campoOpcoesAudio(opcoes, 'muted', false);
  const createContext = campoOpcoesAudio(opcoes, 'createContext', null);
  const AudioContextCtor = campoOpcoesAudio(opcoes, 'AudioContextCtor', null);
  let ctx = null;
  let master = null;
  let compressor = null;
  let erro = null;
  let falhas = 0;
  // Fronteira booleana estrita (família URL/save): 'false' truthy
  // ligava o bus desligado e silenciava o não-mudo.
  enabled = enabled === true;
  let mudo = muted === true;
  const suspensoes = new Set(); // origens que pediram suspensão
  const suspenso = () => suspensoes.size > 0;

  const fabrica = () => {
    if (createContext) return createContext();
    const Ctor = AudioContextCtor
      ?? globalThis.AudioContext ?? globalThis.webkitAudioContext ?? null;
    if (!Ctor) throw new Error('WebAudio indisponivel neste navegador');
    return new Ctor();
  };

  function aplicarMudo() {
    if (!ctx || !master) return;
    const alvo = mudo ? 0 : 1;
    if (master.gain.setTargetAtTime) {
      master.gain.setTargetAtTime(alvo, ctx.currentTime ?? 0, 0.15);
    } else master.gain.value = alvo;
  }

  // resume/suspend que lança síncrono (contexto fechado, fake,
  // navegador exótico) vira erro declarado, nunca exceção no gesto.
  // Valor lançado ilegível (sem protótipo, getter de message que
  // lança) idem: mensagemDeErro (SSOT do boot) nunca relança — o
  // String(e?.message ?? e) cru lançava dentro do catch e, na
  // rejeição do resume, virava unhandled rejection.
  const tentar = (fn) => {
    try { fn?.()?.catch?.((e) => { erro = mensagemDeErro(e).slice(0, 160); }); }
    catch (e) { erro = mensagemDeErro(e).slice(0, 160); }
  };

  // Cria (uma vez) contexto+master+compressor. Retorna true se o
  // barramento está utilizável; false declara erro no snapshot.
  // Idempotente e sem spam: já criado, só retoma se não suspenso.
  // Contexto fechado por fora (SO/navegador) é descartado e recriado
  // no próximo gesto: resume() num fechado rejeita para sempre e as
  // fontes ligariam num master morto fingindo 'running' (onda 12).
  // Fontes detectam a troca de contexto e religam os nós.
  function garantir() {
    if (!enabled) return false;
    if (ctx && ctx.state === 'closed') {
      try { master?.disconnect?.(); } catch { /* já desconectado */ }
      try { compressor?.disconnect?.(); } catch { /* idem */ }
      ctx = null; master = null; compressor = null;
    }
    if (ctx) {
      if (!suspenso() && ctx.state !== 'running') tentar(() => ctx.resume?.());
      return true;
    }
    if (falhas >= MAX_FALHAS_AUDIO) return false;
    let parcial = null;
    try {
      parcial = fabrica();
      const ganho = parcial.createGain();
      ganho.gain.value = mudo ? 0 : 1;
      let comp = null;
      if (typeof parcial.createDynamicsCompressor === 'function') {
        comp = parcial.createDynamicsCompressor();
        ganho.connect(comp); comp.connect(parcial.destination);
      } else {
        ganho.connect(parcial.destination);
      }
      ctx = parcial; master = ganho; compressor = comp;
      erro = null; // sucesso após erro limpa o estado (crítico #4)
      if (suspenso() && ctx.state === 'running') tentar(() => ctx.suspend?.());
      else if (!suspenso() && ctx.state !== 'running') tentar(() => ctx.resume?.());
      return true;
    } catch (e) {
      falhas++;
      erro = mensagemDeErro(e).slice(0, 160);
      // Fecha o parcial: contexto vazado a cada gesto estoura o teto
      // de contextos do navegador e a falha vira permanente.
      try { parcial?.close?.(); } catch { /* já fechado */ }
      ctx = null; master = null; compressor = null;
      return false;
    }
  }

  function snapshot() {
    const estado = !enabled ? 'desligado'
      : erro && !ctx ? 'erro'
        : !ctx ? 'aguardando-gesto'
          : suspenso() || ctx.state === 'suspended' ? 'suspenso'
            : ctx.state ?? 'desconhecido';
    return {
      enabled: Boolean(enabled), estado, muted: mudo, suspenso: suspenso(), suspensoes: [...suspensoes],
      contexto: ctx ? (ctx.state ?? 'desconhecido') : null,
      compressor: Boolean(compressor), erro, falhas,
      desistiu: falhas >= MAX_FALHAS_AUDIO && !ctx,
    };
  }

  return {
    garantir,
    unlock: garantir,
    get contexto() { return ctx; },
    get entrada() { return master; },
    get suspenso() { return suspenso(); },
    get muted() { return mudo; },
    // Pausa/menu/aba oculta: idempotente, só age na transição.
    // Intenção registrada mesmo antes de o contexto existir: unlock
    // posterior nasce suspenso em vez de tocar no menu.
    // Origens contam: chuva retomar não acorda a água ainda pausada
    // (e vice-versa); contexto só volta quando todas liberam.
    suspender(origem = 'bus') {
      const era = suspenso();
      suspensoes.add(origem);
      if (!era && ctx && ctx.state === 'running') tentar(() => ctx.suspend?.());
      return snapshot();
    },
    // Nunca cria contexto: criação continua só no gesto, via unlock.
    retomar(origem = 'bus') {
      suspensoes.delete(origem);
      if (suspenso()) return snapshot();
      if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
        tentar(() => ctx.resume?.());
      }
      return snapshot();
    },
    setMuted(valor) {
      mudo = valor === true;
      aplicarMudo();
      return snapshot();
    },
    snapshot,
    dispose() {
      try { master?.disconnect?.(); } catch { /* já desconectado */ }
      try { compressor?.disconnect?.(); } catch { /* idem */ }
      const fechando = ctx;
      ctx = null; master = null; compressor = null;
      // Estado coerente p/ reuso: suspensão/erro/falhas de uma vida
      // anterior não condenam o próximo garantir() a nascer suspenso
      // ou desistido sem contexto (onda 12).
      suspensoes.clear(); erro = null; falhas = 0;
      try { fechando?.close?.()?.catch?.(() => {}); } catch { /* já fechado */ }
      return snapshot();
    },
  };
}

// Liga unlock por gesto removendo os listeners após o primeiro gesto
// que cria o contexto (ou após desistir por falhas): nada de
// resume() a cada tecla pela sessão inteira. `aoDesbloquear` roda
// depois do garantir (fontes constroem os nós aí). Retorna o
// removedor manual. Alvo injetável p/ teste (window por padrão).
export function instalarUnlockPorGesto(bus, opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const alvo = campoOpcoesAudio(opcoes, 'alvo', globalThis);
  const aoDesbloquear = campoOpcoesAudio(opcoes, 'aoDesbloquear', null);
  // Bus malformado: sem listener, em vez de gesto lançando a cada
  // tecla/clique sem nunca remover os ouvintes.
  if (!busAudioValido(bus)) return () => {};
  try {
    if (typeof alvo?.addEventListener !== 'function') return () => {};
  } catch { return () => {}; } // getter que lança = alvo quebrado
  // Callback/remover malformados valem ausentes (mesma régua do hook
  // de fog do céu): aoDesbloquear 'false' lançava no gesto e
  // removeEventListener 'false' lançava no finally do gesto E no
  // removedor manual (HMR), prendendo os listeners p/ lançar de
  // novo a cada tecla — o que este instalador existe p/ evitar.
  // O `?.` só protegia null/undefined, não valor não-função.
  // Elo restante: bus com a forma válida mas garantir/snapshot que
  // lançam (versão velha/hostil) e alvo cujo add/remove lança
  // prendiam os listeners do mesmo jeito — gesto lançando a cada
  // tecla, remove do 1º tipo barrando o 2º e add do 2º deixando o
  // 1º órfão sem removedor. Erro do bus propaga UMA vez (como o do
  // aoDesbloquear), com os listeners já encerrados; `encerrado`
  // barra re-disparo mesmo se o alvo recusar a remoção.
  const aoDesbloquearOk = typeof aoDesbloquear === 'function'
    ? aoDesbloquear : null;
  let encerrado = false;
  const remover = () => {
    encerrado = true;
    for (const tipo of ['pointerdown', 'keydown']) {
      try {
        if (typeof alvo.removeEventListener === 'function') {
          alvo.removeEventListener(tipo, gesto);
        }
      } catch { /* um tipo que lança não barra o outro */ }
    }
  };
  const gesto = () => {
    if (encerrado) return;
    let ok = false;
    let erro = null;
    try { ok = bus.garantir() === true; } catch (e) { erro = e; }
    if (ok || erro) encerrado = true;
    // Fonte que lança ao construir os nós não pode prender os
    // listeners: sem o finally, cada tecla repetia o gesto (onda 12).
    try {
      if (ok) aoDesbloquearOk?.();
    } finally {
      let snap = null;
      try { snap = bus.snapshot(); } catch (e) { erro ??= e; encerrado = true; }
      if (encerrado || snap?.desistiu || !snap?.enabled) remover();
    }
    if (erro) throw erro;
  };
  try {
    alvo.addEventListener('pointerdown', gesto, { passive: true });
    alvo.addEventListener('keydown', gesto);
  } catch {
    remover(); // desfaz o que entrou; sem listener órfão
  }
  return remover;
}
