#!/usr/bin/env python3
"""Teste sintético do gerador da borda do cais. Rodar: python test_shore_edge.py"""
import math
import os
import sys

_here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _here)
sys.path.insert(0, os.path.join(_here, "..", "tools", "runtime"))
from shore_edge import build_shore_edge, distance_to_polylines, main  # noqa: E402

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

# Índice inválido não inventa margem: negativo embrulhava p/ o fim da
# tabela (-2 virava o vértice 2 e gerava contorno), bool virava 1,
# float lançava TypeError e indices: [] virava triangle soup.
parede = [[-275, -2, 260], [-275, 7.25, 260],
          [-275, 7.25, 350], [-275, -2, 350]]
for nome, idx in (("negativo", [0, 1, -2]),
                  ("bool", [0, True, 2]),
                  ("float", [0, 1.0, 2]),
                  ("vazio declarado", []),
                  ("ilegível", "012")):
    doc_idx = {"surfaces": [{"role": "terrain", "positions": parede,
                             "indices": idx}]}
    out_idx, _ = build_shore_edge(doc_idx)
    ok(f"índice {nome} -> None sem inventar margem", out_idx is None)
# Caminho válido intacto: faces aninhadas e índices inteiros geram.
doc_faces = {"surfaces": [{"role": "terrain", "positions": parede,
                           "indices": [[0, 1, 2], [0, 2, 3]]}]}
out_faces, stats_faces = build_shore_edge(doc_faces)
ok("faces aninhadas válidas geram contorno",
   out_faces is not None and stats_faces["total_length_m"] == 90.0)

# Role casa por token, não substring: 'roadside_building'/'notterrain'
# contêm 'road'/'terrain' mas não são chão; compostos e nome longo são.
for role in ("roadside_building", "notterrain", "building_collision"):
    doc_role = {"surfaces": [{"role": role, "positions": parede,
                              "indices": [0, 1, 2, 0, 2, 3]}]}
    out_role, _ = build_shore_edge(doc_role)
    ok(f"role {role} -> None sem inventar margem", out_role is None)
for role in ("road_driveable", "curb_top", "ground-cell",
             "CAIS | contenção"):
    doc_role = {"surfaces": [{"role": role, "positions": parede,
                              "indices": [0, 1, 2, 0, 2, 3]}]}
    out_role, stats_role = build_shore_edge(doc_role)
    ok(f"role {role} segue gerando contorno",
       out_role is not None and stats_role["total_length_m"] == 90.0)

# Parâmetro não-finito/bool não gera candidato: water_level NaN saía no
# JSON e simplify_tol_m NaN colapsava a polilinha nos extremos.
doc_ok = {"surfaces": [{"role": "terrain", "positions": parede,
                        "indices": [0, 1, 2, 0, 2, 3]}]}
for nome, kw in (("water_level nan", {"water_level": float("nan")}),
                 ("water_level inf", {"water_level": float("inf")}),
                 ("water_level bool", {"water_level": True}),
                 ("simplify_tol_m nan", {"simplify_tol_m": float("nan")}),
                 ("contour_y nan", {"contour_y": float("nan")}),
                 ("min_line_m inf", {"min_line_m": float("inf")}),
                 ("max_x nan", {"max_x": float("nan")})):
    out_kw, stats_kw = build_shore_edge(doc_ok, **kw)
    ok(f"{nome} -> None nomeado",
       out_kw is None and "parâmetro inválido" in stats_kw["reason"])
out_kw, _ = build_shore_edge(doc_ok, water_level=0, max_x=-240)
ok("parâmetro inteiro válido segue gerando", out_kw is not None)

# CLI lê a fonte pelo parser estrito SSOT: chave duplicada fazia a
# última vencer ("surfaces":[] depois superfícies gerava a candidata)
# e NaN em coordenada caía no "sem contorno" genérico.
import contextlib  # noqa: E402
import io  # noqa: E402
import json  # noqa: E402
import tempfile  # noqa: E402

surf = json.dumps(doc_ok)
for nome, texto in (
        ("surfaces duplicada",
         '{"surfaces":[],"surfaces":'
         + json.dumps(doc_ok["surfaces"]) + "}"),
        ("source duplicada", '{"source":"falso","source":"real",'
         + surf[1:]),
        ("coordenada NaN", surf.replace("-275", "NaN", 1)),
        ("coordenada overflow", surf.replace("-275", "1e999", 1))):
    with tempfile.TemporaryDirectory() as tmp:
        entrada = os.path.join(tmp, "surfaces.json")
        saida = os.path.join(tmp, "shore-edge.json")
        with open(entrada, "w", encoding="utf-8") as f:
            f.write(texto)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = main(["--surfaces", entrada, "--out", saida])
        ok(f"CLI {nome} -> rc 1 nomeado, nada escrito",
           rc == 1 and not os.path.exists(saida)
           and "entrada inválida" in buf.getvalue())
with tempfile.TemporaryDirectory() as tmp:
    entrada = os.path.join(tmp, "surfaces.json")
    saida = os.path.join(tmp, "shore-edge.json")
    with open(entrada, "w", encoding="utf-8") as f:
        f.write(surf)
    with contextlib.redirect_stdout(io.StringIO()):
        rc = main(["--surfaces", entrada, "--out", saida])
    ok("CLI fonte sã segue gerando candidata approved=false",
       rc == 0 and os.path.exists(saida)
       and json.load(open(saida, encoding="utf-8"))["approved"] is False)

print(f"\n{passed}/{passed} verdes")
