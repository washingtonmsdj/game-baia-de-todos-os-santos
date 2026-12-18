// Bay of All Saints — núcleo genérico de streaming por setor (onda 2, nº 9).
//
// Engine-neutro (sem Three/DOM/Rapier), no espírito de streamingGate.mjs:
// a cidade oficial (streamingCity.js) já streama setores de 256 m com
// raio de carga 160 m, descarga 230 m, concorrência 2 e update a 0,5 s;
// este núcleo estende o MESMO padrão a ruas autorais e costa, sem inventar
// um segundo sistema. Diferenças deliberadas vs. a cidade, declaradas:
//   - permanência mínima antes de descarregar (anti-thrash na borda);
//   - retry com backoff (setor distante que falhou não vira buraco
//     permanente quando o jogador chegar lá; a cidade exclui errors da
//     fila para sempre);
//   - ensureReadyAt(pos) para spawn/teleporte não soltarem o jogador
//     sobre o vazio.
// Nada aqui aprova candidata: ruas/costa seguem approved=false.

import { normalizePositionXZ, idSetorValido } from './streamingGate.mjs';

export { idSetorValido };
import { mensagemDeErro } from '../erroCore.mjs';

// Um padrão só (princípio 6 da prep-9): mesmos raios/histerese/concorrência
// da cidade oficial. Quem consome lê daqui, não copia número solto.
export const STREAMING_PADRAO = Object.freeze({
  raioCargaM: 160,
  raioDescargaM: 230,
  concorrencia: 2,
  permanenciaMinimaMs: 5000,
  retryBackoffMs: Object.freeze([2000, 5000, 15000]),
});

// Teto do setTimeout (int32): timeoutMs >= 2^31 sofre overflow e o
// prazo vira ~1 ms — restore/ensureReadyAt reprovavam na hora com
// erro de timeout mentiroso. Fonte única p/ setor, cidade e restore:
// acima do teto é timeout inválido, reprova nomeado (fail-closed),
// nunca clamp silencioso nem overflow.
export const TIMEOUT_MAX_MS = 2 ** 31 - 1;
export const timeoutValido = (ms) =>
  Number.isFinite(ms) && ms > 0 && ms <= TIMEOUT_MAX_MS;

// Tetos de sanidade do dado do manifesto (mesmos 50 km de
// coastline/correntes/rede viária): bounds finitos absurdos
// (±1e308) passavam e o setor "continha" qualquer ponto do mapa —
// carregava em todo lugar e prontoEm declarava chão pronto a
// 100 km do setor real. Bytes idem: 1e308 residente envenenava
// bytesResidentes/boot (soma virava Infinity); maior setor real
// versionado ~5,8 MB, teto generoso só barra o absurdo.
export const SETOR_COORD_MAX_M = 50000;
export const SETOR_BYTES_MAX = 1_000_000_000;
// Teto de concorrência (SSOT p/ setores e cidade oficial): quem
// consome aloca um worker/vaga por unidade — concurrency absurda do
// manifesto (1e9) travava/OOM no boot em vez de reprovar nomeado.
export const CONCORRENCIA_MAX = 256;
// Fotografia dos 4 números antes de validar/usar: o spread da lista
// crua materializava bounds_xz esparso de 50 milhões (18,6 s na
// sonda) antes da checagem de comprimento, travando o gate que
// existe p/ cair no fallback; e Array.isArray/every crus lançavam
// com bounds revogado/getter hostil na distância, em vez do
// Infinity declarado. Comprimento conferido primeiro, leitura
// única por índice, ilegível vale null — nunca truncar lista maior
// fingindo bounds de 4. Teto é sanidade do dado, não qualidade:
// setor de qualquer tier tem bounds de 4 números, cidade maior
// escala por mais setores (GTX 750 é piso, não teto).
const fotografarBounds = (b) => {
  try {
    if (!Array.isArray(b) || b.length !== 4) return null;
    const copia = [b[0], b[1], b[2], b[3]];
    return copia.every((v) => Number.isFinite(v) &&
      Math.abs(v) <= SETOR_COORD_MAX_M) &&
      copia[0] <= copia[2] && copia[1] <= copia[3] ? copia : null;
  } catch { return null; }
};
const boundsValidos = (b) => fotografarBounds(b) !== null;
// Mesma fotografia p/ quem decide bounds fora do controlador
// (costa: boundsSetorCosta) — uma régua só, sem cópia paralela.
export { fotografarBounds as fotografarBoundsSetor };
// idSetorValido mora no streamingGate (camada baixa, sem ciclo) e é
// reexportado acima: o Map do controlador distingue 1 de '1', mas as
// chaves de colisão/visual são concatenação de texto
// ('authored-streets:setor:' + id) — os dois setores residentes
// colidiam na mesma chave e a descarga de um removia a colisão do
// outro ainda residente.

// Bounds aceitos: bounds_xz [minX,minZ,maxX,maxZ] (pacotes ruas/costa) ou
// bounds [[minX,minY,minZ],[maxX,maxY,maxZ]] (manifesto da cidade).
export function normalizarBoundsXZ(setor) {
  // Leitura protegida e cópia antes de validar: getter que lança
  // (setor/bounds/item) derrubava o gate que existe p/ cair no
  // fallback declarado, e getter mutante validava um bounds e
  // devolvia outro na cópia.
  try {
    const b = setor?.bounds_xz;
    // Bounds invertidos (min>max) faziam distancia 0 numa faixa inteira
    // do mapa: setor "contendo" ponto fora dele e prontoEm mentindo.
    const copia = fotografarBounds(b);
    if (copia) return copia;
    const p = setor?.bounds;
    if (Array.isArray(p)) {
      const min = p[0], max = p[1];
      if (Array.isArray(min) && Array.isArray(max)) {
        const out = [min[0], min[2], max[0], max[2]];
        if (boundsValidos(out)) return out;
      }
    }
  } catch { /* ilegível vale sem bounds, nunca lança */ }
  return null;
}

// Campo lido uma única vez, protegido: id mutante era lido 3x no
// gate/controlador (validava 'b', conferia duplicado 'b' e gravava
// 'a' por cima do setor 'a' residente); getter que lança vazava cru
// em vez de reprovar nomeado / cair no fallback.
const ILEGIVEL = Symbol('campo-ilegivel');
const lerCampo = (obj, campo) => {
  try { return obj?.[campo]; } catch { return ILEGIVEL; }
};
const bytesValidos = (bytes) => bytes === undefined || bytes === null ||
  (Number.isFinite(bytes) && bytes >= 0 && bytes <= SETOR_BYTES_MAX);

// Contrato completo da lista de setores do controlador, p/ quem
// decide ANTES se o streaming pode ligar (costa: sem isto cai no
// merge global declarado). Conferência só de id/bounds com every()
// pulava buraco de array esparso e não via id duplicado/bytes
// absurdos: o gate declarava streaming ativo e o controlador
// lançava na montagem, em vez do fallback. Laço por índice: buraco
// lê undefined e reprova.
export function setoresStreamingValidos(setores) {
  try {
    if (!Array.isArray(setores) || !setores.length) return false;
    const ids = new Set();
    for (let i = 0; i < setores.length; i++) {
      const setor = setores[i];
      const id = lerCampo(setor, 'id');
      if (!idSetorValido(id) || ids.has(id) ||
          !normalizarBoundsXZ(setor)) return false;
      if (!bytesValidos(lerCampo(setor, 'bytes'))) return false;
      ids.add(id);
    }
    return true;
  } catch { return false; }
}

export function distanciaBoundsXZ(posicao, boundsXz) {
  const pos = normalizePositionXZ(posicao);
  // Bounds malformados (NaN/invertidos/não-array) devolviam NaN e
  // envenenavam ordenação/prontidão em silêncio: distância infinita.
  const bounds = fotografarBounds(boundsXz);
  if (!pos || !bounds) return Infinity;
  const dx = Math.max(bounds[0] - pos.x, 0, pos.x - bounds[2]);
  const dz = Math.max(bounds[1] - pos.z, 0, pos.z - bounds[3]);
  return Math.hypot(dx, dz);
}

// criarControladorSetores({
//   setores,        // [{id, bounds_xz|bounds, bytes?, ...}]
//   carregar,       // async (setor) => recurso (validado por quem injeta:
//                   // hash/tamanho/schema são fail-closed lá dentro)
//   descarregar,    // (setor, recurso) => void (dispose do recurso)
//   onCarregado,    // (setor, recurso) primário, antes de virar residente
//   onDescarregado, // (setor, recurso) primário, na descarga
//   agora,          // relógio injetável (teste); padrão Date.now
//   ...STREAMING_PADRAO
// }) -> {update, ensureReadyAt, prontoEm, stats, registrarHooks,
//        recursoDe, residentes, dispose}
export function criarControladorSetores(opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object')
    throw new Error('sectorStreaming: opções inválidas');
  // Leitura protegida campo a campo, uma única vez: getter hostil nas
  // opções derrubava a criação com o erro cru ('boom') em vez do
  // padrão declarado do campo / reprovação nomeada, apagando os
  // campos sãos ao lado. Ilegível vale ausente (padrão do campo);
  // setores ilegível reprova nomeado abaixo — padrão [] fingiria
  // streaming vazio válido.
  const campoOpcoes = (nome, padrao) => {
    const v = lerCampo(opcoes, nome);
    return v === ILEGIVEL || v === undefined ? padrao : v;
  };
  const setoresCru = lerCampo(opcoes, 'setores');
  const setores = setoresCru === ILEGIVEL || setoresCru === undefined ? [] : setoresCru;
  const carregar = campoOpcoes('carregar', undefined);
  const descarregar = campoOpcoes('descarregar', () => {});
  const onCarregado = campoOpcoes('onCarregado', null);
  const onDescarregado = campoOpcoes('onDescarregado', null);
  const agora = campoOpcoes('agora', () => Date.now());
  const raioCargaM = campoOpcoes('raioCargaM', STREAMING_PADRAO.raioCargaM);
  const raioDescargaM = campoOpcoes('raioDescargaM', STREAMING_PADRAO.raioDescargaM);
  const concorrencia = campoOpcoes('concorrencia', STREAMING_PADRAO.concorrencia);
  const permanenciaMinimaMs = campoOpcoes('permanenciaMinimaMs', STREAMING_PADRAO.permanenciaMinimaMs);
  const retryBackoffMs = campoOpcoes('retryBackoffMs', STREAMING_PADRAO.retryBackoffMs);
  if (setoresCru === ILEGIVEL)
    throw new Error('sectorStreaming: setores deve ser array');
  if (typeof carregar !== 'function') throw new Error('sectorStreaming: carregar é obrigatório');
  if (!Array.isArray(setores)) throw new Error('sectorStreaming: setores deve ser array');
  for (const [nome, fn] of [['descarregar', descarregar], ['agora', agora],
      ['onCarregado', onCarregado], ['onDescarregado', onDescarregado]])
    if (fn !== null && typeof fn !== 'function')
      throw new Error('sectorStreaming: ' + nome + ' deve ser função');
  // Opcao invalida nao vira streaming morto silencioso (concorrencia 0
  // nunca carregava e ensureReadyAt so acusava timeout; raioDescarga
  // menor que o de carga e thrash garantido na borda).
  // Tetos generosos: raio/permanência/backoff absurdos (1e308)
  // ligavam tudo para sempre ou nunca descarregavam/retentavam —
  // buraco permanente silencioso, mesma classe do dado absurdo.
  if (!Number.isFinite(raioCargaM) || raioCargaM < 0 ||
      !Number.isFinite(raioDescargaM) || raioDescargaM < raioCargaM ||
      raioDescargaM > SETOR_COORD_MAX_M)
    throw new Error('sectorStreaming: raios inválidos carga=' + raioCargaM + ' descarga=' + raioDescargaM);
  if (!Number.isInteger(concorrencia) || concorrencia < 1 || concorrencia > CONCORRENCIA_MAX)
    throw new Error('sectorStreaming: concorrencia inválida ' + concorrencia);
  if (!Number.isFinite(permanenciaMinimaMs) || permanenciaMinimaMs < 0 ||
      permanenciaMinimaMs > 3_600_000)
    throw new Error('sectorStreaming: permanenciaMinimaMs inválida ' + permanenciaMinimaMs);
  // Conferência por índice, não some(): buraco de array esparso
  // pulava a validação e a espera lia undefined ?? 0 — backoff
  // zerado retentava na hora até esgotar a lista (sonda: 101 cargas
  // imediatas com new Array(100), martelando fetch/setor quebrado).
  // Cópia congelada: mutação posterior da lista do chamador também
  // não envenena a espera já validada.
  if (!Array.isArray(retryBackoffMs) || !retryBackoffMs.length)
    throw new Error('sectorStreaming: retryBackoffMs inválido');
  // Fotografia por índice, leitura única protegida: item mutante
  // validava um valor e a cópia por spread gravava outro (ou getter
  // hostil vazava cru) — o validado é o congelado.
  const backoffFoto = [];
  for (let i = 0; i < retryBackoffMs.length; i++) {
    const v = lerCampo(retryBackoffMs, i);
    if (v === ILEGIVEL || !Number.isFinite(v) || v < 0 || v > 3_600_000)
      throw new Error('sectorStreaming: retryBackoffMs inválido');
    backoffFoto.push(v);
  }
  const backoffRetryMs = Object.freeze(backoffFoto);

  const estados = new Map();
  for (const setor of setores) {
    // Identidade/bytes fotografados uma única vez no estado: o resto
    // do controlador lê e.id/e.bytes, nunca o objeto do chamador de
    // novo (mutação posterior não troca a identidade residente).
    const id = lerCampo(setor, 'id');
    const bytes = lerCampo(setor, 'bytes');
    const bounds = normalizarBoundsXZ(setor);
    if (!idSetorValido(id) || !bounds) throw new Error('sectorStreaming: setor sem id/bounds: ' + JSON.stringify(id === ILEGIVEL ? null : id ?? null));
    if (estados.has(id)) throw new Error('sectorStreaming: setor duplicado ' + id);
    if (!bytesValidos(bytes))
      throw new Error('sectorStreaming: bytes inválidos no setor ' + id);
    estados.set(id, {
      id, bytes, setor, bounds, residente: false, recurso: null, pendente: null,
      desejado: false, forcarPendente: false, protegidoAte: null,
      carregadoEm: null, erro: null, tentativas: 0,
      proximaTentativaEm: 0, geracao: 0,
    });
  }

  let descartado = false;
  let ultimaPosicao = null;
  let ativos = 0;
  let cargas = 0, descargas = 0, bytesBaixadosTotal = 0, cargasSemBytes = 0;
  let bootCongelado = null; // N5: fotografia do boot, valor e não fórmula
  const montagensMs = []; // só montagem síncrona (hitch), sem fetch/hash
  const fetchesMs = [];
  const hooksExternos = new Set();
  const errosHooks = []; // C8: erro de hook coletado e declarado, nunca vaza recurso
  function coletarErroHook(e, fase, erro) {
    errosHooks.push({ id: e?.id ?? null, fase, erro: mensagemDeErro(erro) });
    if (errosHooks.length > 32) errosHooks.shift();
  }
  function descartarRecurso(e, recurso, fase) {
    try { descarregar(e.setor, recurso); } catch (erro) { coletarErroHook(e, fase, erro); }
  }
  const esperas = new Set(); // {ids:Set, resolve, reject}

  // Sem metadado de bytes o honesto é null, nunca 0 (R4/N5).
  const bytesDe = (e) => Number.isFinite(e.bytes) ? e.bytes : null;

  function notificarEsperas() {
    for (const espera of [...esperas]) {
      const faltando = [...espera.ids].filter((id) => !estados.get(id).residente);
      if (!faltando.length) { esperas.delete(espera); espera.resolve(espera.ids); continue; }
      const comErro = faltando.filter((id) => estados.get(id).erro && !estados.get(id).pendente);
      if (comErro.length && espera.rejeitarEmErro) {
        esperas.delete(espera);
        espera.reject(new Error('setor(es) falharam: ' +
          comErro.map((id) => id + ' (' + estados.get(id).erro + ')').join('; ')));
      }
    }
  }

  function descarregarEstado(e) {
    if (!e.residente) return;
    const recurso = e.recurso;
    e.residente = false; e.recurso = null; e.carregadoEm = null; e.geracao++;
    e.forcarPendente = false; e.protegidoAte = null;
    // Ordem segura: colisão/visual externos saem antes do recurso sumir;
    // nunca visual sem colisão nem colisão invisível. C8: hook que lança
    // é coletado/declarado e NÃO impede os demais nem o descarte — sem
    // isso o recurso ficava órfão em cena/física com estado não-residente.
    try {
      for (const h of hooksExternos) {
        try { h.onDescarregado?.(e.setor, recurso); }
        catch (erro) { coletarErroHook(e, 'onDescarregado-externo', erro); }
      }
      try { onDescarregado?.(e.setor, recurso); }
      catch (erro) { coletarErroHook(e, 'onDescarregado', erro); }
    } finally {
      descartarRecurso(e, recurso, 'descarregar');
      descargas++;
    }
  }

  // Graça pós-ensureReadyAt na régua da cidade oficial: pendente sem
  // prazo (Infinity); residente, permanência mínima deste controlador
  // a partir do pedido/conclusão — não do carregadoEm antigo, senão o
  // update do interesse antigo descarregava o destino do restore
  // enquanto os outros controladores ainda esperavam.
  const prazoGraca = () => {
    const agoraMs = agora();
    return Number.isFinite(agoraMs) ? agoraMs + permanenciaMinimaMs : 0;
  };

  function registrarErro(e, erro) {
    e.forcarPendente = false; e.protegidoAte = null;
    e.erro = mensagemDeErro(erro);
    e.tentativas++;
    const espera = backoffRetryMs[Math.min(e.tentativas - 1, backoffRetryMs.length - 1)];
    // Esgotado o backoff, só volta a tentar ao sair e reentrar no raio
    // (update reseta tentativas) ou via ensureReadyAt forçado.
    e.proximaTentativaEm = e.tentativas > backoffRetryMs.length ? Infinity : agora() + espera;
  }

  function iniciarCarga(e, { forcar = false } = {}) {
    if (descartado || e.residente || e.pendente) return e.pendente;
    if (!forcar && agora() < e.proximaTentativaEm) return null;
    const geracao = ++e.geracao;
    const t0 = agora();
    ativos++;
    const trabalho = (async () => {
      let recurso = null;
      try {
        recurso = await carregar(e.setor);
        // Recurso vazio residente fingia setor pronto sem visual/colisão
        // (recursoDe null indistinguível de não-residente): falha nomeada.
        if (recurso === null || recurso === undefined)
          throw new Error('sectorStreaming: carregar devolveu recurso vazio no setor ' + e.id);
        // Anti-corrida (mesmo cuidado de StreamingCity.load): se o setor
        // deixou de ser desejado ou o controlador morreu, o recurso é
        // descartado sem entrar em cena/física.
        if (descartado || geracao !== e.geracao || !e.desejado) {
          descartarRecurso(e, recurso, 'descarregar-anti-corrida');
          return null;
        }
        // Montar antes de declarar residente/pronto: primário (malhas do
        // doc), depois hooks externos (visual + colisão). Hook que lança
        // = carga falhou, setor não finge pronto.
        fetchesMs.push(agora() - t0);
        if (fetchesMs.length > 64) fetchesMs.shift();
        const tMontagem = agora();
        try {
          onCarregado?.(e.setor, recurso);
        } catch (erroPrimario) {
          // C8: primário lançou antes de residente — recurso descartado
          // garantido, senão geometria/colisão vazam segurando backoff.
          coletarErroHook(e, 'onCarregado', erroPrimario);
          descartarRecurso(e, recurso, 'descarregar-apos-onCarregado');
          throw erroPrimario;
        }
        e.residente = true; e.recurso = recurso; e.carregadoEm = agora(); e.forcarPendente = false;
        if (e.protegidoAte === Infinity) e.protegidoAte = prazoGraca();
        e.erro = null; e.tentativas = 0; e.proximaTentativaEm = 0;
        let primeiroErroHook = null;
        for (const h of hooksExternos) {
          try { h.onCarregado?.(e.setor, recurso); }
          catch (erroHook) {
            coletarErroHook(e, 'onCarregado-externo', erroHook);
            primeiroErroHook ??= erroHook;
          }
        }
        if (primeiroErroHook) {
          descarregarEstado(e);
          throw primeiroErroHook;
        }
        montagensMs.push(agora() - tMontagem);
        cargas++;
        const b = bytesDe(e);
        if (b === null) cargasSemBytes++; else bytesBaixadosTotal += b;
        if (montagensMs.length > 64) montagensMs.shift();
        return recurso;
      } catch (erro) {
        registrarErro(e, erro);
        return null;
      } finally {
        ativos--;
        if (e.pendente === trabalho) e.pendente = null;
        notificarEsperas();
        // Vaga liberada: puxa o próximo desejado na fila de prioridade.
        if (!descartado) enfileirar();
      }
    })();
    e.pendente = trabalho;
    return trabalho;
  }

  // Fila única com teto de concorrência declarado (C9): nem o
  // ensureReadyAt forçado fura `concorrencia` — força só fura o
  // backoff e ganha prioridade na fila.
  function enfileirar(posicao = ultimaPosicao) {
    const faltantes = [...estados.values()]
      .filter((e) => e.desejado && !e.residente && !e.pendente &&
        (e.forcarPendente || agora() >= e.proximaTentativaEm))
      .sort((a, b) => {
        const da = posicao ? distanciaBoundsXZ(posicao, a.bounds) : 0;
        const db = posicao ? distanciaBoundsXZ(posicao, b.bounds) : 0;
        // Forçado primeiro, contém o ponto, distância, id.
        return (b.forcarPendente ? 1 : 0) - (a.forcarPendente ? 1 : 0) ||
          (da === 0 ? 0 : 1) - (db === 0 ? 0 : 1) || da - db ||
          String(a.id).localeCompare(String(b.id));
      });
    for (const e of faltantes) {
      if (ativos >= concorrencia) break;
      iniciarCarga(e, { forcar: e.forcarPendente });
    }
  }

  // Chamado na cadência da cidade (0,5 s) a partir do interesse
  // (câmera/alvo top-down/jogador — quem chama decide, como na cidade).
  function update(posicao) {
    const pos = normalizePositionXZ(posicao);
    if (!pos || descartado) return stats();
    ultimaPosicao = pos;
    for (const e of estados.values()) {
      const d = distanciaBoundsXZ(pos, e.bounds);
      const eraDesejado = e.desejado;
      // Carga forçada (ensureReadyAt do restore/boot) não é cancelada
      // pelo interesse da câmera: update() longe do destino marcava
      // desejado=false, a anti-corrida descartava o recurso e a
      // espera só saía no timeout de 30 s. Residente, a proteção vira
      // graça (protegidoAte): setor antigo exigido pelo restore era
      // descarregado na hora pelo update longe — permanência desde o
      // carregadoEm já vencida — enquanto os outros controladores do
      // restore ainda esperavam. Proteção sai quando o interesse
      // chega (dentro do raio de descarga: regra normal volta) ou
      // quando a graça expira longe (restore falho não pina setor).
      if (e.protegidoAte !== null && e.residente &&
          (d <= raioDescargaM ||
           (Number.isFinite(e.protegidoAte) && agora() >= e.protegidoAte &&
            d > raioDescargaM))) {
        e.protegidoAte = null;
      }
      e.desejado = d <= raioCargaM || e.protegidoAte !== null ||
        (e.forcarPendente && !e.residente);
      if (eraDesejado && !e.desejado && e.erro) {
        // Saiu do raio: próximo retorno pode tentar de novo do zero.
        e.tentativas = 0; e.proximaTentativaEm = 0;
      }
      if (e.residente && e.protegidoAte === null && d > raioDescargaM &&
          agora() - (e.carregadoEm ?? 0) >= permanenciaMinimaMs) {
        descarregarEstado(e);
      }
    }
    enfileirar(pos);
    return stats();
  }

  // Prontidão no ponto: setores que contêm a posição residentes.
  // Sem setor contendo o ponto, pronto=false declarado — não finge chão.
  function prontoEm(posicao = ultimaPosicao) {
    const pos = normalizePositionXZ(posicao);
    if (!pos) return { pronto: false, motivo: 'posicao-invalida', contendo: [], faltando: [] };
    const contendo = [...estados.values()].filter((e) => distanciaBoundsXZ(pos, e.bounds) === 0);
    const faltando = contendo.filter((e) => !e.residente).map((e) => e.id);
    const comErro = contendo.filter((e) => e.erro && !e.residente).map((e) => e.id);
    return {
      pronto: contendo.length > 0 && faltando.length === 0,
      motivo: !contendo.length ? 'sem-setor-no-ponto'
        : comErro.length ? 'setor-com-erro'
        : faltando.length ? 'setor-pendente' : 'pronto',
      contendo: contendo.map((e) => e.id),
      faltando,
      comErro,
    };
  }

  // Espera os setores do ponto (e, com incluirRaioCarga, todo o
  // conjunto do raio — uso do boot; restore usa só o ponto, C9).
  // Força tentativa imediata mesmo em backoff, respeitando o teto de
  // concorrência via fila. NÃO chama update(): o interesse da câmera
  // (ultimaPosicao/desejado dos demais) não é sequestrado pelo destino
  // do restore; só os exigidos viram desejados. Timeout nomeado (C3):
  // carregar pendurado rejeita em vez de travar menu/reset para sempre.
  async function ensureReadyAt(posicao, opcoesEspera = {}) {
    // Opções lidas protegidas, uma única vez: getter hostil em
    // timeoutMs/incluirRaioCarga (ou opções null) derrubava a espera
    // com erro cru em vez do padrão declarado do campo.
    const campoEspera = (nome, padrao) => {
      const v = lerCampo(opcoesEspera, nome);
      return v === ILEGIVEL || v === undefined ? padrao : v;
    };
    const incluirRaioCargaCru = campoEspera('incluirRaioCarga', false);
    const timeoutMs = campoEspera('timeoutMs', 30000);
    // Só booleano de verdade liga o raio (mesma régua do restore):
    // 'false' (string truthy de URL/save) carregava o raio inteiro
    // num restore que declarou só o ponto.
    const incluirRaioCarga = incluirRaioCargaCru === true;
    const pos = normalizePositionXZ(posicao);
    if (!pos) throw new Error('ensureReadyAt: posição inválida');
    // Timeout inválido (NaN/0/negativo) desligava o prazo e a espera
    // pendurava para sempre num carregar travado; >= 2^31 transborda
    // o setTimeout p/ ~1 ms. Ambos reprovam nomeados.
    if (!timeoutValido(timeoutMs))
      throw new Error('ensureReadyAt: timeoutMs inválido ' + timeoutMs);
    if (descartado) throw new Error('ensureReadyAt: controlador descartado');
    const exigidos = [...estados.values()].filter((e) =>
      distanciaBoundsXZ(pos, e.bounds) === 0 ||
      (incluirRaioCarga && distanciaBoundsXZ(pos, e.bounds) <= raioCargaM));
    if (!exigidos.length) throw new Error('ensureReadyAt: sem setor no ponto ' + JSON.stringify(pos));
    for (const e of exigidos) {
      e.desejado = true;
      if (e.residente) {
        // Já residente (possivelmente antigo): graça a partir do
        // pedido, senão o update do interesse antigo descarrega o
        // destino durante a espera dos outros controladores.
        e.protegidoAte = prazoGraca();
      } else {
        e.forcarPendente = true;
        e.protegidoAte = Infinity;
      }
    }
    enfileirar(pos);
    const ids = new Set(exigidos.map((e) => e.id));
    if ([...ids].every((id) => estados.get(id).residente)) return ids;
    return new Promise((resolve, reject) => {
      const espera = { ids, resolve, reject, rejeitarEmErro: true, timer: null };
      espera.timer = setTimeout(() => {
        esperas.delete(espera);
        const faltando = [...ids].filter((id) => !estados.get(id).residente);
        reject(new Error(`ensureReadyAt: timeout:${timeoutMs}ms faltando=${faltando.join(',')}`));
      }, timeoutMs);
      const resolver = espera.resolve, rejeitar = espera.reject;
      espera.resolve = (v) => { clearTimeout(espera.timer); resolver(v); };
      espera.reject = (e) => { clearTimeout(espera.timer); rejeitar(e); };
      esperas.add(espera);
      notificarEsperas();
    });
  }

  function stats(posicao = ultimaPosicao) {
    const residentes = [...estados.values()].filter((e) => e.residente);
    const ordenadas = [...montagensMs].sort((a, b) => a - b);
    return {
      residentes: residentes.map((e) => e.id),
      pendentes: [...estados.values()].filter((e) => e.pendente).map((e) => e.id),
      erros: [...estados.values()].filter((e) => e.erro)
        .map((e) => ({ id: e.id, erro: e.erro, tentativas: e.tentativas })),
      errosHooks: [...errosHooks],
      bytesBaixadosTotal: cargasSemBytes ? null : bytesBaixadosTotal,
      bytesResidentes: residentes.some((e) => bytesDe(e) === null) ? null
        : residentes.reduce((a, e) => a + bytesDe(e), 0),
      setoresSemBytes: residentes.filter((e) => bytesDe(e) === null).map((e) => e.id),
      boot: bootCongelado,
      cargas, descargas,
      // Hitch = montagem síncrona visual+colisão; fetch/hash fora (R5).
      montagemMs: {
        amostras: montagensMs.length,
        ultima: montagensMs.length ? montagensMs[montagensMs.length - 1] : null,
        p95: ordenadas.length ? ordenadas[Math.min(ordenadas.length - 1, Math.floor(ordenadas.length * 0.95))] : null,
      },
      fetchMs: {
        amostras: fetchesMs.length,
        p95: fetchesMs.length ? [...fetchesMs].sort((a, b) => a - b)[Math.min(fetchesMs.length - 1, Math.floor(fetchesMs.length * 0.95))] : null,
      },
      prontoEm: posicao ? prontoEm(posicao) : null,
      raioCargaM, raioDescargaM, concorrencia,
    };
  }

  // Hooks externos (visual/colisão) com replay dos já residentes, como
  // setSectorHooks da cidade. Retorna função para desregistrar.
  function registrarHooks(hooksCru) {
    if (descartado) throw new Error('sectorStreaming: registrarHooks em controlador descartado');
    // Fotografia protegida, leitura única: getter hostil vazava cru
    // na conferência e hook mutante era relido a cada carga/descarga
    // (validava uma função, chamava outra). O registrado é a
    // fotografia; ilegível reprova nomeado.
    const onCarregadoHook = lerCampo(hooksCru, 'onCarregado');
    const onDescarregadoHook = lerCampo(hooksCru, 'onDescarregado');
    if (!hooksCru || typeof hooksCru !== 'object' ||
        onCarregadoHook === ILEGIVEL || onDescarregadoHook === ILEGIVEL ||
        (onCarregadoHook !== undefined && typeof onCarregadoHook !== 'function') ||
        (onDescarregadoHook !== undefined && typeof onDescarregadoHook !== 'function'))
      throw new Error('sectorStreaming: hooks inválidos');
    const hooks = { onCarregado: onCarregadoHook, onDescarregado: onDescarregadoHook };
    hooksExternos.add(hooks);
    if (hooks.onCarregado) {
      // C8: replay que lança no meio NÃO deixa o hook registrado — e os
      // residentes que o replay JÁ montou (visual/colisão externos)
      // recebem onDescarregado de rollback, senão vazam órfãos: o hook
      // sai do registro e nunca mais é chamado na descarga real.
      let primeiroErro = null;
      const montados = [];
      for (const e of estados.values()) {
        if (!e.residente) continue;
        // Inclui o que lançou: pode ter montado metade (física sim,
        // suporte não) antes de lançar; remoção é idempotente.
        montados.push(e);
        try { hooks.onCarregado(e.setor, e.recurso); }
        catch (erro) { coletarErroHook(e, 'replay-onCarregado', erro); primeiroErro ??= erro; }
      }
      if (primeiroErro) {
        hooksExternos.delete(hooks);
        for (const e of montados.reverse()) {
          try { hooks.onDescarregado?.(e.setor, e.recurso); }
          catch (erro) { coletarErroHook(e, 'rollback-replay-onDescarregado', erro); }
        }
        throw primeiroErro;
      }
    }
    return () => hooksExternos.delete(hooks);
  }

  return {
    update, ensureReadyAt, prontoEm, stats, registrarHooks,
    // Congela a fotografia do boot uma vez (bytes baixados até jogável);
    // chamadas seguintes devolvem o mesmo valor, não recalculam (R5).
    marcarBoot() {
      if (!bootCongelado) {
        const st = stats();
        bootCongelado = Object.freeze({
          bytesBaixadosTotal: st.bytesBaixadosTotal,
          bytesResidentes: st.bytesResidentes,
          residentes: Object.freeze([...st.residentes]),
          cargas: st.cargas, emMs: agora(),
        });
      }
      return bootCongelado;
    },
    recursoDe: (id) => estados.get(id)?.recurso ?? null,
    residentes: () => [...estados.values()].filter((e) => e.residente)
      .map((e) => ({ setor: e.setor, recurso: e.recurso })),
    dispose() {
      descartado = true;
      for (const e of estados.values()) { e.desejado = false; descarregarEstado(e); }
      for (const espera of esperas) espera.reject(new Error('controlador de setores descartado'));
      esperas.clear();
    },
  };
}
