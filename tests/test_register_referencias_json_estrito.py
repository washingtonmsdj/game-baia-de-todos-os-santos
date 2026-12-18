import hashlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _modulo(nome):
    script = ROOT / "tools/references" / f"{nome}.py"
    spec = importlib.util.spec_from_file_location(nome, script)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


palace = _modulo("register_palace_r34")
lacerda = _modulo("register_lacerda_detail_r35")
cidade = _modulo("register_cidade_baixa_pass")

ITEM_OK = ('{"media_id":"a","location_id":"x","view":"front",'
           '"storage":{"sha256":"abc"},'
           '"provenance":{"license_status":"unknown"}}')


class RegisterReferenciasJsonEstritoTest(unittest.TestCase):
    def _raiz(self, manifest, locations=None):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        raiz = Path(tmp.name)
        area = raiz / "world/areas/mvp-centro-lacerda"
        area.mkdir(parents=True)
        texto = manifest if isinstance(manifest, str) else json.dumps(manifest)
        (area / "media-manifest.json").write_text(texto, encoding="utf8")
        if locations is not None:
            texto = (locations if isinstance(locations, str)
                     else json.dumps(locations))
            (area / "locations.json").write_text(texto, encoding="utf8")
        fonte = raiz / "fonte"
        fonte.mkdir()
        return raiz, area, fonte

    def _fontes(self, fonte, items):
        for i, item in enumerate(items):
            (fonte / f"codex-clipboard-{item[0]}.png").write_bytes(
                f"png-{i}".encode())

    def test_palace_e_lacerda_validos_e_idempotentes(self):
        for mod, esperado in ((palace, 9), (lacerda, 3)):
            with self.subTest(mod=mod.__name__):
                raiz, area, fonte = self._raiz({"media": []})
                self._fontes(fonte, mod.ITEMS)
                ids = mod.registrar(raiz, fonte)
                self.assertEqual(len(ids), esperado)
                self.assertEqual(mod.registrar(raiz, fonte), ids)
                media = json.loads(
                    (area / "media-manifest.json").read_text())["media"]
                self.assertEqual(len(media), esperado)
                self.assertTrue(all(
                    m["usage_class"] == "REFERENCIA_INTERNA"
                    and m["provenance"]["license_status"] == "unknown"
                    for m in media))

    def test_cidade_valido_e_idempotente(self):
        raiz, area, fonte = self._raiz(
            {"media": []}, {"locations": [{"location_id": "elevador-lacerda"}]})
        foto = fonte / "panorama.png"
        foto.write_bytes(b"panorama")
        sha = hashlib.sha256(b"panorama").hexdigest()
        (area / "media-manifest.json").write_text(json.dumps({"media": [{
            "media_id": "foto", "location_id": "elevador-lacerda",
            "view": "panorama", "storage": {"sha256": sha}}]}),
            encoding="utf8")
        cidade.registrar(raiz, foto)
        cidade.registrar(raiz, foto)
        locations = json.loads(
            (area / "locations.json").read_text())["locations"]
        self.assertEqual(
            [x["location_id"] for x in locations],
            ["elevador-lacerda", "monumento-mario-cravo"] +
            [f"edificio-baixa-osm-{oid}" for oid in cidade.OSM_IDS])

    def test_manifesto_quebrado_reprova_sem_escrever(self):
        casos = [
            # Chave duplicada: a última (vazia) vencia e apagava a mídia.
            f'{{"media":[{ITEM_OK}],"media":[]}}',
            # license_status duplicado: o último virava o carimbo gravado.
            '{"media":[{"media_id":"a","location_id":"x","view":"front",'
            '"storage":{"sha256":"abc"},"provenance":'
            '{"license_status":"unknown","license_status":"approved"}}]}',
            '{"media":[],"x":NaN}',
            '{"media":[{"media_id":"a","location_id":"x","view":"front"}]}',
            f'{{"media":[{ITEM_OK},{ITEM_OK}]}}',
            '[]',
        ]
        for manifest in casos:
            for mod in (palace, lacerda):
                with self.subTest(manifest=manifest, mod=mod.__name__):
                    raiz, area, fonte = self._raiz(manifest)
                    self._fontes(fonte, mod.ITEMS)
                    with self.assertRaises(RuntimeError):
                        mod.registrar(raiz, fonte)
                    self.assertEqual(
                        (area / "media-manifest.json").read_text(), manifest)
                    self.assertFalse((raiz / "world-reference").exists())
                    self.assertFalse((raiz / "artifacts").exists())

    def test_cidade_quebrado_reprova_sem_escrever_locations(self):
        locations_ok = {"locations": [{"location_id": "elevador-lacerda"}]}
        casos = [
            ('{"locations":[{"location_id":"elevador-lacerda"}],'
             '"locations":[]}', {"media": []}),
            (locations_ok, f'{{"media":[{ITEM_OK}],"media":[]}}'),
            ('{"locations":[{"location_id":"elevador-lacerda","x":NaN}]}',
             {"media": []}),
        ]
        for locations, manifest in casos:
            with self.subTest(locations=locations, manifest=manifest):
                raiz, area, fonte = self._raiz(manifest, locations)
                foto = fonte / "panorama.png"
                foto.write_bytes(b"panorama")
                antes = (area / "locations.json").read_text()
                with self.assertRaises(RuntimeError):
                    cidade.registrar(raiz, foto)
                self.assertEqual(
                    (area / "locations.json").read_text(), antes)
                self.assertFalse((raiz / "world-reference").exists())


if __name__ == "__main__":
    unittest.main()
