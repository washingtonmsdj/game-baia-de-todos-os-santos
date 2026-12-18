// SSOT de clima (onda 5, crítico #6): a lista de climas existia em
// cinco lugares (pauseMenu, climaAudio, visualLife, ceu-core e duas
// cópias inline no main) e divergência caía em 'dia' calado. Aqui é o
// único lugar que declara os climas; paletas/presets por clima seguem
// nos módulos donos (visualLife, ceu-core), indexados por estes nomes.
export const CLIMAS = Object.freeze(['dia', 'crepusculo', 'nevoa', 'chuva']);
export const CLIMA_PADRAO = 'dia';
export const ROTULOS_CLIMA = Object.freeze({
  dia: 'Dia', crepusculo: 'Crepúsculo', nevoa: 'Névoa da manhã', chuva: 'Chuva leve',
});

export const climaValido = (valor) => CLIMAS.includes(valor);

// Resolve um valor qualquer declarando o fallback, em vez de cair em
// 'dia' em silêncio: quem consome expõe `fallback`/`pedido` no
// snapshot. `padrao` inválido também cai no CLIMA_PADRAO declarado.
export function resolverClima(valor, padrao = CLIMA_PADRAO) {
  if (climaValido(valor)) return { clima: valor, pedido: valor, fallback: false };
  const base = climaValido(padrao) ? padrao : CLIMA_PADRAO;
  // Pedido só declara texto: valor cru (BigInt/objeto circular de
  // save/config) vazava p/ o climaFallback dos snapshots e quebrava
  // a serialização do diagnóstico inteiro. Não-texto presente vira
  // marcador declarado; ausente segue null. Texto com o teto de
  // 160 do snapshot saneado do bus: pedido de megabytes (save/
  // config corrompido) inchava o diagnóstico serializado inteiro.
  const pedido = typeof valor === 'string' ? valor.slice(0, 160)
    : valor == null ? null : '(nao-texto)';
  return { clima: base, pedido, fallback: true };
}

export const normalizarClima = (valor, padrao = CLIMA_PADRAO) =>
  resolverClima(valor, padrao).clima;

// URLSearchParams de verdade, lido protegido (SSOT dos parsers de
// flag do tema: clima/spike do céu/sombra): o `instanceof` cru
// lança em proxy revogado ('getPrototypeOf') e o get de proxy
// hostil sobre params real idem — flag ilegível vale ausente
// declarado, nunca exceção na criação do menu/céu/sombra.
export function paramsUrlReais(valor) {
  try {
    return valor instanceof URLSearchParams ? valor : null;
  } catch { return null; }
}
export function lerParamUrl(params, chave) {
  try {
    const valor = params?.get(chave);
    return typeof valor === 'string' ? valor : null;
  } catch { return null; }
}

// Clima travado pela URL (?clima= ou ?crepusculo=1): fonte única da
// regra que o main aplicava inline duas vezes. Retorna o clima ou
// null (sem trava). Parâmetro inválido não trava nem inventa.
export function climaDaUrl(params) {
  // Só URLSearchParams de verdade trava: objeto fingindo params
  // ({get: () => 'chuva'} de save/config) inventava trava que a URL
  // não declarou — e get que lança derrubava a criação do menu em
  // vez de sessão sem trava (mesma régua de paramsDaBuscaUrl).
  const reais = paramsUrlReais(params);
  if (!reais) return null;
  const pedido = lerParamUrl(reais, 'clima');
  if (climaValido(pedido)) return pedido;
  return lerParamUrl(reais, 'crepusculo') === '1' ? 'crepusculo' : null;
}

// ?luzvida=<n>: escala da luz extra da vida visual, clampada em
// [0,2] (antes só clampava abaixo de 0; luzvida=1000 estourava a
// iluminação sem declaração). Só número finito de verdade: o main
// já entrega Number(?luzvida), e Number() cru aqui coagia
// true/[1.5]/'0x2' p/ luz que ninguém pediu e lançava com
// Symbol/objeto sem protótipo/valueOf que lança — derrubando a
// criação da vida visual inteira em vez de cair no 0 declarado
// (mesma régua de oitavas/qualidade: coagido não é medido).
export const LUZVIDA_MAX = 2;
export function escalaLuzVida(valor) {
  return Number.isFinite(valor)
    ? Math.min(LUZVIDA_MAX, Math.max(0, valor)) : 0;
}
