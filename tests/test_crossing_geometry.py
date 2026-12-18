import math
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..",
                                "tools", "runtime"))
import crossing_geometry as cg  # noqa: E402


def rede(crossings=None):
    return {
        "schema": "boas/sidewalk-network-v1", "status": "terrain_review",
        "nodes": [
            {"id": "a", "position": [0.0, 10.0, 0.0]},
            {"id": "b", "position": [10.0, 10.4, 0.0]},
            {"id": "c", "position": [0.0, 7.0, 20.0]},
            {"id": "d", "position": [0.0, 7.0, 26.0]},
        ],
        "crossings": crossings if crossings is not None else [
            {"id": "slice-crossing-chile", "from": "a", "to": "b",
             "width_m": 1.7, "signal_group": "ped"},
            {"id": "crossing-declarada:1:way-2", "from": "c", "to": "d",
             "width_m": 1.7, "signal_group": None},
        ],
        "edges": [],
    }


class TestCrossingGeometry(unittest.TestCase):
    def test_gera_zebra_e_rampas_por_travessia(self):
        doc, erros = cg.generate(rede(), "abc")
        self.assertEqual(erros, [])
        self.assertEqual(doc["stats"], {"crossings": 2, "zebras": 4,
                                        "curb_ramps": 4, "signalized": 1,
                                        "unsignalized": 1})
        self.assertFalse(doc["approved"])
        self.assertEqual(doc["source_sha256"], "abc")

    def test_rampa_inclinacao_e_par(self):
        doc, _ = cg.generate(rede())
        rampas = [m for m in doc["meshes"] if m["role"] == "curb-ramp"]
        for r in rampas:
            self.assertLessEqual(r["slope"], 1 / 12 + 1e-9)
            self.assertAlmostEqual(r["run_m"], 1.8)
            self.assertEqual(r["curb_status"], "assumed_not_measured")
            # borda alta 0,15 m acima da borda do eixo
            self.assertAlmostEqual(r["quad"][2][1] - r["quad"][1][1], 0.15,
                                   places=3)
        fins = {(r["crossing"], r["end"]) for r in rampas}
        self.assertEqual(len(fins), 4)

    def test_zebra_dentro_da_largura_e_recua_dos_cantos(self):
        doc, _ = cg.generate(rede())
        for z in [m for m in doc["meshes"] if m["role"] == "zebra"]:
            xs = [p[0] for p in z["quad"]]
            if z["crossing"] == "slice-crossing-chile":
                self.assertGreaterEqual(min(xs), 0.25 - 1e-9)
                self.assertLessEqual(max(xs), 10.0 - 0.25 + 1e-9)
                # largura total das listras cabe em 1,7 m (eixo z)
                zs = [p[2] for p in z["quad"]]
                self.assertLessEqual(max(abs(v) for v in zs), 0.85)
            self.assertTrue(z["drape_required"])
            self.assertFalse(z["approved"])

    def test_quad_area_positiva(self):
        doc, _ = cg.generate(rede())
        for m in doc["meshes"]:
            q = m["quad"]
            area = 0.5 * abs(sum(
                q[i][0] * q[(i + 1) % 4][2] - q[(i + 1) % 4][0] * q[i][2]
                for i in range(4)))
            self.assertGreater(area, 0.1, m["id"])

    def test_no_ausente_falha_fechado(self):
        doc, erros = cg.generate(rede([
            {"id": "x", "from": "a", "to": "zzz", "width_m": 1.7}]))
        self.assertIsNone(doc)
        self.assertEqual(len(erros), 1)

    def test_corda_curta_e_largura_invalida_recusam(self):
        r = rede([{"id": "curta", "from": "a", "to": "b", "width_m": 1.7}])
        r["nodes"][1]["position"] = [1.0, 10.0, 0.0]
        doc, erros = cg.generate(r)
        self.assertIsNone(doc)
        self.assertIn("corda curta", erros[0])
        doc, erros = cg.generate(rede([
            {"id": "larga", "from": "a", "to": "b", "width_m": 9.0}]))
        self.assertIsNone(doc)
        self.assertIn("largura", erros[0])

    def test_sem_sinal_nao_finge_semaforo(self):
        doc, _ = cg.generate(rede())
        sem = [c for c in doc["crossings"] if not c["signal_group"]][0]
        self.assertEqual(sem["requirements"]["semaforo"],
                         "verificar_localizacao_real")
        self.assertEqual(sem["requirements"]["zebra"],
                         "geometry_generated_candidate")
        com = [c for c in doc["crossings"] if c["signal_group"]][0]
        self.assertEqual(com["requirements"]["semaforo"],
                         "signal_group_declarado")

    def test_deterministico(self):
        d1, _ = cg.generate(rede(), "s")
        d2, _ = cg.generate(rede(), "s")
        self.assertEqual(d1, d2)
        # comprimento confere com a geometria
        self.assertAlmostEqual(d1["crossings"][0]["length_m"], 10.0)
        self.assertTrue(math.isfinite(d1["meshes"][0]["quad"][0][1]))


    def test_entrada_json_estrito_reprova_sem_escrever(self):
        # duplicada (última vencia), NaN/overflow (saíam literais no
        # JSON gerado) e raiz lista (AttributeError) reprovam nomeados
        import tempfile
        casos = [
            '{"nodes":[{"id":"a","position":[0,10,0]},'
            '{"id":"b","position":[10,10.4,0]}],"crossings":'
            '[{"id":"x","from":"a","to":"b","width_m":99,'
            '"width_m":1.7}],"edges":[]}',
            '{"nodes":[{"id":"a","position":[NaN,10,0]}],'
            '"crossings":[],"edges":[]}',
            '{"nodes":[{"id":"a","position":[1e999,10,0]}],'
            '"crossings":[],"edges":[]}',
            '[]',
        ]
        for txt in casos:
            with tempfile.TemporaryDirectory() as d:
                net, out = os.path.join(d, "net.json"), os.path.join(d, "o.json")
                with open(net, "w") as f:
                    f.write(txt)
                self.assertEqual(cg.main(["--network", net, "--out", out]), 1)
                self.assertFalse(os.path.exists(out))
        with self.assertRaisesRegex(ValueError, "duplicada"):
            cg._ler_doc_objeto(b'{"a":1,"a":2}', "rede")
        self.assertEqual(cg._ler_doc_objeto(b'{"a":1}', "rede"), {"a": 1})

if __name__ == "__main__":
    unittest.main()
