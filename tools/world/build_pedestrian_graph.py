from __future__ import annotations

import argparse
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

SCHEMA = "bay-of-all-saints/pedestrian-graph-v1"
LAYERS = {"pedestrian", "steps"}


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
    return [
        scale * (c * x - s * y) + tx,
        scale * (s * x + c * y) + ty,
    ]


def traversal_for(tags: dict) -> str:
    value = str(tags.get("oneway:foot") or "").strip().lower()
    if value in {"yes", "1", "true"}:
        return "forward"
    if value == "-1":
        return "reverse"
    return "both"


def access_for(tags: dict) -> str:
    foot = str(tags.get("foot") or "").strip().lower()
    access = str(tags.get("access") or "").strip().lower()
    if foot in {"no", "private"} or access in {"no", "private"}:
        return "restricted"
    return "candidate"


def build_graph(structure: dict, fit_report: dict) -> dict:
    robust = fit_report["robust_fit"]
    features = [
        feature for feature in structure["features"]
        if feature.get("layer") in LAYERS
    ]
    nodes: dict[str, dict] = {}
    node_way_ids: dict[str, set[int]] = defaultdict(set)
    adjacency: dict[str, set[str]] = defaultdict(set)
    edges: list[dict] = []
    ways: list[dict] = []

    for feature in features:
        refs = [str(value) for value in feature.get("node_refs") or []]
        coords = feature.get("epsg3857") or []
        if len(refs) != len(coords) or len(refs) < 2:
            continue
        layer = str(feature["layer"])
        osm_id = int(feature["osm_id"])
        tags = dict(feature.get("tags") or {})
        traversal = traversal_for(tags)
        access = access_for(tags)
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
                "kind": "steps" if layer == "steps" else "pedestrian",
                "traversal": traversal,
                "access": access,
            })
        ways.append({
            "osm_way_id": osm_id,
            "kind": "steps" if layer == "steps" else "pedestrian",
            "name": tags.get("name"),
            "highway": tags.get("highway"),
            "traversal": traversal,
            "access": access,
            "surface": tags.get("surface"),
            "incline": tags.get("incline"),
            "node_refs": refs,
            "blender_xy": way_points,
        })
    for ref, node in nodes.items():
        node["degree"] = len(adjacency.get(ref, set()))
        node["way_ids"] = sorted(node_way_ids.get(ref, set()))
        node["junction_candidate"] = (
            node["degree"] >= 3 or len(node["way_ids"]) >= 2
        )

    stats = {
        "pedestrian_ways": sum(1 for way in ways if way["kind"] == "pedestrian"),
        "step_ways": sum(1 for way in ways if way["kind"] == "steps"),
        "nodes": len(nodes),
        "edges": len(edges),
        "junction_candidates": sum(
            1 for node in nodes.values() if node["junction_candidate"]
        ),
        "restricted_edges": sum(
            1 for edge in edges if edge["access"] == "restricted"
        ),
        "directed_edges": sum(
            1 for edge in edges if edge["traversal"] != "both"
        ),
    }
    return {
        "schema": SCHEMA,
        "status": "candidate",
        "fit_quality": fit_report.get("quality"),
        "fit_status": fit_report.get("status"),
        "stats": stats,
        "nodes": sorted(nodes.values(), key=lambda item: int(item["id"])),
        "edges": edges,
        "ways": ways,
        "notes": [
            "Grafo representa hints pedonais, não navmesh final.",
            "Travessia só é direcional com oneway:foot explícito.",
            "Escadas permanecem tipo separado para regras futuras de locomoção.",
            "Fit XY permanece candidate e deve ser tratado como referência de produção.",
        ],
    }



def inspect_candidate_route(graph: dict, start_xy, target_xy, *,
                            max_snap_distance_m: float = 2.5,
                            allow_steps: bool = False) -> dict:
    """Dijkstra restrito às arestas OSM, sem fabricar ligação entre nós ou entrada.

    Retorna caminho sobre grafo *candidato*, não navmesh nem autorização de
    movimento. Distância da origem e do alvo aos nós fica explícita; o
    comprimento da rota não inclui saltos virtuais de snapping.
    """
    import heapq

    def point(value, label):
        if not isinstance(value, (list, tuple)) or len(value) != 2:
            raise ValueError(f"{label}: XY deve ter duas coordenadas")
        if any(isinstance(x, bool) or not isinstance(x, (int, float))
               or not math.isfinite(x) for x in value):
            raise ValueError(f"{label}: XY deve ser finito")
        return [float(x) for x in value]

    source = point(start_xy, "origem")
    destination = point(target_xy, "destino")
    limit = max_snap_distance_m
    if isinstance(limit, bool) or not isinstance(limit, (float, int)) or not math.isfinite(limit) or limit <= 0:
        raise ValueError("Limite de proximidade inválido")
    if graph.get("schema") != SCHEMA:
        raise ValueError("Grafo pedonal de versão desconhecida")
    entries = graph.get("nodes")
    if not isinstance(entries, list) or not entries:
        raise ValueError("Grafo sem nós")
    nodes = {}
    for row in entries:
        if not isinstance(row, dict):
            raise ValueError("Nó OSM malformado")
        node_id = str(row.get("id", ""))
        if not node_id or node_id in nodes:
            raise ValueError("Nó OSM duplicado ou sem ID")
        nodes[node_id] = point(row.get("blender_xy"), "nó " + node_id)

    def nearest(xy):
        return min(((math.dist(xy, value), node_id) for node_id, value in nodes.items()),
                   key=lambda item: (item[0], item[1]))

    start_gap, start_id = nearest(source)
    target_gap, target_id = nearest(destination)
    adjacency = defaultdict(list)
    for edge in graph.get("edges", []):
        if not isinstance(edge, dict):
            raise ValueError("Aresta OSM inválida")
        a, b = str(edge.get("from", "")), str(edge.get("to", ""))
        if a not in nodes or b not in nodes:
            raise ValueError("Aresta com nó ausente no grafo")
        if edge.get("access") == "restricted" or edge.get("kind") == "steps" and not allow_steps:
            continue
        if edge.get("kind") not in LAYERS:
            raise ValueError("Aresta de tipo desconhecido")
        traversal = edge.get("traversal")
        if traversal not in ("both", "forward", "reverse"):
            raise ValueError("Direção pedonal não reconhecida")
        length = math.dist(nodes[a], nodes[b])
        if length <= 0:
            raise ValueError("Aresta de comprimento zero")
        if traversal in ("both", "forward"):
            adjacency[a].append((b, length))
        if traversal in ("both", "reverse"):
            adjacency[b].append((a, length))
    distances = {start_id: 0.0}
    predecessors = {}
    queue = [(0.0, start_id)]
    while queue:
        d, u = heapq.heappop(queue)
        if d > distances[u] + 1e-10:
            continue
        if u == target_id:
            break
        for v, length in adjacency[u]:
            candidate = d + length
            if candidate + 1e-10 < distances.get(v, math.inf):
                distances[v] = candidate
                predecessors[v] = u
                heapq.heappush(queue, (candidate, v))
    route = []
    if target_id in distances:
        route = [target_id]
        while route[-1] != start_id:
            route.append(predecessors[route[-1]])
        route.reverse()
    gaps_pass = start_gap <= limit and target_gap <= limit
    return {
        "schema": "boas/pedestrian-route-inspection-v1",
        "source_graph_schema": graph["schema"],
        "source_fit_status": graph.get("fit_status"),
        "source_graph_status": graph.get("status"),
        "start_xy": source,
        "target_xy": destination,
        "nearest_start_node": start_id,
        "nearest_target_node": target_id,
        "start_snap_gap_m": round(start_gap, 6),
        "target_snap_gap_m": round(target_gap, 6),
        "snap_limit_m": float(limit),
        "osm_graph_path_exists": bool(route),
        "waypoint_ids": route,
        "waypoints_world_xy": [nodes[node_id] for node_id in route],
        "graph_path_length_m": round(distances[target_id], 6) if route else None,
        "unverified_endpoint_gap": not gaps_pass,
        "status": "NO_OSM_GRAPH_PATH" if not route else (
            "UNVERIFIED_ENDPOINT_GAP" if not gaps_pass else "GRAPH_CANDIDATE_ONLY"),
        "route_approved": False,
        "navigation_approved": False,
        "entrance_verified": False,
        "geometry_modified": False,
    }


def _ler_doc_objeto(path: Path) -> dict:
    # Parser estrito SSOT: fit duplicado (scale 0 depois 1) fazia a
    # última vencer no json.loads cru e gerava o grafo com fit que a
    # primeira declaração reprovava; NaN atravessava e raiz lista
    # lançava AttributeError opaco (sonda 18/12).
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
    parser = argparse.ArgumentParser(
        description="Constrói grafo pedonal a partir do OSM estrutural."
    )
    parser.add_argument("--structure", required=True)
    parser.add_argument("--fit", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    structure_path = Path(args.structure)
    fit_path = Path(args.fit)
    output_path = Path(args.output)
    structure = _ler_doc_objeto(structure_path)
    fit_report = _ler_doc_objeto(fit_path)
    graph = build_graph(structure, fit_report)
    graph["sources"] = {
        "structure": _fonte_relativa(structure_path),
        "fit": _fonte_relativa(fit_path),
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(graph, ensure_ascii=False, indent=2, allow_nan=False),
        encoding="utf-8"
    )
    print(json.dumps(graph["stats"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
