// Adaptador Rapier da camada lateral (Three.js runtime atual).
// Trimesh estático, nunca convexHull: o hull fecharia o entalhe B57
// (abertura de passagem na contenção) e travaria a junção dos grafos.
import { partitionCollision } from './lateralCollision.js';
import { CAMPO_ILEGIVEL, LISTA_GEOMETRIA_MAX, ehLista, lerCampo }
  from './geometriaQuadCore.mjs';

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
  // Remoção item a item, nunca tudo-ou-nada: handle hostil no meio da
  // lista lançava o erro cru e os colliders seguintes ficavam no
  // mundo — parede invisível órfã, e o registro do streaming já foi
  // apagado antes da chamada (removerColisores), sem caminho de volta.
  // Lista revogada idem; string iterava caractere a caractere e
  // "removia" handles undefined. Só lista de verdade dentro do teto
  // SSOT, handle lido 1x protegido e cada remoção isolada: item
  // ilegível/quebrado vale não removido, o são ao lado sai. Setor
  // real tem ordens de magnitude menos colliders que o teto, em
  // qualquer tier — GTX 750 é piso, não teto.
  if (!ehLista(colliders)) return 0;
  const total = lerCampo(colliders, 'length');
  if (!Number.isInteger(total) || total < 0
      || total > LISTA_GEOMETRIA_MAX) return 0;
  const getCollider = lerCampo(world, 'getCollider');
  const removeCollider = lerCampo(world, 'removeCollider');
  if (typeof getCollider !== 'function'
      || typeof removeCollider !== 'function') return 0;
  let removidos = 0;
  for (let i = 0; i < total; i++) {
    const collider = lerCampo(colliders, i);
    if (!collider || (typeof collider !== 'object'
        && typeof collider !== 'function')) continue;
    const handle = lerCampo(collider, 'handle');
    if (handle === undefined || handle === CAMPO_ILEGIVEL) continue;
    try {
      if (getCollider.call(world, handle)) {
        removeCollider.call(world, collider, true);
        removidos++;
      }
    } catch { /* item quebrado: segue removendo os demais */ }
  }
  return removidos;
}
