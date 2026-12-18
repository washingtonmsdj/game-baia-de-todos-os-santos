// Teste puro (Node, sem three): núcleo SSOT de sol/céu/clima.
// Âncoras astronômicas de Salvador do relatório agua-ceu-ceu.md:
// pôr do sol sobre a Baía a oeste, azimute ~246° (dez) a ~294° (jun),
// meio-dia solar ~11h30 em dezembro com elevação ~80°.
import assert from 'node:assert/strict';
import {
  CLIMAS_CEU, HORA_PADRAO_JOGAVEL, HORA_VITRINE_DOURADA,
  PRESETS_CLIMA_CEU, atualizarCicloDia, avancarCicloDia,
  calibracaoIluminacao, calibracaoToneMapping, chaveIBL, criarCicloDia,
  deltaExposicaoPorElevacao, estadoCeu, estadoCeuDoCiclo,
  exposicaoPorElevacao, faseDoDia, fbmTileavel, formatarHora,
  gerarRuidoNuvem, horariosSolares, mesclarEstadosCeu, misturarCorHex,
  normalizarClima, normalizarCurvaToneMapping,
  normalizarTamanhoRuidoNuvem, posicaoSolar,
  resumoCicloDia, ruidoValorTileavel, validarEstadoCeu,
} from '../src/ceu-core.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok ${passed} - ${name}`); };
const perto = (valor, esperado, tol, rotulo) =>
  assert.ok(Math.abs(valor - esperado) <= tol, `${rotulo}: ${valor} vs ${esperado}±${tol}`);

test('meio-dia solar de dezembro: elevação ~80°, sol ao sul', () => {
  const sol = posicaoSolar({ hora: 11.5, diaDoAno: 351 });
  perto(sol.elevacaoDeg, 80, 2, 'elevacao meio-dia dez');
  perto(sol.azimuteDeg, 180, 8, 'azimute meio-dia dez (sul)');
  assert.ok(sol.direcaoSol[2] > 0, 'sol ao sul = +Z na convencao norte=-Z');
});

test('pôr do sol de dezembro ~17h54, azimute WSW ~246° sobre a Baía', () => {
  const sol = posicaoSolar({ hora: 17.9, diaDoAno: 351 });
  perto(sol.elevacaoDeg, 0, 1.5, 'elevacao por do sol dez');
  perto(sol.azimuteDeg, 246, 4, 'azimute por do sol dez');
  assert.ok(sol.direcaoSol[0] < -0.85, 'oeste = -X');
  assert.ok(sol.direcaoSol[2] > 0.3, 'WSW = componente sul +Z');
});

test('pôr do sol de junho: azimute WNW ~294°', () => {
  // Acha a hora do pôr do sol varrendo a tarde (sem hardcodar a hora).
  let melhor = null;
  for (let hora = 16; hora <= 19; hora += 0.02) {
    const sol = posicaoSolar({ hora, diaDoAno: 172 });
    if (!melhor || Math.abs(sol.elevacaoDeg) < Math.abs(melhor.elevacaoDeg)) melhor = sol;
  }
  perto(melhor.elevacaoDeg, 0, 1, 'elevacao por do sol jun');
  perto(melhor.azimuteDeg, 294, 4, 'azimute por do sol jun');
  assert.ok(melhor.direcaoSol[2] < 0, 'WNW = componente norte -Z');
});

test('manhã: sol a leste (+X), tarde a oeste (-X)', () => {
  assert.ok(posicaoSolar({ hora: 8, diaDoAno: 351 }).direcaoSol[0] > 0.5);
  assert.ok(posicaoSolar({ hora: 16, diaDoAno: 351 }).direcaoSol[0] < -0.5);
});

test('preset dia: padrão jogável 16h30, vitrine dourada 17h10', () => {
  // Decisão Ordax 2026-12-18 (referência: água do Space).
  const dia = estadoCeu({ clima: 'dia' });
  assert.equal(HORA_PADRAO_JOGAVEL, 16.5);
  perto(HORA_VITRINE_DOURADA, 17 + 10 / 60, 1e-9, 'vitrine 17h10');
  perto(dia.hora, HORA_PADRAO_JOGAVEL, 0, 'hora padrao dia');
  perto(dia.elevacaoDeg, 18.9, 1.5, 'elevacao dia 16h30');
  const vitrine = estadoCeu({ clima: 'dia', hora: HORA_VITRINE_DOURADA });
  perto(vitrine.elevacaoDeg, 9.8, 1.5, 'elevacao vitrine');
  assert.ok(vitrine.fatorDourado > dia.fatorDourado);
  // corSol avermelha da vitrine p/ o padrão jogável (glitter P0).
  assert.ok((vitrine.corSol & 0xff) < (dia.corSol & 0xff));
  assert.ok(dia.direcaoSol[0] < 0 && dia.direcaoSol[2] > 0,
    'tarde de Salvador = sudoeste, nao o noroeste antigo');
  perto(Math.hypot(...dia.direcaoSol), 1, 1e-9, 'direcao unitaria');
  // Presets congelados fundo: ventoNuvem mutável fazia o próprio
  // estadoCeu reprovar no validarEstadoCeu p/ todo consumidor.
  for (const preset of Object.values(PRESETS_CLIMA_CEU)) {
    assert.ok(Object.isFrozen(preset.ventoNuvem));
    assert.throws(() => { preset.ventoNuvem[0] = 9; }, TypeError);
  }
  assert.deepEqual(estadoCeu({ clima: 'dia' }).ventoNuvem, [0.006, 0.002]);
  assert.equal(validarEstadoCeu(estadoCeu({ clima: 'dia' })).ok, true);
});

test('crepúsculo é elevação baixa de verdade, não paleta', () => {
  const crep = estadoCeu({ clima: 'crepusculo' });
  assert.ok(crep.elevacaoDeg > 2 && crep.elevacaoDeg < 12, `el=${crep.elevacaoDeg}`);
  assert.ok(crep.fatorDourado > 0.5);
  assert.ok(crep.intensidadeSol < estadoCeu({ clima: 'dia' }).intensidadeSol);
  assert.ok(crep.exposicao > estadoCeu({ clima: 'dia' }).exposicao,
    'exposicao sobe no crepusculo (relatorio 2.10)');
  // Cor do sol avermelha: canal azul cai em relação ao dia.
  const azul = (hex) => hex & 0xff;
  assert.ok(azul(crep.corSol) < azul(estadoCeu({ clima: 'dia' }).corSol));
});

test('névoa/chuva: sol velado, fog curto, cobertura alta', () => {
  // Referência de sol alto explícita: padrão dia agora é 16h30.
  const dia = estadoCeu({ clima: 'dia', hora: 13.5 });
  for (const clima of ['nevoa', 'chuva']) {
    const e = estadoCeu({ clima });
    assert.ok(e.intensidadeSol < dia.intensidadeSol * 0.5, clima);
    assert.ok(e.fogFar < dia.fogFar, clima);
    assert.ok(e.coberturaNuvem > 0.8, clima);
    assert.ok(e.turbidity > dia.turbidity, clima);
  }
});

test('todos os climas validam e são determinísticos', () => {
  for (const clima of CLIMAS_CEU) {
    const a = estadoCeu({ clima });
    const b = estadoCeu({ clima });
    assert.deepEqual(a, b);
    assert.equal(validarEstadoCeu(a).ok, true, `${clima}: ${validarEstadoCeu(a).erros}`);
  }
});

test('hora explícita vence preset; dia às 17h30 também doura', () => {
  const e = estadoCeu({ clima: 'dia', hora: 17.5, diaDoAno: 351 });
  perto(e.elevacaoDeg, 5.3, 1.5, 'elevacao 17h30 dez');
  assert.ok(e.fatorDourado > 0.5);
  perto(e.azimuteDeg, 247, 4, 'azimute 17h30 (viewpoint do aceite)');
});

test('noite: sol apagado, sem NaN, estado válido', () => {
  const noite = estadoCeu({ clima: 'dia', hora: 0 });
  assert.ok(noite.elevacaoDeg < -20);
  assert.equal(noite.intensidadeSol, 0);
  assert.equal(validarEstadoCeu(noite).ok, true);
});

test('entrada inválida cai no padrão declarado, nunca inventa', () => {
  assert.equal(normalizarClima('granizo'), 'dia');
  assert.equal(estadoCeu({ clima: 'granizo' }).clima, 'dia');
  assert.equal(estadoCeu({ hora: Number.NaN }).hora, PRESETS_CLIMA_CEU.dia.horaPadrao);
  // Hora NaN em clima com preset próprio: cai na hora DO PRESET,
  // não nas 13h30 do posicaoSolar (crepúsculo virava meio-dia).
  assert.equal(estadoCeu({ clima: 'crepusculo', hora: Number.NaN }).hora,
    PRESETS_CLIMA_CEU.crepusculo.horaPadrao);
  assert.equal(estadoCeu({ clima: 'nevoa', hora: Infinity }).hora,
    PRESETS_CLIMA_CEU.nevoa.horaPadrao);
  perto(estadoCeu({ hora: 25.5 }).hora, 1.5, 1e-9, 'hora da volta');
  // Getter hostil nas opções derrubava posicaoSolar/estadoCeu na
  // desestruturação, apagando os campos sãos ao lado: campo
  // ilegível vale o padrão declarado dele, o são segue valendo.
  const hostil = (campo, extra = {}) => Object.defineProperty(
    { ...extra }, campo, { get() { throw new Error('hostil'); } });
  assert.equal(posicaoSolar(hostil('hora', { diaDoAno: 172 })).diaDoAno, 172);
  assert.equal(posicaoSolar(hostil('hora', { diaDoAno: 172 })).hora,
    HORA_PADRAO_JOGAVEL);
  assert.equal(posicaoSolar(hostil('latitudeDeg', { hora: 8 })).hora, 8);
  assert.equal(estadoCeu(hostil('clima', { hora: 12 })).clima, 'dia');
  assert.equal(estadoCeu(hostil('clima', { hora: 12 })).hora, 12);
  assert.equal(estadoCeu(hostil('hora', { clima: 'chuva' })).clima, 'chuva');
  assert.equal(estadoCeu(hostil('hora', { clima: 'chuva' })).hora,
    PRESETS_CLIMA_CEU.chuva.horaPadrao);
  // Getter mutante é lido uma única vez (a fotografia vale).
  let leituras = 0;
  const mutante = Object.defineProperty({}, 'hora',
    { get() { leituras += 1; return leituras === 1 ? 8 : 20; } });
  assert.equal(posicaoSolar(mutante).hora, 8);
  assert.equal(leituras, 1);
  // Mesma régua nos demais núcleos do céu: getter hostil nas
  // opções de ciclo/ruído/horários/calibração lançava na
  // desestruturação; campo ilegível vale o padrão dele e o são
  // ao lado segue valendo.
  assert.equal(criarCicloDia(hostil('horaInicial', { clima: 'chuva' })).clima,
    'chuva');
  assert.equal(criarCicloDia(hostil('horaInicial', { clima: 'chuva' })).hora,
    PRESETS_CLIMA_CEU.dia.horaPadrao);
  const cicloHostil = hostil('hora', { clima: 'chuva', velocidade: 2 });
  const atualizado = atualizarCicloDia(cicloHostil, hostil('clima', { hora: 8 }));
  assert.equal(atualizado.hora, 8);
  assert.equal(atualizado.clima, 'chuva');
  assert.equal(atualizado.velocidade, 2);
  assert.equal(gerarRuidoNuvem(hostil('tamanho', { oitavas: 2 })).oitavas, 2);
  assert.equal(gerarRuidoNuvem(hostil('tamanho', { oitavas: 2 })).tamanho, 256);
  assert.equal(fbmTileavel(0.1, 0.2, hostil('oitavas', { periodo: 4 })),
    fbmTileavel(0.1, 0.2, { periodo: 4 }));
  assert.equal(horariosSolares(hostil('diaDoAno')).diaDoAno, 351);
  assert.equal(
    calibracaoToneMapping(estadoCeu(), hostil('curva', { iblAtivo: true })).curva,
    'aces');
  assert.equal(
    calibracaoToneMapping(estadoCeu(), hostil('curva', { iblAtivo: true })).iblAtivo,
    true);
  assert.equal(calibracaoIluminacao(estadoCeu(), hostil('iblAtivo')).iblAtivo,
    false);
  assert.equal(validarEstadoCeu(null).ok, false);
  assert.equal(validarEstadoCeu({ ...estadoCeu(), direcaoSol: [2, 0, 0] }).ok, false);
  // Array esparso: every() pula buraco e o estado só de buracos
  // passava no gate (sol/vento undefined no adaptador).
  const sao = estadoCeu();
  assert.equal(validarEstadoCeu({ ...sao, direcaoSol: new Array(3) }).ok, false);
  assert.equal(validarEstadoCeu({
    ...sao, direcaoSol: [sao.direcaoSol[0], , sao.direcaoSol[2]],
  }).ok, false);
  assert.equal(validarEstadoCeu({ ...sao, ventoNuvem: new Array(2) }).ok, false);
  assert.equal(validarEstadoCeu(sao).ok, true);
  // Getter hostil no estado/índice lançava o boom cru do gate em
  // vez de reprovar nomeado (aplicarEstado/resolverCeu consomem sem
  // try); campo ilegível reprova só no nome dele, são ao lado fica.
  assert.deepEqual(validarEstadoCeu(hostil('clima', sao)).erros, ['clima']);
  assert.deepEqual(validarEstadoCeu(hostil('corSol', sao)).erros, ['corSol']);
  const dirHostil = [...sao.direcaoSol];
  Object.defineProperty(dirHostil, '1',
    { get() { throw new Error('hostil'); } });
  assert.deepEqual(validarEstadoCeu({ ...sao, direcaoSol: dirHostil }).erros,
    ['direcaoSol [x,y,z]']);
  const ventoHostil = [...sao.ventoNuvem];
  Object.defineProperty(ventoHostil, '0',
    { get() { throw new Error('hostil'); } });
  assert.deepEqual(validarEstadoCeu({ ...sao, ventoNuvem: ventoHostil }).erros,
    ['ventoNuvem [x,z]']);
  const revogado = Proxy.revocable({}, {});
  revogado.revoke();
  assert.equal(validarEstadoCeu(revogado.proxy).ok, false);
  // Getter mutante lido uma única vez: alternar coerente/incoerente
  // aprovava estado que se contradiz (elevacaoDeg era lido 6x).
  let leiturasElevacao = 0;
  const mutanteElevacao = Object.defineProperty({ ...sao }, 'elevacaoDeg', {
    get() {
      leiturasElevacao += 1;
      return leiturasElevacao === 1 ? sao.elevacaoDeg : -60;
    },
  });
  assert.equal(validarEstadoCeu(mutanteElevacao).ok, true);
  assert.equal(leiturasElevacao, 1);
  // A fotografia conferida volta no resultado: consumidor que
  // relia o objeto cru gravava a segunda leitura do mutante.
  let leiturasTurbidity = 0;
  const mutanteTurbidity = Object.defineProperty({ ...sao }, 'turbidity', {
    get() {
      leiturasTurbidity += 1;
      return leiturasTurbidity === 1 ? sao.turbidity : Number.NaN;
    },
  });
  const validacao = validarEstadoCeu(mutanteTurbidity);
  assert.equal(validacao.ok, true);
  assert.equal(validacao.estado.turbidity, sao.turbidity);
  assert.deepEqual(validacao.estado.direcaoSol, sao.direcaoSol);
  assert.equal(leiturasTurbidity, 1);
});

test('mesclar estados: extremos exatos, meio coerente e válido', () => {
  const dia = estadoCeu({ clima: 'dia' });
  const chuva = estadoCeu({ clima: 'chuva' });
  assert.deepEqual(mesclarEstadosCeu(dia, chuva, 0).direcaoSol, dia.direcaoSol);
  assert.deepEqual(mesclarEstadosCeu(dia, chuva, 1).direcaoSol, chuva.direcaoSol);
  const meio = mesclarEstadosCeu(dia, estadoCeu({ clima: 'crepusculo' }), 0.5);
  perto(Math.hypot(...meio.direcaoSol), 1, 1e-9, 'meio unitario');
  assert.equal(validarEstadoCeu(meio).ok, true, validarEstadoCeu(meio).erros.join(','));
  assert.ok(meio.elevacaoDeg < dia.elevacaoDeg);
  assert.ok(meio.coberturaNuvem > dia.coberturaNuvem);
  // Extremo/meio quebrado reprova nomeado pela régua SSOT em vez de
  // TypeError opaco ou estado inválido silencioso (NaN/coagido);
  // extremo não usado não bloqueia (t=0 ignora b, t=1 ignora a).
  assert.throws(() => mesclarEstadosCeu(null, chuva, 0),
    /mesclarEstadosCeu: estado a invalido/);
  assert.throws(() => mesclarEstadosCeu(dia, null, 1),
    /mesclarEstadosCeu: estado b invalido/);
  assert.throws(() => mesclarEstadosCeu(dia,
    { ...chuva, direcaoSol: new Array(3) }, 0.5),
  /estado b invalido \(direcaoSol/);
  assert.throws(() => mesclarEstadosCeu(dia,
    { ...chuva, ventoNuvem: new Array(2) }, 0.5), /ventoNuvem/);
  assert.throws(() => mesclarEstadosCeu(dia,
    { ...chuva, exposicao: Number.NaN }, 0.5), /exposicao/);
  assert.throws(() => mesclarEstadosCeu(
    { ...dia, corSol: 'red' }, chuva, 0.5), /corSol/);
  const hostil = Object.defineProperty({ ...dia }, 'direcaoSol',
    { get() { throw new Error('getter'); } });
  // Campo ilegível reprova no nome dele (fotografia protegida do
  // gate), não mais no genérico ilegivel.
  assert.throws(() => mesclarEstadosCeu(hostil, chuva, 0.5),
    /estado a invalido \(direcaoSol \[x,y,z\]\)/);
  assert.equal(mesclarEstadosCeu(dia, null, 0).clima, dia.clima);
  assert.equal(mesclarEstadosCeu(null, chuva, 1).clima, chuva.clima);
  assert.equal(validarEstadoCeu(mesclarEstadosCeu(dia, chuva, 0.5)).ok, true);
  // t infinito satura no extremo (não volta p/ o estado A).
  assert.equal(mesclarEstadosCeu(dia, chuva, Infinity).clima, 'chuva');
  assert.equal(mesclarEstadosCeu(dia, chuva, -Infinity).clima, 'dia');
});

test('misturarCorHex: extremos e meio', () => {
  assert.equal(misturarCorHex(0x000000, 0xffffff, 0), 0x000000);
  assert.equal(misturarCorHex(0x000000, 0xffffff, 1), 0xffffff);
  assert.equal(misturarCorHex(0x000000, 0xffffff, 0.5), 0x808080);
  // Extremo fora do contrato (BigInt/Symbol lançavam, string era
  // coagida, absurdo truncado) vale preto declarado, sem lançar.
  assert.equal(misturarCorHex(0xff0000n, 0x0000ff, 0.5), 0x000080);
  assert.equal(misturarCorHex(Symbol('cor'), 0xffffff, 1), 0xffffff);
  assert.equal(misturarCorHex('16711680', 0x000000, 0), 0x000000);
  assert.equal(misturarCorHex(0x1ff0000, -1, 0), 0x000000);
  // t infinito satura; texto segue sem coerção.
  assert.equal(misturarCorHex(0x000000, 0xffffff, Infinity), 0xffffff);
  assert.equal(misturarCorHex(0x000000, 0xffffff, -Infinity), 0x000000);
  assert.equal(misturarCorHex(0x000000, 0xffffff, '1'), 0x000000);
});

test('IBL item 3: hemi residual cai, sol ganha contraste, exposicao desce', () => {
  for (const clima of CLIMAS_CEU) {
    const e = estadoCeu({ clima });
    assert.ok(e.intensidadeIBL > 0, clima);
    assert.ok(e.intensidadeHemiComIBL < e.intensidadeHemi, `${clima} hemi residual`);
    assert.ok(e.intensidadeSolComIBL >= e.intensidadeSol, `${clima} sol contraste`);
    assert.ok(e.exposicaoComIBL < e.exposicao, `${clima} exposicao`);
    assert.equal(validarEstadoCeu(e).ok, true, clima);
  }
  // Calibração de sol alto: referência explícita 13h30 (padrão é 16h30).
  const dia = estadoCeu({ clima: 'dia', hora: 13.5 });
  perto(dia.intensidadeHemiComIBL, 0.75, 0.05, 'hemi dia 2.5 -> residual');
  perto(dia.intensidadeIBL, 0.5, 0.01, 'environmentIntensity dia');
  // Chuva: sol velado nao ganha contraste inventado.
  const chuva = estadoCeu({ clima: 'chuva' });
  perto(chuva.intensidadeSolComIBL, chuva.intensidadeSol, 1e-9, 'sol chuva sem ganho');
  // Crepusculo: IBL menor que dia (fill nao domina o dourado).
  assert.ok(estadoCeu({ clima: 'crepusculo' }).intensidadeIBL < dia.intensidadeIBL);
});

test('calibracaoIluminacao: sem IBL vale item 2, com IBL vale recalibracao', () => {
  const e = estadoCeu({ clima: 'dia' });
  const sem = calibracaoIluminacao(e, { iblAtivo: false });
  assert.equal(sem.intensidadeHemi, e.intensidadeHemi);
  assert.equal(sem.intensidadeIBL, 0);
  assert.equal(sem.exposicao, e.exposicao);
  const com = calibracaoIluminacao(e, { iblAtivo: true });
  assert.equal(com.intensidadeHemi, e.intensidadeHemiComIBL);
  assert.equal(com.intensidadeSol, e.intensidadeSolComIBL);
  assert.equal(com.intensidadeIBL, e.intensidadeIBL);
  assert.equal(com.exposicao, e.exposicaoComIBL);
  // 'false'/1 coagidos não ligam a recalibração (fronteira estrita,
  // herdada pelo tone mapping): vale a calibração sem IBL.
  for (const coagido of ['false', 1, []]) {
    const c = calibracaoIluminacao(e, { iblAtivo: coagido });
    assert.equal(c.iblAtivo, false);
    assert.equal(c.intensidadeHemi, e.intensidadeHemi);
    assert.equal(c.intensidadeIBL, 0);
    assert.equal(calibracaoToneMapping(e, { iblAtivo: coagido }).exposicao,
      e.exposicao);
  }
  // Estado malformado não lança nem vaza NaN/absurdo p/ luz/exposição:
  // ilegível cai no padrão declarado, finito clampado na faixa do
  // validarEstadoCeu; tone mapping herda (exposição nunca NaN).
  for (const quebrado of [null, 'false', []]) {
    assert.deepEqual(calibracaoIluminacao(quebrado),
      { iblAtivo: false, intensidadeSol: 0, intensidadeHemi: 0, intensidadeIBL: 0, exposicao: 0.75 });
    assert.ok(Number.isFinite(calibracaoToneMapping(quebrado, { curva: 'agx' }).exposicao));
  }
  const absurdo = calibracaoIluminacao(
    { ...e, intensidadeSol: 1e308, intensidadeHemi: -5, exposicao: Number.NaN });
  assert.equal(absurdo.intensidadeSol, 2.8);
  assert.equal(absurdo.intensidadeHemi, 0);
  assert.equal(absurdo.exposicao, 0.75);
  const iblQuebrado = calibracaoIluminacao(
    { ...e, intensidadeSolComIBL: '2', intensidadeHemiComIBL: Number.NaN, intensidadeIBL: -1, exposicaoComIBL: 1e308 },
    { iblAtivo: true });
  assert.deepEqual(iblQuebrado,
    { iblAtivo: true, intensidadeSol: 0, intensidadeHemi: 0, intensidadeIBL: 0, exposicao: 2 });
  // Infinito satura na faixa, como o finito absurdo acima.
  assert.deepEqual(calibracaoIluminacao(
    { ...e, intensidadeSol: Infinity, intensidadeHemi: -Infinity, exposicao: Infinity }),
    { iblAtivo: false, intensidadeSol: 2.8, intensidadeHemi: 0, intensidadeIBL: 0, exposicao: 2 });
  const getter = Object.defineProperty({}, 'intensidadeSol',
    { get() { throw new Error('hostil'); } });
  assert.equal(calibracaoIluminacao(getter).intensidadeSol, 0);
});

test('chaveIBL: estavel no balde, muda com clima/hora de verdade', () => {
  const dia = estadoCeu({ clima: 'dia' });
  assert.equal(chaveIBL(dia), chaveIBL(estadoCeu({ clima: 'dia' })));
  assert.notEqual(chaveIBL(dia), chaveIBL(estadoCeu({ clima: 'chuva' })));
  assert.notEqual(chaveIBL(dia), chaveIBL(estadoCeu({ clima: 'dia', hora: 17.5 })));
  // Poucos min de ciclo nao regeneram PMREM (balde ~2 graus elevacao).
  assert.equal(
    chaveIBL(estadoCeu({ clima: 'dia', hora: 13.5 })),
    chaveIBL(estadoCeu({ clima: 'dia', hora: 13.5 + 2 / 60 })));
  assert.equal(chaveIBL(null), 'sem-estado');
  // Estado quebrado não ganha a chave do são nem lança: clima
  // coagido colidia com o dia real, NaN caía no balde 0 e
  // null-proto/getter hostil derrubava o gerarIBL.
  for (const quebrado of [
    { ...dia, clima: { toString: () => 'dia' } },
    { ...dia, clima: Object.create(null) },
    { ...dia, elevacaoDeg: Number.NaN },
    'dia',
    [],
    Object.defineProperty({ ...dia }, 'clima',
      { get() { throw new Error('hostil'); } }),
  ]) {
    assert.equal(chaveIBL(quebrado), 'estado-invalido');
  }
  assert.notEqual(chaveIBL(dia), 'estado-invalido');
});

test('mesclar carrega calibracao IBL; validar reprova hemi somado', () => {
  const meio = mesclarEstadosCeu(
    estadoCeu({ clima: 'dia' }), estadoCeu({ clima: 'chuva' }), 0.5);
  assert.equal(validarEstadoCeu(meio).ok, true, validarEstadoCeu(meio).erros.join(','));
  assert.ok(meio.intensidadeHemiComIBL < meio.intensidadeHemi);
  const lavado = { ...estadoCeu(), intensidadeHemiComIBL: 99 };
  assert.equal(validarEstadoCeu(lavado).ok, false);
});


test('fog direcional (item 4): quente p/ o sol, frio no oposto, forca por clima', () => {
  const calor = (hex) => ((hex >> 16) & 0xff) - (hex & 0xff); // R-B
  for (const clima of CLIMAS_CEU) {
    const e = estadoCeu({ clima });
    assert.ok(calor(e.corFogQuente) > calor(e.corFogFria), clima);
    assert.ok(e.forcaFogDirecional >= 0 && e.forcaFogDirecional <= 1, clima);
  }
  // Dourado manda; meio-dia sutil; sol velado quase sem direcional.
  assert.ok(estadoCeu({ clima: 'crepusculo' }).forcaFogDirecional > 0.5);
  assert.ok(estadoCeu({ clima: 'dia', hora: 13.5 }).forcaFogDirecional < 0.3);
  assert.ok(estadoCeu({ clima: 'chuva' }).forcaFogDirecional
    < estadoCeu({ clima: 'dia' }).forcaFogDirecional);
  assert.ok(estadoCeu({ clima: 'nevoa' }).forcaFogDirecional < 0.2);
  // Dia as 17h30 tambem esquenta (elevacao, nao nome do clima).
  assert.ok(estadoCeu({ clima: 'dia', hora: 17.5 }).forcaFogDirecional > 0.5);
  // Noite: direcional apaga.
  assert.ok(estadoCeu({ clima: 'dia', hora: 0 }).forcaFogDirecional < 0.1);
});

test('nuvens (item 5): deck por clima, limiar/opacidade/silver coerentes', () => {
  const dia = estadoCeu({ clima: 'dia' });
  const chuva = estadoCeu({ clima: 'chuva' });
  const nevoa = estadoCeu({ clima: 'nevoa' });
  const crep = estadoCeu({ clima: 'crepusculo' });
  // Cobertura maior = limiar menor = mais ceu coberto.
  assert.ok(chuva.limiarNuvem < nevoa.limiarNuvem);
  assert.ok(nevoa.limiarNuvem < dia.limiarNuvem);
  assert.ok(chuva.opacidadeNuvem > 0.9, 'deck fechado da chuva');
  assert.ok(nevoa.opacidadeNuvem < dia.opacidadeNuvem, 'nevoa difusa');
  // Silver lining: dourado descoberto >> chuva velada.
  assert.ok(crep.forcaSilverLining > 0.7);
  assert.ok(chuva.forcaSilverLining < 0.15);
  // Vento da chuva mais rapido que o do dia; noite abaixa opacidade.
  assert.ok(Math.hypot(...chuva.ventoNuvem) > Math.hypot(...dia.ventoNuvem));
  assert.ok(estadoCeu({ clima: 'dia', hora: 0 }).opacidadeNuvem < dia.opacidadeNuvem);
  // Sombra mais escura que a clara em todo clima.
  const lum = (hex) => ((hex >> 16) & 0xff) + ((hex >> 8) & 0xff) + (hex & 0xff);
  for (const clima of CLIMAS_CEU) {
    const e = estadoCeu({ clima });
    assert.ok(lum(e.corNuvemSombra) < lum(e.corNuvemClara), clima);
  }
});

test('mesclar carrega fog direcional e nuvens; validar reprova fora da faixa', () => {
  const meio = mesclarEstadosCeu(
    estadoCeu({ clima: 'dia' }), estadoCeu({ clima: 'chuva' }), 0.5);
  assert.equal(validarEstadoCeu(meio).ok, true, validarEstadoCeu(meio).erros.join(','));
  assert.ok(meio.limiarNuvem < estadoCeu({ clima: 'dia' }).limiarNuvem);
  assert.ok(meio.ventoNuvem[0] > estadoCeu({ clima: 'dia' }).ventoNuvem[0]);
  assert.equal(validarEstadoCeu({ ...estadoCeu(), forcaFogDirecional: 2 }).ok, false);
  assert.equal(validarEstadoCeu({ ...estadoCeu(), ventoNuvem: [9, 0] }).ok, false);
  // Fog absurdo mas far>near passava no gate e o adaptador gravava
  // na cena: teto de sanidade reprova nomeado, preset segue válido.
  assert.equal(validarEstadoCeu({ ...estadoCeu(), fogFar: 1e308 }).ok, false);
  assert.equal(validarEstadoCeu({ ...estadoCeu(), fogNear: 1e307, fogFar: 1e308 }).ok, false);
  // horaSolar/diaDoAno sem gate e fase contradizendo a elevação
  // passavam como estado válido (relógio impossível, 'noite' ao
  // meio-dia): reprova nomeado, preset segue válido.
  assert.ok(validarEstadoCeu({ ...estadoCeu(), horaSolar: Number.NaN })
    .erros.some((e) => e.startsWith('horaSolar')));
  assert.equal(validarEstadoCeu({ ...estadoCeu(), diaDoAno: 1e308 }).ok, false);
  assert.ok(validarEstadoCeu({ ...estadoCeu(), fase: 'noite' })
    .erros.includes('fase x elevacao'));
  assert.equal(validarEstadoCeu(estadoCeu()).ok, true);
  // Extremos nao compartilham array mutavel com o estado de origem.
  const dia = estadoCeu({ clima: 'dia' });
  const copia = mesclarEstadosCeu(dia, estadoCeu({ clima: 'chuva' }), 0);
  copia.ventoNuvem[0] = 99;
  assert.notEqual(dia.ventoNuvem[0], 99);
});

test('ruido de nuvem: tileavel exato, deterministico, distribuicao sã', () => {
  assert.equal(ruidoValorTileavel(1.3, 2.7, 4, 5), ruidoValorTileavel(5.3, 6.7, 4, 5));
  assert.equal(fbmTileavel(0.5, 0.5), fbmTileavel(4.5, 4.5));
  const a = gerarRuidoNuvem({ tamanho: 64 });
  const b = gerarRuidoNuvem({ tamanho: 64 });
  assert.equal(a.tamanho, 64);
  assert.deepEqual(a.dados, b.dados, 'mesma semente, mesma textura');
  assert.notDeepEqual(a.dados, gerarRuidoNuvem({ tamanho: 64, semente: 8 }).dados);
  // Tamanho normalizado p/ potencia de 2.
  assert.equal(gerarRuidoNuvem({ tamanho: 100 }).tamanho, 128);
  // Canal R: media/perfis compativeis com o limiar do nucleo
  // (dia limiar ~0,49 = cumulus esparso; chuva 0,22 = deck).
  const rs = [];
  for (let i = 0; i < a.dados.length; i += 4) rs.push(a.dados[i] / 255);
  const media = rs.reduce((soma, v) => soma + v, 0) / rs.length;
  assert.ok(media > 0.35 && media < 0.55, `media R ${media}`);
  const fracaoAcima = (limiar) => rs.filter((v) => v > limiar).length / rs.length;
  assert.ok(fracaoAcima(estadoCeu({ clima: 'dia' }).limiarNuvem) < 0.45, 'dia esparso');
  assert.ok(fracaoAcima(estadoCeu({ clima: 'chuva' }).limiarNuvem) > 0.9, 'chuva deck');
});

test('exposicao por elevacao (item 7): meio-dia=base, pico no crepusculo, sem salto', () => {
  // Sem regressao da calibracao itens 2/3 com sol alto.
  assert.equal(deltaExposicaoPorElevacao(60), 0);
  assert.equal(deltaExposicaoPorElevacao(35), 0);
  perto(estadoCeu({ clima: 'dia', hora: 13.5 }).exposicao,
    PRESETS_CLIMA_CEU.dia.exposicaoBase, 1e-9, 'dia 13h30 exposicao base');
  // Sobe monotonicamente de 35 graus ate o crepusculo civil (-6).
  let anterior = -Infinity;
  for (let el = 35; el >= -6; el -= 1) {
    const delta = deltaExposicaoPorElevacao(el);
    assert.ok(delta >= anterior, `el=${el} delta=${delta}`);
    anterior = delta;
  }
  perto(deltaExposicaoPorElevacao(-6), 0.22, 1e-9, 'pico crepusculo civil');
  // Noite funda relaxa (lampadas, nao ceu) sem voltar ao meio-dia.
  assert.ok(deltaExposicaoPorElevacao(-25) < deltaExposicaoPorElevacao(-6));
  assert.ok(deltaExposicaoPorElevacao(-25) > 0);
  // Continua: passo de 0,1 grau nunca salta (hora avancando nao pisca).
  for (let el = 40; el >= -30; el -= 0.1) {
    assert.ok(Math.abs(deltaExposicaoPorElevacao(el)
      - deltaExposicaoPorElevacao(el - 0.1)) < 0.005, `salto el=${el}`);
  }
  assert.equal(exposicaoPorElevacao(Number.NaN, 0.75), 0.75);
  // Elevação/base infinitas saturam (não viram meio-dia/padrão).
  perto(deltaExposicaoPorElevacao(-Infinity), 0.08, 1e-9, 'delta noite infinita');
  assert.equal(deltaExposicaoPorElevacao(Infinity), 0);
  assert.equal(exposicaoPorElevacao(60, Infinity), 2);
  assert.equal(exposicaoPorElevacao(60, -Infinity), 0.2);
  // Entardecer do ciclo expoe mais que o meio-dia; noite entre os dois.
  const meioDia = estadoCeuDoCiclo(criarCicloDia({ horaInicial: 13.5 }));
  const entardecer = estadoCeuDoCiclo(criarCicloDia({ horaInicial: 17.9 }));
  const noite = estadoCeuDoCiclo(criarCicloDia({ horaInicial: 0 }));
  assert.ok(entardecer.exposicao > meioDia.exposicao + 0.2);
  assert.ok(noite.exposicao > meioDia.exposicao);
  assert.ok(noite.exposicao < entardecer.exposicao);
});

test('fase do dia vem da elevacao, nao do nome do clima', () => {
  assert.equal(faseDoDia(60, 13.5), 'dia');
  assert.equal(faseDoDia(5, 17.5), 'entardecer');
  assert.equal(faseDoDia(5, 6), 'amanhecer');
  assert.equal(faseDoDia(-3, 18.2), 'crepusculo');
  assert.equal(faseDoDia(-20, 0), 'noite');
  assert.equal(faseDoDia(-Infinity, 0), 'noite');
  assert.equal(faseDoDia(Infinity, 12), 'dia');
  assert.equal(faseDoDia(Number.NaN, 12), 'dia');
  assert.equal(estadoCeu({ clima: 'dia', hora: 17.5 }).fase, 'entardecer');
  assert.equal(estadoCeu({ clima: 'chuva', hora: 0 }).fase, 'noite');
  // Mistura recalcula a fase da elevacao misturada.
  const meio = mesclarEstadosCeu(
    estadoCeu({ clima: 'dia', hora: 13.5 }),
    estadoCeu({ clima: 'dia', hora: 19 }), 0.9);
  assert.equal(meio.fase, faseDoDia(meio.elevacaoDeg, meio.hora));
  assert.equal(validarEstadoCeu({ ...estadoCeu(), fase: 'madrugada' }).ok, false);
});

test('horarios solares: por do sol 17h-18h sobre a Baia, dez e jun', () => {
  const dez = horariosSolares({ diaDoAno: 351 });
  assert.ok(dez.porDoSol > 17.7 && dez.porDoSol < 18.1, `por dez ${dez.porDoSol}`);
  perto(dez.azimutePorDoSolDeg, 246, 4, 'azimute por dez');
  assert.ok(dez.nascerDoSol > 5 && dez.nascerDoSol < 5.4, `nascer dez ${dez.nascerDoSol}`);
  perto(dez.meioDiaSolar, 11.5, 0.3, 'meio-dia solar dez');
  assert.ok(dez.elevacaoMaximaDeg > 75);
  const jun = horariosSolares({ diaDoAno: 172 });
  perto(jun.azimutePorDoSolDeg, 294, 4, 'azimute por jun');
  assert.ok(jun.elevacaoMaximaDeg < dez.elevacaoMaximaDeg);
  assert.equal(formatarHora(dez.porDoSol), '17:53');
  assert.equal(formatarHora(17.5), '17:30');
  assert.equal(formatarHora(24), '00:00');
  assert.equal(formatarHora(-1), '23:00');
});

test('ciclo do dia: relogio avanca, pausa, velocidade e virada de dia', () => {
  const ciclo = criarCicloDia();
  perto(ciclo.hora, HORA_PADRAO_JOGAVEL, 0, 'ciclo nasce 16h30');
  assert.equal(ciclo.duracaoDiaSegundos, 1200);
  // 60 s reais = 1,2 h de jogo no padrao 24h/20min.
  perto(avancarCicloDia(ciclo, 60).ciclo.hora, 17.7, 1e-9, '60s reais');
  // Pausa e dt invalido sao no-op declarado, nunca NaN.
  assert.equal(avancarCicloDia(atualizarCicloDia(ciclo, { velocidade: 0 }), 60).ciclo.hora, HORA_PADRAO_JOGAVEL);
  assert.deepEqual(avancarCicloDia(ciclo, Number.NaN).eventos, []);
  assert.equal(avancarCicloDia(ciclo, -5).ciclo.hora, HORA_PADRAO_JOGAVEL);
  // Velocidade multiplica; duracao menor acelera o dia inteiro.
  perto(avancarCicloDia(atualizarCicloDia(ciclo, { velocidade: 4 }), 60).ciclo.hora,
    21.3, 1e-9, 'velocidade 4x');
  perto(avancarCicloDia(criarCicloDia({ duracaoDiaSegundos: 600 }), 60).ciclo.hora,
    18.9, 1e-9, 'dia de 10 min');
  // Virada: hora da volta, dia do ano anda (365 -> 1), evento unico.
  const virada = avancarCicloDia(criarCicloDia({ horaInicial: 23.9, diaDoAno: 365 }), 30);
  perto(virada.ciclo.hora, 0.5, 1e-9, 'hora apos virada');
  assert.equal(virada.ciclo.diaDoAno, 1);
  assert.deepEqual(virada.eventos, ['novo-dia']);
  // Entrada invalida cai no padrao declarado.
  assert.equal(criarCicloDia({ clima: 'crepusculo' }).clima, 'dia',
    'crepusculo e fase, nao clima base do ciclo');
  assert.equal(criarCicloDia({ duracaoDiaSegundos: 1 }).duracaoDiaSegundos, 60);
  assert.equal(criarCicloDia({ velocidade: 999 }).velocidade, 64);
  // Infinito satura nos tetos do ciclo, não volta ao padrão.
  assert.equal(criarCicloDia({ velocidade: Infinity }).velocidade, 64);
  assert.equal(criarCicloDia({ duracaoDiaSegundos: -Infinity }).duracaoDiaSegundos, 60);
  assert.equal(criarCicloDia({ diaDoAno: Infinity }).diaDoAno, 365);
  assert.equal(criarCicloDia({ diaDoAno: -Infinity }).diaDoAno, 1);
  // Ajuste inválido legível mantém o vigente (como a hora e o campo
  // ilegível): não reseta chuva p/ dia, não despausa, não volta
  // dia/duração ao padrão global. Válido ao lado segue aplicando.
  const vigente = criarCicloDia({
    clima: 'chuva', velocidade: 0, diaDoAno: 172,
    duracaoDiaSegundos: 600, horaInicial: 8,
  });
  assert.deepEqual(atualizarCicloDia(vigente, {
    clima: 'crepusculo', velocidade: 'x',
    diaDoAno: Number.NaN, duracaoDiaSegundos: 'x', hora: 'x',
  }), vigente);
  const ajustado = atualizarCicloDia(vigente, {
    clima: 'nevoa', velocidade: 2, diaDoAno: 100, duracaoDiaSegundos: 900,
  });
  assert.equal(ajustado.clima, 'nevoa');
  assert.equal(ajustado.velocidade, 2);
  assert.equal(ajustado.diaDoAno, 100);
  assert.equal(ajustado.duracaoDiaSegundos, 900);
  // dt finito absurdo transbordava p/ Infinity e o ciclo nascia
  // com hora/diaDoAno NaN; reduzido modulo o periodo, segue finito.
  const absurdo = avancarCicloDia(
    criarCicloDia({ velocidade: 64, duracaoDiaSegundos: 60 }), 1e308);
  assert.ok(Number.isFinite(absurdo.ciclo.hora), 'hora finita com dt absurdo');
  assert.ok(absurdo.ciclo.hora >= 0 && absurdo.ciclo.hora < 24);
  assert.ok(absurdo.ciclo.diaDoAno >= 1 && absurdo.ciclo.diaDoAno <= 365);
  assert.deepEqual(absurdo.eventos, ['novo-dia']);
  // Salto grande finito mantem a aritmetica modulo exata.
  const salto = avancarCicloDia(ciclo, 1e15);
  perto(salto.ciclo.hora, 0.5, 1e-9, 'salto 1e15 hora');
  assert.equal(salto.ciclo.diaDoAno, 290);
});

test('posicaoSolar: coordenada/fuso fora do dominio cai em Salvador', () => {
  const padrao = posicaoSolar({});
  for (const entrada of [
    { latitudeDeg: Number.NaN }, { latitudeDeg: 1e308 },
    { longitudeDeg: Infinity }, { longitudeDeg: -999 },
    { fusoHoras: Number.NaN }, { fusoHoras: 1e308 },
  ]) {
    const sol = posicaoSolar(entrada);
    assert.ok(Number.isFinite(sol.elevacaoDeg), JSON.stringify(entrada));
    assert.ok(sol.direcaoSol.every(Number.isFinite));
    perto(sol.elevacaoDeg, padrao.elevacaoDeg, 1e-12, 'fallback Salvador');
  }
  // Coordenada valida continua valendo (nao e o fallback).
  assert.notEqual(posicaoSolar({ latitudeDeg: -23.5 }).elevacaoDeg,
    padrao.elevacaoDeg);
});

test('ciclo emite eventos de por/nascer do sol e noite', () => {
  // 17h48 + 0,3 h cruza o por do sol de dezembro (17h53).
  const por = avancarCicloDia(criarCicloDia({ horaInicial: 17.8 }), 15);
  assert.deepEqual(por.eventos, ['por-do-sol']);
  // Tarde longa cruza por do sol e inicio da noite, nessa ordem.
  const noite = avancarCicloDia(criarCicloDia({ horaInicial: 17.8 }), 60);
  assert.deepEqual(noite.eventos, ['por-do-sol', 'inicio-noite']);
  // Madrugada longa: fim da noite antes do nascer.
  const manha = avancarCicloDia(criarCicloDia({ horaInicial: 4.4 }), 60);
  assert.deepEqual(manha.eventos, ['fim-noite', 'nascer-do-sol']);
  // Meio-dia nao emite nada.
  assert.deepEqual(avancarCicloDia(criarCicloDia(), 60).eventos, []);
});

test('presets interpolados: meio-dia=dia puro, entardecer mistura crepusculo', () => {
  const meioDia = estadoCeuDoCiclo(criarCicloDia({ horaInicial: 13.5 }));
  assert.deepEqual(meioDia, estadoCeu({ clima: 'dia', hora: 13.5 }),
    'sem regressao: peso dourado 0 = estado atual');
  const entardecer = estadoCeuDoCiclo(criarCicloDia({ horaInicial: 17.5 }));
  const diaPuro = estadoCeu({ clima: 'dia', hora: 17.5 });
  const crepPuro = estadoCeu({ clima: 'crepusculo', hora: 17.5 });
  assert.equal(entardecer.clima, 'dia', 'blend nao renomeia o clima base');
  assert.equal(entardecer.fase, 'entardecer');
  for (const chave of ['coberturaNuvem', 'turbidity', 'exposicao']) {
    assert.ok(entardecer[chave] > diaPuro[chave], chave);
    assert.ok(entardecer[chave] <= crepPuro[chave] + 1e-9, chave);
  }
  assert.equal(validarEstadoCeu(entardecer).ok, true);
  // Amanhecer tambem mistura (sol baixo e sol baixo).
  assert.ok(estadoCeuDoCiclo(criarCicloDia({ horaInicial: 5.5 })).turbidity
    > estadoCeu({ clima: 'dia', hora: 5.5 }).turbidity);
  // Chuva/nevoa nao misturam: sol velado, preset manda na hora toda.
  assert.deepEqual(
    estadoCeuDoCiclo(criarCicloDia({ horaInicial: 17.5, clima: 'chuva' })),
    estadoCeu({ clima: 'chuva', hora: 17.5 }));
  // Continuidade jogavel: minuto a minuto das 16h as 19h, sem salto
  // de exposicao nem de elevacao (transicao continua do aceite §4).
  let ciclo = criarCicloDia({ horaInicial: 16 });
  let anterior = estadoCeuDoCiclo(ciclo);
  for (let minuto = 0; minuto < 180; minuto++) {
    ciclo = avancarCicloDia(ciclo, 1200 / (24 * 60)).ciclo; // 1 min de jogo
    const estado = estadoCeuDoCiclo(ciclo);
    assert.ok(Math.abs(estado.exposicao - anterior.exposicao) < 0.01,
      `salto exposicao ${formatarHora(ciclo.hora)}`);
    assert.equal(validarEstadoCeu(estado).ok, true);
    anterior = estado;
  }
  perto(ciclo.hora, 19, 1e-6, 'tres horas de jogo');
  assert.equal(anterior.fase, 'noite');
});

test('resumo do ciclo p/ HUD/gate e A/B ACES x AgX x Neutro', () => {
  const resumo = resumoCicloDia(criarCicloDia({ horaInicial: 17.5 }));
  assert.equal(resumo.horaFormatada, '17:30');
  assert.equal(resumo.fase, 'entardecer');
  assert.equal(resumo.porDoSolFormatado, '17:53');
  assert.equal(resumo.pausado, false);
  assert.equal(resumoCicloDia(atualizarCicloDia(criarCicloDia(), { velocidade: 0 })).pausado, true);

  const estado = estadoCeu({ clima: 'crepusculo' });
  assert.equal(normalizarCurvaToneMapping('cineon'), 'aces');
  // ACES = padrao sem regressao, com e sem IBL.
  assert.equal(calibracaoToneMapping(estado).exposicao, estado.exposicao);
  assert.equal(calibracaoToneMapping(estado, { iblAtivo: true }).exposicao,
    estado.exposicaoComIBL);
  // AgX/Neutro compensam a curva mais escura (fator candidato A/B).
  const agx = calibracaoToneMapping(estado, { curva: 'agx' });
  const neutro = calibracaoToneMapping(estado, { curva: 'neutro' });
  assert.ok(agx.exposicao > neutro.exposicao);
  assert.ok(neutro.exposicao > estado.exposicao);
  assert.equal(agx.curva, 'agx');
});

test('onda nova: mistura pela meia-noite, ciclo longo e guardas NaN', () => {
  // Mistura noturna passa pela meia-noite, não pelo meio-dia.
  const noite = mesclarEstadosCeu(estadoCeu({ hora: 23.9 }), estadoCeu({ hora: 0.1 }), 0.5);
  perto(noite.hora, 0, 1e-9, 'hora da mistura noturna');
  assert.equal(noite.fase, 'noite');
  // Mistura larga deriva elevação/azimute da direção: válida.
  const larga = mesclarEstadosCeu(estadoCeu({ hora: 8 }), estadoCeu({ hora: 16 }), 0.5);
  assert.equal(validarEstadoCeu(larga).ok, true, validarEstadoCeu(larga).erros.join(','));
  // Validar reprova corCeuHemi NaN e azimute oposto à direção.
  const adulterado = { ...estadoCeu({}), corCeuHemi: Number.NaN };
  assert.equal(validarEstadoCeu(adulterado).ok, false);
  const oposto = estadoCeu({});
  oposto.azimuteDeg = (oposto.azimuteDeg + 180) % 360;
  assert.ok(validarEstadoCeu(oposto).erros.includes('direcao x azimute'));
  // Salto de 14 h cruzando a meia-noite emite a sequência inteira.
  const salto = avancarCicloDia(criarCicloDia({ horaInicial: 16 }), 700);
  assert.deepEqual(salto.eventos,
    ['por-do-sol', 'inicio-noite', 'novo-dia', 'fim-noite', 'nascer-do-sol']);
  // Guardas: NaN não vira cor/textura NaN.
  assert.equal(misturarCorHex(0x102030, 0xffffff, Number.NaN), 0x102030);
  assert.equal(gerarRuidoNuvem({ tamanho: Number.NaN }).tamanho, 256);
  assert.ok(Number.isFinite(fbmTileavel(0.5, 0.5, { oitavas: 0 })));
  assert.ok(Number.isFinite(ruidoValorTileavel(Number.NaN, 0, Number.NaN)));
});

test('onda nova: semente NaN cai no padrão (nuvem não nasce preta)', () => {
  const padrao = gerarRuidoNuvem({ tamanho: 32, semente: 7 });
  const quebrada = gerarRuidoNuvem({ tamanho: 32, semente: Number.NaN });
  assert.deepEqual(quebrada.dados, padrao.dados);
  assert.ok([...quebrada.dados].some((v) => v > 0));
  assert.ok(fbmTileavel(0.2, 0.3, { semente: Number.NaN }) > 0);
});

test('oitavas coagidas caem no padrão (não inventam tier nem lançam)', () => {
  const padrao = gerarRuidoNuvem({ tamanho: 32 });
  for (const oitavas of ['2', true, [3], Object.create(null), Symbol('x')]) {
    const gerado = gerarRuidoNuvem({ tamanho: 32, oitavas });
    assert.equal(gerado.oitavas, 4);
    assert.deepEqual(gerado.dados, padrao.dados);
  }
  assert.equal(gerarRuidoNuvem({ tamanho: 32, oitavas: 2 }).oitavas, 2);
  // Pedido finito abaixo do mínimo satura em 1 (mesma régua do
  // fbmTileavel): 0/0,4 geravam 4 oitavas — o mais barato custando
  // o cheio — enquanto -3 já saturava em 1.
  for (const oitavas of [0, 0.4, -3, -Infinity]) {
    assert.equal(gerarRuidoNuvem({ tamanho: 32, oitavas }).oitavas, 1);
  }
  assert.equal(gerarRuidoNuvem({ tamanho: 32, oitavas: Infinity }).oitavas, 5);
  assert.equal(normalizarTamanhoRuidoNuvem(Infinity), 512);
  assert.equal(normalizarTamanhoRuidoNuvem(-Infinity), 32);
  assert.equal(normalizarTamanhoRuidoNuvem(Number.NaN), 256);
});

test('periodo coagido/hostil do fbm cai no padrão (não lança nem inventa)', () => {
  // periodo era o elo restante: fbm multiplicava o cru antes da
  // régua do ruidoValorTileavel — Symbol/BigInt/valueOf que lança
  // derrubavam a criação, '4'/[4]/true coagiam p/ período que
  // ninguém pediu e 1e308 transbordava p/ Infinity nas oitavas.
  const padrao = fbmTileavel(0.3, 0.7);
  for (const periodo of ['4', true, [4], 4n, Symbol('x'),
    { valueOf() { throw new Error('boom'); } }, Object.create(null)]) {
    assert.equal(fbmTileavel(0.3, 0.7, { periodo }), padrao);
  }
  // Fracionário arredonda uma vez só: tileável no período inteiro.
  assert.equal(fbmTileavel(0.25, 0.75, { periodo: 4.5 }),
    fbmTileavel(5.25, 5.75, { periodo: 4.5 }));
  // Absurdo satura no teto declarado, sem transbordar nas oitavas.
  assert.equal(fbmTileavel(0.25, 0.75, { periodo: 1e308 }),
    fbmTileavel(0.25, 0.75, { periodo: 4096 }));
  assert.equal(fbmTileavel(0.25, 0.75, { periodo: Infinity }),
    fbmTileavel(0.25, 0.75, { periodo: 4096 }));
  assert.equal(fbmTileavel(0.25, 0.75, { oitavas: Infinity }),
    fbmTileavel(0.25, 0.75, { oitavas: 8 }));
  assert.equal(fbmTileavel(0.25, 0.75, { periodo: 4096 }),
    fbmTileavel(4096.25, 4096.75, { periodo: 4096 }));
  // Oitavas dobram além do teto de entrada sem abrir costura.
  assert.equal(fbmTileavel(0.25, 0.75, { periodo: 100, oitavas: 8 }),
    fbmTileavel(100.25, 100.75, { periodo: 100, oitavas: 8 }));
});

test('opções null caem no padrão declarado (não lançam TypeError)', () => {
  // Família save/URL/config: desestruturar null lançava TypeError
  // opaco em toda entrada pública do núcleo; o padrão declarado é
  // a resposta (mesma régua de planoCsm2/configSombra).
  assert.deepEqual(posicaoSolar(null), posicaoSolar());
  assert.deepEqual(estadoCeu(null), estadoCeu());
  assert.equal(fbmTileavel(0.3, 0.7, null), fbmTileavel(0.3, 0.7));
  assert.equal(gerarRuidoNuvem(null).tamanho, 256);
  assert.deepEqual(criarCicloDia(null), criarCicloDia());
  assert.deepEqual(atualizarCicloDia(criarCicloDia(), null), criarCicloDia());
  assert.deepEqual(horariosSolares(null), horariosSolares());
  assert.deepEqual(calibracaoIluminacao(estadoCeu(), null),
    calibracaoIluminacao(estadoCeu()));
  assert.deepEqual(calibracaoToneMapping(estadoCeu(), null),
    calibracaoToneMapping(estadoCeu()));
  assert.deepEqual(posicaoSolar('dia'), posicaoSolar());
});

console.log(`test-ceu-core: ${passed} testes ok`);
