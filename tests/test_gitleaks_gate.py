"""Gate gitleaks (nº 16): workflow/config não podem afrouxar em silêncio.

Leitura textual + tomllib (stdlib): a CI de validação roda sem pip,
então nada de PyYAML aqui. O que se afirma é o contrato do gate —
histórico completo, menor privilégio, config explícita sem allowlist
e actions pinadas por SHA —, não o resultado da varredura (isso é a
primeira execução em CI, registrada em docs/reports/seguranca/).
"""

import re
import tomllib
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
WORKFLOW = RAIZ / ".github" / "workflows" / "seguranca.yml"
CONFIG = RAIZ / ".gitleaks.toml"


def violacoes_config_gitleaks(config):
    """Contrato da config: só título + regras padrão, sem exceção.

    Truthiness não basta: useDefault = "false" (string) passava no
    assertTrue, [[allowlists]] (plural, sintaxe atual do gitleaks)
    escapava do "allowlist" singular e [extend] path/url/disabledRules
    importava ou desligava regra sem o gate enxergar. Exceção futura
    exige afrouxar este contrato com justificativa, não só a config.
    """
    violacoes = []
    if not isinstance(config, dict):
        return ["config não é tabela TOML"]
    for chave in config:
        if chave not in ("title", "extend"):
            violacoes.append(f"chave {chave!r} fora do contrato (só title/extend)")
    extend = config.get("extend")
    if not isinstance(extend, dict):
        violacoes.append("[extend] ausente ou não é tabela")
    else:
        for chave in extend:
            if chave != "useDefault":
                violacoes.append(f"extend.{chave} fora do contrato (só useDefault)")
        if extend.get("useDefault") is not True:
            violacoes.append('extend.useDefault tem de ser true (booleano, não "false")')
    return violacoes


def violacoes_workflow_gitleaks(texto):
    """Contrato do workflow em linhas reais, não substring solta.

    Sonda 18/12: comentar `fetch-depth: 0`, `GITLEAKS_CONFIG` e
    `GITLEAKS_ENABLE_COMMENTS` (ou deixar os gatilhos só num
    comentário) mantinha todas as conferências verdes — checkout
    raso varreria só o commit da ponta e segredo antigo passaria.
    Linha ancorada fora de comentário é o que o GitHub executa;
    menção em comentário/texto não conta.

    Sonda seguinte: o workflow também parecia ligado sem varrer —
    filtro de branch/paths sob push/pull_request, cron anual,
    `if: false` no job/passo, `continue-on-error` engolindo o
    achado e chave duplicada (`fetch-depth`/env) sobrescrevendo o
    valor conferido passavam todos. Presença da linha não basta:
    gatilho sem filtro, agenda semanal, job sem desligamento e
    valor efetivo único são o contrato.

    Sonda seguinte: o segundo gate do mesmo workflow
    (tamanho-repo) não tinha contrato nenhum — `if: false`,
    `continue-on-error`, `run: true` ou apagar o job inteiro
    passavam verdes, e arquivo grande fora do LFS entrava sem
    gate. Idem `needs:` entre os gates (um reprova, o outro é
    pulado) e job duplicado no fim do arquivo (o parser fica
    com o último, desligado). Os dois gates são independentes
    e únicos: é o contrato.
    """
    violacoes = []
    # Gatilho vale dentro do bloco on: (até a próxima chave de topo);
    # "  push:" sob outra chave qualquer não dispara nada.
    bloco_on = re.search(
        r"^on:\s*\n(.*?)(?=^[A-Za-z\"']|\Z)", texto,
        flags=re.MULTILINE | re.DOTALL,
    )
    secao_on = bloco_on.group(1) if bloco_on else ""
    for gatilho in ("push", "pull_request", "workflow_dispatch", "schedule"):
        if not re.search(rf"^  {gatilho}:\s*(?:#.*)?$", secao_on, flags=re.MULTILINE):
            violacoes.append(f"sem linha real de gatilho {gatilho} no bloco on:")
    # Filho de push/pull_request é filtro (branches/paths/types):
    # qualquer um estreita a varredura declarada "todo push/PR".
    gatilho_atual = None
    crons = []
    for linha in secao_on.splitlines():
        cabeca = re.match(r"^  ([\w-]+):\s*(?:#.*)?$", linha)
        if cabeca:
            gatilho_atual = cabeca.group(1)
            continue
        if not linha.strip() or linha.lstrip().startswith("#"):
            continue
        if gatilho_atual in ("push", "pull_request"):
            violacoes.append(
                f"filtro sob {gatilho_atual}: estreita a varredura: "
                f"{linha.strip()!r}"
            )
        elif gatilho_atual == "schedule":
            cron = re.match(r"^\s+-\s+cron:\s*[\"']?([^\"'#]+?)[\"']?\s*(?:#.*)?$", linha)
            if cron:
                crons.append(cron.group(1).strip())
    # Agenda é rede de segurança semanal: minuto/hora fixos, dia do
    # mês e mês livres, dia da semana fixo. Cron anual/mensal não é.
    def _semanal(cron):
        campos = cron.split()
        return (
            len(campos) == 5
            and campos[0].isdigit() and campos[1].isdigit()
            and campos[2] == "*" and campos[3] == "*"
            and campos[4] != "*"
        )
    if not any(_semanal(cron) for cron in crons):
        violacoes.append("schedule sem cron semanal real no bloco on:")
    # fetch-depth vale no checkout anterior à action do gitleaks e o
    # env vale no passo dela: a mesma linha em outro job não varre
    # histórico nem configura esta varredura. Escopo é o job gitleaks
    # (até o próximo job), e o valor efetivo é o último — duplicata
    # depois da linha conferida sobrescreve no parser.
    def _bloco_job(nome):
        # Job duplicado: o parser fica com o último bloco; conferir
        # só o primeiro aprovava o desligado que o GitHub executa.
        cabecas = re.findall(rf"^  {nome}:\s*(?:#.*)?$", texto,
                             flags=re.MULTILINE)
        if len(cabecas) != 1:
            violacoes.append(
                f"job {nome} sem exatamente um bloco ({len(cabecas)})"
            )
        bloco = re.search(
            rf"^  {nome}:\s*\n(.*?)(?=^  [\w-]+:\s*(?:#.*)?$|\Z)", texto,
            flags=re.MULTILINE | re.DOTALL,
        )
        return bloco.group(1) if bloco else ""

    job = _bloco_job("gitleaks")
    if not job:
        violacoes.append("sem job gitleaks em linha real")
    # needs: acopla os gates — um reprova e o outro é pulado sem
    # rodar; if/continue-on-error desligam/engolem direto.
    for chave in ("if", "continue-on-error", "needs"):
        if re.search(rf"^\s+(?:-\s+)?[\"']?{chave}[\"']?\s*:", job,
                     flags=re.MULTILINE):
            violacoes.append(
                f"{chave}: no job gitleaks desliga/engole a varredura"
            )
    acao = re.search(
        r"^\s*(?:-\s+)?uses:\s*gitleaks/gitleaks-action@\S+",
        job, flags=re.MULTILINE,
    )
    if len(re.findall(r"uses:\s*gitleaks/gitleaks-action@", job)) != 1:
        violacoes.append("job gitleaks sem exatamente um passo da action")
    if len(re.findall(r"uses:\s*actions/checkout@", job)) != 1:
        violacoes.append("job gitleaks sem exatamente um checkout")
    antes = job[: acao.start()] if acao else ""
    depois = job[acao.end():] if acao else ""
    efetivos = {
        "checkout com histórico completo (fetch-depth: 0) antes do gitleaks":
            (antes, "fetch-depth", ["0"]),
        'GITLEAKS_ENABLE_COMMENTS: "false" no passo do gitleaks':
            (depois, "GITLEAKS_ENABLE_COMMENTS", ['"false"']),
        "GITLEAKS_CONFIG: .gitleaks.toml no passo do gitleaks":
            (depois, "GITLEAKS_CONFIG", [".gitleaks.toml"]),
    }
    for nome, (trecho, chave, esperado) in efetivos.items():
        valores = re.findall(
            rf"^\s+{chave}:\s*(\S+)\s*(?:#.*)?$", trecho, flags=re.MULTILINE
        )
        if valores != esperado:
            violacoes.append(f"sem valor efetivo único de {nome}: {valores}")
    # Segundo gate do workflow: tamanho do repo. Sem contrato, o
    # job podia sumir/desligar e o teto de arquivo fora do LFS
    # deixava de ser conferido em silêncio (sonda acima).
    job_tamanho = _bloco_job("tamanho-repo")
    if not job_tamanho:
        violacoes.append("sem job tamanho-repo em linha real")
    for chave in ("if", "continue-on-error", "needs"):
        if re.search(rf"^\s+(?:-\s+)?[\"']?{chave}[\"']?\s*:", job_tamanho,
                     flags=re.MULTILINE):
            violacoes.append(
                f"{chave}: no job tamanho-repo desliga/engole o gate"
            )
    if len(re.findall(r"uses:\s*actions/checkout@", job_tamanho)) != 1:
        violacoes.append("job tamanho-repo sem exatamente um checkout")
    runs_tamanho = re.findall(
        r"^\s+run:\s*python3 tools/docs/check_tamanho_repo\.py\s*(?:#.*)?$",
        job_tamanho, flags=re.MULTILINE,
    )
    if len(runs_tamanho) != 1:
        violacoes.append(
            "job tamanho-repo sem exatamente um run: real de "
            f"check_tamanho_repo.py ({len(runs_tamanho)})"
        )
    if not re.search(r"^  contents:\s*read\s*(?:#.*)?$", texto, flags=re.MULTILINE):
        violacoes.append("sem linha real de contents: read")
    if re.search(r"^\s*(?:-\s+)?[\"']?[\w-]+[\"']?\s*:\s*[\"']?write(?:-all)?[\"']?\s*(?:#.*)?$",
                 texto, flags=re.MULTILINE):
        violacoes.append("permissão write em linha real")
    uses = re.findall(
        r"^\s*(?:-\s+)?uses:\s*(\S+)", texto, flags=re.MULTILINE
    )
    if not uses:
        violacoes.append("nenhum uses: em linha real")
    for uso in uses:
        if not re.fullmatch(r".+@[0-9a-f]{40}", uso):
            violacoes.append(f"action sem pin por SHA: {uso}")
    return violacoes


class TestGitleaksGate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = WORKFLOW.read_text(encoding="utf-8")

    def test_workflow_cumpre_contrato_em_linhas_reais(self):
        self.assertEqual(violacoes_workflow_gitleaks(self.workflow), [])

    def test_comentario_nao_finge_contrato(self):
        # Regressão da sonda: desligar histórico/config/comentários
        # comentando as linhas reprova nomeado, não passa verde.
        for original in (
            "fetch-depth: 0",
            "GITLEAKS_CONFIG: .gitleaks.toml",
            'GITLEAKS_ENABLE_COMMENTS: "false"',
            "  push:",
            "  schedule:",
        ):
            with self.subTest(original=original.strip()):
                mutado = self.workflow.replace(original, f"# {original}", 1)
                self.assertNotEqual(mutado, self.workflow)
                self.assertTrue(violacoes_workflow_gitleaks(mutado))
        # Linha real no lugar errado também não conta: fetch-depth só
        # depois da action (outro job) e gatilho fora do bloco on:.
        sem_historico = self.workflow.replace("fetch-depth: 0\n", "", 1)
        self.assertTrue(
            violacoes_workflow_gitleaks(sem_historico + "          fetch-depth: 0\n")
        )
        sem_push = self.workflow.replace("  push:\n", "", 1)
        self.assertTrue(
            violacoes_workflow_gitleaks(sem_push + "x:\n  push:\n")
        )

    def test_workflow_ligado_sem_varrer_reprova(self):
        # Regressão da sonda: presença das linhas não basta se o
        # gatilho é filtrado, a agenda não é semanal, o job/passo é
        # desligado ou a chave duplicada sobrescreve o valor efetivo.
        afrouxamentos = {
            "push só numa branch": self.workflow.replace(
                "  push:\n", "  push:\n    branches: [nunca]\n", 1),
            "PR ignorando tudo": self.workflow.replace(
                "  pull_request:\n",
                '  pull_request:\n    paths-ignore: ["**"]\n', 1),
            "cron anual": self.workflow.replace(
                "0 6 * * 1", "0 6 1 1 *", 1),
            "job desligado": self.workflow.replace(
                "  gitleaks:\n", "  gitleaks:\n    if: false\n", 1),
            "checkout desligado": self.workflow.replace(
                "      - name: Checkout com histórico\n",
                "      - name: Checkout com histórico\n        if: false\n", 1),
            "achado engolido": self.workflow.replace(
                "      - name: Gitleaks\n",
                "      - name: Gitleaks\n        continue-on-error: true\n", 1),
            "fetch-depth sobrescrito": self.workflow.replace(
                "          fetch-depth: 0\n",
                "          fetch-depth: 0\n          fetch-depth: 1\n", 1),
            "config sobrescrita": self.workflow.replace(
                "          GITLEAKS_CONFIG: .gitleaks.toml\n",
                "          GITLEAKS_CONFIG: .gitleaks.toml\n"
                "          GITLEAKS_CONFIG: vazio.toml\n", 1),
        }
        for nome, mutado in afrouxamentos.items():
            with self.subTest(nome):
                self.assertNotEqual(mutado, self.workflow)
                self.assertTrue(
                    violacoes_workflow_gitleaks(mutado),
                    f"{nome} passou no gate",
                )

    def test_gate_tamanho_repo_sem_contrato_reprova(self):
        # Regressão da sonda: o job tamanho-repo não tinha contrato
        # — desligar, engolir, trocar o run ou apagar o job passava
        # verde; idem needs entre os gates e job duplicado (o
        # parser fica com o último, desligado).
        afrouxamentos = {
            "tamanho desligado": self.workflow.replace(
                "  tamanho-repo:\n", "  tamanho-repo:\n    if: false\n", 1),
            "tamanho engolido": self.workflow.replace(
                "        run: python3 tools/docs/check_tamanho_repo.py",
                "        continue-on-error: true\n"
                "        run: python3 tools/docs/check_tamanho_repo.py", 1),
            "tamanho run vazio": self.workflow.replace(
                "run: python3 tools/docs/check_tamanho_repo.py",
                "run: true", 1),
            "sem job tamanho": self.workflow[
                : self.workflow.index("  tamanho-repo:")],
            "gitleaks depende do tamanho": self.workflow.replace(
                "  gitleaks:\n", "  gitleaks:\n    needs: tamanho-repo\n", 1),
            "tamanho depende do gitleaks": self.workflow.replace(
                "  tamanho-repo:\n",
                "  tamanho-repo:\n    needs: gitleaks\n", 1),
            "gitleaks duplicado desligado": self.workflow
            + "\n  gitleaks:\n    if: false\n"
              "    runs-on: ubuntu-latest\n    steps: []\n",
            "tamanho duplicado desligado": self.workflow
            + "\n  tamanho-repo:\n    if: false\n"
              "    runs-on: ubuntu-latest\n    steps: []\n",
        }
        for nome, mutado in afrouxamentos.items():
            with self.subTest(nome):
                self.assertNotEqual(mutado, self.workflow)
                self.assertTrue(
                    violacoes_workflow_gitleaks(mutado),
                    f"{nome} passou no gate",
                )

    def test_config_sem_allowlist_e_com_regras_padrao(self):
        config = tomllib.loads(CONFIG.read_text(encoding="utf-8"))
        self.assertEqual(violacoes_config_gitleaks(config), [])

    def test_config_que_afrouxa_reprova(self):
        afrouxamentos = {
            "useDefault string": '[extend]\nuseDefault = "false"\n',
            "useDefault falso": "[extend]\nuseDefault = false\n",
            "allowlist singular": (
                "[extend]\nuseDefault = true\n[allowlist]\npaths = ['.*']\n"
            ),
            "allowlists plural": (
                "[extend]\nuseDefault = true\n[[allowlists]]\npaths = ['.*']\n"
            ),
            "extend path": '[extend]\nuseDefault = true\npath = "outra.toml"\n',
            "extend disabledRules": (
                '[extend]\nuseDefault = true\ndisabledRules = ["generic-api-key"]\n'
            ),
            "regra customizada": (
                '[extend]\nuseDefault = true\n[[rules]]\nid = "x"\nregex = "nunca"\n'
            ),
        }
        for nome, texto in afrouxamentos.items():
            with self.subTest(nome):
                self.assertTrue(
                    violacoes_config_gitleaks(tomllib.loads(texto)),
                    f"{nome} passou no gate",
                )
        self.assertEqual(
            violacoes_config_gitleaks(
                tomllib.loads('title = "x"\n[extend]\nuseDefault = true\n')
            ),
            [],
        )


if __name__ == "__main__":
    unittest.main()
