"""Checker documental: parâmetro de URL não pode escapar da tabela.

Regressão de 17/12/2026: `bootTimeoutMs` era lido via
`new URLSearchParams(location.search).get(...)` e o checker só enxergava
`params.get(...)` — parâmetro fora da tabela do README sem reprovar.
"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "docs"))
from check_docs import (  # noqa: E402
    alvos_do_indice, ancoras_markdown, arquivos_codigo_parametros,
    arquivos_markdown, caminho_local_link,
    contagem_scripts_declarada, fragmento_link,
    destino_link_local, erros_catalogo_categorias,
    extrair_flags_documentadas, extrair_links, extrair_parametros,
    extrair_revisoes, flags_fantasma, frases_proibidas,
    parametros_tabela_readme,
    revisoes_conhecidas_catalogo,
    revisoes_fora_do_catalogo,
    scripts_mencionados, scripts_no_disco)


class TestExtrairParametros(unittest.TestCase):
    def test_params_get_e_has(self):
        codigo = "params.get('ruas'); params.has(\"hora\")"
        self.assertEqual(extrair_parametros(codigo), {"ruas", "hora"})

    def test_urlsearchparams_direto(self):
        codigo = "Number(new URLSearchParams(location.search).get('bootTimeoutMs'))"
        self.assertEqual(extrair_parametros(codigo), {"bootTimeoutMs"})

    def test_variavel_local_urlsearchparams(self):
        # Script inline do index.html: var p = new URLSearchParams(...)
        codigo = ("var p=new URLSearchParams(location.search);"
                  "var auto=p.get('menu')!=='1';"
                  "var prazo=Number(p.get('menuWatchdogMs'))")
        self.assertEqual(extrair_parametros(codigo), {"menu", "menuWatchdogMs"})

    def test_construtor_qualificado_parentizado_e_alias(self):
        # Só o nome pelado com `(` casava: parâmetro lido via
        # global qualificado, agrupamento ou alias do construtor
        # ficava fora da tabela sem reprovar. Global sombreado e
        # objeto qualquer não inventam leitura.
        codigo = ("new window.URLSearchParams(s).get('a');"
                   "const p = new self.URLSearchParams(s); p.get('b');"
                   "const q = new globalThis['URLSearchParams'](s);"
                   "q.get('c');"
                   "const r = new window?.URLSearchParams(s); r.get('d');"
                   "const t = new URLSearchParams; t.get('e');"
                   "const u = new (window.URLSearchParams)(s); u.get('f');"
                   "const v = new ((URLSearchParams))(s); v.get('g');"
                   "window.URLSearchParams.prototype.get.call(params, 'h');"
                   "const U = window.URLSearchParams;"
                   "const w = new U(s); w.get('i');"
                   "const V = U; const x = new V(s); x.get('j');"
                   "const {URLSearchParams: W} = globalThis;"
                   "const y = new W(s); y.get('k');"
                   "U.prototype.get.call(params, 'l');"
                   "const busca = z instanceof U ? z : new U(s);"
                   "busca.get('m')")
        self.assertEqual(extrair_parametros(codigo),
                         set("abcdefghijklm"))
        self.assertEqual(extrair_parametros(
            "const p = new outro.URLSearchParams(s); p.get('n')"),
            set())
        self.assertEqual(extrair_parametros(
            "const window = {URLSearchParams: Classe};"
            "const p = new window.URLSearchParams(s); p.get('o')"),
            set())
        self.assertEqual(extrair_parametros(
            "function f(window) {"
            "const p = new window.URLSearchParams(s); p.get('p') }"),
            set())

    def test_variavel_ternario_instanceof(self):
        codigo = ("const busca = entrada instanceof URLSearchParams"
                  " ? entrada : new URLSearchParams(entrada);"
                  "busca.get('sombra')")
        self.assertEqual(extrair_parametros(codigo), {"sombra"})

    def test_optional_chaining(self):
        # clima.js: params?.get?.('clima') escapava do extrator; só não
        # sumia da tabela porque o main.js duplicava a leitura inline.
        codigo = ("params?.get?.('clima'); params?.has('hora');"
                   "new URLSearchParams(s)?.get?.('ibl');"
                   "const busca = new URLSearchParams(s);"
                   "busca?.get?.('sombra')")
        self.assertEqual(extrair_parametros(codigo),
                         {"clima", "hora", "ibl", "sombra"})

    def test_helper_ssot_importado(self):
        # lerParamUrl(params, 'sombra'/'ceuSpike') de clima.js
        # escapava: tabela e flag documentada reprovavam como
        # fantasma. Alias/namespace idem; nome solto, outro
        # módulo e receptor desconhecido não inventam leitura.
        codigo = ("import {lerParamUrl} from './clima.js';"
                   "lerParamUrl(params, 'sombra');"
                   "lerParamUrl(new URLSearchParams(s), 'ceuSpike')")
        self.assertEqual(extrair_parametros(codigo),
                         {"sombra", "ceuSpike"})
        self.assertEqual(extrair_parametros(
            "import {lerParamUrl as lerFlag} from '../clima.js';"
            "lerFlag(params, 'sombra')"), {"sombra"})
        self.assertEqual(extrair_parametros(
            "import * as clima from './clima.js';"
            "clima.lerParamUrl(params, 'ceuSpike')"), {"ceuSpike"})
        self.assertEqual(extrair_parametros(
            "lerParamUrl(params, 'fantasma')"), set())
        self.assertEqual(extrair_parametros(
            "import {lerParamUrl} from './outro.js';"
            "lerParamUrl(params, 'fantasma')"), set())
        self.assertEqual(extrair_parametros(
            "import {lerParamUrl} from './clima.js';"
            "lerParamUrl(outro, 'fantasma')"), set())

    def test_espaco_template_getall_e_searchparams(self):
        # Formas idiomáticas que escapavam: parâmetro novo lido assim
        # ficava fora da tabela do README sem reprovar.
        codigo = ("params.get( 'ruas' ); params.get(`costa`);"
                   "params.getAll('hora');"
                   "new URL(location.href).searchParams.get('water');"
                   "const {searchParams} = new URL(location.href);"
                   "searchParams.has( \"traffic\" )")
        self.assertEqual(extrair_parametros(codigo),
                         {"ruas", "costa", "hora", "water", "traffic"})

    def test_variavel_derivada_sem_nome_magico(self):
        # Sem o nome `params`, toda forma derivada escapava: flag nova
        # lida assim ficava fora da tabela do README sem reprovar.
        codigo = ("const q = params; const r = q; r.get('ruas');"
                   "const {searchParams: busca} = new URL(location.href);"
                   "busca.get('costa');"
                   "const t = cond ? new URLSearchParams(s)"
                   " : new URLSearchParams(); t.get('water');"
                   "const u = entrada || new URLSearchParams(s);"
                   "u.get('traffic');"
                   "params['get']('vehicle'); params.get ('camera');"
                   "(new URLSearchParams(s)).get('ceu')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle",
             "camera", "ceu"})

    def test_alias_em_ramo_e_atribuicao_logica(self):
        # Receptor como valor de ramo ternário/lógico e atribuição
        # lógica escapavam: flag lida pelo alias condicional ficava
        # fora da tabela do README sem reprovar. Valor derivado,
        # condição do ternário, propriedade de objeto e retorno de
        # chamada continuam sem virar receptor.
        codigo = ("const a = cond ? params : outro; a.get('ruas');"
                   "const b = cond ? outro : params; b.get('costa');"
                   "const c = outro || params; c.get('water');"
                   "const d = cond && params; d.get('traffic');"
                   "let e; e ??= params; e.get('vehicle');"
                   "let f; f ||= new URLSearchParams(s); f.get('camera');"
                   "const v = cond ? params.get('ceu') : null;"
                   "v.get('fantasma');"
                   "const eh = params ? x : y; eh.get('fantasma2');"
                   "const obj = {busca: params}; obj.get('fantasma3');"
                   "const g = foo(cond ? params : outro);"
                   "g.get('fantasma4')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle",
             "camera", "ceu"})

    def test_receptor_parentizado(self):
        # Receptor entre parênteses, sem atribuição, escapava: o `)`
        # entre receptor e método escondia a leitura e a flag nova
        # ficava fora da tabela do README sem reprovar. Retorno de
        # chamada, condição do ternário e valor já derivado continuam
        # sem virar receptor.
        codigo = ("(params).get('ruas'); ((params)).get('costa');"
                   "(cond ? params : outro).get('water');"
                   "(cond ? outro : params)?.get('traffic');"
                   "(params ?? outro).get('vehicle');"
                   "const q = params; (q).get('camera');"
                   "foo(params).get('fantasma');"
                   "(params ? a : b).get('fantasma2');"
                   "(cond ? params.get('ceu') : outro)"
                   ".get('fantasma3');"
                   "({busca: params}).get('fantasma4')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle",
             "camera", "ceu"})

    def test_nome_constante_concatenado_e_com_escape(self):
        # Nome montado de constante/concatenação/template/escape
        # escapava: só literal cru casava o argumento e a flag nova
        # ficava fora da tabela do README sem reprovar. Dinâmico,
        # `let`, constante ambígua e constante em comentário
        # continuam fora — não inventam parâmetro.
        codigo = ("const NOME = 'ruas'; params.get(NOME);"
                   "params.get('cos' + 'ta');"
                   r"params.get('wate\u0072');"
                   r"params.has('\x63amera');"
                   "const SUFIXO = 'ffic';"
                   "params.get(`tra${SUFIXO}`);"
                   "const A = 'veh'; const B = A + 'icle';"
                   "params.get(B);"
                   "new URLSearchParams(s).get('ce' + 'u');"
                   "(params).get('ho' + 'ra');"
                   "params.get(dinamico); params.get(obj.nome);"
                   "params.get(montar());"
                   "let mutavel = 'fantasma'; params.get(mutavel);"
                   "const AMBIGUA = 'fantasma2';"
                   "const AMBIGUA = 'fantasma3'; params.get(AMBIGUA);"
                   "// const COMENTADA = 'fantasma4'\n"
                   "params.get(COMENTADA)")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "camera", "traffic",
             "vehicle", "ceu", "hora"})

    def test_metodo_descolado_bind_call_apply(self):
        # Método descolado do receptor escapava: sem
        # `receptor.metodo(` para casar, flag nova lida assim ficava
        # fora da tabela do README sem reprovar. `this` desconhecido,
        # função reatribuída e forma em comentário/string continuam
        # fora — não inventam parâmetro.
        codigo = ("const g = params.get.bind(params); g('ruas');"
                   "const h = g; h('costa');"
                   "params.get.call(params, 'water');"
                   "params.has.apply(params, ['traffic']);"
                   "URLSearchParams.prototype.get.call(params, 'vehicle');"
                   "const p = URLSearchParams.prototype.has.bind(params);"
                   "p('npc');"
                   "params.get.bind(params)('audio');"
                   "const NOME = 'hora';"
                   "params.get.call(params, NOME);"
                   "const x = params.get.bind(outro); x('fantasma');"
                   "params.get.call(outro, 'fantasma2');"
                   "params.get.apply(outro, ['fantasma3']);"
                   "let r = params.get.bind(params); r = outra;"
                   "r('fantasma4');"
                   "// params.get.call(params, 'fantasma5')\n"
                   "const s = \"params.get.call(params, 'fantasma6')\";")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle", "npc",
             "audio", "hora"})

    def test_metodo_descolado_com_optional_chaining(self):
        # `?.` em qualquer elo do método descolado escapava: o acesso
        # só aceitava ponto comum, embora a leitura direta já
        # aceitasse optional chaining. `this` desconhecido continua
        # fora — não inventa parâmetro.
        codigo = ("params?.get.call(params, 'ruas');"
                   "params.get?.call(params, 'costa');"
                   "params.get.call?.(params, 'water');"
                   "params.has?.apply(params, ['traffic']);"
                   "params.get.apply?.(params, ['vehicle']);"
                   "params.get?.bind(params)('audio');"
                   "params.get.bind?.(params)('ceu');"
                   "const g = params.get?.bind(params); g('hora');"
                   "const h = params?.get.bind?.(params); h('npc');"
                   "URLSearchParams.prototype.get?.call(params, 'camera');"
                   "params['get']?.call(params, 'clima');"
                   "params.get?.call(outro, 'fantasma');"
                   "const x = params.get?.bind(outro); x('fantasma2')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle", "audio",
             "ceu", "hora", "npc", "camera", "clima"})

    def test_bind_com_argumento_prefixado(self):
        # `bind(params, 'x')` pré-fixa o nome lido: sem argumento na
        # invocação a flag escapava da tabela, e com argumento o
        # extrator inventava o nome ignorado pelo `get`. Preset
        # dinâmico também manda; vírgula final não pré-fixa nada e
        # função guardada nunca invocada não lê parâmetro.
        codigo = ("params.get.bind(params, 'ruas')();"
                   "const g = params.get.bind(params, 'costa');"
                   "g('fantasma');"
                   "const h = g; h();"
                   "const NOME = 'water';"
                   "const i = params.has.bind(params, NOME); i();"
                   "const j = params.get.bind(params, dinamico);"
                   "j('fantasma2');"
                   "params.get.bind(params, outro)('fantasma3');"
                   "const k = params.get.bind(params,); k('traffic');"
                   "const nunca = params.get.bind(params, 'fantasma4')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic"})

    def test_funcao_ligada_invocada_via_call_apply(self):
        # Função já ligada invocada via call/apply escapava: a
        # invocação não é `g('x')`, mas o `this` do bind manda e o
        # nome lido é o mesmo (preset idem, argumento ignorado).
        # `this` desconhecido no bind, reatribuída, nunca invocada
        # e retorno de chamada continuam fora — não inventam.
        codigo = ("const g = params.get.bind(params);"
                   "g.call(null, 'ruas');"
                   "const h = g; h.apply(null, ['costa']);"
                   "params.get.bind(params).call(null, 'water');"
                   "params.has.bind(params).apply(null, ['traffic']);"
                   "const i = params.get.bind(params, 'vehicle');"
                   "i.call(null, 'fantasma');"
                   "params.get.bind(params, 'npc')"
                   ".apply(null, ['fantasma2']);"
                   "const j = params.get;"
                   "j.bind(params).call(null, 'audio');"
                   "const k = params.get.bind(params);"
                   "k?.call?.(null, 'ceu');"
                   "const l = params.get.bind(params);"
                   "l?.apply(null, ['hora']);"
                   "(params.get.bind(params)).call(null, 'clima');"
                   "const m = params.get.bind(params);"
                   "m.call(null, ...['ibl']);"
                   "const n = params.get.bind(params);"
                   "n.apply(null, [...['sombra']]);"
                   "const x = params.get.bind(outro);"
                   "x.call(null, 'fantasma3');"
                   "let r = params.get.bind(params); r = outra;"
                   "r.call(null, 'fantasma4');"
                   "const nunca = params.get.bind(params, 'fantasma5');"
                   "const o = params.get.bind(params);"
                   "foo(o).call(null, 'fantasma6')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle", "npc",
             "audio", "ceu", "hora", "clima", "ibl", "sombra"})

    def test_reflect_apply_conta(self):
        # `Reflect.apply(alvo, this, ['x'])` escapava: alvo e `this`
        # vêm como argumentos, não como receptor da chamada. Método
        # descolado/guardado, protótipo e função ligada (preset
        # manda) leem igual; alvo/`this` desconhecido, sem lista de
        # argumentos e lista dinâmica continuam fora.
        codigo = ("Reflect.apply(params.get, params, ['ruas']);"
                   "Reflect.apply(URLSearchParams.prototype.has,"
                   " params, ['costa']);"
                   "const g = params.get;"
                   "Reflect.apply(g, params, ['water']);"
                   "const h = params.get.bind(params);"
                   "Reflect.apply(h, null, ['traffic']);"
                   "const i = params.get.bind(params, 'vehicle');"
                   "Reflect.apply(i, null, ['fantasma']);"
                   "Reflect.apply(params.get.bind(params),"
                   " null, ['camera']);"
                   "Reflect.apply(params.has.bind(params, 'npc'),"
                   " null, []);"
                   "const j = params.get;"
                   "Reflect.apply(j.bind(params), null, ['audio']);"
                   "Reflect?.apply?.(params.get, params, ['ceu']);"
                   "Reflect['apply'](params.get, params, ['hora']);"
                   "Reflect.apply(outro.get, params, ['fantasma2']);"
                   "Reflect.apply(params.get, outro, ['fantasma3']);"
                   "Reflect.apply(params.get, params);"
                   "Reflect.apply(params.get, params, args);"
                   "const k = params.get.bind(outro);"
                   "Reflect.apply(k, null, ['fantasma4'])")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle",
             "camera", "npc", "audio", "ceu", "hora"})

    def test_reflect_get_conta(self):
        # Método obtido por `Reflect.get(params, 'get')` escapava:
        # é o mesmo método descolado de `params.get`, e só lê com
        # o `this` conhecido de volta no call/apply/bind ou no
        # `Reflect.apply`. Receptor desconhecido, método fora de
        # get/has/getAll, `this` desconhecido e invocação direta
        # (sem `this`, lança) continuam fora.
        codigo = ("Reflect.get(params, 'get').call(params, 'ruas');"
                   "Reflect.get(URLSearchParams.prototype, 'has')"
                   ".call(params, 'costa');"
                   "const g = Reflect.get(params, 'get');"
                   "g.call(params, 'water');"
                   "const h = Reflect.get(params, 'get')"
                   ".bind(params); h('traffic');"
                   "Reflect.apply(Reflect.get(params, 'get'),"
                   " params, ['vehicle']);"
                   "Reflect.get(params, 'get')"
                   ".bind(params, 'npc')();"
                   "caixa.g = Reflect.get(params, 'get');"
                   "caixa.g.call(params, 'audio');"
                   "const caixa2 = {g: Reflect.get(params, 'get')"
                   ".bind(params)}; caixa2.g('ceu');"
                   "Reflect?.get?.(params, 'get')"
                   "?.call(params, 'hora');"
                   "Reflect['get'](params, 'get')"
                   ".apply(params, ['clima']);"
                   "Reflect.get(outro, 'get')"
                   ".call(params, 'fantasma');"
                   "Reflect.get(params, 'set')"
                   ".call(params, 'fantasma2');"
                   "Reflect.get(params, 'get')"
                   ".call(outro, 'fantasma3');"
                   "const i = Reflect.get(params, 'get');"
                   "i('fantasma4');"
                   "Reflect.get(params, 'get')('fantasma5');"
                   "caixa.h = Reflect.get(params, 'get');"
                   "caixa.h('fantasma6')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle",
             "npc", "audio", "ceu", "hora", "clima"})

    def test_metodo_guardado_sem_bind(self):
        # Método guardado sem bind (`const g = params.get`,
        # desestruturado idem) escapava quando o `this` só voltava
        # no call/apply/bind: flag nova lida assim ficava fora da
        # tabela do README sem reprovar. Invocado direto (sem
        # `this`, nem lê), `this` desconhecido, reatribuído e valor
        # já derivado continuam fora — não inventam parâmetro.
        codigo = ("const g = params.get; g.call(params, 'ruas');"
                   "const h = params.has; h.apply(params, ['costa']);"
                   "const i = params.get; i.bind(params)('water');"
                   "const j = params.get;"
                   "j.bind(params, 'traffic')('fantasma');"
                   "const k = params.get; const l = k.bind(params);"
                   "l('vehicle');"
                   "const m = params.get;"
                   "const n = m.bind(params, 'camera'); n('fantasma2');"
                   "const {get} = params; get.call(params, 'ceu');"
                   "const {has: o} = params; const p = o.bind(params);"
                   "p('hora');"
                   "const q = URLSearchParams.prototype.get;"
                   "q.call(params, 'npc');"
                   "const r = params.get; const s = r;"
                   "s.call(params, 'audio');"
                   "const t = params?.get; t?.call?.(params, 'clima');"
                   "const u = params['get']; u.call(params, 'ibl');"
                   "const caixa = {busca: params};"
                   "const v = caixa.busca.get;"
                   "v.call(caixa.busca, 'sombra');"
                   "const w = params.get; w('fantasma3');"
                   "const x = params.get; x.call(outro, 'fantasma4');"
                   "const y = params.get; const z = y.bind(outro);"
                   "z('fantasma5');"
                   "let aa = params.get; aa = outra;"
                   "aa.call(params, 'fantasma6');"
                   "const ab = params.get('vida');"
                   "ab.call(params, 'fantasma7')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle",
             "camera", "ceu", "hora", "npc", "audio", "clima",
             "ibl", "sombra", "vida"})

    def test_funcao_e_metodo_guardados_em_membro(self):
        # Função ligada/método guardado em membro escapava: quem
        # guarda é propriedade/índice (`caixa.g = params.get.bind
        # (params); caixa.g('x')`, literal e array idem), não
        # variável local. Método em membro invocado direto continua
        # fora (o `this` vira o container e lança), assim como
        # sobrescrita, container refeito, chave duplicada, spread
        # no literal e `this` desconhecido — não inventam.
        codigo = ("const a = {}; a.g = params.get.bind(params);"
                   "a.g('ruas');"
                   "const b = {g: params.get.bind(params)};"
                   "b.g('costa');"
                   "const c = [params.get.bind(params)]; c[0]('water');"
                   "const d = [];"
                   "d[0] = params.has.bind(params, 'traffic');"
                   "d[0]('fantasma');"
                   "const e = {sub: {g: params.get.bind(params)}};"
                   "e.sub.g('vehicle');"
                   "const f = {}; f.sub = {g: params.get.bind(params)};"
                   "f.sub.g('camera');"
                   "const g = {g: params.get.bind(params)};"
                   "g.g.call(null, 'npc');"
                   "const h = {}; h.g = params.get;"
                   "h.g.call(params, 'audio');"
                   "const i = {g: params.has};"
                   "i.g.apply(params, ['ceu']);"
                   "const j = [params.get]; j[0].bind(params)('hora');"
                   "const k = params.get.bind(params);"
                   "const l = {h: k}; l.h('clima');"
                   "const m = {g: params.get.bind(params)};"
                   "const n = {h: m.g}; n.h('ibl');"
                   "const o = params.get.bind(params);"
                   "const p = {o}; p.o('sombra');"
                   "const q = {}; q['g'] = params.get.bind(params);"
                   "q['g']('vida');"
                   "const r = {g: params.get.bind(params)};"
                   "Reflect.apply(r.g, null, ['luzvida']);"
                   "const s = {g: params.get};"
                   "Reflect.apply(s.g, params, ['topdown']);"
                   "const t = {g: params.get};"
                   "Reflect.apply(t.g.bind(params), null, ['avatar']);"
                   "const u = {g: params.get}; u.g('fantasma2');"
                   "const v = {g: params.get.bind(params)};"
                   "v.g = outro; v.g('fantasma3');"
                   "let w = {g: params.get.bind(params)};"
                   "w = {g: outro}; w.g('fantasma4');"
                   "const x = {g: params.get.bind(outro)};"
                   "x.g('fantasma5');"
                   "const y = {g: params.get};"
                   "y.g.call(outro, 'fantasma6');"
                   "const z = {g: params.get.bind(params), g: outro};"
                   "z.g('fantasma7');"
                   "const aa = {g: params.get.bind(params), ...outro};"
                   "aa.g('fantasma8');"
                   "const ab = {g: params.get.bind(params, 'fantasma9')}")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle",
             "camera", "npc", "audio", "ceu", "hora", "clima",
             "ibl", "sombra", "vida", "luzvida", "topdown",
             "avatar"})

    def test_argumento_via_spread_de_array(self):
        # `params.get(...['x'])` lê `x` (o spread entrega o 1º item
        # como argumento), mas o extrator só avaliava o argumento
        # literal e a flag escapava da tabela. Idem `call`, preset
        # do `bind` e item espalhado no array do `apply`. Spread de
        # string lê só o 1º caractere e spread de variável é
        # dinâmico — nenhum inventa o nome inteiro.
        codigo = ("params.get(...['ruas']);"
                   "params.has(...['costa', 'fantasma']);"
                   "const NOME = 'water'; params.get(...[NOME]);"
                   "params.get.call(params, ...['traffic']);"
                   "params.get.apply(params, [...['vehicle']]);"
                   "params.get.apply(params, ...[['camera']]);"
                   "params.get.bind(params, ...['ceu'])();"
                   "const g = params.get.bind(params, ...['hora']);"
                   "g('fantasma2');"
                   "new URLSearchParams(s).get(...['audio']);"
                   "params.get(...'fantasma3');"
                   "params.get(...args); params.get(...[]);"
                   "params.get(...[dinamico])")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle",
             "camera", "ceu", "hora", "audio"})

    def test_valor_derivado_nao_vira_receptor(self):
        # Resultado de `.get(...)`/boolean não é receptor: tratar como
        # tal inventaria parâmetro fantasma e reprovaria a tabela sã.
        codigo = ("const v = params.get('ruas'); v.get('fantasma');"
                   "const w = new URLSearchParams(s).get('costa');"
                   "w.get('fantasma2');"
                   "const eh = x instanceof URLSearchParams;"
                   "eh.get('fantasma3')")
        self.assertEqual(extrair_parametros(codigo), {"ruas", "costa"})

    def test_aninhado_virgula_e_default_de_parametro(self):
        # Acesso direto com argumento aninhado fechava no primeiro `)`
        # interno; declaração com vírgula e default de parâmetro eram
        # engolidos pela primeira atribuição até o `;`. Nas três formas
        # a flag nova ficava fora da tabela do README sem reprovar.
        codigo = ("new URLSearchParams(new URL(location.href).search)"
                  ".get('ruas');"
                  "const q = new URLSearchParams(s), r = q;"
                  "r.get('costa');"
                  "const f = (busca = new URLSearchParams(s)) =>"
                  " busca.get('water');"
                  "params.get('traffic',)")
        self.assertEqual(extrair_parametros(codigo),
                         {"ruas", "costa", "water", "traffic"})

    def test_default_de_parametro_com_alias(self):
        # Default com alias escapava: o `)` da lista de parâmetros
        # vinha depois do receptor e o alias puro só aceitava fim de
        # atribuição — flag lida assim ficava fora da tabela sem
        # reprovar. Valor derivado, condição e propriedade de objeto
        # continuam sem virar receptor.
        codigo = ("function a(q = params) { return q.get('ruas') }"
                   "const b = (r = params) => r.get('costa');"
                   "function c(s = params, outro = 1) { s.get('water') }"
                   "const v = params.get('traffic'); v.get('fantasma');"
                   "const eh = params ? x : y; eh.get('fantasma2');"
                   "const obj = {busca: params}; obj.get('fantasma3')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic"})

    def test_desestruturacao_de_array(self):
        # Desestruturação de array escapava: nenhum `nome =` nomeia
        # o receptor, e a flag lida assim ficava fora da tabela sem
        # reprovar. Membro, rest e valor já derivado continuam fora.
        codigo = ("const [a] = [params]; a.get('ruas');"
                   "const [x, b] = [y, params]; b.get('costa');"
                   "let c; [c] = [new URLSearchParams(s)];"
                   "c.get('water');"
                   "const {0: d} = [params]; d.get('traffic');"
                   "arr[e] = [params]; e.get('fantasma');"
                   "const [...f] = [params]; f.get('fantasma2');"
                   "const [g] = [params.get('vehicle')];"
                   "g.get('fantasma3')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle"})

    def test_alias_via_membro(self):
        # Receptor guardado em propriedade/índice escapava: nenhum
        # nome local o nomeia, e a flag lida assim ficava fora da
        # tabela sem reprovar. Sobrescrita/container reatribuído é
        # ambíguo e não inventa; valor já derivado também não.
        codigo = ("const caixa = {q: params}; caixa.q.get('ruas');"
                   "const arr = [params]; arr[0].get('costa');"
                   "const aninhada = {sub: {q: params}};"
                   "aninhada.sub.q.get('water');"
                   "const vazia = {}; vazia.q = params;"
                   "vazia.q.get('traffic');"
                   "const {q} = caixa; q.get('vehicle');"
                   "const [busca] = arr; busca.get('npc');"
                   "const derivada = {q: params.get('audio')};"
                   "derivada.q.get('fantasma');"
                   "const trocada = {q: params}; trocada.q = outro;"
                   "trocada.q.get('fantasma2');"
                   "let refeita = {q: params}; refeita = {q: outro};"
                   "refeita.q.get('fantasma3');"
                   "obj.q = params; q2.get('fantasma4')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle",
             "npc", "audio"})

    def test_aninhado_com_get_nao_vira_receptor(self):
        # O resultado de `.get(...)` sobre construtor aninhado continua
        # string/null: tratar a variável como receptor inventaria
        # parâmetro fantasma e reprovaria a tabela sã.
        codigo = ("const v = new URLSearchParams(new URL(href).search)"
                  ".get('ruas'); v.get('fantasma');"
                  "obj.q = params; q.get('fantasma2')")
        self.assertEqual(extrair_parametros(codigo), {"ruas"})

    def test_comentario_e_string_nao_sao_codigo(self):
        # Comentário citando a forma antiga e string de exemplo
        # inventavam parâmetro: o checker reprovava a tabela sã (ou
        # forçava parâmetro morto nela). E comentário entre tokens
        # escondia parâmetro real da tabela. Interpolação de template
        # é código e continua contando.
        codigo = ("// params.get('fantasma')\n"
                  "/* const q = params; q.get('fantasma2') */\n"
                  "<!-- params.get('fantasma3') -->\n"
                  "const ajuda = \"params.get('fantasma4')\";\n"
                  "const q = \"new URLSearchParams(s)\"; q.get('fantasma5');\n"
                  "const rotulo = `params.get('fantasma6') ${params.get('hora')}`;\n"
                  "params /*x*/ .get(/*y*/'ruas')")
        self.assertEqual(extrair_parametros(codigo), {"hora", "ruas"})

    def test_regex_literal_nao_e_codigo_nem_comentario(self):
        # Regex literal não era mascarado: `/'/` abria string fantasma
        # que engolia o parâmetro real seguinte, `/https?:\/\//`
        # virava comentário `//` e apagava o resto da linha, e
        # `/params.get('x')/` inventava parâmetro. Divisão continua
        # divisão: o token anterior decide.
        codigo = ("const a = /'/; params.get('ruas');"
                   r"const b = /https?:\/\//; params.get('costa');"
                   "const c = /params.get('fantasma')/;"
                   "const d = /[/]/g; params.get('water');"
                   "const e = (x + y) / z; params.get('traffic');"
                   "if (/^a+$/.test(s)) params.get('vehicle')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle"})

    def test_mapa_comum_nao_vira_parametro(self):
        codigo = ("marcos.get('spawn'); keys.has('KeyW'); grid.get('big');"
                  "penalidades?.get?.('spawn')")
        self.assertEqual(extrair_parametros(codigo), set())

    def test_metodo_agrupado_conta(self):
        # `(params.get)('x')` preserva o `this` e lê igual à forma
        # direta, mas o `)` entre método e invocação escondia a
        # leitura — flag nova assim ficava fora da tabela sem
        # reprovar. Retorno de chamada e método guardado sem bind
        # não leem (sem `this`) e não inventam.
        codigo = ("(params.get)('ruas'); ((params.has))('costa');"
                  "(params?.getAll)('water'); (params['get'])('traffic');"
                  "(params.get)?.('vehicle'); ((params).get)('npc');"
                  "const q = params; (q.get)('audio');"
                  "const caixa = {q: params}; (caixa.q.get)('hora');"
                  "(url.searchParams.get)('clima');"
                  "(new URLSearchParams(s).get)('vida');"
                  "const NOME = 'ceu'; (params.get)(NOME);"
                  "(params.get)(...['sombra']);"
                  "foo(params.get)('fantasma');"
                  "foo((params.get))('fantasma2');"
                  "(outro.get)('fantasma3');"
                  "const g = (params.get); g('fantasma4')")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle", "npc",
             "audio", "hora", "clima", "vida", "ceu", "sombra"})

    def test_metodo_computado_estatico_conta(self):
        # Nome de método montado (`['g'+'et']`, constante, template)
        # e bind/call/apply entre colchetes escapavam: só o literal
        # `['get']` casava. Nome dinâmico, receptor desconhecido e
        # array literal com o nome não inventam leitura.
        codigo = ("params['g'+'et']('ruas');"
                  "const M = 'get'; params[M]('costa');"
                  "params[`ge${'t'}`]('water');"
                  "params.get['call'](params, 'traffic');"
                  "params.get['b'+'ind'](params)('vehicle');"
                  "params?.['g'+'et']?.('npc');"
                  "params.get?.['call'](params, 'audio');"
                  "const q = params; q['h'+'as']('hora');"
                  "new URLSearchParams(s)['g'+'et']('clima');"
                  "url.searchParams['getAll']('vida');"
                  "const g = params['g'+'et']; g.call(params, 'ceu');"
                  "Reflect['g'+'et'](params, 'get')"
                  ".call(params, 'ibl');"
                  "const caixa = {['g'+'et']:"
                  " params.get.bind(params)}; caixa.get('tonemap');"
                  "params[metodo]('fantasma');"
                  "outro['g'+'et']('fantasma2');"
                  "const x = ['g'+'et']; return ['get']")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle", "npc",
             "audio", "hora", "clima", "vida", "ceu", "ibl",
             "tonemap"})

    def test_objeto_from_entries_conta(self):
        # `Object.fromEntries(receptor)` lê parâmetro sem
        # `get`/`has`: desestruturar ou acessar a propriedade
        # escapava da tabela e da régua de flag fantasma.
        # Receptor desconhecido, membro do protótipo, escrita,
        # variável reatribuída e retorno de chamada não inventam.
        codigo = (
            "const {ruas, costa} = Object.fromEntries("
            "new URLSearchParams(location.search));"
            "const {water: w, 'menu-watchdog': m, ...resto} = "
            "Object.fromEntries(params);"
            "const o = Object.fromEntries(params.entries());"
            "o.traffic; o['vehicle']; o?.npc;"
            "const {audio} = o;"
            "Object.fromEntries(params).hora;"
            "(Object.fromEntries(params)).clima;"
            "const {vida} = Object.fromEntries(url.searchParams);"
            "const q = params;"
            "const {ceu} = Object.fromEntries(q);"
            "const caixa = {q: params};"
            "const {sombra} = Object.fromEntries(caixa.q);"
            "const {ibl} = window.Object.fromEntries(params);"
            "const {tonemap} = Object['fromEntries'](params);"
            "const {fantasma} = Object.fromEntries(outro);"
            "const p = Object.fromEntries(outro); p.fantasma2;"
            "const r = Object.fromEntries("
            "chaves.map(k => [k, params.get(k)])); r.fantasma3;"
            "o.toString; o.constructor; o.fantasma4 = '1';"
            "let s = Object.fromEntries(params); s = {}; s.fantasma5;"
            "// const {fantasma6} = Object.fromEntries(params)\n"
            "foo(Object.fromEntries(params)).fantasma7")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "menu-watchdog", "traffic",
             "vehicle", "npc", "audio", "hora", "clima", "vida",
             "ceu", "sombra", "ibl", "tonemap"})

    def test_mapa_de_parametros_conta(self):
        # `new Map(receptor)` lê parâmetro sem o receptor
        # original: direto ou em variável escapava da tabela e
        # da régua de flag fantasma, igual ao fromEntries.
        # Receptor desconhecido, retorno de chamada, variável
        # reatribuída, `Map` sombreado e `getAll` (Map não tem)
        # não inventam leitura.
        codigo = (
            "const o = new Map(params); o.get('ruas');"
            "const p = new Map(params.entries()); p.has('costa');"
            "new Map(params).get('water');"
            "(new Map(params)).get('traffic');"
            "new Map(new URLSearchParams(location.search))"
            ".get('vehicle');"
            "const q = new Map(url.searchParams); q?.get?.('npc');"
            "const r = new window.Map(params); r.get('audio');"
            "const s = new Map(outro); s.get('fantasma');"
            "new Map(outro).get('fantasma2');"
            "foo(new Map(params)).get('fantasma3');"
            "let t = new Map(params); t = {}; t.get('fantasma4');"
            "o.getAll('fantasma5');"
            "// new Map(params).get('fantasma6')\n")
        self.assertEqual(
            extrair_parametros(codigo),
            {"ruas", "costa", "water", "traffic", "vehicle",
             "npc", "audio"})
        self.assertEqual(
            extrair_parametros(
                "const Map = class {}; "
                "const o = new Map(params); o.get('fantasma'); "
                "const p = new window.Map(params); p.get('ruas')"),
            {"ruas"})


class TestFlagsDocumentadas(unittest.TestCase):
    def test_url_canonica_local_conta(self):
        texto = "http://127.0.0.1:5173/?ruas=1&costa=1 e `?water=1`"
        self.assertEqual(extrair_flags_documentadas(texto),
                         {"ruas", "costa", "water"})

    def test_url_externa_nao_e_flag_do_jogo(self):
        texto = "ver https://example.com/busca?q=salvador&lang=pt"
        self.assertEqual(extrair_flags_documentadas(texto), set())

    def test_host_local_exige_fim_de_host_e_amp_conta(self):
        # localhost.evil.com é externo: o \b antigo tratava como local
        # e a query dele virava flag fantasma. E flag depois de &amp;
        # (URL canônica em HTML) escapava do fantasma.
        self.assertEqual(
            extrair_flags_documentadas(
                "https://localhost.evil.com/?q=1 "
                "https://127.0.0.1.evil.com/?q=1"), set())
        self.assertEqual(
            extrair_flags_documentadas(
                "http://localhost:5173/?ruas=1&amp;costa=1"),
            {"ruas", "costa"})

    def test_flag_sem_igual_em_contexto_de_query_conta(self):
        # `params.has('x')` não precisa de valor: documentar `?x` sem
        # `=` escapava do fantasma. Só em contexto de query (código
        # inline, URL local, encadeada com vizinha com valor); `?` de
        # prosa não conta e URL externa segue fora.
        self.assertEqual(
            extrair_flags_documentadas(
                "sem `?costa` nem `?fantasma&water=1`, ver "
                "http://localhost:5173/?outra e ?ruas=1&encadeada; "
                "funciona? sim. https://example.com/?externa"),
            {"costa", "fantasma", "water", "outra", "ruas", "encadeada"})
        # Delimitador colado (autolink `<>`, href entre aspas) entrava
        # no nome capturado e a flag sem `=` escapava do fantasma.
        self.assertEqual(
            extrair_flags_documentadas(
                "jogar <http://localhost:5173/?autolink> ou "
                '<a href="http://localhost:5173/?href-dupla">a</a> '
                "<a href='http://127.0.0.1:5173/jogo?href-simples'>b</a>"),
            {"autolink", "href-dupla", "href-simples"})
        # Destino de link relativo é query de verdade: sem `=` ele
        # escapava, embora com `=` já contasse. Externo, fragmento,
        # `?` escapado no nome e exemplo em código não inventam.
        self.assertEqual(
            extrair_flags_documentadas(
                "[a](?relativa) [b](/?raiz) [c](jogo?caminho) "
                '[d](?titulo "Jogar") <a href="?href">e</a> '
                "[f][ref]\n[ref]: /?referencia\n"
                "[g](https://example.com/?externa) "
                "[h](//example.com/?externa2) "
                "[i](docs/A.md#secao?fragmento) "
                r"[j](docs/A\?escapado.md) "
                "`[k](?exemplo)`"),
            {"relativa", "raiz", "caminho", "titulo", "href",
             "referencia"})

    def test_esquema_e_host_insensiveis_a_caixa(self):
        # Esquema/host são insensíveis a caixa: externa maiúscula
        # inventava flag fantasma de link de terceiro (doc são
        # reprovava) e local maiúscula sem `=` escapava do fantasma.
        self.assertEqual(
            extrair_flags_documentadas(
                "ver HTTPS://EXAMPLE.COM/busca?q=salvador&lang=pt e "
                "Https://Localhost.Evil.Com/?q=1"), set())
        self.assertEqual(
            extrair_flags_documentadas(
                "ver HTTP://LOCALHOST:5173/?fantasma&ruas=1"),
            {"fantasma", "ruas"})

    def test_externa_sem_http_nao_e_flag_e_local_sem_esquema_conta(self):
        # Externa não é só http/https: protocol-relative e outro
        # esquema com autoridade inventavam flag fantasma de link de
        # terceiro. E `//localhost` é URL local: flag sem `=` conta.
        # Userinfo não muda o host (localhost@evil.com é externo).
        self.assertEqual(
            extrair_flags_documentadas(
                "ver //example.com/busca?q=salvador&lang=pt, "
                "ftp://example.com/?q=1, ws://example.com/?token=1 e "
                "//localhost@evil.com/?q=1"), set())
        self.assertEqual(
            extrair_flags_documentadas(
                "ver //localhost:5173/?fantasma&ruas=1 e "
                "//user@127.0.0.1:5173/?costa"),
            {"fantasma", "ruas", "costa"})

    def test_loopback_ipv6_e_host_pelado_contam(self):
        # Só localhost/127.0.0.1 eram host local: flag em
        # http://[::1]:5173/ era removida como externa e escapava
        # do fantasma, com ou sem `=`, em prosa e em destino de
        # link. Expandido/mapeado e 127.0.0.0/8 são o mesmo
        # loopback; host pelado com porta idem. IPv6 público,
        # mapeado público e porta não-numérica seguem externos, e
        # `localhost? sim` é prosa, não query.
        self.assertEqual(
            extrair_flags_documentadas(
                "ver http://[::1]:5173/?fantasma=1, "
                "//[0:0:0:0:0:0:0:1]:5173/?expandido, "
                "[jogar](http://[::1]:5173/?destino), "
                '<a href="http://[::ffff:127.0.0.1]:5173/?mapeado">a</a> '
                "e abra localhost:5173/?pelado, [::1]:5173/?pelado6 "
                "ou 127.0.0.2:5173/?loopback"),
            {"fantasma", "expandido", "destino", "mapeado",
             "pelado", "pelado6", "loopback"})
        self.assertEqual(
            extrair_flags_documentadas(
                "ver http://[2001:db8::1]:5173/?q=1, "
                "http://[::ffff:8.8.8.8]/?q=1, "
                "http://128.0.0.1/?q=1 e "
                "http://localhost:abc/?q=1; localhost? sim"),
            set())

    def test_loopback_ipv4_do_navegador_conta(self):
        # O navegador resolve 127.1, 2130706433, 0x7f000001 e
        # 0177.0.0.1 para 127.0.0.1, mas o ipaddress só aceita
        # 4 partes decimais: flag nessas formas era removida como
        # externa e escapava do fantasma, em URL, destino de link
        # e host pelado. Fora de 127.0.0.0/8, octal inválido,
        # estouro da última parte e 5 partes seguem externos.
        self.assertEqual(
            extrair_flags_documentadas(
                "ver http://127.1:5173/?curto=1, "
                "//2130706433:5173/?inteiro, "
                "[jogar](http://0x7f000001:5173/?hex), "
                "http://0177.0.0.1:5173/?octal e abra "
                "127.0.1:5173/?pelado ou 0x7f.1:5173/?peladohex"),
            {"curto", "inteiro", "hex", "octal",
             "pelado", "peladohex"})
        self.assertEqual(
            extrair_flags_documentadas(
                "ver http://128.1:5173/?q=1, "
                "http://3232235521:5173/?q=1, "
                "http://127.16777216:5173/?q=1, "
                "http://127.08:5173/?q=1, "
                "http://127.0.0.1.5:5173/?q=1 e "
                "128.1:5173/?externo"),
            set())

    def test_entidade_html_na_query_conta_como_caractere(self):
        # Só `&amp;` era decodificado: flag depois de `&#38;` e URL
        # local com `&#58;` no host escapavam do fantasma. No caminho
        # do destino, `&#63;` é nome de arquivo, não query.
        self.assertEqual(
            extrair_flags_documentadas(
                "`?ruas=1&#38;fantasma=1` e "
                "//localhost&#58;5173/?costa e "
                "[x](?ruas=1&#38;agua=1)"),
            {"ruas", "fantasma", "costa", "agua"})
        self.assertEqual(
            extrair_flags_documentadas(
                "[x](docs/A&#63;fantasma=1) "
                "[y](https&#58;//exemplo.com/?q=1)"),
            set())
        # Em prosa, `&#63;` é o `?` renderizado: a forma literal
        # conta e a de entidade escapava inteira. No destino e no
        # código inline segue literal (nome/texto, não query), e
        # externa com `?` de entidade segue externa.
        self.assertEqual(
            extrair_flags_documentadas(
                "use &#63;fantasma=1 ou &quest;outra=1, "
                "localhost:5173/&#63;costa e "
                "[&#63;agua=1](docs/A.md)"),
            {"fantasma", "outra", "costa", "agua"})
        self.assertEqual(
            extrair_flags_documentadas(
                "`&#63;fantasma=1` e "
                "https://exemplo.com/&#63;q=1"),
            set())
        # Letra/hífen do nome em entidade é o caractere
        # renderizado igual ao separador: `?fant&#97;sma=1`
        # escapava inteiro e a URL local sem `=` capturava só
        # `fant`. Externa com nome em entidade segue fora.
        self.assertEqual(
            extrair_flags_documentadas(
                "?fant&#97;sma=1 e ?fantasma&#45;x=1 e "
                "http://localhost:5173/?costa&#95;alta e "
                "https://exemplo.com/?fant&#97;sma=1"),
            {"fantasma", "fantasma-x", "costa_alta"})
        # Formatação invisível (literal, entidade ou
        # percent-encoded) renderiza a flag que se lê:
        # `?fant\u200basma=1` escapava do fantasma inteiro.
        # Externa com invisível segue externa.
        self.assertEqual(
            extrair_flags_documentadas(
                "`?fant\u200basma=1` e ?outra&#8203;=1 e "
                "?ter%E2%80%8Bceira=1 e "
                "http://local\u200bhost:5173/?costa e "
                "https://exemplo.com/?externa\u200b=1"),
            {"fantasma", "outra", "terceira", "costa"})

    def test_nome_de_flag_percent_encoded_conta_decodificado(self):
        # Percent-encoding é como o URLSearchParams lê o nome:
        # `?fant%61sma=1` é a flag `fantasma`, mas escapava do
        # fantasma (encadeada, capturava só `fant`). Separador
        # codificado é dado e não separa; externa e percent
        # inválido seguem fora.
        self.assertEqual(
            extrair_flags_documentadas(
                "?fant%61sma=1 e ?fantasma%2Dx=1 e "
                "http://localhost:5173/?costa%5Falta e "
                "[j](?agua%3D1) e ?ruas=1&ceu%2Dalta e "
                "?hora%5Falta&ruas=1 e ?se%C3%A7ao=1"),
            {"fantasma", "fantasma-x", "costa_alta", "ruas",
             "ceu-alta", "hora_alta", "se\u00e7ao"})
        self.assertEqual(
            extrair_flags_documentadas(
                "https://exemplo.com/?fant%61sma=1 e "
                "?fant%ZZsma=1 e ?ruas%26fantasma=1 e "
                "[x](docs/A%3Ffantasma=1) e ?fantasma%20alta=1"),
            set())

    def test_flag_partida_por_formatacao_inline_conta_renderizada(self):
        # Formatação inline partida no meio do nome renderiza a
        # flag inteira (`?fant**asma**=1` lê `?fantasma=1`), mas a
        # extração crua não via flag nenhuma e o fantasma escapava
        # — mesma régua do nome partido na tabela de parâmetros.
        # Host local partido idem, e encadeada sem `=` também.
        self.assertEqual(
            extrair_flags_documentadas(
                "?fant**asma**=1 e ?outra`x`=1 e "
                "?ter<em>ceira</em>=1 e ?quar[ta](guia.md)=1 e "
                "[?quin**ta**=1](guia.md) e "
                "http://local**host**:5173/?costa e "
                "?sexta**x**&ruas=1"),
            {"fantasma", "outrax", "terceira", "quarta", "quinta",
             "costa", "sextax", "ruas"})
        # Marcador em código (inline/cercado/indentado), destino,
        # href, definição de referência e externa é literal: não
        # cola as metades nem inventa flag. Escape idem, e
        # underscore intra-palavra é nome, não ênfase.
        self.assertEqual(
            extrair_flags_documentadas(
                "`?fant**asma**=1` e [jogar](?outra**x**=1) e "
                '<a href="?ter**ceira**=1">a</a> e '
                "https://exemplo.com/?quar**ta**=1 e "
                r"?quin\*\*ta=1" " e ?sexta_asma_=1\n"
                "```\n?setima**x**=1\n```\n"
                "[ref]: /?oitava**x**=1\n\n[x][ref]"),
            {"sexta_asma_"})

    def test_flag_em_comentario_html_nao_conta(self):
        # Comentário não renderiza: URL antiga comentada inventava
        # flag fantasma e reprovava doc são. Marcador citado em
        # código inline não abre comentário nem engole a flag real.
        self.assertEqual(
            extrair_flags_documentadas(
                "<!-- http://localhost:5173/?fantasma=1 --> `?costa`"),
            {"costa"})
        self.assertEqual(
            extrair_flags_documentadas("`<!--` ?ruas=1 -->"),
            {"ruas"})
        # Comentário inline partindo nome/host renderiza colado
        # (`?fant<!--x-->asma=1` lê `?fantasma=1`, mesma régua de
        # `B<!--x-->40` na frase proibida): a remoção com espaços
        # escapava a flag inteira e, sem `=`, capturava só `fant`.
        # Onde o comentário é literal (destino, atributo, código)
        # ou a URL é externa, não inventa flag nenhuma.
        for texto in (
                "?fant<!--x-->asma=1",
                "?<!--x-->fantasma=1",
                "?fantasma<!--x-->=1",
                "localhost:5173/?fant<!--x-->asma",
                "http://local<!--x-->host:5173/?fantasma",
                "[?fant<!--x-->asma=1](a.md)"):
            self.assertEqual(
                extrair_flags_documentadas(texto), {"fantasma"}, texto)
        for texto in (
                "?ruas=1&fant<!--x-->asma",
                "?fant<!--x-->asma&ruas=1",
                "?ruas=1&<!--x-->fantasma"):
            self.assertEqual(
                extrair_flags_documentadas(texto),
                {"ruas", "fantasma"}, texto)
        for texto in (
                "[x](?fant<!--x-->asma=1)",
                "[x](?fant<!--x-->asma)",
                '<a href="?fant<!--x-->asma=1">x</a>',
                '<span title="?fant<!--x-->asma=1">x</span>',
                "`?fant<!--x-->asma=1`",
                "```\n?fant<!--x-->asma=1\n```",
                "https://example.com/?fant<!--x-->asma=1",
                "https://exa<!--x-->mple.com/?fantasma=1"):
            self.assertEqual(
                extrair_flags_documentadas(texto), set(), texto)

    def test_nome_de_flag_segue_gramatica_do_codigo(self):
        # O código e a tabela aceitam nome [\w-]+: `_debug`, `2fa` e
        # `-x` são parâmetros legíveis, mas documentá-los escapava do
        # fantasma porque o extrator exigia letra inicial. Externa e
        # `?` de prosa seguem fora.
        self.assertEqual(
            extrair_flags_documentadas(
                "`?_debug=1&2fa=1&-x=1` e "
                "http://localhost:5173/?_sem-igual e "
                "[j](?2fa) e ?ruas=1&_encadeada; funciona? sim. "
                "https://example.com/?_externa=1"),
            {"_debug", "2fa", "-x", "_sem-igual", "ruas",
             "_encadeada"})

    def test_fantasma_so_fora_do_codigo_e_das_declaradas(self):
        # predios/bench são declaradas inexistentes; ruas existe no código
        documentadas = {"ruas", "predios", "bench", "inventada"}
        self.assertEqual(flags_fantasma(documentadas, {"ruas"}),
                         {"inventada"})

    def test_tabela_readme_sem_verdade_duplicada(self):
        # O conjunto escondia a linha duplicada: `ruas` com padrão
        # contraditório nas duas linhas passava verde, e um segundo
        # bloco marcado inteiro nem era enxergado.
        bloco = ("<!-- params:inicio -->\n"
                 "| `ruas` | padrão desligado | x |\n"
                 "| `hora` | 0-24 | y |\n"
                 "<!-- params:fim -->\n")
        self.assertEqual(parametros_tabela_readme(bloco),
                         ({"ruas", "hora"}, []))
        duplicada = bloco.replace(
            "| `hora`", "| `ruas` | padrão LIGADO | z |\n| `hora`")
        tabela, erros = parametros_tabela_readme(duplicada)
        self.assertEqual(tabela, {"ruas", "hora"})
        self.assertEqual(len(erros), 1)
        self.assertIn("duplicada", erros[0])
        self.assertIn("ruas", erros[0])
        tabela, erros = parametros_tabela_readme(bloco + bloco)
        self.assertEqual(tabela, {"ruas", "hora"})
        self.assertTrue(any("exatamente um bloco" in e for e in erros))
        self.assertTrue(any("duplicada" in e for e in erros))
        tabela, erros = parametros_tabela_readme("sem marcadores")
        self.assertEqual(tabela, set())
        self.assertEqual(len(erros), 1)
        # Espaçamento de tabela que o Markdown renderiza igual
        # (pipes colados/espaçados, tab, indentação até 3) é a
        # mesma linha: a duplicada nessas formas escapava da
        # régua, que exigia o espaçamento exato. Indentação de 4
        # é bloco de código e não inventa linha.
        for forma in ("|  `ruas` | padrão LIGADO | z |\n",
                      "|`ruas`| padrão LIGADO | z |\n",
                      "  | `ruas` | padrão LIGADO | z |\n",
                      "|\t`ruas`\t| padrão LIGADO | z |\n",
                      # Pipe inicial opcional no GFM e linha em
                      # blockquote/item de lista renderizam a
                      # mesma linha duplicada.
                      "`ruas` | padrão LIGADO | z |\n",
                      "> | `ruas` | padrão LIGADO | z |\n",
                      "> `ruas` | padrão LIGADO | z |\n",
                      "- | `ruas` | padrão LIGADO | z |\n"):
            tabela, erros = parametros_tabela_readme(
                bloco.replace("| `hora`", forma + "| `hora`"))
            self.assertEqual(tabela, {"ruas", "hora"}, forma)
            self.assertTrue(
                any("duplicada" in e and "ruas" in e
                    for e in erros), forma)
        tabela, erros = parametros_tabela_readme(bloco.replace(
            "| `hora`",
            "    | `ruas` | exemplo em código | z |\n| `hora`"))
        self.assertEqual((tabela, erros), ({"ruas", "hora"}, []))
        # Primeira célula sem crase ou com outra formatação
        # inline renderiza o mesmo nome: a duplicada nessas
        # formas escapava da leitura, que só aceitava crase
        # simples colada. Cabeçalho/separador não são parâmetro.
        for forma in ("| ruas | padrão LIGADO | z |\n",
                      "| **ruas** | padrão LIGADO | z |\n",
                      "| *ruas* | padrão LIGADO | z |\n",
                      "| [ruas](x) | padrão LIGADO | z |\n",
                      "| <code>ruas</code> | padrão LIGADO | z |\n",
                      "| ``ruas`` | padrão LIGADO | z |\n",
                      "| ` ruas ` | padrão LIGADO | z |\n"):
            tabela, erros = parametros_tabela_readme(
                bloco.replace("| `hora`", forma + "| `hora`"))
            self.assertEqual(tabela, {"ruas", "hora"}, forma)
            self.assertTrue(
                any("duplicada" in e and "ruas" in e
                    for e in erros), forma)
        # Entidade HTML na primeira célula renderiza o mesmo
        # nome (`ru&#97;s` é `ruas` para o leitor): a duplicada
        # nessas formas escapava da leitura do nome cru. Dentro
        # de crase a entidade é literal e não inventa duplicada,
        # e `&#124;` é pipe literal na célula, não separador.
        for forma in ("| ru&#97;s | padrão LIGADO | z |\n",
                      "| &#114;uas | padrão LIGADO | z |\n",
                      "| ruas&#32; | padrão LIGADO | z |\n",
                      "| ruas&nbsp; | padrão LIGADO | z |\n",
                      "| **ru&#97;s** | padrão LIGADO | z |\n"):
            tabela, erros = parametros_tabela_readme(
                bloco.replace("| `hora`", forma + "| `hora`"))
            self.assertEqual(tabela, {"ruas", "hora"}, forma)
            self.assertTrue(
                any("duplicada" in e and "ruas" in e
                    for e in erros), forma)
        # Formatação invisível na primeira célula renderiza o
        # mesmo nome: a duplicada `ru\u200bas` (literal ou
        # entidade fora de crase) escapava; entidade dentro de
        # crase é literal e não inventa duplicada.
        for forma in ("| `ru\u200bas` | padrão LIGADO | z |\n",
                      "| ru&#8203;as | padrão LIGADO | z |\n"):
            tabela, erros = parametros_tabela_readme(
                bloco.replace("| `hora`", forma + "| `hora`"))
            self.assertEqual(tabela, {"ruas", "hora"}, forma)
            self.assertTrue(
                any("duplicada" in e and "ruas" in e
                    for e in erros), forma)
        for literal in ("| `ru&#97;s` | exemplo literal | z |\n",
                        "| `ru&#8203;as` | exemplo literal | z |\n",
                        "| &#124; ruas | exemplo literal | z |\n"):
            tabela, erros = parametros_tabela_readme(
                bloco.replace("| `hora`", literal + "| `hora`"))
            self.assertEqual((tabela, erros),
                             ({"ruas", "hora"}, []), literal)
        # Formatação inline partida no meio do nome renderiza o
        # mesmo `ruas`: a leitura só aceitava o nome inteiro num
        # único invólucro e a duplicada nessas formas passava
        # verde com a segunda verdade. Código inline literal,
        # marcador sem par e <br> não inventam duplicada.
        for forma in ("| ru**as** | padrão LIGADO | z |\n",
                      "| **ru**as | padrão LIGADO | z |\n",
                      "| ru`as` | padrão LIGADO | z |\n",
                      "| `ru`as | padrão LIGADO | z |\n",
                      "| ru[as](x) | padrão LIGADO | z |\n",
                      "| [ru](x)as | padrão LIGADO | z |\n",
                      "| ru<em>as</em> | padrão LIGADO | z |\n",
                      "| *ru*as | padrão LIGADO | z |\n",
                      "| ru~~as~~ | padrão LIGADO | z |\n"):
            tabela, erros = parametros_tabela_readme(
                bloco.replace("| `hora`", forma + "| `hora`"))
            self.assertEqual(tabela, {"ruas", "hora"}, forma)
            self.assertTrue(
                any("duplicada" in e and "ruas" in e
                    for e in erros), forma)
        for literal in ("| `ru**as**` | exemplo literal | z |\n",
                        "| ru**as | exemplo literal | z |\n",
                        "| ru<br>as | exemplo literal | z |\n"):
            tabela, erros = parametros_tabela_readme(
                bloco.replace("| `hora`", literal + "| `hora`"))
            self.assertEqual((tabela, erros),
                             ({"ruas", "hora"}, []), literal)
        com_cabecalho = bloco.replace(
            "| `ruas`",
            "| Parâmetro | Valores | Efeito |\n|---|---|---|\n| `ruas`")
        self.assertEqual(parametros_tabela_readme(com_cabecalho),
                         ({"ruas", "hora"}, []))
        # Linha só em comentário HTML multilinha ou em cerca de
        # código dentro do bloco não renderiza como tabela:
        # contava como parâmetro documentado sem aparecer no
        # README, e a duplicada invisível reprovava doc são.
        for invisivel in ("<!--\n| `costa` | x | y |\n-->\n",
                          "```\n| `costa` | x | y |\n```\n",
                          "~~~\n| `costa` | x | y |\n~~~\n"):
            tabela, erros = parametros_tabela_readme(
                bloco.replace("| `hora`", invisivel + "| `hora`"))
            self.assertEqual((tabela, erros),
                             ({"ruas", "hora"}, []), invisivel)
        # Tabela HTML dentro do bloco renderiza a mesma tabela:
        # só a linha Markdown era lida, então duplicada
        # contraditória e parâmetro fantasma em <td> passavam
        # verdes fora da fonte única. Fechamento omitido e td
        # direto na tabela (linha implícita) idem; cabeçalho
        # <th> não é parâmetro e exemplo em código/template/
        # script não renderiza como tabela.
        html = bloco.replace(
            "| `hora`",
            "<table><thead><tr><th>Parâmetro</th><th>Padrão</th>"
            "</tr></thead><tbody>"
            "<tr><td><code>ruas</code></td><td>LIGADO</td></tr>"
            "<tr><td><code>fantasma</code></td><td>x</td></tr>"
            "</tbody></table>\n| `hora`")
        tabela, erros = parametros_tabela_readme(html)
        self.assertEqual(tabela, {"ruas", "hora", "fantasma"})
        self.assertTrue(
            any("duplicada" in e and "ruas" in e for e in erros))
        for forma in (
                "<TABLE><TR><TD title=\"a>b\">ruas<TD>LIGADO"
                "<TR><TD>hora<TD>y</TABLE>\n",
                "<table><td>ruas<td>LIGADO<tr><td>hora</table>\n"):
            tabela, erros = parametros_tabela_readme(
                bloco.replace("| `hora` | 0-24 | y |\n", forma))
            self.assertEqual(tabela, {"ruas", "hora"}, forma)
            self.assertTrue(
                any("duplicada" in e and "ruas" in e
                    for e in erros), forma)
        for invisivel in (
                "`<table><tr><td>fantasma</td></tr></table>`\n",
                "<template><table><tr><td>fantasma</td></tr>"
                "</table></template>\n",
                "<script>\"<table><tr><td>fantasma</td></tr>"
                "</table>\"</script>\n",
                "<tr><td>fantasma</td></tr>\n"):
            tabela, erros = parametros_tabela_readme(
                bloco.replace("| `hora`", invisivel + "| `hora`"))
            self.assertEqual((tabela, erros),
                             ({"ruas", "hora"}, []), invisivel)


class TestExtrairLinks(unittest.TestCase):
    def test_inline_titulo_angulos_referencia_e_html(self):
        # Título e referência escapavam do checker (link quebrado passava
        # verde); ângulos eram capturados com <> e reprovavam link válido.
        texto = ('[a](docs/A.md) [b](docs/B.md "Estado") '
                 '[c](<docs/C.md>) [d][ref] <a href="docs/D.md">d</a> '
                 '<img src="docs/E.png">\n[ref]: docs/F.md')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.md", "docs/C.md",
                          "docs/D.md", "docs/E.png", "docs/F.md"])

    def test_titulo_aspas_simples_parenteses_espaco_e_balanceado(self):
        # Título com '...'/(...) e destino <com espaço> escapavam do
        # checker (link quebrado passava verde); destino com parênteses
        # balanceados era cortado e reprovava link válido.
        texto = ("[a](docs/A.md 'Estado') [b](docs/B.md (Estado)) "
                 "[c](<docs/C D.md>) [d](docs/D_(1).md)\n"
                 "[ref]: <docs/E F.md>")
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.md", "docs/C D.md",
                          "docs/D_(1).md", "docs/E F.md"])

    def test_codigo_e_nota_de_rodape_nao_sao_link(self):
        # Exemplo de sintaxe em código e definição de nota de rodapé
        # viravam alvo: doc são reprovava como link quebrado. Link real
        # com código no texto e depois de crace solta continua contando.
        texto = ("```md\n[x](docs/EXEMPLO.md)\n[ref]: docs/EXEMPLO2.md\n```\n"
                 "sintaxe: `[y](docs/EXEMPLO3.md)` e [`z`](docs/A.md)\n"
                 "crace solta ` na prosa\n\n"
                 "[w](docs/B.md) com `codigo` depois\n"
                 "[^1]: nota de rodape qualquer\n"
                 "[ref]: docs/C.md")
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.md", "docs/C.md"])

    def test_codigo_indentado_nao_e_link(self):
        # Bloco indentado (4+ espaços/tab após branco) é código no
        # CommonMark e escapava: exemplo de sintaxe sem cerca virava
        # alvo e reprovava doc são. Recuo de lista não é código: item
        # aninhado, parágrafo de item após branco e continuação de
        # parágrafo sem branco antes seguem contando.
        texto = ("exemplo:\n\n"
                 "    [x](docs/EXEMPLO.md)\n"
                 "\t[y](docs/EXEMPLO2.md)\n\n"
                 "    [z](docs/EXEMPLO3.md)\n\n"
                 "[a](docs/A.md)\n\n"
                 "- item\n\n"
                 "    [b](docs/B.md)\n\n"
                 "- outro\n"
                 "    - sub [c](docs/C.md)\n\n"
                 "paragrafo\n"
                 "    [d](docs/D.md) continuacao")
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.md", "docs/C.md",
                          "docs/D.md"])

    def test_comentario_html_nao_e_link(self):
        # Comentário não renderiza: exemplo antigo comentado virava
        # alvo e reprovava doc são como link quebrado. Marcador em
        # código inline/cercado é texto e não engole o link real.
        texto = ("<!-- [x](docs/EXEMPLO.md) --> [a](docs/A.md)\n"
                 "<!--\n[y](docs/EXEMPLO2.md)\n-->\n"
                 "`<!--` [b](docs/B.md) -->\n"
                 "```md\n<!-- [z](docs/EXEMPLO3.md) -->\n\n```\n"
                 "[c](docs/C.md)")
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.md", "docs/C.md"])

    def test_html_caixa_sem_aspas_data_e_ref_indentada(self):
        # HTML maiúsculo/sem aspas e definição de referência indentada
        # (≤3 espaços, CommonMark) escapavam: link quebrado passava
        # verde. data-href/data-src inventavam alvo: doc são reprovava.
        # Ref com 4 espaços é bloco de código e continua fora.
        texto = ('<A HREF="docs/A.md">a</A> <img SRC=docs/E.png> '
                 '<a href=docs/B.md>b</a> '
                 '<a data-href="docs/FANTASMA.md">c</a> '
                 '<img data-src="docs/FANTASMA.png">\n'
                 '  [ref]: docs/C.md\n'
                 '    [codigo]: docs/EXEMPLO.md')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.md", "docs/C.md",
                          "docs/E.png"])

    def test_ref_em_blockquote_e_alvo(self):
        # Definição de referência dentro de blockquote (inclusive
        # aninhada/sem espaço e destino entre ângulos) escapava pelo
        # `^` ancorado no `[`: link quebrado em nota passava verde.
        # Nota de rodapé na citação, definição fora do início do
        # conteúdo citado e indentada 4+ (código) seguem fora.
        texto = ("> [x][a]\n>\n> [a]: docs/A.md\n"
                 ">>[b]: <docs/B.md>\n"
                 "   >  [c]: docs/C.md\n"
                 "> [^1]: nota de rodape\n"
                 "> texto [d]: docs/FANTASMA.md\n"
                 ">     [e]: docs/EXEMPLO.md\n"
                 "    > [f]: docs/EXEMPLO2.md")
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.md", "docs/C.md"])

    def test_ref_em_lista_e_continuacao_citada_e_alvo(self):
        # Definição como conteúdo de item de lista (inclusive
        # contêineres aninhados citação/lista) e destino na linha
        # seguinte dentro da citação escapavam: o parágrafo do
        # contêiner carrega a definição igual ao de fora, e link
        # quebrado assim passava verde. Texto antes no item, nota
        # de rodapé, recuo de código após o marcador, destino após
        # linha em branco e citação aberta só na linha do destino
        # seguem fora.
        texto = ("- [a]: docs/A.md\n"
                 "1) [b]: <docs/B.md>\n"
                 "> - [c]: docs/C.md\n"
                 "- > [d]: docs/D.md\n"
                 "> [e]:\n> docs/E.md\n"
                 ">> [f]:\n>> docs/F.md\n"
                 "- [g]:\n  docs/G.md\n"
                 "- texto [h]: docs/FANTASMA.md\n"
                 "- [^1]: nota de rodape\n"
                 "-     [i]: docs/EXEMPLO.md\n"
                 "1234567890. [j]: docs/EXEMPLO2.md\n"
                 "[k]:\n\ndocs/FANTASMA2.md\n"
                 "[l]:\n> docs/FANTASMA3.md\n"
                 ">     [m]: docs/EXEMPLO3.md\n"
                 "- [ ] [n]: docs/FANTASMA4.md")
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.md", "docs/C.md",
                          "docs/D.md", "docs/E.md", "docs/F.md",
                          "docs/G.md"])

    def test_ref_rotulo_colchete_escapado_ou_aninhado_e_alvo(self):
        # Rótulo de referência com colchete escapado ou aninhado
        # balanceado é definição de verdade no CommonMark e
        # escapava pelo `[^\]]+` do rótulo: link quebrado assim
        # passava verde. Nota de rodapé e rótulo desbalanceado
        # seguem fora, sem inventar alvo.
        texto = ("[a\\]b]: docs/A.md\n"
                 "[c [d] e]: <docs/B.md>\n"
                 "> [f\\[g]: docs/C.md\n"
                 "- [h [i]]: docs/D.md\n"
                 "[^a\\]b]: nota de rodape\n"
                 "[j [k]: docs/FANTASMA.md")
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.md", "docs/C.md",
                          "docs/D.md"])

    def test_html_maior_entre_aspas_e_href_citado_no_titulo(self):
        # `>` dentro de atributo entre aspas antes do href encerrava
        # a tag no regex e o link quebrado passava verde; `href=`
        # citado dentro do title inventava alvo e escondia o real.
        texto = ('<a title="antes > depois" href="docs/A.md">a</a> '
                 "<img alt='a > b' src='docs/B.png'> "
                 '<a title="href=docs/FANTASMA.md" href="docs/C.md">c</a> '
                 "<img alt='src=docs/FANTASMA.png' src='docs/D.png'> "
                 '<a data-href="docs/FANTASMA2.md" href="docs/E.md">e</a>')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.png", "docs/C.md",
                          "docs/D.png", "docs/E.md"])

    def test_srcset_e_source_sao_alvo(self):
        # Imagem responsiva escapava do checker: candidato de srcset
        # (img/source), de imagesrcset (preload em link) e src do
        # source quebrado passava verde. Descritor (1x/480w) não é
        # alvo, data-srcset/data-imagesrcset não são o atributo e
        # duplicado vale o primeiro, como no navegador.
        texto = ('<img src="docs/A.png" '
                 'srcset="docs/A.png 1x, docs/A@2x.png 2x"> '
                 '<picture><source srcset="docs/B.webp 480w,docs/C.webp">'
                 '<source src="docs/D.png"></picture> '
                 '<link rel="preload" as="image" '
                 'imagesrcset="docs/G.png 1x, docs/G@2x.png 2x"> '
                 '<img data-srcset="docs/FANTASMA.png 1x"> '
                 '<link data-imagesrcset="docs/FANTASMA2.png 1x"> '
                 '<img srcset="docs/E.png 1x" srcset="docs/F.png 1x"> '
                 '<link imagesrcset="docs/H.png 1x" '
                 'imagesrcset="docs/I.png 1x">')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.png", "docs/A.png", "docs/A@2x.png",
                          "docs/B.webp", "docs/C.webp", "docs/D.png",
                          "docs/E.png", "docs/G.png", "docs/G@2x.png",
                          "docs/H.png"])

    def test_midia_embutida_e_area_sao_alvo(self):
        # Só a/img/source eram lidos: vídeo/áudio/legenda local
        # quebrado (e o poster, e o href do mapa de imagem) passava
        # verde. data-src/data-poster não são o atributo e duplicado
        # vale o primeiro, como no navegador.
        texto = ('<video src="docs/V.mp4" poster="docs/P.png"></video> '
                 '<VIDEO SRC=docs/V2.webm></VIDEO> '
                 '<audio src="docs/A.mp3"></audio> '
                 '<track src="docs/T.vtt"> '
                 '<map><area href="docs/M.md"></map> '
                 '<video data-src="docs/FANTASMA.mp4" '
                 'data-poster="docs/FANTASMA.png"></video> '
                 '<video src="docs/V3.mp4" src="docs/FANTASMA2.mp4">'
                 '</video>')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.mp3", "docs/M.md", "docs/P.png",
                          "docs/T.vtt", "docs/V.mp4", "docs/V2.webm",
                          "docs/V3.mp4"])

    def test_recurso_embutido_e_alvo(self):
        # Irmão da mídia embutida: iframe/embed/object/script/link/
        # input escapavam de extrair_links — recurso local quebrado
        # embutido no doc passava verde. data-* não é o atributo e
        # duplicado vale o primeiro, como no navegador.
        texto = ('<iframe src="docs/I.html"></iframe> '
                 '<embed src="docs/E.pdf"> '
                 '<object data="docs/O.pdf"></object> '
                 '<script src="docs/S.js"></script> '
                 '<link rel="stylesheet" href="docs/L.css"> '
                 '<input type="image" src="docs/N.png"> '
                 '<IFRAME SRC=docs/I2.html></IFRAME> '
                 '<iframe data-src="docs/FANTASMA.html"></iframe> '
                 '<object data-x="docs/FANTASMA.pdf"></object> '
                 '<script src="docs/S2.js" src="docs/FANTASMA.js">'
                 '</script>')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/E.pdf", "docs/I.html", "docs/I2.html",
                          "docs/L.css", "docs/N.png", "docs/O.pdf",
                          "docs/S.js", "docs/S2.js"])

    def test_navegacao_citacao_e_svg_sao_alvo(self):
        # Irmão do recurso embutido: action/formaction (navegação),
        # cite (citação), href/xlink:href de use/image (SVG), src
        # de frame e as listas ping/archive escapavam de
        # extrair_links — destino local quebrado passava verde.
        # data-* não é o atributo e duplicado vale o primeiro,
        # como no navegador.
        texto = ('<form action="docs/F.html"></form> '
                 '<button formaction="docs/B.html">b</button> '
                 '<input type="submit" formaction="docs/N.html"> '
                 '<blockquote cite="docs/C.md">c</blockquote> '
                 '<q cite="docs/Q.md">q</q> '
                 '<del cite="docs/D.md">d</del> '
                 '<ins cite="docs/I.md">i</ins> '
                 '<svg><use href="docs/U.svg#icone"/>'
                 '<image xlink:href="docs/G.png"/></svg> '
                 '<frame src="docs/R.html"> '
                 '<a href="docs/A.md" '
                 'ping="docs/P1 docs/P2">a</a> '
                 '<object data="docs/O.pdf" '
                 'archive="docs/O1.jar docs/O2.jar"></object> '
                 '<form data-action="docs/FANTASMA.html"></form> '
                 '<blockquote data-cite="docs/FANTASMA.md">x'
                 '</blockquote> '
                 '<form action="docs/F2.html" '
                 'action="docs/FANTASMA2.html"></form>')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.html", "docs/C.md",
                          "docs/D.md", "docs/F.html", "docs/F2.html",
                          "docs/G.png", "docs/I.md", "docs/N.html",
                          "docs/O.pdf", "docs/O1.jar", "docs/O2.jar",
                          "docs/P1", "docs/P2", "docs/Q.md",
                          "docs/R.html", "docs/U.svg#icone"])

    def test_refresh_svg_e_legado_sao_alvo(self):
        # Irmão da navegação/citação/SVG: destino do refresh de
        # meta, href/xlink:href do SVG restante (feImage/mpath/
        # animate/set/script e o xlink de a), background,
        # longdesc, manifest, profile e applet/codebase
        # escapavam de extrair_links — alvo local quebrado
        # passava verde. Refresh sem url= é recarga da própria
        # página e meta comum não é alvo; data-* segue fora.
        texto = ('<meta http-equiv="refresh" '
                 'content="0; url=docs/M.html"> '
                 '<meta content="5, URL=\'docs/M2.html\'" '
                 'http-equiv="REFRESH"> '
                 '<meta http-equiv="refresh" content="30"> '
                 '<meta name="descricao" content="docs/FANTASMA.md"> '
                 '<svg><feImage href="docs/F.png"/>'
                 '<mpath xlink:href="docs/P.svg"/>'
                 '<animate href="docs/N.svg"/>'
                 '<set xlink:href="docs/S.svg"/>'
                 '<script href="docs/J.js"/></svg> '
                 '<a xlink:href="docs/A.md">a</a> '
                 '<body background="docs/BG.png">'
                 '<table background="docs/T.png">'
                 '<td background="docs/D.png">x</td>'
                 '<th background="docs/H.png">y</th></table> '
                 '<img src="docs/I.png" longdesc="docs/L.md"> '
                 '<frame src="docs/R.html" longdesc="docs/L2.md"> '
                 '<html manifest="docs/app.appcache">'
                 '<head profile="docs/P1.md docs/P2.md"></head> '
                 '<object data="docs/O.pdf" '
                 'codebase="docs/base/"></object> '
                 '<applet code="docs/A.class" '
                 'archive="docs/A1.jar, docs/A2.jar" '
                 'codebase="docs/applet/"></applet> '
                 '<body data-background="docs/FANTASMA.png">'
                 '<meta data-http-equiv="refresh" '
                 'content="0; url=docs/FANTASMA.html">')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.class", "docs/A.md", "docs/A1.jar",
                          "docs/A2.jar", "docs/BG.png", "docs/D.png",
                          "docs/F.png", "docs/H.png", "docs/I.png",
                          "docs/J.js", "docs/L.md", "docs/L2.md",
                          "docs/M.html", "docs/M2.html", "docs/N.svg",
                          "docs/O.pdf", "docs/P.svg", "docs/P1.md",
                          "docs/P2.md", "docs/R.html", "docs/S.svg",
                          "docs/T.png", "docs/app.appcache",
                          "docs/applet/", "docs/base/"])

    def test_referencia_svg_restante_e_alvo(self):
        # Irmão do animate/set/mpath já coberto: href/xlink:href
        # da animação (animateMotion/animateTransform/
        # animateColor/discard), do texto (textPath/altGlyph/
        # glyphRef/tref), de cursor/color-profile/font-face-uri
        # e dos modelos (pattern/linearGradient/radialGradient)
        # escapava de extrair_links — referência local quebrada
        # passava verde. data-* segue fora e duplicado vale o
        # primeiro, como no navegador.
        texto = ('<svg><animateMotion href="docs/AM.svg"/>'
                 '<animateTransform xlink:href="docs/AT.svg"/>'
                 '<animateColor href="docs/AC.svg"/>'
                 '<discard xlink:href="docs/DI.svg"/>'
                 '<textPath href="docs/TP.svg">x</textPath>'
                 '<altGlyph xlink:href="docs/AG.svg"/>'
                 '<glyphRef href="docs/GR.svg"/>'
                 '<tref xlink:href="docs/TR.svg"/>'
                 '<cursor href="docs/CU.cur"/>'
                 '<color-profile xlink:href="docs/CP.icc"/>'
                 '<font-face-uri href="docs/FF.woff"/>'
                 '<pattern xlink:href="docs/PA.svg"/>'
                 '<linearGradient href="docs/LG.svg"/>'
                 '<radialGradient xlink:href="docs/RG.svg"/>'
                 '<animateMotion data-href="docs/FANTASMA.svg"/>'
                 '<pattern href="docs/P1.svg" '
                 'href="docs/FANTASMA2.svg"/></svg>')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/AC.svg", "docs/AG.svg", "docs/AM.svg",
                          "docs/AT.svg", "docs/CP.icc", "docs/CU.cur",
                          "docs/DI.svg", "docs/FF.woff", "docs/GR.svg",
                          "docs/LG.svg", "docs/P1.svg", "docs/PA.svg",
                          "docs/RG.svg", "docs/TP.svg", "docs/TR.svg"])

    def test_legado_restante_e_alvo(self):
        # Resto da família legada já coberta (background de
        # body/table/td/th, longdesc de img/frame, applet):
        # background de thead/tbody/tfoot/tr, longdesc de
        # iframe, dynsrc/lowsrc de img, src de bgsound, action
        # de isindex, object de applet, pluginspage de embed,
        # classid de object e href/xlink:href de
        # definition-src/filter/hatch do SVG escapavam de
        # extrair_links — alvo local quebrado passava verde.
        # data-* segue fora e duplicado vale o primeiro.
        texto = ('<table><thead background="docs/TH.png"></thead>'
                 '<tbody background="docs/TB.png">'
                 '<tr background="docs/TR.png"><td>x</td></tr>'
                 '</tbody>'
                 '<tfoot background="docs/TF.png"></tfoot></table>'
                 '<iframe longdesc="docs/L.md"></iframe>'
                 '<img dynsrc="docs/V.mp4" lowsrc="docs/W.png">'
                 '<bgsound src="docs/S.mp3">'
                 '<isindex action="docs/F.html">'
                 '<applet object="docs/A.ser"></applet>'
                 '<embed pluginspage="docs/P.html">'
                 '<object classid="docs/O.class"></object>'
                 '<svg><definition-src href="docs/D.svg"/>'
                 '<filter xlink:href="docs/FI.svg"/>'
                 '<hatch href="docs/HA.svg"/></svg>'
                 '<tr data-background="docs/FANTASMA.png"></tr>'
                 '<div background="docs/FANTASMA2.png"></div>'
                 '<bgsound src="docs/P1.mp3" '
                 'src="docs/FANTASMA3.mp3">')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.ser", "docs/D.svg", "docs/F.html",
                          "docs/FI.svg", "docs/HA.svg", "docs/L.md",
                          "docs/O.class", "docs/P.html",
                          "docs/P1.mp3", "docs/S.mp3", "docs/TB.png",
                          "docs/TF.png", "docs/TH.png", "docs/TR.png",
                          "docs/V.mp4", "docs/W.png"])

    def test_href_mathml_e_alvo(self):
        # href/xlink:href em elemento MathML navega igual ao
        # <a>, src de <mglyph> e altimg de <math> buscam imagem:
        # destino local quebrado neles escapava de extrair_links
        # e passava verde. href em tag comum (<div>) não é link,
        # data-* segue fora e duplicado vale o primeiro.
        texto = ('<math href="docs/A.md" altimg="docs/B.png">'
                 '<mrow xlink:href="docs/C.md">'
                 '<mi href="docs/D.md">x</mi>'
                 '<mn data-href="docs/FANTASMA.md">1</mn>'
                 '<mglyph src="docs/E.png"/>'
                 '<annotation-xml href="docs/F.md"/>'
                 '</mrow></math>'
                 '<div href="docs/FANTASMA2.md">x</div>'
                 '<mi href="docs/P1.md" '
                 'href="docs/FANTASMA3.md">y</mi>')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/A.md", "docs/B.png", "docs/C.md",
                          "docs/D.md", "docs/E.png", "docs/F.md",
                          "docs/P1.md"])

    def test_base_href_resolve_alvo_relativo(self):
        # <base href> muda a resolução de todo alvo relativo e era
        # ignorado: A.md sob base sub/ era conferido no diretório
        # do doc (quebrado em sub/ passava verde) e sob base
        # externa virava arquivo local. Vale o primeiro base com
        # href; comentário/código/escape/data-href não são base,
        # base sem barra final é arquivo, ./.. são diretório e
        # absoluto/raiz/query/fragmento resolvem como no navegador.
        texto = ('<base href="sub/"><a href="A.md">a</a> [b](B.md) '
                 '<img srcset="C.png 1x">'
                 '<div style="background:url(D.png)"></div>')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["sub/A.md", "sub/B.md", "sub/C.png",
                          "sub/D.png"])
        casos = {
            '<base href="../"><a href="A.md">': ["../A.md"],
            '<base href=".."><a href="A.md">': ["../A.md"],
            '<base href="sub"><a href="A.md">': ["A.md"],
            '<base href="sub/pagina.html"><a href="A.md">':
                ["sub/A.md"],
            '<base href="."><a href="A.md">': ["./A.md"],
            '<base href="sub/.."><a href="A.md">': ["./A.md"],
            '<base href="/docs/sub/"><a href="A.md">'
            '<a href="/B.md">': ["/B.md", "/docs/sub/A.md"],
            '<base href="https://exemplo.com/docs/">'
            '<a href="A.md"><a href="/B.md">':
                ["https://exemplo.com/B.md",
                 "https://exemplo.com/docs/A.md"],
            '<base target="_blank"><base href="sub/">'
            '<base href="outra/"><a href="A.md">': ["sub/A.md"],
            '<base href=""><base href="sub/"><a href="A.md">':
                ["A.md"],
            '<!-- <base href="sub/"> --><a href="A.md">': ["A.md"],
            '`<base href="sub/">` <a href="A.md">': ["A.md"],
            r'\<base href="sub/"> <a href="A.md">': ["A.md"],
            '<base data-href="sub/"><a href="A.md">': ["A.md"],
            '<base href="sub/" href="outra/"><a href="A.md">':
                ["sub/A.md"],
        }
        for texto, esperado in casos.items():
            self.assertEqual(sorted(extrair_links(texto)), esperado,
                             texto)
        # Índice também resolve: sub/A.md não indexa docs/A.md,
        # ../docs/A.md a partir de docs/ indexa.
        self.assertEqual(
            alvos_do_indice('<base href="sub/"><a href="A.md">',
                            "docs"),
            {"sub/A.md"})
        self.assertEqual(
            alvos_do_indice('<base href="../docs/"><a href="A.md">',
                            "docs"),
            {"A.md"})

    def test_css_embutido_e_alvo(self):
        # url()/@import no atributo style (qualquer tag) e no
        # conteúdo de <style> escapavam de extrair_links — imagem,
        # fonte ou folha local quebrada só no CSS passava verde.
        # Comentário/string CSS, data-style, <style> não-CSS,
        # função do autor e style duplicado (vale o primeiro)
        # não inventam alvo.
        texto = ('<div style="background:url(docs/C.png)"></div>'
                 "<p style='background: URL( \"docs/C2.png\" )'>x</p>"
                 '<style>@import "docs/D.css";'
                 '.x{background:url(docs/E.png)}'
                 "@font-face{src:url('docs/F.woff2')}</style>"
                 "<style>@import url(docs/D2.css);</style>"
                 '<p style="content:\'url(docs/FANTASMA.png)\';'
                 '/* url(docs/F2.png) */">x</p>'
                 '<style>/* url(docs/F3.png) */'
                 '.x{content:"url(docs/F4.png)"}</style>'
                 '<div data-style="background:url(docs/F5.png)"></div>'
                 '<style type="text/plain">'
                 '.x{background:url(docs/F6.png)}</style>'
                 '<div style="background:url(docs/P1.png)" '
                 'style="background:url(docs/F7.png)"></div>'
                 '<div style="background:minha-url(docs/F8.png)">'
                 '</div>')
        self.assertEqual(sorted(extrair_links(texto)),
                         ["docs/C.png", "docs/C2.png", "docs/D.css",
                          "docs/D2.css", "docs/E.png", "docs/F.woff2",
                          "docs/P1.png"])

    def test_image_set_string_e_alvo(self):
        # Forma string de image-set()/image() no CSS embutido é a
        # mesma URL do url(...), só sem a função: imagem local
        # quebrada só nela passava verde. A string de
        # type("image/png") é o tipo, não alvo; função do autor,
        # comentário e string comum não inventam alvo.
        texto = ('<div style="background:image-set('
                 "'docs/A.png' 1x, 'docs/B.png' 2x)\"></div>"
                 '<div style="background:-webkit-image-set('
                 "'docs/C.png' 1x)\"></div>"
                 '<style>.x{background:image-set("docs/D.png" 1x, '
                 'url(docs/E.png) 2x)}</style>'
                 '<div style="background:image('
                 "'docs/F.png')\"></div>"
                 '<div style="background:image(ltr '
                 "'docs/G.png', red)\"></div>"
                 '<div style="background:image-set('
                 "'docs/H.png' 1x type('image/png'), "
                 "'docs/I.webp' type('image/webp'))\"></div>"
                 '<div style="background:image-set('
                 'linear-gradient(red,blue) 1x, '
                 "'docs/J.png' 2x)\"></div>"
                 '<div style="background:minha-image-set('
                 "'docs/FANTASMA.png' 1x)\"></div>"
                 '<style>/* image-set(\'docs/F2.png\' 1x) */</style>'
                 '<p style="content:\'image-set(docs/F3.png)\'">x</p>')
        self.assertEqual(
            sorted(extrair_links(texto)),
            ["docs/%s.png" % c for c in "ABCDEFGH"]
            + ["docs/I.webp", "docs/J.png"])

    def test_escape_css_e_o_caractere_codificado(self):
        # Escape CSS escapava da régua do CSS embutido:
        # url(docs/A\ B.png) sumia, url(docs/A\)B.png) cortava no
        # parêntese escapado, "docs/\41.css" virava docs/41.css e
        # \75rl(...)/@\69mport nem eram a função/regra — recurso
        # local quebrado assim passava verde. Espaço cru sem aspas
        # e barra+quebra seguem inválidos, sem inventar alvo.
        texto = (r'<div style="background:url(docs/A\ B.png)"></div>'
                 r'<div style="background:url(docs/A\)B.png)"></div>'
                 r'<div style="background:url(docs/C\2e png)"></div>'
                 r'<div style="background:\75rl(docs/D.png)"></div>'
                 r'<style>@\69mport "docs/\45.css";'
                 r".x{background:image\-set('docs/F.png' 1x)}</style>"
                 r'<div style="background:url(docs/FANTASMA.png '
                 r'1x)"></div>'
                 '<div style="background:url(docs/F2.png\\\n'
                 '1x)"></div>'
                 r'<div style="background:minha-\75rl(docs/F3.png)">'
                 '</div>')
        self.assertEqual(
            sorted(extrair_links(texto)),
            ["docs/A B.png", "docs/A)B.png", "docs/C.png",
             "docs/D.png", "docs/E.css", "docs/F.png"])

    def test_escape_no_destino_nao_fecha_o_link(self):
        # `\)`/`\>` escapados fechavam o link no extrator e o arquivo
        # real reprovava como quebrado, embora caminho_local_link já
        # desescape. Inline, ângulos e referência valem igual.
        texto = (r"[a](docs/A\).md) [b](<docs/B\>C.md>) [d][ref]"
                 "\n" r"[ref]: <docs/D\>E.md>")
        alvos = extrair_links(texto)
        self.assertEqual(sorted(caminho_local_link(a) for a in alvos),
                         ["docs/A).md", "docs/B>C.md", "docs/D>E.md"])

    def test_colchete_escapado_ou_sem_abertura_nao_e_link(self):
        # `](` sozinho não é link: sem `[` casado no parágrafo ou
        # com colchete escapado o CommonMark renderiza texto
        # literal, e o extrator inventava alvo quebrado de doc são.
        # Idem tag com `<` escapado. Barra escapada antes, texto
        # aninhado e imagem dentro de link seguem alvos de verdade.
        for texto in (r"\[x](docs/F.md)", r"[x\](docs/F.md)",
                      "texto ](docs/F.md)",
                      r"\<a href='docs/F.md'>x</a>"):
            self.assertEqual(extrair_links(texto), [], texto)
        texto = (r"\\[x](docs/A.md) [a [b] c](docs/B.md) "
                 r"[![alt](docs/i.png)](docs/C.md) "
                 r"\\<a href='docs/D.md'>d</a>")
        self.assertEqual(extrair_links(texto),
                         ["docs/A.md", "docs/B.md", "docs/i.png",
                          "docs/C.md", "docs/D.md"])

    def test_entidade_html_no_destino_e_o_caractere_renderizado(self):
        # `docs/A&amp;B.md` procurava o nome literal e
        # `docs/A&#35;B.md` era cortado no `#` da entidade
        # (`docs/A&`): arquivo real reprovava como quebrado.
        # Entidade inválida/sem `;` e `\&` escapado são literais;
        # esquema/fragmento de entidade são externos como o literal.
        texto = ('[a](docs/A&amp;B.md) [b](docs/B&#35;C.md) '
                 '<a href="docs/D&#63;E.md">d</a>')
        self.assertEqual(
            sorted(caminho_local_link(a) for a in extrair_links(texto)),
            ["docs/A&B.md", "docs/B#C.md", "docs/D?E.md"])
        self.assertEqual(caminho_local_link(r"docs/A\&amp;B.md"),
                         "docs/A&amp;B.md")
        self.assertEqual(caminho_local_link("docs/A&foo;B.md"),
                         "docs/A&foo;B.md")
        self.assertEqual(caminho_local_link("docs/A&ampB.md"),
                         "docs/A&ampB.md")
        for alvo in ("https&#58;//exemplo.com/a.md", "&#35;secao"):
            self.assertIsNone(caminho_local_link(alvo), alvo)
        # Travessia de entidade não escapa do confinamento ao repo.
        root = Path(__file__).resolve().parents[1]
        self.assertIs(
            destino_link_local(root, root, "..&#47;..&#47;etc/passwd"),
            False)
        self.assertEqual(
            destino_link_local(root, root, "docs&#47;README.md"),
            root / "docs" / "README.md")

    def test_alvo_externo_query_e_escape_nao_e_arquivo_quebrado(self):
        # Só http/https/mailto eram externos: tel:/data:/ftp: e
        # //host eram procurados como arquivo e reprovavam doc são.
        # Query (?plain=1) entrava no nome; escape CommonMark
        # (\(1\), \#) ficava literal e o arquivo real não era achado.
        for alvo in ("https://exemplo.com/a.md", "mailto:a@b.c",
                     "tel:+5571999999999", "data:text/plain,oi",
                     "ftp://exemplo.com/a.md", "//exemplo.com/a.md",
                     "#secao", "?plain=1"):
            self.assertIsNone(caminho_local_link(alvo), alvo)
        self.assertEqual(caminho_local_link("docs/A.md?plain=1#L10"),
                         "docs/A.md")
        self.assertEqual(caminho_local_link("docs/A.md#secao"),
                         "docs/A.md")
        self.assertEqual(caminho_local_link(r"docs/A\(1\).md"),
                         "docs/A(1).md")
        self.assertEqual(caminho_local_link(r"docs/A\#B.md"),
                         "docs/A#B.md")
        self.assertEqual(caminho_local_link("docs/A.md"), "docs/A.md")

    def test_file_e_drive_nao_sao_externos(self):
        # `file:` e letra de drive caíam na régua de esquema
        # qualquer e voltavam None (externo): path absoluto da
        # máquina (`file:///etc/passwd`, `C:/Users/...`) versionado
        # em doc passava verde em qualquer outro clone. São caminho
        # local e entram no confinamento; relativo resolve, rede
        # `file://host/...` não indexa o nome pelado.
        root = Path(__file__).resolve().parents[1]
        self.assertEqual(caminho_local_link("file:docs/README.md"),
                         "docs/README.md")
        self.assertEqual(
            destino_link_local(root, root, "file:docs/README.md"),
            root / "docs" / "README.md")
        for alvo in ("file:///etc/passwd", "file:/etc/passwd",
                     "FILE:///etc/passwd", "file&#58;///etc/passwd",
                     "file://host/docs/README.md",
                     "C:/Users/ordax/README.md",
                     r"C:\Users\ordax\README.md", "c:README.md"):
            destino = destino_link_local(root, root, alvo)
            self.assertIsNotNone(destino, alvo)
            self.assertFalse(destino and destino.exists(), alvo)
        self.assertNotIn(
            "FOO.md",
            alvos_do_indice(
                "[x](file://host/docs/FOO.md) "
                "[y](C:/x/docs/FOO.md)", "docs"))
        self.assertIsNone(caminho_local_link("https://exemplo.com/a.md"))

    def test_destino_confinado_ao_repo(self):
        # `md.parent / caminho` validava contra o filesystem da
        # máquina: /etc/passwd (idem %2fetc%2fpasswd) e sair-e-voltar
        # (../repo/README.md da raiz) aprovavam, enquanto /README.md
        # (raiz do repo) reprovava procurando na raiz do sistema.
        root = Path(__file__).resolve().parents[1]
        self.assertEqual(
            destino_link_local(root, root, "/README.md"),
            root / "README.md")
        self.assertEqual(
            destino_link_local(root, root / "docs", "../README.md"),
            root / "README.md")
        for alvo in ("/etc/passwd", "%2fetc%2fpasswd"):
            destino = destino_link_local(root, root, alvo)
            self.assertEqual(destino, root / "etc" / "passwd", alvo)
            self.assertFalse(destino.exists(), alvo)
        for alvo in ("../repo/README.md", "../../etc/passwd",
                     "%2e%2e/repo/README.md"):
            self.assertIs(
                destino_link_local(root, root, alvo), False, alvo)
        self.assertIsNone(destino_link_local(
            root, root, "https://example.com/A.md"))


class TestAncorasMarkdown(unittest.TestCase):
    def test_fragmento_para_secao_inexistente_nao_e_link_sao(self):
        # A conferência só exigia o arquivo existir: o fragmento era
        # cortado e GUIA.md#secao-que-nao-existe passava verde,
        # embora o clique não pouse em seção nenhuma no GitHub.
        texto = ("# Build canônico — v0 (candidato)\n\n"
                 "## Uso de `?ruas=1`\n\n"
                 "## Uso de `?ruas=1`\n\n"
                 "Título setext\n-------------\n\n"
                 "> ## Dentro de citação\n\n"
                 "```\n## Dentro de código\n```\n\n"
                 "<!-- ## Dentro de comentário -->\n\n"
                 '<a id="manual"></a> `<a id="exemplo"></a>`\n')
        self.assertEqual(
            ancoras_markdown(texto),
            {"build-canônico--v0-candidato", "uso-de-ruas1",
             "uso-de-ruas1-1", "título-setext", "dentro-de-citação",
             "manual"})
        # Fragmento decodifica; # escapado/de entidade no caminho é
        # nome de arquivo, não fragmento.
        self.assertEqual(fragmento_link("GUIA.md#se%C3%A7%C3%A3o"),
                         "seção")
        self.assertEqual(fragmento_link("#manual"), "manual")
        self.assertIsNone(fragmento_link(r"docs/A\#B.md"))
        self.assertIsNone(fragmento_link("docs/A&#35;B.md"))
        self.assertIsNone(fragmento_link("GUIA.md#"))
        self.assertIsNone(fragmento_link("GUIA.md"))

    def test_ancora_segue_o_slug_renderizado_do_github(self):
        # Setext é o parágrafo inteiro (só a última linha inventava
        # #continua e reprovava #titulo-continua), sublinhado em
        # blockquote também é título, repetido colide com slug já
        # sufixado na régua do slugger, e o slug nasce do texto
        # renderizado: referência vale o texto, autolink é texto e
        # `_` de ênfase é delimitador (o de foo_bar fica).
        self.assertEqual(
            ancoras_markdown("Titulo\ncontinua\n===\n\n"
                             "> Outro\n> segue\n> ---\n"),
            {"titulo-continua", "outro-segue"})
        self.assertEqual(
            ancoras_markdown("## Foo\n## Foo\n## Foo 1\n"),
            {"foo", "foo-1", "foo-1-1"})
        self.assertEqual(
            ancoras_markdown("## Foo 1\n## Foo\n## Foo\n"),
            {"foo-1", "foo", "foo-2"})
        self.assertEqual(
            ancoras_markdown("## [Guia][g] e ![Foto][]\n\n"
                             "## <https://example.com/guia>\n\n"
                             "## _Guia_ e foo_bar\n"),
            {"guia-e-foto", "httpsexamplecomguia",
             "guia-e-foo_bar"})
        # Imagem dentro de link (badge): uma passagem só deixava o
        # destino do link de fora no slug (`fotoguiamd`/`fotog`),
        # inventando âncora e reprovando a real.
        self.assertEqual(
            ancoras_markdown(
                "## [![Foto](img.png)](guia.md) Titulo\n\n"
                "## [![Foto][i]][g] Outro\n"),
            {"foto-titulo", "foto-outro"})
        # Sublinhado sem parágrafo acima é régua, não título.
        self.assertEqual(
            ancoras_markdown("paragrafo\n\n---\n\n- item\n---\n"),
            set())
        # Título ATX dentro de item de lista é título de verdade
        # (CommonMark: o conteúdo do item é bloco, e o GitHub ancora
        # igual ao de citação) — só a citação era despida, então
        # link são para a âncora reprovava como quebrado e o
        # repetido em lista perdia o sufixo do slugger. Código
        # indentado no item (5 espaços), tarefa e marcador longo
        # demais não são título e não inventam âncora.
        self.assertEqual(
            ancoras_markdown(
                "- # Na lista\n1. ## Numerada\n- - ### Aninhada\n"
                "> - #### Citada\n- > ##### Dentro\n"),
            {"na-lista", "numerada", "aninhada", "citada", "dentro"})
        self.assertEqual(
            ancoras_markdown("# Foo\n- # Foo\n"),
            {"foo", "foo-1"})
        self.assertEqual(
            ancoras_markdown(
                "-     # Codigo\n- [ ] # Tarefa\n"
                "1234567890. # Longo\n"),
            set())
        # Setext dentro de item idem: o sublinhado alinhado à
        # coluna de conteúdo fecha o parágrafo do item (simples,
        # numerado, aninhado e combinado com citação), inclusive
        # multilinha/lazy e tarefa. Só a última linha contava no
        # multilinha (`#continua`) e as demais nem ancoravam.
        # Sublinhado fora do item é régua, não título; alinhado
        # além de 3 espaços da coluna também não fecha setext.
        self.assertEqual(
            ancoras_markdown(
                "- Simples\n  ===\n"
                "1. Numerada\n   ---\n"
                "- - Aninhada\n    ===\n"
                "> - Citada\n>   ===\n"
                "- > Dentro\n  > ===\n"
                "- Titulo\n  continua\n  ===\n"
                "- Lazy\ncontinua\n  ===\n"
                "- [ ] Tarefa\n  ===\n"
                "> Preguicosa\ncontinua\n> ===\n"),
            {"simples", "numerada", "aninhada", "citada", "dentro",
             "titulo-continua", "lazy-continua", "tarefa",
             "preguicosa-continua"})
        self.assertEqual(
            ancoras_markdown(
                "- Item\n---\n\n"
                "- Longe\n      ===\n\n"
                "-     Codigo\n      ===\n"),
            set())
        # Front matter YAML inicial é metadado, não corpo: o fecho
        # `---` não é sublinhado setext das chaves e `id=` num
        # valor não é elemento — os dois inventavam âncora para
        # link quebrado passar verde. Sem chave YAML, com linha
        # em branco antes ou com `----`, segue título de verdade.
        self.assertEqual(
            ancoras_markdown(
                "---\ntitle: Guia Secreto\nauthor: Alguem\n"
                "html: '<a id=\"fantasma\"></a>'\n---\n# Real\n"),
            {"real"})
        self.assertEqual(
            ancoras_markdown(
                "\ufeff---\r\ntitle: Guia\r\n...\r\n# Real\r\n"),
            {"real"})
        self.assertEqual(
            ancoras_markdown("---\nTitulo Real\n---\n"),
            {"titulo-real"})
        self.assertEqual(
            ancoras_markdown("\n---\ntitle: Guia\n---\n"),
            {"title-guia"})
        self.assertEqual(
            ancoras_markdown("----\ntitle: Guia\n----\n"),
            {"title-guia"})

    def test_ancora_html_e_o_atributo_de_verdade(self):
        # `data-id=`/`xml:id=` casavam pelo \b e inventavam âncora
        # para link quebrado passar verde; valor sem aspas (que o
        # navegador lê igual) não contava e reprovava link são;
        # entidade no valor não decodificava; atributo repetido
        # valia os dois, embora o navegador fique com o primeiro.
        # `id=` citado dentro de outro atributo inventava âncora e
        # `>` entre aspas antes do `id` apagava a real; tag
        # escapada/fechamento não é elemento. `name=` fora de
        # `<a>` (div/img/form) também inventava âncora: fragmento
        # só resolve por `id=` ou `name=` de `<a>`.
        self.assertEqual(
            ancoras_markdown(
                '<div data-id="fantasma" xml:id="outro"></div>\n'
                '<a id=secao></a> <a id = secao-1></a>\n'
                '<a id="se&#231;ao"></a>\n'
                '<a id="primeiro" id="segundo" '
                'name="legado"></a>\n'
                '<a title="id=fantasma2">x</a> '
                "<a title=' name=\"fantasma3\" '>x</a>\n"
                '<a title="antes > depois" id="com-maior">x</a> '
                "<img alt='a > b' id='foto'>\n"
                '<div name="fantasma4"></div> '
                '<img name="fantasma5"> '
                '<form name="fantasma6"></form> '
                '<A NAME="legado-maiusculo"></A>\n'
                '\\<a id="escapada"></a> </a id="fechamento">\n'),
            {"secao", "secao-1", "seçao", "primeiro", "legado",
             "com-maior", "foto", "legado-maiusculo"})


class TestAlvosDoIndice(unittest.TestCase):
    def test_mencao_e_substring_nao_indexam(self):
        # A conferência era substring: doc novo STATUS.md passava
        # dentro de PROJECT_STATUS.md, pasta erf/ dentro de perf/ e
        # menção em prosa/código/comentário contava sem link nenhum.
        # Quem indexa é alvo de link normalizado; sub/FOO.md é outro
        # arquivo e não indexa docs/FOO.md.
        texto = ("| [`PROJECT_STATUS.md`](PROJECT_STATUS.md) |\n"
                 "menção a `STATUS.md` e a NOVO.md em prosa\n"
                 "<!-- [x](COMENTADO.md) -->\n"
                 "[a](./A.md) [b](../docs/B.md) [c](C.md#secao) "
                 "[d](sub/D.md) [e](https://example.com/E.md)")
        self.assertEqual(
            alvos_do_indice(texto, "docs"),
            {"PROJECT_STATUS.md", "A.md", "B.md", "C.md", "sub/D.md"})
        rel = "[`perf/`](perf/) [`camera/rel.json`](camera/rel.json)"
        self.assertEqual(alvos_do_indice(rel, "docs/reports"),
                         {"perf", "camera/rel.json"})
        # Raiz do repo também indexa: /docs/F.md a partir de docs/.
        self.assertEqual(
            alvos_do_indice("[f](/docs/F.md) [g](/README.md)", "docs"),
            {"F.md", "../README.md"})


class TestExtrairRevisoes(unittest.TestCase):
    def test_formas_da_revisao_normalizam(self):
        # Só \bB(\d+)\b era enxergado: R30B99/R30B.88 citados como
        # atuais passavam sem existir no catálogo (forma do próprio
        # catálogo é R30B.57; arquivo cita r30b57).
        texto = ("produção B30, autoria R30B.41, validação R30B56, "
                 "candidata salvador_lacerda_r30b57_x.blend, "
                 "histórica R30B08")
        self.assertEqual(extrair_revisoes(texto), {30, 41, 56, 57, 8})
        self.assertEqual(extrair_revisoes("atual R30B99 e R30B.88"),
                         {99, 88})
        self.assertEqual(extrair_revisoes("AB57 e B57a não são revisão"),
                         set())
        # Letra Unicode colada é letra colada igual: a fronteira só
        # conhecia ASCII e ÁB99/B98á inventavam revisão não citada.
        self.assertEqual(extrair_revisoes("ÁB99 e B98á não são revisão"),
                         set())

    def test_excecao_do_catalogo_e_so_a_b97(self):
        # A faixa antiga (40 <= b < 90) deixava B90/B99/B120 citados
        # como atuais passarem sem existir no catálogo; a exceção
        # declarada é só a B97 (outro dispositivo). Conhecida desde
        # B1 e a própria B97 seguem fora do erro.
        conhecidas = set(range(1, 58))
        self.assertEqual(
            revisoes_fora_do_catalogo(
                "atual R30B99, B90, B120, R30B.88 e B58", conhecidas),
            [58, 88, 90, 99, 120])
        self.assertEqual(
            revisoes_fora_do_catalogo(
                "produção B30, histórica R30B08, B97 em outro "
                "dispositivo", conhecidas),
            [])
        # O status é Markdown: entidade é o caractere renderizado e
        # R30B&#57;&#57;/&#66;88 citam B99/B88 fora do catálogo —
        # escapavam inteiras; conhecida em entidade segue conhecida.
        self.assertEqual(
            revisoes_fora_do_catalogo(
                "atual R30B&#57;&#57; e &#66;88", conhecidas),
            [88, 99])
        self.assertEqual(
            revisoes_fora_do_catalogo(
                "produção R30B&#51;&#48;", conhecidas),
            [])
        # Formatação invisível renderiza a revisão que se lê:
        # R30B\u200b99/B\ufeff88 escapavam do catálogo.
        self.assertEqual(
            revisoes_fora_do_catalogo(
                "atual R30B\u200b99, B\ufeff88 e R30B&#8203;77",
                conhecidas),
            [77, 88, 99])
        # Formatação partida no meio renderiza a revisão citada:
        # R30B**99**/B`88`/B[77](x)/B<em>66</em> escapavam inteiras
        # da conferência do catálogo.
        self.assertEqual(
            revisoes_fora_do_catalogo(
                "atual R30B**99**, B`88`, B[77](x) e B<em>66</em>",
                conhecidas),
            [66, 77, 88, 99])
        # Literal não cola nem cita: código inline, comentário,
        # definição de referência, atributo e entidade de asterisco
        # não inventam revisão; conhecida partida segue conhecida.
        self.assertEqual(
            revisoes_fora_do_catalogo(
                "`B**99**` <!-- B88 -->\n\n[x]: B77\n\n"
                "<span title='B66'>ok</span> B&#42;&#42;55&#42;&#42; "
                "e produção R30B**30**",
                conhecidas),
            [])

    def test_catalogo_duplicado_ou_malformado_reprova(self):
        # A leitura era json.loads cru: "revisions"/"revision"
        # duplicada fazia a última vencer e inventava B999 conhecida
        # (citar B999 passava verde); forma malformada crashava com
        # AttributeError/TypeError em vez de reprovar nomeado.
        valido = ('{"revisions":[{"revision":"R30B.30"},'
                  '{"revision":null},{"revision":"R30B57"}]}')
        self.assertEqual(revisoes_conhecidas_catalogo(valido), {30, 57})
        # No JSON a forma é texto cru: entidade não inventa conhecida
        # (decodificar é régua do status Markdown, não do catálogo).
        self.assertEqual(
            revisoes_conhecidas_catalogo(
                '{"revisions":[{"revision":"R30B&#57;&#57;"}]}'),
            set())
        for texto in (
                '{"revisions":[{"revision":"R30B30"}],'
                '"revisions":[{"revision":"R30B999"}]}',
                '{"revisions":[{"revision":"R30B30",'
                '"revision":"R30B999"}]}',
                '{"revisions":"R30B999"}',
                '{"revisions":[42]}',
                '{"revisions":[{"revision":999}]}',
                '[]',
                '{}'):
            with self.assertRaises(ValueError, msg=texto):
                revisoes_conhecidas_catalogo(texto)


class TestArquivosMarkdown(unittest.TestCase):
    def test_extensao_maiuscula_e_markdown(self):
        # O inventário era glob("**/*.md"), sensível a caixa no
        # Linux: docs/GUIA.MD escapava de link/flag/frase e do
        # índice. A extensão longa idem: GUIA.markdown/NOTA.mdown
        # renderizam como Markdown no GitHub e seguiam fora.
        # node_modules/.git seguem fora, .md.bak/.markdown.bak não
        # contam e o recorte do índice é só o nível de docs/.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for rel in ("docs/GUIA.MD", "docs/ok.md", "docs/sub/NOTA.Md",
                        "README.MD", "docs/velho.md.bak",
                        "docs/GUIA.markdown", "docs/sub/NOTA.mdown",
                        "docs/velho.markdown.bak",
                        "node_modules/pacote.MD", ".git/interno.md"):
                caminho = root / rel
                caminho.parent.mkdir(parents=True, exist_ok=True)
                caminho.write_text("x")
            self.assertEqual(
                [str(p.relative_to(root)) for p in arquivos_markdown(root)],
                ["README.MD", "docs/GUIA.MD", "docs/GUIA.markdown",
                 "docs/ok.md", "docs/sub/NOTA.Md",
                 "docs/sub/NOTA.mdown"])
            self.assertEqual(
                [p.name for p in arquivos_markdown(
                    root / "docs", recursivo=False)],
                ["GUIA.MD", "GUIA.markdown", "ok.md"])
            self.assertEqual(
                arquivos_markdown(root / "ausente"), [])

    def test_codigo_parametros_caixa_e_dotfile_contam(self):
        # O inventário era glob("src/**/*.*") + glob("*.html") com
        # filtro sensível a caixa: parâmetro lido em src/novo.JS ou
        # LAB.HTML escapava da tabela e da flag fantasma, e
        # src/.oculto.js nem entrava no glob. .js.bak não é código,
        # node_modules segue fora e HTML de subpasta do lab (fora
        # de src/) não é entrypoint.
        with tempfile.TemporaryDirectory() as tmp:
            lab = Path(tmp)
            for rel, parametro in (
                    ("src/main.js", "main"), ("src/novo.JS", "novo"),
                    ("src/.oculto.js", "oculto"),
                    ("src/sub/modulo.MJS", "modulo"),
                    ("src/pagina.HTML", "pagina"),
                    ("src/velho.js.bak", "velho"),
                    ("src/node_modules/pacote.js", "pacote"),
                    ("index.html", "index"), ("LAB.HTML", "lab"),
                    ("outro/lab.html", "outro")):
                caminho = lab / rel
                caminho.parent.mkdir(parents=True, exist_ok=True)
                caminho.write_text(
                    "new URLSearchParams(location.search)"
                    f".get('{parametro}')")
            arquivos = arquivos_codigo_parametros(lab)
            self.assertEqual(
                [str(p.relative_to(lab)) for p in arquivos],
                ["LAB.HTML", "index.html", "src/.oculto.js",
                 "src/main.js", "src/novo.JS", "src/pagina.HTML",
                 "src/sub/modulo.MJS"])
            parametros = set()
            for p in arquivos:
                parametros |= extrair_parametros(p.read_text())
            self.assertEqual(
                parametros,
                {"lab", "index", "oculto", "main", "novo",
                 "pagina", "modulo"})
            self.assertEqual(
                arquivos_codigo_parametros(lab / "ausente"), [])


class TestCatalogoScripts(unittest.TestCase):
    def test_caixa_e_ponto_no_nome_contam_inteiros(self):
        # O inventário era glob("*.mjs") e a menção [\w-]+\.mjs: o
        # Node roda test-novo.MJS e o agregador o descobre, mas ele
        # escapava do catálogo; citar foo.test-novo.mjs catalogava
        # test-novo.mjs por substring, e o real
        # test-ponto.final.mjs virava o fantasma final.mjs.
        with tempfile.TemporaryDirectory() as tmp:
            pasta = Path(tmp)
            for nome in ("validate.mjs", "test-novo.MJS",
                         "test-ponto.final.mjs", "README.md",
                         "velho.mjs.bak",
                         # Extensão irmã da régua ehScriptNode do
                         # agregador/manifesto: .js/.cjs rodam igual
                         # e escapavam do catálogo só-.mjs.
                         "test-novo.js", "smoke-novo.cjs",
                         "test-outro.JS", "velho.js.bak", ".js"):
                (pasta / nome).write_text("x")
            (pasta / "sub").mkdir()
            (pasta / "sub" / "interno.mjs").write_text("x")
            self.assertEqual(
                scripts_no_disco(pasta),
                {"validate.mjs", "test-novo.MJS",
                 "test-ponto.final.mjs", "test-novo.js",
                 "smoke-novo.cjs", "test-outro.JS"})
            self.assertEqual(scripts_no_disco(pasta / "ausente"), set())
        catalogo = (
            "`validate.mjs` `node scripts/test-novo.MJS` "
            "`./test-ponto.final.mjs` "
            "`prototypes/threejs-water-lab/scripts/validate.mjs` "
            "`test-novo.js` `scripts/smoke-novo.cjs` "
            "`test-outro.JS` `test-novo.js.bak`")
        self.assertEqual(
            scripts_mencionados(catalogo),
            {"validate.mjs", "test-novo.MJS",
             "test-ponto.final.mjs", "test-novo.js",
             "smoke-novo.cjs", "test-outro.JS"})
        # .js/.cjs pelado fora de test-/smoke- é prosa de módulo
        # de src/ ou da biblioteca, não script da pasta: não
        # vira fantasma. Com prefixo de pasta declarado, conta.
        self.assertEqual(
            scripts_mencionados(
                "`traffic.js` `Three.js` `validate.js` "
                "`scripts/validate.js` `./ajuda.cjs`"),
            {"validate.js", "ajuda.cjs"})
        # Outro arquivo não cataloga o daqui, e placeholder não
        # inventa menção.
        self.assertEqual(
            scripts_mencionados(
                "`foo.test-novo.mjs` `outra-pasta/test-novo.mjs` "
                "`test-*.mjs` `test-<nome>.mjs` `.mjs`"),
            {"foo.test-novo.mjs"})
        # Sufixo colado é outro arquivo: citar só o backup/texto
        # não cataloga o script. Ponto de frase, âncora e query
        # seguem citando o script de verdade.
        self.assertEqual(
            scripts_mencionados(
                "`test-novo.mjs.bak` `scripts/test-novo.mjs.txt` "
                "`test-novo.mjs/sub`"),
            set())
        self.assertEqual(
            scripts_mencionados(
                "rode test-novo.mjs. [x](test-novo.mjs#secao) "
                "[y](test-novo.mjs?v=1)"),
            {"test-novo.mjs"})
        # Separador Windows é separador igual: outra pasta e
        # sufixo com `\` não catalogam; prefixo declarado com
        # `\` cita o mesmo arquivo.
        self.assertEqual(
            scripts_mencionados(
                r"`outra-pasta\test-novo.mjs` "
                r"`test-novo.mjs\sub`"),
            set())
        self.assertEqual(
            scripts_mencionados(
                r"`scripts\test-novo.mjs` "
                r"`prototypes\threejs-water-lab\scripts\validate.mjs`"),
            {"test-novo.mjs", "validate.mjs"})
        # Menção só em comentário HTML não renderiza e não
        # cataloga; marcador citado em código é texto visível e
        # não engole a menção real ao lado nem a do bloco cercado.
        self.assertEqual(
            scripts_mencionados(
                "<!-- test-novo.mjs -->\n"
                "<!--\nvalidate.mjs\n-->"),
            set())
        self.assertEqual(
            scripts_mencionados(
                "`<!--` `test-novo.mjs`\n"
                "```\n<!-- validate.mjs -->\n```"),
            {"test-novo.mjs", "validate.mjs"})
        # Definição de referência não renderiza: destino/título
        # (inclusive comentário `[//]: # (...)`) não catalogam.
        # Texto do link, nota de rodapé e código seguem citando.
        self.assertEqual(
            scripts_mencionados(
                "[//]: # (test-novo.mjs)\n"
                "[x]: validate.mjs\n"
                "[y]: /alvo \"outro.mjs\"\n"
                "[z]:\n  quarto.mjs\n"
                "> [w]: quinto.mjs"),
            set())
        self.assertEqual(
            scripts_mencionados(
                "[test-novo.mjs][x]\n\n[x]: /alvo\n"
                "[^1]: validate.mjs\n"
                "```\n[//]: # (outro.mjs)\n```"),
            {"test-novo.mjs", "validate.mjs", "outro.mjs"})
        # Formatação invisível no nome renderiza o script
        # citado: `test-\u200bnovo.mjs` extraía só o fantasma
        # `novo.mjs` e o real ficava fora do catálogo.
        self.assertEqual(
            scripts_mencionados("`test-\u200bnovo.mjs`"),
            {"test-novo.mjs"})
        # Entidade HTML no nome idem: na prosa lê o script
        # citado (extraía o fantasma `ovo.mjs`), e sufixo/pasta
        # por entidade não catalogam outro arquivo. Em código a
        # entidade é literal e não inventa menção; escape de
        # nome na prosa lê o nome, entidade escapada não.
        self.assertEqual(
            scripts_mencionados(
                "test-&#110;ovo.mjs test-novo&#46;mjs "
                "scripts&#47;validate.mjs test\\-quarto.mjs"),
            {"test-novo.mjs", "validate.mjs", "test-quarto.mjs"})
        self.assertEqual(
            scripts_mencionados(
                "outra&#47;test-novo.mjs test-novo.mjs&#46;bak "
                "test-novo.mjs&#47;sub outra\\/quinto.mjs"),
            set())
        self.assertEqual(
            scripts_mencionados(
                "`test-&#110;ovo.mjs`\n"
                "```\nvalidate-&#110;ovo.mjs\n```\n"
                "    outro-&#110;ovo.mjs\n"
                "test-\\&#110;ovo.mjs"),
            set())
        # Formatação inline partida no meio do nome renderiza o
        # script citado (mesma régua de flag/tabela): a extração
        # crua não via menção nenhuma. Em código o marcador é
        # literal e não inventa menção; sufixo/pasta/destino
        # partidos seguem outro arquivo.
        self.assertEqual(
            scripts_mencionados(
                "test-**novo**.mjs test-*outro*.mjs "
                "test-~~terceiro~~.mjs test-<em>quarto</em>.mjs "
                "test-[quinto](x).mjs test-`sexto`.mjs "
                "scripts/test-**setimo**.mjs"),
            {"test-novo.mjs", "test-outro.mjs",
             "test-terceiro.mjs", "test-quarto.mjs",
             "test-quinto.mjs", "test-sexto.mjs",
             "test-setimo.mjs"})
        self.assertEqual(
            scripts_mencionados(
                "`test-**novo**.mjs`\n"
                "```\ntest-**outro**.mjs\n```\n"
                "    test-**terceiro**.mjs\n"
                "test-**quarto**.mjs.bak "
                "outra/test-**quinto**.mjs "
                "[x](test-**sexto**.mjs)"),
            set())

    def test_categorias_do_catalogo_conferem(self):
        # Total e mencionados conferiam contra o disco, mas a
        # verdade por categoria não: cabeçalho (999) com 2 itens,
        # parentético da introdução divergente e script listado
        # duas vezes passavam verdes (a introdução real já
        # declarou 6 gates/núcleos para 7 listados).
        sao = (
            "**3 scripts `.mjs`** além do README "
            "(2 testes; 1 outros).\n\n"
            "## Catálogo por categoria\n\n"
            "### Testes (2)\n- `test-a.mjs`\n- `test-b.js`\n\n"
            "### Outros (1)\n- `smoke-c.cjs`\n")
        self.assertEqual(erros_catalogo_categorias(sao), [])
        divergente = (
            "**3 scripts `.mjs`** além do README "
            "(2 testes; 9 outros).\n\n"
            "## Catálogo por categoria\n\n"
            "### Testes (999)\n- `test-a.mjs`\n- `test-a.mjs`\n\n"
            "### Outros (1)\n- `smoke-c.cjs`\n")
        erros = erros_catalogo_categorias(divergente)
        self.assertTrue(any("declarada=999 itens=2" in e
                            for e in erros), erros)
        self.assertTrue(any("listado duas vezes" in e
                            for e in erros), erros)
        self.assertTrue(any("introdução=[2, 9]" in e
                            for e in erros), erros)
        # Sem seção/parentético reprova nomeado, não passa calado.
        self.assertTrue(erros_catalogo_categorias("# scripts\n"))
        # Script citado só na prosa, fora de qualquer categoria:
        # total e mencionados conferem, mas a soma das categorias
        # (2) é menor que o total declarado (3) — passava verde.
        fora = (
            "**3 scripts `.mjs`** (1 testes; 1 outros). "
            "Ver `smoke-c.cjs`.\n\n"
            "## Catálogo por categoria\n\n"
            "### Testes (1)\n- `test-a.mjs`\n\n"
            "### Outros (1)\n- `test-b.js`\n")
        erros = erros_catalogo_categorias(fora)
        self.assertTrue(any("categorias=2 total=3" in e
                            for e in erros), erros)
        # Parentético da introdução duplicado contraditório:
        # só o primeiro era lido e o segundo passava verde.
        duplicado = sao.replace(
            "(2 testes; 1 outros)",
            "(2 testes; 1 outros) (999 testes; 888 outros)")
        erros = erros_catalogo_categorias(duplicado)
        self.assertTrue(any("exatamente um parentético" in e
                            for e in erros), erros)
        # Duplicidade só era vista na forma canônica do item:
        # o mesmo script listado de novo com outro marcador,
        # indentado, sem crase, com prefixo/link, antes da
        # primeira categoria ou numa segunda seção do catálogo
        # renderizava listado duas vezes e passava verde.
        for dup in ("* `test-a.mjs`\n", "+ `test-a.mjs`\n",
                    "1. `test-a.mjs`\n", "  - `test-a.mjs`\n",
                    "- test-a.mjs\n", "- ``test-a.mjs``\n",
                    "- `scripts/test-a.mjs`\n",
                    "- [`test-a.mjs`](test-a.mjs)\n"):
            erros = erros_catalogo_categorias(sao + dup)
            self.assertTrue(any("listado duas vezes" in e
                                for e in erros), (dup, erros))
        # Nome partido pela formatação da prosa renderiza o
        # script listado de novo, mas a extração crua não via
        # item: duplicidade invisível com cabeçalho/soma/
        # introdução conferindo (a menção já lia o renderizado).
        for dup in ("- test-**a**.mjs\n", "- test-`a`.mjs\n",
                    "- test-<em>a</em>.mjs\n",
                    "- test-&#97;.mjs\n", "- test-a&#46;mjs\n",
                    "- test-\u200ba.mjs\n", "- test-a\\.mjs\n",
                    "- scripts/test-**a**.mjs\n"):
            erros = erros_catalogo_categorias(sao + dup)
            self.assertTrue(any("listado duas vezes" in e
                                for e in erros), (dup, erros))
        # Entidade em código ou escapada é literal, sufixo .bak
        # e outra pasta são outro arquivo: não inventam item.
        for controle in ("- `test-&#97;.mjs`\n",
                         "- test-\\&#97;.mjs\n",
                         "- test-a.mjs.bak\n",
                         "- outra/test-**a**.mjs\n"):
            self.assertEqual(
                erros_catalogo_categorias(sao + controle), [],
                controle)
        # Forma renderizada como item único segue sã.
        self.assertEqual(erros_catalogo_categorias(
            sao.replace("- `test-a.mjs`", "- test-**a**.mjs")), [])
        erros = erros_catalogo_categorias(sao.replace(
            "### Testes", "- `test-a.mjs`\n### Testes"))
        self.assertTrue(any("fora de categoria" in e
                            for e in erros), erros)
        erros = erros_catalogo_categorias(
            sao + "\n## Catálogo por categoria\n"
                  "### Testes (1)\n- `test-a.mjs`\n")
        self.assertTrue(any("exatamente uma seção" in e
                            for e in erros), erros)
        # Forma alternativa como item único segue sã, e
        # fechamento ATX é o mesmo título.
        alt = sao.replace("- `test-a.mjs`", "* test-a.mjs")
        alt = alt.replace("- `smoke-c.cjs`",
                          "1. `scripts/smoke-c.cjs`")
        alt = alt.replace("## Catálogo por categoria",
                          "## Catálogo por categoria ##")
        alt = alt.replace("### Testes (2)", "### Testes (2) ###")
        self.assertEqual(erros_catalogo_categorias(alt), [])

    def test_contagem_declarada_sem_verdade_duplicada(self):
        # A leitura era re.search da primeira ocorrência:
        # declaração contraditória depois da certa passava verde,
        # e declaração só invisível (comentário/cerca/definição)
        # contava sem renderizar no catálogo.
        self.assertEqual(
            contagem_scripts_declarada(
                "pasta: **200 scripts `.mjs`** além do README"),
            (200, []))
        valor, erros = contagem_scripts_declarada(
            "**200 scripts `.mjs`**\n\n**999 scripts `.mjs`**")
        self.assertIsNone(valor)
        self.assertEqual(len(erros), 1)
        self.assertIn("[200, 999]", erros[0])
        for invisivel in (
                "<!-- **200 scripts `.mjs`** -->",
                "```\n**200 scripts `.mjs`**\n```",
                "\n    **200 scripts `.mjs`**\n",
                "[//]: # (**200 scripts `.mjs`**)"):
            valor, erros = contagem_scripts_declarada(invisivel)
            self.assertIsNone(valor, invisivel)
            self.assertEqual(len(erros), 1, invisivel)
        # Invisível certa não esconde a renderizada errada: quem
        # vale é a que aparece, e ela reprova contra o disco.
        self.assertEqual(
            contagem_scripts_declarada(
                "<!-- **200 scripts `.mjs`** -->\n"
                "**999 scripts `.mjs`**"),
            (999, []))
        # Formatação que renderiza o mesmo negrito conta igual,
        # inclusive como segunda verdade contraditória.
        self.assertEqual(
            contagem_scripts_declarada("__200 scripts .mjs__"),
            (200, []))
        self.assertEqual(
            contagem_scripts_declarada(
                "**&#50;00 scripts `.mjs`**"),
            (200, []))
        valor, erros = contagem_scripts_declarada(
            "**200 scripts `.mjs`** e __999 scripts .mjs__")
        self.assertIsNone(valor)
        self.assertIn("[200, 999]", erros[0])
        # Marcador citado em código inline é texto visível e não
        # engole a declaração real ao lado.
        self.assertEqual(
            contagem_scripts_declarada(
                "`<!--` **200 scripts `.mjs`**"),
            (200, []))
        # Formatação invisível no número renderiza a declaração
        # que se lê: `**2\u200b00 scripts**` não era declaração
        # nenhuma para a leitura crua.
        self.assertEqual(
            contagem_scripts_declarada(
                "**2\u200b00 scripts `.mjs`**"),
            (200, []))
        self.assertEqual(
            contagem_scripts_declarada(
                "**2&#8203;00 scripts `.mjs`**"),
            (200, []))
        # A mesma declaração renderizada sem a extensão, com a
        # extensão em caixa alta (o inventário aceita `.MJS`),
        # com pontuação dentro do negrito ou com só o número em
        # negrito também é segunda verdade contraditória: a
        # leitura exigia `scripts .mjs` exato dentro do marcador
        # e todas passavam verdes ao lado da certa.
        for segunda in (
                "**999 scripts**",
                "**999 scripts .MJS**",
                "**999 Scripts .mjs**",
                "**999 scripts .mjs!**",
                # Pontuação dentro do negrito não é só `.`/`!`:
                # dois-pontos/vírgula/interrogação/fecha-parênteses
                # renderizam a mesma declaração e escapavam.
                "**999 scripts .mjs:**",
                "**999 scripts .mjs,**",
                "**999 scripts .mjs?**",
                "**999 scripts:**",
                "**999** scripts .mjs",
                # Número só em negrito sem a extensão idem: a
                # forma inteira sem extensão já contava.
                "**999** scripts",
                # Extensão irmã idem: o inventário conta
                # .js/.cjs, então a declaração nessas formas é
                # segunda verdade igual.
                "**999 scripts `.js`**",
                "**999 scripts .cjs**",
                "**999** scripts .js"):
            valor, erros = contagem_scripts_declarada(
                "**200 scripts `.mjs`** e " + segunda)
            self.assertIsNone(valor, segunda)
            self.assertIn("[200, 999]", erros[0], segunda)
        # Formato citado em código inline é texto literal, não
        # declaração: não inventa duplicada ao lado da real.
        self.assertEqual(
            contagem_scripts_declarada(
                "**200 scripts `.mjs`** "
                "(formato: `**999 scripts .mjs**`)"),
            (200, []))


class TestFrasesProibidas(unittest.TestCase):
    def test_frase_renderizada_nao_escapa_por_formatacao(self):
        # A conferência era substring no Markdown cru: a frase
        # morta renderizada com negrito/entidade/escape/quebra
        # passava verde como estado atual, e frase só em
        # comentário HTML (invisível) reprovava doc são.
        for texto in (
                "Modelagem atual: B40",
                "Modelagem atual: **B40**",
                "Modelagem atual&#58; B40",
                r"Modelagem atual\: B40",
                "Modelagem atual:\nB40",
                "> Modelagem atual:\n> B40",
                "[Modelagem atual:](x.md) B40",
                "Modelagem atual: <b>B40</b>",
                # Comentário HTML inline é invisível e não separa:
                # `B<!--x-->40` lê B40, mas a remoção com espaços
                # quebrava a frase e ela escapava.
                "Modelagem atual: B<!--x-->40",
                "Modelagem atual<!--x-->: B40",
                # <br>/<hr> é quebra renderizada, não cola as
                # metades: sem espaço ao redor a frase escapava.
                "Modelagem atual:<br>B40",
                "Modelagem atual:<BR/>B40",
                "Modelagem atual:<hr>B40",
                "Modelagem atual: `B40`"):
            self.assertEqual(
                frases_proibidas(texto), ["Modelagem atual: B40"],
                texto)
        self.assertEqual(
            frases_proibidas("rode `git apply  docs/patches`"),
            ["git apply docs/patches"])
        self.assertEqual(
            frases_proibidas("```\ngit apply docs/patches\n```"),
            ["git apply docs/patches"])
        self.assertEqual(
            frases_proibidas("(praia,&nbsp;cais, oceano)"),
            ["(praia, cais, oceano)"])
        self.assertEqual(frases_proibidas("?orla&#61;1"), ["?orla="])
        # Formatação invisível dentro da frase não aparece para
        # o leitor e não esconde a frase morta.
        for texto in ("Modelagem atual: B\u200b40",
                      "Modelagem atual: B&#8203;40"):
            self.assertEqual(
                frases_proibidas(texto), ["Modelagem atual: B40"],
                texto)
        # Invisível não conta; literal em código não inventa;
        # parágrafo novo não cola as duas metades.
        for texto in (
                "<!-- Modelagem atual: B40 -->",
                # Comentário em linha própria separa os parágrafos:
                # não cola as metades.
                "Modelagem atual:\n<!--x-->\nB40",
                # Marcador em código inline é literal visível.
                "Modelagem atual: B`<!--x-->`40",
                '[x]: y.md "Modelagem atual: B40"',
                "Modelagem atual:\n\nB40",
                "```\nModelagem atual&#58; B40\n```",
                "`Modelagem atual&#58; B40`",
                # <br> escapado/entidade é texto literal visível,
                # não quebra: não inventa a frase.
                r"Modelagem atual:\<br>B40",
                "Modelagem atual:&lt;br&gt;B40",
                "```\ngit apply\ndocs/patches\n```",
                "Modelagem atual: B57, candidata"):
            self.assertEqual(frases_proibidas(texto), [], texto)


if __name__ == "__main__":
    unittest.main()
