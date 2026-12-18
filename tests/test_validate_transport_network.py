import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tools.world.validate_transport_network import validate

ROOT = Path(__file__).resolve().parents[1]


def rede_pronta():
    return {
        "approved": True,
        "roads": [{
            "osm_way_id": 1, "direction": "forward",
            "width_status": "survey_verified",
            "lanes_allocation_status": "verified",
        }],
        "segments": [{
            "id": "s1", "osm_way_id": 1,
            "direction_confirmed_from_source": "forward",
            "lane_preview": [{
                "direction": "forward", "offset_osm_right_m": 0.0,
                "index_from_driver_right": 1, "bus_preferred": True,
                "approved": False,
            }],
            "traffic_ready": True, "bus_ready": True, "support_issues": {},
        }],
        "issues": [],
        "bus_routes": [{
            "osm_relation_id": 9, "approved": True,
            "missing_member_way_ids": [], "missing_stop_member_ids": [],
            "clipped_way_runs": [[{"source_member_index": 0}]],
        }],
        "bus_policy": {
            "boarding_side_asset_verified": True,
            "asset_front_axis_verified": True,
        },
    }


class TransportGateTests(unittest.TestCase):
    def test_rede_pronta_de_verdade_aprova(self):
        result = validate(rede_pronta())
        self.assertEqual(result["schema_errors"], [])
        self.assertEqual(result["pending_checks"], 0)
        self.assertIs(result["production_ready"], True)

    def test_rede_vazia_nao_aprova_por_vacuidade(self):
        for approved in (True, "false", 1):
            result = validate({
                "approved": approved, "roads": [], "segments": [],
                "issues": [], "bus_routes": [], "bus_policy": {},
            })
            self.assertIs(result["production_ready"], False, approved)
            self.assertTrue(result["schema_errors"], approved)

    def test_flags_coagidas_nao_contam_como_prontas(self):
        for campo in ("approved",):
            rede = rede_pronta()
            rede[campo] = "false"
            result = validate(rede)
            self.assertIs(result["production_ready"], False)
            self.assertTrue(any(campo in e for e in result["schema_errors"]))
        for campo in ("traffic_ready", "bus_ready"):
            rede = rede_pronta()
            rede["segments"][0][campo] = "false"
            result = validate(rede)
            self.assertIs(result["production_ready"], False, campo)
            self.assertTrue(
                any(campo in e for e in result["schema_errors"]), campo)
        rede = rede_pronta()
        rede["bus_policy"]["boarding_side_asset_verified"] = "false"
        result = validate(rede)
        self.assertIs(result["production_ready"], False)
        self.assertTrue(result["schema_errors"])
        rede = rede_pronta()
        rede["bus_routes"][0]["approved"] = "false"
        rede["bus_routes"][0]["missing_member_way_ids"] = [7]
        result = validate(rede)
        self.assertIs(result["production_ready"], False)
        self.assertGreater(result["pending_checks"], 0)

    def test_faixa_com_tipos_coagidos_reprova_sem_lancar(self):
        rede = rede_pronta()
        lane = rede["segments"][0]["lane_preview"][0]
        lane.update({
            "offset_osm_right_m": "0",
            "index_from_driver_right": True,
            "bus_preferred": "false",
            "approved": "false",
        })
        result = validate(rede)
        self.assertIs(result["production_ready"], False)
        self.assertGreaterEqual(len(result["schema_errors"]), 4)

    def test_rede_real_segue_needs_review(self):
        rede = json.loads((
            ROOT / "world/areas/mvp-centro-lacerda/transport-network.json"
        ).read_text(encoding="utf-8"))
        result = validate(rede)
        self.assertEqual(result["schema_errors"], [])
        self.assertEqual(result["pending_checks"], 977)
        self.assertEqual(result["checked_ways"], 187)
        self.assertEqual(result["checked_segments"], 743)
        self.assertIs(result["production_ready"], False)
        self.assertEqual(result["status"], "needs_review")

    def test_cli_reprova_chave_duplicada_sem_escrever_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            rede = Path(tmp) / "rede.json"
            saida = Path(tmp) / "gate.json"
            texto = json.dumps(rede_pronta())
            rede.write_text(
                '{"approved": false, ' + texto[1:], encoding="utf-8")
            proc = subprocess.run(
                [sys.executable, "tools/world/validate_transport_network.py",
                 "--network", str(rede), "--output", str(saida),
                 "--require-production-ready"],
                cwd=ROOT, capture_output=True, text=True)
            self.assertEqual(proc.returncode, 1, proc.stdout + proc.stderr)
            self.assertIn("duplicada", proc.stderr)
            self.assertFalse(saida.exists())

    def test_estrutura_quebrada_reprova_nomeada_sem_lancar(self):
        for rede in (None, [], {"roads": {}}, {"approved": True}):
            result = validate(copy.deepcopy(rede))
            self.assertIs(result["production_ready"], False, rede)
            self.assertTrue(result["schema_errors"], rede)


if __name__ == "__main__":
    unittest.main()
