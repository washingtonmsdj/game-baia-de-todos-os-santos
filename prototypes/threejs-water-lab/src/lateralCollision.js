// Camada de colisão lateral — Bay of All Saints (runtime, engine-neutra).
//
// Problema medido (B56, auditoria lateral): a contenção costeira é só
// visual, sem role; a face está a 0,016 m do eixo do grafo 1426173327.
// Se a parede entrar em `config.surfaces`, ela polui o índice de suporte
// de chão; se entrar como obstáculo convexHull, o hull fecha o entalhe
// B57 e trava a junção; se ficar só visual, o jogador atravessa a parede.
//
// Contrato: colisão lateral é camada própria, separada do chão:
//   config.lateralCollision = [{
//     id, role: 'lateral_collision', sourceObject, sourceRevision,
//     positions: [x,y,z,...], indices: [...],  // runtime: X, Y(up), Z
//     approved: false
//   }]
// Blender (X,Y,Z) -> runtime (X, Z, -Y), metros, sem reflexão no loader.
//
// Regras:
// - lateral NUNCA entra no supportIndex/supported() (parede não é chão);
// - lateral entra na física como trimesh estático (preserva abertura);
// - mesh inválida é rejeitada com relatório, nunca vira collider quebrado;
// - sem camada lateral declarada, o runtime declara ausência — não finge
//   parede a partir do visual.
export const LATERAL_ROLES = new Set([
  'lateral_collision', 'collision_lateral', 'wall_collision', 'parede',
]);
export const PLAYER_RADIUS_M = 0.32;
export const NPC_RADIUS_M = 0.45;

export function isLateralRole(role) {
  return LATERAL_ROLES.has(String(role || '').trim().toLowerCase());
}

function validateMesh(mesh) {
  const errors = [];
  const p = mesh?.positions, idx = mesh?.indices;
  if (!Array.isArray(p) || p.length < 9 || p.length % 3 !== 0) {
    errors.push('positions ausente ou não múltiplo de 3');
  } else if (!p.every(Number.isFinite)) {
    errors.push('positions com valor não finito');
  }
  if (!Array.isArray(idx) || idx.length < 3 || idx.length % 3 !== 0) {
    errors.push('indices ausente ou não múltiplo de 3');
  } else if (Array.isArray(p)) {
    const max = p.length / 3 - 1;
    if (!idx.every(k => Number.isInteger(k) && k >= 0 && k <= max)) {
      errors.push('indices fora do intervalo de vértices');
    }
  }
  return errors;
}

export function meshBounds(mesh) {
  const p = mesh?.positions || [];
  if (p.length < 3) return null;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < p.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], p[i + a]);
      hi[a] = Math.max(hi[a], p[i + a]);
    }
  }
  return { lo, hi };
}

// Separa chão de parede. Aceita a camada nova (config.lateralCollision)
// e, por compatibilidade, meshes com role lateral ainda dentro de
// config.surfaces — essas saem do chão e vão para a camada lateral.
export function partitionCollision(config) {
  const ground = [], lateral = [], reports = [];
  const take = (mesh, origin) => {
    const errors = validateMesh(mesh);
    const report = {
      id: mesh?.id || mesh?.sourceObject || mesh?.role || '(sem id)',
      role: mesh?.role || null, origin,
      triangles: Array.isArray(mesh?.indices) ? mesh.indices.length / 3 : 0,
      bounds: errors.length ? null : meshBounds(mesh),
      ok: errors.length === 0, errors,
    };
    reports.push(report);
    if (!report.ok) return;
    (isLateralRole(mesh.role) || origin === 'lateralCollision' ? lateral : ground).push(mesh);
  };
  for (const mesh of config?.surfaces || []) take(mesh, 'surfaces');
  for (const mesh of config?.lateralCollision || []) {
    // Na camada própria o role é obrigatório e explícito: sem role não
    // há como distinguir parede autoral de visual vazado para o runtime.
    if (!isLateralRole(mesh?.role)) {
      reports.push({
        id: mesh?.id || '(sem id)', role: mesh?.role || null,
        origin: 'lateralCollision', triangles: 0, bounds: null, ok: false,
        errors: ['role lateral ausente: esperado lateral_collision'],
      });
      continue;
    }
    take(mesh, 'lateralCollision');
  }
  return {
    ground, lateral, reports,
    stats: {
      groundMeshes: ground.length,
      lateralMeshes: lateral.length,
      lateralTriangles: lateral.reduce((s, m) => s + m.indices.length / 3, 0),
      rejected: reports.filter(r => !r.ok).length,
      // Ausência declarada: runtime sem camada lateral não tem parede.
      lateralDeclared: Array.isArray(config?.lateralCollision),
    },
  };
}

// Gate de folga do eixo pedonal até a parede (mesma semântica da
// auditoria B56): null = sem hit no alcance; folga precisa ser > raio.
export function lateralClearanceGate(minDistM) {
  if (minDistM === null || minDistM === undefined) {
    return { player: true, npc: true };
  }
  return { player: minDistM > PLAYER_RADIUS_M, npc: minDistM > NPC_RADIUS_M };
}

// Valida o documento exportado da camada (boas/lateral-collision-v1)
// antes de ele virar config do runtime.
export function validateLateralDocument(doc) {
  const errors = [], warnings = [];
  if (doc?.schema !== 'boas/lateral-collision-v1') {
    errors.push('schema esperado boas/lateral-collision-v1');
  }
  if (!doc?.source?.file || !doc?.source?.revision || !doc?.source?.sha256) {
    errors.push('source {file, revision, sha256} obrigatório (proveniência)');
  }
  if (!Array.isArray(doc?.meshes) || doc.meshes.length === 0) {
    errors.push('meshes vazio: camada lateral sem geometria não é camada');
  }
  for (const mesh of doc?.meshes || []) {
    if (!isLateralRole(mesh?.role)) errors.push(`mesh ${mesh?.id || '?'} sem role lateral`);
    if (!mesh?.sourceObject) warnings.push(`mesh ${mesh?.id || '?'} sem sourceObject`);
    errors.push(...validateMesh(mesh).map(e => `mesh ${mesh?.id || '?'}: ${e}`));
  }
  if (doc?.approved !== false && doc?.approved !== true) {
    warnings.push('approved não declarado; tratar como candidata (false)');
  }
  return { ok: errors.length === 0, errors, warnings };
}
