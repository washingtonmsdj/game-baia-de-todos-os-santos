import json
import subprocess
import tempfile
import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tools.world.build_road_graph import build_graph, direction_for, transform_point


class RoadGraphTests(unittest.TestCase):
    def test_transform_point_identity(self):
        fit = {
            "scale_blender_units_per_meter": 1.0,
            "rotation_epsg3857_to_blender_deg": 0.0,
            "translation_blender": [10.0, -5.0],
        }
        self.assertEqual(transform_point([2.0, 3.0], fit), [12.0, -2.0])

    def test_direction_rules(self):
        self.assertEqual(direction_for({"oneway": "yes"}), "forward")
        self.assertEqual(direction_for({"oneway": "-1"}), "reverse")
        self.assertEqual(direction_for({"junction": "roundabout"}), "forward")
        self.assertEqual(direction_for({"oneway": "no", "junction": "roundabout"}), "both")

    def test_shared_node_becomes_junction_candidate(self):
        structure = {
            "features": [
                self._road(1, [10, 11], [[0, 0], [1, 0]]),
                self._road(2, [11, 12], [[1, 0], [2, 0]]),
            ]
        }
        fit_report = {
            "quality": "candidate",
            "status": "candidate_only",
            "robust_fit": {
                "scale_blender_units_per_meter": 1.0,
                "rotation_epsg3857_to_blender_deg": 0.0,
                "translation_blender": [0.0, 0.0],
            },
        }
        graph = build_graph(structure, fit_report)
        node = next(item for item in graph["nodes"] if item["id"] == "11")
        self.assertTrue(node["junction_candidate"])
        self.assertEqual(node["way_ids"], [1, 2])

    def test_shared_node_with_divergent_coords_is_rejected(self):
        # Mesmo nó OSM em duas posições virava junção-teleporte: nodes
        # ficava com a primeira, ways com a segunda.
        structure = {"features": [
            self._road(1, [10, 11], [[0, 0], [1, 0]]),
            self._road(2, [11, 12], [[999, 999], [1000, 999]]),
        ]}
        with self.assertRaisesRegex(ValueError, "coordenadas divergentes"):
            build_graph(structure, self._fit())

    def test_invalid_fit_or_point_is_rejected(self):
        structure = {"features": [self._road(1, [10, 11], [[0, 0], [1, 0]])]}
        for scale in (float("nan"), float("inf"), 0, -1, True, "2"):
            fit = self._fit()
            fit["robust_fit"]["scale_blender_units_per_meter"] = scale
            with self.subTest(scale=scale), self.assertRaises(ValueError):
                build_graph(structure, fit)
        bad = {"features": [self._road(1, [10, 11], [[0, 0], [float("nan"), 0]])]}
        with self.assertRaises(ValueError):
            build_graph(bad, self._fit())

    def test_cli_rejects_duplicate_fit_and_duplicate_provenance(self):
        # Fit duplicado (scale 0 depois 1) gerava o grafo pela última
        # chave e provenance duplicada fazia o --check conferir só a
        # que casava, no json.loads cru. Parser estrito reprova
        # nomeado sem escrever.
        root = Path(__file__).resolve().parents[1]
        script = root / "tools/world/build_road_graph.py"
        structure = ('{"features": [{"osm_type": "way", "osm_id": 1,'
                     ' "layer": "roads", "node_refs": [10, 11],'
                     ' "epsg3857": [[0, 0], [1, 0]],'
                     ' "metrics": {"lanes_tagged": null,'
                     ' "width_m_tagged": null},'
                     ' "tags": {"highway": "residential"}}]}')
        fit_ok = ('{"robust_fit": {"scale_blender_units_per_meter": 1,'
                  ' "rotation_epsg3857_to_blender_deg": 0,'
                  ' "translation_blender": [0, 0]}}')
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            (tmp / "struct.json").write_text(structure, encoding="utf-8")
            out = tmp / "out.json"

            def run(fit_text, *extra):
                (tmp / "fit.json").write_text(fit_text, encoding="utf-8")
                return subprocess.run(
                    [sys.executable, str(script), "--root", str(tmp),
                     "--structure", "struct.json", "--fit", "fit.json",
                     "--output", "out.json", *extra],
                    capture_output=True, text=True)

            result = run(fit_ok.replace(
                '"scale_blender_units_per_meter": 1',
                '"scale_blender_units_per_meter": 0,'
                ' "scale_blender_units_per_meter": 1'))
            self.assertNotEqual(result.returncode, 0, result.stdout)
            self.assertIn("duplicada", result.stderr)
            self.assertFalse(out.exists())
            result = run("[]")
            self.assertNotEqual(result.returncode, 0, result.stdout)
            self.assertIn("raiz não é objeto", result.stderr)
            self.assertFalse(out.exists())
            # Válido gera e o --check confere a proveniência carimbada.
            result = run(fit_ok)
            self.assertEqual(result.returncode, 0, result.stderr)
            graph = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(graph["stats"]["nodes"], 2)
            result = run(fit_ok, "--check")
            self.assertEqual(result.returncode, 0, result.stderr)
            # Proveniência duplicada (divergente depois a que casa)
            # reprova no --check em vez de conferir só a última.
            texto = out.read_text(encoding="utf-8")
            out.write_text(texto.replace(
                '"provenance":',
                '"provenance": {"inputs": []}, "provenance":', 1),
                encoding="utf-8")
            result = run(fit_ok, "--check")
            self.assertNotEqual(result.returncode, 0, result.stdout)
            self.assertIn("duplicada", result.stderr)

    @staticmethod
    def _fit():
        return {"quality": "candidate", "status": "candidate_only",
                "robust_fit": {"scale_blender_units_per_meter": 1.0,
                               "rotation_epsg3857_to_blender_deg": 0.0,
                               "translation_blender": [0.0, 0.0]}}

    @staticmethod
    def _road(osm_id, refs, coords):
        return {
            "osm_type": "way",
            "osm_id": osm_id,
            "layer": "roads",
            "node_refs": refs,
            "epsg3857": coords,
            "metrics": {"lanes_tagged": None, "width_m_tagged": None},
            "tags": {"highway": "residential"},
        }


if __name__ == "__main__":
    unittest.main()

