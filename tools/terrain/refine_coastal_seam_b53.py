#!/usr/bin/env python3
"""Refina a costura da superfície integrada B52 em hard-boundary B53."""
import json
import math
import os
import sys
from pathlib import Path

import numpy as np

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/terrain
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
BOUNDARY_X = -284.0
BLEND_WEST_X = -324.0
OFFICIAL_GROUND_Y_MIN = -280.0
STEP_M = 2.0
COORD_MAX_M = 50_000.0


def _numero(valor):
    return (isinstance(valor, (int, float))
            and not isinstance(valor, bool)
            and math.isfinite(valor))


def ler_controles(path):
    """Controles da costura pelo parser estrito SSOT.

    Com ``json.loads`` cru + ``float()``, ``"z":1,"z":99`` fazia a
    última vencer, ``z:NaN`` envenenava a hard-boundary, texto/bool
    era coagido para coordenada e controle duplicado no mesmo
    ``(x, y)`` sobrescrevia o anterior em silêncio (sonda 18/12).
    """
    try:
        doc = carregar_json_estrito(Path(path).read_text(encoding="utf8"))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise SystemExit(f"controles da costura inválidos {path}: {exc}") \
            from exc
    if not isinstance(doc, dict):
        raise SystemExit(
            f"controles da costura inválidos {path}: raiz não é objeto")
    rows = doc.get("rows")
    if not isinstance(rows, list) or not rows:
        raise SystemExit(
            "controles da costura inválidos: rows não é lista não-vazia")
    ctrl = {}
    for row in rows:
        if not isinstance(row, dict) or not all(
                _numero(row.get(campo))
                and abs(row[campo]) <= COORD_MAX_M
                for campo in ("x", "y", "z")):
            raise SystemExit(
                f"controle da costura inválido: {row!r}")
        chave = (float(row["x"]), float(row["y"]))
        if chave in ctrl:
            raise SystemExit(
                f"controle da costura duplicado em {chave}: {row!r}")
        ctrl[chave] = float(row["z"])
    return ctrl


def validar_grade(d):
    """Arrays da superfície B52 na forma que o refinamento consome.

    Grade com shape divergente, passo diferente de 2 m ou altura
    não-finita dentro da máscara crashava opaco ou saía no meta
    como ``NaN`` literal, JSON que o runtime rejeita.
    """
    nomes = ("gx", "gy", "H", "mask", "surface", "underwater", "waymap")
    faltando = [nome for nome in nomes if nome not in d]
    if faltando:
        raise SystemExit(
            f"superfície B52 inválida: arrays ausentes {faltando}")
    gx, gy = d["gx"], d["gy"]
    for nome, eixo in (("gx", gx), ("gy", gy)):
        if (eixo.ndim != 1 or len(eixo) < 2
                or not np.issubdtype(eixo.dtype, np.number)
                or np.issubdtype(eixo.dtype, np.complexfloating)
                or not np.isfinite(eixo).all()
                or not np.allclose(np.diff(eixo), STEP_M,
                                   rtol=0, atol=1e-9)):
            raise SystemExit(
                f"superfície B52 inválida: {nome} não é eixo de "
                f"{STEP_M} m finito e crescente")
    if BOUNDARY_X not in gx:
        raise SystemExit(
            f"superfície B52 inválida: boundary_x {BOUNDARY_X} "
            "fora da grade gx")
    ny, nx = len(gy), len(gx)
    formas = {"H": (ny, nx), "mask": (ny, nx),
              "surface": (ny - 1, nx - 1),
              "underwater": (ny - 1, nx - 1), "waymap": (ny, nx)}
    for nome, forma in formas.items():
        if d[nome].shape != forma:
            raise SystemExit(
                f"superfície B52 inválida: {nome} com shape "
                f"{d[nome].shape}, esperado {forma}")
    H, mask = d["H"], d["mask"]
    if (not np.issubdtype(H.dtype, np.floating)
            or mask.dtype != np.bool_):
        raise SystemExit(
            "superfície B52 inválida: H não é float ou mask não é bool")
    for nome in ("surface", "underwater", "waymap"):
        if not np.issubdtype(d[nome].dtype, np.integer):
            raise SystemExit(
                f"superfície B52 inválida: {nome} não é inteiro")
    if not np.isfinite(H[mask]).all():
        raise SystemExit(
            "superfície B52 inválida: altura não-finita dentro da máscara")
    return (gx.copy(), gy.copy(), H.copy(), mask.copy(),
            d["surface"].copy(), d["underwater"].copy(),
            d["waymap"].copy())


def refinar(gx, gy, H, mask, surface, under, waymap, ctrl):
    boundary_x = BOUNDARY_X
    blend_west_x = BLEND_WEST_X
    ib = int(round((boundary_x - gx[0]) / STEP_M))
    applied = 0
    before = []
    for j, y in enumerate(gy):
        if y < OFFICIAL_GROUND_Y_MIN:
            continue
        target = ctrl.get((boundary_x, float(y)))
        if target is None or not np.isfinite(H[j, ib]):
            continue
        delta = target - float(H[j, ib])
        before.append(abs(delta))
        for i, x in enumerate(gx):
            if x < blend_west_x or x > boundary_x or not mask[j, i]:
                continue
            t = (x - blend_west_x) / (boundary_x - blend_west_x)
            t = max(0.0, min(1.0, float(t)))
            w = t * t * (3 - 2 * t)
            H[j, i] += delta * w
        H[j, ib] = target
        applied += 1

    # Onde o terreno oficial existe, a expansão termina na hard-boundary.
    for j, y in enumerate(gy):
        if y < OFFICIAL_GROUND_Y_MIN:
            continue
        for i, x in enumerate(gx):
            if x > boundary_x:
                mask[j, i] = False
                H[j, i] = np.nan
                waymap[j, i] = 0

    # zera classificações de células que ficaram fora.
    for j in range(surface.shape[0]):
        for i in range(surface.shape[1]):
            valid = (mask[j, i] and mask[j, i + 1]
                     and mask[j + 1, i] and mask[j + 1, i + 1])
            if not valid:
                surface[j, i] = 0
                under[j, i] = 0

    after = []
    for j, y in enumerate(gy):
        target = ctrl.get((boundary_x, float(y)))
        if target is not None and mask[j, ib] and np.isfinite(H[j, ib]):
            after.append(abs(float(H[j, ib]) - target))

    meta = {
        "schema": "boas/coastal-seam-b53-v1",
        "source": "artifacts/waterfront/coastal_integrated_surface_b52.npz",
        "boundary_x": boundary_x,
        "official_ground_y_min": OFFICIAL_GROUND_Y_MIN,
        "blend_west_x": blend_west_x,
        "blend_distance_m": boundary_x - blend_west_x,
        "hard_controls_applied": applied,
        "max_boundary_error_before_m": max(before, default=None),
        "median_boundary_error_before_m":
            float(np.median(before)) if before else None,
        "max_boundary_error_after_m": max(after, default=None),
        "remaining_mask_points": int(mask.sum()),
        "policy": "existing official terrain owns x>-284 for y>=-280; "
                  "expansion owns the remainder; hard boundary values "
                  "come from Blender terrain controls",
    }
    return meta


def main(root=ROOT):
    root = Path(root)
    base = root / "artifacts/waterfront"
    ctrl = ler_controles(base / "coastal_seam_controls_b52.json")
    entrada = base / "coastal_integrated_surface_b52.npz"
    try:
        with np.load(entrada) as d:
            grade = validar_grade(d)
    except SystemExit:
        raise
    except (OSError, ValueError, KeyError) as exc:
        raise SystemExit(f"superfície B52 ilegível {entrada}: {exc}") \
            from exc
    gx, gy, H, mask, surface, under, waymap = grade
    meta = refinar(gx, gy, H, mask, surface, under, waymap, ctrl)
    # Serializa antes de escrever: meta não-finito reprova sem
    # gravar artefato parcial.
    texto = json.dumps(meta, ensure_ascii=False, indent=2,
                       allow_nan=False) + "\n"
    base.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(
        base / "coastal_integrated_surface_b53.npz",
        gx=gx, gy=gy, H=H, mask=mask, surface=surface,
        underwater=under, waymap=waymap)
    (base / "coastal_integrated_surface_b53.json").write_text(
        texto, encoding="utf8")
    print(json.dumps(meta, ensure_ascii=False, allow_nan=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
