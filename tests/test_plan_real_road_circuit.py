from __future__ import annotations

import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/terrain/plan_real_road_circuit.py"
_spec = importlib.util.spec_from_file_location(
    "plan_real_road_circuit", SCRIPT)
mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mod)

PRODUCAO = ('{"world_source":{"revision":"R30B.30"},'
            '"staging":{"roads":"data/road_graph.json"}}')
GRAFO = (
    '{"nodes":[{"id":"A","blender_xy":[0,0]},'
    '{"id":"B","blender_xy":[10,0]},{"id":"C","blender_xy":[10,10]}],'
    '"ways":[{"osm_way_id":1,"name":"Rua Um","highway":"residential",'
    '"width_m_tagged":null}],'
    '"edges":['
    '{"id":"e1","from":"A","to":"B","osm_way_id":1,'
    '"direction":"forward","access":null},'
    '{"id":"e2","from":"B","to":"C","osm_way_id":1,'
    '"direction":"forward","access":null},'
    '{"id":"e3","from":"C","to":"A","osm_way_id":1,'
    '"direction":"forward","access":null}]}')
REPLAY = (
    '{"source":"replay","replay_route_edges":["e1","e2"],"segments":['
    '{"edge_id":"e1","replay_allowed":true},'
    '{"edge_id":"e2","replay_allowed":true},'
    '{"edge_id":"e3","replay_allowed":true}]}')
ESTRUTURA = ('{"features":[{"osm_id":1,"layer":"roads",'
             '"tags":{"highway":"residential"}}]}')
RELATORIO = "docs/reports/blender/real_road_circuit.json"


def montar(base, producao=PRODUCAO, grafo=GRAFO, replay=REPLAY,
           estrutura=ESTRUTURA):
    (base / "world/areas/mvp-centro-lacerda").mkdir(parents=True)
    (base / "docs/reports/blender").mkdir(parents=True)
    (base / "artifacts/structural-pipeline/mvp-centro-lacerda").mkdir(
        parents=True)
    (base / "data").mkdir()
    (base / "world/areas/mvp-centro-lacerda/production.json").write_text(
        producao, encoding="utf8")
    (base / "data/road_graph.json").write_text(grafo, encoding="utf8")
    (base / "docs/reports/blender"
     / "terrain_vehicle_replay_r30b29.json").write_text(
        replay, encoding="utf8")
    (base / "artifacts/structural-pipeline/mvp-centro-lacerda"
     / "osm_structure.json").write_text(estrutura, encoding="utf8")
    return base


class PlanRealRoadCircuitTests(unittest.TestCase):
    def test_valido_fecha_circuito_exato(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = montar(Path(tmp))
            ns = mod.main(base)
            out = ns["out"]
            self.assertEqual(out["status"], "candidate_closed")
            self.assertEqual([x["edge_id"] for x in out["route"]],
                             ["e1", "e2", "e3"])
            self.assertEqual(out["synthetic_edges"], 0)
            self.assertIs(out["public_bus_route_verified"], False)
            gravado = json.loads((base / RELATORIO).read_text("utf8"))
            self.assertEqual(gravado, out)

    def test_restrito_de_verdade_nao_fecha(self):
        grafo = GRAFO.replace(
            '"id":"e3","from":"C","to":"A","osm_way_id":1,'
            '"direction":"forward","access":null',
            '"id":"e3","from":"C","to":"A","osm_way_id":1,'
            '"direction":"forward","access":"restricted"')
        with tempfile.TemporaryDirectory() as tmp:
            ns = mod.planejar(montar(Path(tmp), grafo=grafo))
            self.assertEqual(ns["out"]["status"],
                             "open_no_verified_geometric_return")
            self.assertEqual([x["edge_id"] for x in ns["out"]["route"]],
                             ["e1", "e2"])

    def test_duplicada_e_coercao_reprovam_sem_escrever(self):
        # Sonda 18/12: access restricted->null, replay_allowed
        # false->true e tag access private->null, todos duplicados,
        # fechavam o circuito pela aresta proibida com rc 0.
        casos = (
            {"producao": PRODUCAO.replace(
                '"world_source":{"revision":"R30B.30"}',
                '"world_source":{"revision":"VELHA"},'
                '"world_source":{"revision":"NOVA"}')},
            {"grafo": GRAFO.replace(
                '"id":"e3","from":"C","to":"A","osm_way_id":1,'
                '"direction":"forward","access":null',
                '"id":"e3","from":"C","to":"A","osm_way_id":1,'
                '"direction":"forward","access":"restricted",'
                '"access":null')},
            {"replay": REPLAY.replace(
                '{"edge_id":"e3","replay_allowed":true}',
                '{"edge_id":"e3","replay_allowed":false,'
                '"replay_allowed":true}')},
            {"estrutura": ESTRUTURA.replace(
                '"tags":{"highway":"residential"}',
                '"tags":{"access":"private","access":null}')},
            {"grafo": GRAFO.replace('"blender_xy":[10,10]',
                                    '"blender_xy":[10,NaN]')},
            {"grafo": GRAFO.replace('"blender_xy":[10,10]',
                                    '"blender_xy":["10",true]')},
            {"replay": REPLAY.replace(
                '{"edge_id":"e3","replay_allowed":true}',
                '{"edge_id":"e3","replay_allowed":"false"}')},
            {"producao": PRODUCAO.replace("data/road_graph.json",
                                          "../fora.json")},
            {"grafo": GRAFO.replace('"direction":"forward","access":null}',
                                    '"direction":"sideways","access":null}',
                                    1)},
        )
        for caso in casos:
            with self.subTest(caso=sorted(caso)), \
                    tempfile.TemporaryDirectory() as tmp:
                base = montar(Path(tmp), **caso)
                sentinela = base / RELATORIO
                sentinela.write_text("sentinela", encoding="utf8")
                with self.assertRaises(SystemExit):
                    mod.main(base)
                self.assertEqual(sentinela.read_text("utf8"), "sentinela")

    def test_cli_e_runpy_preservam_contrato(self):
        # inspect_road_return_gaps/plan_osm_return executam via runpy
        # e leem os globais; a CLI roda de dentro de tools/terrain.
        with tempfile.TemporaryDirectory() as tmp:
            base = montar(Path(tmp))
            (base / "tools/terrain").mkdir(parents=True)
            (base / "tools/runtime").mkdir(parents=True)
            shutil.copy(SCRIPT, base / "tools/terrain/")
            shutil.copy(ROOT / "tools/runtime/json_estrito.py",
                        base / "tools/runtime/")
            cli = subprocess.run(
                [sys.executable,
                 str(base / "tools/terrain/plan_real_road_circuit.py")],
                capture_output=True, text=True, cwd=base / "tools/terrain")
            self.assertEqual(cli.returncode, 0, cli.stderr)
            self.assertIn("candidate_closed", cli.stdout)
            via_runpy = subprocess.run(
                [sys.executable, "-c",
                 "import runpy; x=runpy.run_path("
                 "'tools/terrain/plan_real_road_circuit.py');"
                 "print(x['start'], x['end'], sorted(x['adj']),"
                 " x['out']['status'])"],
                capture_output=True, text=True, cwd=base)
            self.assertEqual(via_runpy.returncode, 0, via_runpy.stderr)
            self.assertIn("A C", via_runpy.stdout)
            self.assertIn("candidate_closed", via_runpy.stdout)


if __name__ == "__main__":
    unittest.main()
