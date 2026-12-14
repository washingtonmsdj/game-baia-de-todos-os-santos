import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime.core_nodes import (
    GROUND_CORE, WATER_CORE, classify_big_node, core_inventory, core_role,
)

# Nós grandes reais medidos no GLB da cidade (2026-12-13, agente 9):
REAL_BIG = [
    (1104, {"name": "MVP | terreno corrigido | colisão estática",
            "extras": {"game_role": "composite:collision_source+gameplay_terrain"}}, GROUND_CORE),
    (43, {"name": "CAIS | contenção costeira alinhada à linha de costa",
          "extras": {"source": "costa OSM"}}, GROUND_CORE),
    (2538, {"name": "VIAS | guias contínuas com aberturas nas travessias",
            "extras": {"game_role": "curb_boundary"}}, GROUND_CORE),
    (31, {"name": "BAÍA DE TODOS-OS-SANTOS | superfície e recorte costeiro",
          "extras": {"game_role": "water_surface"}}, WATER_CORE),
    (2322, {"name": "R30A8 | FOAM | halo costeiro",
            "extras": {"boas_visual_only": True}}, WATER_CORE),
    (2323, {"name": "R30A8 | FOAM | linha costeira",
            "extras": {"boas_visual_only": True}}, WATER_CORE),
]


class CoreNodesTest(unittest.TestCase):
    def test_real_big_nodes_split_ground_from_water(self):
        for index, node, expected in REAL_BIG:
            self.assertEqual(classify_big_node(index, node, 500, 500, 256), expected, node["name"])

    def test_unknown_big_visual_fails_closed_naming_node(self):
        with self.assertRaisesRegex(ValueError, "MERCADO.*telhado"):
            classify_big_node(7, {"name": "MERCADO | telhado único"}, 400, 300, 256)

    def test_small_visual_has_no_core_role(self):
        self.assertIsNone(core_role({"name": "MERCADO | pilar entre vãos"}))

    def test_inventory_names_resident_nodes(self):
        nodes = [n for _, n, _ in REAL_BIG]
        groups = {GROUND_CORE: [0, 1, 2], WATER_CORE: [3, 4, 5]}
        bounds = {i: ([0, 0, 0], [10, 2, 20]) for i in range(6)}
        inv = core_inventory(nodes, groups, bounds)
        self.assertEqual([x["role"] for x in inv], [GROUND_CORE] * 3 + [WATER_CORE] * 3)
        self.assertTrue(all(x["name"] for x in inv))


if __name__ == "__main__":
    unittest.main()
