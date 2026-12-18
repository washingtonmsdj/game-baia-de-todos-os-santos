#!/usr/bin/env python3
"""Aplica schemas/*.json aos documentos de world/ e valida sintaxe de
public/**/*.json (D6). Stdlib apenas: subconjunto de JSON Schema usado
pelos schemas do repo (type/required/properties/items/enum/const/
pattern/minimum/maximum/exclusive*/minLength/uniqueItems/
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
              "exclusiveMaximum", "minLength", "uniqueItems",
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


def _padrao_ecma(padrao):
    """pattern de JSON Schema é regex ECMA-262: sem flag multiline, o
    ``$`` casa só no fim do texto. O ``$`` do Python também casa antes
    de um ``\\n`` final, então ``^[0-9a-f]{64}$`` aprovava sha256 com
    quebra de linha no fim (idem area_id/location_id/.blend) — valor
    que nenhuma comparação exata rio abaixo reconhece (sonda 17/12).
    Traduz ``$``-âncora (fora de classe, não escapado) para ``\\Z``;
    ``\\$`` e ``[$]`` literais ficam intactos."""
    saida = []
    em_classe = False
    i = 0
    while i < len(padrao):
        c = padrao[i]
        if c == "\\" and i + 1 < len(padrao):
            saida.append(padrao[i:i + 2])
            i += 2
            continue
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
                    casa = re.search(_padrao_ecma(padrao), inst) is not None
                except re.error as e:
                    erros.append(f"{trilha}: pattern inválido /{padrao}/: {e}")
                    casa = True
                if not casa:
                    erros.append(f"{trilha}: {inst!r} não casa /{padrao}/")
        if schema.get("format") == "date":
            # Data de calendário real no formato exato: int() aceita
            # "2_26", "+026" e "2026-1-011" como data (sonda 17/12).
            try:
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", inst):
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
