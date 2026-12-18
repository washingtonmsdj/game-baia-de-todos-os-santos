import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { orientedFootprint, estimateEaveY, encodeSourceBoxes,
  indicesVerticesReferenciados, estadoLOD,
  transformacaoEmPe, amostrarComExtremosSuportados,
  MAX_AMOSTRAS_PEGADA, nomeObjeto, listaLegivel,
  comprimentoLista, lerCampoProtegido,
  capacidadeSequenciaGeometria } from '../windowPlacements.mjs';
import { primcountGeometriaInstanciada } from '../espuma-margem.mjs';

// Instancing/merge de runtime dos setores visuais da cidade.
//
// O package já funde células acima de 300 calls, mas o resíduo semântico
// (escada do Mercado x69, volumes OSM, inox) + várias células carregadas
// somam ~670 calls no spawn. Aqui, só em visual-cell: meshes estáticos de
// mesmo material/atributos viram InstancedMesh (geometria idêntica) ou uma
// geometria fundida por balde espacial de 64 m (preserva frustum culling).
// Ground/water e nós com papel dinâmico/semântico de gameplay ficam intactos;
// identidade dos fundidos vai em userData.sourceNames. Escape: ?instancing=0.
const EXCLUDED_NAME = /(terreno|guia|cais|contencao|fundo|areia|water|foam|halo|lamp|semaforo|signal|collision|gameplay|spawn|crossing|travessia|elevador|elevator)/i;
const EXCLUDED_USERDATA = ['boas_runtime_role', 'ordax_semantic_roles',
  'boas_water_role', 'boas_visual_only', 'boas_ground_cell', 'elevator_id',
  'elevator_role'];
// r14: detalhe/esquadria com boas_location_id nao fundia (74 meshes de
// inox/moldura/revestimento visiveis no spawn, 0 fundidos; delta 148 calls
// no main+reflexo). boas_location_id e identidade, sem consumidor de
// runtime que mova/leia o mesh (grep r14); fundir so detalhe/esquadria
// preserva a identidade em sourceNames/sourceBoxes/sourceLocationIds.
// Fachada/reboco com location segue protegida (tint por predio da lane 3).
const DETAIL_NAME = /(inox|moldura|revestimento|esquadria|vidro)/i;
// r16: o inox que sobrou (56 meshes) e peca do elevador
// (elevator_id/elevator_role, identidade p/ sistema futuro no contrato do
// merge_sector.py) - nao funde. O corte vem de: (a) vidro transparente de
// detalhe funde por material/balde (mesma cor/alfa; ordenacao entre panes
// identicas nao muda o resultado, contra agua/outro vidro o centro do
// balde decide - risco declarado, foto no probe); (b) volumes OSM em
// balde de 256 m (blockout de poucos triangulos; tint por balde fica mais
// grosso, como ja era em 64 m - declarar p/ lane 3).
const OSM_NAME = /(volumes osm|edificios identificados|edifícios identificados)/i;
const BUCKET_M = 64;
const OSM_BUCKET_M = 256;
// r18: chuva no spawn levou o main a 599/600 (margem 1). Detalhe
// (esquadria/vidro/moldura) em balde de 64 m deixava 33 meshes visiveis
// de janelasEsquadria no spawn; simulacao setor+matUuid: -16. Mesmo
// trade do OSM r16: balde 256 m, identidade em sourceNames/sourceBoxes/
// sourceLocationIds, frustum culling mais grosso declarado. Inox do
// elevador segue fora (elevator_id/role em EXCLUDED_USERDATA).
const DETAIL_BUCKET_M = 256;
const MIN_GROUP = 2;
// Teto de sanidade da caixa no espaço do setor (mesma ordem do teto de
// coordenada da coastline/correntes): cidade inteira + baía cabem com
// folga a partir da origem do MVP.
const COORD_MAX_M = 50000;

function attributeSignature(geometry) {
  // gpuType entra na assinatura: é requisito do mergeAttributes
  // (itemSize/normalized/array/gpuType consistentes) e separa o
  // atributo interleaved (gpuType undefined, ex. bufferView com
  // byteStride do glTF) do regular (FloatType). Sem isso os dois
  // caíam no mesmo balde, o merge falhava inteiro com erro no
  // console e nem os meshes saudáveis do balde fundiam.
  const parts = Object.entries(geometry.attributes)
    .map(([name, attr]) => `${name}:${attr.itemSize}:${attr.array?.constructor?.name}:${attr.normalized ? 1 : 0}:${attr.gpuType ?? 'u'}`)
    .sort();
  return `${geometry.index ? 'indexed' : 'plain'}|${parts.join(',')}`;
}

// Cadeia de ancestrais fotografada campo a campo, uma única vez,
// p/ eligible/sem-reflexo/cadeia-de-ordem: cada um relia `parent`
// cru por conta própria, e getter mutante que devolve a raiz nas
// primeiras leituras (estadoLOD aprova) e o próprio mesh depois
// travava o passe do setor p/ sempre nos laços de ancestral
// semântico/visível — sem exceção p/ o catch por mesh conter.
// Ilegível/ciclo vale sem prova só neste mesh (fica solto), mesma
// régua do estadoLOD/coleta de janelas; o fotografado é o usado.
function cadeiaAncestrais(mesh) {
  const cadeia = [];
  const vistos = new Set([mesh]);
  let atual = mesh;
  for (;;) {
    const pai = lerCampoProtegido(atual, 'parent');
    if (!pai.ok) return null;
    if (!pai.valor) return cadeia;
    if (vistos.has(pai.valor)) return null;
    vistos.add(pai.valor);
    cadeia.push(pai.valor);
    atual = pai.valor;
  }
}

function eligible(mesh, relative = null, root = null, cadeia = null) {
  if (!cadeia) return false;
  // C6: nó espelhado (determinante negativo) inverte o winding no merge
  // e o frontFace por instância não corrige: fica mesh comum (1 draw
  // call) até existir dado que exija espelho tratado.
  if (relative && !(relative.determinant() > 0)) return false;
  // BatchedMesh idem: as instâncias vivem nas matrizes internas do
  // batch, não na geometria — fundir dois batches assava só a
  // geometria-base na origem e as cópias por instância sumiam
  // (4 prédios viravam 2 sobrepostos na sonda).
  if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh ||
      mesh.isBatchedMesh) return false;
  // Mesh removido pelo merge leva os filhos junto (removeFromParent):
  // filho nao fundido/semantico sumia da cena sem declarar. Pai com
  // filhos fica mesh comum; os filhos ainda podem fundir por si.
  if (mesh.children?.length) return false;
  // Material lido uma vez e protegido: lista revogada lançava na
  // checagem de tipo e derrubava o passe do setor; ilegível fica
  // mesh comum, como o multi-material.
  let materialMesh;
  try { materialMesh = mesh.material; } catch { return false; }
  if (listaLegivel(materialMesh) !== false || !materialMesh) return false;
  if (materialMesh.transparent &&
      !DETAIL_NAME.test(`${nomeObjeto(mesh)} ${nomeObjeto(materialMesh)}`)) return false;
  const geometry = mesh.geometry;
  const position = geometry?.attributes?.position;
  if (!position?.count) return false;
  // Geometria malformada não funde: atributo com contagem diferente da
  // posição (normal/uv truncado no GLB) concatenava no merge e deslocava
  // os atributos dos vértices saudáveis seguintes (48 posições x 25
  // normais); índice fora da posição e bbox não-finita (posição
  // NaN/Infinity) envenenavam o balde inteiro. Mesh quebrado fica solto
  // (defeito contido nele), o resto do setor funde normal. Atributo
  // instanciado idem: merge o viraria atributo por vértice — o
  // interleaved instanciado não tem a flag do regular (quem declara
  // é o buffer, data.isInstancedInterleavedBuffer) e escapava do
  // gate quando a contagem coincidia com a da posição.
  for (const attr of Object.values(geometry.attributes)) {
    if (!attr || attr.isInstancedBufferAttribute ||
        attr.data?.isInstancedInterleavedBuffer ||
        attr.count !== position.count) {
      return false;
    }
    // Count divergente da capacidade real do array também é
    // geometria malformada: todos os atributos com count truncado
    // (12 num array de 36 vértices) passavam na igualdade acima e o
    // mergeAttributes estourava RangeError, derrubando o passe do
    // setor inteiro em vez de conter o mesh quebrado como solto —
    // idem array maior que count*itemSize. Interleaved guarda a
    // capacidade no buffer (data.count/stride/offset), não no
    // array subjacente inteiro.
    if (!Number.isInteger(attr.count) || attr.count < 0 ||
        !Number.isInteger(attr.itemSize) || attr.itemSize < 1) {
      return false;
    }
    if (attr.isInterleavedBufferAttribute) {
      const data = attr.data;
      if (!data || !ArrayBuffer.isView(data.array) ||
          !Number.isInteger(data.stride) || data.stride < 1 ||
          !Number.isInteger(data.count) ||
          !Number.isInteger(attr.offset) || attr.offset < 0 ||
          attr.offset + attr.itemSize > data.stride ||
          attr.count !== data.count) return false;
    } else if (!ArrayBuffer.isView(attr.array) ||
        attr.array.length !== attr.count * attr.itemSize) {
      return false;
    }
  }
  if (geometry.index) {
    const indices = geometry.index.array;
    if (!indices) return false;
    for (let i = 0; i < indices.length; i++) {
      if (!(indices[i] >= 0 && indices[i] < position.count) ||
          indices[i] % 1 !== 0) return false;
    }
    // index.count acima da capacidade do array: o drawRange
    // inteiro que o merge exige submete intervalo fora do buffer
    // e o WebGL rejeita o draw do mesh solto, mas o merge
    // concatenava o array real e ressuscitava o prédio no
    // substituto (ver capacidadeSequenciaGeometria). Count
    // truncado abaixo da capacidade desenha o trecho e segue
    // fundindo, como antes.
    const capacidade = capacidadeSequenciaGeometria(geometry);
    if (capacidade === null || geometry.index.count > capacidade) {
      return false;
    }
  }
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const bbox = geometry.boundingBox;
  if (!bbox || ![bbox.min.x, bbox.min.y, bbox.min.z,
    bbox.max.x, bbox.max.y, bbox.max.z].every(Number.isFinite)) return false;
  // Bbox presetado não é prova: o GLTFLoader grava o min/max declarado
  // do accessor POSITION sem conferir os vértices. Vértice NaN ou
  // absurdo (1e30) com min/max mentiroso passava no gate acima e o
  // merge envenenava o balde saudável (posição não-finita, bounding
  // sphere NaN, culling derrotado). Confere os vértices reais contra
  // a caixa declarada: caixa maior legítima (morph/padding) segue,
  // caixa menor que o vértice não funde — defeito contido no solto.
  if (position.itemSize !== 3) return false;
  // Merge assa a transformacao no array de posicao (clone +
  // applyMatrix4): posicao normalizada (int8 c/ escala do no
  // compensando) era re-escalada p/ faixa [-1,1] e o predio fundido
  // encolhia p/ ~2 m na origem, com as janelas flutuando na fachada
  // original; posicao inteira truncava transformacao fracionaria.
  // So Float32 preserva o bake (POSITION de glTF e sempre float32;
  // interleaved expoe o Float32Array subjacente). Fora disso fica
  // mesh solto, que renderiza e coleta janela corretos.
  if (position.normalized || !(position.array instanceof Float32Array)) {
    return false;
  }
  const folga = 1e-3 + 1e-6 * Math.max(
    Math.abs(bbox.min.x), Math.abs(bbox.max.x),
    Math.abs(bbox.min.y), Math.abs(bbox.max.y),
    Math.abs(bbox.min.z), Math.abs(bbox.max.z));
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    if (!(x >= bbox.min.x - folga && x <= bbox.max.x + folga &&
          y >= bbox.min.y - folga && y <= bbox.max.y + folga &&
          z >= bbox.min.z - folga && z <= bbox.max.z + folga)) return false;
  }
  // Transform absurdo (escala/translação/cisalhamento do nó) passava
  // com bbox local sã e envenenava o balde: merge gerava posição
  // Float32 Infinity, bounding sphere NaN (culling do balde inteiro
  // derrotado) e sourceBoxes Infinity. Caixa no espaço do setor fora
  // do teto de sanidade não funde — defeito contido no mesh solto,
  // o saudável do mesmo balde funde normal. A caixa é a exata dos
  // vértices desenhados (referenciados), não o bbox presetado: o
  // padding do accessor deslocava o centro do balde (dois prédios a
  // 40 km com padding convergindo p/ o mesmo centro fundiam num
  // balde só, esfera de culling de 20 km) e padding além do teto
  // barrava mesh são. Quem chama usa o centro desta caixa no balde.
  const caixaSetor = new THREE.Box3();
  const vertice = new THREE.Vector3();
  for (const i of indicesVerticesReferenciados(geometry)) {
    vertice.fromBufferAttribute(position, i);
    if (relative) vertice.applyMatrix4(relative);
    caixaSetor.expandByPoint(vertice);
  }
  if (caixaSetor.isEmpty() ||
      ![caixaSetor.min.x, caixaSetor.min.y, caixaSetor.min.z,
        caixaSetor.max.x, caixaSetor.max.y, caixaSetor.max.z]
        .every((v) => Number.isFinite(v) && Math.abs(v) <= COORD_MAX_M)) return false;
  if (Object.keys(geometry.morphAttributes || {}).length) return false;
  // Merge/instancing descartaria estes estados sem declarar: drawRange
  // parcial viraria geometria inteira (triângulo que o autor cortou
  // volta), customDepth/Distance e callbacks de render/sombra somem
  // no substituto. Fica mesh comum até existir tratamento.
  const totalDraw = geometry.index ? geometry.index.count
    : geometry.attributes.position.count;
  const range = geometry.drawRange;
  // Só funde quem desenha a geometria inteira: início negativo
  // desloca o fim no renderer (start=-30, count=36 desenha 6
  // índices) e NaN em start/count não desenha nada — os dois
  // passavam nas comparações antigas (start > 0 / count < total
  // são falsos p/ negativo/NaN) e o merge ressuscitava o volume
  // cortado/oculto inteiro. count Infinity/>total com start 0 é o
  // desenho completo legítimo e segue fundindo.
  if (!range || range.start !== 0 || !(range.count >= totalDraw)) return false;
  // Geometria instanciada com primcount efetivo 0 (instanceCount
  // < 1 ou Infinity — o padrão — sem atributo instanciado que o
  // limite) não desenha instância nenhuma no renderer, mas o
  // merge/instancing ressuscitava o volume cortado inteiro no
  // substituto (mesma família do drawRange acima; a coleta de
  // janelas usa a mesma régua). Primcount > 1 idem pelo outro
  // lado: o mesh comum desenha instanceCount cópias sobrepostas
  // (vidro transparente de detalhe acumula o alfa 3x na sonda),
  // mas a geometria fundida é regular (1 cópia por volume) e o
  // InstancedMesh substituto ignora geometry.instanceCount
  // (o renderer usa object.count) — as cópias sumiam sem
  // declarar. Só primcount efetivo exatamente 1 funde/instancia.
  if (primcountGeometriaInstanciada(geometry) !== 1) return false;
  // Triângulo incompleto (resto count % 3): o renderer ignora o
  // resto de cada mesh, mas o merge concatena as sequências e os
  // restos de meshes distintos se juntam num triângulo fantasma
  // cruzando os dois (4+5 vértices desenhavam 2 triângulos e o
  // fundido desenhava 3, com os stats declarando 2/2). Geometria
  // sã de TRIANGLES tem contagem múltipla de 3 e segue fundindo;
  // a malformada fica solta, defeito contido nela.
  if (totalDraw % 3 !== 0) return false;
  if (mesh.customDepthMaterial || mesh.customDistanceMaterial) return false;
  if (Object.hasOwn(mesh, 'onBeforeRender') || Object.hasOwn(mesh, 'onAfterRender') ||
      Object.hasOwn(mesh, 'onBeforeShadow') || Object.hasOwn(mesh, 'onAfterShadow')) return false;
  // Grupos com material unico sao 1 call; merge sem grupos preserva triangulos.
  if (EXCLUDED_NAME.test(nomeObjeto(mesh))) return false;
  const userData = mesh.userData || {};
  // Já fundido por este passe: refundir trocava as sourceBoxes por
  // prédio por uma caixa gigante do grupo e apagava sourceNames/
  // sourceLocationIds — segundo passe (replay/futuro) perdia a
  // identidade e as janelas dos prédios já fundidos.
  if (userData.boasRuntimeMerged) return false;
  if (EXCLUDED_USERDATA.some((key) => key in userData)) return false;
  if ('boas_location_id' in userData &&
      !DETAIL_NAME.test(`${nomeObjeto(mesh)} ${nomeObjeto(mesh.material)}`)) return false;
  // Volumes OSM estaticos: game_role sem consumidor em runtime (grep r11);
  // fundir preserva triangulos e a identidade vai em sourceNames/sourceBoxes.
  // Qualquer outro game_role segue protegido.
  if (userData.game_role && userData.game_role !== 'static_building_blockout') return false;
  // Nível de LOD não funde: o renderer desenha um nível por
  // distância, mas o merge arrancava todos do LOD e fundia
  // alto+baixo no substituto — os dois volumes sobrepostos p/
  // sempre e o LOD vazio (ver estadoLOD). Fica mesh comum sob o
  // LOD; vizinho fora dele funde normal.
  if (estadoLOD(mesh, root)) return false;
  // Ancestral semântico (grupo do elevador/gameplay/cais...): o merge
  // arrancava o mesh genérico do pai e o substituto nascia na raiz do
  // setor — esconder/mover o grupo semântico não afetava mais a peça.
  // Só entre o mesh e a raiz do setor: acima dela o substituto segue
  // sob o mesmo ancestral, então não bloqueia.
  for (const node of cadeia) {
    if (node === root) break;
    // Layers do ancestral não restringem o desenho do mesh: no
    // projectObject do Three o teste é por nó e os filhos são
    // sempre percorridos — grupo máscara 0/só layer 2 com mesh na
    // layer 0 desenha igual, e o substituto na raiz com a máscara
    // do mesh desenha para as mesmas câmeras. Barrar o merge pela
    // máscara do ancestral só perdia a otimização.
    if (EXCLUDED_NAME.test(nomeObjeto(node))) return false;
    const dados = node.userData || {};
    if (EXCLUDED_USERDATA.some((key) => key in dados)) return false;
    if (dados.game_role && dados.game_role !== 'static_building_blockout') return false;
  }
  const visivelMesh = lerCampoProtegido(mesh, 'visible');
  if (!visivelMesh.ok || visivelMesh.valor === false) return false;
  for (const node of cadeia) {
    const visivel = lerCampoProtegido(node, 'visible');
    if (!visivel.ok || visivel.valor === false) return false;
  }
  // Elegível devolve a caixa exata no espaço do setor (centro do
  // balde); inelegível, false.
  return caixaSetor;
}

// Exclusão do reflexo planar declarada em userData.boasSemReflexo
// (contrato do reflexo-three: truthy exclui o objeto e a subárvore
// dele). O substituto nasce na raiz do setor: sem preservar a marca
// do mesh ou de grupo ancestral entre ele e a raiz, o volume fundido
// voltava a aparecer no espelho da água (3 -> 1 sem marca na sonda,
// idem grupo marcado e grupo misto). Marca na raiz ou acima dela
// segue valendo p/ o substituto, que nasce sob a mesma raiz, e não
// entra aqui. Quem lê a marca é o passe de reflexo; aqui ela só
// separa o balde (marcado não funde com não-marcado, senão um dos
// dois lados perdia a semântica) e é regravada no substituto.
function semReflexoDeclarado(mesh, root, cadeia) {
  if (mesh.userData?.boasSemReflexo) return true;
  for (const node of cadeia) {
    if (node === root) break;
    if (node.userData?.boasSemReflexo) return true;
  }
  return false;
}

// Base ortogonal (rotação + escala, mesmo não-uniforme): o shader de
// instancing divide a normal por |coluna|² antes de multiplicar pela
// matriz de instância, o que é a inversa-transposta exata só com
// colunas ortogonais — o próprio chunk declara "shear transforms in
// the instance matrix are not supported". Com cisalhamento a normal
// instanciada desvia da correta (45° num shear unitário); esse grupo
// funde em vez de instanciar: applyMatrix4 corrige a normal pela
// inversa-transposta e o draw call continua 1.
function baseOrtogonal(relative) {
  const e = relative.elements;
  const colunas = [0, 1, 2].map((i) =>
    new THREE.Vector3(e[i * 4], e[i * 4 + 1], e[i * 4 + 2]));
  const comprimentos = colunas.map((c) => c.length());
  if (!comprimentos.every((l) => Number.isFinite(l) && l > 0)) return false;
  for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
    const cosseno = Math.abs(colunas[a].dot(colunas[b])) /
      (comprimentos[a] * comprimentos[b]);
    if (!(cosseno <= 1e-3)) return false;
  }
  return true;
}

// Ordem de desenho herdada dos grupos ancestrais: no
// projectObject do Three, Group.renderOrder vira o groupOrder dos
// descendentes e é a chave primária da ordenação (antes do
// renderOrder do próprio mesh). O substituto nasce na raiz do
// setor, então sem preservar isso vidro transparente sob grupo
// renderOrder 10 fundia e passava a desenhar na ordem da raiz (0),
// antes de transparentes que deviam vir antes dele. Layers de
// cada grupo acompanham: o groupOrder só é aplicado se o grupo
// passa no teste de layers da câmera. A cadeia inteira importa,
// não só o grupo mais próximo: grupo interno só na layer 2 não
// sobrescreve o externo renderOrder 20 para a câmera da layer 0,
// mas o substituto com um único wrapper interno caía para a ordem
// da raiz nessa câmera. Sem grupo entre mesh e raiz, cadeia vazia
// — o substituto herda a mesma ordem do mesh original.
function cadeiaOrdemGrupos(mesh, root, ancestrais) {
  const cadeia = [];
  for (const node of ancestrais) {
    if (node === root) break;
    const ehGrupo = lerCampoProtegido(node, 'isGroup');
    if (!ehGrupo.ok) return null;
    if (ehGrupo.valor) {
      const ordem = lerCampoProtegido(node, 'renderOrder');
      const layers = lerCampoProtegido(node, 'layers');
      const mascara = layers.ok
        ? lerCampoProtegido(layers.valor, 'mask') : layers;
      if (!ordem.ok || !mascara.ok) return null;
      cadeia.unshift({ renderOrder: ordem.valor,
        layersMask: mascara.valor });
    }
  }
  return cadeia;
}

// Contagem de triângulos dos stats não pode derrubar o passe antes
// da contenção do eligible(): mesh sem geometria (null) ou com
// geometria vazia (sem position) lançava TypeError na pré-passagem
// e o setor inteiro perdia o merge, embora o eligible() já
// contivesse o mesh quebrado como solto. Contagem que não é número
// finito positivo vale 0 triângulos declarados, sem coerção.
function trianglesOf(geometry) {
  try {
    const count = geometry?.index ? geometry.index.count
      : geometry?.attributes?.position?.count;
    // Count inflado acima da capacidade do buffer declarava
    // triângulo que não existe no dado (360 num array de 36):
    // vale a capacidade real da sequência, como no merge/coleta.
    const capacidade = capacidadeSequenciaGeometria(geometry);
    if (capacidade === null) return 0;
    const efetivo = Math.min(count, capacidade);
    return Number.isFinite(efetivo) && efetivo > 0
      ? Math.floor(efetivo / 3) : 0;
  } catch { return 0; }
}

// Instâncias que o renderer desenha de um mesh presente no setor
// (ele pode não fundir, mas entra nos stats): no InstancedMesh o
// primcount efetivo é GLsizei (conversão p/ int32, mesma régua da
// coleta de janelas) — count Infinity/'false'/2^31 desenha 0, mas
// os stats multiplicavam o valor cru e publicavam trianglesBefore
// Infinity/NaN. Acesso/conversão que lança (getter/BigInt) idem:
// 0 declarado. count acima da capacidade alocada do
// instanceMatrix idem: instância sem matriz no buffer colapsa na
// origem, mas os stats contavam os triângulos dela (capacidade 1,
// count 10: 120 em vez de 12). Mesh comum com geometria
// instanciada desenha primcountGeometriaInstanciada cópias: os
// stats contavam 1 (24 triângulos declarados contra 72 desenhados
// com instanceCount 3 em 2 meshes).
function instanciasEfetivas(object) {
  try {
    if (!object.isInstancedMesh) {
      return primcountGeometriaInstanciada(object.geometry);
    }
    const efetivo = object.count | 0;
    const capacidade = object.instanceMatrix?.count | 0;
    const desenhadas = Math.min(efetivo, capacidade);
    return desenhadas > 0 ? desenhadas : 0;
  } catch { return 0; }
}

// Caixa-fonte orientada de um mesh: bbox no espaço do setor + pegada
// (hull XZ amostrado -> retângulo mínimo/yaw/razao) + beiral. Amostra
// com teto da régua única do mesh solto (stride + extremos
// suportados, ver amostrarComExtremosSuportados) p/ o fundido não
// perder canto/beiral que o solto enxerga; geometria degenerada cai
// na bbox com razao 0 (janela rejeita, identidade fica).
function sourceBoxOf(mesh, relative, geometry = mesh.geometry) {
  // Caixa exata dos vértices desenhados, não o bbox presetado:
  // eligible() aceita bbox maior que a geometria (padding do
  // accessor), mas esse padding entrava em sourceBoxes min/max e a
  // janela do prédio fundido nascia abaixo dele (andar
  // subterrâneo). Vértice fora da caixa declarada já foi rejeitado
  // em eligible(); a exata é subconjunto da declarada. Só
  // referenciados pelo índice: vértice solto do dado não desenha e
  // esticava caixa/pegada até ele, derrubando a razão de pegada e
  // as janelas do prédio fundido (36 -> 0 na sonda).
  const pos = geometry.attributes.position;
  const indices = indicesVerticesReferenciados(geometry);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const i of indices) {
    v.fromBufferAttribute(pos, i).applyMatrix4(relative);
    if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
      box.expandByPoint(v);
    }
  }
  const base = { name: nomeObjeto(mesh) || '(sem nome)',
    min: { x: box.min.x, y: box.min.y, z: box.min.z },
    max: { x: box.max.x, y: box.max.y, z: box.max.z } };
  const ponto = { x: 0, y: 0, z: 0 };
  const samples = amostrarComExtremosSuportados(
    indices.length, MAX_AMOSTRAS_PEGADA, (i) => {
      v.fromBufferAttribute(pos, indices[i]).applyMatrix4(relative);
      ponto.x = v.x; ponto.y = v.y; ponto.z = v.z;
      return ponto;
    });
  // Fonte inclinada/cisalhada na transformação assada: o merge
  // preserva o volume (normal corrigida), mas a pegada XZ do volume
  // inclinado inventava fachada vertical p/ a janela do fundido —
  // mesma régua do mesh solto (transformacaoEmPe). Identidade e
  // caixa ficam; razão 0 rejeita só a janela, como degenerada.
  const footprint = transformacaoEmPe(relative.elements)
    ? orientedFootprint(samples) : null;
  if (!footprint) {
    return { ...base, center: { x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2 },
      halfExtents: { x: (box.max.x - box.min.x) / 2, z: (box.max.z - box.min.z) / 2 },
      yaw: 0, eaveY: box.max.y, footprintRatio: 0 };
  }
  return { ...base, center: footprint.center, halfExtents: footprint.halfExtents,
    yaw: footprint.yaw, footprintRatio: footprint.footprintRatio,
    eaveY: estimateEaveY(samples, footprint.hullArea) ?? box.max.y };
}

// Esfera de culling só dos vértices desenhados (referenciados): o
// computeBoundingSphere inclui vértice solto do dado e a esfera do
// substituto inchava até ele (culling do grupo derrotado).
function esferaVerticesReferenciados(geometry) {
  const pos = geometry.attributes.position;
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const i of indicesVerticesReferenciados(geometry)) {
    v.fromBufferAttribute(pos, i);
    if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
      box.expandByPoint(v);
    }
  }
  return box.getBoundingSphere(new THREE.Sphere());
}

// Clone pronto p/ o bake do merge: applyMatrix4 também transforma
// normal/tangent, e atributo inteiro NÃO-normalizado (ex. Int16
// x30000, direção certa porque o shader normaliza) recebia o vetor
// unitário transformado de volta no array inteiro — componente
// 0,707 truncava p/ 0 e a normal/tangente do prédio rotacionado
// zerava no fundido (iluminação morta). Normalizado já desquantiza
// no setXYZ do Three e Float32/Float16 sobrevivem: só o inteiro
// cru vira Float32 no clone. Instancing não assa e não passa aqui.
// Idem normal/tangent com itemSize < 3: o renderer supre o
// componente ausente com 0 (tangent ainda ganha w=1 do vec4), mas
// o applyMatrix4 lê o z do vértice seguinte e escreve sobreposto
// — prédio alinhado fundia com normal diagonal 0,707 e iluminação
// torta. Completa p/ 3 componentes no clone (ausente = 0, como no
// shader; tangent itemSize 3 mantém o w=1 implícito).
function cloneParaMerge(geometry, relative) {
  const clone = geometry.clone();
  for (const nome of ['normal', 'tangent']) {
    const attr = clone.attributes[nome];
    if (!attr || typeof attr.getComponent !== 'function') continue;
    const curto = attr.itemSize < 3;
    if (!curto && (attr.normalized || attr.isFloat16BufferAttribute ||
        !ArrayBuffer.isView(attr.array) ||
        attr.array instanceof Float32Array ||
        attr.array instanceof Float64Array)) continue;
    const itemSize = Math.max(3, attr.itemSize);
    const dados = new Float32Array(attr.count * itemSize);
    for (let i = 0; i < attr.count; i++) {
      for (let c = 0; c < attr.itemSize; c++) {
        dados[i * itemSize + c] = attr.getComponent(i, c);
      }
    }
    clone.setAttribute(nome, new THREE.BufferAttribute(dados, itemSize));
  }
  return clone.applyMatrix4(relative);
}

export function optimizeSectorScene(scene, entry = {}, options = {}) {
  // Fotografia protegida da entrada/opções, campo a campo e uma
  // única vez: getter hostil em id/role/minGroup/bucketM lançava e
  // derrubava a carga do setor inteiro (o load descarta a cena e
  // entra em retry), role Symbol lançava na interpolação do
  // skipped e getter mutante era relido entre conferir e usar.
  // Campo ilegível vale ausente/padrão declarado dele.
  const lerCampo = (objeto, campo) => {
    try { return objeto?.[campo]; } catch { return undefined; }
  };
  const idBruto = lerCampo(entry, 'id');
  const roleBruto = lerCampo(entry, 'role');
  const minGroupBruto = lerCampo(options, 'minGroup');
  const bucketMBruto = lerCampo(options, 'bucketM');
  // sector entra no nome do substituto (interpolação): id/nome
  // Symbol lançava TypeError no meio do passe. Só texto/número
  // declara setor; resto vale o nome do setor ou null.
  const sector = typeof idBruto === 'string' || typeof idBruto === 'number'
    ? idBruto : nomeObjeto(scene) || null;
  // Só visual-cell otimiza (cabeçalho do módulo; ground/water
  // ficam intactos): role ausente/vazio/não-texto fundia igual
  // (3 -> 1 na sonda), e o manifesto não valida role na carga —
  // setor de chão com role faltando/quebrado perdia a identidade
  // no merge em vez de ficar intacto. Sem role texto não-vazio
  // não há prova de visual-cell: skipped declarado, sem fundir.
  const role = typeof roleBruto === 'string' && roleBruto ? roleBruto : null;
  const stats = { sector, role,
    enabled: true, meshesBefore: 0, meshesAfter: 0, removedMeshes: 0,
    mergedGroups: 0, instancedGroups: 0, instancedMeshes: 0,
    trianglesBefore: 0, trianglesAfter: 0, skipped: null };
  // Contenção por mesh no passe inteiro: isMesh/geometry/userData/
  // visible/renderOrder/layers hostis num mesh lançavam na
  // pré-passagem/agrupamento e derrubavam o merge do setor inteiro,
  // inclusive os prédios sãos ao lado (material revogado já era
  // contido no eligible). Mesh ilegível fica solto/sem prova só
  // nele; o são segue fundindo. Traverse que lança no meio vale
  // coleta parcial declarada do que já foi provado.
  const registrarStats = () => {
    try { scene.userData.instancing = stats; } catch { /* cena ilegível */ }
    return stats;
  };
  try {
    scene.traverse((object) => {
      const ehMesh = lerCampoProtegido(object, 'isMesh');
      if (ehMesh.ok && !ehMesh.valor) return;
      stats.meshesBefore++;
      if (!ehMesh.ok) return;
      const geometria = lerCampoProtegido(object, 'geometry');
      if (geometria.ok) {
        stats.trianglesBefore += trianglesOf(geometria.valor) *
          instanciasEfetivas(object);
      }
    });
  } catch { /* coleta parcial dos stats */ }
  stats.meshesAfter = stats.meshesBefore;
  stats.trianglesAfter = stats.trianglesBefore;
  if (role !== 'visual-cell') {
    stats.enabled = false;
    stats.skipped = role ? `role-${role}` : 'role-ausente';
    return registrarStats();
  }
  // Opções fora do contrato não podem desligar as réguas do passe:
  // minGroup NaN/0/1 fazia mesh solitário virar InstancedMesh x1
  // (nenhum call salvo, identidade trocada pelo substituto) e
  // bucketM NaN/Infinity/1e308 punha prédios a 5 km no mesmo balde,
  // derrotando o frustum culling que o balde espacial preserva.
  // Fora do domínio vale o padrão declarado; valor são (minGroup
  // inteiro >= MIN_GROUP, balde finito até 4x o maior balde interno)
  // segue exato.
  const minGroup = Number.isInteger(minGroupBruto) &&
    minGroupBruto >= MIN_GROUP ? minGroupBruto : MIN_GROUP;
  const bucketM = Number.isFinite(bucketMBruto) &&
    bucketMBruto > 0 && bucketMBruto <= 1024
    ? bucketMBruto : BUCKET_M;
  let rootInverse;
  try {
    // Só a raiz aqui: atualizar a subárvore inteira de uma vez
    // fazia matrixWorld/children hostil de um mesh abortar a pose
    // de todos os sãos. Cada candidato atualiza a própria cadeia
    // no agrupamento, contido nele.
    scene.updateWorldMatrix(true, false);
    rootInverse = new THREE.Matrix4().copy(scene.matrixWorld).invert();
  } catch {
    // Pose do setor não provada não funde nada: skipped declarado,
    // sem derrubar a carga do setor.
    stats.enabled = false;
    stats.skipped = 'pose-ilegivel';
    return registrarStats();
  }
  const geometryUse = new Map();
  // Geometria ilegível em algum mesh: não dá p/ provar que a
  // geometria fundida não é compartilhada com ele, então o passe
  // não descarta geometria nenhuma (dispose só libera GPU; reter
  // é o lado seguro declarado).
  let geometriaIlegivel = false;
  try {
    scene.traverse((object) => {
      // Mesh sem geometria não tem uuid p/ contar uso (ver
      // trianglesOf): fica solto pelo eligible(), sem derrubar aqui.
      const ehMesh = lerCampoProtegido(object, 'isMesh');
      if (!ehMesh.ok) { geometriaIlegivel = true; return; }
      if (!ehMesh.valor) return;
      const geometria = lerCampoProtegido(object, 'geometry');
      if (!geometria.ok) { geometriaIlegivel = true; return; }
      if (!geometria.valor) return;
      const uuid = lerCampoProtegido(geometria.valor, 'uuid');
      if (!uuid.ok) { geometriaIlegivel = true; return; }
      geometryUse.set(uuid.valor,
        (geometryUse.get(uuid.valor) || 0) + 1);
    });
  } catch { geometriaIlegivel = true; }

  const groups = new Map();
  const candidates = [];
  try {
    scene.traverse((object) => {
      const ehMesh = lerCampoProtegido(object, 'isMesh');
      if (ehMesh.ok && ehMesh.valor) candidates.push(object);
    });
  } catch { /* candidatos parciais já coletados */ }
  for (const mesh of candidates) {
   try {
    const atualizarMatriz = lerCampoProtegido(mesh, 'updateWorldMatrix');
    if (!atualizarMatriz.ok) continue;
    if (typeof atualizarMatriz.valor === 'function') {
      try { atualizarMatriz.valor.call(mesh, true, false); }
      catch { continue; }
    }
    const matrizMundo = lerCampoProtegido(mesh, 'matrixWorld');
    if (!matrizMundo.ok || !matrizMundo.valor) continue;
    const relative = new THREE.Matrix4()
      .multiplyMatrices(rootInverse, matrizMundo.valor);
    const ancestrais = cadeiaAncestrais(mesh);
    if (!ancestrais) continue;
    const caixaSetor = eligible(mesh, relative, scene, ancestrais);
    if (!caixaSetor) continue;
    // Centro do balde da caixa exata dos vértices desenhados, não do
    // bbox presetado (padding do accessor deslocava o centro e
    // prédio distante caía no balde do vizinho — ver eligible()).
    const center = caixaSetor.getCenter(new THREE.Vector3());
    const meshBucketM = OSM_NAME.test(nomeObjeto(mesh.material)) ? OSM_BUCKET_M
      : DETAIL_NAME.test(`${nomeObjeto(mesh)} ${nomeObjeto(mesh.material)}`) ? DETAIL_BUCKET_M : bucketM;
    const bucket = `${meshBucketM}:${Math.floor(center.x / meshBucketM)},${Math.floor(center.z / meshBucketM)}`;
    // C7: cast/receive fora da chave — shadowMap desligado no main e sem
    // decisão de sombra (D5/FPS); a marcação morta só fragmentava grupo.
    // frustumCulled entra: é semântica viva — peça com culling desligado
    // (bounds não cobrem o desenho) fundida em substituto com culling
    // ligado sumia quando o balde saía da tela.
    const cadeiaOrdem = cadeiaOrdemGrupos(mesh, scene, ancestrais);
    if (!cadeiaOrdem) continue;
    // Sem-reflexo declarado entra na chave: marcado e não-marcado no
    // mesmo balde geravam um substituto só, e a marca regravada nele
    // excluiria também quem devia refletir (ou a ausência dela
    // incluiria quem foi excluído).
    const semReflexo = semReflexoDeclarado(mesh, scene, ancestrais);
    // Fotografia dos campos que o grupo/substituto/remoção usam,
    // uma única vez: reler material/geometry/renderOrder/layers/
    // frustumCulled/userData crus rio abaixo lançava no getter
    // hostil/mutante e derrubava o passe depois do eligible são.
    // Ilegível vale sem prova só neste mesh (fica solto).
    const materialFoto = lerCampoProtegido(mesh, 'material');
    const geometriaFoto = lerCampoProtegido(mesh, 'geometry');
    const renderOrderFoto = lerCampoProtegido(mesh, 'renderOrder');
    const layersFoto = lerCampoProtegido(mesh, 'layers');
    const frustumFoto = lerCampoProtegido(mesh, 'frustumCulled');
    const userDataFoto = lerCampoProtegido(mesh, 'userData');
    if (!materialFoto.ok || !materialFoto.valor ||
        !geometriaFoto.ok || !geometriaFoto.valor ||
        !renderOrderFoto.ok || !layersFoto.ok || !frustumFoto.ok ||
        !userDataFoto.ok) continue;
    const materialUuid = lerCampoProtegido(materialFoto.valor, 'uuid');
    const geometriaUuid = lerCampoProtegido(geometriaFoto.valor, 'uuid');
    const mascaraFoto = lerCampoProtegido(layersFoto.valor, 'mask');
    const locationFoto = lerCampoProtegido(userDataFoto.valor,
      'boas_location_id');
    if (!materialUuid.ok || !geometriaUuid.ok || !mascaraFoto.ok ||
        !locationFoto.ok) continue;
    const key = [materialUuid.valor,
      attributeSignature(geometriaFoto.valor), bucket,
      renderOrderFoto.valor, mascaraFoto.valor,
      frustumFoto.valor ? 1 : 0,
      semReflexo ? 'sem-reflexo' : 'com-reflexo',
      cadeiaOrdem.length
        ? cadeiaOrdem.map((g) => `${g.renderOrder}:${g.layersMask}`).join('>')
        : 'raiz'].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ mesh, relative, cadeiaOrdem, semReflexo,
      material: materialFoto.valor, geometry: geometriaFoto.valor,
      geometryUuid: geometriaUuid.valor,
      renderOrder: renderOrderFoto.valor, layersMask: mascaraFoto.valor,
      frustumCulled: frustumFoto.valor,
      locationId: locationFoto.valor ?? null });
   } catch { /* mesh ilegível fica solto; vizinho são segue */ }
  }

  const removed = new Map();
  const additions = [];
  for (const items of groups.values()) {
    if (items.length < minGroup) continue;
   // Grupo que lança (geometria congelada na esfera, clone/merge
   // hostil) fica solto inteiro, sem derrubar os grupos sãos nem
   // deixar stats contando substituto que não nasceu.
   const contadoresAntes = [stats.mergedGroups, stats.instancedGroups,
     stats.instancedMeshes];
   try {
    const first = items[0];
    const material = first.material;
    // Sem teto: sourceNames é a identidade pareada com sourceBoxes/
    // sourceLocationIds (janela filtra fonte por nome); truncar em 50
    // fazia a fonte 51+ cair em nome inventado e perder a fachada.
    const sourceNames = items.map(({ mesh }) => nomeObjeto(mesh) || '(sem nome)');
    const caixasFonte = items.map(({ mesh, relative, geometry }) =>
      sourceBoxOf(mesh, relative, geometry));
    const userData = { boasRuntimeMerged: true, sourceCount: items.length,
      // Grupo inteiro marcado (a chave separou): o substituto herda a
      // exclusão do reflexo; grupo não-marcado não ganha a chave.
      ...(items[0].semReflexo ? { boasSemReflexo: true } : {}),
      sourceNames, materialName: nomeObjeto(material) || null,
      sourceLocationIds: items.map(({ locationId }) => locationId),
      // Caixas-fonte orientadas no espaco da cena do setor, compactas
      // (Float32Array, C5): janelas de fachada coletam por predio mesmo
      // depois do merge, na orientacao real da pegada (C2), sem reter um
      // objeto por mesh-fonte. Nome/identidade: sourceNames (completo) e
      // sourceLocationIds.
      sourceBoxes: encodeSourceBoxes(caixasFonte) };
    let replacement = null;
    const sameGeometry = items.every(({ geometryUuid }) =>
      geometryUuid === first.geometryUuid);
    // Geometria idêntica só instancia com base ortogonal em todos os
    // itens; um cisalhado no grupo manda o grupo inteiro p/ merge
    // (normal correta, mesmo 1 draw call, sourceBoxes intactas).
    const instanciavel = sameGeometry &&
      items.every(({ relative }) => baseOrtogonal(relative));
    if (instanciavel) {
      // Esfera presetada não é prova (mesmo defeito do bbox): o
      // computeBoundingSphere do InstancedMesh reusa a esfera da
      // geometria se ela já existir — esfera pequena/deslocada/NaN
      // presetada no dado fazia o substituto sumir na borda do
      // frustum ou derrotava o culling do grupo inteiro. Recalcula
      // dos vértices desenhados (eligible() já conferiu
      // finitude/caixa; vértice solto não incha a esfera); quem mais
      // compartilha a geometria ganha a esfera certa junto.
      first.geometry.boundingSphere =
        esferaVerticesReferenciados(first.geometry);
      replacement = new THREE.InstancedMesh(first.geometry, material, items.length);
      items.forEach(({ relative }, index) => replacement.setMatrixAt(index, relative));
      replacement.instanceMatrix.needsUpdate = true;
      replacement.computeBoundingSphere?.();
      replacement.name = `instanced runtime ${stats.sector} ${nomeObjeto(material) || 'material'} x${items.length}`;
      stats.instancedGroups++;
      stats.instancedMeshes += items.length;
    } else {
      const clones = items.map(({ geometry, relative }) =>
        cloneParaMerge(geometry, relative));
      const merged = mergeGeometries(clones, false);
      clones.forEach((geometry) => geometry.dispose());
      if (!merged) continue;
      // Esfera da união das caixas-fonte (vértices desenhados no
      // espaço do setor): o computeBoundingSphere da geometria
      // fundida inclui vértice solto concatenado e inchava o
      // culling do balde até ele.
      const uniao = new THREE.Box3();
      for (const caixa of caixasFonte) {
        uniao.expandByPoint(new THREE.Vector3(caixa.min.x, caixa.min.y, caixa.min.z));
        uniao.expandByPoint(new THREE.Vector3(caixa.max.x, caixa.max.y, caixa.max.z));
      }
      merged.boundingSphere = uniao.getBoundingSphere(new THREE.Sphere());
      replacement = new THREE.Mesh(merged, material);
      replacement.name = `merged runtime ${stats.sector} ${nomeObjeto(material) || 'material'} x${items.length}`;
      stats.mergedGroups++;
    }
    replacement.renderOrder = first.renderOrder;
    replacement.layers.mask = first.layersMask;
    replacement.frustumCulled = first.frustumCulled;
    replacement.userData = userData;
    // Grupos ancestrais com ordem própria: o substituto nasce sob
    // wrappers aninhados com a mesma cadeia renderOrder/layers,
    // senão a ordenação primária (groupOrder) caía p/ a da raiz do
    // setor nas câmeras em que só um grupo da cadeia passa no
    // teste de layers. Um único grupo com ordem e layers iguais
    // às da raiz não precisa de wrapper: a raiz já aplica a mesma
    // ordem exatamente para as mesmas câmeras.
    let node = replacement;
    const cadeiaOrdem = items[0].cadeiaOrdem;
    const cenaEhGrupo = lerCampoProtegido(scene, 'isGroup');
    const cenaOrdem = lerCampoProtegido(scene, 'renderOrder');
    const cenaLayers = lerCampoProtegido(scene, 'layers');
    const cenaMascara = cenaLayers.ok
      ? lerCampoProtegido(cenaLayers.valor, 'mask')
      : { ok: false, valor: undefined };
    const redundante = cadeiaOrdem.length === 1 && cenaEhGrupo.ok &&
      cenaEhGrupo.valor && cenaOrdem.ok && cenaMascara.ok &&
      cadeiaOrdem[0].renderOrder === cenaOrdem.valor &&
      cadeiaOrdem[0].layersMask === cenaMascara.valor;
    if (!redundante) {
      for (let i = cadeiaOrdem.length - 1; i >= 0; i--) {
        const wrapper = new THREE.Group();
        wrapper.name = `runtime ordem-grupo ${cadeiaOrdem[i].renderOrder}`;
        wrapper.renderOrder = cadeiaOrdem[i].renderOrder;
        wrapper.layers.mask = cadeiaOrdem[i].layersMask;
        wrapper.add(node);
        node = wrapper;
      }
    }
    additions.push(node);
    for (const item of items) removed.set(item.mesh, item);
   } catch {
     [stats.mergedGroups, stats.instancedGroups, stats.instancedMeshes] =
       contadoresAntes;
   }
  }

  if (!additions.length) {
    stats.skipped = 'sem-grupo';
    return registrarStats();
  }
  // C5: contagens pré-computadas (O(R)) — antes additions.some +
  // [...removed].filter por mesh removido era O(R²) com alocação no
  // frame de entrada do setor.
  const additionGeometries = new Set();
  for (const node of additions) {
    node.traverse((object) => {
      if (object.isMesh) additionGeometries.add(object.geometry);
    });
  }
  const removedGeometryUse = new Map();
  for (const item of removed.values()) {
    removedGeometryUse.set(item.geometryUuid,
      (removedGeometryUse.get(item.geometryUuid) || 0) + 1);
  }
  const disposedGeometries = new Set();
  for (const [mesh, item] of removed) {
    try { mesh.removeFromParent(); } catch { /* já fora/sem pai legível */ }
    // Só descarta geometria original fundida e sem outro usuário na cena;
    // geometria de InstancedMesh continua viva na instância. Com
    // geometria ilegível em algum mesh do setor não há prova de
    // uso exclusivo: não descarta nenhuma.
    if (!geometriaIlegivel &&
        !additionGeometries.has(item.geometry) &&
        !disposedGeometries.has(item.geometry) &&
        geometryUse.get(item.geometryUuid) <=
          removedGeometryUse.get(item.geometryUuid)) {
      disposedGeometries.add(item.geometry);
      try { item.geometry.dispose(); } catch { /* descarte contido */ }
    }
  }
  for (const object of additions) scene.add(object);
  stats.removedMeshes = removed.size;
  stats.meshesAfter = stats.meshesBefore - removed.size + additions.length;
  return registrarStats();
}

export function aggregateInstancingStats(statsList) {
  const total = { sectors: 0, meshesBefore: 0, meshesAfter: 0, removedMeshes: 0,
    mergedGroups: 0, instancedGroups: 0, instancedMeshes: 0, callsSavedEstimate: 0 };
  // O snapshot publica este agregado: enabled coagido ('false'/1)
  // contava setor desligado como otimizado e contagem crua virava
  // texto concatenado ('010'), Infinity ou negativo no total.
  // Só enabled booleano de verdade entra e só contagem inteira
  // segura >= 0 soma; o resto vale o ausente declarado (0), e
  // stats ilegível (getter que lança) é pulado sem derrubar o
  // snapshot. Lista que não é array vale vazia.
  // Lista revogada/length hostil lançava na checagem/iterador e
  // índice hostil idem: ilegível vale vazia/ausente, stats são ao
  // lado segue somando.
  const totalStats = listaLegivel(statsList) === true
    ? (comprimentoLista(statsList) ?? 0) : 0;
  for (let indiceStats = 0; indiceStats < totalStats; indiceStats++) {
    let stats;
    try { stats = statsList[indiceStats]; } catch { continue; }
    let enabled;
    try { enabled = stats?.enabled; } catch { continue; }
    if (enabled !== true) continue;
    total.sectors++;
    for (const key of ['meshesBefore', 'meshesAfter', 'removedMeshes',
      'mergedGroups', 'instancedGroups', 'instancedMeshes']) {
      let valor;
      try { valor = stats[key]; } catch { continue; }
      if (Number.isSafeInteger(valor) && valor >= 0 &&
          total[key] <= Number.MAX_SAFE_INTEGER - valor) total[key] += valor;
    }
  }
  total.callsSavedEstimate = total.meshesBefore - total.meshesAfter;
  return total;
}
