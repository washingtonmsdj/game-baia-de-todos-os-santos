"""Contrato dos arquivos de controle do Git (segredo/LFS).

`.gitignore`, `prototypes/threejs-water-lab/.gitignore` e
`.gitattributes` estão nos `paths:` da CI de Python, mas nenhum teste
lia o conteúdo: apagar `.env`/`*.pem` do ignore, acrescentar
`!.env.production` ou fechar o `.gitattributes` com
`* -filter -diff -merge text` passava verde — segredo virava
versionável e `.blend`/`.glb`/`.bin` saíam do LFS para o Git comum
(sonda 18/12, conferida com `git check-ignore`/`check-attr`).
Mudar estes arquivos exige atualizar este contrato no mesmo ciclo.
"""

import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
GITIGNORE = RAIZ / ".gitignore"
GITIGNORE_LAB = RAIZ / "prototypes" / "threejs-water-lab" / ".gitignore"
GITATTRIBUTES = RAIZ / ".gitattributes"

# Padrões de segredo declarados na seção nº 16 do .gitignore raiz.
# Forma exata importa: `/.env` só cobre a raiz, `# .env` é comentário
# e ` .env` (espaço à esquerda) é padrão literal que não casa nada.
PADROES_SEGREDO = (
    ".env",
    ".env.*",
    "*.pem",
    "*.key",
    "*.p12",
    "*.pfx",
    "*.kdbx",
    "id_rsa*",
    "id_ed25519*",
    "id_ecdsa*",
    "credentials*",
    "*secret*",
    ".envrc",
    ".netrc",
    ".npmrc",
)

# Negação é o único jeito de des-ignorar: as vigentes são as do
# Blender versionado e o exemplo sem segredo. Qualquer outra
# (ex.: `!.env.production`, `!chave.pem`) reprova nomeada.
NEGACOES_VIGENTES = {
    "!blender/",
    "!blender/*.blend",
    "!blender/**/",
    "!blender/**/*.blend",
    "!automation/blender/ordax_car_realistic_v14_reference_cleanup.blend",
    "!.env.example",
}

# Um binário pesado por linha, tudo em LFS. Linha a mais pode
# desligar o filtro (`* -filter`, padrão repetido com `-text`
# removido, macro `[attr]`): o conjunto exato é o contrato.
LINHAS_LFS = {
    "blender/*.blend filter=lfs diff=lfs merge=lfs -text",
    "blender/**/*.blend filter=lfs diff=lfs merge=lfs -text",
    "prototypes/threejs-water-lab/public/assets/**/*.glb "
    "filter=lfs diff=lfs merge=lfs -text",
    "automation/blender/assets/*.glb filter=lfs diff=lfs merge=lfs -text",
    "automation/blender/ordax_car_realistic_v14_reference_cleanup.blend "
    "filter=lfs diff=lfs merge=lfs -text",
    "prototypes/threejs-water-lab/public/data/authored-streets/network/*.bin "
    "filter=lfs diff=lfs merge=lfs -text",
}


def _linhas_reais(texto):
    """Linhas que o Git executa: sem branco nem comentário.

    Espaço à direita o Git ignora; à esquerda é literal do padrão,
    então não aparar à esquerda — ` .env` não pode fingir `.env`.
    """
    linhas = []
    for bruta in texto.splitlines():
        linha = bruta.rstrip()
        if linha and not linha.startswith("#"):
            linhas.append(linha)
    return linhas


def violacoes_gitignore(texto, *, negacoes_vigentes):
    linhas = _linhas_reais(texto)
    violacoes = []
    for padrao in PADROES_SEGREDO:
        if padrao not in linhas:
            violacoes.append(f"padrão de segredo ausente do .gitignore: {padrao}")
    for linha in linhas:
        if linha.startswith("!") and linha not in negacoes_vigentes:
            violacoes.append(f"negação fora do contrato no .gitignore: {linha}")
    return violacoes


def violacoes_gitignore_lab(texto):
    # O lab não declara padrão de segredo próprio (vale o da raiz,
    # que cobre qualquer profundidade), mas uma negação aqui
    # des-ignora dentro do lab: nenhuma é vigente.
    return [
        f"negação fora do contrato no .gitignore do lab: {linha}"
        for linha in _linhas_reais(texto)
        if linha.startswith("!")
    ]


def violacoes_gitattributes(texto):
    linhas = _linhas_reais(texto)
    violacoes = []
    for linha in sorted(LINHAS_LFS - set(linhas)):
        violacoes.append(f"linha LFS ausente do .gitattributes: {linha}")
    for linha in linhas:
        if linha not in LINHAS_LFS:
            violacoes.append(f"linha fora do contrato no .gitattributes: {linha}")
    if len(linhas) != len(set(linhas)):
        violacoes.append("linha duplicada no .gitattributes")
    return violacoes


class TestGitControleSeguranca(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.gitignore = GITIGNORE.read_text(encoding="utf-8")
        cls.gitignore_lab = GITIGNORE_LAB.read_text(encoding="utf-8")
        cls.gitattributes = GITATTRIBUTES.read_text(encoding="utf-8")

    def test_arquivos_reais_cumprem_contrato(self):
        self.assertEqual(
            violacoes_gitignore(
                self.gitignore, negacoes_vigentes=NEGACOES_VIGENTES
            ),
            [],
        )
        self.assertEqual(violacoes_gitignore_lab(self.gitignore_lab), [])
        self.assertEqual(violacoes_gitattributes(self.gitattributes), [])

    def test_afrouxar_ignore_de_segredo_reprova(self):
        afrouxamentos = {
            "sem .env": self.gitignore.replace("\n.env\n", "\n", 1),
            "sem *.pem": self.gitignore.replace("\n*.pem\n", "\n", 1),
            ".env comentado": self.gitignore.replace("\n.env\n", "\n# .env\n", 1),
            ".env só na raiz": self.gitignore.replace("\n.env\n", "\n/.env\n", 1),
            ".env com espaço": self.gitignore.replace("\n.env\n", "\n .env\n", 1),
            "negação do .env.production": self.gitignore + "\n!.env.production\n",
            "negação de chave": self.gitignore + "\n!chave.pem\n",
            "negação genérica": self.gitignore + "\n!*/\n",
        }
        for nome, mutado in afrouxamentos.items():
            with self.subTest(nome):
                self.assertNotEqual(mutado, self.gitignore)
                self.assertTrue(
                    violacoes_gitignore(
                        mutado, negacoes_vigentes=NEGACOES_VIGENTES
                    ),
                    f"{nome} passou no gate",
                )
        # Padrão novo de ignore (sem negação) não inventa violação.
        self.assertEqual(
            violacoes_gitignore(
                self.gitignore + "\n*.token\n",
                negacoes_vigentes=NEGACOES_VIGENTES,
            ),
            [],
        )

    def test_negacao_no_lab_reprova(self):
        for mutado in (
            self.gitignore_lab + "\n!.env\n",
            self.gitignore_lab + "\n!public/.env.production\n",
        ):
            self.assertTrue(violacoes_gitignore_lab(mutado))

    def test_desligar_lfs_reprova(self):
        afrouxamentos = {
            "filtro desligado p/ tudo": (
                self.gitattributes + "\n* -filter -diff -merge text\n"
            ),
            "blend fora do LFS": self.gitattributes.replace(
                "blender/*.blend filter=lfs diff=lfs merge=lfs -text\n", "", 1
            ),
            "blend como texto": self.gitattributes.replace(
                "blender/*.blend filter=lfs diff=lfs merge=lfs -text",
                "blender/*.blend text",
                1,
            ),
            "macro de atributo": self.gitattributes + "\n[attr]semlfs -filter\n",
            "linha duplicada": (
                self.gitattributes
                + "\nblender/*.blend filter=lfs diff=lfs merge=lfs -text\n"
            ),
        }
        for nome, mutado in afrouxamentos.items():
            with self.subTest(nome):
                self.assertNotEqual(mutado, self.gitattributes)
                self.assertTrue(
                    violacoes_gitattributes(mutado),
                    f"{nome} passou no gate",
                )


if __name__ == "__main__":
    unittest.main()
