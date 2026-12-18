import hashlib
import json
import shutil
import subprocess
import sys
import struct
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import tools.runtime.package_world as pw
from tools.runtime.extract_circuit_surfaces import extract, indexed_triangles

POSITIONS = [0, 0, 0, 10, 0, 0, 0, 10, 0]
INVALIDOS = ([-1, 0, 1], [True, 0, 1], [0.0, 1, 2], ["0", 1, 2], [0, 1, 3])
# NaN/inf sumiam no recorte/fatiamento sem nomear; bool virava 1 m;
# str lançava TypeError opaco; absurdo fora do teto de 50 km idem.
POSICOES_INVALIDAS = ([float("nan")] + POSITIONS[1:],
                      [float("inf")] + POSITIONS[1:],
                      [float("-inf")] + POSITIONS[1:],
                      [True] + POSITIONS[1:],
                      ["0"] + POSITIONS[1:],
                      [50000.1] + POSITIONS[1:],
                      [1e308] + POSITIONS[1:])


class ExtractCircuitIndicesTest(unittest.TestCase):
    def test_triangulo_valido_inalterado(self):
        mesh = {"name": "road", "positions": POSITIONS, "indices": [0, 1, 2]}
        self.assertEqual(list(indexed_triangles(mesh)),
                         [((0, 0, 0), (10, 0, 0), (0, 10, 0))])

    def test_indice_fora_do_vocabulario_reprova(self):
        # -1 embrulhava p/ o último vértice: triângulo inventado que a
        # auditoria de suporte do circuito aprovaria como chão real.
        for indices in INVALIDOS:
            mesh = {"name": "road", "positions": POSITIONS, "indices": indices}
            with self.assertRaisesRegex(ValueError, "positions/indices inválidos"):
                list(indexed_triangles(mesh))

    def test_positions_nao_multiplo_de_3_reprova(self):
        mesh = {"name": "road", "positions": POSITIONS + [1, 2],
                "indices": [0, 1, 1]}
        with self.assertRaisesRegex(ValueError, "positions/indices inválidos"):
            list(indexed_triangles(mesh))

    def test_coordenada_fora_do_dominio_reprova(self):
        for positions in POSICOES_INVALIDAS:
            mesh = {"name": "road", "positions": positions,
                    "indices": [0, 1, 2]}
            with self.assertRaisesRegex(ValueError, "positions/indices inválidos"):
                list(indexed_triangles(mesh))
        # Teto exato segue válido.
        mesh = {"name": "road", "positions": [50000] + POSITIONS[1:],
                "indices": [0, 1, 2]}
        self.assertEqual(len(list(indexed_triangles(mesh))), 1)


class PackageWorldIndicesTest(unittest.TestCase):
    def _load(self, indices, positions=POSITIONS):
        doc = {"schema": pw.AUTHORED_STREETS_SCHEMA, "approved": False,
               "status": "candidate", "slice_status": "terrain_review",
               "gates": {"passed": True},
               "meshes": [{"role": "carriageway", "layer": "visual",
                           "positions": positions, "indices": indices}],
               "stats": {"triangles_visual_total": 1,
                         "triangles_collision_total": 0},
               "provenance": {"inputs": []}}
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "authored.json"
            path.write_text(json.dumps(doc), encoding="utf-8")
            with mock.patch.object(pw, "resolve", return_value=path):
                return pw.load_authored_streets()

    def test_indice_fora_do_vocabulario_reprova_no_gate(self):
        for indices in INVALIDOS:
            with self.assertRaisesRegex(ValueError, "indice fora dos vertices"):
                self._load(indices)

    def test_indice_valido_passa_do_gate_de_malha(self):
        # Sem provenance.inputs, o erro seguinte prova que a malha passou.
        with self.assertRaisesRegex(ValueError, "provenance.inputs ausente"):
            self._load([0, 1, 2])

    def test_coordenada_fora_do_dominio_reprova_no_gate(self):
        for positions in POSICOES_INVALIDAS:
            # NaN/inf agora reprovam já no parser estrito, antes da malha.
            with self.assertRaisesRegex(
                    ValueError,
                    "positions/indices invalidos|constante JSON inválida"):
                self._load([0, 1, 2], positions)
        # Teto exato passa do gate de malha (erro seguinte é provenance).
        with self.assertRaisesRegex(ValueError, "provenance.inputs ausente"):
            self._load([0, 1, 2], [50000] + POSITIONS[1:])


class PackageWorldJsonEstritoTest(unittest.TestCase):
    """Empacotador lia GLB/authored com json.loads cru: chave
    duplicada fazia a última vencer (skins/animations sumiam do gate
    de rig, approved/gates.passed trocavam) e raiz lista lançava
    AttributeError opaco."""

    @staticmethod
    def _glb(raw):
        raw = raw.encode()
        raw += b" " * (-len(raw) % 4)
        binario = b"\0" * 4
        return (struct.pack("<III", 0x46546C67, 2,
                            12 + 8 + len(raw) + 8 + len(binario))
                + struct.pack("<II", len(raw), 0x4E4F534A) + raw
                + struct.pack("<II", len(binario), 0x004E4942) + binario)

    def _read_glb(self, raw):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "cena.glb"
            path.write_bytes(self._glb(raw))
            return pw.read_glb(path)

    def test_glb_sao_inalterado_e_rig_reprova(self):
        doc, _ = self._read_glb('{"asset": {"version": "2.0"}}')
        self.assertEqual(doc["asset"]["version"], "2.0")
        with self.assertRaisesRegex(ValueError, "rig/animação"):
            self._read_glb('{"skins": [{"joints": [0]}]}')

    def test_glb_duplicado_e_raiz_lista_reprovam_nomeados(self):
        with self.assertRaisesRegex(ValueError, "chave JSON duplicada"):
            self._read_glb('{"skins": [{"joints": [0]}], "skins": []}')
        with self.assertRaisesRegex(ValueError, "raiz não-objeto"):
            self._read_glb("[]")
        with self.assertRaisesRegex(ValueError, "constante JSON inválida"):
            self._read_glb('{"extras": {"peso": NaN}}')

    def test_glb_bin_truncado_ou_com_bytes_extras_reprova(self):
        # BIN declarado além do arquivo era fatiado em silêncio e
        # bytes depois do BIN eram ignorados: geometria truncada ou
        # chunk desconhecido entravam no pacote sem nomear a perda.
        valido = bytearray(self._glb('{"asset": {"version": "2.0"}}'))
        json_len = struct.unpack_from("<I", valido, 12)[0]
        bin_len_offset = 20 + json_len
        truncado = bytearray(valido)
        struct.pack_into("<I", truncado, bin_len_offset, 999)
        com_extras = bytearray(valido)
        com_extras.extend(b"EXTRA!")
        struct.pack_into("<I", com_extras, 8, len(com_extras))
        for payload in (bytes(truncado), bytes(com_extras), valido[:19]):
            with tempfile.TemporaryDirectory() as td:
                path = Path(td) / "cena.glb"
                path.write_bytes(payload)
                with self.assertRaisesRegex(ValueError, "GLB inválido"):
                    pw.read_glb(path)

    def test_authored_duplicado_reprova_antes_do_gate(self):
        texto = ('{"schema": "%s", "approved": true, "approved": false,'
                 ' "status": "candidate", "slice_status": "terrain_review",'
                 ' "gates": {"passed": false, "passed": true}}'
                 % pw.AUTHORED_STREETS_SCHEMA)
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "authored.json"
            path.write_text(texto, encoding="utf-8")
            with mock.patch.object(pw, "resolve", return_value=path):
                with self.assertRaisesRegex(ValueError,
                                            "chave JSON duplicada"):
                    pw.load_authored_streets()


class ExtractCircuitFontesTest(unittest.TestCase):
    """As três fontes passam pelo parser estrito SSOT: chave duplicada
    fazia a última vencer e o gate de proveniência aprovava fonte
    trocada; raiz não-objeto lançava AttributeError opaco."""

    def _montar(self, root):
        (root / "fonte.blend").write_bytes(b"blend-fake")
        sha = hashlib.sha256(b"blend-fake").hexdigest()
        (root / "world/areas/mvp-centro-lacerda").mkdir(parents=True)
        (root / "prototypes/threejs-water-lab/public/data").mkdir(parents=True)
        (root / "staging").mkdir()
        contract = {"world_source": {"file": "fonte.blend", "sha256": sha,
                                     "revision": "B30", "scene": "Cena"},
                    "staging": {"surfaces": "staging/official.json"}}
        (root / "world/areas/mvp-centro-lacerda/production.json").write_text(
            json.dumps(contract), encoding="utf-8")
        mesh = lambda role: {"name": role, "role": role,
                             "positions": [-10, 0, -10, 10, 0, -10, 0, 0, 10],
                             "indices": [0, 1, 2]}
        self._meshes = json.dumps([mesh("road"), mesh("terrain")])
        (root / "staging/official.json").write_text(json.dumps(
            {"source": "fonte.blend", "source_sha256": sha,
             "meshes": json.loads(self._meshes)}), encoding="utf-8")
        (root / "prototypes/threejs-water-lab/public/data/urban_slice.json"
         ).write_text(json.dumps(
             {"bounds": {"minX": -20, "maxX": 20, "minZ": -20, "maxZ": 20},
              "spawn": [0, 0, 0], "routes": [],
              "crossing": {"points": []}, "signals": []}), encoding="utf-8")
        return sha

    def test_fontes_sas_extraem(self):
        with tempfile.TemporaryDirectory() as td:
            self._montar(Path(td))
            self.assertTrue(extract(root=Path(td), write=False)["ok"])

    def test_sha_duplicado_reprova_sem_gravar_sidecar(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            sha = self._montar(root)
            (root / "staging/official.json").write_text(
                '{"source": "fonte.blend", "source_sha256": "%s",'
                ' "source_sha256": "%s", "meshes": %s}'
                % ("0" * 64, sha, self._meshes), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "chave JSON duplicada"):
                extract(root=root, write=True)
            self.assertFalse(
                (root / "prototypes/threejs-water-lab/public/data"
                 / "circuit_surfaces.json").exists())

    def test_raiz_nao_objeto_reprova_nomeado(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            self._montar(root)
            (root / "staging/official.json").write_text("[]", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "raiz não-objeto"):
                extract(root=root, write=False)


    def test_cli_argumento_quebrado_nao_grava_sidecar(self):
        # "--chek" (typo) gravava o sidecar versionado com rc 0
        # ("--check" not in sys.argv). CLI em tmp (ROOT do script
        # copiado = tmp): quebrado/repetido sai 2 sem gravar, --check
        # audita sem gravar, sem argumento grava (atômico, sem .tmp).
        repo = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as td:
            root = Path(td); self._montar(root)
            dest = root / "tools/runtime"; dest.mkdir(parents=True)
            for nome in ("extract_circuit_surfaces.py",
                         "ground_decimate.py", "json_estrito.py"):
                shutil.copy(repo / "tools/runtime" / nome, dest / nome)
            script = str(dest / "extract_circuit_surfaces.py")
            sidecar = (root / "prototypes/threejs-water-lab/public/data"
                       / "circuit_surfaces.json")
            for argv in (["--chek"], ["--check", "--check"], ["extra"]):
                proc = subprocess.run([sys.executable, script, *argv],
                                      capture_output=True, text=True)
                self.assertEqual(proc.returncode, 2, (argv, proc.stderr))
                self.assertFalse(sidecar.exists())
            proc = subprocess.run([sys.executable, script, "--check"],
                                  capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertFalse(sidecar.exists())
            proc = subprocess.run([sys.executable, script],
                                  capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertTrue(sidecar.exists())
            self.assertFalse(Path(str(sidecar) + ".tmp-extrair").exists())


if __name__ == "__main__":
    unittest.main()
