from __future__ import annotations

import importlib.util
import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "build_blender_structure_reference",
    ROOT / "tools/world/build_blender_structure_reference.py",
)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class BlenderStructureReferenceTests(unittest.TestCase):
    def test_transform_matches_similarity_model(self):
        fit = {
            "scale_blender_units_per_meter": 2.0,
            "rotation_epsg3857_to_blender_deg": 90.0,
            "translation_blender": [10.0, -5.0],
        }
        result = MODULE.transform_point([3.0, 4.0], fit)
        self.assertAlmostEqual(result[0], 2.0, places=6)
        self.assertAlmostEqual(result[1], 1.0, places=6)

    def test_zero_rotation(self):
        fit = {
            "scale_blender_units_per_meter": 1.0,
            "rotation_epsg3857_to_blender_deg": 0.0,
            "translation_blender": [100.0, 200.0],
        }
        result = MODULE.transform_point([5.0, 7.0], fit)
        self.assertEqual(result, [105.0, 207.0])

    def test_cli_json_estrito_reprova_sem_escrever(self):
        # "quality" duplicada aprovava fit fraco, "schema" duplicado
        # aprovava schema não suportado, NaN saía literal no artefato e
        # raiz lista lançava AttributeError (sonda 18/12).
        estrutura = json.dumps({
            "schema": "bay-of-all-saints/osm-structure-v2",
            "features": [{
                "osm_type": "way", "osm_id": 1, "layer": "buildings",
                "epsg3857": [[0, 0], [10, 0]],
            }],
        })
        fit = json.dumps({
            "quality": "candidate",
            "robust_fit": {
                "scale_blender_units_per_meter": 1,
                "rotation_epsg3857_to_blender_deg": 0,
                "translation_blender": [0, 0],
            },
        })
        casos = [
            (estrutura, fit.replace(
                '"quality": "candidate"',
                '"quality": "weak", "quality": "candidate"')),
            (estrutura.replace(
                '"schema": "bay-of-all-saints/osm-structure-v2"',
                '"schema": "x", "schema": '
                '"bay-of-all-saints/osm-structure-v2"'), fit),
            (estrutura.replace("[0, 0]", "[NaN, 0]"), fit),
            ("[]", fit),
            (estrutura, "[]"),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            for estrutura_caso, fit_caso in casos:
                (base / "s.json").write_text(estrutura_caso, encoding="utf-8")
                (base / "f.json").write_text(fit_caso, encoding="utf-8")
                saida = base / "o.json"
                saida.write_text("sentinela", encoding="utf-8")
                resultado = subprocess.run(
                    [sys.executable,
                     str(ROOT / "tools/world/build_blender_structure_reference.py"),
                     "--structure", str(base / "s.json"),
                     "--fit", str(base / "f.json"),
                     "--output", str(saida)],
                    capture_output=True, text=True)
                self.assertNotEqual(resultado.returncode, 0, resultado.stdout)
                self.assertNotIn("Traceback", resultado.stderr)
                self.assertEqual(
                    saida.read_text(encoding="utf-8"), "sentinela")
            # Caminho válido inalterado.
            (base / "s.json").write_text(estrutura, encoding="utf-8")
            (base / "f.json").write_text(fit, encoding="utf-8")
            resultado = subprocess.run(
                [sys.executable,
                 str(ROOT / "tools/world/build_blender_structure_reference.py"),
                 "--structure", str(base / "s.json"),
                 "--fit", str(base / "f.json"),
                 "--output", str(base / "o.json")],
                capture_output=True, text=True)
            self.assertEqual(resultado.returncode, 0, resultado.stderr)
            payload = json.loads((base / "o.json").read_text(encoding="utf-8"))
            self.assertEqual(payload["fit_quality"], "candidate")
            self.assertEqual(
                payload["features"][0]["blender_xy"], [[0.0, 0.0], [10.0, 0.0]])


if __name__ == "__main__":
    unittest.main()
