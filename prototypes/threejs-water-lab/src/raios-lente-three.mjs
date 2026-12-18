// Bay of All Saints — god rays falsos + lente molhada (água item 9,
// condicional/opt-in, adaptador Three). 2 draw calls no pior caso e
// zero no padrão: raios = 1 malha aditiva de planos inclinados pela
// direção do sol (SSOT ceu-core, via runtime), só visível submerso
// com sol; lente = 1 triângulo fullscreen só nos ~1,5 s após emergir.
// Sem EffectComposer/raymarch (fora do piso GTX 750). THREE injetado
// (duck-typed, como particulas-submersas): testável em Node.
import {
  CANDIDATE_RAIOS_LENTE, validateRaiosLente, fotografarConfigRaiosLente,
  gerarAncorasRaios,
  intensidadeRaios, criarEstadoLente, registrarTransicaoLente,
  intensidadeLente,
} from './raios-lente-core.mjs';

const raiosVertex = /* glsl */`
uniform float uTempo;
uniform vec3 uCameraPos;
uniform vec3 uDirecaoSol;
uniform float uCaixaM;
uniform float uComprimentoM;
uniform float uNivelAgua;
attribute vec2 aUv;      // u atravessa o plano, v desce ao longo dele
attribute float aFase;
attribute float aLarguraM;
varying vec2 vUv;
varying float vFase;

void main() {
  vUv = aUv;
  vFase = aFase;
  // Âncora periódica em volta da câmera (espelho de posicaoAncora):
  // position.xz guarda a âncora na caixa, o wrap é aqui, CPU zero.
  vec2 ancora = uCameraPos.xz
    + mod(position.xz - uCameraPos.xz + uCaixaM * 1.5, uCaixaM) - uCaixaM * 0.5;
  vec3 topo = vec3(ancora.x, uNivelAgua, ancora.y);
  // Eixo do feixe: do sol p/ baixo (-direcaoSol aponta p/ o sol no
  // ceu-core); plano billboard em volta do eixo p/ nunca sumir de perfil.
  vec3 eixo = -normalize(uDirecaoSol);
  vec3 pOlho = topo + eixo * (aUv.y * uComprimentoM);
  vec3 pCamera = normalize(uCameraPos - pOlho);
  vec3 lado = normalize(cross(eixo, pCamera) + vec3(0.0001));
  vec3 mundo = pOlho + lado * ((aUv.x - 0.5) * aLarguraM);
  gl_Position = projectionMatrix * viewMatrix * vec4(mundo, 1.0);
}
`;

const raiosFragment = /* glsl */`
uniform float uTempo;
uniform float uIntensidade;
uniform vec3 uCor;
varying vec2 vUv;
varying float vFase;

void main() {
  // Espelho de alphaRaio (raios-lente-core): falloff lateral, fade ao
  // longo do feixe e cintilação lenta — plano sem isto lê retângulo.
  float lateral = pow(sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265), 2.0);
  float aoLongo = pow(1.0 - clamp(vUv.y, 0.0, 1.0), 1.6)
    * smoothstep(0.0, 0.12, clamp(vUv.y, 0.0, 1.0));
  float cintila = 0.72 + 0.28 * sin(uTempo * 0.6 + vFase);
  float a = uIntensidade * lateral * aoLongo * cintila;
  if (a < 0.001) discard;
  gl_FragColor = vec4(uCor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const lenteVertex = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0); // fullscreen, sem câmera
}
`;

const lenteFragment = /* glsl */`
uniform float uTempo;
uniform float uIntensidade;
uniform float uGotas;
varying vec2 vUv;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  // Gotas procedurais em grade: cada célula tem uma gota que nasce,
  // escorre p/ baixo e some, com fase própria — só roda nos ~1,5 s
  // da emergência, ALU fullscreen por tempo curto e declarado.
  vec2 grade = vec2(16.0, 10.0);
  vec2 celula = floor(vUv * grade);
  vec2 local = fract(vUv * grade);
  float h = hash(celula);
  float ativa = step(h, uGotas / 160.0);
  float ciclo = fract(uTempo * (0.35 + h * 0.5) + h * 7.0);
  vec2 centro = vec2(0.25 + h * 0.5, 0.85 - ciclo * 0.9);
  vec2 d = (local - centro) * vec2(1.0, 1.6);
  float gota = smoothstep(0.16, 0.02, length(d)) * (1.0 - ciclo) * ativa;
  // Véu fino + brilho da gota (refração falsa: clareia, não distorce
  // a cena — distorcer exigiria passe de pós, fora do piso).
  float veu = 0.10 * uIntensidade;
  float a = clamp(veu + gota * 0.55, 0.0, 1.0) * uIntensidade;
  if (a < 0.002) discard;
  gl_FragColor = vec4(vec3(0.82, 0.92, 0.94), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Leitura protegida campo a campo, uma única vez (mesma régua do
// núcleo): getter hostil nas opções/update derrubava criar/update
// com o erro cru, apagando o campo são ao lado; mutante validava
// um valor e o uniforme/snapshot usava outro. Ilegível vale o
// padrão declarado dele.
const ler = (obj, campo, padrao = undefined) => {
  try { const v = obj?.[campo]; return v === undefined ? padrao : v; }
  catch { return padrao; }
};

export function criarRaiosLente(THREE, opcoes) {
  const config = ler(opcoes, 'config', CANDIDATE_RAIOS_LENTE);
  const waterLevel = ler(opcoes, 'waterLevel', 0);
  // A fotografia validada é a config usada (uniformes/snapshot):
  // reler a crua deixava caixaM mutante ir a 1e308 no uniforme e
  // approved mutante promover a candidata no snapshot.
  const foto = fotografarConfigRaiosLente(config);
  const cfg = validateRaiosLente(foto).ok ? foto : CANDIDATE_RAIOS_LENTE;
  const ancoras = gerarAncorasRaios(cfg);
  // 1 quad por raio, tudo numa geometria só (1 draw call).
  const posicoes = [];
  const uvs = [];
  const fases = [];
  const larguras = [];
  for (const a of ancoras) {
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]]) {
      posicoes.push(a.x, 0, a.z);
      uvs.push(u, v);
      fases.push(a.fase);
      larguras.push(a.larguraM);
    }
  }
  const raiosGeo = new THREE.BufferGeometry();
  raiosGeo.setAttribute('position',
    new THREE.BufferAttribute(new Float32Array(posicoes), 3));
  raiosGeo.setAttribute('aUv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  raiosGeo.setAttribute('aFase', new THREE.BufferAttribute(new Float32Array(fases), 1));
  raiosGeo.setAttribute('aLarguraM',
    new THREE.BufferAttribute(new Float32Array(larguras), 1));
  const raiosMat = new THREE.ShaderMaterial({
    vertexShader: raiosVertex,
    fragmentShader: raiosFragment,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTempo: { value: 0 },
      uIntensidade: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
      uDirecaoSol: { value: new THREE.Vector3(0, 1, 0) },
      uCaixaM: { value: cfg.raios.caixaM },
      uComprimentoM: { value: cfg.raios.comprimentoM },
      // Nível absurdo finito ia cru ao uniforme (topo do feixe a
      // 1e308 m, Infinity no float32): fora do teto de coordenada
      // das redes vale o padrão declarado, como o não-finito.
      uNivelAgua: { value: Number.isFinite(waterLevel)
        && Math.abs(waterLevel) <= 50000 ? waterLevel : 0 },
      uCor: { value: new THREE.Color('#bfe6d8') },
    },
  });
  const raios = new THREE.Mesh(raiosGeo, raiosMat);
  raios.name = 'Bay of All Saints · god rays falsos submersos';
  raios.frustumCulled = false; // âncoras seguem a câmera no shader
  raios.visible = false;
  raios.renderOrder = 3; // depois do marine snow (2), véu de luz por cima

  const lenteGeo = new THREE.BufferGeometry();
  lenteGeo.setAttribute('position', new THREE.BufferAttribute(
    new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const lenteMat = new THREE.ShaderMaterial({
    vertexShader: lenteVertex,
    fragmentShader: lenteFragment,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uTempo: { value: 0 },
      uIntensidade: { value: 0 },
      uGotas: { value: cfg.lente.gotas },
    },
  });
  const lente = new THREE.Mesh(lenteGeo, lenteMat);
  lente.name = 'Bay of All Saints · lente molhada ao emergir';
  lente.frustumCulled = false;
  lente.visible = false;
  lente.renderOrder = 999; // overlay da transição, por cima de tudo

  const object = new THREE.Group();
  object.name = 'Bay of All Saints · raios e lente (opt-in)';
  object.add(raios);
  object.add(lente);

  let estadoLente = criarEstadoLente();
  let tempoRealS = 0;
  let intensidadeAtual = 0;
  let lenteAtual = 0;
  let disposed = false;

  // tempo: relógio da água (cintilação/gotas congelam no A/B);
  // dt: tempo real p/ o envelope da lente (transição não congela).
  function update(opcoes) {
    const tempo = ler(opcoes, 'tempo', 0);
    const dt = ler(opcoes, 'dt', 0);
    const cameraPos = ler(opcoes, 'cameraPos', null);
    const blend = ler(opcoes, 'blend', 0);
    const elevacaoDeg = ler(opcoes, 'elevacaoDeg', 0);
    const direcaoSol = ler(opcoes, 'direcaoSol', null);
    const profundidadeOlhoM = ler(opcoes, 'profundidadeOlhoM', 0);
    const submerso = ler(opcoes, 'submerso', false);
    // Dispose é terminal (mesma régua de partículas/reflexo/runtime
    // da água): update tardio não ressuscita raios/lente sobre
    // geometria/material já descartados nem volta a declarar draw
    // call no snapshot.
    if (disposed) return snapshot();
    tempoRealS += Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    estadoLente = registrarTransicaoLente(estadoLente, submerso, tempoRealS);
    intensidadeAtual = intensidadeRaios({ blend, elevacaoDeg, profundidadeOlhoM }, cfg);
    lenteAtual = intensidadeLente(estadoLente, tempoRealS, cfg);
    raios.visible = intensidadeAtual > 0.001;
    lente.visible = lenteAtual > 0.002;
    if (raios.visible) {
      // Tempo finito gigante estoura p/ Infinity no float32 do
      // uniforme (sin NaN, feixe some com draw call declarado):
      // fora do float32 vira fase 0, mesma régua das caústicas/
      // espuma/partículas. Câmera fora do teto de coordenada das
      // redes (50 km) idem no wrap das âncoras — mantém a última
      // posição válida, como a entrada não-finita.
      raiosMat.uniforms.uTempo.value = Number.isFinite(tempo)
        && Number.isFinite(Math.fround(tempo)) ? tempo : 0;
      raiosMat.uniforms.uIntensidade.value = intensidadeAtual;
      let ehArray = false;
      try { ehArray = Array.isArray(cameraPos); } catch { ehArray = false; }
      const cam = ehArray
        ? [ler(cameraPos, 0), ler(cameraPos, 1), ler(cameraPos, 2)]
        : [ler(cameraPos, 'x'), ler(cameraPos, 'y'), ler(cameraPos, 'z')];
      // every() pula buraco de array esparso e array curto ([x,y])
      // passava: set() misturava câmera nova com a antiga (ou gravava
      // undefined no uniforme). Só os 3 índices, lidos por posição —
      // mesma régua das partículas submersas.
      if ([0, 1, 2].every((i) => typeof cam[i] === 'number'
        && Number.isFinite(cam[i]) && Math.abs(cam[i]) <= 50000)) {
        raiosMat.uniforms.uCameraPos.value.set(cam[0], cam[1], cam[2]);
      }
      let dirArray = false;
      try { dirArray = Array.isArray(direcaoSol); } catch { dirArray = false; }
      // Fotografia por índice: elemento hostil derrubava o update e
      // mutante era relido entre conferir, escalar e normalizar.
      const dir = dirArray && ler(direcaoSol, 'length') === 3
        ? [ler(direcaoSol, 0), ler(direcaoSol, 1), ler(direcaoSol, 2)] : null;
      if (dir && dir.every((v) => typeof v === 'number' && Number.isFinite(v))) {
        // Direção degenerada não vai crua p/ o normalize() do shader:
        // zero/1e-308 vira vetor nulo no float32 e 1e308 vira Infinity,
        // envenenando o eixo do feixe. Normaliza na CPU (escalando pelo
        // maior componente p/ não transbordar), como as caústicas;
        // vetor zero mantém a última direção válida.
        const escala = Math.max(...dir.map((v) => Math.abs(v)));
        if (escala > 0) {
          const [x, y, z] = dir.map((v) => v / escala);
          const norma = Math.hypot(x, y, z);
          raiosMat.uniforms.uDirecaoSol.value.set(x / norma, y / norma, z / norma);
        }
      }
    }
    if (lente.visible) {
      // Mesma régua float32 dos raios; o fallback tempoRealS também
      // passa por ela (acúmulo sem teto estouraria igual).
      lenteMat.uniforms.uTempo.value = Number.isFinite(tempo)
        && Number.isFinite(Math.fround(tempo)) ? tempo
        : (Number.isFinite(Math.fround(tempoRealS)) ? tempoRealS : 0);
      lenteMat.uniforms.uIntensidade.value = lenteAtual;
    }
    return snapshot();
  }

  function snapshot() {
    return {
      // Ausente no dado antigo = candidata não aprovada declarada,
      // nunca undefined/truthy coagido no snapshot.
      approved: cfg.approved === true,
      enabled: cfg.enabled,
      raios: {
        quantidade: cfg.raios.quantidade,
        intensidade: intensidadeAtual,
        visivel: raios.visible,
        drawCalls: raios.visible ? 1 : 0,
      },
      lente: {
        intensidade: lenteAtual,
        visivel: lente.visible,
        drawCalls: lente.visible ? 1 : 0,
      },
      drawCalls: (raios.visible ? 1 : 0) + (lente.visible ? 1 : 0),
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    intensidadeAtual = 0;
    lenteAtual = 0;
    raios.visible = false;
    lente.visible = false;
    // Cada descarte protegido (mesma régua das partículas): um
    // dispose que lança não vaza os outros três recursos nem
    // escapa p/ quem desmonta — dispose é terminal, sem retry.
    for (const recurso of [raiosGeo, raiosMat, lenteGeo, lenteMat]) {
      try { recurso.dispose?.(); } catch { /* segue p/ o próximo */ }
    }
  }

  return { object, update, snapshot, dispose };
}
