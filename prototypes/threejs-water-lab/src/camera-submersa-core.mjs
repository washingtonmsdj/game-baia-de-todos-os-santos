// Núcleo puro (sem Three.js) — câmera submersa.
// Engine-neutro: devolve parâmetros (fog/cor), quem aplica é o runtime.
// Contrato Bay: nível da água 0,35 m; onda visual não é colisão.

export const SURFACE_FOG = { color: 0xbdd5e0, near: 170, far: 650 };
export const UNDERWATER_FOG = { color: 0x0b3d4a, near: 0.5, far: 38 };

// Histerese: entra submerso abaixo de surfaceY-0,08, sai acima de surfaceY+0,05.
// Sem isso a câmera pisca fog a cada onda quando o olho cruza a superfície.
export function stepUnderwater(wasUnderwater, cameraY, surfaceY) {
  if (!Number.isFinite(cameraY) || !Number.isFinite(surfaceY)) return false;
  return wasUnderwater ? cameraY < surfaceY + 0.05 : cameraY < surfaceY - 0.08;
}

// Mistura suave 0..1 por profundidade do olho (0 na superfície, 1 a 1,2 m).
export function underwaterBlend(cameraY, surfaceY) {
  if (!Number.isFinite(cameraY) || !Number.isFinite(surfaceY)) return 0;
  const depth = surfaceY - cameraY;
  return Math.max(0, Math.min(1, depth / 1.2));
}

function lerp(a, b, t) { return a + (b - a) * t; }
function lerpColor(a, b, t) {
  const ch = (c, s) => (c >> s) & 255;
  const r = Math.round(lerp(ch(a, 16), ch(b, 16), t));
  const g = Math.round(lerp(ch(a, 8), ch(b, 8), t));
  const bl = Math.round(lerp(ch(a, 0), ch(b, 0), t));
  return (r << 16) | (g << 8) | bl;
}

// Parâmetros de fog/background para o blend atual. Em blend 0 devolve
// exatamente o fog de superfície do main.js (170/650, 0xbdd5e0): sair da
// água restaura a cena, não deixa resíduo.
export function fogForBlend(blend) {
  const t = Math.max(0, Math.min(1, blend));
  return {
    color: lerpColor(SURFACE_FOG.color, UNDERWATER_FOG.color, t),
    near: lerp(SURFACE_FOG.near, UNDERWATER_FOG.near, t),
    far: lerp(SURFACE_FOG.far, UNDERWATER_FOG.far, t),
  };
}
