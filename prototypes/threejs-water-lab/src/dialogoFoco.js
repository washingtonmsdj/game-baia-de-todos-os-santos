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
import { parseJsonEstrito } from './runtime/jsonEstrito.mjs';

export function elementoUtilizavel(el) {
  return el && (typeof el === 'object' || typeof el === 'function') ? el : null;
}
// Consulta de sub-elemento das telas (SSOT): querySelector presente
// mas nao-funcao ('false' truthy, fake/lab), getter que lanca ou
// consulta que lanca valem sub-elemento ausente declarado — o ?.
// so protege null/undefined e lancava TypeError/erro cru na
// criacao, em vez do erro declarado de markup ausente de quem
// exige o filho (menu inicial) ou do ausente de quem o tolera.
// Retorno primitivo idem: nao recebe hidden/value/textContent e
// lancava na primeira escrita do render. Filho sao segue exato.
export function consultarElemento(el, seletor) {
  try {
    if (typeof el?.querySelector !== 'function') return null;
    return elementoUtilizavel(el.querySelector(seletor));
  } catch { return null; }
}
export function ligarOuvinte(alvo, evento, fn, opcoes) {
  try {
    if (typeof alvo?.addEventListener !== 'function') return false;
    alvo.addEventListener(evento, fn, opcoes);
    return true;
  } catch { return false; }
}
export function desligarOuvinte(alvo, evento, fn, opcoes) {
  try {
    if (typeof alvo?.removeEventListener !== 'function') return false;
    alvo.removeEventListener(evento, fn, opcoes);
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
// Escrita de campo do elemento (SSOT das telas): sub-elemento
// objeto com setter hostil/congelado (fake/lab, DOM reaproveitado)
// lancava na escrita crua de hidden/disabled/textContent/
// innerHTML/value/checked/title e derrubava criacao/render
// inteiro, apagando os campos saos ao lado — a consulta ja
// valia ausente p/ primitivo, faltava o objeto ilegivel.
// Campo que lanca vale sem DOM naquele campo; o estado calculado
// e os vizinhos seguem exatos. Elemento real segue valendo.
export function escreverCampo(el, chave, valor) {
  try {
    if (!elementoUtilizavel(el)) return false;
    el[chave] = valor;
    return true;
  } catch { return false; }
}
// Fronteira de opcoes das telas (SSOT pausa/ajuda): objeto plano
// ou vazio, e cada campo lido uma vez so e protegido — getter que
// lanca derrubava a criacao na desestruturacao/leitura crua em vez
// de valer o padrao declarado do campo, sem apagar os demais
// (mesma regra das settings/modos da ajuda).
export const objetoOpcoes = (valor) => {
  // Proxy revogado lanca ate no Array.isArray: ilegivel vale {}
  // declarado, como primitivo/array, sem derrubar a criacao.
  try {
    return valor && typeof valor === 'object' && !Array.isArray(valor) ? valor : {};
  } catch { return {}; }
};
// Lista da fronteira das telas (dicas/anuncios/fila pre-menu):
// Array.isArray cru lanca em proxy revogado e length/indice com
// getter hostil derrubava a funcao pura que so devia degradar p/
// lista vazia/sem o item ilegivel. Fotografia com teto: length
// lido uma vez, item ilegivel vale undefined (quem le filtra o
// tipo), sem apagar os itens saos ao lado.
export const listaOpcoes = (valor) => {
  try {
    if (!Array.isArray(valor)) return [];
    const total = valor.length;
    if (!Number.isInteger(total) || total < 0) return [];
    const itens = [];
    for (let i = 0; i < Math.min(total, 10000); i++) {
      try { itens.push(valor[i]); } catch { itens.push(undefined); }
    }
    return itens;
  } catch { return []; }
};
export const campoOpcoes = (opcoes, chave, padrao) => {
  try {
    const valor = opcoes[chave];
    return valor === undefined ? padrao : valor;
  } catch { return padrao; }
};
// Leitura de JSON do storage (SSOT pausa/menu/save/recorde/resumo):
// as chaves do jogo guardam schema pequeno (settings ~247 bytes,
// save ~381), mas campo desconhecido gigante/corrompido na chave
// era parseado inteiro pelo parser estrito a cada boot — sonda:
// 5 MB de lixo custavam ~1,4 s por chave (a camera e lida 2x na
// criacao do menu), congelando justamente o PC fraco antes do
// menu responder, e a limpeza na escrita so vinha depois de
// parsear o gigante de novo. Acima do teto reprova nomeado sem
// truncar fingindo leitura: cada leitor cai no declarado dele
// (padrao/null/descarte do save) e a proxima escrita grava a
// forma limpa do schema. Teto de sanidade do dado, com folga de
// >500x sobre o schema real (e acima do lixo de 200 KB que a
// limpeza campo a campo ja provou preservar o campo sao ao
// lado) — nao e teto de qualidade/tier.
// Ausente (null/undefined) vale null; nao-texto reprova como o
// parser estrito ja reprovava.
export const TEXTO_JSON_STORAGE_MAX = 262144;
export const parseJsonStorage = (texto) => {
  if (texto === null || texto === undefined) return null;
  if (typeof texto !== 'string' || texto.length > TEXTO_JSON_STORAGE_MAX) {
    throw new SyntaxError(
      `JSON de storage fora da regua (teto ${TEXTO_JSON_STORAGE_MAX} caracteres)`);
  }
  return parseJsonEstrito(texto);
};
// Escrita em storage conferida por releitura (SSOT pausa/menu/
// save): setItem/removeItem que engole sem lancar (storage
// quebrado/hostil) declarava sucesso — rodape prometia
// configuracoes salvas, autosave declarava gravado e Recomecar
// declarava save apagado com tudo fora do disco (ou o save velho
// ainda la p/ o Continuar retomar). So vale gravado/apagado o
// que a releitura prova; ilegivel/divergente vale false
// declarado, sessao segue em memoria.
export const gravarStorageConferido = (storage, chave, texto) => {
  try {
    if (typeof storage?.setItem !== 'function'
      || typeof storage?.getItem !== 'function') return false;
    storage.setItem(chave, texto);
    return storage.getItem(chave) === texto;
  } catch { return false; }
};
export const apagarStorageConferido = (storage, chave) => {
  try {
    if (typeof storage?.removeItem !== 'function'
      || typeof storage?.getItem !== 'function') return false;
    storage.removeItem(chave);
    const restante = storage.getItem(chave);
    return restante === null || restante === undefined;
  } catch { return false; }
};
// Fronteira de evento das telas (SSOT pausa/ajuda/menu inicial):
// campo fotografado uma vez e protegido — getter que lanca em
// target/code/key/repeat/modificador/value/checked derrubava o
// handler global em vez de valer sem acao/mudanca declarada, e
// flag coagida ('false' truthy) engolia a tecla (Esc/H/seta).
// Ilegivel e distinto de ausente: quem le decide (sem mudanca
// no change, padrao no keydown), sem apagar o campo sao ao lado.
export const CAMPO_ILEGIVEL = Symbol('campo-ilegivel');
export const campoEvento = (alvo, chave) => {
  try { return alvo?.[chave]; } catch { return CAMPO_ILEGIVEL; }
};
// preventDefault/stopPropagation so valem funcao de verdade:
// presente mas nao-funcao ('false' truthy) lancava TypeError no
// ?.() antes de fechar o painel/mover o foco (mesma regra do
// trap de Tab abaixo).
export const impedirEvento = (event, metodo = 'preventDefault') => {
  try {
    const fn = event?.[metodo];
    if (typeof fn !== 'function') return false;
    fn.call(event);
    return true;
  } catch { return false; }
};

// Atalhos das telas (Esc/P/H, regra unica pausa/ajuda): so o
// `code` (posicao fisica) era lido — teclado virtual/remoto/
// tecnologia assistiva que so manda `key`, e layout onde a letra
// P/H mora noutra posicao (Dvorak), nao alternava nada, embora a
// ajuda prometa a tecla pela letra. O menu inicial e o trap de
// Tab ja aceitavam key ou code; aqui idem, com code/key lidos
// uma vez so e protegidos. Letra maiuscula (Caps/Shift) vale a
// mesma, como ja valia pelo code. Ilegivel vale sem atalho.
export const atalhosTecla = (event) => {
  const codigo = campoEvento(event, 'code');
  const tecla = campoEvento(event, 'key');
  const letra = typeof tecla === 'string' && tecla.length === 1
    ? tecla.toLowerCase() : null;
  return {
    escape: codigo === 'Escape' || tecla === 'Escape',
    p: codigo === 'KeyP' || letra === 'p',
    h: codigo === 'KeyH' || letra === 'h',
  };
};

// Clique no fundo fecha o modal (pausa/ajuda, regra unica): o
// navegador dispara o click no ancestral comum de onde pressionou
// e onde soltou — arrastar a selecao de texto ou a scrollbar do
// cartao e soltar fora gerava click com target no fundo e fechava
// o modal no meio da leitura/ajuste, perdendo o lugar. So fecha
// quando o gesto inteiro (pressionar E soltar) e no fundo; clique
// sem gesto de ponteiro (sintetico/tecnologia assistiva) segue
// fechando como antes. Botao nao-primario nao arma o gesto (menu
// de contexto dentro do cartao nao suprime o proximo clique), e
// dispose e terminal tambem p/ handler ja enfileirado.
export function ligarFecharCliqueFundo(el, fechar) {
  let ativo = true;
  let pressionouNoFundo = null;
  let soltouNoFundo = null;
  const primario = (event) => {
    const botao = campoEvento(event, 'button');
    return botao === undefined || botao === null || botao === 0;
  };
  const aoPointerDown = (event) => {
    if (!ativo || !primario(event)) return;
    pressionouNoFundo = campoEvento(event, 'target') === el;
    soltouNoFundo = null;
  };
  const aoPointerUp = (event) => {
    if (!ativo || !primario(event)) return;
    soltouNoFundo = campoEvento(event, 'target') === el;
  };
  const aoPointerCancel = () => {
    pressionouNoFundo = null;
    soltouNoFundo = null;
  };
  const aoClick = (event) => {
    if (!ativo) return;
    const gesto = pressionouNoFundo !== null || soltouNoFundo !== null;
    const fundo = campoEvento(event, 'target') === el
      && (!gesto || (pressionouNoFundo === true && soltouNoFundo === true));
    pressionouNoFundo = null;
    soltouNoFundo = null;
    if (fundo) fechar();
  };
  ligarOuvinte(el, 'pointerdown', aoPointerDown);
  ligarOuvinte(el, 'pointerup', aoPointerUp);
  ligarOuvinte(el, 'pointercancel', aoPointerCancel);
  ligarOuvinte(el, 'click', aoClick);
  return () => {
    ativo = false;
    desligarOuvinte(el, 'pointerdown', aoPointerDown);
    desligarOuvinte(el, 'pointerup', aoPointerUp);
    desligarOuvinte(el, 'pointercancel', aoPointerCancel);
    desligarOuvinte(el, 'click', aoClick);
  };
}

// Documento/ativo/foco do render das telas: ownerDocument com
// getter hostil, activeElement ilegivel ou focus nao-funcao
// ('false' truthy) lancavam no render da pausa/ajuda/menu em vez
// de valer sem foco capturado/devolvido declarado.
export const documentoElemento = (el) => {
  const doc = campoEvento(el, 'ownerDocument');
  return doc && typeof doc === 'object' ? doc : null;
};
export const elementoAtivo = (el) => {
  const doc = documentoElemento(el);
  if (!doc) return null;
  const ativo = campoEvento(doc, 'activeElement');
  return ativo === CAMPO_ILEGIVEL ? null : ativo ?? null;
};
export const focarElemento = (alvo) => {
  try {
    const fn = alvo?.focus;
    if (typeof fn !== 'function') return false;
    fn.call(alvo);
    return true;
  } catch { return false; }
};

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
