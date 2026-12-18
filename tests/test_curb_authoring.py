#!/usr/bin/env python3
"""Testes do meio-fio autoral candidato (rede sintética)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..",
                                "tools", "runtime"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..",
                                "automation", "blender"))
import curb_authoring as ca
import curb_authoring_apply as apply_mod


def network():
    # via ao longo de +X; calçada right em Z+ (right=(-uz,ux)=(0,1)),
    # centro a 4,10 m do eixo, borda interna a 3,25 m, faixa 1,7 m
    return {
        "schema": "boas/sidewalk-network-v1", "status": "candidate",
        "offsets": {
            "way-1-seg-0|right": {"status": "measured", "offset_m": 4.10,
                                  "borda_interna_m": 3.25,
                                  "largura_faixa_m": 1.7},
            "way-1-seg-0|left": {"status": "unmeasured", "offset_m": 2.75,
                                 "borda_interna_m": None},
        },
        "nodes": [
            {"id": "corner:way-1-seg-0:right:from", "position": [0, 10, 4.1]},
            {"id": "corner:way-1-seg-0:right:to", "position": [20, 10, 4.1]},
            {"id": "corner:way-1-seg-0:left:from", "position": [0, 10, -2.75]},
            {"id": "corner:way-1-seg-0:left:to", "position": [20, 10, -2.75]},
            {"id": "outro-lado", "position": [0, 10, -4.1]},
        ],
        "edges": [
            {"id": "sw-0", "from": "corner:way-1-seg-0:right:from",
             "to": "corner:way-1-seg-0:right:to", "kind": "sidewalk",
             "road_edge_id": "way-1-seg-0", "side": "right"},
            {"id": "sw-1", "from": "corner:way-1-seg-0:left:from",
             "to": "corner:way-1-seg-0:left:to", "kind": "sidewalk",
             "road_edge_id": "way-1-seg-0", "side": "left"},
            {"id": "sw-2", "from": "corner:way-1-seg-0:right:from",
             "to": "outro-lado", "kind": "crossing",
             "crossing_id": "cross-1", "width_m": 1.7,
             "signal_group": None},
        ],
    }


class CurbAuthoringTest(unittest.TestCase):
    def setUp(self):
        self.doc, self.erros = ca.generate(network(), "abc123")
        self.assertEqual(self.erros, [])
        self.by_id = {m["id"]: m for m in self.doc["meshes"]}

    def test_face_na_borda_interna_com_desnivel(self):
        face = self.by_id["curb:sw-0"]["quad"]
        # rumo à pista é -Z: borda interna em Z = 4,10-0,85 = 3,25
        self.assertTrue(all(abs(p[2] - 3.25) < 1e-6 for p in face))
        ys = sorted(p[1] for p in face)
        self.assertEqual(ys, [10.0, 10.0, 10.15, 10.15])

    def test_topo_walkable_elevado_e_largura_da_faixa(self):
        topo = self.by_id["walkable-slab:sw-0"]["quad"]
        self.assertTrue(all(abs(p[1] - 10.15) < 1e-6 for p in topo))
        zs = sorted({p[2] for p in topo})
        self.assertEqual(zs, [3.25, 4.95])  # faixa de 1,7 m

    def test_abertura_recua_no_extremo_da_travessia(self):
        seg = self.doc["segments"][0]
        self.assertAlmostEqual(seg["opening_from_m"], 0.85 + 0.15)
        self.assertEqual(seg["opening_to_m"], 0.0)
        face = self.by_id["curb:sw-0"]["quad"]
        self.assertAlmostEqual(min(p[0] for p in face), 1.0)

    def test_lado_nao_medido_sem_meio_fio_inventado(self):
        self.assertNotIn("curb:sw-1", self.by_id)
        self.assertEqual(self.doc["stats"]["skipped"], 1)
        self.assertIn("unmeasured", self.doc["skipped"][0]["reason"])

    def test_rampa_1_12_alinhada_a_travessia(self):
        rampa = self.by_id["curb-ramp-authored:cross-1:from"]
        self.assertAlmostEqual(rampa["slope"], 1 / 12, places=6)
        self.assertAlmostEqual(rampa["run_m"], 1.8)
        quad = rampa["quad"]
        # pé no nó (Z=4,1, Y=10), topo 1,8 m para fora (+Z, Y=10,15)
        self.assertTrue(all(abs(p[2] - 4.1) < 1e-6 for p in quad[:2]))
        self.assertTrue(all(abs(p[2] - 5.9) < 1e-6 for p in quad[2:]))
        self.assertEqual([p[1] for p in quad], [10.0, 10.0, 10.15, 10.15])

    def test_nada_aprovado_e_proveniencia(self):
        self.assertFalse(self.doc["approved"])
        self.assertTrue(all(m["approved"] is False
                            for m in self.doc["meshes"]))
        self.assertEqual(self.doc["source_sha256"], "abc123")
        self.assertEqual(self.doc["stats"]["curb_segments"], 1)
        self.assertEqual(self.doc["stats"]["curb_ramps"], 2)

    def test_offset_ausente_falha_fechado(self):
        rede = network()
        del rede["offsets"]["way-1-seg-0|right"]
        doc, erros = ca.generate(rede)
        self.assertIsNone(doc)
        self.assertTrue(any("offset" in e for e in erros))

    def test_curb_m_invalido_recusa(self):
        doc, erros = ca.generate(network(), curb_m=0.5)
        self.assertIsNone(doc)
        self.assertTrue(erros)

    def test_deterministico(self):
        outro, _ = ca.generate(network(), "abc123")
        self.assertEqual(self.doc, outro)

    def test_plano_blender_conversao_e_recusas(self):
        objetos, erros = apply_mod.plan(self.doc)
        self.assertEqual(erros, [])
        self.assertEqual(len(objetos), len(self.doc["meshes"]))
        # runtime (X,Y,Z) -> Blender (X,-Z,Y)
        self.assertEqual(apply_mod.runtime_to_blender([1, 10.15, 3.25]),
                         (1, -3.25, 10.15))
        aprovado = dict(self.doc, approved=True)
        objetos, erros = apply_mod.plan(aprovado)
        self.assertIsNone(objetos)
        self.assertTrue(erros)


    def test_entrada_json_estrito(self):
        for txt in (b'{"approved":true,"approved":false}',
                    b'{"curb_m":NaN}', b'{"curb_m":1e999}', b'[]'):
            with self.assertRaises(ValueError):
                ca._ler_doc_objeto(txt, "rede de calçada")
        self.assertEqual(ca._ler_doc_objeto(b'{"a":1}', "rede"), {"a": 1})

if __name__ == "__main__":
    unittest.main()
