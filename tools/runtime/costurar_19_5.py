#!/usr/bin/env python3
"""Costura autoral 19<->5 do grafo pedonal (sem Blender, sem snap).

Candidato medido em componentes-costura.json (agente 8):
  no osm:12235834633 (componente de 19) -> segmento way-804043427-seg-1 (componente de 5), gap 10,508 m, t=0,722745,
  delta_h ~0. Classe link_autoral: conferido sem rua no meio (probe agente2:
  road/crossing/walkable/curb 0/44 amostras, suporte so do deck
  ground do package, vizinhanca toda pedonal). Autorar SOMENTE com
  suporte provado e sem pista sob o gap, nunca fundir nos por
  proximidade.

Gate (fail-closed, nada e escrito se reprovar):
  - componentes reais sao 19 e 5 e o gap recalculado <= 12 m (teto declarado da classe link_autoral; acima dos 8 m das costuras curtas);
  - amostras a cada ~0,25 m ao longo do gap tem suporte nas
    superficies oficiais B30 (official_surfaces.json indexado),
    role por prioridade walkable > crossing > road > terrain
    (curb nao e chao de pedestre; entra so no relatorio), OU na
    geometria ground-cell/ground-core do package runtime
    (runtime.json -> setores GLB de chao/cais) quando o deck nao
    estiver nas superficies B30;
  - |Y_suporte - Y_linear_entre_extremos| <= 0,35 m em toda amostra
    (parede/degrau/escarpa no meio reprova, nao achata);
  - nenhum footprint de predio (foundation_runtime.json) contem
    amostra do gap.
Passando: divide o segmento no ponto projetado (no juncao novo,
XY projetado, Y interpolado dos extremos drapeados), preserva os
campos da aresta original nas duas metades com custo proporcional e
adiciona a aresta de costura candidate/approved=false com a
evidencia de suporte embutida. Idempotente: rodar de novo no grafo
ja costurado nao duplica.

Uso no PC:
  python costurar_19_5.py --root <repo> --out <dir>
Saida: resultado.json sempre; pedestrian-runtime-costura-19-5.json
so se o gate passar. O grafo do repo NAO e tocado por este script;
aplicar e passo separado com hash conferido.
Parser JSON estrito SSOT do repo; resto somente stdlib.
"""
import argparse, collections, copy, hashlib, heapq, json, math, os, struct, sys

try:
    from json_estrito import carregar_json_estrito
except ImportError:  # importado como tools.runtime.<modulo>
    from tools.runtime.json_estrito import carregar_json_estrito

FROM_NODE = "osm:12235834633"
TO_EDGE = "way-804043427-seg-1"
JUNCTION_ID = "stitch:19-5:way-804043427-seg-1"
STITCH_ID = "stitch-19-5-osm12235834633"
EXPECTED_SIZES = (19, 5)
MAX_GAP_M = 12.0  # teto declarado p/ link_autoral (gap medido 10,508 m); costuras curtas usam 8 m
MAX_DY_M = 0.35
SAMPLE_STEP_M = 0.25
PEDESTRIAN_ROLES = ("walkable", "crossing", "road", "terrain")
REPORT_ROLES = PEDESTRIAN_ROLES + ("curb",)


def _doc_objeto_estrito(texto, origem):
    # Gate fail-closed: chave duplicada fazia a ultima vencer
    # ("approved":true,"approved":false / "nodes":[],<valido> gerava
    # a costura) e NaN/raiz lista crashavam opacos (sonda 18/12).
    try:
        doc = carregar_json_estrito(texto)
    except ValueError as exc:
        raise ValueError(f"{origem} invalido: {exc}") from exc
    if not isinstance(doc, dict):
        raise ValueError(f"{origem} invalido: raiz nao e objeto")
    return doc


def dist3(a, b):
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b)))


def components(graph):
    adj = {n["id"]: [] for n in graph["nodes"]}
    for e in graph["edges"]:
        if e.get("access") == "blocked" or e["from"] not in adj or e["to"] not in adj:
            continue
        adj[e["from"]].append(e["to"])
        if e.get("bidirectional") is not False:
            adj[e["to"]].append(e["from"])
    comp, sizes = {}, []
    for nid in adj:
        if nid in comp:
            continue
        cid, stack, c = len(sizes), [nid], 0
        comp[nid] = cid
        while stack:
            u = stack.pop(); c += 1
            for v in adj[u]:
                if v not in comp:
                    comp[v] = cid; stack.append(v)
        sizes.append(c)
    return comp, sizes, adj


def dijkstra(graph, origem):
    nodes = {n["id"]: n for n in graph["nodes"]}
    adj = collections.defaultdict(list)
    for e in graph["edges"]:
        if e.get("access") == "blocked" or e["from"] not in nodes or e["to"] not in nodes:
            continue
        custo = e.get("cost_m")
        if not isinstance(custo, (int, float)):
            custo = dist3(nodes[e["from"]]["position"], nodes[e["to"]]["position"])
        adj[e["from"]].append((e["to"], custo))
        if e.get("bidirectional") is not False:
            adj[e["to"]].append((e["from"], custo))
    dist, prev, fila = {origem: 0.0}, {}, [(0.0, origem)]
    while fila:
        d, u = heapq.heappop(fila)
        if d > dist.get(u, math.inf):
            continue
        for v, custo in adj[u]:
            nd = d + custo
            if nd < dist.get(v, math.inf):
                dist[v], prev[v] = nd, u
                heapq.heappush(fila, (nd, v))
    return dist, prev


def project_xz(p, a, b):
    """Projecao de p no segmento a-b no plano XZ runtime. -> (t, ponto, gap)"""
    dx, dz = b[0] - a[0], b[2] - a[2]
    len2 = dx * dx + dz * dz
    t = 0.0 if len2 == 0 else max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[2] - a[2]) * dz) / len2))
    q = [a[0] + t * dx, a[1] + t * (b[1] - a[1]), a[2] + t * dz]
    return t, q, math.hypot(p[0] - q[0], p[2] - q[2])


def indexed_triangles_near(mesh, cx, cz, radius):
    """Triangulos runtime (X, Z_blender, -Y_blender) perto de (cx, cz).

    official_surfaces: positions legadas x=Blender.X, y=Blender.Z,
    z=Blender.Y + indices. Malha INDEXADA (nunca triangle soup).
    """
    # Fail-closed: malha malformada nao vira suporte. Indice negativo
    # embrulharia para o ultimo vertice e inventaria triangulo de chao;
    # bool/float/truncado idem. Sem suporte, o gate reprova nomeado.
    if not isinstance(mesh, dict):
        return []
    p, idx = mesh.get("positions"), mesh.get("indices")
    if not isinstance(p, (list, tuple)) or not isinstance(idx, (list, tuple)):
        return []
    if len(p) % 3 or len(idx) % 3:
        return []
    if any(isinstance(v, bool) or not isinstance(v, (int, float))
           or not math.isfinite(v) for v in p):
        return []
    nv = len(p) // 3
    if any(isinstance(j, bool) or not isinstance(j, int)
           or not 0 <= j < nv for j in idx):
        return []
    out = []
    for i in range(0, len(idx), 3):
        tri = tuple((p[3 * j], p[3 * j + 1], -p[3 * j + 2]) for j in idx[i:i + 3])
        gx = sum(q[0] for q in tri) / 3
        gz = sum(q[2] for q in tri) / 3
        if abs(gx - cx) <= radius and abs(gz - cz) <= radius:
            out.append(tri)
    return out


def support_y(tris, x, z):
    best = None
    for (x1, y1, z1), (x2, y2, z2), (x3, y3, z3) in tris:
        den = (z2 - z3) * (x1 - x3) + (x3 - x2) * (z1 - z3)
        if abs(den) < 1e-12:
            continue
        a = ((z2 - z3) * (x - x3) + (x3 - x2) * (z - z3)) / den
        b = ((z3 - z1) * (x - x3) + (x1 - x3) * (z - z3)) / den
        if a >= -1e-9 and b >= -1e-9 and 1 - a - b >= -1e-9:
            y = a * y1 + b * y2 + (1 - a - b) * y3
            if best is None or y > best:
                best = y
    return best


_GLB_TYPES = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2),
              5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
_GLTF_COMPS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def _glb_accessor(doc, binary, index):
    acc = doc["accessors"][index]
    view = doc["bufferViews"][acc["bufferView"]]
    fmt, size = _GLB_TYPES[acc["componentType"]]
    comps = _GLTF_COMPS[acc["type"]]
    stride = view.get("byteStride", size * comps)
    base = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    out = []
    for i in range(acc["count"]):
        vals = struct.unpack_from("<" + fmt * comps, binary, base + i * stride)
        out.append(vals[0] if comps == 1 else vals)
    return out


def _mat_mul(a, b):
    return [[sum(a[r][k] * b[k][c] for k in range(4)) for c in range(4)]
            for r in range(4)]


def _node_matrix(node):
    if "matrix" in node:
        m = node["matrix"]
        return [[m[c * 4 + r] for c in range(4)] for r in range(4)]
    x, y, z, w = node.get("rotation", [0, 0, 0, 1])
    s = node.get("scale", [1, 1, 1])
    rot = [[1 - 2 * y * y - 2 * z * z, 2 * x * y - 2 * z * w, 2 * x * z + 2 * y * w],
           [2 * x * y + 2 * z * w, 1 - 2 * x * x - 2 * z * z, 2 * y * z - 2 * x * w],
           [2 * x * z - 2 * y * w, 2 * y * z + 2 * x * w, 1 - 2 * x * x - 2 * y * y]]
    t = node.get("translation", [0, 0, 0])
    return [[rot[r][c] * s[c] for c in range(3)] + [t[r]] for r in range(3)] + \
           [[0, 0, 0, 1]]


def glb_triangles_near(path, cx, cz, radius):
    """Triangulos runtime de um GLB de setor perto de (cx, cz).

    Devolve {nome_do_no: [tris]} so com triangulos cujo centroide XZ
    esta a <= radius do centro do gap. Sem Blender, stdlib.
    """
    with open(path, "rb") as f:
        data = f.read()
    magic, version, _size = struct.unpack_from("<III", data)
    if magic != 0x46546C67 or version != 2:
        raise ValueError(f"GLB invalido: {path}")
    length, kind = struct.unpack_from("<II", data, 12)
    if kind != 0x4E4F534A:
        raise ValueError("JSON GLB ausente")
    doc = _doc_objeto_estrito(data[20:20 + length], f"GLB {path}")
    offset = 20 + length
    blen, bkind = struct.unpack_from("<II", data, offset)
    if bkind != 0x004E4942:
        raise ValueError("BIN GLB ausente")
    binary = data[offset + 8:offset + 8 + blen]
    identity = [[float(r == c) for c in range(4)] for r in range(4)]
    out = {}

    def visit(index, parent):
        node = doc["nodes"][index]
        matrix = _mat_mul(parent, _node_matrix(node))
        if "mesh" in node:
            tris = []
            for prim in doc["meshes"][node["mesh"]]["primitives"]:
                if prim.get("mode", 4) != 4:
                    continue
                pos = _glb_accessor(doc, binary, prim["attributes"]["POSITION"])
                world = [tuple(sum(matrix[r][k] * (p[0], p[1], p[2], 1)[k]
                                    for k in range(4)) for r in range(3))
                         for p in pos]
                idx = (_glb_accessor(doc, binary, prim["indices"])
                       if "indices" in prim else range(len(world)))
                idx = list(idx)
                for i in range(0, len(idx) - 2, 3):
                    tri = tuple(world[j] for j in idx[i:i + 3])
                    gx = sum(q[0] for q in tri) / 3
                    gz = sum(q[2] for q in tri) / 3
                    if abs(gx - cx) <= radius and abs(gz - cz) <= radius:
                        tris.append(tri)
            if tris:
                out[node.get("name") or f"node-{index}"] = tris
        for child in node.get("children", []):
            visit(child, matrix)

    for root in doc["scenes"][doc.get("scene", 0)]["nodes"]:
        visit(root, identity)
    return out


def ground_sector_triangles(root, cx, cz, radius):
    """Setores ground do manifesto runtime cobrindo o gap -> {role: tris}.

    role = 'glb:<setor>/<no>' para a evidencia nomear a geometria.
    Water/visual nao entram: suporte e chao, nao agua nem fachada.
    """
    public = os.path.join(root, "prototypes", "threejs-water-lab", "public")
    manifest_path = os.path.join(public, "world", "runtime.json")
    if not os.path.exists(manifest_path):
        return {}, {"manifest": None}
    with open(manifest_path, encoding="utf-8") as f:
        manifest = _doc_objeto_estrito(f.read(), manifest_path)
    out, used = {}, []
    for sector in manifest.get("sectors", []):
        role = sector.get("role") or ""
        if not role.startswith("ground"):
            continue
        bounds = sector.get("bounds")
        if bounds:
            (x0, _y0, z0), (x1, _y1, z1) = bounds
            if not (x0 - radius <= cx <= x1 + radius and
                    z0 - radius <= cz <= z1 + radius):
                continue
        url = sector.get("url") or ""
        path = os.path.join(public, url.lstrip("/").replace("/", os.sep))
        if not os.path.exists(path):
            continue
        for node_name, tris in glb_triangles_near(path, cx, cz, radius).items():
            out[f"glb:{sector['id']}/{node_name}"] = tris
        used.append(sector["id"])
    return out, {"manifest_release": manifest.get("release"),
                 "ground_sectors_used": used}


def point_in_polygon(px, py, poly):
    dentro = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > py) != (y2 > py):
            if px < (x2 - x1) * (py - y1) / (y2 - y1) + x1:
                dentro = not dentro
    return dentro


def _polygon_of(entry):
    for key in ("polygon", "points", "ring", "footprint"):
        poly = entry.get(key)
        if (isinstance(poly, list) and len(poly) >= 3 and
                all(isinstance(v, (list, tuple)) and len(v) >= 2 and
                    all(isinstance(c, (int, float)) for c in v[:2]) for v in poly)):
            return [list(v[:2]) for v in poly]
    return None


def building_footprints(foundation):
    """So city.buildings obstrui; coastline/footway/waterfront sao
    contexto, nao parede (medido na costura 105-19)."""
    out = []
    for entry in ((foundation or {}).get("city") or {}).get("buildings", []):
        poly = _polygon_of(entry)
        if poly:
            out.append({"id": entry.get("id"), "tags": entry.get("tags"),
                        "polygon": poly})
    return out


def context_polygons(foundation):
    """Categorias foundation que contextualizam o gap (sem obstruir)."""
    out = {}
    city = (foundation or {}).get("city") or {}
    for cat in ("waterfront", "coastline", "pedestrian", "steps"):
        entries = []
        for entry in city.get(cat, []):
            poly = _polygon_of(entry)
            if poly:
                entries.append({"id": entry.get("id"), "tags": entry.get("tags"),
                                "polygon": poly,
                                "closed": poly[0] == poly[-1]})
        out[cat] = entries
    return out


def audit_gap(p_from, p_junction, surfaces_by_role, footprints):
    """Amostra o gap: suporte por role, dy vs linear, footprint."""
    gap = math.hypot(p_from[0] - p_junction[0], p_from[2] - p_junction[2])
    n = max(2, int(math.ceil(gap / SAMPLE_STEP_M)) + 1)
    samples, by_role = [], collections.Counter()
    role_hits = collections.Counter()
    for i in range(n):
        t = i / (n - 1)
        x = p_from[0] + t * (p_junction[0] - p_from[0])
        y_lin = p_from[1] + t * (p_junction[1] - p_from[1])
        z = p_from[2] + t * (p_junction[2] - p_from[2])
        role_hit, y_sup = None, None
        roles = [r for r in PEDESTRIAN_ROLES if r in surfaces_by_role] + \
                [r for r in surfaces_by_role
                 if r not in PEDESTRIAN_ROLES and r != "curb"]
        for role in roles:
            y = support_y(surfaces_by_role.get(role, []), x, z)
            if y is not None:
                role_hit, y_sup = role, y
                break
        for r in REPORT_ROLES:
            if support_y(surfaces_by_role.get(r, []), x, z) is not None:
                role_hits[r] += 1
        curb_y = support_y(surfaces_by_role.get("curb", []), x, z)
        # footprint em Blender XY: x = runtime x, y_blender = -runtime z
        dentro = [fp["id"] for fp in footprints
                  if point_in_polygon(x, -z, fp["polygon"])]
        by_role[role_hit or "sem_suporte"] += 1
        samples.append({
            "t": round(t, 3), "xz": [round(x, 3), round(z, 3)],
            "y_linear": round(y_lin, 3),
            "support_role": role_hit,
            "y_support": round(y_sup, 3) if y_sup is not None else None,
            "dy_m": round(y_sup - y_lin, 3) if y_sup is not None else None,
            "curb_y": round(curb_y, 3) if curb_y is not None else None,
            "inside_footprints": dentro,
        })
    supported = [s for s in samples if s["support_role"]]
    return {
        "gap_m": round(gap, 3), "samples": samples,
        "samples_total": len(samples), "samples_supported": len(supported),
        "support_by_role": dict(by_role), "role_hits": dict(role_hits),
        "max_abs_dy_m": max((abs(s["dy_m"]) for s in supported), default=None),
        "footprint_obstructions": [s for s in samples if s["inside_footprints"]],
    }


def stitch_graph(graph, audit):
    """Devolve grafo novo costurado (copia profunda; original intacto)."""
    g = copy.deepcopy(graph)
    nodes = {n["id"]: n for n in g["nodes"]}
    if STITCH_ID in {e["id"] for e in g["edges"]}:
        return g, {"idempotent": True}
    edge = next(e for e in g["edges"] if e["id"] == TO_EDGE)
    a, b = nodes[edge["from"]], nodes[edge["to"]]
    p_from = nodes[FROM_NODE]["position"]
    t, q, gap = project_xz(p_from, a["position"], b["position"])
    if JUNCTION_ID not in nodes:
        g["nodes"].append({
            "id": JUNCTION_ID,
            "position": [round(q[0], 6), round(q[1], 6), round(q[2], 6)],
            "kind": "stitch_junction",
            "authored": True, "approved": False,
            "note": "juncao autoral da costura 19-5 sobre "
                    "way-804043427-seg-1; XY projetado, Y interpolado "
                    "dos extremos drapeados, suporte auditado",
        })
    total_cost = edge.get("cost_m")
    if not isinstance(total_cost, (int, float)):
        total_cost = dist3(a["position"], b["position"])
    halves = []
    for suffix, frm, to, frac in (("a", edge["from"], JUNCTION_ID, t),
                                  ("b", JUNCTION_ID, edge["to"], 1 - t)):
        half = copy.deepcopy(edge)
        half.update({"id": f"{TO_EDGE}#{suffix}", "from": frm, "to": to,
                     "cost_m": round(total_cost * frac, 6),
                     "split_from": TO_EDGE, "split_t": round(t, 6)})
        halves.append(half)
    g["edges"] = [e for e in g["edges"] if e["id"] != TO_EDGE] + halves
    g["edges"].append({
        "id": STITCH_ID, "from": FROM_NODE, "to": JUNCTION_ID,
        "kind": "access", "access": "candidate", "bidirectional": True,
        "cost_m": round(dist3(p_from, q), 6),
        "width_m": None, "width_verified": False,
        "authored_stitch": True, "approved": False,
        "stitch": {
            "schema": "boas/pedestrian-stitch-v1",
            "components_before": list(EXPECTED_SIZES),
            "gap_m": audit["gap_m"], "t_on_segment": round(t, 6),
            "support_by_role": audit["support_by_role"],
            "samples_supported": f"{audit['samples_supported']}/{audit['samples_total']}",
            "max_abs_dy_m": audit["max_abs_dy_m"],
            "footprint_obstructions": len(audit["footprint_obstructions"]),
            "rule": "link_autoral_sem_rua_com_suporte_sem_snap",
            "link_class": "link_autoral", "max_gap_m": MAX_GAP_M,
            "role_hits": audit.get("role_hits"),
        },
    })
    return g, {"idempotent": False, "t": round(t, 6),
               "junction_position": [round(q[0], 3), round(q[1], 3), round(q[2], 3)]}


def route_proof(before, after):
    """Rota que so existe depois: extremo longe do comp. do segmento -> extremo do comp. do no."""
    dist_before, _ = dijkstra(before, FROM_NODE)
    comp, sizes, _ = components(before)
    edge = next(e for e in before["edges"] if e["id"] == TO_EDGE)
    outros = [n for n in comp if comp[n] == comp[edge["from"]]]
    dist_edge, _ = dijkstra(before, edge["from"])
    destino = max(outros, key=lambda n: dist_edge.get(n, -1))
    origem = max((n for n in comp if comp[n] == comp[FROM_NODE]),
                 key=lambda n: dist_before.get(n, -1))
    dist_after, prev = dijkstra(after, origem)
    rota, cur = [], destino
    while cur != origem and cur in prev:
        rota.append(cur); cur = prev[cur]
    rota.append(origem); rota.reverse()
    return {"origem": origem, "destino": destino,
            "rota_antes_m": dist_before.get(destino),
            "rota_depois_m": round(dist_after[destino], 1) if destino in dist_after else None,
            "rota_nos": len(rota), "usa_costura": JUNCTION_ID in rota}


def analyse(root):
    def load(rel):
        with open(os.path.join(root, rel), encoding="utf-8") as f:
            return _doc_objeto_estrito(f.read(), rel)
    graph = load("prototypes/threejs-water-lab/public/world/pedestrian-runtime.json")
    contract = load("world/areas/mvp-centro-lacerda/production.json")
    official = load(contract["staging"]["surfaces"])
    try:
        foundation = load("prototypes/threejs-water-lab/public/data/foundation_runtime.json")
    except OSError:
        foundation = None
    nodes = {n["id"]: n for n in graph["nodes"]}
    comp, sizes, _ = components(graph)
    edge = next((e for e in graph["edges"] if e["id"] == TO_EDGE), None)
    result = {"schema": "boas/pedestrian-stitch-19-5-v1", "approved": False,
              "graph": {"nodes": len(graph["nodes"]), "edges": len(graph["edges"]),
                        "approved": graph.get("approved"),
                        "components": len(sizes), "sizes_top5": sorted(sizes, reverse=True)[:5]},
              "candidate": {"from_node": FROM_NODE, "to_edge": TO_EDGE}}
    errors = []
    if FROM_NODE not in nodes:
        errors.append(f"no {FROM_NODE} ausente")
    if edge is None:
        # ja costurado? metades existem e a costura tambem
        if STITCH_ID in {e["id"] for e in graph["edges"]}:
            result.update({"ok": True, "idempotent": True,
                           "note": "grafo ja contem a costura; nada a fazer"})
            return result, None
        errors.append(f"aresta {TO_EDGE} ausente")
    if errors:
        result.update({"ok": False, "errors": errors})
        return result, None
    size_from = sizes[comp[FROM_NODE]]
    size_edge = sizes[comp[edge["from"]]]
    a, b = nodes[edge["from"]], nodes[edge["to"]]
    p_from = nodes[FROM_NODE]["position"]
    t, q, gap = project_xz(p_from, a["position"], b["position"])
    result["candidate"].update({
        "from_position": p_from, "from_kind": nodes[FROM_NODE].get("kind"),
        "component_from": size_from, "component_edge": size_edge,
        "edge": {k: edge.get(k) for k in ("id", "from", "to", "kind", "access", "cost_m", "width_m")},
        "edge_endpoints": [a["position"], b["position"]],
        "t": round(t, 6), "junction_position": [round(v, 3) for v in q],
        "gap_m": round(gap, 3),
        "delta_h_m": round(abs(p_from[1] - q[1]), 3),
    })
    if {size_from, size_edge} != set(EXPECTED_SIZES):
        errors.append(f"componentes {size_from}/{size_edge} != {EXPECTED_SIZES}")
    if gap > MAX_GAP_M:
        errors.append(f"gap {gap:.3f} m > {MAX_GAP_M} m")
    # superficies oficiais perto do gap (bbox folgado, sem Blender)
    cx, cz = (p_from[0] + q[0]) / 2, (p_from[2] + q[2]) / 2
    by_role = {role: [] for role in REPORT_ROLES}
    for mesh in official.get("meshes", []):
        if mesh.get("role") in by_role:
            by_role[mesh["role"]].extend(
                indexed_triangles_near(mesh, cx, cz, gap / 2 + 6))
    footprints = building_footprints(foundation)
    # so predios perto do gap (Blender XY) para nao varrer a cidade
    def _near(fp, folga=2):
        xs = [v[0] for v in fp["polygon"]]; ys = [v[1] for v in fp["polygon"]]
        return (min(xs) - folga <= cx <= max(xs) + folga and
                min(ys) - folga <= -cz <= max(ys) + folga)
    near_fp = [fp for fp in footprints if _near(fp)]
    ground_tris, ground_info = ground_sector_triangles(
        root, cx, cz, gap / 2 + 6)
    by_role.update(ground_tris)
    # recorta triangulos ao bbox do gap (folga 0,5 m): sem isso o
    # audit varre o setor ground inteiro por amostra/role
    gx0, gx1 = min(p_from[0], q[0]) - 0.5, max(p_from[0], q[0]) + 0.5
    gz0, gz1 = min(p_from[2], q[2]) - 0.5, max(p_from[2], q[2]) + 0.5
    by_role = {r: [tri for tri in tris
                    if max(v[0] for v in tri) >= gx0
                    and min(v[0] for v in tri) <= gx1
                    and max(v[2] for v in tri) >= gz0
                    and min(v[2] for v in tri) <= gz1]
               for r, tris in by_role.items()}
    audit = audit_gap(p_from, q, by_role, near_fp)
    contexto = {}
    for cat, entries in context_polygons(foundation).items():
        perto = [e for e in entries if _near(e, folga=25)]
        if perto:
            contexto[cat] = [{"id": e["id"], "tags": e["tags"],
                              "closed": e["closed"]} for e in perto]
    result["surfaces"] = {"source": official.get("source"),
                          "source_sha256": (official.get("source_sha256") or "")[:16],
                          "tris_near_by_role": {k: len(v) for k, v in by_role.items()},
                          "buildings_total": len(footprints),
                          "buildings_near": [fp["id"] for fp in near_fp],
                          "ground_package": ground_info,
                          "foundation_context_near": contexto}
    result["audit"] = audit
    if audit["samples_supported"] < audit["samples_total"]:
        errors.append(f"suporte {audit['samples_supported']}/{audit['samples_total']} amostras")
    if audit["max_abs_dy_m"] is None or audit["max_abs_dy_m"] > MAX_DY_M:
        errors.append(f"max|dy| {audit['max_abs_dy_m']} > {MAX_DY_M} m")
    if audit["footprint_obstructions"]:
        errors.append("amostra dentro de footprint de predio")
    hits = audit.get("role_hits") or {}
    if hits.get("road") or hits.get("crossing"):
        errors.append(f"pista sob o gap (road {hits.get('road',0)}, "
                      f"crossing {hits.get('crossing',0)} amostras): "
                      "link_autoral nao se aplica, tratar como travessia")
    result["ok"] = not errors
    if errors:
        result["errors"] = errors
        result["verdict"] = "blocked_sem_costura_ficticia"
        return result, None
    patched, info = stitch_graph(graph, audit)
    comp2, sizes2, _ = components(patched)
    result["stitched"] = {**info,
                          "nodes": len(patched["nodes"]), "edges": len(patched["edges"]),
                          "components": len(sizes2),
                          "sizes_top5": sorted(sizes2, reverse=True)[:5],
                          "merged_component": sizes2[comp2[FROM_NODE]],
                          "route_proof": route_proof(graph, patched)}
    result["verdict"] = "costura_autorada_candidate"
    return result, patched


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    try:
        result, patched = analyse(args.root)
    except (OSError, ValueError, KeyError, TypeError, IndexError) as exc:
        # Entrada quebrada reprova nomeada no resultado.json, sem
        # traceback e sem grafo costurado.
        result = {"schema": "boas/pedestrian-stitch-19-5-v1", "approved": False,
                  "ok": False, "errors": [f"{type(exc).__name__}: {exc}"],
                  "verdict": "blocked_sem_costura_ficticia"}
        patched = None
    try:
        resultado_texto = json.dumps(result, ensure_ascii=False, indent=1,
                                     allow_nan=False)
        patched_texto = (json.dumps(patched, ensure_ascii=False,
                                    separators=(",", ":"), allow_nan=False)
                         if patched is not None else None)
    except ValueError as exc:
        result = {"schema": "boas/pedestrian-stitch-19-5-v1", "approved": False,
                  "ok": False,
                  "errors": [f"resultado nao serializavel: {exc}"],
                  "verdict": "blocked_sem_costura_ficticia"}
        patched = patched_texto = None
        resultado_texto = json.dumps(result, ensure_ascii=False, indent=1,
                                     allow_nan=False)
    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "resultado.json"), "w", encoding="utf-8") as f:
        f.write(resultado_texto)
    if patched_texto is not None:
        out_graph = os.path.join(args.out, "pedestrian-runtime-costura-19-5.json")
        with open(out_graph, "w", encoding="utf-8") as f:
            f.write(patched_texto)
        result["patched_file"] = out_graph
        result["patched_sha256"] = hashlib.sha256(
            patched_texto.encode("utf-8")).hexdigest()
    # resumo compacto para o recibo (amostras ficam no resultado.json)
    resumo = copy.deepcopy(result)
    if "audit" in resumo:
        resumo["audit"] = {k: v for k, v in resumo["audit"].items() if k != "samples"}
    print(json.dumps(resumo, ensure_ascii=False, indent=1, allow_nan=False))
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
