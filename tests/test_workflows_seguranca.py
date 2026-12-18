"""Contrato de segurança dos workflows (varredura segurança/repo).

Leitura textual (stdlib, sem PyYAML na CI de validação), no mesmo
espírito de test_gitleaks_gate.py: o que se afirma é o endurecimento
que não pode afrouxar em silêncio num PR futuro —

- menor privilégio (contents: read, nenhuma permissão write);
- sem gatilho privilegiado (pull_request_target/workflow_run rodam
  com segredos sobre código de fork) e sem entrega de segredo pela
  via do job (secrets: inherit em reusable externo e environment:
  dão segredo a código fora do contrato);
- checkout sem persistir o token no .git/config, porque os passos
  seguintes executam código do PR (testes, npm ci com install
  scripts, pip install). A chave tem de estar no `with:` do próprio
  passo do checkout: contar ocorrências no arquivo inteiro deixava
  um `persist-credentials: false` de outro passo (ou de um `env:`)
  cobrir checkout sem a chave. Exceção única declarada: package-validation
  precisa da credencial para o `git lfs pull` e apaga o extraheader
  logo depois, antes de rodar Python do PR — com a ausência conferida
  fail-closed, porque `unset-all ... || true` mascarava falha real
  do unset e deixava o token no .git/config com o passo verde;
- actions pinadas por SHA. Exceção declarada e contada:
  actions/setup-node@v4 (SHA ainda não conferido; Dependabot
  github-actions monitora) — qualquer outra action por tag reprova;
- gate ligado de verdade em TODOS os workflows, não só no de
  segurança (que já tinha contrato próprio): gatilho push/PR
  presente e sem filtro de branch/tag/type/paths-ignore (comando
  presente em workflow que nunca dispara não prova nada; paths:
  declarado é o único filtro), job/passo com
  `if:` fora das formas declaradas (always() do resumo/artefato e
  o filtro geo), `continue-on-error:` engolindo reprovação,
  `needs:` acoplando gates (um reprova, o outro é pulado), chave
  de topo ou job duplicado (o parser fica com o último, desligado),
  comando de gate removido/trocado por eco, comando presente mas
  engolido (`|| true`, `; true`, `exit 0`/`set +e` antes dele no
  bloco run:) e matriz de shard estreitada (`shard: [1]`, repetida
  ou com `exclude:` removendo shards: o comando dos pesados roda,
  mas só sobre parte da seleção) passavam verdes — a CI existia
  no papel e não provava nada;
- sem interpolação ${{ }} dentro de run: (injeção de script via
  título/branch do PR), inclusive expressão multilinha
  (${{ numa linha, contexto na seguinte — o GitHub avalia igual);
  contexto entra por env:. Única exceção: matrix.shard, valor
  interno da matriz.
- formas YAML equivalentes contam igual: chave entre aspas
  ("contents": write, "uses": ...), run:/uses: como primeira chave
  do item de sequência (- run: ...), escalar que continua na linha
  seguinte mais indentada e passo em flow mapping
  (- {run: ...} / - {uses: ...}), que o GitHub executa igual.
  No checkout, vale o `with:` efetivo: chave duplicada
  (persist-credentials: false e depois true, ou um segundo `with:`
  sem a chave) fica com a última ocorrência no parser, e
  persist-credentials dentro de `env:` ou aninhado num mapa do
  `with:` não chega à action — nenhum dos três cobre o checkout.
  Idem valor em block scalar (contents: >- / write na linha
  seguinte), escalar plain na linha seguinte e chave com escape
  YAML ("\\u0063ontents": write — o parser decodifica antes de o
  GitHub avaliar; idem gatilho privilegiado escapado,
  "pull_request_\\u0074arget":, que a busca crua não via; a forma
  longa "\\U00000074" vale igual e também é decodificada).
  Idem tag YAML (contents: !!str write, !!str run: ...), chave
  explícita (? contents / : write, ? run / : echo ... e em flow
  mapping {? contents: write} / - {? run: ...}), âncora/alias
  escalar (contents: *w com &w write declarado, *r : echo ... com
  &r run), âncora de mapa reusada como passo (- *passo, merge
  - {<<: *passo}, merge com lista - <<: [*passo] e steps: [*passo]:
  o checkout expandido não tinha
  uses:/with: no próprio texto e escapava do persist-credentials)
  e continuação de escalar entre aspas duplas
  ("wr\\<quebra>ite", gatilho dobrado): o parser entrega o mesmo
  valor/chave ao GitHub e a leitura crua não via nenhum deles.
  Comentário não conta como permissão: a linha
  "# permissions:" + "contents: read" fingia menor privilégio sem
  declarar permissão nenhuma (default do repo valeria).
  Workflow atrás de symlink idem: o contrato lê através do link
  no checkout e aprova o corpo declarado, mas o blob que o Git
  guarda (modo 120000) é o caminho alvo, não o YAML conferido —
  mesma família já fechada no Dependabot e nos arquivos de
  controle do Git. Workflow tem de ser arquivo regular, sem
  componente symlink no caminho (.github/ ou workflows/ linkados
  guardam o link, não os arquivos dentro dele).
"""

import re
import sys
import tempfile
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ / "tools" / "runtime"))
sys.path.insert(0, str(RAIZ / "tools" / "docs"))
from check_docs import EXTENSOES_MARKDOWN  # noqa: E402
from json_estrito import carregar_json_estrito  # noqa: E402


def listar_workflows(pasta: Path) -> list[Path]:
    """Workflows que o GitHub executa: .yml E .yaml.

    Só *.yml deixava um workflow .yaml inteiro fora do contrato
    (permissão write, gatilho privilegiado, action sem pin e
    interpolação em run: sem nenhuma conferência).
    """
    return sorted([*pasta.glob("*.yml"), *pasta.glob("*.yaml")])


def violacoes_arquivos_workflow(pasta: Path) -> list[str]:
    """O workflow conferido tem de ser o arquivo versionado.

    Symlink (inclusive de .github/ ou de workflows/) reprova:
    no checkout o contrato leria através do link e aprovaria o
    corpo declarado, mas a árvore do Git guarda o link (modo
    120000, blob = caminho alvo), não o YAML. Arquivo regular
    é o contrato, como no Dependabot/git-controle.
    """
    violacoes = []
    for componente in (pasta.parent, pasta):
        if componente.is_symlink():
            violacoes.append(
                f"{componente.name}/ é symlink (a árvore do Git "
                "guarda o link, não os workflows dentro dele)")
    for caminho in listar_workflows(pasta):
        if caminho.is_symlink() or not caminho.is_file():
            violacoes.append(
                f"{caminho.name} não é arquivo regular "
                "(symlink: o blob versionado é o caminho alvo, "
                "não o YAML conferido)")
    return violacoes


WORKFLOWS = listar_workflows(RAIZ / ".github" / "workflows")
EXCECAO_CHECKOUT = "package-validation.yml"
EXCECAO_SEM_PIN = "actions/setup-node@v4"


# Permissão write em qualquer linha (topo ou job): sem MULTILINE o $
# só casa no fim do arquivo e um `contents: write` de job passava.
# Formas YAML equivalentes também contam: valor entre aspas
# (`contents: "write"`), flow mapping (`permissions: {contents: write}`)
# e chave entre aspas (`"contents": write`, também no flow) furavam a
# regex e concediam write sem reprovar.
RE_PERMISSAO_WRITE = re.compile(
    r"""(?m)(?:^[\s-]*|[{,]\s*)["']?[\w-]+["']?\s*:\s*(?:["']?write(?:-all)?["']?\s*(?:[},#]|$)"""
    # Valor em block scalar ou escalar plain na linha seguinte
    # indentada (contents: >- \n write / contents: \n write): o YAML
    # entrega "write" igual e a regex de uma linha não via.
    r"""|(?:[|>](?:[+-]?\d|\d[+-]?|[+-])?\s*(?:#.*)?)?\n\s+["']?write(?:-all)?["']?\s*(?:#.*)?$)"""
)
# permissions: read-all/write-all concede todos os escopos de uma vez;
# com o bloco contents: read declarado em outro nível, passava sem
# reprovar (read-all de job sobrepõe o topo). Valor em block scalar /
# linha seguinte idem.
RE_PERMISSAO_AMPLA = re.compile(
    r"""(?m)^\s*(?:-\s+)?["']?permissions["']?\s*:\s*(?:["']?(?:read-all|write-all)["']?\s*(?:#.*)?$"""
    r"""|(?:[|>](?:[+-]?\d|\d[+-]?|[+-])?\s*(?:#.*)?)?\n\s+["']?(?:read-all|write-all)["']?\s*(?:#.*)?$)"""
)

def _dividir_topo(texto: str) -> list[str]:
    """Entradas de flow mapping separadas por vírgula de nível 0."""
    partes, atual, profundidade, aspas = [], [], 0, None
    for ch in texto:
        if aspas:
            atual.append(ch)
            if ch == aspas:
                aspas = None
        elif ch in "\"'":
            aspas = ch
            atual.append(ch)
        elif ch in "{[":
            profundidade += 1
            atual.append(ch)
        elif ch in "}]":
            profundidade -= 1
            atual.append(ch)
        elif ch == "," and profundidade == 0:
            partes.append("".join(atual))
            atual = []
        else:
            atual.append(ch)
    if "".join(atual).strip():
        partes.append("".join(atual))
    return [parte.strip() for parte in partes if parte.strip()]


def _chave_de_entrada(entrada: str) -> str | None:
    m = re.match(r"""^["']?([\w-]+)["']?\s*:""", entrada)
    return m.group(1) if m else None


def _ancoras_de_mapa(texto: str) -> dict[str, tuple[str, object]]:
    """Âncoras cujo valor é um mapa: &nome { ... } ou bloco indentado.

    O passo que reusa o mapa (- *nome, - {<<: *nome}) não tinha
    uses:/with: no próprio texto: checkout pinado via âncora escapava
    da conferência de persist-credentials (sonda 18/12, PyYAML entrega
    o passo expandido ao GitHub). Expandir a referência no texto
    normalizado faz o passo expandido passar pelas mesmas réguas.
    """
    ancoras: dict[str, tuple[str, object]] = {}
    for m in re.finditer(r"(?<![\w-])&([A-Za-z0-9_-]+)[ \t]+\{", texto):
        profundidade, aspas, fim = 0, None, None
        for i in range(m.end() - 1, len(texto)):
            ch = texto[i]
            if aspas:
                if ch == aspas:
                    aspas = None
            elif ch in "\"'":
                aspas = ch
            elif ch == "{":
                profundidade += 1
            elif ch == "}":
                profundidade -= 1
                if profundidade == 0:
                    fim = i
                    break
        if fim is not None:
            ancoras.setdefault(
                m.group(1), ("flow", texto[m.end():fim].strip())
            )
    linhas = texto.splitlines()
    for i, linha in enumerate(linhas):
        m = re.match(
            r"^(\s*)(?:-\s+|[\w\"'-]+\s*:\s*)?&([A-Za-z0-9_-]+)\s*(?:#.*)?$",
            linha,
        )
        if not m or m.group(2) in ancoras:
            continue
        base = len(m.group(1))
        bloco = []
        for seguinte in linhas[i + 1:]:
            if seguinte.strip() and len(seguinte) - len(seguinte.lstrip()) <= base:
                break
            bloco.append(seguinte)
        uteis = [l for l in bloco if l.strip()]
        if not uteis:
            continue
        recuo = min(len(l) - len(l.lstrip()) for l in uteis)
        ancoras[m.group(2)] = (
            "bloco", [l[recuo:] if l.strip() else "" for l in bloco]
        )
    return ancoras


def _expandir_ancoras_de_mapa(texto: str) -> str:
    ancoras = _ancoras_de_mapa(texto)
    if not ancoras:
        return texto

    def entradas_de(nome: str) -> list[str]:
        tipo, valor = ancoras[nome]
        if tipo == "flow":
            return _dividir_topo(re.sub(r"\s*\n\s*", " ", str(valor)))
        entradas = []
        for linha in valor:  # type: ignore[union-attr]
            if linha.strip() and not linha[0].isspace():
                entradas.append(linha.strip())
            elif entradas:
                entradas[-1] += " " + linha.strip()
        return entradas

    def inner_flow(nome: str, excluir: set[str]) -> str:
        return ", ".join(
            e for e in entradas_de(nome)
            if _chave_de_entrada(e) not in excluir
        )

    def inner_flow_lista(nomes: list[str], excluir: set[str]) -> str:
        # Merge com lista (<<: [*a, *b]): chave irmã sobrescreve
        # todas as âncoras e, entre elas, a primeira da lista vence
        # a duplicada — a precedência que o parser entrega.
        vistas = set(excluir)
        entradas = []
        for nome in nomes:
            for entrada in entradas_de(nome):
                chave = _chave_de_entrada(entrada)
                if chave and chave in vistas:
                    continue
                if chave:
                    vistas.add(chave)
                entradas.append(entrada)
        return ", ".join(entradas)

    linhas = texto.splitlines()
    saida: list[str] = []
    i = 0
    while i < len(linhas):
        linha = linhas[i]
        i += 1
        # Passo alias inteiro: - *nome
        m = re.match(r"^(\s*)-\s+\*([A-Za-z0-9_-]+)\s*(?:#.*)?$", linha)
        if m and m.group(2) in ancoras:
            tipo, valor = ancoras[m.group(2)]
            if tipo == "flow":
                saida.append(f"{m.group(1)}- {{{inner_flow(m.group(2), set())}}}")
            else:
                uteis = [l for l in valor if l.strip()]  # type: ignore[union-attr]
                saida.append(f"{m.group(1)}- {uteis[0]}")
                saida.extend(f"{m.group(1)}  {l}" for l in uteis[1:])
            continue
        # Merge em bloco: - <<: *nome (ou <<: [*a, *b], lista que o
        # parser funde igual) + chaves irmãs que sobrescrevem. Sem
        # expandir a lista, o passo não tinha uses:/with: no texto e
        # o checkout escapava do persist-credentials (sonda 18/12).
        m = re.match(
            r"^(\s*)-\s+<<\s*:\s*"
            r"(?:\*([A-Za-z0-9_-]+)|\[\s*(\*[A-Za-z0-9_-]+"
            r"(?:\s*,\s*\*[A-Za-z0-9_-]+)*)\s*\])\s*(?:#.*)?$",
            linha,
        )
        nomes_merge = (
            [m.group(2)] if m and m.group(2)
            else re.findall(r"\*([A-Za-z0-9_-]+)", m.group(3))
            if m else []
        )
        if m and nomes_merge and all(n in ancoras for n in nomes_merge):
            indent = len(m.group(1))
            irmas = []
            while i < len(linhas) and (
                not linhas[i].strip()
                or len(linhas[i]) - len(linhas[i].lstrip()) > indent
            ):
                irmas.append(linhas[i])
                i += 1
            uteis = [l for l in irmas if l.strip()]
            recuo = min(
                (len(l) - len(l.lstrip()) for l in uteis), default=indent + 2
            )
            excluir = {
                chave
                for l in uteis
                if len(l) - len(l.lstrip()) == recuo
                for chave in [_chave_de_entrada(l.strip())]
                if chave
            }
            tipo, valor = ancoras[nomes_merge[0]]
            if len(nomes_merge) > 1:
                saida.append(
                    f"{m.group(1)}- "
                    f"{{{inner_flow_lista(nomes_merge, excluir)}}}"
                )
            elif tipo == "bloco":
                emitidas, pulando = [], False
                for l in valor:  # type: ignore[union-attr]
                    if l.strip() and not l[0].isspace():
                        pulando = _chave_de_entrada(l.strip()) in excluir
                    if not pulando and l.strip():
                        emitidas.append(l)
                if emitidas:
                    saida.append(f"{m.group(1)}- {emitidas[0]}")
                    saida.extend(f"{m.group(1)}  {l}" for l in emitidas[1:])
                else:
                    saida.append(f"{m.group(1)}- {{}}")
            else:
                saida.append(
                    f"{m.group(1)}- "
                    f"{{{inner_flow(nomes_merge[0], excluir)}}}"
                )
            saida.extend(irmas)
            continue
        # Merge em flow: - {<<: *nome, resto} (resto sobrescreve);
        # lista idem: - {<<: [*a, *b], resto}.
        m = re.match(
            r"^(.*\{\s*)<<\s*:\s*"
            r"(?:\*([A-Za-z0-9_-]+)|\[\s*(\*[A-Za-z0-9_-]+"
            r"(?:\s*,\s*\*[A-Za-z0-9_-]+)*)\s*\])"
            r"\s*(?:,(.*))?\}\s*(#.*)?$",
            linha,
        )
        nomes_merge = (
            [m.group(2)] if m and m.group(2)
            else re.findall(r"\*([A-Za-z0-9_-]+)", m.group(3))
            if m else []
        )
        if m and nomes_merge and all(n in ancoras for n in nomes_merge):
            resto = (m.group(4) or "").strip()
            excluir = {
                chave
                for e in _dividir_topo(resto)
                for chave in [_chave_de_entrada(e)]
                if chave
            }
            inner = inner_flow_lista(nomes_merge, excluir)
            corpo = ", ".join(p for p in (inner, resto) if p)
            saida.append(f"{m.group(1)}{corpo}}}" + (f" {m.group(5)}" if m.group(5) else ""))
            continue
        # Alias de mapa dentro de sequência flow: steps: [*nome]
        def _troca(mm: re.Match) -> str:
            nome = mm.group(2)
            if nome not in ancoras:
                return mm.group(0)
            return f"{mm.group(1)}{{{inner_flow(nome, set())}}}"

        linha = re.sub(
            r"([\[,][ \t]*)\*([A-Za-z0-9_-]+)(?=[ \t]*[,\]])",
            _troca,
            linha,
        )
        saida.append(linha)
    return "\n".join(saida) + ("\n" if texto.endswith("\n") else "")


def _remover_chave_explicita_flow(texto: str) -> str:
    """`{? contents: write}` vira `{contents: write}` (idem `, ? run:`).

    Chave explícita em flow mapping é YAML válido e o parser entrega
    a chave simples ao GitHub, mas nenhuma régua textual casava o
    `? ` antes dela: write/write-all, uses: sem pin e interpolação
    em run: nessa forma escapavam inteiros (sonda 18/12, PyYAML).
    Só remove fora de aspas e com chave simples adiante — `?` dentro
    de escalar citado ("{? contents: write}" num name:/run:) é texto,
    não chave, e não pode virar violação inventada.
    """
    saida = []
    aspas = None
    i = 0
    while i < len(texto):
        ch = texto[i]
        if aspas:
            saida.append(ch)
            if aspas == '"' and ch == "\\" and i + 1 < len(texto):
                saida.append(texto[i + 1])
                i += 2
                continue
            if ch == aspas:
                if aspas == "'" and texto[i + 1 : i + 2] == "'":
                    saida.append("'")
                    i += 2
                    continue
                aspas = None
            i += 1
            continue
        if ch in "\"'":
            aspas = ch
            saida.append(ch)
            i += 1
            continue
        if ch == "?":
            anterior = "".join(saida).rstrip()
            m = re.match(r"[ \t]+(?=[\"']?[\w-]+[\"']?\s*:)", texto[i + 1 :])
            if anterior.endswith(("{", ",")) and m:
                i += 1 + m.end()
                continue
        saida.append(ch)
        i += 1
    return "".join(saida)


def decodificar_escapes_yaml(texto: str) -> str:
    """Normaliza formas YAML equivalentes antes de conferir.

    "\\u0063ontents": write, "\\u0072un": ... e "\\u0075ses": ... são
    YAML válido: o parser entrega contents/run/uses ao GitHub, mas o
    contrato textual não enxergava a chave e a forma escapava inteira.
    A forma longa "\\U00000072un" entrega a mesma chave e escapava do
    decodificador de 4 dígitos. Decodificar antes de conferir fecha a
    classe sem parser YAML. Escape fora do domínio Unicode (acima de
    U+10FFFF ou surrogate) não é escalar YAML válido: fica como está,
    sem lançar — quem reprova é o parser do GitHub, não este contrato.

    Mesma classe, outras grafias que o parser resolve igual (sonda
    com PyYAML): continuação de escalar entre aspas duplas
    ("wr\\<quebra>ite" é "write"; gatilho dobrado idem), chave
    explícita (? contents / : write e {? contents: write} em flow),
    tag (!!str write, !!str run:)
    e âncora/alias escalar (&w write + contents: *w; &r run +
    *r : echo ...). Sem normalizar, write/interpolação/gatilho
    nessas formas escapavam de todas as conferências. Alias sem
    âncora escalar declarada fica como está: uses: *x já reprova no
    pin e o parser do GitHub reprova alias indefinido.
    """

    def _chr(m: re.Match) -> str:
        codigo = int(m.group(1), 16)
        if codigo > 0x10FFFF or 0xD800 <= codigo <= 0xDFFF:
            return m.group(0)
        return chr(codigo)

    texto = re.sub(r"\\U([0-9a-fA-F]{8})", _chr, texto)
    texto = re.sub(r"\\u([0-9a-fA-F]{4})", _chr, texto)
    texto = re.sub(r"\\x([0-9a-fA-F]{2})", _chr, texto)
    # Continuação de aspas duplas: barra+quebra+indentação some e o
    # escalar continua colado ("wr\<quebra>  ite" -> "write").
    texto = re.sub(r"\\\r?\n[ \t]*", "", texto)
    # Chave explícita em duas linhas vira a forma simples:
    # "? contents\n: write" -> "contents: write" (idem - ? run).
    texto = re.sub(
        r"(?m)^([ \t]*(?:-[ \t]+)?)\?[ \t]+([^\n]+?)[ \t]*\r?\n[ \t]*:[ \t]?(.*)$",
        r"\1\2: \3",
        texto,
    )
    # Chave explícita em flow ({? contents: write}) antes de expandir
    # âncoras: o inner_flow da âncora também precisa da chave simples.
    texto = _remover_chave_explicita_flow(texto)
    texto = _expandir_ancoras_de_mapa(texto)
    # Âncora escalar declarada (&nome valor): alias em posição de
    # chave (*r : ...) ou de valor (contents: *w, {uses: *u}) resolve
    # para o escalar ancorado, como o parser entrega.
    ancoras = {}
    for m in re.finditer(
        r"(?<![\w-])&([A-Za-z0-9_-]+)[ \t]+(\"[^\"]*\"|'[^']*'|[^\s#,}]+)", texto
    ):
        if not m.group(2).startswith(("{", "[")):
            ancoras.setdefault(m.group(1), m.group(2))
    for nome, valor in ancoras.items():
        texto = re.sub(
            rf"\*{re.escape(nome)}(?=[ \t]*:)", lambda _m, v=valor: v, texto
        )
        texto = re.sub(
            rf"([:,][ \t]*)\*{re.escape(nome)}(?=[\s,}}#]|$)",
            lambda m, v=valor: m.group(1) + v,
            texto,
        )
    # Âncora e tag são metadado do nó, não o valor: &w write e
    # !!str write entregam "write"; !!str run: entrega a chave run.
    texto = re.sub(r"(?<![\w-])&[A-Za-z0-9_-]+[ \t]+", "", texto)
    texto = re.sub(r"(?<![\w-])(?:!![A-Za-z][\w-]*|!<[^>\s]+>)[ \t]+", "", texto)
    return texto


GATILHOS_PRIVILEGIADOS = ("pull_request_target", "workflow_run")


def tem_gatilho_privilegiado(texto: str) -> bool:
    """pull_request_target/workflow_run, inclusive com chave escapada.

    A busca crua (assertNotIn no texto) não via
    "pull_request_\\u0074arget": — chave entre aspas duplas com escape
    é YAML válido, o parser entrega pull_request_target ao GitHub e
    o workflow rodaria com segredos sobre código de fork sem
    reprovar. Decodificar antes, como nas demais conferências.
    """
    decodificado = decodificar_escapes_yaml(texto)
    return any(gatilho in decodificado for gatilho in GATILHOS_PRIVILEGIADOS)


def violacao_permissao(texto: str) -> bool:
    """Write em qualquer nível ou permissions amplo (read-all/write-all),
    já com escapes YAML decodificados."""
    decodificado = decodificar_escapes_yaml(texto)
    return bool(
        RE_PERMISSAO_WRITE.search(decodificado)
        or RE_PERMISSAO_AMPLA.search(decodificado)
    )


def tem_permissoes_contents_read(texto: str) -> bool:
    """Bloco top-level real `permissions:` com `contents: read`.

    Substring solta aceitava comentário ("# permissions:" seguido de
    "contents: read") como declaração — workflow sem permissão
    nenhuma passava no menor privilégio e valia o default do repo.
    Exige exatamente um `permissions:` no topo (duplicado: o parser
    ficaria com um deles, não necessariamente o conferido), fora de
    comentário, com contents: read no bloco ou em flow mapping.
    """
    linhas = decodificar_escapes_yaml(texto).splitlines()
    topos = [
        i
        for i, linha in enumerate(linhas)
        if re.match(r"""^["']?permissions["']?\s*:""", linha)
    ]
    if len(topos) != 1:
        return False
    resto = re.sub(
        r"""^["']?permissions["']?\s*:\s*""", "", linhas[topos[0]]
    ).strip()
    if resto.startswith("{"):
        return bool(
            re.search(
                r"""[{,]\s*["']?contents["']?\s*:\s*["']?read["']?\s*[,}]""",
                resto,
            )
        )
    if resto and not resto.startswith("#"):
        return False
    for linha in linhas[topos[0] + 1 :]:
        if not linha.strip() or linha.lstrip().startswith("#"):
            continue
        if not linha[0].isspace():
            break
        if re.match(
            r"""^\s+["']?contents["']?\s*:\s*["']?read["']?\s*(?:#.*)?$""",
            linha,
        ):
            return True
    return False
# Cabeçalho de bloco escalar YAML: | ou >, chomping +/- e dígito de
# indentação em qualquer ordem (|2, >-, |+2...), comentário opcional.
RE_BLOCO_ESCALAR = re.compile(r"^[|>](?:[+-]?\d|\d[+-]?|[+-])?\s*(#.*)?$")


# Passo em flow mapping: - {run: "echo ..."} / - {name: x, run: ...}.
# É YAML válido que o GitHub executa igual ao bloco; sem isto a
# interpolação dentro do flow escapava inteira do contrato.
RE_RUN_FLOW = re.compile(
    r"""[{,]\s*["']?run["']?\s*:\s*("[^"]*"|'[^']*'|[^,}]+)"""
)


def linhas_de_run(texto: str) -> list[str]:
    """Linhas de comando dos blocos run: (inline ou bloco |/>).

    A chave aceita as formas YAML equivalentes (`run:`, `run :`,
    `"run":`, `- run:` como primeira chave do item de sequência):
    forma que o parser não enxerga é interpolação de contexto
    escondida do contrato, não estilo. Escalar inline (plain ou entre
    aspas) que continua em linha mais indentada que a chave também é
    comando — a continuação escapava e o ${{ }} ia junto. Passo em
    flow mapping (- {run: ...}, inclusive aberto em várias linhas)
    também é comando.
    """
    texto = decodificar_escapes_yaml(texto)
    comandos = []
    indent_run = None
    flow_aberto = False
    for linha in texto.splitlines():
        if flow_aberto:
            comandos.append(linha)
            if "}" in linha:
                flow_aberto = False
            continue
        if indent_run is not None:
            if linha.strip() and len(linha) - len(linha.lstrip()) <= indent_run:
                indent_run = None
            else:
                comandos.append(linha)
                continue
        if not linha.lstrip().startswith("#"):
            mf = RE_RUN_FLOW.search(linha)
            # '#' antes da chave: comentário (ou texto citado), não passo.
            if mf and "#" not in linha[: mf.start()]:
                comandos.append(mf.group(1))
                # Flow que não fecha na linha: o valor continua nas
                # seguintes até o '}' — a interpolação pode estar lá.
                if linha.count("{") > linha.count("}"):
                    flow_aberto = True
                continue
            # Valor do flow só na linha seguinte (- {run: \n "echo
            # ${{ ... }}"}): YAML válido que o GitHub executa, mas sem
            # valor na linha da chave o RE_RUN_FLOW não casava e a
            # interpolação escapava inteira (sonda 18/12, PyYAML).
            mv = re.search(
                r"""[{,]\s*["']?run["']?\s*:\s*(?:#.*)?$""", linha
            )
            if mv and "#" not in linha[: mv.start()]:
                flow_aberto = True
                continue
        m = re.match(r"""^(\s*(?:-\s+)?)["']?run["']?\s*:\s*(.*)$""", linha)
        if m:
            resto = m.group(2).strip()
            # Coluna da chave: conteúdo/continuação do escalar é o que
            # está mais indentado que ela; chave irmã encerra.
            indent_run = len(m.group(1))
            if RE_BLOCO_ESCALAR.match(resto):
                pass
            elif resto and not resto.startswith("#"):
                comandos.append(resto)
            # resto vazio/comentário: o escalar pode vir na linha
            # seguinte indentada; sem ela, a próxima chave irmã fecha.
    return comandos


def expressoes_em_run(texto: str) -> list[str]:
    """Expressões ${{ }} dos comandos run:, já sem espaços das pontas.

    A busca é sobre as linhas juntas, não linha a linha: expressão
    multilinha (${{ fecha numa linha, o contexto vem na seguinte) é
    YAML/GitHub válido e escapava da regex por linha — injeção de
    script com quebra de linha passava no contrato (sonda 17/12).
    """
    return [
        expr.strip()
        for expr in re.findall(r"\$\{\{\s*([^}]+)\}\}", "\n".join(linhas_de_run(texto)))
    ]


def usos_de_action(texto: str) -> list[str]:
    """Valores de uses: nas formas YAML equivalentes.

    `"uses":`, `uses :`, `- uses:` e valor entre aspas escapavam da
    regex `uses:\\s*(\\S+)` e a action por tag passava sem pin.
    Passo em flow mapping (- {uses: ...}) idem: o GitHub executa e
    o parser não via a action. Valor do flow só na linha seguinte
    (- {uses: \\n actions/checkout@v4}) idem (sonda 18/12, PyYAML):
    a busca por linha não casava, a action por tag escapava do pin
    e o checkout escapava da conta de persist-credentials.
    """
    texto = decodificar_escapes_yaml(texto)
    bloco = []
    spans_valor = []
    for m in re.finditer(
        r"""(?m)^\s*(?:-\s+)?["']?uses["']?\s*:\s*["']?([^\s"',}\]]+)["']?\s*(?:#.*)?$""",
        texto,
    ):
        bloco.append(m.group(1))
        spans_valor.append(m.span(1))
    flow = []
    # \s* atravessa a quebra: o valor pode vir na linha seguinte.
    for m in re.finditer(
        r"""[{,]\s*["']?uses["']?\s*:\s*(?:#[^\n]*\n\s*)?["']?([^\s"',}]+)""",
        texto,
    ):
        # Comentário antes da chave na linha dela não é passo; valor
        # já capturado pela forma em bloco (uses: no início da linha
        # seguinte a uma vírgula do flow) não entra duas vezes.
        inicio_linha = texto.rfind("\n", 0, m.start()) + 1
        if "#" in texto[inicio_linha : m.start()]:
            continue
        if any(
            m.start(1) < fim and inicio < m.end(1)
            for inicio, fim in spans_valor
        ):
            continue
        flow.append(m.group(1))
    return bloco + flow


def contar_persist_credentials_false(texto: str) -> int:
    """Linhas reais de persist-credentials: false (chave/valores com
    aspas contam; menção em comentário não — contar texto solto
    deixava um comentário inflar a conta e cobrir checkout sem a
    chave)."""
    texto = decodificar_escapes_yaml(texto)
    total = len(
        re.findall(
            r"""(?m)^\s*["']?persist-credentials["']?\s*:\s*["']?false["']?\s*(?:#.*)?$""",
            texto,
        )
    )
    # Forma flow (with: {persist-credentials: false}) vale igual no
    # GitHub; não contar reprovava o checkout correto. Comentário
    # segue sem contar: '#' antes da chave na linha descarta.
    for linha in texto.splitlines():
        if linha.lstrip().startswith("#"):
            continue
        for m in re.finditer(
            r"""[{,]\s*["']?persist-credentials["']?\s*:\s*["']?false["']?\s*[,}]""",
            linha,
        ):
            if "#" not in linha[: m.start()]:
                total += 1
    return total


# Primeira chave de um passo (item da lista steps:). Outras listas do
# workflow (paths:, schedule:) não começam com chave de passo.
RE_INICIO_PASSO = re.compile(
    r"""^(\s*)(?:-\s+(?:\{|["']?(?:name|id|if|uses|run|env|with|shell"""
    r"""|working-directory|continue-on-error|timeout-minutes)["']?\s*:)"""
    # Elemento flow de steps: [ ... ] aberto em várias linhas:
    # "{uses: ...}," sem "- " também é passo executado.
    r"""|\{\s*["']?(?:name|id|if|uses|run)["']?\s*:)"""
)
# Atribuição da chave com qualquer valor: o veredito é o da última,
# não "existe um false em algum lugar" (duplicada false->true fica
# com o true no parser e o token persiste).
RE_PERSIST_ATRIB = re.compile(
    r"""["']?persist-credentials["']?\s*:\s*(?:["']?(false|true)["']?|([^\s,}\]#]+))?"""
)


def _ultimo_persist(segmento: str, profundidade_direta: int) -> bool | None:
    """Veredito da última atribuição direta de persist-credentials.

    Direta = na profundidade do mapa do `with:`; aninhada num mapa
    filho (with: {foo: {persist-credentials: false}}) não chega à
    action. None = nenhuma atribuição direta no segmento.
    """
    veredito = None
    for m in RE_PERSIST_ATRIB.finditer(segmento):
        antes = segmento[: m.start()]
        if "#" in antes:
            continue
        profundidade = 0
        aspas = None
        for ch in antes:
            if aspas:
                if ch == aspas:
                    aspas = None
            elif ch in "\"'":
                aspas = ch
            elif ch in "{[":
                profundidade += 1
            elif ch in "}]":
                profundidade -= 1
        if profundidade == profundidade_direta:
            veredito = m.group(1) == "false"
    return veredito


def _persist_no_with(linhas: list[str]) -> bool:
    """persist-credentials: false no `with:` efetivo do passo.

    Em `env:`, aninhado num mapa do `with:` ou solto no passo a
    chave não chega à action: o token continua persistido. Flow
    (with: {persist-credentials: false}, inclusive aberto em várias
    linhas) e bloco contam igual. Chave duplicada fica com a última
    ocorrência no parser (sonda 18/12, PyYAML): persist-credentials
    false e depois true, ou um segundo `with:` sem a chave, deixava
    o token persistido com o contrato aprovando pelo false textual
    anterior — cada `with:` novo zera o veredito e cada atribuição
    direta o sobrescreve.
    """
    # Coluna da chave uses: em bloco: `with:` do passo está na mesma
    # coluna; `with:` mais fundo é de env:/mapa filho, não do passo.
    coluna_uses = None
    for linha in linhas:
        mu = re.match(
            r"""^(\s*(?:-\s+)?)["']?uses["']?\s*:""", linha
        )
        if mu:
            coluna_uses = len(mu.group(1))
            break
    veredito = False
    indent_with = None
    indent_filho = None
    profundidade_flow = 0
    for linha in linhas:
        if not linha.strip() or linha.lstrip().startswith("#"):
            continue
        indent = len(linha) - len(linha.lstrip())
        profundidade_antes = profundidade_flow
        aspas = None
        for ch in linha:
            if aspas:
                if ch == aspas:
                    aspas = None
            elif ch in "\"'":
                aspas = ch
            elif ch == "#":
                break
            elif ch == "{":
                profundidade_flow += 1
            elif ch == "}":
                profundidade_flow -= 1
        if indent_with is not None:
            if indent <= indent_with:
                indent_with = None
                indent_filho = None
            else:
                if indent_filho is None:
                    indent_filho = indent
                if indent == indent_filho:
                    ultimo = _ultimo_persist(linha.strip(), 0)
                    if ultimo is not None:
                        veredito = ultimo
                continue
        # Passo em flow mapping: - {uses: ..., with: {persist-...}}.
        # Com uses: em bloco, flow `with:` na linha é de env:/filho.
        if coluna_uses is None:
            inicios = [
                mf
                for mf in re.finditer(
                    r"""[{,]\s*["']?with["']?\s*:\s*\{""", linha
                )
                if "#" not in linha[: mf.start()]
            ]
            if inicios:
                for mf in inicios:
                    # Só `with:` do nível do passo: primeira chave
                    # ({with:) ou após vírgula nesse nível; dentro
                    # de env: {with: ...} está um nível abaixo. A
                    # profundidade acumula entre linhas do flow
                    # aberto (valor do uses: na linha seguinte).
                    antes = linha[: mf.start()]
                    profundidade = (
                        profundidade_antes
                        + antes.count("{")
                        - antes.count("}")
                    )
                    if linha[mf.start()] == "{" and profundidade != 0:
                        continue
                    if linha[mf.start()] == "," and profundidade != 1:
                        continue
                    resto = linha[mf.end() :]
                    veredito = _ultimo_persist(resto, 0) or False
                    if "}" not in resto:
                        indent_with = indent
                        indent_filho = None
                continue
        m = re.match(r"""^(\s*(?:-\s+)?)["']?with["']?\s*:\s*(.*)$""", linha)
        if m and (coluna_uses is None or len(m.group(1)) == coluna_uses):
            resto = m.group(2).strip()
            # `with:` novo sobrescreve o anterior inteiro, mesmo sem
            # a chave: o veredito anterior não vale mais.
            veredito = False
            if resto.startswith("{"):
                veredito = _ultimo_persist(resto, 1) or False
            if not resto or resto.startswith(("#", "{")):
                # Coluna da chave with: (o "- " do item conta como
                # indentação dela); conteúdo do bloco/flow é o que
                # está mais indentado que ela. Flow fechado na linha
                # não abre bloco: a linha seguinte é chave irmã.
                if not (resto.startswith("{") and "}" in resto):
                    indent_with = len(m.group(1))
                    indent_filho = None
    return veredito


def checkouts_sem_persist_credentials_false(texto: str) -> int:
    """Quantos passos de checkout não declaram a chave no próprio with:.

    A conta global (contar_persist_credentials_false == nº de
    checkouts) não associa chave a passo: persist-credentials: false
    no with: de outra action — ou num env: — cobria um checkout sem
    a chave e o token ficava no .git/config para o código do PR ler.
    """
    linhas = decodificar_escapes_yaml(texto).splitlines()
    passos: list[list[str]] = []
    atual: list[str] | None = None
    indent_atual = 0
    for linha in linhas:
        # steps: [{uses: ...}] numa linha só: a lista flow inteira é
        # passo(s) sem "- "; sem isto o checkout expandido de alias
        # em sequência flow não entrava na conta.
        if re.search(r"""["']?steps["']?\s*:\s*\[""", linha):
            atual = [linha]
            indent_atual = len(linha) - len(linha.lstrip())
            passos.append(atual)
            continue
        m = RE_INICIO_PASSO.match(linha)
        if m:
            atual = [linha]
            indent_atual = len(m.group(1))
            passos.append(atual)
            continue
        if atual is None:
            continue
        if linha.strip() and len(linha) - len(linha.lstrip()) <= indent_atual:
            atual = None
            continue
        atual.append(linha)
    sem_chave = 0
    for passo in passos:
        bloco = "\n".join(passo)
        if any(uso.startswith("actions/checkout@") for uso in usos_de_action(bloco)):
            if not _persist_no_with(passo):
                sem_chave += 1
    return sem_chave


# if: legítimo nos workflows atuais, e só ele: resumo/artefato roda
# mesmo com gate vermelho (always) e o pipeline-geo só instala quando
# arquivo geo muda. Qualquer outro if: é desligamento até prova em
# contrário — afrouxar exige declarar a forma aqui, com motivo.
IFS_DECLARADOS = {
    "always()",
    "${{ always() }}",
    "steps.geo.outputs.rodar == 'true'",
    '${{ steps.geo.outputs.rodar == \'true\' }}',
}

# Comando de gate por workflow: a linha inteira declarada tem de
# existir como comando de run: (linha de bloco ou run: direto), não
# como comentário/echo/menção. Prefixo não basta: argumento a mais
# muda a semântica do gate (`check_docs.py --help`,
# `unittest discover --help` e `package_world.py --help` saem 0
# sem conferir nada, sonda 18/12) e argumento trocado idem
# (--root/--shard/-s fora do declarado). Argumento novo legítimo
# entra aqui, declarado, como if:/shell: já exigem.
# A lista é TODOS os passos de prova/preparo, não só os principais:
# slice_provenance/validar_contratos/authored_streets --check/
# validate_registry/compileall, as CLIs --help, o pipeline-geo
# (pip/import/CLI), o git lfs pull + py_compile do package e o
# npm ci + ci-resumo do lab podiam sumir ou virar `true` com o
# contrato verde — gate presente no papel, prova apagada em
# silêncio (sonda 18/12). Fora da lista só o que não prova nada
# (node --version), o bloco que apaga a credencial do checkout
# (contrato próprio em test_checkout_nao_persiste_token; declarar
# a linha do unset aqui a reprovaria pelo `|| true` legítimo dela)
# e o filtro geo (régua do git -z + if: declarado). Comando
# repetido na tupla exige o mesmo nº de ocorrências: apagar o
# npm ci de um job só não pode passar pelo do outro job.
COMANDOS_DE_GATE = {
    "validate-python.yml": (
        "python -P -m compileall -q tools tests",
        "python tools/docs/check_docs.py",
        'python -P tools/docs/rodar_unittest_conferido.py -s tests -p "test_*.py"',
        "python tools/runtime/slice_provenance.py",
        "python tools/world/package_authored_network.py "
        "--root . --verify-manifest",
        "python tools/world/authored_streets.py --root . --check",
        # Gate de todos os JSON versionados: linha inteira, sem
        # heredoc (corpo esvaziável era o resíduo declarado).
        "python tools/docs/check_json_versionados.py --root .",
        "python tools/references/validate_registry.py --root .",
        "python tools/runtime/validar_contratos.py --root .",
        "python tools/runtime/validar_proveniencia.py --root .",
        "python tools/aleph/inspect_capture.py --help >/dev/null",
        "python tools/references/register_media.py --help >/dev/null",
        "python tools/references/reference_gaps.py --help >/dev/null",
        "python tools/references/import_commons.py --help >/dev/null",
        "python tools/references/build_gallery.py --help >/dev/null",
        "python tools/georef/solve_osm_blender_fit.py --help >/dev/null",
        "python tools/world/extract_osm_structure.py --help >/dev/null",
        "python tools/world/audit_osm_topology.py --help >/dev/null",
        "python tools/world/build_blender_structure_reference.py "
        "--help >/dev/null",
        "python tools/world/compare_scene_reference_alignment.py "
        "--help >/dev/null",
        "python tools/world/run_structural_pipeline.py --help >/dev/null",
        "python tools/terrain/audit_dem.py --help >/dev/null",
        "python tools/terrain/compare_dem_osm_coverage.py "
        "--help >/dev/null",
        "python tools/terrain/audit_road_profiles.py --help >/dev/null",
        "python tools/terrain/fit_dem_blender_vertical.py "
        "--help >/dev/null",
        "python tools/terrain/analyze_vertical_domains.py "
        "--help >/dev/null",
        # pipeline-geo: instalar o manifesto pinado e provar que as
        # ferramentas geo carregam é a prova inteira do job.
        "python -P -m pip install -r tools/requirements-pipeline.txt",
        "python -P -c \"import numpy, shapely, rasterio, PIL, "
        "mapbox_earcut, scipy; print('numpy', numpy.__version__); "
        "print('shapely', shapely.__version__); "
        "print('rasterio', rasterio.__version__); "
        "print('Pillow', PIL.__version__); "
        "print('mapbox-earcut', mapbox_earcut.__version__); "
        "print('scipy', scipy.__version__)\"",
        "python tools/world/build_coast.py --help >/dev/null",
        "python tools/world/audit_terrain_coast.py --help >/dev/null",
        "python tools/runtime/build_foundation_runtime.py "
        "--help >/dev/null",
        "python -P -m py_compile "
        "tools/terrain/build_coastal_dem_grid_b48.py "
        "tools/terrain/build_coastal_integrated_surface_b52.py "
        "tools/terrain/refine_coastal_seam_b53.py "
        "tools/terrain/refine_coastal_road_platform_b54.py "
        "tools/terrain/refine_manoel_vitorino_crossfall_b55.py",
    ),
    "validate-runtime.yml": (
        "python3 ../../tools/docs/check_docs.py --root ../..",
        # Um por job (rapido/pesados): a multiplicidade é o contrato.
        "npm ci",
        "npm ci",
        "npm run check",
        "node scripts/run-tests.mjs --rapidos "
        "--json=tempos-rapidos.json",
        "node scripts/validar-manifesto.mjs",
        "node scripts/ci-resumo.mjs tempos-rapidos.json",
        # Denominador do shard faz parte do comando de gate: trocar
        # /3 por /1 junto com a matriz estreitada não pode virar
        # cobertura menor com o prefixo presente.
        "node scripts/run-tests.mjs --pesados "
        "--shard=${{ matrix.shard }}/3 "
        "--json=tempos-pesados-${{ matrix.shard }}.json",
        "node scripts/ci-resumo.mjs "
        "tempos-pesados-${{ matrix.shard }}.json",
    ),
    "package-validation.yml": (
        "git lfs pull --include=\"blender/"
        "salvador_lacerda_r30b30_conexao_real_recorte.blend,"
        "prototypes/threejs-water-lab/public/assets/city/"
        "salvador_lacerda_mvp_r30a11_full.glb\"",
        "python -P -m py_compile tools/runtime/package_world.py "
        "tools/runtime/validate_release_assets.py "
        "tests/test_validate_release_assets.py",
        'python -P tools/docs/rodar_unittest_conferido.py -s tests -p '
        '"test_validate_release_assets.py"',
        "python tools/runtime/package_world.py "
        "--sem-onibus --strict-budget",
        "python tools/runtime/validate_release_assets.py",
    ),
    "seguranca.yml": ("python3 tools/docs/check_tamanho_repo.py",),
}

# working-directory legítimo, e só ele: a CI do lab roda os gates
# dentro do protótipo (defaults.run). Qualquer outro valor — no
# defaults, no job ou no passo — roda o comando fora da árvore que
# ele declara testar (unittest em docs/ descobre 0 testes e sai 0).
DIRETORIOS_DECLARADOS = {
    "validate-runtime.yml": ("prototypes/threejs-water-lab",),
}

# Caminhos centrais do paths: de cada workflow com filtro. A régua
# de gatilho só exigia push/pull_request presentes e sem filtro
# além do paths: — remover `tools/**/*.py`/`tests/**/*.py` dos dois
# blocos (ou o lab do runtime, ou tools/runtime do package) passava
# verde e o gate nunca mais disparava pela mudança que ele prova
# (sonda 18/12: mutação nos três workflows, violações []). Os
# caminhos de entrada específicos já têm contagem própria nos
# testes de disparo; estes são o núcleo sem o qual o workflow é
# papel. Cada um tem de estar nos dois blocos (push e PR).
CAMINHOS_DE_GATILHO_DECLARADOS = {
    "validate-python.yml": (
        "tools/**/*.py",
        "tests/**/*.py",
        ".github/workflows/**",
    ),
    "validate-runtime.yml": (
        "prototypes/threejs-water-lab/**",
        ".github/workflows/validate-runtime.yml",
    ),
    "package-validation.yml": (
        "tools/runtime/**",
        "tools/docs/rodar_unittest_conferido.py",
        ".github/workflows/package-validation.yml",
    ),
}


def _violacoes_matriz_shard(linhas: list[str], comandos: tuple) -> list[str]:
    """Matriz do shard tem de particionar a seleção inteira.

    O denominador vem do comando de gate declarado
    (--shard=${{ matrix.shard }}/3): a matriz precisa gerar
    exatamente os shards 1..3, uma vez cada. `shard: [1]`,
    `[1, 1, 1]` e `exclude:` removendo 2/3 rodavam o comando
    presente sobre só parte dos pesados e saíam verdes (sonda
    18/12); dimensão extra vazia (`extra: []`) zera as
    combinações pelo mesmo caminho. Forma fora do bloco
    declarado (flow, alias) reprova fechado até ser declarada
    aqui — não é lida como matriz conferida.
    """
    denominadores = {
        int(m.group(1))
        for comando in comandos
        for m in re.finditer(
            r"--shard=\$\{\{\s*matrix\.shard\s*\}\}/(\d+)", comando)
    }
    if not denominadores:
        return []
    if len(denominadores) != 1:
        return [
            "denominadores de shard divergentes nos comandos de "
            f"gate: {sorted(denominadores)}"]
    esperado = list(range(1, denominadores.pop() + 1))
    violacoes = []
    limpo = "\n".join(linhas)
    # include/exclude reescrevem as combinações depois da matriz:
    # exclude remove shard declarado; include pode acrescentar
    # combinação fora do denominador. Nenhum workflow real usa.
    for chave in ("include", "exclude"):
        if re.search(
                rf"""(?:^\s*(?:-\s+)?|[{{,]\s*)["']?{chave}["']?\s*:""",
                limpo, flags=re.MULTILINE):
            violacoes.append(
                f"matrix.{chave}: altera as combinações do shard "
                "sem declaração")
    # Um único strategy/matrix no workflow do shard: duplicado, o
    # parser fica com o último e o bloco conferido pode não ser o
    # que roda.
    for chave in ("strategy", "matrix"):
        ocorrencias = len(re.findall(
            rf"""(?:^\s*|[{{,]\s*)["']?{chave}["']?\s*:""",
            limpo, flags=re.MULTILINE))
        if ocorrencias != 1:
            violacoes.append(
                f"matriz de shard: esperado exatamente um bloco "
                f"{chave}:, achei {ocorrencias}")
    matrizes = []
    for i, linha in enumerate(linhas):
        m = re.match(r"""^(\s*)["']?matrix["']?\s*:\s*(.*)$""", linha)
        if m:
            resto = re.split(r"\s#", m.group(2), maxsplit=1)[0].strip()
            matrizes.append((i, len(m.group(1)), resto))
    if len(matrizes) != 1:
        return violacoes
    indice, indent_matrix, resto = matrizes[0]
    if resto:
        violacoes.append(
            "matriz de shard fora do bloco declarado "
            f"(matrix: {resto!r}); declarar a forma no contrato")
        return violacoes
    filhos = []
    indent_filho = None
    for j in range(indice + 1, len(linhas)):
        linha = linhas[j]
        if not linha.strip():
            continue
        indent = len(linha) - len(linha.lstrip())
        if indent <= indent_matrix:
            break
        if indent_filho is None:
            indent_filho = indent
        if indent == indent_filho:
            m = re.match(
                r"""^\s*["']?([\w-]+)["']?\s*:\s*(.*)$""", linha)
            filhos.append(
                (j, m.group(1) if m else None,
                 m.group(2) if m else ""))
    nomes = [nome for _, nome, _ in filhos]
    if nomes != ["shard"]:
        violacoes.append(
            f"matriz de shard: dimensões {nomes} != ['shard'] "
            "(dimensão extra pode zerar/multiplicar combinações)")
        return violacoes
    j, _, resto = filhos[0]
    resto = re.split(r"\s#", resto, maxsplit=1)[0].strip()
    brutos: list[str | None] = []
    if resto.startswith("["):
        texto_lista = resto
        k = j
        while "]" not in texto_lista and k + 1 < len(linhas):
            k += 1
            texto_lista += " " + linhas[k].strip()
        m = re.match(r"^\[(.*)\]\s*$", texto_lista)
        if m:
            brutos = [parte.strip() for parte in m.group(1).split(",")
                      if parte.strip()]
        else:
            brutos = [None]
    elif resto:
        brutos = [resto]
    else:
        indent_shard = len(linhas[j]) - len(linhas[j].lstrip())
        for linha in linhas[j + 1:]:
            if not linha.strip():
                continue
            indent = len(linha) - len(linha.lstrip())
            if indent <= indent_shard:
                break
            m = re.match(r"^\s*-\s+(.+?)\s*$", linha)
            brutos.append(
                re.split(r"\s#", m.group(1), maxsplit=1)[0].strip()
                if m else None)
    valores = []
    for bruto in brutos:
        texto_valor = bruto.strip().strip("\"'") if bruto else ""
        valores.append(
            int(texto_valor) if re.fullmatch(r"\d+", texto_valor)
            else None)
    if (len(valores) != len(esperado) or None in valores
            or sorted(v for v in valores if v is not None) != esperado):
        violacoes.append(
            f"matriz de shard {valores} não particiona a seleção "
            f"inteira {esperado} (cobertura cortada em silêncio)")
    return violacoes


def violacoes_gate_desligado(texto: str, comandos: tuple = (),
                             diretorios_declarados: tuple = (),
                             caminhos_declarados: tuple = ()) -> list[str]:
    """Gate que parece ligado sem rodar reprova nomeado.

    Sonda 18/12: `if: false` no job validation, `continue-on-error`
    no rapido, `needs:` no pesados, job package duplicado desligado
    no fim do arquivo e unittest trocado por `true # ...` passavam
    verdes em todos os contratos — só seguranca.yml tinha essa
    conferência (test_gitleaks_gate.py). O parser fica com a última
    chave/job duplicado, então duplicata também é desligamento.

    Sonda seguinte: o comando podia estar presente e o workflow
    nunca disparar — remover push/pull_request do `on:` (só
    workflow_dispatch/schedule) ou filtrar push por
    `branches: [nunca]` / PR por `types: [closed]` passava verde
    nos três workflows com paths:. Presença de comando não basta:
    gatilho push/PR real, sem filtro além do paths: declarado,
    é o contrato (seguranca.yml já exigia isso no gate próprio).

    Sonda seguinte: o comando disparava e mesmo assim não rodava —
    `shell: true {0}` em defaults.run (ou no job/passo) troca o
    interpretador de todo run: pelo `true`, que ignora o arquivo
    do script ({0}) e sai 0. Mutação nos 4 workflows passava
    verde nos 33 testes deste contrato. Nenhum workflow real
    declara shell: (o padrão do runner é o declarado), então
    shell: em qualquer nível reprova até ser declarado aqui.

    Sonda seguinte: o comando dos pesados rodava, mas só sobre
    parte da seleção — `shard: [1]`, `[1, 1, 1]` e `exclude:`
    removendo os shards 2/3 passavam verdes, porque só a presença
    do comando era conferida. A matriz tem de particionar a
    seleção inteira do denominador declarado no comando.

    Sonda seguinte: o comando rodava inteiro, mas sobre outro
    código — `ref: main`, `repository: outro/repo`, `path: sub`
    ou `sparse-checkout: docs` no `with:` do actions/checkout
    passavam verdes nos 4 workflows. O workflow do PR dispara,
    o checkout traz a main/outro repo/subárvore e o gate aprova
    código que não é o da mudança. Nenhum workflow real declara
    essas chaves no checkout (o padrão é o commit do evento),
    então qualquer uma reprova até ser declarada aqui.

    Sonda seguinte: o comando rodava sobre o código certo, mas
    quem respondia por `python`/`npm`/`node` era um stub —
    `env:` com BASH_ENV (funções que sombreiam o comando, lidas
    mesmo com --norc), PATH (executável stub na frente),
    PYTHONPATH (pacote unittest stub) ou NODE_OPTIONS
    (--require que neutraliza process.exit) passava verde nos
    4 workflows, idem escrever em $GITHUB_ENV/$GITHUB_PATH num
    passo anterior. É o irmão do shell: trocado, pela via do
    ambiente. Nenhum workflow real declara essas chaves (os
    env: reais são BASE_SHA e GITLEAKS_*), então qualquer uma
    reprova até ser declarada aqui.

    Sonda seguinte: o stub nem precisava de env: — dentro do
    próprio bloco run:, antes do comando de gate, função
    `python() { return 0; }` sombreia o interpretador, `exec
    true` substitui o shell, `trap 'exit 0' EXIT` troca o exit
    do passo, `if false; then` em volta e heredoc aberto tornam
    o comando texto inalcançável, e `set +ex`/`set -x +e`
    desligam o errexit fora da forma `set +e` conferida (idem
    `set +o pipefail` com `cmd | true`). Tudo passava verde e
    saía 0 no bash -eo pipefail do runner com o gate vermelho
    (sonda 18/12, controles rc=1). Linha anterior que neutraliza
    o comando reprova nomeada; nenhum bloco real usa essas
    formas antes de um gate.

    Sonda seguinte: o comando rodava no diretório errado ou nem
    era chamado — `working-directory: docs` no passo/defaults do
    unittest (discover acha 0 testes, rc=0), `cd /tmp`/`pushd`
    antes dele no bloco e gate dentro de função definida e nunca
    chamada passavam verdes. Diretório só o declarado por
    workflow (o do lab); cd/pushd antes do gate e gate dentro de
    corpo de função reprovam até serem declarados aqui — chamada
    posterior não é prova textual de execução.

    Sonda seguinte: o filtro que decide se o job geo roda lia
    `git diff --name-only` em texto — nome não-ASCII sai cotado
    pelo git ("tools/terrain/caf\\303\\251.py"), o `^` do grep não
    casa e arquivo geo novo pulava o pipeline-geo em silêncio
    (rodar=false com a mudança geo no diff, sonda 18/12). Lista
    de nomes do git que alimenta decisão exige -z +
    core.quotepath=false (e grep -z, p/ o ^ ancorar no registro
    e quebra de linha no nome não injetar caminho).

    Sonda seguinte: a presença era conferida por prefixo, então
    argumento a mais mudava a semântica sem desligar o texto —
    `check_docs.py --help`, `unittest discover --help`,
    `package_world.py --help` e `check_tamanho_repo.py --help`
    passavam verdes nos 4 workflows e saem 0 sem conferir nada
    (argparse). O comando declarado é a linha inteira: sufixo de
    argumento não declarado reprova nomeado (operador de shell
    segue na régua própria: ||/;/& engole, pipe sem pipefail
    engole, &&/redirecionamento preservam o exit).

    Sonda seguinte: a lista declarada era só os gates principais —
    os demais passos de prova/preparo (slice_provenance,
    validar_contratos, authored_streets --check, validate_registry,
    compileall, CLIs --help, pipeline-geo inteiro, git lfs pull,
    py_compile do package, npm ci e ci-resumo do lab) podiam sumir
    ou virar `true`/`--help` com o contrato verde, e apagar o
    npm ci de um job passava pelo do outro (a presença parava na
    primeira ocorrência). A lista agora é todos os passos de
    prova/preparo e cada ocorrência é conferida, com a
    multiplicidade declarada na tupla.

    Sonda seguinte: a lista de env: que sombreia não tinha o
    redirecionamento de configuração nem a função exportada —
    `env: HOME: .github/stub` (o .npmrc de lá declara
    script-shell=/bin/true e `npm run check` sai 0 sem rodar
    validate/build) e `'BASH_FUNC_python3%%': '() { return 0; }'`
    (o bash importa a função do ambiente mesmo com --norc e o
    gate python3 sai 0) passavam verdes nos 4 workflows, com
    rc=0 conferido localmente contra controle rc=1. HOME e os
    irmãos de config (XDG_CONFIG_HOME, npm_config_userconfig/
    globalconfig) e BASH_FUNC_* reprovam até serem declarados.

    Sonda seguinte: a régua de env era por nome exato em
    minúsculas, mas o npm lê npm_config_* sem distinguir caixa
    (NPM_CONFIG_USERCONFIG/SCRIPT_SHELL conferidos localmente
    com `npm config get`) e o registry nem estava na lista —
    `npm_config_registry`/`PIP_INDEX_URL` apontando p/ índice
    de fora faziam `npm ci`/`pip install` baixar pacote stub
    com o contrato verde nos 4 workflows. npm_config_* em
    qualquer caixa e PIP_* reprovam até serem declarados.

    Sonda seguinte: a neutralização antes do gate só era lida na
    forma literal no início da linha — `builtin set +e`,
    `command set +e`, `{ set +e; }`, `if true; then set +e; fi`,
    `eval 'set +e'`/`eval 'python() { return 0; }'`,
    `. tools/stub.sh`/`source` (o arquivo define função/set),
    `PATH=/tmp/stub:$PATH`/`export PATH=...` e
    `hash -p /bin/true python` (stub responde pelo interpretador,
    irmão do env: sombreando), `exit 0` indentado dentro de
    `if true`/`true && exit 0`, `command exec true` e gate
    dentro de `for i in; do` (lista vazia) ou de ramo de `case`
    passavam verdes e saíam rc=0 no bash -eo pipefail com o
    gate vermelho (sonda 18/12, controles rc=1). Separador/
    prefixo não muda a semântica: a régua lê a forma depois de
    `;`/`&&`/`{`/`then`/`do` e com `builtin`/`command`, e
    eval/source/hash -p/atribuição de variável-sombra antes do
    gate reprova até ser declarado (nenhum bloco real usa).

    Sonda seguinte: o ambiente inteiro podia ser trocado sem
    tocar comando, shell: nem env: — `container: imagem-stub`
    no job (a imagem responde por python3/npm no PATH dela,
    stub sai 0), `runs-on: [self-hosted, stub]` (máquina de
    fora responde pelos comandos) e `github-server-url:`/
    `token:`/`ssh-key:` no checkout (outro servidor/credencial
    traz outro código, irmão do repository:) passavam verdes
    nos 4 workflows. Nenhum workflow real declara container:
    nem essas chaves do checkout, e todo runs-on: real é
    ubuntu-latest; qualquer desvio reprova até ser declarado.

    Sonda seguinte: o contêiner irmão escapava da régua do
    `container:` — `services:` com imagem externa sem pin
    (código de fora rodando ao lado do job, fora do contrato
    de pin por SHA das actions), inclusive com `volumes:`
    montando caminho do host e `options: --privileged`,
    passava verde nos 4 workflows. Nenhum workflow real
    declara services:; incluí-lo exige declarar imagem
    pinada por digest e volumes/opções aqui.

    Sonda seguinte: a lista de env: que injeta biblioteca só
    nomeava LD_PRELOAD/LD_LIBRARY_PATH e dois DYLD_* —
    `env: LD_AUDIT: .github/stub.so` carrega código do repo
    em todo comando dinâmico do job (construtor da .so sai 0
    antes do main: python3/node do gate vermelho saíam 0
    localmente, controle rc=1) e passava verde nos 4
    workflows. Idem config do git pela via do ambiente:
    GIT_CONFIG_PARAMETERS/KEY_0/VALUE_0 (só COUNT/GLOBAL/
    SYSTEM estavam na lista) trocam filter.lfs.*/hooksPath
    sem tocar arquivo de config. LD_*/DYLD_*/GIT_CONFIG_*
    inteiros reprovam até serem declarados (nenhum workflow
    real declara).

    Sonda seguinte: a lista do git ainda era por nome fora da
    config — `env: GIT_INDEX_FILE: .github/stub-index`
    esvazia a visão do índice dos gates que conferem
    índice ∪ worktree (`git ls-files` sai vazio, rc=0,
    conferido localmente) e GIT_OBJECT_DIRECTORY/
    ALTERNATE_OBJECT_DIRECTORIES/COMMON_DIR/TEMPLATE_DIR
    trocam objetos/repositório/template do mesmo jeito;
    idem `CDPATH`, que o bash consulta antes do diretório
    corrente e desvia um `cd prototypes/threejs-water-lab`
    do bloco para a árvore stub mesmo com a real presente
    (conferido localmente). GIT_* inteiro e CDPATH
    reprovam até serem declarados (nenhum workflow real
    declara GIT_* nem CDPATH).

    Sonda seguinte: a injeção de biblioteca não precisava de
    LD_* — `env: OPENSSL_CONF: .github/openssl.cnf` faz o
    OpenSSL do python carregar provider .so do repo na
    inicialização (construtor sai 0 antes do gate: python3
    vermelho saía 0 localmente, controle rc=1) e passava
    verde nos 4 workflows. OPENSSL_* inteiro (config/
    módulos/engines redirecionam o carregamento) reprova
    até ser declarado (nenhum workflow real declara).

    Sonda seguinte: o segredo saía do repo sem gatilho
    privilegiado nem permissão write — job reusable externo
    pinado por SHA (passa no pin das actions) com
    `secrets: inherit` recebia todos os segredos do repo, e
    `environment:` num job dava acesso aos segredos do
    environment, os dois verdes nos 4 workflows. É o irmão
    do pull_request_target pela via do job: código fora do
    contrato rodando com segredo. secrets:/environment: em
    qualquer forma reprovam até serem declarados (nenhum
    workflow real declara; `secrets.GITHUB_TOKEN` em env:
    do gitleaks é expressão, não a chave, e segue valendo).

    Sonda seguinte: o gatilho existia, mas o paths: não cobria
    mais o código provado — remover `tools/**/*.py` e
    `tests/**/*.py` dos dois blocos do validate-python (idem o
    lab do runtime e tools/runtime do package) passava verde:
    o PR que apaga o caminho dispara pelo próprio workflow,
    aprova, e depois mudança de código nunca mais dispara o
    gate. Caminho central declarado tem de estar nos dois
    blocos (push e PR), como linha real de paths:.
    """
    violacoes = []
    linhas = [
        linha for linha in decodificar_escapes_yaml(texto).splitlines()
        if not linha.lstrip().startswith("#")
    ]
    limpo = "\n".join(linhas)
    for chave in ("name", "on", "permissions", "concurrency", "defaults", "jobs"):
        ocorrencias = len(re.findall(
            rf"""^["']?{chave}["']?\s*:""", limpo, flags=re.MULTILINE))
        if ocorrencias > 1:
            violacoes.append(
                f"chave de topo {chave}: duplicada ({ocorrencias}x; "
                "o parser fica com a última)")
    # Gatilho push/PR no bloco on: (ou forma inline equivalente).
    # Filtro filho além de paths: (branch/tag/type/paths-ignore)
    # estreita o disparo declarado e desliga o gate na prática.
    filtros_gatilho = (
        "branches", "branches-ignore", "tags", "tags-ignore",
        "types", "paths-ignore",
    )
    cabeca_on = next(
        (i for i, linha in enumerate(linhas)
         if re.match(r"""^["']?on["']?\s*:""", linha)),
        None,
    )
    if cabeca_on is None:
        violacoes.append("sem bloco on: com gatilho push/pull_request")
    else:
        inline_on = re.sub(
            r"""^["']?on["']?\s*:\s*""", "", linhas[cabeca_on])
        inline_on = re.split(r"\s#", inline_on, maxsplit=1)[0].strip()
        gatilhos = set()
        if inline_on:
            conteudo = inline_on
            if conteudo[0] in "[{" and conteudo[-1] in "]}":
                conteudo = conteudo[1:-1]
            for entrada in _dividir_topo(conteudo):
                chave = entrada.split(":", 1)[0].strip().strip("\"'")
                if chave:
                    gatilhos.add(chave)
            for filtro in filtros_gatilho:
                if re.search(rf"""["']?{filtro}["']?\s*:""", inline_on):
                    violacoes.append(
                        f"filtro {filtro}: sob gatilho inline "
                        "estreita o disparo do gate")
        else:
            atual = None
            for linha in linhas[cabeca_on + 1:]:
                if linha.strip() and not linha[0].isspace():
                    break
                cabeca = re.match(
                    r"""^  ["']?([\w-]+)["']?\s*:\s*(.*)$""", linha)
                if cabeca:
                    atual = cabeca.group(1)
                    gatilhos.add(atual)
                    resto = re.split(
                        r"\s#", cabeca.group(2), maxsplit=1)[0]
                    if atual in ("push", "pull_request"):
                        for filtro in filtros_gatilho:
                            if re.search(
                                    rf"""["']?{filtro}["']?\s*:""", resto):
                                violacoes.append(
                                    f"filtro {filtro}: sob {atual} "
                                    "estreita o disparo do gate")
                    continue
                filho = re.match(
                    r"""^    ["']?([\w-]+)["']?\s*:""", linha)
                if (atual in ("push", "pull_request") and filho
                        and filho.group(1) in filtros_gatilho):
                    violacoes.append(
                        f"filtro {filho.group(1)}: sob {atual} "
                        "estreita o disparo do gate")
        for gatilho in ("push", "pull_request"):
            if gatilho not in gatilhos:
                violacoes.append(
                    f"sem gatilho {gatilho} no bloco on: "
                    "(gate presente que nunca dispara)")
    # Caminho central do paths: nos dois blocos (push e PR):
    # presente uma vez só, um dos gatilhos ficou sem o código
    # provado; ausente, o gate nunca dispara por ele (sonda
    # acima). Linha real de item, comentário já saiu de `linhas`;
    # aspas simples/duplas/nenhuma são a mesma forma YAML.
    for caminho in caminhos_declarados:
        ocorrencias = len(re.findall(
            rf"""^\s+-\s+["']?{re.escape(caminho)}["']?\s*$""",
            limpo, flags=re.MULTILINE))
        if ocorrencias < 2:
            violacoes.append(
                f"caminho central {caminho!r} fora do paths: de "
                f"push/pull_request ({ocorrencias}x; gate presente "
                "que nunca dispara pelo código provado)")
    bloco_jobs = re.search(r"^jobs:\s*(?:#.*)?\n(.*)", limpo,
                           flags=re.MULTILINE | re.DOTALL)
    if not bloco_jobs:
        violacoes.append("sem bloco jobs: em linha real")
    else:
        nomes = re.findall(r"^  ([\w-]+):\s*(?:#.*)?$",
                           bloco_jobs.group(1), flags=re.MULTILINE)
        for nome in sorted({n for n in nomes if nomes.count(n) > 1}):
            violacoes.append(
                f"job {nome} duplicado (o parser fica com o último)")
    for chave in ("continue-on-error", "needs"):
        if re.search(
                rf"""(?:^\s*(?:-\s+)?|[{{,]\s*)["']?{chave}["']?\s*:""",
                limpo, flags=re.MULTILINE):
            violacoes.append(
                f"{chave}: desliga/engole/acopla gate sem declaração")
    # shell: customizado troca o interpretador do run: — `true {0}`
    # ignora o script e sai 0 com o gate vermelho (sonda 18/12).
    # Vale p/ defaults/job/passo, chave entre aspas, flow e chave
    # explícita (? shell); comentário já saiu de `linhas`.
    if re.search(
            r"""(?:^\s*(?:-\s+)?|[{{,]\s*)["']?shell["']?\s*:""",
            limpo, flags=re.MULTILINE) or re.search(
            r"""^\s*(?:-\s+)?\?\s+["']?shell["']?\s*(?::.*)?$""",
            limpo, flags=re.MULTILINE):
        violacoes.append(
            "shell: troca o interpretador do run: sem declaração "
            "(true {0} ignora o script e sai 0)")
    # container: troca a imagem inteira do job — o PATH e os
    # interpretadores são os da imagem, stub de python3/npm sai
    # 0 sem rodar o gate (sonda 18/12). services: é o contêiner
    # irmão: imagem externa sem pin rodando ao lado do job, com
    # volumes:/options: próprios, fora do pin por SHA das
    # actions (sonda 18/12). runs-on: fora do ubuntu-latest
    # declarado idem: self-hosted é máquina de fora respondendo
    # pelos comandos. Bloco, flow, aspas e chave explícita
    # contam igual; valor vazio/na linha seguinte é forma não
    # declarada e reprova fechado.
    for chave_conteiner in ("container", "services"):
        if re.search(
                rf"""(?:^\s*(?:-\s+)?|[{{,]\s*)["']?{chave_conteiner}["']?\s*:""",
                limpo, flags=re.MULTILINE) or re.search(
                rf"""^\s*(?:-\s+)?\?\s+["']?{chave_conteiner}["']?\s*(?::.*)?$""",
                limpo, flags=re.MULTILINE):
            violacoes.append(
                f"{chave_conteiner}: imagem/ambiente de contêiner "
                "sem declaração (código de fora sem pin responde "
                "pelo gate ou roda ao lado dele)")
    # secrets:/environment: entregam segredo a código fora do
    # contrato — reusable externo pinado com `secrets: inherit`
    # recebe todos os segredos do repo e environment: dá acesso
    # aos segredos do environment (sonda 18/12, verde nos 4
    # workflows). Bloco, flow, aspas e chave explícita contam
    # igual; a expressão secrets.<nome> em env: não é a chave e
    # segue valendo (gitleaks real).
    for chave_segredo in ("secrets", "environment"):
        if re.search(
                rf"""(?:^\s*(?:-\s+)?|[{{,]\s*)["']?{chave_segredo}["']?\s*:""",
                limpo, flags=re.MULTILINE) or re.search(
                rf"""^\s*(?:-\s+)?\?\s+["']?{chave_segredo}["']?\s*(?::.*)?$""",
                limpo, flags=re.MULTILINE):
            violacoes.append(
                f"{chave_segredo}: entrega segredo a código fora "
                "do contrato sem declaração (reusable com "
                "secrets: inherit / environment recebe segredo "
                "do repo)")
    for m_runner in re.finditer(
            r"""(?:^\s*(?:-\s+)?|[{,]\s*)["']?runs-on["']?"""
            r"""\s*:\s*([^,}\n]*)""",
            limpo, flags=re.MULTILINE):
        valor_runner = re.split(r"\s#", m_runner.group(1), maxsplit=1)[0]
        valor_runner = valor_runner.strip().strip("\"'")
        if valor_runner != "ubuntu-latest":
            violacoes.append(
                f"runs-on: {valor_runner!r} roda o gate fora do "
                "runner declarado sem declaração")
    if re.search(
            r"""^\s*(?:-\s+)?\?\s+["']?runs-on["']?\s*$""",
            limpo, flags=re.MULTILINE):
        violacoes.append(
            "runs-on: em chave explícita roda o gate fora do "
            "runner declarado sem declaração")
    # working-directory fora do declarado roda o gate fora da
    # árvore testada: unittest em docs/ descobre 0 testes e sai 0
    # (sonda 18/12, defaults/job/passo). Bloco, flow, aspas e
    # chave explícita contam igual; valor vazio/na linha seguinte
    # é forma não declarada e reprova fechado.
    for m_wd in re.finditer(
            r"""(?:^\s*(?:-\s+)?|[{,]\s*)["']?working-directory["']?"""
            r"""\s*:\s*([^,}\n]*)""",
            limpo, flags=re.MULTILINE):
        valor_wd = re.split(r"\s#", m_wd.group(1), maxsplit=1)[0]
        valor_wd = valor_wd.strip().strip("\"'")
        if valor_wd not in diretorios_declarados:
            violacoes.append(
                f"working-directory: {valor_wd!r} roda o gate fora "
                "do diretório declarado sem declaração")
    if re.search(
            r"""^\s*(?:-\s+)?\?\s+["']?working-directory["']?\s*$""",
            limpo, flags=re.MULTILINE):
        violacoes.append(
            "working-directory: em chave explícita roda o gate fora "
            "do diretório declarado sem declaração")
    # Ambiente que sombreia o comando: BASH_ENV/ENV definem
    # função python()/npm() antes do script, PATH põe executável
    # stub na frente, PYTHON*/NODE_* inteiros desviam o
    # interpretador (PYTHONPATH troca o pacote carregado,
    # PYTHONEXECUTABLE faz subprocesso via sys.executable
    # responder pelo gate — sonda 18/12: rc=1 vira rc=0 com
    # /bin/true —, PYTHONUSERBASE troca o user-site e
    # NODE_OPTIONS injeta --require no node; só cinco
    # PYTHON* e dois NODE_* estavam nomeados),
    # LD_*/DYLD_* injetam biblioteca (LD_AUDIT idem: construtor
    # da .so sai 0 antes do main do gate, sonda 18/12),
    # GIT_* inteiro desvia o git pelo ambiente: config
    # (PARAMETERS/KEY_n/VALUE_n), índice/objetos/repositório
    # (INDEX_FILE esvazia a visão do índice dos gates
    # índice ∪ worktree; OBJECT_DIRECTORY/COMMON_DIR idem) e
    # executável/template/ssh. CDPATH desvia o `cd` do bloco
    # p/ a árvore stub (bash consulta CDPATH antes do
    # diretório corrente) e SHELLOPTS/BASHOPTS
    # mexem nas opções do shell do gate (sonda 18/12: os quatro
    # primeiros saíam 0 localmente e passavam verdes nos 4
    # workflows). Vale p/ env: de topo/job/passo, bloco, flow,
    # aspas e chave explícita; escrever em $GITHUB_ENV/
    # $GITHUB_PATH num passo anterior é a mesma troca p/ os
    # passos seguintes (GITHUB_OUTPUT, uso real declarado do
    # pipeline-geo, fica fora). HOME/XDG_CONFIG_HOME e
    # npm_config_userconfig/globalconfig redirecionam a config
    # lida pelo comando (.npmrc com script-shell=/bin/true faz
    # `npm run check` sair 0 sem rodar nada; sonda 18/12) e
    # BASH_FUNC_<nome>%% é função exportada que o bash importa
    # do ambiente mesmo com --norc, sombreando o interpretador.
    # O npm lê npm_config_* sem distinguir caixa (conferido com
    # `npm config get`: NPM_CONFIG_USERCONFIG/SCRIPT_SHELL/
    # REGISTRY valem igual) e npm_config_registry/PIP_* trocam
    # o índice de onde npm ci/pip install baixam — pacote stub
    # de fora responde pelo gate. Qualquer npm_config_*/PIP_*
    # reprova até ser declarado (nenhum workflow real declara).
    chaves_env_sombra = (
        "PATH", "CDPATH", "BASH_ENV", "ENV", "SHELLOPTS",
        "BASHOPTS", "HOME", "XDG_CONFIG_HOME",
        r"(?i:npm_config_\w+)", r"PIP_\w+",
        r"BASH_FUNC_\w+%%",
        r"PYTHON\w+", r"NODE_\w+",
        r"LD_\w+", r"DYLD_\w+", r"GIT_\w+",
        # OPENSSL_CONF carrega provider .so do repo no python
        # do gate (construtor sai 0 antes do main, sonda
        # 18/12); MODULES/ENGINES redirecionam o mesmo
        # carregamento. Família inteira, como LD_*/GIT_*.
        r"OPENSSL_\w+",
    )
    padrao_env_sombra = "|".join(chaves_env_sombra)
    achadas_env = sorted({
        m.group(1)
        for m in re.finditer(
            rf"""(?:^\s*(?:-\s+)?|[{{,]\s*)["']?"""
            rf"""({padrao_env_sombra})["']?\s*:""",
            limpo, flags=re.MULTILINE)
    } | {
        m.group(1)
        for m in re.finditer(
            rf"""^\s*(?:-\s+)?\?\s+["']?"""
            rf"""({padrao_env_sombra})["']?\s*(?::.*)?$""",
            limpo, flags=re.MULTILINE)
    })
    for chave in achadas_env:
        violacoes.append(
            f"env {chave}: sombreia o comando do gate sem "
            "declaração (stub responde por python/npm/node)")
    for arquivo in ("GITHUB_ENV", "GITHUB_PATH"):
        if re.search(rf"\b{arquivo}\b", limpo):
            violacoes.append(
                f"{arquivo}: passo anterior reescreve o ambiente/"
                "PATH dos passos do gate sem declaração")
    # Passo desviado: ref/repository/path/sparse-checkout no
    # passo do actions/checkout troca o código/árvore que o gate
    # testa (main no lugar do PR) sem desligar comando nenhum;
    # registry-url/mirror no passo do actions/setup-node trocam
    # de onde npm/Node baixam (o SHASUMS vem do mesmo mirror:
    # binário stub responde pelo gate), irmão do
    # npm_config_registry já banido no env:. Só dentro do passo
    # da action: path: do upload-artifact é legítimo e fica
    # fora. Bloco, flow, aspas e chave explícita contam igual;
    # comentário já saiu de `linhas`.
    passos: list[list[str]] = []
    atual: list[str] | None = None
    indent_atual = 0
    for linha in linhas:
        if re.search(r"""["']?steps["']?\s*:\s*\[""", linha):
            atual = [linha]
            indent_atual = len(linha) - len(linha.lstrip())
            passos.append(atual)
            continue
        m_passo = RE_INICIO_PASSO.match(linha)
        if m_passo:
            atual = [linha]
            indent_atual = len(m_passo.group(1))
            passos.append(atual)
            continue
        if atual is None:
            continue
        if linha.strip() and len(linha) - len(linha.lstrip()) <= indent_atual:
            atual = None
            continue
        atual.append(linha)
    chaves_desvio_por_action = (
        ("actions/checkout@",
         ("ref", "repository", "path", "sparse-checkout",
          "github-server-url", "token", "ssh-key"),
         "checkout com {chave}: testa outro código/árvore "
         "sem declaração (gate verde sobre a main, "
         "não sobre a mudança)"),
        ("actions/setup-node@",
         ("registry-url", "mirror"),
         "setup-node com {chave}: baixa npm/Node de fonte "
         "não declarada (stub responde pelo gate)"),
    )
    for passo in passos:
        bloco = "\n".join(passo)
        usos = usos_de_action(bloco)
        for prefixo, chaves, mensagem in chaves_desvio_por_action:
            if not any(uso.startswith(prefixo) for uso in usos):
                continue
            for chave in chaves:
                if re.search(
                        rf"""(?:^\s*(?:-\s+)?|[{{,]\s*)["']?{chave}["']?\s*:""",
                        bloco, flags=re.MULTILINE) or re.search(
                        rf"""^\s*(?:-\s+)?\?\s+["']?{chave}["']?\s*(?::.*)?$""",
                        bloco, flags=re.MULTILINE):
                    violacoes.append(mensagem.format(chave=chave))
    valores_if = re.findall(
        r"""(?:^\s*(?:-\s+)?|[{{,]\s*)["']?if["']?\s*:\s*([^,}}\n]+?)\s*(?:[}},]|$)""",
        limpo, flags=re.MULTILINE)
    for valor in valores_if:
        normalizado = valor.strip()
        if len(normalizado) >= 2 and normalizado[0] == normalizado[-1] \
                and normalizado[0] in "\"'":
            normalizado = normalizado[1:-1]
        if normalizado not in IFS_DECLARADOS:
            violacoes.append(f"if: não declarado desliga gate: {valor.strip()!r}")
    violacoes.extend(_violacoes_matriz_shard(linhas, comandos))
    # Cada ocorrência é conferida, não só a primeira: comando
    # repetido na tupla (npm ci dos dois jobs do lab) exige o mesmo
    # nº de ocorrências, e a segunda cópia engolida/com argumento
    # não passa pela primeira limpa (sonda 18/12).
    for comando in dict.fromkeys(comandos):
        achou = False
        ocorrencias = 0
        for i, linha in enumerate(linhas):
            conteudo = linha.strip()
            inline = re.sub(
                r"""^(?:-\s+)?["']?run["']?\s*:\s*""", "", conteudo)
            if not inline.startswith(comando):
                continue
            resto = inline[len(comando):]
            if resto and not (resto[0].isspace()
                              or resto[0] in ";|&><"):
                # Prefixo de outro comando (check_docs.py.bak,
                # npm run checkout): não é o gate declarado.
                continue
            achou = True
            ocorrencias += 1
            # Presente mas engolido não é gate: `cmd || true`,
            # `cmd ; true` e `cmd &` saem 0 com o gate vermelho, e
            # exit/set +e antes dele no mesmo bloco run: o torna
            # inalcançável ou sem errexit. A presença textual
            # aprovava os três (sonda 18/12).
            sufixo = resto.split(" #", 1)[0]
            if inline.rstrip().endswith("\\") and i + 1 < len(linhas):
                sufixo += " " + linhas[i + 1].strip()
            # Argumento a mais também não é o gate declarado:
            # `--help` sai 0 sem conferir nada nos gates argparse
            # (sonda 18/12). Operador de shell fica na régua
            # própria abaixo; argumento novo entra declarado em
            # COMANDOS_DE_GATE.
            sufixo_limpo = sufixo.replace("\\", " ").strip()
            if sufixo_limpo and not re.match(
                    r"(?:\|\||&&|;|&|\||>|<|\d+>)", sufixo_limpo):
                violacoes.append(
                    f"comando de gate com argumento não declarado "
                    f"({sufixo_limpo[:60]!r}): {comando}")
            if "||" in sufixo or ";" in sufixo or re.search(
                    r"(?<!&)&(?!&)", sufixo):
                violacoes.append(
                    f"comando de gate engolido na mesma linha "
                    f"(||/;/&): {comando}")
            if inline == conteudo:
                # Linha de bloco run: |/>: o que vem antes no bloco
                # manda no exit do passo. A fronteira é o run: do
                # próprio passo (não a indentação: gate indentado
                # dentro de `if false; then` é o caso a enxergar).
                indent = len(linha) - len(linha.lstrip())
                anteriores = []
                for anterior in reversed(linhas[:i]):
                    if not anterior.strip():
                        continue
                    if re.match(
                            r"""^\s*(?:-\s+)?["']?run["']?\s*:""",
                            anterior):
                        break
                    indent_ant = len(anterior) - len(anterior.lstrip())
                    anteriores.append(
                        (indent_ant, anterior.strip()))
                errexit = True
                pipefail = True
                # Condicional falso aberto em volta do gate e
                # heredoc aberto antes dele tornam o comando
                # texto que o shell nunca executa.
                falsos_abertos = 0
                caso_aberto = 0
                heredoc_aberto = None
                funcao_aberta = None
                profundidade_funcao = 0
                primeiro = re.escape(comando.split()[0])
                for indent_ant, texto_ant in reversed(anteriores):
                    if heredoc_aberto is not None:
                        if texto_ant == heredoc_aberto:
                            heredoc_aberto = None
                        continue
                    m_heredoc = re.search(
                        r"(?<!<)<<(?!<)-?\s*['\"]?(\w+)['\"]?",
                        texto_ant)
                    if m_heredoc:
                        heredoc_aberto = m_heredoc.group(1)
                    if funcao_aberta is not None:
                        profundidade_funcao += (
                            texto_ant.count("{") - texto_ant.count("}"))
                        if profundidade_funcao <= 0:
                            funcao_aberta = None
                    else:
                        m_funcao = re.match(
                            r"(?:function\s+([\w-]+)(?:\s*\(\s*\))?"
                            r"|([\w-]+)\s*\(\s*\))\s*\{",
                            texto_ant)
                        if m_funcao:
                            profundidade_funcao = (
                                texto_ant.count("{")
                                - texto_ant.count("}"))
                            if profundidade_funcao > 0:
                                funcao_aberta = (
                                    m_funcao.group(1)
                                    or m_funcao.group(2))
                    if re.search(
                            r"(?:^|&&|\|\||;)\s*(?:builtin\s+|"
                            r"command\s+)?(?:cd|pushd)(?:\s|$)",
                            texto_ant) and not re.match(
                            r"(?:echo|printf)\b", texto_ant):
                        violacoes.append(
                            f"comando de gate em diretório trocado "
                            f"(cd/pushd antes no bloco): {comando}")
                    # Separador/prefixo não muda a semântica:
                    # `builtin set +e`, `{ set +e; }`,
                    # `if true; then set +e; fi` e
                    # `command exec true` neutralizam igual à
                    # forma literal no início da linha.
                    sep = r"(?:^|&&|\|\||;|\{|\bthen\b|\bdo\b)\s*"
                    eco = re.match(r"(?:echo|printf)\b", texto_ant)
                    if not eco and (
                            re.search(
                                sep + r"(?:builtin\s+|command\s+)?"
                                r"(?:eval|source)\s", texto_ant)
                            or re.search(sep + r"\.\s+\S", texto_ant)):
                        violacoes.append(
                            f"comando de gate neutralizável por "
                            f"eval/source antes no bloco: {comando}")
                    if not eco and re.search(
                            sep + r"(?:builtin\s+|command\s+)?"
                            r"hash\s+-\w*p\b", texto_ant):
                        violacoes.append(
                            f"comando de gate sombreado por "
                            f"hash -p antes no bloco: {comando}")
                    # Atribuição no bloco é o env: sombreando sem
                    # env:: PATH=/tmp/stub:$PATH põe stub na
                    # frente do interpretador do gate. Sem `=`
                    # direto idem (sonda 18/12, filho conferido
                    # no bash): PATH+=/PATH[0]=, let/((...)) e
                    # builtin que atribui sem `=` — printf -v,
                    # read/mapfile p/ a variável, for/select/
                    # getopts como variável do laço e declare -n
                    # apontando p/ a sombra (ref=... escreve nela;
                    # export sem `=` depois não aparecia). PATH já
                    # nasce exportado, então nem export precisa;
                    # as demais saem com `export VAR` sem `=`.
                    # printf aqui não é eco: -v é atribuição.
                    # Aspa no nome não muda a atribuição (sonda
                    # 18/12): printf -v "PATH" ..., export
                    # "LD_AUDIT=..." e declare -n ref="LD_AUDIT"
                    # escrevem igual, e builtin/command antes do
                    # export idem — a régua lê através da aspa e
                    # do prefixo. coproc NAME também atribui (o
                    # array de fds destrói a variável-sombra).
                    sombra = rf"(?:{padrao_env_sombra})"
                    indireta = (
                        sep + r"(?:(?:while|until|if|elif)\s+)?"
                        r"(?:builtin\s+|command\s+)?(?:"
                        rf"printf\s+-v\s*[\"']?{sombra}\b"
                        rf"|coproc\s+{sombra}\b"
                        rf"|(?:\w+=\S+\s+)*read\s+"
                        r"(?:-[ers]+\s+|-[ers]*[dintuNp]\s+\S+\s+"
                        r"|-[ers]*[dintuNp]\S+\s+)*"
                        rf"(?:-a\s+)?(?:\w+\s+)*{sombra}\b"
                        rf"|(?:mapfile|readarray)\s+"
                        r"(?:-t\s+|-[dnOsucC]\s+\S+\s+"
                        r"|-[dnOsucC]\S+\s+)*"
                        rf"{sombra}\b"
                        rf"|(?:for|select)\s+{sombra}"
                        r"(?:\s+in\b|\s*;|\s*$)"
                        rf"|getopts\s+\S+\s+{sombra}\b"
                        rf"|declare\s+-\w*n\w*\s+\w+=[\"']?{sombra}\b"
                        rf"|let\s+[\"']?{sombra}\s*="
                        rf"|\(\(\s*{sombra}\s*(?:=|\+\+|--)"
                        # Nome dinâmico (export $x=.../declare
                        # ${x}=...) não dá p/ conferir contra a
                        # sombra: reprova sem declaração.
                        r"|(?:export|declare|local|typeset|"
                        r"readonly)\s+(?:-\w+\s+)*"
                        r"\$(?:\w+|\{\w+\})="
                        r")")
                    if re.search(indireta, texto_ant) or (
                            not eco and re.search(
                                sep + r"(?:(?:builtin\s+|"
                                r"command\s+)?(?:export\s+|"
                                r"declare\s+(?:-\w+\s+)*|local\s+"
                                r"(?:-\w+\s+)*|typeset\s+"
                                r"(?:-\w+\s+)*|readonly\s+"
                                r"(?:-\w+\s+)*)[\"']?)?"
                                rf"{sombra}[\"']?"
                                r"(?:\[[^\]]*\])?\s*\+?=",
                                texto_ant)):
                        violacoes.append(
                            f"comando de gate sombreado por "
                            f"atribuição de variável antes no "
                            f"bloco: {comando}")
                    if re.match(
                            r"(?:(?:if|while)\s+false|until\s+true)\b",
                            texto_ant) or re.match(
                            r"for\s+\w+\s+in\s*(?:;|do\b)",
                            texto_ant):
                        # for de lista vazia: corpo nunca roda.
                        falsos_abertos += 1
                    elif re.match(r"(?:fi|done)\b", texto_ant) \
                            and falsos_abertos:
                        falsos_abertos -= 1
                    if re.match(r"case\b.*\bin\b", texto_ant):
                        caso_aberto += 1
                    elif re.match(r"esac\b", texto_ant) \
                            and caso_aberto:
                        caso_aberto -= 1
                    m_set = None if eco else re.search(
                        sep + r"(?:builtin\s+|command\s+)?"
                        r"set\b(.*)$", texto_ant)
                    if m_set:
                        # set +ex / set -x +e / set +o errexit:
                        # qualquer forma que desligue o errexit
                        # (ou o pipefail, p/ `cmd | true`) conta,
                        # não só o `set +e` literal.
                        tokens = re.split(
                            r"[;&|}]", m_set.group(1))[0].split()
                        j = 0
                        while j < len(tokens):
                            token = tokens[j]
                            if token == "--":
                                break
                            m_opcao = re.fullmatch(
                                r"([-+])([a-zA-Z]+)", token)
                            if not m_opcao:
                                break
                            sinal, letras = m_opcao.groups()
                            if "e" in letras:
                                errexit = sinal == "-"
                            if "o" in letras and j + 1 < len(tokens):
                                opcao = tokens[j + 1]
                                if opcao == "errexit":
                                    errexit = sinal == "-"
                                elif opcao == "pipefail":
                                    pipefail = sinal == "-"
                                j += 1
                            j += 1
                    elif not eco and re.search(
                            sep + rf"(?:function\s+{primeiro}\b|"
                            rf"{primeiro}\s*\(\s*\)\s*[\{{(]|"
                            rf"alias\s+{primeiro}\s*=)",
                            texto_ant):
                        violacoes.append(
                            f"comando de gate sombreado por função/"
                            f"alias no bloco: {comando}")
                    elif not eco and re.search(
                            sep + r"(?:builtin\s+|command\s+)?"
                            r"exec\s+(?![<>&\d])\S", texto_ant):
                        violacoes.append(
                            f"comando de gate inalcançável "
                            f"(exec antes no bloco): {comando}")
                    elif not eco and re.search(
                            sep + r"trap\s+(?!-p\b|-\s)", texto_ant) \
                            and re.search(r"\bexit\b", texto_ant) \
                            and re.search(r"\b(?:EXIT|ERR)\b",
                                          texto_ant):
                        violacoes.append(
                            f"comando de gate com exit trocado por "
                            f"trap no bloco: {comando}")
                    elif not eco and re.search(
                            sep + r"(?:exit|return)(?:\s+0)?"
                            r"\s*(?:#.*)?$", texto_ant):
                        # Indentação não salva: exit dentro de
                        # `if true` (indentado) ou depois de
                        # `&&` encerra o passo igual.
                        violacoes.append(
                            f"comando de gate inalcançável "
                            f"(exit antes no bloco): {comando}")
                if falsos_abertos:
                    violacoes.append(
                        f"comando de gate inalcançável "
                        f"(condicional falso em volta): {comando}")
                if caso_aberto:
                    violacoes.append(
                        f"comando de gate dentro de ramo de case "
                        f"sem declaração (ramo não é prova de "
                        f"execução): {comando}")
                if funcao_aberta is not None:
                    violacoes.append(
                        f"comando de gate dentro da função "
                        f"{funcao_aberta}() sem declaração "
                        f"(definida não é chamada): {comando}")
                if heredoc_aberto is not None:
                    violacoes.append(
                        f"comando de gate é texto de heredoc "
                        f"aberto antes no bloco: {comando}")
                if not errexit:
                    violacoes.append(
                        f"comando de gate sem errexit "
                        f"(set +e antes no bloco): {comando}")
                if not pipefail and re.search(
                        r"(?<!\|)\|(?!\|)", sufixo):
                    violacoes.append(
                        f"comando de gate engolido por pipe sem "
                        f"pipefail no bloco: {comando}")
        if not achou:
            violacoes.append(
                f"comando de gate ausente como run: real: {comando}")
        elif ocorrencias < comandos.count(comando):
            violacoes.append(
                f"comando de gate com {ocorrencias} ocorrência(s), "
                f"esperado {comandos.count(comando)}: {comando}")
    # Lista de nomes do git em texto cota nome não-ASCII/com controle
    # e o filtro ancorado não casa (filtro geo pulava o job). Só a
    # forma -z + quotepath=false (+ grep -z no pipe) é declarada.
    for linha in linhas:
        if not re.search(r"\bgit\b.*\bdiff\b.*--name-(?:only|status)\b",
                         linha):
            continue
        if ("core.quotepath=false" not in linha
                or not re.search(r"--name-(?:only|status)\s+-z\b", linha)
                or ("| grep" in linha
                    and not re.search(r"\bgrep\s+-[a-z]*z", linha))):
            violacoes.append(
                "lista de nomes do git sem -z/quotepath=false "
                f"(nome cotado escapa do filtro): {linha.strip()[:100]}")
    # Ocorrência repetida do mesmo comando pode gerar a mesma
    # violação duas vezes; o nomeado uma vez basta.
    return list(dict.fromkeys(violacoes))


# A CI declara `npm run check`, mas quem roda é o corpo do script no
# package.json do lab: trocar check/validate/build por `true` (ou
# --help/eco) deixava o workflow intacto, o contrato verde e o gate
# saindo 0 sem validar nem buildar (sonda 18/12). Idem .npmrc do
# projeto (raiz/lab) com script-shell=/bin/true: a régua de env:
# cobre HOME/userconfig apontando p/ stub, mas o arquivo versionado
# ao lado do package.json o npm lê sozinho, sem env: nenhuma.
# Idem node-options no mesmo .npmrc: o npm o repassa como
# NODE_OPTIONS aos scripts, e `--require ./stub.cjs` com
# process.exit(0) faz o check sair 0 sem rodar (sonda 18/12, npm
# real) — a régua de env: barra NODE_OPTIONS no workflow, mas a
# chave no arquivo versionado escapava dela e da de script-shell.
# Idem script de ciclo de vida na raiz: o `npm ci` da CI executa
# preinstall/install/postinstall e preprepare/prepare/postprepare
# do próprio projeto antes do gate (sonda 18/12, npm real em /tmp:
# os três rodaram) — um preinstall que reescreve validate.mjs ou o
# binário do vite na árvore do checkout faz o check sair 0 sem
# validar, com workflow e corpo do check intactos. Nenhum script
# de ciclo de vida é declarado; incluí-lo exige declarar aqui.
SCRIPTS_NPM_CHECK = {
    "check": "npm run validate && npm run build",
    "validate": "node scripts/validate.mjs",
    "build": "vite build",
}
SCRIPTS_CICLO_DE_VIDA_NPM_CI = (
    "preinstall", "install", "postinstall",
    "prepublish", "preprepare", "prepare", "postprepare",
)


def violacoes_indirecao_npm_check(scripts, npmrcs: dict) -> list[str]:
    """Corpo dos scripts que o `npm run check` da CI executa, exato."""
    violacoes = []
    if not isinstance(scripts, dict):
        return [f"scripts do package.json ilegível: {scripts!r}"]
    for nome, esperado in SCRIPTS_NPM_CHECK.items():
        if scripts.get(nome) != esperado:
            violacoes.append(
                f"script npm {nome!r} fora do corpo declarado: "
                f"{scripts.get(nome)!r} != {esperado!r} "
                "(a CI roda o corpo, não o nome; declarar a troca aqui)")
    for nome in SCRIPTS_CICLO_DE_VIDA_NPM_CI:
        if nome in scripts:
            violacoes.append(
                f"script npm de ciclo de vida {nome!r} não declarado: "
                "o npm ci da CI o executa antes do gate e ele pode "
                "reescrever a árvore testada (declarar aqui p/ incluir)")
    for caminho, texto in npmrcs.items():
        for linha in texto.splitlines():
            # O parser ini do npm honra chave entre aspas, BOM no
            # início do arquivo e chave pelada sem "=" (vale true):
            # as três formas faziam `npm run check` sair 0 sem rodar
            # e escapavam do `script-shell\s*=` ancorado (sonda
            # 18/12, npm real). Chave vizinha (script-shell-extra)
            # não é esta chave e segue fora.
            limpa = linha.strip().lstrip("\ufeff").strip()
            if limpa.startswith(("#", ";")):
                continue
            if re.match(
                    r"""["']?script-shell["']?(?:\s*=|\s*(?:[#;].*)?$)""",
                    limpa):
                violacoes.append(
                    f"{caminho}: script-shell no .npmrc do projeto "
                    "troca o shell do npm run check sem tocar no "
                    "workflow (gate sai 0 sem rodar)")
            # node-options com "=" injeta NODE_OPTIONS nos scripts
            # (--require de stub sai 0 sem rodar o check; sonda
            # 18/12, npm real). O parser ini honra aspas, BOM,
            # espaços no "=" e sufixo [] (dentro ou fora das
            # aspas); caixa alta, underscore e chave pelada sem
            # "=" o npm ignora (check real rodou) e seguem fora,
            # como a vizinha node-options-extra.
            if re.match(
                    r"""["']?node-options(?:\[\])?["']?\s*=""",
                    limpa):
                violacoes.append(
                    f"{caminho}: node-options no .npmrc do projeto "
                    "injeta NODE_OPTIONS no npm run check sem tocar "
                    "no workflow (gate sai 0 sem rodar)")
    return violacoes


def _modulo_importavel(nome: str) -> str | None:
    """Nome do módulo que o import enxerga neste arquivo, ou None.

    Sonda 18/12 (python real): a régua de sombra só lia o sufixo
    `.py`, mas o import também carrega bytecode solto e extensão
    compilada — `tools/docs/json.pyc` (sourceless) e pacote só com
    `json/__init__.pyc` sombreavam a stdlib e o gate saía 0 sem
    rodar, com o contrato verde. `.so`/`.pyd` idem (a extensão é
    procurada antes da fonte), inclusive na forma com tag
    (`json.cpython-311-x86_64-linux-gnu.so` é o módulo `json`).
    Sem caixa, p/ o Windows do Ordax.
    """
    baixo = nome.lower()
    for sufixo in (".py", ".pyc", ".so", ".pyd"):
        if baixo.endswith(sufixo):
            modulo = baixo[: -len(sufixo)].split(".")[0]
            return modulo or None
    return None


def violacoes_modulos_python_na_raiz(raiz) -> list[str]:
    """Módulo/pacote Python na raiz reprova: sombreia a stdlib.

    Sonda 18/12 (python real): `unittest.py` na raiz sequestrava o
    `python -m unittest discover` da CI — o `-m` põe o cwd à frente
    da stdlib, o stub saía 0 e a suíte inteira não rodava, com o
    contrato verde e sem nem disparar a CI de Python (fora dos
    paths:). Idem `compileall.py`/`pip.py`/`py_compile.py` nos
    outros `-m`, `numpy.py` no `-c` de import e pacote
    `json/__init__.py`; e teste que insere a raiz no sys.path
    importaria a sombra mesmo com `-P`. Código Python mora em
    tools/tests/automation: arquivo importável (.py/.pyc/.so/.pyd,
    sem caixa, p/ o Windows) ou pacote com __init__ importável na
    raiz exige declarar a exceção aqui. Os `-m`/`-c` dos workflows
    rodam com `-P` (safe path) para este contrato conseguir
    executar e reprovar.
    """
    violacoes = []
    for caminho in sorted(Path(raiz).iterdir()):
        if _modulo_importavel(caminho.name) and not caminho.is_dir():
            violacoes.append(
                f"módulo Python na raiz: {caminho.name} (sombreia a "
                "stdlib nos python -m/-c da CI; código Python mora "
                "em tools/tests, exceção declara-se aqui)")
        elif caminho.is_dir() and caminho.name != ".git":
            for filho in sorted(caminho.iterdir()):
                if _modulo_importavel(filho.name) == "__init__" \
                        and not filho.is_dir():
                    violacoes.append(
                        f"pacote Python na raiz: "
                        f"{caminho.name}/{filho.name} (sombreia a "
                        "stdlib/executa no import; exceção "
                        "declara-se aqui)")
    return violacoes


# Top-level das dependências pinadas em tools/requirements-pipeline.txt
# (Pillow importa como PIL; mapbox-earcut como mapbox_earcut).
MODULOS_TERCEIROS_PIPELINE = frozenset({
    "numpy", "shapely", "mapbox_earcut", "rasterio", "pil", "scipy",
})


def violacoes_sombra_nos_diretorios_de_gate(raiz) -> list[str]:
    """Módulo com nome de stdlib/dependência em diretório de gate reprova.

    Sonda 18/12 (python real): script de gate rodado por caminho
    (`python tools/docs/check_docs.py`) põe o diretório dele à frente
    da stdlib — `tools/docs/re.py` com `sys.exit(0)` no import fazia
    o gate sair 0 sem rodar, e o contrato só cobria a raiz. Idem
    `tests/re.py` (o discover põe tests/ no sys.path) e dependência
    do pipeline (`tools/terrain/numpy.py`). Elo restante (sonda
    18/12): `test_curb_authoring` insere `automation/blender/` na
    frente do sys.path e importa `curb_authoring_apply`, que importa
    `json`/`hashlib`/`math` ainda não carregados — sombra
    `automation/blender/json.py` executava no import do teste, mas a
    régua só cobria tools/tests e o gatilho da CI só listava dois
    arquivos de automation/, então a sombra sozinha nem disparava a
    CI que a reprovaria. Só o topo de `automation/blender/` entra
    (é o diretório no sys.path; subpasta não é importável por nome
    curto). `-P` geral não serve:
    script que importa irmão pelo nome curto (json_estrito) quebra
    sem o diretório no caminho (sonda: build_foundation_runtime
    --help rc=1 com -P). Nome sem caixa (Windows) e pacote com
    __init__.py contam igual; exceção declara-se aqui. Sonda
    seguinte: a régua só lia `.py` — `tools/docs/json.pyc` e
    pacote só com `json/__init__.pyc` sombreavam a stdlib e o
    gate saía 0 sem rodar (python real, controle rc=1), idem
    extensão `.so`/`.pyd` com ou sem tag. Todo sufixo
    importável conta, na mesma régua da raiz.
    """
    sombras = {nome.lower() for nome in sys.stdlib_module_names} \
        | MODULOS_TERCEIROS_PIPELINE
    violacoes = []
    # tools/tests recursivos (script de gate em qualquer subpasta
    # põe a sua no sys.path); automation/blender só o topo, que é o
    # diretório que test_curb_authoring insere no sys.path.
    for base, recursivo in (("tools", True), ("tests", True),
                            ("automation/blender", False)):
        diretorio = Path(raiz) / base
        if not diretorio.is_dir():
            continue
        caminhos = diretorio.rglob("*") if recursivo \
            else diretorio.iterdir()
        for caminho in sorted(caminhos):
            if "__pycache__" in caminho.parts:
                continue
            if caminho.is_dir():
                if caminho.name.lower() in sombras and any(
                        _modulo_importavel(filho.name) == "__init__"
                        and not filho.is_dir()
                        for filho in caminho.iterdir()):
                    violacoes.append(
                        f"pacote-sombra: "
                        f"{caminho.relative_to(raiz).as_posix()} "
                        "(sombreia stdlib/dependência no diretório "
                        "do gate; exceção declara-se aqui)")
            elif _modulo_importavel(caminho.name) in sombras:
                violacoes.append(
                    f"módulo-sombra: "
                    f"{caminho.relative_to(raiz).as_posix()} "
                    "(sombreia stdlib/dependência no diretório do "
                    "gate; exceção declara-se aqui)")
    return violacoes


class TestWorkflowsSeguranca(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.textos = {p.name: p.read_text(encoding="utf-8") for p in WORKFLOWS}

    def test_ha_workflows(self):
        self.assertGreaterEqual(len(self.textos), 4)
        self.assertEqual(
            violacoes_arquivos_workflow(RAIZ / ".github" / "workflows"),
            [],
        )

    def test_menor_privilegio_e_sem_gatilho_privilegiado(self):
        for nome, texto in self.textos.items():
            with self.subTest(workflow=nome):
                self.assertTrue(
                    tem_permissoes_contents_read(texto),
                    "sem bloco top-level real permissions/contents: read "
                    "(comentário não declara permissão)",
                )
                self.assertFalse(violacao_permissao(texto))
                self.assertFalse(
                    tem_gatilho_privilegiado(texto),
                    "gatilho privilegiado (pull_request_target/"
                    "workflow_run, inclusive escapado) roda com "
                    "segredos sobre código de fork",
                )

    def test_checkout_nao_persiste_token(self):
        for nome, texto in self.textos.items():
            checkouts = texto.count("actions/checkout@")
            with self.subTest(workflow=nome):
                if nome == EXCECAO_CHECKOUT:
                    # Credencial só para o LFS pull, apagada antes do
                    # primeiro passo que executa código do PR.
                    self.assertIn("git lfs pull", texto)
                    apagar = texto.index("--unset-all 'http.https://github.com/.extraheader'")
                    self.assertGreater(apagar, texto.index("git lfs pull"))
                    self.assertLess(apagar, texto.index("python -P -m py_compile"))
                    # Apagar não basta: `unset-all ... || true`
                    # mascarava falha real (config.lock) e o passo
                    # saía verde com o token no .git/config p/ o
                    # Python do PR ler (sonda 18/12). A ausência tem
                    # de ser conferida fail-closed (get-all só pode
                    # sair 1) entre o unset e o código do PR.
                    conferir = texto.index(
                        "--get-all 'http.https://github.com/.extraheader'"
                    )
                    self.assertGreater(conferir, apagar)
                    self.assertLess(conferir, texto.index("python -P -m py_compile"))
                    self.assertIn('if [ "$codigo" -ne 1 ]', texto)
                else:
                    self.assertGreater(checkouts, 0)
                    self.assertEqual(
                        checkouts_sem_persist_credentials_false(texto),
                        0,
                        "todo checkout precisa de persist-credentials: "
                        "false no with: do próprio passo",
                    )

    def test_actions_pinadas_por_sha_com_excecao_declarada(self):
        excecoes = 0
        for nome, texto in self.textos.items():
            for uso in usos_de_action(texto):
                if uso == EXCECAO_SEM_PIN:
                    excecoes += 1
                    continue
                self.assertRegex(uso, r"@[0-9a-f]{40}$", f"{nome}: {uso}")
        # A exceção é contada: crescer sem decisão reprova aqui.
        self.assertEqual(excecoes, 2)

    def test_sem_interpolacao_de_contexto_em_run(self):
        for nome, texto in self.textos.items():
            for expr in expressoes_em_run(texto):
                self.assertEqual(
                    expr,
                    "matrix.shard",
                    f"{nome}: interpolação em run: ${{{{ {expr} }}}} "
                    "(contexto entra por env:, não no shell)",
                )

    def test_sintaxe_json_da_ci_usa_parser_estrito(self):
        # Sonda 18/12: o passo "Validar sintaxe de todos os JSON
        # versionados" usava json.loads cru — NaN, chave duplicada e
        # 1e999 (inf) passavam na CI, mas o JSON.parse do runtime
        # rejeita/diverge. Gate de dado versionado usa o parser
        # estrito SSOT (tools/runtime/json_estrito.py).
        for nome, texto in self.textos.items():
            with self.subTest(workflow=nome):
                self.assertNotIn("json.loads(", texto)
        # O passo roda o gate único (parser estrito SSOT lá dentro,
        # provado em test_check_json_versionados) e qualquer .json
        # dispara a CI: antes 164/245 ficavam fora do passo e
        # docs/reports/**/*.json nem disparava o workflow.
        self.assertIn(
            "python tools/docs/check_json_versionados.py --root .",
            self.textos["validate-python.yml"],
        )
        self.assertEqual(
            self.textos["validate-python.yml"].count('- "**/*.json"'),
            2,
        )
        # Extensão sem caixa também dispara (push e pull_request):
        # DADOS.JSON/mix.Json é JSON versionado e o minimatch do
        # gatilho é case-sensitive (sonda 18/12).
        self.assertEqual(
            self.textos["validate-python.yml"].count(
                '- "**/*.[jJ][sS][oO][nN]"'),
            2,
        )

    def test_check_docs_cobre_mudanca_so_no_lab_e_md_fora_de_docs(self):
        # Sonda 18/12: check_docs lê src/index/scripts do lab e todos
        # os .md, mas só rodava na CI de Python — e ela não dispara
        # por mudança só no lab nem por .md fora de docs/ (AGENTS.md
        # na raiz). Parâmetro novo sem tabela no README passava verde
        # nas duas CIs. A CI do lab roda o checker (stdlib, barato) e
        # a de Python dispara por qualquer .md.
        self.assertIn(
            "run: python3 ../../tools/docs/check_docs.py --root ../..",
            self.textos["validate-runtime.yml"],
        )
        # push e pull_request, os dois blocos de paths.
        self.assertEqual(
            self.textos["validate-python.yml"].count('- "**/*.md"'),
            2,
        )
        # Extensão sem caixa também dispara: o inventário do
        # check_docs é insensível a caixa (GUIA.MD entra e link
        # quebrado nele reprova), mas o minimatch do gatilho é
        # case-sensitive — mudar só um .MD passava sem CI
        # (sonda 18/12), mesma família do .JSON acima.
        self.assertEqual(
            self.textos["validate-python.yml"].count(
                '- "**/*.[mM][dD]"'),
            2,
        )
        # Extensões Markdown irmãs idem: o inventário do check_docs
        # (EXTENSOES_MARKDOWN, fonte única) lê .markdown/.mdown/
        # .mdwn/.mkd/.mkdn/.mkdown sem caixa, mas o gatilho só
        # casava .md — mudar só um GUIA.markdown com link quebrado
        # não disparava esta CI (sonda 18/12). Derivar o padrão da
        # régua: extensão nova no inventário sem gatilho reprova.
        for extensao in sorted(EXTENSOES_MARKDOWN):
            padrao = "**/*." + "".join(
                f"[{c}{c.upper()}]" for c in extensao[1:])
            self.assertEqual(
                self.textos["validate-python.yml"].count(
                    f'- "{padrao}"'),
                2,
                f"gatilho sem {extensao} (push e pull_request)",
            )

    def test_ci_js_dispara_por_production_json_que_validate_le(self):
        # Sonda 18/12: scripts/validate.mjs (npm run check) lê
        # world/.../production.json fora do lab e confere waterLevel,
        # população legada e Torino contra ele, mas os paths da CI
        # de JS não incluíam o arquivo: mudar só production.json
        # disparava a CI de Python (que não roda o validate.mjs) e
        # a divergência passava verde até o próximo push do lab.
        self.assertEqual(
            self.textos["validate-runtime.yml"].count(
                '- "world/areas/mvp-centro-lacerda/production.json"'
            ),
            2,
        )

    def test_ci_python_dispara_por_entradas_reais_fora_das_pastas(self):
        # Sonda 18/12: testes/passos da CI de Python leem arquivos
        # reais fora de tools/tests/world/schemas/public-data —
        # test_r30a9 lê o script em automation/ e o relatório
        # source_asset.json, test_pedestrian_graph lê o relatório
        # r30a11, test_water_runtime_contract lê o contrato e a cena
        # r30a8, test_curb_authoring importa curb_authoring_apply de
        # automation/blender/, validar_proveniencia varre
        # public/world/** e test_corpo_do_npm_run_check lê o
        # .npmrc da raiz/lab (script-shell desliga o npm run check
        # da CI de JS; só esta CI reprova).
        # Mudar só uma dessas entradas não disparava a CI de Python
        # (a de JS não roda esses testes/passos) e a divergência
        # passava verde até o próximo push de código.
        for caminho in (
            "automation/blender/r30a9_integrate_integra_bus.py",
            "automation/blender/curb_authoring_apply.py",
            "docs/reports/blender/r30a9/source_asset.json",
            "docs/reports/blender/r30a11/pedestrian_graph.json",
            "docs/reports/blender/r30a8/water_runtime_contract.json",
            "docs/reports/blender/r30a8/ocean_scene.json",
            "prototypes/threejs-water-lab/public/world/**/*.json",
            ".npmrc",
            "prototypes/threejs-water-lab/.npmrc",
            # .gitleaksignore suprime achado sem tocar a config;
            # quem reprova é test_gitleaks_gate nesta CI.
            ".gitleaksignore",
        ):
            with self.subTest(caminho=caminho):
                # push e pull_request, os dois blocos de paths.
                self.assertEqual(
                    self.textos["validate-python.yml"].count(f'- "{caminho}"'),
                    2,
                )


    def test_nenhum_teste_python_fora_do_discover(self):
        # Sonda 18/12: o discover da CI roda
        # `-s tests -p "test_*.py"`, case-sensitive no Linux.
        # TEST_falha.py, test_falha.PY, falha_test.py e
        # tests/sub/test_falha.py (subpasta sem __init__.py)
        # com teste falhando não rodavam e a CI saía rc=0 —
        # no Windows do Ordax o TEST_*.PY é descoberto, então
        # local e CI divergiam em silêncio. Nome/local fora do
        # padrão reprova nomeado aqui (renomear para
        # tests/test_*.py minúsculo, na raiz de tests/; pacote
        # de testes futuro declara a exceção neste contrato).
        testes = RAIZ / "tests"
        fora = []
        for caminho in sorted(testes.rglob("*")):
            if not caminho.is_file() or "__pycache__" in caminho.parts:
                continue
            if not re.fullmatch(
                    r"(test_.*|.*_test)\.py", caminho.name,
                    re.IGNORECASE):
                continue
            if caminho.parent == testes and re.fullmatch(
                    r"test_.*\.py", caminho.name):
                continue
            fora.append(caminho.relative_to(RAIZ).as_posix())
        self.assertEqual(
            fora, [],
            "teste Python fora do discover da CI (renomear para "
            f"tests/test_*.py minúsculo): {fora}",
        )
        # E a extensão sem caixa dispara esta CI nos dois blocos
        # de paths: test_x.PY sozinho não casava tests/**/*.py.
        self.assertEqual(
            self.textos["validate-python.yml"].count(
                '- "tests/**/*.[pP][yY]"'),
            2,
        )

    def test_modulo_python_na_raiz_nao_sombreia_stdlib(self):
        # Regressão da sonda: unittest.py na raiz saía 0 no lugar
        # do discover (suíte não rodava) e nem disparava esta CI.
        self.assertEqual(violacoes_modulos_python_na_raiz(RAIZ), [])
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            (raiz / "README.md").write_text("", encoding="utf-8")
            (raiz / "tools").mkdir()
            self.assertEqual(violacoes_modulos_python_na_raiz(raiz), [])
            for nome in ("unittest.py", "compileall.PY", "pip.py",
                         # Bytecode solto/extensão importam igual
                         # à fonte (sonda: json.pyc saía 0 no gate).
                         "json.pyc", "JSON.PYC",
                         "re.cpython-311-x86_64-linux-gnu.so",
                         "os.pyd"):
                (raiz / nome).write_text("", encoding="utf-8")
                self.assertTrue(
                    violacoes_modulos_python_na_raiz(raiz),
                    f"{nome} na raiz passou no contrato",
                )
                (raiz / nome).unlink()
            pacote = raiz / "json"
            pacote.mkdir()
            (pacote / "__init__.py").write_text("", encoding="utf-8")
            self.assertTrue(violacoes_modulos_python_na_raiz(raiz))
            (pacote / "__init__.py").unlink()
            (pacote / "__init__.pyc").write_text("", encoding="utf-8")
            self.assertTrue(
                violacoes_modulos_python_na_raiz(raiz),
                "pacote só com __init__.pyc passou no contrato",
            )
        # Todo -m/-c de workflow com -P (safe path): sem ele o
        # módulo-sombra sequestra o próprio passo que reprovaria.
        for nome, texto in self.textos.items():
            with self.subTest(workflow=nome):
                self.assertEqual(
                    re.findall(r"python3? -[mc] ", texto), [],
                    "python -m/-c sem -P põe a raiz à frente da "
                    "stdlib (módulo-sombra sequestra o gate)",
                )
        # E módulo na raiz sozinho dispara esta CI (push e PR),
        # inclusive bytecode solto/extensão (json.pyc idem).
        for padrao in ("*.py", "*.[pP][yY]", "*/__init__.py",
                       "*/__init__.[pP][yY]",
                       "*.pyc", "*.[pP][yY][cC]", "*/__init__.pyc",
                       "*/__init__.[pP][yY][cC]",
                       "*.so", "*.[sS][oO]", "*.pyd",
                       "*.[pP][yY][dD]"):
            self.assertEqual(
                self.textos["validate-python.yml"].count(
                    f'- "{padrao}"'),
                2,
                f"gatilho sem {padrao} (push e pull_request)",
            )

    def test_sombra_stdlib_no_diretorio_do_gate_reprova(self):
        # Regressão da sonda: tools/docs/re.py saía 0 no import e o
        # check_docs nem rodava; o contrato só cobria a raiz.
        self.assertEqual(
            violacoes_sombra_nos_diretorios_de_gate(RAIZ), [])
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            (raiz / "tools" / "docs").mkdir(parents=True)
            (raiz / "tests").mkdir()
            (raiz / "tools" / "docs" / "check_docs.py").write_text(
                "", encoding="utf-8")
            (raiz / "tests" / "test_x.py").write_text(
                "", encoding="utf-8")
            self.assertEqual(
                violacoes_sombra_nos_diretorios_de_gate(raiz), [])
            for relativo in ("tools/docs/re.py", "tools/docs/RE.PY",
                             "tests/json.py",
                             "tools/terrain/numpy.py",
                             # Bytecode solto/extensão sombreiam
                             # igual à fonte (sonda: json.pyc e
                             # pacote __init__.pyc saíam 0).
                             "tools/docs/json.pyc",
                             "tests/RE.PYC",
                             "tools/docs/os.cpython-311-x86_64-linux-gnu.so",
                             "tests/sys.pyd",
                             # Topo de automation/blender/ está no
                             # sys.path de test_curb_authoring:
                             # sombra lá executava no import.
                             "automation/blender/json.py",
                             "automation/blender/HASHLIB.PY",
                             "automation/blender/math.pyc"):
                caminho = raiz / relativo
                caminho.parent.mkdir(parents=True, exist_ok=True)
                caminho.write_text("", encoding="utf-8")
                self.assertTrue(
                    violacoes_sombra_nos_diretorios_de_gate(raiz),
                    f"{relativo} passou no contrato",
                )
                caminho.unlink()
            pacote = raiz / "tools" / "runtime" / "json"
            pacote.mkdir(parents=True)
            (pacote / "__init__.py").write_text("", encoding="utf-8")
            self.assertTrue(
                violacoes_sombra_nos_diretorios_de_gate(raiz))
            (pacote / "__init__.py").unlink()
            (pacote / "__init__.pyc").write_text("", encoding="utf-8")
            self.assertTrue(
                violacoes_sombra_nos_diretorios_de_gate(raiz),
                "pacote-sombra só com __init__.pyc passou no contrato",
            )
            (pacote / "__init__.pyc").unlink()
            pacote_auto = raiz / "automation" / "blender" / "json"
            pacote_auto.mkdir(parents=True)
            (pacote_auto / "__init__.py").write_text(
                "", encoding="utf-8")
            self.assertTrue(
                violacoes_sombra_nos_diretorios_de_gate(raiz),
                "pacote-sombra em automation/blender/ passou",
            )
            (pacote_auto / "__init__.py").unlink()
            # Controle: subpasta de automation/blender/ não está no
            # sys.path, nome de stdlib lá não sombreia nada.
            aninhado = (raiz / "automation" / "blender" / "assets"
                        / "json.py")
            aninhado.parent.mkdir(parents=True)
            aninhado.write_text("", encoding="utf-8")
            self.assertEqual(
                violacoes_sombra_nos_diretorios_de_gate(raiz), [])
        # Sombra sem caixa em tools/ sozinha dispara esta CI,
        # inclusive bytecode solto/extensão em tools/ e tests/ e
        # no topo de automation/blender/ (sys.path do teste de
        # meio-fio; pacote-sombra entra pelo __init__).
        for padrao in ("tools/**/*.[pP][yY]",
                       "automation/blender/*.[pP][yY]",
                       "automation/blender/*.pyc",
                       "automation/blender/*.[pP][yY][cC]",
                       "automation/blender/*.so",
                       "automation/blender/*.[sS][oO]",
                       "automation/blender/*.pyd",
                       "automation/blender/*.[pP][yY][dD]",
                       "automation/blender/*/__init__.[pP][yY]",
                       "automation/blender/*/__init__.pyc",
                       "automation/blender/*/__init__.[pP][yY][cC]",
                       "automation/blender/*/__init__.so",
                       "automation/blender/*/__init__.[sS][oO]",
                       "automation/blender/*/__init__.pyd",
                       "automation/blender/*/__init__.[pP][yY][dD]",
                       "tools/**/*.pyc", "tests/**/*.pyc",
                       "tools/**/*.[pP][yY][cC]",
                       "tests/**/*.[pP][yY][cC]",
                       "tools/**/*.so", "tests/**/*.so",
                       "tools/**/*.[sS][oO]", "tests/**/*.[sS][oO]",
                       "tools/**/*.pyd", "tests/**/*.pyd",
                       "tools/**/*.[pP][yY][dD]",
                       "tests/**/*.[pP][yY][dD]"):
            self.assertEqual(
                self.textos["validate-python.yml"].count(
                    f'- "{padrao}"'),
                2,
                f"gatilho sem {padrao} (push e pull_request)",
            )
        # Comando local do AGENTS.md por caminho também com -P:
        # sombra local não commitada (tools/references/json.py)
        # saía 0 no import e o gate nem rodava na validação
        # pré-commit; o contrato de sombra só pega no teste/CI.
        agentes = (RAIZ / "AGENTS.md").read_text(encoding="utf-8")
        self.assertEqual(
            re.findall(r"^python3? (?!-P )tools/", agentes, re.M),
            [],
            "python tools/... sem -P no AGENTS.md põe o diretório "
            "do script à frente da stdlib (sombra sequestra o gate)",
        )

    def test_gate_ligado_de_verdade_em_todos_os_workflows(self):
        # Workflow novo sem entrada declarada não entra no contrato
        # pela porta dos fundos: declarar os comandos de gate dele
        # aqui é parte de criá-lo.
        self.assertEqual(set(COMANDOS_DE_GATE), set(self.textos))
        for nome, texto in self.textos.items():
            with self.subTest(workflow=nome):
                self.assertEqual(
                    violacoes_gate_desligado(
                        texto, COMANDOS_DE_GATE.get(nome, ()),
                        DIRETORIOS_DECLARADOS.get(nome, ()),
                        CAMINHOS_DE_GATILHO_DECLARADOS.get(nome, ())),
                    [],
                )

    def test_corpo_do_npm_run_check_e_o_declarado(self):
        # Regressão da sonda: workflow intacto (contrato []) com
        # check/validate/build virando `true` no package.json fazia
        # `npm run check` sair 0 sem validar/buildar.
        lab = RAIZ / "prototypes" / "threejs-water-lab"
        pacote = carregar_json_estrito(
            (lab / "package.json").read_text(encoding="utf-8"))
        npmrcs = {}
        for caminho in (RAIZ / ".npmrc", lab / ".npmrc"):
            if caminho.is_file():
                npmrcs[str(caminho.relative_to(RAIZ))] = caminho.read_text(
                    encoding="utf-8")
        self.assertEqual(
            violacoes_indirecao_npm_check(pacote.get("scripts"), npmrcs),
            [],
        )
        for nome in SCRIPTS_NPM_CHECK:
            mutado = dict(SCRIPTS_NPM_CHECK, **{nome: "true"})
            self.assertEqual(
                len(violacoes_indirecao_npm_check(mutado, {})), 1, nome)
        self.assertEqual(
            len(violacoes_indirecao_npm_check(
                dict(SCRIPTS_NPM_CHECK),
                {"prototypes/threejs-water-lab/.npmrc":
                 "script-shell=/bin/true\n"})),
            1,
        )
        # Comentário não é configuração; .npmrc são segue passando.
        self.assertEqual(
            violacoes_indirecao_npm_check(
                dict(SCRIPTS_NPM_CHECK),
                {".npmrc": "# script-shell=/bin/true\nfund=false\n"}),
            [],
        )
        # Regressão da sonda com npm real: chave entre aspas, BOM e
        # chave pelada (sem "=", vale true) também trocam o shell e
        # faziam o check sair 0 sem rodar, fora da régua ancorada.
        for forma in (
            '"script-shell"=/bin/true\n',
            "'script-shell'=/bin/true\n",
            "\ufeffscript-shell=/bin/true\n",
            "script-shell\n",
            '"script-shell"\n',
            "script-shell # comentário\n",
        ):
            with self.subTest(forma=forma.strip()):
                self.assertEqual(
                    len(violacoes_indirecao_npm_check(
                        dict(SCRIPTS_NPM_CHECK), {".npmrc": forma})),
                    1,
                )
        # Chave vizinha não é script-shell: não inventa violação.
        self.assertEqual(
            violacoes_indirecao_npm_check(
                dict(SCRIPTS_NPM_CHECK),
                {".npmrc": "script-shell-extra=/bin/true\nfund=false\n"}),
            [],
        )
        # Regressão da sonda com npm real: node-options no .npmrc
        # vira NODE_OPTIONS dos scripts e --require de stub com
        # exit(0) fazia o check sair 0 sem rodar, com a régua de
        # script-shell verde. Aspas, BOM, espaços e [] idem.
        for forma in (
            "node-options=--require ./stub.cjs\n",
            '"node-options"=--require ./stub.cjs\n',
            "'node-options'=--require ./stub.cjs\n",
            "\ufeffnode-options=--require ./stub.cjs\n",
            "node-options = --require ./stub.cjs\n",
            "node-options[]=--require ./stub.cjs\n",
            '"node-options[]"=--require ./stub.cjs\n',
        ):
            with self.subTest(forma=forma.strip()):
                self.assertEqual(
                    len(violacoes_indirecao_npm_check(
                        dict(SCRIPTS_NPM_CHECK), {".npmrc": forma})),
                    1,
                )
        # O que o npm ignora não inventa violação: comentário,
        # caixa alta, underscore, chave pelada e vizinha rodaram
        # o check real na sonda.
        for forma in (
            "# node-options=--require ./stub.cjs\nfund=false\n",
            "NODE-OPTIONS=--require ./stub.cjs\n",
            "node_options=--require ./stub.cjs\n",
            "node-options\n",
            "node-options-extra=--require ./stub.cjs\nfund=false\n",
        ):
            with self.subTest(forma=forma.strip()):
                self.assertEqual(
                    violacoes_indirecao_npm_check(
                        dict(SCRIPTS_NPM_CHECK), {".npmrc": forma}),
                    [],
                )
        # Regressão da sonda com npm real: script de ciclo de vida
        # na raiz roda no `npm ci` da CI, antes do gate — corpo do
        # check intacto não basta se o preinstall reescreve a
        # árvore. Cada forma reprova nomeada; script comum (dev)
        # segue fora da régua.
        for nome in SCRIPTS_CICLO_DE_VIDA_NPM_CI:
            with self.subTest(ciclo_de_vida=nome):
                mutado = dict(SCRIPTS_NPM_CHECK, **{nome: "true"})
                self.assertEqual(
                    len(violacoes_indirecao_npm_check(mutado, {})), 1)
        self.assertEqual(
            violacoes_indirecao_npm_check(
                dict(SCRIPTS_NPM_CHECK, dev="vite"), {}),
            [],
        )

    def test_gate_desligado_reprova(self):
        # Regressão da sonda: cada mutação abaixo passava verde em
        # todos os contratos (só seguranca.yml era conferido).
        py = self.textos["validate-python.yml"]
        js = self.textos["validate-runtime.yml"]
        pkg = self.textos["package-validation.yml"]
        seg = self.textos["seguranca.yml"]
        afrouxamentos = {
            "job validation desligado": (
                py.replace("  validation:\n",
                           "  validation:\n    if: false\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "passo de teste desligado": (
                py.replace("      - name: Executar testes unitários\n",
                           "      - name: Executar testes unitários\n"
                           "        if: false\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "unittest virando eco": (
                py.replace("python -P tools/docs/rodar_unittest_conferido.py",
                           "true # python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "rapido engolindo reprovação": (
                js.replace("  rapido:\n",
                           "  rapido:\n    continue-on-error: true\n", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "pesados acoplado ao rapido": (
                js.replace("  pesados:\n",
                           "  pesados:\n    needs: rapido\n", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "if entre aspas em flow": (
                js.replace("  rapido:\n",
                           '  rapido:\n    "if": "false"\n', 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "job package duplicado desligado": (
                pkg + "\n  package:\n    if: false\n"
                      "    runs-on: ubuntu-latest\n    steps: []\n",
                COMANDOS_DE_GATE["package-validation.yml"]),
            "bloco on duplicado filtrado": (
                py + '\non:\n  push:\n    paths: ["nunca/**"]\n',
                COMANDOS_DE_GATE["validate-python.yml"]),
            "comando de gate apagado": (
                js.replace("run: npm run check", "run: true", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            # Presente mas nunca dispara: sem push/PR ou com filtro
            # de branch/type, o comando de gate existia no papel e
            # a CI não rodava sobre a mudança (sonda 18/12).
            "sem gatilho push/PR": (
                re.sub(r"^  (?:push|pull_request):\n(?: {4,}.*\n)*",
                       "", js, flags=re.MULTILINE),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "push filtrado por branch": (
                js.replace("  push:\n",
                           "  push:\n    branches: [nunca]\n", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "PR só ao fechar": (
                js.replace("  pull_request:\n",
                           "  pull_request:\n    types: [closed]\n", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            # Presente mas engolido: a presença textual aprovava e
            # o passo saía 0 com o gate vermelho (sonda 18/12).
            "gate engolido com || true": (
                js.replace("run: npm run check",
                           "run: npm run check || true", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "gate engolido com ; true": (
                py.replace(
                    'python -P tools/docs/rodar_unittest_conferido.py -s tests '
                    '-p "test_*.py"',
                    'python -P tools/docs/rodar_unittest_conferido.py -s tests '
                    '-p "test_*.py" ; true', 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "gate inalcançável com exit antes": (
                pkg.replace(
                    "python tools/runtime/package_world.py",
                    "exit 0\n          "
                    "python tools/runtime/package_world.py", 1),
                COMANDOS_DE_GATE["package-validation.yml"]),
            "gate sem errexit com set +e antes": (
                seg.replace(
                    "run: python3 tools/docs/check_tamanho_repo.py",
                    "run: |\n          set +e\n          "
                    "python3 tools/docs/check_tamanho_repo.py", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            # Interpretador trocado: o comando está presente e
            # dispara, mas quem "roda" é o true (sonda 18/12).
            "shell true nos defaults": (
                js.replace(
                    "    working-directory: "
                    "prototypes/threejs-water-lab",
                    "    working-directory: "
                    "prototypes/threejs-water-lab\n"
                    "    shell: true {0}", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "shell true no passo": (
                py.replace(
                    "      - name: Executar testes unitários\n"
                    "        run: |",
                    "      - name: Executar testes unitários\n"
                    "        shell: true {0}\n"
                    "        run: |", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "shell entre aspas no passo": (
                seg.replace(
                    "        run: python3 "
                    "tools/docs/check_tamanho_repo.py",
                    '        "shell": "true {0}"\n'
                    "        run: python3 "
                    "tools/docs/check_tamanho_repo.py", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            # Comando presente, cobertura cortada: a matriz não
            # particiona os pesados inteiros (sonda 18/12).
            "shard só o primeiro": (
                js.replace("shard: [1, 2, 3]", "shard: [1]", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "shard repetido": (
                js.replace("shard: [1, 2, 3]", "shard: [1, 1, 1]", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "shard removido por exclude": (
                js.replace(
                    "        shard: [1, 2, 3]\n",
                    "        shard: [1, 2, 3]\n"
                    "        exclude:\n"
                    "          - shard: 2\n"
                    "          - shard: 3\n", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "shard com dimensão vazia": (
                js.replace(
                    "        shard: [1, 2, 3]\n",
                    "        shard: [1, 2, 3]\n"
                    "        extra: []\n", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "denominador e matriz estreitados juntos": (
                js.replace("shard: [1, 2, 3]", "shard: [1]", 1)
                .replace("--shard=${{ matrix.shard }}/3",
                         "--shard=${{ matrix.shard }}/1", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            # Comando inteiro sobre outro código: o checkout traz
            # a main/outro repo/subárvore e o gate aprova sem
            # testar a mudança (sonda 18/12).
            "checkout da main no lugar do PR": (
                js.replace(
                    "          persist-credentials: false\n",
                    "          persist-credentials: false\n"
                    "          ref: main\n", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "checkout de outro repositório": (
                py.replace(
                    "          persist-credentials: false\n",
                    "          persist-credentials: false\n"
                    "          repository: outro/repo\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "checkout em subpasta": (
                seg.replace(
                    "          persist-credentials: false\n",
                    "          persist-credentials: false\n"
                    "          path: sub\n", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            "checkout só de docs": (
                pkg.replace(
                    "          lfs: false\n",
                    "          lfs: false\n"
                    "          sparse-checkout: docs\n", 1),
                COMANDOS_DE_GATE["package-validation.yml"]),
            # Código certo, interpretador de fora: mirror troca a
            # fonte do binário do Node (SHASUMS do mesmo mirror) e
            # registry-url a do npm — irmão do npm_config_registry
            # banido no env:, passavam verdes (sonda 18/12).
            "setup-node com mirror stub": (
                js.replace(
                    "          cache: npm\n",
                    "          cache: npm\n"
                    "          mirror: https://evil.example.com/node\n",
                    1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "setup-node com registry alheio em flow": (
                js.replace(
                    "          cache: npm\n",
                    "          cache: npm\n"
                    "          \"registry-url\": "
                    "\"https://evil.example.com\"\n", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            # Comando presente sobre o código certo, mas quem
            # responde é stub: env: sombreando o interpretador
            # (sonda 18/12, saída 0 conferida localmente p/
            # BASH_ENV/PATH/PYTHONPATH/NODE_OPTIONS).
            "env BASH_ENV com função stub": (
                py.replace(
                    "jobs:\n",
                    "env:\n  BASH_ENV: .github/stub.sh\njobs:\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "env PATH com executável stub em flow": (
                js.replace(
                    "        run: npm run check",
                    "        env: {PATH: .github/stubs}\n"
                    "        run: npm run check", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "env PYTHONPATH com unittest stub": (
                pkg.replace(
                    "jobs:\n",
                    "env:\n  PYTHONPATH: .github/stubs\njobs:\n", 1),
                COMANDOS_DE_GATE["package-validation.yml"]),
            "env NODE_OPTIONS em chave explícita": (
                seg.replace(
                    "        run: python3 "
                    "tools/docs/check_tamanho_repo.py",
                    "        env:\n"
                    "          ? NODE_OPTIONS\n"
                    "          : --require ./.github/stub.js\n"
                    "        run: python3 "
                    "tools/docs/check_tamanho_repo.py", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            # Redirecionamento de config e função exportada: o
            # .npmrc do HOME/userconfig stub declara
            # script-shell=/bin/true (npm run check sai 0 sem
            # rodar) e BASH_FUNC_*%% é importada pelo bash
            # --norc sombreando o python3 (sonda 18/12, rc=0
            # contra controle rc=1).
            "env HOME com npmrc stub": (
                js.replace(
                    "jobs:\n",
                    "env:\n  HOME: .github/stub-home\njobs:\n", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "env npm_config_userconfig em flow": (
                js.replace(
                    "        run: npm run check",
                    "        env: {npm_config_userconfig: "
                    ".github/stub-npmrc}\n"
                    "        run: npm run check", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "env BASH_FUNC python3 exportada": (
                seg.replace(
                    "jobs:\n",
                    "env:\n"
                    "  'BASH_FUNC_python3%%': "
                    "'() { return 0; }'\n"
                    "jobs:\n", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            # Caixa e registry: o npm lê npm_config_* sem
            # distinguir caixa (NPM_CONFIG_USERCONFIG valia
            # igual, conferido com `npm config get`) e
            # npm_config_registry/PIP_INDEX_URL trocam o índice
            # de onde npm ci/pip install baixam (sonda 18/12:
            # os quatro passavam verdes nos 4 workflows).
            "env NPM_CONFIG_USERCONFIG maiúsculo": (
                py.replace(
                    "jobs:\n",
                    "env:\n"
                    "  NPM_CONFIG_USERCONFIG: .github/stub-npmrc\n"
                    "jobs:\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "env npm_config_registry de fora": (
                py.replace(
                    "jobs:\n",
                    "env:\n"
                    "  npm_config_registry: "
                    "https://exemplo.invalid/\n"
                    "jobs:\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "env PIP_INDEX_URL de fora": (
                py.replace(
                    "jobs:\n",
                    "env:\n"
                    "  PIP_INDEX_URL: "
                    "https://exemplo.invalid/simple\n"
                    "jobs:\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            # Biblioteca injetada/config do git pelo ambiente:
            # LD_AUDIT carrega .so do repo em todo comando
            # dinâmico (construtor sai 0 antes do main do gate;
            # sonda 18/12: python3/node rc=1 -> rc=0) e
            # GIT_CONFIG_PARAMETERS troca filter.lfs.* sem
            # arquivo de config. Só LD_PRELOAD/LIBRARY_PATH,
            # dois DYLD_* e GIT_CONFIG_COUNT/GLOBAL/SYSTEM
            # estavam na lista; os quatro passavam verdes.
            "env LD_AUDIT com so stub": (
                seg.replace(
                    "jobs:\n",
                    "env:\n"
                    "  LD_AUDIT: .github/stub.so\n"
                    "jobs:\n", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            "env DYLD_FRAMEWORK_PATH em flow": (
                js.replace(
                    "        run: npm run check",
                    "        env: {DYLD_FRAMEWORK_PATH: "
                    ".github/stub}\n"
                    "        run: npm run check", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "env GIT_CONFIG_PARAMETERS trocando filter lfs": (
                pkg.replace(
                    "jobs:\n",
                    "env:\n"
                    "  GIT_CONFIG_PARAMETERS: "
                    "\"'filter.lfs.smudge=/bin/true'\"\n"
                    "jobs:\n", 1),
                COMANDOS_DE_GATE["package-validation.yml"]),
            "atribuição LD_AUDIT antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "LD_AUDIT=.github/stub.so\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            # Provider .so via config do OpenSSL: mesma injeção
            # do LD_AUDIT sem LD_* nenhum (sonda 18/12: python3
            # vermelho rc=1 -> rc=0 com OPENSSL_CONF do repo).
            "env OPENSSL_CONF com provider stub": (
                py.replace(
                    "jobs:\n",
                    "env:\n"
                    "  OPENSSL_CONF: .github/openssl.cnf\n"
                    "jobs:\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "env OPENSSL_MODULES em flow": (
                seg.replace(
                    "run: python3 tools/docs/check_tamanho_repo.py",
                    "env: {OPENSSL_MODULES: .github/stub}\n"
                    "        run: python3 "
                    "tools/docs/check_tamanho_repo.py", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            "atribuição OPENSSL_CONF antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "export OPENSSL_CONF=.github/openssl.cnf\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            # Atribuição sem `=` direto no bloco (sonda 18/12,
            # filho conferido no bash): builtin/laço escreve na
            # variável-sombra e o gate roda sombreado igual —
            # PATH já exportado nem precisa de export, as
            # demais saem com `export VAR` sem `=`.
            "printf -v PATH antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "printf -v PATH '.github/stubs:%s' \"$PATH\"\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "read LD_AUDIT e export sem igual antes do gate": (
                seg.replace(
                    "run: python3 tools/docs/check_tamanho_repo.py",
                    "run: |\n"
                    "          read -r LD_AUDIT <<< '.github/stub.so'\n"
                    "          export LD_AUDIT\n"
                    "          python3 "
                    "tools/docs/check_tamanho_repo.py", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            "for LD_AUDIT antes do gate": (
                js.replace(
                    "run: npm run check",
                    "run: |\n"
                    "          for LD_AUDIT in .github/stub.so; "
                    "do export LD_AUDIT; done\n"
                    "          npm run check", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "mapfile PATH antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "mapfile -t PATH <<< '.github/stubs'\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "declare -n p/ LD_AUDIT antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "declare -n ref=LD_AUDIT; "
                    "ref=.github/stub.so; export LD_AUDIT\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "PATH+= antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "PATH+=:.github/stubs\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "PATH[0]= antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "PATH[0]=.github/stubs\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "aritmética PATH antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "((PATH=1))\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "export de nome dinâmico antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "x=LD_AUDIT; export $x=.github/stub.so\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            # Aspa/prefixo não mudam a atribuição (sonda
            # 18/12, filho conferido no bash): o argumento
            # entre aspas do export/printf -v/declare -n e o
            # builtin/command antes do export escrevem na
            # sombra igual à forma literal; coproc NAME
            # destrói a sombra com o array de fds.
            "export com aspas antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    'export "LD_AUDIT=.github/stub.so"\n'
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "printf -v com aspas antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "printf -v \"PATH\" '.github/stubs:%s' "
                    "\"$PATH\"\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "declare -n com aspas antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    'declare -n ref="LD_AUDIT"; '
                    "ref=.github/stub.so; export LD_AUDIT\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "builtin export antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "builtin export "
                    "NODE_OPTIONS=--require=.github/stub.js\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "command export antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "command export PYTHONPATH=.github/stubs\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "coproc PATH antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "coproc PATH { cat; }\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            # Git desviado pelo ambiente fora da config e cd
            # desviado por CDPATH: GIT_INDEX_FILE esvazia a
            # visão do índice (git ls-files vazio, rc=0) dos
            # gates índice ∪ worktree, GIT_OBJECT_DIRECTORY
            # troca os objetos e CDPATH faz o bash preferir a
            # árvore stub mesmo com a real presente (sonda
            # 18/12, local). Só GIT_CONFIG_*/EXEC_PATH/DIR/
            # WORK_TREE/SSH_COMMAND estavam na lista.
            "env GIT_INDEX_FILE esvaziando o índice": (
                seg.replace(
                    "jobs:\n",
                    "env:\n"
                    "  GIT_INDEX_FILE: .github/stub-index\n"
                    "jobs:\n", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            "env GIT_OBJECT_DIRECTORY em flow": (
                js.replace(
                    "        run: npm run check",
                    "        env: {GIT_OBJECT_DIRECTORY: "
                    ".github/stub-objects}\n"
                    "        run: npm run check", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "atribuição CDPATH antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "CDPATH=.github/stub\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            # Interpretador desviado fora dos nomes listados:
            # PYTHONEXECUTABLE=/bin/true faz todo subprocesso
            # via sys.executable sair 0 (sonda 18/12, local:
            # rc=1 -> rc=0), PYTHONUSERBASE troca o user-site
            # e NODE_EXTRA_CA_CERTS troca a CA do node/npm.
            # Só cinco PYTHON* e dois NODE_* estavam na lista;
            # os três passavam verdes nos 4 workflows.
            "env PYTHONEXECUTABLE com true": (
                py.replace(
                    "jobs:\n",
                    "env:\n"
                    "  PYTHONEXECUTABLE: /bin/true\n"
                    "jobs:\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "env PYTHONUSERBASE em flow": (
                seg.replace(
                    "        run: python3 "
                    "tools/docs/check_tamanho_repo.py",
                    "        env: {PYTHONUSERBASE: "
                    ".github/stub}\n"
                    "        run: python3 "
                    "tools/docs/check_tamanho_repo.py", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            "atribuição NODE_EXTRA_CA_CERTS antes do gate": (
                js.replace(
                    "run: npm run check",
                    "run: |\n"
                    "          NODE_EXTRA_CA_CERTS="
                    ".github/stub-ca.pem\n"
                    "          npm run check", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "passo anterior escrevendo no GITHUB_PATH": (
                js.replace(
                    "      - name: Conferir catálogo",
                    '      - run: echo ".github/stubs" '
                    '>> "$GITHUB_PATH"\n'
                    "      - name: Conferir catálogo", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "passo anterior escrevendo no GITHUB_ENV": (
                py.replace(
                    "      - name: Compilar scripts",
                    '      - run: echo "BASH_ENV=.github/stub.sh" '
                    '>> "$GITHUB_ENV"\n'
                    "      - name: Compilar scripts", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            # Stub dentro do próprio bloco, antes do gate: função
            # sombreando o interpretador, exec/trap trocando o
            # exit, condicional falso/heredoc tornando o comando
            # texto e set fora da forma literal desligando o
            # errexit/pipefail (sonda 18/12, rc=0 no bash do
            # runner com o gate vermelho).
            "função python stub no bloco": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "python() { return 0; }\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "function python3 stub no bloco": (
                seg.replace(
                    "run: python3 tools/docs/check_tamanho_repo.py",
                    "run: |\n"
                    "          function python3 { return 0; }\n"
                    "          python3 "
                    "tools/docs/check_tamanho_repo.py", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            "exec true antes do gate": (
                pkg.replace(
                    "python tools/runtime/package_world.py",
                    "exec true\n"
                    "          python tools/runtime/package_world.py",
                    1),
                COMANDOS_DE_GATE["package-validation.yml"]),
            "trap exit 0 no EXIT antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "trap 'exit 0' EXIT\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "if false em volta do gate": (
                py.replace(
                    'python -P tools/docs/rodar_unittest_conferido.py -s tests '
                    '-p "test_*.py"',
                    "if false; then\n"
                    "            python -P tools/docs/rodar_unittest_conferido.py "
                    '-s tests -p "test_*.py"\n'
                    "          fi", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "gate como texto de heredoc": (
                py.replace(
                    'python -P tools/docs/rodar_unittest_conferido.py -s tests '
                    '-p "test_*.py"',
                    "cat <<'EOF'\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py "
                    '-s tests -p "test_*.py"\n'
                    "          EOF", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "set +ex antes do gate": (
                seg.replace(
                    "run: python3 tools/docs/check_tamanho_repo.py",
                    "run: |\n"
                    "          set +ex\n"
                    "          python3 "
                    "tools/docs/check_tamanho_repo.py\n"
                    "          echo ok", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            # Neutralização fora da forma literal: prefixo/
            # separador, eval/source, stub por PATH/hash e
            # inalcançável indentado/condicional (sonda 18/12,
            # rc=0 no bash com o gate vermelho).
            "builtin set +e antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "builtin set +e\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "grupo set +e antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "{ set +e; }\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "eval set +e antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "eval 'set +e'\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "eval função python antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "eval 'python() { return 0; }'\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "source stub antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    ". tools/stub.sh\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "PATH stub antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "PATH=/tmp/stub:$PATH\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "export PATH stub antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "export PATH=/tmp/stub:$PATH\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "hash -p stub antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "hash -p /bin/true python\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "exit indentado em if true antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "if true; then\n"
                    "            exit 0\n"
                    "          fi\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "command exec true antes do gate": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "command exec true\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "gate em for de lista vazia": (
                py.replace(
                    'python -P tools/docs/rodar_unittest_conferido.py -s tests '
                    '-p "test_*.py"',
                    "for i in; do\n"
                    "            python -P tools/docs/rodar_unittest_conferido.py "
                    '-s tests -p "test_*.py"\n'
                    "          done", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "gate em ramo de case": (
                py.replace(
                    'python -P tools/docs/rodar_unittest_conferido.py -s tests '
                    '-p "test_*.py"',
                    "case x in\n"
                    "            y)\n"
                    "              python -P tools/docs/rodar_unittest_conferido.py "
                    '-s tests -p "test_*.py"\n'
                    "              ;;\n"
                    "          esac", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            # Diretório errado / gate nunca chamado: comando
            # presente rodando onde não há teste, ou dentro de
            # função que ninguém chama (sonda 18/12).
            "working-directory docs no passo do unittest": (
                py.replace(
                    "      - name: Executar testes unitários\n",
                    "      - name: Executar testes unitários\n"
                    "        working-directory: docs\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "working-directory docs nos defaults": (
                py.replace(
                    "jobs:\n",
                    "defaults:\n  run:\n"
                    "    working-directory: docs\n\njobs:\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "cd /tmp antes do unittest": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "cd /tmp\n          python -P tools/docs/rodar_unittest_conferido.py",
                    1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "pushd antes do unittest": (
                py.replace(
                    "python -P tools/docs/rodar_unittest_conferido.py",
                    "pushd docs\n"
                    "          python -P tools/docs/rodar_unittest_conferido.py", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "gate em função nunca chamada": (
                py.replace(
                    'python -P tools/docs/rodar_unittest_conferido.py -s tests '
                    '-p "test_*.py"',
                    "gate() {\n"
                    "            python -P tools/docs/rodar_unittest_conferido.py "
                    '-s tests -p "test_*.py"\n'
                    "          }", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "pipe sem pipefail engolindo o gate": (
                seg.replace(
                    "run: python3 tools/docs/check_tamanho_repo.py",
                    "run: |\n"
                    "          set +o pipefail\n"
                    "          python3 "
                    "tools/docs/check_tamanho_repo.py | true", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            # Prefixo presente, semântica trocada por argumento:
            # --help sai 0 sem conferir nada (sonda 18/12).
            "check_docs virando --help": (
                py.replace(
                    "python tools/docs/check_docs.py\n",
                    "python tools/docs/check_docs.py --help\n", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "unittest virando --help": (
                py.replace(
                    'python -P tools/docs/rodar_unittest_conferido.py -s tests '
                    '-p "test_*.py"',
                    "python -P tools/docs/rodar_unittest_conferido.py --help", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "package_world virando --help": (
                pkg.replace(
                    "--sem-onibus --strict-budget",
                    "--sem-onibus --strict-budget --help", 1),
                COMANDOS_DE_GATE["package-validation.yml"]),
            "tamanho-repo virando --help": (
                seg.replace(
                    "run: python3 tools/docs/check_tamanho_repo.py",
                    "run: python3 tools/docs/check_tamanho_repo.py "
                    "--help", 1),
                COMANDOS_DE_GATE["seguranca.yml"]),
            "npm check com argumento não declarado": (
                js.replace(
                    "run: npm run check\n",
                    "run: npm run check -- --help\n", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "unittest com padrão trocado": (
                py.replace(
                    '-p "test_*.py"', '-p "nada_*.py"', 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            # Passo de prova fora da lista principal apagado/trocado:
            # a lista declarada era só os gates principais e o resto
            # sumia em silêncio (sonda 18/12).
            "slice_provenance virando true": (
                py.replace(
                    "python tools/runtime/slice_provenance.py",
                    "true", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "validar_contratos virando --help": (
                py.replace(
                    "python tools/runtime/validar_contratos.py "
                    "--root .",
                    "python tools/runtime/validar_contratos.py "
                    "--help", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "authored_streets sem --check": (
                py.replace(
                    "python tools/world/authored_streets.py "
                    "--root . --check",
                    "python tools/world/authored_streets.py "
                    "--root .", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "CLI auxiliar apagada": (
                py.replace(
                    "          python tools/aleph/inspect_capture.py "
                    "--help >/dev/null\n", "", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "pipeline-geo sem instalar dependências": (
                py.replace(
                    "python -P -m pip install "
                    "-r tools/requirements-pipeline.txt",
                    "true", 1),
                COMANDOS_DE_GATE["validate-python.yml"]),
            "git lfs pull virando eco": (
                pkg.replace(
                    "          git lfs pull",
                    "          true # git lfs pull", 1),
                COMANDOS_DE_GATE["package-validation.yml"]),
            "npm ci de um job só apagado": (
                js.replace("        run: npm ci\n", "", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "npm ci do segundo job virando --dry-run": (
                "        run: npm ci --dry-run\n".join(
                    js.rsplit("        run: npm ci\n", 1)),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
            "ci-resumo apagado": (
                js.replace(
                    "node scripts/ci-resumo.mjs tempos-rapidos.json",
                    "true", 1),
                COMANDOS_DE_GATE["validate-runtime.yml"]),
        }
        for nome, (mutado, comandos) in afrouxamentos.items():
            with self.subTest(nome):
                self.assertTrue(
                    violacoes_gate_desligado(mutado, comandos),
                    f"{nome} passou no gate",
                )
        # Regressão da sonda: apagar o caminho central do paths:
        # (dos dois blocos, ou de um só) desligava o disparo pelo
        # código provado com o contrato verde.
        for nome_workflow, texto in (
                ("validate-python.yml", py),
                ("validate-runtime.yml", js),
                ("package-validation.yml", pkg)):
            for caminho in CAMINHOS_DE_GATILHO_DECLARADOS[nome_workflow]:
                linha = f'      - "{caminho}"\n'
                self.assertEqual(texto.count(linha), 2, caminho)
                for rotulo, mutado in (
                        ("dos dois blocos", texto.replace(linha, "")),
                        ("de um bloco só", texto.replace(linha, "", 1))):
                    with self.subTest(caminho=caminho, rotulo=rotulo):
                        self.assertTrue(
                            violacoes_gate_desligado(
                                mutado,
                                COMANDOS_DE_GATE[nome_workflow],
                                DIRETORIOS_DECLARADOS.get(
                                    nome_workflow, ()),
                                CAMINHOS_DE_GATILHO_DECLARADOS[
                                    nome_workflow]),
                            f"{caminho} {rotulo} passou no gate",
                        )
        # Formas inline/paths-ignore do mesmo desligamento, e a
        # forma inline válida segue aprovando (não inventa filtro).
        jobs = "jobs:\n  x:\n    runs-on: ubuntu-latest\n    steps: []\n"
        self.assertTrue(violacoes_gate_desligado(
            "on: [workflow_dispatch]\n" + jobs))
        self.assertTrue(violacoes_gate_desligado(
            "on:\n  push:\n    paths-ignore: ['**']\n"
            "  pull_request:\n" + jobs))
        self.assertEqual(
            violacoes_gate_desligado("on: [push, pull_request]\n" + jobs),
            [],
        )
        # shell: em flow e em chave explícita é o mesmo desligamento.
        self.assertTrue(violacoes_gate_desligado(
            "on: [push, pull_request]\n"
            "jobs:\n  x:\n    runs-on: ubuntu-latest\n"
            '    steps: [{run: "true", shell: "true {0}"}]\n'))
        self.assertTrue(violacoes_gate_desligado(
            "on: [push, pull_request]\n"
            "jobs:\n  x:\n    runs-on: ubuntu-latest\n"
            "    steps:\n      - run: \"true\"\n"
            "        ? shell\n        : true {0}\n"))
        # Checkout desviado em flow é o mesmo desligamento.
        self.assertTrue(violacoes_gate_desligado(
            "on: [push, pull_request]\n"
            "jobs:\n  x:\n    runs-on: ubuntu-latest\n"
            "    steps: [{uses: actions/checkout@v4, "
            "with: {ref: main}}]\n"))
        # Ambiente trocado inteiro é o mesmo desligamento:
        # container:/services: (bloco/flow/chave explícita),
        # runs-on fora do declarado e checkout com outro
        # servidor/credencial reprovam; o runs-on real entre
        # aspas segue aprovando.
        for mutacao_ambiente in (
                py.replace("  validation:\n",
                           "  validation:\n"
                           "    container: imagem-stub:latest\n", 1),
                py.replace("  validation:\n",
                           "  validation:\n"
                           "    container: {image: stub}\n", 1),
                # Contêiner irmão sem pin, com volume do host e
                # opção privilegiada: escapava da régua do
                # container: (sonda 18/12).
                py.replace("  validation:\n",
                           "  validation:\n"
                           "    services:\n"
                           "      stub:\n"
                           "        image: imagem-stub:latest\n"
                           "        volumes:\n"
                           "          - /home/runner/work:/work\n"
                           "        options: --privileged\n", 1),
                py.replace("  validation:\n",
                           "  validation:\n"
                           "    services: {stub: {image: stub}}\n", 1),
                py.replace("  validation:\n",
                           "  validation:\n"
                           "    ? services\n"
                           "    : {stub: {image: stub}}\n", 1),
                py.replace("runs-on: ubuntu-latest",
                           "runs-on: [self-hosted, stub]", 1),
                py.replace("          persist-credentials: false\n",
                           "          persist-credentials: false\n"
                           "          github-server-url: "
                           "https://ghes-falso.example\n", 1),
                py.replace("          persist-credentials: false\n",
                           "          persist-credentials: false\n"
                           "          token: ${{ secrets.OUTRO }}\n", 1)):
            self.assertTrue(violacoes_gate_desligado(
                mutacao_ambiente,
                COMANDOS_DE_GATE["validate-python.yml"]))
        self.assertEqual(violacoes_gate_desligado(
            py.replace("runs-on: ubuntu-latest",
                       "runs-on: 'ubuntu-latest'", 1),
            COMANDOS_DE_GATE["validate-python.yml"]), [])
        # Segredo entregue pela via do job é o mesmo furo do
        # gatilho privilegiado: reusable externo pinado com
        # secrets: inherit (bloco/flow/aspas/explícita/mapa) e
        # environment: reprovam; a expressão secrets.<nome> em
        # env: (gitleaks real) e o comentário seguem aprovando.
        sha = "a" * 40
        for mutacao_segredo in (
                py + f"\n  externo:\n"
                     f"    uses: outro/repo/.github/workflows/"
                     f"x.yml@{sha}\n    secrets: inherit\n",
                py + f"\n  externo: {{uses: outro/repo/.github/"
                     f"workflows/x.yml@{sha}, secrets: inherit}}\n",
                py + f'\n  externo:\n'
                     f'    uses: outro/repo/.github/workflows/'
                     f'x.yml@{sha}\n    "secrets": "inherit"\n',
                py + f"\n  externo:\n"
                     f"    uses: outro/repo/.github/workflows/"
                     f"x.yml@{sha}\n    ? secrets\n    : inherit\n",
                py + f"\n  externo:\n"
                     f"    uses: outro/repo/.github/workflows/"
                     f"x.yml@{sha}\n    secrets:\n"
                     f"      token: ${{{{ secrets.OUTRO }}}}\n",
                py.replace("  validation:\n",
                           "  validation:\n"
                           "    environment: producao\n", 1),
                py.replace("  validation:\n",
                           "  validation:\n"
                           "    environment: {name: producao}\n", 1),
                py.replace("  validation:\n",
                           "  validation:\n"
                           "    ? environment\n"
                           "    : producao\n", 1)):
            self.assertTrue(violacoes_gate_desligado(
                mutacao_segredo,
                COMANDOS_DE_GATE["validate-python.yml"]))
        self.assertEqual(violacoes_gate_desligado(
            seg, COMANDOS_DE_GATE["seguranca.yml"]), [])
        self.assertEqual(violacoes_gate_desligado(
            py.replace("  validation:\n",
                       "  validation:\n"
                       "    # secrets: inherit\n"
                       "    # environment: producao\n", 1),
            COMANDOS_DE_GATE["validate-python.yml"]), [])
        # Matriz equivalente completa segue aprovando: lista em
        # bloco e valores entre aspas geram os mesmos 3 shards.
        self.assertTrue(violacoes_gate_desligado(
            js.replace(
                "working-directory: prototypes/threejs-water-lab",
                "working-directory: docs", 1),
            COMANDOS_DE_GATE["validate-runtime.yml"],
            DIRETORIOS_DECLARADOS["validate-runtime.yml"]))
        self.assertTrue(violacoes_gate_desligado(
            py.replace(
                'python -P tools/docs/rodar_unittest_conferido.py -s tests '
                '-p "test_*.py"',
                "gate() {\n"
                "            python -P tools/docs/rodar_unittest_conferido.py "
                '-s tests -p "test_*.py"\n'
                "          }\n          gate", 1),
            COMANDOS_DE_GATE["validate-python.yml"]))
        self.assertEqual(violacoes_gate_desligado(
            py.replace(
                "python -P tools/docs/rodar_unittest_conferido.py",
                "ajuda() { echo oi; }\n"
                "          python -P tools/docs/rodar_unittest_conferido.py", 1),
            COMANDOS_DE_GATE["validate-python.yml"]), [])
        # Filtro geo em texto: nome não-ASCII sai cotado do git e o
        # ^ não casa — job pulado com mudança geo no diff. Forma
        # parcial (sem quotepath ou grep sem -z) é o mesmo furo.
        filtro_geo = ("git -c core.quotepath=false diff "
                      "--name-only -z")
        for nome_mutacao, texto_mutado in (
                ("texto puro",
                 py.replace(filtro_geo, "git diff --name-only", 1)),
                ("sem quotepath",
                 py.replace(filtro_geo, "git diff --name-only -z", 1)),
                ("grep sem -z",
                 py.replace("grep -qzE", "grep -qE", 1))):
            with self.subTest(filtro_geo=nome_mutacao):
                self.assertTrue(violacoes_gate_desligado(
                    texto_mutado,
                    COMANDOS_DE_GATE["validate-python.yml"]))
        comandos_js = COMANDOS_DE_GATE["validate-runtime.yml"]
        self.assertEqual(violacoes_gate_desligado(
            js.replace(
                "shard: [1, 2, 3]",
                "shard:\n          - 1\n          - 2\n          - 3", 1),
            comandos_js,
            DIRETORIOS_DECLARADOS["validate-runtime.yml"]), [])
        self.assertEqual(violacoes_gate_desligado(
            js.replace("shard: [1, 2, 3]",
                       "shard: ['1', '2', '3']", 1),
            comandos_js,
            DIRETORIOS_DECLARADOS["validate-runtime.yml"]), [])


class TestContratoNaoTemFuro(unittest.TestCase):
    """Regressões: formas que o contrato não enxergava (sonda 17/12)."""

    def test_write_em_nivel_de_job_reprova(self):
        texto = (
            "permissions:\n  contents: read\njobs:\n  x:\n"
            "    permissions:\n      contents: write\n    steps: []\n"
        )
        self.assertRegex(texto, RE_PERMISSAO_WRITE)
        self.assertRegex("permissions: write-all\njobs: {}\n", RE_PERMISSAO_WRITE)
        self.assertNotRegex("permissions:\n  contents: read\n", RE_PERMISSAO_WRITE)

    def test_workflow_yaml_tambem_entra_no_contrato(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            pasta = Path(tmp)
            (pasta / "a.yml").write_text("name: a\n", encoding="utf-8")
            (pasta / "b.yaml").write_text("name: b\n", encoding="utf-8")
            (pasta / "c.txt").write_text("name: c\n", encoding="utf-8")
            self.assertEqual(
                [p.name for p in listar_workflows(pasta)], ["a.yml", "b.yaml"]
            )

    def test_workflow_atras_de_symlink_reprova(self):
        # Regressão da sonda: corpo declarado atrás de symlink
        # aprovava lendo através do link; o blob versionado é o
        # caminho alvo. Pasta linkada idem. Regular passa exato.
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            pasta = raiz / ".github" / "workflows"
            pasta.mkdir(parents=True)
            corpo = (
                RAIZ / ".github" / "workflows" / "seguranca.yml"
            ).read_text(encoding="utf-8")
            (raiz / "real.yml").write_text(corpo, encoding="utf-8")
            declarado = pasta / "seguranca.yml"
            declarado.write_text(corpo, encoding="utf-8")
            self.assertEqual(violacoes_arquivos_workflow(pasta), [])
            declarado.unlink()
            try:
                declarado.symlink_to(raiz / "real.yml")
            except OSError:
                self.skipTest("sem permissão para criar symlink")
            # Lendo através do link o corpo é o declarado...
            self.assertEqual(
                declarado.read_text(encoding="utf-8"), corpo)
            # ...mas o arquivo em si reprova nomeado.
            violacoes = violacoes_arquivos_workflow(pasta)
            self.assertTrue(
                any("seguranca.yml" in v for v in violacoes),
                violacoes,
            )
            # workflows/ linkado: a árvore guarda o link.
            outra = raiz / "outra"
            outra.mkdir()
            (outra / "x.yml").write_text(corpo, encoding="utf-8")
            linkada = raiz / ".github" / "linkada"
            linkada.symlink_to(outra, target_is_directory=True)
            self.assertTrue(violacoes_arquivos_workflow(linkada))

    def test_write_entre_aspas_e_flow_mapping_reprova(self):
        for amostra in (
            '      contents: "write"\n',
            "      contents: 'write'\n",
            "    permissions: {contents: write}\n",
            '    permissions: {contents: "write", issues: read}\n',
            "permissions: 'write-all'\n",
        ):
            with self.subTest(amostra=amostra.strip()):
                self.assertRegex(amostra, RE_PERMISSAO_WRITE)
        for amostra in (
            "  contents: read\n",
            '  contents: "read"\n',
            "    permissions: {contents: read}\n",
        ):
            with self.subTest(amostra=amostra.strip()):
                self.assertNotRegex(amostra, RE_PERMISSAO_WRITE)

    def test_run_em_forma_yaml_alternativa_e_lido(self):
        for amostra in (
            "      run: |2\n        echo ${{ github.event.issue.title }}\n",
            "      run: >+2 # comentário\n        echo ${{ github.head_ref }}\n",
            "      run : echo ${{ github.head_ref }}\n",
            '      "run": echo ${{ github.head_ref }}\n',
            # run: como primeira chave do item de sequência.
            "      - run: echo ${{ github.head_ref }}\n",
            "      - run: |\n          echo ${{ github.head_ref }}\n",
            # Escalar inline continuando em linha mais indentada.
            "      run: echo oi\n        ${{ github.head_ref }}\n",
            '      run: "echo oi\n        ${{ github.head_ref }}"\n',
            # Escalar só na linha seguinte indentada.
            "      run:\n        echo ${{ github.head_ref }}\n",
        ):
            with self.subTest(amostra=amostra.splitlines()[0]):
                comandos = linhas_de_run(amostra)
                self.assertTrue(
                    any("${{" in comando for comando in comandos),
                    f"interpolação escondida do parser: {amostra!r}",
                )

    def test_continuacao_para_na_chave_irma(self):
        # env: é irmão do run: — interpolação lá é o caminho certo e
        # não pode virar comando (senão o contrato reprova o uso bom).
        texto = (
            "      run: echo oi\n"
            "      env:\n"
            "        TITULO: ${{ github.event.issue.title }}\n"
        )
        self.assertEqual(linhas_de_run(texto), ["echo oi"])

    def test_write_com_chave_entre_aspas_reprova(self):
        for amostra in (
            '      "contents": write\n',
            "      'contents': write\n",
            '    permissions: {"contents": write}\n',
        ):
            with self.subTest(amostra=amostra.strip()):
                self.assertRegex(amostra, RE_PERMISSAO_WRITE)
        self.assertNotRegex('      "contents": read\n', RE_PERMISSAO_WRITE)

    def test_uses_em_forma_yaml_alternativa_e_lido(self):
        texto = (
            "      - uses: actions/checkout@v4\n"
            '      "uses": actions/setup-node@v4\n'
            "      uses : 'actions/cache@v3' # comentário\n"
            "      uses: actions/upload-artifact@"
            "ea165f8d65b6e75b540449e92b4886f43607fa02 # v4\n"
        )
        self.assertEqual(
            usos_de_action(texto),
            [
                "actions/checkout@v4",
                "actions/setup-node@v4",
                "actions/cache@v3",
                "actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02",
            ],
        )

    def test_run_em_flow_mapping_e_lido(self):
        for amostra in (
            '      - {run: "echo ${{ github.head_ref }}"}\n',
            "      - {name: x, run: echo ${{ github.head_ref }}}\n",
            # Flow aberto em várias linhas: interpolação na continuação.
            '      - {run: "echo\n          ${{ github.head_ref }}"}\n',
        ):
            with self.subTest(amostra=amostra.splitlines()[0]):
                comandos = linhas_de_run(amostra)
                self.assertTrue(
                    any("${{" in comando for comando in comandos),
                    f"interpolação escondida do parser: {amostra!r}",
                )
        # Comentário com flow não é passo: não vira comando.
        self.assertEqual(
            linhas_de_run('      # - {run: "echo ${{ github.head_ref }}"}\n'),
            [],
        )

    def test_interpolacao_multilinha_em_run_e_lida(self):
        # ${{ abre numa linha e o contexto vem na seguinte: a regex
        # por linha não via expressão nenhuma e a injeção passava.
        for amostra in (
            "      - run: |\n          echo ${{\n            github.head_ref }}\n",
            "      - run: |\n          echo ${{ github.event.issue.title\n            }}\n",
            '      - run: "echo ${{\n          github.head_ref }}"\n',
        ):
            with self.subTest(amostra=amostra.splitlines()[0]):
                exprs = expressoes_em_run(amostra)
                self.assertTrue(
                    any("github." in expr for expr in exprs),
                    f"interpolação multilinha escondida do contrato: {amostra!r}",
                )
        # A exceção declarada continua valendo também multilinha, e
        # interpolação em env: (caminho certo) não vira expressão.
        self.assertEqual(
            expressoes_em_run(
                "      - run: |\n          echo ${{\n            matrix.shard }}\n"
            ),
            ["matrix.shard"],
        )
        self.assertEqual(
            expressoes_em_run(
                "      - run: echo \"$TITULO\"\n"
                "        env:\n"
                "          TITULO: ${{ github.event.issue.title }}\n"
            ),
            [],
        )

    def test_uses_em_flow_mapping_e_lido(self):
        texto = (
            "      - {uses: actions/checkout@v4}\n"
            "      - {name: x, uses: 'actions/cache@v3'}\n"
            "      # - {uses: actions/setup-node@v4}\n"
        )
        self.assertEqual(
            usos_de_action(texto),
            ["actions/checkout@v4", "actions/cache@v3"],
        )

    def test_flow_com_valor_na_linha_seguinte_e_lido(self):
        # Sonda 18/12 (PyYAML): valor do flow mapping na linha
        # seguinte é YAML válido e o GitHub executa igual, mas a
        # busca por linha não via uses:/run: — action por tag sem
        # pin, checkout sem persist-credentials e interpolação em
        # run: escapavam todos do contrato.
        sha = "a" * 40
        self.assertEqual(
            usos_de_action("      - {uses:\n          actions/checkout@v4}\n"),
            ["actions/checkout@v4"],
        )
        self.assertEqual(
            checkouts_sem_persist_credentials_false(
                f"      - {{uses:\n          actions/checkout@{sha}}}\n"
            ),
            1,
        )
        # Pinado e com a chave no with: do próprio passo cobre.
        self.assertEqual(
            checkouts_sem_persist_credentials_false(
                f"      - {{uses:\n          actions/checkout@{sha}, "
                "with: {persist-credentials: false}}\n"
            ),
            0,
        )
        self.assertEqual(
            expressoes_em_run(
                '      - {run:\n          "echo ${{ github.head_ref }}"}\n'
            ),
            ["github.head_ref"],
        )
        # Comentário segue sem virar passo/action.
        self.assertEqual(
            usos_de_action(
                "      # - {uses:\n          actions/checkout@v4}\n"
            ),
            [],
        )
        self.assertEqual(
            expressoes_em_run(
                '      # - {run:\n          "echo ${{ github.head_ref }}"}\n'
            ),
            [],
        )

    def test_comentario_nao_finge_permissoes(self):
        # Sonda 17/12: substring solta aceitava o comentário como
        # declaração e o workflow sem permissions: passava.
        self.assertFalse(
            tem_permissoes_contents_read(
                "# permissions:\n  contents: read\non: push\njobs: {}\n"
            )
        )
        self.assertTrue(
            tem_permissoes_contents_read(
                "permissions:\n  contents: read\non: push\n"
            )
        )
        self.assertTrue(
            tem_permissoes_contents_read("permissions: {contents: read}\n")
        )
        # Duplicado no topo: um deles pode não ser o que o parser usa.
        self.assertFalse(
            tem_permissoes_contents_read(
                "permissions:\n  contents: read\n"
                "permissions: read-all\n"
            )
        )
        # Só em nível de job não cobre os outros jobs.
        self.assertFalse(
            tem_permissoes_contents_read(
                "jobs:\n  x:\n    permissions:\n      contents: read\n"
            )
        )

    def test_write_em_block_scalar_e_chave_com_escape_reprova(self):
        for amostra in (
            "    permissions:\n      contents: >-\n        write\n",
            "    permissions:\n      contents: |\n        write\n",
            "    permissions:\n      contents:\n        write\n",
            '    permissions:\n      "\\u0063ontents": write\n',
            "    permissions: read-all\n",
            "    permissions: >-\n      read-all\n",
        ):
            with self.subTest(amostra=amostra.splitlines()[0]):
                self.assertTrue(violacao_permissao(amostra))
        self.assertFalse(
            violacao_permissao("permissions:\n  contents: read\n")
        )

    def test_run_e_uses_com_chave_escapada_sao_lidos(self):
        self.assertEqual(
            expressoes_em_run(
                '      - "\\u0072un": echo ${{ github.head_ref }}\n'
            ),
            ["github.head_ref"],
        )
        self.assertEqual(
            usos_de_action('      - "\\u0075ses": actions/checkout@v4\n'),
            ["actions/checkout@v4"],
        )
        # Forma longa \UXXXXXXXX: mesma chave p/ o parser YAML, mas o
        # decodificador só conhecia \uXXXX/\xXX e run/uses escapados
        # assim passavam sem conferência (sonda 18/12).
        self.assertEqual(
            expressoes_em_run(
                '      - "\\U00000072un": echo ${{ github.head_ref }}\n'
            ),
            ["github.head_ref"],
        )
        self.assertEqual(
            usos_de_action(
                '      - "\\U00000075ses": actions/checkout@v4\n'
            ),
            ["actions/checkout@v4"],
        )
        # Escape fora do domínio Unicode não lança nem vira chave.
        self.assertEqual(
            decodificar_escapes_yaml('"\\U00110000un"'), '"\\U00110000un"'
        )

    def test_gatilho_privilegiado_escapado_reprova(self):
        # Sonda 17/12: a busca crua não via a chave escapada e o
        # gatilho privilegiado passava no contrato.
        for amostra in (
            'on:\n  "pull_request_\\u0074arget":\n',
            'on:\n  "workflow_\\u0072un":\n',
            'on:\n  "pull_request_\\x74arget":\n',
            'on:\n  "pull_request_\\U00000074arget":\n',
            'on:\n  "workflow_\\U00000072un":\n',
            "on:\n  pull_request_target:\n",
            "on: [workflow_run]\n",
        ):
            with self.subTest(amostra=amostra.strip().splitlines()[-1]):
                self.assertTrue(tem_gatilho_privilegiado(amostra))
        self.assertFalse(
            tem_gatilho_privilegiado("on:\n  pull_request:\n  push:\n")
        )

    def test_persist_credentials_em_flow_conta(self):
        texto = (
            "        with: {persist-credentials: false}\n"
            "        with: {fetch-depth: 0, persist-credentials: false}\n"
            "        # with: {persist-credentials: false}\n"
        )
        self.assertEqual(contar_persist_credentials_false(texto), 2)

    def test_persist_credentials_em_comentario_nao_conta(self):
        texto = (
            "      # persist-credentials: false\n"
            "          persist-credentials: false\n"
            '          "persist-credentials": "false"\n'
        )
        self.assertEqual(contar_persist_credentials_false(texto), 2)

    def test_persist_credentials_de_outro_passo_nao_cobre_checkout(self):
        # Sonda 17/12: a conta global batia (1 checkout, 1 chave) com
        # a chave no with: de outra action — o checkout persistia o
        # token e o contrato passava. Idem chave em env: do próprio
        # passo, que não chega à action.
        sha = "a" * 40
        alheio = (
            "    steps:\n"
            f"      - uses: actions/checkout@{sha}\n"
            f"      - uses: actions/setup-node@{sha}\n"
            "        with:\n"
            "          persist-credentials: false\n"
        )
        self.assertEqual(contar_persist_credentials_false(alheio), 1)
        self.assertEqual(checkouts_sem_persist_credentials_false(alheio), 1)
        em_env = (
            "    steps:\n"
            f"      - uses: actions/checkout@{sha}\n"
            "        env:\n"
            "          persist-credentials: false\n"
        )
        self.assertEqual(checkouts_sem_persist_credentials_false(em_env), 1)
        # No with: do próprio passo cobre, em bloco, flow e com a
        # ordem das chaves trocada; dois checkouts, um sem a chave.
        proprio = (
            "    steps:\n"
            "      - name: Checkout\n"
            f"        uses: actions/checkout@{sha}\n"
            "        with:\n"
            "          persist-credentials: false\n"
            f"      - {{uses: actions/checkout@{sha}, "
            "with: {persist-credentials: false}}\n"
            "      - with: {persist-credentials: false}\n"
            f"        uses: actions/checkout@{sha}\n"
        )
        self.assertEqual(checkouts_sem_persist_credentials_false(proprio), 0)
        self.assertEqual(
            checkouts_sem_persist_credentials_false(
                proprio + f"      - uses: actions/checkout@{sha}\n"
            ),
            1,
        )

    def test_persist_fora_do_with_efetivo_nao_cobre_checkout(self):
        # Sonda 18/12 (PyYAML): chave duplicada fica com a última
        # ocorrência — persist-credentials false e depois true, ou
        # um segundo with: sem a chave, persistia o token com o
        # contrato aprovando pelo false textual anterior. Idem
        # with: dentro de env: e persist-credentials aninhado num
        # mapa filho do with:, que não chegam à action.
        sha = "a" * 40
        base = f"      - uses: actions/checkout@{sha}\n"
        for amostra in (
            base + "        with:\n"
            "          persist-credentials: false\n"
            "          persist-credentials: true\n",
            base + "        with:\n"
            "          persist-credentials: false\n"
            "        with:\n"
            "          fetch-depth: 0\n",
            base + "        with:\n"
            "          persist-credentials: false\n"
            "        with: {fetch-depth: 0}\n",
            base + "        with:\n"
            "          persist-credentials: true\n"
            "        env:\n"
            "          with: {persist-credentials: false}\n",
            base + "        with:\n"
            "          foo:\n"
            "            persist-credentials: false\n",
            f"      - {{uses: actions/checkout@{sha}, "
            "with: {persist-credentials: false}, "
            "with: {fetch-depth: 0}}\n",
            f"      - {{uses: actions/checkout@{sha}, "
            "with: {persist-credentials: true}, "
            "env: {with: {persist-credentials: false}}}}\n",
            f"      - {{uses: actions/checkout@{sha}, "
            "with: {foo: {persist-credentials: false}}}}\n",
        ):
            with self.subTest(amostra=amostra.strip().splitlines()[-1]):
                self.assertEqual(
                    checkouts_sem_persist_credentials_false(amostra), 1
                )
        # Última ocorrência false é a efetiva e cobre; flow aberto
        # em várias linhas idem.
        for amostra in (
            base + "        with:\n"
            "          persist-credentials: true\n"
            "          persist-credentials: false\n",
            f"      - {{uses: actions/checkout@{sha}, with: {{\n"
            "          persist-credentials: false}}}\n",
        ):
            with self.subTest(amostra=amostra.strip().splitlines()[-1]):
                self.assertEqual(
                    checkouts_sem_persist_credentials_false(amostra), 0
                )

    def test_tag_chave_explicita_ancora_e_continuacao_sao_lidos(self):
        # Sonda 18/12 (PyYAML como régua do que o parser entrega):
        # tag, chave explícita, âncora/alias escalar e continuação de
        # aspas duplas entregam o mesmo write/run/gatilho ao GitHub,
        # mas escapavam de todas as conferências textuais.
        base = "permissions:\n  contents: read\njobs:\n  x:\n"
        for amostra in (
            base + "    permissions:\n      contents: !!str write\n",
            base + "    permissions:\n"
            "      contents: !<tag:yaml.org,2002:str> write\n",
            base + "    permissions:\n      ? contents\n      : write\n",
            "x-ancora: &w write\n" + base
            + "    permissions:\n      contents: *w\n",
            base + '    permissions:\n      contents: "wr\\\n        ite"\n',
        ):
            with self.subTest(amostra=amostra.strip().splitlines()[-1]):
                self.assertTrue(violacao_permissao(amostra))
        for amostra in (
            "      - ? run\n        : echo ${{ github.event.issue.title }}\n",
            "      - !!str run: echo ${{ github.event.issue.title }}\n",
            "x-r: &r run\n      - *r : echo ${{ github.event.issue.title }}\n",
        ):
            with self.subTest(amostra=amostra.strip().splitlines()[-1]):
                self.assertEqual(
                    expressoes_em_run(amostra), ["github.event.issue.title"]
                )
        self.assertTrue(
            tem_gatilho_privilegiado(
                'on:\n  ? "pull_request_\\\n    target"\n  :\n'
                "    types: [opened]\n"
            )
        )
        # uses: com tag/alias resolve para a action real (pin confere
        # o valor, não "!!str"/"*u"); persist-credentials idem cobre.
        self.assertEqual(
            usos_de_action("      - uses: !!str actions/checkout@v4\n"),
            ["actions/checkout@v4"],
        )
        self.assertEqual(
            usos_de_action(
                "x-a: &u actions/checkout@v4\n      - uses: *u\n"
            ),
            ["actions/checkout@v4"],
        )
        sha = "a" * 40
        for with_ in (
            "          persist-credentials: !!bool false\n",
            "          persist-credentials: *f\n",
        ):
            texto = (
                "x-f: &f false\n    steps:\n"
                f"      - uses: actions/checkout@{sha}\n"
                "        with:\n" + with_
            )
            self.assertEqual(
                checkouts_sem_persist_credentials_false(texto), 0
            )
        # Caminho são inalterado: read/run simples não viram violação.
        sao = base + "    steps:\n      - run: echo oi\n"
        self.assertFalse(violacao_permissao(sao))
        self.assertTrue(tem_permissoes_contents_read(sao))
        self.assertEqual(expressoes_em_run(sao), [])

    def test_checkout_via_ancora_de_mapa_conta_no_persist(self):
        # Sonda 18/12 (PyYAML): passo inteiro via âncora de mapa
        # (- *s, merge flow/bloco, steps: [*s]) entrega o checkout
        # expandido ao GitHub, mas o texto do passo não tinha
        # uses:/with: — pinado por SHA, passava sem
        # persist-credentials: false e o token ficava no .git/config.
        sha = "a" * 40
        defs = (
            f"x: &s {{uses: actions/checkout@{sha}}}\n",
            f"x: &s\n  uses: actions/checkout@{sha}\n",
        )
        passos = (
            "      - *s\n",
            "      - {<<: *s}\n",
            "      - <<: *s\n",
        )
        for definicao in defs:
            for passo in passos:
                texto = definicao + "jobs:\n  a:\n    steps:\n" + passo
                with self.subTest(definicao=definicao.splitlines()[0], passo=passo.strip()):
                    self.assertEqual(
                        checkouts_sem_persist_credentials_false(texto), 1
                    )
        # Alias em sequência flow e flow direto idem.
        for texto in (
            defs[0] + "jobs:\n  a:\n    steps: [*s]\n",
            f"jobs:\n  a:\n    steps: [{{uses: actions/checkout@{sha}}}]\n",
        ):
            self.assertEqual(checkouts_sem_persist_credentials_false(texto), 1)
        # Persist na âncora ou no passo do merge cobre; with: do
        # passo sobrescrevendo o da âncora sem a chave, não.
        cobertos = (
            f"x: &s {{uses: actions/checkout@{sha}, "
            "with: {persist-credentials: false}}\n"
            "jobs:\n  a:\n    steps:\n      - *s\n",
            defs[0] + "jobs:\n  a:\n    steps:\n"
            "      - {<<: *s, with: {persist-credentials: false}}\n",
            defs[1] + "jobs:\n  a:\n    steps:\n"
            "      - <<: *s\n        with:\n"
            "          persist-credentials: false\n",
        )
        for texto in cobertos:
            self.assertEqual(checkouts_sem_persist_credentials_false(texto), 0)
        sobrescrito = (
            f"x: &s {{uses: actions/checkout@{sha}, "
            "with: {persist-credentials: false}}\n"
            "jobs:\n  a:\n    steps:\n"
            "      - {<<: *s, with: {fetch-depth: 0}}\n"
        )
        self.assertEqual(
            checkouts_sem_persist_credentials_false(sobrescrito), 1
        )
        # Merge com lista (<<: [*s] / {<<: [*s]}): o parser funde
        # igual, mas a expansão só lia alias único — em bloco o
        # checkout descoberto contava 0 e em flow o coberto na
        # âncora contava 1 (sonda 18/12, PyYAML). Precedência:
        # irmã sobrescreve a lista e o primeiro da lista vence a
        # chave duplicada da segunda âncora.
        lista_descobertos = (
            defs[0] + "jobs:\n  a:\n    steps:\n      - <<: [*s]\n",
            defs[1] + "jobs:\n  a:\n    steps:\n      - <<: [*s]\n",
            defs[0] + "jobs:\n  a:\n    steps:\n      - {<<: [*s]}\n",
            f"x: &s {{uses: actions/checkout@{sha}, "
            "with: {persist-credentials: true}}\n"
            "y: &t {with: {persist-credentials: false}}\n"
            "jobs:\n  a:\n    steps:\n      - <<: [*s, *t]\n",
            f"x: &s {{uses: actions/checkout@{sha}, "
            "with: {persist-credentials: false}}\n"
            "jobs:\n  a:\n    steps:\n      - <<: [*s]\n"
            "        with:\n          fetch-depth: 0\n",
        )
        for texto in lista_descobertos:
            self.assertEqual(
                checkouts_sem_persist_credentials_false(texto), 1
            )
        lista_cobertos = (
            f"x: &s {{uses: actions/checkout@{sha}, "
            "with: {persist-credentials: false}}\n"
            "jobs:\n  a:\n    steps:\n      - <<: [*s]\n",
            f"x: &s {{uses: actions/checkout@{sha}, "
            "with: {persist-credentials: false}}\n"
            "jobs:\n  a:\n    steps:\n      - {<<: [*s]}\n",
            defs[0] + "jobs:\n  a:\n    steps:\n      - <<: [*s]\n"
            "        with:\n          persist-credentials: false\n",
            defs[0] + "y: &t {with: {persist-credentials: false}}\n"
            "jobs:\n  a:\n    steps:\n      - <<: [*s, *t]\n",
        )
        for texto in lista_cobertos:
            self.assertEqual(
                checkouts_sem_persist_credentials_false(texto), 0
            )

    def test_chave_explicita_em_flow_e_lida(self):
        # Sonda 18/12 (PyYAML): chave explícita em flow mapping
        # ({? contents: write}) entrega a chave simples ao GitHub,
        # mas o "? " antes dela escapava de todas as réguas — write
        # de job, write-all, uses: sem pin e interpolação em run:
        # passavam sem reprovar.
        base = "permissions:\n  contents: read\njobs:\n  x:\n"
        for amostra in (
            "permissions: {? contents: write}\n",
            base + "    permissions: {? contents: write}\n",
            base + "    permissions: {issues: read, ? contents: write}\n",
            base + '    permissions: {? "contents": write}\n',
            base + "    permissions: {\n      ? contents: write\n    }\n",
            "{? permissions: write-all}\n",
        ):
            with self.subTest(amostra=amostra.strip().splitlines()[-1]):
                self.assertTrue(violacao_permissao(amostra))
        self.assertEqual(
            expressoes_em_run(
                "    steps:\n"
                "      - {? run: 'echo ${{ github.head_ref }}'}\n"
            ),
            ["github.head_ref"],
        )
        self.assertEqual(
            usos_de_action(
                "    steps:\n      - {? uses: actions/checkout@v4}\n"
            ),
            ["actions/checkout@v4"],
        )
        # Forma sã na mesma grafia é reconhecida, não só a violação:
        # read explícito em flow conta como menor privilégio e
        # persist-credentials explícito cobre o checkout.
        self.assertTrue(
            tem_permissoes_contents_read(
                "permissions: {? contents: read}\n"
            )
        )
        sha = "a" * 40
        self.assertEqual(
            checkouts_sem_persist_credentials_false(
                "    steps:\n"
                f"      - uses: actions/checkout@{sha}\n"
                "        with: {? persist-credentials: false}\n"
            ),
            0,
        )
        # "?" dentro de escalar citado é texto, não chave: não inventa
        # violação nem apaga a permissão declarada.
        citado = (
            "name: '{? contents: write}'\n"
            "permissions:\n  contents: read\n"
        )
        self.assertFalse(violacao_permissao(citado))
        self.assertTrue(tem_permissoes_contents_read(citado))


if __name__ == "__main__":
    unittest.main()
