// Detector puro de batida recebida A PE (rodada 16): carro IA
// encostando no pedestre vira evento p/ o shake da camera
// (cameraImpactoCore, contexto 'ape'). SO camera: nenhum empurrao,
// dano ou teleporte do jogador nasce aqui — decisao de gameplay
// (empurrar/atropelar) e do dono, nao da lane de camera. A fisica
// existente (corpos dos carros no Rapier) nao muda.
//
// Geometria: caixa orientada do carro (comprimento x largura do
// asset oficial, direcao da rota) contra a capsula do jogador
// (raio 0,32 m) — circulo de raio comprimento/2 dispararia de lado
// a ~2,2 m do centro, bem antes do contato visual (~0,9 m).
// Edge-trigger por id do carro: overlap persistente nao repete;
// carro encostado devagar que acelera ainda dentro dispara quando
// cruza o limiar (nao marca como disparado antes). Saiu e voltou,
// repete. Velocidade de fechamento desconta o jogador andando no
// mesmo sentido do agressor (fugindo da batida fecha menos; de
// frente, o fechamento e o do carro — a componente do jogador
// contra o carro nao soma, quem sacode e o agressor).
// Inativo (dirigindo/top-down/sem trafego): limpa o conjunto e nao
// dispara — sair do carro nao gera evento fantasma do overlap que
// ja existia; se o overlap comecar depois, e contato novo.

export const PARAMETROS_BATIDA_PEDESTRE = Object.freeze({
  raioJogador: 0.32,     // m, capsula do jogador
  velMinDisparo: 1.5,    // m/s de fechamento p/ o evento nascer
  alturaMax: 2,          // m de diferenca de altura (ponte/escarpa nao bate)
});

// Teto de sanidade de dimensao de veiculo (SSOT: simulation/urban.js
// importa daqui p/ resolverDimensoesCarro). Generoso p/ qualquer
// veiculo rodoviario (onibus articulado ~18 m): acima disso e erro
// de unidade/dado absurdo, nao veiculo.
export const DIMENSAO_CARRO_MAX_M = 30;

import { VEICULO_LIMITES } from './veiculoCore.js';

// Teto de velocidade de carro (SSOT do veiculoCore: maior velMax que a
// config aceita). Speed coagido ('10', [10]) ou absurdo (1e308/Infinity
// via Number(speed)) disparava evento fantasma e o snapshot declarava
// velocidade Infinity; sem prova de velocidade real, vale parado.
const VEL_CARRO_MAX_MS = VEICULO_LIMITES.config.velMax[1];
const velocidadeCarro = (v) => (Number.isFinite(v)
  && Math.abs(v) <= VEL_CARRO_MAX_MS ? Math.abs(v) : 0);

function exigirDimensoes(nome, comprimento, largura) {
  // Finito, nao so > 0: Infinity (ex.: 1e999 no JSON do asset) passava
  // e a despenetracao devolvia empurrao NaN/Infinity — setTranslation
  // com isso envenena a capsula para sempre; e todo pedestre do mapa
  // contava como "dentro" do carro. Finito absurdo tinha o mesmo
  // efeito sem ser Infinity: mm gravado como m (1800x4800) disparava
  // batida a 1,5 km e empurrava o jogador 900 m na despenetracao —
  // o teto do SSOT (resolverDimensoesCarro) nao chegava aqui porque
  // quem cria o detector passa dimensions_m cru do asset.
  if (!Number.isFinite(comprimento) || comprimento <= 0
    || comprimento > DIMENSAO_CARRO_MAX_M
    || !Number.isFinite(largura) || largura <= 0
    || largura > DIMENSAO_CARRO_MAX_M)
    throw new Error(`${nome} exige comprimento/largura do asset (sem default)`);
}

// Finito nao basta: carro e pedestre coincidentes em 1e308 (dado/
// streaming corrompido) contavam como dentro — batida/atropelamento
// disparavam e a despenetracao empurrava fora do mundo. Mesmos tetos
// SSOT do veiculo (coord 50 km, altura 5 km) dos demais gates.
const posicaoValida = (p) => Array.isArray(p)
  && Number.isFinite(p[0]) && Math.abs(p[0]) <= VEICULO_LIMITES.coordMaxM
  && Number.isFinite(p[1]) && Math.abs(p[1]) <= VEICULO_LIMITES.alturaMaxM
  && Number.isFinite(p[2]) && Math.abs(p[2]) <= VEICULO_LIMITES.coordMaxM;

// Parametros quebrados nao podem virar disparo fantasma: velMin
// negativo/NaN fazia carro PARADO atropelar (0 < -1 e falso, NaN
// idem) e raio/alturaMax invalidos distorciam o envelope em silencio.
function validarParametros(nome, parametros) {
  for (const [chave, valor] of Object.entries(parametros)) {
    const minimo = chave.startsWith('velMin') ? 0 : Number.MIN_VALUE;
    // raio/altura do envelope com o mesmo teto das dimensoes:
    // finito absurdo punha todo pedestre dentro do carro.
    const teto = chave.startsWith('velMin') ? Infinity
      : DIMENSAO_CARRO_MAX_M;
    if (!Number.isFinite(valor) || valor < minimo || valor > teto)
      throw new Error(`${nome}: parametro ${chave} invalido (${valor})`);
  }
  return parametros;
}

// Contato puro carro (caixa orientada) x pedestre (capsula): UNICA fonte
// da geometria nos dois sentidos (IA->jogador a pe e jogador dirigindo->
// NPC). direction e o sentido do MOVIMENTO (re = frente invertida).
export function contatoCarroPedestre(
  { p, direction, comprimento, largura,
    raio = PARAMETROS_BATIDA_PEDESTRE.raioJogador,
    alturaMax = PARAMETROS_BATIDA_PEDESTRE.alturaMax }, posPedestre) {
  // Dado quebrado = sem contato provado, nunca contato presumido:
  // y NaN passava no teste de altura (comparacao com NaN e falsa) e
  // gerava atropelamento de pedestre em altura desconhecida.
  if (!posicaoValida(p) || !posicaoValida(posPedestre)) return null;
  if (!Array.isArray(direction)
    || !Number.isFinite(direction[0]) || !Number.isFinite(direction[2]))
    return null;
  // Mesmo teto do envelope: dimensao/raio/altura absurdos finitos
  // punham todo pedestre "dentro" a qualquer distancia.
  if (!Number.isFinite(comprimento) || comprimento <= 0
    || comprimento > DIMENSAO_CARRO_MAX_M
    || !Number.isFinite(largura) || largura <= 0
    || largura > DIMENSAO_CARRO_MAX_M
    || !Number.isFinite(raio) || raio < 0 || raio > DIMENSAO_CARRO_MAX_M
    || !Number.isFinite(alturaMax) || alturaMax <= 0
    || alturaMax > DIMENSAO_CARRO_MAX_M) return null;
  if (Math.abs(p[1] - posPedestre[1]) >= alturaMax) return null;
  // So a orientacao importa: normaliza escalando pelo maior
  // componente. Direcao diagonal extrema (1.5e308) transbordava o
  // hypot para Infinity e colapsava para [0,0] — longitudinal e
  // lateral zeravam e pedestre a 1,4 km contava como dentro do
  // carro (batida fantasma); direcao minuscula valida era recusada
  // pelo piso de magnitude. Zero segue sem contato provado.
  const maior = Math.max(Math.abs(direction[0]), Math.abs(direction[2]));
  if (!(maior > 0)) return null;
  const ex = direction[0] / maior, ez = direction[2] / maior;
  const norma = Math.hypot(ex, ez);
  const dir = [ex / norma, ez / norma];
  const rel = [posPedestre[0] - p[0], posPedestre[2] - p[2]];
  const longitudinal = rel[0] * dir[0] + rel[1] * dir[1];
  const lateral = rel[0] * dir[1] - rel[1] * dir[0];
  const dentro = Math.abs(longitudinal) <= comprimento / 2 + raio
    && Math.abs(lateral) <= largura / 2 + raio;
  return { dentro, longitudinal, lateral, direcao: dir };
}

// Despenetração jogador x carro IA (C5 criticos-jogador-fisica): carro
// cinemático que para/teleporta sobre a cápsula deixava o jogador preso
// dentro do cuboide (soft-lock, só R resolvia). Empurra para fora pelo
// eixo de menor penetração, reusando a MESMA geometria do contato.
// `suportado(x,z)` opcional: se o destino do eixo menor cai fora do
// chão suportado e o outro eixo cai dentro, prefere o outro — sair do
// carro para o vazio da borda troca um preso por uma queda. Sem
// penetração devolve null (contato de borda não empurra).
export function resolverDespenetracaoJogador(
  { carros = [], posJogador = null, comprimento, largura,
    raio = PARAMETROS_BATIDA_PEDESTRE.raioJogador,
    alturaMax = PARAMETROS_BATIDA_PEDESTRE.alturaMax,
    suportado = null } = {}) {
  exigirDimensoes('resolverDespenetracaoJogador', comprimento, largura);
  if (!posJogador) return null;
  let melhor = null;
  // Lista malformada (objeto/string) lancava no for-of e derrubava o
  // update do jogador; sem lista provada, sem carro provado.
  for (const car of Array.isArray(carros) ? carros : []) {
    const contato = contatoCarroPedestre(
      { p: car?.p, direction: car?.direction, comprimento, largura,
        raio, alturaMax }, posJogador);
    if (!contato?.dentro) continue;
    const penLong = comprimento / 2 + raio - Math.abs(contato.longitudinal);
    const penLat = largura / 2 + raio - Math.abs(contato.lateral);
    if (penLong <= 0.001 && penLat <= 0.001) continue;
    const [dx, dz] = contato.direcao;
    // Eixos candidatos em mundo: longitudinal = dir, lateral = perp.
    const candidatos = [
      { pen: penLong, eixo: 'longitudinal',
        vx: dx * (Math.sign(contato.longitudinal) || 1),
        vz: dz * (Math.sign(contato.longitudinal) || 1) },
      { pen: penLat, eixo: 'lateral',
        vx: dz * (Math.sign(contato.lateral) || 1),
        vz: -dx * (Math.sign(contato.lateral) || 1) },
    ].sort((a, b) => a.pen - b.pen);
    if (candidatos[0].pen <= 0.001) continue; // encostado na borda
    let escolhido = candidatos[0];
    if (suportado) {
      // Callback que lanca nao pode derrubar o update do jogador:
      // destino nao provado conta como nao suportado.
      const destinoOk = c => { try {
        return suportado(
          posJogador[0] + c.vx * c.pen, posJogador[2] + c.vz * c.pen) === true;
      } catch { return false; } };
      if (!destinoOk(escolhido) && destinoOk(candidatos[1]))
        escolhido = candidatos[1];
    }
    const empurrao = { dx: escolhido.vx * escolhido.pen,
      dz: escolhido.vz * escolhido.pen, eixo: escolhido.eixo,
      penetracao: escolhido.pen, carroId: car.id ?? null };
    if (!melhor || empurrao.penetracao > melhor.penetracao) melhor = empurrao;
  }
  return melhor;
}

export function criarDetectorBatidaPedestre({ comprimento, largura,
  parametros = {} } = {}) {
  exigirDimensoes('criarDetectorBatidaPedestre', comprimento, largura);
  return { comprimento, largura,
    parametros: validarParametros('criarDetectorBatidaPedestre',
      { ...PARAMETROS_BATIDA_PEDESTRE, ...parametros }),
    dentro: new Map(), // carroId -> ja disparou neste overlap
    ultimaPos: null, velJogador: [0, 0],
    eventos: 0, ultimoEvento: null };
}

// Um passo por quadro de render. `carros` e simulation.cars
// ({id, p:[x,y,z], speed, direction:[x,y,z]}); `posJogador` e
// player.feet. Devolve o evento {velocidade, direcao, carroId,
// idadeMs:0} ou null. O nucleo de impacto ainda aplica limiar,
// cooldown e calibracao proprios.
export function passoDetectorBatidaPedestre(estado,
  { carros = [], posJogador = null, dt = 0, ativo = true } = {}) {
  // So booleano de verdade ativa: 'false'/1/[] (URL/save) sao truthy e
  // disparavam batida com o detector declarado inativo (dirigindo/
  // top-down/sem trafego), gerando shake fantasma.
  if (ativo !== true || !posJogador) {
    estado.dentro.clear(); estado.ultimaPos = null; estado.velJogador = [0, 0];
    return null;
  }
  // Posicao quebrada: sem evento (velocidade derivada NaN disparava
  // com fechamento NaN), mas sem limpar o edge-trigger — limpar
  // faria o contato antigo redisparar quando o dado voltasse.
  if (!posicaoValida(posJogador)) {
    estado.ultimaPos = null; estado.velJogador = [0, 0];
    return null;
  }
  const passo = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), 0.25);
  if (estado.ultimaPos && passo > 0) {
    const vx = (posJogador[0] - estado.ultimaPos[0]) / passo;
    const vz = (posJogador[2] - estado.ultimaPos[2]) / passo;
    // teleporte/respawn: velocidade derivada nao vale
    estado.velJogador = Math.hypot(vx, vz) > 30 ? [0, 0] : [vx, vz];
    if (Math.hypot(vx, vz) > 30) estado.dentro.clear();
  }
  estado.ultimaPos = [posJogador[0], posJogador[1], posJogador[2]];

  const P = estado.parametros;
  const vistos = new Set();
  let evento = null;
  (Array.isArray(carros) ? carros : []).forEach((car, indice) => {
    // Sem id, o indice e a identidade do passo (mesma regra do
    // atropelamento): id undefined compartilhado fundia carros
    // distintos e o mais rapido do quadro era mascarado pelo 1o.
    const id = car?.id ?? `sem-id:${indice}`;
    const contato = contatoCarroPedestre(
      { p: car?.p, direction: car?.direction, comprimento: estado.comprimento,
        largura: estado.largura, raio: P.raioJogador, alturaMax: P.alturaMax },
      posJogador);
    if (!contato?.dentro) return;
    const dir = contato.direcao;
    vistos.add(id);
    if (estado.dentro.get(id)) return; // ja disparou neste overlap
    const velCarro = velocidadeCarro(car.speed);
    const fuga = estado.velJogador[0] * dir[0] + estado.velJogador[1] * dir[1];
    const fechamento = Math.max(0, velCarro - Math.max(0, fuga));
    if (fechamento < P.velMinDisparo) {
      if (!estado.dentro.has(id)) estado.dentro.set(id, false);
      return;
    }
    estado.dentro.set(id, true);
    // fila de 1: o mais rapido do quadro vence
    if (!evento || fechamento > evento.velocidade) {
      evento = { velocidade: fechamento, direcao: dir, carroId: id, idadeMs: 0 };
    }
  });
  for (const id of [...estado.dentro.keys()])
    if (!vistos.has(id)) estado.dentro.delete(id);
  if (evento) { estado.eventos++; estado.ultimoEvento = evento; }
  return evento;
}

export function snapshotDetectorBatidaPedestre(estado) {
  return { eventos: estado.eventos,
    ultimoEvento: estado.ultimoEvento ? {
      velocidade: Math.round(estado.ultimoEvento.velocidade * 100) / 100,
      direcao: estado.ultimoEvento.direcao.map((v) => Math.round(v * 1000) / 1000),
      carroId: estado.ultimoEvento.carroId } : null,
    carrosEmContato: estado.dentro.size };
}

// Atropelamento: carro do JOGADOR x NPC pedestre. Evento + registro;
// consequencia de gameplay (dano/penalidade/missao) e decisao do dono —
// aqui nao nasce empurrao nem teleporte do NPC.
export function criarDetectorAtropelamento({ comprimento, largura,
  parametros = {} } = {}) {
  exigirDimensoes('criarDetectorAtropelamento', comprimento, largura);
  return { comprimento, largura,
    parametros: validarParametros('criarDetectorAtropelamento',
      { ...PARAMETROS_BATIDA_PEDESTRE,
        velMinAtropelamento: 0.5, ...parametros }),
    dentro: new Map(), // pedestreId -> ja disparou neste overlap
    eventos: 0, ultimoEvento: null };
}

// carro = {p:[x,y,z], heading, velocidade} (velocidade com sinal: re < 0);
// pedestres = simulation.pedestrians ({id, p}).
export function passoDetectorAtropelamento(estado,
  { carro = null, pedestres = [], ativo = true } = {}) {
  // Mesma fronteira da batida recebida: so booleano de verdade ativa.
  if (ativo !== true || !carro) { estado.dentro.clear(); return null; }
  // Carro quebrado: sem evento e sem marcar contato (velocidade NaN
  // disparava evento NaN; heading/posicao NaN marcavam dentro=false
  // via contato nulo e o contato real seguinte nascia "novo" mesmo
  // com o carro parado sobre o NPC). Velocidade absurda finita idem:
  // evento de 1e308 m/s e snapshot Infinity. Edge-trigger preservado.
  if (!posicaoValida(carro.p) || !Number.isFinite(carro.heading)
    || !Number.isFinite(carro.velocidade)
    || Math.abs(carro.velocidade) > VEL_CARRO_MAX_MS) return null;
  const sinal = carro.velocidade < 0 ? -1 : 1;
  const direction = [Math.sin(carro.heading) * sinal, 0,
    Math.cos(carro.heading) * sinal];
  const vistos = new Set();
  let evento = null, novos = 0;
  (Array.isArray(pedestres) ? pedestres : []).forEach((ped, indice) => {
    // Sem id, o indice e a identidade do passo: id undefined
    // compartilhado fundiria todos os NPCs num edge-trigger so.
    const id = ped?.id ?? `sem-id:${indice}`;
    const contato = contatoCarroPedestre(
      { p: carro.p, direction, comprimento: estado.comprimento,
        largura: estado.largura, raio: estado.parametros.raioJogador,
        alturaMax: estado.parametros.alturaMax }, ped?.p);
    if (!contato?.dentro) return;
    vistos.add(id);
    if (estado.dentro.get(id)) return;
    const velocidade = Math.abs(carro.velocidade ?? 0);
    if (velocidade < estado.parametros.velMinAtropelamento) {
      if (!estado.dentro.has(id)) estado.dentro.set(id, false);
      return;
    }
    estado.dentro.set(id, true); novos++;
    if (!evento || velocidade > evento.velocidade)
      evento = { velocidade, direcao: contato.direcao,
        pedestreId: id, idadeMs: 0 };
  });
  for (const id of [...estado.dentro.keys()])
    if (!vistos.has(id)) estado.dentro.delete(id);
  // Dois NPCs no mesmo quadro sao dois atropelamentos: a fila de
  // shake devolve 1 evento, mas o contador nao subconta.
  if (evento) { estado.eventos += novos; estado.ultimoEvento = evento; }
  return evento;
}

export function snapshotDetectorAtropelamento(estado) {
  return { eventos: estado.eventos,
    ultimoEvento: estado.ultimoEvento ? {
      velocidade: Math.round(estado.ultimoEvento.velocidade * 100) / 100,
      pedestreId: estado.ultimoEvento.pedestreId } : null,
    pedestresEmContato: estado.dentro.size };
}
