import * as THREE from 'three';
import { computeWindowPlacements } from './windowPlacements.mjs';

// Janelas instanciadas nas fachadas: vidro (escuro/aceso por cor de instância)
// + moldura clara atrás. 2 draw calls no total, teto de instâncias, só em
// volumes nomeados de prédio/fachada com bbox plausível. Vida de protótipo
// declarada — não afirma abertura real nem aprova fachada.
const BUILDING_NAME = /(reboco|fachada|volumes osm|edificios identificados|edifícios identificados|predio|prédio|building|mercado|casarao|casarão)/i;
const SKIP_NAME = /(terreno|asfalto|guia|cais|contencao|fundo|areia|escada|telha|water)/i;

export function collectBuildingBoxes(root) {
  const boxes = [];
  if (!root?.traverse) return boxes;
  root.updateWorldMatrix?.(true, true);
  const box = new THREE.Box3();
  root.traverse((object) => {
    if (!object.isMesh) return;
    const materialName = (Array.isArray(object.material) ? object.material : [object.material])
      .map((m) => m?.name || '').join(' ');
    const name = `${materialName} ${object.name || ''}`;
    if (!BUILDING_NAME.test(name) || SKIP_NAME.test(materialName)) return;
    // Mesh fundido pelo merge de cidade: expandir as caixas-fonte por predio.
    if (Array.isArray(object.userData?.sourceBoxes) && object.userData.sourceBoxes.length) {
      for (const fonte of object.userData.sourceBoxes) {
        const b = new THREE.Box3(
          new THREE.Vector3(fonte.min.x, fonte.min.y, fonte.min.z),
          new THREE.Vector3(fonte.max.x, fonte.max.y, fonte.max.z))
          .applyMatrix4(object.matrixWorld);
        if (!Number.isFinite(b.min.x) || b.isEmpty()) continue;
        boxes.push({ name: fonte.name || object.name || materialName,
          min: { x: b.min.x, y: b.min.y, z: b.min.z },
          max: { x: b.max.x, y: b.max.y, z: b.max.z } });
      }
      return;
    }
    box.setFromObject(object);
    if (!Number.isFinite(box.min.x) || box.isEmpty()) return;
    boxes.push({ name: object.name || materialName,
      min: { x: box.min.x, y: box.min.y, z: box.min.z },
      max: { x: box.max.x, y: box.max.y, z: box.max.z } });
  });
  return boxes;
}

export function createFacadeWindows(root, { maxTotal = 3000 } = {}) {
  const placements = computeWindowPlacements(collectBuildingBoxes(root), { maxTotal });
  if (!placements.length) return { object: null, count: 0, lit: 0 };
  const group = new THREE.Group();
  group.name = 'janelas-fachada';
  const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion(),
    euler = new THREE.Euler(), scale = new THREE.Vector3(1, 1, 1), position = new THREE.Vector3();
  const frame = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1.06, 1.56),
    new THREE.MeshStandardMaterial({ color: 0xf5efe2, roughness: 0.8 }), placements.length);
  frame.name = 'janelas-molduras';
  const glass = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.88, 1.38),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.15,
      emissive: 0x000000 }), placements.length);
  glass.name = 'janelas-vidros';
  const dark = new THREE.Color(0x1d3a4a), litColor = new THREE.Color(0xffd98a),
    sky = new THREE.Color(0x7fb8cc);
  let lit = 0;
  placements.forEach((item, index) => {
    euler.set(0, item.rotationY, 0); quaternion.setFromEuler(euler);
    // Moldura 1,5 cm atrás do vidro, os dois fora da parede (offset no cálculo).
    const back = 0.015;
    position.set(item.x - Math.sin(item.rotationY) * back, item.y,
      item.z - Math.cos(item.rotationY) * back);
    matrix.compose(position, quaternion, scale); frame.setMatrixAt(index, matrix);
    position.set(item.x, item.y, item.z);
    matrix.compose(position, quaternion, scale); glass.setMatrixAt(index, matrix);
    if (item.lit) { glass.setColorAt(index, litColor); lit++; }
    else glass.setColorAt(index, item.seed > 0.55 ? sky : dark);
  });
  frame.instanceMatrix.needsUpdate = true;
  glass.instanceMatrix.needsUpdate = true;
  if (glass.instanceColor) glass.instanceColor.needsUpdate = true;
  frame.computeBoundingSphere?.(); glass.computeBoundingSphere?.();
  group.add(frame, glass);
  return { object: group, count: placements.length, lit };
}
