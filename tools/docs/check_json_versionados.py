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
ainda não staged, nunca ignorado/gerado. Arquivo listado mas
ausente em disco é deleção ainda não staged — no checkout da CI
ele nem existe; aqui só não conta. Ponteiro LFS válido é pulado
declarado (conteúdo não materializado, oid é o sha256 dele);
ponteiro malformado reprova pelo parser SSOT.

Extensão conta sem caixa: o pathspec ``*.json`` do git é
case-sensitive no Linux e ``DADOS.JSON``/``mix.Json`` com chave
duplicada/NaN escapavam do inventário e do gatilho da CI (sonda
18/12) — o filtro é por sufixo normalizado, não pelo pathspec.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "runtime"))
from json_estrito import carregar_json_estrito  # noqa: E402
from lfs_pointer import read_lfs_pointer  # noqa: E402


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


def avaliar(root: Path, caminhos: list[str]) -> tuple[list[str], int, int]:
    """(erros nomeados, conferidos, ponteiros LFS pulados)."""
    erros: list[str] = []
    conferidos = 0
    ponteiros = 0
    for rel in caminhos:
        caminho = root / rel
        if not caminho.exists() and not caminho.is_symlink():
            continue  # deleção ainda não staged; CI nem vê o arquivo
        if not caminho.is_file():
            erros.append(f"{rel}: não é arquivo legível (symlink quebrado?)")
            continue
        try:
            if read_lfs_pointer(caminho) is not None:
                ponteiros += 1
                continue
            carregar_json_estrito(caminho.read_text(encoding="utf-8"))
        except (ValueError, UnicodeDecodeError, OSError) as erro:
            erros.append(f"{rel}: {erro}")
            continue
        conferidos += 1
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
