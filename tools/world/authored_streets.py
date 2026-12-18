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
import re
import sys

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/world
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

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
    # Altura VISUAL máxima da contenção que sobe até o terreno (encosta/ribanceira
    # acima da pista). Acima disso a própria face do terreno é a contenção: o
    # recorte da cidade visual preserva faces de escarpa (authoredStreets.js,
    # RECORTE), então o muro não precisa (nem deve) subir 25-41 m até a crista.
    # Só visual: a parede de colisão (lateral) segue até o terreno.
    "retaining_visual_max_m": 1.2,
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
    "ground_hole_max_len_m": 0.0, "ground_step_max_len_m": 0.0,
    "corner_nav_step_m": 1.0,
    "vehicle_wheelbase_m": 2.7, "vehicle_max_steer_rad": 0.55, "vehicle_body_check_m": 0.5,
    "autostep_m": 0.24,
    "terrain_fill_cell_m": 4.0,
    "terrain_sliver_width_m": 0.05,   # tira de terreno recortado mais fina que isso
                                      # (fresta entre peças autorais) não é chão: a
                                      # cápsula (raio 0,32 m) não a usa; flutuava como degrau
    # plano de greide do cruzamento (rede): ajuste ao terreno de referência
    # ao longo dos braços até a boca + folga; bocas pousadas no plano e seção
    # do braço torcida do plano ao abaulamento normal (concordância de projeto)
    "junction_plane_extra_m": 4.0,
    "junction_plane_grade_cap": 0.30,
    "junction_warp_len_m": 12.0,
    "axis_fillet_extra_m": 2.0,
    "junction_plane_slack": 0.05,
    "junction_pin_grade_add": 0.01,   # greide máx. somado ao pousar a boca no plano
    "open_side_margin_m": 0.10, "open_side_level_m": 0.5, "open_side_gap_close_m": 3.0,
    "open_side_min_run_m": 1.0, "road_step_tol_m": 0.05, "road_step_minor_tol_m": 0.03, "road_step_max_len_m": 10.0, "road_step_max_dy_m": 0.5,
    "stub_length_m": 20.0,
    "junction_rings": 4,
    "nav_sidewalk_step_m": 5.0,   # nós de calçada ( + vértices do eixo)
    "lane_point_step_m": 1.0,     # resolução da trajetória de faixa
    "connector_point_step_m": 1.0,
    "gore_angle_deg": 35.0,
    "stack_clearance_m": 2.5,       # acima disso: níveis distintos, não sobreposição
    "gore_setback_max_m": 24.0,     # recuo até as pistas se separarem (pavimento
                                    # comum = placa no plano do cruzamento)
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

    def heights_at_edge(self, x, z, ex, ez):
        """Cotas dos triângulos que contêm (x, z), cada uma avaliada no PLANO
        do próprio triângulo no ponto (ex, ez) (folga real numa aresta,
        independente da inclinação dos dois lados)."""
        out = []
        for k in self.grid.get((int(math.floor(x / self.cell)), int(math.floor(z / self.cell))), ()):
            A, B, C, area, role = self.tris[k]
            w0 = ((B[0] - x) * (C[2] - z) - (B[2] - z) * (C[0] - x)) / area
            w1 = ((C[0] - x) * (A[2] - z) - (C[2] - z) * (A[0] - x)) / area
            w2 = 1.0 - w0 - w1
            if w0 >= -1e-9 and w1 >= -1e-9 and w2 >= -1e-9:
                v0 = ((B[0] - ex) * (C[2] - ez) - (B[2] - ez) * (C[0] - ex)) / area
                v1 = ((C[0] - ex) * (A[2] - ez) - (C[2] - ez) * (A[0] - ex)) / area
                out.append(v0 * A[1] + v1 * B[1] + (1.0 - v0 - v1) * C[1])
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
    """Entrada pelo parser estrito SSOT, raiz objeto exigida.

    Com json.load cru, chave duplicada fazia a última vencer (ex.:
    "approved":true depois false, ou o inverso num gate da fonte),
    NaN/1e999 em coordenada atravessava como float não-finito e raiz
    não-objeto lançava AttributeError opaco rio abaixo — contra o
    fail-closed declarado deste gerador (sonda 18/12)."""
    path = os.path.join(root, rel)
    if not os.path.isfile(path):
        raise StreetError("entrada ausente: " + rel)
    with open(path, "r", encoding="utf-8") as f:
        raw = f.read()
    try:
        doc = carregar_json_estrito(raw)
    except ValueError as e:
        raise StreetError("entrada inválida %s: %s" % (rel, e)) from None
    if not isinstance(doc, dict):
        raise StreetError("entrada com raiz não-objeto: " + rel)
    return doc, sha256_file(path)


def fillet_polyline(pts, radius, min_turn_deg=30.0, frac=0.45, step=1.0):
    """Arredonda vértices agudos do eixo (giro > min_turn_deg) com arco de
    raio `radius`, limitado para a tangente caber em `frac` de cada segmento
    vizinho. Eixo com quina viva dobra a seção do lado interno sobre si mesma
    (camadas sobrepostas em cotas diferentes numa ladeira). Retorna (pontos,
    registro de cada arredondamento)."""
    out = [tuple(pts[0])]
    log = []
    for k in range(1, len(pts) - 1):
        a, b, c = pts[k - 1], pts[k], pts[k + 1]
        l0 = norm(sub(b, a)); l1 = norm(sub(c, b))
        t0 = unit(sub(b, a)); t1 = unit(sub(c, b))
        th = math.acos(max(-1.0, min(1.0, dot(t0, t1))))
        if math.degrees(th) <= min_turn_deg or th >= math.pi - 1e-3:
            out.append(tuple(b))
            continue
        tan_h = math.tan(th / 2)
        R = min(radius, frac * min(l0, l1) / tan_h)
        T = R * tan_h
        p0 = sub(b, mul(t0, T)); p1 = add(b, mul(t1, T))
        left = cross(t0, t1) > 0
        nrm = (-t0[1], t0[0]) if left else (t0[1], -t0[0])
        C = add(p0, mul(nrm, R))
        a0 = math.atan2(p0[1] - C[1], p0[0] - C[0]); a1 = math.atan2(p1[1] - C[1], p1[0] - C[0])
        da = a1 - a0
        while da > math.pi:
            da -= 2 * math.pi
        while da < -math.pi:
            da += 2 * math.pi
        nseg = max(2, int(math.ceil(abs(da) * R / step)))
        for i in range(nseg + 1):
            ang = a0 + da * i / nseg
            q = (C[0] + R * math.cos(ang), C[1] + R * math.sin(ang))
            if norm(sub(q, out[-1])) > 1e-3:
                out.append(q)
        log.append({"at": [_r(b[0], 2), _r(b[1], 2)], "turn_deg": _r(math.degrees(th), 1),
                    "radius_m": _r(R, 2), "max_shift_m": _r(R * (1.0 / math.cos(th / 2) - 1.0), 2)})
    if norm(sub(tuple(pts[-1]), out[-1])) > 1e-3:
        out.append(tuple(pts[-1]))
    return out, log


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
            if split_way_changes:
                # rede: quina viva do eixo OSM arredondada (seção sem dobra)
                fp_, flog_ = fillet_polyline([nodes[n] for n in seq_nodes],
                                             width / 2 + PARAMS["axis_fillet_extra_m"])
                if flog_:
                    chains[-1]["polyline"] = Polyline(fp_)
                    chains[-1]["axis_fillets"] = {"classification": "ADAPT_LOCAL", "items": flog_,
                                                  "reason": "eixo OSM com quina viva: arco de raio meia largura + "
                                                            "folga, seção sem dobra do lado interno"}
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


def junction_planes(topo, jgeo, profs0, elev):
    """Plano de greide de cada cruzamento: mínimos quadrados sobre o nó e os
    centros das bocas na 1ª passada dos perfis (onde os braços já chegam,
    com patamar). Cruzamento real tem plano único; bocas que chegam cada uma
    na sua cota, com abaulamento próprio, torcem a placa nas esquinas
    (rampa local muito acima do terreno). Ajustar ao terreno bruto falha em
    escarpa (ladeira íngreme puxa o plano de uma praça plana)."""
    out = {}
    chains_ = {c["id"]: c for c in topo["chains"]}
    for j, jg in jgeo.items():
        J = jg["J"]
        if j not in elev:
            continue
        # peso de cada boca = quanto o braço NÃO pode absorver: braço curto
        # (pouco comprimento construído) quase não se move; o resíduo do
        # ajuste vai para os braços longos (sem estourar greide)
        pts = [(J[0], J[1], elev[j], 0.1)]
        for arm in jg["arms"]:
            c = chains_[arm["chain"]]
            s0_, s1_ = setbacks_for(c, jgeo)
            sm = s0_ if arm["end"] == "start" else s1_
            q = c["polyline"].at(sm)
            # folga do braço: quanto a boca pode subir/descer sem passar do
            # limite de greide da via, espalhando a mudança no trecho construído
            ss0, zz0 = profs0[c["id"]]
            ds0 = ss0[1] - ss0[0] if len(ss0) > 1 else 1.0
            gmax0 = max([abs(zz0[i + 1] - zz0[i]) / ds0 for i in range(len(zz0) - 1)] or [0.0])
            glim0 = (c.get("grade_override") or {}).get("limit") or pick(PARAMS["grade_max"], c["highway"])
            folga = max(0.02, (glim0 - gmax0) * 0.5 * max(1.0, s1_ - s0_))
            pts.append((q[0], q[1], profile_at(profs0[c["id"]], sm), 1.0 / folga))
        if len(pts) < 3:
            continue
        # [z0, gx, gz] com ridge mínimo nos gradientes (braços colineares)
        # cota do nó fixa (mediana do terreno, como sempre): o plano só
        # escolhe a inclinação; mover o nó mudaria o desnível total das vias
        z0 = elev[j]
        a11 = a12 = a22 = b1 = b2 = 0.0; wsum = 0.0
        for x, z, r_, w_ in pts[1:]:
            dx_, dz_ = x - J[0], z - J[1]; e_ = r_ - z0
            a11 += w_ * dx_ * dx_; a12 += w_ * dx_ * dz_; a22 += w_ * dz_ * dz_
            b1 += w_ * dx_ * e_; b2 += w_ * dz_ * e_; wsum += w_
        a11 += 1e-3 * wsum; a22 += 1e-3 * wsum
        det = a11 * a22 - a12 * a12
        if abs(det) < 1e-12:
            continue
        gx = (b1 * a22 - b2 * a12) / det; gz = (a11 * b2 - a12 * b1) / det
        if gx == gx:                                          # não NaN
            g = math.hypot(gx, gz)
            cap = PARAMS["junction_plane_grade_cap"]
            capped = g > cap
            if capped:
                gx, gz = gx * cap / g, gz * cap / g
            res = max(abs(z0 + gx * (x - J[0]) + gz * (z - J[1]) - r_) for x, z, r_, _w in pts)
            out[j] = {"J": (J[0], J[1]), "z0": z0, "g": (gx, gz), "grade": math.hypot(gx, gz),
                      "samples": len(pts), "capped": capped, "max_mouth_move_m": res}
    return out


def plane_at(pl_, x, z):
    return pl_["z0"] + pl_["g"][0] * (x - pl_["J"][0]) + pl_["g"][1] * (z - pl_["J"][1])


def _smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def warp_dz(chain, s, o):
    """Torção da seção junto às bocas (rede): o cruzamento tem plano único;
    a declividade transversal do plano na boca vai a zero ao longo de
    junction_warp_len_m. o = offset assinado (direita +)."""
    w = chain.get("_warp")
    if not w:
        return 0.0
    k = 0.0
    for sm, kk, L, end in w:
        t = (s - sm) / L if end == "start" else (sm - s) / L
        k += kk * (1.0 - _smoothstep(t))
    return k * o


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
    land0 = landing or {}
    for key_ in ("start_pin", "end_pin"):
        if land0.get(key_):
            sp_, zp_ = land0[key_]
            i_ = min(range(len(ss)), key=lambda q: abs(ss[q] - sp_))
            if 0 < i_ < len(ss) - 1:
                ref_f[i_] = zp_; w[i_] = 1e7
    if _RUNTIME.get("steep"):
        # ponta livre (rua que segue além da área exportada / sem junção):
        # amarrada à cota do terreno de referência, para encontrar o chão
        # rente em vez de terminar suspensa ou enterrada
        if not pin0:
            w[0] = 1e7
        if not pin1:
            w[-1] = 1e7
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
        # boca no plano do cruzamento, exata: a suavização preserva só as
        # pontas; o erro e na boca entra inteiro entre nó e boca (sob a placa)
        # e some ao longo do braço numa distância que limita o greide somado
        L_ = ss[-1]
        for key_, sgn in (("start_pin", 1), ("end_pin", -1)):
            if not land0.get(key_):
                continue
            sp_, zp_ = land0[key_]
            e_ = zp_ - profile_at((ss, z), sp_)
            if abs(e_) < 1e-4:
                continue
            inner = (L_ - sp_) if sgn > 0 else sp_          # braço além da boca

            def corrected(D):
                zz = list(z)
                for i_, s_ in enumerate(ss):
                    u = (s_ - sp_) * sgn                     # >0: braço adentro
                    zz[i_] += e_ * (1.0 if u <= 0 else (1.0 - _smoothstep(u / D)))
                return zz

            glim_ = (chain.get("grade_override") or {}).get("limit") or pick(PARAMS["grade_max"], chain["highway"])

            def over(zz):
                # excesso sobre o limite de greide que o gate valida (classe
                # ou exceção declarada da via); patamar é alvo, não limite
                return max(abs(zz[i + 1] - zz[i]) / ds for i in range(len(zz) - 1)) - glim_ * 0.995
            # menor transição que respeita o limite de greide do trecho; se
            # nenhuma couber, a mais longa possível (o gate de greide acusa)
            Dmax = max(1.0, inner - 1.0)
            D = min(max(8.0, abs(e_) * 1.5 / PARAMS["junction_pin_grade_add"]), Dmax)
            zz = corrected(D)
            while over(zz) > 1e-9 and D < Dmax:
                D = min(Dmax, D * 1.4)
                zz = corrected(D)
            z = zz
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
                    # travessia controlada do slice sem classificação
                    # declarada = adaptação de gameplay, nunca verificada
                    "classification": c.get("classification") or "ADAPT_LOCAL",
                    "timing_length_m": _r(math.hypot(p1[0] - p0[0],
                                                    p1[1] - p0[1]), 3),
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
                    "classification": sc.get("classification")
                    or "CANDIDATE_JUNCTION_ARM",
                    "timing_length_m": sc.get("timing_length_m")
                    or sc.get("length_m"),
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

# ------------------------------------------------- contrato de travessias
# Onda 2, tarefa 8: toda travessia do navigation autoral carrega regra
# declarada (boas/crossing-control-decision-v1) ou exclusão justificada
# (do_not_cross com motivo) — zero travessia roteável sem regra. Antes,
# as ~509 crossing_unmarked eram roteáveis sem regra nenhuma
# (regraControleTravessia só age em kind=crossing). O formato normaliza
# kind=crossing + marking=marked|unmarked, que é o que npcGrafo.js e
# urban.js já consomem; quem desenha zebra distingue por marking.
# Consumidores do kind antigo: visualLife.js (balizadores em boca sem
# zebra, regex sobre kind) — follow-up registrado, não editado aqui.
try:
    from tools.runtime.crossing_control import (
        SIGNALIZED_TYPES, decide_crossing_control, timing_travessia,
        validate_crossing_collection)
except ImportError:  # script rodado de dentro de tools/world
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.crossing_control import (  # noqa: E402
        SIGNALIZED_TYPES, decide_crossing_control, timing_travessia,
        validate_crossing_collection)

CROSSING_DEGENERATE_MAX_M = 1.0   # abaixo: artefato de esquina, não travessia
CROSSING_LONG_MIN_M = 15.0        # acima sem refúgio: candidata a exclusão
CROSSING_MIN_LARGEST_SHARE = 0.99  # exclusão nunca derruba a rede abaixo disto
CONFLICT_MAX_DY_M = 3.0           # mesmo limiar de ocupantesCedencia (urban.js)


def _seg_intersect_xz(a, b, c, d):
    """Interseção de segmentos XZ; retorna (t, u) ou None."""
    r = (b[0] - a[0], b[2] - a[2])
    s = (d[0] - c[0], d[2] - c[2])
    den = r[0] * s[1] - r[1] * s[0]
    if abs(den) < 1e-12:
        return None
    t = ((c[0] - a[0]) * s[1] - (c[2] - a[2]) * s[0]) / den
    u = ((c[0] - a[0]) * r[1] - (c[2] - a[2]) * r[0]) / den
    if 0.0 <= t <= 1.0 and 0.0 <= u <= 1.0:
        return t, u
    return None


def _largest_share(node_ids, edges, excluded_ids):
    parent = {k: k for k in node_ids}

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for e in edges:
        if e.get("id") in excluded_ids:
            continue
        if e["from"] in parent and e["to"] in parent:
            parent[find(e["from"])] = find(e["to"])
    sizes = {}
    for k in node_ids:
        sizes[find(k)] = sizes.get(find(k), 0) + 1
    if not sizes:
        return 0, 0.0
    return len(sizes), max(sizes.values()) / len(node_ids)


def _crossing_id(edge, marking):
    """Id determinístico de origem+endpoints (não de índice)."""
    declared = edge.get("crossing_id") or edge.get("crossing")
    if declared:
        return "crossing:autoral:declarada:" + declared
    a, b = sorted((edge["from"], edge["to"]))
    note = edge.get("note") or ""
    if "pista contínua" in note:
        return f"crossing:autoral:repair:{a}>{b}"
    # boca de braço/stub: endpoints sw:<chain>|<lado>|<s> dos dois lados
    pa, pb = a.split("|"), b.split("|")
    if len(pa) == 3 and len(pb) == 3 and pa[0] == pb[0] and pa[2] == pb[2]:
        return f"crossing:autoral:arm:{pa[0][3:]}:{pa[2]}"
    return f"crossing:autoral:arm:{a}>{b}"


def aplicar_contrato_travessias(nav_nodes, nav_edges, road_network,
                               declaradas=None, stub_chain_ids=()):
    """Aplica o contrato de travessias ao navigation + dívida viária.

    Muta ``nav_edges`` (arestas de travessia normalizadas in place) e
    ``road_network`` (campo ``debt``). ``declaradas`` mapeia
    crossing_id -> {classification, signal_group, timing_length_m}
    das travessias com zebra (slice/calçada). Retorna o relatório de
    gates do contrato. Erro de contrato = StreetError (fail-closed:
    nada é publicado com travessia sem regra ou id duplicado).

    Exclusões (do_not_cross com motivo, nunca em massa): degenerada
    (<1 m) ou longa demais sem refúgio (>15 m), somente se a maior
    componente roteável ficar >=99% dos nós após a exclusão
    acumulada; ponte longa/degenerada fica roteável com flag
    (long_crossing/degenerate) para o gate humano. Bloquear tudo por
    omissão derrubaria a rede para 2,9% (prep da tarefa 8).
    """
    declaradas = declaradas or {}
    pos = {nid: n["position"] for nid, n in nav_nodes.items()} \
        if isinstance(nav_nodes, dict) else \
        {n["id"]: n["position"] for n in nav_nodes}
    crossings = [e for e in nav_edges
                 if e.get("kind") in ("crossing", "crossing_unmarked")]
    if not crossings:
        raise StreetError("contrato de travessias: navigation sem travessia")

    # conflitos faixa/conector × travessia, com grade espacial XZ e
    # tolerância de altura (escarpa/viaduto não é conflito em planta)
    cell = 16.0
    grid = {}
    vias = [(v["id"], v.get("points") or [])
            for v in (road_network.get("lanes") or [])
            + (road_network.get("connectors") or [])]
    for vid, pts in vias:
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            for gx in range(int(math.floor(min(a[0], b[0]) / cell)),
                            int(math.floor(max(a[0], b[0]) / cell)) + 1):
                for gz in range(int(math.floor(min(a[2], b[2]) / cell)),
                                int(math.floor(max(a[2], b[2]) / cell)) + 1):
                    grid.setdefault((gx, gz), []).append((vid, a, b))

    def conflitos(a, b):
        achados, descartados_altura = set(), set()
        vistos = set()
        for gx in range(int(math.floor(min(a[0], b[0]) / cell)),
                        int(math.floor(max(a[0], b[0]) / cell)) + 1):
            for gz in range(int(math.floor(min(a[2], b[2]) / cell)),
                            int(math.floor(max(a[2], b[2]) / cell)) + 1):
                for vid, c, d in grid.get((gx, gz), ()):
                    if (vid, id(c)) in vistos:
                        continue
                    vistos.add((vid, id(c)))
                    hit = _seg_intersect_xz(a, b, c, d)
                    if not hit:
                        continue
                    t, u = hit
                    y_cross = a[1] + (b[1] - a[1]) * t
                    y_via = c[1] + (d[1] - c[1]) * u
                    if abs(y_cross - y_via) <= CONFLICT_MAX_DY_M:
                        achados.add(vid)
                    else:
                        descartados_altura.add(vid)
        return sorted(achados), sorted(descartados_altura - achados)

    # 1) normaliza cada travessia (sem decidir exclusão ainda)
    for e in crossings:
        if e["from"] not in pos or e["to"] not in pos:
            raise StreetError(
                f"contrato de travessias: endpoint ausente {e['from']} > {e['to']}")
        a, b = pos[e["from"]], pos[e["to"]]
        length = math.hypot(b[0] - a[0], b[2] - a[2])
        declared_id = e.get("crossing_id") or e.get("crossing")
        decl = declaradas.get(declared_id) or {}
        marking = e.get("marking") or (
            "marked" if (declared_id or e.get("kind") == "crossing")
            else "unmarked")
        classification = decl.get("classification") or e.get("classification") \
            or ("CANDIDATE_JUNCTION_ARM" if marking == "marked"
                else "AUTHORED_ARM_MOUTH")
        signal_group = decl.get("signal_group", e.get("signal_group"))
        e["id"] = _crossing_id(e, marking)
        e["kind"] = "crossing"
        e["marking"] = marking
        if declared_id:
            e["crossing_id"] = declared_id
        e.pop("crossing", None)
        e["classification"] = classification
        e["signal_group"] = signal_group
        e["length_m"] = _r(length, 2)
        timing_length = decl.get("timing_length_m") or e.get("timing_length_m") \
            or length
        e["timing_length_m"] = _r(timing_length, 3)
        if marking == "marked":
            e["width_m"] = PARAMS["crossing_width_m"]
            e["width_status"] = "design_candidate"
            e.setdefault("curb_step_m", 0.0)
        else:
            # mesmo default que travessiasDeCedencia assumia, agora
            # declarado no dado em vez de presumido no runtime
            e["width_m"] = 1.7
            e["width_status"] = "unverified"
            e.setdefault("curb_step_m", PARAMS["curb_height_m"])
        e["approved"] = False
        e.setdefault("note", "travessia declarada (zebra candidata)"
                     if marking == "marked" else
                     "boca do braço sem travessia no dado de controle")
        conflict_ids, height_dropped = conflitos(a, b)
        e["conflict_lane_ids"] = conflict_ids
        if height_dropped:
            e["conflict_height_dropped_ids"] = height_dropped

    ids = [e["id"] for e in crossings]
    if len(set(ids)) != len(ids):
        dup = sorted({i for i in ids if ids.count(i) > 1})
        raise StreetError(f"contrato de travessias: id duplicado {dup}")

    # 2) exclusões pontuais com impacto de conectividade medido
    node_ids = list(pos)
    _, share_before = _largest_share(node_ids, nav_edges, set())
    excluded = {}  # id -> motivo
    candidates = sorted(
        (e for e in crossings
         if e["length_m"] < CROSSING_DEGENERATE_MAX_M
         or e["length_m"] > CROSSING_LONG_MIN_M),
        key=lambda e: (-e["length_m"], e["id"]))
    for e in candidates:
        _, share = _largest_share(node_ids, nav_edges,
                                  set(excluded) | {e["id"]})
        if share >= CROSSING_MIN_LARGEST_SHARE:
            excluded[e["id"]] = (
                f"travessia degenerada de {e['length_m']} m (<1 m): "
                "artefato de esquina, não travessia"
                if e["length_m"] < CROSSING_DEGENERATE_MAX_M else
                f"travessia longa demais sem refúgio ({e['length_m']} m "
                ">15 m) e não é ponte de conectividade")
        elif e["length_m"] > CROSSING_LONG_MIN_M:
            e["long_crossing"] = True
        else:
            e["degenerate"] = True
    _, share_after = _largest_share(node_ids, nav_edges, set(excluded))

    # 3) controle + timing só via crossing_control (dono único)
    for e in crossings:
        if e["id"] in excluded:
            control = decide_crossing_control(None, None)
            control = {**control, "reason": excluded[e["id"]]}
            e["control"] = control
            e["signal_group"] = None
            e["crossing_time_min_s"] = None
            e["ped_phase_min_s"] = None
            e["espera_observacao_s"] = None
            continue
        control = decide_crossing_control(e["classification"],
                                          e["signal_group"])
        e["control"] = control
        if control["control_type"] == "unknown_fail_closed":
            e["signal_group"] = None
            e["crossing_time_min_s"] = None
            e["ped_phase_min_s"] = None
            e["espera_observacao_s"] = None
            excluded[e["id"]] = control["reason"]
            continue
        timing = timing_travessia(
            e["timing_length_m"],
            sinalizada=control["control_type"] in SIGNALIZED_TYPES)
        e["crossing_time_min_s"] = timing["crossing_time_min_s"]
        e["ped_phase_min_s"] = timing["ped_phase_min_s"]
        e["espera_observacao_s"] = timing["espera_observacao_s"]

    erros = validate_crossing_collection(crossings)
    if erros:
        raise StreetError("contrato de travessias inválido: "
                          + "; ".join(erros[:10]))

    # 4) dívida de tráfego estruturada (substitui nota em texto livre)
    lanes = road_network.get("lanes") or []
    connectors = road_network.get("connectors") or []
    pending = [c for c in connectors
               if c.get("turn_restrictions") == "nao_aplicadas_pendente"]
    road_network["debt"] = {
        "turn_restrictions": {
            "status": "nao_aplicadas_pendente" if pending else "aplicadas",
            "connectors_affected": len(pending),
            "connectors_total": len(connectors)},
        "stubs_without_lanes": {
            "count": len(stub_chain_ids),
            "chain_ids": sorted(stub_chain_ids)},
        "lane_width": {
            "status": "candidate_unverified",
            "lanes": len(lanes),
            "distinct_widths_m": sorted({l["width_m"] for l in lanes})},
    }
    road_network["note"] = (
        f"restrições de conversão pendentes em {len(pending)} conectores; "
        f"{len(stub_chain_ids)} stubs sem faixas; ver road_network.debt")

    by_type = {}
    for e in crossings:
        t = e["control"]["control_type"]
        by_type[t] = by_type.get(t, 0) + 1
    return {
        "crossings_total": len(crossings),
        "crossings_marked": sum(1 for e in crossings
                                if e["marking"] == "marked"),
        "crossings_unmarked": sum(1 for e in crossings
                                  if e["marking"] == "unmarked"),
        "crossings_without_control": sum(
            1 for e in crossings if not e.get("control")),
        "crossings_by_control_type": dict(sorted(by_type.items())),
        "crossings_excluded": len(excluded),
        "crossings_excluded_detail": [
            {"id": i, "reason": excluded[i]} for i in sorted(excluded)],
        "crossings_long_kept": sum(1 for e in crossings
                                   if e.get("long_crossing")),
        "crossings_without_conflict": sum(
            1 for e in crossings if not e["conflict_lane_ids"]),
        "crossings_conflict_height_dropped": sum(
            1 for e in crossings if e.get("conflict_height_dropped_ids")),
        "nav_largest_share_before_exclusions": _r(share_before, 4),
        "nav_largest_share_after_exclusions": _r(share_after, 4),
    }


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
        if chain.get("_warp"):
            for k_ in ("o1", "o2", "o2t", "o3", "o4"):
                o_, y_ = cols[side][k_]
                cols[side][k_] = (o_, y_ + warp_dz(chain, s, o_))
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
            probe = add(q4, mul(out_dir, 1.0))
            zt = sampler.top(probe[0], probe[1])
            # fachada (contorno de prédio candidato) só encerra a calçada se o
            # terreno além está na cota dela; senão é degrau no vazio (o jogo
            # não tem colisão de prédio): concordância/contenção normal
            facade_ok = not _RUNTIME.get("steep") or zt is None or abs(zt - z4) <= PARAMS["autostep_m"]
            if fp <= PARAMS["facade_contact_m"] and facade_ok:
                info["transition"] = {"kind": "fachada", "tw": 0.0, "z_end": z4}
                continue
            if not facade_ok:
                fp = 1e9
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
                if _RUNTIME.get("steep") and ha <= 0.05 and hb <= 0.05:
                    # meio-fio rebaixado sem parede: a face é chão (sem fresta)
                    meshes["sidewalk"].quad(
                        A["P"](*A["cols"][side]["o2"]), B["P"](*B["cols"][side]["o2"]),
                        B["P"](*B["cols"][side]["o2t"]), A["P"](*A["cols"][side]["o2t"]))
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
                    # borda de queda < 2,5 m: face fechada até o terreno
                    la = ta["z_end"] if ta["kind"] == "borda_queda" and za - ta["z_end"] < 2.5 else za
                    lb = tb["z_end"] if tb["kind"] == "borda_queda" and zb - tb["z_end"] < 2.5 else zb
                    meshes["lateral"].quad(A["P"](oa, min(la, za)), B["P"](ob, min(lb, zb)),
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
    a4 = A["P"](oa, za); b4 = B["P"](ob, zb)
    steep = ta["kind"] in ("contencao", "borda_queda") or tb["kind"] in ("contencao", "borda_queda")
    if steep and wall is not None:
        # muro visual: contenção que sobe é limitada a retaining_visual_max_m
        # (a face natural do terreno continua acima); borda de queda segue até o terreno
        def topo(tr, z4):
            return min(tr["z_end"], z4 + PARAMS["retaining_visual_max_m"]) if tr["kind"] == "contencao" else tr["z_end"]
        a5 = A["P"](oa + sg * ta["tw"] / A["miter"], topo(ta, za))
        b5 = B["P"](ob + sg * tb["tw"] / B["miter"], topo(tb, zb))
        wall.quad(a4, b4, b5, a5, face_dir=mul(A["r"], -sg))
    else:
        a5 = A["P"](oa + sg * ta["tw"] / A["miter"], ta["z_end"])
        b5 = B["P"](ob + sg * tb["tw"] / B["miter"], tb["z_end"])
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
    boundary_src = []      # ("mouth"|"corner"|"splice", k, índice) por ponto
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
        boundary_src += [("mouth", k, i) for i in range(lo, hi)]
        mouth_keys.update((_r(q[0]), _r(q[2])) for q in m["pts"])
        if k in splice:
            boundary.append(splice[k][2])
            boundary_src.append(("splice", k, 0))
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
        for gi, (q, d, z, f) in enumerate(gpts[1:-1], start=1):
            boundary.append((q[0], z, q[1]))
            boundary_src.append(("corner", k, gi))
        corner_paths.append({"k": k, "pts": gpts, "A": m, "B": mb, "corner": corner})
    # pista do cruzamento: leque a partir do nó se estrelado, senão ear-clip
    poly2 = [(p[0], p[2]) for p in boundary]
    # remove duplicados consecutivos
    clean = []
    clean_src = []
    for i, p in enumerate(boundary):
        is_mouth = boundary_src[i][0] == "mouth"
        if clean and norm(sub((p[0], p[2]), (clean[-1][0], clean[-1][2]))) < P["boundary_merge_m"]:
            if is_mouth and clean_src[-1][0] != "mouth":
                clean[-1] = p
                clean_src[-1] = boundary_src[i]
            continue
        clean.append(p)
        clean_src.append(boundary_src[i])
    if norm(sub((clean[0][0], clean[0][2]), (clean[-1][0], clean[-1][2]))) < 1e-4:
        clean.pop()
        clean_src.pop()
    boundary = clean
    boundary_src = clean_src
    poly2 = [(p[0], p[2]) for p in boundary]
    zJ = elev[j]
    cxz = find_star_center(poly2, J)
    star = cxz is not None
    center = (cxz[0], zJ, cxz[1]) if star else (J[0], zJ, J[1])
    if jg.get("plane"):
        center = (center[0], plane_at(jg["plane"], center[0], center[2]), center[2])
    arm_lim = max([((chains[a["chain"]].get("grade_override") or {}).get("limit") or 0.0)
                   for a in arms] + [0.0])
    slope_lim = max(P["intersection_slope_max"], arm_lim + 0.02)
    if jg.get("plane"):
        slope_lim = max(slope_lim, jg["plane"]["grade"] + P["junction_plane_slack"])
    fixed = [src[0] == "mouth" for src in boundary_src]
    if star:
        pln_ = jg.get("plane")
        tris, bz = harmonic_polar_patch(center, boundary, P["junction_rings"],
                                        fixed=fixed, slope_limit=slope_lim,
                                        base=(lambda x_, z_: plane_at(pln_, x_, z_)) if pln_ else None)
        boundary = [(p[0], bz[i], p[2]) for i, p in enumerate(boundary)]
    else:
        try:
            idx_tris = ear_clip(poly2)
            xz = {i: (p[0], p[2]) for i, p in enumerate(boundary)}
            zz = {i: p[1] for i, p in enumerate(boundary)}
            nb_ = len(boundary)
            adj = {i: [((i - 1) % nb_, norm(sub(xz[i], xz[(i - 1) % nb_]))),
                       ((i + 1) % nb_, norm(sub(xz[i], xz[(i + 1) % nb_])))]
                   for i in range(nb_)}
            _slope_limit_relax(xz, zz, adj,
                               [i for i in range(nb_) if not fixed[i]], slope_lim)
            boundary = [(p[0], zz[i], p[2]) for i, p in enumerate(boundary)]
            tris = [(boundary[a], boundary[b], boundary[c]) for a, b, c in idx_tris]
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
    # cota ajustada do contorno vale também p/ sarjeta/meio-fio da esquina
    cp_by_k = {cp["k"]: cp for cp in corner_paths}
    for (kind, k, gi), p in zip(boundary_src, boundary):
        if kind == "corner" and k in cp_by_k:
            q, d, _z, f = cp_by_k[k]["pts"][gi]
            cp_by_k[k]["pts"][gi] = (q, d, p[1], f)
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
            if jg.get("plane"):
                # mesma declividade transversal do plano das bocas (torção):
                # calçada da esquina continua a dos braços, sem salto
                pg_ = jg["plane"]["g"]
                z2t += pg_[0] * (o2t[0] - q[0]) + pg_[1] * (o2t[1] - q[1])
                z3 += pg_[0] * (o3[0] - q[0]) + pg_[1] * (o3[1] - q[1])
                z4 += pg_[0] * (o4[0] - q[0]) + pg_[1] * (o4[1] - q[1])
            if i == 0:
                tr = trA; z4 = A["cols"]["right"]["o4"][1]; z3 = A["cols"]["right"]["o3"][1]
                z2t = A["cols"]["right"]["o2t"][1]
            elif i == npts - 1:
                tr = trB; z4 = B["cols"]["left"]["o4"][1]; z3 = B["cols"]["left"]["o3"][1]
                z2t = B["cols"]["left"]["o2t"][1]
            else:
                tw = lerp(trA["tw"], trB["tw"], f)
                fp = ray_to_footprints(o4, d, footprints, 6.0)
                if _RUNTIME.get("steep"):
                    pr_ = add(o4, mul(d, 1.0))
                    zt_ = sampler.top(pr_[0], pr_[1])
                    if zt_ is not None and abs(zt_ - z4) > P["autostep_m"]:
                        fp = 1e9                      # degrau no vazio: não é fachada
                        tw = max(tw, P["transition_min_m"])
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
            elif _RUNTIME.get("steep"):
                cmeshes["sidewalk"].quad(a["g"], b["g"], b["t"], a["t"])   # face rebaixada é chão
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
                # borda de queda < 2,5 m: o muro desce até o terreno (face fechada)
                lo_a = a["tr"]["z_end"] if a["tr"]["kind"] == "borda_queda" and a["o4"][1] - a["tr"]["z_end"] < 2.5 else a["o4"][1]
                lo_b = b["tr"]["z_end"] if b["tr"]["kind"] == "borda_queda" and b["o4"][1] - b["tr"]["z_end"] < 2.5 else b["o4"][1]
                wq = ((a["o4"][0], min(lo_a, a["o4"][1]), a["o4"][2]), (b["o4"][0], min(lo_b, b["o4"][1]), b["o4"][2]),
                      (b["o4"][0], top_b, b["o4"][2]), (a["o4"][0], top_a, a["o4"][2]))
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
        # caminho pedonal segue o anel da calçada da esquina (a corda
        # reta cortava meio-fio/pista e prendia o pedestre na esquina)
        path_pts = []
        for rr in ring:
            q = lerp2((rr["o3"][0], rr["o3"][2]), (rr["o4"][0], rr["o4"][2]), 0.5)
            pos = [_r(q[0]), _r((rr["o3"][1] + rr["o4"][1]) / 2), _r(q[1])]
            if not path_pts or math.hypot(pos[0] - path_pts[-1][0],
                                          pos[2] - path_pts[-1][2]) >= 0.75:
                path_pts.append(pos)
        last = ring[-1]
        q = lerp2((last["o3"][0], last["o3"][2]), (last["o4"][0], last["o4"][2]), 0.5)
        pos = [_r(q[0]), _r((last["o3"][1] + last["o4"][1]) / 2), _r(q[1])]
        if path_pts[-1] != pos:
            path_pts.append(pos)
        nav["corners"].append({"junction": j, "corner": cp["k"], "path": path_pts,
                               "position": [_r(nav_mid[0]), _r((mid["o3"][1] + mid["o4"][1]) / 2), _r(nav_mid[1])],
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


def _slope_limit_relax(xz, z, adj, free, slope_limit, passes=800):
    """Projeção iterativa no cone de rampa: cada nó livre fica a no
    máximo slope_limit*distância dos vizinhos, o mais perto possível da
    média harmônica deles. Boca de braço é fixa (costura exata); ponto
    de esquina do contorno é livre (a cota interpolada entre sarjetas
    vizinhas concentrava a rampa). Se as bocas fixas forem incompatíveis
    com o limite, o nó cai no meio do intervalo inviável: a violação
    restante é a mínima possível e continua visível no gate."""
    if not slope_limit:
        return z
    lim = slope_limit * 0.85   # margem p/ gradiente do triângulo vs aresta
    for _ in range(passes):
        delta = 0.0
        for k in free:
            lo, hi = -1e18, 1e18
            num = den = 0.0
            for q, d in adj[k]:
                lo = max(lo, z[q] - lim * d)
                hi = min(hi, z[q] + lim * d)
                w = 1.0 / max(d, 0.05)
                num += w * z[q]; den += w
            v = num / den if den else z[k]
            v = min(max(v, lo), hi) if lo <= hi else (lo + hi) / 2.0
            delta = max(delta, abs(v - z[k]))
            z[k] = v
        if delta < 1e-6:
            break
    return z


def harmonic_polar_patch(center, boundary, rings, fixed=None, slope_limit=None, base=None):
    """Superfície única do cruzamento: anéis polares entre o nó e o
    contorno (bocas dos braços + raios de esquina), cotas por relaxação
    harmônica com projeção no limite de rampa. `fixed[i]` marca ponto
    de boca (cota intocável, costura exata); os demais pontos do
    contorno ajustam a cota. Retorna (triângulos, cotas do contorno).
    `base(x, z)`: plano de greide do cruzamento; a relaxação age só sobre o
    RESÍDUO do contorno em relação a ele (abaulamento, sarjeta: centímetros),
    então o interior é o plano + resíduo limitado (princípio do máximo), sem
    dobra local; nesse caso não há projeção de rampa (o plano já é a rampa)."""
    nb = len(boundary)
    fixed = fixed or [True] * nb
    if base is not None:
        res_b = [(b[0], b[1] - base(b[0], b[2]), b[2]) for b in boundary]
        tris_r, bz_r = harmonic_polar_patch((center[0], 0.0, center[2]), res_b, rings, fixed=fixed)
        tris_ = [tuple((v[0], v[1] + base(v[0], v[2]), v[2]) for v in t) for t in tris_r]
        return tris_, [bz_r[i] + base(boundary[i][0], boundary[i][2]) for i in range(nb)]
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
        out = [((i - 1) % nb, r), ((i + 1) % nb, r)]
        if r < rings:
            out.append((i, r + 1))
        out.append("c" if r == 1 else (i, r - 1))
        return out
    free = ["c"] + [(i, r) for i in range(nb) for r in range(1, rings)] + \
           [(i, rings) for i in range(nb) if not fixed[i]]
    adj = {}
    for k in free:
        adj[k] = [(q, math.hypot(xz[k][0] - xz[q][0], xz[k][1] - xz[q][1]))
                  for q in nbrs(k)]
    for _ in range(400):
        delta = 0.0
        for k in free:
            num = den = 0.0
            for q, d in adj[k]:
                w = 1.0 / max(d, 0.05)
                num += w * z[q]; den += w
            v = num / den
            delta = max(delta, abs(v - z[k]))
            z[k] = v
        if delta < 1e-5:
            break
    _slope_limit_relax(xz, z, adj, free, slope_limit)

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
    return tris, [z[(i, rings)] for i in range(nb)]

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
                    # na linha da emenda, todas as superfícies na mesma cota;
                    # ponto exatamente sobre a emenda pode não estar DENTRO de
                    # triângulo algum (numérico): amostra a 1 cm de cada lado
                    hq = [t[0] for t in road_now.heights(q[0], q[2]) if abs(t[0] - q[1]) <= win]
                    if not hq:
                        for ox, oz in ((tq[0], tq[1]), (-tq[0], -tq[1]), (tq[1], -tq[0]), (-tq[1], tq[0])):
                            hq += [t[0] for t in road_now.heights(q[0] + ox * 0.01, q[2] + oz * 0.01)
                                   if abs(t[0] - q[1]) <= win]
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
        pln = jgeo[jr["node_id"]].get("plane")
        if pln is not None:
            jr["plane_grade"] = _r(pln["grade"], 3)
            jr["plane_samples"] = pln["samples"]
            if pln["capped"]:
                jr["plane_capped"] = True
            if pln["grade"] + PARAMS["junction_plane_slack"] > slope_lim:
                # a placa É o plano ajustado ao terreno (KEEP_REAL_REFERENCE);
                # folga = abaulamento/sarjeta/torção das bocas
                slope_lim = pln["grade"] + PARAMS["junction_plane_slack"]
                jr["slope_limit_basis"] = "junction_plane_terrain_fit"
        jr["max_slope"] = _r(slope, 3)
        jr["slope_limit"] = _r(slope_lim, 3)
        jr["mouth_points_unsupported"] = seam_bad
        if (slope > slope_lim or seam_bad) and os.environ.get("BOAS_DIAG"):
            jr["raw_tris"] = [[[_r(v) for v in jm.pos[i]] for i in jm.idx[k:k + 3]] for k in ks]
        if seam_bad and slope <= slope_lim:
            # costura imperfeita num ponto de boca: a placa FICA (removê-la abre
            # um vazio maior que o defeito); o efeito físico é medido pelos
            # gates de buraco/degrau/degrau de rodagem; registrado p/ revisão
            jr["mouth_seam_review"] = {"points": seam_bad, "classification": "NEEDS_REVIEW",
                                       "reason": "ponto de boca sem as duas superfícies na mesma cota a 5 cm "
                                                 "(pista encostada na boca); gates físicos medem o efeito"}
        if slope > slope_lim:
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

    def height(self, cid, s, d, x=None, z=None):
        P = PARAMS
        c = self.chains[cid]
        W = c["width_m"]; G = P["gutter_width_m"]
        z0 = profile_at(self.profs[cid], s)
        if c.get("_warp") and x is not None:
            # torção: offset ASSINADO (d é distância sem sinal)
            fp_, _t_, fr_, _m_ = c["polyline"].frame(min(max(s, 1e-6), c["polyline"].length - 1e-6))
            o_ = (x - fp_[0]) * fr_[0] + (z - fp_[1]) * fr_[1]
            z0 += warp_dz(c, s, max(-W / 2, min(W / 2, o_)))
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
        z_self = profile_at(own_prof, s) - P["crown_crossfall"] * (W / 2 - P["gutter_width_m"]) - P["gutter_drop_m"] \
            + warp_dz(chain, s, sg * (W / 2))
        hit = False
        for cid, (d, so) in index.covers(q[0], q[1], margin=P["open_side_margin_m"]).items():
            if cid == chain["id"]:
                continue
            if abs(index.height(cid, so, d, q[0], q[1]) - z_self) <= P["open_side_level_m"]:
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


def _key3(p):
    return (round(p[0], 3), round(p[1], 3), round(p[2], 3))


def refine_shared_road(meshes, index, roles=("intersection", "carriageway", "gutter"), lmax=1.5, passes=4):
    """Refino CONFORME da malha de rodagem onde duas ou mais vias se cobrem
    (pistas encostadas): arestas mais longas que lmax são divididas ao meio
    em todos os triângulos que as contêm (de qualquer papel), sem fresta.
    A mistura só move vértices; triângulo de 8 m sobre a emenda de duas
    pistas não tem vértice onde as seções divergem. Os pontos novos ficam
    no plano do triângulo original (forma inalterada até a mistura)."""
    def ekey(a, b):
        return (a, b) if a <= b else (b, a)
    total = 0
    for _ in range(passes):
        marked = set()
        for r in roles:
            m = meshes.get(r)
            if m is None:
                continue
            for k in range(0, len(m.idx), 3):
                P3 = [m.pos[i] for i in m.idx[k:k + 3]]
                cx = (P3[0][0] + P3[1][0] + P3[2][0]) / 3; cz = (P3[0][2] + P3[1][2] + P3[2][2]) / 3
                if len(index.covers(cx, cz)) >= 2 or any(len(index.covers(q[0], q[2])) >= 2 for q in P3):
                    for a, b in ((0, 1), (1, 2), (2, 0)):
                        A_, B_ = P3[a], P3[b]
                        if math.hypot(B_[0] - A_[0], B_[2] - A_[2]) > lmax:
                            marked.add(ekey(A_, B_))
        if not marked:
            break
        for r in roles:
            m = meshes.get(r)
            if m is None:
                continue
            new = Mesh(m.role, m.layer, m.material)
            for k in range(0, len(m.idx), 3):
                P3 = [m.pos[i] for i in m.idx[k:k + 3]]
                Mesh.current_tag = m.tags[k // 3]
                sp = [ekey(P3[a], P3[(a + 1) % 3]) in marked for a in range(3)]
                if not any(sp):
                    new.tri(*P3)
                    continue
                M = [tuple((P3[a][c] + P3[(a + 1) % 3][c]) / 2 for c in range(3)) for a in range(3)]
                n_ = sum(sp)
                if n_ == 3:
                    new.tri(P3[0], M[0], M[2]); new.tri(M[0], P3[1], M[1])
                    new.tri(M[2], M[1], P3[2]); new.tri(M[0], M[1], M[2])
                elif n_ == 1:
                    a = sp.index(True)
                    o = (a + 2) % 3
                    new.tri(P3[a], M[a], P3[o]); new.tri(M[a], P3[(a + 1) % 3], P3[o])
                else:
                    a = sp.index(False)                  # aresta inteira: a -> a+1
                    b_, c_ = (a + 1) % 3, (a + 2) % 3     # divididas: b_->c_ e c_->a
                    new.tri(P3[a], P3[b_], M[b_]); new.tri(P3[a], M[b_], M[c_]); new.tri(M[b_], P3[c_], M[c_])
                total += 1
            meshes[r] = new
    return total


def blend_shared_road(meshes, index, roles=("intersection", "carriageway", "gutter"), moves=None, arms=None):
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
        # placa de cruzamento: os braços dela encontram a placa na boca por
        # construção; além da boca, a seção do braço extrapolada não é cota
        # da placa (rede: placa = plano do cruzamento). Só pistas encostadas
        # que NÃO são braço daquele cruzamento entram na mistura
        own = {}
        if arms and role == "intersection":
            for kk in range(0, len(m.idx), 3):
                a_ = arms.get(m.tags[kk // 3])
                if a_:
                    for i_ in m.idx[kk:kk + 3]:
                        own.setdefault(i_, set()).update(a_)
        for k, p in enumerate(m.pos):
            cov = index.covers(p[0], p[2])
            if not cov:
                continue
            skip = own.get(k, ())
            num = 0.0; den = 0.0; n = 0
            for cid, (d, so) in cov.items():
                if cid in skip:
                    continue
                h = index.height(cid, so, d, p[0], p[2])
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
                if moves is not None:
                    moves[_key3(p)] = m.pos[k]
                moved += 1
    return moved, dmax


def weld_road_seams(meshes, roles=("intersection", "carriageway", "gutter"), max_dy=0.30, tol=0.005, moves=None):
    """Solda de emenda entre superfícies de rodagem: (1) remove junções em
    T inserindo, em cada aresta de contorno, os vértices de contorno de
    outras peças que caem sobre ela; (2) iguala a cota dos vértices
    coincidentes em planta (média) quando o desnível é <= max_dy. Acima
    disso o desnível é real (meio-fio/contenção) e fica para o gate."""
    ms = [meshes[r] for r in roles if r in meshes]
    rank = [PRIORITY.index(r) if r in PRIORITY else len(PRIORITY) for r in roles if r in meshes]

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
        # âncora: superfície de maior prioridade presente (placa de cruzamento
        # > pista > sarjeta > meio-fio > rampa > calçada); a média só entre
        # peças do mesmo papel (pistas encostadas). Média entre papéis
        # entortava a placa projetada em direção à calçada/sarjeta vizinha
        top = min(rank[mi] for mi, _ in mem)
        ya = [ms[mi].pos[i][1] for mi, i in mem if rank[mi] == top]
        y = _r(sum(ya) / len(ya))
        x0, z0 = min(xs)
        for mi, i in mem:
            if moves is not None:
                moves[_key3(ms[mi].pos[i])] = (x0, y, z0)
            ms[mi].pos[i] = (x0, y, z0)
        welded += 1; dmax = max(dmax, hi - lo)
    # piso não tem face vertical: lascas criadas pela solda saem
    for r in roles:
        if r in meshes:
            meshes[r] = _drop_slivers(meshes[r])
    return {"welded_vertices": welded, "max_dy_welded_m": _r(dmax, 3), "seams_kept_over_max": kept}


def conform_road_seams(meshes, roles=("intersection", "carriageway", "gutter"), max_dy=0.30, probe=0.03,
                       passes=2, moves=None):
    """Conformação das emendas NÃO coincidentes de superfícies de rodagem
    (pista encostada em placa/pista sem vértice comum): cada vértice de borda
    passa a seguir a superfície vizinha logo além da borda quando o desnível
    é pequeno (<= max_dy; acima disso é contenção/meio-fio real). Vizinha de
    prioridade maior manda; mesma prioridade: média. Retorna vértices movidos."""
    rank = {r: (PRIORITY.index(r) if r in PRIORITY else len(PRIORITY)) for r in roles}
    moved = 0
    for _ in range(passes):
        js = {r: meshes[r].to_json() for r in roles if r in meshes}
        samp = {r: SurfaceSampler([js[r]]) for r in js}
        for r in js:
            m = meshes[r]
            cnt = {}
            for k in range(0, len(m.idx), 3):
                for a, b, c in ((0, 1, 2), (1, 2, 0), (2, 0, 1)):
                    ia, ib = m.idx[k + a], m.idx[k + b]
                    e = (ia, ib) if ia <= ib else (ib, ia)
                    cnt.setdefault(e, []).append(m.idx[k + c])
            newy = {}
            for (ia, ib), opp in cnt.items():
                if len(opp) != 1:
                    continue
                A_, B_, C_ = m.pos[ia], m.pos[ib], m.pos[opp[0]]
                L = math.hypot(B_[0] - A_[0], B_[2] - A_[2])
                if L < 1e-4:
                    continue
                nx, nz = (B_[2] - A_[2]) / L, -(B_[0] - A_[0]) / L
                mx, mz = (A_[0] + B_[0]) / 2, (A_[2] + B_[2]) / 2
                if (C_[0] - mx) * nx + (C_[2] - mz) * nz > 0:
                    nx, nz = -nx, -nz
                for vi in (ia, ib):
                    P_ = m.pos[vi]
                    best = None
                    for r2, S2 in samp.items():
                        if rank[r2] > rank[r]:
                            continue
                        for h, _ in S2.heights(P_[0] + nx * probe, P_[2] + nz * probe):
                            dy = h - P_[1]
                            if 0.005 < abs(dy) <= max_dy and (best is None or abs(dy) < abs(best[0])):
                                best = (dy, rank[r2] < rank[r])
                    if best is not None:
                        tgt = P_[1] + (best[0] if best[1] else best[0] / 2)
                        newy.setdefault(vi, []).append(tgt)
            for vi, ys in newy.items():
                P_ = m.pos[vi]
                q = (P_[0], _r(sum(ys) / len(ys)), P_[2])
                if moves is not None:
                    moves[_key3(P_)] = q
                m.pos[vi] = q
                moved += 1
    return moved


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


# ------------------------------------------------ terreno inteiro
def _point_in_tri_xz(t, x, z):
    (x0, _, z0), (x1, _, z1), (x2, _, z2) = t
    d = (x1 - x0) * (z2 - z0) - (z1 - z0) * (x2 - x0)
    if abs(d) < 1e-12:
        return False
    w1 = ((x - x0) * (z2 - z0) - (z - z0) * (x2 - x0)) / d
    w2 = ((x1 - x0) * (z - z0) - (z1 - z0) * (x - x0)) / d
    return w1 >= -1e-9 and w2 >= -1e-9 and 1 - w1 - w2 >= -1e-9


def _plane_y_tri(t, x, z):
    (x0, y0, z0), (x1, y1, z1), (x2, y2, z2) = t
    d = (x1 - x0) * (z2 - z0) - (z1 - z0) * (x2 - x0)
    if abs(d) < 1e-12:
        return (y0 + y1 + y2) / 3
    w1 = ((x - x0) * (z2 - z0) - (z - z0) * (x2 - x0)) / d
    w2 = ((x1 - x0) * (z - z0) - (z1 - z0) * (x - x0)) / d
    return y0 + w1 * (y1 - y0) + w2 * (y2 - y0)


def terrain_fill(terrain_meshes, cover_meshes, cell=2.0, stack=2.5):
    """Terreno de colisão da área inteira: terreno de referência recortado
    de forma EXATA sob o chão autoral (pista, calçada, concordância...),
    por célula de 2 m (cada pedaço só enfrenta os candidatos da própria
    célula). Terreno mais de `stack` m ABAIXO do chão autoral (sob viaduto)
    fica; terreno acima ou rente sai (a rua em corte tem contenção até o
    topo). Alturas no plano do triângulo original."""
    cover = []
    grid = {}
    for m in cover_meshes:
        for t in mesh_triangles(m):
            k = len(cover)
            cover.append(t)
            x0 = int(math.floor(min(v[0] for v in t) / cell)); x1 = int(math.floor(max(v[0] for v in t) / cell))
            z0 = int(math.floor(min(v[2] for v in t) / cell)); z1 = int(math.floor(max(v[2] for v in t) / cell))
            for gx in range(x0, x1 + 1):
                for gz in range(z0, z1 + 1):
                    grid.setdefault((gx, gz), []).append(k)

    def covered(x, z, y):
        for k in grid.get((int(math.floor(x / cell)), int(math.floor(z / cell))), ()):
            t = cover[k]
            if _point_in_tri_xz(t, x, z) and _plane_y_tri(t, x, z) - stack <= y:
                return True
        return False

    def cover_level(x, z):
        # cotas da cobertura que contém (x, z)
        out_ = []
        for k in grid.get((int(math.floor(x / cell)), int(math.floor(z / cell))), ()):
            t = cover[k]
            if _point_in_tri_xz(t, x, z):
                out_.append(_plane_y_tri(t, x, z))
        return out_

    out = Mesh("terrain", "collision", "terreno")
    Mesh.current_tag = "terrain_fill"
    stats = {"input_triangles": 0, "untouched": 0, "clipped": 0, "dropped_slivers": 0}
    for m in terrain_meshes:
        for tri in mesh_triangles(m):
            stats["input_triangles"] += 1
            xs = [v[0] for v in tri]; zs = [v[2] for v in tri]
            gx0 = int(math.floor(min(xs) / cell)); gx1 = int(math.floor(max(xs) / cell))
            gz0 = int(math.floor(min(zs) / cell)); gz1 = int(math.floor(max(zs) / cell))
            if not any(grid.get((gx, gz)) for gx in range(gx0, gx1 + 1) for gz in range(gz0, gz1 + 1)):
                out.tri(*tri)
                stats["untouched"] += 1
                continue
            stats["clipped"] += 1
            for gx in range(gx0, gx1 + 1):
                for gz in range(gz0, gz1 + 1):
                    cx0, cz0 = gx * cell, gz * cell
                    cx1, cz1 = cx0 + cell, cz0 + cell
                    pc = [tuple(v) for v in tri]
                    for a, b in (((cx0, cz0), (cx1, cz0)), ((cx1, cz0), (cx1, cz1)),
                                 ((cx1, cz1), (cx0, cz1)), ((cx0, cz1), (cx0, cz0))):
                        pc = _clip_halfplane(pc, a, b, keep_left=True)
                        if len(pc) < 3:
                            break
                    if len(pc) < 3:
                        continue
                    local = [pc]; touched = False
                    for k in sorted(grid.get((gx, gz), ())):
                        o = cover[k]
                        if max(v[0] for v in o) < cx0 or min(v[0] for v in o) > cx1 or \
                                max(v[2] for v in o) < cz0 or min(v[2] for v in o) > cz1:
                            continue
                        hit = [q for q in local if _sat_overlap(q, o)]
                        if not hit:
                            continue
                        # nível: só sai o que não está bem abaixo (viaduto)
                        ov = _overlap_poly(tri, o)
                        if ov and all(_plane_y_tri(tri, q[0], q[2]) < _plane_y_tri(o, q[0], q[2]) - stack for q in ov):
                            continue
                        touched = True
                        nl = []
                        for q in local:
                            nl.extend(_subtract(q, o) if _sat_overlap(q, o) else [q])
                        local = nl
                        if not local:
                            break
                    for q in local:
                        if touched:
                            # só lasca degenerada (< 2 cm²) ou pedaço com centróide
                            # estritamente sob a cobertura; faixas finas junto à
                            # borda FICAM (senão abrem fresta em volta de tudo)
                            if _area2(q) < 2e-4:
                                stats["dropped_slivers"] += 1
                                continue
                            # lasca de emenda: sobra de arredondamento (mm) ou
                            # fresta (cm) entre peças da cobertura. Mais fina que
                            # terrain_sliver_width_m não é chão (a cápsula de
                            # 0,32 m não a usa) e a borda dela virava "degrau" e
                            # muro de contenção no meio da pista/meio-fio
                            if _piece_width(q) < PARAMS["terrain_sliver_width_m"] and \
                                    _floating_strip(q, tri, cover_level, PARAMS["autostep_m"]):
                                stats["dropped_seam_slivers"] = stats.get("dropped_seam_slivers", 0) + 1
                                continue
                            cx = sum(v[0] for v in q) / len(q); cz = sum(v[2] for v in q) / len(q)
                            # sai só se estiver coberto POR INTEIRO (centróide e
                            # pontos médios até cada vértice): pedaço só em parte
                            # sob a cobertura preenche vazio entre peças autorais
                            probes_ = [(cx, cz)] + [((cx + v[0]) / 2, (cz + v[2]) / 2) for v in q]
                            if all(covered(px_, pz_, _plane_y_tri(tri, px_, pz_)) for px_, pz_ in probes_):
                                stats["dropped_slivers"] += 1
                                continue
                        for i in range(1, len(q) - 1):
                            out.tri(*[(v[0], _r(_plane_y_tri(tri, v[0], v[2])), v[2]) for v in (q[0], q[i], q[i + 1])])
    return out, stats


def sub3(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def cross3(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _wall_segments(lateral_mesh):
    """Muros como TRECHOS em planta: triângulos verticais agrupados pela
    projeção (segmento XZ); em cada ponta, base = menor cota e topo = maior.
    Ler "os dois vértices mais baixos" do triângulo erra em muro inclinado
    (ponta alta de um lado mais baixa que a base do outro). Retorna
    [(a_base, b_base, top_a, top_b)]."""
    groups = {}
    for t in mesh_triangles(lateral_mesh):
        xz = sorted({(round(q[0], 3), round(q[2], 3)) for q in t})
        if len(xz) != 2:
            continue
        g = groups.setdefault(tuple(xz), {xz[0]: [], xz[1]: []})
        for q in t:
            g[(round(q[0], 3), round(q[2], 3))].append(q[1])
    out = []
    for (p0, p1), g in groups.items():
        if math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 0.02:
            continue
        out.append(((p0[0], min(g[p0]), p0[1]), (p1[0], min(g[p1]), p1[1]), max(g[p0]), max(g[p1])))
    return out


def ground_seam_audit(ground_meshes, lateral_mesh, reference, autostep=0.24, probe=0.03,
                      declared=None, cell=1.0, return_edges=False):
    """Emenda do chão inteiro (autoral + terreno): toda borda do chão andável
    tem, 3 cm para fora, (a) chão na mesma cota (<= autostep) ou (b) uma
    parede de colisão declarada ao longo dela. Onde o terreno de referência
    existe e não há chão: BURACO. Chão com desnível > autostep sem parede:
    DEGRAU intransponível. Fora da referência (mar, borda do mapa) não conta."""
    S = SurfaceSampler(ground_meshes)
    R = SurfaceSampler(reference)
    walls = {}
    for a, b, ta, tb in _wall_segments(lateral_mesh):
        for gx in range(int(math.floor(min(a[0], b[0]) / cell)), int(math.floor(max(a[0], b[0]) / cell)) + 1):
            for gz in range(int(math.floor(min(a[2], b[2]) / cell)), int(math.floor(max(a[2], b[2]) / cell)) + 1):
                walls.setdefault((gx, gz), []).append((a, b, ta, tb))

    def wall_near(x, z, y, y_hi=None):
        # parede tem de cobrir a FACE do desnível: base no nível baixo e topo
        # até o nível alto (meio-fio de 15 cm ao lado de degrau de 50 cm não
        # fecha a face; o resto seria parede invisível na borda do piso)
        y_hi = y if y_hi is None else y_hi
        for a, b, ta, tb in walls.get((int(math.floor(x / cell)), int(math.floor(z / cell))), ()):
            ex, ez = b[0] - a[0], b[2] - a[2]
            L2 = ex * ex + ez * ez
            t = max(0.0, min(1.0, ((x - a[0]) * ex + (z - a[2]) * ez) / L2))
            base = a[1] + (b[1] - a[1]) * t
            top = ta + (tb - ta) * t
            if math.hypot(a[0] + ex * t - x, a[2] + ez * t - z) <= 0.08 and top > max(y + 0.05, y_hi - 0.05) \
                    and base <= y + 0.30:
                return True
        return False
    cnt = {}; first = {}
    for m in ground_meshes:
        for tri in mesh_triangles(m):
            for i in range(3):
                A_, B_, C_ = tri[i], tri[(i + 1) % 3], tri[(i + 2) % 3]
                ka = (round(A_[0], 3), round(A_[2], 3), round(A_[1], 2))
                kb = (round(B_[0], 3), round(B_[2], 3), round(B_[1], 2))
                e = (ka, kb) if ka <= kb else (kb, ka)
                cnt[e] = cnt.get(e, 0) + 1
                first.setdefault(e, (A_, B_, C_))
    holes = []; steps = []; step_edges = []; hole_pts = []
    for e, c in cnt.items():
        if c != 1:
            continue
        A_, B_, C_ = first[e]
        L = math.hypot(B_[0] - A_[0], B_[2] - A_[2])
        if L < 0.02:
            continue
        mx, my, mz = (A_[0] + B_[0]) / 2, (A_[1] + B_[1]) / 2, (A_[2] + B_[2]) / 2
        nx, nz = (B_[2] - A_[2]) / L, -(B_[0] - A_[0]) / L
        if (C_[0] - mx) * nx + (C_[2] - mz) * nz > 0:
            nx, nz = -nx, -nz
        qx, qz = mx + nx * probe, mz + nz * probe
        hs = [h for h, _ in S.heights(qx, qz)]
        if declared is not None and declared(mx, mz):
            continue
        # folga NA ARESTA: o triângulo vizinho achado a 3/8/15 cm é avaliado
        # no próprio plano de volta no ponto da aresta; comparar a cota do
        # vizinho no ponto de sonda com a da borda acusava "degrau" em toda
        # emenda de terreno íngreme (penhasco, encosta) e talude×pista
        def gaps(px_, pz_, py_, dd):
            return [h - py_ for h in S.heights_at_edge(px_ + nx * dd, pz_ + nz * dd, px_, pz_)]
        cont = False
        for dd in (0.08, 0.15):
            if any(abs(gp) <= autostep for gp in gaps(mx, mz, my, dd)):
                cont = True
                break
        if cont:
            continue
        if not hs:
            # fresta de cm até chão em OUTRO nível (8-15 cm além): é degrau com
            # fresta (pede contenção), não vazio; buraco = nenhum chão a 15 cm
            far = gaps(mx, mz, my, 0.08) or gaps(mx, mz, my, 0.15)
            if not far:
                if R.heights(qx, qz) and not wall_near(mx, mz, my):
                    holes.append((L, mx, my, mz))
                    hole_pts.append((qx + nx * 0.02, my, qz + nz * 0.02))
                continue
            hs = far
            gq = far
        else:
            gq = gaps(mx, mz, my, probe)
        dy = min(gq, key=abs) if gq else min(hs, key=lambda h: abs(h - my)) - my
        if abs(dy) > autostep:
            # o desnível tem de se confirmar ao longo da aresta (1/4 e 3/4),
            # não só no ponto médio: lasca de emenda não é degrau
            for f_ in (0.25, 0.75):
                px_ = A_[0] + (B_[0] - A_[0]) * f_; pz_ = A_[2] + (B_[2] - A_[2]) * f_
                py_ = A_[1] + (B_[1] - A_[1]) * f_
                if any(abs(gp) <= autostep for dd in (probe, 0.08, 0.15) for gp in gaps(px_, pz_, py_, dd)):
                    dy = 0.0
                    break
        if abs(dy) > autostep and not (wall_near(mx, mz, min(my, my + dy), max(my, my + dy)) if abs(dy) < 2.5
                                       else wall_near(mx, mz, my)):
            steps.append((L, mx, my, mz, dy))
            step_edges.append((A_, B_, dy, (nx, nz)))

    def summary(items, k):
        tot = sum(i[0] for i in items)
        spots = {}
        for it in items:
            key = (int(math.floor(it[1] / 10.0)), int(math.floor(it[3] / 10.0)))
            sp = spots.setdefault(key, {"at": [_r(it[1], 1), _r(it[3], 1)], "length_m": 0.0})
            sp["length_m"] = _r(sp["length_m"] + it[0], 2)
            if k == "steps":
                sp["dy_m"] = _r(max(sp.get("dy_m", 0.0), abs(it[4])), 3)
        top = sorted(spots.values(), key=lambda s_: -s_["length_m"])[:25]
        return {"length_m": _r(tot, 1), "edges": len(items), "spots": top}
    out = {"holes": summary(holes, "holes"), "steps": summary(steps, "steps")}
    if return_edges:
        out["_step_edges"] = step_edges
        out["_hole_points"] = hole_pts
    return out


def _nav_checker(ground_meshes, lateral_mesh, autostep=0.24, step=0.25, cell=1.0, foot=0.10):
    """Teste de UMA aresta pedonal sobre a colisão real (autoral + terreno +
    paredes): chão perto da cota, sem salto > autostep entre amostras de
    25 cm e sem atravessar parede mais alta que o autostep. Retorna None
    (caminhável) ou o motivo. É o critério do gate e do reparo do grafo."""
    S = SurfaceSampler(ground_meshes)
    walls = {}
    for a, b, ta, tb in _wall_segments(lateral_mesh):
        for gx in range(int(math.floor(min(a[0], b[0]) / cell)), int(math.floor(max(a[0], b[0]) / cell)) + 1):
            for gz in range(int(math.floor(min(a[2], b[2]) / cell)), int(math.floor(max(a[2], b[2]) / cell)) + 1):
                walls.setdefault((gx, gz), []).append((a, b, ta, tb))

    def crosses(p, q):
        def cr(o, a, b):
            return (a[0] - o[0]) * (b[2] - o[2]) - (a[2] - o[2]) * (b[0] - o[0])
        seen = set()
        for gx in range(int(math.floor(min(p[0], q[0]) / cell)), int(math.floor(max(p[0], q[0]) / cell)) + 1):
            for gz in range(int(math.floor(min(p[2], q[2]) / cell)), int(math.floor(max(p[2], q[2]) / cell)) + 1):
                for w in walls.get((gx, gz), ()):
                    if id(w) in seen:
                        continue
                    seen.add(id(w))
                    a, b, ta, tb = w
                    if cr(p, q, a) * cr(p, q, b) < 0 and cr(a, b, p) * cr(a, b, q) < 0:
                        # cota do caminho no cruzamento com a parede
                        tp = abs(cr(a, b, p)) / max(1e-9, abs(cr(a, b, p)) + abs(cr(a, b, q)))
                        yp = p[1] + (q[1] - p[1]) * tp
                        # base/topo do muro NO ponto de cruzamento
                        ua = abs(cr(p, q, a)) / max(1e-9, abs(cr(p, q, a)) + abs(cr(p, q, b)))
                        base = a[1] + (b[1] - a[1]) * ua
                        top = ta + (tb - ta) * ua
                        # só bloqueia se corta a altura do corpo (0..1,8 m) acima
                        # do autostep; parede no alto ou abaixo não é obstáculo
                        if top - base > autostep and base < yp + 1.8 and top > yp + autostep:
                            return (a, b, top)
        return None

    def check(A_, B_):
        L = math.hypot(B_[0] - A_[0], B_[2] - A_[2])
        n = max(1, int(math.ceil(L / step)))
        prev = None
        eps = min(0.45, 0.05 / L) if L > 1e-6 else 0.0
        for i in range(n + 1):
            t = eps + (1 - 2 * eps) * i / n
            x = A_[0] + (B_[0] - A_[0]) * t; z = A_[2] + (B_[2] - A_[2]) * t; y = A_[1] + (B_[1] - A_[1]) * t
            hs = [h for h, _ in S.heights(x, z) if abs(h - y) <= 0.6]
            if not hs:
                # cápsula do jogador (raio 0,32 m): fio de aresta não é buraco;
                # sem chão num raio de 10 cm é
                for dx, dz in ((foot, 0), (-foot, 0), (0, foot), (0, -foot)):
                    hs = [h for h, _ in S.heights(x + dx, z + dz) if abs(h - y) <= 0.6]
                    if hs:
                        break
            if not hs:
                return ("sem_chao", [_r(x, 2), _r(y, 2), _r(z, 2)])
            h = min(hs, key=lambda q: abs(q - y))
            if prev is not None and abs(h - prev) > autostep:
                return ("degrau", [_r(x, 2), _r(h, 2), _r(z, 2)], _r(h - prev, 3))
            prev = h
        # mesmo recuo de 5 cm das pontas (nó sobre a linha de um muro de
        # ponta não é atravessar o muro)
        ia = [A_[k] + (B_[k] - A_[k]) * eps for k in range(3)]
        ib = [A_[k] + (B_[k] - A_[k]) * (1 - eps) for k in range(3)]
        w = crosses(ia, ib)
        if w:
            return ("parede", [_r((w[0][0] + w[1][0]) / 2, 2), _r(w[0][1], 2), _r((w[0][2] + w[1][2]) / 2, 2)],
                    _r(w[2] - min(w[0][1], w[1][1]), 3))
        return None
    return check


def nav_ground_audit(nodes, edges, ground_meshes, lateral_mesh, autostep=0.24, step=0.25, cell=1.0,
                     declared=None, foot=0.10, checker=None):
    """Cada aresta de navegação, amostrada a cada 25 cm sobre a COLISÃO real
    (autoral + terreno): chão presente perto da cota da aresta, sem salto
    entre amostras > autostep e sem atravessar parede mais alta que o
    autostep. É o que o jogador real (UrbanPlayer + Rapier) consegue andar."""
    check = checker or _nav_checker(ground_meshes, lateral_mesh, autostep, step, cell, foot)
    bad = []
    for e in edges:
        why = check(nodes[e["from"]]["position"], nodes[e["to"]]["position"])
        if why:
            bad.append({"from": e["from"], "to": e["to"], "kind": e["kind"], "problem": why[0], "at": why[1],
                        **({"dy_m": why[2]} if len(why) > 2 else {})})
    decl = [b for b in bad if declared is not None and declared(b["at"][0], b["at"][2])]
    bad = [b for b in bad if not (declared is not None and declared(b["at"][0], b["at"][2]))]
    by = {}
    for b in bad:
        by.setdefault(b["kind"] + ":" + b["problem"], 0)
        by[b["kind"] + ":" + b["problem"]] += 1
    return {"edges": len(edges), "bad": len(bad), "by_kind_problem": by, "samples": bad[:400],
            "declared_zone_bad": len(decl), "declared_samples": decl[:100]}


def repair_nav_graph(nodes, edges, check, max_len=25.0, cell=8.0):
    """Grafo pedonal = o que o jogador real anda. (1) Aresta que a colisão
    final reprova (muro de contenção, degrau, sem chão) sai, declarada com o
    motivo. (2) Componentes separados só porque o lado da pista é aberto
    (pistas encostadas, sem calçada) ou porque a esquina não existe são
    ligados por travessia não marcada sobre pista contínua de até max_len,
    aceita só se passa no MESMO teste físico. Retorna (arestas, removidas,
    adicionadas)."""
    removed, keep = [], []
    for e in edges:
        why = check(nodes[e["from"]]["position"], nodes[e["to"]]["position"])
        if why:
            removed.append({"from": e["from"], "to": e["to"], "kind": e["kind"], "problem": why[0], "at": why[1],
                            **({"dy_m": why[2]} if len(why) > 2 else {}),
                            "classification": "ADAPT_LOCAL",
                            "reason": "aresta atravessa contenção/degrau/vazio na colisão final: não é caminho"})
        else:
            keep.append(e)
    parent = {k: k for k in nodes}

    def fnd(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for e in keep:
        parent[fnd(e["from"])] = fnd(e["to"])
    grid = {}
    for k, n in nodes.items():
        p = n["position"]
        grid.setdefault((int(math.floor(p[0] / cell)), int(math.floor(p[2] / cell))), []).append(k)
    added = []
    R = int(math.ceil(max_len / cell))
    for _round in range(6):
        sizes = {}
        for k in nodes:
            sizes[fnd(k)] = sizes.get(fnd(k), 0) + 1
        main = max(sizes, key=lambda r: (sizes[r], r))
        merged = False
        for root in sorted(sizes, key=lambda r: (sizes[r], r)):
            if fnd(root) == fnd(main):
                continue
            members = sorted(k for k in nodes if fnd(k) == fnd(root))
            cands = []
            for a in members:
                pa = nodes[a]["position"]
                gx, gz = int(math.floor(pa[0] / cell)), int(math.floor(pa[2] / cell))
                for dx in range(-R, R + 1):
                    for dz in range(-R, R + 1):
                        for b in grid.get((gx + dx, gz + dz), ()):
                            if fnd(b) == fnd(a):
                                continue
                            pb = nodes[b]["position"]
                            dd = math.hypot(pa[0] - pb[0], pa[2] - pb[2])
                            if 0.3 < dd <= max_len and abs(pa[1] - pb[1]) <= 0.6 + 0.15 * dd:
                                cands.append((dd, a, b))
            cands.sort()
            for dd, a, b in cands[:60]:
                if fnd(a) == fnd(b):
                    continue
                if check(nodes[a]["position"], nodes[b]["position"]) is None:
                    e = {"from": a, "to": b, "kind": "crossing_unmarked", "approved": False,
                         "note": "travessia não marcada sobre pista contínua (lado aberto/esquina inexistente); "
                                 "aceita pelo teste físico da colisão final", "length_m": _r(dd, 2)}
                    keep.append(e); added.append(e)
                    parent[fnd(a)] = fnd(b)
                    merged = True
                    break
        if not merged:
            break
    return keep, removed, added


def _bezier(ctrl, n):
    out = []
    k = len(ctrl) - 1
    for i in range(n + 1):
        t = i / n
        if k == 2:
            w = ((1 - t) ** 2, 2 * (1 - t) * t, t * t)
        else:
            w = ((1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3)
        out.append([sum(w[j] * ctrl[j][c] for j in range(k + 1)) for c in range(3)])
    return out


def _min_radius(pts):
    rmin = float("inf")
    for i in range(1, len(pts) - 1):
        a, b, c = pts[i - 1], pts[i], pts[i + 1]
        ab = math.hypot(b[0] - a[0], b[2] - a[2]); bc = math.hypot(c[0] - b[0], c[2] - b[2])
        ca = math.hypot(a[0] - c[0], a[2] - c[2])
        cr_ = abs((b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]))
        if cr_ < 1e-9:
            continue
        rmin = min(rmin, ab * bc * ca / (2 * cr_))
    return rmin


def connector_diag(pa, ta, pb, tb, road_s, half_w, n=24, ds=(1.5, 3.0, 4.5, 6.0, 8.0, 10.0, 13.0)):
    """Evidência de uma conversão inviável: maior raio mínimo entre as
    curvas testadas e se alguma mantém a carroceria no pavimento."""
    best_r = 0.0; body_ok = False
    for d1 in ds:
        for d2 in ds:
            ctrl = [pa, [pa[0] + ta[0] * d1, pa[1], pa[2] + ta[1] * d1],
                    [pb[0] - tb[0] * d2, pb[1], pb[2] - tb[1] * d2], pb]
            pts = _bezier(ctrl, n)
            best_r = max(best_r, _min_radius(pts))
            ok = True
            for i in range(1, len(pts) - 1):
                tx, tz = pts[i + 1][0] - pts[i - 1][0], pts[i + 1][2] - pts[i - 1][2]
                L = math.hypot(tx, tz) or 1.0
                for off in (0.0, half_w, -half_w):
                    h = road_s.nearest(pts[i][0] - tz / L * off, pts[i][2] + tx / L * off, pts[i][1])
                    if h is None or abs(h - pts[i][1]) > 0.5:
                        ok = False
                        break
                if not ok:
                    break
            body_ok = body_ok or ok
    return best_r, body_ok


def fit_connector(pa, ta, pb, tb, road_s, rmin, half_w, n=24):
    """Conversão que o carro do jogo faz numa manobra: raio >= rmin em todo
    o trecho e a carroceria (±half_w) inteira sobre a pista. Testa a curva
    atual e cúbicas com alças ao longo das tangentes das faixas; fica com a
    mais curta viável. None = inviável (sai do grafo dirigível, declarado)."""
    def ok(pts):
        if _min_radius(pts) < rmin:
            return False
        for i, q in enumerate(pts):
            if i == 0 or i == len(pts) - 1:
                continue
            j = min(i + 1, len(pts) - 1); h_ = max(i - 1, 0)
            tx, tz = pts[j][0] - pts[h_][0], pts[j][2] - pts[h_][2]
            L = math.hypot(tx, tz) or 1.0
            nx, nz = -tz / L, tx / L
            for off in (0.0, half_w, -half_w):
                h = road_s.nearest(q[0] + nx * off, q[2] + nz * off, q[1])
                if h is None or abs(h - q[1]) > 0.5:
                    return False
        return True

    def length(pts):
        return sum(math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][2] - pts[i][2]) for i in range(len(pts) - 1))
    best = None
    ds = (1.5, 3.0, 4.5, 6.0, 8.0, 10.0, 13.0)
    for d1 in ds:
        for d2 in ds:
            ctrl = [pa, [pa[0] + ta[0] * d1, pa[1], pa[2] + ta[1] * d1],
                    [pb[0] - tb[0] * d2, pb[1], pb[2] - tb[1] * d2], pb]
            pts = _bezier(ctrl, n)
            if ok(pts):
                Ln = length(pts)
                if best is None or Ln < best[0] - 1e-9:
                    best = (Ln, pts)
    if best is None:
        return None
    pts = best[1]
    for q in pts[1:-1]:
        h = road_s.nearest(q[0], q[2], q[1])
        if h is not None:
            q[1] = h
    return [[_r(c) for c in q] for q in pts]


def end_cap(row, outward, sampler, vis_meshes, col_meshes):
    """Concordância de PONTA: rua que termina sem junção (segue além da área
    exportada) encontra o terreno por uma faixa transversal na largura da
    seção, rampa <= transition_max_slope; acima disso, contenção/borda com
    muro e parede de colisão (como nas laterais). Sem terreno além: nada."""
    P = PARAMS
    cols = row["cols"]
    keys = [("left", "o4"), ("left", "o3"), ("left", "o2t"), ("left", "o2"), ("left", "o1"), ("crown", None),
            ("right", "o1"), ("right", "o2"), ("right", "o2t"), ("right", "o3"), ("right", "o4")]
    pts = []
    for side, k in keys:
        o, y = cols["crown"] if side == "crown" else cols[side][k]
        q = row["P"](o, y)
        pr = (q[0] + outward[0] * 1.0, q[2] + outward[1] * 1.0)
        zt = sampler.top(pr[0], pr[1])
        if zt is None:
            return 0
        dz = zt - y
        tw = max(P["transition_min_m"], min(abs(dz) / P["transition_max_slope"], P["transition_max_m"]))
        steep = abs(dz) > P["transition_max_slope"] * P["transition_max_m"]
        if steep:
            tw = 0.3
        q5 = (q[0] + outward[0] * tw, q[2] + outward[1] * tw)
        z5 = sampler.top(q5[0], q5[1])
        pts.append((q, (q5[0], z5 if z5 is not None else zt, q5[1]), steep, dz))
    n = 0
    for (a, a5, sa, da), (b, b5, sb, db) in zip(pts, pts[1:]):
        if math.hypot(b[0] - a[0], b[2] - a[2]) < 1e-4:
            continue                                   # face do meio-fio
        if sa or sb:
            top_a = max(a[1], a[1] + da) + (1.0 if da < 0 else 0.0)
            top_b = max(b[1], b[1] + db) + (1.0 if db < 0 else 0.0)
            # queda < 2,5 m: muro fecha a face até o terreno (sem vão sob o
            # guarda-corpo); maior que isso fica só o guarda-corpo (borda)
            lo_a = a[1] + da if -2.5 < da < 0 else a[1]
            lo_b = b[1] + db if -2.5 < db < 0 else b[1]
            wq = ((a[0], lo_a, a[2]), (b[0], lo_b, b[2]), (b[0], top_b, b[2]), (a[0], top_a, a[2]))
            vis_meshes["retaining"].quad(*wq, face_dir=(-outward[0], -outward[1]))
            col_meshes["lateral"].quad(*wq, face_dir=(-outward[0], -outward[1]))
        else:
            vis_meshes["transition"].quad(a, b, b5, a5)
            col_meshes["transition"].quad(a, b, b5, a5)
        n += 1
    return n


def seam_retaining(step_edges, parapet=1.0):
    """Contenção declarada nas emendas de piso com desnível > autostep sem
    parede: muro do nível baixo ao alto (+ guarda-corpo no lado alto), visual
    e colisão. É a estrutura física que um desnível exige (corte/aterro),
    nunca uma parede invisível solta: o muro é visível."""
    vis_w = Mesh("retaining", "visual", "contencao")
    col_w = Mesh("lateral", "collision", "none")
    Mesh.current_tag = "contencao_emenda"
    length = 0.0
    for A_, B_, dy, n_ in step_edges:
        if dy < -2.5:
            # outro lado bem abaixo (viaduto, borda de escarpa): só guarda-corpo
            # no lado alto; não fecha a passagem por baixo
            lo_a, lo_b = A_[1], B_[1]
            hi_a, hi_b = A_[1] + parapet, B_[1] + parapet
        else:
            lo_a, lo_b = A_[1] + min(0.0, dy), B_[1] + min(0.0, dy)
            hi_a, hi_b = A_[1] + max(0.0, dy) + parapet, B_[1] + max(0.0, dy) + parapet
        q = ((A_[0], lo_a, A_[2]), (B_[0], lo_b, B_[2]), (B_[0], hi_b, B_[2]), (A_[0], hi_a, A_[2]))
        vis_w.quad(*q, face_dir=n_)
        col_w.quad(*q, face_dir=n_)
        length += math.hypot(B_[0] - A_[0], B_[2] - A_[2])
    return vis_w, col_w, length


def building_collision(obstacles, street_meshes, min_area=1e-3):
    """Colisão de prédio do recorte (pegada OSM candidata extrudada, fit
    XY candidate_only) SEM a área da rua autoral (pista, sarjeta, meio-fio,
    calçada): a rua tem largura de cena (evidência do GLB visível); a pegada
    candidata que avança sobre ela é parede invisível no asfalto. Retorna
    prismas convexos (mesmo formato de urban_slice.obstacles) + relatório."""
    street = []
    for m in street_meshes:
        for t in mesh_triangles(m):
            street.append([(q[0], 0.0, q[2]) for q in t])
    grid = {}
    for k, t in enumerate(street):
        for gx in range(int(math.floor(min(q[0] for q in t) / 4.0)), int(math.floor(max(q[0] for q in t) / 4.0)) + 1):
            for gz in range(int(math.floor(min(q[2] for q in t) / 4.0)), int(math.floor(max(q[2] for q in t) / 4.0)) + 1):
                grid.setdefault((gx, gz), []).append(k)
    out, rep = [], []
    for o in obstacles:
        v = o.get("vertices")
        if not v:
            out.append(o)
            continue
        pts = [(v[i], v[i + 1], v[i + 2]) for i in range(0, len(v), 3)]
        y0 = min(p_[1] for p_ in pts); y1 = max(p_[1] for p_ in pts)
        ring = []
        for p_ in pts:
            q_ = (p_[0], 0.0, p_[2])
            if all(abs(q_[0] - r_[0]) > 1e-6 or abs(q_[2] - r_[2]) > 1e-6 for r_ in ring):
                ring.append(q_)
        # fecho convexo XZ (o colisor runtime é convexHull dos vértices)
        ring = sorted(ring)
        def half(seq):
            h = []
            for q_ in seq:
                while len(h) >= 2 and (h[-1][0] - h[-2][0]) * (q_[2] - h[-2][2]) - (h[-1][2] - h[-2][2]) * (q_[0] - h[-2][0]) <= 0:
                    h.pop()
                h.append(q_)
            return h
        lo_, hi_ = half(ring), half(list(reversed(ring)))
        hull = lo_[:-1] + hi_[:-1]
        if len(hull) < 3 or _area2(hull) < min_area:
            continue
        x0 = min(q[0] for q in hull); x1 = max(q[0] for q in hull)
        z0 = min(q[2] for q in hull); z1 = max(q[2] for q in hull)
        cand = set()
        for gx in range(int(math.floor(x0 / 4.0)), int(math.floor(x1 / 4.0)) + 1):
            for gz in range(int(math.floor(z0 / 4.0)), int(math.floor(z1 / 4.0)) + 1):
                cand.update(grid.get((gx, gz), ()))
        pieces = [hull]
        for k in sorted(cand):
            t = street[k]
            nxt = []
            for pc in pieces:
                nxt.extend(_subtract(pc, t) if _sat_overlap(pc, t) else [pc])
            pieces = [pc for pc in nxt if _area2(pc) >= min_area]
        a0 = _area2(hull); a1 = sum(_area2(pc) for pc in pieces)
        for i, pc in enumerate(pieces):
            verts = []
            for yy in (y0, y1):
                for q in pc:
                    verts += [_r(q[0]), _r(yy), _r(q[2])]
            out.append({"name": o.get("name"), "piece": i, "source": o.get("source"), "vertices": verts,
                        "bounds": [[_r(min(q[0] for q in pc)), _r(y0), _r(min(q[2] for q in pc))],
                                   [_r(max(q[0] for q in pc)), _r(y1), _r(max(q[2] for q in pc))]]})
        if a0 - a1 > 0.01:
            rep.append({"name": o.get("name"), "area_m2": _r(a0, 1), "removed_m2": _r(a0 - a1, 1), "pieces": len(pieces)})
    return out, rep


def _prism_walls(obstacles):
    """Faces laterais dos prismas (auditoria de navegação = o que o Rapier
    vê: convexHull de cada peça)."""
    w = Mesh("lateral", "collision", "none")
    Mesh.current_tag = "building"
    for o in obstacles:
        v = o["vertices"]; n = len(v) // 6
        bot = [(v[3 * i], v[3 * i + 1], v[3 * i + 2]) for i in range(n)]
        top = [(v[3 * (n + i)], v[3 * (n + i) + 1], v[3 * (n + i) + 2]) for i in range(n)]
        for i in range(n):
            j = (i + 1) % n
            w.quad(bot[i], bot[j], top[j], top[i])
    return w


def drop_raised_slivers(ground_json, visual_jsons, wmax=0.10, below_max=0.6):
    """Lasca de chão autoral (largura < wmax) apoiada sobre OUTRA camada de
    chão logo abaixo (sobra de recorte em cotas diferentes): sai da colisão e
    do visual juntas. Embaixo há chão (sem buraco); em cima, ela só criava
    borda de degrau sem face. Retorna triângulos removidos."""
    tris = mesh_triangles(ground_json)
    S = SurfaceSampler([ground_json])
    drop = set()
    for t in tris:
        poly = [tuple(v) for v in t]
        if _area2(poly) < 1e-9 or _piece_width(poly) >= wmax:
            continue
        cx = sum(v[0] for v in t) / 3; cz = sum(v[2] for v in t) / 3
        yc = _plane_y_tri(t, cx, cz)
        if any(0.03 < yc - h <= below_max for h, _ in S.heights(cx, cz)):
            drop.add(tuple(sorted((_r(v[0]), _r(v[1]), _r(v[2])) for v in t)))
    if not drop:
        return 0
    n = 0
    for m in [ground_json] + list(visual_jsons):
        P = m["positions"]; I = m["indices"]; keep = []
        for k in range(0, len(I), 3):
            key = tuple(sorted((_r(P[3 * i]), _r(P[3 * i + 1]), _r(P[3 * i + 2])) for i in I[k:k + 3]))
            if key in drop:
                n += 1
            else:
                keep.extend(I[k:k + 3])
        m["indices"] = keep
    return n


def fill_enclosed_voids(hole_pts, ground_jsons, visual_jsons, col_ground, cell=0.01, win=0.3, max_area=0.05):
    """Vazio FECHADO no piso autoral (sem chão nem terreno, cercado de piso
    autoral numa janela de 2·win): sobra de recorte/dobra junto a eixo
    arredondado. Preenche com piso na cota interpolada do entorno (visual do
    papel dominante em volta + colisão). Vazio aberto (toca a borda da janela)
    não é tocado: fica para o gate. Retorna (vazios preenchidos, m²)."""
    S = SurfaceSampler(ground_jsons)
    roleS = {m["role"]: SurfaceSampler([m]) for m in visual_jsons}
    done = set(); filled = 0; area = 0.0
    n = int(round(2 * win / cell))
    for hx, hy, hz in hole_pts:
        key = (int(math.floor(hx / win)), int(math.floor(hz / win)))
        x0, z0 = hx - win, hz - win
        occ = {}
        def at(i, j):
            if (i, j) not in occ:
                x = x0 + (i + 0.5) * cell; z = z0 + (j + 0.5) * cell
                hs = [h for h, _ in S.heights(x, z) if abs(h - hy) <= 1.0]
                occ[(i, j)] = min(hs, key=lambda h: abs(h - hy)) if hs else None
            return occ[(i, j)]
        si, sj = int((hx - x0) / cell), int((hz - z0) / cell)
        if at(si, sj) is not None:
            # fresta fina: célula vazia mais próxima do ponto do buraco
            cand = sorted(((di * di + dj * dj, si + di, sj + dj) for di in range(-4, 5) for dj in range(-4, 5)))
            cand = [(i_, j_) for _d, i_, j_ in cand if 0 <= i_ < n and 0 <= j_ < n and at(i_, j_) is None]
            if not cand:
                continue
            si, sj = cand[0]
        if (si, sj, key) in done:
            continue
        comp = [(si, sj)]; seen = {(si, sj)}; open_ = False; k = 0
        while k < len(comp):
            i, j = comp[k]; k += 1
            for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                a, b = i + di, j + dj
                if (a, b) in seen:
                    continue
                if a < 0 or b < 0 or a >= n or b >= n:
                    open_ = True; continue
                if at(a, b) is None:
                    seen.add((a, b)); comp.append((a, b))
            if len(comp) * cell * cell > max_area:
                open_ = True; break
        done.add((si, sj, key))
        if open_:
            continue
        cs = set(comp)
        # cota por relaxação a partir do contorno (piso vizinho)
        y = {}
        for (i, j) in comp:
            nb = [at(i + di, j + dj) for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1))
                  if (i + di, j + dj) not in cs]
            nb = [h for h in nb if h is not None]
            y[(i, j)] = sum(nb) / len(nb) if nb else hy
        for _ in range(60):
            for (i, j) in comp:
                v = []
                for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    q = (i + di, j + dj)
                    v.append(y[q] if q in cs else at(*q))
                v = [h for h in v if h is not None]
                if v:
                    y[(i, j)] = sum(v) / len(v)
        # papel dominante do entorno
        votes = {}
        for (i, j) in comp:
            for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                q = (i + di, j + dj)
                if q in cs:
                    continue
                x = x0 + (q[0] + 0.5) * cell; z = z0 + (q[1] + 0.5) * cell
                for r_, Sr in roleS.items():
                    if Sr.heights(x, z):
                        votes[r_] = votes.get(r_, 0) + 1
        role = max(votes, key=lambda r_: (votes[r_], r_)) if votes else None
        vm = Mesh(role or "transition", "visual"); gm = Mesh("ground", "collision")
        Mesh.current_tag = "preenche_vazio"
        for (i, j) in comp:
            xa, za = x0 + i * cell, z0 + j * cell
            yy = _r(y[(i, j)])
            quad = ((xa, yy, za), (xa + cell, yy, za), (xa + cell, yy, za + cell), (xa, yy, za + cell))
            vm.quad(*quad); gm.quad(*quad); col_ground.quad(*quad)
        for m_ in ground_jsons[:1]:
            _append_mesh_json(m_, gm)
        if role:
            _append_mesh_json(next(m_ for m_ in visual_jsons if m_["role"] == role), vm)
        filled += 1; area += len(comp) * cell * cell
    return filled, area


def _append_mesh_json(dst, mesh):
    """Acrescenta um Mesh a uma malha já serializada (mesma camada/papel)."""
    j = mesh.to_json()
    base = len(dst["positions"]) // 3
    dst["positions"].extend(j["positions"])
    dst["indices"].extend(i + base for i in j["indices"])


def drop_walls_on_floor(wall_jsons, ground_jsons, autostep=0.24, probe=0.10):
    """Muro mais alto que o autostep com piso andável dos DOIS lados na cota
    da base não é contenção: é obstáculo no meio do piso (posição errada).
    Sai do visual e da colisão. Contenção legítima tem piso de um lado só na
    cota da base; meio-fio (<= autostep) não é afetado."""
    S = SurfaceSampler(ground_jsons)
    removed = 0
    for w in wall_jsons:
        P = w["positions"]; I = w["indices"]
        # decisão por TRECHO de muro (todos os triângulos com a mesma projeção
        # em planta = o mesmo quad e seus vizinhos empilhados), nunca por
        # triângulo: tirar só o triângulo de baixo deixava o de cima pendurado,
        # com vão triangular na base (degrau sem parede e obstáculo no ar)
        groups = {}
        for k in range(0, len(I), 3):
            v = [tuple(P[3 * i:3 * i + 3]) for i in I[k:k + 3]]
            xz = sorted({(round(q[0], 3), round(q[2], 3)) for q in v})
            groups.setdefault(tuple(xz) if len(xz) == 2 else ("tri", k), []).append((k, v))
        drop_k = set()
        for key, items in groups.items():
            if key[0] == "tri":
                continue
            (x0, z0), (x1, z1) = key
            L = math.hypot(x1 - x0, z1 - z0)
            if L < 0.02:
                continue
            ys0 = [q[1] for _, v in items for q in v if (round(q[0], 3), round(q[2], 3)) == (x0, z0)]
            ys1 = [q[1] for _, v in items for q in v if (round(q[0], 3), round(q[2], 3)) == (x1, z1)]
            if not ys0 or not ys1:
                continue
            base0, base1 = min(ys0), min(ys1)
            if max(max(ys0) - base0, max(ys1) - base1) <= autostep:
                continue
            nx, nz = (z1 - z0) / L, -(x1 - x0) / L
            both = True
            for f in (0.25, 0.5, 0.75):
                mx, mz = x0 + (x1 - x0) * f, z0 + (z1 - z0) * f
                base = base0 + (base1 - base0) * f
                # piso de cada lado = a superfície de CIMA (a que se pisa); uma
                # camada mais baixa sob outra não faz o muro "estar sobre piso"
                t1 = S.top(mx + nx * probe, mz + nz * probe)
                t2 = S.top(mx - nx * probe, mz - nz * probe)
                s1 = t1 is not None and abs(t1 - base) <= autostep
                s2 = t2 is not None and abs(t2 - base) <= autostep
                if not (s1 and s2):
                    both = False
                    break
            if both:
                drop_k.update(k for k, _ in items)
        keep = []
        for k in range(0, len(I), 3):
            if k in drop_k:
                removed += 1
            else:
                keep.extend(I[k:k + 3])
        w["indices"] = keep
    return removed


# ----------------------------------------------- resolução de sobreposição
PRIORITY = ("intersection", "carriageway", "gutter", "curb_top", "ramp",
            "sidewalk", "transition")


def _clip_halfplane(poly, a, b, keep_left):
    """Sutherland–Hodgman de um polígono (lista de (x,y,z)) contra a reta
    a->b no plano XZ."""
    out = []
    n = len(poly)
    ax_, az_ = a[0], a[1]
    dx_, dz_ = b[0] - ax_, b[1] - az_
    sides = [dx_ * (p[2] - az_) - dz_ * (p[0] - ax_) for p in poly]
    for i in range(n):
        P = poly[i]; j = i + 1 if i + 1 < n else 0; Q = poly[j]
        sp, sq = sides[i], sides[j]
        inP = sp >= 0 if keep_left else sp <= 0
        inQ = sq >= 0 if keep_left else sq <= 0
        if inP:
            out.append(P)
        if inP != inQ:
            t = sp / (sp - sq)
            out.append((P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t, P[2] + (Q[2] - P[2]) * t))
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


def _edge_neighbors_disjoint(T, O):
    """Triângulos com uma aresta idêntica em XZ e os terceiros vértices em
    lados opostos dela só se tocam na aresta (mesmo veredito do SAT, sem o
    custo): vizinhos de faixa são a maioria dos candidatos."""
    sh = [(i, j) for i in range(3) for j in range(3) if T[i][0] == O[j][0] and T[i][2] == O[j][2]]
    if len(sh) != 2 or sh[0][0] == sh[1][0] or sh[0][1] == sh[1][1]:
        return False
    a = T[sh[0][0]]; b = T[sh[1][0]]
    t3 = T[3 - sh[0][0] - sh[1][0]]; o3 = O[3 - sh[0][1] - sh[1][1]]
    dx, dz = b[0] - a[0], b[2] - a[2]
    s1 = dx * (t3[2] - a[2]) - dz * (t3[0] - a[0])
    s2 = dx * (o3[2] - a[2]) - dz * (o3[0] - a[0])
    return s1 * s2 < 0


def _sat_overlap(P, Q, eps=1e-5):
    """Interseção de interior entre polígonos convexos em XZ (SAT)."""
    hyp = math.hypot
    for poly in (P, Q):
        n = len(poly)
        for i in range(n):
            a = poly[i]; b = poly[i + 1 if i + 1 < n else 0]
            ax, az = b[2] - a[2], -(b[0] - a[0])
            if abs(ax) < 1e-9 and abs(az) < 1e-9:
                continue                      # aresta degenerada: não separa
            p0 = p1 = ax * P[0][0] + az * P[0][2]
            for v in P:
                d = ax * v[0] + az * v[2]
                if d < p0:
                    p0 = d
                elif d > p1:
                    p1 = d
            q0 = q1 = ax * Q[0][0] + az * Q[0][2]
            for v in Q:
                d = ax * v[0] + az * v[2]
                if d < q0:
                    q0 = d
                elif d > q1:
                    q1 = d
            L = hyp(ax, az) or 1.0
            if p1 <= q0 + eps * L or q1 <= p0 + eps * L:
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


def _floating_strip(poly, tri, cover_level, autostep):
    """Tira fina de terreno numa fresta da cobertura é artefato só se fica
    fora do nível (> autostep) do piso autoral dos DOIS lados; no nível de
    um dos vizinhos ela preenche a fresta (sem ela, buraco)."""
    n = len(poly)
    best = (-1.0, 0)
    for i in range(n):
        L = math.hypot(poly[(i + 1) % n][0] - poly[i][0], poly[(i + 1) % n][2] - poly[i][2])
        if L > best[0]:
            best = (L, i)
    a, b = poly[best[1]], poly[(best[1] + 1) % n]
    L = best[0] or 1.0
    nx, nz = -(b[2] - a[2]) / L, (b[0] - a[0]) / L
    cx = sum(v[0] for v in poly) / n; cz = sum(v[2] for v in poly) / n
    y = _plane_y_tri(tri, cx, cz)
    w = _piece_width(poly)
    sides = []
    for sg in (1.0, -1.0):
        hs = []
        for d in (w / 2 + 0.02, w / 2 + 0.06):
            hs = cover_level(cx + nx * d * sg, cz + nz * d * sg)
            if hs:
                break
        sides.append(hs)
    if not sides[0] or not sides[1]:
        return False                      # borda da cobertura: tira fica (sem fresta)
    return all(min(abs(h - y) for h in hs) > autostep for hs in sides)


def _piece_width(poly):
    """Largura do pedaço em planta: maior distância de um vértice à reta do
    maior lado (triângulo: altura sobre a base; faixa fina: a espessura)."""
    n = len(poly)
    best = (-1.0, 0)
    for i in range(n):
        L = math.hypot(poly[(i + 1) % n][0] - poly[i][0], poly[(i + 1) % n][2] - poly[i][2])
        if L > best[0]:
            best = (L, i)
    L, i = best
    if L < 1e-12:
        return 0.0
    a, b = poly[i], poly[(i + 1) % n]
    ex, ez = (b[0] - a[0]) / L, (b[2] - a[2]) / L
    return max(abs((q[0] - a[0]) * ez - (q[2] - a[2]) * ex) for q in poly)


ESCARP_AREA = {}  # par em escarpa -> área recortada (m²)
STACK_AT = {}     # par de níveis empilhados -> caixa XZ da interseção (relatório/zonas)


def resolve_overlaps(meshes, cell=1.0, drop_roles=(), stack_clearance=0.0, stacked_out=None, escarpment=False,
                     upper_first_roles=()):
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
        if role in upper_first_roles:
            # mesmo papel em cotas diferentes (calçadas paralelas num grampo,
            # concordâncias): a superfície mais alta ocupa a sobreposição e a
            # baixa termina ao pé dela (borda limpa p/ contenção), em vez de
            # vencer quem foi posto antes (fronteira em zigue-zague, lascas)
            tris.sort(key=lambda t_: -(t_[0][0][1] + t_[0][1][1] + t_[0][2][1]))
        new = Mesh(m.role, m.layer, m.material)
        for tri, tag in tris:
            x0 = min(v[0] for v in tri); x1 = max(v[0] for v in tri)
            z0 = min(v[2] for v in tri); z1 = max(v[2] for v in tri)
            cand = set()
            for gx in range(int(math.floor(x0 / cell)), int(math.floor(x1 / cell)) + 1):
                for gz in range(int(math.floor(z0 / cell)), int(math.floor(z1 / cell)) + 1):
                    cand.update(grid.get((gx, gz), ()))
            pieces = [list(tri)]
            orig_piece = pieces[0]
            for k in sorted(cand):
                other, orole, otag = placed[k]
                ob = pbox[k]
                if ob[0] >= x1 - 1e-3 or ob[2] <= x0 + 1e-3 or ob[1] >= z1 - 1e-3 or ob[3] <= z0 + 1e-3:
                    continue
                if len(pieces) == 1 and pieces[0] is orig_piece and _edge_neighbors_disjoint(tri, other):
                    continue
                if not any(_sat_overlap(pc, other, 1e-3) for pc in pieces):
                    continue
                if stack_clearance and role != "transition" and orole != "transition":
                    # níveis distintos só valem para piso estrutural (viaduto,
                    # túnel); concordância é avental de terreno e é SEMPRE
                    # recortada sob pista/calçada, qualquer que seja a cota.
                    # Desnível medido dentro da interseção real (nunca por
                    # extrapolação do plano: lasca quase vertical explode)
                    ov = _overlap_poly(tri, other)
                    if ov and min(abs(_plane_y(tri, (q[0], q[2])) - _plane_y(other, (q[0], q[2]))) for q in ov) > stack_clearance:
                        # níveis distintos (viaduto/escarpa): não é sobreposição
                        stacked[(role, orole)] = stacked.get((role, orole), 0.0) + 0.0
                        stacked_pairs.add((tag, otag))
                        kk = tuple(sorted((tag, otag)))
                        bb = STACK_AT.get(kk)
                        xs_ = [q[0] for q in ov]; zs_ = [q[2] for q in ov]
                        STACK_AT[kk] = [min(xs_), min(zs_), max(xs_), max(zs_)] if bb is None else \
                            [min(bb[0], min(xs_)), min(bb[1], min(zs_)), max(bb[2], max(xs_)), max(bb[3], max(zs_))]
                        if not (escarpment(tag, otag) if callable(escarpment) else escarpment):
                            continue
                        # escarpa: sem ponte/túnel/layer na fonte, duas ruas não
                        # ocupam a mesma planta; recorte pela prioridade normal
                        # (pista vence calçada) e a borda vira contenção (muro
                        # do nível baixo ao alto + guarda-corpo)
                        ESCARP_AREA[kk] = ESCARP_AREA.get(kk, 0.0) + _area2(ov)
                if role in drop_roles and orole != role:
                    # baixa prioridade (concordância) sob pista/calçada de outra
                    # rua: sai inteiro, sem fragmentar. Concordância contra
                    # concordância (esquina côncava do quarteirão) é RECORTADA:
                    # descartá-la deixava a calçada encostada no terreno com
                    # degrau sem parede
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
    if g.get("crossings_without_control", 1) > 0:
        errs.append("travessia sem regra de controle: %d"
                    % g.get("crossings_without_control", -1))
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
    if g.get("ground_seam"):
        gs = g["ground_seam"]
        if gs["holes"]["length_m"] > P["ground_hole_max_len_m"]:
            errs.append("buraco no chão (sem autoral nem terreno): %.1f m de borda, ex.: %s" % (
                gs["holes"]["length_m"], [sp["at"] for sp in gs["holes"]["spots"][:3]]))
        if gs["steps"]["length_m"] > P["ground_step_max_len_m"]:
            errs.append("degrau intransponível (> autostep, sem parede): %.1f m de borda, ex.: %s" % (
                gs["steps"]["length_m"], [(sp["at"], sp.get("dy_m")) for sp in gs["steps"]["spots"][:3]]))
    if g.get("nav_ground") and g["nav_ground"]["bad"]:
        errs.append("navegação: %d arestas que o jogador real não percorre %s" % (
            g["nav_ground"]["bad"], g["nav_ground"]["by_kind_problem"]))
    if "mid_road_walls" in g and g["mid_road_walls"]["walls"]:
        errs.append("parede de colisão no meio da pista: %.1f m (ex.: %s)" % (
            g["mid_road_walls"]["length_m"], g["mid_road_walls"]["example_at"]))
    if g.get("road_network_points", {}).get("points_unsupported", 0) > 0:
        errs.append("pontos de faixa/conector sem pista: %d"
                    % g["road_network_points"]["points_unsupported"])
    if g["mouth_seam_max_m"] > 1e-3:
        errs.append("costura braço×cruzamento aberta: %.4f m" % g["mouth_seam_max_m"])
    return errs


def _chaikin(pts, iterations=1):
    """Corta cantos da trajetória (faixa em curva fechada do eixo OSM
    vira caminho dirigível dentro da pista larga; a projeção posterior
    garante que nenhum ponto saia do pavimento). Pontas fixas."""
    for _ in range(iterations):
        if len(pts) < 3:
            break
        out = [pts[0]]
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            out.append([_r(a[k] * 0.75 + b[k] * 0.25) for k in range(3)])
            out.append([_r(a[k] * 0.25 + b[k] * 0.75) for k in range(3)])
        out.append(pts[-1])
        pts = out
    return pts

def _nav_edge_blockers(nav_nodes, nav_edges, ground_meshes_json):
    """Aresta pedonal que atravessa nível empilhado/parede (sem chão na
    cota da aresta por >1 m, ou degrau >0,35 m entre amostras) não é
    caminhável: sai da navegação e fica declarada, em vez de prender o
    pedestre no smoke/runtime. Retorna (arestas boas, bloqueios)."""
    smp = SurfaceSampler(ground_meshes_json, cell=4.0)
    good, blocked = [], []
    for e in nav_edges:
        a = nav_nodes[e["from"]]["position"]
        b = nav_nodes[e["to"]]["position"]
        L = math.hypot(b[0] - a[0], b[2] - a[2])
        n = max(2, int(math.ceil(L / 0.5)))
        miss_run = worst_miss = 0.0
        jump = 0.0
        prev = None
        for i in range(n + 1):
            t = i / n
            x = a[0] + (b[0] - a[0]) * t
            z = a[2] + (b[2] - a[2]) * t
            y = a[1] + (b[1] - a[1]) * t
            hs = [h for h, _ in smp.heights(x, z) if abs(h - y) <= 0.4]
            if hs:
                h = min(hs, key=lambda v: abs(v - y))
                if prev is not None:
                    jump = max(jump, abs(h - prev))
                prev = h
                miss_run = 0.0
            else:
                miss_run += L / n
                worst_miss = max(worst_miss, miss_run)
        if worst_miss > 1.0 or jump > 0.35:
            blocked.append({"from": e["from"], "to": e["to"], "kind": e["kind"],
                            "sem_chao_na_cota_m": _r(worst_miss, 2),
                            "degrau_max_m": _r(jump, 3),
                            "classification": "NEEDS_REVIEW",
                            "reason": "aresta atravessa nível distinto/parede: "
                                      "sem passagem pedonal no dado atual"})
        else:
            good.append(e)
    return good, blocked


def _project_points_to_road(items, road_meshes_json, max_move_m=6.0):
    """Ponto de faixa/conector fora do pavimento é projetado no ponto
    mais próximo da pista construída (mesma cota/nível); o que não tem
    pista a até max_move_m fica e reprova no gate. Retorna estatísticas."""
    cell = 4.0
    grid = {}
    tris = []
    for m in road_meshes_json:
        pos, idx = m["positions"], m["indices"]
        for k in range(0, len(idx), 3):
            tri = [(pos[3 * idx[k + j]], pos[3 * idx[k + j] + 1],
                    pos[3 * idx[k + j] + 2]) for j in range(3)]
            ti = len(tris)
            tris.append(tri)
            for gx in range(int(min(v[0] for v in tri) // cell),
                            int(max(v[0] for v in tri) // cell) + 1):
                for gz in range(int(min(v[2] for v in tri) // cell),
                                int(max(v[2] for v in tri) // cell) + 1):
                    grid.setdefault((gx, gz), []).append(ti)

    def nearest(x, z, y):
        best = None
        R = int(math.ceil(max_move_m / cell))
        cx, cz = int(x // cell), int(z // cell)
        seen = set()
        for gx in range(cx - R, cx + R + 1):
            for gz in range(cz - R, cz + R + 1):
                for ti in grid.get((gx, gz), ()):
                    if ti in seen:
                        continue
                    seen.add(ti)
                    tri = tris[ti]
                    # ponto mais próximo no triângulo em planta
                    cand = []
                    for i in range(3):
                        a, b = tri[i], tri[(i + 1) % 3]
                        ab = (b[0] - a[0], b[2] - a[2])
                        den = ab[0] ** 2 + ab[1] ** 2
                        t = 0.0 if den < 1e-12 else max(0.0, min(1.0,
                            ((x - a[0]) * ab[0] + (z - a[2]) * ab[1]) / den))
                        cand.append((a[0] + ab[0] * t, a[1] + (b[1] - a[1]) * t,
                                     a[2] + ab[1] * t))
                    # dentro do triângulo: o próprio ponto, cota baricêntrica
                    (ax, ay, az), (bx, by, bz), (cx2, cy, cz2) = tri
                    den = (bz - cz2) * (ax - cx2) + (cx2 - bx) * (az - cz2)
                    if abs(den) > 1e-12:
                        wa = ((bz - cz2) * (x - cx2) + (cx2 - bx) * (z - cz2)) / den
                        wb = ((cz2 - az) * (x - cx2) + (ax - cx2) * (z - cz2)) / den
                        wc = 1.0 - wa - wb
                        if wa >= -1e-9 and wb >= -1e-9 and wc >= -1e-9:
                            cand.append((x, wa * ay + wb * by + wc * cy, z))
                    for q in cand:
                        if abs(q[1] - y) > 1.0:
                            continue
                        d = math.hypot(q[0] - x, q[2] - z)
                        if best is None or d < best[0]:
                            best = (d, q)
        return best

    moved = unsupported = 0
    max_move = 0.0
    for it in items:
        for v in it["points"]:
            hit = nearest(v[0], v[2], v[1])
            if hit is None or hit[0] > max_move_m:
                unsupported += 1
                continue
            d, q = hit
            if d > 0.01:
                moved += 1
                max_move = max(max_move, d)
                v[0], v[2] = _r(q[0]), _r(q[2])
            v[1] = _r(q[1])
    return {"points_projected": moved, "points_unsupported": unsupported,
            "max_move_m": _r(max_move, 3)}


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
    STACK_AT.clear()
    ESCARP_AREA.clear()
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
    planes = {}
    for _pass in ((0, 1) if profile == "network" else (1,)):
      if _pass == 1 and profile == "network":
        planes = junction_planes(topo, jgeo, profs, elev)
        for j_, pl_ in planes.items():
            elev[j_] = pl_["z0"]
            jgeo[j_]["plane"] = pl_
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
            # boca pousada no plano do cruzamento + torção da seção até lá
            warp = []
            Lw = min(PARAMS["junction_warp_len_m"], max(1.0, (s1 - s0) / 2))
            for node_, sm_, end_, dist_ in ((c["nodes"][0], s0, "start", s0),
                                            (c["nodes"][-1], s1, "end", sb_end)):
                if dist_ <= 0 or node_ not in planes:
                    continue
                pq_, _t_, pr_, _m_ = c["polyline"].frame(sm_)
                zp_ = plane_at(planes[node_], pq_[0], pq_[1])
                landing[end_ + "_pin"] = (sm_, zp_)
                need_ = abs(zp_ - planes[node_]["z0"]) / dist_
                landing[end_ + "_grade"] = max(landing.get(end_ + "_grade", PARAMS["landing_grade"]), need_ * 1.15 + 0.005)
                kk_ = planes[node_]["g"][0] * pr_[0] + planes[node_]["g"][1] * pr_[1]
                warp.append((sm_, kk_, Lw, end_))
            if warp:
                c["_warp"] = warp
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
    end_caps = 0
    for c in topo["chains"]:
        s0, s1 = setbacks_for(c, jgeo)
        if s1 - s0 < 1.0:
            raise StreetError("trecho reto curto demais: " + c["id"])
        Mesh.current_tag = c["id"]
        rows = build_chain_meshes(c, profs[c["id"]], crossings, sides_fn_for(c["id"]),
                                  s0, s1, PARAMS["station_step_visual_m"], vis,
                                  sampler, footprints, report=trans_rep)
        crows = build_chain_meshes(c, profs[c["id"]], crossings, sides_fn_for(c["id"]),
                                   s0, s1, PARAMS["station_step_collision_m"], col,
                                   sampler, footprints, collision=True)
        ends[(c["id"], "start")] = rows
        ends[(c["id"], "end")] = rows
        if profile == "network" and not c["is_stub"]:
            # pontas sem junção: concordância de ponta com o terreno
            for node, row, sgn in ((c["nodes"][0], rows[0], -1.0), (c["nodes"][-1], rows[-1], 1.0)):
                if node in jgeo:
                    continue
                _, t_, _, _ = c["polyline"].frame(row["s"])
                out_ = (t_[0] * sgn, t_[1] * sgn)
                if end_cap(row, out_, sampler, vis, col):
                    end_caps += 1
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
                y = profile_at(prof, s) - PARAMS["crown_crossfall"] * abs(oo) + warp_dz(ch, s, oo)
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
            zc = profile_at(prof, x["s"]) - PARAMS["crown_crossfall"] * (W / 2 - PARAMS["gutter_width_m"]) - PARAMS["gutter_drop_m"] \
                + warp_dz(ch, x["s"], sg * W / 2)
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
                    y = profile_at(prof, ss_) - PARAMS["crown_crossfall"] * abs(oo) + warp_dz(c, ss_, oo)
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
            step_ = PARAMS["nav_sidewalk_step_m"] if profile == "network" else 10.0
            marks = sorted(set([s0, s1] + [x["s"] for x in crossings if x["chain"] == c["id"]] +
                               [s0 + k * step_ for k in range(1, int((s1 - s0) / step_) + 1) if s0 + k * step_ < s1] +
                               ([v for v in pl.cum if s0 < v < s1]
                                if profile == "network" else [])))
            prev = None
            runs_ = open_runs.get((c["id"], side))
            for s in marks:
                open_here = bool(runs_ and open_factor(runs_, s) > 0.0)
                if open_here and s not in (s0, s1):
                    prev = None      # lado encostado em outra pista: não há calçada
                    continue
                p, t, r, miter = pl.frame(s)
                cols = section_columns(c, s, prof, crossings, {"left": {"sw": side_params[(c["id"], "left")]["sw"]},
                                                              "right": {"sw": side_params[(c["id"], "right")]["sw"]}})
                o = sg * (c["width_m"] / 2 + sw / 2)
                y = (cols[side]["o3"][1] + cols[side]["o4"][1]) / 2
                q = add(p, mul(r, o * miter))
                nid = "sw:%s|%s|%.2f" % (c["id"], side, s)
                # ponta em lado aberto: nó de boca sobre o pavimento
                # encostado, só p/ travessia/esquina (sem calçada fingida)
                nnode(nid, [_r(q[0]), _r(y), _r(q[1])],
                      "mouth_open" if open_here else "sidewalk")
                if prev and not open_here:
                    nav_edges.append({"from": prev, "to": nid, "kind": "sidewalk"})
                prev = None if open_here else nid
            for s_, e_ in ((s0, "start"), (s1, "end")):
                nid_ = "sw:%s|%s|%.2f" % (c["id"], side, s_)
                if nid_ in nav_nodes:
                    nav_nodes[nid_]["end"] = (c["id"], e_, side)
    end_lookup = {}
    for nid, n in nav_nodes.items():
        if "end" in n:
            end_lookup[n.pop("end")] = nid
    unbuilt_corners = 0
    for k, cn in enumerate(nav["corners"]):
        if profile == "network" and cn.get("unbuilt"):
            unbuilt_corners += 1
            continue          # esquina não construída (fallback): sem calçada, sem navegação
        path = cn.get("path") or [cn["position"]]
        cids = []
        for i, pos in enumerate(path):
            cid = "corner:%s:%d:%d" % (cn["junction"], cn["corner"], i)
            nnode(cid, pos, "corner")
            if cids:
                nav_edges.append({"from": cids[-1], "to": cid, "kind": "corner"})
            cids.append(cid)
        for key, armside, cid in ((cn["from_arm"], "right", cids[0]),
                                  (cn["to_arm"], "left", cids[-1])):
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
                if node in jgeo and node not in built:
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
                y = profile_at(prof, min(s, s1)) - PARAMS["crown_crossfall"] * abs(o) + warp_dz(c, min(s, s1), o)
                q = add(p, mul(r, o * miter))
                pts.append([_r(q[0]), _r(y), _r(q[1])])
                if s >= s1:
                    break
                s = min(s + (PARAMS["lane_point_step_m"] if profile == "network" else 2.0), s1)
            lid = "lane:%s:%d" % (c["id"], li)
            # passo de 1 m + arredondamento a mm: último passo < 1 mm do fim
            # duplica o ponto (tangente degenerada)
            dd_ = [pts[0]]
            for q_ in pts[1:]:
                if math.hypot(q_[0] - dd_[-1][0], q_[2] - dd_[-1][2]) > 0.01:
                    dd_.append(q_)
                else:
                    dd_[-1] = q_
            pts = dd_
            if profile == "network":
                pts = _chaikin(pts)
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
                    # controle longe do nó joga a curva para fora do asfalto
                    rj = max(norm(sub((pa[0], pa[2]), J)), norm(sub((pb[0], pb[2]), J))) + 2.0
                    dc = norm(sub((ctrl[0], ctrl[2]), J))
                    if dc > rj:
                        f = rj / dc
                        ctrl = (J[0] + (ctrl[0] - J[0]) * f, ctrl[1],
                                J[1] + (ctrl[2] - J[1]) * f)
                rough = [[(1 - t) ** 2 * pa[k] + 2 * (1 - t) * t * ctrl[k] + t * t * pb[k]
                          for k in range(3)] for t in (i / 16 for i in range(17))]
                clen = sum(math.hypot(rough[i + 1][0] - rough[i][0],
                                      rough[i + 1][2] - rough[i][2]) for i in range(16))
                nseg = max(8, int(math.ceil(clen / PARAMS["connector_point_step_m"])))
                pts = []
                for i in range(nseg + 1):
                    t = i / nseg
                    pts.append([_r((1 - t) ** 2 * pa[k] + 2 * (1 - t) * t * ctrl[k] + t * t * pb[k]) for k in range(3)])
                connectors.append({"id": "conn:%s:%s:%d>%s:%d" % (j, a[2], a[3], b[2], b[3]),
                                   "junction": j, "from_lane": "lane:%s:%d" % (a[2], a[3]),
                                   "to_lane": "lane:%s:%d" % (b[2], b[3]), "points": pts,
                                   "turn_restrictions": "nao_aplicadas_pendente", "approved": False,
                                   **({"_fit": (pa, lane_tan.get(a), pb, lane_tan.get(b))} if profile == "network" else {})})

    _t("nav_e_faixas")
    blocked_junctions = []
    stacked_pairs = []
    nav_blockers = []
    # evidência estrutural da fonte (OSM): vias com ponte/túnel/camada
    structural = {}
    for r_ in transport.get("roads", []):
        tg_ = r_.get("source_tags", {})
        if any(k_ in tg_ for k_ in ("bridge", "tunnel", "layer")):
            structural[str(r_["osm_way_id"])] = {k_: tg_[k_] for k_ in ("bridge", "tunnel", "layer") if k_ in tg_}

    def _way_ids(tag_):
        return set(re.findall(r"way-(\d+)", tag_ or ""))

    def _is_escarpment(tag_a, tag_b):
        # par sem ponte/túnel/camada declarados: mesma planta = escarpa
        # (rua alta sobre contenção, rua baixa ao pé do muro)
        return not ((_way_ids(tag_a) | _way_ids(tag_b)) & set(structural))
    if profile == "network":
        raw = {r: _clone_mesh(m) for r, m in vis.items()}
        raw_lateral = _clone_mesh(col["lateral"])
        blocked_ids = set()
        for _it in range(4):
            work = {r: _clone_mesh(m) for r, m in raw.items()}
            lateral_work = _clone_mesh(raw_lateral)
            if blocked_ids:
                work["intersection"] = _drop_tags(work["intersection"], {"junction:" + b for b in blocked_ids})
            stacked_pairs = []
            ESCARP_AREA.clear()
            overlap_conflicts = resolve_overlaps(work, drop_roles=(),
                                                 stack_clearance=PARAMS["stack_clearance_m"],
                                                 stacked_out=stacked_pairs, escarpment=_is_escarpment,
                                                 upper_first_roles=("curb_top", "sidewalk", "transition"))
            stacked_pairs = [pq for pq in stacked_pairs if not _is_escarpment(*pq)]
            moves = {}
            refined = refine_shared_road(work, road_index)
            blend_stats = blend_shared_road(work, road_index, moves=moves,
                                            arms={"junction:" + j_: {a_["chain"] for a_ in jg_["arms"]}
                                                  for j_, jg_ in jgeo.items()})
            # solda de emendas em todo piso andável na mesma cota (pista,
            # sarjeta, cruzamento, topo de meio-fio, rampa, calçada)
            weld_stats = weld_road_seams(work, roles=("intersection", "carriageway", "gutter",
                                                      "curb_top", "ramp", "sidewalk"), moves=moves)
            weld_stats["conformed_vertices"] = conform_road_seams(work, moves=moves)
            # meio-fio mantém a altura de projeto: se a base (borda da sarjeta)
            # se moveu, o topo (início do topo do meio-fio/calçada) acompanha
            # o mesmo deslocamento vertical
            cf = work.get("curb_face")
            if cf is not None and moves:
                bat = PARAMS["curb_batter_m"] + 0.01
                tops = {}
                for p_ in cf.pos:
                    tops.setdefault((int(math.floor(p_[0] / 0.5)), int(math.floor(p_[2] / 0.5))), []).append(p_)
                extra = {}
                for p_ in cf.pos:
                    q_ = moves.get(_key3(p_))
                    if q_ is None:
                        continue
                    dy_ = q_[1] - p_[1]
                    gx_, gz_ = int(math.floor(p_[0] / 0.5)), int(math.floor(p_[2] / 0.5))
                    for ddx in (-1, 0, 1):
                        for ddz in (-1, 0, 1):
                            for t_ in tops.get((gx_ + ddx, gz_ + ddz), ()):
                                if t_[1] > p_[1] + 0.05 and math.hypot(t_[0] - p_[0], t_[2] - p_[2]) <= bat \
                                        and _key3(t_) not in moves:
                                    extra[_key3(t_)] = (t_[0], _r(t_[1] + dy_), t_[2])
                moves.update(extra)
                for r_ in ("curb_top", "sidewalk", "ramp", "transition"):
                    m_ = work.get(r_)
                    if m_ is None:
                        continue
                    for k_, p_ in enumerate(m_.pos):
                        q_ = extra.get(_key3(p_))
                        if q_ is not None:
                            m_.pos[k_] = q_
            # faces de meio-fio, contenção e paredes de colisão acompanham os
            # vértices de piso que se moveram (base sem vão, altura correta)
            for m_ in [work.get("curb_face"), work.get("retaining"), lateral_work]:
                if m_ is None:
                    continue
                for k_, p_ in enumerate(m_.pos):
                    q_ = moves.get(_key3(p_))
                    if q_ is not None:
                        m_.pos[k_] = q_
            newb = _decide_blocked(work, junctions_rep, jgeo, ends, chains, blocked_ids, raw, arm_ref_grade)
            if not newb:
                break
            blocked_junctions += newb
            blocked_ids |= {b["node_id"] for b in newb}
        vis = work
        col["lateral"] = lateral_work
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
                    "refined_triangles": refined,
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
        ground_json = [vis[r].to_json() for r in
                       ("intersection", "carriageway", "gutter", "curb_top",
                        "ramp", "sidewalk", "transition")]
        nav_edges[:], nav_blockers = _nav_edge_blockers(nav_nodes, nav_edges,
                                                        ground_json)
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
    bobs, brep = building_collision(sl.get("obstacles", []),
                                    [m for m in meshes_json if m["layer"] == "visual" and m["role"] in
                                     ("intersection", "carriageway", "gutter", "curb_face", "curb_top", "ramp", "sidewalk")])
    building_col = {"role": "building_collision", "source": INPUTS["urban_slice"] + "#obstacles",
                    "classification": "ADAPT_LOCAL",
                    "reason": "pegada OSM candidata (fit XY candidate_only) recortada pela rua autoral "
                              "(largura de cena): sem parede invisível sobre pista/calçada",
                    "runtime": "substitui urban_slice.obstacles (colisor convexHull por peça)",
                    "trimmed": brep, "removed_m2": _r(sum(r_["removed_m2"] for r_ in brep), 1),
                    "obstacles": bobs}
    terrain_rep = None
    ground_seam = None
    nav_ground = None
    seam_retaining_rep = None
    if profile == "network":
        # terreno inteiro da área: referência (proxy R30A5) recortada de
        # forma exata sob todo o chão autoral; o runtime o usa no lugar do
        # terreno do recorte urbano (colisão contínua fora das ruas)
        # piso sob a face do meio-fio: a projeção em planta do talude (2 cm),
        # na cota da base, entra na colisão de chão (sem furo sob a face nas
        # pontas de meio-fio rebaixado; o muro/face continua por cima)
        gj_ = next(m for m in meshes_json if m.get("collision") == "ground")
        under = Mesh("ground", "collision"); Mesh.current_tag = "sob_meio_fio"
        for m_ in meshes_json:
            if m_["layer"] == "visual" and m_["role"] == "curb_face":
                for t_ in mesh_triangles(m_):
                    yb_ = min(v[1] for v in t_)
                    if _area2([tuple(v) for v in t_]) > 1e-6:
                        under.tri(*[(v[0], yb_, v[2]) for v in t_])
        _append_mesh_json(gj_, under)
        raised_slivers = drop_raised_slivers(
            next(m for m in meshes_json if m.get("collision") == "ground"),
            [m for m in meshes_json if m["layer"] == "visual" and m["role"] in GROUND_ROLES])
        ref_terrain = [m for m in surfaces if m["role"] == "terrain"]
        # superfície visível da cidade (terreno corrigido + passeios) onde
        # existe; o proxy só preenche o resto. Colisão = visual = referência
        visible = [m for m in surfaces if m["role"] in ("road", "walkable")]
        # cobertura = chão autoral + a faixa em planta das faces de meio-fio
        # (inclinação de 2 cm): sem ela, o terreno sobrevive numa tira ao longo
        # de todo meio-fio, flutuando na cota do terreno em trechos de corte
        cover_ = [meshes_json[-2]] + [m for m in meshes_json if m["layer"] == "visual" and m["role"] == "curb_face"]
        # sem exceção de viaduto: nenhum viaduto declarado na área (OSM); rua
        # acima do terreno é aterro maciço, terreno sob ela sai em qualquer cota
        tvis, svis = terrain_fill(visible, cover_, cell=PARAMS["terrain_fill_cell_m"], stack=1e9)
        tprox, sprox = terrain_fill(ref_terrain, cover_ + visible, cell=PARAMS["terrain_fill_cell_m"], stack=1e9)
        tfill = Mesh("terrain", "collision", "terreno")
        Mesh.current_tag = "terrain_fill"
        for mm in (tvis, tprox):
            for k in range(0, len(mm.idx), 3):
                tfill.tri(*[mm.pos[i] for i in mm.idx[k:k + 3]])
        meshes_json.append(tfill.to_json({"collision": "terrain", "source": NETWORK_INPUTS["official_surfaces"],
                                          "source_mesh": [m["name"] for m in visible + ref_terrain],
                                          "classification": "ADAPT_LOCAL",
                                          "reason": "superfície visível (terreno corrigido) + proxy fora dela, recortados sob a malha autoral"}))
        terrain_rep = {"visible": svis, "proxy": sprox, "output_triangles": len(tfill.idx) // 3}
        _t("terreno_inteiro")
        zones_ = []
        for b in sorted(blocked_ids):
            Jb = jgeo[b]["J"]
            Rr = max([a["setback"] + a["W"] for a in jgeo[b]["arms"]] + [0.0]) + 5.0
            zones_.append((Jb[0], Jb[1], Rr))
        boxes_ = [[bb[0] - 8, bb[1] - 8, bb[2] + 8, bb[3] + 8] for bb in
                  (STACK_AT.get(tuple(sorted(pq))) for pq in stacked_pairs) if bb]

        def declared_zone(x, z):
            # zonas de conflito JÁ DECLARADAS (cruzamento bloqueado, níveis
            # empilhados): o problema é contado à parte, nunca escondido
            return any((x - a) ** 2 + (z - b) ** 2 <= r * r for a, b, r in zones_) or \
                any(b0 <= x <= b2 and b1 <= z <= b3 for b0, b1, b2, b3 in boxes_)
        # vazios fechados no piso autoral: preenchidos antes da contenção
        voids_filled = [0, 0.0]
        for _vp in range(6):
            seam_v = ground_seam_audit([meshes_json[-3], meshes_json[-1]], col["lateral"].to_json(),
                                       ref_terrain + visible, return_edges=True)
            if not seam_v["_hole_points"]:
                break
            nf_, af_ = fill_enclosed_voids(seam_v["_hole_points"], [meshes_json[-3], meshes_json[-1]],
                                           [m for m in meshes_json if m["layer"] == "visual" and m["role"] in GROUND_ROLES],
                                           col["ground"])
            if not nf_:
                break
            voids_filled[0] += nf_; voids_filled[1] += af_
        # 1ª medição (antes da contenção): o que o terreno discorda da rua
        seam_before = ground_seam_audit([meshes_json[-3], meshes_json[-1]], col["lateral"].to_json(),
                                        ref_terrain + visible, return_edges=True)
        seam_before.pop("_hole_points", None)
        wv, wc, wlen = seam_retaining(seam_before.pop("_step_edges"))
        lat_json = next(m for m in meshes_json if m.get("collision") == "lateral")
        ret_json = next((m for m in meshes_json if m["layer"] == "visual" and m["role"] == "retaining"), None)
        if ret_json is None:
            ret_json = Mesh("retaining", "visual", "contencao").to_json({"collision": "none"})
            meshes_json.append(ret_json)
        _append_mesh_json(lat_json, wc)
        _append_mesh_json(ret_json, wv)
        for kk in range(0, len(wc.idx), 3):
            Mesh.current_tag = "contencao_emenda"
            col["lateral"].tri(*[wc.pos[i] for i in wc.idx[kk:kk + 3]])
        seam_retaining_rep = {"length_m": _r(wlen, 1), "edges": len(wc.idx) // 6,
                              "before": {k: {"length_m": v["length_m"], "spots": v["spots"][:15]}
                                         for k, v in seam_before.items()},
                              "classification": "ADAPT_LOCAL",
                              "reason": "contenção (muro + guarda-corpo) onde a rua/calçada e o terreno discordam acima do autostep"}
        walls_on_floor = drop_walls_on_floor(
            [lat_json, ret_json],
            [next(m for m in meshes_json if m.get("collision") == "ground"),
             next(m for m in meshes_json if m.get("collision") == "terrain")])
        seam_retaining_rep["walls_on_floor_removed"] = walls_on_floor
        seam_retaining_rep["raised_slivers_removed"] = raised_slivers
        seam_retaining_rep["enclosed_voids_filled"] = {"count": voids_filled[0], "area_m2": _r(voids_filled[1], 3)}
        # 2ª passada: degrau confirmado DEPOIS da remoção de muros sobre piso
        # recebe a contenção (muro + guarda-corpo, visível); esta não passa
        # de novo pela remoção (o grafo pedonal e o teste real medem o efeito)
        seam_mid = ground_seam_audit([next(m for m in meshes_json if m.get("collision") == "ground"),
                                      next(m for m in meshes_json if m.get("collision") == "terrain")],
                                     lat_json, ref_terrain + visible, return_edges=True)
        seam_mid.pop("_hole_points", None)
        wv2, wc2, wlen2 = seam_retaining(seam_mid.pop("_step_edges"))
        _append_mesh_json(lat_json, wc2)
        _append_mesh_json(ret_json, wv2)
        seam_retaining_rep["second_pass_length_m"] = _r(wlen2, 1)
        # 2ª medição (gate): depois da contenção
        ground_seam = ground_seam_audit([meshes_json[-3] if meshes_json[-3].get("collision") == "ground" else
                                         next(m for m in meshes_json if m.get("collision") == "ground"),
                                         next(m for m in meshes_json if m.get("collision") == "terrain")],
                                        lat_json, ref_terrain + visible, declared=declared_zone)
        _t("auditoria_emenda_chao")
        lat_bld = {**lat_json, "positions": list(lat_json["positions"]), "indices": list(lat_json["indices"])}
        _append_mesh_json(lat_bld, _prism_walls(bobs))
        ground_fin = [next(m for m in meshes_json if m.get("collision") == "ground"),
                      next(m for m in meshes_json if m.get("collision") == "terrain")]
        nav_check = _nav_checker(ground_fin, lat_bld)
        nav_before = nav_ground_audit(nav_nodes, nav_edges, ground_fin, lat_bld, declared=declared_zone,
                                      checker=nav_check)
        # grafo pedonal = o que a colisão final deixa andar (mesmo teste do gate)
        nav_edges[:], nav_pruned, nav_added = repair_nav_graph(nav_nodes, nav_edges, nav_check)
        parent = {k: k for k in nav_nodes}
        for e in nav_edges:
            parent[find(e["from"])] = find(e["to"])
        comp_sizes = {}
        for k in nav_nodes:
            comp_sizes[find(k)] = comp_sizes.get(find(k), 0) + 1
        comps = len(comp_sizes)
        largest_share = max(comp_sizes.values()) / max(1, len(nav_nodes))
        nav_ground = nav_ground_audit(nav_nodes, nav_edges, ground_fin, lat_bld, declared=declared_zone,
                                      checker=nav_check)
        nav_ground["before_repair"] = {"bad": nav_before["bad"], "by_kind_problem": nav_before["by_kind_problem"],
                                       "declared_zone_bad": nav_before["declared_zone_bad"]}
        nav_ground["pruned"] = nav_pruned
        nav_ground["crossings_added"] = [{"from": e["from"], "to": e["to"], "length_m": e["length_m"],
                                          "at": [_r((nav_nodes[e["from"]]["position"][0] + nav_nodes[e["to"]]["position"][0]) / 2, 1),
                                                 _r((nav_nodes[e["from"]]["position"][2] + nav_nodes[e["to"]]["position"][2]) / 2, 1)]}
                                         for e in nav_added]
        _t("auditoria_navegacao_chao")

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
    connectors_fit = None
    if profile == "network":
        # conversões viáveis para o carro do jogo (raio mínimo + carroceria)
        rmin = PARAMS["vehicle_wheelbase_m"] / math.tan(PARAMS["vehicle_max_steer_rad"])
        lane_pts = {l["id"]: l["points"] for l in lanes_out}

        def lane_at(pts_, s_from_end=None, s_from_start=None):
            # ponto e tangente da faixa a uma distância da ponta
            cum = [0.0]
            for i in range(1, len(pts_)):
                cum.append(cum[-1] + math.hypot(pts_[i][0] - pts_[i - 1][0], pts_[i][2] - pts_[i - 1][2]))
            tot = cum[-1]
            sq = tot - s_from_end if s_from_end is not None else s_from_start
            if sq < 0.5 or sq > tot - 0.5 and s_from_end is None or tot < 1.0:
                return None
            i = 1
            while i < len(pts_) - 1 and cum[i] < sq:
                i += 1
            t = (sq - cum[i - 1]) / max(1e-9, cum[i] - cum[i - 1])
            q = [pts_[i - 1][k] + (pts_[i][k] - pts_[i - 1][k]) * t for k in range(3)]
            return q, unit((pts_[i][0] - pts_[i - 1][0], pts_[i][2] - pts_[i - 1][2]))
        kept, refit, dropped = [], 0, []
        for cn in connectors:
            pa, ta, pb, tb = cn.pop("_fit")
            if ta is None or tb is None:
                kept.append(cn); continue
            pts = None
            # a curva pode começar antes da boca e terminar depois dela (como
            # um motorista faz); menor desvio da faixa primeiro
            la_, lb_ = lane_pts.get(cn["from_lane"]), lane_pts.get(cn["to_lane"])
            for tot_ in range(0, 17, 2):
                for back in range(0, min(tot_, 8) + 1, 2):
                    fwd = tot_ - back
                    if fwd > 8:
                        continue
                    if back:
                        r_ = lane_at(la_, s_from_end=back) if la_ else None
                        if r_ is None:
                            continue
                        pa_, ta_ = r_
                    else:
                        pa_, ta_ = list(pa), ta
                    if fwd:
                        r_ = lane_at(lb_, s_from_start=fwd) if lb_ else None
                        if r_ is None:
                            continue
                        pb_, tb_ = r_
                    else:
                        pb_, tb_ = list(pb), tb
                    pts = fit_connector(pa_, ta_, pb_, tb_, road_s, rmin, PARAMS["vehicle_body_check_m"])
                    if pts is not None:
                        cn["depart_before_end_m"] = back
                        cn["join_after_start_m"] = fwd
                        break
                if pts is not None:
                    break
            if pts is None:
                # evidência da manobra: giro entre as tangentes das faixas e raio
                # do arco tangente às duas (corda/2·sen(θ/2)); larguras candidatas
                cosg = max(-1.0, min(1.0, ta[0] * tb[0] + ta[1] * tb[1]))
                giro = math.degrees(math.acos(cosg))
                r_arc, body_ok = connector_diag(pa, ta, pb, tb, road_s, PARAMS["vehicle_body_check_m"])
                ca_ = chains[cn["from_lane"][5:].rsplit(":", 1)[0]]
                cb_ = chains[cn["to_lane"][5:].rsplit(":", 1)[0]]
                wst = sorted({ca_["width_status"], cb_["width_status"]})
                if giro >= 135.0:
                    cat = "retorno_fechado"
                    why = ("giro de %.0f° com maior raio testado %.1f m < %.1f m: retorno que nenhum carro de "
                           "passeio faz numa manobra; fora do grafo dirigível" % (giro, r_arc, rmin))
                elif r_arc < rmin:
                    cat = "raio_insuficiente_largura_candidata"
                    why = ("maior raio entre as curvas testadas %.1f m < %.1f m com larguras candidatas (%s, %.1f/%.1f m)%s; "
                           "decide com largura medida" % (r_arc, rmin, "/".join(wst), ca_["width_m"], cb_["width_m"],
                                                         "" if body_ok else ", carroceria também sai do pavimento"))
                else:
                    cat = "carroceria_fora_da_pista"
                    why = ("raio %.1f m >= %.1f m, mas a carroceria (±%.1f m) sai do pavimento construído "
                           "ao longo de toda curva testada" % (r_arc, rmin, PARAMS["vehicle_body_check_m"]))
                dropped.append({"id": cn["id"], "junction": cn["junction"],
                                "at": [_r(pa[0], 1), _r(pa[2], 1)], "classification": "NEEDS_REVIEW",
                                "category": cat, "turn_deg": _r(giro, 1), "arc_radius_m": _r(min(r_arc, 999.0), 2),
                                "widths_m": [ca_["width_m"], cb_["width_m"]], "width_status": wst,
                                "reason": why})
                continue
            if pts != cn["points"]:
                refit += 1
            cn["points"] = pts
            kept.append(cn)
        connectors[:] = kept
        cats_ = {}
        for d_ in dropped:
            cats_[d_["category"]] = cats_.get(d_["category"], 0) + 1
        connectors_fit = {"vehicle_min_turn_radius_m": _r(rmin, 2), "vehicle_body_check_m": PARAMS["vehicle_body_check_m"],
                          "dropped_by_category": cats_,
                          "criterion": "centro do carro na pista com folga ±0,5 m e raio >= raio mínimo de giro (o veiculoCore testa só o centro)",
                          "refit": refit, "kept": len(kept), "dropped": len(dropped), "dropped_list": dropped,
                          "source": "veiculoCore.js VEICULO_PADRAO (distanciaEixos, estercoMax)"}
        _t("conversoes_viaveis")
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
    road_points = {"points_projected": 0, "points_unsupported": 0, "max_move_m": 0.0}
    if profile == "network":
        road_points = _project_points_to_road(
            lanes_out + connectors,
            [m for m in meshes_json if m["layer"] == "visual"
             and m["role"] in ("carriageway", "gutter", "intersection")])
    else:
        for lane in lanes_out + connectors:
            for v in lane["points"]:
                h = road_s.top(v[0], v[2])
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
    # contrato de travessias (onda 2, tarefa 8): regra declarada em toda
    # travessia do navigation + dívida viária estruturada, com as
    # faixas/conectores já finais (conflitos medidos sobre eles)
    road_network_doc = {"role": "traffic", "lanes": lanes_out,
                        "connectors": connectors}
    crossing_gates = aplicar_contrato_travessias(
        nav_nodes, nav_edges, road_network_doc,
        declaradas={x["id"]: x for x in cross_rep},
        stub_chain_ids=[c["id"] for c in topo["chains"] if c["is_stub"]])
    _excluded = {d["id"] for d in crossing_gates["crossings_excluded_detail"]}
    _parent = {k: k for k in nav_nodes}

    def _find(a):
        while _parent[a] != a:
            _parent[a] = _parent[_parent[a]]
            a = _parent[a]
        return a

    for _e in nav_edges:
        if _e.get("id") not in _excluded:
            _parent[_find(_e["from"])] = _find(_e["to"])
    comp_sizes = {}
    for _k in nav_nodes:
        comp_sizes[_find(_k)] = comp_sizes.get(_find(_k), 0) + 1
    comps = len(comp_sizes)
    largest_share = max(comp_sizes.values()) / max(1, len(nav_nodes))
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
        "chains": [{**{k: v for k, v in c.items() if k not in ("polyline", "_warp")},
                    **({"junction_warp": [{"s_m": _r(w_[0], 2), "cross_grade": _r(w_[1], 4), "length_m": _r(w_[2], 1),
                                           "end": w_[3]} for w_ in c["_warp"]]} if c.get("_warp") else {})}
                   for c in topo["chains"]],
        "sections": sections,
        "profiles": profile_rep,
        "junctions": junctions_rep,
        "crossings": cross_rep,
        "footprint_conflicts": fp_conflicts,
        **({"profile": "network", "findings": extra_findings, "failed_junctions": failed_junctions,
            "blocked_junctions": blocked_junctions,
            "navigation_blockers": nav_blockers,
            "escarpments": {"pairs": [{"a": k_[0], "b": k_[1], "cut_area_m2": _r(v_, 2),
                                       "at_bbox_xz": [_r(q_, 1) for q_ in STACK_AT.get(k_, [])]}
                                      for k_, v_ in sorted(ESCARP_AREA.items())],
                            "structural_ways_in_source": structural,
                            "classification": "ADAPT_LOCAL",
                            "evidence": "transport-network (OSM): nenhuma via do par com bridge/tunnel/layer; "
                                        "Ladeira da Montanha sustentada por muro de arrimo com arcos ao longo "
                                        "da Ladeira da Conceição da Praia (Prefeitura de Salvador/IPHAN)",
                            "reason": "níveis distintos na mesma planta sem estrutura na fonte: recorte pela "
                                      "prioridade (pista > calçada) e contenção na borda (muro + guarda-corpo)"},
            "stacked_levels": [{"a": a_, "b": b_, "classification": "NEEDS_REVIEW",
                                "at_bbox_xz": [_r(v, 1) for v in STACK_AT.get(tuple(sorted((a_, b_))), [])],
                                "reason": "superfícies em níveis distintos (>2,5 m) na mesma planta: viaduto/túnel/escarpa a revisar"}
                               for a_, b_ in stacked_pairs]}
           if profile == "network" else {}),
        "transition_kinds": dict(sorted(trans_rep.items())),
        "overlap_resolution": {"method": "recorte exato por prioridade de camada",
                               "priority": list(PRIORITY), "conflicts": overlap_conflicts},
        "meshes": meshes_json,
        "decals": {"offset_m": PARAMS["decal_offset_m"], "items": decals,
                   "note": "marcação viária como dado (decalque), não textura"},
        "building_collision": building_col,
        "navigation": {"role": "pedestrian_nav", "nodes": sorted(nav_nodes.values(), key=lambda n: n["id"]),
                       "edges": nav_edges},
        "road_network": road_network_doc,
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
                  **crossing_gates,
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
                  **({"road_step": road_step, "mid_road_walls": mid_walls, "open_sides": open_rep,
                      "terrain_fill": terrain_rep, "ground_seam": ground_seam, "nav_ground": nav_ground, "end_caps": end_caps,
                      "unbuilt_corners_without_nav": unbuilt_corners, "seam_retaining": seam_retaining_rep,
                      "connectors_fit": connectors_fit,
                      "road_network_points": road_points,
                      "nav_blocked_edges": len(nav_blockers)}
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
    # allow_nan=False: geometria NaN não vira JSON inválido gravado
    return json.dumps(doc, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False) + "\n"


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
