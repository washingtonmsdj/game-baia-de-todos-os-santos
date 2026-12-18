import * as THREE from 'three';
import {
  ONDAS_VERTICE, ONDAS_FRAGMENTO, amostrarSuperficie,
  ondasVerticeGLSL, ondasFragmentoGLSL,
} from './ondas-core.mjs';
import { criarTexturaSlopeMap } from './slope-map.mjs';
import { estadoCeu } from './ceu-core.mjs';
import {
  CANDIDATE_COAST_FIELD, campoCostaGLSL, campoCostaValido, criarTexturaCampoCosta,
} from './campo-costa-core.mjs';
import { WAKE, wakeGLSL } from './wake-core.mjs';
import { CANDIDATE_SUBMERSO, submersoGLSL } from './submerso-core.mjs';
import { correntesVisuaisGLSL } from './correntes-visuais-core.mjs';
// Sem top-level await/manifest: quem chama passa o mundo do runtime já carregado.
export const WATER_LEVEL = 0.35;
export const DEFAULT_OCEAN_BOUNDS = Object.freeze({minX:-1400,maxX:-365,minZ:-1580,maxZ:900});

// Ondas: fonte única em ondas-core.mjs (dispersão física ω=√(g·k)·0,7,
// tangentes exatas com chop, Jacobiano). O GLSL abaixo é GERADO das
// mesmas constantes — CPU e GPU não têm como divergir. Ondas curtas
// (4,4 m p/ baixo) vivem só como slope no fragmento: a malha de ~8 m
// não as resolve na geometria (aliasavam) e a altura consultável é a
// da geometria desenhada.
export { ONDAS_VERTICE, ONDAS_FRAGMENTO };

// Altura sincronizada com a crista visual (ponto fixo sobre o
// deslocamento horizontal do chop, ver ondas-core): barco/nadador
// sobem na crista que se vê, não na do XZ cru.
export function sampleWaterHeight(x, z, time, waterLevel = WATER_LEVEL) {
  return amostrarSuperficie(x, z, time, waterLevel).altura;
}

export function sampleWaterNormal(x, z, time, target) {
  const { normal } = amostrarSuperficie(x, z, time);
  const alvo = typeof target?.set === 'function' ? target : new THREE.Vector3();
  return alvo.set(normal.x, normal.y, normal.z);
}

// Superfície completa (altura+normal+compressão do Jacobiano) p/ quem
// precisa de mais que altura — ex.: espuma/empuxo futuros sem reamostrar.
export function sampleWaterSurface(x, z, time, waterLevel = WATER_LEVEL) {
  return amostrarSuperficie(x, z, time, waterLevel);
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
  // Segmentos vêm do dado (world.shoreSegments): não-lista lançava
  // TypeError no boot e coordenada finita absurda (1e20/1e308)
  // transbordava dx/len2 ou perdia precisão — distância cap em
  // todo vértice, mas uShoreFromData=1 declarando margem do dado e
  // apagando o fallback reto. Mesmo teto de coordenada da
  // coastline (50 km); fora dele o segmento não existe e, sem
  // nenhum válido, o fallback declarado volta (null).
  const coordOk = (v) => finite(v) && Math.abs(v) <= 50000;
  const segs = (Array.isArray(segments) ? segments : []).filter((s) => s
    && coordOk(s.ax) && coordOk(s.az) && coordOk(s.bx) && coordOk(s.bz));
  if (!segs.length) return null;
  if (!finite(cap) || cap <= 0 || cap > 50000) cap = SHORE_DIST_CAP_M;
  // Posicoes nao-array-like (null/string do dado) lancavam ou
  // inventavam vertices: sem posicao provada, sem margem (null).
  if (!positions || typeof positions.length !== 'number'
    || !Number.isFinite(positions.length) || positions.length < 3
    || typeof positions === 'string') return null;
  // Bounds malformados não podem filtrar tudo em silêncio (comparação
  // com undefined é falsa): sem bounds sãos, sem pré-filtro.
  const boundsOk = bounds && [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ]
    .every(finite) && bounds.maxX >= bounds.minX && bounds.maxZ >= bounds.minZ;
  // Segmento a mais de `cap` de toda a malha não muda nenhum vértice
  // (ex.: oceano termina ~80 m antes da costa) — fora antes do loop.
  const near = boundsOk ? segs.filter((s) => Math.min(s.ax, s.bx) - cap <= bounds.maxX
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
  const count = Math.floor(positions.length / 3);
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
uniform float uNivelMareM;
attribute float aShoreDist;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vCrest;
varying float vCompressao;
varying float vShoreDist;
#include <fog_pars_vertex>

void main() {
  vec3 p = position;
  // Nível visual da maré (item 8, ±0,15 m): só a superfície desenhada;
  // altura jogável segue sampleWaterHeight no nível base, declarado.
  p.y += uWaterLevel + uNivelMareM;
  // Gerstner exato gerado de ondas-core.mjs: declara localNormal
  // (tangentes com chop), compressao (1−Jacobiano) e alturaRel.
${ondasVerticeGLSL()}
  vec4 world = modelMatrix * vec4(p, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * localNormal);
  vCrest = smoothstep(.16, .48, alturaRel);
  vCompressao = compressao;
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
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyWarm;
uniform vec3 uSunColor;
uniform float uFresnelCap;
uniform vec3 uReflectTint;
uniform sampler2D uSlopeMap;
uniform sampler2D uCampoCosta;
uniform float uCampoAtivo;
uniform float uCampoProfundidade;
uniform vec4 uCampoBounds;
uniform vec2 uCampoCaps;
uniform float uSlopeEscala;
uniform float uSlopeVarianciaEscala;
uniform float uUnderwaterBlend;
uniform float uMareFator;
uniform float uCorrenteAtiva;
uniform float uChuva;
uniform vec3 uCorReflexaoTotal;
uniform float uBrilhoJanela;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vCrest;
varying float vCompressao;
varying float vShoreDist;
#include <fog_pars_fragment>

// Slope das ondas curtas (4,4 m p/ baixo) gerado de ondas-core.mjs,
// com fade por footprint e variância aposentada (ver núcleo).
${ondasFragmentoGLSL()}

// Óptica por profundidade gerada de campo-costa-core.mjs (item 3 ⭐):
// Beer-Lambert por canal + soft edge + espuma de interseção, das
// mesmas constantes do núcleo puro testado.
${campoCostaGLSL()}

// Wake analítico do barco + colar de casco + splash de nado gerados
// de wake-core.mjs (item 6 ⭐): V de Kelvin 19,47° estacionário no
// referencial do barco, trilha de carimbos que some em ~6 s, anel de
// splash. Gate por distância ao barco: longe daqui, custo ~zero.
${wakeGLSL()}

// Correntes/marés/chuva gerados de correntes-visuais-core.mjs
// (item 8): vetor B/A do campo-costa × fator de maré, flow map do
// slope/espuma e anéis de chuva procedurais perto da câmera.
${correntesVisuaisGLSL()}

// Janela de Snell gerada de submerso-core.mjs (item 7 ⭐): de baixo,
// cone de ~97° com o céu comprimido; fora, reflexão total.
${submersoGLSL()}

// Amostra do slope map assado (slope-map.mjs): RG = slope médio (mip
// filtra), A = E[|slope|²]; a diferença é a variância aposentada pelo
// footprint (LEAN/Toksvig simplificado) e alarga o especular.
vec4 amostraSlope(vec2 uv) {
  vec4 texel = texture2D(uSlopeMap, uv);
  vec2 slope = (texel.rg - 0.5) * (2.0 * uSlopeEscala);
  float variancia = max(texel.a * uSlopeVarianciaEscala - dot(slope, slope), 0.0);
  return vec4(slope, texel.b, variancia);
}

void main() {
  // Footprint do pixel em metros (derivadas nativas WebGL2): governa o
  // fade das ondas curtas e das escalas finas do slope map — detalhe
  // abaixo do pixel aposenta p/ variância/rugosidade, não cintila.
  float footprintM = length(fwidth(vWorldPos.xz));
  // Campo assado (campo-costa-core, 1 fetch): R shoreDist, G fundo,
  // B/A vetor base da corrente. Fora dos bounds = longe/fundo/corrente
  // zero por construção; inativo = comportamento anterior exato.
  vec2 campoUV = (vWorldPos.xz - uCampoBounds.xy) * uCampoBounds.zw;
  float dentroCampo = step(0.0, campoUV.x) * step(campoUV.x, 1.0)
    * step(0.0, campoUV.y) * step(campoUV.y, 1.0);
  vec4 campo = texture2D(uCampoCosta, campoUV);
  // Corrente visual (item 8): vetor assado × fator de maré do frame
  // (reversão na vazante incluída). Sem campo/corrente = zero.
  vec2 corrente = vetorCorrenteCampo(campo.ba, uMareFator)
    * (dentroCampo * uCampoAtivo * uCorrenteAtiva);
  float pesoFluxo;
  vec2 fluxoA = deslocamentoFluxo(corrente, uTime, pesoFluxo);
  vec2 fluxoB = deslocamentoFluxoB(corrente, uTime);
  float varianciaOndas = 0.0;
  vec2 slopeCurto = slopeOndasCurtas(vWorldPos.xz - fluxoA * 0.5,
    uTime, footprintM, varianciaOndas);
  // Slope map em 3 escalas rolando (truque Water/Water2): tiles de
  // 16/6,1/2,4 m, direções distintas; a escala fina também aposenta
  // por footprint além do mip, devolvendo a variância ao especular.
  // Escalas 1-2 advectadas pela corrente (flow map 2 fases): slope e
  // ruído de espuma derivam no sentido da zona; corrente zero = as
  // duas fases coincidem e o visual é o anterior.
  vec4 s1 = mix(
    amostraSlope((vWorldPos.xz - fluxoB) / 16.0 + uTime * vec2(0.011, 0.004)),
    amostraSlope((vWorldPos.xz - fluxoA) / 16.0 + uTime * vec2(0.011, 0.004)),
    pesoFluxo);
  vec4 s2 = mix(
    amostraSlope((vWorldPos.xz - fluxoB) / 6.1 + uTime * vec2(-0.017, 0.023)),
    amostraSlope((vWorldPos.xz - fluxoA) / 6.1 + uTime * vec2(-0.017, 0.023)),
    pesoFluxo);
  vec4 s3 = amostraSlope(vWorldPos.xz / 2.4 + uTime * vec2(0.041, -0.031));
  float fadeFino = 1.0 - smoothstep(0.06, 0.30, footprintM);
  vec2 slopeMapa = s1.xy * 0.22 + s2.xy * 0.18 + s3.xy * (0.12 * fadeFino);
  float variancia = varianciaOndas * 0.14
    + s1.w * 0.22 * 0.22 + s2.w * 0.18 * 0.18
    + s3.w * 0.12 * 0.12 + (1.0 - fadeFino * fadeFino) * 0.01;
  vec2 slopeDetalhe = slopeCurto * 0.38 + slopeMapa;
  // Chuva (item 8): anéis procedurais no slope, só perto da câmera e
  // com clima='chuva' (uChuva do runtime, SSOT ceu-core). Gate por
  // intensidade: sem chuva, custo zero e visual anterior exato.
  float mascaraChuva = 0.0;
  if (uChuva > 0.001) {
    slopeDetalhe += aneisChuva(vWorldPos.xz, uTime,
      length(cameraPosition - vWorldPos), footprintM, mascaraChuva) * uChuva;
    variancia += mascaraChuva * 0.012 * uChuva;
  }
  vec3 N = normalize(vWorldNormal + vec3(-slopeDetalhe.x, 0.0, -slopeDetalhe.y));
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.025 + 0.975 * pow(1.0 - ndv, 5.0);
  // Glitter GGX com rugosidade = base + variância aposentada (espelho
  // de rugosidadeDeVariancia/lobeGGX em slope-map.mjs): longe/rasante
  // o caminho de sol alonga em vez de virar ponto cintilante.
  float rugosidade = min(sqrt(0.13 * 0.13 + variancia), 0.65);
  vec3 H = normalize(V + uSunDirection);
  float ndh = clamp(dot(N, H), 0.0, 1.0);
  float alfa2 = rugosidade * rugosidade * rugosidade * rugosidade;
  // Sem cancelamento (espelho do lobeGGX): ndh²(α²−1)+1 zera no pico
  // com α² minúsculo; (1−ndh²)+ndh²α² é a mesma conta estável.
  float denomGGX = (1.0 - ndh * ndh) + ndh * ndh * alfa2;
  float razaoGGX = alfa2 / denomGGX;
  float lobe = razaoGGX * razaoGGX;
  float sun = lobe * mix(1.15, 0.5, clamp((rugosidade - 0.13) / 0.4, 0.0, 1.0))
    + pow(max(dot(reflect(-uSunDirection, N), V), 0.0), 48.0) * 0.10;
  float micro = s2.z;
  // Margem real do dado quando há segmentos (aShoreDist por vértice);
  // sem dado, a reta leste do retângulo segue como fallback declarado.
  float shoreDist = mix(max(uShoreX - vWorldPos.x, 0.0), vShoreDist, uShoreFromData);
  // Distância por pixel do campo substitui o varying de ~8 m e a
  // profundidade verdadeira do fundo governa cor/alpha/espuma.
  shoreDist = mix(shoreDist,
    mix(uCampoCaps.x, campo.r * uCampoCaps.x, dentroCampo), uCampoAtivo);
  float profundidade = mix(uCampoCaps.y, campo.g * uCampoCaps.y,
    dentroCampo * uCampoProfundidade);
  float softEdge; float espumaIntersecaoMascara;
  vec4 optica = opticaProfundidade(profundidade, softEdge, espumaIntersecaoMascara);
  float shoreBand = 1.0 - smoothstep(0.0, 18.0, shoreDist);
  // Perto da margem a água clareia e deixa o fundo/cais aparecer;
  // longe, corpo fundo quase opaco. Com profundidade medida, o corpo
  // é Beer-Lambert por canal: raso turquesa (in-scatter raso) virando
  // fundo escuro contínuo, vermelho morrendo primeiro.
  vec3 bodyProxy = mix(uDeepColor, uShallowColor,
    clamp(.16 + N.y * .36 + micro * .10 + shoreBand * .45, 0.0, 1.0));
  vec3 bodyBeer = (uDeepColor + (uShallowColor - uDeepColor) * optica.rgb)
    * (0.94 + micro * .10);
  vec3 body = mix(bodyProxy, bodyBeer, uCampoProfundidade);
  // Céu gradiente compartilhado (item 5 ⭐): MESMA fórmula do domo
  // (visualLife) avaliada na direção refletida — zênite/horizonte/
  // quente vêm do estadoCeu (ceu-core, fonte única de paleta). Com o
  // planar off/top-down/longe, a água continua casando com o céu em
  // vez da cor única antiga.
  vec3 reflDir = reflect(-V, N);
  vec3 ceuGradiente = mix(uSkyHorizon, uSkyZenith, smoothstep(0.02, 0.55, reflDir.y));
  ceuGradiente = mix(uSkyWarm, ceuGradiente, smoothstep(-0.08, 0.16, reflDir.y));
  vec3 reflected = ceuGradiente;
  reflected *= uReflectTint;
  float foamNoise = s1.z * 0.6 + s2.z * 0.4;
  // Espuma de crista onde a superfície DOBRA (compressão do Jacobiano
  // das tangentes exatas), quebrada pelo ruído assado — não mais onde
  // está só alta (mancha redonda). vCrest só modula a intensidade.
  float crestFoam = smoothstep(.035, .13,
      vCompressao + (foamNoise - 0.5) * 0.055) * (0.35 + 0.65 * vCrest);
  // Halo oficial (meshes foam do water-core) já cobre a faixa
  // estreita junto à margem (widthM do candidato, 2,4 m): com ele
  // ativo (uHaloFoam=1, runtime liga só quando há mesh de halo
  // carregado) a espuma da água cede a faixa interna e vira o anel
  // de lavagem fora dela — sem somar duas espumas no mesmo lugar.
  // Sem halo (setor fora/quality off) uHaloFoam=0 e nada muda.
  float haloYield = mix(1.0,
    smoothstep(uHaloWidthM * .35, uHaloWidthM * 1.5, shoreDist), uHaloFoam);
  float shoreFoam = shoreBand * smoothstep(.46, .79, foamNoise) * haloYield;
  // Espuma de interseção: anel onde o fundo está a <0,35 m (estaca,
  // píer, pé do cais), quebrada pelo mesmo ruído assado e cedendo a
  // faixa interna ao halo como a espuma de margem.
  float intersecaoFoam = espumaIntersecaoMascara
    * smoothstep(.35, .75, foamNoise) * haloYield * uCampoProfundidade;
  float foam = max(max(crestFoam, shoreFoam * .68), intersecaoFoam * .8);
  // Anéis de chuva também clareiam levemente (impacto na superfície).
  foam = max(foam, mascaraChuva * .30 * uChuva);
  // Wake (item 6): espuma do V/colar/trilha/splash quebrada pelo
  // mesmo ruído assado; turbidez clareia o corpo (água mexida).
  vec2 wake = wakeAgua(vWorldPos.xz, uTime, foamNoise);
  foam = max(foam, wake.x);
  body = mix(body, uShallowColor * 1.12, wake.y * .38);
  vec3 color = mix(body, reflected, fresnel * uFresnelCap);
  color += uSunColor * sun * 2.75;
  color = mix(color, vec3(.84, .93, .95), foam * .74);
  float alphaProxy = mix(mix(.82, .985, smoothstep(0.0, 26.0, shoreDist)), .995, fresnel);
  // Com profundidade: alpha do corpo Beer-Lambert (raso transparente,
  // fundo real aparece) × soft edge (some a linha dura na interseção).
  float alphaBeer = max(optica.a, fresnel * .995) * softEdge;
  float alpha = mix(alphaProxy, alphaBeer, uCampoProfundidade);
  alpha = max(alpha, wake.x * .92); // espuma do wake é opaca
  // Submerso (item 7 ⭐): superfície vista de baixo (backface) não é o
  // shader de cima espelhado — é a janela de Snell. Dentro do cone
  // crítico o céu inteiro aparece comprimido e brilhante (gradiente
  // compartilhado + disco do sol pelo mesmo glitter); fora dele,
  // reflexão total verde-escura do fundo/cais, quebrada pelo ruído
  // assado. A normal perturbada entorta a borda do cone como a onda
  // real. Blend 0 = visual de cima exato (transição sem salto).
  if (!gl_FrontFacing && uUnderwaterBlend > 0.001) {
    vec3 dirOlho = normalize(vWorldPos - cameraPosition);
    vec3 verticalOnda = normalize(vec3(N.x * .55, 1.0, N.z * .55));
    float janela = fatorJanelaSnell(dot(dirOlho, verticalOnda));
    vec3 ceuJanela = (ceuGradiente + uSunColor * sun * 2.2) * uBrilhoJanela;
    vec3 reflexaoTotal = uCorReflexaoTotal * (0.72 + micro * .45 + foam * .5);
    vec3 corSubmersa = mix(reflexaoTotal, ceuJanela, janela);
    color = mix(color, corSubmersa, uUnderwaterBlend);
    alpha = mix(alpha, .97, uUnderwaterBlend);
  }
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

// Slope map assado 1× por processo e compartilhado entre as malhas de
// água (oceano + canal): 256² RGBA + mips < 1 MB de VRAM, zero asset.
// Campo da costa inativo: textura 1x1 longe/fundo; o fetch acontece
// sempre (branchless) e uCampoAtivo=0 mantém o visual anterior exato.
let campoCostaPadrao = null;
function obterCampoCostaPadrao() {
  if (!campoCostaPadrao) {
    campoCostaPadrao = new THREE.DataTexture(
      new Uint8Array([255, 255, 128, 128]), 1, 1, THREE.RGBAFormat);
    campoCostaPadrao.needsUpdate = true;
  }
  return campoCostaPadrao;
}

let slopeMapTexture = null;
function obterSlopeMap() {
  slopeMapTexture ??= criarTexturaSlopeMap(THREE, { anisotropia: 8 });
  return slopeMapTexture;
}

const ceuPadrao = estadoCeu();

export function createWaterMesh(entrada) {
  const world = entrada && typeof entrada === 'object' ? entrada : {};
  // Bounds/nível vêm do dado (manifesto settings.world, doc da costa
  // ocean_bounds_costa) sem gate rio acima: bounds invertidos/NaN/
  // 1e308 geravam geometria invertida ou 100% não-finita (água some
  // sem erro) e waterLevel NaN/1e308 ia cru p/ o uniforme e p/
  // userData, que o runtime lê p/ spawn/nado — profundidade NaN
  // passava no check do spawn (comparação falsa). Inválido cai no
  // padrão declarado; tetos generosos (oceano candidato ~1×2,5 km,
  // nível 0,35 m; coordenada no mesmo teto de 50 km da coastline).
  const b = world?.oceanBounds;
  const boundsOk = Boolean(b) && [b.minX, b.maxX, b.minZ, b.maxZ].every(
    (v) => finite(v) && Math.abs(v) <= 50000)
    && b.maxX > b.minX && b.maxZ > b.minZ
    && b.maxX - b.minX <= 20000 && b.maxZ - b.minZ <= 20000;
  const bounds = boundsOk ? b : DEFAULT_OCEAN_BOUNDS;
  const waterLevel = finite(world?.waterLevel)
    && world.waterLevel >= -10 && world.waterLevel <= 10
    ? world.waterLevel : WATER_LEVEL;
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
      // Gradiente do céu: nasce do estadoCeu padrão (dia) — mesma
      // paleta do domo; clima/hora ao vivo via setWaterSkyGradient.
      uSkyZenith: { value: new THREE.Color(ceuPadrao.corZenite) },
      uSkyHorizon: { value: new THREE.Color(ceuPadrao.corHorizonte) },
      uSkyWarm: { value: new THREE.Color(ceuPadrao.corFogQuente) },
      uSunColor: { value: new THREE.Color('#fff2cf') },
      // Calibracao r8/r12: padrao identico ao historico (cap .80,
      // tint neutro); candidata suave cap .65 + tint teal leve so
      // vira padrao com foto de costa real/playtest, nao placeholder.
      uFresnelCap: { value: 0.80 },
      uReflectTint: { value: new THREE.Vector3(1, 1, 1) },
      uSlopeMap: { value: obterSlopeMap() },
      uSlopeEscala: { value: obterSlopeMap().userData.slopeMap.escalaSlope },
      uSlopeVarianciaEscala: { value: obterSlopeMap().userData.slopeMap.escalaVariancia },
      uCampoCosta: { value: obterCampoCostaPadrao() },
      uCampoAtivo: { value: 0 },
      uCampoProfundidade: { value: 0 },
      uCampoBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
      uCampoCaps: { value: new THREE.Vector2(
        CANDIDATE_COAST_FIELD.capDistM, CANDIDATE_COAST_FIELD.capDepthM) },
      // Wake inativo por padrão (uWakeParams.w=0): visual anterior
      // exato até o runtime registrar barco/splash via setWake.
      uWakeBarco: { value: new THREE.Vector4(0, 0, 0, 1) },
      uWakeParams: { value: new THREE.Vector4(0, 0, 0, 0) },
      uWakeCentro: { value: new THREE.Vector4(0, 0, 0, 0) },
      uWakeHistorico: { value: Array.from({ length: WAKE.historicoN },
        () => new THREE.Vector4(0, 0, -1e9, 0)) },
      uWakeSplash: { value: new THREE.Vector4(0, 0, -1e9, 0) },
      // Submerso inativo por padrão (blend 0): janela de Snell só
      // aparece com o olho embaixo d'água, via setUnderwaterBlend.
      uUnderwaterBlend: { value: 0 },
      // Correntes/marés/chuva (item 8) inativos por padrão: maré
      // neutra, sem corrente assada, sem chuva = visual anterior.
      uNivelMareM: { value: 0 },
      uMareFator: { value: 1 },
      uCorrenteAtiva: { value: 0 },
      uChuva: { value: 0 },
      uCorReflexaoTotal: { value: new THREE.Color(CANDIDATE_SUBMERSO.corReflexaoTotal) },
      uBrilhoJanela: { value: CANDIDATE_SUBMERSO.brilhoJanela },
    },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  // ShaderMaterial sem chunk de sombra: receiveShadow era inócuo e só
  // custava registro no passe de sombra (§2.3 do relatório água/céu).
  mesh.receiveShadow = false;
  mesh.name = 'Bay of All Saints · água runtime experimental';
  mesh.userData.waterLevel = waterLevel;
  mesh.userData.oceanBounds = { ...bounds };
  mesh.userData.boundsDoDado = boundsOk;
  mesh.userData.segments = { x: segX, z: segZ };
  mesh.userData.spacingM = { x: width / segX, z: depth / segZ };
  mesh.userData.shoreSource = shore ? 'segmentos-do-dado' : 'reta-fallback';
  mesh.userData.shoreSegments = shore?.segmentCount ?? 0;
  mesh.userData.shoreMinDistM = shore?.minDistM ?? null;
  mesh.userData.haloFoam = false;
  mesh.userData.ondas = {
    vertice: ONDAS_VERTICE.length,
    fragmento: ONDAS_FRAGMENTO.length,
    velocidadesFase: [...ONDAS_VERTICE, ...ONDAS_FRAGMENTO]
      .map((o) => Number(o.velocidadeFase.toFixed(3))),
  };
  mesh.userData.slopeMap = { ...obterSlopeMap().userData.slopeMap };
  mesh.userData.campoCosta = { ativo: false, profundidade: false, corrente: false };
  mesh.userData.correntesVisuais = {
    mareFator: 1, nivelMareM: 0, chuva: 0, approved: false,
  };
  mesh.userData.wake = { ativo: false, carimbosVivos: 0, splashVivo: false };
  mesh.userData.submerso = { blend: 0, janelaSnell: true, approved: false };
  mesh.userData.ceuGradiente = {
    zenite: ceuPadrao.corZenite, horizonte: ceuPadrao.corHorizonte,
    quente: ceuPadrao.corFogQuente, fonte: 'ceu-core:dia',
  };
  if (world.estadoCeu || world.skyGradient) {
    setWaterSkyGradient(mesh, world.estadoCeu ?? world.skyGradient);
  }
  // Campo já assado por quem chama (runtime monta 1×): liga na criação.
  if (world.coastField?.field) {
    setCoastField(mesh, world.coastField.field, world.coastField.texture ?? null);
  }
  return mesh;
}

// Liga/desliga a cessão da faixa interna ao halo oficial. Quem sabe
// se há halo de verdade é o runtime (meshes foam do water-core
// carregados + quality); aqui só uniform + registro p/ snapshot.
export function setHaloFoamYield(mesh, active, widthM = 2.4) {
  const u = mesh?.material?.uniforms;
  if (!u?.uHaloFoam) return false;
  // Booleano estrito: 'false' é truthy e cedia a faixa interna
  // ao halo declarado desligado (uniforme e snapshot idem).
  const ativo = active === true;
  u.uHaloFoam.value = ativo ? 1 : 0;
  // Teto da faixa é o do validateShoreFoam (widthM ≤ 30 m não é
  // margem): 1e308 ia cru ao uniforme e a cessão engolia a água
  // inteira. Fora do domínio mantém a largura anterior declarada.
  if (typeof widthM === 'number' && Number.isFinite(widthM)
    && widthM > 0 && widthM <= 30) {
    u.uHaloWidthM.value = widthM;
  }
  mesh.userData.haloFoam = ativo;
  return true;
}

// Paleta do refletido (calibracao r8/r12): cap do fresnel + tint do
// refletido, validados; invalido nao mexe. Padrao .80/neutro =
// visual historico; candidata suave .65 + tint teal leve.
export function setWaterPalette(mesh, opcoes) {
  const { fresnelCap = null, reflectTint = null } = opcoes ?? {};
  const u = mesh?.material?.uniforms;
  if (!u?.uFresnelCap || !u?.uReflectTint) return false;
  // Validar TUDO antes de aplicar: cap válido + tint inválido
  // retornava false com o uniforme já trocado e o userData velho
  // (shader e snapshot divergindo, contra o "inválido não mexe").
  // Tint esparso idem: some() pula buraco e gravava undefined.
  if (fresnelCap !== null && (typeof fresnelCap !== 'number'
    || !Number.isFinite(fresnelCap) || fresnelCap < 0 || fresnelCap > 1)) {
    return false;
  }
  let tint = null;
  if (reflectTint !== null) {
    tint = Array.isArray(reflectTint) ? reflectTint
      : [reflectTint?.x, reflectTint?.y, reflectTint?.z];
    if (tint.length !== 3 || [0, 1, 2].some((i) => typeof tint[i] !== 'number'
      || !Number.isFinite(tint[i]) || tint[i] < 0 || tint[i] > 2)) return false;
  }
  if (fresnelCap !== null) u.uFresnelCap.value = fresnelCap;
  if (tint) u.uReflectTint.value.set(tint[0], tint[1], tint[2]);
  mesh.userData.fresnelCap = u.uFresnelCap.value;
  mesh.userData.reflectTint = [u.uReflectTint.value.x,
    u.uReflectTint.value.y, u.uReflectTint.value.z];
  return true;
}

// Liga o campo assado da costa (campo-costa-core) nesta malha: shoreDist
// por pixel sempre que há campo; Beer-Lambert/soft edge/espuma só com
// cobertura de fundo medida (hasDepth) — sem fundo, nada de raso
// inventado. texture opcional: sem ela, cria da field aqui.
export function setCoastField(mesh, field, texture = null) {
  const u = mesh?.material?.uniforms;
  // Mesma régua única da amostra/textura (campoCostaValido): a
  // conferência local antiga só olhava bounds/caps, então campo
  // manual com dado fora de RGBA8, resolução/capCorrente absurdos
  // ou span minúsculo ativava profundidade/corrente com inverso
  // Infinity no uniforme e snapshot mentiroso — textura explícita
  // pulava a validação que criarTexturaCampoCosta já fazia.
  // Inválido não mexe (mesma régua dos setters irmãos).
  const valido = campoCostaValido(field);
  if (!u?.uCampoCosta || !valido) return false;
  const { bounds } = valido;
  const tex = texture ?? criarTexturaCampoCosta(THREE, field);
  if (!tex) return false;
  u.uCampoCosta.value = tex;
  u.uCampoAtivo.value = 1;
  // Booleano estrito já na régua: 'false' (truthy) não liga
  // Beer-Lambert/corrente sem fundo medido/corrente assada.
  u.uCampoProfundidade.value = valido.hasDepth ? 1 : 0;
  if (u.uCorrenteAtiva) u.uCorrenteAtiva.value = valido.hasCurrent ? 1 : 0;
  u.uCampoBounds.value.set(bounds.minX, bounds.minZ,
    1 / (bounds.maxX - bounds.minX), 1 / (bounds.maxZ - bounds.minZ));
  u.uCampoCaps.value.set(valido.capDistM, valido.capDepthM);
  mesh.userData.campoCosta = {
    ativo: true,
    profundidade: valido.hasDepth,
    corrente: valido.hasCurrent,
    width: valido.width, height: valido.height,
    texelM: valido.texelM, depthCoverage: valido.depthCoverage,
    segmentCount: valido.segmentCount,
  };
  return true;
}

// Gradiente de céu refletido (item 5 ⭐): aceita o estado do ceu-core
// ({corZenite, corHorizonte, corFogQuente}) ou {zenite, horizonte,
// quente} — hex inteiros 0x000000..0xffffff, validados antes de
// tocar (inválido não mexe). Quem chama a cada troca de clima/hora
// é o integrador (visualLife.setClima -> estadoCeu({clima}) -> aqui);
// sem chamada, vale o dia padrão do ceu-core, nunca cor inventada.
export function setWaterSkyGradient(mesh, cores = {}) {
  const u = mesh?.material?.uniforms;
  if (!u?.uSkyZenith || !u?.uSkyHorizon || !u?.uSkyWarm) return false;
  const zenite = cores?.corZenite ?? cores?.zenite;
  const horizonte = cores?.corHorizonte ?? cores?.horizonte;
  const quente = cores?.corFogQuente ?? cores?.quente;
  const hexOk = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffff;
  if (![zenite, horizonte, quente].every(hexOk)) return false;
  u.uSkyZenith.value.setHex(zenite);
  u.uSkyHorizon.value.setHex(horizonte);
  u.uSkyWarm.value.setHex(quente);
  mesh.userData.ceuGradiente = {
    zenite, horizonte, quente,
    fonte: cores?.schema === 'boas/ceu-v1' ? `ceu-core:${cores.clima}` : 'manual',
  };
  return true;
}

// Copia o snapshot do wake-core p/ os uniformes desta malha (runtime
// chama 1×/frame; 16 vec4, custo trivial). Snapshot inativo desliga
// o gate no shader — parado sem trilha/splash = visual anterior.
export function setWake(mesh, snapshot) {
  const u = mesh?.material?.uniforms;
  if (!u?.uWakeBarco || !snapshot?.barco || !snapshot?.centro) return false;
  const { barco, centro } = snapshot;
  // Snapshot manual/corrompido ia cru aos uniformes (NaN/1e308 em
  // posição, intensidade e raio — Infinity no float32 do shader),
  // ao contrário dos setters irmãos validados. Barco/centro sem
  // coordenada sã (≤50 km, mesmo teto das redes) não mexe; campos
  // escalares são clampados ao domínio do wake-core (velocidade
  // ±9, intensidade 0..1, alcance ≤64) e carimbo/splash inválido
  // ou ausente vira morto — antes o slot velho ficava no uniforme.
  const coordOk = (v) => finite(v) && Math.abs(v) <= 50000;
  if (![barco.x, barco.z, centro.x, centro.z].every(coordOk)
    || !finite(barco.heading) || !finite(barco.velocidade)
    || !finite(barco.intensidade) || !finite(barco.alcanceM)
    || !(barco.alcanceM > 0) || !finite(centro.raioM) || centro.raioM < 0) {
    return false;
  }
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const intensidade = clamp(barco.intensidade, 0, 1);
  const raioM = clamp(centro.raioM, 0, 50000);
  const vec4Ok = (v) => Array.isArray(v) && v.length >= 4
    && coordOk(v[0]) && coordOk(v[1]) && finite(v[2]) && finite(v[3]);
  const morto = [0, 0, -1e9, 0];
  u.uWakeBarco.value.set(barco.x, barco.z,
    Math.sin(barco.heading), Math.cos(barco.heading));
  u.uWakeParams.value.set(clamp(barco.velocidade, -9, 9), intensidade,
    clamp(barco.alcanceM, 0, 64), snapshot.ativo === true ? 1 : 0);
  u.uWakeCentro.value.set(centro.x, centro.z, raioM, 0);
  const historico = u.uWakeHistorico.value;
  for (let i = 0; i < historico.length; i += 1) {
    const c = snapshot.historico?.[i];
    const v = vec4Ok(c) ? [c[0], c[1], c[2], clamp(c[3], 0, 1)] : morto;
    historico[i].set(v[0], v[1], v[2], v[3]);
  }
  const splash = snapshot.splash;
  const s = vec4Ok(splash)
    ? [splash[0], splash[1], splash[2], clamp(splash[3], 0, 1)] : morto;
  u.uWakeSplash.value.set(s[0], s[1], s[2], s[3]);
  mesh.userData.wake = {
    ativo: snapshot.ativo === true,
    intensidade,
    carimbosVivos: finite(snapshot.carimbosVivos)
      ? clamp(Math.floor(snapshot.carimbosVivos), 0, historico.length) : 0,
    splashVivo: snapshot.splashVivo === true && vec4Ok(splash),
    raioM,
  };
  return true;
}

// Blend submerso da superfície (item 7 ⭐): o runtime chama com o
// mesmo fogBlend que governa fog/caústica/espuma — uma fonte só.
// Blend inválido não mexe; fora de 0..1 é clampado, nunca NaN no shader.
export function setUnderwaterBlend(mesh, blend) {
  const u = mesh?.material?.uniforms;
  if (!u?.uUnderwaterBlend) return false;
  if (typeof blend !== 'number' || !Number.isFinite(blend)) return false;
  u.uUnderwaterBlend.value = Math.min(1, Math.max(0, blend));
  mesh.userData.submerso = {
    blend: u.uUnderwaterBlend.value, janelaSnell: true, approved: false,
  };
  return true;
}

// Correntes/marés/chuva visuais (item 8): o runtime chama 1×/frame
// com estadoMare(currentsDoc, time) + chuva do clima (ceu-core).
// Inválido não mexe; valores clampados, nunca NaN no shader.
export function setCorrentesVisuais(mesh, opcoes) {
  const {
    mareFator = null, nivelMareM = null, chuva = null,
  } = opcoes ?? {};
  const u = mesh?.material?.uniforms;
  if (!u?.uMareFator || !u?.uNivelMareM || !u?.uChuva) return false;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  // Validar TUDO antes de aplicar: fator válido + nível/chuva
  // inválido retornava false com uniforme já trocado e userData
  // velho (shader e snapshot divergindo, contra o "inválido não
  // mexe" acima) — mesma régua do setWaterPalette.
  if ((mareFator !== null && !finite(mareFator))
    || (nivelMareM !== null && !finite(nivelMareM))
    || (chuva !== null && !finite(chuva))) return false;
  if (mareFator !== null) u.uMareFator.value = clamp(mareFator, -1, 1);
  if (nivelMareM !== null) u.uNivelMareM.value = clamp(nivelMareM, -0.3, 0.3);
  if (chuva !== null) u.uChuva.value = clamp(chuva, 0, 1);
  mesh.userData.correntesVisuais = {
    mareFator: u.uMareFator.value,
    nivelMareM: u.uNivelMareM.value,
    chuva: u.uChuva.value,
    approved: false,
  };
  return true;
}
