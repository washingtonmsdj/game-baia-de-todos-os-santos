#!/usr/bin/env python3
"""Procura retorno pela rede OSM existente; nunca acrescenta arestas fictícias."""
import heapq
import itertools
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
COORD_MAX_M = 50_000.0
DIRECOES = ("forward", "reverse", "both")
TAGS_BLOQUEIO = ("motor_vehicle", "motorcar", "vehicle", "access")


def ler_doc_objeto(path):
    """Documento de entrada pelo parser estrito SSOT.

    Com ``json.loads`` cru, chave duplicada fazia a última vencer em
    silêncio: ``"access":"restricted","access":null`` na aresta,
    ``"replay_allowed":false,"replay_allowed":true`` no replay e
    ``"access":"private","access":null`` nas tags OSM fechavam o
    circuito (``candidate_closed``) justamente pela aresta proibida
    (sonda 18/12). Coordenada ``NaN``/bool também atravessava para o
    comprimento da rota e saía literal no relatório.
    """
    try:
        doc = carregar_json_estrito(path.read_text(encoding="utf8"))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise SystemExit(f"documento inválido {path}: {exc}") from exc
    if not isinstance(doc, dict):
        raise SystemExit(f"documento inválido {path}: raiz não é objeto")
    return doc


def _texto(valor):
    return isinstance(valor, str) and bool(valor.strip())


def _numero(valor):
    return (isinstance(valor, (int, float))
            and not isinstance(valor, bool)
            and math.isfinite(valor))


def _osm_id(valor):
    return isinstance(valor, int) and not isinstance(valor, bool) and valor > 0


def _lista_objetos(doc, chave, rotulo):
    valor = doc.get(chave)
    if (not isinstance(valor, list) or not valor
            or not all(isinstance(item, dict) for item in valor)):
        raise SystemExit(f"{rotulo}: {chave} não é lista de objetos")
    return valor


def _ponto(valor, rotulo):
    if not isinstance(valor, list) or len(valor) != 2 or not all(
            _numero(c) and abs(c) <= COORD_MAX_M for c in valor):
        raise SystemExit(f"{rotulo} não é [x, y] finito: {valor!r}")
    return [float(valor[0]), float(valor[1])]


def _indexar(itens, chave, rotulo, valida_id):
    indice = {}
    for item in itens:
        ident = item.get(chave)
        if not valida_id(ident):
            raise SystemExit(f"{rotulo}: {chave} inválido: {ident!r}")
        if ident in indice:
            raise SystemExit(f"{rotulo}: {chave} duplicado: {ident!r}")
        indice[ident] = item
    return indice


def validar_producao(c):
    staging = c.get("staging")
    roads = staging.get("roads") if isinstance(staging, dict) else None
    if not _texto(roads):
        raise SystemExit("production.json inválido: staging.roads ausente")
    caminho = Path(roads)
    if caminho.is_absolute() or ".." in caminho.parts:
        raise SystemExit(
            f"production.json inválido: staging.roads fora do repo: {roads!r}")
    if not isinstance(c.get("world_source"), dict):
        raise SystemExit("production.json inválido: world_source ausente")
    return caminho


def validar_grafo(g):
    nodes = _indexar(_lista_objetos(g, "nodes", "road_graph"),
                     "id", "road_graph", _texto)
    for node in nodes.values():
        node["blender_xy"] = _ponto(
            node.get("blender_xy"), f"nó {node['id']} blender_xy")
    ways = _indexar(_lista_objetos(g, "ways", "road_graph"),
                    "osm_way_id", "road_graph", _osm_id)
    for way in ways.values():
        if not isinstance(way.get("name"), str):
            raise SystemExit(
                f"road_graph: way {way['osm_way_id']} sem name texto")
        largura = way.get("width_m_tagged")
        if largura is not None and not (_numero(largura) and largura > 0):
            raise SystemExit(
                f"road_graph: way {way['osm_way_id']} width_m_tagged "
                f"inválida: {largura!r}")
    edges = _indexar(_lista_objetos(g, "edges", "road_graph"),
                     "id", "road_graph", _texto)
    for edge in edges.values():
        rotulo = f"road_graph: aresta {edge['id']}"
        if edge.get("from") not in nodes or edge.get("to") not in nodes:
            raise SystemExit(f"{rotulo} com extremo fora dos nós")
        if edge.get("osm_way_id") not in ways:
            raise SystemExit(f"{rotulo} com osm_way_id fora das ways")
        if edge.get("direction") not in DIRECOES:
            raise SystemExit(
                f"{rotulo} direction inválida: {edge.get('direction')!r}")
        acesso = edge.get("access")
        if acesso is not None and not isinstance(acesso, str):
            raise SystemExit(f"{rotulo} access inválido: {acesso!r}")
    return nodes, ways, edges


def validar_replay(r, edges):
    if not _texto(r.get("source")):
        raise SystemExit("replay inválido: source ausente")
    rota = r.get("replay_route_edges")
    if (not isinstance(rota, list) or not rota
            or not all(_texto(edge_id) for edge_id in rota)):
        raise SystemExit("replay inválido: replay_route_edges inválida")
    for edge_id in rota:
        if edge_id not in edges:
            raise SystemExit(
                f"replay inválido: aresta da rota fora do grafo: {edge_id!r}")
    tested = _indexar(_lista_objetos(r, "segments", "replay"),
                      "edge_id", "replay", _texto)
    for segment in tested.values():
        if not isinstance(segment.get("replay_allowed"), bool):
            raise SystemExit(
                f"replay inválido: segmento {segment['edge_id']} sem "
                "replay_allowed booleano")
    return tested


def validar_estrutura(st):
    tags = {}
    for feature in _lista_objetos(st, "features", "osm_structure"):
        if feature.get("layer") != "roads":
            continue
        osm_id = feature.get("osm_id")
        if not _osm_id(osm_id):
            raise SystemExit(
                f"osm_structure: osm_id inválido: {osm_id!r}")
        if osm_id in tags:
            raise SystemExit(
                f"osm_structure: osm_id duplicado: {osm_id!r}")
        valores = feature.get("tags")
        if (not isinstance(valores, dict) or not all(
                isinstance(k, str) and isinstance(v, str)
                for k, v in valores.items())):
            raise SystemExit(
                f"osm_structure: tags inválidas da way {osm_id}")
        tags[osm_id] = valores
    return tags


def planejar(root):
    """Monta o circuito candidato; reprova nomeado sem escrever nada."""
    root = Path(root)
    c = ler_doc_objeto(
        root / "world/areas/mvp-centro-lacerda/production.json")
    roads = validar_producao(c)
    g = ler_doc_objeto(root / roads)
    nodes, ways, edges = validar_grafo(g)
    r = ler_doc_objeto(
        root / "docs/reports/blender/terrain_vehicle_replay_r30b29.json")
    tested = validar_replay(r, edges)
    st = ler_doc_objeto(
        root / "artifacts/structural-pipeline/mvp-centro-lacerda"
        / "osm_structure.json")
    tags = validar_estrutura(st)

    adj = {}
    excluded = []
    for e in g["edges"]:
        t = tags.get(e["osm_way_id"], {})
        s = tested.get(e["id"])
        if e.get("access") == "restricted" or any(
                t.get(k) in ("no", "private") for k in TAGS_BLOQUEIO):
            continue
        if not s or not s["replay_allowed"]:
            excluded.append(e["id"])
            continue
        length = math.dist(nodes[e["from"]]["blender_xy"],
                           nodes[e["to"]]["blender_xy"])
        if e["direction"] in ("forward", "both"):
            adj.setdefault(e["from"], []).append(
                (e["to"], length, {"edge_id": e["id"], "from": e["from"],
                                   "to": e["to"], "traversal": "forward"}))
        if e["direction"] in ("reverse", "both"):
            adj.setdefault(e["to"], []).append(
                (e["from"], length, {"edge_id": e["id"], "from": e["to"],
                                     "to": e["from"],
                                     "traversal": "reverse"}))

    def path(start, end):
        counter = itertools.count()
        queue = [(0, next(counter), start, [])]
        best = {start: 0}
        while queue:
            cost, _, node, route = heapq.heappop(queue)
            if node == end:
                return route, cost
            if cost > best.get(node, float("inf")):
                continue
            for other, length, arc in adj.get(node, []):
                d = cost + length
                if d < best.get(other, float("inf")):
                    best[other] = d
                    heapq.heappush(
                        queue, (d, next(counter), other, route + [arc]))
        return None, None

    main = []
    for edge_id in r["replay_route_edges"]:
        e = edges[edge_id]
        if e["direction"] == "reverse":
            raise SystemExit(
                "Replay histórico contém sentido contrário ao OSM: "
                + edge_id)
        main.append({"edge_id": edge_id, "from": e["from"], "to": e["to"],
                     "traversal": "forward"})
    start = main[0]["from"]
    end = main[-1]["to"]
    back, cost = path(end, start)
    route = main + (back or [])
    leg = []
    for arc in route:
        e = edges[arc["edge_id"]]
        w = ways[e["osm_way_id"]]
        leg.append({**arc, "osm_way_id": e["osm_way_id"],
                    "street": w["name"], "direction": e["direction"],
                    "width_verified_m": w.get("width_m_tagged"),
                    "geometry_status": "existing_authored_pavement",
                    "source_access_status": e.get("access")})
    out = {
        "source": c["world_source"],
        "geometry_audit_source": r["source"],
        "source_capture_id": "aleph-20260924T205631Z-aqqo7pkx",
        "source_graph": "prototypes/threejs-water-lab/public/data"
                        "/road_graph.json",
        "kind": "verification_circuit_on_existing_osm_roads; "
                "not a registered public bus line",
        "status": ("candidate_closed" if back
                   else "open_no_verified_geometric_return"),
        "synthetic_edges": 0, "roads_added": False,
        "road_widths_changed": False,
        "start_node": start, "end_node": end,
        "return_length_m": cost,
        "total_length_m": sum(
            math.dist(nodes[i["from"]]["blender_xy"],
                      nodes[i["to"]]["blender_xy"]) for i in route),
        "route": leg,
        "excluded_uncovered_or_blocked_edges": excluded,
        "bus_clearance_tested": False,
        "public_bus_route_verified": False,
    }
    return {"root": root, "c": c, "g": g, "nodes": nodes, "ways": ways,
            "edges": edges, "r": r, "tested": tested, "st": st,
            "tags": tags, "adj": adj, "excluded": excluded, "path": path,
            "main": main, "start": start, "end": end, "back": back,
            "cost": cost, "route": route, "leg": leg, "out": out}


def main(root=None):
    ns = planejar(ROOT if root is None else root)
    out = ns["out"]
    texto = json.dumps(out, ensure_ascii=False, indent=2, allow_nan=False)
    directory = ns["root"] / "docs/reports/blender"
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "real_road_circuit.json").write_text(
        texto, encoding="utf8")
    print(json.dumps(
        {k: v for k, v in out.items()
         if k not in ("route", "excluded_uncovered_or_blocked_edges")},
        ensure_ascii=False, allow_nan=False))
    print(json.dumps(
        [(v["street"], v["edge_id"]) for v in ns["leg"][len(ns["main"]):]],
        ensure_ascii=False, allow_nan=False))
    return ns


# inspect_road_return_gaps/plan_osm_return executam este script via
# runpy e leem os globais (g, nodes, adj, start, end...): preservar.
if __name__ in ("__main__", "<run_path>"):
    globals().update(main())
