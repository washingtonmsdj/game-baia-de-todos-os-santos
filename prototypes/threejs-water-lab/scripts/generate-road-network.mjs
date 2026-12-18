#!/usr/bin/env node
// Pipeline road-network: urban_slice.json -> public/data/road-network.json
// Uso (na raiz de prototypes/threejs-water-lab):
//   node scripts/generate-road-network.mjs            gera e valida
//   node scripts/generate-road-network.mjs --check    só confere (CI): falha
//                                                     se o arquivo estiver
//                                                     velho ou inválido
//   --input <path> --output <path>                    caminhos alternativos
//   --pretty                                          JSON indentado (debug);
//                                                     padrão é leve/compacto
// Saída determinística (ordenada, sem timestamp): mesma entrada, mesmo byte.
// Leve = mesmo schema/dado, serialização compacta (sem indentação): o runtime
// carrega menos bytes e nenhuma informação (proveniência/validação) se perde.
// Erro de validação = exit 1 e nada é escrito (escrita atômica via tmp+rename).
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { montarDocumento } from '../src/roadNetwork.js';
import { parseJsonEstrito } from './gerar-notices.mjs';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Argumento desconhecido/sem valor reprova: "--chek" digitado errado
// escrevia o arquivo em vez de só conferir, e "--input" sem valor
// caía no padrão em silêncio e regravava a saída versionada.
const args = process.argv.slice(2);
const opcoes = { check: false, pretty: false, input: null, output: null };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--check' || a === '--pretty') {
    const chave = a.slice(2);
    if (opcoes[chave]) { console.error(`road-network: argumento repetido: ${a}`); process.exit(2); }
    opcoes[chave] = true;
  } else if (a === '--input' || a === '--output') {
    const chave = a.slice(2);
    if (opcoes[chave] || !args[i + 1] || args[i + 1].startsWith('--')) {
      console.error(`road-network: ${a} exige um caminho (uso: --input <path> --output <path> [--check] [--pretty])`);
      process.exit(2);
    }
    opcoes[chave] = resolve(raiz, args[++i]);
  } else {
    console.error(`road-network: argumento desconhecido: ${a} (uso: --input <path> --output <path> [--check] [--pretty])`);
    process.exit(2);
  }
}
const { check, pretty } = opcoes;
const input = opcoes.input ?? resolve(raiz, 'public/data/urban_slice.json');
const output = opcoes.output ?? resolve(raiz, 'public/data/road-network.json');

let bruto;
try { bruto = readFileSync(input); }
catch { console.error(`road-network: entrada não encontrada: ${input}`); process.exit(1); }
// Parser estrito SSOT: chave duplicada ("speed_m_s":5,"speed_m_s":39)
// fazia a última vencer no JSON.parse cru e a rede saía com a
// velocidade lavada, rc 0 (sonda 18/12).
let slice, doc;
try {
  slice = parseJsonEstrito(bruto.toString('utf8'));
  doc = montarDocumento(slice, {
    sourceFile: relative(raiz, input).replaceAll('\\', '/'),
    sourceSha256: createHash('sha256').update(bruto).digest('hex'),
  });
} catch (e) {
  console.error(`road-network erro: ${relative(raiz, input).replaceAll('\\', '/')}: ${e?.message ?? e}`);
  console.error('road-network: nada escrito.');
  process.exit(1);
}
const { erros, avisos, stats } = doc.validation;
for (const a of avisos) console.warn(`road-network aviso: ${a}`);
if (erros.length) {
  for (const e of erros) console.error(`road-network erro: ${e}`);
  console.error('road-network: nada escrito.');
  process.exit(1);
}
const texto = (pretty ? JSON.stringify(doc, null, 2) : JSON.stringify(doc)) + '\n';
const bytes = Buffer.byteLength(texto, 'utf8');
if (check) {
  const atual = existsSync(output) ? readFileSync(output, 'utf8') : null;
  if (atual !== texto) {
    console.error('road-network: --check falhou, road-network.json velho ou ausente. Rode: node scripts/generate-road-network.mjs');
    process.exit(1);
  }
  console.log(`road-network --check OK bytes=${bytes} formato=${pretty ? 'pretty' : 'leve'} ${JSON.stringify(stats)}`);
} else {
  writeFileSync(output + '.tmp', texto);
  renameSync(output + '.tmp', output);
  console.log(`road-network gerado: ${relative(raiz, output).replaceAll('\\', '/')} bytes=${bytes} formato=${pretty ? 'pretty' : 'leve'} ${JSON.stringify(stats)} status=${doc.status}`);
}
