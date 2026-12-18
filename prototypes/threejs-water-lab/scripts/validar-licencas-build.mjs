// Gate fail-closed de build público (nº 16, onda 3; prep-16 §3.4).
// NÃO entra no `npm run check`: desenvolvimento interno continua livre.
// Este é o comando que autoriza chamar um artefato de "build público";
// gate verde não é parecer jurídico (release comercial exige D4/revisão).
//
// Uso (cwd = raiz do lab):
//   node scripts/validar-licencas-build.mjs [--comercial]
// Exit 0 = pode declarar build público; exit 1 = lista itemizada do que falta.
// Hoje reprova por desenho: LICENSE raiz ausente (D4), citação exata da
// ortoimagem nula (fonte primária pendente), DEM PENDENTE_VERIFICACAO
// sustentando relevo, ônibus de fonte REFERENCIA_INTERNA distribuído e
// GLBs ainda ponteiros LFS não materializados neste clone.

import { closeSync, existsSync, lstatSync, openSync, readFileSync, readdirSync, readSync, statSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { creditosFonteIds } from '../src/creditosCore.mjs';
import { gerarNotices, parseJsonEstrito, validarLockContraPackage } from './gerar-notices.mjs';
import { creditosTextoPlano } from '../src/creditosCore.mjs';

// Inventário declarado de ativos distribuídos (public/ + vendor/;
// .bin/JSON de public/data|world são dado derivado de proveniência).
// Ativo novo distribuído sem linha aqui + entrada no registro = reprova
// na revisão deste inventário; caminho sumido do disco também reprova.
export const ATIVOS_DISTRIBUIDOS = [
  { caminho: 'public/assets/vehicles/car-v14.glb', fonteId: 'glb-premium-saloon-cc0', modelo: true },
  // Sidecars JSON de metadados do mesmo ativo (dimensões/hash/objetos):
  // distribuídos em public/assets, declarados com a fonte do modelo —
  // o do Torino reprova como REFERENCIA_INTERNA igual ao GLB (D4),
  // sem isenção por ser "só metadado" (nomeia até o emblema Torino).
  { caminho: 'public/assets/vehicles/car-v14.json', fonteId: 'glb-premium-saloon-cc0', modelo: false },
  { caminho: 'public/assets/vehicles/torino-31065/onibus_torino_31065_v03.glb', fonteId: 'onibus-torino-autoral', modelo: true },
  { caminho: 'public/assets/vehicles/torino-31065/onibus_torino_31065_v03.json', fonteId: 'onibus-torino-autoral', modelo: false },
  { caminho: 'public/assets/city/salvador_lacerda_mvp_r30a11_full.glb', fonteId: 'osm-geofabrik', modelo: true },
  { caminho: 'vendor/rapier3d-compat/rapier.es.js', fonteId: 'rapier3d-compat', modelo: false },
];

// Espelho de VALID_USAGE_CLASS em tools/references/validate_registry.py
// (SSOT executável lá; test-licencas-build confere que não divergem).
export const CLASSES_USO = new Set([
  'PRODUCAO_APROVADA', 'PRODUCAO_COM_ATRIBUICAO', 'REFERENCIA_INTERNA',
  'PENDENTE_VERIFICACAO', 'TEMPORARIA', 'PROIBIDO_PRODUCAO',
]);
export const CLASSES_PRODUCAO = new Set(['PRODUCAO_APROVADA', 'PRODUCAO_COM_ATRIBUICAO']);

// Metadados conhecidos gerados/declarados (não são ativo de terceiro
// sem dono): créditos/notices gerados e pacote vendorizado declarado.
export const ARQUIVOS_PUBLICOS_CONHECIDOS = new Set([
  'public/CREDITS.txt', 'public/THIRD_PARTY_NOTICES.txt',
  'vendor/rapier3d-compat/LICENSE', 'vendor/rapier3d-compat/NOTICE',
  'vendor/rapier3d-compat/PATCH-LOCAL.md',
  'vendor/rapier3d-compat/package.json',
]);

const CAMINHOS_DECLARADOS = new Set(ATIVOS_DISTRIBUIDOS.map((a) => a.caminho));
// Sidecar .json de mesmo stem do ativo declarado (car-v14.json ao lado
// de car-v14.glb) é metadado do ativo já inventariado.
const STEMS_DECLARADOS = new Set(
  [...CAMINHOS_DECLARADOS].map((c) => c.replace(/\.[^/.]+$/, '')));

// Fail-closed invertido: arquivo distribuído só passa se declarado,
// conhecido, sidecar de declarado ou dado derivado (.bin/.json exatos
// de public/data|world, governados por proveniência/contratos). A
// varredura anterior era lista de extensões: ativo sem extensão,
// oculto (.env/.glb), .pem/.key, .bak/.dat ou qualquer formato fora
// da lista escapava do inventário sem reprovar (sonda 17/12). Extensão
// maiúscula (.JSON/.BIN) não é a exceção: os gates Python varrem
// *.json/*.bin minúsculos e não governam a variante.
export function arquivoNaoDeclarado(rel, { dadoDerivado = false } = {}) {
  if (CAMINHOS_DECLARADOS.has(rel) || ARQUIVOS_PUBLICOS_CONHECIDOS.has(rel)) {
    return false;
  }
  const ext = extname(rel);
  if (dadoDerivado && (ext === '.bin' || ext === '.json')) return false;
  if (ext === '.json' && STEMS_DECLARADOS.has(rel.slice(0, -'.json'.length))) {
    return false;
  }
  return true;
}

// Espelho de LICENCA_PLACEHOLDER em validate_registry.py (inclui a
// ausência de licença com outro nome: "Proprietary"/"UNLICENSED"/
// "todos os direitos reservados" aprovavam produção, sonda 18/12).
export const LICENCA_PLACEHOLDER =
  /pendente|desconhecid|unknown|tbd|a definir|sem licen[çc]a|n[ãa]o verificad|propriet|unlicensed|not licensed|n[ãa]o licenciad|no licen[cs]e|see licen[cs]e in|all rights reserved|direitos reservados|sem direitos|uso proibido|uso interno|internal use only|^\s*(?:none|n\/?a)\s*$/i;

const textoOk = (v) => typeof v === 'string' && v.trim().length > 0;
const listaTextosOk = (v) => Array.isArray(v) && v.length > 0 && v.every(textoOk);

// Ponteiro LFS mesmo com BOM/espaço inicial: startsWith exato deixava
// ponteiro disfarçado passar como asset materializado.
export function detectarPonteiroLfs(cabeca) {
  return /^\uFEFF?\s*version https:\/\/git-lfs\.github\.com\/spec\/v1\b/.test(cabeca ?? '');
}

// Núcleo puro: entrada sintética nos testes, entrada real no CLI abaixo.
export function avaliarGate(entrada) {
  const reprovas = [];
  const avisos = [];
  const fontes = new Map();
  for (const f of entrada.fontes ?? []) {
    // Id duplicado não pode esconder a entrada ruim atrás da boa (Map
    // sobrescrevia em silêncio): reprova nomeado e mantém a primeira.
    if (!textoOk(f?.id) || fontes.has(f.id)) {
      reprovas.push(`fonte sem id ou com id duplicado no registro: ${f?.id ?? 'null'}`);
      continue;
    }
    fontes.set(f.id, f);
  }
  const creditos = new Set(entrada.creditosFonteIds ?? []);

  if (!entrada.licenseRaiz) reprovas.push('LICENSE ausente/vazia na raiz (decisão D4 pendente)');

  for (const fonte of fontes.values()) {
    const producao = CLASSES_PRODUCAO.has(fonte.usage_class);
    // Tipos estritos espelhando validate_registry.py: purpose com
    // objeto, status "pendente" minúsculo e flag string já aprovaram
    // neste gate (sonda 17/12).
    if ('purpose' in fonte && fonte.purpose != null
        && !(Array.isArray(fonte.purpose) && fonte.purpose.every(textoOk))) {
      reprovas.push(`purpose deve ser lista de textos não vazios: ${fonte.id}`);
    }
    for (const campo of ['attribution_required', 'commercial_use_prohibited']) {
      if (campo in fonte && typeof fonte[campo] !== 'boolean') {
        reprovas.push(`${campo} deve ser booleano: ${fonte.id}`);
      }
    }
    if ('status' in fonte && fonte.status != null && !textoOk(fonte.status)) {
      reprovas.push(`status deve ser texto não vazio: ${fonte.id}`);
    }
    if (!CLASSES_USO.has(fonte.usage_class)) {
      reprovas.push(`usage_class inválida no registro: ${fonte.id} = ${fonte.usage_class ?? 'null'}`);
      continue;
    }
    if (producao) {
      if (!textoOk(fonte.license)) reprovas.push(`fonte de produção sem license: ${fonte.id}`);
      else if (LICENCA_PLACEHOLDER.test(fonte.license)) {
        reprovas.push(`fonte de produção com licença-placeholder: ${fonte.id} (${fonte.license})`);
      }
      if (!listaTextosOk(fonte.purpose)) {
        reprovas.push(`fonte de produção sem purpose declarado (lista não vazia): ${fonte.id}`);
      }
      if (/pendente/i.test(fonte.status ?? '')) reprovas.push(`fonte de produção com status pendente: ${fonte.id} (${fonte.status})`);
      if (fonte.commercial_use_prohibited) reprovas.push(`fonte de produção com commercial_use_prohibited=true: ${fonte.id}`);
      if (fonte.usage_class === 'PRODUCAO_COM_ATRIBUICAO' && fonte.attribution_required !== true) {
        reprovas.push(`PRODUCAO_COM_ATRIBUICAO sem attribution_required=true: ${fonte.id}`);
      }
      if (fonte.attribution_required === true && !creditos.has(fonte.id)) {
        reprovas.push(`fonte de produção com atribuição obrigatória sem linha em CREDITOS: ${fonte.id}`);
      }
    }
    // Fonte não-produção que sustenta conteúdo distribuído (purpose
    // declarado) bloqueia o build público: DEM pendente, ortoimagem
    // interna/comercial proibido. Sem purpose (ex.: Google proibido,
    // captura legada) é só referência controlada e não reprova aqui.
    // PROIBIDO_PRODUCAO/TEMPORARIA com purpose declarado reprova mesmo
    // sem status pendente (espelho de validate_registry.py): finalidade
    // declarada em classe que nunca sustenta produção é contradição, não
    // referência controlada. REFERENCIA_INTERNA com purpose só bloqueia
    // quando pendente/comercial proibido (medição interna declarada).
    if (!producao && listaTextosOk(fonte.purpose) && (
      fonte.usage_class === 'PENDENTE_VERIFICACAO'
      || fonte.usage_class === 'PROIBIDO_PRODUCAO'
      || fonte.usage_class === 'TEMPORARIA'
      || /pendente/i.test(fonte.status ?? '')
      || fonte.commercial_use_prohibited === true
    )) {
      reprovas.push(`fonte ${fonte.usage_class} pendente/proibida sustentando conteúdo distribuído: ${fonte.id} (status=${fonte.status ?? '—'})`);
    }
    if (fonte.attribution_required === true && 'attribution_text_exact' in fonte && !textoOk(fonte.attribution_text_exact)) {
      reprovas.push(`attribution_text_exact nulo (citação provisória) para fonte que sustenta geometria distribuída: ${fonte.id}`);
    }
  }

  const creditosLista = entrada.creditosFonteIds ?? [];
  if (creditos.size !== creditosLista.length || creditosLista.some((id) => !textoOk(id))) {
    reprovas.push('CREDITOS com fonteId duplicado ou inválido');
  }
  for (const id of creditos) {
    if (!fontes.has(id)) reprovas.push(`linha de CREDITOS com fonteId sem entrada no registro: ${id}`);
  }

  const caminhosAtivos = new Set();
  for (const ativo of entrada.ativos ?? []) {
    // Caminho declarado tem de ficar em public/ ou vendor/: traversal
    // ("../segredo.glb") apontava o inventário para fora do artefato.
    const caminhoSeguro = textoOk(ativo.caminho)
      && /^(public|vendor)\//.test(ativo.caminho)
      && !ativo.caminho.includes('\\')
      && !ativo.caminho.split('/').some((p) => p === '' || p === '.' || p === '..');
    if (!caminhoSeguro || caminhosAtivos.has(ativo.caminho)) {
      reprovas.push(`ativo distribuído com caminho inválido/duplicado: ${ativo.caminho ?? 'null'}`);
    }
    caminhosAtivos.add(ativo.caminho);
    if (!ativo.existe) reprovas.push(`ativo distribuído declarado ausente no disco: ${ativo.caminho}`);
    if (ativo.existe && ativo.materializado === false) {
      reprovas.push(`ativo distribuído é ponteiro LFS não materializado (build público iria quebrado/sem prova de hash): ${ativo.caminho}`);
    }
    const fonte = ativo.fonteId ? fontes.get(ativo.fonteId) : null;
    if (!fonte) {
      reprovas.push(`ativo distribuído sem entrada no registro de fontes: ${ativo.caminho} (fonteId=${ativo.fonteId ?? 'null'})`);
      continue;
    }
    if (!CLASSES_PRODUCAO.has(fonte.usage_class)) {
      reprovas.push(`ativo distribuído sustentado por fonte não-produção ${fonte.usage_class}: ${ativo.caminho} -> ${fonte.id}`);
    }
    if (ativo.modelo && fonte.license === 'CC0-1.0' && !ativo.provaOk) {
      reprovas.push(`prova CC0 ausente/inconclusiva para modelo distribuído: ${ativo.caminho} (${fonte.id})`);
    }
  }
  for (const caminho of entrada.ativosNaoDeclarados ?? []) {
    reprovas.push(`ativo binário em public/assets ou vendor sem declaração no inventário do gate: ${caminho}`);
  }

  if (!entrada.noticesOk) reprovas.push('THIRD_PARTY_NOTICES.txt/CREDITS.txt divergente do lockfile/créditos (rodar gerar-notices.mjs)');
  if (entrada.marcas == null) reprovas.push('docs/MARCAS_E_OBRAS.md ausente: inventário de marcas é pré-condição do build público');
  if (entrada.marcasErro) reprovas.push(`docs/MARCAS_E_OBRAS.md ilegível para o gate: ${entrada.marcasErro}`);

  for (const marca of entrada.marcas ?? []) {
    // Fail-closed: só estado explicitamente resolvido libera. Sinônimo
    // de pendência ("aberto", "a fazer", "não removido", "concluído
    // sem remoção", "ainda aguardando") não pode furar o gate por não
    // conter a palavra "pendente" — negação/espera vence o verbo de
    // conclusão na mesma frase.
    const estado = String(marca.estado ?? '');
    const resolvido = !/pendente|aberto|a fazer|não|nao\b|sem\b|aguardando|ainda|falta|em andamento|em revis|parcial|ressalva|segue|continua|restante|provis[óo]ri|tempor[áa]ri|em parte/i.test(estado)
      && /resolvid|conclu|feito|aprovad|removid|fictionalizad|licenciad|autorizad|regularizad|eliminad|apagad|descaracterizad/i.test(estado);
    // Ação também é fail-closed invertida: lista de verbos bloqueantes
    // deixava sinônimo fora dela ("eliminar marca", "apagar",
    // "regularizar") aprovar comercial com estado pendente (sonda
    // 17/12). Só ação explicitamente liberada (manter o uso
    // nominativo, nenhuma ação) não bloqueia item não resolvido — e
    // só na forma exata: prefixo liberava "nenhuma ação tomada
    // ainda", "manter marca até remover" e "sem ação até
    // fictionalizar" com estado pendente (sonda 18/12). Estado
    // "resolvido parcialmente"/"aprovado com ressalvas" idem: verbo
    // de conclusão com parcial/ressalva não é resolvido.
    const acaoLiberada = /^\s*(?:manter(?:\s+(?:uso\s+)?(?:nominativo|descritivo))?|nenhuma(?:\s+a[çc][ãa]o)?|sem\s+a[çc][ãa]o)\s*(?:\([^)]*\))?\s*\.?\s*$/i
      .test(marca.acao ?? '');
    if (!resolvido && !acaoLiberada) {
      const msg = `marca/obra com ação "${marca.acao}" ainda não resolvida (estado="${estado}"): ${marca.item}`;
      if (entrada.comercial) reprovas.push(msg); else avisos.push(msg);
    }
  }

  return { aprovado: reprovas.length === 0, reprovas, avisos };
}

export function lerMarcas(textoMd) {
  // Tabela de docs/MARCAS_E_OBRAS.md:
  // | item | onde | direito | risco | ação | estado |
  // Só linhas da tabela com esse cabeçalho contam (outra tabela do doc
  // não vira marca fantasma) e linha malformada dentro dela lança erro
  // nomeado em vez de sumir em silêncio (fail-open anterior: item
  // pendente com célula a menos desaparecia do gate).
  const marcas = [];
  let naTabela = false;
  let viuTabela = false;
  let brancoNaTabela = false;
  // Só tabela renderizada conta: exemplo em cerca de código ou tabela
  // comentada em HTML não é inventário (sonda 18/12: doc só com a
  // tabela dentro de ```/<!-- --> aprovava comercial com a marca
  // "resolvida" do exemplo). Linha escondida vira branco, para não
  // costurar linhas dos dois lados da cerca/comentário numa tabela só.
  const linhasVisiveis = [];
  let cerca = null;
  let comentario = false;
  for (const linhaBruta of textoMd.split('\n')) {
    if (cerca) {
      const fecha = linhaBruta.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (fecha && fecha[1][0] === cerca.char && fecha[1].length >= cerca.len) {
        cerca = null;
      }
      linhasVisiveis.push('');
      continue;
    }
    if (!comentario) {
      const abre = linhaBruta.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (abre && !(abre[1][0] === '`' && abre[2].includes('`'))) {
        cerca = { char: abre[1][0], len: abre[1].length };
        linhasVisiveis.push('');
        continue;
      }
    }
    let visivel = '';
    let ticks = 0;
    for (let i = 0; i < linhaBruta.length;) {
      if (comentario) {
        const fim = linhaBruta.indexOf('-->', i);
        if (fim < 0) { i = linhaBruta.length; break; }
        comentario = false;
        i = fim + 3;
        continue;
      }
      if (linhaBruta[i] === '`') {
        let j = i;
        while (linhaBruta[j] === '`') j += 1;
        if (ticks === 0) ticks = j - i;
        else if (j - i === ticks) ticks = 0;
        visivel += linhaBruta.slice(i, j);
        i = j;
        continue;
      }
      if (ticks === 0 && linhaBruta.startsWith('<!--', i)) {
        comentario = true;
        i += 4;
        continue;
      }
      visivel += linhaBruta[i];
      i += 1;
    }
    linhasVisiveis.push(visivel);
  }
  if (cerca || comentario) {
    throw new Error('cerca de código/comentário HTML sem fechamento no inventário de marcas');
  }
  for (const linhaBruta of linhasVisiveis) {
    // Markdown tolera até 3 espaços iniciais na linha da tabela: sem
    // aparar, " | Hilux | … | pendente |" encerrava a tabela em
    // silêncio e a marca sumia do gate (sonda 17/12). Com 4+ espaços
    // (ou tab) é bloco de código, não tabela: inventário ambíguo
    // reprova nomeado em vez de contar ou sumir.
    if (/^(?: {4,}|\t)/.test(linhaBruta) && linhaBruta.trimStart().startsWith('|')) {
      throw new Error(`linha da tabela de marcas indentada como bloco de código (fora da tabela renderizada): ${linhaBruta.trim().slice(0, 120)}`);
    }
    const linha = linhaBruta.trimStart();
    if (/^\|\s*Item\s*\|.*\|\s*Estado\s*\|\s*$/i.test(linha)) { naTabela = true; viuTabela = true; brancoNaTabela = false; continue; }
    if (!naTabela) continue;
    if (!linha.trim()) { brancoNaTabela = true; continue; }
    if (!linha.startsWith('|')) { naTabela = false; brancoNaTabela = false; continue; }
    // Linha de tabela depois de linha em branco: em Markdown a tabela
    // já acabou, então a linha não renderiza como marca — mas quem
    // editou o inventário acha que declarou o item. Inventário
    // ambíguo reprova nomeado em vez de aprovar sem a marca.
    if (brancoNaTabela) {
      throw new Error(`linha da tabela de marcas após linha em branco (fora da tabela renderizada): ${linha.slice(0, 120)}`);
    }
    if (/^\|[\s:|-]+\|$/.test(linha)) continue;
    const celulas = linha.split('|').slice(1, -1).map((c) => c.trim());
    if (celulas.length !== 6 || !celulas[0] || !celulas[4] || !celulas[5]) {
      throw new Error(`linha da tabela de marcas malformada (esperadas 6 células com item/ação/estado): ${linha.slice(0, 120)}`);
    }
    marcas.push({ item: celulas[0], acao: celulas[4], estado: celulas[5] });
  }
  // Sem tabela reconhecida (cabeçalho renomeado, doc esvaziado) o gate
  // aprovava comercial com zero marcas: inventário ilegível reprova.
  if (!viuTabela) throw new Error('tabela de marcas não encontrada (cabeçalho Item…Estado)');
  if (!marcas.length) throw new Error('tabela de marcas vazia');
  return marcas;
}

const ehPrincipal = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (ehPrincipal) {
  // Argumento desconhecido reprova: "--comercia" digitado errado rodava
  // o gate não-comercial e podia aprovar o que o comercial reprova.
  const args = process.argv.slice(2);
  if (args.some((a) => a !== '--comercial') || args.length > 1) {
    console.error(`uso: node scripts/validar-licencas-build.mjs [--comercial] (recebido: ${args.join(' ')})`);
    process.exit(2);
  }
  const raizLab = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const raizRepo = resolve(raizLab, '..', '..');
  // Estrito: chave duplicada no registro/lock lavava usage_class/
  // license com a última vencendo (ver parseJsonEstrito).
  const lerJson = (caminho) => parseJsonEstrito(readFileSync(caminho, 'utf8'));
  let registro; let lock;
  try {
    registro = lerJson(resolve(raizRepo, 'docs/references/SOURCE_REGISTRY.json'));
    lock = lerJson(resolve(raizLab, 'package-lock.json'));
    if (!Array.isArray(registro?.sources)) throw new Error('SOURCE_REGISTRY sem sources[]');
  } catch (erro) {
    console.error(`REPROVA: registro/lock ilegível para o gate: ${erro.message}`);
    process.exit(1);
  }
  const lerSe = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
  let noticesOk = false;
  try {
    const pkg = lerJson(resolve(raizLab, 'package.json'));
    const vendor = lerJson(resolve(raizLab, 'vendor/rapier3d-compat/package.json'));
    validarLockContraPackage(lock, pkg);
    noticesOk =
      lerSe(resolve(raizLab, 'public/THIRD_PARTY_NOTICES.txt')) === gerarNotices(lock, vendor) &&
      lerSe(resolve(raizLab, 'public/CREDITS.txt')) === creditosTextoPlano();
  } catch { noticesOk = false; }

  // Inventário automático: ativo novo distribuído sem declaração acima
  // reprova. Varre public/ inteiro e vendor/; em public/data|world o
  // formato .bin de setor e os JSON são dado derivado governado por
  // proveniência/contratos, mas textura/áudio/modelo escondido lá
  // reprova igual. Symlink (inclusive quebrado) não é seguido: entra
  // como não declarado nomeado, nunca some nem derruba a varredura.
  const naoDeclarados = [];
  const varrer = (dir, opcoes = {}) => {
    if (!existsSync(dir)) return;
    for (const nome of readdirSync(dir)) {
      const caminho = resolve(dir, nome);
      const rel = relative(raizLab, caminho).split('\\').join('/');
      const info = lstatSync(caminho);
      if (info.isSymbolicLink()) { naoDeclarados.push(`symlink:${rel}`); continue; }
      if (info.isDirectory()) { varrer(caminho, opcoes); continue; }
      if (arquivoNaoDeclarado(rel, opcoes)) naoDeclarados.push(rel);
    }
  };
  varrer(resolve(raizLab, 'public/assets'));
  varrer(resolve(raizLab, 'public/data'), { dadoDerivado: true });
  varrer(resolve(raizLab, 'public/world'), { dadoDerivado: true });
  // Raiz de public/ e qualquer pasta nova fora de assets/data/world:
  for (const nome of readdirSync(resolve(raizLab, 'public'))) {
    if (['assets', 'data', 'world'].includes(nome)) continue;
    const caminho = resolve(raizLab, 'public', nome);
    const info = lstatSync(caminho);
    if (info.isSymbolicLink()) naoDeclarados.push(`symlink:public/${nome}`);
    else if (info.isDirectory()) varrer(caminho);
    else if (arquivoNaoDeclarado(`public/${nome}`)) {
      naoDeclarados.push(`public/${nome}`);
    }
  }
  varrer(resolve(raizLab, 'vendor'));
  const fontesPorId = new Map(registro.sources.map((f) => [f.id, f]));
  const marcasTexto = lerSe(resolve(raizRepo, 'docs/MARCAS_E_OBRAS.md'));
  const licensePath = resolve(raizRepo, 'LICENSE');
  const lerCabeca = (caminhoAbs) => {
    const fd = openSync(caminhoAbs, 'r');
    try {
      const buf = Buffer.alloc(128);
      const lidos = readSync(fd, buf, 0, buf.length, 0);
      return buf.subarray(0, lidos).toString('utf8');
    } finally { closeSync(fd); }
  };

  const resultado = avaliarGate({
    comercial: args.includes('--comercial'),
    licenseRaiz: existsSync(licensePath) && statSync(licensePath).size > 0,
    fontes: registro.sources,
    creditosFonteIds: creditosFonteIds(),
    noticesOk,
    ...(() => {
      if (marcasTexto == null) return { marcas: null };
      try { return { marcas: lerMarcas(marcasTexto) }; }
      catch (erro) { return { marcas: [], marcasErro: erro.message }; }
    })(),
    ativosNaoDeclarados: naoDeclarados.sort(),
    ativos: ATIVOS_DISTRIBUIDOS.map((a) => {
      const caminhoAbs = resolve(raizLab, a.caminho);
      const existe = existsSync(caminhoAbs) && !lstatSync(caminhoAbs).isSymbolicLink();
      const cabeca = existe ? lerCabeca(caminhoAbs) : '';
      const prova = lerSe(resolve(raizRepo, `docs/references/provas/${a.fonteId}.md`));
      const sha = fontesPorId.get(a.fonteId)?.sha256;
      return {
        ...a,
        existe,
        materializado: existe && !detectarPonteiroLfs(cabeca),
        // Prova conclusiva: existe, cita CC0 e o SHA registrado da
        // fonte. Sem SHA no registro não há o que amarrar: reprova.
        provaOk: prova != null && prova.includes('CC0')
          && typeof sha === 'string' && sha.length === 64 && prova.includes(sha),
      };
    }),
  });
  for (const aviso of resultado.avisos) console.log(`AVISO: ${aviso}`);
  for (const reprova of resultado.reprovas) console.error(`REPROVA: ${reprova}`);
  console.log(resultado.aprovado
    ? 'Gate de licenças: APROVADO para declarar build público (não é parecer jurídico).'
    : `Gate de licenças: REPROVADO (${resultado.reprovas.length} item(ns)) — build NÃO pode ser declarado público.`);
  process.exit(resultado.aprovado ? 0 : 1);
}
