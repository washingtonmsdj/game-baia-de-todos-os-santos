// Tela de ajuda/controles do jogo (Bay of All Saints, slice urbano).
// Núcleo puro (dados + HTML escapado) + ligação DOM mínima, sem
// dependência de Three.js: testável com elemento falso, sem navegador.
// As teclas abaixo espelham o código real (urbanPlayer.js,
// veiculoDirigivel.js, agua-nado-barco-runtime.js, main.js) — se uma
// tecla mudar lá, mudar aqui e no teste junto.
import { textoObjetivoMissao } from './objetivoTutorial.js';
import { creditosHtml } from './creditosCore.mjs';
import { escaparHtml as escapar } from './erroCore.mjs';
import { abrirDialogoFoco, fecharDialogoFoco, focaveisDialogo, prenderTabDialogo, elementoUtilizavel, ligarOuvinte, desligarOuvinte, ligarFecharCliqueFundo, definirAtributo, marcarDataset, lerDataset, objetoOpcoes, campoOpcoes, campoEvento, atalhosTecla, escreverCampo, elementoAtivo, focarElemento } from './dialogoFoco.js';

export const SECOES_AJUDA = [
  {
    titulo: 'Objetivo',
    linhas: [
      // Primeira linha vem de textoObjetivoMissao (fonte unica,
      // objetivoTutorial.js) conforme o estado real da missao.
      ['—', 'Siga as etapas do painel do objetivo (tecla O): minimapa e bússola apontam o próximo waypoint do caminho a pé, não o destino final em linha reta.'],
      ['—', 'Atravesse na faixa e espere o sinal de pedestres. Sinais e travessia são adaptações provisórias de gameplay; os limites da circulação acompanham as superfícies implementadas.'],
    ],
  },
  {
    titulo: 'Mapa e objetivo',
    linhas: [
      ['M', 'minimapa: vista geral → perto de você (segue o jogador, com a rua atual) → oculto'],
      ['B', 'bússola de marcos: rumo, rua atual e o waypoint do objetivo (seta dourada na borda quando ele está fora da vista)'],
      ['O', 'painel do objetivo: etapa atual, distância de rota até o destino e dica'],
      ['—', 'O marcador dourado aponta o próximo waypoint do caminho a pé — não siga a linha reta até o destino final pela escarpa.'],
    ],
  },
  {
    titulo: 'A pé',
    linhas: [
      ['W A S D', 'mover'],
      ['Mouse', 'olhar (capturado ao sair do top-down com C, ao sair do carro e ao clicar em Jogar/na cena; se soltar, clique na cena; Esc solta)'],
      ['Setas', 'olhar sem mouse'],
      ['Shift (esquerdo ou direito)', 'correr'],
      ['Espaço', 'pular'],
      ['R', 'voltar ao início'],
      ['H', 'abrir/fechar esta ajuda (o jogo pausa com ela aberta)'],
      ['Esc ou P', 'menu de pausa e configurações (qualidade, FPS, FOV, sensibilidade, som, HUD)'],
      ['Esc', 'fechar a ajuda / fechar a pausa e continuar'],
    ],
  },
  {
    titulo: 'Câmera',
    linhas: [
      ['C', 'alternar câmera: top-down (padrão ao abrir) → terceira pessoa → primeira pessoa (sair do top-down captura o mouse)'],
      ['Roda do mouse', 'zoom: altura no top-down, distância na terceira pessoa'],
      ['V', 'trocar o ombro da câmera na terceira pessoa (esquerda/direita, fica salvo)'],
      ['Botão direito (segurar)', 'mirar na terceira pessoa: aproxima, fecha o FOV e mostra o retículo'],
      ['Arrastar / Q E', 'girar a vista no top-down (E só fora do carro)'],
      ['—', 'o modo e o zoom escolhidos ficam salvos para a próxima abertura'],
    ],
  },
  {
    titulo: 'Botões e vista do circuito',
    linhas: [
      ['Jogar', 'entrar a pé e capturar o mouse'],
      ['Reiniciar · R', 'voltar ao ponto inicial'],
      ['Ver circuito', 'vista orbital do cruzamento: arrastar gira, roda do mouse aproxima/afasta; clique de novo (ou em Jogar) para voltar a pé'],
      ['Ajuda · H', 'esta tela'],
      ['Pausa · Esc', 'pausar e ajustar configurações'],
    ],
  },
  {
    titulo: 'Carro experimental (?vehicle=1)',
    modo: 'vehicle',
    linhas: [
      ['E', 'entrar no carro / sair (só parado)'],
      ['W / ↑', 'acelerar'],
      ['S / ↓', 'frear / ré'],
      ['A D / ← →', 'virar'],
      ['Espaço', 'freio de mão'],
      ['R', 'voltar ao spawn do carro'],
    ],
  },
  {
    titulo: 'Água, nado e barco (?costa=1&water=1)',
    modo: 'water',
    linhas: [
      ['W A S D + mouse', 'nadar'],
      ['Q', 'mergulhar / descer'],
      ['E ou Espaço', 'subir'],
      ['F', 'embarcar / desembarcar (perto do barco)'],
      ['W / S', 'no barco: acelerar / ré'],
      ['A / D', 'no barco: leme'],
    ],
  },
];

export const MODOS_AJUDA = [
  ['traffic', '?traffic=1', 'tráfego experimental (em terrain_review ele só liga com esta flag)'],
  ['vehicle', '?vehicle=1', 'carro dirigível experimental'],
  ['water', '?costa=1&water=1', 'água, nado e barco (water implica costa)'],
  ['audio', '?costa=1&water=1&audio=1', 'som ambiente da água (começa após um clique/tecla)'],
  ['npcReal', '?npc=real', 'NPCs no grafo pedonal real drapeado'],
  ['npcCalcada', '?npc=calcada', 'NPCs na rede de calçada com paradas ligadas'],
  ['viagem', '?viagem=1', 'carros da IA em viagens origem→destino pelo grafo viário'],
];
// Congelado fundo (mesma regua dos vocabularios clima/camera):
// importador mutando secao/linha/modo reescrevia a ajuda e as
// chaves de modo derivadas abaixo em silencio.
for (const secao of SECOES_AJUDA) {
  for (const linha of secao.linhas) Object.freeze(linha);
  Object.freeze(secao.linhas);
  Object.freeze(secao);
}
Object.freeze(SECOES_AJUDA);
for (const modo of MODOS_AJUDA) Object.freeze(modo);
Object.freeze(MODOS_AJUDA);

// Modos da sessao sao booleanos de verdade: truthy coagido
// ('false', 1, objeto) declarava modo ligado que nao esta, e
// htmlAjuda(null) lancava em vez de declarar tudo desligado.
// Regua unica htmlAjuda/createHelpScreen/setModes: so === true
// liga, missaoCompleta so true/false (resto = carregando/neutro),
// chave desconhecida nao vaza p/ o snapshot. Chave ausente segue
// ausente (snapshot nao muda de forma).
const CHAVES_MODO_AJUDA = [...new Set([
  ...SECOES_AJUDA.map((secao) => secao.modo).filter(Boolean),
  ...MODOS_AJUDA.map(([chave]) => chave),
  'terrainReview',
])];
function normalizarModesAjuda(modesBrutos) {
  // objetoOpcoes (SSOT telas): proxy revogado lancava no
  // Array.isArray cru em vez de valer modos desligados/neutros.
  const modes = objetoOpcoes(modesBrutos);
  const normalizados = {};
  // Cada campo e lido uma vez so, protegido: getter que lanca (ou
  // Proxy cujo `in` lanca) derrubava htmlAjuda/setModes em vez de
  // valer modo desligado/neutro, e missaoCompleta era lido ate 3x
  // — getter mutante (false na 1a leitura, true na 2a) virava o
  // neutro null em vez do false declarado. Ilegivel vale ausente,
  // sem apagar os demais (mesma regra das settings da pausa).
  const campo = (chave) => {
    try { return chave in modes ? { presente: true, valor: modes[chave] } : null; }
    catch { return null; }
  };
  for (const chave of CHAVES_MODO_AJUDA) {
    const lido = campo(chave);
    if (lido) normalizados[chave] = lido.valor === true;
  }
  const missao = campo('missaoCompleta');
  if (missao) {
    normalizados.missaoCompleta = missao.valor === true ? true
      : missao.valor === false ? false : null;
  }
  return normalizados;
}

// HTML da tela a partir dos modos ligados nesta sessão. Modo ausente =
// desligado declarado; nada aqui aprova terrain_review nem inventa tecla.
export function htmlAjuda(modesBrutos = {}) {
  const modes = normalizarModesAjuda(modesBrutos);
  const secoes = SECOES_AJUDA.map((secao) => {
    const linhasSecao = secao.titulo === 'Objetivo'
      ? [['—', textoObjetivoMissao(modes.missaoCompleta ?? null)], ...secao.linhas.slice(1)]
      : secao.linhas;
    const estado = secao.modo
      ? ` <span class="help-badge" data-modo="${escapar(secao.modo)}" data-ligado="${modes[secao.modo] ? 'true' : 'false'}">${modes[secao.modo] ? 'ligado nesta sessão' : 'desligado — ligue pela URL'}</span>`
      : '';
    const linhas = linhasSecao
      .map(([tecla, acao]) => `<div class="help-linha"><kbd>${escapar(tecla)}</kbd><span>${escapar(acao)}</span></div>`)
      .join('');
    return `<section class="help-secao"><h3>${escapar(secao.titulo)}${estado}</h3>${linhas}</section>`;
  }).join('');
  const modos = MODOS_AJUDA.map(([chave, flag, descricao]) =>
    `<div class="help-linha"><kbd>${escapar(flag)}</kbd><span>${escapar(descricao)} — <strong>${modes[chave] ? 'ligado' : 'desligado'}</strong></span></div>`,
  ).join('');
  const terreno = modes.terrainReview
    ? '<p class="help-aviso">Estado honesto: o slice segue em <strong>terrain_review</strong> (não aprovado). Tráfego, carro, água e NPCs dos modos acima são experimentais/opt-in.</p>'
    : '';
  return `<div class="help-card" role="dialog" aria-modal="true" aria-labelledby="help-titulo">
    <button type="button" class="help-fechar" data-help-close aria-label="Fechar ajuda">Fechar · Esc</button>
    <h2 id="help-titulo">Bay of All Saints — controles e ajuda</h2>
    ${terreno}
    ${secoes}
    <section class="help-secao"><h3>Modos experimentais (URL)</h3>${modos}</section>
    <section class="help-secao"><h3>Créditos e licenças</h3>${creditosHtml(escapar)}</section>
    <p class="help-rodape">H abre/fecha · Esc fecha · clique fora do cartão fecha. Com a ajuda aberta o jogo pausa.</p>
  </div>`;
}

// Liga a tela a um elemento (#help-screen). H alterna, Esc fecha,
// clique no fundo ou no botão Fechar fecha. onToggle(open) avisa o
// main (pausar o jogo e soltar o mouse ao abrir).
export function createHelpScreen(el, opcoesBrutas = {}) {
  el = elementoUtilizavel(el);
  if (!el) throw new Error('createHelpScreen: elemento #help-screen ausente');
  // Fronteira de opcoes (regua unica objetoOpcoes/campoOpcoes do
  // dialogoFoco.js, SSOT telas): null/primitivo nao derruba a
  // criacao, getter que lanca num campo vale o padrao declarado
  // dele sem apagar os demais, e callback so vale funcao de
  // verdade — isBlocked/onToggle 'false' (truthy) lancavam
  // TypeError ao abrir, com o estado ja mudado.
  const opcoes = objetoOpcoes(opcoesBrutas);
  const modes = campoOpcoes(opcoes, 'modes', {});
  const button = elementoUtilizavel(campoOpcoes(opcoes, 'button', null));
  const onToggleBruto = campoOpcoes(opcoes, 'onToggle', null);
  const onToggle = typeof onToggleBruto === 'function' ? onToggleBruto : null;
  const isBlockedBruto = campoOpcoes(opcoes, 'isBlocked', null);
  const isBlocked = typeof isBlockedBruto === 'function' ? isBlockedBruto : null;
  let open = false;
  let disposed = false;
  let focoAnterior = null;
  let currentModes = normalizarModesAjuda(modes);

  function render() {
    // Reescrever o innerHTML destroi o controle focado (Fechar/link
    // de creditos): setModes com a ajuda aberta e open() idempotente
    // derrubavam o foco p/ o body atras do modal aria-modal, sem o
    // trap saber de onde partir. Captura a posicao entre os
    // focaveis (dialogoFoco.js, regra unica) e devolve ao
    // equivalente depois do render, como a pausa ja faz.
    const ativo = elementoAtivo(el);
    const indiceFoco = open ? focaveisDialogo(el).indexOf(ativo) : -1;
    escreverCampo(el, 'innerHTML', htmlAjuda(currentModes));
    escreverCampo(el, 'hidden', !open);
    marcarDataset(el, 'open', open ? 'true' : 'false');
    definirAtributo(button, 'aria-expanded', open ? 'true' : 'false');
    if (open && indiceFoco >= 0) {
      const focaveis = focaveisDialogo(el);
      const alvo = focaveis[Math.min(indiceFoco, focaveis.length - 1)];
      // Sem preventScroll: o render recria o cartao rolavel
      // (.help-card overflow:auto, scrollTop volta a 0) e devolver
      // o foco a um link de creditos do fim sem rolar deixava o
      // foco fora da vista — mesma regra do dialogoFoco.js.
      focarElemento(alvo);
    }
  }
  function setOpen(next) {
    if (disposed) return open;
    const value = Boolean(next);
    if (value && isBlocked?.()) return open;
    if (value === open) { render(); return open; }
    open = value;
    render();
    // Dialogo modal: abrir leva o foco p/ Fechar, fechar devolve a
    // quem abriu (dialogoFoco.js, regra unica pausa/ajuda).
    if (open) focoAnterior = abrirDialogoFoco(el, '[data-help-close]');
    else { fecharDialogoFoco(focoAnterior, button); focoAnterior = null; }
    if (onToggle) onToggle(open);
    return open;
  }
  const api = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!open),
    isOpen: () => open,
    setModes(next = {}) {
      if (disposed) return;
      currentModes = { ...currentModes, ...normalizarModesAjuda(next) }; render();
    },
    snapshot: () => ({ open, modes: { ...currentModes }, disposed }),
    // HMR/recriacao: sem dispose, o keydown global da instancia velha
    // alternava junto com a nova (H abria e fechava no mesmo toque).
    // Idempotente e terminal, como pausa/boot.
    dispose() {
      if (disposed) return api.snapshot();
      disposed = true;
      desligarOuvinte(el, 'click', aoClicar);
      desligarCliqueFundo();
      desligarOuvinte(button, 'click', aoBotao);
      if (aoTecla) desligarOuvinte(globalThis, 'keydown', aoTecla);
      return api.snapshot();
    },
  };

  // Dispose terminal tambem p/ handler ja enfileirado/capturado:
  // removeEventListener nao cancela evento em voo (mesma regra da
  // pausa/boot). Sem a guarda, o Tab enfileirado da instancia morta
  // seguia preso no trap dela, com o foco atras do modal novo.
  const aoClicar = (event) => {
    if (disposed) return;
    // Alvo fotografado uma vez e protegido (regua campoEvento,
    // SSOT das telas): getter hostil em target derrubava o clique
    // em vez de valer sem acao, como ja valia na pausa.
    const alvo = campoEvento(event, 'target');
    if (lerDataset(alvo, 'helpClose') !== undefined) api.close();
  };
  ligarOuvinte(el, 'click', aoClicar);
  // Fundo so fecha com o gesto inteiro nele (dialogoFoco.js):
  // arrastar selecao/scrollbar do cartao e soltar fora nao fecha.
  const desligarCliqueFundo = ligarFecharCliqueFundo(el, () => {
    if (!disposed) api.close();
  });
  const aoBotao = () => { if (!disposed) api.toggle(); };
  ligarOuvinte(button, 'click', aoBotao);
  let aoTecla = null;
  if (typeof addEventListener === 'function') {
    aoTecla = (event) => {
      if (disposed) return;
      // Campos fotografados uma vez e protegidos, flag so booleana
      // de verdade (regua campoEvento, SSOT das telas): getter
      // hostil em repeat/modificador/target/tagName derrubava o
      // handler global, e repeat:'false' (truthy) engolia o H/Esc
      // que alterna/fecha a ajuda — mesma fronteira da pausa.
      if (campoEvento(event, 'repeat') === true
        || campoEvento(event, 'ctrlKey') === true
        || campoEvento(event, 'metaKey') === true
        || campoEvento(event, 'altKey') === true) return;
      if (open && prenderTabDialogo(el, event)) return;
      // H digitado num controle (ex.: select da pausa) e do controle.
      const alvo = campoEvento(event, 'target');
      const emCampo = campoEvento(alvo, 'isContentEditable') === true
        || ['INPUT', 'SELECT', 'TEXTAREA'].includes(campoEvento(alvo, 'tagName'));
      // Atalho pela letra ou pela posicao (atalhosTecla, SSOT
      // das telas): so-code ignorava teclado virtual/layout onde
      // o H mora noutra posicao.
      const atalho = atalhosTecla(event);
      if (atalho.h && !emCampo) api.toggle();
      else if (atalho.escape && open && !emCampo) api.close();
    };
    addEventListener('keydown', aoTecla);
  }
  render();
  return api;
}
