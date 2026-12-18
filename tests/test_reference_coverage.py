import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load_module(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


register_media = load_module("register_media", "tools/references/register_media.py")
reference_gaps = load_module("reference_gaps", "tools/references/reference_gaps.py")
validate_registry = load_module("validate_registry", "tools/references/validate_registry.py")


class ReferenceCoverageTests(unittest.TestCase):
    def test_parse_coverage_deduplicates_primary_and_repeated_pairs(self):
        result = register_media.parse_coverage(
            ["mercado-modelo:front", "cais-praca-cairu:waterfront_context", "cais-praca-cairu:waterfront_context"],
            {"mercado-modelo", "cais-praca-cairu"},
            ("mercado-modelo", "front"),
        )
        self.assertEqual(result, [{"location_id": "cais-praca-cairu", "view": "waterfront_context", "notes": ""}])

    def test_media_pairs_expose_primary_and_secondary_coverage(self):
        item = {
            "location_id": "mercado-modelo",
            "view": "roof",
            "coverage": [
                {"location_id": "cais-praca-cairu", "view": "waterfront_context"},
                {"location_id": "baia-agua-mvp", "view": "waterfront_context"},
            ],
        }
        self.assertEqual(
            list(reference_gaps.media_pairs(item)),
            [
                ("mercado-modelo", "roof"),
                ("cais-praca-cairu", "waterfront_context"),
                ("baia-agua-mvp", "waterfront_context"),
            ],
        )

    def test_candidate_pairs_expose_primary_and_secondary_coverage(self):
        item = {
            "location_id": "cais-praca-cairu",
            "suggested_view": "waterfront_context",
            "coverage": [{"location_id": "mercado-modelo", "view": "waterfront_context"}],
        }
        self.assertEqual(
            list(reference_gaps.candidate_pairs(item)),
            [("cais-praca-cairu", "waterfront_context"), ("mercado-modelo", "waterfront_context")],
        )

    def test_producao_so_conta_com_licenca_verificada_e_nomeada(self):
        # Regressão 17/12: conjuntos locais contavam PRODUCAO_APROVADA
        # sem licença como pronta e ignoravam COM_ATRIBUICAO licenciada.
        licenciada = validate_registry.midia_producao_licenciada
        self.assertFalse(licenciada({"usage_class": "PRODUCAO_APROVADA",
                                     "provenance": {"license_status": "unknown", "license": None}}))
        self.assertFalse(licenciada({"usage_class": "PRODUCAO_APROVADA",
                                     "provenance": {"license_status": "verified", "license": "TBD"}}))
        self.assertFalse(licenciada({"usage_class": "PRODUCAO_APROVADA",
                                     "provenance": {"license_status": "pending", "license": "CC BY 4.0"}}))
        self.assertTrue(licenciada({"usage_class": "PRODUCAO_COM_ATRIBUICAO",
                                    "provenance": {"license_status": "verified", "license": "CC BY 4.0"}}))
        self.assertFalse(licenciada({"usage_class": "REFERENCIA_INTERNA",
                                     "provenance": {"license_status": "verified", "license": "CC BY 4.0"}}))
        self.assertFalse(licenciada(None))

    def test_reference_gaps_nao_declara_pronto_sem_licenca(self):
        with tempfile.TemporaryDirectory() as td:
            area = Path(td) / "world" / "areas" / "teste"
            area.mkdir(parents=True)
            loc = {"name": "X", "priority": 1, "fidelity_class": "hero",
                   "model_status": "proxy", "reference_status": "sufficient",
                   "required_views": ["front"]}
            sem_vistas = {k: v for k, v in loc.items() if k != "required_views"}
            (area / "locations.json").write_text(json.dumps({"locations": [
                {**loc, "location_id": "a"}, {**loc, "location_id": "b"},
                {**loc, "location_id": "c", "required_views": []},
                {**sem_vistas, "location_id": "d"}]}), encoding="utf-8")
            (area / "media-manifest.json").write_text(json.dumps({"media": [
                {"location_id": "a", "view": "front", "usage_class": "PRODUCAO_APROVADA",
                 "provenance": {"license_status": "unknown", "license": None}},
                {"location_id": "b", "view": "front", "usage_class": "PRODUCAO_COM_ATRIBUICAO",
                 "provenance": {"license_status": "verified", "license": "CC BY 4.0"}},
            ]}), encoding="utf-8")
            out = subprocess.run(
                [sys.executable, str(ROOT / "tools/references/reference_gaps.py"),
                 "--repo-root", td, "--area", "teste", "--json"],
                capture_output=True, text=True, check=True)
            por_id = {item["location_id"]: item for item in json.loads(out.stdout)["locations"]}
            self.assertEqual(por_id["a"]["missing_views"], ["front"])
            self.assertFalse(por_id["a"]["ready_for_visual_review"])
            self.assertEqual(por_id["b"]["missing_views"], [])
            self.assertTrue(por_id["b"]["ready_for_visual_review"])
            # Sem vista obrigatória declarada, sufficient sem mídia não
            # fica pronto por vacuidade (lista vazia ou campo ausente).
            self.assertFalse(por_id["c"]["ready_for_visual_review"])
            self.assertFalse(por_id["d"]["ready_for_visual_review"])

    def test_gaps_reprova_chave_duplicada_e_area_fora_do_slug(self):
        # Regressão 18/12: json cru fazia a última license_status
        # (verified) vencer a primeira (unknown) e declarava pronto
        # o que o validador estrito reprova; --area com ../ lia
        # manifesto fora de world/areas/.
        with tempfile.TemporaryDirectory() as td:
            area = Path(td) / "world" / "areas" / "teste"
            area.mkdir(parents=True)
            loc = {"location_id": "a", "name": "X", "priority": 1,
                   "fidelity_class": "A", "model_status": "proxy",
                   "reference_status": "sufficient", "required_views": ["front"]}
            (area / "locations.json").write_text(
                json.dumps({"locations": [loc]}), encoding="utf-8")
            (area / "media-manifest.json").write_text(
                '{"media": [{"location_id": "a", "view": "front",'
                ' "usage_class": "PRODUCAO_APROVADA", "provenance":'
                ' {"license_status": "unknown",'
                '  "license_status": "verified", "license": "CC BY 4.0"}}]}',
                encoding="utf-8")
            for area_arg in ("teste", "../../fora", "a/b", "Maiuscula"):
                out = subprocess.run(
                    [sys.executable, str(ROOT / "tools/references/reference_gaps.py"),
                     "--repo-root", td, "--area", area_arg, "--json"],
                    capture_output=True, text=True)
                self.assertNotEqual(out.returncode, 0, area_arg)
                self.assertNotIn("ready_for_visual_review", out.stdout)
            self.assertIn("duplicada", out.stderr + subprocess.run(
                [sys.executable, str(ROOT / "tools/references/reference_gaps.py"),
                 "--repo-root", td, "--area", "teste", "--json"],
                capture_output=True, text=True).stderr)

    def test_register_media_nao_escreve_fora_da_area_nem_apaga_duplicada(self):
        # Regressão 18/12: --area "../fora" gravava manifesto fora de
        # world/areas/ e chave "media" duplicada (registros, depois [])
        # fazia a regravaçao apagar os registros anteriores.
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / "repo"
            fora = root / "world" / "fora"
            fora.mkdir(parents=True)
            (root / "world" / "areas").mkdir()
            area = root / "world" / "areas" / "teste"
            area.mkdir()
            for destino in (fora, area):
                (destino / "locations.json").write_text(json.dumps(
                    {"locations": [{"location_id": "loc-a"}]}), encoding="utf-8")
            manifesto_fora = json.dumps({"media": []})
            (fora / "media-manifest.json").write_text(manifesto_fora, encoding="utf-8")
            duplicado = ('{"media":[{"media_id":"antiga","location_id":"loc-a",'
                         '"view":"front","storage":{"sha256":"' + "b" * 64 + '"}}],'
                         '"media":[]}')
            (area / "media-manifest.json").write_text(duplicado, encoding="utf-8")
            acervo = Path(td) / "acervo"
            acervo.mkdir()
            foto = acervo / "foto.jpg"
            foto.write_bytes(b"\xff\xd8fake")

            def registrar(area_arg):
                return subprocess.run(
                    [sys.executable, str(ROOT / "tools/references/register_media.py"),
                     "--repo-root", str(root), "--area", area_arg,
                     "--location", "loc-a", "--file", str(foto),
                     "--media-root", str(acervo), "--view", "front",
                     "--source-type", "own_photo",
                     "--usage-class", "REFERENCIA_INTERNA",
                     "--source-name", "teste", "--license-status", "unknown"],
                    capture_output=True, text=True)

            fora_out = registrar("../fora")
            self.assertNotEqual(fora_out.returncode, 0)
            self.assertIn("área inválida", fora_out.stderr)
            self.assertEqual((fora / "media-manifest.json").read_text(
                encoding="utf-8"), manifesto_fora)
            dup_out = registrar("teste")
            self.assertNotEqual(dup_out.returncode, 0)
            self.assertIn("duplicada", dup_out.stderr)
            self.assertEqual((area / "media-manifest.json").read_text(
                encoding="utf-8"), duplicado)
            # Caminho válido inalterado: manifesto são registra e preserva.
            (area / "media-manifest.json").write_text(json.dumps({"media": [
                {"media_id": "antiga", "location_id": "loc-a", "view": "rear",
                 "storage": {"sha256": "b" * 64}}]}), encoding="utf-8")
            ok_out = registrar("teste")
            self.assertEqual(ok_out.returncode, 0, ok_out.stderr)
            ids = [item["media_id"] for item in json.loads(
                (area / "media-manifest.json").read_text(encoding="utf-8"))["media"]]
            self.assertIn("antiga", ids)
            self.assertEqual(len(ids), 2)


if __name__ == "__main__":
    unittest.main()
