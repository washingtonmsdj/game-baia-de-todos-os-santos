// Teste real da costa (física de verdade): UrbanPlayer + createUrbanPhysics
// (Rapier) do jogo, com a colisão da costa aplicada por aplicarCostaColisao,
// e o passo de água espelhando agua-nado-barco-runtime.update (mesma ordem:
// player.update -> água -> world.step). Barco: stepBoat do núcleo + resolveBoat.
//
//   node scripts/live-coast.mjs public [--antes]
import fs from 'fs';
import { parseJsonEstrito } from '../src/runtime/jsonEstrito.mjs';
// Argumentos estritos: typo de --antes (ex.: --ante) rodava o nado
// atual em silêncio, fingindo a comparação com o comportamento antigo.
const args = process.argv.slice(2);
if (args.length < 1 || args.length > 2 || (args.length === 2 && args[1] !== '--antes')) {
  console.error('uso: node scripts/live-coast.mjs <raiz-com-data/> [--antes]');
  process.exit(2);
}
globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
globalThis.document = { addEventListener() {}, removeEventListener() {} };
const THREE = await import('three');
const { createUrbanPhysics } = await import('../src/physics/urbanWorld.js');
const { UrbanPlayer } = await import('../src/urbanPlayer.js');
const { classifyPlayer, swimTargetY, stepBoat } = await import('../src/agua-nado-barco-core.mjs');
const { sampleWaterHeight } = await import('../src/water.js');
const { createCoast, createMeshSampler } = await import('../src/coastCore.mjs');
const { aplicarCostaColisao } = await import('../src/coastRuntime.js');

const root = args[0];
const FIX = args[1] !== '--antes'; // --antes: nado como era (translation())
// Parser estrito SSOT: com JSON.parse cru, chave duplicada fazia a
// última vencer (ex.: "approved":true,"approved":false lavava a
// candidata) e overflow virava Infinity silencioso.
const lerJson = (caminho) => parseJsonEstrito(fs.readFileSync(caminho, 'utf8'));
const coast = createCoast((()=>{const d=root+'/data/coast/setores/';const g=lerJson(d+'global.json');const meshes=[];for(const e of g.setores){const s=lerJson(d+e.file);for(const m of s.meshes)meshes.push({...m,setor:s.id});}return {...g,meshes};})());
const surf = lerJson(root + '/data/official_surfaces.json');
const surfaces = surf.meshes.map((m) => { const p = Float32Array.from(m.positions); for (let i = 2; i < p.length; i += 3) p[i] = -p[i]; return { name: m.name, role: m.role, positions: Array.from(p), indices: m.indices }; });
const base = { spawn: [-234.9, 7.3, -274.7], crossing: { points: [[-230, 7.3, -270], [-232, 7.3, -272]] }, surfaces, obstacles: [], lateralCollision: [] };
const { config, relatorio } = aplicarCostaColisao(base, coast);
const groundLand = createMeshSampler(config.surfaces.filter((s) => s.role !== 'seabed'));
const groundAt = (x, z, c = Infinity) => (coast.isWater(x, z) ? coast.sample(x, z, c) : groundLand(x, z, c));

async function mundo(spawn) {
  const cfg = { ...config, spawn };
  const physics = await createUrbanPhysics(cfg, [1.9, 1.5, 4.5]);
  const camera = new THREE.PerspectiveCamera(); camera.rotation.order = 'YXZ';
  const player = new UrbanPlayer(camera, { lock() {}, unlock() {} }, physics, cfg);
  camera.rotation.set(0, 0, 0);
  return { physics, player, camera };
}

function passoAgua(st, t, keys) {
  const { player, physics } = st;
  const [x, feetY, z] = player.feet;
  const surfaceY = sampleWaterHeight(x, z, t, 0.35);
  const overWater = coast.isWater(x, z);
  const groundY = groundAt(x, z, feetY + 0.6);
  const mode = classifyPlayer({ feetY, groundY, surfaceY, overWater, diveKey: keys.has('KeyQ') });
  if (mode !== 'A PÉ') {
    const p = FIX && physics.body.nextTranslation ? physics.body.nextTranslation() : physics.body.translation();
    const target = swimTargetY(surfaceY, mode) + 0.82 + (keys.has('KeyQ') ? -1.2 : 0) + ((keys.has('KeyE') || keys.has('Space')) ? 0.8 : 0);
    physics.body.setNextKinematicTranslation({ x: p.x, y: p.y + (target - p.y) * Math.min(1, (1 / 60) * 4), z: p.z });
    player.velocityY = 0;
  }
  return { mode, overWater, groundY, surfaceY };
}

// percorre waypoints [x,z,{keys}] ; retorna métricas
async function percurso(nome, spawn, waypoints, { maxS = 240, raio = 1.2, extra = null } = {}) {
  const st = await mundo(spawn);
  const { player, physics, camera } = st;
  let t = 0, wi = 0, dist = 0, last = player.feet, preso = 0, maxPreso = 0, modos = {}, minY = Infinity, atravessou = 0, maxSaltoY = 0;
  const log = [];
  let lastProg = { t: 0, d: Infinity };
  while (t < maxS && wi < waypoints.length) {
    const [wx, wz, opt = {}] = waypoints[wi];
    const [x, y, z] = player.feet;
    const dx = wx - x, dz = wz - z, d = Math.hypot(dx, dz);
    if (d < (opt.raio ?? raio)) { log.push({ wp: wi, t: +t.toFixed(1), xyz: [x, y, z].map((v) => +v.toFixed(2)) }); wi++; lastProg = { t, d: Infinity }; continue; }
    camera.rotation.y = Math.atan2(-dx, -dz);
    player.keys.clear(); player.keys.add('KeyW'); for (const k of opt.keys || []) player.keys.add(k);
    player.update(1 / 60);
    const w = passoAgua(st, t, player.keys);
    physics.world.step();
    t += 1 / 60;
    const f = player.feet;
    const step = Math.hypot(f[0] - last[0], f[2] - last[2]);
    dist += step; maxSaltoY = Math.max(maxSaltoY, Math.abs(f[1] - last[1]) > 0.5 && w.mode === 'A PÉ' ? 0 : Math.abs(f[1] - last[1]));
    last = f; modos[w.mode] = (modos[w.mode] || 0) + 1; minY = Math.min(minY, f[1]);
    // atravessar parede/terra: pés abaixo do chão de terra (fora d'água) por mais de 0,5 m
    if (!w.overWater) { const gl = groundLand(f[0], f[2]); if (gl !== null && f[1] < gl - 0.5) atravessou++; }
    if (d < lastProg.d - 0.5) lastProg = { t, d }; else if (t - lastProg.t > 4) { preso++; maxPreso = Math.max(maxPreso, t - lastProg.t); lastProg = { t, d }; log.push({ preso_em: [f[0], f[1], f[2]].map((v) => +v.toFixed(2)), wp: wi, modo: w.mode }); if (preso > 3) break; }
    if (extra) extra(st, t, w);
  }
  const f = player.feet;
  return { nome, concluido: wi >= waypoints.length, waypoints: `${wi}/${waypoints.length}`, tempo_s: +t.toFixed(1), distancia_m: +dist.toFixed(1),
    quedas_fora_do_mundo: player.falls, preso, atravessou_terra_frames: atravessou, y_min: +minY.toFixed(2), modos, final: f.map((v) => +v.toFixed(2)), log };
}

const ex = coast.doc.saidas;
const out = { fix_nado: FIX, colisao: { terreno: relatorio.terrenoRecortado, chao: relatorio.chaoNovo, lateral: relatorio.lateralNova, empilhado_sobre_mar: relatorio.empilhadoSobreMar } };
out.limite_queda = new UrbanPlayer(new THREE.PerspectiveCamera(), {}, (await createUrbanPhysics({ ...config }, [1.9, 1.5, 4.5])), config).fallLimit;

// A) calçada/cais -> água -> nadar -> saída -> cais, para cada saída
out.caminhadas = [];
for (const [i, s] of ex.entries()) {
  const n = s.direcao_mar, tg = s.tangente;
  const top = s.fim_xz, bot = s.inicio_xz;
  const land = [top[0] - n[0] * 10, top[1] - n[1] * 10];
  const mid = [(top[0] + bot[0]) / 2, (top[1] + bot[1]) / 2];
  const wps = [
    [mid[0] - n[0] * 3, mid[1] - n[1] * 3],                                  // calçada junto ao cais
    [mid[0] + n[0] * 22, mid[1] + n[1] * 22, { raio: 2 }],                  // pula/cai na água e nada pra fora
    [bot[0] + n[0] * 1.2 - tg[0] * 4, bot[1] + n[1] * 1.2 - tg[1] * 4, { raio: 1.5 }], // volta à base da saída
    [bot[0] + n[0] * 1.2 + tg[0] * 6, bot[1] + n[1] * 1.2 + tg[1] * 6, { raio: 1.5 }], // sobe a rampa
    [top[0] + n[0] * 1.2 - tg[0] * 1.0, top[1] + n[1] * 1.2 - tg[1] * 1.0, { raio: 1.2 }], // patamar
    [top[0] - n[0] * 4, top[1] - n[1] * 4],                                  // volta à calçada
  ];
  const y0 = groundLand(land[0], land[1]) ?? 7.3;
  const r = await percurso(`saida-${i}`, [land[0], y0, land[1]], wps);
  const f = r.final; r.terminou_em_terra = !coast.isWater(f[0], f[2]) && f[1] > 6;
  out.caminhadas.push(r);
}
// B) mergulhar e emergir em mar aberto
{
  const sx = coast.doc.boat.mar_aberto.x, sz = coast.doc.boat.mar_aberto.z;
  const st = await mundo([sx, 0.35, sz]);
  const { player, physics } = st; let t = 0, minY = Infinity, maxY = -Infinity; const modos = {}; const bed = coast.sample(sx, sz);
  const fases = [['nadar', 3, []], ['mergulhar', 5, ['KeyQ']], ['emergir', 6, []]];
  const fasesOut = [];
  for (const [nome, dur, keys] of fases) {
    const t0 = t;
    while (t - t0 < dur) { player.keys.clear(); for (const k of keys) player.keys.add(k); player.update(1 / 60); const w = passoAgua(st, t, player.keys); physics.world.step(); t += 1 / 60;
      const y = player.feet[1]; minY = Math.min(minY, y); maxY = Math.max(maxY, y); modos[w.mode] = (modos[w.mode] || 0) + 1; }
    fasesOut.push({ fase: nome, modo: classifyPlayer({ feetY: player.feet[1], groundY: coast.sample(player.feet[0], player.feet[2], 0.35 + 0.75), surfaceY: 0.35, overWater: true }), y: +player.feet[1].toFixed(2) });
  }
  out.mergulho = { ponto: [sx, sz], fundo_y: +bed.toFixed(2), y_min_pes: +minY.toFixed(2), y_max_pes: +maxY.toFixed(2), acima_do_fundo: minY > bed, fases: fasesOut, modos, quedas: player.falls };
}
// D) passarela do Cairu (eixo 1426173327): terra -> píer -> terra
{
  const wps = [[-266.67, -303.2], [-276.21, -310.71], [-290.0, -326.0], [-276.21, -310.71], [-266.67, -303.2], [-262.26, -299.42]];
  out.passarela = await percurso('passarela-cairu', [-258.0, 7.3, -296.0], wps, { raio: 0.9 });
}
// C) barco: spawn no píer -> mar aberto -> spawn
{
  const path = coast.doc.boat.path;
  const rota = [...path, ...path.slice(0, -1).reverse()];
  let s = { x: coast.doc.boat.spawn.x, z: coast.doc.boat.spawn.z, heading: coast.doc.boat.spawn.heading, speed: 0, y: 0.53 };
  const presoLog=[]; let anchor=null; let t = 0, wi = 1, colis = 0, preso = 0, dist = 0, minFolga = Infinity, lastT = 0, best = Infinity;
  const sampleH = (x, z, tt) => sampleWaterHeight(x, z, tt, 0.35);
  while (t < 600 && wi < rota.length) {
    const [wx, wz] = rota[wi];
    const dx = wx - s.x, dz = wz - s.z, d = Math.hypot(dx, dz);
    if (d < 4) { wi++; best = Infinity; lastT = t; continue; }
    const want = Math.atan2(dx, dz);
    let err = want - s.heading; while (err > Math.PI) err -= 2 * Math.PI; while (err < -Math.PI) err += 2 * Math.PI;
    const rudder = Math.max(-1, Math.min(1, err * 2));
    const throttle = Math.abs(err) > 1.0 ? (s.speed > 1.2 ? 0 : 0.35) : (s.speed > 4.5 ? 0 : 1);
    const prev = s;
    const next = stepBoat(s, { throttle, rudder }, 1 / 60, sampleH, t);
    const r = coast.boat.resolveBoat(prev, next);
    if (r.collided) colis++;
    s = r.state; dist += Math.hypot(s.x - prev.x, s.z - prev.z); t += 1 / 60;
    if (!anchor || Math.hypot(s.x - anchor.x, s.z - anchor.z) > 2) { anchor = { x: s.x, z: s.z }; lastT = t; } else if (t - lastT > 6) { preso++; presoLog.push({x:+s.x.toFixed(1),z:+s.z.toFixed(1),wi,speed:+s.speed.toFixed(2),d:+d.toFixed(1)}); lastT = t; anchor = null; if (preso > 3) break; }
  }
  out.barco = { rota_pontos: rota.length, concluido: wi >= rota.length, tempo_s: +t.toFixed(1), distancia_m: +dist.toFixed(1), colisoes: colis, encalhes: preso, encalhe_log: presoLog,
    final: [+s.x.toFixed(2), +s.z.toFixed(2)], volta_ao_spawn_m: +Math.hypot(s.x - coast.doc.boat.spawn.x, s.z - coast.doc.boat.spawn.z).toFixed(2) };
}
console.log(JSON.stringify(out, null, 1));
