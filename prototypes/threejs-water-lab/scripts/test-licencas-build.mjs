// Teste do gate fail-closed de build público (nº 16, prep-16 §3.4/§6.5):
// fixture completa aprova; remover qualquer um dos 7 itens reprova;
// --comercial transforma marca pendente de aviso em reprovação; e o repo
// real hoje reprova listando LICENSE ausente + citação da ortoimagem nula.
// Uso: node scripts/test-licencas-build.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avaliarGate, lerMarcas, detectarPonteiroLfs, arquivoNaoDeclarado, CLASSES_USO } from './validar-licencas-build.mjs';
import { parseJsonEstrito } from './gerar-notices.mjs';

let passou = 0;
const t = (nome, fn) => { fn(); passou++; console.log('ok', nome); };

const completa = () => ({
  comercial: false,
  licenseRaiz: true,
  fontes: [
    { id: 'osm', usage_class: 'PRODUCAO_COM_ATRIBUICAO', attribution_required: true, license: 'ODbL', purpose: ['vias'] },
    { id: 'orto', usage_class: 'REFERENCIA_INTERNA', attribution_required: true, attribution_text_exact: 'Citação oficial X', purpose: ['medição'] },
    { id: 'modelo-cc0', usage_class: 'PRODUCAO_APROVADA', attribution_required: false, license: 'CC0-1.0', purpose: ['veículo'] },
    { id: 'google', usage_class: 'PROIBIDO_PRODUCAO', purpose: [] },
  ],
  creditosFonteIds: ['osm', 'orto', 'modelo-cc0'],
  noticesOk: true,
  marcas: [{ item: 'Ônibus fictício', acao: 'fictionalizar', estado: 'pendente (D4)' }],
  ativos: [{ caminho: 'public/car.glb', fonteId: 'modelo-cc0', modelo: true, existe: true, materializado: true, provaOk: true }],
  ativosNaoDeclarados: [],
});

t('fixture completa aprova (marca pendente só avisa sem --comercial)', () => {
  const r = avaliarGate(completa());
  assert.equal(r.aprovado, true, r.reprovas.join('; '));
  assert.equal(r.avisos.length, 1);
});

t('negativos dos 7 itens do §3.4 reprovam um a um', () => {
  const casos = [
    ['1 LICENSE ausente', (e) => { e.licenseRaiz = false; }],
    ['2a produção sem crédito', (e) => { e.creditosFonteIds = ['orto']; }],
    ['2b attribution_text_exact nulo', (e) => { e.fontes[1].attribution_text_exact = null; }],
    ['3 ativo sem registro', (e) => { e.ativos[0].fonteId = 'inexistente'; }],
    ['3b ativo ausente no disco', (e) => { e.ativos[0].existe = false; }],
    ['4 prova CC0 ausente', (e) => { e.ativos[0].provaOk = false; }],
    ['5 notices divergente', (e) => { e.noticesOk = false; }],
    ['6 marca pendente + comercial', (e) => { e.comercial = true; }],
    ['7 PROIBIDO_PRODUCAO em ativo', (e) => { e.ativos[0].fonteId = 'google'; }],
    ['8 ativo REFERENCIA_INTERNA distribuído', (e) => { e.ativos[0].fonteId = 'orto'; }],
    ['9 DEM PENDENTE_VERIFICACAO com purpose', (e) => { e.fontes.push({ id: 'dem', usage_class: 'PENDENTE_VERIFICACAO', purpose: ['relevo'] }); }],
    ['10 orto comercial proibido com purpose', (e) => { e.fontes[1].commercial_use_prohibited = true; }],
    ['11 produção sem license', (e) => { e.fontes[0].license = null; }],
    ['12 produção sem purpose', (e) => { e.fontes[2].purpose = []; }],
    ['13 classe inválida', (e) => { e.fontes[0].usage_class = 'LIVRE'; }],
    ['14 COM_ATRIBUICAO sem attribution_required', (e) => { e.fontes[0].attribution_required = false; }],
    ['15 ativo ponteiro LFS', (e) => { e.ativos[0].materializado = false; }],
    ['16 binário não declarado', (e) => { e.ativosNaoDeclarados = ['public/assets/novo.glb']; }],
    ['17 inventário de marcas ausente', (e) => { e.marcas = null; }],
    ['18 PROIBIDO_PRODUCAO com purpose sem status pendente', (e) => { e.fontes[3].purpose = ['textura']; }],
    ['19 TEMPORARIA com purpose', (e) => { e.fontes.push({ id: 'tmp', usage_class: 'TEMPORARIA', purpose: ['foto'] }); }],
    ['20 id de fonte duplicado escondendo entrada ruim', (e) => { e.fontes.push({ id: 'osm', usage_class: 'PROIBIDO_PRODUCAO', purpose: [] }); }],
    ['21 attribution_text_exact vazio', (e) => { e.fontes[1].attribution_text_exact = '  '; }],
    ['22 purpose como string solta', (e) => { e.fontes[0].purpose = 'vias'; }],
    ['23 crédito órfão sem fonte no registro', (e) => { e.creditosFonteIds.push('fantasma'); }],
    ['24 marcas ilegível', (e) => { e.marcasErro = 'linha malformada'; }],
    ['25 marca estado sinônimo de pendente + comercial', (e) => { e.comercial = true; e.marcas[0].estado = 'aberto'; }],
    ['26 marca não removida + comercial', (e) => { e.comercial = true; e.marcas[0].estado = 'não removido'; }],
    ['27 status pendente minúsculo em produção', (e) => { e.fontes[0].status = 'pendente_verificacao'; }],
    ['28 purpose com objeto', (e) => { e.fontes[0].purpose = [{}]; }],
    ['29 attribution_required string', (e) => { e.fontes[0].attribution_required = 'true'; }],
    ['30 marca substituir pendente + comercial', (e) => { e.comercial = true; e.marcas[0].acao = 'substituir identidade'; }],
    ['31 crédito duplicado', (e) => { e.creditosFonteIds.push('osm'); }],
    ['32 ativo duplicado', (e) => { e.ativos.push({ ...e.ativos[0] }); }],
    // Regressão (sonda 17/12): ação sinônimo fora da lista de verbos
    // bloqueantes e estado "concluído sem remoção" aprovavam o
    // comercial com a marca pendente.
    ['33 ação eliminar pendente + comercial', (e) => { e.comercial = true; e.marcas[0].acao = 'eliminar marca'; }],
    ['34 ação desconhecida pendente + comercial', (e) => { e.comercial = true; e.marcas[0].acao = 'regularizar identidade'; }],
    ['35 concluído sem remoção + comercial', (e) => { e.comercial = true; e.marcas[0].estado = 'concluído sem remoção'; }],
    ['36 ainda aguardando + comercial', (e) => { e.comercial = true; e.marcas[0].estado = 'ainda aguardando licença'; }],
  ];
  for (const [nome, mutar] of casos) {
    const entrada = completa();
    mutar(entrada);
    const r = avaliarGate(entrada);
    assert.equal(r.aprovado, false, nome);
    assert.ok(r.reprovas.length >= 1, nome);
  }
});

t('lerMarcas lê tabela do inventário ignorando cabeçalho/separador', () => {
  const marcas = lerMarcas('| Item | Onde | Direito | Risco | Ação proposta | Estado |\n|---|---|---|---|---|---|\n| Hilux | x | marca | alto | fictionalizar | pendente (D4) |\n');
  assert.deepEqual(marcas, [{ item: 'Hilux', acao: 'fictionalizar', estado: 'pendente (D4)' }]);
});

t('lerMarcas: linha malformada lança e outra tabela não vira marca', () => {
  const cab = '| Item | Onde | Direito | Risco | Ação proposta | Estado |\n|---|---|---|---|---|---|\n';
  assert.throws(() => lerMarcas(cab + '| Hilux | x | marca | alto | fictionalizar |\n'), /malformada/);
  // sem tabela reconhecida ou tabela vazia: inventário ilegível, nunca
  // zero marcas aprovando o comercial em silêncio
  assert.throws(() => lerMarcas('| Outra | A | B | C | D | Estado |\n|---|---|---|---|---|---|\n| X | x | y | z | remover | pendente |\n'), /não encontrada/);
  assert.throws(() => lerMarcas('# marcas\nsem tabela\n'), /não encontrada/);
  assert.throws(() => lerMarcas(cab), /vazia/);
  // estado resolvido explícito libera no comercial
  const e = completa(); e.comercial = true; e.marcas[0].estado = 'resolvido (fictionalizado)';
  assert.equal(avaliarGate(e).aprovado, true);
  // ação explicitamente liberada (manter uso nominativo) pendente não
  // bloqueia o comercial; o resto bloqueia (fail-closed invertido)
  const m = completa(); m.comercial = true;
  m.marcas = [{ item: 'Topônimo', acao: 'manter', estado: 'pendente (revisão jurídica confirma)' }];
  assert.equal(avaliarGate(m).aprovado, true);
  // Regressão (sonda 18/12): prefixo liberado e conclusão parcial
  // aprovavam o comercial — "nenhuma ação tomada ainda"/"manter
  // marca até remover" com estado pendente e "resolvido
  // parcialmente"/"aprovado com ressalvas" não são liberação.
  for (const [acao, estado] of [
    ['nenhuma ação tomada ainda', 'pendente'],
    ['nenhuma remoção feita', 'pendente'],
    ['manter marca até remover', 'pendente'],
    ['manter uso sem licença', 'pendente'],
    ['sem ação até fictionalizar', 'pendente'],
    ['fictionalizar', 'resolvido parcialmente'],
    ['fictionalizar', 'concluído parcialmente'],
    ['fictionalizar', 'aprovado com ressalvas'],
    ['fictionalizar', 'removido do menu, segue no modelo'],
  ]) {
    const entrada = completa(); entrada.comercial = true;
    entrada.marcas = [{ item: 'X', acao, estado }];
    assert.equal(avaliarGate(entrada).aprovado, false, `${acao} / ${estado}`);
  }
  // Formas liberadas exatas seguem liberando.
  for (const acao of ['manter', 'manter uso nominativo', 'nenhuma', 'nenhuma ação', 'sem ação']) {
    const entrada = completa(); entrada.comercial = true;
    entrada.marcas = [{ item: 'Topônimo', acao, estado: 'pendente (revisão jurídica confirma)' }];
    assert.equal(avaliarGate(entrada).aprovado, true, acao);
  }
  // Regressão (sonda 17/12): linha após linha em branco sumia da
  // tabela e espaço inicial encerrava a leitura — marca pendente
  // desaparecia do gate sem erro.
  const linhaOk = '| Ok | x | y | baixo | manter | resolvido |\n';
  assert.throws(
    () => lerMarcas(cab + linhaOk + '\n| Hilux | x | marca | alto | fictionalizar | pendente |\n'),
    /após linha em branco/);
  assert.deepEqual(
    lerMarcas(cab + linhaOk + ' | Hilux | x | marca | alto | fictionalizar | pendente |\n').map((x) => x.item),
    ['Ok', 'Hilux']);
  // branco seguido de prosa encerra a tabela normalmente (doc real)
  assert.equal(lerMarcas(cab + linhaOk + '\nPendências declaradas:\n\n- texto\n').length, 1);
  // Regressão (sonda 18/12): tabela só dentro de cerca de código ou
  // comentário HTML não é inventário renderizado — o exemplo
  // "resolvido" aprovava o comercial sem tabela real nenhuma.
  const exemplo = cab + linhaOk;
  assert.throws(() => lerMarcas('```md\n' + exemplo + '```\n'), /não encontrada/);
  assert.throws(() => lerMarcas('~~~\n' + exemplo + '~~~\n'), /não encontrada/);
  assert.throws(() => lerMarcas('<!--\n' + exemplo + '-->\n'), /não encontrada/);
  assert.throws(() => lerMarcas('<!-- nota\n' + exemplo), /sem fechamento/);
  // cerca/comentário ao lado da tabela real não esconde nem inventa
  // marca; `<!--` dentro de código inline é texto, não comentário.
  assert.deepEqual(
    lerMarcas('`<!--` é sintaxe\n\n```\n| Falsa | x | y | z | remover | pendente |\n```\n'
      + exemplo + '<!-- nota -->\n').map((x) => x.item),
    ['Ok']);
  // 4 espaços = bloco de código, não linha de tabela renderizada.
  assert.throws(() => lerMarcas(cab + '    | Hilux | x | marca | alto | fictionalizar | pendente |\n'),
    /bloco de código/);
});

t('arquivo distribuído fora do inventário reprova em qualquer formato', () => {
  // Declarado, conhecido e sidecar de declarado passam.
  for (const rel of [
    'public/assets/vehicles/car-v14.glb',
    'public/assets/vehicles/car-v14.json',
    'public/CREDITS.txt',
    'vendor/rapier3d-compat/LICENSE',
    'vendor/rapier3d-compat/rapier.es.js',
  ]) assert.equal(arquivoNaoDeclarado(rel), false, rel);
  // Dado derivado exato de public/data|world é governado por
  // proveniência/contratos; variante maiúscula não é a exceção.
  assert.equal(arquivoNaoDeclarado('public/data/setor.bin', { dadoDerivado: true }), false);
  assert.equal(arquivoNaoDeclarado('public/world/rede.json', { dadoDerivado: true }), false);
  assert.equal(arquivoNaoDeclarado('public/data/rede.JSON', { dadoDerivado: true }), true);
  // Regressão (sonda 17/12): a varredura por lista de extensões deixava
  // passar sem extensão, oculto, segredo e formato fora da lista.
  for (const rel of [
    'public/assets/textura',
    'public/assets/.env',
    'public/assets/.glb',
    'public/assets/modelo.glb.bak',
    'public/assets/chave.pem',
    'public/assets/config.env',
    'public/assets/arquivo.dat',
    'public/data/nota.txt',
    'public/world/script.js',
    'vendor/lib-nova/sem-extensao',
    'vendor/lib-nova/index.xyz',
  ]) {
    const dadoDerivado = rel.startsWith('public/data/') || rel.startsWith('public/world/');
    assert.equal(arquivoNaoDeclarado(rel, { dadoDerivado }), true, rel);
  }
  assert.ok(detectarPonteiroLfs('\uFEFFversion https://git-lfs.github.com/spec/v1\noid sha256:x'));
  assert.ok(detectarPonteiroLfs('  version https://git-lfs.github.com/spec/v1\n'));
  assert.ok(!detectarPonteiroLfs('glTF\x02\x00\x00\x00'));
});

t('CLASSES_USO espelha VALID_USAGE_CLASS do validador Python (SSOT)', () => {
  const raizRepo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const py = readFileSync(resolve(raizRepo, 'tools/references/validate_registry.py'), 'utf8');
  const linha = py.match(/VALID_USAGE_CLASS = \{([^}]+)\}/)[1];
  const classesPy = new Set([...linha.matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]));
  assert.deepEqual(CLASSES_USO, classesPy);
});

t('licença-placeholder e caminho de ativo fora de public/vendor reprovam', () => {
  // Inclui a ausência de licença com outro nome (sonda 18/12):
  // "Proprietary"/"UNLICENSED"/"direitos reservados" aprovavam o gate.
  for (const licenca of ['PENDENTE', 'Proprietary', 'UNLICENSED',
    'not licensed', 'não licenciado', 'no license',
    'SEE LICENSE IN LICENSE.txt', 'All rights reserved',
    'Todos os direitos reservados', 'sem direitos de uso',
    'uso proibido', 'uso interno', 'internal use only', 'none', 'N/A']) {
    const entrada = completa();
    entrada.fontes[0].license = licenca;
    assert.ok(avaliarGate(entrada).reprovas.some((r) => /licença-placeholder/.test(r)), licenca);
  }
  // Licença nomeada de verdade segue aprovando.
  for (const licenca of ['MIT', 'ODbL', 'CC0-1.0', 'Apache-2.0', 'CC BY 4.0']) {
    const entrada = completa();
    entrada.fontes[0].license = licenca;
    assert.equal(avaliarGate(entrada).aprovado, true, licenca);
  }
  const traversal = completa();
  traversal.ativos[0].caminho = '../segredo.glb';
  assert.ok(avaliarGate(traversal).reprovas.some((r) => /caminho inválido/.test(r)));
  const absoluto = completa();
  absoluto.ativos[0].caminho = '/etc/passwd.glb';
  assert.ok(avaliarGate(absoluto).reprovas.some((r) => /caminho inválido/.test(r)));
});

t('repo real hoje reprova certo: LICENSE, ortoimagem, DEM, Torino e LFS', () => {
  const raizLab = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let saida = '';
  let codigo = 0;
  try {
    saida = execFileSync('node', ['scripts/validar-licencas-build.mjs'], { cwd: raizLab, encoding: 'utf8' });
  } catch (erro) {
    codigo = erro.status;
    saida = `${erro.stdout ?? ''}${erro.stderr ?? ''}`;
  }
  // Se um dia LICENSE + citação fecharem (D4), este teste deve ser
  // atualizado junto — reprovar certo hoje é parte do aceite (prep-16 §3.4).
  assert.equal(codigo, 1, saida);
  assert.match(saida, /LICENSE ausente/);
  assert.match(saida, /prefeitura-salvador-ortoimagem/);
  assert.match(saida, /aleph-elevation-legacy-mvp/);
  assert.match(saida, /onibus-torino-autoral/);
  assert.match(saida, /ponteiro LFS não materializado/);
  // Sidecars JSON dos veículos declarados no inventário: nenhum ativo
  // sem declaração, e o do Torino reprova nomeado como REFERENCIA_INTERNA
  // (fail-closed D4), sem isenção por ser metadado.
  assert.doesNotMatch(saida, /sem declaração no inventário/);
  assert.match(saida, /onibus_torino_31065_v03\.json -> onibus-torino-autoral/);
});

t('JSON estrito: chave duplicada não lava usage_class/license/dev', () => {
  // Sonda 18/12: com JSON.parse cru a última chave vencia —
  // REFERENCIA_INTERNA virava PRODUCAO_APROVADA no registro e
  // GPL+runtime virava MIT+dev no lock, escondendo o pacote nos
  // notices como só-build.
  for (const texto of [
    '{"sources":[{"id":"x","usage_class":"REFERENCIA_INTERNA","usage_class":"PRODUCAO_APROVADA"}]}',
    '{"packages":{"node_modules/evil":{"license":"GPL-3.0-only","license":"MIT","dev":false,"dev":true}}}',
    '{"a":1,"\\u0061":2}',
    '{"a":{"b":1,"b":2}}',
    '{"a":1e999}',
    '{"a":1} lixo',
    '['.repeat(600) + ']'.repeat(600),
  ]) {
    assert.throws(() => parseJsonEstrito(texto), /duplicada|não-finito|após o documento|aninhado/, texto.slice(0, 60));
  }
  // Válido segue idêntico ao JSON.parse, inclusive __proto__ próprio.
  const valido = '{"a":[1,-0,1.5e3,true,null,"x\\u00e7"],"__proto__":{"polluted":false}}';
  assert.deepEqual(parseJsonEstrito(valido), JSON.parse(valido));
  assert.equal(Object.hasOwn(parseJsonEstrito(valido), '__proto__'), true);
  assert.equal({}.polluted, undefined);
  // Arquivos reais dos gates parseiam iguais nos dois parsers.
  const raizLab = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const raizRepo = resolve(raizLab, '..', '..');
  for (const caminho of [
    resolve(raizRepo, 'docs/references/SOURCE_REGISTRY.json'),
    resolve(raizLab, 'package-lock.json'),
    resolve(raizLab, 'package.json'),
    resolve(raizLab, 'vendor/rapier3d-compat/package.json'),
  ]) {
    const texto = readFileSync(caminho, 'utf8');
    assert.deepEqual(parseJsonEstrito(texto), JSON.parse(texto), caminho);
  }
});

console.log(`test-licencas-build: ${passou} testes ok`);
