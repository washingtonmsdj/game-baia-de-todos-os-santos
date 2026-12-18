import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class AuditTransportNetworkCliTests(unittest.TestCase):
    def _fixture(self, d, *, graph_sha=None, width_sha="A", support_sha="A"):
        graph = {"ways": [], "nodes": [], "edges": []}
        (d / "graph.json").write_text(json.dumps(graph), encoding="utf8")
        sha = graph_sha or hashlib.sha256(
            (d / "graph.json").read_bytes()).hexdigest()
        docs = {
            "source": {"ways": [], "bus_routes": [], "stops": [],
                       "restrictions": [], "source": {"graph_sha256": sha}},
            "widths": {"segments": [], "source": {"sha256": width_sha}},
            "supports": {"segments": [],
                         "source_before": {"sha256": support_sha}},
            "turns": {"turns": []},
            "contract": {"vehicle": {"dimensions": {"width": 2.5}}},
            "fit": {"robust_fit": {}},
        }
        for nome, doc in docs.items():
            (d / f"{nome}.json").write_text(json.dumps(doc), encoding="utf8")

    def _rodar(self, d, *extra, otimizado=False):
        cmd = [sys.executable]
        if otimizado:
            cmd.append("-O")
        cmd += ["tools/world/audit_transport_network.py", "--area-id", "a",
                "--output", str(d / "out.json"),
                "--production-contract", str(d / "contract.json"),
                "--fit", str(d / "fit.json")]
        for nome in ("graph", "source", "widths", "supports", "turns"):
            cmd += [f"--{nome}", str(d / f"{nome}.json")]
        return subprocess.run(cmd + list(extra), cwd=ROOT,
                              capture_output=True, text=True)

    def test_valido_gera_candidata_nao_aprovada(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            self._fixture(d)
            r = self._rodar(d)
            self.assertEqual(r.returncode, 0, r.stderr)
            data = json.loads((d / "out.json").read_text(encoding="utf8"))
            self.assertIs(data["approved"], False)

    def test_hash_divergente_reprova_mesmo_com_python_otimizado(self):
        # assert some com -O: hash de outro grafo gerava a rede rc 0.
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            self._fixture(d, graph_sha="outro-grafo")
            (d / "out.json").write_text("sentinela", encoding="utf8")
            r = self._rodar(d, otimizado=True)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("outro grafo", r.stderr)
            self.assertEqual((d / "out.json").read_text(encoding="utf8"),
                             "sentinela")

    def test_chave_duplicada_na_fonte_reprova_sem_escrever(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            self._fixture(d)
            sha = hashlib.sha256((d / "graph.json").read_bytes()).hexdigest()
            (d / "source.json").write_text(
                '{"ways":[],"bus_routes":[],"stops":[],"restrictions":[],'
                '"source":{"graph_sha256":"errado",'
                f'"graph_sha256":"{sha}"}}}}', encoding="utf8")
            r = self._rodar(d)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("duplicada", r.stderr)
            self.assertFalse((d / "out.json").exists())

    def test_preservacao_fingida_reprova_e_valida_fora_do_repo_passa(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            self._fixture(d, width_sha="A", support_sha="B")
            pres = {"source_before": {"sha256": "A"},
                    "source_after": {"sha256": "B"},
                    "road_widths_changed": 0,
                    "protected_visual_differences": "",
                    "source_reopened": "false"}
            (d / "pres.json").write_text(json.dumps(pres), encoding="utf8")
            r = self._rodar(d, "--preservation-report", str(d / "pres.json"))
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("flags booleanas", r.stderr)
            self.assertFalse((d / "out.json").exists())

            pres.update(road_widths_changed=False,
                        protected_visual_differences=False,
                        source_reopened=True)
            (d / "pres.json").write_text(json.dumps(pres), encoding="utf8")
            r = self._rodar(d, "--preservation-report", str(d / "pres.json"))
            self.assertEqual(r.returncode, 0, r.stderr)
            data = json.loads((d / "out.json").read_text(encoding="utf8"))
            self.assertEqual(data["width_geometry_preserved_report"],
                             "pres.json")
            self.assertIn("preservation_report", data["input_hashes"])


if __name__ == "__main__":
    unittest.main()
