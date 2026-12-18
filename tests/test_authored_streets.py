#!/usr/bin/env python3
"""Testes da malha de rua autoral (rede sintética em T, sem dados sujos).

Cobre: seção transversal, cruzamento único sem sobreposição, travessia
sem degrau com rampa 1:12, perfil controlado (não ondula com o terreno)
com corte/aterro declarado, suporte colisão×visual, determinismo,
--check fail-closed por sha da fonte e approved=false.
"""
import json
import math
import os
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools", "world"))
import authored_streets as st  # noqa: E402


def terrain_y(x, z):
    # rampa suave + ondulação de 0,6 m a cada 12 m (DEM "bruto")
    return 50.0 + 0.02 * x + 0.6 * math.sin(x / 12.0 * 2 * math.pi) * (1 if z < 30 else 0)


def terrain_mesh(x0=-90, x1=90, z0=-40, z1=90, step=2.0):
    pos, idx = [], []
    nx = int((x1 - x0) / step) + 1
    nz = int((z1 - z0) / step) + 1
    for j in range(nz):
        for i in range(nx):
            x = x0 + i * step; z = z0 + j * step
            pos += [x, terrain_y(x, z), z]
    for j in range(nz - 1):
        for i in range(nx - 1):
            a = j * nx + i; b = a + 1; c = a + nx; d = c + 1
            idx += [a, b, d, a, d, c]
    return {"name": "terrain", "role": "terrain", "positions": pos, "indices": idx}


def write_inputs(root, crossing_x=25.0, footprint=True):
    nodes = {"A": (-70.0, 0.0), "J": (0.0, 0.0), "B": (70.0, 0.0), "C": (0.0, 70.0)}
    rn = {"schema": "boas/road-network-v1", "source_slice": "teste",
          "nodes": [{"id": k, "position": [v[0], terrain_y(*v), v[1]]} for k, v in nodes.items()],
          "edges": [
              {"id": "way-1-seg-0", "from": "A", "to": "J", "osm_way_id": 1, "direction": "oneway"},
              {"id": "way-1-seg-1", "from": "J", "to": "B", "osm_way_id": 1, "direction": "oneway"},
              {"id": "way-2-seg-0", "from": "J", "to": "C", "osm_way_id": 2, "direction": "oneway"}]}
    deg = {"A": 1, "J": 3, "B": 1, "C": 1}
    rg = {"nodes": [{"id": k, "blender_xy": [v[0], -v[1]], "degree": deg[k]} for k, v in nodes.items()],
          "edges": [{"id": e["id"], "from": e["from"], "to": e["to"], "osm_way_id": e["osm_way_id"]}
                    for e in rn["edges"]],
          "ways": [{"osm_way_id": 1, "node_refs": ["A", "J", "B"]},
                   {"osm_way_id": 2, "node_refs": ["J", "C"]}]}
    tr = {"roads": [
        {"osm_way_id": 1, "name": "Rua Teste", "source_tags": {"highway": "secondary"},
         "lanes_total_tagged": 2, "scene_width_summary_m": {"median": 7.0}},
        {"osm_way_id": 2, "name": "Travessa Teste", "source_tags": {"highway": "residential"},
         "lanes_total_tagged": None, "scene_width_summary_m": {"median": 5.0}}]}
    obstacles = []
    if footprint:
        ring = [(30.0, 9.0), (50.0, 9.0), (50.0, 20.0), (30.0, 20.0)]
        verts = []
        for y in (50.0, 60.0):
            for x, z in ring:
                verts += [x, y, z]
        obstacles.append({"name": "OSM | 99", "source": "visual-footprint candidate",
                          "vertices": verts, "bounds": []})
    sl = {"id": "teste", "status": "terrain_review", "source_fit": "candidate_only",
          "surfaces": [terrain_mesh()], "obstacles": obstacles,
          "crossing": {"id": "travessia-controle", "source_pedestrian_way_id": 7,
                       "points": [[crossing_x, 50, -6.0], [crossing_x, 50, 6.0]]},
          "source": {"file": "teste.blend"}}
    # travessia declarada no braço C (controle legado sem cantos)
    swn = {"crossings": [{"id": "crossing-declarada:J:way-2-seg-0", "from": "x", "to": "y"}],
           "nodes": []}
    docs = {"road_network": rn, "road_graph": rg, "transport": tr,
            "urban_slice": sl, "sidewalk_network": swn}
    for k, rel in st.INPUTS.items():
        path = os.path.join(root, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(docs[k], f)


class AuthoredStreetsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = tempfile.mkdtemp(prefix="boas-streets-")
        write_inputs(cls.root)
        cls.doc = st.generate(cls.root)
        cls.by_role = {}
        for m in cls.doc["meshes"]:
            cls.by_role[(m["layer"], m["role"])] = m

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.root, ignore_errors=True)

    def test_gates_e_honestidade(self):
        self.assertEqual(self.doc["gates"]["errors"], [])
        self.assertIs(self.doc["approved"], False)
        self.assertEqual(self.doc["status"], "candidate")
        for ch in self.doc["chains"]:
            self.assertIsNone(ch["real_width_verified_m"])
            self.assertEqual(ch["width_status"], "scene_width_candidate")

    def test_entrada_json_estrita_fail_closed(self):
        # duplicada fazia a última vencer, NaN/overflow atravessava e
        # raiz lista lançava opaco rio abaixo (sonda 18/12)
        with tempfile.TemporaryDirectory() as root:
            path = os.path.join(root, "x.json")
            for raw in ('{"approved":true,"approved":false}',
                        '{"x":NaN}', '{"x":1e999}', '[]'):
                with open(path, "w", encoding="utf-8") as f:
                    f.write(raw)
                with self.assertRaises(st.StreetError):
                    st.load_json(root, "x.json")
            with open(path, "w", encoding="utf-8") as f:
                f.write('{"approved":false}')
            doc, sha = st.load_json(root, "x.json")
            self.assertIs(doc["approved"], False)
            self.assertEqual(sha, st.sha256_file(path))
        with self.assertRaises(ValueError):
            st.serialize({"x": float("nan")})

    def test_proveniencia_por_sha(self):
        ins = {i["key"]: i for i in self.doc["provenance"]["inputs"]}
        self.assertEqual(set(ins), set(st.INPUTS))
        for k, i in ins.items():
            self.assertEqual(i["sha256"], st.sha256_file(os.path.join(self.root, st.INPUTS[k])))

    def test_secao_transversal(self):
        sec = next(s for s in self.doc["sections"] if "way-1-seg-1" in s["chain"])
        self.assertEqual(sec["curb_m"], 0.15)
        self.assertLessEqual(sec["crown_crossfall"], 0.025)
        # face do meio-fio: 0,15 m de altura fora das rampas
        face = self.by_role[("visual", "curb_face")]
        p = face["positions"]
        hs = []
        for a, b, c in st.mesh_triangles(face):
            ys = sorted(v[1] for v in (a, b, c))
            hs.append(ys[-1] - ys[0])
        self.assertAlmostEqual(max(hs), 0.15 + 0.03, delta=0.06)
        # pista mais alta no eixo do que na sarjeta (abaulamento)
        pl = [c for c in self.doc["profiles"] if "way-1-seg-1" in c["chain"]][0]
        z_axis = pl["z_m"][30]
        cw = self.by_role[("visual", "carriageway")]
        gut = self.by_role[("visual", "gutter")]
        s_ = st.SurfaceSampler([cw]); g_ = st.SurfaceSampler([gut])
        x = 30.0
        self.assertIsNotNone(s_.top(x, 0.0))
        self.assertGreater(s_.top(x, 0.0), g_.top(x, 3.4))
        # calçada elevada sobre a sarjeta
        sw = st.SurfaceSampler([self.by_role[("visual", "sidewalk")]])
        self.assertGreater(sw.top(x + 10, 4.6), g_.top(x + 10, 3.4) + 0.12)

    def test_cruzamento_unico_sem_sobreposicao(self):
        self.assertEqual(self.doc["gates"]["overlap_cells"], 0)
        self.assertEqual(self.doc["gates"]["mouth_seam_max_m"], 0.0)
        js = self.doc["junctions"]
        self.assertEqual(len(js), 1)
        self.assertGreaterEqual(sum(1 for c in js[0]["corners"] if c["kind"] == "fillet"), 2)
        inter = self.by_role[("visual", "intersection")]
        self.assertGreater(len(inter["indices"]), 0)

    def test_travessia_sem_degrau_com_rampa(self):
        x = next(c for c in self.doc["crossings"] if c["id"] == "travessia-controle")
        self.assertEqual(x["curb_height_at_center_m"], 0.0)
        self.assertLessEqual(x["ramp_slope"], 1 / 12 + 1e-6)
        self.assertLess(x["control_offset_m"], 0.5)
        zebras = [d for d in self.doc["decals"]["items"] if d["kind"] == "zebra"]
        self.assertGreater(len(zebras), 3)
        self.assertEqual(self.doc["gates"]["decal_unsupported_vertices"], 0)

    def test_perfil_controlado_e_terraplenagem(self):
        pl = [c for c in self.doc["profiles"] if "way-1-seg-1" in c["chain"]][0]
        self.assertGreater(pl["reference_grade_max_abs"], 0.2)      # terreno ondula
        self.assertLessEqual(pl["grade_max_abs"], pl["grade_limit"])
        self.assertLessEqual(pl["grade_change_max_per_m"], st.PARAMS["grade_change_max_per_m"])
        kinds = {e["kind"] for e in pl["earthworks"]}
        self.assertTrue(kinds & {"corte", "aterro", "contencao"})

    def test_suporte_colisao_e_camadas(self):
        g = self.doc["gates"]
        self.assertEqual(g["support_missing"], 0)
        self.assertLessEqual(g["support_max_dy_m"], 0.05)
        layers = {(m["layer"], m["role"], m["collision"]) for m in self.doc["meshes"]}
        self.assertIn(("collision", "ground", "ground"), layers)
        self.assertIn(("collision", "lateral", "lateral"), layers)
        self.assertEqual(self.doc["navigation"]["role"], "pedestrian_nav")
        self.assertEqual(self.doc["road_network"]["role"], "traffic")
        self.assertEqual(g["nav_components"], 1)
        kinds = {e["kind"] for e in self.doc["navigation"]["edges"]}
        self.assertIn("crossing", kinds)

    def test_deterministico_check_fail_closed(self):
        root = tempfile.mkdtemp(prefix="boas-streets-chk-")
        try:
            write_inputs(root)
            out = os.path.join(root, "out.json")
            self.assertEqual(st.main(["--root", root, "--output", "out.json", "--runtime-copy", "rt/out.json", "--write"]), 0)
            self.assertEqual(st.main(["--root", root, "--output", "out.json", "--runtime-copy", "rt/out.json", "--check"]), 0)
            # cópia de runtime divergente reprova
            with open(os.path.join(root, "rt", "out.json"), "a", encoding="utf-8") as f:
                f.write(" ")
            self.assertEqual(st.main(["--root", root, "--output", "out.json", "--runtime-copy", "rt/out.json", "--check"]), 2)
            a = open(out, encoding="utf-8").read()
            self.assertEqual(a, st.serialize(st.generate(root)))
            # entrada muda -> sha muda -> --check reprova
            write_inputs(root, crossing_x=28.0)
            self.assertEqual(st.main(["--root", root, "--output", "out.json", "--runtime-copy", "", "--check"]), 2)
            # entrada ausente -> erro estrutural, nada escrito
            os.remove(os.path.join(root, st.INPUTS["transport"]))
            os.remove(out)
            self.assertEqual(st.main(["--root", root, "--output", "out.json", "--runtime-copy", "", "--write"]), 2)
            self.assertFalse(os.path.exists(out))
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def test_resolucao_de_sobreposicao(self):
        st.Mesh.current_tag = "t"
        m = st.Mesh("transition", "visual")
        m.tri((0, 0, 0), (2, 0, 0), (0, 0, 2))
        m.tri((0.5, 0.3, 0.5), (3, 0.3, 0.5), (0.5, 0.3, 3))
        d = {"transition": m}
        conf = st.resolve_overlaps(d)
        self.assertEqual(conf[0]["max_dy_m"], 0.3)
        doc = {"meshes": [d["transition"].to_json()]}
        _, over, _ = st.overlap_cells(doc["meshes"], cell=0.05)
        self.assertEqual(over, 0)



class ContencaoVisualTest(unittest.TestCase):
    """Muro visual que sobe até a encosta é limitado; a colisão não é tocada."""

    def _linha(self, z_end_a, z_end_b, kind):
        def row(x, z_end):
            sides = {"left": {"transition": {"kind": kind, "tw": 0.3, "z_end": z_end}},
                     "right": {"transition": {"kind": kind, "tw": 0.3, "z_end": z_end}}}
            cols = {"left": {"o4": (-3.0, 10.0)}, "right": {"o4": (3.0, 10.0)}}
            return {"sides": sides, "cols": cols, "miter": 1.0, "r": (0.0, 1.0),
                    "P": lambda o, y, x=x: (x, y, o)}
        return row(0.0, z_end_a), row(4.0, z_end_b)

    def _topos(self, kind, z_end):
        A, B = self._linha(z_end, z_end, kind)
        wall, tr = st.Mesh("retaining", "visual"), st.Mesh("transition", "visual")
        st._add_transition_quad(tr, A, B, "right", 1.0, wall=wall)
        return max(p[1] for p in wall.pos), len(tr.pos)

    def test_contencao_que_sobe_e_limitada(self):
        topo, _ = self._topos("contencao", 10.0 + 38.0)          # crista 38 m acima da pista
        self.assertAlmostEqual(topo, 10.0 + st.PARAMS["retaining_visual_max_m"], places=2)

    def test_contencao_baixa_nao_e_alterada(self):
        topo, _ = self._topos("contencao", 10.0 + 0.5)           # só 0,5 m: abaixo do limite
        self.assertAlmostEqual(topo, 10.5, places=2)

    def test_borda_de_queda_segue_ate_o_terreno(self):
        # queda de 20 m: a parede visual continua descendo até o terreno
        A, B = self._linha(10.0 - 20.0, 10.0 - 20.0, "borda_queda")
        wall = st.Mesh("retaining", "visual")
        st._add_transition_quad(st.Mesh("transition", "visual"), A, B, "right", 1.0, wall=wall)
        self.assertAlmostEqual(min(p[1] for p in wall.pos), -10.0, places=2)


if __name__ == "__main__":
    unittest.main()


class NetworkPiecesTest(unittest.TestCase):
    def test_official_surfaces_z_convertido(self):
        doc = {"coordinates": "x=Blender.X,y=Blender.Z,z=Blender.Y; meters",
               "meshes": [{"name": "t", "role": "terrain", "positions": [1, 2, 3], "indices": [0, 0, 0]},
                          {"name": "c", "role": "curb", "positions": [1, 2, 3], "indices": [0, 0, 0]}]}
        out, flip = st.official_surfaces_runtime(doc)
        self.assertTrue(flip)
        self.assertEqual(len(out), 1)               # curb não é chão de referência
        self.assertEqual(out[0]["positions"], [1, 2, -3])

    def test_indice_de_footprints_igual_a_busca_linear(self):
        polys = [{"id": "a", "ring": [(5, -1), (8, -1), (8, 1), (5, 1)]},
                 {"id": "b", "ring": [(20, -1), (25, -1), (25, 1), (20, 1)]}]
        idx = st.FootprintIndex([dict(p) for p in polys])
        for d in ((1, 0), (0, 1), (0.7, 0.7)):
            self.assertAlmostEqual(st.ray_to_footprints((0, 0), d, idx, 30.0),
                                   st.ray_to_footprints((0, 0), d, polys, 30.0))

    def test_suavizacao_de_greide_preserva_pontas(self):
        ds = 1.0
        z = [0.0] * 10 + [0.12 * i for i in range(1, 21)]   # quebra brusca 0 -> 12%
        out = st.smooth_grades(z, ds, True, 0.02)
        self.assertAlmostEqual(out[0], z[0])
        self.assertAlmostEqual(out[-1], z[-1], places=6)
        g = [out[i + 1] - out[i] for i in range(len(out) - 1)]
        self.assertLess(max(abs(g[i + 1] - g[i]) for i in range(len(g) - 1)), 0.06)
        self.assertLessEqual(max(g), 0.12 + 1e-9)

    def test_consolida_juncoes_proximas(self):
        # duas junções em T a 4 m uma da outra viram um nó só (registrado)
        pts = {"A": (-60, 0), "J1": (0, 0), "J2": (4, 0), "B": (60, 0), "C": (0, 60), "D": (4, -60)}
        rn = {"nodes": [{"id": k, "position": [v[0], 0, v[1]]} for k, v in pts.items()],
              "edges": [{"id": "way-1-seg-0", "from": "A", "to": "J1", "osm_way_id": 1, "direction": "both"},
                        {"id": "way-1-seg-1", "from": "J1", "to": "J2", "osm_way_id": 1, "direction": "both"},
                        {"id": "way-1-seg-2", "from": "J2", "to": "B", "osm_way_id": 1, "direction": "both"},
                        {"id": "way-2-seg-0", "from": "J1", "to": "C", "osm_way_id": 2, "direction": "both"},
                        {"id": "way-3-seg-0", "from": "J2", "to": "D", "osm_way_id": 3, "direction": "both"}]}
        deg = {"A": 1, "J1": 3, "J2": 3, "B": 1, "C": 1, "D": 1}
        rg = {"nodes": [{"id": k, "blender_xy": [v[0], -v[1]], "degree": deg[k]} for k, v in pts.items()],
              "edges": [dict(e) for e in rn["edges"]],
              "ways": [{"osm_way_id": 1, "node_refs": ["A", "J1", "J2", "B"]},
                       {"osm_way_id": 2, "node_refs": ["J1", "C"]}, {"osm_way_id": 3, "node_refs": ["J2", "D"]}]}
        tr = {"roads": [{"osm_way_id": w, "source_tags": {"highway": "secondary"}, "lanes_total_tagged": 2,
                         "scene_width_summary_m": {"median": 7.0}} for w in (1, 2, 3)]}
        out, log = st.consolidate_junctions(rn, rg, tr)
        self.assertEqual(len(log), 1)
        self.assertEqual(log[0]["classification"], "ADAPT_LOCAL")
        self.assertAlmostEqual(log[0]["node_shift_m"], 2.0, places=2)
        self.assertEqual(len(out["edges"]), 4)


class SharedRoadTest(unittest.TestCase):
    """Pistas encostadas: lado aberto, solda de emenda e níveis distintos."""

    def _quad_mesh(self, role, x0, x1, z0, z1, y0, y1, tag):
        m = st.Mesh(role, "visual")
        st.Mesh.current_tag = tag
        m.quad((x0, y0, z0), (x1, y1, z0), (x1, y1, z1), (x0, y0, z1))
        return m

    def test_lasca_quase_vertical_nao_vira_nivel_distinto(self):
        cw = st.Mesh("carriageway", "visual"); rp = st.Mesh("ramp", "visual")
        st.Mesh.current_tag = "c"
        cw.tri((-147.706, 7.256, -249.017), (-152.139, 7.109, -243.07), (-146.993, 7.256, -248.318))
        st.Mesh.current_tag = "r"
        rp.tri((-147.152, 7.1, -248.105), (-148.952, 7.277, -247.678), (-148.947, 7.127, -247.656))
        ms = {"carriageway": cw, "ramp": rp}
        pairs = []
        st.resolve_overlaps(ms, drop_roles=("transition",), stack_clearance=2.5, stacked_out=pairs)
        self.assertEqual(pairs, [])
        self.assertEqual(st.overlap_cells([ms["carriageway"].to_json(), ms["ramp"].to_json()], cell=0.05, edge_tol=0.002)[1], 0)

    def test_solda_remove_degrau_pequeno_e_junção_em_t(self):
        # duas peças de pista lado a lado; emenda com 1 mm de desvio, vértices
        # em posições diferentes ao longo da emenda e 8 cm de desnível
        a = st.Mesh("carriageway", "visual"); st.Mesh.current_tag = "a"
        a.quad((0, 7.00, 0), (10, 7.00, 0), (10, 7.00, 3), (0, 7.00, 3))
        b = st.Mesh("gutter", "visual"); st.Mesh.current_tag = "b"
        b.quad((0, 7.08, 3.001), (4, 7.08, 3.001), (4, 7.08, 6), (0, 7.08, 6))
        b.quad((4, 7.08, 3.001), (10, 7.08, 3.001), (10, 7.08, 6), (4, 7.08, 6))
        ms = {"carriageway": a, "gutter": b}
        before = st.road_step_audit([a, b])
        self.assertGreater(before["length_m"], 5.0)
        stats = st.weld_road_seams(ms)
        self.assertGreater(stats["welded_vertices"], 0)
        after = st.road_step_audit([ms["carriageway"], ms["gutter"]])
        self.assertEqual(after["length_m"], 0.0)

    def test_solda_nao_esconde_desnivel_real(self):
        a = st.Mesh("carriageway", "visual"); st.Mesh.current_tag = "a"
        a.quad((0, 7.0, 0), (10, 7.0, 0), (10, 7.0, 3), (0, 7.0, 3))
        b = st.Mesh("carriageway", "visual"); st.Mesh.current_tag = "b"
        b.quad((0, 7.6, 3), (10, 7.6, 3), (10, 7.6, 6), (0, 7.6, 6))
        ms = {"carriageway": a, "gutter": b}
        stats = st.weld_road_seams(ms)
        self.assertEqual(stats["welded_vertices"], 0)
        self.assertGreater(st.road_step_audit([ms["carriageway"], ms["gutter"]])["worst_m"], 0.5)

    def test_lado_aberto_entre_pistas_paralelas_sobrepostas(self):
        # dois eixos paralelos a 5 m, pistas de 6 m: sobreposição de 1 m
        ch_a = {"id": "A", "polyline": st.Polyline([(0, 0), (60, 0)]), "width_m": 6.0}
        ch_b = {"id": "B", "polyline": st.Polyline([(0, 5), (60, 5)]), "width_m": 6.0}
        prof = ([0.0, 60.0], [10.0, 10.0])
        idx = st.BuiltRoadIndex([ch_a, ch_b], {"A": (0.0, 60.0), "B": (10.0, 50.0)},
                                {"A": prof, "B": prof})
        # lado direito de A (+r): normal direita de (1,0) aponta para z+? confere pelos dois
        runs_r = st.open_side_runs(ch_a, 0.0, 60.0, 1.0, idx, prof)
        runs_l = st.open_side_runs(ch_a, 0.0, 60.0, -1.0, idx, prof)
        runs = runs_r or runs_l
        self.assertTrue(bool(runs_r) != bool(runs_l))   # só o lado voltado para B
        self.assertEqual(len(runs), 1)
        self.assertAlmostEqual(runs[0][0], 10.0, delta=0.6)
        self.assertAlmostEqual(runs[0][1], 50.0, delta=0.6)
        self.assertEqual(st.open_factor(runs, 30.0), 1.0)
        self.assertEqual(st.open_factor(runs, 0.0), 0.0)
        ramp = st.PARAMS["curb_height_m"] / st.PARAMS["ramp_slope"]
        self.assertAlmostEqual(st.open_factor(runs, runs[0][0] - ramp / 2), 0.5, delta=0.05)
        # em nível diferente (> limite) não abre
        prof_hi = ([0.0, 60.0], [12.0, 12.0])
        idx2 = st.BuiltRoadIndex([ch_a, ch_b], {"A": (0.0, 60.0), "B": (10.0, 50.0)},
                                 {"A": prof, "B": prof_hi})
        self.assertEqual(st.open_side_runs(ch_a, 0.0, 60.0, 1.0, idx2, prof) +
                         st.open_side_runs(ch_a, 0.0, 60.0, -1.0, idx2, prof), [])

    def test_concordancia_e_funcao_da_posicao(self):
        ch_a = {"id": "A", "polyline": st.Polyline([(0, 0), (60, 0)]), "width_m": 6.0}
        ch_b = {"id": "B", "polyline": st.Polyline([(0, 5), (60, 5)]), "width_m": 6.0}
        idx = st.BuiltRoadIndex([ch_a, ch_b], {"A": (0.0, 60.0), "B": (0.0, 60.0)},
                                {"A": ([0.0, 60.0], [10.0, 10.0]), "B": ([0.0, 60.0], [10.1, 10.1])})
        m1 = st.Mesh("carriageway", "visual"); m2 = st.Mesh("gutter", "visual")
        st.Mesh.current_tag = "x"
        m1.tri((20, 9.9, 2.4), (21, 9.9, 2.4), (20, 9.9, 2.6))
        m2.tri((20, 10.2, 2.4), (20, 10.2, 2.6), (19, 10.2, 2.6))
        st.blend_shared_road({"carriageway": m1, "gutter": m2}, idx)
        y1 = [p[1] for p in m1.pos if p[0] == 20 and p[2] == 2.4][0]
        y2 = [p[1] for p in m2.pos if p[0] == 20 and p[2] == 2.4][0]
        self.assertAlmostEqual(y1, y2, places=3)


class WholeGroundTest(unittest.TestCase):
    """Terreno inteiro, emenda do chão, conversões viáveis."""

    @staticmethod
    def _quad(role, x0, x1, z0, z1, y):
        m = st.Mesh(role, "collision"); st.Mesh.current_tag = role
        m.quad((x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1))
        return m.to_json()

    def test_terreno_recortado_exato_sem_fresta(self):
        terr = self._quad("terrain", -10, 10, -10, 10, 5.0)
        road = self._quad("ground", -3, 3, -10, 10, 5.0)
        out, stats = st.terrain_fill([terr], [road], cell=4.0)
        S = st.SurfaceSampler([out.to_json()])
        self.assertFalse(S.heights(0.0, 0.0))                  # sob a rua: sem terreno
        self.assertFalse(S.heights(2.99, 3.0))
        self.assertTrue(S.heights(3.01, 3.0))                  # rente à borda: terreno (sem fresta)
        self.assertTrue(S.heights(-3.01, -7.0))
        area = sum(abs((t[1][0] - t[0][0]) * (t[2][2] - t[0][2]) - (t[1][2] - t[0][2]) * (t[2][0] - t[0][0])) / 2
                   for t in st.mesh_triangles(out.to_json()))
        self.assertAlmostEqual(area, 400 - 120, delta=0.05)

    def test_terreno_sob_viaduto_fica(self):
        terr = self._quad("terrain", -10, 10, -10, 10, 5.0)
        bridge = self._quad("ground", -3, 3, -10, 10, 12.0)    # 7 m acima
        out, _ = st.terrain_fill([terr], [bridge], cell=4.0)
        self.assertTrue(st.SurfaceSampler([out.to_json()]).heights(0.0, 0.0))

    def test_emenda_acusa_buraco_e_degrau_sem_parede(self):
        a = self._quad("ground", 0, 4, 0, 4, 5.0)
        b = self._quad("terrain", 4.3, 8, 0, 4, 5.0)            # vão de 30 cm (a cápsula não passa)
        c = self._quad("terrain", -4, 0, 0, 4, 5.6)             # degrau de 0,6 m
        ref = self._quad("terrain", -10, 10, -10, 10, 5.0)
        lat = st.Mesh("lateral", "collision").to_json()
        r = st.ground_seam_audit([a, b, c], lat, [ref])
        self.assertGreater(r["holes"]["length_m"], 3.0)
        self.assertGreater(r["steps"]["length_m"], 3.0)
        # com parede de colisão ao longo do degrau, não é degrau sem parede
        w = st.Mesh("lateral", "collision"); st.Mesh.current_tag = "w"
        w.quad((0, 5.0, 0), (0, 5.0, 4), (0, 5.6, 4), (0, 5.6, 0))
        r2 = st.ground_seam_audit([a, c], w.to_json(), [ref])
        self.assertEqual(r2["steps"]["length_m"], 0.0)

    def test_conversao_respeita_raio_minimo_do_carro(self):
        road = st.SurfaceSampler([self._quad("carriageway", -30, 30, -30, 30, 0.0)])
        rmin = st.PARAMS["vehicle_wheelbase_m"] / math.tan(st.PARAMS["vehicle_max_steer_rad"])
        # 90° com espaço: viável e com raio >= rmin
        pts = st.fit_connector([0, 0, 0], (0, 1), [10, 0, 10], (1, 0), road, rmin, 0.5)
        self.assertIsNotNone(pts)
        self.assertGreaterEqual(st._min_radius(pts), rmin - 1e-6)
        # retorno em 1,5 m: impossível numa manobra
        self.assertIsNone(st.fit_connector([0, 0, 0], (0, 1), [1.5, 0, 0], (0, -1), road, rmin, 0.5))


class GatesRedeTest(unittest.TestCase):
    """Rev. 4: rampa de cruzamento, esquina pedonal, nível empilhado."""

    def test_patch_respeita_limite_de_rampa_sem_mover_boca(self):
        # contorno quadrado 12x12: bocas fixas em cotas opostas (+-0,5),
        # cantos livres com cota inicial absurda (interpolação ruim)
        boundary, fixed = [], []
        for i in range(24):
            t = i / 24 * 2 * math.pi
            x, z = 6 * math.cos(t), 6 * math.sin(t)
            mouth = i % 6 == 0
            y = (0.5 if i % 12 == 0 else -0.5) if mouth else 2.0
            boundary.append((x, y, z)); fixed.append(mouth)
        tris, bz = st.harmonic_polar_patch((0, 0, 0), boundary, 4,
                                           fixed=fixed, slope_limit=0.15)
        for i in range(24):
            if fixed[i]:
                self.assertAlmostEqual(bz[i], boundary[i][1], places=9)
        pos, idx = [], []
        for t in tris:
            base = len(pos) // 3
            for v in t:
                pos += list(v)
            idx += [base, base + 1, base + 2]
        slope, _ = st.surface_grade_grid({"positions": pos, "indices": idx})
        self.assertLessEqual(slope, 0.15)

    def test_aresta_pedonal_em_nivel_empilhado_sai_declarada(self):
        ground = [{"role": "sidewalk",
                   "positions": [-10, 0, -2, 10, 0, -2, 10, 0, 2, -10, 0, 2],
                   "indices": [0, 1, 2, 0, 2, 3]},
                  {"role": "carriageway",   # via 1,2 m acima cruzando no meio
                   "positions": [-1, 1.2, -2, 1, 1.2, -2, 1, 1.2, 2, -1, 1.2, 2],
                   "indices": [0, 1, 2, 0, 2, 3]}]
        # chão inferior recortado sob a via superior (como no resolve)
        ground[0] = {"role": "sidewalk",
                     "positions": [-10, 0, -2, -1, 0, -2, -1, 0, 2, -10, 0, 2,
                                   1, 0, -2, 10, 0, -2, 10, 0, 2, 1, 0, 2],
                     "indices": [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]}
        nodes = {"a": {"id": "a", "position": [-8, 0, 0]},
                 "b": {"id": "b", "position": [8, 0, 0]},
                 "c": {"id": "c", "position": [-8, 0, 1]}}
        edges = [{"from": "a", "to": "b", "kind": "sidewalk"},
                 {"from": "a", "to": "c", "kind": "sidewalk"}]
        good, blocked = st._nav_edge_blockers(nodes, edges, ground)
        self.assertEqual([e["to"] for e in good], ["c"])
        self.assertEqual(len(blocked), 1)
        self.assertGreater(blocked[0]["sem_chao_na_cota_m"], 1.0)

    def test_ponto_de_faixa_fora_do_pavimento_e_projetado(self):
        road = [{"role": "carriageway",
                 "positions": [0, 7, 0, 20, 7, 0, 20, 7, 6, 0, 7, 6],
                 "indices": [0, 1, 2, 0, 2, 3]}]
        items = [{"points": [[10, 7, 3], [10, 7, 8.5], [10, 7, 30]]}]
        stats = st._project_points_to_road(items, road)
        self.assertEqual(items[0]["points"][1][2], 6.0)
        self.assertEqual(stats["points_projected"], 1)
        self.assertEqual(stats["points_unsupported"], 1)   # longe demais: gate vê


class Rev5Test(unittest.TestCase):
    """Rev. 5: lascas de terreno, muro por trecho, plano de cruzamento,
    escarpa sem estrutura, colisão de prédio recortada, pacote setorizado."""

    _quad = staticmethod(WholeGroundTest._quad)

    def test_lasca_de_emenda_entre_triangulos_da_cobertura_sai(self):
        terr = self._quad("terrain", -10, 10, -10, 10, 5.3)
        # pista em dois triângulos com a diagonal ligeiramente desencontrada
        # (arredondamento de mm): sobra lasca fina de terreno na diagonal
        m = st.Mesh("ground", "collision"); st.Mesh.current_tag = "g"
        m.tri((-3, 5.0, -10), (3, 5.0, -10), (3.002, 5.0, 10))
        m.tri((-3, 5.0, -10), (2.998, 5.0, 10), (-3, 5.0, 10))
        out, stats = st.terrain_fill([terr], [m.to_json()], cell=4.0)
        S = st.SurfaceSampler([out.to_json()])
        for z in (-8.0, -2.0, 0.0, 4.0, 9.0):
            x = -3 + 6 * (z + 10) / 20.0             # sobre a diagonal
            self.assertFalse(S.heights(x, z), "lasca de terreno sobre a pista em z=%s" % z)
        self.assertGreater(stats.get("dropped_seam_slivers", 0) + stats["dropped_slivers"], 0)

    def test_muro_sai_inteiro_ou_fica_inteiro(self):
        floor = self._quad("ground", -5, 5, -5, 5, 0.0)          # piso dos dois lados
        w = st.Mesh("lateral", "collision"); st.Mesh.current_tag = "w"
        w.quad((0, 0.0, -2), (0, 0.0, 2), (0, 1.0, 2), (0, 1.0, -2))
        wj = w.to_json()
        n = st.drop_walls_on_floor([wj], [floor])
        self.assertEqual(n, 2)
        self.assertEqual(wj["indices"], [])                      # nunca metade do quad
        # contenção legítima (piso só de um lado na base): fica inteira
        half = self._quad("ground", -5, 0, -5, 5, 0.0)
        top = self._quad("ground", 0, 5, -5, 5, 1.0)
        w2 = st.Mesh("lateral", "collision"); st.Mesh.current_tag = "w"
        w2.quad((0, 0.0, -2), (0, 0.0, 2), (0, 2.0, 2), (0, 2.0, -2))
        wj2 = w2.to_json()
        self.assertEqual(st.drop_walls_on_floor([wj2], [half, top]), 0)
        self.assertEqual(len(wj2["indices"]), 6)

    def test_plano_harmonico_reproduz_plano_e_limita_residuo(self):
        pl = {"J": (0.0, 0.0), "z0": 10.0, "g": (0.1, -0.05), "grade": math.hypot(0.1, 0.05)}
        f = lambda x, z: st.plane_at(pl, x, z)
        ring = [(8 * math.cos(a), 0, 8 * math.sin(a)) for a in (i * 2 * math.pi / 24 for i in range(24))]
        res = [0.0 if i % 6 else -0.12 for i in range(24)]       # abaulamento/sarjeta nas bocas
        bnd = [(p[0], f(p[0], p[2]) + r, p[2]) for p, r in zip(ring, res)]
        tris, _ = st.harmonic_polar_patch((0.0, f(0, 0), 0.0), bnd, 4, fixed=[True] * 24, base=f)
        dev = [v[1] - f(v[0], v[2]) for t in tris for v in t]
        self.assertGreaterEqual(min(dev), -0.12 - 1e-6)          # princípio do máximo
        self.assertLessEqual(max(dev), 1e-6)

    def test_torcao_da_secao_vai_a_zero(self):
        c = {"_warp": [(5.0, 0.08, 12.0, "start")]}
        self.assertAlmostEqual(st.warp_dz(c, 3.0, 2.0), 0.16)     # na boca: declividade do plano
        self.assertAlmostEqual(st.warp_dz(c, 17.0, 2.0), 0.0)     # 12 m depois: seção normal
        self.assertAlmostEqual(st.warp_dz(c, 11.0, 0.0), 0.0)     # eixo não torce

    def test_escarpa_sem_estrutura_recorta_e_com_estrutura_mantem(self):
        def mk():
            hi = st.Mesh("carriageway", "visual"); st.Mesh.current_tag = "chain:way-1-seg-0..way-1-seg-0"
            hi.quad((0, 20.0, 0), (6, 20.0, 0), (6, 20.0, 10), (0, 20.0, 10))
            lo = st.Mesh("sidewalk", "visual"); st.Mesh.current_tag = "chain:way-2-seg-0..way-2-seg-0"
            lo.quad((4, 12.0, 0), (9, 12.0, 0), (9, 12.0, 10), (4, 12.0, 10))
            return {"carriageway": hi, "sidewalk": lo}
        ms = mk(); out = []
        st.resolve_overlaps(ms, stack_clearance=2.5, stacked_out=out, escarpment=False)
        a_keep = sum(st._area2([ms["sidewalk"].pos[i] for i in ms["sidewalk"].idx[k:k + 3]])
                     for k in range(0, len(ms["sidewalk"].idx), 3))
        self.assertAlmostEqual(a_keep, 50.0, delta=0.01)          # viaduto declarado: os dois ficam
        ms = mk(); out = []
        st.resolve_overlaps(ms, stack_clearance=2.5, stacked_out=out,
                            escarpment=lambda a, b: True)
        a_cut = sum(st._area2([ms["sidewalk"].pos[i] for i in ms["sidewalk"].idx[k:k + 3]])
                    for k in range(0, len(ms["sidewalk"].idx), 3))
        self.assertAlmostEqual(a_cut, 30.0, delta=0.01)           # escarpa: calçada baixa recortada

    def test_colisao_de_predio_nao_invade_a_rua(self):
        street = self._quad("sidewalk", 0, 10, 0, 10, 0.0)
        obs = {"name": "OSM | x", "source": "t", "vertices": [8, 0, 2, 14, 0, 2, 14, 0, 8, 8, 0, 8,
                                                             8, 9, 2, 14, 9, 2, 14, 9, 8, 8, 9, 8]}
        out, rep = st.building_collision([obs], [street])
        area = sum(st._area2([(o["vertices"][3 * i], 0, o["vertices"][3 * i + 2])
                              for i in range(len(o["vertices"]) // 6)]) for o in out)
        self.assertAlmostEqual(area, 24.0, delta=1e-3)            # 36 - 12 m² sobre a calçada
        self.assertAlmostEqual(rep[0]["removed_m2"], 12.0, delta=0.05)
        for o in out:
            for i in range(len(o["vertices"]) // 3):
                self.assertGreaterEqual(o["vertices"][3 * i] + 1e-6, 10.0)

    def test_conversao_inviavel_tem_evidencia(self):
        road = st.SurfaceSampler([self._quad("carriageway", -30, 30, -30, 30, 0.0)])
        r, ok = st.connector_diag([0, 0, 0], (0, 1), [1.5, 0, 0], (0, -1), road, 0.5)
        rmin = st.PARAMS["vehicle_wheelbase_m"] / math.tan(st.PARAMS["vehicle_max_steer_rad"])
        self.assertLess(r, rmin)

    def test_pacote_setorizado_deterministico_e_completo(self):
        import package_authored_network as pk
        doc = {"id": "t", "status": "candidate", "approved": False, "schema": st.SCHEMA,
               "gates": {"passed": True, "hard_errors": []},
               "meshes": [self._quad("ground", -300, 300, -10, 10, 1.0) | {"layer": "collision", "collision": "ground"}],
               "navigation": {"nodes": [], "edges": []}, "road_network": {}, "decals": {"items": []}}
        b = json.dumps(doc).encode()
        f1, m1 = pk.build(doc, b, 256.0)
        f2, _ = pk.build(doc, b, 256.0)
        self.assertEqual(f1, f2)
        self.assertGreater(len(m1["sectors"]), 1)
        self.assertEqual(sum(s["triangles"] for s in m1["sectors"]), 2)
        bad = dict(doc, gates={"passed": False, "hard_errors": ["x"]})
        with self.assertRaises(SystemExit):
            pk.build(bad, b, 256.0)

    def test_refino_conforme_nas_pistas_encostadas(self):
        class Idx:                                   # tudo coberto por 2 vias em x < 4
            def covers(self, x, z, margin=0.0):
                return {"a": (0, 0), "b": (0, 0)} if x < 4 else {"a": (0, 0)}
        cw = st.Mesh("carriageway", "visual"); st.Mesh.current_tag = "a"
        cw.quad((0, 0.0, 0), (8, 0.4, 0), (8, 0.4, 6), (0, 0.0, 6))
        gu = st.Mesh("gutter", "visual"); st.Mesh.current_tag = "b"
        gu.quad((8, 0.4, 0), (12, 0.6, 0), (12, 0.6, 6), (8, 0.4, 6))
        ms = {"carriageway": cw, "gutter": gu}
        n = st.refine_shared_road(ms, Idx(), lmax=1.5)
        self.assertGreater(n, 0)
        area = sum(st._area2([ms[r].pos[i] for i in ms[r].idx[k:k + 3]])
                   for r in ms for k in range(0, len(ms[r].idx), 3))
        self.assertAlmostEqual(area, 72.0, delta=1e-6)
        # conforme: toda aresta interna aparece 2 vezes (sem junção em T)
        cnt = {}
        for r in ms:
            m = ms[r]
            for k in range(0, len(m.idx), 3):
                P3 = [m.pos[i] for i in m.idx[k:k + 3]]
                for a in range(3):
                    e = tuple(sorted((P3[a], P3[(a + 1) % 3])))
                    cnt[e] = cnt.get(e, 0) + 1
        bnd = [e for e, c in cnt.items() if c == 1]
        perim = sum(math.hypot(e[1][0] - e[0][0], e[1][2] - e[0][2]) for e in bnd)
        self.assertAlmostEqual(perim, 36.0, delta=1e-6)       # só o contorno externo
        # forma inalterada: pontos novos no plano original
        for k in range(0, len(ms["carriageway"].idx), 3):
            for i in ms["carriageway"].idx[k:k + 3]:
                q = ms["carriageway"].pos[i]
                self.assertAlmostEqual(q[1], 0.05 * q[0], delta=2e-3)

    def test_muro_inclinado_lido_por_trecho(self):
        # aresta que desce 2 m em 3 m: a ponta alta de um lado fica abaixo da
        # base do outro; leitura por triângulo errava a base
        w = st.Mesh("lateral", "collision"); st.Mesh.current_tag = "w"
        w.quad((0, 62.9, 0), (3, 61.0, 0), (3, 62.7, 0), (0, 64.5, 0))
        seg = st._wall_segments(w.to_json())
        self.assertEqual(len(seg), 1)
        a, b, ta, tb = seg[0]
        self.assertAlmostEqual(min(a[1], b[1]), 61.0); self.assertAlmostEqual(max(ta, tb), 64.5)

    def test_vazio_fechado_preenchido_e_aberto_nao(self):
        g = self._quad("ground", -1, 1, -1, 1, 5.0)
        # furo de 4x4 cm no meio do piso: recorta o quadrado por subtração
        m = st.Mesh("ground", "collision"); st.Mesh.current_tag = "g"
        for (x0, x1, z0, z1) in ((-1, -0.02, -1, 1), (0.02, 1, -1, 1), (-0.02, 0.02, -1, -0.02), (-0.02, 0.02, 0.02, 1)):
            m.quad((x0, 5.0, z0), (x1, 5.0, z0), (x1, 5.0, z1), (x0, 5.0, z1))
        gj = m.to_json(); vis = dict(gj, layer="visual", role="sidewalk")
        vis = {**vis, "positions": list(gj["positions"]), "indices": list(gj["indices"])}
        n, area = st.fill_enclosed_voids([(0.0, 5.0, 0.0)], [gj], [vis], st.Mesh("ground", "collision"))
        self.assertEqual(n, 1)
        self.assertTrue(st.SurfaceSampler([gj]).heights(0.0, 0.0))
        self.assertAlmostEqual(st.SurfaceSampler([gj]).heights(0.0, 0.0)[0][0], 5.0, delta=1e-3)
        # ponto fora de qualquer piso (aberto): não preenche
        n2, _ = st.fill_enclosed_voids([(5.0, 5.0, 5.0)], [gj], [vis], st.Mesh("ground", "collision"))
        self.assertEqual(n2, 0)
