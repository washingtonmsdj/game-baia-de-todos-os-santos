from __future__ import annotations

import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.terrain.contrato_costeiro_b51 import ler_vias_contrato_b51  # noqa: E402

CONTRATO = ROOT / "world/areas/mvp-centro-lacerda/coastal-gameplay-b51.json"
VALIDO = {
    "schema": "boas/coastal-gameplay-contract-b51-v1",
    "roads": [
        {"osm_way_id": 456471269, "role": "road_driveable",
         "gameplay_width_m": 5.2,
         "blender_xy": [[-296.67, -199.44], [-227.35, -163.99]]},
        {"osm_way_id": 42, "role": "walkable", "gameplay_width_m": 2.2,
         "blender_xy": [[0, 0], [1, 1]]},
    ],
}


def escrever(tmp, doc):
    path = Path(tmp) / "contrato.json"
    texto = doc if isinstance(doc, str) else json.dumps(doc)
    path.write_text(texto, encoding="utf8")
    return path


class ContratoCosteiroB51Tests(unittest.TestCase):
    def test_valido_exato_e_contrato_real(self):
        with tempfile.TemporaryDirectory() as tmp:
            vias = ler_vias_contrato_b51(escrever(tmp, VALIDO))
        self.assertEqual(vias[0]["gameplay_width_m"], 5.2)
        self.assertEqual(vias[0]["blender_xy"][0], [-296.67, -199.44])
        self.assertEqual(vias[1]["role"], "walkable")
        reais = ler_vias_contrato_b51(CONTRATO)
        self.assertEqual(len(reais), 9)
        self.assertIn(456471269, [v["osm_way_id"] for v in reais])

    def test_quebrados_reprovam_nomeados(self):
        # Sonda 18/12: largura duplicada 99 vencia, ["nan", true]
        # coagia para [NaN, 1.0], role com typo caía no limite de
        # veículo e osm_way_id duplicado era aceito nos dois scripts.
        casos = []
        dup = json.dumps(VALIDO).replace(
            '"gameplay_width_m": 5.2',
            '"gameplay_width_m": 5.2, "gameplay_width_m": 99')
        casos.append(dup)
        for mutar in (
                lambda d: d["roads"][0].update(
                    blender_xy=[["nan", True], [-227, -164]]),
                lambda d: d["roads"][0].update(role="walkabel"),
                lambda d: d["roads"][1].update(osm_way_id=456471269),
                lambda d: d["roads"][0].update(gameplay_width_m=99),
                lambda d: d["roads"][0].update(gameplay_width_m="5.2"),
                lambda d: d["roads"][0].update(osm_way_id=True),
                lambda d: d["roads"][0].update(blender_xy=[[0, 0]]),
                lambda d: d.update(schema="outro"),
                lambda d: d.update(roads=[]),
        ):
            doc = copy.deepcopy(VALIDO)
            mutar(doc)
            casos.append(doc)
        casos.append('{"schema": "boas/coastal-gameplay-contract-b51-v1",'
                     ' "roads": [{"osm_way_id": 1, "role": "walkable",'
                     ' "gameplay_width_m": NaN,'
                     ' "blender_xy": [[0, 0], [1, 1]]}]}')
        with tempfile.TemporaryDirectory() as tmp:
            for caso in casos:
                with self.assertRaises(SystemExit):
                    ler_vias_contrato_b51(escrever(tmp, caso))

    def test_import_de_dentro_de_tools_terrain(self):
        codigo = (
            "from contrato_costeiro_b51 import ler_vias_contrato_b51;"
            f"print(len(ler_vias_contrato_b51({str(CONTRATO)!r})))")
        r = subprocess.run(
            [sys.executable, "-c", codigo],
            cwd=ROOT / "tools/terrain", capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "9")


if __name__ == "__main__":
    unittest.main()
