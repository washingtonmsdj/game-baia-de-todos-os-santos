// Teste da borda do cais como margem do som (boas/shore-edge-v1).
// Rodar: node scripts/test-borda-cais.mjs
import assert from 'node:assert/strict';
import {
  CANDIDATE_SHORE_EDGE, validateShoreEdge, extractShoreEdge, createShoreMargin,
} from '../src/borda-cais-core.mjs';
import { ambientWaterMix } from '../src/som-agua-core.mjs';

let n = 0;
const ok = (name, fn) => { fn(); n += 1; console.log(`ok ${n} - ${name}`); };

// Coastline candidata deslocada p/ oeste (x=-411) e borda do cais
// autoral perto do píer (x=-275), como medido no dado real.
const foundation = {
  schema: 'bay-of-all-saints/foundation-runtime-v1',
  coordinate_space: 'blender_world_meters',
  city: { coastline: [{ id: 'c1', points: [[-411, -200], [-411, -400]] }] },
};
const shoreDoc = {
  schema: 'boas/shore-edge-v1',
  approved: false,
  coordinate_space: 'runtime_xz',
  source: { kind: 'synthetic-test' },
  polylines: [[[-275, 260], [-275, 350]], [[-275, 350], [-240, 350]]],
};

ok('config candidato válido, inválido reprova', () => {
  assert.equal(validateShoreEdge(CANDIDATE_SHORE_EDGE).ok, true);
  assert.equal(validateShoreEdge({ schema: 'x' }).ok, false);
  assert.equal(validateShoreEdge({ audibleDistanceM: -1 }).ok, false);
  assert.equal(validateShoreEdge(null).ok, false);
  // Regressão: config absurda passava no gate e a preferência gigante
  // fazia a borda a ~5 km vencer a coastline a 1 m (silêncio na água).
  assert.equal(validateShoreEdge({ preferShoreEdgeWithinM: 1e308 }).ok, false);
  assert.equal(validateShoreEdge({ audibleDistanceM: 1e308 }).ok, false);
  const m = createShoreMargin({
    coastlineDoc: { coastline: [[[0, 0], [0, 100]]] },
    shoreEdgeDoc: {
      schema: 'boas/shore-edge-v1', approved: false,
      coordinate_space: 'runtime_xz', polylines: [[[5000, 0], [5000, 100]]],
    },
    config: { ...CANDIDATE_SHORE_EDGE, preferShoreEdgeWithinM: 1e308 },
  });
  const d = m.distanceAt(1, 50); // config inválida cai no candidato
  assert.equal(d.source, 'coastline');
  assert.equal(d.distanceM, 1);
});

ok('config parcial com campo undefined mantém o padrão declarado', () => {
  // Regressão: undefined é ausente p/ validateShoreEdge, mas o spread
  // cru apagava preferShoreEdgeWithinM do candidato e a borda a 1 m
  // perdia p/ a coastline a 9 m (coast + undefined = NaN).
  const m = createShoreMargin({
    coastlineDoc: { coastline: [[[0, 0], [100, 0]]] },
    shoreEdgeDoc: {
      schema: 'boas/shore-edge-v1', approved: false,
      coordinate_space: 'runtime_xz', polylines: [[[0, 10], [100, 10]]],
    },
    config: { audibleDistanceM: undefined, preferShoreEdgeWithinM: undefined },
  });
  const d = m.distanceAt(50, 9);
  assert.equal(d.source, 'shore-edge');
  assert.equal(d.distanceM, 1);
  assert.equal(d.audible, true);
  // Campo definido segue mandando: preferência 0 sem empate prático.
  const semPreferencia = createShoreMargin({
    coastlineDoc: { coastline: [[[0, 0], [100, 0]]] },
    shoreEdgeDoc: {
      schema: 'boas/shore-edge-v1', approved: false,
      coordinate_space: 'runtime_xz', polylines: [[[0, 10], [100, 10]]],
    },
    config: { preferShoreEdgeWithinM: 0 },
  });
  assert.equal(semPreferencia.distanceAt(50, 4).source, 'coastline');
});

ok('extract acha polylines do documento gerado com proveniência', () => {
  const e = extractShoreEdge(shoreDoc);
  assert.equal(e.source, 'polylines');
  assert.equal(e.coordinateSpace, 'runtime');
  assert.equal(e.declared.approved, false);
  assert.equal(extractShoreEdge({}).polylines, null);
  assert.equal(extractShoreEdge(null).polylines, null);
});

ok('no píer a borda do cais vence e entra no alcance audível', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: shoreDoc });
  const d = m.distanceAt(-267.43, 303.8);
  assert.equal(d.source, 'shore-edge');
  assert.ok(Math.abs(d.distanceM - 7.57) < 0.01, d.distanceM);
  assert.ok(d.coastlineDistanceM > 140, d.coastlineDistanceM);
  assert.equal(d.audible, true);
});

ok('longe do cais a coastline mais perto vence', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: shoreDoc });
  const d = m.distanceAt(-400, 300); // perto da coastline, longe do cais
  assert.equal(d.source, 'coastline');
  assert.ok(Math.abs(d.distanceM - 11) < 0.01, d.distanceM);
});

ok('empate prático prefere a borda do cais', () => {
  const coast = { city: { coastline: [{ points: [[-100, -0], [-100, -100]] }] } };
  const shore = {
    schema: 'boas/shore-edge-v1', approved: false, coordinate_space: 'runtime_xz',
    polylines: [[[1, 0], [1, 100]]],
  };
  const m = createShoreMargin({ coastlineDoc: coast, shoreEdgeDoc: shore });
  // x=-49: coastline 51 m, borda 50 m -> borda. x=-50.5: 49.5 vs 51.5
  // (dentro dos 2 m de preferência) -> borda mesmo mais longe.
  assert.equal(m.distanceAt(-50.5, 50).source, 'shore-edge');
  assert.equal(m.distanceAt(-60, 50).source, 'coastline');
});

ok('sem borda no dado cai p/ coastline como antes', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: null });
  const d = m.distanceAt(-267.43, 303.8);
  assert.equal(d.source, 'coastline');
  assert.equal(d.shoreEdgeDistanceM, null);
  assert.equal(d.audible, false);
  assert.equal(m.snapshot.shoreEdge.ok, false);
});

ok('sem nenhuma fonte: null, silêncio declarado', () => {
  const m = createShoreMargin({});
  assert.equal(m.ok, false);
  assert.equal(m.distanceAt(0, 0), null);
  assert.equal(m.snapshot.distanceM, null);
});

ok('bearing p/ pan vem da fonte escolhida', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: shoreDoc });
  // Olhando p/ norte (-z), borda a oeste = esquerda = pan negativo.
  const d = m.distanceAt(-267.43, 303.8, { cameraForward: { x: 0, z: -1 } });
  assert.ok(d.bearingRad < 0, d.bearingRad);
  const semForward = m.distanceAt(-267.43, 303.8);
  assert.equal(semForward.bearingRad, null);
});

ok('snapshot declara fonte, segmentos e proveniência', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: shoreDoc });
  const d = m.distanceAt(-267.43, 303.8);
  // Regressão: retorno vazava o estado interno por referência —
  // mutar o devolvido falsificava o snapshot sem consulta nova.
  const distanciaSao = d.distanceM;
  const nearestSao = { ...d.nearest };
  d.distanceM = 8888; d.nearest.z = 8888;
  assert.equal(m.snapshot.distanceM, distanciaSao);
  assert.deepEqual(m.snapshot.nearest, nearestSao);
  const s = m.snapshot;
  assert.equal(s.source, 'shore-edge');
  assert.equal(s.approved, false);
  assert.equal(s.shoreEdge.segments, 2);
  assert.equal(s.shoreEdge.declared.provenance.kind, 'synthetic-test');
  assert.ok(s.coastline.distanceM > 140);
});

ok('integração com o mix: margem soa no píer, silêncio na Cidade Alta', () => {
  const m = createShoreMargin({ coastlineDoc: foundation, shoreEdgeDoc: shoreDoc });
  const pier = m.distanceAt(-267.43, 303.8);
  const mixPier = ambientWaterMix({
    distanceToWaterM: pier.distanceM, shoreBearingRad: pier.bearingRad,
    mode: 'A PÉ', quality: 'medium',
  });
  assert.ok(mixPier.shore > 0, JSON.stringify(mixPier));
  const alta = m.distanceAt(-16.28, 84.76);
  const mixAlta = ambientWaterMix({
    distanceToWaterM: alta.distanceM, mode: 'A PÉ', quality: 'medium',
  });
  assert.equal(mixAlta.shore, 0);
});

ok('fonte preferida inválida não sombreia a complementar válida', () => {
  // Regressão: shore_edge presente mas vazio/lixo/sem segmento válido
  // vencia a extração e a margem sumia, mesmo com city.cais válido
  // no mesmo documento. Preferência é entre fontes com segmento.
  const cais = [[[0, 0], [10, 0]]];
  for (const bad of [{}, 'lixo', [[['x', 'y']]], [[1e308, 0], [1e308, 1]], [[0, 0]]]) {
    const m = createShoreMargin({
      shoreEdgeDoc: { shore_edge: bad, city: { cais } },
    });
    assert.equal(m.ok, true, JSON.stringify(bad));
    assert.equal(m.shoreEdgeSource, 'city.cais');
    assert.equal(m.distanceAt(5, 1).distanceM, 1);
  }
  // Documento gerado aninhado em shore_edge: desembrulha polylines
  // com proveniência/espaço dele, sem cair p/ a fonte seguinte.
  const aninhado = createShoreMargin({
    shoreEdgeDoc: {
      shore_edge: {
        schema: 'boas/shore-edge-v1', approved: false,
        coordinate_space: 'runtime_xz', source: { kind: 'aninhado' },
        polylines: cais,
      },
      city: { cais: [[[500, 0], [510, 0]]] },
    },
  });
  assert.equal(aninhado.shoreEdgeSource, 'shore_edge');
  assert.equal(aninhado.distanceAt(5, 1).distanceM, 1);
  assert.equal(aninhado.declared.provenance.kind, 'aninhado');
  // Alias/chave vazia ou hostil não sombreia o válido ao lado:
  // shore_edge [] escondia shoreEdge, city.cais [] escondia quay e
  // polylines [] do nó aninhado escondia o lines do mesmo nó.
  // Proxy revogado idem: Array.isArray cru lançava TypeError na
  // extração (nó e proveniência) em vez de valer fonte ausente.
  const revogado = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  for (const [doc, fonte] of [
    [{ shore_edge: [], shoreEdge: cais }, 'shore_edge'],
    [{ get shore_edge() { throw new Error('boom'); }, shoreEdge: cais },
      'shore_edge'],
    [{ shore_edge: revogado(), shoreEdge: cais }, 'shore_edge'],
    [{ shore_edge: { polylines: revogado(), lines: cais } }, 'shore_edge'],
    [{ city: { shore_edge: [], shoreEdge: cais } }, 'city.shore_edge'],
    [{ city: { cais: [], quay: cais } }, 'city.cais'],
    [{ shore_edge: { polylines: [], lines: cais } }, 'shore_edge'],
    [{ shore_edge: { polylines: [[['x', 'y']]], segments: cais } },
      'shore_edge'],
  ]) {
    const m = createShoreMargin({ shoreEdgeDoc: doc });
    assert.equal(m.ok, true, fonte);
    assert.equal(m.shoreEdgeSource, fonte);
    assert.equal(m.distanceAt(5, 1).distanceM, 1);
  }
});


ok('opcoes null caem no padrao declarado, sem lancar', () => {
  const margem = createShoreMargin(null);
  assert.equal(margem.ok, false);
  assert.equal(margem.distanceAt(0, 0, null), null);
});

ok('espaço declarado ancorado: runtime que menciona Blender não espelha', () => {
  // Regressão: mesma substring da coastline — borda runtime com
  // 'Blender' no texto virava blender (z espelhado) e null-proto
  // lançava derrubando a criação da margem.
  for (const coordinate_space of [
    'runtime X, Z (= -Y Blender)', Object.create(null),
    { toString: () => 'blender_world_meters' },
  ]) {
    const e = extractShoreEdge({
      schema: 'boas/shore-edge-v1', coordinate_space,
      polylines: [[[0, 10], [100, 10]]],
    });
    assert.equal(e.coordinateSpace, 'runtime');
  }
  const blender = extractShoreEdge({
    schema: 'boas/shore-edge-v1', coordinate_space: 'blender_world_meters',
    polylines: [[[0, 10], [100, 10]]],
  });
  assert.equal(blender.coordinateSpace, 'blender');
});

ok('getter hostil/mutante não derruba nem troca o valor validado', () => {
  // Regressão: preferência mutante validava 2 m e entregava 1e308 no
  // uso — borda a ~5 km vencia a coastline a 1 m. Getter hostil em
  // approved/shore_edge/config derrubava validador/extrator/criador.
  let leituras = 0;
  const m = createShoreMargin({
    coastlineDoc: { coastline: [[[0, 0], [0, 100]]] },
    shoreEdgeDoc: {
      schema: 'boas/shore-edge-v1', approved: false,
      coordinate_space: 'runtime_xz', polylines: [[[5000, 0], [5000, 100]]],
    },
    config: {
      audibleDistanceM: 90,
      get preferShoreEdgeWithinM() { leituras += 1; return leituras === 1 ? 2 : 1e308; },
    },
  });
  assert.equal(m.distanceAt(1, 50).source, 'coastline');
  assert.equal(leituras, 1);
  assert.equal(validateShoreEdge({
    get approved() { throw new Error('boom'); },
  }).ok, false);
  const complementar = extractShoreEdge({
    get shore_edge() { throw new Error('boom'); },
    city: { cais: [[[0, 0], [10, 0]]] },
  });
  assert.equal(complementar.source, 'city.cais');
  const semConfig = createShoreMargin({
    get config() { throw new Error('boom'); },
    coastlineDoc: { coastline: [[[0, 0], [0, 100]]] },
  });
  assert.equal(semConfig.distanceAt(1, 50).source, 'coastline');
});

ok('declared publicado é fotografado e serializável', () => {
  // Regressão: declared cru publicava approved:'false' (truthy) e
  // source 123n/circular derrubava JSON.stringify do snapshot;
  // mutar o documento depois mudava o já extraído.
  const cais = [[[0, 0], [10, 0]]];
  const invalido = extractShoreEdge({
    schema: 'boas/shore-edge-v1', approved: 'false', source: 123n,
    polylines: cais,
  });
  assert.deepEqual(invalido.declared, {
    schema: 'boas/shore-edge-v1', approved: null, provenance: null,
  });
  const circular = { kind: 'x' };
  circular.self = circular;
  const m = createShoreMargin({
    shoreEdgeDoc: {
      schema: 'boas/shore-edge-v1', approved: false,
      source: circular, polylines: cais,
    },
  });
  assert.equal(
    JSON.parse(JSON.stringify(m.snapshot)).shoreEdge.declared
      .provenance.kind,
    'x',
  );
  // Inválido no nó aninhado não sombreia o declarado válido do doc.
  const aninhado = extractShoreEdge({
    shore_edge: { schema: 123, approved: 'true', polylines: cais },
    schema: 'doc-schema', approved: false, source: { kind: 'doc' },
  });
  assert.deepEqual(aninhado.declared, {
    schema: 'doc-schema', approved: false, provenance: { kind: 'doc' },
  });
  // Proveniência revogada vale não declarada e cai p/ a do documento,
  // sem lançar na fotografia.
  const { proxy: fonteRevogada, revoke: revogarFonte } =
    Proxy.revocable({}, {});
  revogarFonte();
  const comRevogada = extractShoreEdge({
    shore_edge: { polylines: cais, source: fonteRevogada },
    source: { kind: 'doc' },
  });
  assert.deepEqual(comRevogada.declared.provenance, { kind: 'doc' });
  // Fotografia: campo hostil omitido, mutação posterior não entra
  // e o formato real do produtor segue exato.
  const doc = {
    schema: 'boas/shore-edge-v1', approved: false,
    source: {
      kind: 'coast-authored', file: 'a.json', bytes: 10,
      get boom() { throw new Error('boom'); },
    },
    polylines: cais,
  };
  const e = extractShoreEdge(doc);
  doc.source.kind = 'depois';
  assert.deepEqual(e.declared.provenance, {
    kind: 'coast-authored', file: 'a.json', bytes: 10,
  });
});

ok('retorno/snapshot da margem combinada são cópias', () => {
  // Regressão espelhada: distanceAt devolvia o próprio `last` e o
  // snapshot expunha o mesmo nearest — mutar o retorno fazia o
  // snapshot declarar margem/fonte inventadas.
  const m = createShoreMargin({
    coastlineDoc: [[[0, 0], [0, 100]]], shoreEdgeDoc: null,
  });
  const d = m.distanceAt(30, 10);
  d.distanceM = 777; d.nearest.x = 777; d.source = 'inventada';
  assert.equal(m.snapshot.distanceM, 30);
  assert.equal(m.snapshot.nearest.x, 0);
  assert.equal(m.snapshot.source, 'coastline');
  m.snapshot.nearest.x = 666;
  assert.equal(m.snapshot.nearest.x, 0);
  assert.equal(m.distanceAt(30, 10).distanceM, 30);
});

console.log(`\n${n}/${n} verdes`);
