import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime.crossing_control import (  # noqa: E402
    decide_crossing_control,
    timing_travessia,
    validate_crossing_collection,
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

    def test_authored_arm_mouth_is_candidate_with_honest_provenance(self):
        c = crossing("AUTHORED_ARM_MOUTH", None)
        self.assertEqual(c["control"]["control_type"],
                         "unsignalized_candidate")
        self.assertEqual(c["control"]["npc_rule"], "gap_acceptance")
        self.assertEqual(c["control"]["vehicle_rule"],
                         "yield_to_pedestrian_in_crossing")
        self.assertFalse(c["control"]["location_verified"])
        self.assertFalse(c["control"]["fidelity_claim"])
        self.assertIn("geometria", c["control"]["reason"])
        self.assertEqual(validate_crossing_control(c), [])
        # boca de braço com grupo sem evidência: fail-closed
        c2 = crossing("AUTHORED_ARM_MOUTH", "ped", ped_phase_min_s=None)
        self.assertEqual(c2["control"]["control_type"],
                         "unknown_fail_closed")

    def test_timing_travessia_dono_unico(self):
        # Chile: comprimento canônico declarado 10,0 m -> mínimo
        # contínuo 10,33 s, fase mínima 11 s (fase vigente 12 s passa)
        t = timing_travessia(10.0, sinalizada=True)
        self.assertEqual(t["ped_phase_min_s"], 11)
        self.assertEqual(t["crossing_time_min_s"], 11)
        self.assertAlmostEqual(t["ped_minimum_s"], 10.333, places=3)
        self.assertIsNone(t["espera_observacao_s"])
        # brecha calibrada 15/12 mantida: ceil(8/2,7)+2 = 5
        g = timing_travessia(8.0, sinalizada=False)
        self.assertEqual(g["crossing_time_min_s"], 5)
        self.assertIsNone(g["ped_phase_min_s"])
        self.assertEqual(g["espera_observacao_s"], 1)
        for ruim in (0, -1, None, float("inf")):
            with self.assertRaises(ValueError):
                timing_travessia(ruim, sinalizada=True)

    def test_validator_rejects_timing_adulterado_e_dimensao_ruim(self):
        c = crossing("ADAPT_LOCAL", "ped")
        c["length_m"] = 9.2
        c["timing_length_m"] = 10.0
        c["crossing_time_min_s"] = 11
        c["ped_phase_min_s"] = 11
        self.assertEqual(validate_crossing_control(c), [])
        c["ped_phase_min_s"] = 13  # fórmula antiga 1,0 m/s
        erros = validate_crossing_control(c)
        self.assertTrue(any("ped_phase_min_s" in e for e in erros), erros)
        c["ped_phase_min_s"] = 11
        c["width_m"] = 0
        erros = validate_crossing_control(c)
        self.assertTrue(any("width_m" in e for e in erros), erros)

    def test_coagido_nao_fabrica_verificado(self):
        # Regressão 18/12: location_verified="false"/1 (truthy)
        # promovia a signalized_verified com fidelity_claim; grupo
        # não-texto era gravado como verificado e classificação
        # não-texto lançava AttributeError em vez de fail-closed.
        for coagido in ("false", 1, [], {}):
            d = decide_crossing_control(
                None, "ped", location_verified=coagido)
            self.assertEqual(d["control_type"], "unknown_fail_closed", coagido)
            self.assertFalse(d["location_verified"])
            self.assertFalse(d["fidelity_claim"])
        adapt = decide_crossing_control(
            "ADAPT_LOCAL", "ped", location_verified="false")
        self.assertEqual(adapt["control_type"],
                         "signalized_adaptation_candidate")
        self.assertFalse(adapt["fidelity_claim"])
        for grupo in (123, ["ped"], True, ""):
            d = decide_crossing_control("OSM_TRAFFIC_SIGNALS", grupo)
            self.assertEqual(d["control_type"], "unknown_fail_closed", grupo)
            self.assertIsNone(d["signal_group"])
        for cls in (123, ["ADAPT_LOCAL"], True):
            d = decide_crossing_control(cls, "ped")
            self.assertEqual(d["control_type"], "unknown_fail_closed", cls)
        # Caminho válido intacto: True de verdade verifica.
        ok = decide_crossing_control(None, "ped", location_verified=True)
        self.assertEqual(ok["control_type"], "signalized_verified")
        self.assertTrue(ok["fidelity_claim"])
        # Validador: 0/"false" no dado reprova nomeado, não passa
        # como false do contrato; grupo numérico idem.
        c = crossing("CANDIDATE_JUNCTION_ARM", None)
        c["control"]["fidelity_claim"] = 0
        c["control"]["location_verified"] = "false"
        erros = validate_crossing_control(c)
        self.assertTrue(any("fidelity_claim deve ser booleano" in e
                            for e in erros), erros)
        self.assertTrue(any("location_verified deve ser booleano" in e
                            for e in erros), erros)
        c2 = crossing("OSM_TRAFFIC_SIGNALS", "ped")
        c2["signal_group"] = c2["control"]["signal_group"] = 123
        erros = validate_crossing_control(c2)
        self.assertTrue(any("signal_group inválido" in e for e in erros), erros)
        # Timing: sinalizada coagida não gera fase; length bool reprova.
        self.assertIsNone(
            timing_travessia(10.0, sinalizada="false")["ped_phase_min_s"])
        with self.assertRaises(ValueError):
            timing_travessia(True, sinalizada=True)

    def test_collection_rejects_duplicate_id_and_missing_control(self):
        a = crossing("AUTHORED_ARM_MOUTH", None)
        b = crossing("AUTHORED_ARM_MOUTH", None)
        erros = validate_crossing_collection([a, b])
        self.assertTrue(any("duplicado" in e for e in erros), erros)
        sem = {"id": "sem-regra", "signal_group": None}
        erros = validate_crossing_collection([sem])
        self.assertTrue(any("sem-regra" in e for e in erros), erros)
        self.assertTrue(validate_crossing_collection([]))


if __name__ == "__main__":
    unittest.main()
