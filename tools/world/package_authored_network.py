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
"""
import argparse
import hashlib
import json
import math
import os
import struct
import sys

SCHEMA = "authored-streets-network-package/v1"
GLOBAL_SCHEMA = "authored-streets-network-global/v1"
DEFAULT_INPUT = "artifacts/authored-streets/mvp-network.json"
DEFAULT_OUT = "prototypes/threejs-water-lab/public/data/authored-streets/network"
RUNTIME_KEYS = ("decals", "navigation", "road_network", "building_collision")
MESH_KEYS = ("layer", "role", "collision", "material", "source", "classification")


def _sha(b):
    return hashlib.sha256(b).hexdigest()


def _dump(obj):
    return (json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def build(doc, doc_bytes, sector_m, allow_rejected=False):
    gates = doc.get("gates", {})
    passed = bool(gates.get("passed"))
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
    glob = {"schema": GLOBAL_SCHEMA, "id": doc["id"], "status": doc["status"], "approved": False,
            "generated_by": doc.get("generated_by"), **{k: doc[k] for k in RUNTIME_KEYS if k in doc}}
    gbytes = _dump(glob)
    files["global.json"] = gbytes
    manifest = {
        "schema": SCHEMA, "id": doc["id"], "doc_schema": doc.get("schema"),
        "status": doc["status"], "approved": False,
        "gates": {"passed": passed, "hard_errors": gates.get("hard_errors", []),
                  "declared_blocker_errors": gates.get("declared_blocker_errors", [])},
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
    a = ap.parse_args(argv)
    src = os.path.join(a.root, a.input)
    with open(src, "rb") as f:
        doc_bytes = f.read()
    doc = json.loads(doc_bytes)
    files, man = build(doc, doc_bytes, a.sector_m, a.allow_rejected)
    out = os.path.join(a.root, a.out_dir)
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
