import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                "..", "tools", "runtime"))
import costurar_105_19, costurar_14_5, costurar_19_5, costurar_32_3

MODULOS = (costurar_105_19, costurar_14_5, costurar_19_5, costurar_32_3)
# Quadrado legado (x, y=altura, z=Blender.Y): runtime z = -z legado.
P = [-2, 10, -2, 8, 10, -2, 8, 10, 2, -2, 10, 2]


class TestMalhaIndexadaCostura(unittest.TestCase):
    def test_valida_segue(self):
        for m in MODULOS:
            tris = m.indexed_triangles_near(
                {"positions": P, "indices": [0, 1, 2, 0, 2, 3]}, 3, 0, 10)
            self.assertEqual(len(tris), 2, m.__name__)
            self.assertTrue(all(len(t) == 3 for t in tris))

    def test_malformada_sem_suporte_sem_lancar(self):
        casos = [
            {"positions": P, "indices": [-1, 0, 1]},      # embrulha vertice
            {"positions": P, "indices": [True, 0, 1]},    # bool nao e indice
            {"positions": P, "indices": [0.0, 1, 2]},
            {"positions": P, "indices": [0, 1, 99]},
            {"positions": P, "indices": [0, 1]},          # truncado
            {"positions": P + [1], "indices": [0, 1, 2]},
            {"positions": [float("nan")] + P[1:], "indices": [0, 1, 2]},
            {"positions": [float("inf")] + P[1:], "indices": [0, 1, 2]},
            {"positions": [True] + P[1:], "indices": [0, 1, 2]},
            {"positions": ["0"] + P[1:], "indices": [0, 1, 2]},
            {"indices": [0, 1, 2]},
            {"positions": P},
            None,
            [],
        ]
        for m in MODULOS:
            for mesh in casos:
                self.assertEqual(
                    m.indexed_triangles_near(mesh, 3, 0, 10), [],
                    (m.__name__, mesh))


if __name__ == "__main__":
    unittest.main()
