// Bay of All Saints — correntes de água (núcleo puro, engine-neutro).
// Sem Three/Rapier: dado de produção descreve zonas, runtime só amostra.
// Contrato: vetor em m/s no plano XZ do runtime (X,Z,-Y), maré modula
// intensidade/direção; fora de zona = zero (sem corrente inventada).

export const CURRENT_SCHEMA = 'boas/water-currents-v1';
const TAU = Math.PI * 2;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };

function falloff(zone, x, z) {
  const feather = Math.max(0.001, zone.feather_m ?? 8);
  if (zone.shape === 'circle') {
    const d = Math.hypot(x - zone.center[0], z - zone.center[1]);
    if (d >= zone.radius_m) return 0;
    return smooth((zone.radius_m - d) / feather);
  }
  if (zone.shape === 'rect') {
    const [minX, minZ, maxX, maxZ] = zone.bounds;
    if (x < minX || x > maxX || z < minZ || z > maxZ) return 0;
    const edge = Math.min(x - minX, maxX - x, z - minZ, maxZ - z);
    return smooth(edge / feather);
  }
  return 0;
}

// tide: {period_s, phase0, reverse} — reverse=true inverte na vazante
// (canal de maré); false só pulsa intensidade 0..1 (enseada).
export function tideFactor(tide, t_s) {
  if (!tide) return 1;
  const period = Math.max(1, tide.period_s ?? 21600); // ~6h semidiurna
  const s = Math.sin(TAU * (t_s / period) + (tide.phase0 ?? 0));
  return tide.reverse ? s : 0.5 + 0.5 * s;
}

export function validateCurrents(doc) {
  const errors = [];
  if (!doc || doc.schema !== CURRENT_SCHEMA) errors.push('schema');
  for (const [i, z] of (doc?.zones ?? []).entries()) {
    if (!z.id) errors.push(`zones[${i}].id`);
    if (!['circle', 'rect'].includes(z.shape)) errors.push(`zones[${i}].shape`);
    if (z.shape === 'circle' && !(z.radius_m > 0 && Array.isArray(z.center))) errors.push(`zones[${i}].circle`);
    if (z.shape === 'rect' && !(Array.isArray(z.bounds) && z.bounds.length === 4)) errors.push(`zones[${i}].bounds`);
    if (!Array.isArray(z.direction) || Math.hypot(z.direction[0], z.direction[1]) < 1e-6) errors.push(`zones[${i}].direction`);
    if (!(z.speed_m_s >= 0 && z.speed_m_s <= 3)) errors.push(`zones[${i}].speed_m_s fora 0..3 (jogável)`);
  }
  return { ok: errors.length === 0, errors };
}

// Amostra somando zonas (sobreposição mistura, teto de segurança 2.5 m/s).
export function sampleCurrent(doc, x, z, t_s = 0) {
  let vx = 0, vz = 0;
  for (const zone of doc?.zones ?? []) {
    const w = falloff(zone, x, z);
    if (!w) continue;
    const len = Math.hypot(zone.direction[0], zone.direction[1]) || 1;
    const speed = zone.speed_m_s * w * tideFactor(zone.tide, t_s);
    vx += (zone.direction[0] / len) * speed;
    vz += (zone.direction[1] / len) * speed;
  }
  const mag = Math.hypot(vx, vz);
  const cap = 2.5;
  if (mag > cap) { vx *= cap / mag; vz *= cap / mag; }
  return { vx, vz, speed: Math.hypot(vx, vz) };
}

// Deriva aplicada por modo: nadando sente 100%, mergulho 70% (coluna),
// barco 85% (casco), a pé/raso 0 — corrente não empurra quem está no chão.
export function driftForMode(mode, current, dt_s) {
  const factor = { swim: 1, dive: 0.7, boat: 0.85 }[mode] ?? 0;
  return { dx: current.vx * factor * dt_s, dz: current.vz * factor * dt_s, factor };
}

// Dado inicial candidato (NÃO aprovado): canal da baía em frente ao
// waterfront, direção ao longo da costa; validar com spawn/píer B56 e
// passe visual antes de promover a production.json.
export const CANDIDATE_CURRENTS = {
  schema: CURRENT_SCHEMA,
  approved: false,
  zones: [{
    id: 'canal-waterfront-candidato', shape: 'rect',
    bounds: [-700, -260, -180, 420], feather_m: 60,
    direction: [0.25, 1], speed_m_s: 0.55,
    tide: { period_s: 21600, phase0: 0, reverse: true },
  }],
};
