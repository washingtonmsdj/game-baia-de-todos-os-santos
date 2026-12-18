from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/blender/import_structural_reference.py"

# O script roda dentro do Blender; fora dele, bpy falso basta para
# exercitar o loader (a cena não é tocada nestes testes).
sys.modules.setdefault("bpy", types.ModuleType("bpy"))
SPEC = importlib.util.spec_from_file_location(
    "import_structural_reference", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)

SCHEMA = "bay-of-all-saints/blender-structure-reference-v2"
VALIDO = json.dumps({
    "schema": SCHEMA,
    "fit_quality": "candidate",
    "features": [{
        "layer": "roads", "closed": False,
        "blender_xy": [[0, 0], [10.5, -2]],
    }],
})


def _carregar(texto: str):
    with tempfile.TemporaryDirectory() as td:
        path = Path(td) / "structural_reference.json"
        path.write_text(texto, encoding="utf-8")
        return MODULE.carregar_referencia(str(path))


class ImportStructuralReferenceTests(unittest.TestCase):
    def test_valido_carrega_exato(self):
        payload = _carregar(VALIDO)
        self.assertEqual(payload["fit_quality"], "candidate")
        self.assertEqual(payload["features"][0]["blender_xy"],
                         [[0, 0], [10.5, -2]])

    def test_json_estrito_e_forma_reprovam_nomeados(self):
        # Duplicada aprovava schema/fit que a primeira declaração
        # reprovava, NaN entrava na spline/índice, closed:"false"
        # fechava spline aberta e raiz lista crashava opaco (18/12).
        quebrados = [
            '{"schema":"lixo","schema":"%s","features":[]}' % SCHEMA,
            '{"schema":"%s","fit_quality":"weak",'
            '"fit_quality":"candidate","features":[]}' % SCHEMA,
            '{"schema":"%s","features":[{"layer":"roads",'
            '"blender_xy":[[0,0],[NaN,1]]}]}' % SCHEMA,
            "[]",
            '{"schema":"%s","features":{}}' % SCHEMA,
            '{"schema":"%s","features":[{"layer":"roads",'
            '"closed":"false","blender_xy":[[0,0],[1,1]]}]}' % SCHEMA,
            '{"schema":"%s","features":[{"layer":"roads",'
            '"blender_xy":[[0,0],["2",true]]}]}' % SCHEMA,
            '{"schema":"%s","features":[{"layer":123,'
            '"blender_xy":[[0,0],[1,1]]}]}' % SCHEMA,
            '{"schema":"%s","fit_quality":123,"features":[]}' % SCHEMA,
        ]
        for texto in quebrados:
            with self.subTest(texto=texto):
                with self.assertRaises(RuntimeError):
                    _carregar(texto)

    def test_fallback_import_de_dentro_de_tools_blender(self):
        with tempfile.TemporaryDirectory() as td:
            ref = Path(td) / "structural_reference.json"
            ref.write_text(VALIDO, encoding="utf-8")
            codigo = (
                "import importlib.util, sys, types;"
                "sys.modules['bpy'] = types.ModuleType('bpy');"
                f"spec = importlib.util.spec_from_file_location('m', {str(SCRIPT)!r});"
                "m = importlib.util.module_from_spec(spec);"
                "spec.loader.exec_module(m);"
                f"print(m.carregar_referencia({str(ref)!r})['fit_quality'])"
            )
            proc = subprocess.run(
                [sys.executable, "-c", codigo], capture_output=True,
                text=True, timeout=30, cwd=ROOT / "tools/blender")
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual(proc.stdout.strip(), "candidate")


if __name__ == "__main__":
    unittest.main()
