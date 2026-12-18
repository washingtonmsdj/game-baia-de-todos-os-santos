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
import { loadSettings, normalizeSettings, numeroValido, paramsDaBuscaUrl, QUALIDADES, LIMITES_FPS, travaClimaVidaDaUrl, SETTINGS_KEY, storagePodeGravar } from './pauseMenu.js';
import { climaValido } from './clima.js';
import { CAMERA_KEY, MODOS, ROTULOS_MODO_CAMERA, modoPorNome } from './cameraVocabulario.js';
import { creditosHtml } from './creditosCore.mjs';
import { prenderTabDialogo, ligarOuvinte, desligarOuvinte, definirAtributo, mexerClasse, objetoOpcoes, listaOpcoes, campoOpcoes, campoEvento, CAMPO_ILEGIVEL, impedirEvento, consultarElemento, escreverCampo, documentoElemento, elementoAtivo, focarElemento, gravarStorageConferido, parseJsonStorage } from './dialogoFoco.js';
import { criarRelogioSeguro, mensagemDeErro, DETALHE_BOOT_MAX, MENSAGEM_ERRO_BOOT_MAX } from './bootScreen.js';
import { lerResumoMissao, RESUMO_KEY, tetoPontosRecorde } from './objetivoTutorial.js';

// Congeladas (mesma regua dos vocabularios clima/camera):
// importador mutando dica/marco/opcao mudava o menu em silencio.
export const DICAS_MENU = Object.freeze([
  'A camera comeca de cima (top-down): a roda do mouse da zoom e a tecla C alterna para terceira e primeira pessoa.',
  'Pegue o pacote, desca a pe ate o Elevador Lacerda, entregue no Mercado Modelo e volte ao Inicio — o relogio conta.',
  'Atravesse na faixa e espere o sinal de pedestres; os carros cedem a quem ja esta atravessando.',
  'Com ?vehicle=1, chegue perto do carro e aperte E parado para dirigir; E de novo para sair.',
  'M abre o minimapa da rede inteira, B a bussola de marcos e O o objetivo.',
  'H mostra todos os controles; Esc abre a pausa com qualidade, FOV e sensibilidade.',
  'A rede de ruas segue o tracado real da area do jogo (candidata, em prova) — chao sem queda e o gate.',
]);

export function decidirAutostart(entradaBruta = {}) {
  // Getter hostil na entrada nao derruba a decisao (chamada no boot
  // do main): campo ilegivel vale o padrao dele, o sao ao lado vale.
  const entrada = objetoOpcoes(entradaBruta);
  const search = campoOpcoes(entrada, 'search', '');
  const webdriver = campoOpcoes(entrada, 'webdriver', false);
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
  // objetoOpcoes (SSOT telas) com identidade: array/primitivo/
  // proxy revogado nao e snapshot — o Array.isArray cru lancava
  // no revogado e derrubava a tela de recuperacao.
  if (objetoOpcoes(bruto) !== bruto) return null;
  const campo = (objeto, chave) => {
    try { return objeto[chave]; } catch { return undefined; }
  };
  // Texto com o teto do produtor (SSOT bootScreen): snapshot de
  // boot antigo/quebrado com rotulo/detalhe/mensagem de megabytes
  // era escrito cru no painel a cada tick do polling.
  const texto = (valor, teto = DETALHE_BOOT_MAX) => (typeof valor === 'string' && valor
    ? valor.slice(0, teto) : null);
  const status = campo(bruto, 'status');
  const progresso = campo(bruto, 'progresso');
  const erroBruto = campo(bruto, 'erro');
  const erro = objetoOpcoes(erroBruto) === erroBruto
    ? {
      titulo: texto(campo(erroBruto, 'titulo')),
      dica: texto(campo(erroBruto, 'dica')),
      mensagem: texto(campo(erroBruto, 'mensagem'), MENSAGEM_ERRO_BOOT_MAX),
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
  const entrada = objetoOpcoes(entradaBruta);
  const progresso = campoOpcoes(entrada, 'progresso', 0);
  const decorridoMs = campoOpcoes(entrada, 'decorridoMs', 0);
  const semAvancoMs = campoOpcoes(entrada, 'semAvancoMs', 0);
  const atrasado = campoOpcoes(entrada, 'atrasado', false);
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

export function dicaPara(segundosDecorridos, dicasBrutas = DICAS_MENU) {
  // listaOpcoes (SSOT telas): proxy revogado/getter de indice
  // lancava no Array.isArray/leitura crua; item nao-texto
  // imprimia "[object Object]" na dica. Ilegivel vale sem dica.
  const dicas = listaOpcoes(dicasBrutas).filter((dica) => typeof dica === 'string' && dica);
  if (!dicas.length) return '';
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
export const MARCOS_ANUNCIO_BOOT = Object.freeze([0.25, 0.5, 0.75]);
export function decidirAnunciosBoot(entradaBruta = {}) {
  const entrada = objetoOpcoes(entradaBruta);
  const estado = campoOpcoes(entrada, 'estado', '');
  const progressoBruto = campoOpcoes(entrada, 'progresso', 0);
  const atrasado = campoOpcoes(entrada, 'atrasado', false);
  const semAvancoMs = campoOpcoes(entrada, 'semAvancoMs', 0);
  const verboBruto = campoOpcoes(entrada, 'verbo', 'Jogar');
  const jaAnunciados = campoOpcoes(entrada, 'jaAnunciados', []);
  // Fronteira do anunciador (chamado a cada render do menu):
  // jaAnunciados nao-lista lancava no Set (numero) ou iterava os
  // caracteres da string ('erro' nao dedupava e o erro repetia a
  // cada render p/ o leitor de tela); atrasado/progresso coagidos
  // ('false'/'0.8') anunciavam demorando/marco sem o boot declarar;
  // verbo fora do vocabulario imprimia "[object Object]" no anuncio.
  // listaOpcoes: proxy revogado/getter de indice em jaAnunciados
  // lancava no Array.isArray/filter cru a cada render do menu.
  const ja = new Set(listaOpcoes(jaAnunciados)
    .filter((id) => typeof id === 'string'));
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
export const RESUMO_KEY_MENU = RESUMO_KEY; // SSOT objetivoTutorial.js
// Tetos de sanidade do cartao (mesma regra do save, C5): recorde/
// resumo absurdos sao corrupcao, nao progresso — o menu nao exibe
// numero impossivel nem promete Continuar a partir dele. O teto
// generico de 100000 nao bastava: recorde completo de 99999 e
// resumo curto de 935 anunciavam resultado que o produtor nunca
// produz (maximos 1035/310) — teto por modo da SSOT do objetivo
// (tetoPontosRecorde), mesma regua de lerRecorde/textoResumoMissao.
const TETO_DURACAO_MENU_MS = 24 * 60 * 60 * 1000;
// Pontos sao inteiros por construcao (etapas/bonus/penalidades
// inteiros em objetivoTutorial.js): fracionario nao arredonda —
// 0.6 virava recorde de 1 pt ligando o Continuar e 935.6 anunciava
// 936, numero que o escritor nunca gravou (mesma regua do
// resumoSaveMissao/pontosSave). Duracao segue arredondando: o tempo
// ativo acumula float de verdade.
const pontosValidosMenu = (v, completa) => Number.isInteger(v) && v > 0
  && v <= tetoPontosRecorde(completa !== false);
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
function normalizarRecordeMenu(rBruto) {
  // Fotografia protegida campo a campo, uma vez: getter hostil/
  // mutante no recorde direto nao derruba o cartao nem valida um
  // valor e publica outro.
  const r = objetoOpcoes(rBruto);
  const pontosBrutos = campoOpcoes(r, 'pontos', null);
  const completa = campoOpcoes(r, 'completa', undefined);
  const duracaoMs = campoOpcoes(r, 'duracaoMs', null);
  if (!pontosValidosMenu(pontosBrutos, true)
    || (completa !== undefined && completa !== true)) return null;
  const pontos = Math.round(pontosBrutos);
  if (pontos < 1) return null;
  return {
    pontos,
    duracaoMs: duracaoValidaMenu(duracaoMs) ? Math.round(duracaoMs) : null,
  };
}
function normalizarResumoMenu(rBruto) {
  const r = objetoOpcoes(rBruto);
  const pontosBrutos = campoOpcoes(r, 'pontos', null);
  const duracaoMsBruta = campoOpcoes(r, 'duracaoMs', null);
  // Ausente e o parcial declarado (teto da completa, teste abaixo);
  // presente malformado nao e parcial: 'sim'/null/1 caia no teto da
  // completa e saia completa=false, anunciando curta de 935 pts que
  // o produtor nunca produz — a entrada direta furava a regua que o
  // leitor de disco (lerResumoMissao) ja aplica. Ilegivel idem: nao
  // prova ausencia. Lido uma vez, presenca e valor na mesma foto.
  let completaBruta;
  try { completaBruta = 'completa' in r ? r.completa : undefined; }
  catch { return null; }
  if (completaBruta !== undefined && typeof completaBruta !== 'boolean') return null;
  const entregaAtrasadaBruta = campoOpcoes(r, 'entregaAtrasada', null);
  const novoRecordeBruto = campoOpcoes(r, 'novoRecorde', null);
  if (!pontosValidosMenu(pontosBrutos, completaBruta)
    || !duracaoValidaMenu(duracaoMsBruta)) return null;
  const pontos = Math.round(pontosBrutos);
  if (pontos < 1) return null;
  // Flags so booleanas de verdade, sem campo extra vazando p/ o cartao.
  // entregaAtrasada segue a forma do escritor (montarResumo em
  // objetivoTutorial.js): booleano so na missao completa, null na
  // curta/sem avaliacao. Converter null/ausente p/ false fazia o
  // cartao anunciar "entrega no prazo" de resumo completo sem
  // avaliacao nenhuma, e true na curta anunciava entrega atrasada
  // de missao que nem entregou (mesma regua de textoResumoMissao).
  const completa = completaBruta === true;
  return {
    pontos,
    duracaoMs: Math.round(duracaoMsBruta),
    completa,
    entregaAtrasada: completa && typeof entregaAtrasadaBruta === 'boolean'
      ? entregaAtrasadaBruta : null,
    novoRecorde: novoRecordeBruto === true,
  };
}
export function lerRecordeMenu(storage) {
  try {
    return normalizarRecordeMenu(parseJsonStorage(storage?.getItem?.(RECORDE_KEY_MENU)));
  } catch { return null; }
}

// Altura salva so vale na faixa que o produtor grava: o clamp do
// top-down (cameraTopDown.js) prende a altura manual em 24..150 m,
// entao 1 m ou 500 m no disco e corrupcao — o cartao anunciava
// "camera salva a 500 m" e o restore entrava clampado em 150, e
// 0,4 m arredondava p/ altura 0 publicada. Regua unica leitor/
// cartao direto; fora da faixa vale sem altura declarada, o modo
// salvo segue valendo.
const alturaTopDownValidaMenu = (v) => (Number.isFinite(v)
  && v >= 24 && v <= 150 ? Math.round(v) : null);

export function lerCameraSalvaMenu(storage) {
  try {
    const c = parseJsonStorage(storage?.getItem?.(CAMERA_KEY));
    if (!c || typeof c !== 'object' || Array.isArray(c) || !MODOS.includes(c.modo)) return null;
    return { modo: c.modo, alturaTopDown: alturaTopDownValidaMenu(c.alturaTopDown) };
  } catch { return null; }
}

// Rodada 5: opções no menu inicial ligadas aos parâmetros reais.
// Qualidade/FOV/bob/lean/shake/FOV dinâmico vivem no MESMO schema da
// pausa (boas-settings-v1, pauseMenu.js) — uma fonte só, sem divergir
// entre menu inicial e Esc. O modo de câmera vive em bay-camera-v1
// (lane 1), preservando altura/distância salvas ao trocar o modo.
export const OPCOES_CAMERA_MENU = Object.freeze(['bobCorrida', 'leanStrafe', 'shakeColisao', 'fovDinamico',
  'mira', 'trocaOmbro', 'avatarSegueCameraParado']);

// O menu so e dono destes campos do schema da pausa. Gravar/avisar o
// schema inteiro congelava os defaults DELE nos campos que so a
// pausa edita (maxFps/sensibilidade/mudo/mostrarHud): sem save, mexer
// na qualidade gravava maxFps=30 e a pausa, cujos defaults vem do
// manifesto, passava a ler 30 como preferencia salva — e o aviso ao
// ligar sobrescrevia o maxFps do manifesto via setSettings. Campo
// fora do menu so entra no disco se ja estava salvo (preservado);
// ausente continua ausente p/ o default de quem le valer. A mesma
// regua vale DENTRO do menu (como na pausa): mexer so na qualidade
// gravava clima/fov/bob/... nos defaults vigentes, e default futuro
// era ignorado p/ sempre sem o jogador ter mexido neles. So campo
// alterado (incl. alterado cuja escrita anterior falhou) + campo ja
// salvo entra no disco.
const CAMPOS_OPCOES_MENU = ['qualidade', 'clima', 'fov', ...OPCOES_CAMERA_MENU];
const camposOpcoesMenu = (settings) => Object.fromEntries(
  CAMPOS_OPCOES_MENU.map((chave) => [chave, settings[chave]]));
function salvarOpcoesMenu(storage, settings, chavesAlteradas) {
  if (!storagePodeGravar(storage)) return { persistidas: false, settings };
  let texto;
  try { texto = storage.getItem?.(SETTINGS_KEY) ?? null; }
  catch { return { persistidas: false, settings }; } // ilegivel: nao sobrescreve o que nao leu
  let bruto = null;
  try { bruto = parseJsonStorage(texto); } catch { bruto = null; }
  const atual = bruto && typeof bruto === 'object' && !Array.isArray(bruto) ? bruto : {};
  const gravadas = {};
  // Campo da pausa ja salvo so acompanha se valido no dominio do
  // produtor (mesma regua da chave de camera abaixo): valor
  // corrompido/gigante (maxFps objeto, sensibilidade/mudo texto de
  // megabytes) era copiado cru e reescrito a cada mexida no menu
  // p/ sempre, ate a quota recusar e a opcao nunca salvar. Fora da
  // regua vale ausente: a pausa le o default dela, sem o menu
  // congelar default nenhum no lugar.
  if (LIMITES_FPS.includes(atual.maxFps)) gravadas.maxFps = atual.maxFps;
  if (Number.isFinite(atual.sensibilidade)
    && atual.sensibilidade >= 0.3 && atual.sensibilidade <= 2)
    gravadas.sensibilidade = atual.sensibilidade;
  if (typeof atual.mudo === 'boolean') gravadas.mudo = atual.mudo;
  if (typeof atual.mostrarHud === 'boolean') gravadas.mostrarHud = atual.mostrarHud;
  const alteradas = new Set(chavesAlteradas);
  // Outra aba gravando depois da criacao deste menu nao e
  // revertida pela mexida daqui (mesma fusao da pausa): o
  // vigente e foto da criacao, entao campo do menu ja salvo
  // voltava ao valor velho desta aba no disco e no aviso.
  // Campo presente no disco, valido exato no schema e nao
  // alterado nesta mexida e preservado do disco e adotado no
  // vigente devolvido; alterado aqui vence, como o clique mais
  // recente. Presente invalido segue a limpeza de antes (vale
  // o vigente limpo), sem adotar corrupcao.
  const doDisco = normalizeSettings(atual, settings);
  const vigentes = { ...settings };
  for (const chave of CAMPOS_OPCOES_MENU) {
    if (alteradas.has(chave)) {
      gravadas[chave] = settings[chave];
    } else if (Object.hasOwn(atual, chave)
      && Object.is(doDisco[chave], atual[chave])) {
      gravadas[chave] = atual[chave];
      vigentes[chave] = atual[chave];
    } else if (Object.hasOwn(atual, chave)) {
      gravadas[chave] = settings[chave];
    }
  }
  // Ja salvo nao reescreve (mesma regua da camera abaixo): voltar
  // ao valor que ja esta no disco apos uma escrita que falhou por
  // quota reescrevia o identico, falhava de novo e a nota declarava
  // a opcao nao salva com ela no disco.
  if (Object.keys(gravadas).every((chave) => Object.hasOwn(atual, chave)
    && Object.is(atual[chave], gravadas[chave])))
    return { persistidas: true, settings: vigentes };
  return { persistidas: gravarStorageConferido(storage, SETTINGS_KEY,
    JSON.stringify(gravadas)), settings: vigentes };
}

export function salvarCameraModoMenu(storage, modo) {
  if (!MODOS.includes(modo) || !storagePodeGravar(storage)) return false;
  let texto;
  try { texto = storage.getItem?.(CAMERA_KEY) ?? null; }
  catch { return false; } // ilegivel: nao sobrescreve o que nao leu
  let bruto = null;
  // JSON corrompido na chave nao pode travar o salvar p/ sempre: o
  // leitor ja o trata como ausente, entao a base e vazia e o modo
  // novo sobrescreve a corrupcao (como array/primitivo abaixo).
  try { bruto = parseJsonStorage(texto); } catch { bruto = null; }
  // So objeto plano preserva altura/distancia/lado; primitivo ou
  // array corrompido nao vira spread de indices na chave nova.
  // Preserva so os campos conhecidos e validos, nao o objeto
  // inteiro: campo desconhecido gigante/corrompido na chave era
  // reescrito a cada troca de modo p/ sempre (sonda: 100 KB de
  // lixo sobreviviam ao salvar), ate a quota recusar a escrita e
  // o modo nunca salvar. Altura na faixa do produtor (mesma
  // regua do leitor, valor exato), distancia no dominio do
  // parametro da camera (0..100 m) e lado so +-1.
  const atual = bruto && typeof bruto === 'object' && !Array.isArray(bruto) ? bruto : {};
  const preservado = {};
  if (Number.isFinite(atual.alturaTopDown)
    && atual.alturaTopDown >= 24 && atual.alturaTopDown <= 150)
    preservado.alturaTopDown = atual.alturaTopDown;
  if (Number.isFinite(atual.distanciaTp)
    && atual.distanciaTp >= 0 && atual.distanciaTp <= 100)
    preservado.distanciaTp = atual.distanciaTp;
  if (atual.ladoOmbro === 1 || atual.ladoOmbro === -1)
    preservado.ladoOmbro = atual.ladoOmbro;
  // Modo ja salvo nao reescreve (mesma regua sem-mudanca das
  // settings): reescrever o mesmo valor com o storage cheio
  // devolvia false e a nota declarava a camera nao salva com ela
  // ja no disco (ex.: adocao da fila pre-menu com o modo vigente).
  if (atual.modo === modo) return true;
  return gravarStorageConferido(storage, CAMERA_KEY,
    JSON.stringify({ ...preservado, modo }));
}

export function formatarTempoMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function lerResumoMenu(storage) {
  // O disco passa pela regua unica do escritor (lerResumoMissao,
  // objetivoTutorial.js): shape E coerencia dos componentes. So o
  // teto generico do cartao aceitava resumo fabricado que o
  // objetivo rejeita — 99999 pts com novoRecorde, ou 935 pts com
  // completa malformada virando curta impossivel — e o menu
  // anunciava "Ultima missao" que montarResumo nunca produz.
  // normalizarResumoMenu segue projetando o cartao (e valendo p/
  // a entrada direta ja normalizada de resumoMissaoMenu).
  return normalizarResumoMenu(lerResumoMissao(storage));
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
  const entrada = objetoOpcoes(entradaBruta);
  const recordeBruto = campoOpcoes(entrada, 'recorde', null);
  const camera = campoOpcoes(entrada, 'camera', null);
  const save = campoOpcoes(entrada, 'save', null);
  const missaoCompleta = campoOpcoes(entrada, 'missaoCompleta', null);
  const resumoBruto = campoOpcoes(entrada, 'resumo', null);
  const pontosSave = campoOpcoes(entrada, 'pontosSave', null);
  const saveDescartado = campoOpcoes(entrada, 'saveDescartado', null);
  const cameraTravada = campoOpcoes(entrada, 'cameraTravada', null);
  // Camera direta fotografada uma vez e protegida: getter hostil em
  // modo/altura vale sem camera salva, sem derrubar o cartao.
  const cameraObj = objetoOpcoes(camera);
  const cameraModo = campoOpcoes(cameraObj, 'modo', null);
  const cameraAltura = campoOpcoes(cameraObj, 'alturaTopDown', null);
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
    // Identidade via objetoOpcoes: proxy revogado lancava no
    // Array.isArray cru em vez de valer sem descarte declarado.
    if (objetoOpcoes(saveDescartado) !== saveDescartado) return null;
    let motivo; let chaveLimpa;
    try {
      motivo = saveDescartado.motivo;
      chaveLimpa = saveDescartado.chaveLimpa;
    } catch { return null; }
    return ['json-invalido', 'schema-invalido'].includes(motivo)
      ? { motivo, chaveLimpa: chaveLimpa === true } : null;
  })();
  const pontosSaveNorm = Number.isInteger(pontosSave)
    && pontosSave >= 0 && pontosSave <= tetoPontosRecorde(true)
    ? pontosSave : null;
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
    // do leitor (faixa do produtor, 24-150 m), sem Infinity/
    // negativo nem altura impossivel no cartao.
    // Camera travada pela URL e o modo de entrada desta sessao, nao
    // o salvo: o cartao declara a trava em vez de prometer o salvo.
    cameraTexto: MODOS.includes(cameraTravada)
      ? `Câmera fixada pela URL nesta sessão: ${ROTULOS_MODO_CAMERA[cameraTravada]} (tecla C alterna ao jogar).`
      : MODOS.includes(cameraModo)
        ? `Câmera salva: ${ROTULOS_MODO_CAMERA[cameraModo]}${cameraModo === 'top-down' && alturaTopDownValidaMenu(cameraAltura) !== null ? ` a ${alturaTopDownValidaMenu(cameraAltura)} m` : ''} (tecla C alterna).`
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
  // Cada campo lido uma vez e protegido (regua objetoOpcoes/
  // campoOpcoes do dialogoFoco, SSOT das telas): getter hostil nas
  // opcoes derrubava a criacao do menu na leitura crua, e campo
  // mutante (climaTravado/cameraTravada lidos 3x) validava um valor
  // e usava outro. Ilegivel vale o padrao declarado do campo (aqui
  // undefined, p/ as travas derivarem da URL como omitidas).
  const opcoes = objetoOpcoes(opcoesBrutas);
  const campo = (chave) => campoOpcoes(opcoes, chave, undefined);
  const timerBruto = campo('timer');
  const relogioMsBruto = campo('relogioMs');
  const timerMsBruto = campo('timerMs');
  const agoraPerfBruto = campo('agoraPerf');
  const timerLigado = timerBruto === undefined || timerBruto === true;
  const periodoValido = (valor, padrao) => (typeof valor === 'number'
    && Number.isFinite(valor) && valor > 0 && valor <= 2 ** 31 - 1 ? valor : padrao);
  const relogio = criarRelogioSeguro(campo('agora'), () => Date.now());
  const agora = () => relogio() ?? 0;
  const boot = campo('boot') ?? null;
  const searchSessao = campo('search') ?? globalThis.location?.search ?? '';
  const decisao = decidirAutostart({
    search: searchSessao,
    webdriver: campo('webdriver') ?? Boolean(globalThis.navigator?.webdriver),
  });
  // T0 do shim inline e entrada nao confiavel como o registro
  // pre-menu (watchdog/emMs ja passam pela regua de finito): o
  // valor cru entrava no estado e o snapshot subtraia dele —
  // Object.create(null) lancava TypeError no snapshot() e string
  // publicava tempoVisivelAteInterativoMs NaN. So performance.now
  // de verdade (finito, >= 0) vale; resto e sem T0 declarado.
  let menuVisivelEmMs = null;
  try {
    const t0Menu = globalThis.__ALL_SAINTS_MENU_T0__;
    menuVisivelEmMs = Number.isFinite(t0Menu) && t0Menu >= 0 ? t0Menu : null;
  } catch { menuVisivelEmMs = null; }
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
    menuVisivelEmMs,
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
    campo('storage') ?? (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })(),
    decisao.autostart);
  const leituraSave = lerSaveMissaoDetalhado(storage);
  let saveMissao = leituraSave.save;
  // Save presente mas ilegivel: declara no cartao e limpa a chave
  // (nunca em autostart: automacao nao muta o perfil) (C5).
  let saveDescartado = leituraSave.descartado
    ? { motivo: leituraSave.motivo,
        chaveLimpa: !decisao.autostart && limparSaveMissao(storage) }
    : null;
  let missaoCompleta = null;
  let pontosSaveMenu = null;
  let recomecarFalhou = false;
  // Recomecar explicito nesta aba vence a releitura do disco no
  // entrar: outra aba gravando depois nao desfaz o clique daqui.
  let recomecouNestaAba = false;
  // Rodada 5: opções vigentes lidas do mesmo storage da pausa/câmera.
  let opcoesMenu = loadSettings(storage);
  let cameraModoMenu = lerCameraSalvaMenu(storage)?.modo ?? 'top-down';
  // Travas da URL (#5 clima/vida; camera idem): seletor desabilita
  // com motivo na nota e mudarOpcao nao salva divergencia em
  // silencio. Sem trava explicita, deriva da URL da sessao: quem
  // cria sem passar nada (main) nao reabre o seletor numa sessao
  // ?clima=/?vida=0/?camera=/?topdown=0.
  const travaUrl = travaClimaVidaDaUrl(searchSessao);
  const climaTravadoBruto = campo('climaTravado');
  const climaTravado = climaTravadoBruto === undefined
    ? travaUrl.climaTravado
    : (climaValido(climaTravadoBruto) ? climaTravadoBruto : null);
  // Explicita so liga se for true de verdade (mesma regua da pausa):
  // 'false'/0/null coagidos ligavam a vida no snapshot e sumiam com
  // o aviso "sem vida visual" da nota, divergindo do Esc.
  const vidaLigadaBruta = campo('vidaLigada');
  const vidaLigada = vidaLigadaBruta === undefined
    ? travaUrl.vidaLigada : vidaLigadaBruta === true;
  const cameraTravadaBruta = campo('cameraTravada');
  const cameraTravada = cameraTravadaBruta === undefined
    ? travaCameraDaUrl(searchSessao, cameraModoMenu)
    : (MODOS.includes(cameraTravadaBruta) ? cameraTravadaBruta : null);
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
  // Persistencia e por chave: settings (boas-settings-v1) e camera
  // (bay-camera-v1) gravam separado e uma pode falhar sem a outra
  // (quota/leitura quebrada numa so). Flag unica sobrescrita a cada
  // mudanca escondia a falha: camera nao gravada + qualidade
  // gravada voltava a prometer "fica salvo" com a camera so na
  // sessao (e o inverso idem). So as duas de pe prometem salvo.
  let settingsPersistidas = storagePodeGravar(storage);
  let cameraPersistida = storagePodeGravar(storage);
  // Campo alterado cuja escrita falhou (quota) continua pendente:
  // a proxima escrita que der certo grava ele junto, senao a flag
  // voltava a prometer "fica salvo" com o campo so na sessao.
  const chavesOpcoesNaoSalvas = new Set();
  const opcoesPersistidas = () => settingsPersistidas && cameraPersistida;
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
  const onJogarBruto = campo('onJogar');
  let aoEntrar = typeof onJogarBruto === 'function' ? onJogarBruto : null;
  const onOpcoesBruto = campo('onOpcoes');
  let aplicarOpcoes = typeof onOpcoesBruto === 'function' ? onOpcoesBruto : null;
  // Retry so vale funcao de verdade: onRetry 'false'/1 (truthy) era
  // chamado cru no clique e lancava TypeError, matando o "Tentar
  // de novo" do painel de erro. Malformado cai no reload padrao,
  // como omitido (mesma regua do bootScreen).
  const onRetryBruto = campo('onRetry');
  const aoRetry = typeof onRetryBruto === 'function'
    ? onRetryBruto : () => globalThis.location?.reload?.();

  // Consulta protegida (SSOT dialogoFoco): querySelector nao-funcao/
  // hostil/que lanca e filho primitivo valem ausente — Jogar assim
  // cai no erro declarado de markup abaixo, filho opcional assim
  // nao derruba o render na escrita de hidden/value/textContent.
  const q = (sel) => consultarElemento(elemento, sel);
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
    escreverCampo(el.missaoObjetivo, 'textContent', missao.objetivo);
    escreverCampo(el.missaoRecorde, 'textContent', missao.recordeTexto);
    if (el.missaoNota) {
      escreverCampo(el.missaoNota, 'textContent', [
        estado.erroEntrada
          ? `Não foi possível entrar: ${estado.erroEntrada} Tente de novo.`
          : null,
        recomecarFalhou
          ? 'Não foi possível apagar o save neste navegador — Continuar ainda retoma a missão salva.'
          : null,
        missao.nota, missao.cameraTexto].filter(Boolean).join(' '));
    }
    escreverCampo(el.recomecar, 'hidden', !saveMissao);
  }
  renderCartaoMissao();
  // Créditos: conteúdo vem da fonte única (creditosCore.mjs, a mesma
  // da ajuda e do CREDITS.txt) — nenhum texto duplicado no markup;
  // o index só traz o esqueleto do painel p/ pintar cedo.
  escreverCampo(el.creditosConteudo, 'innerHTML', creditosHtml());

  // Rodada 7: adota o estado do shim pre-interativo (se houve). Painel
  // que o jogador abriu antes do modulo continua aberto (renderOpcoes
  // nao fecha na cara dele); fila/opcoes sao aplicadas mais abaixo,
  // depois de mudarOpcao existir.
  // O global do shim e entrada nao confiavel p/ a adocao: primitivo/
  // array nao e o registro do pre-interativo e nao pode derrubar a
  // criacao do menu (fila/opcoes malformadas sao tratadas abaixo).
  // Cada campo do registro e fotografado uma vez e protegido (regua
  // campoOpcoes, SSOT das telas): getter hostil em watchdog/emMs/
  // painel/fila derrubava a criacao na leitura crua, e painelAberto
  // mutante era lido 5x — validava um painel, abria outro e o
  // snapshot declarava um terceiro. Ilegivel vale ausente, sem
  // apagar os campos sãos ao lado.
  const preMenuBruto = campo('preMenu') ?? globalThis.__ALL_SAINTS_MENU_PRE__ ?? null;
  let preMenuObj = null;
  try {
    preMenuObj = preMenuBruto && typeof preMenuBruto === 'object'
      && !Array.isArray(preMenuBruto) ? preMenuBruto : null;
  } catch { preMenuObj = null; } // proxy revogado: sem registro adotavel
  const preMenu = preMenuObj ? {
    watchdogPrazoMs: campoOpcoes(preMenuObj, 'watchdogPrazoMs', null),
    watchdogDisparouEmMs: campoOpcoes(preMenuObj, 'watchdogDisparouEmMs', null),
    emMs: campoOpcoes(preMenuObj, 'emMs', null),
    painelAberto: campoOpcoes(preMenuObj, 'painelAberto', null),
    opcoes: campoOpcoes(preMenuObj, 'opcoes', null),
    fila: campoOpcoes(preMenuObj, 'fila', null),
    watchdogTimer: campoOpcoes(preMenuObj, 'watchdogTimer', null),
  } : null;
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
      escreverCampo(el.controlesPainel, 'hidden', !controlesAbertos);
      definirAtributo(el.controles, 'aria-expanded', String(controlesAbertos));
      escreverCampo(el.creditosPainel, 'hidden', !creditosAbertos);
      definirAtributo(el.creditos, 'aria-expanded', String(creditosAbertos));
    }
  }

  // Recriar a tela (HMR/dispose) reaproveita o DOM: painel de
  // controles/creditos aberto pela instancia anterior seguia
  // visivel com aria-expanded=true, mas o estado novo nascia
  // painelAberto=null — snapshot mentindo, dois paineis abertos e
  // Esc sem fechar o velho. Sincroniza com o estado adotado (o de
  // opcoes ja sincroniza no renderOpcoes abaixo).
  escreverCampo(el.controlesPainel, 'hidden', !controlesAbertos);
  definirAtributo(el.controles, 'aria-expanded', String(controlesAbertos));
  escreverCampo(el.creditosPainel, 'hidden', !creditosAbertos);
  definirAtributo(el.creditos, 'aria-expanded', String(creditosAbertos));

  function renderOpcoes() {
    escreverCampo(el.opcoesPainel, 'hidden', !opcoesAbertas);
    definirAtributo(el.opcoes, 'aria-expanded', String(opcoesAbertas));
    escreverCampo(el.opcaoQualidade, 'value', opcoesMenu.qualidade);
    if (el.opcaoCamera) {
      escreverCampo(el.opcaoCamera, 'value', cameraTravada ?? cameraModoMenu);
      escreverCampo(el.opcaoCamera, 'disabled', Boolean(cameraTravada));
    }
    if (el.opcaoClima) {
      escreverCampo(el.opcaoClima, 'value', climaTravado ?? opcoesMenu.clima);
      escreverCampo(el.opcaoClima, 'disabled', Boolean(climaTravado));
    }
    escreverCampo(el.opcaoFov, 'value', String(opcoesMenu.fov));
    escreverCampo(el.opcaoFovSaida, 'textContent', `${opcoesMenu.fov}°`);
    // Idem pausa: sem aria-valuetext o leitor anuncia o value cru
    // (68, sem unidade) em vez do rotulo visivel.
    definirAtributo(el.opcaoFov, 'aria-valuetext', `${opcoesMenu.fov} graus`);
    for (const chave of OPCOES_CAMERA_MENU) {
      const caixa = el.opcaoChecks?.[chave];
      escreverCampo(caixa, 'checked', Boolean(opcoesMenu[chave]));
    }
    if (el.opcoesNota) {
      // A nota e aria-live: montar o texto inteiro e so escrever
      // quando muda. Atribuir base + sufixos a cada render (ex.:
      // arrastar o FOV) mutava a regiao live 3x por input com o
      // mesmo texto final, anunciando a nota em loop p/ leitor de
      // tela — mesma regra do setTexto do render principal.
      let nota = estado.autostart
        ? 'Automação (autostart): vale nesta sessão, nada é salvo.'
        : !settingsPersistidas && !cameraPersistida
        ? 'Sem storage neste navegador: vale nesta sessão, não fica salvo.'
        : !opcoesPersistidas()
        ? 'Parte das opções não ficou salva neste navegador: vale nesta sessão.'
        : aplicarOpcoes
          ? 'Vale na hora e fica salvo neste navegador (mesmas opções do Esc).'
          : 'Salvo neste navegador; aplica quando o mundo terminar de carregar.';
      if (climaTravado) nota +=
        ` Clima fixado pela URL nesta sessão (?clima=${climaTravado}).`;
      if (cameraTravada) nota +=
        ' Câmera fixada pela URL nesta sessão (?camera=/?topdown=0).';
      if (!vidaLigada) nota +=
        ' Sem vida visual nesta sessão (?vida=0): clima só afeta o áudio.';
      if (campoEvento(el.opcoesNota, 'textContent') !== nota) escreverCampo(el.opcoesNota, 'textContent', nota);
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
      cameraPersistida = salvarCameraModoMenu(storage, valor);
      missao = montarResumoMenu();
      renderCartaoMissao();
    } else {
      const anterior = opcoesMenu[chave];
      opcoesMenu = normalizeSettings({ ...opcoesMenu, [chave]: valor });
      // Sem mudanca de verdade nao escreve (mesma regua da pausa):
      // change repetido/valor invalido que cai no vigente nao
      // congela default nenhum no disco.
      if (opcoesMenu[chave] !== anterior) {
        chavesOpcoesNaoSalvas.add(chave);
        const salva = salvarOpcoesMenu(
          storage, opcoesMenu, chavesOpcoesNaoSalvas);
        settingsPersistidas = salva.persistidas;
        opcoesMenu = salva.settings;
        if (settingsPersistidas) chavesOpcoesNaoSalvas.clear();
      }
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
    // objetoOpcoes: opcoes revogado lancava no Array.isArray cru
    // e derrubava a criacao; ilegivel vale sem opcao adotavel.
    const opcoesPre = objetoOpcoes(preMenu.opcoes);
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
    // Chaves na ordem em que o jogador mexeu, valor lido uma vez e
    // protegido: getter hostil numa opcao (Object.entries lia cru)
    // derrubava a criacao e apagava as opcoes sãs ao lado; ilegivel
    // vale ausente e nao reseta a preferencia salva.
    let chavesOpcoesPre = [];
    try { chavesOpcoesPre = Object.keys(opcoesPre); } catch { chavesOpcoesPre = []; }
    for (const chave of chavesOpcoesPre) {
      if (!chavesPre.includes(chave)) continue;
      const valor = campoOpcoes(opcoesPre, chave, undefined);
      if (!valorPreValido(chave, valor)) continue;
      // So declara aplicada a opcao que entrou de verdade: opcao
      // travada pela URL era ignorada mas constava como aplicada.
      if (mudarOpcao(chave, valor)) estado.filaPreMenuAplicada.push(`opcao:${chave}`);
    }
    // Fila ilegivel (getter de indice/proxy) vale sem clique, nao
    // derruba a adocao das opcoes ja aplicadas acima.
    const clicouPre = listaOpcoes(preMenu.fila).includes('jogar');
    if (clicouPre) {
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
      // Snapshot e fotografia (mesma regua do boot): eta/save/
      // saveDescartado crus eram os objetos vivos do menu — quem
      // consome o snapshot (smoke/diagnostico) mutando o recebido
      // envenenava o snapshot seguinte e o cartao (motivo de
      // descarte mutado sumia da nota no proximo montarResumoMenu).
      // Os tres sao planos (primitivos), copia rasa basta.
      eta: estado.eta ? { ...estado.eta } : null,
      tempoNoMenuMs: Math.max(0, (estado.entrouEm ?? agora()) - estado.iniciadoEm),
      opcoes: {
        painelAberto: opcoesAbertas,
        aplicadas: Boolean(aplicarOpcoes),
        persistidas: opcoesPersistidas(),
        cameraModo: cameraTravada ?? cameraModoMenu, cameraTravada, climaTravado, vidaLigada,
        settings: camposOpcoesMenu(opcoesMenu),
      },
      missao: {
        objetivo: missao.objetivo,
        missaoCompleta,
        continuar: missao.continuar,
        modoEntrada: estado.modoEntrada,
        save: missao.save ? { ...missao.save } : null,
        saveDescartado: saveDescartado ? { ...saveDescartado } : null,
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
    // assinar lido uma vez e protegido: getter hostil no boot
    // lancava no typeof fora do try e derrubava a criacao do menu,
    // furando o fallback polling que assinar-que-lanca ja tinha.
    let assinarBoot = null;
    try { assinarBoot = boot?.assinar; } catch { assinarBoot = null; }
    if (typeof assinarBoot === 'function') {
      try {
        const cancelar = assinarBoot.call(boot, (snap) => atualizar(snap ?? undefined));
        if (typeof cancelar === 'function') {
          cancelarAssinatura = cancelar;
          estado.fonteProgresso = 'assinar';
        }
      } catch { cancelarAssinatura = null; }
    }
    if (estado.estado !== 'jogando'
      && timerLigado && typeof setInterval === 'function') {
      timer = estado.fonteProgresso === 'assinar'
        ? setInterval(() => { if (estado.estado !== 'jogando') render(ultimoBootSnap); }, periodoValido(relogioMsBruto, 1000))
        : setInterval(() => atualizar(), periodoValido(timerMsBruto, 200));
      timer?.unref?.();
    }
  }

  function reverterEntrada(error) {
    // Mesmo teto da mensagem de erro do boot (SSOT bootScreen):
    // erro de entrada com payload gigante ecoava inteiro no
    // snapshot, no cartao e no anuncio ao leitor de tela.
    estado.erroEntrada = mensagemDeErro(error).slice(0, MENSAGEM_ERRO_BOOT_MAX);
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
    escreverCampo(elemento, 'hidden', false);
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
      escreverCampo(el.anuncio, 'textContent', ''); escreverCampo(el.anuncio, 'textContent', texto);
    }
  }

  function entrar() {
    if (estado.estado === 'jogando' && estado.entrouEm != null) return snapshot();
    // O save lido na criacao envelhece com o menu aberto: outra
    // aba/sessao avancando (ou recomecando e limpando a chave)
    // depois era ignorada e o Continuar restaurava a foto velha —
    // o autosave seguinte apagava o progresso dela, ou ressuscitava
    // save ja apagado. Rele o disco no clique (mesma fusao da
    // pausa/recorde): fresco valido adota, ausente provado vale
    // novo, presente-invalido descarta declarado como na criacao.
    // Storage ilegivel nao prova ausencia: vale a foto ja lida.
    // Autostart nao entra por aqui nem muta o perfil; recomecar
    // explicito nesta aba nao e desfeito pela releitura.
    if (!estado.autostart && !recomecouNestaAba) {
      const leitura = lerSaveMissaoDetalhado(storage);
      if (leitura.motivo !== 'storage-ilegivel'
        && JSON.stringify(leitura.save) !== JSON.stringify(saveMissao)) {
        saveMissao = leitura.save;
        estado.modoEntrada = saveMissao ? 'continuar' : 'novo';
        // Pontos recalculados eram do save velho: sem recalculo
        // novo, o cartao nao promete numero do progresso trocado.
        pontosSaveMenu = null;
        saveDescartado = leitura.descartado
          ? { motivo: leitura.motivo, chaveLimpa: limparSaveMissao(storage) }
          : null;
        missao = montarResumoMenu();
      }
    }
    estado.estado = 'jogando';
    estado.entrouEm = agora();
    estado.erroEntrada = null;
    pararTimer();
    mexerClasse(elemento, 'add', 'menu-oculto');
    escreverCampo(elemento, 'hidden', true);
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
    if (elm && campoEvento(elm, 'textContent') !== texto) escreverCampo(elm, 'textContent', texto);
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
      escreverCampo(el.anuncio, 'textContent', ''); escreverCampo(el.anuncio, 'textContent', texto);
    }
  }

  function render(bootSnapBruto) {
    const bootSnap = normalizarBootSnap(bootSnapBruto);
    const pct = Math.round((estado.progresso ?? 0) * 100);
    const segundos = Math.max(0, Math.round((agora() - estado.iniciadoEm) / 1000));
    escreverCampo(campoEvento(el.barraFill, 'style'), 'width', `${pct}%`);
    if (ultimoPctBarra !== pct) { ultimoPctBarra = pct; definirAtributo(el.barra, 'aria-valuenow', String(pct)); }
    setTexto(el.estadoRotulo, estado.estado);
    if (estado.estado === 'erro') {
      escreverCampo(el.erro, 'hidden', false);
      escreverCampo(el.progressoBox, 'hidden', true);
      setTexto(el.erroTitulo, bootSnap?.erro?.titulo ?? 'Falha ao carregar');
      setTexto(el.erroDica, bootSnap?.erro?.dica ?? 'Veja o console do navegador e tente de novo.');
      // O detalhe completo tambem vive no #loading do bootScreen, mas
      // o menu (z15, arte opaca) cobre o #loading (z10): sem espelhar
      // etapa/mensagem aqui, a dica "veja a etapa e a mensagem abaixo"
      // apontava p/ nada visivel (teste real 17/12 23:46 no PC).
      const rotuloEtapa = bootSnap?.rotulo ?? bootSnap?.etapa ?? null;
      const textoEtapa = rotuloEtapa
        ? `Parou em: ${rotuloEtapa}${bootSnap?.detalhe ? ` · ${bootSnap.detalhe}` : ''}` : '';
      if (el.erroEtapa) { escreverCampo(el.erroEtapa, 'hidden', !textoEtapa); setTexto(el.erroEtapa, textoEtapa); }
      const textoMensagem = String(bootSnap?.erro?.mensagem ?? '');
      if (el.erroMensagem) { escreverCampo(el.erroMensagem, 'hidden', !textoMensagem); setTexto(el.erroMensagem, textoMensagem); }
      // Captura antes de desabilitar: no DOM real, desabilitar o
      // Jogar focado derruba o foco p/ o body na hora, e body tambem
      // e onde o foco fica com painel aberto apos clique no fundo
      // dele — sem distinguir, o erro roubava o foco p/ o retry de
      // quem estava no painel (Espaco seguinte recarregava a pagina).
      const ativoErro = elementoAtivo(elemento);
      if (el.jogar) { escreverCampo(el.jogar, 'disabled', true); setTexto(el.jogar, 'Não foi possível carregar'); }
      // Desabilitar o Jogar focado (pronto focou nele; contexto
      // perdido vira erro) derruba o foco p/ o body e o retry, unica
      // acao do painel, nao recebia foco nenhum. Move p/ o retry uma
      // vez por episodio de erro, sem roubar de quem esta num painel:
      // painel aberto so cede se o foco estava no proprio Jogar.
      if (!focouRetryErro && (!ativoErro
        || ativoErro === campoEvento(documentoElemento(elemento), 'body') || ativoErro === el.jogar)
        && !(estado.painelAberto && ativoErro !== el.jogar)) {
        focouRetryErro = true;
        estado.focoAtual = 'retry';
        focarElemento(el.retry);
      }
      anunciarMarcos(bootSnap);
      return;
    }
    focouRetryErro = false;
    escreverCampo(el.erro, 'hidden', true);
    escreverCampo(el.progressoBox, 'hidden', false);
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
      escreverCampo(el.jogar, 'disabled', false);
      const verbo = missao.continuar ? 'Continuar' : 'Jogar';
      setTexto(el.jogar, estado.estado === 'menu-pronto'
        ? verbo
        : estado.estado === 'aguardando'
          ? `Preparando a cidade… ${pct}%`
          : `${verbo} · ${pct}%`);
      escreverCampo(el.jogar, 'title', saveMissao
        ? 'Retoma a missão na etapa e na posição salvas'
        : missao.continuar
          ? 'Entra pelo início do corredor; recorde e câmera salvos'
          : 'Entrar no jogo');
    }
    // Recuperou (contexto restaurado) com o foco no retry: o painel
    // some e o foco caia no body, e o focouJogar ja gasto nao
    // devolvia. Foco no retry volta p/ o Jogar ja reabilitado acima.
    if (!estado.autostart && estado.estado !== 'jogando'
      && elementoAtivo(elemento) === el.retry && el.jogar) {
      focouJogar = true;
      estado.focoAtual = 'jogar';
      focarElemento(el.jogar);
    }
    if (el.opcoes) {
      // Rodada 5: painel próprio, disponível já durante o carregamento
      // (persiste na hora; o main aplica ao ligar, sem esperar o Jogar).
      escreverCampo(el.opcoes, 'disabled', false);
      escreverCampo(el.opcoes, 'title', 'Qualidade, câmera e movimento da câmera');
    }
    if (estado.estado === 'menu-pronto' && !focouJogar && !estado.clicouJogar) {
      // Rodada 6: nao roubar o foco de quem esta ajustando opcoes/
      // controles pelo teclado quando o mundo fica pronto. Painel
      // aberto conta como ocupado mesmo com o foco no body (clique
      // no fundo do painel): sem isso o pronto focava o Jogar por
      // cima do painel e o Espaco seguinte entrava no jogo.
      const ativo = elementoAtivo(elemento);
      const ocupado = (estado.painelAberto && ativo !== el.jogar)
        || (ativo && ativo !== campoEvento(documentoElemento(elemento), 'body') && ativo !== el.jogar);
      if (!ocupado) {
        focouJogar = true;
        estado.focoAtual = 'jogar';
        focarElemento(el.jogar);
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
    const tinhaFoco = elementoAtivo(elemento) === el.recomecar;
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
    recomecouNestaAba = true;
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
    focarElemento(alvo);
  }
  function fecharPaineis(devolverFoco = false) {
    const estava = estado.painelAberto;
    opcoesAbertas = false;
    controlesAbertos = false;
    creditosAbertos = false;
    escreverCampo(el.controlesPainel, 'hidden', true);
    definirAtributo(el.controles, 'aria-expanded', 'false');
    escreverCampo(el.creditosPainel, 'hidden', true);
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
    escreverCampo(el.controlesPainel, 'hidden', false);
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
  const documentoMenu = documentoElemento(elemento);
  const alvoTecla = typeof campoEvento(documentoMenu, 'addEventListener') === 'function'
    ? documentoMenu : elemento;
  ouvir(alvoTecla, 'keydown', (e) => {
    // Jogando/autostart o menu esta oculto, mas o foco pode ter
    // ficado num botao dele: sem esta guarda, seta (olhar no jogo)
    // navegava entre acoes invisiveis e o Esc de um painel que
    // ficou aberto ao entrar era consumido aqui, sem chegar a pausa.
    if (estado.estado === 'jogando' || estado.autostart
      || campoEvento(elemento, 'hidden') === true) return;
    // Atalho com modificador e do navegador/SO (Alt+seta volta/
    // avanca, Ctrl+Home/End, Ctrl+Tab): sem esta guarda o menu
    // consumia o evento e movia o foco entre as acoes (mesma regra
    // da pausa/ajuda). Shift segue valendo (Shift+Tab do trap).
    // Campos fotografados uma vez e protegidos, flag so booleana
    // de verdade (regua campoEvento, SSOT das telas): getter hostil
    // em modificador/key/code/target derrubava o handler, e
    // ctrlKey:'false' (truthy) engolia Tab/Esc/seta do menu —
    // mesma fronteira ja fechada na pausa/ajuda.
    if (campoEvento(e, 'ctrlKey') === true || campoEvento(e, 'metaKey') === true
      || campoEvento(e, 'altKey') === true) return;
    const tecla = campoEvento(e, 'key');
    const codigo = campoEvento(e, 'code');
    // Menu inicial e dialogo modal sobre o HUD: sem prender o Tab,
    // ele escapava do ultimo controle do menu p/ Jogar/Reiniciar/
    // Ajuda/Pausa atras do overlay (ativaveis sem ver). Mesma regra
    // unica da pausa/ajuda (dialogoFoco.js).
    if (tecla === 'Tab' || codigo === 'Tab') {
      prenderTabDialogo(elemento, e);
      return;
    }
    if (tecla === 'Escape' || codigo === 'Escape') {
      if (!estado.painelAberto) return; // sem painel, Esc e do jogo/pausa
      impedirEvento(e);
      impedirEvento(e, 'stopPropagation');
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
    const passo = tecla === 'ArrowDown' || tecla === 'ArrowRight' ? 1
      : tecla === 'ArrowUp' || tecla === 'ArrowLeft' ? -1 : 0;
    const home = tecla === 'Home'; const end = tecla === 'End';
    if (!passo && !home && !end) return;
    // Retry so entra em erro: ele mora no painel [hidden] do erro e
    // o hidden proprio segue false fora dele — incluir sempre
    // focava acao invisivel no ciclo normal. Fora da lista, a seta
    // no retry (foco inicial do erro, unica acao primaria com o
    // Jogar desabilitado) era morta e o ciclo/End pulavam ele.
    // Shim pre-interativo do index.html idem (painel de erro visivel).
    const acoes = [[el.jogar, 'jogar'], [el.recomecar, 'recomecar'],
      [el.controles, 'controles'], [el.opcoes, 'opcoes'], [el.creditos, 'creditos'],
      ...(estado.estado === 'erro' ? [[el.retry, 'retry']] : [])]
      .filter(([b]) => b && campoEvento(b, 'hidden') !== true && campoEvento(b, 'disabled') !== true);
    const documento = campoEvento(elemento, 'ownerDocument');
    const ativo = documento === CAMPO_ILEGIVEL ? null
      : campoEvento(documento, 'activeElement');
    const alvoTeclaEvento = campoEvento(e, 'target');
    const atual = (ativo === CAMPO_ILEGIVEL ? null : ativo)
      ?? (alvoTeclaEvento === CAMPO_ILEGIVEL ? null : alvoTeclaEvento) ?? null;
    const i = acoes.findIndex(([b]) => b === atual);
    if (i < 0) return;
    impedirEvento(e);
    const n = home ? 0 : end ? acoes.length - 1 : (i + passo + acoes.length) % acoes.length;
    focar(acoes[n][0], acoes[n][1]);
  });
  ouvir(el.creditos, 'click', () => {
    if (!el.creditosPainel) return;
    if (creditosAbertos) { fecharPaineis(true); return; }
    fecharPaineis();
    creditosAbertos = true;
    escreverCampo(el.creditosPainel, 'hidden', false);
    definirAtributo(el.creditos, 'aria-expanded', 'true');
    estado.painelAberto = 'creditos';
    focar(el.creditosPainel, 'creditos-painel');
  });
  // Alvo/valor fotografados uma vez e protegidos (regua
  // campoEvento, SSOT das telas): getter hostil em target/value/
  // checked derrubava o change em vez de valer sem mudanca, e
  // checked:'false' (truthy, via Boolean) ligava a opcao sem
  // marcar — mesma fronteira do mudo da pausa. Alvo ausente segue
  // caindo no valor do proprio controle, como antes.
  const valorEvento = (e, controle, campo) => {
    const alvo = campoEvento(e, 'target');
    if (alvo === CAMPO_ILEGIVEL) return CAMPO_ILEGIVEL;
    const valor = campoEvento(alvo ?? controle, campo);
    return valor == null && alvo ? campoEvento(controle, campo) : valor;
  };
  const aoMudarOpcao = (chave, controle, campo = 'value') => (e) => {
    const valor = valorEvento(e, controle, campo);
    if (valor === CAMPO_ILEGIVEL) return; // ilegivel: sem mudanca declarada
    mudarOpcao(chave, campo === 'checked' ? valor === true : valor);
  };
  ouvir(el.opcaoQualidade, 'change', aoMudarOpcao('qualidade', el.opcaoQualidade));
  ouvir(el.opcaoCamera, 'change', aoMudarOpcao('cameraModo', el.opcaoCamera));
  ouvir(el.opcaoClima, 'change', aoMudarOpcao('clima', el.opcaoClima));
  ouvir(el.opcaoFov, 'input', aoMudarOpcao('fov', el.opcaoFov));
  for (const chave of OPCOES_CAMERA_MENU) {
    const caixa = el.opcaoChecks?.[chave];
    ouvir(caixa, 'change', aoMudarOpcao(chave, caixa, 'checked'));
  }
  ouvir(el.retry, 'click', () => { aoRetry(); });

  if (estado.autostart) {
    estado.entrouEm = agora();
    mexerClasse(elemento, 'add', 'menu-oculto');
    escreverCampo(elemento, 'hidden', true);
  } else {
    mexerClasse(elemento, 'remove', 'menu-oculto');
    escreverCampo(elemento, 'hidden', false);
    atualizar();
    // Rodada 3: assina as mudancas reais do boot (etapa/progresso/
    // atraso/erro/pronto) em vez de reler snapshot a cada 200 ms.
    // O timer que sobra e de 1 s e so redesenha relogio/dica a partir
    // do ultimo snapshot recebido — nao consulta o boot. Sem assinar
    // (boot antigo), mantem o polling de 200 ms declarado.
    ligarProgresso();
  }

  // Listeners ligados: a partir daqui o menu responde de verdade.
  estado.menuInterativoEmMs = criarRelogioSeguro(agoraPerfBruto,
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
      // Campo lido uma vez e protegido (regua objetoOpcoes/
      // campoOpcoes): getter hostil em completa/pontosSave derrubava
      // o ligarMissao em vez de valer o neutro do campo, sem apagar
      // o são ao lado.
      const entrada = objetoOpcoes(entradaBruta);
      const completa = campoOpcoes(entrada, 'completa', null);
      const pontosSave = campoOpcoes(entrada, 'pontosSave', null);
      missaoCompleta = completa === true ? true : completa === false ? false : null;
      pontosSaveMenu = Number.isFinite(pontosSave) && pontosSave >= 0 ? pontosSave : null;
      missao = montarResumoMenu();
      renderCartaoMissao();
      const controlesObjetivo = q('[data-menu-controles-objetivo]');
      escreverCampo(controlesObjetivo, 'textContent', missao.objetivo);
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
