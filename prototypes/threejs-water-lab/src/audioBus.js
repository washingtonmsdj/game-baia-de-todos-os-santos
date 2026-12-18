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

// Bus com a forma válida mas método/getter que lança (versão
// velha/hostil, getter mutante que só quebra depois da conferência)
// derrubava snapshot()/unlock()/suspender() das duas fontes com o
// erro cru. Adaptador único: toda chamada/leitura protegida, erro
// vira estado declarado no snapshot saneado (só campos do contrato,
// lidos uma vez — circular/BigInt do bus não quebra a serialização
// do diagnóstico da fonte). O bus original segue exposto pela fonte
// (identidade p/ o dono/gesto); só o uso interno passa por aqui.
export function protegerBusAudio(bus) {
  let ultimoErro = null;
  const registrar = (e) => { ultimoErro = mensagemDeErro(e).slice(0, 160); };
  const chamar = (metodo, ...args) => {
    try { return bus[metodo](...args); } catch (e) { registrar(e); return undefined; }
  };
  const ler = (chave) => {
    try { return bus[chave]; } catch (e) { registrar(e); return null; }
  };
  function snapshot() {
    let cru = null;
    try { cru = bus.snapshot(); } catch (e) { registrar(e); }
    const campo = (chave) => {
      try { return cru?.[chave]; } catch { return undefined; }
    };
    // Texto saneado com o mesmo teto do ultimoErro: erro/estado de
    // bus hostil com megabytes ia cru p/ o snapshot das fontes e
    // inchava o diagnóstico serializado.
    const texto = (v) => (typeof v === 'string' && v ? v.slice(0, 160) : null);
    // Suspensões fotografadas índice a índice com teto de varredura:
    // lista esparsa com length de 50 milhões travava o snapshot()
    // das fontes por segundos no filter (sonda: ~4,8 s), e getter
    // hostil num índice apagava as origens sãs ao lado. Origens
    // reais são poucas ('clima'/'agua'/'bus'); teto generoso p/
    // fontes futuras, sem varrer length absurdo.
    const suspensoes = [];
    try {
      const lista = campo('suspensoes');
      if (Array.isArray(lista)) {
        const teto = Math.min(lista.length, 256);
        for (let i = 0; i < teto; i++) {
          try {
            const origem = lista[i];
            if (typeof origem === 'string' && origem) {
              suspensoes.push(origem.slice(0, 160));
            }
          } catch { /* índice ilegível vale ausente */ }
        }
      }
    } catch { /* lista ilegível vale vazia declarada */ }
    const falhas = campo('falhas');
    return {
      enabled: campo('enabled') === true,
      estado: texto(campo('estado')) ?? (ultimoErro ? 'erro' : 'desconhecido'),
      muted: campo('muted') === true,
      suspenso: campo('suspenso') === true,
      suspensoes,
      contexto: texto(campo('contexto')),
      compressor: campo('compressor') === true,
      erro: texto(campo('erro')) ?? ultimoErro,
      falhas: Number.isFinite(falhas) && falhas > 0 ? Math.floor(falhas) : 0,
      desistiu: campo('desistiu') === true,
    };
  }
  const garantir = () => {
    const ok = chamar('garantir') === true;
    if (ok) ultimoErro = null;
    return ok;
  };
  return {
    garantir,
    unlock: garantir,
    get contexto() { return ler('contexto'); },
    get entrada() { return ler('entrada'); },
    get suspenso() { return ler('suspenso') === true; },
    get muted() { return ler('muted') === true; },
    suspender(origem) { chamar('suspender', origem); return snapshot(); },
    retomar(origem) { chamar('retomar', origem); return snapshot(); },
    setMuted(valor) { chamar('setMuted', valor); return snapshot(); },
    snapshot,
    dispose() { chamar('dispose'); return snapshot(); },
  };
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

// Fronteira do contexto/nós já criados (SSOT bus/chuva/água): o
// objeto nasce são no unlock, mas getter/método que só quebra
// depois (mutante/hostil, navegador exótico) lançava o erro cru no
// frame (update da água), no gesto (setMuted) e no snapshot das
// três fontes. Estado só vale texto não-vazio lido uma vez;
// ilegível/não-texto vale null declarado — nunca 'running' fingido
// nem cru circular quebrando a serialização do diagnóstico.
export function estadoContextoAudio(ctx) {
  if (!ctx || (typeof ctx !== 'object' && typeof ctx !== 'function')) {
    return null;
  }
  const estado = campoOpcoesAudio(ctx, 'state', null);
  return typeof estado === 'string' && estado ? estado : null;
}

// AudioParam de um nó (gain/frequency/pan) lido protegido: getter
// hostil no nó derrubava o update antes de chegar ao parâmetro.
export function paramDoNoAudio(no, chave) {
  if (!no || (typeof no !== 'object' && typeof no !== 'function')) return null;
  const param = campoOpcoesAudio(no, chave, null);
  return param && (typeof param === 'object' || typeof param === 'function')
    ? param : null;
}

// Aplica valor num AudioParam sem lançar: método que lança/ilegível
// cai na escrita direta declarada; escrita que também lança vale
// sem aquela aplicação (o são ao lado segue). Valor não-finito
// vira 0 (NaN/Infinity em AudioParam lança ou envenena o ganho);
// currentTime ilegível/não-finito vale 0. Retorna se aplicou.
// Tau/tempo também têm domínio: tau NaN/Infinity/texto e tempo
// 1e308 iam crus ao setTargetAtTime e a automação nunca movia o
// ganho (mudo/fade fingindo aplicado, retorno true), e tau
// negativo só era salvo pelo RangeError caindo na escrita direta
// (clique, sem fade). Tau fora do domínio vale o padrão 0,25 e
// acima do teto clampado (fade longo de tier futuro, sem travar);
// tempo negativo/absurdo vale 0 (imediato), como o ilegível.
const TAU_AUDIO_MAX = 10;
const TEMPO_AUDIO_MAX = 1e9; // ~31 anos de sessão: currentTime real nunca chega
export function aplicarParamAudio(param, valor, ctx, tau = 0.25) {
  if (!param || (typeof param !== 'object' && typeof param !== 'function')) {
    return false;
  }
  const alvo = Number.isFinite(valor) ? valor : 0;
  const escrever = () => {
    try { param.value = alvo; return true; } catch { return false; }
  };
  const metodo = campoOpcoesAudio(param, 'setTargetAtTime', null);
  if (typeof metodo !== 'function' || !ctx) return escrever();
  const tempo = campoOpcoesAudio(ctx, 'currentTime', null);
  const tempoOk = Number.isFinite(tempo) && tempo >= 0
    && tempo <= TEMPO_AUDIO_MAX ? tempo : 0;
  const tauOk = Number.isFinite(tau) && tau > 0
    ? Math.min(tau, TAU_AUDIO_MAX) : 0.25;
  try {
    metodo.call(param, alvo, tempoOk, tauOk);
    return true;
  } catch { return escrever(); }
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
  // Origem só vale texto não-vazio ('clima'/'agua'/'bus'): crua de
  // save/config, suspender(null) prendia o bus p/ sempre (retomar()
  // libera 'bus', não null) e suspender(circular/BigInt) quebrava a
  // serialização do snapshot inteiro. Fora do contrato vale a
  // origem padrão declarada, a mesma dos dois lados. Teto de 160
  // (mesma régua do snapshot saneado): origem de megabytes ia crua
  // p/ suspensoes do snapshot próprio; truncada dos dois lados,
  // suspender/retomar com o mesmo texto seguem casando.
  const origemValida = (origem) => (
    typeof origem === 'string' && origem ? origem.slice(0, 160) : 'bus'
  );

  const fabrica = () => {
    // Fábrica não-função ('false'/1/{} de save/URL/config) vale
    // ausente e cai no próximo caminho, mesma régua do callback do
    // gesto: createContext 'false' com AudioContextCtor válido
    // injetado lançava 'createContext is not a function' a cada
    // gesto até desistir (MAX_FALHAS), sem nunca usar o ctor são;
    // AudioContextCtor 'false' idem barrando o global do navegador.
    if (typeof createContext === 'function') return createContext();
    const Ctor = [AudioContextCtor, globalThis.AudioContext,
      globalThis.webkitAudioContext]
      .find((candidato) => typeof candidato === 'function') ?? null;
    if (!Ctor) throw new Error('WebAudio indisponivel neste navegador');
    return new Ctor();
  };

  function aplicarMudo() {
    if (!ctx || !master) return;
    aplicarParamAudio(paramDoNoAudio(master, 'gain'), mudo ? 0 : 1, ctx, 0.15);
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
    if (ctx && estadoContextoAudio(ctx) === 'closed') {
      try { master?.disconnect?.(); } catch { /* já desconectado */ }
      try { compressor?.disconnect?.(); } catch { /* idem */ }
      ctx = null; master = null; compressor = null;
    }
    if (ctx) {
      if (!suspenso() && estadoContextoAudio(ctx) !== 'running') tentar(() => ctx.resume?.());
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
      const estadoNovo = estadoContextoAudio(ctx);
      if (suspenso() && estadoNovo === 'running') tentar(() => ctx.suspend?.());
      else if (!suspenso() && estadoNovo !== 'running') tentar(() => ctx.resume?.());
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
    const estadoCtx = estadoContextoAudio(ctx);
    const estado = !enabled ? 'desligado'
      : erro && !ctx ? 'erro'
        : !ctx ? 'aguardando-gesto'
          : suspenso() || estadoCtx === 'suspended' ? 'suspenso'
            : estadoCtx ?? 'desconhecido';
    return {
      enabled: Boolean(enabled), estado, muted: mudo, suspenso: suspenso(), suspensoes: [...suspensoes],
      contexto: ctx ? (estadoCtx ?? 'desconhecido') : null,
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
    suspender(origem) {
      const era = suspenso();
      suspensoes.add(origemValida(origem));
      if (!era && ctx && estadoContextoAudio(ctx) === 'running') tentar(() => ctx.suspend?.());
      return snapshot();
    },
    // Nunca cria contexto: criação continua só no gesto, via unlock.
    retomar(origem) {
      suspensoes.delete(origemValida(origem));
      if (suspenso()) return snapshot();
      const estadoCtx = estadoContextoAudio(ctx);
      if (ctx && estadoCtx !== 'running' && estadoCtx !== 'closed') {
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
  // 1º órfão sem removedor. Idem getter hostil nos campos do
  // snapshot (desistiu/enabled): a leitura crua no finally lançava
  // antes do remover() e repetia a cada gesto. Erro do bus propaga
  // UMA vez (como o do aoDesbloquear), com os listeners já
  // encerrados; `encerrado` barra re-disparo mesmo se o alvo
  // recusar a remoção.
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
      // Campos lidos uma única vez e protegidos: getter hostil em
      // desistiu/enabled é snapshot ilegível, mesma régua do
      // snapshot() que lança — encerra e propaga uma vez.
      let desistiu = false;
      let habilitado;
      try {
        desistiu = snap?.desistiu;
        habilitado = snap?.enabled;
      } catch (e) { erro ??= e; encerrado = true; }
      if (encerrado || desistiu || !habilitado) remover();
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
