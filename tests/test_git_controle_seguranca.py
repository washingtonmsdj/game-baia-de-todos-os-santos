"""Contrato dos arquivos de controle do Git (segredo/LFS).

`.gitignore`, `prototypes/threejs-water-lab/.gitignore` e
`.gitattributes` estão nos `paths:` da CI de Python, mas nenhum teste
lia o conteúdo: apagar `.env`/`*.pem` do ignore, acrescentar
`!.env.production` ou fechar o `.gitattributes` com
`* -filter -diff -merge text` passava verde — segredo virava
versionável e `.blend`/`.glb`/`.bin` saíam do LFS para o Git comum
(sonda 18/12, conferida com `git check-ignore`/`check-attr`).
Mudar estes arquivos exige atualizar este contrato no mesmo ciclo.

Sonda seguinte (18/12): o contrato só lia os três arquivos
declarados — um `.gitignore` aninhado novo (ex.: `sub/.gitignore`
com `!.env`) des-ignora o segredo na subárvore e um
`.gitattributes` aninhado (`*.glb -filter -text`) desliga o LFS
nela, sem disparar a CI (fora dos `paths:`) nem reprovar teste
nenhum. Arquivo de controle fora dos declarados reprova nomeado;
criar um legítimo exige declará-lo aqui e nos `paths:` no mesmo
ciclo.

Sonda seguinte (18/12): os declarados atrás de symlink passavam —
o teste lê através do link e aprova o corpo declarado, mas o Git
não segue symlink em `.gitignore`/`.gitattributes` (conferido com
`git check-ignore`/`check-attr`: `.env` não ignorado, `filter`
unspecified). Declarado tem de ser arquivo regular, sem componente
symlink no caminho (diretório-pai linkado idem: a árvore do Git
guarda o link, não o arquivo dentro dele).
"""

import os
import tempfile
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
GITIGNORE = RAIZ / ".gitignore"
GITIGNORE_LAB = RAIZ / "prototypes" / "threejs-water-lab" / ".gitignore"
GITATTRIBUTES = RAIZ / ".gitattributes"

# Únicos arquivos de controle do Git declarados (caminho relativo).
ARQUIVOS_CONTROLE_DECLARADOS = {
    ".gitignore",
    "prototypes/threejs-water-lab/.gitignore",
    ".gitattributes",
}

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


def violacoes_arquivos_controle_extras(raiz):
    """`.gitignore`/`.gitattributes` fora dos declarados reprova.

    O Git aplica o arquivo aninhado sobre a subárvore dele com
    precedência sobre o da raiz: negação/`-filter` lá dentro
    desfaz o contrato sem tocar nos arquivos declarados.
    `node_modules`/`.git` ficam fora (não são versionados).
    """
    violacoes = []
    for diretorio, subdiretorios, arquivos in os.walk(raiz):
        subdiretorios[:] = [
            nome for nome in subdiretorios
            if nome not in (".git", "node_modules")
        ]
        for nome in arquivos:
            if nome not in (".gitignore", ".gitattributes"):
                continue
            relativo = (
                Path(diretorio, nome).relative_to(raiz).as_posix()
            )
            if relativo not in ARQUIVOS_CONTROLE_DECLARADOS:
                violacoes.append(
                    f"arquivo de controle fora do contrato: {relativo} "
                    "(aninhado des-ignora segredo/desliga LFS na "
                    "subárvore; declarar aqui e nos paths: da CI)"
                )
    return sorted(violacoes)


def violacoes_arquivos_controle_declarados(raiz):
    """Declarado atrás de symlink reprova: o Git não o lê.

    O teste leria através do link e aprovaria o corpo declarado,
    mas `git check-ignore`/`check-attr` ignoram `.gitignore`/
    `.gitattributes` linkados — segredo versionável e LFS desligado
    com o contrato verde. Componente-pai symlink idem (a árvore
    guarda o link, não o arquivo dentro dele). Ausente/não-regular
    também reprova nomeado, em vez de estourar na leitura do corpo.
    """
    violacoes = []
    for relativo in sorted(ARQUIVOS_CONTROLE_DECLARADOS):
        atual = Path(raiz)
        percorrido = []
        problema = None
        for parte in Path(relativo).parts:
            atual = atual / parte
            percorrido.append(parte)
            if atual.is_symlink():
                problema = (
                    f"componente symlink: {'/'.join(percorrido)}"
                )
                break
        if problema is None and not atual.is_file():
            problema = "ausente ou não é arquivo regular"
        if problema is not None:
            violacoes.append(
                f"arquivo de controle declarado ilegível p/ o Git: "
                f"{relativo} ({problema}; o Git não segue symlink "
                "em .gitignore/.gitattributes)"
            )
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
        self.assertEqual(violacoes_arquivos_controle_extras(RAIZ), [])
        self.assertEqual(
            violacoes_arquivos_controle_declarados(RAIZ), [])

    def test_arquivo_controle_aninhado_reprova(self):
        # Regressão da sonda: aninhado novo passava verde e o Git
        # des-ignorava `sub/.env` / desligava o LFS de `sub/*.glb`.
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            for relativo in ARQUIVOS_CONTROLE_DECLARADOS:
                caminho = raiz / relativo
                caminho.parent.mkdir(parents=True, exist_ok=True)
                caminho.write_text("", encoding="utf-8")
            self.assertEqual(violacoes_arquivos_controle_extras(raiz), [])
            (raiz / "sub").mkdir()
            (raiz / "sub" / ".gitignore").write_text(
                "!.env\n", encoding="utf-8")
            (raiz / "sub" / ".gitattributes").write_text(
                "*.glb -filter -text\n", encoding="utf-8")
            # node_modules não é versionado: fora da régua.
            pacote = raiz / "node_modules" / "pacote"
            pacote.mkdir(parents=True)
            (pacote / ".gitignore").write_text("!.env\n", encoding="utf-8")
            violacoes = violacoes_arquivos_controle_extras(raiz)
            self.assertEqual(len(violacoes), 2, violacoes)
            self.assertTrue(any("sub/.gitignore" in v for v in violacoes))
            self.assertTrue(
                any("sub/.gitattributes" in v for v in violacoes))

    def test_declarado_atras_de_symlink_reprova(self):
        # Regressão da sonda: corpo declarado atrás de symlink
        # aprovava lendo através do link, mas o Git não segue o
        # link — `.env` versionável e LFS desligado, gate verde.
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            for relativo in ARQUIVOS_CONTROLE_DECLARADOS:
                caminho = raiz / relativo
                caminho.parent.mkdir(parents=True, exist_ok=True)
                caminho.write_text("", encoding="utf-8")
            self.assertEqual(
                violacoes_arquivos_controle_declarados(raiz), [])
            (raiz / "real-ignore").write_text(
                self.gitignore, encoding="utf-8")
            (raiz / ".gitignore").unlink()
            try:
                (raiz / ".gitignore").symlink_to(raiz / "real-ignore")
            except OSError:
                self.skipTest("sem permissão para criar symlink")
            # Lendo através do link o corpo é o declarado...
            self.assertEqual(
                violacoes_gitignore(
                    (raiz / ".gitignore").read_text(encoding="utf-8"),
                    negacoes_vigentes=NEGACOES_VIGENTES,
                ),
                [],
            )
            # ...mas o arquivo em si reprova nomeado.
            violacoes = violacoes_arquivos_controle_declarados(raiz)
            self.assertEqual(len(violacoes), 1, violacoes)
            self.assertIn(".gitignore", violacoes[0])
            # Diretório-pai linkado idem: o .gitignore do lab atrás
            # de prototypes/threejs-water-lab symlink reprova.
            (raiz / ".gitignore").unlink()
            (raiz / ".gitignore").write_text("", encoding="utf-8")
            lab_real = raiz / "lab-real"
            lab_real.mkdir()
            (lab_real / ".gitignore").write_text("", encoding="utf-8")
            lab = raiz / "prototypes" / "threejs-water-lab"
            (lab / ".gitignore").unlink()
            lab.rmdir()
            lab.symlink_to(lab_real, target_is_directory=True)
            violacoes = violacoes_arquivos_controle_declarados(raiz)
            self.assertEqual(len(violacoes), 1, violacoes)
            self.assertIn(
                "prototypes/threejs-water-lab/.gitignore",
                violacoes[0],
            )
            # Ausente também reprova nomeado, sem estourar.
            (raiz / ".gitattributes").unlink()
            violacoes = violacoes_arquivos_controle_declarados(raiz)
            self.assertTrue(
                any(".gitattributes" in v for v in violacoes),
                violacoes,
            )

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
