// Auditoria de superfícies autorais do slice urbano (Bay of All Saints).
// Engine-neutro, sem Three/Rapier. Uso:
//   node scripts/audit-slice-surfaces.mjs <urban_slice.json|runtime.json>
// Responde: quais roles chegam ao runtime, há mesh `steps` (escada autoral)?
// Se não há, lista candidatas a escada por geometria (malha com muitos
// triângulos verticais + pisos em níveis discretos) para promoção autoral
// com role `steps` na fonte — nunca renomear por chute no runtime.
import { readFileSync } from 'node:fs';

export function triangleStats(mesh) {
  const p = mesh?.positions || [], idx = mesh?.indices || [];
  let vertical = 0, floor = 0, ramp = 0, tris = 0;
  const levels = new Set();
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const ids = [idx[i], idx[i + 1], idx[i + 2]];
    if (ids.some(k => k * 3 + 2 >= p.length)) continue;
    const v = ids.map(k => [p[k * 3], p[k * 3 + 1], p[k * 3 + 2]]);
    if (!v.flat().every(Number.isFinite)) continue;
    tris++;
    const [a, b, c] = v;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) continue;
    const up = Math.abs(ny) / len; // 1 = piso, 0 = parede/espelho
    if (up < 0.1) vertical++;
    else if (up > 0.98) { floor++; levels.add(Math.round(((a[1] + b[1] + c[1]) / 3) * 50) / 50); }
    else ramp++;
    for (const [, y] of v) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  }
  return { tris, vertical, floor, ramp, levels: levels.size,
           heightRange: tris ? [minY, maxY] : null };
}

// Candidata a escada: pisos em >=3 níveis discretos + espelhos verticais
// em proporção relevante. Rua/calçada plana e parede pura não entram.
export function isStairCandidate(stats) {
  return stats.levels >= 3 && stats.vertical >= 4 &&
         stats.floor >= 4 && stats.vertical / Math.max(1, stats.tris) >= 0.15;
}

export function auditSurfaces(surfaces) {
  const roles = {}, rows = [];
  for (const mesh of surfaces || []) {
    const role = mesh?.role || '(sem-role)';
    roles[role] = (roles[role] || 0) + 1;
    const stats = triangleStats(mesh);
    rows.push({ role, id: mesh?.id ?? mesh?.name ?? null, ...stats,
                stairCandidate: role !== 'steps' && isStairCandidate(stats) });
  }
  return {
    total: rows.length, roles,
    stepsMeshes: rows.filter(r => ['steps', 'escada', 'stairs'].includes(r.role)),
    stairCandidates: rows.filter(r => r.stairCandidate),
    rows,
  };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('audit-slice-surfaces.mjs') ||
    process.argv[1]?.endsWith('auditar-superficies-slice.mjs')) {
  if (!process.argv[2]) {
    console.error('Uso: node scripts/audit-slice-surfaces.mjs <urban_slice.json|runtime.json>');
    process.exit(2);
  }
  const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const surfaces = data.surfaces || data.meshes || data.config?.surfaces ||
                   data.urban_slice?.surfaces || [];
  const { rows, ...summary } = auditSurfaces(surfaces);
  console.log(JSON.stringify(summary, null, 2));
}
