// Adaptador Rapier da camada lateral (Three.js runtime atual).
// Trimesh estático, nunca convexHull: o hull fecharia o entalhe B57
// (abertura de passagem na contenção) e travaria a junção dos grafos.
import { partitionCollision } from './lateralCollision.js';

export function createLateralColliders(RAPIER, world, config) {
  const { lateral, reports, stats } = partitionCollision(config);
  for (const report of reports) {
    if (!report.ok) console.warn('[lateral-collision] mesh rejeitada', report);
  }
  if (!stats.lateralDeclared && stats.lateralMeshes === 0) {
    console.warn('[lateral-collision] camada não declarada: runtime sem parede lateral');
  }
  const colliders = lateral.map(mesh => world.createCollider(
    RAPIER.ColliderDesc.trimesh(
      new Float32Array(mesh.positions), new Uint32Array(mesh.indices))));
  return { colliders, stats, reports };
}
