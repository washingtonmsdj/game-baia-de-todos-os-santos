import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'tools', 'runtime'))
from audit_sidewalk_support import audit

def quad(role, x0, z0, x1, z1, y=10.0):
    return {"role": role,
            "positions": [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1],
            "indices": [0, 1, 2, 0, 2, 3]}

REDE = {"nodes": [
    {"id": "ok", "kind": "corner", "position": [5, 10.1, 5]},
    {"id": "z-errado", "kind": "corner", "position": [5, 11.0, 5]},
    {"id": "rua", "kind": "corner", "position": [25, 10.0, 5]},
    {"id": "vazio", "kind": "corner", "position": [50, 10.0, 50]},
    {"id": "estreito", "kind": "corner", "position": [5, 10.0, 9.8]},
], "edges": [{"id": "e1", "from": "ok", "to": "rua", "kind": "sidewalk"}],
    "stops": []}
SURF = [quad("walkable", 0, 0, 10, 10), quad("road", 20, 0, 30, 10, 9.9),
        quad("building", 45, 45, 55, 55, 30.0)]

class TestSuporte(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.r = audit(REDE, SURF)
        cls.v = {n["id"]: n for n in cls.r["nodes"]}

    def test_ok_com_largura(self):
        self.assertEqual(self.v["ok"]["verdict"], "ok")
        self.assertGreaterEqual(self.v["ok"]["free_width_m"], 0.9)
        self.assertAlmostEqual(self.v["ok"]["delta_z"], 0.1, places=3)

    def test_z_errado_e_drape_nao_sem_suporte(self):
        self.assertEqual(self.v["z-errado"]["verdict"], "drape_fixable")

    def test_rua_nao_e_suporte_de_calcada(self):
        self.assertEqual(self.v["rua"]["verdict"], "on_road")

    def test_vazio_e_predio_nao_contam(self):
        self.assertEqual(self.v["vazio"]["verdict"], "unsupported")
        self.assertGreater(self.v["vazio"]["nearest_support_m"], 5)

    def test_borda_estreita_reprova_largura(self):
        self.assertEqual(self.v["estreito"]["verdict"], "narrow")

    def test_aresta_cruzando_vazio_acusa(self):
        self.assertEqual(self.r["edges_with_unsupported_samples"], 1)
        self.assertFalse(self.r["promotable"])

    def test_terrain_sob_a_pista_nao_e_calcada(self):
        # slice B30: terrain cobre tambem sob a via; road no mesmo nivel vence
        rede = {"nodes": [{"id": "n", "kind": "corner", "position": [25, 10.0, 5]}],
                "edges": [], "stops": []}
        surf = [quad("terrain", 0, 0, 40, 10, 9.95),
                quad("road", 20, 0, 30, 10, 10.0)]
        r = audit(rede, surf)
        self.assertEqual(r["nodes"][0]["verdict"], "on_road")
        self.assertFalse(r["promotable"])

if __name__ == "__main__":
    unittest.main()

class TestTravessiaDeclarada(unittest.TestCase):
    def _rede(self, bx=25):
        return {"nodes": [
            {"id": "a", "kind": "corner", "position": [5, 10.1, 5]},
            {"id": "b", "kind": "corner", "position": [bx, 10.1, 5]}],
            "edges": [{"id": "sw-9", "from": "a", "to": "b",
                       "kind": "crossing", "crossing_id": "x1"}],
            "stops": []}
    SURF2 = [quad("walkable", 0, 0, 10, 10), quad("road", 10, 0, 20, 10, 9.9),
             quad("walkable", 20, 0, 30, 10)]

    def test_crossing_sobre_pista_nao_reprova_com_endpoints_ok(self):
        r = audit(self._rede(), self.SURF2)
        self.assertEqual(r["crossings_total"], 1)
        self.assertGreater(r["crossings"][0]["road_samples"], 0)
        self.assertTrue(r["crossings"][0]["endpoints_ok"])
        self.assertEqual(r["edges_with_unsupported_samples"], 0)
        self.assertTrue(r["promotable"])

    def test_crossing_com_endpoint_na_pista_reprova(self):
        r = audit(self._rede(bx=15), self.SURF2)
        self.assertFalse(r["crossings"][0]["endpoints_ok"])
        self.assertEqual(r["crossings"][0]["verdict"], "endpoint_unsupported")
        self.assertFalse(r["promotable"])
