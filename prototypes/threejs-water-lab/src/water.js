import * as THREE from 'three';
import {
  ONDAS_VERTICE, ONDAS_FRAGMENTO, amostrarSuperficie,
  ondasVerticeGLSL, ondasFragmentoGLSL,
} from './ondas-core.mjs';
import { criarTexturaSlopeMap } from './slope-map.mjs';
import { estadoCeu } from './ceu-core.mjs';
import { CLIMAS } from './clima.js';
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
  // Alvo ilegível (getter/set que lançam) vale ausente: a normal
  // sã não cai junto com o recipiente do chamador.
  const set = lerAgua(target, 'set');
  if (typeof set === 'function') {
    try {
      const resultado = set.call(target, normal.x, normal.y, normal.z);
      return resultado && (typeof resultado === 'object'
        || typeof resultado === 'function') ? resultado : target;
    } catch { /* cai no vetor novo abaixo */ }
  }
  return new THREE.Vector3(normal.x, normal.y, normal.z);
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
// Teto de leitura dos segmentos de margem: coastline densa real
// fica na casa de ~150 mil; 1 milhão dá folga p/ cidade maior sem
// deixar lista esparsa/absurda do dado travar o boot no loop.
export const SHORE_SEGMENTS_MAX = 1_000_000;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// Fronteira única da água (criação, margem e setters): leitura
// protegida campo a campo, uma única vez. Getter hostil derrubava
// criação/setter com o erro cru e getter mutante validava um dado
// e usava outro — bounds validados sãos geravam geometria NaN,
// wake validado numa posição publicava outra e ativo mutante
// abria o gate no shader declarando inativo no snapshot. A
// fotografia é o dado validado E o usado; campo ilegível vale
// ausente/inválido declarado, vizinho são segue valendo.
const ILEGIVEL_AGUA = Symbol('ilegivel-agua');
function lerAgua(obj, campo) {
  try { return obj?.[campo]; } catch { return ILEGIVEL_AGUA; }
}
function objetoAgua(valor) {
  return valor && (typeof valor === 'object' || typeof valor === 'function')
    ? valor : null;
}
function listaAgua(valor) {
  try { return Array.isArray(valor) ? valor : null; } catch { return null; }
}
function fotografarAgua(obj, campos) {
  const foto = {};
  for (const campo of campos) foto[campo] = lerAgua(obj, campo);
  return foto;
}
// Uniformes + userData de um setter, fotografados: mesh/material/
// uniforme ilegível reprova sem tocar em nada (antes lançava no
// meio, com uniforme já trocado e snapshot velho).
function destinoAgua(mesh, nomes, opcionais = []) {
  const material = lerAgua(mesh, 'material');
  const uniforms = objetoAgua(lerAgua(material, 'uniforms'));
  const userData = objetoAgua(lerAgua(mesh, 'userData'));
  if (!uniforms || !userData) return null;
  const foto = {};
  for (const nome of nomes) {
    const uniforme = objetoAgua(lerAgua(uniforms, nome));
    if (!uniforme || lerAgua(uniforme, 'value') === ILEGIVEL_AGUA) return null;
    foto[nome] = uniforme;
  }
  for (const nome of opcionais) {
    const bruto = lerAgua(uniforms, nome);
    if (bruto === undefined) { foto[nome] = null; continue; }
    const uniforme = objetoAgua(bruto);
    if (!uniforme || lerAgua(uniforme, 'value') === ILEGIVEL_AGUA) return null;
    foto[nome] = uniforme;
  }
  return { uniforms: foto, userData };
}
// Escrita transacional dos setters: captura o anterior, aplica
// campo a campo protegido e, se qualquer escrita lançar/não
// pegar (congelado, setter hostil), desfaz as já feitas — shader
// e snapshot nunca divergem por setter que falhou no meio.
// Escritas: {obj, campo, valor}, {vetor, valores} (set do three)
// ou {cor, hex} (setHex do three).
function aplicarAgua(escritas) {
  const componentes = ['x', 'y', 'z', 'w'];
  const preparadas = [];
  for (const escrita of escritas) {
    if (escrita.cor) {
      const cor = objetoAgua(escrita.cor);
      const setHex = lerAgua(cor, 'setHex');
      const anterior = [lerAgua(cor, 'r'), lerAgua(cor, 'g'), lerAgua(cor, 'b')];
      if (!cor || typeof setHex !== 'function'
        || anterior.some((v) => v === ILEGIVEL_AGUA)) return false;
      preparadas.push({ ...escrita, cor, setHex, anterior });
    } else if (escrita.vetor) {
      const vetor = objetoAgua(escrita.vetor);
      const set = lerAgua(vetor, 'set');
      if (!vetor || typeof set !== 'function') return false;
      const chaves = componentes.slice(0, escrita.valores.length);
      let anterior = chaves.map((chave) => lerAgua(vetor, chave));
      if (anterior.some((v) => v === ILEGIVEL_AGUA)) return false;
      if (!anterior.every(finite)) {
        const v = listaAgua(lerAgua(vetor, 'v'));
        anterior = v && lerAgua(v, 'length') >= escrita.valores.length
          ? escrita.valores.map((_, i) => lerAgua(v, i)) : null;
      }
      preparadas.push({ ...escrita, vetor, set, chaves, anterior });
    } else {
      const obj = objetoAgua(escrita.obj);
      const anterior = lerAgua(obj, escrita.campo);
      if (!obj || anterior === ILEGIVEL_AGUA) return false;
      preparadas.push({ ...escrita, obj, anterior });
    }
  }
  const desfazer = (ate) => {
    for (let i = ate - 1; i >= 0; i -= 1) {
      const e = preparadas[i];
      try {
        if (e.cor) [e.cor.r, e.cor.g, e.cor.b] = e.anterior;
        else if (e.vetor) { if (e.anterior) e.set.call(e.vetor, ...e.anterior); }
        else e.obj[e.campo] = e.anterior;
      } catch { /* melhor esforço: o retorno já é false */ }
    }
  };
  for (let i = 0; i < preparadas.length; i += 1) {
    const e = preparadas[i];
    let pegou = false;
    try {
      if (e.cor) {
        e.setHex.call(e.cor, e.hex);
        pegou = [lerAgua(e.cor, 'r'), lerAgua(e.cor, 'g'), lerAgua(e.cor, 'b')]
          .every(finite);
      } else if (e.vetor) {
        e.set.call(e.vetor, ...e.valores);
        const atuais = e.chaves.map((chave) => lerAgua(e.vetor, chave));
        if (atuais.every(finite)) {
          pegou = atuais.every((v, j) => v === e.valores[j]);
        } else {
          const v = listaAgua(lerAgua(e.vetor, 'v'));
          pegou = !v || e.valores.every((valor, j) => lerAgua(v, j) === valor);
        }
      } else {
        e.obj[e.campo] = e.valor;
        pegou = lerAgua(e.obj, e.campo) === e.valor;
      }
    } catch { pegou = false; }
    // Desfaz também a escrita corrente: setter que transforma o
    // valor (grava 0,99 p/ 0,4 do tier) não "pegou", mas já mexeu
    // no uniforme — desfazer só as anteriores deixava shader em
    // 0,99 com snapshot do tier velho, divergindo os dois.
    if (!pegou) { desfazer(i + 1); return false; }
  }
  return true;
}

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
  // Segmento fotografado uma vez (só campos do contrato: spread
  // cru invocava getter de chave desconhecida): ilegível não
  // existe, o são ao lado segue medindo.
  const listaSegs = listaAgua(segments) ?? [];
  const segs = [];
  const totalSegs = lerAgua(listaSegs, 'length');
  // Sem teto de contagem, lista esparsa com length de 50 milhões
  // travava o boot >20 s fotografando buraco (posições já tinham
  // teto; segmentos não). Leitura para no teto e o truncamento é
  // declarado no retorno — válido dentro do teto segue exato,
  // mesma régua do teto de zonas das correntes.
  const truncado = Number.isInteger(totalSegs)
    && totalSegs > SHORE_SEGMENTS_MAX;
  if (Number.isInteger(totalSegs) && totalSegs >= 0) {
    const limiteSegs = Math.min(totalSegs, SHORE_SEGMENTS_MAX);
    for (let i = 0; i < limiteSegs; i += 1) {
      const bruto = lerAgua(listaSegs, i);
      // Buraco/não-objeto não é segmento (fotografar daria tudo
      // ilegível e cairia no coordOk): pula sem custo de fotografia.
      if (!bruto || typeof bruto !== 'object') continue;
      const s = fotografarAgua(bruto, ['ax', 'az', 'bx', 'bz']);
      if (coordOk(s.ax) && coordOk(s.az) && coordOk(s.bx) && coordOk(s.bz)) {
        segs.push(s);
      }
    }
  }
  if (!segs.length) return null;
  if (!finite(cap) || cap <= 0 || cap > 50000) cap = SHORE_DIST_CAP_M;
  // Posicoes nao-array-like (null/string do dado) lancavam ou
  // inventavam vertices: sem posicao provada, sem margem (null).
  const totalPosicoes = typeof positions === 'string'
    ? null : lerAgua(positions, 'length');
  if (!finite(totalPosicoes) || totalPosicoes < 3
    || totalPosicoes > 50331648) return null;
  // Bounds fotografados; malformados não podem filtrar tudo em
  // silêncio (comparação com undefined é falsa): sem bounds sãos,
  // sem pré-filtro.
  const fotoBounds = fotografarAgua(bounds, ['minX', 'maxX', 'minZ', 'maxZ']);
  const boundsOk = [fotoBounds.minX, fotoBounds.maxX, fotoBounds.minZ, fotoBounds.maxZ]
    .every(finite) && fotoBounds.maxX >= fotoBounds.minX
    && fotoBounds.maxZ >= fotoBounds.minZ;
  // Segmento a mais de `cap` de toda a malha não muda nenhum vértice
  // (ex.: oceano termina ~80 m antes da costa) — fora antes do loop.
  const near = boundsOk ? segs.filter((s) => Math.min(s.ax, s.bx) - cap <= fotoBounds.maxX
    && Math.max(s.ax, s.bx) + cap >= fotoBounds.minX
    && Math.min(s.az, s.bz) - cap <= fotoBounds.maxZ
    && Math.max(s.az, s.bz) + cap >= fotoBounds.minZ) : segs;
  const boxes = near.map((s) => ({
    ax: s.ax, az: s.az,
    minX: Math.min(s.ax, s.bx) - cap, maxX: Math.max(s.ax, s.bx) + cap,
    minZ: Math.min(s.az, s.bz) - cap, maxZ: Math.max(s.az, s.bz) + cap,
    dx: s.bx - s.ax, dz: s.bz - s.az,
  }));
  for (const b of boxes) b.len2 = b.dx * b.dx + b.dz * b.dz;
  const count = Math.floor(totalPosicoes / 3);
  const out = new Float32Array(count);
  let min = cap;
  for (let i = 0; i < count; i += 1) {
    // Vértice ilegível vale longe (cap), sem derrubar os sãos.
    const x = lerAgua(positions, i * 3);
    const z = lerAgua(positions, i * 3 + 2);
    let best2 = cap * cap;
    for (const b of finite(x) && finite(z) ? boxes : []) {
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
  return {
    distances: out, segmentCount: segs.length, minDistM: min, capM: cap,
    truncado,
  };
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
// Forças escaláveis por tier (Reddit itens 1/3/4, SSOT
// TIERS_CEU em qualidadeAdaptativa.js): alta gasta cheio,
// media reduz a força sem sumir com o efeito. 1 = cheio.
uniform float uEspumaBandas;
uniform float uSssCrista;
uniform float uDitherForca;
// Leva visual 2026-12-18 (print Ordax): glitter mais largo/vivo
// e cobertura de espuma de superfície, forças por tier.
uniform float uGlitterSol;
uniform float uEspumaSuperficie;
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
  float fresnel = 0.03 + 0.97 * pow(1.0 - ndv, 5.0);
  // Glitter GGX com rugosidade = base + variância aposentada (espelho
  // de rugosidadeDeVariancia/lobeGGX em slope-map.mjs): longe/rasante
  // o caminho de sol alonga em vez de virar ponto cintilante.
  // Specular AA (Reddit item 6): variância aposentada + footprint
  // alargam o lobo longe/de cima em vez de cintilar; base mais
  // larga com a força do tier (caminho de sol, não ponto).
  float baseGlitter = 0.13 + 0.07 * uGlitterSol;
  float varianciaAA = variancia + footprintM * footprintM * 0.004;
  float rugosidade = min(sqrt(baseGlitter * baseGlitter + varianciaAA), 0.65);
  vec3 H = normalize(V + uSunDirection);
  float ndh = clamp(dot(N, H), 0.0, 1.0);
  float alfa2 = rugosidade * rugosidade * rugosidade * rugosidade;
  // Sem cancelamento (espelho do lobeGGX): ndh²(α²−1)+1 zera no pico
  // com α² minúsculo; (1−ndh²)+ndh²α² é a mesma conta estável.
  float denomGGX = (1.0 - ndh * ndh) + ndh * ndh * alfa2;
  float razaoGGX = alfa2 / denomGGX;
  float lobe = razaoGGX * razaoGGX;
  float sun = lobe * mix(1.15, 0.5, clamp((rugosidade - baseGlitter) / 0.4, 0.0, 1.0))
    * mix(0.8, 1.45, uGlitterSol)
    + pow(max(dot(reflect(-uSunDirection, N), V), 0.0), 24.0) * 0.16
      * mix(0.7, 1.3, uGlitterSol);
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
    clamp(.05 + N.y * .22 + micro * .05 + shoreBand * .45, 0.0, 1.0));
  vec3 bodyBeer = (uDeepColor + (uShallowColor - uDeepColor) * optica.rgb)
    * (0.97 + micro * .05);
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
  // Quebra de tiling da espuma (print de cima 2026-12-18): 3ª
  // escala ROTACIONADA (~37°) do mesmo slope map; sem ela as
  // escalas alinhadas aos eixos repetiam o padrão azul/branco.
  // Media (força baixa) reusa s2 e poupa o fetch na GTX 750.
  float ruidoRot = s2.z;
  if (uEspumaSuperficie > 0.55) {
    vec2 xzRot = mat2(0.8, -0.6, 0.6, 0.8) * vWorldPos.xz;
    ruidoRot = amostraSlope(xzRot / 9.7 + uTime * vec2(0.007, -0.013)).z;
  }
  float foamNoise = s1.z * 0.45 + s2.z * 0.30 + ruidoRot * 0.25;
  // Espuma de crista onde a superfície DOBRA (compressão do Jacobiano
  // das tangentes exatas), quebrada pelo ruído assado — não mais onde
  // está só alta (mancha redonda). vCrest só modula a intensidade.
  // Cobertura menor fora de margem/crista forte: limiar mais alto
  // e força por tier (media = piso, espuma discreta de cima).
  float crestFoam = smoothstep(.06, .18,
      vCompressao + (foamNoise - 0.5) * 0.055) * (0.35 + 0.65 * vCrest)
    * mix(0.45, 1.0, uEspumaSuperficie);
  // Halo oficial (meshes foam do water-core) já cobre a faixa
  // estreita junto à margem (widthM do candidato, 2,4 m): com ele
  // ativo (uHaloFoam=1, runtime liga só quando há mesh de halo
  // carregado) a espuma da água cede a faixa interna e vira o anel
  // de lavagem fora dela — sem somar duas espumas no mesmo lugar.
  // Sem halo (setor fora/quality off) uHaloFoam=0 e nada muda.
  float haloYield = mix(1.0,
    smoothstep(uHaloWidthM * .35, uHaloWidthM * 1.5, shoreDist), uHaloFoam);
  // Bandas animadas de lavagem (Reddit item 3): frentes de
  // espuma viajando p/ a margem — fase pela profundidade
  // verdadeira do fundo (posição-mundo via campo assado, não
  // depth de tela, que degrada em ângulo rasante), quebrada
  // pelo ruído. Sem profundidade medida, fase pela distância
  // à margem. Força por tier: 0 = espuma anterior exata.
  float faseBanda = mix(shoreDist, profundidade * 3.0, uCampoProfundidade);
  float bandaLavagem = 0.5 + 0.5 * sin(
    faseBanda * 4.5 - uTime * 2.2 + foamNoise * 6.2831);
  float fatorBandas = mix(1.0, 0.55 + 0.45 * bandaLavagem, uEspumaBandas);
  float shoreFoam = shoreBand * smoothstep(.52, .85, foamNoise)
    * haloYield * fatorBandas * mix(0.6, 1.0, uEspumaSuperficie);
  // Espuma de interseção: anel onde o fundo está a <0,35 m (estaca,
  // píer, pé do cais), quebrada pelo mesmo ruído assado e cedendo a
  // faixa interna ao halo como a espuma de margem.
  float intersecaoFoam = espumaIntersecaoMascara
    * smoothstep(.40, .80, foamNoise) * haloYield * uCampoProfundidade
    * fatorBandas;
  float foam = max(max(crestFoam, shoreFoam * .68), intersecaoFoam * .8);
  // Anéis de chuva também clareiam levemente (impacto na superfície).
  foam = max(foam, mascaraChuva * .30 * uChuva);
  // Wake (item 6): espuma do V/colar/trilha/splash quebrada pelo
  // mesmo ruído assado; turbidez clareia o corpo (água mexida).
  vec2 wake = wakeAgua(vWorldPos.xz, uTime, foamNoise);
  foam = max(foam, wake.x);
  body = mix(body, uShallowColor * 1.12, wake.y * .38);
  vec3 color = mix(body, reflected, fresnel * uFresnelCap);
  // SSS de crista (Reddit item 4, Barré-Brisebois): translucidez
  // falsa contra o sol — verde luminoso na crista vista de
  // frente p/ o sol das 17h, que GGX+reflexo não dão. Máscara
  // da altura/compressão que o vértice já calcula; força por
  // tier (uSssCrista). Espuma por cima apaga (mix abaixo).
  float mascaraCrista = clamp(vCrest + vCompressao * 2.0, 0.0, 1.0);
  float sss = pow(max(dot(V, -uSunDirection), 0.0), 3.0)
    * mascaraCrista * uSssCrista;
  color += uShallowColor * uSunColor * sss * 0.55;
  // Clamp HDR pré-ACES (item 6): glitter vivo sem estourar p/
  // branco chapado no ACES; teto por canal antes do tonemap.
  color += min(uSunColor * sun * 2.75, vec3(4.0));
  // Espuma tingida pelo quente do céu (P1 2026-12-18): no entardecer
  // ela pega o laranja do uSkyWarm em vez de branco-azulado fixo.
  vec3 corEspuma = mix(vec3(.72, .84, .86), uSkyWarm, .45);
  color = mix(color, corEspuma, foam * .62);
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
  // Dither 1/255 pós-ACES (Reddit item 1, mesmo IGN do domo em
  // ceu-three): a superfície lisa da baía ao entardecer é
  // gradiente puro e bandava igual ao céu. Depois do fog, que
  // é a última mistura de cor. Força por tier (uDitherForca).
  gl_FragColor.rgb += (fract(52.9829189 * fract(
    dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5)
    * (uDitherForca / 255.0);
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
  // Entrada fotografada campo a campo: getter hostil em qualquer
  // campo derrubava a criação e mutante validava um bounds e
  // gerava geometria de outro (NaN com boundsDoDado=true).
  const world = fotografarAgua(
    entrada && typeof entrada === 'object' ? entrada : {},
    ['oceanBounds', 'waterLevel', 'shoreSegments', 'estadoCeu',
      'skyGradient', 'coastField']);
  // Bounds/nível vêm do dado (manifesto settings.world, doc da costa
  // ocean_bounds_costa) sem gate rio acima: bounds invertidos/NaN/
  // 1e308 geravam geometria invertida ou 100% não-finita (água some
  // sem erro) e waterLevel NaN/1e308 ia cru p/ o uniforme e p/
  // userData, que o runtime lê p/ spawn/nado — profundidade NaN
  // passava no check do spawn (comparação falsa). Inválido cai no
  // padrão declarado; tetos generosos (oceano candidato ~1×2,5 km,
  // nível 0,35 m; coordenada no mesmo teto de 50 km da coastline).
  const b = fotografarAgua(world.oceanBounds,
    ['minX', 'maxX', 'minZ', 'maxZ']);
  const boundsOk = [b.minX, b.maxX, b.minZ, b.maxZ].every(
    (v) => finite(v) && Math.abs(v) <= 50000)
    && b.maxX > b.minX && b.maxZ > b.minZ
    && b.maxX - b.minX <= 20000 && b.maxZ - b.minZ <= 20000;
  const bounds = boundsOk ? b : DEFAULT_OCEAN_BOUNDS;
  const waterLevel = finite(world.waterLevel)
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
      uDeepColor: { value: new THREE.Color('#042f42') },
      uShallowColor: { value: new THREE.Color('#0e6e7e') },
      // Gradiente do céu: nasce do estadoCeu padrão (dia) — mesma
      // paleta do domo; clima/hora ao vivo via setWaterSkyGradient.
      uSkyZenith: { value: new THREE.Color(ceuPadrao.corZenite) },
      uSkyHorizon: { value: new THREE.Color(ceuPadrao.corHorizonte) },
      uSkyWarm: { value: new THREE.Color(ceuPadrao.corFogQuente) },
      uSunColor: { value: new THREE.Color(ceuPadrao.corSol) },
      // P1 2026-12-18 (decisão Ordax, referência Space): cap .92 +
      // F0 .03 p/ céu refletido mandar no rasante. Candidata antiga
      // cap .65 + tint teal descartada (direção contrária ao visual
      // aprovado). approved=false até aceite visual/GPU no PC.
      uFresnelCap: { value: 0.92 },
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
      // Forças por tier (Reddit itens 1/3/4): nascem cheias;
      // quem aplica o tier é o integrador via
      // setQualidadeEfeitosAgua (SSOT TIERS_CEU).
      uEspumaBandas: { value: 1 },
      uSssCrista: { value: 1 },
      uDitherForca: { value: 1 },
      uGlitterSol: { value: 1 },
      uEspumaSuperficie: { value: 1 },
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
  // Congelado como o retorno do aplicarTierCeu: snapshot mutável
  // por referência declarava força fora da tabela SSOT (99) e
  // approved:true com o uniforme do tier media — divergência
  // silenciosa shader x snapshot e promoção fingida da candidata.
  mesh.userData.qualidadeEfeitos = Object.freeze({
    espumaBandas: 1, sssCrista: 1, dither: 1,
    glitterSol: 1, espumaSuperficie: 1, approved: false,
  });
  mesh.userData.submerso = { blend: 0, janelaSnell: true, approved: false };
  mesh.userData.ceuGradiente = {
    zenite: ceuPadrao.corZenite, horizonte: ceuPadrao.corHorizonte,
    quente: ceuPadrao.corFogQuente, fonte: 'ceu-core:dia',
  };
  // Campo ilegível vale ausente: o são ao lado segue valendo.
  const estadoCeuEntrada = world.estadoCeu === ILEGIVEL_AGUA
    ? null : world.estadoCeu;
  const skyGradient = world.skyGradient === ILEGIVEL_AGUA
    ? null : world.skyGradient;
  if (estadoCeuEntrada || skyGradient) {
    setWaterSkyGradient(mesh, estadoCeuEntrada ?? skyGradient);
  }
  // Campo já assado por quem chama (runtime monta 1×): liga na criação.
  const coastField = fotografarAgua(world.coastField, ['field', 'texture']);
  if (coastField.field && coastField.field !== ILEGIVEL_AGUA) {
    setCoastField(mesh, coastField.field,
      coastField.texture === ILEGIVEL_AGUA ? null : coastField.texture ?? null);
  }
  return mesh;
}

// Liga/desliga a cessão da faixa interna ao halo oficial. Quem sabe
// se há halo de verdade é o runtime (meshes foam do water-core
// carregados + quality); aqui só uniform + registro p/ snapshot.
export function setHaloFoamYield(mesh, active, widthM = 2.4) {
  const destino = destinoAgua(mesh, ['uHaloFoam', 'uHaloWidthM']);
  if (!destino) return false;
  const u = destino.uniforms;
  // Booleano estrito: 'false' é truthy e cedia a faixa interna
  // ao halo declarado desligado (uniforme e snapshot idem).
  const ativo = active === true;
  const escritas = [{ obj: u.uHaloFoam, campo: 'value', valor: ativo ? 1 : 0 }];
  // Teto da faixa é o do validateShoreFoam (widthM ≤ 30 m não é
  // margem): 1e308 ia cru ao uniforme e a cessão engolia a água
  // inteira. Fora do domínio mantém a largura anterior declarada.
  if (typeof widthM === 'number' && Number.isFinite(widthM)
    && widthM > 0 && widthM <= 30) {
    escritas.push({ obj: u.uHaloWidthM, campo: 'value', valor: widthM });
  }
  escritas.push({ obj: destino.userData, campo: 'haloFoam', valor: ativo });
  return aplicarAgua(escritas);
}

// Forças escaláveis dos efeitos Reddit itens 1/3/4 por tier de
// qualidade (SSOT TIERS_CEU: espumaBandas/sssCrista/dither).
// Campo ausente mantém o vigente são; vigente fora de 0..1
// (uniforme envenenado por escrita direta: NaN/'false'/absurdo)
// vale o nascimento cheio declarado (1) — sem isso o setter
// parcial são era barrado p/ sempre pela conferência do NaN e
// o campo são ao lado nunca aplicava. Campo presente fora de
// 0..1 reprova tudo sem mexer (shader e snapshot nunca divergem).
export function setQualidadeEfeitosAgua(mesh, opcoes) {
  const foto = fotografarAgua(opcoes, ['espumaBandas', 'sssCrista', 'dither',
    'glitterSol', 'espumaSuperficie']);
  const destino = destinoAgua(mesh,
    ['uEspumaBandas', 'uSssCrista', 'uDitherForca',
      'uGlitterSol', 'uEspumaSuperficie']);
  if (!destino) return false;
  const mapa = [
    ['espumaBandas', 'uEspumaBandas'],
    ['sssCrista', 'uSssCrista'],
    ['dither', 'uDitherForca'],
    ['glitterSol', 'uGlitterSol'],
    ['espumaSuperficie', 'uEspumaSuperficie'],
  ];
  const vigenteSa = (uniforme) => {
    const valor = lerAgua(destino.uniforms[uniforme], 'value');
    return typeof valor === 'number' && Number.isFinite(valor)
      && valor >= 0 && valor <= 1 ? valor : 1;
  };
  const vigente = {
    espumaBandas: vigenteSa('uEspumaBandas'),
    sssCrista: vigenteSa('uSssCrista'),
    dither: vigenteSa('uDitherForca'),
    glitterSol: vigenteSa('uGlitterSol'),
    espumaSuperficie: vigenteSa('uEspumaSuperficie'),
  };
  for (const [campo] of mapa) {
    const valor = foto[campo];
    if (valor === undefined) continue;
    if (valor === ILEGIVEL_AGUA || typeof valor !== 'number'
      || !Number.isFinite(valor) || valor < 0 || valor > 1) return false;
    vigente[campo] = valor;
  }
  const escritas = mapa.map(([campo, uniforme]) => ({
    obj: destino.uniforms[uniforme], campo: 'value', valor: vigente[campo],
  }));
  escritas.push({
    obj: destino.userData,
    campo: 'qualidadeEfeitos',
    valor: Object.freeze({ ...vigente, approved: false }),
  });
  return aplicarAgua(escritas);
}

// Paleta do refletido: cap do fresnel + tint do refletido,
// validados; invalido nao mexe. Padrao .92/neutro (P1 2026-12-18).
export function setWaterPalette(mesh, opcoes) {
  // Opções fotografadas: campo ilegível vale ausente e o são ao
  // lado segue aplicando; tint mutante é lido 1× por componente.
  const foto = fotografarAgua(opcoes, ['fresnelCap', 'reflectTint']);
  const fresnelCap = foto.fresnelCap === ILEGIVEL_AGUA
    ? null : foto.fresnelCap ?? null;
  const reflectTint = foto.reflectTint === ILEGIVEL_AGUA
    ? null : foto.reflectTint ?? null;
  const destino = destinoAgua(mesh, ['uFresnelCap', 'uReflectTint']);
  if (!destino) return false;
  const u = destino.uniforms;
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
    const lista = listaAgua(reflectTint);
    tint = lista
      ? (lerAgua(lista, 'length') === 3
        ? [lerAgua(lista, 0), lerAgua(lista, 1), lerAgua(lista, 2)] : [])
      : [lerAgua(reflectTint, 'x'), lerAgua(reflectTint, 'y'),
        lerAgua(reflectTint, 'z')];
    if (tint.length !== 3 || tint.some((v) => typeof v !== 'number'
      || !Number.isFinite(v) || v < 0 || v > 2)) return false;
  }
  const tintAtual = fotografarAgua(lerAgua(u.uReflectTint, 'value'),
    ['x', 'y', 'z']);
  // Vigente fora do domínio (uniforme envenenado por escrita
  // direta: NaN/'false'/absurdo) vale o nascimento declarado
  // (cap 0,92, tint neutro 1) e é regravado — sem isso o setter
  // parcial são era barrado p/ sempre pelo irmão envenenado e o
  // campo são nunca aplicava (mesma régua do
  // setQualidadeEfeitosAgua).
  const capVigente = lerAgua(u.uFresnelCap, 'value');
  const capFinal = fresnelCap ?? (finite(capVigente)
    && capVigente >= 0 && capVigente <= 1 ? capVigente : 0.92);
  const tintFinal = tint ?? [tintAtual.x, tintAtual.y, tintAtual.z]
    .map((v) => (finite(v) && v >= 0 && v <= 2 ? v : 1));
  const escritas = [
    { obj: u.uFresnelCap, campo: 'value', valor: capFinal },
    { vetor: lerAgua(u.uReflectTint, 'value'), valores: tintFinal },
  ];
  escritas.push(
    { obj: destino.userData, campo: 'fresnelCap', valor: capFinal },
    { obj: destino.userData, campo: 'reflectTint', valor: [...tintFinal] });
  return aplicarAgua(escritas);
}

// Liga o campo assado da costa (campo-costa-core) nesta malha: shoreDist
// por pixel sempre que há campo; Beer-Lambert/soft edge/espuma só com
// cobertura de fundo medida (hasDepth) — sem fundo, nada de raso
// inventado. texture opcional: sem ela, cria da field aqui.
export function setCoastField(mesh, field, texture = null) {
  // uCorrenteAtiva é opcional nas malhas antigas de teste/runtime:
  // ausente segue ausente, ilegível reprova sem mexer (snapshot
  // declararia corrente que o shader não recebeu).
  const destino = destinoAgua(mesh, ['uCampoCosta', 'uCampoAtivo',
    'uCampoProfundidade', 'uCampoBounds', 'uCampoCaps'], ['uCorrenteAtiva']);
  if (!destino) return false;
  const u = destino.uniforms;
  // Mesma régua única da amostra/textura (campoCostaValido): a
  // conferência local antiga só olhava bounds/caps, então campo
  // manual com dado fora de RGBA8, resolução/capCorrente absurdos
  // ou span minúsculo ativava profundidade/corrente com inverso
  // Infinity no uniforme e snapshot mentiroso — textura explícita
  // pulava a validação que criarTexturaCampoCosta já fazia.
  // Inválido não mexe (mesma régua dos setters irmãos).
  const valido = campoCostaValido(field);
  if (!valido) return false;
  const { bounds } = valido;
  // Textura criada da fotografia validada, não do campo cru:
  // mutante validava um retângulo e texturizava outro dado.
  const tex = texture ?? criarTexturaCampoCosta(THREE, valido);
  if (!tex) return false;
  const escritas = [
    { obj: u.uCampoCosta, campo: 'value', valor: tex },
    { obj: u.uCampoAtivo, campo: 'value', valor: 1 },
    // Booleano estrito já na régua: 'false' (truthy) não liga
    // Beer-Lambert/corrente sem fundo medido/corrente assada.
    { obj: u.uCampoProfundidade, campo: 'value',
      valor: valido.hasDepth ? 1 : 0 },
    { vetor: lerAgua(u.uCampoBounds, 'value'),
      valores: [bounds.minX, bounds.minZ,
        1 / (bounds.maxX - bounds.minX), 1 / (bounds.maxZ - bounds.minZ)] },
    { vetor: lerAgua(u.uCampoCaps, 'value'),
      valores: [valido.capDistM, valido.capDepthM] },
  ];
  if (u.uCorrenteAtiva) {
    escritas.push({ obj: u.uCorrenteAtiva, campo: 'value',
      valor: valido.hasCurrent ? 1 : 0 });
  }
  escritas.push({ obj: destino.userData, campo: 'campoCosta', valor: {
    ativo: true,
    profundidade: valido.hasDepth,
    corrente: valido.hasCurrent,
    width: valido.width, height: valido.height,
    texelM: valido.texelM, depthCoverage: valido.depthCoverage,
    segmentCount: valido.segmentCount,
  } });
  return aplicarAgua(escritas);
}

// Gradiente de céu refletido (item 5 ⭐): aceita o estado do ceu-core
// ({corZenite, corHorizonte, corFogQuente}) ou {zenite, horizonte,
// quente} — hex inteiros 0x000000..0xffffff, validados antes de
// tocar (inválido não mexe). Quem chama a cada troca de clima/hora
// é o integrador (visualLife.setClima -> estadoCeu({clima}) -> aqui);
// sem chamada, vale o dia padrão do ceu-core, nunca cor inventada.
export function setWaterSkyGradient(mesh, cores = {}) {
  const destino = destinoAgua(mesh, ['uSkyZenith', 'uSkyHorizon', 'uSkyWarm'],
    ['uSunColor']);
  if (!destino) return false;
  const u = destino.uniforms;
  // Cores/schema/clima fotografados uma vez: getter hostil em
  // schema/clima lançava depois de já trocar as cores do shader.
  // P0 2026-12-18: corSol viaja na MESMA chave — glitter/janela de
  // Snell seguem o corSol do estadoCeu (laranja no entardecer), não
  // o amarelo-pálido fixo. Ausente (manual antiga) mantém o sol
  // vigente; presente inválida não mexe em nada.
  const foto = fotografarAgua(cores, ['corZenite', 'zenite', 'corHorizonte',
    'horizonte', 'corFogQuente', 'quente', 'corSol', 'schema', 'clima']);
  const zenite = foto.corZenite ?? foto.zenite;
  const horizonte = foto.corHorizonte ?? foto.horizonte;
  const quente = foto.corFogQuente ?? foto.quente;
  const corSol = foto.corSol === ILEGIVEL_AGUA ? null : foto.corSol ?? null;
  const corSolAnterior = lerAgua(
    lerAgua(destino.userData, 'ceuGradiente'), 'corSol');
  const hexOk = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffff;
  if (![zenite, horizonte, quente].every(hexOk)) return false;
  if (corSol !== null && !hexOk(corSol)) return false;
  const escritas = [
    { cor: lerAgua(u.uSkyZenith, 'value'), hex: zenite },
    { cor: lerAgua(u.uSkyHorizon, 'value'), hex: horizonte },
    { cor: lerAgua(u.uSkyWarm, 'value'), hex: quente },
  ];
  if (hexOk(corSol) && u.uSunColor) {
    escritas.push({ cor: lerAgua(u.uSunColor, 'value'), hex: corSol });
  }
  escritas.push(
    { obj: destino.userData, campo: 'ceuGradiente', valor: {
      zenite, horizonte, quente,
      corSol: hexOk(corSol) ? corSol
        : (hexOk(corSolAnterior) ? corSolAnterior : null),
      // Só clima do vocabulário SSOT prova fonte ceu-core: schema
      // válido com clima inventado/gigante ecoava cru no snapshot
      // (proveniência fingida e diagnóstico inchado). Fora do
      // vocabulário vale ilegível declarado, como não-texto.
      fonte: foto.schema === 'boas/ceu-v1'
        ? `ceu-core:${CLIMAS.includes(foto.clima) ? foto.clima : 'ilegivel'}`
        : 'manual',
    } });
  return aplicarAgua(escritas);
}

// Copia o snapshot do wake-core p/ os uniformes desta malha (runtime
// chama 1×/frame; 16 vec4, custo trivial). Snapshot inativo desliga
// o gate no shader — parado sem trilha/splash = visual anterior.
export function setWake(mesh, snapshot) {
  const destino = destinoAgua(mesh, ['uWakeBarco', 'uWakeParams',
    'uWakeCentro', 'uWakeHistorico', 'uWakeSplash']);
  if (!destino) return false;
  const u = destino.uniforms;
  // Snapshot fotografado campo a campo: o validado é o publicado
  // (ativo/barco mutantes abriam gate numa posição e declaravam
  // outra no userData; getter hostil derrubava o frame).
  const foto = fotografarAgua(snapshot, ['ativo', 'barco', 'centro',
    'historico', 'splash', 'carimbosVivos', 'splashVivo']);
  const barco = fotografarAgua(foto.barco, ['x', 'z', 'heading',
    'velocidade', 'intensidade', 'alcanceM']);
  const centro = fotografarAgua(foto.centro, ['x', 'z', 'raioM']);
  if (!objetoAgua(foto.barco) || !objetoAgua(foto.centro)) return false;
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
  const fotografarVec4 = (v) => {
    const lista = listaAgua(v);
    if (!lista || !(lerAgua(lista, 'length') >= 4)) return null;
    const fotoVec = [lerAgua(lista, 0), lerAgua(lista, 1),
      lerAgua(lista, 2), lerAgua(lista, 3)];
    return coordOk(fotoVec[0]) && coordOk(fotoVec[1])
      && finite(fotoVec[2]) && finite(fotoVec[3])
      ? [fotoVec[0], fotoVec[1], fotoVec[2], clamp(fotoVec[3], 0, 1)] : null;
  };
  const morto = [0, 0, -1e9, 0];
  const historicoUniforme = listaAgua(lerAgua(u.uWakeHistorico, 'value'));
  if (!historicoUniforme
    || lerAgua(historicoUniforme, 'length') !== WAKE.historicoN) return false;
  const slots = Array.from({ length: WAKE.historicoN },
    (_, i) => lerAgua(historicoUniforme, i));
  const historicoFoto = listaAgua(foto.historico);
  const escritas = [
    { vetor: lerAgua(u.uWakeBarco, 'value'),
      valores: [barco.x, barco.z,
        Math.sin(barco.heading), Math.cos(barco.heading)] },
    { vetor: lerAgua(u.uWakeParams, 'value'),
      valores: [clamp(barco.velocidade, -9, 9), intensidade,
        clamp(barco.alcanceM, 0, 64), foto.ativo === true ? 1 : 0] },
    { vetor: lerAgua(u.uWakeCentro, 'value'),
      valores: [centro.x, centro.z, raioM, 0] },
  ];
  for (let i = 0; i < slots.length; i += 1) {
    const c = historicoFoto ? lerAgua(historicoFoto, i) : null;
    escritas.push({ vetor: slots[i],
      valores: fotografarVec4(c) ?? morto });
  }
  const splash = fotografarVec4(foto.splash);
  escritas.push({ vetor: lerAgua(u.uWakeSplash, 'value'),
    valores: splash ?? morto });
  escritas.push({ obj: destino.userData, campo: 'wake', valor: {
    ativo: foto.ativo === true,
    intensidade,
    carimbosVivos: finite(foto.carimbosVivos)
      ? clamp(Math.floor(foto.carimbosVivos), 0, slots.length) : 0,
    splashVivo: foto.splashVivo === true && splash !== null,
    raioM,
  } });
  return aplicarAgua(escritas);
}

// Blend submerso da superfície (item 7 ⭐): o runtime chama com o
// mesmo fogBlend que governa fog/caústica/espuma — uma fonte só.
// Blend inválido não mexe; fora de 0..1 é clampado, nunca NaN no shader.
export function setUnderwaterBlend(mesh, blend) {
  const destino = destinoAgua(mesh, ['uUnderwaterBlend']);
  if (!destino) return false;
  // Número não-NaN satura (mesma régua do submerso-core): blend
  // infinito era recusado e a janela de Snell ficava no blend
  // anterior, enquanto 1e308 já saturava em submerso cheio.
  if (typeof blend !== 'number' || Number.isNaN(blend)) return false;
  const valor = Math.min(1, Math.max(0, blend));
  return aplicarAgua([
    { obj: destino.uniforms.uUnderwaterBlend, campo: 'value', valor },
    { obj: destino.userData, campo: 'submerso', valor: {
      blend: valor, janelaSnell: true, approved: false,
    } },
  ]);
}

// Correntes/marés/chuva visuais (item 8): o runtime chama 1×/frame
// com estadoMare(currentsDoc, time) + chuva do clima (ceu-core).
// Inválido não mexe; valores clampados, nunca NaN no shader.
export function setCorrentesVisuais(mesh, opcoes) {
  // Opções fotografadas: campo ilegível vale ausente e o são ao
  // lado segue aplicando (getter hostil derrubava o frame).
  const foto = fotografarAgua(opcoes, ['mareFator', 'nivelMareM', 'chuva']);
  const mareFator = foto.mareFator === ILEGIVEL_AGUA
    ? null : foto.mareFator ?? null;
  const nivelMareM = foto.nivelMareM === ILEGIVEL_AGUA
    ? null : foto.nivelMareM ?? null;
  const chuva = foto.chuva === ILEGIVEL_AGUA ? null : foto.chuva ?? null;
  const destino = destinoAgua(mesh, ['uMareFator', 'uNivelMareM', 'uChuva']);
  if (!destino) return false;
  const u = destino.uniforms;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  // Validar TUDO antes de aplicar: fator válido + nível/chuva
  // inválido retornava false com uniforme já trocado e userData
  // velho (shader e snapshot divergindo, contra o "inválido não
  // mexe" acima) — mesma régua do setWaterPalette.
  if ((mareFator !== null && !finite(mareFator))
    || (nivelMareM !== null && !finite(nivelMareM))
    || (chuva !== null && !finite(chuva))) return false;
  // Vigente fora do domínio (uniforme envenenado por escrita
  // direta: NaN/'false'/absurdo) vale o nascimento declarado
  // (maré 1, nível 0, chuva 0) e é regravado — sem isso o
  // setter parcial são era barrado p/ sempre pelo irmão
  // envenenado (mesma régua do setQualidadeEfeitosAgua).
  const vigenteSa = (uniforme, lo, hi, nascimento) => {
    const valor = lerAgua(u[uniforme], 'value');
    return finite(valor) && valor >= lo && valor <= hi ? valor : nascimento;
  };
  const mareFinal = mareFator !== null
    ? clamp(mareFator, -1, 1) : vigenteSa('uMareFator', -1, 1, 1);
  const nivelFinal = nivelMareM !== null
    ? clamp(nivelMareM, -0.3, 0.3) : vigenteSa('uNivelMareM', -0.3, 0.3, 0);
  const chuvaFinal = chuva !== null
    ? clamp(chuva, 0, 1) : vigenteSa('uChuva', 0, 1, 0);
  const escritas = [
    { obj: u.uMareFator, campo: 'value', valor: mareFinal },
    { obj: u.uNivelMareM, campo: 'value', valor: nivelFinal },
    { obj: u.uChuva, campo: 'value', valor: chuvaFinal },
  ];
  escritas.push({ obj: destino.userData, campo: 'correntesVisuais', valor: {
    mareFator: mareFinal,
    nivelMareM: nivelFinal,
    chuva: chuvaFinal,
    approved: false,
  } });
  return aplicarAgua(escritas);
}
