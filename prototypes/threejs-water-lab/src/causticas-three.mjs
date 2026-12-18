// Bay of All Saints — caústicas + cais molhado: adaptador Three.js
// (duck-typed, sem importar 'three': material/uniforms são objetos
// planos, testável em Node). Água item 4 ⭐.
//
// Injeta via onBeforeCompile em material padrão (MeshStandard/Lambert/
// Phong), no MESMO passe do material (zero draw call/passe novo):
// - color_fragment: banda molhada escurece o albedo logo acima da
//   linha d'água (crista do swash viajando pela parede do cais);
// - roughnessmap_fragment (só Standard): molhado baixa a rugosidade
//   (brilho de céu/sol na parede) — Lambert/Phong ficam só no albedo;
// - emissivemap_fragment: caústica só abaixo do nível, mascarada pela
//   normal (parede vertical não recebe a rede do fundo) e com o padrão
//   deslocado ao longo da direção do sol projetada.
// A distância à margem vem do campo-costa fundido (item 3: canal R da
// textura RG8, mesmo teto de 60 m) — não há mais campo R8 próprio das
// caústicas. Sem campo, caústica segue só por profundidade e a banda
// molhada só por altura, declarado no snapshot. Não cria plano overlay
// (z-fighting com o fundo) e não toca a superfície da água.
import {
  CANDIDATE_CAUSTICS, CAUSTICS_RASO_CHEIO_M, CAUSTICS_RASO_ZERO_M,
  causticsIntensity, causticsQuality,
  fotografarConfigCausticas, validateCaustics,
} from './causticas-core.mjs';
import {
  CAMPO_ILEGIVEL_ESPUMA, chaveProgramaAnterior, lerCampoEspuma,
} from './espuma-margem.mjs';

// Leitura/escrita protegidas (mesma régua da espuma): getter hostil
// em opções/material/uniforme derrubava apply/controlador inteiros e
// config mutante trocava scale/approved entre validar e usar.
const campoOpcoes = (obj, chave, padrao) => {
  const valor = lerCampoEspuma(obj, chave);
  return valor === undefined || valor === CAMPO_ILEGIVEL_ESPUMA
    ? padrao : valor;
};
const escrever = (obj, chave, valor) => {
  try { obj[chave] = valor; return true; } catch { return false; }
};
import { estadoCeu } from './ceu-core.mjs';
import { campoCostaValido } from './campo-costa-core.mjs';

// GLSL espelha o núcleo (causticPattern/fatorMolhado/
// fatorNormalCaustica/deslocamentoSolCaustica): CPU é a referência do
// contrato, GPU é a apresentação. 1 oitava em low (define
// BOAS_CAUSTICS_OCTAVES=1), 2 nas demais. Constantes do item 4 vêm por
// uniforme do candidato validado — dado do mundo pode recalibrar sem
// recompilar com número novo no código.
export const CAUSTICS_GLSL = /* glsl */`
uniform float uCausticsTime;
uniform float uCausticsWetTime;
uniform float uCausticsStrength;
uniform float uCausticsScale;
uniform float uCausticsWaterLevel;
uniform float uCausticsMaxDepth;
uniform float uCausticsTurbidity;
uniform vec3 uCausticsColor;
uniform vec3 uCausticsSunDir; // unitário, PARA o sol (SSOT ceu-core)
// Campo-costa fundido (campo-costa-core): R = shoreDist/capDist,
// G = profundidade (a água usa; aqui só o R). Enabled=0 (sem dado/
// textura) = sem máscara de margem, declarado no snapshot.
uniform sampler2D uCausticsCampoMap;
uniform vec4 uCausticsCampoBounds; // minX, minZ, 1/largura, 1/profundidade
uniform vec2 uCausticsShoreBand;   // interno, externo (m)
uniform float uCausticsShoreBoost;
uniform float uCausticsCampoCapDist;
uniform float uCausticsCampoEnabled;
// Banda molhada: crista/swash/topo (m), albedo, rugosidade, máscara (m).
uniform vec3 uCausticsWetBand; // crista, ampSwash, topo
uniform float uCausticsWetSwashSpeed;
uniform float uCausticsWetAlbedo;
uniform float uCausticsWetRoughness;
uniform float uCausticsWetShoreMask;
uniform float uCausticsNormalFloor;
uniform vec2 uCausticsSunProj; // fatorRefração, tetoDeslocamento (m)
varying vec3 vBoasWorldPos;
varying vec3 vBoasWorldNormal;

// -1 = sem campo (sem dado): chamador não inventa margem.
float boasShoreDist(vec3 worldPos) {
  if (uCausticsCampoEnabled < 0.5) return -1.0;
  vec2 uv = (worldPos.xz - uCausticsCampoBounds.xy) * uCausticsCampoBounds.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) {
    return uCausticsCampoCapDist; // fora do campo = longe por construção
  }
  return texture2D(uCausticsCampoMap, uv).r * uCausticsCampoCapDist;
}

// Espelho de fatorMolhado() do núcleo.
float boasFatorMolhado(vec3 worldPos, float shoreDist) {
  float altura = worldPos.y - uCausticsWaterLevel;
  if (altura >= uCausticsWetBand.z || altura <= -3.0) return 0.0;
  float crista = uCausticsWetBand.x + uCausticsWetBand.y
    * sin(uCausticsWetTime * uCausticsWetSwashSpeed
      + (worldPos.x + worldPos.z) * 0.08);
  float fator = 1.0 - smoothstep(crista, crista + 0.18, altura);
  if (altura < -1.2) fator *= 1.0 - smoothstep(1.2, 3.0, -altura);
  if (shoreDist >= 0.0) {
    float metade = uCausticsWetShoreMask * 0.5;
    fator *= 1.0 - smoothstep(metade, uCausticsWetShoreMask, shoreDist);
  }
  return clamp(fator, 0.0, 1.0);
}

float boasCausticLayer(vec2 xz, float s, float t) {
  vec2 uv = xz * s;
  uv.x += sin(uv.y * 1.7 + t * 0.7) * 0.35;
  uv.y += cos(uv.x * 1.5 - t * 0.6) * 0.35;
  float a = sin(uv.x * 3.1 + sin(uv.y * 2.3 + t));
  float b = sin(uv.y * 2.7 + cos(uv.x * 2.9 - t * 0.8));
  float c = sin((uv.x + uv.y) * 1.9 - t * 0.5);
  float field = (a + b + c) / 3.0;
  return pow(1.0 - abs(field), 6.0);
}

float boasCaustics(vec3 worldPos, vec3 worldNormal, float shoreDist) {
  float depth = uCausticsWaterLevel - worldPos.y;
  // Máscara de raso já é zero a ${CAUSTICS_RASO_ZERO_M.toFixed(1)} m: sair antes do padrão
  // (2 oitavas de senos) em vez de calcular p/ multiplicar por zero.
  if (depth <= 0.0 || depth > uCausticsMaxDepth
    || depth >= ${CAUSTICS_RASO_ZERO_M.toFixed(1)} || uCausticsStrength <= 0.0) return 0.0;
  // Máscara por normal: parede vertical só o piso, face p/ baixo zero.
  float ny = normalize(worldNormal).y;
  if (ny <= -0.2) return 0.0;
  float normalFactor = uCausticsNormalFloor
    + (1.0 - uCausticsNormalFloor) * smoothstep(0.0, 1.0, clamp(ny, 0.0, 1.0));
  float shoreFactor = 1.0;
  if (shoreDist >= 0.0) {
    // Longe da margem nem calcula o padrão (2 oitavas de senos):
    // fundo longe é fundo, a atenuação por profundidade já apagava.
    if (shoreDist >= uCausticsShoreBand.y) return 0.0;
    shoreFactor = uCausticsShoreBoost
      * (1.0 - smoothstep(uCausticsShoreBand.x, uCausticsShoreBand.y, shoreDist));
  }
  // Padrão deslocado ao longo do sol: a luz entrou na superfície
  // deslocada do ponto do fundo (espelho de deslocamentoSolCaustica).
  vec2 padraoXZ = worldPos.xz;
  if (uCausticsSunDir.y > 0.05) {
    vec2 desloc = uCausticsSunDir.xz
      * (depth * uCausticsSunProj.x / uCausticsSunDir.y);
    float mag = length(desloc);
    if (mag > uCausticsSunProj.y && mag > 0.0) {
      desloc *= uCausticsSunProj.y / mag;
    }
    padraoXZ += desloc;
  }
  float shoreFade = smoothstep(0.0, 0.15, depth);
  // Máscara de raso (item 7): some entre 2,5 e 3,5 m de fundo.
  float mascaraRaso = 1.0 - smoothstep(${CAUSTICS_RASO_CHEIO_M.toFixed(1)}, ${CAUSTICS_RASO_ZERO_M.toFixed(1)}, depth);
  float attenuation = exp(-depth * (0.22 + uCausticsTurbidity));
  float p = boasCausticLayer(padraoXZ, uCausticsScale, uCausticsTime) * 0.75;
  #if BOAS_CAUSTICS_OCTAVES > 1
    p += boasCausticLayer(padraoXZ, uCausticsScale * 2.3, uCausticsTime * 1.3 + 1.7) * 0.45;
  #endif
  return clamp(p, 0.0, 1.0) * shoreFade * mascaraRaso * attenuation
    * uCausticsStrength * shoreFactor * normalFactor;
}
`;

const num = (config, campo) => (Number.isFinite(config?.[campo])
  ? config[campo] : CANDIDATE_CAUSTICS[campo]);
// Nível inválido (NaN/Infinity/coagido) ia cru p/ o uniforme e o
// depth/banda molhada do GLSL devolviam NaN — mesma régua da espuma:
// sem prova de nível, vale o padrão declarado. Finito absurdo idem:
// 1e308 vira Infinity no float32 do uniforme (depth infinito apaga
// caústica e banda molhada). Mesmo domínio do nível da água
// (water.js/causticas-fundo: -10..10 m).
const nivelValido = (v) => (typeof v === 'number' && Number.isFinite(v)
  && v >= -10 && v <= 10 ? v : 0.35);
const vec3 = (v) => ({ x: v[0], y: v[1], z: v[2] });

// Direção padrão do sol = SSOT do ceu-core (dia, hora padrão), nunca
// vetor inventado aqui; update({direcaoSol}) sobrescreve por frame.
function direcaoSolPadrao() {
  const d = estadoCeu().direcaoSol;
  return Array.isArray(d) && d.length === 3 ? d : [0, 1, 0];
}

// Campo só entra na mesma régua única da água/amostra/textura
// (campoCostaValido): bounds/textura crus ativavam a máscara com
// inverso Infinity, cap NaN e snapshot absurdo. Sem textura o
// campo válido segue declarado no snapshot, só não mascara.
function campoCausticas(coastField) {
  try {
    const valido = campoCostaValido(coastField);
    const texture = valido ? lerCampoEspuma(coastField, 'texture') : null;
    return { valido, texture: texture === CAMPO_ILEGIVEL_ESPUMA ? null : texture ?? null };
  } catch { return { valido: null, texture: null }; }
}

function makeUniforms(config, waterLevel, coastField = null) {
  const band = Array.isArray(config?.shoreBandM) && config.shoreBandM.length === 2
    ? config.shoreBandM : CANDIDATE_CAUSTICS.shoreBandM;
  const { valido, texture } = campoCausticas(coastField);
  const bounds = valido?.bounds;
  const campoEnabled = Boolean(texture && bounds);
  return {
    uCausticsTime: { value: 0 },
    uCausticsWetTime: { value: 0 },
    uCausticsStrength: { value: 0 },
    uCausticsScale: { value: num(config, 'scale') },
    uCausticsWaterLevel: { value: nivelValido(waterLevel) },
    uCausticsMaxDepth: { value: num(config, 'maxDepthM') },
    uCausticsTurbidity: { value: num(config, 'turbidity') },
    // vec3 singular: {x,y,z} é o que o WebGLUniforms do Three lê.
    uCausticsColor: {
      value: vec3(Array.isArray(config?.color) && config.color.length === 3
        ? config.color : CANDIDATE_CAUSTICS.color),
    },
    uCausticsSunDir: { value: vec3(direcaoSolPadrao()) },
    uCausticsCampoMap: { value: campoEnabled ? texture : null },
    uCausticsCampoBounds: {
      value: bounds
        ? {
          x: bounds.minX, y: bounds.minZ,
          z: 1 / (bounds.maxX - bounds.minX), w: 1 / (bounds.maxZ - bounds.minZ),
        }
        : { x: 0, y: 0, z: 0, w: 0 },
    },
    uCausticsShoreBand: { value: { x: band[0], y: band[1] } },
    uCausticsShoreBoost: { value: num(config, 'shoreBoost') },
    uCausticsCampoCapDist: { value: valido?.capDistM ?? 60 },
    uCausticsCampoEnabled: { value: campoEnabled ? 1 : 0 },
    uCausticsWetBand: {
      value: {
        x: num(config, 'wetCrestM'), y: num(config, 'wetSwashAmpM'),
        z: num(config, 'wetTopM'),
      },
    },
    uCausticsWetSwashSpeed: { value: num(config, 'wetSwashSpeed') },
    uCausticsWetAlbedo: { value: num(config, 'wetAlbedoFactor') },
    uCausticsWetRoughness: { value: num(config, 'wetRoughness') },
    uCausticsWetShoreMask: { value: num(config, 'wetShoreMaskM') },
    uCausticsNormalFloor: { value: num(config, 'normalFloor') },
    uCausticsSunProj: {
      value: { x: num(config, 'sunRefraction'), y: num(config, 'sunOffsetCapM') },
    },
  };
}

function campoSnapshot(coastField, uniforms) {
  const { valido } = campoCausticas(coastField);
  return valido
    ? {
      enabled: uniforms.uCausticsCampoEnabled.value === 1,
      segments: valido.segmentCount,
      width: valido.width, height: valido.height,
      texelM: valido.texelM,
      capDistM: valido.capDistM,
      hasDepth: valido.hasDepth,
    }
    : {
      enabled: false, segments: 0, width: 0, height: 0,
      texelM: null, capDistM: null, hasDepth: false,
    };
}

// Aplica num material. Idempotente; preserva onBeforeCompile anterior.
// quality 'off' não injeta nada (zero custo, zero recompilação) — nem
// a banda molhada: desligar caústica desliga o pacote do item 4.
export function applyCaustics(material, opcoes) {
  const configBruta = campoOpcoes(opcoes, 'config', CANDIDATE_CAUSTICS);
  const waterLevel = campoOpcoes(opcoes, 'waterLevel', 0.35);
  const quality = campoOpcoes(opcoes, 'quality', 'medium');
  const coastField = campoOpcoes(opcoes, 'coastField', null);
  // Qualidade fora do vocabulário = 'off' (SSOT causticsQuality):
  // não injeta nem muta o material — antes injetava com força 0 e a
  // banda molhada seguia ativa no albedo/rugosidade.
  const q = causticsQuality(quality);
  if (!material || typeof material !== 'object' || q === 'off') return material;
  const userDataBruto = lerCampoEspuma(material, 'userData');
  if (userDataBruto === CAMPO_ILEGIVEL_ESPUMA) return material;
  const registroExistente = lerCampoEspuma(userDataBruto, 'boasCaustics');
  if (registroExistente === CAMPO_ILEGIVEL_ESPUMA
    || registroExistente) return material;
  // Callback/chave/defines anteriores ilegíveis não viram padrão
  // inócuo (mesma régua do fog direcional): injetar por cima
  // perdia o callback de quem chamou sem declaração — e, com
  // getter que lança na releitura, o registro era desfeito com a
  // injeção já instalada, então reaplicar envolvia de novo e
  // duplicava varying/declaração GLSL. Sem prova do anterior,
  // material fica intacto.
  const previousBruto = lerCampoEspuma(material, 'onBeforeCompile');
  const prevKeyBruta = lerCampoEspuma(material, 'customProgramCacheKey');
  const definesBrutos = lerCampoEspuma(material, 'defines');
  if (previousBruto === CAMPO_ILEGIVEL_ESPUMA
    || prevKeyBruta === CAMPO_ILEGIVEL_ESPUMA
    || definesBrutos === CAMPO_ILEGIVEL_ESPUMA) return material;
  let defines = {};
  try {
    if (definesBrutos && typeof definesBrutos === 'object') {
      defines = { ...definesBrutos };
    }
  } catch { return material; }
  // Fotografia validada é a usada (uniformes/snapshot).
  const config = fotografarConfigCausticas(configBruta);
  if (!config || !validateCaustics(config).ok) return material; // dado inválido = sem caústica, sem inventar
  const userData = userDataBruto ?? {};
  const uniforms = makeUniforms(config, waterLevel, coastField);
  const campo = campoSnapshot(coastField, uniforms);
  const registro = {
    config, quality: q, uniforms,
    // `shore` é a chave histórica do snapshot (provas leem); o dado é
    // o campo-costa fundido, também exposto como `campoCosta`.
    shore: campo, campoCosta: campo,
    molhado: {
      topM: num(config, 'wetTopM'), crestM: num(config, 'wetCrestM'),
      albedoFactor: num(config, 'wetAlbedoFactor'),
      roughness: num(config, 'wetRoughness'),
      shoreMaskM: num(config, 'wetShoreMaskM'),
    },
  };
  // Registro antes da injeção, confirmado por leitura (mesma régua
  // da espuma de margem): userData congelado com material gravável
  // injetava sem registro, o controlador não contava o material e a
  // reaplicação reinjetava por cima — varying/declaração GLSL
  // duplicados e shader que não compila. Se a injeção não entrar
  // (material congelado), o registro tentado é desfeito e nada finge
  // caústica sem onBeforeCompile novo.
  if (!escrever(userData, 'boasCaustics', registro)
    || lerCampoEspuma(userData, 'boasCaustics') !== registro) {
    return material;
  }
  const desfazerRegistro = () => {
    try { delete userData.boasCaustics; } catch { /* tenta abaixo */ }
    if (lerCampoEspuma(userData, 'boasCaustics')) {
      escrever(userData, 'boasCaustics', undefined);
    }
  };
  if (!userDataBruto && !escrever(material, 'userData', userData)) {
    desfazerRegistro();
    return material;
  }
  const previous = typeof previousBruto === 'function' ? previousBruto : null;
  const funcaoInjecao = (shader, renderer) => {
    previous?.(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    // transformed NÃO inclui instanceMatrix (o project_vertex só a
    // aplica no mvPosition): fundo/cais instanciado coletado pela
    // mesma régua de desenho calculava profundidade, margem,
    // padrão e banda molhada na origem do mesh, não na instância —
    // mesma régua do fog direcional (ceu-three).
    shader.vertexShader = 'varying vec3 vBoasWorldPos;\nvarying vec3 vBoasWorldNormal;\n'
      + shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\n'
        + '  {\n'
        + '    vec4 boasPos = vec4(transformed, 1.0);\n'
        + '    vec3 boasNormal = normal;\n'
        + '    #ifdef USE_INSTANCING\n'
        + '      boasPos = instanceMatrix * boasPos;\n'
        + '      boasNormal = mat3(instanceMatrix) * boasNormal;\n'
        + '    #endif\n'
        + '    vBoasWorldPos = (modelMatrix * boasPos).xyz;\n'
        // Normal de mundo sem normalMatrix (que é view-space): escala
        // não-uniforme distorce um pouco — máscara suave, declarado.
        + '    vBoasWorldNormal = mat3(modelMatrix) * boasNormal;\n'
        + '  }',
      );
    let fragment = CAUSTICS_GLSL + shader.fragmentShader;
    // Banda molhada no albedo; shoreDist amostrado 1× e reusado na
    // caústica (color_fragment vem antes de roughness/emissive nos
    // shaders Standard/Lambert/Phong do three).
    fragment = fragment.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\n'
      + '  float boasShoreDistV = boasShoreDist(vBoasWorldPos);\n'
      + '  float boasMolhado = boasFatorMolhado(vBoasWorldPos, boasShoreDistV);\n'
      + '  diffuseColor.rgb *= mix(1.0, uCausticsWetAlbedo, boasMolhado);',
    );
    // Rugosidade só onde o chunk existe (Standard); Lambert/Phong
    // seguem só com albedo escurecido + caústica.
    if (fragment.includes('#include <roughnessmap_fragment>')) {
      fragment = fragment.replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n'
        + '  roughnessFactor = mix(roughnessFactor, uCausticsWetRoughness, boasMolhado);',
      );
    }
    fragment = fragment.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n'
      + '  totalEmissiveRadiance += uCausticsColor'
      + ' * boasCaustics(vBoasWorldPos, vBoasWorldNormal, boasShoreDistV);',
    );
    shader.fragmentShader = fragment;
  };
  if (!escrever(material, 'onBeforeCompile', funcaoInjecao)
    || lerCampoEspuma(material, 'onBeforeCompile') !== funcaoInjecao) {
    desfazerRegistro();
    return material;
  }
  escrever(material, 'defines',
    { ...defines, BOAS_CAUSTICS_OCTAVES: q === 'low' ? 1 : 2 });
  // Programa próprio por qualidade/campo: sem isto o Three reusa
  // shader sem a injeção.
  let prevKey = null;
  try {
    prevKey = typeof prevKeyBruta === 'function'
      ? prevKeyBruta.bind(material) : null;
  } catch { prevKey = null; }
  const campoKey = uniforms.uCausticsCampoEnabled.value === 1 ? '-campo' : '';
  escrever(material, 'customProgramCacheKey',
    () => `${chaveProgramaAnterior(prevKey)}|boas-caustics-${q}${campoKey}-molhado`);
  escrever(material, 'needsUpdate', true);
  return material;
}

// Controlador: registra materiais do fundo/cais/casco e atualiza tempo +
// força (sol/blend submerso/qualidade) num lugar só. Snapshot p/ smoke.
// Refcount por material: setor que descarrega (streaming) desregistra sem
// apagar material compartilhado com outro setor ainda carregado; no zero
// a força da caústica é zerada p/ não congelar cintilação num material
// reutilizado (a banda molhada é propriedade do material e fica).
export function createCausticsController(entrada) {
  const configBruta = campoOpcoes(entrada, 'config', CANDIDATE_CAUSTICS);
  const waterLevel = campoOpcoes(entrada, 'waterLevel', 0.35);
  const quality = campoOpcoes(entrada, 'quality', 'medium');
  const coastField = campoOpcoes(entrada, 'coastField', null);
  // Config fotografada uma vez: validar/usar leem o mesmo fato.
  const config = fotografarConfigCausticas(configBruta);
  const materials = new Map(); // material -> refcount
  const q = causticsQuality(quality); // inválida = 'off' declarado no snapshot
  // Config inválida (ex.: null vindo do dado) não lança na criação
  // nem inventa caústica: register não injeta (applyCaustics valida)
  // e o snapshot lê os padrões do candidato, como na espuma.
  const cfgOk = Boolean(config) && validateCaustics(config).ok;
  let state = { enabled: q !== 'off', quality: q, intensity: 0, time: 0 };
  // Força por tier (SSOT TIERS_CEU.causticasRaso): alta cheio,
  // media reduz sem desligar. Nascimento cheio declarado.
  let forcaTier = 1;
  let direcaoSol = direcaoSolPadrao();
  const band = Array.isArray(config?.shoreBandM) && config.shoreBandM.length === 2
    ? config.shoreBandM : CANDIDATE_CAUSTICS.shoreBandM;
  const campo = {
    ...campoSnapshot(coastField, makeUniforms(config, waterLevel, coastField)),
    bandM: [...band], boost: num(config, 'shoreBoost'),
  };
  const molhado = {
    topM: num(config, 'wetTopM'), crestM: num(config, 'wetCrestM'),
    swashAmpM: num(config, 'wetSwashAmpM'),
    albedoFactor: num(config, 'wetAlbedoFactor'),
    roughness: num(config, 'wetRoughness'),
    shoreMaskM: num(config, 'wetShoreMaskM'),
    normalFloor: num(config, 'normalFloor'),
  };
  return {
    register(material) {
      const aplicado = applyCaustics(material,
        { config, waterLevel, quality: q, coastField });
      const registro = lerCampoEspuma(
        lerCampoEspuma(aplicado, 'userData'), 'boasCaustics');
      if (registro && registro !== CAMPO_ILEGIVEL_ESPUMA) {
        materials.set(material, (materials.get(material) ?? 0) + 1);
      }
      return material;
    },
    unregister(material) {
      const refs = materials.get(material) ?? 0;
      if (refs <= 1) {
        materials.delete(material);
        const u = lerCampoEspuma(lerCampoEspuma(
          lerCampoEspuma(material, 'userData'), 'boasCaustics'), 'uniforms');
        const strength = lerCampoEspuma(u, 'uCausticsStrength');
        if (strength && strength !== CAMPO_ILEGIVEL_ESPUMA) {
          escrever(strength, 'value', 0);
        }
      } else {
        materials.set(material, refs - 1);
      }
      return material;
    },
    // depthM de referência (1 m) só p/ força global; fade fino é por pixel.
    // direcaoSol (ceu-core) manda no deslocamento do padrão e, se
    // sunElevationDeg não vier, também na elevação da força.
    // nivelMareM (item 8): banda molhada/caústica sobem com a maré
    // visual da água — mesmo nível, uma fonte (estadoMare).
    update(opcoes) {
      const time = campoOpcoes(opcoes, 'time', 0);
      const sunElevationDeg = campoOpcoes(opcoes, 'sunElevationDeg', null);
      const underwaterBlend = campoOpcoes(opcoes, 'underwaterBlend', 0);
      const dirBruta = campoOpcoes(opcoes, 'direcaoSol', null);
      const nivelMareM = campoOpcoes(opcoes, 'nivelMareM', 0);
      // Direção fotografada por índice: índice hostil/mutante não
      // derruba o update nem troca o vetor entre conferir e usar.
      let dir = null;
      try {
        if (Array.isArray(dirBruta)
          && lerCampoEspuma(dirBruta, 'length') === 3) {
          dir = [0, 1, 2].map((i) => lerCampoEspuma(dirBruta, i));
        }
      } catch { dir = null; }
      // Tempo inválido = 0 (fase média): NaN/Infinity/coagido nos
      // uniformes envenenava padrão e banda molhada no shader, com
      // força > 0 (a intensidade não depende do tempo p/ zerar).
      const t = Number.isFinite(time) ? time : 0;
      const nivel = Number.isFinite(nivelMareM)
        ? Math.min(0.3, Math.max(-0.3, nivelMareM)) : 0;
      if (Array.isArray(dir) && dir.length === 3
        && [0, 1, 2].every((i) => Number.isFinite(dir[i]))) {
        // Normaliza escalando pelo maior componente (só a direção
        // importa): hypot cru de diagonal extrema (1,5e308) virava
        // Infinity e a direção colapsava p/ [0,0,0] — elevação 0,
        // caústica apagada e uniforme nulo; direção minúscula
        // (1e-308) era recusada pelo piso de magnitude. Vetor zero
        // mantém a última direção válida, como nos raios.
        const escala = Math.max(Math.abs(dir[0]), Math.abs(dir[1]), Math.abs(dir[2]));
        if (escala > 0) {
          const [x, y, z] = dir.map((v) => v / escala);
          const mag = Math.hypot(x, y, z);
          direcaoSol = [x / mag, y / mag, z / mag];
        }
      }
      const elevacao = Number.isFinite(sunElevationDeg)
        ? sunElevationDeg
        : Math.asin(Math.min(1, Math.max(-1, direcaoSol[1]))) * 180 / Math.PI;
      const intensity = causticsIntensity({
        depthM: 1, sunElevationDeg: elevacao, underwaterBlend, quality: q, config,
      });
      // Uniform de força carrega sol/blend/qualidade; profundidade real
      // entra no GLSL. Normaliza pela atenuação de 1 m p/ não contar 2x.
      // Config inválida: força/tempo zerados (turbidity/speed NaN
      // viravam strength/tempo NaN nos uniformes).
      const ref = Math.exp(-(0.22 + num(config, 'turbidity'))) * Math.min(1, 1 / 0.15);
      const strength = cfgOk ? intensity * forcaTier / Math.max(ref, 1e-6) : 0;
      // Tempo finito gigante × speed estoura p/ Infinity no float32
      // do uniforme (sin NaN no GLSL, com força > 0): produto fora
      // do float32 vira fase 0, mesma régua da espuma de margem.
      const tempoShader = cfgOk && Number.isFinite(Math.fround(t * config.speed))
        ? t * config.speed : 0;
      const tempoMolhado = Number.isFinite(Math.fround(t)) ? t : 0;
      for (const m of materials.keys()) {
        const u = lerCampoEspuma(lerCampoEspuma(
          lerCampoEspuma(m, 'userData'), 'boasCaustics'), 'uniforms');
        if (!u || u === CAMPO_ILEGIVEL_ESPUMA) continue;
        const gravar = (chave, valor) => {
          const uniforme = lerCampoEspuma(u, chave);
          if (uniforme && uniforme !== CAMPO_ILEGIVEL_ESPUMA) {
            escrever(uniforme, 'value', valor);
          }
        };
        gravar('uCausticsTime', tempoShader);
        gravar('uCausticsWetTime', tempoMolhado);
        gravar('uCausticsStrength', strength);
        gravar('uCausticsSunDir', vec3(direcaoSol));
        gravar('uCausticsWaterLevel', nivelValido(waterLevel) + nivel);
      }
      state = { enabled: q !== 'off' && intensity > 0, quality: q, intensity, time: t, nivelMareM: nivel };
      return { ...state };
    },
    // Força 0..1 do tier; fora do domínio não mexe.
    definirForcaTier(forca) {
      if (typeof forca !== 'number' || !Number.isFinite(forca)
        || forca < 0 || forca > 1) return false;
      forcaTier = forca;
      return true;
    },
    get snapshot() {
      // Fotografia também do bandM: spread raso compartilhava o
      // array interno entre shore/campoCosta e o próximo snapshot
      // — mutar o publicado adulterava a banda declarada (999/999)
      // sem tocar uniforme nenhum, divergindo snapshot x shader.
      const fotoCampo = () => ({ ...campo, bandM: [...campo.bandM] });
      return {
        ...state, forcaTier, materials: materials.size,
        shore: fotoCampo(), campoCosta: fotoCampo(),
        molhado: { ...molhado }, direcaoSol: [...direcaoSol],
      };
    },
  };
}
