// Teste do campo de distância da coastline (node scripts/test-distancia-coastline.mjs)
import assert from 'node:assert/strict';
import {
  createCoastlineDistance, extractCoastlineSegments, validateCoastlineDistance,
  CANDIDATE_COASTLINE_DISTANCE,
} from '../src/distancia-coastline-core.mjs';
import { ambientWaterMix } from '../src/som-agua-core.mjs';
import { createCoastField, sampleCoastField } from '../src/campo-costa-core.mjs';

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`ok ${passed} - ${name}`); };
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

// Coastline reta runtime: segmento x=0, z de -50..50 (margem a oeste).
const reta = createCoastlineDistance([[[0, -50], [0, 50]]]);

check('candidato válido e approved:false', () => {
  assert.equal(validateCoastlineDistance(CANDIDATE_COASTLINE_DISTANCE).ok, true);
  // Regressão: alcance absurdo declarava audível margem a quilômetros.
  assert.equal(validateCoastlineDistance(
    { ...CANDIDATE_COASTLINE_DISTANCE, audibleDistanceM: 1e308 }).ok, false);
  assert.equal(reta.approved, false);
  assert.equal(reta.ok, true);
  assert.equal(reta.segmentCount, 1);
});

check('distância perpendicular exata + nearest', () => {
  const d = reta.distanceAt(30, 10);
  near(d.distanceM, 30);
  near(d.nearest.x, 0); near(d.nearest.z, 10);
  assert.equal(d.audible, true);
  // Regressão: retorno/snapshot vazavam o estado interno por
  // referência — mutar o devolvido falsificava o snapshot
  // declarado (distanceM/nearest) sem consulta nova.
  d.distanceM = 9999; d.nearest.x = 9999;
  near(reta.snapshot.distanceM, 30);
  near(reta.snapshot.nearest.x, 0);
  const snap = reta.snapshot;
  snap.nearest.z = 7777;
  near(reta.snapshot.nearest.z, 10);
});

check('além da ponta clampa no endpoint', () => {
  const d = reta.distanceAt(30, 90);
  near(d.distanceM, 50); // hypot(30,40)
  near(d.nearest.z, 50);
  near(d.segmentT, 1);
});

check('bearing relativo: frente=0, direita>0, esquerda<0, atrás=±pi', () => {
  // Jogador em (30,0), margem a oeste (-x). Olhando p/ -x: frente.
  near(reta.distanceAt(30, 0, { cameraForward: { x: -1, z: 0 } }).bearingRad, 0);
  // Olhando p/ -z (norte three): oeste fica à esquerda.
  assert.ok(reta.distanceAt(30, 0, { cameraForward: { x: 0, z: -1 } }).bearingRad < -1.5);
  // Olhando p/ +z: oeste fica à direita.
  assert.ok(reta.distanceAt(30, 0, { cameraForward: { x: 0, z: 1 } }).bearingRad > 1.5);
  // Olhando p/ +x (de costas p/ margem): |bearing| ~ pi, pan ~0.
  const tras = reta.distanceAt(30, 0, { cameraForward: { x: 1, z: 0 } });
  near(Math.abs(tras.bearingRad), Math.PI, 1e-9);
});

check('sem forward não inventa lado: bearingRad null, world presente', () => {
  const d = reta.distanceAt(30, 0);
  assert.equal(d.bearingRad, null);
  near(d.worldBearingRad, Math.atan2(-30, 0));
});

check('foundation blender: city.coastline [x,y] -> runtime (x,-y)', () => {
  const doc = {
    coordinate_space: 'blender_world_meters', status: 'foundation_candidate',
    city: { coastline: [[-100, 20], [-100, -80]] },
  };
  const campo = createCoastlineDistance(doc);
  assert.equal(campo.source, 'city.coastline');
  assert.equal(campo.coordinateSpace, 'blender');
  // Runtime: x=-100, z de -20..80. Ponto (-70,0) está a 30 m.
  const d = campo.distanceAt(-70, 0);
  near(d.distanceM, 30); near(d.nearest.x, -100); near(d.nearest.z, 0);
});

check('foundation real: itens {id,points,tags} em 4 runs', () => {
  const doc = {
    schema: 'bay-of-all-saints/foundation-runtime-v1',
    coordinate_space: 'blender_world_meters', status: 'foundation_candidate',
    city: { coastline: [
      { id: 'way:1:0', tags: { natural: 'coastline' }, points: [[-356, -95], [-355, -102]] },
      { id: 'way:2:0', tags: { natural: 'coastline' }, points: [[-181, 63], [-356, -95]] },
    ] },
  };
  const campo = createCoastlineDistance(doc);
  assert.equal(campo.segmentCount, 2);
  assert.equal(campo.polylineCount, 2);
  // Runtime: (-356,95)..(-355,102) e (-181,-63)..(-356,95)
  near(campo.distanceAt(-326, 98).distanceM, 22.33, 0.01);
});

check('water-polygon-v1 runtime fecha o anel', () => {
  const doc = {
    schema: 'boas/water-polygon-v1', approved: false,
    water_polygons: [[[0, 0], [100, 0], [100, 100], [0, 100]]],
  };
  const campo = createCoastlineDistance(doc);
  assert.equal(campo.segmentCount, 4); // inclui fechamento
  near(campo.distanceAt(50, -10).distanceM, 10);
  near(campo.distanceAt(50, 50).distanceM, 50); // centro: sem sinal
});

check('GeoJSON Polygon e LineString', () => {
  const poly = createCoastlineDistance({
    type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 0]]],
  });
  assert.equal(poly.ok, true);
  near(poly.distanceAt(5, -3).distanceM, 3);
  const line = createCoastlineDistance({
    type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [0, 40]] },
  });
  near(line.distanceAt(12, 20).distanceM, 12);
});

check('sem dado / degenerado: ok=false, distanceAt null (silêncio)', () => {
  for (const doc of [null, {}, { city: {} }, [[[1, 1], [1, 1]]], [[[NaN, 0], [1, 1]]]]) {
    const campo = createCoastlineDistance(doc);
    assert.equal(campo.ok, false);
    assert.equal(campo.distanceAt(0, 0), null);
    assert.equal(campo.snapshot.distanceM, null);
  }
  assert.equal(reta.distanceAt(NaN, 0), null);
});

check('BVH = força bruta em coastline ondulada (determinístico)', () => {
  const pts = [];
  for (let i = 0; i <= 200; i += 1) pts.push([Math.sin(i * 0.35) * 60, i * 7 - 700]);
  const campo = createCoastlineDistance([pts]);
  assert.equal(campo.segmentCount, 200);
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let k = 0; k < 300; k += 1) {
    const x = rnd() * 500 - 250;
    const z = rnd() * 1600 - 800;
    let brute = Infinity;
    for (const s of campo.segments) {
      const dx = s.bx - s.ax; const dz = s.bz - s.az;
      const t = Math.min(1, Math.max(0, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz)));
      brute = Math.min(brute, Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t)));
    }
    near(campo.distanceAt(x, z).distanceM, brute, 1e-9);
  }
});

check('extração nomeia fonte e conta pulados', () => {
  const ex = extractCoastlineSegments({ coastline: [[[0, 0], [0, 0], [10, 0], [null, 5]]] });
  assert.equal(ex.source, 'coastline');
  assert.equal(ex.segments.length, 1);
  assert.ok(ex.skipped >= 2);
});

check('integração som: a pé perto da margem soa, longe some', () => {
  const perto = reta.distanceAt(20, 0, { cameraForward: { x: 0, z: 1 } });
  const mixPerto = ambientWaterMix({
    distanceToWaterM: perto.distanceM, shoreBearingRad: perto.bearingRad, mode: 'A PÉ',
  });
  assert.equal(mixPerto.source, 'distance');
  assert.ok(mixPerto.shore > 0.2, `shore=${mixPerto.shore}`);
  assert.ok(mixPerto.pan > 0.5, `pan=${mixPerto.pan}`); // margem à direita
  const longe = reta.distanceAt(300, 0);
  const mixLonge = ambientWaterMix({ distanceToWaterM: longe.distanceM, mode: 'A PÉ' });
  assert.equal(mixLonge.proximity, 0);
  assert.equal(mixLonge.shore, 0);
  assert.equal(longe.audible, false);
});

check('ponto absurdo do dado não envenena margem nem campo-costa', () => {
  // Regressão: [1e308,0] no fim da polilinha inventava segmento até o
  // infinito e o campo assado destes segmentos lia shoreDist/depth
  // nos tetos na margem real (texel ~2e305 m).
  const doc = { city: { coastline: [[[0, 100], [0, -100], [1e308, 0], { x: 0, z: -1e308 }]] } };
  const campo = createCoastlineDistance(doc);
  assert.equal(campo.segmentCount, 1);
  assert.ok(campo.skipped >= 2);
  near(campo.distanceAt(5, 0).distanceM, 5);
  const f = createCoastField(campo.segments, { depthAt: () => 0.2 });
  assert.ok(f.texelM.x < 10 && f.texelM.z < 10, `texel=${JSON.stringify(f.texelM)}`);
  const amostra = sampleCoastField(f, 2, 0);
  assert.ok(amostra.shoreDistM < 5, `shoreDist=${amostra.shoreDistM}`);
  assert.ok(amostra.depthM < 1, `depth=${amostra.depthM}`);
  // Coordenada de cidade (km) segue válida: teto é sanidade, não recorte.
  assert.equal(createCoastlineDistance([[[0, -5000], [0, 5000]]]).segmentCount, 1);
  // Ponto ilegível no MEIO quebra a polilinha: só pular ligava os
  // vizinhos (100,-10)->(100,10) com margem inventada na lacuna.
  const lacuna = createCoastlineDistance(
    { coastline: [[[0, -100], [100, -10], [1e308, 0], [100, 10], [0, 100]]] });
  assert.equal(lacuna.segmentCount, 2);
  near(lacuna.distanceAt(95, 0).distanceM, Math.hypot(5, 10));
  // Anel com lacuna não fecha por cima do trecho que falta.
  const anel = createCoastlineDistance({
    type: 'Polygon',
    coordinates: [[[0, 0], [100, 0], [null, 50], [100, 100], [0, 100]]],
  });
  assert.equal(anel.segmentCount, 2);
});

check('consulta absurda é silêncio; forward absurdo não colapsa o bearing', () => {
  // Regressão: distanceAt(1e308, 0) devolvia distanceM Infinity com
  // bearing inventado; forward [1.5e308, 1.5e308] zerava a direção
  // normalizada e o bearing virava 0 (pan no centro).
  assert.equal(reta.distanceAt(1e308, 0), null);
  assert.equal(reta.distanceAt(0, -50001), null);
  assert.equal(reta.snapshot.distanceM, null);
  // Teto exato segue medindo (sanidade, não recorte da cidade).
  near(reta.distanceAt(50000, 0).distanceM, 50000);
  const absurdo = reta.distanceAt(30, 0,
    { cameraForward: { x: 1.5e308, z: 1.5e308 } });
  const unitario = reta.distanceAt(30, 0,
    { cameraForward: { x: Math.SQRT1_2, z: Math.SQRT1_2 } });
  near(absurdo.bearingRad, unitario.bearingRad, 1e-12);
  assert.ok(Math.abs(absurdo.bearingRad) > 2);
});

check('coastline densa e aninhamento absurdo não estouram a pilha', () => {
  // Regressão: bounds do BVH via Math.min(...lista) lançava
  // RangeError com ~150 mil segmentos (coastline densa do dado) e
  // collectPolylines recursivo idem com aninhamento absurdo — os
  // dois derrubavam a criação do campo em vez de medir/silenciar.
  const pts = [];
  for (let i = 0; i <= 200000; i += 1) pts.push([i * 0.2, i % 10]);
  const densa = createCoastlineDistance({ coastline: pts });
  assert.equal(densa.ok, true);
  assert.equal(densa.segmentCount, 200000);
  near(densa.distanceAt(10, 0).distanceM, 0);
  let fundo = [0, 0];
  for (let i = 0; i < 30000; i += 1) fundo = [fundo];
  const absurda = createCoastlineDistance({ coastline: fundo });
  assert.equal(absurda.ok, false);
  assert.equal(absurda.distanceAt(0, 0), null);
});


check('opcoes null caem no padrao declarado, sem lancar', () => {
  assert.deepEqual(extractCoastlineSegments(null, null).segments, []);
  const campo = createCoastlineDistance(null, null);
  assert.equal(campo.ok, false);
  assert.equal(campo.distanceAt(0, 0, null), null);
  assert.equal(reta.distanceAt(5, 0, null).distanceM, 5);
});

check('espaço declarado ancorado: runtime que menciona Blender não espelha', () => {
  // Regressão: substring solta classificava a declaração runtime
  // real do repo como blender e convertia (x,-y) dado já em XZ —
  // margem espelhada p/ som/campo-costa/espuma. Objeto coagido
  // inventava o espaço e null-proto lançava no String(...).
  const linha = [[[0, 10], [100, 10]]];
  for (const coordinate_space of [
    'runtime X, Y altura, Z = -Y Blender (metros)',
    'runtime X, Z (= -Y Blender)', 'runtime_xz', 'X,Z,-Y',
    Object.create(null), { toString: () => 'blender_world_meters' },
  ]) {
    const r = extractCoastlineSegments({ coordinate_space, coastline: linha });
    assert.equal(r.coordinateSpace, 'runtime', String(coordinate_space?.toString?.()));
    assert.equal(r.segments[0].az, 10);
  }
  const blender = extractCoastlineSegments(
    { coordinate_space: 'blender_world_meters', coastline: linha });
  assert.equal(blender.coordinateSpace, 'blender');
  assert.equal(blender.segments[0].az, -10);
});

check('fronteira hostil/mutante degrada sem lançar nem reabrir o teto', () => {
  // Regressão: getter hostil em schema/config/opcoes/cameraForward
  // lançava o erro cru no boot/update do som, e config mutante
  // validava audibleDistanceM 90 e declarava audível margem a 5 km.
  assert.equal(validateCoastlineDistance(
    { get schema() { throw new Error('boom'); } }).ok, false);
  const hostil = createCoastlineDistance(
    { get coastline() { throw new Error('boom'); } },
    { get config() { throw new Error('boom'); } });
  assert.equal(hostil.ok, false);
  assert.equal(hostil.distanceAt(0, 0), null);
  const semForward = reta.distanceAt(30, 0,
    { cameraForward: { get x() { throw new Error('boom'); }, z: 0 } });
  assert.equal(semForward.distanceM, 30);
  assert.equal(semForward.bearingRad, null);
  assert.equal(reta.distanceAt(30, 0,
    { get cameraForward() { throw new Error('boom'); } }).bearingRad, null);
  let leituras = 0;
  const mutante = createCoastlineDistance([[[0, -50], [0, 50]]], {
    config: {
      schema: CANDIDATE_COASTLINE_DISTANCE.schema,
      approved: false,
      get audibleDistanceM() { leituras += 1; return leituras === 1 ? 90 : 1e308; },
    },
  });
  assert.equal(mutante.distanceAt(5000, 0).audible, false);
  assert.equal(mutante.distanceAt(30, 0).audible, true);
  assert.equal(leituras, 1);
});

check('dado hostil dentro da polilinha degrada sem lançar', () => {
  // Regressão: collectPolylines lia o dado cru por dentro — getter
  // hostil em type/coordinates/points/segments/ponto e proxy
  // revogado lançavam o erro cru na criação do campo, e lista
  // esparsa com length absurdo travava a coleta.
  const boom = () => { throw new Error('boom'); };
  const revogado = () => {
    const r = Proxy.revocable({}, {});
    r.revoke();
    return r.proxy;
  };
  for (const coastline of [
    Object.defineProperty({}, 'type', { get: boom }),
    { type: 'LineString', get coordinates() { throw new Error('boom'); } },
    Object.defineProperty({}, 'points', { get: boom }),
    Object.defineProperty({}, 'segments', { get: boom }),
    { segments: [Object.defineProperty({}, 'a', { get: boom })] },
    revogado(),
    Object.assign(new Array(50_000_000), { 0: [0, 0], 1: [10, 0] }),
  ]) {
    const campo = createCoastlineDistance({ coastline });
    assert.equal(campo.ok, false);
    assert.equal(campo.distanceAt(0, 0), null);
  }
  // Ponto hostil no meio quebra o trecho, sem ponte inventada e
  // sem derrubar o trecho são seguinte.
  const quebrado = createCoastlineDistance({
    coastline: [[0, 0], Object.defineProperty({}, 'x', { get: boom }),
      [10, 0], [20, 0]],
  });
  assert.equal(quebrado.ok, true);
  assert.equal(quebrado.segmentCount, 1);
  near(quebrado.distanceAt(15, 3).distanceM, 3);
  // Regressão: nó cíclico/ramificado sem lista não consumia o
  // orçamento de itens e a recursão explodia exponencial apesar
  // do teto de profundidade (>3 s sem retornar); DAG com margem
  // válida duplicava 222 mil segmentos. Mesmo nó é o mesmo dado:
  // coleta uma vez, margem válida ao lado segue exata.
  const ciclico = {}; ciclico.points = ciclico; ciclico.coordinates = ciclico;
  assert.equal(createCoastlineDistance({ coastline: ciclico }).ok, false);
  const ciclicoValido = { points: [[0, 0], [10, 0]] };
  ciclicoValido.coordinates = ciclicoValido;
  assert.equal(extractCoastlineSegments(
    { coastline: ciclicoValido }).segments.length, 1);
  let dag = { points: [[0, 0], [10, 0]] };
  for (let i = 0; i < 30; i += 1) {
    const pai = {}; pai.points = dag; pai.coordinates = dag; dag = pai;
  }
  assert.equal(extractCoastlineSegments({ coastline: dag }).segments.length, 1);
  // Caminho válido GeoJSON/segments inalterado.
  assert.equal(extractCoastlineSegments({
    coastline: { type: 'LineString', coordinates: [[0, 0], [10, 0]] },
  }).segments.length, 1);
  assert.equal(extractCoastlineSegments({
    coastline: { segments: [[[0, 0], [10, 0]], { a: [0, 5], b: [10, 5] }] },
  }).segments.length, 2);
});

check('segmentos/bounds/retorno expostos não envenenam o campo', () => {
  // Regressão: segments/bounds eram as referências internas — mutar
  // coordenada movia a margem (30 -> 9970 m), truncar a lista
  // derrubava distanceAt no update do som e mutar o retorno (o
  // próprio `last`) fazia o snapshot declarar distância inventada.
  const campo = createCoastlineDistance([[[0, 0], [0, 100]]]);
  const d = campo.distanceAt(30, 10);
  d.distanceM = 999; d.nearest.x = 999;
  assert.equal(campo.snapshot.distanceM, 30);
  assert.equal(campo.snapshot.nearest.x, 0);
  campo.snapshot.nearest.x = 888;
  assert.equal(campo.snapshot.nearest.x, 0);
  assert.throws(() => { campo.segments[0].ax = 10000; }, TypeError);
  assert.throws(() => { campo.segments.length = 0; }, TypeError);
  assert.throws(() => { campo.bounds.minX = 999; }, TypeError);
  assert.equal(campo.distanceAt(30, 10).distanceM, 30);
  assert.deepEqual(campo.bounds, { minX: 0, maxX: 0, minZ: 0, maxZ: 100 });
});

console.log(`\n${passed}/21 testes verdes`);
