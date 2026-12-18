"""Segurança do import_commons: ID sem traversal, download só Wikimedia.

Sem rede: só as guardas puras (validar_id/validar_url_download) e a
recusa de área com "../" antes de qualquer leitura de arquivo.
"""

import importlib.util
import io
import tempfile
import unittest
from pathlib import Path
from unittest import mock

RAIZ = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location(
    "import_commons", RAIZ / "tools" / "references" / "import_commons.py")
import_commons = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(import_commons)


class TestValidarId(unittest.TestCase):
    def test_slug_do_registro_passa(self):
        self.assertEqual(
            import_commons.validar_id("mvp-centro-lacerda", "area"),
            "mvp-centro-lacerda")
        self.assertEqual(
            import_commons.validar_id("cais-praca-cairu", "location"),
            "cais-praca-cairu")

    def test_traversal_e_formas_invalidas_reprovam(self):
        for valor in ("../fora", "..", "a/b", "a\\b", "/abs", "", "Maiuscula",
                      "-comeca-com-hifen", "com espaco", None, 42):
            with self.assertRaises(SystemExit, msg=repr(valor)):
                import_commons.validar_id(valor, "location")


class TestValidarUrlDownload(unittest.TestCase):
    def test_hosts_wikimedia_https_passam(self):
        for url in ("https://upload.wikimedia.org/wikipedia/commons/a/ab/Foto.jpg",
                    "https://commons.wikimedia.org/wiki/File:Foto.jpg"):
            self.assertEqual(import_commons.validar_url_download(url), url)

    def test_fora_do_wikimedia_ou_sem_https_reprova(self):
        for url in ("http://upload.wikimedia.org/x.jpg",
                    "https://evil.example/x.jpg",
                    "https://upload.wikimedia.org.evil.example/x.jpg",
                    "file:///etc/passwd", "", None):
            with self.assertRaises(SystemExit, msg=repr(url)):
                import_commons.validar_url_download(url)


class TestLicencaAutoAprovada(unittest.TestCase):
    def test_formas_canonicas_livres_aprovam(self):
        for nome in ("CC BY 4.0", "CC BY-SA 4.0", "CC BY-SA 3.0 DE",
                     "CC0", "CC0 1.0", "CC0-1.0",
                     "Public domain", "Public domain mark 1.0"):
            self.assertTrue(
                import_commons.is_auto_approved_license(nome), nome)

    def test_substring_negacao_e_restrita_nao_aprovam(self):
        # Substring aprovava negação e vizinho como licença livre.
        for nome in ("NOT CC BY 4.0", "Not public domain", "CC01",
                     "CC BY 4.0 (revoked)", "GFDL 1.2 and CC BY-SA 3.0",
                     "CC BY-NC 4.0", "CC BY-ND 4.0", "CC BY-SA",
                     "GFDL 1.3", "", None, 42):
            self.assertFalse(
                import_commons.is_auto_approved_license(nome), repr(nome))


class TestCandidateFromFile(unittest.TestCase):
    def _candidate(self, texto):
        with tempfile.TemporaryDirectory() as tmp:
            area = Path(tmp) / "world" / "areas" / "area-a"
            area.mkdir(parents=True)
            (area / "reference-candidates.json").write_text(texto, encoding="utf-8")
            return import_commons.candidate_from_file(Path(tmp), "area-a", "cand-1")

    def test_area_com_traversal_reprova_antes_de_ler(self):
        with self.assertRaises(SystemExit):
            import_commons.candidate_from_file(RAIZ, "../../etc", "x")

    def test_candidato_valido_passa(self):
        found = self._candidate(
            '{"area_id": "area-a", "candidates": [{"candidate_id": "cand-1",'
            ' "location_id": "loc", "file_title": "File:Foto.jpg",'
            ' "suggested_view": "front"}]}')
        self.assertEqual(found["file_title"], "File:Foto.jpg")

    def test_chave_duplicada_e_forma_invalida_reprovam_nomeadas(self):
        # Duplicada trocava area_id/file_title em silêncio (última
        # vencia); raiz/lista/item malformado lançava AttributeError.
        for texto in (
                '{"area_id": "outra", "area_id": "area-a", "candidates":'
                ' [{"candidate_id": "cand-1", "file_title": "File:Revisada.jpg",'
                ' "file_title": "File:Trocada.jpg"}]}',
                "[]",
                '{"area_id": "area-a", "candidates": {}}',
                '{"area_id": "area-a", "candidates": ["x"]}'):
            with self.assertRaises(SystemExit, msg=texto):
                self._candidate(texto)


class _Resposta(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class TestCommonsQuery(unittest.TestCase):
    def _query(self, payload):
        with mock.patch.object(
                import_commons, "urlopen",
                return_value=_Resposta(payload.encode("utf-8"))):
            return import_commons.commons_query("File:Foto.jpg")

    def test_resposta_valida_passa(self):
        result = self._query(
            '{"query": {"pages": [{"title": "File:Foto.jpg", "imageinfo":'
            ' [{"url": "https://upload.wikimedia.org/x.jpg",'
            ' "extmetadata": {"LicenseShortName": {"value": "CC BY 4.0"}}}]'
            '}]}}')
        self.assertEqual(result["imageinfo"]["url"],
                         "https://upload.wikimedia.org/x.jpg")

    def test_licenca_duplicada_e_estrutura_invalida_reprovam(self):
        # value duplicado trocava NC por BY e auto-aprovava a licença;
        # raiz/query/página fora do formato lançava AttributeError.
        for payload in (
                '{"query": {"pages": [{"imageinfo": [{"extmetadata":'
                ' {"LicenseShortName": {"value": "CC BY-NC 4.0",'
                ' "value": "CC BY 4.0"}}}] }]}}',
                "[]",
                '{"query": []}',
                '{"query": {"pages": {}}}',
                '{"query": {"pages": ["x"]}}',
                '{"query": {"pages": [{"imageinfo": "x"}]}}',
                '{"query": {"pages": [{"imageinfo":'
                ' [{"extmetadata": []}]}]}}'):
            with self.assertRaises(SystemExit, msg=payload):
                self._query(payload)


if __name__ == "__main__":
    unittest.main()
