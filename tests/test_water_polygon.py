import json, os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools", "runtime"))
import water_polygon as wp

def foundation():
    # Coastline blender (x,y): runtime z=-y. Costa em x=-260 perto do pier z=-304 (y=304).
    pts = [[-300, 600], [-280, 450], [-268, 304], [-275, 150], [-290, 0], [-310, -300]]
    return {"city": {"coastline": [{"id": "c1", "points": pts}]},
            "bounds": {"min_x": -356, "max_x": 659, "min_y": -479, "max_y": 1447}}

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
        # legado (-390,120): fora dos bounds x>=-356
        self.assertLess(-390, doc["bounds"]["minX"])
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
