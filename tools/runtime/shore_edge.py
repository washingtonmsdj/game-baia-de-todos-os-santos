#!/usr/bin/env python3
"""Gera a borda do cais (boas/shore-edge-v1) da geometria real exportada.

Motivo: fonte complementar/fallback à coastline OSM para o som da
margem (medido: a coastline passa a 1,0 m do píer em runtime
(-267,-304); os 144 m anteriores eram sinal de Z trocado). Este
gerador extrai o iso-contorno em Y=contour_y dos triângulos de
chão/cais das superfícies exportadas. Nas superfícies B30 o recorte
não desce à água (terrain min Y=4,26, deck do cais Y=7,25), então a
invocação do projeto é --roles terrain --contour-y 7.1 --max-x -240:
contorno logo abaixo do deck, só na borda oeste do cais, sem a
borda sul do recorte virar margem falsa.
Sem geometria/sem contorno: exit 1, nada escrito (fail-closed).
Candidato approved:false; proveniência com sha256 da fonte.
"""
import argparse
import hashlib
import json
import math
import os
import re
import sys

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/runtime
    from json_estrito import carregar_json_estrito  # noqa: E402

SCHEMA = "boas/shore-edge-v1"
# Papéis de superfície que podem encostar na água. Prédio/veículo fora:
# fachada na água não é margem de cais.
GROUND_ROLES = {"terrain", "ground", "cais", "quay", "contencao",
                "contenção", "walkable", "road", "curb", "pier", "píer"}


def _positions_indices(entry):
    pos = entry.get("positions") or entry.get("vertices") or entry.get("position")
    # indices declarado (mesmo vazio) é a verdade da entrada: [] não é
    # ausência de índices nem autoriza inventar triangle soup das posições.
    idx = None
    for key in ("indices", "index", "faces"):
        if entry.get(key) is not None:
            idx = entry[key]
            break
    if not pos:
        return None, None
    # positions: [[x,y,z],...] ou flat [x,y,z,x,y,z...]
    if pos and isinstance(pos[0], (int, float)):
        pos = [pos[i:i + 3] for i in range(0, len(pos) - 2, 3)]
    if isinstance(idx, (list, tuple)):
        # faces aninhadas [[a,b,c],...] achatam; escalar solto fica e a
        # validação do triângulo reprova o que não for índice inteiro.
        idx = [i for item in idx
               for i in (item if isinstance(item, (list, tuple)) else (item,))]
    elif idx is not None:
        idx = []  # declarado mas ilegível: nenhum triângulo, sem soup
    return pos, idx


def _is_legacy_official(doc):
    # official_surfaces.json: positions legadas x=Blender.X,
    # y=Blender.Z (altura), z=Blender.Y -> runtime (x, y, -z).
    coords = str(doc.get("coordinates", "")) if isinstance(doc, dict) else ""
    return "Blender.Y" in coords


def iter_surface_triangles(doc):
    """(role, (x,y,z), (x,y,z), (x,y,z)) runtime das superfícies de chão."""
    legacy = _is_legacy_official(doc)
    entries = []
    if isinstance(doc, dict):
        for key in ("surfaces", "meshes", "entries", "items"):
            if isinstance(doc.get(key), list):
                entries = doc[key]
                break
        if not entries and ("positions" in doc or "vertices" in doc):
            entries = [doc]
        # dict role -> entry
        if not entries:
            for k, v in doc.items():
                if isinstance(v, dict) and ("positions" in v or "vertices" in v):
                    entries.append({"role": k, **v})
    elif isinstance(doc, list):
        entries = doc
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        role = str(entry.get("role") or entry.get("name") or "").lower()
        # role pode vir 'terrain', composto 'road_driveable'/'curb_top'
        # ou nome longo 'CAIS | contenção...': casa por token inteiro,
        # não substring — 'roadside_building'/'notterrain' contêm
        # 'road'/'terrain' mas são prédio/não-terreno, não margem.
        if role and not (set(re.findall(r"[^\W_]+", role)) & GROUND_ROLES):
            continue
        pos, idx = _positions_indices(entry)
        if not pos:
            continue
        if legacy:
            pos = [[p[0], p[1], -p[2]] for p in pos]
        if idx is not None:
            tris = (idx[i:i + 3] for i in range(0, len(idx) - 2, 3))
            for tri in tris:
                # Só índice inteiro dentro da tabela: negativo embrulharia
                # para o fim da lista e inventaria vértice/margem; bool e
                # float idem (True == 1, 1.0 lançava TypeError opaco).
                if all(type(i) is int and 0 <= i < len(pos) for i in tri):
                    yield role or "ground", pos[tri[0]], pos[tri[1]], pos[tri[2]]
        else:  # triangle soup
            for i in range(0, len(pos) - 2, 3):
                yield role or "ground", pos[i], pos[i + 1], pos[i + 2]


def contour_segments(triangles, contour_y):
    """Segmentos XZ onde triângulos cruzam Y=contour_y (marching tris)."""
    segments = []
    stats = {}
    for role, a, b, c in triangles:
        pts = []
        for p, q in ((a, b), (b, c), (c, a)):
            dy = q[1] - p[1]
            if dy == 0:
                continue
            t = (contour_y - p[1]) / dy
            if 0.0 <= t < 1.0 or (t == 1.0 and q[1] == contour_y):
                pts.append((p[0] + (q[0] - p[0]) * t,
                            p[2] + (q[2] - p[2]) * t))
        # dedupe pontos coincidentes (vértice exatamente no contorno)
        uniq = []
        for p in pts:
            if not any(math.hypot(p[0] - u[0], p[1] - u[1]) < 1e-9 for u in uniq):
                uniq.append(p)
        if len(uniq) == 2 and math.hypot(uniq[1][0] - uniq[0][0],
                                         uniq[1][1] - uniq[0][1]) > 1e-9:
            segments.append((uniq[0], uniq[1]))
            stats[role] = stats.get(role, 0) + 1
    return segments, stats


def chain_segments(segments, snap=0.01):
    """Encadeia segmentos em polilinhas por endpoints coincidentes."""
    def key(p):
        return (round(p[0] / snap), round(p[1] / snap))
    adjacency = {}
    for i, (a, b) in enumerate(segments):
        adjacency.setdefault(key(a), []).append(i)
        adjacency.setdefault(key(b), []).append(i)
    used = [False] * len(segments)
    lines = []
    for i, (a, b) in enumerate(segments):
        if used[i]:
            continue
        used[i] = True
        line = [a, b]
        for end in (-1, 0):  # estende p/ frente, depois p/ trás
            while True:
                tip = line[end]
                nxt = None
                for j in adjacency.get(key(tip), []):
                    if used[j]:
                        continue
                    c, d = segments[j]
                    if key(c) == key(tip):
                        nxt = (j, d)
                    elif key(d) == key(tip):
                        nxt = (j, c)
                    if nxt:
                        break
                if not nxt:
                    break
                used[nxt[0]] = True
                if end == -1:
                    line.append(nxt[1])
                else:
                    line.insert(0, nxt[1])
        lines.append(line)
    return lines


def line_length(line):
    return sum(math.hypot(b[0] - a[0], b[1] - a[1])
               for a, b in zip(line, line[1:]))


def simplify(line, tol):
    """Douglas-Peucker iterativo (tol em metros)."""
    if len(line) <= 2 or tol <= 0:
        return line
    keep = [False] * len(line)
    keep[0] = keep[-1] = True
    stack = [(0, len(line) - 1)]
    while stack:
        i0, i1 = stack.pop()
        ax, az = line[i0]
        bx, bz = line[i1]
        dx, dz = bx - ax, bz - az
        norm = math.hypot(dx, dz) or 1.0
        worst, wi = tol, -1
        for i in range(i0 + 1, i1):
            px, pz = line[i]
            dist = abs((px - ax) * dz - (pz - az) * dx) / norm
            if dist > worst:
                worst, wi = dist, i
        if wi >= 0:
            keep[wi] = True
            stack.append((i0, wi))
            stack.append((wi, i1))
    return [p for p, k in zip(line, keep) if k]


def build_shore_edge(doc, *, contour_y=1.0, water_level=0.35,
                     min_line_m=5.0, simplify_tol_m=0.5, source=None,
                     roles=None, max_x=None):
    # Parâmetro não-finito não gera candidato: water_level NaN/inf saía
    # no JSON (inválido p/ parser estrito) e simplify_tol_m NaN colapsava
    # a polilinha nos extremos, inventando margem reta. Bool idem.
    for nome, valor in (("contour_y", contour_y),
                        ("water_level", water_level),
                        ("min_line_m", min_line_m),
                        ("simplify_tol_m", simplify_tol_m),
                        ("max_x", max_x)):
        if valor is None and nome == "max_x":
            continue
        if type(valor) not in (int, float) or not math.isfinite(valor):
            return None, {"segments": 0, "by_role": {}, "lines": 0,
                          "reason": f"parâmetro inválido: {nome}"}
    tris = iter_surface_triangles(doc)
    if roles:
        tris = (t for t in tris if t[0] in roles)
    segments, stats = contour_segments(tris, contour_y)
    if max_x is not None:
        segments = [s for s in segments
                    if (s[0][0] + s[1][0]) / 2 <= max_x]
        stats = {"filtered_max_x": max_x, "segments_after_filter": len(segments),
                 **stats}
    lines = [simplify(l, simplify_tol_m)
             for l in chain_segments(segments)
             if line_length(l) >= min_line_m]
    lines = [l for l in lines if len(l) >= 2]
    if not lines:
        return None, {"segments": len(segments), "by_role": stats, "lines": 0}
    polylines = [[[round(x, 3), round(z, 3)] for x, z in l] for l in lines]
    out = {
        "schema": SCHEMA,
        "approved": False,
        "candidate": True,
        "coordinate_space": "runtime_xz",
        "water_level_m": water_level,
        "contour_y_m": contour_y,
        "source": source,
        "stats": {
            "contour_segments": len(segments),
            "segments_by_role": stats,
            "polylines": len(polylines),
            "points": sum(len(l) for l in polylines),
            "total_length_m": round(sum(line_length(l) for l in lines), 1),
            "min_line_m": min_line_m,
            "simplify_tol_m": simplify_tol_m,
        },
        "polylines": polylines,
    }
    return out, out["stats"]


def distance_to_polylines(polylines, px, pz):
    best = None
    for line in polylines:
        for a, b in zip(line, line[1:]):
            dx, dz = b[0] - a[0], b[1] - a[1]
            length2 = dx * dx + dz * dz
            t = 0.0 if not length2 else max(
                0.0, min(1.0, ((px - a[0]) * dx + (pz - a[1]) * dz) / length2))
            d = math.hypot(px - (a[0] + dx * t), pz - (a[1] + dz * t))
            if best is None or d < best:
                best = d
    return best


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--surfaces", required=True, help="surfaces.json exportado")
    ap.add_argument("--out", help="shore-edge.json de saída (sem isto, só --check)")
    ap.add_argument("--check", action="store_true", help="só mede, não escreve")
    ap.add_argument("--contour-y", type=float, default=1.0)
    ap.add_argument("--water-level", type=float, default=0.35)
    ap.add_argument("--min-line-m", type=float, default=5.0)
    ap.add_argument("--simplify-tol-m", type=float, default=0.5)
    ap.add_argument("--roles", help="papéis separados por vírgula (ex.: terrain)")
    ap.add_argument("--max-x", type=float,
                    help="só segmentos com X médio <= isto (borda oeste)")
    args = ap.parse_args(argv)

    with open(args.surfaces, "rb") as f:
        raw = f.read()
    # Parser estrito SSOT: chave duplicada fazia a última vencer em
    # silêncio ("surfaces":[] depois superfícies gerava a candidata, e
    # "source" duplicado trocava a proveniência declarada); NaN/overflow
    # em coordenada caía no "sem contorno" genérico. Entrada inválida
    # reprova nomeada, nada escrito (sonda 18/12).
    try:
        doc = carregar_json_estrito(raw)
    except (ValueError, UnicodeDecodeError) as exc:
        print(json.dumps({"ok": False,
                          "reason": f"entrada inválida: {exc}"},
                         ensure_ascii=False))
        return 1
    source = {
        "kind": "surfaces-contour",
        "file": os.path.basename(args.surfaces),
        "sha256": hashlib.sha256(raw).hexdigest(),
        "bytes": len(raw),
        "declared_source": doc.get("source") if isinstance(doc, dict) else None,
        "declared_source_sha256": (doc.get("source_sha256")
                                   if isinstance(doc, dict) else None),
        "declared_revision": doc.get("revision") if isinstance(doc, dict) else None,
        "coordinates": doc.get("coordinates") if isinstance(doc, dict) else None,
    }
    out, stats = build_shore_edge(
        doc, contour_y=args.contour_y, water_level=args.water_level,
        min_line_m=args.min_line_m, simplify_tol_m=args.simplify_tol_m,
        source=source,
        roles=set(args.roles.split(",")) if args.roles else None,
        max_x=args.max_x)
    if out is None:
        print(json.dumps({"ok": False, "reason": "sem contorno de margem",
                          **stats}, ensure_ascii=False))
        return 1
    probes = {"spawn_rua_chile": (-16.28, 84.76),
              "pier_cairu_runtime": (-267.43, -303.8),
              "mercado_aprox_runtime": (-240.0, -260.0)}
    report = {"ok": True, **stats, "distances_m": {
        k: round(distance_to_polylines(out["polylines"], x, z), 2)
        for k, (x, z) in probes.items()}}
    if args.out and not args.check:
        tmp = args.out + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, separators=(",", ":"),
                      allow_nan=False)
            f.write("\n")
        os.replace(tmp, args.out)
        report["written"] = args.out
        report["written_bytes"] = os.path.getsize(args.out)
    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
