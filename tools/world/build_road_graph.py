from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
from collections import defaultdict
from pathlib import Path

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/world
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

SCHEMA = "bay-of-all-saints/road-graph-v1"


def _numero_finito(valor: object, nome: str) -> float:
    # bool/string coagidos e NaN/Inf não são medida: float() cru aceitava
    # scale=True/"2"/NaN e gerava grafo colapsado ou JSON inválido.
    if isinstance(valor, bool) or not isinstance(valor, (int, float)) \
            or not math.isfinite(valor):
        raise ValueError(f"{nome} inválido: {valor!r}")
    return float(valor)


def _par_finito(valor: object, nome: str) -> list[float]:
    if not isinstance(valor, (list, tuple)) or len(valor) != 2:
        raise ValueError(f"{nome} inválido: {valor!r}")
    return [_numero_finito(valor[0], nome), _numero_finito(valor[1], nome)]


def transform_point(point: list[float], fit: dict) -> list[float]:
    x, y = _par_finito(point, "ponto EPSG:3857")
    scale = _numero_finito(
        fit["scale_blender_units_per_meter"], "scale_blender_units_per_meter")
    if scale <= 0:
        raise ValueError(f"scale_blender_units_per_meter inválido: {scale!r}")
    theta = math.radians(_numero_finito(
        fit["rotation_epsg3857_to_blender_deg"],
        "rotation_epsg3857_to_blender_deg"))
    tx, ty = _par_finito(fit["translation_blender"], "translation_blender")
    c, s = math.cos(theta), math.sin(theta)
    return [scale * (c * x - s * y) + tx, scale * (s * x + c * y) + ty]


def direction_for(tags: dict) -> str:
    oneway = str(tags.get("oneway") or "").strip().lower()
    if oneway in {"yes", "1", "true"}:
        return "forward"
    if oneway == "-1":
        return "reverse"
    if str(tags.get("junction") or "").lower() == "roundabout" and oneway != "no":
        return "forward"
    return "both"


def access_class(tags: dict) -> str:
    values = {str(tags.get(k) or "").lower() for k in ("access", "vehicle", "motor_vehicle", "motorcar")}
    if values & {"no", "private"}:
        return "restricted"
    return "candidate"


def build_graph(structure: dict, fit_report: dict) -> dict:
    robust = fit_report["robust_fit"]
    road_features = [f for f in structure["features"] if f.get("layer") == "roads"]
    nodes: dict[str, dict] = {}
    edges: list[dict] = []
    ways: list[dict] = []
    node_way_ids: dict[str, set[int]] = defaultdict(set)
    adjacency: dict[str, set[str]] = defaultdict(set)

    for feature in road_features:
        refs = [str(value) for value in feature.get("node_refs") or []]
        coords = feature.get("epsg3857") or []
        if len(refs) != len(coords) or len(refs) < 2:
            continue
        osm_id = int(feature["osm_id"])
        tags = dict(feature.get("tags") or {})
        direction = direction_for(tags)
        access = access_class(tags)
        way_points: list[list[float]] = []
        for ref, point in zip(refs, coords):
            epsg = _par_finito(point, "ponto EPSG:3857")
            xy = transform_point(epsg, robust)
            way_points.append(xy)
            node_way_ids[ref].add(osm_id)
            existente = nodes.get(ref)
            if existente is None:
                nodes[ref] = {"id": ref, "epsg3857": epsg, "blender_xy": xy}
            elif existente["epsg3857"] != epsg:
                # Mesmo nó OSM com duas posições: setdefault mantinha a
                # primeira no nó e a segunda na via — junção-teleporte
                # entre consumidores de nodes e de ways.
                raise ValueError(
                    f"nó OSM {ref} com coordenadas divergentes: "
                    f"{existente['epsg3857']} != {epsg}")
        for index in range(len(refs) - 1):
            a, b = refs[index], refs[index + 1]
            adjacency[a].add(b)
            adjacency[b].add(a)
            edges.append({
                "id": f"way-{osm_id}-seg-{index}",
                "osm_way_id": osm_id,
                "from": a,
                "to": b,
                "direction": direction,
                "access": access,
            })
        ways.append({
            "osm_way_id": osm_id,
            "name": tags.get("name"),
            "highway": tags.get("highway"),
            "direction": direction,
            "access": access,
            "lanes_tagged": feature.get("metrics", {}).get("lanes_tagged"),
            "width_m_tagged": feature.get("metrics", {}).get("width_m_tagged"),
            "maxspeed_raw": tags.get("maxspeed"),
            "surface": tags.get("surface"),
            "node_refs": refs,
            "blender_xy": way_points,
        })

    for ref, node in nodes.items():
        node["degree"] = len(adjacency.get(ref, set()))
        node["way_ids"] = sorted(node_way_ids.get(ref, set()))
        node["junction_candidate"] = node["degree"] >= 3 or len(node["way_ids"]) >= 2

    junction_count = sum(1 for node in nodes.values() if node["junction_candidate"])
    restricted_edges = sum(1 for edge in edges if edge["access"] == "restricted")
    one_way_edges = sum(1 for edge in edges if edge["direction"] != "both")
    return {
        "schema": SCHEMA,
        "status": "candidate",
        "fit_quality": fit_report.get("quality"),
        "fit_status": fit_report.get("status"),
        "stats": {
            "road_ways": len(ways),
            "nodes": len(nodes),
            "edges": len(edges),
            "junction_candidates": junction_count,
            "one_way_edges": one_way_edges,
            "restricted_edges": restricted_edges,
        },
        "nodes": sorted(nodes.values(), key=lambda item: int(item["id"])),
        "edges": edges,
        "ways": ways,
        "notes": [
            "O grafo representa topologia OSM, não faixas de trânsito.",
            "Direção usa oneway/junction=roundabout; ausência de tag não inventa mão única.",
            "A posição Blender usa o robust_fit atual, cuja qualidade permanece candidate.",
        ],
    }


RECEITA = ("python tools/world/build_road_graph.py --root . "
           "--structure artifacts/structural-pipeline/mvp-centro-lacerda/osm_structure.json "
           "--fit artifacts/structural-pipeline/mvp-centro-lacerda/georef_fit.json "
           "--output prototypes/threejs-water-lab/public/data/road_graph.json")
ENTRADAS_PADRAO = {
    "structure": "artifacts/structural-pipeline/mvp-centro-lacerda/osm_structure.json",
    "fit": "artifacts/structural-pipeline/mvp-centro-lacerda/georef_fit.json",
}


def _relativo(root: Path, path: Path) -> str:
    try:
        return str(path.resolve().relative_to(root.resolve()))
    except ValueError:
        raise SystemExit(f"entrada fora da raiz do repo (caminho absoluto proibido, D7): {path}")


def _entrada(root: Path, path: Path) -> dict:
    dados = path.read_bytes()
    return {"file": _relativo(root, path), "bytes": len(dados),
            "sha256": hashlib.sha256(dados).hexdigest()}


def _ler_doc_objeto(path: Path) -> dict:
    # Parser estrito SSOT: provenance/fit duplicados faziam a última
    # vencer no json.loads cru — o --check conferia a proveniência
    # duplicada que casava e ignorava a divergente, e fit scale 0
    # depois 1 gerava o grafo; NaN atravessava e raiz lista lançava
    # AttributeError opaco (sonda 18/12).
    try:
        doc = carregar_json_estrito(path.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise SystemExit(f"entrada inválida {path}: {exc}") from exc
    if not isinstance(doc, dict):
        raise SystemExit(f"entrada inválida {path}: raiz não é objeto")
    return doc


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Constrói grafo lógico de vias a partir do OSM estrutural. "
                    "Entradas relativas à raiz, com sha256 carimbado (D7).")
    parser.add_argument("--root", default=".")
    parser.add_argument("--structure", default=ENTRADAS_PADRAO["structure"])
    parser.add_argument("--fit", default=ENTRADAS_PADRAO["fit"])
    parser.add_argument("--output",
                        default="prototypes/threejs-water-lab/public/data/road_graph.json")
    parser.add_argument("--check", action="store_true",
                        help="só confere: entradas presentes e hash igual ao carimbado")
    args = parser.parse_args()
    root = Path(args.root)
    structure_path, fit_path = root / args.structure, root / args.fit
    output_path = root / args.output
    for nome, path in (("structure", structure_path), ("fit", fit_path)):
        if not path.is_file():
            esperado = None
            if output_path.is_file():
                prov = _ler_doc_objeto(output_path).get("provenance", {})
                entradas_prov = prov.get("inputs", []) \
                    if isinstance(prov, dict) else []
                esperado = next((e.get("sha256") for e in entradas_prov
                                 if isinstance(e, dict)
                                 and e.get("file") == _relativo(root, path)), None) \
                    if isinstance(entradas_prov, list) else None
            raise SystemExit(
                f"entrada ausente ({nome}): {_relativo(root, path)} "
                f"(sha256 esperado: {esperado or 'não carimbado — regenerar na máquina com artifacts/'}). "
                f"Receita: {RECEITA}")
    entradas = [_entrada(root, structure_path), _entrada(root, fit_path)]
    if args.check:
        atual = _ler_doc_objeto(output_path)
        prov = atual.get("provenance", {})
        carimbadas = prov.get("inputs", []) if isinstance(prov, dict) else None
        if carimbadas != entradas:
            raise SystemExit(f"proveniência diverge: carimbado={carimbadas} atual={entradas}")
        print("road_graph: entradas e hashes conferem"); return
    structure = _ler_doc_objeto(structure_path)
    fit_report = _ler_doc_objeto(fit_path)
    graph = build_graph(structure, fit_report)
    graph["provenance"] = {"generator": "tools/world/build_road_graph.py",
                           "receita": RECEITA, "inputs": entradas}
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(graph, ensure_ascii=False, indent=2, allow_nan=False),
        encoding="utf-8")
    print(json.dumps(graph["stats"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
