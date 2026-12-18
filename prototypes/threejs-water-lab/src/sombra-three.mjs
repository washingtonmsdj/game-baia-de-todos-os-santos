// Bay of All Saints — sombra real do sol, 1 cascata seguindo o
// jogador (adaptador Three.js, item 6 do relatório
// lanes/agua-ceu-ceu.md §2.9). Núcleo puro em sombra-core.mjs
// (caixa/snap/orçamento); aqui só aplica na DirectionalLight do
// céu (mesmo vetor do SSOT ceu-core) e MEDE os casters reais.
//
// MEDIR ANTES DE LIGAR: nasce DESLIGADA (habilitada=false não toca
// renderer.shadowMap nem luz.castShadow). medirCasters() estima
// draw calls/triângulos do passe de profundidade com o mesmo teste
// de caixa do frustum ortográfico, sem renderizar nada — porque
// setor nasce sem cast/receiveShadow (C11, marcarSombras) e o custo
// real só aparece medindo a cidade carregada. Ligar por
// padrão é decisão da integração com a medição dentro do teto
// (avaliarOrcamentoSombra), no hardware-alvo; aqui fica o
// instrumento + a cascata pronta atrás de definirHabilitada(true).
//
// Cache: com a sombra ligada, shadowMap.autoUpdate=false e
// needsUpdate só quando decidirAtualizacaoSombra manda (caixa
// cruzou texel, sol moveu, setor carregou, caster móvel declarado).
// Cidade estática + jogador parado = passe de profundidade zerado
// na maioria dos frames; tráfego/jogador na caixa declaram
// castersMoveis e pagam o redesenho — declarado, não escondido.
//
// Ordem de integração: chamar seguirJogador DEPOIS do céu aplicar o
// estado (ceu-three posiciona a luz a partir do target; aqui target
// vira o centro ancorado e a luz recua ao longo do mesmo vetor —
// direção/intensidade da luz não mudam, só a caixa acompanha).
import * as THREE from 'three';
import {
  TETO_SOMBRA_PADRAO, ancorarCaixa, avaliarOrcamentoSombra, baseLuz,
  chaveConfigSombra, configSombra, decidirAtualizacaoSombra,
  esferaNaCaixaSombra,
} from './sombra-core.mjs';
import { campoOpcoesCeu } from './ceu-core.mjs';
import { paramsUrlReais, lerParamUrl } from './clima.js';

// C11: flag declarada da sombra real. Padrão DESLIGADO até medição
// de casters no hardware-alvo dentro do teto; ?sombra=1 liga p/
// medir/aceite no PC. Valor inválido é recusado declarado, nunca
// cai num modo qualquer. Aceita URLSearchParams ou string crua.
export function resolverFlagSombra(busca) {
  // Só string de query ou URLSearchParams de verdade ligam a sombra:
  // objeto com toString inventava ?sombra=1 que a URL não declarou
  // (opt-in de medição não nasce de save/config) — e objeto sem
  // protótipo lançava no String(...) em vez de desligado declarado.
  const params = paramsUrlReais(busca)
    ?? new URLSearchParams(typeof busca === 'string' ? busca : '');
  const valor = lerParamUrl(params, 'sombra');
  if (valor === null || valor === '0' || valor === 'off') {
    return { optIn: false, erro: null };
  }
  if (valor === '1') return { optIn: true, erro: null };
  // Valor com o teto de 160 do snapshot saneado (mesma régua do
  // recusado do spike/pedido de clima): ?sombra=<megabytes> ecoava
  // cru no erro do snapshot e inchava o diagnóstico serializado.
  return { optIn: false, erro: `sombra-invalida:${valor.slice(0, 160)}` };
}

// Fronteira da cena no adaptador: campo que lança (getter hostil,
// proxy revogado) vale ilegível declarado — distinto de ausente —
// e escrita que lança (mesh/material congelado) vale sem aquela
// marca, sem derrubar a marcação/medição inteira nem o vizinho são
// ao lado. Mesma régua dos adaptadores irmãos (espuma/caústica).
const ILEGIVEL_SOMBRA = Symbol('ilegivel-sombra');
function lerSombra(objeto, chave) {
  try { return objeto?.[chave]; } catch { return ILEGIVEL_SOMBRA; }
}
function escreverSombra(objeto, chave, valor) {
  try { objeto[chave] = valor; return true; } catch { return false; }
}
function listaSombra(valor) {
  try { return Array.isArray(valor) ? valor : null; } catch { return null; }
}
// Teto de fotografia da lista (mesma régua do céu/reflexo):
// children/groups/material esparso com length de dezenas de
// milhões travava marcar/medir/recompilar por segundos
// fotografando buraco (sonda: 50 milhões em ~9 s). Acima do teto
// a lista inteira vale ilegível declarada — nunca truncar em
// silêncio fingindo cobertura (a medição reprova inválida, a
// marcação pula a subárvore). Setor real tem ordens de magnitude
// menos filhos/grupos/materiais que isto, em qualquer tier —
// GTX 750 é piso, não teto.
const ITENS_SOMBRA_MAX = 1_000_000;
function itensSombra(valor) {
  const lista = listaSombra(valor);
  if (!lista) return null;
  const tamanho = lerSombra(lista, 'length');
  if (!Number.isInteger(tamanho) || tamanho < 0
    || tamanho > ITENS_SOMBRA_MAX) return null;
  const itens = [];
  for (let i = 0; i < tamanho; i++) itens.push(lerSombra(lista, i));
  return itens;
}
const filhosSombra = (objeto) => itensSombra(lerSombra(objeto, 'children'));

// Instâncias que o passe realmente emite (mesma régua do
// renderBufferDirect): InstancedMesh manda no primcount pelo
// `count` dele; geometria instanciada, pelo instanceCount limitado
// aos atributos instanciados. count/instanceCount < 1 ou inválido
// não desenha instância nenhuma — mas marcarSombras marcava o mesh
// vazio como caster/receiver e medirCasters contava 1 draw call
// (triângulos negativos/NaN com count -5/NaN, fração com 0,5) e,
// no caminho inverso, geometria com instanceCount=50 contava 1
// instância só, subestimando os triângulos do gate por 50×.
// O primcount do GL é GLsizei (conversão p/ int32, mesma régua da
// fachada/espuma): count 2^31 vira negativo e 2^32 vira 0 — nada
// desenha, mas a medição contava bilhões de triângulos e o gate
// reprovava a sombra por custo fantasma; 2^32+1 desenha só a
// primeira instância. A conversão preserva o caminho são:
// 1,5/'2'/true desenham 1/2/1 e seguem contando; acesso/conversão
// que lança (getter/BigInt) também não é prova de desenho.
function instanciasDesenhadas(objeto) {
  if (lerSombra(objeto, 'isInstancedMesh')) {
    try {
      const efetivo = lerSombra(objeto, 'count') | 0;
      return efetivo > 0 ? efetivo : 0;
    } catch { return 0; }
  }
  const geometria = lerSombra(objeto, 'geometry');
  if (geometria === ILEGIVEL_SOMBRA) return 0;
  if (!lerSombra(geometria, 'isInstancedBufferGeometry')) return 1;
  let teto = lerSombra(geometria, '_maxInstanceCount');
  if (teto === ILEGIVEL_SOMBRA) return 0;
  if (teto === undefined) {
    // Antes do primeiro render o renderer ainda não gravou o teto:
    // deriva dos atributos instanciados (count × meshPerAttribute).
    const atributos = lerSombra(geometria, 'attributes');
    let valores = [];
    try { valores = Object.values(atributos ?? {}); } catch { return 0; }
    for (const atributo of valores) {
      const dados = lerSombra(atributo, 'data');
      const instanciado = lerSombra(atributo, 'isInstancedBufferAttribute')
        ? atributo
        : (lerSombra(dados, 'isInstancedInterleavedBuffer') ? dados : null);
      if (!instanciado) continue;
      const contagemAtributo = lerSombra(instanciado, 'count');
      const porMalha = lerSombra(instanciado, 'meshPerAttribute');
      if (contagemAtributo === ILEGIVEL_SOMBRA
        || porMalha === ILEGIVEL_SOMBRA) return 0;
      const limite = contagemAtributo * (porMalha ?? 1);
      teto = teto === undefined ? limite : Math.min(teto, limite);
    }
  }
  const instanceCount = lerSombra(geometria, 'instanceCount');
  if (instanceCount === ILEGIVEL_SOMBRA) return 0;
  const bruto = Math.min(instanceCount, teto ?? Infinity);
  // Infinity sem teto de atributo é o padrão da geometria: sem
  // prova de quantas instâncias são, a medição reprova inválida
  // (fail-closed) em vez de inventar 1.
  if (bruto === Infinity) return Infinity;
  // Idem InstancedMesh: o instanceCount limitado é o primcount
  // cru do renderInstances — 2^31/2^32 não desenham e 2^32+1
  // desenha 1, mas o floor contava bilhões de triângulos no gate.
  try {
    const efetivo = bruto | 0;
    return efetivo > 0 ? efetivo : 0;
  } catch { return 0; }
}

// C11: setores da cidade nascem SEM cast/receiveShadow (streamingCity
// não marca, p/ não fragmentar merge nem entrar no passe sem decisão).
// Com ?sombra=1 o integrador marca cena/setor aqui: mesh opaco projeta
// e recebe; transparente só recebe (depth material ignora opacidade e
// projetaria sombra sólida). ShaderMaterial/Raw e material só-BackSide
// ficam FORA e declarados em `ignorados`: o main marca a cena inteira
// e o domo Preetham (ShaderMaterial BackSide, escala 1000) virava
// caster — o passe de profundidade desenharia a caixa do céu com o
// depth material padrão. Idem água/reflexo (shader próprio, sem
// customDepthMaterial). castShadow é do mesh inteiro, não do grupo:
// num multi-material, um grupo desenhado inelegível ao lado de um
// opaco também entraria no passe e projetaria sólido, então bloqueia
// a projeção do mesh (receber segue valendo p/ o grupo elegível).
// Material inelegível que nenhum grupo usa não bloqueia nada — e
// grupo com count 0/fora do drawRange também não: ele não emite
// fragmento nenhum no passe de profundidade, mas bloqueava o mesh
// misto como se projetasse sólido (idem transparente vazio virando
// o mesh inteiro só-recebe). Mesma conta de índices da medição.
// Material visible falsy declarado (0/null/''/undefined) idem: o
// WebGLShadowMap testa material.visible por truthiness, mas o
// filtro só barrava === false — mesh só com material assim era
// marcado caster/receiver contado sem desenhar, e grupo shader/
// transparente invisível bloqueava o opaco ao lado.
// Objeto invisível idem, um nível acima: o passe retorna cedo em
// visible === false (bloqueando a subárvore inteira) e mesh sem
// bit efetivo de layers não passa no teste de câmera nenhuma,
// mas marcarSombras marcava/contava os dois como caster/receiver
// — divergindo da medição, que já os excluía. Mesma régua dela:
// ancestral invisível dentro da raiz barra; layers é por nó.
// O teste do Three é bitwise (mask & cameraMask, conversão p/
// int32): máscara declarada 0,5/'0'/NaN/null/2**32 não desenha,
// mas a conferência `mask === 0` marcava/contava o mesh nos dois
// lados (mesma régua já fechada na coleta de janelas). Acesso que
// lança idem: sem prova de layer, sem desenho.
// Retorna contagens p/ snapshot/medição.
function semLayerDesenhada(objeto) {
  try { return (objeto.layers?.mask | 0) === 0; } catch { return true; }
}
export function marcarSombras(raiz) {
  const contagem = { casters: 0, receivers: 0, transparentes: 0, ignorados: 0 };
  // Nó revisitado (ciclo/filho compartilhado em children forjado)
  // derrubava a marcação com RangeError ou contava o mesmo mesh
  // 2×: mesma régua de vistos do percorrerCeu — árvore válida
  // (pai único) não muda, revisita vale já marcada/contada.
  const vistos = new Set();
  // Pilha explícita, não recursão (mesma régua do percorrerCeu):
  // cadeia de filhos profunda (hierarquia corrompida/hostil,
  // sonda: 50 mil nós) estourava a pilha com RangeError escapando
  // da marcação inteira — o ciclo já era barrado pelos vistos, a
  // profundidade não. Pré-ordem preservada empilhando ao contrário.
  const pilha = [[raiz, true]];
  while (pilha.length > 0) {
    const [objeto, ancestralVisivel] = pilha.pop();
    if (!objeto || (typeof objeto !== 'object' && typeof objeto !== 'function')) continue;
    if (vistos.has(objeto)) continue;
    vistos.add(objeto);
    const visible = lerSombra(objeto, 'visible');
    // visible ilegível é sem prova de desenho, como visible=false.
    const visivel = ancestralVisivel && visible !== false
      && visible !== ILEGIVEL_SOMBRA;
    const isMesh = lerSombra(objeto, 'isMesh');
    if (isMesh && (!visivel || semLayerDesenhada(objeto))) {
      escreverSombra(objeto, 'castShadow', false);
      escreverSombra(objeto, 'receiveShadow', false);
      contagem.ignorados++;
    } else if (isMesh) {
      const material = lerSombra(objeto, 'material');
      const geometria = lerSombra(objeto, 'geometry');
      const materiais = listaSombra(material);
      const desenhados = (instanciasDesenhadas(objeto) === 0
        || material === ILEGIVEL_SOMBRA || geometria === ILEGIVEL_SOMBRA ? []
        : materiais
          ? (itensSombra(lerSombra(geometria, 'groups')) ?? [])
            .filter((grupo) => grupo
              && contagemDesenhada(geometria, grupo) > 0)
            .map((grupo) => lerSombra(materiais,
              lerSombra(grupo, 'materialIndex')))
          : (contagemDesenhada(geometria) > 0 ? [material] : []))
        .filter((m) => {
          if (!m || m === ILEGIVEL_SOMBRA) return false;
          const visivelMaterial = lerSombra(m, 'visible');
          // undefined também é falsy p/ o WebGLShadowMap (material
          // real sempre declara visible; deletado/ausente não
          // desenha) — era o elo restante: marcar contava caster/
          // receiver que medirCasters já excluía pelo mesmo teste.
          return Boolean(visivelMaterial)
            && visivelMaterial !== ILEGIVEL_SOMBRA;
        });
      const elegivel = (m) => {
        const shader = lerSombra(m, 'isShaderMaterial');
        const raw = lerSombra(m, 'isRawShaderMaterial');
        const side = lerSombra(m, 'side');
        return shader !== ILEGIVEL_SOMBRA && raw !== ILEGIVEL_SOMBRA
          && side !== ILEGIVEL_SOMBRA
          && !shader && !raw && side !== THREE.BackSide;
      };
      const elegiveis = desenhados.filter(elegivel);
      if (!elegiveis.length) {
        escreverSombra(objeto, 'castShadow', false);
        escreverSombra(objeto, 'receiveShadow', false);
        contagem.ignorados++;
      } else {
        const transparente = elegiveis.some(
          (m) => lerSombra(m, 'transparent') === true);
        // transparent ilegível é sem prova de opaco: bloqueia a
        // projeção como o grupo inelegível, sem fingir transparente.
        const bloqueado = desenhados.some((m) => !elegivel(m)
          || lerSombra(m, 'transparent') === ILEGIVEL_SOMBRA);
        const recebeu = escreverSombra(objeto, 'receiveShadow', true);
        if (recebeu) contagem.receivers++;
        if (transparente) contagem.transparentes++;
        if (bloqueado) contagem.ignorados++;
        let projetou = false;
        if (transparente || bloqueado) {
          projetou = escreverSombra(objeto, 'castShadow', false);
        } else {
          projetou = escreverSombra(objeto, 'castShadow', true);
          if (projetou) contagem.casters++;
        }
        // Escrita que lança (congelado/setter hostil) não finge
        // marca: conta ignorado uma vez, vizinho são segue.
        if ((!recebeu || !projetou) && !bloqueado) contagem.ignorados++;
      }
    }
    const filhos = filhosSombra(objeto) ?? [];
    for (let i = filhos.length - 1; i >= 0; i--) {
      pilha.push([filhos[i], visivel]);
    }
  }
  return contagem;
}

const finitoOu0 = (v) => (Number.isFinite(v) ? v : 0);
// Posição/direção fotografadas índice a índice, uma leitura por
// coordenada: getter hostil derrubava o frame do seguirJogador e
// mutante validava uma coordenada e ancorava noutra. Ilegível vale
// 0 naquela coordenada, sãs ao lado preservadas (régua do núcleo).
const paraArray = (p) => listaSombra(p)
  ? [finitoOu0(lerSombra(p, 0)), finitoOu0(lerSombra(p, 1)),
    finitoOu0(lerSombra(p, 2))]
  : [finitoOu0(lerSombra(p, 'x')), finitoOu0(lerSombra(p, 'y')),
    finitoOu0(lerSombra(p, 'z'))];

// Direção do sol unitária ou fallback vertical declarado: vetor
// [0,2,0] punha a luz a 440 m (2× distanciaLuz) e NaN envenenava
// posição/target p/ sempre; ancorarCaixa já normalizava, a luz não.
// Normalização é a do núcleo (SSOT): hypot cru aqui transbordava
// com [1.5e308,1.5e308,0] (magnitude Infinity), a direção virava
// [0,0,0], a luz caía no centro da caixa e o quadro válido
// seguinte nem redesenhava (zero normaliza p/ vertical no núcleo).
function direcaoUnitaria(direcaoSol) {
  return baseLuz(paraArray(direcaoSol)).sol;
}

// Índices/vértices que o passe de profundidade realmente emite:
// interseção do grupo (ou da geometria inteira) com o drawRange,
// mesma conta do renderBufferDirect. Ignorar o drawRange contava
// a geometria inteira de mesh parcialmente desenhado (streaming/
// LOD) e inflava draw calls/triângulos do gate. Interseção vazia
// com fim == início ainda emite a chamada (drawCount 0 não retorna
// no renderer); fim < início não emite. drawRange malformado
// (NaN) propaga NaN p/ o orçamento reprovar medicao-invalida.
function contagemDesenhada(geometria, grupo = null) {
  if (!geometria || geometria === ILEGIVEL_SOMBRA) return -1;
  const indice = lerSombra(geometria, 'index');
  const atributos = lerSombra(geometria, 'attributes');
  const posicao = lerSombra(atributos, 'position');
  const total = indice && indice !== ILEGIVEL_SOMBRA
    ? lerSombra(indice, 'count')
    : (posicao === ILEGIVEL_SOMBRA ? Number.NaN
      : (lerSombra(posicao, 'count') ?? 0));
  const faixaBruta = lerSombra(geometria, 'drawRange');
  const faixa = faixaBruta === ILEGIVEL_SOMBRA
    ? { start: Number.NaN, count: Number.NaN }
    : (faixaBruta ?? { start: 0, count: Infinity });
  const faixaInicio = lerSombra(faixa, 'start');
  const faixaCount = lerSombra(faixa, 'count');
  const grupoInicio = grupo ? lerSombra(grupo, 'start') : 0;
  const grupoCount = grupo ? lerSombra(grupo, 'count') : Infinity;
  // Campo ilegível propaga NaN (medição inválida), como drawRange
  // malformado já fazia — nunca conta geometria fingida. Só número
  // de verdade entra na conta: Symbol/BigInt/valueOf hostil em
  // count/start lançavam o erro cru na aritmética e derrubavam
  // marcarSombras/medirCasters inteiros (sonda), e texto/true
  // coagiam p/ contagem que ninguém mediu. Infinity segue número
  // (drawRange aberto padrão); NaN propaga como o ilegível.
  const numero = (v) => (typeof v === 'number' ? v : Number.NaN);
  const inicio = Math.max(numero(faixaInicio), numero(grupoInicio), 0);
  const fim = Math.min(
    numero(faixaInicio) + numero(faixaCount),
    grupo ? numero(grupoInicio) + numero(grupoCount) : Infinity,
    numero(total),
  );
  return fim - inicio;
}

// Esfera de mundo do objeto (boundingSphere da geometria, ou a do
// InstancedMesh que já cobre as instâncias no espaço local).
const _centro = new THREE.Vector3();
const _escala = new THREE.Vector3();
function esferaMundo(objeto) {
  // Esfera/matriz ilegível ou que lança vale sem esfera declarada
  // (medição trata como sem prova de caixa), sem derrubar a conta.
  try {
    let esfera = lerSombra(objeto, 'boundingSphere') ?? null;
    if (esfera === ILEGIVEL_SOMBRA) return null;
    const geometria = lerSombra(objeto, 'geometry');
    if (!esfera && geometria && geometria !== ILEGIVEL_SOMBRA) {
      if (!lerSombra(geometria, 'boundingSphere')) {
        const computar = lerSombra(geometria, 'computeBoundingSphere');
        if (typeof computar !== 'function') return null;
        computar.call(geometria);
      }
      esfera = lerSombra(geometria, 'boundingSphere');
    }
    if (!esfera || esfera === ILEGIVEL_SOMBRA) return null;
    const atualizar = lerSombra(objeto, 'updateWorldMatrix');
    if (typeof atualizar !== 'function') return null;
    atualizar.call(objeto, true, false);
    const matriz = lerSombra(objeto, 'matrixWorld');
    const centroEsfera = lerSombra(esfera, 'center');
    const raioEsfera = lerSombra(esfera, 'radius');
    if (!matriz || matriz === ILEGIVEL_SOMBRA
      || !centroEsfera || centroEsfera === ILEGIVEL_SOMBRA
      || raioEsfera === ILEGIVEL_SOMBRA) return null;
    _centro.copy(centroEsfera).applyMatrix4(matriz);
    _escala.setFromMatrixScale(matriz);
    const raio = raioEsfera * Math.max(_escala.x, _escala.y, _escala.z);
    return { centro: [_centro.x, _centro.y, _centro.z], raio };
  } catch { return null; }
}

export function criarSombraSol(opcoes = {}) {
  // Opções não-objeto (null de save/URL/config) lançavam TypeError
  // opaco na desestruturação; fora do contrato vale o padrão
  // inteiro declarado (mesma régua de planoCsm2/configSombra).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  // Getter hostil nas opções derrubava a criação: régua única do
  // núcleo, campo ilegível vale o padrão dele (scene/luzSol
  // ilegíveis caem nos erros nomeados abaixo, como ausentes).
  const campo = (chave, padrao) => campoOpcoesCeu(opcoes, chave, padrao);
  const scene = campo('scene', null);
  const renderer = campo('renderer', null);
  const luzSol = campo('luzSol', null);
  const opcoesConfig = campo('config', {});
  const teto = campo('teto', TETO_SOMBRA_PADRAO);
  const habilitada = campo('habilitada', false);
  // Internos da cena/luz também são fronteira: getter hostil em
  // scene.add/luzSol.shadow/mapSize/camera/target (ou mapSize/
  // camera congelados) derrubava a criação com o erro cru, fora
  // dos erros nomeados que a integração declara no snapshot.
  // Ilegível/sem prova de configuração reprova nomeado aqui —
  // sombra candidata não nasce meio-configurada fingindo caixa.
  const objetoSombra = (valor) => valor
    && valor !== ILEGIVEL_SOMBRA
    && (typeof valor === 'object' || typeof valor === 'function')
    ? valor : null;
  const cena = objetoSombra(scene);
  const adicionarCena = cena ? lerSombra(cena, 'add') : null;
  if (!cena || typeof adicionarCena !== 'function') {
    throw new Error('criarSombraSol: scene obrigatoria');
  }
  const luz = objetoSombra(luzSol);
  if (!luz || !lerSombra(luz, 'isDirectionalLight')
    || lerSombra(luz, 'isDirectionalLight') === ILEGIVEL_SOMBRA) {
    throw new Error('criarSombraSol: luzSol deve ser a DirectionalLight do ceu');
  }
  const sombra = objetoSombra(lerSombra(luz, 'shadow'));
  const mapSizeInicial = sombra ? objetoSombra(lerSombra(sombra, 'mapSize')) : null;
  const cameraInicial = sombra ? objetoSombra(lerSombra(sombra, 'camera')) : null;
  const targetInicial = objetoSombra(lerSombra(luz, 'target'));
  const numeroSombra = (objeto, chave) => {
    const valor = objeto ? lerSombra(objeto, chave) : ILEGIVEL_SOMBRA;
    return Number.isFinite(valor) ? valor : null;
  };
  const castShadowAnterior = lerSombra(luz, 'castShadow');
  const targetParent = targetInicial
    ? lerSombra(targetInicial, 'parent') : ILEGIVEL_SOMBRA;
  const anterior = {
    castShadow: castShadowAnterior,
    mapSize: { x: numeroSombra(mapSizeInicial, 'x'),
      y: numeroSombra(mapSizeInicial, 'y') },
    camera: { left: numeroSombra(cameraInicial, 'left'),
      right: numeroSombra(cameraInicial, 'right'),
      top: numeroSombra(cameraInicial, 'top'),
      bottom: numeroSombra(cameraInicial, 'bottom'),
      near: numeroSombra(cameraInicial, 'near'),
      far: numeroSombra(cameraInicial, 'far') },
    bias: numeroSombra(sombra, 'bias'),
    normalBias: numeroSombra(sombra, 'normalBias'),
    radius: numeroSombra(sombra, 'radius'),
    targetNaCena: Boolean(targetParent),
    // Getter hostil em renderer.shadowMap derrubava a criação com
    // o erro cru; ilegível vale sem tipo anterior a restaurar.
    shadowMapType: (() => {
      const shadowMap = renderer ? lerSombra(renderer, 'shadowMap') : null;
      const tipo = shadowMap && shadowMap !== ILEGIVEL_SOMBRA
        ? lerSombra(shadowMap, 'type') : ILEGIVEL_SOMBRA;
      return tipo === ILEGIVEL_SOMBRA ? null : (tipo ?? null);
    })(),
  };
  const internosValidos = sombra && mapSizeInicial && cameraInicial
    && targetInicial && castShadowAnterior !== ILEGIVEL_SOMBRA
    && targetParent !== ILEGIVEL_SOMBRA
    && anterior.mapSize.x > 0 && anterior.mapSize.y > 0
    && Object.values(anterior.camera).every((v) => v !== null)
    && anterior.bias !== null && anterior.normalBias !== null
    && anterior.radius !== null;
  if (!internosValidos) {
    throw new Error('criarSombraSol: luzSol.shadow ilegivel');
  }
  // Mutável só via aplicarMapaSombra (tier): texel/snap/chave têm
  // de acompanhar o mapa real, senão a caixa ancora na grade do
  // mapa antigo e o snapshot declara texel que não é o do mapa.
  let config = configSombra(opcoesConfig);
  let descartada = false;

  // Configura a câmera de sombra desde já (inofensivo desligada):
  // a medição usa exatamente a caixa que ligaria. Escrita conferida
  // por releitura: mapSize/camera congelados lançavam no meio e
  // deixavam a luz meio-configurada; sem prova, restaura o
  // anterior no que aceitar escrita e reprova nomeado.
  const gravarConferido = (objeto, chave, valor) =>
    escreverSombra(objeto, chave, valor)
    && lerSombra(objeto, chave) === valor;
  const restaurarAnterior = () => {
    escreverSombra(mapSizeInicial, 'x', anterior.mapSize.x);
    escreverSombra(mapSizeInicial, 'y', anterior.mapSize.y);
    for (const [chave, valor] of Object.entries(anterior.camera)) {
      escreverSombra(cameraInicial, chave, valor);
    }
    escreverSombra(sombra, 'bias', anterior.bias);
    escreverSombra(sombra, 'normalBias', anterior.normalBias);
    escreverSombra(sombra, 'radius', anterior.radius);
  };
  const configurou = gravarConferido(mapSizeInicial, 'x', config.mapa)
    && gravarConferido(mapSizeInicial, 'y', config.mapa)
    && gravarConferido(cameraInicial, 'left', -config.meiaCaixa)
    && gravarConferido(cameraInicial, 'right', config.meiaCaixa)
    && gravarConferido(cameraInicial, 'top', config.meiaCaixa)
    && gravarConferido(cameraInicial, 'bottom', -config.meiaCaixa)
    && gravarConferido(cameraInicial, 'near', config.perto)
    && gravarConferido(cameraInicial, 'far', config.longe)
    && gravarConferido(sombra, 'bias', config.bias)
    && gravarConferido(sombra, 'normalBias', config.normalBias)
    && gravarConferido(sombra, 'radius', 1); // PCF: raio em texels
  const atualizarProjecao = lerSombra(cameraInicial, 'updateProjectionMatrix');
  let projetou = false;
  if (configurou && typeof atualizarProjecao === 'function') {
    try { atualizarProjecao.call(cameraInicial); projetou = true; }
    catch { projetou = false; }
  }
  if (!configurou || !projetou) {
    restaurarAnterior();
    throw new Error('criarSombraSol: luzSol.shadow nao configuravel');
  }
  // Target precisa estar na cena p/ matrixWorld acompanhar.
  if (!targetParent) {
    try { adicionarCena.call(cena, targetInicial); } catch {
      restaurarAnterior();
      throw new Error('criarSombraSol: scene nao aceita o target da luz');
    }
  }

  let ativa = false;
  let estadoAnterior = null; // {centro, direcaoSol, chaveConfig}
  let centroAtual = null;
  let direcaoAtual = null;
  let redesenhos = 0;
  let framesReaproveitados = 0;
  let ultimaDecisao = null;
  let ultimaMedicao = null;
  // Saída pública é fotografia, nunca o objeto vivo: o retorno de
  // seguirJogador/medirCasters e o snapshot vazavam ultimaDecisao/
  // ultimaMedicao por referência (motivos/orcamento/maiores
  // inclusos) — mutar o retorno adulterava o veredito guardado
  // ('ligar' virava o que o chamador escrevesse) e o snapshot
  // seguinte mentia a medição do gate "medir antes de ligar".
  // Mesma régua do estado/tier do céu: cópia rasa + vetores/listas.
  const fotoDecisao = (decisao) => (decisao
    ? { redesenhar: decisao.redesenhar, motivos: [...decisao.motivos] }
    : decisao);
  const fotoOrcamento = (orcamento) => (orcamento
    ? { ...orcamento, excedeu: [...orcamento.excedeu],
      teto: { ...orcamento.teto } }
    : orcamento);
  const fotoMedicao = (medicao) => (medicao
    ? { ...medicao,
      centroCaixa: [...medicao.centroCaixa],
      direcaoSol: [...medicao.direcaoSol],
      maiores: medicao.maiores.map((item) => ({ ...item })),
      orcamento: fotoOrcamento(medicao.orcamento) }
    : medicao);
  const shadowMapInicial = renderer ? lerSombra(renderer, 'shadowMap') : null;
  const shadowMapAnterior = shadowMapInicial
    && shadowMapInicial !== ILEGIVEL_SOMBRA
    ? {
      enabled: lerSombra(shadowMapInicial, 'enabled'),
      autoUpdate: lerSombra(shadowMapInicial, 'autoUpdate'),
    }
    : null;

  // Ligar/desligar shadowMap em runtime exige recompilar materiais
  // (define USE_SHADOWMAP): custo único na troca, declarado aqui —
  // integração liga no boot/debug, não por frame.
  function recompilarMateriais() {
    const vistos = new Set();
    const nosVistos = new Set(); // ciclo em children: idem marcarSombras
    // Pilha explícita idem: cadeia profunda estourava a recursão
    // no meio da troca de shadowMap, com materiais meio-recompilados.
    const pilha = [scene];
    while (pilha.length > 0) {
      const objeto = pilha.pop();
      if (!objeto || (typeof objeto !== 'object'
        && typeof objeto !== 'function')) continue;
      if (nosVistos.has(objeto)) continue;
      nosVistos.add(objeto);
      const material = lerSombra(objeto, 'material');
      const materiais = listaSombra(material)
        ? itensSombra(material) ?? [] : [material];
      for (const item of materiais) {
        if (item && item !== ILEGIVEL_SOMBRA && !vistos.has(item)) {
          vistos.add(item);
          // Material congelado/setter hostil não derruba a troca:
          // sem recompilação declarada naquele material.
          escreverSombra(item, 'needsUpdate', true);
        }
      }
      const filhos = filhosSombra(objeto) ?? [];
      for (let i = filhos.length - 1; i >= 0; i--) pilha.push(filhos[i]);
    }
    return vistos.size;
  }

  // shadowMap do renderer lido pela mesma régua: getter hostil ou
  // objeto ilegível vale sem prova — ligar não finge sombra ativa
  // com castShadow sozinho (sem o passe do renderer não há mapa).
  function shadowMapRenderer() {
    if (!renderer) return null;
    const shadowMap = lerSombra(renderer, 'shadowMap');
    return shadowMap && shadowMap !== ILEGIVEL_SOMBRA
      && (typeof shadowMap === 'object' || typeof shadowMap === 'function')
      ? shadowMap : ILEGIVEL_SOMBRA;
  }

  function definirHabilitada(ligar) {
    if (descartada) return false; // dispose é terminal
    const alvo = ligar === true;
    if (alvo === ativa) return ativa;
    const shadowMap = shadowMapRenderer();
    if (shadowMap === ILEGIVEL_SOMBRA) return ativa;
    // Escrita que lança (luz/renderer congelados, setter hostil)
    // abortava no meio com ativa já virada: snapshot declarava
    // sombra ligada sem shadowMap (ou o inverso). Agora só vira
    // ativa com as escritas essenciais conferidas por releitura;
    // sem prova, desfaz o que deu e segue no estado anterior.
    const anteriores = shadowMap ? {
      enabled: lerSombra(shadowMap, 'enabled'),
      autoUpdate: lerSombra(shadowMap, 'autoUpdate'),
      type: lerSombra(shadowMap, 'type'),
      needsUpdate: lerSombra(shadowMap, 'needsUpdate'),
    } : null;
    let ok = escreverSombra(luzSol, 'castShadow', alvo)
      && lerSombra(luzSol, 'castShadow') === alvo;
    if (ok && shadowMap) {
      const enabled = alvo ? true
        : (typeof shadowMapAnterior?.enabled === 'boolean'
          ? shadowMapAnterior.enabled : false);
      const autoUpdate = alvo ? false
        : (typeof shadowMapAnterior?.autoUpdate === 'boolean'
          ? shadowMapAnterior.autoUpdate : true);
      ok = escreverSombra(shadowMap, 'enabled', enabled)
        && lerSombra(shadowMap, 'enabled') === enabled
        && escreverSombra(shadowMap, 'autoUpdate', autoUpdate)
        && lerSombra(shadowMap, 'autoUpdate') === autoUpdate;
      // PCF (não PCFSoft): piso GTX 750, borda de 13,7 cm/texel já
      // é macia; soft é degrau de tier alto (item 8).
      if (ok && alvo) {
        ok = escreverSombra(shadowMap, 'type', THREE.PCFShadowMap)
          && lerSombra(shadowMap, 'type') === THREE.PCFShadowMap
          && escreverSombra(shadowMap, 'needsUpdate', true)
          && lerSombra(shadowMap, 'needsUpdate') === true;
      }
    }
    if (!ok) {
      escreverSombra(luzSol, 'castShadow', ativa);
      if (shadowMap && anteriores) {
        for (const [chave, valor] of Object.entries(anteriores)) {
          if (valor !== ILEGIVEL_SOMBRA) escreverSombra(shadowMap, chave, valor);
        }
      }
      return ativa;
    }
    ativa = alvo;
    recompilarMateriais();
    estadoAnterior = null; // próximo seguirJogador redesenha
    return ativa;
  }

  // 1×/frame (ou ao mover): ancora a caixa no jogador, posiciona
  // luz/target ao longo do vetor do sol e decide o redesenho.
  function seguirJogador(posicao, direcaoSol, opcoes = {}) {
    if (!opcoes || typeof opcoes !== 'object') opcoes = {};
    // Getter hostil nas opções derrubava o frame/medição, apagando
    // o campo são ao lado: régua única do núcleo do céu.
    const castersMoveis = campoOpcoesCeu(opcoes, 'castersMoveis', false);
    const castersSujos = campoOpcoesCeu(opcoes, 'castersSujos', false);
    if (descartada) {
      return { centro: centroAtual ? [...centroAtual] : [0, 0, 0],
        deslocamentoSnap: 0, redesenhar: false, motivos: ['descartada'] };
    }
    const direcao = direcaoUnitaria(direcaoSol);
    const { centro, deslocamentoSnap } = ancorarCaixa(paraArray(posicao), direcao, config);
    centroAtual = centro;
    direcaoAtual = direcao;
    // Posição/target da luz também são fronteira no frame: getter
    // hostil em target/position, set/updateMatrixWorld que lança
    // ou Vector3 congelado derrubavam o seguirJogador inteiro com
    // o erro cru (elo restante da régua de definirHabilitada/
    // dispose). Cada escrita é tentada e conferida por releitura;
    // sem prova de ancoragem, não redesenha fingindo caixa nova e
    // o estado anterior fica p/ tentar de novo no próximo frame.
    const posicionar = (dono, valores) => {
      const pos = dono && dono !== ILEGIVEL_SOMBRA
        ? lerSombra(dono, 'position') : null;
      if (!pos || pos === ILEGIVEL_SOMBRA) return false;
      const gravar = lerSombra(pos, 'set');
      if (typeof gravar !== 'function') return false;
      try { gravar.call(pos, valores[0], valores[1], valores[2]); }
      catch { return false; }
      return lerSombra(pos, 'x') === valores[0]
        && lerSombra(pos, 'y') === valores[1]
        && lerSombra(pos, 'z') === valores[2];
    };
    const target = lerSombra(luzSol, 'target');
    const ancorouTarget = posicionar(target, centro);
    const ancorouLuz = posicionar(luzSol, [
      centro[0] + direcao[0] * config.distanciaLuz,
      centro[1] + direcao[1] * config.distanciaLuz,
      centro[2] + direcao[2] * config.distanciaLuz,
    ]);
    let atualizouMatriz = false;
    if (target && target !== ILEGIVEL_SOMBRA) {
      const atualizar = lerSombra(target, 'updateMatrixWorld');
      if (typeof atualizar === 'function') {
        try { atualizar.call(target); atualizouMatriz = true; }
        catch { atualizouMatriz = false; }
      }
    }
    if (!ancorouTarget || !ancorouLuz || !atualizouMatriz) {
      ultimaDecisao = { redesenhar: false, motivos: ['luz-ilegivel'] };
      return { centro: [...centro], deslocamentoSnap,
        ...fotoDecisao(ultimaDecisao) };
    }
    const atual = {
      centro, direcaoSol: direcao, chaveConfig: chaveConfigSombra(config),
      castersMoveis, castersSujos,
    };
    ultimaDecisao = decidirAtualizacaoSombra(estadoAnterior, atual);
    if (ultimaDecisao.redesenhar) {
      redesenhos++;
      if (ativa) {
        const shadowMap = shadowMapRenderer();
        if (shadowMap && shadowMap !== ILEGIVEL_SOMBRA) {
          escreverSombra(shadowMap, 'needsUpdate', true);
        }
      }
      estadoAnterior = atual;
    } else {
      framesReaproveitados++;
    }
    return { centro: [...centro], deslocamentoSnap,
      ...fotoDecisao(ultimaDecisao) };
  }

  // A medição que o item exige ANTES de ligar: quantos casters o
  // passe de profundidade desenharia na caixa atual (ou numa
  // posição/direção dadas), sem ligar shadowMap nem renderizar.
  // InstancedMesh = 1 call; material em array = 1 call por grupo.
  // Caster transparente é contado à parte: o depth material ignora
  // opacidade e ele projetaria sombra sólida (nuvem/puff!).
  // Custo da própria medição vai no resultado — chamar em troca de
  // setor/debug, não por frame.
  function medirCasters(raiz = scene, opcoes = {}) {
    if (!opcoes || typeof opcoes !== 'object') opcoes = {};
    const posicao = campoOpcoesCeu(opcoes, 'posicao', null);
    const direcaoSol = campoOpcoesCeu(opcoes, 'direcaoSol', null);
    const inicio = performance.now();
    const direcao = direcaoSol ? direcaoUnitaria(direcaoSol) : (direcaoAtual ?? [0, 1, 0]);
    const centro = posicao
      ? ancorarCaixa(paraArray(posicao), direcao, config).centro
      : (centroAtual ?? [0, 0, 0]);
    const medicao = {
      centroCaixa: [...centro],
      direcaoSol: [...direcao],
      castersTotal: 0,
      castersNaCaixa: 0,
      castersTransparentesNaCaixa: 0,
      receiversNaCaixa: 0,
      drawCallsEstimadas: 0,
      triangulosEstimados: 0,
      instanciasNaCaixa: 0,
      maiores: [],
    };
    // Cena ilegível (raiz nula, filho/material/geometria que lança)
    // é medição inválida declarada, nunca custo zero que recomenda
    // ligar: o gate reprova medicao-invalida no fim.
    let travessiaIlegivel = !raiz
      || (typeof raiz !== 'object' && typeof raiz !== 'function');
    // Nó revisitado (ciclo/filho compartilhado em children forjado)
    // derrubava a medição com RangeError ou contava o caster 2×:
    // revisita é subárvore sem prova (o renderer também não desenha
    // ciclo) — medição inválida declarada, sem recursão infinita.
    const vistos = new Set();
    // Pilha explícita idem marcarSombras: cadeia profunda sem
    // ciclo estourava a recursão com RangeError escapando da
    // medição, em vez de medir (ou reprovar) declarado.
    const pilha = [[raiz, true]];
    while (pilha.length > 0) {
      const [objeto, ancestralVisivel] = pilha.pop();
      if (!objeto || (typeof objeto !== 'object'
        && typeof objeto !== 'function')) {
        travessiaIlegivel = true;
        continue;
      }
      if (vistos.has(objeto)) { travessiaIlegivel = true; continue; }
      vistos.add(objeto);
      const visible = lerSombra(objeto, 'visible');
      if (visible === ILEGIVEL_SOMBRA) travessiaIlegivel = true;
      const visivel = ancestralVisivel && visible !== false
        && visible !== ILEGIVEL_SOMBRA;
      const isMesh = lerSombra(objeto, 'isMesh');
      if (isMesh === ILEGIVEL_SOMBRA) travessiaIlegivel = true;
      // Mesh que o passe de profundidade não desenha não entra na
      // medição: sem bit efetivo de layers não passa no teste de
      // câmera nenhuma e material.visible=false é pulado pelo
      // WebGLShadowMap (grupo a grupo no multi-material). Contar os
      // dois inflava draw calls/triângulos do gate "medir antes de
      // ligar" com custo que o renderer nunca paga.
      if (visivel && isMesh && !semLayerDesenhada(objeto)) {
        const material = lerSombra(objeto, 'material');
        const geometria = lerSombra(objeto, 'geometry');
        if (material === ILEGIVEL_SOMBRA
          || geometria === ILEGIVEL_SOMBRA) travessiaIlegivel = true;
        const materiaisLista = listaSombra(material);
        const materiaisFoto = materiaisLista
          ? itensSombra(material) : null;
        // Lista de materiais ilegível (acima do teto/hostil) é
        // subárvore sem prova: sem isto os grupos liam material
        // ausente e a medição subcontava calada até recomendar
        // ligar — mesmo fail-closed de groups/children.
        if (materiaisLista && !materiaisFoto) travessiaIlegivel = true;
        const materiais = materiaisFoto
          ?? (materiaisLista ? [] : [material]);
        let grupos = 0;
        let triangulosBase = 0;
        const materiaisDesenhados = [];
        if (materiaisLista) {
          const gruposGeometria = itensSombra(lerSombra(geometria, 'groups'));
          if (!gruposGeometria) travessiaIlegivel = true;
          for (const grupo of gruposGeometria ?? []) {
            if (!grupo || grupo === ILEGIVEL_SOMBRA) {
              travessiaIlegivel = true;
              continue;
            }
            const item = lerSombra(materiais,
              lerSombra(grupo, 'materialIndex'));
            if (!item || item === ILEGIVEL_SOMBRA
              || !lerSombra(item, 'visible')) continue;
            const contagem = contagemDesenhada(geometria, grupo);
            if (contagem < 0) continue; // fora do drawRange: sem chamada
            grupos++;
            triangulosBase += Math.floor(contagem / 3);
            materiaisDesenhados.push(item);
          }
        } else if (materiais[0] && materiais[0] !== ILEGIVEL_SOMBRA
          && lerSombra(materiais[0], 'visible')) {
          const contagem = contagemDesenhada(geometria);
          if (contagem >= 0 || Number.isNaN(contagem)) {
            grupos = 1;
            triangulosBase = Math.floor(contagem / 3);
            materiaisDesenhados.push(materiais[0]);
          }
        }
        const instancias = instanciasDesenhadas(objeto);
        const esfera = grupos > 0 && instancias > 0 ? esferaMundo(objeto) : null;
        const naCaixa = esfera
          ? esferaNaCaixaSombra(esfera.centro, esfera.raio, centro, direcao, config)
          : false;
        const castShadow = lerSombra(objeto, 'castShadow');
        const receiveShadow = lerSombra(objeto, 'receiveShadow');
        if (castShadow === ILEGIVEL_SOMBRA
          || receiveShadow === ILEGIVEL_SOMBRA) travessiaIlegivel = true;
        if (grupos > 0 && instancias > 0 && castShadow
          && castShadow !== ILEGIVEL_SOMBRA) {
          medicao.castersTotal++;
          // Sem esfera não há prova de caixa: custo fora da conta
          // fingiria medição barata — invalida em vez de subestimar.
          if (!esfera) travessiaIlegivel = true;
          if (naCaixa) {
            medicao.castersNaCaixa++;
            const triangulos = triangulosBase * instancias;
            medicao.drawCallsEstimadas += grupos;
            medicao.triangulosEstimados += triangulos;
            medicao.instanciasNaCaixa += instancias;
            if (materiaisDesenhados.some(
              (m) => lerSombra(m, 'transparent') === true)) {
              medicao.castersTransparentesNaCaixa++;
            }
            const nome = lerSombra(objeto, 'name');
            medicao.maiores.push({
              // Só texto vale nome: objeto circular/Symbol vazava
              // p/ a medição e quebrava a serialização do diagnóstico.
              // Nome gigante idem: teto de 160, mesma régua dos ecos
              // do diagnóstico (nome real de GLB tem dezenas).
              nome: typeof nome === 'string' && nome
                ? nome.slice(0, 160) : '(sem nome)',
              triangulos,
              instancias,
              instanciado: Boolean(lerSombra(objeto, 'isInstancedMesh')
                || lerSombra(geometria, 'isInstancedBufferGeometry')),
            });
          }
        }
        if (grupos > 0 && instancias > 0 && receiveShadow
          && receiveShadow !== ILEGIVEL_SOMBRA && naCaixa) {
          medicao.receiversNaCaixa++;
        }
      }
      const filhos = filhosSombra(objeto);
      if (!filhos) {
        // children ausente/ilegível num nó da cena: subárvore sem
        // prova — medição inválida, não subárvore vazia fingida.
        if (lerSombra(objeto, 'children') !== undefined) {
          travessiaIlegivel = true;
        }
        continue;
      }
      for (let i = filhos.length - 1; i >= 0; i--) {
        pilha.push([filhos[i], visivel]);
      }
    }
    if (travessiaIlegivel) {
      medicao.drawCallsEstimadas = Number.NaN;
      medicao.triangulosEstimados = Number.NaN;
    }
    medicao.maiores.sort((a, b) => b.triangulos - a.triangulos);
    medicao.maiores = medicao.maiores.slice(0, 5);
    medicao.msMedicao = performance.now() - inicio;
    medicao.orcamento = avaliarOrcamentoSombra(medicao, teto);
    ultimaMedicao = medicao;
    return fotoMedicao(medicao);
  }

  // Booleano estrito, mesma régua de definirHabilitada: 'false'
  // truthy (URL/save) ligava a sombra candidata cara no construtor.
  if (habilitada === true) definirHabilitada(true);

  // C11: destino do mapaSombra do tier do céu (item 8) — antes o
  // integrador recebia o número e ninguém aplicava na sombra real.
  // Troca tamanho, descarta o mapa velho e força redesenho.
  function mapaVigente() {
    const mapSize = lerSombra(sombra, 'mapSize');
    const atual = mapSize && mapSize !== ILEGIVEL_SOMBRA
      ? lerSombra(mapSize, 'x') : ILEGIVEL_SOMBRA;
    return Number.isFinite(atual) && atual > 0 ? atual : config.mapa;
  }

  function aplicarMapaSombra(mapa) {
    const mapSize = lerSombra(sombra, 'mapSize');
    const vigente = mapaVigente();
    if (descartada) return vigente;
    if (!Number.isFinite(mapa) || mapa <= 0) return vigente;
    const tamanho = 2 ** Math.round(Math.log2(Math.min(4096, Math.max(256, mapa))));
    if (tamanho === vigente && tamanho === config.mapa) return vigente;
    if (!mapSize || mapSize === ILEGIVEL_SOMBRA) return vigente;
    // mapSize congelado lançava depois de config já virar 2048:
    // snapshot declarava mapa novo com o mapa velho no renderer.
    // Solta o mapa velho primeiro (dispose que lança não segura a
    // troca), confere a escrita do tamanho por releitura e só
    // então config acompanha; sem prova, volta o tamanho vigente.
    const mapaVelho = lerSombra(sombra, 'map');
    if (mapaVelho === ILEGIVEL_SOMBRA) return vigente;
    if (mapaVelho && !escreverSombra(sombra, 'map', null)) return vigente;
    if (mapaVelho && (typeof mapaVelho === 'object'
      || typeof mapaVelho === 'function')) {
      const descartar = lerSombra(mapaVelho, 'dispose');
      if (typeof descartar === 'function') {
        try { descartar.call(mapaVelho); } catch { /* mapa já solto */ }
      }
    }
    const gravou = escreverSombra(mapSize, 'x', tamanho)
      && escreverSombra(mapSize, 'y', tamanho)
      && lerSombra(mapSize, 'x') === tamanho
      && lerSombra(mapSize, 'y') === tamanho;
    if (!gravou) {
      escreverSombra(mapSize, 'x', vigente);
      escreverSombra(mapSize, 'y', vigente);
      return vigente;
    }
    config = configSombra({ ...config, mapa: tamanho });
    estadoAnterior = null;
    if (ativa) {
      const shadowMap = shadowMapRenderer();
      if (shadowMap && shadowMap !== ILEGIVEL_SOMBRA) {
        escreverSombra(shadowMap, 'needsUpdate', true);
      }
    }
    return tamanho;
  }

  return {
    get config() { return config; },
    definirHabilitada,
    aplicarMapaSombra,
    habilitada: () => ativa,
    seguirJogador,
    medirCasters,
    snapshot: () => ({
      enabled: ativa,
      schema: 'boas/sombra-v1',
      tamanhoCaixa: config.tamanhoCaixa,
      mapa: mapaVigente(),
      texelMetros: config.texel,
      centroCaixa: centroAtual ? [...centroAtual] : null,
      direcaoSol: direcaoAtual ? [...direcaoAtual] : null,
      redesenhos,
      framesReaproveitados,
      ultimaDecisao: fotoDecisao(ultimaDecisao),
      // Sem medição, o veredito é explicitamente "não medido" —
      // nunca "pode ligar" por omissão.
      medicao: ultimaMedicao
        ? {
          castersNaCaixa: ultimaMedicao.castersNaCaixa,
          castersTotal: ultimaMedicao.castersTotal,
          castersTransparentesNaCaixa: ultimaMedicao.castersTransparentesNaCaixa,
          receiversNaCaixa: ultimaMedicao.receiversNaCaixa,
          drawCallsEstimadas: ultimaMedicao.drawCallsEstimadas,
          triangulosEstimados: ultimaMedicao.triangulosEstimados,
          msMedicao: ultimaMedicao.msMedicao,
          orcamento: fotoOrcamento(ultimaMedicao.orcamento),
        }
        : null,
      veredito: ultimaMedicao
        ? ultimaMedicao.orcamento.recomendacao
        : 'nao-medido',
    }),
    dispose() {
      if (descartada) return;
      if (ativa) definirHabilitada(false);
      descartada = true;
      // Restauração campo a campo: câmera/mapSize congelados ou
      // dispose do mapa que lança abortavam o dispose no meio e o
      // resto (target na cena, tipo do shadowMap) nunca voltava.
      // Campo que não aceita escrita vale sem aquela restauração;
      // o são ao lado restaura exato e o dispose segue terminal.
      escreverSombra(luzSol, 'castShadow', anterior.castShadow);
      const mapSize = lerSombra(sombra, 'mapSize');
      if (mapSize && mapSize !== ILEGIVEL_SOMBRA) {
        escreverSombra(mapSize, 'x', anterior.mapSize.x);
        escreverSombra(mapSize, 'y', anterior.mapSize.y);
      }
      const camera = lerSombra(sombra, 'camera');
      if (camera && camera !== ILEGIVEL_SOMBRA) {
        for (const [chave, valor] of Object.entries(anterior.camera)) {
          escreverSombra(camera, chave, valor);
        }
        const atualizar = lerSombra(camera, 'updateProjectionMatrix');
        if (typeof atualizar === 'function') {
          try { atualizar.call(camera); } catch { /* sem reprojeção */ }
        }
      }
      escreverSombra(sombra, 'bias', anterior.bias);
      escreverSombra(sombra, 'normalBias', anterior.normalBias);
      escreverSombra(sombra, 'radius', anterior.radius);
      const mapa = lerSombra(sombra, 'map');
      if (mapa && mapa !== ILEGIVEL_SOMBRA
        && (typeof mapa === 'object' || typeof mapa === 'function')) {
        const descartar = lerSombra(mapa, 'dispose');
        if (typeof descartar === 'function') {
          try { descartar.call(mapa); } catch { /* mapa solto abaixo */ }
        }
      }
      if (mapa !== ILEGIVEL_SOMBRA) escreverSombra(sombra, 'map', null);
      if (!anterior.targetNaCena) {
        const target = lerSombra(luzSol, 'target');
        const remover = target && target !== ILEGIVEL_SOMBRA
          ? lerSombra(target, 'removeFromParent') : null;
        if (typeof remover === 'function') {
          try { remover.call(target); } catch { /* target fica */ }
        }
      }
      if (anterior.shadowMapType !== null) {
        const shadowMap = shadowMapRenderer();
        if (shadowMap && shadowMap !== ILEGIVEL_SOMBRA) {
          escreverSombra(shadowMap, 'type', anterior.shadowMapType);
        }
      }
    },
  };
}
