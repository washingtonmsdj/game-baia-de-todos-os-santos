// Gera public/data/ruas-nomes.json: mapa osm_way_id -> nome da via,
// join das lanes do pacote autoral (global.json) com os nomes do
// road_graph.json candidato. O pacote autoral nao traz nome; o
// road_graph nao entra inteiro no runtime (536 KB) — so este mapa
// pequeno, com proveniencia e alinhamento medido. Nome e candidato
// (approved=false), igual as fontes. Uso: node scripts/gerar-ruas-nomes.mjs
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonEstrito } from './gerar-notices.mjs';

const COORD_MAX_M = 50_000;
const erro = (mensagem) => { throw new Error(`ruas-nomes: ${mensagem}`); };
const objeto = (valor, rotulo) => {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    erro(`${rotulo} deve ser objeto`);
  }
  return valor;
};
const textoOpcional = (valor, rotulo) => {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== 'string' || !valor.trim()) {
    erro(`${rotulo} deve ser texto não-vazio ou null`);
  }
  return valor;
};
const idOsm = (valor, rotulo) => {
  if (!Number.isSafeInteger(valor) || valor <= 0) {
    erro(`${rotulo} deve ser osm_way_id inteiro positivo`);
  }
  return valor;
};
const pontos = (valor, rotulo, dimensoes) => {
  if (!Array.isArray(valor) || valor.length < 2) {
    erro(`${rotulo} deve ter ao menos 2 pontos`);
  }
  for (const [i, ponto] of valor.entries()) {
    if (!Array.isArray(ponto) || ponto.length !== dimensoes ||
        ponto.some((c) => typeof c !== 'number' || !Number.isFinite(c) ||
          Math.abs(c) > COORD_MAX_M)) {
      erro(`${rotulo}[${i}] deve ter ${dimensoes} coordenadas finitas até ${COORD_MAX_M} m`);
    }
  }
  return valor;
};
const sha256 = (valor, rotulo) => {
  if (typeof valor !== 'string' || !/^[0-9a-f]{64}$/.test(valor)) {
    erro(`${rotulo} deve ser sha256 hexadecimal`);
  }
  return valor;
};

export function montarDocumentoRuasNomes(graphBruto, globBruto, hashes = {}) {
  const graph = objeto(graphBruto, 'road_graph');
  const glob = objeto(globBruto, 'global autoral');
  const statusGraph = textoOpcional(graph.status, 'road_graph.status');
  const idGlobal = textoOpcional(glob.id, 'global.id');
  if (!Array.isArray(graph.ways) || graph.ways.length === 0) {
    erro('road_graph.ways deve ser lista não-vazia');
  }
  const roadNetwork = objeto(glob.road_network, 'global.road_network');
  if (!Array.isArray(roadNetwork.lanes) || roadNetwork.lanes.length === 0) {
    erro('global.road_network.lanes deve ser lista não-vazia');
  }

  // Via duplicada fazia a última vencer no Map: nome/geometria de uma
  // cópia lavava a outra em silêncio (sonda 18/12). Identidade OSM é
  // única ou o gerador reprova sem escrever.
  const ways = new Map();
  for (const [i, bruto] of graph.ways.entries()) {
    const way = objeto(bruto, `road_graph.ways[${i}]`);
    const id = idOsm(way.osm_way_id, `road_graph.ways[${i}].osm_way_id`);
    if (ways.has(id)) erro(`road_graph.ways com osm_way_id duplicado: ${id}`);
    if (way.name !== undefined && way.name !== null &&
        typeof way.name !== 'string') {
      erro(`road_graph.ways[${i}].name deve ser texto ou null`);
    }
    pontos(way.blender_xy, `road_graph.ways[${i}].blender_xy`, 2);
    ways.set(id, way);
  }

  const lanes = roadNetwork.lanes.map((bruto, i) => {
    const lane = objeto(bruto, `global.road_network.lanes[${i}]`);
    idOsm(lane.osm_way_id, `global.road_network.lanes[${i}].osm_way_id`);
    pontos(lane.points, `global.road_network.lanes[${i}].points`, 3);
    return lane;
  });
  const ids = [...new Set(lanes.map((lane) => lane.osm_way_id))]
    .sort((a, b) => a - b);
  const nomes = {};
  for (const id of ids) {
    const nome = ways.get(id)?.name?.trim();
    if (nome) nomes[String(id)] = nome;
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
    const way = ways.get(lane.osm_way_id);
    if (!way) continue;
    const pts = way.blender_xy.map((p) => [p[0], -p[1]]);
    for (const p of lane.points.filter((_, i) => i % 7 === 0)) {
      let m = Infinity;
      for (let i = 0; i + 1 < pts.length; i++) {
        m = Math.min(m, distSeg(p[0], p[2], pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
      }
      if (Number.isFinite(m)) dists.push(m);
    }
  }
  dists.sort((a, b) => a - b);
  const pct = (q) => dists.length
    ? Math.round(dists[Math.min(dists.length - 1, Math.floor(dists.length * q))] * 100) / 100
    : null;
  return {
    schema: 'boas/ruas-nomes-v1', status: 'candidate', approved: false,
    generated_by: 'scripts/gerar-ruas-nomes.mjs (agente 3, rodada 5)',
    note: 'Nome candidato do road_graph OSM por osm_way_id das lanes autorais; via sem nome no dado fica fora do mapa (minimapa declara sem-nome, nao inventa).',
    sources: [
      { file: 'public/data/road_graph.json',
        sha256: sha256(hashes?.graph, 'hash do road_graph'), status: statusGraph },
      { file: 'public/data/authored-streets/network/global.json',
        sha256: sha256(hashes?.global, 'hash do global autoral'), id: idGlobal },
    ],
    counts: { lanes: lanes.length, viasAutorais: ids.length,
      viasNomeadas: Object.keys(nomes).length,
      viasSemNome: ids.length - Object.keys(nomes).length },
    alinhamento_lane_para_via_m: { amostras: dists.length, mediana: pct(0.5), p90: pct(0.9) },
    nomes,
  };
}

const ehPrincipal = process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (ehPrincipal) {
  const LAB = join(dirname(fileURLToPath(import.meta.url)), '..');
  const ler = (rel) => readFileSync(join(LAB, rel));
  const sha = (buf) => createHash('sha256').update(buf).digest('hex');
  const bufGraph = ler('public/data/road_graph.json');
  const bufGlobal = ler('public/data/authored-streets/network/global.json');
  // Parser estrito SSOT: chave duplicada (ex.: name/status) não lava a
  // fonte com a última vencendo, como no JSON.parse cru.
  const graph = parseJsonEstrito(bufGraph.toString('utf8'));
  const glob = parseJsonEstrito(bufGlobal.toString('utf8'));
  const doc = montarDocumentoRuasNomes(graph, glob, {
    graph: sha(bufGraph), global: sha(bufGlobal),
  });
  const texto = JSON.stringify(doc, null, 1) + '\n';
  const saida = join(LAB, 'public/data/ruas-nomes.json');
  writeFileSync(`${saida}.tmp`, texto);
  renameSync(`${saida}.tmp`, saida);
  console.log(JSON.stringify({ saida, counts: doc.counts,
    alinhamento: doc.alinhamento_lane_para_via_m }, null, 2));
}
