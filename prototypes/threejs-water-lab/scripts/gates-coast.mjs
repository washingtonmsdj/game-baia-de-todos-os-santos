// Gates duros da costa (mesmo código do runtime: coastCore + aplicarCostaColisao).
import fs from 'fs';
import { createCoast, createMeshSampler } from '../src/coastCore.mjs';
import { aplicarCostaColisao } from '../src/coastRuntime.js';
import { parseJsonEstrito } from './gerar-notices.mjs';
const root = process.argv[2];
if (!root || process.argv.length > 3) {
  console.error('uso: node scripts/gates-coast.mjs <raiz-com-data/>');
  process.exit(2);
}
// Parser estrito SSOT: com JSON.parse cru, chave duplicada fazia a
// última vencer (ex.: "rota_encontrada":false,"rota_encontrada":true
// lavava o gate do barco) e overflow virava Infinity silencioso.
const lerJson = (caminho) => parseJsonEstrito(fs.readFileSync(caminho, 'utf8'));
const doc = (()=>{const d=root+'/data/coast/setores/';const g=lerJson(d+'global.json');const meshes=[];for(const e of g.setores){const s=lerJson(d+e.file);for(const m of s.meshes)meshes.push({...m,setor:s.id});}return {...g,meshes};})();
const coast = createCoast(doc);
const surf = lerJson(root + '/data/official_surfaces.json');
const surfaces = surf.meshes.map((m) => { const p = Float32Array.from(m.positions); for (let i = 2; i < p.length; i += 3) p[i] = -p[i]; return { name: m.name, role: m.role, positions: Array.from(p), indices: m.indices }; });
const { config, relatorio } = aplicarCostaColisao({ surfaces, lateralCollision: [] }, coast);
const terrColl = createMeshSampler(config.surfaces.filter((s) => s.role === 'terrain'));
const wallTops = []; for (const m of doc.meshes.filter((m) => m.id === 'cais-parede')) for (let i = 0; i < m.positions.length; i += 3) if (m.positions[i + 1] > 2) wallTops.push([m.positions[i], m.positions[i + 1], m.positions[i + 2]]);
const g = {};
// 1) topo da parede = terreno de colisão recortado na linha (buraco/degrau na borda)
{
  let max = 0, n = 0, semChao = 0;
  for (const [x, y, z] of wallTops) {
    // amostra 5 cm para dentro da terra (a linha é a própria borda)
    let best = null;
    for (const [dx, dz] of [[0.05, 0], [-0.05, 0], [0, 0.05], [0, -0.05]]) {
      if (coast.isWater(x + dx, z + dz)) continue;
      const yy = terrColl(x + dx, z + dz); if (yy !== null) { best = yy; break; }
    }
    if (best === null) { semChao++; continue; }
    max = Math.max(max, Math.abs(best - y)); n++;
  }
  g.borda_cais_topo_vs_colisao = { amostras: n, max_diferenca_m: +max.toFixed(3), sem_chao: semChao, limite_m: 0.05, ok: max <= 0.05 && semChao === 0 };
}
// 2) fundo sob toda água jogável (sem buraco para cair do mundo)
{
  let n = 0, furos = 0; const b = doc.ocean_bounds_costa;
  for (let x = b.minX + 5; x < b.maxX; x += 10) for (let z = b.minZ + 5; z < b.maxZ; z += 10) {
    if (!coast.isWater(x, z)) continue; n++;
    const y = coast.sample(x, z, doc.water_level_m); if (y === null || y > doc.water_level_m - 0.5) furos++;
  }
  g.fundo_sob_agua = { pontos_10m: n, furos, ok: furos === 0 };
}
// 3) terreno sobre o mar depois do recorte (planta)
{
  let a = 0; for (const s of config.surfaces.filter((s) => s.role === 'terrain')) { const P = s.positions, I = s.indices;
    for (let k = 0; k < I.length; k += 3) { const i = I[k] * 3, j = I[k + 1] * 3, l = I[k + 2] * 3; const cx = (P[i] + P[j] + P[l]) / 3, cz = (P[i + 2] + P[j + 2] + P[l + 2]) / 3;
      if (coast.isWater(cx, cz)) a += Math.abs((P[j] - P[i]) * (P[l + 2] - P[i + 2]) - (P[j + 2] - P[i + 2]) * (P[l] - P[i])) / 2; } }
  g.terreno_sobre_mar_depois_m2 = { valor: +a.toFixed(2), ok: a < 1 };
}
// 4) níveis empilhados: chão não-terreno sobre o mar sem decisão
g.niveis_empilhados = { itens: relatorio.empilhadoSobreMar, decididos: ['pier-decks', 'passarelas', 'saidas-da-agua'], ok: relatorio.empilhadoSobreMar.length === 0 };
// 5) cruzamento de costa: toda a borda de cais tem saída da água a <= 250 m
{
  const ex = doc.saidas.map((s) => s.inicio_xz); let max = 0;
  for (const [x, , z] of wallTops) { const d = Math.min(...ex.map((e) => Math.hypot(e[0] - x, e[1] - z))); max = Math.max(max, d); }
  g.saida_da_agua_mais_distante_m = { valor: +max.toFixed(1), limite_m: 250, saidas: ex.length, ok: max <= 250 };
}
// 6) saídas: inclinação <= walk_grade_max; base submersa; topo = cais
g.saidas = doc.saidas.map((s) => ({ inclinacao: s.inclinacao, base_y: s.y_base_m, topo_y: s.y_topo_m, ok: s.inclinacao <= 0.45 && s.y_base_m < doc.water_level_m - 1.0 }));
// 7) píeres: deck acessível? (passarela liga deck a terra)
g.pieres = doc.pieres.map((p) => ({ osm_id: p.osm_id, kind: p.kind, classificacao: p.classification ?? 'footprint' }));
// 8) barco: rota offline
g.barco_rota = { encontrada: doc.boat.rota_encontrada, spawn_livre: doc.boat.spawn_livre, rota_m: doc.boat.rota_m, folga_min_m: doc.boat.folga_min_rota_m, ok: doc.boat.rota_encontrada && doc.boat.spawn_livre };
// 9) oceano visual cobre a água jogável até a costa (fecha os ~80 m)
{
  const b = doc.ocean_bounds_costa; let n = 0, fora = 0;
  for (let x = -460; x < 640; x += 10) for (let z = -1500; z < 560; z += 10) { if (!coast.isWater(x, z)) continue; n++; if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) fora++; }
  g.oceano_visual_ate_costa = { pontos: n, fora_do_oceano: fora, ok: fora === 0 };
}
// 10) margem do shader: nenhuma borda no meio d'água (cada polilinha encosta em terra/estrutura)
{
  const e = lerJson(root + '/data/coast/shore-edge.json');
  let n = 0, soltos = 0;
  for (const pl of e.polylines) for (const [x, z] of pl) { n++; const near = [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].some(([dx, dz]) => !coast.isWater(x + dx, z + dz)); const struct = (coast.sample(x, z) ?? -99) > doc.water_level_m - 2.0; if (!near && !struct) soltos++; }
  g.margem_sem_listra = { pontos: n, pontos_soltos_no_mar: soltos, ok: soltos === 0 };
}
g.resumo = Object.fromEntries(Object.entries(g).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v) && 'ok' in v).map(([k, v]) => [k, v.ok]));
// As saídas são lista (gate 6): fora do resumo, saída íngreme/seca
// passava com resumo todo verde. Sem saída nenhuma também reprova.
g.resumo.saidas = g.saidas.length > 0 && g.saidas.every((s) => s.ok === true);
console.log(JSON.stringify(g, null, 1));
// Gate duro reprova no exit code: antes imprimia ok:false e saía
// rc 0, então qualquer chamador por exit code (CI/human gate)
// lia "gates verdes" com gate vermelho no relatório (sonda 18/12).
if (!Object.values(g.resumo).every((ok) => ok === true)) process.exitCode = 1;
