from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/terrain/build_coastal_integrated_surface_b52.py"
_spec = importlib.util.spec_from_file_location(
    "build_coastal_integrated_surface_b52", SCRIPT)
mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mod)

ROAD = {"osm_way_id": 123, "role": "road_driveable",
        "gameplay_width_m": 5.0,
        "blender_xy": [[-400, -100], [-300, -100]]}
CONTRACT = {"roads": [ROAD]}
FIT = {"robust_fit": {"scale_blender_units_per_meter": 1.0,
                      "rotation_epsg3857_to_blender_deg": 0.0,
                      "translation_blender": [0.0, 0.0]}}
SHORE = [[-550, -500 + i * 10] for i in range(48)]
STRUCT = {"features": [{"osm_id": 354138561, "blender_xy": SHORE}]}


def amostrar_lote(coords):
    return np.full(len(coords), 5.0)


class CoastalIntegratedSurfaceB52Tests(unittest.TestCase):
    def _raiz(self, td, contract_texto=None, seam_texto='{"rows": []}'):
        root = Path(td)

        def gravar(rel, texto):
            p = root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(texto, encoding="utf8")

        gravar("world/areas/mvp-centro-lacerda/coastal-gameplay-b51.json",
               contract_texto or json.dumps(CONTRACT))
        base = "artifacts/structural-pipeline/mvp-centro-lacerda"
        gravar(f"{base}/georef_fit.json", json.dumps(FIT))
        gravar(f"{base}/structural_reference.json", json.dumps(STRUCT))
        gravar("docs/reports/blender/coastal_terrain_r30b48.json",
               '{"local_vertical_offset_m": 0}')
        gravar("artifacts/waterfront/coastal_seam_controls_b52.json",
               seam_texto)
        saida = root / "artifacts/waterfront/coastal_integrated_surface_b52.json"
        saida.write_text("sentinela", encoding="utf8")
        return root, saida

    def test_valido_exato(self):
        with tempfile.TemporaryDirectory() as td:
            root, saida = self._raiz(td)
            self.assertEqual(
                mod.main(root, amostrar_lote=amostrar_lote), 0)
            meta = json.loads(saida.read_text(encoding="utf8"))
            self.assertEqual(meta["schema"],
                             "boas/coastal-integrated-surface-b52-v1")
            self.assertGreater(meta["road_graph_nodes"], 0)
            self.assertGreater(meta["road_graph_edges"], 0)
            self.assertIs(meta["absolute_dem_vertical_approved"], False)
            npz = saida.with_suffix(".npz")
            with np.load(npz) as grade:
                self.assertEqual(grade["H"].shape, tuple(meta["shape"]))
                self.assertTrue(np.isfinite(
                    grade["H"][grade["mask"]]).all())

    def test_quebrado_reprova_nomeado_sem_escrever(self):
        # Sonda 18/12: "roads" duplicado fazia a última (vazia)
        # vencer e a superfície saía sem via nenhuma, rc 0.
        casos = (
            '{"roads": [' + json.dumps(ROAD) + '], "roads": []}',
            '{"roads": [{"osm_way_id": true, "role": "road_driveable",'
            ' "gameplay_width_m": 5,'
            ' "blender_xy": [[-400, -100], [-300, -100]]}]}',
            '{"roads": [{"osm_way_id": 123, "role": "vehicle",'
            ' "gameplay_width_m": 5,'
            ' "blender_xy": [[-400, -100], [-300, -100]]}]}',
            '{"roads": [{"osm_way_id": 123, "role": "walkable",'
            ' "gameplay_width_m": "5",'
            ' "blender_xy": [[-400, -100], [-300, -100]]}]}',
            '{"roads": [{"osm_way_id": 123, "role": "walkable",'
            ' "gameplay_width_m": 5,'
            ' "blender_xy": [[NaN, -100], [-300, -100]]}]}',
            json.dumps({"roads": [ROAD, ROAD]}),  # id duplicado
            '{"roads": []}',
        )
        for texto in casos:
            with tempfile.TemporaryDirectory() as td:
                root, saida = self._raiz(td, contract_texto=texto)
                with self.assertRaises(SystemExit, msg=texto):
                    mod.main(root, amostrar_lote=amostrar_lote)
                self.assertEqual(saida.read_text(encoding="utf8"),
                                 "sentinela")
                self.assertFalse(saida.with_suffix(".npz").exists())

    def test_costura_duplicada_e_offset_texto_reprovam(self):
        with tempfile.TemporaryDirectory() as td:
            root, saida = self._raiz(
                td, seam_texto='{"rows": [{"x": -300, "y": -100, "z": 1},'
                               ' {"x": -300, "y": -100, "z": 2}]}')
            with self.assertRaises(SystemExit):
                mod.main(root, amostrar_lote=amostrar_lote)
            self.assertEqual(saida.read_text(encoding="utf8"),
                             "sentinela")
        with self.assertRaises(SystemExit):
            mod.validar_offset({"local_vertical_offset_m": "0"})
        with self.assertRaises(SystemExit):
            mod.extrair_shore({"features": [
                {"osm_id": 354138561, "blender_xy": SHORE[:10]}]})

    def test_fallback_import_de_dentro_de_tools_terrain(self):
        p = subprocess.run(
            [sys.executable, "-c",
             "import build_coastal_integrated_surface_b52 as m; "
             "print(m.SHORELINE_OSM_WAY_ID)"],
            cwd=SCRIPT.parent, capture_output=True, text=True, timeout=30)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(p.stdout.strip(), "354138561")


if __name__ == "__main__":
    unittest.main()
