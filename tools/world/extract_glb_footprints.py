#!/usr/bin/env python3
"""Footprints candidatos dos prédios OSM a partir da GLB de runtime.

Lê a GLB (biblioteca padrão), aplica a hierarquia de transforms e, para
cada nó cujo nome começa com `OSM |` ou `OSM relação |` (sanitizado ou
não), projeta os vértices no plano XZ e grava o fecho convexo.

Honestidade: fecho convexo SUPERESTIMA prédios côncavos (L, pátio).
Serve para auditar folga calçada × fachada e limitar largura de calçada,
nunca como footprint real. `status=hull_candidate`, `approved=false`.
A GLB já está em espaço de runtime (X, Y altura, Z = -Y Blender).

Uso:
    python tools/world/extract_glb_footprints.py --root . \
      --glb prototypes/threejs-water-lab/public/assets/city/salvador_lacerda_mvp_r30a11_full.glb \
      --output world/areas/mvp-centro-lacerda/authored-streets/footprints-glb-candidate.json
"""
import argparse
import hashlib
import json
import math
import os
import re
import struct
import sys

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/world
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

NAME_RE = re.compile(r"^OSM( relação)?[ _]\|")
COMP = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2), 5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}


def mat_mul(a, b):
    return [sum(a[r + 4 * k] * b[k + 4 * c] for k in range(4)) for c in range(4) for r in range(4)]


def node_matrix(n):
    if "matrix" in n:
        return list(n["matrix"])
    t = n.get("translation", [0, 0, 0]); r = n.get("rotation", [0, 0, 0, 1]); s = n.get("scale", [1, 1, 1])
    x, y, z, w = r
    R = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
         2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
         2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
         0, 0, 0, 1]
    S = [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1]
    T = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1]
    return mat_mul(T, mat_mul(R, S))


def hull(points):
    pts = sorted(set(points))
    if len(pts) < 3:
        return pts
    def cr(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cr(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cr(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    return lo[:-1] + up[:-1]


def read_glb(path):
    data = open(path, "rb").read()
    if data[:4] != b"glTF":
        raise SystemExit("não é GLB (ponteiro LFS?): " + path)
    cl, _ = struct.unpack("<II", data[12:20])
    try:
        # Parser estrito SSOT: "nodes" duplicado fazia a última lista
        # vencer no json.loads cru e translação NaN saía literal no
        # footprint candidato, JSON que o runtime rejeita (sonda 18/12).
        j = carregar_json_estrito(data[20:20 + cl])
    except ValueError as exc:
        raise SystemExit(f"entrada inválida {path}: {exc}") from exc
    if not isinstance(j, dict):
        raise SystemExit(f"entrada inválida {path}: raiz do GLB não é objeto")
    off = 20 + cl
    bl, _ = struct.unpack("<II", data[off:off + 8])
    return j, data[off + 8:off + 8 + bl]


def positions(j, binbuf, mesh_idx):
    out = []
    for prim in j["meshes"][mesh_idx]["primitives"]:
        acc = j["accessors"][prim["attributes"]["POSITION"]]
        bv = j["bufferViews"][acc["bufferView"]]
        fmt, size = COMP[acc["componentType"]]
        stride = bv.get("byteStride", 3 * size)
        base = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        for i in range(acc["count"]):
            out.append(struct.unpack_from("<3" + fmt, binbuf, base + i * stride))
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--glb", required=True)
    ap.add_argument("--output", required=True)
    a = ap.parse_args(argv)
    gp = os.path.join(a.root, a.glb)
    j, binbuf = read_glb(gp)
    nodes = j["nodes"]
    parent = {}
    for i, n in enumerate(nodes):
        for c in n.get("children", []):
            parent[c] = i
    world = {}

    def wm(i):
        if i not in world:
            m = node_matrix(nodes[i])
            world[i] = mat_mul(wm(parent[i]), m) if i in parent else m
        return world[i]

    def subtree_meshes(i):
        out = []
        st = [i]
        while st:
            k = st.pop()
            if "mesh" in nodes[k]:
                out.append(k)
            st.extend(nodes[k].get("children", []))
        return out
    fps = []
    for i, n in enumerate(nodes):
        name = n.get("name", "")
        if not NAME_RE.match(name):
            continue
        pts = []
        ymin = math.inf
        for k in subtree_meshes(i):
            M = wm(k)
            for (x, y, z) in positions(j, binbuf, nodes[k]["mesh"]):
                X = M[0] * x + M[4] * y + M[8] * z + M[12]
                Y = M[1] * x + M[5] * y + M[9] * z + M[13]
                Z = M[2] * x + M[6] * y + M[10] * z + M[14]
                if not (math.isfinite(X) and math.isfinite(Y)
                        and math.isfinite(Z)):
                    # Vértice binário NaN/Infinity (ou transform que
                    # transborda) não pode virar ring/área não-finita
                    # no artefato candidato.
                    raise SystemExit(
                        f"entrada inválida {gp}: coordenada não-finita "
                        f"no footprint {name!r}")
                pts.append((round(X, 3), round(Z, 3)))
                ymin = min(ymin, Y)
        ring = hull(pts)
        if len(ring) < 3:
            continue
        area = abs(sum(ring[k][0] * ring[(k + 1) % len(ring)][1] - ring[(k + 1) % len(ring)][0] * ring[k][1]
                       for k in range(len(ring)))) / 2
        if not (math.isfinite(area) and math.isfinite(ymin)):
            raise SystemExit(
                f"entrada inválida {gp}: área/y_min não-finito "
                f"no footprint {name!r}")
        if area < 4.0:
            continue        # mobiliário/objetos pequenos, não prédio
        fps.append({"id": name, "ring": [list(p) for p in ring], "y_min": round(ymin, 3),
                    "area_m2": round(area, 1), "status": "hull_candidate"})
    fps.sort(key=lambda f: f["id"])
    sha = hashlib.sha256(open(gp, "rb").read()).hexdigest()
    doc = {"schema": "boas/footprints-candidate-v1", "approved": False, "status": "hull_candidate",
           "coordinate_space": "runtime X, Z (= -Y Blender)", "source": {"path": a.glb, "sha256": sha},
           "method": "fecho convexo XZ dos vértices de nós OSM (superestima prédios côncavos)",
           "count": len(fps), "footprints": fps}
    texto = json.dumps(doc, ensure_ascii=False, sort_keys=True,
                       separators=(",", ":"), allow_nan=False) + "\n"
    op = os.path.join(a.root, a.output)
    os.makedirs(os.path.dirname(op), exist_ok=True)
    with open(op, "w", encoding="utf-8", newline="\n") as f:
        f.write(texto)
    print("footprints", len(fps), "->", a.output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
