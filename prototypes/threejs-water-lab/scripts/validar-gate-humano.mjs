// Validador fail-closed da ficha do gate humano de ruas rev. 10 e costa
// (onda 3, tarefa 18 — roteiro em docs/GATE_HUMANO_RUAS_COSTA.md).
//
// Gate automático verde é pré-condição, nunca decisão: este validador só
// confere a FORMA e a coerência do registro (identidade do build, pontos
// obrigatórios com veredito+captura, regra de decisão aplicada aos achados,
// assinatura). Ele não aprova candidata nenhuma e reprova qualquer ficha
// que referencie arquivo com `approved: true` — promoção é tarefa
// sequencial separada, posterior à ficha assinada.
//
// Uso (sem editar package.json):
//   node scripts/validar-gate-humano.mjs <ficha.json> [--repo <raiz>]
// Exit 0 = ficha válida; 1 = violações (listadas); 2 = erro de uso/leitura.
// A raiz do repo (para conferir os arquivos referenciados) é detectada a
// partir deste script; --repo sobrescreve.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { urlCanonicaHumana } from './smoke-canonico-core.mjs';
import { parseJsonEstrito } from './gerar-notices.mjs';

// Derivada da fonte única do canônico (smoke-canonico-core.mjs): cópia
// manual aqui divergiria em silêncio numa v1.
export const URL_CANONICA_HUMANA = urlCanonicaHumana();

// 21 pontos do roteiro. `video: true` = trecho de 10–20 s obrigatório além
// da captura fixa. C-08 é o único opcional (comparação antes/depois).
export const PONTOS = [
  { id: 'R-01', bloco: 'ruas', obrigatorio: true, video: true },
  { id: 'R-02', bloco: 'ruas', obrigatorio: true, video: false },
  { id: 'R-03', bloco: 'ruas', obrigatorio: true, video: true },
  { id: 'R-04', bloco: 'ruas', obrigatorio: true, video: true },
  { id: 'R-05', bloco: 'ruas', obrigatorio: true, video: false },
  { id: 'R-06', bloco: 'ruas', obrigatorio: true, video: false },
  { id: 'R-07', bloco: 'ruas', obrigatorio: true, video: true },
  { id: 'R-08', bloco: 'ruas', obrigatorio: true, video: true },
  { id: 'R-09', bloco: 'ruas', obrigatorio: true, video: true },
  { id: 'R-10', bloco: 'ruas', obrigatorio: true, video: false },
  { id: 'C-01', bloco: 'costa', obrigatorio: true, video: true },
  { id: 'C-02', bloco: 'costa', obrigatorio: true, video: false },
  { id: 'C-03', bloco: 'costa', obrigatorio: true, video: false },
  { id: 'C-04', bloco: 'costa', obrigatorio: true, video: true },
  { id: 'C-05', bloco: 'costa', obrigatorio: true, video: false },
  { id: 'C-06', bloco: 'costa', obrigatorio: true, video: true },
  { id: 'C-07', bloco: 'costa', obrigatorio: true, video: false },
  { id: 'C-08', bloco: 'costa', obrigatorio: false, video: false },
  { id: 'F-01', bloco: 'fechamento', obrigatorio: true, video: false },
  { id: 'F-02', bloco: 'fechamento', obrigatorio: true, video: false },
  { id: 'F-03', bloco: 'fechamento', obrigatorio: true, video: false },
];

// Arquivos cuja identidade o gate confere (template da ficha): o
// manifesto da rede de ruas e o coast.json dos setores. Sem exigir
// estes dois exatos, ficha APROVAR referenciando qualquer JSON limpo
// (package.json, caminho absoluto, ../fora.json) — ou só um dos dois
// — passava sem o approved=false das candidatas ser conferido
// (sonda 18/12). Extra dentro do repo segue permitido como evidência.
export const ARQUIVOS_GATE_HUMANO = Object.freeze([
  'prototypes/threejs-water-lab/public/data/authored-streets/network/manifest.json',
  'prototypes/threejs-water-lab/public/data/coast/setores/global.json',
]);

export const VEREDITOS = ['PASSA', 'FALHA', 'CONDICIONAL', 'NAO_APLICAVEL'];
export const SEVERIDADES = ['S0', 'S1', 'S2', 'S3'];
export const DECISOES = ['APROVAR', 'APROVAR_COM_AJUSTES', 'REPROVAR', 'ABORTADA'];
export const PRECONDICOES = [
  'rev10Sincronizada',
  'pacoteRuntimeHashConferido',
  'smokeCanonicoVerde',
  'gatesCostaVerdes',
  'configEfetivaV0SemFallback',
  'perfilLimpoSemSave',
  'janelaEmFoco',
];

const texto = (v) => typeof v === 'string' && v.trim().length > 0;
const hashSha256 = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v);
const dataValida = (v) => texto(v) && !Number.isNaN(Date.parse(v));

// Coleta caminhos de qualquer chave `approved: true` num JSON já parseado.
export function aprovadosVerdadeiros(valor, caminho = '$', achados = []) {
  if (Array.isArray(valor)) {
    valor.forEach((item, i) => aprovadosVerdadeiros(item, `${caminho}[${i}]`, achados));
  } else if (valor && typeof valor === 'object') {
    for (const [chave, filho] of Object.entries(valor)) {
      if (chave === 'approved' && filho === true) achados.push(`${caminho}.approved`);
      else aprovadosVerdadeiros(filho, `${caminho}.${chave}`, achados);
    }
  }
  return achados;
}

// Valida a ficha (objeto já parseado). `arquivosReferenciados` é um mapa
// caminho -> JSON parseado (ou null se ilegível/ausente) montado pelo CLI;
// nos testes, injetado direto. Retorna lista de violações (vazia = válida).
export function validarFicha(ficha, arquivosReferenciados = {}) {
  const v = [];
  const erro = (msg) => v.push(msg);
  if (!ficha || typeof ficha !== 'object' || Array.isArray(ficha)) {
    return ['ficha não é um objeto JSON'];
  }
  if (ficha.schema !== 'boas/gate-humano-ficha-v1') {
    erro(`schema esperado "boas/gate-humano-ficha-v1", veio ${JSON.stringify(ficha.schema)}`);
  }

  // --- Identidade do build (fail-closed: gate sobre fallback é inválido)
  const id = ficha.identidade ?? {};
  if (!texto(id.commit)) erro('identidade.commit ausente');
  if (!texto(id.branch)) erro('identidade.branch ausente');
  if (id.url !== URL_CANONICA_HUMANA) {
    erro(`identidade.url diverge da URL canônica v0 humana: ${JSON.stringify(id.url)}`);
  }
  for (const campo of ['hashPacoteRuas', 'hashCoastJson', 'hashRegistroV0']) {
    if (!hashSha256(id[campo])) erro(`identidade.${campo} ausente ou não é SHA-256 hex de 64`);
  }
  const cfg = id.configEfetiva ?? {};
  if (cfg.buildCanonico !== 'v0') erro(`configEfetiva.buildCanonico deve ser "v0", veio ${JSON.stringify(cfg.buildCanonico)}`);
  if (cfg.approved !== false) erro('configEfetiva.approved deve ser false (gate não promove candidata)');
  if (cfg.fonteRuas !== 'rede') erro(`configEfetiva.fonteRuas deve ser "rede" (sem fallback de corredor), veio ${JSON.stringify(cfg.fonteRuas)}`);
  if (cfg.fallback !== false) erro('configEfetiva.fallback deve ser false');
  if (!dataValida(ficha.dataHora)) erro('dataHora ausente ou inválida');
  if (!texto(ficha.hardware?.gpu) || !texto(ficha.hardware?.navegador)) {
    erro('hardware.gpu e hardware.navegador são obrigatórios');
  }
  if (!Array.isArray(ficha.participantes) || !ficha.participantes.some((p) => texto(p) && /ordax/i.test(p))) {
    erro('participantes deve incluir Ordax (quem decide)');
  }

  // --- Arquivos referenciados: nenhum approved=true, nenhum ilegível
  const refs = id.arquivosReferenciados;
  if (!Array.isArray(refs) || refs.length === 0) {
    erro('identidade.arquivosReferenciados deve listar ao menos o manifesto de ruas e o coast.json');
  } else {
    // Caminho relativo POSIX dentro do repo, sem duplicar: absoluto,
    // ../ ou barra invertida apontaria p/ fora do build conferido, e
    // os dois arquivos do gate têm de estar presentes exatos.
    const dentroDoRepo = (caminho) => texto(caminho)
      && !caminho.includes('\\') && !/^[a-zA-Z]:/.test(caminho)
      && caminho.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
    const vistos = new Set();
    for (const caminho of refs) {
      if (!dentroDoRepo(caminho)) {
        erro(`arquivo referenciado fora do repo ou malformado: ${JSON.stringify(caminho)}`);
        continue;
      }
      if (vistos.has(caminho)) erro(`arquivo referenciado duplicado: ${caminho}`);
      vistos.add(caminho);
      // hasOwn: 'constructor' herdado do protótipo não é conferência.
      if (!Object.hasOwn(arquivosReferenciados, caminho)) {
        erro(`arquivo referenciado não conferido: ${caminho}`);
      } else if (arquivosReferenciados[caminho] === null) {
        erro(`arquivo referenciado ausente ou ilegível: ${caminho}`);
      } else {
        for (const onde of aprovadosVerdadeiros(arquivosReferenciados[caminho])) {
          erro(`${caminho} contém approved=true em ${onde} — promoção fora desta tarefa`);
        }
      }
    }
    for (const obrigatorio of ARQUIVOS_GATE_HUMANO) {
      if (!vistos.has(obrigatorio)) {
        erro(`identidade.arquivosReferenciados sem o arquivo obrigatório do gate: ${obrigatorio}`);
      }
    }
  }

  // --- Pré-condições: todas verdadeiras, com evidência (senão ABORTADA)
  const decisao = ficha.decisao?.valor;
  const pre = ficha.precondicoes ?? {};
  for (const nome of PRECONDICOES) {
    const item = pre[nome];
    if (!item || typeof item.ok !== 'boolean') {
      erro(`precondicoes.${nome} ausente ou sem ok booleano`);
    } else if (item.ok && !texto(item.evidencia)) {
      erro(`precondicoes.${nome} marcada ok sem evidência (hash/comando/saída)`);
    } else if (!item.ok && decisao !== 'ABORTADA') {
      erro(`precondicoes.${nome} falsa exige decisão ABORTADA, veio ${JSON.stringify(decisao)}`);
    }
  }

  // --- Pontos: exatamente os 21, obrigatórios com veredito e captura
  const pontos = Array.isArray(ficha.pontos) ? ficha.pontos : [];
  const porId = new Map();
  for (const ponto of pontos) {
    if (porId.has(ponto?.id)) erro(`ponto duplicado: ${ponto?.id}`);
    porId.set(ponto?.id, ponto);
  }
  for (const esperado of PONTOS) {
    const ponto = porId.get(esperado.id);
    if (!ponto) { erro(`ponto ausente na ficha: ${esperado.id}`); continue; }
    if (!esperado.obrigatorio && !texto(ponto.veredito)) continue; // C-08 pode ficar em branco
    if (!VEREDITOS.includes(ponto.veredito)) {
      erro(`${esperado.id}: veredito inválido ou ausente: ${JSON.stringify(ponto.veredito)}`);
      continue;
    }
    if (ponto.veredito !== 'NAO_APLICAVEL') {
      if (!texto(ponto.captura) || !/\.png$/i.test(ponto.captura)) {
        erro(`${esperado.id}: captura PNG obrigatória (gate-<data>-${esperado.id}-<slug>.png)`);
      } else if (!ponto.captura.includes(esperado.id)) {
        erro(`${esperado.id}: nome da captura não contém o ID do ponto: ${ponto.captura}`);
      }
      if (esperado.video && (!texto(ponto.video) || !/\.mp4$/i.test(ponto.video))) {
        erro(`${esperado.id}: vídeo de 10–20 s obrigatório neste ponto`);
      }
    }
    if (['FALHA', 'CONDICIONAL', 'NAO_APLICAVEL'].includes(ponto.veredito) && !texto(ponto.justificativa)) {
      erro(`${esperado.id}: veredito ${ponto.veredito} exige justificativa escrita`);
    }
  }
  for (const idPonto of porId.keys()) {
    if (!PONTOS.some((p) => p.id === idPonto)) erro(`ponto desconhecido na ficha: ${idPonto}`);
  }

  // --- Achados S0–S3
  const achados = Array.isArray(ficha.achados) ? ficha.achados : [];
  if (!Array.isArray(ficha.achados)) erro('achados deve ser uma lista (vazia se nenhum)');
  const idsAchados = new Set();
  for (const achado of achados) {
    if (!texto(achado?.id) || idsAchados.has(achado.id)) erro(`achado sem id único: ${JSON.stringify(achado?.id)}`);
    idsAchados.add(achado?.id);
    if (!SEVERIDADES.includes(achado?.severidade)) erro(`${achado?.id}: severidade inválida ${JSON.stringify(achado?.severidade)}`);
    if (!PONTOS.some((p) => p.id === achado?.ponto)) erro(`${achado?.id}: ponto inválido ${JSON.stringify(achado?.ponto)}`);
    if (!texto(achado?.descricao)) erro(`${achado?.id}: descricao ausente`);
    if (!['aberto', 'resolvido'].includes(achado?.estado)) erro(`${achado?.id}: estado deve ser aberto|resolvido`);
  }
  const abertos = (sev) => achados.filter((a) => a.severidade === sev && a.estado === 'aberto');

  // --- Decisão: regra escrita antes, aplicada depois (roteiro §5)
  if (!DECISOES.includes(decisao)) {
    erro(`decisao.valor inválida ou ausente: ${JSON.stringify(decisao)}`);
  } else if (decisao === 'ABORTADA') {
    if (!texto(ficha.decisao.causa)) erro('decisão ABORTADA exige causa registrada');
  } else {
    if (!texto(ficha.decisao.assinatura?.nome) || !dataValida(ficha.decisao.assinatura?.data)) {
      erro('decisão sem assinatura (nome + data) — sem assinatura não há decisão');
    }
    const vereditos = PONTOS.filter((p) => p.obrigatorio).map((p) => porId.get(p.id)?.veredito);
    if (decisao === 'APROVAR') {
      if (abertos('S0').length || abertos('S1').length) {
        erro(`APROVAR com S0/S1 aberto: ${[...abertos('S0'), ...abertos('S1')].map((a) => a.id).join(', ')}`);
      }
      if (vereditos.some((x) => x === 'FALHA' || x === 'CONDICIONAL')) {
        erro('APROVAR exige todo ponto obrigatório PASSA ou NAO_APLICAVEL justificado');
      }
    }
    if (decisao === 'APROVAR_COM_AJUSTES') {
      if (abertos('S0').length) erro(`APROVAR_COM_AJUSTES com S0 aberto: ${abertos('S0').map((a) => a.id).join(', ')}`);
      for (const achado of abertos('S1')) {
        if (!texto(achado.correcaoDecidida) || !dataValida(achado.prazo) || !texto(achado.dono)) {
          erro(`${achado.id}: S1 aberto em APROVAR_COM_AJUSTES exige correcaoDecidida, prazo e dono (re-gate dos pontos afetados depois)`);
        }
      }
      if (!Array.isArray(ficha.decisao.ajustes) || ficha.decisao.ajustes.length === 0) {
        erro('APROVAR_COM_AJUSTES exige ajustes nomeados em decisao.ajustes');
      }
    }
    if (decisao === 'REPROVAR' && !texto(ficha.decisao.motivo)) {
      erro('REPROVAR exige motivo registrado');
    }
  }
  return v;
}

function main(argv) {
  const args = argv.slice(2);
  const fichaCaminho = args.find((a) => !a.startsWith('--'));
  const repoIdx = args.indexOf('--repo');
  if (!fichaCaminho) {
    console.error('uso: node scripts/validar-gate-humano.mjs <ficha.json> [--repo <raiz>]');
    return 2;
  }
  const raizRepo = repoIdx >= 0
    ? resolve(args[repoIdx + 1])
    : resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  let ficha;
  try {
    // Parser estrito SSOT: com JSON.parse cru, chave duplicada fazia a
    // última vencer — "valor":"REPROVAR","valor":"APROVAR" na ficha e
    // "approved":true,"approved":false no arquivo referenciado lavavam
    // a decisão e a promoção, e a ficha saía válida rc 0 (sonda 18/12).
    ficha = parseJsonEstrito(readFileSync(fichaCaminho, 'utf8'));
  } catch (e) {
    console.error(`ficha ilegível: ${fichaCaminho} (${e.message})`);
    return 2;
  }
  const arquivos = Object.create(null);
  for (const caminho of ficha?.identidade?.arquivosReferenciados ?? []) {
    try {
      arquivos[caminho] = parseJsonEstrito(readFileSync(resolve(raizRepo, caminho), 'utf8'));
    } catch {
      arquivos[caminho] = null;
    }
  }
  const violacoes = validarFicha(ficha, arquivos);
  if (violacoes.length) {
    console.error(`FICHA REPROVADA — ${violacoes.length} violação(ões):`);
    for (const violacao of violacoes) console.error(`  - ${violacao}`);
    return 1;
  }
  console.log(`ficha válida: decisão ${ficha.decisao.valor} registrada com evidência completa (promoção continua sendo tarefa separada).`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv);
}
