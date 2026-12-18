// Shake de colisão do veículo + FOV ao frear forte.
// Simulação determinística do núcleo puro (sem three): roda na VM e no PC.
// Física conferida no veiculoCore: freio 12 m/s², freio de mão ×(1-4dt),
// arrasto 0,072·v, colisão zera a velocidade e reverte a posição no quadro.
import { criarEstadoImpacto, passoImpacto, reiniciarImpacto } from '../src/cameraImpactoCore.js';
import { criarDetectorBatidaPedestre, passoDetectorBatidaPedestre,
  snapshotDetectorBatidaPedestre } from '../src/batidaPedestreCore.js';

let ok = 0, total = 0;
const check = (nome, cond, extra = '') => { total++; if (cond) ok++; else console.log(`FALHOU ${nome} ${extra}`); };
const dt = 1 / 60;
const graus = (rad) => rad * 57.2958;

// dirige com perfil de velocidade v(t) para +X; devolve estatísticas
function dirigir(estado, perfil, seg, opts = {}) {
  let r, x = estado.ultimoAlvo?.[0] ?? 0;
  const st = { rollMax: 0, pitchMin: 0, yMax: 0, traumaMax: 0, fovFreioMin: 0, desacelMin: 0 };
  for (let t = 0; t < seg; t += dt) {
    x += perfil(t) * dt;
    r = passoImpacto(estado, { alvo: [x, 0, 0], dt, contexto: 'veiculo', ...opts });
    st.rollMax = Math.max(st.rollMax, Math.abs(graus(r.roll)));
    st.pitchMin = Math.min(st.pitchMin, graus(r.pitch));
    st.yMax = Math.max(st.yMax, Math.abs(r.deslocY));
    st.traumaMax = Math.max(st.traumaMax, r.trauma);
    st.fovFreioMin = Math.min(st.fovFreioMin, r.fovFreio);
    st.desacelMin = Math.min(st.desacelMin, r.desaceleracao);
  }
  return { r, ...st };
}
const constante = (v) => () => v;
// acelera até v, mantém, e no instante tc a posição congela (colisão)
const bate = (v, tc) => (t) => (t < tc ? v : 0);

// 1) impacto proporcional: 5 m/s sacode pouco, 12 m/s sacode cheio,
//    tetos respeitados, recupera em ~1,2 s sem resíduo
let e = criarEstadoImpacto();
dirigir(e, constante(5), 1);
let s = dirigir(e, bate(5, 0), 0.6);
check('impacto 5 m/s leve', s.r.impactos === 1 && s.traumaMax > 0.25 && s.traumaMax < 0.45
  && s.rollMax > 0.15 && s.rollMax < 0.5,
  `trauma=${s.traumaMax.toFixed(2)} roll=${s.rollMax.toFixed(2)}°`);
console.log(`impacto 5 m/s: trauma=${s.traumaMax.toFixed(2)} rollMax=${s.rollMax.toFixed(2)}° pitchMin=${s.pitchMin.toFixed(2)}°`);
e = criarEstadoImpacto();
dirigir(e, constante(12), 1);
s = dirigir(e, bate(12, 0), 0.6);
check('impacto 12 m/s cheio nos tetos', s.r.impactos === 1 && s.traumaMax > 0.9
  && s.rollMax > 0.9 && s.rollMax <= 1.51 && s.yMax <= 0.051 && s.pitchMin < -0.5,
  `trauma=${s.traumaMax.toFixed(2)} roll=${s.rollMax.toFixed(2)}° y=${(s.yMax * 100).toFixed(1)}cm pitch=${s.pitchMin.toFixed(2)}°`);
console.log(`impacto 12 m/s: trauma=${s.traumaMax.toFixed(2)} rollMax=${s.rollMax.toFixed(2)}° yMax=${(s.yMax * 100).toFixed(1)}cm pitchMin=${s.pitchMin.toFixed(2)}°`);
s = dirigir(e, constante(0), 1.5);
check('shake recupera sem resíduo', s.r.trauma === 0 && s.r.roll === 0 && s.r.deslocY === 0
  && Math.abs(s.r.pitch) < 0.001, `trauma=${s.r.trauma}`);

// 2) encostada leve e encostado acelerando contra a parede não sacodem
e = criarEstadoImpacto();
dirigir(e, constante(2.5), 1);
s = dirigir(e, bate(2.5, 0), 0.5);
check('encostada 2,5 m/s sem shake', s.r.impactos === 0 && s.traumaMax === 0,
  `impactos=${s.r.impactos}`);
e = criarEstadoImpacto();
// parede: cada quadro anda o que acelerou (7·dt) e a posição reverte
s = dirigir(e, (t) => (Math.floor(t / dt) % 2 === 0 ? 7 * dt : 0), 2);
check('acelerando encostado não sacode em loop', s.r.impactos === 0 && s.traumaMax === 0,
  `impactos=${s.r.impactos}`);

// 3) frear forte não é impacto, mas fecha o FOV; soltar o acelerador
//    (só arrasto) não fecha; freio de mão fecha sem impacto
e = criarEstadoImpacto();
dirigir(e, constante(20), 2);
s = dirigir(e, (t) => Math.max(0, 20 - 12.7 * t), 1.2); // freio cheio + arrasto
check('freio forte sem impacto', s.r.impactos === 0 && s.traumaMax === 0,
  `impactos=${s.r.impactos}`);
check('freio forte fecha FOV', s.fovFreioMin < -3 && s.fovFreioMin >= -4.01,
  `fovFreioMin=${s.fovFreioMin.toFixed(2)}° desacel=${s.desacelMin.toFixed(1)}`);
console.log(`freio 20→0: fovFreioMin=${s.fovFreioMin.toFixed(2)}° desacelMin=${s.desacelMin.toFixed(1)} m/s²`);
s = dirigir(e, constante(0), 2);
check('parado FOV de freio volta', s.r.fovFreio === 0, `fovFreio=${s.r.fovFreio}`);
e = criarEstadoImpacto();
dirigir(e, constante(20), 2);
s = dirigir(e, (t) => 20 * Math.exp(-0.072 * t), 2); // só arrasto
check('soltar acelerador não fecha FOV', s.fovFreioMin > -0.05 && s.r.impactos === 0,
  `fovFreioMin=${s.fovFreioMin.toFixed(2)}° desacel=${s.desacelMin.toFixed(1)}`);
e = criarEstadoImpacto();
dirigir(e, constante(20), 2);
s = dirigir(e, (t) => 20 * Math.pow(Math.max(0, 1 - 4 * dt), t / dt), 1); // freio de mão
check('freio de mão fecha sem impacto', s.r.impactos === 0 && s.fovFreioMin < -3,
  `impactos=${s.r.impactos} fovFreioMin=${s.fovFreioMin.toFixed(2)}°`);

// 4) impacto não vira FOV de freio espúrio; ré batendo sacode;
//    parar a ré rápido não fecha FOV (abaixo da velocidade de rua)
e = criarEstadoImpacto();
dirigir(e, constante(15), 1);
s = dirigir(e, bate(15, 0), 0.8);
check('impacto sem FOV de freio espúrio', s.r.impactos === 1 && s.fovFreioMin > -0.05,
  `fovFreioMin=${s.fovFreioMin.toFixed(2)}°`);
e = criarEstadoImpacto();
dirigir(e, constante(-6), 1); // ré máxima
s = dirigir(e, bate(-6, 0), 0.6);
check('batida de ré sacode', s.r.impactos === 1 && s.traumaMax > 0.35 && s.traumaMax < 0.6,
  `trauma=${s.traumaMax.toFixed(2)}`);
e = criarEstadoImpacto();
dirigir(e, constante(-6), 1);
s = dirigir(e, (t) => Math.min(0, -6 + 7 * t), 1); // para a ré com W
check('parar a ré não fecha FOV', s.fovFreioMin > -0.05 && s.r.impactos === 0,
  `fovFreioMin=${s.fovFreioMin.toFixed(2)}°`);

// 5) contexto neutro/top-down não dispara; teleporte/reset zera;
//    desligado conta o impacto mas não sacode nem fecha FOV
e = criarEstadoImpacto();
dirigir(e, constante(12), 1, { contexto: 'neutro' });
s = dirigir(e, bate(12, 0), 0.5, { contexto: 'neutro' });
check('neutro não dispara', s.r.impactos === 0 && s.traumaMax === 0, `impactos=${s.r.impactos}`);
e = criarEstadoImpacto();
dirigir(e, constante(12), 1);
let r = passoImpacto(e, { alvo: [500, 0, 0], dt, contexto: 'veiculo' }); // reset
check('teleporte sem shake fantasma', r.impactos === 0 && r.trauma === 0 && r.fovFreio === 0,
  `impactos=${r.impactos}`);
e = criarEstadoImpacto();
dirigir(e, constante(12), 1, { shakeAtivo: false, freioAtivo: false });
s = dirigir(e, bate(12, 0), 0.6, { shakeAtivo: false, freioAtivo: false });
check('desligado conta sem sacudir', s.r.impactos === 1 && s.traumaMax === 0
  && s.rollMax === 0 && s.fovFreioMin === 0,
  `impactos=${s.r.impactos} trauma=${s.traumaMax}`);

// 6) dt grande estável; reiniciar zera
e = criarEstadoImpacto();
let x = 0;
for (let t = 0; t < 2; t += 0.25) { x += 12 * 0.25; r = passoImpacto(e, { alvo: [x, 0, 0], dt: 0.25, contexto: 'veiculo' }); }
r = passoImpacto(e, { alvo: [x, 0, 0], dt: 0.25, contexto: 'veiculo' });
check('dt=0,25 detecta impacto estável', r.impactos === 1 && Number.isFinite(r.roll)
  && Math.abs(graus(r.roll)) <= 1.51, `impactos=${r.impactos} roll=${graus(r.roll).toFixed(2)}°`);
reiniciarImpacto(e);
r = passoImpacto(e, { alvo: [x, 0, 0], dt, contexto: 'veiculo' });
check('reiniciar zera', r.impactos === 0 && r.trauma === 0, `impactos=${r.impactos}`);

// 6c) fronteira malformada: um alvo NaN não mata velSuave/
//     desaceleração (FOV de freio) p/ sempre; estado envenenado e
//     parâmetros absurdos não geram shake NaN nem trauma/impulso
//     sem teto; evento recebido com idade NaN é descartado e
//     direção absurda normaliza sem colapsar p/ [0,0]
{
  e = criarEstadoImpacto();
  dirigir(e, constante(20), 1);
  r = passoImpacto(e, { alvo: [NaN, 0, 0], dt, contexto: 'veiculo' });
  check('alvo NaN não envenena snapshot', Number.isFinite(r.velocidade)
    && Number.isFinite(r.desaceleracao) && Number.isFinite(r.roll),
    `vel=${r.velocidade} desacel=${r.desaceleracao}`);
  s = dirigir(e, (t) => Math.max(0, 20 - 12.7 * t), 1.2);
  check('FOV de freio vivo após alvo NaN', s.fovFreioMin < -3,
    `fovFreioMin=${s.fovFreioMin.toFixed(2)}°`);
  e = criarEstadoImpacto(); e.trauma = NaN; e.impulso = Infinity;
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo' });
  check('estado envenenado volta neutro', r.trauma === 0 && r.roll === 0
    && r.impulso === 0, `trauma=${r.trauma} roll=${r.roll}`);
  e = criarEstadoImpacto();
  const absurdo = { parametros: { decaimentoTrauma: -1, tauImpulso: -0.2 } };
  dirigir(e, constante(10), 1, absurdo);
  s = dirigir(e, bate(10, 0), 3, absurdo);
  check('parâmetro absurdo sem trauma/impulso sem teto',
    s.traumaMax <= 1 && s.r.trauma === 0 && s.r.impulso === 0
    && s.rollMax <= 1.51,
    `traumaMax=${s.traumaMax} trauma=${s.r.trauma} roll=${s.rollMax.toFixed(2)}°`);
  // Amplitudes customizadas valem no snapshot (antes eram validadas
  // e ignoradas: o snapshot lia as constantes e shake com amplitude
  // declarada zero sacudia cheio). Trauma nasce igual; saída é zero.
  e = criarEstadoImpacto();
  const semAmplitude = { parametros: { rollMax: 0, pitchMax: 0,
    mergulhoMax: 0, deslocYMax: 0, deslocLateralMax: 0,
    deslocDirecionalMax: 0 } };
  dirigir(e, constante(10), 1, semAmplitude);
  s = dirigir(e, bate(10, 0), 0.6, semAmplitude);
  check('amplitude customizada zero não sacode',
    s.r.impactos === 1 && s.traumaMax > 0.7 && s.rollMax === 0
    && s.pitchMin === 0 && s.yMax === 0 && s.r.deslocLateral === 0
    && s.r.deslocDirecional === 0,
    `traumaMax=${s.traumaMax} roll=${s.rollMax} pitchMin=${s.pitchMin} y=${s.yMax}`);
  e = criarEstadoImpacto();
  passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape' });
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape',
    batidaRecebida: { velocidade: Infinity, direcao: [1, 0], idadeMs: NaN } });
  check('recebida idade NaN descartada', r.impactos === 0 && r.trauma === 0,
    `impactos=${r.impactos}`);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape',
    batidaRecebida: { velocidade: 8, direcao: [1.5e308, 1.5e308], idadeMs: 0 } });
  check('recebida direção absurda normaliza', r.impactos === 1
    && Math.abs(Math.hypot(...r.direcaoImpacto) - 1) < 1e-9
    && Number.isFinite(r.ultimoImpactoVel),
    `direcao=${r.direcaoImpacto} vel=${r.ultimoImpactoVel}`);
}

// 6b) direcional (r14): direção = deslocamento pré-impacto; tranco
//     ao longo dela oscila e decai; ré inverte a direção; segundo
//     impacto oposto atualiza; sem movimento prévio não inventa direção
{
  const dirigirDir = (estado, dir, v, seg) => {
    let r; let [x, z] = estado.ultimoAlvo ? [estado.ultimoAlvo[0], estado.ultimoAlvo[2]] : [0, 0];
    for (let t = 0; t < seg; t += dt) { x += dir[0] * v * dt; z += dir[1] * v * dt;
      r = passoImpacto(estado, { alvo: [x, 0, z], dt, contexto: 'veiculo' }); }
    return r;
  };
  let e = criarEstadoImpacto();
  dirigirDir(e, [1, 0], 10, 1);
  let r = dirigirDir(e, [1, 0], 0, dt); // quadro do impacto
  check('direcional frente +X', r.impactos === 1 && r.direcaoImpacto?.[0] > 0.99
    && Math.abs(r.direcaoImpacto[1]) < 0.01 && r.impulso > 0.7
    && r.deslocDirecional > 0.03 && r.deslocDirecional <= 0.046,
    `dir=${r.direcaoImpacto} impulso=${r.impulso.toFixed(2)} tranco=${(r.deslocDirecional*100).toFixed(1)}cm`);
  let minTranco = 0, maxTranco = 0;
  for (let t = 0; t < 1.2; t += dt) { r = passoImpacto(e, { alvo: e.ultimoAlvo, dt, contexto: 'veiculo' });
    minTranco = Math.min(minTranco, r.deslocDirecional); maxTranco = Math.max(maxTranco, r.deslocDirecional); }
  check('direcional oscila e decai sem resíduo', minTranco < -0.005 && r.impulso === 0
    && r.deslocDirecional === 0, `min=${(minTranco*100).toFixed(1)}cm impulso=${r.impulso}`);
  console.log(`direcional +X: tranco max=${(maxTranco*100).toFixed(1)}cm min=${(minTranco*100).toFixed(1)}cm`);
  // diagonal e ré: direção acompanha o movimento, não o heading
  e = criarEstadoImpacto();
  dirigirDir(e, [0.6, -0.8], 10, 1);
  r = dirigirDir(e, [0.6, -0.8], 0, dt);
  check('direcional diagonal', Math.abs(r.direcaoImpacto[0] - 0.6) < 0.01
    && Math.abs(r.direcaoImpacto[1] + 0.8) < 0.01, `dir=${r.direcaoImpacto}`);
  dirigirDir(e, [-0.6, 0.8], 0, 1.5); // espera decair parado
  dirigirDir(e, [-0.6, 0.8], 8, 1);   // ré no sentido oposto
  r = dirigirDir(e, [-0.6, 0.8], 0, dt);
  check('direcional ré atualiza direção', r.impactos === 2
    && Math.abs(r.direcaoImpacto[0] + 0.6) < 0.01
    && Math.abs(r.direcaoImpacto[1] - 0.8) < 0.01, `dir=${r.direcaoImpacto} impactos=${r.impactos}`);
  // troca de contexto com salto do alvo (entrar no carro, dt grande
  // de headless) não vira impacto fantasma no quadro seguinte
  e = criarEstadoImpacto();
  passoImpacto(e, { alvo: [0, 0, 0], dt: 0.25, contexto: 'neutro' });
  passoImpacto(e, { alvo: [4.85, 0, 0], dt: 0.25, contexto: 'veiculo' });
  r = passoImpacto(e, { alvo: [4.85, 0, 0], dt: 0.25, contexto: 'veiculo' });
  check('entrar no carro sem impacto fantasma', r.impactos === 0 && r.trauma === 0,
    `impactos=${r.impactos} trauma=${r.trauma}`);
  // desligado: conta impacto, impulso zero
  e = criarEstadoImpacto();
  dirigirDir(e, [1, 0], 10, 1);
  r = passoImpacto(e, { alvo: e.ultimoAlvo, dt, contexto: 'veiculo', shakeAtivo: false });
  check('direcional desligado neutro', r.impactos === 1 && r.impulso === 0
    && r.deslocDirecional === 0, `impulso=${r.impulso}`);
}

// 6c) batida recebida parado (r15): evento do veiculoDirigivel com
//     velocidade/direcao do agressor. Calibracao: trauma 0,85x o da
//     propria, limiar 2 m/s, cooldown 0,75 s, evento velho descartado
{
  const parado = (estado, seg, opts = {}) => {
    let r;
    for (let t = 0; t < seg; t += dt)
      r = passoImpacto(estado, { alvo: [0, 0, 0], dt, contexto: 'veiculo', ...opts });
    return r;
  };
  let e = criarEstadoImpacto();
  parado(e, 0.5);
  let r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 6, direcao: [1, 0], idadeMs: 16 } });
  check('recebida 6 m/s parado sacode calibrado', r.impactosRecebidos === 1
    && r.origemImpacto === 'recebido' && r.trauma > 0.3 && r.trauma < 0.42
    && r.direcaoImpacto?.[0] > 0.99 && r.deslocDirecional > 0.01,
    `trauma=${r.trauma.toFixed(3)} impulso=${r.impulso.toFixed(3)} tranco=${(r.deslocDirecional*100).toFixed(1)}cm`);
  console.log(`recebida 6 m/s: trauma=${r.trauma.toFixed(3)} (propria seria 0,45) tranco=${(r.deslocDirecional*100).toFixed(1)}cm`);
  // overlap persistente: evento repetido no cooldown nao empilha
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 6, direcao: [1, 0], idadeMs: 16 } });
  check('recebida cooldown anti-loop', r.impactosRecebidos === 1,
    `recebidos=${r.impactosRecebidos}`);
  parado(e, 0.9);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 6, direcao: [0, 1], idadeMs: 16 } });
  check('recebida apos cooldown conta de novo', r.impactosRecebidos === 2
    && Math.abs(r.direcaoImpacto[1] - 1) < 0.01, `recebidos=${r.impactosRecebidos}`);
  // encostada de fila, evento velho, neutro: nada
  e = criarEstadoImpacto(); parado(e, 0.5);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 1.5, direcao: [1, 0], idadeMs: 16 } });
  check('recebida encostada 1,5 m/s sem shake', r.impactosRecebidos === 0 && r.trauma === 0,
    `recebidos=${r.impactosRecebidos}`);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 8, direcao: [1, 0], idadeMs: 2000 } });
  check('recebida evento velho descartado', r.impactosRecebidos === 0 && r.trauma === 0,
    `recebidos=${r.impactosRecebidos}`);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'neutro',
    batidaRecebida: { velocidade: 8, direcao: [1, 0], idadeMs: 16 } });
  check('recebida neutro nao dispara', r.impactosRecebidos === 0 && r.trauma === 0,
    `recebidos=${r.impactosRecebidos}`);
  // teto calibrado: recebida a 12 m/s nao passa de 0,85 de trauma
  e = criarEstadoImpacto(); parado(e, 0.5);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo',
    batidaRecebida: { velocidade: 12, direcao: [1, 0], idadeMs: 16 } });
  check('recebida 12 m/s teto 0,85', r.trauma > 0.75 && r.trauma <= 0.851,
    `trauma=${r.trauma.toFixed(3)}`);
  // desligado: conta, nao sacode
  e = criarEstadoImpacto(); parado(e, 0.5, { shakeAtivo: false });
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'veiculo', shakeAtivo: false,
    batidaRecebida: { velocidade: 8, direcao: [1, 0], idadeMs: 16 } });
  check('recebida desligado conta sem sacudir', r.impactosRecebidos === 1
    && r.trauma === 0 && r.impulso === 0, `trauma=${r.trauma}`);
}

// 6d) batida recebida A PE (r16): detector OBB + nucleo contexto
//     'ape'. Calibracao: fator 1,0 (sem carroceria), limiar 1,5 m/s,
//     cooldown 1 s. So camera: nenhum empurrao nasce aqui.
{
  const carro = (id, x, z, speed, dir = [1, 0, 0]) =>
    ({ id, p: [x, 0, z], speed, direction: dir });
  // detector: contato frontal dispara, lado fora da largura nao,
  // overlap persistente nao repete, saiu e voltou repete
  let det = criarDetectorBatidaPedestre({ comprimento: 4.4, largura: 1.8 });
  let ev = passoDetectorBatidaPedestre(det,
    { carros: [carro(1, -2.2, 0, 6)], posJogador: [0, 0, 0], dt });
  check('detector pedestre contato frontal', ev?.carroId === 1
    && Math.abs(ev.velocidade - 6) < 0.01 && ev.direcao[0] > 0.99,
    `ev=${JSON.stringify(ev)}`);
  ev = passoDetectorBatidaPedestre(det,
    { carros: [carro(1, -2.0, 0, 6)], posJogador: [0, 0, 0], dt });
  check('detector overlap persistente nao repete', ev === null
    && snapshotDetectorBatidaPedestre(det).eventos === 1, `ev=${ev}`);
  passoDetectorBatidaPedestre(det,
    { carros: [carro(1, -8, 0, 6)], posJogador: [0, 0, 0], dt });
  ev = passoDetectorBatidaPedestre(det,
    { carros: [carro(1, -2.2, 0, 6)], posJogador: [0, 0, 0], dt });
  check('detector saiu e voltou repete', ev?.carroId === 1
    && snapshotDetectorBatidaPedestre(det).eventos === 2, `ev=${JSON.stringify(ev)}`);
  // de lado: centro a 1,6 m lateral esta fora (meia-largura 0,9+0,32)
  det = criarDetectorBatidaPedestre({ comprimento: 4.4, largura: 1.8 });
  ev = passoDetectorBatidaPedestre(det,
    { carros: [carro(2, 0, 1.6, 8)], posJogador: [0, 0, 0], dt });
  check('detector lado sem contato nao dispara', ev === null, `ev=${JSON.stringify(ev)}`);
  ev = passoDetectorBatidaPedestre(det,
    { carros: [carro(2, 0, 1.1, 8)], posJogador: [0, 0, 0], dt });
  check('detector lateral encostando dispara', ev?.carroId === 2, `ev=${JSON.stringify(ev)}`);
  // encostado devagar que acelera dentro: dispara ao cruzar o limiar
  det = criarDetectorBatidaPedestre({ comprimento: 4.4, largura: 1.8 });
  ev = passoDetectorBatidaPedestre(det,
    { carros: [carro(3, -2.2, 0, 1)], posJogador: [0, 0, 0], dt });
  const ev2 = passoDetectorBatidaPedestre(det,
    { carros: [carro(3, -2.1, 0, 5)], posJogador: [0, 0, 0], dt });
  check('detector devagar nao, acelerando dentro sim', ev === null && ev2?.carroId === 3,
    `ev=${ev} ev2=${JSON.stringify(ev2)}`);
  // fugindo no mesmo sentido fecha menos; inativo limpa sem fantasma
  det = criarDetectorBatidaPedestre({ comprimento: 4.4, largura: 1.8 });
  passoDetectorBatidaPedestre(det, { carros: [], posJogador: [0, 0, 0], dt });
  ev = passoDetectorBatidaPedestre(det,
    { carros: [carro(4, 5 * dt - 2.2, 0, 6)], posJogador: [5 * dt, 0, 0], dt });
  check('detector fuga desconta fechamento', ev === null
    || Math.abs(ev.velocidade - 1) < 0.2, `ev=${JSON.stringify(ev)}`);
  det = criarDetectorBatidaPedestre({ comprimento: 4.4, largura: 1.8 });
  ev = passoDetectorBatidaPedestre(det,
    { carros: [carro(5, -2.2, 0, 6)], posJogador: [0, 0, 0], dt, ativo: false });
  check('detector inativo nao dispara', ev === null
    && snapshotDetectorBatidaPedestre(det).carrosEmContato === 0, `ev=${ev}`);
  // tres carros no mesmo quadro: fila de shake devolve 1 evento
  // (o mais rapido), mas o contador conta as tres batidas — a
  // missao le eventos como penalidade e subcontava p/ 1.
  det = criarDetectorBatidaPedestre({ comprimento: 4.4, largura: 1.8 });
  ev = passoDetectorBatidaPedestre(det, { carros: [
    carro('a', -2.2, 0, 5), carro('b', 0, -2.2, 8, [0, 0, 1]),
    carro('c', 2.2, 0, 3, [-1, 0, 0])],
    posJogador: [0, 0, 0], dt });
  check('3 carros no mesmo quadro: eventos=3, 1 evento devolvido',
    ev?.carroId === 'b'
    && snapshotDetectorBatidaPedestre(det).eventos === 3,
    `ev=${JSON.stringify(ev)}`);

  // nucleo 'ape': 6 m/s trauma cheio 0,45 (fator 1,0), origem propria
  const ape = (estado, seg, opts = {}) => {
    let r;
    for (let t = 0; t < seg; t += dt)
      r = passoImpacto(estado, { alvo: [0, 0, 0], dt, contexto: 'ape', ...opts });
    return r;
  };
  let e = criarEstadoImpacto(); ape(e, 0.5);
  let r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape',
    batidaRecebida: { velocidade: 6, direcao: [1, 0], idadeMs: 0 } });
  check('pedestre 6 m/s trauma cheio', r.impactosRecebidosPedestre === 1
    && r.impactosRecebidos === 0 && r.origemImpacto === 'recebido-pedestre'
    && r.trauma > 0.4 && r.trauma < 0.5 && r.deslocDirecional > 0.015,
    `trauma=${r.trauma.toFixed(3)} tranco=${(r.deslocDirecional*100).toFixed(1)}cm`);
  console.log(`pedestre 6 m/s: trauma=${r.trauma.toFixed(3)} (veiculo seria 0,38) tranco=${(r.deslocDirecional*100).toFixed(1)}cm`);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape',
    batidaRecebida: { velocidade: 6, direcao: [1, 0], idadeMs: 0 } });
  check('pedestre cooldown 1 s anti-loop', r.impactosRecebidosPedestre === 1,
    `pedestre=${r.impactosRecebidosPedestre}`);
  ape(e, 0.8); // total desde a batida < 1 s ainda
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape',
    batidaRecebida: { velocidade: 6, direcao: [0, 1], idadeMs: 0 } });
  check('pedestre cooldown maior que veiculo', r.impactosRecebidosPedestre === 1,
    `pedestre=${r.impactosRecebidosPedestre}`);
  ape(e, 0.4);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape',
    batidaRecebida: { velocidade: 6, direcao: [0, 1], idadeMs: 0 } });
  check('pedestre apos cooldown conta de novo', r.impactosRecebidosPedestre === 2,
    `pedestre=${r.impactosRecebidosPedestre}`);
  // limiar, velho, neutro, correndo e parando nao e impacto proprio
  e = criarEstadoImpacto(); ape(e, 0.5);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape',
    batidaRecebida: { velocidade: 1.2, direcao: [1, 0], idadeMs: 0 } });
  check('pedestre encostada 1,2 m/s sem shake',
    r.impactosRecebidosPedestre === 0 && r.trauma === 0, `trauma=${r.trauma}`);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'neutro',
    batidaRecebida: { velocidade: 8, direcao: [1, 0], idadeMs: 0 } });
  check('pedestre neutro (top-down) nao dispara',
    r.impactosRecebidosPedestre === 0 && r.trauma === 0, `trauma=${r.trauma}`);
  e = criarEstadoImpacto();
  let x = 0;
  for (let t = 0; t < 1; t += dt) { x += 5 * dt;
    r = passoImpacto(e, { alvo: [x, 0, 0], dt, contexto: 'ape' }); }
  for (let t = 0; t < 0.5; t += dt)
    r = passoImpacto(e, { alvo: [x, 0, 0], dt, contexto: 'ape' });
  check('pedestre correr e parar nao e impacto', r.impactos === 0 && r.trauma === 0
    && r.fovFreio === 0, `impactos=${r.impactos} trauma=${r.trauma}`);
  // teto: 12 m/s a pe chega a 1 (sem carroceria), tetos de roll valem
  e = criarEstadoImpacto(); ape(e, 0.5);
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape',
    batidaRecebida: { velocidade: 12, direcao: [1, 0], idadeMs: 0 } });
  check('pedestre 12 m/s teto cheio', r.trauma > 0.95 && r.trauma <= 1,
    `trauma=${r.trauma.toFixed(3)}`);
  // desligado: conta, nao sacode
  e = criarEstadoImpacto(); ape(e, 0.5, { shakeAtivo: false });
  r = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape', shakeAtivo: false,
    batidaRecebida: { velocidade: 8, direcao: [1, 0], idadeMs: 0 } });
  check('pedestre desligado conta sem sacudir',
    r.impactosRecebidosPedestre === 1 && r.trauma === 0 && r.impulso === 0,
    `trauma=${r.trauma}`);
}

// 6c) barco (r17): impacto proprio macio (fator 0,8, limiar 2,5),
//     sem FOV de freio ao desacelerar; encostar em manobra nao sacode;
//     recebida de carro nao vale a bordo
{
  const navegar = (estado, perfil, seg, opts = {}) => {
    let r, x = estado.ultimoAlvo?.[0] ?? 0, traumaMax = 0, fovMin = 0;
    for (let t = 0; t < seg; t += dt) {
      x += perfil(t) * dt;
      r = passoImpacto(estado, { alvo: [x, 0.5, 0], dt, contexto: 'barco', ...opts });
      traumaMax = Math.max(traumaMax, r.trauma);
      fovMin = Math.min(fovMin, r.fovFreio);
    }
    return { r, traumaMax, fovMin };
  };
  let eb = criarEstadoImpacto();
  navegar(eb, constante(6), 1);
  let sb = navegar(eb, bate(6, 0), 0.6);
  check('barco 6 m/s sacode macio', sb.r.impactosBarco === 1
    && sb.r.origemImpacto === 'barco' && sb.traumaMax > 0.28 && sb.traumaMax < 0.42,
    `barco=${sb.r.impactosBarco} trauma=${sb.traumaMax.toFixed(2)} origem=${sb.r.origemImpacto}`);
  console.log(`barco 6 m/s: trauma=${sb.traumaMax.toFixed(2)} (carro proprio seria 0,44)`);
  eb = criarEstadoImpacto();
  navegar(eb, constante(2), 1);
  sb = navegar(eb, bate(2, 0), 0.5);
  check('barco encostada 2 m/s sem shake', sb.r.impactosBarco === 0 && sb.traumaMax === 0,
    `barco=${sb.r.impactosBarco}`);
  eb = criarEstadoImpacto();
  navegar(eb, constante(10), 1);
  sb = navegar(eb, (t) => Math.max(0, 10 - 12.7 * t), 1.2); // desacelera forte
  check('barco desacelerar sem impacto nem FOV freio',
    sb.r.impactos === 0 && sb.fovMin === 0,
    `impactos=${sb.r.impactos} fovMin=${sb.fovMin}`);
  eb = criarEstadoImpacto();
  navegar(eb, constante(0), 0.5,
    { batidaRecebida: { velocidade: 8, direcao: [1, 0], idadeMs: 0 } });
  sb = navegar(eb, constante(0), 0.5);
  check('barco recebida de carro ignorada', sb.r.impactosRecebidos === 0
    && sb.traumaMax === 0, `recebidos=${sb.r.impactosRecebidos}`);
  eb = criarEstadoImpacto();
  navegar(eb, constante(12), 1, { shakeAtivo: false });
  sb = navegar(eb, bate(12, 0), 0.6, { shakeAtivo: false });
  check('barco desligado conta sem sacudir', sb.r.impactosBarco === 1
    && sb.traumaMax === 0, `barco=${sb.r.impactosBarco} trauma=${sb.traumaMax}`);
}

// 6d) entrada na agua (r17): cair de altura sacode (fator 0,7),
//     entrar andando nao, nadar e parar nao, flip de modo nao repete
{
  const cair = (estado, vQueda, { de = 'ape', segQueda = 0.5 } = {}) => {
    // cai a vQueda no contexto de origem e entra no nado
    let r, y = 10, traumaMax = 0;
    for (let t = 0; t < segQueda; t += dt) {
      y -= vQueda * dt;
      r = passoImpacto(estado, { alvo: [0, y, 0], dt, contexto: de });
    }
    for (let t = 0; t < 0.8; t += dt) {
      r = passoImpacto(estado, { alvo: [0, y, 0], dt, contexto: 'nado' });
      traumaMax = Math.max(traumaMax, r.trauma);
    }
    return { r, traumaMax };
  };
  let en = criarEstadoImpacto();
  let sn = cair(en, 6.3); // queda de ~2 m
  check('entrada agua queda 2 m sacode', sn.r.entradasAgua === 1
    && sn.r.origemImpacto === 'entrada-agua'
    && sn.traumaMax > 0.22 && sn.traumaMax < 0.42,
    `entradas=${sn.r.entradasAgua} trauma=${sn.traumaMax.toFixed(2)} vel=${sn.r.ultimaEntradaVel}`);
  console.log(`entrada agua 6,3 m/s: trauma=${sn.traumaMax.toFixed(2)}`);
  en = criarEstadoImpacto();
  sn = cair(en, 1); // entrar andando pela margem
  check('entrada agua andando sem shake', sn.r.entradasAgua === 0 && sn.traumaMax === 0,
    `entradas=${sn.r.entradasAgua}`);
  en = criarEstadoImpacto();
  sn = cair(en, 9.9, { de: 'barco' }); // cair do barco de altura
  check('entrada agua do barco sacode', sn.r.entradasAgua === 1
    && sn.traumaMax > 0.45 && sn.traumaMax < 0.68,
    `entradas=${sn.r.entradasAgua} trauma=${sn.traumaMax.toFixed(2)}`);
  // nadar a 5 m/s e parar de repente: sem impacto proprio
  en = criarEstadoImpacto();
  let r, x = 0, traumaMax = 0;
  for (let t = 0; t < 1; t += dt) { x += 5 * dt;
    r = passoImpacto(en, { alvo: [x, 0, 0], dt, contexto: 'nado' }); }
  for (let t = 0; t < 0.6; t += dt) {
    r = passoImpacto(en, { alvo: [x, 0, 0], dt, contexto: 'nado' });
    traumaMax = Math.max(traumaMax, r.trauma); }
  check('nadar e parar nao e impacto', r.impactos === 0 && traumaMax === 0,
    `impactos=${r.impactos}`);
  // flip ape->nado de novo logo apos a entrada (superficie ondulada):
  // cooldown de 1,5 s + sem queda nova = nao repete
  en = criarEstadoImpacto();
  cair(en, 6.3);
  let y = 6.85;
  for (let t = 0; t < 0.2; t += dt)
    r = passoImpacto(en, { alvo: [0, y, 0], dt, contexto: 'ape' });
  for (let t = 0; t < 0.2; t += dt)
    r = passoImpacto(en, { alvo: [0, y, 0], dt, contexto: 'nado' });
  check('entrada agua flip nao repete', r.entradasAgua === 1,
    `entradas=${r.entradasAgua}`);
  // top-down caindo na agua: neutro, sem shake
  en = criarEstadoImpacto();
  sn = cair(en, 8, { de: 'neutro' });
  check('entrada agua top-down neutro', sn.r.entradasAgua === 0 && sn.traumaMax === 0,
    `entradas=${sn.r.entradasAgua}`);
}

// 7) integração: cameraModos real (three) — dirigindo ocupado, colisão
//    sacode via aplicarShakeVeiculo + deslocamento, freio fecha o FOV
//    líquido. Na VM sem three pula.
try {
  const THREE = await import('three');
  const { criarCameraModos } = await import('../src/cameraModos.js');
  const topDown = { active: true, toggle() { this.active = !this.active; },
    update() {}, snapshot: () => ({ yaw: 0, active: true }) };
  const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const modos = criarCameraModos({ camera, topDown });
  modos.set('terceira-pessoa', [0, 0, 0]);
  // dirige a 20 m/s ocupado; main posiciona via syncCamera (lookAt) —
  // aqui o lookAt é simulado zerando a rotação antes do shake
  x = 0;
  for (let t = 0; t < 3; t += dt) { x += 20 * dt; modos.update(dt, [x, 0, 0], { veiculoOcupado: true }); }
  let snap = modos.snapshot();
  check('integração kick dirigindo', snap.fov.extra > 6 && snap.impacto.impactos === 0,
    `fovExtra=${snap.fov.extra} atual=${snap.fov.atual}`);
  // freia forte 20→8: FOV líquido fecha bem abaixo do kick sozinho
  let fovFreioMin = 0, fovMin = Infinity;
  for (let t = 0; t < 1; t += dt) {
    x += Math.max(8, 20 - 12.7 * t) * dt;
    modos.update(dt, [x, 0, 0], { veiculoOcupado: true });
    fovFreioMin = Math.min(fovFreioMin, modos.snapshot().fov.freio);
    fovMin = Math.min(fovMin, camera.fov);
  }
  snap = modos.snapshot();
  check('integração freio fecha FOV líquido', fovFreioMin < -2.5 && snap.impacto.impactos === 0
    && fovMin >= 68 - 4.51,
    `freio=${fovFreioMin.toFixed(2)}° fovMin=${fovMin.toFixed(2)}`);
  // volta a 12 m/s e bate: shake roll/pitch + deslocamento Y
  for (let t = 0; t < 2; t += dt) { x += 12 * dt; modos.update(dt, [x, 0, 0], { veiculoOcupado: true }); }
  let rollMax = 0, yOsc = 0;
  for (let t = 0; t < 0.8; t += dt) {
    modos.update(dt, [x, 0, 0], { veiculoOcupado: true }); // posição congelada = colisão
    camera.rotation.set(0, 0, 0); // lookAt do syncCamera
    modos.aplicarShakeVeiculo();
    rollMax = Math.max(rollMax, Math.abs(graus(camera.rotation.z)));
    yOsc = Math.max(yOsc, Math.abs(modos.deslocamentoBobMundo()[1]));
  }
  snap = modos.snapshot();
  check('integração colisão sacode', snap.impacto.impactos === 1
    && snap.impacto.ultimoImpactoVel > 11 && rollMax > 0.5 && rollMax <= 1.51 && yOsc > 0.01,
    `impactos=${snap.impacto.impactos} vel=${snap.impacto.ultimoImpactoVel} roll=${rollMax.toFixed(2)}° y=${(yOsc * 100).toFixed(1)}cm`);
  for (let t = 0; t < 2; t += dt) modos.update(dt, [x, 0, 0], { veiculoOcupado: true });
  snap = modos.snapshot();
  camera.rotation.set(0, 0, 0); modos.aplicarShakeVeiculo();
  check('integração shake recupera', snap.impacto.trauma === 0 && camera.rotation.z === 0,
    `trauma=${snap.impacto.trauma}`);

  // batida recebida parado (r15): agressor empurrando no sentido do
  // olhar (-Z com yaw 0, batida atras) joga a cabeca para tras
  // (pitch +), tranco desloca no sentido do empurrao (-Z)
  {
    const camera3 = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
    const modos3 = criarCameraModos({ camera: camera3, topDown });
    modos3.set('terceira-pessoa', [0, 0, 0]);
    for (let t = 0; t < 0.5; t += dt) modos3.update(dt, [0, 0, 0], { veiculoOcupado: true });
    modos3.update(dt, [0, 0, 0], { veiculoOcupado: true,
      batidaRecebida: { velocidade: 8, direcao: [0, -1], idadeMs: 16 } });
    let pitchMax = 0, trancoZMin = 0;
    for (let t = 0; t < 0.4; t += dt) {
      modos3.update(dt, [0, 0, 0], { veiculoOcupado: true });
      camera3.rotation.set(0, 0, 0); modos3.aplicarShakeVeiculo();
      pitchMax = Math.max(pitchMax, graus(camera3.rotation.x));
      trancoZMin = Math.min(trancoZMin, modos3.deslocamentoBobMundo()[2]);
    }
    const snap3 = modos3.snapshot();
    check('integração recebida atrás cabeça p/ trás', snap3.impacto.impactosRecebidos === 1
      && snap3.impacto.origemImpacto === 'recebido' && pitchMax > 0.15
      && pitchMax <= 1.71 && trancoZMin < -0.005,
      `recebidos=${snap3.impacto.impactosRecebidos} pitchMax=${pitchMax.toFixed(2)}° trancoZ=${(trancoZMin*100).toFixed(1)}cm`);
    console.log(`integração recebida: pitchMax=${pitchMax.toFixed(2)}° trancoZMin=${(trancoZMin*100).toFixed(1)}cm`);
  }
  // batida a pe (r16): 1a pessoa pitch/roll + tranco no
  // deslocamento; 3a pessoa posicao/orientacao sacodem sem main
  {
    const cameraP = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
    const modosP = criarCameraModos({ camera: cameraP, topDown });
    modosP.set('primeira-pessoa', [0, 0, 0]);
    for (let t = 0; t < 0.5; t += dt) modosP.update(dt, [0, 0, 0], {});
    modosP.update(dt, [0, 0, 0],
      { batidaRecebidaPedestre: { velocidade: 8, direcao: [0, -1], idadeMs: 0 } });
    let pitchMax = 0, trancoZMin = 0, rollMaxP = 0;
    for (let t = 0; t < 0.4; t += dt) {
      modosP.update(dt, [0, 0, 0], {});
      pitchMax = Math.max(pitchMax, graus(cameraP.rotation.x));
      rollMaxP = Math.max(rollMaxP, Math.abs(graus(cameraP.rotation.z)));
      trancoZMin = Math.min(trancoZMin, modosP.deslocamentoBobMundo()[2]);
    }
    const snapP = modosP.snapshot();
    check('integração pedestre 1a atrás cabeça p/ trás',
      snapP.impacto.impactosRecebidosPedestre === 1
      && snapP.impacto.origemImpacto === 'recebido-pedestre'
      && pitchMax > 0.15 && pitchMax <= 1.71 && rollMaxP <= 1.51
      && trancoZMin < -0.005,
      `pedestre=${snapP.impacto.impactosRecebidosPedestre} pitchMax=${pitchMax.toFixed(2)}° roll=${rollMaxP.toFixed(2)}° trancoZ=${(trancoZMin*100).toFixed(1)}cm`);
    console.log(`integração pedestre 1a: pitchMax=${pitchMax.toFixed(2)}° trancoZMin=${(trancoZMin*100).toFixed(1)}cm`);
    for (let t = 0; t < 2; t += dt) modosP.update(dt, [0, 0, 0], {});
    check('integração pedestre recupera sem resíduo',
      modosP.snapshot().impacto.trauma === 0
      && Math.abs(cameraP.rotation.x) < 0.001
      && Math.abs(modosP.deslocamentoBobMundo()[2]) < 0.001,
      `trauma=${modosP.snapshot().impacto.trauma} pitch=${cameraP.rotation.x}`);
  }
  {
    const cameraT = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
    const modosT = criarCameraModos({ camera: cameraT, topDown });
    modosT.set('terceira-pessoa', [0, 0, 0]);
    for (let t = 0; t < 1.5; t += dt) modosT.update(dt, [0, 0, 0], {});
    const posBase = cameraT.position.clone();
    modosT.update(dt, [0, 0, 0],
      { batidaRecebidaPedestre: { velocidade: 8, direcao: [1, 0], idadeMs: 0 } });
    let desvioMax = 0, rollMaxT = 0;
    for (let t = 0; t < 0.4; t += dt) {
      modosT.update(dt, [0, 0, 0], {});
      desvioMax = Math.max(desvioMax, cameraT.position.distanceTo(posBase));
      rollMaxT = Math.max(rollMaxT, Math.abs(graus(cameraT.rotation.z)));
    }
    const snapT = modosT.snapshot();
    check('integração pedestre 3a sacode posicao/orientacao',
      snapT.impacto.impactosRecebidosPedestre === 1 && desvioMax > 0.005
      && rollMaxT > 0.05 && rollMaxT <= 1.51,
      `pedestre=${snapT.impacto.impactosRecebidosPedestre} desvio=${(desvioMax*100).toFixed(1)}cm roll=${rollMaxT.toFixed(2)}°`);
    console.log(`integração pedestre 3a: desvio=${(desvioMax*100).toFixed(1)}cm roll=${rollMaxT.toFixed(2)}°`);
  }

  // barco + entrada na agua (r17): modoAgua do main vira contexto;
  // 3a a bordo sacode posicao/orientacao, queda p/ nado sacode
  {
    const cameraB = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
    const modosB = criarCameraModos({ camera: cameraB, topDown });
    modosB.set('terceira-pessoa', [0, 0.5, 0]);
    let xb = 0;
    for (let t = 0; t < 1.5; t += dt) modosB.update(dt, [0, 0.5, 0], { modoAgua: 'BARCO' });
    const posBaseB = cameraB.position.clone();
    for (let t = 0; t < 1; t += dt) { xb += 6 * dt;
      modosB.update(dt, [xb, 0.5, 0], { modoAgua: 'BARCO' }); }
    let desvioB = 0, rollB = 0;
    for (let t = 0; t < 0.5; t += dt) {
      modosB.update(dt, [xb, 0.5, 0], { modoAgua: 'BARCO' }); // casco parou
      rollB = Math.max(rollB, Math.abs(graus(cameraB.rotation.z)));
    }
    const snapB = modosB.snapshot();
    check('integração barco 3a sacode', snapB.impacto.impactosBarco === 1
      && snapB.impacto.origemImpacto === 'barco'
      && snapB.impacto.contextoImpacto === 'barco'
      && rollB > 0.05 && rollB <= 1.51 && snapB.fov.freio === 0,
      `barco=${snapB.impacto.impactosBarco} roll=${rollB.toFixed(2)}° contexto=${snapB.impacto.contextoImpacto}`);
    console.log(`integração barco 3a: roll=${rollB.toFixed(2)}° trauma=${snapB.impacto.trauma}`);
  }
  {
    const cameraN = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
    const modosN = criarCameraModos({ camera: cameraN, topDown });
    modosN.set('primeira-pessoa', [0, 10, 0]);
    let y = 10;
    for (let t = 0; t < 0.5; t += dt) { y -= 6.3 * dt;
      modosN.update(dt, [0, y, 0], { modoAgua: 'A PÉ' }); }
    let pitchMinN = 0;
    for (let t = 0; t < 0.5; t += dt) {
      modosN.update(dt, [0, y, 0], { modoAgua: 'NADANDO' });
      pitchMinN = Math.min(pitchMinN, graus(cameraN.rotation.x));
    }
    const snapN = modosN.snapshot();
    check('integração entrada agua 1a mergulha', snapN.impacto.entradasAgua === 1
      && snapN.impacto.origemImpacto === 'entrada-agua'
      && snapN.impacto.contextoImpacto === 'nado' && pitchMinN < -0.05,
      `entradas=${snapN.impacto.entradasAgua} pitchMin=${pitchMinN.toFixed(2)}° contexto=${snapN.impacto.contextoImpacto}`);
    console.log(`integração entrada agua 1a: pitchMin=${pitchMinN.toFixed(2)}° trauma=${snapN.impacto.trauma}`);
  }
  // desligado via parâmetros
  const camera2 = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const modos2 = criarCameraModos({ camera: camera2, topDown,
    parametros: { shakeColisao: false, fovFreio: false } });
  modos2.set('terceira-pessoa', [0, 0, 0]);
  x = 0;
  for (let t = 0; t < 2; t += dt) { x += 15 * dt; modos2.update(dt, [x, 0, 0], { veiculoOcupado: true }); }
  rollMax = 0;
  for (let t = 0; t < 0.8; t += dt) {
    modos2.update(dt, [x, 0, 0], { veiculoOcupado: true });
    camera2.rotation.set(0, 0, 0); modos2.aplicarShakeVeiculo();
    rollMax = Math.max(rollMax, Math.abs(camera2.rotation.z));
  }
  check('integração desligado neutro', rollMax === 0
    && modos2.snapshot().impacto.trauma === 0 && modos2.snapshot().fov.freio === 0,
    `roll=${rollMax}`);
  console.log(`integração: impacto=${JSON.stringify(snap.impacto)} fov=${JSON.stringify(snap.fov)}`);
} catch (err) {
  if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
  console.log('BOAS-PULADO: integração pulada (sem three)');
}

// 'false' (URL/save) nao liga shake/freio declarados desligados.
{
  const e = criarEstadoImpacto(); let r;
  for (let i = 0; i < 10; i++) r = passoImpacto(e,
    { alvo: [i * 0.2, 0, 0], dt, contexto: 'veiculo',
      shakeAtivo: 'false', freioAtivo: 'false' });
  r = passoImpacto(e, { alvo: [1.8, 0, 0], dt, contexto: 'veiculo',
    shakeAtivo: 'false', freioAtivo: 'false' });
  check("'false' nao liga shake/freio", r.trauma === 0 && r.fovFreio === 0,
    `trauma=${r.trauma} fovFreio=${r.fovFreio}`);
}

check('opções null = padrão', JSON.stringify(passoImpacto(criarEstadoImpacto(), null))
  === JSON.stringify(passoImpacto(criarEstadoImpacto(), {})));

// Getter hostil em opções/parâmetros/evento e estado
// nulo/primitivo/congelado valem o neutro declarado sem lançar,
// mesma régua do chase/lean/bob/FOV.
{
  const hostil = (campo) => Object.defineProperty({}, campo,
    { get() { throw new Error('boom'); } });
  const comHostil = (base, campo) => Object.assign(hostil(campo), base);
  const neutro = passoImpacto(criarEstadoImpacto(),
    { alvo: [0, 0, 0], dt, contexto: 'veiculo' });
  const formas = [
    passoImpacto(criarEstadoImpacto(),
      comHostil({ alvo: [0, 0, 0], contexto: 'veiculo' }, 'dt')),
    passoImpacto(criarEstadoImpacto(),
      { alvo: [0, 0, 0], dt, contexto: 'veiculo', parametros: hostil('rollMax') }),
    passoImpacto(null, { alvo: [0, 0, 0], dt, contexto: 'veiculo' }),
    passoImpacto('false', { alvo: [0, 0, 0], dt, contexto: 'veiculo' }),
    passoImpacto(Object.freeze(criarEstadoImpacto()),
      { alvo: [0, 0, 0], dt, contexto: 'veiculo' }),
  ];
  // dt ilegível vale passo 0 (desde* não avança); as demais formas
  // são o neutro exato do passo são.
  check('hostil/nulo/congelado neutro sem lançar',
    formas[0].trauma === 0 && formas[0].impactos === 0
    && formas.slice(1).every((r) => JSON.stringify(r) === JSON.stringify(neutro)));
  const e = criarEstadoImpacto();
  passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape' });
  const rEvento = passoImpacto(e, { alvo: [0, 0, 0], dt, contexto: 'ape',
    batidaRecebida: comHostil({ velocidade: 5 }, 'idadeMs') });
  check('evento hostil descartado sem lançar',
    rEvento.trauma === 0 && rEvento.impactosRecebidosPedestre === 0);
  const revogado = (o) => { const r = Proxy.revocable(o, {}); r.revoke(); return r.proxy; };
  const eRev = criarEstadoImpacto();
  eRev.ultimoAlvo = revogado([0, 0, 0]);
  eRev.ultimaDirecao = revogado([1, 0]);
  eRev.direcaoImpacto = revogado([1, 0]);
  const rRev = passoImpacto(eRev, { alvo: [0, 0, 0], dt, contexto: 'veiculo' });
  check('alvo/ultimoAlvo/direção revogados valem neutro sem lançar',
    passoImpacto(criarEstadoImpacto(),
      { alvo: revogado([0, 0, 0]), dt, contexto: 'veiculo' }).trauma === 0
      && rRev.trauma === 0 && rRev.direcaoImpacto === null
      && JSON.stringify(eRev.ultimoAlvo) === '[0,0,0]');
  let leituras = 0;
  passoImpacto(criarEstadoImpacto(), { alvo: [0, 0, 0], contexto: 'veiculo',
    get dt() { leituras++; return dt; } });
  check('getter mutante lido 1x', leituras === 1, `leituras=${leituras}`);
  check('reiniciar ausente devolve neutro novo',
    reiniciarImpacto(null).trauma === 0
    && reiniciarImpacto(Object.freeze(criarEstadoImpacto())) !== null);
}

console.log(`test-camera-impacto ${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
