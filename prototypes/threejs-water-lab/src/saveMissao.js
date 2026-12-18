// Save de missao do Bay of All Saints (lane 7; v2 na onda 2, tarefa 7).
// Missao completa: olhar -> juncao -> sinal -> lacerda -> mercado ->
// retorno (+ extra-palacio opcional pos-conclusao). Regras:
// - schema versionado e validado (sintaxe E semantica: tetos de
//   sanidade); presente-mas-invalido e descarte DECLARADO no menu
//   (lerSaveMissaoDetalhado), nunca null silencioso;
// - pontos NAO sao gravados: recalculados das etapas/eventos/bonus
//   (objetivoTutorial.pontosDoSave) sao a unica fonte, inclusive no
//   cartao do menu — disco nao promete pontos;
// - concluir a principal limpa o save (salvo extra em andamento);
// - contexto 'veiculo' guarda posicao/rumo do carro; 'barco' idem p/ o
//   barco (posicao = jogador a bordo); 'agua' = nadando/mergulhando na
//   posicao salva; sem contexto='ape'. Restore aquatico exige prova do
//   runtime da agua (classificarDestinoRestoreAgua), nunca so o rotulo.
// v2: etapas da descida/entrega, waypoint atual, eventos
// (batidas/quedas/vermelhos), distancia, duracao de TEMPO ATIVO,
// instante ativo da entrega e avaliacao do sinal (recalculo de bonus).
// Migracao v1->v2 pura: prefixo ate sinal migra igual; v1 na etapa
// 'retorno' curto migra para 'lacerda' (ainda nao desceu). A chave de
// storage segue a v1 de proposito: e onde o save antigo mora.
import { rumoValido } from './minimapaCorredor.js';
import { gravarStorageConferido, apagarStorageConferido, parseJsonStorage } from './dialogoFoco.js';
export const SAVE_MISSAO_KEY = 'boas-missao-save-v1';
export const SAVE_MISSAO_VERSAO = 2;
// Congelados (mesma regua dos vocabularios clima/camera):
// importador mutando etapa/rotulo quebrava migracao e cartao.
export const ETAPAS_SAVE = Object.freeze(['olhar', 'juncao', 'sinal', 'lacerda', 'mercado', 'retorno']);
export const ETAPA_EXTRA_SAVE = 'extra-palacio';
export const ROTULO_ETAPA_SAVE = Object.freeze({
  olhar: 'Olhe ao redor', juncao: 'Caminhe até a Junção', sinal: 'Vá até o sinal',
  lacerda: 'Desça a pé até o Elevador Lacerda',
  mercado: 'Entregue o pacote no Mercado Modelo',
  retorno: 'Volte ao Início subindo a pé',
  'extra-palacio': 'Extra opcional: Palácio Rio Branco',
});
// Leitura protegida campo a campo, uma unica vez (mesma regua de
// objetivo/marcos/ajuda/pausa): getter hostil/mutante ou proxy
// revogado no save direto (fake/lab) lancava em validar/migrar/
// montar/resumo/gravar em vez do null/false declarado, e campo
// lido varias vezes podia validar uma coisa e gravar outra. A
// fotografia abaixo le cada campo do schema uma vez so; ilegivel
// vale ausente — essencial ausente reprova o save, metadado
// opcional (heading/salvoEm) cai no padrao declarado, e o campo
// sao ao lado segue valendo.
const ler = (obj, campo) => { try { return obj?.[campo]; } catch { return undefined; } };
const ehLista = (v) => { try { return Array.isArray(v); } catch { return false; } };
function fotografarLista(v, teto) {
  if (!ehLista(v)) return v;
  let n;
  try { n = v.length; } catch { return null; }
  if (!Number.isInteger(n) || n < 0) return null;
  const copia = [];
  for (let i = 0; i < Math.min(n, teto); i++) copia[i] = ler(v, i);
  // Acima do teto basta o marcador "grande demais" p/ as reguas de
  // comprimento, sem copiar lista absurda nem estourar o length.
  copia.length = Math.min(n, teto + 1);
  return copia;
}
const temCampo = (obj, campo) => { try { return campo in obj; } catch { return false; } };
function fotografarObjeto(v, campos) {
  if (!v || typeof v !== 'object' || ehLista(v)) return v;
  const copia = {};
  for (const campo of campos) if (temCampo(v, campo)) copia[campo] = ler(v, campo);
  return copia;
}
function fotografarSave(bruto) {
  if (!bruto || typeof bruto !== 'object' || ehLista(bruto)) return bruto;
  const copia = {};
  const campo = (nome, valor) => { if (temCampo(bruto, nome)) copia[nome] = valor; };
  campo('versao', ler(bruto, 'versao'));
  campo('etapaId', ler(bruto, 'etapaId'));
  campo('concluidas', fotografarLista(ler(bruto, 'concluidas'), ETAPAS_SAVE.length + 1));
  campo('posicao', fotografarLista(ler(bruto, 'posicao'), 3));
  campo('headingRad', ler(bruto, 'headingRad'));
  campo('contexto', ler(bruto, 'contexto'));
  campo('veiculoPosicao', fotografarLista(ler(bruto, 'veiculoPosicao'), 3));
  campo('veiculoHeadingRad', ler(bruto, 'veiculoHeadingRad'));
  campo('barcoPosicao', fotografarLista(ler(bruto, 'barcoPosicao'), 3));
  campo('barcoHeadingRad', ler(bruto, 'barcoHeadingRad'));
  campo('waypointIndice', ler(bruto, 'waypointIndice'));
  campo('eventos', fotografarObjeto(ler(bruto, 'eventos'),
    ['batidas', 'quedas', 'vermelhos']));
  const checkpoint = ler(bruto, 'checkpoint');
  campo('checkpoint', checkpoint && typeof checkpoint === 'object' && !ehLista(checkpoint)
    ? fotografarObjeto(checkpoint, ['etapaId', 'posicao'])
    : checkpoint);
  if (copia.checkpoint && typeof copia.checkpoint === 'object'
    && temCampo(copia.checkpoint, 'posicao'))
    copia.checkpoint.posicao = fotografarLista(copia.checkpoint.posicao, 3);
  campo('sinal', ler(bruto, 'sinal'));
  campo('duracaoMs', ler(bruto, 'duracaoMs'));
  campo('entregaAtivaMs', ler(bruto, 'entregaAtivaMs'));
  campo('distanciaPercorridaM', ler(bruto, 'distanciaPercorridaM'));
  campo('salvoEm', ler(bruto, 'salvoEm'));
  return copia;
}
const finito = (v) => typeof v === 'number' && Number.isFinite(v);
const inteiroNaoNegativo = (v, teto = 100000) =>
  Number.isInteger(v) && v >= 0 && v <= teto;
// Tetos de sanidade semantica (C5): sessao ativa de 24 h, 200 km no
// slice e 1000 eventos por tipo ja sao absurdos p/ esta missao; acima
// disso e corrupcao/adulteracao, nao progresso — rejeita o save inteiro
// (descarte declarado no menu), nunca clamp silencioso (clamp de
// entregaAtivaMs fabricaria bonus de prazo; de duracao, recorde).
export const TETO_DURACAO_SAVE_MS = 24 * 60 * 60 * 1000;
export const TETO_DISTANCIA_SAVE_M = 200000;
export const TETO_EVENTOS_SAVE = 1000;
// Maximo de pontos que o recalculo produz NESTE progresso:
// soma das etapas concluidas (penalidades so reduzem) e, so com
// o retorno concluido (etapa extra pendente), bonus de conclusao
// + variaveis no teto. O teto do modo inteiro anunciava 1035 pts
// salvos na etapa Juncao (recalculo maximo: 10) e na extra
// (maximo 935: o extra ainda nao concluiu) e 310 no retorno
// curto (maximo 110: retorno/bonus ainda nao pagaram). Espelho
// de PONTOS_ETAPA/BONUS_* de objetivoTutorial.js, nomeado aqui
// porque o objetivo importa este modulo (ciclo se importasse de
// volta); se a escala de pontos mudar la, este teto muda junto.
const PONTOS_ETAPA_SAVE = Object.freeze({ olhar: 10, juncao: 50,
  sinal: 50, lacerda: 100, mercado: 200, retorno: 150 });
const BONUS_RETORNO_SAVE = 100 + 75 + 50 + 50 + 100;
const tetoPontosProgressoSave = (concluidas) =>
  concluidas.reduce((soma, id) => soma + (PONTOS_ETAPA_SAVE[id] ?? 0), 0)
  + (concluidas.includes('retorno') ? BONUS_RETORNO_SAVE : 0);
const duracaoValida = (v) => finito(v) && v >= 0 && v <= TETO_DURACAO_SAVE_MS;
// Ja em [-pi, pi] volta exato (round-trip sem erro de float).
// Rumo absurdo (teto SSOT do HUD) vira null: sin/cos de 1e308
// fabricava uma direcao de ruido p/ o restore.
const rumoNormalizado = (v) => !rumoValido(v) ? null
  : (v >= -Math.PI && v <= Math.PI) ? v : Math.atan2(Math.sin(v), Math.cos(v));
// Prefixo exato da sequencia, buraco incluido: concluidas.every(...)
// pula indice vazio (array esparso), entao new Array(6) passava como
// as 6 etapas concluidas e o resumo anunciava a missao principal
// completa sem concluir nada. Laco por indice le o buraco como
// undefined, que nao e etapa nenhuma. Regua unica migracao/validacao/
// resumo.
function prefixoEtapasValido(concluidas, sequencia) {
  for (let i = 0; i < concluidas.length; i++) {
    if (sequencia[i] !== concluidas[i]) return false;
  }
  return true;
}
// Sequencias que extrairEtapas (objetivoTutorial) realmente monta:
// completa (com/sem Juncao no dado) e tutorial curto sem rota/marcos
// distantes (retorno logo apos o sinal), inclusive sem Juncao ou sem
// Sinal. A regua antiga so aceitava a completa: no tutorial curto o
// autosave durante o retorno derivava etapa 'lacerda' e o checkpoint
// 'retorno' era "futura" — montarSaveMissao devolvia null e o
// Continuar perdia o progresso na ultima etapa. Lista fechada, sem
// subsequencia livre: pulo inventado ([olhar, retorno]) segue fora.
const SEQUENCIAS_MISSAO = [
  [...ETAPAS_SAVE, ETAPA_EXTRA_SAVE],
  ['olhar', 'sinal', 'lacerda', 'mercado', 'retorno', ETAPA_EXTRA_SAVE],
  ['olhar', 'juncao', 'sinal', 'retorno'],
  ['olhar', 'sinal', 'retorno'],
  ['olhar', 'juncao', 'retorno'],
];
const etapaSeguinteValida = (concluidas, etapaId) =>
  SEQUENCIAS_MISSAO.some((sequencia) =>
    concluidas.length < sequencia.length
    && prefixoEtapasValido(concluidas, sequencia)
    && sequencia[concluidas.length] === etapaId);
// Proximas etapas que as sequencias reais admitem p/ este prefixo
// (completas = so as com descida). Derivar pela posicao na
// sequencia completa com Juncao (sequencia[len]) pressupunha a
// Juncao presente: sem ela, [olhar, sinal, lacerda] derivava
// 'lacerda' de novo e [olhar, sinal] derivava 'sinal' — etapa ja
// concluida, fora das candidatas — e o save/autosave inteiro
// voltava null quando o checkpoint nao desambiguava (ausente ou
// ainda na etapa concluida), embora a proxima fosse inequivoca
// (mercado) ou a preferencia canonica pela completa decidisse
// (lacerda x retorno curto, mesma regua do prefixo com Juncao).
const proximasEtapasValidas = (concluidas, completas = false) =>
  [...new Set(SEQUENCIAS_MISSAO
    .filter((sequencia) => (!completas || sequencia.includes('lacerda'))
      && concluidas.length < sequencia.length
      && prefixoEtapasValido(concluidas, sequencia))
    .map((sequencia) => sequencia[concluidas.length]))];
function posicaoValida(p) {
  if (!ehLista(p) || ler(p, 'length') !== 3) return null;
  const [x, y, z] = [ler(p, 0), ler(p, 1), ler(p, 2)];
  // Idem: p.every(finito) pula buraco e posicao esparsa virava
  // [undefined, undefined, undefined] "valida" p/ o restore.
  if (!finito(x) || !finito(y) || !finito(z)) return null;
  if (Math.abs(x) > 5000 || Math.abs(z) > 5000 || y < -50 || y > 500) return null;
  return [x, y, z];
}
// Regua unica da posicao que o save aceita (SSOT): quem monta
// checkpoint (objetivoTutorial) confere aqui antes, senao um
// checkpoint fora da regua rejeita o save inteiro no autosave.
export const posicaoValidaSave = posicaoValida;
// Pose do veiculo/barco na mesma regua p/ validar e resumir: posicao
// valida, rumo valido e junto do jogador (a bordo/dirigindo ele mora
// junto do veiculo/barco; pose a km e corrupcao, nao retomada).
function poseContextoValida(posicao, outra, headingRad) {
  const pose = posicaoValida(outra);
  if (!pose || !rumoValido(headingRad)) return null;
  return Math.hypot(posicao[0] - pose[0], posicao[1] - pose[1],
    posicao[2] - pose[2]) <= 15 ? pose : null;
}
function validarEventos(bruto) {
  if (bruto === undefined || bruto === null) return { batidas: 0, quedas: 0, vermelhos: 0 };
  if (typeof bruto !== 'object' || ehLista(bruto)) return null;
  const eventos = {};
  for (const chave of ['batidas', 'quedas', 'vermelhos']) {
    const v = ler(bruto, chave) ?? 0;
    if (!inteiroNaoNegativo(v, TETO_EVENTOS_SAVE)) return null;
    eventos[chave] = v;
  }
  return eventos;
}
export function migrarSaveV1(brutoOriginal) {
  const bruto = fotografarSave(brutoOriginal);
  if (!bruto || typeof bruto !== 'object' || ehLista(bruto) || bruto.versao !== 1) return null;
  const v1 = ['olhar', 'juncao', 'sinal', 'retorno'];
  const concluidas = ehLista(bruto.concluidas) ? bruto.concluidas : null;
  if (!concluidas || concluidas.length >= v1.length
    || !prefixoEtapasValido(concluidas, v1)) return null;
  // Checkpoint da etapa atual acompanha a migracao: no v1 ele era
  // rotulado 'retorno' (a etapa vigente apos o sinal); espalhado
  // cru, a validacao v2 o via como etapa futura e rejeitava o save
  // migrado inteiro, perdendo o Continuar de quem estava no retorno
  // curto. A posicao e a mesma (onde o sinal concluiu); so o rotulo
  // segue a etapa migrada. Checkpoint de etapa futura de verdade
  // (retorno antes de concluir o sinal) segue rejeitado.
  const checkpointBruto = bruto.checkpoint;
  const checkpoint = concluidas.length === 3
    && checkpointBruto && typeof checkpointBruto === 'object'
    && !ehLista(checkpointBruto)
    && checkpointBruto.etapaId === 'retorno'
    ? { ...checkpointBruto, etapaId: ETAPAS_SAVE[concluidas.length] }
    : checkpointBruto;
  return { ...bruto, versao: SAVE_MISSAO_VERSAO, concluidas: [...concluidas],
    ...(checkpoint !== undefined ? { checkpoint } : {}),
    etapaId: ETAPAS_SAVE[concluidas.length], waypointIndice: 0,
    eventos: { batidas: 0, quedas: 0, vermelhos: 0 },
    distanciaPercorridaM: 0, entregaAtivaMs: null,
    // V1 nao gravava a avaliacao: sinal ja concluido migra como
    // nao-avaliado declarado (sem bonus), nao como ausencia que o
    // v2 nao produz.
    sinal: concluidas.includes('sinal') ? 'nao-avaliado' : null };
}
export function validarSaveMissao(brutoOriginal) {
  const bruto = fotografarSave(brutoOriginal);
  if (!bruto || typeof bruto !== 'object' || ehLista(bruto)) return null;
  if (bruto.versao === 1) {
    const migrado = migrarSaveV1(bruto);
    return migrado ? validarSaveMissao(migrado) : null;
  }
  if (bruto.versao !== SAVE_MISSAO_VERSAO) return null;
  const sequencia = [...ETAPAS_SAVE, ETAPA_EXTRA_SAVE];
  if (!ehLista(bruto.concluidas)) return null;
  const concluidas = bruto.concluidas;
  if (concluidas.length >= sequencia.length) return null;
  // Etapa atual explicita manda; sem ela, o checkpoint da etapa
  // atual desambigua curta x completa (o autosave nao passa etapaId:
  // concluidas [olhar, juncao, sinal] + checkpoint retorno e o
  // tutorial curto, nao a descida). Checkpoint ausente ou ainda na
  // etapa concluida (y fora da regua ao concluir o sinal) nao
  // desambigua: ai a coerencia sinal/eventos desambigua — vermelho
  // sem o evento so e legitimo na curta (na descida o produtor
  // grava o evento junto), entao derivar 'lacerda' rejeitava o
  // autosave curto inteiro. Sem evidencia, vale a derivacao
  // canonica de sempre; etapa explicita segue mandando (lacerda
  // explicita com vermelho sem evento continua rejeitada abaixo).
  const vermelhosBrutos = bruto.eventos == null ? 0
    : typeof bruto.eventos === 'object' && !ehLista(bruto.eventos)
      ? (bruto.eventos.vermelhos ?? 0) : null;
  const candidatas = proximasEtapasValidas(concluidas);
  const canonica = sequencia[concluidas.length];
  // Sem evidencia, vale a derivacao canonica de sempre (preferencia
  // pela completa); canonica fora das candidatas (prefixo sem
  // Juncao) cai na proxima da completa, nao numa etapa concluida.
  const derivada = candidatas.includes(canonica) ? canonica
    : proximasEtapasValidas(concluidas, true)[0]
      ?? candidatas[0] ?? canonica;
  const etapaId = bruto.etapaId
    ?? (etapaSeguinteValida(concluidas, bruto.checkpoint?.etapaId)
      ? bruto.checkpoint.etapaId
      : bruto.sinal === 'vermelho' && vermelhosBrutos === 0
        && etapaSeguinteValida(concluidas, 'retorno')
        ? 'retorno' : derivada);
  if (!etapaSeguinteValida(concluidas, etapaId)) return null;
  const posicao = posicaoValida(bruto.posicao);
  if (!posicao) return null;
  const contexto = bruto.contexto ?? 'ape';
  if (!['ape', 'veiculo', 'agua', 'barco'].includes(contexto)) return null;
  // Contexto veiculo/barco exige posicao E rumo valido (teto SSOT do
  // HUD): rumo ausente/absurdo virava null e o restore nascia com
  // rumo inventado (0) em silencio — finito nao basta (1e308 passa).
  let veiculoPosicao = null;
  if (contexto === 'veiculo') {
    veiculoPosicao = poseContextoValida(posicao, bruto.veiculoPosicao,
      bruto.veiculoHeadingRad);
    if (!veiculoPosicao) return null;
  }
  let barcoPosicao = null;
  if (contexto === 'barco') {
    barcoPosicao = poseContextoValida(posicao, bruto.barcoPosicao,
      bruto.barcoHeadingRad);
    if (!barcoPosicao) return null;
  }
  const waypointIndice = bruto.waypointIndice ?? 0;
  if (!inteiroNaoNegativo(waypointIndice) || waypointIndice > 10000) return null;
  const eventos = validarEventos(bruto.eventos);
  if (!eventos) return null;
  const checkpoint = bruto.checkpoint ?? null;
  if (checkpoint !== null && (typeof checkpoint !== 'object'
    || ehLista(checkpoint) || !posicaoValida(checkpoint.posicao)
    // etapaId do checkpoint, quando presente, e a etapa atual ou uma
    // ja concluida NESTA sequencia; era descartado na validacao e o
    // restore rotulava o checkpoint com a etapa atual, nao a dele.
    // Comparar so com a sequencia completa deixava o tutorial curto
    // (retorno apos o sinal) aceitar checkpoint de lacerda/mercado e
    // a completa sem Juncao aceitar checkpoint da etapa omitida:
    // R/reset teleportaria p/ uma etapa que a sessao nem tem.
    || (checkpoint.etapaId !== undefined && checkpoint.etapaId !== null
      && checkpoint.etapaId !== etapaId
      && !concluidas.includes(checkpoint.etapaId)))) return null;
  const sinal = bruto.sinal ?? null;
  if (sinal !== null && !['verde', 'vermelho', 'nao-avaliado'].includes(sinal)) return null;
  // Presente acima do teto (ou negativo/nao-finito) rejeita o save;
  // ausente vira o padrao. Campo 'pontos' de save antigo e ignorado:
  // nao entra no schema nem no objeto retornado.
  if (bruto.duracaoMs !== undefined && !duracaoValida(bruto.duracaoMs)) return null;
  if (bruto.entregaAtivaMs !== undefined && bruto.entregaAtivaMs !== null
    && !duracaoValida(bruto.entregaAtivaMs)) return null;
  if (bruto.distanciaPercorridaM !== undefined
    && !(finito(bruto.distanciaPercorridaM) && bruto.distanciaPercorridaM >= 0
      && bruto.distanciaPercorridaM <= TETO_DISTANCIA_SAVE_M)) return null;
  // Coerencia semantica entre campos: avaliacao/entrega/checkpoint
  // de etapa ainda nao concluida fabricavam bonus no recalculo
  // (sinal 'verde' + entrega em 0 sem ter descido) ou teleportavam
  // o R para etapa futura. Save real do autosave sempre coerente;
  // migrado v1 declara sinal nao-avaliado e nunca concluiu mercado.
  const concluiu = (id) => concluidas.includes(id);
  if (sinal !== null && !concluiu('sinal')) return null;
  // O inverso tambem e incoerente: concluir sinal/mercado grava
  // avaliacao/instante da entrega no mesmo update (objetivoTutorial).
  // Ausencia com a etapa concluida e save quebrado/adulterado — o
  // restore declarava entrega "no prazo" sem instante nenhum e o
  // autosave seguinte perpetuava o buraco.
  if (concluiu('sinal') && sinal === null) return null;
  // Vermelho so acontece uma vez (na conclusao da etapa sinal) e
  // exige a avaliacao vermelha: verde+vermelho pagava bonus E
  // penalidade. O inverso (vermelho sem evento) so e legitimo no
  // tutorial curto, onde nao ha penalidade: ja na descida (etapa
  // lacerda/mercado/extra ou etapa concluida alem do sinal) o
  // produtor grava o evento no mesmo update da avaliacao, e sem
  // ele o restore escapava da penalidade de -20. Idem eventos de
  // batida/queda: so acumulam na missao completa, entao retorno
  // sem mercado (curta definitiva) com evento penalizava no
  // recalculo uma missao sem conflito. Etapa inicial ambigua
  // (olhar/juncao/sinal) segue aceitando: pode ser a completa.
  if (eventos.vermelhos > 1) return null;
  if (eventos.vermelhos === 1 && sinal !== 'vermelho') return null;
  const completaDefinitiva = ['lacerda', 'mercado', ETAPA_EXTRA_SAVE]
    .includes(etapaId) || concluiu('lacerda') || concluiu('mercado');
  if (completaDefinitiva && sinal === 'vermelho'
    && eventos.vermelhos !== 1) return null;
  if (etapaId === 'retorno' && !concluiu('mercado')
    && (eventos.batidas > 0 || eventos.quedas > 0
      || eventos.vermelhos > 0)) return null;
  const duracaoMs = duracaoValida(bruto.duracaoMs)
    ? Math.round(bruto.duracaoMs) : 0;
  const entregaAtivaMs = duracaoValida(bruto.entregaAtivaMs)
    ? Math.round(bruto.entregaAtivaMs) : null;
  if (entregaAtivaMs !== null
    && (!concluiu('mercado') || entregaAtivaMs > duracaoMs)) return null;
  if (concluiu('mercado') && entregaAtivaMs === null) return null;
  // Waypoint so existe nas etapas com rota; nas outras o indice
  // gravado nao corresponde a posicao nenhuma do guia. O retorno
  // do tutorial curto (sem mercado) nao tem rota: waypoint > 0
  // nele e save que o produtor nunca grava (waypoints vazios,
  // indice sempre 0) — so o retorno da completa, apos a entrega,
  // segue trecho de rota.
  if (waypointIndice > 0
    && !(['lacerda', 'mercado'].includes(etapaId)
      || (etapaId === 'retorno' && concluiu('mercado')))) return null;
  return {
    versao: SAVE_MISSAO_VERSAO, etapaId, concluidas: [...concluidas],
    posicao, headingRad: rumoNormalizado(bruto.headingRad),
    contexto, veiculoPosicao,
    veiculoHeadingRad: contexto === 'veiculo'
      ? rumoNormalizado(bruto.veiculoHeadingRad) : null,
    barcoPosicao,
    barcoHeadingRad: contexto === 'barco'
      ? rumoNormalizado(bruto.barcoHeadingRad) : null,
    duracaoMs,
    waypointIndice, eventos,
    distanciaPercorridaM: finito(bruto.distanciaPercorridaM)
      ? Math.round(bruto.distanciaPercorridaM * 10) / 10 : 0,
    entregaAtivaMs,
    sinal, checkpoint: checkpoint
      ? { etapaId: checkpoint.etapaId ?? null,
          posicao: posicaoValida(checkpoint.posicao) } : null,
    // Instante absurdo (negativo/ano 9999) nao e data de save: vira
    // null declarado em vez de ordenar/exibir como se fosse real.
    salvoEm: finito(bruto.salvoEm) && bruto.salvoEm > 0
      && bruto.salvoEm <= 4102444800000 ? bruto.salvoEm : null,
  };
}
export function montarSaveMissao(entradaBruta = {}) {
  // Entrada null lancava TypeError na desestruturacao em vez do
  // null declarado de save invalido (mesma regua das opcoes do
  // boot/menu): nao-objeto vale entrada vazia, que a validacao
  // reprova sem posicao.
  const entrada = entradaBruta && typeof entradaBruta === 'object'
    && !ehLista(entradaBruta) ? entradaBruta : {};
  // Padrao so p/ ausente/ilegivel (undefined), como na
  // desestruturacao antiga: null explicito segue p/ a validacao
  // reprovar/declarar, nao vira padrao em silencio.
  const campoPadrao = (nome, padrao) => {
    const v = ler(entrada, nome);
    return v === undefined ? padrao : v;
  };
  const etapaId = campoPadrao('etapaId', null);
  const concluidas = campoPadrao('concluidas', []);
  const posicao = campoPadrao('posicao', null);
  const headingRad = campoPadrao('headingRad', null);
  const duracaoMs = campoPadrao('duracaoMs', 0);
  const agoraMs = campoPadrao('agoraMs', Date.now());
  const contexto = campoPadrao('contexto', 'ape');
  const veiculoPosicao = campoPadrao('veiculoPosicao', null);
  const veiculoHeadingRad = campoPadrao('veiculoHeadingRad', null);
  const barcoPosicao = campoPadrao('barcoPosicao', null);
  const barcoHeadingRad = campoPadrao('barcoHeadingRad', null);
  const waypointIndice = campoPadrao('waypointIndice', 0);
  const eventos = campoPadrao('eventos', null);
  const distanciaPercorridaM = campoPadrao('distanciaPercorridaM', 0);
  const entregaAtivaMs = campoPadrao('entregaAtivaMs', null);
  const sinal = campoPadrao('sinal', null);
  const checkpoint = campoPadrao('checkpoint', null);
  return validarSaveMissao({ versao: SAVE_MISSAO_VERSAO, etapaId, concluidas,
    posicao, headingRad, duracaoMs, salvoEm: agoraMs, contexto, veiculoPosicao,
    veiculoHeadingRad, barcoPosicao, barcoHeadingRad, waypointIndice, eventos, distanciaPercorridaM,
    entregaAtivaMs, sinal, checkpoint });
}
// Distingue ausente de presente-mas-invalido (C5): o menu declara o
// descarte e limpa a chave; null silencioso escondia a perda. Storage
// ilegivel (getItem lanca) nao e descarte nem ausencia: nao da p/
// saber se havia save, e o motivo nomeado impede quem rele o disco
// (Continuar de outra aba) de tratar o ilegivel como chave limpa.
export function lerSaveMissaoDetalhado(storage) {
  let bruto = null;
  try { bruto = storage?.getItem?.(SAVE_MISSAO_KEY) ?? null; }
  catch { return { save: null, descartado: false, motivo: 'storage-ilegivel' }; }
  if (bruto === null) return { save: null, descartado: false, motivo: null };
  let parsed;
  try { parsed = parseJsonStorage(bruto); } // duplicada/overflow/gigante: descarte declarado, ultima nao vence
  catch { return { save: null, descartado: true, motivo: 'json-invalido' }; }
  const save = validarSaveMissao(parsed);
  return save
    ? { save, descartado: false, motivo: null }
    : { save: null, descartado: true, motivo: 'schema-invalido' };
}
// Resolve onde Continuar nasce (C5): posicao salva so vale com suporte
// real no dado carregado; XZ valido com y divergente nasce no chao
// amostrado; sem suporte cai p/ o spawn mantendo etapa/pontos. Puro:
// quem chama injeta suportado/alturaChao do mundo carregado. Tolerancia
// de 3 m: pulo (~0,9 m) e autosave em queda curta continuam validos.
export function resolverPosicaoRestore(posicao, opcoesBrutas = {}) {
  // Opcoes null lancavam TypeError na desestruturacao; nao-objeto
  // vale sem suporte/spawn, e o erro declarado abaixo nomeia a
  // falta em vez de vazar o TypeError cru.
  const opcoes = opcoesBrutas && typeof opcoesBrutas === 'object'
    && !ehLista(opcoesBrutas) ? opcoesBrutas : {};
  const suportado = ler(opcoes, 'suportado');
  const alturaChao = ler(opcoes, 'alturaChao');
  const spawn = ler(opcoes, 'spawn');
  const spawnValido = posicaoValida(spawn);
  const valida = posicaoValida(posicao);
  if (!valida) {
    if (!spawnValido) throw new Error('resolverPosicaoRestore: posicao e spawn invalidos');
    return { posicao: [...spawnValido], origem: 'spawn-fallback', motivo: 'posicao-invalida' };
  }
  const [x, y, z] = valida;
  let temSuporte = false;
  // So booleano de verdade prova suporte (mesma regua isWaterAt/
  // hullClear do restore aquatico): 'false'/1/objeto truthy do
  // checker injetado declarava chao onde nao ha e o Continuar
  // nascia na posicao salva sem suporte, em vez do spawn declarado.
  try { temSuporte = suportado?.(x, z) === true; } catch { temSuporte = false; }
  if (!temSuporte) {
    if (!spawnValido) throw new Error('resolverPosicaoRestore: sem suporte e spawn invalido');
    return { posicao: [...spawnValido], origem: 'spawn-fallback', motivo: 'sem-suporte-no-dado-carregado' };
  }
  let chao = null;
  try { chao = alturaChao?.(x, z); } catch { chao = null; }
  // Chao amostrado fora da regua de posicao (dado malformado finito,
  // ex.: 10000/-1000) nao e suporte: corrigir p/ ele teleportava o
  // restore p/ fora do mundo. Sem chao utilizavel, vale o y salvo
  // suportado, como altura ausente/quebrada.
  if (posicaoValida([x, chao, z]) && Math.abs(y - chao) > 3)
    return { posicao: [x, chao, z], origem: 'save-y-corrigido', motivo: 'y-divergente-do-chao' };
  return { posicao: [x, y, z], origem: 'save', motivo: null };
}
export function gravarSaveMissao(storage, save) {
  const valido = validarSaveMissao(save);
  if (!valido) return false;
  // Escrita conferida por releitura (SSOT dialogoFoco): so funcao
  // de verdade grava, acesso que lanca vale false declarado e
  // setItem que engole sem lancar nao declara autosave gravado
  // com o save fora do disco.
  return gravarStorageConferido(storage, SAVE_MISSAO_KEY, JSON.stringify(valido));
}
export function limparSaveMissao(storage) {
  // Idem apagar: removeItem que engole nao declara Recomecar
  // limpo com o save velho ainda no disco p/ o Continuar retomar.
  return apagarStorageConferido(storage, SAVE_MISSAO_KEY);
}
// Pontos vem RECALCULADOS de quem conhece as etapas (objetivoTutorial);
// sem recalculo (menu ainda carregando o mundo) o cartao mostra a etapa
// sem prometer numero. Nunca le pontos do disco: o campo nao existe.
export function resumoSaveMissao(saveOriginal, pontosRecalculados = null) {
  const save = fotografarSave(saveOriginal);
  // Save malformado direto (sem concluidas/etapa conhecida) nao
  // lanca nem vira cartao: quem chama com save validado nao muda.
  // Chave propria: 'constructor'/'__proto__' passavam no `in` pelo
  // prototipo e o cartao imprimia a funcao/objeto herdado. Etapa
  // nao-texto (null-proto) lancava no hasOwn ao converter p/ chave.
  if (!save || typeof save !== 'object' || ehLista(save)
    || !ehLista(save.concluidas) || typeof save.etapaId !== 'string'
    || !Object.hasOwn(ROTULO_ETAPA_SAVE, save.etapaId)) return null;
  // Coerencia etapa x concluidas (mesma regua de validarSaveMissao):
  // concluidas e prefixo de uma sequencia real da missao (completa ou
  // tutorial curto) e a etapa e a seguinte dela. Sem isso,
  // {etapaId:'extra-palacio', concluidas:[]} anunciava "missao
  // principal concluida" sem concluir nada, e etapa inicial com 6
  // concluidas inventadas virava "etapa 6/6".
  if (!etapaSeguinteValida(save.concluidas, save.etapaId)) return null;
  const contexto = save.contexto ?? 'ape';
  if (!['ape', 'veiculo', 'agua', 'barco'].includes(contexto)) return null;
  // Contexto fora de 'ape' promete retomada no carro/barco/agua:
  // sem posicao valida (e pose junto, veiculo/barco) na mesma regua
  // de validarSaveMissao, o cartao anunciava "Continuar retoma no
  // barco" de um save que a validacao rejeita inteiro. Resumo so de
  // etapa a pe, sem posicao, segue valendo como antes.
  if (contexto !== 'ape') {
    const posicao = posicaoValida(save.posicao);
    if (!posicao) return null;
    if (contexto === 'veiculo' && !poseContextoValida(posicao,
      save.veiculoPosicao, save.veiculoHeadingRad)) return null;
    if (contexto === 'barco' && !poseContextoValida(posicao,
      save.barcoPosicao, save.barcoHeadingRad)) return null;
  }
  const extra = save.etapaId === ETAPA_EXTRA_SAVE;
  // Total sai da sequencia real compativel (mesma lista da
  // validacao), nao fixo em 6: retorno do tutorial curto e etapa
  // 4/4 no painel, mas o cartao prometia 4/6; completa sem Juncao
  // idem (3/5, nao 3/6). Prefixo ambiguo (olhar+juncao serve a
  // completa e a curta, o save nao grava o modo) nao promete total.
  const totais = new Set(SEQUENCIAS_MISSAO
    .filter((sequencia) => save.concluidas.length < sequencia.length
      && prefixoEtapasValido(save.concluidas, sequencia)
      && sequencia[save.concluidas.length] === save.etapaId)
    .map((sequencia) => sequencia.length
      - (sequencia.at(-1) === ETAPA_EXTRA_SAVE ? 1 : 0)));
  const total = totais.size === 1 ? [...totais][0] : null;
  const indice = Math.min(save.concluidas.length + 1, total ?? ETAPAS_SAVE.length);
  const rotulo = ROTULO_ETAPA_SAVE[save.etapaId];
  // Teto do progresso, nao do modo: pontos absurdos nao viram
  // "1000000000000 pts salvos" no cartao do menu, e fracionario
  // idem (o recalculo soma etapas/bonus/penalidades inteiros,
  // entao 10.5 nao e numero que ele produza). So o maximo do modo
  // (1035 completa/310 curta) anunciava 1035 pts na Juncao e na
  // extra pendente e 310 no retorno curto — acima do que o
  // recalculo deste save produz (tetoPontosProgressoSave).
  const tetoPontos = tetoPontosProgressoSave(save.concluidas);
  const pontos = Number.isInteger(pontosRecalculados)
    && pontosRecalculados >= 0
    && pontosRecalculados <= tetoPontos
    ? pontosRecalculados : null;
  const ptsTxt = pontos !== null ? ` · ${pontos} pts salvos neste navegador` : '';
  return { etapaId: save.etapaId, rotuloEtapa: rotulo, indice,
    total, extra, pontos,
    contexto,
    texto: extra
      ? `Missão principal concluída; extra opcional em andamento (${rotulo})${ptsTxt}.`
      : `Missão em andamento: etapa ${indice}${total ? `/${total}` : ''} (${rotulo})${ptsTxt}`
        + `${contexto === 'veiculo' ? ' (salvo dirigindo — Continuar retoma no carro)'
          : contexto === 'barco' ? ' (salvo a bordo — Continuar retoma no barco)'
          : contexto === 'agua' ? ' (salvo nadando — Continuar retoma na água)' : ''}.` };
}
