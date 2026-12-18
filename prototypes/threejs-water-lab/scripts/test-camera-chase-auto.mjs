// Zoom auto da chase a pé correndo + antecipação lateral em curva fechada.
// Simulação determinística do núcleo puro (sem three): roda na VM e no PC.
import { criarEstadoChaseAuto, passoChaseAuto, reiniciarChaseAuto } from '../src/cameraChaseCore.js';

let ok = 0, total = 0;
const check = (nome, cond, extra = '') => { total++; if (cond) ok++; else console.log(`FALHOU ${nome} ${extra}`); };
const dt = 1 / 60;

// anda em linha reta a `vel` por `seg`, yaw fixo; devolve último passo
function reta(estado, vel, seg, yaw = 0) {
  let r, x = estado.ultimoAlvo?.[0] ?? 0;
  for (let t = 0; t < seg; t += dt) { x += vel * dt; r = passoChaseAuto(estado, { alvo: [x, 0, 0], yaw, dt }); }
  return r;
}
// arco de raio R a `vel`, virando para a esquerda (yaw cresce)
function arco(estado, R, vel, seg) {
  let r, ang = 0; const yawRate = vel / R;
  for (let t = 0; t < seg; t += dt) {
    ang += yawRate * dt;
    r = passoChaseAuto(estado, { alvo: [R * Math.sin(ang), 0, -R * (1 - Math.cos(ang))], yaw: ang, dt });
  }
  return r;
}

// 1) andar (3,8 m/s) não mexe no zoom; correr (5,0) abre +50%
let e = criarEstadoChaseAuto();
let r = reta(e, 3.8, 4);
check('andar zoom neutro', Math.abs(r.fatorZoom - 1) < 0.01, `fator=${r.fatorZoom.toFixed(3)}`);
r = reta(e, 5.0, 4);
check('correr zoom cheio', r.fatorZoom > 1.45 && r.fatorZoom <= 1.5, `fator=${r.fatorZoom.toFixed(3)}`);
console.log(`zoom: andar=${1} correr=${r.fatorZoom.toFixed(3)} (3,4m -> ${(3.4 * r.fatorZoom).toFixed(2)}m)`);

// 2) parar volta suave, sem salto por quadro
let maiorPasso = 0, anterior = r.fatorZoom;
for (let t = 0; t < 5; t += dt) {
  r = passoChaseAuto(e, { alvo: e.ultimoAlvo, yaw: 0, dt });
  maiorPasso = Math.max(maiorPasso, Math.abs(r.fatorZoom - anterior)); anterior = r.fatorZoom;
}
check('parar volta ao neutro', Math.abs(r.fatorZoom - 1) < 0.02, `fator=${r.fatorZoom.toFixed(3)}`);
check('volta sem salto', maiorPasso < 0.02, `maiorPasso=${maiorPasso.toFixed(4)}`);

// 3) curva fechada correndo: ombro para dentro (esquerda => extra negativo)
e = criarEstadoChaseAuto(); reta(e, 5, 2);
r = arco(e, 6, 5, 3); // yawRate = 0,83 rad/s
check('curva esquerda ombro dentro', r.ombroExtra < -0.1, `extra=${r.ombroExtra.toFixed(3)} yawRate=${r.yawRate.toFixed(2)}`);
console.log(`curva R6 5m/s: ombroExtra=${r.ombroExtra.toFixed(3)}m yawRate=${r.yawRate.toFixed(2)}rad/s`);
const extraEsq = r.ombroExtra;
// endireita: extra decai para ~0
r = reta(e, 5, 3, Math.atan2(1, 0) * 0 + (e.ultimoYaw ?? 0));
check('endireitar decai', Math.abs(r.ombroExtra) < 0.03, `extra=${r.ombroExtra.toFixed(3)}`);

// 4) curva para a direita espelha o sinal
e = criarEstadoChaseAuto(); reta(e, 5, 2);
let ang = 0;
for (let t = 0; t < 3; t += dt) { ang -= (5 / 6) * dt; r = passoChaseAuto(e, { alvo: [6 * Math.sin(ang), 0, 6 * (1 - Math.cos(ang))], yaw: ang, dt }); }
check('curva direita espelha', r.ombroExtra > 0.1 && Math.abs(r.ombroExtra + extraEsq) < 0.05,
  `extra=${r.ombroExtra.toFixed(3)} vs esq=${extraEsq.toFixed(3)}`);

// 5) ajuste de mira parado/lento não antecipa; andar em curva também não
e = criarEstadoChaseAuto(); reta(e, 3.8, 2);
r = arco(e, 4, 3.8, 3); // yawRate alto mas velocidade de andar
check('andar em curva sem antecipação forte', Math.abs(r.ombroExtra) < 0.08, `extra=${r.ombroExtra.toFixed(3)}`);

// 6) ângulo até o ponto 7 m à frente no arco R6: dentro < neutro
const anguloAte = (extra) => {
  const R = 6, a = 7 / R, ahead = [R * Math.sin(a), R * (1 - Math.cos(a))];
  const cam = [-3.4, -(0.55 + extra)];
  return Math.atan2(ahead[1] - cam[1], ahead[0] - cam[0]) * 57.2958;
};
check('ângulo à frente reduz', anguloAte(extraEsq) < anguloAte(0) - 1,
  `${anguloAte(0).toFixed(1)} -> ${anguloAte(extraEsq).toFixed(1)}`);
console.log(`ângulo ponto 7m à frente R6: ${anguloAte(0).toFixed(1)}° -> ${anguloAte(extraEsq).toFixed(1)}°`);

// 7) teleporte zera sem zoom fantasma; dt grande estável
e = criarEstadoChaseAuto(); reta(e, 5, 3);
r = passoChaseAuto(e, { alvo: [500, 0, 500], yaw: 0, dt });
check('teleporte neutro', r.fatorZoom === 1 && r.ombroExtra === 0 && r.velocidade === 0);
// teleporte vertical no mesmo XZ (restore Alta↔Baixa) idem; queda
// real de 20 m/s correndo não zera o zoom.
e = criarEstadoChaseAuto(); reta(e, 5, 3);
r = passoChaseAuto(e, { alvo: [e.ultimoAlvo[0], 70, 0], yaw: 0, dt });
check('teleporte vertical neutro', r.fatorZoom === 1 && r.velocidade === 0,
  `fator=${r.fatorZoom} vel=${r.velocidade}`);
e = criarEstadoChaseAuto(); reta(e, 5, 3);
r = passoChaseAuto(e, { alvo: [e.ultimoAlvo[0] + 5 * dt, -20 * dt, 0], yaw: 0, dt });
check('queda real não zera zoom', r.fatorZoom > 1.4, `fator=${r.fatorZoom}`);
e = criarEstadoChaseAuto();
for (let t = 0; t < 4; t += 0.25) r = passoChaseAuto(e, { alvo: [5 * t, 0, 0], yaw: t * 0.5, dt: 0.25 });
check('dt=0,25 estável', Number.isFinite(r.fatorZoom) && r.fatorZoom > 1.2 && Math.abs(r.ombroExtra) <= 0.45,
  `fator=${r.fatorZoom.toFixed(2)} extra=${r.ombroExtra.toFixed(2)}`);

// 8) reiniciar volta ao neutro
reiniciarChaseAuto(e);
r = passoChaseAuto(e, { alvo: [0, 0, 0], yaw: 0, dt });
check('reiniciar neutro', r.fatorZoom === 1 && r.ombroExtra === 0);

// 9) integração: cameraModos real (three) com alvo correndo em 3ª pessoa.
// Na VM sem three o import falha e a prova fica só no PC.
try {
  const THREE = await import('three');
  const { criarCameraModos } = await import('../src/cameraModos.js');
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  const topDown = { active: true, toggle() { this.active = !this.active; },
    update() {}, snapshot: () => ({ yaw: 0, active: true }) };
  const modos = criarCameraModos({ camera, topDown });
  modos.set('terceira-pessoa', [0, 0, 0]);
  let x = 0;
  for (let t = 0; t < 6; t += dt) { x += 5 * dt; modos.update(dt, [x, 0, 0]); }
  const snap = modos.snapshot();
  check('integração zoom auto no snapshot', snap.chase && snap.chase.fatorZoom > 1.4,
    JSON.stringify(snap.chase));
  check('integração manual intacta', snap.distancia === 3.4, `distancia=${snap.distancia}`);
  check('integração distância efetiva abriu', snap.distanciaEfetiva > 4.5,
    `efetiva=${snap.distanciaEfetiva}`);
  console.log(`integração: chase=${JSON.stringify(snap.chase)} efetiva=${snap.distanciaEfetiva}m manual=${snap.distancia}m`);
} catch (err) {
  if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
  console.log('BOAS-PULADO: integração pulada (sem three)');
}

// 10) alvo/yaw/parametros invalidos nao envenenam o estado
{
  const e2 = criarEstadoChaseAuto(); reta(e2, 5, 2);
  let r2 = passoChaseAuto(e2, { alvo: [NaN, 0, 0], yaw: NaN, dt });
  check('alvo NaN mantem saida finita',
    [r2.fatorZoom, r2.ombroExtra].every(Number.isFinite), JSON.stringify(r2));
  r2 = passoChaseAuto(e2, { alvo: [e2.ultimoAlvo[0] + 5 * dt, 0, 0], yaw: 0, dt,
    parametros: { tauAfasta: NaN, velCheia: 1, velInicio: 9 } });
  check('passo valido depois do NaN segue finito',
    [r2.fatorZoom, r2.ombroExtra, r2.velocidade].every(Number.isFinite),
    JSON.stringify(r2));
  // Yaw absurdo dos dois sinais: a diferença crua transbordava p/
  // Infinity e yawRate/ombroExtra saíam NaN correndo; normalizado
  // em [-π, π) na entrada e no estado, a saída segue finita e o
  // ultimoYaw gravado fica na faixa.
  r2 = passoChaseAuto(e2, { alvo: [e2.ultimoAlvo[0] + 5 * dt, 0, 0],
    yaw: 1e308, dt });
  r2 = passoChaseAuto(e2, { alvo: [e2.ultimoAlvo[0] + 5 * dt, 0, 0],
    yaw: -1e308, dt });
  check('yaw absurdo oposto não gera NaN',
    [r2.fatorZoom, r2.ombroExtra, r2.velocidade, r2.yawRate]
      .every(Number.isFinite)
      && e2.ultimoYaw >= -Math.PI && e2.ultimoYaw < Math.PI,
    JSON.stringify({ r2, ultimoYaw: e2.ultimoYaw }));
  // Yaw acumulado além de uma volta equivale ao ângulo curto:
  // 2π + 0,1 a partir de 0,1 não é curva nenhuma.
  const e4 = criarEstadoChaseAuto(); reta(e4, 5, 2, 0.1);
  const r4 = passoChaseAuto(e4, { alvo: [e4.ultimoAlvo[0] + 5 * dt, 0, 0],
    yaw: Math.PI * 2 + 0.1, dt });
  check('yaw acumulado de volta inteira não inventa curva',
    Math.abs(r4.yawRate) < 1e-9 && Math.abs(e4.ultimoYaw - 0.1) < 1e-9,
    JSON.stringify({ r4, ultimoYaw: e4.ultimoYaw }));
}
check('opções null = padrão', JSON.stringify(passoChaseAuto(criarEstadoChaseAuto(), null))
  === JSON.stringify(passoChaseAuto(criarEstadoChaseAuto(), {})));

// 11) getter hostil em opções/parâmetros/alvo/estado não derruba o
// passo: campo ilegível vale o padrão/neutro declarado, campo são ao
// lado segue valendo e estado congelado devolve a saída sem lançar.
{
  const neutro = { fatorZoom: 1, ombroExtra: 0, velocidade: 0, yawRate: 0 };
  const alvoHostil = [0, 0, 0];
  Object.defineProperty(alvoHostil, '0', { get() { throw new Error('boom'); } });
  const casos = [
    passoChaseAuto(criarEstadoChaseAuto(), { alvo: [0, 0, 0], yaw: 0, dt,
      parametros: { get tauAfasta() { throw new Error('boom'); }, ganhoMax: 0 } }),
    passoChaseAuto(criarEstadoChaseAuto(),
      { get alvo() { throw new Error('boom'); }, yaw: 0, dt }),
    passoChaseAuto(criarEstadoChaseAuto(), { alvo: alvoHostil, yaw: 0, dt }),
    passoChaseAuto(null, { alvo: [0, 0, 0], yaw: 0, dt }),
    passoChaseAuto(Object.freeze(criarEstadoChaseAuto()),
      { alvo: [0, 0, 0], yaw: 0, dt }),
  ];
  check('getter hostil vale neutro sem lançar',
    casos.every((r) => JSON.stringify(r) === JSON.stringify(neutro)),
    JSON.stringify(casos));
  const revogado = (o) => { const r = Proxy.revocable(o, {}); r.revoke(); return r.proxy; };
  const eRev = criarEstadoChaseAuto(); eRev.ultimoAlvo = revogado([0, 0, 0]);
  check('alvo/ultimoAlvo revogados valem neutro sem lançar',
    JSON.stringify(passoChaseAuto(criarEstadoChaseAuto(),
      { alvo: revogado([0, 0, 0]), yaw: 0, dt })) === JSON.stringify(neutro)
      && JSON.stringify(passoChaseAuto(eRev,
        { alvo: [0, 0, 0], yaw: 0, dt })) === JSON.stringify(neutro)
      && JSON.stringify(eRev.ultimoAlvo) === '[0,0,0]');
  check('reiniciar estado ausente devolve neutro',
    JSON.stringify(reiniciarChaseAuto(null))
      === JSON.stringify(criarEstadoChaseAuto()));
  let leituras = 0;
  const e3 = criarEstadoChaseAuto();
  passoChaseAuto(e3, { alvo: [0, 0, 0], yaw: 0, dt });
  const r3 = passoChaseAuto(e3, { alvo: [5 * dt, 0, 0], yaw: 0, dt,
    parametros: { get ganhoMax() { leituras++; return leituras === 1 ? 0 : 2; } } });
  check('parâmetro mutante lido uma vez', leituras === 1 && r3.fatorZoom === 1,
    `leituras=${leituras} fator=${r3.fatorZoom}`);
}

console.log(`test-camera-chase-auto ${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
