// Núcleo puro de validação de entrada do manifesto de runtime.
// O manifesto é same-origin, mas entrada adulterada/defeituosa não pode
// escapar da release via "../" (o fetch normaliza a URL e o prefixo
// textual deixaria de valer) nem declarar tamanho/hash absurdos que só
// seriam conferidos depois de baixar tudo para a memória.
import { lerCampo } from '../geometriaQuadCore.mjs';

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

// Fotografia única da entrada: getter hostil/revogado lançava o erro
// cru em vez de reprovar nomeado, e o mutante validava bytes/sha256
// de um dado e o download conferia outro (releitura em
// loadAssetBytes/urbanSliceRelease). Cada campo do contrato é lido
// uma única vez, protegido (lerCampo, SSOT); ilegível vale ausente e
// reprova no nome dele. Quem consome usa a fotografia, não a entrada.
export function fotografarEntradaAsset(entry) {
  const idBruto = lerCampo(entry, 'id');
  const id = typeof idBruto === 'string' && idBruto ? idBruto : '(sem id)';
  const url = lerCampo(entry, 'url');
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
  const bytes = lerCampo(entry, 'bytes');
  if (!Number.isSafeInteger(bytes) || bytes <= 0
      || bytes > MAX_BYTES_ASSET) {
    throw new Error(`${id}: tamanho declarado inválido`);
  }
  const sha256 = lerCampo(entry, 'sha256');
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error(`${id}: sha256 declarado inválido`);
  }
  return { id, url: pathname, bytes, sha256 };
}

export function validarEntradaAsset(entry) {
  return fotografarEntradaAsset(entry).url;
}
