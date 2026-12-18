import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "docs"))
from check_tamanho_repo import ALLOWLIST, TETO_BYTES, avaliar, eh_ponteiro_lfs, main  # noqa: E402


class TestCheckTamanhoRepo(unittest.TestCase):
    def test_arquivo_novo_grande_fora_do_lfs_reprova(self):
        v = avaliar([("docs/reports/novo.json", TETO_BYTES + 1, False)])
        self.assertEqual(len(v), 1)
        self.assertIn("docs/reports/novo.json", v[0])

    def test_ponteiro_lfs_e_allowlist_passam(self):
        arquivos = [("blender/cena.blend", TETO_BYTES + 1, True)]
        arquivos += [(nome, TETO_BYTES + 1, False) for nome in ALLOWLIST]
        self.assertEqual(avaliar(arquivos), [])

    def test_cabecalho_lfs_em_arquivo_grande_nao_e_ponteiro(self):
        # Disfarce: cabeçalho do LFS + peso não pode furar o gate.
        with tempfile.TemporaryDirectory() as tmp:
            falso = Path(tmp) / "grande.bin"
            falso.write_bytes(
                b"version https://git-lfs.github.com/spec/v1\n" + b"x" * 4096)
            self.assertFalse(eh_ponteiro_lfs(falso))

    def test_ponteiro_lfs_valido_e_malformado(self):
        with tempfile.TemporaryDirectory() as tmp:
            valido = Path(tmp) / "cena.blend"
            valido.write_text(
                "version https://git-lfs.github.com/spec/v1\n"
                f"oid sha256:{'a' * 64}\nsize 123456\n", encoding="utf-8")
            self.assertTrue(eh_ponteiro_lfs(valido))
            malformado = Path(tmp) / "quebrado.blend"
            malformado.write_text(
                "version https://git-lfs.github.com/spec/v1\nsize 10\n",
                encoding="utf-8")
            with self.assertRaises(ValueError):
                eh_ponteiro_lfs(malformado)

    def test_allowlist_obsoleta_reprova_no_inventario_completo(self):
        # Isenção sem arquivo grande correspondente não pode ficar viva:
        # arquivo novo grande no mesmo caminho herdaria o passe.
        vigentes = [(nome, TETO_BYTES + 1, False) for nome in ALLOWLIST]
        self.assertEqual(avaliar(vigentes, inventario_completo=True), [])
        for mutacao in (
            vigentes[1:],  # apagado
            [(vigentes[0][0], TETO_BYTES, False)] + vigentes[1:],  # encolheu
            [(vigentes[0][0], TETO_BYTES + 1, True)] + vigentes[1:],  # virou LFS
        ):
            v = avaliar(mutacao, inventario_completo=True)
            self.assertEqual(len(v), 1)
            self.assertIn("obsoleta", v[0])
        # Lista parcial (sem o inventário) não inventa obsolescência.
        self.assertEqual(avaliar([]), [])

    def test_no_teto_passa(self):
        self.assertEqual(avaliar([("a.json", TETO_BYTES, False)]), [])

    @unittest.skipUnless(shutil.which("git"), "git ausente")
    def test_gate_mede_indice_e_worktree_rastreado(self):
        # ls-files lista o índice, mas o gate media só o disco: blob
        # grande staged com worktree encolhido/apagado sem stage
        # passava verde (sonda 18/12). Vale o maior dos dois; ponteiro
        # LFS no índice isenta o asset materializado no worktree.
        def grande(caminho):
            caminho.parent.mkdir(parents=True, exist_ok=True)
            with open(caminho, "wb") as fh:
                fh.truncate(TETO_BYTES + 1)

        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            subprocess.run(["git", "init", "-q"], cwd=raiz, check=True)
            for nome in ALLOWLIST:  # allowlist vigente, sem obsolescência
                grande(raiz / nome)
            novo = raiz / "novo-grande.bin"
            grande(novo)
            subprocess.run(["git", "add", "-A"], cwd=raiz, check=True)
            self.assertEqual(main(raiz), 1)  # grande staged reprova
            novo.write_bytes(b"pequeno")  # encolhe só no worktree
            self.assertEqual(main(raiz), 1)
            novo.unlink()  # apaga só no worktree
            self.assertEqual(main(raiz), 1)
            subprocess.run(["git", "rm", "-q", "--cached", "novo-grande.bin"],
                           cwd=raiz, check=True)
            grande(novo)  # grande não rastreado não é versionado
            self.assertEqual(main(raiz), 0)
            # Modificação grande sem stage sobre arquivo rastreado
            # pequeno é o próximo commit: reprova.
            rastreado = raiz / "rastreado.bin"
            rastreado.write_bytes(b"pequeno")
            subprocess.run(["git", "add", "rastreado.bin"], cwd=raiz, check=True)
            grande(rastreado)
            self.assertEqual(main(raiz), 1)
            # Ponteiro LFS staged + asset materializado em disco passa.
            rastreado.write_text(
                "version https://git-lfs.github.com/spec/v1\n"
                f"oid sha256:{'b' * 64}\nsize {TETO_BYTES + 1}\n",
                encoding="utf-8")
            subprocess.run(["git", "add", "rastreado.bin"], cwd=raiz, check=True)
            grande(rastreado)
            self.assertEqual(main(raiz), 0)
            # Ponteiro malformado só no worktree sobre ponteiro válido
            # staged é o próximo commit: a isenção do índice não cobre
            # o disco (sonda 18/12: saía 0; o controle com arquivo
            # comum staged já reprovava).
            rastreado.write_text(
                "version https://git-lfs.github.com/spec/v1\nsize 10\n",
                encoding="utf-8")
            self.assertEqual(main(raiz), 1)
            grande(rastreado)  # materializado de novo: volta a passar
            self.assertEqual(main(raiz), 0)


if __name__ == "__main__":
    unittest.main()
