import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "docs"))
from check_json_versionados import avaliar, coletar, main  # noqa: E402


def _repo(tmp: str) -> Path:
    root = Path(tmp)
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    return root


def _gravar(root: Path, rel: str, texto: str) -> None:
    caminho = root / rel
    caminho.parent.mkdir(parents=True, exist_ok=True)
    caminho.write_text(texto, encoding="utf-8")


class TestCheckJsonVersionados(unittest.TestCase):
    def test_cobre_fora_das_pastas_antigas_e_reprova_estrito(self):
        # Sonda 18/12: o passo dizia "todos" mas só varria world/,
        # schemas/, docs/references/ e public/data/ — duplicada em
        # docs/reports/ e NaN em public/world/ passavam verdes.
        with tempfile.TemporaryDirectory() as tmp:
            root = _repo(tmp)
            _gravar(root, "docs/reports/blender/ok.json", '{"a": 1}\n')
            _gravar(root, "docs/reports/blender/dup.json",
                    '{"approved": false, "approved": true}\n')
            _gravar(root, "prototypes/lab/public/world/nan.json",
                    '{"x": NaN}\n')
            _gravar(root, "fixtures/overflow.json", '{"x": 1e999}\n')
            subprocess.run(["git", "-C", str(root), "add", "-A"], check=True)
            erros, conferidos, ponteiros = avaliar(root, coletar(root))
            self.assertEqual(conferidos, 1)
            self.assertEqual(ponteiros, 0)
            self.assertEqual(len(erros), 3)
            self.assertTrue(any("dup.json" in e for e in erros))
            self.assertTrue(any("nan.json" in e for e in erros))
            self.assertTrue(any("overflow.json" in e for e in erros))
            self.assertEqual(main(["--root", str(root)]), 1)

    def test_valido_ponteiro_lfs_ignorado_e_novo_sem_stage(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = _repo(tmp)
            _gravar(root, ".gitignore", "gerado/\n")
            _gravar(root, "gerado/quebrado.json", "{quebrado\n")
            _gravar(root, "ok.json", '{"a": [1, 2]}\n')
            _gravar(
                root, "pesado.json",
                "version https://git-lfs.github.com/spec/v1\n"
                f"oid sha256:{'a' * 64}\nsize 123\n")
            subprocess.run(["git", "-C", str(root), "add", "-A"], check=True)
            # Novo ainda não staged também é candidato a versionar.
            _gravar(root, "novo.json", '{"b": true}\n')
            erros, conferidos, ponteiros = avaliar(root, coletar(root))
            self.assertEqual(erros, [])
            self.assertEqual((conferidos, ponteiros), (2, 1))
            self.assertEqual(main(["--root", str(root)]), 0)

    def test_extensao_maiuscula_nao_escapa_do_gate(self):
        # Sonda 18/12: pathspec *.json do git é case-sensitive no
        # Linux — DADOS.JSON duplicado e mix.Json com NaN nem
        # entravam no inventário e o gate saía OK.
        with tempfile.TemporaryDirectory() as tmp:
            root = _repo(tmp)
            _gravar(root, "ok.json", '{"a": 1}\n')
            _gravar(root, "DADOS.JSON",
                    '{"approved": false, "approved": true}\n')
            _gravar(root, "mix.Json", '{"x": NaN}\n')
            _gravar(root, "nao-json.json.bak", '{quebrado\n')
            subprocess.run(["git", "-C", str(root), "add", "-A"], check=True)
            self.assertEqual(
                coletar(root), ["DADOS.JSON", "mix.Json", "ok.json"])
            erros, conferidos, _ = avaliar(root, coletar(root))
            self.assertEqual(conferidos, 1)
            self.assertEqual(len(erros), 2)
            self.assertEqual(main(["--root", str(root)]), 1)

    def test_ponteiro_malformado_e_inventario_vazio_reprovam(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = _repo(tmp)
            _gravar(root, "x.json",
                    "version https://git-lfs.github.com/spec/v1\n"
                    "oid sha256:curto\nsize 1\n")
            subprocess.run(["git", "-C", str(root), "add", "-A"], check=True)
            erros, conferidos, _ = avaliar(root, coletar(root))
            self.assertEqual(conferidos, 0)
            self.assertEqual(len(erros), 1)
            self.assertIn("x.json", erros[0])
        with tempfile.TemporaryDirectory() as tmp:
            root = _repo(tmp)
            self.assertEqual(main(["--root", str(root)]), 1)


if __name__ == "__main__":
    unittest.main()
