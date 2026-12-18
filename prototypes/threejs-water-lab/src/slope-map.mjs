// Slope map assado da água (água item 2 ⭐, lanes/agua-ceu-agua.md §2.2):
// textura tileável gerada em código no boot (sem asset/licença) que troca
// o value-noise por hash + senos de ripple do fragmento — sem mip nem
// aniso, cintilava em rasante e o hash sin é caro em Maxwell — por 2–3
// fetches filtrados (mipmaps + aniso), no padrão clássico do Water/Water2
// oficiais (amostras rolando em escalas/direções distintas).
//
// Canais (RGBA8):
//   RG = slope (∂h/∂x, ∂h/∂z) codificado 0,5 + slope/(2·escalaSlope)
//   B  = ruído de quebra 0..1 (espuma/variação do corpo, ex-hash/noise)
//   A  = |slope|²/escalaVariancia — com o mip filtrando RG (média) e A
//        (média dos quadrados), o shader recupera a variância aposentada
//        var = E[|s|²] − |E[s]|² (LEAN/Toksvig simplificado) e a soma à
//        rugosidade do especular: detalhe que o footprint aposenta vira
//        glitter alongado em vez de sumir ou cintilar.
//
// Geração: soma de senos direcionais com vetor de onda INTEIRO por tile
// (tileável exato, sem costura) e fases pseudoaleatórias de semente fixa;
// slope é a derivada analítica da mesma soma. Núcleo puro; a DataTexture
// recebe o THREE de quem chama (testável em Node sem three).

export const SLOPE_MAP_PADRAO = Object.freeze({
  tamanho: 256, // 512 no tier high, se o gate de FPS permitir
  semente: 0xB0A5,
  slopeRmsAlvo: 0.42, // RMS de |slope| do tile, antes dos pesos do shader
});

// LCG determinístico (mesma textura em todo boot/máquina).
function criarRng(semente) {
  let estado = semente >>> 0;
  return () => {
    estado = (Math.imul(estado, 1664525) + 1013904223) >>> 0;
    return estado / 4294967296;
  };
}

// Componentes do espectro: oitavas de 3 a 48 ciclos/tile, amplitude de
// altura ∝ 1/f (slope por oitava ~constante, espectro de água calma).
function componentes({ semente }) {
  const rng = criarRng(semente);
  const lista = [];
  for (const [ciclos, quantos] of [[3, 6], [6, 8], [12, 10], [24, 12], [48, 12]]) {
    for (let i = 0; i < quantos; i += 1) {
      const angulo = rng() * Math.PI * 2;
      // Vetor inteiro próximo da direção sorteada (tileável exato).
      let nx = Math.round(Math.cos(angulo) * ciclos);
      let nz = Math.round(Math.sin(angulo) * ciclos);
      if (nx === 0 && nz === 0) nx = ciclos;
      lista.push({ nx, nz, amp: 1 / ciclos, fase: rng() * Math.PI * 2 });
    }
  }
  return lista;
}

export function gerarSlopeMap(opcoes = {}) {
  const { tamanho, semente, slopeRmsAlvo } = { ...SLOPE_MAP_PADRAO, ...opcoes };
  // Teto do domínio declarado (512 = tier high): sem ele, tamanho
  // gigante passava no gate e a geração no boot travava/OOM —
  // 2048 já leva segundos, 65536+ não retorna. Fail-closed nomeado.
  if (!Number.isInteger(tamanho) || tamanho < 16 || tamanho > 512
    || (tamanho & (tamanho - 1)) !== 0) {
    throw new Error(`slope-map: tamanho deve ser potência de 2 em 16..512, veio ${tamanho}`);
  }
  // RMS 0/negativo/NaN gerava escala 0/NaN e RG todo 0 no shader
  // (slope -escala em todo texel); semente quebrada idem. Fail-closed
  // nomeado, como o tamanho — tier de qualidade não inventa mapa.
  if (!Number.isFinite(slopeRmsAlvo) || slopeRmsAlvo <= 0 || slopeRmsAlvo > 2) {
    throw new Error(`slope-map: slopeRmsAlvo deve ser (0,2], veio ${slopeRmsAlvo}`);
  }
  if (!Number.isFinite(semente)) {
    throw new Error(`slope-map: semente deve ser finita, veio ${semente}`);
  }
  const comps = componentes({ semente });
  const total = tamanho * tamanho;
  const slopeX = new Float32Array(total);
  const slopeZ = new Float32Array(total);
  const altura = new Float32Array(total);
  const doisPi = Math.PI * 2;
  // Recorrência trigonométrica por linha (rotação de fase constante):
  // 256²×48 componentes sem sin/cos por texel — geração no boot tem de
  // custar dezenas de ms, não segundos. Reancora a cada 64 passos p/
  // o erro de rotação não acumular.
  for (const c of comps) {
    const passo = (doisPi * c.nx) / tamanho;
    const cosPasso = Math.cos(passo);
    const sinPasso = Math.sin(passo);
    const dAmp = c.amp * doisPi;
    for (let j = 0; j < tamanho; j += 1) {
      const faseLinha = doisPi * c.nz * (j / tamanho) + c.fase;
      let s = Math.sin(faseLinha);
      let co = Math.cos(faseLinha);
      const base = j * tamanho;
      for (let i = 0; i < tamanho; i += 1) {
        if (i > 0 && i % 64 === 0) {
          const fase = faseLinha + passo * i;
          s = Math.sin(fase);
          co = Math.cos(fase);
        }
        const idx = base + i;
        altura[idx] += c.amp * s;
        const d = dAmp * co;
        slopeX[idx] += d * c.nx;
        slopeZ[idx] += d * c.nz;
        const proximoS = s * cosPasso + co * sinPasso;
        co = co * cosPasso - s * sinPasso;
        s = proximoS;
      }
    }
  }
  // Normaliza p/ o RMS alvo e mede as escalas de codificação reais.
  let somaQuadrados = 0;
  for (let i = 0; i < total; i += 1) somaQuadrados += slopeX[i] ** 2 + slopeZ[i] ** 2;
  const ganho = slopeRmsAlvo / Math.sqrt(somaQuadrados / total);
  let escalaSlope = 0;
  let escalaVariancia = 0;
  let alturaMin = Infinity;
  let alturaMax = -Infinity;
  for (let i = 0; i < total; i += 1) {
    slopeX[i] *= ganho;
    slopeZ[i] *= ganho;
    escalaSlope = Math.max(escalaSlope, Math.abs(slopeX[i]), Math.abs(slopeZ[i]));
    escalaVariancia = Math.max(escalaVariancia, slopeX[i] ** 2 + slopeZ[i] ** 2);
    alturaMin = Math.min(alturaMin, altura[i]);
    alturaMax = Math.max(alturaMax, altura[i]);
  }
  // RMS finito minúsculo (ex.: 1e-320) subfluía o Float32 p/ escala 0
  // e a codificação dividia por zero: RG todo 0 (slope -escala em
  // todo texel) sem erro. Sem escala provada, reprova nomeado.
  if (!(escalaSlope > 0) || !(escalaVariancia > 0)
    || !Number.isFinite(escalaSlope) || !Number.isFinite(escalaVariancia)) {
    throw new Error(`slope-map: slopeRmsAlvo sem escala representável, veio ${slopeRmsAlvo}`);
  }
  const dados = new Uint8Array(total * 4);
  const faixaAltura = alturaMax - alturaMin || 1;
  for (let i = 0; i < total; i += 1) {
    dados[i * 4] = Math.round((0.5 + slopeX[i] / (2 * escalaSlope)) * 255);
    dados[i * 4 + 1] = Math.round((0.5 + slopeZ[i] / (2 * escalaSlope)) * 255);
    dados[i * 4 + 2] = Math.round(((altura[i] - alturaMin) / faixaAltura) * 255);
    dados[i * 4 + 3] = Math.round(((slopeX[i] ** 2 + slopeZ[i] ** 2) / escalaVariancia) * 255);
  }
  return {
    tamanho,
    dados,
    escalaSlope,
    escalaVariancia,
    slopeRms: slopeRmsAlvo,
    componentes: comps.length,
  };
}

// Decodifica um texel (espelho CPU do que o shader faz com RG/A).
export function decodificarTexel(mapa, i, j) {
  // Mapa manual/corrompido fora do domínio do gerador vale o zero
  // declarado, como índice inválido: sem o tipo RGBA8, dado comum
  // [9999, NaN, 'x', 9999] devolvia slope/quebra/variância NaN ou
  // absurdos, e escala negativa/gigante invertia/amplificava o slope
  // (mesma régua do campoCostaValido). Tetos generosos sobre o
  // gerador (RMS ≤2: escala observada ≤~7,2 e variância ≤~52).
  let valido = false;
  try {
    valido = Boolean(mapa) && Number.isInteger(mapa.tamanho)
      && mapa.tamanho >= 1 && mapa.tamanho <= 512
      && (mapa.dados instanceof Uint8Array
        || mapa.dados instanceof Uint8ClampedArray)
      && mapa.dados.length >= mapa.tamanho * mapa.tamanho * 4
      && Number.isFinite(i) && Number.isFinite(j)
      && Number.isFinite(mapa.escalaSlope)
      && mapa.escalaSlope > 0 && mapa.escalaSlope <= 16
      && Number.isFinite(mapa.escalaVariancia)
      && mapa.escalaVariancia >= 0 && mapa.escalaVariancia <= 256;
  } catch { valido = false; }
  if (!valido) {
    return { slopeX: 0, slopeZ: 0, quebra: 0, variancia: 0 };
  }
  i = Math.trunc(i); j = Math.trunc(j);
  const { tamanho, dados, escalaSlope, escalaVariancia } = mapa;
  const idx = (((j % tamanho) + tamanho) % tamanho) * tamanho
    + (((i % tamanho) + tamanho) % tamanho);
  const slopeX = (dados[idx * 4] / 255 - 0.5) * 2 * escalaSlope;
  const slopeZ = (dados[idx * 4 + 1] / 255 - 0.5) * 2 * escalaSlope;
  const quadradoMedio = (dados[idx * 4 + 3] / 255) * escalaVariancia;
  return {
    slopeX,
    slopeZ,
    quebra: dados[idx * 4 + 2] / 255,
    // Num texel isolado var≈0 (E[|s|²]=|s|²); com mip ela cresce.
    variancia: Math.max(0, quadradoMedio - (slopeX ** 2 + slopeZ ** 2)),
  };
}

// Rugosidade efetiva: variância aposentada (slope map + ondas curtas)
// alarga o lóbulo. Espelho CPU da fórmula do fragmento.
export function rugosidadeDeVariancia(variancia, base = 0.13) {
  const varOk = Number.isFinite(variancia) ? Math.max(0, variancia) : 0;
  const baseOk = Number.isFinite(base) ? Math.min(0.65, Math.max(0, base)) : 0.13;
  return Math.min(0.65, Math.sqrt(baseOk * baseOk + varOk));
}

// Lóbulo GGX normalizado (pico 1) p/ o glitter do sol — substitui o
// pow190+pow48: com rugosidade maior o caminho de glitter alonga em vez
// de virar ponto + ruído. Espelho CPU do fragmento.
export function lobeGGX(ndh, rugosidade) {
  if (!Number.isFinite(ndh) || !Number.isFinite(rugosidade)) return 0;
  const c = Math.min(1, Math.max(0, ndh));
  const rug = Math.min(1, Math.max(0, rugosidade));
  if (rug === 0) return c >= 1 ? 1 : 0; // limite espelho, sem 0/0
  const alfa2 = rug ** 4;
  // Alfa2 subfluído (rug minúscula) é o mesmo limite espelho.
  if (alfa2 === 0) return c >= 1 ? 1 : 0;
  // Denominador sem cancelamento: c²(α²−1)+1 arredondava p/ 0 no
  // pico com rug ≤1e-4 (lóbulo Infinity/NaN em vez do pico 1) e já
  // errava o pico em 1e-4 (0,81). (1−c²)+c²α² é a mesma conta.
  const denom = (1 - c * c) + c * c * alfa2;
  const razao = alfa2 / denom;
  return razao * razao;
}

// DataTexture pronta p/ o shader: repeat + mips + aniso. THREE vem de
// quem chama p/ o núcleo seguir puro/testável sem three.
export function criarTexturaSlopeMap(THREE, opcoes) {
  const { anisotropia = 8, ...geracao } = opcoes ?? {};
  const mapa = gerarSlopeMap(geracao);
  const textura = new THREE.DataTexture(
    mapa.dados, mapa.tamanho, mapa.tamanho, THREE.RGBAFormat);
  textura.wrapS = THREE.RepeatWrapping;
  textura.wrapT = THREE.RepeatWrapping;
  textura.magFilter = THREE.LinearFilter;
  textura.minFilter = THREE.LinearMipmapLinearFilter;
  textura.generateMipmaps = true;
  textura.anisotropy = Number.isFinite(anisotropia)
    ? Math.min(16, Math.max(1, anisotropia)) : 8;
  textura.colorSpace = THREE.NoColorSpace;
  textura.needsUpdate = true;
  textura.userData.slopeMap = {
    tamanho: mapa.tamanho,
    escalaSlope: mapa.escalaSlope,
    escalaVariancia: mapa.escalaVariancia,
    slopeRms: mapa.slopeRms,
  };
  return textura;
}
