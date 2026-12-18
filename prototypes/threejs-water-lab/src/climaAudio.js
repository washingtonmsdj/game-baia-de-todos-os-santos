// Som da chuva leve: procedural, sem asset. Só existe com ?audio=1
// (opt-in, igual ao som da água), só nasce após gesto do usuário
// (política de autoplay) e respeita o mudo das configurações.
// Fonte ligada ao barramento único (audioBus.js): um só
// AudioContext/master/compressor para chuva+água. Sem bus injetado,
// cria o próprio — o main injeta o compartilhado (integração).
// Fora do clima chuva o ganho cai a zero com fade; nada finge clima
// real. Estado deriva também de ctx.state: suspenso nunca é
// 'tocando'; falha fecha o parcial e sucesso limpa o erro (#4).
import { CLIMAS, climaValido, resolverClima } from './clima.js';
import {
  createAudioBus, busAudioValido, campoOpcoesAudio, protegerBusAudio,
  estadoContextoAudio, paramDoNoAudio, aplicarParamAudio, taxaAmostragemAudio,
  tetoAmostrasBufferAudio,
} from './audioBus.js';
import { mensagemDeErro } from './bootScreen.js';

export const CLIMAS_AUDIO = CLIMAS; // reexport do SSOT (clima.js)
const GANHO_CHUVA = 0.055;

export function createClimaAudio(opcoes = {}) {
  // Opções não-objeto (null de save/URL/config) lançavam TypeError
  // opaco na desestruturação; fora do contrato vale o padrão
  // inteiro declarado (mesma régua de planoCsm2/configSombra).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  let enabled = campoOpcoesAudio(opcoes, 'enabled', false);
  const muted = campoOpcoesAudio(opcoes, 'muted', false);
  const clima = campoOpcoesAudio(opcoes, 'clima', 'dia');
  const createContext = campoOpcoesAudio(opcoes, 'createContext', null);
  const bus = campoOpcoesAudio(opcoes, 'bus', null);
  const resolvido = resolverClima(clima);
  let climaAtual = resolvido.clima;
  let climaFallback = resolvido.fallback ? resolvido.pedido : null;
  enabled = enabled === true; // 'false' truthy não liga a chuva
  let mudo = muted === true;
  let suspenso = false;
  let descartado = false; // dispose terminal (como céu/sombra)
  let gain = null;
  let fonte = null;
  let filtros = [];
  let ctxFonte = null; // contexto onde os nós nasceram (troca = religa)
  let erroFonte = null;
  // Bus injetado malformado vale bus ausente: próprio declarado, em
  // vez de snapshot() lançando TypeError (régua em audioBus.js).
  const busInjetado = busAudioValido(bus) ? bus : null;
  const busOriginal = busInjetado ?? createAudioBus({ enabled, muted, createContext });
  // Uso interno protegido: método/getter do injetado que lança vira
  // erro declarado, não exceção no gesto/frame (régua em audioBus.js).
  const barramento = protegerBusAudio(busOriginal);
  const ctx = () => barramento.contexto;

  const ganhoAlvo = () =>
    (enabled && !descartado && !suspenso && !mudo && climaAtual === 'chuva' ? GANHO_CHUVA : 0);

  function aplicarGanho() {
    const c = ctx();
    if (!c || !gain) return;
    // Parâmetro/contexto que só quebra depois do unlock não lança
    // no setClima/setMuted/retomar: régua única do barramento.
    aplicarParamAudio(paramDoNoAudio(gain, 'gain'), ganhoAlvo(), c, 0.6);
  }

  // Desmonta os nós da fonte (parcial de erro, dispose ou troca de
  // contexto do bus): filtros inclusos, nada órfão ligado ao master.
  function desmontarFonte() {
    try { fonte?.stop?.(); } catch { /* já parado */ }
    for (const no of [fonte, ...filtros, gain]) {
      try { no?.disconnect?.(); } catch { /* idem */ }
    }
    gain = null; fonte = null; filtros = []; ctxFonte = null;
  }

  function unlock() {
    // Gesto tardio pós-dispose (HMR) recriava contexto e ressuscitava
    // a chuva sobre o bus já fechado pelo dono.
    if (!enabled || descartado) return snapshot();
    if (!barramento.garantir()) return snapshot();
    // Bus recriou o contexto (fechado por fora): nós velhos apontam
    // p/ master morto — desmonta e religa no contexto novo (onda 12).
    if (gain && ctxFonte !== ctx()) desmontarFonte();
    if (gain) { aplicarGanho(); return snapshot(); }
    const c = ctx();
    if (!c) return snapshot(); // garantir sem contexto: erro já declarado no bus
    try {
      // Ruído branco em loop -> passa-altas (tira o ronco) ->
      // passa-baixas (tira o chiado agudo) -> ganho -> master do bus.
      const segundos = 2;
      const taxa = taxaAmostragemAudio(c);
      const amostras = Math.floor(taxa * segundos);
      const buffer = c.createBuffer(1, amostras, taxa);
      const dados = buffer.getChannelData(0);
      const total = tetoAmostrasBufferAudio(dados, amostras);
      let ultimo = 0;
      for (let i = 0; i < total; i++) {
        const branco = Math.random() * 2 - 1;
        ultimo = ultimo * 0.72 + branco * 0.28; // suaviza (chuva, não estática)
        dados[i] = ultimo * 2.4;
      }
      fonte = c.createBufferSource();
      fonte.buffer = buffer;
      fonte.loop = true;
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500;
      gain = c.createGain(); gain.gain.value = 0;
      filtros = [hp, lp];
      fonte.connect(hp); hp.connect(lp); lp.connect(gain);
      gain.connect(barramento.entrada);
      fonte.start();
      ctxFonte = c;
      erroFonte = null;
      aplicarGanho();
    } catch (e) {
      erroFonte = mensagemDeErro(e).slice(0, 160);
      desmontarFonte();
    }
    return snapshot();
  }

  function snapshot() {
    const c = ctx();
    const estadoCtx = estadoContextoAudio(c);
    const busSnap = barramento.snapshot(); // fotografia única
    const erro = erroFonte ?? busSnap.erro;
    // Mudo efetivo: o master do bus silencia a fonte mesmo com a
    // intenção local ligada — bus nasce mutado do mudo persistido
    // (main) ou a outra fonte comandou o bus, e o snapshot declarava
    // 'tocando'/muted:false com o master em zero (sonda 18/12).
    // Fonte desligada/descartada declara só a intenção local: o mudo
    // do bus alheio não é dela (mesma régua de não comandar o bus).
    const mudoEfetivo = mudo || (enabled && !descartado && busSnap.muted);
    const estado = descartado ? 'descartado'
      : !enabled ? 'desligado-sem-audio-1'
      : erro && !gain ? 'erro'
        : !c || !gain ? 'aguardando-gesto'
          // Fechado/interrompido por fora (SO, troca de dispositivo)
          // nao e 'tocando': so 'running' toca. Fechado declara o
          // proprio estado (proximo gesto recria via bus); qualquer
          // outro nao-running (suspended/interrupted) e suspensao.
          : estadoCtx === 'closed' ? 'contexto-fechado'
          : suspenso || estadoCtx !== 'running' ? 'suspenso'
            : mudoEfetivo ? 'silenciado'
              : climaAtual !== 'chuva' ? 'fora-da-chuva'
                : 'tocando';
    return {
      enabled: Boolean(enabled), clima: climaAtual, climaFallback,
      muted: mudoEfetivo, suspenso, estado, ganhoAlvo: ganhoAlvo(),
      contexto: c ? (estadoCtx ?? 'desconhecido') : null,
      erro: gain ? null : erro,
      bus: busSnap,
    };
  }

  return {
    unlock,
    bus: busOriginal,
    // Pausa/menu/aba oculta (main sincroniza): intenção local +
    // barramento inteiro suspende junto (água idem, idempotente).
    suspender() {
      // Fonte desligada não suspende barramento compartilhado alheio
      // (água tocando refém de uma chuva sem ?audio=1, onda 12).
      if (!enabled || descartado || suspenso) return snapshot();
      suspenso = true;
      barramento.suspender('clima');
      return snapshot();
    },
    // Nunca cria contexto: criação continua só no gesto, via unlock.
    retomar() {
      if (descartado || !suspenso) return snapshot();
      suspenso = false;
      barramento.retomar('clima');
      aplicarGanho();
      return snapshot();
    },
    setClima(novo) {
      if (descartado) return snapshot();
      if (climaValido(novo)) { climaAtual = novo; climaFallback = null; }
      // Pedido pela régua SSOT: cru (BigInt/circular) quebrava a
      // serialização do snapshot; não-texto vira marcador declarado.
      else climaFallback = resolverClima(novo, climaAtual).pedido;
      aplicarGanho();
      return snapshot();
    },
    setMuted(valor) {
      if (descartado) return snapshot();
      mudo = valor === true;
      aplicarGanho();
      if (enabled) barramento.setMuted(mudo);
      return snapshot();
    },
    snapshot,
    dispose() {
      if (descartado) return;
      descartado = true;
      desmontarFonte();
      // Libera a própria suspensão: dispose suspenso deixava o bus
      // compartilhado suspenso p/ sempre (água muda, onda 12).
      if (suspenso) { suspenso = false; barramento.retomar('clima'); }
      erroFonte = null;
      // Bus compartilhado tem dono (main): só o próprio é fechado
      // (inclusive o que substituiu um injetado malformado).
      if (!busInjetado) barramento.dispose();
    },
  };
}
