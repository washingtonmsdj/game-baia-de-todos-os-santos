// FOV kick leve correndo/dirigindo + antecipação de pitch em ladeira/escada.
// Simulação determinística do núcleo puro (sem three): roda na VM e no PC.
import { criarEstadoFovPitch, passoFovPitch, reiniciarFovPitch } from '../src/cameraFovPitchCore.js';

let ok = 0, total = 0;
const check = (nome, cond, extra = '') => { total++; if (cond) ok++; else console.log(`FALHOU ${nome} ${extra}`); };
const dt = 1 / 60;
const graus = (rad) => rad * 57.2958;

// anda/dirige em linha reta a `vel` com inclinação `grade` (dy por m horizontal)
function reta(estado, vel, seg, grade = 0, contexto = 'pe') {
  let r, x = estado.ultimoAlvo?.[0] ?? 0, y = estado.ultimoAlvo?.[1] ?? 0;
  for (let t = 0; t < seg; t += dt) {
    x += vel * dt; y += vel * grade * dt;
    r = passoFovPitch(estado, { alvo: [x, y, 0], dt, contexto });
  }
  return r;
}

// 1) a pé: andar (3,8) sem kick; correr (5,0) abre +3,5°; parar fecha suave
let e = criarEstadoFovPitch();
let r = reta(e, 3.8, 4);
check('andar sem kick', r.fovExtra < 0.05, `extra=${r.fovExtra.toFixed(3)}`);
r = reta(e, 5.0, 5);
check('correr kick cheio', r.fovExtra > 3.2 && r.fovExtra <= 3.5, `extra=${r.fovExtra.toFixed(2)}`);
console.log(`fov a pé: andar~0 correr=${r.fovExtra.toFixed(2)}°`);
let maiorPasso = 0, anterior = r.fovExtra;
for (let t = 0; t < 6; t += dt) {
  r = passoFovPitch(e, { alvo: e.ultimoAlvo, dt, contexto: 'pe' });
  maiorPasso = Math.max(maiorPasso, Math.abs(r.fovExtra - anterior)); anterior = r.fovExtra;
}
check('parar fecha o kick', r.fovExtra < 0.1, `extra=${r.fovExtra.toFixed(3)}`);
check('fechar sem salto', maiorPasso < 0.06, `maiorPasso=${maiorPasso.toFixed(4)}°/quadro`);

// 2) dirigindo: rua lenta sem kick, rápido +8°, ré (6 m/s) sem kick
e = criarEstadoFovPitch();
r = reta(e, 8, 4, 0, 'veiculo');
check('dirigir devagar sem kick', r.fovExtra < 0.05, `extra=${r.fovExtra.toFixed(3)}`);
r = reta(e, 22, 6, 0, 'veiculo');
check('dirigir rápido kick cheio', r.fovExtra > 7.4 && r.fovExtra <= 8, `extra=${r.fovExtra.toFixed(2)}`);
console.log(`fov veículo: 29km/h~0 79km/h=${r.fovExtra.toFixed(2)}°`);
e = criarEstadoFovPitch();
r = reta(e, 6, 4, 0, 'veiculo'); // velocidade derivada é módulo; ré máx. 6 < início 9
check('ré sem kick', r.fovExtra < 0.05, `extra=${r.fovExtra.toFixed(3)}`);

// 3) ladeira a pé: subida 20% correndo levanta a vista; descida abaixa; plano nada
e = criarEstadoFovPitch();
r = reta(e, 5, 6, 0.20);
check('subida pitch positivo', graus(r.pitchExtra) > 2 && graus(r.pitchExtra) <= 3.73,
  `pitch=${graus(r.pitchExtra).toFixed(2)}° inclinacao=${r.inclinacao.toFixed(3)}`);
console.log(`ladeira 20% a pé: pitch=${graus(r.pitchExtra).toFixed(2)}° (rampa=${graus(Math.atan(0.2)).toFixed(1)}°)`);
const pitchSubida = r.pitchExtra;
e = criarEstadoFovPitch();
r = reta(e, 5, 6, -0.20);
check('descida espelha', Math.abs(r.pitchExtra + pitchSubida) < 0.005,
  `pitch=${graus(r.pitchExtra).toFixed(2)}° vs subida=${graus(pitchSubida).toFixed(2)}°`);
e = criarEstadoFovPitch();
r = reta(e, 5, 4, 0.02); // 2% é plano (zona morta 4%)
check('plano sem pitch', Math.abs(graus(r.pitchExtra)) < 0.1, `pitch=${graus(r.pitchExtra).toFixed(3)}°`);
// parado na ladeira: extra decai (mouse manda)
e = criarEstadoFovPitch(); reta(e, 5, 6, 0.20);
for (let t = 0; t < 4; t += dt) r = passoFovPitch(e, { alvo: e.ultimoAlvo, dt, contexto: 'pe' });
check('parado pitch decai', Math.abs(graus(r.pitchExtra)) < 0.2, `pitch=${graus(r.pitchExtra).toFixed(3)}°`);

// 4) escada: degraus de 0,17 m a cada 0,3 m correndo não sacode o pitch
e = criarEstadoFovPitch();
let x = 0, y = 0, pitchMin = 1, pitchMax = -1, maiorSaltoPitch = 0, pitchAnt = 0;
for (let t = 0; t < 6; t += dt) {
  x += 5 * dt; y = Math.floor(x / 0.3) * 0.17; // sobe em degraus, não rampa
  r = passoFovPitch(e, { alvo: [x, y, 0], dt, contexto: 'pe' });
  if (t > 3) { pitchMin = Math.min(pitchMin, r.pitchExtra); pitchMax = Math.max(pitchMax, r.pitchExtra); }
  maiorSaltoPitch = Math.max(maiorSaltoPitch, Math.abs(r.pitchExtra - pitchAnt)); pitchAnt = r.pitchExtra;
}
check('escada pitch estável', graus(pitchMax - pitchMin) < 0.5 && graus(pitchMax) <= 3.73,
  `faixa=${graus(pitchMin).toFixed(2)}..${graus(pitchMax).toFixed(2)}°`);
check('escada sem salto por quadro', graus(maiorSaltoPitch) < 0.2,
  `maiorSalto=${graus(maiorSaltoPitch).toFixed(3)}°/quadro`);
console.log(`escada correndo: pitch ${graus(pitchMin).toFixed(2)}..${graus(pitchMax).toFixed(2)}°`);

// 5) pulo/queda não inclina; teleporte zera; neutro fecha tudo; dt grande estável
e = criarEstadoFovPitch(); reta(e, 5, 3, 0);
for (let t = 0; t < 0.5; t += dt) { // cai 4 m/s andando para frente
  const a = e.ultimoAlvo;
  r = passoFovPitch(e, { alvo: [a[0] + 5 * dt, a[1] - 4 * dt, 0], dt, contexto: 'pe' });
}
check('queda sem pitch', Math.abs(graus(r.pitchExtra)) < 0.3, `pitch=${graus(r.pitchExtra).toFixed(2)}°`);
r = passoFovPitch(e, { alvo: [500, 0, 500], dt, contexto: 'pe' });
check('teleporte neutro', r.fovExtra === 0 && r.pitchExtra === 0 && r.velocidade === 0);
// teleporte vertical (restore Alta↔Baixa, mesmo XZ) também zera: sem
// isso dy envenenava a janela e suprimia o pitch da ladeira seguinte
e = criarEstadoFovPitch(); reta(e, 5, 3, 0);
const antesVertical = e.ultimoAlvo;
r = passoFovPitch(e, { alvo: [antesVertical[0], antesVertical[1] + 70, 0], dt, contexto: 'pe' });
check('teleporte vertical neutro sem envenenar janela',
  r.fovExtra === 0 && r.pitchExtra === 0 && r.velocidade === 0
    && e.dyJanela === 0 && e.velVertical === 0,
  `fov=${r.fovExtra} dyJanela=${e.dyJanela} velVertical=${e.velVertical}`);
r = reta(e, 5, 3, 0.20);
check('ladeira depois do teleporte vertical inclina', graus(r.pitchExtra) > 2,
  `pitch=${graus(r.pitchExtra).toFixed(2)}° inclinacao=${r.inclinacao.toFixed(3)}`);
// queda rápida real (20 m/s) não é teleporte: kick preservado
e = criarEstadoFovPitch(); reta(e, 5, 3, 0);
const antesQueda = e.ultimoAlvo;
r = passoFovPitch(e, { alvo: [antesQueda[0] + 5 * dt, antesQueda[1] - 20 * dt, 0], dt, contexto: 'pe' });
check('queda rápida não zera o kick', r.fovExtra > 2, `fov=${r.fovExtra.toFixed(2)}`);
e = criarEstadoFovPitch(); reta(e, 22, 6, 0.15, 'veiculo');
for (let t = 0; t < 4; t += dt) r = passoFovPitch(e, { alvo: e.ultimoAlvo, dt, contexto: 'neutro' });
check('neutro fecha kick e pitch', r.fovExtra === 0 && Math.abs(graus(r.pitchExtra)) < 0.05,
  `fov=${r.fovExtra.toFixed(3)} pitch=${graus(r.pitchExtra).toFixed(3)}°`);
e = criarEstadoFovPitch();
for (let t = 0; t < 6; t += 0.25) r = passoFovPitch(e, { alvo: [22 * t, 22 * t * 0.15, 0], dt: 0.25, contexto: 'veiculo' });
check('dt=0,25 estável', Number.isFinite(r.fovExtra) && r.fovExtra > 5 && Math.abs(r.pitchExtra) <= 0.05,
  `fov=${r.fovExtra.toFixed(2)} pitch=${graus(r.pitchExtra).toFixed(2)}°`);
reiniciarFovPitch(e);
r = passoFovPitch(e, { alvo: [0, 0, 0], dt, contexto: 'pe' });
check('reiniciar neutro', r.fovExtra === 0 && r.pitchExtra === 0);

// 6) alvo inválido não envenena: NaN não amostra nem grava ultimoAlvo
{
  const eNaN = criarEstadoFovPitch();
  reta(eNaN, 5.0, 2);
  const rNaN = passoFovPitch(eNaN, { alvo: [NaN, 0, 0], dt, contexto: 'pe' });
  check('alvo NaN saída finita',
    [rNaN.fovExtra, rNaN.pitchExtra, rNaN.velocidade].every(Number.isFinite),
    `fov=${rNaN.fovExtra} vel=${rNaN.velocidade}`);
  const rDepois = reta(eNaN, 5.0, 2);
  check('passo válido depois do NaN recupera kick', rDepois.fovExtra > 3.2,
    `extra=${rDepois.fovExtra.toFixed(2)}`);
}

// 7) integração: cameraModos real (three) — FOV base do usuário respeitado,
// teto total, pitch de ladeira sem realimentar. Na VM sem three pula.
try {
  const THREE = await import('three');
  const { criarCameraModos } = await import('../src/cameraModos.js');
  const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.1, 1000);
  const topDown = { active: true, toggle() { this.active = !this.active; },
    update() {}, snapshot: () => ({ yaw: 0, active: true }) };
  const modos = criarCameraModos({ camera, topDown });
  modos.set('terceira-pessoa', [0, 0, 0]);
  let x = 0, y = 0;
  for (let t = 0; t < 6; t += dt) { x += 5 * dt; y += 5 * 0.2 * dt; modos.update(dt, [x, y, 0]); }
  let snap = modos.snapshot();
  check('integração kick sobre base 68', snap.fov.base === 68 && camera.fov > 70.8 && camera.fov <= 71.5,
    `base=${snap.fov.base} atual=${camera.fov.toFixed(2)} extra=${snap.fov.extra}`);
  check('integração pitch ladeira no snapshot', snap.fov.pitchExtraGraus > 2,
    `pitch=${snap.fov.pitchExtraGraus}° inclinacao=${snap.fov.inclinacao}`);
  const pitchCamera = camera.rotation.x;
  check('integração pitch aplicado sem realimentar', pitchCamera > -0.28 + 0.03 && pitchCamera < -0.28 + 0.07,
    `rotation.x=${pitchCamera.toFixed(3)} (base -0,28 + extra)`);
  // usuário muda o FOV nas configurações (main escreve direto): novo base
  camera.fov = 88; camera.updateProjectionMatrix();
  for (let t = 0; t < 2; t += dt) { x += 5 * dt; y += 5 * 0.2 * dt; modos.update(dt, [x, y, 0]); }
  snap = modos.snapshot();
  check('integração base novo adotado com teto 92', snap.fov.base === 88 && camera.fov <= 92 && camera.fov > 90,
    `base=${snap.fov.base} atual=${camera.fov.toFixed(2)} extra=${snap.fov.extra}`);
  // top-down fecha o kick e volta ao base
  modos.set('top-down', [x, y, 0]);
  for (let t = 0; t < 4; t += dt) modos.update(dt, [x, y, 0]);
  check('integração top-down volta ao base', Math.abs(camera.fov - 88) < 0.05,
    `atual=${camera.fov.toFixed(2)}`);
  console.log(`integração: fov=${JSON.stringify(snap.fov)}`);
} catch (err) {
  if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
  console.log('BOAS-PULADO: integração pulada (sem three)');
}

// parâmetros inválidos não divergem: tau negativo punha a velocidade
// negativa correndo, ganho/delta absurdos o FOV extra em 1e308, e
// contexto parcial apagava os demais campos (NaN).
{
  const eInv = criarEstadoFovPitch(); let rInv;
  for (let i = 0; i < 120; i++) rInv = passoFovPitch(eInv,
    { alvo: [i * 5 * dt, i * 5 * dt * 0.2, 0], dt, contexto: 'pe',
      parametros: { pe: { velInicio: 5, velCheia: 5, ganhoFov: 1e308,
          tauAbre: -0.7, tauFecha: 0, ganhoPitch: 1e308, pitchMax: 1e308,
          velPitchMin: 2.5, velPitchCheia: 2.5 },
        tauVelocidade: -0.3, tauInclinacao: 0, tauPitch: -0.45,
        inclinacaoMax: 1e308 },
      fatorMira: 1, fovMiraDelta: 1e308 });
  check('parâmetros inválidos: FOV/pitch finitos e limitados',
    [rInv.fovExtra, rInv.pitchExtra, rInv.velocidade,
      rInv.inclinacao].every(Number.isFinite)
      && rInv.velocidade > 0 && Math.abs(rInv.fovExtra) <= 30
      && Math.abs(rInv.pitchExtra) <= 0.5,
    `fov=${rInv.fovExtra} pitch=${rInv.pitchExtra} vel=${rInv.velocidade}`);
  const eParcial = criarEstadoFovPitch();
  for (let i = 0; i < 120; i++) rInv = passoFovPitch(eParcial,
    { alvo: [i * 5 * dt, 0, 0], dt, contexto: 'pe',
      parametros: { pe: { ganhoFov: 5 } } });
  check('contexto parcial mantém os demais campos',
    Number.isFinite(rInv.fovExtra) && rInv.fovExtra > 3.5 && rInv.fovExtra <= 5,
    `fov=${rInv.fovExtra}`);
}

check('opções null = padrão', JSON.stringify(passoFovPitch(criarEstadoFovPitch(), null))
  === JSON.stringify(passoFovPitch(criarEstadoFovPitch(), {})));

// getter hostil em opções/parâmetros/alvo/estado não derruba o passo:
// campo ilegível vale o padrão/neutro declarado, são ao lado segue
// valendo, estado ausente/primitivo/congelado devolve neutro sem
// lançar — mesma régua do chase/lean/bob.
{
  const hostil = (campo) => ({ get [campo]() { throw new Error('boom'); } });
  const neutro = { fovExtra: 0, pitchExtra: 0, velocidade: 0, inclinacao: 0 };
  check('getter hostil em dt vale neutro',
    JSON.stringify(passoFovPitch(criarEstadoFovPitch(), hostil('dt')))
      === JSON.stringify(neutro));
  check('getter hostil em parâmetros vale o padrão',
    JSON.stringify(passoFovPitch(criarEstadoFovPitch(),
      { alvo: [0, 0, 0], dt, parametros: hostil('pe') }))
      === JSON.stringify(passoFovPitch(criarEstadoFovPitch(),
        { alvo: [0, 0, 0], dt })));
  check('estado null/primitivo/congelado vale neutro sem lançar',
    [null, 'false', Object.freeze(criarEstadoFovPitch())].every((estado) =>
      JSON.stringify(passoFovPitch(estado, { alvo: [0, 0, 0], dt }))
        === JSON.stringify(neutro)));
  const revogado = (o) => { const r = Proxy.revocable(o, {}); r.revoke(); return r.proxy; };
  const eRev = criarEstadoFovPitch(); eRev.ultimoAlvo = revogado([0, 0, 0]);
  check('alvo/ultimoAlvo revogados valem neutro sem lançar',
    JSON.stringify(passoFovPitch(criarEstadoFovPitch(),
      { alvo: revogado([0, 0, 0]), dt })) === JSON.stringify(neutro)
      && JSON.stringify(passoFovPitch(eRev, { alvo: [0, 0, 0], dt }))
        === JSON.stringify(neutro)
      && JSON.stringify(eRev.ultimoAlvo) === '[0,0,0]');
  check('reiniciar ausente devolve estado neutro novo',
    JSON.stringify(reiniciarFovPitch(null))
      === JSON.stringify(criarEstadoFovPitch())
      && !!reiniciarFovPitch(Object.freeze(criarEstadoFovPitch())));
  let leituras = 0;
  passoFovPitch(criarEstadoFovPitch(),
    { alvo: [0, 0, 0], get dt() { leituras++; return dt; } });
  check('getter mutante de dt lido 1×', leituras === 1, `leituras=${leituras}`);
}

console.log(`test-camera-fov-pitch ${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
