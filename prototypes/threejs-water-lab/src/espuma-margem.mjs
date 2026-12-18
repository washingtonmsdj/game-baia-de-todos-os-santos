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
  CANDIDATE_SHORE_FOAM, shoreFoamIntensity, shoreFoamQuality,
  validateShoreFoam,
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

// Régua única "o que a câmera principal de fato desenha"
// (objetoDesenha/materialDesenha/materiaisDesenhados), exportada
// p/ a coleta de caústicas reusar sem duplicar: só halo que
// desenha conta como cobertura da margem: mesh/ancestral
// invisível, mesh fora da layer 0 ou material invisível/sem
// cor/transparente com
// opacidade 0 era coletado igual, e o runtime cedia a faixa
// interna da água (syncHaloYield) p/ um halo que não aparece —
// espuma sumia dos dois lados. Sem layers declarado (objeto
// plano de teste) vale o padrão do Three (layer 0).
// Layers de ANCESTRAL não escondem a subárvore: o projectObject
// do Three testa layers por nó e percorre os filhos igual —
// grupo só na layer 2 (exclusão do reflexo) com halo na layer 0
// desenha na vista principal, mas a coleta o descartava e a
// água não cedia a faixa (espuma duplicada). Quem esconde
// subárvore é visible=false; a máscara que importa é a do mesh.
export function objetoDesenha(object) {
  if (!object || typeof object !== 'object') return false;
  // Máscara efetiva do teste bitwise do Three (`mask & cameraMask`,
  // conversão p/ int32): declarada '0'/null/0,5/NaN/2^32 também não
  // desenha na layer 0 — só conferir número coletava halo/fundo
  // ausente como cobertura. Sem layers declarado vale o padrão do
  // Three (layer 0); acesso/conversão que lança (getter/BigInt)
  // também não é prova de desenho. 1,5/'1' têm o bit e desenham.
  try {
    if (object.layers !== undefined
      && ((object.layers?.mask | 0) & 1) === 0) return false;
  } catch { return false; }
  const vistos = new Set();
  for (let node = object; node && !vistos.has(node); node = node.parent) {
    vistos.add(node);
    if (node.visible === false) return false;
  }
  return true;
}

// Material efetivamente desenhado (mesma régua da fachada):
// visible/colorWrite falsy declarado (0/null/'') não desenha —
// o projectObject testa `material.visible` por truthiness e o
// gl.colorMask converte p/ booleano; só barrar `=== false`
// coletava halo/fundo invisível como cobertura. Ausente
// (undefined, objeto plano) vale o default true do Three.
// depthFunc NeverDepth (0) nunca passa — mas só com o teste de
// profundidade ligado: depthTest falsy declarado desliga o teste
// no renderer e o NeverDepth nem é consultado (halo desenha e
// perdia a cobertura; ausente vale o default true do Three).
// Stencil idem: stencilWrite truthy é quem liga o teste, e função
// que nunca passa descarta todo fragmento — NeverStencilFunc 512,
// ou Less/Greater/NotEqual (513/516/517) sem buffer que satisfaça
// (ref & máscara) contra (stencil & máscara): máscara útil 0,
// Greater com ref mascarado 0 (o default do Three) ou Less com
// ref mascarado no teto da máscara útil. A máscara vai crua p/ o
// gl.stencilFunc (GLuint, conversão ToUint32), então declarada
// 0,5/'0'/NaN/null/2^32/0x100 também mascara p/ útil 0 — só
// conferir `=== 0` coletava halo/fundo invisível como cobertura
// (mesma régua da fachada); 1,5/'1'/-1 têm bit efetivo e ref fora
// do extremo seguem desenhando. Sem stencilWrite o Never não
// barra. alphaHash truthy (o renderer liga o chunk por
// !!material.alphaHash) com opacidade < 1e-6 descarta tudo no
// shader dos materiais com o chunk (Basic/Lambert/Matcap/Phong/
// Standard/Toon — inclui todos que recebem espuma/caústica),
// mesmo opaco/NoBlending. alphaTest acima da opacidade descarta
// todo fragmento (diffuse.a = opacity × boasFoam ≤ opacity);
// opacidade ≤0/NaN some quando o blending de fato usa o alpha —
// transparente, aditivo (2) mesmo opaco (o renderer só força
// NoBlending p/ Normal opaco, e só com transparent === false
// exato: falsy declarado 0/null/'' mantém o blending Normal
// ligado e o alpha 0 devolve o fundo intacto; ausente vale o
// default false do Three e desenha sólido) e
// subtrativo/multiplicativo (3/4) premultiplicados. NoBlending
// (0) ignora o alpha: halo desenha sólido. CustomBlending (5)
// identidade idem (mesma régua da fachada): fonte zerada +
// destino unitário com equação Add/Max/ReverseSubtract
// (100/104/102) devolve o fundo intacto p/ qualquer
// cor/opacidade; Min/Subtract (103/101) pintam e desenham.
const blendingCustomIdentidade = (material) => {
  if (material.blending !== 5
    || !(material.blendEquation === 100
      || material.blendEquation === 104
      || material.blendEquation === 102)) return false;
  const alphaZero = material.opacity === 0;
  const corConstante = material.blendColor;
  const constantePreta = corConstante?.r === 0
    && corConstante?.g === 0 && corConstante?.b === 0;
  const constanteBranca = corConstante?.r === 1
    && corConstante?.g === 1 && corConstante?.b === 1;
  const fonteZerada = material.blendSrc === 200 // ZeroFactor
    || (material.blendSrc === 213 && material.blendAlpha === 0)
    || (material.blendSrc === 214 && material.blendAlpha === 1)
    || (material.blendSrc === 211 && constantePreta)
    || (material.blendSrc === 212 && constanteBranca)
    || (alphaZero
      && (material.blendSrc === 204 // SrcAlphaFactor
        || material.blendSrc === 210 // SrcAlphaSaturateFactor
        || (material.premultipliedAlpha
          && (material.blendSrc === 201 // OneFactor
            || material.blendSrc === 202)))); // SrcColorFactor
  const destinoUnitario = material.blendDst === 201 // OneFactor
    || (material.blendDst === 213 && material.blendAlpha === 1)
    || (material.blendDst === 214 && material.blendAlpha === 0)
    || (material.blendDst === 211 && constanteBranca)
    || (material.blendDst === 212 && constantePreta)
    || (alphaZero && material.blendDst === 205); // OneMinusSrcAlphaFactor
  return fonteZerada && destinoUnitario;
};
// Stencil ligado que nunca passa (ver acima): máscara GLuint
// (ToUint32) só vale nos 8 bits do buffer, ref GLint clampado a
// eles. Acesso/conversão que lança (getter/BigInt) também não é
// prova de desenho.
const stencilNuncaPassa = (material) => {
  if (!material.stencilWrite) return false;
  if (material.stencilFunc === 512) return true; // NeverStencilFunc
  if (!(material.stencilFunc === 513 // LessStencilFunc
    || material.stencilFunc === 516 // GreaterStencilFunc
    || material.stencilFunc === 517)) return false; // NotEqualStencilFunc
  let mascaraUtil = 0, refMascarado = 0;
  try {
    const mascara = material.stencilFuncMask >>> 0;
    mascaraUtil = mascara & 0xff;
    const ref = Math.min(0xff, Math.max(0, material.stencilRef | 0));
    refMascarado = ref & mascara;
  } catch { return true; }
  if (material.stencilFunc === 516) return refMascarado === 0;
  if (material.stencilFunc === 513) return refMascarado >= mascaraUtil;
  return mascaraUtil === 0;
};
export const materialDesenha = (material) => (material.visible === undefined
    || Boolean(material.visible))
  && (material.colorWrite === undefined || Boolean(material.colorWrite))
  && !(material.depthFunc === 0
    && (material.depthTest === undefined || Boolean(material.depthTest)))
  && !stencilNuncaPassa(material)
  && !(material.alphaHash && material.opacity !== undefined
    && material.opacity < 1e-6
    && (material.isMeshBasicMaterial || material.isMeshLambertMaterial
      || material.isMeshMatcapMaterial || material.isMeshPhongMaterial
      || material.isMeshStandardMaterial || material.isMeshToonMaterial))
  && !(material.alphaTest > 0
    && (material.opacity ?? 1) < material.alphaTest)
  && !(material.blending !== 0
    && material.opacity !== undefined && !(material.opacity > 0)
    && ((material.transparent !== false
        && material.transparent !== undefined)
      || material.blending === 2
      || (material.premultipliedAlpha
        && (material.blending === 3 || material.blending === 4))))
  && !blendingCustomIdentidade(material);

// Primcount efetivo de uma InstancedBufferGeometry (régua única
// p/ espuma/fachada/merge de cidade): o renderer desenha
// min(instanceCount, _maxInstanceCount) instâncias, e o teto só
// nasce de atributo instanciado (count × meshPerAttribute).
// instanceCount Infinity é o PADRÃO da geometria: sem atributo
// instanciado que o limite, o primcount Infinity vira 0 na
// conversão WebIDL do drawArraysInstanced e nada desenha — mas
// a coleta tratava Infinity como desenho (48 janelas flutuando
// na sonda, merge ressuscitando o volume). Atributo instanciado
// com count 0 limita a 0 idem. Contagem finita >= 1 sem atributo
// desenha (primcount finito) e Infinity limitado por atributo
// com count >= 1 também. O primcount limitado é GLsizei
// (conversão p/ int32, mesma régua do InstancedMesh abaixo e da
// sombra): instanceCount/teto 2^31/2^32 não desenham e 2^32+1
// desenha 1 — o floor cru contava bilhões e coletava halo/fundo
// fantasma como cobertura, cedendo a faixa interna da água.
// Acesso/conversão que lança (getter/Symbol/BigInt) também não
// é prova de desenho.
export function primcountGeometriaInstanciada(geometry) {
  try {
    if (!geometry?.isInstancedBufferGeometry) return 1;
    let teto = geometry._maxInstanceCount;
    if (teto === undefined) {
      for (const atributo of Object.values(geometry.attributes ?? {})) {
        const instanciado = atributo?.isInstancedBufferAttribute
          ? atributo
          : (atributo?.data?.isInstancedInterleavedBuffer
            ? atributo.data : null);
        if (!instanciado) continue;
        const limite = instanciado.count * (instanciado.meshPerAttribute ?? 1);
        teto = teto === undefined ? limite : Math.min(teto, limite);
      }
    }
    const bruto = Math.min(geometry.instanceCount, teto ?? Infinity);
    const efetivo = bruto | 0;
    return efetivo > 0 ? efetivo : 0;
  } catch { return 0; }
}

// Materiais que o renderer desenha NESTE mesh: array só desenha
// pelos grupos da geometria dentro do drawRange — foam sem grupo
// (ou grupo count 0/fora do drawRange) era coletado igual e o
// runtime cedia a faixa p/ halo ausente. Sem geometria declarada
// (objeto plano de teste) vale a lista crua; geometria real do
// GLB sempre declara índice/posição e grupos.
export function materiaisDesenhados(object) {
  if (!object || typeof object !== 'object') return [];
  const list = Array.isArray(object.material) ? object.material : [object.material];
  const geometry = object.geometry;
  // Instanciado sem instância desenhada (mesma régua da fachada):
  // primcount efetivo 0 (instanceCount < 1, Infinity sem atributo
  // instanciado que o limite, atributo instanciado vazio) e
  // InstancedMesh com count < 1 não desenham nada no renderer,
  // mas o halo era coletado e o runtime cedia a faixa interna da
  // água p/ cobertura ausente.
  if (primcountGeometriaInstanciada(geometry) === 0) return [];
  // Primcount efetivo do InstancedMesh é GLsizei (conversão p/
  // int32, mesma régua da fachada): Infinity/'Infinity'/2^32
  // viram 0 e 2^31 vira negativo — nada desenha, mas só exigir
  // count >= 1 coletava halo/fundo fantasma como cobertura e a
  // água cedia a faixa. 1,5/'2'/true desenham 1/2/1 e seguem
  // coletando; acesso/conversão que lança (getter/BigInt) também
  // não é prova de desenho.
  if (object.isInstancedMesh) {
    let primcount = 0;
    try { primcount = object.count | 0; } catch { /* sem desenho */ }
    if (!(primcount > 0)) return [];
  }
  if (!geometry) return list;
  const total = geometry.index ? geometry.index.count
    : geometry.attributes?.position?.count;
  if (!(total > 0)) return [];
  const range = geometry.drawRange || {};
  // start +Infinity também não desenha: o renderer desenha
  // [max(0,start), start+count) clampado no total, janela vazia
  // — tratar como 0 coletava a geometria inteira como cobertura.
  // count +Infinity é o padrão legítimo e segue desenhando tudo.
  if (Number.isNaN(range.start) || range.start === -Infinity
      || range.start === Infinity
      || Number.isNaN(range.count) || range.count === -Infinity) return [];
  const inicioBruto = Number.isFinite(range.start) ? range.start : 0;
  const inicio = Math.min(total, Math.max(0, inicioBruto));
  const fim = range.count === Infinity ? total
    : Number.isFinite(range.count)
      ? Math.min(total, Math.max(inicio, inicioBruto + range.count))
      : total;
  if (fim - inicio < 3) return [];
  if (!Array.isArray(object.material)) return list;
  const desenhados = [];
  for (const grupo of geometry.groups || []) {
    if (!Number.isFinite(grupo?.start)
        || !(Number.isFinite(grupo?.count) || grupo?.count === Infinity)) continue;
    const gi = Math.max(inicio, grupo.start);
    const gf = Math.min(fim, grupo.start + grupo.count);
    const material = object.material[grupo.materialIndex];
    if (gf - gi >= 3 && material && !desenhados.includes(material)) {
      desenhados.push(material);
    }
  }
  return desenhados;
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
    if (!object?.isMesh || !objetoDesenha(object)) return;
    const list = materiaisDesenhados(object);
    let counted = false;
    for (const material of list) {
      if (!materialRecebeEspuma(material) || !materialDesenha(material)) continue;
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

// Nível inválido (NaN/Infinity/coagido) ia cru p/ o uniforme e o
// smoothstep do fade vertical devolvia NaN com força > 0 — alpha
// envenenado no halo. Sem prova de nível, vale o padrão declarado.
const nivelValido = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0.35);

function makeUniforms(config, waterLevel) {
  return {
    uFoamTime: { value: 0 },
    uFoamStrength: { value: 0 },
    uFoamScale: { value: config.scale },
    uFoamWaterLevel: { value: nivelValido(waterLevel) },
    uFoamColor: { value: { x: config.color[0], y: config.color[1], z: config.color[2] } },
  };
}

// Aplica num material de foam. Idempotente; preserva onBeforeCompile
// anterior (ex.: caústica, se um dia dividirem material). quality
// 'off' não injeta nada. Halo vira transparente sem escrever depth:
// espuma sobre a água não pode furar o fundo nem o cais no depth.
export function applyShoreFoam(material, opcoes) {
  const {
    config = CANDIDATE_SHORE_FOAM, waterLevel = 0.35, quality = 'medium',
  } = opcoes ?? {};
  // Qualidade fora do vocabulário = 'off': não injeta nem muta o
  // material (antes injetava com força 0 permanente: transparent/
  // depthWrite trocados e alpha zerado no halo).
  const q = shoreFoamQuality(quality);
  if (!material || q === 'off' || material.userData?.boasShoreFoam) return material;
  if (!validateShoreFoam(config).ok) return material; // dado inválido = sem espuma
  material.userData = material.userData ?? {};
  const uniforms = makeUniforms(config, waterLevel);
  material.userData.boasShoreFoam = { config, quality: q, uniforms };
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
  material.customProgramCacheKey = () => `${prevKey?.() ?? ''}|boas-shore-foam-${q}`;
  material.needsUpdate = true;
  return material;
}

// Controlador com refcount (streaming): unload de um setor não apaga
// material compartilhado; no zero, força zerada. Snapshot p/ smoke
// provar espuma real (materiais/meshes), não só flag ligada.
export function createShoreFoamController(entrada) {
  const {
    config = CANDIDATE_SHORE_FOAM, waterLevel = 0.35, quality = 'medium',
  } = entrada ?? {};
  const materials = new Map(); // material -> refcount
  const q = shoreFoamQuality(quality); // inválida = 'off' declarado no snapshot
  let state = { enabled: q !== 'off', quality: q, intensity: 0, time: 0 };
  return {
    register(material) {
      if (applyShoreFoam(material, { config, waterLevel, quality: q })?.userData?.boasShoreFoam) {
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
    update(opcoes) {
      const { time = 0, sunElevationDeg = 55, underwaterBlend = 0 } = opcoes ?? {};
      // Tempo inválido = 0 (mesma régua das caústicas): NaN/Infinity/
      // coagido ia cru p/ uFoamTime e p/ o snapshot. Config inválida
      // (ex.: null vindo do dado) não lança nem inventa espuma:
      // intensidade/força zeradas, como no applyShoreFoam.
      const t = Number.isFinite(time) ? time : 0;
      const cfgOk = validateShoreFoam(config).ok;
      const intensity = cfgOk ? shoreFoamIntensity({
        distanceToShoreM: Math.min(0.5, config.widthM / 2),
        time: t, sunElevationDeg, underwaterBlend, quality: q, config,
      }) : 0;
      // Normaliza p/ a crista na margem chegar perto de strength.
      const strength = cfgOk
        ? Math.min(1, intensity / Math.max(config.strength, 1e-6)) : 0;
      // Tempo gigante × speed estoura p/ Infinity no float32 do
      // uniforme (sin NaN no GLSL): produto fora do float32 vira
      // fase 0, mesma régua do tempo inválido.
      const tempoShader = cfgOk && Number.isFinite(Math.fround(t * config.speed))
        ? t * config.speed : 0;
      for (const m of materials.keys()) {
        const u = m.userData.boasShoreFoam.uniforms;
        u.uFoamTime.value = tempoShader;
        u.uFoamStrength.value = strength;
      }
      state = { enabled: q !== 'off' && intensity > 0, quality: q, intensity, time: t };
      return { ...state };
    },
    get snapshot() { return { ...state, materials: materials.size }; },
  };
}
