// Bay of All Saints — espuma de margem: seleção + adaptador Three.js.
// Duck-typed, sem importar 'three': testável em Node com objetos planos.
//
// A cena oficial já traz meshes de foam/halo costeiro no setor
// `water-core` (nós #2322/#2323 do GLB da cidade). Este módulo anima
// ESSES materiais — não cria plano overlay novo (z-fighting com o
// cais) e não toca a superfície da água nem o fundo (caústica mora lá).
// A geometria do halo define a faixa da margem; o shader modula
// alpha/cor pelo padrão+pulsos do núcleo (espuma-core.mjs).
import {
  CANDIDATE_SHORE_FOAM, fotografarConfigEspuma, shoreFoamIntensity,
  shoreFoamQuality, validateShoreFoam,
} from './espuma-core.mjs';

// Leitura protegida campo a campo, uma única vez (mesma régua dos
// núcleos da água): getter hostil/mutante na cena, no material ou
// nas opções derrubava a coleta/apply inteiros — inclusive o mesh
// são ao lado — e nome Symbol lançava na interpolação. Campo
// ilegível vale ausente/sem prova declarada, sem apagar o são.
export const CAMPO_ILEGIVEL_ESPUMA = Symbol('campo-ilegivel-espuma');
export const lerCampoEspuma = (obj, chave) => {
  try { return obj?.[chave]; } catch { return CAMPO_ILEGIVEL_ESPUMA; }
};
const campo = (obj, chave, padrao) => {
  const valor = lerCampoEspuma(obj, chave);
  return valor === undefined || valor === CAMPO_ILEGIVEL_ESPUMA
    ? padrao : valor;
};
// Só texto vale nome; ilegível/não-texto vale '' (sem nome declarado).
// Teto de sanidade do dado, não de qualidade: nome real de mesh/
// material do GLB tem dezenas de caracteres (1024 é folga de sobra
// p/ qualquer setor/tier), mas nome corrompido de dezenas de MB
// era normalizado (NFKD+replace+lowercase) uma vez por token na
// coleta — sonda: 20 MB = ~2,4 s num mesh só da coleta de
// cáusticas, travando o loader do setor. Acima do teto a busca de
// token lê só o prefixo declarado; token além dele não prova
// identidade (nome assim é dado quebrado, não halo/fundo).
export const NOME_OBJETO_ESPUMA_MAX = 1024;
export const nomeObjetoEspuma = (obj) => {
  const nome = lerCampoEspuma(obj, 'name');
  return typeof nome === 'string'
    ? nome.slice(0, NOME_OBJETO_ESPUMA_MAX) : '';
};
// Eco público da identidade do setor (id/role) nas coletas de
// espuma/caústicas: cru, id gigante inchava o retorno/diagnóstico
// na mesma proporção e BigInt/Symbol/objeto quebravam a
// serialização JSON de quem consome a coleta. Só texto são até o
// teto de 160 da identidade do runtime (fotoSetor) ecoa exato;
// acima dele vale null declarado, nunca truncado — prefixo igual
// de setores distintos não pode colidir fingindo o mesmo setor.
export const IDENTIDADE_SETOR_MAX = 160;
export const identidadeSetorPublica = (valor) => (
  typeof valor === 'string' && valor
    && valor.length <= IDENTIDADE_SETOR_MAX ? valor : null);
const escrever = (obj, chave, valor) => {
  try { obj[chave] = valor; return true; } catch { return false; }
};

// Chave de programa anterior (SSOT espuma + caústicas): o retorno do
// customProgramCacheKey alheio é fronteira igual ao getter — função
// que lança, Symbol ou toString hostil derrubava a compilação do
// material no render (template cru), e chave gigante inchava o
// cache de programas do Three a cada consulta. Ilegível vale base
// vazia declarada (o sufixo nosso segue distinguindo a injeção);
// texto são segue exato e, acima do teto, vira comprimento+hash do
// texto inteiro — identidade preservada sem truncar em silêncio
// (prefixo igual de callback diferente não colide no cache).
export const CHAVE_PROGRAMA_ANTERIOR_MAX = 4096;
export const chaveProgramaAnterior = (prevKey) => {
  let bruto;
  try { bruto = prevKey?.() ?? ''; } catch { return ''; }
  // Só texto de verdade (e primitivo numérico/booleano, que o
  // template antigo convertia exato): Symbol/objeto não são chave
  // do contrato do Three e valem base vazia, sem toString alheio.
  const texto = typeof bruto === 'string' ? bruto
    : ['number', 'boolean', 'bigint'].includes(typeof bruto)
      ? String(bruto) : '';
  if (texto.length <= CHAVE_PROGRAMA_ANTERIOR_MAX) return texto;
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2, 33) ^ c;
  }
  return `prev:${texto.length}:`
    + `${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
};

const norm = (text) => String(text ?? '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Régua única de token de nome (SSOT espuma + cáusticas de fundo):
// normaliza uma vez só — por token, nome grande pagava a
// normalização inteira a cada token da lista.
export const temTokenNomeEspuma = (text, tokens) => {
  const normalizado = norm(text);
  return tokens.some((t) => normalizado.includes(t));
};

// Só foam/halo/linha costeira. 'water' genérico fica fora de propósito:
// superfície da baía não é margem.
const FOAM_TOKENS = ['foam', 'espuma', 'halo costeiro', 'linha costeira',
  'shore_foam', 'shorefoam', 'margem'];
const hasToken = (text) => temTokenNomeEspuma(text, FOAM_TOKENS);

// Material que aceita a injeção: padrão do GLB (Standard), Lambert/
// Phong e Basic (halo costuma ser Basic/transparent). ShaderMaterial
// fica fora — shader próprio não tem os chunks que substituímos.
// Só `true` de verdade prova o tipo (o Three grava booleano): flag
// coagida ('false'/1 de dado/manual) coletava material sem os
// chunks como cobertura de espuma — injeção no-op e snapshot
// fingindo halo. Mesma régua em materialRecebeCausticas.
export function materialRecebeEspuma(material) {
  if (!material || typeof material !== 'object') return false;
  return ['isMeshStandardMaterial', 'isMeshLambertMaterial',
    'isMeshPhongMaterial', 'isMeshBasicMaterial']
    .some((chave) => lerCampoEspuma(material, chave) === true);
}

// Régua única "o que a câmera principal de fato desenha"
// (objetoDesenha/materialDesenha/materiaisDesenhados), exportada
// p/ a coleta de caústicas reusar sem duplicar: só halo que
// desenha conta como cobertura da margem: mesh/ancestral
// invisível, mesh fora da layer 0 ou material invisível/sem
// cor/transparente com
// opacidade 0 era coletado igual, e o runtime cedia a faixa
// interna da água (syncHaloYield) p/ um halo que não aparece —
// espuma sumia dos dois lados. Sem layers declarado (objeto
// plano de teste) vale o padrão do Three (layer 0).
// Layers de ANCESTRAL não escondem a subárvore: o projectObject
// do Three testa layers por nó e percorre os filhos igual —
// grupo só na layer 2 (exclusão do reflexo) com halo na layer 0
// desenha na vista principal, mas a coleta o descartava e a
// água não cedia a faixa (espuma duplicada). Quem esconde
// subárvore é visible=false; a máscara que importa é a do mesh.
export function objetoDesenha(object) {
  if (!object || typeof object !== 'object') return false;
  // Máscara efetiva do teste bitwise do Three (`mask & cameraMask`,
  // conversão p/ int32): declarada '0'/null/0,5/NaN/2^32 também não
  // desenha na layer 0 — só conferir número coletava halo/fundo
  // ausente como cobertura. Sem layers declarado vale o padrão do
  // Three (layer 0); acesso/conversão que lança (getter/BigInt)
  // também não é prova de desenho. 1,5/'1' têm o bit e desenham.
  const layers = lerCampoEspuma(object, 'layers');
  if (layers === CAMPO_ILEGIVEL_ESPUMA) return false;
  if (layers !== undefined) {
    const mask = lerCampoEspuma(layers, 'mask');
    try {
      if (mask === CAMPO_ILEGIVEL_ESPUMA || ((mask | 0) & 1) === 0) {
        return false;
      }
    } catch { return false; }
  }
  const vistos = new Set();
  for (let node = object; node && !vistos.has(node);) {
    vistos.add(node);
    const visible = lerCampoEspuma(node, 'visible');
    if (visible === CAMPO_ILEGIVEL_ESPUMA || visible === false) return false;
    const parent = lerCampoEspuma(node, 'parent');
    if (parent === CAMPO_ILEGIVEL_ESPUMA) return false;
    node = parent;
  }
  return true;
}

// Material efetivamente desenhado (mesma régua da fachada):
// visible/colorWrite falsy declarado (0/null/'') não desenha —
// o projectObject testa `material.visible` por truthiness e o
// gl.colorMask converte p/ booleano; só barrar `=== false`
// coletava halo/fundo invisível como cobertura. Ausente
// (undefined, objeto plano) vale o default true do Three.
// depthFunc NeverDepth (0) nunca passa — mas só com o teste de
// profundidade ligado: depthTest falsy declarado desliga o teste
// no renderer e o NeverDepth nem é consultado (halo desenha e
// perdia a cobertura; ausente vale o default true do Three).
// Stencil idem: stencilWrite truthy é quem liga o teste, e função
// que nunca passa descarta todo fragmento — NeverStencilFunc 512,
// ou Less/Greater/NotEqual (513/516/517) sem buffer que satisfaça
// (ref & máscara) contra (stencil & máscara): máscara útil 0,
// Greater com ref mascarado 0 (o default do Three) ou Less com
// ref mascarado no teto da máscara útil. A máscara vai crua p/ o
// gl.stencilFunc (GLuint, conversão ToUint32), então declarada
// 0,5/'0'/NaN/null/2^32/0x100 também mascara p/ útil 0 — só
// conferir `=== 0` coletava halo/fundo invisível como cobertura
// (mesma régua da fachada); 1,5/'1'/-1 têm bit efetivo e ref fora
// do extremo seguem desenhando. Sem stencilWrite o Never não
// barra. alphaHash truthy (o renderer liga o chunk por
// !!material.alphaHash) com opacidade < 1e-6 descarta tudo no
// shader dos materiais com o chunk (Basic/Lambert/Matcap/Phong/
// Standard/Toon — inclui todos que recebem espuma/caústica),
// mesmo opaco/NoBlending. alphaTest acima da opacidade descarta
// todo fragmento (diffuse.a = opacity × boasFoam ≤ opacity);
// opacidade ≤0/NaN some quando o blending de fato usa o alpha —
// transparente, aditivo (2) mesmo opaco (o renderer só força
// NoBlending p/ Normal opaco, e só com transparent === false
// exato: falsy declarado 0/null/'' mantém o blending Normal
// ligado e o alpha 0 devolve o fundo intacto; ausente vale o
// default false do Three e desenha sólido) e
// subtrativo/multiplicativo (3/4) premultiplicados. NoBlending
// (0) ignora o alpha: halo desenha sólido. CustomBlending (5)
// identidade idem (mesma régua da fachada): fonte zerada +
// destino unitário com equação Add/Max/ReverseSubtract
// (100/104/102) devolve o fundo intacto p/ qualquer
// cor/opacidade; Min/Subtract (103/101) pintam e desenham.
const blendingCustomIdentidade = (m) => {
  if (m.blending !== 5
    || !(m.blendEquation === 100
      || m.blendEquation === 104
      || m.blendEquation === 102)) return false;
  const alphaZero = m.opacity === 0;
  const constantePreta = m.blendColorR === 0
    && m.blendColorG === 0 && m.blendColorB === 0;
  const constanteBranca = m.blendColorR === 1
    && m.blendColorG === 1 && m.blendColorB === 1;
  const fonteZerada = m.blendSrc === 200 // ZeroFactor
    || (m.blendSrc === 213 && m.blendAlpha === 0)
    || (m.blendSrc === 214 && m.blendAlpha === 1)
    || (m.blendSrc === 211 && constantePreta)
    || (m.blendSrc === 212 && constanteBranca)
    || (alphaZero
      && (m.blendSrc === 204 // SrcAlphaFactor
        || m.blendSrc === 210 // SrcAlphaSaturateFactor
        || (m.premultipliedAlpha
          && (m.blendSrc === 201 // OneFactor
            || m.blendSrc === 202)))); // SrcColorFactor
  const destinoUnitario = m.blendDst === 201 // OneFactor
    || (m.blendDst === 213 && m.blendAlpha === 1)
    || (m.blendDst === 214 && m.blendAlpha === 0)
    || (m.blendDst === 211 && constanteBranca)
    || (m.blendDst === 212 && constantePreta)
    || (alphaZero && m.blendDst === 205); // OneMinusSrcAlphaFactor
  return fonteZerada && destinoUnitario;
};
// Stencil ligado que nunca passa (ver acima): máscara GLuint
// (ToUint32) só vale nos 8 bits do buffer, ref GLint clampado a
// eles. Acesso/conversão que lança (getter/BigInt) também não é
// prova de desenho.
const stencilNuncaPassa = (m) => {
  if (!m.stencilWrite) return false;
  if (m.stencilFunc === 512) return true; // NeverStencilFunc
  if (!(m.stencilFunc === 513 // LessStencilFunc
    || m.stencilFunc === 516 // GreaterStencilFunc
    || m.stencilFunc === 517)) return false; // NotEqualStencilFunc
  let mascaraUtil = 0, refMascarado = 0;
  try {
    const mascara = m.stencilFuncMask >>> 0;
    mascaraUtil = mascara & 0xff;
    const ref = Math.min(0xff, Math.max(0, m.stencilRef | 0));
    refMascarado = ref & mascara;
  } catch { return true; }
  if (m.stencilFunc === 516) return refMascarado === 0;
  if (m.stencilFunc === 513) return refMascarado >= mascaraUtil;
  return mascaraUtil === 0;
};
// Fotografia única do material: cada campo lido uma vez e
// protegido; ilegível não é prova de desenho.
export const materialDesenha = (material) => {
  if (!material || typeof material !== 'object') return false;
  const chaves = ['visible', 'colorWrite', 'depthFunc', 'depthTest',
    'stencilWrite', 'stencilFunc', 'stencilFuncMask', 'stencilRef',
    'alphaHash', 'opacity', 'isMeshBasicMaterial',
    'isMeshLambertMaterial', 'isMeshMatcapMaterial',
    'isMeshPhongMaterial', 'isMeshStandardMaterial',
    'isMeshToonMaterial', 'alphaTest', 'blending', 'transparent',
    'premultipliedAlpha', 'blendEquation', 'blendSrc', 'blendAlpha',
    'blendDst', 'blendColor'];
  const m = {};
  for (const chave of chaves) {
    const valor = lerCampoEspuma(material, chave);
    if (valor === CAMPO_ILEGIVEL_ESPUMA) return false;
    m[chave] = valor;
  }
  for (const [campoCor, chave] of [['blendColorR', 'r'],
    ['blendColorG', 'g'], ['blendColorB', 'b']]) {
    const valor = lerCampoEspuma(m.blendColor, chave);
    if (valor === CAMPO_ILEGIVEL_ESPUMA) return false;
    m[campoCor] = valor;
  }
  return (m.visible === undefined || Boolean(m.visible))
    && (m.colorWrite === undefined || Boolean(m.colorWrite))
    && !(m.depthFunc === 0
      && (m.depthTest === undefined || Boolean(m.depthTest)))
    && !stencilNuncaPassa(m)
    && !(m.alphaHash && m.opacity !== undefined
      && m.opacity < 1e-6
      && (m.isMeshBasicMaterial || m.isMeshLambertMaterial
        || m.isMeshMatcapMaterial || m.isMeshPhongMaterial
        || m.isMeshStandardMaterial || m.isMeshToonMaterial))
    && !(m.alphaTest > 0
      && (m.opacity ?? 1) < m.alphaTest)
    && !(m.blending !== 0
      && m.opacity !== undefined && !(m.opacity > 0)
      && ((m.transparent !== false
          && m.transparent !== undefined)
        || m.blending === 2
        || (m.premultipliedAlpha
          && (m.blending === 3 || m.blending === 4))))
    && !blendingCustomIdentidade(m);
};

// Primcount efetivo de uma InstancedBufferGeometry (régua única
// p/ espuma/fachada/merge de cidade): o renderer desenha
// min(instanceCount, _maxInstanceCount) instâncias, e o teto só
// nasce de atributo instanciado (count × meshPerAttribute).
// instanceCount Infinity é o PADRÃO da geometria: sem atributo
// instanciado que o limite, o primcount Infinity vira 0 na
// conversão WebIDL do drawArraysInstanced e nada desenha — mas
// a coleta tratava Infinity como desenho (48 janelas flutuando
// na sonda, merge ressuscitando o volume). Atributo instanciado
// com count 0 limita a 0 idem. Contagem finita >= 1 sem atributo
// desenha (primcount finito) e Infinity limitado por atributo
// com count >= 1 também. O primcount limitado é GLsizei
// (conversão p/ int32, mesma régua do InstancedMesh abaixo e da
// sombra): instanceCount/teto 2^31/2^32 não desenham e 2^32+1
// desenha 1 — o floor cru contava bilhões e coletava halo/fundo
// fantasma como cobertura, cedendo a faixa interna da água.
// Acesso/conversão que lança (getter/Symbol/BigInt) também não
// é prova de desenho.
export function primcountGeometriaInstanciada(geometry) {
  try {
    if (!geometry?.isInstancedBufferGeometry) return 1;
    let teto = geometry._maxInstanceCount;
    if (teto === undefined) {
      for (const atributo of Object.values(geometry.attributes ?? {})) {
        const instanciado = atributo?.isInstancedBufferAttribute
          ? atributo
          : (atributo?.data?.isInstancedInterleavedBuffer
            ? atributo.data : null);
        if (!instanciado) continue;
        const limite = instanciado.count * (instanciado.meshPerAttribute ?? 1);
        teto = teto === undefined ? limite : Math.min(teto, limite);
      }
    }
    const bruto = Math.min(geometry.instanceCount, teto ?? Infinity);
    const efetivo = bruto | 0;
    return efetivo > 0 ? efetivo : 0;
  } catch { return 0; }
}

// Teto de contagem de materiais/grupos de UM mesh: lista esparsa/
// proxy com length de milhões travava a coleta fotografando buraco
// (sonda: 2 milhões = ~0,6 s e lista devolvida do mesmo tamanho).
// Mesh real do GLB tem dezenas de grupos no máximo; 4096 é folga
// p/ qualquer tier/cidade maior sem virar laço unbounded. Acima do
// teto vale malformado declarado (sem desenho provado), mesma
// régua do histórico do wake.
export const MATERIAIS_MESH_MAX = 4096;

// Materiais que o renderer desenha NESTE mesh: array só desenha
// pelos grupos da geometria dentro do drawRange — foam sem grupo
// (ou grupo count 0/fora do drawRange) era coletado igual e o
// runtime cedia a faixa p/ halo ausente. Sem geometria declarada
// (objeto plano de teste) vale a lista crua; geometria real do
// GLB sempre declara índice/posição e grupos.
export function materiaisDesenhados(object) {
  if (!object || typeof object !== 'object') return [];
  const materialBruto = lerCampoEspuma(object, 'material');
  if (materialBruto === CAMPO_ILEGIVEL_ESPUMA) return [];
  let ehArray = false;
  try { ehArray = Array.isArray(materialBruto); } catch { return []; }
  // Lista fotografada por índice: elemento hostil vale ausente,
  // vizinho são segue.
  let list;
  if (ehArray) {
    const comprimento = lerCampoEspuma(materialBruto, 'length');
    if (!Number.isInteger(comprimento) || comprimento < 0
      || comprimento > MATERIAIS_MESH_MAX) return [];
    list = [];
    for (let i = 0; i < comprimento; i++) {
      const item = lerCampoEspuma(materialBruto, i);
      list.push(item === CAMPO_ILEGIVEL_ESPUMA ? undefined : item);
    }
  } else {
    list = [materialBruto];
  }
  const geometry = lerCampoEspuma(object, 'geometry');
  if (geometry === CAMPO_ILEGIVEL_ESPUMA) return [];
  // Instanciado sem instância desenhada (mesma régua da fachada):
  // primcount efetivo 0 (instanceCount < 1, Infinity sem atributo
  // instanciado que o limite, atributo instanciado vazio) e
  // InstancedMesh com count < 1 não desenham nada no renderer,
  // mas o halo era coletado e o runtime cedia a faixa interna da
  // água p/ cobertura ausente.
  if (primcountGeometriaInstanciada(geometry) === 0) return [];
  // Primcount efetivo do InstancedMesh é GLsizei (conversão p/
  // int32, mesma régua da fachada): Infinity/'Infinity'/2^32
  // viram 0 e 2^31 vira negativo — nada desenha, mas só exigir
  // count >= 1 coletava halo/fundo fantasma como cobertura e a
  // água cedia a faixa. 1,5/'2'/true desenham 1/2/1 e seguem
  // coletando; acesso/conversão que lança (getter/BigInt) também
  // não é prova de desenho. Capacidade alocada do instanceMatrix
  // idem (mesma contenção da fachada/cidade): count 2 com
  // capacidade 0/ausente não tem matriz p/ instância nenhuma —
  // lê zero no GL e colapsa na origem, sem halo na margem — mas
  // era coletado igual. count acima da capacidade com
  // capacidade >= 1 segue coletando: as instâncias com matriz
  // desenham de verdade e a cobertura é binária aqui.
  const isInstancedMesh = lerCampoEspuma(object, 'isInstancedMesh');
  if (isInstancedMesh === CAMPO_ILEGIVEL_ESPUMA) return [];
  if (isInstancedMesh) {
    let primcount = 0;
    try {
      const count = lerCampoEspuma(object, 'count');
      const instanceMatrix = lerCampoEspuma(object, 'instanceMatrix');
      const capacidade = lerCampoEspuma(instanceMatrix, 'count');
      if (count === CAMPO_ILEGIVEL_ESPUMA
        || instanceMatrix === CAMPO_ILEGIVEL_ESPUMA
        || capacidade === CAMPO_ILEGIVEL_ESPUMA) return [];
      primcount = Math.min(count | 0, capacidade | 0);
    } catch { /* sem desenho */ }
    if (!(primcount > 0)) return [];
  }
  if (!geometry) return list;
  const index = lerCampoEspuma(geometry, 'index');
  if (index === CAMPO_ILEGIVEL_ESPUMA) return [];
  let total;
  if (index) {
    total = lerCampoEspuma(index, 'count');
  } else {
    const attributes = lerCampoEspuma(geometry, 'attributes');
    const position = lerCampoEspuma(attributes, 'position');
    if (attributes === CAMPO_ILEGIVEL_ESPUMA
      || position === CAMPO_ILEGIVEL_ESPUMA) return [];
    total = lerCampoEspuma(position, 'count');
  }
  if (total === CAMPO_ILEGIVEL_ESPUMA || !(total > 0)) return [];
  const rangeBruto = lerCampoEspuma(geometry, 'drawRange');
  if (rangeBruto === CAMPO_ILEGIVEL_ESPUMA) return [];
  const range = rangeBruto || {};
  const rangeStart = lerCampoEspuma(range, 'start');
  const rangeCount = lerCampoEspuma(range, 'count');
  if (rangeStart === CAMPO_ILEGIVEL_ESPUMA
    || rangeCount === CAMPO_ILEGIVEL_ESPUMA) return [];
  // start +Infinity também não desenha: o renderer desenha
  // [max(0,start), start+count) clampado no total, janela vazia
  // — tratar como 0 coletava a geometria inteira como cobertura.
  // count +Infinity é o padrão legítimo e segue desenhando tudo.
  if (Number.isNaN(rangeStart) || rangeStart === -Infinity
      || rangeStart === Infinity
      || Number.isNaN(rangeCount) || rangeCount === -Infinity) return [];
  const inicioBruto = Number.isFinite(rangeStart) ? rangeStart : 0;
  const inicio = Math.min(total, Math.max(0, inicioBruto));
  const fim = rangeCount === Infinity ? total
    : Number.isFinite(rangeCount)
      ? Math.min(total, Math.max(inicio, inicioBruto + rangeCount))
      : total;
  if (fim - inicio < 3) return [];
  if (!ehArray) return list;
  const groupsBruto = lerCampoEspuma(geometry, 'groups');
  if (groupsBruto === CAMPO_ILEGIVEL_ESPUMA) return [];
  let groups = [];
  try {
    if (Array.isArray(groupsBruto)) {
      const comprimento = lerCampoEspuma(groupsBruto, 'length');
      if (Number.isInteger(comprimento) && comprimento >= 0
        && comprimento <= MATERIAIS_MESH_MAX) {
        for (let i = 0; i < comprimento; i++) {
          const grupo = lerCampoEspuma(groupsBruto, i);
          groups.push(grupo === CAMPO_ILEGIVEL_ESPUMA ? undefined : grupo);
        }
      }
    }
  } catch { groups = []; }
  const desenhados = [];
  for (const grupo of groups) {
    const gStart = lerCampoEspuma(grupo, 'start');
    const gCount = lerCampoEspuma(grupo, 'count');
    const gMaterialIndex = lerCampoEspuma(grupo, 'materialIndex');
    if (gStart === CAMPO_ILEGIVEL_ESPUMA
        || gCount === CAMPO_ILEGIVEL_ESPUMA
        || gMaterialIndex === CAMPO_ILEGIVEL_ESPUMA) continue;
    if (!Number.isFinite(gStart)
        || !(Number.isFinite(gCount) || gCount === Infinity)) continue;
    const gi = Math.max(inicio, gStart);
    const gf = Math.min(fim, gStart + gCount);
    const material = list[gMaterialIndex];
    if (gf - gi >= 3 && material && !desenhados.includes(material)) {
      desenhados.push(material);
    }
  }
  return desenhados;
}

// Coleta materiais únicos de espuma de UM setor carregado. Só
// `water-core` carrega foam oficial; ground/visual nunca (espuma não
// mora no terreno nem na fachada). Traverse só do setor, no loader.
export function collectFoamMaterials(root, entry) {
  const materials = new Set();
  let meshes = 0;
  const role = lerCampoEspuma(entry, 'role');
  const idBruto = lerCampoEspuma(entry, 'id');
  const sector = identidadeSetorPublica(idBruto);
  const rolePublico = identidadeSetorPublica(role);
  const traverse = lerCampoEspuma(root, 'traverse');
  if (typeof traverse !== 'function' || role !== 'water-core') {
    return { materials: [], meshes: 0, sector, role: rolePublico };
  }
  try {
    traverse.call(root, (object) => {
      // isMesh coagido ('false' truthy) não é mesh provado.
      if (lerCampoEspuma(object, 'isMesh') !== true
        || !objetoDesenha(object)) return;
      const list = materiaisDesenhados(object);
      let counted = false;
      for (const material of list) {
        if (!materialRecebeEspuma(material) || !materialDesenha(material)) continue;
        const nome = `${nomeObjetoEspuma(object)} ${nomeObjetoEspuma(material)}`;
        if (!hasToken(nome)) continue;
        materials.add(material);
        counted = true;
      }
      if (counted) meshes++;
    });
  } catch { /* traverse que lança: vale o já coletado declarado */ }
  return { materials: [...materials], meshes, sector, role: rolePublico };
}

// GLSL espelha foamPattern() do núcleo (mesmas constantes): CPU é a
// referência do contrato, GPU é a apresentação. A faixa da margem é a
// geometria do halo; aqui entram padrão, pulso e fade vertical junto
// ao nível da água (halo alto demais sobre o cais apaga).
export const SHORE_FOAM_GLSL = /* glsl */`
uniform float uFoamTime;
uniform float uFoamStrength;
uniform float uFoamScale;
uniform float uFoamWaterLevel;
uniform vec3 uFoamColor;
varying vec3 vBoasFoamWorldPos;

float boasFoamPattern(vec2 xz, float s, float t) {
  float u = xz.x * s;
  float v = xz.y * s;
  float a = sin(u * 3.7 + sin(v * 2.1 + t * 0.9) * 1.4);
  float b = sin(v * 4.3 + cos(u * 1.9 - t * 0.7) * 1.2);
  float c = sin((u - v) * 2.6 + t * 0.5);
  float field = (a + b + c) / 3.0;
  return clamp(pow(1.0 - abs(field), 3.0), 0.0, 1.0);
}

float boasShoreFoam(vec3 worldPos) {
  if (uFoamStrength <= 0.0) return 0.0;
  float heightFade = 1.0 - smoothstep(0.12, 0.85, abs(worldPos.y - uFoamWaterLevel));
  float pattern = boasFoamPattern(worldPos.xz, uFoamScale, uFoamTime);
  float pulse = 0.55 + 0.45 * sin(uFoamTime * 6.28318
    + (worldPos.x + worldPos.z) * 0.08);
  return clamp((0.30 + 0.70 * pattern) * pulse, 0.0, 1.0)
    * heightFade * uFoamStrength;
}
`;

// Nível inválido (NaN/Infinity/coagido) ia cru p/ o uniforme e o
// smoothstep do fade vertical devolvia NaN com força > 0 — alpha
// envenenado no halo. Finito absurdo idem: 1e308 vira Infinity no
// float32 do uniforme e o fade apaga a espuma inteira. Mesmo
// domínio do nível da água (water.js/causticas-fundo: -10..10 m);
// fora dele, vale o padrão declarado.
const nivelValido = (v) => (typeof v === 'number' && Number.isFinite(v)
  && v >= -10 && v <= 10 ? v : 0.35);

function makeUniforms(config, waterLevel) {
  return {
    uFoamTime: { value: 0 },
    uFoamStrength: { value: 0 },
    uFoamScale: { value: config.scale },
    uFoamWaterLevel: { value: nivelValido(waterLevel) },
    uFoamColor: { value: { x: config.color[0], y: config.color[1], z: config.color[2] } },
  };
}

// Aplica num material de foam. Idempotente; preserva onBeforeCompile
// anterior (ex.: caústica, se um dia dividirem material). quality
// 'off' não injeta nada. Halo vira transparente sem escrever depth:
// espuma sobre a água não pode furar o fundo nem o cais no depth.
export function applyShoreFoam(material, opcoes) {
  const configBruta = campo(opcoes, 'config', CANDIDATE_SHORE_FOAM);
  const waterLevel = campo(opcoes, 'waterLevel', 0.35);
  const quality = campo(opcoes, 'quality', 'medium');
  // Qualidade fora do vocabulário = 'off': não injeta nem muta o
  // material (antes injetava com força 0 permanente: transparent/
  // depthWrite trocados e alpha zerado no halo).
  const q = shoreFoamQuality(quality);
  if (!material || typeof material !== 'object' || q === 'off') return material;
  const userDataBruto = lerCampoEspuma(material, 'userData');
  if (userDataBruto === CAMPO_ILEGIVEL_ESPUMA) return material;
  const registroExistente = lerCampoEspuma(userDataBruto, 'boasShoreFoam');
  if (registroExistente === CAMPO_ILEGIVEL_ESPUMA
    || registroExistente) return material;
  // Callback/chave anteriores ilegíveis não viram padrão inócuo
  // (mesma régua do fog direcional/caústicas): injetar por cima
  // perdia o callback de quem chamou sem declaração. Sem prova
  // do anterior, material fica intacto (nem transparent/depthWrite).
  const previousBruto = lerCampoEspuma(material, 'onBeforeCompile');
  const prevKeyBruta = lerCampoEspuma(material, 'customProgramCacheKey');
  if (previousBruto === CAMPO_ILEGIVEL_ESPUMA
    || prevKeyBruta === CAMPO_ILEGIVEL_ESPUMA) return material;
  // Fotografia validada é a usada: mutante não troca scale/cor
  // entre validar e gravar o uniforme.
  const config = fotografarConfigEspuma(configBruta);
  if (!config || !validateShoreFoam(config).ok) return material;
  const userData = userDataBruto ?? {};
  const uniforms = makeUniforms(config, waterLevel);
  if (!escrever(userData, 'boasShoreFoam', { config, quality: q, uniforms })) {
    return material;
  }
  if (!userDataBruto && !escrever(material, 'userData', userData)) {
    return material;
  }
  const previous = typeof previousBruto === 'function'
    ? previousBruto : null;
  const injetou = escrever(material, 'onBeforeCompile', (shader, renderer) => {
    previous?.(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    // transformed NÃO inclui instanceMatrix (o project_vertex só a
    // aplica no mvPosition): halo instanciado coletado pela mesma
    // régua de desenho calculava fade vertical/padrão/pulso na
    // origem do mesh, não na instância — mesma régua do fog
    // direcional (ceu-three) e das caústicas.
    shader.vertexShader = 'varying vec3 vBoasFoamWorldPos;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n'
      + '  {\n'
      + '    vec4 boasFoamPos = vec4(transformed, 1.0);\n'
      + '    #ifdef USE_INSTANCING\n'
      + '      boasFoamPos = instanceMatrix * boasFoamPos;\n'
      + '    #endif\n'
      + '    vBoasFoamWorldPos = (modelMatrix * boasFoamPos).xyz;\n'
      + '  }',
    );
    let fragment = SHORE_FOAM_GLSL + shader.fragmentShader;
    // Alpha+cor no diffuse: vale p/ Basic e Standard. Emissive só
    // quando o chunk existe (Standard/Lambert/Phong).
    fragment = fragment.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\n'
      + '  float boasFoam = boasShoreFoam(vBoasFoamWorldPos);\n'
      + '  diffuseColor.rgb = mix(diffuseColor.rgb, uFoamColor, boasFoam);\n'
      + '  diffuseColor.a *= boasFoam;',
    );
    if (fragment.includes('#include <emissivemap_fragment>')) {
      // Emissivo contido (0,18): com 0,35 o pico do halo sobre o
      // corpo raso passava de 1,0 linear mesmo após a água ceder a
      // faixa interna (uHaloFoam) — branco estourado no ACES.
      fragment = fragment.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n'
        + '  totalEmissiveRadiance += uFoamColor * boasFoam * 0.18;',
      );
    }
    shader.fragmentShader = fragment;
  });
  if (!injetou) {
    // Material congelado com userData gravável: o registro tentado
    // fingia espuma sem onBeforeCompile — controlador contava o
    // material e o update dirigia uniformes nunca injetados
    // (mesma régua das caústicas). Desfaz o registro e não toca
    // transparent/depthWrite de halo que não existe.
    try { delete userData.boasShoreFoam; } catch { /* tenta abaixo */ }
    if (lerCampoEspuma(userData, 'boasShoreFoam')) {
      escrever(userData, 'boasShoreFoam', undefined);
    }
    return material;
  }
  escrever(material, 'transparent', true);
  escrever(material, 'depthWrite', false);
  let prevKey = null;
  try {
    prevKey = typeof prevKeyBruta === 'function'
      ? prevKeyBruta.bind(material) : null;
  } catch { prevKey = null; }
  escrever(material, 'customProgramCacheKey',
    () => `${chaveProgramaAnterior(prevKey)}|boas-shore-foam-${q}`);
  escrever(material, 'needsUpdate', true);
  return material;
}

// Controlador com refcount (streaming): unload de um setor não apaga
// material compartilhado; no zero, força zerada. Snapshot p/ smoke
// provar espuma real (materiais/meshes), não só flag ligada.
export function createShoreFoamController(entrada) {
  const configBruta = campo(entrada, 'config', CANDIDATE_SHORE_FOAM);
  const waterLevel = campo(entrada, 'waterLevel', 0.35);
  const quality = campo(entrada, 'quality', 'medium');
  // Config fotografada uma vez: validar/usar leem o mesmo fato.
  const config = fotografarConfigEspuma(configBruta);
  const materials = new Map(); // material -> refcount
  const q = shoreFoamQuality(quality); // inválida = 'off' declarado no snapshot
  let state = { enabled: q !== 'off', quality: q, intensity: 0, time: 0 };
  const uniformsDe = (material) => {
    const userData = lerCampoEspuma(material, 'userData');
    const registro = lerCampoEspuma(userData, 'boasShoreFoam');
    const uniforms = lerCampoEspuma(registro, 'uniforms');
    return uniforms === CAMPO_ILEGIVEL_ESPUMA ? null : uniforms;
  };
  return {
    register(material) {
      const aplicado = applyShoreFoam(material,
        { config, waterLevel, quality: q });
      if (uniformsDe(aplicado)) {
        materials.set(material, (materials.get(material) ?? 0) + 1);
      }
      return material;
    },
    unregister(material) {
      const refs = materials.get(material) ?? 0;
      if (refs <= 1) {
        materials.delete(material);
        const u = uniformsDe(material);
        const strength = lerCampoEspuma(u, 'uFoamStrength');
        if (strength && strength !== CAMPO_ILEGIVEL_ESPUMA) {
          escrever(strength, 'value', 0);
        }
      } else {
        materials.set(material, refs - 1);
      }
      return material;
    },
    // Intensidade de referência na margem (distância 0,5 m) p/ força
    // global; padrão/fade fino são por pixel no GLSL.
    update(opcoes) {
      const time = campo(opcoes, 'time', 0);
      const sunElevationDeg = campo(opcoes, 'sunElevationDeg', 55);
      const underwaterBlend = campo(opcoes, 'underwaterBlend', 0);
      // Tempo inválido = 0 (mesma régua das caústicas): NaN/Infinity/
      // coagido ia cru p/ uFoamTime e p/ o snapshot. Config inválida
      // (ex.: null vindo do dado) não lança nem inventa espuma:
      // intensidade/força zeradas, como no applyShoreFoam.
      const t = Number.isFinite(time) ? time : 0;
      const cfgOk = Boolean(config) && validateShoreFoam(config).ok;
      const intensity = cfgOk ? shoreFoamIntensity({
        distanceToShoreM: Math.min(0.5, config.widthM / 2),
        time: t, sunElevationDeg, underwaterBlend, quality: q, config,
      }) : 0;
      // Normaliza p/ a crista na margem chegar perto de strength.
      const strength = cfgOk
        ? Math.min(1, intensity / Math.max(config.strength, 1e-6)) : 0;
      // Tempo gigante × speed estoura p/ Infinity no float32 do
      // uniforme (sin NaN no GLSL): produto fora do float32 vira
      // fase 0, mesma régua do tempo inválido.
      const tempoShader = cfgOk && Number.isFinite(Math.fround(t * config.speed))
        ? t * config.speed : 0;
      for (const m of materials.keys()) {
        const u = uniformsDe(m);
        const uTime = lerCampoEspuma(u, 'uFoamTime');
        const uStrength = lerCampoEspuma(u, 'uFoamStrength');
        if (uTime && uTime !== CAMPO_ILEGIVEL_ESPUMA) {
          escrever(uTime, 'value', tempoShader);
        }
        if (uStrength && uStrength !== CAMPO_ILEGIVEL_ESPUMA) {
          escrever(uStrength, 'value', strength);
        }
      }
      state = { enabled: q !== 'off' && intensity > 0, quality: q, intensity, time: t };
      return { ...state };
    },
    get snapshot() { return { ...state, materials: materials.size }; },
  };
}
