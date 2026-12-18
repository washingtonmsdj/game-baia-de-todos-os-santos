// Verificador do build canônico congelado (docs/reports/canonical/*.json).
// Recalcula todo hashes_sha256_calculados_na_vm do registro e reprova
// divergência nomeando o arquivo. Sem isto o congelamento é decorativo:
// a v0 divergiu na onda 2 (package.json, main.js, sidewalk-network.json)
// e nenhum gate percebeu.
//
// Uso:
//   node scripts/verificar-canonico.mjs [registro.json]   (default: v0)
//   node scripts/verificar-canonico.mjs --gerar-manifesto  (JSON p/ stdout)
// Exit 0 = íntegro; 1 = divergência/ausente; 2 = uso.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonEstrito } from './gerar-notices.mjs';

const lab = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(lab, '..', '..');

async function sha256Arquivo(caminhoAbs) {
  const bytes = await readFile(caminhoAbs);
  const cabeca = bytes.subarray(0, 200).toString('utf8');
  if (cabeca.startsWith('version https://git-lfs.github.com/spec/v1')) {
    const m = cabeca.match(/oid sha256:([0-9a-f]{64})/);
    if (!m) throw new Error('ponteiro LFS sem oid');
    return { sha256: m[1], bytes: Number(cabeca.match(/size (\d+)/)?.[1] ?? 0), lfs: true };
  }
  return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, lfs: false };
}

function coletarCarimbos(obj, saida = []) {
  if (Array.isArray(obj)) { for (const v of obj) coletarCarimbos(v, saida); }
  else if (obj && typeof obj === 'object') {
    if (typeof obj.arquivo === 'string' && /^[0-9a-f]{64}$/.test(obj.sha256 ?? '')) {
      saida.push({ arquivo: obj.arquivo, sha256: obj.sha256, bytes: obj.bytes ?? null });
    }
    for (const v of Object.values(obj)) coletarCarimbos(v, saida);
  }
  return saida;
}

async function verificar(registroRel) {
  // Parser estrito SSOT: com JSON.parse cru, sha256 duplicado
  // (errado seguido do certo) fazia a última vencer e o congelamento
  // aprovava carimbo lavado (sonda 18/12: 1/1 íntegros, rc 0).
  const registro = parseJsonEstrito(await readFile(resolve(repo, registroRel), 'utf8'));
  const carimbos = coletarCarimbos(registro);
  if (carimbos.length === 0) throw new Error(`${registroRel}: nenhum carimbo arquivo+sha256`);
  const falhas = [];
  for (const c of carimbos) {
    try {
      const atual = await sha256Arquivo(resolve(repo, c.arquivo));
      if (atual.sha256 !== c.sha256) {
        falhas.push(`${c.arquivo}: carimbo=${c.sha256.slice(0, 12)}… atual=${atual.sha256.slice(0, 12)}…`);
      } else if (c.bytes !== null && atual.bytes !== c.bytes) {
        falhas.push(`${c.arquivo}: bytes carimbo=${c.bytes} atual=${atual.bytes}`);
      }
    } catch (e) {
      falhas.push(`${c.arquivo}: ilegível (${e.message})`);
    }
  }
  for (const f of falhas) console.error(`FALHA canônico: ${f}`);
  console.log(`canônico ${registro.id ?? registroRel}: ${carimbos.length - falhas.length}/${carimbos.length} íntegros`);
  return falhas.length === 0 ? 0 : 1;
}

async function gerarManifesto() {
  // Manifesto completo da próxima versão: todo o código do lab + todo o
  // dado servido. Hash de 9 arquivos não congela build nenhum.
  const raizes = ['src', 'public/data', 'public/world'];
  const arquivos = [];
  for (const raiz of raizes) {
    const pilha = [resolve(lab, raiz)];
    while (pilha.length) {
      const dir = pilha.pop();
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const abs = resolve(dir, e.name);
        if (e.isDirectory()) pilha.push(abs);
        else if (e.isFile()) arquivos.push(abs);
      }
    }
  }
  arquivos.push(resolve(lab, 'package.json'), resolve(lab, 'package-lock.json'),
    resolve(lab, 'index.html'));
  const manifesto = [];
  for (const abs of arquivos.sort()) {
    const { sha256, bytes } = await sha256Arquivo(abs);
    manifesto.push({ arquivo: relative(repo, abs).replaceAll('\\', '/'), bytes, sha256 });
  }
  console.log(JSON.stringify(manifesto, null, 2));
  return 0;
}

const arg = process.argv[2];
try {
  process.exitCode = arg === '--gerar-manifesto'
    ? await gerarManifesto()
    : await verificar(arg ?? 'docs/reports/canonical/boas-slice-v0.json');
} catch (e) {
  console.error(`verificar-canonico: ${e.message}`);
  process.exitCode = 2;
}
