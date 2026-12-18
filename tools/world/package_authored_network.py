#!/usr/bin/env python3
"""Empacota a rede autoral (perfil network) para o runtime, por setores.

Entrada: documento gerado por tools/world/authored_streets.py --profile network
(com gates). Saída (diretório do runtime):

  manifest.json      índice: setores, arquivos, sha256, gates, fallback declarado
  global.json        só o que o runtime usa: navegação, rede viária, marcação,
                     colisão de prédio recortada, resumo de gates
  sector_<i>_<j>.bin malhas do setor (Float32 posições + Uint32 índices, LE),
                     prontas para BufferAttribute/Rapier sem parse de JSON

Cada triângulo vai para o setor do seu centróide (XZ); vértices reindexados
por setor. Determinístico: mesma entrada -> mesmos bytes. --check refaz em
memória e exige igualdade byte a byte com o que está no disco (fail-closed).
Sem gates aprovados no documento, --write recusa (o jogo é fail-closed);
--allow-rejected grava pacote marcado gates.passed=false (só laboratório).

--verify-manifest confere o pacote já gravado SEM o documento-fonte
(65,8 MB em artifacts/, ausente num clone limpo): manifest x global.json
(sha/bytes), cada setor em disco (ponteiro LFS: oid/size contra o
manifest; materializado: sha256/bytes do conteúdo), approved=false,
gates.passed e nenhum setor extra/ausente. É o check da CI; o --check
completo continua sendo a prova de regeneração byte a byte.
"""
import argparse
import hashlib
import json
import math
import os
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.json_estrito import carregar_json_estrito
from tools.runtime.lfs_pointer import read_lfs_pointer

SCHEMA = "authored-streets-network-package/v1"
GLOBAL_SCHEMA = "authored-streets-network-global/v1"
DEFAULT_INPUT = "artifacts/authored-streets/mvp-network.json"
DEFAULT_OUT = "prototypes/threejs-water-lab/public/data/authored-streets/network"
RUNTIME_KEYS = ("decals", "navigation", "road_network", "building_collision")
MESH_KEYS = ("layer", "role", "collision", "material", "source", "classification")


def _sha(b):
    return hashlib.sha256(b).hexdigest()


def _dump(obj):
    return (json.dumps(obj, ensure_ascii=False, sort_keys=True,
                       separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")


def _ler_doc_objeto(path, label):
    """(doc, erro): JSON estrito SSOT com raiz objeto, ou erro nomeado.

    Com json.load cru, chave duplicada fazia a última vencer: um
    manifest com "approved":true depois false (ou gates.passed
    false depois true) passava no --verify-manifest da CI, e raiz
    lista / gates texto crashavam com AttributeError em vez de
    reprovar nomeado (sonda 18/12)."""
    try:
        with open(path, "rb") as f:
            doc = carregar_json_estrito(f.read())
    except (OSError, ValueError) as exc:
        return None, f"{label} ilegível: {exc}"
    if not isinstance(doc, dict):
        return None, f"{label} ilegível: raiz deve ser objeto"
    return doc, None


def build(doc, doc_bytes, sector_m, allow_rejected=False):
    gates = doc.get("gates", {})
    if not isinstance(gates, dict):
        gates = {}
    # Só true booleano aprova: bool("false") é True e gravaria
    # gates.passed=true no manifesto a partir de gate reprovado.
    passed = gates.get("passed") is True
    if not passed and not allow_rejected:
        raise SystemExit("documento com gates reprovados: pacote do jogo recusado "
                         "(use --allow-rejected só para laboratório)")
    if doc.get("approved") is not False:
        raise SystemExit("documento deve ter approved=false")
    # limites e grade
    xs, zs = [], []
    for m in doc["meshes"]:
        p = m["positions"]
        xs.extend(p[0::3]); zs.extend(p[2::3])
    x0 = math.floor(min(xs) / sector_m) * sector_m
    z0 = math.floor(min(zs) / sector_m) * sector_m
    sectors = {}
    for mi, m in enumerate(doc["meshes"]):
        p, idx = m["positions"], m["indices"]
        for k in range(0, len(idx), 3):
            a, b, c = idx[k], idx[k + 1], idx[k + 2]
            cx = (p[3 * a] + p[3 * b] + p[3 * c]) / 3.0
            cz = (p[3 * a + 2] + p[3 * b + 2] + p[3 * c + 2]) / 3.0
            key = (int(math.floor((cx - x0) / sector_m)), int(math.floor((cz - z0) / sector_m)))
            sectors.setdefault(key, {}).setdefault(mi, []).append(k)
    files = {}
    man_sectors = []
    for key in sorted(sectors):
        buf = bytearray()
        entries = []
        tri_total = 0
        for mi in sorted(sectors[key]):
            m = doc["meshes"][mi]
            p, idx = m["positions"], m["indices"]
            remap = {}
            pos = []
            ind = []
            for k in sectors[key][mi]:
                for v in idx[k:k + 3]:
                    r = remap.get(v)
                    if r is None:
                        r = remap[v] = len(remap)
                        pos.extend(p[3 * v:3 * v + 3])
                    ind.append(r)
            po = len(buf)
            buf += struct.pack("<%df" % len(pos), *pos)
            io = len(buf)
            buf += struct.pack("<%dI" % len(ind), *ind)
            entries.append({**{k_: m[k_] for k_ in MESH_KEYS if k_ in m},
                            "positions": [po, len(pos)], "indices": [io, len(ind)]})
            tri_total += len(ind) // 3
        name = "sector_%d_%d.bin" % key
        files[name] = bytes(buf)
        man_sectors.append({"id": "%d_%d" % key, "file": name, "bytes": len(buf), "sha256": _sha(bytes(buf)),
                            "bounds_xz": [x0 + key[0] * sector_m, z0 + key[1] * sector_m,
                                          x0 + (key[0] + 1) * sector_m, z0 + (key[1] + 1) * sector_m],
                            "triangles": tri_total, "meshes": entries})
    # resumo do contrato de travessias (onda 2, tarefa 8): o runtime e
    # os testes leem do global/manifesto sem abrir o documento inteiro;
    # os campos por travessia já viajam em navigation/road_network
    crossing_gates = {k: gates[k] for k in (
        "crossings_total", "crossings_marked", "crossings_unmarked",
        "crossings_without_control", "crossings_by_control_type",
        "crossings_excluded", "crossings_long_kept",
        "crossings_without_conflict",
        "nav_largest_share_after_exclusions") if k in gates}
    glob = {"schema": GLOBAL_SCHEMA, "id": doc["id"], "status": doc["status"], "approved": False,
            "generated_by": doc.get("generated_by"),
            **({"crossing_gates": crossing_gates} if crossing_gates else {}),
            **{k: doc[k] for k in RUNTIME_KEYS if k in doc}}
    gbytes = _dump(glob)
    files["global.json"] = gbytes
    manifest = {
        "schema": SCHEMA, "id": doc["id"], "doc_schema": doc.get("schema"),
        "status": doc["status"], "approved": False,
        "gates": {"passed": passed, "hard_errors": gates.get("hard_errors", []),
                  "declared_blocker_errors": gates.get("declared_blocker_errors", []),
                  **({"crossings": crossing_gates} if crossing_gates else {})},
        "source": {"doc_sha256": _sha(doc_bytes), "doc_bytes": len(doc_bytes),
                   "generated_by": doc.get("generated_by")},
        "coordinate_space": doc.get("coordinate_space"),
        "sector_size_m": sector_m, "origin_xz": [x0, z0],
        "sectors": man_sectors,
        "global": {"file": "global.json", "bytes": len(gbytes), "sha256": _sha(gbytes)},
        "encoding": "little-endian; positions Float32 (x, y, z); indices Uint32 por malha e setor",
        "fallback": {"declared": True,
                     "order": ["rede (este pacote, gates aprovados)",
                               "corredor chile-ajuda-vassouras.json (gated)",
                               "cidade sem ruas autorais (urban_slice)"],
                     "reason": "carregamento fail-closed: pacote ausente, hash divergente ou gates reprovados "
                               "cai para o próximo nível e o motivo fica no resumo do runtime"},
        "generated_by": "tools/world/package_authored_network.py",
    }
    files["manifest.json"] = _dump(manifest)
    return files, manifest


def _verify_file(out, name, expected_sha, expected_bytes, label):
    """Erro (str) ou None: arquivo em disco x sha/bytes do manifest,
    aceitando ponteiro LFS cujo oid/size conferem."""
    path = os.path.join(out, name)
    if not os.path.isfile(path):
        return f"ausente: {name} ({label})"
    try:
        pointer = read_lfs_pointer(path)
    except ValueError:
        return f"ponteiro LFS malformado: {name} ({label})"
    if pointer is not None:
        if pointer["oid"] != expected_sha or pointer["size"] != expected_bytes:
            return (f"diverge (ponteiro LFS): {name} oid={pointer['oid']} "
                    f"size={pointer['size']} != manifest "
                    f"sha256={expected_sha} bytes={expected_bytes}")
        return None
    with open(path, "rb") as f:
        data = f.read()
    if len(data) != expected_bytes or _sha(data) != expected_sha:
        return (f"diverge: {name} sha256={_sha(data)} bytes={len(data)} "
                f"!= manifest sha256={expected_sha} bytes={expected_bytes}")
    return None


def verify_manifest(out):
    """Erros do pacote gravado em `out`, sem o documento-fonte.

    Lista vazia = manifest, global e setores fecham entre si (setores
    podem estar em ponteiro LFS) com approved=false e gates.passed.
    """
    errors = []
    man_path = os.path.join(out, "manifest.json")
    if not os.path.isfile(man_path):
        return ["ausente: manifest.json"]
    try:
        if read_lfs_pointer(man_path) is not None:
            return ["manifest.json é ponteiro LFS não materializado"]
    except ValueError:
        return ["ponteiro LFS malformado: manifest.json"]
    man, err = _ler_doc_objeto(man_path, "manifest.json")
    if err:
        return [err]
    if man.get("schema") != SCHEMA:
        errors.append(f"manifest schema inesperado: {man.get('schema')!r}")
    if man.get("approved") is not False:
        errors.append("manifest approved deve ser false (candidata)")
    gates = man.get("gates")
    if not isinstance(gates, dict):
        errors.append("manifest gates deve ser objeto")
        gates = {}
    if gates.get("passed") is not True:
        errors.append("manifest gates.passed deve ser true")
    if not isinstance(gates.get("hard_errors"), list) or gates["hard_errors"]:
        errors.append(f"manifest gates.hard_errors deve ser lista vazia: "
                      f"{gates.get('hard_errors')!r}")
    glob = man.get("global")
    if not isinstance(glob, dict):
        glob = {}
    if glob.get("file") != "global.json":
        errors.append(f"manifest global.file inesperado: {glob.get('file')!r}")
    else:
        err = _verify_file(out, "global.json", glob.get("sha256"),
                           glob.get("bytes"), "global")
        if err:
            errors.append(err)
        elif read_lfs_pointer(os.path.join(out, "global.json")) is None:
            gdoc, err = _ler_doc_objeto(
                os.path.join(out, "global.json"), "global.json")
            if err:
                errors.append(err)
            else:
                if gdoc.get("approved") is not False:
                    errors.append("global.json approved deve ser false")
                if gdoc.get("id") != man.get("id"):
                    errors.append(f"global.json id {gdoc.get('id')!r} != "
                                  f"manifest id {man.get('id')!r}")
    sectors = man.get("sectors")
    if not isinstance(sectors, list) or not sectors:
        return errors + ["manifest sectors ausente ou vazio"]
    seen = set()
    for sector in sectors:
        if not isinstance(sector, dict):
            errors.append(f"setor não-objeto no manifest: {sector!r}")
            continue
        name = sector.get("file")
        if not isinstance(name, str):
            name = ""
        if (os.path.basename(name) != name
                or not (name.startswith("sector_") and name.endswith(".bin"))):
            errors.append(f"setor com file inválido: {name!r}")
            continue
        if name in seen:
            errors.append(f"setor duplicado no manifest: {name}")
            continue
        seen.add(name)
        err = _verify_file(out, name, sector.get("sha256"),
                           sector.get("bytes"), f"setor {sector.get('id')}")
        if err:
            errors.append(err)
    extra = sorted(n for n in os.listdir(out)
                   if n.startswith("sector_") and n.endswith(".bin")
                   and n not in seen)
    errors += [f"sobra: {n} (setor fora do manifest)" for n in extra]
    return errors


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--input", default=DEFAULT_INPUT)
    ap.add_argument("--out-dir", default=DEFAULT_OUT)
    ap.add_argument("--sector-m", type=float, default=256.0)
    ap.add_argument("--allow-rejected", action="store_true", help="só laboratório: pacote com gates.passed=false")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--write", action="store_true")
    g.add_argument("--check", action="store_true")
    g.add_argument("--verify-manifest", action="store_true",
                   help="confere manifest/global/setores gravados sem o "
                        "documento-fonte (setores podem ser ponteiro LFS)")
    a = ap.parse_args(argv)
    out = os.path.join(a.root, a.out_dir)
    if a.verify_manifest:
        errors = verify_manifest(out)
        if errors:
            print("\n".join(errors), file=sys.stderr)
            return 1
        man, _ = _ler_doc_objeto(os.path.join(out, "manifest.json"),
                                 "manifest.json")
        print("manifest confere: %d setores, approved=false, "
              "gates.passed=true (sem documento-fonte)"
              % len(man["sectors"]))
        return 0
    src = os.path.join(a.root, a.input)
    with open(src, "rb") as f:
        doc_bytes = f.read()
    # Estrito também na fonte: "passed":false depois true (ou
    # approved duplicado) empacotaria gate reprovado como aprovado.
    try:
        doc = carregar_json_estrito(doc_bytes)
    except ValueError as exc:
        raise SystemExit(f"documento-fonte ilegível: {exc}") from None
    if not isinstance(doc, dict):
        raise SystemExit("documento-fonte ilegível: raiz deve ser objeto")
    files, man = build(doc, doc_bytes, a.sector_m, a.allow_rejected)
    if a.check:
        bad = []
        for name, data in sorted(files.items()):
            path = os.path.join(out, name)
            if not os.path.exists(path):
                bad.append("ausente: " + name); continue
            with open(path, "rb") as f:
                if f.read() != data:
                    bad.append("diverge: " + name)
        extra = [n for n in (os.listdir(out) if os.path.isdir(out) else [])
                 if (n.startswith("sector_") or n in ("manifest.json", "global.json")) and n not in files]
        bad += ["sobra: " + n for n in extra]
        if bad:
            print("\n".join(bad), file=sys.stderr)
            return 1
        print("pacote idêntico: %d arquivos, %d setores" % (len(files), len(man["sectors"])))
        return 0
    os.makedirs(out, exist_ok=True)
    for n in os.listdir(out):
        if n.startswith("sector_") and n not in files:
            os.remove(os.path.join(out, n))
    for name, data in sorted(files.items()):
        with open(os.path.join(out, name), "wb") as f:
            f.write(data)
    tot = sum(len(d) for d in files.values())
    print("gravado %s: %d setores, %.1f MB (doc %.1f MB), gates.passed=%s" % (
        out, len(man["sectors"]), tot / 1e6, len(doc_bytes) / 1e6, man["gates"]["passed"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
