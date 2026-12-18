// Envelope de colisao do carro dirigivel (prep-14, fatia A): matematica
// pura, sem Three/Rapier/DOM. Substitui o contato antigo do adaptador
// (ponto central contra AABB encolhida 0,3 m + circulo de raio
// comprimento*0,82 contra carros de IA), que deixava frente/traseira
// penetrarem visualmente, parava o carro em qualquer raspagem e acusava
// "batida" entre carros lado a lado sem contato visual.
//
// Forma: retangulo orientado (OBB) em XZ centrado na posicao do carro,
// frente = (sin(heading), cos(heading)) — mesma convencao do
// veiculoCore — com semi-extensoes comprimento/2 e largura/2 das
// dimensoes reais do asset, menos um inset de tolerancia por
// semi-extensao (perdoa espelho sem penetracao visivel; constante
// nomeada, ajuste de feel sem tocar a matematica). Altura (Y) continua
// sendo filtro do adaptador, como antes.
//
// Resolucao pos-passo (o passoVeiculo provado nao muda): empurra para
// fora ao longo da normal (MTV), remove a componente normal da
// velocidade e reprojeta no heading (deslizamento, sem ricochete nem
// giro induzido); aproximacao normal acima do limiar e impacto
// (velocidade zera, comportamento anterior preservado p/ batida
// frontal), abaixo e raspagem com atrito multiplicativo enquanto dura
// o contato. Quem ja nasceu sobreposto nao e tratado aqui: o adaptador
// so resolve contato novo ou cuja profundidade aumentou (ver
// veiculoDirigivel.js), senao save/streaming sobre o carro trava o
// jogador.

export const PARAMETROS_COLISAO_VEICULO = Object.freeze({
  insetM: 0.05,             // m por semi-extensao do envelope
  limiarImpactoMS: 2.5,     // m/s de aproximacao normal: acima impacto, abaixo raspagem
  // 1/s multiplicativo enquanto desliza. A prep-14 sugeria 2,5/s, mas
  // isso torna o proprio caso de aceite 2 impossivel (8 m/s raspando
  // por 1 s cairia a <1,3 m/s; o aceite pede >4 m/s): 0,6/s custa
  // raspagem sem matar o deslizamento. Constante de feel, ajustar no PC.
  atritoRaspagemPorS: 0.6,
  margemSaidaM: 0.001,      // m alem da profundidade ao empurrar p/ fora
  passoMaxSubpassoM: 0.25,  // m por subpasso anti-tunel do adaptador
  subpassosMax: 4,
});

import { VEICULO_LIMITES } from './veiculoCore.js';

const finito = (v, padrao) => (Number.isFinite(v) ? v : padrao);
// Tetos de sanidade (finito nao basta), reusando a SSOT do veiculoCore:
// dimensao/coordenada absurdas do dado geravam envelope de 1e308 m e
// bounds de obstaculo gigante gerava profundidade de 1e9 m — o resolver
// teleportava o carro p/ fora do mundo. Obstaculo real e predio do
// slice (dezenas de metros); 2 km de extensao ja e dado corrompido.
const EXTENSAO_OBSTACULO_MAX_M = 2000;
const PROFUNDIDADE_MAX_M = 100; // MTV real <= raio do envelope (+ nasceu dentro)
function exigirDimensoes(nome, comprimento, largura) {
  if (!Number.isFinite(comprimento) || !(comprimento > 0)
    || comprimento > VEICULO_LIMITES.dimensaoMaxM
    || !Number.isFinite(largura) || !(largura > 0)
    || largura > VEICULO_LIMITES.dimensaoMaxM)
    throw new Error(`${nome} exige comprimento/largura do asset (sem default)`);
}
// Bounds de obstaculo dentro do mundo e com extensao de predio.
function boundsValidos(lo, hi) {
  if (![lo?.[0], lo?.[1], lo?.[2], hi?.[0], hi?.[1], hi?.[2]]
    .every(Number.isFinite)) return false;
  if (!(hi[0] > lo[0]) || !(hi[2] > lo[2])) return false;
  return Math.abs(lo[0]) <= VEICULO_LIMITES.coordMaxM
    && Math.abs(hi[0]) <= VEICULO_LIMITES.coordMaxM
    && Math.abs(lo[2]) <= VEICULO_LIMITES.coordMaxM
    && Math.abs(hi[2]) <= VEICULO_LIMITES.coordMaxM
    && Math.abs(lo[1]) <= VEICULO_LIMITES.alturaMaxM
    && Math.abs(hi[1]) <= VEICULO_LIMITES.alturaMaxM
    && hi[0] - lo[0] <= EXTENSAO_OBSTACULO_MAX_M
    && hi[2] - lo[2] <= EXTENSAO_OBSTACULO_MAX_M;
}
// Parametros de colisao invalidos (NaN/negativo) caem no padrao
// declarado em vez de empurrar a posicao p/ NaN.
function parametrosValidos(parametros) {
  const bruto = { ...PARAMETROS_COLISAO_VEICULO, ...(parametros ?? {}) };
  const faixa = (chave, lo, hi) => Math.min(hi,
    Math.max(lo, finito(bruto[chave], PARAMETROS_COLISAO_VEICULO[chave])));
  return { ...bruto,
    insetM: faixa('insetM', 0, 1), limiarImpactoMS: faixa('limiarImpactoMS', 0, 100),
    atritoRaspagemPorS: faixa('atritoRaspagemPorS', 0, 100),
    margemSaidaM: faixa('margemSaidaM', 0, 1),
    passoMaxSubpassoM: faixa('passoMaxSubpassoM', 0.01, 10),
    subpassosMax: Math.round(faixa('subpassosMax', 1, 64)) };
}
// Só a direção da normal importa: escalar pelo maior componente antes
// do hypot. Sem isso, [1.5e308, 1.5e308] transbordava a norma p/
// Infinity e o resolver aceitava o contato, mas empurrava 0 m e lia
// velocidade normal 0 (impacto virava raspagem); normal ínfima com
// direção válida também era descartada pela magnitude crua.
const normalUnitaria = (normal) => {
  if (!Array.isArray(normal)) return null;
  const [x, z] = normal;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const escala = Math.max(Math.abs(x), Math.abs(z));
  if (!(escala > 0)) return null;
  const sx = x / escala, sz = z / escala;
  const norma = Math.hypot(sx, sz);
  return [sx / norma, sz / norma];
};
const contatoValido = (c) => c && Number.isFinite(c.profundidade)
  && c.profundidade > 0 && c.profundidade <= PROFUNDIDADE_MAX_M
  && normalUnitaria(c.normal) !== null;

// Envelope normalizado: centro, eixos unitarios e semi-extensoes ja com
// inset. heading 0 = frente +Z, lateral +X.
export function criarEnvelope(opcoes = {}) {
  const { x, z, heading = 0, comprimento, largura,
    inset: insetBruto = PARAMETROS_COLISAO_VEICULO.insetM } = opcoes ?? {};
  let inset = insetBruto;
  exigirDimensoes('criarEnvelope', comprimento, largura);
  if (![x, z, heading].every(Number.isFinite)
    || Math.abs(x) > VEICULO_LIMITES.coordMaxM
    || Math.abs(z) > VEICULO_LIMITES.coordMaxM)
    throw new Error('criarEnvelope exige x/z/heading finitos');
  inset = Number.isFinite(inset) && inset >= 0
    ? inset : PARAMETROS_COLISAO_VEICULO.insetM;
  const semiComprimento = Math.max(0, comprimento / 2 - inset);
  const semiLargura = Math.max(0, largura / 2 - inset);
  return {
    x, z, heading, comprimento, largura, inset,
    semiComprimento, semiLargura,
    frente: [Math.sin(heading), Math.cos(heading)],
    lado: [Math.cos(heading), -Math.sin(heading)],
    raio: Math.hypot(semiComprimento, semiLargura),
  };
}

// Envelope valido: mesma regua do SAT (colisaoObbObb) e dos cantos —
// envelope invalido nao e colisao nem tem canto provado (antes
// cantosEnvelope(null) lancava e frente NaN devolvia canto NaN).
const envelopeValido = (e) => e && [e.x, e.z, e.semiComprimento, e.semiLargura,
  e.frente?.[0], e.frente?.[1], e.lado?.[0], e.lado?.[1]]
  .every(Number.isFinite) && e.semiComprimento >= 0 && e.semiLargura >= 0
  && e.semiComprimento <= EXTENSAO_OBSTACULO_MAX_M / 2
  && e.semiLargura <= EXTENSAO_OBSTACULO_MAX_M / 2
  && Math.abs(e.x) <= VEICULO_LIMITES.coordMaxM
  && Math.abs(e.z) <= VEICULO_LIMITES.coordMaxM;

export function cantosEnvelope(env) {
  if (!envelopeValido(env)) return [];
  const cantos = [];
  for (const sf of [1, -1]) for (const sl of [1, -1])
    cantos.push([
      env.x + env.frente[0] * sf * env.semiComprimento + env.lado[0] * sl * env.semiLargura,
      env.z + env.frente[1] * sf * env.semiComprimento + env.lado[1] * sl * env.semiLargura,
    ]);
  return cantos;
}

// SAT 2D entre dois envelopes. Normal sempre orientada para fora do
// outro retangulo, em direcao a envA (o carro do jogador); profundidade
// = menor sobreposicao entre os eixos candidatos (MTV). Toque exato
// (sobreposicao 0) nao e colisao. Centros coincidentes no eixo minimo:
// sinal deterministico (+eixo); o adaptador trata nasceu-sobreposto.
export function colisaoObbObb(envA, envB) {
  // Envelope invalido nao e colisao: sem isto o SAT devolvia
  // {profundidade: Infinity, normal: null} e o resolver empurrava
  // a posicao p/ NaN (carro IA com direction NaN fazia isso).
  if (!envelopeValido(envA) || !envelopeValido(envB)) return null;
  const d = [envA.x - envB.x, envA.z - envB.z];
  let menor = Infinity, normal = null;
  for (const eixo of [envA.frente, envA.lado, envB.frente, envB.lado]) {
    const proj = d[0] * eixo[0] + d[1] * eixo[1];
    const raioA = Math.abs(envA.frente[0] * eixo[0] + envA.frente[1] * eixo[1]) * envA.semiComprimento
      + Math.abs(envA.lado[0] * eixo[0] + envA.lado[1] * eixo[1]) * envA.semiLargura;
    const raioB = Math.abs(envB.frente[0] * eixo[0] + envB.frente[1] * eixo[1]) * envB.semiComprimento
      + Math.abs(envB.lado[0] * eixo[0] + envB.lado[1] * eixo[1]) * envB.semiLargura;
    const sobreposicao = raioA + raioB - Math.abs(proj);
    if (!Number.isFinite(sobreposicao) || sobreposicao <= 0) return null;
    if (sobreposicao < menor) {
      menor = sobreposicao;
      const sinal = proj < 0 ? -1 : 1;
      normal = [eixo[0] * sinal, eixo[1] * sinal];
    }
  }
  return { profundidade: menor, normal };
}

// AABB do obstaculo (bounds [[lo],[hi]], so XZ) como envelope de
// heading 0 sem inset: frente +Z = comprimento em Z, lado +X = largura
// em X. Broadphase e filtro de Y sao do adaptador.
export function colisaoObbAabb(env, bounds) {
  // Bounds nao-lista (objeto/numero do dado quebrado) lancava na
  // desestruturacao; sem lista nao ha volume colidivel provado.
  if (!Array.isArray(bounds)) return null;
  const [lo, hi] = bounds;
  if (!boundsValidos(lo, hi)) return null; // degenerado/absurdo nao e volume
  const semiComprimento = (hi[2] - lo[2]) / 2, semiLargura = (hi[0] - lo[0]) / 2;
  const outro = { x: (lo[0] + hi[0]) / 2, z: (lo[2] + hi[2]) / 2,
    semiComprimento, semiLargura, frente: [0, 1], lado: [1, 0] };
  return colisaoObbObb(env, outro);
}

// Resolve um contato ja detectado: empurra pos p/ fora e decide
// impacto x raspagem pela componente normal da velocidade vetorial
// (headingVec * velocidade escalar). Heading nunca muda por colisao.
// Sem colisao (null) devolve tipo 'livre' sem tocar pos/velocidade.
export function resolverDeslizamento(opcoes = {}) {
  const { pos, heading, colisao, dt = 0 } = opcoes ?? {};
  let { velocidade, parametros = PARAMETROS_COLISAO_VEICULO } = opcoes ?? {};
  parametros = parametrosValidos(parametros);
  velocidade = finito(velocidade, 0);
  if (!contatoValido(colisao) || !Number.isFinite(pos?.x)
    || !Number.isFinite(pos?.z) || !Number.isFinite(heading))
    return { pos: { ...pos }, velocidade, tipo: 'livre', velocidadeNormal: 0 };
  const [nx, nz] = normalUnitaria(colisao.normal);
  const saida = colisao.profundidade + parametros.margemSaidaM;
  const novaPos = { x: pos.x + nx * saida, z: pos.z + nz * saida };
  const frente = [Math.sin(heading), Math.cos(heading)];
  const vx = frente[0] * velocidade, vz = frente[1] * velocidade;
  const velocidadeNormal = vx * nx + vz * nz; // <0 = aproximando
  if (velocidadeNormal < -parametros.limiarImpactoMS)
    return { pos: novaPos, velocidade: 0, tipo: 'impacto', velocidadeNormal };
  // Raspagem: desliza ao longo da parede preservando a componente
  // tangencial da velocidade (a escalar nova e a que reproduz essa
  // componente no heading; reprojetar o vetor tangencial no heading
  // perderia cos^2 do angulo a cada passo e mataria o deslizamento em
  // <1 s). Perto de frontal (|frente.tangente| pequeno) cai p/ a
  // reprojecao simples: encostar devagar de frente para o carro.
  const tangente = [-nz, nx];
  const frenteTangente = frente[0] * tangente[0] + frente[1] * tangente[1];
  let novaVelocidade;
  if (Math.abs(frenteTangente) > 0.2) {
    novaVelocidade = (vx * tangente[0] + vz * tangente[1]) / frenteTangente;
  } else {
    let tx = vx, tz = vz;
    if (velocidadeNormal < 0) { tx -= velocidadeNormal * nx; tz -= velocidadeNormal * nz; }
    novaVelocidade = tx * frente[0] + tz * frente[1];
  }
  const atrito = Math.max(0, 1 - parametros.atritoRaspagemPorS
    * Math.min(0.25, Math.max(0, finito(dt, 0))));
  novaVelocidade *= atrito;
  return { pos: novaPos, velocidade: novaVelocidade, tipo: 'deslizou', velocidadeNormal };
}

// Indice de obstaculos p/ broadphase: centro/raio pre-calculados uma
// vez por lista (o adaptador recacheia quando a referencia de
// config.obstacles muda — streaming pode trocar a lista). Bounds
// degenerado/ausente nao entra (nao e volume colidivel).
export function indexarObstaculos(obstacles) {
  const indice = [];
  // Nao-lista (objeto/string do dado quebrado) lancava no forEach e
  // derrubava update/restore; sem lista nao ha obstaculo provado.
  if (!Array.isArray(obstacles)) return indice;
  obstacles.forEach((obstacle, i) => {
    const bounds = obstacle?.bounds;
    if (!Array.isArray(bounds)) return;
    const [lo, hi] = bounds;
    // Bounds malformado/nao-finito/absurdo nao entra no indice (antes
    // lancava TypeError ou gerava profundidade que teleportava o carro).
    if (!boundsValidos(lo, hi)) return;
    indice.push({ id: `obstaculo:${i}`, bounds, lo, hi,
      cx: (lo[0] + hi[0]) / 2, cz: (lo[2] + hi[2]) / 2,
      raio: Math.hypot(hi[0] - lo[0], hi[2] - lo[2]) / 2 });
  });
  return indice;
}

// Identidade do carro de IA no passo (SSOT): sem id, o indice e a
// identidade — a mesma derivacao vale p/ a chave do contato aqui e
// p/ o edge-trigger da batida recebida no adaptador. Derivar de novo
// la (String(car.id)) fazia o contato 'carro-ia:sem-id:0' nunca casar
// com 'undefined' e a batida de carro sem id nunca disparava.
export function identidadeCarroIA(car, indice) {
  return car?.id ?? `sem-id:${indice}`;
}

// Todos os contatos do envelope do jogador numa posicao:
// {id:{profundidade,normal,tipo:'obstaculo'|'carro-ia'}}. Broadphase
// por distancia centro-centro antes do SAT. Y: obstaculo so colide se
// a faixa vertical alcanca o carro; carro de IA com |deltaY|<2 m
// (ponte/escarpa nao bate), como no contato antigo. Carros de IA tem
// as mesmas dimensoes do dirigivel (mesmo asset) e heading de
// direction (atan2, mesma convencao).
export function contatosEnvelope(opcoes = {}) {
  const { x, y, z, heading, comprimento, largura, altura,
    obstaculosIndexados = [], carrosIA = [],
    inset = PARAMETROS_COLISAO_VEICULO.insetM } = opcoes ?? {};
  if (![x, y, z, heading].every(Number.isFinite)
    || Math.abs(x) > VEICULO_LIMITES.coordMaxM
    || Math.abs(z) > VEICULO_LIMITES.coordMaxM
    || Math.abs(y) > VEICULO_LIMITES.alturaMaxM
    || !(altura > 0) || altura > VEICULO_LIMITES.dimensaoMaxM) return {};
  const env = criarEnvelope({ x, z, heading, comprimento, largura, inset });
  const contatos = {};
  // Lista nao-array (simulation.cars quebrado) lancava no for..of e
  // derrubava o quadro; sem lista nao ha contato provado (mesma
  // regua do detector de batida/indexarObstaculos).
  for (const o of Array.isArray(obstaculosIndexados) ? obstaculosIndexados : []) {
    if (![o?.cx, o?.cz, o?.raio, o?.lo?.[1], o?.hi?.[1]]
      .every(Number.isFinite)) continue;
    const dx = o.cx - x, dz = o.cz - z, limite = env.raio + o.raio;
    if (dx * dx + dz * dz >= limite * limite) continue;
    if (!(y < o.hi[1] && y + altura > o.lo[1])) continue;
    const c = colisaoObbAabb(env, o.bounds);
    if (c) contatos[o.id] = { ...c, tipo: 'obstaculo' };
  }
  for (const [indice, car] of (Array.isArray(carrosIA) ? carrosIA : []).entries()) {
    // Carro IA sem posicao finita nao colide (antes lancava ou gerava
    // contato de profundidade infinita com normal null).
    if (![car?.p?.[0], car?.p?.[1], car?.p?.[2]].every(Number.isFinite)
      || Math.abs(car.p[0]) > VEICULO_LIMITES.coordMaxM
      || Math.abs(car.p[2]) > VEICULO_LIMITES.coordMaxM) continue;
    if (Math.abs(car.p[1] - y) >= 2) continue;
    const dx = car.p[0] - x, dz = car.p[2] - z, limite = env.raio * 2;
    if (dx * dx + dz * dz >= limite * limite) continue;
    const dirOk = Array.isArray(car.direction)
      && Number.isFinite(car.direction[0]) && Number.isFinite(car.direction[2])
      && Math.hypot(car.direction[0], car.direction[2]) > 1e-9;
    const headingIA = dirOk
      ? Math.atan2(car.direction[0], car.direction[2]) : heading;
    const outro = criarEnvelope({ x: car.p[0], z: car.p[2], heading: headingIA,
      comprimento, largura, inset });
    const c = colisaoObbObb(env, outro);
    // Sem id, o indice e a identidade do passo (mesma regra do
    // detector de batida): id undefined compartilhado fundia carros
    // distintos num contato so e o mais profundo era mascarado
    // pelo ultimo da lista.
    if (c) contatos[`carro-ia:${identidadeCarroIA(car, indice)}`] =
      { ...c, tipo: 'carro-ia' };
  }
  return contatos;
}

// Resolucao de todos os contatos de um (sub)passo. contatosEm(pos) e o
// callback do adaptador: {id:{profundidade,normal,tipo}} na posicao
// dada (broadphase + SAT + filtro Y vivem la). contatosAntes = mesmo
// mapa na posicao anterior ao passo, com os obstaculos/carros atuais.
//
// Nasceu sobreposto (spawn/save/streaming/carro de IA que entrou no
// envelope do jogador parado): contato que ja existia antes e cuja
// profundidade nao aumentou mais de 0,01 m NAO bloqueia nem empurra —
// deixa sair dirigindo; com profundidade <0,3 m e carro em movimento,
// empurra p/ fora p/ concluir a saida. Jogador parado nunca e empurrado
// (batida recebida e evento de camera do adaptador, nao empurrao).
// Contato novo ou aprofundando resolve contra o de maior profundidade,
// iterando no maximo 2x (canto de duas paredes sem jitter infinito).
export function resolverContatosEnvelope(opcoes = {}) {
  const { pos, heading, velocidade, dt = 0, contatosEm } = opcoes ?? {};
  let { contatosAntes = {}, parametros = PARAMETROS_COLISAO_VEICULO } = opcoes ?? {};
  parametros = parametrosValidos(parametros);
  // Contato invalido vindo do callback nao empurra nem bloqueia.
  const contatosValidos = (m) => Object.fromEntries(
    Object.entries(m ?? {}).filter(([, c]) => contatoValido(c)));
  const contatosEmValidos = (p) => contatosValidos(
    typeof contatosEm === 'function' ? contatosEm(p) : null);
  contatosAntes = contatosValidos(contatosAntes);
  const contatosIniciais = contatosEmValidos(pos);
  let atual = { ...pos }, vel = finito(velocidade, 0), tipo = 'livre';
  let contatoId = null, tipoContato = null, profundidade = 0, normal = null;
  for (const c of Object.values(contatosIniciais))
    if (c.profundidade > profundidade) { profundidade = c.profundidade; normal = c.normal; }
  let contatos = contatosIniciais;
  for (let iteracao = 0; iteracao < 2; iteracao++) {
    let alvoId = null, alvo = null;
    for (const [id, c] of Object.entries(contatos)) {
      const antes = contatosAntes[id];
      if (antes && c.profundidade <= antes.profundidade + 0.01) continue;
      if (!alvo || c.profundidade > alvo.profundidade) { alvoId = id; alvo = c; }
    }
    if (!alvo) break;
    const r = resolverDeslizamento({ pos: atual, heading, velocidade: vel, colisao: alvo, dt, parametros });
    atual = r.pos; vel = r.velocidade;
    if (tipo !== 'impacto') tipo = r.tipo;
    if (!contatoId) { contatoId = alvoId; tipoContato = alvo.tipo ?? null; }
    contatos = contatosEmValidos(atual);
  }
  if (tipo === 'livre' && Object.keys(contatos).length) {
    tipo = 'escapando';
    const [id, c] = Object.entries(contatos)
      .sort((a, b) => b[1].profundidade - a[1].profundidade)[0];
    contatoId = id; tipoContato = c.tipo ?? null;
    if (c.profundidade < 0.3 && Math.abs(vel) > 0) {
      const saida = c.profundidade + parametros.margemSaidaM;
      const [nx, nz] = normalUnitaria(c.normal);
      atual = { x: atual.x + nx * saida, z: atual.z + nz * saida };
      contatos = contatosEmValidos(atual);
    }
  }
  return { pos: atual, velocidade: vel, tipo, contatoId, tipoContato,
    profundidade, normal, contatosIniciais, contatosDepois: contatos };
}

// Subpassos anti-tunel do adaptador: a 28 m/s e dt=1/60 sao 2 subpassos
// de ~0,23 m; parede fina de 0,3 m nao e atravessada.
export function subpassosColisao(velocidade, dt,
  parametros = PARAMETROS_COLISAO_VEICULO) {
  parametros = parametrosValidos(parametros);
  if (!Number.isFinite(dt) || !(dt > 0) || !Number.isFinite(velocidade)) return 1;
  const n = Math.ceil(Math.abs(velocidade) * dt / parametros.passoMaxSubpassoM);
  return Math.max(1, Math.min(parametros.subpassosMax, n));
}
