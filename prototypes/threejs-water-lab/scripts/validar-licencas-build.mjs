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
// Idem a licença ainda por confirmar/especificar: "a confirmar"/
// "to be confirmed"/"not specified"/"não especificada"/"indefinida"/
// "TBA"/"a verificar" aprovavam produção nos dois gates (sonda 18/12).
// Idem a que proíbe redistribuir ou só autoriza avaliação/demo:
// "Not for redistribution"/"Evaluation only"/"Trial version" não
// autorizam distribuir no jogo nem de graça, e aprovavam produção
// nos dois gates (sonda 18/12). Idem a licença ainda não concedida:
// "Permission required"/"License to be negotiated"/"sob consulta"/
// "permissão necessária" descrevem permissão a pedir, não licença
// obtida, e aprovavam produção nos dois gates (sonda 18/12).
// "no permission required" é o contrário e segue valendo.
// Idem a que proíbe obra derivada/modificação ("CC BY-ND 4.0",
// "Attribution-NoDerivatives", "modification prohibited", "sem
// obras derivadas"): o pipeline adapta o ativo (setoriza, reexporta,
// tinge, escala) e distribui a adaptação no jogo, que é exatamente
// o que ND veda — e aprovava produção, inclusive comercial, sem
// flag nenhuma para declarar a restrição (sonda 18/12).
// Idem o ativo só de prévia/comp/mockup ou proibido publicar/usar em
// produção ("Watermarked comp — preview only", "FPO", "Not for
// production use", "imagem com marca d'água, apenas prévia"): é a
// forma de stock/referência da avaliação/demo já fechada, e aprovava
// produção nos dois gates — inclusive como mídia utilizável em
// midia_producao_licenciada (sonda 18/12). Negação explícita ("no
// watermark", "sem marca d'água", "watermark removed") segue valendo.
// Idem a licença de assento/usuário único ou que veda transferir/
// sublicenciar ("Single-user license", "Non-sublicensable, non-
// transferable", "licença de usuário único, intransferível"): só
// autoriza quem adquiriu a usar o ativo, não embutir e distribuir
// a cada jogador — e não há flag para declarar a restrição, então
// ela sumia do gate e contava como mídia utilizável (sonda 18/12).
// Transferência/sublicenciamento permitidos seguem valendo.
// Idem a licença com prazo/subscrição ("Subscription license",
// "License expires 2027", "valid for one year", "licença por
// assinatura anual"): aprovava produção, inclusive comercial, sem
// campo nenhum de vencimento no registro para declarar quando a
// autorização acaba — o gate aprovava para sempre o que vence
// (sonda 18/12). Perpétua/sem expiração segue valendo.
// Idem a licença condicionada a território ou teto de faturamento
// ("License valid only in Brazil", "Territory: Brazil only",
// "valid while annual revenue is under USD 100,000", "licença
// válida apenas no Brasil", "faturamento de até R$ 500 mil"):
// aprovava produção, inclusive comercial, sem campo nenhum de
// território/teto no registro — o jogo distribuído online sai do
// território e o teto pode ser cruzado sem o gate saber (sonda
// 18/12). Mundial/sem teto segue valendo.
// Idem a licença copyleft/share-alike ("GPL-3.0-only", "AGPL-3.0",
// "CC BY-SA 4.0", "MPL-2.0", "obras derivadas sob a mesma
// licença"): aprovava produção, inclusive comercial, sem campo
// nenhum para declarar o cumprimento (fonte oferecida, obra
// derivada sob a mesma licença) — a obrigação sumia do gate e
// contava como mídia utilizável (sonda 18/12). Uso copyleft
// deliberado exige declarar o cumprimento no contrato, como já
// valia para as demais restrições. ODbL fica fora: é a licença
// do OSM já governada por atribuição/créditos neste gate, e obra
// produzida não herda a licença da base. Sem copyleft segue
// valendo.
// Idem a licença source-available restritiva pelo próprio nome
// ("BUSL-1.1", "Elastic License 2.0", "SSPL-1.0", "Commons
// Clause", "PolyForm Shield", "FSL-1.1"): não é open source —
// veda ou condiciona uso em produção/comercial/distribuição —
// e aprovava produção, inclusive comercial, sem flag nenhuma
// para declarar a restrição (sonda 18/12). Uso deliberado
// exige declarar no contrato. Boost ("BSL-1.0"/"Boost Software
// License", permissiva) não é BUSL e segue valendo.
// Idem a licença limitada em escopo quantitativo ("Licensed for
// one project only", "Single-project", "Up to 500,000 copies",
// "Licença para até 500 mil cópias", "até 5 usuários"): aprovava
// produção sem campo nenhum para declarar o teto — o jogo é
// escalável para todos os jogadores e distribuir além do teto
// (projeto/cópias/usuários) ultrapassaria a licença em silêncio
// (sonda 18/12). Uso deliberado dentro do teto exige declarar o
// limite no contrato. Ilimitado/sem limite segue valendo.
// Idem a licença travada em outra engine ou que veda uso em jogo
// ("Unreal Engine only", "Only for use with RPG Maker", "Unity
// Asset Store license", "Not for use in video games", "uso em
// jogos proibido"): aprovava produção, inclusive comercial, sem
// campo nenhum para declarar a trava — o jogo é Three.js para
// todos os jogadores, e ativo de outra engine/jogo proibido
// entraria em silêncio (sonda 18/12). Uso deliberado exige
// declarar a trava no contrato. Qualquer engine/jogos
// permitidos segue valendo.
// Idem a licença com royalties/participação na receita
// ("Royalty-bearing", "5% royalty on gross revenue", "Revenue
// share: 10%", "per-unit fee", "licença com royalties de 5%",
// "participação na receita"): aprovava produção, inclusive
// comercial, sem campo nenhum para declarar o pagamento devido
// a cada venda — a obrigação financeira sumia do gate e contava
// como mídia utilizável (sonda 18/12). Uso deliberado exige
// declarar o pagamento no contrato. Royalty-free/sem royalties
// segue valendo.
// Idem a licença revogável a qualquer tempo ou o uso sem licença
// por fair use ("Revocable license", "may be revoked at any
// time", "licença revogável", "Fair use"): aprovava produção,
// inclusive comercial, sem campo nenhum para declarar que a
// autorização pode sumir depois de distribuído a todos os
// jogadores — ou que nem licença há, só defesa jurídica a
// provar caso a caso (sonda 18/12). Uso deliberado exige
// declarar no contrato. Irrevogável segue valendo.
// Idem a licença que veda streaming/transmissão ("Streaming
// prohibited", "no broadcasting", "streaming rights not
// included", "transmissão ao vivo proibida"): aprovava
// produção, inclusive comercial, sem campo nenhum para
// declarar a trava — o jogo é para todos os jogadores, que
// transmitem gameplay, e ativo (sobretudo música) sem direito
// de transmissão entraria em silêncio (sonda 18/12). Uso
// deliberado exige declarar a trava no contrato. Streaming
// permitido/sem restrição segue valendo.
// Idem a licença travada em outra plataforma ("Windows only",
// "Licensed for mobile use only", "Console only", "somente
// para celular", "uso exclusivo em PC"): aprovava produção,
// inclusive comercial, sem campo nenhum para declarar a
// trava — o jogo é web (Three.js) para todos os jogadores, e
// ativo de plataforma alheia entraria em silêncio (sonda
// 18/12). É o elo da trava de engine já fechada. Uso
// deliberado exige declarar a trava no contrato. Todas as
// plataformas/cross-platform segue valendo; web segue
// valendo, como Three.js na trava de engine.
// Idem a licença travada em meio/modo incompatível com jogo
// web em tempo real ("Offline use only", "Online use
// prohibited", "Print only", "Rendering only", "Arch-viz
// only", "Real-time use prohibited", "uso offline apenas",
// "somente para renderização"): aprovava produção, inclusive
// comercial, sem campo nenhum para declarar a trava — ativo
// só de mídia impressa/render/archviz ou vedado online/tempo
// real entraria no jogo distribuído a todos em silêncio
// (sonda 18/12). É o elo da trava de plataforma/engine. Uso
// deliberado exige declarar a trava no contrato. Online/
// tempo real permitidos segue valendo.
// Idem a licença que exige licença estendida/adicional/separada
// para o uso pretendido ("Extended license required for games",
// "Game license sold separately", "Interactive use requires
// extended license", "licença adicional exigida para uso
// interativo"): a licença registrada não cobre o jogo — falta
// adquirir a outra — e aprovava produção, inclusive comercial,
// sem campo nenhum para declarar a aquisição pendente (sonda
// 18/12). É o elo da permissão ainda por obter já fechada. Uso
// deliberado exige declarar a licença adquirida no contrato.
// Estendida incluída/sem licença adicional segue valendo.
// Idem a licença que só autoriza o ativo incorporado ao produto
// final e veda uso/distribuição avulsa ou extraível ("Not for
// standalone use", "End product only", "Assets must not be
// extractable", "uso avulso proibido", "somente produto final"):
// aprovava produção, inclusive comercial, sem campo nenhum para
// declarar como o ativo fica incorporado/protegido — no jogo web
// distribuído a todos os jogadores, arquivos do pacote são
// acessíveis e a trava sumia do gate (sonda 18/12). Uso
// deliberado exige declarar a incorporação no contrato. Uso
// avulso permitido/sem restrição segue valendo.
// Idem a licença restrita por elegibilidade do licenciado
// ("Students only", "Indie developers only", "Small teams
// only", "somente para estudantes", "licença estudantil"):
// aprovava produção, inclusive comercial, sem campo nenhum
// para declarar quem pode licenciar — jogo para todos os
// jogadores, com equipe/faturamento crescendo, pode sair da
// elegibilidade e a trava sumia do gate (sonda 18/12). É o
// elo do teto quantitativo/território já fechados. Uso
// deliberado exige declarar a elegibilidade no contrato.
// Estudantes e profissionais/qualquer tamanho segue valendo.
// Idem o ativo sem liberação de direitos de terceiros
// ("Model release not obtained", "Property release required",
// "Sample clearance required", "uncleared samples",
// "autorização de imagem não obtida"): a licença do arquivo
// não cobre pessoa/propriedade/sample retratado, e aprovava
// produção, inclusive comercial, sem campo nenhum para
// declarar a liberação (sonda 18/12). Uso deliberado exige
// declarar a liberação obtida no contrato. Liberação
// obtida/samples liberados segue valendo.
// Idem a licença ainda dependente de aprovação ("Approval
// required before distribution", "Licensor approval required",
// "Subject to licensor approval", "aprovação do licenciante
// exigida", "uso sujeito à aprovação"): aprovava produção,
// inclusive comercial, sem campo nenhum para declarar que a
// aprovação foi obtida — é o elo restante da permissão ainda
// por obter já fechada, e a trava sumia do gate (sonda 18/12).
// Uso deliberado exige declarar a aprovação obtida no
// contrato. Aprovação não exigida/obtida segue valendo.
// Idem a licença com restrição de conteúdo incompatível com o
// jogo ("No use in violent games", "Gambling use prohibited",
// "No adult content", "uso em jogos violentos proibido",
// "proibido uso em apostas"): aprovava produção, inclusive
// comercial, sem campo nenhum para declarar a trava — o Bay
// of All Saints é jogo de ação/crime para todos os jogadores,
// e ativo vedado a conteúdo violento/adulto/apostas/militar
// entraria em silêncio (sonda 18/12). Uso deliberado exige
// declarar a trava no contrato. Conteúdo violento/apostas
// permitidos e sem restrição segue valendo.
// Idem a licença travada em outro campo de uso ("For film and
// television only", "Advertising use only", "Social media
// only", "Presentation use only", "somente para publicidade",
// "apenas para cinema e televisão"): aprovava produção,
// inclusive comercial, sem campo nenhum para declarar a trava
// — o Bay of All Saints é jogo web interativo para todos os
// jogadores, não filme/publicidade/rede social/apresentação, e
// ativo de campo alheio entraria em silêncio (sonda 18/12). É
// o elo da trava de engine/plataforma/meio já fechada. Uso
// deliberado exige declarar a trava no contrato. Cinema/
// publicidade e jogos permitidos, sem restrição de campo,
// segue valendo.
// Idem a licença que veda código aberto ou só autoriza projeto
// fechado ("Not for use in open-source projects", "Closed-
// source use only", "Source code must not be published", "uso
// em código aberto proibido", "somente para projeto fechado"):
// aprovava produção, inclusive comercial, sem campo nenhum para
// declarar a trava — o repositório do jogo é público e o ativo
// distribuído nele entraria em silêncio (sonda 18/12). É o elo
// da trava de campo/meio já fechada. Uso deliberado exige
// declarar a trava no contrato. Código aberto permitido/sem
// restrição segue valendo.
// Idem o ativo sem os direitos que o jogo exerce ("Sync license
// required", "Master rights not included", "public performance
// rights not granted", "direitos de sincronização não
// incluídos"): música/áudio sem sync/master/execução pública não
// pode tocar no jogo, e aprovava produção sem campo nenhum para
// declarar a falta (sonda 18/12). É o elo da liberação de
// direitos de terceiros já fechada. Uso deliberado exige declarar
// os direitos obtidos no contrato. Direitos incluídos segue
// valendo.
// Idem a licença genérica ou com termos externos ao registro
// ("Creative Commons license" sem variante, "Custom license",
// "Subject to EULA", "See license terms on our website",
// "licença personalizada", "consulte os termos no site"): o
// campo não diz qual licença vale — variante CC muda tudo
// (BY/NC/ND/SA) e termo de site/EULA pode mudar ou esconder
// trava — e aprovava produção, inclusive comercial (sonda
// 18/12). É o elo da licença ainda por especificar já fechada.
// Uso deliberado exige nomear a licença/termos no contrato.
// Variante nomeada (CC BY/CC0/Attribution) e licença nomeada
// (MIT/Apache) segue valendo.
// Idem a licença restrita a audiência adulta ("Adults only
// (18+)", "Not suitable for minors", "somente para adultos",
// "proibido para menores de 18 anos"): aprovava produção,
// inclusive comercial, sem campo nenhum para declarar a
// classificação etária — o jogo é para todos os jogadores, e
// ativo só para adultos entraria em silêncio (sonda 18/12).
// Uso deliberado exige declarar a restrição no contrato.
// Todas as idades/sem restrição etária segue valendo.
// Idem a licença travada num modelo de monetização ("No
// microtransactions", "Free-to-play games only", "Premium
// games only", "somente para jogos gratuitos", "apenas jogos
// pagos"): aprovava produção, inclusive comercial, sem campo
// nenhum para declarar o modelo do jogo — vender, ser
// gratuito ou ter microtransação/loot box pode violar a trava
// em silêncio (sonda 18/12). É o elo da proibição de
// monetização já fechada no gate comercial. Uso deliberado
// exige declarar o modelo no contrato. Qualquer modelo/
// microtransação permitida segue valendo.
export const LICENCA_PLACEHOLDER =
  /pendente|pending|desconhecid|unknown|tbd|\btba\b|a definir|to be determined|a confirmar|to be confirmed|a verificar|em verifica|under verification|needs verification|verification needed|aguardando|awaiting|not specified|unspecified|n[ãa]o especificad|indefinid|undetermined|not determined|licen[cs]e missing|missing licen[cs]e|licen[çc]a ausente|sem informa[çc][ãa]o|sem licen[çc]a|n[ãa]o verificad|not verified|unverified|propriet|unlicensed|not licensed|n[ãa]o licenciad|no licen[cs]e|see licen[cs]e in|all rights reserved|direitos reservados|sem direitos|uso proibido|uso interno|internal use only|not for redistribution|redistribution (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|no redistribution|do not (?:re)?distribute|distribution (?:is )?(?:prohibited|forbidden)|proibida a redistribui[çc][ãa]o|redistribui[çc][ãa]o proibida|n[ãa]o redistribuir|sem (?:direito de )?redistribui[çc][ãa]o|evaluation (?:use |licen[cs]e )?only|evaluation licen[cs]e|for evaluation purposes only|trial (?:version|licen[cs]e|use)|demo (?:version|only)|for review (?:purposes )?only|somente (?:para )?avalia[çc][ãa]o|apenas (?:para )?avalia[çc][ãa]o|vers[ãa]o de (?:demonstra[çc][ãa]o|avalia[çc][ãa]o)|uso em demonstra[çc][ãa]o apenas|(?<!\bno )permission (?:is )?required(?!\s*:\s*(?:no|false)\b)|permission must be (?:obtained|requested|sought)|(?:ask|seek|request|obtain) (?:the )?(?:author|owner|permission)|contact (?:the )?(?:author|owner|rights holder) for (?:licensing|permission|use)|(?:licen[cs]e|licensing|terms) to be (?:negotiated|agreed)|permiss[ãa]o (?:necess[áa]ria|exigida)|autoriza[çc][ãa]o (?:necess[áa]ria|exigida)|sob consulta|\ba negociar\b|(?:pedir|solicitar) (?:autoriza[çc][ãa]o|permiss[ãa]o)|mediante (?:autoriza[çc][ãa]o|permiss[ãa]o) pr[ée]via|(?<!\bno )(?<!\bnot )(?:licensor |author |final (?:product )?|quality[-\s]control |prior written )approval (?:is )?(?:required|necessary|needed)(?!\s*:\s*(?:no|false)\b)|(?<!\bno )(?<!\bnot )(?<!licensor )(?<!author )(?<!final )(?<!product )(?<!written )(?<!control )approval (?:is )?(?:required|necessary|needed)(?!\s*:\s*(?:no|false)\b)|approval must be (?:obtained|requested|sought)|(?:obtain|seek|request) (?:prior )?(?:written )?(?:licensor |author )?approval\b|(?<!not )subject to (?:licensor |author |final |quality[-\s]control )?approval\b|(?<!sem )(?<!não )(?<!nao )aprova[çc][ãa]o (?:pr[ée]via |final )?(?:do (?:licenciante|autor) )?(?:é )?(?:exigida|necess[áa]ria|requerida)|(?<!não )(?<!nao )sujeit[oa] (?:à|a) aprova[çc][ãa]o\b|mediante aprova[çc][ãa]o pr[ée]via|(?:obter|solicitar|pedir) aprova[çc][ãa]o\b|\bCC[-\s]BY(?:[-\s]NC)?[-\s]ND(?:[-\s]|\b)|Attribution(?:[-\s]NonCommercial)?[-\s]NoDerivatives|no derivatives?\b(?!\s+required)|derivative works? (?:are )?(?:prohibited|forbidden|not (?:allowed|permitted))|no derivative works?|modifications? (?:are )?(?:prohibited|forbidden|not (?:allowed|permitted))|do not modify|no modifications?\b(?!\s+required)|(?:use|distribute|redistribute) (?:only )?un(?:modified|altered)|unmodified (?:use )?only|sem obras derivadas|obras derivadas (?:proibidas|vedadas)|proibid[ao] a? ?(?:modifica[çc][ãa]o|altera[çc][ãa]o)|n[ãa]o modificar|sem (?:modifica[çc][ãa]o|altera[çc][ãa]o)|vedada a (?:modifica[çc][ãa]o|altera[çc][ãa]o)|(?<!\bno )(?<!without )(?<!sem )watermark(?:ed)?\b(?!\s+removed\b)(?![- ]free\b)|(?<!sem )marca d['’]? ?[áa]gua(?!\s+(?:removida|retirada)\b)|\bcomp (?:image|only|use|licen[cs]e)\b|imagem (?:de )?comp\b|for comp(?:ing)? (?:use |purposes )?only|comping (?:only|licen[cs]e)|\bFPO\b|for (?:position|placement) only|preview only|for preview (?:purposes )?only|mockup (?:only|purposes)|for mockup (?:purposes )?only|do not publish|not for publication|publication (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|not for production(?: use)?|production use (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|n[ãa]o publicar|proibida a publica[çc][ãa]o|publica[çc][ãa]o proibida|n[ãa]o (?:usar|utilizar) em produ[çc][ãa]o|proibid[ao] (?:o )?uso em produ[çc][ãa]o|uso em produ[çc][ãa]o proibido|(?:somente|apenas|s[óo]) (?:para )?(?:pr[ée]via|posicionamento|layout|mockup|maquete)|pr[ée]via (?:apenas|somente)|vers[ãa]o de pr[ée]via|single[-\s](?:user|seat)\b|one (?:named )?user only|named user only|non[-\s]?transferable|non[-\s]?sublicens\w*|no sublicens\w*|sublicens\w* (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|(?:transfer|sublicens\w*) (?:is )?(?:prohibited|forbidden)|cannot be (?:transferred|sublicensed)|(?:usu[áa]rio|assento) [úu]nico|um [úu]nico usu[áa]rio|somente um usu[áa]rio|intransfer[íi]vel|n[ãa]o transfer[íi]vel|n[ãa]o sublicenci[áa]vel|sem sublicenciamento|(?:sublicenciamento|transfer[êe]ncia) proibid[ao]|proibid[ao] (?:sublicenciar|transferir)|(?<!perpetual )subscription(?![^.;]{0,40}\bperpetual\b)|(?:annual|monthly) licen[cs]e|term[-\s]limited|limited[-\s]term|licen[cs]e term\b|time[-\s]limited|temporary licen[cs]e|valid for (?:\d|one|two|three|six|twelve|a (?:year|month)|the (?:term|subscription))|valid (?:until|through)\b|(?<!not )(?<!never )(?<!no )expir(?:es|ed|ing|y|ation)\b|(?:renewal|renew) (?:is )?required|must renew|requires renewal|(?:licen[çc]a|plano) (?:por|de) assinatura|assinatura (?:anual|mensal|recorrente)|licen[çc]a (?:anual|mensal|tempor[áa]ria)|por tempo (?:limitado|determinado)|v[áa]lid[ao] por (?:\d|um|uma|dois|tr[êe]s|seis|doze)|v[áa]lid[ao] at[ée](?![a-zà-ÿ])|vig[êe]ncia de\b|prazo de validade|com prazo de\b|prazo determinado|data de vencimento|vencimento da licen[çc]a|(?<!não )(?<!nao )(?<!sem )(?<!nunca )expira(?:ção|r| em)?\b|renova[çc][ãa]o (?:necess[áa]ria|obrigat[óo]ria|exigida)|\bterritory\s*:(?!\s*(?:worldwide\b|global\b|all countries\b|unrestricted\b))|\bterritorial(?:ly)? (?:limited|restricted|restriction)\b|\blimited territory\b|\bgeographic(?:al)?(?:ly)? (?:limited|restricted|restriction)\b|\b(?:valid|licensed) only in\b|\bonly valid in\b|\bdistribution (?:is )?limited to\b|\bterrit[óo]rio\s*:(?!\s*(?:mundial\b|global\b|todos\b|irrestrito\b))|restri[çc][ãa]o territorial|uso restrito ao territ[óo]rio|limitad[ao] ao territ[óo]rio|distribui[çc][ãa]o limitada (?:a|ao|à)\b|v[áa]lid[ao] (?:apenas|somente|s[óo]) (?:no|na|em)\b|(?<!no )(?<!without )revenue (?:cap|limit|ceiling)\b|\brevenue (?:is )?(?:below|under|up to|less than|does not exceed)\b|\bwhile (?:your |annual )?revenue\b|\bincome (?:cap|limit)\b|faturamento (?:de )?at[ée](?![a-zà-ÿ])|faturamento (?:abaixo|inferior|m[áa]ximo)\b|(?<!sem )(?:teto|limite) de faturamento\b|receita (?:anual )?(?:de )?at[ée](?![a-zà-ÿ])|\b(?:AGPL|LGPL|GPL)(?:v\d|[-\s]|\b)|GNU (?:Affero |Lesser )?General Public License|\bGFDL\b|GNU Free Documentation License|\bCC[-\s]BY(?:[-\s]NC)?[-\s]SA(?:[-\s]|\b)|Attribution(?:[-\s]NonCommercial)?[-\s]ShareAlike|(?<!\bno )(?<!non[-\s])(?<!sem )(?<!without )copyleft\b|share[-\s]?alike\b|\b(?:MPL|EPL|EUPL|CDDL|OSL)(?:[-\s]|\b)|Mozilla Public License|Eclipse Public License|European Union Public Licen[cs]e|Common Development and Distribution License|Open Software License|derivative works? must be licen[cs]ed under the same licen[cs]e|licen[cs]ed under the same licen[cs]e|compartilha[-\s]igual|obras derivadas sob a mesma licen[çc]a|licenciar sob a mesma licen[çc]a|\bBUSL(?:[-\s]|\b)|Business Source License|Elastic License|\bSSPL(?:[-\s]|\b)|Server Side Public License|Commons Clause|\bPolyForm\b|Functional Source License|\bFSL-\d|Fair Source License|Confluent Community License|Redis Source Available License|\bRSAL(?:v\d|[-\s]|\b)|single[-\s](?:project|title)\b|one (?:single )?(?:project|title|game) only|per[-\s](?:project|title)\b|licensed for (?:a )?single (?:project|title|game)\b|(?:up to|maximum of|max\.?|limited to|limit of|capped at) (?:\d[\d.,]*\s*(?:k|m|million|thousand)?|one|two|three|four|five|ten|twenty|fifty|hundred) (?:copies|users|seats|installations|installs|devices|impressions|downloads)\b|(?<!no )(?<!without )(?:copy|user|seat|installation|download) limit\b|(?<!un)limited (?:number of )?(?:copies|users|seats|installations)\b|(?:projeto|t[íi]tulo) [úu]nico|um [úu]nico (?:projeto|t[íi]tulo)|(?:somente|apenas|s[óo]) (?:para )?um (?:projeto|t[íi]tulo)\b|por (?:projeto|t[íi]tulo)\b|(?:at[ée]|m[áa]ximo de|limitad[ao] a|limite de) (?:\d[\d.,]*\s*(?:milh[õo]es|mil)?|um|uma|dois|duas|tr[êe]s|cinco|dez|vinte|cinquenta|cem) (?:c[óo]pias|usu[áa]rios|assentos|instala[çc][õo]es|dispositivos|downloads|impress[õo]es)\b|(?<!sem )limite de (?:c[óo]pias|usu[áa]rios|assentos|instala[çc][õo]es)\b|\b(?:unity|unreal(?: engine)?|godot|rpg maker|gamemaker|cryengine|roblox)(?: engine)?[-\s]only\b|\bonly (?:for )?(?:use )?(?:in|with|on) (?:the )?(?:unity|unreal(?: engine)?|godot|rpg maker|gamemaker|cryengine|roblox)\b|\bfor (?:use )?(?:in|with) (?:the )?(?:unity|unreal(?: engine)?|godot|rpg maker|gamemaker|cryengine|roblox)(?: projects?)? only\b|(?:somente|apenas|s[óo]|exclusivamente) (?:para|no|na|com) (?:o |a )?(?:unity|unreal(?: engine)?|godot|rpg maker|gamemaker|cryengine|roblox)\b|\b(?:unity|unreal(?: engine)?|godot|rpg maker|gamemaker) (?:apenas|somente)\b|unity asset store (?:licen[cs]e|eula)|unreal(?: engine)? marketplace (?:licen[cs]e|eula)|rpg maker rtp\b|(?:not for|no) (?:use in )?(?:video ?games?|games?|gaming)\b(?!\s+restrictions?\b)|(?:video ?games?|games?|gaming|interactive (?:media|use)) (?:use )?(?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|prohibited (?:for|in) (?:video ?games?|games?)\b|do not use in (?:video ?games?|games?)\b|not (?:licensed|authorized|permitted) for (?:video ?games?|games?)\b|uso em jogos? (?:proibido|vedado|n[ãa]o permitido)|proibid[ao] (?:o )?uso em jogos?\b|n[ãa]o (?:usar|utilizar) em jogos?\b|vedado para jogos?\b|(?<!\bno )(?<!without )(?<!free of )(?<!sem )(?<!livre de )(?<!isento de )royalt(?:y|ies)\b(?![-\s]?free\b)|revenue[-\s]shar\w*|share of (?:the )?(?:revenue|profits?|gross)\b|profit[-\s]shar\w*|per[-\s](?:unit|copy|download|installation) (?:fee|charge|payment)\b|participa[çc][ãa]o (?:na|de|em) (?:receita|faturamento|lucros?)\b|repasse de (?:receita|faturamento)\b|(?:taxa|pagamento|valor) por (?:c[óo]pia|unidade|download|instala[çc][ãa]o)\b|(?<!ir)(?<!non[-\s])(?<!não )(?<!nao )revocable\b|may be revoked|can be revoked|revocation at any time|(?<!ir)(?<!não )(?<!nao )revog[áa]vel\b|pode ser revogad|revoga[çc][ãa]o a qualquer|fair[-\s]use\b|fair dealing\b|uso justo\b|(?:streaming|broadcasting|broadcast|livestream\w*|live[-\s]streaming) (?:is )?(?:prohibited|forbidden|banned|not (?:allowed|permitted))|no (?:streaming|broadcasting|livestream\w*)\b(?!\s+restrictions?\b)|do not (?:stream|broadcast)\b|not for (?:streaming|broadcasting|livestream\w*)\b|(?:streaming|broadcast\w*) rights (?:are )?(?:not included|excluded|not granted)|(?:streaming|transmiss[ãa]o(?: ao vivo)?) (?:proibid[ao]|vedad[ao])|proibid[ao] (?:o |a )?(?:streaming|transmiss[ãa]o)|n[ãa]o transmitir\b|sem transmiss[ãa]o ao vivo\b|direitos de transmiss[ãa]o n[ãa]o inclu[íi]dos|\b(?:mobile|ios|android|windows|macos|mac|linux|pc|desktop|consoles?|playstation|xbox|nintendo(?: switch)?|steam|vr)(?:\s+(?:platform|devices?|apps?|games?|use))?[-\s]only\b|\bonly (?:for )?(?:use )?(?:in|with|on) (?:the )?(?:mobile|ios|android|windows|macos|mac|linux|pc|desktop|consoles?|playstation|xbox|nintendo|steam)\b|\bexclusive(?:ly)? (?:to|for) (?:the )?(?:mobile|ios|android|windows|macos|linux|pc|desktop|consoles?|playstation|xbox|nintendo)\b|\b(?:mobile|windows|android|ios|pc|desktop|consoles?) exclusive\b|(?:somente|apenas|s[óo]|exclusivamente) (?:para|no|na|em|com) (?:o |a |os |as )?(?:celular(?:es)?|smartphones?|windows|android|ios|pc|desktop|consoles?|playstation|xbox|nintendo)\b|uso exclusivo (?:em|no|na|para) (?:o |a )?(?:celular|windows|android|ios|pc|desktop|consoles?)\b|\b(?:celular|windows|android|ios|pc|consoles?) (?:apenas|somente)\b|\boffline(?: use)? only\b|online use (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|no online use\b(?!\s+restrictions?\b)|not for online (?:use|distribution)\b|online distribution (?:is )?(?:prohibited|forbidden)|\bprint(?: media| use)? only\b|for print (?:media|use) only\b|\brendering only\b|for rendering (?:purposes|use) only\b|\barch[-\s]?viz only\b|(?:for )?architectural visualization only\b|\bpre[-\s]?rendered(?: use)? only\b|real[-\s]?time use (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|not for real[-\s]?time use\b|no real[-\s]?time use\b(?!\s+restrictions?\b)|uso offline (?:apenas|somente)\b|(?:somente|apenas|s[óo]) (?:para )?uso offline\b|uso online (?:proibido|vedado)\b|proibid[ao] (?:o )?uso online\b|(?:somente|apenas|s[óo]) (?:para )?(?:impress[ãa]o|m[íi]dia impressa|renderiza[çc][ãa]o|visualiza[çc][ãa]o arquitet[ôo]nica)\b|(?:impress[ãa]o|renderiza[çc][ãa]o) (?:apenas|somente)\b|uso em tempo real (?:proibido|vedado)\b|proibid[ao] (?:o )?uso em tempo real\b|(?<!\bno )(?<!\bnot )(?:extended|additional|separate|game) licen[cs]e (?:is )?(?!not )(?:required|needed|necessary|must be purchased|sold separately|available separately)\b|(?<!not )(?<!never )requires? (?:an? )?(?:extended|additional|separate) licen[cs]e\b|licen[çc]a (?:estendida|adicional|separada|extra) (?:é )?(?!não )(?!nao )(?:necess[áa]ria|exigida|requerida|vendida separadamente)\b|licen[çc]a para jogos vendida separadamente\b|(?<!não )(?<!nao )(?:requer|exige|necessita de) licen[çc]a (?:estendida|adicional|separada|extra)\b|standalone (?:use|redistribution|distribution|assets?|files?) (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|not for standalone (?:use|redistribution|distribution)\b|no standalone (?:use|redistribution|distribution|assets?)\b(?!\s+restrictions?\b)|do not (?:use|distribute|redistribute) (?:it |them |the (?:asset|assets|content) )?standalone\b|embedded use only|for embedded use only|only (?:as|in) (?:an? )?(?:embedded|integrated) (?:asset|component|part)\b|end[-\s]products? only|for end[-\s]products? only|only (?:in|as part of) (?:an? )?(?:end|finished|final) product\b|(?:assets?|files?|content) must not be (?:extractable|extracted|separately (?:accessible|downloadable))\b|not (?:extractable|separately (?:accessible|downloadable))\b|no (?:asset )?extraction\b(?!\s+restrictions?\b)|extraction (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|(?:cannot|may not|must not) be (?:included|distributed|redistributed|sold) (?:in|as) (?:an? )?(?:asset packs?|asset librar(?:y|ies)|templates?|stock (?:assets?|librar(?:y|ies))|bundles?)\b|no asset packs?\b(?!\s+restrictions?\b)|no asset[-\s]flipping\b|asset[-\s]flipping (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|uso avulso (?:proibido|vedado)|proibid[ao] (?:o )?uso avulso|distribui[çc][ãa]o avulsa (?:proibida|vedada)|n[ãa]o (?:usar|distribuir|redistribuir) (?:avulsamente|isoladamente)\b|(?:somente|apenas|s[óo]) (?:para )?(?:produto final|uso incorporado|uso embutido)\b|(?:produto final|uso incorporado|uso embutido) (?:apenas|somente)\b|ativos? n[ãa]o (?:podem|pode) ser extra[íi]d[oa]s?\b|extra[çc][ãa]o (?:de ativos )?(?:proibida|vedada)|proibid[ao] extrair (?:os )?ativos?\b|n[ãa]o (?:incluir|distribuir|vender) em (?:pacotes? de ativos|biblioteca de ativos|templates?)\b|pacotes? de ativos (?:proibidos|vedados)|\b(?:students?|indie(?: developers?| devs?| studios?| teams?)?|hobbyists?|small (?:teams?|studios?|developers?)|academic institutions?|educational institutions?|schools?|universities)(?: use)? only\b|\bonly (?:for )?(?:students?|indie(?: developers?)?|hobbyists?|small (?:teams?|studios?)|academic institutions?)\b|\bfor (?:student|indie|hobbyist) use only\b|\b(?:student|academic) licen[cs]e\b|\blicen[cs]ed (?:only )?to (?:students?|indie developers?|small teams?)\b|\b(?:somente|apenas|s[óo]|exclusivamente) (?:para )?(?:estudantes|alunos|desenvolvedores indie|equipes pequenas|hobbyistas|institui[çc][õo]es (?:acad[êe]micas|educacionais)|escolas|universidades)\b|licen[çc]a (?:estudantil|acad[êe]mica|para estudantes|indie)\b|\b(?:estudantes|desenvolvedores indie|equipes pequenas) (?:apenas|somente)\b|(?<!no )(?:model|property) release (?:is )?(?:not (?:obtained|included|available)|required|missing|unavailable)\b|no (?:model|property) release\b(?!\s+required\b)|sample clearance (?:is )?(?:required|not obtained|missing)\b|uncleared samples?\b|samples? (?:are )?not cleared\b|clearance (?:is )?not obtained\b|(?:personality|publicity|privacy) rights (?:are )?not (?:cleared|included)\b|autoriza[çc][ãa]o de imagem (?:n[ãa]o (?:obtida|inclu[íi]da)|exigida|necess[áa]ria)\b|sem autoriza[çc][ãa]o de imagem\b|direitos de imagem n[ãa]o (?:liberados|autorizados)\b|libera[çc][ãa]o de (?:imagem|samples?) (?:exigida|necess[áa]ria|n[ãa]o obtida)\b|samples? n[ãa]o (?:liberados|autorizados)\b|not for (?:use in )?(?:violent|adult|mature[-\s]rated|gambling|military)\b|no use in (?:violent|adult|mature[-\s]rated|gambling|military)\b|(?:violent|adult|mature|gambling|military)(?:[-\s]rated)? (?:content|use|games?|themes?) (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|no (?:violent|adult|gambling|military) (?:content|use|games?|themes?)\b(?!\s+restrictions?\b)|use in (?:violent|adult|mature|gambling|military)[^.;]{0,20}(?:prohibited|forbidden)|uso em jogos? (?:violentos?|adultos?|de azar) (?:proibido|vedado)|proibid[ao] (?:o )?uso em (?:jogos? (?:violentos?|adultos?|de azar)|apostas|conte[úu]do (?:violento|adulto))|conte[úu]do (?:violento|adulto) (?:proibido|vedado)|uso militar (?:proibido|vedado)|sem uso militar\b|apostas (?:proibidas|vedadas)|(?:film(?: and television|\/tv)?|television|tv|cinema|theatrical|advertising|social media|presentations?|music videos?|youtube(?: videos?)?)(?: use)? only\b|only for (?:film|television|cinema|advertising|social media|presentations?)\b|\b(?:somente|apenas|s[óo]|exclusivamente) (?:para )?(?:uso )?(?:em )?(?:cinema(?: e televis[ãa]o)?|televis[ãa]o|publicidade|uso publicit[áa]rio|redes sociais|apresenta[çc][õo]es|v[íi]deos do youtube)\b|(?:uso publicit[áa]rio|publicidade|cinema|redes sociais|apresenta[çc][õo]es) (?:apenas|somente)\b|not for (?:use in )?open[-\s]source\b|no open[-\s]source (?:use|distribution|projects?)\b(?!\s+restrictions?\b)|open[-\s]source (?:use|distribution|projects?) (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|closed[-\s]source (?:use |projects? )?only\b|only for closed[-\s]source\b|source code must not be (?:published|disclosed|released)|do not publish (?:the )?source code|source code (?:publication|disclosure) (?:is )?(?:prohibited|forbidden)|uso em c[óo]digo aberto (?:proibido|vedado)|proibid[ao] (?:o )?uso em c[óo]digo aberto|c[óo]digo aberto (?:proibido|vedado)|\b(?:somente|apenas|s[óo]|exclusivamente) (?:para )?(?:projeto|uso|c[óo]digo) fechado\b|projeto fechado (?:apenas|somente)\b|c[óo]digo-fonte n[ãa]o pode ser (?:publicado|divulgado)|n[ãa]o publicar o c[óo]digo-fonte|publica[çc][ãa]o do c[óo]digo-fonte (?:proibida|vedada)|(?:sync(?:hronization)?|master(?:[- ]use)?|public performance|mechanical) (?:rights?|licen[cs]e) (?:are |is )?(?:not (?:included|granted)|excluded)|(?<!\bno )(?<!\bnot )(?:sync(?:hronization)?|master(?:[- ]use)?) licen[cs]e (?:is )?(?:required|needed|necessary)|does not include (?:sync(?:hronization)?|master|public performance|mechanical) rights?|no (?:sync(?:hronization)?|master) rights?\b(?!\s+restrictions?\b)|direitos de (?:sincroniza[çc][ãa]o|execu[çc][ãa]o p[úu]blica|master) n[ãa]o inclu[íi]dos|direitos mec[âa]nicos n[ãa]o inclu[íi]dos|licen[çc]a de sincroniza[çc][ãa]o (?:é )?(?:exigida|necess[áa]ria|requerida)|sem direitos de (?:sincroniza[çc][ãa]o|execu[çc][ãa]o p[úu]blica)|creative commons (?:license|licence)\b(?![^.;]{0,40}\b(?:cc[-\s]?by|cc0|attribution|zero)\b)|licen[çc]a creative commons\b(?![^.;]{0,40}\b(?:cc[-\s]?by|cc0|atribui))|\b(?:custom|bespoke) licen[cs]e\b|licen[çc]a (?:personalizada|customizada|pr[óo]pria)\b|(?:subject to|governed by|under|see|per) (?:the |our |an? )?(?:end[-\s]user licen[cs]e agreement|eula)\b|\b(?:eula|end[-\s]user licen[cs]e agreement) (?:applies|terms)\b|(?:sujeit[oa] (?:ao|a)|termos do) (?:eula|contrato de licen[çc]a de usu[áa]rio final)\b|(?:see|refer to|check) (?:the )?(?:licen[cs]e )?(?:terms|conditions)\b[^.;]{0,40}\b(?:website|site|online)\b|(?:licen[cs]e )?(?:terms|conditions) (?:are )?(?:available )?(?:on|at) (?:our |the )?(?:website|site)\b|(?:subject to|governed by|licensed under|under) (?:our |the )?(?:standard )?(?:terms(?: and conditions)?|terms of (?:use|service))\b(?![^.;]{0,40}\b(?:mit|apache|bsd|cc0|cc[-\s]?by|gpl|odbl)\b)|terms and conditions apply\b|standard terms apply\b|(?:consulte|veja|verifique) (?:os )?(?:termos|condi[çc][õo]es)\b[^.;]{0,40}\b(?:site|website|online)\b|termos (?:de uso )?(?:dispon[íi]veis )?(?:no|em nosso|no nosso) (?:site|website)\b|sujeit[oa] aos termos\b|termos e condi[çc][õo]es (?:aplic[áa]veis|se aplicam)\b|licen[çc]a sob (?:nossos|os) termos\b|adults? only\b|only for adults\b|(?:adult|mature) audiences? only\b|only (?:adult|mature) audiences?\b|18\+ only\b|only 18\+\b|(?:users?|players?) must be (?:at least )?18(?: years? old)?(?: or older)?\b|must be 18 or older\b|not (?:for|suitable for|intended for) (?:children|minors)\b|(?:children|minors) (?:are )?(?:not (?:allowed|permitted)|prohibited|forbidden)\b|age[-\s]restricted to adults\b|(?:somente|apenas|s[óo]|exclusivamente) (?:para )?(?:adultos|p[úu]blico adulto|maiores de 18(?: anos)?)\b|(?:adultos|p[úu]blico adulto|maiores de 18(?: anos)?) (?:apenas|somente)\b|conte[úu]do adulto (?:apenas|somente)\b|(?:proibid[ao]|vedad[ao]) para menores(?: de 18(?: anos)?)?\b|menores de 18(?: anos)? (?:proibidos|vedados)\b|no microtransactions?\b(?!\s+restrictions?\b)|microtransactions? (?:are )?(?:prohibited|forbidden|not (?:allowed|permitted))|no loot[-\s]?box(?:es)?\b(?!\s+restrictions?\b)|loot[-\s]?box(?:es)? (?:are )?(?:prohibited|forbidden|not (?:allowed|permitted))|free[-\s]to[-\s]play(?: games?| titles?)? only\b|only for free[-\s]to[-\s]play\b|for free[-\s]to[-\s]play(?: games?)? only\b|(?:premium|paid)(?: games?| titles?)? only\b|only for (?:premium|paid)(?: games?)?\b|for (?:premium|paid)(?: games?)? only\b|microtransa[çc][õo]es (?:proibidas|vedadas)|(?:proibidas|vedadas) (?:as )?microtransa[çc][õo]es|sem microtransa[çc][õo]es\b|loot boxes (?:proibidas|vedadas)|sem loot boxes\b|(?:somente|apenas|s[óo]|exclusivamente) (?:para )?(?:jogos )?(?:gratuitos|free-to-play|premium|pagos)\b|(?:jogos (?:gratuitos|premium|pagos)|free-to-play) (?:apenas|somente)\b|^\s*(?:none|n\/?a)\s*$/i;

// Licença que proíbe uso comercial pelo próprio nome/texto não pode
// depender só da flag commercial_use_prohibited estar certa no
// registro: "CC-BY-NC-4.0"/"Editorial use only"/"uso pessoal" com a
// flag falsa aprovavam o gate --comercial (sonda 18/12). Idem as
// redações sem "non-commercial" ("Not for commercial use", "Uso
// comercial não permitido", "Vedado para fins comerciais"). Idem a
// restrição sem a palavra "comercial": uso só educacional/acadêmico/
// pesquisa, sem fins lucrativos e proibição de venda/revenda aprovavam
// o comercial com a flag falsa (sonda 18/12). Só reprova no modo
// comercial — build público gratuito pode NC.
// Idem a proibição de monetização/publicidade/compras no
// aplicativo ("Monetization prohibited", "No in-app purchases",
// "Advertising prohibited", "monetização proibida", "sem
// publicidade"): aprovava produção inclusive no modo comercial,
// sem campo nenhum para declarar a trava — jogo para todos os
// jogadores monetiza por anúncio/compra e a restrição sumia do
// gate (sonda 18/12). É família do NC: só reprova no comercial,
// build gratuito sem anúncio/compra segue podendo. Monetização/
// publicidade permitidas e sem restrição de anúncio seguem
// valendo.
export const LICENCA_PROIBE_COMERCIAL =
  /(?:\bCC[-\s]BY[-\s]NC(?:[-\s]|\b)|\bnon[-\s]?commercial\b|n[ãa]o[-\s]comercial|editorial use only|uso editorial|personal use only|for personal use|uso pessoal|commercial use (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|(?:not for|no) commercial (?:use|purposes)|prohibited for commercial (?:use|purposes)|(?:proibido|vedado) (?:o |para )?(?:uso comercial|fins comerciais)|uso comercial n[ãa]o (?:permitido|autorizado)|fins comerciais (?:proibidos|vedados)|(?:educational|academic|research) (?:use|purposes) only|for (?:personal and )?(?:educational|academic|research)(?: use| purposes)? only|free for personal and educational use|non[-\s]?profit (?:use|purposes)(?: only)?|not for profit|sem fins lucrativos|fins n[ãa]o lucrativos|not for sale|not to be sold|cannot be sold|resale (?:prohibited|forbidden|not (?:allowed|permitted))|(?:venda|revenda) proibida|proibida a (?:venda|revenda)|n[ãa]o pode ser vendido|\b(?:somente|apenas|s[óo]|exclusivamente) (?:para )?(?:uso |fins )?(?:educaciona|acad[êe]mic|de pesquisa)|(?:uso|fins) (?:educaciona\w*|acad[êe]mic\w*) (?:apenas|somente|exclusivamente)|moneti[sz]ation (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|no moneti[sz]ation\b(?!\s+restrictions?\b)|(?:cannot|may not|must not) be moneti[sz]ed|moneti[sz]ed use (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|advertising (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|no (?:advertising|ads)\b(?!\s+restrictions?\b)|ads (?:are )?(?:prohibited|forbidden|not (?:allowed|permitted))|in[-\s]app purchases? (?:are )?(?:prohibited|forbidden|not (?:allowed|permitted))|no in[-\s]app purchases?\b(?!\s+restrictions?\b)|monetiza[çc][ãa]o (?:proibida|vedada)|proibid[ao] (?:a )?monetiza[çc][ãa]o|n[ãa]o pode ser monetizad[oa]|publicidade (?:proibida|vedada)|proibid[ao] (?:a )?publicidade|sem publicidade\b|compras (?:no aplicativo|dentro do (?:app|aplicativo)|no app) (?:proibidas|vedadas)|proibidas? (?:as )?compras (?:no aplicativo|dentro do (?:app|aplicativo))|sem compras (?:no aplicativo|dentro do (?:app|aplicativo)))/i;

// Licença que exige atribuição pelo próprio nome/texto não pode
// depender só da flag attribution_required estar certa no registro:
// "CC BY 4.0"/"ODbL" como PRODUCAO_APROVADA com a flag falsa e sem
// linha de créditos aprovavam o gate (sonda 18/12) — a obrigação
// some porque quem registrou esqueceu de declará-la. Idem o aviso de
// copyright das permissivas: ativo distribuído sob MIT/BSD/Apache/
// ISC/Zlib com a flag falsa aprovava sem crédito/aviso nenhum, embora
// essas licenças exijam manter o aviso na redistribuição (sonda
// 18/12); MIT-0/0BSD/Unlicense/CC0 não exigem e seguem livres.
// Dispensa explícita registrada no texto ("attribution waived") vale
// como declaração do autor e não exige. Espelho em
// validate_registry.py.
export const LICENCA_EXIGE_ATRIBUICAO =
  /(?:\bCC[-\s]BY(?:[-\s](?:NC|ND|SA))*(?:[-\s]|\b)|\bCreative Commons Attribution\b|\bAttribution(?:[-\s](?:ShareAlike|NonCommercial|NoDerivatives))+\b|\bAttribution \d|\bODbL\b|\bOpen Database License\b|\bODC[-\s]By\b|\bOpen Data Commons Attribution\b|attribution (?:is )?required|requires attribution|credit (?:is )?required|must (?:credit|attribute)|atribui[çc][ãa]o (?:obrigat[óo]ria|exigida)|exige (?:atribui[çc][ãa]o|cr[ée]dito)|cr[ée]dito obrigat[óo]rio|\bMIT(?![-\s]?0\b)(?!\s+No Attribution\b)|\bBSD\b|\bApache\b|\bISC\b|\bzlib\b)/i;
const ATRIBUICAO_DISPENSADA =
  /(?:no attribution required|attribution[^.;]{0,30}\b(?:waived|not required|dispensed)\b|attribution required\s*:\s*(?:no|false)\b|sem atribui[çc][ãa]o exigida|atribui[çc][ãa]o[^.;]{0,30}\b(?:dispensada|n[ãa]o exigida)\b)/i;
export const licencaExigeAtribuicao = (licenca) =>
  textoOk(licenca) && LICENCA_EXIGE_ATRIBUICAO.test(licenca)
  && !ATRIBUICAO_DISPENSADA.test(licenca);

// Status pendente com outro nome não sustenta produção nem conteúdo
// distribuído: só /pendente/ deixava "pending"/"aguardando verificação"/
// "unverified"/"em análise" aprovarem os dois gates (sonda 18/12).
// Status terminal idem: "revoked"/"expired"/"suspended"/"withdrawn"
// (e PT) aprovava fonte de produção — licença que já não vale é pior
// que pendência, não sustenta nada (sonda 18/12). Não aprovado/
// bloqueado/em espera idem: "unapproved"/"não aprovado"/"blocked"/
// "on hold"/"incomplete"/"open" aprovavam produção e interna nos
// dois gates (sonda 18/12).
// Espelho de STATUS_PENDENTE em tools/references/validate_registry.py.
export const STATUS_PENDENTE =
  /pendente|pending|aguardando|awaiting|a verificar|por verificar|em verifica|to be verified|unverified|n[ãa]o verificad|not verified|not yet verified|needs verification|verification needed|em an[áa]lise|under review|a confirmar|to be confirmed|em andamento|in progress|ongoing|a revisar|to be reviewed|revoked|revogad|expired|expirad|vencid|suspended|suspens|withdrawn|cancell?ed|cancelad|invalid|inv[áa]lid|denied|negad|rejected|rejeitad|unapproved|disapproved|not (?:yet )?approved|n[ãa]o aprovad|reprovad|blocked|bloquead|on hold|em espera|waiting|incomplete|incomplet|missing|faltando|\bopen\b|\baberto\b|\btodo\b|a fazer/i;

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
      if (STATUS_PENDENTE.test(fonte.status ?? '')) reprovas.push(`fonte de produção com status pendente: ${fonte.id} (${fonte.status})`);
      if (fonte.commercial_use_prohibited) reprovas.push(`fonte de produção com commercial_use_prohibited=true: ${fonte.id}`);
      if (fonte.usage_class === 'PRODUCAO_COM_ATRIBUICAO' && fonte.attribution_required !== true) {
        reprovas.push(`PRODUCAO_COM_ATRIBUICAO sem attribution_required=true: ${fonte.id}`);
      }
      if (licencaExigeAtribuicao(fonte.license) && fonte.attribution_required !== true) {
        reprovas.push(`licença exige atribuição mas attribution_required não declara: ${fonte.id} (${fonte.license})`);
      }
      if (fonte.attribution_required === true && !creditos.has(fonte.id)) {
        reprovas.push(`fonte de produção com atribuição obrigatória sem linha em CREDITOS: ${fonte.id}`);
      }
    }
    if (entrada.comercial && fonte.commercial_use_prohibited !== true
        && textoOk(fonte.license) && LICENCA_PROIBE_COMERCIAL.test(fonte.license)
        && (producao || listaTextosOk(fonte.purpose))) {
      reprovas.push(`licença proíbe uso comercial mas commercial_use_prohibited não declara: ${fonte.id} (${fonte.license})`);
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
      || STATUS_PENDENTE.test(fonte.status ?? '')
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
    // Futuro/quase também não é resolvido: "quase resolvido", "será
    // resolvido", "resolvido em breve/depois" e "aprovado para
    // remoção"/"autorizado a remover" aprovavam o comercial com a
    // marca ainda presente (sonda 18/12). Particípio negado idem:
    // o radical de conclusão é substring do negado ("desaprovado",
    // "desautorizado", "desfeito", "irresolvido", "inconclusivo") e
    // "jamais/nunca resolvido" aprovavam o comercial (sonda 18/12).
    const resolvido = !/pendente|aberto|a fazer|não|nao\b|jamais|nunca|sem\b|aguardando|ainda|falta|em andamento|em curso|em revis|parcial|ressalva|segue|continua|restante|provis[óo]ri|tempor[áa]ri|em parte|quase|ser[áa](?![a-zà-ÿ])|a ser\b|vai ser|ir[áa](?![a-zà-ÿ])|em breve|depois|previst|agendad|planejad|programad|pretend|em negocia|negociando|para (?:remo|fictionaliz|elimin|apag|regulariz)|a (?:remover|fictionalizar|eliminar|apagar|regularizar)|\b(?:des|in|ir)(?:resolvid|conclu|aprovad|autorizad|regularizad|licenciad|removid|eliminad|apagad|fictionalizad|feit)/i.test(estado)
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
