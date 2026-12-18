// Bay of All Saints — céu item 9: adaptador Three do spike atrás
// de flag (CSM 2 cascatas / canopy atlas / Hillaire). Núcleo puro
// em ceu-spike-core.mjs. DESLIGADO por padrão: sem modo válido
// (parseCeuSpike de ?ceuSpike=) nada é criado, nenhum material é
// tocado e o renderer não muda. Com a flag, é instrumento de
// medição p/ o PC do Ordax — não é caminho de produção nem entra
// no build canônico sem medição + decisão (avaliarSpike).
//
// CSM: usa o addon oficial do r180 (three/addons/csm/CSM.js).
// Custo de integração declarado: setupMaterial precisa rodar em
// TODO material Standard/Phong que recebe sombra — material de
// setor streamado que nascer depois sem setup fica sem CSM (e
// destoando). Por isso o adaptador expõe registrarMaterial() e o
// snapshot conta quantos foram registrados; a integração decide
// onde chamar (pontos de criação/clone), aqui não se varre a cena
// escondido.
//
// Atlas: 2 camadas canopy curvas (esfera achatada BackSide)
// amostrando o atlas empacotado do núcleo, Beer–Powder + HG no
// fragmento com as constantes de ATLAS_LUZ. 2 draw calls, sem
// raymarch. Segue a câmera em xz como o domo do céu.
//
// Hillaire: NÃO implementado de propósito (planoHillaire nomeia os
// bloqueios). O modo devolve o plano e nenhum objeto visual —
// fingir atmosfera física com shader avulso seria gambiarra.
import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import {
  ATLAS_LUZ, avaliarSpike, custosDeclarados, gerarAtlasNuvem,
  parseCeuSpike, planoCsm2, planoHillaire,
} from './ceu-spike-core.mjs';
import { INTENSIDADE_SOL_MAX, campoOpcoesCeu } from './ceu-core.mjs';

// Cada descarte protegido (mesma régua dos raios de lente/sombra):
// dispose é terminal, sem retry — um recurso que lança no descarte
// (listener de dispose, scene.remove substituído) não vaza os
// demais nem escapa p/ quem desmonta.
const tentarSpike = (fn) => { try { fn(); } catch { /* segue */ } };

const inativo = (extra = {}) => ({
  ativo: false,
  modo: null,
  update() {},
  registrarMaterial() { return false; },
  dispose() {},
  snapshot() {
    return { ativo: false, modo: null, custos: custosDeclarados(), ...extra };
  },
});

// Estado do céu fotografado campo a campo, uma vez e protegido:
// getter hostil em direcaoSol/cobertura/cores derrubava a criação
// do spike (a entrada/opções já eram protegidas, o estado não) e
// direção curta/malformada gravava NaN no uniforme do canopy.
// Campo ilegível/fora do domínio vale ausente (padrão declarado
// de quem consome); campo são ao lado segue valendo.
function fotografarEstadoSpike(estado) {
  if (!estado || typeof estado !== 'object') return {};
  const campo = (chave) => campoOpcoesCeu(estado, chave, null);
  const cor = (valor) => (Number.isInteger(valor)
    && valor >= 0 && valor <= 0xffffff ? valor : null);
  const finito = (valor) => (Number.isFinite(valor) ? valor : null);
  let direcaoSol = null;
  const bruta = campo('direcaoSol');
  // Array.isArray/length crus lançavam em direção revogada ou com
  // length hostil — no update do frame o erro cru derrubava quem
  // chamou, e na criação o spike inteiro caía em "nao
  // configuravel" perdendo os campos sãos ao lado. Mesma régua
  // dos casters do plano CSM2: lista/length/componentes lidos
  // uma única vez e protegidos; ilegível vale direção ausente.
  let ehLista = false;
  try { ehLista = Array.isArray(bruta); } catch { ehLista = false; }
  if (ehLista && campoOpcoesCeu(bruta, 'length', null) === 3) {
    const componentes = [0, 1, 2].map(
      (i) => campoOpcoesCeu(bruta, i, null));
    if (componentes.every(Number.isFinite)) {
      // Magnitude também é domínio: hypot cru de [1.5e308,1.5e308,0]
      // transborda p/ Infinity (passava no > 1e-9) e o normalize do
      // CSM devolvia direção zero — cascatas sem direção de luz.
      // Escala pelo maior componente e normaliza na fotografia
      // (mesma régua do normalizar da sombra): direção sã unitária
      // segue a mesma, gigante vira unitária de verdade.
      const maior = Math.max(...componentes.map(Math.abs));
      if (maior > 0) {
        const escalados = componentes.map((v) => v / maior);
        const magnitude = Math.hypot(...escalados);
        if (maior * magnitude > 1e-9) {
          direcaoSol = escalados.map((v) => v / magnitude);
        }
      }
    }
  }
  return {
    direcaoSol,
    intensidadeSol: (() => {
      // Teto do SSOT (validarEstadoCeu): intensidade 1e308 entrava
      // crua nas luzes das cascatas; fora do domínio vale ausente
      // e o CSM usa o padrão declarado.
      const valor = finito(campo('intensidadeSol'));
      return valor != null && valor >= 0
        && valor <= INTENSIDADE_SOL_MAX ? valor : null;
    })(),
    corSol: cor(campo('corSol')),
    coberturaNuvem: finito(campo('coberturaNuvem')),
    corNuvemClara: cor(campo('corNuvemClara')),
    corNuvemSombra: cor(campo('corNuvemSombra')),
  };
}

// Scene/camera também são fronteira: objeto truthy qualquer
// ({}, getter hostil em add/isScene) lançava o erro cru dentro do
// CSM/scene.add em vez de spike inativo declarado — a entrada só
// conferia presença. Sem prova de Scene/Camera de verdade (leitura
// protegida, mesma régua do estado), o modo visual não nasce.
function sceneCameraSpikeValidos(scene, camera) {
  return campoOpcoesCeu(scene, 'isScene', null) === true
    && typeof campoOpcoesCeu(scene, 'add', null) === 'function'
    && typeof campoOpcoesCeu(scene, 'remove', null) === 'function'
    && campoOpcoesCeu(camera, 'isCamera', null) === true;
}

function criarCsm2({ scene, camera, estado: estadoBruto, opcoes }) {
  const estado = fotografarEstadoSpike(estadoBruto);
  const plano = planoCsm2({
    perto: campoOpcoesCeu(camera, 'near', null),
    longe: campoOpcoesCeu(opcoes, 'longe', 400) ?? 400,
    mapa: campoOpcoesCeu(opcoes, 'mapa', 1024) ?? 1024,
  });
  const csm = new CSM({
    camera,
    parent: scene,
    cascades: 2,
    maxFar: plano.longe,
    mode: 'practical',
    shadowMapSize: plano.mapa,
    shadowBias: campoOpcoesCeu(opcoes, 'bias', -0.0002) ?? -0.0002,
    lightDirection: new THREE.Vector3(...(estado?.direcaoSol ?? [0, 1, 0]))
      .multiplyScalar(-1).normalize(),
    lightIntensity: estado?.intensidadeSol ?? 2.8,
    lightColor: new THREE.Color(estado?.corSol ?? 0xfff0d5),
  });
  csm.fade = true;
  // Identidades já registradas: setor streamado/clone que
  // re-registra o material compartilhado contava 2x no snapshot
  // (instrumento de medição mentindo) e reaplicava o setup.
  const materiaisRegistrados = new Set();
  // Dispose terminal: sem isto o snapshot seguia ativo:true após
  // descartar e update/registro pós-dispose mexiam no CSM morto
  // (instrumento de medição mentindo, mesma régua do ceu-three).
  let descartado = false;
  return {
    get ativo() { return !descartado; },
    modo: 'csm2',
    csm,
    update(novoEstadoBruto) {
      if (descartado) return;
      const novoEstado = fotografarEstadoSpike(novoEstadoBruto);
      if (novoEstado.direcaoSol) {
        csm.lightDirection.set(...novoEstado.direcaoSol).multiplyScalar(-1).normalize();
      }
      csm.update();
    },
    registrarMaterial(material) {
      // Fronteira do material streamado: getter hostil/revogado em
      // isMesh* lançava o erro cru p/ a carga do setor (scene/camera
      // já eram protegidos, o material não), e setup que lança
      // (material congelado) idem. Ilegível/sem prova = false
      // declarado, sem contar; já registrado = true sem recontar
      // nem reaplicar o setup.
      if (descartado) return false;
      if (!material || (typeof material !== 'object'
        && typeof material !== 'function')) return false;
      if (materiaisRegistrados.has(material)) return true;
      const elegivel = campoOpcoesCeu(material, 'isMeshStandardMaterial', null) === true
        || campoOpcoesCeu(material, 'isMeshPhongMaterial', null) === true;
      if (!elegivel) return false;
      try {
        csm.setupMaterial(material);
      } catch { return false; }
      materiaisRegistrados.add(material);
      return true;
    },
    dispose() {
      if (descartado) return;
      descartado = true;
      tentarSpike(() => csm.remove());
      tentarSpike(() => csm.dispose?.());
    },
    snapshot() {
      return {
        ativo: !descartado,
        modo: 'csm2',
        plano,
        materiaisRegistrados: materiaisRegistrados.size,
        breaks: csm.breaks ? [...csm.breaks] : null,
        custos: custosDeclarados(),
        veredito: avaliarSpike('csm2', null),
      };
    },
  };
}

function criarAtlas({ scene, camera, estado: estadoBruto, opcoes }) {
  const estado = fotografarEstadoSpike(estadoBruto);
  const atlas = gerarAtlasNuvem({
    tamanho: campoOpcoesCeu(opcoes, 'tamanhoAtlas', 256) ?? 256,
    cobertura: estado?.coberturaNuvem ?? campoOpcoesCeu(opcoes, 'cobertura', 0.45) ?? 0.45,
  });
  const textura = new THREE.DataTexture(
    atlas.dados, atlas.tamanho, atlas.tamanho, THREE.RGBAFormat);
  textura.wrapS = THREE.RepeatWrapping;
  textura.wrapT = THREE.RepeatWrapping;
  textura.magFilter = THREE.LinearFilter;
  textura.minFilter = THREE.LinearMipmapLinearFilter;
  textura.generateMipmaps = true;
  textura.needsUpdate = true;

  const grupo = new THREE.Group();
  grupo.name = 'ceu-spike-atlas';
  const camadas = [];
  // 2 canopies: perto maior/mais rápida (parallax), longe menor.
  for (const [indice, cfg] of [
    { raio: 900, altura: 260, escalaUv: 3, velocidade: 0.004, opacidade: 0.85 },
    { raio: 940, altura: 340, escalaUv: 5, velocidade: 0.002, opacidade: 0.7 },
  ].entries()) {
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      uniforms: {
        uAtlas: { value: textura },
        uTempo: { value: 0 },
        uVelocidade: { value: cfg.velocidade },
        uEscalaUv: { value: cfg.escalaUv },
        uOpacidade: { value: cfg.opacidade },
        uDirecaoSol: { value: new THREE.Vector3(...(estado?.direcaoSol ?? [0, 1, 0])) },
        // Cores do estado SSOT (ceu-core): o campo é corNuvemClara/
        // corNuvemSombra — ler `corNuvem` (só existe no preset) caía
        // sempre no branco, e a sombra fixa ignorava o clima (chuva
        // com canopy branco). Sem estado, branco/cinza declarados.
        uCorNuvem: { value: new THREE.Color(estado?.corNuvemClara ?? 0xffffff) },
        uCorSombra: { value: new THREE.Color(estado?.corNuvemSombra ?? 0x8fa3b8) },
      },
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uAtlas;
        uniform float uTempo, uVelocidade, uEscalaUv, uOpacidade;
        uniform vec3 uDirecaoSol, uCorNuvem, uCorSombra;
        varying vec3 vDir;
        float faseHG(float cosTeta, float g) {
          float d = 1.0 + g * g - 2.0 * g * cosTeta;
          return (1.0 - g * g) / max(pow(d, 1.5), 1e-6);
        }
        void main() {
          // Só acima do horizonte, com fade p/ casar com o fog.
          float horizonte = smoothstep(0.02, 0.18, vDir.y);
          if (horizonte <= 0.001) discard;
          vec2 uv = vDir.xz / max(vDir.y + 0.25, 0.05) * uEscalaUv
            + vec2(uTempo * uVelocidade, uTempo * uVelocidade * 0.37);
          vec4 a = texture2D(uAtlas, uv);
          float espessura = a.b;
          float beer = exp(-${ATLAS_LUZ.extincao.toFixed(3)} * espessura);
          float powder = 1.0 - exp(-${(ATLAS_LUZ.extincao * 2).toFixed(3)} * espessura);
          float cosSol = dot(normalize(vDir), normalize(uDirecaoSol));
          float fase = ${ATLAS_LUZ.misturaLobos.toFixed(3)}
              * faseHG(cosSol, ${ATLAS_LUZ.gFrente.toFixed(3)})
            + ${(1 - ATLAS_LUZ.misturaLobos).toFixed(3)}
              * faseHG(cosSol, ${ATLAS_LUZ.gTras.toFixed(3)});
          float transmissao = clamp(
            (beer + ${ATLAS_LUZ.powder.toFixed(3)} * powder) * fase, 0.0, 1.5);
          // Slope (canal G) escurece a borda íngreme: volume sem raymarch.
          vec3 cor = mix(uCorSombra, uCorNuvem,
            clamp(transmissao * (1.0 - a.g * 0.45), 0.0, 1.0));
          gl_FragColor = vec4(cor, a.a * uOpacidade * horizonte);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const malha = new THREE.Mesh(
      new THREE.SphereGeometry(cfg.raio, 32, 16), material);
    malha.position.y = cfg.altura - cfg.raio * 0.72;
    malha.name = `ceu-spike-atlas-camada-${indice}`;
    malha.frustumCulled = false;
    malha.renderOrder = 2;
    grupo.add(malha);
    camadas.push(material);
  }
  try {
    scene.add(grupo);
  } catch (erro) {
    // Cena que recusa o canopy não deixa textura/materiais órfãos:
    // descarta o parcial (cada um protegido — descarte que lança
    // não vaza o resto nem mascara o erro da cena) e a entrada
    // declara o spike inativo.
    for (const filho of grupo.children) {
      tentarSpike(() => filho.geometry.dispose());
      tentarSpike(() => filho.material.dispose());
    }
    tentarSpike(() => textura.dispose());
    throw erro;
  }
  let descartado = false;
  return {
    get ativo() { return !descartado; },
    modo: 'atlas',
    grupo,
    update(novoEstadoBruto, tempoSegundos = 0, posicaoCamera = null) {
      if (descartado) return;
      const novoEstado = fotografarEstadoSpike(novoEstadoBruto);
      for (const material of camadas) {
        // Tempo não-finito gravava NaN no uniforme (canopy some sem
        // declaração): ilegível mantém o tempo anterior.
        if (Number.isFinite(tempoSegundos)) {
          material.uniforms.uTempo.value = tempoSegundos;
        }
        if (novoEstado.direcaoSol) {
          material.uniforms.uDirecaoSol.value.set(...novoEstado.direcaoSol);
        }
        // Troca de clima/hora recolore o canopy junto (sem isto a
        // cor ficava a da criação p/ sempre).
        if (novoEstado.corNuvemClara != null) {
          material.uniforms.uCorNuvem.value.setHex(novoEstado.corNuvemClara);
        }
        if (novoEstado.corNuvemSombra != null) {
          material.uniforms.uCorSombra.value.setHex(novoEstado.corNuvemSombra);
        }
      }
      const p = posicaoCamera ?? campoOpcoesCeu(camera, 'position', null);
      if (p && typeof p === 'object') {
        const x = campoOpcoesCeu(p, 'x', null);
        const z = campoOpcoesCeu(p, 'z', null);
        // Mesma régua do domo (ceu-three): coordenada finita absurda
        // (1e308 de save/teleporte corrompido) mandava o canopy p/
        // onde a GPU float32 não tem precisão — nuvem some sem
        // declaração. Fora do teto da câmera (50 km) a coordenada
        // mantém a anterior; a sã ao lado segue valendo.
        const coordSa = (v, anterior) => (Number.isFinite(v)
          && Math.abs(v) <= 50000 ? v : anterior);
        grupo.position.set(
          coordSa(x, grupo.position.x), 0, coordSa(z, grupo.position.z));
      }
    },
    registrarMaterial() { return false; },
    dispose() {
      if (descartado) return;
      descartado = true;
      tentarSpike(() => scene.remove(grupo));
      for (const filho of grupo.children) {
        tentarSpike(() => filho.geometry.dispose());
        tentarSpike(() => filho.material.dispose());
      }
      tentarSpike(() => textura.dispose());
    },
    snapshot() {
      return {
        ativo: !descartado,
        modo: 'atlas',
        drawCalls: camadas.length,
        atlas: {
          tamanho: atlas.tamanho,
          coberturaMedida: atlas.coberturaMedida,
          alphaMedio: atlas.alphaMedio,
          memoriaBytes: atlas.memoriaBytes,
        },
        custos: custosDeclarados(),
        veredito: avaliarSpike('atlas', null),
      };
    },
  };
}

// Entrada única. `flag` aceita a query string, URLSearchParams ou
// o modo já parseado; qualquer outra coisa = desligado declarado.
export function criarCeuSpike(entrada = {}) {
  // Entrada/opções não-objeto (null de save/URL) lançavam TypeError
  // opaco; fora do contrato vale o padrão inteiro declarado
  // (mesma régua de planoCsm2/configSombra) = spike desligado.
  if (!entrada || typeof entrada !== 'object') entrada = {};
  // Getter hostil na entrada derrubava o spike (que nasce desligado
  // declarado): régua única do núcleo, ilegível vale ausente.
  const campo = (chave, padrao) => campoOpcoesCeu(entrada, chave, padrao);
  const scene = campo('scene', null);
  const camera = campo('camera', null);
  const estado = campo('estado', null);
  const flag = campo('flag', null);
  let opcoes = campo('opcoes', {});
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const { modo, recusado } = typeof flag === 'string' && !flag.includes('=')
    ? parseCeuSpike(`ceuSpike=${flag}`)
    : parseCeuSpike(flag);
  if (!modo) return inativo({ recusado });
  if (!scene || !camera) return inativo({ recusado, erro: 'scene/camera ausentes' });
  if (modo === 'csm2' || modo === 'atlas') {
    if (!sceneCameraSpikeValidos(scene, camera)) {
      return inativo({ recusado, erro: 'scene/camera ilegiveis' });
    }
    try {
      return modo === 'csm2'
        ? criarCsm2({ scene, camera, estado, opcoes })
        : criarAtlas({ scene, camera, estado, opcoes });
    } catch {
      // Construção que lança (scene.add/CSM recusando) vale spike
      // inativo declarado, nunca o erro cru na integração.
      return inativo({ recusado, erro: `${modo} nao configuravel` });
    }
  }
  // hillaire: plano + bloqueios, zero objeto visual (declarado).
  const plano = planoHillaire(opcoes);
  return {
    ativo: false,
    modo: 'hillaire',
    plano,
    update() {},
    registrarMaterial() { return false; },
    dispose() {},
    snapshot() {
      return {
        ativo: false,
        modo: 'hillaire',
        plano,
        custos: custosDeclarados(),
        veredito: avaliarSpike('hillaire', null),
      };
    },
  };
}
