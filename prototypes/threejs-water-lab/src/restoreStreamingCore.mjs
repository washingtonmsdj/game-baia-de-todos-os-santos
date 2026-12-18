// Bay of All Saints — contrato único de restore/reset/teleporte (N2, C3/C9).
// Restore de save, reset e teleporte soltavam o jogador sobre setor
// possivelmente descarregado (sem visual/collider/suporte): ninguém
// chamava ensureReadyAt dos controladores de streaming (ruas/costa).
// Aqui é o ÚNICO dono da regra: preparar(pos) espera TODOS os
// controladores esperados ficarem prontos no ponto; qualquer falha =
// {ok:false} e o chamador NÃO teleporta (fail-closed, mantém posição
// atual ou usa o fallback declarado). Sem three/DOM.
//
// C3 (fail-closed de verdade):
//   - lista vazia NÃO é sucesso: {ok:false, motivo:'sem-controlador'};
//     só passa com opt-out explícito `permitirSemControladores:true`,
//     declarado no resultado (semControladores:true);
//   - controlador nomeado sem ensureReadyAt (ou nome em `esperados`
//     ausente da lista) reprova nomeado em `ausentes`, salvo opt-out
//     explícito por entrada (`esperado:false` = sistema desligado,
//     declarado em `optOuts`, nunca silencioso);
//   - timeout por controlador (padrão 30 s) com erro nomeado
//     `timeout:<nome>:<ms>ms` — promessa pendurada não trava o menu.
// C9 (barato): padrão é exigir SÓ o setor que contém o ponto
// (incluirRaioCarga:false); o raio inteiro é opt-in do boot.
//
// Opt-out condicional água/barco: controlador pode declarar
// `dispensavelEm:['agua','barco']` (ex.: cidade oficial, cujo
// ground-cell não existe sobre a baía). A dispensa NÃO vem da palavra
// do chamador: preparar(pos,{contexto:'agua'|'barco'}) exige
// classificarDestino(pos,contexto) injetado provando o destino
// (ok:true + tipo igual ao contexto + motivo); sem prova, prova
// inválida ou exceção = fail-closed e NENHUM controlador é dispensado.
// Controladores sem dispensavelEm (ruas/costa) continuam exigidos.
// Dispensa aplicada sai em optOutsCondicionais, nunca silenciosa.
import { timeoutValido } from './runtime/sectorStreamingCore.mjs';
import { mensagemDeErro } from './erroCore.mjs';

export const CONTEXTOS_RESTORE = Object.freeze(['terra', 'agua', 'barco']);

export const RESTORE_TIMEOUT_PADRAO_MS = 30000;

function comTimeout(promessa, ms, nome) {
  if (!timeoutValido(ms)) return promessa;
  let timer = null;
  const limite = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`timeout:${nome}:${ms}ms`)), ms);
  });
  return Promise.race([promessa, limite]).finally(() => clearTimeout(timer));
}

export function criarContratoRestore(controladores = [], opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object')
    throw new Error('restore: opções inválidas');
  if (opcoes.esperados !== undefined && !Array.isArray(opcoes.esperados))
    throw new Error('restore: esperados deve ser array de nomes');
  const {
    esperados = [],
    permitirSemControladores: permitirSemControladoresCru = false,
    timeoutMs: timeoutPadraoMs = RESTORE_TIMEOUT_PADRAO_MS,
    classificarDestino: classificarPadrao = null,
  } = opcoes ?? {};
  // Opt-out total só com booleano de verdade: 'false' (string de
  // URL/save) é truthy e liberava restore sem controlador nenhum.
  const permitirSemControladores = permitirSemControladoresCru === true;

  const lista = [];
  const ausentes = [];
  const optOuts = [];
  // Laço por índice: forEach pula buraco esparso e o controlador
  // faltante sumia da lista — restore aprovava sem esperar o sistema
  // que devia estar naquela posição. Buraco = ausente nomeado.
  const entradas = Array.isArray(controladores) ? controladores : [];
  for (let i = 0; i < entradas.length; i++) {
    const c = entradas[i];
    const nome = c?.nome ?? `controlador-${i}`;
    // Nome duplicado: dois controladores respondendo pelo mesmo sistema
    // escondiam qual falhou e duplicavam prontos — fail-closed.
    if (lista.some((x) => x.nome === nome) || ausentes.includes(nome) ||
        optOuts.includes(nome)) { ausentes.push(nome + ' (duplicado)'); continue; }
    if (c && typeof c.ensureReadyAt === 'function') {
      const dispensavelEm = (Array.isArray(c.dispensavelEm) ? c.dispensavelEm : [])
        .filter((t) => t === 'agua' || t === 'barco');
      lista.push({ nome, ensureReadyAt: c.ensureReadyAt, dispensavelEm });
    } else if (c?.esperado === false) {
      optOuts.push(nome); // sistema desligado, declarado — não é falha
    } else {
      ausentes.push(nome); // esperado mas sem método: fail-closed
    }
  }
  // Idem esperados: buraco esparso virava ausente `undefined` sem nome.
  for (let i = 0; i < esperados.length; i++) {
    const nome = esperados[i] ?? `esperado-${i}`;
    if (!lista.some((c) => c.nome === nome) && !ausentes.includes(nome)
        && !optOuts.includes(nome)) ausentes.push(nome);
  }

  async function preparar(posicao, opts = {}) {
    const {
      incluirRaioCarga: incluirRaioCargaCru = false, timeoutMs = timeoutPadraoMs,
      contexto = 'terra', classificarDestino = classificarPadrao,
    } = opts ?? {};
    const incluirRaioCarga = incluirRaioCargaCru === true;
    // Cópias: mutar o resultado não pode corromper o contrato.
    const base = { contexto, ausentes: [...ausentes], optOuts: [...optOuts],
      optOutsCondicionais: [], destinoProvado: null };
    // Timeout inválido desligava o prazo (comTimeout sem limite) e o
    // restore pendurava num controlador travado; >= 2^31 transborda
    // o setTimeout p/ ~1 ms e reprovava na hora. Ambos nomeados.
    if (!timeoutValido(timeoutMs)) {
      return { ok: false, motivo: 'timeout-invalido', prontos: [], ...base,
        falhas: [{ nome: 'timeout', erro: String(timeoutMs) }] };
    }
    if (!posicao || ![posicao.x ?? posicao[0], posicao.z ?? posicao[2]].every(Number.isFinite)) {
      return { ok: false, motivo: 'posicao-invalida', falhas: [], prontos: [], ...base };
    }
    if (!CONTEXTOS_RESTORE.includes(contexto)) {
      return { ok: false, motivo: 'contexto-invalido', falhas: [{ nome: 'destino', erro: String(contexto) }], prontos: [], ...base };
    }
    // Água/barco: prova obrigatória ANTES de dispensar qualquer um.
    let destinoProvado = null;
    if (contexto !== 'terra') {
      let prova = null;
      try {
        prova = typeof classificarDestino === 'function'
          ? await comTimeout(Promise.resolve().then(() => classificarDestino(posicao, contexto)), timeoutMs, 'destino')
          : null;
      } catch (e) {
        prova = { ok: false, motivo: mensagemDeErro(e).slice(0, 200) };
      }
      // Prova só com ok booleano: ok:'false' dispensava a cidade
      // sobre a baía sem prova nenhuma de água/barco.
      if (prova?.ok !== true || prova.tipo !== contexto || typeof prova.motivo !== 'string' || !prova.motivo) {
        return {
          ok: false, motivo: `destino-${contexto}-nao-provado`, prontos: [], ...base,
          falhas: [{ nome: 'destino', erro: prova?.motivo ?? 'sem-classificador' }],
        };
      }
      destinoProvado = { tipo: prova.tipo, motivo: prova.motivo, evidencias: prova.evidencias ?? null };
    }
    const dispensados = contexto === 'terra' ? []
      : lista.filter((c) => c.dispensavelEm.includes(contexto));
    const exigidos = lista.filter((c) => !dispensados.includes(c));
    const optOutsCondicionais = dispensados.map((c) => ({
      nome: c.nome, contexto, motivo: destinoProvado.motivo,
    }));
    const resultadoBase = { ...base, optOutsCondicionais, destinoProvado };
    if (ausentes.length || (!exigidos.length && !dispensados.length && !permitirSemControladores)) {
      return {
        ok: false, motivo: 'sem-controlador', prontos: [], ...resultadoBase,
        falhas: ausentes.map((nome) => ({ nome, erro: 'sem-controlador' })),
      };
    }
    if (!exigidos.length) {
      // Terra sem controladores só com opt-out total; água/barco com
      // todos dispensados vale pela prova do destino, declarada.
      return { ok: true, motivo: null, falhas: [], prontos: [], ...resultadoBase,
        ...(dispensados.length ? {} : { semControladores: true }) };
    }
    const resultados = await Promise.allSettled(
      exigidos.map((c) => comTimeout(
        Promise.resolve().then(() => c.ensureReadyAt(posicao, { incluirRaioCarga, timeoutMs })),
        timeoutMs, c.nome)));
    const falhas = [];
    const prontos = [];
    resultados.forEach((r, i) => {
      if (r.status === 'fulfilled') prontos.push(exigidos[i].nome);
      else falhas.push({ nome: exigidos[i].nome, erro: mensagemDeErro(r.reason).slice(0, 200) });
    });
    return falhas.length
      ? { ok: false, motivo: 'setor-nao-pronto', falhas, prontos, ...resultadoBase }
      : { ok: true, motivo: null, falhas, prontos, ...resultadoBase };
  }

  // Prepara o destino; se falhar, prepara o fallback (spawn) e declara
  // qual vale. Nunca devolve destino não preparado como se estivesse.
  async function prepararComFallback(posicao, fallback, opts = {}) {
    opts = opts ?? {};
    const destino = await preparar(posicao, opts);
    if (destino.ok) return { ...destino, posicao, usouFallback: false };
    if (!fallback) return { ...destino, posicao: null, usouFallback: false };
    // Fallback (spawn) é terra salvo declaração explícita: contexto
    // água/barco do destino nunca dispensa controlador no spawn.
    const reserva = await preparar(fallback, { ...opts, contexto: opts.contextoFallback ?? 'terra' });
    return reserva.ok
      ? { ...reserva, posicao: fallback, usouFallback: true, destinoFalhou: destino }
      : { ok: false, motivo: 'destino-e-fallback-nao-prontos', posicao: null,
          usouFallback: false, destinoFalhou: destino, fallbackFalhou: reserva };
  }

  return {
    preparar, prepararComFallback,
    controladores: lista.map((c) => c.nome),
    dispensaveis: lista.filter((c) => c.dispensavelEm.length)
      .map((c) => ({ nome: c.nome, dispensavelEm: [...c.dispensavelEm] })),
    ausentes: [...ausentes], optOuts: [...optOuts],
  };
}
