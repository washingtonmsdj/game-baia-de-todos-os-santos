// C4/C5 (criticos-onda6): fetch da água declarado + guarda/dispose.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { carregarJsonDeclarado, createWaterRuntime } from '../src/agua-nado-barco-runtime.js';
import { configureGroundSurface, configureWaterQuery } from '../src/terrain.js';
import { estadoCeu, HORA_VITRINE_DOURADA } from '../src/ceu-core.mjs';
import {
  createWaterMesh, computeShoreDistances, SHORE_DIST_CAP_M, SHORE_SEGMENTS_MAX,
  DEFAULT_OCEAN_BOUNDS, WATER_LEVEL,
  setWake, setHaloFoamYield, setCoastField,
  setCorrentesVisuais, setWaterPalette, setWaterSkyGradient, sampleWaterNormal,
  setQualidadeEfeitosAgua, setUnderwaterBlend,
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
  // Status ilegível/hostil não troca o erro declarado nem ecoa sem
  // teto no snapshot (mesma régua rotuloValorSeguro dos loaders).
  for (const [status, erro] of [
    [Object.create(null), 'http-object'],
    [Symbol('x'), 'http-symbol'],
    [{ toString() { throw new Error('boom-status'); } }, 'http-object'],
    ['x'.repeat(100000), `http-${'x'.repeat(160)}`],
  ]) {
    const rs = await carregarJsonDeclarado(
      async () => ({ ok: false, status, json: async () => ({}) }), '/x');
    assert.deepEqual(rs, { doc: null, loaded: false, erro });
  }
  const getterStatus = { ok: false, get status() { throw new Error('boom'); } };
  const rg = await carregarJsonDeclarado(async () => getterStatus, '/x');
  assert.deepEqual(rg, { doc: null, loaded: false, erro: 'http-status-ilegivel' });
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
  assert.ok(fonte.includes("ligarOuvinte(globalThis,'blur',aoBlur)"), 'blur limpa keys');
  assert.ok(fonte.includes("ligarOuvinte(documentoOuvinte,'visibilitychange',aoBlur)"),
    'visibilitychange limpa keys');
  for (const ev of ['keydown', 'keyup', 'blur'])
    assert.ok(fonte.includes(`desligarOuvinte(globalThis,'${ev}'`), `dispose remove ${ev}`);
  assert.ok(fonte.includes("desligarOuvinte(documentoOuvinte,'visibilitychange'"),
    'dispose remove visibilitychange');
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
  assert.equal(valido.truncado, false);
  assert.ok(valido.distances[0] < 1e-6 && valido.distances[1] < 1e-6);
  // Lista esparsa com length absurdo travava o boot >20 s
  // fotografando buraco: leitura para no teto, truncamento
  // declarado e o válido dentro do teto mede exato.
  const esparsa = new Array(50_000_000);
  esparsa[0] = { ax: -5, az: -5, bx: -5, bz: 5 };
  const truncada = computeShoreDistances(pos, esparsa,
    SHORE_DIST_CAP_M, bounds);
  assert.equal(truncada.segmentCount, 1);
  assert.equal(truncada.truncado, true);
  assert.deepEqual([...truncada.distances], [5, 15]);
  // No teto exato não trunca e o último válido entra.
  const noTeto = new Array(SHORE_SEGMENTS_MAX);
  noTeto[SHORE_SEGMENTS_MAX - 1] = { ax: -5, az: -5, bx: -5, bz: 5 };
  const cheia = computeShoreDistances(pos, noTeto,
    SHORE_DIST_CAP_M, bounds);
  assert.equal(cheia.segmentCount, 1);
  assert.equal(cheia.truncado, false);
  assert.deepEqual([...cheia.distances], [5, 15]);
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
  // Save com getter hostil: os núcleos já protegiam a fronteira
  // deles, mas a casca lia contexto/posicao/índice crus antes e
  // lançava o erro cru em vez do fallback a pé declarado.
  const boomSave = () => { throw new Error('boom-save'); };
  const semContexto = rt.restaurarContexto(
    { get contexto() { boomSave(); } });
  assert.equal(semContexto.ok, false);
  assert.equal(semContexto.contexto, null);
  assert.equal(semContexto.motivo, 'contexto-nao-aquatico');
  const semPosicao = rt.restaurarContexto(
    { contexto: 'agua', get posicao() { boomSave(); } });
  assert.equal(semPosicao.ok, false);
  assert.equal(semPosicao.motivo, 'destino-nao-provado');
  const indiceHostil = rt.restaurarContexto({ contexto: 'agua',
    posicao: Object.defineProperty([0, -1, 0], '0', { get: boomSave }) });
  assert.equal(indiceHostil.ok, false);
  assert.equal(indiceHostil.motivo, 'posicao-invalida');
  assert.equal(rt.classificarDestinoRestore(
    { get x() { boomSave(); } }, 'agua').motivo, 'posicao-invalida');
  // Heading ilegível vale ausente (rumo 0 do plano), como no núcleo:
  // restore de barco são segue posicionando.
  const headingIlegivel = rt.restaurarContexto({ contexto: 'barco',
    barcoPosicao: [0, 0.5, 0], get barcoHeadingRad() { boomSave(); } });
  assert.equal(headingIlegivel.ok, true);
  assert.equal(headingIlegivel.contexto, 'barco');
  // Identidade do setor: id hostil derrubava o hook de streaming
  // e id mutante registrava sob uma chave e desregistrava outra
  // (caústicas/espuma vazando p/ sempre). Fotografia única: só
  // texto são registra, e o registrado é o desregistrado.
  assert.equal(rt.registerSector(
    { get id() { throw new Error('boom-id'); } }, new THREE.Scene()), null);
  assert.equal(rt.unregisterSector(
    { get id() { throw new Error('boom-id'); } }), null);
  assert.equal(rt.registerSector({ id: { x: 1 } }, new THREE.Scene()), null);
  assert.equal(rt.registerSector(
    { id: 'x'.repeat(1000) }, new THREE.Scene()), null);
  let leiturasId = 0;
  const setorMutante = { get id() { return `setor-${++leiturasId}`; },
    role: 'ground-core' };
  const registrado = rt.registerSector(setorMutante, new THREE.Scene());
  assert.equal(registrado.sector, 'setor-1', 'id lido uma única vez');
  assert.equal(rt.caustics.bottomSectors, 1);
  assert.equal(rt.unregisterSector({ id: 'setor-1' }), registrado);
  assert.equal(rt.caustics.bottomSectors, 0, 'desregistra a mesma chave');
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
  // Após dispose idem: contexto hostil não lança e contexto fora
  // do vocabulário/gigante não ecoa cru no retorno.
  const tardioHostil = rt.restaurarContexto(
    { get contexto() { throw new Error('boom-save'); } });
  assert.equal(tardioHostil.motivo, 'runtime-descartado');
  assert.equal(tardioHostil.contexto, null);
  assert.equal(rt.restaurarContexto(
    { contexto: 'x'.repeat(100000) }).contexto, null);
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
await ok('consulta da costa do barco: resolve/pointBlocked quebrados encostam sem lançar', async () => {
  // Sonda: resolveBoat que lança/state ausente/getter hostil
  // derrubava o update (frame inteiro) e state NaN/1e308 publicava
  // barco impossível no snapshot; pointBlocked que lança idem no
  // handler do F. Mesma régua do hullClear do spawn/restore: sem
  // prova de casco livre, encosta na pose anterior (speed 0) e o
  // desembarque segue a bordo com motivo declarado.
  const ouvintes = {};
  const addOriginal = globalThis.addEventListener;
  const removeOriginal = globalThis.removeEventListener;
  globalThis.addEventListener = (tipo, fn) => { ouvintes[tipo] = fn; };
  globalThis.removeEventListener = () => {};
  try {
    configureGroundSurface({ sample: () => -5, source: 'teste' });
    configureWaterQuery(() => true);
    const criarRt = async (boatCollision) => {
      const scene = new THREE.Scene();
      scene.fog = new THREE.Fog(0x88aacc, 10, 500);
      scene.background = new THREE.Color(0x88aacc);
      const player = { feet: [0, -1, 0], velocityY: 0, mode: 'A PÉ',
        supported: () => true,
        physics: { body: {
          setTranslation: () => {}, setNextKinematicTranslation: () => {},
          nextTranslation: () => ({ x: 0, y: -1, z: 0 }),
          translation: () => ({ x: 0, y: -1, z: 0 }),
        } } };
      return createWaterRuntime(scene, { player, world: {},
        camera: new THREE.PerspectiveCamera(),
        boatSpawn: { x: 0, z: 0, heading: 0 }, boatCollision,
        fetchSinal: async () => ({ ok: false, status: 404,
          json: async () => ({}) }),
        podeInteragir: () => true });
    };
    const encostado = { x: 0, z: 0, heading: 0, speed: 0, y: 0.53,
      pitch: 0, roll: 0 };
    for (const resolveBoat of [
      () => { throw new Error('costa quebrou'); },
      () => null,
      () => ({}),
      () => ({ state: { x: NaN, z: 0, heading: 0, speed: 0, y: 0,
        pitch: 0, roll: 0 } }),
      () => ({ state: { x: 1e308, z: 0, heading: 1e308, speed: 1e308,
        y: 1e308, pitch: NaN, roll: 0 } }),
      () => Object.defineProperty({}, 'state',
        { get() { throw new Error('boom'); } }),
    ]) {
      const rt = await criarRt({ hullClear: () => ({ ok: true }),
        pointBlocked: () => false, resolveBoat });
      assert.deepEqual(rt.update(1 / 60).boat, encostado);
      rt.dispose();
    }
    // Caminho válido inalterado: state são entra fotografado (só os
    // 7 campos do barco vivo, extra não se perpetua no estado).
    const rtSao = await criarRt({ hullClear: () => ({ ok: true }),
      pointBlocked: () => false,
      resolveBoat: (prev, next) => ({ state: { ...next, x: next.x + 1,
        extra: 'hostil' } }) });
    const barcoSao = rtSao.update(1 / 60).boat;
    assert.equal(barcoSao.x, 1, 'resolve são move o barco');
    assert.equal('extra' in barcoSao, false);
    rtSao.dispose();
    // pointBlocked que lança: F embarca, F de novo não desembarca
    // nem lança; consulta sã ao lado desembarca na água livre.
    let pointBlocked = () => { throw new Error('costa quebrou'); };
    const rt = await criarRt({ hullClear: () => ({ ok: true }),
      pointBlocked: (x, z) => pointBlocked(x, z),
      resolveBoat: (prev, next) => ({ state: next }) });
    const baixo = ouvintes.keydown;
    const corpo = { tagName: 'BODY' };
    baixo({ code: 'KeyF', repeat: false, target: corpo });
    assert.equal(rt.aboard, true, 'F embarca');
    baixo({ code: 'KeyF', repeat: false, target: corpo });
    assert.equal(rt.aboard, true, 'pointBlocked que lança não desembarca');
    assert.equal(rt.embark.block, 'desembarque-sem-ponto-valido');
    pointBlocked = () => false;
    baixo({ code: 'KeyF', repeat: false, target: corpo });
    assert.equal(rt.aboard, false, 'consulta sã desembarca');
    rt.dispose();
  } finally {
    globalThis.addEventListener = addOriginal;
    globalThis.removeEventListener = removeOriginal;
  }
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
  // Uniforme irmão envenenado (escrita direta NaN/'false') não
  // barra o setter parcial são p/ sempre: vigente fora do
  // domínio cura p/ o nascimento declarado e é regravado
  // (mesma régua do setQualidadeEfeitosAgua).
  u.uMareFator.value = NaN; u.uChuva.value = 'false';
  assert.equal(setCorrentesVisuais(mesh, { chuva: 0.5 }), true);
  assert.deepEqual([u.uMareFator.value, u.uNivelMareM.value, u.uChuva.value],
    [1, 0.1, 0.5]);
  assert.equal(mesh.userData.correntesVisuais.mareFator, 1);
  u.uFresnelCap.value = NaN; u.uReflectTint.value.set(NaN, 0.6, 9);
  assert.equal(setWaterPalette(mesh, { fresnelCap: 0.5 }), true);
  assert.equal(u.uFresnelCap.value, 0.5);
  assert.deepEqual(u.uReflectTint.value.toArray(), [1, 0.6, 1]);
  assert.deepEqual(mesh.userData.reflectTint, [1, 0.6, 1]);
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
  const tentar = (boatSpawn, hullClear, world = {}) => {
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x88aacc, 10, 500);
    scene.background = new THREE.Color(0x88aacc);
    return createWaterRuntime(scene, { player: null, world,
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
  // Hit gigante ecoava inteiro no erro do boot; teto de 160 do
  // diagnóstico, mesma régua do restore (casco-colide:<hit>).
  await assert.rejects(
    tentar({ x: 0, z: 0, heading: 0 },
      () => ({ ok: false, hit: 'h'.repeat(100000) })),
    (e) => /spawn colide \(h{160}\)/.test(e.message)
      && e.message.length < 300);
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
  // Fronteira do world fotografada: getter hostil em campo do
  // dado (ou chave desconhecida, que o spread p/ a malha copiava)
  // derrubava a criação com o erro cru; campo ilegível vale
  // ausente e o candidato/padrão declarado assume, são ao lado
  // segue valendo (nível do dado exato).
  const mundoHostil = { waterLevel: 0.5 };
  for (const campo of ['shore_edge_url', 'water_currents',
    'caustics_quality', 'reflection_quality', 'water_caustics',
    'shore_foam', 'lixo']) {
    Object.defineProperty(mundoHostil, campo,
      { enumerable: true, get() { throw new Error('boom-' + campo); } });
  }
  const rtHostil = await tentar({ x: 0, z: 0, heading: 0 },
    () => ({ ok: true }), mundoHostil);
  assert.equal(rtHostil.mesh.userData.waterLevel, 0.5);
  assert.ok(rtHostil.update(1 / 60));
  rtHostil.dispose();
});

await ok('P0+P1 2026-12-18: corSol ao vivo + paleta entardecer', async () => {
  const mesh = createWaterMesh();
  const u = mesh.material.uniforms;
  // P1 defaults aprovados (candidatos approved=false).
  assert.equal(u.uDeepColor.value.getHex(), 0x042f42);
  assert.equal(u.uShallowColor.value.getHex(), 0x0e6e7e);
  assert.equal(u.uFresnelCap.value, 0.92);
  // P0: nasce com o corSol do padrao jogavel 16h30, nao #fff2cf fixo.
  assert.equal(u.uSunColor.value.getHex(), estadoCeu({ clima: 'dia' }).corSol);
  // Vitrine dourada: mesma chave troca gradiente E sol (laranja).
  const vitrine = estadoCeu({ clima: 'dia', hora: HORA_VITRINE_DOURADA });
  assert.equal(setWaterSkyGradient(mesh, vitrine), true);
  assert.equal(u.uSunColor.value.getHex(), vitrine.corSol);
  assert.equal(mesh.userData.ceuGradiente.corSol, vitrine.corSol);
  // Manual antiga sem corSol mantem o sol vigente.
  assert.equal(setWaterSkyGradient(mesh,
    { corZenite: 0x111111, corHorizonte: 0x222222, corFogQuente: 0x333333 }), true);
  assert.equal(u.uSunColor.value.getHex(), vitrine.corSol);
  // corSol presente invalida nao mexe em nada.
  assert.equal(setWaterSkyGradient(mesh,
    { corZenite: 0x444444, corHorizonte: 0x555555, corFogQuente: 0x666666,
      corSol: 'laranja' }), false);
  assert.equal(u.uSkyZenith.value.getHex(), 0x111111);
  // Shader: F0 .03, bodyProxy raso contido, espuma tingida uSkyWarm.
  const frag = mesh.material.fragmentShader;
  assert.ok(frag.includes('0.03 + 0.97 * pow(1.0 - ndv, 5.0)'));
  assert.ok(frag.includes('.05 + N.y * .22'));
  assert.ok(frag.includes('mix(vec3(.72, .84, .86), uSkyWarm, .45)'));
  mesh.geometry.dispose(); mesh.material.dispose();
});

await ok('fronteira da agua fotografada: hostil/mutante nao diverge', async () => {
  // Sonda: getter hostil derrubava criacao/setters com boom e
  // mutante validava um dado e usava outro — bounds validados
  // saos geravam geometria NaN, wake publicava posicao nao
  // validada e ativo mutante abria o gate declarando inativo.
  const hostil = (obj, campo) => Object.defineProperty(obj, campo,
    { enumerable: true, get() { throw new Error(`boom-${campo}`); } });
  // Criacao: campo ilegivel vale ausente, sao ao lado preservado;
  // bounds mutante lido 1x, geometria finita no retangulo validado.
  const mHostil = createWaterMesh(hostil({ waterLevel: 0.5 }, 'oceanBounds'));
  assert.deepEqual(mHostil.userData.oceanBounds, { ...DEFAULT_OCEAN_BOUNDS });
  assert.equal(mHostil.userData.waterLevel, 0.5);
  let leiturasBounds = 0;
  const valoresBounds = [-100, -100, 1e308];
  const boundsMutante = {
    get minX() {
      return valoresBounds[Math.min(leiturasBounds++, valoresBounds.length - 1)];
    },
    maxX: 100, minZ: -100, maxZ: 100,
  };
  const mMutante = createWaterMesh({ oceanBounds: boundsMutante });
  assert.equal(leiturasBounds, 1);
  assert.deepEqual(mMutante.userData.oceanBounds,
    { minX: -100, maxX: 100, minZ: -100, maxZ: 100 });
  assert.equal(mMutante.userData.boundsDoDado, true);
  const posMutante = mMutante.geometry.attributes.position;
  for (let i = 0; i < posMutante.count; i++)
    assert.ok([posMutante.getX(i), posMutante.getY(i), posMutante.getZ(i)]
      .every(Number.isFinite));
  // Margem: segmento/vertice hostis nao derrubam os saos.
  const margem = computeShoreDistances(
    [0, 0, 0, undefined, 0, 0],
    [hostil({ az: 0, bx: 10, bz: 0 }, 'ax'),
      { ax: 0, az: 0, bx: 10, bz: 0 }]);
  assert.equal(margem.segmentCount, 1);
  assert.equal(margem.distances[0], 0);
  assert.equal(margem.distances[1], SHORE_DIST_CAP_M);
  const posHostil = { length: 6, 1: 0, 2: 0, 3: 5, 4: 0, 5: 0 };
  hostil(posHostil, '0');
  const margemHostil = computeShoreDistances(posHostil,
    [{ ax: 0, az: 0, bx: 10, bz: 0 }]);
  assert.equal(margemHostil.distances[0], SHORE_DIST_CAP_M);
  assert.equal(margemHostil.distances[1], 0);
  // Setters: campo ilegivel vale ausente, sao ao lado aplica;
  // tint mutante lido 1x publica o validado.
  const mesh = createWaterMesh({});
  const u = mesh.material.uniforms;
  assert.equal(setWaterPalette(mesh,
    hostil({ reflectTint: [0.5, 0.6, 0.7] }, 'fresnelCap')), true);
  assert.deepEqual(mesh.userData.reflectTint, [0.5, 0.6, 0.7]);
  let leiturasTint = 0;
  const tintMutante = [0, 0.5, 0.5];
  Object.defineProperty(tintMutante, '0',
    { get() { return leiturasTint++ ? 99 : 0.5; } });
  assert.equal(setWaterPalette(mesh, { reflectTint: tintMutante }), true);
  assert.equal(leiturasTint, 1);
  assert.deepEqual(u.uReflectTint.value.toArray(), [0.5, 0.5, 0.5]);
  assert.deepEqual(mesh.userData.reflectTint, [0.5, 0.5, 0.5]);
  assert.equal(setCorrentesVisuais(mesh,
    hostil({ chuva: 0.5 }, 'mareFator')), true);
  assert.equal(u.uChuva.value, 0.5);
  assert.equal(mesh.userData.correntesVisuais.chuva, 0.5);
  // Ceu: schema/clima/corSol hostis nao derrubam nem divergem;
  // gradiente sao aplica e o sol vigente fica.
  const solAntes = u.uSunColor.value.getHex();
  assert.equal(setWaterSkyGradient(mesh, hostil(
    { corZenite: 0x111111, corHorizonte: 0x222222, corFogQuente: 0x333333 },
    'schema')), true);
  assert.equal(mesh.userData.ceuGradiente.fonte, 'manual');
  assert.equal(setWaterSkyGradient(mesh, hostil(
    { corZenite: 0x111111, corHorizonte: 0x222222, corFogQuente: 0x333333 },
    'corSol')), true);
  assert.equal(u.uSunColor.value.getHex(), solAntes);
  // Schema válido com clima fora do vocabulário SSOT não prova
  // fonte ceu-core nem ecoa texto gigante no snapshot; clima são
  // segue exato.
  assert.equal(setWaterSkyGradient(mesh,
    { schema: 'boas/ceu-v1', clima: 'x'.repeat(100000),
      corZenite: 0x111111, corHorizonte: 0x222222, corFogQuente: 0x333333 }),
    true);
  assert.equal(mesh.userData.ceuGradiente.fonte, 'ceu-core:ilegivel');
  assert.equal(setWaterSkyGradient(mesh,
    { schema: 'boas/ceu-v1', clima: 'chuva',
      corZenite: 0x111111, corHorizonte: 0x222222, corFogQuente: 0x333333 }),
    true);
  assert.equal(mesh.userData.ceuGradiente.fonte, 'ceu-core:chuva');
  // Wake: ativo/barco mutantes lidos 1x, uniforme e snapshot
  // concordam; barco hostil reprova sem mexer.
  let leiturasAtivo = 0; let leiturasX = 0;
  const barcoMutante = {
    get x() { return leiturasX++ ? 9999 : 10; },
    z: 0, heading: 0, velocidade: 1, intensidade: 1, alcanceM: 10,
  };
  const snapshotMutante = {
    get ativo() { return leiturasAtivo++ ? false : true; },
    barco: barcoMutante, centro: { x: 0, z: 0, raioM: 1 },
    historico: [], splash: null,
  };
  assert.equal(setWake(mesh, snapshotMutante), true);
  assert.equal(leiturasAtivo, 1);
  assert.equal(leiturasX, 1);
  assert.equal(u.uWakeBarco.value.x, 10);
  assert.equal(u.uWakeParams.value.w, 1);
  assert.equal(mesh.userData.wake.ativo, true);
  assert.equal(setWake(mesh, hostil({ centro: { x: 0, z: 0, raioM: 1 } },
    'barco')), false);
  assert.equal(u.uWakeBarco.value.x, 10);
  // Mesh ilegivel/congelada: false sem tocar uniforme nem snapshot.
  assert.equal(setCorrentesVisuais(hostil({ userData: {} }, 'material'),
    { chuva: 0.9 }), false);
  const meshCongelada = createWaterMesh({});
  Object.freeze(meshCongelada.userData);
  assert.equal(setCorrentesVisuais(meshCongelada, { chuva: 0.9 }), false);
  assert.equal(meshCongelada.material.uniforms.uChuva.value, 0);
  // Normal: alvo hostil/que lanca vale ausente.
  assert.ok(sampleWaterNormal(0, 0, 0, hostil({}, 'set')).y > 0);
  assert.ok(sampleWaterNormal(0, 0, 0,
    { set() { throw new Error('boom-set'); } }).y > 0);
});

await ok('teclado da água segue a fronteira do jogador/veículo', async () => {
  // Sonda: o handler lia o evento cru — Ctrl+F embarcava, Ctrl+R
  // saía do barco, F em campo editável alternava embarque e getter
  // hostil em code derrubava keydown/keyup. Mesma régua SSOT
  // (dialogoFoco): modificador/campo/botão retêm, flag coagida não
  // bloqueia, ilegível degrada sem lançar e soltura ilegível ou
  // troca de aba limpa a tecla presa.
  const ouvintes = {};
  const addOriginal = globalThis.addEventListener;
  const removeOriginal = globalThis.removeEventListener;
  globalThis.addEventListener = (tipo, fn) => { ouvintes[tipo] = fn; };
  globalThis.removeEventListener = () => {};
  try {
    configureGroundSurface({ sample: () => -5, source: 'teste' });
    configureWaterQuery(() => true);
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x88aacc, 10, 500);
    scene.background = new THREE.Color(0x88aacc);
    const player = { feet: [0, -1, 0], velocityY: 0, mode: 'A PÉ',
      supported: () => true,
      physics: { body: {
        setTranslation: () => {}, setNextKinematicTranslation: () => {},
        nextTranslation: () => ({ x: 0, y: -1, z: 0 }),
        translation: () => ({ x: 0, y: -1, z: 0 }),
      } } };
    const rt = await createWaterRuntime(scene, { player, world: {},
      camera: new THREE.PerspectiveCamera(),
      boatSpawn: { x: 0, z: 0, heading: 0 },
      boatCollision: { hullClear: () => ({ ok: true }),
        pointBlocked: () => false,
        resolveBoat: (prev, next) => ({ state: next }) },
      fetchSinal: async () => ({ ok: false, status: 404,
        json: async () => ({}) }),
      podeInteragir: () => true });
    const baixo = ouvintes.keydown, cima = ouvintes.keyup;
    assert.equal(typeof baixo, 'function');
    assert.equal(typeof cima, 'function');
    const corpo = { tagName: 'BODY' };
    // Atalho do navegador não é comando; campo editável retém.
    baixo({ code: 'KeyF', ctrlKey: true, repeat: false, target: corpo });
    baixo({ code: 'KeyF', altKey: true, repeat: false, target: corpo });
    baixo({ code: 'KeyF', repeat: false, target: { tagName: 'INPUT' } });
    baixo({ code: 'KeyF', repeat: false,
      target: { tagName: 'DIV', isContentEditable: true } });
    assert.equal(rt.aboard, false, 'Ctrl/Alt+F e F em campo não embarcam');
    // Flag coagida não bloqueia a tecla sã: embarca.
    baixo({ code: 'KeyF', ctrlKey: 'false', repeat: 'false', target: corpo });
    assert.equal(rt.aboard, true, "ctrlKey/repeat 'false' não bloqueiam o F");
    // Ctrl+R não sai do barco; repeat de verdade não desembarca.
    baixo({ code: 'KeyR', ctrlKey: true, target: corpo });
    baixo({ code: 'KeyF', repeat: true, target: corpo });
    assert.equal(rt.aboard, true, 'Ctrl+R e F repetido não alternam');
    // Hostil não lança nem inventa comando.
    const hostil = (campo) => Object.defineProperty(
      { code: 'KeyF', repeat: false, target: corpo }, campo,
      { get() { throw new Error('boom ' + campo); } });
    for (const campo of ['code', 'ctrlKey', 'target', 'repeat'])
      baixo(hostil(campo));
    cima(hostil('code'));
    assert.equal(rt.aboard, true, 'getter hostil degrada sem alternar');
    // Ctrl+W não acelera; W são acelera e a soltura ilegível limpa
    // (velocidade passa a cair em vez de seguir subindo).
    baixo({ code: 'KeyW', ctrlKey: true, target: corpo });
    assert.equal(rt.update(1 / 60).boat.speed, 0, 'Ctrl+W não acelera');
    baixo({ code: 'KeyW', target: corpo });
    const acelerando = rt.update(1 / 60).boat.speed;
    assert.ok(acelerando > 0, 'W são acelera');
    cima(hostil('code'));
    assert.ok(rt.update(1 / 60).boat.speed < acelerando,
      'keyup ilegível limpa o W preso');
    rt.dispose();
  } finally {
    globalThis.addEventListener = addOriginal;
    globalThis.removeEventListener = removeOriginal;
  }
});

await ok('qualidade efeitos Reddit 1/3/4 escala por tier sem divergir', async () => {
  const mesh = createWaterMesh({ waterLevel: 0.35 });
  const u = mesh.material.uniforms;
  // Blend submerso infinito satura cheio (mesma régua do
  // submerso-core); NaN não mexe no vigente.
  assert.equal(setUnderwaterBlend(mesh, Infinity), true);
  assert.equal(u.uUnderwaterBlend.value, 1);
  assert.equal(mesh.userData.submerso.blend, 1);
  assert.equal(setUnderwaterBlend(mesh, NaN), false);
  assert.equal(u.uUnderwaterBlend.value, 1);
  assert.equal(setUnderwaterBlend(mesh, -Infinity), true);
  assert.equal(u.uUnderwaterBlend.value, 0);
  assert.equal(u.uEspumaBandas.value, 1);
  assert.equal(setQualidadeEfeitosAgua(mesh,
    { espumaBandas: 0.4, sssCrista: 0.6, dither: 1 }), true);
  assert.equal(u.uEspumaBandas.value, 0.4);
  assert.equal(u.uSssCrista.value, 0.6);
  assert.deepEqual(mesh.userData.qualidadeEfeitos,
    { espumaBandas: 0.4, sssCrista: 0.6, dither: 1, glitterSol: 1, espumaSuperficie: 1, approved: false });
  // Fora do domínio reprova tudo, uniforme e snapshot intactos.
  assert.equal(setQualidadeEfeitosAgua(mesh, { sssCrista: 2 }), false);
  assert.equal(u.uSssCrista.value, 0.6);
  assert.equal(mesh.userData.qualidadeEfeitos.sssCrista, 0.6);
  // Parcial são mantém o vigente são dos campos ausentes.
  assert.equal(setQualidadeEfeitosAgua(mesh, { espumaBandas: 0.7 }), true);
  assert.deepEqual(mesh.userData.qualidadeEfeitos,
    { espumaBandas: 0.7, sssCrista: 0.6, dither: 1, glitterSol: 1, espumaSuperficie: 1, approved: false });
  // Vigente envenenado por escrita direta (NaN/'false') não barra
  // o parcial são p/ sempre: cura p/ o nascimento cheio (1) e o
  // campo são ao lado aplica, snapshot são de novo.
  u.uSssCrista.value = NaN;
  u.uDitherForca.value = 'false';
  assert.equal(setQualidadeEfeitosAgua(mesh, { espumaBandas: 0.4 }), true);
  assert.equal(u.uEspumaBandas.value, 0.4);
  assert.equal(u.uSssCrista.value, 1);
  assert.equal(u.uDitherForca.value, 1);
  assert.deepEqual(mesh.userData.qualidadeEfeitos,
    { espumaBandas: 0.4, sssCrista: 1, dither: 1, glitterSol: 1, espumaSuperficie: 1, approved: false });
  // Shader carrega os três efeitos (bandas, SSS, dither).
  // Leva visual 2026-12-18: glitter/espuma por tier + shader.
  assert.equal(setQualidadeEfeitosAgua(mesh,
    { glitterSol: 0.6, espumaSuperficie: 0.4 }), true);
  assert.equal(u.uGlitterSol.value, 0.6);
  assert.equal(u.uEspumaSuperficie.value, 0.4);
  assert.equal(setQualidadeEfeitosAgua(mesh, { glitterSol: 2 }), false);
  assert.equal(u.uGlitterSol.value, 0.6);
  for (const trecho of ['bandaLavagem', 'mascaraCrista', 'uDitherForca / 255.0',
    'varianciaAA', 'ruidoRot', 'min(uSunColor * sun * 2.75, vec3(4.0))']) {
    assert.ok(mesh.material.fragmentShader.includes(trecho), trecho);
  }
  // Snapshot não vaza por referência (mesma régua do retorno do
  // aplicarTierCeu): mutar o objeto publicado não declara força
  // fora da tabela nem promove a candidata com uniforme media.
  assert.ok(Object.isFrozen(mesh.userData.qualidadeEfeitos));
  assert.throws(() => { mesh.userData.qualidadeEfeitos.espumaBandas = 99; },
    TypeError);
  assert.throws(() => { mesh.userData.qualidadeEfeitos.approved = true; },
    TypeError);
  assert.deepEqual(mesh.userData.qualidadeEfeitos,
    { espumaBandas: 0.4, sssCrista: 1, dither: 1, glitterSol: 0.6, espumaSuperficie: 0.4, approved: false });
  // Escrita que pega torto (setter transforma 0,4 do tier em
  // 0,99) reprova E desfaz a própria escrita: sem isso o shader
  // ficava em 0,99 com snapshot do tier velho (1), divergindo.
  let guardado = 1;
  const torto = {};
  Object.defineProperty(torto, 'value', {
    get: () => guardado,
    set: (v) => { guardado = v === 0.4 ? 0.99 : v; },
  });
  const meshTorto = { material: { uniforms: {
    uEspumaBandas: torto, uSssCrista: { value: 1 },
    uDitherForca: { value: 1 }, uGlitterSol: { value: 1 },
    uEspumaSuperficie: { value: 1 },
  } }, userData: { qualidadeEfeitos: Object.freeze({
    espumaBandas: 1, sssCrista: 1, dither: 1, glitterSol: 1,
    espumaSuperficie: 1, approved: false }) } };
  assert.equal(setQualidadeEfeitosAgua(meshTorto,
    { espumaBandas: 0.4, sssCrista: 0.6 }), false);
  assert.equal(guardado, 1);
  assert.equal(meshTorto.material.uniforms.uSssCrista.value, 1);
  assert.equal(meshTorto.userData.qualidadeEfeitos.espumaBandas, 1);
  // Getter do runtime devolve fotografia: mutar o retorno não
  // toca o snapshot interno nem o uniforme do tier aplicado.
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  configureGroundSurface({ sample: () => -5, source: 'teste' });
  configureWaterQuery(() => true);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x88aacc, 10, 500);
  scene.background = new THREE.Color(0x88aacc);
  const rt = await createWaterRuntime(scene, { player: null, world: {},
    camera: new THREE.PerspectiveCamera(),
    boatSpawn: { x: 0, z: 0, heading: 0 },
    boatCollision: { hullClear: () => ({ ok: true }),
      pointBlocked: () => false,
      resolveBoat: (prev, next) => ({ state: next }) },
    fetchSinal: async () => ({ ok: false, status: 404,
      json: async () => ({}) }) });
  assert.equal(rt.definirQualidadeEfeitos(
    { espumaBandas: 0.4, sssCrista: 0.6, dither: 1, glitterSol: 0.6,
      espumaSuperficie: 0.4, causticasRaso: 0.45 }), true);
  assert.equal(rt.caustics.forcaTier, 0.45);
  const publicado = rt.qualidadeEfeitos;
  publicado.espumaBandas = 99;
  publicado.approved = true;
  assert.deepEqual(rt.qualidadeEfeitos,
    { espumaBandas: 0.4, sssCrista: 0.6, dither: 1, glitterSol: 0.6, espumaSuperficie: 0.4, approved: false });
  assert.equal(rt.mesh.material.uniforms.uEspumaBandas.value, 0.4);
  // Tier transacional: causticasRaso inválido/hostil recusa o
  // tier inteiro sem aplicar a água nem lançar (antes retornava
  // true com a caústica velha, ou lançava já com o uniforme novo).
  assert.equal(rt.definirQualidadeEfeitos(
    { espumaBandas: 0.9, causticasRaso: 2 }), false);
  assert.equal(rt.definirQualidadeEfeitos({ espumaBandas: 0.9,
    get causticasRaso() { throw new Error('boom-tier'); } }), false);
  assert.equal(rt.mesh.material.uniforms.uEspumaBandas.value, 0.4);
  assert.equal(rt.caustics.forcaTier, 0.45);
  assert.equal(rt.definirQualidadeEfeitos(
    { espumaBandas: 0.7, causticasRaso: 0.7 }), true);
  assert.equal(rt.mesh.material.uniforms.uEspumaBandas.value, 0.7);
  assert.equal(rt.caustics.forcaTier, 0.7);
  rt.dispose();
});

await ok('FPS adaptativo do reflexo: amostra inválida não publica nem conta', async () => {
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x88aacc, 10, 500);
  scene.background = new THREE.Color(0x88aacc);
  const rt = await createWaterRuntime(scene, { player: null, world: {},
    camera: new THREE.PerspectiveCamera(),
    renderer: { getRenderTarget: () => null, setRenderTarget() {}, render() {} },
    boatSpawn: { x: 0, z: 0, heading: 0 },
    boatCollision: { hullClear: () => ({ ok: true }),
      pointBlocked: () => false,
      resolveBoat: (prev, next) => ({ state: next }) },
    fetchSinal: async () => ({ ok: false, status: 404,
      json: async () => ({}) }) });
  assert.equal(rt.reflectionAdaptive.enabled, true);
  const sao = rt.sampleReflectionFps(59.94);
  assert.equal(sao.fpsJanela, 59.9);
  assert.equal(sao.avaliacoes, 1);
  // Fora do domínio do núcleo (teto SSOT 1000): 1e308 publicava
  // fpsJanela Infinity (null no JSON), negativo/acima do teto
  // saíam crus e a janela inválida contava como avaliação.
  for (const invalido of [1e308, 2000, -5, 0, NaN, Infinity, '60', null]) {
    const snap = rt.sampleReflectionFps(invalido);
    assert.equal(snap.fpsJanela, null, String(invalido));
    assert.equal(snap.avaliacoes, 1, String(invalido));
    assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
  }
  const teto = rt.sampleReflectionFps(1000);
  assert.equal(teto.fpsJanela, 1000);
  assert.equal(teto.avaliacoes, 2);
  rt.dispose();
});

await ok('FPS adaptativo do reflexo: buraco repetido é FPS baixo sustentado', async () => {
  // Abaixo de 2 FPS todo gap entre rAF passa de 500 ms: descartar
  // toda janela com buraco prendia o passe em base 384/15 Hz com
  // 0 avaliações justamente no PC que não aguenta (sonda: 1 FPS
  // por 30 s, nivel base). Buraco em janelas seguidas amostra;
  // buraco isolado (volta de alt-tab) segue descartando.
  configureGroundSurface({ sample: () => -5, source: 'teste' });
  configureWaterQuery(() => true);
  let tick = null;
  globalThis.requestAnimationFrame = (cb) => { tick = cb; return 1; };
  globalThis.cancelAnimationFrame = () => {};
  const criar = async () => {
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x88aacc, 10, 500);
    scene.background = new THREE.Color(0x88aacc);
    return createWaterRuntime(scene, { player: null, world: {},
      camera: new THREE.PerspectiveCamera(),
      renderer: { getRenderTarget: () => null, setRenderTarget() {}, render() {} },
      boatSpawn: { x: 0, z: 0, heading: 0 },
      boatCollision: { hullClear: () => ({ ok: true }),
        pointBlocked: () => false,
        resolveBoat: (prev, next) => ({ state: next }) },
      fetchSinal: async () => ({ ok: false, status: 404,
        json: async () => ({}) }) });
  };
  const dirigir = (de, ate, passo) => {
    for (let t = de; t <= ate; t += passo) {
      const cb = tick; tick = null; cb(t);
    }
  };
  try {
    const lento = await criar();
    dirigir(0, 10000, 1000); // 1 FPS sustentado
    assert.ok(lento.reflectionAdaptive.avaliacoes >= 2,
      JSON.stringify(lento.reflectionAdaptive));
    assert.equal(lento.reflectionAdaptive.nivel, 'baixo');
    assert.ok(lento.reflectionAdaptive.fpsJanela < 24);
    lento.dispose();
    // Volta isolada de alt-tab: janela do buraco não amostra,
    // a limpa seguinte volta a amostrar sem descer.
    const volta = await criar();
    dirigir(0, 7000, 33); // ~30 FPS: aquece e amostra
    const antes = volta.reflectionAdaptive.avaliacoes;
    assert.ok(antes >= 1, JSON.stringify(volta.reflectionAdaptive));
    dirigir(17000, 17000, 1); // salto de 10 s: buraco isolado
    assert.equal(volta.reflectionAdaptive.avaliacoes, antes);
    dirigir(17033, 19200, 33);
    assert.ok(volta.reflectionAdaptive.avaliacoes > antes);
    assert.equal(volta.reflectionAdaptive.nivel, 'base');
    volta.dispose();
  } finally {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
});

console.log(`${n} testes C4/C5 OK`);
