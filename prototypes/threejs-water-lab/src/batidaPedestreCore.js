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

// Leitura/escrita protegidas campo a campo, uma unica vez por campo
// — mesma regua dos nucleos irmaos de veiculo/camera: getter hostil
// em opcoes/parametros/posicao/carro/pedestre derrubava contato,
// despenetracao e os dois detectores inteiros (inclusive chave
// desconhecida no spread de parametros), e getter mutante validava
// um valor e usava outro. Campo ilegivevel vale ausente/padrao dele;
// dimensao ilegivevel reprova nomeado, nunca vaza o erro do getter.
const ler = (obj, campo) => { try { return obj?.[campo]; } catch { return undefined; } };
const escrever = (obj, campo, valor) => {
  try { obj[campo] = valor; } catch { /* estado so-leitura: saida vale */ } };
const ehArray = (v) => { try { return Array.isArray(v); } catch { return false; } };
// Fotografia de lista por indice: elemento hostil/buraco vale ausente
// sem derrubar os vizinhos; comprimento lido uma vez e tetado.
const listaFoto = (v) => {
  if (!ehArray(v)) return [];
  const n = ler(v, 'length');
  const total = Number.isInteger(n) && n > 0 ? Math.min(n, 100000) : 0;
  const foto = [];
  for (let i = 0; i < total; i++) foto.push(ler(v, i));
  return foto;
};
// Id publicavel no evento/snapshot: texto curto ou numero finito; o
// resto (Symbol/objeto/getter ilegivevel) vale sem-id, nunca vaza
// cru. Texto sem teto ecoava inteiro no evento/empurrao e no JSON
// do snapshot (sonda: id de 1 milhao = snapshot de 1.000.095
// caracteres) — mesmo teto de 160 dos ecos irmaos; acima dele vale
// sem-id declarado (indice no detector, null no empurrao), nunca
// truncado fingindo a identidade de outro carro/pedestre com o
// mesmo prefixo. Id real de simulacao tem dezenas de caracteres.
const idValido = (id) => (typeof id === 'string' && id !== ''
  && id.length <= 160) || Number.isFinite(id);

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
// Fotografia unica da posicao: o conferido e o usado, indice hostil
// vale ausente (sem contato provado), mutante e lido uma vez so.
const posicaoFoto = (p) => (ehArray(p)
  ? [ler(p, 0), ler(p, 1), ler(p, 2)] : null);
const posicaoValida = (p) => p !== null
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
    // finito absurdo punha todo pedestre dentro do carro. velMin
    // com o teto SSOT da velocidade do carro: fechamento/velocidade
    // ja sao capados nele, entao limiar acima nunca dispara — o
    // detector nascia morto em silencio (1e308 aceito, batida a
    // 20 m/s sem evento nenhum).
    const teto = chave.startsWith('velMin') ? VEL_CARRO_MAX_MS
      : DIMENSAO_CARRO_MAX_M;
    if (!Number.isFinite(valor) || valor < minimo || valor > teto)
      throw new Error(`${nome}: parametro ${chave} invalido (${valor})`);
  }
  return parametros;
}

// Contato puro carro (caixa orientada) x pedestre (capsula): UNICA fonte
// da geometria nos dois sentidos (IA->jogador a pe e jogador dirigindo->
// NPC). direction e o sentido do MOVIMENTO (re = frente invertida).
export function contatoCarroPedestre(opcoes, posPedestreCru) {
  const p = posicaoFoto(ler(opcoes, 'p'));
  const posPedestre = posicaoFoto(posPedestreCru);
  const directionCru = ler(opcoes, 'direction');
  const direction = ehArray(directionCru)
    ? [ler(directionCru, 0), ler(directionCru, 1), ler(directionCru, 2)]
    : null;
  const comprimento = ler(opcoes, 'comprimento');
  const largura = ler(opcoes, 'largura');
  const raioCru = ler(opcoes, 'raio');
  const raio = raioCru === undefined
    ? PARAMETROS_BATIDA_PEDESTRE.raioJogador : raioCru;
  const alturaCru = ler(opcoes, 'alturaMax');
  const alturaMax = alturaCru === undefined
    ? PARAMETROS_BATIDA_PEDESTRE.alturaMax : alturaCru;
  // Dado quebrado = sem contato provado, nunca contato presumido:
  // y NaN passava no teste de altura (comparacao com NaN e falsa) e
  // gerava atropelamento de pedestre em altura desconhecida.
  if (!posicaoValida(p) || !posicaoValida(posPedestre)) return null;
  if (!direction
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
export function resolverDespenetracaoJogador(opcoes) {
  const carros = listaFoto(ler(opcoes, 'carros'));
  const posJogador = posicaoFoto(ler(opcoes, 'posJogador'));
  const comprimento = ler(opcoes, 'comprimento');
  const largura = ler(opcoes, 'largura');
  const raioCru = ler(opcoes, 'raio');
  const raio = raioCru === undefined
    ? PARAMETROS_BATIDA_PEDESTRE.raioJogador : raioCru;
  const alturaCru = ler(opcoes, 'alturaMax');
  const alturaMax = alturaCru === undefined
    ? PARAMETROS_BATIDA_PEDESTRE.alturaMax : alturaCru;
  const suportado = ler(opcoes, 'suportado');
  exigirDimensoes('resolverDespenetracaoJogador', comprimento, largura);
  if (!posJogador) return null;
  let melhor = null;
  // Lista malformada (objeto/string) lancava no for-of e derrubava o
  // update do jogador; sem lista provada, sem carro provado.
  for (const car of carros) {
    const contato = contatoCarroPedestre(
      { p: ler(car, 'p'), direction: ler(car, 'direction'),
        comprimento, largura, raio, alturaMax }, posJogador);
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
    const carroId = ler(car, 'id');
    const empurrao = { dx: escolhido.vx * escolhido.pen,
      dz: escolhido.vz * escolhido.pen, eixo: escolhido.eixo,
      penetracao: escolhido.pen,
      carroId: idValido(carroId) ? carroId : null };
    if (!melhor || empurrao.penetracao > melhor.penetracao) melhor = empurrao;
  }
  return melhor;
}

// So parametros conhecidos sao lidos (um a um, protegidos): chave
// desconhecida com getter hostil nao derruba a criacao nem entra no
// estado; conhecido ilegivevel vale o padrao, explicito invalido
// segue reprovando nomeado em validarParametros.
function parametrosFoto(nome, parametros, padroes) {
  const foto = {};
  for (const chave of Object.keys(padroes)) {
    const valor = ler(parametros, chave);
    foto[chave] = valor === undefined ? padroes[chave] : valor;
  }
  return validarParametros(nome, foto);
}

export function criarDetectorBatidaPedestre(opcoes) {
  const comprimento = ler(opcoes, 'comprimento');
  const largura = ler(opcoes, 'largura');
  exigirDimensoes('criarDetectorBatidaPedestre', comprimento, largura);
  return { comprimento, largura,
    parametros: parametrosFoto('criarDetectorBatidaPedestre',
      ler(opcoes, 'parametros'), PARAMETROS_BATIDA_PEDESTRE),
    dentro: new Map(), // carroId -> ja disparou neste overlap
    ultimaPos: null, velJogador: [0, 0],
    eventos: 0, ultimoEvento: null };
}

// Estado fotografado na fronteira: dentro so vale Map de verdade
// (metodos pelo prototipo, subclasse hostil nao derruba o passo),
// parametros/dimensoes lidos uma vez; estado ilegivevel/congelado
// degrada sem lancar e sem inventar evento.
const dentroDe = (estado) => {
  const dentro = ler(estado, 'dentro');
  try { return dentro instanceof Map ? dentro : null; }
  catch { return null; }
};
const parametrosEstado = (estado, padroes) => {
  try { return parametrosFoto('detector', ler(estado, 'parametros'), padroes); }
  catch { return { ...padroes }; }
};
const registrarEvento = (estado, evento, novos = 1) => {
  const eventos = ler(estado, 'eventos');
  escrever(estado, 'eventos',
    (Number.isInteger(eventos) && eventos >= 0 ? eventos : 0) + novos);
  escrever(estado, 'ultimoEvento', evento);
};
const snapshotBase = (estado, comDirecao) => {
  const eventos = ler(estado, 'eventos');
  const ultimo = ler(estado, 'ultimoEvento');
  const velocidade = ler(ultimo, 'velocidade');
  const direcaoCru = ler(ultimo, 'direcao');
  const direcao = ehArray(direcaoCru)
    ? [ler(direcaoCru, 0), ler(direcaoCru, 1)] : null;
  const id = ler(ultimo, comDirecao ? 'carroId' : 'pedestreId');
  const dentro = dentroDe(estado);
  return {
    eventos: Number.isInteger(eventos) && eventos >= 0 ? eventos : 0,
    ultimoEvento: ultimo && Number.isFinite(velocidade)
      && (!comDirecao || (direcao && direcao.every(Number.isFinite)))
      ? { velocidade: Math.round(velocidade * 100) / 100,
        ...(comDirecao
          ? { direcao: direcao.map((v) => Math.round(v * 1000) / 1000),
            carroId: idValido(id) ? id : null }
          : { pedestreId: idValido(id) ? id : null }) }
      : null,
    emContato: dentro
      ? Object.getOwnPropertyDescriptor(Map.prototype, 'size').get.call(dentro)
      : 0,
  };
};

// Um passo por quadro de render. `carros` e simulation.cars
// ({id, p:[x,y,z], speed, direction:[x,y,z]}); `posJogador` e
// player.feet. Devolve o evento {velocidade, direcao, carroId,
// idadeMs:0} ou null. O nucleo de impacto ainda aplica limiar,
// cooldown e calibracao proprios.
export function passoDetectorBatidaPedestre(estado, entrada) {
  const dentro = dentroDe(estado);
  if (!dentro) return null;
  const carros = listaFoto(ler(entrada, 'carros'));
  const posJogador = posicaoFoto(ler(entrada, 'posJogador'));
  const dt = ler(entrada, 'dt');
  const ativoCru = ler(entrada, 'ativo');
  const ativo = ativoCru === undefined ? true : ativoCru;
  // So booleano de verdade ativa: 'false'/1/[] (URL/save) sao truthy e
  // disparavam batida com o detector declarado inativo (dirigindo/
  // top-down/sem trafego), gerando shake fantasma.
  if (ativo !== true || !posJogador) {
    Map.prototype.clear.call(dentro);
    escrever(estado, 'ultimaPos', null);
    escrever(estado, 'velJogador', [0, 0]);
    return null;
  }
  // Posicao quebrada: sem evento (velocidade derivada NaN disparava
  // com fechamento NaN), mas sem limpar o edge-trigger — limpar
  // faria o contato antigo redisparar quando o dado voltasse.
  if (!posicaoValida(posJogador)) {
    escrever(estado, 'ultimaPos', null);
    escrever(estado, 'velJogador', [0, 0]);
    return null;
  }
  const passo = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), 0.25);
  const ultimaPos = posicaoFoto(ler(estado, 'ultimaPos'));
  let velJogador = [0, 0];
  if (posicaoValida(ultimaPos) && passo > 0) {
    const vx = (posJogador[0] - ultimaPos[0]) / passo;
    const vz = (posJogador[2] - ultimaPos[2]) / passo;
    // teleporte/respawn: velocidade derivada nao vale
    velJogador = Math.hypot(vx, vz) > 30 ? [0, 0] : [vx, vz];
    if (Math.hypot(vx, vz) > 30) Map.prototype.clear.call(dentro);
  }
  escrever(estado, 'velJogador', velJogador);
  escrever(estado, 'ultimaPos', [...posJogador]);

  const P = parametrosEstado(estado, PARAMETROS_BATIDA_PEDESTRE);
  const comprimento = ler(estado, 'comprimento');
  const largura = ler(estado, 'largura');
  const vistos = new Set();
  let evento = null, novos = 0;
  carros.forEach((car, indice) => {
    // Sem id, o indice e a identidade do passo (mesma regra do
    // atropelamento): id undefined compartilhado fundia carros
    // distintos e o mais rapido do quadro era mascarado pelo 1o.
    const idCru = ler(car, 'id');
    const id = idValido(idCru) ? idCru : `sem-id:${indice}`;
    const contato = contatoCarroPedestre(
      { p: ler(car, 'p'), direction: ler(car, 'direction'),
        comprimento, largura, raio: P.raioJogador, alturaMax: P.alturaMax },
      posJogador);
    if (!contato?.dentro) return;
    const dir = contato.direcao;
    vistos.add(id);
    if (Map.prototype.get.call(dentro, id)) return; // ja disparou
    const velCarro = velocidadeCarro(ler(car, 'speed'));
    const fuga = velJogador[0] * dir[0] + velJogador[1] * dir[1];
    const fechamento = Math.max(0, velCarro - Math.max(0, fuga));
    if (fechamento < P.velMinDisparo) {
      if (!Map.prototype.has.call(dentro, id))
        Map.prototype.set.call(dentro, id, false);
      return;
    }
    Map.prototype.set.call(dentro, id, true); novos++;
    // fila de 1: o mais rapido do quadro vence
    if (!evento || fechamento > evento.velocidade) {
      evento = { velocidade: fechamento, direcao: dir, carroId: id, idadeMs: 0 };
    }
  });
  for (const id of [...Map.prototype.keys.call(dentro)])
    if (!vistos.has(id)) Map.prototype.delete.call(dentro, id);
  // Dois carros no mesmo quadro sao duas batidas: a fila de
  // shake devolve 1 evento, mas o contador — que a missao le
  // como penalidade de batida — nao subconta (mesma regua do
  // atropelamento, que ja contava todos os NPCs do quadro).
  if (evento) registrarEvento(estado, evento, novos);
  return evento;
}

export function snapshotDetectorBatidaPedestre(estado) {
  const { eventos, ultimoEvento, emContato } = snapshotBase(estado, true);
  return { eventos, ultimoEvento, carrosEmContato: emContato };
}

// Atropelamento: carro do JOGADOR x NPC pedestre. Evento + registro;
// consequencia de gameplay (dano/penalidade/missao) e decisao do dono —
// aqui nao nasce empurrao nem teleporte do NPC.
const PARAMETROS_ATROPELAMENTO = Object.freeze({
  ...PARAMETROS_BATIDA_PEDESTRE, velMinAtropelamento: 0.5 });

export function criarDetectorAtropelamento(opcoes) {
  const comprimento = ler(opcoes, 'comprimento');
  const largura = ler(opcoes, 'largura');
  exigirDimensoes('criarDetectorAtropelamento', comprimento, largura);
  return { comprimento, largura,
    parametros: parametrosFoto('criarDetectorAtropelamento',
      ler(opcoes, 'parametros'), PARAMETROS_ATROPELAMENTO),
    dentro: new Map(), // pedestreId -> ja disparou neste overlap
    eventos: 0, ultimoEvento: null };
}

// carro = {p:[x,y,z], heading, velocidade} (velocidade com sinal: re < 0);
// pedestres = simulation.pedestrians ({id, p}).
export function passoDetectorAtropelamento(estado, entrada) {
  const dentro = dentroDe(estado);
  if (!dentro) return null;
  const carro = ler(entrada, 'carro');
  const pedestres = listaFoto(ler(entrada, 'pedestres'));
  const ativoCru = ler(entrada, 'ativo');
  const ativo = ativoCru === undefined ? true : ativoCru;
  // Mesma fronteira da batida recebida: so booleano de verdade ativa.
  if (ativo !== true || !carro) {
    Map.prototype.clear.call(dentro); return null;
  }
  // Fotografia unica do carro: o conferido e o usado no passo inteiro.
  const posCarro = posicaoFoto(ler(carro, 'p'));
  const heading = ler(carro, 'heading');
  const velocidadeCarroJogador = ler(carro, 'velocidade');
  // Carro quebrado: sem evento e sem marcar contato (velocidade NaN
  // disparava evento NaN; heading/posicao NaN marcavam dentro=false
  // via contato nulo e o contato real seguinte nascia "novo" mesmo
  // com o carro parado sobre o NPC). Velocidade absurda finita idem:
  // evento de 1e308 m/s e snapshot Infinity. Edge-trigger preservado.
  if (!posicaoValida(posCarro) || !Number.isFinite(heading)
    || !Number.isFinite(velocidadeCarroJogador)
    || Math.abs(velocidadeCarroJogador) > VEL_CARRO_MAX_MS) return null;
  const sinal = velocidadeCarroJogador < 0 ? -1 : 1;
  const direction = [Math.sin(heading) * sinal, 0,
    Math.cos(heading) * sinal];
  const P = parametrosEstado(estado, PARAMETROS_ATROPELAMENTO);
  const comprimento = ler(estado, 'comprimento');
  const largura = ler(estado, 'largura');
  const velocidade = Math.abs(velocidadeCarroJogador);
  const vistos = new Set();
  let evento = null, novos = 0;
  pedestres.forEach((ped, indice) => {
    // Sem id, o indice e a identidade do passo: id undefined
    // compartilhado fundiria todos os NPCs num edge-trigger so.
    const idCru = ler(ped, 'id');
    const id = idValido(idCru) ? idCru : `sem-id:${indice}`;
    const contato = contatoCarroPedestre(
      { p: posCarro, direction, comprimento, largura,
        raio: P.raioJogador, alturaMax: P.alturaMax }, ler(ped, 'p'));
    if (!contato?.dentro) return;
    vistos.add(id);
    if (Map.prototype.get.call(dentro, id)) return;
    if (velocidade < P.velMinAtropelamento) {
      if (!Map.prototype.has.call(dentro, id))
        Map.prototype.set.call(dentro, id, false);
      return;
    }
    Map.prototype.set.call(dentro, id, true); novos++;
    if (!evento || velocidade > evento.velocidade)
      evento = { velocidade, direcao: contato.direcao,
        pedestreId: id, idadeMs: 0 };
  });
  for (const id of [...Map.prototype.keys.call(dentro)])
    if (!vistos.has(id)) Map.prototype.delete.call(dentro, id);
  // Dois NPCs no mesmo quadro sao dois atropelamentos: a fila de
  // shake devolve 1 evento, mas o contador nao subconta.
  if (evento) registrarEvento(estado, evento, novos);
  return evento;
}

export function snapshotDetectorAtropelamento(estado) {
  const { eventos, ultimoEvento, emContato } = snapshotBase(estado, false);
  return { eventos, ultimoEvento, pedestresEmContato: emContato };
}
