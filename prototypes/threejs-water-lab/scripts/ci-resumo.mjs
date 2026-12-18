// Resumo de CI a partir do relatório --json do agregador: anexa
// markdown ao $GITHUB_STEP_SUMMARY (se existir) e emite ::warning para
// vermelho conhecido/bloqueado-dado/pulado-dado — visível na aba do PR
// sem abrir log. Uso: node scripts/ci-resumo.mjs <relatorio.json>
// Relatório ausente/ilegível é erro nomeado exit 2, nunca stack solta
// nem resumo vazio fingindo verde: se o agregador morreu antes de
// gravar o JSON, o passo de resumo diz isso com o caminho. Caminho e
// mensagem do erro vão escapados (escaparComandoWorkflow): o snippet
// do parser carrega trecho do artefato, que não é fonte confiável
// e injetava ::error próprio no log da CI.
import { appendFile, readFile } from 'node:fs/promises';
import { resumoMarkdown, escaparComandoWorkflow } from './run-tests-core.mjs';
import { parseJsonEstrito } from './gerar-notices.mjs';

const caminho = process.argv[2];
if (!caminho || process.argv.length > 3) { console.error('uso: node scripts/ci-resumo.mjs <relatorio.json>'); process.exit(2); }
let relatorio;
try {
  // Parser estrito SSOT: "resultados" duplicado fazia a última lista
  // vencer no JSON.parse cru e a falha sumia do resumo (sonda 18/12).
  relatorio = parseJsonEstrito(await readFile(caminho, 'utf8'));
} catch (erro) {
  console.error(`::error title=relatório de testes ausente/ilegível::${escaparComandoWorkflow(caminho)}: ${escaparComandoWorkflow(erro.message)}`);
  process.exit(2);
}
if (relatorio?.schema !== 'boas/run-tests-v1' || !Array.isArray(relatorio?.resultados) || relatorio.resultados.length === 0) {
  console.error(`::error title=relatório de testes inválido::${escaparComandoWorkflow(caminho)}: sem resultados[] (schema boas/run-tests-v1)`);
  process.exit(2);
}
let markdown, avisos;
try {
  ({ markdown, avisos } = resumoMarkdown(relatorio));
} catch (erro) {
  console.error(`::error title=relatório de testes inválido::${escaparComandoWorkflow(caminho)}: ${escaparComandoWorkflow(erro.message)}`);
  process.exit(2);
}
for (const aviso of avisos) console.log(aviso);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown);
else console.log(markdown);
