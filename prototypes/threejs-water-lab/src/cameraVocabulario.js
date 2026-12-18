// Vocabulario da camera: fonte unica da chave persistida, dos modos
// canonicos, dos rotulos e dos aliases de ?camera=. Puro (sem three)
// para o menu inicial e os testes importarem sem arrastar o runtime.
// Quem posiciona a camera e o cameraModos.js; quem persiste o modo
// escolhido e o main/menu, sempre no nome canonico daqui.
export const CAMERA_KEY = 'bay-camera-v1';
export const MODOS = Object.freeze(['top-down', 'terceira-pessoa', 'primeira-pessoa']);
export const ROTULOS_MODO_CAMERA = Object.freeze({
  'top-down': 'de cima (top-down)',
  'terceira-pessoa': 'terceira pessoa',
  'primeira-pessoa': 'primeira pessoa',
});
// Aliases so para entrada de URL (?camera=td|tp|fp); storage e menu
// usam o nome canonico, sem traducao em nenhuma direcao.
export const ALIASES = Object.freeze({
  td: 'top-down', 'top-down': 'top-down', topdown: 'top-down',
  tp: 'terceira-pessoa', '3p': 'terceira-pessoa', 'terceira-pessoa': 'terceira-pessoa',
  fp: 'primeira-pessoa', '1p': 'primeira-pessoa', 'primeira-pessoa': 'primeira-pessoa',
});

// Delta da roda em pixels equivalentes, fonte unica dos dois zooms
// (top-down e 3a pessoa): o WheelEvent muda de unidade por navegador
// — Chrome manda deltaMode 0 (pixels, ~100/notch), Firefox manda
// deltaMode 1 (linhas, 3/notch) e alguns dispositivos deltaMode 2
// (paginas). Ler o deltaY cru fazia 1 notch valer +11,6% no Chrome
// e +0,33% no Firefox (zoom praticamente morto). Linha = 40 px e
// pagina = 800 px sao os fatores usuais de normalizacao; modo
// desconhecido/ausente segue pixel, como antes. Nao-finito = null
// (handler nao amostra nem preventDefault). Delta finito gigante
// satura: sem teto, 1e308 paginas viravam Infinity, o exp() do
// top-down estourava a altura p/ Infinity e o clamp de estado
// quebrado resetava o zoom p/ 44 m em vez de saturar no teto de
// 150 m. 10000 px ja leva qualquer zoom ao limite nos dois modos.
const DELTA_RODA_MAX_PX = 10000;
export function deltaRodaPixels(deltaY, deltaMode) {
  if (!Number.isFinite(deltaY)) return null;
  const fator = deltaMode === 1 ? 40 : deltaMode === 2 ? 800 : 1;
  return Math.min(DELTA_RODA_MAX_PX,
    Math.max(-DELTA_RODA_MAX_PX, deltaY * fator));
}

export function modoPorNome(nome, padrao = 'top-down') {
  // Só texto de verdade, aparado: objeto coagido ({toString:()=>'tp'})
  // inventava modo, objeto sem protótipo lançava na conversão e
  // ' tp ' (storage/URL editado à mão) caía no padrão sem motivo.
  // Só alias próprio: 'constructor'/'__proto__' herdados do protótipo
  // vazavam como "modo" e derrubavam o boot via ?camera=constructor.
  const canonico = (valor) => {
    if (typeof valor !== 'string') return null;
    const chave = valor.trim().toLowerCase();
    return Object.hasOwn(ALIASES, chave) ? ALIASES[chave] : null;
  };
  // O padrão passa pela mesma régua (alias vira canônico, inválido
  // cai em top-down); null segue sentinela declarada de "sem modo"
  // para quem valida o destino antes de trocar.
  return canonico(nome) ?? (padrao === null ? null
    : canonico(padrao) ?? 'top-down');
}
