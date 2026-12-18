// Foco de dialogo modal (pausa/ajuda/menu inicial): fonte unica da
// regra. aria-modal="true" sem foco inicial, sem prender o Tab e sem
// devolver o foco ao fechar e promessa falsa p/ teclado/leitor de
// tela: o Tab escapava p/ os botoes do HUD atras do overlay e o foco
// caia no body.
// Elemento/ouvinte das telas (SSOT boot/pausa/ajuda/menu inicial):
// so objeto/funcao de verdade recebe innerHTML/hidden — elemento
// primitivo truthy ('false'/1, fake/lab) passava no if(!el) e a
// atribuicao lancava TypeError cru, em vez do erro declarado de
// elemento ausente (pausa/ajuda) ou do headless sem elemento
// (boot). Ouvinte idem: add/removeEventListener presente mas
// nao-funcao ('false' truthy) lancava na criacao e no dispose —
// este antes de remover o keydown global — enquanto metodo
// ausente ja degradava sem ouvinte. Fora da regua vale sem
// elemento/sem ouvinte declarado, nunca uma segunda excecao.
export function elementoUtilizavel(el) {
  return el && (typeof el === 'object' || typeof el === 'function') ? el : null;
}
export function ligarOuvinte(alvo, evento, fn) {
  try {
    if (typeof alvo?.addEventListener !== 'function') return false;
    alvo.addEventListener(evento, fn);
    return true;
  } catch { return false; }
}
export function desligarOuvinte(alvo, evento, fn) {
  try {
    if (typeof alvo?.removeEventListener !== 'function') return false;
    alvo.removeEventListener(evento, fn);
    return true;
  } catch { return false; }
}
// Render das telas (SSOT boot/pausa/ajuda/menu inicial): o ?.
// so protege null/undefined — setAttribute/classList.remove
// presente mas nao-funcao ('false' truthy, fake/lab) lancava
// TypeError no render, e dataset primitivo ('false'/1) lancava
// ao gravar dataset.open (strict mode), derrubando a criacao da
// pausa/ajuda com o estado ja mudado. Getter que lanca idem.
// Fora da regua vale sem atributo/classe/dataset declarado,
// nunca uma segunda excecao; metodo real segue valendo exato.
export function definirAtributo(el, nome, valor) {
  try {
    if (typeof el?.setAttribute !== 'function') return false;
    el.setAttribute(nome, valor);
    return true;
  } catch { return false; }
}
export function removerAtributo(el, nome) {
  try {
    if (typeof el?.removeAttribute !== 'function') return false;
    el.removeAttribute(nome);
    return true;
  } catch { return false; }
}
export function mexerClasse(el, metodo, classe, forcar) {
  try {
    const lista = el?.classList;
    if (typeof lista?.[metodo] !== 'function') return false;
    if (metodo === 'toggle') lista.toggle(classe, forcar);
    else lista[metodo](classe);
    return true;
  } catch { return false; }
}
export function marcarDataset(el, chave, valor) {
  try {
    const dataset = el?.dataset;
    if (!dataset || (typeof dataset !== 'object'
      && typeof dataset !== 'function')) return false;
    dataset[chave] = valor;
    return true;
  } catch { return false; }
}
export function lerDataset(alvo, chave) {
  try { return alvo?.dataset?.[chave]; } catch { return undefined; }
}

const SELETOR_FOCAVEL =
  'button:not([disabled]),select:not([disabled]),textarea:not([disabled]),'
  + 'input:not([disabled]):not([type="hidden"]),a[href],'
  + 'details>summary:first-of-type,'
  + '[contenteditable]:not([contenteditable="false"]),[tabindex]';

// Focavel de verdade no Tab: querySelectorAll tambem devolve quem
// esta em painel [hidden] (opcoes/creditos do menu, recomecar sem
// save), inert ou invisivel por CSS (display/visibility/opacity) e
// focus() nesses e no-op no navegador — incluir na volta do Tab
// prendia o foco num controle invisivel (ou nao movia nada, com o
// foco atras do modal). E textarea/summary/contenteditable/
// tabindex sao focaveis de verdade: fora do seletor, o trap os
// pulava e o Tab nativo escapava do modal por eles.
// tabIndex numerico manda (tabindex="abc" vira -1 no navegador,
// nao NaN que passava na comparacao); sem ele, vale o atributo.
function tabNumero(alvo) {
  try {
    const tab = typeof alvo.getAttribute === 'function'
      ? alvo.getAttribute('tabindex') : alvo.tabIndex;
    return typeof alvo.tabIndex === 'number' ? alvo.tabIndex
      : (tab === null || tab === undefined ? null : Number(tab));
  } catch { return null; }
}

// Elemento ilegivel (getter que lanca em disabled/ownerDocument/
// getAttribute/tabIndex, fake/lab) vale nao-utilizavel declarado,
// sem derrubar os demais: sem a guarda, um so na lista fazia
// focaveisDialogo devolver [] (trap morto, foco atras do modal),
// abrir nao focava o primario valido e fechar lancava em vez de
// cair na reserva. Mesma regra do campo ilegivel das settings.
function utilizavel(alvo, { ordemTab = false } = {}) {
  try {
  if (!alvo || typeof alvo.focus !== 'function') return false;
  // body/html nao e "quem abriu": abrir a pausa/ajuda pelo teclado
  // (Esc/P/H com o mouse capturado) tem activeElement=body, e
  // focar(body) passava como devolucao valida — o foco caia no body
  // em vez do botao do HUD (reserva), contra o contrato do fechar.
  if (alvo === alvo.ownerDocument?.body
    || alvo === alvo.ownerDocument?.documentElement
    || alvo.tagName === 'BODY' || alvo.tagName === 'HTML') return false;
  if (alvo.disabled === true || alvo.hidden === true) return false;
  if (alvo.isConnected === false) return false;
  if (alvo.type === 'hidden') return false;
  // Inert (proprio ou ancestral) nao recebe foco nem clique, mesmo
  // visivel: focus() e no-op e o wrap do Tab morria nele.
  if (alvo.inert === true) return false;
  const tab = typeof alvo.getAttribute === 'function'
    ? alvo.getAttribute('tabindex') : alvo.tabIndex;
  // tabindex=-1 sai da ordem do Tab, mas continua alvo valido de
  // foco programatico (painel de controles/creditos do menu).
  const tabNum = tabNumero(alvo);
  if (ordemTab && tabNum !== null && !(tabNum >= 0)) return false;
  // Sem tabindex e com tabIndex -1 nao e focavel nem programatico
  // (div/span/a sem href): focus() e no-op, mas focar() declarava
  // sucesso e a reserva nunca era tentada. Com tabindex (mesmo -1)
  // ou focavel natural (tabIndex 0), vale.
  if ((tab === null || tab === undefined) && tabNum !== null && tabNum < 0
    && alvo.isContentEditable !== true) return false;
  try {
    if (alvo.closest?.('[hidden],[aria-hidden="true"],[inert]')) return false;
    // :disabled cobre tambem controle em fieldset[disabled], cujo
    // .disabled proprio continua false mas focus() e no-op.
    if (alvo.matches?.(':disabled')) return false;
    // Invisivel por CSS (display/visibility/opacity/content-
    // visibility) sem [hidden]: checkVisibility e a regua do
    // navegador; sem ela (DOM falso/antigo), vale o resto.
    if (typeof alvo.checkVisibility === 'function') {
      let visivel;
      try {
        visivel = alvo.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      } catch {
        try { visivel = alvo.checkVisibility(); } catch { visivel = true; }
      }
      if (!visivel) return false;
    }
  } catch { return false; }
  return true;
  } catch { return false; }
}

export function focaveisDialogo(el) {
  try {
    // Ordem de Tab do navegador, nao a do DOM: tabindex positivo
    // vem primeiro, crescente, e so depois os naturais/0 na ordem
    // do DOM (empate estavel). Sem isto, o wrap do trap so
    // interceptava nas pontas do DOM: Shift+Tab no primeiro
    // focavel nativo (tabindex=1 no meio do DOM) nao era consumido
    // e o foco escapava do modal p/ tras do overlay, e o Tab no
    // ultimo do DOM voltava p/ quem nao e o primeiro nativo.
    return [...(el?.querySelectorAll?.(SELETOR_FOCAVEL) ?? [])]
      // Um elemento que fica ilegivel entre a validacao e a leitura
      // do tabindex (getter mutante) sai sozinho da volta, sem
      // zerar a lista inteira pelo catch externo.
      .flatMap((alvo, indice) => {
        try {
          return utilizavel(alvo, { ordemTab: true })
            ? [{ alvo, indice, tab: tabNumero(alvo) ?? 0 }] : [];
        } catch { return []; }
      })
      .sort((a, b) => {
        const positivoA = a.tab > 0;
        const positivoB = b.tab > 0;
        if (positivoA !== positivoB) return positivoA ? -1 : 1;
        if (positivoA && a.tab !== b.tab) return a.tab - b.tab;
        return a.indice - b.indice;
      })
      .map(({ alvo }) => alvo);
  } catch {
    return [];
  }
}

function focar(alvo) {
  if (!utilizavel(alvo)) return false;
  // Sem preventScroll: os cartoes da pausa/ajuda e o painel do menu
  // sao rolaveis (overflow:auto, max-height na viewport) e o wrap do
  // Tab salta de uma ponta a outra (Fechar -> ultimo link de
  // creditos). Com preventScroll o foco caia num controle fora da
  // vista, sem rolagem nenhuma — foco invisivel atras do modal. O
  // Tab nativo entre vizinhos ja rola; o salto do trap idem. A
  // pagina em si nao rola (body overflow:hidden), entao nao ha
  // salto de layout a evitar.
  try { alvo.focus(); return true; } catch { return false; }
}

// Abrir: guarda quem tinha o foco e leva p/ o controle primario
// (seletorPrimario) ou o primeiro focavel do dialogo. Primario
// desabilitado/oculto (ou seletor que lanca) cai no primeiro
// focavel em vez de deixar o foco atras do modal.
export function abrirDialogoFoco(el, seletorPrimario = null) {
  let anterior = null;
  try { anterior = el?.ownerDocument?.activeElement ?? null; } catch { anterior = null; }
  let primario = null;
  try {
    primario = seletorPrimario ? el?.querySelector?.(seletorPrimario) : null;
  } catch { primario = null; }
  if (!focar(primario)) focar(focaveisDialogo(el)[0] ?? null);
  return anterior;
}

// Fechar: devolve o foco a quem abriu; se esse elemento sumiu/esta
// oculto/desabilitado (ex.: ajuda aberta de dentro da pausa ja
// fechada), cai no botao do HUD que alterna o dialogo, nunca no
// body em silencio.
export function fecharDialogoFoco(anterior, reserva = null) {
  if (!focar(anterior)) focar(reserva);
}

// Tab dentro do modal circula so entre os focaveis do dialogo.
// Retorna true se o evento foi consumido.
export function prenderTabDialogo(el, event) {
  // Evento ilegivel (getter que lanca, preventDefault nao-funcao
  // 'false' truthy) nao derruba o trap: preventDefault so vale
  // funcao de verdade e shift so booleano (mesma regua das flags).
  let ehTab = false;
  let shift = false;
  try {
    ehTab = event?.code === 'Tab' || event?.key === 'Tab';
    shift = event?.shiftKey === true;
  } catch { return false; }
  if (!ehTab) return false;
  const impedir = () => {
    try {
      if (typeof event?.preventDefault === 'function') event.preventDefault();
    } catch { /* evento quebrado: o foco ainda circula abaixo */ }
  };
  const focaveis = focaveisDialogo(el);
  if (!focaveis.length) { impedir(); return true; }
  let ativo = null;
  try { ativo = el?.ownerDocument?.activeElement ?? event?.target ?? null; }
  catch { ativo = null; }
  const indice = focaveis.indexOf(ativo);
  if (indice === -1) {
    impedir();
    // Foco num elemento do dialogo fora da ordem do Tab (painel
    // tabindex=-1 de controles/creditos do menu inicial): o Tab
    // segue a ordem do DOM a partir dele — pular p/ o primeiro
    // focavel fazia os links de creditos inalcancaveis pelo teclado
    // (abrir creditos foca o painel; Tab voltava p/ o Jogar).
    // Fora do dialogo (body/HUD atras do modal), volta p/ a ponta.
    let destino = null;
    try {
      if (ativo && el?.contains?.(ativo)
        && typeof ativo.compareDocumentPosition === 'function') {
        // 4 = DOCUMENT_POSITION_FOLLOWING, 2 = PRECEDING.
        destino = shift
          ? [...focaveis].reverse()
            .find((f) => ativo.compareDocumentPosition(f) & 2)
          : focaveis.find((f) => ativo.compareDocumentPosition(f) & 4);
      }
    } catch { destino = null; }
    focar(destino ?? (shift ? focaveis[focaveis.length - 1] : focaveis[0]));
    return true;
  }
  if (!shift && indice === focaveis.length - 1) {
    impedir();
    focar(focaveis[0]);
    return true;
  }
  if (shift && indice === 0) {
    impedir();
    focar(focaveis[focaveis.length - 1]);
    return true;
  }
  return false;
}
