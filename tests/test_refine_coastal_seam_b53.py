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
SCRIPT = ROOT / "tools/terrain/refine_coastal_seam_b53.py"
_spec = importlib.util.spec_from_file_location(
    "refine_coastal_seam_b53", SCRIPT)
mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mod)

CONTROLES = {"rows": [{"x": -284, "y": -280, "z": 12},
                      {"x": -284, "y": -278, "z": 8}]}


def grade():
    gx = np.arange(-328.0, -279.0, 2.0)
    gy = np.arange(-282.0, -275.0, 2.0)
    ny, nx = len(gy), len(gx)
    return {
        "gx": gx, "gy": gy,
        "H": np.full((ny, nx), 10.0),
        "mask": np.ones((ny, nx), dtype=bool),
        "surface": np.ones((ny - 1, nx - 1), dtype=np.int8),
        "underwater": np.ones((ny - 1, nx - 1), dtype=np.int8),
        "waymap": np.full((ny, nx), 7, dtype=np.int64),
    }


class RefineCoastalSeamB53Tests(unittest.TestCase):
    def test_valido_exato(self):
        gx, gy, H, mask, surface, under, waymap = \
            mod.validar_grade(grade())
        ctrl = {(-284.0, -280.0): 12.0, (-284.0, -278.0): 8.0}
        meta = mod.refinar(gx, gy, H, mask, surface, under, waymap, ctrl)
        self.assertEqual(meta["hard_controls_applied"], 2)
        self.assertEqual(meta["max_boundary_error_before_m"], 2.0)
        self.assertEqual(meta["median_boundary_error_before_m"], 2.0)
        self.assertEqual(meta["max_boundary_error_after_m"], 0.0)
        ib = list(gx).index(-284.0)
        self.assertEqual(H[1, ib], 12.0)          # hard-boundary
        self.assertEqual(H[1, list(gx).index(-304.0)], 11.0)  # blend 50%
        self.assertEqual(H[1, list(gx).index(-324.0)], 10.0)  # oeste intacto
        self.assertFalse(mask[1, ib + 1])         # leste cortado
        self.assertTrue(np.isnan(H[1, ib + 1]))
        self.assertEqual(waymap[1, ib + 1], 0)
        self.assertTrue(mask[0, ib + 1])          # y<-280 não corta
        self.assertEqual(H[0, ib + 1], 10.0)

    def test_controles_quebrados_reprovam(self):
        # Sonda 18/12: z duplicado/NaN vencia, texto/bool era
        # coagido por float() e controle duplicado sobrescrevia.
        textos = (
            '{"rows":[{"x":-284,"y":-280,"z":1,"z":99}]}',
            '{"rows":[{"x":-284,"y":-280,"z":NaN}]}',
            '{"rows":[{"x":"-284","y":true,"z":"5"}]}',
            '{"rows":[{"x":-284,"y":-280,"z":1},'
            '{"x":-284,"y":-280,"z":99}]}',
            '{"rows":[]}',
            '{"rows":{}}',
            '[]',
        )
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "controles.json"
            for texto in textos:
                path.write_text(texto, encoding="utf8")
                with self.assertRaises(SystemExit, msg=texto):
                    mod.ler_controles(path)
            path.write_text(json.dumps(CONTROLES), encoding="utf8")
            self.assertEqual(mod.ler_controles(path),
                             {(-284.0, -280.0): 12.0,
                              (-284.0, -278.0): 8.0})

    def test_grade_quebrada_reprova(self):
        casos = []
        d = grade(); d["H"] = np.ones((2, 2)); casos.append(d)
        d = grade(); d["gx"] = d["gx"] * 2; casos.append(d)  # passo 4 m
        d = grade(); d["H"][0, 0] = np.nan; casos.append(d)  # NaN na máscara
        d = grade(); del d["waymap"]; casos.append(d)
        d = grade(); d["mask"] = d["mask"].astype(np.int8); casos.append(d)
        for d in casos:
            with self.assertRaises(SystemExit):
                mod.validar_grade(d)

    def _raiz(self, td, controles_texto):
        root = Path(td)
        base = root / "artifacts/waterfront"
        base.mkdir(parents=True)
        (base / "coastal_seam_controls_b52.json").write_text(
            controles_texto, encoding="utf8")
        np.savez_compressed(
            base / "coastal_integrated_surface_b52.npz", **grade())
        saidas = [base / "coastal_integrated_surface_b53.npz",
                  base / "coastal_integrated_surface_b53.json"]
        for saida in saidas:
            saida.write_text("sentinela", encoding="utf8")
        return root, saidas

    def test_main_valido_e_duplicada_sem_escrever(self):
        with tempfile.TemporaryDirectory() as td:
            root, saidas = self._raiz(td, json.dumps(CONTROLES))
            self.assertEqual(mod.main(root), 0)
            meta = json.loads(saidas[1].read_text(encoding="utf8"))
            self.assertEqual(meta["hard_controls_applied"], 2)
            with np.load(saidas[0]) as d:
                self.assertFalse(d["mask"][1, -1])
        with tempfile.TemporaryDirectory() as td:
            root, saidas = self._raiz(
                td, '{"rows":[{"x":-284,"y":-280,"z":1,"z":99}]}')
            with self.assertRaises(SystemExit):
                mod.main(root)
            for saida in saidas:
                self.assertEqual(saida.read_text(encoding="utf8"),
                                 "sentinela")

    def test_fallback_import_de_dentro_de_tools_terrain(self):
        p = subprocess.run(
            [sys.executable, "-c",
             "import refine_coastal_seam_b53 as m; print(m.BOUNDARY_X)"],
            cwd=SCRIPT.parent, capture_output=True, text=True, timeout=30)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(p.stdout.strip(), "-284.0")


if __name__ == "__main__":
    unittest.main()
