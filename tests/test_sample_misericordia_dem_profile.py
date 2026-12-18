from __future__ import annotations

import importlib.util
import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "sample_misericordia_dem_profile",
    ROOT / "tools/terrain/sample_misericordia_dem_profile.py")
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)

RELATORIO = "artifacts/roads/rondesp/misericordia_dem_profile.json"
GRAFO = "prototypes/threejs-water-lab/public/data/road_graph.json"


def _grafo():
    return {
        "nodes": [
            {"id": "1", "epsg3857": [0, 10], "blender_xy": [0, 0]},
            {"id": "2", "epsg3857": [3, 7], "blender_xy": [3, 3]},
        ],
        "ways": [{"osm_way_id": 803899198, "node_refs": ["1", "2"]}],
    }


class SampleMisericordiaDemProfileTests(unittest.TestCase):
    def _montar(self, tmp):
        raiz = Path(tmp) / "repo"
        (raiz / "prototypes/threejs-water-lab/public/data").mkdir(parents=True)
        (raiz / "artifacts/roads/rondesp").mkdir(parents=True)
        self._gravar(raiz, GRAFO, json.dumps(_grafo()))
        self._gravar(raiz, RELATORIO, "SENTINELA")
        captura = Path(tmp) / "captura1"
        captura.mkdir()
        imagem = Image.new("F", (5, 5))
        for y in range(5):
            for x in range(5):
                imagem.putpixel((x, y), float(x + y))
        imagem.save(captura / "terrain.tif", tiffinfo={
            33550: (1.0, 1.0, 0.0),
            33922: (0.0, 0.0, 0.0, 0.0, 10.0, 0.0),
            34735: (1, 1, 0, 2, 1025, 0, 1, 1, 3072, 0, 1, 3857),
        })
        return raiz, captura

    @staticmethod
    def _gravar(raiz, relativo, texto):
        (raiz / relativo).write_text(texto, encoding="utf8")

    def test_valido_amostra_e_grava_igual_ao_retorno(self):
        with tempfile.TemporaryDirectory() as tmp:
            raiz, captura = self._montar(tmp)
            relatorio = MODULE.amostrar(raiz, captura)
            self.assertEqual(relatorio["summary"]["samples"], 10)
            self.assertEqual(relatorio["summary"]["valid"], 10)
            self.assertAlmostEqual(
                relatorio["summary"]["distance_m"], math.hypot(3, 3))
            self.assertFalse(relatorio["approved_as_absolute_elevation"])
            gravado = json.loads((raiz / RELATORIO).read_text(encoding="utf8"))
            self.assertEqual(gravado, relatorio)

    def test_quebrados_reprovam_sem_escrever(self):
        casos = []

        def caso(nome, aplicar, spacing=0.5):
            casos.append((nome, aplicar, spacing))

        def grafo_texto(texto):
            return lambda raiz: self._gravar(raiz, GRAFO, texto)

        def grafo_quebrado(mutacao):
            def aplicar(raiz):
                grafo = _grafo()
                mutacao(grafo)
                self._gravar(raiz, GRAFO, json.dumps(grafo))
            return aplicar

        # A última chave vencia: nodes vazio escondido atrás do válido.
        caso("chave duplicada", grafo_texto(
            '{"nodes": [], "nodes": '
            + json.dumps(_grafo()["nodes"])
            + ', "ways": ' + json.dumps(_grafo()["ways"]) + '}'))
        caso("NaN no grafo", grafo_texto(
            json.dumps(_grafo()).replace("[0, 10]", "[NaN, 10]")))
        # Nó duplicado teleportava o início da via (distância 0, rc 0).
        caso("nó duplicado", grafo_quebrado(
            lambda g: g["nodes"].append(
                {"id": "1", "epsg3857": [3, 7], "blender_xy": [3, 3]})))
        caso("coordenada texto", grafo_quebrado(
            lambda g: g["nodes"][0].update(epsg3857=["0", 10])))
        caso("coordenada bool", grafo_quebrado(
            lambda g: g["nodes"][0].update(blender_xy=[True, 0])))
        caso("blender fora do teto", grafo_quebrado(
            lambda g: g["nodes"][0].update(blender_xy=[60_000, 0])))
        caso("osm_way_id texto", grafo_quebrado(
            lambda g: g["ways"][0].update(osm_way_id="803899198")))
        caso("via duplicada", grafo_quebrado(
            lambda g: g["ways"].append(dict(g["ways"][0]))))
        caso("ref inexistente", grafo_quebrado(
            lambda g: g["ways"][0].update(node_refs=["1", "99"])))
        caso("segmento degenerado", grafo_quebrado(
            lambda g: g["nodes"][1].update(epsg3857=[0, 10])))
        for spacing in (0, -1, math.inf, math.nan, "0.5", True):
            caso(f"spacing {spacing!r}", lambda raiz: None, spacing)
        caso("spacing minúsculo demais", lambda raiz: None, 1e-9)

        for nome, aplicar, spacing in casos:
            with self.subTest(nome=nome), \
                    tempfile.TemporaryDirectory() as tmp:
                raiz, captura = self._montar(tmp)
                aplicar(raiz)
                with self.assertRaises(RuntimeError):
                    MODULE.amostrar(raiz, captura, spacing)
                self.assertEqual(
                    (raiz / RELATORIO).read_text(encoding="utf8"),
                    "SENTINELA")

    def test_dem_sem_amostra_valida_reprova_sem_escrever(self):
        with tempfile.TemporaryDirectory() as tmp:
            raiz, captura = self._montar(tmp)
            # DEM longe da via: toda amostra fora do raster.
            imagem = Image.new("F", (5, 5), 5.0)
            imagem.save(captura / "terrain.tif", tiffinfo={
                33550: (1.0, 1.0, 0.0),
                33922: (0.0, 0.0, 0.0, 1000.0, 1010.0, 0.0),
                34735: (1, 1, 0, 2, 1025, 0, 1, 1, 3072, 0, 1, 3857),
            })
            with self.assertRaises(RuntimeError):
                MODULE.amostrar(raiz, captura)
            self.assertEqual(
                (raiz / RELATORIO).read_text(encoding="utf8"), "SENTINELA")

    def test_cli_de_dentro_de_tools_terrain(self):
        resultado = subprocess.run(
            [sys.executable, "sample_misericordia_dem_profile.py", "--help"],
            cwd=ROOT / "tools/terrain", capture_output=True, text=True)
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.assertIn("--capture", resultado.stdout)


if __name__ == "__main__":
    unittest.main()
