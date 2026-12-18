// Parser único de ponteiro Git LFS no lab (espelho JS de
// tools/runtime/lfs_pointer.py — mesma régua, não criar outra cópia).
//
// Um clone sem `git lfs pull` guarda, no lugar do arquivo, um ponteiro
// de texto (~133 bytes) com `oid sha256:<sha256 do conteúdo>` e
// `size <bytes>`. O oid É o sha256 do conteúdo materializado: conferir
// proveniência por oid é conferência verdadeira, só não prova que os
// bytes estão em disco.
//
// A leitura frouxa anterior (prefixo + oid em qualquer lugar dos
// primeiros 200 bytes) aprovava arquivo comum com cabeçalho de
// ponteiro e payload arbitrário depois: o congelamento canônico
// hasheava o oid declarado e o conteúdo real nunca divergia (sonda
// 18/12: cabeçalho + 5.000 B de lixo = 1/1 íntegros), e ponteiro sem
// `size` passava com bytes 0. Estrito como o parser Python: arquivo
// acima do teto ou sem o prefixo é materializado (null); prefixo sem
// forma canônica é ponteiro malformado (lança, fail-closed).

const PREFIXO = 'version https://git-lfs.github.com/spec/';
const LINHA_VERSAO = 'version https://git-lfs.github.com/spec/v1';
// Ponteiro legítimo tem ~133 bytes; teto generoso evita ler asset grande.
export const MAX_BYTES_PONTEIRO_LFS = 1024;
// size do ponteiro é int64 no Git LFS; acima disso é dado absurdo.
const MAX_SIZE_PONTEIRO = (1n << 63n) - 1n;
const OID_RE = /^oid sha256:([0-9a-f]{64})$/;
const SIZE_RE = /^size ([0-9]+)$/;
// Extensão declarada do formato (ext-<prioridade>-<nome> <valor>).
const EXT_RE = /^ext-[0-9]+-[A-Za-z0-9_-]+ .+$/;

// bytes (Buffer/Uint8Array) -> { oid, size } | null (materializado).
// Lança Error nomeado em ponteiro malformado.
export function lerPonteiroLfs(bytes) {
  if (!bytes || bytes.length > MAX_BYTES_PONTEIRO_LFS) return null;
  const texto = Buffer.from(bytes).toString('utf8');
  if (!texto.startsWith(PREFIXO)) return null;
  const linhas = texto.split(/\r\n|\r|\n/)
    .map((linha) => linha.trim())
    .filter((linha) => linha.length > 0);
  let oid = null;
  let size = null;
  let malformado = linhas.length === 0 || linhas[0] !== LINHA_VERSAO;
  for (const linha of linhas.slice(1)) {
    const mOid = OID_RE.exec(linha);
    if (mOid && oid === null) { oid = mOid[1]; continue; }
    const mSize = SIZE_RE.exec(linha);
    if (mSize && size === null) {
      const valor = BigInt(mSize[1]);
      if (valor > MAX_SIZE_PONTEIRO) malformado = true;
      else size = Number(valor);
      continue;
    }
    if (EXT_RE.test(linha)) continue;
    malformado = true;
  }
  if (malformado || oid === null || size === null) {
    throw new Error(
      'ponteiro Git LFS malformado: esperado "version .../spec/v1", '
      + 'um único "oid sha256:<64 hex>" e um único "size <bytes int64>"');
  }
  return { oid, size };
}
