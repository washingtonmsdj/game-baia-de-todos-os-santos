import * as THREE from 'three';
import { computeWindowPlacements, orientedFootprint, estimateEaveY,
  decodeSourceBoxes, geometriaCaixaJanela,
  indicesVerticesReferenciados, estadoLOD,
  transformacaoEmPe, amostrarComExtremosSuportados,
  MAX_AMOSTRAS_PEGADA } from './windowPlacements.mjs';
import { ORCAMENTO_JANELAS } from './janelasOrcamentoCore.mjs';
import { primcountGeometriaInstanciada } from './espuma-margem.mjs';

// Janelas instanciadas nas fachadas: vidro (escuro/aceso por cor de instância)
// + moldura clara atrás. 2 draw calls no total, teto de instâncias, só em
// volumes nomeados de prédio/fachada com pegada plausível. A caixa é
// orientada pela pegada real (C2): prédio em rua diagonal ganha janela na
// parede, não nos cantos da bbox; pegada que preenche mal o retângulo
// (L/cluster) é rejeitada no cálculo em vez de inventar fachada. Vida de
// protótipo declarada — não afirma abertura real nem aprova fachada.
const BUILDING_NAME = /(reboco|fachada|volumes osm|edificios identificados|edifícios identificados|predio|prédio|building|mercado|casarao|casarão)/i;
const SKIP_NAME = /(terreno|asfalto|guia|cais|contencao|fundo|areia|escada|telha|water)/i;
// Amostra determinística dos vértices desenhados em mundo (teto p/
// mesh densa não travar o passe do setor; stride + extremos
// suportados da régua única em windowPlacements, sem
// aleatoriedade). Só referenciados pelo índice: vértice solto do
// dado não desenha e esticava a pegada até ele (ver
// indicesVerticesReferenciados).
export function sampleWorldVertices(object, intervalos = null) {
  const pos = object.geometry?.attributes?.position;
  if (!pos?.count) return [];
  const indices = indicesVerticesReferenciados(object.geometry, intervalos);
  const v = new THREE.Vector3();
  const ponto = { x: 0, y: 0, z: 0 };
  return amostrarComExtremosSuportados(indices.length, MAX_AMOSTRAS_PEGADA,
    (i) => {
      v.fromBufferAttribute(pos, indices[i]).applyMatrix4(object.matrixWorld);
      ponto.x = v.x; ponto.y = v.y; ponto.z = v.z;
      return ponto;
    });
}

// Caixa de mundo exata dos vértices desenhados (referenciados): o
// computeBoundingBox inclui vértice solto e o bbox presetado do
// accessor pode mentir (padding/deslocado) — os dois esticavam
// min/max e a janela nascia fora do prédio ou o prédio perdia a
// janela pela razão de pegada. Sem vértice finito, null.
function caixaVerticesDesenhados(object, intervalos = null) {
  const pos = object.geometry.attributes.position;
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  let algum = false;
  for (const i of indicesVerticesReferenciados(object.geometry, intervalos)) {
    v.fromBufferAttribute(pos, i).applyMatrix4(object.matrixWorld);
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) continue;
    box.expandByPoint(v);
    algum = true;
  }
  return algum ? box : null;
}

export function orientedBoxFromSamples(name, samples, bbox) {
  const footprint = orientedFootprint(samples);
  if (!footprint) return null;
  return { name,
    min: { x: bbox.min.x, y: bbox.min.y, z: bbox.min.z },
    max: { x: bbox.max.x, y: bbox.max.y, z: bbox.max.z },
    center: footprint.center, halfExtents: footprint.halfExtents,
    yaw: footprint.yaw, footprintRatio: footprint.footprintRatio,
    eaveY: estimateEaveY(samples, footprint.hullArea) ?? bbox.max.y };
}

// Material que o renderer não desenha como fachada: visible/
// colorWrite falsy (o projectObject testa `material.visible` por
// truthiness e o gl.colorMask converte p/ booleano — 0/null/''
// não desenham, mas a coleta só barrava `=== false` e flutuava
// 48 janelas), transparente com opacidade 0/negativa/NaN
// (alpha 0 do GLB), colorWrite desligado, alphaTest acima da
// opacidade (diffuse.a = opacity × alpha da textura ≤ opacity, todo
// fragmento descartado), side só-BackSide (desenha o interior da
// casca, nunca a fachada externa — o renderer compensa o espelho no
// flipSided, então determinante negativo não muda isso), teste de
// profundidade ligado com depthFunc NeverDepth e teste de stencil
// ligado (stencilWrite) com função que nunca passa — Never, ou
// Less/Greater/NotEqual sem buffer que satisfaça (ref & máscara)
// contra (stencil & máscara): máscara útil 0, Greater com ref
// mascarado 0 (o default do Three) ou Less com ref mascarado no
// teto. A máscara vai crua p/ o gl.stencilFunc (GLuint, conversão
// ToUint32), então declarada 0,5/'0'/NaN/null/2^32 também mascara
// p/ 0 — só conferir `=== 0` flutuava 36 janelas; 1,5/'1'/-1 têm
// bit efetivo e seguem coletando, como ref fora do extremo.
// Com depthTest desligado o
// NeverDepth nem é consultado e o
// prédio desenha (perdia as janelas); sem stencilWrite o teste de
// stencil nem liga e o NeverStencilFunc idem. Opacidade 0 sem
// transparent só desenha com blending Normal: o renderer só troca
// p/ NoBlending nesse caso — e só com `transparent === false`
// exato: falsy declarado (0/null/'') mantém o blending Normal
// ligado, o alpha 0 devolve o fundo intacto e a coleta flutuava
// 42 janelas (ausente vale o default false do Three e desenha).
// Blending aditivo (e subtrativo/
// multiplicativo premultiplicado) é aplicado mesmo opaco e com
// alpha 0 não altera o fundo — fachada invisível coletava e
// flutuava 36 janelas. Wireframe desenha só as arestas, sem
// superfície de fachada p/ janela sólida colar (36 na sonda);
// o renderer só liga wireframe com `=== true`, então 'false'/1
// desenham sólido e seguem coletando. Idem com blending NoBlending explícito
// mesmo com transparent: o renderer desliga o gl.BLEND e o alpha
// é ignorado (transparent só muda a ordenação) — o prédio desenha
// sólido, mas a coleta o tratava como invisível e ele perdia as
// janelas (36 -> 0 na sonda). alphaTest acima da opacidade segue
// descartando no shader, com ou sem blending. alphaHash idem nos
// materiais cujo shader inclui o chunk e usa a opacidade como
// diffuse.a (Basic/Lambert/Matcap/Phong/Standard/Toon): o limiar
// do hash é clampado em [1e-6, 1], então opacidade abaixo de
// 1e-6 descarta todo fragmento mesmo opaco/NoBlending — mas a
// coleta gerava 36 janelas flutuando. O renderer liga o chunk
// por truthiness (`!!material.alphaHash`), não `=== true`;
// material sem o chunk (Normal/Shader) ignora a flag e segue
// coletando, e opacidade positiva desenha a fração do hash.
// CustomBlending identidade idem: termo da fonte zerado (fator
// Zero, SrcAlpha com opacidade 0, constante zerada, ou fonte
// premultiplicada com opacidade 0) e termo do destino unitário
// (One, OneMinusSrcAlpha com opacidade 0, constante unitária)
// com equação Add/Max/ReverseSubtract devolve o fundo intacto
// p/ qualquer cor/opacidade — mas coletava 36 janelas flutuando.
// Min/Subtract com os mesmos fatores pintam preto (desenha) e
// seguem coletando, como fonte não-zerada.
// Alfa de vértice zerado idem: COLOR_0 vec4 com alfa 0 em todo
// vértice desenhado e vertexColors ligado multiplica
// diffuseColor.a por 0 no color_fragment (USE_COLOR_ALPHA) —
// transparente devolve o fundo intacto e alphaTest/alphaHash
// descartam todo fragmento, mas a coleta só olhava a opacidade
// do material e flutuava 36 janelas. Só nos materiais cujo
// shader inclui o chunk (a mesma lista do alphaHash; Normal/
// Shader ignoram o atributo e seguem coletando), só com
// vertexColors === true e itemSize 4 (a régua do vertexAlphas
// do renderer) e sem morph de cor, que pode somar alfa de volta.
// Opaco/NoBlending ignora o alfa e desenha sólido: segue
// coletando, como opacidade 0 nesses casos. Só contam os
// vértices dos intervalos que este material realmente desenha
// (drawRange × grupo): triângulo alfa 1 fora do drawRange
// salvava a coleta da caixa alfa 0 desenhada (36 janelas
// flutuando), mesma régua da amostra/caixa.
function alfaVerticeZero(material, geometry, intervalos = null) {
  if (material?.vertexColors !== true || !geometry) return false;
  if (!(material.isMeshBasicMaterial || material.isMeshLambertMaterial ||
      material.isMeshMatcapMaterial || material.isMeshPhongMaterial ||
      material.isMeshStandardMaterial || material.isMeshToonMaterial)) {
    return false;
  }
  const cor = geometry.attributes?.color;
  if (cor?.itemSize !== 4 || typeof cor.getW !== 'function' ||
      geometry.morphAttributes?.color?.length) return false;
  const indices = indicesVerticesReferenciados(geometry, intervalos);
  if (!indices.length) return false;
  try {
    return indices.every((i) => cor.getW(i) === 0);
  } catch { return false; }
}
function materialInvisivel(material, geometry = null, intervalos = null) {
  if (!material) return false;
  const alfaZero = alfaVerticeZero(material, geometry, intervalos);
  if (!material.visible || !material.colorWrite) return true;
  if (material.wireframe === true) return true;
  if (material.side === THREE.BackSide) return true;
  if (material.depthTest &&
      material.depthFunc === THREE.NeverDepth) return true;
  if (material.stencilWrite &&
      (material.stencilFunc === THREE.NeverStencilFunc ||
       (material.stencilFunc === THREE.LessStencilFunc ||
        material.stencilFunc === THREE.GreaterStencilFunc ||
        material.stencilFunc === THREE.NotEqualStencilFunc))) {
    if (material.stencilFunc === THREE.NeverStencilFunc) return true;
    // Máscara/ref efetivos do gl.stencilFunc (ver acima): máscara
    // GLuint (ToUint32), ref GLint clampado aos 8 bits do buffer.
    // O teste compara (ref & máscara) com (stencil & máscara), e o
    // stencil só tem 8 bits: Greater com ref mascarado 0 (o default
    // do Three!) e Less com ref mascarado no teto da máscara útil
    // nunca passam p/ buffer nenhum, mas a coleta só olhava a
    // máscara e flutuava 36 janelas; máscara só fora dos 8 bits
    // (0x100) idem p/ Less/Greater/NotEqual. Acesso/conversão que
    // lança (getter/BigInt) também não é prova de desenho.
    let mascaraUtil = 0, refMascarado = 0, legivel = true;
    try {
      const mascara = material.stencilFuncMask >>> 0;
      mascaraUtil = mascara & 0xff;
      const ref = Math.min(0xff, Math.max(0, material.stencilRef | 0));
      refMascarado = ref & mascara;
    } catch { legivel = false; }
    if (!legivel) return true;
    if (material.stencilFunc === THREE.GreaterStencilFunc &&
        refMascarado === 0) return true;
    if (material.stencilFunc === THREE.LessStencilFunc &&
        refMascarado >= mascaraUtil) return true;
    if (material.stencilFunc === THREE.NotEqualStencilFunc &&
        mascaraUtil === 0) return true;
  }
  if (material.blending !== THREE.NoBlending &&
      (alfaZero ||
        (material.opacity !== undefined && !(material.opacity > 0))) &&
      ((material.transparent !== false &&
        material.transparent !== undefined) ||
       material.blending === THREE.AdditiveBlending ||
       (material.premultipliedAlpha &&
        (material.blending === THREE.SubtractiveBlending ||
         material.blending === THREE.MultiplyBlending)))) return true;
  if (material.blending === THREE.CustomBlending &&
      (material.blendEquation === THREE.AddEquation ||
       material.blendEquation === THREE.MaxEquation ||
       material.blendEquation === THREE.ReverseSubtractEquation)) {
    const alphaZero = material.opacity === 0 || alfaZero;
    const corConstante = material.blendColor;
    const constantePreta = corConstante?.r === 0 &&
      corConstante?.g === 0 && corConstante?.b === 0;
    const constanteBranca = corConstante?.r === 1 &&
      corConstante?.g === 1 && corConstante?.b === 1;
    const fonteZerada = material.blendSrc === THREE.ZeroFactor ||
      (material.blendSrc === THREE.ConstantAlphaFactor &&
        material.blendAlpha === 0) ||
      (material.blendSrc === THREE.OneMinusConstantAlphaFactor &&
        material.blendAlpha === 1) ||
      (material.blendSrc === THREE.ConstantColorFactor && constantePreta) ||
      (material.blendSrc === THREE.OneMinusConstantColorFactor &&
        constanteBranca) ||
      (alphaZero &&
        (material.blendSrc === THREE.SrcAlphaFactor ||
         material.blendSrc === THREE.SrcAlphaSaturateFactor ||
         (material.premultipliedAlpha &&
          (material.blendSrc === THREE.OneFactor ||
           material.blendSrc === THREE.SrcColorFactor))));
    const destinoUnitario = material.blendDst === THREE.OneFactor ||
      (material.blendDst === THREE.ConstantAlphaFactor &&
        material.blendAlpha === 1) ||
      (material.blendDst === THREE.OneMinusConstantAlphaFactor &&
        material.blendAlpha === 0) ||
      (material.blendDst === THREE.ConstantColorFactor && constanteBranca) ||
      (material.blendDst === THREE.OneMinusConstantColorFactor &&
        constantePreta) ||
      (alphaZero &&
        material.blendDst === THREE.OneMinusSrcAlphaFactor);
    if (fonteZerada && destinoUnitario) return true;
  }
  if (material.alphaHash &&
      (alfaZero ||
        (material.opacity !== undefined && material.opacity < 1e-6)) &&
      (material.isMeshBasicMaterial || material.isMeshLambertMaterial ||
       material.isMeshMatcapMaterial || material.isMeshPhongMaterial ||
       material.isMeshStandardMaterial || material.isMeshToonMaterial)) {
    return true;
  }
  return material.alphaTest > 0 &&
    (alfaZero || (Number.isFinite(material.opacity) &&
      material.opacity < material.alphaTest));
}

// Materiais que o renderer realmente desenha neste mesh. Espelha o
// projectObject do Three: material único desenha se visível e não
// invisível efetivo; array de materiais só desenha pelos grupos da
// geometria (grupo apontando p/ material visível) — array vazio,
// geometria sem grupos ou grupo só com material invisível não
// desenha nada, mesmo havendo material visível não usado no array.
// drawRange/índice vazios idem. Layers com máscara efetiva 0 idem:
// nenhuma câmera passa no teste de layers (disableAll), mas a coleta
// gerava 66 janelas no prédio solto e 134 no fundido. O teste do
// Three é bitwise (`mask & cameraMask`, conversão p/ int32), então
// máscara declarada 0,5/'0'/NaN/null/2^32 também não desenha p/
// câmera nenhuma — só conferir `=== 0` flutuava 36 janelas no solto
// e 72 no fundido; 1,5/'1'/2^32+1 têm bit efetivo e seguem
// coletando. Layer fora da 0
// segue coletando — a câmera principal habilita a layer 2 da
// exclusão do reflexo, e quem coleta não conhece as layers dela.
// Sem isso a coleta gerava janela flutuando onde não há prédio
// desenhado (44 janelas na sonda). Quem decide fachada é o nome
// destes materiais, não o do array inteiro: reboco sem grupo (ou
// grupo count 0/fora do drawRange) fazia volume genérico em
// concreto ganhar janela, e telha sem grupo vetava o reboco
// desenhado pelo SKIP — material que não desenha não decide nada.
// Os intervalos desenhados (drawRange × grupos) acompanham, pareados
// por material: a amostra/caixa do prédio solto só pode vir dos
// triângulos que o renderer desenha, senão volume em grupo count 0
// ou de material invisível esticava a caixa e o prédio perdia as
// janelas — e o pareamento permite à coleta ignorar só o grupo de
// material SKIP (telha do telhado no mesmo mesh multi-material) sem
// vetar a parede desenhada ao lado dele.
// Primcount efetivo do InstancedMesh: o renderer passa
// object.count cru ao renderInstances e o primcount do GL é
// GLsizei (conversão p/ int32): Infinity/'Infinity' viram 0,
// 2^31 vira negativo (erro, nada desenha), 2^32 vira 0 e
// 2^32+1 desenha só a primeira instância — mas a coleta só
// exigia count >= 1 e gerava as janelas de todas as fontes
// (72 na sonda) onde o renderer não desenha nenhuma. A mesma
// conversão preserva o caminho são: 1,5/'2'/true desenham
// 1/2/1 instâncias e seguem coletando. Acesso/conversão que
// lança (getter/BigInt) também não é prova de desenho.
// count acima da capacidade alocada do instanceMatrix idem:
// instância sem matriz no buffer lê zero no GL e colapsa na
// origem (nenhuma fachada), mas a coleta gerava a janela da
// fonte além da capacidade (capacidade 2, count 3: 108
// janelas p/ 2 prédios desenhados). Vale o menor dos dois,
// mesma contenção que a esfera de culling já aplicava.
function primcountInstancedMesh(object) {
  try {
    const efetivo = object.count | 0;
    const capacidade = object.instanceMatrix?.count | 0;
    const desenhadas = Math.min(efetivo, capacidade);
    return desenhadas > 0 ? desenhadas : 0;
  } catch { return 0; }
}

function desenhoDoMesh(object) {
  const vazio = { materiais: [], intervalos: [], porMaterial: [] };
  // Máscara efetiva do teste bitwise do Three (ver acima); acesso
  // que lança (getter/BigInt) também não é prova de desenho.
  let mascaraEfetiva = 0;
  try { mascaraEfetiva = object.layers?.mask | 0; } catch { /* sem desenho */ }
  if (mascaraEfetiva === 0) return vazio;
  const geometry = object.geometry;
  const total = geometry?.index ? geometry.index.count
    : geometry?.attributes?.position?.count;
  if (!(total > 0)) return vazio;
  // Geometria instanciada com primcount efetivo 0 (instanceCount
  // < 1, Infinity — o padrão — sem atributo instanciado que o
  // limite, ou atributo instanciado vazio): o renderer não
  // desenha instância nenhuma, mas a coleta gerava as janelas do
  // prédio fantasma (48 na sonda). Contagem finita >= 1 e
  // Infinity limitado por atributo instanciado desenham e seguem
  // coletando (ver primcountGeometriaInstanciada).
  if (primcountGeometriaInstanciada(geometry) === 0) return vazio;
  // Idem no InstancedMesh do merge: primcount efetivo 0 (count
  // < 1, Infinity ou fora da faixa do GLsizei — ver
  // primcountInstancedMesh) não desenha instância nenhuma, mas a
  // coleta pelas sourceBoxes gerava as janelas do prédio
  // fantasma (36–72 na sonda).
  if (object.isInstancedMesh && primcountInstancedMesh(object) === 0) {
    return vazio;
  }
  const range = geometry.drawRange || {};
  // Semântica do renderer: desenha [max(0,start), start+count) — com
  // start negativo o fim não anda junto (start=-30, count=36 desenha
  // só 6 índices, não 36). NaN/-Infinity em start/count não desenha
  // nada (drawCount NaN vira 0 no GL; fim -Infinity reprova no
  // renderer), mas a coleta tratava como desenho inteiro e gerava
  // janela flutuando onde não há fachada. start +Infinity idem:
  // janela [Infinity, Infinity+count) clampada no total é vazia,
  // mas tratar como 0 coletava a geometria inteira (mesma régua da
  // espuma/caústicas). count +Infinity é o padrão legítimo do
  // Three e segue desenhando tudo.
  if (Number.isNaN(range.start) || range.start === -Infinity ||
      range.start === Infinity ||
      Number.isNaN(range.count) || range.count === -Infinity) return vazio;
  const inicioBruto = Number.isFinite(range.start) ? range.start : 0;
  const inicio = Math.min(total, Math.max(0, inicioBruto));
  const fim = range.count === Infinity ? total
    : Number.isFinite(range.count)
      ? Math.min(total, Math.max(inicio, inicioBruto + range.count))
      : total;
  if (fim - inicio < 3) return vazio;
  const desenha = (material, intervalos) => !!material && !!material.visible &&
    !materialInvisivel(material, geometry, intervalos);
  if (!Array.isArray(object.material)) {
    return desenha(object.material, [[inicio, fim]])
      ? { materiais: [object.material], intervalos: [[inicio, fim]],
          porMaterial: [{ material: object.material,
            intervalos: [[inicio, fim]] }] }
      : vazio;
  }
  const materiais = [];
  const intervalos = [];
  const porMaterial = [];
  for (const grupo of geometry.groups || []) {
    // count +Infinity é o padrão do addGroup do Three (grupo até o
    // fim da geometria): o renderer clampia no total e desenha, mas
    // a coleta exigia finito e o prédio perdia todas as janelas.
    // NaN/-Infinity seguem fora, como no renderer.
    if (!Number.isFinite(grupo?.start) ||
        !(Number.isFinite(grupo?.count) || grupo?.count === Infinity)) continue;
    const gi = Math.max(inicio, grupo.start);
    const gf = Math.min(fim, grupo.start + grupo.count);
    const material = object.material[grupo.materialIndex];
    if (gf - gi >= 3 && desenha(material, [[gi, gf]])) {
      if (!materiais.includes(material)) materiais.push(material);
      intervalos.push([gi, gf]);
      let entrada = porMaterial.find((e) => e.material === material);
      if (!entrada) {
        entrada = { material, intervalos: [] };
        porMaterial.push(entrada);
      }
      entrada.intervalos.push([gi, gf]);
    }
  }
  return { materiais, intervalos, porMaterial };
}

// Morph de posição ativo desloca o desenho p/ fora da geometria
// base que a amostra/caixa leem (mesma família do skinned/instanced
// solto): influência 1 com deslocamento de 100 m desenhava o prédio
// ao lado e gerava 48 janelas flutuando na origem. Sem influences o
// renderer não aplica morph (updateMorphTargets/GLTFLoader é quem
// as cria) e influência toda zero desenha a base exata — os dois
// seguem coletando. Buraco/ausente no array de influences conta
// como ativo: uniforme indefinido não é prova de base.
function morphDesloca(object) {
  const alvos = object.geometry?.morphAttributes?.position;
  if (!alvos?.length || !object.morphTargetInfluences) return false;
  for (let i = 0; i < alvos.length; i++) {
    if (object.morphTargetInfluences[i] !== 0) return true;
  }
  return false;
}

// Esfera de culling presetada não é prova (mesma família do bbox
// presetado e da esfera do merge de cidade): esfera deslocada/
// pequena/NaN no dado fazia o renderer cullar o prédio solto na
// vista da fachada, mas a coleta gerava as janelas dele (34 na
// sonda) — janela flutuando onde o prédio foi cullado, porque a
// esfera do grupo de janelas cobre as placements. Esfera que não
// contém a caixa local dos vértices desenhados (todos os
// referenciados, não só o intervalo deste mesh: a geometria pode
// ser compartilhada com outro mesh/grupo) é recalculada dessa
// caixa; esfera legítima maior segue intacta e frustumCulled
// desligado não precisa de esfera. No InstancedMesh fundido a
// esfera própria presetada idem: recalcula da geometria já
// corrigida + instâncias.
function corrigirEsferaCulling(object) {
  if (object.frustumCulled === false) return;
  const geometry = object.geometry;
  const pos = geometry?.attributes?.position;
  const esfera = geometry?.boundingSphere;
  if (esfera && pos?.count) {
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    let algum = false;
    for (const i of indicesVerticesReferenciados(geometry)) {
      v.fromBufferAttribute(pos, i);
      if (!Number.isFinite(v.x) || !Number.isFinite(v.y) ||
          !Number.isFinite(v.z)) continue;
      box.expandByPoint(v);
      algum = true;
    }
    if (algum) {
      const centro = esfera.center;
      const contem = centro &&
        Number.isFinite(centro.x) && Number.isFinite(centro.y) &&
        Number.isFinite(centro.z) &&
        Number.isFinite(esfera.radius) && esfera.radius >= 0 &&
        Math.hypot(
          Math.max(Math.abs(box.min.x - centro.x),
            Math.abs(box.max.x - centro.x)),
          Math.max(Math.abs(box.min.y - centro.y),
            Math.abs(box.max.y - centro.y)),
          Math.max(Math.abs(box.min.z - centro.z),
            Math.abs(box.max.z - centro.z))) <=
          esfera.radius * (1 + 1e-6) + 1e-6;
      if (!contem) {
        geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      }
    }
  }
  if (object.isInstancedMesh && object.boundingSphere) {
    // Não usar object.computeBoundingSphere(): ele itera o count
    // cru, e count fora da faixa do GLsizei que desenha 1 instância
    // (2^32+1, primcount efetivo da coleta) virava loop de bilhões
    // de getMatrixAt fora do array — a coleta travava no setor
    // fundido cuja esfera o merge já tinha calculado. Recalcula
    // igual ao Three (união da esfera da geometria por instância),
    // mas só das instâncias desenhadas: primcount efetivo limitado
    // à capacidade alocada do instanceMatrix.
    let capacidade = 0;
    try { capacidade = object.instanceMatrix?.count | 0; } catch { /* 0 */ }
    const instancias = Math.min(primcountInstancedMesh(object),
      Math.max(0, capacidade));
    if (!geometry) { object.boundingSphere.makeEmpty(); return; }
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const esferaInstancia = new THREE.Sphere();
    const matrizInstancia = new THREE.Matrix4();
    object.boundingSphere.makeEmpty();
    for (let i = 0; i < instancias; i++) {
      object.getMatrixAt(i, matrizInstancia);
      esferaInstancia.copy(geometry.boundingSphere)
        .applyMatrix4(matrizInstancia);
      object.boundingSphere.union(esferaInstancia);
    }
  }
}

export function collectBuildingBoxes(root) {
  const boxes = [];
  if (!root?.traverse) return boxes;
  root.updateWorldMatrix?.(true, true);
  const box = new THREE.Box3();
  root.traverse((object) => {
    if (!object.isMesh) return;
    // Mesh oculto (ele ou ancestral) nao ganha janela: o grupo de
    // janelas e filho do setor, nao do mesh, e apareceria flutuando
    // onde o predio esta escondido.
    for (let node = object; node; node = node.parent) {
      if (node.visible === false) return;
      // Layers do ancestral NÃO escondem a subárvore: no
      // projectObject do Three o teste de layers é por nó e os
      // filhos são sempre percorridos — grupo máscara 0 ou só
      // layer 2 com mesh na layer 0 desenha o prédio igual, e
      // barrar a coleta aqui só apagava as janelas dele (48 -> 0
      // na sonda). Quem esconde subárvore é visible=false, acima;
      // a máscara que importa é a do próprio mesh
      // (desenhoDoMesh).
      if (node === root) break;
    }
    // LOD: só o nível mais próximo representa o prédio — coletar
    // todos os níveis gerava caixa/janela duplicada do mesmo volume
    // simplificado (ver estadoLOD). O grupo de janelas segue filho
    // do setor e acompanha o prédio em qualquer nível.
    const lod = estadoLOD(object, root);
    if (lod && !lod.representante) return;
    // Mesh que o renderer não desenha (material invisível efetivo,
    // array sem grupo desenhável, drawRange/índice vazios) também é
    // prédio oculto: o grupo de janelas (material próprio) apareceria
    // flutuando onde não há fachada. Só material desenhado entra no
    // nome que decide fachada/SKIP (ver desenhoDoMesh).
    const { materiais: materials, porMaterial } = desenhoDoMesh(object);
    if (!materials.length) return;
    // Morph ativo: nem a amostra do solto nem as sourceBoxes do
    // fundido descrevem onde o renderer desenha (ver morphDesloca).
    if (morphDesloca(object)) return;
    // Mesh fundido pelo merge de cidade: caixas-fonte orientadas e
    // compactas (Float32Array) no espaço do setor; só transformar
    // centro/yaw/beiral pela matriz do objeto fundido. O nome do
    // fundido é sintético ("merged runtime ... <material>"): quem
    // decide fachada é o nome de cada fonte, senão prédio fundido sob
    // material não-fachada (concreto) perdia a janela que teria solto.
    if (object.userData?.sourceBoxes?.length) {
      // Grupo SKIP desenhado ao lado da parede (laje de telha no
      // mesmo substituto multi-material) não veta as fontes: mesma
      // régua do mesh solto abaixo — só material útil decide
      // fachada, e substituto só com material SKIP não coleta.
      // O nome juntado de todos os materiais desenhados caía no
      // SKIP e o prédio fundido perdia as janelas (0 na sonda,
      // contra as 36 do mesmo volume em material único).
      const uteisFundido = materials.filter(
        (m) => !SKIP_NAME.test(m?.name || ''));
      if (!uteisFundido.length) return;
      const materialUtilFundido = uteisFundido.map((m) =>
        m?.name || '').join(' ');
      // Espelho (determinante negativo) inverte a fachada: o merge ja
      // exclui fonte espelhada, mas ancestral espelhado pos-merge
      // deslocava a janela p/ dentro. Sem tratamento, nao coleta.
      if (!(object.matrixWorld.determinant() > 0)) return;
      // Substituto inclinado/cisalhado pós-merge: a janela vertical
      // não cola na fachada inclinada (ver transformacaoEmPe). A
      // conferência por fonte abaixo segue p/ escala/yaw da fonte.
      if (!transformacaoEmPe(object.matrixWorld.elements)) return;
      // InstancedMesh com count parcial só desenha as primeiras
      // instâncias — e as sourceBoxes estão na ordem das instâncias
      // (merge de cidade): fonte além do primcount efetivo é
      // prédio não desenhado e não ganha janela flutuando
      // (2^32+1 desenha só a primeira, não todas).
      const fontes = decodeSourceBoxes(object.userData.sourceBoxes,
        object.userData.sourceNames || [])
        .slice(0, object.isInstancedMesh
          ? primcountInstancedMesh(object) : undefined);
      if (fontes.some((fonte) =>
        BUILDING_NAME.test(`${materialUtilFundido} ${fonte.name || ''}`) &&
        !SKIP_NAME.test(fonte.name || ''))) {
        corrigirEsferaCulling(object);
      }
      // Eixos locais do predio transformados pela parte linear da
      // matriz de mundo: rotacao+escala nao-uniforme do setor mudam
      // yaw e meia-extensoes de verdade (decompose+abs errava os dois
      // quando o yaw da fonte nao alinhava com os eixos da escala).
      const linear = object.matrixWorld.clone().setPosition(0, 0, 0);
      for (const fonte of fontes) {
        if (!BUILDING_NAME.test(`${materialUtilFundido} ${fonte.name || ''}`) ||
            SKIP_NAME.test(fonte.name || '')) continue;
        const cos = Math.cos(fonte.yaw), sin = Math.sin(fonte.yaw);
        const eixoX = new THREE.Vector3(cos, 0, -sin).applyMatrix4(linear);
        const eixoZ = new THREE.Vector3(sin, 0, cos).applyMatrix4(linear);
        const meiaX = Math.hypot(eixoX.x, eixoX.z) * fonte.halfExtents.x;
        const meiaZ = Math.hypot(eixoZ.x, eixoZ.z) * fonte.halfExtents.z;
        // Cisalhamento/inclinacao: retangulo vira paralelogramo e a
        // janela retangular nao cola mais — rejeita em vez de flutuar.
        const ortogonalidade = Math.abs(eixoX.x * eixoZ.x + eixoX.z * eixoZ.z) /
          Math.max(1e-9, Math.hypot(eixoX.x, eixoX.z) * Math.hypot(eixoZ.x, eixoZ.z));
        if (!(meiaX > 0) || !(meiaZ > 0) || ortogonalidade > 0.05 ||
            Math.abs(eixoX.y) > 0.05 || Math.abs(eixoZ.y) > 0.05) continue;
        const centro = new THREE.Vector3(fonte.center.x, 0, fonte.center.z)
          .applyMatrix4(object.matrixWorld);
        const beiral = new THREE.Vector3(fonte.center.x, fonte.eaveY, fonte.center.z)
          .applyMatrix4(object.matrixWorld);
        const aabb = new THREE.Box3(
          new THREE.Vector3(fonte.min.x, fonte.min.y, fonte.min.z),
          new THREE.Vector3(fonte.max.x, fonte.max.y, fonte.max.z))
          .applyMatrix4(object.matrixWorld);
        boxes.push({ ...fonte,
          name: fonte.name || object.name || materialUtilFundido,
          min: { x: aabb.min.x, y: aabb.min.y, z: aabb.min.z },
          max: { x: aabb.max.x, y: aabb.max.y, z: aabb.max.z },
          center: { x: centro.x, z: centro.z },
          halfExtents: { x: meiaX, z: meiaZ },
          yaw: Math.atan2(-eixoX.z, eixoX.x),
          eaveY: beiral.y });
      }
      return;
    }
    // Mesh multi-material: grupo de material SKIP desenhado (telha
    // do telhado, escada anexa) não veta a parede ao lado — antes o
    // nome juntado de todos os materiais desenhados caía no SKIP e
    // o prédio inteiro perdia as janelas (0 na sonda, contra as da
    // parede sozinha). O grupo SKIP só sai da decisão e da
    // amostra/caixa; nome SKIP do próprio objeto segue vetando, e
    // mesh só com material SKIP não coleta.
    if (SKIP_NAME.test(object.name || '')) return;
    const uteis = porMaterial.filter(
      ({ material }) => !SKIP_NAME.test(material?.name || ''));
    if (!uteis.length) return;
    const materialUtil = uteis.map(({ material }) =>
      material?.name || '').join(' ');
    if (!BUILDING_NAME.test(`${materialUtil} ${object.name || ''}`)) return;
    const intervalos = uteis.flatMap((entrada) => entrada.intervalos);
    // InstancedMesh/skinned/BatchedMesh solto (sem sourceBoxes do
    // merge): amostra de vértice ignora matriz de instância/pose e a
    // caixa saía na origem com beiral da geometria crua — janela
    // flutuando onde não há prédio (batch com instâncias em
    // x=100/130 coletava caixa em x=0). Sem tratamento por
    // instância, não coleta (o fundido instanciado coleta pelas
    // sourceBoxes acima).
    if (object.isInstancedMesh || object.isSkinnedMesh ||
        object.isBatchedMesh) return;
    // Mesh/ancestral inclinado ou cisalhado: a pegada XZ do volume
    // inclinado tem razão 1 e inventava fachada vertical maior que
    // a real (pitch/roll 30°: 61–77 janelas contra 36 do reto).
    if (!transformacaoEmPe(object.matrixWorld.elements)) return;
    corrigirEsferaCulling(object);
    // Caixa só da geometria própria, como a amostra de vértices:
    // setFromObject inclui filhos, e um filho distante (antena/caixa
    // d'água/anexo) esticava min/max — andar nascia abaixo do prédio
    // ou a altura total estourava o teto e o prédio perdia a janela.
    const geometry = object.geometry;
    if (!geometry?.attributes?.position?.count) return;
    // Bbox presetado não é prova (mesmo defeito do merge de cidade):
    // o GLTFLoader grava o min/max declarado do accessor POSITION sem
    // conferir os vértices. Caixa deslocada em Y gerava janela dezenas
    // de metros abaixo do prédio e caixa com padding p/ baixo gerava
    // andar subterrâneo queimando orçamento — a pegada/beiral já vêm
    // dos vértices amostrados, min/max também têm de vir deles, e só
    // dos referenciados (vértice solto não desenha).
    const caixa = caixaVerticesDesenhados(object, intervalos);
    if (!caixa || caixa.isEmpty()) return;
    box.copy(caixa);
    const orientada = orientedBoxFromSamples(object.name || materialUtil,
      sampleWorldVertices(object, intervalos), box);
    if (orientada) boxes.push(orientada);
  });
  return boxes;
}

// Bounds XZ só das caixas que realmente geram janela: medir o setor
// inteiro (setFromObject) deixava mesh não-prédio absurdo (terreno
// gigante) ou prédio rejeitado pelo cálculo esticar os bounds até o
// jogador — setor longe ganhava o teto cheio de setor perto e
// queimava o orçamento compartilhado. Sem caixa elegível, null
// (distância desconhecida = fração mínima, nunca proximidade).
// Bounds do retângulo orientado (onde as janelas nascem), não do
// min/max cru da caixa: prédio denso com 1 vértice-spike fora da
// amostra com stride tinha bbox esticado até a origem com centro/
// meia/beiral sãos — caixa elegível, janela no prédio longe, mas
// bounds tocando o jogador e teto cheio de perto (900 em vez da
// fração mínima de 135 na sonda).
export function boundsCaixasJanela(boxes) {
  let bounds = null;
  for (const box of boxes || []) {
    const geo = geometriaCaixaJanela(box);
    if (!geo) continue;
    const cos = Math.cos(geo.yaw), sin = Math.sin(geo.yaw);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const lx = sx * geo.half.x, lz = sz * geo.half.z;
      const x = geo.center.x + lx * cos + lz * sin;
      const z = geo.center.z - lx * sin + lz * cos;
      if (!bounds) bounds = { minX: x, maxX: x, minZ: z, maxZ: z };
      else {
        bounds.minX = Math.min(bounds.minX, x);
        bounds.maxX = Math.max(bounds.maxX, x);
        bounds.minZ = Math.min(bounds.minZ, z);
        bounds.maxZ = Math.max(bounds.maxZ, z);
      }
    }
  }
  return bounds;
}

export function createFacadeWindows(root, opcoes = {}) {
  // Opções null lançavam na desestruturação em vez de cair no
  // padrão declarado (teto do orçamento, coleta do root).
  const { maxTotal = ORCAMENTO_JANELAS.total, boxes = undefined } =
    opcoes ?? {};
  const placements = computeWindowPlacements(
    boxes === undefined ? collectBuildingBoxes(root) : boxes, { maxTotal });
  if (!placements.length) return { object: null, count: 0, lit: 0 };
  const group = new THREE.Group();
  group.name = 'janelas-fachada';
  const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion(),
    euler = new THREE.Euler(), scale = new THREE.Vector3(1, 1, 1), position = new THREE.Vector3();
  const frame = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1.06, 1.56),
    new THREE.MeshStandardMaterial({ color: 0xf5efe2, roughness: 0.8 }), placements.length);
  frame.name = 'janelas-molduras';
  const glass = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.88, 1.38),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.15,
      emissive: 0x000000 }), placements.length);
  glass.name = 'janelas-vidros';
  const dark = new THREE.Color(0x1d3a4a), litColor = new THREE.Color(0xffd98a),
    sky = new THREE.Color(0x7fb8cc);
  let lit = 0;
  placements.forEach((item, index) => {
    euler.set(0, item.rotationY, 0); quaternion.setFromEuler(euler);
    // Moldura 1,5 cm atrás do vidro, os dois fora da parede (offset no cálculo).
    const back = 0.015;
    position.set(item.x - Math.sin(item.rotationY) * back, item.y,
      item.z - Math.cos(item.rotationY) * back);
    matrix.compose(position, quaternion, scale); frame.setMatrixAt(index, matrix);
    position.set(item.x, item.y, item.z);
    matrix.compose(position, quaternion, scale); glass.setMatrixAt(index, matrix);
    if (item.lit) { glass.setColorAt(index, litColor); lit++; }
    else glass.setColorAt(index, item.seed > 0.55 ? sky : dark);
  });
  frame.instanceMatrix.needsUpdate = true;
  glass.instanceMatrix.needsUpdate = true;
  if (glass.instanceColor) glass.instanceColor.needsUpdate = true;
  frame.computeBoundingSphere?.(); glass.computeBoundingSphere?.();
  group.add(frame, glass);
  return { object: group, count: placements.length, lit };
}
