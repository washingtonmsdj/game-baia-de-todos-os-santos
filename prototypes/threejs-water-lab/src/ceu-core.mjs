// Bay of All Saints — céu/sol/clima (núcleo puro, engine-neutro).
// SSOT do sol (relatório lanes/agua-ceu-ceu.md §1/§2.1): antes havia
// TRÊS sóis divergentes (luz direcional, disco visual e uSunDirection
// da água espelhado) + elevação 57° hardcoded em cáusticas/espuma.
// Daqui sai UM estado: direção do sol, elevação/azimute, cores,
// intensidades, fog, exposição e parâmetros Preetham (turbidity/
// rayleigh/mie) — consumido por luz, domo Sky, água, reflexo,
// cáusticas, espuma e paleta. Sem three/DOM: testável em Node e
// portável p/ WebGPU/TSL (SkyMesh usa os mesmos parâmetros).
//
// Convenção do mundo (bussolaMarcos/minimapa): norte = -Z, leste = +X,
// cima = +Y. Azimute em graus a partir do norte, horário (90=leste,
// 180=sul, 270=oeste). Salvador: lat -12,98, lon -38,49, fuso UTC-3
// (sem horário de verão). Pôr do sol sobre a Baía a oeste: azimute
// ~247° em dezembro (WSW) a ~294° em junho (WNW); meio-dia solar
// ~11h30 em dezembro com elevação ~80°.
//
// Valores de calibração (exposição/intensidades/Preetham/IBL) são
// CANDIDATOS não aprovados: fechar no playtest (viewpoints §4 do
// relatório) — número bonito no papel não prova cena. Item 3 ⭐:
// IBL PMREM do domo substitui PARTE do HemisphereLight chapado; a
// recalibração (hemi residual/sol/exposição) só vale com IBL ativo
// — sem IBL, valem os valores sem sufixo (calibração do item 2),
// p/ falha de PMREM não escurecer a cena em silêncio.
// Item 4: fog direcional vivo — cor quente p/ o sol, fria no oposto,
// força por elevação/clima (perspectiva aérea barata, relatório §2.4;
// altura só se o playtest pedir). Item 5: nuvens fbm 2D no domo
// (§2.6) — cobertura/opacidade/cores/vento por clima daqui; a textura
// de ruído tileável também nasce aqui (pura, determinística), p/ o
// fragmento trocar ALU de hash por 3 fetches no piso GTX 750.
// Item 7: ciclo do dia jogável — relógio puro (hora avança, vira o
// dia, eventos de nascer/pôr/noite), presets interpolados (o preset
// crepúsculo vira ponto de controle da hora dourada, misturado por
// fatorDourado sobre o clima base dia; névoa/chuva não misturam —
// sol velado, preset manda) e exposição como curva contínua da
// elevação (§2.10), + A/B ACES×AgX×Neutro como fator candidato.
// Duração do dia e ligar por padrão são decisão de game design do
// Ordax: aqui só o núcleo, com padrão declarado candidato.

export const CEU_SCHEMA = 'boas/ceu-v1';

export const SALVADOR = Object.freeze({
  latitudeDeg: -12.98,
  longitudeDeg: -38.49,
  fusoHoras: -3, // UTC-3, sem horário de verão
});

import { CLIMAS, normalizarClima as normalizarClimaSSOT } from './clima.js';

export const CLIMAS_CEU = CLIMAS; // reexport do SSOT (clima.js)

// Presets de clima = pontos de controle interpoláveis (mesclarEstadosCeu),
// não troca seca. fogNear/fogFar e cores herdados das paletas atuais do
// visualLife (PALETAS_CLIMA) p/ não regredir o que já estava calibrado;
// turbidity/rayleigh/mie são o delta novo (parâmetros do Sky Preetham).
// IBL (item 3): intensidadeIBLBase = scene.environmentIntensity alvo;
// fracaoHemiComIBL = quanto do hemi sobra como bounce do solo (o domo
// PMREM não tem chão); fatorSolComIBL devolve contraste que o fill do
// IBL lava (chuva/nevoa: sol velado, quase sem ganho); deltaExposicao
// segura o disco/IBL somados. Dia: hemi 2,5->~0,75, sol x1,15.
// horaPadrao: sem hora explícita, o clima define a hora — crepúsculo vira
// elevação baixa de verdade (~7° em dezembro), não paleta pintada.
// Decisão Ordax 2026-12-18 (água do Space): padrão jogável 16h30
// (elevação ~18,9° em dezembro, luz quente com legibilidade) e
// vitrine/menu em hora dourada 17h10 (~9,8°). ?hora= explícito e
// ciclo opt-in vencem os dois padrões. Candidatos approved=false:
// aceite visual/GPU no PC pendente.
export const HORA_PADRAO_JOGAVEL = 16.5;
export const HORA_VITRINE_DOURADA = 17 + 10 / 60;

export const PRESETS_CLIMA_CEU = Object.freeze({
  dia: Object.freeze({
    horaPadrao: HORA_PADRAO_JOGAVEL, turbidity: 6, rayleigh: 1.8,
    mieCoefficient: 0.005, mieDirectionalG: 0.8,
    coberturaNuvem: 0.25, atenuacaoSol: 0,
    opacidadeNuvem: 0.85, suavidadeNuvem: 0.22, corNuvem: 0xffffff, ventoNuvem: Object.freeze([0.006, 0.002]),
    // Fog far 900->1400 (P2/P3 2026-12-18, menos leitoso); near
    // fica 220 e NÃO vai a 320: descarga de setor é 230 m
    // (sectorStreamingCore) e near maior exporia o pop-in.
    fogNear: 220, fogFar: 1400,
    corHorizonte: 0xcfe9f4, corZenite: 0x3f8fd2, corFog: 0xb9d9e8,
    exposicaoBase: 0.82, intensidadeHemiBase: 2.5,
    intensidadeIBLBase: 0.5, fracaoHemiComIBL: 0.3, fatorSolComIBL: 1.15, deltaExposicaoComIBL: -0.05,
  }),
  crepusculo: Object.freeze({
    horaPadrao: 17.35, turbidity: 8, rayleigh: 2.6,
    mieCoefficient: 0.008, mieDirectionalG: 0.85,
    coberturaNuvem: 0.35, atenuacaoSol: 0.1,
    opacidadeNuvem: 0.8, suavidadeNuvem: 0.2, corNuvem: 0xf6c9a8, ventoNuvem: Object.freeze([0.005, 0.002]),
    fogNear: 220, fogFar: 1400,
    corHorizonte: 0xf2b27d, corZenite: 0x2e4370, corFog: 0xd9a37e,
    exposicaoBase: 0.88, intensidadeHemiBase: 1.6,
    intensidadeIBLBase: 0.35, fracaoHemiComIBL: 0.35, fatorSolComIBL: 1.2, deltaExposicaoComIBL: -0.03,
  }),
  nevoa: Object.freeze({
    horaPadrao: 10, turbidity: 18, rayleigh: 0.6,
    mieCoefficient: 0.02, mieDirectionalG: 0.6,
    coberturaNuvem: 0.85, atenuacaoSol: 0.65,
    opacidadeNuvem: 0.55, suavidadeNuvem: 0.45, corNuvem: 0xe8eeee, ventoNuvem: Object.freeze([0.003, 0.001]),
    fogNear: 55, fogFar: 430,
    corHorizonte: 0xe6eeee, corZenite: 0x8fb2c4, corFog: 0xd4dee0,
    exposicaoBase: 0.8, intensidadeHemiBase: 2.0,
    intensidadeIBLBase: 0.55, fracaoHemiComIBL: 0.35, fatorSolComIBL: 1.05, deltaExposicaoComIBL: -0.02,
  }),
  chuva: Object.freeze({
    horaPadrao: 13.5, turbidity: 14, rayleigh: 0.5,
    mieCoefficient: 0.015, mieDirectionalG: 0.65,
    coberturaNuvem: 1, atenuacaoSol: 0.8,
    opacidadeNuvem: 0.95, suavidadeNuvem: 0.35, corNuvem: 0x9fb2b8, ventoNuvem: Object.freeze([0.02, 0.008]),
    fogNear: 90, fogFar: 620,
    corHorizonte: 0xb9c8cc, corZenite: 0x4d6a7d, corFog: 0x9db2ba,
    exposicaoBase: 0.8, intensidadeHemiBase: 1.8,
    intensidadeIBLBase: 0.5, fracaoHemiComIBL: 0.35, fatorSolComIBL: 1.0, deltaExposicaoComIBL: -0.02,
  }),
});

// Intensidade da luz direcional com sol alto e céu limpo. A atual do
// main é 2.8; mantém-se o teto e quem modula é elevação/clima.
export const INTENSIDADE_SOL_MAX = 2.8;

const RAD = Math.PI / 180;
// Leitura de opção campo a campo, uma única vez e protegida
// (mesma régua do audioBus/qualidade): getter que lança derrubava
// posicaoSolar/estadoCeu na desestruturação, apagando também os
// campos sãos ao lado. Campo ilegível vale o padrão declarado
// dele; undefined idem, como na desestruturação. Exportada p/ os
// adaptadores/núcleos irmãos do tema (ceu-three, spike, sombra)
// reusarem a MESMA régua em vez de desestruturar cru.
export const campoOpcoesCeu = (opcoes, chave, padrao) => {
  try {
    const valor = opcoes[chave];
    return valor === undefined ? padrao : valor;
  } catch { return padrao; }
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Número não-NaN satura na curva que já tem clamp (mesma régua do
// submerso/reflexo): Infinity é o limite, não ausência — elevação
// -Infinity virava meio-dia (fase 'dia', delta 0), t infinito da
// mistura voltava p/ a cor/estado A e oitavas/tamanho infinitos
// do tier caíam no padrão em vez do teto, enquanto 1e308 já
// saturava em todos. NaN/não-número segue o padrão declarado;
// hora periódica e semente não saturam e ficam fora.
const numero = (v) => typeof v === 'number' && !Number.isNaN(v);
const clamp01 = (v) => clamp(v, 0, 1);
const lerp = (a, b, t) => a + (b - a) * t;
// smoothstep de x entre borda0->borda1 (aceita bordas invertidas).
const suave = (x, borda0, borda1) => {
  const t = clamp01((x - borda0) / (borda1 - borda0));
  return t * t * (3 - 2 * t);
};

export function normalizarClima(clima) {
  return normalizarClimaSSOT(clima);
}

function normalizarHora(hora, padrao) {
  if (!Number.isFinite(hora)) return padrao;
  return ((hora % 24) + 24) % 24;
}

function normalizarDiaDoAno(diaDoAno, padrao = 351) {
  if (!numero(diaDoAno)) return padrao; // 17/dez, data do relatório
  return clamp(Math.round(diaDoAno), 1, 365);
}

// Posição solar astronômica padrão: declinação + equação do tempo +
// ângulo horário. Determinística, sem relógio do sistema: quem chama
// passa hora (relógio local) e dia do ano.
export function posicaoSolar(opcoes = {}) {
  // Opções não-objeto (null de save/URL/config) lançavam TypeError
  // opaco na desestruturação; fora do contrato vale o padrão
  // inteiro declarado (mesma régua de planoCsm2/configSombra).
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const hora = campoOpcoesCeu(opcoes, 'hora', HORA_PADRAO_JOGAVEL);
  const diaDoAno = campoOpcoesCeu(opcoes, 'diaDoAno', 351);
  let latitudeDeg = campoOpcoesCeu(opcoes, 'latitudeDeg', SALVADOR.latitudeDeg);
  let longitudeDeg = campoOpcoesCeu(opcoes, 'longitudeDeg', SALVADOR.longitudeDeg);
  let fusoHoras = campoOpcoesCeu(opcoes, 'fusoHoras', SALVADOR.fusoHoras);
  const dia = normalizarDiaDoAno(diaDoAno);
  const horaRelogio = normalizarHora(hora, HORA_PADRAO_JOGAVEL);
  // Coordenada/fuso fora do domínio (NaN/Infinity/absurdo) caía cru
  // na trigonometria e devolvia elevação/direcaoSol NaN p/ luz, domo
  // e água. Fora do domínio = Salvador declarado, como hora/dia.
  const noDominio = (v, lo, hi, padrao) =>
    (Number.isFinite(v) && v >= lo && v <= hi ? v : padrao);
  latitudeDeg = noDominio(latitudeDeg, -90, 90, SALVADOR.latitudeDeg);
  longitudeDeg = noDominio(longitudeDeg, -180, 180, SALVADOR.longitudeDeg);
  fusoHoras = noDominio(fusoHoras, -12, 14, SALVADOR.fusoHoras);
  // Declinação: -23,44° no solstício de dezembro, +23,44° no de junho.
  const declinacaoDeg = -23.44 * Math.cos((360 / 365) * (dia + 10) * RAD);
  // Equação do tempo (minutos) — correção órbita/inclinação.
  const b = (360 / 365) * (dia - 81) * RAD;
  const equacaoTempoMin = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  // Hora solar verdadeira: relógio + eq. do tempo + longitude vs meridiano
  // do fuso (Salvador está a leste do meridiano -45: sol ~26 min adiantado).
  const horaSolar = horaRelogio + equacaoTempoMin / 60
    + (longitudeDeg - 15 * fusoHoras) / 15;
  const anguloHorarioDeg = 15 * (horaSolar - 12);

  const phi = latitudeDeg * RAD;
  const delta = declinacaoDeg * RAD;
  const h = anguloHorarioDeg * RAD;
  const sinElevacao = clamp(
    Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(h),
    -1, 1);
  const elevacaoDeg = Math.asin(sinElevacao) / RAD;
  // Azimute a partir do norte, horário. Meio-dia de dezembro em Salvador:
  // sol ao SUL (declinação < latitude); pôr do sol dez ~247°, jun ~294°.
  let azimuteDeg = Math.atan2(
    Math.sin(h),
    Math.cos(h) * Math.sin(phi) - Math.tan(delta) * Math.cos(phi),
  ) / RAD + 180;
  azimuteDeg = ((azimuteDeg % 360) + 360) % 360;

  const el = elevacaoDeg * RAD;
  const az = azimuteDeg * RAD;
  const direcaoSol = [
    Math.cos(el) * Math.sin(az), // +X leste
    Math.sin(el),                // +Y cima
    -Math.cos(el) * Math.cos(az), // -Z norte
  ];
  return {
    hora: horaRelogio, diaDoAno: dia, horaSolar,
    declinacaoDeg, anguloHorarioDeg, elevacaoDeg, azimuteDeg, direcaoSol,
  };
}

// Mistura de cores hex 0xRRGGBB em sRGB (mesmo espaço das paletas atuais).
// t NaN/não-número = 0 (cor a); infinito satura no extremo.
export function misturarCorHex(a, b, t) {
  const tt = numero(t) ? clamp01(t) : 0;
  // Cor só hex inteira 0x000000..0xffffff (mesma régua do
  // validarEstadoCeu): BigInt/Symbol lançavam na conversão, string
  // era coagida e absurdo/negativo era truncado em silêncio p/
  // outra cor. Extremo fora do contrato vale preto declarado.
  const cor = (v) => (Number.isInteger(v) && v >= 0 && v <= 0xffffff ? v : 0);
  const ca = cor(a); const cb = cor(b);
  const canal = (desloc) => Math.round(lerp((ca >> desloc) & 0xff, (cb >> desloc) & 0xff, tt));
  return (canal(16) << 16) | (canal(8) << 8) | canal(0);
}

// --- Fase do dia e exposição por elevação (item 7) ------------------
// Fase derivada da elevação (não do nome do clima): crepúsculo civil
// é -6..0°, hora dourada 0..8° (amanhecer/entardecer pela hora).
export const FASES_DIA = Object.freeze([
  'noite', 'crepusculo', 'amanhecer', 'dia', 'entardecer',
]);

export function faseDoDia(elevacaoDeg, hora = 12) {
  const el = numero(elevacaoDeg) ? elevacaoDeg : 60;
  if (el < -6) return 'noite';
  if (el < 0) return 'crepusculo';
  if (el < 8) return normalizarHora(hora, 12) < 12 ? 'amanhecer' : 'entardecer';
  return 'dia';
}

// Exposição por elevação (§2.10): delta sobre a exposicaoBase do
// preset, por âncoras [elevação°, delta] interpoladas com smoothstep
// (contínua e sem salto quando a hora avança). Meio-dia = base (sem
// regressão da calibração dos itens 2/3); sobe ao baixar o sol p/
// segurar o céu sem estourar o disco, pico no crepúsculo civil e
// relaxa na noite funda (lâmpadas ganham presença, não o céu).
// Âncoras CANDIDATAS p/ playtest, como o resto da calibração.
export const ANCORAS_EXPOSICAO_ELEVACAO = Object.freeze([
  [60, 0], [35, 0], [20, 0.04], [10, 0.1], [3, 0.16],
  [0, 0.2], [-6, 0.22], [-12, 0.14], [-25, 0.08],
].map((par) => Object.freeze(par)));

export function deltaExposicaoPorElevacao(elevacaoDeg) {
  const el = numero(elevacaoDeg) ? elevacaoDeg : 60;
  const ancoras = ANCORAS_EXPOSICAO_ELEVACAO;
  if (el >= ancoras[0][0]) return ancoras[0][1];
  const ultima = ancoras[ancoras.length - 1];
  if (el <= ultima[0]) return ultima[1];
  for (let i = 0; i < ancoras.length - 1; i++) {
    const [elA, deltaA] = ancoras[i];
    const [elB, deltaB] = ancoras[i + 1];
    if (el <= elA && el >= elB) return lerp(deltaA, deltaB, suave(el, elA, elB));
  }
  return 0;
}

export function exposicaoPorElevacao(elevacaoDeg, exposicaoBase) {
  const base = numero(exposicaoBase) ? exposicaoBase : 0.75;
  return clamp(base + deltaExposicaoPorElevacao(elevacaoDeg), 0.2, 2);
}

const COR_SOL_ALTO = 0xfff0d5;   // luz atual do main
const COR_SOL_BAIXO = 0xff8c3f;  // pôr do sol sobre a Baía
const COR_HORIZONTE_QUENTE = 0xff9a4d; // warm do crepúsculo atual
const COR_NOITE = 0x1a2438;

// Estado completo do céu: função pura de (clima, hora, dia do ano).
// hora=null usa a horaPadrao do preset. Consumidores leem daqui e de
// nenhum outro lugar (SSOT): luz, domo, água, cáusticas, espuma, fog.
export function estadoCeu(opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const clima = campoOpcoesCeu(opcoes, 'clima', 'dia');
  const hora = campoOpcoesCeu(opcoes, 'hora', null);
  const diaDoAno = campoOpcoesCeu(opcoes, 'diaDoAno', 351);
  const climaOk = normalizarClima(clima);
  const preset = PRESETS_CLIMA_CEU[climaOk];
  // Hora não-finita cai na horaPadrao do preset (não nas 13h30 do
  // posicaoSolar: crepúsculo com hora NaN virava meio-dia).
  const sol = posicaoSolar({
    hora: Number.isFinite(hora) ? hora : preset.horaPadrao, diaDoAno,
  });
  const { elevacaoDeg, azimuteDeg, direcaoSol } = sol;
  const sinEl = Math.sin(elevacaoDeg * RAD);

  // Fatores de elevação: dourado (sol baixo mas acima do horizonte) e
  // noite (abaixo). Valem p/ qualquer clima — dia às 17h30 também doura.
  const fatorDourado = suave(elevacaoDeg, 20, 3) * (1 - suave(elevacaoDeg, 1, -6));
  const fatorNoite = suave(elevacaoDeg, 2, -8);

  const intensidadeSol = INTENSIDADE_SOL_MAX
    * Math.pow(clamp01(sinEl), 0.65)
    * (1 - preset.atenuacaoSol);
  // Hemi acompanha a elevação sem zerar (fill do céu/fog permanece).
  const intensidadeHemi = preset.intensidadeHemiBase
    * clamp(0.3 + 0.7 * (sinEl / Math.sin(60 * RAD)), 0.25, 1);

  // Exposição é curva contínua da elevação (item 7, §2.10): meio-dia
  // = base do preset, pico no crepúsculo civil, relaxa à noite.
  const exposicao = exposicaoPorElevacao(elevacaoDeg, preset.exposicaoBase);

  // Recalibração com IBL (item 3): intensidade do environment acompanha
  // a elevação (o PMREM já escurece com o domo; aqui só não deixar o
  // fill dominar no crepúsculo/noite). Hemi residual mantém o bounce
  // do solo que o domo não captura; sol ganha contraste; exposição
  // desce um pouco p/ IBL+disco não estourarem juntos.
  const intensidadeIBL = preset.intensidadeIBLBase
    * clamp(0.55 + 0.45 * (sinEl / Math.sin(60 * RAD)), 0.3, 1)
    * (1 - 0.6 * fatorNoite);
  const intensidadeHemiComIBL = intensidadeHemi * preset.fracaoHemiComIBL;
  const intensidadeSolComIBL = intensidadeSol * preset.fatorSolComIBL;
  const exposicaoComIBL = exposicao + preset.deltaExposicaoComIBL;

  // Horizonte/fog esquentam perto do pôr do sol e escurecem à noite;
  // em névoa/chuva o preset já manda (fator dourado pesa menos).
  const pesoQuente = fatorDourado * (1 - preset.atenuacaoSol * 0.7);
  const corHorizonte = misturarCorHex(
    misturarCorHex(preset.corHorizonte, COR_HORIZONTE_QUENTE, pesoQuente * 0.65),
    COR_NOITE, fatorNoite * 0.85);
  const corFog = misturarCorHex(
    misturarCorHex(preset.corFog, COR_HORIZONTE_QUENTE, pesoQuente * 0.45),
    COR_NOITE, fatorNoite * 0.85);
  const corZenite = misturarCorHex(preset.corZenite, COR_NOITE, fatorNoite * 0.8);
  const corSol = misturarCorHex(COR_SOL_ALTO, COR_SOL_BAIXO, fatorDourado);

  // Fog direcional (item 4): quente olhando p/ o sol, frio no oposto.
  // corFog segue sendo a média (materiais sem o helper e o fundo);
  // quente/fria são os extremos que o fragmento mistura por
  // dot(viewDir, direcaoSol). Força: sutil ao meio-dia, manda no
  // dourado, quase some com sol velado (névoa/chuva) e à noite.
  const corFogQuente = misturarCorHex(
    corFog, COR_HORIZONTE_QUENTE, 0.3 + 0.5 * pesoQuente);
  const corFogFria = misturarCorHex(
    misturarCorHex(preset.corFog, COR_NOITE, fatorNoite * 0.85),
    corZenite, 0.25);
  const forcaFogDirecional = clamp01(
    (0.18 + 0.62 * fatorDourado)
    * (1 - preset.atenuacaoSol * 0.75)
    * (1 - 0.7 * fatorNoite));

  // Nuvens fbm 2D (item 5): cobertura já vem do preset; cores vivas
  // (clara esquenta no dourado, sombra puxa p/ o zênite/fog), silver
  // lining só com sol descoberto, opacidade cai à noite p/ não virar
  // teto cinza sobre céu escuro. Candidatos p/ playtest (§4).
  const corNuvemClara = misturarCorHex(
    misturarCorHex(preset.corNuvem, COR_HORIZONTE_QUENTE, pesoQuente * 0.45),
    COR_NOITE, fatorNoite * 0.75);
  const corNuvemSombra = misturarCorHex(
    misturarCorHex(corNuvemClara, corZenite, 0.45), 0x3d4754, 0.25);
  const opacidadeNuvem = preset.opacidadeNuvem * (1 - 0.5 * fatorNoite);
  // Limiar do fbm (canal R da textura: mediana ~0,44, p90 ~0,60):
  // cobertura 0,25 -> limiar 0,49 (cumulus esparso), 1 -> 0,22
  // (deck fechado da chuva). Mapeamento aqui, shader so aplica.
  const limiarNuvem = lerp(0.58, 0.22, preset.coberturaNuvem);
  const forcaSilverLining = clamp01(
    (1 - preset.atenuacaoSol) * (0.35 + 0.65 * fatorDourado)
    * (1 - fatorNoite));

  return {
    schema: CEU_SCHEMA,
    clima: climaOk,
    fase: faseDoDia(elevacaoDeg, sol.hora),
    hora: sol.hora,
    diaDoAno: sol.diaDoAno,
    horaSolar: sol.horaSolar,
    direcaoSol, // vetor unitário [x,y,z] apontando PARA o sol
    elevacaoDeg,
    azimuteDeg,
    corSol,
    intensidadeSol,
    corCeuHemi: corZenite,
    intensidadeHemi,
    corZenite,
    corHorizonte,
    corFog,
    fogNear: preset.fogNear,
    fogFar: preset.fogFar,
    exposicao,
    // Calibração com IBL ativo (item 3); sem IBL valem os campos acima.
    intensidadeIBL,
    intensidadeHemiComIBL,
    intensidadeSolComIBL,
    exposicaoComIBL,
    // Parâmetros Preetham do Sky (three) / SkyMesh (TSL futuro).
    turbidity: preset.turbidity,
    rayleigh: preset.rayleigh + 0.9 * fatorDourado,
    mieCoefficient: preset.mieCoefficient,
    mieDirectionalG: preset.mieDirectionalG,
    coberturaNuvem: preset.coberturaNuvem, // item 5 (nuvens) consome
    // Fog direcional (item 4): extremos + força p/ o helper de material.
    corFogQuente,
    corFogFria,
    forcaFogDirecional,
    // Nuvens fbm 2D (item 5): deck por clima no fragmento do domo.
    opacidadeNuvem,
    limiarNuvem,
    suavidadeNuvem: preset.suavidadeNuvem,
    corNuvemClara,
    corNuvemSombra,
    forcaSilverLining,
    ventoNuvem: [...preset.ventoNuvem], // uv/s no plano de nuvem
    atenuacaoSol: preset.atenuacaoSol,
    fatorDourado,
    fatorNoite,
  };
}

// Interpolação entre dois estados (transição de clima/hora sem salto de
// paleta). Direção renormalizada; azimute pelo arco curto.
export function mesclarEstadosCeu(a, b, t) {
  const tt = clamp01(numero(t) ? t : 0);
  // Extremo quebrado lançava TypeError opaco (null/esparso) e meio
  // com estado quebrado devolvia estado inválido silencioso
  // (direção/vento NaN, exposição NaN, cor coagida) p/ o adaptador
  // só reprovar depois — ou nem reprovar, p/ quem consome o núcleo
  // direto. Mesma régua SSOT do aplicarEstado/fog: validarEstadoCeu
  // nos extremos que a mistura usa (t=0 não exige b, t=1 não exige
  // a), erro nomeado; getter que lança é estado ilegível.
  const exigirValido = (estado, nome) => {
    let validacao;
    try { validacao = validarEstadoCeu(estado); }
    catch { validacao = { ok: false, erros: ['ilegivel'] }; }
    if (!validacao.ok) {
      throw new Error(
        `mesclarEstadosCeu: estado ${nome} invalido (${validacao.erros.join(', ')})`);
    }
    return validacao.estado;
  };
  // A cópia é a fotografia que o gate conferiu: spread relia o
  // objeto cru (getter mutante validava um estado e copiava outro).
  const copiaExtremo = (estado, nome) => exigirValido(estado, nome);
  if (tt === 0) return copiaExtremo(a, 'a');
  if (tt === 1) return copiaExtremo(b, 'b');
  // Mistura a partir das cópias validadas: getter mutante/hostil do
  // objeto original não é relido durante o lerp.
  a = copiaExtremo(a, 'a');
  b = copiaExtremo(b, 'b');
  const dir = a.direcaoSol.map((v, i) => lerp(v, b.direcaoSol[i], tt));
  const norma = Math.hypot(...dir) || 1;
  const direcaoSol = dir.map((v) => v / norma);
  let deltaAz = ((b.azimuteDeg - a.azimuteDeg + 540) % 360) - 180;
  // Hora mistura pelo arco curto do relógio (23h54 -> 0h06 passa pela
  // meia-noite, não pelo meio-dia): lerp linear punha hora=12/fase
  // errada no meio de uma transição noturna, contradizendo a direção.
  const misturarHora = (x, y) => {
    const delta = ((y - x + 36) % 24) - 12;
    return ((x + delta * tt) % 24 + 24) % 24;
  };
  const numericos = [
    'intensidadeSol', 'intensidadeHemi',
    'fogNear', 'fogFar', 'exposicao', 'intensidadeIBL', 'intensidadeHemiComIBL',
    'intensidadeSolComIBL', 'exposicaoComIBL', 'turbidity', 'rayleigh',
    'mieCoefficient', 'mieDirectionalG', 'coberturaNuvem', 'atenuacaoSol',
    'fatorDourado', 'fatorNoite', 'forcaFogDirecional', 'opacidadeNuvem',
    'suavidadeNuvem', 'forcaSilverLining', 'limiarNuvem',
  ];
  const cores = [
    'corSol', 'corCeuHemi', 'corZenite', 'corHorizonte', 'corFog',
    'corFogQuente', 'corFogFria', 'corNuvemClara', 'corNuvemSombra',
  ];
  const estado = {
    schema: CEU_SCHEMA,
    clima: tt < 0.5 ? a.clima : b.clima,
    diaDoAno: a.diaDoAno,
    fase: 'dia', // recalculada abaixo da elevação/hora misturadas
    direcaoSol,
    // Elevação/azimute DERIVAM da direção misturada (SSOT): lerpar
    // os três em separado fazia mistura larga (8h->16h) reprovar na
    // própria coerência de validarEstadoCeu e aplicarMistura lançar.
    elevacaoDeg: Math.asin(clamp(direcaoSol[1], -1, 1)) / RAD,
    azimuteDeg: Math.abs(direcaoSol[1]) > 0.996
      ? ((a.azimuteDeg + deltaAz * tt) % 360 + 360) % 360 // sol a pino
      : ((Math.atan2(direcaoSol[0], -direcaoSol[2]) / RAD) % 360 + 360) % 360,
  };
  estado.hora = misturarHora(a.hora, b.hora);
  estado.horaSolar = misturarHora(a.horaSolar, b.horaSolar);
  for (const chave of numericos) estado[chave] = lerp(a[chave], b[chave], tt);
  for (const chave of cores) estado[chave] = misturarCorHex(a[chave], b[chave], tt);
  estado.ventoNuvem = [
    lerp(a.ventoNuvem[0], b.ventoNuvem[0], tt),
    lerp(a.ventoNuvem[1], b.ventoNuvem[1], tt),
  ];
  estado.fase = faseDoDia(estado.elevacaoDeg, estado.hora);
  exigirValido(estado, 'misturado');
  return estado;
}

export function validarEstadoCeu(estado) {
  const erros = [];
  // Fotografia protegida campo a campo, uma única vez: getter
  // hostil em qualquer campo/índice (ou proxy revogado) lançava o
  // erro cru em vez de reprovar nomeado — aplicarEstado e o
  // resolverCeu da água consomem o gate sem try e caíam com o boom
  // em vez do estado inválido/fallback declarado. Getter mutante
  // idem: elevacaoDeg era lido 6x e alternar coerente/incoerente
  // aprovava estado que se contradiz. Campo ilegível vale ausente
  // e reprova no nome dele; o são ao lado segue conferido.
  const campo = (nome) => {
    try { return estado?.[nome]; } catch { return undefined; }
  };
  const foto = {};
  for (const nome of [
    'schema', 'clima', 'fase', 'direcaoSol', 'elevacaoDeg',
    'azimuteDeg', 'hora', 'horaSolar', 'diaDoAno', 'fatorDourado',
    'fatorNoite', 'atenuacaoSol', 'intensidadeSol', 'intensidadeHemi',
    'exposicao', 'intensidadeIBL', 'intensidadeHemiComIBL',
    'intensidadeSolComIBL', 'exposicaoComIBL', 'turbidity', 'rayleigh',
    'mieCoefficient', 'mieDirectionalG', 'coberturaNuvem',
    'forcaFogDirecional', 'opacidadeNuvem', 'suavidadeNuvem',
    'limiarNuvem', 'forcaSilverLining', 'ventoNuvem', 'fogNear',
    'fogFar', 'corSol', 'corCeuHemi', 'corZenite', 'corHorizonte',
    'corFog', 'corFogQuente', 'corFogFria', 'corNuvemClara',
    'corNuvemSombra',
  ]) foto[nome] = campo(nome);
  // Vetor fotografado por índice (buraco/hostil vale undefined):
  // Array.isArray/length de proxy revogado também lançam.
  const vetorFoto = (v, n) => {
    try {
      if (!Array.isArray(v) || v.length !== n) return undefined;
    } catch { return undefined; }
    const copia = [];
    for (let i = 0; i < n; i++) {
      try { copia[i] = v[i]; } catch { copia[i] = undefined; }
    }
    return copia;
  };
  if (foto.schema !== CEU_SCHEMA) erros.push('schema');
  if (!CLIMAS_CEU.includes(foto.clima)) erros.push('clima');
  if (!FASES_DIA.includes(foto.fase)) erros.push('fase');
  const dir = vetorFoto(foto.direcaoSol, 3);
  // Laço por índice, não every(): every pula buraco de array esparso
  // e direcaoSol/ventoNuvem só de buracos passavam no gate — o
  // adaptador gravava undefined/NaN no sol e no vento da nuvem.
  const vetorFinito = (v, n) => {
    if (!Array.isArray(v) || v.length !== n) return false;
    for (let i = 0; i < n; i++) if (!Number.isFinite(v[i])) return false;
    return true;
  };
  if (!vetorFinito(dir, 3)) {
    erros.push('direcaoSol [x,y,z]');
  } else if (Math.abs(Math.hypot(...dir) - 1) > 1e-6) {
    erros.push('direcaoSol nao unitaria');
  }
  const faixa = (v, lo, hi, nome) => {
    if (!Number.isFinite(v) || v < lo || v > hi) erros.push(`${nome} fora ${lo}..${hi}`);
  };
  faixa(foto.elevacaoDeg, -90, 90, 'elevacaoDeg');
  faixa(foto.azimuteDeg, 0, 360, 'azimuteDeg');
  faixa(foto.hora, 0, 24, 'hora');
  // horaSolar/diaDoAno iam sem gate: NaN/1e308 passava e o estado
  // "válido" carregava relógio impossível p/ snapshot/resumo.
  // horaSolar real fica ~0,2..24,4 (relógio + eq. do tempo +
  // longitude); mistura embrulha p/ 0..24. Faixa generosa -1..25.
  faixa(foto.horaSolar, -1, 25, 'horaSolar');
  if (!Number.isInteger(foto.diaDoAno)
      || foto.diaDoAno < 1 || foto.diaDoAno > 365) {
    erros.push('diaDoAno fora 1..365');
  }
  // Coerência fase × elevação/hora (mesma filosofia direção ×
  // elevação/azimute): fase é derivada no núcleo, então estado com
  // 'noite' ao meio-dia se contradiz e não pode passar no gate.
  if (FASES_DIA.includes(foto.fase)
      && Number.isFinite(foto.elevacaoDeg) && Number.isFinite(foto.hora)
      && foto.fase !== faseDoDia(foto.elevacaoDeg, foto.hora)) {
    erros.push('fase x elevacao');
  }
  faixa(foto.fatorDourado, 0, 1, 'fatorDourado');
  faixa(foto.fatorNoite, 0, 1, 'fatorNoite');
  faixa(foto.atenuacaoSol, 0, 1, 'atenuacaoSol');
  faixa(foto.intensidadeSol, 0, INTENSIDADE_SOL_MAX, 'intensidadeSol');
  faixa(foto.intensidadeHemi, 0, 4, 'intensidadeHemi');
  faixa(foto.exposicao, 0.2, 2, 'exposicao');
  faixa(foto.intensidadeIBL, 0, 2, 'intensidadeIBL');
  faixa(foto.intensidadeHemiComIBL, 0, 4, 'intensidadeHemiComIBL');
  faixa(foto.intensidadeSolComIBL, 0, INTENSIDADE_SOL_MAX * 1.5, 'intensidadeSolComIBL');
  faixa(foto.exposicaoComIBL, 0.2, 2, 'exposicaoComIBL');
  // Recalibração não pode inverter o desenho: hemi com IBL <= sem IBL
  // (senão somou fill por cima = lavar, episódio ?luzvida) e sol com
  // IBL >= sem IBL (contraste devolvido, nunca tirado).
  if (Number.isFinite(foto.intensidadeHemiComIBL)
      && Number.isFinite(foto.intensidadeHemi)
      && foto.intensidadeHemiComIBL > foto.intensidadeHemi + 1e-9) {
    erros.push('hemiComIBL > hemi');
  }
  if (Number.isFinite(foto.intensidadeSolComIBL)
      && Number.isFinite(foto.intensidadeSol)
      && foto.intensidadeSolComIBL < foto.intensidadeSol - 1e-9) {
    erros.push('solComIBL < sol');
  }
  faixa(foto.turbidity, 0, 30, 'turbidity');
  faixa(foto.rayleigh, 0, 6, 'rayleigh');
  faixa(foto.mieCoefficient, 0, 0.1, 'mieCoefficient');
  faixa(foto.mieDirectionalG, 0, 1, 'mieDirectionalG');
  faixa(foto.coberturaNuvem, 0, 1, 'coberturaNuvem');
  faixa(foto.forcaFogDirecional, 0, 1, 'forcaFogDirecional');
  faixa(foto.opacidadeNuvem, 0, 1, 'opacidadeNuvem');
  faixa(foto.suavidadeNuvem, 0.01, 1, 'suavidadeNuvem');
  faixa(foto.limiarNuvem, 0, 1, 'limiarNuvem');
  faixa(foto.forcaSilverLining, 0, 1, 'forcaSilverLining');
  const vento = vetorFoto(foto.ventoNuvem, 2);
  if (!vetorFinito(vento, 2)
      || vento.some((v) => Math.abs(v) > 0.2)) {
    erros.push('ventoNuvem [x,z]');
  }
  // Tetos generosos (presets: near 55..220, far 430..900; far da
  // câmera ~1100): só a relação far>near deixava fogFar=1e308 passar
  // e o adaptador gravava fog absurdo na cena (fog some em silêncio,
  // smoothstep do fog direcional com denominador astronômico).
  faixa(foto.fogNear, 0, 1000, 'fogNear');
  faixa(foto.fogFar, 0, 5000, 'fogFar');
  if (!(foto.fogFar > foto.fogNear)) {
    erros.push('fogNear/fogFar');
  }
  for (const chave of [
    'corSol', 'corCeuHemi', 'corZenite', 'corHorizonte', 'corFog',
    'corFogQuente', 'corFogFria', 'corNuvemClara', 'corNuvemSombra',
  ]) {
    if (!Number.isInteger(foto[chave]) || foto[chave] < 0 || foto[chave] > 0xffffff) {
      erros.push(chave);
    }
  }
  // Coerência direção × elevação/azimute: o antídoto dos três sóis é o
  // estado não poder se contradizer.
  if (vetorFinito(dir, 3)
      && Number.isFinite(foto.elevacaoDeg) && Number.isFinite(foto.azimuteDeg)) {
    const elDir = Math.asin(clamp(dir[1], -1, 1)) / RAD;
    if (Math.abs(elDir - foto.elevacaoDeg) > 0.6) erros.push('direcao x elevacao');
    // Azimute idem (exceto sol a pino, onde azimute é instável):
    // estado com azimute oposto à direção passava e HUD/bússola
    // apontavam o sol p/ o lado contrário ao da luz.
    if (Math.abs(foto.elevacaoDeg) < 85) {
      const azDir = ((Math.atan2(dir[0], -dir[2]) / RAD) % 360 + 360) % 360;
      const deltaAz = Math.abs(((azDir - foto.azimuteDeg + 540) % 360) - 180);
      if (deltaAz > 0.6) erros.push('direcao x azimute');
    }
  }
  // A fotografia conferida volta junto: quem consome (aplicarEstado,
  // fog, chaveIBL, mistura, resolverCeu da água) usa ESTA, sem reler
  // o objeto cru — getter mutante validava um estado e o adaptador
  // gravava outro (turbidity NaN no uniforme, direção trocada).
  foto.direcaoSol = dir;
  foto.ventoNuvem = vento;
  return { ok: erros.length === 0, erros, estado: foto };
}

// Chave de regeneração do PMREM (item 3): regenerar só quando o domo
// muda de verdade — troca de clima, ou elevação/azimute/Preetham fora
// do balde. Ciclo do dia contínuo regenera a cada ~2° de elevação,
// não por frame. Pura p/ o adaptador e o teste concordarem (SSOT).
export function chaveIBL(estado) {
  if (!estado) return 'sem-estado';
  // Estado fora da régua SSOT não ganha chave de estado são: clima
  // objeto coagido ({toString:()=>'dia'}) colidia com a chave do
  // dia real (PMREM velho reaproveitado), elevacaoDeg NaN caía no
  // balde 0 e clima null-proto/getter que lança derrubava o
  // gerarIBL. Inválido/ilegível = chave declarada própria, que
  // nunca casa com a de um estado válido.
  try {
    const validacao = validarEstadoCeu(estado);
    if (!validacao.ok) return 'estado-invalido';
    // Baldes da fotografia conferida, sem reler o objeto cru.
    const foto = validacao.estado;
    const clima = foto.clima;
    const campos = [
      [foto.elevacaoDeg, 2],
      [foto.azimuteDeg, 6],
      [foto.turbidity, 1],
      [foto.rayleigh, 0.25],
      [foto.mieCoefficient, 0.002],
      [foto.mieDirectionalG, 0.05],
    ];
    const balde = ([valor, passo]) => Math.round(valor / passo);
    return [clima, ...campos.map(balde)].join(':');
  } catch { return 'estado-invalido'; }
}

// Calibração de luz/exposição conforme IBL ativo ou não: único lugar
// que decide qual conjunto vale (adaptador não escolhe número solto).
export function calibracaoIluminacao(estado, opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const iblAtivo = campoOpcoesCeu(opcoes, 'iblAtivo', false);
  // Estado malformado (null/string de save/config, campo NaN/coagido/
  // absurdo ou getter que lança) passava cru p/ luz/exposição do
  // adaptador — null lançava TypeError e NaN virava exposição NaN no
  // tone mapping. Mesmas faixas de validarEstadoCeu (SSOT): finito
  // clampado na faixa, ilegível cai no padrão declarado (sem luz
  // inventada; exposição base 0,75 de exposicaoPorElevacao).
  const campo = (nome, lo, hi, padrao) => {
    let valor;
    try { valor = estado?.[nome]; } catch { return padrao; }
    return numero(valor) ? clamp(valor, lo, hi) : padrao;
  };
  // Booleano estrito (família URL/save): iblAtivo:'false' truthy
  // aplicava a recalibração com IBL (hemi cortada, exposição menor)
  // num estado declarado sem IBL — e calibracaoToneMapping herdava.
  if (iblAtivo !== true) {
    return {
      iblAtivo: false,
      intensidadeSol: campo('intensidadeSol', 0, INTENSIDADE_SOL_MAX, 0),
      intensidadeHemi: campo('intensidadeHemi', 0, 4, 0),
      intensidadeIBL: 0,
      exposicao: campo('exposicao', 0.2, 2, 0.75),
    };
  }
  return {
    iblAtivo: true,
    intensidadeSol: campo('intensidadeSolComIBL', 0, INTENSIDADE_SOL_MAX * 1.5, 0),
    intensidadeHemi: campo('intensidadeHemiComIBL', 0, 4, 0),
    intensidadeIBL: campo('intensidadeIBL', 0, 2, 0),
    exposicao: campo('exposicaoComIBL', 0.2, 2, 0.75),
  };
}

// --- Ruído das nuvens (item 5) --------------------------------------
// Value-noise tileável determinístico: lattice com wrap no período,
// hash inteiro da semente (sem Math.random — mesma textura em todo
// boot/máquina, SSOT). O adaptador three sobe isto como DataTexture
// RGBA e o fragmento do domo faz fbm por fetch (3 fetches: warp,
// densidade, gradiente p/ o sol) em vez de hash por pixel — o custo
// que o relatório §2.6 manda evitar no piso GTX 750.
// Canais: R = fbm principal (densidade), G/B = fbm deslocado (domain
// warp), A = fbm fino (detalhe de borda).

const sementeOk = (semente, padrao) => (Number.isFinite(semente)
  ? Math.trunc(semente) : padrao);

function hashLattice(ix, iy, semente) {
  // Semente NaN zerava o hash inteiro (textura de nuvem preta).
  let h = (ix * 374761393 + iy * 668265263
    + sementeOk(semente, 1) * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// Período do ruído de nuvem (SSOT ruido/fbm): só número de
// verdade — o fbm multiplicava o cru antes desta régua e
// Symbol/BigInt/valueOf que lança derrubavam a criação, enquanto
// '4'/[4]/true coagiam p/ período que ninguém pediu (mesma régua
// de oitavas). Fracionário arredonda uma vez só (tileável no
// inteiro); teto generoso — real é 4/8, textura máxima 512 — p/
// absurdo não transbordar p/ Infinity ao dobrar nas oitavas.
export const PERIODO_RUIDO_NUVEM_MAX = 4096;
const normalizarPeriodoRuido = (periodo) => (numero(periodo)
  ? clamp(Math.round(periodo), 1, PERIODO_RUIDO_NUVEM_MAX) : 4);

// Ruído de valor em [0,1], periódico com `periodo` células nos dois
// eixos: ruidoValorTileavel(x+periodo, y) === ruidoValorTileavel(x, y).
// Interno recebe período já normalizado: as oitavas do fbm dobram
// além do teto de entrada sem perder a costura.
function ruidoValorTileavelInterno(x, y, p, semente) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 0.5;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const wrap = (v) => ((v % p) + p) % p;
  const v00 = hashLattice(wrap(ix), wrap(iy), semente);
  const v10 = hashLattice(wrap(ix + 1), wrap(iy), semente);
  const v01 = hashLattice(wrap(ix), wrap(iy + 1), semente);
  const v11 = hashLattice(wrap(ix + 1), wrap(iy + 1), semente);
  return lerp(lerp(v00, v10, ux), lerp(v01, v11, ux), uy);
}

export function ruidoValorTileavel(x, y, periodo, semente = 1) {
  return ruidoValorTileavelInterno(
    x, y, normalizarPeriodoRuido(periodo), semente);
}

// fbm tileável: oitavas dobram frequência e período juntos (senão a
// costura aparece). Normalizado p/ [0,1] com média ~0,5.
export function fbmTileavel(x, y, opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const periodo = normalizarPeriodoRuido(
    campoOpcoesCeu(opcoes, 'periodo', 4));
  let oitavas = campoOpcoesCeu(opcoes, 'oitavas', 4);
  let semente = campoOpcoesCeu(opcoes, 'semente', 1);
  // oitavas 0/NaN dividia por total=0 e devolvia NaN p/ a textura.
  oitavas = numero(oitavas) ? clamp(Math.round(oitavas), 1, 8) : 4;
  semente = sementeOk(semente, 1);
  let soma = 0;
  let amplitude = 0.5;
  let total = 0;
  let freq = 1;
  for (let o = 0; o < oitavas; o++) {
    soma += amplitude * ruidoValorTileavelInterno(
      x * freq, y * freq, periodo * freq, semente + o * 101);
    total += amplitude;
    amplitude *= 0.5;
    freq *= 2;
  }
  return soma / total;
}

// Textura de ruído pronta p/ DataTexture: { tamanho, dados RGBA }.
// tamanho potência de 2 (mipmaps no WebGL2 sem NPOT). Geração uma
// vez no boot via grades de lattice pré-computadas (hash só nos nós,
// bilinear no resto — mesmo resultado de fbmTileavel, ~50x mais
// rápido que chamar o hash por pixel).
function gradeLattice(periodo, semente) {
  const grade = new Float32Array(periodo * periodo);
  for (let iy = 0; iy < periodo; iy++) {
    for (let ix = 0; ix < periodo; ix++) {
      grade[iy * periodo + ix] = hashLattice(ix, iy, semente);
    }
  }
  return grade;
}

// Coordenadas sempre >= 0 (deslocamentos positivos): wrap = % periodo.
function canalFbm(lado, { periodo, oitavas, semente, deslocU, deslocV, escala }) {
  const grades = [];
  const periodos = [];
  const amplitudes = [];
  let amplitude = 0.5;
  let total = 0;
  for (let o = 0; o < oitavas; o++) {
    const p = periodo * 2 ** o;
    grades.push(gradeLattice(p, semente + o * 101));
    periodos.push(p);
    amplitudes.push(amplitude);
    total += amplitude;
    amplitude *= 0.5;
  }
  const us = new Float32Array(lado);
  const vs = new Float32Array(lado);
  for (let i = 0; i < lado; i++) {
    us[i] = ((i / lado) * 4 + deslocU) * escala;
    vs[i] = ((i / lado) * 4 + deslocV) * escala;
  }
  const canal = new Float32Array(lado * lado);
  for (let y = 0; y < lado; y++) {
    for (let x = 0; x < lado; x++) {
      let soma = 0;
      let freq = 1;
      for (let o = 0; o < oitavas; o++) {
        const grade = grades[o];
        const p = periodos[o];
        const px = us[x] * freq;
        const py = vs[y] * freq;
        const ix = Math.floor(px);
        const iy = Math.floor(py);
        const fx = px - ix;
        const fy = py - iy;
        const ux = fx * fx * (3 - 2 * fx);
        const uy = fy * fy * (3 - 2 * fy);
        const x0 = ix % p;
        const x1 = (ix + 1) % p;
        const y0 = (iy % p) * p;
        const y1 = ((iy + 1) % p) * p;
        soma += amplitudes[o] * lerp(
          lerp(grade[y0 + x0], grade[y0 + x1], ux),
          lerp(grade[y1 + x0], grade[y1 + x1], ux), uy);
        freq *= 2;
      }
      canal[y * lado + x] = soma / total;
    }
  }
  return canal;
}

// Lado da textura de ruído (SSOT núcleo/adaptador): potência de 2
// em 32..512, fora do domínio vale o padrão 256. Exportada p/ o
// adaptador declarar o tamanho normalizado mesmo sem gerar a
// textura (nuvens desligadas): o pedido cru (BigInt/texto/1e308)
// vazava p/ o snapshot do tier e quebrava a serialização.
export function normalizarTamanhoRuidoNuvem(tamanho) {
  return 2 ** Math.round(Math.log2(
    clamp(numero(tamanho) ? tamanho : 256, 32, 512)));
}

export function gerarRuidoNuvem(opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const tamanho = campoOpcoesCeu(opcoes, 'tamanho', 256);
  let semente = campoOpcoesCeu(opcoes, 'semente', 7);
  const oitavas = campoOpcoesCeu(opcoes, 'oitavas', 4);
  semente = sementeOk(semente, 7);
  // Tier de qualidade (item 8): oitavas do canal principal; warp e
  // detalhe acompanham um degrau abaixo (mínimo 1). Padrão 4 =
  // textura histórica idêntica (lote provado não muda).
  const lado = normalizarTamanhoRuidoNuvem(tamanho);
  // Só número de verdade (mesma régua de fbmTileavel):
  // '2'/true/[3] coagiam via Math.round e objeto sem protótipo ou
  // Symbol lançava TypeError na criação do céu em vez do padrão.
  // Oitavas 0/fracionária abaixo de 0,5 satura no mínimo 1, como
  // no fbmTileavel — o `|| 4` antigo fazia o pedido mais barato
  // gerar o custo cheio de 4 oitavas (0→4, mas -3→1).
  const oitavasPrincipal = numero(oitavas)
    ? clamp(Math.round(oitavas), 1, 5) : 4;
  const canais = [
    canalFbm(lado, { periodo: 4, oitavas: oitavasPrincipal, semente, deslocU: 0, deslocV: 0, escala: 1 }),
    canalFbm(lado, { periodo: 4, oitavas: Math.max(1, oitavasPrincipal - 1), semente: semente + 31, deslocU: 13.7, deslocV: 7.3, escala: 1 }),
    canalFbm(lado, { periodo: 4, oitavas: Math.max(1, oitavasPrincipal - 1), semente: semente + 57, deslocU: 3.1, deslocV: 17.9, escala: 1 }),
    canalFbm(lado, { periodo: 8, oitavas: Math.max(1, oitavasPrincipal - 1), semente: semente + 83, deslocU: 0, deslocV: 0, escala: 2 }),
  ];
  const dados = new Uint8Array(lado * lado * 4);
  for (let i = 0; i < lado * lado; i++) {
    dados[i * 4] = Math.round(255 * canais[0][i]);
    dados[i * 4 + 1] = Math.round(255 * canais[1][i]);
    dados[i * 4 + 2] = Math.round(255 * canais[2][i]);
    dados[i * 4 + 3] = Math.round(255 * canais[3][i]);
  }
  // oitavas normalizadas voltam p/ o snapshot declarar o que foi
  // gerado, não o pedido cru (undefined/NaN do chamador).
  return { tamanho: lado, oitavas: oitavasPrincipal, dados };
}

// --- Ciclo do dia jogável (item 7) -----------------------------------
// Relógio puro: quem chama passa dt (segundos reais do frame) e recebe
// ciclo novo + eventos; nada aqui lê relógio do sistema. Clima base
// do ciclo é dia/nevoa/chuva — 'crepusculo' deixou de ser clima e
// virou fase/ponto de controle: com base dia, o preset crepúsculo é
// misturado por fatorDourado (presets interpolados, sem salto de
// paleta ao entardecer/amanhecer); névoa/chuva não misturam.
// Padrões CANDIDATOS (decisão do Ordax): dia de 24h em 20 min reais
// (hora dourada 17h-18h dura ~50 s), início no padrão jogável
// 16h30 (decisão Ordax 2026-12-18). Ligar por padrão é integração.

export const CICLO_DIA_SCHEMA = 'boas/ciclo-dia-v1';
export const CLIMAS_BASE_CICLO = Object.freeze(['dia', 'nevoa', 'chuva']);
export const DURACAO_DIA_PADRAO_SEGUNDOS = 1200; // 24h em 20 min reais
export const EVENTOS_CICLO_DIA = Object.freeze([
  'fim-noite', 'nascer-do-sol', 'por-do-sol', 'inicio-noite', 'novo-dia',
]);

function normalizarClimaBaseCiclo(clima, padrao = 'dia') {
  return CLIMAS_BASE_CICLO.includes(clima) ? clima : padrao;
}

function normalizarDuracaoDia(duracaoDiaSegundos, padrao = DURACAO_DIA_PADRAO_SEGUNDOS) {
  return numero(duracaoDiaSegundos)
    ? clamp(duracaoDiaSegundos, 60, 86400)
    : padrao;
}

function normalizarVelocidadeCiclo(velocidade, padrao = 1) {
  return numero(velocidade) ? clamp(velocidade, 0, 64) : padrao;
}

export function criarCicloDia(opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const horaInicial = campoOpcoesCeu(
    opcoes, 'horaInicial', PRESETS_CLIMA_CEU.dia.horaPadrao);
  const diaDoAno = campoOpcoesCeu(opcoes, 'diaDoAno', 351);
  const clima = campoOpcoesCeu(opcoes, 'clima', 'dia');
  const duracaoDiaSegundos = campoOpcoesCeu(
    opcoes, 'duracaoDiaSegundos', DURACAO_DIA_PADRAO_SEGUNDOS);
  const velocidade = campoOpcoesCeu(opcoes, 'velocidade', 1);
  return {
    schema: CICLO_DIA_SCHEMA,
    hora: normalizarHora(horaInicial, PRESETS_CLIMA_CEU.dia.horaPadrao),
    diaDoAno: normalizarDiaDoAno(diaDoAno),
    clima: normalizarClimaBaseCiclo(clima),
    duracaoDiaSegundos: normalizarDuracaoDia(duracaoDiaSegundos),
    velocidade: normalizarVelocidadeCiclo(velocidade), // 0 = pausado
  };
}

// Ajuste de menu/debug sem reconstruir o relógio na mão: campos
// ausentes ficam; inválidos caem no normalizador de cada campo.
export function atualizarCicloDia(ciclo, opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const hora = campoOpcoesCeu(opcoes, 'hora', null);
  const diaDoAno = campoOpcoesCeu(opcoes, 'diaDoAno', null);
  const clima = campoOpcoesCeu(opcoes, 'clima', null);
  const duracaoDiaSegundos = campoOpcoesCeu(
    opcoes, 'duracaoDiaSegundos', null);
  const velocidade = campoOpcoesCeu(opcoes, 'velocidade', null);
  // Ciclo com getter hostil idem: campo ilegível vale ausente e o
  // criarCicloDia cai no padrão declarado dele.
  const base = criarCicloDia({
    horaInicial: campoOpcoesCeu(ciclo ?? {}, 'hora', undefined),
    diaDoAno: campoOpcoesCeu(ciclo ?? {}, 'diaDoAno', undefined),
    clima: campoOpcoesCeu(ciclo ?? {}, 'clima', undefined),
    duracaoDiaSegundos: campoOpcoesCeu(
      ciclo ?? {}, 'duracaoDiaSegundos', undefined),
    velocidade: campoOpcoesCeu(ciclo ?? {}, 'velocidade', undefined),
  });
  // Inválido legível mantém o vigente, como a hora e como o campo
  // ilegível (null acima): clima 'crepusculo' resetava chuva p/
  // 'dia', velocidade quebrada despausava o ciclo (0 -> 1) e
  // dia/duração voltavam ao padrão global sem ninguém pedir.
  return {
    ...base,
    hora: hora === null ? base.hora : normalizarHora(hora, base.hora),
    diaDoAno: diaDoAno === null
      ? base.diaDoAno : normalizarDiaDoAno(diaDoAno, base.diaDoAno),
    clima: clima === null
      ? base.clima : normalizarClimaBaseCiclo(clima, base.clima),
    duracaoDiaSegundos: duracaoDiaSegundos === null
      ? base.duracaoDiaSegundos
      : normalizarDuracaoDia(duracaoDiaSegundos, base.duracaoDiaSegundos),
    velocidade: velocidade === null
      ? base.velocidade : normalizarVelocidadeCiclo(velocidade, base.velocidade),
  };
}

// Avança o relógio. dt inválido/negativo ou velocidade 0 = no-op
// declarado (eventos vazios). Eventos solares são cruzamentos de
// elevação 0°/-6° no intervalo — pensados p/ dt de frame; salto de
// >= 1 dia emite só 'novo-dia' (não finge a sequência que pulou).
export function avancarCicloDia(ciclo, dtSegundos) {
  const atual = atualizarCicloDia(ciclo);
  if (!Number.isFinite(dtSegundos) || dtSegundos <= 0 || atual.velocidade === 0) {
    return { ciclo: atual, eventos: [] };
  }
  // Reduz o dt módulo o período do dia ANTES de multiplicar: dt
  // finito absurdo (1e308) transbordava horasAvancadas p/ Infinity
  // e o ciclo nascia com hora/diaDoAno NaN. Dias completos só
  // importam módulo 365; o resto (< 1 período) nunca transborda.
  const periodoSegundos = atual.duracaoDiaSegundos / atual.velocidade;
  const diasCompletos = Math.floor(dtSegundos / periodoSegundos);
  const diasMod365 = Math.floor(
    (dtSegundos % (periodoSegundos * 365)) / periodoSegundos) % 365;
  const restoSegundos = dtSegundos % periodoSegundos;
  const horasAvancadas = (restoSegundos * atual.velocidade * 24)
    / atual.duracaoDiaSegundos;
  const horaTotal = atual.hora + horasAvancadas;
  const diasExtra = Math.floor(horaTotal / 24);
  const proximo = {
    ...atual,
    hora: horaTotal - diasExtra * 24,
    diaDoAno: ((atual.diaDoAno - 1 + diasMod365 + diasExtra) % 365) + 1,
  };
  // Salto de >= 1 dia inteiro: só 'novo-dia' (não finge a sequência).
  // Abaixo disso subdivide (<=6 min de jogo/passo): comparar só as
  // pontas perdia pôr/início-noite ao cruzar a meia-noite (16h+12h
  // virava só 'novo-dia') e nascer+pôr num salto longo diurno.
  if (diasCompletos >= 1) return { ciclo: proximo, eventos: ['novo-dia'] };
  const eventos = [];
  const passos = Math.max(1, Math.ceil(horasAvancadas / 0.1));
  const elevacaoEm = (horaAbsoluta) => {
    const dias = Math.floor(horaAbsoluta / 24);
    return posicaoSolar({
      hora: horaAbsoluta - dias * 24,
      diaDoAno: ((atual.diaDoAno - 1 + dias) % 365) + 1,
    }).elevacaoDeg;
  };
  let elAnterior = elevacaoEm(atual.hora);
  let diasAnterior = 0;
  for (let i = 1; i <= passos; i++) {
    const horaAbs = atual.hora + (horasAvancadas * i) / passos;
    const dias = Math.floor(horaAbs / 24);
    if (dias > diasAnterior) { eventos.push('novo-dia'); diasAnterior = dias; }
    const el = elevacaoEm(horaAbs);
    if (el > elAnterior) { // manhã: noite -> crepúsculo -> nascer
      if (elAnterior < -6 && el >= -6) eventos.push('fim-noite');
      if (elAnterior < 0 && el >= 0) eventos.push('nascer-do-sol');
    } else if (el < elAnterior) { // tarde: pôr -> crepúsculo -> noite
      if (elAnterior > 0 && el <= 0) eventos.push('por-do-sol');
      if (elAnterior > -6 && el <= -6) eventos.push('inicio-noite');
    }
    elAnterior = el;
  }
  return { ciclo: proximo, eventos };
}

// Estado do céu do ciclo: base na hora atual; com base dia, mistura
// o preset crepúsculo na MESMA hora por fatorDourado (meio-dia peso
// 0 = dia puro idêntico ao de hoje; pôr do sol peso ~1 = preset
// crepúsculo na elevação real). clima/fase do retorno são os da base
// (o blend não renomeia o clima no meio da tarde).
export function estadoCeuDoCiclo(ciclo) {
  const atual = atualizarCicloDia(ciclo);
  const base = estadoCeu({
    clima: atual.clima, hora: atual.hora, diaDoAno: atual.diaDoAno,
  });
  if (atual.clima !== 'dia' || base.fatorDourado <= 0) return base;
  const crepusculo = estadoCeu({
    clima: 'crepusculo', hora: atual.hora, diaDoAno: atual.diaDoAno,
  });
  return {
    ...mesclarEstadosCeu(base, crepusculo, base.fatorDourado),
    clima: 'dia',
    fase: base.fase,
  };
}

// Horários solares do dia (HUD/gate: "pôr do sol 17:54 sobre a Baía").
// Bissecção sobre posicaoSolar; sem cruzamento (não é Salvador) = null.
export function horariosSolares(opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const diaDoAno = campoOpcoesCeu(opcoes, 'diaDoAno', 351);
  const dia = normalizarDiaDoAno(diaDoAno);
  const elevacao = (hora) => posicaoSolar({ hora, diaDoAno: dia }).elevacaoDeg;
  const cruzarZero = (inicio, fim) => {
    let a = inicio;
    let b = fim;
    if (elevacao(a) * elevacao(b) > 0) return null;
    for (let i = 0; i < 40; i++) {
      const meio = (a + b) / 2;
      if (elevacao(a) * elevacao(meio) <= 0) b = meio;
      else a = meio;
    }
    return (a + b) / 2;
  };
  // Meio-dia solar = elevação máxima (busca ternária 9h-15h).
  let lo = 9;
  let hi = 15;
  for (let i = 0; i < 40; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (elevacao(m1) < elevacao(m2)) lo = m1;
    else hi = m2;
  }
  const meioDiaSolar = (lo + hi) / 2;
  const porDoSol = cruzarZero(12, 24);
  return {
    diaDoAno: dia,
    nascerDoSol: cruzarZero(0, 12),
    meioDiaSolar,
    elevacaoMaximaDeg: elevacao(meioDiaSolar),
    porDoSol,
    azimutePorDoSolDeg: porDoSol === null
      ? null
      : posicaoSolar({ hora: porDoSol, diaDoAno: dia }).azimuteDeg,
  };
}

export function formatarHora(hora) {
  const normalizada = normalizarHora(hora, 0);
  const horas = Math.floor(normalizada);
  const minutos = Math.floor((normalizada - horas) * 60);
  return `${String(horas).padStart(2, '0')}:${String(minutos).padStart(2, '0')}`;
}

// Resumo p/ HUD/snapshot do gate humano (§4): hora, fase, exposição
// viva e pôr do sol do dia, sem abrir o código.
export function resumoCicloDia(ciclo) {
  const atual = atualizarCicloDia(ciclo);
  const estado = estadoCeuDoCiclo(atual);
  const horarios = horariosSolares({ diaDoAno: atual.diaDoAno });
  return {
    schema: CICLO_DIA_SCHEMA,
    hora: atual.hora,
    horaFormatada: formatarHora(atual.hora),
    diaDoAno: atual.diaDoAno,
    clima: atual.clima,
    fase: estado.fase,
    velocidade: atual.velocidade,
    pausado: atual.velocidade === 0,
    duracaoDiaSegundos: atual.duracaoDiaSegundos,
    elevacaoDeg: estado.elevacaoDeg,
    azimuteDeg: estado.azimuteDeg,
    exposicao: estado.exposicao,
    nascerDoSol: horarios.nascerDoSol,
    porDoSol: horarios.porDoSol,
    porDoSolFormatado: horarios.porDoSol === null
      ? null : formatarHora(horarios.porDoSol),
  };
}

// --- A/B de tone mapping (§2.10) -------------------------------------
// ACES segue o padrão (sem regressão). AgX/Neutro existem no three
// r180 (AgXToneMapping/NeutralToneMapping); o fator compensa a curva
// render mais escura/dessaturada p/ o A/B comparar matiz, não brilho.
// Fatores CANDIDATOS não medidos: fechar por captura lado a lado no
// mesmo viewpoint (aceite §4), nunca por literatura.
export const CURVAS_TONE_MAPPING = Object.freeze(['aces', 'agx', 'neutro']);
export const FATOR_EXPOSICAO_CURVA = Object.freeze({
  aces: 1, agx: 1.12, neutro: 1.05,
});

export function normalizarCurvaToneMapping(curva) {
  return CURVAS_TONE_MAPPING.includes(curva) ? curva : 'aces';
}

// Exposição final = calibração (com/sem IBL) × fator da curva.
// Adaptador aplica renderer.toneMapping da curva + esta exposição.
export function calibracaoToneMapping(estado, opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const curva = campoOpcoesCeu(opcoes, 'curva', 'aces');
  const iblAtivo = campoOpcoesCeu(opcoes, 'iblAtivo', false);
  const curvaOk = normalizarCurvaToneMapping(curva);
  const calibracao = calibracaoIluminacao(estado, { iblAtivo });
  const fatorExposicao = FATOR_EXPOSICAO_CURVA[curvaOk];
  return {
    curva: curvaOk,
    iblAtivo: calibracao.iblAtivo,
    fatorExposicao,
    exposicao: clamp(calibracao.exposicao * fatorExposicao, 0.2, 2),
  };
}
