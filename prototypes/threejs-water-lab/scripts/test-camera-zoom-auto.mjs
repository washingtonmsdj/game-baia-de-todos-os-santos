// Zoom automatico do top-down por velocidade (rodada 5): afasta dirigindo
// rapido, volta ao parar, sem escrever na altura manual salva. Simulacao
// com numeros antes/depois (zoomAuto desligado = comportamento anterior).
import * as THREE from 'three';
import { createTopDownCamera, zoomAutoTopDown } from '../src/cameraTopDown.js';
let ok = 0, bad = 0; const check = (n, c) => { c ? ok++ : bad++; console.log(c ? 'ok' : 'FAIL', n); };
const r1 = (v) => Math.round(v * 10) / 10;

function sim(v, { segundos = 8, altura = 44, zoomAuto = true, dt = 1 / 60 } = {}) {
  const camera = new THREE.PerspectiveCamera(68, 1.6, .08, 1100);
  const top = createTopDownCamera({ camera, domElement: null, alturaInicial: altura, zoomAuto });
  top.toggle([0, 68, 0]);
  let x = 0, maiorPassoAltura = 0, prevEfetiva = top.snapshot().heightEfetiva;
  for (let i = 0; i < segundos / dt; i++) {
    x = v * (i + 1) * dt; top.update(dt, [x, 68, 0]);
    const e = top.snapshot().heightEfetiva;
    maiorPassoAltura = Math.max(maiorPassoAltura, Math.abs(e - prevEfetiva)); prevEfetiva = e;
  }
  return { top, camera, snap: top.snapshot(), maiorPassoAltura };
}

console.log('zoom auto (base manual 44 m): v | altura efetiva sem -> com | fator');
for (const v of [0, 3, 6, 10, 14, 20, 24]) {
  const sem = sim(v, { zoomAuto: false }), com = sim(v);
  console.log(`  ${v} m/s (${Math.round(v * 3.6)} km/h): ${r1(sem.snap.heightEfetiva)} -> ${r1(com.snap.heightEfetiva)} m | x${com.snap.zoomAuto}`);
}
check('parado/a pe/correndo (<=6 m/s): nao mexe na altura', sim(6).snap.heightEfetiva === 44 && sim(3).snap.zoomAuto === 1);
check('50 km/h: afasta para ~60 m (base 44)', sim(14).snap.heightEfetiva > 57 && sim(14).snap.heightEfetiva < 63);
check('72+ km/h: teto +55% (44 -> ~68 m)', Math.abs(sim(24).snap.heightEfetiva - 68.2) < 1.5);
check('altura manual nunca muda com o zoom auto (base salva intacta)', sim(24).snap.height === 44);
check('desligado (zoomAuto:false) = comportamento anterior', sim(24, { zoomAuto: false }).snap.heightEfetiva === 44);
check('funcao pura: zona morta, rampa e teto', zoomAutoTopDown(6, 44) === 44 && zoomAutoTopDown(13, 44) > 44 && zoomAutoTopDown(30, 44) <= 68.2 + 1e-9);
check('base manual alta (120 m): nunca passa de 150 m', zoomAutoTopDown(30, 120) === 150 && sim(24, { altura: 120 }).snap.heightEfetiva <= 150);
// Ganho invalido nao envenena a altura efetiva: NaN devolvia NaN e
// Infinity parado era Infinity x suave 0 = NaN p/ sempre.
check('ganho invalido cai no padrao, nunca NaN',
  zoomAutoTopDown(20, 44, NaN) === zoomAutoTopDown(20, 44)
  && zoomAutoTopDown(0, 44, Infinity) === 44
  && Number.isFinite(zoomAutoTopDown(NaN, NaN, NaN)));
check('base manual perto (24 m): afasta proporcional, segue perto', Math.abs(sim(24, { altura: 24 }).snap.heightEfetiva - 37.2) < 1.5);

// parar: volta suave, sem salto, e a manual continua 44
{
  const { top } = sim(20, { segundos: 6 });
  const antes = top.snapshot().heightEfetiva;
  let maiorPasso = 0, prev = antes;
  for (let i = 0; i < 5 * 60; i++) {
    top.update(1 / 60, [120, 68, 0]);
    const e = top.snapshot().heightEfetiva;
    maiorPasso = Math.max(maiorPasso, Math.abs(e - prev)); prev = e;
  }
  const depois = top.snapshot();
  console.log(`  parar de 72 km/h: efetiva ${r1(antes)} -> ${r1(depois.heightEfetiva)} m em 5 s, maior passo ${Math.round(maiorPasso * 100) / 100} m/quadro, manual ${depois.height} m`);
  check('parar: volta a base manual sem salto', Math.abs(depois.heightEfetiva - 44) < 1 && maiorPasso < 0.35 && depois.height === 44);
}
// acelerar: afastamento suave (sem tranco de zoom)
{
  const s = sim(20);
  console.log(`  acelerar ate 72 km/h: maior passo de altura ${Math.round(s.maiorPassoAltura * 100) / 100} m/quadro`);
  check('acelerar: zoom sem tranco (<0,6 m/quadro a 60 fps)', s.maiorPassoAltura < 0.6);
}
// roda manual durante o zoom auto: muda a BASE, o fator reaplica sobre ela
{
  const { top } = sim(20, { segundos: 6 });
  top.setHeight(30);
  for (let i = 0; i < 6 * 60; i++) top.update(1 / 60, [120 + 20 * (i + 1) / 60, 68, 0]);
  const snap = top.snapshot();
  console.log(`  base manual 44 -> 30 m a 72 km/h: efetiva ${r1(snap.heightEfetiva)} m (esperado ~46,5), manual ${snap.height} m`);
  check('zoom manual manda na base mesmo com auto ligado', snap.height === 30 && Math.abs(snap.heightEfetiva - 46.5) < 1.5);
}
// Fronteira de opcoes: zoomAuto coagido ('false'/1/null de
// settings/URL) nao liga por truthiness; callback nao-funcao nao
// lanca no wheel/update e canUseE so libera o E com true de verdade.
check('zoomAuto coagido nao afasta',
  sim(24, { zoomAuto: 'false' }).snap.heightEfetiva === 44
  && sim(24, { zoomAuto: 1 }).snap.heightEfetiva === 44
  && sim(24, { zoomAuto: null }).snap.heightEfetiva === 44);
{
  const globais = {}; const addOriginal = globalThis.addEventListener;
  const removeOriginal = globalThis.removeEventListener;
  globalThis.addEventListener = (t, f) => { (globais[t] ??= []).push(f); };
  globalThis.removeEventListener = (t, f) => {
    globais[t] = (globais[t] ?? []).filter((g) => g !== f);
  };
  const locais = {};
  const dom = { addEventListener: (t, f) => { locais[t] = f; },
    removeEventListener: () => {}, ownerDocument: null };
  const mk = (opcoes) => {
    const td = createTopDownCamera({
      camera: new THREE.PerspectiveCamera(68, 1.6, .08, 1100),
      domElement: dom, ...opcoes });
    td.toggle([0, 68, 0]); return td;
  };
  const teclaE = (td) => {
    (globais.keydown ?? []).forEach((f) => f({ code: 'KeyE', target: { tagName: 'BODY' } }));
    td.update(0.1, [0, 68, 0]);
    (globais.keyup ?? []).forEach((f) => f({ code: 'KeyE' }));
    return td.snapshot().yaw;
  };
  let td = mk({ onZoom: 'false' });
  locais.wheel({ deltaY: 100, deltaMode: 0, preventDefault() {} });
  check('onZoom nao-funcao nao lanca e a roda segue valendo',
    td.snapshot().height > 44);
  td.dispose();
  td = mk({ canUseE: 'false' });
  check('canUseE nao-funcao bloqueia o E sem lancar', teclaE(td) === 0);
  td.dispose();
  td = mk({ canUseE: () => 'false' });
  check("canUseE retornando 'false' nao libera o E", teclaE(td) === 0);
  td.dispose();
  td = mk({ canUseE: () => true });
  check('canUseE true segue girando com E', teclaE(td) === -0.15);
  td.dispose();
  globalThis.addEventListener = addOriginal;
  globalThis.removeEventListener = removeOriginal;
}
console.log(`${ok}/${ok + bad} checks`);
process.exit(bad ? 1 : 0);
