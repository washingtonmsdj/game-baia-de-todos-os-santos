from __future__ import annotations

import argparse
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

CROSSING_MAX_DISTANCE_M = 2.5
SCHEMA = "bay-of-all-saints/r30a12-nav-links-v1"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build reviewed pedestrian nav links from R30A.11 evidence")
    parser.add_argument("--graph", required=True, help="R30A.11 pedestrian_graph.json")
    parser.add_argument("--scene", required=True, help="R30A.11 pedestrian_nav_scene.json")
    parser.add_argument("--output", required=True)
    parser.add_argument("--crossing-max-distance", type=float, default=CROSSING_MAX_DISTANCE_M)
    return parser.parse_args()


def _numero_finito(valor: object) -> float | None:
    # bool é subclasse de int: True não é distância medida de 1 m.
    if isinstance(valor, bool) or not isinstance(valor, (int, float)):
        return None
    numero = float(valor)
    return numero if math.isfinite(numero) else None


def _limite_valido(max_distance: float) -> float:
    limite = _numero_finito(max_distance)
    if limite is None or limite < 0:
        raise ValueError(f"crossing-max-distance inválido: {max_distance!r}")
    return limite


def crossing_link(anchor: dict, nodes: dict[str, dict], max_distance: float) -> dict:
    limite = _limite_valido(max_distance)
    crossing_id = str(anchor.get("osm_node_id") or "")
    nearest_id = str(anchor.get("nearest_nav_node_id") or "")
    # Distância ausente/ilegível é evidência faltante, não 0 m: o produtor
    # (r30a11) grava -1 como sentinela de "sem distância". Só número
    # finito >= 0 prova o deslocamento; o resto bloqueia o link.
    medida = _numero_finito(anchor.get("nearest_nav_node_distance_m"))
    distance = medida if medida is not None and medida >= 0 else None
    exact_id = bool(crossing_id) and crossing_id == nearest_id and crossing_id in nodes
    within_threshold = distance is not None and distance <= limite
    approved = exact_id and within_threshold
    return {
        "source_object": anchor.get("source_object"),
        "osm_node_id": crossing_id,
        "nav_node_id": nearest_id,
        "distance_m": distance,
        "exact_osm_node_match": exact_id,
        "within_distance_threshold": within_threshold,
        "status": "reviewed_candidate" if approved else "blocked",
        "evidence": "exact_osm_node_id" if exact_id else "insufficient",
    }


def step_endpoint_anchors(graph: dict, nodes: dict[str, dict]) -> list[dict]:
    anchors: list[dict] = []
    for way in graph.get("ways", []):
        if way.get("kind") != "steps":
            continue
        refs = [str(value) for value in way.get("node_refs", [])]
        if len(refs) < 2:
            continue
        for endpoint_role, node_id in (("start", refs[0]), ("end", refs[-1])):
            node = nodes.get(node_id)
            if not node:
                anchors.append({
                    "osm_way_id": way.get("osm_way_id"),
                    "name": way.get("name"),
                    "endpoint_role": endpoint_role,
                    "osm_node_id": node_id,
                    "status": "blocked_missing_node",
                })
                continue
            anchors.append({
                "osm_way_id": way.get("osm_way_id"),
                "name": way.get("name"),
                "endpoint_role": endpoint_role,
                "osm_node_id": node_id,
                "blender_xy": node.get("blender_xy"),
                "incline": way.get("incline"),
                "access": way.get("access"),
                "status": "candidate",
            })
    return anchors


def build_contract(graph: dict, scene: dict, max_distance: float = CROSSING_MAX_DISTANCE_M) -> dict:
    max_distance = _limite_valido(max_distance)
    nodes = {str(node["id"]): node for node in graph.get("nodes", [])}
    crossings = [crossing_link(anchor, nodes, max_distance) for anchor in scene.get("crossing_anchors", [])]
    steps = step_endpoint_anchors(graph, nodes)
    approved_crossings = sum(link["status"] == "reviewed_candidate" for link in crossings)
    blocked_crossings = len(crossings) - approved_crossings
    candidate_steps = sum(anchor["status"] == "candidate" for anchor in steps)
    return {
        "schema": SCHEMA,
        "revision": "R30A.12",
        "fit_quality": graph.get("fit_quality"),
        "crossing_max_distance_m": max_distance,
        "stats": {
            "crossing_links": len(crossings),
            "approved_crossing_links": approved_crossings,
            "blocked_crossing_links": blocked_crossings,
            "step_endpoint_anchors": len(steps),
            "candidate_step_endpoint_anchors": candidate_steps,
        },
        "crossing_links": crossings,
        "step_endpoint_anchors": steps,
        "notes": [
            "Crossing links require exact OSM node ID evidence and a bounded visual offset.",
            "Step endpoints preserve OSM way endpoints; start/end are not interpreted as top/bottom without vertical evidence.",
            "This contract is engine-agnostic and does not create a navmesh.",
        ],
    }


def _ler_doc_objeto(path: Path) -> dict:
    # Parser estrito SSOT: distância duplicada (99 depois 0,1) fazia a
    # última vencer no json.loads cru e aprovava travessia longe como
    # reviewed_candidate; NaN atravessava e raiz lista lançava
    # AttributeError opaco (sonda 18/12).
    try:
        doc = carregar_json_estrito(path.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise SystemExit(f"entrada inválida {path}: {exc}") from exc
    if not isinstance(doc, dict):
        raise SystemExit(f"entrada inválida {path}: raiz não é objeto")
    return doc


def _fonte_relativa(path: Path) -> str:
    # Caminho absoluto da máquina de autoria não entra em artefato
    # versionado (anti-gambiarra do AGENTS.md): dentro do repo vai o
    # caminho relativo; fora, só o nome.
    try:
        return path.resolve().relative_to(
            Path(__file__).resolve().parents[2]).as_posix()
    except ValueError:
        return path.name


def main() -> None:
    args = parse_args()
    graph_path = Path(args.graph)
    scene_path = Path(args.scene)
    output_path = Path(args.output)
    graph = _ler_doc_objeto(graph_path)
    scene = _ler_doc_objeto(scene_path)
    contract = build_contract(graph, scene, args.crossing_max_distance)
    contract["sources"] = {
        "graph": _fonte_relativa(graph_path),
        "scene": _fonte_relativa(scene_path),
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(contract, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    print(json.dumps(contract["stats"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
