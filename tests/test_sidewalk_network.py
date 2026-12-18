#!/usr/bin/env python3
"""Teste sintético: rua mais larga que a faixa (caso medido no slice)."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools", "runtime"))
from sidewalk_network import Index, triangles, measure_offsets, generate


def strip(role, x0, x1, z0, z1, y):
    return {"role": role,
            "positions": [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1],
            "indices": [0, 1, 2, 0, 2, 3]}


def scene(walk_right=(3.2, 5.7), walk_left=(-5.7, -3.2)):
    surfaces = [strip("road", -10, 50, -3.2, 3.2, 10.0)]
    if walk_right:
        surfaces.append(strip("walkable", -10, 50, *walk_right, 10.12))
    if walk_left:
        surfaces.append(strip("walkable", -10, 50, *walk_left, 10.12))
    rede = {"schema": "boas/road-network-v1", "status": "terrain_review",
            "nodes": [{"id": "a", "position": [0, 10, 0]},
                      {"id": "b", "position": [40, 10, 0]}],
            "edges": [{"id": "e1", "from": "a", "to": "b"}],
            "lanes": [{"edge_id": "e1", "width_m": 3.2}]}
    paradas = {"stops": [{"id": "p1", "edge_id": "e1", "s_m": 20,
                          "pose": {"s_porta_m": 18.8}}]}
    return rede, paradas, Index(triangles(surfaces))


def check_offset_da_borda_real():
    rede, _, index = scene()
    m = measure_offsets(rede, index)
    # borda interna 3,2 (não lane/2=1,6); centro 3,2+1,05=4,25
    assert m[("e1", "right")]["status"] == "measured", m
    assert abs(m[("e1", "right")]["borda_interna_m"] - 3.2) < 0.15, m
    assert abs(m[("e1", "right")]["offset_m"] - 4.25) < 0.15, m
    assert abs(m[("e1", "left")]["offset_m"] - 4.25) < 0.15, m


def check_faixa_estreita_centro_no_meio():
    rede, _, index = scene(walk_right=(3.2, 4.4))  # faixa de 1,2 m
    m = measure_offsets(rede, index)
    assert abs(m[("e1", "right")]["offset_m"] - 3.8) < 0.15, m


def check_sem_walkable_fallback_declarado():
    rede, _, index = scene(walk_right=None)
    m = measure_offsets(rede, index)
    assert m[("e1", "right")]["status"] == "unmeasured", m
    assert m[("e1", "right")]["offset_m"] == 2.75, m


def check_rede_gerada_sobre_walkable():
    rede, paradas, index = scene()
    doc = generate(rede, paradas, index, measure_offsets(rede, index))
    assert not doc["validation"]["erros"], doc["validation"]
    for n in doc["nodes"]:
        x, y, z = n["position"]
        assert index.support(x, z) is not None, n
        assert index.road(x, z) is None, n
        assert abs(y - 10.12) < 0.01, n  # drape do suporte
    plat = next(n for n in doc["nodes"] if n["id"] == "bus-stop:p1")
    assert abs(plat["position"][2] - 4.25) < 0.15, plat
    assert doc["validation"]["paradas_alcancaveis"]["p1"] == ["p1"]


def check_canto_recua_da_pista_transversal():
    rede, paradas, index = scene()
    doc = generate(rede, paradas, index, measure_offsets(rede, index))
    corner = next(n for n in doc["nodes"]
                  if n["id"] == "corner:e1:right:from")
    assert corner["s_m"] >= 3.0, corner  # recuo ~ borda interna


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("check_")]
    for t in tests:
        t()
        print("ok", t.__name__)
    print(f"{len(tests)}/{len(tests)} verdes")


import unittest as _unittest
class TestSidewalkNetwork(_unittest.TestCase):
    def test_offset(self): check_offset_da_borda_real()
    def test_faixa_estreita(self): check_faixa_estreita_centro_no_meio()
    def test_sem_walkable(self): check_sem_walkable_fallback_declarado()
    def test_rede_gerada(self): check_rede_gerada_sobre_walkable()
    def test_canto(self): check_canto_recua_da_pista_transversal()
    def test_travessia_declarada(self): check_travessia_declarada_liga_componentes()
    def test_entrada_json_estrito(self):
        import sidewalk_network as sn
        for txt in (b'{"approved":true,"approved":false}',
                    b'{"x":NaN}', b'{"x":1e999}', b'[]'):
            with self.assertRaises(ValueError):
                sn._ler_doc_objeto(txt, "rede viária")
        self.assertEqual(sn._ler_doc_objeto(b'{"a":1}', "rede"), {"a": 1})
    def test_travessia_existente(self): check_travessia_existente_tem_prioridade_e_snap()


def _declare_scene(crossings=None):
    from sidewalk_network import declare_crossings
    rede = {"nodes": [{"id": "a", "position": [0, 10, 0]},
                      {"id": "b", "position": [40, 10, 0]}],
            "edges": [{"id": "e1", "from": "a", "to": "b"}],
            "crossings": crossings or []}
    nodes = [{"id": "corner:e1:right:from", "kind": "corner",
              "position": [3, 10, 4]},
             {"id": "corner:e1:left:from", "kind": "corner",
              "position": [3, 10, -4]}]
    edges = []
    seq = [0]
    def add_edge(a, b, kind, extra=None):
        pos = {n["id"]: n["position"] for n in nodes}
        import math as _m
        edges.append({"id": f"sw-{seq[0]}", "from": a, "to": b,
                      "kind": kind,
                      "length_m": round(_m.hypot(pos[b][0]-pos[a][0],
                                                 pos[b][2]-pos[a][2]), 3),
                      "width_m": 2, **(extra or {})})
        seq[0] += 1
    return rede, nodes, edges, add_edge, declare_crossings


def check_travessia_declarada_liga_componentes():
    rede, nodes, edges, add_edge, declare = _declare_scene()
    crossings, before, after = declare(rede, nodes, edges, add_edge)
    assert (before, after) == (2, 1), (before, after)
    assert len(crossings) == 1 and edges[0]["kind"] == "crossing"
    c = crossings[0]
    assert c["approved"] is False and c["signal_group"] is None
    assert c["crossing_road_edge_id"] == "e1" and c["road_node_id"] == "a"
    # Não semaforizada candidata: sem fase ped; brecha mínima
    # recalibrada (carro cede dentro da travessia): metade de 8 m a
    # 1,35 m/s + 2 s = ceil(8/2,7)+2 = 5 s, não a travessia inteira.
    assert c["ped_phase_min_s"] is None
    assert c["crossing_time_min_s"] == 5
    # Observacao no meio-fio declarada no dado (A/B 0/1/2 s).
    assert c["espera_observacao_s"] == 1
    assert c["control"]["control_type"] == "unsignalized_candidate"
    assert c["control"]["npc_rule"] == "gap_acceptance"
    assert c["control"]["fidelity_claim"] is False
    assert c["requirements"]["zebra"] == "author_pending"


def check_travessia_existente_tem_prioridade_e_snap():
    cr = [{"id": "slice-crossing-x", "classification": "ADAPT_LOCAL",
           "source_pedestrian_way_id": 123,
           "points": [[3.5, 10, 4.5], [2.5, 10, -4.5]]}]
    rede, nodes, edges, add_edge, declare = _declare_scene(cr)
    crossings, before, after = declare(rede, nodes, edges, add_edge)
    assert len(crossings) == 1, crossings  # MST nao duplica
    c = crossings[0]
    assert c["id"] == "slice-crossing-x" and c["signal_group"] == "ped"
    assert c["declared_in"] == "road-network"
    assert max(c["endpoint_snap_m"]) < 1.0, c
    # ADAPT_LOCAL: fase ped é adaptação de gameplay, não fato.
    assert c["control"]["control_type"] == "signalized_adaptation_candidate"
    assert c["control"]["location_verified"] is False
    assert c["control"]["fidelity_claim"] is False
    assert c["ped_phase_min_s"] == c["crossing_time_min_s"]
    assert c["espera_observacao_s"] is None  # sinalizada nao observa
