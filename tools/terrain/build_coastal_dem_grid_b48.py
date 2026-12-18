#!/usr/bin/env python3
"""Gera grade DEM local para expansão costeira B48 sem autorizar Z absoluto."""
import hashlib
import json
import math
import os
import sys
from pathlib import Path

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/terrain
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SHORELINE_OSM_WAY_ID = 354138561
SPACING_M = 10.0
COORD_MAX_M = 50_000.0
DEM_PADRAO = "data/aleph/aleph-20260924T205631Z-aqqo7pkx/terrain.tif"


def ler_doc_objeto(path):
    """Documento de entrada pelo parser estrito SSOT.

    Com ``json.loads`` cru, ``"scale_...":1,"scale_...":99`` no fit
    fazia a última vencer em silêncio e ponto ``NaN``/``true`` da
    shoreline era coagido por ``float()`` e saía literal na grade
    gerada, JSON que o ``JSON.parse`` do runtime rejeita (sonda
    18/12). A validação também rodava depois do import do rasterio,
    então entrada inválida nem reprovava nomeada sem a dependência.
    """
    try:
        doc = carregar_json_estrito(path.read_text(encoding="utf8"))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise SystemExit(f"documento inválido {path}: {exc}") from exc
    if not isinstance(doc, dict):
        raise SystemExit(f"documento inválido {path}: raiz não é objeto")
    return doc


def _numero(valor):
    return (isinstance(valor, (int, float))
            and not isinstance(valor, bool)
            and math.isfinite(valor))


def _ponto(valor, rotulo):
    if not isinstance(valor, list) or len(valor) != 2 or not all(
            _numero(c) and abs(c) <= COORD_MAX_M for c in valor):
        raise SystemExit(
            f"{rotulo} não é [x, y] finito: {valor!r}")
    return [float(valor[0]), float(valor[1])]


def validar_fit(doc):
    fit = doc.get("robust_fit")
    if not isinstance(fit, dict):
        raise SystemExit("georef_fit.json inválido: robust_fit ausente")
    escala = fit.get("scale_blender_units_per_meter")
    if not _numero(escala) or escala <= 0:
        raise SystemExit(
            "georef_fit.json inválido: "
            f"scale_blender_units_per_meter não é finito positivo: "
            f"{escala!r}")
    rotacao = fit.get("rotation_epsg3857_to_blender_deg")
    if not _numero(rotacao):
        raise SystemExit(
            "georef_fit.json inválido: "
            f"rotation_epsg3857_to_blender_deg não é finito: {rotacao!r}")
    translacao = _ponto(fit.get("translation_blender"),
                         "georef_fit.json inválido: translation_blender")
    return {
        "scale_blender_units_per_meter": float(escala),
        "rotation_epsg3857_to_blender_deg": float(rotacao),
        "translation_blender": translacao,
    }


def extrair_shore(struct):
    pilha = [struct]
    coast = None
    while pilha:
        x = pilha.pop()
        if isinstance(x, dict):
            if x.get("osm_id") == SHORELINE_OSM_WAY_ID:
                coast = x
                break
            pilha.extend(reversed(list(x.values())))
        elif isinstance(x, list):
            pilha.extend(reversed(x))
    if coast is None:
        raise SystemExit(
            "structural_reference.json inválido: shoreline "
            f"osm_id {SHORELINE_OSM_WAY_ID} não encontrada")
    pts = coast.get("blender_xy")
    if not isinstance(pts, list) or len(pts) < 2:
        raise SystemExit(
            "structural_reference.json inválido: blender_xy da "
            "shoreline não é lista com ao menos 2 pontos")
    return [_ponto(p, "structural_reference.json inválido: "
                       "ponto blender_xy da shoreline")
            for p in pts[:48]]


def construir_grade(fit, shore, dem_sha256, amostrar):
    """Grade candidata; ``amostrar(ex, ey)`` devolve z ou None."""
    s = fit["scale_blender_units_per_meter"]
    ang = math.radians(fit["rotation_epsg3857_to_blender_deg"])
    tx, ty = fit["translation_blender"]
    c = math.cos(ang)
    sn = math.sin(ang)
    poly = shore + [[-260.0, -520.0], [-260.0, 20.0], shore[0]]

    def inside(px, py):
        hit = False
        for i in range(len(poly) - 1):
            x1, y1 = poly[i]
            x2, y2 = poly[i + 1]
            if ((y1 > py) != (y2 > py)) and \
                    px < (x2 - x1) * (py - y1) / (y2 - y1 + 1e-20) + x1:
                hit = not hit
        return hit

    rows = []
    for iy in range(int(round((10 - (-510)) / SPACING_M)) + 1):
        y = -510 + iy * SPACING_M
        for ix in range(int(round((-270 - (-560)) / SPACING_M)) + 1):
            x = -560 + ix * SPACING_M
            if not inside(x, y):
                continue
            ex = (c * (x - tx) + sn * (y - ty)) / s
            ey = (-sn * (x - tx) + c * (y - ty)) / s
            val = amostrar(ex, ey)
            if val is None:
                continue
            if not _numero(val):
                raise SystemExit(
                    f"amostra DEM inválida em ({ex}, {ey}): {val!r}")
            rows.append({"ix": ix, "iy": iy, "xy": [x, y],
                         "dem_z": float(val)})
    if not rows:
        raise SystemExit(
            "grade DEM vazia: nenhuma amostra válida dentro do "
            "polígono costeiro")
    return {
        "schema": "boas/coastal-dem-grid-b48-v1",
        "spacing_m": SPACING_M,
        "shoreline_osm_way_id": SHORELINE_OSM_WAY_ID,
        "shoreline_points": shore,
        "land_closure_x": -260.0,
        "grid_points": rows,
        # Hash do arquivo realmente amostrado: com BOAS_DEM_PATH
        # apontando para outro DEM, o carimbo fixo antigo declarava
        # a proveniência do DEM anterior (sonda 18/12).
        "dem_sha256": dem_sha256,
        "horizontal_fit": fit,
        "absolute_vertical_authorized": False,
        "notes": [
            "DEM usado somente como forma relativa candidata; "
            "Z absoluto continua não aprovado.",
            "Polígono terrestre local fecha pelo lado leste; "
            "mar não deve receber terreno.",
        ],
    }


def _amostrador_rasterio(dem):
    import rasterio  # dependência pesada só depois de validar

    ds = rasterio.open(dem)
    nodata = ds.nodata

    def amostrar(ex, ey):
        val = float(next(ds.sample([(ex, ey)]))[0])
        if not math.isfinite(val):
            return None
        if nodata is not None and val == nodata:
            return None
        return val

    return ds, amostrar


def main(root=ROOT, dem=None, amostrar=None):
    root = Path(root)
    base = root / "artifacts/structural-pipeline/mvp-centro-lacerda"
    fit = validar_fit(ler_doc_objeto(base / "georef_fit.json"))
    shore = extrair_shore(
        ler_doc_objeto(base / "structural_reference.json"))
    if dem is None:
        dem = Path(os.environ.get("BOAS_DEM_PATH", DEM_PADRAO))
    dem = Path(dem)
    try:
        with dem.open("rb") as stream:
            dem_sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
    except OSError as exc:
        raise SystemExit(f"DEM ilegível {dem}: {exc}") from exc
    fechar = None
    if amostrar is None:
        fechar, amostrar = _amostrador_rasterio(dem)
    try:
        out = construir_grade(fit, shore, dem_sha256, amostrar)
    finally:
        if fechar is not None:
            fechar.close()
    texto = json.dumps(out, ensure_ascii=False, indent=2,
                       allow_nan=False) + "\n"
    p = root / "artifacts/waterfront/coastal_dem_grid_b48.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(texto, encoding="utf8")
    rows = out["grid_points"]
    print(json.dumps(
        {"points": len(rows),
         "dem_min": min(r["dem_z"] for r in rows),
         "dem_max": max(r["dem_z"] for r in rows),
         "output": str(p)},
        ensure_ascii=False, allow_nan=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
