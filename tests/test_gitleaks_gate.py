"""Gate gitleaks (nº 16): workflow/config não podem afrouxar em silêncio.

Leitura textual + tomllib (stdlib): a CI de validação roda sem pip,
então nada de PyYAML aqui. O que se afirma é o contrato do gate —
histórico completo, menor privilégio, config explícita sem allowlist
e actions pinadas por SHA —, não o resultado da varredura (isso é a
primeira execução em CI, registrada em docs/reports/seguranca/).

Sonda 18/12: a supressão não precisava tocar config nem workflow —
`.gitleaksignore` na raiz (fingerprint de achado que o scanner lê
sozinho e descarta antes do relatório) e o comentário inline de
supressão na linha do segredo silenciavam a varredura com os dois
contratos verdes, e mudar só o `.gitleaksignore` nem disparava a CI
de Python que reprovaria (fora dos `paths:`). Exceção futura exige
declarar aqui com justificativa, como a allowlist da config.
"""

import os
import re
import shutil
import subprocess
import tempfile
import tomllib
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
WORKFLOW = RAIZ / ".github" / "workflows" / "seguranca.yml"
CONFIG = RAIZ / ".gitleaks.toml"
# Token montado por concatenação: literal aqui seria ocorrência do
# próprio comentário de supressão e o contrato se auto-acusaria.
TOKEN_SUPRESSAO_INLINE = "gitleaks" + ":allow"


def violacoes_supressao_gitleaks(raiz):
    """Supressão fora da config declarada reprova nomeada.

    `.gitleaksignore` na raiz e comentário inline de supressão em
    arquivo versionado descartam o achado antes do relatório, sem
    tocar `.gitleaks.toml` nem o workflow (sonda acima). A busca
    inline é `git grep` sobre o índice/árvore versionada — o que o
    checkout do PR entrega ao scanner; erro do git reprova
    fail-closed, porque ausência não provada não é ausência.
    """
    violacoes = []
    if os.path.lexists(raiz / ".gitleaksignore"):
        violacoes.append(
            ".gitleaksignore na raiz suprime achado por fingerprint "
            "fora do contrato (exceção exige declarar aqui)"
        )
    try:
        busca = subprocess.run(
            ["git", "-C", str(raiz), "grep", "-l", "-F", "-e",
             TOKEN_SUPRESSAO_INLINE, "--", "."],
            capture_output=True, text=True, timeout=120,
        )
    except (OSError, subprocess.TimeoutExpired) as erro:
        violacoes.append(
            f"busca do comentário inline de supressão não provou "
            f"ausência: {erro}"
        )
        return violacoes
    if busca.returncode == 0:
        for caminho in busca.stdout.splitlines():
            if caminho.strip():
                violacoes.append(
                    f"comentário inline de supressão em {caminho.strip()} "
                    "silencia o achado da linha fora do contrato"
                )
    elif busca.returncode != 1:
        violacoes.append(
            "busca do comentário inline de supressão não provou "
            f"ausência (git grep rc={busca.returncode})"
        )
    return violacoes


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

    Sonda seguinte: chave duplicada dentro do job/passo também
    desligava sem reprovar — segundo `run: true` depois do gate
    de tamanho, segundo `steps: []` no job gitleaks e segundo
    `env:`/`with:` em flow mapping (config vazia / fetch-depth 1)
    passavam nos dois contratos, porque a conferência de valor
    efetivo só lia linhas de bloco e o parser fica com a última
    chave. Chave de job e chave de passo são únicas: é o contrato.

    Sonda seguinte: o env da action era superfície aberta —
    `GITLEAKS_VERSION: 8.0.0` no passo, no job ou no topo do
    workflow trocava o scanner pinado por SHA por um de 2022, com
    anos de regras a menos, e os dois contratos seguiam verdes
    (o genérico libera `GITLEAKS_*` por serem os env reais).
    Idem `GITLEAKS_CONFIG_TOML`/`GITLEAKS_LICENSE` e escrever a
    variável via `$GITHUB_ENV` num passo anterior. O env
    `GITLEAKS_*` declarado é só config + comentários desligados:
    qualquer outra variável reprova até ser declarada aqui.

    Sonda seguinte: a agenda semanal só conferia dígito, sem faixa
    — cron "99 99 * * 1", dia da semana 9/XYZ e um segundo cron
    inválido ao lado do válido passavam verdes, mas o GitHub
    rejeita a expressão e o workflow não roda. Todo cron tem de
    ser válido nas faixas do GitHub e ao menos um, semanal.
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
            else:
                violacoes.append(
                    "linha schedule fora do contrato (só - cron:): "
                    f"{linha.strip()!r}"
                )
    # Agenda é rede de segurança semanal: minuto/hora fixos, dia do
    # mês e mês livres, dia da semana fixo. Cron anual/mensal não é.
    # Sonda 18/12: dígito sem faixa fingia semanal — "99 99 * * 1",
    # dia da semana 9/XYZ e um segundo cron inválido ao lado do
    # válido passavam verdes, mas o GitHub rejeita a expressão e o
    # workflow não roda. Todo cron declarado tem de ser expressão
    # válida (faixas do GitHub) e ao menos um tem de ser semanal.
    def _valor_campo(parte, minimo, maximo, nomes):
        if parte in nomes:
            return nomes[parte]
        if parte.isdigit() and minimo <= int(parte) <= maximo:
            return int(parte)
        return None

    def _campo_valido(campo, minimo, maximo, nomes=()):
        nomes = {nome: minimo + i for i, nome in enumerate(nomes)}
        for item in campo.split(","):
            base, barra, passo = item.partition("/")
            if barra and not (passo.isdigit() and int(passo) >= 1):
                return False
            if base == "*":
                continue
            inicio, hifen, fim = base.partition("-")
            valor_inicio = _valor_campo(inicio, minimo, maximo, nomes)
            if valor_inicio is None:
                return False
            if hifen:
                valor_fim = _valor_campo(fim, minimo, maximo, nomes)
                if valor_fim is None or valor_fim < valor_inicio:
                    return False
        return bool(campo)

    def _cron_valido(cron):
        campos = cron.split()
        return len(campos) == 5 and all((
            _campo_valido(campos[0], 0, 59),
            _campo_valido(campos[1], 0, 23),
            _campo_valido(campos[2], 1, 31),
            _campo_valido(campos[3], 1, 12,
                          ("JAN", "FEB", "MAR", "APR", "MAY", "JUN",
                           "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")),
            _campo_valido(campos[4], 0, 6,
                          ("SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT")),
        ))

    def _semanal(cron):
        campos = cron.split()
        return (
            _cron_valido(cron)
            and campos[0].isdigit() and campos[1].isdigit()
            and campos[2] == "*" and campos[3] == "*"
            and campos[4] != "*"
        )

    for cron in crons:
        if not _cron_valido(cron):
            violacoes.append(f"cron inválido no schedule: {cron!r}")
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

    def _chaves_duplicadas(nome, bloco):
        # O parser fica com a última chave duplicada: conferir só a
        # primeira ocorrência de run:/steps:/env:/with: aprovava o
        # desligamento que o GitHub executa (sonda acima). Vale a
        # unicidade por nível: chave de job (4 espaços) uma vez no
        # job, chave de passo (8 espaços ou "- chave:") uma vez no
        # passo. Flow mapping conta igual: é a mesma chave repetida.
        achadas = []
        for chave in re.findall(
            r"^    [\"']?([\w-]+)[\"']?\s*:", bloco, flags=re.MULTILINE
        ):
            if chave not in achadas:
                achadas.append(chave)
            else:
                violacoes.append(
                    f"chave de job {chave}: duplicada no job {nome} "
                    "(o parser fica com a última)"
                )
        for passo in re.split(r"^      - ", bloco, flags=re.MULTILINE)[1:]:
            vistas = []
            for chave in re.findall(
                r"^(?:        )?[\"']?([\w-]+)[\"']?\s*:",
                passo, flags=re.MULTILINE,
            ):
                # Só o nível do passo: primeira linha do trecho (o
                # "- chave:" já sem o marcador) e linhas de 8 espaços.
                if chave not in vistas:
                    vistas.append(chave)
                else:
                    violacoes.append(
                        f"chave de passo {chave}: duplicada no job "
                        f"{nome} (o parser fica com a última)"
                    )

    job = _bloco_job("gitleaks")
    _chaves_duplicadas("gitleaks", job)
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
    _chaves_duplicadas("tamanho-repo", job_tamanho)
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
    # Env GITLEAKS_* é a superfície de config da action: versão do
    # scanner, config inline e licença trocam o que varre sem tocar
    # nas linhas conferidas acima (sonda). Só as duas declaradas,
    # em qualquer nível (topo/job/passo), bloco ou flow, com ou sem
    # aspas/chave explícita; escrita via $GITHUB_ENV idem. Linha de
    # comentário não executa e fica fora.
    declaradas = {"GITLEAKS_CONFIG", "GITLEAKS_ENABLE_COMMENTS"}
    for linha in texto.splitlines():
        if linha.lstrip().startswith("#"):
            continue
        for variavel in re.findall(
            r"(?:^|[\s{,\-?])[\"']?(GITLEAKS_\w+)[\"']?\s*[:=]", linha
        ):
            if variavel not in declaradas:
                violacoes.append(
                    f"env {variavel} fora do contrato (só "
                    "GITLEAKS_CONFIG/GITLEAKS_ENABLE_COMMENTS declarados; "
                    "versão/config do scanner exige declarar aqui)"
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
            "cron fora da faixa": self.workflow.replace(
                "0 6 * * 1", "99 99 * * 1", 1),
            "cron dia da semana fora da faixa": self.workflow.replace(
                "0 6 * * 1", "0 6 * * 9", 1),
            "cron dia da semana inventado": self.workflow.replace(
                "0 6 * * 1", "0 6 * * XYZ", 1),
            "segundo cron inválido": self.workflow.replace(
                '- cron: "0 6 * * 1"',
                '- cron: "0 6 * * 1"\n    - cron: "99 99 * * *"', 1),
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
        # Dia da semana nomeado é cron válido do GitHub: segue verde.
        self.assertEqual(
            violacoes_workflow_gitleaks(
                self.workflow.replace("0 6 * * 1", "0 6 * * MON", 1)
            ),
            [],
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

    def test_chave_duplicada_no_job_ou_passo_reprova(self):
        # Regressão da sonda: o parser fica com a última chave, então
        # duplicar run:/steps:/env:/with: desligava o gate com a
        # primeira ocorrência conferida intacta nos dois contratos.
        afrouxamentos = {
            "run duplicado true": self.workflow.replace(
                "run: python3 tools/docs/check_tamanho_repo.py\n",
                "run: python3 tools/docs/check_tamanho_repo.py\n"
                "        run: true\n", 1),
            "steps duplicado vazio": self.workflow.replace(
                "  tamanho-repo:\n", "    steps: []\n  tamanho-repo:\n", 1),
            "env flow duplicado": self.workflow.replace(
                'GITLEAKS_ENABLE_COMMENTS: "false"\n',
                'GITLEAKS_ENABLE_COMMENTS: "false"\n'
                "        env: {GITLEAKS_CONFIG: vazio.toml}\n", 1),
            "with flow duplicado": self.workflow.replace(
                "          fetch-depth: 0\n",
                "          fetch-depth: 0\n"
                "        with: {fetch-depth: 1}\n", 1),
        }
        for nome, mutado in afrouxamentos.items():
            with self.subTest(nome):
                self.assertNotEqual(mutado, self.workflow)
                self.assertTrue(
                    violacoes_workflow_gitleaks(mutado),
                    f"{nome} passou no gate",
                )

    def test_env_gitleaks_fora_do_declarado_reprova(self):
        # Regressão da sonda: GITLEAKS_VERSION trocava o scanner por
        # um antigo com menos regras, em qualquer nível, com os dois
        # contratos verdes. Só config + comentários são declarados.
        afrouxamentos = {
            "versão antiga no passo": self.workflow.replace(
                "GITLEAKS_CONFIG: .gitleaks.toml\n",
                "GITLEAKS_CONFIG: .gitleaks.toml\n"
                "          GITLEAKS_VERSION: 8.0.0\n", 1),
            "versão antiga no job": self.workflow.replace(
                "  gitleaks:\n",
                "  gitleaks:\n    env:\n      GITLEAKS_VERSION: 8.0.0\n", 1),
            "versão antiga no topo": self.workflow.replace(
                "permissions:\n",
                "env:\n  GITLEAKS_VERSION: 8.0.0\n\npermissions:\n", 1),
            "config inline flow": self.workflow.replace(
                "GITLEAKS_CONFIG: .gitleaks.toml\n",
                "GITLEAKS_CONFIG: .gitleaks.toml\n"
                "        env: {GITLEAKS_CONFIG_TOML: '[allowlist]'}\n", 1),
            "licença entre aspas": self.workflow.replace(
                "GITLEAKS_CONFIG: .gitleaks.toml\n",
                "GITLEAKS_CONFIG: .gitleaks.toml\n"
                '          "GITLEAKS_LICENSE": x\n', 1),
            "versão via GITHUB_ENV": self.workflow.replace(
                "      - name: Gitleaks\n",
                "      - run: echo GITLEAKS_VERSION=8.0.0 >> $GITHUB_ENV\n"
                "      - name: Gitleaks\n", 1),
        }
        for nome, mutado in afrouxamentos.items():
            with self.subTest(nome):
                self.assertNotEqual(mutado, self.workflow)
                self.assertTrue(
                    violacoes_workflow_gitleaks(mutado),
                    f"{nome} passou no gate",
                )
        # Menção em comentário não executa: não inventa violação.
        comentado = self.workflow.replace(
            "GITLEAKS_CONFIG: .gitleaks.toml\n",
            "GITLEAKS_CONFIG: .gitleaks.toml\n"
            "          # GITLEAKS_VERSION: 8.0.0\n", 1)
        self.assertEqual(violacoes_workflow_gitleaks(comentado), [])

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

    def test_sem_supressao_fora_da_config(self):
        self.assertEqual(violacoes_supressao_gitleaks(RAIZ), [])

    @unittest.skipUnless(shutil.which("git"), "git ausente")
    def test_supressao_fora_da_config_reprova(self):
        # Regressão da sonda: .gitleaksignore e comentário inline
        # silenciavam a varredura sem tocar config/workflow.
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            subprocess.run(["git", "init", "-q"], cwd=raiz, check=True)
            (raiz / "sao.txt").write_text("sem segredo\n", encoding="utf-8")
            subprocess.run(["git", "add", "-A"], cwd=raiz, check=True)
            self.assertEqual(violacoes_supressao_gitleaks(raiz), [])
            (raiz / ".gitleaksignore").write_text(
                "sao.txt:generic-api-key:1\n", encoding="utf-8")
            self.assertTrue(any(
                ".gitleaksignore" in v
                for v in violacoes_supressao_gitleaks(raiz)
            ))
            (raiz / ".gitleaksignore").unlink()
            (raiz / "vazado.txt").write_text(
                f"chave = x  # {TOKEN_SUPRESSAO_INLINE}\n",
                encoding="utf-8")
            subprocess.run(["git", "add", "-A"], cwd=raiz, check=True)
            self.assertTrue(any(
                "vazado.txt" in v
                for v in violacoes_supressao_gitleaks(raiz)
            ))
        # Sem repositório git a ausência inline não é provável:
        # reprova fail-closed em vez de aprovar no escuro.
        with tempfile.TemporaryDirectory() as tmp:
            self.assertTrue(violacoes_supressao_gitleaks(Path(tmp)))


if __name__ == "__main__":
    unittest.main()
