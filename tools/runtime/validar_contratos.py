#!/usr/bin/env python3
"""Aplica schemas/*.json aos documentos de world/ e valida sintaxe de
public/**/*.json (D6). Stdlib apenas: subconjunto de JSON Schema usado
pelos schemas do repo (type/required/properties/items/enum/const/
pattern/minimum/maximum/exclusive*/minLength/minItems/maxItems/uniqueItems/
additionalProperties/$ref local/$defs). Keyword desconhecida reprova
(fail-closed: schema novo não vira contrato decorativo).

Uso: python tools/runtime/validar_contratos.py [--root <repo>]
Exit 0 = contratos íntegros; 1 = violação (lista nominal).
"""
import argparse, math, re, sys
from datetime import date
from fractions import Fraction
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.json_estrito import carregar_json_estrito

# schema -> documentos que ele governa (SSOT do mapeamento)
CONTRATOS = {
    "schemas/area-reference.schema.json":
        ["world/areas/mvp-centro-lacerda/area.json"],
    "schemas/location-reference.schema.json":
        ["world/areas/mvp-centro-lacerda/locations.json"],
    "schemas/media-manifest.schema.json":
        ["world/areas/mvp-centro-lacerda/media-manifest.json",
         "world/vehicles/media-manifest.json"],
    "schemas/production.schema.json":
        ["world/areas/mvp-centro-lacerda/production.json"],
    "schemas/reference-candidates.schema.json":
        ["world/areas/mvp-centro-lacerda/reference-candidates.json"],
}
SUPORTADAS = {"$schema", "$id", "$defs", "$ref", "title", "description",
              "type", "required", "properties", "items", "enum", "const",
              "pattern", "minimum", "maximum", "exclusiveMinimum",
              "exclusiveMaximum", "minLength", "minItems", "maxItems",
              "uniqueItems",
              "additionalProperties", "notes", "format"}
TIPOS = {"object": dict, "array": list, "string": str, "boolean": bool,
         "number": (int, float), "integer": int, "null": type(None)}


def _iguais_json(a, b):
    """Igualdade JSON Schema: bool não é número (True == 1 em Python
    aprovava const/enum trocados), mas 1 e 1.0 são o mesmo número."""
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if type(a) is not type(b):
        return False
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(
            _iguais_json(a[k], b[k]) for k in a)
    if isinstance(a, list):
        return len(a) == len(b) and all(
            _iguais_json(x, y) for x, y in zip(a, b))
    return a == b


def _chave_unica(valor):
    """Chave canônica p/ uniqueItems com a mesma igualdade acima:
    json.dumps distinguia 1 de 1.0 e igualava nada de bool×número."""
    if isinstance(valor, bool):
        return ("bool", valor)
    if isinstance(valor, (int, float)):
        # Fraction é exata p/ int e float (-0.0 == 0.0, 1 == 1.0) sem
        # transbordar: float(10**400) levantava OverflowError e o gate
        # caía com traceback em vez de reprovar nomeado (sonda 17/12).
        if isinstance(valor, float) and not math.isfinite(valor):
            return ("num-nao-finito", str(valor))
        return ("num", Fraction(valor))
    if isinstance(valor, dict):
        return ("obj", tuple(sorted(
            (k, _chave_unica(v)) for k, v in valor.items())))
    if isinstance(valor, list):
        return ("arr", tuple(_chave_unica(v) for v in valor))
    return (type(valor).__name__, valor)


# \s do ECMA-262: WhiteSpace + LineTerminator (inclui NBSP e U+FEFF,
# exclui \x1c-\x1f/\x85 que o \s Unicode do Python aceita).
_ESPACO_ECMA = r"\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
_CLASSES_ECMA = {
    "d": ("[0-9]", "0-9"),
    "D": ("[^0-9]", None),
    "w": ("[A-Za-z0-9_]", "A-Za-z0-9_"),
    "W": ("[^A-Za-z0-9_]", None),
    "s": (f"[{_ESPACO_ECMA}]", _ESPACO_ECMA),
    "S": (f"[^{_ESPACO_ECMA}]", None),
}


def _padrao_ecma(padrao):
    """pattern de JSON Schema é regex ECMA-262, sem flags. Traduz as
    divergências do ``re`` do Python que aprovavam valor fora do
    contrato (sondas 17-18/12):

    - ``$`` do Python casa antes de ``\\n`` final; o ECMA só no fim do
      texto (sha256/area_id/.blend com quebra passavam) -> ``\\Z``;
    - ``.`` do Python casa ``\\r``/U+2028/U+2029; o ECMA exclui todo
      terminador de linha (``blender/a\\rb.blend`` passava);
    - ``\\d``/``\\w`` do Python são Unicode (dígito arábico, ``café``);
      os do ECMA são ASCII -> classes explícitas (``\\b`` idem, via
      ``re.ASCII`` na busca);
    - flag/grupo só do Python (``(?i)``, ``(?m)``, ``(?s)``, ``(?x)``,
      ``(?P<nome>)``, âncoras ``\\A``/``\\Z``) é erro de sintaxe no
      ECMA: reprova como pattern inválido em vez de afrouxar o gate
      (``(?m)^[a-z]+$`` aprovava ``"DEF\\nabc"``).

    ``\\$``, ``[$]`` e ``[.]`` literais ficam intactos."""
    saida = []
    em_classe = False
    i = 0
    while i < len(padrao):
        c = padrao[i]
        if c == "\\" and i + 1 < len(padrao):
            esc = padrao[i + 1]
            if esc in _CLASSES_ECMA:
                fora, dentro = _CLASSES_ECMA[esc]
                if em_classe and dentro is None:
                    raise re.error(
                        f"\\{esc} em classe sem equivalente ECMA simples")
                saida.append(dentro if em_classe else fora)
            elif esc in "AZ" and not em_classe:
                raise re.error(f"\\{esc} não é âncora ECMA")
            else:
                saida.append(padrao[i:i + 2])
            i += 2
            continue
        if c == "(" and not em_classe and padrao[i + 1:i + 2] == "?":
            if padrao[i + 2:i + 3] not in (":", "=", "!") and not (
                    padrao[i + 2:i + 3] == "<"
                    and padrao[i + 3:i + 4] in ("=", "!")):
                raise re.error("grupo/flag (?...) não é ECMA sem flags")
        if c == "[" and not em_classe:
            em_classe = True
            saida.append(c)
            i += 1
            # ']' logo após '[' ou '[^' é literal, não fecha a classe.
            if i < len(padrao) and padrao[i] == "^":
                saida.append("^")
                i += 1
            if i < len(padrao) and padrao[i] == "]":
                saida.append("]")
                i += 1
            continue
        if c == "]" and em_classe:
            em_classe = False
        if c == "$" and not em_classe:
            saida.append(r"\Z")
        elif c == "." and not em_classe:
            saida.append(r"[^\n\r\u2028\u2029]")
        else:
            saida.append(c)
        i += 1
    return "".join(saida)


def validar(inst, schema, raiz_schema, trilha, erros, _cadeia_refs=()):
    if not isinstance(schema, dict):
        erros.append(f"{trilha}: schema não-objeto"); return
    desconhecidas = set(schema) - SUPORTADAS
    if desconhecidas:
        erros.append(f"{trilha}: keywords não suportadas {sorted(desconhecidas)}")
        return
    if "$ref" in schema:
        ref = schema["$ref"]
        if not isinstance(ref, str) or not ref.startswith("#/$defs/"):
            erros.append(f"{trilha}: $ref não-local {ref}"); return
        defs = raiz_schema.get("$defs") if isinstance(raiz_schema, dict) else None
        alvo = defs.get(ref[8:]) if isinstance(defs, dict) else None
        if alvo is None:
            erros.append(f"{trilha}: $ref ausente {ref}"); return
        # Ciclo de $ref sem consumir instância (a -> b -> a) recursava
        # até RecursionError: schema malformado reprova nomeado. A
        # cadeia zera ao descer na instância (properties/items), onde
        # a recursão é legítima e limitada pelo documento finito.
        if ref in _cadeia_refs:
            erros.append(f"{trilha}: $ref cíclico {ref}"); return
        validar(inst, alvo, raiz_schema, trilha, erros,
                _cadeia_refs + (ref,))
        # Keywords irmãs do $ref também valem (JSON Schema 2020-12):
        # ignorá-las era fail-open ({"$ref":..., "type":"integer"}
        # aceitava string). Sem irmãs além de metadado, nada mais a fazer.
        irmas = {k: v for k, v in schema.items()
                 if k not in ("$ref", "$defs", "$schema", "$id",
                              "title", "description", "notes")}
        if not irmas:
            return
        schema = irmas
    if "format" in schema and schema["format"] != "date":
        erros.append(f"{trilha}: format não suportado {schema['format']}")
        return
    tipo = schema.get("type")
    if tipo:
        tipos = tipo if isinstance(tipo, list) else [tipo]
        if any(x not in TIPOS for x in tipos):
            erros.append(f"{trilha}: type desconhecido {tipo}"); return
        ok = any(isinstance(inst, TIPOS[x]) and
                 not (isinstance(inst, bool) and x in ("number", "integer"))
                 for x in tipos)
        if not ok:
            erros.append(f"{trilha}: esperado {tipo}, veio {type(inst).__name__}")
            return
    if isinstance(inst, float) and not math.isfinite(inst):
        erros.append(f"{trilha}: número não-finito {inst}")
        return
    if "const" in schema and not _iguais_json(inst, schema["const"]):
        erros.append(f"{trilha}: esperado const {schema['const']!r}, veio {inst!r}")
    if "enum" in schema:
        if not isinstance(schema["enum"], list) or not schema["enum"]:
            erros.append(f"{trilha}: enum deve ser lista não vazia")
        elif not any(_iguais_json(inst, opcao) for opcao in schema["enum"]):
            erros.append(f"{trilha}: {inst!r} fora do enum {schema['enum']}")
    if isinstance(inst, str):
        if "pattern" in schema:
            padrao = schema["pattern"]
            if not isinstance(padrao, str):
                erros.append(f"{trilha}: pattern não é texto")
            else:
                try:
                    # re.ASCII: \b/\B do ECMA são ASCII, como \d/\w.
                    casa = re.search(
                        _padrao_ecma(padrao), inst, re.ASCII) is not None
                except re.error as e:
                    erros.append(f"{trilha}: pattern inválido /{padrao}/: {e}")
                    casa = True
                if not casa:
                    erros.append(f"{trilha}: {inst!r} não casa /{padrao}/")
        if schema.get("format") == "date":
            # Data de calendário real no formato exato: int() aceita
            # "2_26", "+026" e "2026-1-011" como data (sonda 17/12).
            try:
                # [0-9], não \d: o \d Unicode + int() aceitavam data
                # em dígito arábico como AAAA-MM-DD (sonda 18/12).
                if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", inst):
                    raise ValueError
                ano, mes, dia = (int(x) for x in inst.split("-"))
                date(ano, mes, dia)
            except ValueError:
                erros.append(f"{trilha}: {inst!r} não é data AAAA-MM-DD válida")
        if "minLength" in schema:
            minimo = schema["minLength"]
            if not isinstance(minimo, int) or isinstance(minimo, bool) or minimo < 0:
                erros.append(f"{trilha}: minLength inválido {minimo!r}")
            elif len(inst) < minimo:
                erros.append(f"{trilha}: string curta demais")
    if isinstance(inst, (int, float)) and not isinstance(inst, bool):
        for chave, op in (("minimum", lambda a, b: a < b),
                          ("maximum", lambda a, b: a > b),
                          ("exclusiveMinimum", lambda a, b: a <= b),
                          ("exclusiveMaximum", lambda a, b: a >= b)):
            if chave in schema:
                limite = schema[chave]
                if (not isinstance(limite, (int, float))
                        or isinstance(limite, bool)
                        or not math.isfinite(limite)):
                    erros.append(f"{trilha}: {chave} inválido {limite!r}")
                elif op(inst, limite):
                    erros.append(f"{trilha}: {inst} viola {chave}={limite}")
    if isinstance(inst, dict):
        required = schema.get("required", [])
        if (not isinstance(required, list)
                or not all(isinstance(r, str) for r in required)):
            erros.append(f"{trilha}: required deve ser lista de textos")
            required = []
        for req in required:
            if req not in inst:
                erros.append(f"{trilha}: campo obrigatório ausente: {req}")
        props = schema.get("properties", {})
        if not isinstance(props, dict):
            erros.append(f"{trilha}: properties deve ser objeto")
            props = {}
        adicionais = schema.get("additionalProperties", True)
        extras = sorted(set(inst) - set(props))
        if adicionais is False:
            for extra in extras:
                erros.append(f"{trilha}: campo não previsto: {extra}")
        elif isinstance(adicionais, dict):
            # additionalProperties como schema governa os extras (ex.:
            # staging de production.json): ignorá-lo era fail-open.
            for extra in extras:
                validar(inst[extra], adicionais, raiz_schema,
                        f"{trilha}/{extra}", erros)
        elif adicionais is not True:
            erros.append(
                f"{trilha}: additionalProperties inválido {adicionais!r}")
        for chave, sub in props.items():
            if chave in inst:
                validar(inst[chave], sub, raiz_schema, f"{trilha}/{chave}", erros)
    if isinstance(inst, list):
        # minItems entrou no schema real (required_views) sem suporte
        # aqui: o gate reprovava 20x "keyword não suportada" em todo
        # location válido — vermelho permanente mascarando violação
        # de verdade (sonda 18/12). Mesma régua do minLength.
        for chave, viola in (("minItems", lambda n, lim: n < lim),
                             ("maxItems", lambda n, lim: n > lim)):
            if chave in schema:
                limite = schema[chave]
                if (not isinstance(limite, int)
                        or isinstance(limite, bool) or limite < 0):
                    erros.append(f"{trilha}: {chave} inválido {limite!r}")
                elif viola(len(inst), limite):
                    erros.append(
                        f"{trilha}: {len(inst)} item(ns) viola "
                        f"{chave}={limite}")
        if "uniqueItems" in schema:
            if not isinstance(schema["uniqueItems"], bool):
                erros.append(f"{trilha}: uniqueItems deve ser booleano")
            elif schema["uniqueItems"] and len(
                    {_chave_unica(x) for x in inst}) != len(inst):
                erros.append(f"{trilha}: itens duplicados (uniqueItems)")
        if "items" in schema:
            if not isinstance(schema["items"], dict):
                erros.append(f"{trilha}: items deve ser schema objeto")
            else:
                for i, item in enumerate(inst):
                    validar(item, schema["items"], raiz_schema, f"{trilha}[{i}]", erros)

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--root", default=".")
    args = ap.parse_args(argv)
    root = Path(args.root)
    erros, n_docs = [], 0
    schemas_em_disco = {str(p.relative_to(root)) for p in (root / "schemas").glob("*.json")}
    for orfao in sorted(schemas_em_disco - set(CONTRATOS)):
        erros.append(f"{orfao}: schema sem documento mapeado em CONTRATOS")
    for schema_rel, docs in CONTRATOS.items():
        try:
            schema = carregar_json_estrito((root / schema_rel).read_text(encoding="utf-8"))
        except Exception as e:
            erros.append(f"{schema_rel}: ilegível: {e}"); continue
        for doc_rel in docs:
            try:
                doc = carregar_json_estrito((root / doc_rel).read_text(encoding="utf-8"))
            except Exception as e:
                erros.append(f"{doc_rel}: ilegível: {e}"); continue
            n_docs += 1
            antes = len(erros)
            validar(doc, schema, schema, doc_rel, erros)
            if len(erros) == antes:
                print(f"OK {doc_rel} ~ {schema_rel}")
    # Sintaxe estrita de todo JSON distribuído em public/** (data,
    # world e sidecars de assets — os dois últimos escapavam; NaN/
    # Infinity/chave duplicada que o JSON.parse do runtime rejeita
    # também reprova aqui).
    lab_public = root / "prototypes/threejs-water-lab/public"
    n_public = 0
    for path in sorted(lab_public.rglob("*.json")):
        try:
            carregar_json_estrito(path.read_text(encoding="utf-8")); n_public += 1
        except Exception as e:
            erros.append(f"{path.relative_to(root)}: JSON inválido: {e}")
    for e in erros:
        print(f"FALHA: {e}")
    print(f"contratos: {n_docs} documento(s), {n_public} JSON de runtime; "
          f"{len(erros)} falha(s)")
    return 1 if erros else 0


if __name__ == "__main__":
    sys.exit(main())
