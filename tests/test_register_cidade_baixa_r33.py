import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/references/register_cidade_baixa_r33.py"
spec = importlib.util.spec_from_file_location("register_cidade_baixa_r33", SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

FOTO = {"media_id": mod.FOTO_ID, "location_id": "elevador-lacerda",
        "view": "panorama", "usage_class": "REFERENCIA_INTERNA",
        "coverage": []}
LOCATIONS_OK = {"locations": [{"location_id": "elevador-lacerda"}]}
MANIFEST_OK = {"media": [FOTO]}


class RegisterCidadeBaixaR33Test(unittest.TestCase):
    def _raiz(self, locations, manifest):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        raiz = Path(tmp.name)
        area = raiz / "world/areas/mvp-centro-lacerda"
        area.mkdir(parents=True)
        for nome, valor in (("locations.json", locations),
                            ("media-manifest.json", manifest)):
            texto = valor if isinstance(valor, str) else json.dumps(valor)
            (area / nome).write_text(texto, encoding="utf8")
        return raiz, area

    def test_valido_registra_e_e_idempotente(self):
        raiz, area = self._raiz(LOCATIONS_OK, MANIFEST_OK)
        mod.registrar(raiz)
        mod.registrar(raiz)
        locations = json.loads((area / "locations.json").read_text())["locations"]
        self.assertEqual(
            [x["location_id"] for x in locations],
            ["elevador-lacerda"] + [f"edificio-baixa-osm-{oid}"
                                    for oid in mod.OSM_IDS])
        foto = json.loads((area / "media-manifest.json").read_text())["media"][0]
        self.assertEqual(
            [(c["location_id"], c["view"]) for c in foto["coverage"]],
            [(f"edificio-baixa-osm-{oid}", "oblique_left")
             for oid in mod.OSM_IDS])

    def test_quebrado_reprova_sem_escrever(self):
        casos = [
            # Chave duplicada: a última (vazia) vencia e apagava o local.
            ('{"locations":[{"location_id":"elevador-lacerda"}],'
             '"locations":[]}', MANIFEST_OK),
            (LOCATIONS_OK,
             '{"media":[{"media_id":"%s","coverage":[]}],"media":[]}'
             % mod.FOTO_ID),
            ('{"locations":[{"location_id":"elevador-lacerda","x":NaN}]}',
             MANIFEST_OK),
            ("[]", MANIFEST_OK),
            ({"locations": "elevador-lacerda"}, MANIFEST_OK),
            ({"locations": [{"location_id": "a"}, {"location_id": "a"}]},
             MANIFEST_OK),
            (LOCATIONS_OK, {"media": []}),  # foto ausente
            (LOCATIONS_OK, {"media": [dict(FOTO, coverage="oblique_left")]}),
        ]
        for locations, manifest in casos:
            with self.subTest(locations=str(locations)[:40],
                              manifest=str(manifest)[:40]):
                raiz, area = self._raiz(locations, manifest)
                antes = {p.name: p.read_bytes() for p in area.iterdir()}
                with self.assertRaises(RuntimeError):
                    mod.registrar(raiz)
                self.assertEqual(
                    antes, {p.name: p.read_bytes() for p in area.iterdir()})

    def test_cli_com_duplicada_reprova_sem_escrever(self):
        raiz, area = self._raiz(
            '{"locations":[{"location_id":"elevador-lacerda"}],'
            '"locations":[]}', MANIFEST_OK)
        destino = raiz / "tools/references"
        destino.mkdir(parents=True)
        shutil.copy(SCRIPT, destino)
        runtime = raiz / "tools/runtime"
        runtime.mkdir(parents=True)
        shutil.copy(ROOT / "tools/runtime/json_estrito.py", runtime)
        antes = (area / "locations.json").read_bytes()
        r = subprocess.run(
            [sys.executable, str(destino / SCRIPT.name)],
            capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("chave JSON duplicada", r.stderr)
        self.assertEqual(antes, (area / "locations.json").read_bytes())


if __name__ == "__main__":
    unittest.main()
