import copy, os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                "..", "tools", "runtime"))
import costurar_32_3 as c

def grafo_sintetico():
    # comp A: FROM + vizinho; comp B: TO + 2 vizinhos (3 nos).
    # Gap no-no de 5,09 m em XZ, mesmo Y (como o candidato medido).
    nodes = [
        {"id": c.FROM_NODE, "position": [0.0, 10.0, 0.0], "kind": "footway"},
        {"id": "osm:a2", "position": [-20.0, 10.0, 0.0], "kind": "footway"},
        {"id": c.TO_NODE, "position": [5.09, 10.0, 0.0], "kind": "footway"},
        {"id": "osm:b2", "position": [25.09, 10.0, 0.0], "kind": "footway"},
        {"id": "osm:b3", "position": [45.09, 10.0, 0.0], "kind": "footway"},
    ]
    edges = [
        {"id": "way-a-seg-0", "from": c.FROM_NODE, "to": "osm:a2",
         "kind": "footway", "access": "candidate", "cost_m": 20.0},
        {"id": "way-b-seg-0", "from": c.TO_NODE, "to": "osm:b2",
         "kind": "footway", "access": "candidate", "cost_m": 20.0},
        {"id": "way-b-seg-1", "from": "osm:b2", "to": "osm:b3",
         "kind": "footway", "access": "candidate", "cost_m": 20.0},
    ]
    return {"schema": "boas/pedestrian-runtime-v1", "coordinate_space": "X,Z,-Y",
            "approved": False, "nodes": nodes, "edges": edges, "spawns": []}

def chao(y=10.0):
    return [((-2, y, -2), (8, y, -2), (8, y, 2)),
            ((-2, y, -2), (8, y, 2), (-2, y, 2))]

class TestCostura(unittest.TestCase):
    def test_componentes_sinteticos(self):
        comp, sizes, _ = c.components(grafo_sintetico())
        self.assertEqual(sorted(sizes, reverse=True), [3, 2])
        self.assertNotEqual(comp[c.FROM_NODE], comp[c.TO_NODE])

    def test_gate_suporte_ok(self):
        audit = c.audit_gap([0, 10, 0], [5.09, 10, 0],
                            {"road": chao(), "terrain": chao(9.0)}, [])
        self.assertEqual(audit["samples_supported"], audit["samples_total"])
        self.assertEqual(audit["support_by_role"], {"road": audit["samples_total"]})
        self.assertAlmostEqual(audit["max_abs_dy_m"], 0.0)
        self.assertAlmostEqual(audit["gap_m"], 5.09)

    def test_gate_sem_suporte_reprova(self):
        audit = c.audit_gap([0, 10, 0], [5.09, 10, 0], {"road": []}, [])
        self.assertEqual(audit["samples_supported"], 0)

    def test_gate_parede_dy_reprova(self):
        audit = c.audit_gap([0, 10, 0], [5.09, 10, 0], {"terrain": chao(12.0)}, [])
        self.assertGreater(audit["max_abs_dy_m"], c.MAX_DY_M)

    def test_gate_footprint_obstrui(self):
        fp = [{"id": "way:1", "polygon": [[1, -1], [3, -1], [3, 1], [1, 1]]}]
        audit = c.audit_gap([0, 10, 0], [5.09, 10, 0], {"road": chao()}, fp)
        self.assertTrue(audit["footprint_obstructions"])

    def test_costura_funde_sem_no_novo_e_idempotente(self):
        g = grafo_sintetico()
        audit = c.audit_gap([0, 10, 0], [5.09, 10, 0], {"road": chao()}, [])
        patched, info = c.stitch_graph(g, audit)
        self.assertFalse(info["idempotent"])
        comp, sizes, _ = c.components(patched)
        self.assertEqual(sizes, [5])  # 2+3, nenhum no juncao
        self.assertEqual(len(patched["nodes"]), len(g["nodes"]))
        self.assertEqual(len(patched["edges"]), len(g["edges"]) + 1)
        stitch = [e for e in patched["edges"] if e["id"] == c.STITCH_ID]
        self.assertEqual(len(stitch), 1)
        self.assertEqual((stitch[0]["from"], stitch[0]["to"]),
                         (c.FROM_NODE, c.TO_NODE))
        self.assertFalse(stitch[0]["approved"])
        self.assertIsNone(stitch[0]["width_m"])
        # nos nao movidos/fundidos; original intacto
        pos = {n["id"]: n["position"] for n in patched["nodes"]}
        self.assertEqual(pos[c.FROM_NODE], [0.0, 10.0, 0.0])
        self.assertEqual(pos[c.TO_NODE], [5.09, 10.0, 0.0])
        self.assertNotIn(c.STITCH_ID, [e["id"] for e in g["edges"]])
        again, info2 = c.stitch_graph(patched, audit)
        self.assertTrue(info2["idempotent"])
        self.assertEqual(len(again["edges"]), len(patched["edges"]))

    def test_rota_so_depois(self):
        g = grafo_sintetico()
        audit = c.audit_gap([0, 10, 0], [5.09, 10, 0], {"road": chao()}, [])
        patched, _ = c.stitch_graph(g, audit)
        proof = c.route_proof(g, patched)
        self.assertIsNone(proof["rota_antes_m"])
        self.assertIsNotNone(proof["rota_depois_m"])
        self.assertTrue(proof["usa_costura"])

    def test_so_buildings_obstrui(self):
        doc = {"city": {
            "buildings": [{"id": "way:9", "points": [[0, 0], [1, 0], [1, 1]]},
                          {"id": "sem-poly"}],
            "coastline": [{"id": "way:609043797:0",
                           "points": [[-9, -9], [9, -9], [9, 9]],
                           "tags": {"natural": "coastline"}}],
            "pedestrian": [{"id": "way:1:0",
                            "points": [[0, 0], [1, 0], [1, 1]],
                            "tags": {"highway": "footway"}}]}}
        fps = c.building_footprints(doc)
        self.assertEqual([f["id"] for f in fps], ["way:9"])
        ctx = c.context_polygons(doc)
        self.assertEqual([e["id"] for e in ctx["coastline"]], ["way:609043797:0"])
        self.assertEqual([e["id"] for e in ctx["pedestrian"]], ["way:1:0"])

    def test_glb_triangles_near(self):
        import json as _json, struct, tempfile, os as _os
        pos = [(-2, 10, -2), (8, 10, -2), (8, 10, 2), (-2, 10, 2)]
        binary = b"".join(struct.pack("<3f", *p) for p in pos)
        binary += struct.pack("<6H", 0, 1, 2, 0, 2, 3)
        doc = {"asset": {"version": "2.0"}, "scene": 0,
               "scenes": [{"nodes": [0]}],
               "nodes": [{"name": "cais-teste", "mesh": 0,
                          "translation": [0, 0, 0]}],
               "meshes": [{"primitives": [{"attributes": {"POSITION": 0},
                                           "indices": 1}]}],
               "accessors": [
                   {"bufferView": 0, "componentType": 5126, "count": 4,
                    "type": "VEC3", "min": [-2, 10, -2], "max": [8, 10, 2]},
                   {"bufferView": 1, "componentType": 5123, "count": 6,
                    "type": "SCALAR"}],
               "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 48},
                               {"buffer": 0, "byteOffset": 48, "byteLength": 12}],
               "buffers": [{"byteLength": len(binary)}]}
        raw = _json.dumps(doc).encode()
        raw += b" " * (-len(raw) % 4)
        glb = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(raw) + 8 + len(binary))
        glb += struct.pack("<II", len(raw), 0x4E4F534A) + raw
        glb += struct.pack("<II", len(binary), 0x004E4942) + binary
        with tempfile.NamedTemporaryFile(suffix=".glb", delete=False) as f:
            f.write(glb); path = f.name
        try:
            tris = c.glb_triangles_near(path, 2.45, 0, 8)
            self.assertEqual(list(tris), ["cais-teste"])
            self.assertEqual(len(tris["cais-teste"]), 2)
            self.assertAlmostEqual(
                c.support_y(tris["cais-teste"], 2.45, 0), 10.0)
            self.assertEqual(c.glb_triangles_near(path, 500, 500, 8), {})
        finally:
            _os.unlink(path)

if __name__ == "__main__":
    unittest.main()
