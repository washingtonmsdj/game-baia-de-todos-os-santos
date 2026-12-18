import json, sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/runtime"))
from validar_contratos import validar, carregar_json_estrito

class TestValidarContratos(unittest.TestCase):
    def test_campo_obrigatorio_ausente_reprova(self):
        erros = []
        validar({"area_id": "x"}, {"type": "object", "required": ["schema", "area_id"]},
                {}, "production.json", erros)
        self.assertTrue(any("schema" in e for e in erros), erros)
    def test_keyword_desconhecida_reprova(self):
        erros = []
        validar("a", {"type": "string", "allOf": []}, {}, "x", erros)
        self.assertTrue(erros)
    def test_documento_valido_passa(self):
        erros = []
        validar({"a": [1, 2]}, {"type": "object", "required": ["a"],
                "properties": {"a": {"type": "array", "uniqueItems": True,
                                     "items": {"type": "integer", "minimum": 0}}}},
                {}, "x", erros)
        self.assertEqual(erros, [])
    def test_additional_properties_schema_governa_extras(self):
        # staging de production.json: extras têm de ser texto relativo.
        schema = {"type": "object",
                  "properties": {"city": {"type": "string"}},
                  "additionalProperties": {"type": "string"}}
        erros = []
        validar({"city": "x", "extra": 42}, schema, schema, "staging", erros)
        self.assertTrue(erros)
        erros = []
        validar({"city": "x", "extra": "y"}, schema, schema, "staging", erros)
        self.assertEqual(erros, [])
    def test_ref_com_keyword_irma_nao_e_ignorado(self):
        schema = {"$ref": "#/$defs/s", "type": "integer",
                  "$defs": {"s": {"type": "string"}}}
        erros = []
        validar("texto", schema, schema, "x", erros)
        self.assertTrue(erros)
    def test_format_date_exige_data_real(self):
        erros = []
        validar("2026-99-99", {"type": "string", "format": "date"}, {}, "x", erros)
        self.assertTrue(erros)
    def test_numero_nao_finito_reprova(self):
        erros = []
        validar(float("nan"), {"type": "number", "minimum": 0}, {}, "x", erros)
        self.assertTrue(erros)
    def test_json_estrito_rejeita_nan_e_chave_duplicada(self):
        for texto in ('{"a": NaN}', '{"a": Infinity}', '{"a": 1, "a": 2}'):
            with self.assertRaises(ValueError, msg=texto):
                carregar_json_estrito(texto)
        self.assertEqual(carregar_json_estrito('{"a": 1}'), {"a": 1})
    def test_json_estrito_rejeita_overflow_para_infinito(self):
        # 1e999 não passa por parse_constant: float() transborda p/ inf.
        for texto in ('{"a": 1e999}', '{"a": -1e999}'):
            with self.assertRaises(ValueError, msg=texto):
                carregar_json_estrito(texto)
    def test_json_estrito_rejeita_inteiro_gigante_e_aninhamento_absurdo(self):
        # Literal inteiro 10**400 não passa por parse_float: o gate lia
        # int finito, o JSON.parse do runtime lê Infinity, e
        # math.isfinite(int) rio abaixo lançava OverflowError.
        for texto in ('{"a": 1' + '0' * 400 + '}',
                      '{"a": -1' + '0' * 400 + '}'):
            with self.assertRaises(ValueError, msg=texto[:24]):
                carregar_json_estrito(texto)
        # Inteiro grande mas representável segue válido (OSM id, bytes).
        self.assertEqual(carregar_json_estrito('{"a": 1426173139}'),
                         {"a": 1426173139})
        # Aninhamento absurdo: RecursionError vira ValueError nomeado,
        # que é o que os gates capturam para reprovar.
        with self.assertRaises(ValueError):
            carregar_json_estrito('[' * 20000 + ']' * 20000)
    def test_bool_nao_e_numero_em_const_enum_e_unique(self):
        for inst, schema in ((True, {"const": 1}), (1, {"const": True}),
                             (True, {"enum": [1]}), (1, {"enum": [True]}),
                             ({"a": True}, {"const": {"a": 1}})):
            erros = []
            validar(inst, schema, schema, "x", erros)
            self.assertTrue(erros, (inst, schema))
        # 1 e 1.0 são o mesmo número JSON: const passa, unique reprova.
        erros = []
        validar(1.0, {"const": 1}, {}, "x", erros)
        self.assertEqual(erros, [])
        for inst in ([1, 1.0], [{"a": 1}, {"a": 1.0}]):
            erros = []
            validar(inst, {"uniqueItems": True}, {}, "x", erros)
            self.assertTrue(erros, inst)
        erros = []
        validar([1, True], {"uniqueItems": True}, {}, "x", erros)
        self.assertEqual(erros, [])
        erros = []
        validar([1], {"uniqueItems": "false"}, {}, "x", erros)
        self.assertTrue(erros)
    def test_ref_ciclico_reprova_nomeado_sem_recursao_infinita(self):
        for defs in ({"a": {"$ref": "#/$defs/a"}},
                     {"a": {"$ref": "#/$defs/b"}, "b": {"$ref": "#/$defs/a"}}):
            schema = {"$defs": defs, "$ref": "#/$defs/a"}
            erros = []
            validar(1, schema, schema, "x", erros)
            self.assertTrue(any("cíclico" in e for e in erros), erros)
        # Recursão legítima descendo na instância continua válida.
        schema = {"$defs": {"no": {"type": "object", "properties": {
            "filho": {"$ref": "#/$defs/no"}, "v": {"type": "integer"}}}},
            "$ref": "#/$defs/no"}
        erros = []
        validar({"v": 1, "filho": {"v": 2, "filho": {"v": 3}}},
                schema, schema, "x", erros)
        self.assertEqual(erros, [])
    def test_unique_items_inteiro_gigante_nao_transborda(self):
        # float(10**400) levantava OverflowError: gate caía com
        # traceback em vez de reprovar duplicado nomeado.
        erros = []
        validar([10**400, 10**400], {"uniqueItems": True}, {}, "x", erros)
        self.assertTrue(erros)
        erros = []
        validar([10**400, 10**400 + 1, 1, 1.0 - 1], {"uniqueItems": True},
                {}, "x", erros)
        self.assertEqual(erros, [])
    def test_format_date_exige_formato_exato(self):
        for texto in ("2_26-01-01", "+026-01-01", "2026-1-011"):
            erros = []
            validar(texto, {"type": "string", "format": "date"}, {}, "x", erros)
            self.assertTrue(erros, texto)
    def test_pattern_ancora_dolar_nao_aceita_newline_final(self):
        # $ do Python casa antes de \n final; o do JSON Schema
        # (ECMA-262) só no fim do texto: sha256/area_id com quebra no
        # fim passavam no contrato e não casam com nada rio abaixo.
        for inst, padrao in (
                ("mvp-centro-lacerda\n", r"^[a-z0-9]+(?:-[a-z0-9]+)*$"),
                ("a" * 64 + "\n", r"^[0-9a-f]{64}$"),
                ("blender/x.blend\n", r"^blender/.+\.blend$")):
            erros = []
            validar(inst, {"type": "string", "pattern": padrao}, {}, "x", erros)
            self.assertTrue(erros, (inst, padrao))
        # Sem a quebra, os mesmos valores seguem válidos; $ literal
        # escapado ou em classe não vira âncora.
        for inst, padrao in (
                ("mvp-centro-lacerda", r"^[a-z0-9]+(?:-[a-z0-9]+)*$"),
                ("a" * 64, r"^[0-9a-f]{64}$"),
                ("preco$", r"^preco\$$"),
                ("preco$", r"^preco[$]$"),
                ("a$b", r"a[$]b")):
            erros = []
            validar(inst, {"type": "string", "pattern": padrao}, {}, "x", erros)
            self.assertEqual(erros, [], (inst, padrao))
    def test_pattern_ecma_sem_divergencia_do_python(self):
        # pattern é ECMA-262 sem flags: '.' exclui todo terminador de
        # linha, \d/\w são ASCII e flag/grupo só do Python é sintaxe
        # inválida — cada forma abaixo passava no gate (sonda 18/12).
        for inst, padrao in (
                ("blender/a\rb.blend", r"^blender/.+\.blend$"),
                ("blender/a\u2028b.blend", r"^blender/.+\.blend$"),
                ("blender/a\u2029b.blend", r"^blender/.+\.blend$"),
                ("٢٠٢٦", r"^\d{4}$"),
                ("café", r"^\w+$"),
                ("a\x85b", r"^a\sb$"),
                ("DEF\nabc", r"(?m)^[a-z]+$"),
                ("ABC", r"(?i)^[a-z]+$"),
                ("a\nb", r"(?s)^a.b$"),
                ("x", r"(?x) ^ [a-z]+ $"),
                ("abc", r"(?P<n>[a-z]+)")):
            erros = []
            validar(inst, {"type": "string", "pattern": padrao}, {}, "x", erros)
            self.assertTrue(erros, (inst, padrao))
        # Caminho são exato: '.' casa o resto, \d/\w/\s ECMA valem
        # (NBSP é \s no ECMA) e grupo não-capturante/lookahead ficam.
        for inst, padrao in (
                ("blender/pasta/x.blend", r"^blender/.+\.blend$"),
                ("2026", r"^\d{4}$"),
                ("cafe_1", r"^\w+$"),
                ("a\u00a0b", r"^a\sb$"),
                ("abc", r"^(?:ab)c$"),
                ("abc", r"^(?=ab)[a-z]+$"),
                ("a.c", r"^a[.]c$")):
            erros = []
            validar(inst, {"type": "string", "pattern": padrao}, {}, "x", erros)
            self.assertEqual(erros, [], (inst, padrao))
        # format date: dígito arábico não é AAAA-MM-DD.
        erros = []
        validar("٢٠٢٦-١٢-١٨", {"type": "string", "format": "date"},
                {}, "x", erros)
        self.assertTrue(erros)
        erros = []
        validar("2026-12-18", {"type": "string", "format": "date"},
                {}, "x", erros)
        self.assertEqual(erros, [])
    def test_min_max_items_do_schema_real(self):
        # required_views usa minItems:1 no schema real; sem suporte o
        # gate reprovava todo location válido (20 falhas permanentes).
        for inst, schema in (([], {"type": "array", "minItems": 1}),
                             ([1, 2], {"type": "array", "maxItems": 1}),
                             ([1], {"type": "array", "minItems": True}),
                             ([1], {"type": "array", "minItems": -1}),
                             ([1], {"type": "array", "maxItems": 1.5})):
            erros = []
            validar(inst, schema, {}, "x", erros)
            self.assertTrue(erros, (inst, schema))
        erros = []
        validar(["frente"], {"type": "array", "minItems": 1,
                             "maxItems": 3}, {}, "x", erros)
        self.assertEqual(erros, [])
if __name__ == "__main__":
    unittest.main()
