// Tela de ajuda/controles do jogo (Bay of All Saints, slice urbano).
// Núcleo puro (dados + HTML escapado) + ligação DOM mínima, sem
// dependência de Three.js: testável com elemento falso, sem navegador.
// As teclas abaixo espelham o código real (urbanPlayer.js,
// veiculoDirigivel.js, agua-nado-barco-runtime.js, main.js) — se uma
// tecla mudar lá, mudar aqui e no teste junto.

export const SECOES_AJUDA = [
  {
    titulo: 'Objetivo',
    linhas: [
      ['—', 'Caminhe pelo passeio da Rua Chile, espere o sinal de pedestres e atravesse a faixa. Observe os carros formando fila e saindo no verde.'],
      ['—', 'O teste abrange Rua Chile, Ladeira da Praça, Rua da Ajuda e Rua das Vassouras. Sinais e travessia são adaptações provisórias de gameplay; os limites da circulação acompanham as superfícies implementadas.'],
    ],
  },
  {
    titulo: 'A pé',
    linhas: [
      ['W A S D', 'mover'],
      ['Mouse', 'olhar (capturado ao sair do top-down com C, ao sair do carro e ao clicar em Jogar/na cena; se soltar, clique na cena; Esc solta)'],
      ['Setas', 'olhar sem mouse'],
      ['Shift esquerdo', 'correr'],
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
    titulo: 'Água, nado e barco (?water=1)',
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
  ['water', '?water=1', 'água, nado e barco'],
  ['audio', '?water=1&audio=1', 'som ambiente da água (começa após um clique/tecla)'],
  ['npcReal', '?npc=real', 'NPCs no grafo pedonal real drapeado'],
  ['npcCalcada', '?npc=calcada', 'NPCs na rede de calçada com paradas ligadas'],
  ['viagem', '?viagem=1', 'carros da IA em viagens origem→destino pelo grafo viário'],
];

const escapar = (valor) => String(valor ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

// HTML da tela a partir dos modos ligados nesta sessão. Modo ausente =
// desligado declarado; nada aqui aprova terrain_review nem inventa tecla.
export function htmlAjuda(modes = {}) {
  const secoes = SECOES_AJUDA.map((secao) => {
    const estado = secao.modo
      ? ` <span class="help-badge" data-modo="${escapar(secao.modo)}" data-ligado="${modes[secao.modo] ? 'true' : 'false'}">${modes[secao.modo] ? 'ligado nesta sessão' : 'desligado — ligue pela URL'}</span>`
      : '';
    const linhas = secao.linhas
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
    <p class="help-rodape">H abre/fecha · Esc fecha · clique fora do cartão fecha. Com a ajuda aberta o jogo pausa.</p>
  </div>`;
}

// Liga a tela a um elemento (#help-screen). H alterna, Esc fecha,
// clique no fundo ou no botão Fechar fecha. onToggle(open) avisa o
// main (pausar o jogo e soltar o mouse ao abrir).
export function createHelpScreen(el, { modes = {}, onToggle = null, button = null } = {}) {
  if (!el) throw new Error('createHelpScreen: elemento #help-screen ausente');
  let open = false;
  let currentModes = { ...modes };

  function render() {
    el.innerHTML = htmlAjuda(currentModes);
    el.hidden = !open;
    if (el.dataset) el.dataset.open = open ? 'true' : 'false';
    if (button?.setAttribute) button.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function setOpen(next) {
    const value = Boolean(next);
    if (value === open) { render(); return open; }
    open = value;
    render();
    if (onToggle) onToggle(open);
    return open;
  }
  const api = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!open),
    isOpen: () => open,
    setModes(next = {}) { currentModes = { ...currentModes, ...next }; render(); },
    snapshot: () => ({ open, modes: { ...currentModes } }),
  };

  el.addEventListener?.('click', (event) => {
    if (event?.target === el || event?.target?.dataset?.helpClose !== undefined) api.close();
  });
  button?.addEventListener?.('click', () => api.toggle());
  if (typeof addEventListener === 'function') {
    addEventListener('keydown', (event) => {
      if (event?.repeat) return;
      if (event?.code === 'KeyH') api.toggle();
      else if (event?.code === 'Escape' && open) api.close();
    });
  }
  render();
  return api;
}
