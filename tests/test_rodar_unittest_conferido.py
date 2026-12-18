"""Gate Python conferido: exit 0 mudo/0 testes/todos pulados reprova.

O discover direto nos workflows aprovava suíte inteira pulada
(`OK (skipped=N)`, exit 0) e, no Python 3.11 da CI, discover sem
teste (`Ran 0 tests ... OK`, exit 0) — gate verde sem assert
nenhum (sonda 18/12). A régua é o espelho de vereditoEtapaPython
(run-tests-core.mjs), já fechada na etapa Python do check:all.
"""
from __future__ import annotations

import importlib.util
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
RUNNER = RAIZ / "tools" / "docs" / "rodar_unittest_conferido.py"

spec = importlib.util.spec_from_file_location(
    "rodar_unittest_conferido", RUNNER)
modulo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(modulo)
veredito = modulo.veredito


class TestVeredito(unittest.TestCase):
    def test_sumario_real_aprova(self):
        ok, _ = veredito(0, "Ran 431 tests in 9.1s\n\nOK\n")
        self.assertTrue(ok)
        ok, _ = veredito(
            0, "Ran 10 tests in 0.1s\n\nOK (skipped=2)\n")
        self.assertTrue(ok)
        ok, _ = veredito(
            0, "Ran 1 test in 0.0s\n\nOK (expected failures=1)\n")
        self.assertTrue(ok)

    def test_mudo_e_zero_reprovam(self):
        self.assertFalse(veredito(0, "")[0])
        self.assertFalse(veredito(0, "Ran 0 tests in 0.000s\n\nOK\n")[0])

    def test_todos_pulados_reprovam(self):
        ok, motivo = veredito(
            0, "Ran 3 tests in 0.0s\n\nOK (skipped=3)\n")
        self.assertFalse(ok)
        self.assertIn("pulados", motivo)

    def test_sumario_precoce_nao_esconde_o_real(self):
        saida = ("Ran 5 tests in 0.1s\n\nOK\n"
                 "Ran 0 tests in 0.0s\n\nOK\n")
        self.assertFalse(veredito(0, saida)[0])

    def test_exit_e_sem_ok_reprovam(self):
        self.assertFalse(
            veredito(1, "Ran 5 tests in 0.1s\n\nFAILED\n")[0])
        self.assertFalse(veredito(0, "Ran 5 tests in 0.1s\n")[0])


class TestRunnerReal(unittest.TestCase):
    def _rodar(self, arquivos: dict[str, str]) -> subprocess.CompletedProcess:
        with tempfile.TemporaryDirectory() as tmp:
            for nome, conteudo in arquivos.items():
                Path(tmp, nome).write_text(conteudo, encoding="utf-8")
            return subprocess.run(
                [sys.executable, "-P", str(RUNNER),
                 "-s", tmp, "-p", "test_*.py"],
                capture_output=True, text=True, check=False)

    def test_suite_pulada_reprova_no_processo(self):
        resultado = self._rodar({"test_pulado.py": (
            "import unittest\n"
            "@unittest.skip('x')\n"
            "class T(unittest.TestCase):\n"
            "    def test_a(self): pass\n")})
        self.assertNotEqual(resultado.returncode, 0)
        self.assertIn("pulados", resultado.stderr)

    def test_suite_sa_aprova_no_processo(self):
        resultado = self._rodar({"test_sao.py": (
            "import unittest\n"
            "class T(unittest.TestCase):\n"
            "    def test_a(self): self.assertTrue(True)\n")})
        self.assertEqual(resultado.returncode, 0, resultado.stdout)
        self.assertIn("conferido", resultado.stdout)


if __name__ == "__main__":
    unittest.main()
