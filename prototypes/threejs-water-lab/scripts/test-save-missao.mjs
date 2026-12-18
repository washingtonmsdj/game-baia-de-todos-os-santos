// Teste do save de missao (lane 7 rodada 3): schema validado,
// prefixo de etapas, limites de posicao, ler/gravar/limpar, resumo.
// Uso: node scripts/test-save-missao.mjs
import assert from 'node:assert/strict';
import { SAVE_MISSAO_KEY, SAVE_MISSAO_VERSAO, validarSaveMissao,
  montarSaveMissao, lerSaveMissaoDetalhado, gravarSaveMissao, limparSaveMissao,
  resumoSaveMissao, migrarSaveV1, resolverPosicaoRestore, posicaoValidaSave,
  TETO_DURACAO_SAVE_MS, TETO_DISTANCIA_SAVE_M, TETO_EVENTOS_SAVE,
  ETAPAS_SAVE, ROTULO_ETAPA_SAVE }
  from '../src/saveMissao.js';
import { criarObjetivoTutorial } from '../src/objetivoTutorial.js';

let passou = 0;
const t = (nome, fn) => { fn(); passou++; console.log('ok', nome); };

t('montar/validar: save valido de etapa sinal', () => {
  const s = montarSaveMissao({ concluidas: ['olhar', 'juncao'],
    posicao: [10, 68.5, -20], headingRad: 1.2, duracaoMs: 90000, agoraMs: 123 });
  assert.equal(s.etapaId, 'sinal');
  assert.deepEqual(s.concluidas, ['olhar', 'juncao']);
  assert.equal('pontos' in s, false, 'pontos nao sao gravados (C5)');
  assert.equal(s.salvoEm, 123);
  // Congelados: mutar etapa/rotulo quebrava migracao e cartao.
  assert.ok(Object.isFrozen(ETAPAS_SAVE) && Object.isFrozen(ROTULO_ETAPA_SAVE));
  assert.throws(() => { ETAPAS_SAVE[3] = 'inventada'; }, TypeError);
  assert.throws(() => { ROTULO_ETAPA_SAVE.sinal = 'Inventado'; }, TypeError);
});

t('validar rejeita: versao, pulo de etapa, concluido, posicao absurda', () => {
  const base = { versao: SAVE_MISSAO_VERSAO, concluidas: ['olhar'], posicao: [0, 60, 0] };
  assert.equal(validarSaveMissao({ ...base, versao: 3 }), null);
  assert.equal(validarSaveMissao({ ...base, concluidas: ['juncao'] }), null, 'pulou olhar');
  assert.equal(validarSaveMissao({ ...base, concluidas: ['olhar', 'olhar'] }), null);
  assert.equal(validarSaveMissao({ ...base,
    concluidas: ['olhar', 'juncao', 'sinal', 'lacerda', 'mercado', 'retorno', 'extra-palacio'] }),
    null, 'tudo concluido nao salva');
  assert.equal(validarSaveMissao({ ...base, etapaId: 'retorno' }), null, 'etapa nao bate');
  assert.equal(validarSaveMissao({ ...base, waypointIndice: -1 }), null);
  assert.equal(validarSaveMissao({ ...base, eventos: { batidas: 1.5 } }), null);
  assert.equal(validarSaveMissao({ ...base, eventos: { quedas: -1 } }), null);
  assert.equal(validarSaveMissao({ ...base, posicao: [99999, 60, 0] }), null);
  assert.equal(validarSaveMissao({ ...base, posicao: [0, 9999, 0] }), null);
  assert.equal(validarSaveMissao({ ...base, posicao: [0, 'x', 0] }), null);
  assert.equal(validarSaveMissao(null), null);
  assert.equal(validarSaveMissao('texto'), null);
});

t('array esparso nao e etapa concluida nem posicao (every pula buraco)', () => {
  const base = { versao: SAVE_MISSAO_VERSAO, concluidas: [], etapaId: 'olhar', posicao: [0, 60, 0] };
  // new Array(n) tem length n e nenhum elemento: every() nao chama o
  // callback nos buracos e o prefixo "passava" sem etapa nenhuma.
  assert.equal(validarSaveMissao({ ...base, concluidas: new Array(2), etapaId: 'sinal' }), null,
    'concluidas esparsa nao conclui olhar/juncao');
  assert.equal(validarSaveMissao({ ...base, concluidas: ['olhar', , 'sinal'], etapaId: 'lacerda' }), null,
    'buraco no meio do prefixo reprova');
  assert.equal(migrarSaveV1({ versao: 1, concluidas: new Array(2), posicao: [0, 60, 0] }), null,
    'migracao v1 idem');
  assert.equal(resumoSaveMissao({ concluidas: new Array(6), etapaId: 'extra-palacio' }), null,
    'resumo nao anuncia missao completa de buracos');
  assert.equal(validarSaveMissao({ ...base, posicao: new Array(3) }), null,
    'posicao esparsa nao vira [undefined, undefined, undefined]');
  assert.equal(validarSaveMissao({ ...base, posicao: [0, , 0] }), null, 'buraco no y reprova');
  assert.equal(montarSaveMissao({ concluidas: [], posicao: new Array(3) }), null,
    'montar nao devolve save "valido" sem posicao');
  // Caminho valido inalterado.
  assert.ok(validarSaveMissao({ ...base, concluidas: ['olhar'], etapaId: 'juncao' }));
  assert.ok(resumoSaveMissao({ concluidas: ['olhar'], etapaId: 'juncao' }));
});

t('ler detalhado/gravar/limpar; ausente != presente-invalido (C5)', () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };
  assert.deepEqual(lerSaveMissaoDetalhado(storage),
    { save: null, descartado: false, motivo: null }, 'ausente nao e descarte');
  const s = montarSaveMissao({ concluidas: [], posicao: [1, 67, 2] });
  assert.equal(gravarSaveMissao(storage, s), true);
  assert.deepEqual(lerSaveMissaoDetalhado(storage).save.posicao, [1, 67, 2]);
  assert.equal(gravarSaveMissao(storage, { versao: 9 }), false, 'invalido nao grava');
  mem.set(SAVE_MISSAO_KEY, '{quebrado');
  assert.deepEqual(lerSaveMissaoDetalhado(storage),
    { save: null, descartado: true, motivo: 'json-invalido' });
  // Chave duplicada no disco nao lava progresso (parser estrito
  // SSOT): concluidas/etapaId repetidos sao descarte declarado,
  // nao a ultima copia vencendo em silencio.
  mem.set(SAVE_MISSAO_KEY, '{"versao":2,"etapaId":"olhar","concluidas":[],'
    + '"concluidas":["olhar","juncao","sinal"],"etapaId":"lacerda",'
    + '"posicao":[0,60,0],"sinal":"verde"}');
  assert.deepEqual(lerSaveMissaoDetalhado(storage),
    { save: null, descartado: true, motivo: 'json-invalido' },
    'duplicada reprova nomeada, sem fabricar progresso');
  // Save gigante (campo desconhecido perpetuado) nao e parseado
  // inteiro na criacao do menu (~2,6 s com 5 MB de lixo): acima
  // do teto do storage e descarte declarado, como JSON invalido.
  mem.set(SAVE_MISSAO_KEY, JSON.stringify({ versao: 2, etapaId: 'juncao',
    concluidas: ['olhar'], posicao: [0, 60, 0], lixo: 'x'.repeat(300000) }));
  assert.deepEqual(lerSaveMissaoDetalhado(storage),
    { save: null, descartado: true, motivo: 'json-invalido' },
    'save gigante reprova sem congelar o menu');
  mem.set(SAVE_MISSAO_KEY, JSON.stringify({ versao: 9 }));
  assert.deepEqual(lerSaveMissaoDetalhado(storage),
    { save: null, descartado: true, motivo: 'schema-invalido' });
  gravarSaveMissao(storage, s);
  assert.equal(limparSaveMissao(storage), true);
  assert.equal(lerSaveMissaoDetalhado(storage).save, null);
  assert.equal(lerSaveMissaoDetalhado(null).descartado, false);
  // Storage ilegivel nao e ausencia nem descarte: quem rele o
  // disco no Continuar (outra aba) nao pode tratar getItem que
  // lanca como chave limpa e apagar o save ja lido.
  assert.deepEqual(lerSaveMissaoDetalhado(
    { getItem: () => { throw new Error('storage quebrado'); } }),
    { save: null, descartado: false, motivo: 'storage-ilegivel' });
  assert.deepEqual(lerSaveMissaoDetalhado({ getItem: 'false' }),
    { save: null, descartado: false, motivo: 'storage-ilegivel' });
  // Somente-leitura (autostart C4): sem setItem/removeItem, false
  // honesto em vez de sucesso sem escrita.
  const leitura = { getItem: (k) => mem.get(k) ?? null };
  assert.equal(gravarSaveMissao(leitura, s), false);
  assert.equal(limparSaveMissao(leitura), false);
  assert.equal(gravarSaveMissao(null, s), false);
  assert.equal(limparSaveMissao(null), false);
  // Acesso que lanca (getter de setItem/removeItem) e metodo
  // nao-funcao: false declarado, nunca excecao no autosave/recomecar.
  const getterQueLanca = {};
  Object.defineProperty(getterQueLanca, 'setItem', {
    get() { throw new Error('getter'); },
  });
  Object.defineProperty(getterQueLanca, 'removeItem', {
    get() { throw new Error('getter'); },
  });
  assert.equal(gravarSaveMissao(getterQueLanca, s), false);
  assert.equal(limparSaveMissao(getterQueLanca), false);
  assert.equal(gravarSaveMissao({ setItem: 'false' }, s), false);
  assert.equal(limparSaveMissao({ removeItem: 'false' }), false);
  // Escrita/apagar que engole sem lancar: sucesso so com releitura
  // provando (autosave fora do disco e Recomecar com save velho
  // ainda la nao declaram true).
  const engole = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  assert.equal(gravarSaveMissao(engole, s), false, 'setItem que engole nao declara gravado');
  gravarSaveMissao(storage, s);
  const engoleApagar = { getItem: storage.getItem, setItem: storage.setItem,
    removeItem: () => {} };
  assert.equal(limparSaveMissao(engoleApagar), false, 'removeItem que engole nao declara limpo');
  assert.notEqual(lerSaveMissaoDetalhado(storage).save, null, 'save velho segue no disco');
  // Caminho valido inalterado.
  assert.equal(gravarSaveMissao(storage, s), true);
  assert.equal(limparSaveMissao(storage), true);
});

t('resumo: pontos so recalculados; sem recalculo nao promete (C5)', () => {
  // Save antigo/adulterado com pontos no disco: campo ignorado.
  const s = validarSaveMissao({ versao: SAVE_MISSAO_VERSAO,
    concluidas: ['olhar', 'juncao', 'sinal'], sinal: 'nao-avaliado',
    pontos: 999999, posicao: [0, 10, 0] });
  assert.equal('pontos' in s, false);
  const sem = resumoSaveMissao(s);
  assert.equal(sem.etapaId, 'lacerda');
  assert.equal(sem.indice, 4);
  assert.equal(sem.pontos, null);
  assert.ok(sem.texto.includes('etapa 4/6'));
  assert.ok(!sem.texto.includes('pts'), 'sem recalculo, sem numero');
  const com = resumoSaveMissao(s, 110);
  assert.equal(com.pontos, 110);
  assert.ok(com.texto.includes('110 pts'));
  assert.ok(!com.texto.includes('999999'));
  assert.equal(resumoSaveMissao(null), null);
});

t('rodada 4: save dirigindo guarda carro; antigo sem contexto = ape', () => {
  const s = montarSaveMissao({ concluidas: ['olhar', 'juncao'],
    posicao: [10, 68, -20], contexto: 'veiculo',
    veiculoPosicao: [12, 67.5, -22], veiculoHeadingRad: 2.1 });
  assert.equal(s.contexto, 'veiculo');
  assert.deepEqual(s.veiculoPosicao, [12, 67.5, -22]);
  assert.equal(s.veiculoHeadingRad, 2.1);
  const r = resumoSaveMissao(s);
  assert.equal(r.contexto, 'veiculo');
  assert.ok(r.texto.includes('salvo dirigindo'));
  // Save v1 sem contexto migra p/ v2 como 'ape'.
  const antigo = validarSaveMissao({ versao: 1, concluidas: ['olhar'], posicao: [0, 60, 0] });
  assert.equal(antigo.contexto, 'ape');
  assert.equal(antigo.veiculoPosicao, null);
  // Dirigindo sem posicao do carro ou com posicao absurda: rejeita.
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 60, 0], contexto: 'veiculo' }), null);
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 60, 0], contexto: 'veiculo',
    veiculoPosicao: [99999, 60, 0] }), null);
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 60, 0], contexto: 'voando' }), null);
  // Rumo do carro finito mas absurdo (1e308) passava e virava null:
  // save valido "dirigindo" com rumo inventado (0) no restore.
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [10, 68, -20],
    contexto: 'veiculo', veiculoPosicao: [12, 67.5, -22],
    veiculoHeadingRad: 1e308 }), null);
});

t('save agua/barco: contexto e pose do barco validados', () => {
  const agua = montarSaveMissao({ concluidas: [], posicao: [-300, -0.2, -300], contexto: 'agua' });
  assert.equal(agua.contexto, 'agua'); assert.equal(agua.barcoPosicao, null);
  assert.ok(resumoSaveMissao(agua).texto.includes('salvo nadando'));
  const barco = montarSaveMissao({ concluidas: [], posicao: [-300, 0.9, -300], contexto: 'barco',
    barcoPosicao: [-300, 0.53, -300], barcoHeadingRad: 1.2 });
  assert.equal(barco.contexto, 'barco');
  assert.deepEqual(barco.barcoPosicao, [-300, 0.53, -300]);
  assert.equal(barco.barcoHeadingRad, 1.2);
  assert.ok(resumoSaveMissao(barco).texto.includes('salvo a bordo'));
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 0, 0], contexto: 'barco' }), null);
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 0, 0], contexto: 'barco',
    barcoPosicao: [99999, 0, 0] }), null);
  // Idem rumo do barco absurdo: rejeita, nao nasce com heading 0.
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [-300, 0.9, -300],
    contexto: 'barco', barcoPosicao: [-300, 0.53, -300],
    barcoHeadingRad: -1e308 }), null);
  // Pose do barco nao vaza p/ contexto a pe.
  const ape = montarSaveMissao({ concluidas: [], posicao: [0, 60, 0], barcoPosicao: [1, 0, 1] });
  assert.equal(ape.barcoPosicao, null); assert.equal(ape.barcoHeadingRad, null);
});

t('v2 round-trip no meio da descida: waypoint/eventos/tempo ativo', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const s = montarSaveMissao({
    concluidas: ['olhar', 'juncao', 'sinal', 'lacerda'],
    posicao: [-60, 7, -80], headingRad: 0.7, duracaoMs: 300000,
    waypointIndice: 3, eventos: { batidas: 1, quedas: 2, vermelhos: 1 },
    distanciaPercorridaM: 812.5, sinal: 'vermelho' });
  assert.equal(s.etapaId, 'mercado');
  assert.equal(gravarSaveMissao(storage, s), true);
  const lido = lerSaveMissaoDetalhado(storage).save;
  assert.equal(lido.versao, 2);
  assert.equal(lido.waypointIndice, 3);
  assert.deepEqual(lido.eventos, { batidas: 1, quedas: 2, vermelhos: 1 });
  assert.equal(lido.duracaoMs, 300000);
  assert.equal(lido.headingRad, 0.7);
});

t('migracao v1: prefixo igual; retorno curto vira lacerda; invalido null', () => {
  const v1 = { versao: 1, concluidas: ['olhar', 'juncao'],
    posicao: [10, 68, 0], duracaoMs: 90000 };
  const m = validarSaveMissao(v1);
  assert.equal(m.versao, 2); assert.equal(m.etapaId, 'sinal');
  const noRetorno = validarSaveMissao({ ...v1,
    concluidas: ['olhar', 'juncao', 'sinal'], etapaId: 'retorno' });
  assert.equal(noRetorno.etapaId, 'lacerda');
  assert.deepEqual(noRetorno.concluidas, ['olhar', 'juncao', 'sinal']);
  assert.equal(noRetorno.sinal, 'nao-avaliado',
    'v1 sem avaliacao migra declarado, sem bonus de sinal');
  // Checkpoint da etapa atual do v1 era rotulado 'retorno': sem
  // acompanhar a migracao p/ lacerda, a validacao v2 o via como
  // etapa futura e descartava o save migrado inteiro.
  const comCheckpoint = validarSaveMissao({ ...v1,
    concluidas: ['olhar', 'juncao', 'sinal'], etapaId: 'retorno',
    checkpoint: { etapaId: 'retorno', posicao: [5, 68, 5] } });
  assert.equal(comCheckpoint.etapaId, 'lacerda');
  assert.deepEqual(comCheckpoint.checkpoint,
    { etapaId: 'lacerda', posicao: [5, 68, 5] },
    'checkpoint do retorno curto migra com a etapa, posicao intacta');
  assert.equal(validarSaveMissao({ ...v1,
    checkpoint: { etapaId: 'retorno', posicao: [5, 68, 5] } }), null,
    'checkpoint de etapa futura de verdade segue rejeitado');
  assert.equal(validarSaveMissao({ ...v1, concluidas: ['juncao'] }), null);
  assert.equal(migrarSaveV1({ versao: 2 }), null);
});

t('extra so com as 6 concluidas; resumo declara extra', () => {
  const s = montarSaveMissao({
    concluidas: ['olhar', 'juncao', 'sinal', 'lacerda', 'mercado', 'retorno'],
    posicao: [0, 68, 84], duracaoMs: 600000, entregaAtivaMs: 360000, sinal: 'verde' });
  assert.equal(s.etapaId, 'extra-palacio');
  assert.ok(resumoSaveMissao(s).texto.includes('extra opcional'));
  assert.equal(montarSaveMissao({ concluidas: ['olhar'],
    etapaId: 'extra-palacio', posicao: [0, 60, 0] }), null);
});

t('restaurar recalcula pontos (disco adulterado nao vale)', () => {
  const corredor = { marcos: [
      { id: 'spawn', label: 'Início', x: 0, z: 0 },
      { id: 'juncao', label: 'Junção', x: 20, z: 0 },
      { id: 'sinal-1', label: 'Sinal', x: 30, z: 0 }],
    marcosDistantes: [
      { id: 'elevador-lacerda', label: 'Elevador Lacerda', x: 100, z: 0, bbox: [96, 104, -4, 4] },
      { id: 'mercado-modelo', label: 'Mercado Modelo', x: 200, z: 0, bbox: [190, 210, -10, 10] },
      { id: 'palacio-rio-branco', label: 'Palácio Rio Branco', x: 0, z: 100, bbox: [-10, 10, 90, 110] }] };
  const rota = { schema: 'boas/missao-rota-v1', status: 'candidate', approved: false,
    trechos: {
      lacerda: { distanciaM: 70, waypoints: [[30, 0, 0], [60, 0, 0], [100, 0, 0]] },
      mercado: { distanciaM: 100, waypoints: [[100, 0, 0], [150, 0, 0], [200, 0, 0]] },
      retorno: { distanciaM: 200, waypoints: [[200, 0, 0], [150, 0, 0], [100, 0, 0], [50, 0, 0], [0, 0, 0]] } } };
  const objetivo = criarObjetivoTutorial(null, { corredor, rota });
  const save = montarSaveMissao({
    concluidas: ['olhar', 'juncao', 'sinal', 'lacerda'],
    posicao: [120, 7, 0], duracaoMs: 300000, waypointIndice: 1,
    eventos: { batidas: 1, quedas: 0, vermelhos: 1 }, sinal: 'vermelho' });
  const snap = objetivo.restaurar(save, 1000000);
  assert.equal(snap.etapa.id, 'mercado');
  assert.equal(snap.waypointIndice, 1);
  // etapas 10+50+50+100=210, penalidades 25+20=45 => 165 (nao 9999)
  assert.equal(snap.missao.pontos, 165);
  assert.equal(snap.duracaoMs, 300000);
  // Cartao do menu usa o mesmo recalculo, sem restaurar (SSOT).
  assert.equal(objetivo.pontosDoSave(save), 165);
  assert.equal(objetivo.pontosDoSave(null), null);
  assert.equal(objetivo.pontosDoSave({ concluidas: ['mercado'] }), null,
    'prefixo incompativel nao promete pontos');
  // Esparsa idem no restore direto: every() pulava os buracos e
  // new Array(2) nascia na etapa sinal sem concluir olhar/juncao,
  // com concluidas esparsas envenenando indice/progresso/autosave.
  assert.equal(objetivo.pontosDoSave({ concluidas: new Array(2) }), null,
    'concluidas esparsa nao promete pontos');
  assert.equal(objetivo.restaurar({ concluidas: new Array(2) }, 1000000), null,
    'restore direto nao pula etapa com buraco');
  assert.equal(objetivo.restaurar({ concluidas: ['olhar', , 'sinal'] }, 1000000), null,
    'buraco no meio do prefixo nao restaura');
});

t('tetos semanticos: acima rejeita, no teto aceita, rumo normaliza (C5)', () => {
  const base = { versao: SAVE_MISSAO_VERSAO, concluidas: ['olhar'], posicao: [0, 60, 0] };
  assert.equal(validarSaveMissao({ ...base, duracaoMs: TETO_DURACAO_SAVE_MS + 1 }), null);
  assert.equal(validarSaveMissao({ ...base, duracaoMs: -1 }), null);
  assert.ok(validarSaveMissao({ ...base, duracaoMs: TETO_DURACAO_SAVE_MS }));
  const entregue = { ...base, sinal: 'verde',
    concluidas: ['olhar', 'juncao', 'sinal', 'lacerda', 'mercado'] };
  assert.equal(validarSaveMissao({ ...entregue, entregaAtivaMs: 25 * 3600000 }), null);
  assert.ok(validarSaveMissao({ ...entregue, duracaoMs: TETO_DURACAO_SAVE_MS, entregaAtivaMs: TETO_DURACAO_SAVE_MS }));
  assert.equal(validarSaveMissao({ ...base, distanciaPercorridaM: TETO_DISTANCIA_SAVE_M + 1 }), null);
  assert.ok(validarSaveMissao({ ...base, distanciaPercorridaM: TETO_DISTANCIA_SAVE_M }));
  assert.equal(validarSaveMissao({ ...base, eventos: { batidas: TETO_EVENTOS_SAVE + 1 } }), null);
  assert.ok(validarSaveMissao({ ...base, eventos: { batidas: TETO_EVENTOS_SAVE } }));
  const rumo = validarSaveMissao({ ...base, headingRad: Math.PI * 3 });
  assert.ok(Math.abs(Math.abs(rumo.headingRad) - Math.PI) < 1e-9,
    'heading normalizado p/ [-pi, pi]');
  assert.equal(validarSaveMissao({ ...base, headingRad: 1e308 }).headingRad,
    null, 'rumo absurdo nao fabrica direcao p/ o restore');
});

t('resolverPosicaoRestore: sem suporte spawn, y divergente chao (C5)', () => {
  const spawn = [0, 68, 0];
  assert.deepEqual(
    resolverPosicaoRestore([4000, 400, 4000],
      { suportado: () => false, alturaChao: () => null, spawn }),
    { posicao: spawn, origem: 'spawn-fallback', motivo: 'sem-suporte-no-dado-carregado' });
  assert.deepEqual(
    resolverPosicaoRestore([10, 400, -20],
      { suportado: () => true, alturaChao: () => 68, spawn }),
    { posicao: [10, 68, -20], origem: 'save-y-corrigido', motivo: 'y-divergente-do-chao' });
  assert.deepEqual(
    resolverPosicaoRestore([10, 68.5, -20],
      { suportado: () => true, alturaChao: () => 68, spawn }),
    { posicao: [10, 68.5, -20], origem: 'save', motivo: null });
  // Chao finito fora da regua de posicao (dado malformado) nao
  // teleporta o restore p/ o ceu/subsolo: sem chao utilizavel,
  // vale o y salvo suportado.
  for (const chaoAbsurdo of [10000, -1000, 501, -51]) {
    assert.deepEqual(
      resolverPosicaoRestore([10, 68, -20],
        { suportado: () => true, alturaChao: () => chaoAbsurdo, spawn }),
      { posicao: [10, 68, -20], origem: 'save', motivo: null },
      `chao absurdo ${chaoAbsurdo} nao corrige o y`);
  }
  // Suporte so com booleano de verdade: 'false'/1/objeto truthy do
  // checker nao prova chao — sem prova, spawn declarado (mesma
  // regua isWaterAt/hullClear do restore aquatico).
  for (const coagido of ['false', 'true', 1, [], {}]) {
    assert.deepEqual(
      resolverPosicaoRestore([10, 68, -20],
        { suportado: () => coagido, alturaChao: () => 68, spawn }),
      { posicao: spawn, origem: 'spawn-fallback', motivo: 'sem-suporte-no-dado-carregado' },
      `suporte coagido ${JSON.stringify(coagido)} nao prova chao`);
  }
  // Opcoes/entrada null nao lancam TypeError cru na desestruturacao:
  // montar devolve o null de save invalido e o resolver nomeia a
  // falta de suporte/spawn no erro declarado.
  assert.equal(montarSaveMissao(null), null);
  assert.throws(() => resolverPosicaoRestore([10, 68, -20], null),
    /sem suporte e spawn invalido/);
  assert.throws(() => resolverPosicaoRestore(null, null),
    /posicao e spawn invalidos/);
});

t('schema: array nao e objeto e salvoEm absurdo vira null', () => {
  const base = { versao: SAVE_MISSAO_VERSAO, concluidas: ['olhar'], posicao: [0, 60, 0] };
  assert.equal(validarSaveMissao([]), null);
  assert.equal(validarSaveMissao({ ...base, eventos: [1, 2, 3] }), null);
  assert.equal(validarSaveMissao({ ...base, checkpoint: [[0, 60, 0]] }), null);
  assert.equal(validarSaveMissao({ ...base, checkpoint: 'spawn' }), null);
  assert.equal(validarSaveMissao({ ...base, salvoEm: -5 }).salvoEm, null);
  assert.equal(validarSaveMissao({ ...base, salvoEm: 99999999999999 }).salvoEm, null);
  assert.equal(validarSaveMissao({ ...base, salvoEm: 1797530000000 }).salvoEm, 1797530000000);
});


t('contexto veiculo/barco exige rumo e checkpoint preserva etapaId', () => {
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 60, 0], contexto: 'veiculo',
    veiculoPosicao: [1, 60, 1] }), null, 'veiculo sem rumo nao nasce com rumo inventado');
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [-300, 0.9, -300], contexto: 'barco',
    barcoPosicao: [-300, 0.53, -300] }), null, 'barco sem rumo idem');
  const s = montarSaveMissao({ concluidas: ['olhar'], posicao: [0, 60, 0],
    checkpoint: { etapaId: 'juncao', posicao: [5, 61, 5] } });
  assert.deepEqual(s.checkpoint, { etapaId: 'juncao', posicao: [5, 61, 5] });
  assert.equal(montarSaveMissao({ concluidas: ['olhar'], posicao: [0, 60, 0],
    checkpoint: { etapaId: 'inventada', posicao: [5, 61, 5] } }), null);
  assert.equal(resumoSaveMissao(s, -50).pontos, null, 'pontos negativos nao viram cartao');
  assert.equal(resumoSaveMissao(s, 1e12).pontos, null,
    'pontos absurdos nao viram bilhoes no cartao');
  // Fracionario nao e numero que o recalculo produza (etapas/bonus/
  // penalidades inteiros): nao anuncia "10.5 pts salvos" no cartao,
  // e o inteiro valido segue exato.
  assert.equal(resumoSaveMissao(s, 10.5).pontos, null,
    'pontos fracionarios nao viram cartao');
  assert.ok(!resumoSaveMissao(s, 10.5).texto.includes('pts salvos'),
    'texto sem pontos fracionarios prometidos');
  assert.equal(resumoSaveMissao(s, 10).pontos, 10,
    'pontos inteiros recalculados seguem no cartao');
  // Teto do progresso, nao do modo: so olhar concluido recalcula
  // no maximo 10 — o teto do modo anunciava 110/1035 pts salvos
  // na Juncao. Acima do progresso nao vira cartao; o maximo
  // real deste save segue exato.
  for (const pontos of [11, 110, 1035, 99999]) {
    assert.equal(resumoSaveMissao(s, pontos).pontos, null,
      `pontos recalculados de ${pontos} acima do progresso nao viram cartao`);
    assert.ok(!resumoSaveMissao(s, pontos).texto.includes('pts salvos'));
  }
  // Retorno curto: retorno/bonus ainda nao pagaram, o maximo e a
  // soma das concluidas (110/60/60), nao os 310 do modo inteiro.
  for (const [concluidas, maximo] of [
    [['olhar', 'juncao', 'sinal'], 110], [['olhar', 'sinal'], 60],
    [['olhar', 'juncao'], 60]]) {
    const curta = { etapaId: 'retorno', concluidas };
    for (const pontos of [maximo + 1, 310, 999]) {
      assert.equal(resumoSaveMissao(curta, pontos).pontos, null,
        `curta definitiva nao anuncia ${pontos} pts salvos`);
      assert.ok(!resumoSaveMissao(curta, pontos).texto.includes('pts salvos'));
    }
    assert.equal(resumoSaveMissao(curta, maximo).pontos, maximo,
      'maximo real do progresso curto segue no cartao');
  }
  // Retorno da completa sem concluir: maximo 410 (etapas ate o
  // mercado); extra pendente com retorno concluido: 935 (etapas
  // + conclusao + variaveis), nunca os 1035 do extra concluido,
  // que nao mora em save nenhum.
  const retornoCompleta = { etapaId: 'retorno',
    concluidas: ['olhar', 'juncao', 'sinal', 'lacerda', 'mercado'] };
  assert.equal(resumoSaveMissao(retornoCompleta, 410).pontos, 410,
    'maximo real do retorno da completa segue no cartao');
  assert.equal(resumoSaveMissao(retornoCompleta, 1035).pontos, null,
    'retorno da completa nao anuncia pontos do futuro');
  const extra = { etapaId: 'extra-palacio',
    concluidas: ['olhar', 'juncao', 'sinal', 'lacerda', 'mercado', 'retorno'] };
  assert.equal(resumoSaveMissao(extra, 935).pontos, 935,
    'maximo real da extra pendente segue no cartao');
  assert.equal(resumoSaveMissao(extra, 1035).pontos, null,
    'extra pendente nao anuncia os pontos dela mesma');
  assert.equal(resumoSaveMissao({ etapaId: 'juncao' }), null,
    'save sem concluidas nao lanca nem vira cartao');
  assert.equal(resumoSaveMissao({ etapaId: 'inventada', concluidas: [] }), null,
    'etapa desconhecida nao vira cartao');
  for (const etapaId of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(resumoSaveMissao({ etapaId, concluidas: [] }), null,
      `etapa herdada do prototipo (${etapaId}) nao vira cartao`);
  }
  // Coerencia etapa x concluidas: extra sem concluir a principal nao
  // anuncia missao concluida; prefixo furado/etapa atrasada idem.
  assert.equal(resumoSaveMissao({ etapaId: 'extra-palacio', concluidas: [] }), null,
    'extra sem concluir nao fabrica missao principal concluida');
  assert.equal(resumoSaveMissao({ etapaId: 'mercado', concluidas: ['olhar'] }, 500), null,
    'etapa adiantada sem prefixo nao vira cartao com pontos');
  assert.equal(resumoSaveMissao({ etapaId: 'olhar',
    concluidas: ['olhar', 'juncao', 'sinal', 'lacerda', 'mercado', 'retorno'] }), null,
    'etapa inicial com tudo concluido nao vira etapa 6/6');
  assert.equal(resumoSaveMissao({ etapaId: 'juncao', concluidas: ['juncao'] }), null,
    'concluidas fora de ordem nao e prefixo');
  assert.equal(resumoSaveMissao({ etapaId: 'juncao', concluidas: ['olhar'],
    contexto: 'inventado' }), null, 'contexto inventado nao vira cartao');
  // Contexto fora de 'ape' promete retomada no carro/barco/agua:
  // sem posicao/pose na regua da validacao, nao vira cartao (o save
  // validado sempre traz os dois; resumo so de etapa a pe segue).
  for (const save of [
    { etapaId: 'olhar', concluidas: [], contexto: 'barco' },
    { etapaId: 'olhar', concluidas: [], contexto: 'agua' },
    { etapaId: 'olhar', concluidas: [], contexto: 'veiculo', posicao: [0, 60, 0] },
    { etapaId: 'olhar', concluidas: [], contexto: 'barco', posicao: [0, 0, 0],
      barcoPosicao: [4000, 0, 0], barcoHeadingRad: 0 },
    { etapaId: 'olhar', concluidas: [], contexto: 'veiculo', posicao: [0, 60, 0],
      veiculoPosicao: [2, 60, 0], veiculoHeadingRad: 1e308 },
  ]) {
    assert.equal(resumoSaveMissao(save), null,
      `contexto ${save.contexto} sem pose valida nao promete retomada`);
  }
  assert.ok(resumoSaveMissao({ etapaId: 'olhar', concluidas: [] }),
    'resumo so de etapa a pe, sem posicao, segue no cartao');
  assert.ok(resumoSaveMissao({ etapaId: 'extra-palacio',
    concluidas: ['olhar', 'juncao', 'sinal', 'lacerda', 'mercado', 'retorno'] })
    .texto.includes('extra opcional'), 'extra legitimo segue no cartao');
  // Total da sequencia real, nao fixo em 6: retorno da curta e a
  // ultima etapa (4/4, como no painel), completa sem Juncao e 3/5;
  // prefixo ambiguo (completa ou curta) nao promete total.
  const curta = resumoSaveMissao({ etapaId: 'retorno',
    concluidas: ['olhar', 'juncao', 'sinal'] });
  assert.equal(curta.total, 4);
  assert.ok(curta.texto.includes('etapa 4/4'), 'curta nao promete etapa 4/6');
  const semJuncao = resumoSaveMissao({ etapaId: 'lacerda',
    concluidas: ['olhar', 'sinal'] });
  assert.equal(semJuncao.total, 5);
  assert.ok(semJuncao.texto.includes('etapa 3/5'));
  const ambiguo = resumoSaveMissao({ etapaId: 'sinal',
    concluidas: ['olhar', 'juncao'] });
  assert.equal(ambiguo.total, null);
  assert.ok(ambiguo.texto.includes('etapa 3 (')
    && !ambiguo.texto.includes('/6'), 'ambiguo nao inventa total');
});

t('semantica cruzada: checkpoint futuro/bonus prematuro/pose longe rejeitam', () => {
  const base = { versao: SAVE_MISSAO_VERSAO, concluidas: ['olhar'], posicao: [0, 60, 0] };
  assert.equal(validarSaveMissao({ ...base,
    checkpoint: { etapaId: 'extra-palacio', posicao: [5, 61, 5] } }), null,
    'checkpoint de etapa futura teleportaria o reset');
  assert.equal(validarSaveMissao({ ...base, sinal: 'verde' }), null,
    'sinal avaliado antes da etapa sinal e bonus fabricado');
  assert.equal(validarSaveMissao({ ...base, entregaAtivaMs: 1000 }), null,
    'entrega antes do mercado idem');
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 0, 0], contexto: 'barco',
    barcoPosicao: [4000, 0, 4000], barcoHeadingRad: 0 }), null,
    'jogador a km do barco nao e a bordo');
  assert.equal(montarSaveMissao({ concluidas: [], posicao: [0, 60, 0], contexto: 'veiculo',
    veiculoPosicao: [4000, 60, 0], veiculoHeadingRad: 0 }), null);
  // Resolver defensivo: posicao/suporte quebrados caem p/ o spawn.
  const spawn = [0, 68, 0];
  assert.deepEqual(resolverPosicaoRestore(null,
    { suportado: () => true, alturaChao: () => 68, spawn }).posicao, spawn);
  assert.deepEqual(resolverPosicaoRestore([10, 68, 0],
    { suportado: () => { throw new Error('dado'); }, alturaChao: () => 68, spawn }).posicao, spawn);
  assert.deepEqual(resolverPosicaoRestore([10, 68, 0],
    { suportado: () => true, alturaChao: () => { throw new Error('dado'); }, spawn }).posicao,
    [10, 68, 0], 'altura quebrada nao derruba posicao suportada');
});

t('coerencia: vermelho/entrega/waypoint incompativeis rejeitam', () => {
  const base = { versao: SAVE_MISSAO_VERSAO, concluidas: ['olhar'], posicao: [0, 60, 0] };
  assert.equal(validarSaveMissao({ ...base, eventos: { vermelhos: 1 } }), null,
    'vermelho sem avaliacao vermelha');
  assert.equal(validarSaveMissao({ ...base,
    concluidas: ['olhar', 'juncao', 'sinal'], sinal: 'verde',
    eventos: { vermelhos: 1 } }), null, 'verde + vermelho pagava os dois');
  assert.equal(validarSaveMissao({ ...base,
    concluidas: ['olhar', 'juncao', 'sinal'], sinal: 'vermelho',
    eventos: { vermelhos: 2 } }), null, 'vermelho so acontece uma vez');
  // Tutorial curto: vermelho sem penalidade/evento e legitimo.
  assert.ok(validarSaveMissao({ ...base, etapaId: 'retorno',
    concluidas: ['olhar', 'juncao', 'sinal'], sinal: 'vermelho' }));
  // Ja na descida o produtor grava o evento junto da avaliacao:
  // vermelho sem evento escapava da penalidade no restore, e
  // evento de batida/queda no retorno curto (sem mercado)
  // penalizava uma missao sem conflito no recalculo.
  assert.equal(validarSaveMissao({ ...base, etapaId: 'lacerda',
    concluidas: ['olhar', 'juncao', 'sinal'], sinal: 'vermelho' }), null,
    'vermelho na descida sem evento escapa da penalidade');
  assert.ok(validarSaveMissao({ ...base, etapaId: 'lacerda',
    concluidas: ['olhar', 'juncao', 'sinal'], sinal: 'vermelho',
    eventos: { vermelhos: 1 } }),
    'vermelho na descida com evento segue valido');
  assert.equal(validarSaveMissao({ ...base, etapaId: 'retorno',
    concluidas: ['olhar', 'juncao', 'sinal'], sinal: 'verde',
    eventos: { batidas: 1 } }), null,
    'batida no tutorial curto penaliza sem conflito');
  assert.equal(validarSaveMissao({ ...base, etapaId: 'retorno',
    concluidas: ['olhar', 'juncao', 'sinal'], sinal: 'vermelho',
    eventos: { vermelhos: 1 } }), null,
    'evento vermelho no tutorial curto idem');
  // Etapa inicial ambigua pode ser a completa: evento segue
  // aceito ate o modo ficar definitivo.
  assert.ok(validarSaveMissao({ ...base,
    concluidas: ['olhar'], eventos: { batidas: 1 } }));
  assert.equal(validarSaveMissao({ ...base, waypointIndice: 3 }), null,
    'waypoint em etapa sem rota');
  // Retorno do tutorial curto nao tem rota (waypoints vazios no
  // produtor): indice > 0 sem mercado e save impossivel, nas
  // sequencias com e sem Juncao/Sinal. Retorno da completa, apos
  // a entrega, segue com waypoint valido.
  assert.equal(validarSaveMissao({ ...base, etapaId: 'retorno',
    concluidas: ['olhar', 'juncao', 'sinal'], sinal: 'verde',
    waypointIndice: 3 }), null,
    'waypoint no retorno curto sem rota');
  assert.equal(validarSaveMissao({ ...base, etapaId: 'retorno',
    concluidas: ['olhar', 'sinal'], sinal: 'verde',
    waypointIndice: 3 }), null,
    'waypoint no retorno curto sem Juncao idem');
  assert.equal(validarSaveMissao({ ...base, etapaId: 'retorno',
    concluidas: ['olhar', 'juncao'], waypointIndice: 3 }), null,
    'waypoint no retorno curto sem Sinal idem');
  assert.ok(validarSaveMissao({ ...base, etapaId: 'retorno',
    concluidas: ['olhar', 'juncao', 'sinal'], sinal: 'verde',
    waypointIndice: 0 }), 'retorno curto com waypoint 0 segue valido');
  const entregue = { ...base, duracaoMs: 1000, sinal: 'verde',
    concluidas: ['olhar', 'juncao', 'sinal', 'lacerda', 'mercado'] };
  assert.equal(validarSaveMissao({ ...entregue, entregaAtivaMs: 2000 }), null,
    'entrega depois do tempo ativo total');
  // Inverso da coerencia: etapa concluida sem o registro que o
  // produtor grava no mesmo update (avaliacao do sinal / instante
  // da entrega) e save quebrado — restore declarava entrega no
  // prazo sem instante nenhum.
  assert.equal(validarSaveMissao({ ...base,
    concluidas: ['olhar', 'juncao', 'sinal'] }), null,
    'sinal concluido sem avaliacao');
  assert.equal(validarSaveMissao(entregue), null,
    'mercado concluido sem instante da entrega');
  assert.ok(validarSaveMissao({ ...entregue, entregaAtivaMs: 1000 }),
    'entrega registrada no teto da duracao segue valida');
  assert.equal(validarSaveMissao({ ...entregue, entregaAtivaMs: 1000,
    waypointIndice: 3 })?.waypointIndice, 3,
    'waypoint no retorno da completa segue valido');
});

t('tutorial curto salva no retorno (sequencia sem descida)', () => {
  // Sem rota/marcos distantes as etapas sao olhar/juncao/sinal/retorno:
  // a regua antiga derivava etapa 'lacerda' e tratava o checkpoint
  // 'retorno' como futura, e o autosave da ultima etapa voltava null.
  const curta = montarSaveMissao({
    concluidas: ['olhar', 'juncao', 'sinal'], posicao: [20, 0, 0],
    duracaoMs: 300, sinal: 'nao-avaliado',
    checkpoint: { etapaId: 'retorno', posicao: [20, 0, 0] } });
  assert.equal(curta.etapaId, 'retorno',
    'checkpoint desambigua curta x completa sem etapaId explicita');
  // Checkpoint ausente ou ainda na etapa concluida nao desambigua:
  // vermelho sem o evento so e legitimo na curta, entao a
  // coerencia sinal/eventos deriva o retorno — derivar 'lacerda'
  // rejeitava o autosave curto inteiro (vermelho na descida sem
  // evento). Com o evento, a evidencia e da completa e a
  // derivacao canonica segue valendo.
  for (const checkpoint of [null,
    { etapaId: 'sinal', posicao: [20, 0, 0] }])
    assert.equal(montarSaveMissao({
      concluidas: ['olhar', 'juncao', 'sinal'], posicao: [20, 0, 0],
      duracaoMs: 300, sinal: 'vermelho', checkpoint })?.etapaId,
    'retorno', 'vermelho sem evento desambigua a curta sem checkpoint');
  assert.equal(montarSaveMissao({
    concluidas: ['olhar', 'sinal'], posicao: [20, 0, 0],
    sinal: 'vermelho', checkpoint: null })?.etapaId, 'retorno',
  'curta sem Juncao idem');
  // Completa sem Juncao sem checkpoint desambiguador: derivar pela
  // posicao na sequencia com Juncao repetia a etapa concluida
  // ('sinal'/'lacerda') e o autosave inteiro voltava null, embora
  // a proxima fosse inequivoca (mercado/retorno) ou a preferencia
  // canonica pela completa decidisse (lacerda x retorno curto).
  for (const checkpoint of [null,
    { etapaId: 'lacerda', posicao: [20, 0, 0] }])
    assert.equal(montarSaveMissao({
      concluidas: ['olhar', 'sinal', 'lacerda'], posicao: [20, 0, 0],
      sinal: 'verde', checkpoint })?.etapaId, 'mercado',
    'sem Juncao apos a descida deriva mercado sem checkpoint');
  assert.equal(montarSaveMissao({
    concluidas: ['olhar', 'sinal', 'lacerda', 'mercado'],
    posicao: [20, 0, 0], sinal: 'verde', duracaoMs: 1000,
    entregaAtivaMs: 500, checkpoint: null })?.etapaId, 'retorno',
  'sem Juncao apos a entrega deriva retorno sem checkpoint');
  assert.equal(montarSaveMissao({
    concluidas: ['olhar', 'sinal'], posicao: [20, 0, 0],
    sinal: 'verde', checkpoint: null })?.etapaId, 'lacerda',
  'sem Juncao apos o sinal prefere a descida, como o prefixo com Juncao');
  assert.equal(montarSaveMissao({
    concluidas: ['olhar', 'juncao', 'sinal'], posicao: [20, 0, 0],
    sinal: 'vermelho', eventos: { vermelhos: 1 },
    checkpoint: null })?.etapaId, 'lacerda',
  'vermelho com evento segue derivando a descida');
  assert.ok(resumoSaveMissao(curta).texto.includes('Volte ao Início'),
    'cartao do menu aceita a mesma sequencia');
  // Sem Juncao ou sem Sinal no dado, idem (etapas omitidas no meio).
  assert.equal(montarSaveMissao({ concluidas: ['olhar'], posicao: [0, 0, 0],
    checkpoint: { etapaId: 'sinal', posicao: [0, 0, 0] } }).etapaId, 'sinal');
  assert.equal(montarSaveMissao({ concluidas: ['olhar', 'juncao'],
    posicao: [10, 0, 0],
    checkpoint: { etapaId: 'retorno', posicao: [10, 0, 0] } }).etapaId, 'retorno');
  // Lista fechada: pulo inventado nao vira sequencia valida.
  assert.equal(validarSaveMissao({ versao: SAVE_MISSAO_VERSAO,
    concluidas: ['olhar'], etapaId: 'retorno', posicao: [0, 0, 0] }), null,
    'olhar -> retorno nao e sequencia da missao');
  assert.equal(validarSaveMissao({ versao: SAVE_MISSAO_VERSAO,
    concluidas: ['olhar', 'retorno'], etapaId: 'extra-palacio',
    posicao: [0, 0, 0] }), null, 'retorno sem o meio nao fabrica extra');
  assert.equal(validarSaveMissao({ versao: SAVE_MISSAO_VERSAO,
    concluidas: ['olhar', 'juncao', 'sinal'], etapaId: 'retorno',
    posicao: [20, 0, 0], sinal: 'verde',
    checkpoint: { etapaId: 'extra-palacio', posicao: [20, 0, 0] } }), null,
    'checkpoint futuro segue rejeitado na curta');
  // Checkpoint de etapa que a sequencia desta sessao nem tem (descida
  // na curta, etapa omitida na completa) tambem nao entra: a regua
  // antiga comparava so com a sequencia completa e o R/reset
  // teleportaria p/ lacerda/mercado num tutorial sem descida.
  assert.equal(validarSaveMissao({ versao: SAVE_MISSAO_VERSAO,
    concluidas: ['olhar', 'juncao', 'sinal'], etapaId: 'retorno',
    posicao: [20, 0, 0], sinal: 'verde',
    checkpoint: { etapaId: 'mercado', posicao: [100, 0, 100] } }), null,
    'checkpoint de mercado nao existe no tutorial curto');
  assert.equal(validarSaveMissao({ versao: SAVE_MISSAO_VERSAO,
    concluidas: ['olhar', 'sinal'], etapaId: 'lacerda',
    posicao: [0, 0, 0], sinal: 'verde',
    checkpoint: { etapaId: 'juncao', posicao: [100, 0, 100] } }), null,
    'checkpoint da Juncao omitida nao entra na completa sem Juncao');
  assert.ok(validarSaveMissao({ versao: SAVE_MISSAO_VERSAO,
    concluidas: ['olhar', 'juncao', 'sinal'], etapaId: 'retorno',
    posicao: [20, 0, 0], sinal: 'verde',
    checkpoint: { etapaId: 'sinal', posicao: [10, 0, 0] } }),
    'checkpoint de etapa concluida da curta segue valido');
  // Completa inalterada: mesmo prefixo sem checkpoint deriva lacerda.
  assert.equal(montarSaveMissao({
    concluidas: ['olhar', 'juncao', 'sinal'], posicao: [20, 0, 0],
    sinal: 'nao-avaliado' }).etapaId, 'lacerda');
});

t('getter hostil/mutante e proxy revogado nao derrubam o save', () => {
  // Elo restante da regua de objetivo/marcos/ajuda/pausa: campo
  // ilegivel lancava em validar/migrar/montar/resumo/gravar em vez
  // do null/false declarado. Essencial ilegivel reprova; metadado
  // opcional ilegivel vale ausente e o campo sao ao lado segue.
  const hostil = (chave, base = {}) => Object.defineProperty(base, chave, {
    get() { throw new Error('getter'); },
  });
  const valido = { versao: SAVE_MISSAO_VERSAO, etapaId: 'juncao',
    concluidas: ['olhar'], posicao: [0, 10, 0] };
  assert.equal(validarSaveMissao(hostil('concluidas',
    { versao: SAVE_MISSAO_VERSAO, posicao: [0, 10, 0] })), null);
  assert.equal(validarSaveMissao(hostil('versao')), null);
  assert.equal(validarSaveMissao({ ...valido,
    checkpoint: hostil('posicao', { etapaId: 'juncao' }) }), null);
  const semHeading = validarSaveMissao(hostil('headingRad', { ...valido }));
  assert.equal(semHeading.etapaId, 'juncao', 'opcional ilegivel nao perde o save');
  assert.equal(semHeading.headingRad, null);
  assert.deepEqual(validarSaveMissao({ ...valido,
    eventos: hostil('batidas', { quedas: 2 }) }).eventos,
    { batidas: 0, quedas: 2, vermelhos: 0 }, 'evento sao ao lado segue');
  assert.equal(migrarSaveV1(hostil('concluidas', { versao: 1 })), null);
  assert.equal(montarSaveMissao(hostil('posicao',
    { concluidas: ['olhar'], etapaId: 'juncao' })), null);
  assert.equal(montarSaveMissao({ posicao: [0, 60, 0] }).etapaId, 'olhar',
    'default de concluidas segue valendo');
  assert.equal(montarSaveMissao({ concluidas: null, posicao: [0, 60, 0] }), null,
    'null explicito nao vira default');
  assert.equal(resumoSaveMissao(hostil('concluidas', { etapaId: 'juncao' })), null);
  assert.equal(resumoSaveMissao({ concluidas: [], etapaId: Object.create(null) }), null,
    'etapa nao-texto nao lanca no hasOwn');
  assert.equal(gravarSaveMissao({ setItem() {} }, hostil('versao')), false);
  const posHostil = [0, 10, 0];
  Object.defineProperty(posHostil, '1', { get() { throw new Error('y'); } });
  assert.equal(posicaoValidaSave(posHostil), null);
  assert.deepEqual(posicaoValidaSave([0, 10, 0]), [0, 10, 0]);
  assert.throws(() => resolverPosicaoRestore([0, 10, 0], hostil('spawn')),
    /sem suporte e spawn invalido/, 'spawn ilegivel cai no erro declarado');
  const revogado = Proxy.revocable({}, {});
  revogado.revoke();
  assert.equal(validarSaveMissao(revogado.proxy), null);
  const listaRevogada = Proxy.revocable([], {});
  listaRevogada.revoke();
  assert.equal(resumoSaveMissao({ concluidas: listaRevogada.proxy, etapaId: 'olhar' }), null);
  // Mutante lido uma vez so: valida e grava a mesma fotografia.
  let leituras = 0;
  const mutante = { versao: SAVE_MISSAO_VERSAO, etapaId: 'juncao',
    posicao: [0, 10, 0],
    get concluidas() { leituras++; return leituras === 1 ? ['olhar'] : ['olhar', 'juncao']; } };
  const fotografado = validarSaveMissao(mutante);
  assert.deepEqual(fotografado.concluidas, ['olhar']);
  assert.equal(leituras, 1, 'concluidas lido uma vez so');
  // Caminho valido inalterado.
  assert.equal(validarSaveMissao(valido).etapaId, 'juncao');
  assert.equal(resumoSaveMissao({ concluidas: ['olhar'], etapaId: 'juncao' }).indice, 2);
});

console.log(`test-save-missao: ${passou}/${passou} ok`);
