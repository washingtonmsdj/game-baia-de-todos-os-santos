// N2: contrato de restore/reset com ensureReadyAt (fail-closed).
import assert from 'node:assert/strict';
import { criarContratoRestore } from '../src/restoreStreamingCore.mjs';
import { estadoCeu } from '../src/ceu-core.mjs';
import { readFileSync } from 'node:fs';

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// Todos prontos -> ok; padrão C9: só o setor do ponto, sem raio.
const chamadas = [];
const contrato = criarContratoRestore([
  { nome: 'ruas', ensureReadyAt: async (p, o) => chamadas.push(['ruas', p, o]) },
  { nome: 'costa', ensureReadyAt: async (p, o) => chamadas.push(['costa', p, o]) },
  { nome: 'desligado', esperado: false },
]);
let r = await contrato.preparar({ x: 1, y: 2, z: 3 });
ok(r.ok && r.prontos.join() === 'ruas,costa', 'prontos');
ok(chamadas.length === 2 && chamadas.every((c) => c[2].incluirRaioCarga === false),
   'C9: padrão sem raio de carga');
ok(r.optOuts.join() === 'desligado', 'C3: opt-out explícito declarado');
r = await contrato.preparar({ x: 1, z: 3 }, { incluirRaioCarga: true });
ok(chamadas.at(-1)[2].incluirRaioCarga === true, 'raio só opt-in (boot)');

// C3: lista vazia e esperado ausente reprovam nomeados (fail-closed).
r = await criarContratoRestore([]).preparar({ x: 0, z: 0 });
ok(!r.ok && r.motivo === 'sem-controlador', 'C3: lista vazia não é sucesso');
r = await criarContratoRestore([], { permitirSemControladores: true }).preparar({ x: 0, z: 0 });
ok(r.ok && r.semControladores === true, 'C3: opt-out total explícito declarado');
r = await criarContratoRestore([{ nome: 'ruas' }, null]).preparar({ x: 0, z: 0 });
ok(!r.ok && r.motivo === 'sem-controlador' && r.ausentes.includes('ruas'),
   'C3: nomeado sem ensureReadyAt reprova');
r = await criarContratoRestore(
  [{ nome: 'ruas', ensureReadyAt: async () => {} }], { esperados: ['ruas', 'cidade'] },
).preparar({ x: 0, z: 0 });
ok(!r.ok && r.ausentes.join() === 'cidade', 'C3: esperado ausente da lista reprova');

// C3: timeout por controlador com erro nomeado.
r = await criarContratoRestore([
  { nome: 'ruas', ensureReadyAt: () => new Promise(() => {}) },
]).preparar({ x: 0, z: 0 }, { timeoutMs: 20 });
ok(!r.ok && r.falhas[0].erro === 'timeout:ruas:20ms', 'C3: timeout nomeado');

// Um falha -> ok:false declarado, outro ainda foi tentado.
const contrato2 = criarContratoRestore([
  { nome: 'ruas', ensureReadyAt: async () => { throw new Error('setor corrompido'); } },
  { nome: 'costa', ensureReadyAt: async () => {} },
]);
r = await contrato2.preparar([0, 0, 0]);
ok(!r.ok && r.motivo === 'setor-nao-pronto' && r.falhas[0].nome === 'ruas', 'fail-closed');

// Resolver declarando nao-pronto (false/veredito sem true de
// verdade) tambem reprova nomeado: contava como pronto e o
// restore teleportava p/ setor frio. Void/Set de ids (retorno
// real) e {ok:true} seguem prontos.
for (const [retorno, erro] of [
  [false, 'ensureReadyAt-declarou-nao-pronto'],
  [{ ok: false, motivo: 'setor-frio' }, 'setor-frio'],
  [{ ok: 'false' }, 'ensureReadyAt-declarou-nao-pronto'],
  [{ ready: false }, 'ensureReadyAt-declarou-nao-pronto'],
]) {
  r = await criarContratoRestore([
    { nome: 'ruas', ensureReadyAt: async () => retorno },
    { nome: 'costa', ensureReadyAt: async () => new Set(['2_3']) },
  ]).preparar({ x: 0, z: 0 });
  ok(!r.ok && r.motivo === 'setor-nao-pronto'
    && r.falhas.length === 1 && r.falhas[0].nome === 'ruas'
    && r.falhas[0].erro === erro && r.prontos.join() === 'costa',
    'ensureReadyAt declarando nao-pronto reprova nomeado');
}
r = await criarContratoRestore([
  { nome: 'ruas', ensureReadyAt: async () => ({ ok: true }) },
]).preparar({ x: 0, z: 0 });
ok(r.ok && r.prontos.join() === 'ruas', 'veredito ok:true segue pronto');
// Ponta a ponta: destino declarando nao-pronto cai no fallback.
{
  let tentativas = 0;
  r = await criarContratoRestore([
    { nome: 'ruas', ensureReadyAt: async () =>
      (++tentativas === 1 ? false : undefined) },
  ]).prepararComFallback({ x: 9, z: 9 }, { x: 0, z: 0 });
  ok(r.ok && r.usouFallback && r.posicao.x === 0
    && r.destinoFalhou.motivo === 'setor-nao-pronto',
    'fallback apos destino declarar nao-pronto');
}

// Fallback: destino falha, spawn pronto -> usa fallback declarado.
let tentativas = 0;
const contrato3 = criarContratoRestore([
  { nome: 'ruas', ensureReadyAt: async () => { if (++tentativas === 1) throw new Error('x'); } },
]);
r = await contrato3.prepararComFallback({ x: 9, z: 9 }, { x: 0, z: 0 });
ok(r.ok && r.usouFallback && r.posicao.x === 0, 'fallback declarado');

// Posição inválida nunca chama controlador.
r = await contrato.preparar({ x: NaN, z: 0 });
ok(!r.ok && r.motivo === 'posicao-invalida', 'posicao invalida');
// Finita absurda (fora do teto de 50 km da régua única do streaming)
// idem: antes declarava ok chamando os controladores em x=1e308.
{
  let chamouAbsurdo = 0;
  const cAbsurdo = criarContratoRestore([
    { nome: 'ruas', ensureReadyAt: async () => { chamouAbsurdo++; } },
  ]);
  r = await cAbsurdo.preparar({ x: 1e308, z: 0 });
  ok(!r.ok && r.motivo === 'posicao-invalida' && chamouAbsurdo === 0,
     'posição absurda reprova sem chamar controlador');
  r = await cAbsurdo.preparar([0, 0, -1e308]);
  ok(!r.ok && r.motivo === 'posicao-invalida' && chamouAbsurdo === 0,
     'posição absurda em array reprova idem');
  // Getter hostil/mutante: ilegível reprova nomeado sem lançar, e o
  // controlador recebe a fotografia validada, lida uma única vez.
  r = await cAbsurdo.preparar({ get x() { throw new Error('boom'); }, z: 0 });
  ok(!r.ok && r.motivo === 'posicao-invalida' && chamouAbsurdo === 0,
     'posição ilegível reprova sem lançar');
  let leituras = 0; const recebidas = [];
  const cFoto = criarContratoRestore([
    { nome: 'ruas', ensureReadyAt: async (p) => recebidas.push(p) },
  ]);
  r = await cFoto.preparar({ get x() { return leituras++ === 0 ? 10 : 1e308; }, z: 20 });
  ok(r.ok && leituras === 1 && recebidas[0].x === 10 && recebidas[0].z === 20,
     'controlador recebe a posição fotografada validada');
  // Teto exato segue válido.
  r = await cFoto.preparar({ x: 50000, z: -50000 });
  ok(r.ok && recebidas.at(-1).x === 50000, 'teto de 50 km exato segue válido');
}

// N1: runtime da água sem 57 hardcoded e consumindo ceu-core.
const runtime = readFileSync(new URL('../src/agua-nado-barco-runtime.js', import.meta.url), 'utf8');
ok(!/sunElevationDeg:\s*57/.test(runtime), 'sem 57 hardcoded');
ok(runtime.includes("from './ceu-core.mjs'") && runtime.includes('definirCeu'), 'ceu-core fiado');
ok(Number.isFinite(estadoCeu().elevacaoDeg), 'estadoCeu padrao finito');

// N4: morto removido.
assert.throws(() => readFileSync(new URL('../src/som-cidade-core.mjs', import.meta.url)));
n++;


// Opt-out condicional água/barco: cidade dispensável só com prova.
const provaAgua = async () => ({ ok: true, tipo: 'agua', motivo: 'agua-com-profundidade-medida', evidencias: { profundidadeM: 6 } });
const mkContrato = (classificarDestino) => criarContratoRestore([
  { nome: 'cidade', dispensavelEm: ['agua', 'barco'],
    ensureReadyAt: async () => { throw new Error('sem ground-cell'); } },
  { nome: 'costa', ensureReadyAt: async () => {} },
], { esperados: ['cidade'], classificarDestino });
r = await mkContrato(provaAgua).preparar({ x: -300, z: -300 }, { contexto: 'agua' });
ok(r.ok && r.prontos.join() === 'costa', 'água provada dispensa cidade, costa segue exigida');
ok(r.optOutsCondicionais.length === 1 && r.optOutsCondicionais[0].nome === 'cidade'
   && r.destinoProvado.tipo === 'agua', 'dispensa declarada com prova');
r = await mkContrato(null).preparar({ x: -300, z: -300 }, { contexto: 'agua' });
ok(!r.ok && r.motivo === 'destino-agua-nao-provado' && !r.optOutsCondicionais.length,
   'sem classificador não dispensa (fail-closed)');
r = await mkContrato(async () => ({ ok: false, motivo: 'fora-da-agua' }))
  .preparar({ x: 0, z: 0 }, { contexto: 'barco' });
ok(!r.ok && r.falhas[0].erro === 'fora-da-agua', 'prova reprovada nomeia o motivo');
r = await mkContrato(provaAgua).preparar({ x: -300, z: -300 }, { contexto: 'barco' });
ok(!r.ok && r.motivo === 'destino-barco-nao-provado', 'tipo da prova tem que casar com contexto');
r = await mkContrato(provaAgua).preparar({ x: 0, z: 0 });
ok(!r.ok && r.motivo === 'setor-nao-pronto', 'terra nunca dispensa cidade');
r = await mkContrato(provaAgua).preparar({ x: 0, z: 0 }, { contexto: 'ceu' });
ok(!r.ok && r.motivo === 'contexto-invalido', 'contexto fora do vocabulário reprova');
// Fallback é terra: destino água sem prova cai p/ spawn exigindo tudo
// (cidade falha no spawn simulado -> destino-e-fallback reprovam).
r = await mkContrato(null).prepararComFallback({ x: -300, z: -300 }, { x: 0, z: 0 }, { contexto: 'agua' });
ok(!r.ok && r.motivo === 'destino-e-fallback-nao-prontos', 'fallback não herda dispensa');

// Críticos novos: timeout inválido não pendura; nome duplicado reprova.
r = await criarContratoRestore([
  { nome: 'ruas', ensureReadyAt: () => new Promise(() => {}) },
]).preparar({ x: 0, z: 0 }, { timeoutMs: NaN });
ok(!r.ok && r.motivo === 'timeout-invalido', 'timeoutMs NaN reprova nomeado, sem pendurar');
// Overflow do setTimeout: >= 2^31 virava ~1 ms e reprovava na hora
// com timeout mentiroso; agora é timeout-invalido nomeado, e o
// controlador nem é chamado.
let chamouOverflow = false;
r = await criarContratoRestore([
  { nome: 'ruas', ensureReadyAt: async () => { chamouOverflow = true; } },
]).preparar({ x: 0, z: 0 }, { timeoutMs: 2 ** 31 });
ok(!r.ok && r.motivo === 'timeout-invalido' && !chamouOverflow,
   'timeoutMs 2^31 reprova nomeado sem overflow nem chamar controlador');
r = await criarContratoRestore([
  { nome: 'ruas', ensureReadyAt: async () => {} },
  { nome: 'ruas', ensureReadyAt: async () => {} },
]).preparar({ x: 0, z: 0 });
ok(!r.ok && r.ausentes.some((a) => a.includes('duplicado')),
   'controlador duplicado reprova fail-closed');

// Booleanos coagidos não liberam restore: 'false' é truthy.
for (const coagido of ['false', 1, []]) {
  r = await criarContratoRestore([], { permitirSemControladores: coagido })
    .preparar({ x: 0, z: 0 });
  ok(!r.ok && r.motivo === 'sem-controlador',
     `permitirSemControladores ${JSON.stringify(coagido)} não é opt-out`);
  r = await mkContrato(async () => ({ ok: coagido, tipo: 'agua', motivo: 'x' }))
    .preparar({ x: -300, z: -300 }, { contexto: 'agua' });
  ok(!r.ok && r.motivo === 'destino-agua-nao-provado' && !r.optOutsCondicionais.length,
     `prova ok ${JSON.stringify(coagido)} não dispensa cidade`);
}
const chamadasCoagido = [];
r = await criarContratoRestore([
  { nome: 'ruas', ensureReadyAt: async (p, o) => chamadasCoagido.push(o) },
]).preparar({ x: 0, z: 0 }, { incluirRaioCarga: 'false' });
ok(r.ok && chamadasCoagido[0].incluirRaioCarga === false,
   "incluirRaioCarga 'false' chega false ao controlador");

// Valor lançado ilegível do controlador/classificador: String(...)
// lançava dentro do catch e preparar() rejeitava em vez do
// {ok:false} fail-closed declarado.
for (const lancado of [Object.create(null),
    Object.defineProperty({}, 'message', { get() { throw new Error('getter'); } })]) {
  r = await criarContratoRestore([
    { nome: 'ruas', ensureReadyAt: async () => { throw lancado; } },
  ]).preparar({ x: 0, z: 0 });
  ok(!r.ok && r.motivo === 'setor-nao-pronto' &&
     /erro sem mensagem/.test(r.falhas[0].erro),
     'controlador com throw ilegível reprova nomeado: ' + r.falhas[0].erro);
  r = await criarContratoRestore([
    { nome: 'cidade', dispensavelEm: ['agua'],
      ensureReadyAt: async () => {} },
  ], { classificarDestino: async () => { throw lancado; } })
    .preparar({ x: -300, z: -300 }, { contexto: 'agua' });
  ok(!r.ok && r.motivo === 'destino-agua-nao-provado' &&
     /erro sem mensagem/.test(r.falhas[0].erro),
     'classificador com throw ilegível não dispensa: ' + r.falhas[0].erro);
}

// Buraco esparso na lista: forEach pulava a posição e o restore
// aprovava sem esperar o controlador faltante. Ausente nomeado.
{
  const lista = [];
  lista[0] = { nome: 'ruas', ensureReadyAt: async () => {} };
  lista[2] = { nome: 'costa', ensureReadyAt: async () => {} };
  r = await criarContratoRestore(lista).preparar({ x: 0, z: 0 });
  ok(!r.ok && r.motivo === 'sem-controlador' &&
     r.ausentes.includes('controlador-1'),
     'buraco esparso reprova nomeado: ' + r.ausentes.join(','));
  const esp = [];
  esp[1] = 'cidade';
  r = await criarContratoRestore(
    [{ nome: 'ruas', ensureReadyAt: async () => {} }],
    { esperados: esp }).preparar({ x: 0, z: 0 });
  ok(!r.ok && r.ausentes.includes('esperado-0') &&
     r.ausentes.includes('cidade'),
     'esperados esparso reprova nomeado: ' + r.ausentes.join(','));
}

// Fronteira crua: getter hostil em nome/ensureReadyAt/opts/prova e
// lista revogada lançavam o erro cru em vez do fail-closed nomeado;
// nome Symbol entrava em prontos e prepararComFallback devolvia a
// posição crua (mutante provava um ponto, chamador relia outro).
{
  r = await criarContratoRestore([
    { get nome() { throw new Error('boom'); }, ensureReadyAt: async () => {} },
  ]).preparar({ x: 0, z: 0 });
  ok(!r.ok && r.ausentes.includes('controlador-0'),
     'nome ilegível reprova nomeado sem lançar');
  r = await criarContratoRestore([
    { nome: 'ruas', get ensureReadyAt() { throw new Error('boom'); } },
  ]).preparar({ x: 0, z: 0 });
  ok(!r.ok && r.ausentes.includes('ruas'),
     'ensureReadyAt ilegível reprova nomeado sem lançar');
  assert.throws(
    () => criarContratoRestore([], { get esperados() { throw new Error('boom'); } }),
    /esperados deve ser array/); n++;
  r = await criarContratoRestore([
    { nome: 'ruas', ensureReadyAt: async () => {} },
  ]).preparar({ x: 0, z: 0 }, { get timeoutMs() { throw new Error('boom'); } });
  ok(!r.ok && r.motivo === 'timeout-invalido',
     'opts ilegível reprova nomeado sem lançar');
  r = await criarContratoRestore([
    { nome: 'cidade', dispensavelEm: ['agua'], ensureReadyAt: async () => {} },
  ], { classificarDestino: async () => ({ get ok() { throw new Error('boom'); } }) })
    .preparar({ x: -300, z: -300 }, { contexto: 'agua' });
  ok(!r.ok && r.motivo === 'destino-agua-nao-provado',
     'prova ilegível não dispensa sem lançar');
  const revogada = Proxy.revocable(
    [{ nome: 'ruas', ensureReadyAt: async () => {} }], {});
  revogada.revoke();
  r = await criarContratoRestore(revogada.proxy).preparar({ x: 0, z: 0 });
  ok(!r.ok && r.motivo === 'sem-controlador',
     'lista revogada reprova nomeada sem lançar');
  r = await criarContratoRestore([
    { nome: Symbol('ruas'), ensureReadyAt: async () => {} },
  ]).preparar({ x: 0, z: 0 });
  ok(!r.ok && r.ausentes.includes('controlador-0') && !r.prontos.length,
     'nome Symbol não registra nem entra em prontos');
  r = await criarContratoRestore(
    [{ nome: 'ruas', ensureReadyAt: async () => {} }],
    { esperados: [Symbol('cidade')] }).preparar({ x: 0, z: 0 });
  ok(!r.ok && r.ausentes.includes('esperado-0'),
     'esperado Symbol reprova nomeado');
  let leiturasPos = 0;
  r = await criarContratoRestore([
    { nome: 'ruas', ensureReadyAt: async () => {} },
  ]).prepararComFallback(
    { get x() { return leiturasPos++ === 0 ? 10 : 9999; }, y: 5, z: 20 },
    { x: 0, z: 0 });
  ok(r.ok && leiturasPos === 1 && r.posicao.x === 10 &&
     r.posicao.y === 5 && r.posicao.z === 20,
     'posição devolvida é a fotografada provada, lida 1x');
}

// Eco cru: contexto/timeout ilegível lançava no String(...) em vez
// do fail-closed nomeado, e contexto/timeout/motivo/nome gigantes
// ecoavam inteiros no resultado serializado.
{
  const mk = () => criarContratoRestore([
    { nome: 'ruas', ensureReadyAt: async () => {} },
  ]);
  for (const contexto of [Object.create(null), Symbol('ceu'),
      { toString() { throw new Error('boom-ctx'); } }]) {
    r = await mk().preparar({ x: 0, z: 0 }, { contexto });
    ok(!r.ok && r.motivo === 'contexto-invalido' &&
       r.falhas[0].erro.length <= 160 && r.contexto.length <= 160,
       'contexto ilegível reprova nomeado sem lançar: ' + r.falhas[0].erro);
  }
  r = await mk().preparar({ x: 0, z: 0 },
    { contexto: 'x'.repeat(100_000) });
  ok(!r.ok && r.motivo === 'contexto-invalido' &&
     r.falhas[0].erro.length === 160 && r.contexto.length === 160,
     'contexto gigante trunca no eco');
  r = await mk().preparar({ x: 0, z: 0 },
    { timeoutMs: Object.create(null) });
  ok(!r.ok && r.motivo === 'timeout-invalido' &&
     r.falhas[0].erro === 'object',
     'timeout ilegível reprova nomeado sem lançar');
  r = await mk().preparar({ x: 0, z: 0 },
    { timeoutMs: '9'.repeat(100_000) });
  ok(!r.ok && r.motivo === 'timeout-invalido' &&
     r.falhas[0].erro.length === 160, 'timeout gigante trunca no eco');
  r = await criarContratoRestore([
    { nome: 'cidade', dispensavelEm: ['agua'],
      ensureReadyAt: async () => {} },
    { nome: 'ruas', ensureReadyAt: async () => {} },
  ], { classificarDestino: async () => ({
    ok: true, tipo: 'agua', motivo: 'm'.repeat(100_000),
  }) }).preparar({ x: -300, z: -300 }, { contexto: 'agua' });
  ok(r.ok && r.destinoProvado.motivo.length === 160 &&
     r.optOutsCondicionais[0].motivo.length === 160,
     'motivo gigante da prova publica truncado sem invalidar');
  // Evidências cruas por referência: lixo gigante/hostil dentro
  // delas inchava/derrubava o JSON do resultado e mutação
  // posterior adulterava o diagnóstico. Só o contrato do
  // produtor atravessa, fotografado.
  const evidencias = { profundidadeM: 6, waterLevel: 1.5,
    destino: { x: -300, z: -300 }, lixo: 'x'.repeat(100_000),
    get boom() { throw new Error('boom-evidencias'); } };
  r = await criarContratoRestore([
    { nome: 'cidade', dispensavelEm: ['agua'],
      ensureReadyAt: async () => {} },
    { nome: 'ruas', ensureReadyAt: async () => {} },
  ], { classificarDestino: async () => ({
    ok: true, tipo: 'agua', motivo: 'agua-ok', evidencias,
  }) }).preparar({ x: -300, z: -300 }, { contexto: 'agua' });
  evidencias.profundidadeM = 999;
  evidencias.destino.x = 999;
  ok(r.ok && r.destinoProvado.evidencias.profundidadeM === 6 &&
     r.destinoProvado.evidencias.waterLevel === 1.5 &&
     r.destinoProvado.evidencias.destino.x === -300 &&
     !('lixo' in r.destinoProvado.evidencias) &&
     JSON.stringify(r).length < 1000,
     'evidências fotografadas no contrato, sem lixo/hostil/mutação');
  r = await criarContratoRestore([
    { nome: 'n'.repeat(100_000), ensureReadyAt: async () => {} },
  ]).preparar({ x: 0, z: 0 });
  ok(!r.ok && r.ausentes.includes('controlador-0') && !r.prontos.length,
     'nome gigante não registra nem entra em prontos');
}

// contextoFallback ilegível (getter hostil) não é declaração
// explícita: o spawn vale terra declarada, como o ausente, e o
// fallback são prepara. Declaração explícita inválida segue
// fail-closed nomeada, sem herdar o padrão em silêncio.
{
  let chamadasFallback = 0;
  const mkFallback = () => {
    chamadasFallback = 0;
    return criarContratoRestore([
      { nome: 'cidade',
        ensureReadyAt: async () => { chamadasFallback++; return chamadasFallback > 1; } },
    ]);
  };
  const optsHostil = {};
  Object.defineProperty(optsHostil, 'contextoFallback',
    { get() { throw new Error('boom-contexto-fallback'); } });
  r = await mkFallback().prepararComFallback(
    { x: 9, z: 9 }, { x: 0, z: 0 }, optsHostil);
  ok(r.ok && r.usouFallback && r.contexto === 'terra'
    && r.posicao.x === 0,
    'contextoFallback ilegível vale terra declarada no spawn');
  r = await mkFallback().prepararComFallback(
    { x: 9, z: 9 }, { x: 0, z: 0 }, { contextoFallback: 'lixo' });
  ok(!r.ok && r.motivo === 'destino-e-fallback-nao-prontos'
    && r.fallbackFalhou.motivo === 'contexto-invalido',
    'contextoFallback explícito inválido segue fail-closed nomeado');
}

console.log(`test-restore-streaming: ${n} OK`);
