// Bay of All Saints — reflexo planar da água (adaptador Three.js).
// Duck-typed: recebe o namespace THREE de quem chama (testável sem
// three instalado). Câmera espelhada no plano y=waterLevel + clipping
// oblíquo (só o que está ACIMA da água entra no reflexo; fundo/cais
// submerso não vaza) + amostragem projetiva com mips, distorcida
// pelo slope de detalhe e bias por distância/rugosidade (item 5 ⭐)
// no shader existente de water.js, sobre o céu gradiente dele. Sem renderer/câmera ou
// qualidade off: controlador desligado declarado, céu analítico do
// shader segue sozinho — nada de reflexo fingido.
import {
  CANDIDATE_WATER_REFLECTION, REFLECTION_EXCLUDED_LAYER, REFLEXO_FILTRO, qualityPreset,
  reflectionViewFactor, shouldRenderReflection, stepReflectionTimeGate,
  validateWaterReflection,
} from './reflexo-core.mjs';

// Detalhe que a textura planar distorcida nao resolve (props da
// vida-visual, passaros) + o plano de mar duplicado da vida-visual
// (superficie de agua nao reflete a si mesma). Ceu, sol e nuvens
// FICAM: sao o que mais aparece no espelho. Nome fora da lista ou
// userData.boasSemReflexo=true tambem exclui; lane 3/4 podem marcar
// por layer (markExcludedFromReflection) sem depender de nome.
export const REFLECTION_AUTO_EXCLUDE_NAMES = Object.freeze([
  'arvores-troncos', 'arvores-copas', 'postes', 'postes-luzes',
  'floreiras', 'balizadores', 'passaros', 'mar-baia-visivel',
  'janelas-fachada', 'janelas-molduras', 'janelas-vidros',
]);
// Raizes inteiras fora do passe (lane 5 r13): ruas autorais, veiculo
// dirigivel e avatar sao detalhe no espelho; cidade/terreno ficam.
export const REFLECTION_AUTO_EXCLUDE_ROOTS = Object.freeze([
  'AUTHORED_STREETS | mvp-network', 'Veiculo dirigivel (experimental)',
  'jogador-avatar-topdown',
]);
// Nome/material de detalhe (janelas da cidade, NPC/trafego lane 4).
export const REFLECTION_AUTO_EXCLUDE_PATTERN =
  /janela|window|esquadria|vidro|npc|pedestre|carro-trafego|traffic|inox|moldura|revestimento|telha|cobertura/i;
// Teto de far so do passe (lane 5 r13): alem de ~450 m o planar ja
// esta no fade do config (fadeStartM 260) e a textura distorcida nao
// resolve silhueta distante; frustum corta o resto da cidade do
// passe sem tocar a vista principal.
export const REFLECTION_FAR_M = 450;

// Marca um objeto (e filhos) fora do reflexo via layer dedicada.
// Quem chama precisa habilitar a layer na camera principal, senao o
// objeto some tambem da vista normal — por isso `camera` opcional
// ja habilita aqui. Raycast padrao (layer 0) deixa de acertar o
// objeto: nao marcar o que precisa de clique/colisao por raycast.
export function markExcludedFromReflection(object, opcoes) {
  const { camera = null } = opcoes ?? {};
  if (!object) return 0;
  let marked = 0;
  const visit = (o) => { o.layers?.set?.(REFLECTION_EXCLUDED_LAYER); marked++; };
  if (object.traverse) object.traverse(visit); else visit(object);
  camera?.layers?.enable?.(REFLECTION_EXCLUDED_LAYER);
  return marked;
}

const FRAGMENT_ANCHOR = 'uniform vec3 uSunColor;';
const REFLECTED_ANCHOR = '  vec3 reflected = ceuGradiente;';

// Constantes de filtragem formatadas p/ GLSL (float sempre com ponto).
const glslFloat = (v) => (Number.isInteger(v) ? `${v}.0` : String(v));
const REFLEXO_FILTRO_GLSL = Object.freeze(Object.fromEntries(
  Object.entries(REFLEXO_FILTRO).map(([k, v]) => [k, glslFloat(v)])));

// Alvo planar COM mips (item 5 ⭐): sem mips a amostragem pontual
// cintilava em rasante; gerar mips de 384² a 15 Hz é desprezível e
// o bias por distância/rugosidade vira reflexo molhado. Linear no
// mag p/ não serrilhar de perto.
function criarAlvoReflexo(THREE, size) {
  return new THREE.WebGLRenderTarget(size, size, {
    depthBuffer: true, stencilBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

// Liga os uniforms + amostragem planar no ShaderMaterial de water.js.
// Âncoras conferidas ANTES de mutar: shader diferente = recusa sem
// deixar material meio-patchado. Idempotente.
export function applyPlanarReflection(material, uniforms) {
  if (!material?.isShaderMaterial || typeof material.fragmentShader !== 'string'
      || !material.uniforms || !uniforms?.uReflectionMap) return false;
  if (material.userData?.boasReflection) {
    // Shader já patchado: quem reaplica assume os uniformes. Sem
    // trocar, controlador recriado no mesmo material (dispose +
    // novo runtime/qualidade) renderizava o passe e declarava
    // força no snapshot, mas o shader seguia lendo os uniformes do
    // controlador descartado — força 0 e textura de alvo disposed:
    // reflexo morto em silêncio pagando o passe planar inteiro.
    Object.assign(material.uniforms, uniforms);
    return true;
  }
  if (!material.fragmentShader.includes(FRAGMENT_ANCHOR)
      || !material.fragmentShader.includes(REFLECTED_ANCHOR)) return false;
  material.fragmentShader = material.fragmentShader
    .replace(FRAGMENT_ANCHOR, `${FRAGMENT_ANCHOR}
uniform sampler2D uReflectionMap;
uniform mat4 uReflectionMatrix;
uniform float uReflectionStrength;
uniform float uReflectionDistortion;`)
    .replace(REFLECTED_ANCHOR, `${REFLECTED_ANCHOR}
  vec4 reflCoord = uReflectionMatrix * vec4(vWorldPos, 1.0);
  vec2 reflUv = reflCoord.xy / max(reflCoord.w, 0.0001);
  // Distorção pelo slope de detalhe (ondas curtas + slope map), não
  // por N.xz: é o detalhe que quebra o espelho. Calma com a
  // distância e bias de mip por distância/rugosidade — constantes
  // de REFLEXO_FILTRO (reflexo-core), espelho de distortReflectionUv
  // /reflectionMipBias testados. texture2D(...,bias): o three r180
  // converte p/ texture() GLSL3, que aceita bias no fragmento.
  float reflDistM = length(cameraPosition - vWorldPos);
  reflUv -= slopeDetalhe * uReflectionDistortion
    / (1.0 + reflDistM / ${REFLEXO_FILTRO_GLSL.alcanceCalmaM});
  float reflValid = step(0.0001, reflCoord.w)
    * step(0.0, reflUv.x) * step(reflUv.x, 1.0)
    * step(0.0, reflUv.y) * step(reflUv.y, 1.0);
  float reflBias = clamp(log2(1.0 + reflDistM / ${REFLEXO_FILTRO_GLSL.alcanceMipM})
    + rugosidade * ${REFLEXO_FILTRO_GLSL.biasPorRugosidade}, 0.0, ${REFLEXO_FILTRO_GLSL.biasMax});
  vec3 planar = texture2D(uReflectionMap, clamp(reflUv, 0.001, 0.999), reflBias).rgb;
  reflected = mix(reflected, planar, reflValid * uReflectionStrength);`);
  Object.assign(material.uniforms, uniforms);
  material.userData = { ...(material.userData ?? {}), boasReflection: true };
  material.needsUpdate = true;
  return true;
}

// Multiplicação 4x4 em arrays column-major (formato THREE).
function multiply4(a, b) {
  const out = new Array(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}
const BIAS = [0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1];

// Controlador do reflexo planar. update(frame, {cameraY,
// underwaterBlend}) re-renderiza a cena espelhada no alvo conforme a
// qualidade e devolve true se renderizou. Esconde a própria água (e
// hideObjects, ex. halo de espuma) durante o passe e restaura alvo e
// visibilidade mesmo se o render lançar.
export function createPlanarReflection(entrada) {
  const {
    THREE, renderer, scene, camera, waterMesh, hideObjects = [],
    waterLevel = 0.35, quality = 'medium', resolution = null,
    excludeLayer = REFLECTION_EXCLUDED_LAYER,
    autoExcludeNames = REFLECTION_AUTO_EXCLUDE_NAMES,
    config = CANDIDATE_WATER_REFLECTION,
  } = entrada ?? {};
  const preset = qualityPreset(quality);
  const valid = Boolean(THREE?.WebGLRenderTarget && THREE?.Matrix4
    && renderer?.render && renderer?.setRenderTarget
    && scene && camera?.clone && camera?.position
    && waterMesh?.material && preset?.planar
    && validateWaterReflection(config).ok);
  if (!valid) {
    return {
      enabled: false, uniforms: null,
      update: () => false, dispose: () => {}, setResolution: () => false, setUpdateHz: () => false,
      snapshot: { enabled: false, quality, resolution: 0, renders: 0, skipped: 0, skippedTopDown: 0, skippedGate: 0, updateHz: 0, gateAccMs: 0, viewFactor: 1, excludedLayer: excludeLayer, excludedObjects: 0 },
    };
  }

  // Resolucao do alvo: preset, com override validado (A/B 512x384
  // na rodada 10 sem trocar de qualidade/gate).
  const validResolution = (px) => Number.isInteger(px) && px >= 64 && px <= 2048;
  let size = validResolution(resolution) ? resolution : preset.resolution;
  let target = criarAlvoReflexo(THREE, size);
  const virtualCamera = camera.clone();
  // Camera virtual so na layer 0: clone herdaria a layer de exclusao
  // se a camera principal a tiver habilitada, e o detalhe marcado
  // voltaria ao passe.
  virtualCamera.layers?.set?.(0);
  if (excludeLayer !== 0) virtualCamera.layers?.disable?.(excludeLayer);
  const textureMatrix = new THREE.Matrix4();
  const uniforms = {
    uReflectionMap: { value: target.texture },
    uReflectionMatrix: { value: textureMatrix },
    uReflectionStrength: { value: 0 }, // só liga após o 1º passe real
    uReflectionDistortion: { value: config.distortion },
  };
  const applied = applyPlanarReflection(waterMesh.material, uniforms);
  let renders = 0;
  let skipped = 0;
  let skippedTopDown = 0;
  let skippedGate = 0;
  let viewFactor = 1;
  let disposed = false;
  let excludedObjects = 0;
  // Gate por tempo (lane 5 r8/r10): o runtime chama update() em cada
  // substep de 1/60; sem gate temporal o passe saía várias vezes por
  // frame exibido. Acumulador nasce cheio p/ o 1º render ser imediato.
  // Hz efetivo do gate: nasce o do preset; qualidade adaptativa
  // (rodada 11) troca via setUpdateHz sem recriar o controlador.
  let effectiveHz = preset.updateHz;
  let gateAccS = effectiveHz > 0 ? 1 / effectiveHz : 0;
  const capGateAcc = (dt) => {
    if (typeof dt === 'number' && Number.isFinite(dt) && dt > 0 && effectiveHz > 0) {
      gateAccS = Math.min(gateAccS + dt, 1 / effectiveHz);
    }
  };
  // Dono atual do material: os uniformes DESTE controlador são os
  // que o shader lê. Outro controlador reaplicado no mesmo material
  // assume a posse (applyPlanarReflection troca os uniformes);
  // este aqui vira desligado declarado — não renderiza passe que
  // ninguém amostra nem declara força que o shader não vê.
  const donoAtual = () => applied
    && waterMesh.material?.uniforms?.uReflectionMap === uniforms.uReflectionMap;

  function update(frame = 0, opcoes) {
    const { cameraY = camera.position.y, underwaterBlend = 0, viewCos = null, dt = null } = opcoes ?? {};
    // Dispose é terminal: update enfileirado depois dele não pode
    // religar a força sobre o alvo já descartado (o ramo abaixo
    // restaura strength de renders>0 antes do check de disposed).
    if (disposed) {
      uniforms.uReflectionStrength.value = 0;
      skipped++;
      return false;
    }
    if (!donoAtual()) {
      uniforms.uReflectionStrength.value = 0;
      skipped++;
      return false;
    }
    // Top-down: reflexo vale ~2% da cor (Fresnel de cima) e o passe
    // dobra os draw calls — pula o passe e zera a força (textura
    // velha com matriz velha não pode ser amostrada). No fade entre
    // modos a força acompanha o fator, sem pop. O gate acumula até o
    // teto (sem consumir o due) p/ voltar da vista de cima já com
    // render fresco, não com textura velha.
    viewFactor = reflectionViewFactor(viewCos);
    if (viewFactor <= 0) {
      uniforms.uReflectionStrength.value = 0;
      capGateAcc(dt);
      skipped++;
      skippedTopDown++;
      return false;
    }
    if (renders > 0) uniforms.uReflectionStrength.value = config.strength * viewFactor;
    // Com dt, quem manda é o gate por tempo (frame=0 neutraliza a
    // paridade legada); sem dt, comportamento anterior por frame.
    const comDt = typeof dt === 'number' && Number.isFinite(dt);
    if (disposed || !applied
        || !shouldRenderReflection({ frame: comDt ? 0 : frame, quality, cameraY, waterLevel, underwaterBlend, viewCos })) {
      capGateAcc(dt);
      skipped++;
      return false;
    }
    if (comDt) {
      const gate = stepReflectionTimeGate(gateAccS, dt, { planar: preset.planar, updateHz: effectiveHz });
      gateAccS = gate.accS;
      if (!gate.due) {
        skipped++;
        skippedGate++;
        return false;
      }
    }
    // Câmera espelhada: posição/olhar/up refletidos no plano da água.
    const pos = camera.position;
    // getWorldDirection real do Three chama target.set(...).normalize():
    // alvo precisa ser Vector3 de verdade (objeto puro quebrava o animate
    // a cada frame com ?water=1). Fallback puro mantem a mesma interface.
    const forward = THREE.Vector3 ? new THREE.Vector3(0, 0, -1) : {
      x: 0, y: 0, z: -1,
      set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
      normalize() { const l = Math.hypot(this.x, this.y, this.z) || 1; this.x /= l; this.y /= l; this.z /= l; return this; },
    };
    camera.getWorldDirection?.(forward);
    const mirrorY = (y) => 2 * waterLevel - y;
    virtualCamera.position.set(pos.x, mirrorY(pos.y), pos.z);
    const up = camera.up ?? { x: 0, y: 1, z: 0 };
    virtualCamera.up.set(up.x, -up.y, up.z);
    virtualCamera.fov = camera.fov; virtualCamera.aspect = camera.aspect;
    virtualCamera.near = camera.near;
    virtualCamera.far = Math.min(camera.far || REFLECTION_FAR_M, REFLECTION_FAR_M);
    virtualCamera.lookAt(pos.x + forward.x, mirrorY(pos.y + forward.y), pos.z + forward.z);
    virtualCamera.updateProjectionMatrix();
    virtualCamera.updateMatrixWorld();
    virtualCamera.matrixWorldInverse.copy(virtualCamera.matrixWorld).invert();

    // Clipping oblíquo: plano y=waterLevel em espaço de vista da
    // câmera espelhada (normal (0,1,0), d = waterLevel - pos.y).
    const view = virtualCamera.matrixWorldInverse.elements;
    const clip = [view[4], view[5], view[6], waterLevel - pos.y];
    const proj = virtualCamera.projectionMatrix.elements;
    const q = [
      (Math.sign(clip[0]) + proj[8]) / proj[0],
      (Math.sign(clip[1]) + proj[9]) / proj[5],
      -1,
      (1 + proj[10]) / proj[14],
    ];
    const scale = 2 / (clip[0] * q[0] + clip[1] * q[1] + clip[2] * q[2] + clip[3] * q[3]);
    proj[2] = clip[0] * scale;
    proj[6] = clip[1] * scale;
    proj[10] = clip[2] * scale + 1;
    proj[14] = clip[3] * scale;

    // Matriz projetiva: bias * projeção * vista (amostra por vWorldPos).
    const m = multiply4(BIAS, multiply4(proj, view));
    textureMatrix.set(
      m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13],
      m[2], m[6], m[10], m[14], m[3], m[7], m[11], m[15],
    );

    // Auto-exclusao por nome/userData: varredura so no passe devido
    // (15 Hz), nao por frame. Objeto ja invisivel nao entra na lista
    // (restaurar nao pode ressuscitar o que estava oculto).
    const autoHidden = [];
    if (scene?.traverse && autoExcludeNames?.length) {
      const names = new Set([...autoExcludeNames, ...REFLECTION_AUTO_EXCLUDE_ROOTS]);
      // Nome de detalhe vale em qualquer material do mesh: em
      // multi-material (array/grupos do GLB) `material?.name` é
      // undefined e a janela/vidro do grupo entrava no passe planar,
      // enquanto o mesmo par com material único era excluído. Só
      // texto de verdade entra no padrão (nome objeto lançava no
      // template e derrubava o update inteiro).
      const texto = (v) => (typeof v === 'string' ? v : '');
      const detalhe = (o) => {
        const materiais = Array.isArray(o.material) ? o.material : [o.material];
        return REFLECTION_AUTO_EXCLUDE_PATTERN.test(
          [texto(o.name), ...materiais.map((m) => texto(m?.name))].join(' | '));
      };
      scene.traverse((o) => {
        if (o !== waterMesh && o.visible !== false
            && (names.has(o.name) || o.userData?.boasSemReflexo
              || detalhe(o))) autoHidden.push(o);
      });
    }
    excludedObjects = autoHidden.length;
    const hidden = [waterMesh, ...hideObjects, ...autoHidden].filter(Boolean);
    const visibility = hidden.map((o) => o.visible);
    const previousTarget = renderer.getRenderTarget?.() ?? null;
    try {
      hidden.forEach((o) => { o.visible = false; });
      renderer.setRenderTarget(target);
      renderer.render(scene, virtualCamera);
    } finally {
      renderer.setRenderTarget(previousTarget);
      hidden.forEach((o, i) => { o.visible = visibility[i]; });
    }
    uniforms.uReflectionStrength.value = config.strength * viewFactor;
    renders++;
    return true;
  }

  return {
    get enabled() { return donoAtual() && !disposed; },
    uniforms,
    update,
    // Troca a resolucao do alvo sem recriar o controlador (A/B
    // visual e qualidade adaptativa). Invalida = recusa sem tocar.
    // Gate adaptativo: Hz valido 1..60; trocar p/ mais lento nao
    // rende rajada (acumulador limitado ao novo intervalo).
    setUpdateHz(hz) {
      if (disposed || typeof hz !== 'number' || !Number.isFinite(hz)
          || hz < 1 || hz > 60 || hz === effectiveHz) return false;
      effectiveHz = hz;
      gateAccS = Math.min(gateAccS, 1 / effectiveHz);
      return true;
    },
    setResolution(px) {
      if (disposed || !validResolution(px) || px === size) return false;
      const next = criarAlvoReflexo(THREE, px);
      target.dispose?.();
      target = next;
      size = px;
      uniforms.uReflectionMap.value = target.texture;
      return true;
    },
    dispose() {
      disposed = true;
      uniforms.uReflectionStrength.value = 0;
      target.dispose?.();
    },
    get snapshot() {
      return {
        enabled: donoAtual() && !disposed, quality, resolution: size,
        updateEvery: preset.updateEvery, updateHz: effectiveHz, presetUpdateHz: preset.updateHz,
        gateAccMs: Math.round(gateAccS * 1000),
        renders, skipped, skippedTopDown, skippedGate,
        excludedLayer: excludeLayer, excludedObjects, farReflexoM: REFLECTION_FAR_M,
        viewFactor, strength: uniforms.uReflectionStrength.value, mips: true,
      };
    },
  };
}
