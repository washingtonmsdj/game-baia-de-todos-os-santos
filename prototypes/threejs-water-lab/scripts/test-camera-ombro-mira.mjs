// Troca de ombro (V) + base de mira (botão direito) — nº 19A, núcleo
// puro + resolver real. Simulação determinística, dt fixo, sem DOM:
// tecla/botão/retículo/persistência são fiação do integrador (main.js).
import { criarEstadoOmbroMira, trocarOmbro, setLadoOmbro, passoOmbroMira,
  normalizarLadoOmbro, sensibilidadeEfetiva, pontoDeMira, snapshotOmbroMira,
  PARAMETROS_MIRA } from '../src/cameraMiraCore.js';
import { criarEstadoFovPitch, passoFovPitch } from '../src/cameraFovPitchCore.js';
import { resolverTerceiraPessoa, criarCameraModos } from '../src/cameraModos.js';
import { createTopDownCamera } from '../src/cameraTopDown.js';
import * as THREE from 'three';

let ok = 0, total = 0;
const check = (nome, cond, extra = '') => { total++; if (cond) ok++; else console.log(`FALHOU ${nome} ${extra}`); };
const dt = 1 / 60;
const CTX = { modo: 'terceira-pessoa', veiculoOcupado: false, modoAgua: 'A PÉ',
  pausado: false, pointerLock: true };
const rodar = (e, seg, opts = {}) => {
  let s;
  for (let t = 0; t < seg; t += dt) s = passoOmbroMira(e, { dt, contexto: CTX, ...opts });
  return s;
};

// 1) ombro: padrão direita; troca espelha em ~0,5 s, sem salto por quadro
let e = criarEstadoOmbroMira();
let s = rodar(e, 0.5);
check('padrão ombro direito', s.ladoOmbro === 1 && Math.abs(s.ombroEfetivo - 0.55) < 0.01,
  `ombro=${s.ombroEfetivo.toFixed(3)}`);
check('trocar devolve lado esquerdo', trocarOmbro(e, CTX) === -1);
let anterior = s.ombroEfetivo, maiorDelta = 0, passouPorZero = false;
for (let t = 0; t < 0.5; t += dt) {
  s = passoOmbroMira(e, { dt, contexto: CTX });
  maiorDelta = Math.max(maiorDelta, Math.abs(s.ombroEfetivo - anterior));
  if (Math.abs(s.ombroEfetivo) < 0.05) passouPorZero = true;
  anterior = s.ombroEfetivo;
}
check('troca chega a −0,55 ±0,01 em 0,5 s', Math.abs(s.ombroEfetivo + 0.55) < 0.01,
  `ombro=${s.ombroEfetivo.toFixed(3)}`);
check('troca suave sem salto', maiorDelta <= 1.1 * (1 - Math.exp(-PARAMETROS_MIRA.taxaTrocaOmbro * dt)) + 0.01, `maiorDelta=${maiorDelta.toFixed(4)} m/quadro`);
check('troca passa pelo centro (GTA)', passouPorZero);

// posição da câmera espelhada no resolver real, mesmo yaw/pitch/alvo
const base = { alvo: [0, 0, 0], yaw: 0.7, pitch: -0.1, distancia: 3.4 };
const dir = resolverTerceiraPessoa({ ...base, ombro: 0.55 });
const esq = resolverTerceiraPessoa({ ...base, ombro: -0.55 });
const direita = [Math.cos(base.yaw), 0, -Math.sin(base.yaw)];
const proj = (p) => (p[0] - 0) * direita[0] + (p[2] - 0) * direita[2];
check('câmera espelhada no eixo direita', Math.abs(proj(dir.pos) + proj(esq.pos)) < 0.02
  && Math.abs(Math.abs(proj(dir.pos)) - 0.55) < 0.02,
  `dir=${proj(dir.pos).toFixed(3)} esq=${proj(esq.pos).toFixed(3)}`);

// 2) parede a 0,3 m do lado novo: resolver encolhe, nunca atravessa
const paredeEsq = (origem, direcao, alcance) =>
  (direcao[0] * direita[0] + direcao[2] * direita[2] < -0.9 && alcance > 0.3 ? 0.3 : null);
e = criarEstadoOmbroMira();
trocarOmbro(e, CTX);
let alemDaParede = false, ombroFinal = 0;
for (let t = 0; t < 1; t += dt) {
  s = passoOmbroMira(e, { dt, contexto: CTX });
  const r = resolverTerceiraPessoa({ ...base, ombro: s.ombroEfetivo, raycast: paredeEsq });
  if (proj(r.pos) < -(0.3 - 0.28) - 0.01) alemDaParede = true; // parede − margem
  ombroFinal = r.ombro;
}
check('parede do lado novo encolhe o ombro', Math.abs(ombroFinal) <= 0.3 - 0.28 + 0.01,
  `ombro=${ombroFinal.toFixed(3)}`);
check('câmera nunca além da parede na transição', !alemDaParede);

// 3) extras de chase/lean espelham com o lado, mesma magnitude
e = criarEstadoOmbroMira();
s = rodar(e, 0.5, { extras: 0.14 });
const extraDir = s.ombroEfetivo - 0.55;
trocarOmbro(e, CTX);
s = rodar(e, 1, { extras: 0.14 });
const extraEsq = s.ombroEfetivo + 0.55;
check('extras espelham com o lado', Math.abs(extraDir - 0.14) < 0.001
  && Math.abs(extraEsq + 0.14) < 0.001, `dir=${extraDir.toFixed(3)} esq=${extraEsq.toFixed(3)}`);

// 4) persistência: lado salvo abre no lado; JSON antigo/inválido → direita
check('normalizar −1', normalizarLadoOmbro(-1) === -1);
check('normalizar ausente/inválido → +1',
  normalizarLadoOmbro(undefined) === 1 && normalizarLadoOmbro(0) === 1
  && normalizarLadoOmbro('esquerda') === 1);
e = criarEstadoOmbroMira({ ladoOmbro: -1 });
s = passoOmbroMira(e, { dt, contexto: CTX });
check('abre já no ombro esquerdo salvo', Math.abs(s.ombroEfetivo + 0.55) < 0.01);
setLadoOmbro(e, 1);
s = passoOmbroMira(e, { dt, contexto: CTX });
check('setLadoOmbro sem animar do zero', Math.abs(s.ombroEfetivo - 0.55) < 0.01);

// 5) tecla fora da terceira pessoa / veículo / toggle desligado: ignora
for (const [nome, ctx, params] of [
  ['top-down', { ...CTX, modo: 'top-down' }, {}],
  ['primeira pessoa', { ...CTX, modo: 'primeira-pessoa' }, {}],
  ['veículo', { ...CTX, veiculoOcupado: true }, {}],
  ['toggle desligado', CTX, { trocaOmbroAtiva: false }],
]) {
  const ee = criarEstadoOmbroMira();
  check(`troca ignorada: ${nome}`, trocarOmbro(ee, ctx, params) === 1 && ee.trocas === 0);
}

// 6) mira: entra ≥0,95 em ≤0,35 s; distância/ombro/pivô/FOV/sens compostos
for (const lado of [1, -1]) {
  e = criarEstadoOmbroMira({ ladoOmbro: lado });
  s = rodar(e, 0.35, { pressionado: true, distanciaBase: 4.2 });
  check(`mira blend ≥0,95 em 0,35 s (lado ${lado})`, s.miraBlend >= 0.95,
    `blend=${s.miraBlend.toFixed(3)}`);
  s = rodar(e, 0.5, { pressionado: true, distanciaBase: 4.2 });
  check(`mira distância 1,8±0,05 (lado ${lado})`, Math.abs(s.distanciaAlvo - 1.8) < 0.05,
    `dist=${s.distanciaAlvo.toFixed(3)}`);
  check(`mira ombro 0,75±0,02 do lado ativo (lado ${lado})`,
    Math.abs(s.ombroEfetivo - lado * 0.75) < 0.02, `ombro=${s.ombroEfetivo.toFixed(3)}`);
  check(`mira pivô/FOV/sens/retículo (lado ${lado})`,
    Math.abs(s.alturaPivo - 1.55) < 0.01 && Math.abs(s.fovDelta + 12) < 1
    && Math.abs(s.fatorSensibilidade - 0.6) < 0.01 && s.reticuloVisivel && s.miraAtiva);
  // soltar: volta ao zoom manual preservado, blend ≤0,05 em ≤0,3 s
  s = rodar(e, 0.3, { pressionado: false, distanciaBase: 4.2 });
  check(`soltar blend ≤0,05 em 0,3 s (lado ${lado})`, s.miraBlend <= 0.05,
    `blend=${s.miraBlend.toFixed(3)}`);
  s = rodar(e, 0.5, { pressionado: false, distanciaBase: 4.2 });
  check(`zoom manual restaurado (lado ${lado})`, Math.abs(s.distanciaAlvo - 4.2) < 0.02
    && Math.abs(s.fovDelta) < 0.5 && !s.reticuloVisivel);
}

// continuidade da distância composta na entrada/saída (sem salto)
e = criarEstadoOmbroMira();
anterior = 3.4; maiorDelta = 0;
for (let t = 0; t < 1.2; t += dt) {
  s = passoOmbroMira(e, { dt, contexto: CTX, pressionado: t < 0.6, distanciaBase: 3.4 });
  maiorDelta = Math.max(maiorDelta, Math.abs(s.distanciaAlvo - anterior));
  anterior = s.distanciaAlvo;
}
// teto = velocidade máxima do blend (saída, a taxa maior) + 1 cm
check('distância contínua entrada/saída', maiorDelta <= 1.6 * (1 - Math.exp(-PARAMETROS_MIRA.taxaMiraSaida * dt)) + 0.01,
  `maiorDelta=${maiorDelta.toFixed(4)} m/quadro`);

// 7) cancelamentos fail-closed: contexto inválido zera mesmo segurando
for (const [nome, ctx] of [
  ['troca de modo', { ...CTX, modo: 'primeira-pessoa' }],
  ['veículo', { ...CTX, veiculoOcupado: true }],
  ['água', { ...CTX, modoAgua: 'NADANDO' }],
  ['pausa', { ...CTX, pausado: true }],
  ['sem pointer lock', { ...CTX, pointerLock: false }],
]) {
  e = criarEstadoOmbroMira();
  rodar(e, 0.5, { pressionado: true });
  for (let t = 0; t < 0.5; t += dt) s = passoOmbroMira(e, { dt, contexto: ctx, pressionado: true });
  check(`cancelamento: ${nome}`, s.miraBlend < 0.01 && !s.reticuloVisivel && !e.pressionado,
    `blend=${s.miraBlend.toFixed(3)}`);
}
e = criarEstadoOmbroMira();
s = rodar(e, 0.5, { pressionado: true, parametros: { miraAtiva: false } });
check('toggle miraAtiva=false não mira', s.miraBlend === 0);

// 8) sensibilidade sem deriva em 10 ciclos entrar/sair
let derivaOk = true;
for (let ciclo = 0; ciclo < 10; ciclo++) {
  if (Math.abs(sensibilidadeEfetiva(1.4, 1) - 0.84) > 1e-9) derivaOk = false;
  if (sensibilidadeEfetiva(1.4, 0) !== 1.4) derivaOk = false;
}
check('sensibilidade 0,6× mirando, base ao sair, sem deriva', derivaOk);

// 9) FOV pelo núcleo único: mira fecha 12°, suprime kick de corrida
let ef = criarEstadoFovPitch();
let x = 0, rf;
for (let t = 0; t < 3; t += dt) { x += 5 * dt; rf = passoFovPitch(ef, { alvo: [x, 0, 0], dt, contexto: 'pe' }); }
check('correndo sem mira: kick +3,5°', rf.fovExtra > 3.2, `extra=${rf.fovExtra.toFixed(2)}`);
e = criarEstadoOmbroMira();
for (let t = 0; t < 0.6; t += dt) {
  s = passoOmbroMira(e, { dt, contexto: CTX, pressionado: true });
  x += 5 * dt;
  rf = passoFovPitch(ef, { alvo: [x, 0, 0], dt, contexto: 'pe',
    fatorMira: s.fatorMira, fovMiraDelta: PARAMETROS_MIRA.fovMiraDelta });
}
check('mirando: FOV −12±1° sem kick', Math.abs(rf.fovExtra + 12) < 1,
  `extra=${rf.fovExtra.toFixed(2)}`);
for (let t = 0; t < 0.6; t += dt) {
  s = passoOmbroMira(e, { dt, contexto: CTX, pressionado: false });
  rf = passoFovPitch(ef, { alvo: [x, 0, 0], dt, contexto: 'pe',
    fatorMira: s.fatorMira, fovMiraDelta: PARAMETROS_MIRA.fovMiraDelta });
}
check('sair da mira parado: FOV volta a ~0', Math.abs(rf.fovExtra) < 0.5,
  `extra=${rf.fovExtra.toFixed(2)}`);

// 10) ponto de mira: parede a 10 m acerta; sem parede, 100 m; fora da
// mira o snapshot expõe null (integrador não dispara raio)
let raios = 0;
const raycastParede = () => { raios++; return 10; };
const p1 = pontoDeMira([0, 1.55, 0], [0, 0, -1], raycastParede);
check('ponto de mira acerta parede a 10 m', p1.acertou && Math.abs(p1.distancia - 10) < 0.05
  && Math.abs(p1.ponto[2] + 10) < 0.05);
const p2 = pontoDeMira([0, 1.55, 0], [0, 0, -1], () => null);
check('ponto de mira sem parede: 100 m, não acertou', !p2.acertou && p2.distancia === 100);
e = criarEstadoOmbroMira();
s = rodar(e, 0.5, { pressionado: true });
const snapMirando = snapshotOmbroMira(e, s, p1);
s = rodar(e, 0.5, { pressionado: false });
const snapFora = snapshotOmbroMira(e, s, p1);
check('snapshot: ponto só mirando', snapMirando.mira.ponto !== p1
  && snapMirando.mira.ponto.acertou === true
  && Math.abs(snapMirando.mira.ponto.ponto[2] + 10) < 0.05
  && snapFora.mira.ponto === null
  && snapMirando.ladoOmbro === 1 && typeof snapMirando.ombroEfetivo === 'number');

// 11) parede atrás mirando: resolver encurta abaixo de 1,8 m
const paredeAtras = (origem, direcao, alcance) => (alcance > 1.0 ? 1.0 : null);
const rParede = resolverTerceiraPessoa({ ...base, distancia: 1.8, ombro: 0.75, raycast: paredeAtras });
check('parede a 1,0 m atrás encurta a mira', rParede.distancia <= 1.0 - 0.28 + 0.01,
  `dist=${rParede.distancia.toFixed(3)} ateCabeca=${rParede.ate_cabeca.toFixed(3)}`);


// 12) entrada própria do cameraModos (sem main): V troca o ombro,
// segurar botão direito mira com lock real do elemento e blur limpa
// o botão (mira nunca fica presa). O elemento do retículo tem dono
// único no main: aqui só o getter reticuloVisivel, sem escrita DOM.
{
  const ouvintesDom = {}, ouvintesGlobal = {}, removidos = [];
  const dom = { addEventListener: (t, f) => { ouvintesDom[t] = f; },
    removeEventListener: (t) => removidos.push(t), ownerDocument: null };
  const ouvintesDoc = {};
  const overlays = { '#pause-menu': { hidden: true },
    '#help-screen': { hidden: true }, '#tela-inicio': { hidden: true } };
  dom.ownerDocument = { pointerLockElement: dom, hidden: false,
    querySelector: (s) => overlays[s] ?? null,
    addEventListener: (t, f) => { ouvintesDoc[t] = f; },
    removeEventListener: (t) => removidos.push(t) };
  const addOriginal = globalThis.addEventListener;
  globalThis.addEventListener = (t, f) => { ouvintesGlobal[t] = f; };
  const camera = new THREE.PerspectiveCamera(68, 1.6, 0.08, 1100);
  camera.rotation.order = 'YXZ';
  const top = createTopDownCamera({ camera, domElement: null });
  const cam = criarCameraModos({ camera, topDown: top, domElement: dom });
  globalThis.addEventListener = addOriginal;
  cam.set('terceira-pessoa', [0, 0, 0]);
  ouvintesGlobal.keydown({ code: 'KeyV', repeat: false });
  check('entrada: V troca o ombro sem main', cam.ladoOmbro === -1);
  ouvintesGlobal.keydown({ code: 'KeyV', repeat: true });
  check('entrada: V repetido não alterna de volta', cam.ladoOmbro === -1);
  let contextoPrevenido = false;
  ouvintesDom.contextmenu({ preventDefault: () => { contextoPrevenido = true; } });
  check('entrada: menu de contexto suprimido na 3ª', contextoPrevenido);
  ouvintesDom.mousedown({ button: 2 });
  for (let i = 0; i < 60; i++) cam.update(dt, [0, 0, 0], { modoAgua: 'A PÉ' });
  check('entrada: botão direito mira (blend>0,9, lock real)',
    cam.miraBlend > 0.9, `blend=${cam.miraBlend.toFixed(3)}`);
  check('entrada: reticuloVisivel mirando (DOM é do main)',
    cam.reticuloVisivel === true);
  ouvintesGlobal.blur();
  for (let i = 0; i < 60; i++) cam.update(dt, [0, 0, 0], { modoAgua: 'A PÉ' });
  check('entrada: blur solta a mira', cam.miraBlend < 0.05
    && cam.reticuloVisivel === false);
  // Trocar de aba segurando o botao e soltar fora: sem mouseup nem
  // blur, a mira ficava presa ao voltar.
  ouvintesDom.mousedown({ button: 2 });
  for (let i = 0; i < 60; i++) cam.update(dt, [0, 0, 0], { modoAgua: 'A PÉ' });
  ouvintesDoc.visibilitychange();
  for (let i = 0; i < 60; i++) cam.update(dt, [0, 0, 0], { modoAgua: 'A PÉ' });
  check('entrada: trocar de aba solta a mira', cam.miraBlend < 0.05
    && cam.reticuloVisivel === false);
  // pausado: V e roda não atuam atrás da UI (troca sem salvar = desync)
  cam.update(dt, [0, 0, 0], { modoAgua: 'A PÉ', pausado: true });
  const ladoAntes = cam.ladoOmbro, distAntes = cam.snapshot().distancia;
  ouvintesGlobal.keydown({ code: 'KeyV', repeat: false });
  ouvintesDom.wheel({ deltaY: 500, preventDefault: () => {} });
  check('pausado: V não troca o ombro', cam.ladoOmbro === ladoAntes);
  check('pausado: roda não zooma', cam.snapshot().distancia === distAntes);
  cam.update(dt, [0, 0, 0], { modoAgua: 'A PÉ', pausado: false });
  ouvintesGlobal.keydown({ code: 'KeyV', repeat: false });
  check('despausado: V volta a trocar', cam.ladoOmbro === -ladoAntes);
  // Loop real: com pausa/ajuda/menu abertos o animate retorna e o
  // update nunca chega com pausado:true — quem barra V/roda é o
  // `hidden` do overlay (SSOT da UI), sem update nenhum no meio.
  overlays['#pause-menu'].hidden = false;
  const ladoPausa = cam.ladoOmbro, distPausa = cam.snapshot().distancia;
  ouvintesGlobal.keydown({ code: 'KeyV', repeat: false });
  ouvintesDom.wheel({ deltaY: 500, preventDefault: () => {} });
  check('overlay de pausa aberto sem update: V não troca',
    cam.ladoOmbro === ladoPausa);
  check('overlay de pausa aberto sem update: roda não zooma',
    cam.snapshot().distancia === distPausa);
  overlays['#pause-menu'].hidden = true;
  overlays['#tela-inicio'].hidden = false;
  ouvintesGlobal.keydown({ code: 'KeyV', repeat: false });
  check('menu inicial aberto sem update: V não troca',
    cam.ladoOmbro === ladoPausa);
  overlays['#tela-inicio'].hidden = true;
  ouvintesGlobal.keydown({ code: 'KeyV', repeat: false });
  check('overlays fechados: V volta a trocar', cam.ladoOmbro === -ladoPausa);
  cam.dispose();
  check('dispose remove ouvintes do dom', removidos.includes('wheel')
    && removidos.includes('mousedown') && removidos.includes('contextmenu'));
}


// 13) entrada inválida não envenena: raycast NaN, taxa negativa, NaN
{
  const rNaN = resolverTerceiraPessoa({ alvo: [0, 0, 0], yaw: 0, pitch: 0,
    distancia: 3.4, raycast: () => NaN });
  check('raycast NaN: posição finita', rNaN.pos.every(Number.isFinite),
    `pos=${rNaN.pos}`);
  const eInv = criarEstadoOmbroMira();
  let sInv;
  for (let i = 0; i < 120; i++) sInv = passoOmbroMira(eInv,
    { dt, pressionado: true, contexto: CTX,
      parametros: { taxaMiraEntrada: -5, sensibilidadeMira: -2,
        distanciaMira: NaN } });
  check('parâmetros inválidos: blend/sensibilidade sãos',
    sInv.miraBlend >= 0 && sInv.miraBlend <= 1
    && sInv.fatorSensibilidade >= 0 && Number.isFinite(sInv.distanciaAlvo),
    `blend=${sInv.miraBlend} sens=${sInv.fatorSensibilidade}`);
}

// 14) ponto de mira: origem/frente/alcance invalidos sem ponto NaN
{
  const pNaN = pontoDeMira([0, 1.55, 0], [NaN, 0, 0], () => 5);
  check('frente NaN: ponto finito sem acerto',
    pNaN.ponto.every(Number.isFinite) && pNaN.acertou === false);
  const pAlc = pontoDeMira([0, 0, 0], [0, 0, -2], () => 5, NaN);
  check('alcance NaN/frente nao-unitaria: distancia honesta',
    pAlc.distancia === 5 && pAlc.ponto[2] === -5, JSON.stringify(pAlc));
  // Finito absurdo: alcance/origem 1e308 punham o ponto a 1e308 m
  // no snapshot; frente diagonal absurda colapsava no hypot.
  const pAbs = pontoDeMira([0, 1.5, 0], [0, 0, -1], () => null, 1e308);
  check('alcance absurdo: teto de coordenada, ponto finito',
    pAbs.distancia === 50000 && pAbs.ponto[2] === -50000, JSON.stringify(pAbs));
  let raiosAbs = 0;
  const pOrig = pontoDeMira([1e308, 1.5, 0], [1, 0, 0],
    () => { raiosAbs++; return 5; }, 100);
  check('origem absurda: sem raio, sem acerto declarado',
    raiosAbs === 0 && pOrig.acertou === false && pOrig.distancia === 0,
    JSON.stringify(pOrig));
  // Raycast que lanca/nao-funcao: sem acerto provado, ponto no
  // alcance (antes a excecao derrubava o snapshot da mira).
  for (const rayRuim of [() => { throw new Error('rapier quebrou'); }, 'false']) {
    const pRuim = pontoDeMira([0, 1.55, 0], [0, 0, -1], rayRuim, 100);
    check('raycast que lanca/nao-funcao: sem acerto, ponto finito no alcance',
      pRuim.acertou === false && pRuim.distancia === 100
      && pRuim.ponto.every(Number.isFinite), JSON.stringify(pRuim));
  }
  const pFrente = pontoDeMira([0, 1.5, 0], [1.5e308, 1.5e308, 0], () => null, 100);
  check('frente absurda: normaliza escalada p/ diagonal',
    Math.abs(pFrente.ponto[0] - 100 * Math.SQRT1_2) < 1e-6
    && Math.abs(pFrente.ponto[1] - 1.5 - 100 * Math.SQRT1_2) < 1e-6,
    JSON.stringify(pFrente));
  // Estado envenenado com dt=0 devolvia a saída inteira NaN;
  // ladoOmbro=0 travava a troca em -0; contexto null lançava.
  const eEnv = criarEstadoOmbroMira();
  eEnv.miraBlend = NaN; eEnv.ombroSuave = NaN; eEnv.ladoOmbro = 0;
  const sEnv = passoOmbroMira(eEnv, { dt: 0, contexto: null,
    extras: 1e308, distanciaBase: 1e308 });
  check('estado envenenado/contexto null: saída sã',
    Object.values(sEnv).every((v) => typeof v !== 'number' || Number.isFinite(v))
    && sEnv.ladoOmbro === 1 && sEnv.distanciaAlvo === 100
    && Math.abs(sEnv.ombroEfetivo) <= 5.55, JSON.stringify(sEnv));
  check('lado envenenado volta a trocar',
    trocarOmbro(eEnv, { modo: 'terceira-pessoa' }) === -1);
}
// 15) booleano coagido nao inverte contexto: 'false' truthy mirava
// sozinho, bloqueava a mira como veiculo/pausa e caia no ramo veiculo
// do cameraModos (avatar some). So booleano de verdade liga; toggle
// nao-booleano cai no padrao declarado (settings), como no pauseMenu.
{
  const eCoag = criarEstadoOmbroMira();
  const sCoag = rodar(eCoag, 0.5, { pressionado: 'false' });
  check("pressionado 'false' nao mira", sCoag.miraBlend === 0 && !eCoag.pressionado);
  const eCtx = criarEstadoOmbroMira();
  const sCtx = rodar(eCtx, 0.5, { pressionado: true,
    contexto: { ...CTX, veiculoOcupado: 'false', pausado: 'false' } });
  check("contexto 'false' nao bloqueia a mira", sCtx.miraBlend > 0.9,
    `blend=${sCtx.miraBlend.toFixed(3)}`);
  const eTog = criarEstadoOmbroMira();
  const sTog = rodar(eTog, 0.5, { pressionado: true,
    parametros: { miraAtiva: 'false' } });
  check("toggle miraAtiva 'false' cai no padrao ligado", sTog.miraBlend > 0.9);
  check("toggle trocaOmbroAtiva 'false' cai no padrao",
    trocarOmbro(criarEstadoOmbroMira(), CTX, { trocaOmbroAtiva: 'false' }) === -1);
  const camera = new THREE.PerspectiveCamera(68, 1.6, 0.08, 1100);
  camera.rotation.order = 'YXZ';
  const top = createTopDownCamera({ camera, domElement: null });
  const cam = criarCameraModos({ camera, topDown: top, domElement: null });
  cam.set('terceira-pessoa', [0, 0, 0]);
  check("setMiraPressionado('false') nao pressiona",
    cam.setMiraPressionado('false') === false);
  let posicionou = false;
  for (let i = 0; i < 60; i++) posicionou = cam.update(dt, [0, 0, 0],
    { modoAgua: 'A PÉ', veiculoOcupado: 'false', pausado: 'false',
      miraPressionado: 'false', pointerLock: true });
  check("update veiculoOcupado 'false' segue a pe posicionando",
    posicionou === true && cam.miraBlend === 0);
  cam.dispose();
}
// getter hostil/estado quebrado: mesma régua dos núcleos irmãos —
// campo ilegível vale o padrão dele, são ao lado segue valendo,
// estado null/primitivo vale neutro e congelado devolve a saída.
{
  const boom = () => { throw new Error('boom'); };
  check('dt hostil não derruba nem mira sozinho',
    passoOmbroMira(criarEstadoOmbroMira(),
      { get dt() { boom(); }, pressionado: true, contexto: CTX }).miraBlend === 0);
  check('parâmetro hostil cai no padrão e mira são segue',
    passoOmbroMira(criarEstadoOmbroMira(),
      { dt: 0.25, pressionado: true, contexto: CTX,
        parametros: { get ombro() { boom(); } } }).miraBlend > 0.9);
  check('contexto hostil cancela a mira sem lançar',
    passoOmbroMira(criarEstadoOmbroMira(),
      { dt: 0.25, pressionado: true,
        contexto: { get modo() { boom(); } } }).miraBlend === 0);
  check('estado null/primitivo vale neutro',
    passoOmbroMira(null, { dt }).ladoOmbro === 1
    && passoOmbroMira('false', { dt }).ladoOmbro === 1
    && setLadoOmbro(null, -1) === -1);
  check('estado congelado devolve a saída mirando',
    passoOmbroMira(Object.freeze(criarEstadoOmbroMira()),
      { dt: 0.25, pressionado: true, contexto: CTX }).miraBlend > 0.9);
  check('criar/trocar com getter hostil não lançam',
    criarEstadoOmbroMira({ get ladoOmbro() { boom(); } }).ladoOmbro === 1
    && trocarOmbro(criarEstadoOmbroMira(), { get modo() { boom(); } }) === 1);
  let leituras = 0;
  const sMut = passoOmbroMira(criarEstadoOmbroMira(),
    { get dt() { leituras++; return 0.25; }, pressionado: true, contexto: CTX });
  check('getter mutante de dt lido 1×', leituras === 1 && sMut.miraBlend > 0.9);
}
// snapshot saneado: ponto absurdo/coagido não vaza nem aliasa o cru
{
  const eSnap = criarEstadoOmbroMira();
  const sSnap = rodar(eSnap, 0.5, { pressionado: true });
  const cru = { ponto: [1e308, 0, 0], distancia: 'x', acertou: 'false' };
  const snap = snapshotOmbroMira(eSnap, sSnap, cru);
  check('snapshot ponto absurdo vale sem acerto declarado',
    snap.mira.ponto.acertou === false && snap.mira.ponto.distancia === 0
    && snap.mira.ponto.ponto.every((v) => v === 0));
  const bom = { ponto: [0, 1.55, -10], distancia: 10, acertou: true };
  const snapBom = snapshotOmbroMira(eSnap, sSnap, bom);
  bom.ponto[2] = 999;
  check('snapshot ponto válido copiado, mutação posterior não reescreve',
    snapBom.mira.ponto.ponto[2] === -10 && snapBom.mira.ponto.acertou === true);
  // ombroEfetivo absurdo satura no domínio do produtor (±2 ±5),
  // nunca Infinity do arredondamento; fronteira exata segue exata.
  check('snapshot ombro absurdo satura em ±7, fronteira exata',
    snapshotOmbroMira(eSnap, { ombroEfetivo: 1e308 }).ombroEfetivo === 7
    && snapshotOmbroMira(eSnap, { ombroEfetivo: -1e308 }).ombroEfetivo === -7
    && snapshotOmbroMira(eSnap, { ombroEfetivo: 7 }).ombroEfetivo === 7);
}
check('opções null = padrão', JSON.stringify(criarEstadoOmbroMira(null))
    === JSON.stringify(criarEstadoOmbroMira({}))
  && JSON.stringify(passoOmbroMira(criarEstadoOmbroMira(), null))
    === JSON.stringify(passoOmbroMira(criarEstadoOmbroMira(), {})));

console.log(`test-camera-ombro-mira ${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
