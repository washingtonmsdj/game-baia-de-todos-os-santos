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

    def test_declared_exact_role_is_recognized(self):
        # A mensagem de classify_big_node manda declarar o papel; o
        # valor natural é o nome do papel. "ground-core" não pode
        # seguir falhando (antes só "water-core" passava, por conter
        # o token "water").
        for role in (GROUND_CORE, WATER_CORE):
            node = {"name": "NÓ GRANDE",
                    "extras": {"boas_runtime_role": role}}
            self.assertEqual(classify_big_node(3, node, 500, 500, 256), role)
        # Os dois papéis ao mesmo tempo é conflito: falha fechado.
        conflict = {"name": "NÓ GRANDE",
                    "extras": {"boas_runtime_role": "ground-core water-core"}}
        self.assertIsNone(core_role(conflict))

    def test_token_inside_another_word_declares_nothing(self):
        # Substring dentro de palavra não é papel: nó visual grande
        # não vira residente por se chamar bancais/waterfall.
        for name in ("MERCADO | bancais e boxes", "Waterfall café"):
            self.assertIsNone(core_role({"name": name}), name)
            with self.assertRaisesRegex(ValueError, "sem papel core"):
                classify_big_node(9, {"name": name}, 400, 300, 256)
        # Separadores seguem valendo nos nomes reais compostos.
        self.assertEqual(core_role({"name": "R30A8 | foam_halo"}), WATER_CORE)
        self.assertEqual(
            core_role({"name": "X", "extras": {
                "game_role": "composite:collision_source+gameplay_terrain"}}),
            GROUND_CORE)

    def test_visual_only_coagido_nao_vira_agua_nem_derruba_chao(self):
        # "false"/1 vindos de exportador não são booleano: chão segue
        # chão e ground-core declarado segue reconhecido. Só True
        # de verdade declara visual-only.
        for valor in ("false", "true", 1, 0, [], None):
            terreno = {"name": "terreno principal",
                       "extras": {"boas_visual_only": valor}}
            self.assertEqual(core_role(terreno), GROUND_CORE, valor)
            declarado = {"name": "NÓ GRANDE", "extras": {
                "game_role": "ground-core", "boas_visual_only": valor}}
            self.assertEqual(core_role(declarado), GROUND_CORE, valor)
        foam = {"name": "R30A8 | FOAM | halo costeiro",
                "extras": {"boas_visual_only": True}}
        self.assertEqual(core_role(foam), WATER_CORE)
        declarado_visual = {"name": "NÓ GRANDE", "extras": {
            "game_role": "ground-core", "boas_visual_only": True}}
        self.assertIsNone(core_role(declarado_visual))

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
