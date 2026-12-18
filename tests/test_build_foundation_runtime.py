import json
import math
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools", "runtime"))
import build_foundation_runtime as bfr


def payload(water):
    roads = {"nodes": [{"blender_xy": [0, 0]}, {"blender_xy": [10, 10]}], "edges": []}
    terrain = {"objects": [{"points_world": [[0, 0, 1], [10, 0, 1], [0, 10, 1], [10, 10, 1]]}]}
    return bfr.build_payload({"features": []}, terrain, roads, water, 2, 2)


class GameplayFlagsTest(unittest.TestCase):
    def test_flags_booleanas_e_ausentes(self):
        water = payload({"gameplay": {"swimmable": False, "diveable": True}})["water"]
        self.assertFalse(water["swimmable"])
        self.assertTrue(water["diveable"])
        self.assertTrue(water["boats_supported"])  # ausente: padrao vigente
        self.assertTrue(payload({})["water"]["swimmable"])

    def test_flag_coagida_reprova_nomeada(self):
        # "false"/"no" virariam True com bool(); 1/[] tambem nao sao contrato.
        for key, value in [("swimmable", "false"), ("diveable", "no"),
                           ("boats_supported", 1), ("swimmable", [])]:
            with self.subTest(key=key, value=value):
                with self.assertRaisesRegex(ValueError, rf"water\.gameplay\.{key}"):
                    payload({"gameplay": {key: value}})

    def test_gameplay_nao_objeto_reprova_nomeado(self):
        for gameplay in ["x", None, []]:
            with self.subTest(gameplay=gameplay):
                with self.assertRaisesRegex(ValueError, "water\\.gameplay deve ser objeto"):
                    payload({"gameplay": gameplay})


class WaterNiveisTest(unittest.TestCase):
    def test_nivel_e_faixa_do_contrato(self):
        water = payload({"water_level_m": 0.5,
                         "volume_vertical_range_m": [-20.0, 0.5]})["water"]
        self.assertEqual(water["level_m"], 0.5)
        self.assertEqual(water["vertical_range_m"], [-20.0, 0.5])
        padrao = payload({})["water"]
        self.assertEqual((padrao["level_m"], padrao["vertical_range_m"]),
                         (0.35, [-16.0, 0.35]))

    def test_nivel_invalido_reprova_nomeado(self):
        # NaN saía no payload como JSON inválido; string/1e308 crus.
        for valor in [math.nan, math.inf, "0.35", True, 1e308, 11.0]:
            with self.subTest(valor=valor):
                with self.assertRaisesRegex(ValueError, "water_level_m"):
                    payload({"water_level_m": valor})

    def test_faixa_invalida_reprova_nomeada(self):
        casos = [[0.35, -16.0], [math.nan, 1.0], ["-16", 0.35],
                 [-16.0], [-16.0, 0.2], "x", None]
        for faixa in casos:
            with self.subTest(faixa=faixa):
                with self.assertRaisesRegex(
                        ValueError, "volume_vertical_range_m"):
                    payload({"volume_vertical_range_m": faixa})

    def test_water_nao_objeto_reprova_nomeado(self):
        with self.assertRaisesRegex(ValueError, "water deve ser objeto"):
            payload("x")

    def test_payload_e_json_estrito(self):
        json.dumps(payload({}), allow_nan=False)


class LoadJsonTest(unittest.TestCase):
    def _load(self, texto):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "doc.json"
            p.write_text(texto, encoding="utf-8")
            return bfr.load_json(p)

    def test_chave_duplicada_e_nan_reprovam(self):
        # Duplicada invertia swimmable false->true no json.loads cru.
        with self.assertRaisesRegex(ValueError, "duplicada"):
            self._load('{"gameplay":{"swimmable":false,"swimmable":true}}')
        with self.assertRaisesRegex(ValueError, "constante JSON"):
            self._load('{"water_level_m":NaN}')

    def test_raiz_nao_objeto_reprova_e_valido_carrega(self):
        with self.assertRaisesRegex(ValueError, "raiz não-objeto"):
            self._load("[]")
        self.assertEqual(self._load('{"a":1}'), {"a": 1})


if __name__ == "__main__":
    unittest.main()
