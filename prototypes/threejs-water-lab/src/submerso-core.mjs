// Bay of All Saints — submerso (água item 7 ⭐, núcleo puro).
// Sem Three/Rapier: janela de Snell, absorção por canal e marine snow
// como matemática testável; quem desenha é water.js (superfície vista
// de baixo) e particulas-submersas.mjs (1 Points, 1 draw call).
// A extinção NÃO é duplicada aqui: vem do campo-costa-core (item 3),
// a mesma que governa o corpo Beer–Lambert visto de cima — vermelho
// morre primeiro dos dois lados da superfície.
import { CANDIDATE_COAST_FIELD } from './campo-costa-core.mjs';

export const SUBMERSO_SCHEMA = 'boas/submerso-v1';

// Candidato (NÃO aprovado): promover só com foto mergulhado olhando
// p/ cima em ?water=1 (gate humano), como o resto da água.
export const CANDIDATE_SUBMERSO = Object.freeze({
  schema: SUBMERSO_SCHEMA,
  approved: false,
  indiceRefracao: 1.333,   // água doce/salgada ~1,333–1,34
  suavidadeJanela: 0.05,   // largura do smoothstep em cos(ângulo)
  brilhoJanela: 1.35,      // janela é o céu inteiro comprimido: brilha
  // Reflexão total fora da janela: espelho do fundo/cais, verde-escuro.
  corReflexaoTotal: 0x0a3542,
  particulas: Object.freeze({
    quantidade: 900,       // 1 draw call; 500–1500 é a faixa do relatório
    caixaM: 24,            // caixa que envolve a câmera, wrap no vértice
    quedaMps: 0.045,       // marine snow desce devagar
    derivaMps: 0.03,       // e deriva lateral com a fase de cada ponto
    tamanhoPx: 2.6,        // tamanho base a 1 m (atenua com a distância)
    alphaMax: 0.55,
  }),
});

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const glslFloat = (v) => {
  const s = Number(v).toFixed(6).replace(/0+$/, '').replace(/\.$/, '.0');
  return s.includes('.') ? s : `${s}.0`;
};

export function validateSubmerso(doc) {
  const errors = [];
  if (!doc || doc.schema !== SUBMERSO_SCHEMA) errors.push('schema');
  // approved coagido ('false' truthy) promovia a candidata no
  // snapshot sem gate humano; ausente segue dado antigo (régua
  // da borda-cais), presente só vale booleano de verdade.
  if (doc?.approved !== undefined && typeof doc.approved !== 'boolean') {
    errors.push('approved deve ser boolean');
  }
  if (!finite(doc?.indiceRefracao) || doc.indiceRefracao <= 1 || doc.indiceRefracao > 1.6) {
    errors.push('indiceRefracao fora (1, 1.6]');
  }
  if (!finite(doc?.suavidadeJanela) || doc.suavidadeJanela < 0.005 || doc.suavidadeJanela > 0.3) {
    errors.push('suavidadeJanela fora 0.005..0.3');
  }
  if (!finite(doc?.brilhoJanela) || doc.brilhoJanela < 0 || doc.brilhoJanela > 3) {
    errors.push('brilhoJanela fora 0..3');
  }
  if (!Number.isInteger(doc?.corReflexaoTotal)
    || doc.corReflexaoTotal < 0 || doc.corReflexaoTotal > 0xffffff) {
    errors.push('corReflexaoTotal hex inválida');
  }
  const p = doc?.particulas;
  if (!p || !Number.isInteger(p.quantidade) || p.quantidade < 0 || p.quantidade > 4000) {
    errors.push('particulas.quantidade fora 0..4000');
  }
  if (!finite(p?.caixaM) || p.caixaM < 4 || p.caixaM > 80) errors.push('particulas.caixaM fora 4..80');
  if (!finite(p?.quedaMps) || p.quedaMps < 0 || p.quedaMps > 1) errors.push('particulas.quedaMps fora 0..1');
  if (!finite(p?.derivaMps) || p.derivaMps < 0 || p.derivaMps > 1) errors.push('particulas.derivaMps fora 0..1');
  if (!finite(p?.tamanhoPx) || p.tamanhoPx <= 0 || p.tamanhoPx > 16) errors.push('particulas.tamanhoPx fora (0,16]');
  if (!finite(p?.alphaMax) || p.alphaMax < 0 || p.alphaMax > 1) errors.push('particulas.alphaMax fora 0..1');
  return { ok: errors.length === 0, errors };
}

const configOk = (config) => (validateSubmerso(config).ok ? config : CANDIDATE_SUBMERSO);

// Ângulo crítico da reflexão total interna: asin(1/n) ≈ 48,6° p/ n=1,333.
// De baixo, o céu inteiro aparece comprimido num cone de ~97°; fora
// dele a superfície é espelho (reflexão total do fundo/cais).
export function anguloCriticoRad(config = CANDIDATE_SUBMERSO) {
  return Math.asin(1 / configOk(config).indiceRefracao);
}

// Fator da janela 0..1 a partir do cosseno do ângulo entre a direção
// olho→superfície e a vertical (1 = olhando reto p/ cima). Dentro do
// cone crítico = 1 (céu/sol), fora = 0 (reflexão total), borda suave
// p/ a onda não serrilhar o círculo da janela.
export function fatorJanelaSnell(cosVertical, config = CANDIDATE_SUBMERSO) {
  if (!finite(cosVertical)) return 0;
  const cfg = configOk(config);
  const cosCritico = Math.cos(anguloCriticoRad(cfg));
  const t = clamp01((cosVertical - (cosCritico - cfg.suavidadeJanela))
    / (2 * cfg.suavidadeJanela));
  return t * t * (3 - 2 * t);
}

// Transmitância por canal à profundidade do olho (Beer–Lambert com a
// extinção do campo-costa): a luz que chega ao olho já perdeu o
// vermelho — é a aproximação "absorção por luz" do relatório, sem
// passe novo. Profundidade inválida/negativa = superfície (sem perda).
export function transmitanciaOlho(profundidadeOlhoM, extincao = CANDIDATE_COAST_FIELD.extincao) {
  const d = finite(profundidadeOlhoM) ? Math.max(0, profundidadeOlhoM) : 0;
  // Extinção fora do contrato (não-array, canal NaN/coagido/negativo)
  // lançava ou amplificava a cor (exp de extinção negativa > 1):
  // cai na extinção candidata SSOT, como config inválida cai no
  // candidato — transmitância sempre em 0..1 por canal.
  // Por índice: every() pula buraco de array esparso e extinção
  // [, ,] devolvia transmitância esparsa (canal undefined no fog).
  const ext = Array.isArray(extincao) && extincao.length === 3
    && [0, 1, 2].every((i) => finite(extincao[i]) && extincao[i] >= 0)
    ? extincao : CANDIDATE_COAST_FIELD.extincao;
  return ext.map((e) => Math.exp(-d * e));
}

// Escala uma cor hex pela transmitância do olho, misturada pelo blend
// submerso (blend 0 = cor intacta, sair da água não deixa resíduo).
// Serve p/ fog/background e p/ a cor da luz ambiente/hemi no main.
export function corComAbsorcao(corHex, profundidadeOlhoM, blend = 1) {
  if (!Number.isInteger(corHex) || corHex < 0 || corHex > 0xffffff) return corHex;
  const t = clamp01(finite(blend) ? blend : 0);
  if (t === 0) return corHex;
  const tr = transmitanciaOlho(profundidadeOlhoM);
  const canal = (shift, i) => {
    const c = (corHex >> shift) & 255;
    return Math.round(c * (1 - t + t * tr[i]));
  };
  return (canal(16, 0) << 16) | (canal(8, 1) << 8) | canal(0, 2);
}

// Marine snow determinístico (semente fixa, sem asset): posições na
// caixa [0,caixaM)³ + fase/tamanho por ponto. O wrap em volta da
// câmera é do vertex shader; aqui só a distribuição testável.
export function gerarParticulasSubmersas(config = CANDIDATE_SUBMERSO, semente = 0xB0A5) {
  const { quantidade, caixaM } = configOk(config).particulas;
  let estado = (semente >>> 0) || 1;
  const rand = () => { // mulberry32
    estado = (estado + 0x6D2B79F5) >>> 0;
    let z = estado;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
  const posicoes = new Float32Array(quantidade * 3);
  const fases = new Float32Array(quantidade);
  const tamanhos = new Float32Array(quantidade);
  for (let i = 0; i < quantidade; i += 1) {
    posicoes[i * 3] = rand() * caixaM;
    posicoes[i * 3 + 1] = rand() * caixaM;
    posicoes[i * 3 + 2] = rand() * caixaM;
    fases[i] = rand() * Math.PI * 2;
    tamanhos[i] = 0.5 + rand(); // 0,5–1,5× o tamanho base
  }
  return { posicoes, fases, tamanhos, quantidade, caixaM };
}

// Espelho CPU do wrap do vertex shader (mesma conta, testável): a
// partícula vive numa caixa periódica em volta da câmera, desce com
// quedaMps e deriva lateral pela fase; resultado sempre dentro da
// caixa centrada na câmera — CPU zero/frame no runtime, isto é prova.
export function posicaoParticula(base, fase, cameraPos, tempo, config = CANDIDATE_SUBMERSO) {
  const { caixaM, quedaMps, derivaMps } = configOk(config).particulas;
  const t = finite(tempo) ? tempo : 0;
  // Base/fase inválidas lançavam (base null) ou devolviam NaN fora
  // da caixa prometida: eixo quebrado vale 0 e fase quebrada vale 0,
  // mesma semântica da câmera inválida abaixo.
  const b = [0, 1, 2].map((i) => (finite(base?.[i]) ? base[i] : 0));
  const f = finite(fase) ? fase : 0;
  // Deriva é velocidade (m/s), não amplitude: sin(fase + ωt)·deriva·t
  // fazia a velocidade lateral crescer com o relógio da água
  // (ω·deriva·t — a 600 s o snow andava ~5,7 m/s contra os
  // 0,03 m/s declarados, e o tempo conta do boot, não do mergulho).
  // Integral da velocidade senoidal: deslocamento limitado a
  // deriva/ω e velocidade sempre ≤ derivaMps por eixo, zero em t=0.
  const cru = [
    b[0] + (Math.cos(f) - Math.cos(f + t * 0.35)) * (derivaMps / 0.35),
    b[1] - quedaMps * t,
    b[2] + (Math.sin(f * 1.7 + t * 0.27) - Math.sin(f * 1.7)) * (derivaMps / 0.27),
  ];
  return cru.map((v, i) => {
    const cam = finite(cameraPos?.[i]) ? cameraPos[i] : 0;
    // Tempo/base extremos podem transbordar p/ Infinity antes do
    // wrap: sem rel finito, centro da caixa — nunca NaN.
    const rel = ((v - cam) % caixaM + caixaM * 1.5) % caixaM - caixaM / 2;
    return finite(rel) ? cam + rel : cam;
  });
}

// Alpha da partícula por distância: some perto demais (não vira
// mancha na lente) e longe (fog submerso já comeu), × blend × alphaMax.
export function alphaParticula(distanciaM, blend, config = CANDIDATE_SUBMERSO) {
  if (!finite(distanciaM) || distanciaM < 0) return 0;
  const { caixaM, alphaMax } = configOk(config).particulas;
  const perto = clamp01((distanciaM - 0.35) / 1.2);
  const longe = 1 - clamp01((distanciaM - caixaM * 0.28) / (caixaM * 0.22));
  return alphaMax * clamp01(finite(blend) ? blend : 0) * perto * longe;
}

// GLSL gerado das mesmas constantes (CPU=GPU): fator da janela de
// Snell p/ o fragmento da água vista de baixo (gl_FrontFacing=false).
export function submersoGLSL(config = CANDIDATE_SUBMERSO) {
  const cfg = configOk(config);
  const cosCritico = Math.cos(anguloCriticoRad(cfg));
  return /* glsl */`
float fatorJanelaSnell(float cosVertical) {
  return smoothstep(${glslFloat(cosCritico - cfg.suavidadeJanela)},
    ${glslFloat(cosCritico + cfg.suavidadeJanela)}, cosVertical);
}
`;
}

// C13: absorção por canal nas luzes — helper puro p/ o loop do main
// chamar 1x/frame. Recebe [{corBaseHex}] e devolve hex por luz; blend 0
// devolve as cores base (restauração exata, sem resíduo).
export function coresLuzesComAbsorcao(coresBaseHex, profundidadeOlhoM, blend) {
  // Lista ausente/malformada não lança no loop do main: sem luz
  // declarada, nenhuma cor p/ restaurar.
  if (!Array.isArray(coresBaseHex)) return [];
  return coresBaseHex.map((c) => corComAbsorcao(c, profundidadeOlhoM, blend));
}
