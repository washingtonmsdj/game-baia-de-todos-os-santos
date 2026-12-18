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
    "fit_dem_blender_vertical",
    ROOT / "tools/terrain/fit_dem_blender_vertical.py",
)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class DEMBlenderVerticalFitTests(unittest.TestCase):
    def test_inverse_xy_recovers_epsg_point(self):
        scale = 1.25
        theta = math.radians(30.0)
        tx, ty = 400.0, -200.0
        px, py = 1000.0, 2000.0
        c, s = math.cos(theta), math.sin(theta)
        bx = scale * (c * px - s * py) + tx
        by = scale * (s * px + c * py) + ty
        fit = {
            "scale_blender_units_per_meter": scale,
            "rotation_epsg3857_to_blender_deg": 30.0,
            "translation_blender": [tx, ty],
        }
        recovered = MODULE.inverse_xy((bx, by), fit)
        self.assertAlmostEqual(recovered[0], px, places=6)
        self.assertAlmostEqual(recovered[1], py, places=6)

    def test_fit_line_recovers_scale_and_offset(self):
        pairs = [(z, 1.5 * z + 7.0) for z in range(0, 100, 5)]
        result = MODULE.fit_line(pairs)
        self.assertAlmostEqual(result["scale_z_blender_units_per_dem_meter"], 1.5, places=9)
        self.assertAlmostEqual(result["z_offset_blender_units"], 7.0, places=9)
        self.assertAlmostEqual(result["rms_residual_blender_units"], 0.0, places=9)

    def test_robust_fit_removes_large_outlier(self):
        records = [
            {"dem_z_m": float(z), "blender_z": 1.0 * z + 10.0, "object_name": "terrain"}
            for z in range(60)
        ]
        records.append({"dem_z_m": 30.0, "blender_z": 1000.0, "object_name": "bad"})
        fit, kept, removed = MODULE.robust_vertical_fit(records, min_points=30, residual_floor=0.5, mad_multiplier=4.0)
        self.assertAlmostEqual(fit["scale_z_blender_units_per_dem_meter"], 1.0, places=6)
        self.assertAlmostEqual(fit["z_offset_blender_units"], 10.0, places=6)
        self.assertGreaterEqual(len(removed), 1)
        self.assertEqual(len(kept), 60)

    def test_quality_checks_vertical_horizontal_scale_consistency(self):
        fit = {"scale_z_blender_units_per_dem_meter": 1.0, "rms_residual_blender_units": 0.2}
        self.assertEqual(MODULE.quality(fit, 300, 1.0), "strong_candidate")
        self.assertEqual(MODULE.quality(fit, 300, 3.0), "insufficient")

    def test_cli_reprova_entrada_e_limiares_invalidos_sem_escrever(self):
        script = ROOT / "tools/terrain/fit_dem_blender_vertical.py"
        samples = json.dumps({
            "schema": "bay-of-all-saints/blender-terrain-samples-v1",
            "objects": [{"object_name": "terrain",
                         "points_world": [[float(i), 0.0, float(i)] for i in range(60)]}],
        })
        fit = json.dumps({
            "quality": "candidate",
            "robust_fit": {"scale_blender_units_per_meter": 1.0,
                           "rotation_epsg3857_to_blender_deg": 0.0,
                           "translation_blender": [0.0, 0.0]},
        })
        casos = [
            # quality duplicada: a última vencia e aprovava fit fraco
            (samples, '{"quality":"weak","quality":"candidate","robust_fit":{'
                      '"scale_blender_units_per_meter":1,'
                      '"rotation_epsg3857_to_blender_deg":0,'
                      '"translation_blender":[0,0]}}', []),
            ("[]", fit, []),
            (samples.replace("0.0, 0.0, 0.0", "NaN, 0.0, 0.0", 1), fit, []),
            (samples, fit.replace('"scale_blender_units_per_meter": 1.0',
                                  '"scale_blender_units_per_meter": true'), []),
            (samples, fit, ["--residual-floor", "inf"]),
            (samples, fit, ["--mad-multiplier", "nan"]),
            (samples, fit, ["--min-points", "1"]),
            (samples, fit, ["--top-outliers", "-1"]),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            amostras, ajuste, saida = base / "samples.json", base / "fit.json", base / "out.json"
            for texto_samples, texto_fit, extras in casos:
                amostras.write_text(texto_samples, encoding="utf-8")
                ajuste.write_text(texto_fit, encoding="utf-8")
                saida.write_text("sentinela", encoding="utf-8")
                proc = subprocess.run(
                    [sys.executable, str(script), "--samples", str(amostras),
                     "--fit", str(ajuste), "--dem", str(base / "x.tif"),
                     "--output", str(saida), *extras],
                    capture_output=True, text=True,
                )
                self.assertNotEqual(proc.returncode, 0, extras)
                self.assertNotIn("Traceback", proc.stderr, extras)
                self.assertEqual(saida.read_text(encoding="utf-8"), "sentinela", extras)
            # Entrada sã passa da fronteira (para no rasterio ausente ou
            # no DEM inexistente, nunca em reprovação da entrada).
            amostras.write_text(samples, encoding="utf-8")
            ajuste.write_text(fit, encoding="utf-8")
            proc = subprocess.run(
                [sys.executable, str(script), "--samples", str(amostras),
                 "--fit", str(ajuste), "--dem", str(base / "x.tif"),
                 "--output", str(saida)],
                capture_output=True, text=True,
            )
            self.assertNotIn("entrada inválida", proc.stderr)
            self.assertNotIn("fit XY precisa", proc.stderr)


if __name__ == "__main__":
    unittest.main()
