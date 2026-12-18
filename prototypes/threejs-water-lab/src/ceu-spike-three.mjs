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

function criarCsm2({ scene, camera, estado, opcoes }) {
  const plano = planoCsm2({
    perto: camera?.near,
    longe: opcoes.longe ?? 400,
    mapa: opcoes.mapa ?? 1024,
  });
  const csm = new CSM({
    camera,
    parent: scene,
    cascades: 2,
    maxFar: plano.longe,
    mode: 'practical',
    shadowMapSize: plano.mapa,
    shadowBias: opcoes.bias ?? -0.0002,
    lightDirection: new THREE.Vector3(...(estado?.direcaoSol ?? [0, 1, 0]))
      .multiplyScalar(-1).normalize(),
    lightIntensity: estado?.intensidadeSol ?? 2.8,
    lightColor: new THREE.Color(estado?.corSol ?? 0xfff0d5),
  });
  csm.fade = true;
  let materiaisRegistrados = 0;
  return {
    ativo: true,
    modo: 'csm2',
    csm,
    update(novoEstado) {
      if (novoEstado?.direcaoSol) {
        csm.lightDirection.set(...novoEstado.direcaoSol).multiplyScalar(-1).normalize();
      }
      csm.update();
    },
    registrarMaterial(material) {
      if (!material?.isMeshStandardMaterial && !material?.isMeshPhongMaterial) return false;
      csm.setupMaterial(material);
      materiaisRegistrados++;
      return true;
    },
    dispose() {
      csm.remove();
      csm.dispose?.();
    },
    snapshot() {
      return {
        ativo: true,
        modo: 'csm2',
        plano,
        materiaisRegistrados,
        breaks: csm.breaks ? [...csm.breaks] : null,
        custos: custosDeclarados(),
        veredito: avaliarSpike('csm2', null),
      };
    },
  };
}

function criarAtlas({ scene, camera, estado, opcoes }) {
  const atlas = gerarAtlasNuvem({
    tamanho: opcoes.tamanhoAtlas ?? 256,
    cobertura: estado?.coberturaNuvem ?? opcoes.cobertura ?? 0.45,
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
  scene.add(grupo);
  return {
    ativo: true,
    modo: 'atlas',
    grupo,
    update(novoEstado, tempoSegundos = 0, posicaoCamera = null) {
      for (const material of camadas) {
        material.uniforms.uTempo.value = tempoSegundos;
        if (novoEstado?.direcaoSol) {
          material.uniforms.uDirecaoSol.value.set(...novoEstado.direcaoSol);
        }
        // Troca de clima/hora recolore o canopy junto (sem isto a
        // cor ficava a da criação p/ sempre).
        if (Number.isInteger(novoEstado?.corNuvemClara)) {
          material.uniforms.uCorNuvem.value.setHex(novoEstado.corNuvemClara);
        }
        if (Number.isInteger(novoEstado?.corNuvemSombra)) {
          material.uniforms.uCorSombra.value.setHex(novoEstado.corNuvemSombra);
        }
      }
      const p = posicaoCamera ?? camera?.position;
      if (p) grupo.position.set(p.x ?? 0, 0, p.z ?? 0);
    },
    registrarMaterial() { return false; },
    dispose() {
      scene.remove(grupo);
      for (const filho of grupo.children) {
        filho.geometry.dispose();
        filho.material.dispose();
      }
      textura.dispose();
    },
    snapshot() {
      return {
        ativo: true,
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
  let { scene, camera, estado = null, flag = null, opcoes = {} } = entrada;
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const { modo, recusado } = typeof flag === 'string' && !flag.includes('=')
    ? parseCeuSpike(`ceuSpike=${flag}`)
    : parseCeuSpike(flag);
  if (!modo) return inativo({ recusado });
  if (!scene || !camera) return inativo({ recusado, erro: 'scene/camera ausentes' });
  if (modo === 'csm2') return criarCsm2({ scene, camera, estado, opcoes });
  if (modo === 'atlas') return criarAtlas({ scene, camera, estado, opcoes });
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
