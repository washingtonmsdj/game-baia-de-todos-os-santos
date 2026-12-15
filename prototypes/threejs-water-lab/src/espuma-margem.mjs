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
  CANDIDATE_SHORE_FOAM, shoreFoamIntensity, validateShoreFoam,
} from './espuma-core.mjs';

const norm = (text) => String(text ?? '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Só foam/halo/linha costeira. 'water' genérico fica fora de propósito:
// superfície da baía não é margem.
const FOAM_TOKENS = ['foam', 'espuma', 'halo costeiro', 'linha costeira',
  'shore_foam', 'shorefoam', 'margem'];
const hasToken = (text) => FOAM_TOKENS.some((t) => norm(text).includes(t));

// Material que aceita a injeção: padrão do GLB (Standard), Lambert/
// Phong e Basic (halo costuma ser Basic/transparent). ShaderMaterial
// fica fora — shader próprio não tem os chunks que substituímos.
export function materialRecebeEspuma(material) {
  return Boolean(material && (material.isMeshStandardMaterial
    || material.isMeshLambertMaterial || material.isMeshPhongMaterial
    || material.isMeshBasicMaterial));
}

// Coleta materiais únicos de espuma de UM setor carregado. Só
// `water-core` carrega foam oficial; ground/visual nunca (espuma não
// mora no terreno nem na fachada). Traverse só do setor, no loader.
export function collectFoamMaterials(root, entry) {
  const materials = new Set();
  let meshes = 0;
  if (!root?.traverse || entry?.role !== 'water-core') {
    return { materials: [], meshes: 0, sector: entry?.id ?? null, role: entry?.role ?? null };
  }
  root.traverse((object) => {
    if (!object?.isMesh) return;
    const list = Array.isArray(object.material) ? object.material : [object.material];
    let counted = false;
    for (const material of list) {
      if (!materialRecebeEspuma(material)) continue;
      const nome = `${object.name ?? ''} ${material.name ?? ''}`;
      if (!hasToken(nome)) continue;
      materials.add(material);
      counted = true;
    }
    if (counted) meshes++;
  });
  return { materials: [...materials], meshes, sector: entry.id ?? null, role: entry.role };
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

function makeUniforms(config, waterLevel) {
  return {
    uFoamTime: { value: 0 },
    uFoamStrength: { value: 0 },
    uFoamScale: { value: config.scale },
    uFoamWaterLevel: { value: waterLevel },
    uFoamColor: { value: { x: config.color[0], y: config.color[1], z: config.color[2] } },
  };
}

// Aplica num material de foam. Idempotente; preserva onBeforeCompile
// anterior (ex.: caústica, se um dia dividirem material). quality
// 'off' não injeta nada. Halo vira transparente sem escrever depth:
// espuma sobre a água não pode furar o fundo nem o cais no depth.
export function applyShoreFoam(material, {
  config = CANDIDATE_SHORE_FOAM, waterLevel = 0.35, quality = 'medium',
} = {}) {
  if (!material || quality === 'off' || material.userData?.boasShoreFoam) return material;
  if (!validateShoreFoam(config).ok) return material; // dado inválido = sem espuma
  material.userData = material.userData ?? {};
  const uniforms = makeUniforms(config, waterLevel);
  material.userData.boasShoreFoam = { config, quality, uniforms };
  material.transparent = true;
  material.depthWrite = false;
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec3 vBoasFoamWorldPos;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n  vBoasFoamWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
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
  };
  const prevKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => `${prevKey?.() ?? ''}|boas-shore-foam-${quality}`;
  material.needsUpdate = true;
  return material;
}

// Controlador com refcount (streaming): unload de um setor não apaga
// material compartilhado; no zero, força zerada. Snapshot p/ smoke
// provar espuma real (materiais/meshes), não só flag ligada.
export function createShoreFoamController({
  config = CANDIDATE_SHORE_FOAM, waterLevel = 0.35, quality = 'medium',
} = {}) {
  const materials = new Map(); // material -> refcount
  let state = { enabled: quality !== 'off', quality, intensity: 0, time: 0 };
  return {
    register(material) {
      if (applyShoreFoam(material, { config, waterLevel, quality })?.userData?.boasShoreFoam) {
        materials.set(material, (materials.get(material) ?? 0) + 1);
      }
      return material;
    },
    unregister(material) {
      const refs = materials.get(material) ?? 0;
      if (refs <= 1) {
        materials.delete(material);
        const u = material?.userData?.boasShoreFoam?.uniforms;
        if (u) u.uFoamStrength.value = 0;
      } else {
        materials.set(material, refs - 1);
      }
      return material;
    },
    // Intensidade de referência na margem (distância 0,5 m) p/ força
    // global; padrão/fade fino são por pixel no GLSL.
    update({ time = 0, sunElevationDeg = 55, underwaterBlend = 0 } = {}) {
      const intensity = shoreFoamIntensity({
        distanceToShoreM: Math.min(0.5, config.widthM / 2),
        time, sunElevationDeg, underwaterBlend, quality, config,
      });
      // Normaliza p/ a crista na margem chegar perto de strength.
      const strength = Math.min(1, intensity / Math.max(config.strength, 1e-6));
      for (const m of materials.keys()) {
        const u = m.userData.boasShoreFoam.uniforms;
        u.uFoamTime.value = time * config.speed;
        u.uFoamStrength.value = strength;
      }
      state = { enabled: quality !== 'off' && intensity > 0, quality, intensity, time };
      return { ...state };
    },
    get snapshot() { return { ...state, materials: materials.size }; },
  };
}
