// Núcleo puro (sem Three.js) — câmera submersa.
// Engine-neutro: devolve parâmetros (fog/cor), quem aplica é o runtime.
// Contrato Bay: nível da água 0,35 m; onda visual não é colisão.
import { alturaOk } from './agua-nado-barco-core.mjs';

// Congelado (mesma régua das constantes irmãs): importador mutando
// near/cor mudava o fog submerso de todo consumidor em silêncio —
// near 1e308 passava direto p/ a cena no blend 1, sem gate nenhum.
export const UNDERWATER_FOG = Object.freeze({ color: 0x0b3d4a, near: 0.5, far: 38 });

// Histerese: entra submerso abaixo de surfaceY-0,08, sai acima de surfaceY+0,05.
// Sem isso a câmera pisca fog a cada onda quando o olho cruza a superfície.
// Altura só vale na régua SSOT do núcleo nado/barco (50 km): finito
// absurdo (superfície 1e308 do dado/sampler, olho -1e308) ligava
// submerso+blend 1 e o runtime escrevia fog submerso/partículas sem
// mergulho provado. Estado anterior coagido ('false' truthy) idem:
// mantinha a histerese de quem declarou fora d'água.
export function stepUnderwater(wasUnderwater, cameraY, surfaceY) {
  if (!alturaOk(cameraY) || !alturaOk(surfaceY)) return false;
  return wasUnderwater === true ? cameraY < surfaceY + 0.05 : cameraY < surfaceY - 0.08;
}

// Mistura suave 0..1 por profundidade do olho (0 na superfície, 1 a 1,2 m).
export function underwaterBlend(cameraY, surfaceY) {
  if (!alturaOk(cameraY) || !alturaOk(surfaceY)) return 0;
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

// C1: fog de superfície tem UM dono — o céu (ceu-core). O blend parte do
// fog vivo do céu (base {color,near,far} obrigatória, sem constante
// legada); em blend 0 devolve a base intacta e o runtime nem escreve.
export function fogForBlend(blend, base) {
  // Fotografia protegida, uma leitura por campo: getter hostil na
  // base lançava no update do runtime e getter mutante validava
  // near são e entregava 1e308 no lerp (fog near 5e307 escrito na
  // cena). Campo ilegível vale ausente e reprova no null abaixo.
  const ler = (campo) => {
    try { return base?.[campo]; } catch { return undefined; }
  };
  const color = ler('color');
  const near = ler('near');
  const far = ler('far');
  // Mesma régua do validarEstadoCeu (dono do fog): cor hex inteira,
  // near 0..1000, far 0..5000 e far>near. Só finito deixava base
  // absurda (near negativo, far 1e308, cor fora do hex) virar fog
  // escrito na cena em vez do null fail-closed — o resolverCeu do
  // runtime só confere elevação/direção do estado injetado.
  if (!Number.isInteger(color) || color < 0 || color > 0xffffff
      || !Number.isFinite(near) || near < 0 || near > 1000
      || !Number.isFinite(far) || far < 0 || far > 5000
      || !(far > near)) return null;
  // Blend inválido (NaN/ausente/coagido) = superfície (0), como
  // underwaterBlend/espuma: clamp de NaN daria near/far NaN no fog.
  // Número não-NaN satura (mesma régua do submerso-core): blend
  // infinito é o limite submerso, não ausência — 1e308 já saturava
  // e o infinito devolvia o fog de superfície com o olho fundo.
  const t = typeof blend === 'number' && !Number.isNaN(blend)
    ? Math.max(0, Math.min(1, blend)) : 0;
  return {
    color: lerpColor(color, UNDERWATER_FOG.color, t),
    near: lerp(near, UNDERWATER_FOG.near, t),
    far: lerp(far, UNDERWATER_FOG.far, t),
  };
}
