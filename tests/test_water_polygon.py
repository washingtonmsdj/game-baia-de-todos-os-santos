import json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools", "runtime"))
import water_polygon as wp

def foundation():
    # Coastline blender (x,y): runtime z=-y. Costa em x=-260 perto do pier z=-304 (y=304).
    pts = [[-300, 600], [-265, 450], [-260, 304], [-275, 150], [-290, 0], [-310, -300]]
    return {"city": {"coastline": [{"id": "c1", "points": pts}]},
            "bounds": {"min_x": -460, "max_x": 659, "min_y": -479, "max_y": 1447}}

class T(unittest.TestCase):
    def test_poligono_e_spawn(self):
        doc = wp.build(foundation(), "abc")
        self.assertEqual(doc["schema"], "boas/water-polygon-v1")
        self.assertFalse(doc["approved"])
        poly = doc["polygons"][0]["outer"]
        self.assertGreater(doc["polygons"][0]["area_m2"], 10000)
        self.assertTrue(wp.point_in_polygon(-320, -304, poly))   # agua a oeste
        self.assertFalse(wp.point_in_polygon(-200, -304, poly))  # terra a leste
        s = doc["boat_spawn"]
        self.assertIsNotNone(s)
        self.assertTrue(wp.point_in_polygon(s["x"], s["z"], poly))
        self.assertGreaterEqual(s["distance_to_coastline_m"], 12)
        self.assertEqual(s["exit_direction"], [-1, 0])
        self.assertFalse(s["approved"])
    def test_sem_coastline_fail_closed(self):
        with self.assertRaises(ValueError):
            wp.build({"city": {}}, "x")
    def test_legado_fora(self):
        doc = wp.build(foundation(), "abc")
        # legado (-390,120): dentro x, mas sem oceanBounds nao ha canal
        self.assertIsNone(doc["channel"])
    def test_chain_runs(self):
        chain, conn = wp.chain_runs([[[0,0],[1,0]], [[5,0],[2,0]]])
        self.assertEqual(len(chain), 4)
        self.assertEqual(len(conn), 1)
if __name__ == "__main__":
    unittest.main()

class T2(unittest.TestCase):
    def test_chain_4_runs_extremos_compartilhados(self):
        runs = [[[632,-1491],[31,-601]],[[-356,94],[-534,483]],
                [[-180,-63],[-356,94]],[[31,-601],[-180,-63]]]
        chain, conn = wp.chain_runs(runs)
        self.assertEqual(len(chain), 5)
        self.assertEqual(conn, [])
        self.assertEqual(chain[0], [632,-1491]); self.assertEqual(chain[-1], [-534,483])

class T3(unittest.TestCase):
    def test_canal_e_amarracao(self):
        runtime={"settings":{"world":{"cityBounds":{"minX":-460,"maxX":720,"minZ":-1520,"maxZ":560},
                 "oceanBounds":{"minX":-1400,"maxX":-365,"minZ":-1580,"maxZ":900}}}}
        doc=wp.build(foundation(),"abc",runtime_doc=runtime)
        c,m=doc["channel"],doc["mooring"]
        self.assertIsNotNone(c); self.assertIsNotNone(m)
        self.assertFalse(c["approved"]); self.assertFalse(m["approved"])
        self.assertEqual(doc["boat_spawn"],m)
        self.assertIsNotNone(doc["ocean_spawn"])
        self.assertLessEqual(m["distance_to_anchor_m"],8.0)
        self.assertAlmostEqual(m["x"],-275.0,places=2)
        self.assertLess(c["bounds"]["minX"],-365)
        self.assertGreater(m["x"],-365)
        self.assertAlmostEqual(m["heading"],-1.570796,places=5)
    def test_sem_ocean_bounds_sem_canal(self):
        doc=wp.build(foundation(),"abc")
        self.assertIsNone(doc["channel"]); self.assertIsNone(doc["mooring"])
        self.assertIsNotNone(doc["boat_spawn"])

class T4(unittest.TestCase):
    # Dado absurdo nao vira poligono/spawn/canal candidato: antes ponto
    # NaN/1e308/bool/string da coastline era coagido e clipado em silencio
    # (area/spawn mudavam), bounds 1e308 gerava area NaN + JSON invalido,
    # oceanBounds NaN criava canal e shore NaN distancia inf.
    def test_coastline_absurda_fail_closed(self):
        for valor in (float("nan"), float("inf"), 1e308, "-260", True, None):
            f = foundation(); f["city"]["coastline"][0]["points"][2][0] = valor
            with self.assertRaises(ValueError, msg=repr(valor)):
                wp.build(f, "x")
    def test_bounds_absurdos_fail_closed(self):
        for b in ({"min_x": -1e308, "max_x": 1e308, "min_y": -1e308, "max_y": 1e308},
                  {"min_x": float("nan"), "max_x": 659, "min_y": -479, "max_y": 1447},
                  {"min_x": 659, "max_x": -460, "min_y": -479, "max_y": 1447},
                  {"min_x": True, "max_x": 659, "min_y": -479, "max_y": 1447},
                  {"min_x": -460, "max_x": 659}):
            f = foundation(); f["bounds"] = b
            with self.assertRaises(ValueError, msg=repr(b)):
                wp.build(f, "x")
    def test_runtime_bounds_absurdos_fail_closed(self):
        for world in ({"cityBounds": {"minX": float("nan"), "maxX": 720, "minZ": -1520, "maxZ": 560}},
                      {"cityBounds": {"minX": -460}},
                      {"cityBounds": {"minX": "-460", "maxX": "720", "minZ": "-1520", "maxZ": "560"}},
                      {"oceanBounds": {"minX": float("nan"), "maxX": -365, "minZ": -1580, "maxZ": 900}},
                      {"oceanBounds": {"minX": True, "maxX": -365, "minZ": -1580, "maxZ": 900}},
                      {"oceanBounds": {"minX": -365, "maxX": -1400, "minZ": 900, "maxZ": -1580}}):
            with self.assertRaises(ValueError, msg=repr(world)):
                wp.build(foundation(), "x", runtime_doc={"settings": {"world": world}})
    def test_shore_absurdo_fail_closed(self):
        for pts in ([[float("nan"), 0], [0, 0]], [["a", 0], [0, 0]], [[1e308, 0], [0, 0]]):
            with self.assertRaises(ValueError, msg=repr(pts)):
                wp.build(foundation(), "x", shore_doc={"polylines": [pts]})
    def test_valido_no_teto_e_json_estrito(self):
        doc = wp.build(foundation(), "abc")
        json.dumps(doc, allow_nan=False)
        self.assertFalse(doc["approved"])

class T5(unittest.TestCase):
    # CLI: caminho opcional declarado mas ausente era ignorado em
    # silencio (spawn sem afastamento da borda/sem oceanBounds) e chave
    # duplicada fazia a ultima vencer no json.loads cru (sonda 18/12).
    def _foundation_file(self, d, texto=None):
        p = os.path.join(d, "foundation.json")
        with open(p, "w", encoding="utf-8") as f:
            f.write(texto if texto is not None else json.dumps(foundation()))
        return p
    def test_opcional_ausente_reprova_nomeado(self):
        with tempfile.TemporaryDirectory() as d:
            p = self._foundation_file(d)
            for flag in ("--shore-edge", "--runtime"):
                with self.assertRaises(SystemExit, msg=flag) as cm:
                    wp.main(["--foundation", p, "--check", flag,
                             os.path.join(d, "nao-existe.json")])
                self.assertIn("ilegivel", str(cm.exception))
    def test_chave_duplicada_reprova(self):
        pts = foundation()["city"]["coastline"][0]["points"]
        raw = ('{"city":{"coastline":[]},"city":{"coastline":[{"points":'
               + json.dumps(pts) + '}]},"bounds":{"min_x":-460,"max_x":659,'
               '"min_y":-479,"max_y":1447}}')
        with tempfile.TemporaryDirectory() as d:
            p = self._foundation_file(d, raw)
            with self.assertRaises(SystemExit) as cm:
                wp.main(["--foundation", p, "--check"])
            self.assertIn("duplicada", str(cm.exception))
    def test_raiz_nao_objeto_reprova(self):
        with tempfile.TemporaryDirectory() as d:
            p = self._foundation_file(d)
            shore = os.path.join(d, "shore.json")
            with open(shore, "w", encoding="utf-8") as f:
                f.write("[]")
            with self.assertRaises(SystemExit) as cm:
                wp.main(["--foundation", p, "--check", "--shore-edge", shore])
            self.assertIn("raiz nao e objeto", str(cm.exception))
    def test_cli_valida_check(self):
        with tempfile.TemporaryDirectory() as d:
            p = self._foundation_file(d)
            self.assertEqual(wp.main(["--foundation", p, "--check"]), 0)
