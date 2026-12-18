// Núcleo puro de validação de entrada do manifesto de runtime.
// O manifesto é same-origin, mas entrada adulterada/defeituosa não pode
// escapar da release via "../" (o fetch normaliza a URL e o prefixo
// textual deixaria de valer) nem declarar tamanho/hash absurdos que só
// seriam conferidos depois de baixar tudo para a memória.

export const PREFIXO_RELEASE = '/world/releases/';
// Teto generoso por asset (setor GLB/JSON do pacote fica muito abaixo);
// acima disso é manifesto quebrado, não asset legítimo.
export const MAX_BYTES_ASSET = 512 * 1024 * 1024;

// Arquivo de pacote por setores (ruas/costa): caminho relativo simples
// dentro da pasta do manifesto. Só barrar '..' literal não bastava:
// '%2e%2e/segredo.json' não contém '..', mas o fetch normaliza o
// segmento codificado e baixa fora do pacote (bytes/sha do manifesto
// conferem o arquivo errado). Percentual/query/fragmento/backslash e
// segmento vazio/'.'/'..' reprovam — o gerador emite nomes simples
// (global.json, sector_i_j.bin/json), subpasta simples segue válida.
export function arquivoRelativoPacoteValido(file) {
  if (typeof file !== 'string' || !file || /[%?#\\\u0000-\u001f\u007f]/.test(file))
    return false;
  return file.split('/').every((seg) => seg && seg !== '.' && seg !== '..');
}

export function validarEntradaAsset(entry) {
  const id = typeof entry?.id === 'string' && entry.id ? entry.id : '(sem id)';
  const url = entry?.url;
  if (typeof url !== 'string' || !url.startsWith(PREFIXO_RELEASE)) {
    throw new Error(`${id}: asset fora da release`);
  }
  // Normaliza como o fetch faria e exige que o caminho final continue
  // dentro da release, sem segmento codificado que vire separador.
  let pathname;
  try {
    pathname = new URL(url, 'http://runtime.local').pathname;
  } catch {
    throw new Error(`${id}: URL de asset inválida`);
  }
  if (!pathname.startsWith(PREFIXO_RELEASE) || pathname === PREFIXO_RELEASE
      || /%2f|%5c/i.test(pathname) || pathname.includes('\\')) {
    throw new Error(`${id}: asset fora da release`);
  }
  if (!Number.isSafeInteger(entry.bytes) || entry.bytes <= 0
      || entry.bytes > MAX_BYTES_ASSET) {
    throw new Error(`${id}: tamanho declarado inválido`);
  }
  if (typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
    throw new Error(`${id}: sha256 declarado inválido`);
  }
  return pathname;
}
