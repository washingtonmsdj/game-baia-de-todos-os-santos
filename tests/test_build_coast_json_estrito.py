"""build_coast lê fontes pelo parser estrito SSOT (sonda 18/12).

Com json.load cru, "origin_xz" duplicado no manifesto da rede fazia a
última vencer e deslocava a grade de setores da costa em relação à das
ruas; NaN virava origem NaN; manifesto quebrado caía na grade padrão em
silêncio; sector_size_m 0 gerava setores absurdos sem erro.
"""
import importlib.util
import os
import struct
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

try:
    import shapely  # noqa: F401
except ImportError:
    # shapely é dependência pinada do pipeline e pode faltar na VM; as
    # fronteiras testadas aqui (parser/grade) não usam geometria.
    for nome in ("shapely", "shapely.geometry", "shapely.ops"):
        sys.modules.setdefault(nome, types.ModuleType(nome))
    for nome in ("LineString", "MultiLineString", "MultiPolygon",
                 "Point", "Polygon", "box"):
        setattr(sys.modules["shapely.geometry"], nome, object)
    sys.modules["shapely.ops"].unary_union = lambda x: x

_spec = importlib.util.spec_from_file_location(
    "build_coast", ROOT / "tools/world/build_coast.py")
bc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bc)

DOC = {"meshes": [{"positions": [0, 0, 0, 10, 0, 0, 0, 0, 10],
                   "indices": [0, 1, 2], "material": "x"}]}


class TestBuildCoastJsonEstrito(unittest.TestCase):
    def _manifesto(self, texto):
        d = tempfile.mkdtemp()
        p = os.path.join(d, "manifest.json")
        Path(p).write_text(texto, encoding="utf-8")
        return p

    def test_manifesto_quebrado_reprova_nomeado(self):
        for texto in (
                '{"origin_xz":[0,0],"origin_xz":[10000,10000],'
                '"sector_size_m":256}',
                '{"origin_xz":[NaN,0],"sector_size_m":256}',
                '{"origin_xz":[1e999,0],"sector_size_m":256}',
                "lixo",
                "[]",
                '{"origin_xz":[0,0],"sector_size_m":0}',
                '{"origin_xz":[0],"sector_size_m":256}',
                '{"origin_xz":[true,0],"sector_size_m":256}',
                '{"sector_size_m":256}'):
            with self.assertRaises(SystemExit, msg=texto):
                bc.split_sectors(DOC, self._manifesto(texto))

    def test_manifesto_valido_e_ausente_intactos(self):
        r = bc.split_sectors(
            DOC, self._manifesto(
                '{"origin_xz":[-512,-768],"sector_size_m":256}'))
        glob = r["arquivos"]["global.json"]
        self.assertEqual(glob["origin_xz"], [-512.0, -768.0])
        self.assertEqual(glob["sector_size_m"], 256.0)
        self.assertFalse(glob.get("approved", False))
        # Ausente mantém a grade padrão declarada.
        r = bc.split_sectors(DOC, "/nao/existe/manifest.json")
        self.assertEqual(r["arquivos"]["global.json"]["origin_xz"],
                         [-512.0, -768.0])

    def test_ler_doc_objeto_estrito(self):
        for texto in ('{"a":1,"a":2}', '{"a":NaN}', "[]"):
            with self.assertRaises(SystemExit, msg=texto):
                bc._ler_doc_objeto(self._manifesto(texto))
        self.assertEqual(
            bc._ler_doc_objeto(self._manifesto('{"a":1}')), {"a": 1})

    def test_glb_json_duplicado_reprova(self):
        chunk = b'{"nodes":[],"nodes":[{"name":"x"}]}'
        chunk += b" " * (-len(chunk) % 4)
        blob = b"\x00\x00\x00\x00"
        glb = (b"glTF" + struct.pack("<II", 2, 12 + 8 + len(chunk)
                                     + 8 + len(blob))
               + struct.pack("<I", len(chunk)) + b"JSON" + chunk
               + struct.pack("<I", len(blob)) + b"BIN\x00" + blob)
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "x.glb")
            Path(p).write_bytes(glb)
            with self.assertRaises(SystemExit):
                bc.read_glb(p)


if __name__ == "__main__":
    unittest.main()
