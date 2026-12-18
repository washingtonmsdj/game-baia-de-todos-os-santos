"""Contrato do Dependabot: monitoramento não desliga em silêncio.

Sonda 18/12: `.github/dependabot.yml` já disparava a CI de Python
(está nos `paths:` de validate-python.yml), mas nenhum teste lia o
conteúdo. `open-pull-requests-limit: 0`, remover o ecossistema npm,
`ignore: dependency-name: "*"` ou trocar o diretório passavam verdes
— o monitoramento de vulnerabilidade/atualização sumia sem reprovar
nada, mesma família do gate desligado já fechada nos workflows.

Sem PyYAML na CI (roda sem pip): o contrato é o corpo declarado,
linha real por linha real (comentário e linha em branco fora).
Qualquer linha a mais, a menos ou trocada reprova nomeada; mudança
legítima atualiza este contrato no mesmo ciclo, com justificativa.

Sonda seguinte: o corpo declarado podia estar atrás de symlink —
`.github/dependabot.yml` como link (modo 120000) para um arquivo
com as linhas declaradas passava verde, porque o teste lê através
do link no checkout. Quem lê a config é o servidor do GitHub, e o
blob de um symlink é o caminho alvo, não o YAML: o monitoramento
sumia com o contrato verde. Idem o irmão `.github/dependabot.yaml`
(nome alternativo que o GitHub também aceita): presente ao lado do
`.yml` declarado, a config efetiva deixa de ser a conferida — e
mudar só ele nem disparava esta CI. Arquivo regular único, sem
irmão, e gatilho para os dois nomes são o contrato.

Sonda seguinte: o link podia estar no diretório-pai — `.github/`
como symlink para uma pasta com o corpo declarado passava verde
nos dois contratos (conteúdo e arquivo), porque a leitura atravessa
o link e o arquivo em si é regular. A árvore do Git guarda `.github`
como link (modo 120000), não a pasta: o servidor não encontra
`dependabot.yml` nenhum dentro dele. Componente-pai symlink reprova
igual, como já valia nos workflows e nos arquivos de controle do Git.
"""

import os
import tempfile
import unittest
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
DEPENDABOT = RAIZ / ".github" / "dependabot.yml"

# Corpo declarado: actions na raiz + npm no lab, semanal, PR agrupado.
# pip fica fora de propósito (manifesto fora do padrão; ver comentário
# no próprio dependabot.yml) — incluí-lo exige decisão, não silêncio.
LINHAS_DECLARADAS = [
    "version: 2",
    "updates:",
    '  - package-ecosystem: "github-actions"',
    '    directory: "/"',
    "    schedule:",
    '      interval: "weekly"',
    "    groups:",
    "      actions:",
    '        patterns: ["*"]',
    '  - package-ecosystem: "npm"',
    '    directory: "/prototypes/threejs-water-lab"',
    "    schedule:",
    '      interval: "weekly"',
    "    groups:",
    "      npm:",
    '        patterns: ["*"]',
]


def linhas_reais(texto):
    return [
        linha.rstrip()
        for linha in texto.splitlines()
        if linha.strip() and not linha.lstrip().startswith("#")
    ]


def violacoes_dependabot(texto):
    reais = linhas_reais(texto)
    if reais == LINHAS_DECLARADAS:
        return []
    violacoes = []
    faltando = Counter(LINHAS_DECLARADAS) - Counter(reais)
    sobrando = Counter(reais) - Counter(LINHAS_DECLARADAS)
    for linha, vezes in sorted(faltando.items()):
        violacoes.append(
            f"linha declarada ausente ({vezes}x): {linha.strip()!r} "
            "(ecossistema/diretório/agenda removido ou trocado)"
        )
    for linha, vezes in sorted(sobrando.items()):
        violacoes.append(
            f"linha fora do contrato ({vezes}x): {linha.strip()!r} "
            "(desligamento/estreitamento exige atualizar o contrato)"
        )
    if not violacoes:
        violacoes.append("linhas declaradas fora de ordem/indentação")
    return violacoes


def violacoes_arquivo_dependabot(raiz):
    """A config conferida tem de ser o arquivo que o GitHub lê.

    Symlink (inclusive quebrado) reprova: no checkout o teste leria
    através do link e aprovaria o corpo declarado, mas o blob que o
    servidor lê é o caminho alvo. O irmão dependabot.yaml presente
    (arquivo, link ou quebrado) idem: nome alternativo aceito pelo
    GitHub ao lado do declarado torna a config efetiva ambígua.
    Diretório-pai `.github/` symlink idem: a árvore do Git guarda o
    link, não a pasta, e o servidor não encontra a config dentro dele.
    """
    violacoes = []
    pasta = Path(raiz) / ".github"
    if pasta.is_symlink():
        violacoes.append(
            ".github/ é symlink (a árvore do Git guarda o link, "
            "não a pasta com o dependabot.yml dentro dela)"
        )
    declarado = pasta / "dependabot.yml"
    if declarado.is_symlink() or not declarado.is_file():
        violacoes.append(
            ".github/dependabot.yml não é arquivo regular "
            "(symlink/ausente: o GitHub lê o blob, não o alvo do link)"
        )
    irmao = pasta / "dependabot.yaml"
    if irmao.is_symlink() or os.path.lexists(irmao):
        violacoes.append(
            ".github/dependabot.yaml presente ao lado do .yml "
            "declarado (config efetiva ambígua fora do contrato)"
        )
    return violacoes


class TestDependabotSeguranca(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.texto = DEPENDABOT.read_text(encoding="utf-8")

    def test_dependabot_real_cumpre_contrato(self):
        self.assertEqual(violacoes_dependabot(self.texto), [])
        self.assertEqual(violacoes_arquivo_dependabot(RAIZ), [])
        # Os dois nomes disparam esta CI (push e pull_request):
        # adicionar só o irmão .yaml tem de cair no contrato acima,
        # não passar sem CI nenhuma.
        workflow = (
            RAIZ / ".github" / "workflows" / "validate-python.yml"
        ).read_text(encoding="utf-8")
        for nome in ("dependabot.yml", "dependabot.yaml"):
            self.assertEqual(
                workflow.count(f'- ".github/{nome}"'), 2, nome)

    def test_symlink_e_irmao_yaml_reprovam(self):
        # Regressão da sonda: corpo declarado atrás de symlink
        # aprovava lendo através do link; o blob (caminho alvo) é
        # o que o servidor do GitHub lê. Irmão .yaml idem.
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            (raiz / ".github").mkdir()
            (raiz / "real.yml").write_text(self.texto, encoding="utf-8")
            declarado = raiz / ".github" / "dependabot.yml"
            declarado.write_text(self.texto, encoding="utf-8")
            self.assertEqual(violacoes_arquivo_dependabot(raiz), [])
            (raiz / ".github" / "dependabot.yaml").write_text(
                self.texto, encoding="utf-8")
            self.assertTrue(violacoes_arquivo_dependabot(raiz))
            (raiz / ".github" / "dependabot.yaml").unlink()
            declarado.unlink()
            try:
                declarado.symlink_to(raiz / "real.yml")
            except OSError:
                self.skipTest("sem permissão para criar symlink")
            # Lendo através do link o corpo é o declarado...
            self.assertEqual(
                violacoes_dependabot(declarado.read_text(encoding="utf-8")),
                [],
            )
            # ...mas o arquivo em si reprova nomeado.
            self.assertTrue(violacoes_arquivo_dependabot(raiz))
        # Regressão da sonda seguinte: link no diretório-pai —
        # .github/ symlink p/ pasta com o corpo declarado lia
        # verde através do link (arquivo regular lá dentro), mas
        # a árvore do Git guarda o link, não a pasta.
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            real = raiz / "real-github"
            real.mkdir()
            (real / "dependabot.yml").write_text(
                self.texto, encoding="utf-8")
            try:
                (raiz / ".github").symlink_to(
                    real, target_is_directory=True)
            except OSError:
                self.skipTest("sem permissão para criar symlink")
            self.assertEqual(
                violacoes_dependabot(
                    (raiz / ".github" / "dependabot.yml")
                    .read_text(encoding="utf-8")),
                [],
            )
            self.assertTrue(violacoes_arquivo_dependabot(raiz))

    def test_desligar_monitoramento_reprova(self):
        afrouxamentos = {
            "limite zero de PRs": self.texto.replace(
                'interval: "weekly"',
                'interval: "weekly"\n    open-pull-requests-limit: 0',
                1,
            ),
            "sem ecossistema npm": self.texto[
                : self.texto.index('  - package-ecosystem: "npm"')
            ],
            "ignore de tudo": self.texto
            + '    ignore:\n      - dependency-name: "*"\n',
            "diretorio npm errado": self.texto.replace(
                'directory: "/prototypes/threejs-water-lab"',
                'directory: "/prototypes"',
                1,
            ),
            "agenda mensal": self.texto.replace(
                'interval: "weekly"', 'interval: "monthly"', 1
            ),
            "grupo estreitado": self.texto.replace(
                'patterns: ["*"]', 'patterns: ["three"]', 1
            ),
            "allow so patch": self.texto.replace(
                "    groups:\n      actions:",
                "    allow:\n"
                '      - dependency-type: "direct"\n'
                '        update-types: ["version-update:semver-patch"]\n'
                "    groups:\n      actions:",
                1,
            ),
            "ecossistema duplicado": self.texto
            + '  - package-ecosystem: "npm"\n'
              '    directory: "/prototypes/threejs-water-lab"\n'
              "    schedule:\n"
              '      interval: "weekly"\n'
              "    open-pull-requests-limit: 0\n",
            "so comentario": "# version: 2\n# updates: []\n",
        }
        for nome, mutado in afrouxamentos.items():
            with self.subTest(nome):
                self.assertNotEqual(mutado, self.texto)
                self.assertTrue(
                    violacoes_dependabot(mutado),
                    f"{nome} passou no contrato",
                )


if __name__ == "__main__":
    unittest.main()
