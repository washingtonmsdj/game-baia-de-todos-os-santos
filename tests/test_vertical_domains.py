from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "analyze_vertical_domains",
    ROOT / "tools/terrain/analyze_vertical_domains.py",
)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class VerticalDomainsTests(unittest.TestCase):
    def test_split_domains_keeps_bathymetry_separate(self):
        records = [
            {"dem_z_m": -877.0},
            {"dem_z_m": -0.1},
            {"dem_z_m": 0.0},
            {"dem_z_m": 12.0},
        ]
        below, land = MODULE.split_domains(records, 0.0)
        self.assertEqual([row["dem_z_m"] for row in below], [-877.0, -0.1])
        self.assertEqual([row["dem_z_m"] for row in land], [0.0, 12.0])

    def test_spatial_grid_flags_only_cells_above_review_threshold(self):
        fit = {
            "scale_z_blender_units_per_dem_meter": 1.0,
            "z_offset_blender_units": 0.0,
        }
        records = [
            {"epsg3857_xy": [10.0, 10.0], "dem_z_m": 10.0, "blender_z": 10.5},
            {"epsg3857_xy": [20.0, 20.0], "dem_z_m": 11.0, "blender_z": 11.2},
            {"epsg3857_xy": [110.0, 10.0], "dem_z_m": 10.0, "blender_z": 20.0},
            {"epsg3857_xy": [120.0, 20.0], "dem_z_m": 11.0, "blender_z": 21.0},
        ]
        cells, review = MODULE.spatial_grid(
            records,
            fit,
            grid_size_m=100.0,
            review_median_abs_residual=5.0,
            min_cell_samples=2,
        )
        self.assertEqual(len(cells), 2)
        self.assertEqual(len(review), 1)
        self.assertEqual(review[0]["grid_index"], [1, 0])
        self.assertGreaterEqual(review[0]["residual_median_abs"], 5.0)

    def test_fit_records_recovers_simple_land_fit(self):
        records = []
        for index in range(60):
            dem = float(index)
            records.append({"dem_z_m": dem, "blender_z": dem + 2.0})
        result = MODULE.fit_records(
            records,
            horizontal_scale=1.0,
            min_points=50,
            residual_floor=0.75,
            mad_multiplier=4.0,
        )
        self.assertIn(result["quality"], {"candidate", "strong_candidate"})
        self.assertAlmostEqual(result["fit"]["scale_z_blender_units_per_dem_meter"], 1.0, places=6)
        self.assertAlmostEqual(result["fit"]["z_offset_blender_units"], 2.0, places=6)

    def test_cli_reprova_entrada_e_limiares_invalidos_sem_escrever(self):
        script = ROOT / "tools/terrain/analyze_vertical_domains.py"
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
            (samples, fit, ["--grid-size-m", "nan"]),
            (samples, fit, ["--sea-level-m", "inf"]),
            (samples, fit, ["--residual-floor", "inf"]),
            (samples, fit, ["--review-median-abs-residual", "inf"]),
            (samples, fit, ["--min-points", "1"]),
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
