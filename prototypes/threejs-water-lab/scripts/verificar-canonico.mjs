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
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonEstrito } from './gerar-notices.mjs';
import { lerPonteiroLfs } from './lfs-pointer-core.mjs';

const lab = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(lab, '..', '..');

async function sha256Arquivo(caminhoAbs) {
  const bytes = await readFile(caminhoAbs);
  // Parser estrito SSOT (lfs-pointer-core.mjs, espelho do Python): a
  // leitura frouxa (prefixo + oid nos primeiros 200 bytes) aprovava
  // arquivo comum com cabeçalho de ponteiro e payload arbitrário —
  // o congelamento conferia o oid declarado, nunca o conteúdo.
  const ponteiro = lerPonteiroLfs(bytes);
  if (ponteiro) return { sha256: ponteiro.oid, bytes: ponteiro.size, lfs: true };
  return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, lfs: false };
}

function coletarCarimbos(obj, saida = { carimbos: [], falhas: [] }) {
  if (Array.isArray(obj)) { for (const v of obj) coletarCarimbos(v, saida); }
  else if (obj && typeof obj === 'object') {
    // sha256 null/ausente é pendência declarada do registro (pacote de
    // runtime/fonte declarada), não carimbo. Mas sha256 presente e
    // malformado (maiúsculas, curto, não-texto) ou sem arquivo válido
    // dentro do repo não pode sumir do denominador: antes, um segundo
    // carimbo quebrado ao lado de um íntegro aprovava como 1/1.
    if ('sha256' in obj && obj.sha256 !== null) {
      const arquivo = obj.arquivo;
      const rel = typeof arquivo === 'string' && arquivo.length > 0
        ? relative(repo, resolve(repo, arquivo)) : '..';
      const dentroDoRepo = typeof arquivo === 'string' && arquivo.length > 0
        && !isAbsolute(arquivo) && rel !== '..' && !rel.startsWith(`..${sep}`);
      if (!dentroDoRepo) {
        saida.falhas.push(`${String(arquivo)}: carimbo malformado (arquivo ausente ou fora do repo)`);
      } else if (typeof obj.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(obj.sha256)) {
        saida.falhas.push(`${arquivo}: carimbo malformado (sha256 não é hex minúsculo de 64)`);
      } else {
        saida.carimbos.push({ arquivo, sha256: obj.sha256, bytes: obj.bytes ?? null });
      }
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
  const { carimbos, falhas } = coletarCarimbos(registro);
  const total = carimbos.length + falhas.length;
  if (total === 0) {
    throw new Error(`${registroRel}: nenhum carimbo arquivo+sha256`);
  }
  const repoReal = await realpath(repo);
  for (const c of carimbos) {
    try {
      // Caminho lexical dentro do repo não basta: symlink (final ou
      // de diretório intermediário) p/ fora fazia readFile hashear o
      // alvo externo e o congelamento aprovava 1/1 conteúdo que não
      // está no repo (sonda 18/12) — mesma régua do manifesto gerado,
      // que já reprova symlink nas raízes. Arquivo especial (FIFO)
      // idem: readFile nele penduraria o verificador. Exige arquivo
      // regular cujo caminho real é exatamente o declarado.
      const abs = resolve(repo, c.arquivo);
      const st = await lstat(abs);
      if (st.isSymbolicLink() || !st.isFile()) {
        falhas.push(`${c.arquivo}: carimbo fora do congelamento (symlink ou não-regular)`);
        continue;
      }
      if (await realpath(abs) !== join(repoReal, relative(repo, abs))) {
        falhas.push(`${c.arquivo}: carimbo fora do congelamento (caminho real diverge do declarado: symlink intermediário)`);
        continue;
      }
      const atual = await sha256Arquivo(abs);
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
  console.log(`canônico ${registro.id ?? registroRel}: ${total - falhas.length}/${total} íntegros`);
  return falhas.length === 0 ? 0 : 1;
}

async function gerarManifesto() {
  // Manifesto completo da próxima versão: todo o código do lab + todo o
  // dado servido. Hash de 9 arquivos não congela build nenhum. As
  // raízes antigas (src + public/data + public/world) omitiam em
  // silêncio o vendor do Rapier que o main importa e os assets
  // servidos de public/assets (carro/Torino/cidade, ponteiros LFS):
  // o congelamento aprovava troca de física/asset sem divergir
  // (sonda 18/12: 204 entradas, zero vendor/assets). public inteiro
  // cobre data/world/assets e os créditos servidos.
  const raizes = ['src', 'vendor', 'public'];
  const arquivos = [];
  // Symlink (e qualquer entrada que não é arquivo nem diretório) era
  // pulado em silêncio: isFile()/isDirectory() falsos, manifesto sem
  // ele e rc 0 — código servido pelo Vite através do link ficava fora
  // do congelamento e trocar o alvo não divergia (sonda 18/12: link
  // de arquivo e de diretório omitidos). Fail-closed nomeado: link
  // dentro das raízes exige declarar no congelamento, não sumir.
  const exigirRegular = async (abs) => {
    const st = await lstat(abs);
    if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) {
      throw new Error(`entrada fora do congelamento (symlink ou especial): ${relative(repo, abs).replaceAll('\\', '/')}`);
    }
    return st;
  };
  for (const raiz of raizes) {
    await exigirRegular(resolve(lab, raiz));
    const pilha = [resolve(lab, raiz)];
    while (pilha.length) {
      const dir = pilha.pop();
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const abs = resolve(dir, e.name);
        if (e.isDirectory()) pilha.push(abs);
        else if (e.isFile()) arquivos.push(abs);
        else await exigirRegular(abs);
      }
    }
  }
  for (const fixo of ['package.json', 'package-lock.json', 'index.html']) {
    await exigirRegular(resolve(lab, fixo));
    arquivos.push(resolve(lab, fixo));
  }
  const manifesto = [];
  for (const abs of arquivos.sort()) {
    const { sha256, bytes } = await sha256Arquivo(abs);
    manifesto.push({ arquivo: relative(repo, abs).replaceAll('\\', '/'), bytes, sha256 });
  }
  console.log(JSON.stringify(manifesto, null, 2));
  return 0;
}

const args = process.argv.slice(2);
try {
  // Argumento extra era ignorado em silêncio (--gerar-manifesto extra
  // gerava rc 0; registro.json extra verificava só o primeiro) e flag
  // desconhecida virava caminho de registro: uso errado nomeado, rc 2.
  if (args.length > 1 || (args[0]?.startsWith('-') && args[0] !== '--gerar-manifesto')) {
    throw new Error(`uso: verificar-canonico.mjs [registro.json | --gerar-manifesto] (recebido: ${args.join(' ')})`);
  }
  const arg = args[0];
  process.exitCode = arg === '--gerar-manifesto'
    ? await gerarManifesto()
    : await verificar(arg ?? 'docs/reports/canonical/boas-slice-v0.json');
} catch (e) {
  console.error(`verificar-canonico: ${e.message}`);
  process.exitCode = 2;
}
