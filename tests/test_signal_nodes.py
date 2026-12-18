import copy
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime.signal_nodes import (  # noqa: E402
    build_document,
    head_states,
    main,
    pedestrian_may_enter,
    serialize,
    validate_signal_nodes,
)

# Recorte real do slice vigente (chile-ajuda-vassouras, terrain_review,
# ped ainda 10 s no JSON gerado): crossing/signals/phases medidos no PC.
SLICE = {
    "id": "chile-ajuda-vassouras",
    "status": "terrain_review",
    "coordinate_space": "X,Z,-Y",
    "crossing": {
        "id": "slice-crossing-chile",
        "source_pedestrian_way_id": 1321755864,
        "classification": "ADAPT_LOCAL",
        "points": [[-19.67313, 66.651927, 88.43168], [-12.32746, 66.67562, 95.21703]],
    },
    "signals": [
        {"group": "main", "stop_position": [-31.27482, 66.25067, 109.0147],
         "position": [-34.57724, 66.25067, 106.18335]},
        {"group": "side", "stop_position": [-14.4442, 66.25067, 107.81912],
         "position": [-16.58772, 66.25067, 110.26204]},
    ],
    "phases": [
        {"name": "Chile", "group": "main", "seconds": 14},
        {"name": "Amarelo Chile", "group": "mainAmber", "seconds": 3},
        {"name": "Limpeza", "group": "allRed", "seconds": 2},
        {"name": "Vassouras", "group": "side", "seconds": 12},
        {"name": "Amarelo Vassouras", "group": "sideAmber", "seconds": 3},
        {"name": "Limpeza", "group": "allRed", "seconds": 2},
        {"name": "Travessia", "group": "ped", "seconds": 10},
        {"name": "Limpeza pedonal", "group": "allRed", "seconds": 3},
    ],
}
SOURCE_BYTES = json.dumps(SLICE).encode()


def build(slice_doc=SLICE):
    return build_document(
        slice_doc, source_file="public/data/urban_slice.json",
        source_bytes=SOURCE_BYTES,
    )


class SignalNodesTest(unittest.TestCase):
    def test_provenance_stamps_exact_source_bytes(self):
        doc = build()
        prov = doc["provenance"]
        self.assertEqual(prov["generated_by"], "tools/runtime/signal_nodes.py")
        self.assertEqual(
            prov["source_sha256"], hashlib.sha256(SOURCE_BYTES).hexdigest())
        self.assertEqual(prov["source_slice_status"], "terrain_review")
        # Slice sem source: null honesto + aviso, nunca fonte inventada.
        self.assertIsNone(prov["source_slice_source"])
        self.assertTrue(any("sem source" in a for a in doc["avisos"]))

    def test_provenance_carries_slice_source_when_stamped(self):
        stamped = copy.deepcopy(SLICE)
        stamped["source"] = {"file": "blender/x.blend", "revision": "R30B.30",
                             "sha256": "a" * 64, "exporter": "urban_slice_apply.py"}
        doc = build(stamped)
        self.assertEqual(doc["provenance"]["source_slice_source"]["revision"],
                         "R30B.30")
        self.assertFalse(any("sem source" in a for a in doc["avisos"]))

    def test_waiting_nodes_and_opposite_heads_with_authored_meshes(self):
        doc = build()
        self.assertEqual([n["id"] for n in doc["nodes"]],
                         ["slice-crossing-chile:a", "slice-crossing-chile:b"])
        ped = [h for h in doc["heads"] if h["kind"] == "pedestrian-signal-head"]
        self.assertEqual(ped[0]["position"], SLICE["crossing"]["points"][1])
        self.assertEqual(ped[1]["position"], SLICE["crossing"]["points"][0])
        # Mesh autorada no lado oposto: espera a -> _1, espera b -> _0.
        self.assertEqual(ped[0]["lamp_mesh_names"]["red"], "SLICE_LAMP_ped_red_1")
        self.assertEqual(ped[1]["lamp_mesh_names"]["green"], "SLICE_LAMP_ped_green_0")
        self.assertTrue(doc["validation"]["ok"], doc["validation"])

    def test_ped_10s_fails_gate_ped_12s_passes(self):
        doc = build()
        self.assertEqual(doc["timing"]["ped_minimum_s"], 10.33)
        self.assertFalse(doc["timing"]["ped_phase_ok"])
        self.assertFalse(pedestrian_may_enter(doc, "ped"))
        fixed = copy.deepcopy(SLICE)
        for phase in fixed["phases"]:
            if phase["group"] == "ped":
                phase["seconds"] = 12
        doc12 = build(fixed)
        self.assertTrue(doc12["timing"]["ped_phase_ok"])
        self.assertTrue(pedestrian_may_enter(doc12, "ped"))
        self.assertFalse(pedestrian_may_enter(doc12, "main"))

    def test_adapt_local_control_decision_is_gameplay_adaptation(self):
        doc = build()
        control = doc["crossing"]["control"]
        self.assertEqual(control["schema"],
                         "boas/crossing-control-decision-v1")
        self.assertEqual(control["control_type"],
                         "signalized_adaptation_candidate")
        self.assertFalse(control["location_verified"])
        self.assertFalse(control["fidelity_claim"])
        self.assertEqual(doc["timing"]["purpose"],
                         "gameplay_adaptation_candidate")
        self.assertFalse(doc["timing"]["fidelity_claim"])
        self.assertTrue(doc["validation"]["ok"], doc["validation"])
        # Documento antigo sem decisão não autoriza entrada por fase.
        legacy = build()
        del legacy["crossing"]["control"]
        legacy["timing"]["ped_phase_ok"] = True
        self.assertFalse(pedestrian_may_enter(legacy, "ped"))

    def test_no_phase_conflicts_ped_and_car_green(self):
        doc = build()
        for phase in doc["phases"]:
            state = head_states(doc, phase["group"])
            ped_green = any(v == "green" for k, v in state.items() if ":ped:" in k)
            car_green = any(
                state[h["id"]] == "green" for h in doc["heads"]
                if h["kind"] == "vehicle-signal-head")
            self.assertFalse(ped_green and car_green, phase["group"])

    def test_blocked_without_declared_crossing(self):
        broken = copy.deepcopy(SLICE)
        broken["crossing"] = {"id": "slice-crossing-chile"}
        doc = build(broken)
        self.assertEqual(doc["status"], "blocked")
        self.assertFalse(doc["validation"]["ok"])

    def test_validator_rejects_amber_on_pedestrian_head(self):
        doc = build()
        doc["heads"][0]["lamps"].append("amber")
        self.assertFalse(validate_signal_nodes(doc)["ok"])

    def test_deterministic_serialization(self):
        self.assertEqual(serialize(build()), serialize(build()))
        self.assertFalse(build()["approved"])
        self.assertEqual(build()["status"], "candidate")

    def test_main_rejeita_json_nao_estrito_sem_escrever(self):
        # NaN na fase ped gerava signal-nodes com ped_phase_s=NaN e
        # validation ok; chave duplicada idem passava (sonda 18/12).
        nan_slice = copy.deepcopy(SLICE)
        for phase in nan_slice["phases"]:
            if phase["group"] == "ped":
                phase["seconds"] = float("nan")
        casos = [
            json.dumps(nan_slice),
            '{"id": "errado",' + json.dumps(SLICE)[1:],
        ]
        for texto in casos:
            with tempfile.TemporaryDirectory() as td:
                entrada = Path(td) / "urban_slice.json"
                saida = Path(td) / "signal-nodes.json"
                entrada.write_text(texto, encoding="utf-8")
                rc = main(["--input", str(entrada), "--output", str(saida)])
                self.assertEqual(rc, 1)
                self.assertFalse(saida.exists())


if __name__ == "__main__":
    unittest.main()
