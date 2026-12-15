// Teste do save de missao (lane 7 rodada 3): schema validado,
// prefixo de etapas, limites de posicao, ler/gravar/limpar, resumo.
// Uso: node scripts/test-save-missao.mjs
import assert from 'node:assert/strict';
import { SAVE_MISSAO_KEY, validarSaveMissao, montarSaveMissao,
  lerSaveMissao, gravarSaveMissao, limparSaveMissao, resumoSaveMissao }
  from '../src/saveMissao.js';

let passou = 0;
const t = (nome, fn) => { fn(); passou++; console.log('ok', nome); };

t('montar/validar: save valido de etapa sinal', () => {
  const s = montarSaveMissao({ concluidas: ['olhar', 'juncao'], pontos: 60,
    posicao: [10, 68.5, -20], headingRad: 1.2, duracaoMs: 90000, agoraMs: 123 });
  assert.equal(s.etapaId, 'sinal');
  assert.deepEqual(s.concluidas, ['olhar', 'juncao']);
  assert.equal(s.pontos, 60);
  assert.equal(s.salvoEm, 123);
});

t('validar rejeita: versao, pulo de etapa, concluido, posicao absurda', () => {
  const base = { versao: 1, concluidas: ['olhar'], pontos: 10, posicao: [0, 60, 0] };
  assert.equal(validarSaveMissao({ ...base, versao: 2 }), null);
  assert.equal(validarSaveMissao({ ...base, concluidas: ['juncao'] }), null, 'pulou olhar');
  assert.equal(validarSaveMissao({ ...base, concluidas: ['olhar', 'olhar'] }), null);
  assert.equal(validarSaveMissao({ ...base, concluidas: ['olhar', 'juncao', 'sinal', 'retorno'] }), null, 'concluido nao salva');
  assert.equal(validarSaveMissao({ ...base, etapaId: 'retorno' }), null, 'etapa nao bate');
  assert.equal(validarSaveMissao({ ...base, posicao: [99999, 60, 0] }), null);
  assert.equal(validarSaveMissao({ ...base, posicao: [0, 9999, 0] }), null);
  assert.equal(validarSaveMissao({ ...base, posicao: [0, 'x', 0] }), null);
  assert.equal(validarSaveMissao(null), null);
  assert.equal(validarSaveMissao('texto'), null);
});

t('ler/gravar/limpar com storage falso; corrompido vira null', () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };
  assert.equal(lerSaveMissao(storage), null);
  const s = montarSaveMissao({ concluidas: [], pontos: 0, posicao: [1, 67, 2] });
  assert.equal(gravarSaveMissao(storage, s), true);
  assert.deepEqual(lerSaveMissao(storage).posicao, [1, 67, 2]);
  assert.equal(gravarSaveMissao(storage, { versao: 9 }), false, 'invalido nao grava');
  mem.set(SAVE_MISSAO_KEY, '{quebrado');
  assert.equal(lerSaveMissao(storage), null);
  gravarSaveMissao(storage, s);
  assert.equal(limparSaveMissao(storage), true);
  assert.equal(lerSaveMissao(storage), null);
  assert.equal(lerSaveMissao(null), null);
});

t('resumo: etapa, pontos e texto honesto', () => {
  const s = montarSaveMissao({ concluidas: ['olhar', 'juncao', 'sinal'], pontos: 110, posicao: [0, 10, 0] });
  const r = resumoSaveMissao(s);
  assert.equal(r.etapaId, 'retorno');
  assert.equal(r.indice, 4);
  assert.ok(r.texto.includes('etapa 4/4'));
  assert.ok(r.texto.includes('110 pts'));
  assert.equal(resumoSaveMissao(null), null);
});

t('rodada 4: save dirigindo guarda carro; antigo sem contexto = ape', () => {
  const s = montarSaveMissao({ concluidas: ['olhar', 'juncao'], pontos: 60,
    posicao: [10, 68, -20], contexto: 'veiculo',
    veiculoPosicao: [12, 67.5, -22], veiculoHeadingRad: 2.1 });
  assert.equal(s.contexto, 'veiculo');
  assert.deepEqual(s.veiculoPosicao, [12, 67.5, -22]);
  assert.equal(s.veiculoHeadingRad, 2.1);
  const r = resumoSaveMissao(s);
  assert.equal(r.contexto, 'veiculo');
  assert.ok(r.texto.includes('salvo dirigindo'));
  // Retrocompativel: save da rodada 3 sem contexto continua valido.
  const antigo = validarSaveMissao({ versao: 1, concluidas: ['olhar'], pontos: 10, posicao: [0, 60, 0] });
  assert.equal(antigo.contexto, 'ape');
  assert.equal(antigo.veiculoPosicao, null);
  // Dirigindo sem posicao do carro ou com posicao absurda: rejeita.
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 60, 0], contexto: 'veiculo' }), null);
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 60, 0], contexto: 'veiculo',
    veiculoPosicao: [99999, 60, 0] }), null);
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 60, 0], contexto: 'voando' }), null);
});

console.log(`test-save-missao: ${passou}/${passou} ok`);
