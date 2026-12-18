"""Checker documental somente-leitura (passe docs segunda camada, 17/12/2026).

Uso: python3 tools/docs/check_docs.py [--root CAMINHO]
Exit 0 = tudo verde; 1 = divergências itemizadas. Não é gate de CI ainda
(decisão D-doc-3): comando recomendado antes de commit documental.
"""
import argparse, glob, ipaddress, os, posixpath, re, sys
from html import unescape as _unescape_html
from html.entities import html5 as _ENTIDADES_HTML5
from pathlib import Path
from urllib.parse import unquote

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

# Frases/flags mortas que não podem voltar como estado atual (a rampa de
# orla da rev. 7 foi removida por completo em 17/12/2026, sem flag).
PROIBIDAS = ["git apply docs/patches", "Modelagem atual: B40",
             "(praia, cais, oceano)", "?orla="]

# Flags citadas nos .md que NÃO existem no código, declaradas como tal no
# próprio texto que as cita. Qualquer outra flag documentada fora do código
# é fantasma e reprova (foi assim que `?predios=0` viveu no README).
# Se uma destas virar parâmetro real, ou deixar de ser citada, a entrada
# fica obsoleta e o checker reprova pedindo a remoção daqui.
FLAGS_DECLARADAS_INEXISTENTES = {
    # removida do README; BUILD_CANONICO.md registra a remoção
    "predios",
    # hook proposto, ainda não implementado; PERFORMANCE_BUDGET.md declara
    "bench",
}

def _fecho_parentese(texto, abre):
    """Índice do `)` que fecha o `(` em `abre`, ou None se não fecha.

    Ignora parênteses dentro de string/template/comentário — argumento
    como `new URLSearchParams('?a=(1)')` não pode fechar cedo.
    """
    profundidade = 0
    i = abre
    while i < len(texto):
        c = texto[i]
        if c in "'\"`":
            i += 1
            while i < len(texto) and texto[i] != c:
                i += 2 if texto[i] == "\\" else 1
        elif texto.startswith("//", i):
            fim = texto.find("\n", i)
            i = len(texto) if fim < 0 else fim
            continue
        elif texto.startswith("/*", i):
            fim = texto.find("*/", i + 2)
            if fim < 0:
                return None
            i = fim + 2
            continue
        elif c == "(":
            profundidade += 1
        elif c == ")":
            profundidade -= 1
            if profundidade == 0:
                return i
        i += 1
    return None

# Palavras após as quais `/` abre regex literal, não divisão.
_REGEX_APOS = {"return", "typeof", "case", "delete", "void", "in",
               "instanceof", "new", "do", "else", "yield", "await",
               "throw", "of"}

def _fim_regex(texto, i):
    """Índice logo após o regex literal que abre em `i`, ou None.

    Classe de caracteres e escape não fecham o literal; quebra de
    linha antes do fecho significa que não era regex (era divisão).
    """
    em_classe = False
    j = i + 1
    while j < len(texto):
        c = texto[j]
        if c == "\n":
            return None
        if c == "\\":
            j += 2
        elif c == "[":
            em_classe = True; j += 1
        elif c == "]":
            em_classe = False; j += 1
        elif c == "/" and not em_classe:
            j += 1
            while j < len(texto) and texto[j].isalpha():
                j += 1
            return j
        else:
            j += 1
    return None

def _mascarar_comentarios(texto):
    """Apaga comentários (JS e HTML) preservando comprimento/linhas e
    devolve os trechos que não são código (string/template).

    Comentário citando a forma antiga (`// params.get('velho')`)
    inventava parâmetro e reprovava a tabela sã — ou forçava a tabela
    a listar parâmetro morto, divergindo da fonte única. Idem string
    de ajuda/exemplo com `params.get('x')` dentro. E comentário entre
    tokens (`params /*x*/ .get(/*y*/'ruas')`) escondia parâmetro real
    da tabela. String só conta com fechamento na mesma linha (aspas de
    prosa no HTML não podem engolir o script); interpolação de
    template é código e fica de fora dos trechos. Regex literal também
    não é código executável de leitura: `/'/` abria string fantasma que
    engolia o parâmetro real seguinte, `/https?:\\/\\//` virava
    comentário `//` e apagava o resto da linha, e
    `/params.get('x')/` inventava parâmetro. Divisão (`a / b`) não é
    regex: o token significativo anterior decide.
    """
    chars = list(texto)
    trechos = []
    # Pilha: ("codigo", profundidade de {} da interpolação) ou
    # ("template", início do trecho de conteúdo).
    pilha = [["codigo", 0]]
    # Último token significativo em código: decide regex × divisão.
    anterior = ""
    i, n = 0, len(texto)
    while i < n:
        modo, extra = pilha[-1]
        c = texto[i]
        if modo == "template":
            if c == "\\":
                i += 2
            elif c == "`":
                trechos.append((extra, i + 1)); pilha.pop(); i += 1
                anterior = "`"
            elif texto.startswith("${", i):
                trechos.append((extra, i))
                pilha[-1][1] = i + 2
                pilha.append(["codigo", 1]); i += 2
                anterior = "("
            else:
                i += 1
            continue
        if c in "'\"":
            j = i + 1
            while j < n and texto[j] not in (c, "\n"):
                j += 2 if texto[j] == "\\" else 1
            if j < n and texto[j] == c:
                trechos.append((i, j + 1)); i = j + 1
                anterior = c
            else:
                i += 1
        elif c == "`":
            pilha.append(["template", i]); i += 1
        elif texto.startswith("<!--", i) or texto.startswith("//", i) \
                or texto.startswith("/*", i):
            if texto.startswith("<!--", i):
                fim = texto.find("-->", i + 4)
                fim = n if fim < 0 else fim + 3
            elif texto.startswith("//", i):
                fim = texto.find("\n", i)
                fim = n if fim < 0 else fim
            else:
                fim = texto.find("*/", i + 2)
                fim = n if fim < 0 else fim + 2
            for k in range(i, fim):
                if chars[k] != "\n":
                    chars[k] = " "
            i = fim
        elif c == "/" and not (
                anterior in (")", "]", "}", "'", '"', "`", "++", "--")
                or (anterior and (anterior[0].isalnum()
                                  or anterior[0] in "_$")
                    and anterior not in _REGEX_APOS)):
            fim = _fim_regex(texto, i)
            if fim is None:
                anterior = c; i += 1
            else:
                for k in range(i, fim):
                    chars[k] = " "
                anterior = "/"
                i = fim
        elif extra and c == "{":
            pilha[-1][1] += 1; anterior = c; i += 1
        elif extra and c == "}":
            pilha[-1][1] -= 1; anterior = c; i += 1
            if not pilha[-1][1]:
                pilha.pop()
                if pilha and pilha[-1][0] == "template":
                    # Conteúdo retoma depois do `}` da interpolação.
                    pilha[-1][1] = i
        elif c.isalnum() or c in "_$":
            j = i
            while j < n and (texto[j].isalnum() or texto[j] in "_$"):
                j += 1
            anterior = texto[i:j]
            i = j
        elif c.isspace():
            i += 1
        elif texto.startswith(("++", "--"), i):
            anterior = texto[i:i + 2]; i += 2
        else:
            anterior = c; i += 1
    return "".join(chars), trechos

def _fora_de_codigo(pos, trechos):
    return any(inicio <= pos < fim for inicio, fim in trechos)

def _alias_em_ramo(rhs, variaveis, base, nao_codigo, padroes=()):
    """Receptor conhecido como valor de ramo ternário/lógico do RHS.

    `cond ? params : outro`, `cond ? outro : params`, `outro || params`
    e `cond && params` derivam receptor igual ao alias puro — sem isto,
    flag lida pelo alias condicional ficava fora da tabela sem reprovar.
    Valor derivado não deriva: `cond ? params.get('x') : null` (params
    seguido de `.get`), `params ? a : b` (params é a condição, não o
    valor), `{busca: params}` (propriedade de objeto, não ramo) e
    `foo(cond ? params : outro)` (retorno de chamada) ficam fora.
    """
    if re.match(r"\s*[A-Za-z_$][\w$]*\s*\(", rhs):
        return False
    for padrao in [re.escape(v) for v in variaveis] + list(padroes):
        for m in re.finditer(
                rf"(?:\|\||&&|\?\?|\?(?![.?])|:)\s*\(?\s*"
                rf"({padrao})\s*\)?\s*"
                r"(?:$|[,;:)]|\|\||&&|\?\?)", rhs):
            inicio = m.start(1)
            if _fora_de_codigo(base + inicio, nao_codigo):
                continue
            # Dentro de objeto/array o receptor é elemento, não o valor
            # da atribuição; `:` só é ramo se há ternário antes dele.
            profundidade = 0
            for idx, c in enumerate(rhs[:inicio]):
                if _fora_de_codigo(base + idx, nao_codigo):
                    continue
                if c in "{[":
                    profundidade += 1
                elif c in "}]":
                    profundidade -= 1
            if profundidade > 0:
                continue
            if rhs[m.start()] == ":" and not re.search(
                    r"\?(?![.?])", rhs[:m.start()]):
                continue
            return True
    return False

def _dividir_topo(expr, separador):
    """Divide por separador fora de string/template/parênteses."""
    partes, inicio, profundidade, aspas = [], 0, 0, None
    i = 0
    while i < len(expr):
        c = expr[i]
        if aspas:
            if c == "\\":
                i += 1
            elif c == aspas:
                aspas = None
        elif c in "'\"`":
            aspas = c
        elif c in "([{":
            profundidade += 1
        elif c in ")]}":
            profundidade -= 1
        elif c == separador and not profundidade:
            partes.append(expr[inicio:i]); inicio = i + 1
        i += 1
    partes.append(expr[inicio:])
    return partes

def _decodificar_literal_js(corpo):
    """Conteúdo de literal JS com escapes resolvidos, ou None."""
    saida, i = [], 0
    while i < len(corpo):
        if corpo[i] != "\\":
            saida.append(corpo[i]); i += 1; continue
        resto = corpo[i + 1:]
        m = re.match(r"u\{([0-9A-Fa-f]+)\}|u([0-9A-Fa-f]{4})"
                     r"|x([0-9A-Fa-f]{2})", resto)
        if m:
            codigo = int(next(g for g in m.groups() if g), 16)
            if codigo > 0x10FFFF:
                return None
            saida.append(chr(codigo)); i += 1 + m.end()
        elif resto and resto[0] in "'\"`\\":
            saida.append(resto[0]); i += 2
        else:
            return None
    return "".join(saida)

def _avaliar_nome_estatico(expr, constantes):
    """Nome montado só de literal/constante, ou None se dinâmico.

    `params.get(NOME)`, `params.get('fan' + 'tasma')`,
    `` params.get(`fan${SUFIXO}`) `` e `params.get('fantasm\\u0061')`
    liam parâmetro real sem o extrator enxergar — flag nova assim
    ficava fora da tabela sem reprovar. Valor dinâmico (chamada,
    membro, variável sem constante conhecida) continua fora.
    """
    valores = []
    for termo in _dividir_topo(expr.strip(), "+"):
        termo = termo.strip()
        if termo.startswith("(") and termo.endswith(")"):
            valor = _avaliar_nome_estatico(termo[1:-1], constantes)
        elif len(termo) >= 2 and termo[0] in "'\"" \
                and termo[-1] == termo[0]:
            valor = _decodificar_literal_js(termo[1:-1])
        elif len(termo) >= 2 and termo[0] == "`" and termo[-1] == "`":
            corpo, valor, pos = termo[1:-1], "", 0
            for m in re.finditer(r"\$\{([^{}]*)\}", corpo):
                trecho = _decodificar_literal_js(corpo[pos:m.start()])
                dentro = _avaliar_nome_estatico(m.group(1), constantes)
                if trecho is None or dentro is None:
                    valor = None; break
                valor += trecho + dentro; pos = m.end()
            if valor is not None:
                trecho = _decodificar_literal_js(corpo[pos:])
                valor = None if trecho is None else valor + trecho
        elif re.fullmatch(r"[A-Za-z_$][\w$]*", termo):
            valor = constantes.get(termo)
        else:
            valor = None
        if valor is None:
            return None
        valores.append(valor)
    nome = "".join(valores)
    return nome if re.fullmatch(r"[\w-]*", nome) else None

def _primeiro_item_spread(expr):
    """1º item de `...[item, ...]`, ou None se não é spread de array.

    `params.get(...['ruas'])` lê `ruas`: o spread entrega o item
    como argumento posicional. Spread de string entrega o 1º
    caractere (`...'ruas'` lê `r`), não o nome inteiro, e spread
    de variável é dinâmico — nenhum dos dois desembrulha aqui.
    """
    expr = expr.strip()
    if not expr.startswith("..."):
        return None
    resto = expr[3:].strip()
    if not (resto.startswith("[") and resto.endswith("]")):
        return None
    itens = _dividir_topo(resto[1:-1], ",")
    return itens[0].strip() if itens and itens[0].strip() else None

def extrair_parametros(texto):
    """Parâmetros de URL lidos no código, em qualquer forma de acesso.

    Cobre `params.get/has('x')`, o acesso direto
    `new URLSearchParams(...).get/has('x')` e variável local de qualquer
    nome atribuída de um URLSearchParams (`var p = new URLSearchParams(...)`
    no script inline do index.html escapava e deixou `menuWatchdogMs` fora
    da tabela sem reprovar; o acesso direto já tinha deixado
    `bootTimeoutMs` fora antes). Optional chaining conta igual
    (`params?.get?.('clima')` em clima.js escapava: só não sumia da
    tabela porque o main.js duplicava a leitura inline). Espaço dentro
    dos parênteses (`params.get( 'ruas' )`), template literal sem
    interpolação (`` params.get(`ruas`) ``), `getAll` e o receptor padrão
    `searchParams` (`new URL(...).searchParams.get('x')` ou desestruturado)
    também escapavam — parâmetro novo lido assim ficava fora da tabela
    sem reprovar. Idem variável derivada sem o nome mágico `params`:
    alias (`const q = params`), cadeia de alias, desestruturação com
    renomeação (`const {searchParams: q} = new URL(...)`), ternário/
    lógico com `new URLSearchParams` em qualquer ramo, acesso por
    colchetes (`params['get']('x')`) e espaço antes do parêntese
    (`params.get ('x')`) escapavam todos. Idem acesso direto com
    argumento aninhado (`new URLSearchParams(new URL(href).search)
    .get('x')`), declaração com vírgula (`const q = new
    URLSearchParams(s), r = q`) e default de parâmetro
    (`(busca = new URLSearchParams(s)) => busca.get('x')`): a primeira
    atribuição engolia as seguintes até o `;`. Idem receptor como valor
    de ramo (`cond ? params : outro`, `outro || params`) e atribuição
    lógica (`q ??= params`): o alias condicional escapava igual. Idem
    receptor parentizado sem atribuição (`(params).get('x')`,
    `(cond ? params : outro).get('x')`): o `)` entre receptor e
    método escondia a leitura. Retorno de chamada
    (`foo(params).get('x')`) não é receptor conhecido. Default de
    parâmetro com alias (`function f(q = params)`, `(q = params) =>`)
    também escapava: o `)` da lista de parâmetros vinha depois do
    receptor no RHS e o alias puro só aceitava fim de atribuição.
    Nome montado de constante/concatenação/template/escape
    (`params.get(NOME)`, `'fan' + 'tasma'`, `'fantasm\\u0061'`)
    também escapava: só literal cru casava o argumento. Método
    descolado do receptor (`const g = params.get.bind(params)`,
    `params.get.call(params, 'x')`, `.apply(params, ['x'])` e a
    forma via `URLSearchParams.prototype`) idem: a leitura não tem
    mais `receptor.metodo(` para casar. E `bind` com argumento
    pré-fixado (`params.get.bind(params, 'x')()`) lia o nome do
    `bind`, mas o extrator só olhava a invocação — escapava sem
    argumento nela e inventava o argumento ignorado quando havia.
    Desestruturação de array
    (`const [q] = [params]`, `[outro, q] = [x, params]`,
    `const {0: q} = [params]`) também escapava: nenhum `nome =`
    nomeia o receptor derivado. Alias via membro idem
    (`const caixa = {q: params}; caixa.q.get('x')`,
    `const arr = [params]; arr[0].get('x')`, `caixa.q = params`,
    `const {q} = caixa`): o receptor mora numa propriedade/índice,
    não numa variável local. Argumento via spread de array
    (`params.get(...['x'])`, idem `call` e preset do `bind`)
    também escapava: o nome não é o argumento literal, é o 1º
    item do array espalhado. Optional chaining no método descolado
    (`params?.get.call(...)`, `params.get?.bind(params)('x')`,
    `params.get.call?.(params, 'x')`, `bind?.(params)` guardado)
    também escapava: o acesso descolado só aceitava ponto comum,
    embora a leitura direta já aceitasse `?.`. Método agrupado
    (`(params.get)('x')`, idem `?.`/colchetes/membro/`searchParams`/
    `new URLSearchParams(...)`) também escapava: o agrupamento
    preserva o `this`, mas o `)` entre método e invocação escondia
    a leitura; retorno de chamada (`foo(params.get)('x')`) continua
    fora. Método guardado sem bind (`const g = params.get`,
    `const {get} = params`) também escapava quando o `this` só
    voltava no `call`/`apply`/`bind` (`g.call(params, 'x')`):
    guardado e invocado direto continua fora — sem `this`, nem lê.
    Função já ligada invocada via `call`/`apply`
    (`const g = params.get.bind(params); g.call(null, 'x')`, idem
    imediata `params.get.bind(params).call(null, 'x')` e com preset)
    também escapava: a invocação não é `g('x')`, mas o `this` do
    `bind` manda e o nome lido é o mesmo. Idem `Reflect.apply`
    (`Reflect.apply(params.get, params, ['x'])`, método guardado,
    protótipo e função ligada idem): o alvo e o `this` vêm como
    argumentos, não como receptor da chamada. Função ligada ou
    método guardado em membro (`caixa.g = params.get.bind(params);
    caixa.g('x')`, literal `{g: params.get.bind(params)}` e array
    idem) também escapava: quem guarda não é variável local, é
    propriedade/índice — mesma fronteira do alias via membro. Idem
    método obtido por `Reflect.get(params, 'get')` (protótipo idem):
    é o mesmo método descolado, e só lê com o `this` conhecido de
    volta no `call`/`apply`/`bind`/`Reflect.apply` — invocado
    direto, sem `this`, lança e continua fora. Acesso computado com
    nome estático de método (`params['g'+'et']('x')`, `params[M]`
    com constante, `params.get['call'](params, 'x')`) idem: só o
    literal `['get']` casava, e bind/call/apply nem entre colchetes.
    Construtor qualificado/parentizado/alias idem
    (`new window.URLSearchParams(s)`, `new (URLSearchParams)(s)`,
    `const U = URLSearchParams; new U(s)`, `new URLSearchParams`
    sem parênteses): só o nome pelado com `(` casava, e parâmetro
    lido assim ficava fora da tabela sem reprovar. Global sombreado
    por declaração local e objeto qualquer (`outro.URLSearchParams`)
    não contam — não inventam leitura.
    """
    # Comentário/string não é código: não inventa parâmetro nem
    # receptor, e comentário entre tokens não esconde o real.
    texto, nao_codigo = _mascarar_comentarios(texto)
    metodo = (r"\s*(?:(?:\?\.|\.)\s*(?:getAll|get|has)"
              r"|(?:\?\.)?\[\s*['\"](?:getAll|get|has)['\"]\s*\])"
              r"\s*(?:\?\.)?\s*\(\s*")
    argumento = r"['\"`]([\w-]+)['\"`]\s*,?\s*\)"
    # Acesso ao método sem invocação (descolado/agrupado).
    acesso = (r"\s*(?:(?:\?\.|\.)\s*(?:getAll|get|has)\b"
              r"|(?:\?\.)?\s*\[\s*['\"](?:getAll|get|has)['\"]\s*\])")
    achados = set()
    # Constantes de texto do arquivo: nome de parâmetro pode vir de
    # `const NOME = 'fantasma'` (ou montado de outra constante).
    # Nome redeclarado com valor diferente é ambíguo e sai do mapa —
    # escopo distinto não pode inventar parâmetro.
    constantes, ambiguas = {}, set()
    for m in re.finditer(
            r"\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]+)", texto):
        if _fora_de_codigo(m.start(), nao_codigo):
            continue
        valor = _avaliar_nome_estatico(
            _dividir_topo(m.group(2), ",")[0], constantes)
        if valor is None:
            continue
        nome_const = m.group(1)
        if nome_const in constantes and constantes[nome_const] != valor:
            ambiguas.add(nome_const); constantes.pop(nome_const)
        elif nome_const not in ambiguas:
            constantes[nome_const] = valor
    # Acesso computado com nome estático de método
    # (`params['g'+'et']('x')`, `params[M]` com `const M = 'get'`,
    # `` params[`ge${'t'}`] ``, `params.get['call'](params, 'x')`)
    # escapava: método/acesso só casavam literal entre colchetes de
    # get/has/getAll e ponto comum de bind/call/apply. Normaliza o
    # colchete para a forma com ponto (chave computada de objeto
    # literal para a chave citada, que a coleta de membro já lê) e
    # todas as varreduras abaixo herdam a mesma régua. Nome dinâmico
    # (`params[metodo]`) e array literal (`['get']` como valor) não
    # normalizam — não inventam leitura.
    substituicoes = []
    mascara = bytearray(len(texto))
    for inicio, fim_trecho in nao_codigo:
        mascara[inicio:fim_trecho] = b"\x01" * (fim_trecho - inicio)
    for i, c in enumerate(texto):
        if c != "[" or mascara[i]:
            continue
        profundidade, fim = 0, None
        for j in range(i, len(texto)):
            if mascara[j]:
                continue
            if texto[j] == "[":
                profundidade += 1
            elif texto[j] == "]":
                profundidade -= 1
                if not profundidade:
                    fim = j
                    break
        if fim is None:
            continue
        nome_metodo = _avaliar_nome_estatico(
            texto[i + 1:fim], constantes)
        if nome_metodo not in ("get", "has", "getAll",
                               "bind", "call", "apply"):
            continue
        antes = texto[:i].rstrip()
        palavra = re.search(r"[A-Za-z_$][\w$]*$", antes)
        if antes.endswith("?."):
            substituicao = nome_metodo
        elif antes and (antes[-1] in ")]}\"'`"
                        or antes[-1].isalnum()
                        or antes[-1] in "_$") and not (
                palavra and palavra.group() in _REGEX_APOS | {
                    "const", "let", "var", "function", "class",
                    "extends", "import", "export", "default"}):
            substituicao = "." + nome_metodo
        elif antes and antes[-1] in "{," \
                and texto[fim + 1:].lstrip().startswith(":"):
            substituicao = f"'{nome_metodo}'"
        else:
            continue
        substituicoes.append((i, fim + 1, substituicao))
    if substituicoes:
        for inicio, fim, substituicao in reversed(substituicoes):
            texto = texto[:inicio] + substituicao + texto[fim:]
        texto, nao_codigo = _mascarar_comentarios(texto)
    # Construtor qualificado/parentizado/alias (ver docstring):
    # normaliza para o nome pelado e todas as varreduras abaixo
    # herdam a mesma régua. Só global de verdade
    # (globalThis/window/self não sombreado por declaração local);
    # `outro.URLSearchParams` é classe de terceiro e fica fora.
    globais_sombra = set()
    for m in re.finditer(
            r"\b(?:const|let|var|function|class)\s+"
            r"(globalThis|window|self)\b", texto):
        if not _fora_de_codigo(m.start(), nao_codigo):
            globais_sombra.add(m.group(1))
    for padrao_params in (
            r"\bfunction\s*[A-Za-z_$][\w$]*\s*\(([^)]*)\)",
            r"\bfunction\s*\(([^)]*)\)",
            r"\(([^()]*)\)\s*=>", r"\bcatch\s*\(([^)]*)\)"):
        for m in re.finditer(padrao_params, texto):
            if _fora_de_codigo(m.start(), nao_codigo):
                continue
            for nome_global in ("globalThis", "window", "self"):
                if re.search(rf"\b{nome_global}\b", m.group(1)):
                    globais_sombra.add(nome_global)
    def _aplicar_normalizacao(padrao, substituicao):
        nonlocal texto, nao_codigo
        def troca(m):
            if _fora_de_codigo(m.start(), nao_codigo):
                return m.group(0)
            return substituicao(m)
        novo = re.sub(padrao, troca, texto)
        if novo != texto:
            texto = novo
            texto, nao_codigo = _mascarar_comentarios(texto)
            return True
        return False
    _aplicar_normalizacao(
        r"(?<![\w$.])(globalThis|window|self)\s*"
        r"(?:(?:\?\.|\.)\s*URLSearchParams\b"
        r"|(?:\?\.)?\s*\[\s*(['\"`])URLSearchParams\2\s*\])",
        lambda m: m.group(0) if m.group(1) in globais_sombra
        else "URLSearchParams")
    _aplicar_normalizacao(
        r"\bnew\s*(?:\(\s*)+URLSearchParams(?:\s*\))+",
        lambda m: "new URLSearchParams")
    # Alias do construtor (`const U = URLSearchParams`, cadeia de
    # alias e desestruturação do global): só `const` único, sem
    # outra declaração do nome — redeclarado é ambíguo e sai.
    aliases_construtor = set()
    while True:
        novos = set()
        for m in re.finditer(
                r"\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*"
                r"(URLSearchParams|[A-Za-z_$][\w$]*)\s*(?=[;,)\n])",
                texto):
            nome, fonte = m.group(1), m.group(2)
            if _fora_de_codigo(m.start(), nao_codigo) \
                    or nome in aliases_construtor \
                    or (fonte != "URLSearchParams"
                        and fonte not in aliases_construtor):
                continue
            if len(re.findall(
                    rf"\b(?:const|let|var)\s+{re.escape(nome)}\b",
                    texto)) == 1:
                novos.add(nome)
        for m in re.finditer(
                r"\bconst\s*\{\s*URLSearchParams\s*:\s*"
                r"([A-Za-z_$][\w$]*)\s*\}\s*=\s*"
                r"(globalThis|window|self)\b", texto):
            nome = m.group(1)
            if _fora_de_codigo(m.start(), nao_codigo) \
                    or nome in aliases_construtor \
                    or m.group(2) in globais_sombra:
                continue
            if not re.search(
                    rf"\b(?:const|let|var)\s+{re.escape(nome)}\b",
                    texto):
                novos.add(nome)
        if not novos:
            break
        aliases_construtor |= novos
    for alias in sorted(aliases_construtor):
        escapado = re.escape(alias)
        _aplicar_normalizacao(
            rf"\bnew\s*(?:\(\s*)+{escapado}(?:\s*\))+",
            lambda m: "new URLSearchParams")
        _aplicar_normalizacao(
            rf"\bnew\s+{escapado}\s*\(",
            lambda m: "new URLSearchParams(")
        _aplicar_normalizacao(
            rf"(?<![\w$.]){escapado}\s*\.\s*prototype\b",
            lambda m: "URLSearchParams.prototype")
        _aplicar_normalizacao(
            rf"\binstanceof\s+{escapado}\b",
            lambda m: "instanceof URLSearchParams")
    # `new URLSearchParams` sem parênteses é instância vazia válida.
    _aplicar_normalizacao(
        r"\bnew\s+URLSearchParams\b(?!\s*\()",
        lambda m: "new URLSearchParams()")
    def coletar_argumento(abre, indice=0, em_array=False):
        """Parâmetro do argumento estático da chamada que abre em abre."""
        fecho = _fecho_parentese(texto, abre)
        if fecho is None:
            return
        partes = _dividir_topo(texto[abre + 1:fecho], ",")
        if indice >= len(partes):
            return
        expr = partes[indice].strip()
        # Spread de array entrega o 1º item na posição do nome
        # (`get(...['x'])`, `call(params, ...['x'])`,
        # `apply(params, ...[['x']])`); dentro do array do
        # `apply`, item espalhado idem (`apply(params, [...['x']])`).
        while True:
            item = _primeiro_item_spread(expr)
            if item is not None:
                expr = item
                continue
            if em_array:
                # `.apply(params, ['x'])`: o nome é o 1º item.
                if not (expr.startswith("[") and expr.endswith("]")):
                    return
                itens = _dividir_topo(expr[1:-1], ",")
                expr = itens[0].strip() if itens else ""
                em_array = False
                continue
            break
        nome = _avaliar_nome_estatico(expr, constantes)
        if nome:
            achados.add(nome)
    # Acesso direto com argumento aninhado
    # (`new URLSearchParams(new URL(href).search).get('x')`): o regex
    # `[^)]*` fechava no primeiro `)` interno e o `.get` nunca casava.
    # Fecha o parêntese por balanceamento, ignorando string/comentário.
    for m in re.finditer(r"\bnew\s+URLSearchParams\s*\(", texto):
        if _fora_de_codigo(m.start(), nao_codigo):
            continue
        fecho = _fecho_parentese(texto, m.end() - 1)
        if fecho is None:
            continue
        resto = texto[fecho + 1:]
        direto = re.match(rf"\s*\)*{metodo}{argumento}", resto)
        if direto:
            achados.add(direto.group(1))
        chamada = re.match(rf"\s*\)*{metodo}", resto)
        if chamada:
            coletar_argumento(
                fecho + 1 + resto.rfind("(", 0, chamada.end()))
    # Receptores conhecidos: nomes mágicos + variáveis derivadas deles
    # ou de um URLSearchParams/searchParams, até fechar a cadeia.
    variaveis = {"params", "searchParams"}
    variaveis.update(
        m.group(1) for m in re.finditer(
            r"\{\s*searchParams\s*:\s*([A-Za-z_$][\w$]*)", texto)
        if not _fora_de_codigo(m.start(), nao_codigo))
    atribuicoes = []
    # Cada `nome =` é localizado por si, sem consumir o RHS: com
    # findall, a primeira atribuição engolia as seguintes até o `;` e
    # declaração com vírgula (`const q = new URLSearchParams(s), r = q`)
    # ou default de parâmetro (`(busca = new URLSearchParams(s)) =>`)
    # escondia o receptor derivado. Propriedade (`obj.q = params`) não
    # cria variável local `q`, então não entra.
    for m in re.finditer(
            r"(?<![\w$.])([A-Za-z_$][\w$]*)\s*(?:\?\?|\|\||&&)?"
            r"=(?![=>])\s*", texto):
        if _fora_de_codigo(m.start(), nao_codigo):
            continue
        rhs = texto[m.end():].split(";", 1)[0]
        # Sem `;` (ASI), o RHS não pode engolir a declaração seguinte.
        rhs = re.split(r"\n\s*(?:const|let|var|function|return|export)\b",
                       rhs)[0]
        atribuicoes.append((m.group(1), rhs, m.end()))
    # Desestruturação de array com fonte literal alinhada por índice:
    # cada nome vira atribuição do elemento correspondente e passa
    # pela mesma régua de derivação abaixo. Acesso a membro
    # (`arr[q] = [params]`) não atribui a `q` e fica fora; rest
    # (`[...q]`) é array, não receptor.
    def _fecho_colchete(inicio):
        profundidade = 0
        for i in range(inicio, len(texto)):
            if texto[i] not in "[{]}" \
                    or _fora_de_codigo(i, nao_codigo):
                continue
            if texto[i] in "[{":
                profundidade += 1
            elif texto[i] in "]}":
                profundidade -= 1
                if not profundidade:
                    return i
        return None
    for m in re.finditer(r"[\[{]", texto):
        if _fora_de_codigo(m.start(), nao_codigo):
            continue
        antes = texto[max(0, m.start() - 64):m.start()].rstrip()
        palavra = re.search(r"[A-Za-z_$][\w$]*$", antes)
        if antes and antes[-1] in ")]}$" or (
                palavra and palavra.group()
                not in ("const", "let", "var", "return")):
            continue
        fecho = _fecho_colchete(m.start())
        if fecho is None:
            continue
        igual = re.match(r"\s*=(?![=>])\s*\[", texto[fecho + 1:])
        # Fonte nomeada (`const {q} = caixa`, `const [q] = arr`):
        # cada nome vira atribuição do membro correspondente e só
        # deriva se esse membro guardar receptor conhecido abaixo.
        fonte = None if igual else re.match(
            r"\s*=(?![=>])\s*([A-Za-z_$][\w$]*)\s*(?:$|[;,\n)\]}])",
            texto[fecho + 1:])
        if not igual and not fonte:
            continue
        if igual:
            abre_rhs = fecho + igual.end()
            fecho_rhs = _fecho_colchete(abre_rhs)
            if fecho_rhs is None:
                continue
            elementos = _dividir_topo(
                texto[abre_rhs + 1:fecho_rhs], ",")
        for posicao, parte in enumerate(
                _dividir_topo(texto[m.end():fecho], ",")):
            parte = parte.strip()
            if texto[m.start()] == "[":
                nome = re.match(
                    r"([A-Za-z_$][\w$]*)\s*(?:=.*)?$", parte, re.S)
                indice = posicao
                nome = nome.group(1) if nome else None
                if nome and fonte:
                    atribuicoes.append(
                        (nome, f"{fonte.group(1)}[{indice}]",
                         fecho + 1))
                    continue
            else:
                chave = re.match(
                    r"['\"]?(\d+)['\"]?\s*:\s*"
                    r"([A-Za-z_$][\w$]*)\s*(?:=.*)?$", parte, re.S)
                if chave and igual:
                    indice, nome = int(chave.group(1)), chave.group(2)
                elif fonte:
                    prop = re.match(
                        r"(?:['\"]([\w-]+)['\"]"
                        r"|([A-Za-z_$][\w$]*))"
                        r"(?:\s*:\s*([A-Za-z_$][\w$]*))?"
                        r"\s*(?:=.*)?$", parte, re.S)
                    if not prop:
                        continue
                    nome_prop = prop.group(1) or prop.group(2)
                    nome = prop.group(3) or prop.group(2)
                    if nome:
                        atribuicoes.append(
                            (nome, f"{fonte.group(1)}.{nome_prop}",
                             fecho + 1))
                    continue
                else:
                    continue
            if nome and igual and indice < len(elementos):
                atribuicoes.append(
                    (nome, elementos[indice].strip(), abre_rhs + 1))
    # Alias via membro: receptor guardado em propriedade/índice
    # (`const caixa = {q: params}; caixa.q.get('x')`,
    # `const arr = [params]; arr[0].get('x')`, `caixa.q = params`)
    # escapava — nenhum nome local nomeia o receptor. Membro só
    # conta com caminho único e sem sobrescrita: caminho atribuído
    # mais de uma vez, ou container reatribuído, é ambíguo e sai,
    # como constante redeclarada. `obj.q = params; q.get(...)`
    # continua fora: quem deriva é `obj.q`, não uma variável `q`.
    def padrao_membro(caminho):
        padrao = re.escape(caminho[0])
        for seg in caminho[1:]:
            if isinstance(seg, int):
                padrao += rf"\s*(?:\?\.)?\s*\[\s*{seg}\s*\]"
            else:
                padrao += (rf"\s*(?:\?\.)?\s*(?:\.\s*{re.escape(seg)}\b"
                           rf"|\[\s*['\"]{re.escape(seg)}['\"]\s*\])")
        return padrao
    segmento = (r"\s*(?:\?\.)?\s*(?:\.\s*([A-Za-z_$][\w$]*)"
                r"|\[\s*(?:'([^']*)'|\"([^\"]*)\"|(\d+))\s*\])")
    atribuicoes_membro = []
    for m in re.finditer(
            rf"(?<![\w$.])([A-Za-z_$][\w$]*)((?:{segmento})+)"
            r"\s*(?:\?\?|\|\||&&)?=(?![=>])\s*", texto):
        if _fora_de_codigo(m.start(), nao_codigo):
            continue
        caminho = [m.group(1)]
        for seg in re.finditer(segmento, m.group(2)):
            valor = next(g for g in seg.groups() if g is not None)
            caminho.append(int(valor) if valor.isdigit() else valor)
        rhs = texto[m.end():].split(";", 1)[0]
        rhs = re.split(r"\n\s*(?:const|let|var|function|return|export)\b",
                       rhs)[0]
        atribuicoes_membro.append((tuple(caminho), rhs, m.end()))
    contagem = {}
    for nome, _rhs, _base in atribuicoes:
        contagem[nome] = contagem.get(nome, 0) + 1
    contagem_membro = {}
    for caminho, _rhs, _base in atribuicoes_membro:
        contagem_membro[caminho] = contagem_membro.get(caminho, 0) + 1
    membros = set()
    def rhs_deriva(rhs, base):
        # `new URLSearchParams(...)` como valor; seguido de
        # `.get(...)` o resultado já é string/null, não receptor.
        # O fecho é por balanceamento: argumento aninhado
        # (`new URLSearchParams(new URL(href).search).get('x')`)
        # fechava no `)` interno e o `.get` não era visto.
        for m in re.finditer(r"\bnew\s+URLSearchParams\s*\(", rhs) \
                if "URLSearchParams" in rhs else ():
            if _fora_de_codigo(base + m.start(), nao_codigo):
                continue
            fecho = _fecho_parentese(rhs, m.end() - 1)
            if fecho is not None and not re.match(
                    r"\s*\)*\s*(?:\?\.|\.)\s*(?:getAll|get|has)\b",
                    rhs[fecho + 1:]):
                return True
        def no_codigo(m):
            return m and not _fora_de_codigo(base + m.start(), nao_codigo)
        # `instanceof` só deriva receptor como condição de
        # ternário/lógico que devolve o próprio objeto; sozinho
        # é boolean (`const eh = x instanceof URLSearchParams`).
        if "instanceof" in rhs and no_codigo(re.search(
                r"\binstanceof\s+URLSearchParams\b[^;]*(\?|\|\|)", rhs)):
            return True
        # `.searchParams` como valor, não o resultado de um
        # `.searchParams.get(...)` (isso já é string/null).
        if "searchParams" in rhs and no_codigo(re.search(
                r"\.searchParams\b(?!\s*(?:\?\.|\.)\s*"
                r"(?:getAll|get|has)\b)", rhs)):
            return True
        # Alias puro (com fallback lógico), não o resultado de
        # `params.get(...)`. O receptor pode fechar a lista de
        # parâmetros/default (`function f(q = params) {}`), um
        # agrupamento ou uma chamada de atribuição
        # (`foo(q = params)`): delimitador depois dele não deriva
        # o valor, mas `.get`/`?` derivam/condicionam. Idem membro
        # conhecido como valor (`const q = caixa.q`).
        padroes = [re.escape(v) for v in variaveis]
        padroes += [padrao_membro(c) for c in membros]
        if any(re.match(rf"\(?\s*{p}\s*\)?\s*"
                        r"(?:(?:\|\||\?\?).*)?$"
                        rf"|\(?\s*{p}\s*\)?\s*" r"[,;:)\]}]", rhs, re.S)
               for p in padroes):
            return True
        # Receptor como valor de ramo ternário/lógico
        # (`cond ? outro : params`, `outro || params`).
        return _alias_em_ramo(
            rhs, variaveis, base, nao_codigo,
            [padrao_membro(c) for c in membros])
    def registrar_literal(caminho, expr, base):
        """Membros de objeto/array literal que guardam receptor."""
        expr = expr.strip()
        if not expr or expr[0] not in "[{":
            return False
        profundidade = 0
        fecho = None
        for i, c in enumerate(expr):
            if c not in "[{]}" or _fora_de_codigo(base + i, nao_codigo):
                continue
            if c in "[{":
                profundidade += 1
            elif c in "]}":
                profundidade -= 1
                if not profundidade:
                    fecho = i
                    break
        if fecho is None:
            return False
        mudou_local = False
        for posicao, parte in enumerate(
                _dividir_topo(expr[1:fecho], ",")):
            parte = parte.strip()
            if not parte or parte.startswith("..."):
                continue
            if expr[0] == "[":
                seg, valor = posicao, parte
            else:
                prop = re.match(
                    r"(?:['\"]([\w-]+)['\"]|([A-Za-z_$][\w$]*))"
                    r"\s*(?::(.*))?$", parte, re.S)
                if not prop:
                    continue
                seg = prop.group(1) or prop.group(2)
                valor = prop.group(3) if prop.group(3) is not None \
                    else seg
            destino = caminho + (seg,)
            if destino in membros or destino in contagem_membro:
                continue
            if valor.strip()[:1] in ("[", "{"):
                # Container aninhado: quem guarda é o membro
                # interno, registrado na recursão — o container
                # em si não é receptor.
                if registrar_literal(destino, valor, base):
                    mudou_local = True
            elif rhs_deriva(valor, base):
                membros.add(destino)
                mudou_local = True
        return mudou_local
    mudou = True
    while mudou:
        mudou = False
        for caminho, rhs, base in atribuicoes_membro:
            if caminho in membros \
                    or contagem_membro.get(caminho, 0) != 1:
                continue
            if rhs_deriva(rhs, base):
                membros.add(caminho)
                mudou = True
        for nome, rhs, base in atribuicoes:
            if contagem.get(nome, 0) == 1 and registrar_literal(
                    (nome,), _dividir_topo(rhs, ",")[0], base):
                mudou = True
            if nome in variaveis:
                continue
            if rhs_deriva(rhs, base):
                variaveis.add(nome)
                mudou = True
    # Receptor parentizado: `(params).get('x')` e ramo sem atribuição
    # (`(cond ? params : outro).get('x')`). Só parêntese de agrupamento
    # conta — em `foo(params).get('x')` o receptor é o retorno da
    # chamada, desconhecido, e em `(params.get('x')).length` o valor
    # já é string/null. Condição do ternário (`params ? a : b`)
    # também não é o valor devolvido.
    for m in re.finditer(r"\(", texto):
        if _fora_de_codigo(m.start(), nao_codigo):
            continue
        antes = texto[max(0, m.start() - 64):m.start()].rstrip()
        palavra = re.search(r"[A-Za-z_$][\w$]*$", antes)
        if (antes and antes[-1] in ")]}$") or (
                palavra and palavra.group() not in _REGEX_APOS):
            continue
        fecho = _fecho_parentese(texto, m.start())
        if fecho is None:
            continue
        dentro = texto[m.end():fecho]
        padroes = [re.escape(v) for v in variaveis]
        padroes += [padrao_membro(c) for c in membros]
        receptor = any(
            re.fullmatch(rf"[\s()]*{p}[\s()]*", dentro)
            or re.match(rf"\s*\(?\s*{p}\s*\)?\s*"
                        r"(?:\|\||\?\?|&&)", dentro)
            for p in padroes) or _alias_em_ramo(
                dentro, variaveis, m.end(), nao_codigo,
                [padrao_membro(c) for c in membros])
        if not receptor:
            # Método agrupado: `(params.get)('x')` preserva o
            # `this` igual à leitura direta. Só conta com invocação
            # logo após o fecho do agrupamento — `foo((params.get))`
            # devolve o retorno de `foo`, não o método.
            fontes = padroes + [
                r"(?:[A-Za-z_$][\w$]*\s*(?:\?\.|\.)\s*)*searchParams",
                r"new\s+URLSearchParams\s*\(.*\)"]
            if any(re.fullmatch(
                    rf"[\s()]*{fonte}[\s()]*{acesso}[\s()]*",
                    dentro, re.S) for fonte in fontes):
                chamada = re.match(
                    r"\s*(?:\?\.)?\s*\(", texto[fecho + 1:])
                if chamada:
                    coletar_argumento(
                        fecho + 1 + chamada.end() - 1)
            continue
        direto = re.match(rf"{metodo}{argumento}", texto[fecho + 1:])
        if direto:
            achados.add(direto.group(1))
        chamada = re.match(rf"{metodo}", texto[fecho + 1:])
        if chamada:
            coletar_argumento(
                fecho + 1 + texto[fecho + 1:].rfind(
                    "(", 0, chamada.end()))
    # Sem lookbehind, receptor local `q` casava como propriedade
    # alheia (`derivada.q.get('x')` inventava). `searchParams` é a
    # exceção: `.searchParams.get('x')` é a forma real dele.
    receptores = [
        (r"(?<![\w$])" if v == "searchParams" else r"(?<![\w$.])")
        + re.escape(v) for v in variaveis]
    receptores += [r"(?<![\w$.])" + padrao_membro(c) for c in membros]
    for receptor in receptores:
        achados.update(
            m.group(1) for m in re.finditer(
                rf"{receptor}{metodo}{argumento}", texto)
            if not _fora_de_codigo(m.start(), nao_codigo))
        for m in re.finditer(rf"{receptor}{metodo}", texto):
            if not _fora_de_codigo(m.start(), nao_codigo):
                coletar_argumento(texto.rfind("(", m.start(), m.end()))
    # Método descolado: bind/call/apply sobre receptor conhecido ou
    # sobre o protótipo com `this` conhecido. `this` desconhecido
    # não conta — a chamada pode nem ser de URLSearchParams.
    fontes = list(receptores)
    fontes.append(r"(?<![\w$.])URLSearchParams\s*\.\s*prototype")
    # Método descolado como expressão: `fonte.get` ou o mesmo método
    # via `Reflect.get(fonte, 'get')`. Receptor desconhecido ou
    # método fora de get/has/getAll não casa — não inventa leitura.
    receptores_reflect = [re.escape(v) for v in variaveis]
    receptores_reflect += [padrao_membro(c) for c in membros]
    receptores_reflect += [
        r"(?:[A-Za-z_$][\w$]*\s*(?:\?\.|\.)\s*)*searchParams\b",
        r"URLSearchParams\s*\.\s*prototype"]
    descolados = [rf"{fonte}{acesso}" for fonte in fontes]
    descolados.append(
        r"(?<![\w$.])Reflect\s*(?:(?:\?\.|\.)\s*get\b"
        r"|(?:\?\.)?\s*\[\s*['\"]get['\"]\s*\])"
        r"\s*(?:\?\.)?\s*\(\s*\(?\s*(?:"
        + "|".join(receptores_reflect)
        + r")\s*\)?\s*,\s*['\"`](?:getAll|get|has)['\"`]\s*,?\s*\)")
    def this_conhecido(expr):
        expr = expr.strip().strip("()").strip()
        return expr in variaveis or any(
            re.fullmatch(padrao_membro(c), expr) for c in membros)
    def preset_do_bind(partes):
        """(tem preset, nome) do 2º argumento do `bind`.

        `bind(params, 'x')` pré-fixa o nome lido: argumento da
        invocação vira segundo argumento e o `get` o ignora.
        Preset dinâmico também manda — a invocação não inventa
        nome. Vírgula final (`bind(params,)`) não pré-fixa nada.
        """
        if len(partes) < 2 or not partes[1].strip():
            return False, None
        # Preset via spread (`bind(params, ...['x'])`) pré-fixa o
        # 1º item, igual ao argumento direto.
        preset = _primeiro_item_spread(partes[1])
        return True, _avaliar_nome_estatico(
            preset if preset is not None else partes[1], constantes)
    def coletar_invocacao_ligada(base, tem_preset, preset,
                                 agrupamento=True):
        """Nome lido ao invocar função ligada a partir de `base`.

        Direto (`g('x')`, `bind(params)('x')`) ou via `call`/`apply`
        (`g.call(null, 'x')`, `bind(params).apply(null, ['x'])`): o
        `this` já veio do `bind`, então o `thisArg` não decide nada
        e o nome é o preset, o 2º argumento do `call` ou o 1º item
        do array do `apply`. Agrupamento em volta da ligada
        (`(params.get.bind(params)).call(...)`) não muda a leitura.
        """
        # Agrupamento só no bind imediato, cuja base já é o fecho
        # dele; no nome guardado, `foo(g).call(...)` é retorno de
        # chamada e o `)` não pode ligar a invocação ao nome.
        chamada = re.match(
            (r"\s*\)*\s*" if agrupamento else r"\s*")
            + r"(?:\?\.)?\s*"
            r"(?:\(|(?:\?\.|\.)\s*(call|apply)\s*(?:\?\.)?\s*\()",
            texto[base:])
        if not chamada:
            return
        if tem_preset:
            if preset:
                achados.add(preset)
            return
        coletar_argumento(
            base + chamada.end() - 1,
            indice=1 if chamada.group(1) else 0,
            em_array=chamada.group(1) == "apply")
    # Método guardado sem bind (`const g = params.get`,
    # `const {get: g} = params`, protótipo idem): só lê quando o
    # `this` conhecido volta no call/apply/bind abaixo — invocado
    # direto, sem `this`, nem lê e continua fora. Nome com outra
    # atribuição qualquer é ambíguo e sai, como função ligada.
    metodos = set()
    mudou = True
    while mudou:
        mudou = False
        for nome, rhs, base in atribuicoes:
            if nome in metodos or contagem.get(nome, 0) != 1 \
                    or _fora_de_codigo(base, nao_codigo):
                continue
            limpo = rhs.strip()
            guardado = any(re.match(
                rf"\(?\s*{descolado}\s*\)?\s*"
                r"(?:$|[,;:)\]}])", limpo)
                for descolado in descolados)
            if not guardado:
                alias = re.match(
                    r"\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*"
                    r"(?:$|[,;:)\]}])", limpo)
                guardado = bool(alias
                                and alias.group(1) in metodos)
            if guardado:
                metodos.add(nome)
                mudou = True
    for descolado in descolados:
        for m in re.finditer(
                rf"{descolado}\s*(?:\?\.|\.)\s*"
                r"(bind|call|apply)\s*(?:\?\.)?\s*\(", texto):
            if _fora_de_codigo(m.start(), nao_codigo):
                continue
            abre = m.end() - 1
            fecho = _fecho_parentese(texto, abre)
            if fecho is None:
                continue
            partes = _dividir_topo(texto[abre + 1:fecho], ",")
            if not partes or not this_conhecido(partes[0]):
                continue
            if m.group(1) == "call":
                coletar_argumento(abre, indice=1)
            elif m.group(1) == "apply":
                coletar_argumento(abre, indice=1, em_array=True)
            else:
                # Invocado na hora, direto ou via call/apply:
                # `params.get.bind(params)('x')` idem `.call(null,'x')`.
                coletar_invocacao_ligada(
                    fecho + 1, *preset_do_bind(partes))
    # Uso do método guardado: `this` conhecido volta no
    # call/apply, ou no bind invocado na hora (preset idem).
    # Bind guardado em variável entra em `funcoes` abaixo.
    for nome in metodos:
        for m in re.finditer(
                rf"(?<![\w$.]){re.escape(nome)}\s*(?:\?\.|\.)\s*"
                r"(bind|call|apply)\s*(?:\?\.)?\s*\(", texto):
            if _fora_de_codigo(m.start(), nao_codigo):
                continue
            abre = m.end() - 1
            fecho = _fecho_parentese(texto, abre)
            if fecho is None:
                continue
            partes = _dividir_topo(texto[abre + 1:fecho], ",")
            if not partes or not this_conhecido(partes[0]):
                continue
            if m.group(1) == "call":
                coletar_argumento(abre, indice=1)
            elif m.group(1) == "apply":
                coletar_argumento(abre, indice=1, em_array=True)
            else:
                coletar_invocacao_ligada(
                    fecho + 1, *preset_do_bind(partes))
    # Função ligada guardada em variável (`const g =
    # params.get.bind(params); g('x')`, e cadeia `const h = g`).
    # Nome com outra atribuição qualquer é ambíguo e sai do mapa,
    # como constante redeclarada: escopo distinto não inventa.
    contagem = {}
    for nome, _rhs, _base in atribuicoes:
        contagem[nome] = contagem.get(nome, 0) + 1
    funcoes = {}
    mudou = True
    while mudou:
        mudou = False
        for nome, rhs, base in atribuicoes:
            if nome in funcoes or contagem.get(nome, 0) != 1:
                continue
            limpo = rhs.strip()
            ligada = None
            for descolado in descolados:
                m = re.match(
                    rf"\(?\s*{descolado}\s*(?:\?\.|\.)\s*"
                    r"bind\s*(?:\?\.)?\s*\(", limpo)
                if not m or _fora_de_codigo(base, nao_codigo):
                    continue
                fecho = _fecho_parentese(limpo, m.end() - 1)
                if fecho is None:
                    continue
                resto = limpo[fecho + 1:].strip()
                if resto and resto[0] not in ",;:)]}\n":
                    continue
                partes = _dividir_topo(
                    limpo[m.end():fecho], ",")
                if partes and this_conhecido(partes[0]):
                    ligada = preset_do_bind(partes)
                break
            if ligada is None:
                # Bind guardado do método sem bind
                # (`const h = g.bind(params)`): mesma régua.
                for nome_metodo in metodos:
                    m = re.match(
                        rf"\(?\s*{re.escape(nome_metodo)}"
                        r"\s*(?:\?\.|\.)\s*bind\s*(?:\?\.)?\s*\(",
                        limpo)
                    if not m or _fora_de_codigo(base, nao_codigo):
                        continue
                    fecho = _fecho_parentese(limpo, m.end() - 1)
                    if fecho is None:
                        continue
                    resto = limpo[fecho + 1:].strip()
                    if resto and resto[0] not in ",;:)]}\n":
                        continue
                    partes = _dividir_topo(
                        limpo[m.end():fecho], ",")
                    if partes and this_conhecido(partes[0]):
                        ligada = preset_do_bind(partes)
                    break
            if ligada is None:
                alias = re.match(
                    r"\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*"
                    r"(?:$|[,;:)\]}])", limpo)
                if alias and alias.group(1) in funcoes:
                    ligada = funcoes[alias.group(1)]
            if ligada is not None:
                funcoes[nome] = ligada
                mudou = True
    for nome, (tem_preset, preset) in funcoes.items():
        for m in re.finditer(
                rf"(?<![\w$.]){re.escape(nome)}\b", texto):
            if not _fora_de_codigo(m.start(), nao_codigo):
                coletar_invocacao_ligada(
                    m.end(), tem_preset, preset, agrupamento=False)
    # Função ligada/método guardado em membro
    # (`caixa.g = params.get.bind(params); caixa.g('x')`, literal
    # `{g: params.get.bind(params)}`, `arr[0] = params.get` idem):
    # quem guarda é propriedade/índice, não variável local, e a
    # invocação não tinha nome conhecido para casar. Mesma régua do
    # alias via membro: caminho único, sem sobrescrita nem container
    # reatribuído; método em membro invocado direto continua fora —
    # o `this` vira o container e a chamada lança, não lê.
    def sem_agrupamento(expr):
        expr = expr.strip()
        while expr.startswith("(") and expr.endswith(")") \
                and _fecho_parentese(expr, 0) == len(expr) - 1:
            expr = expr[1:-1].strip()
        return expr
    funcoes_membro = {}
    metodos_membro = set()
    def classificar_valor_funcao(expr, base):
        """('ligada', preset) / ('metodo', None) / None p/ um valor."""
        if _fora_de_codigo(base, nao_codigo):
            return None
        limpo = sem_agrupamento(expr)
        alias = re.match(
            r"([A-Za-z_$][\w$]*)\s*(?:$|[,;:)\]}])", limpo)
        if alias:
            if alias.group(1) in funcoes:
                return "ligada", funcoes[alias.group(1)]
            if alias.group(1) in metodos:
                return "metodo", None
        for caminho, preset in funcoes_membro.items():
            if re.match(rf"{padrao_membro(caminho)}"
                        r"\s*(?:$|[,;:)\]}])", limpo):
                return "ligada", preset
        for caminho in metodos_membro:
            if re.match(rf"{padrao_membro(caminho)}"
                        r"\s*(?:$|[,;:)\]}])", limpo):
                return "metodo", None
        # Bind sobre fonte conhecida, método local ou método em
        # membro, com `this` conhecido — mesma régua da função
        # ligada guardada em variável.
        padroes_bind = list(descolados)
        padroes_bind += [re.escape(n) for n in metodos]
        padroes_bind += [padrao_membro(c) for c in metodos_membro]
        for padrao in padroes_bind:
            m = re.match(
                rf"{padrao}\s*(?:\?\.|\.)\s*bind\s*(?:\?\.)?\s*\(",
                limpo)
            if not m:
                continue
            fecho = _fecho_parentese(limpo, m.end() - 1)
            if fecho is None:
                continue
            resto = limpo[fecho + 1:].strip()
            if resto and resto[0] not in ",;:)]}\n":
                continue
            partes = _dividir_topo(limpo[m.end():fecho], ",")
            if partes and this_conhecido(partes[0]):
                return "ligada", preset_do_bind(partes)
            return None
        if any(re.match(rf"{descolado}"
                        r"\s*(?:$|[,;:)\]}])", limpo)
               for descolado in descolados):
            return "metodo", None
        return None
    candidatos_membro = []
    def coletar_literal_funcao(caminho, expr, base):
        """Folhas de objeto/array literal como candidatos a membro."""
        expr = expr.strip()
        if not expr or expr[0] not in "[{":
            return False
        profundidade, fecho = 0, None
        for i, c in enumerate(expr):
            if c not in "[{]}" or _fora_de_codigo(base + i, nao_codigo):
                continue
            if c in "[{":
                profundidade += 1
            elif c in "]}":
                profundidade -= 1
                if not profundidade:
                    fecho = i
                    break
        if fecho is None:
            return False
        resto = expr[fecho + 1:].strip()
        if resto and resto[0] not in ",;:)]}\n":
            return False
        partes = _dividir_topo(expr[1:fecho], ",")
        # Spread pode sobrescrever chave/deslocar índice: literal
        # com spread não prova caminho nenhum.
        if any(parte.strip().startswith("...") for parte in partes):
            return True
        for posicao, parte in enumerate(partes):
            parte = parte.strip()
            if not parte:
                continue
            if expr[0] == "[":
                seg, valor = posicao, parte
            else:
                prop = re.match(
                    r"(?:\[\s*['\"]([\w-]+)['\"]\s*\]"
                    r"|['\"]([\w-]+)['\"]|([A-Za-z_$][\w$]*))"
                    r"\s*(?::(.*))?$", parte, re.S)
                if not prop:
                    continue
                seg = prop.group(1) or prop.group(2) or prop.group(3)
                valor = prop.group(4) if prop.group(4) is not None \
                    else seg
            destino = caminho + (seg,)
            if destino in contagem_membro:
                continue
            if not coletar_literal_funcao(destino, valor, base):
                candidatos_membro.append((destino, valor, base))
        return True
    for caminho, rhs, base in atribuicoes_membro:
        if contagem_membro.get(caminho, 0) != 1 \
                or contagem.get(caminho[0], 0) > 1:
            continue
        expr = _dividir_topo(rhs, ",")[0]
        if not coletar_literal_funcao(caminho, expr, base):
            candidatos_membro.append((caminho, expr, base))
    for nome, rhs, base in atribuicoes:
        if contagem.get(nome, 0) == 1:
            coletar_literal_funcao(
                (nome,), _dividir_topo(rhs, ",")[0], base)
    contagem_candidato = {}
    for caminho, _expr, _base in candidatos_membro:
        contagem_candidato[caminho] = \
            contagem_candidato.get(caminho, 0) + 1
    mudou = True
    while mudou:
        mudou = False
        for caminho, expr, base in candidatos_membro:
            if caminho in funcoes_membro \
                    or caminho in metodos_membro \
                    or contagem_candidato.get(caminho, 0) != 1:
                continue
            classe = classificar_valor_funcao(expr, base)
            if classe is None:
                continue
            if classe[0] == "ligada":
                funcoes_membro[caminho] = classe[1]
            else:
                metodos_membro.add(caminho)
            mudou = True
    # Uso do método em membro: `this` conhecido volta no
    # call/apply, ou no bind invocado na hora (preset idem).
    for caminho in metodos_membro:
        for m in re.finditer(
                rf"(?<![\w$.]){padrao_membro(caminho)}"
                r"\s*(?:\?\.|\.)\s*(bind|call|apply)"
                r"\s*(?:\?\.)?\s*\(", texto):
            if _fora_de_codigo(m.start(), nao_codigo):
                continue
            abre = m.end() - 1
            fecho = _fecho_parentese(texto, abre)
            if fecho is None:
                continue
            partes = _dividir_topo(texto[abre + 1:fecho], ",")
            if not partes or not this_conhecido(partes[0]):
                continue
            if m.group(1) == "call":
                coletar_argumento(abre, indice=1)
            elif m.group(1) == "apply":
                coletar_argumento(abre, indice=1, em_array=True)
            else:
                coletar_invocacao_ligada(
                    fecho + 1, *preset_do_bind(partes))
    for caminho, (tem_preset, preset) in funcoes_membro.items():
        for m in re.finditer(
                rf"(?<![\w$.]){padrao_membro(caminho)}", texto):
            if not _fora_de_codigo(m.start(), nao_codigo):
                coletar_invocacao_ligada(
                    m.end(), tem_preset, preset, agrupamento=False)
    # `Reflect.apply(alvo, this, ['x'])`: alvo é o método descolado,
    # guardado ou já ligado (preset manda, como na invocação direta).
    # Alvo/`this` desconhecido não conta — pode nem ser de
    # URLSearchParams. Sem o 3º argumento a chamada lança, não lê.
    for m in re.finditer(
            r"(?<![\w$.])Reflect\s*(?:(?:\?\.|\.)\s*apply\b"
            r"|(?:\?\.)?\s*\[\s*['\"]apply['\"]\s*\])"
            r"\s*(?:\?\.)?\s*\(", texto):
        if _fora_de_codigo(m.start(), nao_codigo):
            continue
        abre = m.end() - 1
        fecho = _fecho_parentese(texto, abre)
        if fecho is None:
            continue
        partes = _dividir_topo(texto[abre + 1:fecho], ",")
        if len(partes) < 3:
            continue
        alvo = sem_agrupamento(partes[0])
        ligada_membro = next(
            (preset for caminho, preset in funcoes_membro.items()
             if re.fullmatch(padrao_membro(caminho), alvo)), None)
        if alvo in funcoes or ligada_membro is not None:
            tem_preset, preset = funcoes[alvo] \
                if alvo in funcoes else ligada_membro
            if tem_preset:
                if preset:
                    achados.add(preset)
            else:
                coletar_argumento(abre, indice=2, em_array=True)
            continue
        # Bind imediato como alvo
        # (`Reflect.apply(params.get.bind(params), null, ['x'])`).
        ligada = None
        padroes_alvo = [(descolado, False) for descolado in descolados]
        padroes_alvo += [(re.escape(n), False) for n in metodos]
        padroes_alvo += [(padrao_membro(c), False)
                         for c in metodos_membro]
        for padrao, com_acesso in padroes_alvo:
            bind = re.match(
                rf"{padrao}{acesso if com_acesso else ''}"
                r"\s*(?:\?\.|\.)\s*bind\s*(?:\?\.)?\s*\(", alvo)
            if not bind:
                continue
            fecho_bind = _fecho_parentese(alvo, bind.end() - 1)
            if fecho_bind is None \
                    or sem_agrupamento(alvo[fecho_bind + 1:]):
                continue
            partes_bind = _dividir_topo(
                alvo[bind.end():fecho_bind], ",")
            if partes_bind and this_conhecido(partes_bind[0]):
                ligada = preset_do_bind(partes_bind)
            break
        if ligada is not None:
            tem_preset, preset = ligada
            if tem_preset:
                if preset:
                    achados.add(preset)
            else:
                coletar_argumento(abre, indice=2, em_array=True)
            continue
        if not this_conhecido(partes[1]):
            continue
        if alvo in metodos or any(
                re.fullmatch(padrao_membro(caminho), alvo)
                for caminho in metodos_membro) or any(
                re.fullmatch(descolado, alvo)
                for descolado in descolados):
            coletar_argumento(abre, indice=2, em_array=True)
    return achados

def _sem_comentarios_html(texto):
    """Apaga comentário HTML fora de código, preservando linhas.

    Link/flag dentro de `<!-- ... -->` não renderiza: comentário com
    exemplo antigo reprovava doc são como link quebrado/flag fantasma.
    Marcador dentro de bloco cercado ou código inline é texto do
    exemplo, não abre comentário — sem isso, citar a sintaxe em código
    engolia o link real seguinte até um `-->` qualquer.
    """
    partes = []
    i = 0
    cerca = None
    while i < len(texto):
        inicio_linha = i == 0 or texto[i - 1] == "\n"
        if inicio_linha:
            fim_linha = texto.find("\n", i)
            if fim_linha < 0:
                fim_linha = len(texto)
            linha = texto[i:fim_linha]
            if not linha:
                partes.append("\n")
                i += 1
                continue
            m = re.match(r"\s{0,3}(`{3,}|~{3,})", linha)
            if cerca is not None:
                partes.append(linha)
                if m and m.group(1)[0] == cerca[0] \
                        and len(m.group(1)) >= len(cerca):
                    cerca = None
                i = fim_linha
                continue
            if m:
                cerca = m.group(1)
                partes.append(linha)
                i = fim_linha
                continue
        if texto.startswith("<!-->", i):
            partes.append("     ")
            i += 5
        elif texto.startswith("<!--->", i):
            partes.append("      ")
            i += 6
        elif texto.startswith("<!--", i):
            fim = texto.find("-->", i + 4)
            fim = len(texto) if fim < 0 else fim + 3
            partes.append(re.sub(r"[^\n]", " ", texto[i:fim]))
            i = fim
        elif texto[i] == "`":
            fim_corrida = i
            while fim_corrida < len(texto) and texto[fim_corrida] == "`":
                fim_corrida += 1
            corrida = texto[i:fim_corrida]
            paragrafo = re.search(r"\n\s*\n", texto[fim_corrida:])
            limite = fim_corrida + paragrafo.start() \
                if paragrafo else len(texto)
            fecha = re.search(
                rf"(?<!`){re.escape(corrida)}(?!`)",
                texto[fim_corrida:limite])
            fim = fim_corrida + fecha.end() if fecha else fim_corrida
            partes.append(texto[i:fim])
            i = fim
        else:
            partes.append(texto[i])
            i += 1
    return "".join(partes)

_ENTIDADE_RE = re.compile(
    r"&(?:#\d+|#[xX][0-9A-Fa-f]+|[A-Za-z][A-Za-z0-9]{1,31});")

def _entidade_em(texto, i):
    """(caractere decodificado, fim) da entidade HTML em `i`, ou None.

    Só entidade válida com `;` decodifica (CommonMark/navegador):
    `&foo;` e `&amp` sem `;` são texto literal, não `&`.
    """
    m = _ENTIDADE_RE.match(texto, i)
    if not m:
        return None
    token = m.group()
    if token[1] != "#" and token[1:] not in _ENTIDADES_HTML5:
        return None
    return _unescape_html(token), m.end()

def _decodificar_entidades(texto, apenas=None):
    """Entidades HTML decodificadas, sem tocar `\\&` escapado.

    Com `apenas`, só decodifica entidade cujo caractere está no
    conjunto — na prosa, `&#96;` é crase literal renderizada, não
    delimitador de código, e decodificá-la inventaria contexto.
    """
    saida, i = [], 0
    while i < len(texto):
        if texto[i] == "\\" and i + 1 < len(texto) \
                and texto[i + 1] in \
                r"""!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~""":
            saida.append(texto[i:i + 2]); i += 2; continue
        entidade = _entidade_em(texto, i) if texto[i] == "&" else None
        if entidade and (apenas is None or entidade[0] in apenas):
            saida.append(entidade[0]); i = entidade[1]
        else:
            saida.append(texto[i]); i += 1
    return "".join(saida)

def _ipv4_navegador(host):
    """IPv4 na gramática do navegador (WHATWG), ou None.

    O navegador aceita 1–4 partes, cada uma decimal, octal
    (zero à esquerda) ou hexadecimal (`0x`), com a última parte
    ocupando os bytes restantes: `127.1`, `2130706433`,
    `0x7f000001` e `0177.0.0.1` são todos 127.0.0.1. O
    `ipaddress` só aceita a forma de 4 partes decimais, então
    flag documentada nessas formas era removida como externa e
    escapava do fantasma. Parte fora da faixa (`127.16777216`,
    `256.1`), octal inválido (`127.08`) e mais de 4 partes não
    são IPv4 do navegador e devolvem None.
    """
    partes = host.split(".")
    if partes and partes[-1] == "":
        partes.pop()
    if not 1 <= len(partes) <= 4:
        return None
    numeros = []
    for parte in partes:
        if parte.lower().startswith("0x"):
            digitos, base, validos = parte[2:], 16, \
                "0123456789abcdefABCDEF"
        elif len(parte) >= 2 and parte.startswith("0"):
            digitos, base, validos = parte[1:], 8, "01234567"
        else:
            digitos, base, validos = parte, 10, "0123456789"
        if not parte or any(c not in validos for c in digitos):
            return None
        numeros.append(int(digitos, base) if digitos else 0)
    if any(n > 255 for n in numeros[:-1]) \
            or numeros[-1] >= 256 ** (5 - len(numeros)):
        return None
    valor = numeros[-1]
    for i, n in enumerate(numeros[:-1]):
        valor += n * 256 ** (3 - i)
    return ipaddress.IPv4Address(valor)

def _autoridade_local(autoridade):
    """Autoridade de URL é loopback (URL local do jogo)?

    Régua única dos três sítios que decidem local×externo em
    `extrair_flags_documentadas` (remoção de externa, query de URL
    local e destino de link): `localhost`, IPv4 de loopback
    (127.0.0.0/8, inclusive nas formas do navegador `127.1`,
    `2130706433`, `0x7f000001` e `0177.0.0.1`) e IPv6 de loopback
    (`[::1]`, forma expandida e mapeada `::ffff:127.0.0.1`) são o
    mesmo host local — só os dois primeiros contavam, e flag
    documentada em `http://[::1]:5173/?fantasma=1` era removida
    como externa e escapava do fantasma, com ou sem `=`, em prosa
    e em destino de link. Userinfo não muda o host e porta
    presente tem de ser número: `localhost@evil.com`,
    `[::1].evil.com` e `localhost:abc` seguem externos.
    """
    host = autoridade.rsplit("@", 1)[-1]
    if host.startswith("["):
        fim = host.find("]")
        if fim < 0:
            return False
        resto = host[fim + 1:]
        if resto and not re.fullmatch(r":\d+", resto):
            return False
        host = host[1:fim]
    else:
        if ":" in host:
            host, porta = host.rsplit(":", 1)
            if ":" in host or not porta.isdigit():
                return False
        sem_ponto = host[:-1] if host.endswith(".") else host
        if sem_ponto.lower() == "localhost":
            return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = _ipv4_navegador(host)
        if ip is None:
            return False
    mapeado = getattr(ip, "ipv4_mapped", None)
    return ip.is_loopback or (
        mapeado is not None and mapeado.is_loopback)

def extrair_flags_documentadas(texto):
    """Flags `?nome=`/`&nome=` citadas num .md.

    URLs externas (host que não é loopback) são removidas
    antes: query de link de terceiro não é flag do jogo. Loopback é
    `localhost`, 127.0.0.0/8 e `[::1]` (expandido/mapeado idem, régua
    única `_autoridade_local`): só os dois primeiros contavam, e
    `http://[::1]:5173/?fantasma=1` escapava do fantasma como se
    fosse link de terceiro. Host local pelado com porta/caminho
    (`localhost:5173/?fantasma`, `[::1]:5173/?fantasma`) também é
    URL do jogo citada em prosa e conta sem `=`. A URL canônica
    local continua contando. Host local exige fim de host de verdade
    (porta/caminho/query): `localhost.evil.com` é externo, mas o `\b`
    antigo o tratava como local e a query dele virava flag fantasma.
    `&amp;` (forma HTML da URL canônica embutida) conta como `&`: sem
    isso, flag documentada só depois dele escapava do fantasma.
    Flag sem `=` também é flag quando o contexto é query de verdade —
    citada em código inline (`` `?costa` ``, forma real em
    COSTA_AUTORAL.md), na URL local (`localhost:5173/?fantasma`) ou
    encadeada com outra com valor (`?ruas=1&fantasma`,
    `?fantasma&ruas=1`): `params.has('fantasma')` não precisa de
    valor, e documentar assim escapava do fantasma. `?` de prosa
    ("funciona? sim") não é query e não conta. Esquema e host são
    insensíveis a caixa: `HTTPS://EXAMPLE.COM/?q=1` inventava flag
    fantasma de link de terceiro, e `HTTP://LOCALHOST:5173/?fantasma`
    (sem `=`) escapava do fantasma. Externa não é só http/https:
    protocol-relative (`//example.com/?q=1`) e outro esquema com
    autoridade (`ftp://example.com/?q=1`) também são link de terceiro
    — `caminho_local_link` já os tratava assim, e a query deles
    inventava fantasma aqui. O inverso também vale: `//localhost:5173`
    é URL local do jogo e a flag sem `=` dela conta. Userinfo não muda
    o host: `//localhost@evil.com/?q=1` é externo, `//user@localhost`
    é local. Flag dentro de comentário HTML não renderiza e não conta.
    Delimitador colado não é parte da flag: autolink
    (`<http://localhost:5173/?fantasma>`) e `href` HTML entre aspas
    escapavam sem `=`, porque `>`/`"`/`'` entravam no nome capturado.
    Destino de link relativo também é contexto de query inequívoco:
    `[jogar](?fantasma)`, `[jogar](/?fantasma)`,
    `<a href="?fantasma">` e definição de referência idem escapavam
    sem `=`, embora a mesma flag com `=` já contasse — os destinos
    vêm de `extrair_links` (fonte única: título, referência e HTML
    já resolvidos, exemplo em código fora). Destino externo segue
    fora, e `?` depois de fragmento ou escapado (`docs/A\\?B.md`)
    é nome/fragmento, não query. Entidade HTML também é o caractere
    renderizado: `?ruas=1&#38;fantasma=1` e `//localhost&#58;5173/`
    escapavam porque só `&amp;` era decodificado; no destino de
    link, `&#63;` no caminho é nome, não início de query. O nome da
    flag segue a gramática única do código e da tabela (`[\\w-]+`):
    `_debug`, `2fa` e `-x` são parâmetros que `extrair_parametros`
    enxerga, mas documentá-los escapava do fantasma porque aqui o
    nome exigia letra inicial.
    """
    texto = _sem_comentarios_html(texto)
    texto_links = texto.replace("&amp;", "&")
    # `?`/`#` de entidade ficam literais no texto: no caminho de um
    # destino (`docs/A&#63;fantasma=1`) são nome de arquivo, e
    # decodificá-los inventaria query/fragmento onde não há.
    texto = _decodificar_entidades(texto, apenas=set("&=/:."))
    def _sem_externa(m):
        autoridade = re.split(r"[/?#]", m.group(0).split("//", 1)[1],
                              maxsplit=1)[0]
        return m.group(0) if _autoridade_local(autoridade) else ""
    texto = re.sub(r"(?:[A-Za-z][A-Za-z0-9+.-]*:)?//\S+",
                   _sem_externa, texto, flags=re.I)
    flags = set(re.findall(r"[?&]([\w-]+)=", texto))
    # Queries inteiras: código inline começando em ?/& e URL local.
    queries = re.findall(r"`([?&][^`\s]*)`", texto)
    for m in re.finditer(
            r"(?:https?://|//)([^\s/?#)`\"'<>]*)"
            r"(?:/[^\s)\]`#\"'<>]*)?\?([^\s)\]`#\"'<>]*)",
            texto, re.I):
        if _autoridade_local(m.group(1)):
            # Pontuação de prosa colada no fim da URL
            # (`.../?fantasma, depois`) não é parte da query.
            queries.append(m.group(2).rstrip(",.;:!?"))
    # Host local pelado em prosa (`localhost:5173/?fantasma`): sem
    # esquema nem `//`, só conta com porta ou caminho antes do `?`
    # — `localhost? sim` é pergunta, não query. A forma numérica é
    # a do navegador (1–4 partes decimais/octais/hexadecimais);
    # quem decide se é loopback é `_autoridade_local`, então
    # `128.1:5173/?externo` não conta.
    for m in re.finditer(
            r"(?<![\w.@/-])(\[[0-9A-Fa-f:.]+\]|localhost\.?"
            r"|(?:0[xX][0-9A-Fa-f]*|\d+)"
            r"(?:\.(?:0[xX][0-9A-Fa-f]*|\d+)){0,3}\.?)(:\d+)?"
            r"(/[^\s)\]`#\"'<>]*)?\?([^\s)\]`#\"'<>]*)",
            texto, re.I):
        if (m.group(2) or m.group(3)) and _autoridade_local(
                m.group(1) + (m.group(2) or "")):
            queries.append(m.group(4).rstrip(",.;:!?"))
    for query in queries:
        for parte in query.lstrip("?&").split("&"):
            nome = parte.split("=", 1)[0]
            if re.fullmatch(r"[\w-]+", nome):
                flags.add(nome)
    # Query de destino de link relativo/local (ver docstring).
    for alvo in extrair_links(texto_links):
        alvo = alvo.strip()
        # Esquema/host conferem no destino renderizado
        # (`https&#58;//...`, `//localhost&#58;5173/...`).
        decodificado = _decodificar_entidades(alvo)
        autoridade = re.match(
            r"(?:[A-Za-z][A-Za-z0-9+.-]*:)?//([^/?#]*)", decodificado)
        if autoridade:
            if not _autoridade_local(autoridade.group(1)):
                continue
        elif re.match(r"[A-Za-z][A-Za-z0-9+.-]*:", decodificado):
            continue
        query = None
        i = 0
        while i < len(alvo):
            c = alvo[i]
            if c == "\\" and i + 1 < len(alvo) and alvo[i + 1] in \
                    r"""!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~""":
                i += 2
                continue
            entidade = _entidade_em(alvo, i) if c == "&" else None
            if entidade:
                # Na query, `&#38;`/`&#61;` separam como `&`/`=`;
                # no caminho, `&#63;`/`&#35;` são nome, não
                # delimitador — só entram se a query já abriu.
                if query is not None:
                    query += entidade[0]
                i = entidade[1]
                continue
            if c == "#":
                break
            if c == "?" and query is None:
                query = ""
                i += 1
                continue
            if query is not None:
                query += c
            i += 1
        if query is None:
            continue
        for parte in query.split("&"):
            nome = parte.split("=", 1)[0]
            if re.fullmatch(r"[\w-]+", nome):
                flags.add(nome)
    # Encadeada em prosa com vizinha com valor, dos dois lados.
    flags.update(re.findall(
        r"[?&][\w-]+=[^&\s)\]`]*&([\w-]+)(?![\w=-])", texto))
    flags.update(re.findall(r"[?&]([\w-]+)&[\w-]+=", texto))
    return flags

def _sem_codigo_indentado(texto):
    """Apaga bloco de código indentado, preservando linhas.

    Só abre após linha em branco (ou início) fora de contexto de
    lista, e continua em linha indentada ou em branco; na dúvida
    (item aninhado, parágrafo de item, continuação de parágrafo) a
    linha fica e o link conta.
    """
    linhas = []
    indentado = False
    branco_antes = True
    anterior = None
    marcador_lista = r"(?:[-*+]|\d{1,9}[.)])(?:\s|$)"
    for linha in texto.split("\n"):
        expandida = linha.expandtabs(4)
        recuo = len(expandida) - len(expandida.lstrip(" "))
        conteudo = expandida.strip()
        if indentado and (not conteudo or recuo >= 4):
            linhas.append("")
            continue
        indentado = bool(
            conteudo and recuo >= 4 and branco_antes
            and not re.match(marcador_lista, conteudo)
            and (anterior is None or (
                not anterior[:1].isspace()
                and not re.match(
                    rf"\s{{0,3}}{marcador_lista}", anterior))))
        if indentado:
            linhas.append("")
            continue
        linhas.append(linha)
        branco_antes = not conteudo
        if conteudo:
            anterior = linha
    return "\n".join(linhas)

def _sem_codigo_markdown(texto):
    """Apaga bloco cercado (```/~~~), indentado e código inline.

    Exemplo de link dentro de código não é link: documentar a sintaxe
    (`[x](docs/EXEMPLO.md)`) reprovava o doc são como link quebrado.
    Bloco indentado (4+ espaços/tab após linha em branco) é a terceira
    forma de código do CommonMark e escapava: o mesmo exemplo sem
    cerca virava alvo. Não é código o recuo que é conteúdo de lista —
    item aninhado (`    - sub [x](alvo)`), parágrafo de item após
    branco e continuação de parágrafo sem branco antes seguem
    contando, na dúvida a favor de enxergar o link. Código inline
    dentro do texto do link ([`x`](alvo)) some sem levar o destino
    junto. Comentário HTML também não renderiza e sai antes
    (respeitando marcador citado dentro do próprio código). O bloco
    indentado sai antes do comentário: apagar o comentário primeiro
    criava recuo artificial (`<!-- nota --> [a](alvo)` virava linha
    indentada) e escondia link real, e marcador dentro do código
    indentado abria comentário que engolia o link seguinte.
    """
    texto = _sem_comentarios_html(_sem_codigo_indentado(texto))
    linhas = []
    cerca = None
    for linha in texto.split("\n"):
        m = re.match(r"\s{0,3}(`{3,}|~{3,})", linha)
        if cerca is None and m:
            cerca = m.group(1)
            linhas.append("")
        elif cerca is not None:
            if m and m.group(1)[0] == cerca[0] \
                    and len(m.group(1)) >= len(cerca):
                cerca = None
            linhas.append("")
        else:
            linhas.append(linha)
    texto = "\n".join(linhas)
    # Código inline: corrida de crases fecha com corrida do mesmo
    # tamanho, sem atravessar parágrafo (crace solta na prosa não pode
    # engolir link real até a próxima crace de outro parágrafo).
    return re.sub(r"(`+)(?:(?!\1|\n\s*\n).)*?\1", "", texto, flags=re.S)

def _href_base_documento(texto):
    """`href` do primeiro `<base href>` do documento, ou None.

    É ele que define a base de resolução de todo alvo relativo
    renderizado; `<base>` só com `target` não conta, o segundo
    `<base href>` é ignorado pelo navegador, `data-href` não é o
    atributo e duplicado vale o primeiro. Código/comentário já
    saíram do texto antes daqui; `<` escapado é texto, não tag.
    """
    def escapado(pos):
        barras = 0
        while pos - barras - 1 >= 0 and texto[pos - barras - 1] == "\\":
            barras += 1
        return barras % 2 == 1

    for m in re.finditer(r"<base(?=[\s/>])", texto, re.I):
        if escapado(m.start()):
            continue
        i = m.end()
        aspas = None
        while i < len(texto):
            c = texto[i]
            if aspas:
                if c == aspas:
                    aspas = None
            elif c in "'\"":
                aspas = c
            elif c == ">":
                break
            i += 1
        for attr in re.finditer(
                r"""([A-Za-z][-\w:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'"""
                r"""|([^\s>"']+)))?""", texto[m.end():i]):
            if attr.group(1).lower() == "href":
                return next((g for g in attr.groups()[1:]
                             if g is not None), "")
    return None

def _resolver_alvo_com_base(base, alvo):
    """Alvo como o navegador resolve contra o `<base href>`.

    Sem base (ou base vazia, que resolve para o próprio documento)
    o alvo fica como está. Relativo ganha o diretório da base —
    `sub` sem barra é arquivo e não muda o diretório, `..`/`.` são
    diretório —, `/raiz` troca só o caminho (base externa torna o
    alvo externo) e `?query`/`#fragmento` resolvem contra o
    caminho da base. Esquema e `//host` já são absolutos.
    """
    if base is None:
        return alvo
    base = _decodificar_entidades(base).strip(" \t\n\r\f")
    base = re.sub(r"[\t\n\r]", "", base).replace("\\", "/")
    if not base:
        return alvo
    limpo = alvo.strip(" \t\n\r\f")
    decodificado = _decodificar_entidades(limpo)
    if re.match(r"[A-Za-z][A-Za-z0-9+.-]*:", decodificado) \
            or decodificado.startswith("//"):
        return alvo
    origem = ""
    resto = base
    autoridade = re.match(
        r"(?:[A-Za-z][A-Za-z0-9+.-]*:)?//[^/?#]*", base)
    if autoridade:
        origem, resto = autoridade.group(0), base[autoridade.end():]
    elif re.match(r"[A-Za-z][A-Za-z0-9+.-]*:", base):
        # Esquema sem autoridade (mailto:, data:) não é base de
        # caminho: o navegador não resolve relativo contra ele.
        return alvo
    if decodificado.startswith("/"):
        return origem + decodificado if origem else alvo
    if decodificado.startswith("#"):
        return base.split("#", 1)[0] + limpo
    if decodificado.startswith("?"):
        return re.split(r"[?#]", base, maxsplit=1)[0] + limpo
    caminho_base = re.split(r"[?#]", resto, maxsplit=1)[0]
    diretorio_url = caminho_base.endswith(("/", "/.", "/..")) \
        or caminho_base in (".", "..")
    normalizado = posixpath.normpath(caminho_base) if caminho_base else ""
    if normalizado == ".":
        normalizado = ""
    if diretorio_url:
        # `.`/`sub/..` é o próprio diretório do documento, não a
        # raiz: o diretório resolvido é `./`, nunca `/`.
        diretorio = normalizado if normalizado.endswith("/") \
            else normalizado + "/" if normalizado else "./"
    elif "/" in normalizado:
        diretorio = normalizado.rsplit("/", 1)[0] + "/"
    else:
        diretorio = ""
    if origem and not diretorio:
        diretorio = "/"
    if not origem and not diretorio:
        return alvo
    return origem + diretorio + limpo

def extrair_links(texto):
    """Alvos de link de um .md, em qualquer forma Markdown/HTML.

    Cobre inline simples, inline com título (`[x](alvo "título")`, que o
    regex antigo nem enxergava — link quebrado passava verde), inline com
    ângulos (`[x](<alvo>)`, que o regex antigo capturava com os `<>` e
    reprovava como quebrado mesmo válido), definição de referência
    (`[x]: alvo`) e `href`/`src` de `<a>`/`<img>` embutidos. Título
    também vale com aspas simples ou parênteses (`[x](alvo 't')`,
    `[x](alvo (t))` escapavam), destino entre ângulos pode ter espaço
    (`[x](<docs/A B.md>)` escapava) e destino sem ângulos pode ter
    parênteses balanceados (`docs/A_(1).md` era cortado no primeiro
    `)` e reprovava como quebrado mesmo válido). Exemplo em código
    (bloco cercado/indentado/inline) não é link, e definição de nota
    de rodapé (`[^1]: texto`) não é referência: a primeira palavra
    da nota virava alvo quebrado. HTML é insensível a caixa e aceita
    valor sem aspas (`<A HREF=docs/A.md>` escapava — link quebrado
    verde), mas `data-href`/`data-src` não são o atributo (o `\\b`
    antigo inventava alvo e reprovava doc são; lazy-load usa
    `data-src`). Definição de referência indentada até 3 espaços é
    válida em CommonMark e escapava; 4+ é bloco de código e não conta.
    Escape CommonMark no destino (`docs/A\\).md`, `<docs/A\\>B.md>`)
    fechava o link no caractere escapado e reprovava o arquivo real
    como quebrado — `caminho_local_link` já desescapava, o extrator é
    que cortava antes. `>` dentro de atributo HTML entre aspas antes
    do `href`/`src` (`<a title="antes > depois" href="docs/A.md">`)
    também escapava: o `[^>]*` do regex encerrava a tag no `>` do
    título e o link quebrado passava verde. E `href=` citado dentro
    do valor de outro atributo (`title="href=docs/FANTASMA.md"`)
    inventava alvo e escondia o `href` real seguinte: atributo se
    lê por parser, não por busca no texto da tag. Imagem responsiva
    também é alvo: candidato de `srcset` em `<img>`/`<source>` (e o
    `src` do `<source>` do `<picture>`) escapava — screenshot local
    quebrado só na variante 2x passava verde. O preload responsivo
    idem: candidato de `imagesrcset` em `<link rel="preload"
    as="image">` escapava — é a mesma lista de candidatos do
    `srcset`, só muda o nome do atributo. Mídia embutida idem:
    `src`/`poster` de `<video>`, `src` de `<audio>`/`<track>` e
    `href` de `<area>` (mapa de imagem) escapavam — captura do gate
    humano em `.mp4` local quebrado passava verde. Recurso embutido
    idem: `src` de `<iframe>`/`<embed>`/`<script>`/`<input>`, `data`
    de `<object>` e `href` de `<link>` escapavam — página, PDF,
    script ou folha local quebrada embutida no doc passava verde.
    Definição de referência dentro de blockquote (`> [ref]: alvo`,
    inclusive aninhada `>>`) também é definição de verdade no
    CommonMark e escapava pelo `^` ancorado no `[`: link quebrado
    citado em nota passava verde. Nota de rodapé na citação segue
    fora, e definição indentada 4+ dentro da citação é bloco de
    código, como fora dela. Idem definição como conteúdo de item
    de lista (`- [ref]: alvo`, `1) [ref]: alvo`, contêineres
    aninhados citação/lista) e destino na linha seguinte dentro
    da citação (`> [ref]:` / `> alvo`): o parágrafo do contêiner
    carrega a definição igual ao de fora, e link quebrado assim
    passava verde. Texto antes da definição no item, nota de
    rodapé, recuo de código após o marcador (5+ espaços) e
    destino após linha em branco seguem fora. Navegação/citação/
    referência SVG idem:
    `action` de `<form>`, `formaction` de `<button>`/`<input>`,
    `cite` de `<blockquote>`/`<q>`/`<del>`/`<ins>`, `href` (e o
    legado `xlink:href`) de `<use>`/`<image>` do SVG, `src` de
    `<frame>` e as listas de URLs `ping` de `<a>`/`<area>` e
    `archive` de `<object>` escapavam — destino local quebrado
    nesses atributos passava verde, embora o navegador navegue,
    busque ou resolva a referência igual ao `href` comum.
    `](` sozinho não é link: sem `[` de abertura casado no mesmo
    parágrafo, ou com colchete escapado (`\\[x](alvo)`,
    `[x\\](alvo)`), o CommonMark renderiza texto literal e o
    extrator inventava alvo quebrado de doc são. Idem tag com
    `<` escapado (`\\<a href=...>`), que é texto, não HTML.
    Barra escapada antes (`\\\\[x](alvo)`) segue link de verdade.
    Rótulo de referência com colchete escapado ou aninhado
    balanceado (`[a\\]b]: alvo`, `[a [b] c]: alvo`) também é
    definição de verdade e escapava pelo `[^\\]]+` do rótulo:
    link quebrado assim passava verde. O resto da navegação/
    referência embutida idem: destino do refresh de `<meta
    http-equiv="refresh" content="0; url=alvo">` (o navegador
    navega sozinho), `href`/`xlink:href` de `<feImage>`/
    `<mpath>`/`<animate>`/`<set>`/`<script>` do SVG e o
    `xlink:href` legado de `<a>`/`<area>`, `background` de
    `<body>`/`<table>`/`<td>`/`<th>`, `longdesc` de
    `<img>`/`<frame>`, `manifest` de `<html>`, a lista
    `profile` de `<head>` e `code`/`archive`/`codebase` de
    `<applet>` (e `codebase` de `<object>`) escapavam — alvo
    local quebrado neles passava verde. Refresh sem `url=` é
    recarga da própria página, não alvo; `data-*` segue fora.
    A referência SVG restante idem: `href`/`xlink:href` de
    `<animateMotion>`/`<animateTransform>`/`<animateColor>`/
    `<discard>` (animação), `<textPath>`/`<altGlyph>`/
    `<glyphRef>`/`<tref>` (texto), `<cursor>`/`<color-profile>`/
    `<font-face-uri>` e dos modelos `<pattern>`/
    `<linearGradient>`/`<radialGradient>` escapavam — só
    `<animate>`/`<set>`/`<mpath>` da mesma família contavam, e
    referência local quebrada neles passava verde. CSS embutido
    idem: `url(...)` e `@import "..."` no atributo `style` de
    qualquer tag e no conteúdo de `<style>` escapavam — imagem,
    fonte ou folha local quebrada só no CSS passava verde. `url()`
    dentro de comentário ou string CSS (`content:"url(x)"`) não é
    recurso e não inventa alvo; `<style type>` não-CSS idem. A
    forma string de `image-set("...")`/`-webkit-image-set("...")`
    e de `image("...")` idem: é a mesma URL do `url(...)`, só sem
    a função — a string de `type("image/png")` dentro da opção não
    é alvo. Escape CSS idem: `url(docs/A\\ B.png)`,
    `"docs/\\41.css"` e `\\75rl(...)` são o destino/função que o
    navegador resolve, e escapavam ou viravam alvo errado. Link MathML idem: `href`/`xlink:href` em elemento
    MathML (`<math>`, `<mi>`, `<mrow>`...) navega igual ao `<a>`,
    e `src` de `<mglyph>`/`altimg` de `<math>` busca imagem —
    destino local quebrado neles passava verde. `href` em tag
    comum (`<div>`) segue fora: não é link. O resto legado da
    mesma família idem: `background` de
    `<thead>`/`<tbody>`/`<tfoot>`/`<tr>` (só
    body/table/td/th contavam), `longdesc` de `<iframe>` (só
    img/frame contavam), `dynsrc`/`lowsrc` de `<img>`, `src` de
    `<bgsound>`, `action` de `<isindex>`, `object` de
    `<applet>`, `pluginspage` de `<embed>`, `classid` de
    `<object>` e `href`/`xlink:href` de
    `<definition-src>`/`<filter>`/`<hatch>` do SVG escapavam —
    alvo local quebrado neles passava verde. `<base href>` não é
    alvo (o navegador não busca a base), mas muda a resolução de
    todo alvo relativo: os alvos voltam resolvidos contra o
    primeiro `<base href>` do documento, como o navegador navega.
    """
    texto = _sem_codigo_markdown(texto)
    alvos = []

    def escapado(pos):
        barras = 0
        while pos - barras - 1 >= 0 and texto[pos - barras - 1] == "\\":
            barras += 1
        return barras % 2 == 1

    def tem_abertura(fecha):
        # `[` casado com o `]` em `fecha`, respeitando aninhamento,
        # escape e o fim do parágrafo (texto de link não atravessa
        # linha em branco).
        inicio = 0
        for branco in re.finditer(r"\n[ \t]*\n", texto[:fecha]):
            inicio = branco.end()
        profundidade = 0
        for i in range(fecha - 1, inicio - 1, -1):
            if texto[i] in "[]" and not escapado(i):
                if texto[i] == "]":
                    profundidade += 1
                elif profundidade:
                    profundidade -= 1
                else:
                    return True
        return False

    for m in re.finditer(r"\]\(", texto):
        if escapado(m.start()) or not tem_abertura(m.start()):
            continue
        # Fecha o parêntese do link por balanceamento, ignorando
        # parênteses dentro de título entre aspas ou destino <...>.
        i = m.end()
        profundidade = 1
        while i < len(texto) and profundidade:
            c = texto[i]
            if c == "\\" and i + 1 < len(texto) \
                    and texto[i + 1] in r"""!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~""":
                i += 2
                continue
            if c in "'\"":
                i += 1
                while i < len(texto) and texto[i] != c:
                    i += 2 if texto[i] == "\\" else 1
            elif c == "<" and not texto[m.end():i].strip():
                fim = i + 1
                while fim < len(texto) and texto[fim] != ">":
                    fim += 2 if texto[fim] == "\\" else 1
                if fim >= len(texto):
                    break
                i = fim
            elif c == "(":
                profundidade += 1
            elif c == ")":
                profundidade -= 1
                if not profundidade:
                    break
            i += 1
        if profundidade:
            continue
        dentro = texto[m.end():i].strip()
        if dentro.startswith("<"):
            fim = 1
            while fim < len(dentro) and dentro[fim] != ">":
                fim += 2 if dentro[fim] == "\\" else 1
            if fim < len(dentro):
                alvos.append(dentro[1:fim])
            continue
        # Destino sem ângulos: até espaço fora de parênteses balanceados.
        profundidade = 0
        for j, c in enumerate(dentro):
            if c == "(":
                profundidade += 1
            elif c == ")":
                profundidade -= 1
            elif c.isspace() and not profundidade:
                dentro = dentro[:j]
                break
        if dentro:
            alvos.append(dentro)
    # Definição de referência: até 3 espaços, inclusive como
    # conteúdo de contêiner (blockquote e/ou item de lista,
    # aninhados). Marcador de lista exige 1-4 espaços depois dele:
    # 5+ é bloco de código dentro do item, não definição. O destino
    # pode vir na linha seguinte (continuação do parágrafo, com os
    # marcadores da citação quando ela existe), mas não após linha
    # em branco — o `\s*` antigo atravessava o branco e inventava
    # definição onde o parágrafo já tinha fechado.
    lista = r"(?:[-*+]|\d{1,9}[.)])"
    container = rf"(?:> ?|{lista} {{1,4}})"
    prefixos = (
        # Sem citação: nenhum contêiner ou só listas. A continuação
        # não pode abrir citação nova (`[ref]:` / `> alvo` é outro
        # bloco, não o destino desta definição).
        (rf"^ {{0,3}}(?:(?:{lista} {{1,4}} {{0,3}})*"
         rf"{lista} {{1,4}})?",
         r"[ \t]*(?:\r?\n[ \t]*)?"),
        # Com citação em algum nível, terminando em citação ou em
        # lista dentro dela: a continuação repete os marcadores
        # `>` (ou é lazy, sem marcador nenhum).
        (rf"^ {{0,3}}(?:{container} {{0,3}})*> ? {{0,3}}"
         rf"(?:(?:{container} {{0,3}})*{lista} {{1,4}})?",
         r"[ \t]*(?:\r?\n[ \t]*(?:(?:> ?)+[ \t]*)?)?"),
    )
    for prefixo, separador in prefixos:
        # Rótulo: texto, escape ou grupo aninhado balanceado — o
        # `[^\]]+` antigo cortava no primeiro `]` e definição com
        # `[a\]b]`/`[a [b] c]` de rótulo escapava inteira.
        rotulo = (rf"{prefixo}\[(?!\^)"
                  rf"(?:\\.|[^\[\]\\]|\[(?:\\.|[^\[\]\\])*\])+\]:"
                  rf"{separador}")
        alvos += re.findall(
            rf"{rotulo}<((?:\\.|[^>\\])+)>", texto, re.M)
        alvos += re.findall(rf"{rotulo}([^\s<>]+)", texto, re.M)
    # Tag HTML fecha no primeiro `>` fora de aspas: atributo anterior
    # com `>` no valor não pode encerrar a tag antes do href/src.
    # Atributo de URL por tag: link (a/area), imagem (img/source),
    # mídia embutida (video/audio/track), recurso embutido
    # (iframe/embed/object/script/link/input/frame), navegação de
    # formulário (form/button/input), citação
    # (blockquote/q/del/ins) e referência SVG (use/image).
    # `data-*` segue fora: o nome do atributo tem de ser exatamente
    # um destes. `ping`/`archive`/`profile` são listas de URLs
    # separadas por espaço (archive de applet também por vírgula),
    # não um alvo só. `meta` só é alvo no refresh: `http-equiv` e
    # `content` são lidos juntos, nenhum dos dois sozinho é URL.
    atributos_url = {
        "a": ("href", "xlink:href", "ping"),
        "area": ("href", "xlink:href", "ping"),
        "img": ("src", "srcset", "longdesc", "dynsrc", "lowsrc"),
        "source": ("src", "srcset"),
        "video": ("src", "poster"), "audio": ("src",),
        "track": ("src",), "iframe": ("src", "longdesc"),
        "embed": ("src", "pluginspage"),
        "object": ("data", "archive", "codebase", "classid"),
        "script": ("src", "href", "xlink:href"),
        "link": ("href", "imagesrcset"),
        "input": ("src", "formaction"),
        "form": ("action",), "button": ("formaction",),
        "blockquote": ("cite",), "q": ("cite",),
        "del": ("cite",), "ins": ("cite",),
        "use": ("href", "xlink:href"),
        "image": ("href", "xlink:href"),
        "feimage": ("href", "xlink:href"),
        "mpath": ("href", "xlink:href"),
        "animate": ("href", "xlink:href"),
        "set": ("href", "xlink:href"),
        "animatemotion": ("href", "xlink:href"),
        "animatetransform": ("href", "xlink:href"),
        "animatecolor": ("href", "xlink:href"),
        "discard": ("href", "xlink:href"),
        "textpath": ("href", "xlink:href"),
        "altglyph": ("href", "xlink:href"),
        "glyphref": ("href", "xlink:href"),
        "tref": ("href", "xlink:href"),
        "cursor": ("href", "xlink:href"),
        "color-profile": ("href", "xlink:href"),
        "font-face-uri": ("href", "xlink:href"),
        "pattern": ("href", "xlink:href"),
        "lineargradient": ("href", "xlink:href"),
        "radialgradient": ("href", "xlink:href"),
        "definition-src": ("href", "xlink:href"),
        "filter": ("href", "xlink:href"),
        "hatch": ("href", "xlink:href"),
        "frame": ("src", "longdesc"),
        "body": ("background",), "table": ("background",),
        "thead": ("background",), "tbody": ("background",),
        "tfoot": ("background",), "tr": ("background",),
        "td": ("background",), "th": ("background",),
        "html": ("manifest",), "head": ("profile",),
        "bgsound": ("src",), "isindex": ("action",),
        "applet": ("code", "archive", "codebase", "object"),
        "meta": ("http-equiv", "content"),
    }
    # MathML: `href`/`xlink:href` vale em qualquer elemento da
    # família (link da fórmula inteira ou de um termo dela);
    # `<mglyph>` busca a imagem do glifo por `src` e `<math>`
    # declara a imagem alternativa em `altimg`.
    for tag_mathml in (
            "math", "mi", "mn", "mo", "ms", "mtext", "mspace",
            "mrow", "mfrac", "msqrt", "mroot", "mstyle", "merror",
            "mpadded", "mphantom", "mfenced", "menclose", "msub",
            "msup", "msubsup", "munder", "mover", "munderover",
            "mmultiscripts", "mtable", "mtr", "mtd", "mlabeledtr",
            "maction", "semantics", "annotation", "annotation-xml",
            "mglyph"):
        atributos_url[tag_mathml] = ("href", "xlink:href")
    atributos_url["math"] = ("href", "xlink:href", "altimg")
    atributos_url["mglyph"] = ("href", "xlink:href", "src")
    # A alternância sai da própria régua (mais longa primeiro:
    # `annotation-xml` não pode casar como `annotation`), sem
    # lista paralela de tags para defasar da tabela de atributos.
    for m in re.finditer(
            r"<(" + "|".join(sorted(atributos_url, key=len,
                                     reverse=True)) + r")\b",
            texto, re.I):
        if escapado(m.start()):
            continue
        i = m.end()
        aspas = None
        while i < len(texto):
            c = texto[i]
            if aspas:
                if c == aspas:
                    aspas = None
            elif c in "'\"":
                aspas = c
            elif c == ">":
                break
            i += 1
        tag = texto[m.end():i]
        nome_tag = m.group(1).lower()
        relevantes = atributos_url[nome_tag]
        vistos = set()
        valores_meta = {}
        # Atributos um a um, valor entre aspas consumido inteiro:
        # `href=` dentro de `title="..."` é texto, não atributo.
        # Atributo duplicado: o navegador fica com o primeiro.
        for attr in re.finditer(
                r"""([A-Za-z][-\w:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'"""
                r"""|([^\s>"']+)))?""", tag):
            nome = attr.group(1).lower()
            if nome not in relevantes or nome in vistos:
                continue
            vistos.add(nome)
            valor = next((g for g in attr.groups()[1:]
                          if g is not None), None)
            if not valor:
                continue
            if nome_tag == "meta":
                valores_meta[nome] = valor
            elif nome in ("srcset", "imagesrcset"):
                alvos += _alvos_srcset(valor)
            elif nome in ("ping", "profile"):
                alvos += valor.split()
            elif nome == "archive":
                alvos += [u for u in re.split(r"[\s,]+", valor) if u]
            else:
                alvos.append(valor)
        if nome_tag == "meta" and valores_meta.get(
                "http-equiv", "").strip().lower() == "refresh":
            # `content="5"` recarrega a própria página; com
            # `; url=alvo` (aspas opcionais) navega para o alvo.
            refresh = re.match(
                r"\s*[\d.]*\s*(?:[;,]\s*(?:url\s*=\s*)?(.+?)\s*)?$",
                valores_meta.get("content", ""), re.I | re.S)
            if refresh and refresh.group(1):
                destino = refresh.group(1).strip()
                if len(destino) >= 2 and destino[0] == destino[-1] \
                        and destino[0] in "'\"":
                    destino = destino[1:-1].strip()
                if destino:
                    alvos.append(destino)
    # CSS embutido: `style` vale em qualquer tag (não só nas de
    # atributo URL acima) e o conteúdo de `<style>` é folha de
    # verdade — `url(...)`/`@import` neles busca recurso igual ao
    # `href`. Atributo duplicado: o navegador fica com o primeiro;
    # `data-style` não é o atributo. `<style type>` não-CSS (ex.:
    # text/plain) não é folha e não inventa alvo.
    for m in re.finditer(r"<([A-Za-z][\w:-]*)\b", texto):
        if escapado(m.start()):
            continue
        i = m.end()
        aspas = None
        while i < len(texto):
            c = texto[i]
            if aspas:
                if c == aspas:
                    aspas = None
            elif c in "'\"":
                aspas = c
            elif c == ">":
                break
            i += 1
        if i >= len(texto):
            continue
        atributos = {}
        for attr in re.finditer(
                r"""([A-Za-z][-\w:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'"""
                r"""|([^\s>"']+)))?""", texto[m.end():i]):
            nome = attr.group(1).lower()
            if nome not in atributos:
                atributos[nome] = next(
                    (g for g in attr.groups()[1:] if g is not None), None)
        if atributos.get("style"):
            alvos += _alvos_css(atributos["style"])
        if m.group(1).lower() == "style" and (
                atributos.get("type") or "").strip().lower() \
                in ("", "text/css"):
            fim = re.search(r"</style\s*>", texto[i + 1:], re.I)
            if fim:
                alvos += _alvos_css(texto[i + 1:i + 1 + fim.start()])
    # `<base href>` muda a resolução de todo alvo relativo do
    # documento (Markdown, HTML e CSS embutido): sem resolver,
    # `A.md` sob `<base href="sub/">` era conferido no diretório
    # do doc — quebrado em `sub/` passava verde e válido só em
    # `sub/` reprovava —, e sob base externa virava arquivo local.
    base = _href_base_documento(texto)
    return [_resolver_alvo_com_base(base, alvo) for alvo in alvos]

def _alvos_css(valor):
    """URLs de um CSS embutido: `url(...)`, `@import "..."` e a
    forma string de `image-set(...)`/`image(...)`.

    Comentário (`/* url(x) */`) e string comum
    (`content:"url(x)"`) não buscam recurso e não inventam alvo.
    `@import url(...)` já entra pelo `url(...)`; a forma string
    (`@import "folha.css"`) só entra aqui. Identificador colado
    (`minha-url(...)`) é função do autor, não o `url` do CSS.
    Em `image-set('a.png' 1x type("image/png"))` só a string que
    abre a opção é URL; a do `type(...)` é o tipo, não alvo.
    Escape CSS é o caractere que ele codifica, em qualquer posição:
    `url(docs/A\\ B.png)` e `url(docs/A\\)B.png)` escapavam (o
    espaço/parêntese escapado invalidava/cortava o destino),
    `"docs/\\41.css"` virava o alvo errado `docs/41.css` e
    `\\75rl(...)`/`@\\69mport` nem eram reconhecidos como a
    função/regra — recurso local quebrado assim passava verde.
    """
    alvos = []

    def ler_escape(i):
        # Escape CSS a partir da barra em i: (caractere, próximo),
        # ou (None, próximo) para barra+quebra de linha, que não é
        # escape válido (em string é só continuação de linha).
        # Hexadecimal leva 1-6 dígitos e um espaço terminador
        # opcional; código nulo/surrogate/fora do Unicode vira o
        # caractere de substituição, como no navegador.
        if i + 1 >= len(valor):
            return "\ufffd", i + 1
        c = valor[i + 1]
        if c in "\n\r\f":
            fim = i + 2
            if c == "\r" and fim < len(valor) and valor[fim] == "\n":
                fim += 1
            return None, fim
        if c in "0123456789abcdefABCDEF":
            fim = i + 1
            while fim < len(valor) and fim < i + 7 \
                    and valor[fim] in "0123456789abcdefABCDEF":
                fim += 1
            codigo = int(valor[i + 1:fim], 16)
            if fim < len(valor) and valor[fim] in " \t\n\r\f":
                fim += 2 if valor[fim:fim + 2] == "\r\n" else 1
            if not codigo or codigo > 0x10FFFF \
                    or 0xD800 <= codigo <= 0xDFFF:
                return "\ufffd", fim
            return chr(codigo), fim
        return c, i + 2

    def ler_identificador(i):
        # Identificador CSS a partir de i, escapes decodificados:
        # (nome em minúsculas, próximo) ou (None, i) se não abre
        # identificador. É a régua única de `url`/`image-set`/
        # `@import`: `\\75rl` é a função `url`, `minha-url` não.
        partes = []
        while i < len(valor):
            c = valor[i]
            if c == "\\":
                decodificado, fim = ler_escape(i)
                if decodificado is None:
                    break
                partes.append(decodificado)
                i = fim
            elif c.isalnum() or c in "_-" or ord(c) >= 0x80:
                if not partes and c.isdigit():
                    break
                partes.append(c)
                i += 1
            else:
                break
        if not partes or partes == ["-"]:
            return None, i
        return "".join(partes).lower(), i

    def ler_string(i):
        # String CSS a partir da aspa em i: (conteúdo, próximo) ou
        # (None, próximo) se a string não fecha na linha.
        aspa = valor[i]
        i += 1
        partes = []
        while i < len(valor):
            c = valor[i]
            if c == aspa:
                return "".join(partes), i + 1
            if c in "\n\r\f":
                return None, i
            if c == "\\":
                decodificado, i = ler_escape(i)
                if decodificado is not None:
                    partes.append(decodificado)
                continue
            partes.append(c)
            i += 1
        return None, i

    def pular_espaco_comentario(i):
        while i < len(valor):
            if valor[i] in " \t\n\r\f":
                i += 1
            elif valor.startswith("/*", i):
                fim = valor.find("*/", i + 2)
                i = len(valor) if fim < 0 else fim + 2
            else:
                break
        return i

    def strings_de_imagem(abre, nome):
        # Strings-URL de image-set(...)/image(...), a partir do
        # `(` em `abre`: em cada opção (trecho entre vírgulas de
        # topo) só a string que abre a opção é URL — resolução e
        # `type("image/png")` depois dela não são alvo, e opção
        # `url(...)`/gradiente entra pelo laço principal. Em
        # `image(...)` a tag de direção (`ltr`/`rtl`) pode vir
        # antes da string.
        fim = abre + 1
        profundidade = 1
        while fim < len(valor) and profundidade:
            if valor.startswith("/*", fim):
                fim = pular_espaco_comentario(fim)
            elif valor[fim] in "'\"":
                _, fim = ler_string(fim)
            elif valor[fim] == "\\":
                fim += 2
            else:
                if valor[fim] == "(":
                    profundidade += 1
                elif valor[fim] == ")":
                    profundidade -= 1
                    if not profundidade:
                        break
                fim += 1
        achados = []
        inicio = abre + 1
        profundidade = 0
        trechos = []
        k = inicio
        while k < fim:
            if valor.startswith("/*", k):
                k = pular_espaco_comentario(k)
            elif valor[k] in "'\"":
                _, k = ler_string(k)
            elif valor[k] == "\\":
                k += 2
            else:
                if valor[k] == "(":
                    profundidade += 1
                elif valor[k] == ")":
                    profundidade -= 1
                elif valor[k] == "," and not profundidade:
                    trechos.append((inicio, k))
                    inicio = k + 1
                k += 1
        trechos.append((inicio, fim))
        for trecho_inicio, trecho_fim in trechos:
            j = pular_espaco_comentario(trecho_inicio)
            if nome == "image":
                tag, fim_tag = ler_identificador(j)
                if tag in ("ltr", "rtl") and fim_tag <= trecho_fim:
                    j = pular_espaco_comentario(fim_tag)
            if j < trecho_fim and valor[j] in "'\"":
                destino, _ = ler_string(j)
                if destino:
                    achados.append(destino)
        return achados

    i = 0
    while i < len(valor):
        if valor.startswith("/*", i):
            i = pular_espaco_comentario(i)
        elif valor[i] in "'\"":
            _, i = ler_string(i)
        elif valor[i] == "@":
            regra, fim_regra = ler_identificador(i + 1)
            if regra != "import":
                i += 1
                continue
            j = pular_espaco_comentario(fim_regra)
            if j < len(valor) and valor[j] in "'\"":
                destino, i = ler_string(j)
                if destino:
                    alvos.append(destino)
            else:
                i = j  # @import url(...): o url entra no laço
        elif valor[i].isalpha() or valor[i] in "_-\\" \
                or ord(valor[i]) >= 0x80:
            nome, j = ler_identificador(i)
            if nome is None:
                i += 1
                continue
            if nome in ("image-set", "-webkit-image-set", "image") \
                    and j < len(valor) and valor[j] == "(":
                # Forma string entra aqui; `url(...)` aninhado na
                # opção segue pelo laço, daí avançar só até o `(`.
                alvos += strings_de_imagem(j, nome)
                i = j + 1
                continue
            if nome != "url" or j >= len(valor) or valor[j] != "(":
                i = j
                continue
            j = pular_espaco_comentario(j + 1)
            if j < len(valor) and valor[j] in "'\"":
                destino, j = ler_string(j)
                j = pular_espaco_comentario(j)
                if destino and j < len(valor) and valor[j] == ")":
                    alvos.append(destino)
                i = j + 1 if j < len(valor) else j
            else:
                # Sem aspas, espaço/aspas/parêntese crus são CSS
                # inválido: o navegador descarta a declaração, não
                # busca. Escapados são o caractere no destino
                # (`A\ B.png`, `A\)B.png`) e contam igual.
                partes = []
                valido = True
                fechou = False
                while j < len(valor):
                    c = valor[j]
                    if c == ")":
                        fechou = True
                        j += 1
                        break
                    if c in " \t\n\r\f":
                        j = pular_espaco_comentario(j)
                        if j < len(valor) and valor[j] == ")":
                            continue
                        valido = False
                        continue
                    if c in "'\"(" or ord(c) < 0x20 or ord(c) == 0x7F:
                        valido = False
                        j += 1
                        continue
                    if c == "\\":
                        decodificado, j = ler_escape(j)
                        if decodificado is None:
                            valido = False
                        else:
                            partes.append(decodificado)
                        continue
                    partes.append(c)
                    j += 1
                if not fechou:
                    break
                destino = "".join(partes)
                if valido and destino:
                    alvos.append(destino)
                i = j
        else:
            i += 1
    return alvos

def _alvos_srcset(valor):
    """URLs candidatas de um `srcset`, na régua do parser HTML.

    Candidato é URL + descritores opcionais (`1x`, `480w`), separados
    por vírgula. A URL vai até o espaço: vírgula interna (inclusive a
    do `data:`) é dela, e vírgula colada no fim é o separador sem
    descritor. Descritor nunca é alvo.
    """
    alvos = []
    i = 0
    while i < len(valor):
        while i < len(valor) and valor[i] in " \t\n\r\f,":
            i += 1
        if i >= len(valor):
            break
        inicio = i
        while i < len(valor) and valor[i] not in " \t\n\r\f":
            i += 1
        url = valor[inicio:i]
        if url.endswith(","):
            url = url.rstrip(",")
            if url:
                alvos.append(url)
            continue
        alvos.append(url)
        # Descritores até a vírgula do próximo candidato.
        while i < len(valor) and valor[i] != ",":
            i += 1
    return alvos

def caminho_local_link(alvo):
    """Caminho de arquivo de um alvo de link, ou None se não é arquivo.

    Só http/https/mailto eram tratados como externos: link válido com
    outro esquema (`tel:`, `data:`, `ftp:`) ou protocol-relative
    (`//host/...`) era procurado como arquivo relativo e reprovava o
    doc são como link quebrado. Idem query no destino
    (`docs/A.md?plain=1`, forma do GitHub): o `?plain=1` entrava no
    nome do arquivo. Escape CommonMark de pontuação no destino
    (`docs/A\\(1\\).md`, `docs/A\\#B.md`) também ficava literal e o
    arquivo real não era achado; `\\#`/`\\?` escapados são nome, não
    fragmento/query, então o corte respeita o escape. Entidade HTML
    idem: `docs/A&amp;B.md` procurava o nome literal e
    `docs/A&#35;B.md` era cortado no `#` da entidade (`docs/A&`),
    reprovando o arquivo real; `&#35;`/`&#63;` decodificados são
    nome, não fragmento/query. Esquema/fragmento conferem no
    destino renderizado (`https&#58;//...`, `&#35;secao`).
    """
    decodificado = _decodificar_entidades(alvo)
    if decodificado.startswith(("#", "//")):
        return None
    if re.match(r"[A-Za-z][A-Za-z0-9+.-]*:", decodificado):
        return None
    caminho = []
    i = 0
    while i < len(alvo):
        c = alvo[i]
        if c == "\\" and i + 1 < len(alvo) \
                and alvo[i + 1] in r"""!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~""":
            caminho.append(alvo[i + 1]); i += 2
            continue
        entidade = _entidade_em(alvo, i) if c == "&" else None
        if entidade:
            caminho.append(entidade[0]); i = entidade[1]
        elif c in "#?":
            break
        else:
            caminho.append(c); i += 1
    return "".join(caminho) or None

def destino_link_local(root, diretorio, alvo):
    """Destino no repo de um link local, None externo, False se escapa.

    A conferência antiga fazia `md.parent / caminho`: link absoluto
    (`/etc/passwd`, idem `%2fetc%2fpasswd` depois do unquote) e link
    que sai e volta (`../repo/README.md` a partir da raiz) eram
    validados contra o filesystem da máquina — arquivo fora do repo
    aprovava doc quebrado em qualquer outro clone. E o inverso:
    `/README.md`, raiz do repo, era procurado na raiz do sistema e
    reprovava. `/` inicial é a raiz do repo; destino resolvido fora
    dela (inclusive via symlink) é link quebrado, não arquivo.
    """
    caminho = caminho_local_link(alvo)
    if caminho is None:
        return None
    caminho = unquote(caminho)
    root = Path(root).resolve()
    if caminho.startswith("/"):
        destino = root / posixpath.normpath(
            "/" + caminho.lstrip("/")).lstrip("/")
    else:
        # Sair e voltar (`../repo/README.md` da raiz) resolve para
        # dentro, mas depende do nome da pasta vizinha: a travessia
        # não pode passar da raiz em nenhum prefixo.
        try:
            profundidade = len(
                Path(diretorio).resolve().relative_to(root).parts)
        except ValueError:
            return False
        for parte in posixpath.normpath(caminho).split("/"):
            if parte == "..":
                profundidade -= 1
                if profundidade < 0:
                    return False
            elif parte not in ("", "."):
                profundidade += 1
        destino = Path(diretorio) / caminho
    destino = destino.resolve()
    return destino if destino.is_relative_to(root) else False

def extrair_revisoes(texto):
    """Revisões Blender citadas, normalizadas para o número da Bxx.

    A forma do catálogo é `R30B.57` e o status cita também `R30B57`,
    `r30b57` (nome de arquivo) e `B57` — mas a conferência só enxergava
    `\\bB(\\d+)\\b`: citar `R30B99`/`R30B.88` como atual passava verde
    sem existir no catálogo, divergindo da fonte única. `AB57` não é
    revisão (letra colada antes) e `B57a` também não.
    """
    return {int(n) for n in re.findall(
        r"(?<![A-Za-z0-9])(?:R30)?B\.?(\d+)(?![0-9A-Za-z])",
        texto, re.I)}

def revisoes_conhecidas_catalogo(texto):
    """Revisões conhecidas do catálogo Blender, fail-closed.

    A leitura era `json.loads` cru: `"revisions"` duplicada (ou
    `"revision"` duplicada num item) fazia a última vencer e inventava
    revisão conhecida — citar B999 como atual passava verde com o
    catálogo lavado. Forma malformada (`revisions` texto, item
    número, `revision` número) crashava com AttributeError/TypeError
    em vez de reprovar nomeado. Parser estrito SSOT + forma do
    catálogo: raiz objeto, `revisions` lista de objetos e `revision`
    texto ou null (experimento rejeitado não tem revisão).
    """
    catalogo = carregar_json_estrito(texto)
    if not isinstance(catalogo, dict):
        raise ValueError("catálogo de revisões: raiz deve ser objeto")
    revisoes = catalogo.get("revisions")
    if not isinstance(revisoes, list):
        raise ValueError("catálogo de revisões: revisions deve ser lista")
    conhecidas = set()
    for item in revisoes:
        if not isinstance(item, dict):
            raise ValueError(
                "catálogo de revisões: item de revisions deve ser objeto")
        revisao = item.get("revision")
        if revisao is not None and not isinstance(revisao, str):
            raise ValueError(
                "catálogo de revisões: revision deve ser texto ou null")
        conhecidas |= extrair_revisoes(revisao or "")
    return conhecidas

def revisoes_fora_do_catalogo(texto, conhecidas):
    """Revisões citadas que o catálogo não conhece, exceção exata B97.

    B97 é experimento em dispositivo separado, fora do catálogo da
    área por desenho — só ela. A faixa antiga (`40 <= b < 90`)
    transformava a exceção em salvo-conduto para a casa dos 90:
    citar `R30B99`/`B90`/`B120` como atual passava verde sem existir
    no catálogo, o mesmo defeito que `extrair_revisoes` fechou na
    extração. O catálogo cobre desde B1, então histórica conhecida
    não precisa de faixa.
    """
    return sorted(b for b in extrair_revisoes(texto)
                  if b not in conhecidas and b != 97)

def alvos_do_indice(texto, diretorio):
    """Alvos locais linkados num índice, relativos ao seu diretório.

    Menção não é linha de índice: a conferência antiga era substring
    no texto, então doc novo `STATUS.md` passava por estar dentro de
    `PROJECT_STATUS.md` já indexado, pasta `erf/` passava dentro de
    `perf/`, e citar o nome em prosa/código/comentário contava como
    indexado sem link nenhum. Quem conta é o alvo de link de verdade
    (fonte única: `extrair_links`/`caminho_local_link`), normalizado
    — `./FOO.md`, `../docs/FOO.md` a partir de `docs/` e
    `FOO.md#secao` são o mesmo alvo; `sub/FOO.md` é outro arquivo e
    não indexa `docs/FOO.md`.
    """
    alvos = set()
    for alvo in extrair_links(texto):
        caminho = caminho_local_link(alvo)
        if caminho is None:
            continue
        caminho = unquote(caminho)
        # `/` inicial é a raiz do repo (mesma régua de
        # destino_link_local): `/docs/FOO.md` indexa FOO.md a partir
        # de docs/, não some da conferência.
        if caminho.startswith("/"):
            resolvido = posixpath.normpath(
                "/" + caminho.lstrip("/")).lstrip("/")
        else:
            resolvido = posixpath.normpath(
                posixpath.join(diretorio, caminho))
        alvos.add(posixpath.relpath(resolvido, diretorio))
    return alvos

def arquivos_markdown(base, recursivo=True):
    """Arquivos Markdown sob `base`, extensão insensível a caixa.

    O inventário era `glob("**/*.md")`, sensível a caixa no Linux:
    `docs/GUIA.MD` (forma que o GitHub renderiza igual) escapava de
    todas as réguas — link quebrado, flag fantasma e frase proibida
    nele passavam verdes, e o índice nem o exigia. `node_modules` e
    `.git` seguem fora, e `.md.bak` não é Markdown.
    """
    base = Path(base)
    if not base.is_dir():
        return []
    candidatos = base.rglob("*") if recursivo else base.iterdir()
    return sorted(
        p for p in candidatos
        if p.is_file() and p.suffix.lower() == ".md"
        and "node_modules" not in p.relative_to(base).parts
        and ".git" not in p.relative_to(base).parts)

def scripts_no_disco(pasta):
    """Scripts `.mjs` da pasta, extensão insensível a caixa.

    O inventário era `glob("*.mjs")`, sensível a caixa no Linux: o
    Node roda `test-novo.MJS` igual e o agregador o descobre
    (`run-tests-core.mjs`, régua insensível a caixa), mas aqui ele
    não contava nem era exigido no catálogo — teste real fora do
    catálogo passava verde, o mesmo escape já fechado para `.MD`.
    Só o nível da pasta: subpasta não é entrypoint do agregador.
    """
    pasta = Path(pasta)
    if not pasta.is_dir():
        return set()
    return {p.name for p in pasta.iterdir()
            if p.is_file() and len(p.name) > 4
            and p.name.lower().endswith(".mjs")}

def scripts_mencionados(texto):
    """Scripts citados no catálogo, pelo nome inteiro do arquivo.

    A menção era `[\\w-]+\\.mjs`: citar `foo.test-novo.mjs` contava
    `test-novo.mjs` como catalogado (substring, outro arquivo) e
    citar o real `test-ponto.final.mjs` extraía `final.mjs` —
    fantasma inventado e script fora do catálogo ao mesmo tempo.
    Extensão maiúscula (`test-novo.MJS`) nem era menção. Nome vale
    inteiro, com ponto/caixa como no disco; prefixo só o declarado
    do catálogo (pelado, `./`, `scripts/` da raiz do lab ou o
    caminho do repo) — `outra-pasta/test-novo.mjs` é outro arquivo
    e não cataloga o daqui. Sufixo colado também é outro arquivo:
    citar só `test-novo.mjs.bak` (ou `.txt`, ou `test-novo.mjs/sub`)
    catalogava `test-novo.mjs` por substring, embora o script em
    si nunca fosse citado. Ponto de fim de frase, âncora e query
    seguem valendo. Placeholder (`test-*.mjs`,
    `test-<nome>.mjs`) segue sem inventar menção.
    """
    prefixo = (r"(?:prototypes/threejs-water-lab/scripts/"
               r"|(?:\./)?(?:scripts/)?)")
    return {m.group(1) for m in re.finditer(
        rf"(?<![\w./-]){prefixo}([\w][\w.-]*\.mjs)"
        rf"(?![\w-])(?!\.[A-Za-z0-9])(?!/[\w.-])",
        texto, re.I)}

def flags_fantasma(documentadas, codigo):
    """Documentadas que o código não lê e ninguém declarou inexistentes."""
    return documentadas - codigo - FLAGS_DECLARADAS_INEXISTENTES

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--root", default=".")
    root = Path(ap.parse_args().root).resolve()
    erros = []
    mds = arquivos_markdown(root)
    # 1. links relativos
    for md in mds:
        for alvo in extrair_links(md.read_text(errors="ignore")):
            destino = destino_link_local(root, md.parent, alvo)
            if destino is None: continue
            if not destino or not destino.exists():
                erros.append(f"link quebrado: {md.relative_to(root)} -> {alvo}")
    # 2. parâmetros src == tabela marcada no README do protótipo
    # src/ e os HTML do protótipo: o script inline do index.html lê
    # parâmetros antes do módulo (menu/autostart/menuWatchdogMs).
    src = glob.glob(str(root / "prototypes/threejs-water-lab/src/**/*.*"), recursive=True)
    src += glob.glob(str(root / "prototypes/threejs-water-lab/*.html"))
    codigo = set()
    for f in src:
        if f.endswith((".js", ".mjs", ".html")):
            codigo.update(extrair_parametros(Path(f).read_text(errors="ignore")))
    readme = (root / "prototypes/threejs-water-lab/README.md").read_text()
    m = re.search(r"<!-- params:inicio -->(.*?)<!-- params:fim -->", readme, re.S)
    tabela = set(re.findall(r"^\| `([\w-]+)`", m.group(1), re.M)) if m else set()
    if codigo != tabela:
        erros.append(f"parâmetros divergem: só no código={sorted(codigo-tabela)} só na tabela={sorted(tabela-codigo)}")
    # 3. scripts: contagem declarada e catálogo == disco
    scripts = scripts_no_disco(
        root / "prototypes/threejs-water-lab/scripts")
    cat = (root / "prototypes/threejs-water-lab/scripts/README.md").read_text()
    decl = re.search(r"\*\*(\d+) scripts `\.mjs`\*\*", cat)
    if not decl or int(decl.group(1)) != len(scripts):
        erros.append(f"contagem de scripts: declarada={decl.group(1) if decl else '?'} disco={len(scripts)}")
    mencionados = scripts_mencionados(cat)
    if scripts - mencionados: erros.append(f"scripts fora do catálogo: {sorted(scripts-mencionados)}")
    if mencionados - scripts: erros.append(f"scripts fantasmas no catálogo: {sorted(mencionados-scripts)}")
    # 4. revisões Bxx citadas como atuais no PROJECT_STATUS existem no catálogo
    try:
        conhecidas = revisoes_conhecidas_catalogo(
            (root / "world/areas/mvp-centro-lacerda/blender-revisions.json")
            .read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        erros.append(f"catálogo blender-revisions.json inválido: {e}")
    else:
        status = (root / "docs/PROJECT_STATUS.md").read_text()
        for b in revisoes_fora_do_catalogo(status, conhecidas):
            erros.append(f"revisão B{b} citada no PROJECT_STATUS fora do catálogo blender-revisions.json")
    # 5. índices
    indice = (root / "docs/README.md").read_text() if (root / "docs/README.md").exists() else ""
    indice_alvos = alvos_do_indice(indice, "docs")
    for p in arquivos_markdown(root / "docs", recursivo=False):
        if p.name not in indice_alvos:
            erros.append(f"doc fora do índice docs/README.md: {p.name}")
    rel = (root / "docs/reports/README.md").read_text()
    rel_alvos = alvos_do_indice(rel, "docs/reports")
    for d in sorted(os.listdir(root / "docs/reports")):
        if (root / "docs/reports" / d).is_dir() and not any(
                alvo == d or alvo.startswith(f"{d}/")
                for alvo in rel_alvos):
            erros.append(f"pasta de relatórios fora do índice: docs/reports/{d}/")
    # 6. frases proibidas como estado atual
    for md in mds:
        texto = md.read_text(errors="ignore")
        for frase in PROIBIDAS:
            if frase in texto:
                erros.append(f"frase proibida '{frase}' em {md.relative_to(root)}")
    # 7. flag documentada que o código não lê = fantasma (salvo declarada)
    documentadas_todas = set()
    for md in mds:
        documentadas = extrair_flags_documentadas(md.read_text(errors="ignore"))
        documentadas_todas |= documentadas
        for flag in sorted(flags_fantasma(documentadas, codigo)):
            erros.append(f"flag fantasma '?{flag}=' documentada em "
                         f"{md.relative_to(root)} sem leitura no código")
    for flag in sorted(FLAGS_DECLARADAS_INEXISTENTES):
        if flag in codigo:
            erros.append(f"flag '{flag}' virou parâmetro real: remover de "
                         "FLAGS_DECLARADAS_INEXISTENTES em check_docs.py")
        elif flag not in documentadas_todas:
            erros.append(f"flag declarada inexistente '{flag}' não é mais "
                         "citada: remover de FLAGS_DECLARADAS_INEXISTENTES")
    if erros:
        print(f"check_docs: {len(erros)} divergência(s)")
        for e in erros: print(" -", e)
        return 1
    print(f"check_docs: OK ({len(mds)} .md, {len(codigo)} parâmetros, {len(scripts)} scripts)")
    return 0

if __name__ == "__main__":
    sys.exit(main())
