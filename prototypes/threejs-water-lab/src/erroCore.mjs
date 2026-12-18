// Bay of All Saints — mensagem de erro legível (núcleo puro, SSOT).
//
// Valor lançado não é necessariamente Error: throw Object.create(null),
// message sem protótipo ou getter que lança faziam String(...) lançar
// DENTRO do catch — soft-lock justamente na recuperação (boot/menu) ou
// fallback declarado que rejeitava em vez de declarar (loaders de
// ruas/costa, controladores de streaming, restore). Régua única:
// mensagem legível ou genérica declarada, nunca uma segunda exceção
// mascarando a primeira. Vive num núcleo sem dependências porque
// bootScreen importa o núcleo de setores: quem está abaixo dele
// (streaming/restore) não pode importar do boot sem ciclo.
// Rotulo de valor inesperado p/ motivo declarado (schema/status de
// documento/resposta): interpolar o valor cru lancava com
// Object.create(null)/Symbol/toString que lanca — o validador
// quebrava em vez de reprovar nomeado — e objeto virava
// '[object Object]'. So texto/numero/booleano/bigint ecoam; o
// resto declara o tipo, nunca uma segunda excecao.
export function rotuloValorSeguro(valor) {
  if (typeof valor === 'string') return valor.trim() ? valor : '(texto vazio)';
  if (typeof valor === 'number' || typeof valor === 'boolean'
    || typeof valor === 'bigint') return String(valor);
  if (valor === null || valor === undefined) return 'sem valor';
  return typeof valor;
}

// Escape de HTML (SSOT boot/ajuda/pausa/creditos): cada
// superficie tinha sua copia String(valor ?? '') e valor
// ilegivel (Object.create(null), toString que lanca) derrubava
// o render inteiro em vez de valer ausente declarado; objeto/
// Symbol viravam '[object Object]'/'Symbol(x)' na tela. So
// texto/numero/booleano/bigint ecoam escapados; o resto vale
// '' declarado, nunca uma segunda excecao no render.
export function escaparHtml(valor) {
  const texto = typeof valor === 'string' ? valor
    : (typeof valor === 'number' || typeof valor === 'boolean'
      || typeof valor === 'bigint') ? String(valor) : '';
  return texto
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function mensagemDeErro(error) {
  try {
    const bruto = error?.message ?? error;
    if (typeof bruto === 'string') return bruto.trim() ? bruto : 'erro sem mensagem';
    if (bruto === null || bruto === undefined) return 'erro sem mensagem';
    const texto = String(bruto);
    return texto.trim() ? texto : 'erro sem mensagem';
  } catch {
    return 'erro sem mensagem (valor lançado ilegível)';
  }
}
