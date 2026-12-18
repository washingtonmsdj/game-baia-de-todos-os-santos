#!/usr/bin/env python3
"""Gate de sintaxe de TODOS os JSON versionados (parser estrito SSOT).

O passo da CI dizia "todos os JSON versionados" mas varria só
world/, schemas/, docs/references/ e public/data/ — 164 dos 245
JSON do repo (156 em docs/reports/, public/world/, fixtures,
veículos, package.json) ficavam fora, e mudar só um deles nem
disparava a CI de Python: chave duplicada/NaN/1e999 entrava verde
e o JSON.parse do runtime rejeita/diverge (sonda 18/12).

Inventário é o do git (``ls-files --cached --others
--exclude-standard``): versionado de verdade mais candidato novo
ainda não staged, nunca ignorado/gerado. Conteúdo conferido é o
do índice ∪ worktree (mesma régua do gate de tamanho): JSON
inválido staged com o worktree corrigido/apagado sem stage
passava verde e o commit levava o inválido (sonda 18/12).
Ponteiro LFS válido é pulado declarado (conteúdo não
materializado, oid é o sha256 dele); ponteiro malformado
reprova pelo parser SSOT.

Extensão conta sem caixa: o pathspec ``*.json`` do git é
case-sensitive no Linux e ``DADOS.JSON``/``mix.Json`` com chave
duplicada/NaN escapavam do inventário e do gatilho da CI (sonda
18/12) — o filtro é por sufixo normalizado, não pelo pathspec.

``.json`` symlink/gitlink reprova nomeado: o gate lia através do
link no worktree e o alvo válido passava verde, mas o blob
versionado de um symlink é o caminho-alvo (texto, não JSON — em
checkout sem symlink vira arquivo de texto que o JSON.parse
rejeita) e o conteúdo conferido nem estava no repo; com o
worktree apagado, o symlink staged sumia do gate (sonda 18/12).
"""
from __future__ import annotations

import argparse
import hashlib
import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime"))
from json_estrito import carregar_json_estrito  # noqa: E402
from lfs_pointer import (  # noqa: E402
    LFS_POINTER_PREFIX,
    MAX_POINTER_BYTES,
    read_lfs_pointer,
)


def coletar(root: Path) -> list[str]:
    """Caminhos .json versionados/candidatos, relativos a root."""
    proc = subprocess.run(
        ["git", "-C", str(root), "ls-files", "-z",
         "--cached", "--others", "--exclude-standard"],
        capture_output=True,
    )
    if proc.returncode != 0:
        raise ValueError(
            "git ls-files falhou em "
            f"{root}: {proc.stderr.decode('utf-8', 'replace').strip()}"
        )
    nomes = proc.stdout.decode("utf-8", "surrogateescape").split("\0")
    return sorted({nome for nome in nomes
                   if nome.lower().endswith(".json")})


def _blobs_indice(
        root: Path, caminhos: list[str]) -> tuple[dict[str, str], dict[str, str]]:
    """(rel -> oid do arquivo comum, rel -> modo symlink/gitlink)."""
    proc = subprocess.run(
        ["git", "-C", str(root), "ls-files", "-s", "-z", "--cached"],
        capture_output=True,
    )
    if proc.returncode != 0:
        return {}, {}
    alvo = set(caminhos)
    blobs: dict[str, str] = {}
    especiais: dict[str, str] = {}
    for registro in proc.stdout.split(b"\0"):
        if not registro:
            continue
        meta, sep, nome = registro.partition(b"\t")
        partes = meta.split(b" ")
        if not sep or len(partes) != 3:
            continue
        modo, oid, estagio = (p.decode("ascii", "replace") for p in partes)
        rel = os.fsdecode(nome)
        if rel not in alvo:
            continue
        if estagio != "0":
            raise ValueError(
                f"{rel}: conflito no índice (estágio {estagio}); "
                "o gate não decide sobre blob ambíguo")
        # 120000 symlink (blob é o caminho-alvo) e 160000 gitlink não
        # são JSON: reprova nomeado em avaliar, nunca some do gate.
        if modo in ("120000", "160000"):
            especiais[rel] = modo
        else:
            blobs[rel] = oid
    return blobs, especiais


def _conteudo_indice(root: Path, oid: str) -> bytes:
    proc = subprocess.run(
        ["git", "-C", str(root), "cat-file", "blob", oid],
        capture_output=True,
    )
    if proc.returncode != 0:
        raise ValueError(
            f"blob {oid} do índice ilegível: "
            f"{proc.stderr.decode('utf-8', 'replace').strip()}")
    return proc.stdout


def _oid_do_conteudo(dados: bytes, oid: str) -> bool:
    """Worktree byte a byte igual ao blob do índice (não confere 2×)."""
    algoritmo = "sha256" if len(oid) == 64 else "sha1"
    cabecalho = f"blob {len(dados)}\0".encode()
    return hashlib.new(algoritmo, cabecalho + dados).hexdigest() == oid


def _validar_bytes(dados: bytes) -> str:
    """'json' conferido ou 'ponteiro' LFS pulado; inválido levanta."""
    if len(dados) <= MAX_POINTER_BYTES and dados.startswith(LFS_POINTER_PREFIX):
        with tempfile.TemporaryDirectory(prefix="boas-ponteiro-lfs-") as tmp:
            sonda = Path(tmp) / "blob.json"
            sonda.write_bytes(dados)
            if read_lfs_pointer(sonda) is not None:
                return "ponteiro"
    carregar_json_estrito(dados.decode("utf-8"))
    return "json"


def avaliar(root: Path, caminhos: list[str]) -> tuple[list[str], int, int]:
    """(erros nomeados, conferidos, ponteiros LFS pulados).

    Cada arquivo é conferido no worktree E no índice quando os bytes
    divergem: inválido staged com worktree corrigido/apagado é o
    próximo commit, não verde (sonda 18/12). Contagem é por arquivo.
    """
    erros: list[str] = []
    conferidos = 0
    ponteiros = 0
    try:
        blobs, especiais = _blobs_indice(root, caminhos)
    except ValueError as erro:
        return [str(erro)], 0, 0
    for rel in caminhos:
        caminho = root / rel
        modo = especiais.get(rel)
        if modo is not None:
            tipo = "symlink" if modo == "120000" else "gitlink"
            erros.append(
                f"{rel} (índice): {tipo} não é JSON versionado "
                "(blob é o caminho-alvo/commit, não o conteúdo)")
            continue
        if caminho.is_symlink():
            # Candidato novo ou troca sem stage: ler através do link
            # conferia conteúdo fora do repo e aprovava o próximo
            # commit como symlink.
            erros.append(
                f"{rel}: symlink não é JSON versionado "
                "(blob é o caminho-alvo, não o conteúdo)")
            continue
        fontes: list[tuple[str, bytes]] = []
        if caminho.exists():
            if not caminho.is_file():
                erros.append(f"{rel}: não é arquivo legível")
                continue
            try:
                fontes.append(("worktree", caminho.read_bytes()))
            except OSError as erro:
                erros.append(f"{rel}: {erro}")
                continue
        oid = blobs.get(rel)
        if oid is not None and not (
                fontes and _oid_do_conteudo(fontes[0][1], oid)):
            try:
                fontes.append(("índice", _conteudo_indice(root, oid)))
            except ValueError as erro:
                erros.append(f"{rel} (índice): {erro}")
                continue
        if not fontes:
            continue  # deleção ainda não staged e fora do índice
        vereditos = []
        for origem, dados in fontes:
            try:
                vereditos.append(_validar_bytes(dados))
            except (ValueError, UnicodeDecodeError) as erro:
                erros.append(f"{rel} ({origem}): {erro}")
        if len(vereditos) != len(fontes):
            continue
        if "json" in vereditos:
            conferidos += 1
        else:
            ponteiros += 1
    return erros, conferidos, ponteiros


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=".", help="raiz do repositório")
    args = parser.parse_args(argv)
    root = Path(args.root)
    try:
        caminhos = coletar(root)
    except ValueError as erro:
        print(f"check_json_versionados: {erro}", file=sys.stderr)
        return 2
    erros, conferidos, ponteiros = avaliar(root, caminhos)
    if conferidos == 0 and ponteiros == 0:
        # Inventário vazio é gate vácuo, nunca verde presumido.
        print("check_json_versionados: nenhum JSON versionado encontrado",
              file=sys.stderr)
        return 1
    for erro in erros:
        print(f"JSON inválido: {erro}", file=sys.stderr)
    if erros:
        print(f"check_json_versionados: {len(erros)} inválido(s) de "
              f"{conferidos + len(erros)} conferido(s)", file=sys.stderr)
        return 1
    print(f"check_json_versionados: OK ({conferidos} JSON conferidos, "
          f"{ponteiros} ponteiro(s) LFS pulado(s) declarado(s))")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
