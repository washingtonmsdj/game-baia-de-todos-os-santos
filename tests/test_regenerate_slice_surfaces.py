import hashlib, json, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime import regenerate_slice_surfaces as R

PHASES_10S = [
    {"name": "Chile", "group": "main", "seconds": 14},
    {"name": "Amarelo Chile", "group": "mainAmber", "seconds": 3},
    {"name": "Limpeza", "group": "allRed", "seconds": 2},
    {"name": "Vassouras", "group": "side", "seconds": 12},
    {"name": "Amarelo Vassouras", "group": "sideAmber", "seconds": 3},
    {"name": "Limpeza", "group": "allRed", "seconds": 2},
    {"name": "Travessia", "group": "ped", "seconds": 10},
    {"name": "Limpeza pedonal", "group": "allRed", "seconds": 3},
]

# Legado: (x, altura, y_blender); runtime z=-y_blender. Quad XZ -10..10.
def quad(name, role, y):
    return {"name": name, "role": role,
            "positions": [-10, y, 10, 10, y, 10, 10, y, -10, -10, y, -10],
            "indices": [0, 1, 2, 0, 2, 3]}

def fixture(root):
    (root / "blender").mkdir(parents=True, exist_ok=True)
    (root / "blender/b30.blend").write_bytes(b"B30")
    sha = hashlib.sha256(b"B30").hexdigest()
    (root / "world/areas/mvp-centro-lacerda").mkdir(parents=True, exist_ok=True)
    (root / "prototypes/threejs-water-lab/public/data").mkdir(parents=True, exist_ok=True)
    contract = {"world_source": {"file": "blender/b30.blend", "revision": "R30B.30",
                                 "sha256": sha, "scene": "S"}}
    (root / R.CONTRACT).write_text(json.dumps(contract))
    bounds = {"minX": -5, "maxX": 5, "minZ": -5, "maxZ": 5}
    side = {"source": "blender/b30.blend", "source_sha256": sha,
            "revision": "R30B.30", "scene": "S", "circuit_bounds": bounds,
            "audit": {"points": 4, "supported": 4, "missing": []},
            "status": "terrain_review", "approved": False,
            "walkable_fallback": {"role": "terrain", "note": "n"},
            "corrected_points": {
                "spawn": [1, 11, 1],
                # Travessia de 10,0 m XZ, como a slice real.
                "crossing_points": [[-5, 11, 0], [5, 11, 0]],
                "signals": [{"group": "main", "stop_position": [0, 10, 2],
                             "position": [1, 10, 2]}]},
            "meshes": [quad("t", "terrain", 11), quad("r", "road", 10),
                       quad("c", "curb", 10.12), quad("w", "walkable", 11)]}
    (root / R.SIDECAR).write_text(json.dumps(side))
    sl = {"schema": "boas/urban-slice-v1", "id": "x", "status": "terrain_review",
          "bounds": bounds, "routes": [{"id": "r1", "points": [[0, 99, 0]]}],
          "junction": [0, 99, 0], "spawn": [1, 9, 1],
          "crossing": {"points": [[-5, 9, 0], [5, 9, 0]]},
          "signals": [{"group": "main", "stop_position": [0, 9, 2],
                       "position": [1, 9, 2]}],
          "phases": [dict(p) for p in PHASES_10S],
          "obstacles": [{"name": "o"}], "surfaces": [], "adaptations": [],
          "limitations": []}
    (root / R.PUBLIC_SLICE).write_text(json.dumps(sl))
    world = {k: v for k, v in sl.items() if k not in ("surfaces", "obstacles")}
    (root / R.WORLD_SLICE).write_text(json.dumps(world))
    return sha


class TestRegenerateSliceSurfaces(unittest.TestCase):
    def test_ped_phase_rule(self):
        # 10,0 m -> 12 s (gate mínimo 10,33 s); escala e piso.
        seconds, length, minimum = R.ped_phase_seconds([[-5, 0, 0], [5, 0, 0]])
        self.assertEqual((seconds, length), (12, 10.0))
        self.assertAlmostEqual(minimum, 10.333333, places=5)
        self.assertEqual(R.ped_phase_seconds([[0, 0, 0], [14, 0, 0]])[0], 16)
        self.assertEqual(R.ped_phase_seconds([[0, 0, 0], [3, 0, 0]])[0], 12)
        with self.assertRaises(ValueError):
            R.ped_phase_seconds([[0, 0, 0], [0, 0, 0]])

    def test_convert_mesh_rejeita_bool_e_coordenada_absurda(self):
        base = {"name": "x", "role": "road",
                "positions": [0, 0, 0, 1, 0, 0, 0, 1, 0],
                "indices": [0, 1, 2]}
        for mesh in (
                {**base, "indices": [True, 1, 2]},
                {**base, "positions": [True, 0, 0, 1, 0, 0, 0, 1, 0]},
                {**base, "positions": [1e308, 0, 0, 1, 0, 0, 0, 1, 0]},
                {**base, "positions": [50000.1, 0, 0, 1, 0, 0, 0, 1, 0]}):
            with self.assertRaises(ValueError):
                R.convert_mesh(mesh, "R30B.30")
        # Teto exato da régua SSOT segue válido; travessia bool não vira 1 m.
        teto = {**base, "positions": [50000, 0, 0, 1, 0, 0, 0, 1, 0]}
        self.assertEqual(R.convert_mesh(teto, "R30B.30")["positions"][0], 50000)
        with self.assertRaises(ValueError):
            R.ped_phase_seconds([[True, 0, 0], [11, 0, 0]])

    def test_regenerate_dimensions_ped_phase(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td); sha = fixture(root)
            check = R.regenerate(root=root, write=False)
            self.assertTrue(check["ok"], check)
            self.assertEqual(check["ped_phase"]["previous_seconds"], 10)
            self.assertEqual(check["ped_phase"]["seconds"], 12)
            self.assertEqual(check["ped_phase"]["previous_cycle_s"], 49)
            self.assertEqual(check["ped_phase"]["cycle_s"], 51)
            # --check não escreve: dado segue com ped 10 s.
            before = json.loads((root / R.PUBLIC_SLICE).read_text())
            self.assertEqual(before["surfaces"], [])
            self.assertEqual([p["seconds"] for p in before["phases"]
                              if p["group"] == "ped"], [10])

            out = R.regenerate(root=root)
            self.assertTrue(out["ok"], out)
            pub = json.loads((root / R.PUBLIC_SLICE).read_text())
            self.assertEqual([s["role"] for s in pub["surfaces"]],
                             ["road", "walkable", "curb", "terrain"])
            road = pub["surfaces"][0]
            self.assertEqual(road["positions"][:3], [-10, 10, -10])  # z negado
            self.assertEqual(pub["spawn"], [1, 11, 1])
            self.assertEqual(pub["crossing"]["points"], [[-5, 11, 0], [5, 11, 0]])
            self.assertEqual(pub["signals"][0]["position"], [1, 10, 2])
            self.assertEqual(pub["routes"][0]["points"][0][1], 10)
            self.assertEqual(pub["junction"][1], 10)
            self.assertEqual(pub["source"]["sha256"], sha)
            self.assertTrue(pub["source"]["sidecar_sha256"])
            self.assertEqual(pub["status"], "terrain_review")
            self.assertEqual(pub["walkable_fallback"]["role"], "terrain")
            # Só a fase ped muda: 10 -> 12 s, ciclo 49 -> 51 s.
            expected = [dict(p) for p in PHASES_10S]
            expected[6]["seconds"] = 12
            self.assertEqual(pub["phases"], expected)
            world = json.loads((root / R.WORLD_SLICE).read_text())
            self.assertNotIn("surfaces", world)
            self.assertNotIn("obstacles", world)
            self.assertEqual(world["source"], pub["source"])
            self.assertEqual(world["spawn"], pub["spawn"])
            self.assertEqual(world["phases"], pub["phases"])

            # Idempotente: segunda regeneração, mesmos hashes, sem duplicar.
            out2 = R.regenerate(root=root)
            self.assertTrue(out2["ok"], out2)
            self.assertEqual(out2["public_sha256"], out["public_sha256"])
            self.assertEqual(out2["ped_phase"]["previous_seconds"], 12)
            pub2 = json.loads((root / R.PUBLIC_SLICE).read_text())
            self.assertEqual(len(pub2["adaptations"]), 1)
            self.assertEqual(len(pub2["limitations"]), 1)

    def test_fail_closed(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td); fixture(root)
            # Sidecar de outra fonte não escreve.
            side = json.loads((root / R.SIDECAR).read_text())
            side["source_sha256"] = "0" * 64
            (root / R.SIDECAR).write_text(json.dumps(side))
            before = (root / R.PUBLIC_SLICE).read_bytes()
            out = R.regenerate(root=root)
            self.assertFalse(out["ok"])
            self.assertEqual((root / R.PUBLIC_SLICE).read_bytes(), before)
            # Rota sem suporte road não escreve.
            fixture(root)
            pub = json.loads((root / R.PUBLIC_SLICE).read_text())
            pub["routes"] = [{"id": "x", "points": [[100, 0, 100]]}]
            (root / R.PUBLIC_SLICE).write_text(json.dumps(pub))
            before = (root / R.PUBLIC_SLICE).read_bytes()
            out = R.regenerate(root=root)
            self.assertFalse(out["ok"])
            self.assertIn("sem suporte road", out["errors"][0])
            self.assertEqual((root / R.PUBLIC_SLICE).read_bytes(), before)
            # Duas fases ped não escreve (não adivinha qual dimensionar).
            fixture(root)
            pub = json.loads((root / R.PUBLIC_SLICE).read_text())
            pub["phases"] = pub["phases"] + [{"group": "ped", "seconds": 5}]
            (root / R.PUBLIC_SLICE).write_text(json.dumps(pub))
            before = (root / R.PUBLIC_SLICE).read_bytes()
            out = R.regenerate(root=root)
            self.assertFalse(out["ok"])
            self.assertIn("esperada 1 fase ped", out["errors"][0])
            self.assertEqual((root / R.PUBLIC_SLICE).read_bytes(), before)


    def test_fontes_fora_do_parser_estrito_reprovam_sem_escrever(self):
        # Chave duplicada (approved true -> false) fazia a última vencer
        # no json.loads cru e aprovava; NaN copiado saía literal na
        # slice gerada; raiz lista lançava TypeError opaco.
        with tempfile.TemporaryDirectory() as td:
            root = Path(td); fixture(root)
            before = (root / R.PUBLIC_SLICE).read_bytes()
            side = (root / R.SIDECAR).read_text()
            (root / R.SIDECAR).write_text(side.replace(
                '"approved": false', '"approved": true, "approved": false'))
            with self.assertRaisesRegex(ValueError, "duplicada"):
                R.regenerate(root=root)
            self.assertEqual((root / R.PUBLIC_SLICE).read_bytes(), before)
            fixture(root)
            pub = json.loads((root / R.PUBLIC_SLICE).read_text())
            pub["extra"] = float("nan")
            (root / R.PUBLIC_SLICE).write_text(json.dumps(pub))
            before = (root / R.PUBLIC_SLICE).read_bytes()
            with self.assertRaisesRegex(ValueError, "constante JSON inválida"):
                R.regenerate(root=root)
            self.assertEqual((root / R.PUBLIC_SLICE).read_bytes(), before)
            fixture(root)
            (root / R.CONTRACT).write_text("[]")
            with self.assertRaisesRegex(ValueError, "raiz não-objeto"):
                R.regenerate(root=root)
            # Fonte sã segue regenerando candidata terrain_review.
            fixture(root)
            out = R.regenerate(root=root, write=False)
            self.assertTrue(out["ok"], out)
            self.assertEqual(out["status"], "terrain_review")


    def test_cli_argumento_quebrado_nao_escreve(self):
        # "--chek" (typo) regenerava/escrevia as slices versionadas com
        # rc 0 ("--check" not in sys.argv). CLI em tmp (ROOT do script
        # copiado = tmp), saída sentinela: quebrado/repetido sai 2 sem
        # tocar, --check confere sem escrever, sem argumento escreve.
        repo = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as td:
            root = Path(td); fixture(root)
            dest = root / "tools/runtime"; dest.mkdir(parents=True)
            for nome in ("regenerate_slice_surfaces.py",
                         "ground_decimate.py", "json_estrito.py"):
                shutil.copy(repo / "tools/runtime" / nome, dest / nome)
            script = str(dest / "regenerate_slice_surfaces.py")
            antes = (root / R.PUBLIC_SLICE).read_bytes()
            for argv in (["--chek"], ["--check", "--check"], ["extra"]):
                proc = subprocess.run([sys.executable, script, *argv],
                                      capture_output=True, text=True)
                self.assertEqual(proc.returncode, 2, (argv, proc.stderr))
                self.assertEqual((root / R.PUBLIC_SLICE).read_bytes(), antes)
            proc = subprocess.run([sys.executable, script, "--check"],
                                  capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual((root / R.PUBLIC_SLICE).read_bytes(), antes)
            proc = subprocess.run([sys.executable, script],
                                  capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertNotEqual((root / R.PUBLIC_SLICE).read_bytes(), antes)


if __name__ == "__main__":
    unittest.main()
