// Gera public/data/ruas-nomes.json: mapa osm_way_id -> nome da via,
// join das lanes do pacote autoral (global.json) com os nomes do
// road_graph.json candidato. O pacote autoral nao traz nome; o
// road_graph nao entra inteiro no runtime (536 KB) — so este mapa
// pequeno, com proveniencia e alinhamento medido. Nome e candidato
// (approved=false), igual as fontes. Uso: node scripts/gerar-ruas-nomes.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
const ler = (rel) => readFileSync(join(LAB, rel));
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const bufGraph = ler('public/data/road_graph.json');
const bufGlobal = ler('public/data/authored-streets/network/global.json');
const graph = JSON.parse(bufGraph.toString('utf8'));
const glob = JSON.parse(bufGlobal.toString('utf8'));
const ways = new Map((graph.ways ?? []).map((w) => [String(w.osm_way_id), w]));
const lanes = glob.road_network?.lanes ?? [];
const ids = [...new Set(lanes.map((l) => String(l.osm_way_id)))];
const nomes = {};
for (const id of ids.sort((a, b) => Number(a) - Number(b))) {
  const nome = ways.get(id)?.name?.trim();
  if (nome) nomes[id] = nome;
}
// Alinhamento medido: distancia dos pontos das lanes autorais a
// polilinha da mesma via no road_graph (blender_xy -> x, z=-y).
const distSeg = (px, pz, ax, az, bx, bz) => {
  const dx = bx - ax, dz = bz - az, den = dx * dx + dz * dz;
  const t = den ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / den)) : 0;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
};
const dists = [];
for (const lane of lanes) {
  const way = ways.get(String(lane.osm_way_id));
  if (!way?.blender_xy?.length) continue;
  const pts = way.blender_xy.map((p) => [p[0], -p[1]]);
  for (const p of (lane.points ?? []).filter((_, i) => i % 7 === 0)) {
    let m = Infinity;
    for (let i = 0; i + 1 < pts.length; i++)
      m = Math.min(m, distSeg(p[0], p[2], pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
    if (Number.isFinite(m)) dists.push(m);
  }
}
dists.sort((a, b) => a - b);
const pct = (q) => dists.length ? Math.round(dists[Math.min(dists.length - 1, Math.floor(dists.length * q))] * 100) / 100 : null;
const doc = {
  schema: 'boas/ruas-nomes-v1', status: 'candidate', approved: false,
  generated_by: 'scripts/gerar-ruas-nomes.mjs (agente 3, rodada 5)',
  note: 'Nome candidato do road_graph OSM por osm_way_id das lanes autorais; via sem nome no dado fica fora do mapa (minimapa declara sem-nome, nao inventa).',
  sources: [
    { file: 'public/data/road_graph.json', sha256: sha(bufGraph), status: graph.status ?? null },
    { file: 'public/data/authored-streets/network/global.json', sha256: sha(bufGlobal), id: glob.id ?? null },
  ],
  counts: { lanes: lanes.length, viasAutorais: ids.length,
    viasNomeadas: Object.keys(nomes).length,
    viasSemNome: ids.length - Object.keys(nomes).length },
  alinhamento_lane_para_via_m: { amostras: dists.length, mediana: pct(0.5), p90: pct(0.9) },
  nomes,
};
const saida = join(LAB, 'public/data/ruas-nomes.json');
writeFileSync(saida, JSON.stringify(doc, null, 1) + '\n');
console.log(JSON.stringify({ saida, counts: doc.counts,
  alinhamento: doc.alinhamento_lane_para_via_m }, null, 2));
