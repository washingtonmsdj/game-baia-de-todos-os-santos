#!/usr/bin/env python3
"""Gate de licenças fail-closed: registro de fontes + mídia de produção.

Casos negativos provam que fonte proibida/pendente/interna não sustenta
produção e que o registro real só passa com exceções declaradas (avisos).
"""
import copy
import json
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools", "references"))
import validate_registry as vr  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / "docs" / "references" / "SOURCE_REGISTRY.json"


def registro_real():
    return json.loads(REGISTRY.read_text(encoding="utf-8"))


def fonte(data, sid):
    return next(s for s in data["sources"] if s["id"] == sid)


def validar(data):
    errors, warnings = [], []
    vr.validate_source_registry(data, REGISTRY, errors, warnings)
    return errors, warnings


class TestSourceRegistry(unittest.TestCase):
    def test_registro_real_passa_com_excecoes_declaradas(self):
        errors, warnings = validar(registro_real())
        self.assertEqual(errors, [])
        texto = "\n".join(warnings)
        self.assertIn("prefeitura-salvador-ortoimagem", texto)
        self.assertIn("aleph-elevation-legacy-mvp", texto)

    def test_classe_invalida_reprova(self):
        data = registro_real(); fonte(data, "osm-geofabrik")["usage_class"] = "LIVRE"
        self.assertTrue(validar(data)[0])

    def test_temporaria_nao_e_classe_de_fonte(self):
        data = registro_real(); fonte(data, "osm-geofabrik")["usage_class"] = "TEMPORARIA"
        self.assertTrue(validar(data)[0])

    def test_proibida_com_finalidade_reprova(self):
        data = registro_real(); fonte(data, "aleph-google-satellite")["purpose"] = ["textura do jogo"]
        self.assertTrue(validar(data)[0])

    def test_interna_sustentando_aprovado_reprova(self):
        data = registro_real()
        fonte(data, "prefeitura-salvador-ortoimagem")["derived_measurements"][0]["approved"] = True
        self.assertTrue(validar(data)[0])

    def test_producao_sem_licenca_reprova(self):
        data = registro_real(); fonte(data, "osm-geofabrik")["license"] = None
        self.assertTrue(validar(data)[0])

    def test_producao_sem_purpose_reprova(self):
        data = registro_real(); fonte(data, "rapier3d-compat")["purpose"] = []
        self.assertTrue(validar(data)[0])

    def test_com_atribuicao_sem_atribuicao_reprova(self):
        # Contradição que os GLBs CC0 tinham: classe com atribuição e
        # attribution_required=false (CC0 sem atribuição é PRODUCAO_APROVADA).
        data = registro_real(); fonte(data, "glb-premium-saloon-cc0")["usage_class"] = "PRODUCAO_COM_ATRIBUICAO"
        self.assertTrue(validar(data)[0])

    def test_pendente_sem_verificacao_reprova(self):
        data = registro_real(); fonte(data, "aleph-elevation-legacy-mvp")["verification_required"] = []
        self.assertTrue(validar(data)[0])

    def test_producao_com_uso_comercial_proibido_reprova(self):
        data = registro_real(); fonte(data, "aleph-tool")["commercial_use_prohibited"] = True
        self.assertTrue(validar(data)[0])

    def test_id_duplicado_reprova(self):
        data = registro_real(); data["sources"].append(copy.deepcopy(data["sources"][0]))
        self.assertTrue(validar(data)[0])

    def test_tipos_frouxos_reprovam(self):
        # Sondas 17/12: cada mutação passava verde divergindo do gate JS.
        mutacoes = [
            ("purpose string solta", "osm-geofabrik", {"purpose": "vias"}),
            ("purpose só vazios", "osm-geofabrik", {"purpose": ["", " "]}),
            ("license só espaços", "osm-geofabrik", {"license": "   "}),
            ("status pendente minúsculo", "osm-geofabrik",
             {"status": "pendente_verificacao"}),
            ("exact só espaços", "osm-geofabrik",
             {"attribution_text_exact": "   "}),
            ("notes só espaços", "osm-geofabrik", {"notes": " "}),
            ("attribution_required string", "osm-geofabrik",
             {"attribution_required": "true"}),
            ("verification só espaços", "aleph-elevation-legacy-mvp",
             {"verification_required": [" "]}),
            ("approved string", "prefeitura-salvador-ortoimagem",
             {"derived_measurements": [{"approved": "true"}]}),
            ("sha256 malformado", "glb-premium-saloon-cc0",
             {"sha256": "abc"}),
        ]
        for nome, sid, campos in mutacoes:
            with self.subTest(nome):
                data = registro_real(); fonte(data, sid).update(campos)
                self.assertTrue(validar(data)[0], nome)

    def test_schema_errado_reprova(self):
        data = registro_real(); data["schema"] = "outro"
        self.assertTrue(validar(data)[0])

    def test_licenca_placeholder_em_producao_reprova(self):
        # Inclui a ausência de licença com outro nome (sonda 18/12):
        # "Proprietary"/"UNLICENSED"/"direitos reservados" aprovavam.
        for licenca in ("PENDENTE", "unknown", "TBD", "a definir",
                        "Proprietary", "UNLICENSED", "not licensed",
                        "não licenciado", "no license",
                        "SEE LICENSE IN LICENSE.txt",
                        "All rights reserved",
                        "Todos os direitos reservados", "sem direitos de uso",
                        "uso proibido", "uso interno", "internal use only",
                        "none", "N/A"):
            data = registro_real()
            fonte(data, "osm-geofabrik")["license"] = licenca
            self.assertTrue(validar(data)[0], licenca)
        # Licença nomeada de verdade segue passando (registro real).
        for licenca in ("MIT", "ODbL", "CC0-1.0", "Apache-2.0", "CC BY 4.0"):
            data = registro_real()
            fonte(data, "osm-geofabrik")["license"] = licenca
            self.assertEqual(validar(data)[0], [], licenca)

    def test_interna_pendente_sem_verificacao_reprova(self):
        data = registro_real()
        f = fonte(data, "prefeitura-salvador-ortoimagem")
        f["status"] = "pendente"
        f.pop("verification_required", None)
        errors, warnings = validar(data)
        self.assertTrue(errors)
        self.assertTrue(any("prefeitura" in w for w in warnings))

    def test_formas_malformadas_reprovam_sem_quebrar(self):
        # Sondas 17/12: bounds string, item não-objeto, views/coverage
        # unhashable e bool-como-inteiro quebravam ou passavam.
        errors, warnings = [], []
        vr.validate_area(
            {"area_id": "a", "schema_version": True,
             "bounds_wgs84": {"south": "x", "west": 0, "north": 1, "east": 1},
             "coordinate_system": "x"}, "area", errors, warnings)
        self.assertTrue(errors)
        errors, warnings = [], []
        vr.validate_cross(
            {"area_id": "a"},
            {"schema_version": 1, "area_id": "a", "locations": [
                "x",
                {"location_id": "l1", "model_status": [], "priority": True,
                 "required_views": [{}], "osm": {"type": "node", "id": True}}]},
            {"schema_version": 1, "area_id": "a", "media": [
                {"media_id": "m", "location_id": [], "view": [],
                 "usage_class": [], "storage": {"logical_path": "x.jpg"},
                 "coverage": [{"location_id": [], "view": "rear"}]}]},
            {"schema_version": 1, "area_id": "a", "candidates": ["x"]},
            Path("area"), errors, warnings)
        self.assertTrue(errors)


def cross(usage_class, license_status, required_views=("front",)):
    area = {"area_id": "a"}
    location = {
        "location_id": "l1", "model_status": "approved", "reference_status": "verified",
        "fidelity_class": "B", "priority": 1}
    if required_views is not None:
        location["required_views"] = list(required_views)
    loc = {"schema_version": 1, "area_id": "a", "locations": [location]}
    media = {"schema_version": 1, "area_id": "a", "media": [{
        "media_id": "m1", "location_id": "l1", "view": "front", "usage_class": usage_class,
        "storage": {"logical_path": "x.jpg"},
        "provenance": {"license_status": license_status, "license": "CC BY 4.0"}}]}
    errors, warnings = [], []
    vr.validate_cross(area, loc, media, None, Path("area"), errors, warnings)
    return errors


class TestMidiaProducao(unittest.TestCase):
    def test_referencia_interna_nao_sustenta_approved(self):
        self.assertTrue(cross("REFERENCIA_INTERNA", "verified"))

    def test_temporaria_nao_sustenta_approved(self):
        self.assertTrue(cross("TEMPORARIA", "verified"))

    def test_pendente_nao_sustenta_approved(self):
        self.assertTrue(cross("PENDENTE_VERIFICACAO", "verified"))

    def test_producao_pending_nao_sustenta_approved(self):
        self.assertTrue(cross("PRODUCAO_APROVADA", "pending"))

    def test_producao_com_atribuicao_verificada_sustenta(self):
        self.assertEqual(cross("PRODUCAO_COM_ATRIBUICAO", "verified"), [])

    def test_approved_sem_vistas_obrigatorias_nao_aprova_por_vacuidade(self):
        # Regressão 18/12: required_views vazia/ausente fazia approved
        # sustentado só por referência interna passar sem nenhum erro.
        for views in ((), None):
            errors = cross("REFERENCIA_INTERNA", "verified", views)
            self.assertTrue(any("required_views" in e for e in errors), views)

    def test_logical_path_windows_nao_escapa(self):
        self.assertFalse(vr.is_relative_safe("a\\..\\..\\segredo.jpg"))
        self.assertFalse(vr.is_relative_safe("C:\\segredo.jpg"))
        self.assertTrue(vr.is_relative_safe("area/foto.jpg"))


if __name__ == "__main__":
    unittest.main()
