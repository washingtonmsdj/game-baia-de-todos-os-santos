import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime.crossing_control import (  # noqa: E402
    decide_crossing_control,
    validate_crossing_control,
)


def crossing(classification, signal_group, ped_phase_min_s="auto",
             crossing_time_min_s=10):
    control = decide_crossing_control(classification, signal_group)
    if ped_phase_min_s == "auto":
        ped_phase_min_s = (crossing_time_min_s
                           if control["control_type"].startswith("signalized")
                           else None)
    return {
        "id": "x",
        "classification": classification,
        "signal_group": signal_group,
        "crossing_time_min_s": crossing_time_min_s,
        "ped_phase_min_s": ped_phase_min_s,
        "control": control,
        "approved": False,
    }


class CrossingControlTest(unittest.TestCase):
    def test_adapt_local_is_adaptation_not_fidelity(self):
        c = crossing("ADAPT_LOCAL", "ped")
        self.assertEqual(c["control"]["control_type"],
                         "signalized_adaptation_candidate")
        self.assertFalse(c["control"]["location_verified"])
        self.assertFalse(c["control"]["fidelity_claim"])
        self.assertEqual(c["control"]["npc_rule"], "wait_signal_phase")
        self.assertEqual(validate_crossing_control(c), [])

    def test_junction_arm_is_unsignalized_candidate_without_ped_phase(self):
        c = crossing("CANDIDATE_JUNCTION_ARM", None)
        self.assertEqual(c["control"]["control_type"],
                         "unsignalized_candidate")
        self.assertEqual(c["control"]["npc_rule"], "gap_acceptance")
        self.assertEqual(c["control"]["vehicle_rule"],
                         "yield_to_pedestrian_in_crossing")
        self.assertIsNone(c["ped_phase_min_s"])
        self.assertEqual(validate_crossing_control(c), [])

    def test_null_signal_group_alone_is_unknown_fail_closed(self):
        # O ponto da decisão: ausência de grupo sem classificação não
        # vira "não semaforizada" por omissão.
        c = crossing(None, None)
        self.assertEqual(c["control"]["control_type"], "unknown_fail_closed")
        self.assertEqual(c["control"]["npc_rule"], "do_not_cross")
        self.assertEqual(validate_crossing_control(c), [])

    def test_verified_unsignalized_and_signalized_claim_fidelity(self):
        u = crossing("OSM_CROSSING_UNCONTROLLED", None)
        self.assertEqual(u["control"]["control_type"],
                         "unsignalized_verified")
        self.assertTrue(u["control"]["fidelity_claim"])
        self.assertEqual(validate_crossing_control(u), [])
        s = crossing("OSM_TRAFFIC_SIGNALS", "ped")
        self.assertEqual(s["control"]["control_type"], "signalized_verified")
        self.assertTrue(s["control"]["location_verified"])
        self.assertEqual(validate_crossing_control(s), [])

    def test_contradictions_fail_closed(self):
        for classification, group in (
                ("OSM_CROSSING_UNCONTROLLED", "ped"),
                ("CANDIDATE_JUNCTION_ARM", "ped"),
                ("ADAPT_LOCAL", None),
                ("OSM_TRAFFIC_SIGNALS", None)):
            c = crossing(classification, group, ped_phase_min_s=None)
            # signal_group da travessia diverge do fail-closed (None)
            # quando havia grupo: validador acusa, decisão não escolhe.
            self.assertEqual(c["control"]["control_type"],
                             "unknown_fail_closed", (classification, group))
            self.assertEqual(c["control"]["npc_rule"], "do_not_cross")

    def test_validator_rejects_ped_phase_on_unsignalized(self):
        c = crossing("CANDIDATE_JUNCTION_ARM", None, ped_phase_min_s=10)
        erros = validate_crossing_control(c)
        self.assertTrue(any("ped_phase_min_s" in e for e in erros), erros)

    def test_validator_rejects_fidelity_without_evidence(self):
        c = crossing("CANDIDATE_JUNCTION_ARM", None)
        c["control"]["fidelity_claim"] = True
        erros = validate_crossing_control(c)
        self.assertTrue(any("fidelity_claim" in e for e in erros), erros)

    def test_decision_never_approves(self):
        for classification, group in (
                ("ADAPT_LOCAL", "ped"),
                ("CANDIDATE_JUNCTION_ARM", None),
                (None, None)):
            self.assertIs(
                decide_crossing_control(classification, group)["approved"],
                False)


if __name__ == "__main__":
    unittest.main()
