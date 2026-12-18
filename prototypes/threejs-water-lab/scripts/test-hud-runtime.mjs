import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {aplicarHudRuntime, formatarHudRuntime} from '../src/hudRuntime.js';

let ok = 0;
const teste = (nome, fn) => { fn(); ok++; console.log(`ok ${ok} - ${nome}`); };

const base = {
  release: '3e58da4851e283b1bf92',
  omittedAssets: [],
  streaming: {loaded: 11, total: 50, pending: 2, errors: [], ready: true, groundReady: true},
  trafficGate: {terrainReview: false, optIn: false, enabled: true},
  carAsset: {loaded: true, fallback: false, reason: null},
  player: {grounded: true, falls: 0},
  render: {fps: 30, calls: 2107, triangles: 967000},
  water: {enabled: false},
  vehicle: {enabled: false},
  pedestrianGraph: {enabled: false},
};

teste('runtime saudável = ok, com release/setores/chão', () => {
  const hud = formatarHudRuntime(base);
  assert.equal(hud.nivel, 'ok');
  assert.match(hud.linhas[0], /release 3e58da4851e283b1bf92 · setores 11\/50 · chão pronto sim/);
  assert.match(hud.linhas.join('\n'), /carro asset real carregado/);
  assert.match(hud.linhas.join('\n'), /967k tri/);
});

teste('terrain_review + fallback LFS + ônibus omitido = atenção declarada', () => {
  const hud = formatarHudRuntime({
    ...base,
    omittedAssets: ['vehicle'],
    trafficGate: {terrainReview: true, optIn: true, enabled: true},
    carAsset: {loaded: false, fallback: true, reason: 'ponteiro Git LFS não materializado (132 B)'},
  });
  assert.equal(hud.nivel, 'atencao');
  const texto = hud.linhas.join('\n');
  assert.match(texto, /terrain_review \(não aprovado\) · tráfego experimental ligado/);
  assert.match(texto, /carro FALLBACK declarado · ponteiro Git LFS/);
  assert.match(texto, /omitido do pacote: vehicle/);
});

teste('erro de setor e contexto perdido = erro', () => {
  assert.equal(formatarHudRuntime({...base, streaming: {...base.streaming, errors: [['city-cell-0-0', '404']]}}).nivel, 'erro');
  const hud = formatarHudRuntime({...base, contextLost: true});
  assert.equal(hud.nivel, 'erro');
  assert.match(hud.linhas.join('\n'), /contexto WebGL perdido/);
});

teste('erro de hook aparece e buraco esparso nao inventa erro de setor', () => {
  // Sonda: hookErrors de getStats nao era lido (hook quebrado com
  // painel 'ok'); errors esparso/null contava pelo length e punha
  // 'erro' sem setor falhado. Hook nao derruba carga: atencao.
  const hook = formatarHudRuntime({...base, streaming: {...base.streaming,
    hookErrors: [{id: 'city-cell-0-0', fase: 'onLoaded', erro: 'caustica quebrou'}]}});
  assert.equal(hook.nivel, 'atencao');
  assert.match(hook.linhas.join('\n'), /ERROS de hook de setor: 1/);
  const esparso = formatarHudRuntime({...base, streaming: {...base.streaming,
    errors: new Array(3), hookErrors: [null, , {fase: 'onLoaded'}]}});
  assert.equal(esparso.nivel, 'ok');
  assert.doesNotMatch(esparso.linhas.join('\n'), /ERROS/);
  const real = formatarHudRuntime({...base, streaming: {...base.streaming,
    errors: [null, ['city-cell-0-0', '404']]}});
  assert.equal(real.nivel, 'erro');
  assert.match(real.linhas.join('\n'), /ERROS de setor: 1/);
});

teste('chão não pronto = atenção, sem fingir pronto', () => {
  const hud = formatarHudRuntime({...base, streaming: {...base.streaming, groundReady: false, ready: false}});
  assert.equal(hud.nivel, 'atencao');
  assert.match(hud.linhas[0], /chão pronto não · pronto não/);
  // Chao pronto mas streaming nao pronto (setor visual/residente
  // faltando: ready = chao + residente + visual no produtor)
  // tambem e atencao — a linha dizia "pronto nao" com nivel ok.
  const visual = formatarHudRuntime({...base,
    streaming: {...base.streaming, groundReady: true, ready: false}});
  assert.equal(visual.nivel, 'atencao');
  assert.match(visual.linhas[0], /chão pronto sim · pronto não/);
  // Pronto de verdade segue ok exato (base) e 'false' em string
  // nao e o booleano do produtor (simNao ja declara '—').
  assert.equal(formatarHudRuntime(base).nivel, 'ok');
  assert.equal(formatarHudRuntime({...base,
    streaming: {...base.streaming, ready: 'false'}}).nivel, 'ok');
});

teste('snapshot vazio/ausente não quebra nem inventa número', () => {
  for (const entrada of [undefined, null, {}]) {
    const hud = formatarHudRuntime(entrada);
    assert.ok(hud.linhas.length >= 3);
    assert.match(hud.linhas[0], /release — · setores —\/—/);
  }
});

teste('tráfego desligado declara motivo do carro', () => {
  const hud = formatarHudRuntime({
    ...base,
    trafficGate: {terrainReview: true, optIn: false, enabled: false},
    carAsset: {loaded: false, fallback: false, reason: 'trafego desligado (terrain_review sem ?traffic=1)'},
  });
  assert.match(hud.linhas.join('\n'), /tráfego pausado/);
  assert.match(hud.linhas.join('\n'), /carro trafego desligado/);
});

teste('extras só aparecem ligados (água/veículo/NPC real)', () => {
  const hud = formatarHudRuntime({
    ...base,
    water: {enabled: true, mode: 'NADANDO'},
    vehicle: {enabled: true, occupied: true},
    pedestrianGraph: {enabled: true, fonte: 'real'},
  });
  assert.match(hud.linhas.join('\n'), /água NADANDO · veículo ocupado · NPC grafo real/);
  assert.doesNotMatch(formatarHudRuntime(base).linhas.join('\n'), /água|veículo ocupado/);
});

teste('aplicarHudRuntime escreve texto e nível no elemento', () => {
  const el = {textContent: '', dataset: {}};
  const hud = aplicarHudRuntime(el, base);
  assert.equal(el.dataset.nivel, 'ok');
  assert.ok(el.textContent.startsWith('Estado do runtime\nrelease '));
  assert.equal(hud.nivel, 'ok');
  assert.equal(aplicarHudRuntime(null, base), null);
});

teste('contrato no repo: main liga HUD, index tem painel, CSS tem níveis', () => {
  const raiz = new URL('../', import.meta.url);
  const main = readFileSync(new URL('src/main.js', raiz), 'utf8');
  const index = readFileSync(new URL('index.html', raiz), 'utf8');
  const css = readFileSync(new URL('src/styles.css', raiz), 'utf8');
  assert.match(main, /aplicarHudRuntime\(document\.querySelector\('#runtime-hud'\),snapshotAtual\)/);
  assert.match(main, /release:manifest\.release/);
  assert.match(main, /omittedAssets:manifest\.omitted_assets/);
  assert.match(main, /getStats\(player\.feet\)/);
  assert.match(index, /id="runtime-hud" data-testid="runtime-hud"/);
  assert.match(css, /#runtime-hud\[data-nivel="atencao"\]/);
  assert.match(css, /#runtime-hud\[data-nivel="erro"\]/);
});

teste('escala adaptativa aparece no HUD quando presente', () => {
  const hud = formatarHudRuntime({...base, render: {...base.render, qualidadeAdaptativa: {escala: 0.7}}});
  assert.match(hud.linhas.join('\n'), /escala 0,70/);
  assert.doesNotMatch(formatarHudRuntime(base).linhas.join('\n'), /escala/);
  // Degraus do produtor (ESCALAS_QUALIDADE 1/0,85/0,7) exatos;
  // escala entre degraus (0,99/0,71) ou abaixo do piso (0,01) e
  // medicao impossivel fingindo degradacao que o adaptativo
  // nunca emite: some, como escala ausente.
  for (const [escala, esperado] of [[1, /escala 1,00/], [0.85, /escala 0,85/]])
    assert.match(formatarHudRuntime({...base,
      render: {...base.render, qualidadeAdaptativa: {escala}}})
      .linhas.join('\n'), esperado);
  for (const escala of [0.99, 0.71, 0.01, '0.7'])
    assert.doesNotMatch(formatarHudRuntime({...base,
      render: {...base.render, qualidadeAdaptativa: {escala}}})
      .linhas.join('\n'), /escala/, `escala ${escala} nao e degrau`);
});

teste('snapshot corrompido nao imprime negativo nem [object Object]', () => {
  const hud = formatarHudRuntime({...base,
    omittedAssets: [{a: 1}, null, 'vehicle'],
    render: {fps: -5, calls: -1, triangles: -5000,
      qualidadeAdaptativa: {escala: -1}}});
  const texto = hud.linhas.join('\n');
  assert.doesNotMatch(texto, /-5 FPS|-1 draw|-5k|object Object|escala -/);
  assert.match(texto, /omitido do pacote: vehicle/);
});

teste('contagem fracionaria/enorme e lista longa nao quebram o painel', () => {
  const hud = formatarHudRuntime({...base,
    streaming: {...base.streaming, loaded: 1e21, pending: 0.5},
    omittedAssets: Array.from({length: 20}, (_, i) => `asset-${i}`),
    render: {fps: 1e21, calls: 2.5, triangles: 1e308,
      qualidadeAdaptativa: {escala: 5}}});
  const texto = hud.linhas.join('\n');
  assert.doesNotMatch(texto, /1e\+|carregando|escala 5/);
  assert.match(texto, /setores >999999\/50/);
  // Quedas/draw calls/triangulos fracionarios tambem sao contagem
  // impossivel (produtor so publica inteiro: falls++ e contagem do
  // renderInfo): arredondar fingia "quedas 1" / "3 draw calls".
  // Declaram '—'; FPS fracionario e taxa legitima e segue
  // arredondando, e contagem inteira segue exata.
  const fracionario = formatarHudRuntime({...base,
    player: {grounded: true, falls: 0.5},
    render: {fps: 24.6, calls: 2.5, triangles: 967500.5}});
  assert.match(fracionario.linhas.join('\n'),
    /quedas — · 25 FPS · — draw calls · — tri/);
  const inteiro = formatarHudRuntime({...base,
    player: {grounded: true, falls: 2},
    render: {fps: 24.6, calls: 2107, triangles: 967500}});
  assert.match(inteiro.linhas.join('\n'),
    /quedas 2 · 25 FPS · 2107 draw calls · 968k tri/);
  assert.match(texto, /omitido do pacote: asset-0, asset-1.*e mais 14/);
  assert.equal(aplicarHudRuntime({textContent: ''}, base).nivel, 'ok',
    'elemento sem dataset nao derruba aplicarHudRuntime');
  // Dataset primitivo truthy ('false'/1) passava no if e a
  // atribuicao lancava TypeError: degrada como sem dataset.
  for (const dataset of ['false', 1, true]) {
    const el = {textContent: '', dataset};
    assert.equal(aplicarHudRuntime(el, base).nivel, 'ok');
    assert.match(el.textContent, /Estado do runtime/);
  }
  // Elemento primitivo truthy idem, um nivel acima do dataset:
  // passava no if e textContent lancava; vale sem painel (null,
  // mesmo contrato do elemento ausente).
  for (const el of ['false', 1, true])
    assert.equal(aplicarHudRuntime(el, base), null);
  // Elemento objeto com textContent/dataset hostil (getter/setter
  // que lanca, congelado) derrubava o aplicar 1x/s no loop:
  // escrita que lanca vale sem DOM e o HUD volta igual.
  const hostis = [
    {get textContent() { throw new Error('boom'); }, dataset: {}},
    {get textContent() { return ''; },
      set textContent(v) { throw new Error('boom'); }, dataset: {}},
    {textContent: '',
      dataset: Object.defineProperty({}, 'nivel',
        {set() { throw new Error('boom'); }})},
    Object.freeze({textContent: '', dataset: Object.freeze({})}),
  ];
  for (const el of hostis)
    assert.equal(aplicarHudRuntime(el, base).nivel, 'ok');
  // Campo sao ao lado do hostil segue escrito: dataset ilegivel
  // nao apaga o texto, texto ilegivel nao apaga o nivel.
  const soTexto = {textContent: '',
    dataset: Object.defineProperty({}, 'nivel',
      {set() { throw new Error('boom'); }})};
  aplicarHudRuntime(soTexto, base);
  assert.match(soTexto.textContent, /Estado do runtime/);
  const soNivel = {get textContent() { throw new Error('boom'); },
    dataset: {}};
  aplicarHudRuntime(soNivel, base);
  assert.equal(soNivel.dataset.nivel, 'ok');
});

teste('rotulo numerico nao-finito nao imprime Infinity/NaN', () => {
  const hud = formatarHudRuntime({...base, release: Infinity,
    water: {enabled: true, mode: NaN},
    pedestrianGraph: {enabled: true, fonte: -Infinity},
    minimapa: {ruaAtual: {nome: Infinity}}});
  assert.doesNotMatch(hud.linhas.join('\n'), /Infinity|NaN/);
});
teste('rotulo em branco/objeto e snapshot contraditorio nao fingem estado', () => {
  // Sonda: release/modo/fonte/nome em branco ou objeto imprimiam
  // "release  · agua  · rua  (nome candidato)"; carro loaded+fallback
  // dizia "asset real carregado" escondendo o fallback; setores
  // 60/50 saia como pronto ok.
  for (const lixo of ['   ', {}]) {
    const hud = formatarHudRuntime({...base, release: lixo,
      carAsset: {loaded: true, fallback: true, reason: lixo},
      water: {enabled: true, mode: lixo},
      pedestrianGraph: {enabled: true, fonte: lixo},
      minimapa: {ruaAtual: {nome: lixo}}});
    const texto = hud.linhas.join('\n');
    assert.match(texto, /release — ·/);
    assert.match(texto, /carro FALLBACK declarado · sem motivo/);
    assert.doesNotMatch(texto, /asset real carregado/);
    assert.match(texto, /água ligada · NPC grafo real/);
    assert.doesNotMatch(texto, /rua .*nome candidato/);
    assert.equal(hud.nivel, 'atencao');
  }
  assert.doesNotMatch(formatarHudRuntime({...base,
    minimapa: {ruaAtual: {nome: 123}}}).linhas.join('\n'),
    /rua 123/, 'nome numerico nao e nome de rua');
  const setores = formatarHudRuntime({...base,
    streaming: {...base.streaming, loaded: 60, total: 50}});
  assert.match(setores.linhas[0], /setores 60\/50 \(inconsistente\)/);
  assert.equal(setores.nivel, 'atencao');
  // Pending e subconjunto dos nao-carregados (getStats): 999
  // carregando em 11/50 e contraditorio igual, nao nivel ok.
  // No limite exato (11+39=50) segue sao, sem inconsistente.
  const pendente = formatarHudRuntime({...base,
    streaming: {...base.streaming, loaded: 11, total: 50, pending: 999}});
  assert.match(pendente.linhas[0], /setores 11\/50 \(inconsistente\)/);
  assert.equal(pendente.nivel, 'atencao');
  const noLimite = formatarHudRuntime({...base,
    streaming: {...base.streaming, loaded: 11, total: 50, pending: 39}});
  assert.doesNotMatch(noLimite.linhas[0], /inconsistente/);
  assert.equal(noLimite.nivel, 'ok');
  // Contagem de setores presente mas impossivel (o produtor so
  // publica inteiro >= 0): negativa/fracionaria/texto arredondava
  // p/ setor fingido ("12/50", "carregando 3") com nivel ok.
  // Invalida declara '—' + inconsistente/atencao; ausente segue
  // ausente declarado, sem inconsistencia inventada.
  for (const streaming of [
    {...base.streaming, loaded: -5},
    {...base.streaming, total: 50.5},
    {...base.streaming, pending: 2.5},
    {...base.streaming, loaded: '11'},
  ]) {
    const hud = formatarHudRuntime({...base, streaming});
    assert.match(hud.linhas[0], /\(inconsistente\)/);
    assert.equal(hud.nivel, 'atencao');
    assert.doesNotMatch(hud.linhas[0], /setores 12\/|carregando 3/);
  }
  const ausente = formatarHudRuntime({...base,
    streaming: {errors: [], ready: true, groundReady: true}});
  assert.match(ausente.linhas[0], /setores —\/—/);
  assert.doesNotMatch(ausente.linhas[0], /inconsistente/);
});
teste('booleano em string nao inverte o painel', () => {
  // Sonda: 'false' e truthy — terrain_review/trafego/FALLBACK/
  // agua/veiculo/erro WebGL apareciam com tudo declarado desligado,
  // enquanto simNao (chao/pronto) ja era estrito.
  const hud = formatarHudRuntime({...base,
    trafficGate: {terrainReview: 'false', enabled: 'false'},
    carAsset: {loaded: true, fallback: 'false'},
    water: {enabled: 'false', mode: 'x'},
    vehicle: {enabled: 'false', occupied: 'false'},
    pedestrianGraph: {enabled: 'false', fonte: 'real'},
    contextLost: 'false'});
  const texto = hud.linhas.join('\n');
  assert.match(texto, /terreno fora de revisão · tráfego desligado/);
  assert.match(texto, /carro asset real carregado/);
  assert.doesNotMatch(texto, /terrain_review|FALLBACK|água|veículo|NPC grafo|contexto WebGL/);
  assert.equal(hud.nivel, 'ok');
  // Booleano de verdade segue declarando como antes.
  const ligado = formatarHudRuntime({...base, contextLost: true,
    vehicle: {enabled: true, occupied: 'false'}});
  assert.equal(ligado.nivel, 'erro');
  assert.match(ligado.linhas.join('\n'), /veículo disponível/);
});
teste('rua malformada de um painel nao bloqueia a valida do irmao', () => {
  // Sonda: minimapa com nome objeto / rua em string / nome em
  // branco vencia no ?? e a rua valida da bussola/objetivo sumia
  // do HUD. Mesma regua ruaAtualValida dos paineis: invalida nao
  // conta; valida sem nome (motivo declarado) segue mandando.
  for (const lixo of [{nome: {x: 1}}, 'Rua Chile', {nome: '   '}]) {
    const hud = formatarHudRuntime({...base,
      minimapa: {ruaAtual: lixo},
      bussola: {ruaAtual: {nome: 'Rua Chile'}}});
    assert.match(hud.linhas.join('\n'), /rua Rua Chile \(nome candidato\)/);
  }
  const doObjetivo = formatarHudRuntime({...base,
    minimapa: {ruaAtual: {nome: 123}},
    bussola: {ruaAtual: null},
    objetivo: {ruaAtual: {nome: ' Ladeira da Praça '}}});
  assert.match(doObjetivo.linhas.join('\n'),
    /rua Ladeira da Praça \(nome candidato\)/);
  const semNome = formatarHudRuntime({...base,
    minimapa: {ruaAtual: {nome: null, motivo: 'via-sem-nome-no-dado'}},
    bussola: {ruaAtual: {nome: 'Rua Chile'}}});
  assert.doesNotMatch(semNome.linhas.join('\n'), /rua .*nome candidato/,
    'valida sem nome nao pega o nome do irmao');
  const doMinimapa = formatarHudRuntime({...base,
    minimapa: {ruaAtual: {nome: 'Rua Chile'}},
    bussola: {ruaAtual: {nome: 'Outra Rua'}}});
  assert.match(doMinimapa.linhas.join('\n'), /rua Rua Chile \(nome candidato\)/);
});
teste('campo ilegivel nao derruba o painel e mutante e lido uma vez', () => {
  // Sonda: getter que lanca em streaming/trafficGate/ruaAtual
  // derrubava formatarHudRuntime (1x/s no loop) em vez de valer
  // ausente; terrainReview mutante (true na linha, false no
  // nivel) anunciava terrain_review com nivel ok.
  const semStreaming = formatarHudRuntime({
    get streaming() { throw new Error('boom'); }});
  assert.match(semStreaming.linhas[0], /setores —\/—/);
  const aninhado = formatarHudRuntime({...base,
    streaming: {...base.streaming,
      get loaded() { throw new Error('boom'); }}});
  assert.match(aninhado.linhas[0], /setores —\/50/);
  assert.equal(aninhado.nivel, 'ok', 'campo ilegivel vale ausente, resto sao');
  let leituras = 0;
  const mutante = formatarHudRuntime({...base,
    trafficGate: {enabled: true,
      get terrainReview() { leituras++; return leituras === 1; }}});
  assert.equal(leituras, 1);
  assert.match(mutante.linhas.join('\n'), /terrain_review/);
  assert.equal(mutante.nivel, 'atencao', 'linha e nivel leem o mesmo valor');
  const rua = formatarHudRuntime({...base,
    minimapa: {get ruaAtual() { throw new Error('boom'); }},
    bussola: {ruaAtual: {nome: 'Rua Chile'}}});
  assert.match(rua.linhas.join('\n'), /rua Rua Chile \(nome candidato\)/,
    'rua ilegivel nao bloqueia a valida do irmao');
});
teste('lista revogada/length hostil nao derruba o painel', () => {
  const rev = (v) => { const {proxy, revoke} = Proxy.revocable(v, {});
    revoke(); return proxy; };
  const lengthHostil = new Proxy(['x'],
    {get(t, prop, r) { if (prop === 'length') throw new Error('boom');
      return Reflect.get(t, prop, r); }});
  const hud = formatarHudRuntime({...base,
    omittedAssets: lengthHostil,
    streaming: {...base.streaming, errors: lengthHostil,
      hookErrors: rev([{fase: 'x', erro: 'y'}])}});
  assert.equal(hud.nivel, 'ok', 'lista ilegivel vale ausente, resto sao');
  const erroSao = formatarHudRuntime({...base,
    streaming: {...base.streaming, errors: [['a', 'erro']]}});
  assert.equal(erroSao.nivel, 'erro', 'caminho valido segue exato');
  // Lista esparsa absurda travava a fotografia indice a indice
  // por segundos no painel 1x/s; acima do teto nao trava e nao
  // vira "ok" silencioso: snapshot quebrado declarado.
  const absurda = []; absurda.length = 20000000; absurda[0] = 'x.glb';
  const hudAbsurdo = formatarHudRuntime({...base,
    omittedAssets: absurda,
    streaming: {...base.streaming, errors: absurda}});
  assert.equal(hudAbsurdo.nivel, 'erro');
  assert.match(hudAbsurdo.linhas.join('\n'),
    /ERRO: lista do snapshot com tamanho absurdo: 2/);
  // Length Infinity escondia o erro de setor atras do tamanho
  // impossivel com nivel 'ok': absurda declarada, como a esparsa.
  const lengthInfinito = new Proxy([['a', 'erro']],
    {get(t, prop, r) { return prop === 'length' ? Infinity
      : Reflect.get(t, prop, r); }});
  const hudInfinito = formatarHudRuntime({...base,
    streaming: {...base.streaming, errors: lengthInfinito}});
  assert.equal(hudInfinito.nivel, 'erro');
  assert.match(hudInfinito.linhas.join('\n'),
    /ERRO: lista do snapshot com tamanho absurdo: 1/);
});
console.log(`${ok}/${ok} testes do HUD de runtime verdes`);
