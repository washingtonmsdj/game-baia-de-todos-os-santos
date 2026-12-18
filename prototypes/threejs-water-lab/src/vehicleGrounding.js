import * as THREE from 'three';
import { sampleRoadSurface, sampleGameplayGround } from './terrain.js';
import { VEICULO_LIMITES } from './veiculoCore.js';
import { PARAMETROS_GROUNDING } from './veiculoGroundingCore.js';

// Grounding do veiculo instanciado do trafego (onibus do slice). Os
// tetos sao os mesmos do nucleo do dirigivel (veiculoCore): finito nao
// basta — contato degenerado (todos os pneus em x=0 ou no mesmo z)
// dividia pitch/roll por zero e devolvia supported=true com posicao e
// quaternion NaN; amostra de chao absurda (1e308) idem. Sem apoio
// provado, supported=false e position/quaternion ficam intactos (quem
// chama esconde a instancia), nunca matriz envenenada declarada boa.
const alturaValida = (y) => Number.isFinite(y)
  && Math.abs(y) <= VEICULO_LIMITES.alturaMaxM;
// Fotografia protegida, uma leitura por campo: getter hostil em
// contato/posicao/heading/quaternion derrubava o grounding do
// trafego com o erro cru, e getter mutante validava um contato e
// amostrou outro (8 leituras do mesmo x). Campo ilegivel vale
// ausente e reprova sem apoio, sem mutar o destino.
const ILEGIVEL = Symbol('ilegivel');
const ler = (obj, campo) => {
  try { return obj?.[campo]; } catch { return ILEGIVEL; }
};
const contatoFoto = (p) => {
  if (!p || (typeof p !== 'object' && typeof p !== 'function')) return null;
  const foto = { x: ler(p, 'x'), y: ler(p, 'y'), z: ler(p, 'z') };
  return [foto.x, foto.y, foto.z].every((v) => Number.isFinite(v)
    && Math.abs(v) <= VEICULO_LIMITES.dimensaoMaxM) ? foto : null;
};
const contatoValido = (p) => contatoFoto(p) !== null;

// Apoio so existe com base mensuravel: >=4 contatos, span lateral e
// longitudinal reais e pneu dos dois lados (media de lado vazio era
// 0/0=NaN). Contato fora do envelope do veiculo e dado corrompido.
// Lista esparsa/gigante idem: every() pula buraco e spread em
// Math.max estourava a pilha (RangeError) em vez de reprovar; teto
// generoso p/ rodas de qualquer veiculo do slice, bounds por laco.
const CONTATOS_MAX = 4096;
function contatosValidos(contacts) {
  let total;
  try {
    if (!Array.isArray(contacts)) return null;
    total = contacts.length;
  } catch { return null; }
  if (total < 4 || total > CONTATOS_MAX) return null;
  let xmin = Infinity, xmax = -Infinity, zmin = Infinity, zmax = -Infinity;
  let esquerda = false, direita = false;
  const fotos = [];
  for (let i = 0; i < total; i++) {
    let bruto;
    try { bruto = contacts[i]; } catch { return null; }
    const p = contatoFoto(bruto);
    if (!p) return null;
    fotos.push(p);
    if (p.x < xmin) xmin = p.x;
    if (p.x > xmax) xmax = p.x;
    if (p.z < zmin) zmin = p.z;
    if (p.z > zmax) zmax = p.z;
    if (p.x < 0) esquerda = true;
    if (p.x > 0) direita = true;
  }
  if (!(xmax - xmin > 0.1) || !(zmax - zmin > 0.1)
      || !esquerda || !direita) return null;
  return { xmin, xmax, zmin, zmax, contatos: fotos };
}

// Commit so com destino gravavel: quaternion sem copy()/congelado e
// position.y somente-leitura lancavam DEPOIS de mutar position.y
// (transformacao pela metade, contra o contrato de intacto).
function gravavel(obj, prop) {
  try {
    for (let o = obj; o; o = Object.getPrototypeOf(o)) {
      const d = Object.getOwnPropertyDescriptor(o, prop);
      if (d) return 'writable' in d ? d.writable : typeof d.set === 'function';
    }
    return Object.isExtensible(obj);
  } catch { return false; }
}

// Pontos inferiores dos pneus medidos no próprio asset, em metros locais.
export function measureWheelContacts(root) {
  const contacts = [];
  try {
    const update = ler(root, 'updateMatrixWorld');
    const traverse = ler(root, 'traverse');
    const matrixWorld = ler(root, 'matrixWorld');
    if (typeof update !== 'function' || typeof traverse !== 'function'
        || !matrixWorld || typeof ler(matrixWorld, 'clone') !== 'function') {
      throw new Error('Pneus ausentes para apoiar o ônibus');
    }
    update.call(root, true);
    const inverse = matrixWorld.clone().invert();
    traverse.call(root, object => {
      // Nome Symbol/hostil lancava na RegExp e derrubava a medicao
      // inteira, inclusive o pneu sao ao lado: mesh ilegivel vale
      // ausente, e <4 no fim segue o erro declarado.
      try {
        const nome = ler(object, 'name');
        if (ler(object, 'isMesh') !== true || typeof nome !== 'string'
            || !/pneu/i.test(nome)) return;
        const fonte = ler(object, 'geometry');
        if (!fonte || typeof ler(fonte, 'clone') !== 'function') return;
        const geometry = fonte.clone();
        try {
          geometry.applyMatrix4(
            inverse.clone().multiply(ler(object, 'matrixWorld')));
          geometry.computeBoundingBox();
          const box = geometry.boundingBox;
          // Mesh "pneu" sem geometria: boundingBox nasce min=+Inf/max=-Inf
          // e o contato (NaN, Inf, NaN) contava como pneu medido, envenenando
          // o grounding de todas as instancias. So contato finito entra.
          if (!box || ![box.min.x, box.min.y, box.min.z,
            box.max.x, box.max.y, box.max.z].every(Number.isFinite)) return;
          const contato = new THREE.Vector3(
            (box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
          if (contatoValido(contato)) contacts.push(contato);
        } finally {
          try { geometry.dispose(); } catch { /* descarte ilegivel */ }
        }
      } catch { /* mesh ilegivel vale ausente */ }
    });
  } catch (e) {
    if (contacts.length >= 4) return contacts;
    throw e instanceof Error && /Pneus ausentes/.test(e.message) ? e
      : new Error('Pneus ausentes para apoiar o ônibus');
  }
  if (contacts.length < 4) throw new Error('Pneus ausentes para apoiar o ônibus');
  return contacts;
}

export function groundVehicle(position, quaternion, heading, contacts) {
  const bounds = contatosValidos(contacts);
  const pos = { x: ler(position, 'x'), y: ler(position, 'y'),
    z: ler(position, 'z') };
  const rumo = { x: ler(heading, 'x'), z: ler(heading, 'z') };
  const copy = ler(quaternion, 'copy');
  const qAntes = ['x', 'y', 'z', 'w'].map((campo) => ler(quaternion, campo));
  if (!position || !quaternion || !heading || !bounds
      || typeof copy !== 'function'
      || !qAntes.every(Number.isFinite)
      || !gravavel(position, 'y')
      || !['x', 'y', 'z', 'w'].every((p) => gravavel(quaternion, p))
      || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)
      || Math.abs(pos.x) > VEICULO_LIMITES.coordMaxM
      || Math.abs(pos.z) > VEICULO_LIMITES.coordMaxM
      || !alturaValida(pos.y)
      || !Number.isFinite(rumo.x) || !Number.isFinite(rumo.z)) {
    return false;
  }
  // Heading zero (arco degenerado) normalizava p/ vetor nulo e a base
  // saia torta declarada supported; escala pelo maior componente antes
  // de normalizar (1e308 estourava o length p/ Infinity -> zero).
  const maior = Math.max(Math.abs(rumo.x), Math.abs(rumo.z));
  if (!(maior > 1e-9)) return false;
  const forward = new THREE.Vector3(rumo.x / maior, 0, rumo.z / maior)
    .normalize();
  const right = new THREE.Vector3(forward.z, 0, -forward.x);
  // Trabalha em copias: so comita position.y/quaternion com apoio
  // provado nas 3 iteracoes; amostra faltante/absurda nao deixa
  // transformacao pela metade no chamador.
  const q = new THREE.Quaternion()
    .setFromRotationMatrix(new THREE.Matrix4().makeBasis(
      right, new THREE.Vector3(0, 1, 0), forward));
  let y = pos.y;
  // Reavalia as posições dos pneus após inclinar a carroceria.
  for (let iteration = 0; iteration < 3; iteration++) {
    const center = sampleRoadSurface(pos.x, pos.z);
    if (center != null && !alturaValida(center)) return false;
    const samples = bounds.contatos.map(local => {
      // Contato plain {x,y,z} e dado valido: nao exigir Vector3.clone
      // (lancava em vez de apoiar/reprovar nomeado).
      const rotated = new THREE.Vector3(local.x, local.y, local.z)
        .applyQuaternion(q);
      const x = pos.x + rotated.x, z = pos.z + rotated.z;
      const amostra = sampleRoadSurface(x, z)
        ?? (center == null ? null : sampleGameplayGround(x, z, center + 1));
      return { local, rotated, y: alturaValida(amostra) ? amostra : null };
    });
    if (samples.some(s => s.y == null)) return false;
    const avg = predicate => {
      const list = samples.filter(predicate);
      return list.reduce((sum, s) => sum + s.y, 0) / list.length;
    };
    const { xmin, xmax, zmin, zmax } = bounds;
    const mid = (zmin + zmax) / 2;
    const longitudinalProjection = Math.max(0.1,
      new THREE.Vector3(0, 0, 1).applyQuaternion(q).dot(forward));
    const lateralProjection = Math.max(0.1,
      new THREE.Vector3(1, 0, 0).applyQuaternion(q).dot(right));
    // Mesma régua do núcleo do dirigível (clampRad SSOT): degrau de
    // costura/borda entre eixos é artefato de amostra, não ladeira —
    // sem clamp o ônibus do tráfego apoiava a 86–89° (quase em pé)
    // declarado supported. Slope clampado em tan(clampRad).
    const slopeMax = Math.tan(PARAMETROS_GROUNDING.clampRad);
    const clampSlope = (v) => Math.min(slopeMax, Math.max(-slopeMax, v));
    const pitch = clampSlope(
      (avg(s => s.local.z > mid) - avg(s => s.local.z <= mid))
      / ((zmax - zmin) * longitudinalProjection));
    const roll = clampSlope(
      (avg(s => s.local.x > 0) - avg(s => s.local.x < 0))
      / ((xmax - xmin) * lateralProjection));
    if (!Number.isFinite(pitch) || !Number.isFinite(roll)) return false;
    const f = forward.clone().add(new THREE.Vector3(0, pitch, 0)).normalize();
    const r = right.clone().add(new THREE.Vector3(0, roll, 0));
    const up = new THREE.Vector3().crossVectors(f, r).normalize();
    r.crossVectors(up, f).normalize();
    q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, up, f));
    y = samples.reduce(
      (sum, s) => sum + s.y
        - new THREE.Vector3(s.local.x, s.local.y, s.local.z)
          .applyQuaternion(q).y,
      0) / samples.length;
    if (!alturaValida(y)
        || ![q.x, q.y, q.z, q.w].every(Number.isFinite)) return false;
  }
  const yAntes = pos.y;
  try {
    copy.call(quaternion, q);
    position.y = y;
  } catch {
    try {
      position.y = yAntes;
      [quaternion.x, quaternion.y, quaternion.z, quaternion.w] = qAntes;
    } catch { /* destino quebrado: sem apoio provado de qualquer forma */ }
    return false;
  }
  return true;
}
