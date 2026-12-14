#!/usr/bin/env python3
"""Teste sintético do gerador da borda do cais. Rodar: python test_shore_edge.py"""
import math
import os
import sys

_here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _here)
sys.path.insert(0, os.path.join(_here, "..", "tools", "runtime"))
from shore_edge import build_shore_edge, distance_to_polylines  # noqa: E402

passed = 0


def ok(name, cond):
    global passed
    assert cond, name
    passed += 1
    print(f"ok {passed} - {name}")


def quad(pos, idx, a, b, c, d):
    base = len(pos)
    pos += [a, b, c, d]
    idx += [base, base + 1, base + 2, base, base + 2, base + 3]


# Cais sintético: deck y=7.25 em x>=-275, parede de contenção vertical
# em x=-275 descendo a y=-2 (cruza a água 0.35), fundo y=-2 p/ oeste.
pos, idx = [], []
for z0 in range(260, 350, 10):
    z1 = z0 + 10
    quad(pos, idx, [-275, -2, z0], [-275, 7.25, z0],
         [-275, 7.25, z1], [-275, -2, z1])          # parede
    quad(pos, idx, [-275, 7.25, z0], [-200, 7.25, z0],
         [-200, 7.25, z1], [-275, 7.25, z1])        # deck
    quad(pos, idx, [-400, -2, z0], [-275, -2, z0],
         [-275, -2, z1], [-400, -2, z1])            # fundo
doc = {"surfaces": [
    {"role": "terrain", "positions": pos, "indices": idx},
    # Prédio encostando na água NÃO vira margem:
    {"role": "building", "positions": [[-300, -2, 0], [-300, 20, 0],
                                       [-300, 20, 50], [-300, -2, 50]],
     "indices": [0, 1, 2, 0, 2, 3]},
]}

out, stats = build_shore_edge(doc, source={"kind": "synthetic"})
ok("contorno gerado da parede do cais", out is not None)
ok("schema/aprovado honesto", out["schema"] == "boas/shore-edge-v1"
   and out["approved"] is False)
ok("uma polilinha longa encadeada", stats["polylines"] == 1
   and stats["total_length_m"] > 85)
xs = [p[0] for line in out["polylines"] for p in line]
ok("contorno na parede x=-275, sem o prédio x=-300",
   all(abs(x + 275) < 0.01 for x in xs))
d_pier = distance_to_polylines(out["polylines"], -267.43, 303.8)
ok("píer a ~7,6 m da borda (audível)", abs(d_pier - 7.57) < 0.05)
d_spawn = distance_to_polylines(out["polylines"], -16.28, 84.76)
ok("spawn longe da borda", d_spawn > 200)

# Fail-closed: sem geometria de chão / sem cruzamento do contorno.
out2, _ = build_shore_edge({"surfaces": []})
ok("sem superfícies -> None", out2 is None)
flat = {"surfaces": [{"role": "terrain",
                      "positions": [[0, 50, 0], [10, 50, 0], [10, 50, 10]],
                      "indices": [0, 1, 2]}]}
out3, _ = build_shore_edge(flat)
ok("terreno alto sem cruzar a água -> None", out3 is None)

# Soup + flat positions também leem.
soup = {"surfaces": [{"role": "cais",
                      "positions": [-275, -2, 260, -275, 7.25, 260, -275, 7.25, 350,
                                    -275, -2, 260, -275, 7.25, 350, -275, -2, 350]}]}
out4, stats4 = build_shore_edge(soup)
ok("triangle soup flat gera contorno", out4 is not None
   and math.isclose(stats4["total_length_m"], 90, abs_tol=0.1))

# Legado official_surfaces: z=Blender.Y -> runtime z=-Y_blender.
legacy = {"coordinates": "x=Blender.X,y=Blender.Z,z=Blender.Y; meters",
          "meshes": [{"name": "CAIS | contenção", "role": "terrain",
                      "positions": [-275, -2, -260, -275, 7.25, -260,
                                    -275, 7.25, -350, -275, -2, -260,
                                    -275, 7.25, -350, -275, -2, -350],
                      "indices": [0, 1, 2, 3, 4, 5]}]}
out5, _ = build_shore_edge(legacy)
ok("legado official converte z=-Y_blender", out5 is not None
   and abs(distance_to_polylines(out5["polylines"], -267.43, 303.8)
           - 7.57) < 0.05)

# Filtro roles/max_x: borda sul do recorte não vira margem falsa.
out6, _ = build_shore_edge(doc, roles={"terrain"}, max_x=-240)
ok("roles+max_x mantém só a borda oeste", out6 is not None
   and all(p[0] <= -240 for line in out6["polylines"] for p in line))
out7, _ = build_shore_edge(doc, roles={"road"})
ok("role sem contorno -> None", out7 is None)

print(f"\n{passed}/{passed} verdes")
