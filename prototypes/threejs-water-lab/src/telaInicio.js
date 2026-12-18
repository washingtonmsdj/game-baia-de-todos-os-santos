// Tela de inicio do Bay of All Saints (lane 7, 2026-12-15).
//
// Antes: abrir o jogo caia direto numa caixa tecnica de carregamento
// (#loading do bootScreen) e depois no mundo, sem menu. Agora o
// index.html traz o esqueleto do menu inline (HTML+CSS critico), que
// pinta antes do grafo de modulos (rapier/three) baixar; este modulo
// liga os botoes e espelha o progresso REAL do bootScreen enquanto o
// mundo pre-carrega em segundo plano. Clicar Jogar antes de pronto
// entra sozinho quando o boot fecha; clicar depois entra na hora
// (o main captura o mouse se o modo de camera pedir).
//
// Automacao nao quebra: ?autostart=1 (ou ?menu=0) pula o menu e
// navigator.webdriver (smokes headless existentes) tambem, com o
// motivo declarado no snapshot. ?menu=1 forca o menu mesmo em
// automacao (smoke/screenshot desta tela).
import { lerSaveMissaoDetalhado, limparSaveMissao, resumoSaveMissao } from './saveMissao.js';
import { loadSettings, normalizeSettings, numeroValido, paramsDaBuscaUrl, QUALIDADES, travaClimaVidaDaUrl, SETTINGS_KEY, storagePodeGravar } from './pauseMenu.js';
import { climaValido } from './clima.js';
import { CAMERA_KEY, MODOS, ROTULOS_MODO_CAMERA, modoPorNome } from './cameraVocabulario.js';
import { creditosHtml } from './creditosCore.mjs';
import { prenderTabDialogo, ligarOuvinte, desligarOuvinte, definirAtributo, mexerClasse } from './dialogoFoco.js';
import { criarRelogioSeguro, mensagemDeErro } from './bootScreen.js';

export const DICAS_MENU = [
  'A camera comeca de cima (top-down): a roda do mouse da zoom e a tecla C alterna para terceira e primeira pessoa.',
  'Pegue o pacote, desca a pe ate o Elevador Lacerda, entregue no Mercado Modelo e volte ao Inicio — o relogio conta.',
  'Atravesse na faixa e espere o sinal de pedestres; os carros cedem a quem ja esta atravessando.',
  'Com ?vehicle=1, chegue perto do carro e aperte E parado para dirigir; E de novo para sair.',
  'M abre o minimapa da rede inteira, B a bussola de marcos e O o objetivo.',
  'H mostra todos os controles; Esc abre a pausa com qualidade, FOV e sensibilidade.',
  'A rede de ruas segue o tracado real da area do jogo (candidata, em prova) — chao sem queda e o gate.',
];

export function decidirAutostart(entradaBruta = {}) {
  const { search = '', webdriver = false } =
    entradaBruta && typeof entradaBruta === 'object' && !Array.isArray(entradaBruta)
      ? entradaBruta : {};
  const params = paramsDaBuscaUrl(search);
  if (params.get('menu') === '1') return { autostart: false, motivo: 'menu-forcado' };
  if (params.get('autostart') === '1' || params.get('menu') === '0') {
    return { autostart: true, motivo: 'parametro-autostart' };
  }
  // So booleano de verdade e automacao: 'false'/1 coagidos pulavam
  // o menu e tornavam a sessao somente-leitura (familia URL/save).
  if (webdriver === true) return { autostart: true, motivo: 'automacao-webdriver' };
  return { autostart: false, motivo: 'menu' };
}

// Autostart (automacao) e somente-leitura: le o perfil, nunca grava.
// Sem setItem/removeItem, toda escrita vira false declarado e os
// defaults de hoje nao congelam no perfil limpo do canonico.
export function storageDaSessao(storage, autostart) {
  if (!storage || autostart !== true) return storage ?? null;
  return { getItem: (chave) => storage.getItem(chave) };
}

// Trava de camera da URL, mesma semantica do main: ?camera= (mesmo
// invalido, que cai no modo salvo) e ?topdown=0 vencem o seletor do
// menu nesta sessao — o ligarOpcoes do main ignora cameraModo com
// qualquer um dos dois. Sem declarar a trava aqui, o seletor ficava
// habilitado mostrando/salvando um modo que nao e o de entrada
// (canonico ?camera=tp entra em terceira pessoa; mesma familia da
// trava de clima #5). Devolve o modo efetivo da sessao ou null.
export function travaCameraDaUrl(search, modoSalvo = 'top-down') {
  const params = paramsDaBuscaUrl(search);
  if (!params.has('camera') && params.get('topdown') !== '0') return null;
  return modoPorNome(params.get('camera'),
    params.get('topdown') === '0' ? 'primeira-pessoa' : modoPorNome(modoSalvo, 'top-down'));
}

export function estadoMenu(bootStatus, clicouJogar, autostart) {
  if (autostart === true) return 'jogando';
  if (bootStatus === 'erro') return 'erro';
  if (bootStatus === 'pronto') return clicouJogar === true ? 'jogando' : 'menu-pronto';
  return clicouJogar === true ? 'aguardando' : 'menu-carregando';
}

// Snapshot do boot e a fronteira que o menu espelha (assinar/polling/
// atualizar direto): campo fora do contrato nao pode derrubar a tela
// de recuperacao nem imprimir "[object Object]". Rotulo/detalhe sem
// prototipo (Object.create(null)) lancava TypeError no template do
// render e o menu nem nascia; titulo/dica objeto idem no textContent.
// Regua unica: status so do vocabulario, texto so string nao vazia,
// progresso so finito e erro so objeto com textos — resto vale
// ausente e o render cai nos fallbacks declarados. Getter que lanca
// num campo nao apaga os demais.
function normalizarBootSnap(bruto) {
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return null;
  const campo = (objeto, chave) => {
    try { return objeto[chave]; } catch { return undefined; }
  };
  const texto = (valor) => (typeof valor === 'string' && valor ? valor : null);
  const status = campo(bruto, 'status');
  const progresso = campo(bruto, 'progresso');
  const erroBruto = campo(bruto, 'erro');
  const erro = erroBruto && typeof erroBruto === 'object' && !Array.isArray(erroBruto)
    ? {
      titulo: texto(campo(erroBruto, 'titulo')),
      dica: texto(campo(erroBruto, 'dica')),
      mensagem: texto(campo(erroBruto, 'mensagem')),
    }
    : null;
  return {
    status: ['carregando', 'pronto', 'erro'].includes(status) ? status : null,
    etapa: texto(campo(bruto, 'etapa')),
    rotulo: texto(campo(bruto, 'rotulo')),
    detalhe: texto(campo(bruto, 'detalhe')),
    progresso: Number.isFinite(progresso) ? progresso : null,
    atrasado: campo(bruto, 'atrasado') === true,
    erro,
  };
}

// Rodada 4: tempo restante HONESTO. O progresso do boot nao e
// linear (etapas pesadas no fim), entao nada de "faltam 12s" seco:
// faixa larga (0,7x-1,6x da extrapolacao) arredondada em 5 s, so
// com base minima (progresso>=15% e >=3 s), e some quando o avanco
// para (>10 s sem progresso) — ai o menu declara a parada em vez
// de chutar numero.
export function estimarRestanteBoot(entradaBruta = {}) {
  const { progresso = 0, decorridoMs = 0, semAvancoMs = 0, atrasado = false } =
    entradaBruta && typeof entradaBruta === 'object' && !Array.isArray(entradaBruta)
      ? entradaBruta : {};
  // NaN nao e progresso: sem guarda virava "faltam ~NaN-NaNs" no menu.
  if (!Number.isFinite(progresso) || !Number.isFinite(decorridoMs)
    || !Number.isFinite(semAvancoMs)) {
    return { restanteMs: null, motivo: 'cedo', texto: 'estimativa ainda sem base' };
  }
  if (progresso >= 1) return { restanteMs: 0, minMs: 0, maxMs: 0, texto: 'pronto' };
  // Teto de sanidade da estimativa: boot legitimo fecha em minutos
  // (etapas com timeout de ate 120 s sem progresso); decorrido ou
  // extrapolacao acima de 30 min e relogio que saltou/boot quebrado,
  // nao base p/ prometer "faltam ~7e+304s" no menu.
  const TETO_ETA_MS = 30 * 60 * 1000;
  if (semAvancoMs > 10000) {
    return { restanteMs: null, motivo: 'sem-avanco',
      texto: semAvancoMs > TETO_ETA_MS
        ? 'sem avanço há muito tempo — sem estimativa confiável'
        : `sem avanço há ${Math.round(semAvancoMs / 1000)}s — sem estimativa confiável` };
  }
  if (progresso < 0.15 || decorridoMs < 3000) {
    return { restanteMs: null, motivo: 'cedo', texto: 'estimativa ainda sem base' };
  }
  // Atrasado so booleano de verdade: 'false' coagido inflava a
  // estimativa em 1,5x declarando atraso que o boot nao declarou.
  const base = decorridoMs * (1 - progresso) / progresso * (atrasado === true ? 1.5 : 1);
  if (decorridoMs > TETO_ETA_MS || !(base <= TETO_ETA_MS)) {
    return { restanteMs: null, motivo: 'sem-base', texto: 'sem estimativa confiável' };
  }
  const redondo5 = (ms) => Math.max(5000, Math.round(ms / 5000) * 5000);
  const minMs = redondo5(base * 0.7);
  const maxMs = Math.max(minMs, redondo5(base * 1.6));
  return {
    restanteMs: Math.round(base), minMs, maxMs,
    texto: minMs === maxMs
      ? `faltam ~${minMs / 1000}s (estimativa)`
      : `faltam ~${minMs / 1000}–${maxMs / 1000}s (estimativa)`,
  };
}

export function dicaPara(segundosDecorridos, dicas = DICAS_MENU) {
  if (!Array.isArray(dicas) || !dicas.length) return '';
  const segundos = Number.isFinite(segundosDecorridos) ? Math.max(0, segundosDecorridos) : 0;
  const indice = Math.floor(segundos / 7) % dicas.length;
  return dicas[indice];
}

// Rodada 8: marcos do boot p/ leitor de tela SEM inundar. Antes a
// etapa visual era role=status/aria-live e o render (timer de 1 s +
// eventos do boot.assinar) reescrevia o texto a cada detalhe novo
// ("10/25 setores", "11/25"...) — leitor de tela anunciava a fila
// inteira. Agora a etapa visual nao e live; um anunciador oculto
// (aria-live=polite, atomico) fala SO marcos: pedido registrado,
// 25/50/75%, demorando (1x), pronto e erro. Salto de progresso
// anuncia so o marco mais alto cruzado, nunca os tres de uma vez.
// Funcao pura: recebe o que ja foi anunciado e devolve o que falar.
export const MARCOS_ANUNCIO_BOOT = [0.25, 0.5, 0.75];
export function decidirAnunciosBoot(entradaBruta = {}) {
  const { estado = '', progresso: progressoBruto = 0, atrasado = false,
    semAvancoMs = 0, verbo: verboBruto = 'Jogar', jaAnunciados = [] } =
    entradaBruta && typeof entradaBruta === 'object' && !Array.isArray(entradaBruta)
      ? entradaBruta : {};
  // Fronteira do anunciador (chamado a cada render do menu):
  // jaAnunciados nao-lista lancava no Set (numero) ou iterava os
  // caracteres da string ('erro' nao dedupava e o erro repetia a
  // cada render p/ o leitor de tela); atrasado/progresso coagidos
  // ('false'/'0.8') anunciavam demorando/marco sem o boot declarar;
  // verbo fora do vocabulario imprimia "[object Object]" no anuncio.
  const ja = new Set(Array.isArray(jaAnunciados)
    ? jaAnunciados.filter((id) => typeof id === 'string') : []);
  const progresso = Number.isFinite(progressoBruto) ? progressoBruto : 0;
  const verbo = verboBruto === 'Continuar' ? 'Continuar' : 'Jogar';
  const falar = [];
  const pedir = (id, texto) => { if (!ja.has(id)) falar.push({ id, texto }); };
  if (estado === 'erro') {
    pedir('erro', 'Falha ao carregar a cidade. Veja a mensagem de erro no menu e tente de novo.');
    return falar;
  }
  if (estado === 'menu-pronto') {
    pedir('pronto', `Cidade pronta. Aperte ${verbo} para entrar.`);
    return falar;
  }
  if (estado === 'aguardando') {
    pedir('aguardando', 'Pedido registrado. Entra sozinho quando a cidade ficar pronta.');
  }
  if (estado === 'menu-carregando' || estado === 'aguardando') {
    const cruzados = MARCOS_ANUNCIO_BOOT.filter((m) => progresso >= m && !ja.has(`marco-${Math.round(m * 100)}`));
    if (cruzados.length) {
      const maior = cruzados[cruzados.length - 1];
      // marca os menores como anunciados p/ nao falar atrasado depois
      for (const m of cruzados.slice(0, -1)) falar.push({ id: `marco-${Math.round(m * 100)}`, texto: null });
      pedir(`marco-${Math.round(maior * 100)}`, `Carregando a cidade: ${Math.round(maior * 100)}%.`);
    }
    if (atrasado === true || (Number.isFinite(semAvancoMs) && semAvancoMs > 10000)) {
      pedir('demorando', 'O carregamento está demorando, mas continua tentando.');
    }
  }
  return falar;
}

// Rodada 2: "Continuar"/recorde/objetivo a partir do loop real.
// O que existe de save neste jogo: o recorde da missao do corredor
// (objetivoTutorial.js grava {pontos, duracaoMs} nesta chave ao
// concluir a ida e volta) e a camera (bay-camera-v1, lane 1). NAO
// existe save de posicao/missao em andamento: "Continuar" entra pelo
// spawn com a missao reiniciada, preservando recorde e camera. O
// menu declara isso em vez de fingir um continue de RPG.
// Rodada 3: o save de verdade existe (saveMissao.js, gravado pelo
// main ao jogar): com save valido, Continuar retoma etapa/pontos/
// posicao e "Recomecar" apaga o save; sem save, vale o texto acima.
// Recorde v2 da missao completa (escala de pontos nova); o recorde v1
// do tutorial curto fica intocado no storage, sem conversao fingida.
export const RECORDE_KEY_MENU = 'boas-missao-corredor-recorde-v2';
export const RESUMO_KEY_MENU = 'boas-missao-ultimo-resumo-v2';
// Tetos de sanidade do cartao (mesma regra do save, C5): recorde/
// resumo absurdos sao corrupcao, nao progresso — o menu nao exibe
// numero impossivel nem promete Continuar a partir dele.
const TETO_PONTOS_MENU = 100000;
const TETO_DURACAO_MENU_MS = 24 * 60 * 60 * 1000;
// Pontos sao inteiros por construcao (etapas/bonus/penalidades
// inteiros em objetivoTutorial.js): fracionario nao arredonda —
// 0.6 virava recorde de 1 pt ligando o Continuar e 935.6 anunciava
// 936, numero que o escritor nunca gravou (mesma regua do
// resumoSaveMissao/pontosSave). Duracao segue arredondando: o tempo
// ativo acumula float de verdade.
const pontosValidosMenu = (v) => Number.isInteger(v) && v > 0 && v <= TETO_PONTOS_MENU;
const duracaoValidaMenu = (v) => Number.isFinite(v) && v > 0 && v <= TETO_DURACAO_MENU_MS;
// Normalizadores unicos do cartao: leitor de storage E
// resumoMissaoMenu direto passam pela mesma regua (recorde/resumo
// malformados nao imprimem NaN/absurdo nem ligam Continuar).
// Pontos fracionarios que arredondam p/ 0 nao sao recorde. A chave
// do recorde e so da missao completa (gravarRecorde em
// objetivoTutorial.js grava a curta em chave propria e lerRecorde
// rejeita completa presente nao-true): completa:false/'sim'/null
// nesta chave e recorde curto/corrompido, nao recorde completo —
// aceito, anunciava "Recorde da missão completa" e ligava o
// Continuar a partir da missao que nem entregou. Ausente segue o
// formato antigo, que so existia na completa.
function normalizarRecordeMenu(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r) || !pontosValidosMenu(r.pontos)
    || (r.completa !== undefined && r.completa !== true)) return null;
  const pontos = Math.round(r.pontos);
  if (pontos < 1) return null;
  return {
    pontos,
    duracaoMs: duracaoValidaMenu(r.duracaoMs) ? Math.round(r.duracaoMs) : null,
  };
}
function normalizarResumoMenu(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)
    || !pontosValidosMenu(r.pontos) || !duracaoValidaMenu(r.duracaoMs)) return null;
  const pontos = Math.round(r.pontos);
  if (pontos < 1) return null;
  // Flags so booleanas de verdade, sem campo extra vazando p/ o cartao.
  // entregaAtrasada segue a forma do escritor (montarResumo em
  // objetivoTutorial.js): booleano so na missao completa, null na
  // curta/sem avaliacao. Converter null/ausente p/ false fazia o
  // cartao anunciar "entrega no prazo" de resumo completo sem
  // avaliacao nenhuma, e true na curta anunciava entrega atrasada
  // de missao que nem entregou (mesma regua de textoResumoMissao).
  const completa = r.completa === true;
  return {
    pontos,
    duracaoMs: Math.round(r.duracaoMs),
    completa,
    entregaAtrasada: completa && typeof r.entregaAtrasada === 'boolean'
      ? r.entregaAtrasada : null,
    novoRecorde: r.novoRecorde === true,
  };
}
export function lerRecordeMenu(storage) {
  try {
    return normalizarRecordeMenu(JSON.parse(storage?.getItem?.(RECORDE_KEY_MENU) ?? 'null'));
  } catch { return null; }
}

export function lerCameraSalvaMenu(storage) {
  try {
    const c = JSON.parse(storage?.getItem?.(CAMERA_KEY) ?? 'null');
    if (!c || typeof c !== 'object' || Array.isArray(c) || !MODOS.includes(c.modo)) return null;
    const altura = Number.isFinite(c.alturaTopDown)
      && c.alturaTopDown > 0 && c.alturaTopDown <= 500
      ? Math.round(c.alturaTopDown) : null;
    return { modo: c.modo, alturaTopDown: altura };
  } catch { return null; }
}

// Rodada 5: opções no menu inicial ligadas aos parâmetros reais.
// Qualidade/FOV/bob/lean/shake/FOV dinâmico vivem no MESMO schema da
// pausa (boas-settings-v1, pauseMenu.js) — uma fonte só, sem divergir
// entre menu inicial e Esc. O modo de câmera vive em bay-camera-v1
// (lane 1), preservando altura/distância salvas ao trocar o modo.
export const OPCOES_CAMERA_MENU = ['bobCorrida', 'leanStrafe', 'shakeColisao', 'fovDinamico',
  'mira', 'trocaOmbro', 'avatarSegueCameraParado'];

// O menu so e dono destes campos do schema da pausa. Gravar/avisar o
// schema inteiro congelava os defaults DELE nos campos que so a
// pausa edita (maxFps/sensibilidade/mudo/mostrarHud): sem save, mexer
// na qualidade gravava maxFps=30 e a pausa, cujos defaults vem do
// manifesto, passava a ler 30 como preferencia salva — e o aviso ao
// ligar sobrescrevia o maxFps do manifesto via setSettings. Campo
// fora do menu so entra no disco se ja estava salvo (preservado);
// ausente continua ausente p/ o default de quem le valer.
const CAMPOS_OPCOES_MENU = ['qualidade', 'clima', 'fov', ...OPCOES_CAMERA_MENU];
const camposOpcoesMenu = (settings) => Object.fromEntries(
  CAMPOS_OPCOES_MENU.map((chave) => [chave, settings[chave]]));
function salvarOpcoesMenu(storage, settings) {
  if (!storagePodeGravar(storage)) return false;
  let texto;
  try { texto = storage.getItem?.(SETTINGS_KEY) ?? 'null'; }
  catch { return false; } // ilegivel: nao sobrescreve o que nao leu
  let bruto = null;
  try { bruto = JSON.parse(texto); } catch { bruto = null; }
  const atual = bruto && typeof bruto === 'object' && !Array.isArray(bruto) ? bruto : {};
  const preservados = {};
  for (const chave of ['maxFps', 'sensibilidade', 'mudo', 'mostrarHud']) {
    if (Object.hasOwn(atual, chave)) preservados[chave] = atual[chave];
  }
  try {
    storage.setItem(SETTINGS_KEY,
      JSON.stringify({ ...preservados, ...camposOpcoesMenu(settings) }));
    return true;
  } catch { return false; }
}

export function salvarCameraModoMenu(storage, modo) {
  if (!MODOS.includes(modo) || !storagePodeGravar(storage)) return false;
  let texto;
  try { texto = storage.getItem?.(CAMERA_KEY) ?? 'null'; }
  catch { return false; } // ilegivel: nao sobrescreve o que nao leu
  let bruto = null;
  // JSON corrompido na chave nao pode travar o salvar p/ sempre: o
  // leitor ja o trata como ausente, entao a base e vazia e o modo
  // novo sobrescreve a corrupcao (como array/primitivo abaixo).
  try { bruto = JSON.parse(texto); } catch { bruto = null; }
  // So objeto plano preserva altura/distancia/lado; primitivo ou
  // array corrompido nao vira spread de indices na chave nova.
  const atual = bruto && typeof bruto === 'object' && !Array.isArray(bruto) ? bruto : {};
  try {
    storage.setItem(CAMERA_KEY, JSON.stringify({ ...atual, modo }));
    return true;
  } catch { return false; }
}

export function formatarTempoMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function lerResumoMenu(storage) {
  try {
    return normalizarResumoMenu(JSON.parse(storage?.getItem?.(RESUMO_KEY_MENU) ?? 'null'));
  } catch { return null; }
}

// Contrato menu<->missao: o texto do objetivo vem do estado REAL da
// missao (main liga via ligarMissao apos carregar rota/marcos).
// missaoCompleta=true: entrega Lacerda->Mercado; false: tutorial
// curto (rota/marcos omitidos); null (ainda carregando): texto neutro
// sem prometer elevador-transporte nem Cairu como destino.
export function textoObjetivoMenu(missaoCompleta) {
  if (missaoCompleta === true)
    return 'Objetivo: pegue o pacote, desça a pé até o Elevador Lacerda, entregue no Mercado Modelo e volte ao Início. O relógio conta — atrasar paga menos.';
  if (missaoCompleta === false)
    return 'Objetivo: caminhe até a Junção, vá até o sinal atravessando no verde e volte ao Início.';
  return 'Objetivo: siga as etapas do painel do objetivo — o relógio conta e atrasar paga menos.';
}

export function resumoMissaoMenu(entradaBruta = {}) {
  // Entrada null lancava TypeError na desestruturacao em vez do
  // cartao sem recorde de entrada vazia (mesma regua das demais
  // entradas puras do menu).
  const { recorde: recordeBruto = null, camera = null, save = null,
    missaoCompleta = null, resumo: resumoBruto = null, pontosSave = null,
    saveDescartado = null, cameraTravada = null } =
    entradaBruta && typeof entradaBruta === 'object' && !Array.isArray(entradaBruta)
      ? entradaBruta : {};
  // Entrada direta malformada (sem passar pelos leitores) nao vira
  // cartao: mesma regua de tetos dos leitores, sem NaN/absurdo.
  const recorde = normalizarRecordeMenu(recordeBruto);
  const resumo = normalizarResumoMenu(resumoBruto);
  const tempo = recorde ? formatarTempoMs(recorde.duracaoMs) : null;
  // Restante da entrada direta na mesma regua: missaoCompleta so
  // booleano (o retorno cru 'false' divergia do objetivo neutro),
  // descarte so o objeto que lerSaveMissaoDetalhado produz (truthy
  // coagido 'false'/1 anunciava save descartado que nao houve) e
  // pontos recalculados so inteiro no teto (fracionario imprimia
  // "10.5 pts salvos", numero que o recalculo nunca produz).
  const missaoCompletaNorm = missaoCompleta === true ? true
    : missaoCompleta === false ? false : null;
  // Objeto qualquer nao e descarte: {} e {descartado:false}
  // anunciavam "save ilegivel" sem descarte nenhum, e campo extra
  // vazava cru p/ o snapshot. So a forma que o menu produz a partir
  // de lerSaveMissaoDetalhado vale — motivo do vocabulario dele e
  // chaveLimpa booleano — lida uma vez e sem getter derrubar o cartao.
  const descarte = (() => {
    if (!saveDescartado || typeof saveDescartado !== 'object'
      || Array.isArray(saveDescartado)) return null;
    let motivo; let chaveLimpa;
    try {
      motivo = saveDescartado.motivo;
      chaveLimpa = saveDescartado.chaveLimpa;
    } catch { return null; }
    return ['json-invalido', 'schema-invalido'].includes(motivo)
      ? { motivo, chaveLimpa: chaveLimpa === true } : null;
  })();
  const pontosSaveNorm = Number.isInteger(pontosSave)
    && pontosSave >= 0 && pontosSave <= TETO_PONTOS_MENU ? pontosSave : null;
  // Pontos do cartao so recalculados (main liga via ligarMissao apos
  // conhecer as etapas); antes disso, etapa sem numero prometido (C5).
  const saveResumo = resumoSaveMissao(save, pontosSaveNorm);
  const resumoTxt = resumo
    ? `Última missão: ${Math.round(resumo.pontos)} pts em ${formatarTempoMs(resumo.duracaoMs) ?? '—'}`
      + `${resumo.completa && typeof resumo.entregaAtrasada === 'boolean'
        ? (resumo.entregaAtrasada ? ' (entrega atrasada)' : ' (entrega no prazo)') : ''}`
      + `${resumo.novoRecorde ? ' · novo recorde' : ''}. `
    : '';
  return {
    continuar: Boolean(saveResumo || recorde),
    save: saveResumo,
    missaoCompleta: missaoCompletaNorm,
    objetivo: textoObjetivoMenu(missaoCompletaNorm),
    recordeTexto: resumoTxt + (saveResumo
      ? saveResumo.texto + (recorde ? ` Recorde da missão completa: ${recorde.pontos} pts${tempo ? ` em ${tempo}` : ''}.` : '')
      : recorde
        ? `Recorde da missão completa: ${recorde.pontos} pts${tempo ? ` em ${tempo}` : ''} (salvo neste navegador).`
        : 'Sem recorde da missão completa ainda neste navegador — entregue o pacote e volte para gravar o primeiro.'),
    // Save presente mas ilegivel: descarte declarado na nota, sem
    // esconder recorde/nota vigente (concatena, nao substitui) (C5).
    nota: (descarte
      ? 'Um save anterior estava ilegível e foi descartado — a missão recomeça do início do corredor. '
      : '') + (saveResumo
      ? 'Continuar retoma a missão na etapa e na posição salvas. Recomeçar apaga o save e entra pelo início do corredor.'
      : recorde
        ? 'Sem missão em andamento salva: Continuar entra pelo início do corredor; recorde e câmera ficam salvos, e a missão passa a salvar sozinha ao jogar.'
        : 'A missão salva sozinha neste navegador (etapa e posição; pontos recalculados ao retomar); recorde e câmera também ficam salvos.'),
    saveDescartado: descarte,
    // Modo so do vocabulario (MODOS, mesma regua do leitor): string
    // fora dele ('lixo', 'constructor') nao e camera salva e o
    // cartao prometia um modo que nao existe; altura segue a regua
    // do leitor (finita, 0-500 m), sem Infinity/negativo no cartao.
    // Camera travada pela URL e o modo de entrada desta sessao, nao
    // o salvo: o cartao declara a trava em vez de prometer o salvo.
    cameraTexto: MODOS.includes(cameraTravada)
      ? `Câmera fixada pela URL nesta sessão: ${ROTULOS_MODO_CAMERA[cameraTravada]} (tecla C alterna ao jogar).`
      : MODOS.includes(camera?.modo)
        ? `Câmera salva: ${ROTULOS_MODO_CAMERA[camera.modo]}${camera.modo === 'top-down' && Number.isFinite(camera.alturaTopDown) && camera.alturaTopDown > 0 && camera.alturaTopDown <= 500 && Math.round(camera.alturaTopDown) >= 1 ? ` a ${Math.round(camera.alturaTopDown)} m` : ''} (tecla C alterna).`
        : null,
  };
}

export function createStartScreen(elemento, opcoesBrutas = {}) {
  // Fronteira de opcoes (mesma regua do bootScreen): null/primitivo
  // nao derruba a criacao; timer ligado por padrao so liga omitido
  // ou true de verdade ('false'/1 ligavam o intervalo invertendo o
  // declarado) e periodo fora da regua (NaN/<=0/string/acima do
  // teto do setTimeout, que transborda p/ ~1 ms) cai no padrao —
  // relogioMs NaN/0 ia cru ao setInterval e virava loop ocupado de
  // render no menu, saturando justamente o PC fraco do boot.
  const opcoes = opcoesBrutas && typeof opcoesBrutas === 'object'
    && !Array.isArray(opcoesBrutas) ? opcoesBrutas : {};
  const timerLigado = opcoes.timer === undefined || opcoes.timer === true;
  const periodoValido = (valor, padrao) => (typeof valor === 'number'
    && Number.isFinite(valor) && valor > 0 && valor <= 2 ** 31 - 1 ? valor : padrao);
  const relogio = criarRelogioSeguro(opcoes.agora, () => Date.now());
  const agora = () => relogio() ?? 0;
  const boot = opcoes.boot ?? null;
  const searchSessao = opcoes.search ?? globalThis.location?.search ?? '';
  const decisao = decidirAutostart({
    search: searchSessao,
    webdriver: opcoes.webdriver ?? Boolean(globalThis.navigator?.webdriver),
  });
  const estado = {
    estado: decisao.autostart ? 'jogando' : 'menu-carregando',
    autostart: decisao.autostart,
    motivoAutostart: decisao.motivo,
    clicouJogar: false,
    erroEntrada: null,
    bootStatus: null,
    etapa: null,
    progresso: 0,
    iniciadoEm: agora(),
    entrouEm: null,
    menuVisivelEmMs: globalThis.__ALL_SAINTS_MENU_T0__ ?? null,
    // Rodada 6: visivel != interativo. O markup inline pinta cedo
    // (menuVisivelEmMs, performance.now do index), mas os botoes so
    // respondem quando este modulo liga os listeners — sob saturacao
    // isso pode levar segundos. Snapshot separa os dois tempos.
    menuInterativoEmMs: null,
    // Rodada 7: pre-interativo (shim inline do index). O jogador ja
    // podia abrir painel/mexer opcao/clicar Jogar antes deste modulo;
    // a fila e adotada abaixo, nada se perde nem se duplica.
    menuPreInterativoEmMs: null,
    filaPreMenuAplicada: [],
    // C3: watchdog do shim inline (prazo ate a adocao; disparou =
    // carregamento lento demais ou grafo quebrado que se recuperou).
    watchdogMenu: { prazoMs: null, disparouEmMs: null },
    painelAberto: null, // 'opcoes' | 'controles' | 'creditos' | null
    focoAtual: null,
    // Rodada 3: progresso via boot.assinar (lane 2) quando existe;
    // polling de 200 ms so como fallback de boot antigo/sem assinar.
    fonteProgresso: 'polling',
    ultimoAvancoEm: agora(),
    eta: null,
    // Rodada 8: marcos ja falados ao leitor de tela (dedupe).
    anuncios: { ids: [], ultimo: null, total: 0 },
  };
  const storage = storageDaSessao(
    opcoes.storage ?? (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })(),
    decisao.autostart);
  const leituraSave = lerSaveMissaoDetalhado(storage);
  let saveMissao = leituraSave.save;
  // Save presente mas ilegivel: declara no cartao e limpa a chave
  // (nunca em autostart: automacao nao muta o perfil) (C5).
  const saveDescartado = leituraSave.descartado
    ? { motivo: leituraSave.motivo,
        chaveLimpa: !decisao.autostart && limparSaveMissao(storage) }
    : null;
  let missaoCompleta = null;
  let pontosSaveMenu = null;
  let recomecarFalhou = false;
  // Rodada 5: opções vigentes lidas do mesmo storage da pausa/câmera.
  let opcoesMenu = loadSettings(storage);
  let cameraModoMenu = lerCameraSalvaMenu(storage)?.modo ?? 'top-down';
  // Travas da URL (#5 clima/vida; camera idem): seletor desabilita
  // com motivo na nota e mudarOpcao nao salva divergencia em
  // silencio. Sem trava explicita, deriva da URL da sessao: quem
  // cria sem passar nada (main) nao reabre o seletor numa sessao
  // ?clima=/?vida=0/?camera=/?topdown=0.
  const travaUrl = travaClimaVidaDaUrl(searchSessao);
  const climaTravado = opcoes.climaTravado === undefined
    ? travaUrl.climaTravado
    : (climaValido(opcoes.climaTravado) ? opcoes.climaTravado : null);
  // Explicita so liga se for true de verdade (mesma regua da pausa):
  // 'false'/0/null coagidos ligavam a vida no snapshot e sumiam com
  // o aviso "sem vida visual" da nota, divergindo do Esc.
  const vidaLigada = opcoes.vidaLigada === undefined
    ? travaUrl.vidaLigada : opcoes.vidaLigada === true;
  const cameraTravada = opcoes.cameraTravada === undefined
    ? travaCameraDaUrl(searchSessao, cameraModoMenu)
    : (MODOS.includes(opcoes.cameraTravada) ? opcoes.cameraTravada : null);
  const montarResumoMenu = () => resumoMissaoMenu({
    recorde: lerRecordeMenu(storage),
    camera: lerCameraSalvaMenu(storage),
    save: saveMissao,
    missaoCompleta,
    resumo: lerResumoMenu(storage),
    pontosSave: pontosSaveMenu,
    saveDescartado,
    cameraTravada,
  });
  let missao = montarResumoMenu();
  estado.modoEntrada = saveMissao ? 'continuar' : 'novo';
  let opcoesAbertas = false;
  let controlesAbertos = false;
  let creditosAbertos = false;
  let opcoesPersistidas = storagePodeGravar(storage);
  let timer = null;
  let disposed = false;
  const ouvintes = [];
  // Dispose terminal tambem p/ handler ja enfileirado/capturado:
  // removeEventListener nao cancela evento em voo, e clique velho
  // ainda apagava o save (recomecar), salvava opcao e entrava no jogo.
  const ouvir = (alvo, evento, fn) => {
    const guardado = (e) => { if (!disposed) fn(e); };
    ligarOuvinte(alvo, evento, guardado);
    if (alvo) ouvintes.push([alvo, evento, guardado]);
  };
  let cancelarAssinatura = null;
  let ultimoBootSnap = null;
  let focouJogar = false;
  let focouRetryErro = false;
  let ultimoPctBarra = null;
  let aoEntrar = typeof opcoes.onJogar === 'function' ? opcoes.onJogar : null;
  let aplicarOpcoes = typeof opcoes.onOpcoes === 'function' ? opcoes.onOpcoes : null;
  // Retry so vale funcao de verdade: onRetry 'false'/1 (truthy) era
  // chamado cru no clique e lancava TypeError, matando o "Tentar
  // de novo" do painel de erro. Malformado cai no reload padrao,
  // como omitido (mesma regua do bootScreen).
  const aoRetry = typeof opcoes.onRetry === 'function'
    ? opcoes.onRetry : () => globalThis.location?.reload?.();

  const q = (sel) => elemento?.querySelector?.(sel) ?? null;
  // Markup do menu mora so no index.html (pinta antes dos modulos);
  // sem ele nao ha menu para adotar — falhar alto em vez de fingir.
  if (elemento && !q('[data-menu-jogar]')) {
    throw new Error('telaInicio: markup do menu ausente no index.html ([data-menu-jogar])');
  }
  const el = {
    jogar: q('[data-menu-jogar]'),
    recomecar: q('[data-menu-recomecar]'),
    controles: q('[data-menu-controles]'),
    controlesPainel: q('[data-menu-controles-painel]'),
    opcoes: q('[data-menu-opcoes]'),
    creditos: q('[data-menu-creditos]'),
    creditosPainel: q('[data-menu-creditos-painel]'),
    creditosConteudo: q('[data-menu-creditos-conteudo]'),
    etapa: q('[data-menu-etapa]'),
    anuncio: q('[data-menu-anuncio]'),
    barra: q('[data-menu-barra]'),
    barraFill: q('[data-menu-barra-fill]'),
    meta: q('[data-menu-meta]'),
    dica: q('[data-menu-dica]'),
    erro: q('[data-menu-erro]'),
    erroTitulo: q('[data-menu-erro-titulo]'),
    erroDica: q('[data-menu-erro-dica]'),
    erroEtapa: q('[data-menu-erro-etapa]'),
    erroMensagem: q('[data-menu-erro-mensagem]'),
    retry: q('[data-menu-retry]'),
    estadoRotulo: q('[data-menu-estado]'),
    progressoBox: q('[data-menu-progresso]'),
    missaoObjetivo: q('[data-menu-missao-objetivo]'),
    missaoRecorde: q('[data-menu-missao-recorde]'),
    missaoNota: q('[data-menu-missao-nota]'),
    opcoesPainel: q('[data-menu-opcoes-painel]'),
    opcaoQualidade: q('[data-menu-opcao-qualidade]'),
    opcaoCamera: q('[data-menu-opcao-camera]'),
    opcaoClima: q('[data-menu-opcao-clima]'),
    opcaoFov: q('[data-menu-opcao-fov]'),
    opcaoFovSaida: q('[data-menu-opcao-fov-saida]'),
    opcoesNota: q('[data-menu-opcoes-nota]'),
    opcaoChecks: Object.fromEntries(OPCOES_CAMERA_MENU.map((chave) => [chave, q(`[data-menu-opcao-${chave}]`)])),
  };
  function renderCartaoMissao() {
    if (el.missaoObjetivo) el.missaoObjetivo.textContent = missao.objetivo;
    if (el.missaoRecorde) el.missaoRecorde.textContent = missao.recordeTexto;
    if (el.missaoNota) {
      el.missaoNota.textContent = [
        estado.erroEntrada
          ? `Não foi possível entrar: ${estado.erroEntrada} Tente de novo.`
          : null,
        recomecarFalhou
          ? 'Não foi possível apagar o save neste navegador — Continuar ainda retoma a missão salva.'
          : null,
        missao.nota, missao.cameraTexto].filter(Boolean).join(' ');
    }
    if (el.recomecar) el.recomecar.hidden = !saveMissao;
  }
  renderCartaoMissao();
  // Créditos: conteúdo vem da fonte única (creditosCore.mjs, a mesma
  // da ajuda e do CREDITS.txt) — nenhum texto duplicado no markup;
  // o index só traz o esqueleto do painel p/ pintar cedo.
  if (el.creditosConteudo) el.creditosConteudo.innerHTML = creditosHtml();

  // Rodada 7: adota o estado do shim pre-interativo (se houve). Painel
  // que o jogador abriu antes do modulo continua aberto (renderOpcoes
  // nao fecha na cara dele); fila/opcoes sao aplicadas mais abaixo,
  // depois de mudarOpcao existir.
  // O global do shim e entrada nao confiavel p/ a adocao: primitivo/
  // array nao e o registro do pre-interativo e nao pode derrubar a
  // criacao do menu (fila/opcoes malformadas sao tratadas abaixo).
  const preMenuBruto = opcoes.preMenu ?? globalThis.__ALL_SAINTS_MENU_PRE__ ?? null;
  const preMenu = preMenuBruto && typeof preMenuBruto === 'object'
    && !Array.isArray(preMenuBruto) ? preMenuBruto : null;
  if (preMenu) {
    estado.watchdogMenu = {
      prazoMs: Number.isFinite(preMenu.watchdogPrazoMs) ? preMenu.watchdogPrazoMs : null,
      disparouEmMs: Number.isFinite(preMenu.watchdogDisparouEmMs) ? preMenu.watchdogDisparouEmMs : null,
    };
  }
  if (preMenu && !decisao.autostart) {
    estado.menuPreInterativoEmMs = Number.isFinite(preMenu.emMs) ? preMenu.emMs : null;
    if (['opcoes', 'controles', 'creditos'].includes(preMenu.painelAberto)) {
      opcoesAbertas = preMenu.painelAberto === 'opcoes';
      controlesAbertos = preMenu.painelAberto === 'controles';
      creditosAbertos = preMenu.painelAberto === 'creditos';
      estado.painelAberto = preMenu.painelAberto;
      if (el.controlesPainel) el.controlesPainel.hidden = !controlesAbertos;
      definirAtributo(el.controles, 'aria-expanded', String(controlesAbertos));
      if (el.creditosPainel) el.creditosPainel.hidden = !creditosAbertos;
      definirAtributo(el.creditos, 'aria-expanded', String(creditosAbertos));
    }
  }

  // Recriar a tela (HMR/dispose) reaproveita o DOM: painel de
  // controles/creditos aberto pela instancia anterior seguia
  // visivel com aria-expanded=true, mas o estado novo nascia
  // painelAberto=null — snapshot mentindo, dois paineis abertos e
  // Esc sem fechar o velho. Sincroniza com o estado adotado (o de
  // opcoes ja sincroniza no renderOpcoes abaixo).
  if (el.controlesPainel) el.controlesPainel.hidden = !controlesAbertos;
  definirAtributo(el.controles, 'aria-expanded', String(controlesAbertos));
  if (el.creditosPainel) el.creditosPainel.hidden = !creditosAbertos;
  definirAtributo(el.creditos, 'aria-expanded', String(creditosAbertos));

  function renderOpcoes() {
    if (el.opcoesPainel) el.opcoesPainel.hidden = !opcoesAbertas;
    definirAtributo(el.opcoes, 'aria-expanded', String(opcoesAbertas));
    if (el.opcaoQualidade) el.opcaoQualidade.value = opcoesMenu.qualidade;
    if (el.opcaoCamera) {
      el.opcaoCamera.value = cameraTravada ?? cameraModoMenu;
      el.opcaoCamera.disabled = Boolean(cameraTravada);
    }
    if (el.opcaoClima) {
      el.opcaoClima.value = climaTravado ?? opcoesMenu.clima;
      el.opcaoClima.disabled = Boolean(climaTravado);
    }
    if (el.opcaoFov) el.opcaoFov.value = String(opcoesMenu.fov);
    if (el.opcaoFovSaida) el.opcaoFovSaida.textContent = `${opcoesMenu.fov}°`;
    for (const chave of OPCOES_CAMERA_MENU) {
      const caixa = el.opcaoChecks?.[chave];
      if (caixa) caixa.checked = Boolean(opcoesMenu[chave]);
    }
    if (el.opcoesNota) {
      // A nota e aria-live: montar o texto inteiro e so escrever
      // quando muda. Atribuir base + sufixos a cada render (ex.:
      // arrastar o FOV) mutava a regiao live 3x por input com o
      // mesmo texto final, anunciando a nota em loop p/ leitor de
      // tela — mesma regra do setTexto do render principal.
      let nota = estado.autostart
        ? 'Automação (autostart): vale nesta sessão, nada é salvo.'
        : !opcoesPersistidas
        ? 'Sem storage neste navegador: vale nesta sessão, não fica salvo.'
        : aplicarOpcoes
          ? 'Vale na hora e fica salvo neste navegador (mesmas opções do Esc).'
          : 'Salvo neste navegador; aplica quando o mundo terminar de carregar.';
      if (climaTravado) nota +=
        ` Clima fixado pela URL nesta sessão (?clima=${climaTravado}).`;
      if (cameraTravada) nota +=
        ' Câmera fixada pela URL nesta sessão (?camera=/?topdown=0).';
      if (!vidaLigada) nota +=
        ' Sem vida visual nesta sessão (?vida=0): clima só afeta o áudio.';
      if (el.opcoesNota.textContent !== nota) el.opcoesNota.textContent = nota;
    }
  }
  function avisarOpcoes() {
    aplicarOpcoes?.({ settings: camposOpcoesMenu(opcoesMenu), cameraModo: cameraTravada ?? cameraModoMenu });
  }
  function mudarOpcao(chave, valor) {
    if (chave === 'clima' && climaTravado) { renderOpcoes(); return false; }
    if (chave === 'cameraModo' && cameraTravada) { renderOpcoes(); return false; }
    if (chave === 'cameraModo') {
      if (!MODOS.includes(valor)) return false;
      cameraModoMenu = valor;
      opcoesPersistidas = salvarCameraModoMenu(storage, valor);
      missao = montarResumoMenu();
      renderCartaoMissao();
    } else {
      opcoesMenu = normalizeSettings({ ...opcoesMenu, [chave]: valor });
      opcoesPersistidas = salvarOpcoesMenu(storage, opcoesMenu);
    }
    renderOpcoes();
    avisarOpcoes();
    return true;
  }
  renderOpcoes();
  // Rodada 7: aplica a fila do pre-interativo na ordem em que o
  // jogador agiu: opcoes mexidas persistem/valem, Jogar clicado vira
  // clicouJogar (aguardando -> entra sozinho ao ficar pronto).
  if (preMenu && !decisao.autostart) {
    // So o formato que o shim grava e adotado: opcoes objeto plano
    // com chaves conhecidas (string virava opcao:0/1/2 persistida) e
    // fila array (objeto lancava TypeError e matava o menu; string
    // 'jogar' casava no includes e entrava sem clique).
    const opcoesPre = preMenu.opcoes && typeof preMenu.opcoes === 'object'
      && !Array.isArray(preMenu.opcoes) ? preMenu.opcoes : {};
    const chavesPre = ['qualidade', 'cameraModo', 'clima', 'fov', ...OPCOES_CAMERA_MENU];
    // Valor fora do vocabulario que o shim grava nao e acao do
    // jogador: adotado, caia no padrao do schema e resetava a
    // preferencia salva (qualidade baixa -> automatica, fov 80 ->
    // 68, bob desligado -> ligado), persistindo o reset. O change
    // real do DOM segue o contrato do schema (invalido -> padrao);
    // a fila pre-menu so adota valor que o shim poderia ter gravado.
    const valorPreValido = (chave, valor) => chave === 'qualidade' ? QUALIDADES.includes(valor)
      : chave === 'cameraModo' ? MODOS.includes(valor)
      : chave === 'clima' ? climaValido(valor)
      // FOV do shim e o value do range (min 60, max 90, step 1):
      // numero fora da faixa/fracionario nao veio do arrastar e o
      // clamp do schema o adotava resetando a preferencia salva
      // (9999 -> 90, 0 -> 60, 80.5 -> 81, persistido).
      : chave === 'fov' ? Number.isInteger(numeroValido(valor))
        && numeroValido(valor) >= 60 && numeroValido(valor) <= 90
      : typeof valor === 'boolean';
    for (const [chave, valor] of Object.entries(opcoesPre)) {
      if (!chavesPre.includes(chave) || !valorPreValido(chave, valor)) continue;
      // So declara aplicada a opcao que entrou de verdade: opcao
      // travada pela URL era ignorada mas constava como aplicada.
      if (mudarOpcao(chave, valor)) estado.filaPreMenuAplicada.push(`opcao:${chave}`);
    }
    if (Array.isArray(preMenu.fila) && preMenu.fila.includes('jogar')) {
      estado.clicouJogar = true;
      estado.filaPreMenuAplicada.push('jogar');
      // Rodada 8: o shim ja anunciou o pedido; nao repetir ao adotar.
      estado.anuncios.ids.push('aguardando');
    }
  }

  function snapshot() {
    return {
      estado: estado.estado,
      autostart: estado.autostart,
      somenteLeitura: estado.autostart,
      motivoAutostart: estado.motivoAutostart,
      clicouJogar: estado.clicouJogar,
      erroEntrada: estado.erroEntrada,
      bootStatus: estado.bootStatus,
      etapa: estado.etapa,
      progresso: estado.progresso,
      menuVisivelEmMs: estado.menuVisivelEmMs,
      menuInterativoEmMs: estado.menuInterativoEmMs,
      interativo: estado.menuInterativoEmMs != null,
      tempoVisivelAteInterativoMs: (estado.menuVisivelEmMs != null && estado.menuInterativoEmMs != null)
        ? Math.max(0, Math.round(estado.menuInterativoEmMs - estado.menuVisivelEmMs)) : null,
      menuPreInterativoEmMs: estado.menuPreInterativoEmMs,
      tempoVisivelAtePreInterativoMs: (estado.menuVisivelEmMs != null && estado.menuPreInterativoEmMs != null)
        ? Math.max(0, Math.round(estado.menuPreInterativoEmMs - estado.menuVisivelEmMs)) : null,
      filaPreMenuAplicada: [...estado.filaPreMenuAplicada],
      watchdogMenu: { ...estado.watchdogMenu },
      creditos: { painelAberto: creditosAbertos },
      acessibilidade: { painelAberto: estado.painelAberto, focoAtual: estado.focoAtual,
        anuncios: { total: estado.anuncios.total, ultimo: estado.anuncios.ultimo,
          marcos: [...estado.anuncios.ids] } },
      fonteProgresso: estado.fonteProgresso,
      disposed,
      eta: estado.eta,
      tempoNoMenuMs: Math.max(0, (estado.entrouEm ?? agora()) - estado.iniciadoEm),
      opcoes: {
        painelAberto: opcoesAbertas,
        aplicadas: Boolean(aplicarOpcoes),
        persistidas: opcoesPersistidas,
        cameraModo: cameraTravada ?? cameraModoMenu, cameraTravada, climaTravado, vidaLigada,
        settings: camposOpcoesMenu(opcoesMenu),
      },
      missao: {
        objetivo: missao.objetivo,
        missaoCompleta,
        continuar: missao.continuar,
        modoEntrada: estado.modoEntrada,
        save: missao.save,
        saveDescartado,
        recomecarFalhou,
        recordeTexto: missao.recordeTexto,
        cameraTexto: missao.cameraTexto,
      },
    };
  }

  function pararTimer() {
    if (timer != null && typeof clearInterval === 'function') clearInterval(timer);
    timer = null;
    if (cancelarAssinatura) { try { cancelarAssinatura(); } catch { /* ja cancelada */ } }
    cancelarAssinatura = null;
  }

  // Assinatura do boot + relogio do menu. Extraido p/ religar apos
  // uma entrada que falhou: entrar() para timer/assinatura antes de
  // chamar onJogar, e sem religar o menu revertido ficava surdo a
  // erro/pronto do boot e com relogio/dica congelados.
  function ligarProgresso() {
    if (disposed || estado.autostart || estado.estado === 'jogando') return;
    if (cancelarAssinatura || timer != null) return;
    if (typeof boot?.assinar === 'function') {
      try {
        const cancelar = boot.assinar((snap) => atualizar(snap ?? undefined));
        if (typeof cancelar === 'function') {
          cancelarAssinatura = cancelar;
          estado.fonteProgresso = 'assinar';
        }
      } catch { cancelarAssinatura = null; }
    }
    if (estado.estado !== 'jogando'
      && timerLigado && typeof setInterval === 'function') {
      timer = estado.fonteProgresso === 'assinar'
        ? setInterval(() => { if (estado.estado !== 'jogando') render(ultimoBootSnap); }, periodoValido(opcoes.relogioMs, 1000))
        : setInterval(() => atualizar(), periodoValido(opcoes.timerMs, 200));
      timer?.unref?.();
    }
  }

  function reverterEntrada(error) {
    estado.erroEntrada = mensagemDeErro(error);
    if (disposed) return;
    // O clique que falhou nao vale p/ sempre: com clicouJogar ainda
    // true, o proximo atualizar() (tick do polling fallback ou evento
    // do boot) reentrava sozinho — rejeicao persistente virava loop
    // de tentativas sem clique. Retry e clique novo, declarado.
    estado.clicouJogar = false;
    estado.estado = 'menu-pronto';
    estado.entrouEm = null;
    // Ocultar o menu no entrar() derrubou o foco do Jogar p/ o body;
    // com o focouJogar ja gasto no pronto, o render da reversao nao
    // devolvia foco nenhum (snapshot ainda dizia focoAtual 'jogar').
    // Rearma: o render abaixo refoca o Jogar se o foco caiu no body,
    // sem roubar de quem esta num painel/HUD (regra do render).
    focouJogar = false;
    mexerClasse(elemento, 'remove', 'menu-oculto');
    if (elemento) elemento.hidden = false;
    renderCartaoMissao();
    ligarProgresso();
    // O boot pode ter mudado DURANTE a entrada async (ex.: contexto
    // WebGL perdido no restore -> boot 'erro', assinatura cancelada
    // no entrar): renderizar o ultimoBootSnap velho anunciava
    // "Cidade pronta" com Jogar habilitado sobre um boot em erro.
    // Rele o snapshot fresco; sem boot legivel, vale o ultimo.
    try { atualizar(); } catch { render(ultimoBootSnap); }
    // O erro de entrada so existia no cartao visual: o anunciador
    // seguia no "Cidade pronta" ja falado (marco 'pronto' dedupado
    // nao repete) e o leitor de tela nao ouvia a falha nem o retry.
    // Em erro do boot, o anuncio generico do render ja falou; aqui
    // so o menu-pronto precisa ouvir o erro de entrada.
    if (estado.estado === 'menu-pronto') {
      const texto = `Não foi possível entrar: ${estado.erroEntrada} Tente de novo.`;
      estado.anuncios.ultimo = texto;
      estado.anuncios.total++;
      if (el.anuncio) { el.anuncio.textContent = ''; el.anuncio.textContent = texto; }
    }
  }

  function entrar() {
    if (estado.estado === 'jogando' && estado.entrouEm != null) return snapshot();
    estado.estado = 'jogando';
    estado.entrouEm = agora();
    estado.erroEntrada = null;
    pararTimer();
    mexerClasse(elemento, 'add', 'menu-oculto');
    if (elemento) elemento.hidden = true;
    try {
      const resultado = aoEntrar?.({ modo: estado.modoEntrada, save: estado.modoEntrada === 'continuar' ? saveMissao : null, opcoes: { settings: camposOpcoesMenu(opcoesMenu), cameraModo: cameraTravada ?? cameraModoMenu } });
      // onJogar do main e async (preparo de streaming/restore): a
      // rejeicao chegava depois do try, com menu oculto em 'jogando'
      // e sem retry (soft-lock). Rejeitar reverte igual ao lancamento
      // sincrono, declarando o erro no cartao e no snapshot.
      if (resultado && typeof resultado.then === 'function') {
        resultado.then(null, (error) => {
          reverterEntrada(error);
          globalThis.console?.error?.(error);
        });
      }
    } catch (error) {
      // Entrada que lanca nao pode deixar menu oculto + estado
      // 'jogando' sem jogo (soft-lock): volta ao menu-pronto p/
      // tentar de novo e relanca (erro continua visivel).
      reverterEntrada(error);
      throw error;
    }
    return snapshot();
  }

  // Rodada 8: so escreve no DOM quando o texto muda (render roda a
  // cada 1 s + evento do boot; reescrever igual gera churn e, em
  // regiao live, anuncio repetido).
  function setTexto(elm, texto) {
    if (elm && elm.textContent !== texto) elm.textContent = texto;
  }
  function anunciarMarcos(bootSnap) {
    if (estado.autostart) return;
    // Erro/pronto nao sao uma-vez-na-sessao: contexto perdido apos
    // pronto, restore e nova perda precisam anunciar de novo. Sair
    // do estado rearma o marco.
    if (estado.estado !== 'erro') {
      estado.anuncios.ids = estado.anuncios.ids.filter((id) => id !== 'erro');
    }
    if (estado.estado !== 'menu-pronto') {
      estado.anuncios.ids = estado.anuncios.ids.filter((id) => id !== 'pronto');
    }
    const verbo = missao.continuar ? 'Continuar' : 'Jogar';
    for (const { id, texto } of decidirAnunciosBoot({
      estado: estado.estado, progresso: estado.progresso,
      atrasado: bootSnap?.atrasado === true,
      semAvancoMs: agora() - estado.ultimoAvancoEm,
      verbo, jaAnunciados: estado.anuncios.ids,
    })) {
      estado.anuncios.ids.push(id);
      if (!texto) continue; // marco pulado no salto: marca sem falar
      estado.anuncios.ultimo = texto;
      estado.anuncios.total++;
      // limpa antes p/ o leitor perceber a troca mesmo com texto igual
      if (el.anuncio) { el.anuncio.textContent = ''; el.anuncio.textContent = texto; }
    }
  }

  function render(bootSnapBruto) {
    const bootSnap = normalizarBootSnap(bootSnapBruto);
    const pct = Math.round((estado.progresso ?? 0) * 100);
    const segundos = Math.max(0, Math.round((agora() - estado.iniciadoEm) / 1000));
    if (el.barraFill) el.barraFill.style.width = `${pct}%`;
    if (ultimoPctBarra !== pct) { ultimoPctBarra = pct; definirAtributo(el.barra, 'aria-valuenow', String(pct)); }
    setTexto(el.estadoRotulo, estado.estado);
    if (estado.estado === 'erro') {
      if (el.erro) el.erro.hidden = false;
      if (el.progressoBox) el.progressoBox.hidden = true;
      setTexto(el.erroTitulo, bootSnap?.erro?.titulo ?? 'Falha ao carregar');
      setTexto(el.erroDica, bootSnap?.erro?.dica ?? 'Veja o console do navegador e tente de novo.');
      // O detalhe completo tambem vive no #loading do bootScreen, mas
      // o menu (z15, arte opaca) cobre o #loading (z10): sem espelhar
      // etapa/mensagem aqui, a dica "veja a etapa e a mensagem abaixo"
      // apontava p/ nada visivel (teste real 17/12 23:46 no PC).
      const rotuloEtapa = bootSnap?.rotulo ?? bootSnap?.etapa ?? null;
      const textoEtapa = rotuloEtapa
        ? `Parou em: ${rotuloEtapa}${bootSnap?.detalhe ? ` · ${bootSnap.detalhe}` : ''}` : '';
      if (el.erroEtapa) { el.erroEtapa.hidden = !textoEtapa; setTexto(el.erroEtapa, textoEtapa); }
      const textoMensagem = String(bootSnap?.erro?.mensagem ?? '');
      if (el.erroMensagem) { el.erroMensagem.hidden = !textoMensagem; setTexto(el.erroMensagem, textoMensagem); }
      // Captura antes de desabilitar: no DOM real, desabilitar o
      // Jogar focado derruba o foco p/ o body na hora, e body tambem
      // e onde o foco fica com painel aberto apos clique no fundo
      // dele — sem distinguir, o erro roubava o foco p/ o retry de
      // quem estava no painel (Espaco seguinte recarregava a pagina).
      const ativoErro = elemento?.ownerDocument?.activeElement ?? null;
      if (el.jogar) { el.jogar.disabled = true; setTexto(el.jogar, 'Não foi possível carregar'); }
      // Desabilitar o Jogar focado (pronto focou nele; contexto
      // perdido vira erro) derruba o foco p/ o body e o retry, unica
      // acao do painel, nao recebia foco nenhum. Move p/ o retry uma
      // vez por episodio de erro, sem roubar de quem esta num painel:
      // painel aberto so cede se o foco estava no proprio Jogar.
      if (!focouRetryErro && (!ativoErro
        || ativoErro === elemento?.ownerDocument?.body || ativoErro === el.jogar)
        && !(estado.painelAberto && ativoErro !== el.jogar)) {
        focouRetryErro = true;
        estado.focoAtual = 'retry';
        el.retry?.focus?.();
      }
      anunciarMarcos(bootSnap);
      return;
    }
    focouRetryErro = false;
    if (el.erro) el.erro.hidden = true;
    if (el.progressoBox) el.progressoBox.hidden = false;
    setTexto(el.etapa, estado.estado === 'menu-pronto'
      ? 'Cidade pronta. Bom passeio — e cuidado com o preço.'
      : `${bootSnap?.rotulo ?? 'Carregando o mundo'}${bootSnap?.detalhe ? ` · ${bootSnap.detalhe}` : ''}`);
    anunciarMarcos(bootSnap);
    estado.eta = (estado.estado === 'menu-pronto' || estado.autostart) ? null : estimarRestanteBoot({
      progresso: estado.progresso,
      decorridoMs: agora() - estado.iniciadoEm,
      semAvancoMs: agora() - estado.ultimoAvancoEm,
      atrasado: bootSnap?.atrasado === true,
    });
    if (el.meta) {
      const metaTexto = estado.estado === 'menu-pronto'
        ? `Carregado em ${segundos}s · o mundo já está de pé atrás do menu.`
        : `${pct}% · ${segundos}s · ${estado.eta?.texto ?? 'carregando'}${bootSnap?.atrasado === true ? ' · demorando — servidor/PC lento, ainda tentando…' : ' · carregando em segundo plano'}`;
      setTexto(el.meta, metaTexto);
    }
    setTexto(el.dica, dicaPara(segundos));
    if (el.jogar) {
      el.jogar.disabled = false;
      const verbo = missao.continuar ? 'Continuar' : 'Jogar';
      setTexto(el.jogar, estado.estado === 'menu-pronto'
        ? verbo
        : estado.estado === 'aguardando'
          ? `Preparando a cidade… ${pct}%`
          : `${verbo} · ${pct}%`);
      el.jogar.title = saveMissao
        ? 'Retoma a missão na etapa e na posição salvas'
        : missao.continuar
          ? 'Entra pelo início do corredor; recorde e câmera salvos'
          : 'Entrar no jogo';
    }
    // Recuperou (contexto restaurado) com o foco no retry: o painel
    // some e o foco caia no body, e o focouJogar ja gasto nao
    // devolvia. Foco no retry volta p/ o Jogar ja reabilitado acima.
    if (!estado.autostart && estado.estado !== 'jogando'
      && elemento?.ownerDocument?.activeElement === el.retry && el.jogar) {
      focouJogar = true;
      estado.focoAtual = 'jogar';
      el.jogar.focus?.();
    }
    if (el.opcoes) {
      // Rodada 5: painel próprio, disponível já durante o carregamento
      // (persiste na hora; o main aplica ao ligar, sem esperar o Jogar).
      el.opcoes.disabled = false;
      el.opcoes.title = 'Qualidade, câmera e movimento da câmera';
    }
    if (estado.estado === 'menu-pronto' && !focouJogar && !estado.clicouJogar) {
      // Rodada 6: nao roubar o foco de quem esta ajustando opcoes/
      // controles pelo teclado quando o mundo fica pronto. Painel
      // aberto conta como ocupado mesmo com o foco no body (clique
      // no fundo do painel): sem isso o pronto focava o Jogar por
      // cima do painel e o Espaco seguinte entrava no jogo.
      const ativo = elemento?.ownerDocument?.activeElement ?? null;
      const ocupado = (estado.painelAberto && ativo !== el.jogar)
        || (ativo && ativo !== elemento?.ownerDocument?.body && ativo !== el.jogar);
      if (!ocupado) {
        focouJogar = true;
        estado.focoAtual = 'jogar';
        el.jogar?.focus?.();
      }
    }
  }

  // Ler o snapshot tambem e fronteira: boot.snapshot() que lanca
  // (boot antigo/quebrado) derrubava a criacao do menu no atualizar
  // inicial e cada tick do polling. Sem snapshot legivel vale o
  // ultimo conhecido, como boot ausente.
  function lerBootSnap() {
    try { return normalizarBootSnap(boot?.snapshot?.() ?? null); }
    catch { return null; }
  }

  function atualizar(bootSnapBruto) {
    if (disposed || estado.estado === 'jogando') return snapshot();
    const bootSnap = bootSnapBruto === undefined
      ? lerBootSnap() : normalizarBootSnap(bootSnapBruto);
    if (bootSnap) ultimoBootSnap = bootSnap;
    if (bootSnap) {
      estado.bootStatus = bootSnap.status ?? estado.bootStatus;
      estado.etapa = bootSnap.etapa ?? estado.etapa;
      if (Number.isFinite(bootSnap.progresso)) {
        const novo = Math.max(estado.progresso, Math.min(1, bootSnap.progresso));
        if (novo > estado.progresso + 0.001) estado.ultimoAvancoEm = agora();
        estado.progresso = novo;
      }
      if (bootSnap.status === 'pronto') estado.progresso = 1;
    }
    estado.estado = estadoMenu(estado.bootStatus, estado.clicouJogar, estado.autostart);
    if (estado.estado === 'jogando') return entrar();
    render(bootSnap ?? ultimoBootSnap);
    return snapshot();
  }

  ouvir(el.jogar, 'click', () => {
    estado.clicouJogar = true;
    atualizar();
  });
  ouvir(el.recomecar, 'click', () => {
    const tinhaFoco = elemento?.ownerDocument?.activeElement === el.recomecar;
    // Apagar falhou (storage quebrado/sem removeItem): nao fingir
    // recomeco — o save continua no disco e voltaria no proximo boot
    // como Continuar, contra o clique. Mantem save/modo e declara.
    if (!limparSaveMissao(storage)) {
      recomecarFalhou = true;
      renderCartaoMissao();
      render(ultimoBootSnap);
      return;
    }
    recomecarFalhou = false;
    saveMissao = null;
    estado.modoEntrada = 'novo';
    missao = montarResumoMenu();
    renderCartaoMissao();
    render(ultimoBootSnap);
    // Sucesso esconde o Recomecar: com o foco nele (teclado), o
    // navegador derruba o foco p/ o body e o focouJogar ja gasto
    // nao devolve. Move p/ a acao primaria vigente (Jogar; em erro
    // do boot, o retry, unica acao habilitada). Clique sem foco no
    // botao (mouse/Safari) nao rouba foco de onde estava.
    if (tinhaFoco) {
      if (estado.estado === 'erro') focar(el.retry, 'retry');
      else focar(el.jogar, 'jogar');
    }
  });
  // Rodada 6: acessibilidade/teclado dos paineis. Abrir leva o foco
  // para dentro (primeiro controle das opcoes / painel de controles);
  // Esc fecha o painel aberto e devolve o foco ao botao que abriu.
  // Um painel por vez: abrir um fecha o outro (foco nao se perde
  // entre dois paineis abertos empilhados no painel rolavel).
  function focar(alvo, nome) {
    estado.focoAtual = nome;
    // Sem preventScroll: o .menu-painel e rolavel (max-height +
    // overflow:auto) e o painel aberto nasce abaixo da dobra em
    // janela baixa — focar com preventScroll deixava o foco fora
    // da vista (mesma regra do dialogoFoco/pausa/ajuda). O foco
    // nativo so rola o painel se o alvo estiver fora da vista.
    alvo?.focus?.();
  }
  function fecharPaineis(devolverFoco = false) {
    const estava = estado.painelAberto;
    opcoesAbertas = false;
    controlesAbertos = false;
    creditosAbertos = false;
    if (el.controlesPainel) el.controlesPainel.hidden = true;
    definirAtributo(el.controles, 'aria-expanded', 'false');
    if (el.creditosPainel) el.creditosPainel.hidden = true;
    definirAtributo(el.creditos, 'aria-expanded', 'false');
    estado.painelAberto = null;
    renderOpcoes();
    if (devolverFoco && estava === 'opcoes') focar(el.opcoes, 'opcoes');
    if (devolverFoco && estava === 'controles') focar(el.controles, 'controles');
    if (devolverFoco && estava === 'creditos') focar(el.creditos, 'creditos');
    return estava;
  }
  ouvir(el.controles, 'click', () => {
    if (!el.controlesPainel) return;
    if (controlesAbertos) { fecharPaineis(true); return; }
    fecharPaineis();
    controlesAbertos = true;
    el.controlesPainel.hidden = false;
    definirAtributo(el.controles, 'aria-expanded', 'true');
    estado.painelAberto = 'controles';
    focar(el.controlesPainel, 'controles-painel');
  });
  ouvir(el.opcoes, 'click', () => {
    if (opcoesAbertas) { fecharPaineis(true); return; }
    fecharPaineis();
    opcoesAbertas = true;
    estado.painelAberto = 'opcoes';
    renderOpcoes();
    focar(el.opcaoQualidade, 'opcao-qualidade');
  });
  // Ouve no documento, nao so no div do menu: com o foco no body
  // (carregando, antes do focouJogar, ou apos clicar no fundo do
  // menu) o keydown borbulha body->documento e nunca passa pelo
  // div — o trap nao rodava e o Shift+Tab nativo caia no ultimo
  // focavel atras do overlay (diagnostico/HUD). Mesma escuta global
  // da pausa/ajuda; sem ownerDocument ouvinte (DOM falso), o div.
  const alvoTecla = typeof elemento?.ownerDocument?.addEventListener === 'function'
    ? elemento.ownerDocument : elemento;
  ouvir(alvoTecla, 'keydown', (e) => {
    // Jogando/autostart o menu esta oculto, mas o foco pode ter
    // ficado num botao dele: sem esta guarda, seta (olhar no jogo)
    // navegava entre acoes invisiveis e o Esc de um painel que
    // ficou aberto ao entrar era consumido aqui, sem chegar a pausa.
    if (estado.estado === 'jogando' || estado.autostart
      || elemento?.hidden === true) return;
    // Atalho com modificador e do navegador/SO (Alt+seta volta/
    // avanca, Ctrl+Home/End, Ctrl+Tab): sem esta guarda o menu
    // consumia o evento e movia o foco entre as acoes (mesma regra
    // da pausa/ajuda). Shift segue valendo (Shift+Tab do trap).
    if (e?.ctrlKey || e?.metaKey || e?.altKey) return;
    // Menu inicial e dialogo modal sobre o HUD: sem prender o Tab,
    // ele escapava do ultimo controle do menu p/ Jogar/Reiniciar/
    // Ajuda/Pausa atras do overlay (ativaveis sem ver). Mesma regra
    // unica da pausa/ajuda (dialogoFoco.js).
    if (e?.key === 'Tab' || e?.code === 'Tab') {
      prenderTabDialogo(elemento, e);
      return;
    }
    if (e?.key === 'Escape' || e?.code === 'Escape') {
      if (!estado.painelAberto) return; // sem painel, Esc e do jogo/pausa
      e.preventDefault?.();
      e.stopPropagation?.();
      fecharPaineis(true);
      return;
    }
    // Rodada 7: setas/Home/End entre as acoes do menu (padrao de menu
    // de jogo; Enter/Espaco ja sao nativos do botao). So quando o
    // foco esta numa acao — seta dentro de select/range/checkbox
    // continua ajustando o controle, sem sequestro.
    // Comparacao explicita, nao mapa indexado pela tecla: chave
    // herdada do prototipo ('constructor'/'toString'/'__proto__')
    // devolvia a funcao/objeto herdado como passo truthy, o indice
    // virava NaN e focar(acoes[NaN]) lancava em vez de ignorar a
    // tecla que nao e seta. Shim do index.html idem.
    const passo = e?.key === 'ArrowDown' || e?.key === 'ArrowRight' ? 1
      : e?.key === 'ArrowUp' || e?.key === 'ArrowLeft' ? -1 : 0;
    const home = e?.key === 'Home'; const end = e?.key === 'End';
    if (!passo && !home && !end) return;
    const acoes = [[el.jogar, 'jogar'], [el.recomecar, 'recomecar'],
      [el.controles, 'controles'], [el.opcoes, 'opcoes'], [el.creditos, 'creditos']]
      .filter(([b]) => b && !b.hidden && !b.disabled);
    const atual = elemento?.ownerDocument?.activeElement ?? e?.target ?? null;
    const i = acoes.findIndex(([b]) => b === atual);
    if (i < 0) return;
    e.preventDefault?.();
    const n = home ? 0 : end ? acoes.length - 1 : (i + passo + acoes.length) % acoes.length;
    focar(acoes[n][0], acoes[n][1]);
  });
  ouvir(el.creditos, 'click', () => {
    if (!el.creditosPainel) return;
    if (creditosAbertos) { fecharPaineis(true); return; }
    fecharPaineis();
    creditosAbertos = true;
    el.creditosPainel.hidden = false;
    definirAtributo(el.creditos, 'aria-expanded', 'true');
    estado.painelAberto = 'creditos';
    focar(el.creditosPainel, 'creditos-painel');
  });
  ouvir(el.opcaoQualidade, 'change', (e) => mudarOpcao('qualidade', e?.target?.value ?? el.opcaoQualidade.value));
  ouvir(el.opcaoCamera, 'change', (e) => mudarOpcao('cameraModo', e?.target?.value ?? el.opcaoCamera.value));
  ouvir(el.opcaoClima, 'change', (e) => mudarOpcao('clima', e?.target?.value ?? el.opcaoClima.value));
  ouvir(el.opcaoFov, 'input', (e) => mudarOpcao('fov', e?.target?.value ?? el.opcaoFov.value));
  for (const chave of OPCOES_CAMERA_MENU) {
    const caixa = el.opcaoChecks?.[chave];
    ouvir(caixa, 'change', (e) => mudarOpcao(chave, Boolean(e?.target?.checked ?? caixa.checked)));
  }
  ouvir(el.retry, 'click', () => { aoRetry(); });

  if (estado.autostart) {
    estado.entrouEm = agora();
    mexerClasse(elemento, 'add', 'menu-oculto');
    if (elemento) elemento.hidden = true;
  } else {
    mexerClasse(elemento, 'remove', 'menu-oculto');
    if (elemento) elemento.hidden = false;
    atualizar();
    // Rodada 3: assina as mudancas reais do boot (etapa/progresso/
    // atraso/erro/pronto) em vez de reler snapshot a cada 200 ms.
    // O timer que sobra e de 1 s e so redesenha relogio/dica a partir
    // do ultimo snapshot recebido — nao consulta o boot. Sem assinar
    // (boot antigo), mantem o polling de 200 ms declarado.
    ligarProgresso();
  }

  // Listeners ligados: a partir daqui o menu responde de verdade.
  estado.menuInterativoEmMs = criarRelogioSeguro(opcoes.agoraPerf,
    () => globalThis.performance?.now?.() ?? null)();
  // Rodada 7: shim pre-interativo vira no-op a partir daqui.
  // C3: adocao cancela o watchdog e apaga o erro pre-modulo.
  if (preMenu) {
    try {
      globalThis.__ALL_SAINTS_MENU_INTERATIVO__ = true;
      if (preMenu.watchdogTimer != null) clearTimeout(preMenu.watchdogTimer);
      delete globalThis.__ALL_SAINTS_MENU_ERRO_PRE__;
      // Adocao consome o registro global: ele descreve acoes de
      // ANTES deste modulo, uma vez so. Sem apagar, recriar a tela
      // (HMR/dispose) adotava a mesma fila de novo — reaplicava as
      // opcoes do pre por cima das mexidas depois (ex.: qualidade
      // alta da pausa voltava p/ a baixa do pre) e o 'jogar' velho
      // entrava sozinho sem clique novo. Pre explicito via opcoes
      // nao apaga um global que nao foi o adotado.
      if (globalThis.__ALL_SAINTS_MENU_PRE__ === preMenuBruto) {
        delete globalThis.__ALL_SAINTS_MENU_PRE__;
      }
    } catch { /* sem global */ }
  }
  if (estado.autostart) estado.menuInterativoEmMs = estado.menuInterativoEmMs ?? null;

  return {
    elemento,
    atualizar,
    // Rodada 5: ligarOpcoes(fn) recebe {settings, cameraModo} a cada
    // mudança e uma vez ao ligar (aplica o que foi mexido durante o
    // carregamento, antes de câmera/pausa existirem).
    ligarOpcoes(fn) {
      if (disposed) return;
      aplicarOpcoes = typeof fn === 'function' ? fn : null;
      renderOpcoes();
      avisarOpcoes();
      render(ultimoBootSnap ?? lerBootSnap());
    },
    // Main informa o estado real da missao (completa x tutorial) apos
    // carregar rota/marcos; o cartao e os controles passam a prometer
    // so o jogavel.
    ligarMissao(entradaBruta = {}) {
      if (disposed) return snapshot();
      // Entrada null lancava TypeError na desestruturacao; vale o
      // estado neutro de entrada vazia (carregando, sem pontos).
      const { completa = null, pontosSave = null } =
        entradaBruta && typeof entradaBruta === 'object' && !Array.isArray(entradaBruta)
          ? entradaBruta : {};
      missaoCompleta = completa === true ? true : completa === false ? false : null;
      pontosSaveMenu = Number.isFinite(pontosSave) && pontosSave >= 0 ? pontosSave : null;
      missao = montarResumoMenu();
      renderCartaoMissao();
      const controlesObjetivo = q('[data-menu-controles-objetivo]');
      if (controlesObjetivo) controlesObjetivo.textContent = missao.objetivo;
      return snapshot();
    },
    snapshot,
    // HMR/recriacao: sem dispose, timer/assinatura/listeners da
    // instancia velha seguiam renderizando e entrando no jogo em
    // dobro. Idempotente e terminal, como boot/pausa/ajuda.
    dispose() {
      if (disposed) return snapshot();
      disposed = true;
      pararTimer();
      for (const [alvo, evento, fn] of ouvintes) desligarOuvinte(alvo, evento, fn);
      ouvintes.length = 0;
      return snapshot();
    },
  };
}
