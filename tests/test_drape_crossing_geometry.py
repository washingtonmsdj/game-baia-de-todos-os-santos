#!/usr/bin/env python3
"""Drape zebra/rampas: suporte medido, vereditos honestos, sem aprovar."""
import copy
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..",
                                "tools", "runtime"))
from drape_crossing_geometry import drape  # noqa: E402


def quad_mesh(role, x0, x1, z0, z1, y):
    return {"role": role,
            "positions": [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1],
            "indices": [0, 1, 2, 0, 2, 3]}


def surfaces():
    # pista z 0..10 em y=0; calçadas z<0 e z>10 em y=0,15
    return [quad_mesh("road", -5, 5, 0, 10, 0.0),
            quad_mesh("walkable", -5, 5, -4, 0, 0.15),
            quad_mesh("walkable", -5, 5, 10, 14, 0.15),
            quad_mesh("terrain", -5, 5, -4, 14, -0.5)]


def doc():
    return {"schema": "boas/crossing-geometry-v1", "approved": False,
            "crossings": [{"id": "c1", "requirements": {}, "approved": False}],
            "meshes": [
                {"id": "zebra:c1:0", "role": "zebra", "crossing": "c1",
                 "quad": [[-0.2, 9.9, 0.25], [0.2, 9.9, 0.25],
                          [0.2, 9.9, 9.75], [-0.2, 9.9, 9.75]],
                 "paint_offset_m": 0.02, "support": "pending",
                 "drape_required": True, "approved": False},
                {"id": "curb-ramp:c1:from", "role": "curb-ramp",
                 "crossing": "c1", "end": "from", "run_m": 1.8,
                 "quad": [[-0.85, 0.0, 0.2], [0.85, 0.0, 0.2],
                          [0.85, 0.15, -1.6], [-0.85, 0.15, -1.6]],
                 "support": "pending", "drape_required": True,
                 "approved": False},
                {"id": "curb-ramp:c1:to", "role": "curb-ramp",
                 "crossing": "c1", "end": "to", "run_m": 1.8,
                 "quad": [[-0.85, 0.0, 9.8], [0.85, 0.0, 9.8],
                          [0.85, 0.15, 11.6], [-0.85, 0.15, 11.6]],
                 "support": "pending", "drape_required": True,
                 "approved": False}],
            "stats": {}}


class DrapeTest(unittest.TestCase):
    def test_zebra_drapa_na_pista_com_offset(self):
        d, erros = drape(doc(), surfaces(), "surf", "in")
        self.assertEqual(erros, [])
        z = d["meshes"][0]
        self.assertEqual(z["support"], "draped_candidate")
        self.assertFalse(z["drape_required"])
        self.assertFalse(z["approved"])
        self.assertTrue(all(abs(p[1] - 0.02) < 1e-9
                            for p in z["grid"]["positions"]))
        self.assertEqual(z["drape"]["support_roles"], {"road": z["drape"]["samples"]})
        self.assertGreater(z["drape"]["max_delta_m"], 9.0)  # Y original longe

    def test_rampa_mede_rise_e_slope_reais(self):
        d, _ = drape(doc(), surfaces())
        for r in d["meshes"][1:]:
            self.assertEqual(r["support"], "draped_candidate")
            self.assertAlmostEqual(r["drape"]["rise_m"], 0.15, places=3)
            self.assertAlmostEqual(r["drape"]["slope_real"], 0.15 / 1.8,
                                   places=6)
            self.assertEqual(r["drape"]["curb_status"],
                             "measured_on_surfaces")
        self.assertEqual(d["crossings"][0]["requirements"]["suporte"],
                         "draped_candidate")
        self.assertFalse(d["approved"])

    def test_sem_suporte_nao_inventa(self):
        d0 = doc()
        d0["meshes"][0]["quad"] = [[100, 0, 100], [101, 0, 100],
                                   [101, 0, 110], [100, 0, 110]]
        d, _ = drape(d0, surfaces())
        self.assertEqual(d["meshes"][0]["support"], "unsupported")
        self.assertTrue(d["meshes"][0]["drape_required"])

    def test_sem_meio_fio_e_slope_alto_sao_veredito(self):
        flat = [quad_mesh("road", -5, 5, 0, 10, 0.0),
                quad_mesh("walkable", -5, 5, -4, 0, 0.0),
                quad_mesh("walkable", -5, 5, 10, 14, 0.30)]
        d, _ = drape(doc(), flat)
        self.assertEqual(d["meshes"][1]["support"], "curb_not_found")
        self.assertEqual(d["meshes"][2]["support"], "slope_exceeds_1_12")
        self.assertAlmostEqual(d["meshes"][2]["drape"]["required_run_m"],
                               3.6, places=3)

    def test_borda_alta_na_pista_reprova(self):
        d0 = doc()
        # rampa 'to' curta demais: borda alta ainda sobre a pista
        d0["meshes"][2]["quad"] = [[-0.85, 0, 8.0], [0.85, 0, 8.0],
                                   [0.85, 0.15, 9.8], [-0.85, 0.15, 9.8]]
        d, _ = drape(d0, surfaces())
        self.assertEqual(d["meshes"][2]["support"], "high_edge_on_road")

    def test_idempotente_e_fail_closed(self):
        d1, _ = drape(doc(), surfaces(), "s", "a")
        d2, _ = drape(copy.deepcopy(d1), surfaces(), "s", "b")
        for m1, m2 in zip(d1["meshes"], d2["meshes"]):
            self.assertEqual(m1["grid"], m2["grid"])
            self.assertEqual(m1["support"], m2["support"])
        bad, erros = drape({"schema": "x"}, surfaces())
        self.assertIsNone(bad)
        self.assertTrue(erros)
        bad, erros = drape(doc(), [])
        self.assertIsNone(bad)


    def test_entrada_json_estrito(self):
        import drape_crossing_geometry as dg
        for txt in (b'{"approved":true,"approved":false}',
                    b'{"x":NaN}', b'{"x":1e999}', b'[]'):
            with self.assertRaises(ValueError):
                dg._ler_doc_objeto(txt, "geometria")
        self.assertEqual(dg._ler_doc_objeto(b'{"a":1}', "geo"), {"a": 1})

if __name__ == "__main__":
    unittest.main()
