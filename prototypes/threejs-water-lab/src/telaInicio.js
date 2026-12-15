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
import { lerSaveMissao, limparSaveMissao, resumoSaveMissao } from './saveMissao.js';
import { loadSettings, saveSettings, normalizeSettings } from './pauseMenu.js';

export const DICAS_MENU = [
  'A camera comeca de cima (top-down): a roda do mouse da zoom e a tecla C alterna para terceira e primeira pessoa.',
  'Desca da Cidade Alta pelo Elevador Lacerda ate a Praca Cairu e o Mercado Modelo — e volte a pe.',
  'Atravesse na faixa e espere o sinal de pedestres; os carros cedem a quem ja esta atravessando.',
  'Com ?vehicle=1, chegue perto do carro e aperte E parado para dirigir; E de novo para sair.',
  'M abre o minimapa da rede inteira, B a bussola de marcos e O o objetivo.',
  'H mostra todos os controles; Esc abre a pausa com qualidade, FOV e sensibilidade.',
  'A rede de ruas segue o tracado real da area do jogo (candidata, em prova) — chao sem queda e o gate.',
];

export function decidirAutostart({ search = '', webdriver = false } = {}) {
  const params = new URLSearchParams(search || '');
  if (params.get('menu') === '1') return { autostart: false, motivo: 'menu-forcado' };
  if (params.get('autostart') === '1' || params.get('menu') === '0') {
    return { autostart: true, motivo: 'parametro-autostart' };
  }
  if (webdriver) return { autostart: true, motivo: 'automacao-webdriver' };
  return { autostart: false, motivo: 'menu' };
}

export function estadoMenu(bootStatus, clicouJogar, autostart) {
  if (autostart) return 'jogando';
  if (bootStatus === 'erro') return 'erro';
  if (bootStatus === 'pronto') return clicouJogar ? 'jogando' : 'menu-pronto';
  return clicouJogar ? 'aguardando' : 'menu-carregando';
}

// Rodada 4: tempo restante HONESTO. O progresso do boot nao e
// linear (etapas pesadas no fim), entao nada de "faltam 12s" seco:
// faixa larga (0,7x-1,6x da extrapolacao) arredondada em 5 s, so
// com base minima (progresso>=15% e >=3 s), e some quando o avanco
// para (>10 s sem progresso) — ai o menu declara a parada em vez
// de chutar numero.
export function estimarRestanteBoot({ progresso = 0, decorridoMs = 0,
  semAvancoMs = 0, atrasado = false } = {}) {
  if (progresso >= 1) return { restanteMs: 0, minMs: 0, maxMs: 0, texto: 'pronto' };
  if (semAvancoMs > 10000) {
    return { restanteMs: null, motivo: 'sem-avanco',
      texto: `sem avanço há ${Math.round(semAvancoMs / 1000)}s — sem estimativa confiável` };
  }
  if (progresso < 0.15 || decorridoMs < 3000) {
    return { restanteMs: null, motivo: 'cedo', texto: 'estimativa ainda sem base' };
  }
  const base = decorridoMs * (1 - progresso) / progresso * (atrasado ? 1.5 : 1);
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
  if (!dicas.length) return '';
  const indice = Math.floor(Math.max(0, segundosDecorridos) / 7) % dicas.length;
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
export function decidirAnunciosBoot({ estado = '', progresso = 0, atrasado = false,
  semAvancoMs = 0, verbo = 'Jogar', jaAnunciados = [] } = {}) {
  const ja = new Set(jaAnunciados);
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
    if (atrasado || semAvancoMs > 10000) {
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
export const RECORDE_KEY_MENU = 'boas-missao-corredor-recorde-v1';
export const CAMERA_KEY_MENU = 'bay-camera-v1';
// Fundo com captura real: so entra com captura aprovada pelo dono e
// leve (webp/jpg em public/). Sem aprovacao, null = ilustracao SVG.
// Rodada 4: caminho pronto e testado (aplicarFundoCapturaMenu +
// classe menu-com-captura no CSS critico do index); trocar esta
// constante pela URL aprovada e o unico passo. Candidatas atuais
// (artifacts/tela-inicio/ no PC, nenhuma aprovada): menu-pronto-
// continuar-1280x720.png (~326 KB) e menu-save-continuar-1280x720.png
// (~317 KB) — pesadas para o boot; converter p/ webp <=120 KB antes.
export const FUNDO_CAPTURA_MENU = null;

export function aplicarFundoCapturaMenu(elemento, url = FUNDO_CAPTURA_MENU) {
  if (!elemento || !url) return false;
  const arte = elemento.querySelector?.('.menu-arte');
  if (!arte) return false;
  arte.style.backgroundImage = `url("${url}")`;
  elemento.classList?.add?.('menu-com-captura');
  return true;
}

export function lerRecordeMenu(storage) {
  try {
    const r = JSON.parse(storage?.getItem?.(RECORDE_KEY_MENU) ?? 'null');
    if (!r || !Number.isFinite(r.pontos) || r.pontos <= 0) return null;
    return {
      pontos: Math.round(r.pontos),
      duracaoMs: Number.isFinite(r.duracaoMs) && r.duracaoMs > 0 ? Math.round(r.duracaoMs) : null,
    };
  } catch { return null; }
}

export function lerCameraSalvaMenu(storage) {
  try {
    const c = JSON.parse(storage?.getItem?.(CAMERA_KEY_MENU) ?? 'null');
    if (!c || !['top-down', 'terceira', 'primeira'].includes(c.modo)) return null;
    return { modo: c.modo, alturaTopDown: Number.isFinite(c.alturaTopDown) ? Math.round(c.alturaTopDown) : null };
  } catch { return null; }
}

// Rodada 5: opções no menu inicial ligadas aos parâmetros reais.
// Qualidade/FOV/bob/lean/shake/FOV dinâmico vivem no MESMO schema da
// pausa (boas-settings-v1, pauseMenu.js) — uma fonte só, sem divergir
// entre menu inicial e Esc. O modo de câmera vive em bay-camera-v1
// (lane 1), preservando altura/distância salvas ao trocar o modo.
export const MODOS_CAMERA_MENU = ['top-down', 'terceira', 'primeira'];
export const OPCOES_CAMERA_MENU = ['bobCorrida', 'leanStrafe', 'shakeColisao', 'fovDinamico'];

export function salvarCameraModoMenu(storage, modo) {
  if (!MODOS_CAMERA_MENU.includes(modo)) return false;
  try {
    const atual = JSON.parse(storage?.getItem?.(CAMERA_KEY_MENU) ?? 'null') ?? {};
    storage?.setItem?.(CAMERA_KEY_MENU, JSON.stringify({ ...atual, modo }));
    return true;
  } catch { return false; }
}

export function formatarTempoMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function resumoMissaoMenu({ recorde = null, camera = null, save = null } = {}) {
  const tempo = recorde ? formatarTempoMs(recorde.duracaoMs) : null;
  const saveResumo = resumoSaveMissao(save);
  return {
    continuar: Boolean(saveResumo || recorde),
    save: saveResumo,
    objetivo: 'Objetivo: descer da Cidade Alta pelo Elevador Lacerda até a Praça Cairu e o Mercado Modelo — e voltar a pé.',
    recordeTexto: saveResumo
      ? saveResumo.texto + (recorde ? ` Recorde: ${recorde.pontos} pts${tempo ? ` em ${tempo}` : ''}.` : '')
      : recorde
        ? `Recorde da missão: ${recorde.pontos} pts${tempo ? ` em ${tempo}` : ''} (salvo neste navegador).`
        : 'Sem recorde ainda neste navegador — complete a ida e volta para gravar o primeiro.',
    nota: saveResumo
      ? 'Continuar retoma a missão na etapa e na posição salvas. Recomeçar apaga o save e entra pelo início do corredor.'
      : recorde
        ? 'Sem missão em andamento salva: Continuar entra pelo início do corredor; recorde e câmera ficam salvos, e a missão passa a salvar sozinha ao jogar.'
        : 'A missão salva sozinha neste navegador (etapa, pontos e posição); recorde e câmera também ficam salvos.',
    cameraTexto: camera
      ? `Câmera salva: ${camera.modo}${camera.modo === 'top-down' && camera.alturaTopDown ? ` a ${camera.alturaTopDown} m` : ''} (tecla C alterna).`
      : null,
  };
}

// Rodada 9: painel antes da arte (igual ao index) — o nucleo visivel
// parseia/pinta sem esperar o SVG decorativo; z-index mantem a ordem visual.
export function markupMenu() {
  return `
  <div class="menu-painel">
    <p class="menu-kicker">Salvador · Cidade Alta → Cidade Baixa</p>
    <h1 class="menu-titulo" id="menu-titulo">Bay of<br>All Saints</h1>
    <p class="menu-tagline" id="menu-tagline">Todos têm um preço. Ninguém é santo.</p>
    <div class="menu-acoes">
      <button type="button" class="menu-jogar" data-menu-jogar>Carregando…</button>
      <button type="button" data-menu-recomecar hidden title="Apaga o save da missão e entra pelo início do corredor">Recomeçar missão</button>
      <button type="button" data-menu-controles aria-expanded="false" aria-controls="menu-controles">Controles</button>
      <button type="button" data-menu-opcoes aria-expanded="false" aria-controls="menu-opcoes" title="Qualidade, câmera e movimento da câmera">Qualidade e opções</button>
    </div>
    <div class="menu-missao" data-menu-missao>
      <p class="menu-missao-objetivo" data-menu-missao-objetivo>Objetivo: descer da Cidade Alta pelo Elevador Lacerda até a Praça Cairu e o Mercado Modelo — e voltar a pé.</p>
      <p class="menu-missao-recorde" data-menu-missao-recorde>Recorde da missão: conferindo neste navegador…</p>
      <p class="menu-missao-nota" data-menu-missao-nota></p>
    </div>
    <div class="menu-progresso" data-menu-progresso>
      <div class="menu-etapa" data-menu-etapa>Preparando o menu…</div>
      <div class="menu-anuncio-sr" data-menu-anuncio role="status" aria-live="polite" aria-atomic="true"></div>
      <div class="menu-barra" role="progressbar" aria-label="Progresso do carregamento" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" data-menu-barra><span data-menu-barra-fill style="width:0%"></span></div>
      <div class="menu-meta" id="menu-meta" data-menu-meta>O mundo carrega em segundo plano enquanto você está no menu.</div>
      <p class="menu-dica" data-menu-dica></p>
    </div>
    <div class="menu-erro" data-menu-erro role="alert" hidden>
      <strong data-menu-erro-titulo>Falha ao carregar</strong>
      <p data-menu-erro-dica></p>
      <button type="button" data-menu-retry>Tentar de novo</button>
    </div>
    <div class="menu-controles" id="menu-controles" data-menu-controles-painel role="region" aria-label="Como jogar" tabindex="-1" hidden>
      <h2>Como jogar</h2>
      <ul>
        <li><kbd>WASD</kbd> andar · <kbd>Shift</kbd> correr · <kbd>Espaço</kbd> pular</li>
        <li><kbd>C</kbd> câmera top-down / terceira / primeira pessoa · roda do mouse: zoom</li>
        <li><kbd>E</kbd> entrar e sair do carro (parado) · <kbd>R</kbd> voltar ao início</li>
        <li><kbd>M</kbd> minimapa · <kbd>B</kbd> bússola · <kbd>O</kbd> objetivo · <kbd>H</kbd> ajuda</li>
        <li><kbd>Esc</kbd>/<kbd>P</kbd> pausa, qualidade e opções</li>
        <li>No menu: <kbd>↑</kbd><kbd>↓</kbd> navegam entre as ações · <kbd>Enter</kbd> confirma · <kbd>Esc</kbd> fecha o painel aberto</li>
      </ul>
      <p>Objetivo: descer da Cidade Alta pelo Elevador Lacerda até a Praça Cairu e o Mercado Modelo — e voltar.</p>
    </div>
    <div class="menu-opcoes" id="menu-opcoes" data-menu-opcoes-painel role="region" aria-label="Qualidade e opções" hidden>
      <h2>Qualidade e opções</h2>
      <label class="menu-opcao-linha"><span>Qualidade de renderização</span>
        <select data-menu-opcao-qualidade aria-label="Qualidade de renderização">
          <option value="automatica">Automática (ajusta pelo FPS)</option>
          <option value="baixa">Baixa (mais FPS)</option>
          <option value="media">Média</option>
          <option value="alta">Alta</option>
        </select></label>
      <label class="menu-opcao-linha"><span>Câmera ao entrar</span>
        <select data-menu-opcao-camera aria-label="Câmera ao entrar">
          <option value="top-down">De cima (top-down)</option>
          <option value="terceira">Terceira pessoa</option>
          <option value="primeira">Primeira pessoa</option>
        </select></label>
      <label class="menu-opcao-linha"><span>Clima (visual)</span>
        <select data-menu-opcao-clima aria-label="Clima visual">
          <option value="dia">Dia</option>
          <option value="crepusculo">Crepúsculo</option>
          <option value="nevoa">Névoa da manhã</option>
          <option value="chuva">Chuva leve</option>
        </select></label>
      <label class="menu-opcao-linha"><span>Campo de visão (FOV) <output data-menu-opcao-fov-saida>68°</output></span>
        <input type="range" min="60" max="90" step="1" value="68" data-menu-opcao-fov aria-label="Campo de visão"></label>
      <label class="menu-opcao-linha"><span>Bob ao correr e pousar</span>
        <span><input type="checkbox" data-menu-opcao-bobCorrida aria-label="Bob ao correr e pousar"> Ligado</span></label>
      <label class="menu-opcao-linha"><span>Inclinação lateral da câmera</span>
        <span><input type="checkbox" data-menu-opcao-leanStrafe aria-label="Inclinação lateral da câmera"> Ligado</span></label>
      <label class="menu-opcao-linha"><span>Shake ao bater o carro</span>
        <span><input type="checkbox" data-menu-opcao-shakeColisao aria-label="Shake ao bater o carro"> Ligado</span></label>
      <label class="menu-opcao-linha"><span>FOV dinâmico (velocidade/freio)</span>
        <span><input type="checkbox" data-menu-opcao-fovDinamico aria-label="FOV dinâmico"> Ligado</span></label>
      <p class="menu-opcoes-nota" data-menu-opcoes-nota role="status" aria-live="polite">Salvo neste navegador; aplica quando o mundo terminar de carregar. Esc fecha este painel.</p>
    </div>
    <p class="menu-rodape">Protótipo jogável · rede de ruas candidata em prova · <span data-menu-estado>menu</span></p>
  </div>
  <div class="menu-arte" aria-hidden="true">
    <svg viewBox="0 0 1280 720" preserveAspectRatio="xMidYMid slice" focusable="false">
      <defs>
        <linearGradient id="menu-ceu" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#f6c177"/><stop offset=".45" stop-color="#e88ca0"/>
          <stop offset=".72" stop-color="#7fb3c8"/><stop offset="1" stop-color="#2e6f8e"/>
        </linearGradient>
        <linearGradient id="menu-mar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#3a7ca5"/><stop offset="1" stop-color="#123a52"/>
        </linearGradient>
      </defs>
      <rect width="1280" height="720" fill="url(#menu-ceu)"/>
      <circle cx="1010" cy="150" r="62" fill="#ffe9b8" opacity=".95"/>
      <path d="M0 470 L300 380 L520 430 L760 360 L1280 450 L1280 720 L0 720 Z" fill="#274b5c" opacity=".85"/>
      <path d="M0 540 L1280 500 L1280 720 L0 720 Z" fill="url(#menu-mar)"/>
      <g fill="#18333e">
        <rect x="852" y="238" width="26" height="252"/><rect x="838" y="222" width="54" height="20" rx="4"/>
        <rect x="846" y="300" width="38" height="10"/><rect x="846" y="360" width="38" height="10"/>
        <rect x="60" y="430" width="70" height="80"/><rect x="145" y="405" width="54" height="105"/>
        <rect x="215" y="445" width="86" height="65"/><rect x="560" y="420" width="64" height="90"/>
        <rect x="640" y="395" width="48" height="115"/><rect x="960" y="440" width="92" height="70"/>
        <rect x="1070" y="415" width="58" height="95"/><rect x="1145" y="450" width="80" height="60"/>
      </g>
      <g stroke="#e8f2f5" stroke-width="3" fill="none" opacity=".55" stroke-linecap="round">
        <path d="M80 590 q40 -14 80 0 t80 0 t80 0"/><path d="M620 630 q40 -14 80 0 t80 0 t80 0"/>
        <path d="M240 660 q40 -14 80 0 t80 0"/><path d="M900 575 q40 -14 80 0 t80 0"/>
      </g>
    </svg>
  </div>`;
}

export function createStartScreen(elemento, opcoes = {}) {
  const agora = opcoes.agora ?? (() => Date.now());
  const boot = opcoes.boot ?? null;
  const decisao = decidirAutostart({
    search: opcoes.search ?? globalThis.location?.search ?? '',
    webdriver: opcoes.webdriver ?? Boolean(globalThis.navigator?.webdriver),
  });
  const estado = {
    estado: decisao.autostart ? 'jogando' : 'menu-carregando',
    autostart: decisao.autostart,
    motivoAutostart: decisao.motivo,
    clicouJogar: false,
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
    painelAberto: null, // 'opcoes' | 'controles' | null
    focoAtual: null,
    // Rodada 3: progresso via boot.assinar (lane 2) quando existe;
    // polling de 200 ms so como fallback de boot antigo/sem assinar.
    fonteProgresso: 'polling',
    ultimoAvancoEm: agora(),
    eta: null,
    // Rodada 8: marcos ja falados ao leitor de tela (dedupe).
    anuncios: { ids: [], ultimo: null, total: 0 },
  };
  const storage = opcoes.storage ?? (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })();
  let saveMissao = lerSaveMissao(storage);
  let missao = resumoMissaoMenu({
    recorde: lerRecordeMenu(storage),
    camera: lerCameraSalvaMenu(storage),
    save: saveMissao,
  });
  estado.modoEntrada = saveMissao ? 'continuar' : 'novo';
  // Rodada 5: opções vigentes lidas do mesmo storage da pausa/câmera.
  let opcoesMenu = loadSettings(storage);
  let cameraModoMenu = lerCameraSalvaMenu(storage)?.modo ?? 'top-down';
  let opcoesAbertas = false;
  let controlesAbertos = false;
  let opcoesPersistidas = true;
  let timer = null;
  let cancelarAssinatura = null;
  let ultimoBootSnap = null;
  let focouJogar = false;
  let ultimoPctBarra = null;
  let aoEntrar = typeof opcoes.onJogar === 'function' ? opcoes.onJogar : null;
  let aplicarOpcoes = typeof opcoes.onOpcoes === 'function' ? opcoes.onOpcoes : null;
  let abrirAjuda = null;

  const q = (sel) => elemento?.querySelector?.(sel) ?? null;
  if (elemento && !q('[data-menu-jogar]')) elemento.innerHTML = markupMenu();
  aplicarFundoCapturaMenu(elemento);
  const el = {
    jogar: q('[data-menu-jogar]'),
    recomecar: q('[data-menu-recomecar]'),
    controles: q('[data-menu-controles]'),
    controlesPainel: q('[data-menu-controles-painel]'),
    opcoes: q('[data-menu-opcoes]'),
    etapa: q('[data-menu-etapa]'),
    anuncio: q('[data-menu-anuncio]'),
    barra: q('[data-menu-barra]'),
    barraFill: q('[data-menu-barra-fill]'),
    meta: q('[data-menu-meta]'),
    dica: q('[data-menu-dica]'),
    erro: q('[data-menu-erro]'),
    erroTitulo: q('[data-menu-erro-titulo]'),
    erroDica: q('[data-menu-erro-dica]'),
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
      el.missaoNota.textContent = [missao.nota, missao.cameraTexto].filter(Boolean).join(' ');
    }
    if (el.recomecar) el.recomecar.hidden = !saveMissao;
  }
  renderCartaoMissao();

  // Rodada 7: adota o estado do shim pre-interativo (se houve). Painel
  // que o jogador abriu antes do modulo continua aberto (renderOpcoes
  // nao fecha na cara dele); fila/opcoes sao aplicadas mais abaixo,
  // depois de mudarOpcao existir.
  const preMenu = opcoes.preMenu ?? globalThis.__ALL_SAINTS_MENU_PRE__ ?? null;
  if (preMenu && !decisao.autostart) {
    estado.menuPreInterativoEmMs = Number.isFinite(preMenu.emMs) ? preMenu.emMs : null;
    if (preMenu.painelAberto === 'opcoes' || preMenu.painelAberto === 'controles') {
      opcoesAbertas = preMenu.painelAberto === 'opcoes';
      controlesAbertos = preMenu.painelAberto === 'controles';
      estado.painelAberto = preMenu.painelAberto;
      if (el.controlesPainel) el.controlesPainel.hidden = !controlesAbertos;
      el.controles?.setAttribute?.('aria-expanded', String(controlesAbertos));
    }
  }

  function renderOpcoes() {
    if (el.opcoesPainel) el.opcoesPainel.hidden = !opcoesAbertas;
    el.opcoes?.setAttribute?.('aria-expanded', String(opcoesAbertas));
    if (el.opcaoQualidade) el.opcaoQualidade.value = opcoesMenu.qualidade;
    if (el.opcaoCamera) el.opcaoCamera.value = cameraModoMenu;
    if (el.opcaoClima) el.opcaoClima.value = opcoesMenu.clima;
    if (el.opcaoFov) el.opcaoFov.value = String(opcoesMenu.fov);
    if (el.opcaoFovSaida) el.opcaoFovSaida.textContent = `${opcoesMenu.fov}°`;
    for (const chave of OPCOES_CAMERA_MENU) {
      const caixa = el.opcaoChecks?.[chave];
      if (caixa) caixa.checked = Boolean(opcoesMenu[chave]);
    }
    if (el.opcoesNota) {
      el.opcoesNota.textContent = !opcoesPersistidas
        ? 'Sem storage neste navegador: vale nesta sessão, não fica salvo.'
        : aplicarOpcoes
          ? 'Vale na hora e fica salvo neste navegador (mesmas opções do Esc).'
          : 'Salvo neste navegador; aplica quando o mundo terminar de carregar.';
    }
  }
  function avisarOpcoes() {
    aplicarOpcoes?.({ settings: { ...opcoesMenu }, cameraModo: cameraModoMenu });
  }
  function mudarOpcao(chave, valor) {
    if (chave === 'cameraModo') {
      if (!MODOS_CAMERA_MENU.includes(valor)) return;
      cameraModoMenu = valor;
      opcoesPersistidas = salvarCameraModoMenu(storage, valor) && opcoesPersistidas;
      missao = resumoMissaoMenu({ recorde: lerRecordeMenu(storage), camera: lerCameraSalvaMenu(storage), save: saveMissao });
      renderCartaoMissao();
    } else {
      opcoesMenu = normalizeSettings({ ...opcoesMenu, [chave]: valor });
      opcoesPersistidas = saveSettings(storage, opcoesMenu);
    }
    renderOpcoes();
    avisarOpcoes();
  }
  renderOpcoes();
  // Rodada 7: aplica a fila do pre-interativo na ordem em que o
  // jogador agiu: opcoes mexidas persistem/valem, Jogar clicado vira
  // clicouJogar (aguardando -> entra sozinho ao ficar pronto).
  if (preMenu && !decisao.autostart) {
    for (const [chave, valor] of Object.entries(preMenu.opcoes ?? {})) {
      mudarOpcao(chave, valor);
      estado.filaPreMenuAplicada.push(`opcao:${chave}`);
    }
    if ((preMenu.fila ?? []).includes('jogar')) {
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
      motivoAutostart: estado.motivoAutostart,
      clicouJogar: estado.clicouJogar,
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
      acessibilidade: { painelAberto: estado.painelAberto, focoAtual: estado.focoAtual,
        anuncios: { total: estado.anuncios.total, ultimo: estado.anuncios.ultimo,
          marcos: [...estado.anuncios.ids] } },
      fonteProgresso: estado.fonteProgresso,
      eta: estado.eta,
      tempoNoMenuMs: Math.max(0, (estado.entrouEm ?? agora()) - estado.iniciadoEm),
      opcoes: {
        painelAberto: opcoesAbertas,
        aplicadas: Boolean(aplicarOpcoes),
        persistidas: opcoesPersistidas,
        cameraModo: cameraModoMenu,
        settings: { qualidade: opcoesMenu.qualidade, clima: opcoesMenu.clima, fov: opcoesMenu.fov,
          bobCorrida: opcoesMenu.bobCorrida, leanStrafe: opcoesMenu.leanStrafe,
          shakeColisao: opcoesMenu.shakeColisao, fovDinamico: opcoesMenu.fovDinamico },
      },
      missao: {
        continuar: missao.continuar,
        modoEntrada: estado.modoEntrada,
        save: missao.save,
        recordeTexto: missao.recordeTexto,
        cameraTexto: missao.cameraTexto,
        fundoCaptura: FUNDO_CAPTURA_MENU,
      },
    };
  }

  function pararTimer() {
    if (timer != null && typeof clearInterval === 'function') clearInterval(timer);
    timer = null;
    if (cancelarAssinatura) { try { cancelarAssinatura(); } catch { /* ja cancelada */ } }
    cancelarAssinatura = null;
  }

  function entrar() {
    if (estado.estado === 'jogando' && estado.entrouEm != null) return snapshot();
    estado.estado = 'jogando';
    estado.entrouEm = agora();
    pararTimer();
    elemento?.classList?.add?.('menu-oculto');
    if (elemento) elemento.hidden = true;
    aoEntrar?.({ modo: estado.modoEntrada, save: estado.modoEntrada === 'continuar' ? saveMissao : null, opcoes: { settings: { ...opcoesMenu }, cameraModo: cameraModoMenu } });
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
    const verbo = missao.continuar ? 'Continuar' : 'Jogar';
    for (const { id, texto } of decidirAnunciosBoot({
      estado: estado.estado, progresso: estado.progresso,
      atrasado: Boolean(bootSnap?.atrasado),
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

  function render(bootSnap) {
    const pct = Math.round((estado.progresso ?? 0) * 100);
    const segundos = Math.max(0, Math.round((agora() - estado.iniciadoEm) / 1000));
    if (el.barraFill) el.barraFill.style.width = `${pct}%`;
    if (ultimoPctBarra !== pct) { ultimoPctBarra = pct; el.barra?.setAttribute?.('aria-valuenow', String(pct)); }
    setTexto(el.estadoRotulo, estado.estado);
    if (estado.estado === 'erro') {
      if (el.erro) el.erro.hidden = false;
      if (el.progressoBox) el.progressoBox.hidden = true;
      setTexto(el.erroTitulo, bootSnap?.erro?.titulo ?? 'Falha ao carregar');
      setTexto(el.erroDica, bootSnap?.erro?.dica ?? 'Veja o console do navegador e tente de novo.');
      if (el.jogar) { el.jogar.disabled = true; setTexto(el.jogar, 'Não foi possível carregar'); }
      anunciarMarcos(bootSnap);
      return;
    }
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
      atrasado: Boolean(bootSnap?.atrasado),
    });
    if (el.meta) {
      const metaTexto = estado.estado === 'menu-pronto'
        ? `Carregado em ${segundos}s · o mundo já está de pé atrás do menu.`
        : `${pct}% · ${segundos}s · ${estado.eta?.texto ?? 'carregando'}${bootSnap?.atrasado ? ' · demorando — servidor/PC lento, ainda tentando…' : ' · carregando em segundo plano'}`;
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
    if (el.opcoes) {
      // Rodada 5: painel próprio, disponível já durante o carregamento
      // (persiste na hora; o main aplica ao ligar, sem esperar o Jogar).
      el.opcoes.disabled = false;
      el.opcoes.title = 'Qualidade, câmera e movimento da câmera';
    }
    if (estado.estado === 'menu-pronto' && !focouJogar && !estado.clicouJogar) {
      // Rodada 6: nao roubar o foco de quem esta ajustando opcoes/
      // controles pelo teclado quando o mundo fica pronto.
      const ativo = elemento?.ownerDocument?.activeElement ?? null;
      const ocupado = ativo && ativo !== elemento?.ownerDocument?.body && ativo !== el.jogar;
      if (!ocupado) {
        focouJogar = true;
        estado.focoAtual = 'jogar';
        try { el.jogar?.focus?.({ preventScroll: true }); } catch { el.jogar?.focus?.(); }
      }
    }
  }

  function atualizar(bootSnap = boot?.snapshot?.() ?? null) {
    if (estado.estado === 'jogando') return snapshot();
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
    if (estado.estado === 'erro') pararTimer();
    render(bootSnap);
    return snapshot();
  }

  el.jogar?.addEventListener?.('click', () => {
    estado.clicouJogar = true;
    atualizar();
  });
  el.recomecar?.addEventListener?.('click', () => {
    limparSaveMissao(storage);
    saveMissao = null;
    estado.modoEntrada = 'novo';
    missao = resumoMissaoMenu({
      recorde: lerRecordeMenu(storage),
      camera: lerCameraSalvaMenu(storage),
      save: null,
    });
    renderCartaoMissao();
    render(ultimoBootSnap);
  });
  // Rodada 6: acessibilidade/teclado dos paineis. Abrir leva o foco
  // para dentro (primeiro controle das opcoes / painel de controles);
  // Esc fecha o painel aberto e devolve o foco ao botao que abriu.
  // Um painel por vez: abrir um fecha o outro (foco nao se perde
  // entre dois paineis abertos empilhados no painel rolavel).
  function focar(alvo, nome) {
    estado.focoAtual = nome;
    try { alvo?.focus?.({ preventScroll: true }); } catch { alvo?.focus?.(); }
  }
  function fecharPaineis(devolverFoco = false) {
    const estava = estado.painelAberto;
    opcoesAbertas = false;
    controlesAbertos = false;
    if (el.controlesPainel) el.controlesPainel.hidden = true;
    el.controles?.setAttribute?.('aria-expanded', 'false');
    estado.painelAberto = null;
    renderOpcoes();
    if (devolverFoco && estava === 'opcoes') focar(el.opcoes, 'opcoes');
    if (devolverFoco && estava === 'controles') focar(el.controles, 'controles');
    return estava;
  }
  el.controles?.addEventListener?.('click', () => {
    if (!el.controlesPainel) return;
    if (controlesAbertos) { fecharPaineis(true); return; }
    fecharPaineis();
    controlesAbertos = true;
    el.controlesPainel.hidden = false;
    el.controles.setAttribute?.('aria-expanded', 'true');
    estado.painelAberto = 'controles';
    focar(el.controlesPainel, 'controles-painel');
  });
  el.opcoes?.addEventListener?.('click', () => {
    if (opcoesAbertas) { fecharPaineis(true); return; }
    fecharPaineis();
    opcoesAbertas = true;
    estado.painelAberto = 'opcoes';
    renderOpcoes();
    focar(el.opcaoQualidade, 'opcao-qualidade');
  });
  elemento?.addEventListener?.('keydown', (e) => {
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
    const passo = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e?.key];
    const home = e?.key === 'Home'; const end = e?.key === 'End';
    if (!passo && !home && !end) return;
    const acoes = [[el.jogar, 'jogar'], [el.recomecar, 'recomecar'],
      [el.controles, 'controles'], [el.opcoes, 'opcoes']]
      .filter(([b]) => b && !b.hidden && !b.disabled);
    const atual = elemento?.ownerDocument?.activeElement ?? e?.target ?? null;
    const i = acoes.findIndex(([b]) => b === atual);
    if (i < 0) return;
    e.preventDefault?.();
    const n = home ? 0 : end ? acoes.length - 1 : (i + passo + acoes.length) % acoes.length;
    focar(acoes[n][0], acoes[n][1]);
  });
  el.opcaoQualidade?.addEventListener?.('change', (e) => mudarOpcao('qualidade', e?.target?.value ?? el.opcaoQualidade.value));
  el.opcaoCamera?.addEventListener?.('change', (e) => mudarOpcao('cameraModo', e?.target?.value ?? el.opcaoCamera.value));
  el.opcaoClima?.addEventListener?.('change', (e) => mudarOpcao('clima', e?.target?.value ?? el.opcaoClima.value));
  el.opcaoFov?.addEventListener?.('input', (e) => mudarOpcao('fov', e?.target?.value ?? el.opcaoFov.value));
  for (const chave of OPCOES_CAMERA_MENU) {
    const caixa = el.opcaoChecks?.[chave];
    caixa?.addEventListener?.('change', (e) => mudarOpcao(chave, Boolean(e?.target?.checked ?? caixa.checked)));
  }
  el.retry?.addEventListener?.('click', () => {
    (opcoes.onRetry ?? (() => globalThis.location?.reload?.()))();
  });

  if (estado.autostart) {
    estado.entrouEm = agora();
    elemento?.classList?.add?.('menu-oculto');
    if (elemento) elemento.hidden = true;
  } else {
    elemento?.classList?.remove?.('menu-oculto');
    if (elemento) elemento.hidden = false;
    atualizar();
    // Rodada 3: assina as mudancas reais do boot (etapa/progresso/
    // atraso/erro/pronto) em vez de reler snapshot a cada 200 ms.
    // O timer que sobra e de 1 s e so redesenha relogio/dica a partir
    // do ultimo snapshot recebido — nao consulta o boot. Sem assinar
    // (boot antigo), mantem o polling de 200 ms declarado.
    if (typeof boot?.assinar === 'function') {
      try {
        const cancelar = boot.assinar((snap) => atualizar(snap ?? boot.snapshot?.() ?? null));
        if (typeof cancelar === 'function') {
          cancelarAssinatura = cancelar;
          estado.fonteProgresso = 'assinar';
        }
      } catch { cancelarAssinatura = null; }
    }
    if (estado.estado !== 'jogando' && estado.estado !== 'erro'
      && opcoes.timer !== false && typeof setInterval === 'function') {
      timer = estado.fonteProgresso === 'assinar'
        ? setInterval(() => { if (estado.estado !== 'jogando') render(ultimoBootSnap); }, opcoes.relogioMs ?? 1000)
        : setInterval(() => atualizar(), opcoes.timerMs ?? 200);
      timer?.unref?.();
    }
  }

  // Listeners ligados: a partir daqui o menu responde de verdade.
  estado.menuInterativoEmMs = (opcoes.agoraPerf ?? (() => globalThis.performance?.now?.() ?? null))();
  // Rodada 7: shim pre-interativo vira no-op a partir daqui.
  if (preMenu) { try { globalThis.__ALL_SAINTS_MENU_INTERATIVO__ = true; } catch { /* sem global */ } }
  if (estado.autostart) estado.menuInterativoEmMs = estado.menuInterativoEmMs ?? null;

  return {
    elemento,
    atualizar,
    marcarPronto() {
      estado.bootStatus = 'pronto';
      estado.progresso = 1;
      return atualizar({ status: 'pronto', etapa: 'pronto', rotulo: 'Pronto', progresso: 1 });
    },
    // Rodada 5: ligarOpcoes(fn) recebe {settings, cameraModo} a cada
    // mudança e uma vez ao ligar (aplica o que foi mexido durante o
    // carregamento, antes de câmera/pausa existirem).
    ligarOpcoes(fn) {
      aplicarOpcoes = typeof fn === 'function' ? fn : null;
      renderOpcoes();
      avisarOpcoes();
      render(ultimoBootSnap ?? boot?.snapshot?.() ?? null);
    },
    ligarAjuda(fn) { abrirAjuda = typeof fn === 'function' ? fn : null; },
    snapshot,
  };
}
