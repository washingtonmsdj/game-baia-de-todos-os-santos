"""Contrato de travessias da rede autoral (onda 2, tarefa 8).

Prova sobre dado sintético (regras, exclusões, conflitos, dívida,
fail-closed) e sobre o dado versionado (global.json do pacote
network, corredor, sidewalk-network e signal-nodes): toda travessia
com regra declarada, nenhum semáforo inventado, timing da Chile com
dono único e igual nos três dados, conectividade preservada.
"""
import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools" / "world"))
import authored_streets as st  # noqa: E402
from tools.runtime.crossing_control import (  # noqa: E402
    timing_travessia, validate_crossing_collection)

DATA = ROOT / "prototypes/threejs-water-lab/public/data"


def load(rel):
    return json.loads((DATA / rel).read_text(encoding="utf-8"))


def synthetic():
    # duas calçadas ligadas por 3 bocas: normal, longa redundante e
    # degenerada; faixa cruza a normal, conector em outro nível cruza
    # em planta a longa (não é conflito)
    nodes = {}
    edges = []
    for i, x in enumerate((0.0, 30.0, 60.0)):
        for side, z in (("left", -5.0), ("right", 5.0)):
            nid = f"sw:chain:c{i}|{side}|0.00"
            nodes[nid] = {"id": nid, "kind": "sidewalk",
                          "position": [x, 10.0, z]}
        edges.append({"from": f"sw:chain:c{i}|left|0.00",
                      "to": f"sw:chain:c{i}|right|0.00",
                      "kind": "crossing_unmarked", "curb_step_m": 0.15,
                      "approved": False,
                      "note": "boca do braço sem travessia no dado de controle"})
    for side in ("left", "right"):
        for i in range(2):
            edges.append({"from": f"sw:chain:c{i}|{side}|0.00",
                          "to": f"sw:chain:c{i + 1}|{side}|0.00",
                          "kind": "sidewalk"})
    # boca longa redundante (20 m) entre os mesmos lados
    nodes["sw:chain:longa|left|0.00"] = {
        "id": "sw:chain:longa|left|0.00", "kind": "sidewalk",
        "position": [0.0, 10.0, -10.0]}
    nodes["sw:chain:longa|right|0.00"] = {
        "id": "sw:chain:longa|right|0.00", "kind": "sidewalk",
        "position": [0.0, 10.0, 10.0]}
    edges.append({"from": "sw:chain:longa|left|0.00",
                  "to": "sw:chain:longa|right|0.00",
                  "kind": "crossing_unmarked", "curb_step_m": 0.15,
                  "approved": False,
                  "note": "boca do braço sem travessia no dado de controle"})
    edges.append({"from": "sw:chain:c0|left|0.00",
                  "to": "sw:chain:longa|left|0.00", "kind": "sidewalk"})
    edges.append({"from": "sw:chain:c0|right|0.00",
                  "to": "sw:chain:longa|right|0.00", "kind": "sidewalk"})
    road = {"role": "traffic",
            "lanes": [{"id": "lane:c0:0", "width_m": 3.4, "approved": False,
                       "points": [[-10.0, 10.0, 0.0], [70.0, 10.0, 0.0]]}],
            "connectors": [{"id": "conn:alto", "approved": False,
                            "turn_restrictions": "nao_aplicadas_pendente",
                            "points": [[-5.0, 30.0, 0.0], [5.0, 30.0, 0.0]]}]}
    return nodes, edges, road


class SyntheticContractTest(unittest.TestCase):
    def test_normaliza_regra_conflito_e_divida(self):
        nodes, edges, road = synthetic()
        rep = st.aplicar_contrato_travessias(
            nodes, edges, road, stub_chain_ids=["stub:x"])
        crossings = [e for e in edges if e["kind"] == "crossing"]
        self.assertEqual(len(crossings), 4)
        self.assertTrue(all(e["marking"] == "unmarked" for e in crossings))
        self.assertTrue(all(e["classification"] == "AUTHORED_ARM_MOUTH"
                            for e in crossings))
        self.assertEqual(rep["crossings_without_control"], 0)
        # longa redundante excluída com motivo; normais brecha+cedência
        self.assertEqual(rep["crossings_excluded"], 1)
        self.assertIn("longa demais",
                      rep["crossings_excluded_detail"][0]["reason"])
        normais = [e for e in crossings
                   if e["control"]["npc_rule"] == "gap_acceptance"]
        self.assertEqual(len(normais), 3)
        for e in normais:
            self.assertEqual(e["control"]["vehicle_rule"],
                             "yield_to_pedestrian_in_crossing")
            self.assertEqual(e["width_m"], 1.7)
            self.assertEqual(e["width_status"], "unverified")
            self.assertIs(e["approved"], False)
            self.assertIn("lane:c0:0", e["conflict_lane_ids"])
            # conector 20 m acima não é conflito (altura)
            self.assertNotIn("conn:alto", e["conflict_lane_ids"])
        longa = next(e for e in crossings
                     if e["control"]["npc_rule"] == "do_not_cross")
        self.assertIn("conn:alto", longa["conflict_height_dropped_ids"])
        self.assertEqual(validate_crossing_collection(crossings), [])
        debt = road["debt"]
        self.assertEqual(debt["turn_restrictions"]["connectors_affected"], 1)
        self.assertEqual(debt["stubs_without_lanes"],
                         {"count": 1, "chain_ids": ["stub:x"]})
        self.assertEqual(debt["lane_width"]["status"],
                         "candidate_unverified")

    def test_idempotente_e_ids_estaveis(self):
        nodes, edges, road = synthetic()
        st.aplicar_contrato_travessias(nodes, edges, road)
        antes = json.dumps({"e": edges, "r": road}, sort_keys=True)
        ids = [e["id"] for e in edges if e["kind"] == "crossing"]
        st.aplicar_contrato_travessias(nodes, edges, road)
        self.assertEqual(antes, json.dumps({"e": edges, "r": road},
                                           sort_keys=True))
        self.assertEqual(ids, [e["id"] for e in edges
                               if e["kind"] == "crossing"])
        self.assertEqual(len(set(ids)), len(ids))

    def test_fail_closed_sem_travessia_ou_id_duplicado(self):
        nodes, edges, road = synthetic()
        sem = [e for e in edges if e["kind"] == "sidewalk"]
        with self.assertRaises(st.StreetError):
            st.aplicar_contrato_travessias(nodes, sem, road)
        nodes, edges, road = synthetic()
        edges.append(dict(edges[0]))  # mesma boca duas vezes
        with self.assertRaises(st.StreetError):
            st.aplicar_contrato_travessias(nodes, edges, road)


class VersionedDataTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.glob = load("authored-streets/network/global.json")
        cls.manifest = load("authored-streets/network/manifest.json")
        cls.sidewalk = load("sidewalk-network.json")
        cls.signal = load("signal-nodes.json")
        cls.crossings = [e for e in cls.glob["navigation"]["edges"]
                         if e.get("kind") == "crossing"]

    def test_cobertura_sem_semaforo_inventado(self):
        self.assertFalse(any(
            e.get("kind") == "crossing_unmarked"
            for e in self.glob["navigation"]["edges"]))
        self.assertEqual(len(self.crossings), 510)
        self.assertEqual(validate_crossing_collection(self.crossings), [])
        tipos = {}
        for e in self.crossings:
            tipos[e["control"]["control_type"]] = \
                tipos.get(e["control"]["control_type"], 0) + 1
            self.assertIs(e["approved"], False)
            self.assertIs(e["control"]["approved"], False)
            self.assertIn("conflict_lane_ids", e)
        self.assertEqual(tipos, {
            "signalized_adaptation_candidate": 1,
            "unsignalized_candidate": 492,
            "unknown_fail_closed": 17})
        chile = next(e for e in self.crossings
                     if e.get("crossing_id") == "slice-crossing-chile")
        self.assertFalse(chile["control"]["location_verified"])
        self.assertFalse(chile["control"]["fidelity_claim"])
        gates = self.glob["crossing_gates"]
        self.assertEqual(gates["crossings_without_control"], 0)
        self.assertEqual(gates["crossings_by_control_type"], tipos)
        self.assertEqual(self.manifest["gates"]["crossings"], gates)
        self.assertGreaterEqual(
            gates["nav_largest_share_after_exclusions"], 0.99)

    def test_timing_chile_unico_nos_tres_dados(self):
        chile_nav = next(e for e in self.crossings
                         if e.get("crossing_id") == "slice-crossing-chile")
        chile_sw = next(c for c in self.sidewalk["crossings"]
                        if c["id"] == "slice-crossing-chile")
        chile_sig = self.signal["crossing"]
        esperado = timing_travessia(10.0, sinalizada=True)
        for c in (chile_nav, chile_sw, chile_sig):
            self.assertEqual(c["timing_length_m"], 10.0)
            self.assertEqual(c["ped_phase_min_s"],
                             esperado["ped_phase_min_s"])
            self.assertEqual(c["crossing_time_min_s"],
                             esperado["crossing_time_min_s"])
        # fase vigente do slice não foi mexida e cobre o mínimo
        self.assertEqual(self.signal["timing"]["ped_phase_s"], 12)
        self.assertTrue(self.signal["timing"]["ped_phase_ok"])
        # as 9 declaradas da calçada: brecha pela fórmula única
        for c in self.sidewalk["crossings"]:
            t = timing_travessia(c["timing_length_m"],
                                 sinalizada=c["ped_phase_min_s"] is not None)
            self.assertEqual(c["crossing_time_min_s"],
                             t["crossing_time_min_s"], c["id"])

    def test_divida_contavel(self):
        road = self.glob["road_network"]
        debt = road["debt"]
        pendentes = sum(1 for c in road["connectors"]
                        if c.get("turn_restrictions")
                        == "nao_aplicadas_pendente")
        self.assertEqual(debt["turn_restrictions"]["connectors_affected"],
                         pendentes)
        self.assertEqual(debt["turn_restrictions"]["connectors_total"],
                         len(road["connectors"]))
        self.assertEqual(debt["lane_width"]["lanes"], len(road["lanes"]))

    def test_validador_morde(self):
        # remover control de uma travessia reprova nomeando-a
        adulterado = copy.deepcopy(self.crossings[:5])
        del adulterado[2]["control"]
        erros = validate_crossing_collection(adulterado)
        self.assertTrue(any(adulterado[2]["id"] in e for e in erros), erros)
        # timing da Chile adulterado reprova
        chile = copy.deepcopy(next(
            e for e in self.crossings
            if e.get("crossing_id") == "slice-crossing-chile"))
        chile["ped_phase_min_s"] = 13
        erros = validate_crossing_collection([chile])
        self.assertTrue(any("ped_phase_min_s" in e for e in erros), erros)

    def test_corredor_tem_declaradas_com_regra(self):
        doc = load("authored-streets/chile-ajuda-vassouras.json")
        crossings = [e for e in doc["navigation"]["edges"]
                     if e.get("kind") == "crossing"]
        self.assertEqual(validate_crossing_collection(crossings), [])
        marcadas = [e for e in crossings if e["marking"] == "marked"]
        # Chile + 9 declaradas da calçada, sem duplicar boca de braço
        self.assertEqual(len(marcadas), 10)
        self.assertEqual(doc["gates"]["crossings_without_control"], 0)
        self.assertIs(doc["approved"], False)


if __name__ == "__main__":
    unittest.main()
