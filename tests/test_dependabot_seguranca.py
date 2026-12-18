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
"""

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


class TestDependabotSeguranca(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.texto = DEPENDABOT.read_text(encoding="utf-8")

    def test_dependabot_real_cumpre_contrato(self):
        self.assertEqual(violacoes_dependabot(self.texto), [])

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
