// C4/C5 (criticos-onda6): fetch da água declarado + guarda/dispose.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { carregarJsonDeclarado, createWaterRuntime } from '../src/agua-nado-barco-runtime.js';
import { configureGroundSurface, configureWaterQuery } from '../src/terrain.js';
import { estadoCeu } from '../src/ceu-core.mjs';
import {
  createWaterMesh, computeShoreDistances, SHORE_DIST_CAP_M,
  DEFAULT_OCEAN_BOUNDS, WATER_LEVEL,
  setWake, setHaloFoamYield, setCoastField,
  setCorrentesVisuais, setWaterPalette, sampleWaterNormal,
} from '../src/water.js';

let n = 0;
const ok = (nome, fn) => fn().then(() => { n++; console.log('ok', nome); });

await ok('C4 ok carrega e declara', async () => {
  const r = await carregarJsonDeclarado(async () => ({ ok: true, status: 200, json: async () => ({ a: 1 }) }), '/x');
  assert.deepEqual(r, { doc: { a: 1 }, loaded: true, erro: null });
});
await ok('C4 404 declarado, sem doc', async () => {
  const r = await carregarJsonDeclarado(async () => ({ ok: false, status: 404, json: async () => ({}) }), '/x');
  assert.deepEqual(r, { doc: null, loaded: false, erro: 'http-404' });
  // ok coagido truthy não carrega corpo de erro como dado válido
  for (const okCoagido of ['false', 1, []]) {
    const rc = await carregarJsonDeclarado(
      async () => ({ ok: okCoagido, status: 404, json: async () => ({ a: 1 }) }), '/x');
    assert.deepEqual(rc, { doc: null, loaded: false, erro: 'http-404' });
  }
});
await ok('C4 abort/timeout nomeado', async () => {
  const e = new Error('aborted'); e.name = 'AbortError';
  const r = await carregarJsonDeclarado(async () => { throw e; }, '/x');
  assert.deepEqual(r, { doc: null, loaded: false, erro: 'abortado' });
});
await ok('C4 JSON inválido declarado', async () => {
  const r = await carregarJsonDeclarado(async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } }), '/x');
  assert.equal(r.loaded, false); assert.equal(r.erro, 'bad json');
  // Valor lançado ilegível não rejeita o loader: String(e?.message)
  // lançava dentro do catch e a criação do runtime caía sem o
  // fallback declarado de margem. Motivo genérico, loaded:false.
  const getterMessage = Object.defineProperty({}, 'message',
    { get() { throw new Error('boom getter'); } });
  const getterName = Object.defineProperty(new Error('x'), 'name',
    { get() { throw new Error('boom name'); } });
  for (const [fetchFn, erro] of [
    [async () => { throw Object.create(null); }, /^erro sem mensagem/],
    [async () => ({ ok: true, status: 200, json: async () => { throw getterMessage; } }),
      /^erro sem mensagem/],
    // Getter de name que lança: não rejeita e a mensagem legível fica.
    [async () => { throw getterName; }, /^x$/],
  ]) {
    const ri = await carregarJsonDeclarado(fetchFn, '/x');
    assert.equal(ri.doc, null);
    assert.equal(ri.loaded, false);
    assert.match(ri.erro, erro);
  }
});

const fonte = readFileSync(new URL('../src/agua-nado-barco-runtime.js', import.meta.url), 'utf8');
await ok('C4 sem fetch cru/catch mudo, snapshot dados', async () => {
  assert.ok(!fonte.includes("fetch('/data/foundation_runtime.json')"), 'foundation via buscar');
  assert.ok(!/catch \{\}/.test(fonte), 'sem catch mudo');
  assert.ok(fonte.includes('fetchSinal') && fonte.includes('dadosSnapshot'), 'signal + snapshot');
  assert.ok(fonte.includes('foundation:{loaded') && fonte.includes('shoreEdge:{loaded'), 'loaded/erro');
});
await ok('C5 guarda fail-closed + blur + dispose remove listeners', async () => {
  assert.ok(fonte.includes('podeInteragirFn?podeInteragirFn()===true:false'), 'fail-closed sem injeção');
  assert.ok(fonte.includes("addEventListener('blur',aoBlur)"), 'blur limpa keys');
  for (const ev of ['keydown', 'keyup', 'blur'])
    assert.ok(fonte.includes(`removeEventListener('${ev}'`), `dispose remove ${ev}`);
  assert.ok(fonte.includes('cancelAnimationFrame(adaptiveRafId)'), 'dispose cancela rAF');
  assert.ok(fonte.includes('definirPodeInteragir,dispose'), 'expostos no retorno');
});
await ok('bounds/nível absurdos do dado caem no padrão declarado', async () => {
  // Invertido/NaN/1e308 gerava geometria invertida ou 100% não-finita;
  // nível NaN/1e308 ia cru p/ uniforme+userData (spawn/nado leem).
  for (const world of [
    { oceanBounds: { minX: 100, maxX: -100, minZ: 100, maxZ: -100 } },
    { oceanBounds: { minX: NaN, maxX: 0, minZ: 0, maxZ: 10 } },
    { oceanBounds: { minX: -1e308, maxX: 1e308, minZ: -1e308, maxZ: 1e308 } },
    { oceanBounds: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 } },
    { waterLevel: NaN }, { waterLevel: 1e308 }, { waterLevel: '0.35' },
  ]) {
    const m = createWaterMesh(world);
    assert.equal(m.userData.waterLevel, WATER_LEVEL, JSON.stringify(world));
    assert.equal(m.material.uniforms.uWaterLevel.value, WATER_LEVEL);
    assert.deepEqual(m.userData.oceanBounds, { ...DEFAULT_OCEAN_BOUNDS });
    assert.equal(m.userData.boundsDoDado, false);
    const p = m.geometry.attributes.position;
    assert.ok(p.count > 0);
    for (let i = 0; i < p.count; i++)
      assert.ok([p.getX(i), p.getY(i), p.getZ(i)].every(Number.isFinite));
    assert.ok(m.userData.spacingM.x > 0 && m.userData.spacingM.z > 0);
  }
  // Dado válido segue intacto (oceano da costa ~1×2,5 km, nível 0,35).
  const bounds = { minX: -1450, maxX: -365, minZ: -1620, maxZ: 940 };
  const m = createWaterMesh({ oceanBounds: bounds, waterLevel: 0.35 });
  assert.deepEqual(m.userData.oceanBounds, bounds);
  assert.equal(m.userData.boundsDoDado, true);
  assert.equal(m.userData.waterLevel, 0.35);
});
await ok('segmento de margem absurdo/não-lista cai no fallback declarado', async () => {
  // Sonda: shoreSegments não-lista lançava TypeError no boot;
  // segmento finito absurdo cruzando a malha (1e20/1e308) dava
  // distância errada/cap em todo vértice mas declarava
  // shoreSource='segmentos-do-dado' (uShoreFromData=1), apagando
  // o fallback reto sem margem medida nenhuma.
  const pos = new Float32Array([0, 0, 0, 10, 0, 0]);
  const bounds = { minX: 0, maxX: 10, minZ: 0, maxZ: 0 };
  for (const segs of [{}, 'abc', 42, true, null, undefined,
    [{ ax: -1e20, az: 0, bx: 1e20, bz: 0 }],
    [{ ax: -1e308, az: 0, bx: 1e308, bz: 0 }],
    [{ ax: 0, az: 0, bx: 50000.1, bz: 0 }]]) {
    assert.equal(computeShoreDistances(pos, segs, SHORE_DIST_CAP_M, bounds), null,
      JSON.stringify(segs));
  }
  for (const shoreSegments of [{}, [{ ax: -1e308, az: 0, bx: 1e308, bz: 0 }]]) {
    const m = createWaterMesh({ shoreSegments });
    assert.equal(m.userData.shoreSource, 'reta-fallback');
    assert.equal(m.userData.shoreSegments, 0);
    assert.equal(m.material.uniforms.uShoreFromData.value, 0);
  }
  // Válido segue medindo (inclusive teto exato de 50 km) e absurdo
  // ao lado não contamina nem entra na contagem declarada.
  const valido = computeShoreDistances(pos,
    [{ ax: -50000, az: 0, bx: 50000, bz: 0 },
     { ax: -1e308, az: 0, bx: 1e308, bz: 0 }],
    SHORE_DIST_CAP_M, bounds);
  assert.equal(valido.segmentCount, 1);
  assert.ok(valido.distances[0] < 1e-6 && valido.distances[1] < 1e-6);
  const m = createWaterMesh({ shoreSegments: [{ ax: -400, az: -400, bx: -400, bz: 400 }] });
  assert.equal(m.userData.shoreSource, 'segmentos-do-dado');
  assert.equal(m.material.uniforms.uShoreFromData.value, 1);
});
await ok('update após dispose é terminal e dt inválido não envenena o tempo', async () => {
  // Sonda: dispose + update tardio avançava time/uTime e transladava
  // o corpo do nadador; dt NaN tornava time NaN p/ sempre.
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  configureGroundSurface({ sample: () => -5, source: 'teste' });
  configureWaterQuery(() => true);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x88aacc, 10, 500);
  scene.background = new THREE.Color(0x88aacc);
  let translations = 0;
  const player = { feet: [0, -1, 0], velocityY: 0, mode: 'A PÉ', supported: () => true,
    physics: { body: {
      setTranslation: () => translations++,
      setNextKinematicTranslation: () => translations++,
      nextTranslation: () => ({ x: 0, y: -1, z: 0 }),
      translation: () => ({ x: 0, y: -1, z: 0 }),
    } } };
  const rt = await createWaterRuntime(scene, { player, world: {},
    camera: new THREE.PerspectiveCamera(),
    boatSpawn: { x: 0, z: 0, heading: 0 },
    boatCollision: { hullClear: () => ({ ok: true }), pointBlocked: () => false,
      resolveBoat: (prev, next) => ({ state: next }) },
    fetchSinal: async () => ({ ok: false, status: 404, json: async () => ({}) }) });
  const vivo = rt.update(1 / 60);
  assert.equal(vivo.mode, 'NADANDO');
  assert.ok(translations > 0, 'nado vivo translada');
  // dt inválido: no-op, tempo/uTime preservados e passo seguinte anda.
  for (const dt of [NaN, Infinity, 0, -1, '0.016']) {
    assert.equal(rt.update(dt).time, vivo.time, `dt ${dt}`);
  }
  assert.equal(rt.mesh.material.uniforms.uTime.value, vivo.time);
  const depois = rt.update(1 / 60);
  assert.ok(depois.time > vivo.time, 'tempo recupera após dt inválido');
  // dt finito gigante: teto de passo 0,25 s (stepBoat/main) — sem ele
  // time/uTime iam a 1e308 (Infinity no float32) e congelavam p/ sempre.
  const gigante = rt.update(1e308);
  assert.ok(gigante.time > depois.time && gigante.time <= depois.time + 0.25,
    `dt gigante capado: ${gigante.time}`);
  assert.equal(rt.mesh.material.uniforms.uTime.value, gigante.time);
  const seguinte = rt.update(1 / 60);
  assert.ok(seguinte.time > gigante.time, 'tempo segue andando após dt gigante');
  // Congelar em instante absurdo não envenena: fica no tempo vigente;
  // instante são (A/B em 42) segue valendo e descongelar retoma.
  assert.equal(rt.setTimeFrozen(true, 1e308).time, seguinte.time);
  assert.equal(rt.setTimeFrozen(true, -1e308).time, seguinte.time);
  assert.equal(rt.setTimeFrozen(true, 42).time, 42);
  assert.equal(rt.update(1 / 60).time, 42, 'congelado não avança');
  rt.setTimeFrozen(false);
  const ultimo = rt.update(1 / 60);
  assert.ok(ultimo.time > 42, 'descongelar retoma do instante são');
  // Booleano coagido não congela nem religa adaptativo: 'false'
  // é truthy e congelava a água / ligava o adaptativo declarado
  // desligado (true de verdade já provado acima).
  assert.equal(rt.setTimeFrozen('false', 99).frozen, false);
  assert.notEqual(rt.timeFrozen.time, 99);
  assert.equal(rt.setReflectionAdaptive('false').enabled, false);
  // Céu injetado fora do contrato SSOT não envenena o sol: direção
  // esparsa/curta gravava NaN no uSunDirection, absurda/zero zerava
  // o uniforme, elevação 1e308 ia p/ caústicas/espuma e fonte viva
  // que lança derrubava o update. Tudo cai no padrão declarado.
  const padrao = estadoCeu();
  for (const fonte of [
    { clima: 'dia', elevacaoDeg: 45, direcaoSol: [0, , 1] },
    { clima: 'dia', elevacaoDeg: 45, direcaoSol: [1] },
    { clima: 'dia', elevacaoDeg: 1e308, direcaoSol: [1e308, 1e308, 0] },
    { clima: 'dia', elevacaoDeg: 45, direcaoSol: [0, 0, 0] },
    () => { throw new Error('ceu quebrou'); },
  ]) {
    const r = rt.definirCeu(fonte);
    assert.equal(r.elevacaoDeg, padrao.elevacaoDeg);
    assert.deepEqual(r.direcaoSol, padrao.direcaoSol);
    const u = rt.mesh.material.uniforms.uSunDirection.value;
    assert.ok([u.x, u.y, u.z].every(Number.isFinite), 'uniforme finito');
    assert.ok(Math.abs(u.length() - 1) < 1e-6, 'sol unitário');
  }
  // Estado válido do ceu-core segue entrando (chuva, outra hora).
  const chuva = estadoCeu({ clima: 'chuva', hora: 9 });
  assert.equal(rt.definirCeu(() => chuva).clima, 'chuva');
  assert.deepEqual(rt.ceu.direcaoSol, chuva.direcaoSol);
  rt.dispose();
  const antes = translations;
  const tardio = rt.update(1 / 60);
  assert.equal(tardio.time, ultimo.time, 'dispose não avança tempo');
  assert.equal(translations, antes, 'dispose não translada o nadador');
  assert.equal(rt.mesh.material.uniforms.uTime.value, ultimo.time);
  // Dispose terminal nos demais mutadores: restore tardio
  // teleportava o jogador, registerSector ressuscitava setor e
  // setTimeFrozen/definirCeu escreviam em malha descartada.
  const restore = rt.restaurarContexto({ contexto: 'agua', posicao: [10, -1, 10] });
  assert.equal(restore.ok, false);
  assert.equal(restore.motivo, 'runtime-descartado');
  assert.equal(translations, antes, 'restore após dispose não translada');
  assert.equal(rt.registerSector({ id: 'tardio' }, new THREE.Scene()), null);
  assert.equal(rt.caustics.bottomSectors, 0);
  assert.equal(rt.setTimeFrozen(true, 42).time, ultimo.time);
  assert.equal(rt.definirCeu(estadoCeu({ clima: 'chuva', hora: 9 })).clima, 'chuva',
    'céu vigente preservado, sem reaplicar');
  assert.equal(rt.setReflectionAdaptive(true).enabled, false);
  assert.equal(rt.setReflectionResolution(256), false);
  assert.equal(rt.setWaterPalette({ fresnelCap: 0.5 }), false);
  assert.equal(rt.definirPodeInteragir(() => true), false);
});
await ok('setters da água: snapshot/bounds/largura absurdos não envenenam uniforme', async () => {
  const vec = () => ({ value: { v: null, set(...a) { this.v = a; } } });
  const mesh = { userData: {}, material: { uniforms: {
    uWakeBarco: vec(), uWakeParams: vec(), uWakeCentro: vec(),
    uWakeHistorico: { value: Array.from({ length: 16 },
      () => ({ v: [9, 9, 9, 9], set(...a) { this.v = a; } })) },
    uWakeSplash: vec(), uHaloFoam: { value: 0 }, uHaloWidthM: { value: 2.4 },
    uCampoCosta: { value: null }, uCampoAtivo: { value: 0 },
    uCampoProfundidade: { value: 0 }, uCorrenteAtiva: { value: 0 },
    uCampoBounds: vec(), uCampoCaps: vec(),
  } } };
  const u = mesh.material.uniforms;
  // Wake absurdo: recusado sem tocar uniforme nem userData.
  assert.equal(setWake(mesh, { ativo: true,
    barco: { x: 1e308, z: NaN, heading: NaN, velocidade: 1e308,
      intensidade: 1e308, alcanceM: -5 },
    centro: { x: 0, z: 0, raioM: 1e308 },
    historico: [[NaN, 0, 0, 99]], splash: [0, 0, NaN, 5],
    carimbosVivos: 99, splashVivo: true }), false);
  assert.equal(u.uWakeBarco.value.v, null);
  assert.equal(mesh.userData.wake, undefined);
  // Wake válido com escalares fora do domínio: clamp do núcleo,
  // carimbo ausente/inválido vira morto (sem slot velho), splash idem.
  assert.equal(setWake(mesh, { ativo: true,
    barco: { x: 10, z: -20, heading: 0, velocidade: 99,
      intensidade: 5, alcanceM: 999 },
    centro: { x: 10, z: -20, raioM: 1e308 },
    historico: [[1, 2, 3, 7], [NaN, 0, 0, 1]],
    splash: null, carimbosVivos: 99, splashVivo: true }), true);
  assert.deepEqual(u.uWakeParams.value.v, [9, 1, 64, 1]);
  assert.deepEqual(u.uWakeHistorico.value[0].v, [1, 2, 3, 1]);
  assert.deepEqual(u.uWakeHistorico.value[1].v, [0, 0, -1e9, 0]);
  assert.deepEqual(u.uWakeHistorico.value[15].v, [0, 0, -1e9, 0]);
  assert.deepEqual(u.uWakeSplash.value.v, [0, 0, -1e9, 0]);
  assert.equal(mesh.userData.wake.carimbosVivos, 16);
  assert.equal(mesh.userData.wake.splashVivo, false);
  assert.equal(mesh.userData.wake.raioM, 50000);
  // Halo: largura absurda mantém a anterior; válida entra.
  setHaloFoamYield(mesh, true, 1e308);
  assert.equal(u.uHaloWidthM.value, 2.4);
  setHaloFoamYield(mesh, true, 3);
  assert.equal(u.uHaloWidthM.value, 3);
  assert.equal(u.uHaloFoam.value, 1);
  // 'false' coagido não cede a faixa ao halo desligado.
  setHaloFoamYield(mesh, 'false', 3);
  assert.equal(u.uHaloFoam.value, 0);
  assert.equal(mesh.userData.haloFoam, false);
  setHaloFoamYield(mesh, true, 3);
  assert.equal(mesh.userData.haloFoam, true);
  // Campo-costa invertido/NaN/caps fora do domínio: não ativa.
  // Idem a régua única da amostra/textura: dado fora de RGBA8,
  // resolução/capCorrente absurdos e span com inverso Infinity no
  // float32 não ativam profundidade/corrente nem com textura
  // explícita (antes ativavam e o snapshot declarava o absurdo).
  for (const field of [
    { bounds: { minX: 10, maxX: 0, minZ: 0, maxZ: 10 }, data: [1], capDistM: 60, capDepthM: 20 },
    { bounds: { minX: 0, maxX: 10, minZ: 0, maxZ: NaN }, data: [1], capDistM: 60, capDepthM: 20 },
    { bounds: { minX: 0, maxX: 10, minZ: 0, maxZ: 10 }, data: [1], capDistM: NaN, capDepthM: -1 },
    { bounds: { minX: -1e308, maxX: 1e308, minZ: 0, maxZ: 10 }, data: [1], capDistM: 60, capDepthM: 20 },
    { bounds: { minX: 0, maxX: Number.MIN_VALUE, minZ: 0, maxZ: 10 },
      data: [9999], width: 1e308, height: -2, capDistM: 60, capDepthM: 20,
      capCorrenteMS: NaN, hasDepth: true, hasCurrent: true,
      texelM: NaN, depthCoverage: 99, segmentCount: -1 },
  ]) {
    assert.equal(setCoastField(mesh, field, { tex: 1 }), false);
  }
  assert.equal(u.uCampoAtivo.value, 0);
  assert.equal(u.uCampoProfundidade.value, 0);
  assert.equal(u.uCorrenteAtiva.value, 0);
  // Campo válido segue ativando com bounds/caps fiéis.
  assert.equal(setCoastField(mesh,
    { bounds: { minX: -100, maxX: 100, minZ: -50, maxZ: 50 },
      data: new Uint8Array(16), capDistM: 60, capDepthM: 20, hasDepth: true,
      width: 2, height: 2, depthCoverage: 1, segmentCount: 1 },
    { tex: 1 }), true);
  assert.deepEqual(u.uCampoBounds.value.v, [-100, -50, 1 / 200, 1 / 100]);
  assert.deepEqual(u.uCampoCaps.value.v, [60, 20]);
  assert.equal(u.uCampoAtivo.value, 1);
  // 'false' coagido não liga profundidade/corrente nem declara:
  // sem fundo medido, nada de raso inventado (mesma régua do halo).
  assert.equal(setCoastField(mesh,
    { bounds: { minX: -100, maxX: 100, minZ: -50, maxZ: 50 },
      data: new Uint8Array(16), width: 2, height: 2,
      capDistM: 60, capDepthM: 20,
      hasDepth: 'false', hasCurrent: 'false' },
    { tex: 1 }), true);
  assert.equal(u.uCampoProfundidade.value, 0);
  assert.equal(u.uCorrenteAtiva.value, 0);
  assert.equal(mesh.userData.campoCosta.profundidade, false);
  assert.equal(mesh.userData.campoCosta.corrente, false);
  // Wake idem: ativo/splashVivo 'false' não abrem o gate do shader.
  assert.equal(setWake(mesh, { ativo: 'false',
    barco: { x: 10, z: -20, heading: 0, velocidade: 1,
      intensidade: 1, alcanceM: 10 },
    centro: { x: 10, z: -20, raioM: 1 },
    historico: [], splash: [10, -20, 0, 1], splashVivo: 'false' }), true);
  assert.equal(u.uWakeParams.value.v[3], 0);
  assert.equal(mesh.userData.wake.ativo, false);
  assert.equal(mesh.userData.wake.splashVivo, false);
});
await ok('fiacao agua x costa: main passa boatSpawn/boatCollision da costa', async () => {
  // Erro real no PC (23:54): main passava boatResolve (prop que o
  // runtime nao le) e nunca boatSpawn/boatCollision -> spawn
  // invalido derrubava o boot canonico costa=1+water=1.
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /boatSpawn:costa\.doc\?\.boat\?\.spawn\?\?null,boatCollision:costa\.boat/);
  assert.doesNotMatch(main, /boatResolve/);
  // Sem costa: degradacao declarada (motivo no snapshot), sem boot morto.
  assert.match(main, /if\(waterEnabled&&!costa\)aguaMotivo=/);
  assert.match(main, /water:\{optIn:waterEnabled,enabled:Boolean\(water\),motivo:aguaMotivo/);
});
await ok('spawn real da costa aceito pelo runtime da agua', async () => {
  const { createCoast } = await import('../src/coastCore.mjs');
  const base = new URL('../public/data/coast/setores/', import.meta.url);
  const glob = JSON.parse(readFileSync(new URL('global.json', base), 'utf8'));
  const meshes = [];
  for (const e of glob.setores) {
    const s = JSON.parse(readFileSync(new URL(e.file, base), 'utf8'));
    for (const m of s.meshes) meshes.push({ ...m, setor: s.id });
  }
  const costa = createCoast({ ...glob, meshes });
  assert.equal(costa.ok, true, JSON.stringify(costa.problems));
  const spawn = costa.doc.boat.spawn;
  assert.ok([spawn.x, spawn.z, spawn.heading].every(Number.isFinite), JSON.stringify(spawn));
  assert.equal(costa.boat.hullClear(spawn.x, spawn.z, spawn.heading).ok, true,
    'casco livre no spawn da costa');
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  configureGroundSurface({ sample: () => -5, source: 'teste' });
  configureWaterQuery(costa.isWater);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x88aacc, 10, 500);
  scene.background = new THREE.Color(0x88aacc);
  const player = { feet: [spawn.x, 8, spawn.z], velocityY: 0, mode: 'A PÉ',
    supported: () => true,
    physics: { body: { setTranslation: () => {},
      setNextKinematicTranslation: () => {},
      nextTranslation: () => ({ x: spawn.x, y: 8, z: spawn.z }),
      translation: () => ({ x: spawn.x, y: 8, z: spawn.z }) } } };
  const rt = await createWaterRuntime(scene, { player, world: {},
    camera: new THREE.PerspectiveCamera(),
    boatSpawn: spawn, boatCollision: costa.boat,
    fetchSinal: async () => ({ ok: false, status: 404, json: async () => ({}) }) });
  assert.equal(rt.boatSpawn.x, spawn.x);
  assert.equal(rt.boatSpawn.z, spawn.z);
  assert.equal(rt.boatSpawn.source, 'coast.boat.spawn');
  assert.equal(rt.boatSpawn.approved, false);
  const vivo = rt.update(1 / 60);
  assert.ok(Number.isFinite(vivo.time));
  rt.dispose();
});
await ok('setters multi-campo da água: inválido não mexe em nada', async () => {
  // Campo válido + campo inválido retornava false com o uniforme do
  // válido já trocado e o userData velho: shader e snapshot
  // divergiam, contra o "inválido não mexe" dos setters.
  const mesh = { material: { uniforms: {
    uMareFator: { value: 0 }, uNivelMareM: { value: 0 }, uChuva: { value: 0 },
    uFresnelCap: { value: 0.8 },
    uReflectTint: { value: new THREE.Vector3(1, 1, 1) },
  } }, userData: { correntesVisuais: { mareFator: 0, nivelMareM: 0, chuva: 0 },
    fresnelCap: 0.8, reflectTint: [1, 1, 1] } };
  const u = mesh.material.uniforms;
  assert.equal(setCorrentesVisuais(mesh,
    { mareFator: 0.9, nivelMareM: NaN, chuva: 0.5 }), false);
  assert.deepEqual([u.uMareFator.value, u.uNivelMareM.value, u.uChuva.value],
    [0, 0, 0]);
  assert.deepEqual(mesh.userData.correntesVisuais,
    { mareFator: 0, nivelMareM: 0, chuva: 0 });
  assert.equal(setCorrentesVisuais(mesh,
    { mareFator: 0.9, nivelMareM: 0.1, chuva: 'x' }), false);
  assert.equal(u.uMareFator.value, 0);
  assert.equal(setWaterPalette(mesh,
    { fresnelCap: 0.2, reflectTint: [9, 0, 0] }), false);
  assert.equal(u.uFresnelCap.value, 0.8);
  assert.equal(mesh.userData.fresnelCap, 0.8);
  // Tint esparso: some() pulava o buraco e gravava undefined no vec3.
  const esparso = [0.5, , 0.5]; // eslint-disable-line no-sparse-arrays
  assert.equal(setWaterPalette(mesh, { reflectTint: esparso }), false);
  assert.deepEqual(u.uReflectTint.value.toArray(), [1, 1, 1]);
  // Caminho válido segue aplicando tudo e sincronizando o userData.
  assert.equal(setCorrentesVisuais(mesh,
    { mareFator: 0.9, nivelMareM: 0.1, chuva: 0.5 }), true);
  assert.deepEqual([u.uMareFator.value, u.uNivelMareM.value, u.uChuva.value],
    [0.9, 0.1, 0.5]);
  assert.equal(setWaterPalette(mesh,
    { fresnelCap: 0.2, reflectTint: [0.5, 0.6, 0.7] }), true);
  assert.equal(u.uFresnelCap.value, 0.2);
  assert.deepEqual(mesh.userData.reflectTint, [0.5, 0.6, 0.7]);
});

await ok('opcoes null da agua caem no padrao declarado, sem lancar', async () => {
  const mesh = createWaterMesh(null);
  assert.equal(mesh.userData.waterLevel, WATER_LEVEL);
  assert.equal(setWaterPalette(mesh, null), true);
  assert.equal(setCorrentesVisuais(mesh, null), true);
  const seg = [{ ax: 0, az: 0, bx: 10, bz: 0 }];
  assert.equal(computeShoreDistances(null, seg), null);
  assert.equal(computeShoreDistances('abcdef', seg), null);
  assert.equal(computeShoreDistances(new Float32Array([0, 0, 5]), seg, 1e308).capM,
    SHORE_DIST_CAP_M);
  assert.ok(sampleWaterNormal(0, 0, 0, null).y > 0);
  assert.equal(createWaterMesh({}).userData.waterLevel, WATER_LEVEL);
});

await ok('spawn do barco: fronteira fail-closed sem validar rumo trocado', async () => {
  // Sonda: ok:'false' do hullClear subia com casco colidindo,
  // heading '1.5' validava o casco como string e o passo usava 0,
  // heading 1e308 validava num rumo e usava o normalizado, e
  // hullClear/getter que lançam vazavam crus no boot.
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  configureGroundSurface({ sample: () => -5, source: 'teste' });
  configureWaterQuery(() => true);
  const tentar = (boatSpawn, hullClear) => {
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x88aacc, 10, 500);
    scene.background = new THREE.Color(0x88aacc);
    return createWaterRuntime(scene, { player: null, world: {},
      camera: new THREE.PerspectiveCamera(), boatSpawn,
      boatCollision: { hullClear, pointBlocked: () => false,
        resolveBoat: (prev, next) => ({ state: next }) },
      fetchSinal: async () => ({ ok: false, status: 404, json: async () => ({}) }) });
  };
  for (const okCoagido of ['false', 1, []]) {
    await assert.rejects(
      tentar({ x: 0, z: 0, heading: 0 }, () => ({ ok: okCoagido, hit: 'terra' })),
      /spawn do barco invalido: spawn colide \(terra\)/);
  }
  await assert.rejects(
    tentar({ x: 0, z: 0, heading: 0 }, () => { throw new Error('boom-costa'); }),
    /spawn do barco invalido: spawn colide \(sem colisao da costa\)/);
  let chamadas = 0;
  for (const heading of ['1.5', NaN, Infinity]) {
    await assert.rejects(
      tentar({ x: 0, z: 0, heading }, () => { chamadas++; return { ok: true }; }),
      /heading do boat\.spawn invalido/);
  }
  assert.equal(chamadas, 0, 'heading inválido nem consulta o casco');
  await assert.rejects(
    tentar({ get x() { throw new Error('boom-x'); }, z: 0, heading: 0 },
      () => ({ ok: true })),
    /sem boat\.spawn da costa/);
  await assert.rejects(
    tentar({ x: 50000.1, z: 0, heading: 0 }, () => { chamadas++; return { ok: true }; }),
    /sem boat\.spawn da costa/);
  assert.equal(chamadas, 0, 'coordenada absurda nem consulta o casco');
  // Heading finito absurdo normaliza antes da consulta e é o
  // guardado/usado; válido segue exato.
  let rumoConsultado = null;
  const rt = await tentar({ x: 0, z: 0, heading: 1e308 },
    (x, z, h) => { rumoConsultado = h; return { ok: true }; });
  assert.ok(rumoConsultado >= -Math.PI && rumoConsultado < Math.PI);
  assert.equal(rt.boatSpawn.heading, rumoConsultado);
  assert.equal(rt.update(1 / 60).boat.heading, rumoConsultado);
  rt.dispose();
  const rtValido = await tentar({ x: 0, z: 0, heading: 0.5 }, () => ({ ok: true }));
  assert.equal(rtValido.boatSpawn.heading, 0.5);
  rtValido.dispose();
});

console.log(`${n} testes C4/C5 OK`);
