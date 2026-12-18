// Bay of All Saints — god rays falsos + lente molhada (água item 9,
// condicional/opt-in, núcleo puro). Sem Three/Rapier: intensidade dos
// raios, âncoras determinísticas e envelope da lente como matemática
// testável; quem desenha é raios-lente-three.mjs (1 malha aditiva de
// planos inclinados pelo sol + 1 triângulo fullscreen só na transição
// de emergência). Raymarch volumétrico e EffectComposer fora do piso
// GTX 750 (relatório agua-ceu-agua §2.10): isto é o falso barato.
// DESLIGADO por padrão: só liga com dado world.water_rays_lens válido
// e enabled:true (opt-in declarado, candidato approved:false).

export const RAIOS_LENTE_SCHEMA = 'boas/raios-lente-v1';

export const CANDIDATE_RAIOS_LENTE = Object.freeze({
  schema: RAIOS_LENTE_SCHEMA,
  approved: false,
  enabled: false,          // opt-in: sem dado explícito, custo zero
  raios: Object.freeze({
    quantidade: 8,         // 6–10 planos do relatório, 1 draw call só
    caixaM: 36,            // âncoras periódicas em volta da câmera
    comprimentoM: 14,      // da superfície p/ baixo, ao longo do sol
    larguraM: 2.4,         // largura base do plano (varia por âncora)
    alphaMax: 0.16,        // aditivo: baixo, é véu de luz, não parede
    profundidadeMaxM: 9,   // abaixo disso o sol já não chega (absorção)
    elevacaoMinDeg: 12,    // sol baixo/noite = sem raio (não inventa luz)
  }),
  lente: Object.freeze({
    duracaoS: 1.5,         // gotas escorrendo ao emergir (§2.10 item 5)
    intensidadeMax: 0.85,
    gotas: 90,             // células procedurais no fragmento
  }),
});

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const suave = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// Leitura protegida campo a campo, uma única vez (mesma régua dos
// núcleos irmãos da água): getter hostil/mutante na config, na
// entrada ou no estado derrubava o núcleo inteiro ou validava um
// valor e usava outro. Campo ilegível vale ausente — no gate isso
// reprova nomeado (approved ilegível idem, via sentinela: ausente
// segue dado antigo, ilegível não é ausente) e o consumidor cai no
// candidato declarado; são ao lado segue valendo.
const ler = (obj, campo, ilegivel = undefined) => {
  try { return obj?.[campo]; } catch { return ilegivel; }
};

// Exportada p/ o adaptador Three usar a mesma fotografia validada
// (reler a config crua após o gate deixava mutante trocar caixa/
// gotas/approved e hostil derrubar a criação/snapshot).
export const fotografarConfigRaiosLente = (doc) => {
  const r = ler(doc, 'raios');
  const l = ler(doc, 'lente');
  return {
    schema: ler(doc, 'schema'),
    approved: ler(doc, 'approved', 'ilegivel'),
    enabled: ler(doc, 'enabled'),
    raios: {
      quantidade: ler(r, 'quantidade'),
      caixaM: ler(r, 'caixaM'),
      comprimentoM: ler(r, 'comprimentoM'),
      larguraM: ler(r, 'larguraM'),
      alphaMax: ler(r, 'alphaMax'),
      profundidadeMaxM: ler(r, 'profundidadeMaxM'),
      elevacaoMinDeg: ler(r, 'elevacaoMinDeg'),
    },
    lente: {
      duracaoS: ler(l, 'duracaoS'),
      intensidadeMax: ler(l, 'intensidadeMax'),
      gotas: ler(l, 'gotas'),
    },
  };
};

function validarFoto(doc) {
  const errors = [];
  if (doc.schema !== RAIOS_LENTE_SCHEMA) errors.push('schema');
  // approved coagido ('false' truthy) promovia a candidata no
  // snapshot sem gate humano; ausente segue dado antigo (régua
  // da borda-cais), presente só vale booleano de verdade.
  if (doc.approved !== undefined && typeof doc.approved !== 'boolean') {
    errors.push('approved deve ser boolean');
  }
  if (typeof doc.enabled !== 'boolean') errors.push('enabled não-boolean');
  const r = doc.raios;
  if (!Number.isInteger(r.quantidade) || r.quantidade < 0 || r.quantidade > 16) {
    errors.push('raios.quantidade fora 0..16');
  }
  if (!finite(r.caixaM) || r.caixaM < 8 || r.caixaM > 90) errors.push('raios.caixaM fora 8..90');
  if (!finite(r.comprimentoM) || r.comprimentoM <= 0 || r.comprimentoM > 40) {
    errors.push('raios.comprimentoM fora (0,40]');
  }
  if (!finite(r.larguraM) || r.larguraM <= 0 || r.larguraM > 8) errors.push('raios.larguraM fora (0,8]');
  if (!finite(r.alphaMax) || r.alphaMax < 0 || r.alphaMax > 0.6) errors.push('raios.alphaMax fora 0..0.6');
  if (!finite(r.profundidadeMaxM) || r.profundidadeMaxM <= 0 || r.profundidadeMaxM > 30) {
    errors.push('raios.profundidadeMaxM fora (0,30]');
  }
  if (!finite(r.elevacaoMinDeg) || r.elevacaoMinDeg < 0 || r.elevacaoMinDeg > 60) {
    errors.push('raios.elevacaoMinDeg fora 0..60');
  }
  const l = doc.lente;
  if (!finite(l.duracaoS) || l.duracaoS <= 0 || l.duracaoS > 4) errors.push('lente.duracaoS fora (0,4]');
  if (!finite(l.intensidadeMax) || l.intensidadeMax < 0 || l.intensidadeMax > 1) {
    errors.push('lente.intensidadeMax fora 0..1');
  }
  if (!Number.isInteger(l.gotas) || l.gotas < 0 || l.gotas > 400) {
    errors.push('lente.gotas fora 0..400');
  }
  return { ok: errors.length === 0, errors };
}

export function validateRaiosLente(doc) {
  return validarFoto(fotografarConfigRaiosLente(doc));
}

// O config validado é a fotografia usada: reler o original depois
// do gate deixava getter mutante trocar caixa/alpha/duração.
const configOk = (config) => {
  const foto = fotografarConfigRaiosLente(config);
  return validarFoto(foto).ok ? foto : CANDIDATE_RAIOS_LENTE;
};

// Intensidade global dos raios 0..alphaMax: produto de blend submerso
// (mesmo fogBlend do item 7 — fonte única), sol alto o bastante e
// olho raso o bastante. Desligado/noite/fundo/superfície = 0 exato,
// que é o que mantém o custo zero fora da condição.
export function intensidadeRaios(entrada, config = CANDIDATE_RAIOS_LENTE) {
  const blend = ler(entrada, 'blend') ?? 0;
  const elevacaoDeg = ler(entrada, 'elevacaoDeg') ?? 0;
  const profundidadeOlhoM = ler(entrada, 'profundidadeOlhoM') ?? 0;
  const cfg = configOk(config);
  if (!cfg.enabled || cfg.raios.quantidade === 0) return 0;
  // Número não-NaN satura nas curvas (mesma régua do submerso-core):
  // blend/elevação infinitos apagavam os raios que 1e308 já acendia
  // cheios; NaN/não-número segue sem raio provado.
  const numero = (v) => typeof v === 'number' && !Number.isNaN(v);
  if (!numero(blend) || !numero(elevacaoDeg) || !numero(profundidadeOlhoM)) return 0;
  const sol = suave(cfg.raios.elevacaoMinDeg, cfg.raios.elevacaoMinDeg + 25, elevacaoDeg);
  const fundo = 1 - suave(cfg.raios.profundidadeMaxM * 0.55, cfg.raios.profundidadeMaxM,
    Math.max(0, profundidadeOlhoM));
  return cfg.raios.alphaMax * clamp01(blend) * sol * fundo;
}

// Âncoras determinísticas (semente fixa, sem asset): XZ na caixa
// periódica + fase/largura por raio. O wrap em volta da câmera e a
// inclinação pelo sol são do vertex shader; aqui a distribuição.
export function gerarAncorasRaios(config = CANDIDATE_RAIOS_LENTE, semente = 0x9A105) {
  const { quantidade, caixaM, larguraM } = configOk(config).raios;
  let estado = (finite(semente) ? (semente >>> 0) : 0) || 1;
  const rand = () => { // mulberry32, mesmo gerador do submerso-core
    estado = (estado + 0x6D2B79F5) >>> 0;
    let z = estado;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
  const ancoras = [];
  for (let i = 0; i < quantidade; i += 1) {
    ancoras.push(Object.freeze({
      x: rand() * caixaM,
      z: rand() * caixaM,
      fase: rand() * Math.PI * 2,
      larguraM: larguraM * (0.55 + rand() * 0.9),
    }));
  }
  return Object.freeze(ancoras);
}

// Espelho CPU do wrap XZ do vertex shader (testável): a âncora vive
// na caixa periódica centrada na câmera, como o marine snow.
export function posicaoAncora(ancora, cameraPos, config = CANDIDATE_RAIOS_LENTE) {
  const { caixaM } = configOk(config).raios;
  // Âncora nula lançava e eixo NaN/string devolvia NaN/coagido fora
  // da caixa prometida: eixo quebrado vale 0, mesma semântica da
  // câmera inválida e da irmã posicaoParticula (marine snow).
  const eixo = (v, cam) => {
    const c = finite(cam) ? cam : 0;
    const a = finite(v) ? v : 0;
    const rel = (((a - c) % caixaM) + caixaM * 1.5) % caixaM - caixaM / 2;
    return finite(rel) ? c + rel : c;
  };
  return [eixo(ler(ancora, 'x'), ler(cameraPos, 0)),
    eixo(ler(ancora, 'z'), ler(cameraPos, 2))];
}

// Alpha de um raio no fragmento (espelho da conta do shader): véu
// com falloff lateral (u=0..1 atravessando o plano), fade ao longo
// do comprimento (v=0 superfície, 1 ponta) e cintilação lenta pela
// fase — sem isto o plano lê como retângulo, não como feixe.
export function alphaRaio(u, v, tempo = 0, fase = 0) {
  if (!finite(u) || !finite(v)) return 0;
  const lateral = Math.sin(clamp01(u) * Math.PI) ** 2;
  const aoLongo = (1 - clamp01(v)) ** 1.6 * suave(0, 0.12, clamp01(v));
  const cintila = 0.72 + 0.28 * Math.sin((finite(tempo) ? tempo : 0) * 0.6
    + (finite(fase) ? fase : 0));
  return lateral * aoLongo * cintila;
}

// Lente molhada: estado puro da transição. Só a EMERGÊNCIA
// (submerso→superfície) dispara; mergulhar não molha a lente por
// fora, e reemergir durante o efeito reinicia o envelope.
export function criarEstadoLente() {
  return { submerso: false, emergiuEmS: null };
}

export function registrarTransicaoLente(estado, submerso, tempoS) {
  const agora = finite(tempoS) ? tempoS : 0;
  // Booleano estrito: 'false' (URL/save) é truthy e declarava
  // submerso — emergência de verdade nunca disparava a lente.
  const era = ler(estado, 'submerso') === true;
  const emergiuEmS = ler(estado, 'emergiuEmS') ?? null;
  const eh = submerso === true;
  return {
    submerso: eh,
    // Re-mergulhar dentro da janela apaga o envelope: gota na lente
    // é da transição p/ fora — submerso de novo, o overlay seguia
    // desenhando por cima da cena submersa até duracaoS vencer.
    emergiuEmS: eh ? null : (era ? agora : emergiuEmS),
  };
}

// Envelope: sobe rápido (gotas na lente), escorre e some em
// duracaoS. Fora da janela = 0 exato (quad nem desenha).
export function intensidadeLente(estado, tempoS, config = CANDIDATE_RAIOS_LENTE) {
  const cfg = configOk(config);
  if (!cfg.enabled || cfg.lente.gotas === 0) return 0;
  // Estado manual incoerente (submerso com emergência carimbada)
  // não desenha lente submersa: mesma régua da transição.
  if (ler(estado, 'submerso') === true) return 0;
  const emergiuEmS = ler(estado, 'emergiuEmS');
  if (!finite(tempoS) || !finite(emergiuEmS)) return 0;
  const t = (tempoS - emergiuEmS) / cfg.lente.duracaoS;
  if (t < 0 || t >= 1) return 0;
  return cfg.lente.intensidadeMax * suave(0, 0.08, t) * (1 - t) ** 1.35;
}
