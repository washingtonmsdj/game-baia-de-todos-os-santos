#!/usr/bin/env python3
"""Costa autoral do MVP: cais, fundo, píeres, saídas da água e rota do barco.

Fonte única da margem: a coastline OSM (foundation_runtime.json city.coastline),
já fechada em polígono de água por water-polygon.json (mesma fonte). Nada aqui
desloca OSM, grafo ou o .blend; tudo nasce `candidate`/approved=false.

O que sai (runtime XZ, Y para cima, metros):
  * recorte do mar: triângulos (XZ) do mar dentro do domínio do terreno exportado.
    O runtime remove o terreno (visual e colisão) que está sobre o mar — hoje há
    ~52 mil m² de terreno a 7,25 m sobre a água ("mar preenchido como terra");
  * classificação da margem por segmento, pelo dado: `cais` (terra >= 1,5 m acima
    da água logo atrás da linha), `praia` (terra baixa e rampa suave — o perfil de
    praia só é gerado onde o dado diz isso), `limite_de_dado` (coastline fora do
    terreno exportado: não há chão, vira barreira baixa declarada);
  * parede de cais (visual + colisão lateral) do topo do terreno até o fundo;
  * fundo candidato (batimetria NÃO medida, com fonte e incerteza) com colisão;
  * píeres B56: deck dos footprints OSM fechados na cota B46, estacas visuais =
    colisão; píeres lineares sem largura ficam só como referência;
  * saídas da água (escada-rampa de cais candidata, ADAPT_GAMEPLAY) para o
    nadador voltar à terra;
  * margem para o shader (shore-edge): só bordas reais (cais, píeres, saídas);
  * rota do barco (grade de navegação) do spawn no píer até mar aberto e volta.

    python3 tools/world/build_coast.py --root . [--write] [--strict-deps]

Dependências pinadas em tools/requirements-pipeline.txt. Sem
mapbox_earcut a triangulação não existe: avisa alto em stderr e, com
--strict-deps, reprova antes de gerar qualquer geometria (nunca
degradar em silêncio nem gerar costa diferente por máquina).
"""
import argparse
import hashlib
import heapq
import json
import math
import os
import struct
import sys

import numpy as np
from shapely.geometry import LineString, MultiLineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/world
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

try:
    import mapbox_earcut as earcut
except ImportError:  # pragma: no cover
    earcut = None

FOUNDATION = "prototypes/threejs-water-lab/public/data/foundation_runtime.json"
WATER_POLY = "prototypes/threejs-water-lab/public/data/water-polygon.json"
GLB = "prototypes/threejs-water-lab/public/assets/city/salvador_lacerda_mvp_r30a11_full.glb"
SURFACES = "prototypes/threejs-water-lab/public/data/official_surfaces.json"
OUT_DIR = "prototypes/threejs-water-lab/public/data/coast"  # SSOT = setores/ (D5: sem monolito)
OUT_EDGE = "prototypes/threejs-water-lab/public/data/coast/shore-edge.json"
REPORT = "docs/reports/coast/coast_report.json"

PARAMS = {
    "water_y": 0.35,
    # Batimetria candidata (NÃO medida). Pé do cais de embarcações pequenas
    # (Cairu/Mercado/Terminal Náutico) e berços comerciais do Porto de Salvador
    # (~12 m citados publicamente); piso = contrato de volume R30A.8 [-16; 0,35].
    "bathy": {"foot_depth_m": 6.0, "mid_depth_m": 12.0, "mid_dist_m": 120.0,
              "floor_y_m": -16.0, "floor_dist_m": 260.0,
              "uncertainty_m": {"pe_do_cais": 4.0, "meio": 4.0, "piso": 0.0}},
    "seabed_cell_m": 8.0,
    "seabed_box": [-760.0, -1000.0, 680.0, 560.0],      # x0,z0,x1,z1 (malha fina)
    "floor_box": [-1450.0, -1620.0, 760.0, 940.0],      # piso externo (oceano inteiro)
    "wall_below_bed_m": 0.6,
    "edge_step_m": 1.0,
    "cais_min_drop_m": 1.5,
    "data_limit_top_above_water_m": 1.6,
    "pier_deck_y_m": 7.255664825439453,   # B46 deck_z_candidate_m
    "pier_deck_thick_m": 0.6,
    "pile_size_m": 0.5,
    "pile_spacing_m": 4.0,
    "gangway_width_m": 2.4,
    "exit_width_m": 2.4,
    "exit_grade": 0.40,                   # < walk_grade_max 0,45 (terrain-gameplay-policy)
    "exit_bottom_below_water_m": 1.6,
    "exit_spacing_m": 170.0,
    "boat_beam_m": 2.2, "boat_length_m": 6.0, "boat_margin_m": 1.2,
    "nav_cell_m": 1.0,
    "open_sea_min_dist_m": 150.0,
}

AXIS_PIERS = {1321682676, 1321682677}


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def _ler_doc_objeto(path):
    """Fonte JSON pelo parser estrito SSOT, raiz objeto exigida.

    Com json.load cru, chave duplicada fazia a última vencer (ex.:
    "origin_xz" duplicado no manifesto deslocava a grade de setores da
    costa em relação à das ruas), NaN/1e999 atravessava como float
    não-finito e raiz não-objeto lançava AttributeError opaco rio
    abaixo (sonda 18/12)."""
    with open(path, "rb") as f:
        raw = f.read()
    try:
        doc = carregar_json_estrito(raw)
    except ValueError as e:
        raise SystemExit(f"entrada inválida {path}: {e}") from None
    if not isinstance(doc, dict):
        raise SystemExit(f"entrada com raiz não-objeto: {path}")
    return doc


# ---------------------------------------------------------------- terreno visual
def read_glb(path):
    with open(path, "rb") as f:
        f.read(12)
        ln, _ = struct.unpack("<II", f.read(8))
        try:
            j = carregar_json_estrito(f.read(ln))
        except ValueError as e:
            raise SystemExit(f"GLB com JSON inválido {path}: {e}") from None
        if not isinstance(j, dict):
            raise SystemExit(f"GLB com raiz JSON não-objeto: {path}")
        ln2, _ = struct.unpack("<II", f.read(8))
        blob = f.read(ln2)
    return j, blob


def accessor(j, blob, i):
    a = j["accessors"][i]
    bv = j["bufferViews"][a["bufferView"]]
    off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    nc = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
    dt = {5126: "<f4", 5123: "<u2", 5125: "<u4"}[a["componentType"]]
    return np.frombuffer(blob, dt, a["count"] * nc, off).reshape(-1, nc)


def glb_terrain(path):
    j, blob = read_glb(path)
    Ps, Is, base = [], [], 0
    for n in j["nodes"]:
        if "terreno corrigido" not in n.get("name", "") or "mesh" not in n:
            continue
        t = np.array(n.get("translation", [0, 0, 0]), float)
        for p in j["meshes"][n["mesh"]]["primitives"]:
            P = accessor(j, blob, p["attributes"]["POSITION"]).astype(float) + t
            I = accessor(j, blob, p["indices"]).reshape(-1, 3).astype(np.int64)
            Ps.append(P)
            Is.append(I + base)
            base += len(P)
    return np.vstack(Ps), np.vstack(Is)


class TriSampler:
    """Altura de uma malha por (x,z): maior y abaixo do teto, grade de 4 m."""

    def __init__(self, P, I, cell=4.0):
        self.P, self.I, self.cell = P, I, cell
        A, B, C = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
        self.A, self.B, self.C = A, B, C
        x0 = np.floor(np.minimum(np.minimum(A[:, 0], B[:, 0]), C[:, 0]) / cell).astype(int)
        x1 = np.floor(np.maximum(np.maximum(A[:, 0], B[:, 0]), C[:, 0]) / cell).astype(int)
        z0 = np.floor(np.minimum(np.minimum(A[:, 2], B[:, 2]), C[:, 2]) / cell).astype(int)
        z1 = np.floor(np.maximum(np.maximum(A[:, 2], B[:, 2]), C[:, 2]) / cell).astype(int)
        self.grid = {}
        for k in range(len(I)):
            for gx in range(x0[k], x1[k] + 1):
                for gz in range(z0[k], z1[k] + 1):
                    self.grid.setdefault((gx, gz), []).append(k)

    def sample(self, x, z, ceiling=math.inf):
        best = None
        for k in self.grid.get((int(math.floor(x / self.cell)), int(math.floor(z / self.cell))), ()):
            a, b, c = self.A[k], self.B[k], self.C[k]
            d = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])
            if abs(d) < 1e-12:
                continue
            w0 = ((b[0] - x) * (c[2] - z) - (b[2] - z) * (c[0] - x)) / d
            w1 = ((c[0] - x) * (a[2] - z) - (c[2] - z) * (a[0] - x)) / d
            w2 = 1 - w0 - w1
            if w0 < -1e-7 or w1 < -1e-7 or w2 < -1e-7:
                continue
            y = w0 * a[1] + w1 * b[1] + w2 * c[1]
            if y <= ceiling and (best is None or y > best):
                best = y
        return best


# ---------------------------------------------------------------- geometria
def triangulate(poly):
    """Polígono shapely (com furos) -> (verts2d Nx2, tris Mx3) via earcut."""
    if earcut is None:
        raise SystemExit(
            "mapbox_earcut ausente: triangulação da costa impossível; "
            "instalar tools/requirements-pipeline.txt "
            "(ver docs/MVP_PRODUCTION_PIPELINE.md, Ambiente Python)")
    polys = list(poly.geoms) if isinstance(poly, MultiPolygon) else [poly]
    V, T = [], []
    for pg in polys:
        if pg.is_empty or pg.area < 1e-6:
            continue
        pg = pg.buffer(0)
        if isinstance(pg, MultiPolygon):
            sub = triangulate(pg)
            off = len(V)
            V.extend(sub[0].tolist())
            T.extend((sub[1] + off).tolist())
            continue
        rings = [np.array(pg.exterior.coords)[:-1]] + [np.array(r.coords)[:-1] for r in pg.interiors]
        verts = np.vstack(rings)
        ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
        tri = earcut.triangulate_float64(verts, ends).reshape(-1, 3)
        off = len(V)
        V.extend(verts.tolist())
        T.extend((tri + off).tolist())
    return np.array(V, float).reshape(-1, 2), np.array(T, np.int64).reshape(-1, 3)


def densify(coords, step):
    out = [np.array(coords[0], float)]
    for a, b in zip(coords[:-1], coords[1:]):
        a, b = np.array(a, float), np.array(b, float)
        n = max(1, int(math.ceil(np.linalg.norm(b - a) / step)))
        for k in range(1, n + 1):
            out.append(a + (b - a) * k / n)
    return np.array(out)


def lines_of(geom):
    if geom.is_empty:
        return []
    if isinstance(geom, LineString):
        return [geom]
    if isinstance(geom, MultiLineString):
        return list(geom.geoms)
    out = []
    for g in getattr(geom, "geoms", []):
        out += lines_of(g)
    return out


def merge_lines(geom):
    from shapely.ops import linemerge
    ls = lines_of(geom)
    if not ls:
        return []
    m = linemerge(ls)
    return lines_of(m)


class Mesh:
    def __init__(self, mid, role, kind, material, collision, **extra):
        self.id, self.role, self.kind, self.material, self.collision = mid, role, kind, material, collision
        self.P, self.T, self.extra = [], [], extra

    def v(self, x, y, z):
        self.P.append((float(x), float(y), float(z)))
        return len(self.P) - 1

    def tri(self, a, b, c):
        self.T.append((a, b, c))

    def quad(self, a, b, c, d):
        self.T.append((a, b, c))
        self.T.append((a, c, d))

    def to_json(self):
        P = np.array(self.P, float).reshape(-1, 3)
        return {"id": self.id, "role": self.role, "kind": self.kind, "material": self.material,
                "collision": self.collision, "status": "candidate", "approved": False,
                "positions": [round(float(v), 3) for v in P.ravel()],
                "indices": [int(i) for t in self.T for i in t], **self.extra}

    def area(self):
        P = np.array(self.P, float)
        if not self.T:
            return 0.0
        T = np.array(self.T)
        return float(np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1).sum() / 2)


def orient_up(mesh, first=0):
    P = np.array(mesh.P)
    for k in range(first, len(mesh.T)):
        a, b, c = mesh.T[k]
        n = np.cross(P[b] - P[a], P[c] - P[a])
        if n[1] < 0:
            mesh.T[k] = (a, c, b)


# ---------------------------------------------------------------- batimetria
def smooth(t):
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


def bed_y(d, prm):
    b = prm["bathy"]
    w = prm["water_y"]
    if d >= b["floor_dist_m"]:
        return b["floor_y_m"]
    if d <= b["mid_dist_m"]:
        depth = b["foot_depth_m"] + (b["mid_depth_m"] - b["foot_depth_m"]) * smooth(d / b["mid_dist_m"])
    else:
        floor_depth = w - b["floor_y_m"]
        depth = b["mid_depth_m"] + (floor_depth - b["mid_depth_m"]) * smooth(
            (d - b["mid_dist_m"]) / (b["floor_dist_m"] - b["mid_dist_m"]))
    return w - depth



def water_from_coastline(coast_lines, wp, prm):
    """Água = lado do mar da cadeia de coastline, fechada no piso externo.

    water-polygon.json (candidato existente) fecha a mesma coastline nos bounds
    da cidade (x=-460) e tem um anel inválido (autointerseção em (-460; 222,96) e
    um elemento aninhado no fim); aqui a cadeia é estendida até o piso externo.
    """
    from shapely.ops import linemerge, split
    chain = linemerge([l for _, l in coast_lines])
    if chain.geom_type != "LineString":
        raise SystemExit("coastline não encadeia numa linha só")
    c = list(chain.coords)
    fx0, fz0, fx1, fz1 = prm["floor_box"]
    # extensões retas até o piso externo, sem cruzar terra conhecida
    a, b = c[0], c[-1]
    ext_a = (a[0], fz0) if a[1] < 0 else (a[0], fz1)
    ext_b = (b[0], fz1) if b[1] > 0 else (b[0], fz0)
    line = LineString([ext_a] + c + [ext_b])
    parts = split(box(fx0, fz0, fx1, fz1), line)
    probe = Point(wp["ocean_spawn"]["x"], wp["ocean_spawn"]["z"])
    water = [g for g in parts.geoms if g.contains(probe)]
    if len(water) != 1:
        raise SystemExit("não achei o lado do mar")
    W = water[0]
    old = wp["polygons"][0]["outer"]
    nested = [i for i, v in enumerate(old) if v and isinstance(v[0], list)]
    flat = []
    for v in old:
        flat += v if (v and isinstance(v[0], list)) else [v]
    oldP = Polygon(flat)
    rep = {"fonte": "coastline OSM (cadeia " + " -> ".join(i for i, _ in coast_lines) + ") fechada no piso externo",
           "area_m2": round(W.area, 0),
           "water_polygon_json": {"valido": bool(oldP.is_valid),
                                  "nota": "anel do candidato existente fecha em x=-460 e se autointercepta em (-460; 222,96); não usado como fonte geométrica"},
           "vertices": len(W.exterior.coords)}
    return W, rep

# ---------------------------------------------------------------- principal
def build(root, prm=PARAMS):
    rep = {"status": "candidate", "approved": False, "parametros": prm}
    fnd = _ler_doc_objeto(os.path.join(root, FOUNDATION))
    wp = _ler_doc_objeto(os.path.join(root, WATER_POLY))
    rep["fontes"] = {k: {"arquivo": p, "sha256": sha(os.path.join(root, p))}
                     for k, p in (("coastline", FOUNDATION), ("agua", WATER_POLY), ("terreno_visual", GLB))}
    wy = prm["water_y"]

    # coastline runtime (fonte única)
    coast_lines = []
    for c in fnd["city"]["coastline"]:
        p = np.array(c["points"], float)
        p[:, 1] *= -1
        coast_lines.append((c["id"], LineString(p)))
    coast_all = unary_union([l for _, l in coast_lines])
    W, wrep = water_from_coastline(coast_lines, wp, prm)
    rep["agua"] = wrep

    # terreno visual (o que o jogador vê) e domínio do dado
    TP, TI = glb_terrain(os.path.join(root, GLB))
    tsamp = TriSampler(TP, TI)
    D = box(TP[:, 0].min(), TP[:, 2].min(), TP[:, 0].max(), TP[:, 2].max())
    rep["dominio_terreno"] = [round(v, 2) for v in D.bounds]

    # 1) mar dentro do domínio do terreno: o runtime remove o terreno aí
    S = W.intersection(D.buffer(2.0, join_style=2)).buffer(0)
    sv, st = triangulate(S)
    A, B, C = TP[TI[:, 0]], TP[TI[:, 1]], TP[TI[:, 2]]
    cen = (A + B + C) / 3
    area = np.linalg.norm(np.cross(B - A, C - A), axis=1) / 2
    from matplotlib.path import Path
    inS = np.zeros(len(TI), bool)
    for pg in (S.geoms if isinstance(S, MultiPolygon) else [S]):
        inS |= Path(np.array(pg.exterior.coords)).contains_points(cen[:, [0, 2]])
    rep["antes"] = {"terreno_sobre_o_mar_m2": round(float(area[inS].sum()), 0),
                    "terreno_sobre_o_mar_triangulos": int(inS.sum()),
                    "cota_media_sobre_o_mar_m": round(float(cen[inS, 1].mean()), 2) if inS.any() else None}
    sea_clip = {"triangles_xz": [round(float(v), 3) for v in sv.ravel()], "indices": st.ravel().tolist(),
                "area_m2": round(float(S.area), 1)}

    # 2) margem dentro do domínio: classificação pelo dado
    Din = D.buffer(-0.25, join_style=2)
    edge_geom = W.exterior.intersection(Din)
    edges = merge_lines(edge_geom)
    meshes, shore_polylines, segs = [], [], []
    wall = Mesh("cais-parede", "lateral_collision", "quay_wall", "cais_pedra", True)
    cap_report = []
    prm_b = prm["bathy"]
    foot_y = bed_y(0.0, prm)
    for ei, ln in enumerate(edges):
        pts = densify(np.array(ln.coords), prm["edge_step_m"])
        if len(pts) < 2:
            continue
        tops, kinds = [], []
        for k, (x, z) in enumerate(pts):
            a = pts[max(0, k - 1)]
            b = pts[min(len(pts) - 1, k + 1)]
            t = (b - a) / max(np.linalg.norm(b - a), 1e-9)
            n = np.array([t[1], -t[0]])
            if W.contains(Point(x + n[0] * 0.5, z + n[1] * 0.5)):
                n = -n                                  # n aponta para a terra
            y = tsamp.sample(x + n[0] * 0.05, z + n[1] * 0.05)
            y_in = tsamp.sample(x + n[0] * 3.0, z + n[1] * 3.0)
            tops.append(y)
            kinds.append(None if y is None else ("cais" if y - wy >= prm["cais_min_drop_m"] else
                                                 ("praia" if y_in is not None and (y_in - y) / 3.0 < 0.2 else "cais")))
        L = float(np.linalg.norm(np.diff(pts, axis=0), axis=1).sum())
        good = [i for i, y in enumerate(tops) if y is not None]
        n_cais = sum(1 for k in kinds if k == "cais")
        n_praia = sum(1 for k in kinds if k == "praia")
        segs.append({"id": f"margem-{ei}", "comprimento_m": round(L, 1), "amostras": len(pts),
                     "cais": n_cais, "praia": n_praia, "sem_terreno": len(pts) - len(good),
                     "cota_topo_m": [round(min(tops[i] for i in good), 2), round(max(tops[i] for i in good), 2)] if good else None})
        # parede de cais (praia: nenhum ponto hoje; o perfil de praia é gerado só se o dado disser)
        prev = None
        for k, (x, z) in enumerate(pts):
            if tops[k] is None or kinds[k] != "cais":
                prev = None
                continue
            bot = foot_y - prm["wall_below_bed_m"]
            it = wall.v(x, tops[k], z)
            ib = wall.v(x, bot, z)
            if prev is not None:
                wall.quad(prev[0], prev[1], ib, it)
            prev = (it, ib)
        shore_polylines.append([[round(float(x), 3), round(float(z), 3)] for x, z in pts])
    # paredes viradas para o mar
    P = np.array(wall.P)
    for k, (a, b, c) in enumerate(wall.T):
        n = np.cross(P[b] - P[a], P[c] - P[a])
        m = (P[a] + P[b] + P[c]) / 3
        if W.contains(Point(m[0] - n[0] * 0.5 / max(1e-9, math.hypot(n[0], n[2])), m[2] - n[2] * 0.5 / max(1e-9, math.hypot(n[0], n[2])))):
            wall.T[k] = (a, c, b)
    meshes.append(wall)

    # 2b) coastline fora do terreno exportado: barreira baixa declarada (sem chão do outro lado)
    lim = Mesh("limite-de-dado", "lateral_collision", "data_limit_wall", "cais_pedra", True,
               classification="SOURCE_LIMITATION",
               note="coastline fora do terreno exportado: sem chão do outro lado; barreira visível baixa, não terreno inventado")
    play = box(*PARAMS["floor_box"]).buffer(0)
    out_edges = merge_lines(coast_all.difference(D.buffer(0.5, join_style=2)).intersection(play.buffer(-12)))
    lim_len = 0.0
    for ln in out_edges:
        if coast_all.distance(Point(ln.interpolate(0.5, normalized=True).coords[0])) > 0.5:
            continue                                         # fechamento nos bounds, não costa
        pts = densify(np.array(ln.coords), 4.0)
        lim_len += float(np.linalg.norm(np.diff(pts, axis=0), axis=1).sum())
        prev = None
        for x, z in pts:
            it = lim.v(x, wy + prm["data_limit_top_above_water_m"], z)
            ib = lim.v(x, prm_b["floor_y_m"] - 0.5, z)
            if prev is not None:
                lim.quad(prev[0], prev[1], ib, it)
                lim.quad(prev[1], prev[0], it, ib)        # dupla face: barreira dos dois lados
            prev = (it, ib)
        shore_polylines.append([[round(float(x), 3), round(float(z), 3)] for x, z in pts])
    meshes.append(lim)
    rep["limite_de_dado_m"] = round(lim_len, 1)

    # 3) fundo candidato: malha fina perto do domínio + piso externo
    coast_runtime_in = unary_union([W.exterior.intersection(Din)] + [l for _, l in coast_lines])
    cell = prm["seabed_cell_m"]
    x0, z0, x1, z1 = prm["seabed_box"]
    nx, nz = int((x1 - x0) / cell) + 1, int((z1 - z0) / cell) + 1
    bed = Mesh("fundo-candidato", "seabed", "seabed", "fundo_areia", True,
               bathymetry={"medido": False, "modelo": "perfil por distância à coastline",
                           "fontes": ["contrato de volume R30A.8 [-16; 0,35] (piso)",
                                      "Porto de Salvador: berços de ~12 m citados publicamente (meio do perfil, ordem de grandeza)",
                                      "pé do cais de embarcações pequenas: suposição de jogo"],
                           "incerteza_m": prm_b["uncertainty_m"]})
    near = W.buffer(cell * 1.5)
    keep = np.zeros((nz, nx), bool)
    idx = -np.ones((nz, nx), int)
    from shapely import prepared
    pw = prepared.prep(near)
    dist_cache = {}
    for iz in range(nz):
        for ix in range(nx):
            x, z = x0 + ix * cell, z0 + iz * cell
            if pw.contains(Point(x, z)):
                keep[iz, ix] = True
    # distância à costa (todas as coastlines) por vértice
    seg = []
    for _, l in coast_lines:
        c = np.array(l.coords)
        seg += list(zip(c[:-1], c[1:]))
    sa = np.array([s[0] for s in seg])
    sb = np.array([s[1] for s in seg])

    def dist_to_coast(x, z):
        p = np.array([x, z])
        ab = sb - sa
        t = np.clip(((p - sa) * ab).sum(1) / np.maximum((ab * ab).sum(1), 1e-12), 0, 1)
        q = sa + ab * t[:, None]
        return float(np.sqrt(((q - p) ** 2).sum(1)).min())

    for iz in range(nz):
        for ix in range(nx):
            if not (keep[iz, ix] or (iz + 1 < nz and keep[iz + 1, ix]) or (ix + 1 < nx and keep[iz, ix + 1])
                    or (iz > 0 and keep[iz - 1, ix]) or (ix > 0 and keep[iz, ix - 1])):
                continue
            x, z = x0 + ix * cell, z0 + iz * cell
            idx[iz, ix] = bed.v(x, bed_y(dist_to_coast(x, z), prm), z)
    for iz in range(nz - 1):
        for ix in range(nx - 1):
            q = [idx[iz, ix], idx[iz, ix + 1], idx[iz + 1, ix + 1], idx[iz + 1, ix]]
            if min(q) < 0:
                continue
            if not (keep[iz, ix] or keep[iz, ix + 1] or keep[iz + 1, ix + 1] or keep[iz + 1, ix]):
                continue
            bed.quad(q[0], q[3], q[2], q[1])
    orient_up(bed)
    # piso externo: anel ao redor da malha fina, no piso do contrato (ninguém cai do mundo)
    fx0, fz0, fx1, fz1 = prm["floor_box"]
    fy = prm_b["floor_y_m"] - 0.05
    first = len(bed.T)
    ring = [(fx0, fz0, x0, z0, x1, z0, fx1, fz0), ]
    o = [bed.v(fx0, fy, fz0), bed.v(fx1, fy, fz0), bed.v(fx1, fy, fz1), bed.v(fx0, fy, fz1)]
    i = [bed.v(x0, fy, z0), bed.v(x1, fy, z0), bed.v(x1, fy, z1), bed.v(x0, fy, z1)]
    for k in range(4):
        bed.quad(o[k], o[(k + 1) % 4], i[(k + 1) % 4], i[k])
    orient_up(bed, first)
    meshes.append(bed)

    # 4) píeres B56: footprints OSM fechados -> deck na cota B46; lineares só referência
    piers, pier_polys, piles_all, pier_polys_gang = [], [], [], []
    deck_y = prm["pier_deck_y_m"]
    deck = Mesh("pier-decks", "walkable", "pier_deck", "pier_madeira", True,
                source="foundation_runtime.json city.waterfront (OSM man_made=pier) + cota B46")
    deck_side = Mesh("pier-decks-laterais", "visual", "pier_deck_side", "pier_madeira", False)
    piles = Mesh("pier-estacas", "lateral_collision", "pier_piles", "estaca_concreto", True)
    for wf in fnd["city"]["waterfront"]:
        oid = int(wf["id"].split(":")[1])
        p = np.array(wf["points"], float)
        p[:, 1] *= -1
        closed = len(p) >= 4 and np.allclose(p[0], p[-1])
        if oid in AXIS_PIERS or not closed:
            piers.append({"osm_id": oid, "kind": "eixo_sem_largura", "geometry": "referencia",
                          "classification": "NEEDS_REVIEW", "comprimento_m": round(float(LineString(p).length), 1),
                          "navegacao": "sem geometria; barco não colide (largura desconhecida, não inventada)"})
            continue
        fp = Polygon(p).buffer(0)
        over = fp.intersection(W).buffer(0)
        land_part = fp.difference(W).area
        pier_polys.append(over)
        piers.append({"osm_id": oid, "kind": "footprint", "area_m2": round(fp.area, 1),
                      "sobre_agua_m2": round(over.area, 1), "sobre_terra_m2": round(land_part, 1),
                      "deck_y_m": round(deck_y, 4), "deck_fonte": "B46 deck_z_candidate_m"})
        v2, t2 = triangulate(over)
        base = len(deck.P)
        for x, z in v2:
            deck.v(x, deck_y, z)
        for a, b, c in t2:
            deck.tri(base + a, base + b, base + c)
        orient_up(deck)
        # laterais e estacas só nas bordas sobre a água
        for pg in (over.geoms if isinstance(over, MultiPolygon) else [over]):
            ring_pts = densify(np.array(pg.exterior.coords), 1e9)
            for a, b in zip(ring_pts[:-1], ring_pts[1:]):
                mid = (a + b) / 2
                if not W.buffer(-0.05).contains(Point(mid)):
                    continue
                i0, i1 = deck_side.v(a[0], deck_y, a[1]), deck_side.v(b[0], deck_y, b[1])
                i2, i3 = deck_side.v(b[0], deck_y - prm["pier_deck_thick_m"], b[1]), deck_side.v(a[0], deck_y - prm["pier_deck_thick_m"], a[1])
                deck_side.quad(i0, i1, i2, i3)
                deck_side.quad(i1, i0, i3, i2)
            line = LineString(pg.exterior.coords)
            nst = max(2, int(line.length / prm["pile_spacing_m"]))
            for k in range(nst):
                q = line.interpolate(k * line.length / nst)
                qx, qz = q.x, q.y
                # estaca recuada 0,4 m para dentro do deck
                c = pg.centroid
                v = np.array([c.x - qx, c.y - qz])
                v = v / max(np.linalg.norm(v), 1e-9)
                qx, qz = qx + v[0] * 0.4, qz + v[1] * 0.4
                if not W.buffer(-0.3).contains(Point(qx, qz)) or not pg.contains(Point(qx, qz)):
                    continue
                h = prm["pile_size_m"] / 2
                top = deck_y - prm["pier_deck_thick_m"]
                bot = bed_y(dist_to_coast(qx, qz), prm) - 0.3
                cs = [(qx - h, qz - h), (qx + h, qz - h), (qx + h, qz + h), (qx - h, qz + h)]
                it = [piles.v(x, top, z) for x, z in cs]
                ib = [piles.v(x, bot, z) for x, z in cs]
                for m in range(4):
                    piles.quad(it[m], it[(m + 1) % 4], ib[(m + 1) % 4], ib[m])
                piles_all.append(box(qx - h, qz - h, qx + h, qz + h))
    # 4b) passarelas: trechos de footway OSM sobre a água fora dos decks (ex.: 1426173327,
    # píer do Cairu -> cais). Largura não medida: ADAPT_GAMEPLAY rotulada.
    gang = Mesh("passarelas", "walkable", "gangway_deck", "pier_madeira", True,
                classification="ADAPT_GAMEPLAY", width_m=prm["gangway_width_m"],
                note="eixo OSM (footway) real; largura de jogo, não medida")
    gang_info = []
    decks_u = unary_union(pier_polys) if pier_polys else Polygon()
    for pw in fnd["city"]["pedestrian"]:
        p = np.array(pw["points"], float)
        p[:, 1] *= -1
        ln = LineString(p)
        over = ln.intersection(W).difference(decks_u.buffer(0.3))
        for piece in lines_of(over):
            if piece.length < 0.5:
                continue
            a0, b0 = np.array(piece.coords[0]), np.array(piece.coords[-1])
            t = (b0 - a0) / max(np.linalg.norm(b0 - a0), 1e-9)
            # sobrepõe 0,6 m na terra/deck nas duas pontas (sem fresta)
            ext = LineString([a0 - t * 0.6] + [tuple(c) for c in piece.coords[1:-1]] + [b0 + t * 0.6])
            poly = ext.buffer(prm["gangway_width_m"] / 2, cap_style=2, join_style=2)
            v2, t2 = triangulate(poly)
            base = len(gang.P)
            for x, z in v2:
                gang.v(x, deck_y, z)
            for a, b, c in t2:
                gang.tri(base + a, base + b, base + c)
            orient_up(gang)
            pier_polys_gang.append(poly)
            gang_info.append({"osm_way": pw["id"], "comprimento_m": round(piece.length, 2),
                              "largura_m": prm["gangway_width_m"], "y_m": round(deck_y, 4)})
            line = LineString(piece.coords)
            for k in range(1, max(2, int(line.length / prm["pile_spacing_m"]))):
                q = line.interpolate(k * line.length / max(2, int(line.length / prm["pile_spacing_m"])))
                for side in (-1, 1):
                    nrm = np.array([t[1], -t[0]]) * side * (prm["gangway_width_m"] / 2 - 0.35)
                    qx, qz = q.x + nrm[0], q.y + nrm[1]
                    if not W.buffer(-0.3).contains(Point(qx, qz)):
                        continue
                    h = prm["pile_size_m"] / 2
                    top = deck_y - prm["pier_deck_thick_m"]
                    bot = bed_y(dist_to_coast(qx, qz), prm) - 0.3
                    cs = [(qx - h, qz - h), (qx + h, qz - h), (qx + h, qz + h), (qx - h, qz + h)]
                    it = [piles.v(x, top, z) for x, z in cs]
                    ib = [piles.v(x, bot, z) for x, z in cs]
                    for m in range(4):
                        piles.quad(it[m], it[(m + 1) % 4], ib[(m + 1) % 4], ib[m])
                    piles_all.append(box(qx - h, qz - h, qx + h, qz + h))
    meshes += [deck, deck_side, piles, gang]
    rep["passarelas"] = gang_info

    # degrau deck x terreno na ligação com o cais
    joins = []
    for pg in pier_polys_gang:
        for x, z in densify(np.array(pg.exterior.coords), 0.25):
            if not W.contains(Point(x, z)) and D.contains(Point(x, z)):
                y = tsamp.sample(x, z)
                if y is not None:
                    joins.append(abs(y - deck_y))
    rep["pier_juncao_degrau_max_m"] = round(max(joins), 4) if joins else None
    rep["pier_juncao_amostras"] = len(joins)

    # 5) saídas da água: rampa de cais candidata (ADAPT_GAMEPLAY), paralela à parede
    exits = Mesh("saidas-da-agua", "walkable", "quay_exit_ramp", "cais_pedra", True,
                 classification="ADAPT_GAMEPLAY",
                 note="sem escada/rampa no dado; sem saída o nadador fica preso no mar (cais de ~7 m)")
    exit_sides = Mesh("saidas-da-agua-laterais", "lateral_collision", "quay_exit_side", "cais_pedra", True)
    exit_polys, exit_info = [], []
    obstacles_struct = unary_union(pier_polys + pier_polys_gang + piles_all) if (pier_polys or piles_all) else Polygon()
    for ln in edges:
        pts = densify(np.array(ln.coords), 1.0)
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
        s = 30.0
        while s < cum[-1] - 30:
            k0 = int(np.searchsorted(cum, s))
            y_top = tsamp.sample(*pts[k0]) if k0 < len(pts) else None
            if y_top is None:
                s += 10
                continue
            y_bot = wy - prm["exit_bottom_below_water_m"]
            run = (y_top - y_bot) / prm["exit_grade"]
            land_len = 2.5
            k1 = int(np.searchsorted(cum, s + run + land_len))
            if k1 >= len(pts):
                break
            a, b = pts[k0], pts[k1]
            seg_line = LineString(pts[k0:k1 + 1])
            chord = LineString([a, b])
            if seg_line.hausdorff_distance(chord) > 0.6:
                s += 10
                continue
            t = (b - a) / np.linalg.norm(b - a)
            n = np.array([t[1], -t[0]])
            if not W.contains(Point(*(a + t * 3 + n * 1.5))):
                n = -n                                   # n aponta para o mar
            wdt = prm["exit_width_m"]
            gap = 0.02
            c0 = a + n * gap
            foot = [c0, c0 + t * (run + land_len), c0 + t * (run + land_len) + n * wdt, c0 + n * wdt]
            fpoly = Polygon(foot)
            if (not W.buffer(0.05).contains(fpoly) or fpoly.distance(obstacles_struct) < 6.0
                    or any(fpoly.distance(e) < prm["exit_spacing_m"] for e in exit_polys)):
                s += 10
                continue
            # superfície: rampa até s+run, patamar até o fim, tudo encostado na parede
            stn = np.linspace(0, run, int(run / 1.0) + 1).tolist() + [run + land_len]
            prev = None
            for d in stn:
                y = min(y_top, y_bot + d * prm["exit_grade"])
                p_in = c0 + t * d
                p_out = p_in + n * wdt
                i_in, i_out = exits.v(p_in[0], y, p_in[1]), exits.v(p_out[0], y, p_out[1])
                if prev is not None:
                    exits.quad(prev[0], prev[1], i_out, i_in)
                prev = (i_in, i_out)
            orient_up(exits)
            # laterais (lado do mar e testa inferior): bloco maciço até o fundo
            bot = foot_y - 0.3
            prev = None
            for d in stn:
                y = min(y_top, y_bot + d * prm["exit_grade"])
                p_out = c0 + t * d + n * wdt
                it, ib = exit_sides.v(p_out[0], y, p_out[1]), exit_sides.v(p_out[0], bot, p_out[1])
                if prev is not None:
                    exit_sides.quad(prev[0], prev[1], ib, it)
                    exit_sides.quad(prev[1], prev[0], it, ib)
                prev = (it, ib)
            # testa (início da rampa, submersa)
            i0 = exit_sides.v(c0[0], y_bot, c0[1]); i1 = exit_sides.v(*(c0 + n * wdt)[:1], y_bot, (c0 + n * wdt)[1])
            i2 = exit_sides.v((c0 + n * wdt)[0], bot, (c0 + n * wdt)[1]); i3 = exit_sides.v(c0[0], bot, c0[1])
            exit_sides.quad(i0, i1, i2, i3)
            exit_sides.quad(i1, i0, i3, i2)
            exit_polys.append(fpoly)
            exit_info.append({"inicio_xz": [round(float(c0[0]), 2), round(float(c0[1]), 2)],
                              "fim_xz": [round(float((c0 + t * (run + land_len))[0]), 2), round(float((c0 + t * (run + land_len))[1]), 2)],
                              "y_base_m": round(y_bot, 2), "y_topo_m": round(float(y_top), 3),
                              "rampa_m": round(run, 1), "inclinacao": prm["exit_grade"], "largura_m": wdt,
                              "direcao_mar": [round(float(n[0]), 4), round(float(n[1]), 4)],
                              "tangente": [round(float(t[0]), 4), round(float(t[1]), 4)]})
            shore_polylines.append([[round(float(x), 3), round(float(z), 3)] for x, z in np.array(fpoly.exterior.coords)])
            s += prm["exit_spacing_m"]
    meshes += [exits, exit_sides]
    for pg in pier_polys + pier_polys_gang:
        for g in (pg.geoms if isinstance(pg, MultiPolygon) else [pg]):
            shore_polylines.append([[round(float(x), 3), round(float(z), 3)] for x, z in np.array(g.exterior.coords)])

    # 6) espuma alinhada ao pé da parede (faixa visual fina no nível da água; token 'FOAM')
    foam = Mesh("espuma-pe-do-cais", "visual", "foam_strip", "FOAM", False,
                note="faixa de espuma no pé da parede de cais; consumida pelo controlador de espuma existente (token FOAM)")
    for ln in edges:
        pts = densify(np.array(ln.coords), 2.0)
        prev = None
        for k, (x, z) in enumerate(pts):
            a = pts[max(0, k - 1)]; b = pts[min(len(pts) - 1, k + 1)]
            t = (b - a) / max(np.linalg.norm(b - a), 1e-9)
            n = np.array([t[1], -t[0]])
            if not W.contains(Point(x + n[0] * 0.5, z + n[1] * 0.5)):
                n = -n
            i0 = foam.v(x + n[0] * 0.05, wy + 0.04, z + n[1] * 0.05)
            i1 = foam.v(x + n[0] * 2.4, wy + 0.04, z + n[1] * 2.4)
            if prev is not None:
                foam.quad(prev[0], prev[1], i1, i0)
            prev = (i0, i1)
    orient_up(foam)
    meshes.append(foam)

    # 7) navegação do barco: grade 1 m, obstáculos = terra (fora de W), estacas, decks, saídas
    nav = boat_route(W, pier_polys + pier_polys_gang, piles_all, exit_polys, wp, coast_all, prm, rep)

    doc = {"schema": "boas/coast-authored-v1", "status": "candidate", "approved": False,
           "coordinate_space": "runtime_xz_y_up_m", "water_level_m": wy,
           "fontes": rep["fontes"], "parametros": prm,
           "dominio_terreno": rep["dominio_terreno"],
           "sea_clip": sea_clip,
           "agua": {"fonte": rep["agua"]["fonte"], "nivel_m": wy,
                    "outer": [[round(float(x), 3), round(float(z), 3)] for x, z in list(W.exterior.coords)[:-1]]},
           "ocean_bounds_costa": {"minX": -1400.0, "maxX": 640.0, "minZ": -1580.0, "maxZ": 900.0,
                                  "nota": "oceano visual estendido até a coastline; terra opaca oculta o plano sob a cidade"},
           "segmentos_margem": segs, "pieres": piers, "saidas": exit_info,
           "meshes": [m.to_json() for m in meshes if m.T],
           "boat": nav}
    edge_doc = {"schema": "boas/shore-edge-v1", "approved": False, "candidate": True,
                "coordinate_space": "runtime_xz", "water_level_m": wy,
                "source": {"kind": "coast-authored", "file": OUT_DIR + "/setores/global.json",
                           "nota": "bordas reais: coastline no domínio do terreno (cais), limite de dado, píeres e saídas"},
                "polylines": shore_polylines}
    rep["depois"] = {"meshes": {m.id: {"triangulos": len(m.T), "vertices": len(m.P), "area_m2": round(m.area(), 0),
                                       "role": m.role, "colisao": m.collision} for m in meshes},
                     "triangulos_total": sum(len(m.T) for m in meshes),
                     "margem_cais_m": round(sum(s["comprimento_m"] for s in segs), 1),
                     "margem_praia_amostras": sum(s["praia"] for s in segs),
                     "saidas": len(exit_info)}
    rep["segmentos_margem"] = segs
    rep["pieres"] = piers
    rep["saidas"] = exit_info
    rep["boat"] = {k: v for k, v in nav.items() if k not in ("path", "obstaculos")}
    return doc, edge_doc, rep


# ---------------------------------------------------------------- barco
def boat_route(W, pier_polys, piles, exits, wp, coast_all, prm, rep):
    clear = prm["boat_beam_m"] / 2 + prm["boat_margin_m"]
    obst = unary_union([Polygon()] + [p.buffer(0) for p in pier_polys] + piles + exits)
    free = W.buffer(-clear).difference(obst.buffer(clear))
    spawn = wp["boat_spawn"]
    sx, sz = spawn["x"], spawn["z"]
    cell = prm["nav_cell_m"]
    gx0, gz0, gx1, gz1 = -760.0, -760.0, -120.0, 120.0
    nx, nz = int((gx1 - gx0) / cell), int((gz1 - gz0) / cell)
    import shapely
    xs = gx0 + (np.arange(nx) + 0.5) * cell
    zs = gz0 + (np.arange(nz) + 0.5) * cell
    XX, ZZ = np.meshgrid(xs, zs)
    ok = shapely.contains_xy(free, XX, ZZ)

    def cidx(x, z):
        return int((z - gz0) / cell), int((x - gx0) / cell)

    start = cidx(sx, sz)
    spawn_free = bool(ok[start])
    # mar aberto: célula livre mais perto do spawn com distância à costa >= open_sea_min_dist
    dmin = prm["open_sea_min_dist_m"]
    far = W.buffer(-dmin)
    okfar = shapely.contains_xy(far, XX, ZZ) & ok
    goal = None
    if okfar.any():
        iz, ix = np.nonzero(okfar)
        d = (xs[ix] - sx) ** 2 + (zs[iz] - sz) ** 2
        k = int(np.argmin(d))
        goal = (int(iz[k]), int(ix[k]))
    path = None
    if spawn_free and goal is not None:
        path = astar(ok, start, goal)
    def rings(g):
        out = []
        for pg in (getattr(g, "geoms", None) or [g]):
            if pg.is_empty or pg.geom_type != "Polygon":
                continue
            out.append([[round(float(x), 3), round(float(z), 3)] for x, z in list(pg.exterior.coords)[:-1]])
        return out
    obst_rings = []
    for g in list(pier_polys) + list(piles) + list(exits):
        obst_rings += rings(g)
    res = {"obstaculos": obst_rings, "casco": {"comprimento_m": prm["boat_length_m"], "boca_m": prm["boat_beam_m"]},
           "spawn": {"x": sx, "z": sz, "heading": spawn.get("heading", 0)}, "spawn_livre": spawn_free,
           "folga_m": clear, "celula_m": cell,
           "mar_aberto": None if goal is None else {"x": round(float(xs[goal[1]]), 2), "z": round(float(zs[goal[0]]), 2),
                                                    "dist_costa_min_m": dmin},
           "rota_encontrada": path is not None}
    if path:
        pts = [(float(xs[ix]), float(zs[iz])) for iz, ix in path]
        simp = LineString(pts).simplify(1.5)
        res["path"] = [[round(x, 2), round(z, 2)] for x, z in simp.coords]
        res["rota_m"] = round(simp.length, 1)
        res["folga_min_rota_m"] = round(float(min(
            (W.exterior.union(obst.boundary) if not obst.is_empty else W.exterior).distance(Point(p)) for p in pts)), 2)
    return res


def astar(ok, start, goal):
    nz, nx = ok.shape
    g = {start: 0.0}
    came = {}
    h = lambda a: math.hypot(a[0] - goal[0], a[1] - goal[1])  # noqa: E731
    pq = [(h(start), start)]
    nb = [(-1, 0, 1), (1, 0, 1), (0, -1, 1), (0, 1, 1), (-1, -1, 1.4142), (-1, 1, 1.4142), (1, -1, 1.4142), (1, 1, 1.4142)]
    seen = set()
    while pq:
        _, cur = heapq.heappop(pq)
        if cur == goal:
            out = [cur]
            while cur in came:
                cur = came[cur]
                out.append(cur)
            return out[::-1]
        if cur in seen:
            continue
        seen.add(cur)
        for dz, dx, c in nb:
            n = (cur[0] + dz, cur[1] + dx)
            if not (0 <= n[0] < nz and 0 <= n[1] < nx) or not ok[n]:
                continue
            ng = g[cur] + c
            if ng < g.get(n, 1e18):
                g[n] = ng
                came[n] = cur
                heapq.heappush(pq, (ng + h(n), n))
    return None



def split_sectors(doc, network_manifest):
    """Pacote por setores na mesma grade de 256 m da rede de ruas.

    Triângulo vai inteiro para o setor do seu centro (sem cortar): a união dos
    setores reproduz a malha exata, então não há trinca na fronteira. global.json
    leva o que é do mundo todo (água, recorte do mar, barco)."""
    # Manifesto ausente mantém a grade padrão declarada; manifesto
    # presente e quebrado reprova nomeado — cair no padrão em silêncio
    # gerava setores da costa numa grade diferente da das ruas, e
    # origin_xz duplicado/NaN ou sector_size_m 0 gerava grade absurda
    # sem erro (sonda 18/12).
    if os.path.isfile(network_manifest):
        man = _ler_doc_objeto(network_manifest)
        origem = man.get("origin_xz")
        size = man.get("sector_size_m")
        if (not isinstance(origem, list) or len(origem) != 2
                or any(isinstance(v, bool) or not isinstance(v, (int, float))
                       or not math.isfinite(v) for v in origem)
                or isinstance(size, bool)
                or not isinstance(size, (int, float))
                or not math.isfinite(size) or size <= 0):
            raise SystemExit(
                f"manifesto da rede com grade inválida: {network_manifest}")
        ox, oz = float(origem[0]), float(origem[1])
        size = float(size)
    else:
        ox, oz, size = -512.0, -768.0, 256.0
    files, rel, sect = {}, {"origem_xz": [ox, oz], "tamanho_m": size, "setores": []}, {}
    tri_total_in, tri_total_out = 0, 0
    for m in doc["meshes"]:
        P = np.array(m["positions"], float).reshape(-1, 3)
        T = np.array(m["indices"], int).reshape(-1, 3)
        tri_total_in += len(T)
        cen = P[T].mean(1)
        sx = np.floor((cen[:, 0] - ox) / size).astype(int)
        sz = np.floor((cen[:, 2] - oz) / size).astype(int)
        for key in sorted(set(zip(sx.tolist(), sz.tolist()))):
            sel = (sx == key[0]) & (sz == key[1])
            Ts = T[sel]
            used, inv = np.unique(Ts.ravel(), return_inverse=True)
            sm = {k: v for k, v in m.items() if k not in ("positions", "indices")}
            sm["positions"] = [round(float(v), 3) for v in P[used].ravel()]
            sm["indices"] = inv.astype(int).tolist()
            sect.setdefault(key, []).append(sm)
            tri_total_out += len(Ts)
    entries = []
    for (i, j), meshes in sorted(sect.items()):
        name = f"sector_{i}_{j}.json"
        bounds = [ox + i * size, oz + j * size, ox + (i + 1) * size, oz + (j + 1) * size]
        files[name] = {"schema": "boas/coast-sector-v1", "id": f"{i}_{j}", "status": "candidate", "approved": False,
                       "bounds_xz": bounds, "meshes": meshes}
        tri = sum(len(x["indices"]) // 3 for x in meshes)
        mats = len({x["material"] for x in meshes})
        # Metadados p/ streaming (onda 2 nº 9), mesmo formato do manifesto
        # das ruas: bounds/bytes/sha256 por setor. bytes/sha são da
        # serialização exata que main() escreve (separators compactos,
        # ensure_ascii=False, utf-8) — runtime confere fail-closed.
        serializado = json.dumps(files[name], ensure_ascii=False, allow_nan=False,
                                 separators=(",", ":")).encode("utf-8")
        entries.append({"id": f"{i}_{j}", "file": name, "triangulos": tri, "materiais": mats,
                        "draw_calls_mesclado": mats, "meshes": len(meshes),
                        "bounds_xz": bounds, "bytes": len(serializado),
                        "sha256": hashlib.sha256(serializado).hexdigest()})
    glob = {k: v for k, v in doc.items() if k != "meshes"}
    glob["schema_global"] = "boas/coast-global-v1"
    glob["origin_xz"] = [ox, oz]
    glob["sector_size_m"] = size
    glob["setores"] = entries
    files["global.json"] = glob
    rel["setores"] = entries
    rel["resumo"] = {"setores": len(entries), "triangulos_entrada": tri_total_in, "triangulos_saida": tri_total_out,
                     "sem_trinca": tri_total_in == tri_total_out,
                     "triangulos_max_setor": max(e["triangulos"] for e in entries),
                     "draw_calls_total_mesclado": sum(e["draw_calls_mesclado"] for e in entries),
                     "draw_calls_sem_mesclar": sum(e["meshes"] for e in entries)}
    return {"arquivos": files, "relatorio": rel}

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", default=".")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--strict-deps", action="store_true",
                    help="reprova se mapbox_earcut estiver ausente "
                         "(sem a flag, avisa alto e a triangulação "
                         "reprova nomeando a dependência)")
    a = ap.parse_args(argv)
    if earcut is None:
        msg = ("AVISO: mapbox_earcut ausente — sem triangulação a costa "
               "não gera; instalar tools/requirements-pipeline.txt")
        if a.strict_deps:
            raise SystemExit(msg + " (--strict-deps)")
        print(msg, file=sys.stderr)
    doc, edge, rep = build(a.root)
    print(json.dumps({k: rep.get(k) for k in ("antes", "depois", "agua", "passarelas",
                                          "pier_juncao_degrau_max_m", "limite_de_dado_m", "boat")}, indent=1, ensure_ascii=False))
    sectors = split_sectors(doc, os.path.join(a.root, "prototypes/threejs-water-lab/public/data/authored-streets/network/manifest.json"))
    rep["setores"] = sectors["relatorio"]
    print(json.dumps(sectors["relatorio"]["resumo"], ensure_ascii=False))
    if a.write:
        sdir = os.path.join(a.root, OUT_DIR, "setores")
        os.makedirs(sdir, exist_ok=True)
        for name, obj in sectors["arquivos"].items():
            with open(os.path.join(sdir, name), "w", encoding="utf-8") as f:
                json.dump(obj, f, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        for path, obj in ((OUT_EDGE, edge), (REPORT, rep)):
            full = os.path.join(a.root, path)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "w", encoding="utf-8") as f:
                json.dump(obj, f, ensure_ascii=False, allow_nan=False, separators=(",", ":") if path != REPORT else (", ", ": "),
                          indent=None if path != REPORT else 1)
        print("escrito:", sdir, OUT_EDGE, REPORT)


if __name__ == "__main__":
    sys.exit(main())
