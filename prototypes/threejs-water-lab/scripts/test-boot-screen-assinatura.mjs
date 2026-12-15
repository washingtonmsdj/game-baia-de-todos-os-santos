// Contrato bootScreen -> tela de inicio (lane 7): assinar/onChange/decorridoMs.
// Pente fino r6: progresso real sem polling de snapshot().
import assert from 'node:assert/strict';
import { createBootScreen } from '../src/bootScreen.js';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

function elementoFake() {
  const classes = new Set();
  return {
    innerHTML: '', atributos: {},
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
    setAttribute(k, v) { this.atributos[k] = v; },
    addEventListener() {},
  };
}

let relogio = 1000;
const vistos = [];
const boot = createBootScreen(elementoFake(), {
  agora: () => relogio, timer: false, capturarErrosGlobais: false,
  onChange: (snap) => vistos.push(['onChange', snap.status, snap.etapa, snap.progresso]),
});
const cancelar = boot.assinar((snap) => vistos.push(['assinar', snap.status, snap.etapa, snap.progresso]));
boot.assinar(() => { throw new Error('assinante quebrado nao derruba o boot'); });
ok(typeof cancelar === 'function', 'assinar devolve cancelar');
ok(typeof boot.assinar(null) === 'function', 'assinar invalido devolve noop');

boot.etapa('manifest');
relogio += 5000;
boot.progressoCidade(25, 50);
const snap = boot.snapshot();
ok(snap.decorridoMs === 5000, `decorridoMs vivo ${snap.decorridoMs}`);
ok(snap.duracaoMs <= snap.decorridoMs, 'duracaoMs nao passa do decorrido');
ok(vistos.some((v) => v[0] === 'assinar' && v[2] === 'manifest'), 'assinante viu manifest');
ok(vistos.some((v) => v[0] === 'onChange' && v[2] === 'cidade' && v[3] > 0.4), 'onChange viu progresso cidade');

cancelar();
const antes = vistos.filter((v) => v[0] === 'assinar').length;
boot.falhar(new Error('HTTP 404 runtime.json'));
ok(vistos.filter((v) => v[0] === 'assinar').length === antes, 'cancelado nao recebe mais');
ok(vistos.some((v) => v[0] === 'onChange' && v[1] === 'erro'), 'onChange viu erro');
ok(boot.snapshot().erro.tipo === 'asset-ausente', 'erro classificado asset-ausente');

const boot2 = createBootScreen(elementoFake(), { timer: false, capturarErrosGlobais: false });
let prontoVisto = null;
boot2.assinar((s) => { prontoVisto = s; });
boot2.pronto();
ok(prontoVisto?.status === 'pronto' && prontoVisto.progresso === 1, 'assinante viu pronto 100%');

console.log(`test-boot-screen-assinatura: ${checks}/${checks}`);
