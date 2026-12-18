import * as THREE from 'three';
import { criarEstadoAnimacaoAvatar, passoAnimacaoAvatar, atualizarRumo,
  decidirYawForcado, snapshotAnimacaoAvatar, PARAMETROS_ANIM_AVATAR }
  from './avatarAnimCore.js';

// Avatar articulado procedural (prep-19, entrega 19B): primitivas com
// pivôs nos joints consumindo o núcleo puro avatarAnimCore. Mesma API da
// cápsula histórica (update(posicao, visivel, dt, opcoes) + object), com
// opcoes opcionais { yawForcado, yawCamera, velocidade, grounded,
// velocityY, miraBlend, modoAgua, avatarSegueCameraParado } — sem opcoes,
// velocidade deriva do delta de posição e o rumo segue o deslocamento
// (âncora de 8 cm, como a cápsula). Identidade visual preservada: tronco
// laranja, boné verde, anel amarelo no chão. Sem castShadow na v1
// (orçamento D5); ≤16 meshes, contados no snapshot.
//
// Convenção local: frente = −Z (cone-nariz histórico em z=−0,48; rumo do
// grupo = atan2(dx,dz)+π). Pitch positivo do núcleo = membro para a
// frente ⇒ tronco/cabeça (topo acima do pivô) usam rotation.x = −pitch
// e membros (abaixo do pivô) rotation.x = +pitch.

// Leitura protegida campo a campo, uma unica vez por campo — mesma
// regua da capsula/top-down: getter hostil em posicao/opcoes
// derrubava o update inteiro com o erro cru, apagando o campo sao
// ao lado. Campo ilegivel vale ausente (padrao declarado dele).
const lerAvatar = (obj, campo) => {
  try { return obj?.[campo]; } catch { return undefined; }
};
const vetorAvatar = (v) => {
  let ehArray = false;
  try { ehArray = Array.isArray(v); } catch { /* ilegivel: nao amostra */ }
  return [lerAvatar(v, ehArray ? 0 : 'x'), lerAvatar(v, ehArray ? 1 : 'y'),
    lerAvatar(v, ehArray ? 2 : 'z')];
};

const mat = (cor, roughness = 0.6) =>
  new THREE.MeshStandardMaterial({ color: cor, roughness });
const caixa = (l, a, p, material, y) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(l, a, p), material);
  m.position.y = y;
  return m;
};
// Pivô de membro: grupo na articulação, malha pendurada para baixo.
function membro(largura, comprimento, material) {
  const pivo = new THREE.Group();
  pivo.add(caixa(largura, comprimento, largura, material, -comprimento / 2));
  return pivo;
}

export function createAvatarArticulado(scene) {
  const group = new THREE.Group();
  group.name = 'jogador-avatar-articulado';
  const pele = mat(0xf2c49b, 0.7), camisa = mat(0xe4572e, 0.55);
  const calca = mat(0x2b3a4a, 0.7), bone = mat(0x14532d, 0.6);

  const quadril = new THREE.Group();
  quadril.position.y = 0.92;
  quadril.add(caixa(0.34, 0.22, 0.2, calca, 0));
  const tronco = new THREE.Group();
  tronco.position.y = 0.1;
  tronco.add(caixa(0.44, 0.52, 0.24, camisa, 0.26));
  const cabeca = new THREE.Group();
  cabeca.position.y = 0.58;
  const cranio = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), pele);
  cranio.position.y = 0.14;
  const boneMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.19, 0.19, 0.09, 14), bone);
  boneMesh.position.y = 0.27;
  const aba = caixa(0.24, 0.03, 0.18, bone, 0.23);
  aba.position.z = -0.2;
  cabeca.add(cranio, boneMesh, aba);
  tronco.add(cabeca);
  quadril.add(tronco);

  const braco = (lado) => {
    const ombro = membro(0.11, 0.32, camisa);
    ombro.position.set(lado * 0.28, 0.46, 0);
    const cotovelo = membro(0.09, 0.3, pele);
    cotovelo.position.y = -0.32;
    ombro.add(cotovelo);
    tronco.add(ombro);
    return { ombro, cotovelo };
  };
  const perna = (lado) => {
    const quad = membro(0.14, 0.44, calca);
    quad.position.set(lado * 0.11, -0.05, 0);
    const joelho = membro(0.11, 0.42, calca);
    joelho.position.y = -0.44;
    const pe = caixa(0.11, 0.07, 0.24, mat(0x222222, 0.8), -0.44);
    pe.position.z = -0.05;
    joelho.add(pe);
    quad.add(joelho);
    quadril.add(quad);
    return { quad, joelho };
  };
  // Esquerda do personagem = +X local (frente −Z): ombroE em x>0.
  const bE = braco(1), bD = braco(-1), pE = perna(1), pD = perna(-1);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.88, 32),
    new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true,
      opacity: 0.95, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;
  group.add(quadril, ring);
  group.visible = false;
  scene.add(group);

  let meshes = 0;
  group.traverse((o) => { if (o.isMesh) meshes++; });

  const anim = criarEstadoAnimacaoAvatar();
  let anchor = null, heading = null, headingAlvo = null;
  let ultimaPos = null, ultimaPose = null, disposed = false;

  return {
    object: group,
    update(position, visible, dt = 1 / 60, opcoes = {}) {
      // dispose terminal (igual a capsula): update tardio nao
      // ressuscita grupo removido com recursos descartados.
      if (disposed) return;
      // Fotografia das opcoes: cada campo lido 1x protegido (null/
      // hostil vale o padrao declarado dele, sao ao lado preservado).
      const op = {
        velocidade: lerAvatar(opcoes, 'velocidade'),
        yawForcado: lerAvatar(opcoes, 'yawForcado'),
        miraBlend: lerAvatar(opcoes, 'miraBlend'),
        yawCamera: lerAvatar(opcoes, 'yawCamera'),
        avatarSegueCameraParado: lerAvatar(opcoes, 'avatarSegueCameraParado'),
        grounded: lerAvatar(opcoes, 'grounded'),
        velocityY: lerAvatar(opcoes, 'velocityY'),
        modoAgua: lerAvatar(opcoes, 'modoAgua'),
      };
      group.visible = visible === true; // 'false' coagido mostrava o avatar
      if (!position) return;
      const [x, y, z] = vetorAvatar(position);
      // Finito não basta (tetos da câmera: 50 km/5 km): posição
      // absurda punha o grupo a 1e308 m e envenenava âncora/última
      // posição; fora da régua não amostra, igual ao NaN.
      if (![x, y, z].every(Number.isFinite)
        || Math.abs(x) > 50000 || Math.abs(y) > 5000
        || Math.abs(z) > 50000) return;
      // Mesma faixa do núcleo/cameraModos (0..0,25 s): o piso de
      // 1 ms fazia dt 0/negativo/quebrado — que o cameraModos já
      // entrega como 0 — animar e girar o avatar quadro a quadro
      // sem tempo passar (600 quadros dt 0 = marcha "correr" e
      // 1 rad de virada). Sem dt provado, posição/visibilidade
      // sincronizam e pose/rumo ficam; omitido segue o padrão
      // 1/60 do parâmetro.
      const passo = Math.min(0.25,
        Math.max(Number.isFinite(dt) ? dt : 0, 0));

      // Velocidade: explícita do integrador ou derivada do delta.
      // Sem passo não há delta por tempo: derivada vale 0, nunca
      // Infinity/NaN da divisão por zero.
      let velocidade = op.velocidade;
      if (!Number.isFinite(velocidade)) {
        velocidade = ultimaPos && passo > 0
          ? Math.hypot(x - ultimaPos[0], z - ultimaPos[2]) / passo : 0;
        if (velocidade > 30) velocidade = 0; // teleporte não vira corrida
      }
      // Teleporte/reset: âncora antiga faria o avatar virar para a
      // direção do salto. Reancora no destino, rumo preservado.
      if (ultimaPos && Math.hypot(x - ultimaPos[0], z - ultimaPos[2]) > 5) {
        anchor = [x, z]; headingAlvo = heading;
      }
      ultimaPos = [x, y, z];

      // Rumo: forçado (mira/andando em 3ª) manda; senão âncora histórica.
      // Yaw coagido não é rumo provado (true inventava 1 rad, '1'/NaN
      // resetavam a âncora todo quadro e o avatar deslizava sem
      // virar): só número finito força; resto cai na âncora, igual
      // ao decidirYawForcado do núcleo.
      const yawExplicito = Number.isFinite(op.yawForcado)
        ? op.yawForcado : null;
      const yawForcado = yawExplicito ?? decidirYawForcado({
        miraBlend: op.miraBlend ?? 0,
        yawCamera: op.yawCamera ?? 0,
        velocidade,
        avatarSegueCameraParado: op.avatarSegueCameraParado ?? false,
      });
      if (Number.isFinite(yawForcado) && (yawExplicito != null
        || Number.isFinite(op.yawCamera))) {
        // yaw da câmera → rumo do grupo (frente local −Z).
        const alvo = yawForcado + Math.PI;
        // Primeiro quadro também passa pelo núcleo: adotar o alvo
        // cru gravava heading 1e308 sem volta (normalizarRumo lá).
        heading = atualizarRumo(heading ?? alvo, alvo, passo,
          Number.isFinite(op.miraBlend) && op.miraBlend > 0.5
            ? PARAMETROS_ANIM_AVATAR.taxaRumoMirando
            : PARAMETROS_ANIM_AVATAR.taxaRumoAndando);
        headingAlvo = heading;
        anchor = [x, z];
      } else {
        if (!anchor) anchor = [x, z];
        if (Math.hypot(x - anchor[0], z - anchor[1]) > 0.08) {
          headingAlvo = Math.atan2(x - anchor[0], z - anchor[1]) + Math.PI;
          anchor = [x, z];
          if (heading == null) heading = headingAlvo;
        }
        if (heading != null && headingAlvo != null) {
          heading = atualizarRumo(heading, headingAlvo, passo, 10);
        }
      }
      if (heading != null) group.rotation.y = heading;

      const pose = passoAnimacaoAvatar(anim, {
        dt: passo, velocidade,
        grounded: op.grounded ?? true,
        velocityY: op.velocityY ?? 0,
        miraBlend: op.miraBlend ?? 0,
        modoAgua: op.modoAgua ?? null,
      });
      ultimaPose = pose;
      quadril.position.y = 0.92 + pose.quadrilY;
      quadril.rotation.z = pose.inclinacaoLateral;
      tronco.rotation.set(-pose.troncoPitch, pose.troncoYaw, 0);
      cabeca.rotation.x = -pose.cabecaPitch;
      // Membros pendem abaixo do pivô: pitch positivo (frente, −Z)
      // é rotation.x positivo; flexão de cotovelo traz o antebraço
      // para a frente (+X) e a de joelho leva a canela para trás (−X).
      bE.ombro.rotation.x = pose.ombroE;
      bD.ombro.rotation.x = pose.ombroD;
      bE.cotovelo.rotation.x = pose.cotoveloE;
      bD.cotovelo.rotation.x = pose.cotoveloD;
      pE.quad.rotation.x = pose.quadrilE;
      pD.quad.rotation.x = pose.quadrilD;
      pE.joelho.rotation.x = -pose.joelhoE;
      pD.joelho.rotation.x = -pose.joelhoD;
      group.position.set(x, y, z);
    },
    dispose() {
      if (disposed) return; disposed = true;
      group.visible = false;
      scene.remove(group);
      group.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    },
    snapshot() {
      if (!ultimaPose) return { rumoGraus: 0, velocidade: 0,
        estado: 'idle', fase: 0, meshes, fonte: 'procedural' };
      return { ...snapshotAnimacaoAvatar(ultimaPose,
        (heading ?? 0) * 180 / Math.PI, meshes), fonte: 'procedural' };
    },
  };
}
