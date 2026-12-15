// Lógica pura das janelas de fachada: recebe caixas (bbox mundo) dos volumes
// de prédio e devolve posições/orientações determinísticas. Sem THREE aqui,
// para testar em Node puro. Janela é vida de protótipo declarada: não afirma
// abertura real do prédio, só quebra a parede lisa.
export function hash01(text) {
  let hash = 2166136261;
  for (const char of String(text || '')) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0) / 4294967295;
}

export function computeWindowPlacements(boxes, { maxTotal = 3000, maxPerBox = 140 } = {}) {
  const placements = [];
  for (const box of boxes || []) {
    if (placements.length >= maxTotal) break;
    const { min, max, name = '' } = box || {};
    if (!min || !max) continue;
    const width = max.x - min.x, depth = max.z - min.z, height = max.y - min.y;
    if (!(height >= 5) || !(width >= 3.5) || !(depth >= 3.5)) continue;
    if (width > 90 || depth > 90 || height > 70) continue;
    let perBox = 0;
    const faces = [
      { axis: 'z', sign: 1, span: width, fixed: max.z, from: min.x },
      { axis: 'z', sign: -1, span: width, fixed: min.z, from: min.x },
      { axis: 'x', sign: 1, span: depth, fixed: max.x, from: min.z },
      { axis: 'x', sign: -1, span: depth, fixed: min.x, from: min.z },
    ];
    for (const face of faces) {
      if (face.span < 4.5) continue;
      const cols = Math.floor((face.span - 1.8) / 2.5);
      if (cols < 1) continue;
      for (let floorY = min.y + 2.6; floorY < max.y - 1.1; floorY += 3.0) {
        for (let col = 0; col < cols; col++) {
          if (perBox >= maxPerBox || placements.length >= maxTotal) break;
          const along = face.from + (face.span / (cols + 1)) * (col + 1);
          const key = `${name}|${face.axis}${face.sign}|${Math.round(along * 2)}|${Math.round(floorY)}`;
          const roll = hash01(key);
          if (roll < 0.22) continue; // parede cega determinística
          const offset = 0.045;
          const x = face.axis === 'z' ? along : face.fixed + offset * face.sign;
          const z = face.axis === 'z' ? face.fixed + offset * face.sign : along;
          const rotationY = face.axis === 'z'
            ? (face.sign > 0 ? 0 : Math.PI)
            : (face.sign > 0 ? Math.PI / 2 : -Math.PI / 2);
          placements.push({ x, y: floorY, z, rotationY, lit: roll > 0.82, seed: roll });
          perBox++;
        }
      }
    }
  }
  return placements;
}
