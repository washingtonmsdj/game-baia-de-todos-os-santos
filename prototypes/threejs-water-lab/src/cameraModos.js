import * as THREE from 'three';
import { criarEstadoChaseAuto, passoChaseAuto, reiniciarChaseAuto } from './cameraChaseCore.js';
import { criarEstadoFovPitch, passoFovPitch } from './cameraFovPitchCore.js';
import { criarEstadoBob, passoBob, reiniciarBob } from './cameraBobCore.js';
import { criarEstadoLean, passoLean, reiniciarLean } from './cameraLeanCore.js';
import { criarEstadoImpacto, passoImpacto, reiniciarImpacto } from './cameraImpactoCore.js';
import { MODOS, modoPorNome, deltaRodaPixels } from './cameraVocabulario.js';
import { rotuloValorSeguro } from './erroCore.mjs';
import { ligarOuvinte, desligarOuvinte, campoEvento, impedirEvento,
  consultarElemento, documentoElemento } from './dialogoFoco.js';
import { PARAMETROS_MIRA, criarEstadoOmbroMira, passoOmbroMira,
  trocarOmbro as trocarOmbroCore, setLadoOmbro as setLadoOmbroCore,
  pontoDeMira, snapshotOmbroMira, consultarRaycast } from './cameraMiraCore.js';

// Modos de câmera do jogo: top-down (padrão atual), terceira pessoa (estilo
// GTA, o modo final) e primeira pessoa. Este módulo não substitui o
// cameraTopDown.js: ele o compõe (o top-down continua sendo dele) e acrescenta
// a terceira pessoa e a troca entre os três modos.
//
// Convenções (as mesmas do runtime): X, Y altura, Z; yaw = camera.rotation.y
// com ordem 'YXZ', direção de olhar = (-sin yaw cos pitch, sin pitch,
// -cos yaw cos pitch); pitch > 0 olha para cima.
//
// A terceira pessoa NÃO usa lookAt: a orientação continua vindo do
// PointerLockControls (mouse) / setas do UrbanPlayer, e o módulo só posiciona a
// câmera atrás do jogador. Assim o "para frente" do UrbanPlayer (direção da
// câmera projetada no plano) continua certo sem mexer nele.

export const PARAMETROS_TP = Object.freeze({
  distancia: 3.4,        // m atrás do ombro (a pé)
  distanciaMin: 1.8,
  distanciaMax: 7.5,
  ombro: 0.55,           // m para a direita (câmera "over the shoulder")
  alturaPivo: 1.6,       // m acima dos pés (altura da cabeça da cápsula)
  margem: 0.28,          // folga entre a câmera e a geometria
  distanciaMinColisao: 0,   // encostado de costas a câmera pode colapsar na cabeça
  distanciaAvatar: 0.9,     // abaixo disso a câmera está dentro do corpo: esconde o avatar
  pitchMin: -1.1,        // olhando para baixo
  pitchMax: 0.4,         // olhando para cima (limitado: a câmera desce)
  pitchInicial: -0.28,
  transicaoS: 0.45,
  fovKick: true,         // FOV abre leve correndo/dirigindo rápido (cameraFovPitchCore)
  pitchLadeira: true,    // vista antecipa a inclinação subindo/descendo a pé
  bobCorrida: true,      // bob sutil correndo em 1ª pessoa (cameraBobCore)
  dipPouso: true,        // mergulho leve da câmera ao pousar de pulo/queda
  leanStrafe: true,      // inclina para o lado do strafe em 1ª/3ª pessoa (cameraLeanCore)
  dipVeiculo: true,      // mergulho leve ao entrar/sair do veículo
  shakeColisao: true,    // shake proporcional ao impacto do veículo (cameraImpactoCore)
  fovFreio: true,        // FOV fecha leve ao frear forte dirigindo
  fovMaxTotal: 92,       // teto do FOV base do usuário + kick
  // Ombro/mira (prep-19 19A): valores do núcleo puro, fonte única lá.
  ombroMira: PARAMETROS_MIRA.ombroMira,
  distanciaMira: PARAMETROS_MIRA.distanciaMira,
  alturaPivoMira: PARAMETROS_MIRA.alturaPivoMira,
  fovMiraDelta: PARAMETROS_MIRA.fovMiraDelta,
  sensibilidadeMira: PARAMETROS_MIRA.sensibilidadeMira,
  taxaTrocaOmbro: PARAMETROS_MIRA.taxaTrocaOmbro,
  taxaMiraEntrada: PARAMETROS_MIRA.taxaMiraEntrada,
  taxaMiraSaida: PARAMETROS_MIRA.taxaMiraSaida,
  miraAtiva: PARAMETROS_MIRA.miraAtiva,
  trocaOmbroAtiva: PARAMETROS_MIRA.trocaOmbroAtiva,
  avatarSegueCameraParado: PARAMETROS_MIRA.avatarSegueCameraParado,
  // Entrada própria (V + botão direito) ligada aqui dentro: sem ela a
  // mira/ombro existiam só como API e nunca disparavam no jogo. Quem
  // integrar entrada pelo main deve desligar isto (parametros) para
  // não duplicar a troca de ombro.
  entradaOmbroMira: true,
});

const suave = (t) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Saneamento dos resolvers de colisão: finito não basta. Hit fora do
// alcance pedido (raycast que devolve a parede de trás do mundo, ou
// negativo) não é obstrução provada — antes o ombro/distância viravam
// hit−margem e a câmera teleportava ~100 m (ou colapsava na âncora com
// hit negativo); margem/parâmetro NaN punha NaN na posição. Coordenada
// segue o teto de 50 km das redes/costa, altura 5 km (veiculoCore).
const faixa = (v, padrao, lo, hi) => clamp(Number.isFinite(v) ? v : padrao, lo, hi);
const coordCamera = (v, teto = 50000) =>
  (Number.isFinite(v) && Math.abs(v) <= teto ? v : 0);
// Leitura protegida da fronteira (mesma regua dos nucleos irmaos):
// getter hostil em opcao/indice derrubava os resolvers com o erro
// cru, apagando o campo sao ao lado; ilegivel vale ausente e cai no
// padrao declarado do campo, mutante e lido uma unica vez.
const lerCamera = (obj, campo) => {
  try { return obj?.[campo]; } catch { return undefined; }
};
const pontoCamera = (p) => [coordCamera(lerCamera(p, 0)),
  coordCamera(lerCamera(p, 1), 5000), coordCamera(lerCamera(p, 2))];
const hitNoAlcance = (h, alcance) =>
  (Number.isFinite(h) && h >= 0 && h <= alcance ? h : null);

// Parametros de criacao validados na fronteira, como nos nucleos
// irmaos (chase/bob/lean/mira): o spread cru deixava booleano
// coagido ('false' de settings/URL) ligar efeito declarado
// desligado — inclusive entradaOmbroMira, que registrava os
// ouvintes de V/botao direito — e numero quebrado envenenava o
// estado p/ sempre (transicaoS NaN punha a camera em NaN no blend
// e nunca terminava a transicao; distanciaMin/Max NaN matava o
// zoom; pitchMin/Max NaN gravava rotacao NaN; fovMiraDelta absurdo
// estourava o piso do FOV). Faixas generosas sobre os valores
// vigentes (as do resolver/mira); nao-finito cai no padrao, fora
// da faixa satura, booleano so vale de verdade e chave inventada
// nao entra — mesma regua do setParametros ao vivo.
function parametrosValidosTP(parametros) {
  const bruto = parametros && typeof parametros === 'object'
    ? parametros : {};
  const numero = (chave, lo, hi) =>
    faixa(lerCamera(bruto, chave), PARAMETROS_TP[chave], lo, hi);
  const booleano = (chave) => {
    const valor = lerCamera(bruto, chave);
    return typeof valor === 'boolean' ? valor : PARAMETROS_TP[chave];
  };
  const P = {
    distancia: numero('distancia', 0, 100),
    distanciaMin: numero('distanciaMin', 0, 100),
    distanciaMax: numero('distanciaMax', 0, 100),
    ombro: numero('ombro', -5, 5),
    alturaPivo: numero('alturaPivo', 0, 10),
    margem: numero('margem', 0, 2),
    distanciaMinColisao: numero('distanciaMinColisao', 0, 100),
    distanciaAvatar: numero('distanciaAvatar', 0, 100),
    pitchMin: numero('pitchMin', -Math.PI, Math.PI),
    pitchMax: numero('pitchMax', -Math.PI, Math.PI),
    pitchInicial: numero('pitchInicial', -Math.PI, Math.PI),
    transicaoS: numero('transicaoS', 0.01, 10),
    fovMaxTotal: numero('fovMaxTotal', 30, 179),
    ombroMira: numero('ombroMira', 0, 2),
    distanciaMira: numero('distanciaMira', 0.3, 10),
    alturaPivoMira: numero('alturaPivoMira', 0, 3),
    fovMiraDelta: numero('fovMiraDelta', -30, 30),
    sensibilidadeMira: numero('sensibilidadeMira', 0, 2),
    taxaTrocaOmbro: numero('taxaTrocaOmbro', 0, 60),
    taxaMiraEntrada: numero('taxaMiraEntrada', 0, 60),
    taxaMiraSaida: numero('taxaMiraSaida', 0, 60),
    ladoOmbro: lerCamera(bruto, 'ladoOmbro'),
  };
  for (const chave of ['fovKick', 'pitchLadeira', 'bobCorrida',
    'dipPouso', 'leanStrafe', 'dipVeiculo', 'shakeColisao',
    'fovFreio', 'miraAtiva', 'trocaOmbroAtiva',
    'avatarSegueCameraParado', 'entradaOmbroMira'])
    P[chave] = booleano(chave);
  if (P.distanciaMax < P.distanciaMin) P.distanciaMax = P.distanciaMin;
  P.distancia = clamp(P.distancia, P.distanciaMin, P.distanciaMax);
  if (P.pitchMax < P.pitchMin) P.pitchMax = P.pitchMin;
  return P;
}

// Resolve a posição da câmera de terceira pessoa. `raycast(origem, direcao,
// alcance)` devolve a distância até a primeira geometria sólida ou null; sem
// ele a câmera não colide (testes e modo de depuração).
export function resolverTerceiraPessoa(opcoes = {}) {
  // Opções null (config/save) valem o padrão declarado que {} já
  // produzia, sem TypeError opaco na desestruturação — mesma régua
  // dos núcleos irmãos (chase/bob/lean/mira).
  let alvo = lerCamera(opcoes, 'alvo');
  let yaw = lerCamera(opcoes, 'yaw');
  let pitch = lerCamera(opcoes, 'pitch');
  let distancia = lerCamera(opcoes, 'distancia');
  let ombro = lerCamera(opcoes, 'ombro');
  if (ombro === undefined) ombro = PARAMETROS_TP.ombro;
  let alturaPivo = lerCamera(opcoes, 'alturaPivo');
  if (alturaPivo === undefined) alturaPivo = PARAMETROS_TP.alturaPivo;
  let margem = lerCamera(opcoes, 'margem');
  if (margem === undefined) margem = PARAMETROS_TP.margem;
  let distanciaMinColisao = lerCamera(opcoes, 'distanciaMinColisao');
  if (distanciaMinColisao === undefined)
    distanciaMinColisao = PARAMETROS_TP.distanciaMinColisao;
  const raycast = lerCamera(opcoes, 'raycast') ?? null;
  // Entrada não-finita/absurda (raycast/settings) cai no padrão/faixa,
  // nunca em NaN nem a 1e308 m: posição assim some com a câmera e não
  // se recupera sozinha. Faixas generosas sobre os valores vigentes
  // (distância ≤7,5, ombro ≤0,75+extras, margem 0,28).
  yaw = faixa(yaw, 0, -1e6, 1e6);
  pitch = faixa(pitch, 0, -Math.PI, Math.PI);
  distancia = faixa(distancia, PARAMETROS_TP.distancia, 0, 100);
  ombro = faixa(ombro, 0, -5, 5);
  alturaPivo = faixa(alturaPivo, PARAMETROS_TP.alturaPivo, 0, 10);
  margem = faixa(margem, PARAMETROS_TP.margem, 0, 2);
  distanciaMinColisao = faixa(distanciaMinColisao, 0, 0, 100);
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const direita = [cy, 0, -sy];
  const frente = [-sy * cp, sp, -cy * cp];
  const alvoSaneado = pontoCamera(alvo);
  const cabeca = [alvoSaneado[0], alvoSaneado[1] + alturaPivo, alvoSaneado[2]];
  // 1) ombro: a câmera só desloca para o lado até onde há espaço livre
  let lado = ombro;
  if (raycast && ombro !== 0) {
    const sinal = Math.sign(ombro);
    const alcance = Math.abs(ombro) + margem;
    const hit = hitNoAlcance(consultarRaycast(raycast, cabeca, [direita[0] * sinal, 0, direita[2] * sinal], alcance), alcance);
    if (hit != null) lado = sinal * Math.max(0, hit - margem);
  }
  const pivo = [cabeca[0] + direita[0] * lado, cabeca[1], cabeca[2] + direita[2] * lado];
  // 2) recuo: encurta até a primeira parede/chão/prédio atrás do pivô
  const atras = [-frente[0], -frente[1], -frente[2]];
  let d = distancia, colidiu = false;
  if (raycast) {
    const alcance = distancia + margem;
    const hit = hitNoAlcance(consultarRaycast(raycast, pivo, atras, alcance), alcance);
    if (hit != null) { d = Math.min(distancia, Math.max(distanciaMinColisao, hit - Math.min(margem, hit * 0.5))); colidiu = d < distancia - 1e-6; }
  }
  let pos = [pivo[0] + atras[0] * d, pivo[1] + atras[1] * d, pivo[2] + atras[2] * d];
  // 3) segurança: o segmento cabeça → câmera também precisa estar livre (canto
  // entre o ombro e a parede). Se não estiver, recolhe a câmera por esse raio.
  if (raycast) {
    const v = [pos[0] - cabeca[0], pos[1] - cabeca[1], pos[2] - cabeca[2]], L = Math.hypot(v[0], v[1], v[2]);
    if (L > 1e-6) {
      const u = [v[0] / L, v[1] / L, v[2] / L], alcance = L + margem;
      const hit = hitNoAlcance(consultarRaycast(raycast, cabeca, u, alcance), alcance);
      if (hit != null && hit < L + Math.min(margem, hit * 0.5)) {
        const nl = Math.max(0, hit - Math.min(margem, hit * 0.5));
        pos = [cabeca[0] + u[0] * nl, cabeca[1] + u[1] * nl, cabeca[2] + u[2] * nl];
        d = Math.hypot(pos[0] - pivo[0], pos[1] - pivo[1], pos[2] - pivo[2]); colidiu = true;
      }
    }
  }
  return { pos, pivo, distancia: d, ombro: lado, colidiu, frente, ate_cabeca: Math.hypot(pos[0] - cabeca[0], pos[1] - cabeca[1], pos[2] - cabeca[2]) };
}

// Adaptador de raycast para o Rapier do jogo (physics.world). Ignora o corpo do
// jogador. RAPIER é passado para o módulo não importar o vendor (testável).
export function criarRaycastRapier(world, RAPIER, opcoes) {
  const ignorarCorpo = lerCamera(opcoes, 'ignorarCorpo') ?? null;
  return (origem, direcao, alcance) => {
    const ray = new RAPIER.Ray({ x: origem[0], y: origem[1], z: origem[2] }, { x: direcao[0], y: direcao[1], z: direcao[2] });
    const hit = world.castRay(ray, alcance, true, undefined, undefined, undefined, ignorarCorpo ?? undefined);
    return hit ? hit.timeOfImpact ?? hit.toi ?? null : null;
  };
}

// --- Colisão da câmera chase do veículo (onda 2, nº 10) ---
// A chase entrega posição absoluta (cameraChase em veiculoCore.js: distância
// horizontal + altura, com ré/dolly), então o reuso da câmera a pé é do
// mecanismo, não do resolverTerceiraPessoa: mesmo contrato de raycast, mesma
// margem, aproximação instantânea e retorno suave. Carros de tráfego têm
// cuboid Rapier e encurtam a câmera como obstrução legítima (igual a pé);
// o pulso de carro passando atrás é fundido pela espera antes de afastar.
export const PARAMETROS_CHASE = Object.freeze({
  margem: PARAMETROS_TP.margem,   // 0,28 m — mesma folga da câmera a pé
  alturaAncora: 1.7,              // m acima da base do carro (teto ≈1,51 m)
  distanciaMinima: 2.2,           // m; referencia da rampa de elevacao (nao e piso: parede colada encurta abaixo, sem penetrar)
  elevacaoMax: 1.5,               // m extras de subida quando o encurtamento é forte
  taxaRetorno: 5,                 // /s — mesmo afastamento suave da câmera a pé
  esperaRetornoS: 0.2,            // s de espera antes de afastar (anti-pulso do tráfego)
});

// Posição a `distancia` da âncora ao longo da direção, mais a elevação de
// encurtamento forte: zero enquanto resta mais da metade do segmento livre,
// subindo contínuo até elevacaoMax quando a distância bate no mínimo (beco/
// ré contra fachada: sobe por cima do teto em vez de enfiar na carroceria).
export function posicaoSegmentoChase(opcoes = {}) {
  let ancora = lerCamera(opcoes, 'ancora');
  const direcaoBruta = lerCamera(opcoes, 'direcao');
  let direcao = [lerCamera(direcaoBruta, 0), lerCamera(direcaoBruta, 1),
    lerCamera(direcaoBruta, 2)];
  let distancia = lerCamera(opcoes, 'distancia');
  let distanciaDesejada = lerCamera(opcoes, 'distanciaDesejada');
  let distanciaMinima = lerCamera(opcoes, 'distanciaMinima');
  if (distanciaMinima === undefined)
    distanciaMinima = PARAMETROS_CHASE.distanciaMinima;
  let elevacaoMax = lerCamera(opcoes, 'elevacaoMax');
  if (elevacaoMax === undefined) elevacaoMax = PARAMETROS_CHASE.elevacaoMax;
  // Parâmetro/direção inválidos não podem pôr NaN/Infinity na posição:
  // direção renormalizada escalando pelo maior componente (1e308
  // estourava o hypot), distâncias/elevacao nas faixas declaradas.
  ancora = pontoCamera(ancora);
  const maior = Math.max(Math.abs(direcao[0]) || 0,
    Math.abs(direcao[1]) || 0, Math.abs(direcao[2]) || 0);
  const bruto = maior > 0
    ? [direcao[0] / maior, direcao[1] / maior, direcao[2] / maior] : [0, 0, 0];
  const norma = Math.hypot(bruto[0], bruto[1], bruto[2]);
  direcao = norma > 0 ? bruto.map((c) => c / norma) : [0, 0, 0];
  distancia = faixa(distancia, 0, 0, 1000);
  distanciaDesejada = faixa(distanciaDesejada, distancia, 0, 1000);
  distanciaMinima = faixa(distanciaMinima,
    PARAMETROS_CHASE.distanciaMinima, 0, 1000);
  elevacaoMax = faixa(elevacaoMax, PARAMETROS_CHASE.elevacaoMax, 0, 5);
  const metade = distanciaDesejada * 0.5;
  const denominador = Math.max(metade - distanciaMinima, 1e-6);
  const elevacao = elevacaoMax * clamp((metade - distancia) / denominador, 0, 1);
  return { pos: [ancora[0] + direcao[0] * distancia,
      ancora[1] + direcao[1] * distancia + elevacao,
      ancora[2] + direcao[2] * distancia],
    elevacao };
}

// Encurta o segmento ancora→destino até a primeira obstrução menos a margem.
// Sem raycast (null) devolve o destino intacto — fail-open declarado, igual
// à câmera a pé; quem chama declara a ausência no snapshot.
export function resolverSegmentoCamera(opcoes = {}) {
  let ancora = lerCamera(opcoes, 'ancora');
  let destino = lerCamera(opcoes, 'destino');
  let margem = lerCamera(opcoes, 'margem');
  if (margem === undefined) margem = PARAMETROS_CHASE.margem;
  let distanciaMinima = lerCamera(opcoes, 'distanciaMinima');
  if (distanciaMinima === undefined)
    distanciaMinima = PARAMETROS_CHASE.distanciaMinima;
  let elevacaoMax = lerCamera(opcoes, 'elevacaoMax');
  if (elevacaoMax === undefined) elevacaoMax = PARAMETROS_CHASE.elevacaoMax;
  const raycast = lerCamera(opcoes, 'raycast') ?? null;
  ancora = pontoCamera(ancora); destino = pontoCamera(destino);
  margem = faixa(margem, PARAMETROS_CHASE.margem, 0, 2);
  distanciaMinima = faixa(distanciaMinima,
    PARAMETROS_CHASE.distanciaMinima, 0, 1000);
  elevacaoMax = faixa(elevacaoMax, PARAMETROS_CHASE.elevacaoMax, 0, 5);
  const v = [destino[0] - ancora[0], destino[1] - ancora[1], destino[2] - ancora[2]];
  const L = Math.hypot(v[0], v[1], v[2]);
  if (L < 1e-6) return { pos: destino.slice(), ancora: ancora.slice(), direcao: [0, 0, 0],
    distancia: 0, distanciaDesejada: 0, colidiu: false, hit: null, elevacao: 0 };
  const direcao = [v[0] / L, v[1] / L, v[2] / L];
  let d = L, hit = null;
  if (raycast) {
    // Hit negativo ou além do alcance não é obstrução provada: antes
    // o negativo colapsava a câmera na âncora declarando colisão.
    hit = hitNoAlcance(consultarRaycast(raycast, ancora, direcao, L + margem), L + margem);
    if (hit != null) {
      // Nao-penetracao manda: d nunca passa de hit - margem, nem com a
      // parede colada (hit < distanciaMinima encurta abaixo do minimo e
      // a elevacao de posicaoSegmentoChase sobe por cima do teto).
      // min(margem, hit·0,5): parede colada na ancora nao gera margem
      // negativa. distanciaMinima NAO e piso de distancia: e so a
      // referencia da rampa de elevacao.
      d = Math.min(L, Math.max(0, hit - Math.min(margem, hit * 0.5)));
    }
  }
  const { pos, elevacao } = posicaoSegmentoChase({ ancora, direcao, distancia: d,
    distanciaDesejada: L, distanciaMinima, elevacaoMax });
  return { pos, ancora: ancora.slice(), direcao, distancia: d, distanciaDesejada: L,
    colidiu: d < L - 1e-6, hit, elevacao };
}

// Suavização da distância da chase (estado no chamador, como re/headingCam):
// aproxima instantâneo (nunca atravessar), afasta suave após espera curta
// (anti-pulso: carro passando atrás não faz a câmera respirar). Primeiro
// quadro sem estado (distancia null) adota o alvo sem suavizar.
export function passoDistanciaChase(estado, distanciaAlvo, dt, parametros = PARAMETROS_CHASE) {
  // Estado/parâmetros envenenados não podem furar o anti-pulso nem
  // gerar NaN: espera NaN comparava falso e afastava no mesmo quadro;
  // taxa NaN punha distancia NaN no estado p/ sempre.
  const alvo = faixa(distanciaAlvo, 0, 0, 1000);
  const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
  const distanciaEstado = lerCamera(estado, 'distancia');
  if (!Number.isFinite(distanciaEstado)) return { distancia: alvo, espera: 0 };
  const atual = clamp(distanciaEstado, 0, 1000);
  // alvo <= atual: aproxima já (ou mantém) e zera a espera — ela só conta
  // com o caminho livre, senão o tempo encostado na parede "pagaria" a
  // espera e o anti-pulso não fundiria passagens de tráfego
  if (alvo <= atual) return { distancia: alvo, espera: 0 };
  const esperaEstado = lerCamera(estado, 'espera');
  const esperaAnterior = Number.isFinite(esperaEstado) && esperaEstado > 0
    ? Math.min(esperaEstado, 60) : 0;
  const espera = esperaAnterior + passo;
  const esperaRetornoS = faixa(lerCamera(parametros, 'esperaRetornoS'),
    PARAMETROS_CHASE.esperaRetornoS, 0, 5);
  if (espera <= esperaRetornoS) return { distancia: atual, espera };
  const taxaRetorno = faixa(lerCamera(parametros, 'taxaRetorno'),
    PARAMETROS_CHASE.taxaRetorno, 0, 60);
  const distancia = Math.min(alvo,
    atual + (alvo - atual) * (1 - Math.exp(-passo * taxaRetorno)));
  return { distancia, espera };
}

export function criarCameraModos(opcoes = {}) {
  // Opcoes/parametros null = padrao declarado, sem TypeError na
  // desestruturacao nem na leitura do ladoOmbro salvo.
  const camera = lerCamera(opcoes, 'camera');
  const topDown = lerCamera(opcoes, 'topDown');
  const avatar = lerCamera(opcoes, 'avatar') ?? null;
  const raycast = lerCamera(opcoes, 'raycast') ?? null;
  const domElement = lerCamera(opcoes, 'domElement') ?? null;
  const parametros = lerCamera(opcoes, 'parametros') ?? {};
  if (!camera || !topDown) throw new Error('criarCameraModos exige camera e topDown (cameraTopDown.js)');
  const P = parametrosValidosTP(parametros);
  const st = {
    modo: lerCamera(topDown, 'active') === true ? 'top-down' : 'primeira-pessoa', distancia: P.distancia, distSuave: P.distancia, alvoSuave: null,
    blend: null, yawAjustado: 0, colidiu: false, ultimoResolvido: null, trocas: 0, chaseAuto: criarEstadoChaseAuto(), chase: null,
    fovPitch: criarEstadoFovPitch(), fovSnap: null, fovBase: null, fovAplicado: null, pitchExtraAplicado: 0,
    bob: criarEstadoBob(), bobSnap: null,
    lean: criarEstadoLean(), leanSnap: null, veiculoOcupado: false,
    impacto: criarEstadoImpacto(), impactoSnap: null,
    ombroMira: criarEstadoOmbroMira({ ladoOmbro: P.ladoOmbro ?? 1,
      parametros: { ombro: P.ombro } }),
    ombroMiraSaida: null, miraPressionado: false, pausado: false, disposed: false,
  };
  const parametrosMira = () => ({ ombro: P.ombro, ombroMira: P.ombroMira,
    distanciaMira: P.distanciaMira, alturaPivo: P.alturaPivo,
    alturaPivoMira: P.alturaPivoMira, fovMiraDelta: P.fovMiraDelta,
    sensibilidadeMira: P.sensibilidadeMira,
    taxaTrocaOmbro: P.taxaTrocaOmbro, taxaMiraEntrada: P.taxaMiraEntrada,
    taxaMiraSaida: P.taxaMiraSaida, miraAtiva: P.miraAtiva,
    trocaOmbroAtiva: P.trocaOmbroAtiva,
    avatarSegueCameraParado: P.avatarSegueCameraParado });
  // Passo ombro/mira fora da 3ª a pé: contexto inválido cancela a mira
  // (fail-closed) e o ombro suave continua assentando no lado ativo.
  function passoOmbroMiraFora(dt, modoAgua) {
    st.ombroMiraSaida = passoOmbroMira(st.ombroMira, { dt,
      pressionado: false, distanciaBase: st.distancia,
      contexto: { modo: st.modo, veiculoOcupado: st.veiculoOcupado,
        modoAgua, pausado: false, pointerLock: false },
      parametros: parametrosMira() });
    return st.ombroMiraSaida;
  }
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  // Fotografia protegida do alvo/posAvatar: array cru era devolvido
  // por referencia e relido rio abaixo (indice mutante validava um
  // ponto e a camera ia p/ outro; indice/x hostil ou alvo null
  // derrubava o update no loop). Cada coordenada lida 1x; ilegivel
  // vale ausente e os nucleos/alvoSuavizado declaram o degradado.
  const toArr = (t) => {
    let ehArray = false;
    try { ehArray = Array.isArray(t); } catch { ehArray = false; }
    return ehArray
      ? [lerCamera(t, 0), lerCamera(t, 1), lerCamera(t, 2)]
      : [lerCamera(t, 'x'), lerCamera(t, 'y'), lerCamera(t, 'z')];
  };
  // Avatar quebrado nao mata o quadro da camera: metodo ilegivel/
  // nao-funcao ou update que lanca vale sem atualizar o avatar
  // neste quadro, com a camera ja posicionada pelo ramo.
  const atualizarAvatar = (pos, visivel, dt, opcoes) => {
    const fn = lerCamera(avatar, 'update');
    if (typeof fn !== 'function') return;
    try { fn.call(avatar, pos, visivel, dt, opcoes); } catch { /* declarado */ }
  };
  // Top-down injetado quebrado nao mata troca/quadro/snapshot:
  // metodo ilegivel/nao-funcao ou que lanca vale sem delegar
  // declarado (mesma regua do avatar acima), e o snapshot e
  // fotografado so nos campos do contrato (cameraTopDown.js),
  // campo a campo uma unica vez — yaw NaN/hostil envenenava a
  // rotacao/posicao da camera ao sair do top-down, sem volta.
  const chamarTopDown = (metodo, ...args) => {
    const fn = lerCamera(topDown, metodo);
    if (typeof fn !== 'function') return undefined;
    try { return fn.apply(topDown, args); } catch { return undefined; }
  };
  const snapshotTopDown = () => {
    const bruto = chamarTopDown('snapshot');
    if (!bruto || typeof bruto !== 'object') return null;
    const numero = (campo) => {
      const valor = lerCamera(bruto, campo);
      return Number.isFinite(valor) ? valor : null;
    };
    const vetor = (campo) => {
      const valor = lerCamera(bruto, campo);
      let ehArray = false;
      try { ehArray = Array.isArray(valor); } catch { ehArray = false; }
      return ehArray ? pontoCamera(valor) : null;
    };
    const modoBruto = lerCamera(bruto, 'mode');
    const ativoBruto = lerCamera(bruto, 'active');
    // Modo so vale o vocabulario SSOT (MODOS): texto inventado/
    // gigante do top-down injetado fingia proveniencia e inchava
    // o snapshot serializado; fora dele vale null declarado.
    return { mode: MODOS.includes(modoBruto) ? modoBruto : null,
      active: typeof ativoBruto === 'boolean' ? ativoBruto : null,
      height: numero('height'), heightEfetiva: numero('heightEfetiva'),
      zoomAuto: numero('zoomAuto'),
      yaw: faixa(lerCamera(bruto, 'yaw'), 0, -1e6, 1e6),
      transition: numero('transition'), target: vetor('target'),
      antecipacao: vetor('antecipacao'),
      velocidadeAlvo: numero('velocidadeAlvo') };
  };

  // Camera injetada quebrada nao mata troca/quadro/snapshot:
  // getter hostil em position/quaternion/rotation/fov ou escrita
  // que lanca (congelado) derrubava ir/update/shake com o erro
  // cru. Leitura e fotografia protegida campo a campo, uma vez
  // (ilegivel vale o padrao declarado: origem/identidade/sem
  // FOV provado); escrita e campo a campo protegida, e o que nao
  // entrou nao e fingido — o quadro segue com o resto sao.
  const escreverCamera = (obj, campo, valor) => {
    try { obj[campo] = valor; return true; } catch { return false; }
  };
  const tentarCamera = (obj, metodo, ...args) => {
    const fn = lerCamera(obj, metodo);
    if (typeof fn !== 'function') return false;
    try { fn.apply(obj, args); return true; } catch { return false; }
  };
  const posicaoFotoCamera = () => {
    const p = lerCamera(camera, 'position');
    return new THREE.Vector3(coordCamera(lerCamera(p, 'x')),
      coordCamera(lerCamera(p, 'y'), 5000),
      coordCamera(lerCamera(p, 'z')));
  };
  const quaternionFotoCamera = () => {
    const q = lerCamera(camera, 'quaternion');
    const componente = (campo, padrao) =>
      faixa(lerCamera(q, campo), padrao, -1, 1);
    const foto = new THREE.Quaternion(componente('x', 0),
      componente('y', 0), componente('z', 0), componente('w', 1));
    return foto.lengthSq() > 1e-12 ? foto.normalize()
      : new THREE.Quaternion();
  };
  const escreverPosicaoCamera = (x, y, z) => {
    const p = lerCamera(camera, 'position');
    if (!p || typeof p !== 'object') return false;
    return [escreverCamera(p, 'x', x), escreverCamera(p, 'y', y),
      escreverCamera(p, 'z', z)].every(Boolean);
  };
  const escreverQuaternionCamera = (q) => {
    const destino = lerCamera(camera, 'quaternion');
    if (!destino || typeof destino !== 'object') return false;
    // Atomico via copy: campo a campo, a sincronizacao
    // rotation<->quaternion do THREE real desfaz a escrita
    // parcial a cada campo e a orientacao volta a anterior.
    if (tentarCamera(destino, 'copy', q)) return true;
    return ['x', 'y', 'z', 'w']
      .map((campo) => escreverCamera(destino, campo, q[campo]))
      .every(Boolean);
  };
  const fovFotoCamera = () => {
    const valor = lerCamera(camera, 'fov');
    return Number.isFinite(valor) ? clamp(valor, 1, 179) : null;
  };

  const ouvintes = [];
  // Fronteira de entrada (SSOT dialogoFoco): domElement com
  // addEventListener hostil/quebrado vale sem ouvinte declarado,
  // nao derruba a criacao — mesma regua do top-down irmao. So
  // ouvinte que ligou entra na lista do dispose.
  const ouvir = (alvo, tipo, fn, opcoes) => {
    if (!ligarOuvinte(alvo, tipo, fn, opcoes)) return false;
    ouvintes.push([alvo, tipo, fn, opcoes]);
    return true;
  };
  // UI modal aberta bloqueia a entrada da câmera. st.pausado sozinho
  // não basta: no loop real o animate retorna com pausa/ajuda/menu
  // abertos e o update nunca é chamado com pausado:true — o V (keydown
  // global, atravessa o overlay) trocava o ombro atrás da pausa, sem
  // salvar (desync). O `hidden` dos overlays é a SSOT da UI; sem
  // overlay no documento (lab/teste) vale só o st.pausado declarado.
  const uiAberta = () => {
    if (st.pausado) return true;
    const doc = documentoElemento(domElement);
    if (!doc) return false;
    return ['#pause-menu', '#help-screen', '#tela-inicio'].some((s) => {
      const el = consultarElemento(doc, s);
      return el != null && campoEvento(el, 'hidden') !== true;
    });
  };
  // roda do mouse = zoom da 3ª pessoa (no top-down o cameraTopDown.js já trata);
  // pausado/menu/ajuda não zoomam atrás da UI
  // dispose terminal: handler ja enfileirado e update/set tardios nao
  // zoomam, trocam ombro/modo nem movem a camera pela instancia morta.
  const domOuve = ouvir(domElement, 'wheel', (e) => {
    // deltaMode normalizado (SSOT cameraVocabulario): Firefox manda
    // linhas, nao pixels — cru, o zoom morria fora do Chrome.
    // Campo do evento ilegivel vale sem zoom declarado.
    const delta = deltaRodaPixels(campoEvento(e, 'deltaY'),
      campoEvento(e, 'deltaMode'));
    if (st.disposed || st.modo !== 'terceira-pessoa' || uiAberta()
      || delta == null) return;
    impedirEvento(e);
    st.distancia = clamp(st.distancia * Math.exp(delta * 0.0011), P.distanciaMin, P.distanciaMax);
  }, { passive: false });

  // Entrada ombro/mira (19A): V troca o ombro, segurar o botão direito
  // mira — só em terceira pessoa a pé (o núcleo valida o resto e
  // cancela fail-closed sem pointer lock/pausa/água). Blur e soltar
  // fora da janela limpam o botão: mira nunca fica presa. O menu de
  // contexto só é suprimido na 3ª pessoa, onde o botão é da mira.
  if (P.entradaOmbroMira && domOuve) {
    ouvir(domElement, 'mousedown', (e) => {
      if (!st.disposed && campoEvento(e, 'button') === 2
        && st.modo === 'terceira-pessoa' && !uiAberta())
        st.miraPressionado = true;
    });
    ouvir(domElement, 'contextmenu', (e) => {
      if (!st.disposed && st.modo === 'terceira-pessoa' && !uiAberta())
        impedirEvento(e);
    });
    ouvir(globalThis, 'mouseup', (e) => {
      if (campoEvento(e, 'button') === 2) st.miraPressionado = false;
    });
    ouvir(globalThis, 'blur', () => { st.miraPressionado = false; });
    // Trocar de aba nao dispara blur e o mouseup de fora nunca chega:
    // sem limpar na visibilidade, voltar p/ a aba encontrava a mira
    // presa no botao ja solto (mesma regra do jogador/veiculo).
    ouvir(documentoElemento(domElement) ?? lerCamera(globalThis, 'document'),
      'visibilitychange', () => { st.miraPressionado = false; });
    ouvir(globalThis, 'keydown', (e) => {
      // Pausado/menu/ajuda: V não troca às escondidas (a persistência
      // do main também está bloqueada aí — trocaria sem salvar).
      // Flag coagida ('false' truthy) nao engole o V.
      if (st.disposed || campoEvento(e, 'code') !== 'KeyV'
        || campoEvento(e, 'repeat') === true
        || campoEvento(e, 'metaKey') === true
        || campoEvento(e, 'ctrlKey') === true
        || campoEvento(e, 'altKey') === true
        || uiAberta()) return;
      trocarOmbroCore(st.ombroMira,
        { modo: st.modo, veiculoOcupado: st.veiculoOcupado }, parametrosMira());
    });
  }
  // Pointer lock real quando o chamador não declara: o elemento da
  // cena é o mesmo que o PointerLockControls trava no main.
  const pointerLockReal = () => domElement != null
    && campoEvento(documentoElemento(domElement), 'pointerLockElement')
      === domElement;

  function orientacaoDaCamera() {
    euler.setFromQuaternion(quaternionFotoCamera(), 'YXZ');
    return { yaw: euler.y, pitch: euler.x };
  }
  function aplicarOrientacao(yaw, pitch, roll = 0) {
    const rotation = lerCamera(camera, 'rotation');
    if (rotation && typeof rotation === 'object') {
      escreverCamera(rotation, 'order', 'YXZ');
      if (tentarCamera(rotation, 'set', pitch, yaw, roll)) return;
      const entrou = [escreverCamera(rotation, 'x', pitch),
        escreverCamera(rotation, 'y', yaw),
        escreverCamera(rotation, 'z', roll)].every(Boolean);
      if (entrou) return;
    }
    // Sem rotation provavel, a orientacao entra pelo quaternion
    // fotografado (o THREE real ressincroniza a rotation dele).
    escreverQuaternionCamera(new THREE.Quaternion()
      .setFromEuler(euler.set(pitch, yaw, roll, 'YXZ')));
  }

  // Bob de corrida + landing dip (cameraBobCore), só em 1ª pessoa a pé:
  // roll/pitch aplicados aqui; o deslocamento de posição quem soma é o
  // main (deslocamentoBobMundo), porque é ele que sincroniza a câmera
  // nos olhos neste modo. Nos outros contextos o núcleo decai neutro.
  function atualizarBob(dt, alvo, contexto) {
    st.bobSnap = passoBob(st.bob, { alvo, dt, contexto,
      bobAtivo: P.bobCorrida, dipAtivo: P.dipPouso });
    return st.bobSnap;
  }

  // Lean lateral ao strafar + dip ao entrar/sair do veículo
  // (cameraLeanCore). A ocupação é observada em todos os contextos
  // para a transição disparar uma única vez; no top-down o contexto
  // é neutro e não há dip visual.
  function atualizarLean(dt, alvo, yaw, contexto, veiculoOcupado) {
    st.veiculoOcupado = veiculoOcupado;
    st.leanSnap = passoLean(st.lean, { alvo, yaw, dt, contexto, veiculoOcupado,
      leanAtivo: P.leanStrafe, dipAtivo: P.dipVeiculo });
    return st.leanSnap;
  }

  // FOV kick + pitch de ladeira (cameraFovPitchCore). Escritor único do
  // camera.fov em todos os contextos (a pé, dirigindo, top-down): o FOV
  // base é do usuário (configurações escrevem camera.fov direto no main;
  // mudança externa é adotada como novo base) e o kick é extra temporário
  // com teto total. No top-down o contexto é neutro: o kick fecha e o
  // enquadramento volta ao base.
  // Shake de colisão + FOV de freio (cameraImpactoCore): impacto
  // próprio dirigindo (r12) e a bordo do barco (r17, contexto
  // 'barco', mais macio e sem FOV de freio); batida recebida conta
  // dirigindo (r15) e A PÉ (r16, só câmera sem empurrão); nadando
  // (r17, contexto 'nado') só a entrada na água sacode. No
  // top-down o contexto é neutro (decai sem disparar, igual ao
  // dip de veículo). O deslocamento do shake
  // entra no deslocamentoBobMundo (1ª/veículo) ou na posição da 3ª
  // a pé, e roll/pitch na decomposicaoShake.
  function atualizarImpacto(dt, alvo, contexto, batidaRecebida = null) {
    st.impactoSnap = passoImpacto(st.impacto, { alvo, dt, contexto,
      shakeAtivo: P.shakeColisao, freioAtivo: P.fovFreio,
      batidaRecebida: contexto === 'veiculo' || contexto === 'ape'
        ? batidaRecebida : null });
    return st.impactoSnap;
  }

  // Decomposicao pitch/roll do shake no quadro da camera (r14/r15,
  // reusada a pe na r16): longitudinal +1 (olhando p/ onde ia) =
  // mergulho de frente; -1 inverte p/ cabeca p/ tras. Recebida
  // (veiculo ou pedestre): a direcao e a do agressor empurrando; o
  // corpo vai com o empurrao (tranco segue a direcao), mas a cabeca
  // reage ao contrario — sinal invertido so aqui. Tetos totais por
  // clamp (roll 1,5°, pitch 1,7° = ruido 1,0° + mergulho 0,7°).
  function decomposicaoShake(yaw) {
    const snap = st.impactoSnap;
    if (!snap || (snap.roll === 0 && snap.pitch === 0 && !snap.impulso))
      return { pitch: 0, roll: 0 };
    let pitch = snap.pitch, roll = snap.roll;
    const dir = snap.direcaoImpacto;
    if (dir && snap.impulso > 0) {
      const sinal = String(snap.origemImpacto ?? '').startsWith('recebido') ? -1 : 1;
      const longitudinal = sinal * (dir[0] * -Math.sin(yaw) + dir[1] * -Math.cos(yaw));
      const lateral = sinal * (dir[0] * Math.cos(yaw) + dir[1] * -Math.sin(yaw));
      pitch = (snap.pitch + snap.mergulhoMagnitude)
        - snap.mergulhoMagnitude * longitudinal;
      roll = snap.roll - lateral * 0.017 * snap.impulso;
    }
    return { pitch: clamp(pitch, -0.03, 0.03), roll: clamp(roll, -0.026, 0.026) };
  }

  // Tranco do shake em mundo [x,z]: ruido lateral no quadro da
  // camera + tranco direcional ao longo da direcao do impacto.
  function trancoShakeMundo(yaw) {
    const lateral = st.impactoSnap?.deslocLateral ?? 0;
    const dir = st.impactoSnap?.direcaoImpacto;
    const tranco = dir ? (st.impactoSnap?.deslocDirecional ?? 0) : 0;
    return [Math.cos(yaw) * lateral + (dir ? dir[0] * tranco : 0),
      -Math.sin(yaw) * lateral + (dir ? dir[1] * tranco : 0)];
  }

  function atualizarFovPitch(dt, alvo, contexto) {
    const fatorMira = contexto === 'pe' ? (st.ombroMiraSaida?.fatorMira ?? 0) : 0;
    const snap = passoFovPitch(st.fovPitch, { alvo, dt, contexto,
      fatorMira, fovMiraDelta: P.fovMiraDelta });
    const fovAtual = fovFotoCamera();
    if (st.fovBase == null
      || (fovAtual != null && Math.abs(fovAtual - st.fovAplicado) > 0.05))
      st.fovBase = fovAtual ?? st.fovBase ?? 68;
    const kick = P.fovKick ? Math.min(snap.fovExtra, Math.max(0, P.fovMaxTotal - st.fovBase)) : 0;
    // frear forte fecha o FOV sobre o kick (líquido), com piso base-4,5
    const freio = P.fovFreio && contexto === 'veiculo' ? (st.impactoSnap?.fovFreio ?? 0) : 0;
    // Piso do freio (−4,5) não pode cortar o delta da mira (−12×blend).
    const extraEfetivo = Math.max(-4.5 + P.fovMiraDelta * fatorMira, kick + freio);
    const fovAlvo = st.fovBase + extraEfetivo;
    if (fovAtual == null || Math.abs(fovAlvo - fovAtual) > 0.01) {
      if (escreverCamera(camera, 'fov', fovAlvo))
        tentarCamera(camera, 'updateProjectionMatrix');
    }
    st.fovAplicado = fovFotoCamera() ?? fovAlvo;
    st.fovSnap = { ...snap, fovBase: st.fovBase, fovExtraEfetivo: extraEfetivo, fovFreio: freio };
    return st.fovSnap;
  }

  function ir(destino, alvo) {
    if (st.disposed) return st.modo;
    const novo = modoPorNome(destino, null);
    // Eco do destino pela régua SSOT (rotuloValorSeguro, teto de
    // 160 do diagnóstico): interpolar cru lançava TypeError com
    // sem-protótipo/Symbol/toString hostil — o erro declarado
    // virava o erro trocado — e texto gigante (storage/URL)
    // ecoava inteiro na mensagem.
    if (!novo || !MODOS.includes(novo)) throw new Error(
      `modo de câmera desconhecido: ${rotuloValorSeguro(destino).slice(0, 160)}`);
    if (novo === st.modo) return st.modo;
    const antes = st.modo;
    const from = posicaoFotoCamera(), fromQ = quaternionFotoCamera();
    const yawTopDown = snapshotTopDown()?.yaw ?? 0;
    // fronteira do top-down: delega ao cameraTopDown.js (guarda/restaura a orientação)
    if (antes === 'top-down') chamarTopDown('toggle', alvo);
    if (novo === 'top-down') chamarTopDown('toggle', alvo);
    st.modo = novo; st.trocas++; reiniciarChaseAuto(st.chaseAuto); st.chase = null; st.pitchExtraAplicado = 0;
    reiniciarBob(st.bob); st.bobSnap = null;
    reiniciarLean(st.lean); st.leanSnap = null;
    reiniciarImpacto(st.impacto); st.impactoSnap = null;
    if (novo === 'top-down') { st.blend = null; }
    else {
      // saindo do top-down mantém o rumo que o jogador estava vendo
      let yaw, pitch;
      if (antes === 'top-down') { yaw = yawTopDown; pitch = novo === 'terceira-pessoa' ? P.pitchInicial : 0; }
      else { ({ yaw, pitch } = orientacaoDaCamera()); if (novo === 'primeira-pessoa') pitch = clamp(pitch, -1.2, 1.2); }
      let yawAjustado = 0;
      if (novo === 'terceira-pessoa' && raycast && alvo) {
        // entrar com um prédio colado atrás deixaria a câmera colapsada na cabeça:
        // procura o rumo livre mais próximo (±90°, passo 15°) e avisa no snapshot
        const a = toArr(alvo), p0 = clamp(pitch, P.pitchMin, P.pitchMax), meta = Math.min(P.distancia, 2.6) * 0.9;
        const livre = (y) => resolverTerceiraPessoa({ alvo: a, yaw: y, pitch: p0, distancia: P.distancia, raycast, ombro: P.ombro,
          alturaPivo: P.alturaPivo, margem: P.margem, distanciaMinColisao: P.distanciaMinColisao }).ate_cabeca >= meta;
        if (!livre(yaw)) {
          for (let k = 1; k <= 6; k++) for (const sg of [1, -1]) { const y = yaw + sg * k * (Math.PI / 12); if (livre(y)) { yawAjustado = y - yaw; yaw = y; k = 99; break; } }
        }
      }
      st.yawAjustado = yawAjustado;
      aplicarOrientacao(yaw, novo === 'terceira-pessoa' ? clamp(pitch, P.pitchMin, P.pitchMax) : pitch);
      st.blend = { t: 0, from, fromQ, yaw, pitch: novo === 'terceira-pessoa' ? clamp(pitch, P.pitchMin, P.pitchMax) : pitch };
      st.alvoSuave = null; st.distSuave = P.distancia;
    }
    return st.modo;
  }

  function alvoSuavizado(alvo, dt) {
    // Quadro inválido não amostra: dt/alvo NaN ou Y absurdo (1e308)
    // envenenava alvoSuave[1] p/ sempre (lerp com NaN é NaN) e a
    // câmera da 3ª pessoa caía p/ o pivô no chão (y≈1,6) sem
    // recuperar nos quadros válidos seguintes — mesma régua do
    // alvoFinito do top-down (coord 50 km, altura 5 km).
    const passo = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
    const alvoOk = Number.isFinite(alvo?.[0]) && Math.abs(alvo[0]) <= 50000
      && Number.isFinite(alvo?.[1]) && Math.abs(alvo[1]) <= 5000
      && Number.isFinite(alvo?.[2]) && Math.abs(alvo[2]) <= 50000;
    const anteriorOk = Array.isArray(st.alvoSuave)
      && Number.isFinite(st.alvoSuave[0]) && Math.abs(st.alvoSuave[0]) <= 50000
      && Number.isFinite(st.alvoSuave[1]) && Math.abs(st.alvoSuave[1]) <= 5000
      && Number.isFinite(st.alvoSuave[2]) && Math.abs(st.alvoSuave[2]) <= 50000;
    if (!alvoOk) {
      if (!anteriorOk) st.alvoSuave = pontoCamera(alvo);
      return st.alvoSuave;
    }
    if (!anteriorOk || st.blend) {
      st.alvoSuave = [alvo[0], alvo[1], alvo[2]];
      return st.alvoSuave;
    }
    // XZ cola no jogador (sem atraso: a câmera nunca fica atrás de uma quina que
    // o jogador já passou); só o Y é suavizado, para o autostep de 0,24 m e as
    // escadas não sacudirem a imagem
    st.alvoSuave[0] = alvo[0]; st.alvoSuave[2] = alvo[2];
    st.alvoSuave[1] += (alvo[1] - st.alvoSuave[1])
      * (1 - Math.exp(-Math.max(passo, 0.001) * 9));
    return st.alvoSuave;
  }

  // Retorna true se o módulo posicionou a câmera neste quadro (top-down ou 3ª
  // pessoa); false = primeira pessoa/veículo: quem chama sincroniza como antes.
  function update(dt, alvo, opcoes) {
    if (st.disposed) return false;
    // Fronteira do quadro fotografada campo a campo: desestruturar
    // cru derrubava o animate com opcoes null ou getter hostil em
    // qualquer campo, apagando o sao ao lado. Ilegivel vale o
    // padrao declarado do campo; mutante e lido 1x.
    let veiculoOcupado = lerCamera(opcoes, 'veiculoOcupado');
    const posAvatar = lerCamera(opcoes, 'posAvatar') ?? null;
    const batidaRecebida = lerCamera(opcoes, 'batidaRecebida') ?? null;
    const batidaRecebidaPedestre =
      lerCamera(opcoes, 'batidaRecebidaPedestre') ?? null;
    const modoAgua = lerCamera(opcoes, 'modoAgua') ?? null;
    const miraPressionado = lerCamera(opcoes, 'miraPressionado') ?? null;
    let pointerLock = lerCamera(opcoes, 'pointerLock') ?? null;
    let pausado = lerCamera(opcoes, 'pausado');
    // So as chaves que o avatar le (avatarJogador) sao copiadas,
    // protegidas: spread cru invocava getter hostil de chave
    // desconhecida e derrubava o quadro.
    const avatarOpcoesBrutas = lerCamera(opcoes, 'avatarOpcoes');
    const avatarOpcoes = {};
    for (const chave of ['velocidade', 'grounded', 'velocityY',
      'yawForcado']) {
      const valor = lerCamera(avatarOpcoesBrutas, chave);
      if (valor !== undefined) avatarOpcoes[chave] = valor;
    }
    // dt quebrado não amostra: NaN envenenava alvoSuave/distSuave/
    // blend da 3ª pessoa p/ sempre (câmera no chão sem volta);
    // negativo rebobinava a transição. Mesma faixa dos núcleos
    // (0..0,25 s), que já clampam o dt que recebem daqui.
    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
    // Booleano coagido ('false' de settings/URL) invertia o contexto:
    // veiculoOcupado:'false' caia no ramo veiculo (avatar some, update
    // devolve false) e miraPressionado:'false' mirava sozinho. So
    // booleano de verdade liga, igual ao nucleo de mira.
    veiculoOcupado = veiculoOcupado === true;
    pausado = pausado === true;
    st.pausado = pausado;
    if (miraPressionado != null) st.miraPressionado = miraPressionado === true;
    if (pointerLock != null) pointerLock = pointerLock === true;
    // Sem declaração do chamador, vale o lock real do elemento (pausa/
    // ajuda soltam o mouse no main ⇒ mira cancela sozinha).
    if (pointerLock == null) pointerLock = pointerLockReal();
    const a = toArr(alvo), pa = posAvatar ? toArr(posAvatar) : a;
    // modo do runtime da água (main passa waterRuntime.mode):
    // BARCO/NADANDO/MERGULHO viram contexto do núcleo de impacto;
    // sem água ou 'A PÉ' segue o contexto a pé de sempre
    const contextoAgua = modoAgua === 'BARCO' ? 'barco'
      : (modoAgua === 'NADANDO' || modoAgua === 'MERGULHO') ? 'nado' : 'ape';
    if (st.modo === 'top-down') {
      atualizarImpacto(dt, a, 'neutro');
      atualizarFovPitch(dt, a, 'neutro'); atualizarBob(dt, a, 'neutro');
      atualizarLean(dt, a, snapshotTopDown()?.yaw ?? 0, 'neutro', veiculoOcupado);
      st.pitchExtraAplicado = 0;
      passoOmbroMiraFora(dt, modoAgua);
      chamarTopDown('update', dt, a);
      atualizarAvatar(pa, !veiculoOcupado, dt,
        { ...avatarOpcoes, modoAgua, miraBlend: 0 });
      return true;
    }
    if (st.modo === 'primeira-pessoa' || veiculoOcupado) {
      atualizarImpacto(dt, a, veiculoOcupado ? 'veiculo' : contextoAgua,
        veiculoOcupado ? batidaRecebida
          : contextoAgua === 'ape' ? batidaRecebidaPedestre : null);
      const snap = atualizarFovPitch(dt, a, veiculoOcupado ? 'veiculo' : 'pe');
      const snapBob = atualizarBob(dt, a,
        veiculoOcupado || st.modo !== 'primeira-pessoa' ? 'neutro' : 'pe');
      const snapLean = atualizarLean(dt, a, orientacaoDaCamera().yaw,
        veiculoOcupado ? 'veiculo' : 'pe', veiculoOcupado);
      if (veiculoOcupado) st.pitchExtraAplicado = 0; // pitch dirigindo é o lift do alvo no veiculoDirigivel
      else if (st.modo === 'primeira-pessoa') {
        // 1ª pessoa: pitch do mouse + antecipação da ladeira + dip do
        // pouso, sem realimentar (desconta o extra do quadro anterior);
        // roll é o balanço lateral do bob correndo
        const ori = orientacaoDaCamera();
        const pitchBase = ori.pitch - st.pitchExtraAplicado;
        // shake de batida a pe (r16) entra no pitch/roll e no
        // pitchExtraAplicado: o quadro seguinte desconta, sem
        // realimentar a orientacao do mouse
        const shake = decomposicaoShake(ori.yaw);
        const pitchEfetivo = clamp(pitchBase
          + (P.pitchLadeira ? snap.pitchExtra : 0) + snapBob.pitchDip
          + shake.pitch, -1.45, 1.45);
        aplicarOrientacao(ori.yaw, pitchEfetivo,
          snapBob.roll + snapLean.roll + shake.roll);
        st.pitchExtraAplicado = pitchEfetivo - pitchBase;
      }
      passoOmbroMiraFora(dt, modoAgua);
      atualizarAvatar(pa, st.modo === 'terceira-pessoa' && !veiculoOcupado, dt,
        { ...avatarOpcoes, modoAgua, miraBlend: 0 });
      if (st.blend && (st.modo === 'primeira-pessoa' || veiculoOcupado)) st.blend = null;
      return false;
    }
    // terceira pessoa a pé (ou a bordo/nadando: alvo segue o corpo)
    const ori = st.blend ? { yaw: st.blend.yaw, pitch: st.blend.pitch } : orientacaoDaCamera();
    // pitch base = mouse (desconta o extra de ladeira do quadro anterior);
    // o efetivo soma a antecipação e pode passar um fio dos limites
    const pitchBase = st.blend ? ori.pitch : ori.pitch - st.pitchExtraAplicado;
    const pitch = clamp(pitchBase, P.pitchMin, P.pitchMax);
    atualizarImpacto(dt, a, contextoAgua,
      contextoAgua === 'ape' ? batidaRecebidaPedestre : null);
    atualizarBob(dt, a, 'neutro');
    const snapLean = atualizarLean(dt, a, ori.yaw, 'terceira', false);
    // Ombro/mira (19A): extras espelham com o lado; distância manual e
    // zoom salvo nunca são escritos pela mira (só o alvo composto muda).
    const distManualBase = Math.min(P.distanciaMax,
      st.distancia * (st.chase?.fatorZoom ?? 1));
    st.ombroMiraSaida = passoOmbroMira(st.ombroMira, { dt,
      pressionado: st.miraPressionado, distanciaBase: distManualBase,
      extras: (st.chase?.ombroExtra ?? 0) + snapLean.ombroExtra,
      contexto: { modo: st.modo, veiculoOcupado: false, modoAgua,
        pausado, pointerLock },
      parametros: parametrosMira() });
    const snapFov = atualizarFovPitch(dt, a, 'pe');
    const pitchEfetivo = st.blend ? pitch
      : clamp(pitch + (P.pitchLadeira ? snapFov.pitchExtra : 0), P.pitchMin - 0.07, P.pitchMax + 0.07);
    const centro = alvoSuavizado(a, Math.max(dt, 0.001));
    // zoom auto correndo + antecipação lateral em curva (cameraChaseCore):
    // fator temporário sobre a distância manual, que nunca é escrita aqui
    st.chase = passoChaseAuto(st.chaseAuto, { alvo: a, yaw: ori.yaw, dt });
    // Recompõe com o chase deste quadro (o passo acima usou o anterior
    // só para o blend/FOV; ombro/distância finais são deste quadro).
    const distManual = Math.min(P.distanciaMax, st.distancia * st.chase.fatorZoom);
    const saidaMira = passoOmbroMira(st.ombroMira, { dt: 0,
      pressionado: st.miraPressionado, distanciaBase: distManual,
      extras: st.chase.ombroExtra + snapLean.ombroExtra,
      contexto: { modo: st.modo, veiculoOcupado: false, modoAgua,
        pausado, pointerLock },
      parametros: parametrosMira() });
    st.ombroMiraSaida = saidaMira;
    const ombroEfetivo = saidaMira.ombroEfetivo;
    const distAlvoComposta = saidaMira.distanciaAlvo;
    const r = resolverTerceiraPessoa({ alvo: centro, yaw: ori.yaw, pitch: pitchEfetivo, distancia: st.distSuave, raycast,
      ombro: ombroEfetivo, alturaPivo: saidaMira.alturaPivo, margem: P.margem, distanciaMinColisao: P.distanciaMinColisao });
    // aproxima instantâneo (nunca atravessar), afasta suave
    if (!Number.isFinite(st.distSuave)) {
      st.distSuave = faixa(st.distancia, PARAMETROS_TP.distancia, 0, 100);
    }
    const alvoDist = Math.min(distAlvoComposta, r.colidiu ? r.distancia : distAlvoComposta);
    if (alvoDist < st.distSuave) st.distSuave = alvoDist;
    else st.distSuave += (alvoDist - st.distSuave) * (1 - Math.exp(-dt * 5));
    const final = resolverTerceiraPessoa({ alvo: centro, yaw: ori.yaw, pitch: pitchEfetivo, distancia: Math.min(st.distSuave, distAlvoComposta), raycast,
      ombro: ombroEfetivo, alturaPivo: saidaMira.alturaPivo, margem: P.margem, distanciaMinColisao: P.distanciaMinColisao });
    st.colidiu = final.colidiu; st.ultimoResolvido = final;
    // shake de batida a pe (r16) na 3a: tranco na posicao (quem
    // posiciona e este modulo; o main nao soma deslocamento aqui)
    // e pitch/roll na orientacao, tetos do decomposicaoShake
    const shake3 = decomposicaoShake(ori.yaw);
    const tranco3 = trancoShakeMundo(ori.yaw);
    if (st.blend) {
      st.blend.t += dt / P.transicaoS;
      const k = suave(st.blend.t);
      const posBlend = st.blend.from.clone().lerp(v3(final.pos), k);
      escreverPosicaoCamera(posBlend.x + tranco3[0],
        posBlend.y + snapLean.dipVeiculo + (st.impactoSnap?.deslocY ?? 0),
        posBlend.z + tranco3[1]);
      euler.set(st.blend.pitch, st.blend.yaw, 0, 'YXZ');
      escreverQuaternionCamera(st.blend.fromQ.clone()
        .slerp(new THREE.Quaternion().setFromEuler(euler), k));
      if (shake3.pitch || shake3.roll) {
        tentarCamera(camera, 'rotateX', shake3.pitch);
        tentarCamera(camera, 'rotateZ', shake3.roll);
      }
      if (st.blend.t >= 1) { st.blend = null; aplicarOrientacao(ori.yaw, pitch); st.pitchExtraAplicado = 0; }
    } else {
      escreverPosicaoCamera(final.pos[0] + tranco3[0],
        final.pos[1] + snapLean.dipVeiculo + (st.impactoSnap?.deslocY ?? 0),
        final.pos[2] + tranco3[1]);
      aplicarOrientacao(ori.yaw, pitchEfetivo + shake3.pitch,
        snapLean.roll + shake3.roll);
      st.pitchExtraAplicado = pitchEfetivo + shake3.pitch - pitch;
    }
    atualizarAvatar(pa, final.ate_cabeca > P.distanciaAvatar, dt,
      { ...avatarOpcoes, modoAgua,
        miraBlend: saidaMira.miraBlend, yawCamera: ori.yaw,
        avatarSegueCameraParado: P.avatarSegueCameraParado });
    return true;
  }

  return {
    update,
    dispose() {
      if (st.disposed) return; st.disposed = true;
      for (const [alvo, tipo, fn, opcoes] of ouvintes) {
        desligarOuvinte(alvo, tipo, fn, opcoes);
      }
      ouvintes.length = 0;
      st.miraPressionado = false;
    },
    set: (modo, alvo) => ir(modo, alvo),
    cycle: (alvo) => ir(MODOS[(MODOS.indexOf(st.modo) + 1) % MODOS.length], alvo),
    get mode() { return st.modo; },
    get topDownActive() { return st.modo === 'top-down'; },
    get terceiraPessoa() { return st.modo === 'terceira-pessoa'; },
    get primeiraPessoa() { return st.modo === 'primeira-pessoa'; },
    // Deslocamento de posição em coordenadas do mundo para o main
    // somar após sincronizar a câmera: em 1ª pessoa a pé, bob +
    // lean lateral + dips (pouso e veículo); com veículo ocupado
    // (1ª/3ª), só o dip de entrar/sair — a posição é do
    // veiculoDirigivel. Na 3ª a pé quem posiciona é este módulo
    // (ombro/roll/dip já aplicados no update), então aqui só o dip
    // é exposto, sem somar de novo. Top-down: zero.
    deslocamentoBobMundo() {
      if (st.modo === 'top-down' || !st.leanSnap) return [0, 0, 0];
      if (st.veiculoOcupado) {
        // dip de entrar/sair + deslocamento do shake de colisão
        const { yaw } = orientacaoDaCamera();
        const tranco = trancoShakeMundo(yaw);
        return [tranco[0],
          st.leanSnap.dipVeiculo + (st.impactoSnap?.deslocY ?? 0),
          tranco[1]];
      }
      if (st.modo !== 'primeira-pessoa') {
        return [0, st.leanSnap.dipVeiculo, 0];
      }
      // 1a a pe: bob + lean + shake de batida recebida (r16)
      const { yaw } = orientacaoDaCamera();
      const lateral = (st.bobSnap?.lateral ?? 0) + st.leanSnap.deslocLateral;
      const tranco = trancoShakeMundo(yaw);
      return [Math.cos(yaw) * lateral + tranco[0],
        (st.bobSnap?.deslocamentoY ?? 0) + st.leanSnap.dipVeiculo
          + (st.impactoSnap?.deslocY ?? 0),
        -Math.sin(yaw) * lateral + tranco[1]];
    },
    // Roll/pitch do shake de colisão sobre a orientação que o
    // veiculoDirigivel acabou de aplicar (lookAt da chase): o main
    // chama logo após vehicle.syncCamera(dt). Sem trauma é no-op
    // exato; no top-down o contexto neutro nunca gera trauma.
    aplicarShakeVeiculo() {
      if (st.disposed) return;
      const { yaw } = orientacaoDaCamera();
      const shake = decomposicaoShake(yaw);
      if (!shake.pitch && !shake.roll) return;
      tentarCamera(camera, 'rotateX', shake.pitch);
      tentarCamera(camera, 'rotateZ', shake.roll);
    },
    // Ombro/mira (19A): entrada V/botão direito é deste módulo
    // (entradaOmbroMira); o elemento do retículo tem dono único no
    // main (gateia menu/pausa/overview) e lê reticuloVisivel daqui —
    // este módulo não escreve no DOM do retículo.
    trocarOmbro() {
      if (st.disposed) return st.ombroMira.ladoOmbro;
      return trocarOmbroCore(st.ombroMira,
        { modo: st.modo, veiculoOcupado: st.veiculoOcupado },
        parametrosMira());
    },
    setLadoOmbro(lado) {
      if (st.disposed) return st.ombroMira.ladoOmbro;
      return setLadoOmbroCore(st.ombroMira, lado, parametrosMira());
    },
    setMiraPressionado(pressionado) {
      if (st.disposed) return st.miraPressionado;
      st.miraPressionado = pressionado === true;
      return st.miraPressionado;
    },
    get ladoOmbro() { return st.ombroMira.ladoOmbro; },
    get miraBlend() { return st.ombroMira.miraBlend; },
    get reticuloVisivel() { return st.ombroMiraSaida?.reticuloVisivel ?? false; },
    get fatorSensibilidadeMira() {
      return st.ombroMiraSaida?.fatorSensibilidade ?? 1;
    },
    // Zoom/distância não-finitos não amostram: NaN gravado aqui
    // matava o zoom p/ sempre (clamp/exp com NaN são NaN) e o
    // snapshot declarava distancia NaN com a câmera no lugar.
    zoom(delta) {
      if (st.disposed || !Number.isFinite(delta)) return st.distancia;
      st.distancia = clamp(faixa(st.distancia, PARAMETROS_TP.distancia, 0, 100)
        * Math.exp(delta), P.distanciaMin, P.distanciaMax);
      return st.distancia;
    },
    setDistancia(v) {
      if (st.disposed || !Number.isFinite(v)) return;
      st.distancia = clamp(v, P.distanciaMin, P.distanciaMax);
      st.distSuave = Math.min(faixa(st.distSuave, st.distancia, 0, 100),
        st.distancia);
    },
    // Rodada 5 da tela de início: opções do menu inicial/pausa ligam e
    // desligam os efeitos de movimento ao vivo, sem recriar a câmera.
    // Só chaves booleanas conhecidas de PARAMETROS_TP entram; o resto é
    // ignorado (nunca inventa parâmetro). Desligar decai neutro pelos
    // próprios núcleos (bob/lean/shake), sem salto.
    setParametros(parcial = {}) {
      if (!st.disposed) for (const chave of ['fovKick', 'pitchLadeira', 'bobCorrida', 'dipPouso',
        'leanStrafe', 'dipVeiculo', 'shakeColisao', 'fovFreio',
        'miraAtiva', 'trocaOmbroAtiva', 'avatarSegueCameraParado']) {
        const valor = lerCamera(parcial, chave);
        if (typeof valor === 'boolean') P[chave] = valor;
      }
      return { fovKick: P.fovKick, pitchLadeira: P.pitchLadeira,
        bobCorrida: P.bobCorrida, dipPouso: P.dipPouso,
        leanStrafe: P.leanStrafe, dipVeiculo: P.dipVeiculo,
        shakeColisao: P.shakeColisao, fovFreio: P.fovFreio,
        miraAtiva: P.miraAtiva, trocaOmbroAtiva: P.trocaOmbroAtiva,
        avatarSegueCameraParado: P.avatarSegueCameraParado };
    },
    snapshot: () => ({ mode: st.modo, active: st.modo === 'top-down', trocas: st.trocas,
      parametros: { fovKick: P.fovKick, pitchLadeira: P.pitchLadeira,
        bobCorrida: P.bobCorrida, dipPouso: P.dipPouso,
        leanStrafe: P.leanStrafe, dipVeiculo: P.dipVeiculo,
        shakeColisao: P.shakeColisao, fovFreio: P.fovFreio,
        miraAtiva: P.miraAtiva, trocaOmbroAtiva: P.trocaOmbroAtiva,
        avatarSegueCameraParado: P.avatarSegueCameraParado },
      distancia: Math.round(st.distancia * 100) / 100,
      distanciaEfetiva: Math.round((st.ultimoResolvido?.ate_cabeca ?? st.distSuave) * 100) / 100, colidiu: st.colidiu, yawAjustadoGraus: Math.round(st.yawAjustado * 57.2958), emTransicao: Boolean(st.blend),
      chase: st.chase ? { fatorZoom: Math.round(st.chase.fatorZoom * 1000) / 1000,
        ombroExtra: Math.round(st.chase.ombroExtra * 1000) / 1000,
        velocidade: Math.round(st.chase.velocidade * 100) / 100,
        yawRate: Math.round(st.chase.yawRate * 1000) / 1000 } : null,
      fov: st.fovSnap ? { base: Math.round(st.fovSnap.fovBase * 10) / 10,
        extra: Math.round(st.fovSnap.fovExtraEfetivo * 100) / 100,
        atual: Math.round((fovFotoCamera() ?? st.fovAplicado
          ?? st.fovBase ?? 68) * 100) / 100,
        pitchExtraGraus: Math.round(st.fovSnap.pitchExtra * 57.2958 * 100) / 100,
        inclinacao: Math.round(st.fovSnap.inclinacao * 1000) / 1000,
        velocidade: Math.round(st.fovSnap.velocidade * 100) / 100,
        freio: Math.round((st.fovSnap.fovFreio ?? 0) * 100) / 100 } : null,
      impacto: st.impactoSnap ? { trauma: Math.round(st.impactoSnap.trauma * 1000) / 1000,
        rollGraus: Math.round(st.impactoSnap.roll * 57.2958 * 100) / 100,
        pitchGraus: Math.round(st.impactoSnap.pitch * 57.2958 * 100) / 100,
        deslocY: Math.round(st.impactoSnap.deslocY * 1000) / 1000,
        fovFreio: Math.round(st.impactoSnap.fovFreio * 100) / 100,
        desaceleracao: Math.round(st.impactoSnap.desaceleracao * 100) / 100,
        impactos: st.impactoSnap.impactos,
        impactosRecebidos: st.impactoSnap.impactosRecebidos ?? 0,
        ultimoRecebidoVel: Math.round((st.impactoSnap.ultimoRecebidoVel ?? 0) * 100) / 100,
        impactosRecebidosPedestre: st.impactoSnap.impactosRecebidosPedestre ?? 0,
        ultimoRecebidoPedestreVel: Math.round((st.impactoSnap.ultimoRecebidoPedestreVel ?? 0) * 100) / 100,
        impactosBarco: st.impactoSnap.impactosBarco ?? 0,
        ultimoBarcoVel: Math.round((st.impactoSnap.ultimoBarcoVel ?? 0) * 100) / 100,
        entradasAgua: st.impactoSnap.entradasAgua ?? 0,
        ultimaEntradaVel: Math.round((st.impactoSnap.ultimaEntradaVel ?? 0) * 100) / 100,
        contextoImpacto: st.impactoSnap.contexto ?? null,
        origemImpacto: st.impactoSnap.origemImpacto ?? null,
        ultimoImpactoVel: Math.round(st.impactoSnap.ultimoImpactoVel * 100) / 100,
        impulso: Math.round((st.impactoSnap.impulso ?? 0) * 1000) / 1000,
        deslocDirecional: Math.round((st.impactoSnap.deslocDirecional ?? 0) * 1000) / 1000,
        direcaoImpacto: st.impactoSnap.direcaoImpacto
          ? st.impactoSnap.direcaoImpacto.map((v) => Math.round(v * 1000) / 1000) : null } : null,
      bob: st.bobSnap ? { envelope: Math.round(st.bobSnap.envelope * 1000) / 1000,
        deslocamentoY: Math.round(st.bobSnap.deslocamentoY * 1000) / 1000,
        lateral: Math.round(st.bobSnap.lateral * 1000) / 1000,
        rollGraus: Math.round(st.bobSnap.roll * 57.2958 * 100) / 100,
        dip: Math.round(st.bobSnap.dip * 1000) / 1000,
        pousos: st.bobSnap.pousos,
        velocidade: Math.round(st.bobSnap.velocidade * 100) / 100 } : null,
      lean: st.leanSnap ? { lean: Math.round(st.leanSnap.lean * 1000) / 1000,
        velLateral: Math.round(st.leanSnap.velLateral * 100) / 100,
        rollGraus: Math.round(st.leanSnap.roll * 57.2958 * 100) / 100,
        deslocLateral: Math.round(st.leanSnap.deslocLateral * 1000) / 1000,
        ombroExtra: Math.round(st.leanSnap.ombroExtra * 1000) / 1000,
        dipVeiculo: Math.round(st.leanSnap.dipVeiculo * 1000) / 1000,
        transicoes: st.leanSnap.transicoes,
        ultimoEvento: st.leanSnap.ultimoEvento } : null,
      ...(() => {
        const saida = st.ombroMiraSaida ?? passoOmbroMira(st.ombroMira,
          { dt: 0, distanciaBase: st.distancia, parametros: parametrosMira() });
        let ponto = null;
        if (saida.miraAtiva && st.ultimoResolvido) {
          ponto = pontoDeMira(posicaoFotoCamera().toArray(),
            st.ultimoResolvido.frente, raycast);
        }
        return snapshotOmbroMira(st.ombroMira, saida, ponto);
      })(),
      topDown: snapshotTopDown() }),
  };
}
