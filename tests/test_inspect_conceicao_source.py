from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "inspect_conceicao_source",
    ROOT / "tools/terrain/inspect_conceicao_source.py")
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)

RELATORIO = "docs/reports/blender/terrain_conceicao_source_check.json"
PROVENIENCIA = "docs/reports/aleph/mvp-centro-lacerda"


def _grafo():
    return {
        "nodes": [
            {"id": "1", "epsg3857": [0, 10], "blender_xy": [0, 0]},
            {"id": "2", "epsg3857": [1, 9], "blender_xy": [1, 1]},
            {"id": "3", "epsg3857": [2, 8], "blender_xy": [2, 2]},
        ],
        "ways": [
            {"osm_way_id": 48846625, "node_refs": ["1", "2"]},
            {"osm_way_id": 421206045, "node_refs": ["2", "3"]},
        ],
    }


def _estrutura():
    return {"features": [
        {"osm_id": 48846625, "tags": {"highway": "tertiary"}},
        {"osm_id": 421206045, "tags": {"highway": "residential"}},
    ]}


class InspectConceicaoSourceTests(unittest.TestCase):
    def _montar(self, tmp):
        raiz = Path(tmp) / "repo"
        (raiz / "prototypes/threejs-water-lab/public/data").mkdir(parents=True)
        (raiz / "artifacts/structural-pipeline/mvp-centro-lacerda").mkdir(
            parents=True)
        (raiz / "docs/reports/blender").mkdir(parents=True)
        (raiz / PROVENIENCIA).mkdir(parents=True)
        self._gravar(raiz, "prototypes/threejs-water-lab/public/data/"
                           "road_graph.json", json.dumps(_grafo()))
        self._gravar(raiz, "artifacts/structural-pipeline/"
                           "mvp-centro-lacerda/osm_structure.json",
                     json.dumps(_estrutura()))
        self._gravar(raiz, f"{PROVENIENCIA}/source_summary.json",
                     '{"capture_id": "captura1", '
                     '"license_status": "unknown"}')
        self._gravar(raiz, f"{PROVENIENCIA}/dem_audit.json", '{"ok": true}')
        self._gravar(raiz, RELATORIO, "SENTINELA")
        captura = Path(tmp) / "captura1"
        captura.mkdir()
        imagem = Image.new("F", (4, 4), 5.0)
        imagem.save(captura / "terrain.tif", tiffinfo={
            33550: (1.0, 1.0, 0.0),
            33922: (0.0, 0.0, 0.0, 0.0, 10.0, 0.0),
            34735: (1, 1, 0, 2, 1025, 0, 1, 1, 3072, 0, 1, 3857),
        })
        return raiz, captura

    @staticmethod
    def _gravar(raiz, relativo, texto):
        (raiz / relativo).write_text(texto, encoding="utf8")

    def _sentinelas(self, raiz):
        return {
            RELATORIO: (raiz / RELATORIO).read_text(encoding="utf8"),
            "source_summary.json": (
                raiz / PROVENIENCIA / "source_summary.json"
            ).read_text(encoding="utf8"),
            "dem_audit.json": (
                raiz / PROVENIENCIA / "dem_audit.json"
            ).read_text(encoding="utf8"),
        }

    def test_valido_inspeciona_e_registra_proveniencia(self):
        with tempfile.TemporaryDirectory() as tmp:
            raiz, captura = self._montar(tmp)
            relatorio = MODULE.inspecionar(raiz, captura)
            self.assertEqual(
                [via["osm_way_id"] for via in relatorio["ways"]],
                [48846625, 421206045])
            self.assertEqual(
                relatorio["ways"][0]["points"][0]["dem_m"], 5.0)
            self.assertFalse(relatorio["scene_changed"])
            gravado = json.loads((raiz / RELATORIO).read_text(encoding="utf8"))
            self.assertEqual(gravado, relatorio)
            for nome in ("source_summary.json", "dem_audit.json"):
                documento = json.loads(
                    (raiz / PROVENIENCIA / nome).read_text(encoding="utf8"))
                uso = documento["latest_terrain_inspection"]
                self.assertEqual(uso["capture_id"], "captura1")
                self.assertFalse(uso["road_widths_verified"])
            resumo = json.loads(
                (raiz / PROVENIENCIA / "source_summary.json")
                .read_text(encoding="utf8"))
            self.assertEqual(resumo["license_status"], "unknown")

    def test_quebrados_reprovam_sem_escrever(self):
        casos = []

        def caso(nome, aplicar):
            casos.append((nome, aplicar))

        caso("capture_id e license duplicados", lambda raiz: self._gravar(
            raiz, f"{PROVENIENCIA}/source_summary.json",
            '{"capture_id": "errada", "capture_id": "captura1", '
            '"license_status": "unknown", "license_status": "approved"}'))
        caso("NaN na proveniência", lambda raiz: self._gravar(
            raiz, f"{PROVENIENCIA}/dem_audit.json", '{"valor": NaN}'))
        caso("tag duplicada", lambda raiz: self._gravar(
            raiz, "artifacts/structural-pipeline/mvp-centro-lacerda/"
                  "osm_structure.json",
            '{"features": ['
            '{"osm_id": 48846625, "tags": {"highway": "tertiary"}},'
            '{"osm_id": 421206045, "tags": {"highway": "residential", '
            '"highway": "steps"}}]}'))
        caso("captura divergente", lambda raiz: self._gravar(
            raiz, f"{PROVENIENCIA}/source_summary.json",
            '{"capture_id": "outra"}'))
        caso("dem_audit ausente", lambda raiz: (
            raiz / PROVENIENCIA / "dem_audit.json").unlink())

        def grafo_quebrado(mutacao):
            def aplicar(raiz):
                grafo = _grafo()
                mutacao(grafo)
                self._gravar(
                    raiz,
                    "prototypes/threejs-water-lab/public/data/"
                    "road_graph.json", json.dumps(grafo))
            return aplicar

        caso("nó duplicado", grafo_quebrado(
            lambda g: g["nodes"].append(dict(g["nodes"][0]))))
        caso("coordenada texto", grafo_quebrado(
            lambda g: g["nodes"][0].update(epsg3857=["0", 10])))
        caso("coordenada bool", grafo_quebrado(
            lambda g: g["nodes"][0].update(blender_xy=[True, 0])))
        caso("via alvo ausente", grafo_quebrado(
            lambda g: g["ways"].pop()))
        caso("ref inexistente", grafo_quebrado(
            lambda g: g["ways"][0].update(node_refs=["1", "99"])))

        for nome, aplicar in casos:
            with self.subTest(nome=nome), \
                    tempfile.TemporaryDirectory() as tmp:
                raiz, captura = self._montar(tmp)
                aplicar(raiz)
                antes = self._sentinelas(raiz) \
                    if (raiz / PROVENIENCIA / "dem_audit.json").exists() \
                    else None
                with self.assertRaises(RuntimeError):
                    MODULE.inspecionar(raiz, captura)
                self.assertEqual(
                    (raiz / RELATORIO).read_text(encoding="utf8"),
                    "SENTINELA")
                if antes is not None:
                    self.assertEqual(self._sentinelas(raiz), antes)
                else:
                    resumo = (raiz / PROVENIENCIA / "source_summary.json") \
                        .read_text(encoding="utf8")
                    self.assertNotIn("latest_terrain_inspection", resumo)

    def test_cli_de_dentro_de_tools_terrain(self):
        resultado = subprocess.run(
            [sys.executable, "inspect_conceicao_source.py", "--help"],
            cwd=ROOT / "tools/terrain", capture_output=True, text=True)
        self.assertEqual(resultado.returncode, 0, resultado.stderr)
        self.assertIn("--capture", resultado.stdout)


if __name__ == "__main__":
    unittest.main()
