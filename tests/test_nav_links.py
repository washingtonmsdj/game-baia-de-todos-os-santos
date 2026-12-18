import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tools.world.build_nav_links import build_contract, crossing_link, step_endpoint_anchors


class NavLinksTests(unittest.TestCase):
    def setUp(self):
        self.nodes = {
            "100": {"id": "100", "blender_xy": [1.0, 2.0]},
            "101": {"id": "101", "blender_xy": [3.0, 4.0]},
        }

    def test_crossing_requires_exact_node_match(self):
        anchor = {
            "source_object": "crossing",
            "osm_node_id": "100",
            "nearest_nav_node_id": "101",
            "nearest_nav_node_distance_m": 1.0,
        }
        link = crossing_link(anchor, self.nodes, 2.5)
        self.assertEqual(link["status"], "blocked")
        self.assertFalse(link["exact_osm_node_match"])

    def test_crossing_requires_distance_threshold(self):
        anchor = {
            "source_object": "crossing",
            "osm_node_id": "100",
            "nearest_nav_node_id": "100",
            "nearest_nav_node_distance_m": 3.0,
        }
        link = crossing_link(anchor, self.nodes, 2.5)
        self.assertEqual(link["status"], "blocked")
        self.assertTrue(link["exact_osm_node_match"])

    def test_crossing_without_measured_distance_is_blocked(self):
        # Ausente/null/sentinela -1 do produtor/coagido não é 0 m medido:
        # sem evidência de distância o link não vira reviewed_candidate.
        base = {"osm_node_id": "100", "nearest_nav_node_id": "100"}
        for extra in ({}, {"nearest_nav_node_distance_m": None},
                      {"nearest_nav_node_distance_m": -1.0},
                      {"nearest_nav_node_distance_m": "0.1"},
                      {"nearest_nav_node_distance_m": True},
                      {"nearest_nav_node_distance_m": float("inf")},
                      {"nearest_nav_node_distance_m": float("nan")}):
            link = crossing_link({**base, **extra}, self.nodes, 2.5)
            self.assertEqual(link["status"], "blocked", extra)
            self.assertFalse(link["within_distance_threshold"], extra)
            self.assertIsNone(link["distance_m"], extra)
            self.assertTrue(link["exact_osm_node_match"], extra)
        # Distância medida de verdade (inclusive 0) segue aprovando.
        for medida in (0, 0.0, 2.5):
            link = crossing_link(
                {**base, "nearest_nav_node_distance_m": medida}, self.nodes, 2.5)
            self.assertEqual(link["status"], "reviewed_candidate", medida)
            self.assertEqual(link["distance_m"], float(medida))

    def test_invalid_distance_threshold_fails_closed(self):
        anchor = {"osm_node_id": "100", "nearest_nav_node_id": "100",
                  "nearest_nav_node_distance_m": 9999.0}
        for limite in (float("inf"), float("nan"), -1.0, "2.5", True, None):
            with self.assertRaises(ValueError, msg=repr(limite)):
                crossing_link(anchor, self.nodes, limite)
            with self.assertRaises(ValueError, msg=repr(limite)):
                build_contract({"nodes": [], "ways": []},
                               {"crossing_anchors": []}, limite)

    def test_step_endpoints_preserve_osm_refs(self):
        graph = {
            "ways": [{
                "osm_way_id": 55,
                "kind": "steps",
                "name": "Escada",
                "node_refs": ["100", "101"],
                "incline": "down",
                "access": "candidate",
            }]
        }
        anchors = step_endpoint_anchors(graph, self.nodes)
        self.assertEqual([item["osm_node_id"] for item in anchors], ["100", "101"])
        self.assertEqual([item["endpoint_role"] for item in anchors], ["start", "end"])

    def test_contract_counts_reviewed_crossing(self):
        graph = {
            "fit_quality": "candidate",
            "nodes": list(self.nodes.values()),
            "ways": [],
        }
        scene = {"crossing_anchors": [{
            "source_object": "crossing",
            "osm_node_id": "100",
            "nearest_nav_node_id": "100",
            "nearest_nav_node_distance_m": 1.25,
        }]}
        contract = build_contract(graph, scene)
        self.assertEqual(contract["stats"]["approved_crossing_links"], 1)
        self.assertEqual(contract["crossing_links"][0]["status"], "reviewed_candidate")

    def test_cli_rejects_duplicate_distance_and_non_object_root(self):
        # Distância duplicada (99 depois 0,1) aprovava travessia longe
        # pela última chave no json.loads cru; raiz lista lançava
        # AttributeError. Parser estrito reprova nomeado sem escrever.
        root = Path(__file__).resolve().parents[1]
        script = root / "tools/world/build_nav_links.py"
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            (tmp / "graph.json").write_text(
                '{"nodes": [{"id": "100"}], "ways": []}', encoding="utf-8")
            (tmp / "scene.json").write_text(
                '{"crossing_anchors": [{"osm_node_id": "100",'
                ' "nearest_nav_node_id": "100",'
                ' "nearest_nav_node_distance_m": 99,'
                ' "nearest_nav_node_distance_m": 0.1}]}', encoding="utf-8")
            out = tmp / "out.json"
            result = subprocess.run(
                [sys.executable, str(script), "--graph", str(tmp / "graph.json"),
                 "--scene", str(tmp / "scene.json"), "--output", str(out)],
                capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0, result.stdout)
            self.assertIn("duplicada", result.stderr)
            self.assertFalse(out.exists())
            (tmp / "scene.json").write_text("[]", encoding="utf-8")
            result = subprocess.run(
                [sys.executable, str(script), "--graph", str(tmp / "graph.json"),
                 "--scene", str(tmp / "scene.json"), "--output", str(out)],
                capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0, result.stdout)
            self.assertIn("raiz não é objeto", result.stderr)
            self.assertFalse(out.exists())
            # Válido segue gerando, sem caminho absoluto em sources.
            (tmp / "scene.json").write_text(
                '{"crossing_anchors": [{"osm_node_id": "100",'
                ' "nearest_nav_node_id": "100",'
                ' "nearest_nav_node_distance_m": 0.1}]}', encoding="utf-8")
            result = subprocess.run(
                [sys.executable, str(script), "--graph", str(tmp / "graph.json"),
                 "--scene", str(tmp / "scene.json"), "--output", str(out)],
                capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            contract = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(contract["stats"]["approved_crossing_links"], 1)
            self.assertEqual(contract["sources"],
                             {"graph": "graph.json", "scene": "scene.json"})


if __name__ == "__main__":
    unittest.main()
