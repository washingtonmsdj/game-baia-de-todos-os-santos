"""Costuras pedonais: entrada JSON quebrada nao aprova nem crasha opaco.

Sonda 18/12: nos 4 costurar_*, grafo com "approved":true,"approved":false
ou "nodes":[],<valido> passava no gate e gerava a costura (a ultima chave
vencia no json.load cru); posicao NaN e raiz lista crashavam com
ValueError/TypeError opacos. Parser estrito SSOT + raiz objeto em grafo,
contrato, superficies, foundation, manifesto runtime e chunk do GLB.
"""
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                "..", "tools", "runtime"))
import costurar_105_19, costurar_14_5, costurar_19_5, costurar_32_3

MODULOS = (costurar_105_19, costurar_14_5, costurar_19_5, costurar_32_3)
GRAFO = "prototypes/threejs-water-lab/public/world/pedestrian-runtime.json"
FOUNDATION = "prototypes/threejs-water-lab/public/data/foundation_runtime.json"


def raiz_fixture(grafo_texto, foundation_texto=None):
    root = tempfile.mkdtemp()

    def gravar(rel, texto):
        path = os.path.join(root, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(texto)

    gravar(GRAFO, grafo_texto)
    gravar("world/areas/mvp-centro-lacerda/production.json",
           json.dumps({"staging": {"surfaces": "official.json"}}))
    gravar("official.json", json.dumps({"meshes": []}))
    if foundation_texto is not None:
        gravar(FOUNDATION, foundation_texto)
    return root


class TestCosturarJsonEstrito(unittest.TestCase):
    def test_grafo_quebrado_reprova_nomeado(self):
        casos = [
            '{"approved":true,"approved":false,"nodes":[],"edges":[]}',
            '{"nodes":[],"nodes":[],"edges":[]}',
            '{"nodes":[{"id":"x","position":[NaN,0,0]}],"edges":[]}',
            '{"nodes":[],"edges":[],"approved":1e999}',
            "[]",
        ]
        for modulo in MODULOS:
            for texto in casos:
                with self.assertRaises(ValueError, msg=(modulo.__name__, texto)):
                    modulo.analyse(raiz_fixture(texto))

    def test_foundation_duplicada_nao_e_ignorada(self):
        # Foundation ausente e opcional; presente e quebrada nao pode
        # virar "sem footprint" em silencio.
        root = raiz_fixture('{"nodes":[],"edges":[]}',
                            '{"buildings":[],"buildings":[]}')
        for modulo in MODULOS:
            with self.assertRaises(ValueError, msg=modulo.__name__):
                modulo.analyse(root)

    def test_grafo_valido_sem_candidato_reprova_sem_lancar(self):
        for modulo in MODULOS:
            result, patched = modulo.analyse(
                raiz_fixture('{"approved":false,"nodes":[],"edges":[]}'))
            self.assertFalse(result["ok"], modulo.__name__)
            self.assertIsNone(patched, modulo.__name__)

    def test_manifesto_runtime_duplicado_reprova(self):
        root = tempfile.mkdtemp()
        path = os.path.join(
            root, "prototypes/threejs-water-lab/public/world/runtime.json")
        os.makedirs(os.path.dirname(path))
        with open(path, "w", encoding="utf-8") as f:
            f.write('{"sectors":[],"sectors":[]}')
        for modulo in MODULOS:
            with self.assertRaises(ValueError, msg=modulo.__name__):
                modulo.ground_sector_triangles(root, 0, 0, 1)

    def test_glb_chunk_duplicado_reprova(self):
        doc = b'{"nodes":[],"nodes":[],"meshes":[],"scenes":[]}'
        doc += b" " * (-len(doc) % 4)
        glb = (struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(doc) + 8)
               + struct.pack("<II", len(doc), 0x4E4F534A) + doc
               + struct.pack("<II", 0, 0x004E4942))
        with tempfile.NamedTemporaryFile(suffix=".glb", delete=False) as f:
            f.write(glb)
            path = f.name
        self.addCleanup(os.unlink, path)
        for modulo in MODULOS:
            with self.assertRaises(ValueError, msg=modulo.__name__):
                modulo.glb_triangles_near(path, 0, 0, 1)

    def test_cli_duplicado_resultado_sem_costura_sem_traceback(self):
        root = raiz_fixture(
            '{"approved":true,"approved":false,"nodes":[],"edges":[]}')
        out = os.path.join(root, "saida")
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                              "..", "tools", "runtime", "costurar_14_5.py")
        proc = subprocess.run(
            [sys.executable, script, "--root", root, "--out", out],
            capture_output=True, text=True)
        self.assertEqual(proc.returncode, 1, proc.stdout + proc.stderr)
        self.assertNotIn("Traceback", proc.stderr)
        with open(os.path.join(out, "resultado.json"), encoding="utf-8") as f:
            resultado = json.load(f)
        self.assertFalse(resultado["ok"])
        self.assertFalse(resultado["approved"])
        self.assertIn("duplicada", resultado["errors"][0])
        self.assertEqual(os.listdir(out), ["resultado.json"])


if __name__ == "__main__":
    unittest.main()
