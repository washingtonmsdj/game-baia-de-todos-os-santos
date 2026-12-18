// Teste puro (Node, sem three): slope-map assado (água item 2 ⭐).
import assert from 'node:assert/strict';
import {
  SLOPE_MAP_PADRAO, gerarSlopeMap, decodificarTexel,
  rugosidadeDeVariancia, lobeGGX, criarTexturaSlopeMap,
} from '../src/slope-map.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

const mapa = gerarSlopeMap();

test('determinístico e no formato RGBA8 tileável', () => {
  const outro = gerarSlopeMap();
  assert.equal(mapa.tamanho, SLOPE_MAP_PADRAO.tamanho);
  assert.equal(mapa.dados.length, mapa.tamanho * mapa.tamanho * 4);
  assert.deepEqual(outro.dados, mapa.dados);
  assert.ok(mapa.escalaSlope > 0 && mapa.escalaVariancia > 0);
  assert.throws(() => gerarSlopeMap({ tamanho: 100 }), /potência de 2/);
  // Wrap de índice = tile: texel fora da borda lê o do outro lado.
  assert.deepEqual(decodificarTexel(mapa, mapa.tamanho + 3, -1),
    decodificarTexel(mapa, 3, mapa.tamanho - 1));
});

test('slope decodificado tem o RMS alvo e média ~zero (sem viés)', () => {
  let somaX = 0; let somaZ = 0; let somaQuadrados = 0; let quebraMin = 1; let quebraMax = 0;
  const n = mapa.tamanho * mapa.tamanho;
  for (let j = 0; j < mapa.tamanho; j += 1) {
    for (let i = 0; i < mapa.tamanho; i += 1) {
      const t = decodificarTexel(mapa, i, j);
      somaX += t.slopeX; somaZ += t.slopeZ;
      somaQuadrados += t.slopeX ** 2 + t.slopeZ ** 2;
      quebraMin = Math.min(quebraMin, t.quebra);
      quebraMax = Math.max(quebraMax, t.quebra);
      // Texel isolado: variância ~0 (só quantização RGBA8: passo do
      // canal A = escalaVariancia/255 ≈ 0,007 + erro de RG).
      assert.ok(t.variancia < 0.02, `var texel=${t.variancia}`);
    }
  }
  perto(Math.sqrt(somaQuadrados / n), mapa.slopeRms, 0.02, 'RMS slope');
  perto(somaX / n, 0, 0.01, 'média slopeX');
  perto(somaZ / n, 0, 0.01, 'média slopeZ');
  assert.ok(quebraMin < 0.05 && quebraMax > 0.95, 'canal B cobre 0..1');
});

test('mip simulado: variância aposentada > 0 (LEAN) e cresce com o bloco', () => {
  // Simula o que o mip faz: média de RG e de A num bloco; var =
  // E[|s|²] − |E[s]|² tem de ser positiva e maior em bloco maior.
  const varianciaBloco = (lado) => {
    let mediaX = 0; let mediaZ = 0; let mediaQuad = 0;
    for (let j = 0; j < lado; j += 1) {
      for (let i = 0; i < lado; i += 1) {
        const idx = (j * mapa.tamanho + i) * 4;
        mediaX += (mapa.dados[idx] / 255 - 0.5) * 2 * mapa.escalaSlope;
        mediaZ += (mapa.dados[idx + 1] / 255 - 0.5) * 2 * mapa.escalaSlope;
        mediaQuad += (mapa.dados[idx + 3] / 255) * mapa.escalaVariancia;
      }
    }
    const total = lado * lado;
    mediaX /= total; mediaZ /= total; mediaQuad /= total;
    return mediaQuad - (mediaX ** 2 + mediaZ ** 2);
  };
  const var8 = varianciaBloco(8);
  const var64 = varianciaBloco(64);
  assert.ok(var8 > 0.005, `var bloco 8=${var8}`);
  assert.ok(var64 > var8, `var 64=${var64} > var 8=${var8}`);
  // Teto teórico: RMS² do tile.
  assert.ok(var64 <= mapa.slopeRms ** 2 + 0.01, `var64=${var64}`);
});

test('variância → rugosidade → lóbulo GGX alongado', () => {
  perto(rugosidadeDeVariancia(0), 0.13, 1e-12, 'base sem variância');
  assert.ok(rugosidadeDeVariancia(0.05) > rugosidadeDeVariancia(0.01));
  assert.equal(rugosidadeDeVariancia(99), 0.65); // teto
  assert.equal(rugosidadeDeVariancia(-1), rugosidadeDeVariancia(0));
  perto(lobeGGX(1, 0.13), 1, 1e-12, 'pico GGX normalizado');
  // Fora do pico, rugosidade maior = lóbulo mais largo (glitter alonga).
  assert.ok(lobeGGX(0.995, 0.4) > lobeGGX(0.995, 0.13));
  assert.ok(lobeGGX(0.9, 0.4) > lobeGGX(0.9, 0.13));
  assert.ok(lobeGGX(0.5, 0.13) < 0.01, 'sem vazamento longe do sol');
});

test('semente/tamanho alternativos geram mapa válido', () => {
  const outro = gerarSlopeMap({ tamanho: 128, semente: 7 });
  assert.equal(outro.dados.length, 128 * 128 * 4);
  assert.notDeepEqual(
    [...outro.dados.slice(0, 64)], [...mapa.dados.slice(0, 64)]);
  perto(outro.slopeRms, SLOPE_MAP_PADRAO.slopeRmsAlvo, 1e-12, 'rms 128');
});

test('onda nova: RMS/semente quebrados reprovam; GGX/rugosidade sem NaN', () => {
  // Tamanho acima do tier high (512) travava/OOM a geração no boot.
  assert.throws(() => gerarSlopeMap({ tamanho: 1024 }), /16\.\.512/);
  assert.throws(() => gerarSlopeMap({ tamanho: 2147483648 }), /16\.\.512/);
  assert.equal(gerarSlopeMap({ tamanho: 512 }).dados.length, 512 * 512 * 4);
  // RMS minúsculo subfluía p/ escala 0 e RG todo zero sem erro.
  assert.throws(() => gerarSlopeMap({ tamanho: 16, slopeRmsAlvo: 1e-320 }),
    /slopeRmsAlvo/);
  assert.throws(() => gerarSlopeMap({ slopeRmsAlvo: 0 }), /slopeRmsAlvo/);
  assert.throws(() => gerarSlopeMap({ slopeRmsAlvo: Number.NaN }), /slopeRmsAlvo/);
  assert.throws(() => gerarSlopeMap({ semente: Number.NaN }), /semente/);
  assert.equal(rugosidadeDeVariancia(Number.NaN), 0.13);
  assert.equal(lobeGGX(1, 0), 1);
  assert.equal(lobeGGX(0.5, 0), 0);
  // Pico normalizado p/ qualquer rugosidade > 0: o denominador com
  // cancelamento devolvia 0,81 em 1e-4 e Infinity/NaN abaixo disso.
  for (const rug of [1e-4, 1e-5, 1e-10, 1e-100]) {
    assert.equal(lobeGGX(1, rug), 1, `pico rug=${rug}`);
    assert.ok(lobeGGX(0.5, rug) < 1e-20, `fora do pico rug=${rug}`);
  }
  assert.equal(lobeGGX(Number.NaN, 0.2), 0);
  assert.deepEqual(decodificarTexel(mapa, Number.NaN, 0),
    { slopeX: 0, slopeZ: 0, quebra: 0, variancia: 0 });
  // Mapa manual fora do domínio RGBA8/escalas do gerador: zero
  // declarado, nunca slope/quebra/variância NaN ou absurdos.
  const zero = { slopeX: 0, slopeZ: 0, quebra: 0, variancia: 0 };
  assert.deepEqual(decodificarTexel(
    { tamanho: 1, dados: [9999, Number.NaN, 'x', 9999], escalaSlope: -2, escalaVariancia: -3 },
    0, 0), zero);
  assert.deepEqual(decodificarTexel(
    { tamanho: 1, dados: new Uint8Array([255, 0, 255, 255]), escalaSlope: 1e308, escalaVariancia: 1e308 },
    0, 0), zero);
  assert.deepEqual(decodificarTexel(
    { tamanho: 513, dados: new Uint8Array(513 * 513 * 4), escalaSlope: 1, escalaVariancia: 1 },
    0, 0), zero);
  // Mapa são no teto segue decodificando exato.
  assert.deepEqual(decodificarTexel(
    { tamanho: 1, dados: new Uint8ClampedArray([255, 0, 255, 255]), escalaSlope: 16, escalaVariancia: 256 },
    0, 0), { slopeX: 16, slopeZ: -16, quebra: 1, variancia: 0 });
});


test('textura: opcoes null caem no padrao declarado', () => {
  class DataTexture { constructor(dados, w, h, formato) { this.dados = dados; this.userData = {}; } }
  const THREE = { DataTexture, RGBAFormat: 1, RepeatWrapping: 2,
    LinearFilter: 3, LinearMipmapLinearFilter: 4, NoColorSpace: 5 };
  const textura = criarTexturaSlopeMap(THREE, null);
  assert.equal(textura.userData.slopeMap.tamanho, 256);
  assert.equal(textura.anisotropy, 8);
});

test('getter hostil/mutante nas opções degrada sem apagar o são', () => {
  const boom = () => { throw new Error('boom'); };
  // Hostil vale ausente (padrão dele); tamanho são ao lado segue.
  const hostil = gerarSlopeMap({
    tamanho: 16, get semente() { boom(); }, get desconhecida() { boom(); },
  });
  assert.equal(hostil.tamanho, 16);
  assert.deepEqual(hostil.dados, gerarSlopeMap({ tamanho: 16 }).dados);
  // Proxy revogado idem, sem lançar no ownKeys do spread.
  const revogado = Proxy.revocable({}, {}); revogado.revoke();
  assert.equal(gerarSlopeMap(revogado.proxy).tamanho, SLOPE_MAP_PADRAO.tamanho);
  // Mutante lido 1×: o validado é o gerado.
  let leituras = 0;
  const mutante = gerarSlopeMap({
    get tamanho() { leituras += 1; return leituras === 1 ? 16 : 512; },
  });
  assert.equal(mutante.tamanho, 16);
  assert.equal(leituras, 1);
  // Explícito inválido segue nomeado, sem conversão do chamador.
  assert.throws(() => gerarSlopeMap({ tamanho: null }),
    /slope-map: tamanho.*object/);
  assert.throws(() => gerarSlopeMap({ tamanho: Symbol('x') }),
    /slope-map: tamanho.*symbol/);
  assert.throws(() => gerarSlopeMap({
    tamanho: 16, semente: { toString() { boom(); } },
  }), /slope-map: semente.*object/);
  // Texto gigante ecoa só até o teto de diagnóstico (160): a
  // mensagem nomeada não incha com a opção corrompida.
  for (const opcoes of [
    { tamanho: 'x'.repeat(100_000) },
    { slopeRmsAlvo: 'y'.repeat(100_000) },
    { semente: 'z'.repeat(100_000) },
  ]) {
    assert.throws(() => gerarSlopeMap(opcoes), (erro) => {
      assert.ok(erro.message.length < 300, `mensagem=${erro.message.length}`);
      return true;
    });
  }
  // Texto curto segue exato no erro nomeado.
  assert.throws(() => gerarSlopeMap({ tamanho: 'grande' }),
    /veio grande$/);
  // Textura: anisotropia/desconhecida hostis não derrubam o são.
  class DataTexture { constructor(dados, w, h, formato) { this.dados = dados; this.userData = {}; } }
  const THREE = { DataTexture, RGBAFormat: 1, RepeatWrapping: 2,
    LinearFilter: 3, LinearMipmapLinearFilter: 4, NoColorSpace: 5 };
  const textura = criarTexturaSlopeMap(THREE, {
    tamanho: 16, get anisotropia() { boom(); }, get x() { boom(); },
  });
  assert.equal(textura.userData.slopeMap.tamanho, 16);
  assert.equal(textura.anisotropy, 8);
  // Decodificar: tamanho mutante fotografado 1× (validado = indexado)
  // e hostil vale o zero declarado.
  const base = gerarSlopeMap({ tamanho: 16 });
  let leiturasMapa = 0;
  const mapaMutante = {
    get tamanho() { leiturasMapa += 1; return leiturasMapa === 1 ? 16 : 512; },
    dados: base.dados, escalaSlope: base.escalaSlope,
    escalaVariancia: base.escalaVariancia,
  };
  assert.deepEqual(decodificarTexel(mapaMutante, 3, 4),
    decodificarTexel(base, 3, 4));
  assert.equal(leiturasMapa, 1);
  assert.deepEqual(decodificarTexel(
    { get tamanho() { boom(); }, dados: base.dados,
      escalaSlope: 1, escalaVariancia: 1 }, 0, 0),
  { slopeX: 0, slopeZ: 0, quebra: 0, variancia: 0 });
  // dados proxy/revogado: instanceof passa (ou lança) e length/índice
  // lançam sem slot interno — zero declarado, nunca o erro cru.
  const zeroTexel = { slopeX: 0, slopeZ: 0, quebra: 0, variancia: 0 };
  assert.deepEqual(decodificarTexel(
    { ...base, dados: new Proxy(base.dados, {}) }, 1, 1), zeroTexel);
  const dadosRevogados = Proxy.revocable(base.dados, {});
  dadosRevogados.revoke();
  assert.deepEqual(decodificarTexel(
    { ...base, dados: dadosRevogados.proxy }, 1, 1), zeroTexel);
  // Mapa são ao lado segue decodificando exato.
  assert.deepEqual(decodificarTexel(base, 3, 4),
    decodificarTexel({ ...base }, 3, 4));
});

test('textura: fronteira do adaptador hostil/congelada degrada sem derrubar', () => {
  const boom = () => { throw new Error('boom'); };
  const constantes = { RGBAFormat: 1, RepeatWrapping: 2,
    LinearFilter: 3, LinearMipmapLinearFilter: 4, NoColorSpace: 5 };
  // Setter hostil num campo não apaga os sãos ao lado.
  class SetterHostil {
    constructor() {
      this.userData = {};
      Object.defineProperty(this, 'wrapS', { set: boom });
    }
  }
  const t1 = criarTexturaSlopeMap(
    { ...constantes, DataTexture: SetterHostil }, { tamanho: 16 });
  assert.equal(t1.wrapT, 2);
  assert.equal(t1.anisotropy, 8);
  assert.equal(t1.userData.slopeMap.tamanho, 16);
  // Textura congelada e userData nulo seguem devolvendo a textura.
  class Congelada { constructor() { this.userData = {}; Object.freeze(this); } }
  assert.ok(criarTexturaSlopeMap(
    { ...constantes, DataTexture: Congelada }, { tamanho: 16 }));
  class SemUserData { constructor() { this.userData = null; } }
  const t2 = criarTexturaSlopeMap(
    { ...constantes, DataTexture: SemUserData }, { tamanho: 16 });
  assert.equal(t2.userData.slopeMap.tamanho, 16);
  assert.equal(t2.wrapS, 2);
  // Constante hostil vale ausente; as sãs seguem exatas.
  class DataTexture { constructor(d, w, h, f) { this.formato = f; this.userData = {}; } }
  const t3 = criarTexturaSlopeMap({
    ...constantes, DataTexture, get RepeatWrapping() { boom(); },
  }, { tamanho: 16 });
  assert.equal(t3.formato, 1);
  assert.equal(t3.wrapS, undefined);
  assert.equal(t3.minFilter, 4);
  // Sem DataTexture utilizável reprova nomeado, nunca boom cru.
  assert.throws(() => criarTexturaSlopeMap(null, { tamanho: 16 }),
    /slope-map: THREE\.DataTexture indisponível/);
  assert.throws(() => criarTexturaSlopeMap(
    { ...constantes, get DataTexture() { boom(); } }, { tamanho: 16 }),
  /slope-map: THREE\.DataTexture indisponível/);
  class Quebrada { constructor() { boom(); } }
  assert.throws(() => criarTexturaSlopeMap(
    { ...constantes, DataTexture: Quebrada }, { tamanho: 16 }),
  /slope-map: THREE\.DataTexture falhou/);
});

console.log(`\n${passed} testes de slope map OK`);
