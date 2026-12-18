// Núcleo água/nado/barco (C1/C2) + casco exato da costa (C3), sintético,
// sem dado pesado. Casos de embarque migrados de test-water-polygon.mjs
// (removido com o waterPolygonCore no C5).
import assert from 'node:assert';
import { classifyPlayer, swimTargetY, embarkCheck, disembarkCandidates, classificarDestinoRestoreAgua, contextoSaveAgua, planejarRestoreAgua, boatBuoyancy, stepBoat } from '../src/agua-nado-barco-core.mjs';
import { createBoatClearance, createRingQuery } from '../src/coastCore.mjs';
let n = 0; const t = (nome, fn) => { fn(); n++; console.log('ok', nome); };

// C1 — sob deck: sampler COM teto devolve o fundo (-9,35), não o deck (7,256).
t('sob deck classifica NADANDO, nunca A PE', () =>
  assert.equal(classifyPlayer({ feetY: -0.2, groundY: -9.35, surfaceY: 0.35, overWater: true }), 'NADANDO'));
t('sob deck com Q classifica MERGULHO', () =>
  assert.equal(classifyPlayer({ feetY: -0.9, groundY: -9.35, surfaceY: 0.35, overWater: true, diveKey: true }), 'MERGULHO'));
// Rampa de saída: chão a 0,3 m acima da superfície continua A PÉ.
t('rampa de saida classifica A PE', () =>
  assert.equal(classifyPlayer({ feetY: 0.65, groundY: 0.65, surfaceY: 0.35, overWater: true }), 'A PÉ'));
t('agua rasa no tornozelo continua A PE', () =>
  assert.equal(classifyPlayer({ feetY: 0.1, groundY: -0.1, surfaceY: 0.35, overWater: true }), 'A PÉ'));
// Deck baixo (surface+0,45, dentro do teto +0,75 do runtime) sobre
// nadador fundo: chão amostrado é teto, não suporte — A PÉ aqui
// desligava o alvo de nado e o corpo afundava sob a passarela.
t('sob deck baixo classifica nado/mergulho, nao A PE', () => {
  assert.equal(classifyPlayer({ feetY: -2, groundY: 0.8, surfaceY: 0.35, overWater: true }), 'MERGULHO');
  assert.equal(classifyPlayer({ feetY: -0.9, groundY: 0.8, surfaceY: 0.35, overWater: true, diveKey: true }), 'MERGULHO');
  assert.equal(classifyPlayer({ feetY: -0.2, groundY: 0.8, surfaceY: 0.35, overWater: true }), 'NADANDO');
});
t('fora da agua e A PE', () =>
  assert.equal(classifyPlayer({ feetY: 7.256, groundY: 7.256, surfaceY: 0.35, overWater: false }), 'A PÉ'));
// Superfície/pés não-finitos ou coagidos não provam profundidade:
// Infinity classificava MERGULHO e swimTargetY devolvia Infinity/NaN
// direto p/ a cápsula; chão não-finito não prova suporte.
t('superficie/pes invalidos nao classificam nado nem envenenam alvo', () => {
  for (const surfaceY of [Infinity, -Infinity, NaN, '0.35', true, null, undefined])
    assert.equal(classifyPlayer({ feetY: -0.2, groundY: -9.35, surfaceY, overWater: true }), 'A PÉ', `surfaceY=${String(surfaceY)}`);
  for (const feetY of [Infinity, -Infinity, NaN, '-0.2', null])
    assert.equal(classifyPlayer({ feetY, groundY: -9.35, surfaceY: 0.35, overWater: true }), 'A PÉ', `feetY=${String(feetY)}`);
  for (const groundY of [Infinity, NaN, '7', true])
    assert.equal(classifyPlayer({ feetY: -0.2, groundY, surfaceY: 0.35, overWater: true }), 'NADANDO', `groundY=${String(groundY)}`);
  assert.equal(classifyPlayer(null), 'A PÉ');
  assert.equal(classifyPlayer({ feetY: -0.2, groundY: null, surfaceY: 0.35, overWater: true }), 'NADANDO');
  for (const surfaceY of [Infinity, -Infinity, NaN, '0.35', true, null, undefined]) {
    assert.equal(swimTargetY(surfaceY, 'NADANDO'), -0.55, `surfaceY=${String(surfaceY)}`);
    assert.equal(swimTargetY(surfaceY, 'MERGULHO'), -1.4, `surfaceY=${String(surfaceY)}`);
  }
  assert.ok(Math.abs(swimTargetY(0.35, 'NADANDO') + 0.2) < 1e-9);
  assert.ok(Math.abs(swimTargetY(0.35, 'MERGULHO') + 1.05) < 1e-9);
});
// Altura finita absurda (1e308) passava no isFinite: superfície absurda
// classificava MERGULHO/alvo a 1e308 m e amostra de onda absurda nos
// cantos somava p/ y=Infinity, pitch/roll NaN no barco.
t('altura finita absurda nao classifica nado nem envenena empuxo', () => {
  assert.equal(classifyPlayer({ feetY: -0.2, groundY: -9.35, surfaceY: 1e308, overWater: true }), 'A PÉ');
  assert.equal(classifyPlayer({ feetY: -0.2, groundY: 1e308, surfaceY: 0.35, overWater: true }), 'NADANDO');
  assert.equal(swimTargetY(1e308, 'MERGULHO'), -1.4);
  const b = boatBuoyancy({ x: 0, z: 0, sampleHeight: () => 1e308 });
  assert.deepEqual(b, { y: 0, pitch: 0, roll: 0, corners: [0, 0, 0, 0] });
  const misto = boatBuoyancy({ x: 0, z: 0, sampleHeight: (x) => (x > 0 ? 1e308 : 0.4) });
  assert.ok([misto.y, misto.pitch, misto.roll].every(Number.isFinite));
  assert.equal(misto.y, 0.4);
  const passo = stepBoat({ x: 0, z: 0, heading: 0, speed: 0 },
    { throttle: 0, rudder: 0 }, 0.016, () => 1e308);
  assert.ok([passo.y, passo.pitch, passo.roll].every(Number.isFinite));
});

// C3 — casco exato contra estaca de 0,5 m; escape sem prender.
const agua = createRingQuery([[-100, -100], [100, -100], [100, 100], [-100, 100]]);
const estaca = [[-0.25, -0.25], [0.25, -0.25], [0.25, 0.25], [-0.25, 0.25]];
const barco = createBoatClearance({ boat: { casco: { comprimento_m: 6, boca_m: 2.2 }, obstaculos: [estaca] } }, agua);
t('estaca em qualquer offset dentro do casco reprova', () => {
  // heading 0 = proa +z: comprimento (6 m) no eixo z, boca (2,2 m) no x.
  for (let dx = -1; dx <= 1; dx += 0.1) for (let dz = -2.9; dz <= 2.9; dz += 0.1)
    assert.equal(barco.hullClear(dx, dz, 0).ok, false, `offset ${dx},${dz}`);
  // casos provados furando na varredura:
  assert.equal(barco.hullClear(0.55, 0, 0).ok, false);
  assert.equal(barco.hullClear(0, 0.75, 0).ok, false);
});
t('casco livre longe da estaca aprova', () => assert.equal(barco.hullClear(20, 20, 0).ok, true));
t('casco cruzando a margem reprova mesmo com cantos na agua', () => {
  // Margem côncava: entalhe de terra entrando no casco sem tirar canto da água.
  const entalhe = createRingQuery([[-100, -100], [100, -100], [100, 100], [1, 100], [0, 0], [-1, 100], [-100, 100]]);
  const b = createBoatClearance({ boat: { casco: { comprimento_m: 6, boca_m: 2.2 }, obstaculos: [] } }, entalhe);
  assert.equal(b.hullClear(0, 3.5, 0).ok, false);
});
t('barco plantado na estaca escapa com passos de escape', () => {
  let pose = { x: 0, z: 0, heading: 0, speed: 0 };
  for (let i = 0; i < 40 && !barco.hullClear(pose.x, pose.z, pose.heading).ok; i++)
    pose = barco.resolveBoat(pose, { ...pose, x: pose.x - 0.1 }).state; // ré
  assert.equal(barco.hullClear(pose.x, pose.z, pose.heading).ok, true);
});
t('pointBlocked enxerga a estaca', () => {
  assert.equal(barco.pointBlocked(0, 0), true);
  assert.equal(barco.pointBlocked(2, 2), false);
});
t('pose absurda reprova nomeada sem travar a grade de arestas', () => {
  // Sonda: hullClear(1e308, 0, 0) passava no finite() e o laço de
  // células da margem nunca terminava (timeout). Teto de 50 km do
  // dado vale também p/ a pose; no teto exato segue respondendo.
  for (const [x, z] of [[1e308, 0], [0, -1e308], [50001, 0], [0, -50001]])
    assert.deepEqual(barco.hullClear(x, z, 0),
      { ok: false, hit: 'pose-invalida', at: null, penetracao: 1 }, `${x},${z}`);
  assert.equal(barco.hullClear(50000, 0, 0).hit, 'terra');
  const r = barco.resolveBoat({ x: 1e308, z: 0, heading: 0, speed: 1 },
    { x: 1e308, z: 1, heading: 0, speed: 1 });
  assert.equal(r.collided, true);
});

// C2 — embarque por segmento e candidatos de desembarque.
const soAgua = () => true, parede = (x) => x < -270; // terra a leste de -270
t('embarque da ancora do pier aprova (7,57 m, segmento sobre agua)', () => {
  const e = embarkCheck(-267.43, -303.8, { x: -275, z: -303.8 }, { isWaterAt: soAgua });
  assert.equal(e.canEmbark, true); assert.ok(Math.abs(e.distanceM - 7.57) < 0.01);
});
t('embarque atraves da parede reprova', () => {
  const e = embarkCheck(-267.43, -303.8, { x: -275, z: -303.8 }, { isWaterAt: parede });
  assert.equal(e.canEmbark, false); assert.equal(e.blockedByLand, true);
});
t('embarque longe reprova', () =>
  assert.equal(embarkCheck(-267, -304, { x: -371, z: -304 }, { isWaterAt: soAgua }).canEmbark, false));
// Longe do barco o segmento nem é amostrado (snapshot a cada update:
// 2 km eram 3999 amostras p/ um canEmbark=false já decidido) e raio
// não-finito/coagido não aprova embarque de longe — cai no padrão 8 m.
t('embarque longe nao amostra segmento e raio invalido cai no padrao', () => {
  let amostras = 0;
  const conta = () => { amostras++; return true; };
  const longe = embarkCheck(2000, 0, { x: 0, z: 0 }, { isWaterAt: conta });
  assert.equal(longe.canEmbark, false); assert.equal(amostras, 0);
  // Raio finito absurdo idem: 1e308 aprovava a 100 km amostando o
  // segmento ~200 mil vezes; teto generoso cai no padrão sem amostrar.
  let amostrasAbsurdas = 0;
  const absurdo = embarkCheck(100000, 0, { x: 0, z: 0 },
    { radiusM: 1e308, isWaterAt: () => { amostrasAbsurdas++; return true; } });
  assert.equal(absurdo.canEmbark, false); assert.equal(absurdo.radiusM, 8);
  assert.equal(amostrasAbsurdas, 0);
  for (const radiusM of [Infinity, NaN, '9999', true, 0, -5]) {
    const e = embarkCheck(500, 0, { x: 0, z: 0 }, { radiusM, isWaterAt: soAgua });
    assert.equal(e.canEmbark, false, `radiusM=${String(radiusM)}`);
    assert.equal(e.radiusM, 8, `radiusM=${String(radiusM)}`);
  }
  // Dentro do raio a parede continua bloqueando; isWaterAt não-função
  // não lança (sem prova de terra, vale só a distância).
  assert.equal(embarkCheck(-267.43, -303.8, { x: -275, z: -303.8 },
    { isWaterAt: parede }).blockedByLand, true);
  assert.equal(embarkCheck(3, 0, { x: 0, z: 0 }, { isWaterAt: 'agua' }).canEmbark, true);
});
t('candidatos de desembarque respeitam o heading', () => {
  const cs = disembarkCandidates({ x: 0, z: 0, heading: 0 });
  assert.equal(cs.length, 8);
  assert.ok(cs.every((p) => Math.hypot(p.x, p.z) > 1.1)); // fora do retângulo do casco
  const oeste = disembarkCandidates({ x: 0, z: 0, heading: -Math.PI / 2 });
  assert.ok(oeste.at(-1).x < 0); // proa p/ oeste
  // Sem posição provada: nenhum candidato (fail-closed), sem lançar.
  assert.deepEqual(disembarkCandidates(null), []);
  assert.deepEqual(disembarkCandidates({ x: Infinity, z: 0, heading: 0 }), []);
  assert.deepEqual(disembarkCandidates({ x: 0, z: '0', heading: 0 }), []);
  // Dimensão/folga inválidas caem no casco padrão: candidatos finitos
  // e fora do retângulo do casco, nunca no infinito nem dentro dele.
  for (const opcoes of [{ lengthM: Infinity }, { beamM: NaN },
    { folgaM: -5 }, { lengthM: -6, beamM: 0 }, null,
    // Finito absurdo idem: candidato a 1e308 m não é desembarque.
    { folgaM: 1e308 }, { lengthM: 1e308, beamM: 1e308 }]) {
    const cs2 = disembarkCandidates({ x: 0, z: 0, heading: '1' }, opcoes);
    assert.equal(cs2.length, 8);
    assert.ok(cs2.every((p) => Number.isFinite(p.x) && Number.isFinite(p.z)
      && Math.hypot(p.x, p.z) > 1.1 && Math.hypot(p.x, p.z) < 10));
  }
});

// Prova de restore água/barco: fail-closed sem fundo/casco.
const baseProva = { posicao: { x: -300, z: -300 }, isWaterAt: () => true,
  groundY: -6, waterLevel: 0.35 };
t('restore agua provada com profundidade medida', () => {
  const r = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua' });
  assert.equal(r.ok, true); assert.ok(r.evidencias.profundidadeM > 6);
});
t('restore agua rasa/sem fundo/fora reprova nomeado', () => {
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua', groundY: -0.2 }).motivo, 'profundidade-insuficiente');
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua', groundY: null }).motivo, 'sem-fundo-medido');
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua', isWaterAt: () => false }).motivo, 'fora-da-agua');
});
t('restore barco exige casco livre e destino no casco', () => {
  const barco = { x: -300, z: -300, heading: 0 };
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco', barco, hullClear: () => ({ ok: true }) }).ok, true);
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco', barco, hullClear: () => ({ ok: false, hit: 'estaca' }) }).motivo, 'casco-colide:estaca');
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco', barco: { x: -320, z: -300 }, hullClear: () => ({ ok: true }) }).motivo, 'destino-fora-do-casco');
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco', barco }).motivo, 'sem-colisao-da-costa');
});
t('contexto de save: aboard manda, nado/mergulho = agua', () => {
  assert.equal(contextoSaveAgua({ aboard: true, mode: 'BARCO' }), 'barco');
  assert.equal(contextoSaveAgua({ mode: 'NADANDO' }), 'agua');
  assert.equal(contextoSaveAgua({ mode: 'MERGULHO' }), 'agua');
  assert.equal(contextoSaveAgua({ mode: 'A PÉ' }), 'ape');
  // aboard coagido não grava barco: 'false' é quem declarou fora.
  for (const aboard of ['false', 1, []]) {
    assert.equal(contextoSaveAgua({ aboard, mode: 'A PÉ' }), 'ape');
    assert.equal(contextoSaveAgua({ aboard, mode: 'NADANDO' }), 'agua');
  }
});
t('plano restore agua/barco so com prova; sem prova fallback', () => {
  const provaAgua = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua' });
  const plano = planejarRestoreAgua({ contexto: 'agua', posicao: [-300, -0.2, -300] }, provaAgua);
  assert.equal(plano.ok, true); assert.equal(plano.modo, 'NADANDO');
  const fundo = planejarRestoreAgua({ contexto: 'agua', posicao: [-300, -2, -300] }, provaAgua);
  assert.equal(fundo.modo, 'MERGULHO');
  const semProva = planejarRestoreAgua({ contexto: 'agua', posicao: [-300, 0, -300] },
    { ok: false, tipo: 'agua', motivo: 'sem-fundo-medido' });
  assert.equal(semProva.ok, false); assert.equal(semProva.contextoRestaurado, 'ape-fallback');
  // Prova com ok coagido não posiciona: só ok:true de verdade vale.
  for (const ok of ['false', 1, []]) {
    const coagida = planejarRestoreAgua({ contexto: 'agua', posicao: [-300, -0.2, -300] },
      { ...provaAgua, ok });
    assert.equal(coagida.ok, false);
    assert.equal(coagida.contextoRestaurado, 'ape-fallback');
  }
  const barco = { x: -300, z: -300, heading: 0.5 };
  const provaBarco = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco', barco, hullClear: () => ({ ok: true }) });
  const planoBarco = planejarRestoreAgua({ contexto: 'barco', posicao: [-300, 1, -300],
    barcoPosicao: [-300, 0.53, -300], barcoHeadingRad: 0.5 }, provaBarco);
  assert.equal(planoBarco.ok, true); assert.equal(planoBarco.barco.speed, 0);
  assert.deepEqual(planoBarco.jogadorPosicao, [-300, 1.06, -300]);
  assert.equal(planejarRestoreAgua({ contexto: 'ape' }, provaAgua).ok, false);
});
// Empuxo na convenção SSOT de heading (proa=(sin,cos), igual ao casco
// da costa e ao desembarque): cantos amostrados sob o casco real e
// pitch/roll com sinal do Euler YXZ (Rx+ abaixa a proa, Rz+ levanta +x).
t('empuxo heading pi/2: proa em +x, onda em x vira pitch sem roll', () => {
  const b = boatBuoyancy({ x: 0, z: 0, heading: Math.PI / 2, sampleHeight: (x) => x });
  assert.ok(Math.abs(b.corners[0] - 3) < 1e-9 && Math.abs(b.corners[2] + 3) < 1e-9);
  assert.ok(b.pitch < 0); assert.ok(Math.abs(b.roll) < 1e-9);
});
t('empuxo heading 0: onda em z levanta proa (pitch<0), onda em x rola p/ +x', () => {
  assert.ok(boatBuoyancy({ x: 0, z: 0, heading: 0, sampleHeight: (x, z) => z }).pitch < 0);
  const r = boatBuoyancy({ x: 0, z: 0, heading: 0, sampleHeight: (x) => x });
  assert.ok(r.roll > 0); assert.ok(Math.abs(r.pitch) < 1e-9);
});
t('empuxo heading pi: proa em -z, onda em z abaixa a proa (pitch>0)', () => {
  const b = boatBuoyancy({ x: 0, z: 0, heading: Math.PI, sampleHeight: (x, z) => z });
  assert.ok(Math.abs(b.corners[0] + 3) < 1e-9); assert.ok(b.pitch > 0);
});
t('stepBoat dt invalido nao envenena; input nao-finito vira neutro', () => {
  const s = { x: 1, z: 2, heading: 0, speed: 3 };
  assert.deepEqual(stepBoat(s, { throttle: 1 }, NaN, () => 0), s);
  const n2 = stepBoat(s, { throttle: NaN, rudder: Infinity }, 1 / 60, () => 0);
  assert.ok([n2.x, n2.z, n2.heading, n2.speed].every(Number.isFinite));
});
t('stepBoat dt gigante nao teleporta; amostra/estado nao-finito nao envenena', () => {
  // dt de 1 h a 9 m/s teleportava o casco -7200 m num passo só.
  const g = stepBoat({ x: 0, z: 0, heading: 0, speed: 9 }, {}, 3600, () => 0.35);
  assert.ok(Math.hypot(g.x, g.z) <= 9 * 0.25 + 1e-9, `deslocou ${Math.hypot(g.x, g.z)} m`);
  assert.ok([g.x, g.z, g.heading, g.speed, g.y, g.pitch, g.roll].every(Number.isFinite));
  // Amostra NaN/Infinity gerava y/pitch/roll NaN (jogador a bordo lê boat.y).
  for (const amostra of [() => NaN, () => Infinity, null]) {
    const b = stepBoat({ x: 0, z: 0, heading: 0, speed: 0 }, {}, 1 / 60, amostra);
    assert.ok([b.y, b.pitch, b.roll].every(Number.isFinite), String(amostra));
  }
  // Um canto quebrado vale a média dos válidos, sem derrubar o empuxo.
  let chamada = 0;
  const parcial = boatBuoyancy({ x: 0, z: 0, sampleHeight: () => (++chamada === 1 ? NaN : 0.35) });
  assert.ok(Math.abs(parcial.y - 0.35) < 1e-9 && parcial.corners.every(Number.isFinite));
  // Heading/speed infinitos saneiam; posição não-finita não inventa teleporte.
  const h = stepBoat({ x: 1, z: 2, heading: Infinity, speed: Infinity }, {}, 1 / 60, () => 0.35);
  assert.ok([h.x, h.z, h.heading, h.speed].every(Number.isFinite));
  // Velocidade finita fora do domínio do passo ([-2,9]) não satura
  // p/ cruzeiro/ré sem acelerador: vale o parado declarado, e a
  // borda exata segue andando.
  for (const speed of [1e308, -1e308, 100, -100]) {
    const absurda = stepBoat({ x: 0, z: 0, heading: 0, speed }, {}, 1 / 60, () => 0.35);
    assert.equal(absurda.speed, 0, `speed ${speed}`);
    assert.equal(absurda.z, 0, `speed ${speed}`);
  }
  assert.ok(stepBoat({ x: 0, z: 0, heading: 0, speed: 9 }, {}, 1 / 60, () => 0.35).z > 0);
  assert.ok(stepBoat({ x: 0, z: 0, heading: 0, speed: -2 }, {}, 1 / 60, () => 0.35).z < 0);
  const semPos = { x: NaN, z: 0, heading: 0, speed: 3 };
  assert.deepEqual(stepBoat(semPos, { throttle: 1 }, 1 / 60, () => 0.35), semPos);
  // Dimensão não-finita cai no casco padrão 6x2,2.
  const dim = boatBuoyancy({ x: 0, z: 0, length: Infinity, beam: NaN, sampleHeight: (x, z) => z });
  assert.ok(Math.abs(dim.corners[0] - 3) < 1e-9 && Number.isFinite(dim.pitch));
});
t('plano restore reprova pose/heading nao-finito mesmo com prova ok', () => {
  const provaAgua = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua' });
  assert.equal(planejarRestoreAgua({ contexto: 'agua', posicao: [-300, NaN, -300] }, provaAgua).motivo, 'save-aquatico-invalido');
  const barco = { x: -300, z: -300, heading: 0 };
  const provaBarco = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco', barco, hullClear: () => ({ ok: true }) });
  assert.equal(planejarRestoreAgua({ contexto: 'barco', barcoPosicao: [-300, 0.53, -300], barcoHeadingRad: NaN }, provaBarco).ok, false);
  assert.equal(planejarRestoreAgua({ contexto: 'barco', barcoPosicao: null }, provaBarco).ok, false);
  // Pose esparsa: buraco em x/z não é coordenada (every pulava o
  // buraco e o plano posicionava em undefined).
  const semX = new Array(3); semX[1] = 0; semX[2] = -300;
  const semZ = [-300, 0.53]; semZ.length = 3;
  assert.equal(planejarRestoreAgua({ contexto: 'agua', posicao: semX }, provaAgua).motivo, 'save-aquatico-invalido');
  assert.equal(planejarRestoreAgua({ contexto: 'barco', barcoPosicao: semZ, barcoHeadingRad: 0 }, provaBarco).ok, false);
  // Y finito dentro do teto genérico do save, mas incoerente com o
  // nível provado (0,35): nadador/barco a 500 m ou a -50 m (sob o
  // fundo) restauravam ok — reprova com fallback a pé.
  for (const y of [500, -50]) {
    const planoAgua = planejarRestoreAgua({ contexto: 'agua', posicao: [-300, y, -300] }, provaAgua);
    assert.equal(planoAgua.ok, false, `agua y=${y}`);
    assert.equal(planoAgua.contextoRestaurado, 'ape-fallback');
    const planoBarcoY = planejarRestoreAgua({ contexto: 'barco',
      barcoPosicao: [-300, y, -300], barcoHeadingRad: 0 }, provaBarco);
    assert.equal(planoBarcoY.ok, false, `barco y=${y}`);
  }
  // Bordas legítimas seguem ok: mergulho fundo e barco na onda.
  assert.equal(planejarRestoreAgua({ contexto: 'agua', posicao: [-300, -4.65, -300] }, provaAgua).modo, 'MERGULHO');
  assert.equal(planejarRestoreAgua({ contexto: 'barco', barcoPosicao: [-300, 2.35, -300], barcoHeadingRad: 0 }, provaBarco).ok, true);
});
// Consulta externa que lança (setor malformado) vale sem prova, sem
// derrubar empuxo/passo/embarque/restore com exceção.
t('sampler/query que lanca degrada nomeado sem lancar', () => {
  const boom = () => { throw new Error('setor malformado'); };
  const b = boatBuoyancy({ x: 0, z: 0, sampleHeight: boom });
  assert.deepEqual([b.y, b.pitch, b.roll], [0, 0, 0]);
  // Um canto lançando vale a média dos válidos, como canto NaN.
  let chamada = 0;
  const parcial = boatBuoyancy({ x: 0, z: 0,
    sampleHeight: () => { if (++chamada === 1) throw new Error('canto'); return 0.35; } });
  assert.ok(Math.abs(parcial.y - 0.35) < 1e-9 && parcial.corners.every(Number.isFinite));
  const passo = stepBoat({ x: 0, z: 0, heading: 0, speed: 1 }, { throttle: 1 }, 0.1, boom);
  assert.ok([passo.x, passo.z, passo.y, passo.pitch, passo.roll].every(Number.isFinite));
  const embarque = embarkCheck(0, 0, { x: 3, z: 0 }, { isWaterAt: boom });
  assert.equal(embarque.canEmbark, false); assert.equal(embarque.blockedByLand, true);
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua', isWaterAt: boom }).motivo, 'fora-da-agua');
  const barcoRestore = { x: -300, z: -300, heading: 0 };
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco',
    barco: barcoRestore, hullClear: boom }).motivo, 'casco-colide:consulta-falhou');
  // Retorno da consulta hostil idem: getter em ok/hit e hit
  // Symbol/objeto hostil reprovam nomeados, sem lançar na leitura
  // nem na interpolação do motivo; hit texto segue exato.
  for (const hullClear of [
    () => ({ get ok() { throw new Error('boom'); } }),
    () => ({ ok: false, get hit() { throw new Error('boom'); } }),
    () => ({ ok: false, hit: Symbol('estaca') }),
    () => ({ ok: false, hit: { toString: boom } }),
  ]) {
    assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco',
      barco: barcoRestore, hullClear }).motivo, 'casco-colide:consulta-falhou');
  }
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco',
    barco: barcoRestore, hullClear: () => ({ ok: false, hit: 'estaca' }) }).motivo,
  'casco-colide:estaca');
  // Eco de diagnóstico com teto de 160 (régua dos snapshots
  // irmãos): hit/contexto/motivo gigantes do save/consulta não
  // saem crus no retorno; são curto segue exato acima.
  const gigante = 'x'.repeat(100000);
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco',
    barco: barcoRestore, hullClear: () => ({ ok: false, hit: gigante }) }).motivo,
  `casco-colide:${'x'.repeat(160)}`);
  assert.equal(classificarDestinoRestoreAgua(
    { ...baseProva, contexto: gigante }).tipo, null);
  assert.equal(planejarRestoreAgua({ contexto: gigante }, null).contexto, null);
  assert.equal(planejarRestoreAgua({ contexto: 'agua' },
    { ok: false, tipo: 'agua', motivo: gigante }).motivo.length, 160);
  assert.equal(planejarRestoreAgua({ contexto: 'agua' },
    { ok: false, tipo: 'agua', motivo: Symbol('boom') }).motivo,
  'destino-nao-provado');
  // Entrada/posição hostis reprovam nomeadas, sem lançar.
  assert.equal(classificarDestinoRestoreAgua({
    get contexto() { throw new Error('boom'); },
  }).motivo, 'contexto-nao-aquatico');
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua',
    posicao: { get x() { throw new Error('boom'); }, z: -300 } }).motivo,
  'posicao-invalida');
  // Caminho válido inalterado.
  assert.equal(embarkCheck(0, 0, { x: 3, z: 0 }, { isWaterAt: soAgua }).canEmbark, true);
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco',
    barco: barcoRestore, hullClear: () => ({ ok: true }) }).ok, true);
});
// Heading finito absurdo (1e308 do save/spawn) era adotado cru:
// 1e308 + leme = 1e308, o barco andava reto para sempre sem girar
// (mesma régua já fechada no avatar/veículo). Normaliza p/ [-π,π)
// em passo/empuxo/desembarque/prova/restore; são segue exato.
t('heading absurdo normaliza e o leme volta a girar', () => {
  let s = { x: 0, z: 0, heading: 1e308, speed: 5 };
  const inicial = stepBoat(s, {}, 1 / 60, () => 0).heading;
  assert.ok(inicial >= -Math.PI && inicial < Math.PI, `heading=${inicial}`);
  for (let i = 0; i < 60; i++) s = stepBoat(s, { rudder: 1 }, 1 / 60, () => 0);
  assert.ok(Math.abs(s.heading - inicial) > 0.1, `não girou: ${inicial} -> ${s.heading}`);
  assert.equal(stepBoat({ x: 0, z: 0, heading: 0.5, speed: 0 }, {}, 1 / 60, () => 0).heading, 0.5);
  const b = boatBuoyancy({ x: 0, z: 0, heading: 1e308, sampleHeight: (x, z) => x + z });
  assert.ok([b.y, b.pitch, b.roll, ...b.corners].every(Number.isFinite));
  assert.ok(disembarkCandidates({ x: 0, z: 0, heading: 1e308 })
    .every((c) => Math.hypot(c.x, c.z) < 10));
  let headingProva = null;
  const barco = { x: -300, z: -300, heading: 1e308 };
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco', barco,
    hullClear: (x, z, h) => { headingProva = h; return { ok: true }; } }).ok, true);
  assert.ok(headingProva >= -Math.PI && headingProva < Math.PI);
  const provaBarco = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco',
    barco: { x: -300, z: -300, heading: 1e308 }, hullClear: () => ({ ok: true }) });
  const plano = planejarRestoreAgua({ contexto: 'barco',
    barcoPosicao: [-300, 0.53, -300], barcoHeadingRad: 1e308 }, provaBarco);
  assert.equal(plano.ok, true);
  assert.ok(plano.barco.heading >= -Math.PI && plano.barco.heading < Math.PI);
});

// XZ finito absurdo (1e308 do save/spawn/estado mutado) passava no
// isFinite: barco dirigia/embarcava/desembarcava fora do mundo e o
// restore água/barco posicionava em 1e308. Teto SSOT de coordenada
// (50 km) em todas as fronteiras do núcleo; são segue exato.
t('posicao XZ absurda nao prova barco, embarque nem restore', () => {
  let amostras = 0;
  const b = boatBuoyancy({ x: 1e308, z: 0,
    sampleHeight: () => { amostras++; return 0.35; } });
  assert.deepEqual(b, { y: 0, pitch: 0, roll: 0, corners: [0, 0, 0, 0] });
  assert.equal(amostras, 0);
  const absurdo = { x: 1e308, z: 0, heading: 0, speed: 5 };
  assert.deepEqual(stepBoat(absurdo, { throttle: 1 }, 0.25, () => 0.35), absurdo);
  // Destino além do teto não commita: para no lugar, velocidade 0.
  const borda = stepBoat({ x: 0, z: 49999.9, heading: 0, speed: 9 },
    { throttle: 1 }, 0.25, () => 0.35);
  assert.equal(borda.z, 49999.9); assert.equal(borda.speed, 0);
  assert.ok(stepBoat({ x: 0, z: 49997, heading: 0, speed: 9 }, {}, 0.25, () => 0.35).z > 49997);
  assert.deepEqual(disembarkCandidates({ x: 1e308, z: 0, heading: 0 }), []);
  assert.ok(disembarkCandidates({ x: 49999.9, z: 0, heading: 0 })
    .every((p) => Math.abs(p.x) <= 50000 && Math.abs(p.z) <= 50000));
  assert.equal(embarkCheck(1e308, 0, { x: 1e308, z: 0 },
    { isWaterAt: soAgua }).canEmbark, false);
  assert.equal(embarkCheck(0, 0, { x: 3, z: 0 }, { isWaterAt: soAgua }).canEmbark, true);
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua',
    posicao: [1e308, 0, 0] }).motivo, 'posicao-invalida');
  assert.equal(classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua',
    groundY: 0, waterLevel: 1e308 }).motivo, 'sem-fundo-medido');
  const provaAgua = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua' });
  assert.equal(planejarRestoreAgua({ contexto: 'agua', posicao: [1e308, 0, 0] },
    provaAgua).contextoRestaurado, 'ape-fallback');
  assert.equal(planejarRestoreAgua({ contexto: 'agua', posicao: [-300, -0.2, -300] },
    provaAgua).ok, true);
});

// Identidade prova↔pose: prova de água funda/casco livre num
// ponto não autoriza plano em outro XZ/rumo do save.
t('prova de restore so vale p/ o destino provado', () => {
  const provaAgua = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua' });
  assert.deepEqual(provaAgua.evidencias.destino, { x: -300, z: -300 });
  const outro = planejarRestoreAgua({ contexto: 'agua', posicao: [0, 0, 0] }, provaAgua);
  assert.equal(outro.ok, false);
  assert.equal(outro.motivo, 'prova-de-outro-destino');
  assert.equal(outro.contextoRestaurado, 'ape-fallback');
  assert.equal(planejarRestoreAgua({ contexto: 'agua', posicao: [-300, -0.2, -300] },
    provaAgua).ok, true);
  // Prova manual sem evidência de destino não posiciona.
  const manual = { ...provaAgua,
    evidencias: { profundidadeM: 6.35, waterLevel: 0.35 } };
  assert.equal(planejarRestoreAgua({ contexto: 'agua', posicao: [-300, -0.2, -300] },
    manual).motivo, 'prova-de-outro-destino');
  const barco = { x: -300, z: -300, heading: 0.5 };
  const provaBarco = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco',
    barco, hullClear: () => ({ ok: true }) });
  assert.deepEqual(provaBarco.evidencias.barco, barco);
  for (const save of [
    { contexto: 'barco', barcoPosicao: [0, 0.53, 0], barcoHeadingRad: 0.5 },
    { contexto: 'barco', barcoPosicao: [-300, 0.53, -300], barcoHeadingRad: 1.5 },
    { contexto: 'barco', barcoPosicao: [-300, 0.53, -300] },
  ]) {
    const plano = planejarRestoreAgua(save, provaBarco);
    assert.equal(plano.ok, false, JSON.stringify(save));
    assert.equal(plano.motivo, 'prova-de-outro-destino');
  }
  assert.equal(planejarRestoreAgua({ contexto: 'barco',
    barcoPosicao: [-300, 0.53, -300], barcoHeadingRad: 0.5 }, provaBarco).ok, true);
});

// Getter mutante provava pose/rumo no destino da prova e o plano
// relia o save p/ posicionar em outro XZ/rumo; getter hostil
// lançava em vez do fallback. Fotografia única: o plano usa a
// pose/rumo conferidos, ilegível cai no fallback declarado.
t('plano restore fotografa pose/rumo e getter hostil nao lanca', () => {
  const provaAgua = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'agua' });
  let leiturasAgua = 0;
  const saveAgua = { contexto: 'agua',
    get posicao() { return ++leiturasAgua === 1 ? [-300, -0.2, -300] : [0, 0, 0]; } };
  const planoAgua = planejarRestoreAgua(saveAgua, provaAgua);
  assert.equal(planoAgua.ok, true);
  assert.deepEqual(planoAgua.jogadorPosicao, [-300, -0.2, -300]);
  assert.equal(leiturasAgua, 1);
  const barco = { x: -300, z: -300, heading: 0.5 };
  const provaBarco = classificarDestinoRestoreAgua({ ...baseProva, contexto: 'barco',
    barco, hullClear: () => ({ ok: true }) });
  let leiturasPose = 0; let leiturasRumo = 0;
  const saveBarco = { contexto: 'barco',
    get barcoPosicao() {
      return ++leiturasPose === 1 ? [-300, 0.53, -300] : [0, 0.53, 0];
    },
    get barcoHeadingRad() { return ++leiturasRumo === 1 ? 0.5 : 1.5; } };
  const planoBarco = planejarRestoreAgua(saveBarco, provaBarco);
  assert.equal(planoBarco.ok, true);
  assert.deepEqual([planoBarco.barco.x, planoBarco.barco.z,
    planoBarco.barco.heading], [-300, -300, 0.5]);
  assert.equal(leiturasPose, 1); assert.equal(leiturasRumo, 1);
  const boom = () => { throw new Error('getter'); };
  assert.equal(planejarRestoreAgua(
    { get contexto() { return boom(); } }, provaAgua).contextoRestaurado,
  'ape-fallback');
  assert.equal(planejarRestoreAgua(
    { contexto: 'agua', get posicao() { return boom(); } },
    provaAgua).motivo, 'save-aquatico-invalido');
  assert.equal(planejarRestoreAgua(
    { contexto: 'agua', posicao: [-300, -0.2, -300] },
    { get ok() { return boom(); } }).contextoRestaurado, 'ape-fallback');
  // Caminho são inalterado.
  assert.equal(planejarRestoreAgua(
    { contexto: 'agua', posicao: [-300, -0.2, -300] }, provaAgua).ok, true);
});

t('opcoes null caem no padrao declarado, sem lancar', () => {
  assert.deepEqual(boatBuoyancy(null), { y: 0, pitch: 0, roll: 0, corners: [0, 0, 0, 0] });
  assert.equal(embarkCheck(0, 0, { x: 0, z: 0 }, null).canEmbark, true);
  assert.equal(classificarDestinoRestoreAgua(null).motivo, 'contexto-nao-aquatico');
  assert.equal(contextoSaveAgua(null), 'ape');
  assert.equal(embarkCheck(0, 0, { x: 0, z: 0 }, {}).radiusM, 8);
});

t('getter hostil/mutante na entrada do nucleo degrada sem lancar', () => {
  const hostil = (obj, chave) => Object.defineProperty(obj, chave, {
    enumerable: true, get() { throw new Error(`boom-${chave}`); },
  });
  // Hostil vale ausente declarado em cada fronteira, vizinho sao segue.
  assert.equal(classifyPlayer(hostil({ surfaceY: 0, overWater: true }, 'feetY')), 'A PÉ');
  assert.deepEqual(boatBuoyancy(hostil({ z: 0, sampleHeight: () => 0 }, 'x')),
    { y: 0, pitch: 0, roll: 0, corners: [0, 0, 0, 0] });
  assert.deepEqual(stepBoat(hostil({ z: 0, heading: 0, speed: 0 }, 'x'), {}, 0.1, () => 0),
    { z: 0, heading: 0, speed: 0 });
  const passoExtra = stepBoat(
    hostil({ x: 0, z: 0, heading: 0, speed: 0 }, 'extra'),
    { throttle: 1 }, 0.1, () => 0);
  assert.equal(passoExtra.extra, undefined);
  assert.ok(passoExtra.z > 0);
  // Estado com chaves acima do teto: só campos conhecidos, pose sã
  // segue dirigindo e extras não travam o passo por frame.
  const inchado = { x: 0, z: 0, heading: 0, speed: 0, extra: 'fica?' };
  for (let i = 0; i < 300; i++) inchado[`k${i}`] = i;
  const passoInchado = stepBoat(inchado, { throttle: 1 }, 0.1, () => 0);
  assert.ok(passoInchado.z > 0);
  assert.equal(passoInchado.extra, undefined);
  assert.ok(Object.keys(passoInchado).length <= 7);
  // No teto exato os extras seguem preservados, como o spread.
  const noTeto = { x: 0, z: 0, heading: 0, speed: 0, extra: 1 };
  for (let i = 0; Object.keys(noTeto).length < 256; i++) noTeto[`k${i}`] = i;
  assert.equal(stepBoat(noTeto, {}, 0.1, () => 0).extra, 1);
  // '__proto__' enumerável é extra próprio, não protótipo da foto:
  // não injeta speed herdado que o estado não declarou.
  const proto = JSON.parse('{"x":0,"z":0,"heading":0,"__proto__":{"speed":9}}');
  const passoProto = stepBoat(proto, {}, 0.1, () => 0);
  assert.equal(passoProto.speed, 0);
  assert.equal(passoProto.z, 0);
  assert.equal(stepBoat({ x: 0, z: 0, heading: 0, speed: 0 },
    hostil({}, 'throttle'), 0.1, () => 0).speed, 0);
  assert.equal(embarkCheck(0, 0, hostil({ z: 0 }, 'x'), {}).ok, false);
  assert.equal(embarkCheck(0, 0, { x: 3, z: 0 },
    hostil({}, 'radiusM')).canEmbark, true);
  assert.deepEqual(disembarkCandidates(hostil({ z: 0, heading: 0 }, 'x')), []);
  assert.equal(disembarkCandidates({ x: 0, z: 0, heading: 0 },
    hostil({}, 'lengthM')).length, 8);
  assert.equal(contextoSaveAgua(hostil({ mode: 'NADANDO' }, 'aboard')), 'agua');
  const revogado = Proxy.revocable({ x: 0, z: 0, heading: 0, speed: 0 }, {});
  revogado.revoke();
  assert.deepEqual(stepBoat(revogado.proxy, {}, 0.1, () => 0), {});
  assert.equal(classifyPlayer(revogado.proxy), 'A PÉ');
  // Mutante: campo conferido e o usado, lido uma unica vez.
  let leituras = 0;
  const barco = { z: 0 };
  Object.defineProperty(barco, 'x', {
    enumerable: true, get() { return ++leituras === 1 ? 3 : 1e6; },
  });
  assert.equal(embarkCheck(0, 0, barco, {}).distanceM, 3);
  assert.equal(leituras, 1);
  leituras = 0;
  const estado = { z: 0, heading: 0, speed: 0 };
  Object.defineProperty(estado, 'x', {
    enumerable: true, get() { return ++leituras === 1 ? 0 : 1e6; },
  });
  assert.equal(stepBoat(estado, { throttle: 1 }, 0.1, () => 0).x, 0);
  assert.equal(leituras, 1);
  leituras = 0;
  const casco = { z: 0, heading: 0 };
  Object.defineProperty(casco, 'x', {
    enumerable: true, get() { return ++leituras === 1 ? 0 : 1e6; },
  });
  assert.equal(disembarkCandidates(casco).length, 8);
  assert.equal(leituras, 1);
  // Caminho sao inalterado, campo extra preservado no passo.
  assert.equal(classifyPlayer(
    { feetY: -2, groundY: -9, surfaceY: 0, overWater: true }), 'MERGULHO');
  assert.equal(stepBoat({ x: 0, z: 0, heading: 0, speed: 0, extra: 7 },
    { throttle: 1 }, 0.1, () => 0).extra, 7);
});

console.log(`${n}/${n}`);
