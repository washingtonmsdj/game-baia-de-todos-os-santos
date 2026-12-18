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

// C11: flag declarada da sombra real. Padrão DESLIGADO até medição
// de casters no hardware-alvo dentro do teto; ?sombra=1 liga p/
// medir/aceite no PC. Valor inválido é recusado declarado, nunca
// cai num modo qualquer. Aceita URLSearchParams ou string crua.
export function resolverFlagSombra(busca) {
  // Só string de query ou URLSearchParams de verdade ligam a sombra:
  // objeto com toString inventava ?sombra=1 que a URL não declarou
  // (opt-in de medição não nasce de save/config) — e objeto sem
  // protótipo lançava no String(...) em vez de desligado declarado.
  const params = busca instanceof URLSearchParams
    ? busca : new URLSearchParams(typeof busca === 'string' ? busca : '');
  const valor = params.get('sombra');
  if (valor === null || valor === '0' || valor === 'off') {
    return { optIn: false, erro: null };
  }
  if (valor === '1') return { optIn: true, erro: null };
  return { optIn: false, erro: `sombra-invalida:${valor}` };
}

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
  if (objeto.isInstancedMesh) {
    try {
      const efetivo = objeto.count | 0;
      return efetivo > 0 ? efetivo : 0;
    } catch { return 0; }
  }
  const geometria = objeto.geometry;
  if (!geometria?.isInstancedBufferGeometry) return 1;
  let teto = geometria._maxInstanceCount;
  if (teto === undefined) {
    // Antes do primeiro render o renderer ainda não gravou o teto:
    // deriva dos atributos instanciados (count × meshPerAttribute).
    for (const atributo of Object.values(geometria.attributes ?? {})) {
      const instanciado = atributo?.isInstancedBufferAttribute
        ? atributo
        : (atributo?.data?.isInstancedInterleavedBuffer ? atributo.data : null);
      if (!instanciado) continue;
      const limite = instanciado.count * (instanciado.meshPerAttribute ?? 1);
      teto = teto === undefined ? limite : Math.min(teto, limite);
    }
  }
  const bruto = Math.min(geometria.instanceCount, teto ?? Infinity);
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
// Material visible falsy declarado (0/null/'') idem: o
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
  const visitar = (objeto, ancestralVisivel) => {
    if (!objeto) return;
    const visivel = ancestralVisivel && objeto.visible !== false;
    if (objeto.isMesh && (!visivel || semLayerDesenhada(objeto))) {
      objeto.castShadow = false;
      objeto.receiveShadow = false;
      contagem.ignorados++;
    } else if (objeto.isMesh) {
      const desenhados = (instanciasDesenhadas(objeto) === 0 ? []
        : Array.isArray(objeto.material)
          ? (objeto.geometry?.groups ?? [])
            .filter((grupo) => contagemDesenhada(objeto.geometry, grupo) > 0)
            .map((grupo) => objeto.material[grupo.materialIndex])
          : (contagemDesenhada(objeto.geometry) > 0 ? [objeto.material] : []))
        .filter((m) => m && (m.visible === undefined || Boolean(m.visible)));
      const elegivel = (m) => !m.isShaderMaterial && !m.isRawShaderMaterial
        && m.side !== THREE.BackSide;
      const elegiveis = desenhados.filter(elegivel);
      if (!elegiveis.length) {
        objeto.castShadow = false;
        objeto.receiveShadow = false;
        contagem.ignorados++;
      } else {
        const transparente = elegiveis.some((m) => m.transparent);
        const bloqueado = desenhados.some((m) => !elegivel(m));
        objeto.receiveShadow = true;
        contagem.receivers++;
        if (transparente) contagem.transparentes++;
        if (bloqueado) contagem.ignorados++;
        if (transparente || bloqueado) objeto.castShadow = false;
        else { objeto.castShadow = true; contagem.casters++; }
      }
    }
    for (const filho of objeto.children ?? []) visitar(filho, visivel);
  };
  visitar(raiz, true);
  return contagem;
}

const finitoOu0 = (v) => (Number.isFinite(v) ? v : 0);
const paraArray = (p) => Array.isArray(p)
  ? [finitoOu0(p[0]), finitoOu0(p[1]), finitoOu0(p[2])]
  : [finitoOu0(p?.x), finitoOu0(p?.y), finitoOu0(p?.z)];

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
  if (!geometria) return -1;
  const total = geometria.index
    ? geometria.index.count
    : (geometria.attributes?.position?.count ?? 0);
  const faixa = geometria.drawRange ?? { start: 0, count: Infinity };
  const inicio = Math.max(faixa.start, grupo ? grupo.start : 0, 0);
  const fim = Math.min(
    faixa.start + faixa.count,
    grupo ? grupo.start + grupo.count : Infinity,
    total,
  );
  return fim - inicio;
}

// Esfera de mundo do objeto (boundingSphere da geometria, ou a do
// InstancedMesh que já cobre as instâncias no espaço local).
const _centro = new THREE.Vector3();
const _escala = new THREE.Vector3();
function esferaMundo(objeto) {
  let esfera = objeto.boundingSphere ?? null;
  if (!esfera && objeto.geometry) {
    if (!objeto.geometry.boundingSphere) objeto.geometry.computeBoundingSphere();
    esfera = objeto.geometry.boundingSphere;
  }
  if (!esfera) return null;
  objeto.updateWorldMatrix(true, false);
  _centro.copy(esfera.center).applyMatrix4(objeto.matrixWorld);
  _escala.setFromMatrixScale(objeto.matrixWorld);
  const raio = esfera.radius * Math.max(_escala.x, _escala.y, _escala.z);
  return { centro: [_centro.x, _centro.y, _centro.z], raio };
}

export function criarSombraSol(opcoes = {}) {
  // Opções não-objeto (null de save/URL/config) lançavam TypeError
  // opaco na desestruturação; fora do contrato vale o padrão
  // inteiro declarado (mesma régua de planoCsm2/configSombra).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const {
    scene,
    renderer = null,
    luzSol,
    config: opcoesConfig = {},
    teto = TETO_SOMBRA_PADRAO,
    habilitada = false,
  } = opcoes;
  if (!scene?.add) throw new Error('criarSombraSol: scene obrigatoria');
  if (!luzSol?.isDirectionalLight) {
    throw new Error('criarSombraSol: luzSol deve ser a DirectionalLight do ceu');
  }
  // Mutável só via aplicarMapaSombra (tier): texel/snap/chave têm
  // de acompanhar o mapa real, senão a caixa ancora na grade do
  // mapa antigo e o snapshot declara texel que não é o do mapa.
  let config = configSombra(opcoesConfig);

  // Estado anterior p/ o dispose restaurar (antes ele forçava
  // castShadow=false e deixava câmera/mapa/bias/tipo nossos).
  const sombra = luzSol.shadow;
  const anterior = {
    castShadow: luzSol.castShadow,
    mapSize: sombra.mapSize.clone(),
    camera: { left: sombra.camera.left, right: sombra.camera.right,
      top: sombra.camera.top, bottom: sombra.camera.bottom,
      near: sombra.camera.near, far: sombra.camera.far },
    bias: sombra.bias, normalBias: sombra.normalBias, radius: sombra.radius,
    targetNaCena: Boolean(luzSol.target.parent),
    shadowMapType: renderer?.shadowMap?.type ?? null,
  };
  let descartada = false;

  // Configura a câmera de sombra desde já (inofensivo desligada):
  // a medição usa exatamente a caixa que ligaria.
  sombra.mapSize.set(config.mapa, config.mapa);
  sombra.camera.left = -config.meiaCaixa;
  sombra.camera.right = config.meiaCaixa;
  sombra.camera.top = config.meiaCaixa;
  sombra.camera.bottom = -config.meiaCaixa;
  sombra.camera.near = config.perto;
  sombra.camera.far = config.longe;
  sombra.camera.updateProjectionMatrix();
  sombra.bias = config.bias;
  sombra.normalBias = config.normalBias;
  sombra.radius = 1; // PCF: raio em texels, barato no piso
  // Target precisa estar na cena p/ matrixWorld acompanhar.
  if (!luzSol.target.parent) scene.add(luzSol.target);

  let ativa = false;
  let estadoAnterior = null; // {centro, direcaoSol, chaveConfig}
  let centroAtual = null;
  let direcaoAtual = null;
  let redesenhos = 0;
  let framesReaproveitados = 0;
  let ultimaDecisao = null;
  let ultimaMedicao = null;
  const shadowMapAnterior = renderer?.shadowMap
    ? { enabled: renderer.shadowMap.enabled, autoUpdate: renderer.shadowMap.autoUpdate }
    : null;

  // Ligar/desligar shadowMap em runtime exige recompilar materiais
  // (define USE_SHADOWMAP): custo único na troca, declarado aqui —
  // integração liga no boot/debug, não por frame.
  function recompilarMateriais() {
    const vistos = new Set();
    scene.traverse((objeto) => {
      const materiais = Array.isArray(objeto.material)
        ? objeto.material : [objeto.material];
      for (const material of materiais) {
        if (material && !vistos.has(material)) {
          vistos.add(material);
          material.needsUpdate = true;
        }
      }
    });
    return vistos.size;
  }

  function definirHabilitada(ligar) {
    if (descartada) return false; // dispose é terminal
    const alvo = ligar === true;
    if (alvo === ativa) return ativa;
    ativa = alvo;
    luzSol.castShadow = ativa;
    if (renderer?.shadowMap) {
      renderer.shadowMap.enabled = ativa ? true : shadowMapAnterior.enabled;
      // PCF (não PCFSoft): piso GTX 750, borda de 13,7 cm/texel já
      // é macia; soft é degrau de tier alto (item 8).
      if (ativa) renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.shadowMap.autoUpdate = ativa ? false : shadowMapAnterior.autoUpdate;
      if (ativa) renderer.shadowMap.needsUpdate = true;
    }
    recompilarMateriais();
    estadoAnterior = null; // próximo seguirJogador redesenha
    return ativa;
  }

  // 1×/frame (ou ao mover): ancora a caixa no jogador, posiciona
  // luz/target ao longo do vetor do sol e decide o redesenho.
  function seguirJogador(posicao, direcaoSol, opcoes = {}) {
    if (!opcoes || typeof opcoes !== 'object') opcoes = {};
    const { castersMoveis = false, castersSujos = false } = opcoes;
    if (descartada) {
      return { centro: centroAtual ? [...centroAtual] : [0, 0, 0],
        deslocamentoSnap: 0, redesenhar: false, motivos: ['descartada'] };
    }
    const direcao = direcaoUnitaria(direcaoSol);
    const { centro, deslocamentoSnap } = ancorarCaixa(paraArray(posicao), direcao, config);
    centroAtual = centro;
    direcaoAtual = direcao;
    luzSol.target.position.set(centro[0], centro[1], centro[2]);
    luzSol.position.set(
      centro[0] + direcao[0] * config.distanciaLuz,
      centro[1] + direcao[1] * config.distanciaLuz,
      centro[2] + direcao[2] * config.distanciaLuz,
    );
    luzSol.target.updateMatrixWorld();
    const atual = {
      centro, direcaoSol: direcao, chaveConfig: chaveConfigSombra(config),
      castersMoveis, castersSujos,
    };
    ultimaDecisao = decidirAtualizacaoSombra(estadoAnterior, atual);
    if (ultimaDecisao.redesenhar) {
      redesenhos++;
      if (ativa && renderer?.shadowMap) renderer.shadowMap.needsUpdate = true;
      estadoAnterior = atual;
    } else {
      framesReaproveitados++;
    }
    return { centro: [...centro], deslocamentoSnap, ...ultimaDecisao };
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
    const { posicao = null, direcaoSol = null } = opcoes;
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
    const visitar = (objeto, ancestralVisivel) => {
      const visivel = ancestralVisivel && objeto.visible !== false;
      // Mesh que o passe de profundidade não desenha não entra na
      // medição: sem bit efetivo de layers não passa no teste de
      // câmera nenhuma e material.visible=false é pulado pelo
      // WebGLShadowMap (grupo a grupo no multi-material). Contar os
      // dois inflava draw calls/triângulos do gate "medir antes de
      // ligar" com custo que o renderer nunca paga.
      if (visivel && objeto.isMesh && !semLayerDesenhada(objeto)) {
        const materiais = Array.isArray(objeto.material)
          ? objeto.material : [objeto.material];
        let grupos = 0;
        let triangulosBase = 0;
        const materiaisDesenhados = [];
        if (Array.isArray(objeto.material)) {
          for (const grupo of objeto.geometry?.groups ?? []) {
            const material = materiais[grupo.materialIndex];
            if (!material?.visible) continue;
            const contagem = contagemDesenhada(objeto.geometry, grupo);
            if (contagem < 0) continue; // fora do drawRange: sem chamada
            grupos++;
            triangulosBase += Math.floor(contagem / 3);
            materiaisDesenhados.push(material);
          }
        } else if (materiais[0]?.visible) {
          const contagem = contagemDesenhada(objeto.geometry);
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
        if (grupos > 0 && instancias > 0 && objeto.castShadow) {
          medicao.castersTotal++;
          if (naCaixa) {
            medicao.castersNaCaixa++;
            const triangulos = triangulosBase * instancias;
            medicao.drawCallsEstimadas += grupos;
            medicao.triangulosEstimados += triangulos;
            medicao.instanciasNaCaixa += instancias;
            if (materiaisDesenhados.some((m) => m?.transparent)) {
              medicao.castersTransparentesNaCaixa++;
            }
            medicao.maiores.push({
              nome: objeto.name || '(sem nome)',
              triangulos,
              instancias,
              instanciado: Boolean(objeto.isInstancedMesh
                || objeto.geometry?.isInstancedBufferGeometry),
            });
          }
        }
        if (grupos > 0 && instancias > 0 && objeto.receiveShadow && naCaixa) {
          medicao.receiversNaCaixa++;
        }
      }
      for (const filho of objeto.children ?? []) visitar(filho, visivel);
    };
    visitar(raiz, true);
    medicao.maiores.sort((a, b) => b.triangulos - a.triangulos);
    medicao.maiores = medicao.maiores.slice(0, 5);
    medicao.msMedicao = performance.now() - inicio;
    medicao.orcamento = avaliarOrcamentoSombra(medicao, teto);
    ultimaMedicao = medicao;
    return medicao;
  }

  // Booleano estrito, mesma régua de definirHabilitada: 'false'
  // truthy (URL/save) ligava a sombra candidata cara no construtor.
  if (habilitada === true) definirHabilitada(true);

  // C11: destino do mapaSombra do tier do céu (item 8) — antes o
  // integrador recebia o número e ninguém aplicava na sombra real.
  // Troca tamanho, descarta o mapa velho e força redesenho.
  function aplicarMapaSombra(mapa) {
    if (descartada) return sombra.mapSize.x;
    if (!Number.isFinite(mapa) || mapa <= 0) return sombra.mapSize.x;
    const tamanho = 2 ** Math.round(Math.log2(Math.min(4096, Math.max(256, mapa))));
    if (tamanho !== sombra.mapSize.x || tamanho !== config.mapa) {
      config = configSombra({ ...config, mapa: tamanho });
      sombra.mapSize.set(tamanho, tamanho);
      sombra.map?.dispose?.();
      sombra.map = null;
      estadoAnterior = null;
      if (ativa && renderer?.shadowMap) renderer.shadowMap.needsUpdate = true;
    }
    return sombra.mapSize.x;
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
      mapa: sombra.mapSize.x,
      texelMetros: config.texel,
      centroCaixa: centroAtual ? [...centroAtual] : null,
      direcaoSol: direcaoAtual ? [...direcaoAtual] : null,
      redesenhos,
      framesReaproveitados,
      ultimaDecisao,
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
          orcamento: ultimaMedicao.orcamento,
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
      luzSol.castShadow = anterior.castShadow;
      sombra.mapSize.copy(anterior.mapSize);
      Object.assign(sombra.camera, anterior.camera);
      sombra.camera.updateProjectionMatrix();
      sombra.bias = anterior.bias;
      sombra.normalBias = anterior.normalBias;
      sombra.radius = anterior.radius;
      sombra.map?.dispose?.();
      sombra.map = null;
      if (!anterior.targetNaCena) luzSol.target.removeFromParent();
      if (renderer?.shadowMap && anterior.shadowMapType !== null) {
        renderer.shadowMap.type = anterior.shadowMapType;
      }
    },
  };
}
