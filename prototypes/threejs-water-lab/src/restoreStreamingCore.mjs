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
import { normalizePositionXZ } from './runtime/streamingGate.mjs';
import { mensagemDeErro, rotuloValorSeguro } from './erroCore.mjs';
import { lerCampo, ehLista, itensLista, CAMPO_ILEGIVEL }
  from './geometriaQuadCore.mjs';

// Fronteira fotografada campo a campo, uma única vez (régua SSOT de
// geometriaQuadCore): getter hostil em opções/controlador/opts/prova
// e lista revogada lançavam o erro cru em vez do fail-closed
// nomeado, nome Symbol entrava em prontos/ausentes e
// prepararComFallback devolvia a posição crua — mutante provava
// x=10 no preparo e o chamador relia outro ponto p/ teleportar.
// Ilegível vale ausente e reprova nomeado; o conferido é o usado.
// Eco de diagnóstico com o teto de 160 já usado nos snapshots
// irmãos: contexto/timeout ilegível (sem protótipo/toString hostil)
// lançava no String(...) cru em vez do fail-closed nomeado, e
// contexto/timeout/motivo/nome de 1 MB ecoavam inteiros no resultado
// serializado. Nome acima do teto não registra (identidade fingida
// não trunca p/ casar com outro controlador); motivo da prova é só
// eco, então publica truncado sem invalidar a prova.
const ECO_RESTORE_MAX = 160;
const ecoRestore = (v) => rotuloValorSeguro(v).slice(0, ECO_RESTORE_MAX);
const nomeValido = (v) => typeof v === 'string' && v.length > 0 &&
  v.length <= ECO_RESTORE_MAX;
// Evidências da prova fotografadas no contrato do produtor
// (classificarDestinoRestoreAgua): o objeto cru saía por
// referência no destinoProvado — campo desconhecido gigante
// inchava o resultado serializado, getter hostil dentro dele
// lançava no JSON do snapshot e mutar a prova depois adulterava
// o diagnóstico guardado. Só os campos conhecidos, finitos,
// atravessam; ilegível/desconhecido vale ausente, sem invalidar
// a prova (quem dispensa é ok/tipo/motivo, como antes).
const fotoEvidencias = (ev) => {
  if (!ev || typeof ev !== 'object' || ehLista(ev)) return null;
  const foto = {};
  for (const campo of ['profundidadeM', 'waterLevel', 'distanciaBarcoM']) {
    const v = lerCampo(ev, campo);
    if (Number.isFinite(v)) foto[campo] = v;
  }
  for (const campo of ['destino', 'barco']) {
    const sub = lerCampo(ev, campo);
    if (!sub || typeof sub !== 'object' || ehLista(sub)) continue;
    const x = lerCampo(sub, 'x');
    const z = lerCampo(sub, 'z');
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    foto[campo] = { x, z };
    if (campo === 'barco') {
      const heading = lerCampo(sub, 'heading');
      foto[campo].heading = Number.isFinite(heading) ? heading : null;
    }
  }
  return foto;
};
const fotoPosicao = (pos) => {
  if (ehLista(pos)) return [lerCampo(pos, 0), lerCampo(pos, 1), lerCampo(pos, 2)];
  if (pos && typeof pos === 'object')
    return { x: lerCampo(pos, 'x'), y: lerCampo(pos, 'y'), z: lerCampo(pos, 'z') };
  return pos ?? null;
};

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
  const esperadosBrutos = lerCampo(opcoes, 'esperados');
  if (esperadosBrutos !== undefined && !ehLista(esperadosBrutos))
    throw new Error('restore: esperados deve ser array de nomes');
  const esperados = esperadosBrutos === undefined
    ? [] : itensLista(esperadosBrutos);
  if (!ehLista(esperados))
    throw new Error('restore: esperados deve ser array de nomes');
  const permitirSemControladoresCru =
    lerCampo(opcoes, 'permitirSemControladores');
  const timeoutBruto = lerCampo(opcoes, 'timeoutMs');
  const timeoutPadraoMs = timeoutBruto === undefined
    ? RESTORE_TIMEOUT_PADRAO_MS : timeoutBruto;
  const classificarBruto = lerCampo(opcoes, 'classificarDestino');
  const classificarPadrao = classificarBruto === undefined
    ? null : classificarBruto;
  // Opt-out total só com booleano de verdade: 'false' (string de
  // URL/save) é truthy e liberava restore sem controlador nenhum.
  const permitirSemControladores = permitirSemControladoresCru === true;

  const lista = [];
  const ausentes = [];
  const optOuts = [];
  // Laço por índice: forEach pula buraco esparso e o controlador
  // faltante sumia da lista — restore aprovava sem esperar o sistema
  // que devia estar naquela posição. Buraco = ausente nomeado.
  const entradasBrutas = ehLista(controladores)
    ? itensLista(controladores) : [];
  // length ilegível: controlador faltante nomeado, nunca lista vazia
  // aprovando pelo opt-out de outro sistema.
  const entradas = ehLista(entradasBrutas) ? entradasBrutas : [null];
  for (let i = 0; i < entradas.length; i++) {
    const c = entradas[i];
    const nomeBruto = lerCampo(c, 'nome');
    // Nome presente mas ilegível/não-texto (Symbol/objeto) não
    // registra sob nome sintético: ausente nomeado, fail-closed.
    // Sem nome (undefined) segue o sintético declarado de antes.
    if (nomeBruto !== undefined && !nomeValido(nomeBruto)) {
      ausentes.push(`controlador-${i}`); continue;
    }
    const nome = nomeBruto ?? `controlador-${i}`;
    // Nome duplicado: dois controladores respondendo pelo mesmo sistema
    // escondiam qual falhou e duplicavam prontos — fail-closed.
    if (lista.some((x) => x.nome === nome) || ausentes.includes(nome) ||
        optOuts.includes(nome)) { ausentes.push(nome + ' (duplicado)'); continue; }
    const ensureReadyAt = lerCampo(c, 'ensureReadyAt');
    if (typeof ensureReadyAt === 'function') {
      const dispensavelBruto = lerCampo(c, 'dispensavelEm');
      const dispensavelItens = ehLista(dispensavelBruto)
        ? itensLista(dispensavelBruto) : [];
      const dispensavelEm = (ehLista(dispensavelItens)
        ? dispensavelItens : [])
        .filter((t) => t === 'agua' || t === 'barco');
      lista.push({ nome, ensureReadyAt, dispensavelEm });
    } else if (lerCampo(c, 'esperado') === false) {
      optOuts.push(nome); // sistema desligado, declarado — não é falha
    } else {
      ausentes.push(nome); // esperado mas sem método: fail-closed
    }
  }
  // Idem esperados: buraco esparso virava ausente `undefined` sem nome.
  for (let i = 0; i < esperados.length; i++) {
    const nomeBruto = esperados[i];
    const nome = nomeValido(nomeBruto) ? nomeBruto : `esperado-${i}`;
    if (!lista.some((c) => c.nome === nome) && !ausentes.includes(nome)
        && !optOuts.includes(nome)) ausentes.push(nome);
  }

  async function preparar(posicao, opts = {}) {
    const incluirRaioCargaCru = lerCampo(opts, 'incluirRaioCarga');
    const timeoutBruto = lerCampo(opts, 'timeoutMs');
    const timeoutMs = timeoutBruto === undefined
      ? timeoutPadraoMs : timeoutBruto;
    const contextoBruto = lerCampo(opts, 'contexto');
    const contexto = contextoBruto === undefined ? 'terra' : contextoBruto;
    const classificarBruto = lerCampo(opts, 'classificarDestino');
    const classificarDestino = classificarBruto === undefined
      ? classificarPadrao : classificarBruto;
    const incluirRaioCarga = incluirRaioCargaCru === true;
    // Cópias: mutar o resultado não pode corromper o contrato.
    const base = {
      contexto: CONTEXTOS_RESTORE.includes(contexto)
        ? contexto : ecoRestore(contexto),
      ausentes: [...ausentes], optOuts: [...optOuts],
      optOutsCondicionais: [], destinoProvado: null };
    // Timeout inválido desligava o prazo (comTimeout sem limite) e o
    // restore pendurava num controlador travado; >= 2^31 transborda
    // o setTimeout p/ ~1 ms e reprovava na hora. Ambos nomeados.
    if (!timeoutValido(timeoutMs)) {
      return { ok: false, motivo: 'timeout-invalido', prontos: [], ...base,
        falhas: [{ nome: 'timeout', erro: ecoRestore(timeoutMs) }] };
    }
    // Régua única de posição do streaming (teto de sanidade de 50 km
    // incluso): a conferência finita duplicada aqui aceitava
    // x=1e308 e declarava restore pronto chamando os controladores
    // num ponto que gate/cidade/setores reprovam como inválido.
    // A fotografia normalizada é o que classificador/controladores
    // recebem — getter mutante não prova um ponto e prepara outro.
    const pos = normalizePositionXZ(posicao);
    if (!pos) {
      return { ok: false, motivo: 'posicao-invalida', falhas: [], prontos: [], ...base };
    }
    if (!CONTEXTOS_RESTORE.includes(contexto)) {
      return { ok: false, motivo: 'contexto-invalido', falhas: [{ nome: 'destino', erro: ecoRestore(contexto) }], prontos: [], ...base };
    }
    // Água/barco: prova obrigatória ANTES de dispensar qualquer um.
    let destinoProvado = null;
    if (contexto !== 'terra') {
      let prova = null;
      try {
        prova = typeof classificarDestino === 'function'
          ? await comTimeout(Promise.resolve().then(() => classificarDestino(pos, contexto)), timeoutMs, 'destino')
          : null;
      } catch (e) {
        prova = { ok: false, motivo: mensagemDeErro(e).slice(0, 200) };
      }
      // Prova só com ok booleano: ok:'false' dispensava a cidade
      // sobre a baía sem prova nenhuma de água/barco. Fotografia
      // campo a campo: getter hostil/mutante na prova lançava cru
      // ou provava um tipo/motivo e publicava outro.
      const provaFoto = {
        ok: lerCampo(prova, 'ok'), tipo: lerCampo(prova, 'tipo'),
        motivo: lerCampo(prova, 'motivo'),
        evidencias: lerCampo(prova, 'evidencias'),
      };
      const motivoProva = typeof provaFoto.motivo === 'string' &&
        provaFoto.motivo.length > 0
        ? provaFoto.motivo.slice(0, ECO_RESTORE_MAX) : null;
      if (provaFoto.ok !== true || provaFoto.tipo !== contexto ||
          !motivoProva) {
        return {
          ok: false, motivo: `destino-${contexto}-nao-provado`, prontos: [], ...base,
          falhas: [{ nome: 'destino',
            erro: motivoProva ?? 'sem-classificador' }],
        };
      }
      destinoProvado = { tipo: provaFoto.tipo, motivo: motivoProva,
        evidencias: fotoEvidencias(provaFoto.evidencias) };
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
        Promise.resolve().then(() => c.ensureReadyAt(pos, { incluirRaioCarga, timeoutMs })),
        timeoutMs, c.nome)));
    const falhas = [];
    const prontos = [];
    resultados.forEach((r, i) => {
      if (r.status !== 'fulfilled') {
        falhas.push({ nome: exigidos[i].nome, erro: mensagemDeErro(r.reason).slice(0, 200) });
        return;
      }
      // Resolver declarando nao-pronto tambem e falha: false ou
      // veredito presente (ok/ready) sem true de verdade — ok:'false'
      // truthy incluso, mesma regua da prova de destino — contava
      // como pronto e o restore teleportava p/ setor frio. Void/Set
      // de ids (retorno real de ruas/costa/cidade) segue pronto;
      // motivo declarado sai nomeado com o teto de eco.
      const v = r.value;
      const veredito = v && typeof v === 'object'
        ? [lerCampo(v, 'ok'), lerCampo(v, 'ready')] : [];
      if (v === false
          || veredito.some((x) => x !== undefined && x !== true)) {
        const motivo = v && typeof v === 'object'
          ? lerCampo(v, 'motivo') : null;
        falhas.push({ nome: exigidos[i].nome,
          erro: typeof motivo === 'string' && motivo.length > 0
            ? motivo.slice(0, ECO_RESTORE_MAX)
            : 'ensureReadyAt-declarou-nao-pronto' });
      } else prontos.push(exigidos[i].nome);
    });
    return falhas.length
      ? { ok: false, motivo: 'setor-nao-pronto', falhas, prontos, ...resultadoBase }
      : { ok: true, motivo: null, falhas, prontos, ...resultadoBase };
  }

  // Prepara o destino; se falhar, prepara o fallback (spawn) e declara
  // qual vale. Nunca devolve destino não preparado como se estivesse.
  async function prepararComFallback(posicao, fallback, opts = {}) {
    // Opts e posições fotografados uma única vez: spread cru lançava
    // em getter hostil (chave desconhecida inclusive) e a posição
    // devolvida era a crua — o preparo provava um ponto e o
    // chamador teleportava p/ outro na releitura mutante.
    const optsFoto = {
      incluirRaioCarga: lerCampo(opts, 'incluirRaioCarga'),
      timeoutMs: lerCampo(opts, 'timeoutMs'),
      contexto: lerCampo(opts, 'contexto'),
      classificarDestino: lerCampo(opts, 'classificarDestino'),
    };
    // Ilegível não é declaração explícita: getter hostil em
    // contextoFallback vazava o sentinel CAMPO_ILEGIVEL como
    // contexto do spawn e o fallback são reprovava
    // contexto-invalido, derrubando a rede de segurança do
    // restore. Sem declaração legível vale terra, como o
    // ausente; declaração explícita inválida segue fail-closed
    // nomeada no preparar do fallback.
    const contextoFallbackBruto = lerCampo(opts, 'contextoFallback');
    const contextoFallback = contextoFallbackBruto === CAMPO_ILEGIVEL
      ? undefined : contextoFallbackBruto;
    const posicaoFoto = fotoPosicao(posicao);
    const destino = await preparar(posicaoFoto, optsFoto);
    if (destino.ok) return { ...destino, posicao: posicaoFoto, usouFallback: false };
    if (!fallback) return { ...destino, posicao: null, usouFallback: false };
    // Fallback (spawn) é terra salvo declaração explícita: contexto
    // água/barco do destino nunca dispensa controlador no spawn.
    const fallbackFoto = fotoPosicao(fallback);
    const reserva = await preparar(fallbackFoto,
      { ...optsFoto, contexto: contextoFallback ?? 'terra' });
    return reserva.ok
      ? { ...reserva, posicao: fallbackFoto, usouFallback: true, destinoFalhou: destino }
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
