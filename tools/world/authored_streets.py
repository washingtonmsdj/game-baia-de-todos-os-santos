#!/usr/bin/env python3
"""Malha de rua autoral gerada da rede viária — corredor Chile–Ajuda–Vassouras.

Substitui, como **candidata**, a "fita" de pista recortada do terreno proxy
(`urban_slice.json`, role `road`) por geometria autoral derivada do eixo
viário: seção transversal (pista com abaulamento, sarjeta, meio-fio,
calçada elevada e faixa de concordância com o terreno), cruzamentos como
polígono único com raio de esquina, perfil longitudinal suavizado e
controlado, e camadas separadas (visual, colisão ground/lateral, navegação
pedonal e rede viária) com role e proveniência.

Engine-neutro: só JSON com posições métricas no espaço de runtime
(X, Y=altura, Z = -Y Blender), sem dependência de Three.js/Godot/Unity.
Somente biblioteca padrão (a CI roda Python 3.11 sem numpy).

Honestidade dos números
-----------------------
* Larguras de pista vêm de `transport-network.json`
  (`scene_width_summary_m.median`): medidas na cena autoral, **não**
  levantamento real. Saem com `width_status=scene_width_candidate` e
  `real_width_verified_m=null`.
* Meio-fio 0,15 m, sarjeta, abaulamento, raio de esquina, largura de
  calçada e rampas 1:12 são parâmetros de projeto declarados
  (`ADAPT_LOCAL`), não medidas.
* O terreno de referência é o proxy exportado da B30 no slice
  (`terrain_review`, fit `candidate_only`). Onde o perfil suavizado
  discorda do terreno, a diferença é declarada como corte/aterro/contenção
  — nunca escondida.
* `approved=false` e `status=candidate` em tudo até gate explícito.

Fail-closed: erro estrutural (entrada ausente, nó sem posição, geometria
degenerada, gate reprovado) não escreve nada e retorna 2. `--check`
regenera em memória e exige igualdade byte a byte com o arquivo
versionado e todos os gates aprovados.

Uso:
    python tools/world/authored_streets.py --root . --write
    python tools/world/authored_streets.py --root . --check
"""
import argparse
import hashlib
import json
import math
import os
import sys

SCHEMA = "boas/authored-streets-v1"
GENERATOR = "tools/world/authored_streets.py"
DEFAULT_OUTPUT = ("world/areas/mvp-centro-lacerda/authored-streets/"
                  "chile-ajuda-vassouras.json")
# cópia servida pelo runtime Three.js (idêntica byte a byte; --check confere)
RUNTIME_COPY = ("prototypes/threejs-water-lab/public/data/authored-streets/"
                "chile-ajuda-vassouras.json")

# rede inteira: relatório compacto versionado + malha reproduzível fora do Git
NETWORK_OUTPUT = ("world/areas/mvp-centro-lacerda/authored-streets/"
                  "mvp-network.report.json")
NETWORK_MESH_OUTPUT = "artifacts/authored-streets/mvp-network.json"
NETWORK_RUNTIME_COPY = ("prototypes/threejs-water-lab/public/world/releases/"
                        "authored-streets/mvp-network.json")
BULK_KEYS = ("meshes", "decals", "navigation", "road_network", "profiles")
NETWORK_INPUTS = {
    "road_graph": "prototypes/threejs-water-lab/public/data/road_graph.json",
    "transport": "world/areas/mvp-centro-lacerda/transport-network.json",
    "official_surfaces": "prototypes/threejs-water-lab/public/data/official_surfaces.json",
    "footprints": "world/areas/mvp-centro-lacerda/authored-streets/footprints-glb-candidate.json",
    "urban_slice": "prototypes/threejs-water-lab/public/data/urban_slice.json",
}

INPUTS = {
    "road_network": "prototypes/threejs-water-lab/public/data/road-network.json",
    "road_graph": "prototypes/threejs-water-lab/public/data/road_graph.json",
    "transport": "world/areas/mvp-centro-lacerda/transport-network.json",
    "urban_slice": "prototypes/threejs-water-lab/public/data/urban_slice.json",
    "sidewalk_network": "prototypes/threejs-water-lab/public/data/sidewalk-network.json",
}

# ---------------------------------------------------------------- parâmetros
# Todos declarados (ADAPT_LOCAL / gameplay), nenhum medido em campo.
PARAMS = {
    "crown_crossfall": 0.02,        # abaulamento da pista, cada lado
    "gutter_width_m": 0.30,         # sarjeta
    "gutter_drop_m": 0.015,         # queda da sarjeta rumo ao meio-fio
    "curb_height_m": 0.15,          # meio-fio
    "curb_batter_m": 0.02,          # inclinação da face do meio-fio
    "curb_top_m": 0.13,             # topo do meio-fio (pedra)
    "sidewalk_crossfall": 0.015,    # calçada sobe rumo ao lote
    "sidewalk_min_m": 1.2,
    "sidewalk_max_m": 2.0,
    "transition_min_m": 0.5,
    "transition_max_m": 3.0,
    "transition_max_slope": 0.5,    # 1:2 — acima disso: contenção
    "facade_contact_m": 0.30,       # calçada encosta na fachada
    "station_step_visual_m": 1.0,
    "station_step_collision_m": 1.5,
    "collision_visual_max_dy_m": 0.05,   # mesmo critério histórico (R30B.29)
    "collision_skin_m": 0.02,            # tolerância de borda (cápsula > 0,2 m)
    "profile_lambda": 600.0,        # suavização Whittaker (amostra 1 m)
    "profile_node_window_m": 4.0,   # mediana do terreno p/ cota do nó
    "cut_fill_tolerance_m": 0.25,
    "retaining_threshold_m": 1.0,
    "ramp_slope": 1.0 / 12.0,
    "crossing_width_m": 3.0,
    "crossing_margin_m": 0.3,
    "zebra_stripe_m": 0.4,
    "zebra_gap_m": 0.4,
    "lane_dash_m": 3.0,
    "lane_gap_m": 3.0,
    "lane_line_m": 0.12,
    "stop_line_m": 0.30,
    "stop_line_setback_m": 1.0,
    "decal_offset_m": 0.01,
    "junction_real_grade_cap": 0.30, "junction_real_grade_margin": 0.03,
    "landing_rise_max_m": 0.25, "landing_grade_min": 0.015,
    "open_side_margin_m": 0.10, "open_side_level_m": 0.5, "open_side_gap_close_m": 3.0,
    "open_side_min_run_m": 1.0, "road_step_tol_m": 0.05, "road_step_minor_tol_m": 0.03, "road_step_max_len_m": 10.0, "road_step_max_dy_m": 0.5,
    "stub_length_m": 20.0,
    "junction_rings": 4,
    "gore_angle_deg": 35.0,
    "stack_clearance_m": 2.5,       # acima disso: níveis distintos, não sobreposição
    "gore_setback_max_m": 12.0,
    "junction_merge_margin_m": 2.0,
    "boundary_merge_m": 0.10,
    "landing_grade": 0.04,          # patamar de aproximação junto ao nó
    "landing_extra_m": 4.0,         # além do recuo do braço
    "landing_ramp_m": 8.0,          # transição do limite (curva vertical)
    "intersection_slope_max": 0.15,
    "corner_radius_m": {"secondary": 4.0, "residential": 3.0,
                        "service": 2.0, "default": 3.0},
    "grade_max": {"secondary": 0.12, "residential": 0.15,
                  "service": 0.15, "default": 0.15},
    "grade_change_max_per_m": 0.02,
    "default_width_m": {"secondary": 7.0, "residential": 6.0,
                        "service": 4.0, "default": 5.0},
}

_RUNTIME = {"steep": False}   # perfil network: ladeira real acima do limite declarada

GROUND_ROLES = ("carriageway", "gutter", "intersection", "curb_top",
                "sidewalk", "ramp", "transition")


class StreetError(Exception):
    """Erro estrutural: nada é escrito."""


# ------------------------------------------------------------------ util 2D
def _r(v, nd=3):
    v = round(float(v), nd)
    return 0.0 if v == 0 else v


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1])


def add(a, b):
    return (a[0] + b[0], a[1] + b[1])


def mul(a, k):
    return (a[0] * k, a[1] * k)


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1]


def cross(a, b):
    return a[0] * b[1] - a[1] * b[0]


def norm(a):
    return math.hypot(a[0], a[1])


def unit(a):
    n = norm(a)
    if n < 1e-9:
        raise StreetError("vetor degenerado")
    return (a[0] / n, a[1] / n)


def right_of(u):
    """Lado direito no espaço de runtime (mesma convenção de
    sidewalk-network: right = (-uz, ux))."""
    return (-u[1], u[0])


def lerp(a, b, t):
    return a + (b - a) * t


def lerp2(a, b, t):
    return (lerp(a[0], b[0], t), lerp(a[1], b[1], t))


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def percentile(vals, p):
    s = sorted(vals)
    if not s:
        return None
    k = (len(s) - 1) * p
    lo = int(math.floor(k))
    hi = min(lo + 1, len(s) - 1)
    return s[lo] + (s[hi] - s[lo]) * (k - lo)


def median(vals):
    return percentile(vals, 0.5)


# ------------------------------------------------------- amostrador de terreno
class SurfaceSampler:
    """Altura do topo das superfícies (baricêntrico, hash em grade)."""

    def __init__(self, meshes, cell=2.0):
        self.cell = cell
        self.tris = []
        self.grid = {}
        for m in meshes:
            p = m["positions"]
            idx = m["indices"]
            for t in range(0, len(idx) - 2, 3):
                a, b, c = idx[t], idx[t + 1], idx[t + 2]
                A = (p[3 * a], p[3 * a + 1], p[3 * a + 2])
                B = (p[3 * b], p[3 * b + 1], p[3 * b + 2])
                C = (p[3 * c], p[3 * c + 1], p[3 * c + 2])
                area = (B[0] - A[0]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[0] - A[0])
                if abs(area) < 1e-10:
                    continue
                k = len(self.tris)
                self.tris.append((A, B, C, area, m.get("role")))
                x0 = min(A[0], B[0], C[0]); x1 = max(A[0], B[0], C[0])
                z0 = min(A[2], B[2], C[2]); z1 = max(A[2], B[2], C[2])
                for gx in range(int(math.floor(x0 / cell)), int(math.floor(x1 / cell)) + 1):
                    for gz in range(int(math.floor(z0 / cell)), int(math.floor(z1 / cell)) + 1):
                        self.grid.setdefault((gx, gz), []).append(k)

    def heights(self, x, z):
        out = []
        for k in self.grid.get((int(math.floor(x / self.cell)),
                                int(math.floor(z / self.cell))), ()):
            A, B, C, area, role = self.tris[k]
            w0 = ((B[0] - x) * (C[2] - z) - (B[2] - z) * (C[0] - x)) / area
            w1 = ((C[0] - x) * (A[2] - z) - (C[2] - z) * (A[0] - x)) / area
            w2 = 1.0 - w0 - w1
            if w0 >= -1e-9 and w1 >= -1e-9 and w2 >= -1e-9:
                out.append((w0 * A[1] + w1 * B[1] + w2 * C[1], role))
        return out

    def top(self, x, z):
        h = self.heights(x, z)
        return max(v for v, _ in h) if h else None

    def nearest(self, x, z, y):
        """Altura do nível mais próximo de y (vias empilhadas)."""
        h = self.heights(x, z)
        return min((v for v, _ in h), key=lambda v: abs(v - y)) if h else None


# ------------------------------------------------------------- footprints
def footprint_polygons(obstacles):
    polys = []
    for o in obstacles:
        v = o.get("vertices") or []
        n = len(v) // 3
        if n < 6 or n % 2:
            continue
        ring = [(v[3 * i], v[3 * i + 2]) for i in range(n // 2)]
        polys.append({"id": o.get("name"), "ring": ring,
                      "source": o.get("source")})
    return polys


def point_in_ring(p, ring):
    inside = False
    n = len(ring)
    for i in range(n):
        a = ring[i]; b = ring[(i + 1) % n]
        if (a[1] > p[1]) != (b[1] > p[1]):
            x = a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
            if x > p[0]:
                inside = not inside
    return inside


class FootprintIndex(list):
    """Lista de footprints com índice em grade (consulta local)."""

    def __init__(self, polys, cell=6.0):
        super().__init__(polys)
        self.cell = cell
        self.grid = {}
        for k, poly in enumerate(polys):
            xs = [q[0] for q in poly["ring"]]; zs = [q[1] for q in poly["ring"]]
            poly["bbox"] = (min(xs), min(zs), max(xs), max(zs))
            for gx in range(int(math.floor(min(xs) / cell)), int(math.floor(max(xs) / cell)) + 1):
                for gz in range(int(math.floor(min(zs) / cell)), int(math.floor(max(zs) / cell)) + 1):
                    self.grid.setdefault((gx, gz), []).append(k)

    def near(self, a, b):
        x0, x1 = min(a[0], b[0]), max(a[0], b[0]); z0, z1 = min(a[1], b[1]), max(a[1], b[1])
        ks = set()
        for gx in range(int(math.floor(x0 / self.cell)), int(math.floor(x1 / self.cell)) + 1):
            for gz in range(int(math.floor(z0 / self.cell)), int(math.floor(z1 / self.cell)) + 1):
                ks.update(self.grid.get((gx, gz), ()))
        return [self[k] for k in sorted(ks)]


def ray_to_footprints(origin, d, polys, maxd=30.0):
    """Distância ao longo do raio até a primeira face de footprint."""
    best = maxd
    if isinstance(polys, FootprintIndex):
        polys = polys.near(origin, add(origin, mul(d, maxd)))
    for poly in polys:
        ring = poly["ring"]
        if point_in_ring(origin, ring):
            return 0.0
        n = len(ring)
        for i in range(n):
            a = ring[i]; b = ring[(i + 1) % n]
            e = sub(b, a)
            den = cross(d, e)
            if abs(den) < 1e-12:
                continue
            w = sub(a, origin)
            t = cross(w, e) / den
            u = cross(w, d) / den
            if 0 <= u <= 1 and 1e-6 < t < best:
                best = t
    return best


# ----------------------------------------------------------- suavizador
def whittaker(ref, weights, lam):
    """min Σ w (z-r)² + λ Σ (Δ²z)² — sistema pentadiagonal SPD."""
    n = len(ref)
    if n < 3:
        return list(ref)
    # monta banda (diagonal e duas superdiagonais) de W + λ DᵀD
    d0 = [weights[i] for i in range(n)]
    d1 = [0.0] * n
    d2 = [0.0] * n
    for i in range(n - 2):
        # linha de D: [1, -2, 1] nas posições i, i+1, i+2
        c = (1.0, -2.0, 1.0)
        for a in range(3):
            for b in range(a, 3):
                v = lam * c[a] * c[b]
                ia = i + a
                off = b - a
                if off == 0:
                    d0[ia] += v
                elif off == 1:
                    d1[ia] += v
                else:
                    d2[ia] += v
    rhs = [weights[i] * ref[i] for i in range(n)]
    # Cholesky em banda (largura 2)
    L0 = [0.0] * n; L1 = [0.0] * n; L2 = [0.0] * n
    for i in range(n):
        s = d0[i] - (L1[i - 1] ** 2 if i >= 1 else 0.0) - (L2[i - 2] ** 2 if i >= 2 else 0.0)
        if s <= 0:
            raise StreetError("suavizador não definido positivo")
        L0[i] = math.sqrt(s)
        if i + 1 < n:
            s1 = d1[i] - (L1[i - 1] * L2[i - 1] if i >= 1 else 0.0)
            L1[i] = s1 / L0[i]
        if i + 2 < n:
            L2[i] = d2[i] / L0[i]
    y = [0.0] * n
    for i in range(n):
        s = rhs[i] - (L1[i - 1] * y[i - 1] if i >= 1 else 0.0) - (L2[i - 2] * y[i - 2] if i >= 2 else 0.0)
        y[i] = s / L0[i]
    x = [0.0] * n
    for i in range(n - 1, -1, -1):
        s = y[i] - (L1[i] * x[i + 1] if i + 1 < n else 0.0) - (L2[i] * x[i + 2] if i + 2 < n else 0.0)
        x[i] = s / L0[i]
    return x


# --------------------------------------------------------------- polilinha
class Polyline:
    def __init__(self, pts):
        self.pts = [tuple(p) for p in pts]
        self.cum = [0.0]
        for i in range(1, len(self.pts)):
            seg = norm(sub(self.pts[i], self.pts[i - 1]))
            if seg < 1e-6:
                raise StreetError("vértice duplicado na polilinha")
            self.cum.append(self.cum[-1] + seg)
        self.length = self.cum[-1]

    def seg_index(self, s):
        for i in range(1, len(self.cum)):
            if s <= self.cum[i] + 1e-9:
                return i - 1
        return len(self.cum) - 2

    def at(self, s):
        i = self.seg_index(s)
        a, b = self.pts[i], self.pts[i + 1]
        t = (s - self.cum[i]) / (self.cum[i + 1] - self.cum[i])
        return lerp2(a, b, t)

    def frame(self, s):
        """(ponto, tangente, normal direita com mitra, escala de mitra)."""
        for k in range(1, len(self.pts) - 1):
            if abs(s - self.cum[k]) < 1e-6:
                t0 = unit(sub(self.pts[k], self.pts[k - 1]))
                t1 = unit(sub(self.pts[k + 1], self.pts[k]))
                tb = unit(add(t0, t1))
                cosh = max(dot(tb, t1), 0.5)
                return self.pts[k], tb, right_of(tb), 1.0 / cosh
        i = self.seg_index(s)
        t = unit(sub(self.pts[i + 1], self.pts[i]))
        return self.at(s), t, right_of(t), 1.0

    def project(self, p):
        best = None
        for i in range(len(self.pts) - 1):
            a, b = self.pts[i], self.pts[i + 1]
            ab = sub(b, a)
            t = max(0.0, min(1.0, dot(sub(p, a), ab) / dot(ab, ab)))
            q = lerp2(a, b, t)
            d = norm(sub(p, q))
            if best is None or d < best[0]:
                best = (d, self.cum[i] + t * (self.cum[i + 1] - self.cum[i]))
        return best  # (distância, s)


# ------------------------------------------------------------ construção
def load_json(root, rel):
    path = os.path.join(root, rel)
    if not os.path.isfile(path):
        raise StreetError("entrada ausente: " + rel)
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f), sha256_file(path)


def classify_way(transport_road):
    tags = (transport_road or {}).get("source_tags") or {}
    return tags.get("highway") or "default"


def pick(table, key):
    return table.get(key, table["default"])


def network_from_graph(rg, transport):
    """Rede motorizada inteira da área (road_graph + transport-network)."""
    seg = {x["id"]: x for x in transport["segments"]}
    used = set()
    edges = []
    for e in rg["edges"]:
        sx = seg.get(e["id"])
        if not sx or not sx.get("motor_road_candidate"):
            continue
        edges.append({"id": e["id"], "from": e["from"], "to": e["to"], "osm_way_id": e["osm_way_id"],
                      "direction": "oneway" if sx.get("direction") == "forward" else "both"})
        used.update((e["from"], e["to"]))
    nodes = [{"id": n["id"], "position": [n["blender_xy"][0], 0.0, -n["blender_xy"][1]]}
             for n in rg["nodes"] if n["id"] in used]
    return {"schema": "boas/road-network-v1", "source_slice": None, "nodes": nodes, "edges": edges}


def consolidate_junctions(rn, rg, transport, max_iter=120):
    """Junções a poucos metros umas das outras viram um nó só (ponto
    médio). Só no perfil network; cada contração é registrada."""
    log = []
    for _ in range(max_iter):
        topo = build_topology(rn, rg, transport, stubs_enabled=False, split_way_changes=True)
        for _k in range(3):
            if not straighten_arms(topo, junction_geometry(topo, strict=False)):
                break
        jg = junction_geometry(topo, strict=False)
        worst = None
        stub_drop = None
        for c in topo["chains"]:
            a, b = c["nodes"][0], c["nodes"][-1]
            if (a != b and ((a in jg) != (b in jg))) or (a == b and a in jg):
                s0, s1 = setbacks_for(c, jg)
                if s1 - s0 < 1.0 + PARAMS["junction_merge_margin_m"]:
                    stub_drop = c
                    break
            if a == b or a not in jg or b not in jg:
                continue
            s0, s1 = setbacks_for(c, jg)
            need = s0 + (c["polyline"].length - s1) + PARAMS["junction_merge_margin_m"]
            if c["polyline"].length < need and (worst is None or c["polyline"].length < worst[1]):
                worst = (c, c["polyline"].length)
        if stub_drop is not None:
            drop = set(stub_drop["edges"])
            edges = [e for e in rn["edges"] if e["id"] not in drop]
            used = {x for e in edges for x in (e["from"], e["to"])}
            rn = {**rn, "edges": edges, "nodes": [n for n in rn["nodes"] if n["id"] in used]}
            log.append({"removed_chain": stub_drop["id"], "chain_length_m": _r(stub_drop["polyline"].length, 2),
                        "classification": "ADAPT_LOCAL",
                        "reason": "ponta sem saída menor que o recuo do cruzamento: absorvida pelo cruzamento"})
            continue
        if worst is None:
            return rn, log
        c = worst[0]
        a, b = c["nodes"][0], c["nodes"][-1]
        pos = {n["id"]: n for n in rn["nodes"]}
        pa, pb = pos[a]["position"], pos[b]["position"]
        mid = [(pa[0] + pb[0]) / 2, 0.0, (pa[2] + pb[2]) / 2]
        shift = math.hypot(pa[0] - pb[0], pa[2] - pb[2]) / 2
        pa[:] = mid
        drop = set(c["edges"])
        inner = set(c["nodes"][1:-1])
        edges = []
        for e in rn["edges"]:
            if e["id"] in drop:
                continue
            e = dict(e)
            if e["from"] == b:
                e["from"] = a
            if e["to"] == b:
                e["to"] = a
            if e["from"] == e["to"]:
                continue
            edges.append(e)
        rn = {**rn, "edges": edges,
              "nodes": [n for n in rn["nodes"] if n["id"] != b and n["id"] not in inner]}
        log.append({"kept_node": a, "merged_node": b, "removed_chain": c["id"],
                    "chain_length_m": _r(c["polyline"].length, 2), "node_shift_m": _r(shift, 2),
                    "classification": "ADAPT_LOCAL",
                    "reason": "junções mais próximas que os recuos de esquina: um cruzamento só"})
    raise StreetError("consolidação de junções não convergiu")


def build_topology(rn, rg, transport, stubs_enabled=True, split_way_changes=False):
    nodes = {n["id"]: (n["position"][0], n["position"][2]) for n in rn["nodes"]}
    node_y = {n["id"]: n["position"][1] for n in rn["nodes"]}
    graph_nodes = {n["id"]: n for n in rg["nodes"]}
    roads = {r["osm_way_id"]: r for r in transport["roads"]}
    for nid in nodes:
        if nid not in graph_nodes:
            raise StreetError("nó do corredor ausente do road_graph: " + nid)
    edges = {}
    adj = {}
    for e in rn["edges"]:
        if e["from"] not in nodes or e["to"] not in nodes:
            raise StreetError("aresta com nó sem posição: " + e["id"])
        edges[e["id"]] = e
        adj.setdefault(e["from"], []).append(e["id"])
        adj.setdefault(e["to"], []).append(e["id"])
    real_degree = {nid: graph_nodes[nid]["degree"] for nid in nodes}
    def way_change(n):
        return split_way_changes and len({edges[x]["osm_way_id"] for x in adj.get(n, [])}) > 1
    junctions = sorted(n for n in nodes
                       if real_degree[n] >= 3 or len(adj.get(n, [])) != 2 or way_change(n))
    # cadeias entre junções, passando por nós de grau 2
    used = set()
    chains = []
    for j in junctions:
        for eid in sorted(adj.get(j, [])):
            if eid in used:
                continue
            seq_nodes = [j]
            seq_edges = []
            cur = j
            e = edges[eid]
            while True:
                used.add(e["id"])
                seq_edges.append(e["id"])
                nxt = e["to"] if e["from"] == cur else e["from"]
                seq_nodes.append(nxt)
                cur = nxt
                if cur in junctions:
                    break
                cand = [x for x in adj[cur] if x not in used]
                if not cand:
                    break
                e = edges[cand[0]]
            # orienta a cadeia no sentido de tráfego da primeira aresta
            first = edges[seq_edges[0]]
            forward = first["from"] == seq_nodes[0]
            if not forward:
                seq_nodes.reverse()
                seq_edges.reverse()
            ways = sorted({edges[x]["osm_way_id"] for x in seq_edges})
            if len(ways) != 1:
                raise StreetError("cadeia com mais de um way: %s" % seq_edges)
            way = ways[0]
            road = roads.get(way)
            cls = classify_way(road)
            scene = (road or {}).get("scene_width_summary_m") or {}
            if scene.get("median"):
                width = round(scene["median"], 1)
                wstat = "scene_width_candidate"
            else:
                width = pick(PARAMS["default_width_m"], cls)
                wstat = "class_default_candidate"
            lanes = (road or {}).get("lanes_total_tagged") or 1
            two_way = not all(edges[x].get("direction") == "oneway" for x in seq_edges)
            lf = (road or {}).get("lanes_forward") or (max(1, lanes // 2) if two_way else lanes)
            lb = (road or {}).get("lanes_backward") or (max(1, lanes - lf) if two_way else 0)
            chains.append({
                "id": "chain:" + seq_edges[0] + ".." + seq_edges[-1],
                "nodes": seq_nodes, "edges": seq_edges, "osm_way_id": way,
                "name": (road or {}).get("name"), "highway": cls,
                "width_m": width, "width_status": wstat,
                "real_width_verified_m": None,
                "scene_width_summary_m": scene or None,
                "lanes": lanes, "oneway": not two_way,
                **({"lanes_forward": lf, "lanes_backward": lb} if split_way_changes else {}),
                "polyline": Polyline([nodes[n] for n in seq_nodes]),
                "is_stub": False,
            })
    # braços (stubs) de vias reais fora do corredor nas junções
    corridor_pairs = {frozenset((e["from"], e["to"])) for e in rn["edges"]}
    gpos = {}
    for n in rg["nodes"]:
        bx, by = n["blender_xy"]
        gpos[n["id"]] = (bx, -by)
    way_refs = {w["osm_way_id"]: w["node_refs"] for w in rg["ways"]}
    topo_corridor_nodes = set(nodes)
    stubs = []
    for j in (junctions if stubs_enabled else []):
        for ge in rg["edges"]:
            if j not in (ge["from"], ge["to"]):
                continue
            other = ge["to"] if ge["from"] == j else ge["from"]
            if frozenset((j, other)) in corridor_pairs:
                continue
            if other not in gpos:
                raise StreetError("stub sem posição: " + ge["id"])
            road = roads.get(ge["osm_way_id"])
            cls = classify_way(road)
            scene = (road or {}).get("scene_width_summary_m") or {}
            width = round(scene["median"], 1) if scene.get("median") else pick(PARAMS["default_width_m"], cls)
            a = nodes[j]
            # segue o way real (node_refs) até stub_length_m
            refs_ = way_refs.get(ge["osm_way_id"], [])
            pts = [a]
            if j in refs_ and other in refs_:
                i0 = refs_.index(j)
                step_ = 1 if refs_.index(other) > i0 else -1
                k = i0 + step_
                acc = 0.0
                while 0 <= k < len(refs_) and refs_[k] in gpos:
                    q = gpos[refs_[k]]
                    seg = norm(sub(q, pts[-1]))
                    if acc + seg >= PARAMS["stub_length_m"]:
                        pts.append(add(pts[-1], mul(unit(sub(q, pts[-1])), PARAMS["stub_length_m"] - acc)))
                        acc = PARAMS["stub_length_m"]
                        break
                    if seg > 1e-6:
                        pts.append(q)
                        acc += seg
                    if refs_[k] in topo_corridor_nodes:
                        break
                    k += step_
            else:
                b = gpos[other]
                Ls = min(norm(sub(b, a)), PARAMS["stub_length_m"])
                pts.append(add(a, mul(unit(sub(b, a)), Ls)))
                acc = Ls
            Ls = acc
            stubs.append({
                "id": "stub:" + ge["id"] + "@" + j, "nodes": [j, "stub-end:" + ge["id"]],
                "edges": [ge["id"]], "osm_way_id": ge["osm_way_id"],
                "name": (road or {}).get("name"), "highway": cls,
                "width_m": width,
                "width_status": "scene_width_candidate" if scene.get("median") else "class_default_candidate",
                "real_width_verified_m": None, "scene_width_summary_m": scene or None,
                "lanes": (road or {}).get("lanes_total_tagged") or 1, "oneway": None,
                "polyline": Polyline(pts), "is_stub": True,
                "stub_truncated_m": _r(Ls),
            })
    return {"nodes": nodes, "node_y": node_y, "edges": edges,
            "junctions": junctions, "chains": chains + stubs,
            "real_degree": real_degree}


def reference_profile(chain, sampler):
    """Cota de referência do terreno no eixo: mediana transversal
    (robusta ao crossfall drapeado) a cada 1 m."""
    pl = chain["polyline"]
    W = chain["width_m"]
    n = max(2, int(math.ceil(pl.length)) + 1)
    ss = [pl.length * i / (n - 1) for i in range(n)]
    ref = []
    for s in ss:
        p, t, r, _ = pl.frame(s) if 0 < s < pl.length else (pl.at(s), None, None, 1)
        if r is None:
            i = pl.seg_index(s)
            r = right_of(unit(sub(pl.pts[i + 1], pl.pts[i])))
        hs = []
        o = -W / 2
        prev = next((v for v in reversed(ref) if v is not None), None)
        while o <= W / 2 + 1e-9:
            q = add(p, mul(r, o))
            if _RUNTIME["steep"] and prev is not None:
                # rede: segue o nível do trecho (passa sob viaduto sem subir nele)
                h = sampler.nearest(q[0], q[1], prev)
            else:
                h = sampler.top(q[0], q[1])
            if h is not None:
                hs.append(h)
            o += 0.5
        ref.append(median(hs) if hs else None)
    return ss, ref


def junction_elevations(topo, sampler, refs):
    win = PARAMS["profile_node_window_m"]
    elev = {}
    for j in topo["junctions"]:
        vals = []
        for ch in topo["chains"]:
            ss, ref = refs[ch["id"]]
            if ch["nodes"][0] == j:
                vals += [r for s, r in zip(ss, ref) if s <= win and r is not None]
            if ch["nodes"][-1] == j:
                L = ch["polyline"].length
                vals += [r for s, r in zip(ss, ref) if L - s <= win and r is not None]
        if not vals:
            raise StreetError("junção sem terreno de referência: " + j)
        elev[j] = median(vals)
    return elev


def smooth_profile(chain, refs, elev, landing=None):
    ss, ref = refs[chain["id"]]
    if any(r is None for r in ref):
        # lacunas: interpola linearmente; declarado em earthworks
        known = [(s, r) for s, r in zip(ss, ref) if r is not None]
        if len(known) < 2:
            raise StreetError("perfil sem terreno: " + chain["id"])
        filled = []
        for s, r in zip(ss, ref):
            if r is not None:
                filled.append(r)
                continue
            lo = max((k for k in known if k[0] <= s), default=known[0], key=lambda k: k[0])
            hi = min((k for k in known if k[0] >= s), default=known[-1], key=lambda k: k[0])
            t = 0 if hi[0] == lo[0] else (s - lo[0]) / (hi[0] - lo[0])
            filled.append(lerp(lo[1], hi[1], t))
        ref_f = filled
    else:
        ref_f = list(ref)
    w = [1.0] * len(ss)
    a, b = chain["nodes"][0], chain["nodes"][-1]
    pin0 = a in elev
    pin1 = b in elev and not chain["is_stub"]
    if pin0:
        ref_f[0] = elev[a]; w[0] = 1e7
    if pin1:
        ref_f[-1] = elev[b]; w[-1] = 1e7
    gmax = pick(PARAMS["grade_max"], chain["highway"]) * 0.97
    ds = ss[1] - ss[0]
    # patamar de aproximação: greide reduzido junto às junções
    land = landing or {}

    def build_lim(raise_to=0.0):
        out_ = []
        for i in range(len(ss) - 1):
            sm = (ss[i] + ss[i + 1]) / 2
            g = gmax
            ramp = PARAMS["landing_ramp_m"]
            lg = PARAMS["landing_grade"]
            if pin0 and land.get("start", 0.0) > 0:
                lgs = max(land.get("start_grade", lg), raise_to)
                f = min(1.0, max(0.0, (sm - land["start"]) / ramp))
                g = min(g, lgs + (gmax - lgs) * f)
            if b in elev and land.get("end", 0.0) > 0:
                lge = max(land.get("end_grade", lg), raise_to)
                f = min(1.0, max(0.0, ((ss[-1] - sm) - land["end"]) / ramp))
                g = min(g, lge + (gmax - lge) * f)
            out_.append(g)
        return out_
    lim = build_lim()
    if pin0 and pin1 and abs(ref_f[-1] - ref_f[0]) > sum(l * ds for l in lim):
        # ladeira real mais íngreme que o limite de classe: sobe o limite
        # do trecho (máx. 30%), declarado; nunca achata a ladeira
        need = abs(ref_f[-1] - ref_f[0]) / max(ss[-1] - ss[0], 1e-6)
        if not _RUNTIME["steep"]:
            raise StreetError("greide médio entre junções excede o limite: " + chain["id"])
        if need * 1.15 <= gmax and _RUNTIME["steep"]:
            # cabe no limite da classe: o patamar é que não cabe; sobe o greide
            # do patamar só o necessário (busca binária), sem descartá-lo
            target = abs(ref_f[-1] - ref_f[0]) * 1.05
            lo, hi = 0.0, gmax
            for _ in range(40):
                mid = (lo + hi) / 2
                if sum(x * ds for x in build_lim(mid)) >= target:
                    hi = mid
                else:
                    lo = mid
            lim = build_lim(hi)
            chain["grade_override"] = {"limit": _r(gmax / 0.97, 4), "average_needed": _r(need, 4),
                                       "landing_grade_raised_to": _r(hi, 4),
                                       "classification": "ADAPT_LOCAL",
                                       "reason": "trecho curto: patamar de aproximação mais íngreme"}
        elif need * 1.15 <= gmax:
            # cabe no limite da classe: o patamar junto ao nó é que não cabe
            lim = [gmax] * len(lim)
            chain["grade_override"] = {"limit": _r(gmax / 0.97, 4), "average_needed": _r(need, 4),
                                       "classification": "ADAPT_LOCAL",
                                       "reason": "trecho curto: sem patamar de aproximação"}
        elif need * 1.15 <= 0.30:
            # ladeira: mantém o patamar de aproximação nas pontas e sobe o
            # greide só no miolo (busca binária); sem patamar só se não couber
            target = abs(ref_f[-1] - ref_f[0]) * 1.05
            base = lim

            def scaled(gm):
                # trechos no limite da classe sobem para gm; patamar e rampa ficam
                return [x if x < gmax - 1e-12 else gm for x in base]
            lo, hi = gmax, 0.30
            if sum(x * ds for x in scaled(hi)) >= target:
                for _ in range(40):
                    mid = (lo + hi) / 2
                    if sum(x * ds for x in scaled(mid)) >= target:
                        hi = mid
                    else:
                        lo = mid
                g2 = hi
                lim = scaled(g2)
                kept_landing = True
            else:
                g2 = need * 1.15
                lim = [g2] * len(lim)
                kept_landing = False
            chain["grade_override"] = {"limit": _r(g2 / 0.97, 4), "average_needed": _r(need, 4),
                                       "landing_kept": kept_landing,
                                       "classification": "KEEP_REAL_REFERENCE",
                                       "reason": "ladeira real acima do limite de classe"}
        else:
            # cotas de nó incompatíveis com qualquer rua: evidência de erro
            # de referência (níveis distintos / borda de escarpa)
            chain["grade_override"] = {"limit": None, "average_needed": _r(need, 4),
                                       "classification": "NEEDS_REVIEW",
                                       "reason": "desnível entre nós > 30% de média: cota de referência suspeita"}
            raise StreetError("greide médio impossível (%.0f%%) em %s" % (100 * need, chain["id"]))
    # suavização + projeção no cone de greide (alternada até convergir):
    # perfil controlado, não segue o terreno bruto nem o patamar proxy
    r = ref_f
    z = r
    for _ in range(8):
        z = whittaker(r, w, PARAMS["profile_lambda"])
        z = grade_clamp(z, lim, ds, pin0, pin1)
        r = z
    z = grade_clamp(whittaker(z, w, PARAMS["profile_lambda"] / 4), lim, ds, pin0, pin1)
    if _RUNTIME["steep"]:
        # rede: suaviza a sequência de greides (curva vertical), preservando
        # cotas das pontas; nunca aumenta o greide máximo
        z = smooth_grades(z, ds, pin1, PARAMS["grade_change_max_per_m"])
    return ss, z, ref


def smooth_grades(z, ds, pin1, dg_max, passes=40):
    n = len(z)
    if n < 4:
        return z
    g = [(z[i + 1] - z[i]) / ds for i in range(n - 1)]
    total = sum(g)
    for _ in range(passes):
        worst = max(abs(g[i + 1] - g[i]) / ds for i in range(len(g) - 1))
        if worst <= dg_max * 0.95:
            break
        g = [(g[max(i - 1, 0)] + 2 * g[i] + g[min(i + 1, len(g) - 1)]) / 4 for i in range(len(g))]
        if pin1:
            corr = (total - sum(g)) / len(g)
            g = [x + corr for x in g]
    out = [z[0]]
    for x in g:
        out.append(out[-1] + x * ds)
    return out


def grade_clamp(z, lim, ds, pin0, pin1):
    """Projeção no cone |Δz_i| <= lim_i*ds mantendo extremos fixados."""
    z = list(z)
    n = len(z)
    if not isinstance(lim, list):
        lim = [lim] * (n - 1)
    for _ in range(4):
        for i in range(1, n):
            if pin1 and i == n - 1:
                break
            d = lim[i - 1] * ds
            z[i] = min(max(z[i], z[i - 1] - d), z[i - 1] + d)
        for i in range(n - 2, -1, -1):
            if pin0 and i == 0:
                break
            d = lim[i] * ds
            z[i] = min(max(z[i], z[i + 1] - d), z[i + 1] + d)
    return z


def profile_at(prof, s):
    ss, z = prof
    if s <= ss[0]:
        return z[0]
    if s >= ss[-1]:
        return z[-1]
    step = ss[1] - ss[0]
    i = min(int(s / step), len(ss) - 2)
    t = (s - ss[i]) / (ss[i + 1] - ss[i])
    return lerp(z[i], z[i + 1], t)


# ------------------------------------------------------------- cruzamentos
def arm_side(chain, j, side_of_arm):
    """Converte lado do braço (direção a partir da junção) em lado da
    cadeia."""
    if chain["nodes"][0] == j:
        return side_of_arm
    return "left" if side_of_arm == "right" else "right"


def junction_geometry(topo, strict=True):
    """Setbacks e cantos por junção. Retorna dict j -> info."""
    out = {}
    for j in topo["junctions"]:
        J = topo["nodes"][j]
        arms = []
        for ch in topo["chains"]:
            pl = ch["polyline"]
            for end in ("start", "end"):
                if end == "start" and ch["nodes"][0] != j:
                    continue
                if end == "end" and (ch["nodes"][-1] != j or ch["is_stub"]):
                    continue
                if end == "start":
                    u = unit(sub(pl.pts[1], pl.pts[0]))
                    room = pl.length
                else:
                    u = unit(sub(pl.pts[-2], pl.pts[-1]))
                    room = pl.length
                arms.append({"chain": ch["id"], "end": end, "u": u,
                             "phi": math.atan2(u[1], u[0]),
                             "W": ch["width_m"], "cls": ch["highway"],
                             "room": room, "stub": ch["is_stub"]})
        if len(arms) < 2:
            continue
        info = _solve_corners(J, arms)
        # 2ª passada: direção do braço = corda até a boca (curvas dentro
        # do recuo não deixam o polígono do cruzamento se autointersectar)
        for a in arms:
            ch = next(c for c in topo["chains"] if c["id"] == a["chain"])
            pl = ch["polyline"]
            sb = min(a["setback"], pl.length * 0.9)
            q = pl.at(sb) if a["end"] == "start" else pl.at(pl.length - sb)
            a["u"] = unit(sub(q, J))
            a["phi"] = math.atan2(a["u"][1], a["u"][0])
        info = _solve_corners(J, arms)
        for a in arms:
            a["setback"] = math.ceil(a["setback"] * 10) / 10.0
            if strict and a.get("stub") and a["setback"] > a["room"] - 3.0:
                raise StreetError("setback excede o stub em %s (%s)" % (j, a["chain"]))
        out[j] = {"J": J, "arms": info[0], "corners": info[1]}
    return out


def _solve_corners(J, arms):
    """Raio de esquina tangente às bordas de pista de braços vizinhos;
    recuo de cada braço = maior distância de tangência."""
    if True:
        arms.sort(key=lambda a: (a["phi"], a["chain"]))
        for a in arms:
            a["setback"] = max(1.0, a["W"] * 0.25)
        corners = []
        n = len(arms)
        for k in range(n):
            A = arms[k]; B = arms[(k + 1) % n]
            alpha = (B["phi"] - A["phi"]) % (2 * math.pi)
            R = min(pick(PARAMS["corner_radius_m"], A["cls"]),
                    pick(PARAMS["corner_radius_m"], B["cls"]))
            nA = right_of(A["u"])                # lado voltado para B
            nB = mul(right_of(B["u"]), -1.0)     # lado voltado para A
            corner = {"a": k, "b": (k + 1) % n, "alpha_deg": _r(math.degrees(alpha), 2),
                      "radius_m": None, "kind": "straight"}
            if alpha < math.radians(PARAMS["gore_angle_deg"]):
                # convergência/bifurcação aguda: sem raio; recuo até as
                # pistas se separarem, limitado (o trecho comum é resolvido
                # por prioridade como uma pista só)
                sep = (A["W"] / 2 + B["W"] / 2 + 0.5) / max(math.sin(alpha), 1e-3)
                sep = min(sep, PARAMS["gore_setback_max_m"])
                corner.update({"kind": "gore"})
                A["setback"] = max(A["setback"], sep)
                B["setback"] = max(B["setback"], sep)
            elif alpha < math.radians(170):
                det = cross(nA, nB)
                if abs(det) > 1e-6:
                    ca = A["W"] / 2 + R
                    cb = B["W"] / 2 + R
                    C = ((ca * nB[1] - cb * nA[1]) / det,
                         (nA[0] * cb - nB[0] * ca) / det)
                    tA = dot(C, A["u"])
                    tB = dot(C, B["u"])
                    if tA > 0 and tB > 0:
                        corner.update({"kind": "fillet", "radius_m": R,
                                       "center": (J[0] + C[0], J[1] + C[1]),
                                       "tA": tA, "tB": tB})
                        A["setback"] = max(A["setback"], tA)
                        B["setback"] = max(B["setback"], tB)
            corners.append(corner)
        return arms, corners


def straighten_arms(topo, jgeo, margin=1.0):
    """Vértices OSM dentro da zona do cruzamento são absorvidos pelo
    polígono do nó: o braço vira reta nó -> (recuo + margem) sobre o eixo
    original. Fora do cruzamento o eixo não muda. Registra o deslocamento
    máximo do eixo (ADAPT_LOCAL). Retorna True se algo mudou."""
    changed = False
    chains = {c["id"]: c for c in topo["chains"]}
    for j, g in sorted(jgeo.items()):
        for arm in g["arms"]:
            ch = chains[arm["chain"]]
            pl = ch["polyline"]
            S = arm["setback"] + margin
            if S >= pl.length - 0.5:
                continue
            if arm["end"] == "start":
                inner = [k for k in range(1, len(pl.pts) - 1) if pl.cum[k] < S + 1e-6]
                if not inner:
                    continue
                q = pl.at(S)
                rest = [p for k, p in enumerate(pl.pts) if pl.cum[k] > S + 1e-6]
                new_pts = [pl.pts[0], q] + rest
                removed = [pl.pts[k] for k in inner]
            else:
                inner = [k for k in range(1, len(pl.pts) - 1) if pl.length - pl.cum[k] < S + 1e-6]
                if not inner:
                    continue
                q = pl.at(pl.length - S)
                keep = [p for k, p in enumerate(pl.pts) if pl.length - pl.cum[k] > S + 1e-6]
                new_pts = keep + [q, pl.pts[-1]]
                removed = [pl.pts[k] for k in inner]
            a, b = (new_pts[0], new_pts[1]) if arm["end"] == "start" else (new_pts[-2], new_pts[-1])
            ab = sub(b, a)
            shift = max(abs(cross(ab, sub(v, a))) / norm(ab) for v in removed)
            ch["polyline"] = Polyline(new_pts)
            ch.setdefault("straightened_ends", []).append({
                "junction": j, "end": arm["end"], "removed_vertices": len(removed),
                "max_axis_shift_m": _r(shift, 3), "classification": "ADAPT_LOCAL",
                "reason": "vértice OSM dentro do polígono do cruzamento"})
            changed = True
    return changed


def setbacks_for(chain, jgeo):
    s0 = 0.0
    s1 = chain["polyline"].length
    a, b = chain["nodes"][0], chain["nodes"][-1]
    if a in jgeo:
        for arm in jgeo[a]["arms"]:
            if arm["chain"] == chain["id"] and arm["end"] == "start":
                s0 = arm["setback"]
    if b in jgeo and not chain["is_stub"]:
        for arm in jgeo[b]["arms"]:
            if arm["chain"] == chain["id"] and arm["end"] == "end":
                s1 = chain["polyline"].length - arm["setback"]
    return s0, s1


# -------------------------------------------------------------- travessias
def place_crossings(topo, jgeo, slice_doc, sidewalk_doc):
    P = PARAMS
    half = P["crossing_width_m"] / 2 + P["crossing_margin_m"]
    ramp = P["curb_height_m"] / P["ramp_slope"]
    chains = {c["id"]: c for c in topo["chains"]}
    out = []
    # 1) travessia controlada do slice (pontos de controle explícitos)
    c = slice_doc.get("crossing")
    if c and c.get("points"):
        p0 = (c["points"][0][0], c["points"][0][2])
        p1 = (c["points"][1][0], c["points"][1][2])
        mid = lerp2(p0, p1, 0.5)
        best = None
        for ch in topo["chains"]:
            if ch["is_stub"]:
                continue
            d, s = ch["polyline"].project(mid)
            if best is None or d < best[0]:
                best = (d, s, ch)
        d, s, ch = best
        _, t, r, _ = ch["polyline"].frame(s)
        ang = math.degrees(math.acos(min(1.0, abs(dot(unit(sub(p1, p0)), r)))))
        out.append({"id": c["id"], "chain": ch["id"], "s": s,
                    "source": "urban_slice.crossing",
                    "source_pedestrian_way_id": c.get("source_pedestrian_way_id"),
                    "signal_group": "ped", "control_offset_m": _r(d),
                    "control_angle_deg": _r(ang, 1)})
    # 2) travessias declaradas na rede de calçada: crossing-declarada:<nó>:<aresta>
    for sc in (sidewalk_doc or {}).get("crossings", []):
        cid = sc["id"]
        if not cid.startswith("crossing-declarada:"):
            continue
        _, node, edge = cid.split(":", 2)
        ch = next((x for x in topo["chains"] if edge in x["edges"] and not x["is_stub"]), None)
        if ch is None or node not in jgeo:
            raise StreetError("travessia declarada sem cadeia/junção: " + cid)
        s0, s1 = setbacks_for(ch, jgeo)
        if ch["nodes"][0] == node:
            s = s0 + half + ramp + 0.2
        elif ch["nodes"][-1] == node:
            s = s1 - half - ramp - 0.2
        else:
            raise StreetError("junção não é extremo da cadeia: " + cid)
        # controle legado: pontos médios dos cantos da rede de calçada
        nodes = {n["id"]: n for n in sidewalk_doc.get("nodes", [])}
        ctrl = None
        if sc.get("from") in nodes and sc.get("to") in nodes:
            a = nodes[sc["from"]]["position"]; b = nodes[sc["to"]]["position"]
            ctrl = lerp2((a[0], a[2]), (b[0], b[2]), 0.5)
        s_ctrl = ch["polyline"].project(ctrl)[1] if ctrl else None
        out.append({"id": cid, "chain": ch["id"], "s": s,
                    "source": "sidewalk-network.crossings",
                    "signal_group": sc.get("signal_group"),
                    "junction": node,
                    "control_s_m": _r(s_ctrl) if s_ctrl is not None else None,
                    "control_angle_deg": 0.0})
    for x in out:
        ch = chains[x["chain"]]
        s0, s1 = setbacks_for(ch, jgeo)
        x["ramp_into_corner"] = False
        if s1 - s0 < 2 * half:
            # trecho reto menor que a faixa: centraliza; rampas e rebaixo
            # continuam pelas esquinas (curb_height_at_point)
            ns = (s0 + s1) / 2
            x["ramp_into_corner"] = True
        else:
            ns = min(max(x["s"], s0 + half), s1 - half)
            if ns - half - ramp < s0 - 1e-6 or ns + half + ramp > s1 + 1e-6:
                x["ramp_into_corner"] = True
        if abs(ns - x["s"]) > 1e-6:
            x["shift_m"] = _r(ns - x["s"])
        x["s"] = _r(ns)
        if x.get("control_s_m") is not None:
            # controle legado (cantos da fita antiga): mesma junção e braço;
            # recuo extra = raio de esquina + rampa 1:12
            x["control_delta_s_m"] = _r(x["s"] - x["control_s_m"])
            x["control_delta_limit_m"] = _r((s0 if ch["nodes"][0] == x["junction"] else ch["polyline"].length - s1)
                                            + half + ramp + 1.0)
    out.sort(key=lambda x: x["id"])
    return out


def curb_height(chain_id, s, crossings):
    P = PARAMS
    h = P["curb_height_m"]
    half = P["crossing_width_m"] / 2 + P["crossing_margin_m"]
    ramp = h / P["ramp_slope"]
    best = h
    for c in crossings:
        if c["chain"] != chain_id:
            continue
        d = abs(s - c["s"])
        if d <= half:
            return 0.0
        if d <= half + ramp:
            best = min(best, h * (d - half) / ramp)
    return best


def curb_height_at_point(q, chain_ids, chains, crossings):
    """Altura do meio-fio num ponto de esquina: rebaixo/rampa de
    travessia de braço vizinho continua pela esquina (sem degrau)."""
    P = PARAMS
    h = P["curb_height_m"]
    half = P["crossing_width_m"] / 2 + P["crossing_margin_m"]
    ramp = h / P["ramp_slope"]
    best = h
    for c in crossings:
        if c["chain"] not in chain_ids:
            continue
        ch = chains[c["chain"]]
        d_lat, s_q = ch["polyline"].project(q)
        if d_lat > ch["width_m"] / 2 + 3.0:
            continue
        d = abs(s_q - c["s"])
        if d <= half:
            return 0.0
        if d <= half + ramp:
            best = min(best, h * (d - half) / ramp)
    return best


def ramp_breaks(chain_id, crossings):
    P = PARAMS
    half = P["crossing_width_m"] / 2 + P["crossing_margin_m"]
    ramp = P["curb_height_m"] / P["ramp_slope"]
    out = []
    for c in crossings:
        if c["chain"] == chain_id:
            out += [c["s"] - half - ramp, c["s"] - half, c["s"],
                    c["s"] + half, c["s"] + half + ramp]
    return out


# ----------------------------------------------------------------- mesh
class Mesh:
    current_tag = None

    def __init__(self, role, layer, material=None):
        self.role = role
        self.layer = layer
        self.material = material or role
        self.pos = []
        self.idx = []
        self.tags = []
        self.keymap = {}
        self.tag = None

    def v(self, p):
        key = (_r(p[0]), _r(p[1]), _r(p[2]))
        k = self.keymap.get(key)
        if k is None:
            k = len(self.pos)
            self.keymap[key] = k
            self.pos.append(key)
        return k

    def tri(self, a, b, c, up=True, face_dir=None):
        A, B, C = self.v(a), self.v(b), self.v(c)
        if len({A, B, C}) < 3:
            return
        pa, pb, pc = self.pos[A], self.pos[B], self.pos[C]
        ux, uy, uz = pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]
        vx, vy, vz = pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]
        nx = uy * vz - uz * vy
        ny = uz * vx - ux * vz
        nz = ux * vy - uy * vx
        if math.sqrt(nx * nx + ny * ny + nz * nz) < 1e-7:
            return
        if face_dir is not None:
            flip = nx * face_dir[0] + nz * face_dir[1] < 0
        else:
            flip = ny < 0 if up else ny > 0
        if flip:
            B, C = C, B
        self.idx += [A, B, C]
        self.tags.append(Mesh.current_tag)

    def quad(self, a, b, c, d, **kw):
        self.tri(a, b, c, **kw)
        self.tri(a, c, d, **kw)

    def to_json(self, extra=None):
        d = {"role": self.role, "layer": self.layer, "material": self.material,
             "positions": [_r(c) for p in self.pos for c in p],
             "indices": list(self.idx)}
        if extra:
            d.update(extra)
        return d


def section_columns(chain, s, prof, crossings, sides):
    """Colunas (offset assinado, y) da seção na estação s.
    sides[side] = dict(sw, tw/z_end/kind)."""
    P = PARAMS
    W = chain["width_m"]
    G = P["gutter_width_m"]
    z0 = profile_at(prof, s)
    hx = curb_height(chain["id"], s, crossings)
    cols = {"crown": (0.0, z0)}
    for side, sg in (("left", -1.0), ("right", 1.0)):
        h = hx
        if sides[side].get("open"):
            h = min(hx, P["curb_height_m"] * max(0.0, 1.0 - sides[side]["open"]))
        z1 = z0 - P["crown_crossfall"] * (W / 2 - G)
        z2 = z1 - P["gutter_drop_m"]
        sw = sides[side]["sw"]
        o2 = W / 2
        o2t = o2 + P["curb_batter_m"]
        o3 = o2 + P["curb_batter_m"] + P["curb_top_m"]
        o4 = o2 + sw
        z2t = z2 + h
        z3 = z2t + P["sidewalk_crossfall"] * (o3 - o2t)
        z4 = z2t + P["sidewalk_crossfall"] * (o4 - o2t)
        cols[side] = {"o1": (sg * (W / 2 - G), z1), "o2": (sg * o2, z2),
                      "o2t": (sg * o2t, z2t), "o3": (sg * o3, z3),
                      "o4": (sg * o4, z4), "h": h, "hx": hx}
    return cols


def to3(p2, y):
    return (p2[0], y, p2[1])


def build_chain_meshes(chain, prof, crossings, sides_fn, s0, s1, step, meshes,
                       sampler, footprints, collision=False, report=None):
    """Seção varrida ao longo da cadeia [s0, s1]. Retorna colunas das
    pontas para costura com os cruzamentos."""
    pl = chain["polyline"]
    stations = set()
    n = max(1, int(math.ceil((s1 - s0) / step)))
    for i in range(n + 1):
        stations.add(round(s0 + (s1 - s0) * i / n, 6))
    for c in pl.cum[1:-1]:
        if s0 < c < s1:
            stations.add(round(c, 6))
    for b in ramp_breaks(chain["id"], crossings) + list(getattr(sides_fn, "breaks", ())):
        if s0 < b < s1:
            stations.add(round(b, 6))
    stations = sorted(stations)
    rows = []
    for s in stations:
        p, t, r, miter = pl.frame(s)
        sides = sides_fn(s)
        cols = section_columns(chain, s, prof, crossings, sides)
        row = {"s": s, "p": p, "r": r, "miter": miter, "cols": cols,
               "sides": sides}

        def P3(o, y, p=p, r=r, miter=miter):
            return to3(add(p, mul(r, o * miter)), y)
        row["P"] = P3
        # concordância com o terreno (só visual + ground de colisão)
        for side, sg in (("left", -1.0), ("right", 1.0)):
            o4, z4 = cols[side]["o4"]
            info = sides[side]
            if info.get("open", 0.0) > 0.5:
                # lado encostado em outra pista: sem calçada/concordância/contenção
                info["transition"] = {"kind": "encostada", "tw": 0.0, "z_end": z4}
                continue
            q4 = add(p, mul(r, o4 * miter))
            out_dir = mul(r, sg)
            fp = ray_to_footprints(q4, out_dir, footprints, 6.0)
            if fp <= PARAMS["facade_contact_m"]:
                info["transition"] = {"kind": "fachada", "tw": 0.0, "z_end": z4}
                continue
            probe = add(q4, mul(out_dir, 1.0))
            zt = sampler.top(probe[0], probe[1])
            if zt is None:
                info["transition"] = {"kind": "sem_terreno", "tw": 0.0, "z_end": z4}
                continue
            dz = zt - z4
            tw = abs(dz) / PARAMS["transition_max_slope"]
            kind = "concordancia"
            if tw > PARAMS["transition_max_m"]:
                kind = "contencao" if dz > 0 else "borda_queda"
                tw = 0.3
            tw = max(PARAMS["transition_min_m"], min(tw, PARAMS["transition_max_m"]))
            tw = min(tw, max(0.0, fp - 0.05))
            if tw < 0.05:
                info["transition"] = {"kind": "fachada", "tw": 0.0, "z_end": z4}
                continue
            q5 = add(q4, mul(out_dir, tw))
            z5 = sampler.top(q5[0], q5[1])
            if z5 is None:
                z5 = zt
            info["transition"] = {"kind": kind, "tw": tw, "z_end": z5}
        rows.append(row)

    def strip(mesh, a_key, b_key, side, **kw):
        for i in range(len(rows) - 1):
            A, B = rows[i], rows[i + 1]
            def pt(row, key):
                o, y = row["cols"][side][key] if key != "crown" else row["cols"]["crown"]
                return row["P"](o, y)
            mesh.quad(pt(A, a_key), pt(B, a_key), pt(B, b_key), pt(A, b_key), **kw)

    L = "collision" if collision else "visual"
    if collision:
        for side in ("left", "right"):
            strip(meshes["carriageway"], "crown", "o1", side)
            strip(meshes["gutter"], "o1", "o2", side)
            strip(meshes["sidewalk"], "o2t", "o4", side)
        for i in range(len(rows) - 1):
            A, B = rows[i], rows[i + 1]
            for side, sg in (("left", -1.0), ("right", 1.0)):
                ha, hb = A["cols"][side]["h"], B["cols"][side]["h"]
                if ha > 0.05 or hb > 0.05:
                    meshes["lateral"].quad(
                        A["P"](*A["cols"][side]["o2"]), B["P"](*B["cols"][side]["o2"]),
                        B["P"](*B["cols"][side]["o2t"]), A["P"](*A["cols"][side]["o2t"]),
                        face_dir=mul(A["r"], -sg))
                ta = A["sides"][side]["transition"]; tb = B["sides"][side]["transition"]
                for row_t in (ta, tb):
                    pass
                if ta["kind"] in ("contencao", "borda_queda") or tb["kind"] in ("contencao", "borda_queda"):
                    oa, za = A["cols"][side]["o4"]; ob, zb = B["cols"][side]["o4"]
                    top_a = max(za, ta["z_end"]) + (1.0 if ta["kind"] == "borda_queda" else 0)
                    top_b = max(zb, tb["z_end"]) + (1.0 if tb["kind"] == "borda_queda" else 0)
                    meshes["lateral"].quad(A["P"](oa, za), B["P"](ob, zb),
                                           B["P"](ob, top_b), A["P"](oa, top_a),
                                           face_dir=mul(A["r"], -sg))
        # concordância também é chão de colisão (sem parede invisível)
        for i in range(len(rows) - 1):
            A, B = rows[i], rows[i + 1]
            for side, sg in (("left", -1.0), ("right", 1.0)):
                _add_transition_quad(meshes["transition"], A, B, side, sg)
    else:
        for side in ("left", "right"):
            strip(meshes["carriageway"], "crown", "o1", side)
            strip(meshes["gutter"], "o1", "o2", side)
            strip(meshes["curb_top"], "o2t", "o3", side)
        for i in range(len(rows) - 1):
            A, B = rows[i], rows[i + 1]
            for side, sg in (("left", -1.0), ("right", 1.0)):
                ramp_zone = A["cols"][side]["hx"] < PARAMS["curb_height_m"] - 1e-6 or \
                    B["cols"][side]["hx"] < PARAMS["curb_height_m"] - 1e-6
                m = meshes["ramp"] if ramp_zone else meshes["sidewalk"]
                m.quad(A["P"](*A["cols"][side]["o3"]), B["P"](*B["cols"][side]["o3"]),
                       B["P"](*B["cols"][side]["o4"]), A["P"](*A["cols"][side]["o4"]))
                ha, hb = A["cols"][side]["h"], B["cols"][side]["h"]
                if ha > 1e-6 or hb > 1e-6:
                    meshes["curb_face"].quad(
                        A["P"](*A["cols"][side]["o2"]), B["P"](*B["cols"][side]["o2"]),
                        B["P"](*B["cols"][side]["o2t"]), A["P"](*A["cols"][side]["o2t"]),
                        face_dir=mul(A["r"], -sg))
                _add_transition_quad(meshes["transition"], A, B, side, sg,
                                     wall=meshes["retaining"])
    if report is not None and not collision:
        for row in rows:
            for side in ("left", "right"):
                tr = row["sides"][side]["transition"]
                report.setdefault(tr["kind"], 0)
                report[tr["kind"]] += 1
    return rows


def _add_transition_quad(mesh, A, B, side, sg, wall=None):
    ta = A["sides"][side]["transition"]; tb = B["sides"][side]["transition"]
    if ta["tw"] <= 0 or tb["tw"] <= 0:
        return
    oa, za = A["cols"][side]["o4"]; ob, zb = B["cols"][side]["o4"]
    a5 = A["P"](oa + sg * ta["tw"] / A["miter"], ta["z_end"])
    b5 = B["P"](ob + sg * tb["tw"] / B["miter"], tb["z_end"])
    a4 = A["P"](oa, za); b4 = B["P"](ob, zb)
    steep = ta["kind"] in ("contencao", "borda_queda") or tb["kind"] in ("contencao", "borda_queda")
    if steep and wall is not None:
        wall.quad(a4, b4, b5, a5, face_dir=mul(A["r"], -sg))
    else:
        mesh.quad(a4, b4, b5, a5)


# --------------------------------------------------------- polígono de nó
def ear_clip(poly):
    """Triangula polígono simples CCW (lista de (x,z)). Índices."""
    idx = list(range(len(poly)))
    area = sum(cross(poly[i], poly[(i + 1) % len(poly)]) for i in range(len(poly)))
    if area < 0:
        idx.reverse()
    tris = []
    guard = 0
    while len(idx) > 3 and guard < 10000:
        guard += 1
        n = len(idx)
        for k in range(n):
            i0, i1, i2 = idx[(k - 1) % n], idx[k], idx[(k + 1) % n]
            a, b, c = poly[i0], poly[i1], poly[i2]
            if cross(sub(b, a), sub(c, b)) <= 1e-10:
                continue
            ok = True
            for j in idx:
                if j in (i0, i1, i2):
                    continue
                p = poly[j]
                if (cross(sub(b, a), sub(p, a)) > 0 and cross(sub(c, b), sub(p, b)) > 0
                        and cross(sub(a, c), sub(p, c)) > 0):
                    ok = False
                    break
            if ok:
                tris.append((i0, i1, i2))
                idx.pop(k)
                break
        else:
            raise StreetError("polígono de cruzamento não triangulável")
    if len(idx) == 3:
        tris.append(tuple(idx))
    return tris


def build_junction(j, jg, chains, ends, prof_of, elev, meshes, cmeshes, sampler,
                   footprints, nav, crossings, allow_fallback=False):
    """Polígono único de pista + esquinas (meio-fio, calçada, concordância)."""
    P = PARAMS
    J = jg["J"]
    arms = jg["arms"]
    n = len(arms)
    # pontos da boca de cada braço, do lado n- (esq. do braço) ao n+ (dir.)
    mouths = []
    for arm in arms:
        ch = chains[arm["chain"]]
        rows = ends[(arm["chain"], arm["end"])]
        row = rows[0] if arm["end"] == "start" else rows[-1]
        # lado do braço -> lado da cadeia
        ln = arm_side(ch, j, "left")
        rn_ = arm_side(ch, j, "right")
        c = row["cols"]
        pts = [row["P"](*c[ln]["o2"]), row["P"](*c[ln]["o1"]), row["P"](*c["crown"]),
               row["P"](*c[rn_]["o1"]), row["P"](*c[rn_]["o2"])]
        side_cols = {"left": c[ln], "right": c[rn_]}
        side_info = {"left": row["sides"][ln], "right": row["sides"][rn_]}
        mouths.append({"pts": pts, "row": row, "cols": side_cols, "info": side_info,
                       "ln": ln, "rn": rn_})
    boundary = []          # (x, y, z) CCW
    corner_paths = []
    mouth_keys = set()
    # convergência aguda em que as bocas vizinhas ainda se cruzam no recuo:
    # as duas pistas seguem como uma superfície só (lado aberto + solda);
    # o contorno passa de uma boca à outra no ponto de cruzamento, sem esquina
    splice = {}
    if allow_fallback:
        for k in range(n):
            if jg["corners"][k]["kind"] != "gore":
                continue
            pa_ = mouths[k]["pts"]; pb_ = mouths[(k + 1) % n]["pts"]
            hit = None
            for i in range(len(pa_) - 2, -1, -1):
                a0 = (pa_[i][0], pa_[i][2]); a1 = (pa_[i + 1][0], pa_[i + 1][2])
                for jj in range(len(pb_) - 1):
                    b0 = (pb_[jj][0], pb_[jj][2]); b1 = (pb_[jj + 1][0], pb_[jj + 1][2])
                    r_ = sub(a1, a0); s_ = sub(b1, b0)
                    den = cross(r_, s_)
                    if abs(den) < 1e-9:
                        continue
                    t = cross(sub(b0, a0), s_) / den
                    u = cross(sub(b0, a0), r_) / den
                    if 0.0 < t < 1.0 and 0.0 < u < 1.0:
                        X = add(a0, mul(r_, t))
                        ya = lerp(pa_[i][1], pa_[i + 1][1], t); yb = lerp(pb_[jj][1], pb_[jj + 1][1], u)
                        hit = (i, jj, (X[0], (ya + yb) / 2, X[1]))
                        break
                if hit:
                    break
            if hit:
                splice[k] = hit
    for k in range(n):
        A = arms[k]; m = mouths[k]
        lo = splice[(k - 1) % n][1] + 1 if (k - 1) % n in splice else 0
        hi = splice[k][0] + 1 if k in splice else len(m["pts"])
        boundary += m["pts"][lo:hi]
        mouth_keys.update((_r(q[0]), _r(q[2])) for q in m["pts"])
        if k in splice:
            boundary.append(splice[k][2])
            continue
        corner = jg["corners"][k]
        B = arms[(k + 1) % n]; mb = mouths[(k + 1) % n]
        pa = m["pts"][-1]; pb = mb["pts"][0]
        za, zb = pa[1], pb[1]
        nA = right_of(A["u"]); nB = mul(right_of(B["u"]), -1.0)
        path = []   # (x, z, outward_dir)
        if corner["kind"] == "fillet":
            C = corner["center"]; R = corner["radius_m"]
            TA = add(add(J, mul(A["u"], corner["tA"])), mul(nA, A["W"] / 2))
            TB = add(add(J, mul(B["u"], corner["tB"])), mul(nB, B["W"] / 2))
            path.append(((pa[0], pa[2]), nA))
            for q in _segment_points((pa[0], pa[2]), TA, 0.5)[1:]:
                path.append((q, nA))
            a0 = math.atan2(TA[1] - C[1], TA[0] - C[0])
            a1 = math.atan2(TB[1] - C[1], TB[0] - C[0])
            da = a1 - a0
            while da > math.pi:
                da -= 2 * math.pi
            while da < -math.pi:
                da += 2 * math.pi
            steps = max(2, int(math.ceil(abs(da) * R / 0.5)), int(math.ceil(abs(da) / (math.pi / 16))))
            for i in range(1, steps):
                ang = a0 + da * i / steps
                q = (C[0] + R * math.cos(ang), C[1] + R * math.sin(ang))
                path.append((q, unit(sub(C, q))))
            seg = _segment_points(TB, (pb[0], pb[2]), 0.5)
            for q in seg[:-1]:
                path.append((q, nB))
            path.append(((pb[0], pb[2]), nB))
        else:
            seg = _segment_points((pa[0], pa[2]), (pb[0], pb[2]), 0.5)
            for i, q in enumerate(seg):
                f = i / (len(seg) - 1)
                d = unit(add(mul(nA, 1 - f), mul(nB, f))) if norm(add(mul(nA, 1 - f), mul(nB, f))) > 1e-6 else nA
                path.append((q, d))
        # comprimento para interpolar cotas da sarjeta
        cum = [0.0]
        for i in range(1, len(path)):
            cum.append(cum[-1] + norm(sub(path[i][0], path[i - 1][0])))
        Ltot = cum[-1] or 1.0
        gpts = []
        for i, (q, d) in enumerate(path):
            f = cum[i] / Ltot
            gpts.append((q, d, lerp(za, zb, f), f))
        for (q, d, z, f) in gpts[1:-1]:
            boundary.append((q[0], z, q[1]))
        corner_paths.append({"k": k, "pts": gpts, "A": m, "B": mb, "corner": corner})
    # pista do cruzamento: leque a partir do nó se estrelado, senão ear-clip
    poly2 = [(p[0], p[2]) for p in boundary]
    # remove duplicados consecutivos
    clean = []
    for i, p in enumerate(boundary):
        is_mouth = (_r(p[0]), _r(p[2])) in mouth_keys
        if clean and norm(sub((p[0], p[2]), (clean[-1][0], clean[-1][2]))) < P["boundary_merge_m"]:
            if is_mouth and (_r(clean[-1][0]), _r(clean[-1][2])) not in mouth_keys:
                clean[-1] = p
            continue
        clean.append(p)
    if norm(sub((clean[0][0], clean[0][2]), (clean[-1][0], clean[-1][2]))) < 1e-4:
        clean.pop()
    boundary = clean
    poly2 = [(p[0], p[2]) for p in boundary]
    zJ = elev[j]
    cxz = find_star_center(poly2, J)
    star = cxz is not None
    center = (cxz[0], zJ, cxz[1]) if star else (J[0], zJ, J[1])
    if star:
        tris = harmonic_polar_patch(center, boundary, P["junction_rings"])
    else:
        try:
            tris = [(boundary[a], boundary[b], boundary[c]) for a, b, c in ear_clip(poly2)]
        except StreetError:
            if not allow_fallback:
                raise
            tris = junction_strip_fallback(J, zJ, mouths)
            for mesh in (meshes["intersection"], cmeshes["intersection"]):
                for t in tris:
                    mesh.tri(*t)
            for k in range(n):
                a_ = mouths[k]["pts"][-1]; b_ = mouths[(k + 1) % n]["pts"][0]
                nav["corners"].append({"junction": j, "corner": k, "unbuilt": True,
                                       "position": [_r((a_[0] + b_[0]) / 2), _r((a_[1] + b_[1]) / 2), _r((a_[2] + b_[2]) / 2)],
                                       "from_arm": arms[k]["chain"] + "|" + arms[k]["end"] + "|right",
                                       "to_arm": arms[(k + 1) % n]["chain"] + "|" + arms[(k + 1) % n]["end"] + "|left"})
            ret = {"boundary_vertices": len(boundary), "star_fan": False, "patch_center_offset_m": None,
                   "fallback": "faixas_ate_o_no"}
            if os.environ.get("BOAS_DIAG"):
                ret["diag_boundary"] = [[_r(p[0]), _r(p[1]), _r(p[2])] for p in boundary]
                ret["diag_mouth_keys"] = sorted([list(k) for k in mouth_keys])
                ret["diag_corners"] = [c["kind"] for c in jg["corners"]]
            return ret
    for mesh in (meshes["intersection"], cmeshes["intersection"]):
        for t in tris:
            mesh.tri(*t)
    # esquinas: meio-fio, calçada, concordância
    h = P["curb_height_m"]
    for cp in corner_paths:
        A, B = cp["A"], cp["B"]
        swA = A["info"]["right"]["sw"]; swB = B["info"]["left"]["sw"]
        trA = A["info"]["right"]["transition"]; trB = B["info"]["left"]["transition"]
        corner = cp["corner"]
        ring = []
        npts = len(cp["pts"])
        for i, (q, d, z, f) in enumerate(cp["pts"]):
            sw = lerp(swA, swB, f)
            if corner["kind"] == "fillet":
                Cc = corner["center"]
                dist = norm(sub(Cc, q))
                if d != right_of((0, 0)) and dist > 1e-6 and abs(dist - corner["radius_m"]) < 1e-3:
                    sw = min(sw, max(dist - 0.25, 0.3))
            zb_ = z
            h = curb_height_at_point(q, (arms[cp["k"]]["chain"], arms[(cp["k"] + 1) % n]["chain"]),
                                     chains, crossings)
            o2t = add(q, mul(d, P["curb_batter_m"]))
            o3 = add(q, mul(d, P["curb_batter_m"] + P["curb_top_m"]))
            o4 = add(q, mul(d, sw))
            z2t = zb_ + h
            z3 = z2t + P["sidewalk_crossfall"] * P["curb_top_m"]
            z4 = z2t + P["sidewalk_crossfall"] * (sw - P["curb_batter_m"])
            if i == 0:
                tr = trA; z4 = A["cols"]["right"]["o4"][1]; z3 = A["cols"]["right"]["o3"][1]
                z2t = A["cols"]["right"]["o2t"][1]
            elif i == npts - 1:
                tr = trB; z4 = B["cols"]["left"]["o4"][1]; z3 = B["cols"]["left"]["o3"][1]
                z2t = B["cols"]["left"]["o2t"][1]
            else:
                tw = lerp(trA["tw"], trB["tw"], f)
                fp = ray_to_footprints(o4, d, footprints, 6.0)
                if fp <= P["facade_contact_m"] or tw <= 0:
                    tr = {"kind": "fachada", "tw": 0.0, "z_end": z4}
                else:
                    tw = min(tw, max(0.0, fp - 0.05))
                    q5 = add(o4, mul(d, tw))
                    z5 = sampler.top(q5[0], q5[1])
                    tr = {"kind": "concordancia" if z5 is not None else "sem_terreno",
                          "tw": tw if z5 is not None else 0.0,
                          "z_end": z5 if z5 is not None else z4}
                    if z5 is not None and _RUNTIME.get("steep") and \
                            abs(z5 - z4) > P["transition_max_slope"] * tw + 1e-6:
                        # mesma regra das vias: rampa acima do limite vira
                        # contenção/borda (muro + parede), nunca face quase vertical
                        tr = {"kind": "contencao" if z5 > z4 else "borda_queda", "tw": 0.0, "z_end": z5}
            ring.append({"g": (q[0], zb_, q[1]), "t": (o2t[0], z2t, o2t[1]),
                         "o3": (o3[0], z3, o3[1]), "o4": (o4[0], z4, o4[1]),
                         "d": d, "tr": tr})
        for i in range(len(ring) - 1):
            a, b = ring[i], ring[i + 1]
            ha = a["t"][1] - a["g"][1]; hb = b["t"][1] - b["g"][1]
            if ha > 1e-6 or hb > 1e-6:
                meshes["curb_face"].quad(a["g"], b["g"], b["t"], a["t"], face_dir=mul(a["d"], -1))
            if ha > 0.05 or hb > 0.05:
                cmeshes["lateral"].quad(a["g"], b["g"], b["t"], a["t"], face_dir=mul(a["d"], -1))
            lowered = ha < P["curb_height_m"] - 1e-6 or hb < P["curb_height_m"] - 1e-6
            meshes["curb_top"].quad(a["t"], b["t"], b["o3"], a["o3"])
            (meshes["ramp"] if lowered else meshes["sidewalk"]).quad(a["o3"], b["o3"], b["o4"], a["o4"])
            cmeshes["sidewalk"].quad(a["t"], b["t"], b["o4"], a["o4"])
            steep_k = ("contencao", "borda_queda")
            if _RUNTIME.get("steep") and (a["tr"]["kind"] in steep_k or b["tr"]["kind"] in steep_k):
                ta = a["tr"]["z_end"] if a["tr"]["kind"] in steep_k else a["o4"][1]
                tb = b["tr"]["z_end"] if b["tr"]["kind"] in steep_k else b["o4"][1]
                top_a = max(a["o4"][1], ta) + (1.0 if a["tr"]["kind"] == "borda_queda" else 0.0)
                top_b = max(b["o4"][1], tb) + (1.0 if b["tr"]["kind"] == "borda_queda" else 0.0)
                wq = (a["o4"], b["o4"], (b["o4"][0], top_b, b["o4"][2]), (a["o4"][0], top_a, a["o4"][2]))
                meshes["retaining"].quad(*wq, face_dir=mul(a["d"], -1))
                cmeshes["lateral"].quad(*wq, face_dir=mul(a["d"], -1))
            elif a["tr"]["tw"] > 0 and b["tr"]["tw"] > 0:
                a5 = add((a["o4"][0], a["o4"][2]), mul(a["d"], a["tr"]["tw"]))
                b5 = add((b["o4"][0], b["o4"][2]), mul(b["d"], b["tr"]["tw"]))
                q = (a["o4"], b["o4"], (b5[0], b["tr"]["z_end"], b5[1]),
                     (a5[0], a["tr"]["z_end"], a5[1]))
                meshes["transition"].quad(*q)
                cmeshes["transition"].quad(*q)
        mid = ring[len(ring) // 2]
        nav_mid = lerp2((mid["o3"][0], mid["o3"][2]), (mid["o4"][0], mid["o4"][2]), 0.5)
        nav["corners"].append({"junction": j, "corner": cp["k"],
                               "position": [_r(nav_mid[0]), _r(mid["o4"][1]), _r(nav_mid[1])],
                               "from_arm": arms[cp["k"]]["chain"] + "|" + arms[cp["k"]]["end"] + "|right",
                               "to_arm": arms[(cp["k"] + 1) % n]["chain"] + "|" + arms[(cp["k"] + 1) % n]["end"] + "|left"})
    return {"boundary_vertices": len(boundary), "star_fan": star,
            "patch_center_offset_m": _r(norm(sub((center[0], center[2]), J)), 2) if star else None,
            **({"gore_merged_corners": sorted(splice)} if splice else {})}


def junction_strip_fallback(J, zJ, mouths, disc_segments=16):
    """Cruzamento complexo (polígono não simples): cada braço segue em
    faixa da boca até o nó, miolo fechado por disco. Costura exata nas
    bocas; sem raio de esquina nem calçada de esquina (NEEDS_REVIEW)."""
    tris = []
    radius = 0.0
    for m in mouths:
        pts = m["pts"]                      # gutter-, p1-, crown, p1+, gutter+
        # faixa: cada ponto da boca vai até J deslocado lateralmente
        crown = pts[2]
        axis = unit(sub(J, (crown[0], crown[2]))) if norm(sub(J, (crown[0], crown[2]))) > 1e-6 else (1.0, 0.0)
        side = right_of(axis)
        end = []
        for q in pts:
            off = dot(sub((q[0], q[2]), (crown[0], crown[2])), side)
            e = add(J, mul(side, off))
            end.append((e[0], zJ + (q[1] - crown[1]), e[1]))
            radius = max(radius, abs(off))
        for i in range(len(pts) - 1):
            tris.append((pts[i], pts[i + 1], end[i + 1]))
            tris.append((pts[i], end[i + 1], end[i]))
    ring = [(J[0] + radius * math.cos(2 * math.pi * k / disc_segments), zJ,
             J[1] + radius * math.sin(2 * math.pi * k / disc_segments)) for k in range(disc_segments)]
    c = (J[0], zJ, J[1])
    for k in range(disc_segments):
        tris.append((c, ring[k], ring[(k + 1) % disc_segments]))
    return tris


def _is_star(poly, c):
    n = len(poly)
    return all(cross(sub(poly[i], c), sub(poly[(i + 1) % n], c)) > 1e-6 for i in range(n))


def find_star_center(poly, J, radius=4.0, step=0.25):
    """Ponto do núcleo de visibilidade do polígono mais próximo do nó
    (determinístico: varredura em grade ordenada por distância)."""
    if _is_star(poly, J):
        return J
    cand = []
    k = int(radius / step)
    for i in range(-k, k + 1):
        for j in range(-k, k + 1):
            d = math.hypot(i * step, j * step)
            if d <= radius:
                cand.append((round(d, 6), i, j))
    cand.sort()
    for d, i, j in cand:
        c = (J[0] + i * step, J[1] + j * step)
        if _is_star(poly, c):
            return c
    return None


def harmonic_polar_patch(center, boundary, rings):
    """Superfície única do cruzamento: anéis polares entre o nó e o
    contorno (bocas dos braços + raios de esquina), cotas internas por
    relaxação harmônica (pesos 1/d) com o contorno fixo. Concordância de
    nível sem dobra e sem leque de triângulos íngremes."""
    nb = len(boundary)
    cx, cz = center[0], center[2]
    xz = {}
    z = {}
    for i, b in enumerate(boundary):
        for r in range(1, rings + 1):
            f = r / rings
            xz[(i, r)] = (cx + (b[0] - cx) * f, cz + (b[2] - cz) * f)
            z[(i, r)] = b[1] if r == rings else lerp(center[1], b[1], f)
    xz["c"] = (cx, cz)
    z["c"] = center[1]

    def nbrs(k):
        if k == "c":
            return [(i, 1) for i in range(nb)]
        i, r = k
        out = [((i - 1) % nb, r), ((i + 1) % nb, r), (i, r + 1)]
        out.append("c" if r == 1 else (i, r - 1))
        return out
    inner = ["c"] + [(i, r) for i in range(nb) for r in range(1, rings)]
    W = {}
    for k in inner:
        ws = []
        for q in nbrs(k):
            d = math.hypot(xz[k][0] - xz[q][0], xz[k][1] - xz[q][1])
            ws.append((q, 1.0 / max(d, 0.05)))
        W[k] = ws
    for _ in range(400):
        delta = 0.0
        for k in inner:
            num = sum(w * z[q] for q, w in W[k])
            den = sum(w for _, w in W[k])
            v = num / den
            delta = max(delta, abs(v - z[k]))
            z[k] = v
        if delta < 1e-5:
            break

    def P3(k):
        return (xz[k][0], z[k], xz[k][1])
    tris = []
    for i in range(nb):
        j = (i + 1) % nb
        tris.append((P3("c"), P3((i, 1)), P3((j, 1))))
        for r in range(1, rings):
            a, b, c, d = (i, r), (j, r), (j, r + 1), (i, r + 1)
            tris.append((P3(a), P3(b), P3(c)))
            tris.append((P3(a), P3(c), P3(d)))
    return tris


def surface_grade_grid(mesh_json, step=0.5, base=1.0):
    """Rampa máxima medida por diferenças finitas (base de 1 m) sobre a
    superfície — o que roda/pé sentem; ignora lascas de centímetros."""
    smp = SurfaceSampler([mesh_json], cell=2.0)
    p = mesh_json["positions"]
    xs = p[0::3]; zs = p[2::3]
    if not xs:
        return 0.0, None
    worst, at = 0.0, None
    h = base / 2
    seen = set()
    # grade de `step` só dentro das caixas dos triângulos (não da área toda)
    for tri in mesh_triangles(mesh_json):
        for gx in range(int(math.floor(min(v[0] for v in tri) / step)), int(math.floor(max(v[0] for v in tri) / step)) + 1):
            for gz in range(int(math.floor(min(v[2] for v in tri) / step)), int(math.floor(max(v[2] for v in tri) / step)) + 1):
                if (gx, gz) in seen:
                    continue
                seen.add((gx, gz))
                x, z = gx * step, gz * step
                c = smp.top(x, z)
                if c is None:
                    continue
                xa, xb = smp.top(x - h, z), smp.top(x + h, z)
                za, zb = smp.top(x, z - h), smp.top(x, z + h)
                if None not in (xa, xb, za, zb):
                    g = math.hypot((xb - xa) / base, (zb - za) / base)
                    if g > worst:
                        worst, at = g, (_r(x, 2), _r(z, 2))
    return worst, at


def surface_max_slope(mesh_json):
    worst = 0.0
    for a, b, c in mesh_triangles(mesh_json):
        ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
        nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx
        if abs(ny) < 1e-9:
            continue
        a2 = abs((b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])) / 2
        if a2 < 0.01:       # lascas de recorte não definem rampa
            continue
        worst = max(worst, math.hypot(nx, nz) / abs(ny))
    return worst


def _trim_polyline(pts, d, at_start):
    seq = pts if at_start else pts[::-1]
    acc = 0.0
    for i in range(1, len(seq)):
        seg = math.dist(seq[i - 1], seq[i])
        if acc + seg >= d and seg > 1e-9:
            t = (d - acc) / seg
            q = [_r(seq[i - 1][k] + (seq[i][k] - seq[i - 1][k]) * t) for k in range(3)]
            out = [q] + seq[i:]
            return out if at_start else out[::-1]
        acc += seg
    return pts


def _clone_mesh(m):
    c = Mesh(m.role, m.layer, m.material)
    c.pos = list(m.pos); c.idx = list(m.idx); c.tags = list(m.tags); c.keymap = dict(m.keymap)
    return c


def _drop_tags(m, tags):
    out = Mesh(m.role, m.layer, m.material)
    for k in range(0, len(m.idx), 3):
        if m.tags[k // 3] in tags:
            continue
        Mesh.current_tag = m.tags[k // 3]
        out.tri(*[m.pos[i] for i in m.idx[k:k + 3]])
    return out


def terrain_grade_at(sampler, x, z, base=3.0):
    """Inclinação do terreno de referência num ponto (diferenças centrais
    com base de 2*base m)."""
    zx0 = sampler.top(x - base, z); zx1 = sampler.top(x + base, z)
    zz0 = sampler.top(x, z - base); zz1 = sampler.top(x, z + base)
    if None in (zx0, zx1, zz0, zz1):
        return None
    return math.hypot((zx1 - zx0) / (2 * base), (zz1 - zz0) / (2 * base))


def _decide_blocked(vis, junctions_rep, jgeo, ends, chains, already, raw=None, terrain=None):
    """Cruzamento sem concordância jogável (rampa acima do limite dos
    braços ou boca sem apoio na pista final) é bloqueado com evidência."""
    jm = vis["intersection"]
    by_tag = {}
    for k in range(0, len(jm.idx), 3):
        by_tag.setdefault(jm.tags[k // 3], []).append(k)
    road_now = SurfaceSampler([vis[r].to_json() for r in ("carriageway", "gutter", "intersection")])
    out = []
    for jr in junctions_rep:
        if jr["node_id"] in already:
            continue
        ks = by_tag.get("junction:" + jr["node_id"], [])
        sub_m = {"positions": [c for k in ks for i in jm.idx[k:k + 3] for c in jm.pos[i]],
                 "indices": list(range(3 * len(ks)))}
        slope, at = surface_grade_grid(sub_m) if ks else (0.0, None)
        seam_bad = 0
        for arm in jgeo[jr["node_id"]]["arms"]:
            rows = ends[(arm["chain"], arm["end"])]
            row = rows[0] if arm["end"] == "start" else rows[-1]
            cc = row["cols"]
            tq = (-row["r"][1], row["r"][0])      # tangente do eixo na boca
            for key in (cc["left"]["o1"], cc["crown"], cc["right"]["o1"]):
                q = row["P"](*key)
                # continuidade através da linha de boca: chão dos dois lados
                # (braço e cruzamento) na mesma cota, a 5 cm da linha
                ha = road_now.heights(q[0] + tq[0] * 0.05, q[2] + tq[1] * 0.05)
                hb = road_now.heights(q[0] - tq[0] * 0.05, q[2] - tq[1] * 0.05)
                ok = False
                win = PARAMS["open_side_level_m"] + 0.2
                ha = [t for t in (ha or []) if abs(t[0] - q[1]) <= win]
                hb = [t for t in (hb or []) if abs(t[0] - q[1]) <= win]
                if ha and hb:
                    # na linha da emenda, todas as superfícies na mesma cota
                    hq = [t[0] for t in road_now.heights(q[0], q[2]) if abs(t[0] - q[1]) <= win]
                    ok = bool(hq) and max(hq) - min(hq) <= 0.03
                if not ok:
                    seam_bad += 1
                    if os.environ.get("BOAS_DIAG") and raw is not None:
                        dg = {"q": [_r(v) for v in q], "chain": arm["chain"], "end": arm["end"],
                              "side_a": [_r(h) for h, _ in (ha or [])], "side_b": [_r(h) for h, _ in (hb or [])]}
                        for rr in ("intersection", "carriageway", "gutter", "curb_top", "sidewalk", "transition"):
                            hh = SurfaceSampler([raw[rr].to_json()]).heights(q[0], q[2])
                            if hh:
                                dg["raw_" + rr] = [_r(h) for h, _ in hh]
                            hh = SurfaceSampler([vis[rr].to_json()]).heights(q[0], q[2])
                            if hh:
                                dg["res_" + rr] = [_r(h) for h, _ in hh]
                        jr.setdefault("mouth_diag", []).append(dg)
        arm_lim = max([((chains[a["chain"]].get("grade_override") or {}).get("limit") or 0.0)
                       for a in jgeo[jr["node_id"]]["arms"]] + [0.0])
        slope_lim = max(PARAMS["intersection_slope_max"], arm_lim + 0.02)
        if terrain is not None and slope > slope_lim:
            # encosta real: o cruzamento acompanha a referência (como as
            # vias), nunca mais íngreme que o terreno ali nem acima do teto.
            # Referência = greide do terreno ao longo dos braços junto ao nó
            gs = [terrain.get((a["chain"], a["end"])) for a in jgeo[jr["node_id"]]["arms"]]
            gs = [g for g in gs if g is not None]
            tg = max(gs) if gs else None
            if tg is not None:
                real_lim = min(PARAMS["junction_real_grade_cap"], tg + PARAMS["junction_real_grade_margin"])
                if real_lim > slope_lim:
                    jr["terrain_grade_at_max"] = _r(tg, 3)
                    jr["slope_limit_basis"] = "KEEP_REAL_REFERENCE"
                    slope_lim = real_lim
        jr["max_slope"] = _r(slope, 3)
        jr["slope_limit"] = _r(slope_lim, 3)
        jr["mouth_points_unsupported"] = seam_bad
        if (slope > slope_lim or seam_bad) and os.environ.get("BOAS_DIAG"):
            jr["raw_tris"] = [[[_r(v) for v in jm.pos[i]] for i in jm.idx[k:k + 3]] for k in ks]
        if slope > slope_lim or seam_bad:
            out.append({"node_id": jr["node_id"], "max_slope": _r(slope, 3), "slope_limit": _r(slope_lim, 3),
                        "max_slope_at": at, "mouth_points_unsupported": seam_bad,
                        "triangulation": jr["triangulation"], "classification": "NEEDS_REVIEW",
                        "reason": "cruzamento sem concordância jogável (rampa/costura): superfície removida, sem ponte/túnel inventado"})
    return out


def _segment_points(a, b, step):
    L = norm(sub(b, a))
    n = max(1, int(math.ceil(L / step)))
    return [lerp2(a, b, i / n) for i in range(n + 1)]


# ------------------------------------------------ pistas encostadas
class BuiltRoadIndex:
    """Índice da pista efetivamente construída de cada cadeia (trecho
    [s0, s1] entre recuos). Responde quais pistas cobrem um ponto em planta
    e a cota de projeto de cada uma ali (seção: abaulamento + sarjeta)."""

    def __init__(self, chains, ranges, profs, cell=8.0):
        self.cell = cell
        self.grid = {}
        self.chains = {c["id"]: c for c in chains}
        self.ranges = ranges
        self.profs = profs
        for c in chains:
            s0, s1 = ranges[c["id"]]
            pl = c["polyline"]
            hw = c["width_m"] / 2
            for i in range(len(pl.pts) - 1):
                ca, cb = pl.cum[i], pl.cum[i + 1]
                if cb < s0 or ca > s1:
                    continue
                a, b = pl.pts[i], pl.pts[i + 1]
                rec = (c["id"], a, b, ca, cb - ca, hw, max(s0, ca), min(s1, cb))
                x0 = int(math.floor((min(a[0], b[0]) - hw) / cell)); x1 = int(math.floor((max(a[0], b[0]) + hw) / cell))
                z0 = int(math.floor((min(a[1], b[1]) - hw) / cell)); z1 = int(math.floor((max(a[1], b[1]) + hw) / cell))
                for gx in range(x0, x1 + 1):
                    for gz in range(z0, z1 + 1):
                        self.grid.setdefault((gx, gz), []).append(rec)

    def covers(self, x, z, margin=0.0):
        """{chain: (dist_lateral, s)} das pistas que cobrem (x, z)."""
        out = {}
        for cid, a, b, ca, L, hw, sa, sb in self.grid.get((int(math.floor(x / self.cell)), int(math.floor(z / self.cell))), ()):
            ab = (b[0] - a[0], b[1] - a[1])
            t = ((x - a[0]) * ab[0] + (z - a[1]) * ab[1]) / (L * L)
            sq = ca + t * L
            if sq < sa - 1e-6 or sq > sb + 1e-6:
                continue
            t = max(0.0, min(1.0, t))
            qx, qz = a[0] + ab[0] * t, a[1] + ab[1] * t
            d = math.hypot(x - qx, z - qz)
            if d <= hw - margin + 1e-9:
                if cid not in out or d < out[cid][0]:
                    out[cid] = (d, ca + t * L)
        return out

    def height(self, cid, s, d):
        P = PARAMS
        c = self.chains[cid]
        W = c["width_m"]; G = P["gutter_width_m"]
        z0 = profile_at(self.profs[cid], s)
        a = min(abs(d), W / 2)
        if a <= W / 2 - G:
            return z0 - P["crown_crossfall"] * a
        z1 = z0 - P["crown_crossfall"] * (W / 2 - G)
        return z1 - P["gutter_drop_m"] * (a - (W / 2 - G)) / G


def open_side_runs(chain, s0, s1, sg, index, own_prof, step=0.5):
    """Trechos em que a linha de meio-fio de um lado cai sobre a pista
    construída de outra cadeia no mesmo nível (pistas encostadas ou
    sobrepostas): ali o lado é aberto (sem meio-fio/calçada/parede).
    Retorna lista de (sa, sb) já com fechamento de lacunas curtas."""
    P = PARAMS
    pl = chain["polyline"]
    W = chain["width_m"]
    n = max(1, int(math.ceil((s1 - s0) / step)))
    flags = []
    for i in range(n + 1):
        s = s0 + (s1 - s0) * i / n
        p, t, r, miter = pl.frame(s)
        q = add(p, mul(r, sg * (W / 2) * miter))
        z_self = profile_at(own_prof, s) - P["crown_crossfall"] * (W / 2 - P["gutter_width_m"]) - P["gutter_drop_m"]
        hit = False
        for cid, (d, so) in index.covers(q[0], q[1], margin=P["open_side_margin_m"]).items():
            if cid == chain["id"]:
                continue
            if abs(index.height(cid, so, d) - z_self) <= P["open_side_level_m"]:
                hit = True
                break
        flags.append((s, hit))
    runs = []
    cur = None
    for s, h in flags:
        if h and cur is None:
            cur = [s, s]
        elif h:
            cur[1] = s
        elif cur is not None:
            runs.append(cur); cur = None
    if cur is not None:
        runs.append(cur)
    merged = []
    for r_ in runs:
        if merged and r_[0] - merged[-1][1] <= P["open_side_gap_close_m"]:
            merged[-1][1] = r_[1]
        else:
            merged.append(list(r_))
    return [(a, b) for a, b in merged if b - a >= P["open_side_min_run_m"]]


def open_factor(runs, s):
    """1 dentro do trecho aberto; rampa 1:12 do meio-fio fora dele."""
    ramp = PARAMS["curb_height_m"] / PARAMS["ramp_slope"]
    f = 0.0
    for a, b in runs:
        if a <= s <= b:
            return 1.0
        d = a - s if s < a else s - b
        if d < ramp:
            f = max(f, 1.0 - d / ramp)
    return f


def blend_shared_road(meshes, index, roles=("intersection", "carriageway", "gutter")):
    """Concordância das pistas encostadas: a cota de todo vértice de pista
    coberto por pistas construídas é a média das cotas de projeto delas,
    pesada pela distância à borda de cada uma. É função só da posição em
    planta, então os dois lados de qualquer emenda recebem a mesma cota
    (sem degrau); na borda de uma pista o peso dela é zero (continuidade).
    Só entram pistas no mesmo nível (níveis distintos ficam como estão)."""
    lvl = PARAMS["open_side_level_m"] + 0.2
    moved = 0
    dmax = 0.0
    for role in roles:
        m = meshes.get(role)
        if m is None:
            continue
        for k, p in enumerate(m.pos):
            cov = index.covers(p[0], p[2])
            if not cov:
                continue
            num = 0.0; den = 0.0; n = 0
            for cid, (d, so) in cov.items():
                h = index.height(cid, so, d)
                if abs(h - p[1]) > lvl:
                    continue
                w = index.chains[cid]["width_m"] / 2 - d
                num += w * h; den += w; n += 1
            if n < 2 and role != "intersection":
                continue
            if n == 0 or den <= 1e-9:
                continue
            y = num / den
            if abs(y - p[1]) > 5e-4:
                dmax = max(dmax, abs(y - p[1]))
                m.pos[k] = (p[0], _r(y), p[2])
                moved += 1
    return moved, dmax


def weld_road_seams(meshes, roles=("intersection", "carriageway", "gutter"), max_dy=0.30, tol=0.005):
    """Solda de emenda entre superfícies de rodagem: (1) remove junções em
    T inserindo, em cada aresta de contorno, os vértices de contorno de
    outras peças que caem sobre ela; (2) iguala a cota dos vértices
    coincidentes em planta (média) quando o desnível é <= max_dy. Acima
    disso o desnível é real (meio-fio/contenção) e fica para o gate."""
    ms = [meshes[r] for r in roles if r in meshes]

    def bkey(p):
        return (round(p[0] / tol), round(p[2] / tol))

    def boundary(m):
        # aresta por índice de vértice (a malha deduplica por posição 3D):
        # emenda com mesma planta e cotas diferentes continua sendo contorno
        cnt = {}
        for k in range(0, len(m.idx), 3):
            for a, b in ((0, 1), (1, 2), (2, 0)):
                ia, ib = m.idx[k + a], m.idx[k + b]
                e = (ia, ib) if ia <= ib else (ib, ia)
                cnt.setdefault(e, []).append((k, a, b))
        return [v[0] for e, v in cnt.items() if len(v) == 1 and e[0] != e[1]]
    # (1) junções em T
    cell = 2.0
    for _pass in range(2):
        bnd = [(mi, boundary(m)) for mi, m in enumerate(ms)]
        verts = {}
        for mi, edges in bnd:
            m = ms[mi]
            for k, a, b in edges:
                for i in (m.idx[k + a], m.idx[k + b]):
                    p = m.pos[i]
                    verts.setdefault(bkey(p), p)
        grid = {}
        for key, p in verts.items():
            grid.setdefault((int(math.floor(p[0] / cell)), int(math.floor(p[2] / cell))), []).append(p)
        changed = False
        for mi, edges in bnd:
            m = ms[mi]
            splits = {}
            for k, a, b in edges:
                A = m.pos[m.idx[k + a]]; B = m.pos[m.idx[k + b]]
                ex, ez = B[0] - A[0], B[2] - A[2]
                L2 = ex * ex + ez * ez
                if L2 < 1e-8:
                    continue
                gx0 = int(math.floor((min(A[0], B[0]) - tol) / cell)); gx1 = int(math.floor((max(A[0], B[0]) + tol) / cell))
                gz0 = int(math.floor((min(A[2], B[2]) - tol) / cell)); gz1 = int(math.floor((max(A[2], B[2]) + tol) / cell))
                found = []
                for gx in range(gx0, gx1 + 1):
                    for gz in range(gz0, gz1 + 1):
                        for p in grid.get((gx, gz), ()):
                            t = ((p[0] - A[0]) * ex + (p[2] - A[2]) * ez) / L2
                            if t <= 1e-4 or t >= 1 - 1e-4:
                                continue
                            dx = A[0] + ex * t - p[0]; dz = A[2] + ez * t - p[2]
                            if dx * dx + dz * dz <= tol * tol and abs(A[1] + (B[1] - A[1]) * t - p[1]) <= max_dy + 0.2:
                                found.append((t, (p[0], A[1] + (B[1] - A[1]) * t, p[2])))
                if found:
                    found.sort()
                    ded = []
                    for t, q in found:
                        if not ded or (t - ded[-1][0]) * math.sqrt(L2) > tol:
                            ded.append((t, q))
                    splits.setdefault(k, []).append((a, b, ded))
            if not splits:
                continue
            changed = True
            new_idx = []; new_tags = []
            for k in range(0, len(m.idx), 3):
                tag = m.tags[k // 3]
                tri = m.idx[k:k + 3]
                if k not in splits:
                    new_idx += tri; new_tags.append(tag)
                    continue
                polys = [[m.pos[i] for i in tri]]
                # uma aresta dividida por vez (no máx. 3 por triângulo)
                pts = [m.pos[i] for i in tri]
                ring = []
                for e in range(3):
                    ring.append(pts[e])
                    for a, b, ded in splits[k]:
                        if a == e:
                            ring += [q for _, q in ded]
                # leque a partir do vértice oposto à aresta mais dividida
                best = max(splits[k], key=lambda s_: len(s_[2]))
                opp = 3 - best[0] - best[1]
                start = ring.index(pts[opp])
                ring = ring[start:] + ring[:start]
                Mesh.current_tag = tag
                before = len(m.idx)
                saved_idx = m.idx; m.idx = []
                saved_tags = m.tags; m.tags = []
                n0 = (ring[0][0], ring[0][2])
                for i in range(1, len(ring) - 1):
                    # mantém orientação original (para cima)
                    m.tri(ring[0], ring[i], ring[i + 1])
                new_idx += m.idx; new_tags += m.tags
                m.idx = saved_idx; m.tags = saved_tags
            m.idx = new_idx; m.tags = new_tags
        if not changed:
            break
    # (2) vértices de contorno coincidentes em planta (até tol, agrupados
    # por distância, não por arredondamento): mesma posição e mesma cota
    refs = []
    seen_ref = set()
    for mi, m in enumerate(ms):
        for k, a, b in boundary(m):
            for i in (m.idx[k + a], m.idx[k + b]):
                if (mi, i) not in seen_ref:
                    seen_ref.add((mi, i)); refs.append((mi, i))
    parent = list(range(len(refs)))

    def fnd(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]; x = parent[x]
        return x
    cellg = {}
    for n_, (mi, i) in enumerate(refs):
        p = ms[mi].pos[i]
        cellg.setdefault((int(math.floor(p[0] / tol)), int(math.floor(p[2] / tol))), []).append(n_)
    for (gx, gz), lst in cellg.items():
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for n2 in cellg.get((gx + dx, gz + dz), ()):
                    p2 = ms[refs[n2][0]].pos[refs[n2][1]]
                    for n1 in lst:
                        if n1 >= n2:
                            continue
                        p1 = ms[refs[n1][0]].pos[refs[n1][1]]
                        if (p1[0] - p2[0]) ** 2 + (p1[2] - p2[2]) ** 2 <= tol * tol and abs(p1[1] - p2[1]) <= max_dy + 0.2:
                            parent[fnd(n1)] = fnd(n2)
    groups = {}
    for n_ in range(len(refs)):
        groups.setdefault(fnd(n_), []).append(refs[n_])
    welded = 0; dmax = 0.0; kept = 0
    for root, mem in sorted(groups.items()):
        if len(mem) < 2:
            continue
        ps = [ms[mi].pos[i] for mi, i in mem]
        ys = [p[1] for p in ps]
        lo, hi = min(ys), max(ys)
        xs = {(p[0], p[2]) for p in ps}
        if hi - lo <= 5e-4 and len(xs) == 1:
            continue
        if hi - lo > max_dy:
            kept += 1
            continue
        y = _r(sum(ys) / len(ys))
        x0, z0 = min(xs)
        for mi, i in mem:
            ms[mi].pos[i] = (x0, y, z0)
        welded += 1; dmax = max(dmax, hi - lo)
    # piso não tem face vertical: lascas criadas pela solda saem
    for r in roles:
        if r in meshes:
            meshes[r] = _drop_slivers(meshes[r])
    return {"welded_vertices": welded, "max_dy_welded_m": _r(dmax, 3), "seams_kept_over_max": kept}


def drop_mid_road_walls(lateral, visual_faces, road_meshes):
    """Remove parede de colisão e face de meio-fio com pista dos dois lados
    na cota da base (meio-fio de via encostada que ficou dentro da outra
    pista): não existe meio-fio no meio da rua."""
    S = SurfaceSampler([m.to_json() for m in road_meshes])
    removed = 0
    for m in [lateral] + list(visual_faces):
        keep_idx = []; keep_tags = []
        for k in range(0, len(m.idx), 3):
            v = sorted((m.pos[i] for i in m.idx[k:k + 3]), key=lambda q: q[1])
            a, b = v[0], v[1]
            L = math.hypot(b[0] - a[0], b[2] - a[2])
            drop = False
            if L >= 0.02:
                mx, mz = (a[0] + b[0]) / 2, (a[2] + b[2]) / 2
                base = min(a[1], b[1]); top = v[2][1]
                nx, nz = (b[2] - a[2]) / L, -(b[0] - a[0]) / L
                r1 = any(base - 0.05 < h < top - 0.05 for h, _ in S.heights(mx + nx * 0.08, mz + nz * 0.08))
                r2 = any(base - 0.05 < h < top - 0.05 for h, _ in S.heights(mx - nx * 0.08, mz - nz * 0.08))
                drop = r1 and r2
            if drop:
                removed += 1
            else:
                keep_idx += m.idx[k:k + 3]; keep_tags.append(m.tags[k // 3])
        m.idx = keep_idx; m.tags = keep_tags
    return removed


def road_step_audit(road_meshes, tol=0.03, stack=2.5, declared=None):
    """Degrau em borda de pista: aresta de contorno da superfície de
    rodagem com outra superfície de rodagem logo ao lado em outra cota."""
    S = SurfaceSampler([m.to_json() for m in road_meshes])
    cnt = {}
    first = {}
    for m in road_meshes:
        for k in range(0, len(m.idx), 3):
            v = [m.pos[i] for i in m.idx[k:k + 3]]
            for a, b, c in ((0, 1, 2), (1, 2, 0), (2, 0, 1)):
                # chave 3D: emenda com cotas diferentes conta como contorno
                ka = (round(v[a][0], 3), round(v[a][2], 3), round(v[a][1], 3))
                kb = (round(v[b][0], 3), round(v[b][2], 3), round(v[b][1], 3))
                e = (ka, kb) if ka <= kb else (kb, ka)
                cnt[e] = cnt.get(e, 0) + 1
                first.setdefault(e, (v[a], v[b], v[c]))
    length = 0.0; worst = 0.0; worst_at = None; n = 0
    dn = 0; dlen = 0.0
    spots = {}
    for e, c_ in cnt.items():
        if c_ != 1:
            continue
        A, B, C = first[e]
        mx, my, mz = (A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2
        ex, ez = B[0] - A[0], B[2] - A[2]
        L = math.hypot(ex, ez)
        if L < 1e-4:
            continue
        nx, nz = ez / L, -ex / L
        if (C[0] - mx) * nx + (C[2] - mz) * nz > 0:
            nx, nz = -nx, -nz
        hs = S.heights(mx + nx * 0.03, mz + nz * 0.03)
        if not hs:
            continue
        dy = min((h - my for h, _ in hs), key=abs)
        if tol < abs(dy) < stack:
            if declared is not None and declared(mx, mz):
                dn += 1; dlen += L
                continue
            n += 1; length += L
            if abs(dy) > worst:
                worst = abs(dy); worst_at = [_r(mx, 1), _r(mz, 1)]
            if abs(dy) > 0.10:
                key = (int(math.floor(mx / 5.0)), int(math.floor(mz / 5.0)))
                cur = spots.get(key)
                if cur is None or abs(dy) > cur["dy_m"]:
                    spots[key] = {"at": [_r(mx, 1), _r(mz, 1)], "dy_m": _r(abs(dy), 3),
                                  "classification": "NEEDS_REVIEW",
                                  "reason": "vias em cotas diferentes encostadas sem nó comum no OSM: desnível real, não soldado"}
    out = {"edges": n, "length_m": _r(length, 1), "worst_m": _r(worst, 3), "worst_at": worst_at,
           "spots_over_0_10_m": [spots[k] for k in sorted(spots)]}
    if declared is not None:
        out["declared_near_blocked_edges"] = dn
        out["declared_near_blocked_length_m"] = _r(dlen, 1)
    return out


def mid_road_wall_audit(lateral, road_meshes):
    """Parede de colisão com pista dos dois lados abaixo do topo: parede
    invisível no meio da rua."""
    S = SurfaceSampler([m.to_json() for m in road_meshes])
    seen = set(); length = 0.0; n = 0; at = None
    for k in range(0, len(lateral.idx), 3):
        v = sorted((lateral.pos[i] for i in lateral.idx[k:k + 3]), key=lambda q: q[1])
        a, b = v[0], v[1]
        L = math.hypot(b[0] - a[0], b[2] - a[2])
        if L < 0.05:
            continue
        key = (round(a[0], 2), round(a[2], 2), round(b[0], 2), round(b[2], 2))
        if key in seen:
            continue
        seen.add(key)
        mx, mz = (a[0] + b[0]) / 2, (a[2] + b[2]) / 2
        base = min(a[1], b[1]); top = v[2][1]
        nx, nz = (b[2] - a[2]) / L, -(b[0] - a[0]) / L
        r1 = any(base - 0.05 < h < top - 0.05 for h, _ in S.heights(mx + nx * 0.08, mz + nz * 0.08))
        r2 = any(base - 0.05 < h < top - 0.05 for h, _ in S.heights(mx - nx * 0.08, mz - nz * 0.08))
        if r1 and r2:
            n += 1; length += L; at = at or [_r(mx, 1), _r(mz, 1)]
    return {"walls": n, "length_m": _r(length, 1), "example_at": at}


# ----------------------------------------------- resolução de sobreposição
PRIORITY = ("intersection", "carriageway", "gutter", "curb_top", "ramp",
            "sidewalk", "transition")


def _clip_halfplane(poly, a, b, keep_left):
    """Sutherland–Hodgman de um polígono (lista de (x,y,z)) contra a reta
    a->b no plano XZ."""
    out = []
    n = len(poly)
    def side(p):
        return (b[0] - a[0]) * (p[2] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    for i in range(n):
        P = poly[i]; Q = poly[(i + 1) % n]
        sp, sq = side(P), side(Q)
        inP = sp >= 0 if keep_left else sp <= 0
        inQ = sq >= 0 if keep_left else sq <= 0
        if inP:
            out.append(P)
        if inP != inQ:
            t = sp / (sp - sq)
            out.append(tuple(P[k] + (Q[k] - P[k]) * t for k in range(3)))
    dedup = []
    for v in out:
        if not dedup or abs(v[0] - dedup[-1][0]) > 1e-9 or abs(v[2] - dedup[-1][2]) > 1e-9:
            dedup.append(v)
    if len(dedup) > 1 and abs(dedup[0][0] - dedup[-1][0]) <= 1e-9 and abs(dedup[0][2] - dedup[-1][2]) <= 1e-9:
        dedup.pop()
    return dedup


def _subtract(poly, tri):
    """poly − tri (ambos convexos, XZ). Retorna pedaços convexos."""
    t = [(v[0], v[2]) for v in tri]
    if cross(sub(t[1], t[0]), sub(t[2], t[0])) < 0:
        t = [t[0], t[2], t[1]]
    pieces = []
    rest = poly
    for i in range(3):
        a, b = t[i], t[(i + 1) % 3]
        outside = _clip_halfplane(rest, a, b, keep_left=False)
        if len(outside) >= 3 and _area2(outside) > 2e-5:
            pieces.append(outside)
        rest = _clip_halfplane(rest, a, b, keep_left=True)
        if len(rest) < 3:
            break
    return pieces


def _sat_overlap(P, Q, eps=1e-5):
    """Interseção de interior entre polígonos convexos em XZ (SAT)."""
    for poly in (P, Q):
        n = len(poly)
        for i in range(n):
            a = poly[i]; b = poly[(i + 1) % n]
            ax, az = b[2] - a[2], -(b[0] - a[0])
            if abs(ax) < 1e-9 and abs(az) < 1e-9:
                continue                      # aresta degenerada: não separa
            pa = [ax * v[0] + az * v[2] for v in P]
            qa = [ax * v[0] + az * v[2] for v in Q]
            L = math.hypot(ax, az) or 1.0
            if max(pa) <= min(qa) + eps * L or max(qa) <= min(pa) + eps * L:
                return False
    return True


def _overlap_poly(P, Q):
    """Polígono (vértices 3D de P) da interseção em XZ de dois triângulos."""
    pts = [tuple(v) for v in P]
    qx = [(v[0], v[2]) for v in Q]
    ccw = cross(sub(qx[1], qx[0]), sub(qx[2], qx[0])) > 0
    for i in range(3):
        pts = _clip_halfplane(pts, qx[i], qx[(i + 1) % 3], keep_left=ccw)
        if len(pts) < 3:
            return None
    return pts


def _overlap_centroid(P, Q):
    """Centróide (XZ) da interseção de dois triângulos convexos."""
    pts = [tuple(v) for v in P]
    qx = [(v[0], v[2]) for v in Q]
    ccw = cross(sub(qx[1], qx[0]), sub(qx[2], qx[0])) > 0
    for i in range(3):
        a = qx[i]; b = qx[(i + 1) % 3]
        pts = _clip_halfplane(pts, a, b, keep_left=ccw)
        if len(pts) < 3:
            return None
    A2 = 0.0; cx = 0.0; cz = 0.0
    for i in range(len(pts)):
        x0, z0 = pts[i][0], pts[i][2]; x1, z1 = pts[(i + 1) % len(pts)][0], pts[(i + 1) % len(pts)][2]
        c = x0 * z1 - x1 * z0
        A2 += c; cx += (x0 + x1) * c; cz += (z0 + z1) * c
    if abs(A2) < 1e-12:
        return (sum(p[0] for p in pts) / len(pts), sum(p[2] for p in pts) / len(pts))
    return (cx / (3 * A2), cz / (3 * A2))


def _area2(poly):
    return abs(sum(poly[i][0] * poly[(i + 1) % len(poly)][2] - poly[(i + 1) % len(poly)][0] * poly[i][2]
                   for i in range(len(poly)))) / 2


def resolve_overlaps(meshes, cell=1.0, drop_roles=(), stack_clearance=0.0, stacked_out=None):
    """Remove sobreposição em planta por prioridade de camada (recorte
    exato, alturas no plano do triângulo original). Retorna conflitos
    (desnível no trecho sobreposto) para relatório."""
    placed = []
    pbox = []
    grid = {}
    conflicts = {}
    stacked = {}
    stacked_pairs = set()
    for role in PRIORITY:
        m = meshes.get(role)
        if m is None:
            continue
        tris = [([m.pos[i] for i in m.idx[k:k + 3]], m.tags[k // 3]) for k in range(0, len(m.idx), 3)]
        new = Mesh(m.role, m.layer, m.material)
        for tri, tag in tris:
            x0 = min(v[0] for v in tri); x1 = max(v[0] for v in tri)
            z0 = min(v[2] for v in tri); z1 = max(v[2] for v in tri)
            cand = set()
            for gx in range(int(math.floor(x0 / cell)), int(math.floor(x1 / cell)) + 1):
                for gz in range(int(math.floor(z0 / cell)), int(math.floor(z1 / cell)) + 1):
                    cand.update(grid.get((gx, gz), ()))
            pieces = [list(tri)]
            for k in sorted(cand):
                other, orole, otag = placed[k]
                ob = pbox[k]
                if ob[0] >= x1 - 1e-3 or ob[2] <= x0 + 1e-3 or ob[1] >= z1 - 1e-3 or ob[3] <= z0 + 1e-3:
                    continue
                if not any(_sat_overlap(pc, other, 1e-3) for pc in pieces):
                    continue
                if stack_clearance:
                    # desnível medido dentro da interseção real (nunca por
                    # extrapolação do plano: lasca quase vertical explode)
                    ov = _overlap_poly(tri, other)
                    if ov and min(abs(_plane_y(tri, (q[0], q[2])) - _plane_y(other, (q[0], q[2]))) for q in ov) > stack_clearance:
                        # níveis distintos (viaduto/escarpa): não é sobreposição
                        stacked[(role, orole)] = stacked.get((role, orole), 0.0) + 0.0
                        stacked_pairs.add((tag, otag))
                        continue
                if role in drop_roles:
                    # baixa prioridade (concordância): sai inteiro, sem
                    # fragmentar; o terreno original permanece ali
                    c = (sum(v[0] for v in tri) / 3, sum(v[2] for v in tri) / 3)
                    key = (role, orole)
                    cur = conflicts.get(key, [0.0, 0.0])
                    conflicts[key] = [cur[0] + _area2(tri), max(cur[1], abs(_plane_y(tri, c) - _plane_y(other, c)))]
                    pieces = []
                    break
                nxt = []
                for pc in pieces:
                    sub_ = _subtract(pc, other)
                    removed = _area2(pc) - sum(_area2(q) for q in sub_)
                    if removed > 1e-4:
                        c = (sum(v[0] for v in pc) / len(pc), sum(v[2] for v in pc) / len(pc))
                        dy = abs(_plane_y(tri, c) - _plane_y(other, c))
                        key = (role, orole)
                        cur = conflicts.get(key, [0.0, 0.0])
                        conflicts[key] = [cur[0] + removed, max(cur[1], dy)]
                    nxt += sub_
                pieces = nxt
                if not pieces:
                    break
            Mesh.current_tag = tag
            for pc in pieces:
                for i in range(1, len(pc) - 1):
                    before = len(new.idx)
                    new.tri(pc[0], pc[i], pc[i + 1])
                    if len(new.idx) == before:
                        continue
                    t3 = [new.pos[q] for q in new.idx[before:before + 3]]
                    idx = len(placed)
                    placed.append((t3, role, tag))
                    bx0 = min(v[0] for v in t3); bx1 = max(v[0] for v in t3)
                    bz0 = min(v[2] for v in t3); bz1 = max(v[2] for v in t3)
                    pbox.append((bx0, bz0, bx1, bz1))
                    for gx in range(int(math.floor(bx0 / cell)), int(math.floor(bx1 / cell)) + 1):
                        for gz in range(int(math.floor(bz0 / cell)), int(math.floor(bz1 / cell)) + 1):
                            grid.setdefault((gx, gz), []).append(idx)
        if os.environ.get("BOAS_TIMING"):
            print("[resolve] %s: %d tri -> %d" % (role, len(tris), len(new.idx) // 3), file=sys.stderr, flush=True)
        meshes[role] = _drop_slivers(new)
    if stacked_out is not None:
        stacked_out.extend(sorted({tuple(sorted(p)) for p in stacked_pairs if p[0] != p[1]}))
    return [{"role": a, "under": b, "area_m2": _r(v[0], 2), "max_dy_m": _r(v[1], 3)}
            for (a, b), v in sorted(conflicts.items())]


def _drop_slivers(m, min_area=2e-4, min_height=0.004):
    """Remove triângulos-lasca (resíduo milimétrico do recorte) e
    duplicados exatos; buracos resultantes < 2 cm²."""
    out = Mesh(m.role, m.layer, m.material)
    seen = set()
    for k in range(0, len(m.idx), 3):
        t = [m.pos[i] for i in m.idx[k:k + 3]]
        a2 = abs((t[1][0] - t[0][0]) * (t[2][2] - t[0][2]) - (t[1][2] - t[0][2]) * (t[2][0] - t[0][0])) / 2
        longest = max(math.hypot(t[i][0] - t[(i + 1) % 3][0], t[i][2] - t[(i + 1) % 3][2]) for i in range(3))
        if a2 < min_area or (longest > 0 and 2 * a2 / longest < min_height):
            continue
        key = tuple(sorted(t))
        if key in seen:
            continue
        seen.add(key)
        Mesh.current_tag = m.tags[k // 3]
        out.tri(*t)
    return out


def _plane_y(tri, c):
    A, B, C = tri
    area = (B[0] - A[0]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[0] - A[0])
    if abs(area) < 1e-12:
        return A[1]
    x, z = c
    w0 = ((B[0] - x) * (C[2] - z) - (B[2] - z) * (C[0] - x)) / area
    w1 = ((C[0] - x) * (A[2] - z) - (C[2] - z) * (A[0] - x)) / area
    return w0 * A[1] + w1 * B[1] + (1 - w0 - w1) * C[1]


# ------------------------------------------------------------------ gates
def mesh_triangles(m):
    p = m["positions"]; idx = m["indices"]
    for t in range(0, len(idx), 3):
        a, b, c = idx[t:t + 3]
        yield ((p[3 * a], p[3 * a + 1], p[3 * a + 2]),
               (p[3 * b], p[3 * b + 1], p[3 * b + 2]),
               (p[3 * c], p[3 * c + 1], p[3 * c + 2]))


def overlap_cells(meshes, cell=0.25, edge_tol=0.0, level_aware=0.0):
    """Conta células (centros) cobertas por mais de um triângulo de chão
    no plano XZ (sobreposição de fitas)."""
    grid = {}
    tris = []
    for m in meshes:
        for A, B, C in mesh_triangles(m):
            area = (B[0] - A[0]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[0] - A[0])
            if abs(area) < 1e-6:
                continue
            tris.append((A, B, C, area))
    hits = {}
    for k, (A, B, C, area) in enumerate(tris):
        x0 = min(A[0], B[0], C[0]); x1 = max(A[0], B[0], C[0])
        z0 = min(A[2], B[2], C[2]); z1 = max(A[2], B[2], C[2])
        for gx in range(int(math.floor(x0 / cell)), int(math.floor(x1 / cell)) + 1):
            x = (gx + 0.5) * cell + 0.0137
            if x < x0 or x > x1:
                continue
            for gz in range(int(math.floor(z0 / cell)), int(math.floor(z1 / cell)) + 1):
                z = (gz + 0.5) * cell + 0.0071
                if z < z0 or z > z1:
                    continue
                w0 = ((B[0] - x) * (C[2] - z) - (B[2] - z) * (C[0] - x)) / area
                w1 = ((C[0] - x) * (A[2] - z) - (C[2] - z) * (A[0] - x)) / area
                w2 = 1 - w0 - w1
                if w0 > 1e-7 and w1 > 1e-7 and w2 > 1e-7:
                    # distância às arestas (borda compartilhada com resíduo
                    # de arredondamento milimétrico não é sobreposição)
                    if edge_tol > 0:
                        dmin = min(w0 * abs(area) / max(math.hypot(C[0] - B[0], C[2] - B[2]), 1e-9),
                                   w1 * abs(area) / max(math.hypot(A[0] - C[0], A[2] - C[2]), 1e-9),
                                   w2 * abs(area) / max(math.hypot(B[0] - A[0], B[2] - A[2]), 1e-9))
                        if dmin < edge_tol:
                            continue
                    if level_aware:
                        y = w0 * A[1] + w1 * B[1] + w2 * C[1]
                        lv = hits.setdefault((gx, gz), [])
                        lv.append(y)
                        continue
                    hits[(gx, gz)] = hits.get((gx, gz), 0) + 1
    if level_aware:
        over = []
        for k, ys in hits.items():
            ys.sort()
            if any(ys[i + 1] - ys[i] <= level_aware for i in range(len(ys) - 1)):
                over.append(k)
        return len(hits), len(over), over[:10]
    over = [k for k, v in hits.items() if v > 1]
    return len(hits), len(over), over[:10]


def validate(doc):
    errs = []
    P = doc["params"]
    if doc.get("approved") is not False:
        errs.append("approved deve ser false até gate")
    if doc.get("status") != "candidate":
        errs.append("status deve ser candidate")
    for ch in doc["chains"]:
        if ch.get("real_width_verified_m") is not None:
            errs.append("largura real verificada sem fonte: " + ch["id"])
        if ch["width_status"] not in ("scene_width_candidate", "class_default_candidate"):
            errs.append("status de largura inválido: " + ch["id"])
    # malhas válidas
    for m in doc["meshes"]:
        p, idx = m["positions"], m["indices"]
        if len(p) % 3 or len(idx) % 3:
            errs.append("malha malformada: " + m["role"])
            continue
        nv = len(p) // 3
        if any(not math.isfinite(v) for v in p):
            errs.append("coordenada não finita: " + m["role"])
        if idx and (max(idx) >= nv or min(idx) < 0):
            errs.append("índice fora do intervalo: " + m["role"])
    # seção: abaulamento e meio-fio
    for st in doc["sections"]:
        if abs(st["crown_crossfall"]) > 0.025 + 1e-9:
            errs.append("abaulamento acima de 2,5%%: %s" % st["chain"])
    for ch in doc["profiles"]:
        gmax = ch["grade_limit"]
        if ch["grade_max_abs"] > gmax + 1e-9:
            errs.append("greide %.3f > limite %.3f em %s (declarar corte/aterro ou adaptar)"
                        % (ch["grade_max_abs"], gmax, ch["chain"]))
        dg_lim = P["grade_change_max_per_m"] * (1.5 if ch.get("grade_override") else 1.0)
        if ch["grade_change_max_per_m"] > dg_lim + 1e-9:
            errs.append("perfil ondulado (Δgreide %.4f/m) em %s"
                        % (ch["grade_change_max_per_m"], ch["chain"]))
        for ew in ch["earthworks"]:
            if abs(ew["max_depth_m"]) > P["retaining_threshold_m"] and ew["kind"] != "contencao":
                errs.append("desnível >%.1f m sem contenção declarada: %s"
                            % (P["retaining_threshold_m"], ch["chain"]))
    # travessias
    for c in doc["crossings"]:
        if c["curb_height_at_center_m"] != 0.0:
            errs.append("degrau na travessia: " + c["id"])
        if c["ramp_slope"] > P["ramp_slope"] + 1e-6:
            errs.append("rampa acima de 1:12: " + c["id"])
        if c["source"] == "urban_slice.crossing" and c.get("control_offset_m", 0) > 1.0:
            errs.append("travessia desalinhada do controle (%.2f m): %s"
                        % (c["control_offset_m"], c["id"]))
        if c.get("control_delta_s_m") is not None and abs(c["control_delta_s_m"]) > c["control_delta_limit_m"]:
            errs.append("travessia fora da boca do braço de controle (%.2f m): %s"
                        % (c["control_delta_s_m"], c["id"]))
    g = doc["gates"]
    if g["overlap_cells"] > 0:
        errs.append("sobreposição de superfícies de chão: %d células" % g["overlap_cells"])
    if g["support_missing"] > 0:
        errs.append("vértices visuais sem suporte de colisão: %d" % g["support_missing"])
    if g["support_max_dy_m"] > P["collision_visual_max_dy_m"]:
        errs.append("colisão diverge do visual em %.3f m" % g["support_max_dy_m"])
    if doc.get("profile") == "network":
        for jr in doc["junctions"]:
            if not jr.get("blocked") and jr.get("max_slope", 0) > jr.get("slope_limit", P["intersection_slope_max"]) + 1e-9:
                errs.append("cruzamento %s com rampa %.1f%%" % (jr["node_id"], 100 * jr["max_slope"]))
    elif g["intersection_max_slope"] > P["intersection_slope_max"] + 1e-9:
        errs.append("cruzamento com rampa local %.1f%% > %.0f%%" % (100 * g["intersection_max_slope"], 100 * P["intersection_slope_max"]))
    if g["decal_unsupported_vertices"] > 0:
        errs.append("marcação fora da pista: %d vértices" % g["decal_unsupported_vertices"])
    if doc.get("profile") == "network":
        share = g.get("nav_largest_component_share", 0)
        if share < 0.95:
            errs.append("navegação pedonal: maior componente cobre só %.1f%% dos nós" % (100 * share))
    elif g["nav_components"] != 1:
        errs.append("navegação pedonal desconexa: %d componentes" % g["nav_components"])
    if "road_step" in g and (g["road_step"]["length_m"] > P["road_step_max_len_m"] or
                             g["road_step"]["worst_m"] > P["road_step_max_dy_m"]):
        errs.append("degrau na superfície de rodagem: %.1f m de emenda, pior %.3f m em %s" % (
            g["road_step"]["length_m"], g["road_step"]["worst_m"], g["road_step"]["worst_at"]))
    if "mid_road_walls" in g and g["mid_road_walls"]["walls"]:
        errs.append("parede de colisão no meio da pista: %.1f m (ex.: %s)" % (
            g["mid_road_walls"]["length_m"], g["mid_road_walls"]["example_at"]))
    if g["mouth_seam_max_m"] > 1e-3:
        errs.append("costura braço×cruzamento aberta: %.4f m" % g["mouth_seam_max_m"])
    return errs


# --------------------------------------------------------------- gerador
def official_surfaces_runtime(doc):
    """official_surfaces.json declara z = +Y Blender; o runtime usa z = -Y.
    Converte de forma explícita (achado registrado no relatório)."""
    coords = doc.get("coordinates", "")
    flip = "z=Blender.Y" in coords.replace(" ", "")
    out = []
    for m in doc["meshes"]:
        if m.get("role") not in ("terrain", "road", "walkable", "crossing"):
            continue
        p = list(m["positions"])
        if flip:
            for i in range(2, len(p), 3):
                p[i] = -p[i]
        out.append({"name": m.get("name"), "role": m.get("role"), "positions": p, "indices": m["indices"]})
    return out, flip


def _t(label, _state={"t": None}):
    if os.environ.get("BOAS_TIMING"):
        import time
        now = time.time()
        if _state["t"] is not None:
            print("[tempo] %-28s %.1fs" % (label, now - _state["t"]), file=sys.stderr, flush=True)
        _state["t"] = now


def generate(root, profile="corridor"):
    _t("inicio")
    data = {}
    shas = {}
    inputs = INPUTS if profile == "corridor" else NETWORK_INPUTS
    _RUNTIME["steep"] = profile == "network"
    for k, rel in inputs.items():
        data[k], shas[k] = load_json(root, rel)
    rg, transport, sl = data["road_graph"], data["transport"], data["urban_slice"]
    extra_findings = []
    if profile == "corridor":
        rn, swn = data["road_network"], data["sidewalk_network"]
        if rn.get("source_slice") != sl.get("id"):
            raise StreetError("road-network e urban_slice de slices diferentes")
        surfaces = [s for s in sl.get("surfaces", []) if s.get("role") in ("terrain", "road", "walkable", "curb")]
        if not surfaces:
            raise StreetError("urban_slice sem superfícies de terreno")
        sampler = SurfaceSampler(surfaces)
        footprints = footprint_polygons(sl.get("obstacles", []))
        topo = build_topology(rn, rg, transport)
    else:
        rn = network_from_graph(rg, transport)
        swn = None
        surfaces, flipped = official_surfaces_runtime(data["official_surfaces"])
        if flipped:
            extra_findings.append({"classification": "ERROR", "where": NETWORK_INPUTS["official_surfaces"],
                                   "finding": "coordinates declara z=Blender.Y (runtime usa z=-Y); convertido na leitura"})
        sampler = SurfaceSampler([m for m in surfaces if m["role"] in ("terrain", "road", "walkable")], cell=4.0)
        footprints = FootprintIndex([{"id": f["id"], "ring": [tuple(q) for q in f["ring"]], "source": f["status"]}
                                     for f in data["footprints"]["footprints"]])
        # fora do terreno exportado: não gera (sem terreno inventado)
        posn = {n["id"]: (n["position"][0], n["position"][2]) for n in rn["nodes"]}
        keep, cut = [], []
        for e in rn["edges"]:
            a, b = posn[e["from"]], posn[e["to"]]
            pts = [lerp2(a, b, t / 4) for t in range(5)]
            if all(sampler.top(q[0], q[1]) is not None for q in pts):
                keep.append(e)
            else:
                cut.append(e["id"])
        if cut:
            extra_findings.append({"classification": "SOURCE_LIMITATION", "finding": "arestas fora do terreno exportado não geradas",
                                   "edges": sorted(cut)})
        used = {x for e in keep for x in (e["from"], e["to"])}
        rn = {**rn, "edges": keep, "nodes": [n for n in rn["nodes"] if n["id"] in used]}
        rn, contractions = consolidate_junctions(rn, rg, transport)
        extra_findings += contractions
        topo = build_topology(rn, rg, transport, stubs_enabled=False, split_way_changes=True)
    for _ in range(3):
        if not straighten_arms(topo, junction_geometry(topo)):
            break
    _t("topologia")
    chains = {c["id"]: c for c in topo["chains"]}
    refs = {c["id"]: reference_profile(c, sampler) for c in topo["chains"]}
    arm_ref_grade = {}
    for c in topo["chains"]:
        ss_, ref_ = refs[c["id"]]
        L_ = c["polyline"].length
        for end in ("start", "end"):
            gl = []
            for i in range(len(ss_) - 1):
                if ref_[i] is None or ref_[i + 1] is None:
                    continue
                sm = (ss_[i] + ss_[i + 1]) / 2
                if (end == "start" and sm <= 15.0) or (end == "end" and sm >= L_ - 15.0):
                    gl.append(abs(ref_[i + 1] - ref_[i]) / (ss_[i + 1] - ss_[i]))
            if len(gl) >= 3:
                arm_ref_grade[(c["id"], end)] = percentile(gl, 0.5)
    _t("perfis_referencia")
    elev = junction_elevations(topo, sampler, refs)
    profs = {}
    profile_rep = []
    jgeo = junction_geometry(topo)
    for c in topo["chains"]:
        s0, s1 = setbacks_for(c, jgeo)
        landing = {"start": s0 + PARAMS["landing_extra_m"] if s0 > 0 else 0.0,
                   "end": (c["polyline"].length - s1) + PARAMS["landing_extra_m"] if s1 < c["polyline"].length else 0.0}
        if profile == "network":
            # patamar do cruzamento: desnível nó→boca limitado (bocas vizinhas
            # numa esquina curta não podem divergir mais que a rampa admite)
            rise = PARAMS["landing_rise_max_m"]
            sb_end = c["polyline"].length - s1
            if s0 > 0:
                landing["start_grade"] = max(PARAMS["landing_grade_min"], min(PARAMS["landing_grade"], rise / s0))
            if sb_end > 0:
                landing["end_grade"] = max(PARAMS["landing_grade_min"], min(PARAMS["landing_grade"], rise / sb_end))
        ss, z, ref = smooth_profile(c, refs, elev, landing)
        profs[c["id"]] = (ss, z)
    _t("perfis")
    crossings = place_crossings(topo, jgeo, sl, swn)

    # largura de calçada por lado a partir da folga até footprints
    side_params = {}
    fp_conflicts = []
    for c in topo["chains"]:
        pl = c["polyline"]
        s0, s1 = setbacks_for(c, jgeo)
        for side, sg in (("left", -1.0), ("right", 1.0)):
            avail = []
            s = s0
            while s <= s1 + 1e-9:
                p, t, r, _ = pl.frame(s)
                d = ray_to_footprints(p, mul(r, sg), footprints, 30.0)
                avail.append((s, d - c["width_m"] / 2))
                s += 1.0
            vals = [a for _, a in avail]
            p10 = percentile(vals, 0.10) if vals else PARAMS["sidewalk_max_m"]
            sw = max(PARAMS["sidewalk_min_m"], min(PARAMS["sidewalk_max_m"], math.floor(p10 * 10) / 10.0))
            status = "footprint_limited_candidate" if p10 < PARAMS["sidewalk_max_m"] else "design_candidate"
            intr = [(s, a) for s, a in avail if a < sw]
            if intr:
                worst = min(intr, key=lambda x: x[1])
                fp_conflicts.append({"chain": c["id"], "side": side,
                                     "stations": len(intr),
                                     "worst_s": _r(worst[0], 1),
                                     "worst_clear_m": _r(worst[1], 2),
                                     "classification": "NEEDS_REVIEW" if worst[1] > 0 else "SOURCE_LIMITATION",
                                     "note": "footprint candidato invade calçada/pista; fit XY candidate_only"})
            side_params[(c["id"], side)] = {"sw": sw, "status": status,
                                            "clear_p10_m": _r(p10, 2)}

    open_runs = {}
    road_index = None
    if profile == "network":
        road_index = BuiltRoadIndex(topo["chains"], {c["id"]: setbacks_for(c, jgeo) for c in topo["chains"]}, profs)
        for c in topo["chains"]:
            s0, s1 = setbacks_for(c, jgeo)
            for side, sg in (("left", -1.0), ("right", 1.0)):
                runs = open_side_runs(c, s0, s1, sg, road_index, profs[c["id"]])
                if runs:
                    open_runs[(c["id"], side)] = runs

    def sides_fn_for(cid):
        def fn(s):
            out = {}
            for side in ("left", "right"):
                d = {"sw": side_params[(cid, side)]["sw"]}
                runs = open_runs.get((cid, side))
                if runs:
                    f = open_factor(runs, s)
                    if f > 0:
                        d["open"] = f
                out[side] = d
            return out
        ramp = PARAMS["curb_height_m"] / PARAMS["ramp_slope"]
        fn.breaks = sorted({round(x, 6) for side in ("left", "right")
                            for a, b in open_runs.get((cid, side), ())
                            for x in (a - ramp, a, b, b + ramp)})
        return fn

    _t("calcadas_footprint")
    vis = {r: Mesh(r, "visual") for r in ("carriageway", "gutter", "intersection",
                                         "curb_face", "curb_top", "sidewalk", "ramp",
                                         "transition", "retaining")}
    col = {r: Mesh(r, "collision", "none") for r in ("intersection", "carriageway", "gutter",
                                                      "sidewalk", "transition")}
    col["lateral"] = Mesh("lateral", "collision", "none")
    ends = {}
    trans_rep = {}
    sections = []
    for c in topo["chains"]:
        s0, s1 = setbacks_for(c, jgeo)
        if s1 - s0 < 1.0:
            raise StreetError("trecho reto curto demais: " + c["id"])
        Mesh.current_tag = c["id"]
        rows = build_chain_meshes(c, profs[c["id"]], crossings, sides_fn_for(c["id"]),
                                  s0, s1, PARAMS["station_step_visual_m"], vis,
                                  sampler, footprints, report=trans_rep)
        build_chain_meshes(c, profs[c["id"]], crossings, sides_fn_for(c["id"]),
                           s0, s1, PARAMS["station_step_collision_m"], col,
                           sampler, footprints, collision=True)
        ends[(c["id"], "start")] = rows
        ends[(c["id"], "end")] = rows
        sections.append({
            "chain": c["id"], "s_start_m": _r(s0), "s_end_m": _r(s1),
            "carriageway_m": c["width_m"], "width_status": c["width_status"],
            "crown_crossfall": PARAMS["crown_crossfall"],
            "gutter_m": PARAMS["gutter_width_m"], "curb_m": PARAMS["curb_height_m"],
            "sidewalk_left_m": side_params[(c["id"], "left")]["sw"],
            "sidewalk_right_m": side_params[(c["id"], "right")]["sw"],
            "sidewalk_left_status": side_params[(c["id"], "left")]["status"],
            "sidewalk_right_status": side_params[(c["id"], "right")]["status"],
            "footprint_clear_p10_left_m": side_params[(c["id"], "left")]["clear_p10_m"],
            "footprint_clear_p10_right_m": side_params[(c["id"], "right")]["clear_p10_m"],
            "classification": "ADAPT_LOCAL"})
    _t("malhas_cadeias")
    nav = {"corners": []}
    junctions_rep = []
    failed_junctions = []
    for j in sorted(jgeo):
        Mesh.current_tag = "junction:" + j
        try:
            info = build_junction(j, jgeo[j], chains, ends, profs, elev, vis, col,
                                  sampler, footprints, nav, crossings,
                                  allow_fallback=profile == "network")
        except StreetError as e:
            if profile == "corridor":
                raise
            failed_junctions.append({"node_id": j, "error": str(e), "arms": len(jgeo[j]["arms"]),
                                     "classification": "NEEDS_REVIEW"})
            continue
        jg = jgeo[j]
        junctions_rep.append({
            "node_id": j, "elevation_m": _r(elev[j]),
            "real_degree": topo["real_degree"][j],
            "arms": [{"chain": a["chain"], "end": a["end"], "setback_m": a["setback"],
                      "width_m": a["W"]} for a in jg["arms"]],
            "corners": [{"kind": c["kind"], "radius_m": c["radius_m"],
                         "angle_deg": c["alpha_deg"]} for c in jg["corners"]],
            "boundary_vertices": info["boundary_vertices"],
            "triangulation": info.get("fallback") or ("harmonic_polar" if info["star_fan"] else "ear_clip"),
            "classification": "NEEDS_REVIEW" if info.get("fallback") else "ADAPT_LOCAL",
            "patch_center_offset_m": info["patch_center_offset_m"],
            **({"gore_merged_corners": info["gore_merged_corners"]} if info.get("gore_merged_corners") else {}),
            **({k: v for k, v in info.items() if k.startswith("diag_")} if os.environ.get("BOAS_DIAG") else {}),
            })

    _t("cruzamentos")
    # perfis / earthworks
    for c in topo["chains"]:
        ss, z = profs[c["id"]]
        _, ref = refs[c["id"]]
        grades = [(z[i + 1] - z[i]) / (ss[i + 1] - ss[i]) for i in range(len(ss) - 1)]
        dgr = [abs(grades[i + 1] - grades[i]) / (ss[i + 1] - ss[i]) for i in range(len(grades) - 1)]
        rgr = [(ref[i + 1] - ref[i]) / (ss[i + 1] - ss[i]) for i in range(len(ss) - 1)
               if ref[i] is not None and ref[i + 1] is not None]
        ew = []
        cur = None
        tol = PARAMS["cut_fill_tolerance_m"]
        for s, zz, rr in zip(ss, z, ref):
            if rr is None:
                kind = "sem_terreno"; d = 0.0
            else:
                d = zz - rr
                if abs(d) <= tol:
                    kind = None
                elif abs(d) > PARAMS["retaining_threshold_m"]:
                    kind = "contencao"
                else:
                    kind = "aterro" if d > 0 else "corte"
            if kind is None:
                if cur:
                    ew.append(cur); cur = None
                continue
            if cur and cur["kind"] == kind:
                cur["s_end_m"] = _r(s)
                if abs(d) > abs(cur["max_depth_m"]):
                    cur["max_depth_m"] = _r(d)
            else:
                if cur:
                    ew.append(cur)
                cur = {"kind": kind, "s_start_m": _r(s), "s_end_m": _r(s), "max_depth_m": _r(d)}
        if cur:
            ew.append(cur)
        dev = [abs(zz - rr) for zz, rr in zip(z, ref) if rr is not None]
        profile_rep.append({
            "chain": c["id"], "length_m": _r(c["polyline"].length),
            "grade_limit": (c.get("grade_override") or {}).get("limit") or pick(PARAMS["grade_max"], c["highway"]),
            **({"grade_override": c["grade_override"]} if c.get("grade_override") else {}),
            "grade_max_abs": _r(max(abs(g) for g in grades), 4),
            "grade_change_max_per_m": _r(max(dgr) if dgr else 0.0, 4),
            "reference_grade_max_abs": _r(max(abs(g) for g in rgr), 4) if rgr else None,
            "deviation_from_terrain_max_m": _r(max(dev), 3) if dev else None,
            "deviation_from_terrain_median_m": _r(median(dev), 3) if dev else None,
            "earthworks": ew,
            "stations_m": [_r(s, 2) for s in ss], "z_m": [_r(v) for v in z],
            "reference_z_m": [None if v is None else _r(v) for v in ref]})

    # travessias: zebra, rampas, linha de retenção (decalques de dados)
    decals = []
    cross_rep = []
    W_of = {c["id"]: c["width_m"] for c in topo["chains"]}
    for x in crossings:
        ch = chains[x["chain"]]
        pl = ch["polyline"]
        W = W_of[ch["id"]]
        prof = profs[ch["id"]]
        half_len = PARAMS["crossing_width_m"] / 2
        stripes = []
        o = -W / 2 + PARAMS["gutter_width_m"] + 0.1
        while o + PARAMS["zebra_stripe_m"] <= W / 2 - PARAMS["gutter_width_m"] - 0.1 + 1e-9:
            quad = []
            for (oo, ds) in ((o, -half_len), (o + PARAMS["zebra_stripe_m"], -half_len),
                             (o + PARAMS["zebra_stripe_m"], half_len), (o, half_len)):
                s = x["s"] + ds
                p, t, r, _ = pl.frame(s)
                y = profile_at(prof, s) - PARAMS["crown_crossfall"] * abs(oo)
                q = add(p, mul(r, oo))
                quad.append([_r(q[0]), _r(y), _r(q[1])])
            stripes.append(quad)
            o += PARAMS["zebra_stripe_m"] + PARAMS["zebra_gap_m"]
        for q in stripes:
            decals.append({"kind": "zebra", "crossing": x["id"], "quad": q})
        if x.get("signal_group") == "ped":
            s = x["s"] - half_len - PARAMS["stop_line_setback_m"]
            quad = []
            for (oo, ds) in ((-W / 2 + 0.3, 0), (W / 2 - 0.3, 0),
                             (W / 2 - 0.3, -PARAMS["stop_line_m"]), (-W / 2 + 0.3, -PARAMS["stop_line_m"])):
                p, t, r, _ = pl.frame(s + ds)
                y = profile_at(prof, s + ds) - PARAMS["crown_crossfall"] * abs(oo)
                q = add(p, mul(r, oo))
                quad.append([_r(q[0]), _r(y), _r(q[1])])
            decals.append({"kind": "stop_line", "crossing": x["id"], "quad": quad})
        p, t, r, _ = pl.frame(x["s"])
        half = PARAMS["crossing_width_m"] / 2 + PARAMS["crossing_margin_m"]
        ramp_len = PARAMS["curb_height_m"] / PARAMS["ramp_slope"]
        ramp_pts = {}
        for side, sg in (("left", -1.0), ("right", 1.0)):
            sw = side_params[(ch["id"], side)]["sw"]
            cpos = add(p, mul(r, sg * (W / 2 + sw / 2)))
            zc = profile_at(prof, x["s"]) - PARAMS["crown_crossfall"] * (W / 2 - PARAMS["gutter_width_m"]) - PARAMS["gutter_drop_m"]
            ramp_pts[side] = [_r(cpos[0]), _r(zc + PARAMS["sidewalk_crossfall"] * sw / 2), _r(cpos[1])]
        cross_rep.append({**x, "chain_s_m": x["s"],
                          "width_m": PARAMS["crossing_width_m"], "width_status": "design_candidate",
                          "curb_height_at_center_m": curb_height(ch["id"], x["s"], crossings),
                          "ramp_length_m": _r(ramp_len), "ramp_slope": _r(PARAMS["curb_height_m"] / ramp_len, 5),
                          "flush_span_m": _r(2 * half), "ramp_centers": ramp_pts,
                          "approved": False})
    # faixa tracejada entre faixas (dado, não textura)
    for c in topo["chains"]:
        if c["is_stub"] or (c["lanes"] or 1) < 2:
            continue
        s0, s1 = setbacks_for(c, jgeo)
        pl = c["polyline"]; prof = profs[c["id"]]
        lanes = c["lanes"]
        lw = (c["width_m"] - 2 * PARAMS["gutter_width_m"]) / lanes
        for li in range(1, lanes):
            o = -(c["width_m"] - 2 * PARAMS["gutter_width_m"]) / 2 + li * lw
            s = s0 + 1.0
            while s + PARAMS["lane_dash_m"] <= s1 - 1.0:
                if any(x["chain"] == c["id"] and abs((s + PARAMS["lane_dash_m"] / 2) - x["s"]) < PARAMS["crossing_width_m"] / 2 + PARAMS["lane_dash_m"] / 2 + 1.5 for x in crossings):
                    s += PARAMS["lane_dash_m"] + PARAMS["lane_gap_m"]
                    continue
                quad = []
                for (oo, ss_) in ((o - PARAMS["lane_line_m"] / 2, s), (o + PARAMS["lane_line_m"] / 2, s),
                                  (o + PARAMS["lane_line_m"] / 2, s + PARAMS["lane_dash_m"]),
                                  (o - PARAMS["lane_line_m"] / 2, s + PARAMS["lane_dash_m"])):
                    p, t, r, _ = pl.frame(ss_)
                    y = profile_at(prof, ss_) - PARAMS["crown_crossfall"] * abs(oo)
                    q = add(p, mul(r, oo))
                    quad.append([_r(q[0]), _r(y), _r(q[1])])
                decals.append({"kind": "lane_dash", "chain": c["id"], "quad": quad})
                s += PARAMS["lane_dash_m"] + PARAMS["lane_gap_m"]

    # navegação pedonal: nós nas linhas médias das calçadas + esquinas + travessias
    nav_nodes = {}
    nav_edges = []

    def nnode(nid, pos, kind):
        nav_nodes[nid] = {"id": nid, "kind": kind, "position": pos}
        return nid
    for c in topo["chains"]:
        s0, s1 = setbacks_for(c, jgeo)
        pl = c["polyline"]; prof = profs[c["id"]]
        for side, sg in (("left", -1.0), ("right", 1.0)):
            sw = side_params[(c["id"], side)]["sw"]
            marks = sorted(set([s0, s1] + [x["s"] for x in crossings if x["chain"] == c["id"]] +
                               [s0 + k * 10.0 for k in range(1, int((s1 - s0) / 10.0) + 1) if s0 + k * 10.0 < s1]))
            prev = None
            runs_ = open_runs.get((c["id"], side))
            for s in marks:
                if runs_ and open_factor(runs_, s) > 0.0:
                    prev = None      # lado encostado em outra pista: não há calçada
                    continue
                p, t, r, miter = pl.frame(s)
                cols = section_columns(c, s, prof, crossings, {"left": {"sw": side_params[(c["id"], "left")]["sw"]},
                                                              "right": {"sw": side_params[(c["id"], "right")]["sw"]}})
                o = sg * (c["width_m"] / 2 + sw / 2)
                y = (cols[side]["o3"][1] + cols[side]["o4"][1]) / 2
                q = add(p, mul(r, o * miter))
                nid = "sw:%s|%s|%.2f" % (c["id"], side, s)
                nnode(nid, [_r(q[0]), _r(y), _r(q[1])], "sidewalk")
                if prev:
                    nav_edges.append({"from": prev, "to": nid, "kind": "sidewalk"})
                prev = nid
            for s_, e_ in ((s0, "start"), (s1, "end")):
                nid_ = "sw:%s|%s|%.2f" % (c["id"], side, s_)
                if nid_ in nav_nodes:
                    nav_nodes[nid_]["end"] = (c["id"], e_, side)
    end_lookup = {}
    for nid, n in nav_nodes.items():
        if "end" in n:
            end_lookup[n.pop("end")] = nid
    for k, cn in enumerate(nav["corners"]):
        cid = "corner:%s:%d" % (cn["junction"], cn["corner"])
        nnode(cid, cn["position"], "corner")
        for key, armside in ((cn["from_arm"], "right"), (cn["to_arm"], "left")):
            chain_id, end, _ = key.split("|")
            chs = arm_side(chains[chain_id], cn["junction"], armside)
            if (chain_id, end, chs) in end_lookup:
                nav_edges.append({"from": cid, "to": end_lookup[(chain_id, end, chs)], "kind": "corner"})
    for c in topo["chains"]:
        if not c["is_stub"]:
            continue
        s0, _ = setbacks_for(c, jgeo)
        a = "sw:%s|left|%.2f" % (c["id"], s0)
        b = "sw:%s|right|%.2f" % (c["id"], s0)
        nav_edges.append({"from": a, "to": b, "kind": "crossing_unmarked",
                          "curb_step_m": PARAMS["curb_height_m"],
                          "note": "boca de via fora do corredor: sem faixa nem rampa no dado de controle",
                          "approved": False})
    if profile == "network":
        built = {j["node_id"] for j in junctions_rep}
        for c in topo["chains"]:
            s0, s1 = setbacks_for(c, jgeo)
            for end, node, s_ in (("start", c["nodes"][0], s0), ("end", c["nodes"][-1], s1)):
                if node not in built:
                    continue
                if any(x["chain"] == c["id"] and abs(x["s"] - s_) < 15.0 for x in cross_rep):
                    continue
                a = "sw:%s|left|%.2f" % (c["id"], s_)
                b = "sw:%s|right|%.2f" % (c["id"], s_)
                if a in nav_nodes and b in nav_nodes:
                    nav_edges.append({"from": a, "to": b, "kind": "crossing_unmarked",
                                      "curb_step_m": PARAMS["curb_height_m"],
                                      "note": "boca do braço sem travessia no dado de controle",
                                      "approved": False})
    for x in cross_rep:
        a = "sw:%s|left|%.2f" % (x["chain"], x["s"])
        b = "sw:%s|right|%.2f" % (x["chain"], x["s"])
        nav_edges.append({"from": a, "to": b, "kind": "crossing", "crossing": x["id"],
                          "signal_group": x.get("signal_group")})
        nav_nodes[a]["kind"] = "ramp"; nav_nodes[b]["kind"] = "ramp"
    # componentes
    parent = {k: k for k in nav_nodes}

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for e in nav_edges:
        parent[find(e["from"])] = find(e["to"])
    comps = len({find(k) for k in nav_nodes})
    comp_sizes = {}
    for k in nav_nodes:
        comp_sizes[find(k)] = comp_sizes.get(find(k), 0) + 1
    largest_share = max(comp_sizes.values()) / max(1, len(nav_nodes))

    # rede viária (faixas + conexões) — dado próprio, separado da geometria
    lanes_out = []
    connectors = []
    lane_end = {}
    lane_tan = {}
    for c in topo["chains"]:
        if c["is_stub"]:
            continue
        s0, s1 = setbacks_for(c, jgeo)
        pl = c["polyline"]; prof = profs[c["id"]]
        lanes = c["lanes"] or 1
        if profile == "network" and c.get("lanes_backward"):
            lanes = c["lanes_forward"] + c["lanes_backward"]
        lw = (c["width_m"] - 2 * PARAMS["gutter_width_m"]) / lanes
        for li in range(lanes):
            o = -(c["width_m"] - 2 * PARAMS["gutter_width_m"]) / 2 + (li + 0.5) * lw
            backward = profile == "network" and li < c.get("lanes_backward", 0)
            pts = []
            s = s0
            while True:
                p, t, r, miter = pl.frame(min(s, s1))
                y = profile_at(prof, min(s, s1)) - PARAMS["crown_crossfall"] * abs(o)
                q = add(p, mul(r, o * miter))
                pts.append([_r(q[0]), _r(y), _r(q[1])])
                if s >= s1:
                    break
                s = min(s + 2.0, s1)
            lid = "lane:%s:%d" % (c["id"], li)
            if backward:
                pts.reverse()
            direction = ("backward" if backward else "forward") if profile == "network" else \
                ("forward" if c["oneway"] else "both")
            lanes_out.append({"id": lid, "chain": c["id"], "osm_way_id": c["osm_way_id"],
                              "index": li, "width_m": _r(lw), "direction": direction,
                              "speed_m_s": 5, "points": pts, "approved": False})
            a_node, b_node = (c["nodes"][-1], c["nodes"][0]) if backward else (c["nodes"][0], c["nodes"][-1])
            lane_end[(a_node, "out", c["id"], li)] = pts[0]
            lane_end[(b_node, "in", c["id"], li)] = pts[-1]
            if len(pts) >= 2:
                lane_tan[(b_node, "in", c["id"], li)] = unit((pts[-1][0] - pts[-2][0], pts[-1][2] - pts[-2][2]))
                lane_tan[(a_node, "out", c["id"], li)] = unit((pts[1][0] - pts[0][0], pts[1][2] - pts[0][2]))
    for j in sorted(jgeo):
        ins = sorted(k for k in lane_end if k[0] == j and k[1] == "in")
        outs = sorted(k for k in lane_end if k[0] == j and k[1] == "out")
        J = jgeo[j]["J"]
        for a in ins:
            for b in outs:
                if a[2] == b[2]:
                    continue
                if profile == "corridor" and abs(a[3] - b[3]) > 0 and len(ins) > 1:
                    continue
                if profile == "network":
                    outs_b = sorted(k[3] for k in outs if k[2] == b[2])
                    ins_a = sorted(k[3] for k in ins if k[2] == a[2])
                    if outs_b.index(b[3]) != min(ins_a.index(a[3]), len(outs_b) - 1):
                        continue
                pa = lane_end[a]; pb = lane_end[b]
                ctrl = (J[0], (pa[1] + pb[1]) / 2, J[1])
                if profile == "network":
                    ta, tb = lane_tan.get(a), lane_tan.get(b)
                    if ta and tb and abs(cross(ta, tb)) > 0.05:
                        # encontro das tangentes das faixas: curva dentro da pista
                        d0 = (pb[0] - pa[0], pb[2] - pa[2])
                        u = cross(d0, tb) / cross(ta, tb)
                        if 0.5 < u < 40:
                            ctrl = (pa[0] + ta[0] * u, (pa[1] + pb[1]) / 2, pa[2] + ta[1] * u)
                pts = []
                for i in range(9):
                    t = i / 8
                    pts.append([_r((1 - t) ** 2 * pa[k] + 2 * (1 - t) * t * ctrl[k] + t * t * pb[k]) for k in range(3)])
                connectors.append({"id": "conn:%s:%s:%d>%s:%d" % (j, a[2], a[3], b[2], b[3]),
                                   "junction": j, "from_lane": "lane:%s:%d" % (a[2], a[3]),
                                   "to_lane": "lane:%s:%d" % (b[2], b[3]), "points": pts,
                                   "turn_restrictions": "nao_aplicadas_pendente", "approved": False})

    _t("nav_e_faixas")
    blocked_junctions = []
    stacked_pairs = []
    if profile == "network":
        raw = {r: _clone_mesh(m) for r, m in vis.items()}
        blocked_ids = set()
        for _it in range(4):
            work = {r: _clone_mesh(m) for r, m in raw.items()}
            if blocked_ids:
                work["intersection"] = _drop_tags(work["intersection"], {"junction:" + b for b in blocked_ids})
            stacked_pairs = []
            overlap_conflicts = resolve_overlaps(work, drop_roles=("transition",),
                                                 stack_clearance=PARAMS["stack_clearance_m"],
                                                 stacked_out=stacked_pairs)
            blend_stats = blend_shared_road(work, road_index)
            weld_stats = weld_road_seams(work)
            newb = _decide_blocked(work, junctions_rep, jgeo, ends, chains, blocked_ids, raw, arm_ref_grade)
            if not newb:
                break
            blocked_junctions += newb
            blocked_ids |= {b["node_id"] for b in newb}
        vis = work
        walls_removed = drop_mid_road_walls(col["lateral"], [vis["curb_face"]],
                                            [vis[r] for r in ("intersection", "carriageway", "gutter")])
        zones = []
        for b in sorted(blocked_ids):
            Jb = jgeo[b]["J"]
            R = max([a["setback"] + a["W"] for a in jgeo[b]["arms"]] + [0.0]) + 5.0
            zones.append((Jb[0], Jb[1], R))

        def near_blocked(x, z):
            return any((x - zx) ** 2 + (z - zz) ** 2 <= R * R for zx, zz, R in zones)
        road_step = road_step_audit([vis[r] for r in ("intersection", "carriageway", "gutter")],
                                    tol=PARAMS["road_step_tol_m"], stack=PARAMS["stack_clearance_m"],
                                    declared=near_blocked)
        minor = road_step_audit([vis[r] for r in ("intersection", "carriageway", "gutter")],
                                tol=PARAMS["road_step_minor_tol_m"], stack=PARAMS["stack_clearance_m"],
                                declared=near_blocked)
        road_step["minor_over_0_03_m_length_m"] = minor["length_m"]
        road_step["note"] = "gate duro: degrau > road_step_tol_m fora de zona de cruzamento bloqueado; 3-5 cm publicado como resíduo menor (cunhas de recorte)"
        mid_walls = mid_road_wall_audit(col["lateral"], [vis[r] for r in ("intersection", "carriageway", "gutter")])
        open_rep = {"sides": len(open_runs), "length_m": _r(sum(b - a for runs in open_runs.values() for a, b in runs), 1),
                    "blend_vertices_moved": blend_stats[0], "blend_max_dy_m": _r(blend_stats[1], 3),
                    "seam_weld": weld_stats, "mid_road_walls_removed": walls_removed,
                    "classification": "ADAPT_LOCAL",
                    "reason": "pistas encostadas/sobrepostas (OSM sem canteiro): lado aberto sem meio-fio e superfície única concordada"}
        _t("auditorias_degrau_parede")
        # rede: chão de colisão = chão visual já resolvido (sem faces
        # verticais); mesma geometria, suporte exato
        for r in list(col):
            if r != "lateral":
                col.pop(r)
        for r in ("intersection", "carriageway", "gutter", "curb_top", "ramp", "sidewalk", "transition"):
            col[r] = vis[r]
        if blocked_ids:
            connectors[:] = [c for c in connectors if c["junction"] not in blocked_ids]
            for jr in junctions_rep:
                if jr["node_id"] in blocked_ids:
                    jr["blocked"] = True
            # navegação: esquinas e travessias de cruzamento bloqueado saem
            dead = {nid for nid in nav_nodes if nid.split(":")[0] == "corner" and nid.split(":")[1] in blocked_ids}
            arm_ends = set()
            for b in blocked_ids:
                for arm in jgeo[b]["arms"]:
                    c_ = chains[arm["chain"]]
                    s0_, s1_ = setbacks_for(c_, jgeo)
                    s_ = s0_ if arm["end"] == "start" else s1_
                    arm_ends |= {"sw:%s|left|%.2f" % (c_["id"], s_), "sw:%s|right|%.2f" % (c_["id"], s_)}
            nav_edges[:] = [e for e in nav_edges if e["from"] not in dead and e["to"] not in dead and
                            not (e["kind"] == "crossing_unmarked" and e["from"] in arm_ends and e["to"] in arm_ends)]
            for nid in dead:
                nav_nodes.pop(nid, None)
        # faixa que termina em ponta sem saída ou em cruzamento bloqueado
        # recua 0,5 m da borda da malha (ponto na aresta é frágil)
        open_ends = set(blocked_ids) | {n for n in topo["nodes"] if n not in jgeo}
        for lane in lanes_out:
            c_ = chains[lane["chain"]]
            first, last = (c_["nodes"][-1], c_["nodes"][0]) if lane["direction"] == "backward" else (c_["nodes"][0], c_["nodes"][-1])
            if first in open_ends:
                lane["points"] = _trim_polyline(lane["points"], 0.5, True)
            if last in open_ends:
                lane["points"] = _trim_polyline(lane["points"], 0.5, False)
        linked = {e["from"] for e in nav_edges} | {e["to"] for e in nav_edges}
        for nid in [k for k, n in nav_nodes.items() if n["kind"] == "corner" and k not in linked]:
            nav_nodes.pop(nid)       # esquina de nariz entre pistas encostadas: sem calçada
        parent = {k: k for k in nav_nodes}
        for e in nav_edges:
            parent[find(e["from"])] = find(e["to"])
        comp_sizes = {}
        for k in nav_nodes:
            comp_sizes[find(k)] = comp_sizes.get(find(k), 0) + 1
        comps = len(comp_sizes)
        largest_share = max(comp_sizes.values()) / max(1, len(nav_nodes))
    else:
        overlap_conflicts = resolve_overlaps(vis)
        resolve_overlaps(col)
    ground = Mesh("ground", "collision", "none")
    for r in PRIORITY:
        m = col.pop(r, None)
        if m is None:
            continue
        for k in range(0, len(m.idx), 3):
            Mesh.current_tag = m.tags[k // 3]
            ground.tri(*[m.pos[i] for i in m.idx[k:k + 3]])
    col["ground"] = ground
    _t("resolve_overlaps")
    generate.debug_meshes = (vis, col)
    meshes_json = []
    for m in list(vis.values()):
        if not m.idx:
            continue
        meshes_json.append(m.to_json({"collision": "none"}))
    meshes_json.append(col["ground"].to_json({"collision": "ground"}))
    meshes_json.append(col["lateral"].to_json({"collision": "lateral"}))

    # marcações drapeadas na superfície final (pista/sarjeta/cruzamento)
    road_s = SurfaceSampler([m for m in meshes_json if m["layer"] == "visual"
                             and m["role"] in ("carriageway", "gutter", "intersection")])
    decal_unsupported = 0
    decal_max_dy = 0.0
    decals_dropped = 0
    if profile == "network":
        keep_d = []
        for d in decals:
            if all(road_s.nearest(v[0], v[2], v[1]) is not None and
                   abs(road_s.nearest(v[0], v[2], v[1]) - v[1]) < 1.0 for v in d["quad"]):
                keep_d.append(d)
            else:
                decals_dropped += 1
        decals[:] = keep_d
    for d in decals:
        for v in d["quad"]:
            h = road_s.nearest(v[0], v[2], v[1]) if profile == "network" else road_s.top(v[0], v[2])
            if h is None:
                decal_unsupported += 1
                continue
            decal_max_dy = max(decal_max_dy, abs(h - v[1]))
            v[1] = _r(h)
    _t("meshes_json")
    # gates geométricos
    ground_vis = [m for m in meshes_json if m["layer"] == "visual" and m["role"] in GROUND_ROLES]
    cov, over, over_sample = overlap_cells(ground_vis, edge_tol=0.002 if profile == "network" else 0.0,
                                           level_aware=PARAMS["stack_clearance_m"] if profile == "network" else 0.0)
    csampler = SurfaceSampler([col["ground"].to_json()])
    missing = 0
    edge_skin = 0
    maxdy = 0.0
    # suporte: centróide + vértices recuados 2 cm para dentro de cada
    # triângulo visual (evita falso negativo numérico em arestas)
    for m in ground_vis:
        if m["role"] == "transition":
            continue
        for tri in mesh_triangles(m):
            cx = sum(v[0] for v in tri) / 3; cy = sum(v[1] for v in tri) / 3
            cz = sum(v[2] for v in tri) / 3
            probes = [(cx, cy, cz)]
            for v in tri:
                d = math.hypot(cx - v[0], cz - v[2])
                k = min(0.5, 0.02 / d) if d > 1e-9 else 0
                probes.append((v[0] + (cx - v[0]) * k, v[1] + (cy - v[1]) * k, v[2] + (cz - v[2]) * k))
            for (x, y, z) in probes:
                hs = csampler.heights(x, z)
                if not hs:
                    skin = PARAMS["collision_skin_m"]
                    ring = [csampler.heights(x + skin * math.cos(a * math.pi / 4),
                                             z + skin * math.sin(a * math.pi / 4)) for a in range(8)]
                    hs = [h for r_ in ring for h in r_]
                    if not hs:
                        missing += 1
                        continue
                    edge_skin += 1
                dy = min(abs(h - y) for h, _ in hs)
                maxdy = max(maxdy, dy)
    _t("gates_overlap_suporte")
    inter_mesh = next(m for m in meshes_json if m["role"] == "intersection")
    inter_slope, inter_slope_at = surface_grade_grid(inter_mesh)
    inter_tri_slope = surface_max_slope(inter_mesh)
    cw_slope = surface_max_slope(next(m for m in meshes_json if m["role"] == "carriageway"))
    for lane in lanes_out + connectors:
        for v in lane["points"]:
            h = road_s.nearest(v[0], v[2], v[1]) if profile == "network" else road_s.top(v[0], v[2])
            if h is not None:
                v[1] = _r(h)
    seam = 0.0
    inter = next(m for m in meshes_json if m["role"] == "intersection")
    ipts = set((inter["positions"][i], inter["positions"][i + 1], inter["positions"][i + 2])
               for i in range(0, len(inter["positions"]), 3))
    cw = next(m for m in meshes_json if m["role"] == "carriageway")
    gm = next(m for m in meshes_json if m["role"] == "gutter")
    cwpts = set()
    for mm in (cw, gm):
        cwpts |= set((mm["positions"][i], mm["positions"][i + 1], mm["positions"][i + 2])
                     for i in range(0, len(mm["positions"]), 3))
    blocked_ids = {b["node_id"] for b in blocked_junctions}
    for j in jgeo:
        if j in blocked_ids or (profile == "network" and not any(r["node_id"] == j for r in junctions_rep)):
            continue
        if profile == "network":
            continue        # rede: costura medida por apoio na pista final (acima)
        for arm in jgeo[j]["arms"]:
            rows = ends[(arm["chain"], arm["end"])]
            row = rows[0] if arm["end"] == "start" else rows[-1]
            c = row["cols"]
            for key in (c["left"]["o2"], c["left"]["o1"], c["crown"], c["right"]["o1"], c["right"]["o2"]):
                q = row["P"](*key)
                qq = (_r(q[0]), _r(q[1]), _r(q[2]))
                if qq not in ipts or qq not in cwpts:
                    best = min(math.dist(qq, x) for x in ipts)
                    seam = max(seam, best)

    _t("gates_finais")
    tri_count = {m["role"] + ":" + m["layer"]: len(m["indices"]) // 3 for m in meshes_json}
    doc = {
        "schema": SCHEMA,
        "id": "chile-ajuda-vassouras" if profile == "corridor" else "mvp-network",
        "status": "candidate",
        "approved": False,
        "slice_status": sl.get("status"),
        "coordinate_space": "runtime X, Y altura, Z = -Y Blender (metros)",
        "georeference_status": sl.get("source_fit"),
        "generated_by": GENERATOR,
        "provenance": {
            "inputs": [{"key": k, "path": inputs[k], "sha256": shas[k]} for k in sorted(inputs)],
            "slice_source": sl.get("source"),
            "terrain_reference": "superfícies terrain/road/walkable/curb do urban_slice (proxy B30, terrain_review)",
            "footprints": "urban_slice.obstacles (visual-footprint candidate)",
            "axis": "road-network.json (eixos OSM, fit candidate_only)",
            "crossing_control": ["urban_slice.crossing", "sidewalk-network.crossings"],
        },
        "params": PARAMS,
        "classification": "ADAPT_LOCAL",
        "honesty": [
            "larguras de pista = mediana medida na cena autoral (transport-network), não levantamento",
            "meio-fio, sarjeta, abaulamento, calçada, raio e rampas são parâmetros de projeto declarados",
            "perfil suavizado sobre terreno proxy terrain_review; desvios declarados em earthworks",
            "footprints e eixo com fit XY candidate_only; conflitos listados, não corrigidos",
        ],
        "chains": [{k: v for k, v in c.items() if k not in ("polyline",)} for c in topo["chains"]],
        "sections": sections,
        "profiles": profile_rep,
        "junctions": junctions_rep,
        "crossings": cross_rep,
        "footprint_conflicts": fp_conflicts,
        **({"profile": "network", "findings": extra_findings, "failed_junctions": failed_junctions,
            "blocked_junctions": blocked_junctions,
            "stacked_levels": [{"a": a_, "b": b_, "classification": "NEEDS_REVIEW",
                                "reason": "superfícies em níveis distintos (>2,5 m) na mesma planta: viaduto/túnel/escarpa a revisar"}
                               for a_, b_ in stacked_pairs]}
           if profile == "network" else {}),
        "transition_kinds": dict(sorted(trans_rep.items())),
        "overlap_resolution": {"method": "recorte exato por prioridade de camada",
                               "priority": list(PRIORITY), "conflicts": overlap_conflicts},
        "meshes": meshes_json,
        "decals": {"offset_m": PARAMS["decal_offset_m"], "items": decals,
                   "note": "marcação viária como dado (decalque), não textura"},
        "navigation": {"role": "pedestrian_nav", "nodes": sorted(nav_nodes.values(), key=lambda n: n["id"]),
                       "edges": nav_edges},
        "road_network": {"role": "traffic", "lanes": lanes_out, "connectors": connectors,
                         "note": "stubs fora do corredor sem faixas; restrições de conversão pendentes"},
        "stats": {"triangles": tri_count,
                  "triangles_visual_total": sum(len(m["indices"]) // 3 for m in meshes_json if m["layer"] == "visual"),
                  "triangles_collision_total": sum(len(m["indices"]) // 3 for m in meshes_json if m["layer"] == "collision"),
                  "visual_materials": sorted({m["material"] for m in meshes_json if m["layer"] == "visual"}),
                  "junctions": len(junctions_rep), "chains": len(topo["chains"]),
                  "crossings": len(cross_rep), "decals": len(decals)},
        "gates": {"overlap_cells": over, "overlap_sample": [list(c) for c in over_sample],
                  "covered_cells": cov, "support_missing": missing,
                  "support_max_dy_m": _r(maxdy, 4), "nav_components": comps,
                  "support_within_skin": edge_skin,
                  **({"nav_largest_component_share": _r(largest_share, 4),
                      "nav_component_sizes": sorted(comp_sizes.values(), reverse=True)[:12]}
                     if profile == "network" else {}),
                  "decal_unsupported_vertices": decal_unsupported,
                  **({"decals_dropped_outside_road": decals_dropped} if profile == "network" else {}),
                  "intersection_max_slope": _r(inter_slope, 4),
                  "intersection_max_slope_at": inter_slope_at,
                  "intersection_max_triangle_slope": _r(inter_tri_slope, 4),
                  "carriageway_max_slope": _r(cw_slope, 4),
                  "decal_formula_vs_surface_max_dy_m": _r(decal_max_dy, 4),
                  "mouth_seam_max_m": _r(seam, 4),
                  **({"road_step": road_step, "mid_road_walls": mid_walls, "open_sides": open_rep}
                     if profile == "network" else {})},
    }
    errs = validate(doc)
    doc["gates"]["errors"] = errs
    doc["gates"]["passed"] = not errs
    if profile == "network":
        # bloqueios declarados (cruzamentos removidos com evidência) podem
        # desconectar a navegação; qualquer outro erro continua fatal
        declared = [e for e in errs if e.startswith("navegação pedonal: maior componente")]
        hard = [e for e in errs if e not in declared]
        doc["gates"]["hard_errors"] = hard
        doc["gates"]["declared_blocker_errors"] = declared
        doc["status"] = "candidate" if not errs else ("candidate_partial" if not hard else "rejected")
    return doc


def serialize(doc):
    return json.dumps(doc, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--profile", choices=("corridor", "network"), default="corridor",
                    help="corridor = Chile–Ajuda–Vassouras; network = rede motorizada da área MVP")
    ap.add_argument("--output", default=None)
    ap.add_argument("--runtime-copy", default=None,
                    help="cópia para o runtime ('' desliga)")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--write", action="store_true", help="gera e grava (só se gates passarem)")
    g.add_argument("--check", action="store_true", help="regenera e exige igualdade + gates")
    g.add_argument("--dry-run", action="store_true", help="gera e imprime resumo")
    ap.add_argument("--allow-declared-blockers", action="store_true",
                    help="rede: grava candidate_partial se os únicos erros forem bloqueios declarados")
    ap.add_argument("--debug-dump", default=None,
                    help="grava o documento completo para diagnóstico (NÃO é entregável; ignora gates)")
    a = ap.parse_args(argv)
    if a.output is None:
        a.output = DEFAULT_OUTPUT if a.profile == "corridor" else NETWORK_OUTPUT
    if a.runtime_copy is None:
        a.runtime_copy = RUNTIME_COPY if a.profile == "corridor" else NETWORK_RUNTIME_COPY
    try:
        doc = generate(a.root, a.profile)
    except StreetError as e:
        print("ERRO estrutural (nada escrito):", e, file=sys.stderr)
        return 2
    if a.profile == "network":
        mesh_out = serialize(doc)
        rep = {k: v for k, v in doc.items() if k not in BULK_KEYS}
        rep["profiles_summary"] = [{k: v for k, v in p.items() if k not in ("stations_m", "z_m", "reference_z_m")}
                                   for p in doc["profiles"]]
        rep["bulk"] = {"path": NETWORK_MESH_OUTPUT, "runtime_copy": a.runtime_copy or None,
                       "sha256": hashlib.sha256(mesh_out.encode("utf-8")).hexdigest(),
                       "bytes": len(mesh_out.encode("utf-8")), "keys": list(BULK_KEYS),
                       "note": "malha reproduzível pelo gerador; fora do Git (artifacts/ e public/world/releases/)"}
        out = serialize(rep)
    else:
        mesh_out = None
        out = serialize(doc)
    errs = doc["gates"]["errors"]
    if a.allow_declared_blockers and a.profile == "network" and not doc["gates"].get("hard_errors"):
        errs = []
    summary = {"passed": not errs, "errors": errs, "stats": doc["stats"],
               "gates": {k: v for k, v in doc["gates"].items() if k != "errors"}}
    if a.debug_dump:
        with open(a.debug_dump, "w", encoding="utf-8") as f:
            f.write(serialize(doc))
    if a.dry_run:
        print(json.dumps(summary, ensure_ascii=False, indent=1))
        return 0 if not errs else 2
    path = os.path.join(a.root, a.output)
    if a.check:
        if not os.path.isfile(path):
            print("FALHA: saída versionada ausente:", a.output, file=sys.stderr)
            return 2
        with open(path, "r", encoding="utf-8") as f:
            cur = f.read()
        if cur != out:
            print("FALHA: saída versionada difere da regeneração (entrada mudou?)", file=sys.stderr)
            return 2
        if a.runtime_copy:
            rp = os.path.join(a.root, a.runtime_copy)
            if not os.path.isfile(rp) or open(rp, "r", encoding="utf-8").read() != (mesh_out or out):
                print("FALHA: cópia de runtime ausente ou divergente:", a.runtime_copy, file=sys.stderr)
                return 2
        if errs:
            for e in errs:
                print("GATE:", e, file=sys.stderr)
            return 2
        print("OK: determinístico e gates aprovados (approved=false até gate humano)")
        return 0
    if errs:
        for e in errs:
            print("GATE:", e, file=sys.stderr)
        print("nada escrito", file=sys.stderr)
        return 2
    if mesh_out is not None:
        targets = [(a.output, out), (NETWORK_MESH_OUTPUT, mesh_out)] + \
            ([(a.runtime_copy, mesh_out)] if a.runtime_copy else [])
    else:
        targets = [(a.output, out)] + ([(a.runtime_copy, out)] if a.runtime_copy else [])
    for rel, text in targets:
        path = os.path.join(a.root, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        os.replace(tmp, path)
        print("gravado", rel, len(text), "bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
