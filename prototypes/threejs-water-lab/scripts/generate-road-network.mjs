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

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (nome, padrao) => {
  const i = args.indexOf(nome);
  return i >= 0 && args[i + 1] ? resolve(raiz, args[i + 1]) : padrao;
};
const check = args.includes('--check');
const pretty = args.includes('--pretty');
const input = opt('--input', resolve(raiz, 'public/data/urban_slice.json'));
const output = opt('--output', resolve(raiz, 'public/data/road-network.json'));

let bruto;
try { bruto = readFileSync(input); }
catch { console.error(`road-network: entrada não encontrada: ${input}`); process.exit(1); }
const slice = JSON.parse(bruto.toString('utf8'));
const doc = montarDocumento(slice, {
  sourceFile: relative(raiz, input).replaceAll('\\', '/'),
  sourceSha256: createHash('sha256').update(bruto).digest('hex'),
});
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
