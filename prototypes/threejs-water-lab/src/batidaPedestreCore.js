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

export function criarDetectorBatidaPedestre({ comprimento = 4.4, largura = 1.8,
  parametros = {} } = {}) {
  return { comprimento, largura,
    parametros: { ...PARAMETROS_BATIDA_PEDESTRE, ...parametros },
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
  if (!ativo || !posJogador) {
    estado.dentro.clear(); estado.ultimaPos = null; estado.velJogador = [0, 0];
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
  const meioComp = estado.comprimento / 2 + P.raioJogador;
  const meioLarg = estado.largura / 2 + P.raioJogador;
  const vistos = new Set();
  let evento = null;
  for (const car of carros) {
    if (!car?.p || !Array.isArray(car.direction)) continue;
    if (Math.abs(car.p[1] - posJogador[1]) >= P.alturaMax) continue;
    const dl = Math.hypot(car.direction[0], car.direction[2]);
    if (dl < 0.001) continue;
    const dir = [car.direction[0] / dl, car.direction[2] / dl];
    const rel = [posJogador[0] - car.p[0], posJogador[2] - car.p[2]];
    const longitudinal = rel[0] * dir[0] + rel[1] * dir[1];
    const lateral = rel[0] * dir[1] - rel[1] * dir[0];
    if (Math.abs(longitudinal) > meioComp || Math.abs(lateral) > meioLarg) continue;
    vistos.add(car.id);
    if (estado.dentro.get(car.id)) continue; // ja disparou neste overlap
    const velCarro = Math.abs(Number(car.speed) || 0);
    const fuga = estado.velJogador[0] * dir[0] + estado.velJogador[1] * dir[1];
    const fechamento = Math.max(0, velCarro - Math.max(0, fuga));
    if (fechamento < P.velMinDisparo) {
      if (!estado.dentro.has(car.id)) estado.dentro.set(car.id, false);
      continue;
    }
    estado.dentro.set(car.id, true);
    // fila de 1: o mais rapido do quadro vence
    if (!evento || fechamento > evento.velocidade) {
      evento = { velocidade: fechamento, direcao: dir, carroId: car.id, idadeMs: 0 };
    }
  }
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
