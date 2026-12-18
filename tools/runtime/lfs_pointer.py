"""Parser único de ponteiro Git LFS (somente stdlib).

Um clone sem `git lfs pull` guarda, no lugar do arquivo, um ponteiro de
texto (~133 bytes) com `oid sha256:<sha256 do conteúdo>` e `size <bytes>`.
O oid É o sha256 do conteúdo materializado: conferir proveniência por oid
é conferência verdadeira, só não prova que os bytes estão em disco.

Consumidores: slice_provenance.py, package_world.py (pré-voo),
validate_release_assets.py, package_authored_network.py
(--verify-manifest) e validar_proveniencia.py. Não criar outra cópia
deste parser: ponteiro
malformado é erro fail-closed (ValueError), nunca "arquivo comum".
"""
import re
from pathlib import Path

LFS_POINTER_PREFIX = b'version https://git-lfs.github.com/spec/'
_LFS_VERSION_LINE = 'version https://git-lfs.github.com/spec/v1'
# Ponteiro legítimo tem ~133 bytes; teto generoso evita ler asset grande.
MAX_POINTER_BYTES = 1024
# size do ponteiro é int64 no Git LFS; acima disso é dado absurdo, não asset.
MAX_POINTER_SIZE = 2**63 - 1
_OID_RE = re.compile(r'^oid sha256:([0-9a-f]{64})$')
_SIZE_RE = re.compile(r'^size ([0-9]+)$')
# Extensão declarada do formato (ext-<prioridade>-<nome> <valor>).
_EXT_RE = re.compile(r'^ext-[0-9]+-[A-Za-z0-9_-]+ .+$')


def read_lfs_pointer(path):
    """Ponteiro Git LFS não materializado -> {'oid': str, 'size': int}.

    Arquivo materializado, ausente ou grande demais para ser ponteiro ->
    None. Prefixo LFS sem oid sha256 de 64 hex ou sem size inteiro ->
    ValueError (fail-closed: não fingir que é conteúdo).
    """
    path = Path(path)
    if not path.is_file() or path.stat().st_size > MAX_POINTER_BYTES:
        return None
    head = path.read_bytes()
    if not head.startswith(LFS_POINTER_PREFIX):
        return None
    # Estrito como o JSON dos gates: chave duplicada (última vencia em
    # silêncio — o gate conferia um oid que não é o primeiro declarado),
    # linha desconhecida, versão de spec não suportada e size fora do
    # int64 são ponteiro malformado, não conteúdo (sonda 17/12). Os 161
    # ponteiros reais do repo são todos version/oid/size canônicos.
    linhas = [linha.strip()
              for linha in head.decode('utf-8', 'replace').splitlines()]
    linhas = [linha for linha in linhas if linha]
    oid = size = None
    malformado = not linhas or linhas[0] != _LFS_VERSION_LINE
    for line in linhas[1:]:
        match = _OID_RE.match(line)
        if match and oid is None:
            oid = match.group(1)
            continue
        match = _SIZE_RE.match(line)
        if match and size is None:
            size = int(match.group(1))
            if size > MAX_POINTER_SIZE:
                malformado = True
            continue
        if _EXT_RE.match(line):
            continue
        malformado = True
    if malformado or oid is None or size is None:
        raise ValueError(
            f'ponteiro Git LFS malformado em {path}: '
            'esperado "version .../spec/v1", um único '
            '"oid sha256:<64 hex>" e um único "size <bytes int64>"')
    return {'oid': oid, 'size': size}
