from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/aleph/inspect_capture.py"
BOUNDS = "[-13,-38.6,-12.9,-38.4]"


def _run(folder: Path, output: Path | None = None,
         cwd: Path | None = None) -> subprocess.CompletedProcess:
    cmd = [sys.executable, str(SCRIPT), str(folder)]
    if output is not None:
        cmd += ["--output", str(output)]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=30,
                          cwd=cwd)


def _manifest(folder: Path, txt: str) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "manifest.json").write_text(txt, encoding="utf-8")


class AlephInspectCaptureTests(unittest.TestCase):
    def test_valido_declara_politicas(self):
        with tempfile.TemporaryDirectory() as td:
            folder = Path(td) / "captura"
            _manifest(folder, json.dumps({
                "format": "aleph-python", "version": 3,
                "bounds": [-13, -38.6, -12.9, -38.4],
                "stages": [{"mode": "osm", "results": []},
                           {"mode": "satellite", "results": []}],
            }))
            p = _run(folder)
            self.assertEqual(p.returncode, 0, p.stderr)
            doc = json.loads(p.stdout)
            self.assertEqual(
                [x["fonte"] for x in doc["politicas_de_uso"]],
                ["osm", "terrain", "satellite"])
            self.assertEqual(
                doc["politicas_de_uso"][2]["classe_uso"],
                "PROIBIDO_PRODUCAO")
            self.assertEqual(doc["warnings"], [])

    def test_manifesto_quebrado_reprova_sem_escrever(self):
        # "stages" duplicado apagava o estágio satellite e a política
        # PROIBIDO_PRODUCAO sumia do resumo; NaN em options/grid saía
        # literal no JSON; bounds bool/texto eram coagidos (sonda 18/12).
        base = ('{"format":"aleph-python","version":3,"bounds":'
                + BOUNDS + ',%s}')
        casos = {
            "stages-duplicado": base % (
                '"stages":[{"mode":"satellite","results":[]}],'
                '"stages":[{"mode":"osm","results":[]}]'),
            "format-duplicado": (
                '{"format":"outro","format":"aleph-python","version":3,'
                '"bounds":' + BOUNDS + ',"stages":[]}'),
            "nan-options": base % (
                '"stages":[{"mode":"osm","grid":NaN,"results":[]}],'
                '"options":{"zoom":NaN}'),
            "bounds-texto": (
                '{"format":"aleph-python","version":3,'
                '"bounds":["-13","-38.6","-12.9","-38.4"],"stages":[]}'),
            "bounds-bool": (
                '{"format":"aleph-python","version":3,'
                '"bounds":[true,-38.6,2,-38.4],"stages":[]}'),
            "raiz-lista": "[]",
        }
        for nome, txt in casos.items():
            with tempfile.TemporaryDirectory() as td:
                folder = Path(td) / "captura"
                _manifest(folder, txt)
                out = Path(td) / "source_summary.json"
                out.write_text("sentinela", encoding="utf-8")
                p = _run(folder, out)
                self.assertNotEqual(p.returncode, 0, nome)
                self.assertNotIn("Traceback", p.stderr, nome)
                self.assertEqual(out.read_text(encoding="utf-8"),
                                 "sentinela", nome)

    def test_rodando_de_dentro_de_tools_aleph(self):
        # Fallback de import do parser estrito (script fora da raiz).
        with tempfile.TemporaryDirectory() as td:
            folder = Path(td) / "captura"
            _manifest(folder, json.dumps({
                "format": "aleph-python", "version": 3,
                "bounds": [-13, -38.6, -12.9, -38.4], "stages": [],
            }))
            p = _run(folder, cwd=ROOT / "tools/aleph")
            self.assertEqual(p.returncode, 0, p.stderr)


if __name__ == "__main__":
    unittest.main()
