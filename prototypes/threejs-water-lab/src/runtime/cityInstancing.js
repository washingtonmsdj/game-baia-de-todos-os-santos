import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Instancing/merge de runtime dos setores visuais da cidade.
//
// O package já funde células acima de 300 calls, mas o resíduo semântico
// (escada do Mercado x69, volumes OSM, inox) + várias células carregadas
// somam ~670 calls no spawn. Aqui, só em visual-cell: meshes estáticos de
// mesmo material/atributos viram InstancedMesh (geometria idêntica) ou uma
// geometria fundida por balde espacial de 64 m (preserva frustum culling).
// Ground/water e nós com papel dinâmico/semântico de gameplay ficam intactos;
// identidade dos fundidos vai em userData.sourceNames. Escape: ?instancing=0.
const EXCLUDED_NAME = /(terreno|guia|cais|contencao|fundo|areia|water|foam|halo|lamp|semaforo|signal|collision|gameplay|spawn|crossing|travessia|elevador|elevator)/i;
const EXCLUDED_USERDATA = ['boas_runtime_role', 'ordax_semantic_roles',
  'boas_water_role', 'boas_visual_only', 'boas_ground_cell', 'elevator_id',
  'elevator_role'];
// r14: detalhe/esquadria com boas_location_id nao fundia (74 meshes de
// inox/moldura/revestimento visiveis no spawn, 0 fundidos; delta 148 calls
// no main+reflexo). boas_location_id e identidade, sem consumidor de
// runtime que mova/leia o mesh (grep r14); fundir so detalhe/esquadria
// preserva a identidade em sourceNames/sourceBoxes/sourceLocationIds.
// Fachada/reboco com location segue protegida (tint por predio da lane 3).
const DETAIL_NAME = /(inox|moldura|revestimento|esquadria|vidro)/i;
// r16: o inox que sobrou (56 meshes) e peca do elevador
// (elevator_id/elevator_role, identidade p/ sistema futuro no contrato do
// merge_sector.py) - nao funde. O corte vem de: (a) vidro transparente de
// detalhe funde por material/balde (mesma cor/alfa; ordenacao entre panes
// identicas nao muda o resultado, contra agua/outro vidro o centro do
// balde decide - risco declarado, foto no probe); (b) volumes OSM em
// balde de 256 m (blockout de poucos triangulos; tint por balde fica mais
// grosso, como ja era em 64 m - declarar p/ lane 3).
const OSM_NAME = /(volumes osm|edificios identificados|edifícios identificados)/i;
const BUCKET_M = 64;
const OSM_BUCKET_M = 256;
// r18: chuva no spawn levou o main a 599/600 (margem 1). Detalhe
// (esquadria/vidro/moldura) em balde de 64 m deixava 33 meshes visiveis
// de janelasEsquadria no spawn; simulacao setor+matUuid: -16. Mesmo
// trade do OSM r16: balde 256 m, identidade em sourceNames/sourceBoxes/
// sourceLocationIds, frustum culling mais grosso declarado. Inox do
// elevador segue fora (elevator_id/role em EXCLUDED_USERDATA).
const DETAIL_BUCKET_M = 256;
const MIN_GROUP = 2;

function attributeSignature(geometry) {
  const parts = Object.entries(geometry.attributes)
    .map(([name, attr]) => `${name}:${attr.itemSize}:${attr.array?.constructor?.name}:${attr.normalized ? 1 : 0}`)
    .sort();
  return `${geometry.index ? 'indexed' : 'plain'}|${parts.join(',')}`;
}

function eligible(mesh) {
  if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh) return false;
  if (Array.isArray(mesh.material) || !mesh.material) return false;
  if (mesh.material.transparent &&
      !DETAIL_NAME.test(`${mesh.name || ''} ${mesh.material.name || ''}`)) return false;
  const geometry = mesh.geometry;
  if (!geometry?.attributes?.position) return false;
  if (Object.keys(geometry.morphAttributes || {}).length) return false;
  // Grupos com material unico sao 1 call; merge sem grupos preserva triangulos.
  if (EXCLUDED_NAME.test(mesh.name || '')) return false;
  const userData = mesh.userData || {};
  if (EXCLUDED_USERDATA.some((key) => key in userData)) return false;
  if ('boas_location_id' in userData &&
      !DETAIL_NAME.test(`${mesh.name || ''} ${mesh.material.name || ''}`)) return false;
  // Volumes OSM estaticos: game_role sem consumidor em runtime (grep r11);
  // fundir preserva triangulos e a identidade vai em sourceNames/sourceBoxes.
  // Qualquer outro game_role segue protegido.
  if (userData.game_role && userData.game_role !== 'static_building_blockout') return false;
  for (let node = mesh; node; node = node.parent) if (node.visible === false) return false;
  return true;
}

function trianglesOf(geometry) {
  const count = geometry.index ? geometry.index.count : geometry.attributes.position.count;
  return Math.floor(count / 3);
}

export function optimizeSectorScene(scene, entry = {}, options = {}) {
  const stats = { sector: entry.id ?? scene.name ?? null, role: entry.role ?? null,
    enabled: true, meshesBefore: 0, meshesAfter: 0, removedMeshes: 0,
    mergedGroups: 0, instancedGroups: 0, instancedMeshes: 0,
    trianglesBefore: 0, trianglesAfter: 0, skipped: null };
  scene.traverse((object) => {
    if (!object.isMesh) return;
    stats.meshesBefore++;
    stats.trianglesBefore += trianglesOf(object.geometry) * (object.isInstancedMesh ? object.count : 1);
  });
  stats.meshesAfter = stats.meshesBefore;
  stats.trianglesAfter = stats.trianglesBefore;
  if (entry.role && entry.role !== 'visual-cell') {
    stats.enabled = false; stats.skipped = `role-${entry.role}`;
    scene.userData.instancing = stats;
    return stats;
  }
  const minGroup = options.minGroup ?? MIN_GROUP;
  const bucketM = options.bucketM ?? BUCKET_M;
  scene.updateMatrixWorld(true);
  const rootInverse = new THREE.Matrix4().copy(scene.matrixWorld).invert();
  const geometryUse = new Map();
  scene.traverse((object) => {
    if (object.isMesh) geometryUse.set(object.geometry.uuid, (geometryUse.get(object.geometry.uuid) || 0) + 1);
  });

  const groups = new Map();
  const candidates = [];
  scene.traverse((object) => { if (eligible(object)) candidates.push(object); });
  for (const mesh of candidates) {
    const relative = new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld);
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const center = mesh.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(relative);
    const meshBucketM = OSM_NAME.test(mesh.material.name || '') ? OSM_BUCKET_M
      : DETAIL_NAME.test(`${mesh.name || ''} ${mesh.material.name || ''}`) ? DETAIL_BUCKET_M : bucketM;
    const bucket = `${meshBucketM}:${Math.floor(center.x / meshBucketM)},${Math.floor(center.z / meshBucketM)}`;
    const key = [mesh.material.uuid, attributeSignature(mesh.geometry), bucket,
      mesh.renderOrder, mesh.layers.mask, mesh.castShadow ? 1 : 0,
      mesh.receiveShadow ? 1 : 0].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ mesh, relative });
  }

  const removed = new Set();
  const additions = [];
  for (const items of groups.values()) {
    if (items.length < minGroup) continue;
    const first = items[0].mesh;
    const material = first.material;
    const sourceNames = items.slice(0, 50).map(({ mesh }) => mesh.name || '(sem nome)');
    const userData = { boasRuntimeMerged: true, sourceCount: items.length,
      sourceNames, materialName: material.name || null,
      sourceLocationIds: items.map(({ mesh }) => mesh.userData?.boas_location_id ?? null),
      // Caixas-fonte no espaco da cena do setor: janelas de fachada (lane 3)
      // coletam por predio mesmo depois do merge.
      sourceBoxes: items.map(({ mesh, relative }) => {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const box = mesh.geometry.boundingBox.clone().applyMatrix4(relative);
        return { name: mesh.name || '(sem nome)',
          min: { x: box.min.x, y: box.min.y, z: box.min.z },
          max: { x: box.max.x, y: box.max.y, z: box.max.z } };
      }) };
    let replacement = null;
    const sameGeometry = items.every(({ mesh }) => mesh.geometry.uuid === first.geometry.uuid);
    if (sameGeometry) {
      replacement = new THREE.InstancedMesh(first.geometry, material, items.length);
      items.forEach(({ relative }, index) => replacement.setMatrixAt(index, relative));
      replacement.instanceMatrix.needsUpdate = true;
      replacement.computeBoundingSphere?.();
      replacement.name = `instanced runtime ${stats.sector} ${material.name || 'material'} x${items.length}`;
      stats.instancedGroups++;
      stats.instancedMeshes += items.length;
    } else {
      const clones = items.map(({ mesh, relative }) => mesh.geometry.clone().applyMatrix4(relative));
      const merged = mergeGeometries(clones, false);
      clones.forEach((geometry) => geometry.dispose());
      if (!merged) continue;
      merged.computeBoundingSphere();
      replacement = new THREE.Mesh(merged, material);
      replacement.name = `merged runtime ${stats.sector} ${material.name || 'material'} x${items.length}`;
      stats.mergedGroups++;
    }
    replacement.castShadow = first.castShadow;
    replacement.receiveShadow = first.receiveShadow;
    replacement.renderOrder = first.renderOrder;
    replacement.layers.mask = first.layers.mask;
    replacement.frustumCulled = true;
    replacement.userData = userData;
    additions.push(replacement);
    for (const { mesh } of items) removed.add(mesh);
  }

  if (!additions.length) {
    stats.skipped = 'sem-grupo';
    scene.userData.instancing = stats;
    return stats;
  }
  for (const mesh of removed) {
    mesh.removeFromParent();
    // Só descarta geometria original fundida e sem outro usuário na cena;
    // geometria de InstancedMesh continua viva na instância.
    const inAddition = additions.some((object) => object.geometry === mesh.geometry);
    if (!inAddition && geometryUse.get(mesh.geometry.uuid) <= [...removed].filter((m) => m.geometry === mesh.geometry).length) {
      mesh.geometry.dispose();
    }
  }
  for (const object of additions) scene.add(object);
  stats.removedMeshes = removed.size;
  stats.meshesAfter = stats.meshesBefore - removed.size + additions.length;
  scene.userData.instancing = stats;
  return stats;
}

export function aggregateInstancingStats(statsList) {
  const total = { sectors: 0, meshesBefore: 0, meshesAfter: 0, removedMeshes: 0,
    mergedGroups: 0, instancedGroups: 0, instancedMeshes: 0, callsSavedEstimate: 0 };
  for (const stats of statsList || []) {
    if (!stats?.enabled) continue;
    total.sectors++;
    for (const key of ['meshesBefore', 'meshesAfter', 'removedMeshes',
      'mergedGroups', 'instancedGroups', 'instancedMeshes']) total[key] += stats[key] || 0;
  }
  total.callsSavedEstimate = total.meshesBefore - total.meshesAfter;
  return total;
}
