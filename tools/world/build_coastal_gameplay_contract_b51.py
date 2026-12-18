#!/usr/bin/env python3
"""Constrói contrato auditável de gameplay para a expansão costeira B51."""
import json
import math
import os
import sys
from pathlib import Path

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/world
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

BBOX = {"min_x": -560.0, "max_x": -270.0, "min_y": -510.0, "max_y": 10.0}
COORD_MAX_M = 50_000.0


def ler_doc_objeto(path):
    """Documento de entrada pelo parser estrito SSOT.

    Com ``json.loads`` cru, ``"residential":5,"residential":99`` nas
    larguras de produção fazia a última vencer em silêncio e coordenada
    ``NaN`` na referência estrutural saía literal no contrato gerado,
    JSON que o ``JSON.parse`` do runtime rejeita (sonda 18/12).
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


def _larguras(prod):
    runtime = prod.get("runtime")
    widths = (runtime.get("road_widths_gameplay_m")
              if isinstance(runtime, dict) else None)
    if not isinstance(widths, dict) or "default" not in widths:
        raise SystemExit(
            "production.json inválido: "
            "runtime.road_widths_gameplay_m sem default")
    for kind, valor in widths.items():
        if not _numero(valor) or valor <= 0:
            raise SystemExit(
                "production.json inválido: largura de gameplay "
                f"{kind!r} não é número finito positivo: {valor!r}")
    return widths


def _vias(struct):
    ways = []
    pilha = [struct]
    while pilha:
        x = pilha.pop()
        if isinstance(x, dict):
            tags = x.get("tags")
            if isinstance(tags, dict) and tags.get("highway") \
                    and x.get("blender_xy"):
                ways.append(x)
            pilha.extend(reversed(list(x.values())))
        elif isinstance(x, list):
            pilha.extend(reversed(x))
    return ways


def _linha(w, widths):
    tags = w["tags"]
    kind = tags["highway"]
    osm_id = w.get("osm_id")
    if not isinstance(kind, str) or not kind:
        raise SystemExit(
            f"referência estrutural inválida: highway não é texto: {kind!r}")
    if not isinstance(osm_id, int) or isinstance(osm_id, bool) \
            or osm_id <= 0:
        raise SystemExit(
            "referência estrutural inválida: osm_id não é inteiro "
            f"positivo: {osm_id!r}")
    pts = w["blender_xy"]
    if not isinstance(pts, list) or not pts:
        raise SystemExit(
            "referência estrutural inválida: blender_xy da via "
            f"{osm_id} não é lista não-vazia")
    pontos = []
    for p in pts:
        if not isinstance(p, list) or len(p) != 2 \
                or not all(_numero(c) and abs(c) <= COORD_MAX_M for c in p):
            raise SystemExit(
                "referência estrutural inválida: ponto blender_xy da "
                f"via {osm_id} não é [x, y] finito: {p!r}")
        pontos.append([float(p[0]), float(p[1])])
    if not any(BBOX["min_x"] <= x <= BBOX["max_x"]
               and BBOX["min_y"] <= y <= BBOX["max_y"] for x, y in pontos):
        return None
    for campo in ("name", "width", "lanes", "oneway", "access", "surface"):
        valor = tags.get(campo)
        if valor is not None and not isinstance(valor, str):
            raise SystemExit(
                "referência estrutural inválida: tag "
                f"{campo} da via {osm_id} não é texto: {valor!r}")
    if kind == "footway":
        gp_width = 2.2
        basis = "aleph_historical_gameplay_footway_2.2m"
    else:
        gp_width = float(widths.get(kind, widths["default"]))
        basis = ("production.runtime.road_widths_gameplay_m."
                 f"{kind if kind in widths else 'default'}")
    return {
        "osm_way_id": osm_id,
        "name": tags.get("name") or "",
        "highway": kind,
        "source_width_m": tags.get("width"),
        "lanes": tags.get("lanes"),
        "oneway": tags.get("oneway"),
        "access": tags.get("access"),
        "surface": tags.get("surface"),
        "blender_xy": pontos,
        "gameplay_width_m": gp_width,
        "gameplay_width_basis": basis,
        "gameplay_width_status": (
            "ADAPT_GAMEPLAY_NOT_SURVEYED" if not tags.get("width")
            else "SOURCE_TAG_PRESENT_REVIEW_REQUIRED"),
        "role": "walkable" if kind == "footway" else "road_driveable",
    }


def construir_contrato(prod, struct):
    widths = _larguras(prod)
    rows = []
    vistos = set()
    for w in _vias(struct):
        linha = _linha(w, widths)
        if linha is None:
            continue
        if linha["osm_way_id"] in vistos:
            raise SystemExit(
                "referência estrutural inválida: osm_id duplicado no "
                f"contrato: {linha['osm_way_id']}")
        vistos.add(linha["osm_way_id"])
        rows.append(linha)
    rows.sort(key=lambda r: r["osm_way_id"])
    return {
        "schema": "boas/coastal-gameplay-contract-b51-v1",
        "area_id": "mvp-centro-lacerda",
        "bbox_blender": dict(BBOX),
        "source": {
            "aleph_capture": "data/aleph/aleph-20260924T205631Z-aqqo7pkx",
            "osm_source": "Aleph map.osm -> structural_reference.json",
            "terrain_source": (
                "Aleph terrain.tif/terrain_samples -> "
                "B48/B49 relative DEM expansion"),
            "georef_fit": (
                "artifacts/structural-pipeline/mvp-centro-lacerda/"
                "georef_fit.json"),
        },
        "terrain": {
            "visual_objects": [
                "EXPANSAO B49 | terra emersa costeira | candidata",
                "EXPANSAO B49 | faixa de transicao costeira | candidata",
                "EXPANSAO B49 | fundo submerso DEM relativo | candidato",
            ],
            "gameplay_required": True,
            "collision_required": True,
            "underwater_collision_required": True,
            "runtime_approved": False,
        },
        "roads": rows,
        "policy": {
            "all_generated_terrain_is_gameplay_surface": True,
            "render_and_collision_share_same_elevation_source": True,
            "road_centerlines_are_osm_authoritative": True,
            "gameplay_widths_do_not_claim_surveyed_real_width": True,
            "do_not_resize_existing_source_geometry": True,
            "restricted_service_roads_remain_restricted": True,
        },
    }


def main(root=None):
    root = Path(root) if root is not None \
        else Path(__file__).resolve().parents[2]
    prod = ler_doc_objeto(
        root / "world/areas/mvp-centro-lacerda/production.json")
    struct = ler_doc_objeto(
        root / "artifacts/structural-pipeline/mvp-centro-lacerda"
        "/structural_reference.json")
    out = construir_contrato(prod, struct)
    # Serializa antes de escrever: não-finito reprova sem gravar parcial.
    texto = json.dumps(out, ensure_ascii=False, indent=2,
                       allow_nan=False) + "\n"
    p = root / "world/areas/mvp-centro-lacerda/coastal-gameplay-b51.json"
    p.write_text(texto, encoding="utf8")
    rows = out["roads"]
    print(json.dumps(
        {"roads": len(rows), "ids": [r["osm_way_id"] for r in rows],
         "roles": {x: sum(r["role"] == x for r in rows)
                   for x in {"road_driveable", "walkable"}},
         "output": str(p)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
