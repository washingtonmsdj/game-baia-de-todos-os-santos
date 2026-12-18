// Bay of All Saints — sombra real do sol, 1 cascata (núcleo puro,
// engine-neutro). Item 6 do relatório lanes/agua-ceu-ceu.md (§2.9):
// caixa ortográfica ~120–160 m seguindo o jogador com snap em texel,
// mapa 1024² no piso GTX 750, casters filtrados, sombras de contato
// falsas mantidas como oclusão de base (opacidade menor onde a real
// cobre). CSM 2 cascatas é degrau futuro — cada cascata re-emite os
// draw calls dos casters e o gargalo declarado é CPU/draw call.
//
// "Medir antes de ligar" é regra deste item, não sugestão: hoje o
// streamingCity marca castShadow=true em TODO mesh de setor, então o
// passe de sombra re-desenha tudo que cair na caixa. Este núcleo
// decide orçamento (avaliarOrcamentoSombra) e o adaptador
// sombra-three.mjs mede os casters reais da cena SEM ligar o
// shadowMap; só com a medição dentro do teto é que a integração
// liga por padrão. Número sem medição na cidade real é pendência,
// nunca promessa (AGENTS.md: performance só com hardware declarado).
//
// Sem three/DOM: testável em Node, portável p/ WebGPU/TSL (o CSM de
// lá é shadow node, mas caixa/snap/orçamento atravessam iguais).
// Direção do sol vem do SSOT ceu-core.mjs (estado.direcaoSol).

import { campoOpcoesCeu } from './ceu-core.mjs';

export const SOMBRA_SCHEMA = 'boas/sombra-v1';

// Padrões do piso (GTX 750): caixa 140 m / mapa 1024 => texel
// ~13,7 cm — sombra de prédio legível, borda de prop macia com PCF.
// Tier alto (item 8) sobe mapa p/ 2048 ou caixa p/ 160 pela config.
export const CONFIG_SOMBRA_PADRAO = Object.freeze({
  tamanhoCaixa: 140, // lado da caixa ortográfica (m), centrada no jogador
  mapa: 1024, // lado do shadow map (texels)
  distanciaLuz: 220, // luz posicionada a esta distância do centro ancorado
  perto: 10, // near do frustum ortográfico (a partir da luz)
  longe: 460, // far: cobre caixa + prédio alto entre sol e jogador
  bias: -0.0002,
  normalBias: 0.06, // ~meio texel: mata acne sem descolar a sombra
});

// Tetos p/ ligar por padrão. Referência: passe principal no spawn
// ~334 calls estimadas por frustum (renderInfo.mjs); sombra somando
// mais que ~200 calls / 300k triângulos de profundidade passa a ser
// o segundo passe da cena e estoura o orçamento de CPU do piso.
// Teto é decisão de integração: medir, comparar, só então ligar.
export const TETO_SOMBRA_PADRAO = Object.freeze({
  drawCalls: 200,
  triangulos: 300000,
});

// Domínio físico do teto declarado (mesma régua de calls/triângulos
// do orçamento de runtime): teto é decisão de integração por tier,
// mas 1e308 não é tier — é config corrompida aprovando qualquer
// medição no gate "medir antes de ligar". Folga de sobra p/ tier
// alto em qualquer hardware; GTX 750 segue piso, não teto.
export const TETO_SOMBRA_MAX = Object.freeze({
  drawCalls: 1_000_000,
  triangulos: 1_000_000_000,
});

// Número não-NaN entra na curva e o clamp de cada campo satura:
// Infinity valia o padrão (caixa 140, mapa 1024, opacidade 0,
// cobertura total) enquanto 1e308 já saturava no teto —
// descontinuidade exatamente no limite, mesma régua do som da
// água/reflexo. NaN/não-número segue o padrão declarado.
const finito = (v, padrao) => (typeof v === 'number' && !Number.isNaN(v) ? v : padrao);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export function configSombra(opcoes = {}) {
  // Config não-objeto (null de save/URL) lançava TypeError opaco no
  // construtor do adaptador; fora do contrato vale o padrão inteiro.
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  // Getter hostil em qualquer campo derrubava a config inteira,
  // apagando os campos sãos ao lado: régua única do núcleo do céu,
  // campo ilegível vale o padrão declarado dele.
  const campo = (chave) => campoOpcoesCeu(opcoes, chave, CONFIG_SOMBRA_PADRAO[chave]);
  const tamanhoCaixa = clamp(finito(campo('tamanhoCaixa'), CONFIG_SOMBRA_PADRAO.tamanhoCaixa), 40, 400);
  const mapaBruto = clamp(finito(campo('mapa'), CONFIG_SOMBRA_PADRAO.mapa), 256, 4096);
  const mapa = 2 ** Math.round(Math.log2(mapaBruto)); // potência de 2
  const distanciaLuz = clamp(finito(campo('distanciaLuz'), CONFIG_SOMBRA_PADRAO.distanciaLuz), 50, 600);
  const perto = clamp(finito(campo('perto'), CONFIG_SOMBRA_PADRAO.perto), 0.1, distanciaLuz - 1);
  const longe = clamp(finito(campo('longe'), CONFIG_SOMBRA_PADRAO.longe), distanciaLuz + tamanhoCaixa, 1500);
  return Object.freeze({
    tamanhoCaixa,
    mapa,
    distanciaLuz,
    perto,
    longe,
    // Bias fora de ±0,01 é acne ou peter-panning garantido, não ajuste.
    bias: clamp(finito(campo('bias'), CONFIG_SOMBRA_PADRAO.bias), -0.01, 0.01),
    normalBias: clamp(finito(campo('normalBias'), CONFIG_SOMBRA_PADRAO.normalBias), 0, 1),
    meiaCaixa: tamanhoCaixa / 2,
    texel: tamanhoCaixa / mapa, // metros por texel no chão
  });
}

// Teto de sanidade de coordenada (mesmo das redes viária/pedonal):
// posição finita absurda (1e308) transbordava o snap em texel e o
// centro da caixa nascia Infinity/NaN, envenenando luz/target.
const COORD_MAX_M = 50000;
const coordenadaValida = (v) => Number.isFinite(v) && Math.abs(v) <= COORD_MAX_M;
// Fotografia única e protegida do vetor: índice hostil derrubava
// base/âncora/medição/decisão inteiras com o erro cru, proxy
// revogado lançava até no Array.isArray e getter mutante validava
// um vetor e usava outro (sol trocado, âncora além do teto de
// coordenada). Acesso por índice, não every(): every pula buraco
// de array esparso e [0,,1] passava como vetor válido — base da
// luz NaN e decisão de redesenho falsa p/ sempre (mapa velho
// reaproveitado). Ilegível vale null; quem chama degrada declarado.
const fotoVetor3 = (v) => {
  try {
    if (!Array.isArray(v) || v.length !== 3) return null;
    return [v[0], v[1], v[2]];
  } catch { return null; }
};
const vetor3Valido = (foto, predicado) => foto !== null
  && predicado(foto[0]) && predicado(foto[1]) && predicado(foto[2]);

function normalizar(v, padrao = [0, 1, 0]) {
  // Componente ausente/não-numérico/não-finito invalida o vetor
  // inteiro: [1,0] passava no hypot (?? 0) e devolvia z=NaN na
  // divisão, base da luz NaN e decisão de redesenho sempre falsa
  // (mapa de sombra velho reaproveitado p/ sempre).
  const foto = fotoVetor3(v);
  if (!vetor3Valido(foto, Number.isFinite)) {
    return [...padrao];
  }
  // Escala pelo maior componente antes do hypot: [1e308,1e308,0]
  // transbordava a magnitude p/ Infinity e caía no padrão vertical,
  // trocando a direção do sol em vez de normalizá-la.
  const maior = Math.max(Math.abs(foto[0]), Math.abs(foto[1]), Math.abs(foto[2]));
  if (maior < 1e-9) return [...padrao];
  const escalado = foto.map((componente) => componente / maior);
  const m = Math.hypot(escalado[0], escalado[1], escalado[2]);
  return escalado.map((componente) => componente / m);
}
const cruz = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const ponto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Base ortonormal do espaço da luz: frente = -direcaoSol (da luz p/
// a cena), direita/cima completam. Sol quase a pino (meio-dia de
// dezembro em Salvador, elevação ~80°) troca o "cima" de referência
// p/ não degenerar.
export function baseLuz(direcaoSol) {
  const sol = normalizar(direcaoSol);
  const frente = [-sol[0], -sol[1], -sol[2]];
  const referencia = Math.abs(sol[1]) > 0.95 ? [0, 0, -1] : [0, 1, 0];
  const direita = normalizar(cruz(referencia, frente), [1, 0, 0]);
  const cima = cruz(frente, direita);
  return { sol, frente, direita, cima };
}

// Ancora o centro da caixa na grade de texels do espaço da luz:
// andando menos que 1 texel o centro NÃO se move (sem shimmer de
// borda); cruzando, salta múltiplos exatos de texel. y do jogador
// entra (Cidade Alta/Baixa têm ~60 m de diferença) mas quem ancora
// é a projeção no plano da luz, não o xz do mundo.
export function ancorarCaixa(posicao, direcaoSol, config = configSombra()) {
  // Config sempre pelo SSOT: campo derivado forjado ({texel:1e-308}
  // de save/config) passava no "finito > 0" e o snap transbordava
  // p/ centro NaN; {texel:1e308} ancorava tudo na origem. texel/
  // meiaCaixa derivam de tamanhoCaixa/mapa em configSombra, que é
  // idempotente sobre config já normalizada e dá defaults à crua
  // parcial/null em vez de texel undefined => centro NaN.
  config = configSombra(config);
  const { direita, cima, frente } = baseLuz(direcaoSol);
  // Coordenada fotografada uma vez e protegida: ilegível vale 0
  // declarado sem apagar as sãs ao lado; mutante não ancora além
  // do teto que a leitura conferida respeitava.
  const p = [0, 1, 2].map((i) => {
    try {
      const v = posicao?.[i];
      return coordenadaValida(v) ? v : 0;
    } catch { return 0; }
  });
  const u = ponto(p, direita);
  const v = ponto(p, cima);
  const w = ponto(p, frente);
  const uAnc = Math.round(u / config.texel) * config.texel;
  const vAnc = Math.round(v / config.texel) * config.texel;
  // w (ao longo da luz) também ancora: sem isso o centro desliza
  // contínuo nesse eixo e a decisão de redesenho nunca reaproveita
  // o mapa, mesmo o jogador parado no mesmo texel u/v.
  const wAnc = Math.round(w / config.texel) * config.texel;
  const centro = [0, 1, 2].map((i) =>
    direita[i] * uAnc + cima[i] * vAnc + frente[i] * wAnc);
  return {
    centro,
    texel: config.texel,
    deslocamentoSnap: Math.hypot(uAnc - u, vAnc - v),
  };
}

// Esfera (caster aproximado pela boundingSphere de mundo) dentro da
// caixa? É o teste que o passe de profundidade faz por frustum
// ortográfico — a medição usa o mesmo p/ estimar draw calls sem
// ligar nada. Profundidade: entre perto/longe a partir da luz
// posicionada em centro + sol*distanciaLuz.
export function esferaNaCaixaSombra(centroEsfera, raio, centroCaixa, direcaoSol, config = configSombra()) {
  // Config pelo SSOT, mas medição é fail-closed: derivado incoerente
  // com o normalizado ({meiaCaixa:1e308} ou NaN sobre config válida)
  // fazia mesh a 40 km contar como caster na caixa / aprovava tudo,
  // inflando o gate "medir antes de ligar" — reprova, não normaliza
  // calado. Campo de entrada absurdo segue o clamp de configSombra.
  const normalizada = configSombra(config);
  // Derivado ilegível (getter hostil) vale incoerente: reprova como
  // o forjado, sem lançar p/ a medição.
  const ILEGIVEL = Symbol('meiaCaixa-ilegivel');
  let temMeia = false;
  try { temMeia = Boolean(config) && typeof config === 'object' && 'meiaCaixa' in config; }
  catch { temMeia = true; }
  const meiaDeclarada = temMeia
    ? campoOpcoesCeu(config, 'meiaCaixa', ILEGIVEL) : undefined;
  if (meiaDeclarada !== undefined
    && meiaDeclarada !== normalizada.meiaCaixa) return false;
  config = normalizada;
  // Esfera quebrada não entra na medição: centro NaN (vértice NaN na
  // geometria => boundingSphere NaN) virava 0 e o mesh a quilômetros
  // contava como caster na caixa; raio absurdo/Infinity entrava
  // sempre. O renderer também não desenha esfera NaN (frustum
  // reprova), então excluir é o custo real — fail-closed, como o
  // teto de coordenada do ancorarCaixa.
  const fotoEsfera = fotoVetor3(centroEsfera);
  const fotoCaixa = fotoVetor3(centroCaixa);
  if (!vetor3Valido(fotoEsfera, coordenadaValida)
    || !vetor3Valido(fotoCaixa, coordenadaValida)) return false;
  if (!Number.isFinite(raio) || raio < 0 || raio > COORD_MAX_M) return false;
  const { direita, cima, frente } = baseLuz(direcaoSol);
  const d = [0, 1, 2].map((i) => fotoEsfera[i] - fotoCaixa[i]);
  const r = raio;
  if (Math.abs(ponto(d, direita)) > config.meiaCaixa + r) return false;
  if (Math.abs(ponto(d, cima)) > config.meiaCaixa + r) return false;
  // Ao longo da frente: 0 no centro da caixa; luz está a
  // -distanciaLuz. Caster atrás da luz ou além do far não desenha.
  const profundidade = ponto(d, frente) + config.distanciaLuz;
  return profundidade + r >= config.perto && profundidade - r <= config.longe;
}

// Precisa redesenhar o shadow map neste frame? Cidade estática +
// sol parado + jogador dentro do mesmo texel = sombra cacheável
// (shadowMap.autoUpdate=false + needsUpdate só aqui). Caster móvel
// na caixa (tráfego/jogador/barco) força redesenho — quem chama
// declara; sem declaração, assume estático e diz isso no motivo.
export function decidirAtualizacaoSombra(anterior, atual) {
  if (!anterior) return { redesenhar: true, motivos: ['primeira'] };
  // Estado fotografado campo a campo, uma vez: getter hostil em
  // centro/direcaoSol derrubava a decisão do frame e mutante
  // validava um centro e comparava outro. Ilegível = dados-invalidos.
  const foto = (e) => (e && typeof e === 'object' ? {
    centro: fotoVetor3(campoOpcoesCeu(e, 'centro', null)),
    direcaoSol: fotoVetor3(campoOpcoesCeu(e, 'direcaoSol', null)),
    castersMoveis: campoOpcoesCeu(e, 'castersMoveis', null),
    castersSujos: campoOpcoesCeu(e, 'castersSujos', null),
    chaveConfig: campoOpcoesCeu(e, 'chaveConfig', null),
  } : null);
  anterior = foto(anterior);
  atual = foto(atual);
  const valido = (e) => vetor3Valido(e?.centro, coordenadaValida)
    && vetor3Valido(e?.direcaoSol, Number.isFinite);
  if (!valido(anterior) || !valido(atual)) {
    return { redesenhar: true, motivos: ['dados-invalidos'] };
  }
  const motivos = [];
  // Booleano estrito: 'false' truthy forçava redesenho todo frame.
  if (atual.castersMoveis === true) motivos.push('casters-moveis');
  if (atual.castersSujos === true) motivos.push('casters-sujos'); // setor carregou/saiu
  const dCentro = Math.hypot(
    atual.centro[0] - anterior.centro[0],
    atual.centro[1] - anterior.centro[1],
    atual.centro[2] - anterior.centro[2]);
  if (dCentro > 1e-6) motivos.push('caixa-moveu');
  const cosSol = clamp(ponto(normalizar(atual.direcaoSol), normalizar(anterior.direcaoSol)), -1, 1);
  if (Math.acos(cosSol) > 0.004) motivos.push('sol-moveu'); // ~0,23°
  if (atual.chaveConfig !== anterior.chaveConfig) motivos.push('config-mudou');
  return { redesenhar: motivos.length > 0, motivos };
}

export function chaveConfigSombra(config) {
  // Null/malformada: chave da config padrão normalizada, sem lançar
  // (a decisão de redesenho compara chaves; lançar derrubava o frame).
  const c = configSombra(config);
  // bias/normalBias entram: mudam o passe de profundidade, e sem
  // eles na chave a decisão reaproveitava o mapa velho após a troca.
  return [c.tamanhoCaixa, c.mapa, c.distanciaLuz, c.perto, c.longe,
    c.bias, c.normalBias].join('|');
}

// Veredito da medição (medirCasters do adaptador) contra o teto.
// Recomendação é p/ a integração decidir com número na mão — este
// núcleo não liga nem desliga nada sozinho.
export function avaliarOrcamentoSombra(medicao, tetoBruto = TETO_SOMBRA_PADRAO) {
  // Teto inválido/não-positivo volta ao padrão declarado: teto 0 ou
  // negativo reprovava tudo com fração Infinity, sem dizer o porquê.
  // Teto/medição fotografados uma vez: getter hostil derrubava o
  // gate e mutante validava uma contagem e comparava outra.
  const campoTeto = (chave) => campoOpcoesCeu(tetoBruto ?? {}, chave, null);
  const tetoDraw = campoTeto('drawCalls');
  const tetoTri = campoTeto('triangulos');
  // Teto é contagem: fração/subnormal não é teto declarado (fração
  // de draw call aprovava zero medido com fracao Infinity no JSON)
  // e acima do domínio físico vale o padrão, como o ilegível.
  const tetoValido = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
  const teto = {
    drawCalls: tetoValido(tetoDraw, TETO_SOMBRA_MAX.drawCalls)
      ? tetoDraw : TETO_SOMBRA_PADRAO.drawCalls,
    triangulos: tetoValido(tetoTri, TETO_SOMBRA_MAX.triangulos)
      ? tetoTri : TETO_SOMBRA_PADRAO.triangulos,
  };
  // Medição ausente/malformada NÃO é medição zero: finito(...,0)
  // fazia null/NaN/Infinity/negativo/fração/coagido recomendar
  // 'ligar' — fail-open justamente no gate "medir antes de ligar"
  // (medição real do adaptador pode vir NaN se count/geometria
  // estiver malformado). Contagem válida = inteiro >= 0 nos dois
  // campos; sem isso o veredito é medir, nunca ligar.
  const contagemValida = (v) => Number.isInteger(v) && v >= 0;
  const drawBruto = campoOpcoesCeu(medicao ?? {}, 'drawCallsEstimadas', null);
  const triBruto = campoOpcoesCeu(medicao ?? {}, 'triangulosEstimados', null);
  const drawCalls = contagemValida(drawBruto) ? drawBruto : null;
  const triangulos = contagemValida(triBruto) ? triBruto : null;
  if (drawCalls === null || triangulos === null) {
    return {
      dentroDoTeto: false,
      excedeu: ['medicao-invalida'],
      recomendacao: 'medir-antes-de-ligar',
      drawCalls,
      triangulos,
      teto: { ...teto },
      fracaoDrawCalls: drawCalls === null ? null : drawCalls / teto.drawCalls,
      fracaoTriangulos: triangulos === null ? null : triangulos / teto.triangulos,
    };
  }
  const excedeu = [];
  if (drawCalls > teto.drawCalls) excedeu.push('draw-calls');
  if (triangulos > teto.triangulos) excedeu.push('triangulos');
  let recomendacao = 'ligar';
  if (excedeu.includes('draw-calls') && excedeu.includes('triangulos')) {
    recomendacao = 'filtrar-casters-e-reduzir-caixa';
  } else if (excedeu.includes('draw-calls')) {
    recomendacao = 'filtrar-casters'; // instancing/merge ou castShadow seletivo
  } else if (excedeu.includes('triangulos')) {
    recomendacao = 'reduzir-caixa-ou-geometria-sombra';
  }
  return {
    dentroDoTeto: excedeu.length === 0,
    excedeu,
    recomendacao,
    drawCalls,
    triangulos,
    teto: { ...teto },
    fracaoDrawCalls: teto.drawCalls > 0 ? drawCalls / teto.drawCalls : Infinity,
    fracaoTriangulos: teto.triangulos > 0 ? triangulos / teto.triangulos : Infinity,
  };
}

// Sombras falsas (contato de prop + pegada de prédio do visualLife)
// continuam como oclusão de base; onde a real cobre, a opacidade
// cai p/ não somar dois escuros. Fora da caixa a falsa segue cheia
// — por isso o fator é função da cobertura, não troca seca.
export function opacidadeSombraFalsa(opacidadeBase, opcoes = {}) {
  if (!opcoes || typeof opcoes !== 'object') opcoes = {};
  const sombraRealAtiva = campoOpcoesCeu(opcoes, 'sombraRealAtiva', false);
  const cobertura = campoOpcoesCeu(opcoes, 'cobertura', 1);
  const base = clamp(finito(opacidadeBase, 0), 0, 1);
  if (sombraRealAtiva !== true) return base; // 'false' não apaga a falsa
  const c = clamp(finito(cobertura, 1), 0, 1);
  const fator = 1 - 0.6 * c; // cobertura total => 40% da falsa
  return base * fator;
}
