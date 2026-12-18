from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("audit_osm_topology", ROOT / "tools/world/audit_osm_topology.py")
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class OSMTopologyTests(unittest.TestCase):
    def test_near_miss_detects_distinct_close_endpoints(self):
        endpoints = [
            {"group": "transport", "layer": "roads", "osm_id": 1, "node_ref": 10, "endpoint": "end", "xy": (100.0, 100.0), "tags": {}},
            {"group": "transport", "layer": "roads", "osm_id": 2, "node_ref": 20, "endpoint": "start", "xy": (100.7, 100.0), "tags": {}},
        ]
        near, separated = MODULE.spatial_near_misses(endpoints, tolerance_m=1.5)
        self.assertEqual(len(near), 1)
        self.assertEqual(separated, [])
        self.assertAlmostEqual(near[0]["distance_m_projected"], 0.7)

    def test_grade_separation_is_not_regular_near_miss(self):
        endpoints = [
            {"group": "transport", "layer": "roads", "osm_id": 1, "node_ref": 10, "endpoint": "end", "xy": (0.0, 0.0), "tags": {"bridge": "yes", "layer": "1"}},
            {"group": "transport", "layer": "roads", "osm_id": 2, "node_ref": 20, "endpoint": "start", "xy": (0.5, 0.0), "tags": {}},
        ]
        near, separated = MODULE.spatial_near_misses(endpoints, tolerance_m=1.5)
        self.assertEqual(near, [])
        self.assertEqual(len(separated), 1)
        self.assertEqual(separated[0]["reason"], "possible_grade_separation")

    def test_boundary_detection(self):
        bounds = {"min_x": 0.0, "min_y": 0.0, "max_x": 100.0, "max_y": 100.0}
        self.assertTrue(MODULE.near_boundary((2.0, 50.0), bounds, 5.0))
        self.assertFalse(MODULE.near_boundary((50.0, 50.0), bounds, 5.0))

    def test_connected_components_by_shared_nodes(self):
        features = [
            {"osm_type": "way", "osm_id": 1, "layer": "roads", "node_refs": [1, 2]},
            {"osm_type": "way", "osm_id": 2, "layer": "roads", "node_refs": [2, 3]},
            {"osm_type": "way", "osm_id": 3, "layer": "roads", "node_refs": [10, 11]},
        ]
        components = MODULE.connected_components(features, "transport")
        self.assertEqual([item["osm_id"] for item in components[0]], [1, 2])
        self.assertEqual([item["osm_id"] for item in components[1]], [3])
        self.assertTrue(all(item["osm_type"] == "way" for component in components for item in component))

    def test_relation_parts_do_not_collide_with_same_relation_id(self):
        features = [
            {"osm_type": "relation", "osm_id": 50, "relation_part_index": 0, "layer": "waterfront", "node_refs": [1, 2, 1]},
            {"osm_type": "relation", "osm_id": 50, "relation_part_index": 1, "layer": "waterfront", "node_refs": [10, 11, 10]},
        ]
        components = MODULE.connected_components(features, "waterfront")
        self.assertEqual(2, len(components))
        parts = sorted(component[0]["relation_part_index"] for component in components)
        self.assertEqual([0, 1], parts)

    def test_entrada_invalida_e_limiar_absurdo_reprovam_sem_escrever(self):
        # Sonda 18/12: "features" duplicado escondia prédio aberto com
        # rc 0, NaN crashava opaco, raiz lista lançava AttributeError e
        # limiar inf/nan gravava Infinity/NaN literal no relatório.
        bounds = '"bounds_epsg3857":{"min_x":0,"min_y":0,"max_x":100,"max_y":100}'
        schema = '"schema":"bay-of-all-saints/osm-structure-v2"'
        valido = (
            "{" + schema + "," + bounds + ',"features":['
            '{"osm_type":"way","osm_id":1,"layer":"buildings","closed":false}]}'
        )
        casos = [
            ("{" + schema + "," + bounds + ',"features":['
             '{"osm_type":"way","osm_id":1,"layer":"buildings","closed":false}],'
             '"features":[]}', []),
            ("{" + schema + "," + bounds + ',"features":['
             '{"osm_type":"way","osm_id":1,"layer":"roads","node_refs":[1,2],'
             '"epsg3857":[[NaN,50],[50,50]]}]}', []),
            ("[]", []),
            (valido, ["--near-miss-m", "inf"]),
            (valido, ["--near-miss-m", "nan"]),
            (valido, ["--boundary-margin-m", "-5"]),
        ]
        script = ROOT / "tools/world/audit_osm_topology.py"
        for texto, extra in casos:
            with tempfile.TemporaryDirectory() as tmp:
                entrada = Path(tmp) / "osm_structure.json"
                saida = Path(tmp) / "audit.json"
                entrada.write_text(texto, encoding="utf-8")
                saida.write_text("sentinela", encoding="utf-8")
                resultado = subprocess.run(
                    [sys.executable, str(script), "--structure", str(entrada),
                     "--output", str(saida), *extra],
                    capture_output=True, text=True,
                )
                self.assertNotEqual(resultado.returncode, 0, (texto, extra))
                self.assertEqual(saida.read_text(encoding="utf-8"), "sentinela")
        with tempfile.TemporaryDirectory() as tmp:
            entrada = Path(tmp) / "osm_structure.json"
            saida = Path(tmp) / "audit.json"
            entrada.write_text(valido, encoding="utf-8")
            resultado = subprocess.run(
                [sys.executable, str(script), "--structure", str(entrada),
                 "--output", str(saida)],
                capture_output=True, text=True,
            )
            self.assertEqual(resultado.returncode, 0, resultado.stderr)
            relatorio = json.loads(saida.read_text(encoding="utf-8"))
            self.assertEqual(relatorio["summary"]["unclosed_buildings"], 1)


if __name__ == "__main__":
    unittest.main()
