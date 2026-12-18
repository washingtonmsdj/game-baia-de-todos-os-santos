// Bay of All Saints — reflexo planar da água (adaptador Three.js).
// Duck-typed: recebe o namespace THREE de quem chama (testável sem
// three instalado). Câmera espelhada no plano y=waterLevel + clipping
// oblíquo (só o que está ACIMA da água entra no reflexo; fundo/cais
// submerso não vaza) + amostragem projetiva com mips, distorcida
// pelo slope de detalhe e bias por distância/rugosidade (item 5 ⭐)
// no shader existente de water.js, sobre o céu gradiente dele. Sem renderer/câmera ou
// qualidade off: controlador desligado declarado, céu analítico do
// shader segue sozinho — nada de reflexo fingido.
import {
  CANDIDATE_WATER_REFLECTION, REFLECTION_EXCLUDED_LAYER, REFLEXO_FILTRO,
  fotografarConfigReflexo, qualityPreset,
  reflectionViewFactor, shouldRenderReflection, stepReflectionTimeGate,
  validateWaterReflection,
} from './reflexo-core.mjs';
import { CAMPO_ILEGIVEL_ESPUMA, lerCampoEspuma } from './espuma-margem.mjs';

// Leitura/escrita protegidas (mesma régua da espuma/caústicas):
// getter hostil em entrada/opções/objeto da cena derrubava o
// controlador/update inteiros (inclusive o objeto são ao lado) e
// config mutante trocava strength entre validar e usar. Campo
// ilegível vale o padrão declarado dele; o validado é o usado.
const campo = (obj, chave, padrao) => {
  const valor = lerCampoEspuma(obj, chave);
  return valor === undefined || valor === CAMPO_ILEGIVEL_ESPUMA
    ? padrao : valor;
};
const escrever = (obj, chave, valor) => {
  try { obj[chave] = valor; return true; } catch { return false; }
};
const finito = (v) => typeof v === 'number' && Number.isFinite(v);
// Lista fotografada por índice: não-array vale o padrão declarado,
// elemento ilegível vale ausente, vizinho são segue valendo. Teto de
// contagem (mesma régua das listas irmãs do céu/espuma): esparsa com
// length de dezenas de milhões (dado corrompido/hostil em
// hideObjects/autoExcludeNames/material) travava a criação/update
// fotografando buraco — acima do teto vale o padrão declarado, como
// lista ilegível, nunca truncar em silêncio fingindo cobertura.
// Lista real tem ordens de magnitude menos itens em qualquer tier
// (GTX 750 é piso, não teto).
const ITENS_REFLEXO_MAX = 1_000_000;
const listaFoto = (valor, padrao) => {
  try {
    if (!Array.isArray(valor)) return padrao;
    const foto = [];
    const total = lerCampoEspuma(valor, 'length');
    if (!Number.isInteger(total) || total < 0
      || total > ITENS_REFLEXO_MAX) return padrao;
    for (let i = 0; i < total; i++) {
      const item = lerCampoEspuma(valor, i);
      if (item !== CAMPO_ILEGIVEL_ESPUMA) foto.push(item);
    }
    return foto;
  } catch { return padrao; }
};

// Detalhe que a textura planar distorcida nao resolve (props da
// vida-visual, passaros) + o plano de mar duplicado da vida-visual
// (superficie de agua nao reflete a si mesma). Ceu, sol e nuvens
// FICAM: sao o que mais aparece no espelho. Nome fora da lista ou
// userData.boasSemReflexo=true tambem exclui; lane 3/4 podem marcar
// por layer (markExcludedFromReflection) sem depender de nome.
export const REFLECTION_AUTO_EXCLUDE_NAMES = Object.freeze([
  'arvores-troncos', 'arvores-copas', 'postes', 'postes-luzes',
  'floreiras', 'balizadores', 'passaros', 'mar-baia-visivel',
  'janelas-fachada', 'janelas-molduras', 'janelas-vidros',
]);
// Raizes inteiras fora do passe (lane 5 r13): ruas autorais, veiculo
// dirigivel e avatar sao detalhe no espelho; cidade/terreno ficam.
export const REFLECTION_AUTO_EXCLUDE_ROOTS = Object.freeze([
  'AUTHORED_STREETS | mvp-network', 'Veiculo dirigivel (experimental)',
  'jogador-avatar-topdown',
]);
// Nome/material de detalhe (janelas da cidade, NPC/trafego lane 4).
export const REFLECTION_AUTO_EXCLUDE_PATTERN =
  /janela|window|esquadria|vidro|npc|pedestre|carro-trafego|traffic|inox|moldura|revestimento|telha|cobertura/i;
// Teto de far so do passe (lane 5 r13): alem de ~450 m o planar ja
// esta no fade do config (fadeStartM 260) e a textura distorcida nao
// resolve silhueta distante; frustum corta o resto da cidade do
// passe sem tocar a vista principal.
export const REFLECTION_FAR_M = 450;

// Marca um objeto (e filhos) fora do reflexo via layer dedicada.
// Quem chama precisa habilitar a layer na camera principal, senao o
// objeto some tambem da vista normal — por isso `camera` opcional
// ja habilita aqui. Raycast padrao (layer 0) deixa de acertar o
// objeto: nao marcar o que precisa de clique/colisao por raycast.
export function markExcludedFromReflection(object, opcoes) {
  const camera = campo(opcoes, 'camera', null);
  if (!object || (typeof object !== 'object' && typeof object !== 'function')) return 0;
  let marked = 0;
  const visit = (o) => {
    const layers = lerCampoEspuma(o, 'layers');
    const set = lerCampoEspuma(layers, 'set');
    try {
      if (typeof set === 'function') { set.call(layers, REFLECTION_EXCLUDED_LAYER); marked++; }
    } catch { /* objeto ilegível vale não marcado, vizinho segue */ }
  };
  const traverse = lerCampoEspuma(object, 'traverse');
  let visitou = false;
  if (typeof traverse === 'function') {
    try { traverse.call(object, visit); visitou = true; } catch { visitou = marked > 0; }
  }
  if (!visitou) visit(object);
  const camLayers = lerCampoEspuma(camera, 'layers');
  const enable = lerCampoEspuma(camLayers, 'enable');
  try {
    if (typeof enable === 'function') enable.call(camLayers, REFLECTION_EXCLUDED_LAYER);
  } catch { /* câmera ilegível não desfaz a marcação */ }
  return marked;
}

const FRAGMENT_ANCHOR = 'uniform vec3 uSunColor;';
const REFLECTED_ANCHOR = '  vec3 reflected = ceuGradiente;';

// Constantes de filtragem formatadas p/ GLSL (float sempre com ponto).
const glslFloat = (v) => (Number.isInteger(v) ? `${v}.0` : String(v));
const REFLEXO_FILTRO_GLSL = Object.freeze(Object.fromEntries(
  Object.entries(REFLEXO_FILTRO).map(([k, v]) => [k, glslFloat(v)])));

// Alvo planar COM mips (item 5 ⭐): sem mips a amostragem pontual
// cintilava em rasante; gerar mips de 384² a 15 Hz é desprezível e
// o bias por distância/rugosidade vira reflexo molhado. Linear no
// mag p/ não serrilhar de perto.
function criarAlvoReflexo(THREE, size) {
  return new THREE.WebGLRenderTarget(size, size, {
    depthBuffer: true, stencilBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

// Liga os uniforms + amostragem planar no ShaderMaterial de water.js.
// Âncoras conferidas ANTES de mutar: shader diferente = recusa sem
// deixar material meio-patchado. Idempotente.
export function applyPlanarReflection(material, uniforms) {
  // Fotografia da fronteira: campo ilegível vale ausente e recusa
  // sem mutar; o conferido é o usado.
  const fragmentShader = lerCampoEspuma(material, 'fragmentShader');
  const materialUniforms = lerCampoEspuma(material, 'uniforms');
  const userDataBruto = lerCampoEspuma(material, 'userData');
  const ehShader = lerCampoEspuma(material, 'isShaderMaterial');
  if (!ehShader || ehShader === CAMPO_ILEGIVEL_ESPUMA
      || typeof fragmentShader !== 'string'
      || !materialUniforms || materialUniforms === CAMPO_ILEGIVEL_ESPUMA
      || !campo(uniforms, 'uReflectionMap', null)) return false;
  const atribuirUniformes = () => {
    try { Object.assign(materialUniforms, uniforms); return true; } catch { return false; }
  };
  if (campo(userDataBruto, 'boasReflection', false)) {
    // Shader já patchado: quem reaplica assume os uniformes. Sem
    // trocar, controlador recriado no mesmo material (dispose +
    // novo runtime/qualidade) renderizava o passe e declarava
    // força no snapshot, mas o shader seguia lendo os uniformes do
    // controlador descartado — força 0 e textura de alvo disposed:
    // reflexo morto em silêncio pagando o passe planar inteiro.
    return atribuirUniformes();
  }
  if (!fragmentShader.includes(FRAGMENT_ANCHOR)
      || !fragmentShader.includes(REFLECTED_ANCHOR)) return false;
  // Uniformes antes do shader: atribuição que lança recusa sem
  // deixar material meio-patchado.
  if (!atribuirUniformes()) return false;
  const shaderPatchado = fragmentShader
    .replace(FRAGMENT_ANCHOR, `${FRAGMENT_ANCHOR}
uniform sampler2D uReflectionMap;
uniform mat4 uReflectionMatrix;
uniform float uReflectionStrength;
uniform float uReflectionDistortion;`)
    .replace(REFLECTED_ANCHOR, `${REFLECTED_ANCHOR}
  vec4 reflCoord = uReflectionMatrix * vec4(vWorldPos, 1.0);
  vec2 reflUv = reflCoord.xy / max(reflCoord.w, 0.0001);
  // Distorção pelo slope de detalhe (ondas curtas + slope map), não
  // por N.xz: é o detalhe que quebra o espelho. Calma com a
  // distância e bias de mip por distância/rugosidade — constantes
  // de REFLEXO_FILTRO (reflexo-core), espelho de distortReflectionUv
  // /reflectionMipBias testados. texture2D(...,bias): o three r180
  // converte p/ texture() GLSL3, que aceita bias no fragmento.
  float reflDistM = length(cameraPosition - vWorldPos);
  reflUv -= slopeDetalhe * uReflectionDistortion
    / (1.0 + reflDistM / ${REFLEXO_FILTRO_GLSL.alcanceCalmaM});
  float reflValid = step(0.0001, reflCoord.w)
    * step(0.0, reflUv.x) * step(reflUv.x, 1.0)
    * step(0.0, reflUv.y) * step(reflUv.y, 1.0);
  float reflBias = clamp(log2(1.0 + reflDistM / ${REFLEXO_FILTRO_GLSL.alcanceMipM})
    + rugosidade * ${REFLEXO_FILTRO_GLSL.biasPorRugosidade}, 0.0, ${REFLEXO_FILTRO_GLSL.biasMax});
  vec3 planar = texture2D(uReflectionMap, clamp(reflUv, 0.001, 0.999), reflBias).rgb;
  reflected = mix(reflected, planar, reflValid * uReflectionStrength);`);
  // Patch só vale com registro confirmado (mesma régua da espuma):
  // userData não-gravável deixava o shader patchado sem registro e
  // a reaplicação duplicava declaração de uniforme/bloco — GLSL
  // não compila e a água morre. Escrita que não entra (lança ou
  // setter que ignora) desfaz o patch e recusa sem meio-termo.
  if (!escrever(material, 'fragmentShader', shaderPatchado)
      || lerCampoEspuma(material, 'fragmentShader') !== shaderPatchado) {
    escrever(material, 'fragmentShader', fragmentShader);
    return false;
  }
  // Cópia campo a campo protegida: spread cru com chave hostil
  // lançava e apagava as flags dos outros sistemas do userData.
  const userData = {};
  if (userDataBruto && typeof userDataBruto === 'object'
      && userDataBruto !== CAMPO_ILEGIVEL_ESPUMA) {
    let chaves = [];
    try { chaves = Object.keys(userDataBruto); } catch { chaves = []; }
    for (const chave of chaves) {
      const valor = lerCampoEspuma(userDataBruto, chave);
      if (valor !== CAMPO_ILEGIVEL_ESPUMA) userData[chave] = valor;
    }
  }
  if (!escrever(material, 'userData', { ...userData, boasReflection: true })
      || campo(lerCampoEspuma(material, 'userData'), 'boasReflection', false) !== true) {
    escrever(material, 'fragmentShader', fragmentShader);
    return false;
  }
  escrever(material, 'needsUpdate', true);
  return true;
}

// Multiplicação 4x4 em arrays column-major (formato THREE).
function multiply4(a, b) {
  const out = new Array(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}
const BIAS = [0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1];

// Controlador do reflexo planar. update(frame, {cameraY,
// underwaterBlend}) re-renderiza a cena espelhada no alvo conforme a
// qualidade e devolve true se renderizou. Esconde a própria água (e
// hideObjects, ex. halo de espuma) durante o passe e restaura alvo e
// visibilidade mesmo se o render lançar.
export function createPlanarReflection(entrada) {
  const THREE = campo(entrada, 'THREE', null);
  const renderer = campo(entrada, 'renderer', null);
  const scene = campo(entrada, 'scene', null);
  const camera = campo(entrada, 'camera', null);
  const waterMesh = campo(entrada, 'waterMesh', null);
  const hideObjects = listaFoto(campo(entrada, 'hideObjects', []), [])
    .filter((o) => o && (typeof o === 'object' || typeof o === 'function'));
  const waterLevelBruto = campo(entrada, 'waterLevel', 0.35);
  const waterLevel = finito(waterLevelBruto) ? waterLevelBruto : 0.35;
  const quality = campo(entrada, 'quality', 'medium');
  const resolution = campo(entrada, 'resolution', null);
  const excludeLayerBruta = campo(entrada, 'excludeLayer', REFLECTION_EXCLUDED_LAYER);
  const excludeLayer = Number.isInteger(excludeLayerBruta)
    && excludeLayerBruta >= 0 && excludeLayerBruta <= 31
    ? excludeLayerBruta : REFLECTION_EXCLUDED_LAYER;
  const autoExcludeNames = listaFoto(
    campo(entrada, 'autoExcludeNames', REFLECTION_AUTO_EXCLUDE_NAMES),
    REFLECTION_AUTO_EXCLUDE_NAMES).filter((n) => typeof n === 'string');
  // Fotografia validada é a usada (uniformes/força do update).
  const config = fotografarConfigReflexo(
    campo(entrada, 'config', CANDIDATE_WATER_REFLECTION));
  const preset = qualityPreset(quality);
  // Snapshot só declara qualidade do vocabulário: ecoar a crua
  // quebrava o JSON do diagnóstico (BigInt/Symbol) ou inchava com
  // texto gigante do dado. Inválida em texto trunca em 160 (mesma
  // régua do spike do céu); resto vale null declarado.
  const qualityDeclarada = preset ? quality
    : (typeof quality === 'string' ? quality.slice(0, 160) : null);
  const desligado = () => ({
    enabled: false, uniforms: null,
    update: () => false, dispose: () => {}, setResolution: () => false, setUpdateHz: () => false,
    snapshot: { enabled: false, quality: qualityDeclarada, resolution: 0, renders: 0, skipped: 0, skippedTopDown: 0, skippedGate: 0, updateHz: 0, gateAccMs: 0, viewFactor: 1, excludedLayer: excludeLayer, excludedObjects: 0 },
  });
  const waterMaterial = lerCampoEspuma(waterMesh, 'material');
  const valid = Boolean(
    typeof lerCampoEspuma(THREE, 'WebGLRenderTarget') === 'function'
    && typeof lerCampoEspuma(THREE, 'Matrix4') === 'function'
    && typeof lerCampoEspuma(renderer, 'render') === 'function'
    && typeof lerCampoEspuma(renderer, 'setRenderTarget') === 'function'
    && scene && scene !== CAMPO_ILEGIVEL_ESPUMA
    && typeof lerCampoEspuma(camera, 'clone') === 'function'
    && lerCampoEspuma(camera, 'position')
    && lerCampoEspuma(camera, 'position') !== CAMPO_ILEGIVEL_ESPUMA
    && waterMaterial && waterMaterial !== CAMPO_ILEGIVEL_ESPUMA
    && preset?.planar
    && config && validateWaterReflection(config).ok);
  if (!valid) return desligado();

  // Resolucao do alvo: preset, com override validado (A/B 512x384
  // na rodada 10 sem trocar de qualidade/gate).
  const validResolution = (px) => Number.isInteger(px) && px >= 64 && px <= 2048;
  let size = validResolution(resolution) ? resolution : preset.resolution;
  let target = null;
  let virtualCamera = null;
  let textureMatrix = null;
  try {
    target = criarAlvoReflexo(THREE, size);
    virtualCamera = camera.clone();
    // Camera virtual so na layer 0: clone herdaria a layer de exclusao
    // se a camera principal a tiver habilitada, e o detalhe marcado
    // voltaria ao passe.
    const vcLayers = lerCampoEspuma(virtualCamera, 'layers');
    const vcSet = lerCampoEspuma(vcLayers, 'set');
    if (typeof vcSet === 'function') vcSet.call(vcLayers, 0);
    if (excludeLayer !== 0) {
      const vcDisable = lerCampoEspuma(vcLayers, 'disable');
      if (typeof vcDisable === 'function') vcDisable.call(vcLayers, excludeLayer);
    }
    const Matrix4 = lerCampoEspuma(THREE, 'Matrix4');
    textureMatrix = new Matrix4();
  } catch {
    // Setup ilegível = desligado declarado, sem reflexo fingido.
    try { target?.dispose?.(); } catch { /* já desligado */ }
    return desligado();
  }
  const uniforms = {
    uReflectionMap: { value: lerCampoEspuma(target, 'texture') },
    uReflectionMatrix: { value: textureMatrix },
    uReflectionStrength: { value: 0 }, // só liga após o 1º passe real
    uReflectionDistortion: { value: config.distortion },
  };
  const applied = applyPlanarReflection(waterMaterial, uniforms);
  let renders = 0;
  let skipped = 0;
  let skippedTopDown = 0;
  let skippedGate = 0;
  let viewFactor = 1;
  let disposed = false;
  let excludedObjects = 0;
  // Gate por tempo (lane 5 r8/r10): o runtime chama update() em cada
  // substep de 1/60; sem gate temporal o passe saía várias vezes por
  // frame exibido. Acumulador nasce cheio p/ o 1º render ser imediato.
  // Hz efetivo do gate: nasce o do preset; qualidade adaptativa
  // (rodada 11) troca via setUpdateHz sem recriar o controlador.
  let effectiveHz = preset.updateHz;
  let gateAccS = effectiveHz > 0 ? 1 / effectiveHz : 0;
  const capGateAcc = (dt) => {
    if (typeof dt === 'number' && Number.isFinite(dt) && dt > 0 && effectiveHz > 0) {
      gateAccS = Math.min(gateAccS + dt, 1 / effectiveHz);
    }
  };
  // Dono atual do material: os uniformes DESTE controlador são os
  // que o shader lê. Outro controlador reaplicado no mesmo material
  // assume a posse (applyPlanarReflection troca os uniformes);
  // este aqui vira desligado declarado — não renderiza passe que
  // ninguém amostra nem declara força que o shader não vê.
  const donoAtual = () => applied
    && campo(campo(waterMaterial, 'uniforms', null), 'uReflectionMap', null)
      === uniforms.uReflectionMap;

  function update(frame = 0, opcoes) {
    const posicaoCamera = lerCampoEspuma(camera, 'position');
    const cameraY = campo(opcoes, 'cameraY',
      campo(posicaoCamera, 'y', undefined));
    const underwaterBlend = campo(opcoes, 'underwaterBlend', 0);
    const viewCos = campo(opcoes, 'viewCos', null);
    const dt = campo(opcoes, 'dt', null);
    // Dispose é terminal: update enfileirado depois dele não pode
    // religar a força sobre o alvo já descartado (o ramo abaixo
    // restaura strength de renders>0 antes do check de disposed).
    if (disposed) {
      uniforms.uReflectionStrength.value = 0;
      skipped++;
      return false;
    }
    if (!donoAtual()) {
      uniforms.uReflectionStrength.value = 0;
      skipped++;
      return false;
    }
    // Top-down: reflexo vale ~2% da cor (Fresnel de cima) e o passe
    // dobra os draw calls — pula o passe e zera a força (textura
    // velha com matriz velha não pode ser amostrada). No fade entre
    // modos a força acompanha o fator, sem pop. O gate acumula até o
    // teto (sem consumir o due) p/ voltar da vista de cima já com
    // render fresco, não com textura velha.
    viewFactor = reflectionViewFactor(viewCos);
    if (viewFactor <= 0) {
      uniforms.uReflectionStrength.value = 0;
      capGateAcc(dt);
      skipped++;
      skippedTopDown++;
      return false;
    }
    if (renders > 0) uniforms.uReflectionStrength.value = config.strength * viewFactor;
    // Com dt, quem manda é o gate por tempo (frame=0 neutraliza a
    // paridade legada); sem dt, comportamento anterior por frame.
    const comDt = typeof dt === 'number' && Number.isFinite(dt);
    if (disposed || !applied
        || !shouldRenderReflection({ frame: comDt ? 0 : frame, quality, cameraY, waterLevel, underwaterBlend, viewCos })) {
      capGateAcc(dt);
      skipped++;
      return false;
    }
    if (comDt) {
      const gate = stepReflectionTimeGate(gateAccS, dt, { planar: preset.planar, updateHz: effectiveHz });
      gateAccS = gate.accS;
      if (!gate.due) {
        skipped++;
        skippedGate++;
        return false;
      }
    }
    // Câmera espelhada: posição/olhar/up refletidos no plano da água.
    // Fotografia da câmera: campo ilegível vale o padrão declarado
    // dele; sem posição provada não renderiza passe fingido.
    const posBruta = lerCampoEspuma(camera, 'position');
    const pos = {
      x: campo(posBruta, 'x', NaN), y: campo(posBruta, 'y', NaN),
      z: campo(posBruta, 'z', NaN),
    };
    if (!finito(pos.x) || !finito(pos.y) || !finito(pos.z)) {
      uniforms.uReflectionStrength.value = 0;
      skipped++;
      return false;
    }
    // getWorldDirection real do Three chama target.set(...).normalize():
    // alvo precisa ser Vector3 de verdade (objeto puro quebrava o animate
    // a cada frame com ?water=1). Fallback puro mantem a mesma interface.
    const Vector3 = lerCampoEspuma(THREE, 'Vector3');
    let forward = {
      x: 0, y: 0, z: -1,
      set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
      normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; },
    };
    try {
      if (typeof Vector3 === 'function') forward = new Vector3(0, 0, -1);
    } catch { /* segue o fallback puro */ }
    const getWorldDirection = lerCampoEspuma(camera, 'getWorldDirection');
    try {
      if (typeof getWorldDirection === 'function') {
        getWorldDirection.call(camera, forward);
      }
    } catch { /* direção ilegível vale o padrão (0,0,-1) abaixo */ }
    const dir = {
      x: campo(forward, 'x', NaN), y: campo(forward, 'y', NaN),
      z: campo(forward, 'z', NaN),
    };
    if (!finito(dir.x) || !finito(dir.y) || !finito(dir.z)) {
      dir.x = 0; dir.y = 0; dir.z = -1;
    }
    const mirrorY = (y) => 2 * waterLevel - y;
    const upBruto = lerCampoEspuma(camera, 'up');
    const up = {
      x: campo(upBruto, 'x', 0), y: campo(upBruto, 'y', 1),
      z: campo(upBruto, 'z', 0),
    };
    if (!finito(up.x) || !finito(up.y) || !finito(up.z)) {
      up.x = 0; up.y = 1; up.z = 0;
    }
    let view = null;
    let proj = null;
    try {
      virtualCamera.position.set(pos.x, mirrorY(pos.y), pos.z);
      virtualCamera.up.set(up.x, -up.y, up.z);
      for (const chave of ['fov', 'aspect', 'near']) {
        const valor = campo(camera, chave, null);
        if (finito(valor)) escrever(virtualCamera, chave, valor);
      }
      const far = campo(camera, 'far', null);
      escrever(virtualCamera, 'far',
        Math.min(finito(far) && far > 0 ? far : REFLECTION_FAR_M, REFLECTION_FAR_M));
      virtualCamera.lookAt(pos.x + dir.x, mirrorY(pos.y + dir.y), pos.z + dir.z);
      virtualCamera.updateProjectionMatrix();
      virtualCamera.updateMatrixWorld();
      virtualCamera.matrixWorldInverse.copy(virtualCamera.matrixWorld).invert();
      view = virtualCamera.matrixWorldInverse.elements;
      proj = virtualCamera.projectionMatrix.elements;
    } catch {
      uniforms.uReflectionStrength.value = 0;
      skipped++;
      return false;
    }

    // Clipping oblíquo: plano y=waterLevel em espaço de vista da
    // câmera espelhada (normal (0,1,0), d = waterLevel - pos.y).
    const viewFoto = Array.from({ length: 16 }, (_, i) => lerCampoEspuma(view, i));
    const projFoto = Array.from({ length: 16 }, (_, i) => lerCampoEspuma(proj, i));
    if (!viewFoto.every(finito) || !projFoto.every(finito)) {
      uniforms.uReflectionStrength.value = 0;
      skipped++;
      return false;
    }
    const clip = [viewFoto[4], viewFoto[5], viewFoto[6], waterLevel - pos.y];
    const q = [
      (Math.sign(clip[0]) + projFoto[8]) / projFoto[0],
      (Math.sign(clip[1]) + projFoto[9]) / projFoto[5],
      -1,
      (1 + projFoto[10]) / projFoto[14],
    ];
    const scale = 2 / (clip[0] * q[0] + clip[1] * q[1] + clip[2] * q[2] + clip[3] * q[3]);
    projFoto[2] = clip[0] * scale;
    projFoto[6] = clip[1] * scale;
    projFoto[10] = clip[2] * scale + 1;
    projFoto[14] = clip[3] * scale;
    try {
      proj[2] = projFoto[2]; proj[6] = projFoto[6];
      proj[10] = projFoto[10]; proj[14] = projFoto[14];
    } catch {
      uniforms.uReflectionStrength.value = 0;
      skipped++;
      return false;
    }

    // Matriz projetiva: bias * projeção * vista (amostra por vWorldPos).
    const m = multiply4(BIAS, multiply4(projFoto, viewFoto));
    try {
      textureMatrix.set(
        m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13],
        m[2], m[6], m[10], m[14], m[3], m[7], m[11], m[15],
      );
    } catch {
      uniforms.uReflectionStrength.value = 0;
      skipped++;
      return false;
    }

    // Auto-exclusao por nome/userData: varredura so no passe devido
    // (15 Hz), nao por frame. Objeto ja invisivel nao entra na lista
    // (restaurar nao pode ressuscitar o que estava oculto).
    const autoHidden = [];
    const traverse = lerCampoEspuma(scene, 'traverse');
    if (typeof traverse === 'function' && autoExcludeNames.length) {
      const names = new Set([...autoExcludeNames, ...REFLECTION_AUTO_EXCLUDE_ROOTS]);
      // Nome de detalhe vale em qualquer material do mesh: em
      // multi-material (array/grupos do GLB) `material?.name` é
      // undefined e a janela/vidro do grupo entrava no passe planar,
      // enquanto o mesmo par com material único era excluído. Só
      // texto de verdade entra no padrão (nome objeto lançava no
      // template e derrubava o update inteiro). Campo ilegível vale
      // ausente: objeto sem prova de detalhe segue no passe e o são
      // ao lado segue excluído.
      const texto = (v) => (typeof v === 'string' ? v : '');
      const detalhe = (nome, materialBruto) => {
        const materiais = Array.isArray(materialBruto)
          ? listaFoto(materialBruto, []) : [materialBruto];
        return REFLECTION_AUTO_EXCLUDE_PATTERN.test(
          [nome, ...materiais.map((m) => texto(campo(m, 'name', '')))].join(' | '));
      };
      try {
        traverse.call(scene, (o) => {
          if (!o || o === waterMesh) return;
          if (campo(o, 'visible', true) === false) return;
          const nome = texto(campo(o, 'name', ''));
          const semReflexo = campo(campo(o, 'userData', null), 'boasSemReflexo', false);
          if (names.has(nome) || semReflexo
            || detalhe(nome, lerCampoEspuma(o, 'material'))) autoHidden.push(o);
        });
      } catch { /* varredura ilegível vale o já coletado */ }
    }
    excludedObjects = autoHidden.length;
    const hidden = [waterMesh, ...hideObjects, ...autoHidden].filter(Boolean);
    const visibility = hidden.map((o) => campo(o, 'visible', true));
    const getRenderTarget = lerCampoEspuma(renderer, 'getRenderTarget');
    let previousTarget = null;
    try {
      if (typeof getRenderTarget === 'function') {
        previousTarget = getRenderTarget.call(renderer) ?? null;
      }
    } catch { previousTarget = null; }
    const setRenderTarget = lerCampoEspuma(renderer, 'setRenderTarget');
    const render = lerCampoEspuma(renderer, 'render');
    try {
      hidden.forEach((o) => { escrever(o, 'visible', false); });
      setRenderTarget.call(renderer, target);
      render.call(renderer, scene, virtualCamera);
    } catch {
      // Passe que lança (contexto perdido/driver) não derruba o
      // frame do runtime a cada gate devido nem segue amostrando
      // a textura velha com força cheia: falha declarada como os
      // demais ramos (força 0, skipped contado, retorno false).
      // O próximo passe devido tenta de novo — recuperação do
      // contexto religa sem recriar o controlador, em qualquer
      // tier (GTX 750 é piso, não teto).
      uniforms.uReflectionStrength.value = 0;
      skipped++;
      return false;
    } finally {
      try { setRenderTarget.call(renderer, previousTarget); } catch { /* restaura o que der */ }
      hidden.forEach((o, i) => { escrever(o, 'visible', visibility[i]); });
    }
    uniforms.uReflectionStrength.value = config.strength * viewFactor;
    renders++;
    return true;
  }

  return {
    get enabled() { return donoAtual() && !disposed; },
    uniforms,
    update,
    // Troca a resolucao do alvo sem recriar o controlador (A/B
    // visual e qualidade adaptativa). Invalida = recusa sem tocar.
    // Gate adaptativo: Hz valido 1..60; trocar p/ mais lento nao
    // rende rajada (acumulador limitado ao novo intervalo).
    setUpdateHz(hz) {
      if (disposed || typeof hz !== 'number' || !Number.isFinite(hz)
          || hz < 1 || hz > 60 || hz === effectiveHz) return false;
      effectiveHz = hz;
      gateAccS = Math.min(gateAccS, 1 / effectiveHz);
      return true;
    },
    setResolution(px) {
      if (disposed || !validResolution(px) || px === size) return false;
      let next = null;
      try { next = criarAlvoReflexo(THREE, px); } catch { return false; }
      try { target?.dispose?.(); } catch { /* alvo novo já vale */ }
      target = next;
      size = px;
      uniforms.uReflectionMap.value = lerCampoEspuma(target, 'texture');
      return true;
    },
    dispose() {
      disposed = true;
      uniforms.uReflectionStrength.value = 0;
      try { target?.dispose?.(); } catch { /* dispose é terminal */ }
    },
    get snapshot() {
      return {
        enabled: donoAtual() && !disposed, quality: qualityDeclarada, resolution: size,
        updateEvery: preset.updateEvery, updateHz: effectiveHz, presetUpdateHz: preset.updateHz,
        gateAccMs: Math.round(gateAccS * 1000),
        renders, skipped, skippedTopDown, skippedGate,
        excludedLayer: excludeLayer, excludedObjects, farReflexoM: REFLECTION_FAR_M,
        viewFactor, strength: uniforms.uReflectionStrength.value, mips: true,
      };
    },
  };
}
