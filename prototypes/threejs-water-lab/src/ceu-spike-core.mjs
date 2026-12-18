// Bay of All Saints — céu item 9: degraus futuros atrás de flag
// (núcleo puro, engine-neutro). Relatório lanes/agua-ceu-ceu.md
// §2.7/§2.9/§2.11 e fila item 9: CSM 2 cascatas, billboard/canopy
// atlas de nuvem e spike Hillaire/takram. NADA aqui liga por
// padrão: sem `?ceuSpike=csm2|atlas|hillaire` o spike não existe,
// e mesmo com a flag ele é instrumento de medição — promover a
// padrão exige medição no PC do Ordax (GTX 750, janela em foco) e
// decisão registrada, como manda o AGENTS.md p/ performance.
//
// Custos deste arquivo são ESTIMATIVAS DECLARADAS do relatório
// (ordem de grandeza a 1080p), nunca medição. avaliarSpike é
// fail-closed: sem medição real devolve 'nao-promover' nomeando o
// que falta, em vez de chutar veredito.

import { campoOpcoesCeu } from './ceu-core.mjs';
import { paramsUrlReais, lerParamUrl } from './clima.js';

export const CEU_SPIKE_SCHEMA = 'boas/ceu-spike-v1';
export const MODOS_CEU_SPIKE = Object.freeze(['csm2', 'atlas', 'hillaire']);

// Flag opt-in única do spike. Valor inválido NÃO cai p/ um modo
// qualquer: devolve modo null + o valor recusado declarado, p/ o
// snapshot mostrar o erro em vez de fingir que ligou algo.
export function parseCeuSpike(entrada) {
  // params: URLSearchParams (ou string de query) — nome que o
  // check_docs.py reconhece como parâmetro de URL do runtime.
  // Só string de query ou URLSearchParams de verdade ligam o spike:
  // objeto fingindo params ({get: () => 'csm2'}, valor com toString)
  // inventava opt-in que a URL não declarou — e get/valor ilegível
  // (null-proto) lançava em vez de desligado declarado.
  const params = typeof entrada === 'string'
    ? new URLSearchParams(entrada.startsWith('?') ? entrada.slice(1) : entrada)
    : paramsUrlReais(entrada);
  const valor = lerParamUrl(params, 'ceuSpike');
  if (valor == null || valor === '' || valor === '0' || valor === 'off') {
    return { modo: null, recusado: null };
  }
  const modo = valor.toLowerCase();
  // Recusado com o teto de 160 do snapshot saneado (mesma régua do
  // pedido de clima/origem de áudio): ?ceuSpike=<megabytes> ecoava
  // cru no snapshot do spike e inchava o diagnóstico serializado.
  if (!MODOS_CEU_SPIKE.includes(modo)) {
    return { modo: null, recusado: valor.slice(0, 160) };
  }
  return { modo, recusado: null };
}

const finito = (v, padrao) => (Number.isFinite(v) ? v : padrao);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
// Curva que satura: número não-NaN entra no clamp (infinito vale o
// limite, como 1e308 já valia); NaN/não-número segue o padrão
// declarado. Sem isso o limite da curva era descontínuo: espessura
// infinita valia nuvem fina (beer 1) e cos/g infinitos caíam no
// padrão isotrópico, em vez de saturar.
const saturar = (v, padrao, min, max) => clamp(
  typeof v === 'number' && !Number.isNaN(v) ? v : padrao, min, max);

// Domínio do frustum do spike: far da câmera ~1100 (mesmo teto do
// longe do plano CSM2). Fora dele o split quebrava: longe=1e308
// devolvia break Infinity e perto=1e308 punha perto > longe com
// breaks [1,1] (cascata perto vazia). Faixa normalizada numa régua
// só p/ splits e plano declararem o mesmo frustum.
const LONGE_MAX_CSM = 1100;
function faixaFrustumCsm(perto, longe, folga) {
  const n = clamp(finito(perto, 0.5), 0.01, LONGE_MAX_CSM - folga);
  const f = clamp(finito(longe, 400), n + folga, LONGE_MAX_CSM);
  return [n, f];
}

// Splits práticos (log × uniforme, lambda=0,5 — o mesmo esquema do
// CSM oficial 'practical'): cascata perto nítida, longe cobre o
// resto sem gastar texel onde ninguém olha.
export function splitsPraticos(perto, longe, cascatas = 2, lambda = 0.5) {
  const [n, f] = faixaFrustumCsm(perto, longe, 1);
  // Cascatas sem teto alocavam a lista pedida (1e9 = trava/OOM);
  // CSM real usa 2, degrau futuro cabe em 8.
  const c = clamp(Math.round(finito(cascatas, 2)), 1, 8);
  const l = clamp(finito(lambda, 0.5), 0, 1);
  const breaks = [];
  for (let i = 1; i <= c; i++) {
    const t = i / c;
    const log = n * (f / n) ** t;
    const uni = n + (f - n) * t;
    breaks.push((l * log + (1 - l) * uni) / f);
  }
  breaks[c - 1] = 1;
  return breaks;
}

export const CASTERS_CASCATA_MAX = 1_000_000;

// Plano CSM 2 cascatas: splits, memória dos mapas e draw calls do
// passe de profundidade SE os casters forem declarados (medição do
// adaptador/item 6). Sem casters declarados, drawCalls=null — o
// custo real é CPU por caster re-emitido, e inventar número aqui
// violaria a regra de medição do projeto.
export function planoCsm2(opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  // Getter hostil nas opções derrubava o plano inteiro: régua
  // única do núcleo, campo ilegível vale o padrão dele.
  const campo = (chave, padrao) => campoOpcoesCeu(opcoes, chave, padrao);
  const [perto, longe] = faixaFrustumCsm(campo('perto', null), campo('longe', null), 10);
  const mapaBruto = clamp(finito(campo('mapa', 1024), 1024), 256, 4096);
  const mapa = 2 ** Math.round(Math.log2(mapaBruto));
  const breaks = splitsPraticos(perto, longe, 2, campo('lambda', null));
  // Casters declarados só valem completos: exatamente 2 contagens
  // inteiras >= 0, uma por cascata. Lista curta/esparsa, Infinity,
  // fração ou terceira cascata truncada inventavam custo menor que
  // o real ([50] declarava 50 no total, [Infinity, 0] declarava 0)
  // — medição malformada é sem medição, drawCalls=null. Contagem
  // absurda idem: [1e308, 1e308] é "inteiro" p/ o JS e a soma
  // transbordava p/ drawCallsProfundidade Infinity no plano
  // congelado (JSON null, custo impossível fingindo medição).
  // Teto = mesmo domínio de calls do renderInfo (1M), generoso
  // p/ cidade/tier maior em qualquer hardware — GTX 750 é piso,
  // não teto; acima dele é dado corrompido, não qualidade.
  const castersBrutos = campo('castersPorCascata', null);
  const contagemCasters = (v) => Number.isInteger(v) && v >= 0
    && v <= CASTERS_CASCATA_MAX;
  // Fotografia única da lista: índice hostil/revogado derrubava o
  // plano e mutante validava uma contagem e publicava outra
  // (Infinity no custo). Ilegível vale sem medição declarada.
  let castersFoto = null;
  try {
    if (Array.isArray(castersBrutos)
      && campoOpcoesCeu(castersBrutos, 'length', null) === 2) {
      castersFoto = [
        campoOpcoesCeu(castersBrutos, 0, null),
        campoOpcoesCeu(castersBrutos, 1, null),
      ];
    }
  } catch { castersFoto = null; }
  const casters = castersFoto
    && contagemCasters(castersFoto[0]) && contagemCasters(castersFoto[1])
    ? castersFoto
    : null;
  return Object.freeze({
    modo: 'csm2',
    cascatas: 2,
    perto,
    longe,
    mapa,
    breaks: Object.freeze(breaks),
    // Shadow map WebGL2: depth texture; 4 B/texel é o piso
    // declarado (driver pode usar mais — medir, não prometer).
    memoriaMapasBytes: 2 * mapa * mapa * 4,
    drawCallsProfundidade: casters ? casters.reduce((a, b) => a + b, 0) : null,
    castersPorCascata: casters ? Object.freeze(casters) : null,
    // Cada cascata re-emite os casters dela: o teto do item 6
    // (200 calls p/ 1 cascata) NÃO vale dobrado automaticamente.
    tetoReferenciaItem6: 200,
  });
}

// --- Atlas de nuvem empacotado (§2.7) ------------------------------
// Tileável por construção: ruído de valor em grade com wrap inteiro
// (período = células da oitava), fbm 4 oitavas, semente fixa =>
// determinístico entre boots/máquinas. Canais: R densidade,
// G magnitude do gradiente (slope p/ sombrear borda), B espessura
// (densidade suavizada, p/ Beer–Powder), A cobertura (alpha).
function hashGrade(ix, iy, semente) {
  let h = (ix * 374761393 + iy * 668265263 + semente * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function ruidoTileavel(u, v, celulas, semente) {
  const x = u * celulas;
  const y = v * celulas;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const wrap = (i) => ((i % celulas) + celulas) % celulas;
  const a = hashGrade(wrap(ix), wrap(iy), semente);
  const b = hashGrade(wrap(ix + 1), wrap(iy), semente);
  const c = hashGrade(wrap(ix), wrap(iy + 1), semente);
  const d = hashGrade(wrap(ix + 1), wrap(iy + 1), semente);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

export function gerarAtlasNuvem(opcoes = {}) {
  // Opções não-objeto (null de save/URL/config) lançavam TypeError
  // opaco na desestruturação; fora do contrato vale o padrão
  // inteiro declarado (mesma régua de planoCsm2/configSombra).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const tamanhoBruto = clamp(finito(campoOpcoesCeu(opcoes, 'tamanho', 256), 256), 64, 1024);
  const tamanho = 2 ** Math.round(Math.log2(tamanhoBruto));
  const semente = Math.round(finito(campoOpcoesCeu(opcoes, 'semente', 7), 7));
  const coberturaAlvo = clamp(finito(campoOpcoesCeu(opcoes, 'cobertura', 0.45), 0.45), 0.05, 0.95);
  const densidade = new Float32Array(tamanho * tamanho);
  let soma = 0;
  for (let y = 0; y < tamanho; y++) {
    for (let x = 0; x < tamanho; x++) {
      const u = x / tamanho;
      const v = y / tamanho;
      let valor = 0;
      let amplitude = 0.55;
      let celulas = 4;
      for (let oitava = 0; oitava < 4; oitava++) {
        valor += amplitude * ruidoTileavel(u, v, celulas, semente + oitava * 101);
        amplitude *= 0.55;
        celulas *= 2;
      }
      densidade[y * tamanho + x] = valor;
      soma += valor;
    }
  }
  // Limiar p/ a cobertura pedida sair do dado, não de chute:
  // quantil da distribuição real do fbm gerado.
  const ordenado = Float32Array.from(densidade).sort();
  const limiar = ordenado[Math.floor((1 - coberturaAlvo) * (ordenado.length - 1))];
  // Largura da rampa de alpha a partir da dispersão real: alpha=0,5
  // exatamente no limiar, p/ a cobertura medida sair perto do alvo.
  const dispersao = ordenado[Math.floor(0.95 * (ordenado.length - 1))]
    - ordenado[Math.floor(0.05 * (ordenado.length - 1))];
  const larguraRampa = Math.max(0.04, dispersao * 0.6);
  const dados = new Uint8Array(tamanho * tamanho * 4);
  let cobertos = 0;
  let somaAlpha = 0;
  const em = (x, y) => densidade[
    (((y % tamanho) + tamanho) % tamanho) * tamanho
    + (((x % tamanho) + tamanho) % tamanho)];
  for (let y = 0; y < tamanho; y++) {
    for (let x = 0; x < tamanho; x++) {
      const d = em(x, y);
      const alpha = clamp((d - limiar) / larguraRampa + 0.5, 0, 1);
      const gradiente = Math.hypot(em(x + 1, y) - em(x - 1, y), em(x, y + 1) - em(x, y - 1));
      // Espessura: média 3×3 da densidade acima do limiar (proxy
      // barato de caminho óptico p/ Beer–Powder no fragmento).
      let vizinhos = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) vizinhos += Math.max(0, em(x + dx, y + dy) - limiar);
      }
      const i = (y * tamanho + x) * 4;
      dados[i] = Math.round(clamp(d, 0, 1) * 255);
      dados[i + 1] = Math.round(clamp(gradiente * 6, 0, 1) * 255);
      dados[i + 2] = Math.round(clamp(vizinhos / 9 / 0.25, 0, 1) * 255);
      dados[i + 3] = Math.round(alpha * 255);
      if (alpha > 0.5) cobertos++;
      somaAlpha += alpha;
    }
  }
  return {
    tamanho,
    semente,
    dados,
    limiar,
    mediaDensidade: soma / densidade.length,
    coberturaMedida: cobertos / densidade.length,
    alphaMedio: somaAlpha / densidade.length,
    memoriaBytes: dados.length,
  };
}

// Iluminação analítica do atlas (§2.7): Beer–Powder + fase
// Henyey–Greenstein de dois lobos. Espelho JS das constantes que o
// adaptador injeta no GLSL — uma fonte só p/ os números.
export const ATLAS_LUZ = Object.freeze({
  extincao: 2.6, // Beer: exp(-extincao × espessura)
  powder: 0.55, // quanto o termo powder clareia a borda fina
  gFrente: 0.65, // lobo p/ frente (silver lining olhando p/ o sol)
  gTras: -0.25, // lobo p/ trás (brilho de costas p/ o sol)
  misturaLobos: 0.7,
});

export function faseHenyeyGreenstein(cosTeta, g) {
  const c = saturar(cosTeta, 0, -1, 1);
  const gg = saturar(g, 0, -0.95, 0.95);
  const denominador = (1 + gg * gg - 2 * gg * c) ** 1.5;
  return (1 - gg * gg) / Math.max(denominador, 1e-6);
}

export function iluminacaoAtlas(opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const espessura = campoOpcoesCeu(opcoes, 'espessura', 0);
  const cosSol = campoOpcoesCeu(opcoes, 'cosSol', 0);
  const e = saturar(espessura, 0, 0, 1);
  const beer = Math.exp(-ATLAS_LUZ.extincao * e);
  const powder = 1 - Math.exp(-ATLAS_LUZ.extincao * 2 * e);
  const fase = ATLAS_LUZ.misturaLobos * faseHenyeyGreenstein(cosSol, ATLAS_LUZ.gFrente)
    + (1 - ATLAS_LUZ.misturaLobos) * faseHenyeyGreenstein(cosSol, ATLAS_LUZ.gTras);
  return {
    beer,
    powder,
    fase,
    // Transmissão combinada normalizada ~0..1 p/ o fragmento somar
    // ao termo difuso sem estourar o branco da nuvem.
    transmissao: clamp((beer + ATLAS_LUZ.powder * powder) * fase, 0, 1.5),
  };
}

// --- Hillaire/takram (§2.11): plano e bloqueios, sem fingir ------
// LUTs do paper (tamanhos declarados no relatório). O spike NÃO
// implementa atmosfera física: sem pós-processamento HDR e sem a
// dependência decidida, shader próprio seria aposta cara. O que
// este plano entrega é o custo dimensionado e os bloqueios nomeados
// p/ a decisão ser tomada com número, não com entusiasmo.
export function planoHillaire(opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const largura = clamp(finito(campoOpcoesCeu(opcoes, 'largura', 1920), 1920), 320, 7680);
  const altura = clamp(finito(campoOpcoesCeu(opcoes, 'altura', 1080), 1080), 240, 4320);
  const luts = [
    { nome: 'transmittance', largura: 256, altura: 64 },
    { nome: 'multi-scatter', largura: 32, altura: 32 },
    { nome: 'sky-view', largura: 200, altura: 100 },
    { nome: 'aerial-froxel', largura: 32, altura: 32, profundidade: 32 },
  ].map((lut) => ({
    ...lut,
    // RGBA16F = 8 B/texel.
    bytes: lut.largura * lut.altura * (lut.profundidade ?? 1) * 8,
  }));
  return Object.freeze({
    modo: 'hillaire',
    implementado: false,
    luts: Object.freeze(luts),
    memoriaLutsBytes: luts.reduce((a, l) => a + l.bytes, 0),
    // Buffer HDR fullscreen que o modo post-process exige.
    memoriaBufferHdrBytes: Math.round(largura * altura * 8),
    passesFullscreenExtras: 1,
    bloqueios: Object.freeze([
      'exige pipeline de pos-processamento HDR que o jogo nao tem',
      'dependencia @takram/three-atmosphere nao decidida nem instalada',
      'conflita com reflexo planar e fog direcional atuais',
      'ganho sobre Preetham+fog+IBL e menor que o salto ja entregue',
    ]),
    recomendacao: 'nao-agora',
  });
}

// Estimativas do relatório (ordem de grandeza, 1080p, GTX 750).
// `medido:false` em tudo: quem apresentar estes números como
// medição está mentindo — o aceite é no PC, janela em foco.
export function custosDeclarados() {
  return Object.freeze({
    medido: false,
    fonte: 'lanes/agua-ceu-ceu.md (estimativas, nao medicoes)',
    csm2: Object.freeze({
      drawCallsExtras: 'casters das 2 cascatas (medir; teto item 6 = 200 p/ 1)',
      gpuMsEstimado: [0.6, 2.0],
      memoriaMapasBytes: planoCsm2().memoriaMapasBytes,
    }),
    atlas: Object.freeze({
      drawCallsExtras: 2,
      gpuMsEstimado: [0.1, 0.3],
      memoriaAtlasBytes: 256 * 256 * 4,
    }),
    hillaire: Object.freeze({
      drawCallsExtras: '1 passe fullscreen + LUTs',
      gpuMsEstimado: null, // LUTs ~0,17ms numa GTX 1080 (paper); aqui nao vale
      memoriaLutsBytes: planoHillaire().memoriaLutsBytes,
    }),
  });
}

// Veredito fail-closed p/ promover qualquer degrau a padrão.
// Medição válida = frame/draw calls medidos no hardware-alvo com
// janela em foco (AGENTS.md). Sem isso: nao-promover, nomeando o
// que falta. Com medição, compara contra o teto declarado.
export function avaliarSpike(modo, medicao) {
  if (!MODOS_CEU_SPIKE.includes(modo)) {
    // Só texto ecoa: modo BigInt/circular cru quebrava o JSON do
    // veredito/snapshot inteiro (mesma régua dos demais snapshots).
    // Texto com o teto de 160 do recusado do parseCeuSpike: modo
    // inválido de megabytes ecoava cru aqui e inchava o veredito
    // serializado, mesmo com a flag já capada na entrada.
    return {
      veredito: 'invalido', faltando: ['modo'],
      modo: typeof modo === 'string' ? modo.slice(0, 160) : null,
    };
  }
  // Medição fotografada campo a campo, uma vez: getter hostil
  // derrubava o veredito e mutante validava um custo e comparava
  // outro contra o teto. Ilegível vale ausente = nao-promover.
  const campo = (chave) => campoOpcoesCeu(medicao ?? {}, chave, null);
  const hardwareAlvo = campo('hardwareAlvo');
  const janelaEmFoco = campo('janelaEmFoco');
  const gpuMsExtra = campo('gpuMsExtra');
  const drawCallsExtras = campo('drawCallsExtras');
  const faltando = [];
  if (hardwareAlvo !== true) faltando.push('medicao-hardware-alvo');
  if (janelaEmFoco !== true) faltando.push('janela-em-foco');
  // Negativo é medição impossível, não "abaixo do teto": sem isto
  // gpuMsExtra=-5 promovia o spike (fail-open no gate).
  if (!Number.isFinite(gpuMsExtra) || gpuMsExtra < 0) {
    faltando.push('gpu-ms-extra');
  }
  // Draw call é contagem: fração (2,5) não é medição e promovia
  // dentro do teto como se fosse custo medido.
  if (!Number.isInteger(drawCallsExtras) || drawCallsExtras < 0) {
    faltando.push('draw-calls-extras');
  }
  if (faltando.length > 0) return { veredito: 'nao-promover', faltando, modo };
  const tetos = { csm2: { gpuMs: 1.0, drawCalls: 200 }, atlas: { gpuMs: 0.3, drawCalls: 3 } };
  if (modo === 'hillaire') {
    return { veredito: 'nao-promover', faltando: ['decisao-pos-hdr'], modo };
  }
  const teto = tetos[modo];
  const excedeu = [];
  if (gpuMsExtra > teto.gpuMs) excedeu.push('gpu-ms');
  if (drawCallsExtras > teto.drawCalls) excedeu.push('draw-calls');
  return {
    veredito: excedeu.length === 0 ? 'promovivel' : 'acima-do-teto',
    faltando: [],
    excedeu,
    teto,
    modo,
  };
}
