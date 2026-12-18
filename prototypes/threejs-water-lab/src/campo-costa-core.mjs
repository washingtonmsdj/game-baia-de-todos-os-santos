// Bay of All Saints — campo assado da costa (água item 3 ⭐, núcleo puro).
// Sem Three/Rapier: distância à margem + profundidade do fundo num campo
// RG8 amostrado por pixel no shader da água (1 fetch, zero passe novo).
// Substitui o proxy horizontal (aShoreDist por vértice de ~8 m) por
// profundidade verdadeira: Beer–Lambert por canal, soft intersection
// (alpha→0 no raso, sem linha dura água×cais/estaca) e espuma de
// interseção onde o fundo está a <0,35 m. Item 4 fundiu o campo das
// caústicas aqui: o canal R (shoreDist, mesmo teto de 60 m) alimenta
// também caústica e banda molhada do cais (causticas-three) — uma
// textura, uma fonte; o campo R8 próprio das caústicas foi removido.
// Item 8: canais B/A = vetor base da corrente (correntes-visuais-core,
// maré=1; o shader multiplica pelo fator de maré do frame) — RGBA8,
// mesmo fetch. Sem correnteAt, B/A = 0,5 (vetor zero) e hasCurrent=false.

export const COAST_FIELD_SCHEMA = 'boas/coast-field-v1';

// Teto de leitura dos segmentos de margem (mesmo valor do
// SHORE_SEGMENTS_MAX de water.js, que importa este núcleo — a
// constante mora aqui p/ não criar ciclo): coastline densa real
// fica na casa de ~150 mil segmentos, então 1 milhão é folga p/
// cidade maior em qualquer tier (GTX 750 é piso, não teto) sem
// deixar a fotografia da lista unbounded no boot do setor.
export const SEGMENTOS_CAMPO_COSTA_MAX = 1_000_000;

// Candidato (NÃO aprovado): extinção de baía turva — vermelho morre
// primeiro (a ~6 m, pé do cais, sobra ~4% do vermelho e ~38% do azul).
// Promover só com foto do píer/estaca em ?water=1 (gate humano).
export const CANDIDATE_COAST_FIELD = Object.freeze({
  schema: COAST_FIELD_SCHEMA,
  approved: false,
  capDistM: 60,          // teto do canal R (mesmo do aShoreDist/campo caústicas)
  capDepthM: 20,         // teto do canal G (batimetria candidata chega a −16 m)
  cellM: 1.5,            // célula alvo: anel de estaca pede ~1,5 m, não 3,5 m
  maxRes: 512,           // 512² RG8 = 0,5 MB; bounds maiores engrossam a célula
  paddingM: 44,          // além da banda: fora do campo = longe/fundo por construção
  // Freeze fundo: array aninhado mutável deixava importador zerar a
  // extinção do vermelho e invalidar/mudar a candidata p/ todos.
  extincao: Object.freeze([0.55, 0.28, 0.16]), // 1/m por canal RGB (Beer–Lambert)
  softEdgeM: 0.15,       // alpha 0→cheio nos primeiros 0,15 m de profundidade
  foamDepthM: 0.35,      // espuma de interseção abaixo desta profundidade
  alphaRaso: 0.38,       // alpha no raso (fundo aparece), fundo = 0,99
  capCorrenteMS: 2.5,    // teto B/A (mesmo teto de sampleCurrent)
});

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// Leitura protegida campo a campo, uma única vez (mesma régua dos
// núcleos irmãos da água): getter hostil derrubava validador/óptica/
// GLSL/criador com boom, e getter mutante validava um valor e usava
// outro — alphaRaso validado 0,38 publicava alpha 1e308 e softEdgeM
// mutante gerava literal GLSL inválido (1e+308.0). A fotografia é a
// config validada E a usada; campo ilegível vale ausente (reprova
// nomeado no gate / cai no candidato nos consumidores).
const ler = (obj, campo) => {
  try { return obj?.[campo]; } catch { return undefined; }
};
const fotografarExtincao = (valor) => {
  try {
    if (!Array.isArray(valor) || valor.length !== 3) return valor;
  } catch { return undefined; }
  return [ler(valor, 0), ler(valor, 1), ler(valor, 2)];
};
const fotografarConfig = (doc) => ({
  schema: ler(doc, 'schema'),
  approved: ler(doc, 'approved'),
  capDistM: ler(doc, 'capDistM'),
  capDepthM: ler(doc, 'capDepthM'),
  cellM: ler(doc, 'cellM'),
  maxRes: ler(doc, 'maxRes'),
  paddingM: ler(doc, 'paddingM'),
  extincao: fotografarExtincao(ler(doc, 'extincao')),
  softEdgeM: ler(doc, 'softEdgeM'),
  foamDepthM: ler(doc, 'foamDepthM'),
  alphaRaso: ler(doc, 'alphaRaso'),
  capCorrenteMS: ler(doc, 'capCorrenteMS'),
});
const configValidaOuCandidata = (config) => {
  const foto = fotografarConfig(config);
  return validateCoastField(foto).ok ? foto : CANDIDATE_COAST_FIELD;
};

export function validateCoastField(docBruto) {
  const doc = fotografarConfig(docBruto);
  const errors = [];
  if (doc.schema !== COAST_FIELD_SCHEMA) errors.push('schema');
  // approved coagido ('false' truthy) promovia a candidata no
  // snapshot sem gate humano; ausente segue dado antigo (régua
  // da borda-cais), presente só vale booleano de verdade.
  if (doc.approved !== undefined && typeof doc.approved !== 'boolean') {
    errors.push('approved deve ser boolean');
  }
  const inRange = (v, lo, hi) => finite(v) && v >= lo && v <= hi;
  if (!inRange(doc.capDistM, 10, 200)) errors.push('capDistM fora 10..200');
  if (!inRange(doc.capDepthM, 2, 60)) errors.push('capDepthM fora 2..60');
  if (!inRange(doc.cellM, 0.5, 8)) errors.push('cellM fora 0.5..8');
  if (!Number.isInteger(doc.maxRes) || !inRange(doc.maxRes, 16, 1024)) {
    errors.push('maxRes inteiro fora 16..1024');
  }
  if (!inRange(doc.paddingM, 0, 200)) errors.push('paddingM fora 0..200');
  if (!Array.isArray(doc.extincao) || doc.extincao.length !== 3
    || doc.extincao.some((c) => !inRange(c, 0, 3))
    || !(doc.extincao[0] >= doc.extincao[1] && doc.extincao[1] >= doc.extincao[2])) {
    errors.push('extincao [r,g,b] 0..3 com r>=g>=b (vermelho morre primeiro)');
  }
  if (!inRange(doc.softEdgeM, 0.01, 1)) errors.push('softEdgeM fora 0.01..1');
  // >0,05 estrito: igual à borda inicial, smoothstep(0.05,0.05) é
  // indefinido no GLSL e NaN no espelho CPU.
  if (!inRange(doc.foamDepthM, 0.051, 2)) errors.push('foamDepthM fora 0.051..2');
  if (!inRange(doc.alphaRaso, 0, 1)) errors.push('alphaRaso fora 0..1');
  // Opcional p/ config antiga sem o campo (default do candidato).
  if (doc.capCorrenteMS !== undefined && !inRange(doc.capCorrenteMS, 0.1, 3)) {
    errors.push('capCorrenteMS fora 0.1..3');
  }
  return { ok: errors.length === 0, errors };
}

// Assa o campo (CPU, uma vez no load do setor): R = shoreDist/capDist,
// G = profundidade/capDepth, B/A = vetor base da corrente codificado
// (correnteAt(x,z) -> {vx,vz} m/s, maré=1), RGBA8 (4 bytes/texel).
// depthAt(x,z) -> profundidade em metros (>=0) ou null = sem dado de
// fundo. Sem dado NÃO vira raso inventado: codifica fundo (capDepth) e
// conta na cobertura — soft edge/espuma só onde há fundo medido.
// depthAt só é chamado onde shoreDist <= capDist (perto da margem, onde
// profundidade muda o pixel); longe é fundo por construção e o sampler
// de chão (triângulos por célula) não paga o campo inteiro no load.
// Sem segmentos válidos devolve null: a água segue no proxy antigo.
export function createCoastField(segments, opcoes) {
  // Opções fotografadas campo a campo: getter hostil em depthAt/
  // config derrubava o load do setor; ilegível vale ausente.
  const depthAt = ler(opcoes, 'depthAt') ?? null;
  const correnteAt = ler(opcoes, 'correnteAt') ?? null;
  const cfg = configValidaOuCandidata(
    ler(opcoes, 'config') ?? CANDIDATE_COAST_FIELD);
  // Mesmo teto de sanidade da extração da coastline (distancia-
  // coastline-core/coastCore/water: 50 km): segmento finito absurdo
  // (1e308) que chegue direto aqui envenenava os bounds do campo
  // (texel de ~2e305 m) e a margem válida a 2 m lia shoreDist/depth
  // nos tetos — soft edge/espuma de interseção/caústica desligados
  // em silêncio, hasDepth=false mesmo com fundo medido. Segmento
  // absurdo é pulado como ilegível; o válido segue. Lista que não
  // é array (dado malformado) é sem segmento, não lançamento.
  const coordOk = (v) => finite(v) && Math.abs(v) <= 50000;
  // Segmento fotografado uma vez: getter hostil derrubava o criador
  // e mutante validava uma coordenada e assava outra.
  const lista = (() => {
    try { return Array.isArray(segments) ? segments : []; } catch { return []; }
  })();
  // Sem teto de contagem, lista esparsa com length de 50 milhões
  // travava o boot ~13 s fotografando buraco no .map (elo restante
  // do teto já fechado nos segmentos de water.js): a leitura para
  // no teto, o truncamento é declarado no retorno e o válido
  // dentro dele segue exato. Buraco/não-objeto pula sem fotografia.
  const totalSegs = ler(lista, 'length');
  const segmentosTruncados = Number.isInteger(totalSegs)
    && totalSegs > SEGMENTOS_CAMPO_COSTA_MAX;
  const segs = [];
  if (Number.isInteger(totalSegs) && totalSegs >= 0) {
    const limiteSegs = Math.min(totalSegs, SEGMENTOS_CAMPO_COSTA_MAX);
    for (let i = 0; i < limiteSegs; i += 1) {
      const bruto = ler(lista, i);
      if (!bruto || typeof bruto !== 'object') continue;
      const s = {
        ax: ler(bruto, 'ax'), az: ler(bruto, 'az'),
        bx: ler(bruto, 'bx'), bz: ler(bruto, 'bz'),
      };
      if (coordOk(s.ax) && coordOk(s.az) && coordOk(s.bx) && coordOk(s.bz)) {
        segs.push(s);
      }
    }
  }
  if (!segs.length) return null;
  const { capDistM, capDepthM, cellM, maxRes, paddingM } = cfg;
  const capCorrenteMS = cfg.capCorrenteMS ?? CANDIDATE_COAST_FIELD.capCorrenteMS;
  let minX = Infinity; let minZ = Infinity; let maxX = -Infinity; let maxZ = -Infinity;
  for (const s of segs) {
    minX = Math.min(minX, s.ax, s.bx); maxX = Math.max(maxX, s.ax, s.bx);
    minZ = Math.min(minZ, s.az, s.bz); maxZ = Math.max(maxZ, s.az, s.bz);
  }
  minX -= paddingM; minZ -= paddingM; maxX += paddingM; maxZ += paddingM;
  // Span degenerado/minúsculo (paddingM=0 válido no gate + margem
  // reta horizontal/vertical ou ponto) gerava bounds com max<=min ou
  // inverso Infinity no float32 — campo que o próprio
  // campoCostaValido rejeita: amostra/textura null e soft
  // edge/espuma desligados mesmo com fundo medido. Span menor que a
  // célula expande centrado até ela; campo normal não muda.
  if (maxX - minX < cellM) {
    const centroX = (minX + maxX) / 2;
    minX = centroX - cellM / 2; maxX = centroX + cellM / 2;
  }
  if (maxZ - minZ < cellM) {
    const centroZ = (minZ + maxZ) / 2;
    minZ = centroZ - cellM / 2; maxZ = centroZ + cellM / 2;
  }
  const width = Math.min(maxRes, Math.max(2, Math.round((maxX - minX) / cellM)));
  const height = Math.min(maxRes, Math.max(2, Math.round((maxZ - minZ) / cellM)));
  const boxes = segs.map((s) => ({
    ax: s.ax, az: s.az,
    minX: Math.min(s.ax, s.bx) - capDistM, maxX: Math.max(s.ax, s.bx) + capDistM,
    minZ: Math.min(s.az, s.bz) - capDistM, maxZ: Math.max(s.az, s.bz) + capDistM,
    dx: s.bx - s.ax, dz: s.bz - s.az,
  }));
  for (const b of boxes) b.len2 = b.dx * b.dx + b.dz * b.dz;
  const data = new Uint8Array(width * height * 4);
  const cap2 = capDistM * capDistM;
  let depthSamples = 0; let depthKnown = 0; let currentSamples = 0;
  // Sampler que lança não derruba o load do setor: desliga na 1ª
  // falha e a cobertura declara o resto como sem dado.
  let depthAtAtivo = typeof depthAt === 'function';
  let correnteAtAtivo = typeof correnteAt === 'function';
  for (let j = 0; j < height; j += 1) {
    const z = minZ + ((j + 0.5) / height) * (maxZ - minZ);
    const rowBoxes = boxes.filter((b) => z >= b.minZ && z <= b.maxZ);
    for (let i = 0; i < width; i += 1) {
      const x = minX + ((i + 0.5) / width) * (maxX - minX);
      let best2 = cap2;
      for (const b of rowBoxes) {
        if (x < b.minX || x > b.maxX) continue;
        const t = b.len2 > 0
          ? Math.min(1, Math.max(0, ((x - b.ax) * b.dx + (z - b.az) * b.dz) / b.len2))
          : 0;
        const ex = x - (b.ax + b.dx * t);
        const ez = z - (b.az + b.dz * t);
        const d2 = ex * ex + ez * ez;
        if (d2 < best2) best2 = d2;
      }
      const dist = Math.sqrt(best2);
      let depth = capDepthM;
      if (depthAtAtivo && dist < capDistM) {
        depthSamples += 1;
        let d = null;
        try { d = depthAt(x, z); } catch { depthAtAtivo = false; }
        if (finite(d)) {
          depthKnown += 1;
          depth = Math.min(capDepthM, Math.max(0, d));
        }
      }
      // Corrente base em todo texel (a zona pode cobrir água longe da
      // margem dentro dos bounds); fora dos bounds o shader lê zero.
      let cvx = 0; let cvz = 0;
      if (correnteAtAtivo) {
        let c = null;
        try { c = correnteAt(x, z); } catch { correnteAtAtivo = false; }
        // Resultado fotografado: getter hostil/mutante no vetor do
        // sampler lançava fora do try / validava um vetor e assava outro.
        const vx = ler(c, 'vx'); const vz = ler(c, 'vz');
        if (finite(vx) && finite(vz)) { cvx = vx; cvz = vz; }
        if (cvx !== 0 || cvz !== 0) currentSamples += 1;
      }
      const enc = (v) => Math.round(
        (Math.min(1, Math.max(-1, v / capCorrenteMS)) * 0.5 + 0.5) * 255);
      const idx = (j * width + i) * 4;
      data[idx] = Math.round((dist / capDistM) * 255);
      data[idx + 1] = Math.round((depth / capDepthM) * 255);
      data[idx + 2] = enc(cvx);
      data[idx + 3] = enc(cvz);
    }
  }
  return {
    data, width, height, capDistM, capDepthM, capCorrenteMS,
    segmentCount: segs.length,
    segmentosTruncados,
    bounds: { minX, minZ, maxX, maxZ },
    texelM: { x: (maxX - minX) / width, z: (maxZ - minZ) / height },
    // Cobertura honesta p/ snapshot: fração dos texels perto da margem
    // com fundo medido (o resto é fundo assumido, declarado).
    depthCoverage: depthSamples ? depthKnown / depthSamples : 0,
    depthSamples,
    hasDepth: depthKnown > 0,
    hasCurrent: currentSamples > 0,
    currentSamples,
    config: cfg,
  };
}

// Régua única do campo amostrável/texturizável/consumível pelos
// shaders da água e das caústicas (createCoastField só emite campo
// nela): bounds no teto da coastline + padding máximo, resolução no
// teto do maxRes, caps na faixa do validateCoastField e dado RGBA8
// de verdade. Sem o tipo do dado, array comum/esparso/Float32
// passava no comprimento e o /255 da amostra devolvia
// shoreDist/depth/corrente acima dos tetos (9999 -> 2352 m/784 m/
// 273 m/s) ou NaN — e a textura declarava o mesmo campo quebrado.
// Span minúsculo idem: o inverso que os shaders recebem como
// uniforme estourava p/ Infinity no float32. Metadado de snapshot
// sai saneado/derivado daqui, nunca cru do campo manual.
export function campoCostaValido(field) {
  try {
    // Fotografia única: bounds/metadados relidos crus deixavam getter
    // mutante validar um retângulo e a amostra usar outro.
    const boundsBrutos = ler(field, 'bounds');
    const bounds = boundsBrutos ? {
      minX: ler(boundsBrutos, 'minX'), maxX: ler(boundsBrutos, 'maxX'),
      minZ: ler(boundsBrutos, 'minZ'), maxZ: ler(boundsBrutos, 'maxZ'),
    } : null;
    const width = ler(field, 'width');
    const height = ler(field, 'height');
    const data = ler(field, 'data');
    const capDistM = ler(field, 'capDistM');
    const capDepthM = ler(field, 'capDepthM');
    const capCorrenteMS = ler(field, 'capCorrenteMS')
      ?? CANDIDATE_COAST_FIELD.capCorrenteMS;
    const depthCoverage = ler(field, 'depthCoverage');
    const segmentCount = ler(field, 'segmentCount');
    const segmentosTruncados = ler(field, 'segmentosTruncados');
    const hasDepth = ler(field, 'hasDepth');
    const hasCurrent = ler(field, 'hasCurrent');
    const coordOk = (v) => finite(v) && Math.abs(v) <= 50200;
    if (!bounds || ![bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].every(coordOk)
      || !(bounds.maxX > bounds.minX) || !(bounds.maxZ > bounds.minZ)
      || !Number.isFinite(Math.fround(1 / (bounds.maxX - bounds.minX)))
      || !Number.isFinite(Math.fround(1 / (bounds.maxZ - bounds.minZ)))
      || !Number.isInteger(width) || width < 1 || width > 1024
      || !Number.isInteger(height) || height < 1 || height > 1024
      || !(data instanceof Uint8Array || data instanceof Uint8ClampedArray)
      || data.length < width * height * 4
      || !finite(capDistM) || capDistM < 10 || capDistM > 200
      || !finite(capDepthM) || capDepthM < 2 || capDepthM > 60
      || !finite(capCorrenteMS) || capCorrenteMS < 0.1 || capCorrenteMS > 3) return null;
    return {
      bounds, width, height, data, capDistM, capDepthM, capCorrenteMS,
      texelM: {
        x: (bounds.maxX - bounds.minX) / width,
        z: (bounds.maxZ - bounds.minZ) / height,
      },
      depthCoverage: finite(depthCoverage)
        && depthCoverage >= 0 && depthCoverage <= 1
        ? depthCoverage : 0,
      // Acima do teto de leitura o criador nunca emite: contagem
      // manual absurda é metadado fingido, vale 0 declarado.
      segmentCount: Number.isInteger(segmentCount) && segmentCount >= 0
        && segmentCount <= SEGMENTOS_CAMPO_COSTA_MAX
        ? segmentCount : 0,
      segmentosTruncados: segmentosTruncados === true,
      hasDepth: hasDepth === true,
      hasCurrent: hasCurrent === true,
    };
  } catch { return null; }
}

// Amostra bilinear CPU (referência do LinearFilter do GLSL).
// Fora dos bounds = longe e fundo (tetos), nunca raso inventado.
export function sampleCoastField(field, x, z) {
  if (!finite(x) || !finite(z)) return null;
  const valido = campoCostaValido(field);
  if (!valido) return null;
  const { bounds, width, height, data, capDistM, capDepthM, capCorrenteMS } = valido;
  const u = ((x - bounds.minX) / (bounds.maxX - bounds.minX)) * width - 0.5;
  const v = ((z - bounds.minZ) / (bounds.maxZ - bounds.minZ)) * height - 0.5;
  if (u < -0.5 || v < -0.5 || u > width - 0.5 || v > height - 0.5) {
    return { shoreDistM: capDistM, depthM: capDepthM, current: { vx: 0, vz: 0, speed: 0 } };
  }
  const i0 = Math.min(width - 1, Math.max(0, Math.floor(u)));
  const j0 = Math.min(height - 1, Math.max(0, Math.floor(v)));
  const i1 = Math.min(width - 1, i0 + 1);
  const j1 = Math.min(height - 1, j0 + 1);
  const fu = Math.min(1, Math.max(0, u - i0));
  const fv = Math.min(1, Math.max(0, v - j0));
  const at = (i, j, canal) => data[(j * width + i) * 4 + canal] / 255;
  const bilinear = (canal) => (at(i0, j0, canal) * (1 - fu) + at(i1, j0, canal) * fu) * (1 - fv)
    + (at(i0, j1, canal) * (1 - fu) + at(i1, j1, canal) * fu) * fv;
  const vx = (bilinear(2) * 2 - 1) * capCorrenteMS;
  const vz = (bilinear(3) * 2 - 1) * capCorrenteMS;
  return {
    shoreDistM: bilinear(0) * capDistM, depthM: bilinear(1) * capDepthM,
    current: { vx, vz, speed: Math.hypot(vx, vz) },
  };
}

// Óptica por profundidade (espelho CPU exato do GLSL gerado abaixo):
// transmitância Beer–Lambert por canal, alpha do corpo (raso deixa o
// fundo real aparecer pelo blend; fundo é quase opaco), soft edge da
// interseção e máscara de espuma de interseção (antes do ruído).
export function opticaProfundidade(depthM, config = CANDIDATE_COAST_FIELD) {
  const cfg = configValidaOuCandidata(config);
  const d = finite(depthM) ? Math.max(0, depthM) : cfg.capDepthM;
  const transmitancia = cfg.extincao.map((e) => Math.exp(-d * e));
  return {
    transmitancia,
    // Alpha segue o canal verde: é o que o olho lê como "corpo".
    alpha: cfg.alphaRaso + (0.99 - cfg.alphaRaso) * (1 - transmitancia[1]),
    softEdge: smooth(d / cfg.softEdgeM),
    espumaIntersecao: 1 - smooth((d - 0.05) / (cfg.foamDepthM - 0.05)),
  };
}

const glslFloat = (v) => {
  const s = Number(v).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0');
  return s.includes('.') ? s : `${s}.0`;
};

// GLSL gerado das MESMAS constantes do núcleo (CPU e GPU não divergem):
// devolve vec4(transmitância.rgb, alpha) e escreve softEdge/espuma nos
// out params. Quem chama decide misturar com o proxy antigo quando o
// campo está inativo (uCampoAtivo=0 => profundidade = teto => efeito 0).
export function campoCostaGLSL(config = CANDIDATE_COAST_FIELD) {
  const cfg = configValidaOuCandidata(config);
  return /* glsl */`
vec4 opticaProfundidade(float depthM, out float softEdge, out float espumaIntersecao) {
  vec3 transmitancia = exp(-depthM * vec3(${cfg.extincao.map(glslFloat).join(', ')}));
  float alpha = ${glslFloat(cfg.alphaRaso)}
    + ${glslFloat(0.99 - cfg.alphaRaso)} * (1.0 - transmitancia.g);
  softEdge = smoothstep(0.0, ${glslFloat(cfg.softEdgeM)}, depthM);
  espumaIntersecao = 1.0 - smoothstep(0.05, ${glslFloat(cfg.foamDepthM)}, depthM);
  return vec4(transmitancia, alpha);
}`;
}

// DataTexture RGBA8 pronta p/ o shader da água. THREE vem de quem chama
// p/ o núcleo seguir puro/testável sem three (padrão slope-map).
export function criarTexturaCampoCosta(THREE, field) {
  const valido = campoCostaValido(field);
  if (typeof THREE?.DataTexture !== 'function' || !valido) return null;
  const textura = new THREE.DataTexture(
    valido.data, valido.width, valido.height, THREE.RGBAFormat);
  textura.minFilter = THREE.LinearFilter;
  textura.magFilter = THREE.LinearFilter;
  textura.wrapS = THREE.ClampToEdgeWrapping;
  textura.wrapT = THREE.ClampToEdgeWrapping;
  textura.generateMipmaps = false;
  textura.colorSpace = THREE.NoColorSpace;
  textura.needsUpdate = true;
  textura.userData.campoCosta = {
    width: valido.width, height: valido.height,
    texelM: valido.texelM, depthCoverage: valido.depthCoverage,
    hasDepth: valido.hasDepth, hasCurrent: valido.hasCurrent,
    segmentCount: valido.segmentCount,
  };
  return textura;
}
