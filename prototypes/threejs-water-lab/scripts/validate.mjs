import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonEstrito } from './gerar-notices.mjs';
import { lerPonteiroLfs } from './lfs-pointer-core.mjs';

// Parser estrito SSOT: com JSON.parse cru, chave duplicada fazia a
// última vencer (ex.: "swimmable":false,"swimmable":true no contrato
// da água, ou waterLevel duplicado no production.json) e o gate do
// `npm run check` aprovava o valor lavado (sonda 18/12).
const lerJson = async (caminho) => parseJsonEstrito(await readFile(caminho, 'utf8'));

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const production = await lerJson(resolve(root, '../../world/areas/mvp-centro-lacerda/production.json'));
const WORLD = production.runtime.world;
const graph = await lerJson(resolve(root, 'public/data/road_graph.json'));
const water = await lerJson(resolve(root, 'public/data/water_runtime_contract.json'));
const foundation = await lerJson(resolve(root, 'public/data/foundation_runtime.json'));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(graph.schema, 'road graph schema missing');
assert(graph.nodes.length >= 600, 'road graph unexpectedly small');
assert(graph.edges.length >= 700, 'road edge set unexpectedly small');
assert(graph.ways.length >= 150, 'road way set unexpectedly small');

const nodes = new Set(graph.nodes.map((node) => String(node.id)));
const ways = new Set(graph.ways.map((way) => Number(way.osm_way_id)));
let brokenEdges = 0;
let directedArcs = 0;
for (const edge of graph.edges) {
  if (!nodes.has(String(edge.from)) || !nodes.has(String(edge.to))) brokenEdges++;
  if (!ways.has(Number(edge.osm_way_id))) brokenEdges++;
  if (edge.access !== 'restricted') directedArcs += edge.direction === 'both' ? 2 : 1;
}
assert(brokenEdges === 0, `road graph has ${brokenEdges} broken references`);
assert(directedArcs > graph.edges.length, 'traffic graph lacks bidirectional arcs');
assert(water.gameplay.swimmable === true, 'water must remain swimmable');
assert(water.gameplay.diveable === true, 'water must remain diveable');
assert(water.gameplay.boats_supported === true, 'water must support boats');
assert(water.gameplay.runtime_surface_query_required === true, 'runtime water query contract missing');
assert(water.gameplay.runtime_buoyancy_required === true, 'runtime buoyancy contract missing');
assert(WORLD.waterLevel === water.water_level_m, 'prototype water level drifted from authored contract');
// Grafo legado (road_graph.json + src/traffic.js + src/roadGraph.js): as
// checagens de integridade acima continuam valendo para o dado legado, mas a
// exigência antiga de população (WORLD.traffic.vehicles >= 12, do contrato em
// production.json) foi APOSENTADA em 17/12/2026 (onda 1, tarefa 3): a
// simulação viva (UrbanSimulation em src/simulation/urban.js) roda com 8
// carros, então o assert validava um contrato que o runtime não cumpre nem
// consome. A divergência não é escondida: ela é registrada no campo
// `legado` da saída abaixo. Se a população viva e o contrato forem
// reconciliados um dia, restaurar um assert sobre a fonte viva, não sobre
// este número legado.
assert(Number.isInteger(WORLD.traffic.vehicles) && WORLD.traffic.vehicles > 0, 'legacy traffic population in production contract is not a positive integer');
assert(foundation.schema === 'bay-of-all-saints/foundation-runtime-v1', 'foundation runtime schema mismatch');
assert(foundation.coordinate_space === 'blender_world_meters', 'foundation coordinate space mismatch');
assert(foundation.city.buildings.length >= 1000, 'foundation building set unexpectedly small');
assert(foundation.terrain.grid.heights.length === foundation.terrain.grid.nx * foundation.terrain.grid.nz, 'terrain grid dimensions are inconsistent');
assert(foundation.city.coastline.length > 0, 'foundation coastline is missing');
// Torino: SSOT único é o sidecar de exportação + o GLB em disco (oid do
// ponteiro LFS ou hash do materializado). Nenhum literal de hash aqui:
// o literal anterior consagrava um GLB que não era o do repo.
const torinoDir = resolve(root, 'public/assets/vehicles/torino-31065');
const torinoSidecar = await lerJson(resolve(torinoDir, 'onibus_torino_31065_v03.json'));
const torinoGlbBytes = await readFile(resolve(torinoDir, 'onibus_torino_31065_v03.glb'));
// Parser estrito SSOT: cabeçalho de ponteiro + payload arbitrário
// declarava o oid do sidecar sem o conteúdo conferir (mesma régua do
// verificador canônico); ponteiro malformado lança nomeado.
const torinoPonteiro = lerPonteiroLfs(torinoGlbBytes);
const torinoGlbSha = torinoPonteiro
  ? torinoPonteiro.oid
  : createHash('sha256').update(torinoGlbBytes).digest('hex');
assert(torinoSidecar.vehicle_id === production.vehicle.id, 'Torino sidecar vehicle id drifted from production contract');
assert(torinoSidecar.source_sha256 === production.vehicle.source.sha256,
  `Torino sidecar source_sha256 ${torinoSidecar.source_sha256} != production.json ${production.vehicle.source.sha256}`);
assert(torinoGlbSha === torinoSidecar.export_sha256,
  `Torino GLB sha ${torinoGlbSha} != sidecar export_sha256 ${torinoSidecar.export_sha256}`);
assert(production.vehicle.dimensions.length === 12.0, 'Integra bus target length drifted');
assert(production.vehicle.dimensions.width === 2.55, 'Integra bus target width drifted');
assert(production.vehicle.dimensions.height === 3.25, 'Integra bus target height drifted');

console.log(JSON.stringify({
  ok: true,
  graph: {
    nodes: graph.nodes.length,
    edges: graph.edges.length,
    ways: graph.ways.length,
    directedArcs,
  },
  water: {
    level: water.water_level_m,
    swimmable: water.gameplay.swimmable,
    diveable: water.gameplay.diveable,
    boats: water.gameplay.boats_supported,
  },
  foundation: { buildings: foundation.city.buildings.length, terrainSamples: foundation.terrain.source_sample_count, grid: [foundation.terrain.grid.nx, foundation.terrain.grid.nz] },
  legado: {
    grafo: 'road_graph.json (integridade checada; runtime vivo não consome traffic.js/roadGraph.js)',
    trafficVehiclesContrato: WORLD.traffic.vehicles,
    trafficVehiclesSimulacaoViva: 8,
    divergenciaDeclarada: 'contrato legado declara 12 veículos; UrbanSimulation roda com 8; exigência >= 12 aposentada em 17/12/2026 (onda 1, tarefa 3)',
  },
  torino: { assetId: torinoSidecar.vehicle_id, glbSha256: torinoGlbSha, runtimeReady: false },
}, null, 2));

