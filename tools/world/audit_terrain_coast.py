#!/usr/bin/env python3
"""Auditoria do terreno, da orla e da água do MVP (só leitura, determinística).

Mede, a partir dos dados que o jogo carrega:
  1. terreno de colisão (official_surfaces.json, malha 'terrain proxy'):
     área por classe de declive e lascas;
  2. perímetro aberto do terreno (arestas usadas por um só triângulo): quanto é
     orla (cota baixa) e quanto é corte da exportação em cota alta;
  3. água do GLB ('BAÍA DE TODOS-OS-SANTOS | superfície e recorte costeiro') contra
     a borda costeira do terreno: a orla fecha ou há vão?
  4. (opcional, --network) o terreno visual do GLB que a rede autoral apaga pela
     planta: distribuição da diferença de cota para a cobertura autoral.

Não escreve no jogo. Relatório: docs/reports/terrain/terrain_coast_audit.json e
o mapa terrain_coast_map.png (só com Pillow).

    python3 tools/world/audit_terrain_coast.py --root .
    python3 tools/world/audit_terrain_coast.py --root . --network artifacts/authored-streets/mvp-network.json

Dependências pinadas em tools/requirements-pipeline.txt. Sem scipy
(cKDTree) a auditoria declara a degradação no relatório (seções
água/orla/cobertura não medidas) e avisa em stderr; com --strict-deps
reprova antes de medir. Nunca degradar em silêncio.
"""
import argparse
import collections
import json
import os
import struct
import sys

import numpy as np

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/world
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

SURFACES = "prototypes/threejs-water-lab/public/data/official_surfaces.json"
GLB = "prototypes/threejs-water-lab/public/assets/city/salvador_lacerda_mvp_r30a11_full.glb"
OUT_DIR = "docs/reports/terrain"
COAST_Y_MAX = 10.0          # borda abaixo disso é orla (a cidade baixa fica em ~7 m)


def _ler_doc_objeto(path):
    # json.load cru aceitava chave duplicada (a última vence: "meshes"
    # duplicado trocava a malha auditada em silêncio) e NaN (saía
    # literal no relatório, JSON que o runtime rejeita); raiz lista
    # lançava TypeError opaco (sonda 18/12). Parser estrito SSOT.
    try:
        with open(path, encoding="utf-8") as f:
            doc = carregar_json_estrito(f.read())
    except ValueError as exc:
        raise SystemExit(f"entrada inválida {path}: {exc}") from exc
    if not isinstance(doc, dict):
        raise SystemExit(f"entrada inválida {path}: raiz não é objeto")
    return doc


def _malha(doc, role, path):
    meshes = doc.get("meshes")
    if not isinstance(meshes, list) or not all(
            isinstance(m, dict) for m in meshes):
        raise SystemExit(f"entrada inválida {path}: meshes não é lista de objetos")
    for m in meshes:
        if m.get("role") == role:
            return m
    raise SystemExit(f"entrada inválida {path}: sem malha role={role!r}")


def read_glb(path):
    with open(path, "rb") as f:
        f.read(12)
        ln, _ = struct.unpack("<II", f.read(8))
        try:
            j = carregar_json_estrito(f.read(ln))
        except ValueError as exc:
            raise SystemExit(f"entrada inválida {path}: {exc}") from exc
        ln2, _ = struct.unpack("<II", f.read(8))
        blob = f.read(ln2)
    if not isinstance(j, dict):
        raise SystemExit(f"entrada inválida {path}: raiz do GLB não é objeto")
    return j, blob


def accessor(j, blob, i):
    a = j["accessors"][i]
    bv = j["bufferViews"][a["bufferView"]]
    off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    nc = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
    dt = {5126: "<f4", 5123: "<u2", 5125: "<u4"}[a["componentType"]]
    return np.frombuffer(blob, dt, a["count"] * nc, off).reshape(-1, nc)


def glb_nodes(j, blob, contains):
    """Posições (com a translação do nó) e índices das malhas cujo nó contém o texto."""
    out = []
    for n in j["nodes"]:
        if contains in n.get("name", ""):
            for p in j["meshes"][n["mesh"]]["primitives"]:
                pos = accessor(j, blob, p["attributes"]["POSITION"]).astype(float) + np.array(n.get("translation", [0, 0, 0]))
                idx = accessor(j, blob, p["indices"]).reshape(-1, 3).astype(int) if "indices" in p else None
                out.append((n["name"], pos, idx))
    return out


def tri_stats(P, I):
    A, B, C = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    n = np.cross(B - A, C - A)
    L = np.linalg.norm(n, axis=1)
    area = L / 2
    slope = np.degrees(np.arccos(np.clip(np.abs(n[:, 1]) / np.maximum(L, 1e-12), 0, 1)))
    e = np.stack([np.linalg.norm(B - A, axis=1), np.linalg.norm(C - B, axis=1), np.linalg.norm(A - C, axis=1)], 1)
    h = 2 * area / np.maximum(e.max(1), 1e-9)
    return area, slope, h


def boundary_edges(P, I, tol=0.01):
    key = np.round(P / tol).astype(np.int64)
    _, inv = np.unique(key, axis=0, return_inverse=True)
    J = inv[I]
    W = np.zeros((inv.max() + 1, 3))
    W[inv] = P
    E = np.sort(np.stack([J[:, [0, 1]], J[:, [1, 2]], J[:, [2, 0]]]).reshape(-1, 2), axis=1)
    cnt = collections.Counter(map(tuple, E))
    bd = [e for e, c in cnt.items() if c == 1]
    segs = np.array([(W[a], W[b]) for a, b in bd]) if bd else np.zeros((0, 2, 3))
    return segs


def water_shoreline(P, I, step=1.0):
    E = np.sort(np.stack([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]]).reshape(-1, 2), axis=1)
    cnt = collections.Counter(map(tuple, E))
    bd = [e for e, c in cnt.items() if c == 1]
    pts = []
    for a, b in bd:
        p, q = P[a][[0, 2]], P[b][[0, 2]]
        n = max(1, int(np.linalg.norm(q - p) / step))
        for k in range(n + 1):
            pts.append(p + (q - p) * k / n)
    return np.array(pts), bd


def point_in_mesh_xz(P, I, x, z):
    res = np.zeros(len(x), bool)
    A, B, C = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    for k in range(len(I)):
        a, b, c = A[k], B[k], C[k]
        d = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])
        if abs(d) < 1e-9:
            continue
        w0 = ((b[0] - x) * (c[2] - z) - (b[2] - z) * (c[0] - x)) / d
        w1 = ((c[0] - x) * (a[2] - z) - (c[2] - z) * (a[0] - x)) / d
        res |= (w0 >= 0) & (w1 >= 0) & (1 - w0 - w1 >= 0)
    return res


def audit_cover_dz(j, blob, network_path):
    """Diferença de cota (terreno visual - cobertura autoral) onde a planta coincide."""
    from scipy.spatial import cKDTree  # noqa: F401  (confere dependência)
    nodes = glb_nodes(j, blob, "MVP | terreno corrigido")
    P, I = nodes[0][1], nodes[0][2]
    d = _ler_doc_objeto(network_path)
    g = _malha(d, "ground", network_path)
    Q = np.array(g["positions"], float).reshape(-1, 3)
    J = np.array(g["indices"], int).reshape(-1, 3)
    cs = 2.0
    A, B, C = Q[J[:, 0]], Q[J[:, 1]], Q[J[:, 2]]
    x0 = np.floor(np.minimum.reduce([A[:, 0], B[:, 0], C[:, 0]]) / cs).astype(int)
    x1 = np.floor(np.maximum.reduce([A[:, 0], B[:, 0], C[:, 0]]) / cs).astype(int)
    z0 = np.floor(np.minimum.reduce([A[:, 2], B[:, 2], C[:, 2]]) / cs).astype(int)
    z1 = np.floor(np.maximum.reduce([A[:, 2], B[:, 2], C[:, 2]]) / cs).astype(int)
    cells = collections.defaultdict(list)
    for k in range(len(J)):
        for gx in range(x0[k], x1[k] + 1):
            for gz in range(z0[k], z1[k] + 1):
                cells[(gx, gz)].append(k)
    area, slope, _ = tri_stats(P, I)
    cen = (P[I[:, 0]] + P[I[:, 1]] + P[I[:, 2]]) / 3
    gxs, gzs = np.floor(cen[:, 0] / cs).astype(int), np.floor(cen[:, 2] / cs).astype(int)
    rows = []
    for t in range(len(I)):
        for k in cells.get((gxs[t], gzs[t]), ()):
            a, b, c = A[k], B[k], C[k]
            dd = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])
            if abs(dd) < 1e-10:
                continue
            x, z = cen[t, 0], cen[t, 2]
            w0 = ((b[0] - x) * (c[2] - z) - (b[2] - z) * (c[0] - x)) / dd
            w1 = ((c[0] - x) * (a[2] - z) - (c[2] - z) * (a[0] - x)) / dd
            if w0 >= 0 and w1 >= 0 and 1 - w0 - w1 >= 0:
                rows.append((area[t], slope[t], cen[t, 1] - (w0 * a[1] + w1 * b[1] + (1 - w0 - w1) * c[1])))
    R = np.array(rows)
    bins = [(-1e9, -5, "< -5 m"), (-5, -2, "-5..-2 m"), (-2, -0.5, "-2..-0,5 m"), (-0.5, 0.5, "+-0,5 m"),
            (0.5, 2, "0,5..2 m"), (2, 5, "2..5 m"), (5, 15, "5..15 m"), (15, 1e9, "> 15 m")]
    out = []
    for lo, hi, nm in bins:
        s = (R[:, 2] >= lo) & (R[:, 2] < hi)
        out.append({"faixa_dz": nm, "area_m2": round(float(R[s, 0].sum()), 0),
                    "declive_medio_graus": round(float(R[s, 1].mean()), 1) if s.any() else None})
    return {"terreno_visual_sob_cobertura_m2": round(float(R[:, 0].sum()), 0), "por_diferenca_de_cota": out}


def make_map(path, water_P, water_I, bd_water, coast_mid):
    from PIL import Image, ImageDraw
    x0, x1, z0, z1 = -700, 600, -700, 300
    s = 0.75
    im = Image.new("RGB", (int((x1 - x0) * s), int((z1 - z0) * s)), (250, 250, 250))
    d = ImageDraw.Draw(im)
    px = lambda x, z: ((x - x0) * s, (z - z0) * s)  # noqa: E731
    for t in water_I:
        d.polygon([px(water_P[k][0], water_P[k][2]) for k in t], fill=(205, 226, 240))
    for a, b in bd_water:
        d.line([px(water_P[a][0], water_P[a][2]), px(water_P[b][0], water_P[b][2])], fill=(20, 90, 200), width=3)
    for x, _, z in coast_mid:
        X, Y = px(x, z)
        d.ellipse([X - 3, Y - 3, X + 3, Y + 3], fill=(210, 40, 40))
    d.text((8, 8), "azul: contorno da agua (y 0,35)  |  vermelho: borda costeira do terreno (y < 10)", fill=(0, 0, 0))
    im.save(path)


def _scipy_disponivel():
    try:
        from scipy.spatial import cKDTree  # noqa: F401
        return True
    except ImportError:
        return False


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", default=".")
    ap.add_argument("--network", default=None, help="mvp-network.json (análise de cobertura x cota; lenta)")
    ap.add_argument("--strict-deps", action="store_true",
                    help="reprova se scipy estiver ausente (sem a flag, "
                         "declara a degradação no relatório)")
    a = ap.parse_args(argv)
    scipy_ok = _scipy_disponivel()
    if not scipy_ok:
        msg = ("AVISO: scipy ausente — seções água/orla/cobertura não "
               "medidas; instalar tools/requirements-pipeline.txt")
        if a.strict_deps:
            raise SystemExit(msg + " (--strict-deps)")
        print(msg, file=sys.stderr)
    root = a.root
    surfaces_path = os.path.join(root, SURFACES)
    surf = _ler_doc_objeto(surfaces_path)
    m0 = _malha(surf, "terrain", surfaces_path)
    P = np.array(m0["positions"], float).reshape(-1, 3)
    P[:, 2] *= -1                                    # official_surfaces declara z = +Y Blender; runtime usa -Y
    I = np.array(m0["indices"], int).reshape(-1, 3)
    area, slope, h = tri_stats(P, I)
    rep = {"fonte": SURFACES, "malha": m0["name"], "triangulos": int(len(I)), "area_m2": round(float(area.sum()), 0),
           "bbox_min": [round(float(v), 1) for v in P.min(0)], "bbox_max": [round(float(v), 1) for v in P.max(0)]}
    rep["declive"] = [{"faixa_graus": "%d-%d" % (lo, hi), "area_m2": round(float(area[(slope >= lo) & (slope < hi)].sum()), 0)}
                      for lo, hi in ((0, 15), (15, 30), (30, 45), (45, 60), (60, 75), (75, 91))]
    rep["lascas"] = {"altura_menor_5cm": int((h < 0.05).sum()), "altura_menor_2cm": int((h < 0.02).sum())}
    rep["cota_minima_m"] = round(float(P[:, 1].min()), 2)
    if not scipy_ok:
        rep["degradacao"] = ("scipy/cKDTree ausente: agua, orla_x_agua, "
                             "orla_x_cais, mapa e cobertura_autoral_x_cota "
                             "não medidos nesta execução")

    segs = boundary_edges(P, I)
    mid = (segs[:, 0] + segs[:, 1]) / 2
    ln = np.linalg.norm(segs[:, 0] - segs[:, 1], axis=1)
    coast = mid[:, 1] < COAST_Y_MAX
    rep["perimetro_aberto"] = {"comprimento_m": round(float(ln.sum()), 0),
                               "orla_cota_baixa_m": round(float(ln[coast].sum()), 0),
                               "corte_da_exportacao_cota_alta_m": round(float(ln[~coast].sum()), 0),
                               # terreno todo em cota alta não tem orla:
                               # min/max de vazio crashava a auditoria
                               "cota_orla_m": ([round(float(mid[coast, 1].min()), 1),
                                                round(float(mid[coast, 1].max()), 1)]
                                               if coast.any() else None)}

    j, blob = read_glb(os.path.join(root, GLB))
    water = glb_nodes(j, blob, "BAÍA DE TODOS-OS-SANTOS")
    cais = glb_nodes(j, blob, "CAIS | contenção")
    if water and coast.any() and scipy_ok:
        from scipy.spatial import cKDTree
        wP, wI = water[0][1], water[0][2]
        shore, bdw = water_shoreline(wP, wI)
        d, _ = cKDTree(shore).query(mid[coast][:, [0, 2]])
        L = ln[coast]
        dentro = point_in_mesh_xz(wP, wI, mid[coast][:, 0], mid[coast][:, 2])
        rep["agua"] = {"cota_m": round(float(wP[:, 1].mean()), 2), "area_m2": round(float(sum(
            tri_stats(wP, wI)[0])), 0),
            "desnivel_orla_ate_agua_m": round(float(mid[coast, 1].mean() - wP[:, 1].mean()), 1)}
        rep["orla_x_agua"] = {
            "orla_dentro_do_poligono_da_agua_m": round(float(L[dentro].sum()), 0),
            "distancia_ao_contorno_da_agua": [
                {"faixa_m": "%g-%g" % (lo, hi if hi < 1e8 else float("inf")), "orla_m": round(float(L[(d >= lo) & (d < hi)].sum()), 0)}
                for lo, hi in ((0, 5), (5, 20), (20, 60), (60, 200), (200, 1e9))]}
        if cais:
            cp = cais[0][1]
            dc, _ = cKDTree(cp[:, [0, 2]]).query(mid[coast][:, [0, 2]])
            rep["orla_x_cais"] = {"orla_a_ate_10m_do_muro_do_cais_m": round(float(L[dc <= 10].sum()), 0),
                                  "muro_do_cais_bbox": [[round(float(v), 0) for v in cp.min(0)], [round(float(v), 0) for v in cp.max(0)]]}
        os.makedirs(os.path.join(root, OUT_DIR), exist_ok=True)
        try:
            make_map(os.path.join(root, OUT_DIR, "terrain_coast_map.png"), wP, wI, bdw, mid[coast])
        except ImportError:
            rep["mapa"] = "Pillow ausente: mapa não gerado"
    if a.network and scipy_ok:
        rep["cobertura_autoral_x_cota"] = audit_cover_dz(j, blob, os.path.join(root, a.network))
    elif a.network:
        rep["cobertura_autoral_x_cota"] = "não medida: scipy ausente (degradação declarada)"
    rep["leitura"] = [
        "orla: o terreno exportado termina num corte reto da exportação, não na linha de costa; a água do GLB tem contorno próprio",
        "faces de escarpa (declive alto) existem no terreno visual do GLB; o recorte sob a rede só deve apagar terreno na mesma superfície",
    ]
    # Serializa antes de escrever: valor não-finito computado reprova
    # nomeado sem gravar relatório parcial nem NaN/Infinity literal.
    try:
        texto = json.dumps(rep, ensure_ascii=False, indent=1,
                           allow_nan=False) + "\n"
    except ValueError as exc:
        raise SystemExit(f"relatório inválido: {exc}") from exc
    os.makedirs(os.path.join(root, OUT_DIR), exist_ok=True)
    out = os.path.join(root, OUT_DIR, "terrain_coast_audit.json")
    with open(out, "w", encoding="utf-8") as f:
        f.write(texto)
    print(texto, end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
