from __future__ import annotations

import json
import math
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/world/extract_glb_footprints.py"
VERTICES = [(0, 0, 0), (10, 0, 0), (10, 0, 10), (0, 0, 10)]


def _glb(json_text: str, vertices=VERTICES) -> bytes:
    binbuf = b"".join(struct.pack("<3f", *v) for v in vertices)
    jb = json_text.encode("utf-8")
    jb += b" " * (-len(jb) % 4)
    bb = binbuf + b"\0" * (-len(binbuf) % 4)
    return (
        b"glTF"
        + struct.pack("<II", 2, 12 + 8 + len(jb) + 8 + len(bb))
        + struct.pack("<I4s", len(jb), b"JSON") + jb
        + struct.pack("<I4s", len(bb), b"BIN\0") + bb
    )


def _doc(nodes: str) -> str:
    return (
        '{"asset":{"version":"2.0"},"nodes":' + nodes + ','
        '"meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],'
        '"accessors":[{"bufferView":0,"componentType":5126,'
        '"count":4,"type":"VEC3"}],'
        '"bufferViews":[{"buffer":0,"byteLength":48}],'
        '"buffers":[{"byteLength":48}]}'
    )


VALIDO = _doc('[{"name":"OSM | predio","mesh":0}]')


def _run(folder: Path, cwd: Path | None = None):
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--root", str(folder),
         "--glb", "x.glb", "--output", "out.json"],
        capture_output=True, text=True, timeout=30, cwd=cwd)


class ExtractGlbFootprintsTests(unittest.TestCase):
    def test_valido_gera_candidato_aprovado_false(self):
        with tempfile.TemporaryDirectory() as td:
            folder = Path(td)
            (folder / "x.glb").write_bytes(_glb(VALIDO))
            p = _run(folder)
            self.assertEqual(p.returncode, 0, p.stderr)
            doc = json.loads((folder / "out.json").read_text("utf-8"))
            self.assertFalse(doc["approved"])
            self.assertEqual(doc["count"], 1)
            self.assertEqual(doc["footprints"][0]["area_m2"], 100.0)
            self.assertEqual(doc["footprints"][0]["y_min"], 0.0)

    def test_glb_quebrado_reprova_sem_escrever(self):
        # "nodes" duplicado fazia a última lista vencer e translação
        # NaN saía literal no ring/área; vértice binário NaN/Infinity
        # idem (sonda 18/12). Sentinela tem de sobreviver.
        casos = {
            "nodes-duplicado": (
                VALIDO.replace('"nodes":[{', '"nodes":[],"nodes":[{', 1),
                VERTICES),
            "translacao-nan": (
                _doc('[{"name":"OSM | predio","mesh":0,'
                     '"translation":[NaN,0,0]}]'),
                VERTICES),
            "raiz-lista": ("[]", VERTICES),
            "vertice-nan": (
                VALIDO,
                [(math.nan, 0, 0)] + VERTICES[1:]),
            "vertice-infinito": (
                VALIDO,
                [(math.inf, 0, 0)] + VERTICES[1:]),
        }
        for nome, (texto, vertices) in casos.items():
            with tempfile.TemporaryDirectory() as td:
                folder = Path(td)
                (folder / "x.glb").write_bytes(_glb(texto, vertices))
                out = folder / "out.json"
                out.write_text("sentinela", encoding="utf-8")
                p = _run(folder)
                self.assertNotEqual(p.returncode, 0, nome)
                self.assertNotIn("Traceback", p.stderr, nome)
                self.assertIn("entrada inválida", p.stderr, nome)
                self.assertEqual(out.read_text("utf-8"), "sentinela", nome)

    def test_rodando_de_dentro_de_tools_world(self):
        # Fallback de import do parser estrito (script fora da raiz).
        with tempfile.TemporaryDirectory() as td:
            folder = Path(td)
            (folder / "x.glb").write_bytes(_glb(VALIDO))
            p = _run(folder, cwd=ROOT / "tools/world")
            self.assertEqual(p.returncode, 0, p.stderr)


if __name__ == "__main__":
    unittest.main()
