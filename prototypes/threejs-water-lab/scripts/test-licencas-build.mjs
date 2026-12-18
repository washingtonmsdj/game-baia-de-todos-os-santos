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
  // "descaracterizado" é resolução, não negação do radical.
  e.marcas[0].estado = 'descaracterizado';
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
    // Futuro/quase não é resolvido (sonda 18/12).
    ['fictionalizar', 'quase resolvido'],
    ['fictionalizar', 'será resolvido'],
    ['fictionalizar', 'a ser resolvido'],
    ['fictionalizar', 'resolvido em breve'],
    ['fictionalizar', 'licença em negociação, resolvido depois'],
    ['fictionalizar', 'aprovado para remoção'],
    ['fictionalizar', 'autorizado a remover'],
    // Particípio negado contém o radical de conclusão: "desaprovado"/
    // "desfeito"/"jamais resolvido" aprovavam o comercial (sonda 18/12).
    ['remover', 'desaprovado'],
    ['remover', 'desautorizado'],
    ['remover', 'desfeito'],
    ['remover', 'irresolvido'],
    ['remover', 'inconclusivo'],
    ['remover', 'inconcluído'],
    ['remover', 'jamais resolvido'],
    ['remover', 'nunca foi removido'],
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
  for (const licenca of ['PENDENTE', 'Pending verification',
    'License pending', 'To be determined', 'not verified', 'unverified',
    'Proprietary', 'UNLICENSED',
    'not licensed', 'não licenciado', 'no license',
    'SEE LICENSE IN LICENSE.txt', 'All rights reserved',
    'Todos os direitos reservados', 'sem direitos de uso',
    'uso proibido', 'uso interno', 'internal use only', 'none', 'N/A',
    // Licença ainda por confirmar/especificar (sonda 18/12).
    'License to be confirmed', 'licença a confirmar', 'TBA',
    'not specified', 'unspecified', 'não especificada', 'indefinida',
    'undetermined', 'license missing', 'licença ausente',
    'sem informação de licença', 'a verificar', 'em verificação',
    'aguardando aprovação', 'awaiting approval',
    // Proíbe redistribuir ou só avaliação/demo (sonda 18/12): não
    // autoriza distribuir no jogo nem de graça.
    'Not for redistribution', 'Redistribution prohibited',
    'Do not distribute', 'No redistribution',
    'Proibida a redistribuição', 'Não redistribuir',
    'Free for commercial use, no redistribution',
    'Evaluation only', 'Evaluation license', 'Trial version',
    'Demo only', 'For review purposes only',
    'Somente avaliação', 'Versão de demonstração',
    // Licença ainda não concedida (sonda 18/12): permissão a pedir
    // não é licença obtida.
    'Permission required', 'Written permission is required',
    'Permission must be obtained from the author',
    'Ask author for permission',
    'Contact owner for licensing',
    'License to be negotiated', 'Terms to be agreed',
    'Permissão necessária', 'Autorização exigida', 'Sob consulta',
    'Licença a negociar', 'Solicitar autorização ao autor',
    'Uso mediante autorização prévia',
    // Proíbe derivada/modificação (sonda 18/12): o pipeline adapta
    // e distribui a adaptação; ND veda exatamente isso.
    'CC BY-ND 4.0', 'CC-BY-ND-4.0', 'CC BY-NC-ND 4.0',
    'Attribution-NoDerivatives 4.0 International',
    'Attribution-NonCommercial-NoDerivatives 4.0',
    'No derivatives allowed', 'Derivative works prohibited',
    'Modification prohibited', 'Do not modify',
    'Use unmodified only', 'Sem obras derivadas',
    'Obras derivadas proibidas', 'Não modificar',
    'Uso sem modificação',
    // Só prévia/comp/mockup ou proibido publicar/produção (sonda
    // 18/12): forma de stock da avaliação/demo já fechada.
    'Watermarked comp — preview only', 'Comp image, do not publish',
    'FPO (for position only)', 'Preview only',
    'For preview purposes only', 'Mockup only',
    'Not for production use', 'Production use prohibited',
    'Imagem com marca dágua, apenas prévia', 'Somente prévia',
    'Versão de prévia com marca dágua', 'Não publicar',
    'Proibida a publicação', 'Não usar em produção',
    'Uso em produção proibido', 'Apenas para posicionamento',
    // Assento/usuário único ou vedação de transferir/sublicenciar
    // (sonda 18/12): não autoriza embutir e distribuir ao jogador.
    'Single-user license', 'Single seat license',
    'For one named user only', 'Named user only',
    'Non-transferable license', 'Non-sublicensable',
    'No sublicensing', 'Sublicensing prohibited',
    'Cannot be transferred or sublicensed',
    'Licença de usuário único', 'Assento único',
    'Somente um usuário', 'Licença intransferível',
    'Não sublicenciável', 'Sem sublicenciamento',
    'Sublicenciamento proibido', 'Proibido transferir',
    // Licença com prazo/subscrição (sonda 18/12): sem campo de
    // vencimento, o gate aprovava para sempre o que vence.
    'Subscription license', 'Annual subscription',
    'License term: 12 months', 'Term-limited license',
    'Valid for one year', 'Valid until 2027-01-01',
    'License expires 2027-01-01', 'Renewal required',
    'Licença por assinatura', 'Assinatura anual',
    'Licença anual', 'Válida por 1 ano', 'Válida até 2027',
    'Licença com prazo de 12 meses', 'Expira em 2027',
    'Renovação obrigatória',
    // Condicionada a território/teto de faturamento (sonda 18/12):
    // sem campo para declarar, o gate aprovava em qualquer lugar
    // e com qualquer faturamento.
    'License valid only in Brazil', 'Territory: Brazil only',
    'Distribution limited to Brazil',
    'Territorially restricted license',
    'Valid while annual revenue is under USD 100,000',
    'Indie license — revenue below $200k',
    'Revenue cap: USD 100,000',
    'Uso restrito ao território brasileiro',
    'Licença válida apenas no Brasil',
    'Território: Brasil',
    'Licença válida para faturamento de até R$ 500 mil',
    'Teto de faturamento de R$ 500 mil',
    // Copyleft/share-alike (sonda 18/12): sem campo para declarar
    // o cumprimento, a obrigação sumia do gate.
    'GPL-3.0-only', 'GPLv3', 'AGPL-3.0-only', 'LGPL-2.1-or-later',
    'GNU General Public License v3', 'CC BY-SA 4.0',
    'CC BY-NC-SA 4.0', 'Attribution-ShareAlike 4.0 International',
    'MPL-2.0', 'EPL-2.0', 'EUPL-1.2', 'Copyleft',
    'Derivative works must be licensed under the same license',
    'Obras derivadas sob a mesma licença',
    // Source-available restritiva (sonda 18/12): não é open
    // source e aprovava produção sem declarar a restrição.
    'BUSL-1.1', 'Business Source License 1.1',
    'Elastic License 2.0', 'SSPL-1.0',
    'Server Side Public License', 'Commons Clause',
    'PolyForm Noncommercial 1.0.0', 'PolyForm Shield 1.0.0',
    'PolyForm Strict 1.0.0', 'Functional Source License',
    'FSL-1.1-MIT', 'Fair Source License',
    'Confluent Community License',
    'Redis Source Available License', 'RSALv2',
    // Limitada em escopo quantitativo (sonda 18/12): sem campo
    // para declarar o teto, distribuir para todos ultrapassa.
    'Licensed for one project only', 'Single-project license',
    'Per-project license', 'One title only',
    'Up to 500,000 copies', 'Limited to 1000 copies',
    'Copy limit: 10000', 'Team license for up to 10 seats',
    'Maximum of five users',
    'Licença para um único projeto', 'Projeto único',
    'Licença por projeto',
    'Licença para até 500 mil cópias',
    'Limitado a 1000 cópias', 'Licença para até 5 usuários',
    'Limite de cópias: 10000',
    // Travada em outra engine ou veda uso em jogo (sonda 18/12):
    // sem campo para declarar a trava, ativo de outra engine
    // entraria no jogo Three.js em silêncio.
    'Unreal Engine only', 'Licensed for Unity only',
    'For use in Unreal Engine projects only',
    'Only for use with RPG Maker', 'Unity Asset Store license',
    'Unreal Marketplace EULA', 'RPG Maker RTP license',
    'Somente para Unity', 'Apenas para Unreal Engine',
    'Not for use in video games', 'Video game use prohibited',
    'Games prohibited', 'Interactive use prohibited',
    'Uso em jogos proibido', 'Não usar em jogos',
    // Royalties/participação na receita (sonda 18/12): sem campo
    // para declarar o pagamento, a obrigação sumia do gate.
    'Royalty-bearing license', '5% royalty on gross revenue',
    'Royalties required', 'Subject to royalties',
    'Revenue share: 10%', 'Revenue-sharing license',
    'Share of revenue', 'Per-unit fee required',
    'Per-copy fee', 'Licença com royalties de 5%',
    'Pagamento de royalties', 'Participação na receita',
    'Repasse de receita de 10%', 'Taxa por cópia vendida',
    'Pagamento por unidade',
    // Revogável/fair use (sonda 18/12): autorização que pode
    // sumir, ou nem licença há — sumia do gate.
    'Revocable license', 'License revocable at any time',
    'May be revoked at any time', 'Can be revoked by licensor',
    'Licença revogável', 'Revogável a qualquer tempo',
    'Pode ser revogada pelo autor', 'Fair use',
    'Uso sob fair use', 'Fair dealing', 'Uso justo',
    // Streaming/transmissão vedados (sonda 18/12): sem campo
    // para declarar a trava, ela sumia do gate.
    'Streaming prohibited', 'No streaming',
    'Broadcasting not allowed', 'Do not stream',
    'Not for streaming', 'Streaming rights not included',
    'Broadcast rights excluded', 'Streaming proibido',
    'Transmissão ao vivo proibida', 'Proibida a transmissão',
    'Não transmitir', 'Sem transmissão ao vivo',
    'Direitos de transmissão não incluídos',
    // Travada em outra plataforma (sonda 18/12): sem campo
    // para declarar a trava, ativo de plataforma alheia
    // entraria no jogo web em silêncio.
    'Windows only', 'Licensed for mobile use only',
    'iOS only', 'Android only', 'Console only', 'PC only',
    'For desktop use only', 'PlayStation only',
    'Only for use on Windows', 'Exclusive to mobile',
    'Somente para celular', 'Apenas para Windows',
    'Uso exclusivo em PC', 'Somente para consoles',
    'Exclusivamente para Android',
    // Travada em meio/modo incompatível com jogo web em tempo
    // real (sonda 18/12): sem campo para declarar a trava,
    // ativo offline/print/render/archviz entraria em silêncio.
    'Offline use only', 'For offline use only',
    'Online use prohibited', 'No online use',
    'Not for online distribution', 'Print only',
    'For print media only', 'Rendering only',
    'For rendering purposes only', 'Arch-viz only',
    'For architectural visualization only',
    'Pre-rendered use only', 'Real-time use prohibited',
    'Not for real-time use', 'Uso offline apenas',
    'Uso online proibido', 'Somente para impressão',
    'Somente para renderização', 'Renderização apenas',
    'Uso em tempo real proibido',
    // Licença estendida/adicional/separada exigida (sonda
    // 18/12): a registrada não cobre o jogo e a aquisição
    // pendente sumia do gate.
    'Extended license required for games',
    'Additional license required for interactive use',
    'Separate license required for commercial games',
    'Game license sold separately',
    'Interactive use requires extended license',
    'Licença estendida necessária para jogos',
    'Licença adicional exigida para uso interativo',
    'Licença para jogos vendida separadamente',
    'Uso em jogos requer licença separada',
    // Só incorporado ao produto final/avulso ou extraível vedado
    // (sonda 18/12): sem campo para declarar a incorporação, a
    // trava sumia do gate.
    'Not for standalone use', 'Standalone use prohibited',
    'No standalone redistribution', 'End product only',
    'For end products only', 'Embedded use only',
    'Only as part of a final product',
    'Assets must not be extractable', 'No asset extraction',
    'Cannot be included in asset packs', 'No asset flipping',
    'Uso avulso proibido', 'Distribuição avulsa proibida',
    'Somente produto final', 'Uso incorporado apenas',
    'Ativos não podem ser extraídos',
    'Proibido extrair os ativos',
    'Não incluir em pacotes de ativos',
    // Restrita por elegibilidade do licenciado (sonda 18/12):
    // sem campo para declarar quem pode licenciar, a trava
    // sumia do gate.
    'Students only', 'For students only', 'Student license',
    'Academic institutions only', 'Indie developers only',
    'Small teams only', 'For indie use only',
    'Hobbyists only', 'Licensed only to indie developers',
    'Somente para estudantes', 'Licença estudantil',
    'Apenas para desenvolvedores indie',
    'Somente para equipes pequenas',
    'Estudantes apenas',
    // Sem liberação de direitos de terceiros (sonda 18/12):
    // licença do arquivo não cobre pessoa/propriedade/sample.
    'Model release not obtained', 'Property release required',
    'No model release', 'Sample clearance required',
    'Contains uncleared samples', 'Samples not cleared',
    'Personality rights not cleared',
    'Autorização de imagem não obtida',
    'Sem autorização de imagem',
    'Direitos de imagem não liberados',
    'Samples não liberados',
    // Ainda dependente de aprovação (sonda 18/12): permissão
    // ainda por obter com outro nome sumia do gate.
    'Approval required before distribution',
    'Licensor approval required',
    'Prior written approval required',
    'Subject to licensor approval',
    'Final product approval required',
    'Quality-control approval required',
    'Approval must be obtained from the licensor',
    'Obtain licensor approval before release',
    'Aprovação do licenciante exigida',
    'Uso sujeito à aprovação',
    'Aprovação prévia necessária',
    'Aprovação final exigida',
    'Mediante aprovação prévia',
    'Solicitar aprovação ao autor',
    // Restrição de conteúdo incompatível (sonda 18/12): jogo
    // de ação/crime, trava sumia do gate.
    'No use in violent games', 'Violent content prohibited',
    'Not for use in gambling', 'Gambling use prohibited',
    'No adult content', 'Not for mature-rated games',
    'Military use prohibited',
    'Uso em jogos violentos proibido',
    'Proibido uso em apostas', 'Sem uso militar',
    'Conteúdo adulto proibido',
    // Travada em outro campo de uso (sonda 18/12): jogo web
    // interativo não é filme/publicidade/rede social.
    'For film and television only', 'Film/TV only',
    'Advertising use only', 'For social media use only',
    'Presentation use only', 'Music video only',
    'YouTube videos only', 'Only for advertising',
    'Apenas para cinema e televisão',
    'Somente para publicidade',
    'Apenas para redes sociais',
    'Somente para apresentações',
    'Uso publicitário apenas',
    // Veda código aberto / só projeto fechado (sonda 18/12):
    // repositório do jogo é público.
    'Not for use in open-source projects',
    'No open-source use', 'Open source use prohibited',
    'Closed-source use only', 'Only for closed-source projects',
    'Source code must not be published',
    'Do not publish the source code',
    'Uso em código aberto proibido',
    'Proibido uso em código aberto',
    'Somente para projeto fechado',
    'Código-fonte não pode ser publicado',
    // Sem direitos sync/master/execução (sonda 18/12): o jogo
    // exerce esses direitos ao tocar o ativo.
    'Sync license required', 'Synchronization license required',
    'Master rights not included',
    'Synchronization rights not included',
    'Public performance rights not granted',
    'Mechanical rights not included', 'Sync rights excluded',
    'Does not include sync rights', 'No master rights',
    'Direitos de sincronização não incluídos',
    'Licença de sincronização exigida',
    'Direitos de execução pública não incluídos',
    'Sem direitos de sincronização',
    // Licença genérica/termos externos (sonda 18/12): campo
    // não diz qual licença vale.
    'Creative Commons license', 'Licença Creative Commons',
    'Custom license', 'Licença personalizada',
    'Subject to EULA', 'EULA applies', 'Sujeito ao EULA',
    'See license terms on our website',
    'License terms available on our website',
    'Licensed under our standard terms',
    'Terms and conditions apply',
    'Consulte os termos de uso no site',
    'Termos disponíveis no nosso site',
    'Sujeito aos termos do site',
    'Licença sob nossos termos',
    // Audiência só adulta (sonda 18/12): jogo p/ todos os
    // jogadores, sem campo de classificação etária.
    'Adults only (18+)', 'For adults only',
    'Only for adults', 'Adult audiences only',
    'Mature audiences only', '18+ only',
    'Not for children', 'Not suitable for minors',
    'Users must be 18 or older',
    'Somente para adultos',
    'Apenas maiores de 18 anos',
    'Proibido para menores de 18 anos',
    'Conteúdo adulto apenas',
    // Modelo de monetização travado (sonda 18/12): sem campo
    // para declarar o modelo do jogo.
    'No microtransactions', 'Microtransactions prohibited',
    'Microtransactions are not allowed',
    'Free-to-play games only', 'Free to play only',
    'Only for free-to-play games',
    'Premium games only', 'Paid games only',
    'Only for premium games',
    'No loot boxes', 'Loot boxes prohibited',
    'Microtransações proibidas',
    'Proibidas microtransações', 'Sem microtransações',
    'Somente para jogos gratuitos',
    'Apenas jogos free-to-play', 'Jogos gratuitos apenas',
    'Somente para jogos premium', 'Apenas jogos pagos',
    'Jogos pagos apenas', 'Loot boxes proibidas',
    'Sem loot boxes']) {
    const entrada = completa();
    entrada.fontes[0].license = licenca;
    assert.ok(avaliarGate(entrada).reprovas.some((r) => /licença-placeholder/.test(r)), licenca);
  }
  // Licença nomeada de verdade segue aprovando.
  for (const licenca of ['MIT', 'ODbL', 'CC0-1.0', 'Apache-2.0', 'CC BY 4.0',
    'MIT (redistribution permitted)',
    'MIT (no permission required)',
    'MIT (modification and derivative works permitted)',
    'MIT (no watermark)', 'MIT (watermark removed)',
    'CC0-1.0 (sem marca dágua)',
    'MIT (preview and production use permitted)',
    'MIT (sublicensing and transfer permitted)',
    'CC0-1.0 (multi-user, transferable)',
    'MIT (perpetual, does not expire)',
    'MIT (valid for commercial use)',
    'CC0-1.0 (sem expiração, sem prazo)',
    'Subscription (perpetual use of downloaded assets)',
    'MIT (territory: worldwide, no revenue cap)',
    'CC0-1.0 (território: mundial, sem limite de faturamento)',
    'MIT (no copyleft)', 'CC0-1.0 (sem copyleft)',
    'BSL-1.0', 'Boost Software License 1.0',
    'MIT (unlimited copies, users and projects)',
    'MIT (multiple projects, no copy limit)',
    'CC0-1.0 (cópias e usuários ilimitados)',
    'CC0-1.0 (sem limite de cópias)',
    'MIT (for use in any game engine, including Unity and Unreal)',
    'CC0-1.0 (games permitted, engine-agnostic)',
    'MIT (Unity and Unreal supported)',
    'CC0-1.0 (uso em jogos permitido, qualquer engine)',
    'Royalty-free license', 'MIT (no royalties)',
    'CC0-1.0 (sem royalties, livre de royalties)',
    'Irrevocable license', 'MIT (irrevocable, non-revocable)',
    'CC0-1.0 (licença irrevogável, não revogável)',
    'MIT (streaming and broadcasting permitted)',
    'MIT (no streaming restrictions)',
    'CC0-1.0 (transmissão ao vivo permitida)',
    'MIT (all platforms)', 'MIT (cross-platform)',
    'MIT (Windows, macOS, Linux, mobile and web supported)',
    'CC0-1.0 (todas as plataformas)',
    'CC0-1.0 (sem restrição de plataforma)',
    'MIT (online and offline use permitted)',
    'MIT (real-time use permitted)',
    'MIT (print and digital use permitted)',
    'CC0-1.0 (uso online e em tempo real permitido)',
    'MIT (no extended license required)',
    'MIT (additional license not required)',
    'CC0-1.0 (extended license included)',
    'CC0-1.0 (licença estendida incluída)',
    'MIT (licença adicional não exigida)',
    'MIT (standalone use permitted)',
    'MIT (no standalone restrictions)',
    'CC0-1.0 (embedded and standalone use permitted)',
    'CC0-1.0 (uso avulso e incorporado permitido)',
    'MIT (students and professionals)',
    'CC0-1.0 (indie and studio use permitted)',
    'MIT (para estudantes e profissionais)',
    'CC0-1.0 (equipes de qualquer tamanho)',
    'MIT (model and property releases obtained)',
    'CC0-1.0 (samples cleared)',
    'MIT (no model release required)',
    'CC0-1.0 (autorização de imagem obtida)',
    'MIT (no approval required)',
    'MIT (no licensor approval required)',
    'CC0-1.0 (approval not required)',
    'MIT (licensor approval obtained)',
    'CC0-1.0 (aprovação não exigida)',
    'CC0-1.0 (aprovação do licenciante obtida)',
    'MIT (violent games and gambling themes permitted)',
    'MIT (no violent content restrictions)',
    'MIT (military and adult themes permitted)',
    'CC0-1.0 (uso em jogos violentos permitido)',
    'MIT (film, advertising and games permitted)',
    'MIT (no field-of-use restrictions)',
    'CC0-1.0 (uso em publicidade, cinema e jogos permitido)',
    'CC0-1.0 (sem restrição de campo de uso)',
    'MIT (open-source use permitted)',
    'MIT (no open-source restrictions)',
    'CC0-1.0 (uso em código aberto permitido)',
    'MIT (sync and master rights included)',
    'MIT (no sync license required)',
    'MIT (public performance rights included)',
    'CC0-1.0 (direitos de sincronização incluídos)',
    'MIT License', 'Creative Commons Attribution 4.0',
    'Creative Commons license (CC BY 4.0)',
    'MIT (licensed under the terms of the MIT license)',
    'MIT (no EULA required)',
    'CC0-1.0 (sem EULA, termos no registro)',
    'MIT (suitable for all ages)',
    'MIT (no age restriction)',
    'CC0-1.0 (para todas as idades)',
    'MIT (children and adults permitted)',
    'MIT (microtransactions permitted)',
    'MIT (no microtransaction restrictions)',
    'MIT (free-to-play and premium games permitted)',
    'CC0-1.0 (modelo de monetização livre)',
    'MIT (loot boxes permitted)']) {
    const entrada = completa();
    entrada.fontes[0].license = licenca;
    assert.equal(avaliarGate(entrada).aprovado, true, licenca);
  }
  // Regressão (sonda 18/12): licença que exige atribuição pelo
  // próprio nome com attribution_required=false aprovava sem crédito
  // nenhum — a obrigação sumia pela flag errada.
  for (const licenca of ['CC BY 4.0', 'CC-BY-SA-4.0', 'CC BY-NC-ND 4.0',
    'Creative Commons Attribution 4.0',
    'Attribution-ShareAlike 4.0 International', 'ODbL',
    'Open Database License', 'ODC-By 1.0',
    'Attribution required', 'atribuição obrigatória']) {
    const entrada = completa();
    entrada.fontes[2].license = licenca;
    assert.ok(
      avaliarGate(entrada).reprovas.some((r) => /licença exige atribuição/.test(r)),
      licenca);
  }
  // Declarada a atribuição (flag + linha de créditos já na fixture),
  // a mesma licença aprova; dispensa explícita do autor também.
  const comAtribuicao = completa();
  comAtribuicao.fontes[2].license = 'CC BY 4.0';
  comAtribuicao.fontes[2].attribution_required = true;
  assert.equal(avaliarGate(comAtribuicao).aprovado, true);
  const dispensada = completa();
  dispensada.fontes[2].license = 'CC BY 4.0 (attribution waived by the author)';
  assert.equal(avaliarGate(dispensada).aprovado, true);
  // Regressão (sonda 18/12): aviso de copyright das permissivas —
  // ativo distribuído sob MIT/BSD/Apache/ISC/Zlib com a flag falsa
  // aprovava sem crédito/aviso nenhum. MIT-0/0BSD/Unlicense não
  // exigem aviso e seguem aprovando com a flag falsa.
  for (const licenca of ['MIT', 'MIT License', 'BSD-3-Clause',
    'BSD-2-Clause', 'Apache-2.0', 'Apache License 2.0', 'ISC',
    'Zlib']) {
    const entrada = completa();
    entrada.fontes[2].license = licenca;
    assert.ok(
      avaliarGate(entrada).reprovas.some((r) => /licença exige atribuição/.test(r)),
      licenca);
  }
  for (const licenca of ['MIT-0', 'MIT No Attribution', '0BSD',
    'Unlicense', 'CC0-1.0']) {
    const entrada = completa();
    entrada.fontes[2].license = licenca;
    assert.equal(avaliarGate(entrada).aprovado, true, licenca);
  }
  // Regressão (sonda 18/12): licença não-comercial pelo próprio nome
  // com commercial_use_prohibited=false aprovava o gate --comercial.
  // No modo comercial reprova nomeada; no público gratuito, NC segue
  // distribuível e não reprova por esta régua.
  for (const licenca of ['CC-BY-NC-4.0', 'CC BY-NC 4.0',
    'Editorial use only', 'Personal use only',
    'Non-commercial use only', 'uso não comercial', 'uso pessoal',
    'commercial use prohibited', 'proibido uso comercial',
    'Not for commercial use', 'No commercial use',
    'Commercial use is not permitted',
    'Prohibited for commercial purposes',
    'Uso comercial não permitido', 'Vedado para fins comerciais',
    // Restrição sem a palavra "comercial" (sonda 18/12): uso só
    // educacional/acadêmico/pesquisa, sem fins lucrativos e proibição
    // de venda/revenda também excluem o build comercial.
    'Educational use only', 'Academic purposes only',
    'Research use only', 'Free for personal and educational use',
    'For non-profit use only', 'Not for profit',
    'uso sem fins lucrativos', 'fins não lucrativos',
    'Not for sale', 'Resale prohibited', 'Cannot be sold',
    'venda proibida', 'proibida a revenda',
    'somente uso educacional', 'apenas fins acadêmicos',
    'uso educacional apenas',
    // Proibição de monetização/publicidade/compras no aplicativo
    // (sonda 18/12): família do NC, reprova só no comercial.
    'Monetization prohibited', 'No monetization',
    'Cannot be monetized', 'Advertising prohibited',
    'No ads', 'Ads not allowed', 'No advertising',
    'In-app purchases prohibited', 'No in-app purchases',
    'Monetização proibida', 'Não pode ser monetizado',
    'Publicidade proibida', 'Sem publicidade',
    'Compras no aplicativo proibidas',
    'Sem compras no aplicativo']) {
    const comercial = completa();
    comercial.comercial = true;
    comercial.marcas[0].estado = 'resolvido';
    comercial.fontes[0].license = licenca;
    comercial.fontes[0].commercial_use_prohibited = false;
    assert.ok(
      avaliarGate(comercial).reprovas.some((r) => /licença proíbe uso comercial/.test(r)),
      licenca);
    const gratuito = completa();
    gratuito.fontes[0].license = licenca;
    gratuito.fontes[0].commercial_use_prohibited = false;
    assert.equal(avaliarGate(gratuito).aprovado, true, licenca);
  }
  // Licença nomeada sem restrição segue aprovando o comercial,
  // inclusive citando uso educacional permitido (não "somente").
  for (const licenca of ['MIT', 'CC BY 4.0', 'CC BY 4.0 (uso educacional permitido)',
    'MIT (monetization permitted)',
    'MIT (ads and in-app purchases permitted)',
    'MIT (no advertising restrictions)',
    'CC0-1.0 (monetização e publicidade permitidas)']) {
    const comercial = completa();
    comercial.comercial = true;
    comercial.marcas[0].estado = 'resolvido';
    comercial.fontes[0].license = licenca;
    comercial.fontes[0].commercial_use_prohibited = false;
    assert.equal(avaliarGate(comercial).aprovado, true, licenca);
  }
  // Regressão (sonda 18/12): status pendente com outro nome aprovava
  // produção e fonte interna sustentando conteúdo distribuído.
  for (const status of ['pending', 'pending_verification',
    'aguardando verificação', 'em verificação', 'a verificar',
    'to be verified', 'unverified', 'não verificado',
    'em análise', 'under review', 'a confirmar',
    // Sonda 18/12 (irmãos): andamento/espera em EN também é pendência.
    'em andamento', 'in progress', 'ongoing',
    'awaiting verification', 'awaiting review', 'a revisar',
    'to be reviewed', 'needs verification', 'not yet verified',
    'por verificar',
    // Sonda 18/12 (terminal): licença revogada/expirada/suspensa
    // aprovava produção e interna igual à pendente.
    'license revoked', 'licença revogada', 'expired', 'expirado',
    'vencido', 'suspended', 'suspenso', 'withdrawn', 'cancelled',
    'canceled', 'cancelado', 'invalid', 'inválido', 'denied',
    'negado', 'rejected', 'rejeitado',
    // Sonda 18/12 (não aprovado/bloqueado): status sem aprovação ou
    // parado aprovava produção e interna igual ao pendente.
    'unapproved', 'not approved', 'not yet approved',
    'não aprovado', 'disapproved', 'reprovado', 'blocked',
    'bloqueado', 'on hold', 'em espera', 'waiting', 'incomplete',
    'incompleto', 'missing', 'faltando', 'open', 'aberto',
    'todo', 'a fazer']) {
    const producao = completa();
    producao.fontes[0].status = status;
    assert.ok(avaliarGate(producao).reprovas.some((r) => /status pendente/.test(r)), status);
    const interna = completa();
    interna.fontes[1].status = status;
    assert.equal(avaliarGate(interna).aprovado, false, status);
  }
  const statusOk = completa();
  statusOk.fontes[0].status = 'PROVA_ARQUIVADA';
  assert.equal(avaliarGate(statusOk).aprovado, true);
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
