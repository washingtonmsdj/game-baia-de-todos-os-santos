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

// Foto propria por destinatario: onChange mutando o snapshot
// recebido nao envenena o assinante seguinte (menu espelho), e
// assinante que avanca a etapa dentro do callback nao faz o
// seguinte receber a etapa velha depois da nova.
const vistosFoto = [];
const bootFoto = createBootScreen(elementoFake(), {
  timer: false, capturarErrosGlobais: false,
  onChange: (snap) => { snap.status = 'pronto'; snap.progresso = 1; snap.historico.length = 0; },
});
bootFoto.assinar((snap) => vistosFoto.push([snap.status, snap.progresso, snap.historico.length]));
bootFoto.etapa('manifest');
ok(vistosFoto.length === 1 && vistosFoto[0][0] === 'carregando'
  && vistosFoto[0][1] < 1 && vistosFoto[0][2] === 1,
  `assinante viu o boot real, nao a mutacao do onChange ${JSON.stringify(vistosFoto)}`);
const ordemAninhada = [];
const bootAninhado = createBootScreen(elementoFake(), { timer: false, capturarErrosGlobais: false });
let avancouAninhado = false;
bootAninhado.assinar((snap) => {
  if (snap.etapa === 'manifest' && !avancouAninhado) {
    avancouAninhado = true;
    bootAninhado.etapa('cidade');
  }
});
bootAninhado.assinar((snap) => ordemAninhada.push(snap.etapa));
bootAninhado.etapa('manifest');
ok(ordemAninhada[ordemAninhada.length - 1] === 'cidade'
  && !ordemAninhada.slice(ordemAninhada.indexOf('cidade')).includes('manifest'),
  `sem etapa velha depois da nova ${JSON.stringify(ordemAninhada)}`);

console.log(`test-boot-screen-assinatura: ${checks}/${checks}`);
