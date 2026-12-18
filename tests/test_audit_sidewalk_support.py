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

class TestMalhaIndexadaInvalida(unittest.TestCase):
    REDE1 = {"nodes": [{"id": "n", "kind": "corner",
                        "position": [5, 10.0, 5]}],
             "edges": [], "stops": []}
    POS = [0, 10, 0, 10, 10, 0, 10, 10, 10, 0, 10, 10]

    def _verdict(self, surf):
        r = audit(self.REDE1, surf)
        return r["nodes"][0]["verdict"], r["promotable"]

    def test_indice_negativo_nao_inventa_suporte(self):
        # -4..-1 embrulhava p/ os vértices reais e aprovava ok/promotable
        surf = [{"role": "walkable", "positions": self.POS,
                 "indices": [-4, -3, -2, -4, -2, -1]}]
        self.assertEqual(self._verdict(surf), ("unsupported", False))

    def test_malformadas_nao_suportam_nem_lancam(self):
        casos = [
            {"role": "walkable", "positions": self.POS,
             "indices": [0, True, 2, 0, 2, 3]},
            {"role": "walkable", "positions": self.POS,
             "indices": [0, 1.0, 2, 0, 2, 3]},
            {"role": "walkable", "positions": self.POS,
             "indices": [0, 1, 2, 0, 2]},  # truncado
            {"role": "walkable", "positions": ["0"] + self.POS[1:],
             "indices": [0, 1, 2, 0, 2, 3]},
            {"role": "walkable", "positions": [True] + self.POS[1:],
             "indices": [0, 1, 2, 0, 2, 3]},
            {"role": "walkable", "positions": [1e308] + self.POS[1:],
             "indices": [0, 1, 2, 0, 2, 3]},
            {"role": 123, "positions": self.POS,
             "indices": [0, 1, 2, 0, 2, 3]},
            "lixo",
        ]
        for surf in casos:
            with self.subTest(surf=surf):
                self.assertEqual(self._verdict([surf]),
                                 ("unsupported", False))

    def test_valida_segue_suportando(self):
        surf = [{"role": "walkable", "positions": self.POS,
                 "indices": [0, 1, 2, 0, 2, 3]}]
        self.assertEqual(self._verdict(surf), ("ok", True))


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

class TestIntegridadeRede(unittest.TestCase):
    # Gate vácuo: sem nós / referência órfã aprovava promotable=true
    SURF = [quad("walkable", 0, 0, 10, 10)]
    NO = {"id": "a", "kind": "corner", "position": [5, 10.0, 5]}

    def test_rede_vazia_nao_promove(self):
        r = audit({"nodes": [], "edges": [], "stops": []}, self.SURF)
        self.assertFalse(r["promotable"])
        self.assertEqual([i["kind"] for i in r["network_issues"]],
                         ["rede-sem-nos"])

    def test_aresta_e_crossing_orfas_nao_promovem(self):
        for kind in ("sidewalk", "crossing"):
            with self.subTest(kind=kind):
                rede = {"nodes": [self.NO], "stops": [], "edges": [
                    {"id": "e1", "from": "a", "to": "fantasma",
                     "kind": kind, "crossing_id": "x1"}]}
                r = audit(rede, self.SURF)
                self.assertFalse(r["promotable"])
                self.assertEqual(r["network_issues"][0]["kind"],
                                 "aresta-sem-endpoint")
                self.assertEqual(r["network_issues"][0]["to"], "fantasma")

    def test_parada_orfa_nao_promove(self):
        rede = {"nodes": [self.NO], "edges": [], "stops": [
            {"id": "s1", "pedestrian_node_id": "fantasma",
             "sidewalk_node_id": "a"}]}
        r = audit(rede, self.SURF)
        self.assertFalse(r["promotable"])
        self.assertEqual(r["network_issues"][0]["kind"], "parada-sem-no")

    def test_rede_integra_segue_promovendo(self):
        rede = {"nodes": [self.NO], "edges": [], "stops": [
            {"id": "s1", "pedestrian_node_id": "a",
             "sidewalk_node_id": "a"}]}
        r = audit(rede, self.SURF)
        self.assertEqual(r["network_issues"], [])
        self.assertTrue(r["promotable"])

class TestRedeMalformada(unittest.TestCase):
    # Posição NaN/string/sem position lançava erro opaco; id duplicado
    # e coordenada bool promoviam. Tudo reprova nomeado, sem lançar.
    SURF = [quad("walkable", 0, 0, 10, 10)]
    NO = {"id": "a", "kind": "corner", "position": [5, 10.0, 5]}

    def test_nos_invalidos_nao_promovem_nem_lancam(self):
        casos = [
            {"id": "a", "position": [float("nan"), 10.0, 5]},
            {"id": "a", "position": ["5", 10.0, 5]},
            {"id": "a", "position": [True, 10.0, 5]},
            {"id": "a", "position": [1e308, 10.0, 5]},
            {"id": "a"},
            {"position": [5, 10.0, 5]},
            "lixo",
        ]
        for no in casos:
            with self.subTest(no=no):
                r = audit({"nodes": [no], "edges": [], "stops": []},
                          self.SURF)
                self.assertFalse(r["promotable"])
                self.assertIn("no-invalido",
                              [i["kind"] for i in r["network_issues"]])

    def test_id_duplicado_nao_promove(self):
        r = audit({"nodes": [self.NO, dict(self.NO)],
                   "edges": [], "stops": []}, self.SURF)
        self.assertFalse(r["promotable"])
        self.assertIn("no-invalido",
                      [i["kind"] for i in r["network_issues"]])

    def test_listas_e_itens_invalidos_nao_lancam(self):
        casos = [
            {"nodes": {"a": {}}, "edges": [], "stops": []},
            {"nodes": [self.NO], "edges": {"x": 1}, "stops": []},
            {"nodes": [self.NO], "edges": ["lixo"], "stops": []},
            {"nodes": [self.NO], "edges": [
                {"kind": "crossing", "from": "a", "to": "a"}],
             "stops": []},
            {"nodes": [self.NO], "edges": [], "stops": ["lixo"]},
            "lixo",
        ]
        for rede in casos:
            with self.subTest(rede=rede):
                r = audit(rede, self.SURF)
                self.assertFalse(r["promotable"])
                self.assertTrue(r["network_issues"])

    def test_rede_valida_segue_promovendo(self):
        r = audit({"nodes": [self.NO], "edges": [], "stops": []},
                  self.SURF)
        self.assertEqual(r["network_issues"], [])
        self.assertTrue(r["promotable"])

class TestEntradaEstrita(unittest.TestCase):
    # CLI lia com json.load cru: chave duplicada ("nodes" vazio antes
    # do válido) promovia com --strict exit 0 (sonda 18/12).
    SURF = ('{"surfaces":[{"role":"walkable","positions":'
            '[0,10,0,10,10,0,10,10,10,0,10,10],'
            '"indices":[0,1,2,0,2,3]}]}')
    REDE_OK = ('{"nodes":[{"id":"a","position":[5,10.0,5]}],'
               '"edges":[],"stops":[]}')

    def _main(self, rede, surf=None):
        import contextlib, io, tempfile
        from audit_sidewalk_support import main
        with tempfile.TemporaryDirectory() as d:
            rp, sp = os.path.join(d, "rede.json"), os.path.join(d, "s.json")
            with open(rp, "w", encoding="utf-8") as f:
                f.write(rede)
            with open(sp, "w", encoding="utf-8") as f:
                f.write(self.SURF if surf is None else surf)
            with contextlib.redirect_stdout(io.StringIO()), \
                    contextlib.redirect_stderr(io.StringIO()):
                return main(["--rede", rp, "--superficies", sp, "--strict"])

    def test_chave_duplicada_nao_promove(self):
        dup = '{"nodes":[],"nodes":[{"id":"a","position":[5,10.0,5]}],"edges":[]}'
        self.assertEqual(self._main(dup), 1)

    def test_nan_e_superficie_duplicada_reprovam(self):
        self.assertEqual(self._main(
            '{"nodes":[{"id":"a","position":[NaN,10.0,5]}],"edges":[]}'), 1)
        self.assertEqual(self._main(self.REDE_OK, '{"surfaces":[],"surfaces":'
            '[{"role":"walkable","positions":[0,10,0,10,10,0,10,10,10,0,10,10],'
            '"indices":[0,1,2,0,2,3]}]}'), 1)

    def test_superficie_nao_objeto_nao_lanca(self):
        from audit_sidewalk_support import load_surfaces
        self.assertEqual(load_surfaces([]), [])
        self.assertEqual(self._main(self.REDE_OK, "[]"), 1)

    def test_entrada_valida_segue_promovendo(self):
        self.assertEqual(self._main(self.REDE_OK), 0)
