from __future__ import annotations

import importlib.util
import subprocess
import sys
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/world/run_structural_pipeline.py"
_spec = importlib.util.spec_from_file_location(
    "run_structural_pipeline", SCRIPT)
mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mod)


def _limiares(**kw):
    base = dict(min_anchors=4, max_residual=8.0, target_rms=3.0,
                boundary_margin_m=15.0, near_miss_m=1.5,
                dem_osm_minimum_margin_m=20.0)
    base.update(kw)
    return Namespace(**base)


class RunStructuralPipelineTests(unittest.TestCase):
    def test_artefato_valido_e_campo_objeto(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "fit.json"
            path.write_text('{"quality": "candidate", "summary": '
                            '{"review_items": 2}}', encoding="utf-8")
            doc = mod.ler_doc_objeto(path)
            self.assertEqual(doc["quality"], "candidate")
            self.assertEqual(
                mod.campo_objeto(doc, "summary", path)["review_items"], 2)
            self.assertEqual(mod.campo_objeto(doc, "target", path), {})
            with self.assertRaises(SystemExit):
                mod.campo_objeto({"target": []}, "target", path)

    def test_artefato_quebrado_reprova_nomeado(self):
        # "quality" duplicada fazia a última vencer e aprovava fit
        # fraco no gate; idem status da cobertura. NaN atravessava e
        # raiz lista crashava com AttributeError opaco.
        casos = (
            '{"quality": "weak", "quality": "candidate"}',
            '{"status": "insufficient", "status": "ok"}',
            '{"quality": NaN}',
            '{"quality": 1e999}',
            '[]',
            '{quebrado',
        )
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "artefato.json"
            for texto in casos:
                path.write_text(texto, encoding="utf-8")
                with self.assertRaises(SystemExit, msg=texto) as ctx:
                    mod.ler_doc_objeto(path)
                self.assertIn("artefato inválido", str(ctx.exception))

    def test_limiares_absurdos_reprovam(self):
        mod.validar_limiares(_limiares())
        for kw in (dict(min_anchors=2), dict(max_residual=float("nan")),
                   dict(target_rms=float("inf")),
                   dict(boundary_margin_m=-1.0),
                   dict(near_miss_m=float("nan")),
                   dict(dem_osm_minimum_margin_m=float("nan"))):
            with self.assertRaises(SystemExit, msg=str(kw)):
                mod.validar_limiares(_limiares(**kw))

    def test_cli_limiar_nan_reprova_sem_criar_saida(self):
        with tempfile.TemporaryDirectory() as td:
            saida = Path(td) / "saida"
            p = subprocess.run(
                [sys.executable, str(SCRIPT), "--osm", "map.osm",
                 "--hints", "hints.json", "--max-residual", "nan",
                 "--output-dir", str(saida)],
                capture_output=True, text=True, timeout=30)
            self.assertNotEqual(p.returncode, 0)
            self.assertIn("--max-residual", p.stderr)
            self.assertNotIn("Traceback", p.stderr)
            self.assertFalse(saida.exists())

    def test_import_de_dentro_de_tools_world(self):
        p = subprocess.run(
            [sys.executable, "run_structural_pipeline.py", "--help"],
            cwd=ROOT / "tools/world", capture_output=True, text=True,
            timeout=30)
        self.assertEqual(p.returncode, 0, p.stderr)


if __name__ == "__main__":
    unittest.main()
