from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/terrain/build_coastal_dem_grid_b48.py"
_spec = importlib.util.spec_from_file_location(
    "build_coastal_dem_grid_b48", SCRIPT)
mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mod)

FIT = {"robust_fit": {"scale_blender_units_per_meter": 1.0,
                      "rotation_epsg3857_to_blender_deg": 0.0,
                      "translation_blender": [0.0, 0.0]}}
STRUCT = {"features": [{"osm_id": 354138561,
                        "blender_xy": [[-400, -510], [-400, 10]]}]}


class CoastalDemGridB48Tests(unittest.TestCase):
    def test_valido_exato_e_sha_do_arquivo_amostrado(self):
        fit = mod.validar_fit(FIT)
        shore = mod.extrair_shore(STRUCT)
        out = mod.construir_grade(fit, shore, "abc123", lambda ex, ey: 5.0)
        self.assertEqual(out["dem_sha256"], "abc123")
        self.assertIs(out["absolute_vertical_authorized"], False)
        self.assertTrue(out["grid_points"])
        self.assertTrue(all(r["dem_z"] == 5.0
                            for r in out["grid_points"]))
        self.assertTrue(all(-400 <= r["xy"][0] < -260
                            for r in out["grid_points"]))

    def test_quebrado_reprova_nomeado(self):
        # Sonda 18/12: ponto NaN/true era coagido por float() e
        # saía literal na grade; escala bool/texto idem.
        casos_fit = (
            {},
            {"robust_fit": {**FIT["robust_fit"],
                            "scale_blender_units_per_meter": True}},
            {"robust_fit": {**FIT["robust_fit"],
                            "scale_blender_units_per_meter": "1"}},
            {"robust_fit": {**FIT["robust_fit"],
                            "scale_blender_units_per_meter": 0}},
            {"robust_fit": {**FIT["robust_fit"],
                            "rotation_epsg3857_to_blender_deg":
                            float("inf")}},
            {"robust_fit": {**FIT["robust_fit"],
                            "translation_blender": [0, True]}},
        )
        for doc in casos_fit:
            with self.assertRaises(SystemExit, msg=repr(doc)):
                mod.validar_fit(doc)
        casos_struct = (
            {"features": []},
            {"features": [{"osm_id": 354138561,
                           "blender_xy": [["nan", True], [-400, 0]]}]},
            {"features": [{"osm_id": 354138561,
                           "blender_xy": [[float("nan"), 0], [-400, 0]]}]},
            {"features": [{"osm_id": 354138561,
                           "blender_xy": [[-400, 0]]}]},
        )
        for doc in casos_struct:
            with self.assertRaises(SystemExit, msg=repr(doc)):
                mod.extrair_shore(doc)
        with self.assertRaises(SystemExit):  # grade vazia sem crash
            mod.construir_grade(mod.validar_fit(FIT),
                                mod.extrair_shore(STRUCT), "x",
                                lambda ex, ey: None)

    def _raiz(self, td, fit_texto, struct_texto):
        root = Path(td)
        base = root / "artifacts/structural-pipeline/mvp-centro-lacerda"
        base.mkdir(parents=True)
        (base / "georef_fit.json").write_text(fit_texto, encoding="utf8")
        (base / "structural_reference.json").write_text(
            struct_texto, encoding="utf8")
        saida = root / "artifacts/waterfront/coastal_dem_grid_b48.json"
        saida.parent.mkdir(parents=True)
        saida.write_text("sentinela", encoding="utf8")
        dem = root / "terrain.tif"
        dem.write_bytes(b"dem-falso")
        return root, saida, dem

    def test_cli_valido_e_duplicada_sem_escrever(self):
        with tempfile.TemporaryDirectory() as td:
            root, saida, dem = self._raiz(
                td, json.dumps(FIT), json.dumps(STRUCT))
            self.assertEqual(
                mod.main(root, dem=dem, amostrar=lambda ex, ey: 7.5), 0)
            doc = json.loads(saida.read_text(encoding="utf8"))
            self.assertEqual(
                doc["dem_sha256"],
                hashlib.sha256(b"dem-falso").hexdigest())
            self.assertTrue(doc["grid_points"])
        # Escala duplicada fazia a última (99) vencer em silêncio.
        with tempfile.TemporaryDirectory() as td:
            root, saida, dem = self._raiz(
                td,
                '{"robust_fit":{"scale_blender_units_per_meter":1,'
                '"scale_blender_units_per_meter":99,'
                '"rotation_epsg3857_to_blender_deg":0,'
                '"translation_blender":[0,0]}}',
                json.dumps(STRUCT))
            with self.assertRaises(SystemExit):
                mod.main(root, dem=dem, amostrar=lambda ex, ey: 7.5)
            self.assertEqual(saida.read_text(encoding="utf8"), "sentinela")
        with tempfile.TemporaryDirectory() as td:
            root, saida, dem = self._raiz(
                td, json.dumps(FIT),
                '{"features":[{"osm_id":354138561,'
                '"blender_xy":[[NaN,0],[-400,0]]}]}')
            with self.assertRaises(SystemExit):
                mod.main(root, dem=dem, amostrar=lambda ex, ey: 7.5)
            self.assertEqual(saida.read_text(encoding="utf8"), "sentinela")

    def test_fallback_import_de_dentro_de_tools_terrain(self):
        p = subprocess.run(
            [sys.executable, "-c",
             "import build_coastal_dem_grid_b48 as m; "
             "print(m.SPACING_M)"],
            cwd=SCRIPT.parent, capture_output=True, text=True, timeout=30)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(p.stdout.strip(), "10.0")


if __name__ == "__main__":
    unittest.main()
