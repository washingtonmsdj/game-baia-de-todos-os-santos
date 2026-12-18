// Animação procedural do avatar — nº 19B, núcleo puro (sem three).
// Malha articulada/alias ?avatar=capsula são integração pendente;
// aqui prova-se a pose: marcha, idle, ar, mira, rumo forçado, NaN.
import { criarEstadoAnimacaoAvatar, passoAnimacaoAvatar, atualizarRumo,
  decidirYawForcado, snapshotAnimacaoAvatar } from '../src/avatarAnimCore.js';

let ok = 0, total = 0;
const check = (nome, cond, extra = '') => { total++; if (cond) ok++; else console.log(`FALHOU ${nome} ${extra}`); };
const dt = 1 / 60;
const rodar = (e, seg, opts = {}) => {
  let p;
  for (let t = 0; t < seg; t += dt) p = passoAnimacaoAvatar(e, { dt, ...opts });
  return p;
};
const CAMPOS = ['fase', 'quadrilY', 'troncoPitch', 'troncoYaw', 'cabecaPitch',
  'inclinacaoLateral', 'ombroE', 'ombroD', 'cotoveloE', 'cotoveloD',
  'quadrilE', 'quadrilD', 'joelhoE', 'joelhoD'];

// 1) marcha andando: fase monotônica, frequência pelo comprimento de
// passo, pernas em anti-fase, braços em contra-fase
let e = criarEstadoAnimacaoAvatar();
let faseAnt = 0, monotona = true, antiFase = 0, amostras = 0, contraFase = 0;
let ampMaxAndar = 0, p;
for (let t = 0; t < 4; t += dt) {
  p = passoAnimacaoAvatar(e, { dt, velocidade: 3.8 });
  if (p.fase < faseAnt) monotona = false;
  faseAnt = p.fase;
  if (t > 1) {
    amostras++;
    if (Math.sign(p.quadrilE) !== Math.sign(p.quadrilD) || Math.abs(p.quadrilE) < 0.01) antiFase++;
    if (Math.sign(p.ombroE) !== Math.sign(p.quadrilE) || Math.abs(p.ombroE) < 0.01) contraFase++;
    ampMaxAndar = Math.max(ampMaxAndar, Math.abs(p.quadrilE));
  }
}
const ciclosEsperados = (3.8 * 4) / 0.75;
check('fase monotônica andando', monotona);
check('frequência de passos ±10% do esperado',
  Math.abs(p.fase - ciclosEsperados) / ciclosEsperados < 0.1,
  `fase=${p.fase.toFixed(2)} esperado=${ciclosEsperados.toFixed(2)}`);
check('pernas em anti-fase ≥95%', antiFase / amostras >= 0.95, `${antiFase}/${amostras}`);
check('braços em contra-fase ≥95%', contraFase / amostras >= 0.95, `${contraFase}/${amostras}`);
check('amplitude andando ~0,55 rad', ampMaxAndar > 0.45 && ampMaxAndar <= 0.56,
  `amp=${ampMaxAndar.toFixed(3)}`);
check('estado andar', p.estado === 'andar', p.estado);

// 2) correndo amplitude maior; parado só idle (respiração)
e = criarEstadoAnimacaoAvatar();
let ampMaxCorrer = 0, troncoMax = 0;
for (let t = 0; t < 4; t += dt) {
  p = passoAnimacaoAvatar(e, { dt, velocidade: 5.0 });
  if (t > 1) { ampMaxCorrer = Math.max(ampMaxCorrer, Math.abs(p.quadrilE)); troncoMax = Math.max(troncoMax, p.troncoPitch); }
}
check('amplitude correndo > andando', ampMaxCorrer > ampMaxAndar + 0.1,
  `correr=${ampMaxCorrer.toFixed(3)} andar=${ampMaxAndar.toFixed(3)}`);
check('tronco inclina correndo', troncoMax > 0.1 && troncoMax <= 0.19, `tronco=${troncoMax.toFixed(3)}`);
check('estado correr', p.estado === 'correr', p.estado);

e = criarEstadoAnimacaoAvatar();
let ampMaxIdle = 0;
for (let t = 0; t < 4; t += dt) {
  p = passoAnimacaoAvatar(e, { dt, velocidade: 0 });
  ampMaxIdle = Math.max(ampMaxIdle, Math.abs(p.quadrilE), Math.abs(p.ombroE));
}
check('idle sem marcha (só respiração)', ampMaxIdle < 0.01 && p.estado === 'idle',
  `amp=${ampMaxIdle.toFixed(4)} estado=${p.estado}`);

// 3) parar: amplitude ≤5% em ≤0,4 s, sem pop de ângulo
e = criarEstadoAnimacaoAvatar();
rodar(e, 2, { velocidade: 3.8 });
let maiorDelta = 0, quadrilAnt = null;
for (let t = 0; t < 0.4; t += dt) {
  p = passoAnimacaoAvatar(e, { dt, velocidade: 0 });
  if (quadrilAnt != null) maiorDelta = Math.max(maiorDelta, Math.abs(p.quadrilE - quadrilAnt));
  quadrilAnt = p.quadrilE;
}
check('parar: amplitude ≤5% em 0,4 s', p.amplitude <= 0.05, `amp=${p.amplitude.toFixed(3)}`);
// teto teórico do decaimento: 0,55·(1−exp(−dt/0,12)) ≈ 0,071 rad/quadro
check('parar sem pop', maiorDelta < 0.08, `maiorDelta=${maiorDelta.toFixed(4)} rad/quadro`);

// 4) ar: subida recolhe, queda estende, pouso volta em ≤0,2 s
e = criarEstadoAnimacaoAvatar();
p = rodar(e, 0.5, { velocidade: 3.8, grounded: false, velocityY: 4 });
check('subida: pose de ar recolhida', p.estado === 'ar' && p.joelhoE > 0.7 && p.ombroE < -0.5,
  `joelhoE=${p.joelhoE.toFixed(2)} ombroE=${p.ombroE.toFixed(2)}`);
p = rodar(e, 0.5, { velocidade: 3.8, grounded: false, velocityY: -5 });
check('queda: pernas estendidas p/ pouso', p.estado === 'ar' && p.joelhoE < 0.35 && p.quadrilE < 0,
  `joelhoE=${p.joelhoE.toFixed(2)} quadrilE=${p.quadrilE.toFixed(2)}`);
p = passoAnimacaoAvatar(e, { dt, velocidade: 3.8, grounded: true, velocityY: 0 });
const joelhoPouso = p.joelhoE;
p = rodar(e, 0.2, { velocidade: 3.8, grounded: true, velocityY: 0 });
check('pouso: flexão rápida e volta à marcha', joelhoPouso > 0.3 && p.estado !== 'ar',
  `joelhoPouso=${joelhoPouso.toFixed(2)} estado=${p.estado}`);

// 5) mira: braços à frente, marcha curta; rumo forçado <2° em 0,3 s
e = criarEstadoAnimacaoAvatar();
p = rodar(e, 0.6, { velocidade: 0, miraBlend: 1 });
check('pose de mira: braços à frente no peito', p.estado === 'mira'
  && p.ombroE > 1.15 && p.ombroD > 1.15, `ombroE=${p.ombroE.toFixed(2)}`);
e = criarEstadoAnimacaoAvatar();
let ampMira = 0;
for (let t = 0; t < 3; t += dt) {
  p = passoAnimacaoAvatar(e, { dt, velocidade: 3.8, miraBlend: 1 });
  if (t > 1) ampMira = Math.max(ampMira, Math.abs(p.quadrilE));
}
check('marcha mirando: passos curtos (×0,6)', ampMira < ampMaxAndar * 0.75,
  `mira=${ampMira.toFixed(3)} andar=${ampMaxAndar.toFixed(3)}`);

let rumo = 0;
for (let t = 0; t < 0.3; t += dt) rumo = atualizarRumo(rumo, Math.PI / 2, dt, 12);
check('rumo forçado: erro <2° após 0,3 s (giro 90°)',
  Math.abs(rumo - Math.PI / 2) < 2 * Math.PI / 180, `rumo=${(rumo * 57.3).toFixed(1)}°`);
rumo = Math.PI - 0.1; // arco mais curto cruza o ±π
for (let t = 0; t < 0.3; t += dt) rumo = atualizarRumo(rumo, -Math.PI + 0.1, dt, 12);
const erroWrap = Math.abs(Math.atan2(Math.sin(rumo - (-Math.PI + 0.1)), Math.cos(rumo - (-Math.PI + 0.1))));
check('rumo pelo arco mais curto (±π)', erroWrap < 0.035, `erro=${(erroWrap * 57.3).toFixed(2)}°`);
check('decidirYawForcado: mirando/andando segue, parado não',
  decidirYawForcado({ miraBlend: 1, yawCamera: 2 }) === 2
  && decidirYawForcado({ velocidade: 3.8, yawCamera: 2 }) === 2
  && decidirYawForcado({ velocidade: 0, yawCamera: 2 }) === null
  && decidirYawForcado({ velocidade: 0, yawCamera: 2, avatarSegueCameraParado: true }) === 2);

// 6) água: marcha desliga, corpo vertical
e = criarEstadoAnimacaoAvatar();
rodar(e, 2, { velocidade: 3.8 });
p = rodar(e, 1, { velocidade: 2, modoAgua: 'NADANDO', grounded: false });
check('água: sem marcha, sem pose de ar', p.amplitude < 0.01 && p.ar < 0.01
  && Math.abs(p.quadrilE) < 0.02, `amp=${p.amplitude.toFixed(3)} ar=${p.ar.toFixed(3)}`);
// modoAgua fora do vocabulário ('false'/typo/objeto) não é água:
// câmera/som tratam a pé, o avatar marchava desligado deslizando.
{
  const marcha = (modoAgua) => {
    const em = criarEstadoAnimacaoAvatar();
    return rodar(em, 1, { velocidade: 3.8, modoAgua });
  };
  check('modoAgua coagido/typo segue marchando a pé',
    ['false', 'nadando', 'lixo', 123, {}].every((m) => {
      const pm = marcha(m);
      return pm.amplitude > 0.9 && pm.fase > 1 && pm.estado === 'andar';
    }));
  check('modos de água do vocabulário seguem sem marcha',
    ['NADANDO', 'MERGULHO', 'BARCO'].every((m) => {
      const pm = marcha(m);
      return pm.amplitude < 0.01 && pm.fase === 0;
    }));
}

// 7) roteiro misto de 60 s: nenhum NaN/Infinity, ângulos limitados
e = criarEstadoAnimacaoAvatar();
let finito = true, limitado = true;
for (let t = 0; t < 60; t += dt) {
  const trecho = Math.floor(t / 5) % 6;
  const opts = [
    { velocidade: 0 }, { velocidade: 3.8 }, { velocidade: 5 },
    { velocidade: 3.8, grounded: false, velocityY: Math.sin(t * 2) * 5 },
    { velocidade: 2, miraBlend: 1 }, { velocidade: 0, miraBlend: 1 },
  ][trecho];
  p = passoAnimacaoAvatar(e, { dt, ...opts });
  for (const c of CAMPOS) {
    if (!Number.isFinite(p[c])) finito = false;
    if (c !== 'fase' && Math.abs(p[c]) > 2.5) limitado = false;
  }
}
check('60 s mistos: tudo finito', finito);
check('60 s mistos: ângulos limitados', limitado);

// entradas degeneradas não quebram (dt 0/grande, NaN)
e = criarEstadoAnimacaoAvatar();
p = passoAnimacaoAvatar(e, { dt: 0, velocidade: NaN, velocityY: Infinity, miraBlend: NaN });
check('entradas degeneradas finitas', CAMPOS.every((c) => Number.isFinite(p[c])));
p = rodar(e, 2, { velocidade: 3.8 });
const snap = snapshotAnimacaoAvatar(p, 90.04, 14);
check('snapshot do avatar', snap.estado === 'andar' && snap.meshes === 14
  && Math.abs(snap.rumoGraus - 90) < 0.1 && snap.velocidade === 3.8);


// rumo/fase: NaN não envenena; fase longa faz wrap sem perder a pose
check('rumo NaN preserva rumo atual', atualizarRumo(1.2, NaN, dt) === 1.2);
check('rumo atual NaN adota o alvo', Number.isFinite(atualizarRumo(NaN, 0.5, dt)));
{
  const eLonga = criarEstadoAnimacaoAvatar();
  eLonga.fase = 999.99;
  const pLonga = rodar(eLonga, 1, { velocidade: 3.8 });
  check('fase faz wrap em 1000 ciclos', eLonga.fase < 1000
    && CAMPOS.every((c) => Number.isFinite(pLonga[c])),
    `fase=${eLonga.fase}`);
}

// parâmetros inválidos não geram juntas NaN/absurdas: velAndar 0 e
// amplitude 1e308 punham quadril/bob/tronco em NaN.
{
  const eInv = criarEstadoAnimacaoAvatar();
  const pInv = rodar(eInv, 1, { velocidade: 5,
    parametros: { velAndar: 0, velCorrer: 0, ampPernaCorrer: 1e308,
      bobCorrer: 1e308, respiracaoHz: 1e308 } });
  check('parâmetros inválidos: pose finita e limitada',
    CAMPOS.every((c) => Number.isFinite(pInv[c]))
      && Math.abs(pInv.quadrilE) <= 3 && Math.abs(pInv.quadrilY) <= 0.5,
    `quadrilE=${pInv.quadrilE} quadrilY=${pInv.quadrilY}`);
}

// estado envenenado: fase NaN parado nunca avançava e 0 × NaN punha
// todas as juntas em NaN para sempre; fase/tempo absurdos idem.
{
  const eVeneno = criarEstadoAnimacaoAvatar();
  Object.assign(eVeneno, { fase: NaN, tempo: 1e308, amplitude: NaN,
    ar: Infinity, mira: -5, pouso: NaN });
  let pVeneno = passoAnimacaoAvatar(eVeneno, { dt: 0, velocidade: 0 });
  check('estado envenenado parado: pose finita já no dt 0',
    CAMPOS.every((c) => Number.isFinite(pVeneno[c])));
  pVeneno = rodar(eVeneno, 1, { velocidade: 0 });
  check('estado envenenado parado: não fica NaN no idle',
    CAMPOS.every((c) => Number.isFinite(pVeneno[c]))
      && eVeneno.fase >= 0 && eVeneno.fase < 1000
      && eVeneno.amplitude >= 0 && eVeneno.amplitude <= 1
      && eVeneno.pouso >= 0 && eVeneno.pouso <= 1,
    `fase=${eVeneno.fase} amplitude=${eVeneno.amplitude}`);
  eVeneno.fase = 1e308;
  pVeneno = rodar(eVeneno, 1, { velocidade: 3.8 });
  check('fase absurda andando: pose finita e fase no wrap',
    CAMPOS.every((c) => Number.isFinite(pVeneno[c]))
      && eVeneno.fase >= 0 && eVeneno.fase < 1000,
    `fase=${eVeneno.fase}`);
}

// booleano coagido: grounded 'false' marchava/pousava no ar e
// avatarSegueCameraParado 'false' forçava o rumo parado.
{
  const eCoagido = criarEstadoAnimacaoAvatar();
  eCoagido.groundedAnterior = false;
  const pCoagido = passoAnimacaoAvatar(eCoagido,
    { dt: 0.1, velocidade: 3.8, grounded: 'false', velocityY: -5 });
  check("grounded 'false' não marcha nem pousa",
    pCoagido.amplitude === 0 && pCoagido.ar > 0 && eCoagido.pouso === 0
      && eCoagido.groundedAnterior === false,
    `amp=${pCoagido.amplitude} ar=${pCoagido.ar}`);
  check("avatarSegueCameraParado 'false' não força rumo",
    decidirYawForcado({ velocidade: 0, yawCamera: 2,
      avatarSegueCameraParado: 'false' }) === null
      && decidirYawForcado({ velocidade: '3.8', yawCamera: 2 }) === null);
  // Yaw coagido não é rumo: true inventava 1 rad no adaptador e
  // '1'/objeto/NaN resetavam a âncora — null devolve o mando a ela.
  check('yawCamera coagido não força rumo',
    decidirYawForcado({ velocidade: 3.8, yawCamera: true }) === null
      && decidirYawForcado({ velocidade: 3.8, yawCamera: '1' }) === null
      && decidirYawForcado({ miraBlend: 1, yawCamera: {} }) === null
      && decidirYawForcado({ miraBlend: 1, yawCamera: NaN }) === null
      && decidirYawForcado({ velocidade: 3.8, yawCamera: 2 }) === 2);
}

// rumo absurdo: um quadro de yaw 1e308 envenenava o heading para
// sempre (1e308 + passo = 1e308) e o snapshot mentia 0°.
{
  let rAbs = atualizarRumo(1e308, 0.5, dt, 12);
  check('rumo atual absurdo normaliza e volta a girar',
    Math.abs(rAbs) <= Math.PI && Number.isFinite(rAbs), `rumo=${rAbs}`);
  for (let t = 0; t < 1; t += dt) rAbs = atualizarRumo(rAbs, 0.5, dt, 12);
  check('rumo recuperado alcança o alvo são', Math.abs(rAbs - 0.5) < 0.01,
    `rumo=${rAbs}`);
  check('yaw forçado absurdo não sai de [-π, π]',
    Math.abs(atualizarRumo(0, 1e308, dt, 12)) <= Math.PI
    && Math.abs(atualizarRumo(null, 1e308, dt, 12)) <= Math.PI);
  check('snapshot rumo absurdo não vira Infinity',
    Number.isFinite(snapshotAnimacaoAvatar(p, 1e308, 14).rumoGraus));
}

// getter hostil/estado quebrado: mesma régua dos núcleos irmãos —
// campo ilegível vale o padrão dele, são ao lado segue valendo,
// estado null/primitivo vale neutro e congelado devolve a pose.
{
  const boom = () => { throw new Error('boom'); };
  check('dt hostil não derruba a pose',
    passoAnimacaoAvatar(criarEstadoAnimacaoAvatar(),
      { get dt() { boom(); }, velocidade: 5 }).estado === 'idle');
  check('parâmetro hostil cai no padrão e corrida sã segue',
    passoAnimacaoAvatar(criarEstadoAnimacaoAvatar(),
      { dt: 0.25, velocidade: 5,
        parametros: { get velAndar() { boom(); } } }).amplitude > 0.8);
  check('estado null/primitivo vale neutro',
    passoAnimacaoAvatar(null, { dt }).estado === 'idle'
    && passoAnimacaoAvatar('false', { dt }).estado === 'idle');
  // Sem groundedAnterior provado não há pouso: neutro é true, então
  // estado ausente/vazio/hostil/coagido não nasce com dip de pouso;
  // false de verdade (ar anterior) segue pousando.
  const semPouso = (e) => {
    const p = passoAnimacaoAvatar(e, { dt, velocidade: 0, grounded: true });
    return p.estado === 'idle' && p.joelhoE === 0 && p.quadrilY === 0;
  };
  check('sem ar anterior provado não pousa no 1º quadro',
    semPouso(null) && semPouso({}) && semPouso({ groundedAnterior: 'false' })
    && semPouso({ get groundedAnterior() { boom(); } }));
  const eAr = { ...criarEstadoAnimacaoAvatar(), groundedAnterior: false, ar: 1 };
  const pAr = passoAnimacaoAvatar(eAr, { dt, velocidade: 0, grounded: true });
  check('false de verdade segue pousando',
    eAr.pouso > 0.8 && pAr.quadrilY < -0.04);
  check('estado congelado devolve a pose correndo',
    passoAnimacaoAvatar(Object.freeze(criarEstadoAnimacaoAvatar()),
      { dt: 0.25, velocidade: 5 }).amplitude > 0.8);
  check('decidirYaw hostil vale padrão, são ao lado preservado',
    decidirYawForcado({ get yawCamera() { boom(); }, velocidade: 5 }) === 0
    && decidirYawForcado({ get miraBlend() { boom(); },
      yawCamera: 2, velocidade: 5 }) === 2);
  let leituras = 0;
  const pMut = passoAnimacaoAvatar(criarEstadoAnimacaoAvatar(),
    { get dt() { leituras++; return 0.25; }, velocidade: 5 });
  check('getter mutante de dt lido 1×', leituras === 1 && pMut.amplitude > 0.8);
}
// snapshot saneado: vocabulário/contagem/velocidade/fase crus não vazam
{
  const s = snapshotAnimacaoAvatar(
    { estado: { x: 1 }, velocidade: 1e308, fase: 1e308 }, 90, 'false');
  check('snapshot estado/meshes/velocidade/fase saneados',
    s.estado === 'idle' && s.meshes === 0 && s.velocidade === 12
    && s.fase >= 0 && s.fase < 1000);
  check('snapshot válido segue exato',
    snapshotAnimacaoAvatar({ estado: 'correr', velocidade: 5, fase: 0.5 }, 0, 14)
      .estado === 'correr');
}
check('opções null = padrão', decidirYawForcado(null) === decidirYawForcado({})
  && JSON.stringify(passoAnimacaoAvatar(criarEstadoAnimacaoAvatar(), null))
    === JSON.stringify(passoAnimacaoAvatar(criarEstadoAnimacaoAvatar(), {})));

console.log(`test-avatar-anim ${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
