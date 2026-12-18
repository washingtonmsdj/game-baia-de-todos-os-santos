#!/usr/bin/env python3
"""Roda o unittest discover conferindo que teste de verdade rodou.

O passo direto `python -P -m unittest discover ... -v` nos
workflows aprovava só pelo exit code: suíte inteira pulada sai 0
(`OK (skipped=N)`, sonda 18/12) e discover sem teste sai 0 no
Python 3.11 da CI (`Ran 0 tests ... OK`; o exit 5 é do 3.12+).
Gate verde sem assert nenhum — a mesma régua já fechada na etapa
Python do check:all (`vereditoEtapaPython` em run-tests-core.mjs),
aqui espelhada para os workflows sem Node: só aprova com o
sumário real do unittest (último `Ran N`, N >= 1, veredito `OK`
depois dele e nem todos pulados). Saída do unittest é ecoada
inteira; exit do unittest diferente de 0 é preservado.
"""
from __future__ import annotations

import re
import subprocess
import sys

SUMARIO = re.compile(r"^Ran (\d+) tests? in [0-9]+(?:\.[0-9]+)?s\r?$", re.M)
VEREDITO = re.compile(r"^OK(?: \(([^)]*)\))?\r?$", re.M)
PULADOS = re.compile(r"\bskipped=(\d+)\b")


def veredito(codigo: int, saida: str) -> tuple[bool, str]:
    """(ok, motivo) — espelho de vereditoEtapaPython (run-tests-core)."""
    if codigo != 0:
        return False, f"unittest saiu {codigo}"
    sumarios = list(SUMARIO.finditer(saida))
    if not sumarios:
        return False, (
            'exit 0 sem sumário "Ran N tests" do unittest '
            "(mudo não prova teste nenhum)"
        )
    ultimo = sumarios[-1]
    rodados = int(ultimo.group(1))
    if rodados < 1:
        return False, (
            f"unittest rodou {rodados} teste(s): nenhum assert provado"
        )
    veredito_ok = VEREDITO.search(saida, ultimo.start())
    if veredito_ok is None:
        return False, "sem veredito OK do unittest depois do sumário"
    pulados_match = PULADOS.search(veredito_ok.group(1) or "")
    pulados = int(pulados_match.group(1)) if pulados_match else 0
    if pulados >= rodados:
        return False, (
            f"todos os {rodados} teste(s) Python pulados: "
            "nenhum assert provado"
        )
    return True, f"{rodados} teste(s) rodado(s), {pulados} pulado(s)"


def main(argv: list[str]) -> int:
    comando = [sys.executable, "-P", "-m", "unittest", "discover",
               *argv, "-v"]
    processo = subprocess.run(
        comando, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, errors="replace", check=False,
    )
    sys.stdout.write(processo.stdout)
    ok, motivo = veredito(processo.returncode, processo.stdout)
    if not ok:
        print(f"::error::gate Python reprovado: {motivo}",
              file=sys.stderr)
        return processo.returncode or 1
    print(f"gate Python conferido: {motivo}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
