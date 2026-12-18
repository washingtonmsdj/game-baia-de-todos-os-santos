// Rampa de colisão para escadas (role `steps`) — Bay of All Saints.
// Engine-neutro: sem Three/Rapier. Visual continua degrau a degrau; a
// colisão é um plano contínuo sobre o mesmo footprint XZ, para a cápsula
// subir sem trepidar nem depender de autostep em cada espelho.
//
// Método: ajuste de plano y = a*x + b*z + c (mínimos quadrados) sobre os
// vértices da mesh `steps`; triângulos verticais (espelhos, degenerados
// em XZ) são descartados e os pisos têm o Y projetado no plano. O
// footprint XZ não muda: sem chão invisível fora da escada autoral.
// Inclinação acima do limite de subida do controlador NÃO é achatada
// (isso enterraria/flutuaria as pontas): a rampa sai íngreme e o
// relatório marca `climbable:false` para correção autoral (patamar,
// switchback ou rampa de verdade), nunca snap fictício.
import { COORD_MAX_M, LISTA_GEOMETRIA_MAX } from './geometriaQuadCore.mjs';

// Vocabulário público congelado + Set privado decidindo (mesma régua
// de lateralCollision/streamingGate): Set exportado mutável deixava
// importador apagar 'steps' e somar 'terrain' — escada passava crua
// degrau a degrau e terreno virava rampa, em silêncio, p/ todo mundo.
export const STEPS_ROLES = Object.freeze(['steps', 'escada', 'stairs']);
const ROLES_ESCADA = new Set(STEPS_ROLES);
export const MAX_SLOPE_DEG = 45; // = maxSlopeClimb do controlador Rapier

// Fotografia protegida da fronteira, campo a campo e uma única vez
// (mesma régua dos núcleos irmãos de suporte/lateral): opções
// null/hostis lançavam na desestruturação, getter hostil em
// role/positions derrubava a conversão inteira (inclusive a mesh sã
// ao lado), getter mutante validava um dado e a rampa usava outro, e
// surfaces string iterava caractere a caractere inventando
// superfícies. Campo ilegível vale ausente/padrão declarado dele;
// são ao lado segue valendo; o fotografado é o usado.
const ILEGIVEL = Symbol('campo-ilegivel');
const ler = (obj, campo) => {
  try { return obj?.[campo]; } catch { return ILEGIVEL; }
};
const texto = (v) => (typeof v === 'string' && v.length ? v : null);
const identidade = (v) => texto(v) ?? (Number.isFinite(v) ? v : null);
function fotografarArray(v, aceitaView = true) {
  let ehLista = false;
  try {
    ehLista = Array.isArray(v) || (aceitaView &&
      ArrayBuffer.isView(v) && !(v instanceof DataView));
  } catch { ehLista = false; }
  if (!ehLista) return null;
  const n = ler(v, 'length');
  // Teto de contagem SSOT (LISTA_GEOMETRIA_MAX, mesma régua das
  // listas irmãs): surfaces/positions/indices esparsos com length
  // de dezenas de milhões travavam a conversão fotografando buraco
  // a buraco, mesmo com a escada sã no índice 0. Acima do teto vale
  // ilegível inteiro (sem rampa/superfície fingida), nunca truncar
  // em silêncio. Sanidade do dado, não qualidade: GTX 750 é piso.
  if (!Number.isInteger(n) || n < 0 || n > LISTA_GEOMETRIA_MAX)
    return null;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const item = ler(v, i);
    out[i] = item === ILEGIVEL ? undefined : item;
  }
  return out;
}
function fotografarMesh(mesh) {
  if (!mesh || (typeof mesh !== 'object' && typeof mesh !== 'function'))
    return { id: null, role: null, positions: [], indices: [] };
  return {
    id: identidade(ler(mesh, 'id')) ??
      identidade(ler(mesh, 'sourceObject')),
    role: texto(ler(mesh, 'role')),
    positions: fotografarArray(ler(mesh, 'positions')) ?? [],
    indices: fotografarArray(ler(mesh, 'indices')) ?? [],
  };
}

// Plano da rampa: direção principal XZ dos centroides por nível de piso +
// regressão y ao longo dessa direção. Centroides por nível (não vértices)
// evitam o viés da discretização dos pisos; direção principal (não plano
// 3-parâmetros) funciona em escada reta, onde os centroides são colineares.
function fitRampPlane(treadVertices) {
  const levels = new Map();
  for (let i = 0; i + 2 < treadVertices.length; i += 3) {
    const [x, y, z] = [treadVertices[i], treadVertices[i + 1], treadVertices[i + 2]];
    if (![x, y, z].every(Number.isFinite)) continue;
    const key = Math.round(y * 1e4);
    const l = levels.get(key) || { x: 0, y, z: 0, n: 0 };
    l.x += x; l.z += z; l.n++;
    levels.set(key, l);
  }
  const pts = [...levels.values()].map(l => [l.x / l.n, l.y, l.z / l.n]);
  if (pts.length < 2) return null;
  const mean = [0, 1, 2].map(k => pts.reduce((s, p) => s + p[k], 0) / pts.length);
  let sxx = 0, sxz = 0, szz = 0;
  for (const [x, , z] of pts) { const dx = x - mean[0], dz = z - mean[2]; sxx += dx * dx; sxz += dx * dz; szz += dz * dz; }
  if (sxx + szz < 1e-12) return null;
  const theta = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  let dir = [Math.cos(theta), Math.sin(theta)]; // eixo principal em XZ
  // Orienta a direção no sentido da subida (correlação s,y positiva).
  let cov = 0;
  for (const [x, y, z] of pts) cov += ((x - mean[0]) * dir[0] + (z - mean[2]) * dir[1]) * (y - mean[1]);
  if (cov < 0) dir = [-dir[0], -dir[1]];
  let ss = 0, sy = 0;
  for (const [x, y, z] of pts) {
    const s = (x - mean[0]) * dir[0] + (z - mean[2]) * dir[1];
    ss += s * s; sy += s * (y - mean[1]);
  }
  if (ss < 1e-12) return null;
  const slope = sy / ss;
  const a = slope * dir[0], b = slope * dir[1];
  let c = mean[1] - a * mean[0] - b * mean[2];
  // Centra o desvio piso↔rampa: nem enterra o primeiro degrau nem flutua o último.
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i + 2 < treadVertices.length; i += 3) {
    const d = treadVertices[i + 1] - (a * treadVertices[i] + b * treadVertices[i + 2] + c);
    lo = Math.min(lo, d); hi = Math.max(hi, d);
  }
  if (Number.isFinite(lo)) c += (lo + hi) / 2;
  return { a, b, c };
}

export function stepsToRamp(mesh, opcoes) {
  const foto = fotografarMesh(mesh);
  const p = foto.positions, idx = foto.indices;
  const maxSlopeLido = ler(opcoes, 'maxSlopeDeg');
  const maxSlopeDeg = maxSlopeLido === ILEGIVEL || maxSlopeLido === undefined
    ? MAX_SLOPE_DEG : maxSlopeLido;
  // Limite de subida fora do domínio (Infinity/NaN/negativo) não
  // autoriza escada íngreme: nunca subível, rampa ainda colide.
  const limiteSubidaDeg = Number.isFinite(maxSlopeDeg) &&
    maxSlopeDeg >= 0 && maxSlopeDeg <= 90 ? maxSlopeDeg : -1;
  // Fronteira do dado: índice negativo/fracionário/fora da malha e
  // vértice NaN/absurdo (1e308) passavam — a área XZ virava NaN (não
  // é < 1e-8), o triângulo entrava na rampa com posição NaN e o
  // report ainda dizia climbable:true rumo ao trimesh do Rapier.
  // Triângulo inválido sai inteiro (ajuste e saída), contado no
  // report; teto de coordenada é o SSOT de 50 km.
  const trianguloValido = (ids) => ids.every(k =>
    Number.isInteger(k) && k >= 0 && k * 3 + 2 < p.length &&
    [p[k * 3], p[k * 3 + 1], p[k * 3 + 2]].every(v =>
      Number.isFinite(v) && Math.abs(v) <= COORD_MAX_M));
  let invalidTrianglesRemoved = 0;
  // Ajuste só sobre vértices de piso (triângulo não-degenerado em XZ):
  // incluir espelhos enviesaria o plano para baixo nas pontas.
  const treadVertices = [];
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const ids = [idx[i], idx[i + 1], idx[i + 2]];
    if (!trianguloValido(ids)) { invalidTrianglesRemoved++; continue; }
    const [ax, az, bx, bz, cx, cz] = ids.flatMap(k => [p[k * 3], p[k * 3 + 2]]);
    if (Math.abs((bz - cz) * (ax - cx) + (cx - bx) * (az - cz)) < 1e-8) continue;
    for (const k of ids) treadVertices.push(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
  }
  const plane = fitRampPlane(treadVertices);
  const report = {
    // id da mesh no report: sem ele o snapshot/smoke nao nomeia a escada
    // nao-subivel (C7) e reports do mesmo setor se sobrescreviam por
    // posicao no mapa do urbanWorld.
    id: foto.id,
    role: foto.role || 'steps', inputTriangles: Math.floor(idx.length / 3),
    riserTrianglesRemoved: 0, invalidTrianglesRemoved,
    rampTriangles: 0, slopeDeg: null,
    climbable: false, maxDeviation: null, heightRange: null,
  };
  if (!plane) return { mesh: null, report: { ...report, error: 'footprint-degenerado' } };
  const slopeDeg = Math.atan(Math.hypot(plane.a, plane.b)) * 180 / Math.PI;
  const positions = [], indices = [], remap = new Map();
  let maxDeviation = 0, minY = Infinity, maxY = -Infinity;
  const vertex = (k) => {
    if (remap.has(k)) return remap.get(k);
    const x = p[k * 3], y = p[k * 3 + 1], z = p[k * 3 + 2];
    const ry = plane.a * x + plane.b * z + plane.c;
    maxDeviation = Math.max(maxDeviation, Math.abs(y - ry));
    minY = Math.min(minY, ry); maxY = Math.max(maxY, ry);
    positions.push(x, ry, z);
    const id = positions.length / 3 - 1;
    remap.set(k, id);
    return id;
  };
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const [ia, ib, ic] = [idx[i], idx[i + 1], idx[i + 2]];
    if (!trianguloValido([ia, ib, ic])) continue; // já contado no ajuste
    const ax = p[ia * 3], az = p[ia * 3 + 2], bx = p[ib * 3], bz = p[ib * 3 + 2], cx = p[ic * 3], cz = p[ic * 3 + 2];
    const areaXZ = Math.abs((bz - cz) * (ax - cx) + (cx - bx) * (az - cz));
    if (areaXZ < 1e-8) { report.riserTrianglesRemoved++; continue; } // espelho vertical
    indices.push(vertex(ia), vertex(ib), vertex(ic));
    report.rampTriangles++;
  }
  Object.assign(report, {
    slopeDeg, climbable: slopeDeg <= limiteSubidaDeg && report.rampTriangles > 0,
    deviationOk: maxDeviation <= 0.24, // acima: patamar/switchback, rampa única não serve
    maxDeviation, heightRange: report.rampTriangles ? [minY, maxY] : null,
  });
  return {
    mesh: report.rampTriangles
      ? { role: 'steps-ramp', sourceRole: foto.role, positions, indices }
      : null,
    report,
  };
}

// Superfícies de colisão: `steps` vira rampa, o resto passa intacto.
// Mesh steps degenerada é descartada com relatório (nunca collider quebrado).
export function collisionSurfaces(surfaces, options) {
  const out = [], reports = [];
  // Só array é lista de superfícies: string iterava caractere a
  // caractere e cada letra virava "superfície" intacta rumo ao
  // Rapier. Elemento ilegível vale ausente; role ilegível não prova
  // nem escada nem chão são — a mesh sai com relatório nomeado em
  // vez de viajar crua e derrubar serialização/Rapier rio abaixo,
  // sem derrubar a mesh sã ao lado.
  const lista = fotografarArray(surfaces, false) ?? [];
  for (const mesh of lista) {
    if (mesh === undefined) continue;
    const roleLido = (mesh && (typeof mesh === 'object' ||
      typeof mesh === 'function')) ? ler(mesh, 'role') : null;
    if (roleLido === ILEGIVEL) {
      reports.push({
        id: identidade(ler(mesh, 'id')) ??
          identidade(ler(mesh, 'sourceObject')),
        role: null, inputTriangles: 0, riserTrianglesRemoved: 0,
        invalidTrianglesRemoved: 0, rampTriangles: 0, slopeDeg: null,
        climbable: false, deviationOk: false, maxDeviation: null,
        heightRange: null, error: 'role-ilegivel',
      });
      continue;
    }
    const role = texto(roleLido);
    if (!ROLES_ESCADA.has(role)) { out.push(mesh); continue; }
    const { mesh: ramp, report } = stepsToRamp(mesh, options);
    reports.push(report);
    if (ramp) out.push(ramp);
  }
  return { surfaces: out, reports };
}
