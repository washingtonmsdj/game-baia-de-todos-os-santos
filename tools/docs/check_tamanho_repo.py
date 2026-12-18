#!/usr/bin/env python3
"""Gate de tamanho do repositório (S3 de criticos-seguranca-repo).

Arquivo versionado novo acima do teto, fora do Git LFS, reprova: peso
em Git comum só sai com reescrita de histórico. Os arquivos atuais
acima do teto estão numa allowlist explícita e nominal — destino
deles é decisão D1 (LFS seletivo/artefato/poda), não este gate.
Ponteiro LFS (arquivo pequeno com o cabeçalho do LFS) nunca reprova.
"""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime"))
from lfs_pointer import (  # noqa: E402  (SSOT do parser LFS)
    LFS_POINTER_PREFIX,
    MAX_POINTER_BYTES,
    read_lfs_pointer,
)

TETO_BYTES = 5 * 1024 * 1024
ALLOWLIST = {
    "docs/reports/blender/r30a1/scene_reference_alignment.json",
    "docs/reports/blender/rondesp_network_audit_b38.json",
    "docs/reports/blender/rondesp_network_current.json",
    "docs/reports/blender/rondesp_turn_audit.json",
    "prototypes/threejs-water-lab/public/data/authored-streets/network/global.json",
}
def eh_ponteiro_lfs(caminho: Path) -> bool:
    """Só ponteiro LFS válido (oid+size, arquivo pequeno) conta como LFS.

    Arquivo grande começando com o cabeçalho do LFS não é ponteiro: é
    peso em Git comum disfarçado e reprova como qualquer outro. Ponteiro
    malformado levanta ValueError (fail-closed do parser SSOT).
    """
    return read_lfs_pointer(caminho) is not None


def avaliar(
    arquivos: list[tuple[str, int, bool]], *, inventario_completo: bool = False
) -> list[str]:
    """arquivos: (caminho, bytes, eh_lfs). Devolve violações nomeadas.

    Com o inventário completo (main), entrada da allowlist que não
    corresponde mais a arquivo grande fora do LFS reprova como obsoleta:
    sem isso, apagar/encolher o arquivo deixava a isenção viva e um
    arquivo novo grande no mesmo caminho herdava o passe sem decisão.
    """
    violacoes = []
    for caminho, tamanho, eh_lfs in arquivos:
        if tamanho <= TETO_BYTES or eh_lfs or caminho in ALLOWLIST:
            continue
        violacoes.append(
            f"{caminho}: {tamanho} bytes > teto {TETO_BYTES} fora do LFS "
            "(mover para LFS/artefato ou registrar decisão; "
            "allowlist só com justificativa nominal)"
        )
    if inventario_completo:
        por_caminho = {caminho: (tamanho, eh_lfs) for caminho, tamanho, eh_lfs in arquivos}
        for caminho in sorted(ALLOWLIST):
            atual = por_caminho.get(caminho)
            if atual is None or atual[0] <= TETO_BYTES or atual[1]:
                violacoes.append(
                    f"{caminho}: entrada obsoleta na allowlist de tamanho "
                    "(arquivo ausente, dentro do teto ou já em LFS; "
                    "remover a isenção no mesmo ciclo)"
                )
    return violacoes


def _git(raiz: Path, *args: str, entrada: bytes | None = None) -> bytes:
    proc = subprocess.run(
        ["git", *args], cwd=raiz, input=entrada, capture_output=True)
    if proc.returncode != 0:
        detalhe = proc.stderr.decode("utf-8", "replace").strip().splitlines()
        raise ValueError(
            f"git {' '.join(args)} falhou (rc {proc.returncode})"
            + (f": {detalhe[0]}" if detalhe else ""))
    return proc.stdout


def _inventario(raiz: Path) -> list[tuple[str, int, bool]]:
    """(caminho, bytes, eh_lfs) do índice ∪ worktree rastreado.

    `git ls-files` lista o índice, mas medir só o arquivo em disco
    avalia bytes diferentes dos versionados: blob grande staged com o
    worktree encolhido/apagado sem stage passava verde (sonda 18/12).
    Medir só o índice também não basta: modificação grande ainda sem
    stage é o próximo commit. Vale o maior dos dois tamanhos; a
    isenção LFS é do blob do índice ser ponteiro (asset materializado
    no worktree não vai para o Git; se o stage trocar o ponteiro pelo
    blob grande, o índice grande reprova). Tamanho do blob via
    `cat-file --batch-check`; conteúdo só é lido de candidato a
    ponteiro (<= MAX_POINTER_BYTES) e o veredito é do parser SSOT.
    """
    entradas = []  # (rel, oid)
    for registro in _git(raiz, "ls-files", "-s", "-z").split(b"\0"):
        if not registro:
            continue
        meta, sep, nome = registro.partition(b"\t")
        partes = meta.split(b" ")
        if not sep or len(partes) != 3:
            raise ValueError(f"registro ilegível do git ls-files: {registro!r}")
        modo, oid, estagio = (p.decode("ascii", "replace") for p in partes)
        rel = os.fsdecode(nome)
        if estagio != "0":
            raise ValueError(
                f"{rel}: conflito no índice (estágio {estagio}); "
                "o gate não decide sobre blob ambíguo")
        if modo == "160000":  # gitlink/submódulo: sem blob de arquivo
            continue
        entradas.append((rel, oid))
    if not entradas:
        return []
    oids = [oid for _, oid in entradas]
    linhas = _git(
        raiz, "cat-file", "--batch-check",
        entrada=("\n".join(oids) + "\n").encode()).decode(
            "ascii", "replace").splitlines()
    if len(linhas) != len(entradas):
        raise ValueError("git cat-file --batch-check devolveu "
                         f"{len(linhas)} linhas p/ {len(entradas)} blobs")
    tamanhos = []
    for (rel, oid), linha in zip(entradas, linhas):
        campos = linha.split(" ")
        if len(campos) != 3 or campos[0] != oid or campos[1] != "blob" \
                or not campos[2].isdigit():
            raise ValueError(f"{rel}: blob ilegível no índice ({linha!r})")
        tamanhos.append(int(campos[2]))
    # Conteúdo só dos candidatos a ponteiro, uma vez por oid.
    candidatos = sorted({oid for (_, oid), tamanho in zip(entradas, tamanhos)
                         if tamanho <= MAX_POINTER_BYTES})
    conteudos: dict[str, bytes] = {}
    if candidatos:
        bruto = _git(raiz, "cat-file", "--batch",
                     entrada=("\n".join(candidatos) + "\n").encode())
        pos = 0
        for oid in candidatos:
            fim = bruto.find(b"\n", pos)
            campos = bruto[pos:fim].split(b" ")
            if fim < 0 or len(campos) != 3 or campos[0].decode() != oid \
                    or campos[1] != b"blob" or not campos[2].isdigit():
                raise ValueError(f"blob {oid} ilegível no git cat-file --batch")
            tamanho = int(campos[2])
            conteudos[oid] = bruto[fim + 1:fim + 1 + tamanho]
            if len(conteudos[oid]) != tamanho \
                    or bruto[fim + 1 + tamanho:fim + 2 + tamanho] != b"\n":
                raise ValueError(f"blob {oid} truncado no git cat-file --batch")
            pos = fim + 2 + tamanho
    arquivos = []
    with tempfile.TemporaryDirectory(prefix="boas-ponteiro-lfs-") as tmp:
        sonda = Path(tmp) / "blob"
        for (rel, oid), tamanho_indice in zip(entradas, tamanhos):
            eh_lfs = False
            conteudo = conteudos.get(oid)
            if conteudo is not None and conteudo.startswith(LFS_POINTER_PREFIX):
                # Veredito (inclusive malformado) é do parser SSOT.
                sonda.write_bytes(conteudo)
                try:
                    eh_lfs = eh_ponteiro_lfs(sonda)
                except ValueError as exc:
                    raise ValueError(f"{rel}: {exc}") from exc
            tamanho = tamanho_indice
            caminho = raiz / rel
            try:
                stat = caminho.lstat()
            except OSError:
                stat = None  # apagado no worktree: vale o índice
            if stat is not None and not caminho.is_symlink() \
                    and caminho.is_file():
                tamanho = max(tamanho, stat.st_size)
                if tamanho_indice <= MAX_POINTER_BYTES \
                        and stat.st_size <= MAX_POINTER_BYTES:
                    # Ponteiro malformado só no worktree é o próximo
                    # commit: reprova nomeado, não espera o stage.
                    # Vale também com ponteiro válido no índice: a
                    # isenção eh_lfs é do blob staged, e o malformado
                    # em disco a herdava sem conferência (sonda 18/12:
                    # índice válido + worktree quebrado saía 0).
                    try:
                        eh_ponteiro_lfs(caminho)
                    except ValueError as exc:
                        raise ValueError(f"{rel}: {exc}") from exc
            arquivos.append((rel, tamanho, eh_lfs))
    return arquivos


def main(raiz: Path | None = None) -> int:
    raiz = raiz or Path(__file__).resolve().parents[2]
    try:
        arquivos = _inventario(raiz)
    except ValueError as exc:
        print(f"check_tamanho_repo: REPROVA\n  - {exc}")
        return 1
    violacoes = avaliar(arquivos, inventario_completo=True)
    if violacoes:
        print("check_tamanho_repo: REPROVA")
        for v in violacoes:
            print(f"  - {v}")
        return 1
    print(
        f"check_tamanho_repo: OK ({len(arquivos)} arquivos, "
        f"teto {TETO_BYTES} bytes, allowlist {len(ALLOWLIST)})"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
