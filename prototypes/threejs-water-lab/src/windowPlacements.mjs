// Lógica pura das janelas de fachada: recebe volumes de prédio (caixa
// orientada: centro XZ + meia-extensão + yaw + beiral) e devolve
// posições/orientações determinísticas. Sem THREE aqui, para testar em
// Node puro. Janela é vida de protótipo declarada: não afirma abertura
// real do prédio, só quebra a parede lisa.
//
// C2 (críticos cidade/instancing): janela segue a fachada real, não a
// bbox axis-aligned. A orientação vem da pegada (hull XZ dos vértices ->
// retângulo envolvente mínimo); caixa cuja pegada preenche mal o
// retângulo (L, cluster, triângulo) é rejeitada em vez de inventar
// fachada no ar/enterrada. Andar não passa do beiral estimado (maior Y
// cuja pegada ainda é a do prédio; telhado inclinado/caixa d'água fora).
// C3: tetos rateados proporcionalmente por caixa e por face antes de
// gerar — prédio/setor que estoura o teto mantém janela nas 4 faces e
// em todos os andares, sem fronteira reta da ordem de travessia.
import { ORCAMENTO_JANELAS, listaLegivel,
  comprimentoLista } from './janelasOrcamentoCore.mjs';
export { listaLegivel, comprimentoLista };
import { COORD_MAX_M } from './minimapaCorredor.js';

function estadoHash01(text) {
  let hash = 2166136261;
  for (const char of String(text || '')) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return hash;
}
export function hash01(text) {
  return (estadoHash01(text) >>> 0) / 4294967295;
}
// Continuação do mesmo FNV a partir de um prefixo já fotografado:
// hash01(prefixo + sufixo) exato, sem reler o prefixo. Nome de
// caixa sem teto (dado corrompido/hostil) entrava na chave de
// cada candidata e o hash relia o nome inteiro dezenas de vezes
// por prédio — nome de 1 MB custava ~0,5 s numa caixa só, no
// passe de entrada do setor. O nome é lido uma vez por caixa e
// cada candidata só hasheia o sufixo curto dela; padrão
// (parede cega/acesa/seed) idêntico ao de antes, em qualquer tier.
function hash01APartirDe(estado, sufixo) {
  let hash = estado;
  for (const char of sufixo) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0) / 4294967295;
}

// Nome de mesh/material/grupo só vale texto: Symbol/BigInt/objeto no
// name lançava TypeError na interpolação/RegExp do merge e da coleta
// de janelas, derrubando o passe do setor inteiro (mesh são ao lado
// incluso); getter hostil idem. Ilegível/não-texto vale '' (sem nome
// declarado), e quem decide fachada/exclusão segue pela régua dele.
// Teto de sanidade do dado, não de qualidade (mesmo valor da espuma,
// NOME_OBJETO_ESPUMA_MAX): nome real de mesh/material do GLB tem
// dezenas de caracteres, mas nome corrompido de 20 MB era relido
// inteiro em cada regex de fachada/SKIP e em cada join de materiais
// da coleta e do merge — sonda: ~0,93 s em 4 regex num mesh só,
// travando o passe de entrada do setor em qualquer tier (cidade
// maior escala por mais setores/meshes; GTX 750 é piso, não teto).
// Acima do teto a decisão lê só o prefixo declarado; token além
// dele não prova fachada nem exclusão (nome assim é dado quebrado).
export const NOME_OBJETO_MAX = 1024;
export function nomeObjeto(objeto) {
  try {
    const nome = objeto?.name;
    return typeof nome === 'string' ? nome.slice(0, NOME_OBJETO_MAX) : '';
  } catch { return ''; }
}

// Leitura protegida de campo, uma única vez, p/ as fronteiras
// deste módulo e da coleta: getter hostil em geometria/índice/
// matriz/LOD derrubava o passe inteiro (inclusive o prédio são
// ao lado) e getter mutante era relido entre validar e usar.
// Ilegível vale { ok: false } e quem chama decide o degradado
// declarado dele (sem prova), sem apagar o vizinho são.
export function lerCampoProtegido(objeto, campo) {
  try { return { ok: true, valor: objeto?.[campo] }; }
  catch { return { ok: false, valor: undefined }; }
}

const RAZAO_PEGADA_MIN = 0.55;

// Vértices que o renderer realmente desenha: os de triângulo
// completo e não-degenerado (Mesh desenha TRIANGLES; sem índice, os
// triplos consecutivos). Vértice solto no dado (loose vertex do
// Blender, fora de qualquer face) não desenha nada, mas entrava na
// amostragem/bbox da coleta de janelas e da caixa-fonte do merge:
// pegada esticada até o vértice solto, razão de pegada derrubada e o
// prédio inteiro perdia as janelas (36 -> 0 na sonda, solto e
// fundido). O mesmo vale p/ vértice só referenciado por triângulo
// degenerado (índice repetido, dois vértices coincidentes ou três
// colineares exatos: área zero, nenhum fragmento — prédio só de
// linhas verticais nos cantos gerava 36 janelas flutuando, e spike
// colinear derrubava o prédio são de 36 p/ 0) ou pelo resto
// incompleto do índice
// (count % 3: o renderer ignora) — 48 -> 0 na sonda. Índice
// inválido (fora da posição/não-inteiro) invalida o triângulo
// inteiro. Sequência varrida sem teto travava o passe: índice
// esparso com length/count de 50 milhões levava >8 s fotografando
// buraco e position.count Infinity (sem índice) nunca retornava.
// Teto de sanidade por mesh (não de qualidade: cidade maior escala
// por mais setores/meshes, em qualquer tier) sobre o total
// varrido dos trechos — drawRange pequeno de geometria grande
// segue valendo; acima do teto vale sem prova ([]: mesh fica
// solto/sem janela, desenho intacto), nunca truncar no meio e
// inventar pegada parcial. `intervalos` (opcional) limita aos trechos da sequência
// de índices/vértices que o renderer realmente desenha (drawRange ×
// grupos de material visível, na coleta de janelas): volume em grupo
// count 0 ou de material invisível não desenha, mas entrava na
// caixa/pegada do prédio solto e derrubava as janelas dele
// (36 -> 0 na sonda). Sem intervalos, a sequência inteira — o merge
// de cidade só funde drawRange inteiro com material único (grupos
// ignorados pelo renderer nesse caso).
export const INDICES_REFERENCIADOS_MAX = 1_000_000;
export function indicesVerticesReferenciados(geometry, intervalos = null) {
  // Fotografia protegida da geometria: attributes/position/count/
  // itemSize/index/array/morph lidos crus lançavam no getter
  // hostil e derrubavam coleta e merge do setor inteiro, embora
  // o mesh quebrado devesse ficar contido nele (sem vértice
  // referenciado provado). Campo ilegível vale sem prova: [].
  const atributos = lerCampoProtegido(geometry, 'attributes');
  const posicaoBruta = atributos.ok
    ? lerCampoProtegido(atributos.valor, 'position') : atributos;
  if (!posicaoBruta.ok) return [];
  const posicao = posicaoBruta.valor;
  const totalBruto = lerCampoProtegido(posicao, 'count');
  const itemSizeBruto = lerCampoProtegido(posicao, 'itemSize');
  if (!totalBruto.ok || !itemSizeBruto.ok) return [];
  const totalVertices = totalBruto.valor;
  if (!Number.isSafeInteger(totalVertices) || totalVertices <= 0) {
    return [];
  }
  // Posição sem xyz por vértice não descreve volume: itemSize 1/2
  // desenha plano (componente ausente vale 0 no GL), mas
  // fromBufferAttribute lê o componente do vértice seguinte e
  // inventava pegada/caixa (itemSize 2: z ±7 de prédio plano em
  // z=0, janela flutuando). itemSize 4 segue válido (xyz + w
  // ignorado pelo shader); fora de inteiro 3..4, nenhum vértice
  // referenciado é prova de fachada/caixa.
  const itemSize = itemSizeBruto.valor;
  if (!Number.isInteger(itemSize) ||
      itemSize < 3 || itemSize > 4) return [];
  const indiceBruto = lerCampoProtegido(geometry, 'index');
  if (!indiceBruto.ok) return [];
  const indice = indiceBruto.valor;
  let array = null, totalArray = 0, countIndice = 0;
  if (indice) {
    const arrayBruto = lerCampoProtegido(indice, 'array');
    const countBruto = lerCampoProtegido(indice, 'count');
    if (!arrayBruto.ok || !countBruto.ok) return [];
    array = arrayBruto.valor || [];
    const comprimento = lerCampoProtegido(array, 'length');
    if (!comprimento.ok || !Number.isSafeInteger(comprimento.valor) ||
        comprimento.valor < 0) return [];
    totalArray = comprimento.valor;
    countIndice = countBruto.valor;
  }
  // Quem manda na sequência submetida é index.count, não o tamanho
  // do array: índice truncado (count 12 num array de 36) desenha só
  // os 12 primeiros, mas a caixa-fonte do merge e a esfera de
  // culling liam o array inteiro e incluíam vértice que o renderer
  // nunca submete (spike além do count esticava a caixa do prédio
  // fundido). Count ilegível não é prova de desenho.
  const totalTriplos = array
    ? Math.min(totalArray,
        Number.isInteger(countIndice) && countIndice >= 0
          ? countIndice : 0)
    : totalVertices;
  // Intervalos fotografados por índice: lista/entrada hostil ou
  // não-iterável lançava na desestruturação; ilegível vale trecho
  // ausente, o trecho são ao lado segue valendo.
  const trechos = [];
  if (intervalos === null) trechos.push([0, totalTriplos]);
  else if (listaLegivel(intervalos) === true) {
    const totalIntervalos = comprimentoLista(intervalos) ?? 0;
    for (let i = 0; i < totalIntervalos; i++) {
      const entrada = lerCampoProtegido(intervalos, i);
      if (!entrada.ok) continue;
      const inicioBruto = lerCampoProtegido(entrada.valor, 0);
      const fimBruto = lerCampoProtegido(entrada.valor, 1);
      if (!inicioBruto.ok || !fimBruto.ok ||
          !Number.isFinite(inicioBruto.valor) ||
          !Number.isFinite(fimBruto.valor)) continue;
      const inicio = Math.min(totalTriplos,
        Math.max(0, Math.floor(inicioBruto.valor)));
      const fim = Math.min(totalTriplos,
        Math.max(0, Math.floor(fimBruto.valor)));
      if (fim - inicio >= 3) trechos.push([inicio, fim]);
    }
  }
  let totalVarrido = 0;
  for (const [inicio, fim] of trechos) {
    totalVarrido += fim - inicio;
    if (totalVarrido > INDICES_REFERENCIADOS_MAX) return [];
  }
  // Coincidência/colinearidade exata só sem morph: com
  // morphAttributes os vértices coincidentes/colineares na base
  // podem se separar no desenho. Sem tolerância: triângulo fino
  // com área não-zero desenha a lasca e segue contando — só o
  // produto vetorial exatamente zero é área zero provada.
  // Morph ilegível não prova ausência: não confere degenerado
  // (o triângulo segue referenciado, como com morph declarado).
  const morphBruto = lerCampoProtegido(geometry, 'morphAttributes');
  const morphPosicao = morphBruto.ok
    ? lerCampoProtegido(morphBruto.valor, 'position') : morphBruto;
  const morphLength = morphPosicao.ok
    ? lerCampoProtegido(morphPosicao.valor, 'length') : morphPosicao;
  const confereDegenerado = itemSize >= 3 &&
    morphLength.ok && !morphLength.valor;
  const getX = lerCampoProtegido(posicao, 'getX').valor;
  const getY = lerCampoProtegido(posicao, 'getY').valor;
  const getZ = lerCampoProtegido(posicao, 'getZ').valor;
  const degenerado = (a, b, c) => {
    // Componente ilegível/não-finito não prova área zero nem
    // área: o triângulo sai referenciado e quem amostra descarta
    // o vértice não-finito, sem derrubar o passe.
    let ax, ay, az, bx, by, bz, cx, cy, cz;
    try {
      ax = getX.call(posicao, a); ay = getY.call(posicao, a);
      az = getZ.call(posicao, a);
      bx = getX.call(posicao, b); by = getY.call(posicao, b);
      bz = getZ.call(posicao, b);
      cx = getX.call(posicao, c); cy = getY.call(posicao, c);
      cz = getZ.call(posicao, c);
    } catch { return false; }
    if (![ax, ay, az, bx, by, bz, cx, cy, cz].every(Number.isFinite)) {
      return false;
    }
    if ((ax === bx && ay === by && az === bz) ||
        (bx === cx && by === cy && bz === cz) ||
        (ax === cx && ay === cy && az === cz)) return true;
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    return uy * vz - uz * vy === 0 &&
      uz * vx - ux * vz === 0 &&
      ux * vy - uy * vx === 0;
  };
  const vistos = new Set();
  const indices = [];
  for (const [inicio, fim] of trechos) {
    for (let i = inicio; i + 2 < fim; i += 3) {
      let a = i, b = i + 1, c = i + 2;
      if (array) {
        const la = lerCampoProtegido(array, i);
        const lb = lerCampoProtegido(array, i + 1);
        const lc = lerCampoProtegido(array, i + 2);
        if (!la.ok || !lb.ok || !lc.ok) continue;
        a = la.valor; b = lb.valor; c = lc.valor;
      }
      if (![a, b, c].every((v) =>
        Number.isInteger(v) && v >= 0 && v < totalVertices)) continue;
      if (a === b || b === c || a === c) continue;
      if (confereDegenerado && degenerado(a, b, c)) continue;
      for (const v of [a, b, c]) {
        if (!vistos.has(v)) { vistos.add(v); indices.push(v); }
      }
    }
  }
  return indices;
}

// Capacidade real da sequência submetida (índice ou posição sem
// índice): o renderer clampia o fim do draw só em index.count/
// position.count, mas o buffer na GPU vem do array — count
// declarado acima do array (index.count 360 num array de 36,
// position.count 360 num array de 36 vértices) submete intervalo
// fora do buffer e a validação do WebGL rejeita o draw inteiro,
// mas a coleta gerava as 44 janelas do são flutuando e o merge
// ressuscitava o prédio no substituto (stats ainda declaravam
// 360 triângulos). Quem chama compara o intervalo submetido
// (drawRange × grupo) com esta capacidade: drawRange que limita
// o intervalo p/ dentro do buffer desenha e segue valendo, como
// o count truncado. Ilegível/sem array vale null (sem prova).
// Interleaved guarda a capacidade no buffer (stride/offset), não
// no count declarado, que também pode vir inflado.
export function capacidadeSequenciaGeometria(geometry) {
  const indice = lerCampoProtegido(geometry, 'index');
  if (!indice.ok) return null;
  if (indice.valor) {
    const array = lerCampoProtegido(indice.valor, 'array');
    if (!array.ok || !array.valor) return null;
    const comprimento = lerCampoProtegido(array.valor, 'length');
    return comprimento.ok &&
      Number.isSafeInteger(comprimento.valor) &&
      comprimento.valor >= 0 ? comprimento.valor : null;
  }
  const atributos = lerCampoProtegido(geometry, 'attributes');
  const posicaoBruta = atributos.ok
    ? lerCampoProtegido(atributos.valor, 'position') : atributos;
  if (!posicaoBruta.ok || !posicaoBruta.valor) return null;
  const posicao = posicaoBruta.valor;
  const itemSize = lerCampoProtegido(posicao, 'itemSize');
  if (!itemSize.ok || !Number.isInteger(itemSize.valor) ||
      itemSize.valor < 1 || itemSize.valor > 4) return null;
  const dados = lerCampoProtegido(posicao, 'data');
  if (!dados.ok) return null;
  if (dados.valor) {
    const array = lerCampoProtegido(dados.valor, 'array');
    const stride = lerCampoProtegido(dados.valor, 'stride');
    const offset = lerCampoProtegido(posicao, 'offset');
    if (!array.ok || !array.valor || !stride.ok || !offset.ok ||
        !Number.isInteger(stride.valor) || stride.valor < 1 ||
        !Number.isInteger(offset.valor) || offset.valor < 0) return null;
    const comprimento = lerCampoProtegido(array.valor, 'length');
    if (!comprimento.ok ||
        !Number.isSafeInteger(comprimento.valor) ||
        comprimento.valor < 0) return null;
    const ultimoInicio = comprimento.valor - offset.valor -
      itemSize.valor;
    return ultimoInicio < 0 ? 0
      : Math.floor(ultimoInicio / stride.valor) + 1;
  }
  const array = lerCampoProtegido(posicao, 'array');
  if (!array.ok || !array.valor) return null;
  const comprimento = lerCampoProtegido(array.valor, 'length');
  return comprimento.ok &&
    Number.isSafeInteger(comprimento.valor) &&
    comprimento.valor >= 0
    ? Math.floor(comprimento.valor / itemSize.valor) : null;
}

// Capacidade real de um atributo em vértices, pela mesma régua
// da sequência: o buffer na GPU vem do array (interleaved, do
// buffer com stride/offset), não do count declarado — normal
// truncado p/ 1 vértice com count são, ou índice referenciando
// vértice além da posição, submete acesso fora do buffer e a
// validação do WebGL rejeita o draw inteiro, mas a coleta só
// conferia a sequência e gerava as 48 janelas do são flutuando.
// Ausente vale undefined (atributo desligado lê o valor genérico
// e o prédio desenha); ilegível/sem array/instanciado (acesso
// por instância, régua própria) vale null (sem prova).
export function capacidadeAtributoGeometria(geometry, nome) {
  const atributos = lerCampoProtegido(geometry, 'attributes');
  const bruto = atributos.ok
    ? lerCampoProtegido(atributos.valor, nome) : atributos;
  if (!bruto.ok) return null;
  if (!bruto.valor) return undefined;
  const atributo = bruto.valor;
  const itemSize = lerCampoProtegido(atributo, 'itemSize');
  const instanciado = lerCampoProtegido(atributo,
    'isInstancedBufferAttribute');
  if (!itemSize.ok || !instanciado.ok || instanciado.valor ||
      !Number.isInteger(itemSize.valor) ||
      itemSize.valor < 1 || itemSize.valor > 4) return null;
  const dados = lerCampoProtegido(atributo, 'data');
  if (!dados.ok) return null;
  if (dados.valor) {
    const array = lerCampoProtegido(dados.valor, 'array');
    const stride = lerCampoProtegido(dados.valor, 'stride');
    const offset = lerCampoProtegido(atributo, 'offset');
    const dadosInstanciados = lerCampoProtegido(dados.valor,
      'isInstancedInterleavedBuffer');
    if (!array.ok || !array.valor || !stride.ok || !offset.ok ||
        !dadosInstanciados.ok || dadosInstanciados.valor ||
        !Number.isInteger(stride.valor) || stride.valor < 1 ||
        !Number.isInteger(offset.valor) || offset.valor < 0) return null;
    const comprimento = lerCampoProtegido(array.valor, 'length');
    if (!comprimento.ok ||
        !Number.isSafeInteger(comprimento.valor) ||
        comprimento.valor < 0) return null;
    const ultimoInicio = comprimento.valor - offset.valor -
      itemSize.valor;
    return ultimoInicio < 0 ? 0
      : Math.floor(ultimoInicio / stride.valor) + 1;
  }
  const array = lerCampoProtegido(atributo, 'array');
  if (!array.ok || !array.valor) return null;
  const comprimento = lerCampoProtegido(array.valor, 'length');
  return comprimento.ok &&
    Number.isSafeInteger(comprimento.valor) &&
    comprimento.valor >= 0
    ? Math.floor(comprimento.valor / itemSize.valor) : null;
}

// Maior vértice que o draw realmente acessa nos intervalos
// submetidos (drawRange × grupo): com índice, o maior valor do
// trecho — inclusive triângulo degenerado e resto incompleto,
// que o renderer submete e valida igual, embora não gerem
// fragmento nem entrem nos referenciados; sem índice, o fim do
// trecho. É contra este teto que a capacidade dos atributos
// usados pelo programa tem de caber. Ilegível, valor fora do
// domínio ou varredura acima do teto de sanidade vale null
// (sem prova, mesma régua dos referenciados).
export function maiorVerticeSubmetido(geometry, intervalos) {
  if (listaLegivel(intervalos) !== true) return null;
  const totalIntervalos = comprimentoLista(intervalos) ?? 0;
  const trechos = [];
  let totalVarrido = 0;
  for (let i = 0; i < totalIntervalos; i++) {
    const entrada = lerCampoProtegido(intervalos, i);
    if (!entrada.ok) return null;
    const inicio = lerCampoProtegido(entrada.valor, 0);
    const fim = lerCampoProtegido(entrada.valor, 1);
    if (!inicio.ok || !fim.ok ||
        !Number.isFinite(inicio.valor) ||
        !Number.isFinite(fim.valor)) return null;
    const gi = Math.max(0, Math.floor(inicio.valor));
    const gf = Math.max(gi, Math.floor(fim.valor));
    if (gf > gi) {
      trechos.push([gi, gf]);
      totalVarrido += gf - gi;
      if (totalVarrido > INDICES_REFERENCIADOS_MAX) return null;
    }
  }
  if (!trechos.length) return null;
  const indice = lerCampoProtegido(geometry, 'index');
  if (!indice.ok) return null;
  if (!indice.valor) {
    // Sem spread: trechos dentro dos tetos vigentes (lista até
    // 1 milhão, varredura até INDICES_REFERENCIADOS_MAX) com
    // 200 mil intervalos de 1 vértice estouravam a pilha no
    // Math.max(...trechos) com RangeError, derrubando a coleta
    // de janelas em vez de provar o maior vértice — mesma régua
    // já fechada nos min/max do visualLife. Laço O(n), resultado
    // exato; cidade maior escala por mais setores em qualquer
    // tier (GTX 750 é piso, não teto).
    let maiorFim = 0;
    for (const [, fim] of trechos) {
      if (fim > maiorFim) maiorFim = fim;
    }
    return maiorFim - 1;
  }
  const array = lerCampoProtegido(indice.valor, 'array');
  if (!array.ok || !array.valor) return null;
  let maior = -1;
  for (const [inicio, fim] of trechos) {
    for (let i = inicio; i < fim; i++) {
      const leitura = lerCampoProtegido(array.valor, i);
      if (!leitura.ok || typeof leitura.valor !== 'number' ||
          !Number.isFinite(leitura.valor) || leitura.valor < 0) {
        return null;
      }
      maior = Math.max(maior, Math.floor(leitura.valor));
    }
  }
  return maior;
}

// LOD desenha UM nível por distância (projectObject chama
// lod.update(camera), que liga a visibilidade de um nível só), mas
// traverse visita todos: o merge de cidade arrancava os níveis do
// LOD e fundia alto+baixo no mesmo substituto (os dois volumes
// desenhados sobrepostos p/ sempre, LOD vazio), e a coleta de
// janelas gerava caixa dos dois níveis do mesmo prédio (135
// janelas na sonda, contra as do nível próximo + vizinho). Estado
// único p/ os dois consumidores: null fora de LOD; dentro,
// `representante` só no nível mais próximo (levels[0], ordenado
// pelo addLevel) de todo LOD ancestral — é a caixa que descreve o
// prédio; nível distante é o mesmo volume simplificado e não gera
// caixa própria. Ancestral acima de `root` não conta (o substituto/
// grupo de janelas nasce sob a mesma raiz); root sendo o próprio
// LOD conta, porque o substituto nasceria filho dele fora dos
// níveis. LOD sem níveis declarados não tem representante: contido.
export function estadoLOD(object, root = null) {
  if (!object || object === root) return null;
  // Cadeia de ancestrais fotografada campo a campo: parent/isLOD/
  // levels hostil lançava e derrubava coleta e merge inteiros, e
  // ciclo de parent travava o passe p/ sempre. Ilegível/ciclo não
  // prova representante nem fora de LOD: contido, como o nível
  // distante, sem apagar o vizinho são.
  let filho = object;
  let dentro = false;
  const vistos = new Set([object]);
  let pai = lerCampoProtegido(object, 'parent');
  if (!pai.ok) return { representante: false };
  for (let node = pai.valor; node;) {
    if (vistos.has(node)) return { representante: false };
    vistos.add(node);
    const ehLOD = lerCampoProtegido(node, 'isLOD');
    if (!ehLOD.ok) return { representante: false };
    if (ehLOD.valor) {
      dentro = true;
      const levels = lerCampoProtegido(node, 'levels');
      const primeiro = levels.ok
        ? lerCampoProtegido(levels.valor, 0) : levels;
      const dono = primeiro.ok
        ? lerCampoProtegido(primeiro.valor, 'object') : primeiro;
      if (!dono.ok || dono.valor !== filho) {
        return { representante: false };
      }
    }
    if (node === root) break;
    filho = node;
    pai = lerCampoProtegido(node, 'parent');
    if (!pai.ok) return { representante: false };
    node = pai.valor;
  }
  return dentro ? { representante: true } : null;
}

// Janela é plano vertical sobre retângulo XZ: só descreve a fachada
// se a transformação mantém o prédio em pé. Pitch/roll de 30° no mesh
// solto (ou ancestral) esticava a pegada XZ do volume inclinado com
// razão 1 e gerava 61–77 janelas verticais flutuando/cortando a
// fachada inclinada (36 no reto); shear XY idem (70). O caminho
// fundido já rejeitava inclinação do substituto, mas o solto e a
// sourceBox assada do merge (transformação da fonte) não tinham a
// régua. Fonte única p/ os três: eixos locais X/Z horizontais e
// ortogonais entre si, eixo Y vertical — seno até 0,05 (~2,9°, a
// mesma folga do fundido), normalizado p/ escala não-uniforme e
// yaw seguirem coletando. Espelho/escala negativa não inclina a
// parede e segue válido no solto (o fundido barra espelho à parte).
export function transformacaoEmPe(elements) {
  // Elementos fotografados uma única vez: getter hostil lançava,
  // BigInt/Symbol lançava na conversão do Math.hypot e mutante
  // era relido entre as colunas. Só número finito de verdade
  // prova prédio em pé; ilegível vale fora da régua. O
  // comprimento idem: comparado cru, length Symbol lançava na
  // conversão e derrubava a coleta inteira (prédio são ao lado
  // incluso, 0 caixas na sonda), e BigInt/texto/fracionário
  // coagidos provavam em pé sem elements de verdade (o produtor
  // publica inteiro 16). Fora do inteiro seguro vale fora da
  // régua, como o elemento ilegível.
  const comprimento = lerCampoProtegido(elements, 'length');
  if (!comprimento.ok ||
      !Number.isSafeInteger(comprimento.valor) ||
      comprimento.valor < 11) return false;
  const colunas = [];
  for (const i of [0, 1, 2]) {
    const coluna = [];
    for (const j of [0, 1, 2]) {
      const leitura = lerCampoProtegido(elements, i * 4 + j);
      if (!leitura.ok || !Number.isFinite(leitura.valor)) return false;
      coluna.push(leitura.valor);
    }
    colunas.push(coluna);
  }
  const comprimentos = colunas.map(([x, y, z]) => Math.hypot(x, y, z));
  if (!comprimentos.every((l) => Number.isFinite(l) && l > 0)) return false;
  const [x, y, z] = colunas;
  if (Math.abs(x[1]) / comprimentos[0] > 0.05 ||
      Math.abs(z[1]) / comprimentos[2] > 0.05 ||
      Math.abs(y[0]) / comprimentos[1] > 0.05 ||
      Math.abs(y[2]) / comprimentos[1] > 0.05) return false;
  const ortogonalidade = Math.abs(x[0] * z[0] + x[1] * z[1] + x[2] * z[2]) /
    (comprimentos[0] * comprimentos[2]);
  return ortogonalidade <= 0.05;
}

// Amostra da pegada/beiral com teto, sem perder os cantos do prédio.
// O stride sozinho depende da ordem dos vértices no dado: mesh densa
// (20.008 referenciados, grade interna em y=7 + volume 14x15x10 no
// fim) amostrou só os cantos da esquerda e a caixa saiu centro
// x=-0,56, meia 5x6,44, yaw 90°, beiral 7 e 18 janelas, contra
// centro 0, meia 7x5, yaw 0, beiral 15 e 47 do volume são — solto e
// fundido/instanciado (sourceBoxOf duplicava o mesmo stride). Além
// do stride entram os extremos direcionais XZ (eixos e diagonais,
// o canto do retângulo rotacionado é extremo de alguma delas), com
// o ponto mais alto perto do extremo p/ o beiral enxergar o anel do
// topo. Extremo exige suporte: outro vértice na mesma vizinhança XZ
// (canto da base e do beiral dividem o XZ). Sem isso, 1 vértice-
// spike desenhado a quilômetros — que o stride hoje ignora e os
// bounds do rateio já tratam como fora do retângulo — viraria
// pegada e derrubaria as janelas do prédio são. `pontoEm(i)` pode
// devolver objeto reutilizado; quem guarda, copia. Sem stride
// (total <= teto) devolve todos os pontos finitos, como antes.
export const MAX_AMOSTRAS_PEGADA = 4096;
const DIRECOES_EXTREMAS_PEGADA = [[1, 0],
  [Math.SQRT1_2, Math.SQRT1_2], [0, 1], [-Math.SQRT1_2, Math.SQRT1_2]];
export function amostrarComExtremosSuportados(total, maxAmostras, pontoEm) {
  if (!Number.isInteger(total) || total <= 0 ||
      typeof pontoEm !== 'function') return [];
  const teto = Number.isInteger(maxAmostras) && maxAmostras > 0
    ? maxAmostras : MAX_AMOSTRAS_PEGADA;
  const stride = Math.max(1, Math.ceil(total / teto));
  // Ponto fotografado uma única vez: pontoEm que lança ou campo
  // hostil/mutante derrubava a amostra inteira ou validava um
  // ponto e guardava outro. Ilegível vale ponto ausente, o são
  // ao lado segue amostrado; o fotografado é o usado.
  const fotografar = (i) => {
    let bruto;
    try { bruto = pontoEm(i); } catch { return null; }
    const x = lerCampoProtegido(bruto, 'x');
    const y = lerCampoProtegido(bruto, 'y');
    const z = lerCampoProtegido(bruto, 'z');
    if (!x.ok || !y.ok || !z.ok || !Number.isFinite(x.valor) ||
        !Number.isFinite(y.valor) || !Number.isFinite(z.valor)) {
      return null;
    }
    return { x: x.valor, y: y.valor, z: z.valor };
  };
  const copiar = (p) => ({ x: p.x, y: p.y, z: p.z });
  const amostras = [];
  if (stride === 1) {
    for (let i = 0; i < total; i++) {
      const ponto = fotografar(i);
      if (ponto) amostras.push(ponto);
    }
    return amostras;
  }
  const indicesAmostrados = new Set();
  const suporte = new Map(); // célula XZ de 0,5 m -> contagem (teto 2)
  const celula = (v) => Math.round(v * 2);
  for (let i = 0; i < total; i++) {
    const ponto = fotografar(i);
    if (!ponto) continue;
    if (i % stride === 0) {
      amostras.push(ponto);
      indicesAmostrados.add(i);
    }
    const chave = `${celula(ponto.x)},${celula(ponto.z)}`;
    suporte.set(chave, Math.min(2, (suporte.get(chave) || 0) + 1));
  }
  const suportado = (ponto) => {
    const cx = celula(ponto.x), cz = celula(ponto.z);
    // Coordenada absurda não é canto de prédio (o teto de janela é
    // 50 km) e célula fora do inteiro seguro faria vizinhos
    // colidirem na mesma chave, inventando suporte p/ spike.
    if (!Number.isSafeInteger(cx) || !Number.isSafeInteger(cz)) return false;
    let soma = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        soma += suporte.get(`${cx + dx},${cz + dz}`) || 0;
        if (soma >= 2) return true;
      }
    }
    return false;
  };
  const limites = DIRECOES_EXTREMAS_PEGADA.map(() => [Infinity, -Infinity]);
  for (let i = 0; i < total; i++) {
    const ponto = fotografar(i);
    if (!ponto || !suportado(ponto)) continue;
    DIRECOES_EXTREMAS_PEGADA.forEach(([dx, dz], d) => {
      const score = ponto.x * dx + ponto.z * dz;
      if (score < limites[d][0]) limites[d][0] = score;
      if (score > limites[d][1]) limites[d][1] = score;
    });
  }
  const candidatos = new Map();
  for (let i = 0; i < total; i++) {
    const ponto = fotografar(i);
    if (!ponto || !suportado(ponto)) continue;
    DIRECOES_EXTREMAS_PEGADA.forEach(([dx, dz], d) => {
      const score = ponto.x * dx + ponto.z * dz;
      for (const sinal of [-1, 1]) {
        const limite = sinal < 0 ? limites[d][0] : limites[d][1];
        if (!Number.isFinite(limite)) continue;
        // Folga de 5 cm: beiral recuado da face extrema ainda é o
        // canto do topo; entre os candidatos vale o mais alto.
        if (sinal < 0 ? score > limite + 0.05 : score < limite - 0.05) continue;
        const chave = `${d}:${sinal}`;
        const atual = candidatos.get(chave);
        const distancia = Math.abs(score - limite);
        if (!atual || ponto.y > atual.ponto.y ||
            (ponto.y === atual.ponto.y && distancia < atual.distancia)) {
          candidatos.set(chave, { i, ponto: copiar(ponto), distancia });
        }
      }
    });
  }
  for (const candidato of candidatos.values()) {
    if (!indicesAmostrados.has(candidato.i)) amostras.push(candidato.ponto);
  }
  return amostras;
}

function hullXZ(points) {
  const seen = new Map();
  if (listaLegivel(points) !== true) return [];
  const totalPontos = comprimentoLista(points);
  if (totalPontos === null) return [];
  for (let indicePonto = 0; indicePonto < totalPontos; indicePonto++) {
    let p;
    try { p = points[indicePonto]; } catch { continue; }
    // Ponto revogado/hostil vale ausente: Array.isArray cru e
    // índice que lança derrubavam a pegada inteira.
    let x, z;
    try {
      const ehLista = listaLegivel(p);
      if (ehLista === null) continue;
      x = ehLista ? p[0] : p?.x; z = ehLista ? p[1] : p?.z;
    } catch { continue; }
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    seen.set(`${Math.round(x * 1000)},${Math.round(z * 1000)}`, [x, z]);
  }
  const pts = [...seen.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

function hullArea(hull) {
  let area2 = 0;
  for (let i = 0; i < hull.length; i++) {
    const [x1, z1] = hull[i], [x2, z2] = hull[(i + 1) % hull.length];
    area2 += x1 * z2 - x2 * z1;
  }
  return Math.abs(area2) / 2;
}

// Retângulo envolvente mínimo da pegada (rotating calipers sobre as
// arestas do hull). yaw no referencial do runtime: eixo local X do
// prédio em mundo = (cos yaw, -sin yaw), eixo local Z = (sin yaw,
// cos yaw) — o mesmo yaw que vira rotationY da janela na face +Z.
export function orientedFootprint(points) {
  const hull = hullXZ(points);
  if (hull.length < 3) return null;
  const area = hullArea(hull);
  // Pegada absurda (1e308) transbordava a área p/ Infinity e a
  // razão saía NaN com centro/meia fora de qualquer teto: sem
  // área finita não há retângulo provado.
  if (!(area > 0) || !Number.isFinite(area)) return null;
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const [x1, z1] = hull[i], [x2, z2] = hull[(i + 1) % hull.length];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (!(len > 0)) continue;
    const ux = (x2 - x1) / len, uz = (z2 - z1) / len;
    const vx = -uz, vz = ux; // eixo local Z quando u é o eixo local X
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, z] of hull) {
      const pu = x * ux + z * uz, pv = x * vx + z * vz;
      if (pu < minU) minU = pu; if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv; if (pv > maxV) maxV = pv;
    }
    const rectArea = (maxU - minU) * (maxV - minV);
    if (!Number.isFinite(rectArea) || !(rectArea > 0)) continue;
    const yaw = Math.atan2(-uz, ux);
    if (!best || rectArea < best.rectArea - 1e-9 ||
        (Math.abs(rectArea - best.rectArea) <= 1e-9 && Math.abs(yaw) < Math.abs(best.yaw))) {
      const midU = (minU + maxU) / 2, midV = (minV + maxV) / 2;
      best = { rectArea, yaw,
        center: { x: ux * midU + vx * midV, z: uz * midU + vz * midV },
        halfExtents: { x: (maxU - minU) / 2, z: (maxV - minV) / 2 } };
    }
  }
  if (!best) return null;
  return { center: best.center, halfExtents: best.halfExtents, yaw: best.yaw,
    hullArea: area, footprintRatio: area / best.rectArea };
}

// Beiral: maior Y amostrado cuja pegada (hull XZ dos vértices naquela
// faixa de altura) ainda cobre >=80% da pegada do prédio. Telhado
// inclinado, caixa d'água e pavimento recuado encolhem a pegada e ficam
// acima do beiral — janela não nasce sobre o telhado. Sem faixa
// qualificada devolve null (quem chama usa max.y, comportamento antigo
// só para caixa sem vértices amostrados).
export function estimateEaveY(samples, footprintArea) {
  if (listaLegivel(samples) !== true ||
      !(footprintArea > 0) || !Number.isFinite(footprintArea)) return null;
  const totalAmostras = comprimentoLista(samples);
  if (!totalAmostras) return null;
  const bins = new Map();
  for (let indiceAmostra = 0; indiceAmostra < totalAmostras;
    indiceAmostra++) {
    let s;
    try { s = samples[indiceAmostra]; } catch { continue; }
    // Amostra fotografada campo a campo, uma única vez: getter
    // hostil derrubava o beiral (e a coleta) e mutante validava
    // uma coordenada e binava outra. Ilegível vale ausente.
    const x = lerCampoProtegido(s, 'x');
    const y = lerCampoProtegido(s, 'y');
    const z = lerCampoProtegido(s, 'z');
    if (!x.ok || !y.ok || !z.ok || !Number.isFinite(x.valor) ||
        !Number.isFinite(y.valor) || !Number.isFinite(z.valor)) continue;
    const key = Math.round(y.valor / 0.25);
    if (!bins.has(key)) bins.set(key, { maxY: y.valor, points: [] });
    const bin = bins.get(key);
    bin.maxY = Math.max(bin.maxY, y.valor);
    bin.points.push([x.valor, z.valor]);
  }
  let eave = null;
  for (const bin of bins.values()) {
    if (hullArea(hullXZ(bin.points)) >= 0.8 * footprintArea) {
      eave = eave === null ? bin.maxY : Math.max(eave, bin.maxY);
    }
  }
  return eave;
}

// sourceBoxes compacto (C5): Float32Array, stride fixo, 1 registro por
// mesh-fonte fundido — sem objeto por prédio retido pela vida do setor.
// [minX,minY,minZ,maxX,maxY,maxZ,centroX,centroZ,meiaX,meiaZ,yaw,beiral,razaoPegada]
// Codec é a identidade pareada com sourceNames/sourceLocationIds:
// registro quebrado (caixa null/hostil/sem centro, yaw/beiral
// coagidos) lançava no merge inteiro ou era lavado p/ yaw 0/beiral
// do topo, inventando fachada; e no decode, dado string virava
// caixa de caracteres, registro parcial truncava a última fonte em
// silêncio e nome Symbol/string derrubava/trocava a identidade na
// coleta. Régua única: contagem e ordem sempre preservadas no
// encode (quebrado vira registro NaN, rejeitado rio abaixo sem
// deslocar o pareamento), só número finito de verdade entra, e o
// decode só aceita o formato do codec (Float32/Float64/array de
// números, múltiplo exato do stride) com nome texto não-vazio ou o
// inventado por índice já declarado.
export const SOURCE_BOX_STRIDE = 13;
const numeroFonte = (valor) => Number.isFinite(valor) ? valor : NaN;
export function encodeSourceBoxes(boxes) {
  if (listaLegivel(boxes) !== true) return new Float32Array(0);
  const totalCaixas = comprimentoLista(boxes);
  if (totalCaixas === null) return new Float32Array(0);
  const data = new Float32Array(totalCaixas * SOURCE_BOX_STRIDE);
  data.fill(NaN);
  for (let i = 0; i < totalCaixas; i++) {
    const leitura = lerCampoCaixa(boxes, i);
    const box = leitura.ok ? leitura.valor : null;
    if (!box || typeof box !== 'object') continue;
    const min = fotografarPonto(lerCampoCaixa(box, 'min').valor,
      ['x', 'y', 'z']);
    const max = fotografarPonto(lerCampoCaixa(box, 'max').valor,
      ['x', 'y', 'z']);
    const center = fotografarPonto(lerCampoCaixa(box, 'center').valor,
      ['x', 'z']);
    const half = fotografarPonto(lerCampoCaixa(box, 'halfExtents').valor,
      ['x', 'z']);
    const yaw = lerCampoCaixa(box, 'yaw');
    const eave = lerCampoCaixa(box, 'eaveY');
    const ratio = lerCampoCaixa(box, 'footprintRatio');
    const o = i * SOURCE_BOX_STRIDE;
    data[o] = numeroFonte(min?.x); data[o + 1] = numeroFonte(min?.y);
    data[o + 2] = numeroFonte(min?.z);
    data[o + 3] = numeroFonte(max?.x); data[o + 4] = numeroFonte(max?.y);
    data[o + 5] = numeroFonte(max?.z);
    data[o + 6] = numeroFonte(center?.x);
    data[o + 7] = numeroFonte(center?.z);
    data[o + 8] = numeroFonte(half?.x); data[o + 9] = numeroFonte(half?.z);
    // Ausente vale o padrão declarado da geometria (yaw 0, beiral no
    // topo, razão 0 rejeita); presente mas inválido não é lavado.
    data[o + 10] = yaw.ok && yaw.valor === undefined ? 0
      : numeroFonte(yaw.valor);
    data[o + 11] = eave.ok && eave.valor === undefined
      ? numeroFonte(max?.y) : numeroFonte(eave.valor);
    data[o + 12] = Number.isFinite(ratio.valor) ? ratio.valor : 0;
  }
  return data;
}
export function decodeSourceBoxes(data, names = []) {
  const estadoDados = listaLegivel(data);
  if (estadoDados === null) return [];
  const formatoValido = estadoDados ||
    data instanceof Float32Array || data instanceof Float64Array;
  const totalDados = formatoValido ? comprimentoLista(data) : null;
  if (!formatoValido || !totalDados ||
      totalDados % SOURCE_BOX_STRIDE !== 0) return [];
  // names null (config/save) lançava ao indexar em vez de cair no
  // padrão declarado (nome inventado por índice), como o ausente;
  // string indexava caractere a caractere como nome da fonte e
  // lista revogada lançava na própria checagem de tipo.
  const nomes = listaLegivel(names) === true ? names : [];
  const valor = (indice) => {
    const leitura = lerCampoCaixa(data, indice);
    return leitura.ok ? numeroFonte(leitura.valor) : NaN;
  };
  const boxes = [];
  for (let o = 0, i = 0; o < totalDados; o += SOURCE_BOX_STRIDE, i++) {
    const nome = lerCampoCaixa(nomes, i);
    // Produtor (merge) só grava nome até NOME_OBJETO_MAX, via
    // nomeObjeto; nome acima do teto no userData é identidade
    // quebrada (mesma régua das fontes do tint/molhável), não
    // identidade a reter/hashar inteira — sonda: nome de 20 MB
    // saía inteiro do decode e custava ~0,6 s no hash da caixa.
    // Vale o inventado por índice já declarado, sem truncar
    // fingindo a fonte do prefixo; nome no teto segue exato.
    boxes.push({
      name: nome.ok && typeof nome.valor === 'string' && nome.valor &&
          nome.valor.length <= NOME_OBJETO_MAX
        ? nome.valor : `fonte-${i}`,
      min: { x: valor(o), y: valor(o + 1), z: valor(o + 2) },
      max: { x: valor(o + 3), y: valor(o + 4), z: valor(o + 5) },
      center: { x: valor(o + 6), z: valor(o + 7) },
      halfExtents: { x: valor(o + 8), z: valor(o + 9) },
      yaw: valor(o + 10), eaveY: valor(o + 11),
      footprintRatio: valor(o + 12) });
  }
  return boxes;
}

// Rateio proporcional com maior resto; empate pelo índice (determinístico).
// Garante soma = min(total, soma dos pesos) e, se total cobre todos os
// pesos não-zero, cada um recebe ao menos 1.
function ratear(pesos, total) {
  const soma = pesos.reduce((a, b) => a + b, 0);
  const alvo = Math.min(Math.max(0, Math.floor(total)), soma);
  const quotas = pesos.map(() => 0);
  if (!alvo || !soma) return quotas;
  const restos = pesos.map((peso, i) => {
    const exato = (peso / soma) * alvo;
    quotas[i] = Math.min(peso, Math.floor(exato));
    return { i, resto: exato - Math.floor(exato) };
  });
  let falta = alvo - quotas.reduce((a, b) => a + b, 0);
  restos.sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (const { i } of restos) {
    if (!falta) break;
    if (quotas[i] < pesos[i]) { quotas[i]++; falta--; }
  }
  const naoZero = pesos.map((p, i) => (p > 0 ? i : -1)).filter((i) => i >= 0);
  if (alvo >= naoZero.length) {
    for (const i of naoZero) {
      if (quotas[i] > 0) continue;
      // Idem sem spread: quotas acompanha as caixas (teto de
      // lista de 1 milhão) e Math.max(...quotas) estourava a
      // pilha com RangeError no rateio. Primeiro máximo, como o
      // indexOf(max) fazia — empate segue pelo índice menor.
      let doador = 0;
      for (let j = 1; j < quotas.length; j++) {
        if (quotas[j] > quotas[doador]) doador = j;
      }
      if (quotas[doador] > 1) { quotas[doador]--; quotas[i] = 1; }
    }
  }
  return quotas;
}

// Validação única da caixa que pode gerar janela (SSOT): quem mede
// bounds do setor p/ ratear orçamento usa a mesma geometria
// (centro/meia/yaw daqui, não o min/max cru), senão caixa rejeitada
// aqui (prédio gigante/absurdo) ou bbox envenenado por vértice-spike
// esticava os bounds até o jogador e o setor longe recebia o teto
// cheio de perto.
// Leitura protegida campo a campo: getter hostil/mutante na caixa
// (dado de setor/save) derrubava o cálculo inteiro — nome Symbol
// lançava na chave do hash e o prédio são ao lado perdia as
// janelas junto. Cada campo é lido uma única vez e fotografado;
// ilegível vale declarado-quebrado (rejeita), nome não-texto vale
// '' (só é semente do hash, não geometria).
function lerCampoCaixa(objeto, campo) {
  try { return { ok: true, valor: objeto?.[campo] }; }
  catch { return { ok: false, valor: undefined }; }
}
function fotografarPonto(ponto, campos) {
  if (!ponto || typeof ponto !== 'object') return null;
  const foto = {};
  for (const campo of campos) {
    const { ok, valor } = lerCampoCaixa(ponto, campo);
    if (!ok) return null;
    foto[campo] = valor;
  }
  return foto;
}

export function geometriaCaixaJanela(box) {
  if (!box || typeof box !== 'object') return null;
  const minBruto = lerCampoCaixa(box, 'min');
  const maxBruto = lerCampoCaixa(box, 'max');
  const centerBruto = lerCampoCaixa(box, 'center');
  const halfBruto = lerCampoCaixa(box, 'halfExtents');
  const yawBruto = lerCampoCaixa(box, 'yaw');
  const eaveBruto = lerCampoCaixa(box, 'eaveY');
  const ratioBruto = lerCampoCaixa(box, 'footprintRatio');
  const nomeBruto = lerCampoCaixa(box, 'name');
  const layersMaskBruto = lerCampoCaixa(box, 'layersMask');
  if (!minBruto.ok || !maxBruto.ok || !centerBruto.ok || !halfBruto.ok ||
      !yawBruto.ok || !eaveBruto.ok || !ratioBruto.ok ||
      !layersMaskBruto.ok) return null;
  // A janela nasce em grupo irmão do prédio, não filho dele: sem
  // carregar a máscara de layers da fonte, prédio só na layer 2
  // (exclusão do reflexo) ganhava janela na layer 0 e ela aparecia
  // p/ câmera que não vê o prédio. Ausente vale a layer padrão do
  // Three (máscara 1); declarada vale a máscara efetiva do teste
  // bitwise do renderer (int32), e sem bit efetivo nenhuma câmera
  // desenha a fonte — caixa rejeitada, como na coleta.
  let layersMask = 1;
  if (layersMaskBruto.valor !== undefined) {
    try { layersMask = layersMaskBruto.valor | 0; }
    catch { return null; }
    if (layersMask === 0) return null;
  }
  const min = fotografarPonto(minBruto.valor, ['x', 'y', 'z']);
  const max = fotografarPonto(maxBruto.valor, ['x', 'y', 'z']);
  if (!min || !max) return null;
  const centerFoto = centerBruto.valor === undefined ? undefined
    : fotografarPonto(centerBruto.valor, ['x', 'z']);
  const halfFoto = halfBruto.valor === undefined ? undefined
    : fotografarPonto(halfBruto.valor, ['x', 'z']);
  if (centerFoto === null || halfFoto === null) return null;
  const nome = nomeBruto.ok && typeof nomeBruto.valor === 'string'
    ? nomeBruto.valor : '';
  // Caixa parcialmente NaN (centro.z, min.x) gerava placement NaN:
  // instancia invisivel queimando orcamento e bounding sphere NaN no
  // grupo inteiro. Geometria invalida rejeita, nao inventa fachada.
  if (![min.x, min.y, min.z, max.x, max.y, max.z].every(Number.isFinite) ||
      min.x > max.x || min.y > max.y || min.z > max.z) return null;
  if (centerFoto !== undefined &&
      !(Number.isFinite(centerFoto.x) && Number.isFinite(centerFoto.z))) return null;
  if (halfFoto !== undefined &&
      !(Number.isFinite(halfFoto.x) && halfFoto.x > 0 &&
        Number.isFinite(halfFoto.z) && halfFoto.z > 0)) return null;
  if (yawBruto.valor !== undefined && !Number.isFinite(yawBruto.valor)) return null;
  if (eaveBruto.valor !== undefined && !Number.isFinite(eaveBruto.valor)) return null;
  // Razão declarada mas inválida (NaN) não é "sem razão": rejeita em
  // vez de inventar fachada. Ausente (caixa legada/teste) segue aceita.
  // Razão é área do hull / área do retângulo: >1 é dado malformado
  // (tolerância só para erro de float do próprio cálculo).
  if (ratioBruto.valor !== undefined &&
      !(Number.isFinite(ratioBruto.valor) && ratioBruto.valor >= RAZAO_PEGADA_MIN &&
        ratioBruto.valor <= 1 + 1e-6)) return null;
  const center = centerFoto ??
    { x: (min.x + max.x) / 2, z: (min.z + max.z) / 2 };
  const half = halfFoto ??
    { x: (max.x - min.x) / 2, z: (max.z - min.z) / 2 };
  const yaw = Number.isFinite(yawBruto.valor) ? yawBruto.valor : 0;
  // Centro finito mas absurdo (setor/sourceBox com translação
  // corrompida, ex. x=1e9) passava em todas as checagens relativas
  // ao bbox e gerava janela queimando a fração mínima do orçamento
  // a 1e9 m do mapa — e a matriz de instância Float32 deslocava a
  // janela metros da fachada (espaçamento de 64 m nessa magnitude).
  // Mesmo teto de coordenada das redes/cidade/HUD (COORD_MAX_M),
  // sobre o centro de onde as janelas nascem — não sobre min/max
  // XZ crus, que um vértice-spike estica sem mover a fachada.
  if (Math.abs(center.x) > COORD_MAX_M ||
      Math.abs(center.z) > COORD_MAX_M) return null;
  // Centro/meia-extensões inconsistentes com o bbox inventavam fachada
  // longe do prédio: centro a 1 km gerava 47 janelas no ar e meia de
  // 44 m num prédio de 14x10 gerava 140, queimando o orçamento.
  // Retângulo orientado legítimo tem centro dentro do bbox
  // (tolerância p/ Float32/transformação do coletor) e área no máximo
  // a do bbox — o retângulo mínimo da pegada não supera o bbox, que
  // também a envolve; folga de 2% p/ o cisalhamento residual que o
  // coletor fundido aceita. Fora disso é dado malformado: rejeita.
  if (center.x < min.x - 0.05 || center.x > max.x + 0.05 ||
      center.z < min.z - 0.05 || center.z > max.z + 0.05) return null;
  if (4 * half.x * half.z >
      (max.x - min.x) * (max.z - min.z) * 1.02 + 1e-6) return null;
  // Área sozinha não basta: meia longa e fina (20 x 1,75 num prédio
  // de 14x10) tem a mesma área do bbox e gerava 99 de 140 janelas
  // fora do prédio. Lado do retângulo orientado legítimo é a faixa
  // de projeção da pegada num eixo, que nunca passa do diâmetro da
  // pegada — e o diâmetro não passa da diagonal do bbox. Folga de
  // 2% + 5 cm p/ Float32/escala residual do coletor, como na área.
  const diagonal = Math.hypot(max.x - min.x, max.z - min.z);
  if (half.x * 2 > diagonal * 1.02 + 0.05 ||
      half.z * 2 > diagonal * 1.02 + 0.05) return null;
  // Área/diagonal não conferem o yaw: meia 7x5 com yaw 0,3 num bbox
  // 14x10 passava nos dois e gerava 47 janelas, 18 fora do bbox do
  // prédio (yaw trocado/corrompido na sourceBox). O retângulo
  // orientado legítimo cabe no bbox que envolve a pegada: a meia-
  // extensão do AABB dele (|half.x·cos|+|half.z·sin| em X, trocado
  // em Z), somada ao centro, não passa de min/max. Folga de
  // 5 cm + 2% p/ Float32 e o cisalhamento residual que o coletor
  // fundido aceita, como nas checagens acima.
  const cosYaw = Math.abs(Math.cos(yaw)), sinYaw = Math.abs(Math.sin(yaw));
  const folgaContencao = 0.05 + 0.02 * Math.max(
    (max.x - min.x) / 2, (max.z - min.z) / 2);
  if (center.x - (half.x * cosYaw + half.z * sinYaw) < min.x - folgaContencao ||
      center.x + (half.x * cosYaw + half.z * sinYaw) > max.x + folgaContencao ||
      center.z - (half.x * sinYaw + half.z * cosYaw) < min.z - folgaContencao ||
      center.z + (half.x * sinYaw + half.z * cosYaw) > max.z + folgaContencao) {
    return null;
  }
  const width = half.x * 2, depth = half.z * 2;
  const top = Number.isFinite(eaveBruto.valor) ? Math.min(max.y, eaveBruto.valor) : max.y;
  // Idem no Y das janelas (min.y..beiral): prédio a y=1e9 com
  // altura sã gerava andar no céu queimando orçamento. Beiral
  // acima do topo segue clampado em top, como na geração.
  if (Math.abs(min.y) > COORD_MAX_M || Math.abs(top) > COORD_MAX_M) return null;
  const height = top - min.y;
  if (!(height >= 5) || !(width >= 3.5) || !(depth >= 3.5)) return null;
  // Teto de altura é da fachada que gera janela (base..beiral, o
  // mesmo height acima), não do bbox cru: antena/caixa d'água/
  // cumeeira acima do beiral esticava max.y e o prédio são de
  // beiral 15 m perdia todas as janelas ao cruzar 70 m de topo
  // (48 -> 0 na sonda), embora nenhuma janela nasça acima do
  // beiral. Sem beiral declarado top = max.y e o teto segue
  // valendo sobre a altura inteira, como antes.
  if (width > 90 || depth > 90 || height > 70) return null;
  return { min, max, center, half, yaw, width, depth, top, name: nome,
    layersMask };
}

export function caixaElegivelJanela(box) {
  return geometriaCaixaJanela(box) !== null;
}

function candidatosDaCaixa(box) {
  const geo = geometriaCaixaJanela(box);
  if (!geo) return null;
  const { min, center, half, yaw, width, depth, top, name,
    layersMask } = geo;
  const estadoNome = estadoHash01(`${name}|`);
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  // Faces no referencial do prédio: normal local +Z/-Z/+X/-X.
  const faces = [
    { eixo: 'z', sinal: 1, span: width, fixo: half.z },
    { eixo: 'z', sinal: -1, span: width, fixo: -half.z },
    { eixo: 'x', sinal: 1, span: depth, fixo: half.x },
    { eixo: 'x', sinal: -1, span: depth, fixo: -half.x },
  ].map((face) => {
    const lista = [];
    if (face.span < 4.5) return lista;
    const cols = Math.floor((face.span - 1.8) / 2.5);
    if (cols < 1) return lista;
    for (let floorY = min.y + 2.6; floorY < top - 1.1; floorY += 3.0) {
      for (let col = 0; col < cols; col++) {
        const along = -face.span / 2 + (face.span / (cols + 1)) * (col + 1);
        const roll = hash01APartirDe(estadoNome,
          `${face.eixo}${face.sinal}|${Math.round(along * 2)}|${Math.round(floorY)}`);
        if (roll < 0.22) continue; // parede cega determinística
        const offset = 0.045 * face.sinal;
        const localX = face.eixo === 'z' ? along : face.fixo + offset;
        const localZ = face.eixo === 'z' ? face.fixo + offset : along;
        lista.push({
          x: center.x + localX * cos + localZ * sin,
          y: floorY,
          z: center.z - localX * sin + localZ * cos,
          rotationY: yaw + (face.eixo === 'z'
            ? (face.sinal > 0 ? 0 : Math.PI)
            : (face.sinal > 0 ? Math.PI / 2 : -Math.PI / 2)),
          lit: roll > 0.82, seed: roll, layersMask,
        });
      }
    }
    return lista;
  });
  return { faces, geo };
}

export function computeWindowPlacements(boxes, opcoes = {}) {
  // Opções null lançavam na desestruturação em vez de cair no
  // padrão declarado (teto do orçamento), como o ausente; getter
  // hostil idem, sem apagar o teto são ao lado.
  const lerOpcao = (campo, padrao) => {
    const { ok, valor } = lerCampoCaixa(opcoes ?? {}, campo);
    return ok && valor !== undefined ? valor : padrao;
  };
  const maxTotalBruto = lerOpcao('maxTotal', ORCAMENTO_JANELAS.total);
  const maxPerBoxBruto = lerOpcao('maxPerBox', 140);
  // Teto é contagem de instâncias: só número de verdade vale, e
  // fracionário vale o piso. Coagido inventava orçamento
  // (maxTotal true -> 1 janela, '10' -> 10) e maxPerBox 10,9
  // gerava 11, furando o teto declarado; Symbol ainda lançava na
  // comparação. Fora do contrato vale o inválido já declarado
  // (NaN/negativo: nenhuma janela); Infinity segue sem teto, como
  // o rateio já tratava.
  const tetoContagem = (valor) => valor === Infinity ? Infinity
    : Number.isFinite(valor) ? Math.floor(valor) : 0;
  const maxTotal = tetoContagem(maxTotalBruto);
  const maxPerBox = tetoContagem(maxPerBoxBruto);
  if (!(maxTotal > 0) || !(maxPerBox > 0)) return [];
  const porCaixa = [];
  // Mesmo volume coletado duas vezes (OSM + detalhe sobrepostos, ou
  // fonte repetida no merge) gerava janela duplicada na mesma parede:
  // z-fighting e orçamento queimado. Dedupe pela geometria da caixa
  // (nome não entra: o mesmo prédio pode vir com nomes distintos).
  const vistas = new Set();
  // Dedupe de caixa não basta: cópias sobrepostas com topo/beiral
  // diferentes (OSM baixo + detalhe alto, mesma pegada) escapam da
  // chave e emitiam as janelas dos andares comuns duas vezes, no
  // mesmo plano. Placement repetido (posição + orientação do plano,
  // módulo π) sai uma vez só — filtrado antes do rateio, p/ a
  // duplicata não queimar orçamento nem quota de outro prédio.
  const placementsVistos = new Set();
  // Lista que não é array vale vazia (objeto lançava no for-of,
  // string iterava caractere a caractere como caixa) e elemento
  // com getter hostil vale ausente: um item ilegível derrubava o
  // cálculo inteiro e o prédio são ao lado perdia as janelas junto
  // (mesma régua da caixa com nome Symbol). Leitura por índice,
  // uma única vez; buraco esparso segue rejeitado como ausente.
  const totalCaixas = listaLegivel(boxes) === true
    ? (comprimentoLista(boxes) ?? 0) : 0;
  for (let indiceCaixa = 0; indiceCaixa < totalCaixas; indiceCaixa++) {
    const leituraCaixa = lerCampoCaixa(boxes, indiceCaixa);
    if (!leituraCaixa.ok) continue;
    const box = leituraCaixa.valor;
    // Valida antes de marcar vista: caixa inválida (razão/beiral/yaw
    // NaN) com a mesma chave da válida envenenava o dedupe e a cópia
    // boa do mesmo prédio perdia todas as janelas.
    const candidatos = candidatosDaCaixa(box);
    if (!candidatos) continue;
    const { faces, geo } = candidatos;
    // Dedupe pela fotografia validada, não relendo a caixa crua:
    // getter mutante entre validação e chave envenenava o dedupe.
    const centro = geo.center;
    const meia = geo.half;
    // Retângulo não tem eixo privilegiado: yaw+90° com meia-extensões
    // trocadas é o mesmo volume — forma canônica p/ o dedupe enxergar.
    let yawCanon = ((geo.yaw % Math.PI) + Math.PI) % Math.PI;
    let meiaX = meia.x, meiaZ = meia.z;
    if (yawCanon >= Math.PI / 2) {
      yawCanon -= Math.PI / 2;
      [meiaX, meiaZ] = [meiaZ, meiaX];
    }
    // Beiral acima do topo é clampado na geração (top = min(max.y,
    // eaveY)); a chave usa o mesmo valor clampado, senão a cópia com
    // eaveY=100 do mesmo prédio escapava do dedupe e duplicava janela.
    // Máscara entra na identidade: o mesmo volume em layers
    // distintas é desenho p/ câmeras distintas, e dedupar pela
    // geometria apagava a janela da segunda máscara.
    const chave = [centro.x, centro.z, meiaX, meiaZ, geo.min.y,
      geo.top, yawCanon]
      .map((v) => Math.round(v * 20)).join('|') + `|${geo.layersMask}`;
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    const facesUnicas = faces.map((lista) => lista.filter((p) => {
      const rot = ((p.rotationY % Math.PI) + Math.PI) % Math.PI;
      const chaveP = [p.x, p.y, p.z, rot]
        .map((v) => Math.round(v * 1000)).join('|') + `|${p.layersMask}`;
      if (placementsVistos.has(chaveP)) return false;
      placementsVistos.add(chaveP);
      return true;
    }));
    const total = facesUnicas.reduce((a, f) => a + f.length, 0);
    if (total) porCaixa.push({ faces: facesUnicas, total, teto: Math.min(maxPerBox, total) });
  }
  const quotasCaixa = ratear(porCaixa.map((c) => c.teto), maxTotal);
  const placements = [];
  porCaixa.forEach((caixa, i) => {
    const quotasFace = ratear(caixa.faces.map((f) => f.length), quotasCaixa[i]);
    caixa.faces.forEach((lista, f) => {
      const quota = quotasFace[f];
      // Amostragem sistemática sobre andar×coluna: cobre todos os
      // andares em vez de cortar o topo quando o teto estoura.
      for (let k = 0; k < quota; k++) {
        placements.push(lista[Math.floor(((k + 0.5) * lista.length) / quota)]);
      }
    });
  });
  return placements;
}
