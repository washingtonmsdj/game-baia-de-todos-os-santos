// Adaptador Rapier da camada lateral (Three.js runtime atual).
// Trimesh estático, nunca convexHull: o hull fecharia o entalhe B57
// (abertura de passagem na contenção) e travaria a junção dos grafos.
import { partitionCollision } from './lateralCollision.js';

// Criacao transacional: se um trimesh lancar no meio da lista, os ja
// criados saem do mundo antes de propagar — collider orfao sem dono e
// parede invisivel que nenhum removerColisores alcanca (o retry do
// streaming empilharia duplicatas a cada tentativa).
export function criarCollidersTrimeshRapier(RAPIER, world, meshes) {
  const colliders = [];
  try {
    for (const mesh of meshes) {
      colliders.push(world.createCollider(
        RAPIER.ColliderDesc.trimesh(
          new Float32Array(mesh.positions), new Uint32Array(mesh.indices))));
    }
  } catch (erro) {
    removerColisoresRapier(world, colliders);
    throw erro;
  }
  return colliders;
}

export function createLateralColliders(RAPIER, world, config) {
  const { lateral, reports, stats } = partitionCollision(config);
  for (const report of reports) {
    if (!report.ok) console.warn('[lateral-collision] mesh rejeitada', report);
  }
  if (!stats.lateralDeclared && stats.lateralMeshes === 0) {
    console.warn('[lateral-collision] camada não declarada: runtime sem parede lateral');
  }
  const colliders = criarCollidersTrimeshRapier(RAPIER, world, lateral);
  return { colliders, stats, reports };
}

// Par add/remove para colisão lateral dinâmica por setor (streaming de
// ruas, onda 2 nº 9): mesma validação/partição do caminho de boot —
// malha inválida é rejeitada com relatório, nunca vira collider quebrado.
// Devolve os handles para remoção posterior com removerColisoresRapier.
export function adicionarColisoresLaterais(RAPIER, world, meshes) {
  const { lateral, reports } = partitionCollision({ lateralCollision: meshes || [] });
  for (const report of reports) {
    if (!report.ok) console.warn('[lateral-collision] mesh rejeitada', report);
  }
  const colliders = criarCollidersTrimeshRapier(RAPIER, world, lateral);
  return { colliders, reports };
}

export function removerColisoresRapier(world, colliders) {
  let removidos = 0;
  for (const collider of colliders || []) {
    if (collider && world.getCollider(collider.handle)) {
      world.removeCollider(collider, true);
      removidos++;
    }
  }
  return removidos;
}
