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
// Leitura protegida campo a campo, uma unica vez por campo — mesma
// regua dos nucleos irmaos de camera: getter hostil em opcoes/
// parametros/posicao/contato derrubava o passo de colisao inteiro,
// e getter mutante validava um valor e resolvia com outro. Campo
// ilegivel vale ausente (padrao/sem contato provado, declarado).
const ler = (obj, campo) => {
  try { return obj?.[campo]; } catch { return undefined; }
};
// Array.isArray cru lanca em proxy revogado: bounds/normal/lista/
// direcao revogados derrubavam a colisao em vez do sem-contato/
// ausente declarado — mesma regua dos nucleos de camera.
const ehArray = (v) => {
  try { return Array.isArray(v); } catch { return false; }
};
// Tetos de sanidade (finito nao basta), reusando a SSOT do veiculoCore:
// dimensao/coordenada absurdas do dado geravam envelope de 1e308 m e
// bounds de obstaculo gigante gerava profundidade de 1e9 m — o resolver
// teleportava o carro p/ fora do mundo. Obstaculo real e predio do
// slice (dezenas de metros); 2 km de extensao ja e dado corrompido.
const EXTENSAO_OBSTACULO_MAX_M = 2000;
// Teto de contagem das listas (obstaculos/carros IA): lista esparsa
// com length de dezenas de milhoes (dado corrompido/hostil) travava
// indexar/contatos fotografando buraco — contatos roda por subpasso.
// 1 milhao e folga de sobra p/ cidade maior escalando por setores
// em qualquer tier (GTX 750 e piso, nao teto); a leitura para no
// teto e o sao dentro dele segue exato, mesma regua das ondas.
export const LISTA_COLISAO_MAX = 1_000_000;
// MTV maximo do produtor: centro do carro no meio do maior
// obstaculo aceito (semi-extensao EXTENSAO/2) soma a semi-extensao
// do maior envelope (dimensaoMaxM/2). O teto antigo de 100 m
// classificava esse contato real (predio grande, nasceu dentro,
// profundidade ~1001 m emitida por contatosEnvelope) como invalido
// e o resolver descartava: tipo 'livre' dentro do predio.
const PROFUNDIDADE_MAX_M = EXTENSAO_OBSTACULO_MAX_M / 2
  + VEICULO_LIMITES.dimensaoMaxM / 2;
function exigirDimensoes(nome, comprimento, largura) {
  if (!Number.isFinite(comprimento) || !(comprimento > 0)
    || comprimento > VEICULO_LIMITES.dimensaoMaxM
    || !Number.isFinite(largura) || !(largura > 0)
    || largura > VEICULO_LIMITES.dimensaoMaxM)
    throw new Error(`${nome} exige comprimento/largura do asset (sem default)`);
}
// Bounds de obstaculo dentro do mundo e com extensao de predio.
// Fotografia uma unica vez: o bounds validado e o bounds usado.
function fotografiaBounds(bounds) {
  if (!ehArray(bounds)) return null;
  const loBruto = ler(bounds, 0), hiBruto = ler(bounds, 1);
  const lo = [ler(loBruto, 0), ler(loBruto, 1), ler(loBruto, 2)];
  const hi = [ler(hiBruto, 0), ler(hiBruto, 1), ler(hiBruto, 2)];
  if (![...lo, ...hi].every(Number.isFinite)) return null;
  if (!(hi[0] > lo[0]) || !(hi[2] > lo[2])) return null;
  const valido = Math.abs(lo[0]) <= VEICULO_LIMITES.coordMaxM
    && Math.abs(hi[0]) <= VEICULO_LIMITES.coordMaxM
    && Math.abs(lo[2]) <= VEICULO_LIMITES.coordMaxM
    && Math.abs(hi[2]) <= VEICULO_LIMITES.coordMaxM
    && Math.abs(lo[1]) <= VEICULO_LIMITES.alturaMaxM
    && Math.abs(hi[1]) <= VEICULO_LIMITES.alturaMaxM
    && hi[0] - lo[0] <= EXTENSAO_OBSTACULO_MAX_M
    && hi[2] - lo[2] <= EXTENSAO_OBSTACULO_MAX_M;
  return valido ? { lo, hi } : null;
}
// Parametros de colisao invalidos (NaN/negativo) caem no padrao
// declarado em vez de empurrar a posicao p/ NaN.
function parametrosValidos(parametros) {
  const faixa = (chave, lo, hi) => Math.min(hi,
    Math.max(lo, finito(ler(parametros, chave),
      PARAMETROS_COLISAO_VEICULO[chave])));
  return {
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
  if (!ehArray(normal)) return null;
  const x = ler(normal, 0), z = ler(normal, 1);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const escala = Math.max(Math.abs(x), Math.abs(z));
  if (!(escala > 0)) return null;
  const sx = x / escala, sz = z / escala;
  const norma = Math.hypot(sx, sz);
  return [sx / norma, sz / norma];
};
// Fotografia do contato: profundidade/normal/tipo lidos uma vez —
// o contato validado e o contato resolvido/publicado.
function fotografiaContato(c) {
  const profundidade = ler(c, 'profundidade');
  const normalBruta = ler(c, 'normal');
  const normal = ehArray(normalBruta)
    ? [ler(normalBruta, 0), ler(normalBruta, 1)] : null;
  if (!Number.isFinite(profundidade) || !(profundidade > 0)
    || profundidade > PROFUNDIDADE_MAX_M
    || normalUnitaria(normal) === null) return null;
  return { profundidade, normal, tipo: ler(c, 'tipo') ?? null };
}
const contatoValido = (c) => fotografiaContato(c) !== null;

// Envelope normalizado: centro, eixos unitarios e semi-extensoes ja com
// inset. heading 0 = frente +Z, lateral +X.
export function criarEnvelope(opcoes = {}) {
  const x = ler(opcoes, 'x'), z = ler(opcoes, 'z');
  const heading = ler(opcoes, 'heading') ?? 0;
  const comprimento = ler(opcoes, 'comprimento');
  const largura = ler(opcoes, 'largura');
  let inset = ler(opcoes, 'inset') ?? PARAMETROS_COLISAO_VEICULO.insetM;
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
function fotografiaEnvelope(e) {
  const frente = ler(e, 'frente'), lado = ler(e, 'lado');
  const foto = {
    x: ler(e, 'x'), z: ler(e, 'z'),
    semiComprimento: ler(e, 'semiComprimento'),
    semiLargura: ler(e, 'semiLargura'),
    frente: [ler(frente, 0), ler(frente, 1)],
    lado: [ler(lado, 0), ler(lado, 1)],
  };
  const valido = [foto.x, foto.z, foto.semiComprimento, foto.semiLargura,
    ...foto.frente, ...foto.lado].every(Number.isFinite)
    && foto.semiComprimento >= 0 && foto.semiLargura >= 0
    && foto.semiComprimento <= EXTENSAO_OBSTACULO_MAX_M / 2
    && foto.semiLargura <= EXTENSAO_OBSTACULO_MAX_M / 2
    && Math.abs(foto.x) <= VEICULO_LIMITES.coordMaxM
    && Math.abs(foto.z) <= VEICULO_LIMITES.coordMaxM;
  return valido ? foto : null;
}

export function cantosEnvelope(envBruto) {
  const env = fotografiaEnvelope(envBruto);
  if (!env) return [];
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
export function colisaoObbObb(envABruto, envBBruto) {
  // Envelope invalido nao e colisao: sem isto o SAT devolvia
  // {profundidade: Infinity, normal: null} e o resolver empurrava
  // a posicao p/ NaN (carro IA com direction NaN fazia isso).
  const envA = fotografiaEnvelope(envABruto);
  const envB = fotografiaEnvelope(envBBruto);
  if (!envA || !envB) return null;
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
  const foto = fotografiaBounds(bounds);
  if (!foto) return null; // degenerado/absurdo nao e volume
  const { lo, hi } = foto;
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
  const posBruta = ler(opcoes, 'pos');
  const pos = { x: ler(posBruta, 'x'), z: ler(posBruta, 'z') };
  const heading = ler(opcoes, 'heading');
  const colisao = fotografiaContato(ler(opcoes, 'colisao'));
  const dt = ler(opcoes, 'dt') ?? 0;
  const parametros = parametrosValidos(ler(opcoes, 'parametros'));
  const velocidade = finito(ler(opcoes, 'velocidade'), 0);
  if (!colisao || !Number.isFinite(pos.x)
    || !Number.isFinite(pos.z) || !Number.isFinite(heading))
    return { pos: Number.isFinite(pos.x) && Number.isFinite(pos.z)
      ? pos : {}, velocidade, tipo: 'livre', velocidadeNormal: 0 };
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
  if (!ehArray(obstacles)) return indice;
  const total = ler(obstacles, 'length');
  if (!Number.isSafeInteger(total) || total < 0) return indice;
  for (let i = 0; i < Math.min(total, LISTA_COLISAO_MAX); i++) {
    const foto = fotografiaBounds(ler(ler(obstacles, i), 'bounds'));
    // Bounds malformado/nao-finito/absurdo nao entra no indice (antes
    // lancava TypeError ou gerava profundidade que teleportava o carro).
    if (!foto) continue;
    const { lo, hi } = foto;
    indice.push({ id: `obstaculo:${i}`, bounds: [lo, hi], lo, hi,
      cx: (lo[0] + hi[0]) / 2, cz: (lo[2] + hi[2]) / 2,
      raio: Math.hypot(hi[0] - lo[0], hi[2] - lo[2]) / 2 });
  }
  return indice;
}

// Id publicavel como chave de contato/evento: texto nao-vazio ou
// numero finito — mesma regua do idValido do batidaPedestreCore.
// Fora disso (Symbol/objeto/''/NaN/booleano) vale sem-id: Symbol e
// objeto com toString hostil lancavam na interpolacao da chave
// 'carro-ia:...' e derrubavam o update do veiculo inteiro, e
// ''/NaN compartilhados fundiam carros distintos num contato so
// (o mais profundo mascarado pelo ultimo, igual ao undefined).
const idValido = (id) => (typeof id === 'string' && id !== '')
  || Number.isFinite(id);
const indiceSeguro = (indice) => (Number.isSafeInteger(indice)
  && indice >= 0 ? indice : 0);
// Registrar contato por defineProperty: id '__proto__' (dado/save)
// na atribuicao comum virava o prototipo do mapa em vez de chave
// propria — o contato sumia de Object.keys/entries e o carro
// atravessava o obstaculo, mesmo elo do id Symbol invisivel acima.
const registrarContato = (mapa, id, contato) => {
  Object.defineProperty(mapa, id, { value: contato, enumerable: true,
    writable: true, configurable: true });
};

// Identidade do carro de IA no passo (SSOT): sem id, o indice e a
// identidade — a mesma derivacao vale p/ a chave do contato aqui e
// p/ o edge-trigger da batida recebida no adaptador. Derivar de novo
// la (String(car.id)) fazia o contato 'carro-ia:sem-id:0' nunca casar
// com 'undefined' e a batida de carro sem id nunca disparava.
export function identidadeCarroIA(car, indice) {
  const id = ler(car, 'id');
  return idValido(id) ? id : `sem-id:${indiceSeguro(indice)}`;
}

// Todos os contatos do envelope do jogador numa posicao:
// {id:{profundidade,normal,tipo:'obstaculo'|'carro-ia'}}. Broadphase
// por distancia centro-centro antes do SAT. Y: obstaculo so colide se
// a faixa vertical alcanca o carro; carro de IA com |deltaY|<2 m
// (ponte/escarpa nao bate), como no contato antigo. Carros de IA tem
// as mesmas dimensoes do dirigivel (mesmo asset) e heading de
// direction (atan2, mesma convencao).
export function contatosEnvelope(opcoes = {}) {
  const x = ler(opcoes, 'x'), y = ler(opcoes, 'y'), z = ler(opcoes, 'z');
  const heading = ler(opcoes, 'heading');
  const comprimento = ler(opcoes, 'comprimento');
  const largura = ler(opcoes, 'largura');
  const altura = ler(opcoes, 'altura');
  const obstaculosIndexados = ler(opcoes, 'obstaculosIndexados') ?? [];
  const carrosIA = ler(opcoes, 'carrosIA') ?? [];
  const inset = ler(opcoes, 'inset') ?? PARAMETROS_COLISAO_VEICULO.insetM;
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
  const itens = (lista) => {
    if (!ehArray(lista)) return [];
    const total = ler(lista, 'length');
    if (!Number.isSafeInteger(total) || total < 0) return [];
    return Array.from({ length: Math.min(total, LISTA_COLISAO_MAX) },
      (_, i) => ler(lista, i));
  };
  for (const [indice, o] of itens(obstaculosIndexados).entries()) {
    const lo = ler(o, 'lo'), hi = ler(o, 'hi');
    const cx = ler(o, 'cx'), cz = ler(o, 'cz'), raio = ler(o, 'raio');
    const loY = ler(lo, 1), hiY = ler(hi, 1);
    if (![cx, cz, raio, loY, hiY].every(Number.isFinite)) continue;
    const dx = cx - x, dz = cz - z, limite = env.raio + raio;
    if (dx * dx + dz * dz >= limite * limite) continue;
    if (!(y < hiY && y + altura > loY)) continue;
    const c = colisaoObbAabb(env, ler(o, 'bounds'));
    // Mesma regua de identidade do carro IA: id Symbol virava chave
    // invisivel p/ Object.keys (resolver/adaptador nao viam o
    // contato e o carro atravessava o obstaculo) e ''/NaN/ausente
    // fundiam obstaculos distintos. Sem id valido vale o formato
    // do produtor (indexarObstaculos: 'obstaculo:<indice>').
    const idObstaculo = ler(o, 'id');
    if (c) registrarContato(contatos, idValido(idObstaculo)
      ? String(idObstaculo) : `obstaculo:${indice}`,
      { ...c, tipo: 'obstaculo' });
  }
  for (const [indice, car] of itens(carrosIA).entries()) {
    // Carro IA sem posicao finita nao colide (antes lancava ou gerava
    // contato de profundidade infinita com normal null).
    const p = ler(car, 'p');
    const px = ler(p, 0), py = ler(p, 1), pz = ler(p, 2);
    if (![px, py, pz].every(Number.isFinite)
      || Math.abs(px) > VEICULO_LIMITES.coordMaxM
      || Math.abs(pz) > VEICULO_LIMITES.coordMaxM) continue;
    if (Math.abs(py - y) >= 2) continue;
    const dx = px - x, dz = pz - z, limite = env.raio * 2;
    if (dx * dx + dz * dz >= limite * limite) continue;
    const direction = ler(car, 'direction');
    const dirX = ehArray(direction) ? ler(direction, 0) : undefined;
    const dirZ = ehArray(direction) ? ler(direction, 2) : undefined;
    const dirOk = Number.isFinite(dirX) && Number.isFinite(dirZ)
      && Math.hypot(dirX, dirZ) > 1e-9;
    const headingIA = dirOk ? Math.atan2(dirX, dirZ) : heading;
    const outro = criarEnvelope({ x: px, z: pz, heading: headingIA,
      comprimento, largura, inset });
    const c = colisaoObbObb(env, outro);
    // Sem id, o indice e a identidade do passo (mesma regra do
    // detector de batida): id undefined compartilhado fundia carros
    // distintos num contato so e o mais profundo era mascarado
    // pelo ultimo da lista.
    if (c) registrarContato(contatos,
      `carro-ia:${identidadeCarroIA(car, indice)}`,
      { ...c, tipo: 'carro-ia' });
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
  const posBruta = ler(opcoes, 'pos');
  const pos = { x: ler(posBruta, 'x'), z: ler(posBruta, 'z') };
  const heading = ler(opcoes, 'heading');
  const velocidade = ler(opcoes, 'velocidade');
  const dt = ler(opcoes, 'dt') ?? 0;
  const contatosEm = ler(opcoes, 'contatosEm');
  const parametros = parametrosValidos(ler(opcoes, 'parametros'));
  // Contato invalido vindo do callback nao empurra nem bloqueia;
  // callback que lanca idem (sem contato provado, como o raycast
  // injetado da mira) — antes derrubava o passo do veiculo inteiro.
  const contatosValidos = (m) => {
    let chaves;
    try { chaves = Object.keys(m ?? {}); } catch { return {}; }
    // Mapa absurdo do callback: sem contato provado, nao truncar em
    // silencio (o mais profundo poderia ficar fora da leitura).
    if (chaves.length > LISTA_COLISAO_MAX) return {};
    const validos = {};
    for (const id of chaves) {
      const foto = fotografiaContato(ler(m, id));
      if (foto) registrarContato(validos, id, foto);
    }
    return validos;
  };
  const contatosEmValidos = (p) => {
    let mapa = null;
    try {
      mapa = typeof contatosEm === 'function' ? contatosEm(p) : null;
    } catch { mapa = null; }
    return contatosValidos(mapa);
  };
  const contatosAntes = contatosValidos(ler(opcoes, 'contatosAntes') ?? {});
  const contatosIniciais = contatosEmValidos(pos);
  let atual = { ...pos }, vel = finito(velocidade, 0), tipo = 'livre';
  let contatoId = null, tipoContato = null, profundidade = 0, normal = null;
  for (const c of Object.values(contatosIniciais))
    if (c.profundidade > profundidade) { profundidade = c.profundidade; normal = c.normal; }
  let contatos = contatosIniciais;
  for (let iteracao = 0; iteracao < 2; iteracao++) {
    let alvoId = null, alvo = null;
    for (const [id, c] of Object.entries(contatos)) {
      // So chave propria: '__proto__'/'constructor' ausentes liam o
      // herdado do prototipo como se fosse contato anterior.
      const antes = Object.hasOwn(contatosAntes, id)
        ? contatosAntes[id] : undefined;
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
