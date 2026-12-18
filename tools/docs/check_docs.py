"""Checker documental somente-leitura (passe docs segunda camada, 17/12/2026).

Uso: python3 tools/docs/check_docs.py [--root CAMINHO]
Exit 0 = tudo verde; 1 = divergências itemizadas. Não é gate de CI ainda
(decisão D-doc-3): comando recomendado antes de commit documental.
"""
import argparse, ipaddress, os, posixpath, re, sys, unicodedata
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
    não contam — não inventam leitura. Objeto de parâmetros via
    `Object.fromEntries(receptor)` idem: desestruturar
    (`const {ruas} = Object.fromEntries(params)`) ou acessar a
    propriedade (`const o = Object.fromEntries(params); o.ruas`)
    lê o parâmetro sem `get`/`has` nenhum e escapava da tabela e
    da régua de flag fantasma. Receptor desconhecido
    (`Object.fromEntries(outro)`, `Object.fromEntries(chaves.map(...))`)
    e membro do protótipo (`o.toString`) não inventam leitura.
    Mapa de parâmetros via `new Map(receptor)` idem:
    `new Map(params).get('x')` e variável
    (`const o = new Map(params.entries()); o.has('x')`) leem o
    parâmetro sem o receptor original e escapavam igual.
    Receptor desconhecido e `Map` sombreado não inventam leitura.
    Leitura via helper SSOT importado idem:
    `lerParamUrl(params, 'sombra')` (clima.js, parsers de
    sombra/spike do céu) escapava e a tabela/flag documentada
    reprovava como fantasma. Só conta com import de `clima.js`
    (alias/namespace idem) ou definição local do helper, e só
    com receptor conhecido — nome solto, outro módulo e
    receptor desconhecido não inventam leitura.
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
    # Objeto de parâmetros via `Object.fromEntries(receptor)`
    # (ver docstring): a chave desestruturada/acessada é o nome do
    # parâmetro lido. Só receptor conhecido (variável/membro/
    # `searchParams`/`new URLSearchParams(...)`, com `.entries()`
    # opcional); resto e chave computada dinâmica não inventam.
    def receptor_from_entries(expr):
        expr = sem_agrupamento(expr)
        entradas = re.fullmatch(
            r"(.+?)\s*(?:\?\.|\.)\s*entries\s*(?:\?\.)?\s*\(\s*\)",
            expr, re.S)
        if entradas:
            expr = sem_agrupamento(entradas.group(1))
        if this_conhecido(expr):
            return True
        if re.fullmatch(
                r"(?:[A-Za-z_$][\w$]*\s*(?:\?\.|\.)\s*)*searchParams",
                expr):
            return True
        novo = re.match(r"new\s+URLSearchParams\s*\(", expr)
        return bool(novo) and _fecho_parentese(
            expr, novo.end() - 1) == len(expr) - 1
    prototipo_objeto = {
        "constructor", "toString", "toLocaleString", "valueOf",
        "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable",
        "__proto__", "__defineGetter__", "__defineSetter__",
        "__lookupGetter__", "__lookupSetter__"}
    def coletar_nome_objeto(nome):
        if nome and re.fullmatch(r"[\w-]+", nome) \
                and nome not in prototipo_objeto:
            achados.add(nome)
    def coletar_chaves_desestruturacao(conteudo):
        for parte in _dividir_topo(conteudo, ","):
            parte = parte.strip()
            if not parte or parte.startswith("..."):
                continue
            if parte.startswith("["):
                profundidade, fim = 0, None
                for i, c in enumerate(parte):
                    if c == "[":
                        profundidade += 1
                    elif c == "]":
                        profundidade -= 1
                        if not profundidade:
                            fim = i
                            break
                if fim is not None:
                    coletar_nome_objeto(_avaliar_nome_estatico(
                        parte[1:fim], constantes))
                continue
            chave = re.match(
                r"(?:'([^']*)'|\"([^\"]*)\"|`([^`]*)`"
                r"|([A-Za-z_$][\w$]*))\s*(?::|=|$)", parte)
            if chave:
                coletar_nome_objeto(
                    next(g for g in chave.groups() if g is not None))
    def fecho_chave(abre):
        profundidade = 0
        for i in range(abre, len(texto)):
            if _fora_de_codigo(i, nao_codigo):
                continue
            if texto[i] == "{":
                profundidade += 1
            elif texto[i] == "}":
                profundidade -= 1
                if not profundidade:
                    return i
        return None
    object_sombra = any(
        not _fora_de_codigo(m.start(), nao_codigo)
        for m in re.finditer(
            r"\b(?:const|let|var|function|class)\s+Object\b", texto))
    chamadas_from_entries = []
    if not object_sombra:
        for m in re.finditer(
                r"(?<![\w$.])(?:(globalThis|window|self)\s*"
                r"(?:\?\.|\.)\s*)?Object\s*"
                r"(?:(?:\?\.|\.)\s*fromEntries\b"
                r"|(?:\?\.)?\s*\[\s*['\"`]fromEntries['\"`]\s*\])"
                r"\s*(?:\?\.)?\s*\(", texto):
            if _fora_de_codigo(m.start(), nao_codigo) or (
                    m.group(1) and m.group(1) in globais_sombra):
                continue
            fecho = _fecho_parentese(texto, m.end() - 1)
            if fecho is None:
                continue
            partes = _dividir_topo(texto[m.end():fecho], ",")
            if len(partes) == 1 and receptor_from_entries(partes[0]):
                chamadas_from_entries.append((m.start(), fecho))
    objetos_params = set()
    for inicio, fecho in chamadas_from_entries:
        # Acesso direto: `Object.fromEntries(params).ruas` (um nível
        # de agrupamento em volta da chamada idem). Escrita
        # (`... .ruas = '1'`) não é leitura.
        # Agrupamento de verdade, não chamada: em
        # `foo(Object.fromEntries(params)).x` quem recebe `.x` é o
        # retorno de `foo`, não o objeto de parâmetros.
        antes_chamada = texto[:inicio].rstrip()
        agrupado = antes_chamada.endswith("(") and (
            not re.search(r"[\w$)\]]\s*\($", antes_chamada)
            or re.search(r"\b(?:return|typeof|void|delete|case)\s*\($",
                         antes_chamada))
        acesso_direto = re.match(
            r"\s*" + (r"\)?\s*" if agrupado else "")
            + r"(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)"
            r"|\s*" + (r"\)?\s*" if agrupado else "")
            + r"(?:\?\.)?\s*\[\s*['\"`]([\w-]+)['\"`]\s*\]",
            texto[fecho + 1:])
        if acesso_direto and not re.match(
                r"\s*=(?![=>])", texto[fecho + 1 + acesso_direto.end():]):
            coletar_nome_objeto(next(
                g for g in acesso_direto.groups() if g is not None))
        # Atribuição/desestruturação que recebe a chamada:
        # `const {ruas} = ...`, `const o = ...`, `o = ...`.
        antes = texto[:inicio]
        atribuicao = re.search(
            r"(?<![\w$.])([A-Za-z_$][\w$]*)\s*"
            r"(?:\?\?|\|\||&&)?=(?![=>])\s*\(?\s*$", antes)
        if atribuicao and not _fora_de_codigo(
                atribuicao.start(), nao_codigo):
            objetos_params.add(atribuicao.group(1))
            continue
        # Default aninhado (`{ruas = {}}`) tem `{` interno: quem
        # recebe a chamada é o padrão cujo fecho é seguido do `=`.
        for abre_chave in [m.start() for m in re.finditer(
                r"\{", antes)][-10:]:
            if not re.search(r"(?:\b(?:const|let|var)\s*|\(\s*)$",
                             antes[:abre_chave]) \
                    or _fora_de_codigo(abre_chave, nao_codigo):
                continue
            fim_chave = fecho_chave(abre_chave)
            if fim_chave is not None and re.fullmatch(
                    r"\s*=(?![=>])\s*\(?\s*",
                    antes[fim_chave + 1:]):
                coletar_chaves_desestruturacao(
                    texto[abre_chave + 1:fim_chave])
                break
    # Variável de objeto reatribuída é ambígua e sai, como
    # constante redeclarada: o segundo valor pode não ser
    # parâmetros e inventaria leitura.
    objetos_params = {
        nome for nome in objetos_params
        if len(re.findall(
            rf"(?<![\w$.]){re.escape(nome)}\s*"
            r"(?:\?\?|\|\||&&)?=(?![=>])", texto)) == 1}
    for nome in objetos_params:
        for m in re.finditer(
                rf"(?<![\w$.]){re.escape(nome)}\s*"
                r"(?:(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)"
                r"|(?:\?\.)?\s*\[\s*['\"`]([\w-]+)['\"`]\s*\])",
                texto):
            if _fora_de_codigo(m.start(), nao_codigo) or re.match(
                    r"\s*=(?![=>])", texto[m.end():]):
                continue
            coletar_nome_objeto(next(
                g for g in m.groups() if g is not None))
        # Desestruturação a partir da variável de objeto:
        # `const {ruas} = o`.
        for m in re.finditer(
                r"\b(?:const|let|var)\s*\{", texto):
            if _fora_de_codigo(m.start(), nao_codigo):
                continue
            abre_chave = m.end() - 1
            fecho = fecho_chave(abre_chave)
            if fecho is not None and re.match(
                    rf"\s*=\s*\(?\s*{re.escape(nome)}\s*\)?"
                    r"\s*(?=[,;)]|$)", texto[fecho + 1:]):
                coletar_chaves_desestruturacao(
                    texto[abre_chave + 1:fecho])
    # Mapa de parâmetros via `new Map(receptor)` (ver
    # docstring): mesma régua de receptor do fromEntries; só
    # `get`/`has` leem (Map não tem `getAll`).
    map_sombra = any(
        not _fora_de_codigo(m.start(), nao_codigo)
        for m in re.finditer(
            r"\b(?:const|let|var|function|class)\s+Map\b", texto))
    mapas_params = set()
    for m in re.finditer(
            r"\bnew\s+(?:(globalThis|window|self)\s*"
            r"(?:\?\.|\.)\s*)?Map\s*\(", texto):
        if _fora_de_codigo(m.start(), nao_codigo) or (
                m.group(1) and m.group(1) in globais_sombra) or (
                map_sombra and not m.group(1)):
            continue
        fecho = _fecho_parentese(texto, m.end() - 1)
        if fecho is None:
            continue
        partes = _dividir_topo(texto[m.end():fecho], ",")
        if len(partes) != 1 \
                or not receptor_from_entries(partes[0]):
            continue
        # Acesso direto, com agrupamento de verdade idem
        # fromEntries: retorno de chamada não é o mapa.
        antes_chamada = texto[:m.start()].rstrip()
        agrupado = antes_chamada.endswith("(") and (
            not re.search(r"[\w$)\]]\s*\($", antes_chamada)
            or re.search(
                r"\b(?:return|typeof|void|delete|case)\s*\($",
                antes_chamada))
        direto = re.match(
            r"\s*" + (r"\)?\s*" if agrupado else "")
            + r"(?:\?\.|\.)\s*(?:get|has)\s*(?:\?\.)?\s*\(",
            texto[fecho + 1:])
        if direto:
            coletar_argumento(fecho + direto.end())
        atribuicao = re.search(
            r"(?<![\w$.])([A-Za-z_$][\w$]*)\s*"
            r"(?:\?\?|\|\||&&)?=(?![=>])\s*\(?\s*$",
            texto[:m.start()])
        if atribuicao and not _fora_de_codigo(
                atribuicao.start(), nao_codigo):
            mapas_params.add(atribuicao.group(1))
    # Variável de mapa reatribuída é ambígua e sai, como a de
    # objeto: o segundo valor pode não ser parâmetros.
    mapas_params = {
        nome for nome in mapas_params
        if len(re.findall(
            rf"(?<![\w$.]){re.escape(nome)}\s*"
            r"(?:\?\?|\|\||&&)?=(?![=>])", texto)) == 1}
    for nome in mapas_params:
        for m in re.finditer(
                rf"(?<![\w$.]){re.escape(nome)}\s*"
                r"(?:\?\.|\.)\s*(?:get|has)\s*(?:\?\.)?\s*\(",
                texto):
            if not _fora_de_codigo(m.start(), nao_codigo):
                coletar_argumento(m.end() - 1)
    # Helper SSOT de leitura (ver docstring): o nome só vale com
    # proveniência — import de `clima.js` ou a definição local
    # dele (o próprio clima.js). Sombreado por declaração local
    # sai, como constante redeclarada.
    ajudantes = set()
    for m in re.finditer(
            r"\bimport\s*\{([^}]*)\}\s*from\s*"
            r"['\"][^'\"]*/clima\.js['\"]"
            r"|\bimport\s*\{([^}]*)\}\s*from\s*['\"]\./clima\.js['\"]",
            texto):
        if _fora_de_codigo(m.start(), nao_codigo):
            continue
        for parte in (m.group(1) or m.group(2)).split(","):
            item = re.fullmatch(
                r"\s*lerParamUrl(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*",
                parte)
            if item:
                ajudantes.add(item.group(1) or "lerParamUrl")
    namespaces = {
        m.group(1) for m in re.finditer(
            r"\bimport\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s*from\s*"
            r"['\"](?:[^'\"]*/)?clima\.js['\"]", texto)
        if not _fora_de_codigo(m.start(), nao_codigo)}
    definicao_local = any(
        not _fora_de_codigo(m.start(), nao_codigo)
        for m in re.finditer(
            r"\bfunction\s+lerParamUrl\s*\(", texto))
    if definicao_local:
        ajudantes.add("lerParamUrl")
    ajudantes = {
        nome for nome in ajudantes
        if nome == "lerParamUrl" and definicao_local or not any(
            not _fora_de_codigo(m.start(), nao_codigo)
            for m in re.finditer(
                rf"\b(?:const|let|var|function|class)\s+"
                rf"{re.escape(nome)}\b", texto))}
    chamadas_ajudante = [
        rf"(?<![\w$.]){re.escape(nome)}\s*(?:\?\.)?\s*\("
        for nome in ajudantes]
    chamadas_ajudante += [
        rf"(?<![\w$.]){re.escape(ns)}\s*(?:\?\.|\.)\s*"
        r"lerParamUrl\s*(?:\?\.)?\s*\("
        for ns in namespaces]
    for padrao in chamadas_ajudante:
        for m in re.finditer(padrao, texto):
            if _fora_de_codigo(m.start(), nao_codigo):
                continue
            abre = m.end() - 1
            fecho = _fecho_parentese(texto, abre)
            if fecho is None:
                continue
            partes = _dividir_topo(texto[abre + 1:fecho], ",")
            if len(partes) >= 2 and receptor_from_entries(partes[0]):
                coletar_argumento(abre, indice=1)
    return achados

def _sem_comentarios_html(texto, *, colar=False, marcador=None):
    """Apaga comentário HTML fora de código, preservando linhas.

    Link/flag dentro de `<!-- ... -->` não renderiza: comentário com
    exemplo antigo reprovava doc são como link quebrado/flag fantasma.
    Marcador dentro de bloco cercado ou código inline é texto do
    exemplo, não abre comentário — sem isso, citar a sintaxe em código
    engolia o link real seguinte até um `-->` qualquer. Com
    `colar=True` (texto renderizado), o comentário sai sem deixar
    espaços: ele é invisível e não separa as metades que o leitor lê
    coladas (`B<!--x-->40` lê B40); as quebras de linha ficam, p/
    comentário em linha própria seguir separando os parágrafos. Com
    `marcador`, o comentário vira esse caractere (quebras ficam): na
    passagem crua ele impede ler só o prefixo do token partido
    (`?fant<!--x-->asma` não é a flag `fant`), sem colar onde o
    comentário é literal (destino/atributo) — quem cola é a
    passagem renderizada.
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
            partes.append(marcador if marcador is not None
                          else "" if colar else "     ")
            i += 5
        elif texto.startswith("<!--->", i):
            partes.append(marcador if marcador is not None
                          else "" if colar else "      ")
            i += 6
        elif texto.startswith("<!--", i):
            fim = texto.find("-->", i + 4)
            fim = len(texto) if fim < 0 else fim + 3
            if marcador is not None:
                partes.append(marcador + "\n" * texto[i:fim].count("\n"))
            else:
                partes.append(
                    re.sub(r"[^\n]", "" if colar else " ", texto[i:fim]))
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

    Com `apenas` (conjunto ou predicado), só decodifica entidade
    cujo caractere passa — na prosa, `&#96;` é crase literal
    renderizada, não delimitador de código, e decodificá-la
    inventaria contexto.
    """
    saida, i = [], 0
    while i < len(texto):
        if texto[i] == "\\" and i + 1 < len(texto) \
                and texto[i + 1] in \
                r"""!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~""":
            saida.append(texto[i:i + 2]); i += 2; continue
        entidade = _entidade_em(texto, i) if texto[i] == "&" else None
        if entidade and (apenas is None
                         or (apenas(entidade[0]) if callable(apenas)
                             else entidade[0] in apenas)):
            saida.append(entidade[0]); i = entidade[1]
        else:
            saida.append(texto[i]); i += 1
    return "".join(saida)

def _sem_formatacao_invisivel(texto):
    """Texto renderizado sem caractere de formatação invisível.

    Zero-width space/joiner, BOM, hífen suave e marcas de direção
    (categoria Unicode Cf) não aparecem para o leitor:
    `R30B\\u200b99`, `?fant\\u200basma=1`, ``test-\\u200bnovo.mjs``
    e a linha duplicada ``ru\\u200bas`` renderizam exatamente a
    revisão/flag/script/parâmetro que as réguas conferem, mas
    quebravam o token e escapavam de todas elas. Quem conta é o
    texto que se lê; só as fronteiras de texto renderizado usam
    esta régua — destino de link, id de âncora e código seguem
    crus, onde o caractere é dado distinto.
    """
    return "".join(c for c in texto
                   if unicodedata.category(c) != "Cf")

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

def _nome_flag_documentada(nome):
    """Nome de flag da query como o URLSearchParams o lê.

    Percent-encoding é decodificado antes da gramática única
    (`[\\w-]+`): `fant%61sma` é a flag `fantasma` e
    `se%C3%A7ao` é `seção`. Separador codificado (`%26`/`%3D`)
    decodifica para `&`/`=`, fora da gramática — não separa nem
    inventa flag. Percent inválido ou UTF-8 quebrado idem.
    """
    if "%" in nome:
        try:
            nome = unquote(nome, errors="strict")
        except UnicodeDecodeError:
            return None
    # Percent-encoded invisível (`fant%E2%80%8Basma`) idem: o
    # leitor vê `fantasma`, a régua confere o que se lê.
    nome = _sem_formatacao_invisivel(nome)
    return nome if re.fullmatch(r"[\w-]+", nome) else None

def _inline_renderizado(texto):
    """Texto inline como o leitor o lê, p/ flag partida por formatação.

    `?fant**asma**=1`, ``?fant`asma`=1``, `?fant[asma](x)=1` e
    `?fant<em>asma</em>=1` renderizam `?fantasma=1`, mas a
    extração crua não via flag nenhuma e o fantasma escapava —
    mesma régua já fechada para o nome partido na tabela de
    parâmetros (`_nome_primeira_celula`). Código (cercado,
    indentado ou inline) e escape são literais protegidos: o
    marcador dentro deles não cola as metades. Destino de link,
    definição de referência e atributo HTML não são texto
    renderizado e saem (a query deles é da passagem de destinos,
    onde `?fant**asma**` é nome literal, não `fantasma`);
    autolink fica como a URL que se lê. Marcador sem par e
    underscore intra-palavra são texto literal e ficam.
    """
    texto = _sem_definicoes_referencia(texto)
    # Linha de código (cerca/indentado) fica literal: quem diz
    # quais são é a régua única `_sem_codigo_markdown`, que as
    # apaga preservando a contagem de linhas.
    sem_codigo = _sem_codigo_markdown(texto, inline=False)
    literais = []

    def guardar(conteudo):
        literais.append(conteudo)
        return f"\ue000{len(literais) - 1}\ue001"

    def guardar_codigo(m):
        conteudo = m.group(2)
        if conteudo[:1] == " " and conteudo[-1:] == " " \
                and conteudo.strip():
            conteudo = conteudo[1:-1]
        # Pontuação escapada: o conteúdo é literal visível e não
        # pode virar link/tag na passagem sobre o renderizado.
        return guardar(re.sub(
            r"""([!"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~])""",
            r"\\\1", conteudo))

    def renderizar(trecho):
        trecho = re.sub(r"(`+)(.+?)\1", guardar_codigo, trecho,
                        flags=re.S)
        trecho = re.sub(
            r"\\([!\"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~])",
            lambda m: guardar(m.group(1)), trecho)
        trecho = re.sub(r"!?\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])?",
                        r"\1", trecho)
        trecho = re.sub(r"<([A-Za-z][A-Za-z0-9+.-]*:[^<>\s]+)>",
                        r"\1", trecho)
        trecho = re.sub(r"<(?i:br|hr)\b[^>]*>", " ", trecho)
        trecho = re.sub(r"<[^>]+>", "", trecho)
        anterior = None
        while anterior != trecho:
            anterior = trecho
            trecho = re.sub(r"\*\*(.+?)\*\*", r"\1", trecho)
            trecho = re.sub(r"\*([^*]+?)\*", r"\1", trecho)
            trecho = re.sub(r"~~(.+?)~~", r"\1", trecho)
            trecho = re.sub(r"(?<!\w)___([^_]+?)___(?!\w)",
                            r"\1", trecho)
            trecho = re.sub(r"(?<!\w)__([^_]+?)__(?!\w)",
                            r"\1", trecho)
            trecho = re.sub(r"(?<!\w)_([^_]+?)_(?!\w)",
                            r"\1", trecho)
        return trecho

    linhas, apagadas = texto.split("\n"), sem_codigo.split("\n")
    saida, buffer = [], []

    def descarregar():
        if buffer:
            saida.append(renderizar("\n".join(buffer)))
            buffer.clear()

    for linha, apagada in zip(linhas, apagadas):
        if linha.strip() and not apagada.strip():
            descarregar()
            saida.append(linha)
        else:
            buffer.append(linha)
    descarregar()
    return re.sub(r"\ue000(\d+)\ue001",
                  lambda m: literais[int(m.group(1))],
                  "\n".join(saida))

def extrair_flags_documentadas(texto, _renderizado=False):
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
    nome exigia letra inicial. Letra do nome em entidade idem:
    `?fant&#97;sma=1` renderiza `?fantasma=1`, mas só os
    separadores `&=/:.` decodificavam e a flag escapava inteira
    (na URL local sem `=`, capturava só `fant`); caractere de
    palavra/hífen de entidade é o caractere renderizado igual ao
    separador. `?`/`#` de entidade seguem literais (nome de
    arquivo no caminho, ver abaixo). Nome percent-encoded idem:
    `?fant%61sma=1` é a flag `fantasma` que o URLSearchParams lê,
    mas escapava inteira (encadeada, capturava só `fant`);
    separador codificado (`%26`/`%3D`) é dado, não separa.
    Formatação invisível no nome/host (`?fant\\u200basma=1`,
    entidade ou percent-encoded) renderiza a flag que se lê e
    conta igual (régua `_sem_formatacao_invisivel`).
    Formatação inline partida no meio do nome idem
    (`?fant**asma**=1`, ``?fant`asma`=1``, `?fant<em>asma</em>=1`):
    renderiza `?fantasma=1` e escapava inteira — a extração roda
    também sobre o inline renderizado (`_inline_renderizado`),
    sem inventar a partir de código, destino ou externa, onde o
    marcador é literal. O `?` de entidade idem: em prosa,
    `&#63;fantasma=1` renderiza `?fantasma=1` e escapava porque
    o `?` de entidade ficava literal p/ não inventar query no
    caminho do destino (`docs/A&#63;fantasma=1` é nome); na
    passagem renderizada o destino já saiu, então lá ele
    decodifica como o caractere que se lê. Comentário HTML
    inline partindo o nome/host idem (`?fant<!--x-->asma=1`,
    `http://local<!--x-->host:5173/?fantasma`): renderiza
    colado, mas a remoção com espaços escapava a flag inteira
    (sem `=`, capturava só `fant`) — mesma régua já fechada
    para frase proibida (`B<!--x-->40`). Na passagem crua o
    comentário vira marcador, p/ não truncar nem colar onde ele
    é literal (destino, atributo, código); quem cola é a
    passagem renderizada, onde destino/atributo já saíram.
    """
    original = texto
    texto = _sem_comentarios_html(texto, marcador="\ue002")
    if _renderizado:
        # Destino/atributo já removidos pelo _inline_renderizado:
        # `&#63;` que sobrou é o `?` renderizado da prosa.
        texto = _decodificar_entidades(texto, apenas="?")
    texto_links = texto.replace("&amp;", "&")
    # `?`/`#` de entidade ficam literais no texto: no caminho de um
    # destino (`docs/A&#63;fantasma=1`) são nome de arquivo, e
    # decodificá-los inventaria query/fragmento onde não há.
    def _decodificar_prosa(trecho):
        return _sem_formatacao_invisivel(_decodificar_entidades(
            trecho, apenas=lambda c: c in "&=/:."
            or re.fullmatch(r"[\w-]", c)
            or unicodedata.category(c) == "Cf"))
    texto = _decodificar_prosa(texto)
    # Antes da remoção de externa: host local partido por
    # formatação (`http://local**host**:5173/`) só é local no
    # renderizado, e removê-lo aqui o apagaria da segunda passagem.
    # Idem comentário inline: na base renderizada ele cola.
    texto_prosa = _decodificar_prosa(
        _sem_comentarios_html(original, colar=True))
    def _sem_externa(m):
        autoridade = re.split(r"[/?#]", m.group(0).split("//", 1)[1],
                              maxsplit=1)[0]
        return m.group(0) if _autoridade_local(autoridade) else ""
    texto = re.sub(r"(?:[A-Za-z][A-Za-z0-9+.-]*:)?//\S+",
                   _sem_externa, texto, flags=re.I)
    # Token do nome na query: caractere da gramática ou byte
    # percent-encoded; quem decide é `_nome_flag_documentada`.
    token = r"(?:[\w-]|%[0-9A-Fa-f]{2})+"
    flags = {nome for nome in map(
        _nome_flag_documentada,
        re.findall(rf"[?&]({token})=", texto)) if nome}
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
            nome = _nome_flag_documentada(parte.split("=", 1)[0])
            if nome:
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
            nome = _nome_flag_documentada(parte.split("=", 1)[0])
            if nome:
                flags.add(nome)
    # Encadeada em prosa com vizinha com valor, dos dois lados.
    for padrao in (
            rf"[?&]{token}=[^&\s)\]`]*&({token})(?![\w=%\-\ue002])",
            rf"[?&]({token})&{token}="):
        flags.update(nome for nome in map(
            _nome_flag_documentada, re.findall(padrao, texto))
            if nome)
    if not _renderizado:
        # Mesma extração sobre o inline renderizado: nome partido
        # por formatação (`?fant**asma**=1`) é a flag que se lê.
        flags.update(extrair_flags_documentadas(
            _inline_renderizado(texto_prosa), _renderizado=True))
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

def _sem_codigo_markdown(texto, inline=True):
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
    if not inline:
        # Título com código inline (`## Uso de \`?ruas=1\``) gera
        # âncora com o conteúdo do código; apagar o inline aqui
        # inventaria slug curto e reprovaria link são.
        return texto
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

    `file:` e letra de drive (`C:/...`, `C:\\...`) não são externos:
    são caminho absoluto da máquina de quem escreveu, e tratá-los
    como esquema qualquer deixava path absoluto versionado passar
    verde em qualquer outro clone. O caminho local deles entra na
    mesma régua de confinamento (`file:docs/A.md` relativo resolve;
    `file:///etc/passwd` e `C:/Users/...` viram caminho absoluto
    conferido contra a raiz do repo e reprovam; autoridade de rede
    `file://host/...` não é arquivo do repo).
    """
    decodificado = _decodificar_entidades(alvo)
    if decodificado.startswith(("#", "//")):
        return None
    esquema = re.match(r"([A-Za-z][A-Za-z0-9+.-]*):", decodificado)
    if esquema and esquema.group(1).lower() != "file" \
            and len(esquema.group(1)) > 1:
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
    caminho = "".join(caminho)
    if not caminho:
        return None
    if caminho[:5].lower() == "file:":
        resto = caminho[5:].replace("\\", "/")
        if resto.startswith("//"):
            autoridade, _, resto = resto[2:].partition("/")
            if autoridade.lower() not in ("", "localhost"):
                # Compartilhamento de rede: não é arquivo do repo;
                # o destino confinado não existe e o índice não
                # casa com o nome pelado.
                return caminho
            return "/" + resto
        return resto or None
    if re.match(r"[A-Za-z]:", caminho):
        # Drive do Windows: absoluto da máquina, conferido como
        # caminho absoluto contra a raiz do repo (reprova).
        return "/" + caminho.replace("\\", "/")
    return caminho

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

def _slug_titulo(titulo):
    """Âncora que o GitHub gera para um título Markdown.

    O slug nasce do texto renderizado: link/imagem de referência
    (`[Guia][g]`, `![Foto][]`) vale só o texto/alt — o rótulo da
    referência entrava no slug (`guiag`) e a âncora real `#guia`
    reprovava como quebrada. Imagem dentro de link
    (`[![Foto](img.png)](guia.md)`, forma de badge) idem: uma
    passagem só tirava a imagem e o destino do link de fora
    entrava no slug (`fotoguiamd`), inventando âncora para link
    quebrado passar e reprovando a real `#foto` — a redução
    repete até o texto renderizado estabilizar. Autolink
    (`<https://...>`) é texto,
    não tag HTML, e sumia inteiro. Ênfase com `_` é delimitador
    (`_Guia_` -> `guia`), mas `_` dentro de palavra fica
    (`foo_bar`).
    """
    # Cada redução encurta o título (some destino/rótulo), então
    # repetir até estabilizar termina e desaninha imagem-em-link.
    anterior = None
    while titulo != anterior:
        anterior = titulo
        titulo = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", titulo)
        titulo = re.sub(r"!?\[([^\]]*)\]\[[^\]]*\]", r"\1", titulo)
    titulo = re.sub(
        r"<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\s]+"
        r"|[^<>\s]+@[^<>\s]+)>", r"\1", titulo)
    titulo = re.sub(r"<[^>]+>", "", titulo)
    titulo = re.sub(r"(?<![\w])__?([^_]+)__?(?![\w])", r"\1", titulo)
    titulo = _decodificar_entidades(titulo).strip().lower()
    titulo = "".join(c for c in titulo
                     if c.isalnum() or c in "_- ")
    return titulo.replace(" ", "-")

def _sem_front_matter(texto):
    """Apaga o front matter YAML inicial, preservando linhas.

    Front matter (`---` na primeira linha, chaves YAML e fecho
    `---`/`...`) renderiza como tabela de metadados no GitHub,
    não como corpo Markdown: o fecho não é sublinhado setext das
    chaves acima dele nem `id=` num valor é elemento da página.
    Sem fecho, com linha em branco antes ou sem chave YAML no
    conteúdo (`---\\nTitulo\\n---` é régua + título setext de
    verdade), o texto fica como está.
    """
    linhas = texto.split("\n")
    if not linhas or not re.fullmatch(
            r"\ufeff?---[ \t]*\r?", linhas[0]):
        return texto
    fecho = next((i for i in range(2, len(linhas))
                  if re.fullmatch(r"(?:---|\.\.\.)[ \t]*\r?",
                                  linhas[i])), None)
    if fecho is None:
        return texto
    conteudo = linhas[1:fecho]
    chave = r"""[^\s:#][^:]*:(?:\s|$)"""
    if not any(re.match(rf"{chave}", linha) for linha in conteudo) \
            or not all(
                not linha.strip()
                or re.match(rf"(?:{chave}|\s|-\s|#)", linha)
                for linha in conteudo):
        return texto
    return "\n".join([""] * (fecho + 1) + linhas[fecho + 1:])

def ancoras_markdown(texto):
    """Âncoras de um documento Markdown: títulos e id/name explícitos.

    A conferência de links só exigia o arquivo existir: o fragmento
    era cortado em `caminho_local_link` e `[x](GUIA.md#secao-que-
    nao-existe)` (ou `#idem` no próprio doc) passava verde, embora
    no GitHub o clique não pouse em seção nenhuma — link quebrado
    da mesma classe que a regra 1 existe para pegar. Título vale
    ATX e setext, inclusive em blockquote, com o slug do GitHub
    (minúsculas, pontuação fora, espaço vira hífen, acento fica);
    título dentro de código cercado/indentado ou comentário não é
    título. Setext é o parágrafo inteiro acima do sublinhado:
    só a última linha contava, então `Titulo\\ncontinua\\n===`
    inventava `#continua` e reprovava o real `#titulo-continua`,
    e sublinhado dentro de blockquote (`> ===`) nem era título.
    Repetido ganha sufixo na régua do slugger do GitHub, com
    colisão contra slug já sufixado: `Foo`, `Foo`, `Foo 1` são
    `foo`, `foo-1`, `foo-1-1` (e `Foo 1`, `Foo`, `Foo` são
    `foo-1`, `foo`, `foo-2`) — contar repetidos por slug base
    perdia a terceira âncora dos dois casos. `id=`/`name=`
    explícito em HTML também é âncora, mas exemplo dentro de
    código inline não inventa uma. O atributo é o de verdade:
    `data-id=`/`xml:id=` casavam pelo `\\b` e inventavam âncora
    para link quebrado passar verde, valor sem aspas
    (`<a id=secao>`, forma que o navegador lê igual e que
    `extrair_links` já aceita em `href`) não contava e reprovava
    link são, entidade no valor não decodificava
    (`id="se&#231;ao"` é a âncora `seçao`) e atributo repetido
    valia os dois, embora o navegador fique com o primeiro.
    Atributo citado dentro do valor de outro (`title="id=fantasma"`)
    também inventava âncora, e `>` entre aspas antes do `id`
    (`title="antes > depois" id="secao"`) encerrava a tag no regex
    e apagava a âncora real — a leitura é atributo a atributo, com
    o valor entre aspas consumido inteiro, mesma régua de
    `extrair_links`; tag escapada (`\\<a id=...>`) e fechamento
    (`</a id=...>`) não são elemento e não ancoram. `name=` só
    ancora em `<a>`: `<div name="secao">` (ou `img`/`form`, onde
    `name` é outro atributo) inventava âncora para link quebrado
    passar verde, porque o navegador só resolve fragmento por
    `id=` de qualquer elemento ou `name=` de `<a>`. Front matter
    YAML inicial idem: o fecho `---` virava sublinhado setext das
    chaves (`title: Guia` inventava `#title-guia`) e `id=` num
    valor virava elemento, embora o GitHub renderize metadado,
    não título nem tag — link quebrado para a âncora inventada
    passava verde. Título ATX dentro de item de lista idem ao de
    citação (`- # Foo`, `1. ## Foo`, aninhado ou combinado com
    `>`): o conteúdo do item é bloco e o GitHub ancora, mas só a
    citação era despida — link são para a âncora reprovava como
    quebrado e o repetido em lista perdia o sufixo do slugger.
    Cinco espaços após o marcador é código indentado no item,
    não título, e não inventa âncora. Setext dentro de item idem:
    sublinhado alinhado à coluna de conteúdo do item fecha o
    parágrafo dele (simples, numerado, aninhado, combinado com
    citação, multilinha/lazy e tarefa), mas só a última linha
    contava no multilinha e as demais nem ancoravam; sublinhado
    fora do item é régua e além de 3 espaços da coluna não fecha.
    """
    texto = _sem_front_matter(texto)
    ancoras = set()
    vistos = {}
    linhas = _sem_codigo_markdown(texto, inline=False).split("\n")
    def _sem_container(linha):
        # Despida de citação/lista, uma camada por vez: o marcador
        # de lista só conta com 1–4 espaços até o conteúdo (5 é
        # código indentado no item).
        return re.sub(
            r"^\s{0,3}(?:> ?|(?:[-*+]|\d{1,9}[.)]) {1,4}(?=\S))+",
            "", linha)
    def _prefixo_container(linha):
        # Camadas explícitas no início e coluna onde o conteúdo
        # começa: é essa coluna que o sublinhado setext precisa
        # acompanhar dentro de lista/citação.
        linha = linha.expandtabs(4)
        pos = 0
        camadas = []
        while True:
            m = re.match(
                r" {0,3}(> ?|(?:[-*+]|\d{1,9}[.)]) {1,4}(?=\S))",
                linha[pos:])
            if not m:
                break
            pos += m.end()
            camadas.append(
                ">" if m.group(1).startswith(">") else "lista")
        return camadas, pos, linha[pos:]
    def _sublinhado_setext(linha):
        camadas, pos, resto = _prefixo_container(linha)
        if "lista" in camadas:
            # `- ===`/`> - ===` abre item novo cujo conteúdo é o
            # sinal; não fecha o parágrafo do item anterior.
            return None
        m = re.fullmatch(r"( *)(?:=+|-+)[ \t]*", resto)
        if not m:
            return None
        return camadas, pos + len(m.group(1))
    def _titulo_setext(i, sublinhado):
        camadas_sub, coluna_sub = sublinhado
        partes = []
        viu_citacao = False
        for j in range(i - 1, -1, -1):
            anterior = linhas[j].expandtabs(4)
            if not anterior.strip():
                break
            camadas, pos, resto = _prefixo_container(anterior)
            conteudo = (resto if camadas else anterior).strip()
            if not conteudo:
                break
            if viu_citacao and not camadas:
                # Linha pelada acima da citação é o bloco anterior;
                # lazy só vale abaixo da primeira linha citada.
                break
            if re.match(
                    r"(?:#{1,6}\s|\||(?:=+|-+)\s*$|\[[^\]]+\]:)",
                    conteudo):
                break
            partes.append((camadas, pos, resto if camadas else anterior))
            if "lista" in camadas:
                break
            if ">" in camadas:
                viu_citacao = True
        if not partes:
            return None
        partes.reverse()
        camadas_topo, pos_topo, _ = partes[0]
        if camadas_topo.count(">") != camadas_sub.count(">"):
            return None
        base = pos_topo if camadas_topo else 0
        if not base <= coluna_sub <= base + 3:
            return None
        textos = []
        for indice, (camadas, _pos, resto) in enumerate(partes):
            texto = resto.strip()
            if indice == 0 and "lista" in camadas:
                # Checkbox da tarefa renderiza como input, não texto.
                texto = re.sub(r"^\[[ xX]\]\s+", "", texto)
            textos.append(texto)
        return " ".join(textos)
    for i, linha in enumerate(linhas):
        m = re.match(r"\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$",
                     _sem_container(linha))
        if m:
            titulo = m.group(1)
        else:
            sublinhado = _sublinhado_setext(linha)
            if sublinhado is None:
                continue
            titulo = _titulo_setext(i, sublinhado)
            if titulo is None:
                continue
        slug = _slug_titulo(titulo)
        if not slug:
            continue
        original = slug
        while slug in vistos:
            vistos[original] += 1
            slug = f"{original}-{vistos[original]}"
        vistos[slug] = 0
        ancoras.add(slug)
    sem_codigo = _sem_codigo_markdown(texto)
    for tag in re.finditer(r"<([A-Za-z][\w:-]*)\b", sem_codigo):
        barras = 0
        while tag.start() - barras - 1 >= 0 \
                and sem_codigo[tag.start() - barras - 1] == "\\":
            barras += 1
        if barras % 2 == 1:
            continue
        # Tag fecha no primeiro `>` fora de aspas, e atributo se lê
        # um a um com o valor entre aspas consumido inteiro: `id=`
        # citado num `title` é texto, não atributo.
        i = tag.end()
        aspas = None
        while i < len(sem_codigo):
            c = sem_codigo[i]
            if aspas:
                if c == aspas:
                    aspas = None
            elif c in "'\"":
                aspas = c
            elif c == ">":
                break
            i += 1
        if i >= len(sem_codigo):
            continue
        vistos_atributo = set()
        for m in re.finditer(
                r"""([A-Za-z][-\w:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'"""
                r"""|([^\s>"']+)))?""",
                sem_codigo[tag.end():i]):
            atributo = m.group(1).lower()
            if atributo not in ("id", "name") \
                    or atributo in vistos_atributo \
                    or (atributo == "name"
                        and tag.group(1).lower() != "a"):
                continue
            vistos_atributo.add(atributo)
            valor = next((g for g in m.groups()[1:]
                          if g is not None), None)
            if valor:
                ancoras.add(_decodificar_entidades(valor))
    return ancoras

def fragmento_link(alvo):
    """Fragmento renderizado de um alvo de link, ou None sem fragmento.

    `#` escapado (`\\#`) ou de entidade (`&#35;`) no caminho é nome
    de arquivo, não início de fragmento — mesma régua de
    `caminho_local_link`. Percent-encoding e entidade dentro do
    fragmento decodificam para o nome da âncora.
    """
    i = 0
    while i < len(alvo):
        c = alvo[i]
        if c == "\\" and i + 1 < len(alvo) \
                and alvo[i + 1] in \
                r"""!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~""":
            i += 2
            continue
        entidade = _entidade_em(alvo, i) if c == "&" else None
        if entidade:
            i = entidade[1]
            continue
        if c == "#":
            fragmento = unquote(_decodificar_entidades(alvo[i + 1:]))
            return fragmento or None
        i += 1
    return None

def extrair_revisoes(texto):
    """Revisões Blender citadas, normalizadas para o número da Bxx.

    A forma do catálogo é `R30B.57` e o status cita também `R30B57`,
    `r30b57` (nome de arquivo) e `B57` — mas a conferência só enxergava
    `\\bB(\\d+)\\b`: citar `R30B99`/`R30B.88` como atual passava verde
    sem existir no catálogo, divergindo da fonte única. `AB57` não é
    revisão (letra colada antes) e `B57a` também não — letra Unicode
    colada idem (`ÁB99`/`B98á` inventavam revisão que o texto não
    cita, porque a fronteira só conhecia ASCII); `_` segue separador
    de nome de arquivo (`r30b57_x` conta).
    """
    return {int(n) for n in re.findall(
        r"(?<![^\W_])(?:R30)?B\.?(\d+)(?![^\W_])",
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
    não precisa de faixa. O status é Markdown: entidade HTML é o
    caractere renderizado (`R30B&#57;&#57;` cita B99 e escapava
    inteira, mesma régua de flag/âncora), então decodifica antes de
    extrair — só aqui, não no catálogo JSON, onde a forma é texto
    cru e entidade não inventa revisão conhecida. Formatação
    invisível idem: `R30B\\u200b99` renderiza B99 e escapava.
    Formatação partida no meio idem: `R30B**99**`, ``B`88` ``,
    `B[77](x)` e `B<em>66</em>` renderizam a revisão citada, mas a
    extração crua não via número nenhum — mesma régua já fechada
    para flag/script/frase (`_inline_renderizado`, com comentário
    HTML fora: não renderiza e não cita). A ordem importa:
    renderizar antes de decodificar, senão `B&#42;&#42;99&#42;&#42;`
    (asterisco literal renderizado) viraria formatação e inventaria
    a revisão; código literal idem não cola as metades.
    """
    citadas = extrair_revisoes(_sem_formatacao_invisivel(
        _decodificar_entidades(
            _inline_renderizado(_sem_comentarios_html(texto)))))
    return sorted(b for b in citadas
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

EXTENSOES_MARKDOWN = {".md", ".markdown", ".mdown", ".mdwn",
                      ".mkd", ".mkdn", ".mkdown"}

def arquivos_markdown(base, recursivo=True):
    """Arquivos Markdown sob `base`, extensão insensível a caixa.

    O inventário era `glob("**/*.md")`, sensível a caixa no Linux:
    `docs/GUIA.MD` (forma que o GitHub renderiza igual) escapava de
    todas as réguas — link quebrado, flag fantasma e frase proibida
    nele passavam verdes, e o índice nem o exigia. A extensão longa
    idem: `docs/GUIA.markdown` (e as variantes `.mdown`/`.mkdn`
    que o GitHub também renderiza como Markdown) seguia fora do
    inventário mesmo depois da caixa. `node_modules` e `.git`
    seguem fora, e `.md.bak`/`.markdown.bak` não são Markdown.
    """
    base = Path(base)
    if not base.is_dir():
        return []
    candidatos = base.rglob("*") if recursivo else base.iterdir()
    return sorted(
        p for p in candidatos
        if p.is_file() and p.suffix.lower() in EXTENSOES_MARKDOWN
        and "node_modules" not in p.relative_to(base).parts
        and ".git" not in p.relative_to(base).parts)

def scripts_no_disco(pasta):
    """Scripts Node da pasta, extensão insensível a caixa.

    O inventário era `glob("*.mjs")`, sensível a caixa no Linux: o
    Node roda `test-novo.MJS` igual e o agregador o descobre
    (`run-tests-core.mjs`, régua insensível a caixa), mas aqui ele
    não contava nem era exigido no catálogo — teste real fora do
    catálogo passava verde, o mesmo escape já fechado para `.MD`.
    Extensão irmã idem: a régua do agregador/manifesto
    (`ehScriptNode`) cobre `.mjs`/`.cjs`/`.js` — num pacote
    `type:module` o Node roda `test-novo.js` igual e
    `smoke-novo.cjs` como CJS, mas o catálogo só-`.mjs` não
    contava nem exigia menção deles. Mesma régua aqui, com nome
    antes da extensão (`.js` pelado não é script). Só o nível da
    pasta: subpasta não é entrypoint do agregador.
    """
    pasta = Path(pasta)
    if not pasta.is_dir():
        return set()
    scripts = set()
    for p in pasta.iterdir():
        if not p.is_file() or "." not in p.name:
            continue
        tronco, extensao = p.name.rsplit(".", 1)
        if tronco and extensao.lower() in ("mjs", "cjs", "js"):
            scripts.add(p.name)
    return scripts

def arquivos_codigo_parametros(lab):
    """Código do protótipo que pode ler parâmetro de URL.

    `src/` recursivo (`.js`/`.mjs`/`.html`) mais os HTML da raiz do
    lab — o script inline do index.html lê parâmetros antes do
    módulo (menu/autostart/menuWatchdogMs). O inventário era
    `glob("src/**/*.*")` + `glob("*.html")` com filtro de extensão
    sensível a caixa: parâmetro lido em `src/novo.JS` ou `LAB.HTML`
    (o Vite importa/serve igual) escapava da tabela do README e da
    régua de flag fantasma, e `src/.oculto.js` nem entrava no glob
    — o mesmo escape já fechado para `.MD`/`.MJS`. Extensão conta
    sem caixa, dotfile conta, `.js.bak` não é código e
    `node_modules`/`.git` seguem fora.
    """
    lab = Path(lab)
    arquivos = []
    src = lab / "src"
    if src.is_dir():
        arquivos += [
            p for p in src.rglob("*")
            if p.is_file()
            and p.suffix.lower() in (".js", ".mjs", ".html")
            and "node_modules" not in p.relative_to(src).parts
            and ".git" not in p.relative_to(src).parts]
    if lab.is_dir():
        arquivos += [p for p in lab.iterdir()
                     if p.is_file() and p.suffix.lower() == ".html"]
    return sorted(arquivos)

def _sem_definicoes_referencia(texto):
    """Apaga definição de referência Markdown, preservando linhas.

    Definição (`[x]: destino "título"`, inclusive o comentário
    `[//]: # (...)`) não renderiza: destino e título só aparecem
    se algum link usar a referência, e aí quem cita é o texto do
    link. Dentro de código cercado é texto visível e fica.
    Nota de rodapé (`[^1]: texto`) renderiza e fica.
    """
    container = r" {0,3}(?:> ?|(?:[-*+]|\d{1,9}[.)]) {1,4})*"
    rotulo = (r"\[(?!\^)(?:\\.|[^\[\]\\]"
              r"|\[(?:\\.|[^\[\]\\])*\])+\]:")
    destino = r"(?:<(?:\\.|[^>\\])*>|\S+)"
    titulo = r"""(?:"[^"]*"|'[^']*'|\([^)]*\))"""
    completa = re.compile(
        rf"^{container}{rotulo}[ \t]*{destino}"
        rf"(?:[ \t]+{titulo})?[ \t]*\r?$")
    so_rotulo = re.compile(rf"^{container}{rotulo}[ \t]*\r?$")
    continuacao = re.compile(
        rf"^{container}{destino}(?:[ \t]+{titulo})?[ \t]*\r?$")
    so_titulo = re.compile(rf"^{container}{titulo}[ \t]*\r?$")
    linhas = texto.split("\n")
    saida = []
    cerca = None
    i = 0
    while i < len(linhas):
        linha = linhas[i]
        m = re.match(r" {0,3}(`{3,}|~{3,})", linha)
        if cerca is not None:
            saida.append(linha)
            if m and m.group(1)[0] == cerca[0] \
                    and len(m.group(1)) >= len(cerca):
                cerca = None
            i += 1
            continue
        if m:
            cerca = m.group(1)
            saida.append(linha)
            i += 1
            continue
        if completa.match(linha):
            saida.append("")
            i += 1
            # Título pode vir sozinho na linha seguinte.
            if i < len(linhas) and so_titulo.match(linhas[i]) \
                    and not re.search(
                        rf"{destino}[ \t]+{titulo}[ \t]*\r?$", linha):
                saida.append("")
                i += 1
            continue
        if so_rotulo.match(linha) and i + 1 < len(linhas) \
                and continuacao.match(linhas[i + 1]):
            saida.extend(["", ""])
            i += 2
            continue
        saida.append(linha)
        i += 1
    return "\n".join(saida)

def _entidades_mencao_script(texto):
    """Entidade/escape de nome de script no texto que renderiza.

    Na prosa, `test-&#110;ovo.mjs` lê `test-novo.mjs` (mesma
    régua de revisão/flag/tabela), mas a extração crua via só o
    fantasma `ovo.mjs`; `test-novo&#46;bak` e
    `outra&#47;test-novo.mjs` catalogavam por substring o
    backup/outra pasta que o leitor vê. Só caractere de nome ou
    separador decodifica — entidade de crase/marcador segue
    literal e não inventa contexto. Em código (inline, cercado
    ou indentado) a entidade é texto literal visível: vira
    sentinela que quebra o token sem inventar fantasma do
    sufixo. Escape idem: `test\\-novo.mjs` na prosa lê o nome,
    `\\&#110;` lê a entidade literal.
    """
    sentinela = "\ue000"

    def literal(trecho):
        return _ENTIDADE_RE.sub(
            lambda m: sentinela if _entidade_em(m.group(), 0)
            else m.group(), trecho)

    def prosa(trecho):
        trecho = re.sub(
            r"\\(&(?:#\d+|#[xX][0-9A-Fa-f]+"
            r"|[A-Za-z][A-Za-z0-9]{1,31});)",
            lambda m: sentinela if _entidade_em(m.group(1), 0)
            else m.group(), trecho)
        trecho = re.sub(r"\\([._\-/\\])", r"\1", trecho)
        return _decodificar_entidades(
            trecho,
            apenas=lambda c: c.isalnum() or c in "._-/\\"
            or unicodedata.category(c) == "Cf")

    def fora_de_inline(trecho):
        partes, pos = [], 0
        for m in re.finditer(r"(`+)(?:(?!\1|\n\s*\n).)*?\1",
                             trecho, re.S):
            partes.append(prosa(trecho[pos:m.start()]))
            partes.append(literal(m.group()))
            pos = m.end()
        partes.append(prosa(trecho[pos:]))
        return "".join(partes)

    linhas, saida, cerca, buffer = texto.split("\n"), [], None, []

    def descarregar():
        if buffer:
            saida.append(fora_de_inline("\n".join(buffer)))
            buffer.clear()

    for linha in linhas:
        m = re.match(r"\s{0,3}(`{3,}|~{3,})", linha)
        if cerca is not None:
            saida.append(literal(linha))
            if m and m.group(1)[0] == cerca[0] \
                    and len(m.group(1)) >= len(cerca):
                cerca = None
            continue
        if m:
            descarregar()
            cerca = m.group(1)
            saida.append(linha)
        elif re.match(r"(?: {4}|\t)", linha):
            descarregar()
            saida.append(literal(linha))
        else:
            buffer.append(linha)
    descarregar()
    return "\n".join(saida)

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
    `test-<nome>.mjs`) segue sem inventar menção. Separador
    Windows é separador igual: `outra-pasta\\test-novo.mjs` e
    `test-novo.mjs\\sub` escapavam da régua (só `/` contava) e
    catalogavam por substring, enquanto `scripts\\test-novo.mjs`
    e o caminho do repo com `\\` são o mesmo arquivo declarado.
    Menção dentro de comentário HTML não renderiza e não cataloga
    (mesma régua de link/flag/índice): script citado só em
    `<!-- test-novo.mjs -->` passava como catalogado sem aparecer
    no catálogo. Marcador citado em código é texto visível e a
    menção ao lado segue contando. Definição de referência idem:
    script citado só no destino/título de `[x]: test-novo.mjs` ou
    no comentário `[//]: # (test-novo.mjs)` não aparece no
    catálogo renderizado e não cataloga; o texto do link que usa
    a referência segue citando. Formatação invisível no nome
    (``test-\\u200bnovo.mjs``) renderiza o script citado e
    cataloga igual — sem isso extraía só `novo.mjs` fantasma.
    Entidade HTML no nome idem (`test-&#110;ovo.mjs` na prosa
    lê `test-novo.mjs` e extraía o fantasma `ovo.mjs`;
    `test-novo&#46;bak`/`outra&#47;test-novo.mjs` catalogavam
    outro arquivo por substring) — decodifica fora de código,
    onde a entidade é literal e não inventa menção. Formatação
    inline partida no meio do nome idem (`test-**novo**.mjs`,
    ``test-`novo`.mjs``, `test-<em>novo</em>.mjs`): renderiza o
    script citado, mas a extração crua não via menção nenhuma e
    o real ficava fora do catálogo — mesma régua já fechada
    para flag e nome na tabela de parâmetros, então a extração
    roda também sobre o inline renderizado
    (`_inline_renderizado`), sem inventar a partir de código,
    destino ou sufixo/pasta, onde o marcador é literal.
    Extensão irmã idem: a menção era só-`.mjs`, então citar
    `test-novo.js`/`smoke-novo.cjs` no catálogo não catalogava
    o script que o inventário (régua `ehScriptNode`) já exige —
    mesma régua de extensão nas duas pontas. `.js`/`.cjs` pelado
    só conta com prefixo de entrypoint governado (`test-` do
    agregador, `smoke-` do manifesto) ou prefixo de pasta
    declarado: módulo de `src/` e nome da biblioteca citados na
    prosa (`traffic.js`, `Three.js`) não são script da pasta e
    não viram fantasma; script `.js` fora dessas formas citado
    pelado reprova como fora do catálogo até ganhar o prefixo
    `scripts/` — falha nomeada, não escape silencioso.
    """
    bruto = _sem_definicoes_referencia(_sem_comentarios_html(texto))
    texto = _sem_formatacao_invisivel(_entidades_mencao_script(bruto))
    prefixo = (r"(?:prototypes[/\\]threejs-water-lab[/\\]scripts[/\\]"
               r"|(?:\.[/\\])?scripts[/\\]|\.[/\\])")
    padrao = (
        rf"(?<![\w./\\\ue000-])(?:{prefixo}([\w][\w.-]*\.(?:mjs|cjs|js))"
        rf"|([\w][\w.-]*\.mjs)"
        rf"|((?:test|smoke)-[\w][\w.-]*\.(?:cjs|js)))"
        rf"(?![\w-])(?!\.[A-Za-z0-9])(?![/\\][\w.-])")

    def extrair(trecho):
        return {next(g for g in m.groups() if g is not None)
                for m in re.finditer(padrao, trecho, re.I)}

    mencionados = extrair(texto)
    # Extração direta sobre o renderizado, sem reprocessar:
    # pontuação escapada ali é literal de código/escape
    # (`` `test-&#110;ovo.mjs` ``, `test-\&#110;ovo.mjs`) e
    # vira sentinela que quebra o token — redecodificar a
    # entidade inventaria a menção que o leitor não vê.
    # Entidade genuína da prosa segue decodificando, p/
    # nome partido e entidade no mesmo nome contarem.
    # Entidade escapada na prosa (`test-\&#110;ovo.mjs`) lê a
    # entidade literal: protege antes de renderizar, senão o
    # renderizado a devolve como entidade genuína.
    bruto = re.sub(
        r"(?<!\\)\\&(?:#\d+|#[xX][0-9A-Fa-f]+"
        r"|[A-Za-z][A-Za-z0-9]{1,31});", "\ue000", bruto)
    # Linha de código (cerca/indentado) é literal visível: a
    # passagem renderizada só soma nome partido da prosa, então
    # ela sai — entidade/marcador ali não inventa menção (nome
    # pelado em código já contou na passagem crua).
    apagadas = _sem_codigo_markdown(bruto, inline=False).split("\n")
    bruto = "\n".join(
        "" if linha.strip() and (not apagada.strip()
                                 or re.match(r"(?: {4}|\t)", linha))
        else linha
        for linha, apagada in zip(bruto.split("\n"), apagadas))
    renderizado = re.sub(r"\\.", "\ue000",
                         _inline_renderizado(bruto))
    renderizado = _sem_formatacao_invisivel(
        _decodificar_entidades(
            renderizado,
            apenas=lambda c: c.isalnum() or c in "._-/\\"
            or unicodedata.category(c) == "Cf"))
    mencionados.update(extrair(renderizado))
    return mencionados

def contagem_scripts_declarada(texto):
    """Contagem declarada no catálogo de scripts, sem verdade dupla.

    A leitura era `re.search` da primeira ocorrência: duplicar a
    declaração com número contraditório (`**200 scripts**` no
    cabeçalho e `**999 scripts**` depois) passava verde porque só
    a primeira era conferida contra o disco, e declaração só em
    comentário HTML, cerca de código ou definição de referência
    contava sem renderizar no catálogo — o mesmo escape já
    fechado para menção de script e linha da tabela de
    parâmetros. A contagem é fonte única: exatamente uma
    declaração renderizada; duplicada ou ausente reprova
    nomeada. Formatação que renderiza o mesmo negrito conta
    igual (`__200 scripts .mjs__`, entidade no dígito), e
    formatação invisível no número (`**2\\u200b00 scripts**`)
    renderiza a declaração que se lê. Sem a extensão, com
    `.MJS` em caixa alta, com pontuação dentro do negrito ou
    com só o número em negrito idem — a leitura exigia
    `scripts .mjs` exato dentro do marcador e a segunda
    verdade nessas formas passava verde; formato citado em
    código inline é literal e não inventa duplicada. A
    pontuação não é só `.`/`!`: dois-pontos, vírgula,
    interrogação e fecha-parênteses dentro do negrito
    (`**999 scripts .mjs:**`) renderizam a mesma declaração e
    escapavam, e o número só em negrito sem a extensão
    (`**999** scripts`) idem — a forma inteira sem extensão já
    contava, a partida não. Extensão irmã idem:
    `**999 scripts .js**`/`.cjs` ao lado da certa escapava,
    embora o inventário conte as três extensões.
    """
    visivel = _sem_formatacao_invisivel(_decodificar_entidades(
        _sem_definicoes_referencia(
            _sem_codigo_markdown(texto, inline=False))))
    # Código inline é texto literal: formato citado
    # (`` `**999 scripts .mjs**` ``) não é declaração e não
    # inventa duplicada. Só a extensão da própria declaração
    # mora em crase e fica.
    visivel = re.sub(
        r"(`+)(?:(?!\1|\n\s*\n).)*?\1",
        lambda m: m.group()
        if m.group()[len(m.group(1)):-len(m.group(1))]
        .strip().lower() in (".mjs", ".cjs", ".js")
        else " " * len(m.group()),
        visivel, flags=re.S)
    espaco = r"[^\S\n]+(?:\n[^\S\n]*)?"
    # A mesma declaração renderizada conta igual sem a
    # extensão (`**999 scripts**`), com a extensão em caixa
    # alta (o inventário aceita `.MJS`, mesma régua de
    # `scripts_no_disco`), com pontuação dentro do negrito
    # (`**999 scripts .mjs!**`) ou com só o número em negrito
    # (`**999** scripts .mjs`): a leitura exigia
    # `scripts .mjs` exato dentro do marcador e a segunda
    # verdade contraditória nessas formas passava verde.
    declaradas = [int(a or b) for _, a, _, b in re.findall(
        rf"(\*\*|__)(\d+){espaco}(?i:scripts)"
        rf"(?:{espaco}`?(?i:\.(?:mjs|cjs|js))`?)?[.!?,:;)…]?\1"
        rf"|(\*\*|__)(\d+)\3{espaco}(?i:scripts)"
        rf"(?:{espaco}`?(?i:\.(?:mjs|cjs|js))`?)?",
        visivel)]
    if len(declaradas) != 1:
        return None, [
            "contagem de scripts do catálogo: esperado exatamente "
            f"uma declaração renderizada, achei {declaradas}"]
    return declaradas[0], []

_PADRAO_ITEM_CATALOGO = (
    r"\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+"
    r"(?:\[[ xX]\]\s+)?(?:\*\*|__|\*|_)?\[?"
    r"(?:<code>)?`{0,2}"
    r"(?:(?:prototypes[/\\]threejs-water-lab[/\\]scripts"
    r"|scripts|\.)[/\\])?"
    r"([\w][\w.-]*\.(?:mjs|cjs|js))(?![\w.-])")

def erros_catalogo_categorias(texto):
    """Categorias do catálogo conferem com os itens e a introdução.

    A contagem total e o conjunto de mencionados já conferiam
    contra o disco, mas a verdade por categoria não: cabeçalho
    `### Testes (999)` com 2 itens, parentético da introdução
    `(999 testes; 888 outros)` e o mesmo script listado duas
    vezes passavam verdes (sonda 18/12) — e a divergência já
    aconteceu no repo real, com a introdução declarando 6
    gates/núcleos para 7 listados na seção. Categoria é fonte
    única igual ao total: contagem do cabeçalho == itens
    listados, script em uma categoria só e parentético da
    introdução == contagens das seções, na ordem. Comentário
    HTML e cerca de código não renderizam e não contam item
    nem categoria, mesma régua da menção. Elo seguinte da
    mesma régua: script citado só na prosa, fora de qualquer
    categoria, passava verde — total declarado e mencionados
    conferiam contra o disco, mas a soma das categorias era
    menor que o total e ninguém comparava as duas verdades;
    e parentético da introdução duplicado com números
    contraditórios passava porque só o primeiro era lido,
    igual à contagem total antes do fecho dela. Soma dos
    itens únicos das categorias == total declarado e
    exatamente um parentético renderizado. Elo seguinte: a
    duplicidade só era vista na forma canônica do item
    (``- `x.mjs` ``) — o mesmo script listado de novo com
    outro marcador (`*`/`+`/ordenado), indentado, sem crase,
    com crase dupla/negrito/link, com prefixo `scripts/`,
    antes da primeira categoria ou numa segunda seção
    `## Catálogo por categoria` renderizava listado duas
    vezes e passava verde. Item de lista cujo primeiro token
    é o script conta igual em qualquer dessas formas, item
    fora de categoria reprova nomeado e a seção é única
    (fechamento ATX `## ... ##` é o mesmo título). Elo
    seguinte: o nome do item partido pela formatação da prosa
    (`test-**a**.mjs`, ``test-`a`.mjs``, `test-<em>a</em>.mjs`,
    entidade `test-&#97;.mjs`, formatação invisível no nome)
    renderiza o script listado de novo, mas a extração crua
    não via item nenhum — duplicidade invisível com cabeçalho,
    soma e introdução conferindo, embora `scripts_mencionados`
    já lesse o nome renderizado. Item que a forma crua não
    casa passa pela mesma régua renderizada da menção
    (`_inline_renderizado` + entidade fora de código);
    entidade em código ou escapada é literal e não inventa
    item, nem sufixo `.bak` vira o script.
    """
    linhas = _sem_codigo_markdown(texto, inline=False).splitlines()
    inicios = [i for i, linha in enumerate(linhas)
               if re.match(r"##\s+Catálogo por categoria"
                           r"(?:\s+#+)?\s*$", linha)]
    if not inicios:
        return ["catálogo de scripts: seção "
                "'## Catálogo por categoria' ausente"]
    inicio = inicios[0]
    categorias = []
    soltos = []
    atual = None
    for linha in linhas[inicio + 1:]:
        if re.match(r"##\s", linha):
            break
        m = re.match(r"###\s+(.+?)\s*$", linha)
        if m:
            titulo = re.sub(r"\s+#+$", "", m.group(1))
            mc = re.search(r"\((\d+)\)\s*$", titulo)
            atual = [titulo, int(mc.group(1)) if mc else None, []]
            categorias.append(atual)
            continue
        mi = re.match(_PADRAO_ITEM_CATALOGO, linha, re.I)
        if not mi:
            # Nome partido pela formatação da prosa (ver
            # docstring): mesma régua renderizada de
            # `scripts_mencionados`, com a entidade escapada
            # protegida antes — ela lê literal, não o script.
            protegida = re.sub(
                r"(?<!\\)\\&(?:#\d+|#[xX][0-9A-Fa-f]+"
                r"|[A-Za-z][A-Za-z0-9]{1,31});", "\ue000", linha)
            renderizada = re.sub(
                r"\\(.)", r"\1",
                _sem_formatacao_invisivel(_decodificar_entidades(
                    _inline_renderizado(protegida),
                    apenas=lambda c: c.isalnum() or c in "._-/\\"
                    or unicodedata.category(c) == "Cf")))
            mi = re.match(_PADRAO_ITEM_CATALOGO, renderizada, re.I)
        if mi:
            if atual is None:
                soltos.append(mi.group(1))
            else:
                atual[2].append(mi.group(1))
    erros = []
    if len(inicios) != 1:
        erros.append("catálogo de scripts: esperado exatamente uma "
                     "seção '## Catálogo por categoria', "
                     f"achei {len(inicios)}")
    if not categorias:
        erros.append("catálogo de scripts: nenhuma categoria "
                     "'### ... (N)' na seção do catálogo")
    vistos = {}
    for titulo, declarado, itens in categorias:
        if declarado is None:
            erros.append(
                f"categoria do catálogo sem contagem '(N)': {titulo}")
        elif declarado != len(itens):
            erros.append(
                f"categoria do catálogo '{titulo}': "
                f"declarada={declarado} itens={len(itens)}")
        for item in itens:
            if item in vistos:
                erros.append(
                    f"script listado duas vezes no catálogo: {item} "
                    f"({vistos[item]} e {titulo})")
            else:
                vistos[item] = titulo
    for item in soltos:
        erros.append(
            f"item do catálogo fora de categoria: {item}")
        if item in vistos:
            erros.append(
                f"script listado duas vezes no catálogo: {item} "
                f"(fora de categoria e {vistos[item]})")
    total, _erros_total = contagem_scripts_declarada(texto)
    if total is not None and categorias and len(vistos) != total:
        erros.append(
            "soma das categorias do catálogo diverge do total "
            f"declarado: categorias={len(vistos)} total={total}")
    intro = "\n".join(linhas[:inicio])
    parenteticos = re.findall(
        r"\(\d+\s+[^();]+(?:;\s*\d+\s+[^();]+)+\)", intro)
    if len(parenteticos) != 1:
        erros.append("catálogo de scripts: esperado exatamente um "
                     "parentético de categorias da introdução, "
                     f"achei {len(parenteticos)}")
    else:
        numeros = [int(n) for n in re.findall(
            r"(?:^|;)\s*(\d+)\s", parenteticos[0][1:-1])]
        declaradas = [d for _, d, _ in categorias]
        if numeros != declaradas:
            erros.append(
                "categorias da introdução divergem das seções: "
                f"introdução={numeros} seções={declaradas}")
    return erros

def flags_fantasma(documentadas, codigo):
    """Documentadas que o código não lê e ninguém declarou inexistentes."""
    return documentadas - codigo - FLAGS_DECLARADAS_INEXISTENTES

def _normalizar_prosa_frase(texto):
    """Prosa Markdown no texto que ela renderiza, p/ frase proibida."""
    # <br>/<hr> é quebra renderizada, não cola as metades
    # (mesma régua de _inline_renderizado/_nome_primeira_celula):
    # `Modelagem atual:<br>B40` lê a frase morta em duas linhas e
    # escapava porque a remoção genérica de tag juntava `atual:B40`.
    # Escapado (`\<br>`) é texto literal e não vira quebra.
    texto = re.sub(r"(?<!\\)<(?i:br|hr)\b[^>]*>", " ", texto)
    texto = re.sub(r"<[^>]+>", "", texto)
    texto = _decodificar_entidades(texto)
    texto = re.sub(r"\]\([^)]*\)", "]", texto)
    texto = re.sub(r"(?<!\\)[*_~`\[\]]", "", texto)
    return re.sub(
        r"\\([!\"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~])", r"\1", texto)

def frases_proibidas(texto):
    """Frases proibidas presentes no texto renderizado do documento.

    A conferência era substring no Markdown cru: a mesma frase
    renderizada com formatação (`Modelagem atual: **B40**`),
    entidade (`Modelagem atual&#58; B40`), escape (`\\:`), quebra
    de linha macia ou espaço duplo (`git apply  docs/patches`)
    passava verde, embora o leitor veja exatamente a frase morta
    como estado atual — o mesmo escape já fechado para revisão,
    flag e linha da tabela de parâmetros. No sentido inverso,
    frase só em comentário HTML ou definição de referência não
    renderiza e reprovava doc são. Quem conta é o renderizado:
    prosa normalizada (entidade/escape/formatação/tag/link viram
    o texto), código cercado/inline literal (comando em cerca é
    instrução visível e conta; entidade dentro dele é texto
    literal e não inventa frase), quebra macia vira espaço e
    parágrafo novo não cola duas metades. `<br>`/`<hr>` sem
    espaço ao redor idem (`Modelagem atual:<br>B40` escapava:
    a remoção de tag colava as metades); escapado é literal.
    Formatação invisível dentro da frase
    (`Modelagem atual: B\\u200b40`) não aparece para o leitor e
    não esconde a frase morta. Comentário HTML inline idem:
    `B<!--x-->40` lê B40 e a remoção com espaços quebrava a
    frase; comentário em linha própria segue separando.
    """
    texto = _sem_definicoes_referencia(
        _sem_comentarios_html(texto, colar=True))
    linhas = []
    cerca = None
    for linha in texto.split("\n"):
        m = re.match(r"\s{0,3}(`{3,}|~{3,})", linha)
        if cerca is not None:
            if m and m.group(1)[0] == cerca[0] \
                    and len(m.group(1)) >= len(cerca):
                cerca = None
                linhas.append(("branco", ""))
            else:
                linhas.append(("codigo", linha))
            continue
        if m:
            cerca = m.group(1)
            linhas.append(("branco", ""))
            continue
        if not linha.strip():
            linhas.append(("branco", ""))
            continue
        linha = re.sub(r"^\s{0,3}(?:>\s?)+", "", linha)
        partes, pos = [], 0
        for cm in re.finditer(r"(`+)(.+?)\1", linha):
            partes.append(_normalizar_prosa_frase(linha[pos:cm.start()]))
            partes.append(cm.group(2))
            pos = cm.end()
        partes.append(_normalizar_prosa_frase(linha[pos:]))
        linhas.append(("prosa", "".join(partes)))
    visivel = ""
    anterior = None
    for tipo, linha in linhas:
        if tipo == "branco":
            visivel += "\n\n"
        elif tipo == "codigo":
            visivel += f"\n{linha}\n"
        else:
            visivel += (" " if anterior == "prosa" else "\n") + linha
        anterior = tipo
    visivel = re.sub(r"[^\S\n]+", " ",
                     _sem_formatacao_invisivel(visivel))
    return [frase for frase in PROIBIDAS if frase in visivel]

def _entidades_fora_de_codigo(texto):
    """Entidades de nome/espaço decodificadas fora de código inline.

    Na prosa da célula, `ru&#97;s` renderiza `ruas` (mesma régua
    de revisão/flag/contagem); dentro de crase é texto literal
    (`ru&#97;s` visível) e não decodifica. Só caractere de nome
    ou espaço: `&#124;` é pipe literal dentro da célula, não
    separador, e decodificá-lo inventaria linha de tabela.
    """
    def decodificar(trecho):
        return _decodificar_entidades(
            trecho,
            apenas=lambda c: c.isalnum() or c in "-_ \t\xa0"
            or unicodedata.category(c) == "Cf"
        ).replace("\xa0", " ")
    partes, pos = [], 0
    for m in re.finditer(r"(`+)(?:(?!\1|\n\s*\n).)*?\1",
                         texto, re.S):
        partes.append(decodificar(texto[pos:m.start()]))
        partes.append(m.group())
        pos = m.end()
    partes.append(decodificar(texto[pos:]))
    return "".join(partes)

def _nome_primeira_celula(bruto):
    """Nome renderizado da primeira célula, ou None se não é um nome.

    Formatação inline partida no meio do nome renderiza o mesmo
    texto (`ru**as**`, ``ru`as` ``, `ru[as](x)`, `ru<em>as</em>`):
    a leitura antiga só aceitava o nome inteiro num único
    invólucro e a linha duplicada nessas formas passava verde com
    a segunda verdade. Quem conta é o texto que se lê: código
    inline e escape são literais protegidos (`` `ru**as**` `` não
    inventa `ruas`), link/tag/marcador pareado somem, marcador
    sem par é texto literal e não inventa nome, e `<br>` é
    quebra de linha, não cola as metades.
    """
    texto = bruto.strip()
    literais = []

    def guardar(conteudo):
        literais.append(conteudo)
        return f"\ue000{len(literais) - 1}\ue001"

    def guardar_codigo(m):
        conteudo = m.group(2)
        if conteudo[:1] == " " and conteudo[-1:] == " " \
                and conteudo.strip():
            conteudo = conteudo[1:-1]
        return guardar(conteudo)

    texto = re.sub(r"(`+)(.+?)\1", guardar_codigo, texto)
    texto = re.sub(
        r"\\([!\"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~])",
        lambda m: guardar(m.group(1)), texto)
    texto = re.sub(r"\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])?",
                   r"\1", texto)
    texto = re.sub(r"<(?i:br|hr)\b[^>]*>", " ", texto)
    texto = re.sub(r"<[^>]+>", "", texto)
    anterior = None
    while anterior != texto:
        anterior = texto
        texto = re.sub(r"\*\*(.+?)\*\*", r"\1", texto)
        texto = re.sub(r"\*([^*]+?)\*", r"\1", texto)
        texto = re.sub(r"~~(.+?)~~", r"\1", texto)
        texto = re.sub(r"(?<!\w)___([^_]+?)___(?!\w)", r"\1", texto)
        texto = re.sub(r"(?<!\w)__([^_]+?)__(?!\w)", r"\1", texto)
        texto = re.sub(r"(?<!\w)_([^_]+?)_(?!\w)", r"\1", texto)
    texto = re.sub(r"\ue000(\d+)\ue001",
                   lambda m: literais[int(m.group(1))], texto)
    texto = texto.strip()
    return texto if re.fullmatch(r"[\w-]+", texto) else None

def parametros_tabela_readme(texto):
    """Parâmetros da tabela marcada do README, sem verdade duplicada.

    A leitura era `set(re.findall(...))` sobre o primeiro bloco
    marcado: duplicar a linha de um parâmetro com padrão
    contraditório (`ruas` desligado numa linha, ligado na outra)
    passava verde — o conjunto escondia a segunda verdade — e um
    segundo bloco `params:inicio/fim` inteiro nem era enxergado.
    A tabela marcada é a fonte única: exatamente um bloco, uma
    linha por parâmetro; duplicada ou bloco extra reprova nomeado.
    Linha de tabela é a que o Markdown renderiza: espaçamento ao
    redor dos pipes (`|  `ruas` |`, `|`ruas`|`, tab) e indentação
    de até 3 espaços são a mesma linha — a leitura exigia o
    espaçamento exato e a duplicada com outro espaçamento voltava
    a passar verde com a segunda verdade. Pipe inicial também é
    opcional no GFM (`` `ruas` | ligado |`` é linha da tabela) e
    linha em blockquote/item de lista renderiza igual
    (`> | `ruas` |`, `- | `ruas` |`): as três formas escapavam
    da leitura, que exigia o `|` colado no início da linha.
    Indentação de 4+ espaços é bloco de código, não linha, e
    segue fora. Linha dentro de comentário HTML multilinha ou de
    cerca de código dentro do bloco também não renderiza como
    tabela: contava como parâmetro documentado sem aparecer no
    README — o conteúdo do bloco passa pela régua única de
    código/comentário (inline preservado, é onde mora o nome).
    A primeira célula também renderiza o mesmo nome sem crase ou
    com outra formatação inline (`| ruas |`, `| **ruas** |`,
    `| <code>ruas</code> |`, ``| ``ruas`` |``, `| [ruas](x) |`):
    a leitura só aceitava crase simples colada e a duplicada
    nessas formas passava verde com a segunda verdade. Entidade
    HTML na primeira célula idem: `| ru&#97;s |` renderiza
    `ruas` e escapava da leitura, que só via o nome cru —
    decodifica fora de código inline (dentro de crase a
    entidade é literal). Formatação invisível na primeira
    célula (``ru\\u200bas``, entidade fora de crase idem)
    renderiza o mesmo nome e a duplicada escapava igual.
    Formatação partida no meio do nome idem (`| ru**as** |`,
    ``| ru`as` |``, `| ru[as](x) |`): a leitura só aceitava o
    nome inteiro num único invólucro — quem conta é o texto
    renderizado da célula (`_nome_primeira_celula`), com código
    inline literal sem inventar nome. Tabela HTML dentro do
    bloco renderiza igual (`<table><tr><td>ruas</td>...`): só a
    linha Markdown era lida, então a duplicada contraditória e
    até parâmetro fantasma em `<td>` passavam verdes fora da
    fonte única. A primeira célula de cada `<tr>` entra na
    mesma régua, inclusive com fechamento de célula/linha
    omitido, que o navegador completa; exemplo em código ou
    comentário segue fora pela régua acima. Cabeçalho
    (`Parâmetro`) e separador (`---`) não são parâmetro.
    """
    inicios = texto.count("<!-- params:inicio -->")
    fins = texto.count("<!-- params:fim -->")
    blocos = re.findall(
        r"<!-- params:inicio -->(.*?)<!-- params:fim -->", texto, re.S)
    erros = []
    if inicios != 1 or fins != 1 or len(blocos) != 1:
        erros.append(
            "tabela de parâmetros do README: esperado exatamente um "
            f"bloco params:inicio/fim, achei {inicios} início(s) e "
            f"{fins} fim(ns)")
    linhas = []

    def registrar(bruto):
        nome_linha = _nome_primeira_celula(bruto)
        # Cabeçalho e separador da tabela não são parâmetro;
        # nome só de hífens também não.
        if nome_linha \
                and nome_linha.lower() not in ("parâmetro", "parametro",
                                               "parameter") \
                and re.search(r"[\w]", nome_linha.replace("-", "")):
            linhas.append(nome_linha)

    for bloco in blocos:
        renderizado = _sem_formatacao_invisivel(
            _entidades_fora_de_codigo(
                _sem_codigo_markdown(bloco, inline=False)))
        for grupos in re.findall(
                r"^[ ]{0,3}(?:>[ \t]?)*"
                r"(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?"
                r"(?:\|([^|\n]*?)(?:\||\r?$)|([^|\n]*?)\|)",
                renderizado, re.M):
            registrar(next((g for g in grupos if g), ""))
        # Tabela HTML é a mesma tabela renderizada. Só célula
        # dentro de <table> conta (tr/td solto o navegador
        # descarta; td direto na tabela ganha linha implícita),
        # exemplo em código inline/escape é literal e conteúdo
        # de template/script/style/textarea/title não renderiza
        # como tabela. Fechamento omitido de célula/linha é
        # completado pelo navegador na próxima célula/linha ou
        # no fecho da tabela, inclusive aninhada.
        codigo_inline = [
            (m.start(), m.end()) for m in re.finditer(
                r"(`+)(?:(?!\1|\n\s*\n).)*?\1", renderizado, re.S)]
        atributo = r"""(?:[^>"']|"[^"]*"|'[^']*')*"""
        profundidade_tabela = 0
        indice_codigo = 0
        ignorados = []
        trechos_ignorados = []
        linhas_html = {}
        celulas_html = {}

        def fechar_celula_html(profundidade, fim):
            celula_html = celulas_html.pop(profundidade, None)
            if celula_html is None:
                return
            if celula_html["primeira"] \
                    and not celula_html["aninhada"]:
                conteudo = renderizado[celula_html["inicio"]:fim]
                for inicio, fim_ignorado in reversed(
                        trechos_ignorados):
                    if fim_ignorado <= celula_html["inicio"] \
                            or inicio >= fim:
                        continue
                    conteudo = (
                        conteudo[:max(
                            0, inicio - celula_html["inicio"])]
                        + conteudo[max(
                            0, fim_ignorado
                            - celula_html["inicio"]):])
                registrar(conteudo)
            if profundidade in linhas_html:
                linhas_html[profundidade][
                    "primeira_concluida"] = True

        def fechar_linha_html(profundidade, fim):
            fechar_celula_html(profundidade, fim)
            linhas_html.pop(profundidade, None)

        for tag in re.finditer(
                rf"<(/?)(table|tr|t[dh]|template|script|style"
                rf"|textarea|title)\b{atributo}>",
                renderizado, re.I):
            nome_tag = tag.group(2).lower()
            fechando = bool(tag.group(1))
            barras = 0
            while tag.start() > barras \
                    and renderizado[tag.start() - barras - 1] == "\\":
                barras += 1
            while indice_codigo < len(codigo_inline) \
                    and codigo_inline[indice_codigo][1] <= tag.start():
                indice_codigo += 1
            if barras % 2 or (
                    indice_codigo < len(codigo_inline)
                    and codigo_inline[indice_codigo][0]
                    <= tag.start()):
                continue
            if ignorados:
                if nome_tag == ignorados[-1][0]:
                    if fechando:
                        trechos_ignorados.append(
                            (ignorados.pop()[1], tag.end()))
                    elif nome_tag == "template":
                        ignorados.append((nome_tag, tag.start()))
                continue
            if nome_tag in ("template", "script", "style",
                            "textarea", "title") and not fechando:
                ignorados.append((nome_tag, tag.start()))
            elif nome_tag == "table":
                if fechando:
                    if profundidade_tabela:
                        fechar_linha_html(
                            profundidade_tabela, tag.start())
                        profundidade_tabela -= 1
                else:
                    if profundidade_tabela in celulas_html:
                        celulas_html[profundidade_tabela][
                            "aninhada"] = True
                    profundidade_tabela += 1
            elif nome_tag == "tr" and profundidade_tabela:
                fechar_linha_html(profundidade_tabela, tag.start())
                if not fechando:
                    linhas_html[profundidade_tabela] = {
                        "primeira_concluida": False}
            elif nome_tag in ("td", "th") and profundidade_tabela:
                if fechando:
                    fechar_celula_html(
                        profundidade_tabela, tag.start())
                else:
                    if profundidade_tabela not in linhas_html:
                        linhas_html[profundidade_tabela] = {
                            "primeira_concluida": False}
                    fechar_celula_html(
                        profundidade_tabela, tag.start())
                    celulas_html[profundidade_tabela] = {
                        "inicio": tag.end(),
                        "primeira": not linhas_html[
                            profundidade_tabela][
                                "primeira_concluida"],
                        "aninhada": False}
        trechos_ignorados.extend(
            (inicio, len(renderizado)) for _, inicio in ignorados)
        for profundidade in sorted(linhas_html, reverse=True):
            fechar_linha_html(profundidade, len(renderizado))
    duplicados = sorted({n for n in linhas if linhas.count(n) > 1})
    if duplicados:
        erros.append(
            "tabela de parâmetros do README com linha duplicada: "
            f"{duplicados}")
    return set(linhas), erros

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--root", default=".")
    root = Path(ap.parse_args().root).resolve()
    erros = []
    mds = arquivos_markdown(root)
    # 1. links relativos (arquivo e âncora: fragmento para seção
    # inexistente é link quebrado igual, ver ancoras_markdown;
    # âncora de linha #L10 é da vista blob do GitHub, não seção)
    ancoras_cache = {}
    def _ancora_quebrada(arquivo, fragmento):
        if arquivo not in ancoras_cache:
            ancoras_cache[arquivo] = ancoras_markdown(
                arquivo.read_text(errors="ignore"))
        return fragmento not in ancoras_cache[arquivo]
    for md in mds:
        for alvo in extrair_links(md.read_text(errors="ignore")):
            fragmento = fragmento_link(alvo)
            if fragmento and re.fullmatch(r"L\d+(?:-L\d+)?", fragmento):
                fragmento = None
            destino = destino_link_local(root, md.parent, alvo)
            if destino is None:
                if fragmento and re.match(
                        r"[#?]", _decodificar_entidades(alvo.strip())) \
                        and _ancora_quebrada(md, fragmento):
                    erros.append(
                        f"link quebrado: {md.relative_to(root)} -> {alvo} "
                        f"(âncora '#{fragmento}' inexistente)")
                continue
            if not destino or not destino.exists():
                erros.append(f"link quebrado: {md.relative_to(root)} -> {alvo}")
            elif fragmento and destino.is_file() \
                    and destino.suffix.lower() in EXTENSOES_MARKDOWN \
                    and _ancora_quebrada(destino, fragmento):
                erros.append(
                    f"link quebrado: {md.relative_to(root)} -> {alvo} "
                    f"(âncora '#{fragmento}' inexistente)")
    # 2. parâmetros src == tabela marcada no README do protótipo
    codigo = set()
    for f in arquivos_codigo_parametros(
            root / "prototypes/threejs-water-lab"):
        codigo.update(extrair_parametros(f.read_text(errors="ignore")))
    readme = (root / "prototypes/threejs-water-lab/README.md").read_text()
    tabela, erros_tabela = parametros_tabela_readme(readme)
    erros += erros_tabela
    if codigo != tabela:
        erros.append(f"parâmetros divergem: só no código={sorted(codigo-tabela)} só na tabela={sorted(tabela-codigo)}")
    # 3. scripts: contagem declarada e catálogo == disco
    scripts = scripts_no_disco(
        root / "prototypes/threejs-water-lab/scripts")
    cat = (root / "prototypes/threejs-water-lab/scripts/README.md").read_text()
    declarada, erros_contagem = contagem_scripts_declarada(cat)
    erros += erros_contagem
    if declarada is not None and declarada != len(scripts):
        erros.append(f"contagem de scripts: declarada={declarada} disco={len(scripts)}")
    mencionados = scripts_mencionados(cat)
    if scripts - mencionados: erros.append(f"scripts fora do catálogo: {sorted(scripts-mencionados)}")
    if mencionados - scripts: erros.append(f"scripts fantasmas no catálogo: {sorted(mencionados-scripts)}")
    erros += erros_catalogo_categorias(cat)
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
    # 6. frases proibidas como estado atual (texto renderizado:
    # formatação/entidade/quebra não escondem, comentário não conta)
    for md in mds:
        texto = md.read_text(errors="ignore")
        for frase in frases_proibidas(texto):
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
    print(f"check_docs: OK ({len(mds)} docs Markdown, {len(codigo)} parâmetros, {len(scripts)} scripts)")
    return 0

if __name__ == "__main__":
    sys.exit(main())
