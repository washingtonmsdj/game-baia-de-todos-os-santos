// Bay of All Saints — marine snow (água item 7 ⭐, adaptador Three).
// 1 Points = 1 draw call declarado, só visível com blend submerso > 0.
// Wrap em volta da câmera no vertex shader (caixa periódica do
// submerso-core): CPU zero/frame, sem alocação, sem asset/textura —
// sprite redondo procedural no fragmento. THREE injetado (duck-typed,
// como slope-map/campo-costa): testável em Node sem renderer.
import {
  resolverConfigSubmerso, gerarParticulasSubmersas,
} from './submerso-core.mjs';

// Leitura protegida da fronteira do adaptador (opções/update/câmera):
// getter hostil vale ausente declarado, uma leitura por campo — o
// núcleo já fotografa a config; faltava a casca não reler o cru.
const lerCampoParticulas = (obj, chave) => {
  try { return obj?.[chave]; } catch { return undefined; }
};

const vertexShader = /* glsl */`
uniform float uTempo;
uniform float uBlend;
uniform vec3 uCameraPos;
uniform float uCaixaM;
uniform float uQuedaMps;
uniform float uDerivaMps;
uniform float uTamanhoPx;
uniform float uAlphaMax;
attribute float aFase;
attribute float aTamanho;
varying float vAlpha;

void main() {
  // Mesma conta do espelho CPU posicaoParticula (submerso-core):
  // desce, deriva pela fase e enrola na caixa centrada na câmera.
  // Integral da velocidade de deriva (espelho do núcleo): a forma
  // sin(fase + ωt)·deriva·t acelerava o snow com o relógio da água
  // (~5,7 m/s a 600 s); aqui a velocidade fica ≤ uDerivaMps/eixo.
  vec3 cru = position + vec3(
    (cos(aFase) - cos(aFase + uTempo * 0.35)) * (uDerivaMps / 0.35),
    -uQuedaMps * uTempo,
    (sin(aFase * 1.7 + uTempo * 0.27) - sin(aFase * 1.7)) * (uDerivaMps / 0.27));
  vec3 rel = mod(cru - uCameraPos + uCaixaM * 1.5, uCaixaM) - uCaixaM * 0.5;
  vec3 mundo = uCameraPos + rel;
  vec4 mv = viewMatrix * vec4(mundo, 1.0);
  float dist = max(-mv.z, 0.001);
  // Alpha por distância (espelho de alphaParticula): some na lente e
  // no fog; tamanho atenua com a distância, teto p/ não virar mancha.
  float perto = clamp((dist - 0.35) / 1.2, 0.0, 1.0);
  float longe = 1.0 - clamp((dist - uCaixaM * 0.28) / (uCaixaM * 0.22), 0.0, 1.0);
  vAlpha = uAlphaMax * uBlend * perto * longe;
  gl_PointSize = clamp(uTamanhoPx * aTamanho * 3.0 / dist, 1.0, 7.0);
  gl_Position = projectionMatrix * mv;
}
`;

const fragmentShader = /* glsl */`
uniform vec3 uCor;
varying float vAlpha;

void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d);
  if (r2 > 0.25) discard;
  float suave = smoothstep(0.25, 0.02, r2);
  gl_FragColor = vec4(uCor, vAlpha * suave);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function criarParticulasSubmersas(THREE, opcoes) {
  // Só a fotografia resolvida pelo núcleo é consumida (uniformes,
  // geração e snapshot): config mutante não troca approved/
  // particulas entre validar e publicar.
  const cfg = resolverConfigSubmerso(lerCampoParticulas(opcoes, 'config'));
  const p = cfg.particulas;
  const dados = gerarParticulasSubmersas(cfg);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',
    new THREE.BufferAttribute(dados.posicoes, 3));
  geometry.setAttribute('aFase', new THREE.BufferAttribute(dados.fases, 1));
  geometry.setAttribute('aTamanho',
    new THREE.BufferAttribute(dados.tamanhos, 1));
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTempo: { value: 0 },
      uBlend: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
      uCaixaM: { value: p.caixaM },
      uQuedaMps: { value: p.quedaMps },
      uDerivaMps: { value: p.derivaMps },
      uTamanhoPx: { value: p.tamanhoPx },
      uAlphaMax: { value: p.alphaMax },
      // Partícula iluminada pela água rasa: pálida esverdeada, nunca
      // branco puro (branco puro lê como neve/UI, não como plâncton).
      uCor: { value: new THREE.Color('#cfe8dd') },
    },
  });
  const object = new THREE.Points(geometry, material);
  object.name = 'Bay of All Saints · marine snow submerso';
  object.frustumCulled = false; // caixa segue a câmera: culling só erraria
  object.visible = false;       // nasce fora d'água: zero custo até mergulhar
  object.renderOrder = 2;       // depois da superfície (alpha sobre alpha)
  let blendAtual = 0;
  let disposed = false;

  // tempo: relógio da água (congela junto no A/B); cameraPos: {x,y,z}
  // ou [x,y,z]; blend: fogBlend do runtime (0 superfície, 1 submerso).
  function update(opcoes) {
    const tempo = lerCampoParticulas(opcoes, 'tempo') ?? 0;
    const cameraPos = lerCampoParticulas(opcoes, 'cameraPos') ?? null;
    const blend = lerCampoParticulas(opcoes, 'blend') ?? 0;
    // Dispose é terminal (mesma régua do reflexo/runtime da água):
    // update tardio não ressuscita o Points sobre geometria/material
    // já descartados nem volta a declarar draw call no snapshot.
    if (disposed) return snapshot();
    // Número não-NaN satura (mesma régua do alphaParticula do
    // núcleo): blend infinito apagava o marine snow que o núcleo
    // declara cheio; NaN/não-número segue superfície declarada.
    blendAtual = typeof blend === 'number' && !Number.isNaN(blend)
      ? Math.min(1, Math.max(0, blend)) : 0;
    object.visible = blendAtual > 0.01 && p.quantidade > 0;
    if (!object.visible) return snapshot();
    // Tempo finito gigante estoura p/ Infinity no float32 do
    // uniforme (sin/mod NaN no GLSL, partícula some com draw call
    // declarado): fora do float32 vira fase 0, mesma régua das
    // caústicas/espuma. Câmera fora do teto de coordenada das redes
    // (50 km) idem: o wrap periódico do shader viraria Infinity —
    // mantém a última posição válida, como a entrada não-finita.
    material.uniforms.uTempo.value = Number.isFinite(tempo)
      && Number.isFinite(Math.fround(tempo)) ? tempo : 0;
    material.uniforms.uBlend.value = blendAtual;
    let ehArray = false;
    try { ehArray = Array.isArray(cameraPos); } catch { ehArray = false; }
    const cam = ehArray
      ? [0, 1, 2].map((i) => lerCampoParticulas(cameraPos, i))
      : ['x', 'y', 'z'].map((c) => lerCampoParticulas(cameraPos, c));
    // every() pula buraco de array esparso e array curto ([x,y])
    // passava: set() misturava câmera nova com a antiga (ou gravava
    // undefined no uniforme). Só os 3 índices, lidos por posição.
    if ([0, 1, 2].every((i) => typeof cam[i] === 'number'
      && Number.isFinite(cam[i]) && Math.abs(cam[i]) <= 50000)) {
      material.uniforms.uCameraPos.value.set(cam[0], cam[1], cam[2]);
    }
    return snapshot();
  }

  function snapshot() {
    return {
      // Ausente no dado antigo = candidata não aprovada declarada,
      // nunca undefined/truthy coagido no snapshot.
      approved: cfg.approved === true,
      quantidade: p.quantidade,
      caixaM: p.caixaM,
      drawCalls: object.visible ? 1 : 0,
      visivel: object.visible,
      blend: blendAtual,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    blendAtual = 0;
    object.visible = false;
    // Cada descarte protegido: geometry que lança não vaza o
    // material (dispose é terminal, não há segunda tentativa).
    try { geometry.dispose?.(); } catch { /* segue p/ o material */ }
    try { material.dispose?.(); } catch { /* terminal declarado */ }
  }

  return { object, update, snapshot, dispose };
}
