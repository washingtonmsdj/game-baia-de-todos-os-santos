"""Contrato do manifesto pip do pipeline geoespacial.

Sonda 18/12: ``tools/requirements-pipeline.txt`` declara "pins
exatos, só diretas" no próprio cabeçalho e a CI o instala de verdade
(job pipeline-geo de validate-python.yml, que dispara quando o
arquivo muda), mas nenhum teste lia o conteúdo — o contrato dos
workflows só conferia o comando ``pip install -r ...``. Afrouxar um
pin (``numpy>=2``), remover um pacote, acrescentar
``--extra-index-url`` de outro índice ou trocar um pin por URL direta
passava verde e o ``pip install`` da CI executava o que viesse de lá:
mesma família do package-lock sem contrato, elo restante no pip.

O contrato é o conjunto declarado de pins exatos: linha real que não
seja ``nome==versão`` (opção do pip, URL direta, marcador de
ambiente, extra, continuação) reprova nomeada, duplicata com
caixa/separador trocado idem, e pacote a mais/a menos ou versão
trocada exige atualizar este contrato no mesmo ciclo, com
justificativa. Hashes seguem fora de propósito (decisão registrada
no cabeçalho do manifesto), não é este gate que os inventa.
"""

import re
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
REQUIREMENTS = RAIZ / "tools" / "requirements-pipeline.txt"

# Pins declarados (nome normalizado -> versão exata). Atualizar pin
# legítimo é atualizar aqui no mesmo ciclo, como no Dependabot.
PINS_DECLARADOS = {
    "numpy": "2.4.6",
    "shapely": "2.2.0",
    "mapbox-earcut": "2.1.0",
    "rasterio": "1.4.4",
    "pillow": "13.0.0",
    "scipy": "1.17.1",
}

_RE_PIN = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)=="
                     r"([0-9][A-Za-z0-9.!+_-]*)$")


def _normalizar(nome):
    return re.sub(r"[-_.]+", "-", nome).lower()


def violacoes_requirements(texto):
    violacoes = []
    vistos = {}
    for numero, bruta in enumerate(texto.splitlines(), start=1):
        linha = bruta.strip()
        if not linha or linha.startswith("#"):
            continue
        # Comentário inline do pip exige espaço antes do #; sem ele o
        # # faz parte do requisito e a forma exata abaixo reprova.
        linha = re.split(r"\s+#", linha, maxsplit=1)[0].rstrip()
        if linha.endswith("\\"):
            violacoes.append(
                f"linha {numero}: continuação com \\ fora do contrato "
                f"({bruta.strip()!r}); pin é uma linha nome==versão"
            )
            continue
        casamento = _RE_PIN.match(linha)
        if not casamento:
            violacoes.append(
                f"linha {numero}: fora do contrato de pin exato: "
                f"{linha!r} (opção do pip, URL direta, marcador ou "
                "pin afrouxado troca o que a CI instala)"
            )
            continue
        nome = _normalizar(casamento.group(1))
        if nome in vistos:
            violacoes.append(
                f"linha {numero}: pacote duplicado {nome!r} "
                f"(já declarado na linha {vistos[nome]})"
            )
            continue
        vistos[nome] = numero
        esperada = PINS_DECLARADOS.get(nome)
        if esperada is None:
            violacoes.append(
                f"linha {numero}: pacote fora do contrato {nome!r} "
                "(dependência nova exige declarar aqui, com motivo)"
            )
        elif casamento.group(2) != esperada:
            violacoes.append(
                f"linha {numero}: {nome}=={casamento.group(2)} difere "
                f"do pin declarado {esperada} (atualizar o contrato "
                "no mesmo ciclo)"
            )
    for nome, versao in sorted(PINS_DECLARADOS.items()):
        if nome not in vistos:
            violacoes.append(
                f"pin declarado ausente: {nome}=={versao} "
                "(pacote removido do manifesto)"
            )
    return violacoes


class TestRequirementsPipelineSeguranca(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.texto = REQUIREMENTS.read_text(encoding="utf-8")

    def test_manifesto_real_cumpre_o_contrato(self):
        self.assertEqual(violacoes_requirements(self.texto), [])

    def test_afrouxamento_e_troca_de_fonte_reprovam(self):
        mutacoes = {
            "pin afrouxado": self.texto.replace(
                "numpy==2.4.6", "numpy>=2"),
            "pin compatível": self.texto.replace(
                "numpy==2.4.6", "numpy~=2.4"),
            "sem pin": self.texto.replace("numpy==2.4.6", "numpy"),
            "versão trocada": self.texto.replace(
                "numpy==2.4.6", "numpy==2.4.5"),
            "índice extra": "--extra-index-url "
                            "https://exemplo.invalid/simple\n" + self.texto,
            "índice trocado": "--index-url "
                              "https://exemplo.invalid/simple\n" + self.texto,
            "outro arquivo": "-r outro-requirements.txt\n" + self.texto,
            "url direta": self.texto.replace(
                "shapely==2.2.0",
                "shapely @ https://exemplo.invalid/shapely.whl"),
            "editável vcs": self.texto.replace(
                "shapely==2.2.0",
                "-e git+https://exemplo.invalid/shapely.git#egg=shapely"),
            "marcador de ambiente": self.texto.replace(
                "scipy==1.17.1",
                'scipy==1.17.1; python_version < "3.12"'),
            "extra": self.texto.replace(
                "numpy==2.4.6", "numpy[extra]==2.4.6"),
            "continuação com hash": self.texto.replace(
                "numpy==2.4.6",
                "numpy==2.4.6 \\\n    --hash=sha256:abc"),
            "pacote removido": self.texto.replace("scipy==1.17.1\n", ""),
            "pacote novo": self.texto + "requests==2.32.0\n",
            "duplicado com caixa trocada": self.texto + "NumPy==2.4.6\n",
            "duplicado com separador trocado":
                self.texto + "mapbox_earcut==2.1.0\n",
        }
        for nome, mutado in mutacoes.items():
            with self.subTest(mutacao=nome):
                self.assertNotEqual(mutado, self.texto)
                self.assertTrue(
                    violacoes_requirements(mutado),
                    f"{nome} passou verde sem reprovar",
                )

    def test_comentario_e_branco_nao_inventam_violacao(self):
        texto = "# comentário\n\n" + self.texto.replace(
            "numpy==2.4.6", "numpy==2.4.6  # pin exato")
        self.assertEqual(violacoes_requirements(texto), [])


if __name__ == "__main__":
    unittest.main()
