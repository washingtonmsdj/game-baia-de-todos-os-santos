#!/usr/bin/env python3
"""Auditoria de seção de rua — antes (fita do urban_slice) × depois (malha
autoral), mesmo método e mesmo eixo.

Cortes transversais a cada `--step` m ao longo das rotas do
`urban_slice.json` (eixo OSM candidato), sonda de 10 cm em ±8 m. Mede por
corte: largura contínua de pista, deslocamento do centro da pista em
relação ao eixo, camadas sobrepostas, declividade transversal, cota no
eixo (greide e ondulação), degrau pista→meio-fio. Somente leitura;
biblioteca padrão.

Uso:
    python tools/world/audit_street_sections.py --root . \\
        --output docs/reports/streets/chile_ajuda_vassouras_before_after.json
"""
import argparse
import hashlib
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import authored_streets as st  # noqa: E402

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/world
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

SLICE = st.INPUTS["urban_slice"]
AUTHORED = st.DEFAULT_OUTPUT


def _sha(path):
    return st.sha256_file(path)


def measure(road_meshes, curb_meshes, routes, step=2.0, half=8.0, probe=0.1):
    road = st.SurfaceSampler(road_meshes)
    curb = st.SurfaceSampler(curb_meshes) if curb_meshes else None
    cuts = []
    for route in routes:
        pts = route["points"]
        edges = route.get("edge_ids", [])
        for i in range(len(pts) - 1):
            a = (pts[i][0], pts[i][2]); b = (pts[i + 1][0], pts[i + 1][2])
            L = st.norm(st.sub(b, a))
            if L < 1.0:
                continue
            t = st.unit(st.sub(b, a)); n = st.right_of(t)
            s = 1.0
            while s < L - 1.0 + 1e-9:
                c = st.add(a, st.mul(t, s))
                prof = []
                k = -half
                while k <= half + 1e-9:
                    q = st.add(c, st.mul(n, k))
                    hs = road.heights(q[0], q[1])
                    prof.append((round(k, 2), [h for h, _ in hs]))
                    k += probe
                on = [o for o, hs in prof if hs]
                rec = {"route": route["id"], "edge": edges[i] if i < len(edges) else None,
                       "s": round(s, 1)}
                if not on:
                    rec["width_m"] = 0.0
                    cuts.append(rec)
                    s += step
                    continue
                runs, cur = [], [on[0]]
                for o in on[1:]:
                    if o - cur[-1] <= probe + 1e-6:
                        cur.append(o)
                    else:
                        runs.append(cur); cur = [o]
                runs.append(cur)
                run = min(runs, key=lambda r: min(abs(x) for x in r))
                dp = dict(prof)
                yl = max(dp[run[0]]); yr = max(dp[run[-1]])
                y0 = [hs for o, hs in prof if abs(o) < probe / 2 + 1e-6]
                w = run[-1] - run[0] + probe
                rec.update({
                    "width_m": round(w, 2),
                    "center_offset_m": round((run[0] + run[-1]) / 2, 2),
                    "max_layers": max(len(hs) for _, hs in prof),
                    "y_axis": round(max(y0[0]), 3) if y0 and y0[0] else None,
                    "crossfall_pct": round((yl - yr) / w * 100, 2),
                    "runs": len(runs),
                    "saturated": w >= 2 * half - probe,
                })
                if curb:
                    steps = []
                    for o, y in ((run[0] - 0.25, yl), (run[-1] + 0.25, yr)):
                        q = st.add(c, st.mul(n, o))
                        h = curb.top(q[0], q[1])
                        if h is not None:
                            steps.append(round(h - y, 3))
                    rec["curb_step_m"] = steps
                cuts.append(rec)
                s += step
    return cuts


def summarize(cuts, step):
    by = {}
    for c in cuts:
        by.setdefault(c["edge"], []).append(c)
    out = {"cuts": len(cuts),
           "cuts_without_road_on_axis": sum(1 for c in cuts if c["width_m"] == 0),
           "cuts_with_overlap_layers": sum(1 for c in cuts if c.get("max_layers", 0) > 1),
           "cuts_saturated_probe": sum(1 for c in cuts if c.get("saturated")),
           "edges": {}}
    allcf, allg, alld2, allcurb = [], [], [], []
    for e, cs in sorted(by.items(), key=lambda kv: str(kv[0])):
        cs = sorted(cs, key=lambda c: c["s"])
        w = [c["width_m"] for c in cs if c["width_m"] > 0 and not c.get("saturated")]
        cf = [abs(c["crossfall_pct"]) for c in cs if "crossfall_pct" in c and not c.get("saturated")]
        ys = [c["y_axis"] for c in cs if c.get("y_axis") is not None]
        g = [(ys[i + 1] - ys[i]) / step * 100 for i in range(len(ys) - 1)]
        d2 = [abs(ys[i + 2] - 2 * ys[i + 1] + ys[i]) for i in range(len(ys) - 2)]
        off = [abs(c["center_offset_m"]) for c in cs if "center_offset_m" in c and not c.get("saturated")]
        curb = [v for c in cs for v in c.get("curb_step_m", [])]
        allcf += cf; allg += [abs(x) for x in g]; alld2 += d2; allcurb += curb
        out["edges"][str(e)] = {
            "cuts": len(cs),
            "width_m": {"min": min(w), "median": st.median(w), "max": max(w)} if w else None,
            "crossfall_abs_max_pct": round(max(cf), 2) if cf else None,
            "grade_pct": {"min": round(min(g), 2), "max": round(max(g), 2)} if g else None,
            "second_diff_max_m": round(max(d2), 3) if d2 else None,
            "axis_offset_max_m": round(max(off), 2) if off else None,
            "curb_steps_m": {"count": len(curb), "min": min(curb), "max": max(curb)} if curb else None,
        }
    out["overall"] = {
        "crossfall_abs_max_pct": round(max(allcf), 2) if allcf else None,
        "crossfall_abs_p95_pct": round(st.percentile(allcf, 0.95), 2) if allcf else None,
        "grade_abs_max_pct": round(max(allg), 2) if allg else None,
        "second_diff_max_m": round(max(alld2), 3) if alld2 else None,
        "curb_step_samples": len(allcurb),
        "curb_step_median_m": st.median(allcurb) if allcurb else None,
    }
    return out


def _ler_doc_objeto(path):
    # Parser estrito SSOT: chave duplicada fazia a última vencer em
    # silêncio, NaN atravessava a medição e raiz lista lançava
    # TypeError opaco (sonda 18/12).
    with open(path, encoding="utf-8") as f:
        texto = f.read()
    try:
        doc = carregar_json_estrito(texto)
    except ValueError as exc:
        raise SystemExit(f"entrada inválida {path}: {exc}") from exc
    if not isinstance(doc, dict):
        raise SystemExit(f"entrada inválida {path}: raiz não é objeto")
    return doc


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--step", type=float, default=2.0)
    ap.add_argument("--output")
    a = ap.parse_args(argv)
    # step 0/negativo prendia o laço de cortes para sempre; inf/nan
    # aprovava auditoria vazia com rc 0 (sonda 18/12).
    if not math.isfinite(a.step) or a.step <= 0:
        raise SystemExit(f"--step inválido: {a.step!r} (finito > 0)")
    sp = os.path.join(a.root, SLICE)
    ap_ = os.path.join(a.root, AUTHORED)
    sl = _ler_doc_objeto(sp)
    au = _ler_doc_objeto(ap_)
    surf = {s["role"]: s for s in sl["surfaces"]}
    before_road = [surf["road"]]
    before_curb = [surf[r] for r in ("curb", "walkable") if r in surf]
    after_road = [m for m in au["meshes"] if m["layer"] == "visual"
                  and m["role"] in ("carriageway", "gutter", "intersection")]
    after_curb = [m for m in au["meshes"] if m["layer"] == "visual"
                  and m["role"] in ("curb_top", "sidewalk", "ramp")]
    routes = sl["routes"]
    before = measure(before_road, before_curb, routes, a.step)
    after = measure(after_road, after_curb, routes, a.step)
    tri = lambda ms: sum(len(m["indices"]) // 3 for m in ms)
    report = {
        "schema": "boas/street-section-audit-v1",
        "method": "cortes a cada %.1f m nas rotas do urban_slice (eixo OSM candidato), sonda 0,1 m em ±8 m" % a.step,
        "inputs": {"urban_slice": {"path": SLICE, "sha256": _sha(sp)},
                   "authored_streets": {"path": AUTHORED, "sha256": _sha(ap_)}},
        "notes": [
            "larguras 'saturated' = pista cobre toda a sonda (mancha de cruzamento): excluídas das estatísticas",
            "antes: superfícies road/curb/walkable do slice; depois: carriageway+gutter+intersection / curb_top+sidewalk+ramp",
            "nenhuma largura é medida real; ver width_status no arquivo autoral",
        ],
        "before": {"triangles_road": tri(before_road), "triangles_all_surfaces": tri(sl["surfaces"]),
                   "draw_groups_surfaces": len(sl["surfaces"]),
                   "summary": summarize(before, a.step)},
        "after": {"triangles_visual": au["stats"]["triangles_visual_total"],
                  "triangles_collision": au["stats"]["triangles_collision_total"],
                  "visual_materials": au["stats"]["visual_materials"],
                  "summary": summarize(after, a.step)},
        "cuts": {"before": before, "after": after},
    }
    txt = json.dumps(report, ensure_ascii=False, indent=1, sort_keys=True,
                     allow_nan=False) + "\n"
    if a.output:
        path = os.path.join(a.root, a.output)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(txt)
        print("gravado", a.output)
    print(json.dumps({"before": report["before"]["summary"]["overall"],
                      "after": report["after"]["summary"]["overall"]}, ensure_ascii=False, indent=1,
                     allow_nan=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
