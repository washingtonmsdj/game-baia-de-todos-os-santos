// Consumo runtime de boas/signal-nodes-v1 (public/data/signal-nodes.json).
// Engine-neutro: valida o dado contra o slice vigente e prepara o gate de
// entrada pedonal. Dado ausente/invalido/velho NAO trava o NPC nem aprova
// nada: cai para as fases do slice com motivo declarado no snapshot.
// Dado valido com ped_phase_ok=false TRAVA a entrada na travessia
// (fail-closed): a fase ped nao comporta a travessia a 1,2 m/s + folga,
// entao o NPC espera no no de espera ate o slice regenerar a fase.
import {mensagemDeErro} from '../erroCore.mjs';
import {parseJsonEstrito} from '../runtime/jsonEstrito.mjs';
import {posicaoValida} from './npcGrafo.js';
const finito = (v) => typeof v === 'number' && Number.isFinite(v);
// Regua SSOT do grafo NPC (finito por indice + teto de coordenada
// 50 km): posicao finita absurda (1e308) dos focos veiculares — que
// ninguem conferia — e de nos extras aprovava com o slice real e o
// gate abria sobre geometria fora do mapa.
const pos3 = posicaoValida;
const perto = (a, b, tol = 0.02) => pos3(a) && pos3(b) && a.every((v, i) => Math.abs(v - b[i]) <= tol);

// Fotografia protegida do dado/config, campo a campo e uma unica vez
// (mesma regua de npcGrafo/fontes pedonais): a fronteira lia cru —
// getter hostil/revogado em schema/timing/nodes lancava o erro cru em
// vez de cair no fallback declarado, e getter mutante em
// timing.ped_phase_ok validava false (gate fechado consistente) e a
// releitura no preparar publicava true, abrindo a travessia fechada
// com o resumo declarando false. O fotografado e o validado/publicado;
// campo ilegivel (getter/proxy/Symbol/BigInt/funcao, fora do contrato
// JSON) reprova nomeado sem apagar o vizinho sao da fotografia.
const ILEGIVEL_SIGNAL = Symbol('ilegivel-signal');
const lerCampoSignal = (obj, campo) => {
  try { return obj?.[campo]; } catch { return ILEGIVEL_SIGNAL; }
};
const FOTO_SIGNAL_MAX_ITENS = 100000;
const FOTO_SIGNAL_MAX_PROFUNDIDADE = 32;
// Tetos que faltavam na fotografia: itens/profundidade por recipiente
// nao limitavam texto nem o total de nos. Aviso/id/schema de 1 MB
// aprovava e inchava resumo/erro serializado (snapshot do gate), e
// arvore ramificada distinta explodia exponencial apesar do teto de
// profundidade. Texto acima do teto vale ilegivel (nunca truncado:
// identidade truncada fingiria outro no/foco) e reprova nomeado,
// caindo no fallback declarado. Reais vigentes: maior texto 305
// caracteres e config do slice com ~82 mil nos — folga p/ cidade
// maior em qualquer tier (GTX 750 e piso, nao teto).
const FOTO_SIGNAL_MAX_TEXTO = 4096;
const FOTO_SIGNAL_MAX_NOS = 1000000;
function fotografarSignal(bruto) {
  let ilegivel = false;
  let nos = 0;
  const vistos = new Map();
  const foto = (valor, profundidade) => {
    if (++nos > FOTO_SIGNAL_MAX_NOS) { ilegivel = true; return undefined; }
    if (typeof valor === 'string' && valor.length > FOTO_SIGNAL_MAX_TEXTO) {
      ilegivel = true; return undefined;
    }
    if (valor === null || valor === undefined ||
        typeof valor === 'string' || typeof valor === 'number' ||
        typeof valor === 'boolean') return valor;
    if (typeof valor !== 'object' || profundidade > FOTO_SIGNAL_MAX_PROFUNDIDADE) {
      ilegivel = true; return undefined;
    }
    if (vistos.has(valor)) return vistos.get(valor);
    let ehLista = false;
    try { ehLista = Array.isArray(valor); } catch { ilegivel = true; return undefined; }
    if (ehLista) {
      const tamanho = lerCampoSignal(valor, 'length');
      if (!Number.isSafeInteger(tamanho) || tamanho < 0 ||
          tamanho > FOTO_SIGNAL_MAX_ITENS) { ilegivel = true; return undefined; }
      const copia = [];
      vistos.set(valor, copia);
      for (let i = 0; i < tamanho; i++) {
        const item = lerCampoSignal(valor, i);
        if (item === ILEGIVEL_SIGNAL) { ilegivel = true; copia.push(undefined); }
        else copia.push(foto(item, profundidade + 1));
      }
      return copia;
    }
    let chaves;
    try { chaves = Object.keys(valor); } catch { ilegivel = true; return undefined; }
    if (chaves.length > FOTO_SIGNAL_MAX_ITENS) { ilegivel = true; return undefined; }
    const copia = {};
    vistos.set(valor, copia);
    for (const chave of chaves) {
      if (chave.length > FOTO_SIGNAL_MAX_TEXTO) { ilegivel = true; continue; }
      const item = lerCampoSignal(valor, chave);
      if (item === ILEGIVEL_SIGNAL) { ilegivel = true; continue; }
      // defineProperty: '__proto__' do dado vira campo proprio, nao
      // troca o prototipo da fotografia.
      Object.defineProperty(copia, chave, { value: foto(item, profundidade + 1),
        enumerable: true, writable: true, configurable: true });
    }
    return copia;
  };
  return { valor: foto(bruto, 0), ilegivel };
}

export function validarSignalNodes(docBruto, configBruto = null, configSha256 = null) {
  const docFoto = fotografarSignal(docBruto);
  const configFoto = fotografarSignal(configBruto);
  return validarSignalNodesFoto(docFoto.valor, configFoto.valor, configSha256,
    docFoto.ilegivel, configFoto.ilegivel);
}

function validarSignalNodesFoto(doc, config = null, configSha256 = null,
    docIlegivel = false, configIlegivel = false) {
  const erros = [], avisos = [];
  if (docIlegivel) erros.push('signal-nodes ilegivel (campo nao legivel no dado)');
  if (configIlegivel) erros.push('config do slice ilegivel (campo nao legivel)');
  if (!doc || doc.schema !== 'boas/signal-nodes-v1') {
    return { ok: false, erros: [`schema inesperado: ${doc?.schema ?? 'ausente'}`], avisos };
  }
  // Posicoes dos nos/focos so tem sentido no espaco declarado do
  // contrato (dado real: X,Z,-Y, mesma regua de validarGrafoNPC/
  // validarRedeCalcada/validarRede). Espaco trocado/ausente aprovava
  // com os numeros batendo no slice e o gate ped abria interpretando
  // geometria espelhada sem nomear o dado.
  if (doc.coordinate_space !== 'X,Z,-Y')
    erros.push('coordinate_space deve ser X,Z,-Y');
  // Falha declarada pelo gerador nao e ignorada: com erros ele grava
  // status 'blocked', erros[] e validation{ok:false} (signal_nodes.py),
  // mas o runtime so recalculava o resto e abria o gate ped sobre dado
  // que a propria fonte declarou quebrado. Ausente segue sem declaracao
  // (o recalculo abaixo decide); presente tem de ser limpo.
  if (doc.status === 'blocked') erros.push('status blocked declarado pelo gerador');
  const listaErrosDeclarados = (lista, rotulo) => {
    if (lista == null) return;
    if (!Array.isArray(lista)) { erros.push(`${rotulo} nao e lista`); return; }
    for (let i = 0; i < lista.length; i++)
      if (typeof lista[i] !== 'string' || !lista[i])
        { erros.push(`${rotulo} com entrada invalida`); return; }
    if (lista.length) erros.push(`${rotulo} declarados pelo gerador: ${lista[0]}`);
  };
  listaErrosDeclarados(doc.erros, 'erros');
  if (doc.validation != null) {
    if (typeof doc.validation !== 'object' || Array.isArray(doc.validation))
      erros.push('validation nao e objeto');
    else {
      if (doc.validation.ok !== true) erros.push('validation.ok nao declarado true pelo gerador');
      listaErrosDeclarados(doc.validation.erros, 'validation.erros');
    }
  }
  if (doc.approved !== false && doc.status !== 'approved') avisos.push('approved nao declarado false');
  if (!Array.isArray(doc.nodes)) erros.push('nodes nao e lista');
  if (!Array.isArray(doc.heads)) erros.push('heads nao e lista');
  const nodes = Array.isArray(doc.nodes) ? doc.nodes : [];
  const heads = Array.isArray(doc.heads) ? doc.heads : [];
  // Identidade e posicao de TODOS os nos/focos, nao so os pedonais:
  // id numerico/duplicado e foco veicular a 1e308 m passavam (so a
  // existencia do grupo era conferida) e o resumo contava o dado
  // como valido. stop_position declarada segue a mesma regua.
  const idValido = (id) => typeof id === 'string' && id.length > 0;
  const idsNos = new Set(), idsFocos = new Set();
  for (const n of nodes) {
    if (!idValido(n?.id) || idsNos.has(n.id)) erros.push(`node invalido/duplicado: ${n?.id}`);
    else idsNos.add(n.id);
    if (!pos3(n?.position)) erros.push(`node ${n?.id} sem posicao valida`);
  }
  for (const h of heads) {
    if (!idValido(h?.id) || idsFocos.has(h.id)) erros.push(`head invalido/duplicado: ${h?.id}`);
    else idsFocos.add(h.id);
    if (!pos3(h?.position)) erros.push(`head ${h?.id} sem posicao valida`);
    if (h?.stop_position != null && !pos3(h.stop_position))
      erros.push(`head ${h?.id} stop_position invalida`);
  }
  const crossingId = doc.crossing?.id ?? null;
  if (!crossingId) erros.push('crossing.id ausente');
  const espera = nodes.filter((n) => n?.kind === 'crossing' && n.crossing_id === crossingId);
  if (espera.length !== 2) erros.push(`nos de espera da travessia: ${espera.length} (esperado 2)`);
  if (new Set(espera.map((n) => n.id)).size !== espera.length) erros.push('nos de espera com id duplicado');
  for (const n of espera) {
    if (!pos3(n.position)) erros.push(`no ${n.id} sem posicao valida`);
    if (n.signal_group !== 'ped') erros.push(`no ${n.id} signal_group != ped`);
  }
  const pedHeads = heads.filter((h) => h?.group === 'ped');
  if (pedHeads.length !== 2) erros.push(`focos pedonais: ${pedHeads.length} (esperado 2)`);
  // Contar 2 focos nao basta: os dois podem servir o mesmo no de
  // espera (posicao no lado oposto confere para ambos) e o outro
  // sentido fica sem foco com o gate aberto pelo dado. Um foco por
  // no de espera, cobrindo os dois sentidos.
  const servidos = new Set(pedHeads.map((h) => h.waiting_node));
  if (espera.length === 2 && (servidos.size !== 2 || espera.some((n) => !servidos.has(n.id))))
    erros.push(`focos pedonais nao cobrem os dois nos de espera: ${[...servidos].join(',')}`);
  for (const h of pedHeads) {
    if (h.crossing_id !== crossingId) erros.push(`foco ${h.id} crossing_id ${h.crossing_id ?? 'ausente'} != travessia ${crossingId}`);
    if (!Array.isArray(h.lamps)) erros.push(`foco ${h.id} lamps nao e lista`);
    else {
      if (h.lamps.includes('amber')) erros.push(`foco ${h.id} com ambar pedonal`);
      // Sem red/green declarados o foco nao sinaliza nada; lamps
      // vazia ou so-green passava e o gate abria do mesmo jeito.
      for (const cor of ['red', 'green'])
        if (!h.lamps.includes(cor)) erros.push(`foco ${h.id} sem lampada ${cor}`);
    }
    const outro = espera.find((n) => n.id !== h.waiting_node);
    if (!outro) erros.push(`foco ${h.id} waiting_node desconhecido: ${h.waiting_node}`);
    else if (!perto(h.position, outro.position)) erros.push(`foco ${h.id} nao esta no lado oposto de ${h.waiting_node}`);
    for (const cor of ['red', 'green']) {
      const nome = h.lamp_mesh_names?.[cor] ?? '';
      if (!new RegExp(`^SLICE_LAMP_ped_${cor}_\\d+$`).test(nome)) erros.push(`foco ${h.id} mesh ${cor} fora do contrato: ${nome || 'ausente'}`);
    }
  }
  for (const grupo of ['main', 'side']) {
    if (!heads.some((h) => h?.group === grupo)) erros.push(`foco veicular ${grupo} ausente`);
  }
  // Timing recalculado, nao confiado: minimo = comprimento/velocidade + folga.
  const t = doc.timing ?? {};
  const comprimento = doc.crossing?.length_m;
  if (!finito(comprimento) || comprimento <= 0 || comprimento > 200) erros.push('crossing.length_m invalido');
  // Comprimento declarado nao e confiado: length_m mentiroso pequeno
  // (0,12 m numa travessia real de 10 m) recalculava minimo curto e o
  // gate ped abria com fase insuficiente para a travessia de verdade.
  // Os nos de espera ja sao conferidos contra os endpoints do slice;
  // o comprimento tem de bater com a distancia entre eles (folga
  // generosa p/ arredondamento/meio-fio, nao p/ outra travessia).
  if (finito(comprimento) && espera.length === 2 && espera.every((n) => pos3(n.position))) {
    const [a, b] = espera.map((n) => n.position);
    const geometrica = Math.hypot(a[0] - b[0], a[2] - b[2]);
    if (Math.abs(comprimento - geometrica) > Math.max(1, geometrica * 0.2))
      erros.push(`crossing.length_m ${comprimento} != distancia entre nos de espera ${geometrica.toFixed(2)}`);
  }
  if (!finito(t.ped_phase_s) || !finito(t.ped_speed_mps) || !finito(t.ped_clearance_s)) {
    erros.push('timing ped incompleto');
  } else if (t.ped_speed_mps <= 0 || t.ped_speed_mps > 3 || t.ped_clearance_s < 0 || t.ped_clearance_s > 60 ||
             t.ped_phase_s < 0 || t.ped_phase_s > 300 ||
             !finito(t.ped_minimum_s) || t.ped_minimum_s < 0 || t.ped_minimum_s > 300) {
    // Velocidade negativa/folga negativa recalculavam minimo negativo e
    // o gate ped abria com timing impossivel; speed 0 gerava Infinity
    // "consistente" e speed absurda (1e308) zerava o minimo do mesmo
    // jeito. Tetos generosos (projeto 1,2 m/s, fase 12 s): timing fora
    // do dominio reprova nomeado.
    erros.push(`timing ped fora do dominio: speed=${t.ped_speed_mps} clearance=${t.ped_clearance_s} phase=${t.ped_phase_s} minimum=${t.ped_minimum_s}`);
  } else if (finito(comprimento)) {
    const minimo = Math.round((comprimento / t.ped_speed_mps + t.ped_clearance_s) * 100) / 100;
    if (Math.abs((t.ped_minimum_s ?? -1) - minimo) > 0.011) erros.push(`ped_minimum_s ${t.ped_minimum_s} != recalculado ${minimo}`);
    if (t.ped_phase_ok !== (t.ped_phase_s >= minimo)) erros.push('ped_phase_ok inconsistente com o timing recalculado');
  }
  // Fases do dado tem de ser as fases do slice: divergiu, o dado e de outro ciclo.
  if (config) {
    if (doc.source_slice !== config.id) erros.push(`source_slice ${doc.source_slice} != slice ${config.id}`);
    const fasesDoc = (Array.isArray(doc.phases) ? doc.phases : []).map((p) => `${p?.group}:${p?.seconds}`).join('|');
    const fasesSlice = (Array.isArray(config.phases) ? config.phases : []).map((p) => `${p?.group}:${p?.seconds}`).join('|');
    if (fasesDoc !== fasesSlice) erros.push('fases do signal-nodes divergem das fases do slice');
    const pontos = config.crossing?.points ?? [];
    if (config.crossing?.id !== crossingId) erros.push(`crossing ${crossingId} != travessia do slice ${config.crossing?.id}`);
    // Ordem da lista nodes nao e contrato (ids/posicoes/focos ja
    // identificam cada sentido): espera invertida na lista reprovava
    // dado valido e o gate caia p/ fallback. Casa como conjunto, um
    // no por endpoint — os dois no mesmo endpoint segue reprovando.
    if (pontos.length === 2 && espera.length === 2 &&
        !((perto(espera[0].position, pontos[0]) && perto(espera[1].position, pontos[1])) ||
          (perto(espera[0].position, pontos[1]) && perto(espera[1].position, pontos[0])))) {
      erros.push('nos de espera fora dos endpoints da travessia do slice (dado velho?)');
    }
    const fasePed = (Array.isArray(config.phases) ? config.phases : []).find((p) => p?.group === 'ped');
    if (fasePed && finito(t.ped_phase_s) && fasePed.seconds !== t.ped_phase_s) erros.push('ped_phase_s diverge da fase ped do slice');
  }
  if (configSha256 != null && configSha256 !== '') {
    const sha = doc.provenance?.source_sha256 ?? null;
    // Sha nao-string (numero/objeto no JSON) lancava TypeError no
    // slice em vez de reprovar nomeado: prepararSignalNodes e chamado
    // direto no construtor da simulacao, sem captura, entao o dado
    // malformado derrubava a construcao em vez de cair no fallback
    // declarado. Idem configSha256 nao-string do chamador.
    if (typeof configSha256 !== 'string')
      erros.push('configSha256 invalido: esperado string do slice vigente');
    else if (typeof sha !== 'string' || !sha)
      erros.push('provenance.source_sha256 ausente/invalido (signal-nodes velho; regenerar)');
    else if (sha !== configSha256) erros.push(`provenance.source_sha256 ${sha.slice(0, 12)} != slice vigente ${configSha256.slice(0, 12)} (signal-nodes velho; regenerar)`);
  }
  if (doc.avisos != null && !Array.isArray(doc.avisos)) erros.push('avisos nao e lista');
  else avisos.push(...(doc.avisos ?? []).filter((a) => typeof a === 'string'));
  return { ok: erros.length === 0, erros, avisos };
}

export function prepararSignalNodes(docBruto, configBruto = null, configSha256 = null) {
  if (!docBruto) {
    return { fonte: 'fallback-slice', motivo: 'signal-nodes ausente/nao carregado', pedPhaseOk: null,
      resumo: { loaded: false, fonte: 'fallback-slice', motivo: 'signal-nodes ausente/nao carregado' } };
  }
  // Uma fotografia so: a validada e a que resumo/pedPhaseOk/doc
  // publicam (mutante nao troca o valor entre validar e publicar).
  const docFoto = fotografarSignal(docBruto);
  const configFoto = fotografarSignal(configBruto);
  const doc = docFoto.valor ?? {};
  const validacao = validarSignalNodesFoto(doc, configFoto.valor, configSha256,
    docFoto.ilegivel, configFoto.ilegivel);
  const resumo = { loaded: validacao.ok, schema: doc.schema ?? null, status: doc.status ?? null,
    approved: doc.approved ?? null, source_slice: doc.source_slice ?? null,
    nodes: doc.nodes?.length ?? 0, heads: doc.heads?.length ?? 0,
    crossing_id: doc.crossing?.id ?? null, crossing_length_m: doc.crossing?.length_m ?? null,
    ped_phase_s: doc.timing?.ped_phase_s ?? null, ped_minimum_s: doc.timing?.ped_minimum_s ?? null,
    ped_phase_ok: doc.timing?.ped_phase_ok ?? null,
    source_sha256: doc.provenance?.source_sha256 ?? null,
    erros: validacao.erros, avisos: validacao.avisos };
  if (!validacao.ok) {
    const motivo = `signal-nodes invalido/velho: ${validacao.erros.join('; ')}`;
    return { fonte: 'fallback-slice', motivo, pedPhaseOk: null, resumo: { ...resumo, fonte: 'fallback-slice', motivo } };
  }
  const pedPhaseOk = doc.timing.ped_phase_ok === true;
  const motivo = pedPhaseOk ? 'gate ped aberto pelo dado'
    : `gate ped fechado: fase ${doc.timing.ped_phase_s}s < minimo ${doc.timing.ped_minimum_s}s`;
  return { fonte: 'signal-nodes', motivo, pedPhaseOk, doc, resumo: { ...resumo, fonte: 'signal-nodes', motivo } };
}

export async function carregarSignalNodes(fetchFn, opcoes = {}) {
  // Opcoes lidas campo a campo protegidas: desestruturar cru lancava
  // fora do try em getter hostil/proxy revogado, em vez do fallback.
  const campoOpcao = (chave, padrao) => {
    const valor = lerCampoSignal(opcoes, chave);
    return valor === undefined || valor === ILEGIVEL_SIGNAL ? padrao : valor;
  };
  const config = campoOpcao('config', null);
  const configSha256 = campoOpcao('configSha256', null);
  const urlBruta = campoOpcao('url', '/data/signal-nodes.json');
  const url = typeof urlBruta === 'string' && urlBruta ? urlBruta : '/data/signal-nodes.json';
  try {
    const resposta = await fetchFn(url);
    // ok so vale booleano true: 'false'/1/[] (truthy) abriam o gate
    // ped a partir de uma resposta HTTP de erro com JSON valido.
    if (resposta?.ok !== true) throw new Error(`HTTP ${resposta?.status ?? 'sem resposta'} em ${url}`);
    // Parser estrito SSOT: resposta.json() cru lavava "ped_phase_ok"
    // duplicado (false seguido de true abria o gate ped).
    return prepararSignalNodes(parseJsonEstrito(await resposta.text()), config, configSha256);
  } catch (erro) {
    const motivo = `signal-nodes nao carregado: ${mensagemDeErro(erro)}`;
    return { fonte: 'fallback-slice', motivo, pedPhaseOk: null,
      resumo: { loaded: false, fonte: 'fallback-slice', motivo } };
  }
}

// Gate ped aberto (SSOT dos consumidores: foco, permits e demanda):
// fallback declarado nao trava; dado signal-nodes so abre com
// pedPhaseOk booleano true. Coagido ('false'/1/[], familia URL/save)
// lia por truthiness e abria a travessia declarada fechada.
export function gatePedAberto(gate) {
  // Leitura protegida, uma vez por campo: getter hostil/proxy revogado
  // no gate injetado lancava no update (permits/demanda/foco). Gate
  // presente mas ilegivel nao prova fallback declarado: fecha
  // (fail-closed); ausente/fallback legivel segue sem travar.
  const fonte = lerCampoSignal(gate, 'fonte');
  if (fonte === ILEGIVEL_SIGNAL) return false;
  if (fonte !== 'signal-nodes') return true;
  return lerCampoSignal(gate, 'pedPhaseOk') === true;
}

// Estado dos focos por grupo na fase vigente (para view/smoke provarem que
// ped verde nunca coexiste com main/side verde).
export function estadoDosFocos(gate, faseGrupo) {
  const verde = (g) => faseGrupo === g && (g !== 'ped' || gatePedAberto(gate));
  return { main: verde('main') ? 'green' : faseGrupo === 'mainAmber' ? 'amber' : 'red',
    side: verde('side') ? 'green' : faseGrupo === 'sideAmber' ? 'amber' : 'red',
    ped: verde('ped') ? 'green' : 'red' };
}
