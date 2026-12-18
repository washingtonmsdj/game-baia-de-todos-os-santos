// Grounding pitch/roll do veículo dirigível (prep-14, fatia B).
// Matemática pura, sem three: 4 apoios (frente/trás × esquerda/direita)
// amostrados no MESMO sampleGround do núcleo do veículo — com ?ruas=1 é a
// pista autoral, não o terreno do slice (vehicleGrounding.js é acoplado ao
// slice e serve tráfego/ônibus; não reusar aqui).
//
// Convenções: frente = (sin heading, cos heading) em XZ (veiculoCore);
// lateral direita = (cos heading, −sin heading). pitch > 0 = nariz para
// cima (subindo de frente); roll > 0 = lado esquerdo mais alto (carro
// inclinado para a direita). Quem aplica na mesh usa ordem 'YXZ':
// rotation.set(-pitch, heading, -roll) — conferido no teste de integração
// do adaptador via sinais deste núcleo.
//
// Apoio inválido (sampleGround null — roda fora da carriageway com
// ?ruas=1) é substituído pela altura do centro só para pitch/roll e
// contado em apoiosValidos; 0 válidos = plano no Y do centro (nunca
// inventar chão). Só a mesh usa yVisual/pitch/roll: state.pos.y (save,
// cápsula, câmera) não muda de contrato.

import { VEICULO_LIMITES } from './veiculoCore.js';

export const PARAMETROS_GROUNDING = Object.freeze({
  clampRad: 0.35,        // ±20°: acima é artefato de amostra, não ladeira
  insetLateralM: 0.15,   // apoio dentro do envelope (largura/2 − inset)
  taxaSuavizacao: 8,     // /s, lerp exponencial no adaptador
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finito = (v, padrao) => (Number.isFinite(v) ? v : padrao);
// Finito nao basta (mesmos tetos SSOT do veiculoCore): altura de
// amostra absurda (1e307 do dado) passava, yVisual ia a 1e307/Infinity
// e pitch/roll a NaN (media Inf - Inf) direto p/ mesh.position/rotation
// no syncMesh; dimensao absurda amostava chao a 1e308 m do carro.
const alturaValida = (y) => Number.isFinite(y)
  && Math.abs(y) <= VEICULO_LIMITES.alturaMaxM;
const groundingValido = (g) => g && alturaValida(g.yVisual)
  && [g.pitch, g.roll].every((v) => Number.isFinite(v) && Math.abs(v) <= 1.5);

// Posições XZ dos 4 apoios: [frenteEsq, frenteDir, trasEsq, trasDir].
export function posicoesApoio(opcoes = {}) {
  const { x, z, heading, distanciaEixos, largura,
    insetLateralM: insetBruto = PARAMETROS_GROUNDING.insetLateralM } = opcoes ?? {};
  // Geometria invalida nao tem apoio provado: antes null lancava na
  // desestruturacao e dimensao/heading NaN devolvia apoio NaN/absurdo
  // (apoiarVeiculo ja barrava, mas a fronteira publica nao).
  const [eixoMin, eixoMax] = VEICULO_LIMITES.config.distanciaEixos;
  if (![x, z, heading].every(Number.isFinite)
    || Math.abs(x) > VEICULO_LIMITES.coordMaxM
    || Math.abs(z) > VEICULO_LIMITES.coordMaxM
    || !Number.isFinite(distanciaEixos)
    || distanciaEixos < eixoMin || distanciaEixos > eixoMax
    || !Number.isFinite(largura) || largura <= 0
    || largura > VEICULO_LIMITES.dimensaoMaxM) return [];
  const insetLateralM = clamp(finito(insetBruto,
    PARAMETROS_GROUNDING.insetLateralM), 0, 2);
  const fx = Math.sin(heading), fz = Math.cos(heading);
  const rx = Math.cos(heading), rz = -Math.sin(heading);
  const meioEixo = distanciaEixos / 2;
  const meioLat = Math.max(0, largura / 2 - insetLateralM);
  const ponto = (frente, lateral) => [
    x + fx * frente + rx * lateral,
    z + fz * frente + rz * lateral,
  ];
  return [
    ponto(meioEixo, -meioLat), ponto(meioEixo, meioLat),
    ponto(-meioEixo, -meioLat), ponto(-meioEixo, meioLat),
  ];
}

export function apoiarVeiculo(opcoes = {}) {
  const { x, z, yCentro, heading, distanciaEixos = 2.7,
    largura, sampleGround, parametros = {} } = opcoes ?? {};
  const bruto = { ...PARAMETROS_GROUNDING, ...(parametros ?? {}) };
  const P = {
    clampRad: clamp(finito(bruto.clampRad, PARAMETROS_GROUNDING.clampRad), 0, 1.5),
    insetLateralM: clamp(finito(bruto.insetLateralM,
      PARAMETROS_GROUNDING.insetLateralM), 0, 2),
    taxaSuavizacao: bruto.taxaSuavizacao,
  };
  const yC = alturaValida(yCentro) ? yCentro : 0;
  // Geometria invalida = plano declarado no Y do centro (antes pitch/
  // roll NaN iam p/ mesh). Nunca inventar chao.
  const [eixoMin, eixoMax] = VEICULO_LIMITES.config.distanciaEixos;
  if (![x, z, heading].every(Number.isFinite)
    || Math.abs(x) > VEICULO_LIMITES.coordMaxM
    || Math.abs(z) > VEICULO_LIMITES.coordMaxM
    || !Number.isFinite(distanciaEixos)
    || distanciaEixos < eixoMin || distanciaEixos > eixoMax
    || !Number.isFinite(largura) || largura <= 0
    || largura > VEICULO_LIMITES.dimensaoMaxM) {
    return { yVisual: yC, pitch: 0, roll: 0, apoiosValidos: 0,
      alturas: [null, null, null, null] };
  }
  const apoios = posicoesApoio({ x, z, heading, distanciaEixos, largura,
    insetLateralM: P.insetLateralM });
  const alturas = apoios.map(([ax, az]) => {
    // Sampler que lanca (setor malformado) ou nao-funcao = apoio
    // invalido, mesma semantica do null: antes derrubava o
    // syncMesh/quadro inteiro em vez de degradar p/ os apoios bons.
    let y = null;
    try { y = typeof sampleGround === 'function' ? sampleGround(ax, az) : null; }
    catch { y = null; }
    // Amostra absurda = apoio invalido (mesma semantica do null):
    // substitui pelo Y do centro so p/ pitch/roll, contado fora.
    return alturaValida(y) ? y : null;
  });
  const validas = alturas.filter((y) => y != null);
  if (!validas.length) {
    return { yVisual: yC, pitch: 0, roll: 0, apoiosValidos: 0, alturas };
  }
  const h = alturas.map((y) => (y == null ? yC : y));
  const mediaFrente = (h[0] + h[1]) / 2;
  const mediaTras = (h[2] + h[3]) / 2;
  const mediaEsq = (h[0] + h[2]) / 2;
  const mediaDir = (h[1] + h[3]) / 2;
  const larguraApoio = Math.max(0.1, largura - 2 * P.insetLateralM);
  return {
    yVisual: validas.reduce((s, y) => s + y, 0) / validas.length,
    pitch: clamp(Math.atan2(mediaFrente - mediaTras, distanciaEixos),
      -P.clampRad, P.clampRad),
    roll: clamp(Math.atan2(mediaEsq - mediaDir, larguraApoio),
      -P.clampRad, P.clampRad),
    apoiosValidos: validas.length,
    alturas,
  };
}

// Copia saneada p/ snapshot: apoiosValidos/alturas crus do alvo
// ('false'/'lixo') vazavam pelo grounding do veiculoDirigivel.
const copiaGrounding = (g) => ({
  yVisual: g.yVisual, pitch: g.pitch, roll: g.roll,
  apoiosValidos: Number.isInteger(g.apoiosValidos)
    && g.apoiosValidos >= 0 && g.apoiosValidos <= 4
    ? g.apoiosValidos : 0,
  alturas: Array.isArray(g.alturas)
    ? g.alturas.map((y) => (alturaValida(y) ? y : null)) : [],
});

// Suavização do adaptador (alvo instantâneo acima; aqui só o lerp).
// dt inválido/0 = snap (entrar/sair/resetar chamam sem dt). So numero
// finito > 0 interpola: Infinity/'0.1'/true passavam em dt > 0 e o
// clamp zerava o passo — pitch/roll congelados com apoios/alturas ja
// do alvo, snapshot incoerente em vez do snap declarado.
export function suavizarGrounding(atual, alvo, dt,
  taxa = PARAMETROS_GROUNDING.taxaSuavizacao) {
  if (!groundingValido(alvo)) return groundingValido(atual)
    ? copiaGrounding(atual)
    : { yVisual: 0, pitch: 0, roll: 0, apoiosValidos: 0, alturas: [] };
  if (!groundingValido(atual) || !Number.isFinite(dt) || dt <= 0) {
    return copiaGrounding(alvo);
  }
  taxa = Number.isFinite(taxa) && taxa > 0
    ? Math.min(taxa, 60) : PARAMETROS_GROUNDING.taxaSuavizacao;
  const k = 1 - Math.exp(-clamp(dt, 0, 0.25) * taxa);
  return {
    ...copiaGrounding(alvo),
    yVisual: atual.yVisual + (alvo.yVisual - atual.yVisual) * k,
    pitch: atual.pitch + (alvo.pitch - atual.pitch) * k,
    roll: atual.roll + (alvo.roll - atual.roll) * k,
  };
}
