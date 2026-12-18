from __future__ import annotations

import json
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/world/audit_terrain_coast.py"
SURFACES = "prototypes/threejs-water-lab/public/data/official_surfaces.json"
GLB = ("prototypes/threejs-water-lab/public/assets/city/"
       "salvador_lacerda_mvp_r30a11_full.glb")
OUT = "docs/reports/terrain/terrain_coast_audit.json"


def _malha(y, nome="terreno"):
    return {"role": "terrain", "name": nome,
            "positions": [0, y, 0, 10, y, 0, 0, y, 10],
            "indices": [0, 1, 2]}


def _glb(path: Path, doc_txt: str | None = None) -> None:
    doc = doc_txt or json.dumps(
        {"asset": {"version": "2.0"}, "nodes": [], "meshes": [],
         "accessors": [], "bufferViews": []})
    j = doc.encode("utf-8")
    j += b" " * ((-len(j)) % 4)
    b = b"\x00" * 4
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(
        struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(j) + 8 + len(b))
        + struct.pack("<II", len(j), 0x4E4F534A) + j
        + struct.pack("<II", len(b), 0x004E4942) + b)


def _fixture(root: Path, surfaces_txt: str | None = None,
             glb_txt: str | None = None) -> None:
    sp = root / SURFACES
    sp.parent.mkdir(parents=True)
    sp.write_text(surfaces_txt or json.dumps({"meshes": [_malha(0)]}),
                  encoding="utf-8")
    _glb(root / GLB, glb_txt)


def _run(root: Path) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--root", str(root)],
        capture_output=True, text=True, timeout=30)


class AuditTerrainCoastTests(unittest.TestCase):
    def test_valido_gera_relatorio(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            _fixture(root)
            p = _run(root)
            self.assertEqual(p.returncode, 0, p.stderr)
            doc = json.loads((root / OUT).read_text(encoding="utf-8"))
            self.assertEqual(doc["malha"], "terreno")
            self.assertEqual(doc["area_m2"], 50.0)
            self.assertEqual(doc["perimetro_aberto"]["cota_orla_m"],
                             [0.0, 0.0])

    def test_terreno_sem_orla_nao_crasha(self):
        # Terreno todo em cota alta: min/max da orla vazia crashava.
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            _fixture(root, json.dumps({"meshes": [_malha(100)]}))
            p = _run(root)
            self.assertEqual(p.returncode, 0, p.stderr)
            doc = json.loads((root / OUT).read_text(encoding="utf-8"))
            self.assertIsNone(doc["perimetro_aberto"]["cota_orla_m"])
            self.assertEqual(
                doc["perimetro_aberto"]["orla_cota_baixa_m"], 0.0)

    def test_entrada_quebrada_reprova_sem_escrever(self):
        # "meshes" duplicado trocava a malha auditada em silêncio e
        # NaN saía literal no relatório (sonda 18/12).
        duplicada = ('{"meshes":[' + json.dumps(_malha(100, "primeira")) +
                     '],"meshes":[' + json.dumps(_malha(0, "segunda")) + "]}")
        casos = {
            "duplicada": duplicada,
            "nan": ('{"meshes":[{"role":"terrain","name":"t",'
                    '"positions":[0,NaN,0,10,0,0,0,0,10],'
                    '"indices":[0,1,2]}]}'),
            "raiz-lista": "[]",
            "sem-terreno": json.dumps({"meshes": []}),
        }
        for nome, txt in casos.items():
            with tempfile.TemporaryDirectory() as td:
                root = Path(td)
                _fixture(root, txt)
                out = root / OUT
                out.parent.mkdir(parents=True)
                out.write_text("sentinela", encoding="utf-8")
                p = _run(root)
                self.assertNotEqual(p.returncode, 0, nome)
                self.assertIn("entrada inválida", p.stderr, nome)
                self.assertNotIn("Traceback", p.stderr, nome)
                self.assertEqual(out.read_text(encoding="utf-8"),
                                 "sentinela", nome)

    def test_glb_json_duplicado_reprova_sem_escrever(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            _fixture(root, glb_txt='{"nodes":[],"nodes":[],"meshes":[]}')
            out = root / OUT
            out.parent.mkdir(parents=True)
            out.write_text("sentinela", encoding="utf-8")
            p = _run(root)
            self.assertNotEqual(p.returncode, 0)
            self.assertIn("entrada inválida", p.stderr)
            self.assertNotIn("Traceback", p.stderr)
            self.assertEqual(out.read_text(encoding="utf-8"), "sentinela")


if __name__ == "__main__":
    unittest.main()
