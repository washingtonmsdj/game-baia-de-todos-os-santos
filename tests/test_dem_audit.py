from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("audit_dem", ROOT / "tools/terrain/audit_dem.py")
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class DEMAuditTests(unittest.TestCase):
    def test_parse_gdalinfo_json(self):
        payload = {
            "driverShortName": "GTiff",
            "size": [1024, 512],
            "geoTransform": [100.0, 2.0, 0.0, 200.0, 0.0, -2.0],
            "cornerCoordinates": {
                "lowerLeft": [100.0, -824.0],
                "upperRight": [2148.0, 200.0],
            },
            "coordinateSystem": {"wkt": "PROJCRS[\"WGS 84 / Pseudo-Mercator\",ID[\"EPSG\",3857]]"},
            "bands": [{
                "type": "Float32",
                "noDataValue": -9999.0,
                "metadata": {"": {
                    "STATISTICS_MINIMUM": "1.5",
                    "STATISTICS_MAXIMUM": "82.0",
                    "STATISTICS_MEAN": "20.0",
                    "STATISTICS_STDDEV": "10.0",
                }},
            }],
        }
        result = MODULE.parse_gdalinfo_json(payload)
        self.assertEqual(result["driver"], "GTiff")
        self.assertEqual(result["width"], 1024)
        self.assertEqual(result["height"], 512)
        self.assertEqual(result["pixel_size"], {"x": 2.0, "y": 2.0})
        self.assertEqual(result["nodata"], [-9999.0])
        self.assertIn("3857", result["crs"])
        self.assertEqual(result["vertical_statistics"]["minimum_m"], 1.5)
        self.assertEqual(result["vertical_statistics"]["maximum_m"], 82.0)

    def test_projected_extent(self):
        meta = {"bounds": {"left": 100.0, "bottom": 200.0, "right": 3100.0, "top": 2200.0}}
        extent = MODULE.projected_extent(meta)
        self.assertEqual(extent["width_m_projected"], 3000.0)
        self.assertEqual(extent["height_m_projected"], 2000.0)
        self.assertEqual(extent["area_m2_projected"], 6_000_000.0)

    def test_gdal_statistics_absent_is_none(self):
        self.assertIsNone(MODULE.gdal_band_statistics({"type": "Float32"}))

    def test_gdalinfo_quebrado_reprova_nomeado(self):
        # Sonda 18/12: estrutura quebrada crashava opaco e stats
        # "nan"/"inf" saíam literais no relatório.
        for payload in ({"size": [10]}, {"size": "ab", "bands": "x"},
                        {"geoTransform": [0, "1", 0, 0, 0, -1]},
                        {"bands": [None]},
                        {"cornerCoordinates": {"lowerLeft": [0]}},
                        {"bands": [{"noDataValue": float("nan")}]},
                        ["nao-objeto"]):
            with self.assertRaises(ValueError, msg=repr(payload)):
                MODULE.parse_gdalinfo_json(payload)
        banda = {"metadata": {"": {"STATISTICS_MINIMUM": "nan",
                                   "STATISTICS_MAXIMUM": "inf"}}}
        self.assertIsNone(MODULE.gdal_band_statistics(banda))

    def test_projected_extent_so_numero_finito(self):
        for bounds in ({"left": 0, "bottom": 0, "right": float("inf"), "top": 10},
                       {"left": "0", "bottom": True, "right": "10", "top": 10}):
            self.assertIsNone(MODULE.projected_extent({"bounds": bounds}))

    def test_cli_gdalinfo_estrito_sem_escrever(self):
        # gdalinfo falso: duplicada/NaN reprovam sem traceback e sem
        # tocar a saída; válido gera relatório parseável.
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            dem = base / "terrain.tif"; dem.write_bytes(b"fake")
            saida = base / "out.json"; saida.write_text("sentinela")
            falso = base / "gdalinfo"
            env = {**os.environ, "PATH": f"{base}{os.pathsep}{os.environ['PATH']}"}
            # rasterio, se presente, tem precedência: força ausência
            # bloqueando o import via PYTHONPATH com módulo que falha.
            bloqueio = base / "bloqueio"; bloqueio.mkdir()
            (bloqueio / "rasterio.py").write_text("raise ImportError('sem rasterio')\n")
            env["PYTHONPATH"] = str(bloqueio)
            def rodar(corpo):
                falso.write_text("#!/bin/sh\ncat <<'EOF'\n" + corpo + "\nEOF\n")
                falso.chmod(0o755)
                return subprocess.run(
                    [sys.executable, str(ROOT / "tools/terrain/audit_dem.py"),
                     "--dem", str(dem), "--output", str(saida)],
                    capture_output=True, text=True, env=env)
            valido = json.dumps({"driverShortName": "GTiff", "size": [10, 10],
                "geoTransform": [0, 1, 0, 0, 0, -1],
                "cornerCoordinates": {"lowerLeft": [0, 0], "upperRight": [10, 10]},
                "coordinateSystem": {"wkt": "EPSG:3857"},
                "bands": [{"type": "Float32", "noDataValue": -9999.0}]})
            proc = rodar(valido)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual(json.loads(saida.read_text())["metadata"]["driver"], "GTiff")
            for corpo in ('{"driverShortName":"GTiff","driverShortName":"PNG"}',
                          '{"size":[10,10],"cornerCoordinates":{"lowerLeft":[0,NaN],"upperRight":[10,10]}}'):
                saida.write_text("sentinela")
                proc = rodar(corpo)
                self.assertNotEqual(proc.returncode, 0, corpo)
                self.assertNotIn("Traceback", proc.stderr)
                self.assertEqual(saida.read_text(), "sentinela")


if __name__ == "__main__":
    unittest.main()
