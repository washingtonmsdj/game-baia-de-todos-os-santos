// Bay of All Saints — caústicas: adaptador Three.js (duck-typed, sem
// importar 'three': material/uniforms são objetos planos, testável em Node).
// Injeta via onBeforeCompile em material padrão (MeshStandard/Lambert):
// soma luz de caústica ao emissive só abaixo do nível da água, com fade
// por profundidade. Não cria plano overlay (z-fighting com o fundo) e não
// toca a superfície da água — caústica mora no fundo/cais/casco submerso.
import { CANDIDATE_CAUSTICS, causticsIntensity, validateCaustics } from './causticas-core.mjs';

// GLSL espelha causticPattern() do núcleo (mesmas constantes): CPU é a
// referência do contrato, GPU é a apresentação. 1 oitava em low (define
// BOAS_CAUSTICS_OCTAVES=1), 2 nas demais.
export const CAUSTICS_GLSL = /* glsl */`
uniform float uCausticsTime;
uniform float uCausticsStrength;
uniform float uCausticsScale;
uniform float uCausticsWaterLevel;
uniform float uCausticsMaxDepth;
uniform float uCausticsTurbidity;
uniform vec3 uCausticsColor;
varying vec3 vBoasWorldPos;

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

float boasCaustics(vec3 worldPos) {
  float depth = uCausticsWaterLevel - worldPos.y;
  if (depth <= 0.0 || depth > uCausticsMaxDepth || uCausticsStrength <= 0.0) return 0.0;
  float shoreFade = smoothstep(0.0, 0.15, depth);
  float attenuation = exp(-depth * (0.22 + uCausticsTurbidity));
  float p = boasCausticLayer(worldPos.xz, uCausticsScale, uCausticsTime) * 0.75;
  #if BOAS_CAUSTICS_OCTAVES > 1
    p += boasCausticLayer(worldPos.xz, uCausticsScale * 2.3, uCausticsTime * 1.3 + 1.7) * 0.45;
  #endif
  return clamp(p, 0.0, 1.0) * shoreFade * attenuation * uCausticsStrength;
}
`;

function makeUniforms(config, waterLevel) {
  return {
    uCausticsTime: { value: 0 },
    uCausticsStrength: { value: 0 },
    uCausticsScale: { value: config.scale },
    uCausticsWaterLevel: { value: waterLevel },
    uCausticsMaxDepth: { value: config.maxDepthM },
    uCausticsTurbidity: { value: config.turbidity },
    // vec3 singular: {x,y,z} é o que o WebGLUniforms do Three lê.
    uCausticsColor: { value: { x: config.color[0], y: config.color[1], z: config.color[2] } },
  };
}

// Aplica num material. Idempotente; preserva onBeforeCompile anterior.
// quality 'off' não injeta nada (zero custo, zero recompilação).
export function applyCaustics(material, { config = CANDIDATE_CAUSTICS, waterLevel = 0.35, quality = 'medium' } = {}) {
  if (!material || quality === 'off' || material.userData?.boasCaustics) return material;
  if (!validateCaustics(config).ok) return material; // dado inválido = sem caústica, sem inventar
  material.userData = material.userData ?? {};
  const uniforms = makeUniforms(config, waterLevel);
  material.userData.boasCaustics = { config, quality, uniforms };
  material.defines = { ...(material.defines ?? {}), BOAS_CAUSTICS_OCTAVES: quality === 'low' ? 1 : 2 };
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec3 vBoasWorldPos;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n  vBoasWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
    shader.fragmentShader = (CAUSTICS_GLSL + shader.fragmentShader).replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n  totalEmissiveRadiance += uCausticsColor * boasCaustics(vBoasWorldPos);',
    );
  };
  // Programa próprio por qualidade: sem isto o Three reusa shader sem a injeção.
  const prevKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => `${prevKey?.() ?? ''}|boas-caustics-${quality}`;
  material.needsUpdate = true;
  return material;
}

// Controlador: registra materiais do fundo/cais/casco e atualiza tempo +
// força (sol/blend submerso/qualidade) num lugar só. Snapshot p/ smoke.
// Refcount por material: setor que descarrega (streaming) desregistra sem
// apagar material compartilhado com outro setor ainda carregado; no zero
// a força é zerada p/ não congelar cintilação num material reutilizado.
export function createCausticsController({ config = CANDIDATE_CAUSTICS, waterLevel = 0.35, quality = 'medium' } = {}) {
  const materials = new Map(); // material -> refcount
  let state = { enabled: quality !== 'off', quality, intensity: 0, time: 0 };
  return {
    register(material) {
      if (applyCaustics(material, { config, waterLevel, quality })?.userData?.boasCaustics) {
        materials.set(material, (materials.get(material) ?? 0) + 1);
      }
      return material;
    },
    unregister(material) {
      const refs = materials.get(material) ?? 0;
      if (refs <= 1) {
        materials.delete(material);
        const u = material?.userData?.boasCaustics?.uniforms;
        if (u) u.uCausticsStrength.value = 0;
      } else {
        materials.set(material, refs - 1);
      }
      return material;
    },
    // depthM de referência (1 m) só p/ força global; fade fino é por pixel.
    update({ time = 0, sunElevationDeg = 55, underwaterBlend = 0 } = {}) {
      const intensity = causticsIntensity({
        depthM: 1, sunElevationDeg, underwaterBlend, quality, config,
      });
      // Uniform de força carrega sol/blend/qualidade; profundidade real
      // entra no GLSL. Normaliza pela atenuação de 1 m p/ não contar 2x.
      const ref = Math.exp(-(0.22 + config.turbidity)) * Math.min(1, 1 / 0.15);
      const strength = intensity / Math.max(ref, 1e-6);
      for (const m of materials.keys()) {
        const u = m.userData.boasCaustics.uniforms;
        u.uCausticsTime.value = time * config.speed;
        u.uCausticsStrength.value = strength;
      }
      state = { enabled: quality !== 'off' && intensity > 0, quality, intensity, time };
      return { ...state };
    },
    get snapshot() { return { ...state, materials: materials.size }; },
  };
}
