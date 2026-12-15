#!/usr/bin/env python3
"""Rampa de orla procedural (candidata) para a borda baixa do terreno do MVP.

O terreno exportado termina num corte reto (ver audit_terrain_coast.py): sem linha de
costa real nos dados. Este gerador fecha a borda de COTA BAIXA (y < COAST_Y_MAX) com uma
rampa de praia que desce da cota da borda até a água e segue um pouco abaixo dela. Não
inventa terra acima da cota existente: só desce. A borda de cota alta (corte da exportação)
não é tocada. O resultado é visual, sem colisão, e fica declarado 'candidate' até haver a
linha de costa real (Blender/OSM).

    python3 tools/world/build_shore_skirt.py --root . [--write]

Saída: prototypes/threejs-water-lab/public/data/shore-skirt.json (com --write) e
docs/reports/terrain/shore_skirt_report.json.
"""
import argparse, collections, json, os
import numpy as np

SURFACES = "prototypes/threejs-water-lab/public/data/official_surfaces.json"
OUT = "prototypes/threejs-water-lab/public/data/shore-skirt.json"
REPORT = "docs/reports/terrain/shore_skirt_report.json"
PARAMS = {"coast_y_max": 10.0, "agua_y": 0.35, "declive_praia": 0.12, "fundo_y": -3.0,
          "trecho_fundo_m": 18.0, "max_rampa_m": 80.0}


def load(root):
    with open(os.path.join(root, SURFACES)) as f:
        s = json.load(f)
    m = next(m for m in s["meshes"] if m.get("role") == "terrain")
    P = np.array(m["positions"], float).reshape(-1, 3)
    P[:, 2] *= -1
    return P, np.array(m["indices"], int).reshape(-1, 3)


def build(P, I, prm=PARAMS):
    key = np.round(P / 0.01).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    W = P[first]
    J = inv[I]
    cnt = collections.Counter()
    owner = {}
    for t, tri in enumerate(J):
        for k in range(3):
            a, b = int(tri[k]), int(tri[(k + 1) % 3])
            e = (min(a, b), max(a, b))
            cnt[e] += 1
            owner[e] = (t, int(tri[(k + 2) % 3]))
    edges = [e for e, c in cnt.items() if c == 1 and max(W[e[0], 1], W[e[1], 1]) < prm["coast_y_max"]
             and min(W[e[0], 1], W[e[1], 1]) < prm["coast_y_max"]]
    nrm = collections.defaultdict(lambda: np.zeros(2))
    for e in edges:
        a, b = W[e[0]], W[e[1]]
        d = np.array([b[0] - a[0], b[2] - a[2]])
        L = np.linalg.norm(d)
        if L < 1e-9:
            continue
        n = np.array([d[1], -d[0]]) / L
        c = W[owner[e][1]]
        if np.dot(n, np.array([c[0] - a[0], c[2] - a[2]])) > 0:
            n = -n                                     # aponta para fora do terreno
        for v in e:
            nrm[v] += n * L
    verts, vid = [], {}
    def ring(v):
        if v in vid:
            return vid[v]
        p = W[v]
        n = nrm[v]
        n = n / max(np.linalg.norm(n), 1e-9)
        h = max(p[1] - prm["agua_y"], 0.0)
        r1 = min(h / prm["declive_praia"], prm["max_rampa_m"])
        y1 = p[1] - r1 * prm["declive_praia"]
        y1 = max(y1, prm["agua_y"]) if h <= prm["max_rampa_m"] * prm["declive_praia"] else y1
        pts = [p, np.array([p[0] + n[0] * r1, y1, p[2] + n[2 - 1] * r1]),
               np.array([p[0] + n[0] * (r1 + prm["trecho_fundo_m"]), prm["fundo_y"], p[2] + n[1] * (r1 + prm["trecho_fundo_m"])])]
        pts[1][2] = p[2] + n[1] * r1
        base = len(verts)
        verts.extend(pts)
        vid[v] = base
        return base
    tris = []
    for a, b in edges:
        ra, rb = ring(a), ring(b)
        for s in (0, 1):
            q = [ra + s, rb + s, rb + s + 1, ra + s + 1]
            tris += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]
    V = np.array(verts)
    T = np.array(tris, int)
    # orienta a normal para cima (+y)
    A, B, C = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    flip = np.cross(B - A, C - A)[:, 1] < 0
    T[flip] = T[flip][:, [0, 2, 1]]
    comp = float(sum(np.linalg.norm(W[a] - W[b]) for a, b in edges))
    return V, T, comp, len(edges)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", default=".")
    ap.add_argument("--write", action="store_true")
    a = ap.parse_args(argv)
    P, I = load(a.root)
    V, T, comp, ne = build(P, I)
    A, B, C = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    area = np.linalg.norm(np.cross(B - A, C - A), axis=1) / 2
    rep = {"status": "candidate", "origem": "procedural; sem linha de costa real",
           "parametros": PARAMS, "arestas_de_orla": ne, "comprimento_m": round(comp, 0),
           "vertices": int(len(V)), "triangulos": int(len(T)), "area_m2": round(float(area.sum()), 0),
           "y_min": round(float(V[:, 1].min()), 2), "y_max": round(float(V[:, 1].max()), 2),
           "triangulos_degenerados": int((area < 1e-6).sum())}
    print(json.dumps(rep, indent=1))
    if a.write:
        os.makedirs(os.path.join(a.root, os.path.dirname(REPORT)), exist_ok=True)
        with open(os.path.join(a.root, REPORT), "w") as f:
            json.dump(rep, f, indent=1)
        with open(os.path.join(a.root, OUT), "w") as f:
            json.dump({"status": "candidate", "positions": [round(float(x), 3) for x in V.ravel()],
                       "indices": T.ravel().tolist()}, f)


if __name__ == "__main__":
    main()
