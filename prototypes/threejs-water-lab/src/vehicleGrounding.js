import * as THREE from 'three';
import { sampleRoadSurface, sampleGameplayGround } from './terrain.js';
import { VEICULO_LIMITES } from './veiculoCore.js';

// Grounding do veiculo instanciado do trafego (onibus do slice). Os
// tetos sao os mesmos do nucleo do dirigivel (veiculoCore): finito nao
// basta — contato degenerado (todos os pneus em x=0 ou no mesmo z)
// dividia pitch/roll por zero e devolvia supported=true com posicao e
// quaternion NaN; amostra de chao absurda (1e308) idem. Sem apoio
// provado, supported=false e position/quaternion ficam intactos (quem
// chama esconde a instancia), nunca matriz envenenada declarada boa.
const alturaValida = (y) => Number.isFinite(y)
  && Math.abs(y) <= VEICULO_LIMITES.alturaMaxM;
const contatoValido = (p) => p
  && [p.x, p.y, p.z].every((v) => Number.isFinite(v)
    && Math.abs(v) <= VEICULO_LIMITES.dimensaoMaxM);

// Apoio so existe com base mensuravel: >=4 contatos, span lateral e
// longitudinal reais e pneu dos dois lados (media de lado vazio era
// 0/0=NaN). Contato fora do envelope do veiculo e dado corrompido.
// Lista esparsa/gigante idem: every() pula buraco e spread em
// Math.max estourava a pilha (RangeError) em vez de reprovar; teto
// generoso p/ rodas de qualquer veiculo do slice, bounds por laco.
const CONTATOS_MAX = 4096;
function contatosValidos(contacts) {
  if (!Array.isArray(contacts) || contacts.length < 4
      || contacts.length > CONTATOS_MAX) return null;
  let xmin = Infinity, xmax = -Infinity, zmin = Infinity, zmax = -Infinity;
  let esquerda = false, direita = false;
  for (let i = 0; i < contacts.length; i++) {
    const p = contacts[i];
    if (!contatoValido(p)) return null;
    if (p.x < xmin) xmin = p.x;
    if (p.x > xmax) xmax = p.x;
    if (p.z < zmin) zmin = p.z;
    if (p.z > zmax) zmax = p.z;
    if (p.x < 0) esquerda = true;
    if (p.x > 0) direita = true;
  }
  if (!(xmax - xmin > 0.1) || !(zmax - zmin > 0.1)
      || !esquerda || !direita) return null;
  return { xmin, xmax, zmin, zmax };
}

// Commit so com destino gravavel: quaternion sem copy()/congelado e
// position.y somente-leitura lancavam DEPOIS de mutar position.y
// (transformacao pela metade, contra o contrato de intacto).
function gravavel(obj, prop) {
  for (let o = obj; o; o = Object.getPrototypeOf(o)) {
    const d = Object.getOwnPropertyDescriptor(o, prop);
    if (d) return 'writable' in d ? d.writable : typeof d.set === 'function';
  }
  return Object.isExtensible(obj);
}

// Pontos inferiores dos pneus medidos no próprio asset, em metros locais.
export function measureWheelContacts(root) {
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert();
  const contacts = [];
  root.traverse(object => {
    if (!object.isMesh || !/pneu/i.test(object.name)) return;
    const geometry = object.geometry.clone();
    try {
      geometry.applyMatrix4(inverse.clone().multiply(object.matrixWorld));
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
      geometry.dispose();
    }
  });
  if (contacts.length < 4) throw new Error('Pneus ausentes para apoiar o ônibus');
  return contacts;
}

export function groundVehicle(position, quaternion, heading, contacts) {
  const bounds = contatosValidos(contacts);
  if (!position || !quaternion || !heading || !bounds
      || typeof quaternion.copy !== 'function'
      || !gravavel(position, 'y')
      || !['x', 'y', 'z', 'w'].every((p) => gravavel(quaternion, p))
      || !Number.isFinite(position.x) || !Number.isFinite(position.z)
      || Math.abs(position.x) > VEICULO_LIMITES.coordMaxM
      || Math.abs(position.z) > VEICULO_LIMITES.coordMaxM
      || !alturaValida(position.y)
      || !Number.isFinite(heading.x) || !Number.isFinite(heading.z)) {
    return false;
  }
  // Heading zero (arco degenerado) normalizava p/ vetor nulo e a base
  // saia torta declarada supported; escala pelo maior componente antes
  // de normalizar (1e308 estourava o length p/ Infinity -> zero).
  const maior = Math.max(Math.abs(heading.x), Math.abs(heading.z));
  if (!(maior > 1e-9)) return false;
  const forward = new THREE.Vector3(heading.x / maior, 0, heading.z / maior)
    .normalize();
  const right = new THREE.Vector3(forward.z, 0, -forward.x);
  // Trabalha em copias: so comita position.y/quaternion com apoio
  // provado nas 3 iteracoes; amostra faltante/absurda nao deixa
  // transformacao pela metade no chamador.
  const q = new THREE.Quaternion()
    .setFromRotationMatrix(new THREE.Matrix4().makeBasis(
      right, new THREE.Vector3(0, 1, 0), forward));
  let y = position.y;
  // Reavalia as posições dos pneus após inclinar a carroceria.
  for (let iteration = 0; iteration < 3; iteration++) {
    const center = sampleRoadSurface(position.x, position.z);
    if (center != null && !alturaValida(center)) return false;
    const samples = contacts.map(local => {
      // Contato plain {x,y,z} e dado valido: nao exigir Vector3.clone
      // (lancava em vez de apoiar/reprovar nomeado).
      const rotated = new THREE.Vector3(local.x, local.y, local.z)
        .applyQuaternion(q);
      const x = position.x + rotated.x, z = position.z + rotated.z;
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
    const pitch = (avg(s => s.local.z > mid) - avg(s => s.local.z <= mid))
      / ((zmax - zmin) * longitudinalProjection);
    const roll = (avg(s => s.local.x > 0) - avg(s => s.local.x < 0))
      / ((xmax - xmin) * lateralProjection);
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
  const yAntes = position.y;
  const qAntes = [quaternion.x, quaternion.y, quaternion.z, quaternion.w];
  try {
    quaternion.copy(q);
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
