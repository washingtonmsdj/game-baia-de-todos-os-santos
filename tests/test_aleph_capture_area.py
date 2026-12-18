from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/aleph/capture_area.py"


def _fake_aleph(folder: Path, payload: str) -> Path:
    fake = folder / "aleph-falso"
    fake.write_text(
        f"#!{sys.executable}\nimport sys\nsys.stdout.write({payload!r})\n",
        encoding="utf-8")
    fake.chmod(0o755)
    return fake


def _run(td: Path, payload: str, cwd: Path | None = None):
    capture = td / "captura"
    capture.mkdir(parents=True, exist_ok=True)
    (capture / "manifest.json").write_text(json.dumps({
        "format": "aleph-python", "version": 3,
        "bounds": [-13, -38.6, -12.9, -38.4],
        "stages": [{"mode": "osm", "results": []}],
    }), encoding="utf-8")
    fake = _fake_aleph(td, payload.replace("__CAPTURA__", str(capture)))
    report = td / "reports" / "centro" / "source_summary.json"
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text("sentinela", encoding="utf-8")
    cmd = [sys.executable, str(SCRIPT), "--area-id", "centro",
           "--bbox", "-13", "-38.6", "-12.9", "-38.4",
           "--captures-root", str(td / "world-source"),
           "--reports-root", str(td / "reports"),
           "--aleph-bin", str(fake)]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30,
                          cwd=cwd)
    return proc, report


class AlephCaptureAreaTests(unittest.TestCase):
    def test_valido_gera_relatorio(self):
        with tempfile.TemporaryDirectory() as td:
            proc, report = _run(
                Path(td), '{"folder":"__CAPTURA__","status":"ok"}')
            self.assertEqual(proc.returncode, 0, proc.stderr)
            doc = json.loads(report.read_text(encoding="utf-8"))
            self.assertEqual(doc["area_id"], "centro")
            self.assertEqual(doc["capture_result"]["status"], "ok")
            self.assertEqual(
                [x["fonte"] for x in doc["politicas_de_uso"]],
                ["osm", "terrain"])

    def test_saida_quebrada_reprova_sem_escrever(self):
        # "folder" duplicado fazia a última pasta vencer, NaN atravessava
        # para o relatório e folder numérico/lista quebrava com TypeError
        # fora do except (sonda 18/12).
        casos = {
            "folder-duplicado":
                '{"folder":"/tmp/primeira","folder":"__CAPTURA__"}',
            "nan": '{"folder":"__CAPTURA__","score":NaN}',
            "folder-numero": '{"folder":123}',
            "folder-lista": '{"folder":["__CAPTURA__"]}',
            "folder-vazio": '{"folder":"  "}',
            "raiz-lista": "[]",
        }
        for nome, payload in casos.items():
            with tempfile.TemporaryDirectory() as td:
                proc, report = _run(Path(td), payload)
                self.assertNotEqual(proc.returncode, 0, nome)
                self.assertNotIn("Traceback", proc.stderr, nome)
                self.assertEqual(report.read_text(encoding="utf-8"),
                                 "sentinela", nome)

    def test_rodando_de_dentro_de_tools_aleph(self):
        # Fallback de import do parser estrito (script fora da raiz).
        with tempfile.TemporaryDirectory() as td:
            proc, _ = _run(Path(td), '{"folder":"__CAPTURA__"}',
                           cwd=ROOT / "tools/aleph")
            self.assertEqual(proc.returncode, 0, proc.stderr)


if __name__ == "__main__":
    unittest.main()
