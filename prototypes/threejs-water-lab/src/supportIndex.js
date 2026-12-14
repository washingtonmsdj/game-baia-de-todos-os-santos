// Índice espacial XZ das superfícies caminháveis — Bay of All Saints.
// Engine-neutro: sem Three/Rapier. Mesma semântica do supported() original
// (baricêntrico XZ, borda inclusiva, degenerado ignorado), mas a consulta
// só testa os triângulos da célula do ponto + os triângulos grandes,
// em vez de varrer todas as superfícies a cada chamada/frame.
//
// Triângulo entra em toda célula que seu AABB XZ toca. Triângulo cujo AABB
// cobriria células demais (terreno/coastline) vai para a lista `large`,
// sempre testada — teto de memória sem perder correção.
export function createSupportIndex(surfaces, { cellSize = 4, maxCellsPerTriangle = 256 } = {}) {
  const cells = new Map();
  const large = [];
  let triangles = 0;
  let entries = 0;

  for (const mesh of surfaces || []) {
    const p = mesh?.positions || [];
    const idx = mesh?.indices || [];
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const ax = p[a], az = p[a + 2], bx = p[b], bz = p[b + 2], cx = p[c], cz = p[c + 2];
      if (![ax, az, bx, bz, cx, cz].every(Number.isFinite)) continue;
      const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(denominator) < 1e-8) continue; // degenerado em XZ: nunca suporta
      const tri = {
        ax, az, bx, bz, cx, cz, denominator,
        minX: Math.min(ax, bx, cx), maxX: Math.max(ax, bx, cx),
        minZ: Math.min(az, bz, cz), maxZ: Math.max(az, bz, cz),
      };
      triangles++;
      const x0 = Math.floor(tri.minX / cellSize), x1 = Math.floor(tri.maxX / cellSize);
      const z0 = Math.floor(tri.minZ / cellSize), z1 = Math.floor(tri.maxZ / cellSize);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > maxCellsPerTriangle) { large.push(tri); continue; }
      for (let gx = x0; gx <= x1; gx++) {
        for (let gz = z0; gz <= z1; gz++) {
          const key = gx + ',' + gz;
          let bucket = cells.get(key);
          if (!bucket) cells.set(key, bucket = []);
          bucket.push(tri);
          entries++;
        }
      }
    }
  }

  const stats = { triangles, cells: cells.size, entries, large: large.length, cellSize, lastQueryCandidates: 0 };

  function contains(tri, x, z) {
    if (x < tri.minX || x > tri.maxX || z < tri.minZ || z > tri.maxZ) return false;
    const u = ((tri.bz - tri.cz) * (x - tri.cx) + (tri.cx - tri.bx) * (z - tri.cz)) / tri.denominator;
    const v = ((tri.cz - tri.az) * (x - tri.cx) + (tri.ax - tri.cx) * (z - tri.cz)) / tri.denominator;
    return u >= 0 && v >= 0 && u + v <= 1;
  }

  function supported(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) { stats.lastQueryCandidates = 0; return false; }
    const bucket = cells.get(Math.floor(x / cellSize) + ',' + Math.floor(z / cellSize));
    stats.lastQueryCandidates = (bucket?.length || 0) + large.length;
    if (bucket) for (const tri of bucket) if (contains(tri, x, z)) return true;
    for (const tri of large) if (contains(tri, x, z)) return true;
    return false;
  }

  return { supported, stats };
}
