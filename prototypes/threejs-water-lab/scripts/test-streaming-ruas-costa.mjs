// Integração do streaming de ruas e costa (onda 2 nº 9) com fetch falso e
// pacotes sintéticos mínimos: boot baixa só o raio do spawn (bytes
// conferidos), atravessar fronteira carrega/descarrega visual+colisão,
// hash divergente rejeita setor, falha distante não derruba, falha no
// spawn cai para o corredor, streaming desligado carrega tudo, costa
// mescla visual por setor com colisão residente.
// Roda: node scripts/test-streaming-ruas-costa.mjs
import { createHash } from 'node:crypto';
import assert from 'node:assert';
import * as THREE from 'three';
import {
  carregarRedeAutoral, carregarRuasAutorais, carregarAuthoredStreets,
  carregarRecortePreparado, aplicarRecortePreparado, assinaturaGeometria,
  aplicarAuthoredStreets,
  criarObjetoAuthoredStreets, amostradorPista, amostradorMalhas, camadasFisicas,
  camadasFisicasDoSetor,
  ligarColisaoStreaming, validarAuthoredStreets, streamingAtivoDoc,
} from '../src/authoredStreets.js';
import { carregarCostaSetores, criarObjetoCosta, aplicarCostaColisao, boundsSetorCosta, mundoAguaComCosta, comporChaoComCosta, recortarCenaPelaCosta, COSTA_GRADE } from '../src/coastRuntime.js';
import { clipMeshBySea, createBoatClearance, createCoast, createMeshSampler, createRingQuery, createSeaIndex, validateCoast } from '../src/coastCore.mjs';
import { extrairRedeAutoral } from '../src/minimapaCorredor.js';
import { authoredSidewalkPlacements } from '../src/visualLife.js';
import { createSupportIndex } from '../src/supportIndex.js';
import { criarAmostradorChao } from '../src/groundSurface.js';
import {
  configureGroundSurface, configureWaterQuery, isWaterAt,
  sampleTerrainHeight, sampleGameplayGround, sampleRoadHeight, terrainSourceAt,
} from '../src/terrain.js';
import { partitionCollision } from '../src/lateralCollision.js';
import { itensLista, CAMPO_ILEGIVEL, LISTA_GEOMETRIA_MAX }
  from '../src/geometriaQuadCore.mjs';

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); console.log('ok', ++n, msg); };
// Espera por condição, não por nº de ticks: fetch falso + sha256
// (crypto.subtle) não têm prazo em setImmediate — sob carga, 2 ticks
// reprovavam o check 23 sem defeito do streaming (flaky). Prazo real
// com falha nomeada se a condição nunca chegar.
const esperarAte = async (cond, descricao, prazoMs = 5000) => {
  const limite = Date.now() + prazoMs;
  while (!cond()) {
    if (Date.now() > limite) assert.fail(`timeout esperando: ${descricao}`);
    await new Promise(r => setTimeout(r, 5));
  }
};
const sha256 = async (buf) => {
  const h = await globalThis.crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
};

// ---------- pacote sintético de ruas: 3 setores em linha (256 m)
function quad(x0, z0, y = 10, lado = 200) {
  return {
    positions: [x0, y, z0, x0 + lado, y, z0, x0 + lado, y, z0 + lado, x0, y, z0 + lado],
    indices: [0, 1, 2, 0, 2, 3],
  };
}
async function pacoteRuas({ corromper = null } = {}) {
  const setoresDef = [
    { id: '0_0', x0: 0 }, { id: '1_0', x0: 256 }, { id: '4_0', x0: 1024 },
  ];
  const arquivos = new Map();
  const sectors = [];
  for (const { id, x0 } of setoresDef) {
    const malhasDef = [
      { layer: 'visual', role: 'carriageway', ...quad(x0 + 10, 10) },
      { layer: 'visual', role: 'sidewalk', ...quad(x0 + 10, 220, 10.2, 30) },
      { layer: 'collision', collision: 'ground', ...quad(x0 + 10, 10) },
      { layer: 'collision', collision: 'terrain', ...quad(x0, 0, 9, 256) },
      { layer: 'collision', collision: 'lateral', ...quad(x0 + 10, 10, 11, 5) },
    ];
    let tamanho = 0;
    for (const m of malhasDef) tamanho += (m.positions.length + m.indices.length) * 4;
    const buf = new ArrayBuffer(tamanho);
    let off = 0;
    const meshes = malhasDef.map((m) => {
      const pos = new Float32Array(buf, off, m.positions.length); pos.set(m.positions);
      const posOff = off; off += m.positions.length * 4;
      const idx = new Uint32Array(buf, off, m.indices.length); idx.set(m.indices);
      const idxOff = off; off += m.indices.length * 4;
      const { positions, indices, ...meta } = m;
      return { ...meta, positions: [posOff, m.positions.length], indices: [idxOff, m.indices.length] };
    });
    if (corromper === id) new Uint8Array(buf)[0] ^= 0xff; // 1 byte: hash diverge
    const file = 'sector_' + id + '.bin';
    arquivos.set('/rede/' + file, buf);
    sectors.push({
      id, file, bounds_xz: [x0, 0, x0 + 256, 256], bytes: buf.byteLength,
      sha256: await sha256(corromper === id
        ? (() => { const c = buf.slice(0); new Uint8Array(c)[0] ^= 0xff; return c; })()
        : buf),
      triangles: 10, meshes,
    });
  }
  const glob = {
    generated_by: 'teste-sintetico',
    decals: { offset_m: 0.01, items: [
      { kind: 'zebra', quad: [[20, 10.05, 20], [24, 10.05, 20], [24, 10.05, 24], [20, 10.05, 24]] },
      { kind: 'lane_dash', quad: [[300, 10.05, 20], [304, 10.05, 20], [304, 10.05, 24], [300, 10.05, 24]] },
    ] },
    navigation: { nodes: [], edges: [] },
    road_network: { lanes: Array.from({ length: 60 }, (_, i) => ({
      osm_way_id: 1000 + i,
      points: [[i * 20, 10, 30], [i * 20 + 18, 10, 30]],
    })) },
    building_collision: { source: 'teste', removed_m2: 0, obstacles: [] },
  };
  const globBuf = new TextEncoder().encode(JSON.stringify(glob)).buffer;
  arquivos.set('/rede/global.json', globBuf);
  const man = {
    schema: 'authored-streets-network-package/v1', id: 'rede-sintetica',
    status: 'candidate', approved: false,
    gates: { passed: true, hard_errors: [] },
    source: { doc_sha256: 'sintetico' },
    global: { file: 'global.json', bytes: globBuf.byteLength, sha256: await sha256(globBuf) },
    sectors,
  };
  arquivos.set('/rede/manifest.json', new TextEncoder().encode(JSON.stringify(man)).buffer);
  const baixados = [];
  const fetchFn = async (url) => {
    baixados.push(url);
    const buf = arquivos.get(url);
    if (!buf) return { ok: false, status: 404, headers: { get: () => null } };
    return {
      ok: true, status: 200, headers: { get: () => 'application/json' },
      text: async () => new TextDecoder().decode(buf),
      json: async () => JSON.parse(new TextDecoder().decode(buf)),
      arrayBuffer: async () => buf.slice(0),
    };
  };
  return { fetchFn, baixados, man };
}

// ---------- boot com streaming: só manifesto + global + raio do spawn
{
  const { fetchFn, baixados, man } = await pacoteRuas();
  const { doc, resumo } = await carregarRedeAutoral(fetchFn, '/rede/manifest.json',
    { posicaoInicial: [20, 10, 20], permanenciaMinimaMs: 0 });
  ok(doc && resumo.loaded && resumo.approved === false, 'rede sintética carrega, approved=false');
  ok(resumo.streaming.ativo && resumo.streaming.residentes.join() === '0_0',
     'boot residente só o setor do spawn (' + resumo.streaming.residentes + ')');
  ok(!baixados.some(u => u.includes('sector_1_0') || u.includes('sector_4_0')),
     'setores fora do raio não foram baixados no boot');
  const bytesEsperados = resumo.manifestoBytes + man.global.bytes + man.sectors[0].bytes;
  ok(resumo.bytesBoot === bytesEsperados,
     'bytesBoot confere: manifesto+global+setor do raio (' + resumo.bytesBoot + ')');
  ok(resumo.bytesBoot < resumo.manifestoBytes + resumo.bytes,
     'bytesBoot < carga total (manifesto+pacote inteiro)');
  ok(doc.meshes.every(m => m.sector === '0_0'), 'doc.meshes vivo só com residentes');

  // Composição: colisão autoral fora do config de boot (dinâmica).
  const configSlice = { spawn: [20, 10, 20], obstacles: [], lateralCollision: [], surfaces: [
    { role: 'road', name: 'fita', positions: [0, 9, 0, 1, 9, 0, 0, 9, 1], indices: [0, 1, 2] },
    { role: 'terrain', name: 'terreno-slice', positions: [0, 9, 0, 1, 9, 0, 0, 9, 1], indices: [0, 1, 2] },
  ] };
  const aplicado = aplicarAuthoredStreets(configSlice, doc);
  ok(aplicado.relatorio.colisaoDinamicaStreaming === true, 'relatório declara colisão dinâmica');
  ok(!aplicado.config.surfaces.some(s => s.role === 'authored_ground' || s.role === 'terrain'),
     'config de boot sem chão/terreno autorais nem do slice (entram por setor)');
  ok(aplicado.config.lateralCollision.length === 0, 'lateral autoral fora do config de boot');

  // Visual por setor + colisão dinâmica com fakes registrando add/remove.
  const objeto = criarObjetoAuthoredStreets(doc);
  ok(objeto.userData.streaming.ativo && objeto.userData.stats.setoresResidentes.join() === '0_0',
     'objeto visual monta só o setor residente');
  ok(objeto.userData.stats.drawGroups >= 2, 'draw groups por setor (pista+calcada+decal)');
  const eventos = [];
  const physics = {
    adicionarColisores: (chave, chao, lateral) => eventos.push(['add', chave, chao.length, lateral.length]),
    removerColisores: (chave) => eventos.push(['remove', chave]),
  };
  const suporte = createSupportIndex([]);
  const player = {
    adicionarSuperficiesSuporte: (chave, s) => suporte.adicionar(chave, s),
    removerSuperficiesSuporte: (chave) => suporte.remover(chave),
  };
  const ligacao = doc.streaming.ligarColisao({ physics, player });
  ok(ligacao.ligado && eventos.some(e => e[0] === 'add' && e[1].endsWith('0_0')),
     'ligarColisao faz replay do residente do boot');
  ok(suporte.supported(50, 50), 'suporte do jogador enxerga o chão do setor residente');

  const pista = amostradorPista(doc);
  ok(Math.abs(pista(50, 50) - 10) < 1e-6 && pista(300, 50) === null,
     'amostrador de pista vivo: residente amostra, não residente é null');

  const minimapa = extrairRedeAutoral(doc);
  ok(minimapa.fonteRede === 'road_network-global-residente' && minimapa.boundsRede.maxX > 1000,
     'minimapa sai do global residente (mapa completo sob streaming)');
  const placements = authoredSidewalkPlacements(doc);
  ok(placements && placements.stats.parcialStreaming === true,
     'placements de calçada declarados parciais sob streaming');

  // Atravessar a fronteira: carrega 1_0, descarrega 0_0 (permanência 0;
  // destino a >230 m dos bounds de 0_0, fora da histerese).
  await doc.streaming.ensureReadyAt([500, 10, 20], { incluirRaioCarga: true });
  doc.streaming.update([500, 10, 20]);
  await esperarAte(() => { const r = doc.streaming.stats().residentes;
    return r.includes('1_0') && !r.includes('0_0'); }, 'travessia 0_0 -> 1_0');
  const st = doc.streaming.stats();
  ok(st.residentes.includes('1_0') && !st.residentes.includes('0_0'),
     'travessia: 1_0 residente, 0_0 descarregado (' + st.residentes + ')');
  ok(eventos.some(e => e[0] === 'remove' && e[1].endsWith('0_0')) &&
     eventos.some(e => e[0] === 'add' && e[1].endsWith('1_0')),
     'colisão dinâmica acompanhou a travessia (add/remove por setor)');
  ok(!suporte.supported(50, 50) && suporte.supported(300, 50),
     'suporte acompanhou: sem chão invisível atrás, com chão no destino');
  ok(Math.abs(pista(300, 50) - 10) < 1e-6 && pista(50, 50) === null, 'pista viva acompanhou a travessia');
  ok(objeto.userData.stats.setoresResidentes.join() === '1_0',
     'visual acompanhou a travessia (subgrupo trocado)');
  doc.streaming.controlador.dispose();
}

// ---------- hash divergente: distante não derruba; spawn cai p/ corredor
{
  const { fetchFn } = await pacoteRuas({ corromper: '4_0' });
  const { doc, resumo } = await carregarRedeAutoral(fetchFn, '/rede/manifest.json',
    { posicaoInicial: [20, 10, 20], permanenciaMinimaMs: 0 });
  ok(doc && resumo.loaded, 'setor distante corrompido não derruba o boot');
  doc.streaming.update([1100, 10, 20]);
  await esperarAte(() => doc.streaming.stats().erros
    .some(e => e.id === '4_0' && /sha256/.test(e.erro)), 'erro sha256 do setor 4_0');
  const st = doc.streaming.stats();
  ok(st.erros.some(e => e.id === '4_0' && /sha256/.test(e.erro)),
     'setor corrompido rejeitado e declarado no stats (fail-closed por setor)');
  ok(!st.residentes.includes('4_0'), 'setor corrompido nunca entra em cena/física');
  doc.streaming.controlador.dispose();
}
{
  const { fetchFn } = await pacoteRuas({ corromper: '0_0' });
  const corredor = {
    schema: 'boas/authored-streets-v1', id: 'corredor', status: 'candidate',
    approved: false, gates: { passed: true, hard_errors: [] },
    meshes: [{ layer: 'visual', role: 'carriageway', ...quad(0, 0) }],
  };
  const fetchComCorredor = async (url) => url === '/corredor.json'
    ? { ok: true, status: 200, headers: { get: () => 'application/json' },
        json: async () => corredor, text: async () => JSON.stringify(corredor) }
    : fetchFn(url);
  const { doc, resumo } = await carregarRuasAutorais(fetchComCorredor, {
    redeUrl: '/rede/manifest.json', corredorUrl: '/corredor.json',
    posicaoInicial: [20, 10, 20],
  });
  ok(doc?.id === 'corredor' && resumo.fonte === 'corredor' && resumo.fallback === true,
     'falha no setor do spawn cai para o corredor declarado');
  ok(/sha256/.test(resumo.tentativas[0].erro), 'motivo da queda nomeado nas tentativas');
}

// ---------- escape hatch: streaming desligado / sem posição = carga total
{
  const { fetchFn, baixados } = await pacoteRuas();
  const { doc, resumo } = await carregarRedeAutoral(fetchFn, '/rede/manifest.json',
    { streaming: false, posicaoInicial: [20, 10, 20] });
  ok(doc && resumo.streaming.ativo === false && /streaming=0/.test(resumo.streaming.motivo),
     '?streaming=0 declarado no resumo');
  ok(baixados.filter(u => u.endsWith('.bin')).length === 3, 'carga total baixa todos os setores');
  ok(camadasFisicas(doc).ground.every(g => /^authored-streets:.+:ground$/.test(g.id)),
     'IDs de colisão estáveis por setor');
  const objeto = criarObjetoAuthoredStreets(doc);
  ok(objeto.userData.streaming.ativo === false && objeto.userData.stats.drawGroups >= 2,
     'sem streaming: merge global como hoje');
}

// ---------- costa sintética: visual por setor, colisão residente
{
  const malha = (id, kind, material, x0, collision = true) => ({
    id, kind, material, collision, ...quad(x0, 0, 1, 100),
  });
  const setoresCosta = [
    { id: '2_3', file: 'sector_2_3.json', meshes: [
      malha('cais-a', 'quay_wall', 'cais_pedra', 0), malha('espuma-a', 'foam_strip', 'FOAM', 0, false)] },
    { id: '5_3', file: 'sector_5_3.json', meshes: [
      malha('cais-b', 'quay_wall', 'cais_pedra', 768), malha('fundo-b', 'seabed', 'fundo_areia', 768)] },
  ];
  const glob = {
    schema: 'boas/coast-authored-v1', status: 'candidate', approved: false,
    water_level_m: 0, agua: { outer: [[-100, -100], [2000, -100], [2000, 500], [-100, 500]] },
    sea_clip: { triangles_xz: [], indices: [] }, ocean_bounds_costa: null,
    setores: setoresCosta.map(s => { const corpo = JSON.stringify({ id: s.id, meshes: s.meshes });
      return { id: s.id, file: s.file, triangulos: 4, materiais: 2, draw_calls_mesclado: 2,
        meshes: s.meshes.length, bytes: new TextEncoder().encode(corpo).length,
        sha256: createHash('sha256').update(corpo).digest('hex') }; }),
  };
  const fetchFn = async (url) => {
    const nome = url.split('/').pop();
    const obj = nome === 'global.json' ? glob
      : setoresCosta.find(s => s.file === nome) &&
        { id: setoresCosta.find(s => s.file === nome).id, meshes: setoresCosta.find(s => s.file === nome).meshes };
    if (!obj) return { ok: false, status: 404, headers: { get: () => null } };
    const corpo = JSON.stringify(obj);
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      json: async () => obj,
      arrayBuffer: async () => new TextEncoder().encode(corpo).buffer };
  };
  // bounds derivados do id: 2_3 -> x [0,256], z [0,256] na grade declarada
  const derivado = boundsSetorCosta({ id: '2_3' }, {});
  ok(derivado.derivado && derivado.bounds_xz.join() === '0,0,256,256',
     'bounds da costa derivados do id na grade 256 m (declarado)');
  const { costa, erro, boundsDerivados } = await carregarCostaSetores(fetchFn, '/costa/');
  ok(costa && !erro && boundsDerivados === true, 'costa sintética carrega, derivação declarada');
  ok(costa.doc.meshes.length === 4, 'colisão/sampler residentes: todas as malhas presentes');
  // Rede fora de ordem não pode reordenar colisão/visual: o primeiro
  // setor responde por último, mas as malhas seguem o manifesto.
  const costaAtrasada = await carregarCostaSetores(async (url) => {
    const r = await fetchFn(url);
    if (!url.endsWith('sector_2_3.json')) return r;
    return { ...r, arrayBuffer: async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return r.arrayBuffer();
    } };
  }, '/costa/');
  ok(costaAtrasada.costa?.meshes.map((m) => m.id).join() ===
       'cais-a,espuma-a,cais-b,fundo-b' &&
     costaAtrasada.costa.setoresInfo.map((s) => s.id).join() === '2_3,5_3',
     'setor da costa atrasado não reordena malhas do manifesto');

  const objeto = criarObjetoCosta(THREE, costa,
    { streaming: true, posicaoInicial: [20, 1, 20], permanenciaMinimaMs: 0 });
  await esperarAte(() => objeto.userData.stats.setoresResidentes.join() === '2_3',
    'setor visual da costa 2_3 residente');
  ok(objeto.userData.streaming.ativo, 'visual da costa em streaming');
  ok(objeto.userData.stats.setoresResidentes.join() === '2_3',
     'só o setor visual do raio montado (' + objeto.userData.stats.setoresResidentes + ')');
  const espuma = objeto.children[0].children.find(m => /FOAM/.test(m.name));
  ok(espuma && espuma.renderOrder === 2, 'espuma por setor mantém renderOrder=2');
  await objeto.userData.streaming.ensureReadyAt([800, 1, 20]);
  objeto.userData.streaming.update([800, 1, 20]);
  await esperarAte(() => objeto.userData.stats.setoresResidentes.join() === '5_3',
    'travessia da costa 2_3 -> 5_3');
  ok(objeto.userData.stats.setoresResidentes.join() === '5_3',
     'travessia da costa troca o setor visual residente');
  const aplicado = aplicarCostaColisao({ surfaces: [], lateralCollision: [] }, costa);
  ok(aplicado.config.lateralCollision.length === 2 &&
     aplicado.config.surfaces.some(s => s.role === 'seabed'),
     'colisão da costa residente intacta (paredes + fundo de todos os setores)');
  const adulterado = await carregarCostaSetores(async (url) => {
    const r = await fetchFn(url);
    if (!url.endsWith('sector_2_3.json')) return r;
    const buf = new Uint8Array(await r.arrayBuffer()); buf[10] ^= 1;
    return { ...r, arrayBuffer: async () => buf.buffer };
  }, '/costa/');
  ok(!adulterado.costa && /sector_2_3\.json: sha256 divergente/.test(adulterado.erro),
     'setor adulterado reprova fail-closed nomeando o arquivo (' + adulterado.erro + ')');
  // Setor sem malha nenhuma (bytes/sha coerentes): residente vazio
  // declararia prontoEm sem visual/colisão — reprova na carga.
  const setoresVazios = setoresCosta.map((s, i) => i ? s : { ...s, meshes: [] });
  const globVazio = { ...glob, setores: setoresVazios.map(s => {
    const corpo = JSON.stringify({ id: s.id, meshes: s.meshes });
    return { id: s.id, file: s.file, bytes: new TextEncoder().encode(corpo).length,
      sha256: createHash('sha256').update(corpo).digest('hex') }; }) };
  const vazio = await carregarCostaSetores(async (url) => {
    const nome = url.split('/').pop();
    const obj = nome === 'global.json' ? globVazio
      : setoresVazios.find(s => s.file === nome) &&
        { id: setoresVazios.find(s => s.file === nome).id,
          meshes: setoresVazios.find(s => s.file === nome).meshes };
    const corpo = JSON.stringify(obj);
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      arrayBuffer: async () => new TextEncoder().encode(corpo).buffer };
  }, '/costa/');
  ok(!vazio.costa && /sector_2_3\.json: setor divergente\/sem malhas/.test(vazio.erro),
     'setor da costa sem malhas reprova fail-closed (' + vazio.erro + ')');
  // Traversal codificado: '%2e%2e/segredo.json' não contém '..', mas o
  // fetch normaliza p/ fora da pasta do pacote — reprova antes de baixar.
  const globTraversal = { ...glob, setores: glob.setores.map((s, i) =>
    i ? s : { ...s, file: '%2e%2e/segredo.json' }) };
  const pedidosTraversal = [];
  const traversal = await carregarCostaSetores(async (url) => {
    pedidosTraversal.push(url);
    const corpo = JSON.stringify(globTraversal);
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      arrayBuffer: async () => new TextEncoder().encode(corpo).buffer };
  }, '/costa/');
  ok(!traversal.costa && /setor inválido\/duplicado/.test(traversal.erro) &&
     pedidosTraversal.join() === '/costa/global.json',
     'setor da costa com traversal codificado reprova sem baixar (' + traversal.erro + ')');
  const manTraversal = { schema: 'authored-streets-network-package/v1',
    approved: false, gates: { passed: true, hard_errors: [] },
    global: { file: '%2e%2e/global.json', bytes: 1, sha256: 'a'.repeat(64) },
    sectors: [{ id: '0_0', file: 'sector_0_0.bin', bytes: 1,
      sha256: 'a'.repeat(64), meshes: [{}] }] };
  const pedidosRuas = [];
  const ruasTraversal = await carregarRedeAutoral(async (url) => {
    pedidosRuas.push(url);
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      text: async () => JSON.stringify(manTraversal) };
  }, '/rede/manifest.json', { streaming: false });
  ok(!ruasTraversal.doc && /manifesto sem global válido/.test(ruasTraversal.resumo.erro) &&
     pedidosRuas.join() === '/rede/manifest.json',
     'global das ruas com traversal codificado reprova sem baixar (' +
     ruasTraversal.resumo.erro + ')');
  // Chave duplicada no manifesto/global: JSON.parse cru fazia a
  // última vencer — "approved":true seguido de false e gates
  // reprovados seguidos de aprovados lavavam a candidata, e o loader
  // só falhava depois, sem nomear. Parser estrito SSOT reprova na
  // leitura, antes de baixar binário/setor.
  const manDup = '{"schema":"authored-streets-network-package/v1",' +
    '"approved":true,"approved":false,' +
    '"gates":{"passed":false,"hard_errors":["boom"]},' +
    '"gates":{"passed":true,"hard_errors":[]},' +
    '"global":{"file":"global.json","bytes":2,"sha256":"' + 'a'.repeat(64) + '"},' +
    '"sectors":[]}';
  const pedidosDup = [];
  const ruasDup = await carregarRedeAutoral(async (url) => {
    pedidosDup.push(url);
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      text: async () => manDup };
  }, '/rede/manifest.json', { streaming: false });
  ok(!ruasDup.doc && /chave JSON duplicada: "approved"/.test(ruasDup.resumo.erro) &&
     pedidosDup.join() === '/rede/manifest.json',
     'manifesto das ruas com approved duplicado reprova nomeado sem baixar (' +
     ruasDup.resumo.erro + ')');
  const globDup = '{"schema":"boas/coast-authored-v1",' +
    '"approved":true,"approved":false,"setores":[],"setores":[' +
    JSON.stringify(glob.setores[0]) + ']}';
  const pedidosCostaDup = [];
  const costaDup = await carregarCostaSetores(async (url) => {
    pedidosCostaDup.push(url);
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      arrayBuffer: async () => new TextEncoder().encode(globDup).buffer };
  }, '/costa/');
  ok(!costaDup.costa && /chave JSON duplicada: "approved"/.test(costaDup.erro) &&
     pedidosCostaDup.join() === '/costa/global.json',
     'global da costa com approved duplicado reprova nomeado sem baixar setor (' +
     costaDup.erro + ')');
  const objetoGlobal = criarObjetoCosta(THREE, costa);
  ok(objetoGlobal.userData.streaming.ativo === false &&
     objetoGlobal.userData.stats.drawCalls <= 3,
     'sem streaming: merge global da costa como hoje');
  // Opções null caem no padrão e streaming coagido declara desligado
  // (não "sem posicaoInicial"), sem lançar na montagem.
  const objetoNull = criarObjetoCosta(THREE, costa, null);
  const objetoCoagido = criarObjetoCosta(THREE, costa,
    {streaming: 'false', posicaoInicial: [20, 1, 20]});
  ok(objetoNull.userData.streaming.ativo === false &&
     objetoCoagido.userData.streaming.ativo === false &&
     /desligado/.test(objetoCoagido.userData.streaming.motivo),
     'opções null/coagidas da costa caem no merge global declarado');
  // setoresInfo esparso/duplicado/bytes absurdos: every() pulava o
  // buraco e o gate ligava streaming p/ o controlador lançar na
  // montagem — cai no merge global declarado, sem lançar.
  for (const [nome, info] of [
      ['esparso', [costa.setoresInfo[0], , costa.setoresInfo[1]]],
      ['duplicado', [costa.setoresInfo[0], costa.setoresInfo[0]]],
      ['bytes absurdos', [{...costa.setoresInfo[0], bytes: 1e308}]]]) {
    const obj = criarObjetoCosta(THREE, {...costa, setoresInfo: info},
      {streaming: true, posicaoInicial: [20, 1, 20]});
    ok(obj.userData.streaming.ativo === false &&
       /merge global/.test(obj.userData.streaming.motivo),
       'setoresInfo ' + nome + ' cai no merge global declarado');
  }
  // Id de setor com '|' (texto válido c/ bounds declarados): a chave
  // de lote concatenada + split('|') trocava material/tipo — espuma
  // perdia FOAM/renderOrder e cais+espuma viravam o mesmo material.
  const costaPipe = {...costa,
    meshes: costa.meshes
      .filter(m => m.setor === '2_3').map(m => ({...m, setor: '2|3'})),
    setoresInfo: [{id: '2|3', bounds_xz: [0, 0, 256, 256], bytes: 10}]};
  const objetoPipe = criarObjetoCosta(THREE, costaPipe,
    {streaming: true, posicaoInicial: [20, 1, 20], permanenciaMinimaMs: 0});
  await esperarAte(() => objetoPipe.userData.stats.setoresResidentes.join() === '2|3',
    'setor visual da costa 2|3 residente');
  const lotesPipe = objetoPipe.children[0].children;
  const espumaPipe = lotesPipe.find(m => /FOAM/.test(m.name));
  const caisPipe = lotesPipe.find(m => /cais_pedra/.test(m.name));
  ok(lotesPipe.length === 2 && espumaPipe && espumaPipe.renderOrder === 2 &&
     espumaPipe.material.transparent === true && caisPipe &&
     caisPipe.material !== espumaPipe.material &&
     /setor 2\|3$/.test(espumaPipe.name) && /setor 2\|3$/.test(caisPipe.name),
     'id de setor com | mantém lotes/material/espuma exatos');
}

// Costa quebrada devolve ok=false declarado, nunca exceção rio abaixo.
{
  const base = {schema: 'boas/coast-authored-v1', approved: false, water_level_m: 0,
    agua: {outer: [[0,0],[10,0],[10,10]]},
    sea_clip: {triangles_xz: [0,0, 1,0, 0,1], indices: [0,1,2]},
    meshes: [{kind: 'seabed', material: 'fundo_areia', collision: true,
      positions: [0,-6,0, 10,-6,0, 0,-6,10], indices: [0,1,2]}]};
  ok(createCoast(base).ok, 'costa sintética válida cria');
  // createCoast validava a fotografia e construía relendo o doc cru:
  // getter mutante lançava na construção e water_level/anel nunca
  // validados eram publicados. Uma foto só: cada campo lido 1x, o
  // conferido é o construído.
  {
    let leiturasMeshes = 0;
    const docMutante = {...base};
    Object.defineProperty(docMutante, 'meshes', {get() {
      leiturasMeshes++;
      if (leiturasMeshes > 1) throw new Error('boom-meshes');
      return base.meshes;
    }});
    const costaMutante = createCoast(docMutante);
    let leiturasNivel = 0, leiturasAgua = 0;
    const docNivel = {...base}, docAgua = {...base};
    Object.defineProperty(docNivel, 'water_level_m',
      {get: () => (++leiturasNivel === 1 ? 0 : 999)});
    Object.defineProperty(docAgua, 'agua', {get: () =>
      (++leiturasAgua === 1 ? base.agua
        : {outer: [[0,0],[100,0],[100,100]]})});
    ok(costaMutante.ok && leiturasMeshes === 1 &&
       costaMutante.sample(1, 1) === -6 &&
       createCoast(docNivel).waterLevel === 0 &&
       !createCoast(docAgua).isWater(50, 50) &&
       createCoast(base).isWater(1, 1),
       'createCoast constrói da mesma fotografia validada (mutante lido 1x)');
  }
  ok(!createCoast({...base, meshes: []}).ok,
     'costa sem malha nenhuma reprova declarado (sem chão/parede fingido)');
  // Só visual/lateral ou 'chao' vertical (projeção XZ zero) escapava
  // dessa régua: ok=true com sampler null em todo ponto. Exige chão
  // utilizável; espuma/parede ao lado do fundo segue válida.
  const triCosta = {positions: [0,0,0, 10,0,0, 0,0,10], indices: [0,1,2]};
  for (const [nome, meshes] of [
      ['só espuma', [{id: 'espuma', kind: 'foam_strip', material: 'FOAM',
        collision: false, ...triCosta}]],
      ['só parede', [{id: 'parede', kind: 'quay_wall', material: 'cais_pedra',
        collision: true, ...triCosta}]],
      ['fundo vertical', [{id: 'fundo', kind: 'seabed',
        material: 'fundo_areia', collision: true,
        positions: [0,0,0, 10,0,0, 0,10,0], indices: [0,1,2]}]]]) {
    const v = validateCoast({...base, meshes});
    ok(!v.ok && v.problems.some(p => p.includes('sem chão utilizável')) &&
       !createCoast({...base, meshes}).ok,
       'costa ' + nome + ' reprova sem chão utilizável');
  }
  ok(createCoast({...base, meshes: [...base.meshes,
       {id: 'espuma', kind: 'foam_strip', material: 'FOAM',
        collision: false, ...triCosta}]}).ok,
     'costa com fundo + espuma segue válida');
  ok(!createCoast({...base, sea_clip: {triangles_xz: [0,0, 1,0, 0,1]}}).ok,
     'sea_clip sem indices reprova declarado');
  ok(!createCoast({...base, agua: {outer: [[0,0],[NaN,0],[10,10]]}}).ok,
     'anel com NaN reprova declarado');
  ok(!createCoast({...base, meshes: [{kind: 'seabed', material: 'fundo_areia',
    positions: [0,0,0, 1,0,0, 0,0,1], indices: [0,1,99]}]}).ok,
     'mesh da costa fora do intervalo reprova declarado');
  ok(!createCoast({...base, agua: {outer: [[0,0],[0,0],[0,0]]}}).ok,
     'anel de água degenerado reprova declarado');
  // Recorte do terreno (malha fora do validateCoast): índice fora do
  // intervalo/fracionário/esparso e vértice NaN/absurdo saíam "kept"
  // com o defeito intacto p/ colisão/visual. Reprova nomeado; malha
  // vazia, terra válida e opções null seguem como antes.
  const mar = createSeaIndex({triangles_xz: [0,0, 10,0, 0,10], indices: [0,1,2]});
  const tri = [0,0,0, 10,0,0, 0,0,10];
  for (const [nome, pos, idx] of [
      ['índice fora', tri, [0,1,99]], ['índice fracionário', tri, [0,1,1.5]],
      ['índice esparso', tri, [0,,2]], ['índice não-múltiplo de 3', tri, [0,1]],
      ['vértice NaN', [0,0,0, 10,0,0, 0,NaN,10], [0,1,2]],
      ['vértice absurdo', [0,0,0, 1e308,0,0, 0,0,10], [0,1,2]]])
    assert.throws(() => clipMeshBySea(pos, idx, mar),
      /clipMeshBySea: malha inválida/, nome);
  ok(clipMeshBySea(tri, [0,1,2], mar, null).stats.removed === 1 &&
     clipMeshBySea([20,0,20, 30,0,20, 20,0,30], [0,1,2], mar).stats.kept === 1 &&
     clipMeshBySea([], [], mar).stats.kept === 0,
     'recorte válido segue removendo mar, mantendo terra e aceitando vazia');
  assert.throws(() => clipMeshBySea(tri, [0,1,2], mar, {isWater: 'false'}),
    /isWater deve ser função/);
  ok(clipMeshBySea([0,0,0, 0,1,0, 0,2,0], [0,1,2], mar,
       {isWater: () => 'false'}).stats.kept === 1,
     "isWater 'false' (truthy) não remove face vertical");
  // Fronteira crua do recorte: getter hostil lançava 'boom' e
  // mutante validava são e era relido no recorte (vértice 1e308
  // virava Infinity no Float32 publicado; coordenada do mar
  // mutante mudava o recorte no meio, kept em vez de removed).
  // Fotografia única: hostil/revogado reprova nomeado, mutante é
  // lido 1× e o conferido é o publicado/recortado.
  const terra = [20,0,20, 30,0,20, 20,0,30];
  const posHostil = [...terra];
  Object.defineProperty(posHostil, '0', {get() { throw new Error('boom-pos'); }});
  const idxHostil = [0,1,2];
  Object.defineProperty(idxHostil, '0', {get() { throw new Error('boom-idx'); }});
  const revogada = Proxy.revocable([...terra], {}); revogada.revoke();
  for (const [nome, pos, idx] of [['positions hostil', posHostil, [0,1,2]],
      ['indices hostil', terra, idxHostil],
      ['positions revogada', revogada.proxy, [0,1,2]]])
    assert.throws(() => clipMeshBySea(pos, idx, mar),
      /clipMeshBySea: malha inválida/, nome);
  let leiturasPos = 0;
  const posMutante = [...terra];
  Object.defineProperty(posMutante, '0',
    {get() { leiturasPos++; return leiturasPos <= 1 ? 20 : 1e308; }});
  const recorteMutante = clipMeshBySea(posMutante, [0,1,2], mar);
  ok(leiturasPos === 1 && recorteMutante.positions[0] === 20 &&
     recorteMutante.stats.kept === 1,
     'positions mutante lido 1×, publica o conferido exato');
  let leiturasTri = 0;
  const trisMutantes = [[[0,0], [10,0], [0,10]]];
  Object.defineProperty(trisMutantes[0][0], '0',
    {get() { leiturasTri++; return leiturasTri <= 1 ? 0 : 1e308; }});
  const recorteMarMutante = clipMeshBySea(tri, [0,1,2],
    {tris: trisMutantes, near: mar.near});
  ok(leiturasTri === 1 && recorteMarMutante.stats.removed === 1,
     'coordenada do mar mutante lida 1×, recorta o conferido');
  const opHostil = {};
  Object.defineProperty(opHostil, 'isWater',
    {get() { throw new Error('boom-op'); }});
  assert.throws(() => clipMeshBySea(tri, [0,1,2], mar, opHostil),
    /isWater deve ser função/);
  const marHostil = {tris: mar.tris};
  Object.defineProperty(marHostil, 'near',
    {get() { throw new Error('boom-near'); }});
  assert.throws(() => clipMeshBySea(tri, [0,1,2], marHostil),
    /índice do mar inválido/);
  const candHostil = [0];
  Object.defineProperty(candHostil, '0',
    {get() { throw new Error('boom-cand'); }});
  assert.throws(() => clipMeshBySea(tri, [0,1,2],
    {tris: mar.tris, near: () => candHostil}),
    /candidato inválido/);
  ok(clipMeshBySea(new Float32Array(terra), new Uint32Array([0,1,2]), mar)
       .stats.kept === 1,
     'typed arrays seguem válidos no recorte');
  // Sampler do chão da costa lia a fronteira crua (elo restante da
  // régua do recorte): getter hostil em positions/índice e lista
  // revogada lançavam o erro cru, kind Symbol quebrava o rótulo da
  // mensagem e positions mutante validava y=2 e amostava y=999.
  const fundo = {kind: 'seabed', id: 'fundo',
    positions: [0,2,0, 10,2,0, 0,2,10], indices: [0,1,2]};
  const fundoHostil = {...fundo};
  Object.defineProperty(fundoHostil, 'positions',
    {get() { throw new Error('boom-fundo'); }});
  const listaHostil = [fundo];
  Object.defineProperty(listaHostil, '0',
    {get() { throw new Error('boom-lista'); }});
  const listaRevogada = Proxy.revocable([fundo], {}); listaRevogada.revoke();
  for (const [nome, meshes, padrao] of [
      ['positions hostil', [fundoHostil], /mesh inválida: seabed/],
      ['índice hostil', listaHostil, /mesh inválida/],
      ['kind Symbol', [{kind: Symbol('k'), positions: [0,0], indices: []}],
        /mesh inválida: symbol/],
      ['lista revogada', listaRevogada.proxy, /meshes deve ser array/],
      ['não-array', 'abc', /meshes deve ser array/]])
    assert.throws(() => createMeshSampler(meshes), padrao, nome);
  let leiturasFundo = 0;
  const fundoMutante = {kind: 'seabed', id: 'fundo', indices: [0,1,2]};
  Object.defineProperty(fundoMutante, 'positions', {get() {
    leiturasFundo++;
    return leiturasFundo === 1 ? [0,2,0, 10,2,0, 0,2,10]
      : [0,999,0, 10,999,0, 0,999,10];
  }});
  ok(leiturasFundo === 0 &&
     createMeshSampler([fundoMutante])(1, 1) === 2 && leiturasFundo === 1 &&
     createMeshSampler([fundo])(1, 1) === 2 &&
     createMeshSampler([])(1, 1) === null &&
     createMeshSampler([{kind: 'seabed',
       positions: new Float32Array(fundo.positions),
       indices: new Uint32Array([0,1,2])}])(1, 1) === 2,
     'sampler da costa: mutante lido 1× amostando o conferido, são exato');
}

// Críticos novos ruas/costa/streaming.
{
  const mesh = {layer: 'visual', role: 'sidewalk', collision: 'none',
    positions: [0,0,0, 1,0,0, 0,0,1], indices: [0,1,2]};
  ok(!validarAuthoredStreets({schema: 'boas/authored-streets-v1', approved: false,
    gates: {passed: 'false'}, meshes: [mesh]}).ok,
    "gates.passed 'false' (string) não aprova candidata");
  ok(!validarAuthoredStreets({schema: 'boas/authored-streets-v1', approved: false,
    gates: {passed: true}, meshes: [null]}).ok,
    'mesh nula reprova nomeada, sem lançar');
  // Vértice finito absurdo passava (só finitude era exigida) e virava
  // Infinity no Float32 do visual/colisor; teto exato segue válido.
  ok(!validarAuthoredStreets({schema: 'boas/authored-streets-v1', approved: false,
    gates: {passed: true, hard_errors: []},
    meshes: [{...mesh, positions: [0,0,0, 1e308,0,0, 0,0,1]}]}).ok &&
    validarAuthoredStreets({schema: 'boas/authored-streets-v1', approved: false,
      gates: {passed: true, hard_errors: []},
      meshes: [{...mesh, positions: [0,0,0, 50000,0,0, 0,0,1]}]}).ok,
    'vértice absurdo das ruas reprova; teto exato de 50 km segue válido');
  ok(boundsSetorCosta({id: '0_0', bounds_xz: [0, 0, NaN, 1]}).bounds_xz === null &&
     boundsSetorCosta({id: '1_1'}, {origin_xz: [0, 0], sector_size_m: -256}).bounds_xz === null,
     'bounds da costa malformados viram null declarado');
  // Bounds finitos absurdos passavam no validador local e o controlador
  // de setores lançava na montagem (sem fallback p/ merge global);
  // derivado com origem/tamanho absurdos gerava até Infinity.
  ok(boundsSetorCosta({id: '0_0', bounds_xz: [-1e308, 0, 1e308, 10]}).bounds_xz === null &&
     boundsSetorCosta({id: '1_1'}, {origin_xz: [0, 0], sector_size_m: 1e308}).bounds_xz === null &&
     boundsSetorCosta({id: '0_0'}, {origin_xz: [1e308, 0], sector_size_m: 256}).bounds_xz === null &&
     boundsSetorCosta({id: '2_3'}, {}).bounds_xz.join() === '0,0,256,256' &&
     boundsSetorCosta({id: '2_3'}, null).bounds_xz.join() === '0,0,256,256',
     'bounds absurdos da costa (declarado/derivado) viram null, válido/global null intactos');
  // Getter mutante/hostil: validava são e a cópia devolvia absurdo/
  // invertido fora da régua; hostil lançava em vez do null declarado
  // (fallback p/ merge global). Fotografia de leitura única manda.
  let leiturasBounds = 0;
  const boundsMutante = {id: '0_0', get bounds_xz() {
    leiturasBounds++; return leiturasBounds === 1 ? [0, 0, 10, 10] : [1e308, 0, -1e308, 10];
  }};
  const arrMutante = [0, 0, 10, 10];
  let leiturasElemento = 0;
  Object.defineProperty(arrMutante, '2', {get() {
    leiturasElemento++; return leiturasElemento === 1 ? 10 : 1e308;
  }});
  ok(boundsSetorCosta(boundsMutante, {}).bounds_xz.join() === '0,0,10,10' &&
     leiturasBounds === 1 &&
     boundsSetorCosta({id: '0_0', bounds_xz: arrMutante}, {}).bounds_xz.join() === '0,0,10,10' &&
     boundsSetorCosta({id: '0_0', get bounds_xz() { throw new Error('boom'); }}, {}).bounds_xz === null &&
     boundsSetorCosta({get id() { throw new Error('boom'); }}, {}).bounds_xz === null &&
     // id sem-protótipo/toString hostil lançava no String(id) cru.
     boundsSetorCosta({id: Object.create(null)}, {}).bounds_xz === null &&
     boundsSetorCosta({id: {toString() { throw new Error('boom'); }}}, {}).bounds_xz === null &&
     boundsSetorCosta({id: '2_3' + 'x'.repeat(100000)}, {}).bounds_xz === null &&
     boundsSetorCosta({id: '2_3'}, {get origin_xz() { throw new Error('boom'); }}).bounds_xz === null &&
     boundsSetorCosta({id: '0_0', bounds_xz: [0, 0, 10, 10]}, {}).bounds_xz.join() === '0,0,10,10',
     'bounds da costa: mutante lido 1× com fotografia exata, hostil vira null sem lançar');
  // Bounds revogado lançava no Array.isArray cru e esparso gigante era
  // espalhado antes da checagem de comprimento (sonda: 20M em ~0,3 s),
  // derrubando/atrasando o fallback p/ merge global. Fotografia SSOT
  // do controlador confere comprimento primeiro: null imediato.
  const boundsRevogado = Proxy.revocable([0, 0, 10, 10], {});
  boundsRevogado.revoke();
  const boundsEsparso = [];
  boundsEsparso.length = 20_000_000;
  boundsEsparso[0] = 0; boundsEsparso[1] = 0; boundsEsparso[2] = 10; boundsEsparso[3] = 10;
  ok(boundsSetorCosta({id: '0_0', bounds_xz: boundsRevogado.proxy}, {}).bounds_xz === null &&
     boundsSetorCosta({id: '0_0', bounds_xz: boundsEsparso}, {}).bounds_xz === null &&
     boundsSetorCosta({id: '0_0', bounds_xz: [0, 0, 10, 10]}, {}).bounds_xz.join() === '0,0,10,10',
     'bounds da costa revogado/esparso gigante vira null sem lançar, são exato');
  // COSTA_GRADE era freeze raso: origemXz mutável deslocava os bounds
  // derivados de todo setor sem metadado p/ todo consumidor.
  ok(Object.isFrozen(COSTA_GRADE) && Object.isFrozen(COSTA_GRADE.origemXz) &&
     COSTA_GRADE.origemXz.join() === '-512,-768' && COSTA_GRADE.tamanhoM === 256 &&
     boundsSetorCosta({id: '2_3'}, {}).bounds_xz.join() === '0,0,256,256',
     'grade da costa congelada fundo, bounds derivado exato');

  // ligarColisao: replay que lança não marca ligada; retry religa.
  const { fetchFn } = await pacoteRuas();
  const { doc } = await carregarRedeAutoral(fetchFn, '/rede/manifest.json',
    { posicaoInicial: [20, 10, 20], permanenciaMinimaMs: 0 });
  ok(ligarColisaoStreaming(doc, {}).ligado === false &&
     ligarColisaoStreaming(doc, null).ligado === false,
     'ligarColisao sem alvos (ou alvos null) não marca ligada nem lança');
  // Alvo sem métodos (ou só com adicionar, sem remover) marcava ligada
  // sem collider/suporte e bloqueava o retry com alvo real.
  ok(ligarColisaoStreaming(doc, { physics: {} }).ligado === false &&
     ligarColisaoStreaming(doc, { player: { adicionarSuperficiesSuporte() {} } }).ligado === false &&
     doc.streaming.colisaoLigada === false,
     'ligarColisao com alvo incompleto não marca ligada');
  let falhar = true;
  const physics = { adicionarColisores() {
      if (falhar) throw new Error('rapier falhou'); },
    removerColisores() {} };
  assert.throws(() => ligarColisaoStreaming(doc, { physics }), /rapier falhou/);
  falhar = false;
  ok(ligarColisaoStreaming(doc, { physics }).ligado === true,
     'retry de ligarColisao após falha do replay religa de verdade');
  doc.streaming.controlador.dispose();
}
{
  // Setor distante com índice fora dos vértices: boot carrega (não
  // baixou), mas ensureReadyAt rejeita em vez de residente quebrado.
  const glob = JSON.stringify({generated_by: 't', decals: [], navigation: {},
    road_network: {}, building_collision: {}});
  const mkBin = (idx) => { const b = new ArrayBuffer(64);
    new Float32Array(b, 0, 9).set([0,0,0, 1,0,0, 0,0,1]);
    new Uint32Array(b, 36, 3).set(idx); return b; };
  const setorDef = (id, x0) => ({id, file: id + '.bin', bytes: 64, sha256: 'x',
    bounds_xz: [x0, 0, x0 + 100, 100],
    meshes: [{role: 'sidewalk', layer: 'visual', positions: [0, 9], indices: [36, 3]}]});
  const man = {schema: 'authored-streets-network-package/v1', approved: false,
    status: 'candidate', gates: {passed: true, hard_errors: []},
    source: {doc_sha256: 'x'},
    global: {file: 'global.json', bytes: glob.length, sha256: 'x'},
    sectors: [setorDef('perto', 0), setorDef('longe', 1000)]};
  const fetchFn = async (url) => ({ok: true, status: 200,
    text: async () => JSON.stringify(man),
    arrayBuffer: async () => url.endsWith('global.json')
      ? new TextEncoder().encode(glob).buffer
      : mkBin(url.endsWith('perto.bin') ? [0,1,2] : [0,1,99])});
  const { doc } = await carregarRedeAutoral(fetchFn, '/rede/manifest.json',
    {verificarHash: false, posicaoInicial: {x: 10, z: 10}});
  ok(Boolean(doc), 'boot sem baixar setor distante malformado');
  await assert.rejects(() => doc.streaming.ensureReadyAt({x: 1050, z: 50}),
    /índice fora dos vértices/);
  ok(!doc.streaming.stats().residentes.includes('longe'),
     'setor distante malformado não vira residente');
  doc.streaming.controlador.dispose();
}
{
  // Setor do spawn com meshes vazio no manifesto: reprova na carga em
  // vez de residente "pronto" sem chão/visual (outro setor válido
  // supria o doc.meshes e escondia o buraco no ponto).
  const glob = JSON.stringify({generated_by: 't', decals: [], navigation: {},
    road_network: {}, building_collision: {}});
  const bin = new ArrayBuffer(64);
  new Float32Array(bin, 0, 9).set([0,0,0, 1,0,0, 0,0,1]);
  new Uint32Array(bin, 36, 3).set([0,1,2]);
  const man = {schema: 'authored-streets-network-package/v1', approved: false,
    status: 'candidate', gates: {passed: true, hard_errors: []},
    source: {doc_sha256: 'x'},
    global: {file: 'global.json', bytes: glob.length, sha256: 'x'},
    sectors: [
      {id: 'perto', file: 'perto.bin', bytes: 0, sha256: 'x',
       bounds_xz: [0, 0, 100, 100], meshes: []},
      {id: 'longe', file: 'longe.bin', bytes: 64, sha256: 'x',
       bounds_xz: [1000, 0, 1100, 100],
       meshes: [{role: 'sidewalk', layer: 'visual',
         positions: [0, 9], indices: [36, 3]}]}]};
  const fetchFn = async (url) => ({ok: true, status: 200,
    text: async () => JSON.stringify(man),
    arrayBuffer: async () => url.endsWith('global.json')
      ? new TextEncoder().encode(glob).buffer : bin});
  const r = await carregarRedeAutoral(fetchFn, '/rede/manifest.json',
    {verificarHash: false, posicaoInicial: {x: 10, z: 10}});
  ok(!r.doc && /setor inválido\/duplicado no manifesto: perto/.test(r.resumo.erro),
     'setor com meshes vazio reprova nomeando: ' + r.resumo.erro);
}
{
  // Mesmo binário em dois setores (bounds distintos): as mesmas
  // malhas carregavam duas vezes e o segundo setor declarava pronto
  // onde o chão dele não está. Reprova no manifesto, sem baixar nada.
  const glob = JSON.stringify({generated_by: 't', decals: [], navigation: {},
    road_network: {}, building_collision: {}});
  const mesh = {role: 'sidewalk', layer: 'visual',
    positions: [0, 9], indices: [36, 3]};
  const man = {schema: 'authored-streets-network-package/v1', approved: false,
    status: 'candidate', gates: {passed: true, hard_errors: []},
    source: {doc_sha256: 'x'},
    global: {file: 'global.json', bytes: glob.length, sha256: 'x'},
    sectors: [
      {id: 'perto', file: 'mesmo.bin', bytes: 64, sha256: 'x',
       bounds_xz: [0, 0, 100, 100], meshes: [mesh]},
      {id: 'longe', file: 'mesmo.bin', bytes: 64, sha256: 'x',
       bounds_xz: [1000, 0, 1100, 100], meshes: [mesh]}]};
  const baixados = [];
  const fetchFn = async (url) => { baixados.push(url); return {ok: true,
    status: 200, text: async () => JSON.stringify(man),
    arrayBuffer: async () => new ArrayBuffer(64)}; };
  const r = await carregarRedeAutoral(fetchFn, '/rede/manifest.json',
    {verificarHash: false});
  ok(!r.doc && /setor inválido\/duplicado no manifesto: longe/.test(r.resumo.erro) &&
     baixados.length === 1,
     'arquivo de setor duplicado reprova nomeando sem baixar binário: ' +
     r.resumo.erro);
}
{
  // Costa com setor duplicado no manifesto reprova na carga.
  const sec = JSON.stringify({id: '0_0', meshes: [{id: 'm', kind: 'seabed', material: 'fundo_areia',
    collision: true, positions: [0,0,0, 1,0,0, 0,0,1], indices: [0,1,2]}]});
  const sha = await sha256(new TextEncoder().encode(sec).buffer);
  const glob = {schema: 'boas/coast-authored-v1', approved: false, water_level_m: 0,
    agua: {outer: [[0,0],[10,0],[10,10]]}, sea_clip: {triangles_xz: [], indices: []},
    setores: [0, 1].map(() => ({id: '0_0', file: 's.json',
      bytes: sec.length, sha256: sha}))};
  const fetchFn = async (url) => ({ok: true, status: 200,
    headers: {get: () => 'application/json'},
    arrayBuffer: async () => new TextEncoder().encode(
      url.endsWith('global.json') ? JSON.stringify(glob) : sec).buffer});
  const r = await carregarCostaSetores(fetchFn, '/costa/');
  ok(!r.costa && /duplicado/.test(r.erro),
     'costa com setor duplicado reprova nomeando: ' + r.erro);
}

{
  // Coordenada/casco/nível finitos absurdos passavam no validateCoast e
  // os índices de grade iteravam ~1e306 células (trava/OOM no boot).
  const base = {schema: 'boas/coast-authored-v1', approved: false,
    water_level_m: 0.35, agua: {outer: [[0,0],[10,0],[10,10],[0,10]]},
    sea_clip: {triangles_xz: [], indices: []},
    meshes: [{kind: 'seabed', material: 'fundo_areia', collision: true,
      positions: [0,-6,0, 10,-6,0, 0,-6,10], indices: [0,1,2]}]};
  ok(validateCoast(base).ok && createCoast(base).ok,
     'costa sintética válida segue ok');
  const absurdos = [
    {...base, agua: {outer: [[0,0],[10,0],[0,1e308]]}},
    {...base, sea_clip: {triangles_xz: [0,0, 1e308,0, 0,10], indices: [0,1,2]}},
    {...base, meshes: [{kind: 'seabed', material: 'fundo_areia',
      positions: [0,0,0, 1e308,0,0, 0,0,1], indices: [0,1,2]}]},
    {...base, boat: {casco: {comprimento_m: 1e308, boca_m: 2.2}}},
    {...base, water_level_m: 1e308},
  ];
  for (const doc of absurdos) {
    const v = validateCoast(doc);
    ok(!v.ok && !createCoast(doc).ok,
       'costa absurda reprova nomeada sem travar: ' + v.problems.join(';'));
  }
  const teto = {...base, agua: {outer: [[0,0],[50000,0],[50000,10],[0,10]]}};
  ok(validateCoast(teto).ok, 'anel no teto exato de 50 km segue válido');
  // Array esparso: every()/some()/map() pulam buracos — anel esparso
  // lançava TypeError no validador e obstáculo esparso aprovava no
  // gate p/ hullClear lançar lendo bounds de undefined.
  const anelEsparso = {...base, agua: {outer: [[0,0],[10,0],,[0,10]]}};
  const vEsparso = validateCoast(anelEsparso);
  ok(!vEsparso.ok && !createCoast(anelEsparso).ok,
     'anel de água esparso reprova nomeado sem lançar: ' +
     vEsparso.problems.join(';'));
  const obstEsparso = {...base, boat: {obstaculos: new Array(1)}};
  const vObst = validateCoast(obstEsparso);
  ok(!vObst.ok && vObst.problems.some(p => p.includes('obstaculos')) &&
     !createCoast(obstEsparso).ok,
     'obstáculo do barco esparso reprova nomeado: ' + vObst.problems.join(';'));
  const obstBom = createCoast({...base,
    agua: {outer: [[0,0],[20,0],[20,20],[0,20]]},
    boat: {obstaculos: [[[4,4],[6,4],[6,6],[4,6]]]}});
  ok(obstBom.ok && !obstBom.boat.hullClear(5, 5, 0).ok &&
     obstBom.boat.hullClear(15, 15, 0).ok,
     'obstáculo válido segue bloqueando o casco e liberando fora dele');
}

{
  // Setor distante com coordenada absurda no binário (Float32 1e30):
  // não passa pelo validador do boot, então a régua tem de estar na
  // carga do setor — ensureReadyAt rejeita, nada vira residente.
  const glob = JSON.stringify({generated_by: 't', decals: [], navigation: {},
    road_network: {}, building_collision: {}});
  const mkBin = (x) => { const b = new ArrayBuffer(64);
    new Float32Array(b, 0, 9).set([0,0,0, x,0,0, 0,0,1]);
    new Uint32Array(b, 36, 3).set([0,1,2]); return b; };
  const setorDef = (id, x0) => ({id, file: id + '.bin', bytes: 64, sha256: 'x',
    bounds_xz: [x0, 0, x0 + 100, 100],
    meshes: [{role: 'sidewalk', layer: 'visual', positions: [0, 9], indices: [36, 3]}]});
  const man = {schema: 'authored-streets-network-package/v1', approved: false,
    status: 'candidate', gates: {passed: true, hard_errors: []},
    source: {doc_sha256: 'x'},
    global: {file: 'global.json', bytes: glob.length, sha256: 'x'},
    sectors: [setorDef('perto', 0), setorDef('longe', 1000)]};
  const fetchFn = async (url) => ({ok: true, status: 200,
    text: async () => JSON.stringify(man),
    arrayBuffer: async () => url.endsWith('global.json')
      ? new TextEncoder().encode(glob).buffer
      : mkBin(url.endsWith('perto.bin') ? 1 : 1e30)});
  const { doc } = await carregarRedeAutoral(fetchFn, '/rede/manifest.json',
    {verificarHash: false, posicaoInicial: {x: 10, z: 10}});
  ok(Boolean(doc), 'boot sem baixar setor distante absurdo');
  await assert.rejects(() => doc.streaming.ensureReadyAt({x: 1050, z: 50}),
    /positions inválido/);
  ok(!doc.streaming.stats().residentes.includes('longe'),
     'setor distante absurdo não vira residente');
  doc.streaming.controlador.dispose();
}

// Chão oficial (groundSurface, composto com a costa): dado absurdo
// travava o boot no laço de células (~1e306 iterações, x++ sem avançar)
// e NaN/índice fora sumia em silêncio. Fail-closed nomeado; triângulo
// grande válido vai p/ lista sempre testada, sem explodir a grade.
{
  const tri = (role, y, s = 10) => ({role,
    positions: [-s, y, -s, s, y, -s, 0, y, s], indices: [0, 1, 2]});
  const chao = criarAmostradorChao([tri('terrain', 2), tri('road', 5)]);
  ok(chao.sample(0, 0) === 5 && chao.sample(0, 0, 3) === 2 &&
     chao.sample(0, 0, Infinity, true) === 5 && chao.sample(100, 100) === null &&
     chao.sample(NaN, 0) === null,
     'chão oficial: maior Y/teto/roadOnly/fora/NaN');
  const grande = criarAmostradorChao([tri('terrain', 7, 40000)]);
  ok(grande.grandes === 1 && grande.sample(0, 0) === 7 &&
     grande.sample(30000, 0) === null,
     'triângulo grande válido amostra sem grade explodida');
  for (const meshes of [
    [{role: 'terrain', positions: [-1e308, 0, 0, 1e308, 0, 0, 0, 0, 1], indices: [0, 1, 2]}],
    [{role: 'terrain', positions: [0, 0, 0, NaN, 0, 0, 0, 0, 1], indices: [0, 1, 2]}],
    [{role: 'terrain', positions: [0, 0, 0, 1, 0, 0, 0, 0, 1], indices: [0, 1, 9]}],
    [{role: 'terrain', positions: [0, 0, 0, 1, 0, 0, 0, 0, 1], indices: [0, 1]}],
    [], null,
  ]) assert.throws(() => criarAmostradorChao(meshes), /superfícies oficiais/);
  ok(true, 'chão oficial absurdo/NaN/índice fora reprova nomeado (sem travar boot)');
  // Esparsa: forEach pulava o buraco e a mesh faltante sumia em
  // silêncio; [,,] nascia amostrador vazio. Só degenerado em XZ
  // (parede) idem: sample null em todo ponto com boot "carregado".
  const parede = {role: 'terrain',
    positions: [0, 0, 0, 10, 0, 0, 0, 10, 0], indices: [0, 1, 2]};
  for (const meshes of [[tri('terrain', 2), , tri('road', 5)], [, ,], [parede]])
    assert.throws(() => criarAmostradorChao(meshes), /superfícies oficiais/);
  const misto = criarAmostradorChao([parede, tri('terrain', 3)]);
  ok(misto.triangulos === 1 && misto.sample(0, 0) === 3,
     'chão oficial esparso/só-degenerado reprova; degenerado ao lado de chão segue');
  // Fotografia única: a validação lia positions/indices crus e a
  // montagem relia — mutante validava y=2 e amostava y=999, hostil
  // lançava o erro cru (inclusive role, só rótulo) em vez de
  // reprovar nomeado. O validado é o amostrado, lido 1×.
  let leiturasPos = 0;
  const meshMutante = {role: 'terrain', indices: [0, 1, 2],
    get positions() { leiturasPos++;
      return leiturasPos === 1 ? [-10, 2, -10, 10, 2, -10, 0, 2, 10]
        : [-10, 999, -10, 10, 999, -10, 0, 999, 10]; }};
  const foto = criarAmostradorChao([meshMutante]);
  ok(foto.sample(0, 0) === 2 && leiturasPos === 1,
     'chão oficial mutante: fotografia validada é a amostrada, lida 1×');
  const posHostil = [-10, 2, -10, 10, 2, -10, 0, 2, 10];
  Object.defineProperty(posHostil, '1', {get() { throw new Error('boom'); }});
  const meshesHostil = [tri('terrain', 2), tri('road', 5)];
  Object.defineProperty(meshesHostil, '0', {get() { throw new Error('boom'); }});
  for (const meshes of [
    [{role: 'road', get positions() { throw new Error('boom'); }, indices: [0, 1, 2]}],
    [{role: 'terrain', positions: posHostil, indices: [0, 1, 2]}],
    [{role: Symbol('x'), positions: [0, 0, 0], indices: [0, 1]}],
    meshesHostil,
  ]) assert.throws(() => criarAmostradorChao(meshes), /superfícies oficiais/);
  const semRole = criarAmostradorChao([{get role() { throw new Error('boom'); },
    positions: [-10, 4, -10, 10, 4, -10, 0, 4, 10], indices: [0, 1, 2]}]);
  ok(semRole.sample(0, 0) === 4 && semRole.sample(0, 0, Infinity, true) === null &&
     criarAmostradorChao([tri('terrain', 9), tri('road', 5)])
       .sample(0, 0, Infinity, 'false') === 9 &&
     chao.sample(1e308, 0) === null,
     'chão oficial hostil reprova nomeado; role ilegível vale ausente, roadOnly só true');
  // Teto de contagem SSOT: positions/indices/meshes esparsos com
  // length de 50 milhões travavam o boot fotografando buraco.
  // Acima do teto reprova nomeado; no teto exato segue amostrando.
  const posGigante = new Array(50_000_000);
  posGigante[0] = 0; posGigante[1] = 0; posGigante[2] = 0;
  const idxGigante = new Array(50_000_000);
  idxGigante[0] = 0; idxGigante[1] = 1; idxGigante[2] = 2;
  const meshesGigante = new Array(50_000_000);
  meshesGigante[0] = tri('terrain', 2);
  for (const meshes of [
    [{role: 'terrain', positions: posGigante, indices: [0, 1, 2]}],
    [{role: 'terrain', positions: tri('terrain', 2).positions,
      indices: idxGigante}],
    meshesGigante,
  ]) assert.throws(() => criarAmostradorChao(meshes),
    /superfícies oficiais/);
  const posTeto = tri('terrain', 6).positions;
  posTeto.length = 999_999; // múltiplo de 3 dentro do teto de 1 milhão
  posTeto.fill(0, 9);
  ok(criarAmostradorChao([{role: 'terrain', positions: posTeto,
       indices: [0, 1, 2]}]).sample(0, 0) === 6,
     'chão oficial: lista gigante reprova nomeado sem travar, teto exato segue');
}

// Fronteira terrain.js (chão composto com a costa): consulta que lança
// derrubava o quadro, 'false' truthy virava água e altura absurda/
// string passava crua p/ nado/barco/veículo/restore. Só true de
// verdade e altura finita no teto SSOT; resto é ausência declarada.
{
  configureWaterQuery(() => 'false');
  assert.equal(isWaterAt(0, 0), false);
  configureWaterQuery(() => { throw new Error('boom'); });
  assert.equal(isWaterAt(0, 0), false);
  configureWaterQuery(() => true);
  ok(isWaterAt(0, 0) === true && isWaterAt(50000, 0) === true &&
     isWaterAt(1e308, 0) === false && isWaterAt(NaN, 0) === false,
     'isWaterAt: só true de verdade, coordenada absurda nem consulta');
  configureGroundSurface({sample: (x, z, teto, road) => road ? 5 : 2,
    source: 'oficial+costa'});
  ok(sampleRoadHeight(0, 0) === 5 && sampleTerrainHeight(0, 0) === 2 &&
     terrainSourceAt() === 'oficial+costa',
     'terrain válido: rua/terreno/source exatos');
  for (const surface of [
    {sample: () => 1e308, source: {x: 1}},
    {sample: () => '5'},
    {sample: () => { throw new Error('boom'); }},
    {sample: 'nao-funcao'},
    {get sample() { throw new Error('getter'); },
     get source() { throw new Error('getter'); }},
  ]) {
    configureGroundSurface(surface);
    assert.equal(sampleTerrainHeight(0, 0), null);
    assert.equal(sampleRoadHeight(0, 0), null);
    assert.equal(terrainSourceAt(), 'pending');
  }
  configureGroundSurface({sample: () => -5, source: 'teste'});
  ok(sampleGameplayGround(0, 0, 0) === -5 &&
     sampleTerrainHeight(50000, 0) === -5 &&
     sampleTerrainHeight(50001, 0) === null &&
     sampleGameplayGround(0, 0, NaN) === null,
     'terrain quebrado vira ausência; válido/teto exato seguem');
  configureGroundSurface(null);
  configureWaterQuery(null);
}

// Índice de suporte (streaming dinâmico): triângulo pequeno com
// coordenada finita absurda travava o laço de células para sempre
// (índice da célula em magnitude onde gx++ não avança); opção inválida
// idem. Fora do teto SSOT não suporta; válido e teto exato seguem.
{
  const X = 1e17;
  const absurdo = createSupportIndex([
    {positions: [X, 0, 0, X + 32, 0, 0, X, 0, 32], indices: [0, 1, 2]},
    {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]},
  ]);
  ok(absurdo.stats.triangles === 1 && absurdo.supported(2, 2, 0) &&
     !absurdo.supported(X + 4, 4, 0),
     'suporte: coordenada absurda ignorada sem travar, válido segue');
  const teto = createSupportIndex([
    {positions: [49990, 0, 0, 50000, 0, 0, 49990, 0, 10], indices: [0, 1, 2]}]);
  ok(teto.supported(49992, 2, 0), 'suporte: teto exato de 50 km segue válido');
  for (const opcoes of [{cellSize: 0}, {cellSize: NaN}, {cellSize: -2},
                        {cellSize: 1e-308}, {cellSize: 1e308},
                        {maxCellsPerTriangle: NaN},
                        {maxCellsPerTriangle: 1e308}]) {
    const idx = createSupportIndex([
      {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]}], opcoes);
    assert.ok(idx.supported(2, 2, 0), JSON.stringify(opcoes));
    if ('cellSize' in opcoes) assert.equal(idx.stats.cellSize, 4);
  }
  // maxCells absurdo não desliga o `large`: triângulo válido de
  // 20 km segue sempre testado, sem iterar milhões de células.
  const grande = createSupportIndex([
    {positions: [0, 0, 0, 20000, 0, 0, 0, 0, 20000], indices: [0, 1, 2]}],
    {maxCellsPerTriangle: 1e308});
  assert.equal(grande.stats.large, 1);
  assert.equal(grande.stats.entries, 0);
  assert.ok(grande.supported(100, 100, 0));
  // Opção válida segue exata (cellSize 2 das ruas autorais).
  const valida = createSupportIndex([
    {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]}],
    {cellSize: 2, maxCellsPerTriangle: 4096});
  assert.equal(valida.stats.cellSize, 2);
  assert.ok(valida.supported(2, 2, 0));
  ok(true, 'suporte: opção inválida/absurda cai no padrão sem travar nem perder chão');
  // Getter hostil/mutante nas opções e na mesh: mutante validava
  // cellSize 4 e entregava 0 (laço em Infinity) ou teto são e
  // entregava 1e308 (milhões de células); hostil derrubava o índice
  // inteiro, inclusive a mesh sã ao lado. Fotografia lida 1×:
  // ilegível vale padrão/ausente, são segue suportando.
  const chaoSao = {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]};
  let leiturasCell = 0;
  const mutCell = createSupportIndex([chaoSao],
    {get cellSize() { leiturasCell++; return leiturasCell < 4 ? 4 : 0; }});
  assert.equal(leiturasCell, 1);
  assert.equal(mutCell.stats.cellSize, 4);
  assert.ok(mutCell.supported(2, 2, 0));
  let leiturasTeto = 0;
  const mutTeto = createSupportIndex(
    [{positions: [0, 0, 0, 20000, 0, 0, 0, 0, 20000], indices: [0, 1, 2]}],
    {get maxCellsPerTriangle() {
      leiturasTeto++; return leiturasTeto < 4 ? 256 : 1e308; }});
  assert.equal(leiturasTeto, 1);
  assert.equal(mutTeto.stats.large, 1);
  assert.equal(mutTeto.stats.entries, 0);
  const hostil = createSupportIndex([
    {get positions() { throw new Error('boom'); }},
    {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10],
     get indices() { throw new Error('boom'); }},
    {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: ['0', '1', '2']},
    {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, Symbol('x')]},
    chaoSao,
  ], {get cellSize() { throw new Error('boom'); },
      get maxCellsPerTriangle() { throw new Error('boom'); }});
  assert.equal(hostil.stats.cellSize, 4);
  assert.equal(hostil.stats.triangles, 1);
  assert.ok(hostil.supported(2, 2, 0));
  assert.equal(createSupportIndex({}).stats.triangles, 0);
  assert.equal(createSupportIndex('abc').stats.triangles, 0);
  // Proxy revogado: o próprio Array.isArray lança nele — surfaces/
  // positions/indices revogados derrubavam o índice inteiro em vez
  // de valer ausentes com a mesh sã ao lado suportando.
  const revogarSup = (v) => { const p = Proxy.revocable(v, {});
    p.revoke(); return p.proxy; };
  assert.equal(createSupportIndex(revogarSup([chaoSao])).stats.triangles, 0);
  const revogadas = createSupportIndex([
    {positions: revogarSup([...chaoSao.positions]), indices: [0, 1, 2]},
    {positions: chaoSao.positions, indices: revogarSup([0, 1, 2])},
    chaoSao,
  ]);
  assert.equal(revogadas.stats.triangles, 1);
  assert.ok(revogadas.supported(2, 2, 0));
  ok(true, 'suporte: getter hostil/mutante/revogado degrada sem travar nem perder o são');
  // Teto de contagem SSOT: surfaces/indices esparsos de 50 milhões
  // travavam a criação fotografando buraco, mesmo com o são no
  // índice 0. Lista gigante vale ilegível inteira; mesh gigante
  // sai sem apagar a sã ao lado; teto exato segue suportando.
  const surfacesGigante = new Array(50_000_000);
  surfacesGigante[0] = chaoSao;
  assert.equal(createSupportIndex(surfacesGigante).stats.triangles, 0);
  const idxGiganteSup = new Array(50_000_000);
  idxGiganteSup[0] = 0; idxGiganteSup[1] = 1; idxGiganteSup[2] = 2;
  const mistaGigante = createSupportIndex([
    {positions: chaoSao.positions, indices: idxGiganteSup}, chaoSao]);
  assert.equal(mistaGigante.stats.triangles, 1);
  assert.ok(mistaGigante.supported(2, 2, 0));
  const surfacesTeto = new Array(1_000_000);
  surfacesTeto[0] = chaoSao;
  ok(createSupportIndex(surfacesTeto).supported(2, 2, 0),
     'suporte: lista gigante ilegível sem travar, sã ao lado e teto exato seguem');
  // y presente mas ilegível não é consulta de planta: só patamar da
  // Alta (68) no índice, e y NaN/Infinity/string/objeto autorizava
  // como se fosse sem y. Planta (null/ausente) e y são seguem.
  const soAlta = createSupportIndex([
    {positions: [0, 68, 0, 10, 68, 0, 0, 68, 10], indices: [0, 1, 2]}]);
  for (const y of [NaN, Infinity, -Infinity, '68', 'false', true, {}])
    assert.equal(soAlta.supported(2, 2, y), false, 'y ilegível: ' + String(y));
  ok(soAlta.supported(2, 2) && soAlta.supported(2, 2, null) &&
     soAlta.supported(2, 2, 68) && !soAlta.supported(2, 2, 7),
     'suporte: planta sem y e janela de y são seguem exatos');
}

// Amostrador de pista/malhas autorais: triângulo grande válido no
// teto de 50 km iterava bilhões de células de 2 m na criação (sonda:
// 4 km de vão já passava de 3 s) e travava veículo/spawn. Grande vai
// p/ lista sempre testada; NaN/absurdo/índice quebrado não inventa
// altura nem trava, e malha pequena segue na grade.
{
  const grande = amostradorMalhas([
    {positions: [-2000, 5, -2000, 2000, 5, -2000, 0, 5, 2000], indices: [0, 1, 2]},
    {positions: [0, 9, 0, 10, 9, 0, 0, 9, 10], indices: [0, 1, 2]},
  ]);
  ok(grande(1, 1) === 9 && grande(-1000, -1000) === 5 &&
     grande(3000, 3000) === null && grande(NaN, 0) === null,
     'amostrador autoral: triângulo grande amostra sem grade explodida');
  const quebrado = amostradorMalhas([
    {positions: [NaN, 5, 0, 10, 5, 0, 0, 5, 10], indices: [0, 1, 2]},
    {positions: [-1e308, 5, 0, 1e308, 5, 0, 0, 5, 10], indices: [0, 1, 2]},
    {positions: [0, 5, 0, 10, 5, 0, 0, 5, 10], indices: [0, 1, 9]},
    null,
  ]);
  ok(quebrado(1, 1) === null && amostradorMalhas(null)(0, 0) === null,
     'amostrador autoral: NaN/absurdo/índice quebrado sem chão inventado');
  // Fronteira revogada/hostil: lista/malha/positions/doc revogados
  // ou com getter hostil lançavam o erro cru e derrubavam o
  // amostrador do veículo/spawn, inclusive a malha sã ao lado.
  // Ilegível vale ausente declarado (null); são segue exato.
  const revogar = (v) => { const p = Proxy.revocable(v, {}); p.revoke(); return p.proxy; };
  const pistaTri = {layer: 'visual', role: 'carriageway',
    positions: [0, 5, 0, 10, 5, 0, 0, 5, 10], indices: [0, 1, 2]};
  ok(amostradorMalhas(revogar([pistaTri]))(1, 1) === null &&
     amostradorMalhas([{get positions() { throw new Error('boom'); },
       indices: [0, 1, 2]}, pistaTri])(1, 1) === 5 &&
     amostradorMalhas([{positions: revogar(pistaTri.positions),
       indices: [0, 1, 2]}, pistaTri])(1, 1) === 5,
     'amostrador autoral: malha revogada/hostil não derruba a sã ao lado');
  ok(amostradorPista(revogar({meshes: [pistaTri]}))(1, 1) === null &&
     amostradorPista({get meshes() { throw new Error('boom'); }})(1, 1) === null &&
     amostradorPista({meshes: [{layer: 'visual',
       get role() { throw new Error('boom'); }}, pistaTri]})(1, 1) === 5 &&
     amostradorPista({meshes: [pistaTri]})(1, 1) === 5,
     'amostrador de pista: doc revogado/hostil declara sem pista, são exato');
}

// Kind da costa fora do vocabulário ou collision divergente passava
// no validateCoast: malha visível sem colisão/sampler (parede, fundo,
// deck) ou sampler declarando chão sem física. Material idem: typo/
// ausente/trocado caía no cinza de fallback do runtime (ou FOAM no
// fundo transparente, pedra na espuma) sem reprovação. Fail-closed
// nomeado; kind/collision/material do gerador segue válido.
{
  const tri = {positions: [0,0,0, 10,0,0, 0,0,10], indices: [0,1,2]};
  const base = {schema: 'boas/coast-authored-v1', approved: false,
    water_level_m: 0, agua: {outer: [[0,0],[10,0],[10,10],[0,10]]},
    sea_clip: {triangles_xz: [], indices: []}};
  for (const m of [
    {id: 'parede', kind: 'quay_wal', collision: true, ...tri},
    {id: 'herdado', kind: 'constructor', collision: true, ...tri},
    {id: 'fundo', kind: 'seabed', material: 'fundo_areia', collision: false, ...tri},
    {id: 'deck', kind: 'pier_deck', material: 'pier_madeira', collision: 'true', ...tri},
    {id: 'espuma', kind: 'foam_strip', material: 'FOAM', collision: true, ...tri},
    {id: 'fundo-typo', kind: 'seabed', material: 'fundo-areia', collision: true, ...tri},
    {id: 'fundo-sem-material', kind: 'seabed', collision: true, ...tri},
    {id: 'fundo-espuma', kind: 'seabed', material: 'FOAM', collision: true, ...tri},
    {id: 'espuma-pedra', kind: 'foam_strip', material: 'cais_pedra', collision: false, ...tri},
    {id: Object.create(null), kind: 'seabed',
     material: Object.create(null), collision: true, ...tri},
  ]) {
    const v = validateCoast({...base, meshes: [m]});
    ok(!v.ok && v.problems.some(p => p.includes('kind/collision/material')) &&
       !createCoast({...base, meshes: [m]}).ok,
       'costa kind/collision/material inválido reprova nomeado: ' +
       (typeof m.id === 'string' ? m.id : 'sem-prototipo'));
  }
  const boa = createCoast({...base, meshes: [
    {id: 'fundo', kind: 'seabed', material: 'fundo_areia', collision: true, ...tri},
    {id: 'parede', kind: 'quay_wall', material: 'cais_pedra', collision: true, ...tri},
    {id: 'espuma', kind: 'foam_strip', material: 'FOAM', collision: false, ...tri}]});
  const aplicado = aplicarCostaColisao(
    {surfaces: [], lateralCollision: []}, boa);
  ok(boa.ok && boa.sample(1, 1) === 0 &&
     aplicado.config.surfaces.length === 1 &&
     aplicado.config.lateralCollision.length === 1,
     'costa kind/collision/material do gerador segue amostrando e colidindo');
}

// Ruas: layer/role/collision fora do contrato do gerador passava no
// validador e a malha sumia em silêncio (visual sem grupo — role
// 'constructor' herdava do Object e virava grupo fantasma — ou
// chão/parede sem colisão). Mesma família do kind/collision da costa.
{
  const tri = {positions: [0,0,0, 1,0,0, 0,0,1], indices: [0,1,2]};
  const docDe = (m) => ({schema: 'boas/authored-streets-v1', approved: false,
    gates: {passed: true, hard_errors: []}, meshes: [m]});
  for (const m of [
    {layer: 'visual', role: 'carriagewayy', collision: 'none', ...tri},
    {layer: 'visual', role: 'constructor', collision: 'none', ...tri},
    {layer: 'visual', role: '__proto__', collision: 'none', ...tri},
    {layer: 'visual', role: 'carriageway', collision: 'ground', ...tri},
    {layer: 'collision', role: 'ground', collision: 'groundd', ...tri},
    {layer: 'collision', role: 'lateral', collision: 'ground', ...tri},
    {layer: 'colisao', role: 'ground', collision: 'ground', ...tri},
    {role: 'carriageway', ...tri},
  ]) {
    const v = validarAuthoredStreets(docDe(m));
    ok(!v.ok && v.erros.some(e => e.includes('layer/role/collision')),
       'ruas layer/role/collision inválido reprova nomeado: ' +
       `${m.layer}/${m.role}/${m.collision}`);
  }
  // Contrato do gerador e formas sintéticas dos testes seguem válidos.
  for (const m of [
    {layer: 'visual', role: 'carriageway', collision: 'none', ...tri},
    {layer: 'visual', role: 'sidewalk', ...tri},
    {layer: 'collision', role: 'ground', collision: 'ground', ...tri},
    {layer: 'collision', collision: 'terrain', ...tri},
  ]) ok(validarAuthoredStreets(docDe(m)).ok,
       'ruas contrato válido segue: ' + `${m.layer}/${m.role}/${m.collision}`);
  // Setor distante: descritor fora do contrato reprova no manifesto,
  // antes de baixar binário (não vira residente sem visual/colisão).
  const glob = JSON.stringify({generated_by: 't', decals: [], navigation: {},
    road_network: {}, building_collision: {}});
  const man = {schema: 'authored-streets-network-package/v1', approved: false,
    status: 'candidate', gates: {passed: true, hard_errors: []},
    source: {doc_sha256: 'x'},
    global: {file: 'global.json', bytes: glob.length, sha256: 'x'},
    sectors: [{id: 'longe', file: 'longe.bin', bytes: 64, sha256: 'x',
      bounds_xz: [1000, 0, 1100, 100],
      meshes: [{role: 'ground', layer: 'collision', collision: 'groundd',
        positions: [0, 9], indices: [36, 3]}]}]};
  const pedidos = [];
  const r = await carregarRedeAutoral(async (url) => {
    pedidos.push(url);
    return {ok: true, status: 200, headers: {get: () => 'application/json'},
      text: async () => JSON.stringify(man),
      arrayBuffer: async () => new TextEncoder().encode(glob).buffer};
  }, '/rede/manifest.json', {verificarHash: false, posicaoInicial: {x: 10, z: 10}});
  ok(!r.doc && /setor inválido\/duplicado no manifesto: longe/.test(r.resumo.erro) &&
     pedidos.join() === '/rede/manifest.json',
     'setor distante fora do contrato reprova sem baixar: ' + r.resumo.erro);
}

// Descritor binário aliasando outra malha: layout do empacotador é
// sequencial e disjunto; dois descritores de chão sobre os mesmos
// bytes carregavam colisão/suporte duplicados residentes (hash e
// bytes conferiam — a incoerência é interna ao descritor).
{
  const q = quad(10, 10, 10, 10);
  const pacoteAlias = (segundoOffset) => {
    const buf = new ArrayBuffer((12 + 6) * 4 + segundoOffset);
    new Float32Array(buf, 0, 12).set(q.positions);
    new Uint32Array(buf, 48, 6).set(q.indices);
    if (segundoOffset) {
      new Float32Array(buf, segundoOffset, 12).set(q.positions);
      new Uint32Array(buf, segundoOffset + 48, 6).set(q.indices);
    }
    const desc = (off) => ({layer: 'collision', collision: 'ground',
      positions: [off, 12], indices: [off + 48, 6]});
    const glob = JSON.stringify({generated_by: 't', decals: [],
      navigation: {}, road_network: {}, building_collision: {}});
    const man = {schema: 'authored-streets-network-package/v1',
      approved: false, status: 'candidate',
      gates: {passed: true, hard_errors: []}, source: {doc_sha256: 'x'},
      global: {file: 'global.json', bytes: glob.length, sha256: 'x'},
      sectors: [{id: '0_0', file: 'sector_0_0.bin', bytes: buf.byteLength,
        sha256: 'x', bounds_xz: [0, 0, 256, 256],
        meshes: [desc(0), desc(segundoOffset)]}]};
    const arquivos = new Map([
      ['/rede/manifest.json',
        new TextEncoder().encode(JSON.stringify(man)).buffer],
      ['/rede/global.json', new TextEncoder().encode(glob).buffer],
      ['/rede/sector_0_0.bin', buf]]);
    return async (url) => {
      const b = arquivos.get(url);
      return b ? {ok: true, status: 200,
        text: async () => new TextDecoder().decode(b),
        arrayBuffer: async () => b.slice(0)}
        : {ok: false, status: 404};
    };
  };
  const alias = await carregarRedeAutoral(pacoteAlias(0),
    '/rede/manifest.json', {verificarHash: false});
  ok(!alias.doc && /faixas do binário sobrepostas/.test(alias.resumo.erro),
     'descritor aliasando outra malha reprova nomeado: ' + alias.resumo.erro);
  const disjunto = await carregarRedeAutoral(pacoteAlias(72),
    '/rede/manifest.json', {verificarHash: false});
  ok(Boolean(disjunto.doc) && disjunto.doc.meshes.length === 2,
     'layout sequencial disjunto segue carregando as duas malhas');
}

// Costa: anel denso (coastline expandida) estourava a pilha no
// Math.min(...xs) dos bounds — RangeError derrubando createCoast em
// vez de responder contenção. Bounds em laço, contenção exata.
{
  const anel = [];
  for (let i = 0; i < 200000; i++) {
    const a = i / 200000 * Math.PI * 2;
    anel.push([Math.cos(a) * 1000, Math.sin(a) * 1000]);
  }
  const q = createRingQuery(anel);
  ok(q.contains(0, 0) && !q.contains(2000, 0) &&
     Math.abs(q.bounds.minX + 1000) < 1e-6 &&
     Math.abs(q.bounds.maxZ - 1000) < 1e-6,
     'anel de 200 mil pontos responde contenção e bounds sem estourar pilha');
}

// Colisão lateral: posição/índice esparso (every() pula buraco)
// aprovava com bounds NaN quando um triângulo são supria a área.
{
  const base = {role: 'lateral_collision',
    positions: [0, 0, 0, 10, 0, 0, 0, 0, 10, 10, 0, 10],
    indices: [0, 1, 2]};
  const posEsparsa = {...base, id: 'pos-esparsa',
    positions: [0, 0, 0, 10, 0, 0, 0, 0, 10, , 5, 5]};
  const idxEsparso = {...base, id: 'idx-esparso', indices: [0, 1, 2, , 2, 3]};
  for (const m of [posEsparsa, idxEsparso]) {
    const r = partitionCollision({lateralCollision: [m]});
    ok(r.lateral.length === 0 && !r.reports[0].ok,
       'lateral esparsa reprova nomeada: ' + m.id + ' ' + r.reports[0].errors);
  }
  const boa = partitionCollision({lateralCollision: [{...base, id: 'boa'}]});
  ok(boa.lateral.length === 1 && boa.reports[0].ok &&
     boa.reports[0].bounds.hi[0] === 10, 'lateral sã segue válida');
}

// Id de setor não-texto nos manifestos: 1 e '1' passavam como
// setores distintos e colidiam na chave de texto da colisão
// ('authored-streets:setor:1') — descarga de um removia a do outro.
{
  const glob = JSON.stringify({generated_by: 't', decals: [], navigation: {},
    road_network: {}, building_collision: {}});
  const setorDef = (id, file) => ({id, file, bytes: 64, sha256: 'x',
    bounds_xz: [0, 0, 100, 100],
    meshes: [{layer: 'collision', collision: 'ground',
      positions: [0, 9], indices: [36, 3]}]});
  const man = {schema: 'authored-streets-network-package/v1', approved: false,
    status: 'candidate', gates: {passed: true, hard_errors: []},
    source: {doc_sha256: 'x'},
    global: {file: 'global.json', bytes: glob.length, sha256: 'x'},
    sectors: [setorDef(1, 'a.bin'), setorDef('1', 'b.bin')]};
  const pedidos = [];
  const r = await carregarRedeAutoral(async (url) => {
    pedidos.push(url);
    return {ok: true, status: 200, headers: {get: () => 'application/json'},
      text: async () => JSON.stringify(man),
      arrayBuffer: async () => new TextEncoder().encode(glob).buffer};
  }, '/rede/manifest.json', {verificarHash: false, posicaoInicial: {x: 10, z: 10}});
  ok(!r.doc && /setor inválido\/duplicado no manifesto: 1/.test(r.resumo.erro) &&
     pedidos.join() === '/rede/manifest.json',
     'ruas: id de setor numérico reprova sem baixar: ' + r.resumo.erro);
  // Costa: mesma régua no global.json.
  const globCosta = {schema: 'boas/coast-authored-v1', approved: false,
    water_level_m: 0, agua: {outer: [[0,0],[10,0],[10,10]]},
    sea_clip: {triangles_xz: [], indices: []},
    setores: [{id: 1, file: 's.json', bytes: 1, sha256: 'x'}]};
  const rc = await carregarCostaSetores(async () => ({ok: true, status: 200,
    headers: {get: () => 'application/json'},
    arrayBuffer: async () =>
      new TextEncoder().encode(JSON.stringify(globCosta)).buffer}), '/costa/');
  ok(!rc.costa && /setor inválido\/duplicado: 1/.test(rc.erro),
     'costa: id de setor numérico reprova nomeando: ' + rc.erro);
}


// streaming.ativo/temTerrenoInteiro coagidos ('false' truthy): chão e
// lateral sumiam do boot declarando colisão dinâmica que nunca ligava.
{
  const tri = {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]};
  const doc = {id: 'x', status: 'candidate',
    meshes: [{layer: 'collision', collision: 'ground', ...tri},
             {layer: 'collision', collision: 'lateral', ...tri}],
    streaming: {ativo: 'false', temTerrenoInteiro: 'false',
      stats: () => ({residentes: ['0_0']})}};
  const r = aplicarAuthoredStreets({surfaces: [], obstacles: []}, doc);
  ok(r.config.surfaces.some(s => s.role === 'authored_ground') &&
     r.config.lateralCollision.length === 1 &&
     r.relatorio.terrenoInteiro === false &&
     !r.relatorio.colisaoDinamicaStreaming,
     "streaming 'false' mantém chão/lateral no boot sem declarar dinâmico");
  ok(ligarColisaoStreaming(doc, {}).ligado === false,
     "ligarColisaoStreaming com ativo 'false' declara inativo");
}

// ativo:true declarado no dado, sem a API do runtime (controlador/
// stats/update/ensureReadyAt/prontoEm): passava no validador, lançava
// TypeError em aplicar/ligar/criarObjeto e, com stats stub, omitia
// chão+lateral+terreno do boot (surfaces vazias). Sem API completa é
// carga total; temTerrenoInteiro do dado sem malha não remove o slice.
{
  const tri = {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]};
  const meshes = [{layer: 'visual', role: 'carriageway', collision: 'none', ...tri},
    {layer: 'collision', collision: 'ground', ...tri},
    {layer: 'collision', collision: 'lateral', ...tri}];
  const config = () => ({surfaces: [{role: 'terrain', name: 'slice', ...tri}],
    obstacles: [], lateralCollision: []});
  for (const streaming of [{ativo: true, temTerrenoInteiro: true},
      {ativo: true, temTerrenoInteiro: true, stats: () => ({residentes: 0})}]) {
    const doc = {id: 'x', status: 'candidate', meshes, streaming};
    const r = aplicarAuthoredStreets(config(), doc);
    ok(r.config.surfaces.some(s => s.role === 'authored_ground') &&
       r.config.surfaces.some(s => s.role === 'terrain') &&
       r.config.lateralCollision.length === 1 &&
       r.relatorio.terrenoInteiro === false &&
       !r.relatorio.colisaoDinamicaStreaming,
       'streaming do dado sem API: carga total com chão/lateral/terreno');
    ok(ligarColisaoStreaming(doc, {physics: {adicionarColisores() {},
         removerColisores() {}}}).ligado === false &&
       criarObjetoAuthoredStreets(doc).userData.streaming.ativo === false,
       'streaming do dado sem API: ligar/objeto declaram inativo sem lançar');
  }
}

// Fronteira hostil de opções/streaming: proxy revogado e getter
// hostil lançavam o erro cru (Array.isArray/desestruturação fora do
// try dos loaders, régua streamingAtivoDoc) em vez de cair no padrão
// declarado / carga total / resumo de falha.
{
  const revogado = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
  ok(streamingAtivoDoc(revogado()) === false &&
     streamingAtivoDoc({get streaming() { throw new Error('boom'); }}) === false &&
     streamingAtivoDoc({streaming: {ativo: true,
       get controlador() { throw new Error('boom'); }}}) === false,
     'streaming revogado/hostil declara inativo sem lançar');
  ok(ligarColisaoStreaming({streaming: {ativo: 'false'}}, revogado()).ligado === false,
     'ligarColisaoStreaming com alvos revogados declara inativo sem lançar');
  const rede = await carregarRedeAutoral(async () => { throw new Error('net'); },
    '/rede/manifest.json', revogado());
  ok(!rede.doc && rede.resumo.loaded === false,
     'carregarRedeAutoral com opções revogadas cai no resumo de falha');
  const ruas = await carregarRuasAutorais(async () => { throw new Error('net'); },
    {rede: false, get aceitarParcial() { throw new Error('boom'); }});
  ok(!ruas.doc && ruas.resumo.tentativas.length === 1,
     'opção hostil vale ausente e a sã ao lado (rede:false) segue valendo');
  // Streaming congelado: sem marca gravável, não registra hook (a
  // próxima chamada duplicaria a colisão).
  let registrou = false;
  const docCongelado = {meshes: [], streaming: Object.freeze({ativo: true,
    controlador: {registrarHooks() { registrou = true; }},
    stats: () => ({residentes: 0}), update() {}, ensureReadyAt() {},
    prontoEm() {}})};
  const fis = {adicionarColisores() {}, removerColisores() {}};
  ok(ligarColisaoStreaming(docCongelado, {physics: fis}).ligado === false &&
     !registrou,
     'streaming congelado reprova nomeado sem registrar hook');
}

// Malha inteiramente degenerada (área zero) aprovava nos validadores
// das ruas e da costa: visual invisível, chão/parede rejeitados pela
// física e setor residente sem nada. Triângulo degenerado ao lado de
// triângulo real segue válido (área total decide).
{
  const deg = {positions: [0,0,0, 0,0,0, 0,0,0], indices: [0,1,2]};
  const mista = {positions: [0,0,0, 0,0,0, 0,0,0, 10,0,0, 0,0,10],
    indices: [0,1,2, 0,3,4]};
  const docRuas = (m) => ({schema: 'boas/authored-streets-v1',
    approved: false, gates: {passed: true, hard_errors: []}, meshes: [m]});
  const vRuas = validarAuthoredStreets(docRuas(
    {layer: 'collision', collision: 'ground', role: 'ground', ...deg}));
  ok(!vRuas.ok && vRuas.erros.some(e => e.includes('degenerada')) &&
     validarAuthoredStreets(docRuas(
       {layer: 'collision', collision: 'ground', role: 'ground', ...mista})).ok,
     'ruas: malha degenerada reprova nomeada, mista segue válida');
  const baseCosta = {schema: 'boas/coast-authored-v1', approved: false,
    water_level_m: 0, agua: {outer: [[0,0],[10,0],[10,10],[0,10]]},
    sea_clip: {triangles_xz: [], indices: []}};
  const vCosta = validateCoast({...baseCosta, meshes: [
    {id: 'fundo', kind: 'seabed', material: 'fundo_areia', collision: true, ...deg}]});
  ok(!vCosta.ok && vCosta.problems.some(p => p.includes('degenerada')) &&
     !createCoast({...baseCosta, meshes: [
       {id: 'fundo', kind: 'seabed', material: 'fundo_areia', collision: true, ...deg}]}).ok &&
     validateCoast({...baseCosta, meshes: [
       {id: 'fundo', kind: 'seabed', material: 'fundo_areia', collision: true, ...mista}]}).ok,
     'costa: malha degenerada reprova nomeada, mista segue válida');
  // Setor distante das ruas: boot carrega sem baixar, mas a chegada
  // rejeita em vez de residente de área zero.
  const glob = JSON.stringify({generated_by: 't', decals: [], navigation: {},
    road_network: {}, building_collision: {}});
  const mkBin = (pos) => { const b = new ArrayBuffer(64);
    new Float32Array(b, 0, 9).set(pos);
    new Uint32Array(b, 36, 3).set([0,1,2]); return b; };
  const setorDef = (id, x0) => ({id, file: id + '.bin', bytes: 64, sha256: 'x',
    bounds_xz: [x0, 0, x0 + 100, 100],
    meshes: [{role: 'sidewalk', layer: 'visual', positions: [0, 9], indices: [36, 3]}]});
  const man = {schema: 'authored-streets-network-package/v1', approved: false,
    status: 'candidate', gates: {passed: true, hard_errors: []},
    source: {doc_sha256: 'x'},
    global: {file: 'global.json', bytes: glob.length, sha256: 'x'},
    sectors: [setorDef('perto', 0), setorDef('longe', 1000)]};
  const fetchFn = async (url) => ({ok: true, status: 200,
    text: async () => JSON.stringify(man),
    arrayBuffer: async () => url.endsWith('global.json')
      ? new TextEncoder().encode(glob).buffer
      : mkBin(url.endsWith('perto.bin')
          ? [0,0,0, 1,0,0, 0,0,1] : [5,0,5, 5,0,5, 5,0,5])});
  const { doc } = await carregarRedeAutoral(fetchFn, '/rede/manifest.json',
    {verificarHash: false, posicaoInicial: {x: 10, z: 10}});
  ok(Boolean(doc), 'boot sem baixar setor distante degenerado');
  await assert.rejects(() => doc.streaming.ensureReadyAt({x: 1050, z: 50}),
    /geometria degenerada/);
  ok(!doc.streaming.stats().residentes.includes('longe'),
     'setor distante degenerado não vira residente');
  doc.streaming.controlador.dispose();
}

// Decalques fora da validação: quad de 3 pontos ganhava 4º vértice
// inventado na origem, sem quad lançava na montagem do visual, vértice
// absurdo virava Infinity/NaN e offset_m string ia cru p/ position.y.
{
  const mesh = {layer: 'visual', role: 'carriageway', collision: 'none',
    positions: [0,0,0, 10,0,0, 10,0,10, 0,0,10], indices: [0,1,2, 0,2,3]};
  const quad = [[20,0,20], [24,0,20], [24,0,24], [20,0,24]];
  const docDe = (decals) => ({schema: 'boas/authored-streets-v1',
    approved: false, gates: {passed: true, hard_errors: []},
    meshes: [mesh], decals});
  for (const decals of [
    {offset_m: 0.01, items: [{kind: 'zebra', quad: quad.slice(0, 3)}]},
    {offset_m: 0.01, items: [{kind: 'zebra'}]},
    {offset_m: 'false', items: [{kind: 'zebra', quad}]},
    {offset_m: 1e308, items: [{kind: 'zebra', quad}]},
    {offset_m: 0.01, items: [{kind: 'zebra',
      quad: [[20,0,20], [1e308,0,20], [24,0,24], [20,0,24]]}]},
    {offset_m: 0.01, items: [{kind: 'constructor', quad}]},
    {offset_m: 0.01, items: [{kind: 'zebra',
      quad: [[20,0,20], [20,0,20], [20,0,20], [20,0,20]]}]},
    // Bow-tie: área grande, triangulação com cunha em dobro e
    // cunha sem marcação — degenerado na régua única do quad.
    {offset_m: 0.01, items: [{kind: 'zebra',
      quad: [[20,0,20], [24,0,24], [20,0,24], [24,0,20]]}]},
    {offset_m: 0.01, items: {}},
  ]) {
    const v = validarAuthoredStreets(docDe(decals));
    ok(!v.ok && v.erros.some(e => e.includes('decal')),
       'decal quebrado reprova nomeado: ' + v.erros.join('; '));
  }
  ok(validarAuthoredStreets(docDe(
       {offset_m: 0.01, items: [{kind: 'zebra', quad}]})).ok &&
     validarAuthoredStreets(docDe(undefined)).ok &&
     validarAuthoredStreets(docDe([])).ok,
     'decal válido/ausente/vazio segue válido');
}


// resp.ok coagido ('false'/1/[] truthy) com HTTP 404 carregava ruas,
// costa e recorte do corpo do erro — mesma família já fechada nos
// loaders de marcos/rota/tráfego. Só booleano true é sucesso.
{
  const mesh = {layer: 'visual', role: 'carriageway', collision: 'none',
    positions: [0,0,0, 10,0,0, 10,0,10, 0,0,10], indices: [0,1,2, 0,2,3]};
  const docCorredor = {schema: 'boas/authored-streets-v1', approved: false,
    status: 'candidate', gates: {passed: true, hard_errors: []}, meshes: [mesh]};
  const cab = {doc_sha256: 'x', bin_bytes: 4, entradas: [], intocadas: []};
  for (const okv of ['false', 1, []]) {
    const rotulo = JSON.stringify(okv);
    const corredor = await carregarAuthoredStreets(async () =>
      ({ok: okv, status: 404, text: async () => JSON.stringify(docCorredor)}));
    ok(!corredor.doc && /HTTP 404/.test(corredor.resumo.erro),
       'corredor 404 ok=' + rotulo + ' não carrega: ' + corredor.resumo.erro);
    const rede = await carregarRedeAutoral(async () =>
      ({ok: okv, status: 404, text: async () => '{}'}), '/rede/manifest.json');
    ok(!rede.doc && /HTTP 404/.test(rede.resumo.erro),
       'manifesto ruas 404 ok=' + rotulo + ' não carrega: ' + rede.resumo.erro);
    const costa = await carregarCostaSetores(async () =>
      ({ok: okv, status: 404, headers: {get: () => 'application/json'},
        arrayBuffer: async () => new ArrayBuffer(0)}), '/costa/');
    ok(!costa.costa && /HTTP 404/.test(costa.erro),
       'global costa 404 ok=' + rotulo + ' não carrega: ' + costa.erro);
    const recJson = await carregarRecortePreparado(async () =>
      ({ok: okv, status: 404, text: async () => JSON.stringify(cab),
        arrayBuffer: async () => new ArrayBuffer(4)}), '/x/recorte.json');
    ok(!recJson.pacote && /HTTP 404/.test(recJson.erro),
       'recorte json 404 ok=' + rotulo + ' não carrega: ' + recJson.erro);
    let chamada = 0;
    const recBin = await carregarRecortePreparado(async () =>
      (++chamada === 1
        ? {ok: true, status: 200, text: async () => JSON.stringify(cab)}
        : {ok: okv, status: 404, arrayBuffer: async () => new ArrayBuffer(4)}),
      '/x/recorte.json');
    ok(!recBin.pacote && /HTTP 404 \(bin\)/.test(recBin.erro),
       'recorte bin 404 ok=' + rotulo + ' não carrega: ' + recBin.erro);
  }
  const corredorOk = await carregarAuthoredStreets(async () =>
    ({ok: true, status: 200, text: async () => JSON.stringify(docCorredor)}));
  ok(Boolean(corredorOk.doc) && corredorOk.resumo.loaded,
     'corredor ok=true segue carregando');
  // Chave duplicada lavava gate/approved do corredor e schema do
  // recorte no r.json() cru (manifesto/costa já eram estritos).
  const corredorDup = await carregarAuthoredStreets(async () =>
    ({ok: true, status: 200, text: async () =>
      '{"schema":"boas/authored-streets-v1","approved":true,'
      + '"approved":false,"status":"candidate",'
      + '"gates":{"passed":false,"passed":true,"hard_errors":[]},'
      + '"meshes":[' + JSON.stringify(mesh) + ']}'}));
  ok(!corredorDup.doc &&
     /chave JSON duplicada: "approved"/.test(corredorDup.resumo.erro),
     'corredor com approved duplicado reprova nomeado: ' +
     corredorDup.resumo.erro);
  let chamadaDup = 0;
  const recDup = await carregarRecortePreparado(async () =>
    (++chamadaDup === 1
      ? {ok: true, status: 200, text: async () =>
          '{"schema":"x","schema":"authored-streets-glb-clip/v1",'
          + '"doc_sha256":"x","bin_bytes":0,"entradas":[],"intocadas":[]}'}
      : {ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0)}),
    '/x/recorte.json');
  ok(!recDup.pacote && /chave JSON duplicada: "schema"/.test(recDup.erro),
     'recorte com schema duplicado reprova nomeado: ' + recDup.erro);
  // Arquivo do pacote (global/setor) com ok coagido idem, nas duas redes.
  const glob = JSON.stringify({generated_by: 't', decals: [], navigation: {},
    road_network: {}, building_collision: {}});
  const man = {schema: 'authored-streets-network-package/v1', approved: false,
    status: 'candidate', gates: {passed: true, hard_errors: []},
    source: {doc_sha256: 'x'},
    global: {file: 'global.json', bytes: glob.length, sha256: 'x'},
    sectors: [{id: '0_0', file: 's.bin', bytes: 64, sha256: 'x',
      bounds_xz: [0, 0, 100, 100],
      meshes: [{layer: 'collision', collision: 'ground',
        positions: [0, 9], indices: [36, 3]}]}]};
  const redeArquivo = await carregarRedeAutoral(async (url) =>
    url.endsWith('manifest.json')
      ? {ok: true, status: 200, text: async () => JSON.stringify(man)}
      : {ok: 'false', status: 404, arrayBuffer: async () => new ArrayBuffer(64)},
    '/rede/manifest.json', {verificarHash: false});
  ok(!redeArquivo.doc && /HTTP 404 em/.test(redeArquivo.resumo.erro),
     'arquivo ruas 404 ok=false-string não carrega: ' + redeArquivo.resumo.erro);
  const globCosta = {setores: [{id: '0_0', file: 's.json', bytes: 1,
    sha256: '0'.repeat(64)}]};
  const costaSetor = await carregarCostaSetores(async (url) =>
    url.endsWith('global.json')
      ? {ok: true, status: 200, headers: {get: () => 'application/json'},
         arrayBuffer: async () =>
           new TextEncoder().encode(JSON.stringify(globCosta)).buffer}
      : {ok: 'false', status: 404, arrayBuffer: async () => new ArrayBuffer(1)},
    '/costa/');
  ok(!costaSetor.costa && /s\.json: HTTP 404/.test(costaSetor.erro),
     'setor costa 404 ok=false-string não carrega: ' + costaSetor.erro);
  // Status cru no template: hostil declarava o erro trocado e texto
  // gigante ecoava inteiro no erro da costa (régua rotuloValorSeguro).
  const costaStatusHostil = await carregarCostaSetores(async () =>
    ({ok: false, get status() { throw new Error('boom-status'); },
      headers: {get: () => 'application/json'}}), '/costa/');
  const costaStatusGigante = await carregarCostaSetores(async () =>
    ({ok: false, status: 'x'.repeat(100000),
      headers: {get: () => 'application/json'}}), '/costa/');
  ok(costaStatusHostil.erro === 'HTTP status-ilegivel' &&
     costaStatusGigante.erro.length === 165,
     'status da costa hostil/gigante declara truncado: ' +
     costaStatusHostil.erro + ' / ' + costaStatusGigante.erro.length);
  // Mesma régua nos 5 ecos das ruas (corredor, manifesto, arquivo do
  // pacote, recorte json/bin): status hostil/sem-protótipo/Symbol
  // declarava o erro trocado, gigante ecoava inteiro e ausente virava
  // 'HTTP undefined'; ok hostil idem declarava o erro cru da leitura.
  const statusHostil = () => ({ok: false,
    get status() { throw new Error('boom-status'); }});
  const corredorHostil = await carregarAuthoredStreets(
    async () => statusHostil(), '/x/ruas.json');
  const redeHostil = await carregarRedeAutoral(
    async () => statusHostil(), '/rede/manifest.json');
  const redeArquivoHostil = await carregarRedeAutoral(async (url) =>
    url.endsWith('manifest.json')
      ? {ok: true, status: 200, text: async () => JSON.stringify(man)}
      : statusHostil(),
    '/rede/manifest.json', {verificarHash: false});
  const recorteHostil = await carregarRecortePreparado(
    async () => statusHostil(), '/x/recorte.json');
  const recorteBinHostil = await carregarRecortePreparado(async (url) =>
    url.endsWith('.json')
      ? {ok: true, status: 200, text: async () => '{"bin_bytes":0}'}
      : statusHostil(), '/x/recorte.json');
  ok(corredorHostil.resumo.erro === 'HTTP status-ilegivel em /x/ruas.json' &&
     redeHostil.resumo.erro ===
       'HTTP status-ilegivel em /rede/manifest.json' &&
     /^HTTP status-ilegivel em /.test(redeArquivoHostil.resumo.erro) &&
     recorteHostil.erro === 'HTTP status-ilegivel' &&
     recorteBinHostil.erro === 'HTTP status-ilegivel (bin)',
     'status hostil declara ilegível nos 5 ecos das ruas: ' +
     [corredorHostil.resumo.erro, redeHostil.resumo.erro,
      redeArquivoHostil.resumo.erro, recorteHostil.erro,
      recorteBinHostil.erro].join(' | '));
  const corredorGigante = await carregarAuthoredStreets(
    async () => ({ok: false, status: 'x'.repeat(100000)}), '/x/ruas.json');
  const corredorSemProto = await carregarAuthoredStreets(
    async () => ({ok: false, status: Object.create(null)}), '/x/ruas.json');
  const corredorSimbolo = await carregarAuthoredStreets(
    async () => ({ok: false, status: Symbol('s')}), '/x/ruas.json');
  const corredorSemStatus = await carregarAuthoredStreets(
    async () => ({ok: false}), '/x/ruas.json');
  const corredorOkHostil = await carregarAuthoredStreets(
    async () => ({get ok() { throw new Error('boom-ok'); }, status: 500}),
    '/x/ruas.json');
  ok(corredorGigante.resumo.erro.length === 181 &&
     corredorSemProto.resumo.erro === 'HTTP object em /x/ruas.json' &&
     corredorSimbolo.resumo.erro === 'HTTP symbol em /x/ruas.json' &&
     corredorSemStatus.resumo.erro === 'HTTP sem-resposta em /x/ruas.json' &&
     corredorOkHostil.resumo.erro === 'HTTP 500 em /x/ruas.json',
     'status gigante/sem-protótipo/Symbol/ausente e ok hostil declarados: ' +
     [corredorGigante.resumo.erro.length, corredorSemProto.resumo.erro,
      corredorSimbolo.resumo.erro, corredorSemStatus.resumo.erro,
      corredorOkHostil.resumo.erro].join(' | '));
}

// Valor lançado ilegível (Object.create(null), getter de message que
// lança) quebrava o fallback declarado: String(e?.message) lançava
// dentro do catch e o loader rejeitava em vez de loaded:false.
{
  const ilegiveis = [Object.create(null),
    Object.defineProperty({}, 'message', {get() { throw new Error('getter'); }})];
  for (const lancado of ilegiveis) {
    const fetchLanca = async () => { throw lancado; };
    const corredor = await carregarAuthoredStreets(fetchLanca);
    ok(!corredor.doc && /erro sem mensagem/.test(corredor.resumo.erro),
       'corredor com throw ilegível cai no fallback: ' + corredor.resumo.erro);
    const rede = await carregarRedeAutoral(fetchLanca, '/rede/manifest.json');
    ok(!rede.doc && /erro sem mensagem/.test(rede.resumo.erro),
       'rede com throw ilegível cai no fallback: ' + rede.resumo.erro);
    const costa = await carregarCostaSetores(fetchLanca, '/costa/');
    ok(!costa.costa && /erro sem mensagem/.test(costa.erro),
       'costa com throw ilegível cai no fallback: ' + costa.erro);
    const recorte = await carregarRecortePreparado(fetchLanca, '/x/recorte.json');
    ok(!recorte.pacote && /erro sem mensagem/.test(recorte.erro),
       'recorte com throw ilegível cai no fallback: ' + recorte.erro);
  }
  const real = await carregarAuthoredStreets(async () => { throw new Error('rede caiu'); });
  ok(real.resumo.erro === 'rede caiu', 'erro real segue com a mensagem exata');
}

// Opções booleanas coagidas dos loaders de ruas: aceitarParcial
// 'false'/1/[] aceitava candidata parcial com gates reprovados,
// rede:'false' tentava a rede declarada desligada e
// streaming:'false' omitia setores do boot. Só true de verdade
// liga opt-in/padrão-ligado; hash só desliga com false de verdade.
{
  const parcial = {schema: 'boas/authored-streets-v1', approved: false,
    status: 'candidate_partial', gates: {passed: false, hard_errors: []},
    meshes: [{layer: 'visual', role: 'carriageway', collision: 'none',
      ...quad(0, 0, 10, 10)}]};
  for (const v of [false, 'false', 1, []])
    ok(!validarAuthoredStreets(parcial, {aceitarParcial: v}).ok,
       'parcial não aceita com aceitarParcial=' + JSON.stringify(v));
  ok(validarAuthoredStreets(parcial, {aceitarParcial: true}).ok,
     'parcial segue aceita com aceitarParcial=true (laboratório)');
  ok(!validarAuthoredStreets(parcial, null).ok,
     'opções null caem no padrão fail-closed, sem lançar');

  const pedidos = [];
  const fetch404 = async (url) => { pedidos.push(url);
    return {ok: false, status: 404}; };
  await carregarRuasAutorais(fetch404, {rede: 'false'});
  ok(pedidos.length === 1 && pedidos[0].includes('chile-ajuda-vassouras'),
     'rede=false-string não tenta a rede, só o corredor: ' + pedidos);
  pedidos.length = 0;
  await carregarRuasAutorais(fetch404, null);
  ok(pedidos.length === 2, 'opções null usam o padrão (rede + corredor)');

  const {fetchFn, baixados} = await pacoteRuas();
  const total = await carregarRedeAutoral(fetchFn, '/rede/manifest.json',
    {streaming: 'false', posicaoInicial: [20, 10, 20]});
  ok(total.doc && total.resumo.streaming.ativo === false &&
     baixados.filter(u => u.endsWith('.bin')).length === 3,
     'streaming=false-string é carga total declarada, sem omitir setor');

  const corrompido = await pacoteRuas({corromper: '4_0'});
  const hash = await carregarRedeAutoral(corrompido.fetchFn,
    '/rede/manifest.json', {streaming: false, verificarHash: 0});
  ok(!hash.doc && /sha256/.test(hash.resumo.erro),
     'verificarHash=0 não desliga a conferência: ' + hash.resumo.erro);
}

// Recorte preparado: descritor interno quebrado passava só com
// bin_bytes conferindo — bitmap vazio/zerado contava "preparada" sem
// remover triângulo e extra NaN/absurdo/não-múltiplo de triângulo
// remontava geometria quebrada. Pacote inválido cai no recorte ao
// vivo (null).
{
  const carregar = (cab, bin) => {
    let chamada = 0;
    return carregarRecortePreparado(async () =>
      (++chamada === 1
        ? {ok: true, status: 200, text: async () => JSON.stringify(cab)}
        : {ok: true, status: 200, arrayBuffer: async () => bin}),
      '/x/glb-clip.json');
  };
  const entrada = {chave: '/terreno corrigido', triangulos: 1,
    assinatura: 123, tocados: [0, 1], extra: [4, 9]};
  const cabValido = {schema: 'authored-streets-glb-clip/v1',
    doc_sha256: 'abc', bin_bytes: 40, entradas: [entrada], intocadas: []};
  const binValido = new Uint8Array(40);
  binValido[0] = 1;
  new Float32Array(binValido.buffer, 4, 9).set(
    [0, 0, 0, 5, 0, 0, 0, 0, 5]);
  const valido = await carregar(cabValido, binValido.buffer);
  ok(valido.pacote && valido.pacote.entradas[0].tocados[0] === 1 &&
     valido.pacote.entradas[0].extra.length === 9 &&
     valido.pacote.entradas[0].extra[3] === 5,
     'recorte preparado válido segue carregando exato');

  const binNaN = new Uint8Array(binValido);
  new Float32Array(binNaN.buffer, 4, 9)[0] = NaN;
  // Extra finito absurdo (1e30) também remontava vértice fora do
  // teto de coordenada SSOT; na borda exata (50 km) segue válido.
  const binAbsurdo = new Uint8Array(binValido);
  new Float32Array(binAbsurdo.buffer, 4, 9)[0] = 1e30;
  const binLimite = new Uint8Array(binValido);
  new Float32Array(binLimite.buffer, 4, 9)[0] = 50000;
  const limite = await carregar(cabValido, binLimite.buffer);
  ok(limite.pacote && limite.pacote.entradas[0].extra[0] === 50000,
     'recorte preparado extra na borda do teto segue carregando');
  // Identidade duplicada (chave#triangulos, a chave do Map do
  // aplicar): cópias da mesma malha local com transform distinto
  // têm recortes diferentes e a última vencia p/ as duas.
  const binDuplicado = new Uint8Array(8);
  binDuplicado[0] = 1; binDuplicado[4] = 1;
  const entradaDuplicada = {...entrada, extra: [4, 0]};
  const cabDuplicado = {...cabValido, bin_bytes: 8,
    entradas: [entradaDuplicada,
      {...entradaDuplicada, tocados: [4, 1], extra: [8, 0]}]};
  const quebrados = [
    ['entrada duplicada', cabDuplicado, binDuplicado.buffer],
    ['entrada duplicada assinatura distinta',
      {...cabDuplicado, entradas: [entradaDuplicada,
        {...entradaDuplicada, assinatura: 456, tocados: [4, 1],
         extra: [8, 0]}]},
      binDuplicado.buffer],
    ['schema trocado', {...cabValido, schema: 'lixo'}, binValido.buffer],
    ['bitmap vazio', {...cabValido, bin_bytes: 36,
      entradas: [{...entrada, tocados: [0, 0], extra: [0, 9]}]},
      binValido.buffer.slice(4)],
    ['bitmap zerado', {...cabValido, bin_bytes: 4,
      entradas: [{...entrada, extra: [4, 0]}]},
      new Uint8Array(4).buffer],
    ['extra não-múltiplo de triângulo', {...cabValido, bin_bytes: 16,
      entradas: [{...entrada, extra: [4, 3]}]},
      binValido.buffer.slice(0, 16)],
    ['extra NaN', cabValido, binNaN.buffer],
    ['extra absurdo', cabValido, binAbsurdo.buffer],
    ['entrada esparsa', {...cabValido, entradas: [,]}, binValido.buffer],
    ['faixas sobrepostas', {...cabValido,
      entradas: [entrada, {...entrada, chave: '/outra'}]},
      binValido.buffer],
  ];
  for (const [nome, cab, bin] of quebrados) {
    const r = await carregar(cab, bin);
    ok(!r.pacote && /recorte preparado/.test(r.erro),
       'recorte preparado ' + nome + ' reprova p/ ao vivo: ' + r.erro);
  }
}

// Identidade do pacote (chave+triângulos+assinatura) não carrega o
// transform de mundo: cópias da mesma malha local em lugares distintos
// recebiam a entrada/intocada uma da outra — a cópia sob a cobertura
// ficava sem recorte contada como preparada/intocada. Duplicada na
// cena cai no recorte ao vivo; malha única segue preparada exata.
{
  const doc = {provenance: {doc_sha256: 'abc'}, meshes: [
    {layer: 'collision', collision: 'ground', ...quad(1000, 0, 0, 10)}]};
  const malha = (x) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(
      [0, 0, 0, 10, 0, 0, 0, 0, 10], 3));
    g.setIndex([0, 1, 2]);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    m.name = 'terreno corrigido'; m.position.x = x;
    return m;
  };
  const cenaDuplicada = () => {
    const root = new THREE.Group();
    const fora = malha(0), sobRua = malha(1000);
    root.add(fora, sobRua);
    return {root, fora, sobRua,
      assinatura: assinaturaGeometria(fora.geometry)};
  };
  {
    const {root, fora, sobRua, assinatura} = cenaDuplicada();
    const rel = aplicarRecortePreparado(root, doc, {doc_sha256: 'abc',
      entradas: [{chave: '/terreno corrigido', triangulos: 1, assinatura,
        tocados: new Uint8Array([1]),
        extra: new Float32Array([0, 0, 0, 5, 0, 0, 0, 0, 5])}],
      intocadas: []});
    ok(rel.preparadas === 0 && rel.aoVivo === 1 &&
       /duplicada ambígua/.test(rel.motivoAoVivo.join(';')) &&
       fora.geometry.attributes.position.count === 3 &&
       sobRua.geometry.attributes.position.count === 0,
       'recorte preparado duplicado na cena cai no ao vivo (cópia sob a rua recorta)');
  }
  {
    const {root, fora, sobRua, assinatura} = cenaDuplicada();
    const rel = aplicarRecortePreparado(root, doc, {doc_sha256: 'abc',
      entradas: [], intocadas: ['/terreno corrigido#' + assinatura]});
    ok(rel.preparadas === 0 && rel.aoVivo === 1 &&
       /duplicada ambígua/.test(rel.motivoAoVivo.join(';')) &&
       fora.geometry.attributes.position.count === 3 &&
       sobRua.geometry.attributes.position.count === 0,
       'intocada duplicada na cena cai no ao vivo (cópia sob a rua recorta)');
  }
  {
    const root = new THREE.Group();
    const unica = malha(0);
    root.add(unica);
    const rel = aplicarRecortePreparado(root, doc, {doc_sha256: 'abc',
      entradas: [{chave: '/terreno corrigido', triangulos: 1,
        assinatura: assinaturaGeometria(unica.geometry),
        tocados: new Uint8Array([1]),
        extra: new Float32Array([0, 0, 0, 5, 0, 0, 0, 0, 5])}],
      intocadas: []});
    ok(rel.preparadas === 1 && rel.aoVivo === 0 &&
       [...unica.geometry.attributes.position.array].join() ===
         '0,0,0,5,0,0,0,0,5',
       'recorte preparado de malha única segue exato');
  }
}

// Validador das ruas lia o doc cru: getter hostil/revogado lançava o
// erro cru, positions mutante era relido dezenas de vezes entre
// contrato/área e layer Symbol/sem protótipo lançava no rótulo do
// erro. Fotografia protegida única reprova nomeado; são segue exato.
{
  const docRuas = () => ({schema: 'boas/authored-streets-v1', approved: false,
    gates: {passed: true, hard_errors: []},
    meshes: [{layer: 'collision', collision: 'ground', role: 'ground',
      positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]}]});
  const hostil = docRuas();
  Object.defineProperty(hostil.meshes[0], 'positions',
    {get() { throw new Error('boom'); }});
  const gatesHostil = docRuas();
  Object.defineProperty(gatesHostil, 'gates',
    {get() { throw new Error('boom'); }});
  const revogado = Proxy.revocable(docRuas(), {});
  revogado.revoke();
  let leituras = 0;
  const mutante = docRuas();
  Object.defineProperty(mutante.meshes[0], 'positions', {get() {
    leituras++;
    return leituras === 1 ? [0, 0, 0, 10, 0, 0, 0, 0, 10]
      : [0, 999, 0, 10, 999, 0, 0, 999, 10];
  }});
  const simbolo = docRuas();
  simbolo.meshes[0].layer = Symbol('x');
  const semProto = docRuas();
  semProto.meshes[0].collision = Object.create(null);
  ok(!validarAuthoredStreets(hostil).ok &&
     !validarAuthoredStreets(gatesHostil).ok &&
     !validarAuthoredStreets(revogado.proxy).ok &&
     !validarAuthoredStreets(simbolo).ok &&
     !validarAuthoredStreets(semProto).ok &&
     validarAuthoredStreets(mutante).ok && leituras === 1 &&
     validarAuthoredStreets(docRuas(),
       Object.defineProperty({}, 'aceitarParcial',
         {get() { throw new Error('boom'); }})).ok,
     'validador de ruas: hostil/revogado/Symbol reprovam nomeados, ' +
     'mutante lido 1× e opção hostil não derruba');
}

// Config de colisão hostil nos dois aplicar (ruas/costa): spread cru
// lançava em chave desconhecida, lista string inventava superfícies
// por caractere e elemento null/role hostil derrubava o aplicar.
{
  const tri = {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]};
  const costa = createCoast({schema: 'boas/coast-authored-v1',
    approved: false, water_level_m: 0,
    agua: {outer: [[0, 0], [10, 0], [10, 10], [0, 10]]},
    sea_clip: {triangles_xz: [], indices: []},
    meshes: [{id: 'fundo', kind: 'seabed', material: 'fundo_areia',
      collision: true, ...tri}]});
  const doc = {id: 'd', status: 'candidate',
    meshes: [{layer: 'collision', collision: 'ground', ...tri}]};
  const roleHostil = {name: 'x', ...tri};
  Object.defineProperty(roleHostil, 'role',
    {get() { throw new Error('boom'); }});
  const comChaveHostil = (cfg) => Object.defineProperty(cfg, 'x',
    {enumerable: true, get() { throw new Error('boom'); }});
  const costaAplicada = aplicarCostaColisao(comChaveHostil({
    surfaces: [null, roleHostil, {name: 'sao', role: 'walkable', ...tri}],
    lateralCollision: 'abc', spawn: [1, 2, 3]}), costa);
  const ruasAplicadas = aplicarAuthoredStreets(comChaveHostil({
    surfaces: [null, roleHostil], obstacles: 'abc',
    lateralCollision: 'abc', spawn: [1, 2, 3]}), doc);
  const costaNula = aplicarCostaColisao(null, costa);
  const ruasNulas = aplicarAuthoredStreets(null, doc);
  ok(costa.ok &&
     costaAplicada.config.surfaces.map(s => s.name).join() ===
       'x,sao,COSTA | fundo' &&
     costaAplicada.config.lateralCollision.length === 0 &&
     costaAplicada.config.spawn.join() === '1,2,3' &&
     ruasAplicadas.config.surfaces.map(s => s.name || s.role).join() ===
       'x,authored_ground' &&
     ruasAplicadas.config.obstacles.length === 0 &&
     ruasAplicadas.config.lateralCollision.length === 0 &&
     ruasAplicadas.config.spawn.join() === '1,2,3' &&
     costaNula.config.surfaces.length === 1 &&
     ruasNulas.config.surfaces.length === 1,
     'aplicar ruas/costa: config hostil/string/null degrada com são preservado');
}

// validateCoast lia o doc cru: getter hostil em schema/meshes/agua/
// boat/collision e proxy revogado lançavam o erro cru em vez de
// reprovar nomeado, e positions mutante era relido 7x.
{
  const tri = {positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]};
  const docCosta = () => ({schema: 'boas/coast-authored-v1',
    approved: false, water_level_m: 0,
    agua: {outer: [[0, 0], [10, 0], [10, 10], [0, 10]]},
    sea_clip: {triangles_xz: [], indices: []},
    meshes: [{id: 'fundo', kind: 'seabed', material: 'fundo_areia',
      collision: true, ...tri}]});
  const hostil = (obj, campo) => Object.defineProperty(obj, campo,
    {get() { throw new Error('boom'); }});
  const revogado = Proxy.revocable(docCosta(), {}); revogado.revoke();
  let leituras = 0;
  const mutante = docCosta();
  Object.defineProperty(mutante.meshes[0], 'positions',
    {get() { leituras++; return tri.positions; }});
  ok(validateCoast(docCosta()).ok &&
     ['schema', 'meshes', 'agua', 'boat'].every((campo) =>
       !validateCoast(hostil(docCosta(), campo)).ok) &&
     !validateCoast((() => { const d = docCosta();
       hostil(d.meshes[0], 'collision'); return d; })()).ok &&
     !validateCoast(revogado.proxy).ok &&
     validateCoast(mutante).ok && leituras === 1,
     'validateCoast: hostil/revogado reprovam nomeados, mutante lido 1x');
  // length hostil (fracionário) e lista esparsa gigante: a
  // fotografia devolvia a sentinela e o .map direto lançava
  // TypeError cru; sem teto, esparsa de 50 milhões travava o boot
  // fotografando buraco. Acima do teto reprova nomeado sem ler
  // índice nenhum; no teto exato a lista sã segue valendo.
  const lengthHostil = (arr) => new Proxy(arr,
    {get: (t, k) => k === 'length' ? 1.5 : t[k]});
  const esparsa = []; esparsa.length = 50_000_000; esparsa[0] = 0;
  let leiturasIndice = 0;
  const acimaDoTeto = new Proxy([], {get: (t, k) => {
    if (k === 'length') return LISTA_GEOMETRIA_MAX + 1;
    leiturasIndice++; return 0;
  }});
  const docEsparso = docCosta(); docEsparso.meshes[0].positions = esparsa;
  const docTyped = docCosta();
  docTyped.meshes[0].positions =
    new Float32Array(LISTA_GEOMETRIA_MAX + 1);
  ok(!validateCoast((() => { const d = docCosta();
       d.agua.outer = lengthHostil(d.agua.outer); return d; })()).ok &&
     !validateCoast((() => { const d = docCosta();
       d.meshes = lengthHostil(d.meshes); return d; })()).ok &&
     !validateCoast(docEsparso).ok && !validateCoast(docTyped).ok &&
     itensLista(acimaDoTeto) === CAMPO_ILEGIVEL &&
     leiturasIndice === 0 &&
     itensLista([1, 2, 3]).join() === '1,2,3' &&
     validarAuthoredStreets({decals: {offset_m: 0.01,
       items: lengthHostil([{kind: 'zebra', quad: []}])}})
       .erros.some((e) => /decals inválido/.test(e)),
     'fotografia: length hostil/esparsa gigante/typed absurdo ' +
     'reprovam nomeados sem travar nem lançar cru');
}

// Fronteiras diretas do núcleo da costa (anel/sea_clip/barco) liam o
// dado cru fora do createCoast: getter hostil/revogado lançava o erro
// cru e mutante validava são e construía/medida outro valor.
{
  const hostil = (obj, campo) => Object.defineProperty(obj, campo,
    {get() { throw new Error('boom'); }});
  const reprova = (fn, re) => {
    try { fn(); return false; } catch (e) { return re.test(e.message); }
  };
  const anelHostil = [[0, 0], [10, 0], [10, 10], [0, 10]];
  hostil(anelHostil[1], '0');
  const anelRevogado = Proxy.revocable([[0, 0], [10, 0], [10, 10]], {});
  anelRevogado.revoke();
  let leiturasAnel = 0;
  const pontoMutante = [10, 10];
  Object.defineProperty(pontoMutante, '0',
    {get() { leiturasAnel++; return leiturasAnel === 1 ? 10 : 10000; }});
  const q = createRingQuery([[0, 0], [10, 0], pontoMutante, [0, 10]]);
  const seaHostil = hostil({indices: [0, 1, 2]}, 'triangles_xz');
  let leiturasSea = 0;
  const triMutante = [0, 0, 10, 0, 0, 10];
  Object.defineProperty(triMutante, '2',
    {get() { leiturasSea++; return leiturasSea === 1 ? 10 : 9999; }});
  const sea = createSeaIndex({triangles_xz: triMutante, indices: [0, 1, 2]});
  const agua = createRingQuery(
    [[-100, -100], [100, -100], [100, 100], [-100, 100]]);
  let leiturasCasco = 0;
  const cascoMutante = {boca_m: 2.2};
  Object.defineProperty(cascoMutante, 'comprimento_m',
    {get() { leiturasCasco++; return leiturasCasco === 1 ? 6 : 100; }});
  const barco = createBoatClearance(
    {boat: {casco: cascoMutante, obstaculos: []}}, agua);
  const barcoSemProva = createBoatClearance({}, {
    ring: [[-100, -100], [100, -100], [100, 100], [-100, 100]],
    contains() { throw new Error('boom'); }});
  ok(reprova(() => createRingQuery(anelHostil), /anel inválido/) &&
     reprova(() => createRingQuery(anelRevogado.proxy), /anel inválido/) &&
     reprova(() => createRingQuery([[0, 0], [10, 0], [10, 10]], Symbol('x')),
       /cell inválida symbol/) &&
     q.bounds.maxX === 10 && q.contains(5, 5) && q.ring[2][0] === 10 &&
     leiturasAnel === 1 &&
     reprova(() => createSeaIndex(seaHostil), /sea_clip inválido/) &&
     sea.tris[0][1][0] === 10 && leiturasSea === 1 &&
     reprova(() => createBoatClearance(hostil({}, 'boat'), agua),
       /boat inválido/) &&
     barco.hullClear(0, 0, 0).ok && leiturasCasco === 1 &&
     !barcoSemProva.hullClear(0, 0, 0).ok &&
     barcoSemProva.hullClear(0, 0, 0).hit === 'terra',
     'costa direta: hostil/revogado reprovam nomeados, mutante lido 1x, ' +
     'contains que lança vale terra');
}

// Runtime relia coast.doc.meshes cru: doc mutado após o createCoast
// (validado) entrava na colisão/visual sem gate — fundo y=999 e malha
// invasora — divergindo do sampler (foto, y=-6), e getter hostil em
// doc.meshes lançava na montagem. Visual/colisão usam coast.meshes,
// a mesma fotografia validada.
{
  const quadCosta = (x0, y) => ({
    positions: [x0, y, 0, x0 + 100, y, 0, x0 + 100, y, 100, x0, y, 100],
    indices: [0, 1, 2, 0, 2, 3]});
  const doc = {schema: 'boas/coast-authored-v1', approved: false,
    water_level_m: 0,
    agua: {outer: [[-100, -100], [2000, -100], [2000, 500], [-100, 500]]},
    sea_clip: {triangles_xz: [], indices: []},
    meshes: [
      {id: 'fundo', kind: 'seabed', material: 'fundo_areia',
        collision: true, setor: '0_0', ...quadCosta(0, -6)},
      {id: 'parede', kind: 'quay_wall', material: 'cais_pedra',
        collision: true, setor: '0_0', ...quadCosta(200, 1)},
    ]};
  const costa = createCoast(doc);
  doc.meshes[0].positions =
    doc.meshes[0].positions.map((v, i) => i % 3 === 1 ? 999 : v);
  doc.meshes.push({id: 'invasora', kind: 'seabed',
    material: 'fundo_areia', collision: true, setor: '9_9',
    ...quadCosta(500, 777)});
  const aplicado = aplicarCostaColisao(
    {surfaces: [], lateralCollision: []}, costa);
  const objeto = criarObjetoCosta(THREE, costa);
  Object.defineProperty(doc, 'meshes',
    {get() { throw new Error('boom'); }});
  const aplicadoHostil = aplicarCostaColisao(
    {surfaces: [], lateralCollision: []}, costa);
  ok(costa.ok && costa.sample(50, 50) === -6 &&
     aplicado.config.surfaces.length === 1 &&
     aplicado.config.surfaces[0].name === 'COSTA | fundo' &&
     aplicado.config.surfaces[0].positions[1] === -6 &&
     aplicado.config.lateralCollision.length === 1 &&
     objeto.userData.stats.triangulos === 4 &&
     aplicadoHostil.config.surfaces.length === 1 &&
     costa.meshes.length === 2 && costa.meshes[0].setor === '0_0',
     'costa: colisão/visual usam a foto validada, doc mutado/hostil ' +
     'pós-validação não entra nem lança');
}

// mundoAguaComCosta relia coast.doc.ocean_bounds_costa cru: getter
// hostil lançava na montagem e bounds lixo sobrescrevia os bounds
// sãos do mundo. Bounds saem da foto do createCoast; inválido vale
// null declarado e o mundo mantém os dele.
{
  const quadCosta = (x0, y) => ({
    positions: [x0, y, 0, x0 + 100, y, 0, x0 + 100, y, 100, x0, y, 100],
    indices: [0, 1, 2, 0, 2, 3]});
  const base = {schema: 'boas/coast-authored-v1', approved: false,
    water_level_m: 0,
    agua: {outer: [[-100, -100], [2000, -100], [2000, 500], [-100, 500]]},
    sea_clip: {triangles_xz: [], indices: []},
    meshes: [{id: 'fundo', kind: 'seabed', material: 'fundo_areia',
      collision: true, setor: '0_0', ...quadCosta(0, -6)}]};
  const boundsCosta = {minX: -1400, maxX: 640, minZ: -1580, maxZ: 900};
  const doc = {...base, ocean_bounds_costa: {...boundsCosta}};
  const costa = createCoast(doc);
  doc.ocean_bounds_costa.minX = NaN; // mutação pós-validação não entra
  const mundo = {oceanBounds: {minX: -400, maxX: 10, minZ: -60, maxZ: 200}};
  const comCosta = mundoAguaComCosta(mundo, costa);
  const lixo = createCoast({...base,
    ocean_bounds_costa: {minX: NaN, maxX: -1, minZ: 0, maxZ: 0}});
  const hostil = {};
  Object.defineProperty(hostil, 'oceanBoundsCosta',
    {get() { throw new Error('boom'); }});
  ok(costa.ok && Object.isFrozen(costa.oceanBoundsCosta) &&
     comCosta.oceanBounds.minX === -1400 &&
     comCosta.oceanBounds.maxZ === 900 &&
     lixo.ok && lixo.oceanBoundsCosta === null &&
     mundoAguaComCosta(mundo, lixo).oceanBounds === mundo.oceanBounds &&
     mundoAguaComCosta(mundo, hostil).oceanBounds === mundo.oceanBounds &&
     mundoAguaComCosta(mundo, null).oceanBounds === mundo.oceanBounds,
     'costa: oceanBounds da foto congelada, lixo/hostil/ausente ' +
     'mantém os bounds do mundo sem lançar');
}

// Fronteira crua restante da costa: comporChaoComCosta/mundoAguaComCosta
// espalhavam chão/mundo crus (getter hostil/revogado lançava no boot,
// source Symbol lançava na concatenação, source gigante ecoava
// inteiro) e recortarCenaPelaCosta concatenava nome cru (Symbol/hostil
// derrubava o recorte, gigante ecoava em escondidos). Fotografia SSOT
// + nomeObjeto: ilegível vale ausente/declarado e o são segue exato.
{
  const costa = {isWater: (x) => x > 0, sample: () => -6,
    oceanBoundsCosta: null};
  const hostil = {source: 'oficial', sample: () => 2,
    get lixo() { throw new Error('boom'); }};
  const revogado = Proxy.revocable({source: 'oficial'}, {});
  revogado.revoke();
  const chao = comporChaoComCosta(hostil, costa);
  const mundoHostil = {oceanBounds: {minX: 0}, foo: 1,
    get lixo() { throw new Error('boom'); }};
  const mundo = mundoAguaComCosta(mundoHostil, costa);
  const cena = (malhas) => ({updateMatrixWorld() {},
    traverse(cb) { for (const m of malhas) cb(m); }});
  const malha = (name) => ({isMesh: true, name, visible: true,
    userData: {}, parent: null, geometry: null});
  const nomeHostil = malha('predio');
  Object.defineProperty(nomeHostil, 'name',
    {get() { throw new Error('boom'); }});
  const substituida = malha('CAIS | contenção costeira ' +
    'x'.repeat(100000));
  const recorte = recortarCenaPelaCosta(
    cena([malha(Symbol('s')), nomeHostil, substituida,
      malha('CAIS | contenção costeira')]), costa, THREE);
  ok(chao.source === 'oficial+costa' && chao.sample(-1, 0) === 2 &&
     chao.sample(1, 0) === -6 &&
     comporChaoComCosta({source: Symbol('s')}, costa).source ===
       'chao+costa' &&
     comporChaoComCosta({source: 'x'.repeat(100000)}, costa).source ===
       'chao+costa' &&
     comporChaoComCosta({source: 'x'.repeat(160)}, costa).source ===
       'x'.repeat(160) + '+costa' &&
     comporChaoComCosta(revogado.proxy, costa).sample(-1, 0) === null &&
     mundo.oceanBounds.minX === 0 && mundo.foo === 1 &&
     mundo.shore_edge_url === '/data/coast/shore-edge.json' &&
     mundoAguaComCosta(revogado.proxy, costa).ocean_reaches_coast ===
       true &&
     recorte.escondidos.length === 2 &&
     recorte.escondidos[0].length === 1024 &&
     recorte.escondidos[1] === 'CAIS | contenção costeira' &&
     substituida.visible === false,
     'costa: chão/mundo fotografados e nome protegido, hostil/' +
     'revogado/Symbol/gigante degradam sem lançar e o são segue exato');
}

// resolveBoat lia prev/next crus: getter hostil/revogado lançava no
// frame, extra hostil lançava no spread da colisão e mutante validava
// na água devolvendo estado relido em terra com collided:false.
{
  const agua = createRingQuery(
    [[-100, -100], [100, -100], [100, 100], [-100, 100]]);
  const barco = createBoatClearance(
    {boat: {casco: {comprimento_m: 6, boca_m: 2.2}, obstaculos: []}}, agua);
  const prev = {x: 0, z: 0, heading: 0, speed: 1};
  const hostilPose = {z: 0, heading: 0, speed: 1};
  Object.defineProperty(hostilPose, 'x',
    {enumerable: true, get() { throw new Error('boom'); }});
  const revogado = Proxy.revocable(
    {x: 0, z: 0, heading: 0, speed: 1}, {});
  revogado.revoke();
  let leituras = 0;
  const mutante = {z: 0, heading: 0, speed: 2, extra: 'fica'};
  Object.defineProperty(mutante, 'x', {enumerable: true,
    get() { leituras++; return leituras === 1 ? 0 : 500; }});
  const extraHostil = {x: 500, z: 0, heading: 0, speed: 2};
  Object.defineProperty(extraHostil, 'extra',
    {enumerable: true, get() { throw new Error('boom-extra'); }});
  const rHostil = barco.resolveBoat(prev, hostilPose);
  const rRevogado = barco.resolveBoat(prev, revogado.proxy);
  const rMutante = barco.resolveBoat(prev, mutante);
  const rExtra = barco.resolveBoat(prev, extraHostil);
  const rSao = barco.resolveBoat(prev,
    {x: 10, z: 0, heading: 0, speed: 2, extra: 'fica'});
  // '__proto__' enumerável (JSON) não vira protótipo da foto nem
  // injeta speed herdado; pose acima do teto SSOT de chaves só
  // fotografa os campos conhecidos (inchaço não se perpetua).
  const rProto = barco.resolveBoat(prev, JSON.parse(
    '{"x":10,"z":0,"heading":0,"__proto__":{"speed":9}}'));
  const inchada = {x: 10, z: 0, heading: 0, speed: 1, extra: 'some'};
  for (let i = 0; i < 300; i++) inchada['k' + i] = i;
  const rInchada = barco.resolveBoat(prev, inchada);
  const noTeto = {x: 10, z: 0, heading: 0, speed: 1, extra: 'fica'};
  for (let i = 0; i < 251; i++) noTeto['k' + i] = i;
  const rNoTeto = barco.resolveBoat(prev, noTeto);
  ok(rHostil.collided && rHostil.state.x === 0 &&
     rRevogado.collided && rRevogado.state.x === 0 &&
     leituras === 1 && !rMutante.collided && rMutante.state.x === 0 &&
     rMutante.state.extra === 'fica' &&
     rExtra.collided && rExtra.state.x === 0 &&
     !('extra' in rExtra.state) &&
     !rSao.collided && rSao.state.x === 10 && rSao.state.extra === 'fica' &&
     !rProto.collided && rProto.state.speed === 0 &&
     Object.hasOwn(rProto.state, '__proto__') &&
     Object.getPrototypeOf(rProto.state) === Object.prototype &&
     !rInchada.collided && rInchada.state.x === 10 &&
     Object.keys(rInchada.state).length <= 7 &&
     !('extra' in rInchada.state) &&
     !rNoTeto.collided && rNoTeto.state.extra === 'fica',
     'resolveBoat: pose fotografada 1x, hostil/revogado degradam sem ' +
     'lançar, mutante não devolve terra como livre, __proto__ não ' +
     'injeta speed e pose inchada não se perpetua');
}

// camadasFisicas era a leitura crua restante do doc: meshes revogadas,
// malha null/hostil ou metadado com getter hostil lançava o erro cru e
// derrubava aplicar/cobertura/hook inteiros, sem o chão são ao lado.
{
  const tri = {layer: 'collision', collision: 'ground', sector: '0_0',
    positions: [0, 0, 0, 10, 0, 0, 0, 0, 10], indices: [0, 1, 2]};
  const lat = {layer: 'collision', collision: 'lateral', sector: '0_0',
    positions: new Float32Array(tri.positions),
    indices: new Uint32Array([0, 1, 2])};
  const revogadas = Proxy.revocable([tri], {}); revogadas.revoke();
  const esparsa = []; esparsa.length = 50_000_000; esparsa[0] = tri;
  const sao = camadasFisicas({id: 'rede1', generated_by: 'gen',
    provenance: {slice_source: {revision: 10}}, meshes: [tri, lat]});
  const hostil = camadasFisicas({meshes: [null,
    {get layer() { throw new Error('boom'); }},
    {layer: 'collision', collision: 'ground',
      positions: [0, 0, 0], indices: [0, 1, 99]}, tri]});
  const metaHostil = camadasFisicasDoSetor([tri, lat], '0_0', {
    get generated_by() { throw new Error('boom-doc'); },
    get id() { throw new Error('boom-id'); },
    get provenance() { throw new Error('boom-prov'); }});
  ok(sao.ground[0].id === 'authored-streets:0_0:ground' &&
     sao.ground[0].source === 'gen' &&
     sao.lateral[0].sourceObject === 'authored-streets:rede1' &&
     sao.lateral[0].sourceRevision === 10 &&
     sao.lateral[0].positions.join() === tri.positions.join() &&
     camadasFisicas(null).ground.length === 0 &&
     camadasFisicas({meshes: revogadas.proxy}).ground.length === 0 &&
     camadasFisicas({meshes: esparsa}).ground.length === 0 &&
     hostil.ground.length === 1 &&
     hostil.ground[0].id === 'authored-streets:0_0:ground' &&
     metaHostil.ground.length === 1 && metaHostil.lateral.length === 1 &&
     metaHostil.ground[0].source === null &&
     metaHostil.lateral[0].sourceObject === 'authored-streets:rede' &&
     metaHostil.lateral[0].sourceRevision === null &&
     camadasFisicasDoSetor('x', Symbol('s')).ground.length === 0,
     'camadasFisicas: fronteira fotografada, hostil/revogado/esparsa ' +
     'degradam sem lançar e o são ao lado segue exato');
}

console.log(n + '/' + n + ' verdes');
