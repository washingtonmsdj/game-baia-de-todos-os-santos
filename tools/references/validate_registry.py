#!/usr/bin/env python3
"""Valida o catálogo de referências do Bay of All Saints sem dependências externas."""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.json_estrito import carregar_json_estrito

VALID_MODEL_STATUS = {"not_started", "proxy", "blockout", "modeling", "review", "approved", "needs_rework", "deprecated"}
VALID_REFERENCE_STATUS = {"missing", "partial", "sufficient", "verified"}
# Classes canônicas únicas (SSOT): docs/DATA_PROVENANCE.md define a política;
# este conjunto é a única lista executável. TEMPORARIA é classe só de mídia
# catalogada (referência controlada removível), nunca de fonte de produção.
VALID_USAGE_CLASS = {"PRODUCAO_APROVADA", "PRODUCAO_COM_ATRIBUICAO", "REFERENCIA_INTERNA", "PENDENTE_VERIFICACAO", "TEMPORARIA", "PROIBIDO_PRODUCAO"}
# Só estas classes sustentam asset/vista de produção. REFERENCIA_INTERNA,
# PENDENTE_VERIFICACAO, TEMPORARIA e PROIBIDO_PRODUCAO nunca sustentam.
PRODUCTION_MEDIA = {"PRODUCAO_APROVADA", "PRODUCAO_COM_ATRIBUICAO"}
SOURCE_REGISTRY_SCHEMA = "bay-of-all-saints/source-registry-v1"
# Espelho dos enums de view dos schemas (media inclui side/oblique_front
# de veículo; location/candidates são subconjunto de lugar).
VALID_VIEWS = {"front", "rear", "left", "right", "oblique_left", "oblique_right", "roof", "access", "street_context", "waterfront_context", "detail", "panorama", "map", "side", "oblique_front"}
VALID_CANDIDATE_STATUS = {"candidate", "accepted", "rejected", "imported"}


# Área é id do registro, nunca caminho: "../" leria manifesto fora de
# world/areas/ nos consumidores (gaps/galeria/validador). Slug único
# (SSOT), fail-closed antes de tocar o disco.
AREA_RE = re.compile(r"^[a-z0-9][a-z0-9_-]*$")


def validar_area(area: str) -> str:
    if not isinstance(area, str) or not AREA_RE.match(area):
        raise SystemExit(f"área inválida (esperado slug [a-z0-9_-]): {area!r}")
    return area


def load_json(path: Path):
    try:
        return carregar_json_estrito(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ValueError(f"arquivo ausente: {path}")
    except ValueError as exc:
        raise ValueError(f"JSON inválido em {path}: {exc}") from exc


def texto_ok(valor) -> bool:
    return isinstance(valor, str) and bool(valor.strip())


def lista_textos_ok(valor, *, nao_vazia=False) -> bool:
    return (isinstance(valor, list)
            and (bool(valor) or not nao_vazia)
            and all(texto_ok(item) for item in valor))


def inteiro_ok(valor) -> bool:
    # bool é subclasse de int: priority/osm id/schema_version True
    # passavam como 1 (sonda 17/12).
    return isinstance(valor, int) and not isinstance(valor, bool)


def numero_ok(valor) -> bool:
    return (isinstance(valor, (int, float))
            and not isinstance(valor, bool) and math.isfinite(valor))


# Licença-placeholder não sustenta produção: "PENDENTE"/"unknown"/"TBD"
# é texto não vazio e passava nos dois gates (Python e JS). Idem a
# ausência de licença com outro nome — "Proprietary"/"UNLICENSED"/
# "todos os direitos reservados"/"uso interno" aprovavam produção
# (sonda 18/12): não é licença que autorize distribuir.
LICENCA_PLACEHOLDER = re.compile(
    r"pendente|desconhecid|unknown|tbd|a definir|sem licen[çc]a|"
    r"n[ãa]o verificad|propriet|unlicensed|not licensed|"
    r"n[ãa]o licenciad|no licen[cs]e|see licen[cs]e in|"
    r"all rights reserved|direitos reservados|sem direitos|"
    r"uso proibido|uso interno|internal use only|"
    r"^\s*(?:none|n/?a)\s*$", re.IGNORECASE)


def midia_producao_licenciada(item) -> bool:
    """Único predicado de mídia de produção utilizável (SSOT).

    Classe de produção só conta como vista disponível com licença
    verificada e nomeada (não-placeholder). Conjuntos locais
    divergentes em reference_gaps/build_gallery contavam
    PRODUCAO_APROVADA sem licença como pronta e ignoravam
    PRODUCAO_COM_ATRIBUICAO licenciada (sonda 17/12).
    """
    if not isinstance(item, dict):
        return False
    usage = item.get("usage_class")
    if not isinstance(usage, str) or usage not in PRODUCTION_MEDIA:
        return False
    provenance = item.get("provenance")
    if not isinstance(provenance, dict):
        return False
    license_text = provenance.get("license")
    return (provenance.get("license_status") == "verified"
            and texto_ok(license_text)
            and not LICENCA_PLACEHOLDER.search(license_text))


def is_relative_safe(path: str) -> bool:
    # Separador Windows também é separador: "a\\..\\..\\x" escapava
    # no POSIX porque Path não parte em "\\".
    if not texto_ok(path) or "\\" in path or path.startswith(("/", "~/")):
        return False
    if re.match(r"^[A-Za-z]:", path):
        return False
    candidate = Path(path)
    return not candidate.is_absolute() and ".." not in candidate.parts


def validate_coverage(items, prefix, locations, primary, errors):
    if items is None:
        return []
    if not isinstance(items, list):
        errors.append(f"{prefix}: coverage deve ser lista")
        return []
    seen = {primary} if all(isinstance(x, str) for x in primary) else set()
    valid = []
    for index, item in enumerate(items):
        p = f"{prefix}.coverage[{index}]"
        if not isinstance(item, dict):
            errors.append(f"{p}: item inválido")
            continue
        pair = (item.get("location_id"), item.get("view"))
        # location_id lista/dict quebrava o set (unhashable) em vez de
        # reprovar nomeado.
        if not texto_ok(pair[0]) or pair[0] not in locations:
            errors.append(f"{p}: location_id inexistente: {pair[0]}")
        if not isinstance(pair[1], str) or pair[1] not in VALID_VIEWS:
            errors.append(f"{p}: view inválida: {pair[1]}")
        if all(isinstance(x, str) for x in pair):
            if pair in seen:
                errors.append(f"{p}: cobertura duplicada ou igual à cobertura principal")
            seen.add(pair)
            valid.append(pair)
    return valid


def validate_area(area, source, errors, warnings):
    if not isinstance(area, dict):
        errors.append(f"{source}: area deve ser objeto"); return
    area_id = area.get("area_id")
    if not inteiro_ok(area.get("schema_version")) or area.get("schema_version") != 1:
        errors.append(f"{source}: schema_version deve ser 1")
    if not texto_ok(area_id):
        errors.append(f"{source}: area_id ausente")
    bounds = area.get("bounds_wgs84")
    if bounds is not None and not isinstance(bounds, dict):
        errors.append(f"{source}: bounds_wgs84 deve ser objeto ou null")
        bounds = {}
    values = [(bounds or {}).get(k) for k in ("south", "west", "north", "east")]
    if all(v is None for v in values):
        warnings.append(f"{source}: bounds WGS84 ainda não fechados")
    elif any(v is None for v in values):
        errors.append(f"{source}: bounds devem estar todos preenchidos ou todos nulos")
    elif not all(numero_ok(v) for v in values):
        # String/bool/NaN em bounds quebrava a comparação (TypeError)
        # ou passava como número (True == 1).
        errors.append(f"{source}: bounds devem ser números finitos")
    else:
        south, west, north, east = values
        if not (-90 <= south < north <= 90): errors.append(f"{source}: latitude bounds inválida")
        if not (-180 <= west < east <= 180): errors.append(f"{source}: longitude bounds inválida")
    coord = area.get("coordinate_system")
    if coord is not None and not isinstance(coord, dict):
        errors.append(f"{source}: coordinate_system deve ser objeto ou null")
        coord = {}
    coord = coord or {}
    status = coord.get("world_anchor_status")
    if not isinstance(status, str) or status not in {"unknown", "candidate", "verified"}:
        errors.append(f"{source}: world_anchor_status inválido")
    if status == "verified":
        if any(v is None for v in values): errors.append(f"{source}: anchor verificado exige bounds completos")
        if not numero_ok(coord.get("meters_per_blender_unit")) or coord.get("meters_per_blender_unit") <= 0: errors.append(f"{source}: anchor verificado exige meters_per_blender_unit positivo")
        if not numero_ok(coord.get("rotation_true_north_deg")): errors.append(f"{source}: anchor verificado exige rotation_true_north_deg")


def validate_locations(data, source, errors, warnings):
    if not isinstance(data, dict):
        errors.append(f"{source}: documento deve ser objeto"); return {}, {}
    if not inteiro_ok(data.get("schema_version")) or data.get("schema_version") != 1: errors.append(f"{source}: schema_version deve ser 1")
    locations = data.get("locations")
    if not isinstance(locations, list):
        errors.append(f"{source}: locations deve ser uma lista"); return {}, {}
    by_id, required = {}, {}
    for index, loc in enumerate(locations):
        prefix = f"{source}: locations[{index}]"
        if not isinstance(loc, dict):
            errors.append(f"{prefix}: item inválido"); continue
        lid = loc.get("location_id")
        if not texto_ok(lid): errors.append(f"{prefix}: location_id ausente"); continue
        if lid in by_id: errors.append(f"{prefix}: location_id duplicado: {lid}")
        by_id[lid] = loc
        if not isinstance(loc.get("model_status"), str) or loc.get("model_status") not in VALID_MODEL_STATUS: errors.append(f"{prefix}: model_status inválido")
        if not isinstance(loc.get("reference_status"), str) or loc.get("reference_status") not in VALID_REFERENCE_STATUS: errors.append(f"{prefix}: reference_status inválido")
        if not isinstance(loc.get("fidelity_class"), str) or loc.get("fidelity_class") not in {"A", "B", "C"}: errors.append(f"{prefix}: fidelity_class inválida")
        priority = loc.get("priority")
        if not inteiro_ok(priority) or not 1 <= priority <= 5: errors.append(f"{prefix}: priority deve estar entre 1 e 5")
        views = loc.get("required_views", [])
        # Lista vazia/ausente aprovava por vacuidade: approved só com
        # referência interna e sufficient sem mídia passavam sem erro.
        if not isinstance(views, list) or not views or not all(isinstance(v, str) for v in views) or len(views) != len(set(views)): errors.append(f"{prefix}: required_views deve ser lista não vazia de textos sem duplicações"); views = []
        bad = set(views) - VALID_VIEWS
        if bad: errors.append(f"{prefix}: required_views inválidas: {', '.join(sorted(bad))}")
        required[lid] = set(views)
        osm = loc.get("osm")
        if osm is not None and (not isinstance(osm, dict) or not isinstance(osm.get("type"), str) or osm.get("type") not in {"node", "way", "relation"} or not inteiro_ok(osm.get("id"))): errors.append(f"{prefix}: referência OSM inválida")
        binding = loc.get("blender_binding")
        if binding is not None and (not isinstance(binding, dict) or binding.get("custom_property") != "boas_location_id"): errors.append(f"{prefix}: blender_binding deve usar boas_location_id")
        if loc.get("model_status") == "approved":
            if loc.get("reference_status") != "verified": errors.append(f"{prefix}: asset approved exige reference_status=verified")
            rules = loc.get("production_rules")
            if isinstance(rules, dict) and rules.get("manual_review_required"): warnings.append(f"{prefix}: asset approved ainda declara manual_review_required=true")
    return by_id, required


def validate_media(data, source, locations, errors, warnings):
    if not isinstance(data, dict):
        errors.append(f"{source}: documento deve ser objeto"); return {}
    if not inteiro_ok(data.get("schema_version")) or data.get("schema_version") != 1: errors.append(f"{source}: schema_version deve ser 1")
    media = data.get("media")
    if not isinstance(media, list): errors.append(f"{source}: media deve ser uma lista"); return {}
    by_location = {}; seen_ids = set()
    for index, item in enumerate(media):
        prefix = f"{source}: media[{index}]"
        if not isinstance(item, dict):
            errors.append(f"{prefix}: item inválido"); continue
        mid = item.get("media_id"); lid = item.get("location_id"); view = item.get("view")
        if not texto_ok(mid): errors.append(f"{prefix}: media_id ausente"); continue
        if mid in seen_ids: errors.append(f"{prefix}: media_id duplicado: {mid}")
        seen_ids.add(mid)
        if not texto_ok(lid) or lid not in locations: errors.append(f"{prefix}: location_id inexistente: {lid}")
        else: by_location.setdefault(lid, []).append((item, view))
        if not isinstance(view, str) or view not in VALID_VIEWS: errors.append(f"{prefix}: view inválida")
        for cov_lid, cov_view in validate_coverage(item.get("coverage"), prefix, locations, (lid, view), errors):
            if cov_lid in locations: by_location.setdefault(cov_lid, []).append((item, cov_view))
        usage = item.get("usage_class")
        if not isinstance(usage, str) or usage not in VALID_USAGE_CLASS: errors.append(f"{prefix}: usage_class inválida")
        storage = item.get("storage") if isinstance(item.get("storage"), dict) else {}; logical_path = storage.get("logical_path")
        if not isinstance(logical_path, str) or not is_relative_safe(logical_path): errors.append(f"{prefix}: logical_path deve ser relativo e não pode conter '..'")
        provenance = item.get("provenance") if isinstance(item.get("provenance"), dict) else {}; license_status = provenance.get("license_status")
        if isinstance(usage, str) and usage in PRODUCTION_MEDIA and license_status != "verified": errors.append(f"{prefix}: {usage} exige license_status=verified")
        if isinstance(usage, str) and usage in PRODUCTION_MEDIA and not texto_ok(provenance.get("license")): errors.append(f"{prefix}: {usage} exige provenance.license preenchida")
        if isinstance(usage, str) and usage in PRODUCTION_MEDIA and texto_ok(provenance.get("license")) and LICENCA_PLACEHOLDER.search(provenance["license"]): errors.append(f"{prefix}: {usage} com licença-placeholder: {provenance['license']}")
        if "sha256" in storage and storage["sha256"] is not None and not (isinstance(storage["sha256"], str) and re.fullmatch(r"[0-9a-f]{64}", storage["sha256"])): errors.append(f"{prefix}: storage.sha256 malformado")
        if usage == "PROIBIDO_PRODUCAO": warnings.append(f"{prefix}: mídia proibida para produção está catalogada apenas como referência controlada")
    return by_location


def validate_candidates(data, source, area_id, locations, errors, warnings):
    if not isinstance(data, dict):
        errors.append(f"{source}: documento deve ser objeto"); return
    if not inteiro_ok(data.get("schema_version")) or data.get("schema_version") != 1: errors.append(f"{source}: schema_version deve ser 1")
    if data.get("area_id") != area_id: errors.append(f"{source}: area_id diverge dos demais arquivos")
    candidates = data.get("candidates")
    if not isinstance(candidates, list): errors.append(f"{source}: candidates deve ser uma lista"); return
    seen = set()
    for index, item in enumerate(candidates):
        prefix = f"{source}: candidates[{index}]"
        if not isinstance(item, dict):
            errors.append(f"{prefix}: item inválido"); continue
        cid = item.get("candidate_id"); lid = item.get("location_id"); view = item.get("suggested_view")
        if not texto_ok(cid): errors.append(f"{prefix}: candidate_id ausente"); continue
        if cid in seen: errors.append(f"{prefix}: candidate_id duplicado: {cid}")
        seen.add(cid)
        if not texto_ok(lid) or lid not in locations: errors.append(f"{prefix}: location_id inexistente: {lid}")
        if item.get("provider") != "wikimedia_commons": errors.append(f"{prefix}: provider não suportado")
        title = item.get("file_title")
        if not isinstance(title, str) or not title.startswith("File:"): errors.append(f"{prefix}: file_title precisa começar com File:")
        page_url = item.get("page_url")
        if not isinstance(page_url, str) or not page_url.startswith("https://commons.wikimedia.org/"): errors.append(f"{prefix}: page_url precisa apontar para commons.wikimedia.org")
        if not isinstance(view, str) or view not in VALID_VIEWS: errors.append(f"{prefix}: suggested_view inválida")
        validate_coverage(item.get("coverage"), prefix, locations, (lid, view), errors)
        if not isinstance(item.get("status"), str) or item.get("status") not in VALID_CANDIDATE_STATUS: errors.append(f"{prefix}: status inválido")
        if item.get("status") == "candidate" and not item.get("expected_license"): warnings.append(f"{prefix}: candidato sem expectativa de licença registrada")


def validate_cross(area, loc_data, media_data, candidates_data, source_dir, errors, warnings):
    area_id = area.get("area_id") if isinstance(area, dict) else None
    loc_area = loc_data.get("area_id") if isinstance(loc_data, dict) else None
    media_area = media_data.get("area_id") if isinstance(media_data, dict) else None
    if loc_area != area_id or media_area != area_id: errors.append(f"{source_dir}: area_id diverge entre arquivos")
    locations, required = validate_locations(loc_data, source_dir / "locations.json", errors, warnings)
    media_by_location = validate_media(media_data, source_dir / "media-manifest.json", locations, errors, warnings)
    if candidates_data is not None: validate_candidates(candidates_data, source_dir / "reference-candidates.json", area_id, locations, errors, warnings)
    for lid, loc in locations.items():
        entries = media_by_location.get(lid, [])
        usable_views = {view for item, view in entries if midia_producao_licenciada(item) and isinstance(view, str)}
        if loc.get("reference_status") in {"sufficient", "verified"} and not entries: errors.append(f"{source_dir}: {lid} declara referência {loc.get('reference_status')} mas não possui mídia catalogada")
        if loc.get("model_status") == "approved":
            missing = sorted(required.get(lid, set()) - usable_views)
            if missing: errors.append(f"{source_dir}: {lid} approved sem vistas obrigatórias: {', '.join(missing)}")
        if loc.get("fidelity_class") == "A" and loc.get("reference_status") == "missing": warnings.append(f"{source_dir}: Hero/Classe A sem referência suficiente: {lid}")


def validate_area_dir(area_dir):
    errors, warnings = [], []
    try:
        area = load_json(area_dir / "area.json"); loc_data = load_json(area_dir / "locations.json"); media_data = load_json(area_dir / "media-manifest.json")
        cp = area_dir / "reference-candidates.json"; candidates_data = load_json(cp) if cp.is_file() else None
    except ValueError as exc: return [str(exc)], warnings
    validate_area(area, area_dir / "area.json", errors, warnings)
    validate_cross(area, loc_data, media_data, candidates_data, area_dir, errors, warnings)
    return errors, warnings


def validate_source_registry(data, source, errors, warnings):
    """Gate fail-closed sobre docs/references/SOURCE_REGISTRY.json.

    Erro (exit != 0): classe inválida, fonte de produção sem licença,
    fonte não-produção sustentando medição/asset aprovado, fonte proibida
    com finalidade declarada, pendente sem verification_required.
    Aviso: pendência declarada que bloqueia publicação mas não o dev
    interno (ex.: ortoimagem até a decisão D4) — listada na saída, nunca
    silenciosa. Publicação continua bloqueada pelo gate JS de build
    público (validar-licencas-build.mjs); este gate é de consistência.
    """
    if not isinstance(data, dict) or data.get("schema") != SOURCE_REGISTRY_SCHEMA:
        errors.append(f"{source}: schema deve ser {SOURCE_REGISTRY_SCHEMA}"); return 0
    sources = data.get("sources")
    if not isinstance(sources, list) or not sources:
        errors.append(f"{source}: sources deve ser lista não vazia"); return 0
    seen = set()
    for index, item in enumerate(sources):
        prefix = f"{source}: sources[{index}]"
        if not isinstance(item, dict): errors.append(f"{prefix}: item inválido"); continue
        sid = item.get("id")
        if not texto_ok(sid): errors.append(f"{prefix}: id ausente"); continue
        prefix = f"{source}: {sid}"
        if sid in seen: errors.append(f"{prefix}: id duplicado")
        seen.add(sid)
        if not texto_ok(item.get("name")) or not texto_ok(item.get("type")): errors.append(f"{prefix}: name e type são obrigatórios (texto não vazio)")
        if not texto_ok(item.get("notes")): errors.append(f"{prefix}: notes obrigatório (justificativa da classe)")
        # Tipos estritos: purpose como string solta, license só com
        # espaços, status "pendente" minúsculo e approved="true" já
        # passaram verdes neste gate (sonda 17/12) divergindo do gate JS.
        if "purpose" in item and not lista_textos_ok(item["purpose"]):
            errors.append(f"{prefix}: purpose deve ser lista de textos não vazios")
        if "license" in item and item["license"] is not None and not texto_ok(item["license"]):
            errors.append(f"{prefix}: license deve ser texto não vazio ou null declarado")
        if "status" in item and item["status"] is not None and not texto_ok(item["status"]):
            errors.append(f"{prefix}: status deve ser texto não vazio")
        for campo_bool in ("attribution_required", "commercial_use_prohibited"):
            if campo_bool in item and not isinstance(item[campo_bool], bool):
                errors.append(f"{prefix}: {campo_bool} deve ser booleano")
        if "attribution_text_exact" in item and item["attribution_text_exact"] is not None and not texto_ok(item["attribution_text_exact"]):
            errors.append(f"{prefix}: attribution_text_exact deve ser texto não vazio ou null pendente declarado")
        if "verification_required" in item and not lista_textos_ok(item["verification_required"]):
            errors.append(f"{prefix}: verification_required deve ser lista de textos não vazios")
        if "sha256" in item and not (isinstance(item["sha256"], str) and re.fullmatch(r"[0-9a-f]{64}", item["sha256"])):
            errors.append(f"{prefix}: sha256 malformado")
        if "size_bytes" in item and not (isinstance(item["size_bytes"], int) and not isinstance(item["size_bytes"], bool) and item["size_bytes"] > 0):
            errors.append(f"{prefix}: size_bytes deve ser inteiro positivo")
        derived = item.get("derived_measurements")
        if derived is not None and (not isinstance(derived, list) or any(
                not isinstance(d, dict)
                or ("approved" in d and not isinstance(d["approved"], bool))
                for d in derived)):
            errors.append(f"{prefix}: derived_measurements deve ser lista de objetos com approved booleano")
        usage = item.get("usage_class")
        if not isinstance(usage, str) or usage not in VALID_USAGE_CLASS:
            errors.append(f"{prefix}: usage_class inválida: {usage}"); continue
        if usage == "TEMPORARIA":
            errors.append(f"{prefix}: TEMPORARIA é classe só de mídia catalogada, nunca de fonte no registro"); continue
        status = item.get("status") if texto_ok(item.get("status")) else ""
        if usage in PRODUCTION_MEDIA:
            if not texto_ok(item.get("license")): errors.append(f"{prefix}: {usage} exige license preenchida")
            elif LICENCA_PLACEHOLDER.search(item["license"]): errors.append(f"{prefix}: {usage} com licença-placeholder: {item['license']}")
            if not lista_textos_ok(item.get("purpose"), nao_vazia=True): errors.append(f"{prefix}: {usage} exige purpose não vazio")
            if "pendente" in status.lower(): errors.append(f"{prefix}: fonte de produção com status pendente: {status}")
            if item.get("commercial_use_prohibited"): errors.append(f"{prefix}: fonte de produção com commercial_use_prohibited=true")
            if usage == "PRODUCAO_COM_ATRIBUICAO" and item.get("attribution_required") is not True:
                errors.append(f"{prefix}: PRODUCAO_COM_ATRIBUICAO exige attribution_required=true")
            if item.get("attribution_required") is True and item.get("attribution_text_exact") is None and "attribution_text_exact" in item:
                errors.append(f"{prefix}: atribuição exigida com attribution_text_exact nulo")
            elif item.get("attribution_required") and not item.get("attribution_text_exact"):
                warnings.append(f"{prefix}: attribution_text_exact ainda não registrado; fechar nos créditos antes de publicar (exceção declarada)")
        else:
            for derived in (item.get("derived_measurements")
                            if isinstance(item.get("derived_measurements"), list)
                            else []):
                if isinstance(derived, dict) and derived.get("approved") is True:
                    errors.append(f"{prefix}: {usage} não pode sustentar medição/asset aprovado ({derived.get('revision')})")
        if usage == "PROIBIDO_PRODUCAO" and item.get("purpose"):
            errors.append(f"{prefix}: PROIBIDO_PRODUCAO com purpose declarado; finalidade de produção é proibida")
        if usage == "PENDENTE_VERIFICACAO":
            if not lista_textos_ok(item.get("verification_required"), nao_vazia=True): errors.append(f"{prefix}: PENDENTE_VERIFICACAO exige verification_required não vazio")
            warnings.append(f"{prefix}: PENDENTE_VERIFICACAO bloqueia publicação até verificação (exceção declarada)")
        if usage == "REFERENCIA_INTERNA" and "pendente" in status.lower():
            if not lista_textos_ok(item.get("verification_required"), nao_vazia=True):
                errors.append(f"{prefix}: REFERENCIA_INTERNA pendente exige verification_required não vazio")
            warnings.append(f"{prefix}: REFERENCIA_INTERNA pendente ({status}) bloqueia publicação comercial (exceção declarada)")
        elif usage == "REFERENCIA_INTERNA" and not texto_ok(item.get("license")):
            warnings.append(f"{prefix}: REFERENCIA_INTERNA sem licença registrada; nunca sustenta produção (exceção declarada)")
        if item.get("attribution_required") is True and item.get("attribution_text_exact") is None and usage not in PRODUCTION_MEDIA:
            warnings.append(f"{prefix}: attribution_text_exact pendente da fonte primária (exceção declarada)")
    return len(sources)


def main():
    parser = argparse.ArgumentParser(description="Valida os catálogos de referência do Bay of All Saints.")
    parser.add_argument("--root", type=Path, default=Path(".")); parser.add_argument("--area")
    args = parser.parse_args(); areas_root = args.root.resolve() / "world" / "areas"
    area_dirs = [areas_root / validar_area(args.area)] if args.area else (sorted(p for p in areas_root.iterdir() if p.is_dir()) if areas_root.is_dir() else [])
    if not area_dirs: print("Nenhuma área encontrada em world/areas.", file=sys.stderr); return 2
    all_errors, all_warnings = [], []
    registry_path = args.root.resolve() / "docs" / "references" / "SOURCE_REGISTRY.json"
    try:
        source_count = validate_source_registry(load_json(registry_path), registry_path, all_errors, all_warnings)
    except ValueError as exc:
        # Fail-closed: registro ausente/ilegível reprova, nunca é pulado.
        all_errors.append(str(exc)); source_count = 0
    for area_dir in area_dirs:
        errors, warnings = validate_area_dir(area_dir); all_errors.extend(errors); all_warnings.extend(warnings)
    for warning in all_warnings: print(f"WARNING: {warning}")
    for error in all_errors: print(f"ERROR: {error}", file=sys.stderr)
    print(f"Áreas validadas: {len(area_dirs)} | fontes validadas: {source_count} | erros: {len(all_errors)} | avisos: {len(all_warnings)}")
    return 1 if all_errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
