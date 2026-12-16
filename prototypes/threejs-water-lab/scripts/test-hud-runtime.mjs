import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {aplicarHudRuntime, formatarHudRuntime} from '../src/hudRuntime.js';

let ok = 0;
const teste = (nome, fn) => { fn(); ok++; console.log(`ok ${ok} - ${nome}`); };

const base = {
  release: '3e58da4851e283b1bf92',
  omittedAssets: [],
  streaming: {loaded: 11, total: 50, pending: 2, errors: [], ready: true, groundReady: true},
  trafficGate: {terrainReview: false, optIn: false, enabled: true},
  carAsset: {loaded: true, fallback: false, reason: null},
  player: {grounded: true, falls: 0},
  render: {fps: 30, calls: 2107, triangles: 967000},
  water: {enabled: false},
  vehicle: {enabled: false},
  pedestrianGraph: {enabled: false},
};

teste('runtime saudável = ok, com release/setores/chão', () => {
  const hud = formatarHudRuntime(base);
  assert.equal(hud.nivel, 'ok');
  assert.match(hud.linhas[0], /release 3e58da4851e283b1bf92 · setores 11\/50 · chão pronto sim/);
  assert.match(hud.linhas.join('\n'), /carro asset real carregado/);
  assert.match(hud.linhas.join('\n'), /967k tri/);
});

teste('terrain_review + fallback LFS + ônibus omitido = atenção declarada', () => {
  const hud = formatarHudRuntime({
    ...base,
    omittedAssets: ['vehicle'],
    trafficGate: {terrainReview: true, optIn: true, enabled: true},
    carAsset: {loaded: false, fallback: true, reason: 'ponteiro Git LFS não materializado (132 B)'},
  });
  assert.equal(hud.nivel, 'atencao');
  const texto = hud.linhas.join('\n');
  assert.match(texto, /terrain_review \(não aprovado\) · tráfego experimental ligado/);
  assert.match(texto, /carro FALLBACK declarado · ponteiro Git LFS/);
  assert.match(texto, /omitido do pacote: vehicle/);
});

teste('erro de setor e contexto perdido = erro', () => {
  assert.equal(formatarHudRuntime({...base, streaming: {...base.streaming, errors: [['city-cell-0-0', '404']]}}).nivel, 'erro');
  const hud = formatarHudRuntime({...base, contextLost: true});
  assert.equal(hud.nivel, 'erro');
  assert.match(hud.linhas.join('\n'), /contexto WebGL perdido/);
});

teste('chão não pronto = atenção, sem fingir pronto', () => {
  const hud = formatarHudRuntime({...base, streaming: {...base.streaming, groundReady: false, ready: false}});
  assert.equal(hud.nivel, 'atencao');
  assert.match(hud.linhas[0], /chão pronto não · pronto não/);
});

teste('snapshot vazio/ausente não quebra nem inventa número', () => {
  for (const entrada of [undefined, null, {}]) {
    const hud = formatarHudRuntime(entrada);
    assert.ok(hud.linhas.length >= 3);
    assert.match(hud.linhas[0], /release — · setores —\/—/);
  }
});

teste('tráfego desligado declara motivo do carro', () => {
  const hud = formatarHudRuntime({
    ...base,
    trafficGate: {terrainReview: true, optIn: false, enabled: false},
    carAsset: {loaded: false, fallback: false, reason: 'trafego desligado (terrain_review sem ?traffic=1)'},
  });
  assert.match(hud.linhas.join('\n'), /tráfego pausado/);
  assert.match(hud.linhas.join('\n'), /carro trafego desligado/);
});

teste('extras só aparecem ligados (água/veículo/NPC real)', () => {
  const hud = formatarHudRuntime({
    ...base,
    water: {enabled: true, mode: 'NADANDO'},
    vehicle: {enabled: true, occupied: true},
    pedestrianGraph: {enabled: true, fonte: 'real'},
  });
  assert.match(hud.linhas.join('\n'), /água NADANDO · veículo ocupado · NPC grafo real/);
  assert.doesNotMatch(formatarHudRuntime(base).linhas.join('\n'), /água|veículo ocupado/);
});

teste('aplicarHudRuntime escreve texto e nível no elemento', () => {
  const el = {textContent: '', dataset: {}};
  const hud = aplicarHudRuntime(el, base);
  assert.equal(el.dataset.nivel, 'ok');
  assert.ok(el.textContent.startsWith('Estado do runtime\nrelease '));
  assert.equal(hud.nivel, 'ok');
  assert.equal(aplicarHudRuntime(null, base), null);
});

teste('contrato no repo: main liga HUD, index tem painel, CSS tem níveis', () => {
  const raiz = new URL('../', import.meta.url);
  const main = readFileSync(new URL('src/main.js', raiz), 'utf8');
  const index = readFileSync(new URL('index.html', raiz), 'utf8');
  const css = readFileSync(new URL('src/styles.css', raiz), 'utf8');
  assert.match(main, /aplicarHudRuntime\(document\.querySelector\('#runtime-hud'\),snapshotAtual\)/);
  assert.match(main, /release:manifest\.release/);
  assert.match(main, /omittedAssets:manifest\.omitted_assets/);
  assert.match(main, /getStats\(player\.feet\)/);
  assert.match(index, /id="runtime-hud" data-testid="runtime-hud"/);
  assert.match(css, /#runtime-hud\[data-nivel="atencao"\]/);
  assert.match(css, /#runtime-hud\[data-nivel="erro"\]/);
});

teste('escala adaptativa aparece no HUD quando presente', () => {
  const hud = formatarHudRuntime({...base, render: {...base.render, qualidadeAdaptativa: {escala: 0.7}}});
  assert.match(hud.linhas.join('\n'), /escala 0,70/);
  assert.doesNotMatch(formatarHudRuntime(base).linhas.join('\n'), /escala/);
});

console.log(`${ok}/${ok} testes do HUD de runtime verdes`);
