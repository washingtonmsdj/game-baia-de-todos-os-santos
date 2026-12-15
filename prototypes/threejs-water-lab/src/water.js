import * as THREE from 'three';
// Sem top-level await/manifest: quem chama passa o mundo do runtime já carregado.
export const WATER_LEVEL = 0.35;
export const DEFAULT_OCEAN_BOUNDS = Object.freeze({minX:-1400,maxX:-365,minZ:-1580,maxZ:900});

export const WAVES = [
  { dir: new THREE.Vector2(1.0, 0.18).normalize(), amp: 0.42, length: 18.0, speed: 1.35, chop: 0.38 },
  { dir: new THREE.Vector2(0.45, 0.90).normalize(), amp: 0.22, length: 9.0, speed: 1.05, chop: 0.30 },
  { dir: new THREE.Vector2(-0.72, 0.35).normalize(), amp: 0.12, length: 4.4, speed: 0.82, chop: 0.20 },
  { dir: new THREE.Vector2(0.22, -0.98).normalize(), amp: 0.055, length: 2.1, speed: 0.58, chop: 0.12 },
];

export function sampleWaterHeight(x, z, time, waterLevel = WATER_LEVEL) {
  let height = waterLevel;
  for (const wave of WAVES) {
    const k = (Math.PI * 2) / wave.length;
    const phase = k * (wave.dir.x * x + wave.dir.y * z) + time * wave.speed;
    height += wave.amp * Math.sin(phase);
  }
  return height;
}

export function sampleWaterNormal(x, z, time, target = new THREE.Vector3()) {
  let dx = 0;
  let dz = 0;
  for (const wave of WAVES) {
    const k = (Math.PI * 2) / wave.length;
    const phase = k * (wave.dir.x * x + wave.dir.y * z) + time * wave.speed;
    const slope = wave.amp * k * Math.cos(phase);
    dx += slope * wave.dir.x;
    dz += slope * wave.dir.y;
  }
  return target.set(-dx, 1, -dz).normalize();
}
// Distância à margem real (coastline + borda do cais do dado), teto
// 60 m: além disso a faixa rasa/espuma já é zero no shader, então o
// valor exato não importa e o pré-filtro por bbox corta o custo.
export const SHORE_DIST_CAP_M = 60;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// Distância de cada vértice (XZ) ao segmento de margem mais próximo,
// com teto. Segmentos: {ax,az,bx,bz} em metros runtime — o mesmo
// formato que distancia-coastline-core/borda-cais-core expõem.
// Sem segmentos válidos devolve null: quem chama cai p/ a reta
// declarada (uShoreX), nunca inventa margem.
export function computeShoreDistances(positions, segments, cap = SHORE_DIST_CAP_M, bounds = null) {
  const segs = (segments ?? []).filter((s) => s
    && finite(s.ax) && finite(s.az) && finite(s.bx) && finite(s.bz));
  if (!segs.length) return null;
  // Segmento a mais de `cap` de toda a malha não muda nenhum vértice
  // (ex.: oceano termina ~80 m antes da costa) — fora antes do loop.
  const near = bounds ? segs.filter((s) => Math.min(s.ax, s.bx) - cap <= bounds.maxX
    && Math.max(s.ax, s.bx) + cap >= bounds.minX
    && Math.min(s.az, s.bz) - cap <= bounds.maxZ
    && Math.max(s.az, s.bz) + cap >= bounds.minZ) : segs;
  const boxes = near.map((s) => ({
    ...s,
    minX: Math.min(s.ax, s.bx) - cap, maxX: Math.max(s.ax, s.bx) + cap,
    minZ: Math.min(s.az, s.bz) - cap, maxZ: Math.max(s.az, s.bz) + cap,
    dx: s.bx - s.ax, dz: s.bz - s.az,
  }));
  for (const b of boxes) b.len2 = b.dx * b.dx + b.dz * b.dz;
  const count = positions.length / 3;
  const out = new Float32Array(count);
  let min = cap;
  for (let i = 0; i < count; i += 1) {
    const x = positions[i * 3];
    const z = positions[i * 3 + 2];
    let best2 = cap * cap;
    for (const b of boxes) {
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      const t = b.len2 > 0
        ? Math.min(1, Math.max(0, ((x - b.ax) * b.dx + (z - b.az) * b.dz) / b.len2))
        : 0;
      const ex = x - (b.ax + b.dx * t);
      const ez = z - (b.az + b.dz * t);
      const d2 = ex * ex + ez * ez;
      if (d2 < best2) best2 = d2;
    }
    out[i] = Math.sqrt(best2);
    if (out[i] < min) min = out[i];
  }
  return { distances: out, segmentCount: segs.length, minDistM: min, capM: cap };
}

const vertexShader = /* glsl */`
uniform float uTime;
uniform float uWaterLevel;
attribute float aShoreDist;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vCrest;
varying float vShoreDist;
#include <fog_pars_vertex>

vec3 wave(vec3 p, vec2 dir, float amp, float len, float speed, float chop, inout vec2 slope) {
  float k = 6.28318530718 / len;
  float phase = k * dot(dir, p.xz) + uTime * speed;
  float s = sin(phase);
  float c = cos(phase);
  slope += dir * (amp * k * c);
  p.xz += dir * (chop * amp * c);
  p.y += amp * s;
  return p;
}

void main() {
  vec3 p = position;
  p.y += uWaterLevel;
  vec2 slope = vec2(0.0);
  p = wave(p, normalize(vec2(1.0, .18)), .42, 18.0, 1.35, .38, slope);
  p = wave(p, normalize(vec2(.45, .90)), .22, 9.0, 1.05, .30, slope);
  p = wave(p, normalize(vec2(-.72, .35)), .12, 4.4, .82, .20, slope);
  p = wave(p, normalize(vec2(.22, -.98)), .055, 2.1, .58, .12, slope);
  vec3 localNormal = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec4 world = modelMatrix * vec4(p, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * localNormal);
  vCrest = smoothstep(.22, .63, p.y - uWaterLevel);
  vShoreDist = aShoreDist;
  vec4 mvPosition = viewMatrix * world;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;
const fragmentShader = /* glsl */`
uniform float uTime;
uniform float uShoreX;
uniform float uShoreFromData;
uniform float uHaloFoam;
uniform float uHaloWidthM;
uniform vec3 uSunDirection;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uSkyColor;
uniform vec3 uSunColor;
uniform float uFresnelCap;
uniform vec3 uReflectTint;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vCrest;
varying float vShoreDist;
#include <fog_pars_fragment>

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.,0.)), f.x),
             mix(hash(i + vec2(0.,1.)), hash(i + vec2(1.,1.)), f.x), f.y);
}

// Ondinhas de detalhe por fragmento: a malha tem ~8 m entre vértices e
// não resolve onda curta; sem isto o brilho do sol sai em facetas grandes.
// Três senos direcionais (derivada analítica, sem hash extra), com fade
// por distância para não cintilar no horizonte.
vec2 rippleSlope(vec2 p, float t) {
  vec2 s = vec2(0.0);
  s += vec2(.83, .55) * cos(dot(p, vec2(.83, .55)) * 4.8 + t * 1.9) * .055;
  s += vec2(-.42, .91) * cos(dot(p, vec2(-.42, .91)) * 8.7 - t * 2.6) * .038;
  s += vec2(.97, -.24) * cos(dot(p, vec2(.97, -.24)) * 16.0 + t * 3.7) * .024;
  return s;
}

void main() {
  float camDist = length(cameraPosition - vWorldPos);
  float detailFade = 1.0 - smoothstep(60.0, 220.0, camDist);
  vec2 rs = rippleSlope(vWorldPos.xz, uTime) * detailFade;
  vec3 N = normalize(vWorldNormal + vec3(-rs.x, 0.0, -rs.y));
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.025 + 0.975 * pow(1.0 - ndv, 5.0);
  float sunDot = max(dot(reflect(-uSunDirection, N), V), 0.0);
  float sun = pow(sunDot, 190.0) + pow(sunDot, 48.0) * .16;
  float horizon = pow(1.0 - max(N.y, 0.0), 2.0);
  float micro = noise(vWorldPos.xz * 2.15 + vec2(uTime * .07, -uTime * .05));
  // Margem real do dado quando há segmentos (aShoreDist por vértice);
  // sem dado, a reta leste do retângulo segue como fallback declarado.
  float shoreDist = mix(max(uShoreX - vWorldPos.x, 0.0), vShoreDist, uShoreFromData);
  float shoreBand = 1.0 - smoothstep(0.0, 18.0, shoreDist);
  // Perto da margem a água clareia e deixa o fundo/cais aparecer;
  // longe, corpo fundo quase opaco.
  vec3 body = mix(uDeepColor, uShallowColor,
    clamp(.16 + N.y * .36 + micro * .10 + shoreBand * .45, 0.0, 1.0));
  vec3 reflected = mix(uSkyColor * .5, uSkyColor * 1.28, clamp(fresnel + horizon * .35, 0.0, 1.0));
  reflected *= uReflectTint;
  float foamNoise = noise(vWorldPos.xz * .72 + vec2(uTime * .06, -uTime * .04));
  float crestFoam = smoothstep(.82, 1.04, vCrest + foamNoise * .22);
  // Halo oficial (meshes foam do water-core) já cobre a faixa
  // estreita junto à margem (widthM do candidato, 2,4 m): com ele
  // ativo (uHaloFoam=1, runtime liga só quando há mesh de halo
  // carregado) a espuma da água cede a faixa interna e vira o anel
  // de lavagem fora dela — sem somar duas espumas no mesmo lugar.
  // Sem halo (setor fora/quality off) uHaloFoam=0 e nada muda.
  float haloYield = mix(1.0,
    smoothstep(uHaloWidthM * .35, uHaloWidthM * 1.5, shoreDist), uHaloFoam);
  float shoreFoam = shoreBand * smoothstep(.46, .79, foamNoise) * haloYield;
  float foam = max(crestFoam, shoreFoam * .68);
  vec3 color = mix(body, reflected, fresnel * uFresnelCap);
  color += uSunColor * sun * 2.75;
  color = mix(color, vec3(.84, .93, .95), foam * .74);
  float alpha = mix(mix(.82, .985, smoothstep(0.0, 26.0, shoreDist)), .995, fresnel);
  gl_FragColor = vec4(color, alpha);
  // Mesmo pipeline de cor dos materiais built-in: o renderer usa
  // ACESFilmic + sRGB (main.js) e as cores uniformes já chegam em
  // linear (ColorManagement converte o hex). Sem estes includes o
  // ShaderMaterial escrevia linear direto no framebuffer sRGB: água
  // mais escura/saturada que a cidade e brilho do sol clipando em
  // vez de rolar no ACES. Ordem idêntica à do three (fog por último,
  // como nos built-in). Em render target (reflexo planar) os chunks
  // viram identidade sozinhos.
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

export function createWaterMesh(world = {}) {
  const bounds = world.oceanBounds ?? DEFAULT_OCEAN_BOUNDS;
  const waterLevel = world.waterLevel ?? WATER_LEVEL;
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxZ - bounds.minZ;
  // Segmentos proporcionais aos lados (~8 m isotrópico): antes eram
  // 180x220 fixos, ou seja 5,7 m x 11,3 m no oceano — onda esticada
  // num eixo. Mesmo total de vértices/triângulos, 1 draw call.
  const segX = Math.min(220, Math.max(24, Math.round(width / 8)));
  const segZ = Math.min(340, Math.max(24, Math.round(depth / 8)));
  const geometry = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((bounds.minX + bounds.maxX) * 0.5, 0, (bounds.minZ + bounds.maxZ) * 0.5);
  // Distância à margem real por vértice (world.shoreSegments, do dado
  // coastline/borda do cais). A malha do oceano termina ~80 m antes da
  // costa: com a reta antiga a faixa rasa/espuma virava uma listra no
  // meio da água; com o dado, oceano é fundo e só o canal/píer clareia.
  const shore = computeShoreDistances(
    geometry.attributes.position.array, world.shoreSegments, SHORE_DIST_CAP_M, bounds);
  geometry.setAttribute('aShoreDist', new THREE.BufferAttribute(
    shore?.distances
      ?? new Float32Array(geometry.attributes.position.count).fill(SHORE_DIST_CAP_M),
    1));
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: true,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime: { value: 0 },
      uWaterLevel: { value: waterLevel },
      uShoreX: { value: bounds.maxX },
      uShoreFromData: { value: shore ? 1 : 0 },
      uHaloFoam: { value: 0 },
      uHaloWidthM: { value: 2.4 },
      uSunDirection: { value: new THREE.Vector3(0.35, 0.84, 0.42).normalize() },
      uDeepColor: { value: new THREE.Color('#063f55') },
      uShallowColor: { value: new THREE.Color('#13859a') },
      uSkyColor: { value: new THREE.Color('#89b8db') },
      uSunColor: { value: new THREE.Color('#fff2cf') },
      // Calibracao r8/r12: padrao identico ao historico (cap .80,
      // tint neutro); candidata suave cap .65 + tint teal leve so
      // vira padrao com foto de costa real/playtest, nao placeholder.
      uFresnelCap: { value: 0.80 },
      uReflectTint: { value: new THREE.Vector3(1, 1, 1) },
    },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.name = 'Bay of All Saints · água runtime experimental';
  mesh.userData.waterLevel = waterLevel;
  mesh.userData.segments = { x: segX, z: segZ };
  mesh.userData.spacingM = { x: width / segX, z: depth / segZ };
  mesh.userData.shoreSource = shore ? 'segmentos-do-dado' : 'reta-fallback';
  mesh.userData.shoreSegments = shore?.segmentCount ?? 0;
  mesh.userData.shoreMinDistM = shore?.minDistM ?? null;
  mesh.userData.haloFoam = false;
  return mesh;
}

// Liga/desliga a cessão da faixa interna ao halo oficial. Quem sabe
// se há halo de verdade é o runtime (meshes foam do water-core
// carregados + quality); aqui só uniform + registro p/ snapshot.
export function setHaloFoamYield(mesh, active, widthM = 2.4) {
  const u = mesh?.material?.uniforms;
  if (!u?.uHaloFoam) return false;
  u.uHaloFoam.value = active ? 1 : 0;
  if (typeof widthM === 'number' && Number.isFinite(widthM) && widthM > 0) {
    u.uHaloWidthM.value = widthM;
  }
  mesh.userData.haloFoam = Boolean(active);
  return true;
}

// Paleta do refletido (calibracao r8/r12): cap do fresnel + tint do
// refletido, validados; invalido nao mexe. Padrao .80/neutro =
// visual historico; candidata suave .65 + tint teal leve.
export function setWaterPalette(mesh, { fresnelCap = null, reflectTint = null } = {}) {
  const u = mesh?.material?.uniforms;
  if (!u?.uFresnelCap || !u?.uReflectTint) return false;
  if (fresnelCap !== null) {
    if (typeof fresnelCap !== 'number' || !Number.isFinite(fresnelCap)
      || fresnelCap < 0 || fresnelCap > 1) return false;
    u.uFresnelCap.value = fresnelCap;
  }
  if (reflectTint !== null) {
    const t = Array.isArray(reflectTint) ? reflectTint
      : [reflectTint?.x, reflectTint?.y, reflectTint?.z];
    if (t.length !== 3 || t.some((v) => typeof v !== 'number'
      || !Number.isFinite(v) || v < 0 || v > 2)) return false;
    u.uReflectTint.value.set(t[0], t[1], t[2]);
  }
  mesh.userData.fresnelCap = u.uFresnelCap.value;
  mesh.userData.reflectTint = [u.uReflectTint.value.x,
    u.uReflectTint.value.y, u.uReflectTint.value.z];
  return true;
}
