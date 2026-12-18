// Bay of All Saints — JSON estrito (fonte única JS; espelho de
// tools/runtime/json_estrito.py, SSOT do parser nos gates Python).
//
// JSON.parse cru aceita chave duplicada com a última vencendo em
// silêncio: nos gates de licença, "usage_class":"REFERENCIA_INTERNA"
// seguida de "usage_class":"PRODUCAO_APROVADA" lavava a fonte e
// "license":"GPL-…" seguida de "license":"MIT" escondia copyleft;
// nos loaders de ruas/costa, "approved":true seguido de
// "approved":false e gates reprovados seguidos de aprovados lavavam
// a candidata no manifesto/global (sonda 18/12). Overflow
// (1e999 -> Infinity) idem. Todo JSON de gate/pacote passa por aqui;
// duplicada/overflow/aninhamento absurdo reprovam nomeados em vez de
// aprovar com o valor errado. Mora em src/runtime p/ o bundle usar
// sem importar scripts/ (node:fs); gerar-notices reexporta.
export function parseJsonEstrito(texto) {
  if (typeof texto !== 'string') {
    throw new TypeError('parseJsonEstrito espera texto JSON');
  }
  let i = 0;
  const erro = (msg) => new SyntaxError(`${msg} (posição ${i})`);
  const espacos = () => {
    while (i < texto.length && ' \t\n\r'.includes(texto[i])) i++;
  };
  const literal = (palavra, valor) => {
    if (!texto.startsWith(palavra, i)) throw erro(`literal JSON inválido, esperado ${palavra}`);
    i += palavra.length;
    return valor;
  };
  const cadeia = () => {
    // texto[i] === '"'; devolve a string decodificada (chave escapada
    // "\u0061" colide com "a" no dedupe, como no parser Python).
    i++;
    let saida = '';
    for (;;) {
      if (i >= texto.length) throw erro('string JSON sem fechamento');
      const c = texto[i++];
      if (c === '"') return saida;
      if (c === '\\') {
        const e = texto[i++];
        const simples = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (Object.hasOwn(simples, e)) { saida += simples[e]; continue; }
        if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(texto.slice(i, i + 4))) {
          saida += String.fromCharCode(parseInt(texto.slice(i, i + 4), 16));
          i += 4;
          continue;
        }
        throw erro('escape JSON inválido');
      }
      if (c < ' ') throw erro('controle cru em string JSON');
      saida += c;
    }
  };
  const numero = () => {
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(texto.slice(i));
    if (!m) throw erro('número JSON inválido');
    i += m[0].length;
    const valor = Number(m[0]);
    if (!Number.isFinite(valor)) {
      throw erro(`número JSON não-finito (overflow): ${m[0].slice(0, 32)}`);
    }
    return valor;
  };
  const valor = (profundidade) => {
    if (profundidade > 512) throw erro('JSON aninhado além do limite do parser');
    espacos();
    const c = texto[i];
    if (c === '{') {
      i++;
      const obj = {};
      const chaves = new Set();
      espacos();
      if (texto[i] === '}') { i++; return obj; }
      for (;;) {
        espacos();
        if (texto[i] !== '"') throw erro('chave de objeto JSON deve ser string');
        const chave = cadeia();
        if (chaves.has(chave)) throw erro(`chave JSON duplicada: ${JSON.stringify(chave)}`);
        chaves.add(chave);
        espacos();
        if (texto[i++] !== ':') throw erro('esperado ":" em objeto JSON');
        // defineProperty: "__proto__" é chave própria como no
        // JSON.parse, nunca troca o protótipo do objeto lido.
        Object.defineProperty(obj, chave, {
          value: valor(profundidade + 1), enumerable: true, writable: true, configurable: true,
        });
        espacos();
        if (texto[i] === '}') { i++; return obj; }
        if (texto[i++] !== ',') throw erro('esperado "," ou "}" em objeto JSON');
      }
    }
    if (c === '[') {
      i++;
      const lista = [];
      espacos();
      if (texto[i] === ']') { i++; return lista; }
      for (;;) {
        lista.push(valor(profundidade + 1));
        espacos();
        if (texto[i] === ']') { i++; return lista; }
        if (texto[i++] !== ',') throw erro('esperado "," ou "]" em lista JSON');
      }
    }
    if (c === '"') return cadeia();
    if (c === 't') return literal('true', true);
    if (c === 'f') return literal('false', false);
    if (c === 'n') return literal('null', null);
    return numero();
  };
  const resultado = valor(0);
  espacos();
  if (i !== texto.length) throw erro('conteúdo após o documento JSON');
  return resultado;
}
