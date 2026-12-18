import { WORLD, exigirWorldConfig } from './worldConfig.js';
import { COORD_MAX_M } from './geometriaQuadCore.mjs';
let officialGround = null;
export function configureGroundSurface(surface) { officialGround = surface; }
// Costa autoral (?costa=1, implicada por ?water=1): ponto-no-polígono da
// coastline (coastCore). Sem costa não há afirmação de água: isWaterAt
// responde false declarado, nunca chuta lado por busca ordenada em z.
let waterQuery = null;
export function configureWaterQuery(fn) { waterQuery = typeof fn === 'function' ? fn : null; }
// Fronteira única das consultas de chão/água: o composto com a costa
// (comporChaoComCosta) e qualquer superfície injetada passam por aqui.
// Consulta que lança, retorno coagido ('false' truthy virava água no
// loop da água) ou altura absurda/string crua derrubava o quadro ou
// teleportava quem consome (nado/barco, veículo, restore): só vale
// booleano true de verdade e altura finita dentro do teto SSOT de
// coordenada; o resto é ausência declarada (false/null), como sem
// costa/sem chão. Coordenada fora da régua nem consulta.
const coordOk = (v) => Number.isFinite(v) && Math.abs(v) <= COORD_MAX_M;
export function isWaterAt(x, z) {
  if (!waterQuery || !coordOk(x) || !coordOk(z)) return false;
  try { return waterQuery(x, z) === true; } catch { return false; }
}
function amostrar(x, z, ceiling, roadOnly) {
  if (!officialGround || !coordOk(x) || !coordOk(z)) return null;
  if (typeof ceiling !== 'number' || Number.isNaN(ceiling)) return null;
  let y;
  try { y = officialGround.sample(x, z, ceiling, roadOnly); }
  catch { return null; }
  return Number.isFinite(y) && Math.abs(y) <= COORD_MAX_M ? y : null;
}
export function sampleTerrainHeight(x, z) { return amostrar(x, z, Infinity, false); }
export function sampleGameplayGround(x, z, ceiling = Infinity) { return amostrar(x, z, ceiling, false); }
export function sampleRoadSurface(x, z) { return amostrar(x, z, Infinity, true); }
export function sampleRoadHeight(x, z) { return sampleRoadSurface(x, z) ?? sampleTerrainHeight(x, z); }
export function terrainSourceAt() {
  let source;
  try { source = officialGround?.source; } catch { return 'pending'; }
  return typeof source === 'string' && source ? source : 'pending';
}
// Bounds derivados do WORLD: funcao com cache, calculada no 1o uso apos a
// inicializacao do worldConfig (antes era const de top-level, o que forcava
// o manifesto a carregar na avaliacao do grafo de imports).
let worldBoundsCache=null;
export function worldBounds() {
  if (worldBoundsCache) return worldBoundsCache;
  exigirWorldConfig();
  worldBoundsCache=Object.freeze({
    minX:Math.min(WORLD.cityBounds.minX,WORLD.oceanBounds.minX),
    maxX:Math.max(WORLD.cityBounds.maxX,WORLD.oceanBounds.maxX),
    minZ:Math.min(WORLD.cityBounds.minZ,WORLD.oceanBounds.minZ),
    maxZ:Math.max(WORLD.cityBounds.maxZ,WORLD.oceanBounds.maxZ),
  });
  return worldBoundsCache;
}
