// Gate ground-cell do loader + StreamingCity com loader falso (onda 8).
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { StreamingCity } from '../src/runtime/streamingCity.js';
import {
  distanceToBoundsXZ, GROUND_ROLES, idSetorValido, isGroundSector, isReadyAt, isResidentSector,
  normalizePositionXZ, readinessAt, sectorLoadPriority, sortSectorsForLoad,
  SETORES_STREAMING_MAX,
} from '../src/runtime/streamingGate.mjs';
import {
  STREAMING_PADRAO, idSetorValido as idSetorValidoNucleo,
} from '../src/runtime/sectorStreamingCore.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };

// Setores reais do manifesto no spawn (release 3e58da48, medido no PC):
const spawn = { x: -16.28045, z: 84.75884 };
const visual = { id: 'city-cell--1-0', role: 'visual-cell', always_loaded: false,
  bounds: [[-256.13824462890625, -8.172350883483887, -3.316200017929077],
           [16.130678176879883, 113.82425379753113, 266.6888122558594]] };
const ground = { id: 'ground-cell--1-0', role: 'ground-cell', always_loaded: false,
  bounds: [[-256.5413143634796, 7.237645626068115, -0.7371053695678711],
           [0.8739026188850403, 69.98500061035156, 256.1378960609436]] };
const water = { id: 'water-core', role: 'water-core', always_loaded: true,
  bounds: [[-1350, -0.13808125257492065, -600.5679931640625],
           [30.218215942382812, 0.9080811738967896, 850.0516967773438]] };
const sectors = [visual, ground, water];

test('spawn real: sem ground-cell nao esta pronto, mesmo com visual+agua', () => {
  const r = readinessAt(sectors, new Set(['city-cell--1-0', 'water-core']), spawn);
  assert.equal(r.ready, false);
  assert.equal(r.groundReady, false);
  assert.equal(r.reason, 'ground-missing');
  assert.deepEqual(r.missingGround, ['ground-cell--1-0']);
  assert.equal(isReadyAt(sectors, ['city-cell--1-0', 'water-core'], spawn), false);
});

test('spawn real: ground+visual+residente carregados = pronto', () => {
  const loaded = new Set(['ground-cell--1-0', 'city-cell--1-0', 'water-core']);
  const r = readinessAt(sectors, loaded, spawn);
  assert.equal(r.ready, true);
  assert.equal(r.reason, 'ready');
  assert.deepEqual(r.requiredGround, ['ground-cell--1-0']);
  assert.deepEqual(r.position, spawn);
});

test('ground pendente/erro tem motivo proprio, nao vira pronto', () => {
  const base = new Set(['city-cell--1-0', 'water-core']);
  assert.equal(readinessAt(sectors, base, spawn,
    { pendingIds: new Set(['ground-cell--1-0']) }).reason, 'ground-pending');
  assert.equal(readinessAt(sectors, base, spawn,
    { errorIds: new Map([['ground-cell--1-0', '404']]) }).reason, 'ground-error');
});

test('fora de qualquer ground-cell: no-ground-sector, sem fingir chao', () => {
  const bay = { x: -800, z: 84 }; // dentro do water-core, sem terreno
  const r = readinessAt(sectors, new Set(['water-core']), bay);
  assert.equal(r.ready, false);
  assert.equal(r.groundReady, false);
  assert.equal(r.reason, 'no-ground-sector');
});

test('borda com bounds sobrepostos exige as duas fatias', () => {
  const a = { id: 'ground-cell-0-0', role: 'ground-cell', bounds: [[0, 0, 0], [257, 10, 256]] };
  const b = { id: 'ground-cell-1-0', role: 'ground-cell', bounds: [[256, 0, 0], [513, 10, 256]] };
  const edge = { x: 256.5, z: 10 };
  assert.equal(readinessAt([a, b], new Set(['ground-cell-0-0']), edge).ready, false);
  assert.deepEqual(readinessAt([a, b], new Set(), edge).requiredGround,
    ['ground-cell-0-0', 'ground-cell-1-0']);
  assert.equal(readinessAt([a, b],
    new Set(['ground-cell-0-0', 'ground-cell-1-0']), edge).ready, true);
});

test('ground-core legado residente continua contando como chao', () => {
  const core = { id: 'ground-core', role: 'ground-core', always_loaded: true,
    bounds: [[-500, 0, -500], [500, 40, 500]] };
  assert.equal(isGroundSector(core), true);
  assert.equal(readinessAt([core], new Set(['ground-core']), spawn).ready, true);
  assert.equal(readinessAt([core], new Set(), spawn).groundReady, false);
});

test('vocabulario de chao e so leitura: mutacao nao inverte o gate', () => {
  // Set exportado mutável: apagar 'ground-cell' e somar 'visual-cell'
  // declarava groundReady com só o visual carregado.
  assert.equal(Object.isFrozen(GROUND_ROLES), true);
  assert.deepEqual([...GROUND_ROLES], ['ground-cell', 'ground-core']);
  assert.throws(() => GROUND_ROLES.push('visual-cell'), TypeError);
  assert.throws(() => { GROUND_ROLES[0] = 'visual-cell'; }, TypeError);
  assert.equal(isGroundSector(ground), true);
  assert.equal(isGroundSector(visual), false);
  const r = readinessAt([ground, visual], new Set(['city-cell--1-0']), spawn);
  assert.equal(r.groundReady, false);
  assert.deepEqual(r.requiredGround, ['ground-cell--1-0']);
});

test('prioridade: chao sob os pes > residente > chao perto > visual', () => {
  const nearGround = { id: 'ground-cell-0-0', role: 'ground-cell',
    bounds: [[10, 0, 0], [266, 10, 256]] };
  const farVisual = { id: 'city-cell-2-0', role: 'visual-cell',
    bounds: [[500, 0, 0], [756, 10, 256]] };
  const order = sortSectorsForLoad([farVisual, visual, nearGround, water, ground], spawn)
    .map((s) => s.id);
  assert.deepEqual(order, ['ground-cell--1-0', 'water-core', 'ground-cell-0-0',
    'city-cell--1-0', 'city-cell-2-0']);
  assert.equal(sectorLoadPriority(ground, spawn), 0);
});

test('distancia XZ e dado invalido nao quebram o gate', () => {
  assert.equal(distanceToBoundsXZ(spawn, ground.bounds), 0);
  assert.equal(distanceToBoundsXZ({ x: 10, z: 10 }, [[0, 0, 0], [5, 1, 5]]), Math.hypot(5, 5));
  assert.equal(distanceToBoundsXZ(spawn, null), Infinity);
  assert.equal(readinessAt(null, null, spawn).reason, 'no-ground-sector');
  assert.equal(readinessAt(sectors, null, null).ready, false);
});

test('player.feet array [x,y,z] avalia igual a {x,z} (bug groundReady)', () => {
  const loaded = new Set(['ground-cell--1-0', 'city-cell--1-0', 'water-core']);
  const feet = [spawn.x, 68.359228, spawn.z]; // formato real do snapshot
  const r = readinessAt(sectors, loaded, feet);
  assert.equal(r.ready, true);
  assert.equal(r.groundReady, true);
  assert.equal(r.reason, 'ready');
  assert.deepEqual(r.position, spawn);
  assert.deepEqual(r.requiredGround, ['ground-cell--1-0']);
  assert.equal(distanceToBoundsXZ(feet, ground.bounds), 0);
  assert.equal(sectorLoadPriority(ground, feet), 0);
  assert.deepEqual(normalizePositionXZ(feet), spawn);
  assert.deepEqual(normalizePositionXZ(spawn), spawn);
});

test('posicao invalida declara invalid-position, nao no-ground-sector', () => {
  const loaded = new Set(['ground-cell--1-0', 'city-cell--1-0', 'water-core']);
  for (const bad of [null, undefined, [], [NaN, 0, 0], { x: 'a', z: 1 }, 42]) {
    const r = readinessAt(sectors, loaded, bad);
    assert.equal(r.ready, false);
    assert.equal(r.groundReady, false);
    assert.equal(r.reason, 'invalid-position');
    assert.equal(r.position, null);
    assert.equal(normalizePositionXZ(bad), null);
  }
  // Fora do recorte com posicao valida continua no-ground-sector.
  assert.equal(readinessAt(sectors, loaded, [-800, 0, 84]).reason, 'no-ground-sector');
});

// --- onda 8: StreamingCity (loader falso, sem rede)
const tick = () => new Promise((r) => setImmediate(r));
const manifestoCidade = (setores, streaming = {}) => ({
  source: { file: 'fake.blend', sha256: 'x' }, release: 'fake',
  coordinates: { runtime: 'X,Z,-Y' },
  settings: { streaming: { load_radius_m: 160, unload_radius_m: 230, concurrency: 2, ...streaming } },
  sectors: setores,
});
const setorCidade = (id, x0, role = 'visual-cell') => ({ id, role, always_loaded: false,
  bounds: [[x0, 0, 0], [x0 + 100, 10, 100]] });
const cenaFake = () => ({ scene: new THREE.Group() });

test('onda8 bounds invertidos nao declaram distancia zero', () => {
  assert.equal(distanceToBoundsXZ({ x: 50, z: 50 }, [[100, 0, 0], [0, 1, 100]]), Infinity);
});
test('bounds/posicao absurdos nao fingem chao pronto no mapa inteiro', () => {
  const absurdo = { id: 'g-absurdo', role: 'ground-cell',
    bounds: [[-1e308, 0, -1e308], [1e308, 1, 1e308]] };
  assert.equal(distanceToBoundsXZ(spawn, absurdo.bounds), Infinity);
  const r = readinessAt([absurdo], new Set(['g-absurdo']), { x: 100000, z: -100000 });
  assert.equal(r.ready, false);
  assert.equal(r.groundReady, false);
  assert.equal(normalizePositionXZ({ x: 1e308, z: 0 }), null);
  assert.equal(readinessAt(sectors,
    new Set(['ground-cell--1-0', 'city-cell--1-0', 'water-core']),
    { x: 1e308, z: 0 }).reason, 'invalid-position');
  // Manifesto da cidade reprova o mesmo dado nomeado, e raio absurdo.
  assert.throws(() => new StreamingCity(manifestoCidade([absurdo])),
    /bounds inválidos/);
  assert.throws(() => new StreamingCity(manifestoCidade(
    [setorCidade('a', 0)], { unload_radius_m: 1e308 })), /raios de streaming inválidos/);
  // Teto exato segue válido.
  assert.deepEqual(normalizePositionXZ({ x: 50000, z: -50000 }), { x: 50000, z: -50000 });
});
test('posicao com getter hostil/mutante nao lanca nem troca o valor validado', () => {
  assert.equal(normalizePositionXZ({ get x() { throw new Error('boom'); }, z: 0 }), null);
  assert.equal(normalizePositionXZ({ x: 0, get z() { throw new Error('boom'); } }), null);
  const hostil = [0, 0, 0];
  Object.defineProperty(hostil, '0', { get() { throw new Error('boom'); } });
  assert.equal(normalizePositionXZ(hostil), null);
  // Mutante: valida 10, segunda leitura devolveria 1e308 — a
  // fotografia lida uma única vez é o valor publicado.
  let leituras = 0;
  const mutante = { get x() { return leituras++ === 0 ? 10 : 1e308; }, z: 20 };
  assert.deepEqual(normalizePositionXZ(mutante), { x: 10, z: 20 });
  assert.equal(leituras, 1);
  const r = readinessAt(sectors,
    new Set(['ground-cell--1-0', 'city-cell--1-0', 'water-core']),
    { get x() { throw new Error('boom'); }, z: 0 });
  assert.equal(r.ready, false);
  assert.equal(r.reason, 'invalid-position');
});
test("always_loaded 'false' nao vira residente exigido em todo ponto", () => {
  const longe = { id: 'v-longe', role: 'visual-cell', always_loaded: 'false',
    bounds: [[1000, 0, 1000], [1100, 10, 1100]] };
  assert.equal(isResidentSector(longe), false);
  assert.equal(isResidentSector(water), true);
  assert.equal(sectorLoadPriority(longe, spawn), 4);
  const r = readinessAt([ground, longe],
    new Set(['ground-cell--1-0']), spawn);
  assert.equal(r.ready, true);
  assert.deepEqual(r.requiredResident, []);
  // Manifesto da cidade reprova o dado coagido nomeado; booleano e
  // ausente seguem entrando.
  assert.throws(() => new StreamingCity(manifestoCidade([longe])),
    /always_loaded não-booleano/);
  assert.throws(() => new StreamingCity(manifestoCidade(
    [{ ...setorCidade('a', 0), always_loaded: 1 }])), /always_loaded não-booleano/);
  new StreamingCity(manifestoCidade([setorCidade('a', 0)])).dispose();
});
test('setor exigido sem id valido ou duplicado nunca declara pronto', () => {
  assert.equal(idSetorValido, idSetorValidoNucleo, 'SSOT: nucleo reexporta a regua do gate');
  const bounds = [[0, 0, 0], [100, 10, 100]];
  const pos = { x: 50, z: 50 };
  // loadedIds contendo o proprio valor invalido casava e dava ready.
  for (const id of [undefined, null, '', 1, true, {}]) {
    const r = readinessAt([{ id, role: 'ground-cell', bounds }], new Set([id]), pos);
    assert.equal(r.ready, false, 'id=' + String(id));
    assert.equal(r.groundReady, false, 'id=' + String(id));
    assert.deepEqual(r.missingGround, [id], 'id=' + String(id));
  }
  // Duplicado: uma carga nao satisfaz dois setores distintos, nem
  // quando o gemeo esta longe (a carga pode ser dele).
  const gemeo = { id: 'g', role: 'ground-cell', bounds };
  assert.equal(readinessAt([gemeo, { ...gemeo }], new Set(['g']), pos).ready, false);
  const longe = { id: 'g', role: 'visual-cell',
    bounds: [[1000, 0, 1000], [1100, 10, 1100]] };
  assert.equal(readinessAt([gemeo, longe], new Set(['g']), pos).ready, false);
  // Residente sem id idem, mesmo com o chao valido carregado.
  const residente = { role: 'visual-cell', always_loaded: true,
    bounds: [[1000, 0, 1000], [1100, 10, 1100]] };
  const r = readinessAt([gemeo, residente], new Set(['g', undefined]), pos);
  assert.equal(r.ready, false);
  assert.equal(r.residentReady, false);
  // Id texto unico segue pronto exato.
  assert.equal(readinessAt([gemeo], new Set(['g']), pos).ready, true);
});
test('byRole com role herdado do Object nao polui prototipo nem some setor', () => {
  const cidade = new StreamingCity(manifestoCidade([
    setorCidade('a', 0, '__proto__'), setorCidade('b', 200, 'constructor'),
    setorCidade('c', 400, 123), setorCidade('d', 600, 'ground-cell')]));
  const st = cidade.getStats({ x: 50, z: 50 });
  assert.equal(st.byRole['__proto__'].total, 1);
  assert.equal(st.byRole.constructor.total, 1);
  assert.equal(st.byRole['sem-papel'].total, 1);
  assert.equal(st.byRole['ground-cell'].total, 1);
  assert.equal({}.total, undefined);
  assert.equal(Object.prototype.total, undefined);
  cidade.dispose();
});
test('onda8 manifesto invalido reprova nomeado', () => {
  assert.throws(() => new StreamingCity(manifestoCidade([], { concurrency: 0 })),
    /concurrency inválida/);
  // Manifesto sem setor nenhum: initialize() resolvia e a cidade
  // vazia subia como se tivesse carregado — reprova nomeado, como
  // pacote vazio de ruas/costa/chão oficial. Um setor segue válido.
  assert.throws(() => new StreamingCity(manifestoCidade([])),
    /manifesto sem sectors/);
  assert.throws(() => new StreamingCity(manifestoCidade(null)),
    /manifesto sem sectors/);
  // Concurrency absurda alocava um worker por unidade no
  // initialize/ensureReadyAt (trava/OOM): mesmo teto do núcleo de
  // setores; o teto exato segue válido.
  assert.throws(() => new StreamingCity(manifestoCidade(
    [setorCidade('a', 0)], { concurrency: 1e9 })), /concurrency inválida/);
  assert.throws(() => new StreamingCity(manifestoCidade(
    [setorCidade('a', 0)], { concurrency: 257 })), /concurrency inválida/);
  new StreamingCity(manifestoCidade([setorCidade('a', 0)],
    { concurrency: 256 })).dispose();
  assert.throws(() => new StreamingCity(manifestoCidade(
    [setorCidade('a', 0), setorCidade('a', 200)])), /duplicado/);
  // Id não-texto: 1 e '1' (idem true/'true') são distintos no
  // Set/Map, mas colidem em chave de texto (scene.name/hooks) —
  // mesma régua idSetorValido de ruas/costa. Id texto segue válido.
  for (const idRuim of [1, true, {}, '']) {
    assert.throws(() => new StreamingCity(manifestoCidade(
      [setorCidade(idRuim, 0)])), /sem id ou duplicado/, 'id=' + String(idRuim));
  }
  assert.throws(() => new StreamingCity(manifestoCidade(
    [setorCidade(1, 0), setorCidade('1', 200)])), /sem id ou duplicado/);
  new StreamingCity(manifestoCidade([setorCidade('1', 0)])).dispose();
  assert.throws(() => new StreamingCity(manifestoCidade(
    [{ id: 'inv', role: 'visual-cell', bounds: [[100, 0, 0], [0, 1, 100]] }])),
    /bounds inválidos/);
  // Bounds são 3D: Y quebrado também reprova nomeado (quem lê o Y,
  // ex. caústicas no fundo, não decide sobre dado inválido); Y no
  // teto exato e ordenado segue válido.
  for (const bounds of [
    [[0, NaN, 0], [100, 10, 100]],
    [[0, 50, 0], [100, -50, 100]],
    [[0, -1e308, 0], [100, 1e308, 100]],
    [[0, '0', 0], [100, '10', 100]],
    [[0, , 0], [100, 10, 100]],
  ]) {
    assert.throws(() => new StreamingCity(manifestoCidade(
      [{ id: 'y', role: 'ground-cell', bounds }])),
      /bounds inválidos/, 'bounds=' + JSON.stringify(bounds));
  }
  new StreamingCity(manifestoCidade(
    [{ id: 'y-ok', role: 'ground-cell', bounds: [[0, -50000, 0], [100, 50000, 100]] }])).dispose();
  // Um GLB por setor: url repetida entre bounds distintos carregava a
  // geometria de um setor no lugar do outro e declarava pronto onde
  // o chão dele não está. A chave é o pathname normalizado, então
  // './' e percentual não escapam; urls distintas e setor sem url
  // (loader injetado) seguem válidos.
  const asset = (url) => ({ url, bytes: 10, sha256: 'a'.repeat(64) });
  const g0 = { ...setorCidade('ground-cell-0-0', 0, 'ground-cell'),
    ...asset('/world/releases/r/ground-cell-0-0.glb') };
  for (const urlGemea of ['/world/releases/r/ground-cell-0-0.glb',
      '/world/releases/r/./ground-cell-0-0.glb',
      '/world/releases/r/%67round-cell-0-0.glb']) {
    assert.throws(() => new StreamingCity(manifestoCidade([g0,
      { ...setorCidade('ground-cell-10-0', 1000, 'ground-cell'), ...asset(urlGemea) }])),
      /url duplicada ground-cell-10-0/, urlGemea);
  }
  new StreamingCity(manifestoCidade([g0,
    { ...setorCidade('ground-cell-10-0', 1000, 'ground-cell'),
      ...asset('/world/releases/r/ground-cell-10-0.glb') }])).dispose();
});
{
  // Manifesto fotografado no construtor: mutar id/bounds/raios/
  // concurrency depois da validação órfãva o setor residente
  // (loaded com id antigo, entrada nova fora do desejado, nunca
  // descarregava) e derrubava a prontidão com a cidade carregada.
  const entrada = setorCidade('g0', 0, 'ground-cell');
  const manifesto = manifestoCidade([entrada]);
  let cargas = 0, entradaVista = null;
  const cidade = new StreamingCity(manifesto, () => {}, {
    instancing: false,
    carregarSetor: async (entry) => {
      cargas++; entradaVista = entry; return cenaFake();
    },
  });
  await cidade.initialize({ x: 50, z: 50 });
  entrada.id = 'outro';
  entrada.bounds = [[10000, 0, 10000], [10100, 10, 10100]];
  manifesto.settings.streaming.load_radius_m = 0;
  manifesto.settings.streaming.unload_radius_m = 0;
  manifesto.settings.streaming.concurrency = 0;
  cidade.update({ x: 50, z: 50 });
  assert.equal(cidade.getStats({ x: 50, z: 50 }).ready, true);
  assert.deepEqual([...cidade.loaded.keys()], ['g0']);
  assert.deepEqual([...cidade.desired], ['g0']);
  assert.equal(cargas, 1);
  assert.ok(Object.isFrozen(entradaVista) &&
    Object.isFrozen(entradaVista.bounds) &&
    Object.isFrozen(entradaVista.bounds[0]));
  cidade.dispose();
  assert.equal(cidade.loaded.size, 0);
  // Getter mutante lido 1x, chave desconhecida hostil omitida e id
  // hostil reprova nomeado, sem vazar o erro cru.
  let leituras = 0;
  const mutante = { role: 'ground-cell',
    bounds: [[0, 0, 0], [100, 10, 100]] };
  Object.defineProperty(mutante, 'id', { enumerable: true,
    get() { leituras++; return leituras === 1 ? 'g1' : 'trocado'; } });
  Object.defineProperty(mutante, 'extra', { enumerable: true,
    get() { throw new Error('boom-extra'); } });
  const cidade2 = new StreamingCity(manifestoCidade([mutante]), () => {}, {
    instancing: false, carregarSetor: async () => cenaFake(),
  });
  await cidade2.initialize({ x: 50, z: 50 });
  assert.equal(leituras, 1);
  assert.deepEqual([...cidade2.loaded.keys()], ['g1']);
  assert.equal(cidade2.getStats({ x: 50, z: 50 }).ready, true);
  cidade2.dispose();
  const hostil = { role: 'ground-cell',
    bounds: [[0, 0, 0], [100, 10, 100]] };
  Object.defineProperty(hostil, 'id', { enumerable: true,
    get() { throw new Error('boom-id'); } });
  assert.throws(() => new StreamingCity(manifestoCidade([hostil])),
    /setor sem id ou duplicado null/);
  passed++; console.log(`ok ${passed} - manifesto mutado/hostil nao orfa setor residente`);
}
{
  // Concorrencia compartilhada: update ocupa 2 slots, ensureReadyAt de
  // outro ponto nao soma cargas por cima do teto.
  let ativos = 0, maxAtivos = 0;
  const setores = [setorCidade('g0', 0, 'ground-cell'),
    ...Array.from({ length: 5 }, (_, i) => setorCidade('v' + i, i * 20)),
    setorCidade('g1', 1000, 'ground-cell'), setorCidade('v9', 1000)];
  const cidade = new StreamingCity(manifestoCidade(setores), () => {}, {
    instancing: false,
    carregarSetor: async () => {
      ativos++; maxAtivos = Math.max(maxAtivos, ativos);
      await tick(); await tick(); ativos--; return cenaFake();
    },
  });
  cidade.update(new THREE.Vector3(50, 0, 50));
  await cidade.ensureReadyAt({ x: 1050, z: 50 });
  assert.ok(maxAtivos <= 2, 'maxAtivos=' + maxAtivos);
  assert.ok(cidade.loaded.has('g1') && cidade.loaded.has('v9'));
  cidade.dispose();
  passed++; console.log(`ok ${passed} - onda8 ensureReadyAt respeita o teto do update`);
}
{
  // Retry com backoff: falha transitoria nao vira buraco permanente.
  let agora = 0, tentativas = 0;
  const cidade = new StreamingCity(
    manifestoCidade([setorCidade('g0', 0, 'ground-cell')]), () => {}, {
      instancing: false, agora: () => agora,
      carregarSetor: async () => {
        tentativas++;
        if (tentativas === 1) throw new Error('HTTP 503 transitorio');
        return cenaFake();
      },
    });
  const erroOriginal = console.error; console.error = () => {};
  try {
    cidade.update(new THREE.Vector3(50, 0, 50)); await tick(); await tick();
    assert.equal(tentativas, 1);
    cidade.update(new THREE.Vector3(50, 0, 50)); await tick();
    assert.equal(tentativas, 1, 'backoff segura a retentativa');
    agora += 2000;
    cidade.update(new THREE.Vector3(50, 0, 50)); await tick(); await tick();
    assert.equal(tentativas, 2, 'apos o backoff tenta de novo');
    assert.ok(cidade.loaded.has('g0'));
  } finally { console.error = erroOriginal; }
  cidade.dispose();
  passed++; console.log(`ok ${passed} - onda8 falha transitoria retenta com backoff`);
}
{
  // Dispose acorda quem espera slot e update pos-dispose nao carrega.
  let cargas = 0;
  const setores = Array.from({ length: 4 }, (_, i) => setorCidade('s' + i, i * 20));
  const cidade = new StreamingCity(manifestoCidade(setores), () => {}, {
    instancing: false,
    carregarSetor: async () => { cargas++; await tick(); await tick(); return cenaFake(); },
  });
  const inicializando = cidade.initialize(new THREE.Vector3(50, 0, 50));
  await tick();
  cidade.dispose();
  await inicializando; // nao pendura
  const cargasAposDispose = cargas;
  cidade.update(new THREE.Vector3(50, 0, 50)); await tick();
  assert.equal(cargas, cargasAposDispose, 'update pos-dispose nao busca setor');
  passed++; console.log(`ok ${passed} - onda8 dispose acorda fila e update nao ressuscita`);
}

{
  // Críticos novos: replay parcial com rollback + timeout inválido +
  // gate com entradas malformadas sem lançar.
  const setores = [setorCidade('g0', 0, 'ground-cell'), setorCidade('v0', 0)];
  const cidade = new StreamingCity(manifestoCidade(setores), () => {}, {
    instancing: false, carregarSetor: async () => cenaFake(),
  });
  await cidade.initialize(new THREE.Vector3(50, 0, 50));
  const eventos = [];
  assert.throws(() => cidade.setSectorHooks({
    onLoaded: (e) => { eventos.push('entra:' + e.id);
      if (e.id === 'v0') throw new Error('replay v0'); },
    onUnloaded: (e) => eventos.push('sai:' + e.id),
  }), /replay v0/);
  assert.equal(eventos.join(), 'entra:g0,entra:v0,sai:v0,sai:g0',
    'replay parcial da cidade faz rollback: ' + eventos);
  assert.equal(cidade.sectorHooks, null, 'hook que falhou não fica registrado');
  await assert.rejects(
    () => cidade.ensureReadyAt({ x: 50, z: 50 }, { timeoutMs: 0 }),
    /timeoutMs inválido/);
  // Overflow do setTimeout (>= 2^31 vira ~1 ms): inválido nomeado.
  await assert.rejects(
    () => cidade.ensureReadyAt({ x: 50, z: 50 }, { timeoutMs: 2 ** 31 }),
    /timeoutMs inválido/);
  assert.equal(readinessAt([null, ...sectors], 42, { x: 50, z: 50 }).ready, false);
  assert.deepEqual(sortSectorsForLoad(null, spawn), []);
  cidade.dispose();
  passed++; console.log(`ok ${passed} - críticos replay/timeout/gate malformado`);
}

{
  // incluirRaioCarga coagido: 'false' truthy carregava o raio
  // inteiro na cidade; só true de verdade liga (régua do restore).
  const setores = [setorCidade('g0', 0, 'ground-cell'), setorCidade('v-perto', 150)];
  const cidade = new StreamingCity(manifestoCidade(setores), () => {}, {
    instancing: false, carregarSetor: async () => cenaFake(),
  });
  const ids = await cidade.ensureReadyAt({ x: 50, z: 50 }, { incluirRaioCarga: 'false' });
  assert.deepEqual([...ids], ['g0']);
  assert.equal(cidade.loaded.has('v-perto'), false);
  cidade.dispose();
  const cidade2 = new StreamingCity(manifestoCidade(setores), () => {}, {
    instancing: false, carregarSetor: async () => cenaFake(),
  });
  const ids2 = await cidade2.ensureReadyAt({ x: 50, z: 50 }, { incluirRaioCarga: true });
  assert.deepEqual([...ids2].sort(), ['g0', 'v-perto'], 'true segue incluindo o raio');
  cidade2.dispose();
  passed++; console.log(`ok ${passed} - incluirRaioCarga 'false' não liga o raio na cidade`);
}

{
  // onProgress que lança (HUD/boot) não derruba carga pronta:
  // initialize/ensureReadyAt resolviam rejeitando com a cidade
  // residente e update lançava dentro do loop do main. Erro de
  // observação é coletado em hookErrors (régua C8 dos hooks).
  const setores = [setorCidade('g0', 0, 'ground-cell')];
  const opcoes = { instancing: false, carregarSetor: async () => cenaFake() };
  const hudQuebrado = () => { throw new Error('hud quebrou'); };
  const cidade = new StreamingCity(manifestoCidade(setores), hudQuebrado, opcoes);
  await cidade.initialize({ x: 50, z: 50 });
  assert.equal(cidade.isReadyAt({ x: 50, z: 50 }), true,
    'initialize resolve com a cidade pronta apesar do onProgress');
  cidade.update({ x: 50, z: 50 }); // não lança no loop
  assert.ok(cidade.hookErrors.some((e) => e.fase === 'onProgress'),
    'erro do onProgress declarado em hookErrors');
  cidade.dispose();
  const cidade2 = new StreamingCity(manifestoCidade(setores), hudQuebrado, opcoes);
  const ids = await cidade2.ensureReadyAt({ x: 50, z: 50 });
  assert.deepEqual([...ids], ['g0'], 'ensureReadyAt não declara setor falhado');
  assert.equal(cidade2.isReadyAt({ x: 50, z: 50 }), true);
  cidade2.dispose();
  // onProgress são segue recebendo stats.
  let chamadas = 0;
  const cidade3 = new StreamingCity(manifestoCidade(setores),
    () => { chamadas++; }, opcoes);
  await cidade3.initialize({ x: 50, z: 50 });
  assert.ok(chamadas > 0, 'onProgress válido segue notificado');
  cidade3.dispose();
  passed++; console.log(`ok ${passed} - onProgress que lança não derruba cidade pronta`);
}

{
  // Valor lançado ilegível do carregarSetor/onProgress: error.message
  // lançava dentro do catch — backoff não registrava, ensureReadyAt
  // rejeitava cru (sem nomear o setor) e o hook de observação derrubava
  // a cidade pronta. Régua mensagemDeErro (erroCore, SSOT).
  const ilegiveis = [Object.create(null),
    Object.defineProperty({}, 'message', { get() { throw new Error('getter'); } })];
  for (const lancado of ilegiveis) {
    const cidade = new StreamingCity(
      manifestoCidade([setorCidade('g0', 0, 'ground-cell')]), () => {}, {
        instancing: false,
        carregarSetor: async () => { throw lancado; },
      });
    await assert.rejects(() => cidade.ensureReadyAt({ x: 50, z: 50 }),
      /setor\(es\) falharam: g0 \(erro sem mensagem/);
    assert.match(cidade.errors.get('g0'), /erro sem mensagem/);
    assert.equal(cidade.errorState.get('g0')?.tentativas, 1,
      'backoff registrado mesmo com throw ilegível');
    cidade.dispose();
  }
  const cidade = new StreamingCity(
    manifestoCidade([setorCidade('g0', 0, 'ground-cell')]),
    () => { throw ilegiveis[0]; },
    { instancing: false, carregarSetor: async () => cenaFake() });
  await cidade.initialize({ x: 50, z: 50 });
  assert.equal(cidade.isReadyAt({ x: 50, z: 50 }), true);
  assert.ok(cidade.hookErrors.some((e) => e.fase === 'onProgress' &&
    /erro sem mensagem/.test(e.erro)),
    'onProgress ilegível coletado em hookErrors');
  cidade.dispose();
  passed++; console.log(`ok ${passed} - throw ilegível não derruba streaming da cidade`);
}

{
  // Booleanos coagidos na cidade oficial: overview:'false' (truthy)
  // desejava/carregava a cidade inteira e nunca descarregava;
  // instancing:'false' ligava o merge declarado desligado. Regua:
  // overview so true de verdade; instancing padrao-ligado so omitido
  // ou true.
  const setores = [setorCidade('perto', 0), setorCidade('longe', 5000)];
  for (const instancing of ['false', 1, [], null, false]) {
    const c = new StreamingCity(manifestoCidade(setores), () => {},
      { instancing, carregarSetor: async () => cenaFake() });
    assert.equal(c.instancingEnabled, false, 'instancing=' + String(instancing));
    c.dispose();
  }
  for (const opcoes of [{}, { instancing: true }]) {
    const c = new StreamingCity(manifestoCidade(setores), () => {},
      { ...opcoes, carregarSetor: async () => cenaFake() });
    assert.equal(c.instancingEnabled, true, 'omitido/true segue ligado');
    c.dispose();
  }
  const cidade = new StreamingCity(manifestoCidade(setores), () => {},
    { instancing: false, carregarSetor: async () => cenaFake() });
  cidade.update({ x: 50, z: 50 }, 'false');
  await tick(); await tick();
  assert.equal(cidade.overview, false);
  assert.deepEqual([...cidade.desired], ['perto'],
    "overview 'false' nao deseja setor distante");
  assert.equal(cidade.loaded.has('longe'), false);
  cidade.update({ x: 50, z: 50 }, true);
  await tick(); await tick();
  assert.equal(cidade.loaded.has('longe'), true,
    'overview true segue desejando a cidade inteira');
  cidade.update({ x: 50, z: 50 }, 'false');
  assert.equal(cidade.loaded.has('longe'), false,
    "voltar com 'false' descarrega o distante");
  cidade.dispose();
  passed++; console.log(`ok ${passed} - overview/instancing coagidos nao ligam cidade inteira/merge`);
}

{
  // Restore: update do interesse antigo (que segue rodando durante a
  // espera) não cancela a carga forçada do destino nem descarrega o
  // setor já residente enquanto os outros controladores esperam —
  // mesma proteção forcarPendente do núcleo de setores, que a cidade
  // não tinha: ensureReadyAt rejeitava "não pronto (ground-missing)".
  let agora = 0, liberar;
  const portao = new Promise((r) => { liberar = r; });
  const setores = [setorCidade('g0', 0, 'ground-cell'),
    setorCidade('g1', 1000, 'ground-cell')];
  const cidade = new StreamingCity(manifestoCidade(setores), () => {}, {
    instancing: false, agora: () => agora,
    carregarSetor: async (e) => { if (e.id === 'g1') await portao; return cenaFake(); },
  });
  cidade.update({ x: 50, z: 50 }); await tick(); await tick();
  const espera = cidade.ensureReadyAt({ x: 1050, z: 50 });
  await tick();
  cidade.update({ x: 50, z: 50 }); // câmera ainda no ponto antigo
  liberar();
  assert.deepEqual([...await espera], ['g1'],
    'update longe não cancela ensureReadyAt forçado da cidade');
  cidade.update({ x: 50, z: 50 });
  assert.equal(cidade.loaded.has('g1'), true,
    'residente forçado sobrevive ao update longe na graça de permanência');
  agora += STREAMING_PADRAO.permanenciaMinimaMs + 1;
  cidade.update({ x: 50, z: 50 });
  assert.equal(cidade.loaded.has('g1'), false,
    'graça expirada longe descarrega (sem setor pinado para sempre)');
  assert.equal(cidade.loaded.has('g0'), true, 'setor do interesse segue residente');
  // Chegou ao destino e saiu: regra normal volta a valer na hora.
  await cidade.ensureReadyAt({ x: 1050, z: 50 });
  cidade.update({ x: 1050, z: 50 });
  cidade.update({ x: 50, z: 50 });
  assert.equal(cidade.loaded.has('g1'), false,
    'interesse chegou e saiu: descarga normal sem esperar a graça');
  cidade.dispose();
  passed++; console.log(`ok ${passed} - update longe não cancela/descarrega destino forçado da cidade`);
}

test('getter hostil/mutante em bounds/role/id/opcoes nao lanca nem troca o validado', () => {
  // Bounds mutante: validava minX=0 e calculava com 100000 (distancia
  // 100000 p/ ponto dentro do setor); fotografia le 1x e usa o validado.
  let leituras = 0;
  const min = [0, 0, 0];
  Object.defineProperty(min, '0', { get() { return leituras++ === 0 ? 0 : 100000; } });
  assert.equal(distanceToBoundsXZ({ x: 0, z: 0 }, [min, [10, 0, 10]]), 0);
  assert.equal(leituras, 1);
  const hostil = [[0, 0, 0], [10, 0, 10]];
  Object.defineProperty(hostil[0], '0', { get() { throw new Error('boom'); } });
  assert.equal(distanceToBoundsXZ({ x: 0, z: 0 }, hostil), Infinity);
  // Role hostil: nao e chao provado, gate reprova nomeado sem lancar.
  const semRole = { id: 'a', bounds: [[0, 0, 0], [10, 0, 10]],
    get role() { throw new Error('boom'); } };
  assert.equal(isGroundSector(semRole), false);
  assert.equal(readinessAt([semRole], new Set(['a']), { x: 1, z: 1 }).reason,
    'no-ground-sector');
  // Id mutante: lido 1x; o id conferido e o id exigido/carregado.
  let leiturasId = 0;
  const mutante = { role: 'ground-cell', bounds: [[0, 0, 0], [10, 0, 10]],
    get id() { return leiturasId++ === 0 ? 'a' : 'b'; } };
  const r = readinessAt([mutante], new Set(['a']), { x: 1, z: 1 });
  assert.equal(r.ready, true);
  assert.deepEqual(r.requiredGround, ['a']);
  assert.equal(leiturasId, 1);
  // Id ilegivel: fail-closed com null publico (sem Symbol no snapshot).
  const semId = { role: 'ground-cell', bounds: [[0, 0, 0], [10, 0, 10]],
    get id() { throw new Error('boom'); } };
  const r2 = readinessAt([semId], new Set(), { x: 1, z: 1 });
  assert.equal(r2.ready, false);
  assert.deepEqual(r2.missingGround, [null]);
  // Opcoes hostis nao derrubam o gate.
  assert.equal(readinessAt([ground], new Set(['ground-cell--1-0']), spawn,
    { get pendingIds() { throw new Error('boom'); } }).ready, true);
  // Ordenacao com id mutante nao inverte a fila relendo a chave.
  let leiturasOrdem = 0;
  const perto = { role: 'visual-cell', bounds: [[0, 0, 0], [10, 0, 10]],
    get id() { return leiturasOrdem++ === 0 ? 'perto' : 'zzz'; } };
  const longe = { id: 'longe', role: 'visual-cell', bounds: [[100, 0, 0], [110, 0, 10]] };
  assert.equal(sortSectorsForLoad([longe, perto], { x: 1, z: 1 })[0], perto);
});

{
  // ensureReadyAt da cidade relia posição/opções crus: posição
  // mutante validava x=50 e exigia/carregava o setor de x=1050
  // (restore pronto no ponto errado), getter hostil derrubava com o
  // erro cru e opções null lançavam TypeError — régua do núcleo de
  // setores (fotografia normalizePositionXZ + campo protegido).
  const setores = [setorCidade('g0', 0, 'ground-cell'),
    setorCidade('g1', 1000, 'ground-cell')];
  const opcoes = { instancing: false, carregarSetor: async () => cenaFake() };
  const cidade = new StreamingCity(manifestoCidade(setores), () => {}, opcoes);
  let leituras = 0;
  const mutante = { get x() { return leituras++ === 0 ? 50 : 1050; }, z: 50 };
  assert.deepEqual([...await cidade.ensureReadyAt(mutante, null)], ['g0'],
    'mutante prepara o setor do ponto validado; opções null = padrão');
  assert.equal(leituras, 1, 'posição lida uma única vez');
  assert.equal(cidade.loaded.has('g1'), false);
  await assert.rejects(
    () => cidade.ensureReadyAt({ get x() { throw new Error('boom'); }, z: 50 }),
    /posição inválida/, 'getter hostil reprova nomeado, sem vazar o boom');
  await assert.rejects(() => cidade.ensureReadyAt({ x: 1e308, z: 50 }),
    /posição inválida/, 'absurda é posição inválida, não sem ground-cell');
  cidade.dispose();
  const cidade2 = new StreamingCity(manifestoCidade(setores), () => {}, opcoes);
  assert.deepEqual([...await cidade2.ensureReadyAt({ x: 50, z: 50 }, {
    get timeoutMs() { throw new Error('boom'); },
    get incluirRaioCarga() { throw new Error('boom'); },
  })], ['g0'], 'opção hostil vale o padrão declarado do campo');
  // Timeout explícito inválido segue reprovando nomeado.
  await assert.rejects(
    () => cidade2.ensureReadyAt({ x: 50, z: 50 }, { timeoutMs: 0 }),
    /timeoutMs inválido/);
  cidade2.dispose();
  passed++; console.log(`ok ${passed} - ensureReadyAt da cidade fotografa posição/opções`);
}

test('lista de setores/ids revogada ou gigante nao lanca nem itera buraco', () => {
  // Array.isArray cru fora de try lancava o erro cru com lista
  // revogada, e lista esparsa de milhoes iterava buraco a buraco a
  // cada chamada do gate (sort gerava uma entrada por buraco).
  const revogada = Proxy.revocable([], {});
  revogada.revoke();
  assert.equal(readinessAt(revogada.proxy, new Set(), spawn).reason,
    'no-ground-sector');
  assert.deepEqual(sortSectorsForLoad(revogada.proxy, spawn), []);
  // Acima do teto vale ilegivel inteira, nunca truncar fingindo
  // manifesto completo: o ground sao no indice 0 nao prova chao.
  const gigante = new Array(SETORES_STREAMING_MAX + 1);
  gigante[0] = ground;
  assert.equal(readinessAt(gigante, new Set(['ground-cell--1-0']), spawn)
    .reason, 'no-ground-sector');
  assert.deepEqual(sortSectorsForLoad(gigante, spawn), []);
  // Ids carregados acima do teto idem: vazio declarado, faltante
  // nomeado em vez de copiar milhoes de buracos p/ Set.
  const loadedGigante = new Array(SETORES_STREAMING_MAX + 1);
  loadedGigante[0] = 'ground-cell--1-0';
  const r = readinessAt([ground], loadedGigante, spawn);
  assert.equal(r.ready, false);
  assert.deepEqual(r.missingGround, ['ground-cell--1-0']);
  // Sao segue exato.
  assert.equal(readinessAt(sectors,
    new Set(['ground-cell--1-0', 'water-core', 'city-cell--1-0']),
    spawn).ready, true);
});

console.log(`\n${passed}/${passed} testes verdes`);
