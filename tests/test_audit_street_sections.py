from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/world/audit_street_sections.py"
QUAD = {"role": "road",
        "positions": [-10, 0, -10, 30, 0, -10, 30, 0, 10, -10, 0, 10],
        "indices": [0, 1, 2, 0, 2, 3]}


def _fixture(root: Path, slice_txt: str | None = None) -> None:
    sp = root / "prototypes/threejs-water-lab/public/data"
    sp.mkdir(parents=True)
    ap = root / "world/areas/mvp-centro-lacerda/authored-streets"
    ap.mkdir(parents=True)
    sl = {"surfaces": [QUAD],
          "routes": [{"id": "r1", "edge_ids": ["e1"],
                      "points": [[0, 0, 0], [20, 0, 0]]}]}
    (sp / "urban_slice.json").write_text(slice_txt or json.dumps(sl),
                                         encoding="utf-8")
    au = {"meshes": [dict(QUAD, layer="visual", role="carriageway")],
          "stats": {"triangles_visual_total": 2,
                    "triangles_collision_total": 0,
                    "visual_materials": 1}}
    (ap / "chile-ajuda-vassouras.json").write_text(json.dumps(au),
                                                   encoding="utf-8")


def _run(root: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--root", str(root), *args],
        capture_output=True, text=True, timeout=30)


class AuditStreetSectionsTests(unittest.TestCase):
    def test_valido_gera_relatorio(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            _fixture(root)
            p = _run(root, "--output", "out.json")
            self.assertEqual(p.returncode, 0, p.stderr)
            doc = json.loads((root / "out.json").read_text(encoding="utf-8"))
            self.assertGreater(doc["before"]["summary"]["cuts"], 0)

    def test_step_absurdo_reprova_sem_escrever(self):
        # step 0 prendia o laço de cortes para sempre; inf/nan
        # aprovava auditoria vazia (sonda 18/12).
        for step in ("0", "-1", "inf", "nan"):
            with tempfile.TemporaryDirectory() as td:
                root = Path(td)
                _fixture(root)
                (root / "out.json").write_text("sentinela", encoding="utf-8")
                p = _run(root, "--step", step, "--output", "out.json")
                self.assertNotEqual(p.returncode, 0, step)
                self.assertIn("--step inválido", p.stderr)
                self.assertEqual(
                    (root / "out.json").read_text(encoding="utf-8"),
                    "sentinela")

    def test_entrada_quebrada_reprova_sem_escrever(self):
        casos = {
            "duplicada": ('{"surfaces":[],"surfaces":[' + json.dumps(QUAD) +
                          '],"routes":[]}'),
            "nan": '{"surfaces":[],"routes":[{"id":"r","points":'
                   '[[0,0,NaN],[20,0,0]]}]}',
            "raiz-lista": "[]",
        }
        for nome, txt in casos.items():
            with tempfile.TemporaryDirectory() as td:
                root = Path(td)
                _fixture(root, txt)
                (root / "out.json").write_text("sentinela", encoding="utf-8")
                p = _run(root, "--output", "out.json")
                self.assertNotEqual(p.returncode, 0, nome)
                self.assertIn("entrada inválida", p.stderr, nome)
                self.assertNotIn("Traceback", p.stderr, nome)
                self.assertEqual(
                    (root / "out.json").read_text(encoding="utf-8"),
                    "sentinela")


if __name__ == "__main__":
    unittest.main()
