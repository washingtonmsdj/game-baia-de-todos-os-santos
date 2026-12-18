from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/world/build_coastal_gameplay_contract_b51.py"
_spec = importlib.util.spec_from_file_location(
    "build_coastal_gameplay_contract_b51", SCRIPT)
mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mod)

PROD = {"runtime": {"road_widths_gameplay_m":
                    {"default": 4.8, "residential": 5.2}}}
VIA = {"tags": {"highway": "residential", "name": "Rua X", "lanes": "2"},
       "osm_id": 42, "blender_xy": [[-400, 0], [-390.5, -10]]}
PE = {"tags": {"highway": "footway"}, "osm_id": 7,
      "blender_xy": [[-300, 0], [-290, 0]]}
FORA = {"tags": {"highway": "primary"}, "osm_id": 9,
        "blender_xy": [[0, 0], [10, 0]]}


def _struct(*vias):
    return {"features": list(vias)}


class CoastalGameplayContractB51Tests(unittest.TestCase):
    def test_valido_exato_e_fora_da_bbox_fora(self):
        out = mod.construir_contrato(PROD, _struct(VIA, PE, FORA))
        self.assertEqual([r["osm_way_id"] for r in out["roads"]], [7, 42])
        rua, pe = out["roads"][1], out["roads"][0]
        self.assertEqual(rua["gameplay_width_m"], 5.2)
        self.assertEqual(rua["blender_xy"], [[-400.0, 0.0], [-390.5, -10.0]])
        self.assertEqual(rua["role"], "road_driveable")
        self.assertEqual(pe["gameplay_width_m"], 2.2)
        self.assertEqual(pe["role"], "walkable")
        self.assertIs(out["terrain"]["runtime_approved"], False)

    def test_quebrado_reprova_nomeado(self):
        # Sonda 18/12: osm_id true virava via 1, y true virava 1.0 e
        # coordenada NaN saía literal no contrato com rc 0.
        casos = (
            (PROD, _struct({**VIA, "osm_id": True})),
            (PROD, _struct({**VIA, "osm_id": "42"})),
            (PROD, _struct({**VIA, "blender_xy": [[-400, True]]})),
            (PROD, _struct({**VIA, "blender_xy": [["-400", 0]]})),
            (PROD, _struct({**VIA, "blender_xy": [[float("nan"), 0]]})),
            (PROD, _struct({**VIA, "blender_xy": [[-400, 0, 1]]})),
            (PROD, _struct(VIA, VIA)),
            (PROD, _struct({**VIA, "tags": {"highway": 123}})),
            (PROD, _struct({**VIA, "tags": {"highway": "residential",
                                            "width": 3}})),
            ({"runtime": {"road_widths_gameplay_m": {"residential": 5}}},
             _struct(VIA)),
            ({"runtime": {"road_widths_gameplay_m":
                          {"default": True}}}, _struct(VIA)),
            ({"runtime": {"road_widths_gameplay_m":
                          {"default": float("inf")}}}, _struct(VIA)),
        )
        for prod, struct in casos:
            with self.assertRaises(SystemExit, msg=repr(struct)):
                mod.construir_contrato(prod, struct)

    def _raiz(self, td, prod_texto, struct_texto):
        root = Path(td)
        area = root / "world/areas/mvp-centro-lacerda"
        arte = root / "artifacts/structural-pipeline/mvp-centro-lacerda"
        area.mkdir(parents=True)
        arte.mkdir(parents=True)
        (area / "production.json").write_text(prod_texto, encoding="utf8")
        (arte / "structural_reference.json").write_text(
            struct_texto, encoding="utf8")
        saida = area / "coastal-gameplay-b51.json"
        saida.write_text("sentinela", encoding="utf8")
        return root, saida

    def test_cli_valido_e_duplicada_sem_escrever(self):
        with tempfile.TemporaryDirectory() as td:
            root, saida = self._raiz(
                td, json.dumps(PROD), json.dumps(_struct(VIA, PE)))
            self.assertEqual(mod.main(root), 0)
            doc = json.loads(saida.read_text(encoding="utf8"))
            self.assertEqual(len(doc["roads"]), 2)
        # "residential" duplicada fazia a última (99) vencer em silêncio.
        with tempfile.TemporaryDirectory() as td:
            root, saida = self._raiz(
                td,
                '{"runtime":{"road_widths_gameplay_m":'
                '{"default":4.8,"residential":5.2,"residential":99}}}',
                json.dumps(_struct(VIA)))
            with self.assertRaises(SystemExit):
                mod.main(root)
            self.assertEqual(saida.read_text(encoding="utf8"), "sentinela")
        with tempfile.TemporaryDirectory() as td:
            root, saida = self._raiz(
                td, json.dumps(PROD),
                '{"features":[{"tags":{"highway":"footway"},"osm_id":7,'
                '"blender_xy":[[NaN,0],[-400,0]]}]}')
            with self.assertRaises(SystemExit):
                mod.main(root)
            self.assertEqual(saida.read_text(encoding="utf8"), "sentinela")

    def test_fallback_import_de_dentro_de_tools_world(self):
        p = subprocess.run(
            [sys.executable, "-c",
             "import build_coastal_gameplay_contract_b51 as m; "
             "print(m.BBOX['min_x'])"],
            cwd=SCRIPT.parent, capture_output=True, text=True, timeout=30)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(p.stdout.strip(), "-560.0")


if __name__ == "__main__":
    unittest.main()
