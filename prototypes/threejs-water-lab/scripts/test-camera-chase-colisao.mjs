// Colisao da camera chase do veiculo (onda 2, nº 10): resolver de segmento
// + passo de distancia de cameraModos.js, integrados ao nucleo cameraChase
// (re/antecipacao intocados). Mundo falso = funcao raycast; dt fixo 1/60.
import { resolverSegmentoCamera, passoDistanciaChase, posicaoSegmentoChase,
  resolverTerceiraPessoa, PARAMETROS_CHASE, PARAMETROS_TP }
  from '../src/cameraModos.js';
import { criarVeiculo, cameraChase } from '../src/veiculoCore.js';
let ok = 0, bad = 0; const check = (n, c) => { c ? ok++ : bad++; console.log(c ? 'ok' : 'FAIL', n); };
const r2 = (v) => Math.round(v * 100) / 100;
const P = PARAMETROS_CHASE;
const ancora = [0, P.alturaAncora, 0];
const destino = [0, 3.2, -8.5]; // chase padrao: 8,5 m atras, 3,2 m de altura
const L = Math.hypot(destino[0] - ancora[0], destino[1] - ancora[1], destino[2] - ancora[2]);

// --- 1. sem obstrucao e raycast ausente (fail-open declarado) ---
{
  const livre = resolverSegmentoCamera({ ancora, destino, raycast: () => null });
  check('sem obstrucao: posicao = destino exato',
    livre.pos.every((c, i) => Math.abs(c - destino[i]) < 1e-9) && !livre.colidiu
    && Math.abs(livre.distancia - L) < 1e-9 && livre.elevacao === 0 && livre.hit === null);
  const ausente = resolverSegmentoCamera({ ancora, destino, raycast: null });
  check('raycast ausente: identico (fail-open)',
    ausente.pos.every((c, i) => Math.abs(c - destino[i]) < 1e-9) && !ausente.colidiu);
  check('margem da chase = margem a pe', P.margem === PARAMETROS_TP.margem);
}

// --- 2. parede atras: encurta ate hit - margem, nunca alem ---
{
  const r = resolverSegmentoCamera({ ancora, destino, raycast: () => 4 });
  check('parede a 4 m: distancia = hit - margem',
    Math.abs(r.distancia - (4 - P.margem)) < 1e-6 && r.colidiu && r.hit === 4);
  const alem = Math.hypot(r.pos[0] - ancora[0], r.pos[2] - ancora[2]);
  check('camera nunca alem de hit - margem no plano', alem <= 4 - P.margem + 1e-6);
}

// --- 3. parede colada: nao-penetracao manda, encurta abaixo do minimo ---
{
  for (const hit of [0.3, 1.0, 2.0]) {
    const r = resolverSegmentoCamera({ ancora, destino, raycast: () => hit });
    const limite = hit - Math.min(P.margem, hit * 0.5);
    check(`parede a ${hit} m: distancia <= hit - margem (${r2(limite)} m), sem penetrar`,
      r.distancia <= limite + 1e-9 && r.colidiu);
    const alem = Math.hypot(r.pos[0] - ancora[0], r.pos[2] - ancora[2]);
    check(`parede a ${hit} m: posicao nao alem do limite no plano`,
      alem <= limite + 1e-6);
  }
  const r = resolverSegmentoCamera({ ancora, destino, raycast: () => 0.3 });
  check('parede colada: elevacao = maxima', Math.abs(r.elevacao - P.elevacaoMax) < 1e-9);
}

// --- 4. elevacao continua e monotonica no encurtamento ---
{
  const direcao = [0, (destino[1] - ancora[1]) / L, (destino[2] - ancora[2]) / L];
  let anterior = -1, monotonica = true, maiorSalto = 0, zeroAcimaMetade = true;
  for (let fracao = 1.0; fracao >= 0.1 - 1e-9; fracao -= 0.01) {
    const { elevacao } = posicaoSegmentoChase({ ancora, direcao,
      distancia: L * fracao, distanciaDesejada: L });
    if (elevacao < anterior - 1e-9) monotonica = false;
    if (anterior >= 0) maiorSalto = Math.max(maiorSalto, elevacao - anterior);
    if (fracao > 0.5 && elevacao !== 0) zeroAcimaMetade = false;
    anterior = elevacao;
  }
  check('elevacao monotonica nao-decrescente ao encurtar', monotonica);
  check('elevacao zero com mais da metade livre', zeroAcimaMetade);
  check(`elevacao sem saltos (maior passo ${r2(maiorSalto)} m por 1% de fracao)`, maiorSalto < 0.1);
}

// --- 5. aproximacao instantanea / retorno suave com espera ---
{
  let est = { distancia: 9, espera: 0 };
  est = passoDistanciaChase(est, 4, 1 / 60);
  check('alvo cai 9->4: adota no mesmo passo', est.distancia === 4 && est.espera === 0);
  let t = 0, passou = false;
  while (t < 0.2 - 1e-9) { est = passoDistanciaChase(est, 9, 1 / 60); t += 1 / 60; }
  check('durante a espera de 0,2 s nao afasta', est.distancia === 4);
  while (t < 0.7) { est = passoDistanciaChase(est, 9, 1 / 60); t += 1 / 60; if (est.distancia > 9) passou = true; }
  check(`retorno suave: >8,5 em ~0,7 s (${r2(est.distancia)} m), sem ultrapassar 9`,
    est.distancia > 8.5 && !passou);
}

// --- 6. anti-pulso: trafego passando atras funde os pulsos ---
{
  let est = { distancia: 9, espera: 0 }, maiorDurante = 0;
  // alvo oscila 5 (carro atras) / 9 (livre) com fase de 0,15 s, por 3 s
  for (let i = 0; i < 3 * 60; i++) {
    const alvo = Math.floor(i / 9) % 2 === 0 ? 5 : 9; // 9 quadros = 0,15 s
    est = passoDistanciaChase(est, alvo, 1 / 60);
    maiorDurante = Math.max(maiorDurante, est.distancia);
  }
  check(`anti-pulso: nunca volta acima de ~6 oscilando (maior ${r2(maiorDurante)} m)`,
    maiorDurante <= 6);
  for (let i = 0; i < 2 * 60; i++) est = passoDistanciaChase(est, 9, 1 / 60);
  check(`depois que para, retorna a 9 (${r2(est.distancia)} m)`, est.distancia > 8.95);
}

// --- 7. re contra fachada a frente (integracao com o nucleo) ---
{
  const paredeZ = 2.5; // fachada a frente do carro (frente = +z, heading 0)
  const raycast = (origem, direcao) => {
    if (direcao[2] <= 1e-9) return null;
    const t = (paredeZ - origem[2]) / direcao[2];
    return t > 0 ? t : null;
  };
  const carro = criarVeiculo({ x: 0, y: 0, z: 0, heading: 0, comprimento: 5, largura: 2, altura: 1.5 });
  let headingCam = null, re = 0, ladoRe = 0, est = { distancia: null, espera: 0 };
  let violou = false, encurtou = false, ultima = null;
  for (let i = 0; i < 4 * 60; i++) {
    const dt = 1 / 60;
    carro.velocidade = -3; carro.pos.z += carro.velocidade * dt;
    const chase = cameraChase(carro, 8.5, 3.2, { headingCam, dt, re, ladoRe });
    headingCam = chase.headingCam; re = chase.re; ladoRe = chase.ladoRe;
    const anc = [carro.pos.x, carro.pos.y + P.alturaAncora, carro.pos.z];
    const r = resolverSegmentoCamera({ ancora: anc, destino: chase.pos, raycast });
    est = passoDistanciaChase(est, r.distancia, dt);
    const { pos } = posicaoSegmentoChase({ ancora: anc, direcao: r.direcao,
      distancia: est.distancia, distanciaDesejada: r.distanciaDesejada });
    if (pos[2] >= paredeZ) violou = true; // margem é ao longo do segmento, não do eixo
    if (r.colidiu) encurtou = true;
    ultima = chase;
  }
  check('re contra fachada: camera nunca passa da parede menos a margem', !violou);
  check('re contra fachada: encurtou durante o arco/engate', encurtou);
  check('re intacta: re=1 e cameraRe=true', ultima.re === 1 && ultima.cameraRe === true);
}

// --- 8. arco da re em beco: paredes laterais a ±2,5 m ---
{
  const raycast = (origem, direcao) => {
    if (Math.abs(direcao[0]) < 1e-9) return null;
    const t = ((direcao[0] > 0 ? 2.5 : -2.5) - origem[0]) / direcao[0];
    return t > 0 ? t : null;
  };
  const carro = criarVeiculo({ x: 0, y: 0, z: 0, heading: 0, comprimento: 5, largura: 2, altura: 1.5 });
  let headingCam = null, re = 0, ladoRe = 0, est = { distancia: null, espera: 0 };
  let prev = null, maiorPasso = 0, menorDist = Infinity, nan = false, ultima = null, atravessou = false;
  for (let i = 0; i < 5 * 60; i++) {
    const dt = 1 / 60, t = i * dt;
    carro.velocidade = t < 2.5 ? -3 : 4; // engata a re, depois volta p/ frente
    const chase = cameraChase(carro, 8.5, 3.2, { headingCam, dt, re, ladoRe });
    headingCam = chase.headingCam; re = chase.re; ladoRe = chase.ladoRe;
    const anc = [carro.pos.x, carro.pos.y + P.alturaAncora, carro.pos.z];
    const r = resolverSegmentoCamera({ ancora: anc, destino: chase.pos, raycast });
    est = passoDistanciaChase(est, r.distancia, dt);
    const { pos } = posicaoSegmentoChase({ ancora: anc, direcao: r.direcao,
      distancia: est.distancia, distanciaDesejada: r.distanciaDesejada });
    if (!pos.every(Number.isFinite)) nan = true;
    if (Math.abs(pos[0]) >= 2.5) atravessou = true;
    if (prev) maiorPasso = Math.max(maiorPasso,
      Math.hypot(pos[0] - prev[0], pos[1] - prev[1], pos[2] - prev[2]));
    menorDist = Math.min(menorDist, est.distancia);
    prev = pos; ultima = { chase, est: { ...est }, desejada: r.distanciaDesejada };
  }
  check('beco: sem NaN no arco inteiro', !nan);
  check(`beco: encurta no meio do arco (menor ${r2(menorDist)} m)`, menorDist < 3);
  check('beco: camera nunca atravessa a parede lateral', !atravessou);
  // teto declarado do deslize continuo ao longo da parede do beco (a
  // distancia permitida cai suave quadro a quadro; nao e teleporte)
  check(`beco: sem salto de posicao (maior passo ${r2(maiorPasso)} m/quadro)`, maiorPasso < 0.9);
  check(`beco: recupera no fim (${r2(ultima.est.distancia)} de ${r2(ultima.desejada)} m)`,
    ultima.est.distancia > ultima.desejada - 0.5 && ultima.chase.re === 0);
}

// --- 9. dt extremo e primeiro quadro sem estado ---
{
  const semEstado = passoDistanciaChase({ distancia: null, espera: 0 }, 7, 1 / 60);
  check('primeiro quadro sem estado adota o alvo', semEstado.distancia === 7);
  const dtZero = passoDistanciaChase({ distancia: 4, espera: 1 }, 9, 0);
  check('dt=0 nao move nem gera NaN', dtZero.distancia === 4 && Number.isFinite(dtZero.espera));
  const dtClamp = passoDistanciaChase({ distancia: 4, espera: 1 }, 9, 10);
  const dtRef = passoDistanciaChase({ distancia: 4, espera: 1 }, 9, 0.25);
  check('dt gigante clampado a 0,25', dtClamp.distancia === dtRef.distancia
    && dtClamp.distancia <= 9 && dtClamp.distancia >= 0);
  const negativo = passoDistanciaChase({ distancia: 4, espera: 0 }, -2, 1 / 60);
  check('alvo negativo nao gera distancia negativa', negativo.distancia >= 0);
}

// --- 10. hit fora do contrato e parâmetros envenenados ---
{
  // Hit negativo colapsava a câmera na âncora declarando colisão;
  // além do alcance não é obstrução provada. Ambos = sem obstrução.
  for (const hitRuim of [-5, 100, NaN, Infinity]) {
    const r = resolverSegmentoCamera({ ancora, destino, raycast: () => hitRuim });
    check(`hit ${hitRuim} fora do alcance: destino intacto, sem colisão fingida`,
      !r.colidiu && r.hit === null && Math.abs(r.distancia - L) < 1e-9
      && r.pos.every(Number.isFinite));
  }
  // Raycast que lanca/nao-funcao: sem obstrucao provada, destino
  // intacto (antes a excecao derrubava o syncCamera do veiculo).
  for (const rayRuim of [() => { throw new Error('rapier quebrou'); }, 'false']) {
    const r = resolverSegmentoCamera({ ancora, destino, raycast: rayRuim });
    check('raycast que lanca/nao-funcao: destino intacto, sem colisao fingida',
      !r.colidiu && r.hit === null && Math.abs(r.distancia - L) < 1e-9
      && r.pos.every(Number.isFinite));
  }
  let alcancePedido = null;
  const margemNaN = resolverSegmentoCamera({ ancora, destino, margem: NaN,
    raycast: (o, d, a) => { alcancePedido = a; return 4; } });
  check('margem NaN cai no padrão: alcance finito e posição sã',
    Number.isFinite(alcancePedido)
    && Math.abs(margemNaN.distancia - (4 - P.margem)) < 1e-6
    && margemNaN.pos.every(Number.isFinite));
  const destinoAbsurdo = resolverSegmentoCamera({
    ancora: [1e308, 0, 0], destino: [0, 3.2, -8.5], raycast: () => null });
  check('âncora absurda não gera posição NaN/Infinity',
    destinoAbsurdo.pos.every(Number.isFinite)
    && Number.isFinite(destinoAbsurdo.distancia));
  const elevNaN = posicaoSegmentoChase({ ancora, direcao: [0, 0, -1],
    distancia: 1, distanciaDesejada: L, elevacaoMax: NaN });
  check('elevacaoMax NaN cai no padrão, posição finita',
    elevNaN.pos.every(Number.isFinite) && elevNaN.elevacao > 0);
  const dirAbsurda = posicaoSegmentoChase({ ancora, direcao: [1e308, 0, 0],
    distancia: 2, distanciaDesejada: L });
  check('direção absurda renormaliza sem overflow',
    dirAbsurda.pos.every(Number.isFinite)
    && Math.abs(dirAbsurda.pos[0] - 2) < 1e-9);
  // Espera NaN furava o anti-pulso (afastava no mesmo quadro) e taxa
  // NaN punha distancia NaN no estado para sempre.
  const esperaNaN = passoDistanciaChase({ distancia: 4, espera: NaN }, 9, 1 / 60);
  check('espera NaN recomeça a espera, não afasta',
    esperaNaN.distancia === 4 && Number.isFinite(esperaNaN.espera));
  const paramNaN = passoDistanciaChase({ distancia: 4, espera: 1 }, 9, 1 / 60,
    { esperaRetornoS: NaN, taxaRetorno: NaN });
  check('parâmetros NaN caem no padrão, distância finita sem ultrapassar',
    Number.isFinite(paramNaN.distancia) && paramNaN.distancia > 4
    && paramNaN.distancia <= 9);
}

// Opções null (config/save) nos três resolvers: padrão declarado que
// {} já produzia, sem TypeError opaco na desestruturação.
{
  const tpNull = resolverTerceiraPessoa(null);
  const tpVazio = resolverTerceiraPessoa({});
  check('resolverTerceiraPessoa null = padrão de {}',
    tpNull.pos.every((c, i) => c === tpVazio.pos[i])
    && tpNull.pos.every(Number.isFinite) && !tpNull.colidiu);
  const segNull = resolverSegmentoCamera(null);
  check('resolverSegmentoCamera null = segmento vazio declarado',
    segNull.distancia === 0 && !segNull.colidiu && segNull.hit === null
    && segNull.pos.every(Number.isFinite));
  const posNull = posicaoSegmentoChase(null);
  check('posicaoSegmentoChase null = posição finita declarada',
    posNull.pos.every(Number.isFinite) && Number.isFinite(posNull.elevacao));
}

console.log(`${ok}/${ok + bad} checks`);
process.exit(bad ? 1 : 0);
