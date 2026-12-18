#!/usr/bin/env python3
"""Drape de zebra/rampas sobre as superfícies reais do slice.

Lê `crossing-geometry.json` (boas/crossing-geometry-v1, geometria
candidata com support=pending/drape_required) e as superfícies de
`urban_slice.json` (road/walkable/curb/terrain indexadas, runtime
X,Y,Z), mede o suporte vertical de cada peça e emite o mesmo
documento enriquecido, no mesmo arquivo por padrão:

- zebra: grade subdividida (linhas a cada <=1 m, 3 colunas) com Y =
  suporte medido + paint_offset; papel do suporte registrado por
  amostra. Sem suporte numa amostra, a peça continua
  `support=unsupported_partial` — Y original mantido ali, sem snap.
- rampa de meio-fio: Y dos cantos = suporte medido nas duas bordas;
  `rise_m`/`slope_real` são medidos, não os 0,15 m assumidos. Sem
  desnível (`curb_not_found`), inclinação acima de 1:12
  (`slope_exceeds_1_12`, com `required_run_m`) ou borda alta sobre a
  pista (`high_edge_on_road`) são vereditos declarados, não conserto
  silencioso. Interior da cunha é linear entre bordas medidas e
  auditado contra o suporte (enterrada se o chão fura a cunha).

Honestidade: drape sobre superfície exportada não aprova nada.
`approved=false` em tudo, largura 1,7 m segue não verificada e o
slice segue `terrain_review`. Proveniência: sha256 das superfícies e
da geometria de entrada entram no documento; `--check` reprova
arquivo velho em relação às entradas. Determinístico, sem timestamp,
escrita atômica. Erro estrutural falha fechado: nada é escrito.
"""
import argparse
import hashlib
import json
import math
import os
import sys
from collections import Counter, defaultdict

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/runtime
    from json_estrito import carregar_json_estrito  # noqa: E402

ROLES = {"road", "street", "asphalt", "walkable", "terrain", "crossing",
         "curb", "steps", "sidewalk", "platform", "ground", "pier", "deck"}
ROAD_ROLES = {"road", "street", "asphalt"}
CELL = 4.0
MAX_SLOPE = 1.0 / 12.0
SLOPE_TOL = 0.005
CURB_MIN_M = 0.02
GRID_STEP_M = 1.0
GRID_MAX_ROWS = 17


def _r3(p):
    return [round(c, 3) for c in p]


def load_surfaces(data):
    for key in ("surfaces", "meshes"):
        if isinstance(data.get(key), list):
            return data[key]
    for key in ("config", "urban_slice", "world"):
        sub = data.get(key)
        if isinstance(sub, dict) and isinstance(sub.get("surfaces"), list):
            return sub["surfaces"]
    return []


def triangles(surfaces):
    """[(role, a, b, c)] das malhas indexadas com papel conhecido."""
    out = []
    for mesh in surfaces or []:
        role = (mesh.get("role") or "").lower()
        if role not in ROLES:
            continue
        p, idx = mesh.get("positions") or [], mesh.get("indices") or []
        for i in range(0, len(idx) - 2, 3):
            vs = []
            for k in idx[i:i + 3]:
                if k * 3 + 2 >= len(p):
                    vs = None
                    break
                vs.append((p[k * 3], p[k * 3 + 1], p[k * 3 + 2]))
            if vs and all(math.isfinite(c) for v in vs for c in v):
                out.append((role, vs[0], vs[1], vs[2]))
    return out


class SupportIndex:
    def __init__(self, tris):
        self.tris = tris
        self.grid = defaultdict(list)
        for t in tris:
            xs = [v[0] for v in t[1:]]
            zs = [v[2] for v in t[1:]]
            for gx in range(int(min(xs) // CELL), int(max(xs) // CELL) + 1):
                for gz in range(int(min(zs) // CELL),
                                int(max(zs) // CELL) + 1):
                    self.grid[(gx, gz)].append(t)

    @staticmethod
    def _bary_y(t, x, z):
        (ax, ay, az), (bx, by, bz), (cx, cy, cz) = t[1], t[2], t[3]
        d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
        if abs(d) < 1e-12:
            return None
        a = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d
        b = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d
        c = 1 - a - b
        if a < -1e-9 or b < -1e-9 or c < -1e-9:
            return None
        return a * ay + b * by + c * cy

    def hits_at(self, x, z):
        """{role: y_mais_alto} de todos os papéis sob o ponto."""
        best = {}
        for t in self.grid.get((int(x // CELL), int(z // CELL)), ()):
            y = self._bary_y(t, x, z)
            if y is not None and (t[0] not in best or y > best[t[0]]):
                best[t[0]] = y
        return best


def _pick(hits, prefer_road):
    """(role, y) escolhido ou None. Zebra/borda baixa preferem a pista
    quando ela está no nível da superfície visível; borda alta prefere
    fora da pista. Sem preferência aplicável, o hit mais alto."""
    if not hits:
        return None
    road = [(r, y) for r, y in hits.items() if r in ROAD_ROLES]
    other = [(r, y) for r, y in hits.items() if r not in ROAD_ROLES]
    if prefer_road and road:
        r, y = max(road, key=lambda t: t[1])
        if not other or y >= max(v for _, v in other) - 0.05:
            return r, y
    if not prefer_road and other:
        return max(other, key=lambda t: t[1])
    return max(hits.items(), key=lambda t: t[1])


def _bilinear(quad, u, v):
    """quad = [a, b, c, d] com a-b borda u=0, d-c borda u=1 (ordem do
    gerador: at(t0,-hw), at(t0,+hw), at(t1,+hw), at(t1,-hw))."""
    a, b, c, d = quad
    return [a[i] * (1 - u) * (1 - v) + b[i] * (1 - u) * v
            + c[i] * u * v + d[i] * u * (1 - v) for i in range(3)]


def _grid_positions(quad, rows, cols, y_of):
    """Grade rows x cols; y_of(u, v, ponto_original) -> (y, role|None)."""
    pos, roles, deltas = [], [], []
    for r in range(rows):
        u = r / (rows - 1) if rows > 1 else 0.0
        for c in range(cols):
            v = c / (cols - 1) if cols > 1 else 0.0
            p = _bilinear(quad, u, v)
            y, role = y_of(u, v, p)
            pos.append(_r3([p[0], y, p[2]]))
            roles.append(role)
            deltas.append(abs(y - p[1]))
    idx = []
    for r in range(rows - 1):
        for c in range(cols - 1):
            a = r * cols + c
            idx += [a, a + cols, a + 1, a + 1, a + cols, a + cols + 1]
    return pos, idx, roles, deltas


def _drape_zebra(mesh, index):
    quad = mesh["quad"]
    length = math.hypot(quad[3][0] - quad[0][0], quad[3][2] - quad[0][2])
    rows = max(2, min(GRID_MAX_ROWS, math.ceil(length / GRID_STEP_M) + 1))
    offset = mesh.get("paint_offset_m", 0.02)

    def y_of(u, v, p):
        hit = _pick(index.hits_at(p[0], p[2]), prefer_road=True)
        if hit is None:
            return p[1], None
        return hit[1] + offset, hit[0]

    pos, idx, roles, deltas = _grid_positions(quad, rows, 3, y_of)
    supported = sum(1 for r in roles if r)
    verdict = ("draped_candidate" if supported == len(roles)
               else "unsupported_partial" if supported else "unsupported")
    mesh["grid"] = {"rows": rows, "cols": 3, "positions": pos,
                    "indices": idx}
    mesh["quad_draped"] = [pos[0], pos[2], pos[-1], pos[-3]]
    mesh["drape"] = {
        "verdict": verdict, "samples": len(roles), "supported": supported,
        "support_roles": dict(Counter(r for r in roles if r)),
        "y_min": min(p[1] for p in pos), "y_max": max(p[1] for p in pos),
        "max_delta_m": round(max(deltas), 3)}
    mesh["support"] = verdict
    mesh["drape_required"] = verdict != "draped_candidate"
    return verdict


def _drape_ramp(mesh, index):
    quad = mesh["quad"]  # [low-, low+, high+, high-]
    low = [_pick(index.hits_at(p[0], p[2]), prefer_road=True)
           for p in quad[:2]]
    high = [_pick(index.hits_at(p[0], p[2]), prefer_road=False)
            for p in quad[2:]]
    run = mesh.get("run_m") or math.hypot(quad[3][0] - quad[0][0],
                                          quad[3][2] - quad[0][2])
    if any(h is None for h in low + high):
        mesh["drape"] = {"verdict": "unsupported",
                         "low_roles": [h[0] if h else None for h in low],
                         "high_roles": [h[0] if h else None for h in high]}
        mesh["support"] = "unsupported"
        mesh["drape_required"] = True
        return "unsupported"
    low_y = [h[1] for h in low]
    high_y = [h[1] for h in high]
    rise = (sum(high_y) - sum(low_y)) / 2.0
    slope = rise / run if run else 0.0
    # terrain cobre tudo no slice: borda alta só é calçada se houver
    # papel de calçada acima da pista; terrain sozinho não conta
    sidewalk_roles = {"walkable", "curb", "sidewalk", "platform", "steps"}
    high_on_road = False
    for p in quad[2:]:
        hits = index.hits_at(p[0], p[2])
        road_y = max((y for r, y in hits.items() if r in ROAD_ROLES),
                     default=None)
        walk_y = max((y for r, y in hits.items() if r in sidewalk_roles),
                      default=None)
        if road_y is not None and (walk_y is None
                                   or walk_y <= road_y + 0.02):
            high_on_road = True
    if high_on_road:
        verdict = "high_edge_on_road"
    elif rise < CURB_MIN_M:
        verdict = "curb_not_found"
    elif slope > MAX_SLOPE + SLOPE_TOL:
        verdict = "slope_exceeds_1_12"
    else:
        verdict = "draped_candidate"

    def y_of(u, v, p):
        # cunha linear entre bordas medidas (+0,01 anti z-fighting);
        # audita se o suporte fura a cunha no interior
        y_low = low_y[0] * (1 - v) + low_y[1] * v
        y_high = high_y[1] * (1 - v) + high_y[0] * v
        y = y_low * (1 - u) + y_high * u + 0.01
        hit = _pick(index.hits_at(p[0], p[2]), prefer_road=(u < 0.5))
        return y, (hit[0] if hit else None)

    rows = 5
    pos, idx, roles, deltas = _grid_positions(quad, rows, 3, y_of)
    buried = 0
    for r in range(rows):
        u = r / (rows - 1)
        if u in (0.0, 1.0):
            continue
        for c in range(3):
            p = pos[r * 3 + c]
            hit = _pick(index.hits_at(p[0], p[2]), prefer_road=False)
            if hit and hit[1] > p[1] + 0.02:
                buried += 1
    mesh["grid"] = {"rows": rows, "cols": 3, "positions": pos,
                    "indices": idx}
    mesh["quad_draped"] = [pos[0], pos[2], pos[-1], pos[-3]]
    mesh["drape"] = {
        "verdict": verdict,
        "low_y": [round(y, 3) for y in low_y],
        "high_y": [round(y, 3) for y in high_y],
        "low_roles": [h[0] for h in low],
        "high_roles": [h[0] for h in high],
        "rise_m": round(rise, 3), "run_m": round(run, 3),
        "slope_real": round(slope, 6),
        "required_run_m": round(rise / MAX_SLOPE, 3) if rise > 0 else None,
        "curb_status": ("measured_on_surfaces"
                        if verdict == "draped_candidate"
                        else "not_confirmed_on_surfaces"),
        "interior_buried_samples": buried,
        "max_delta_m": round(max(deltas), 3)}
    mesh["support"] = verdict
    mesh["drape_required"] = verdict != "draped_candidate"
    return verdict


def drape(doc, surfaces, surfaces_sha256=None, input_sha256=None):
    """Retorna (doc_enriquecido, erros). Não aprova nada."""
    if doc.get("schema") != "boas/crossing-geometry-v1":
        return None, ["schema boas/crossing-geometry-v1 ausente"]
    tris = triangles(surfaces)
    if not tris:
        return None, ["nenhuma superfície com papel conhecido"]
    index = SupportIndex(tris)
    verdicts = Counter()
    for mesh in doc.get("meshes", []):
        quad = mesh.get("quad") or []
        if len(quad) != 4 or not all(
                len(p) == 3 and all(math.isfinite(c) for c in p)
                for p in quad):
            return None, [f"{mesh.get('id')}: quad inválido"]
        if mesh.get("role") == "zebra":
            verdicts[_drape_zebra(mesh, index)] += 1
        elif mesh.get("role") == "curb-ramp":
            verdicts[_drape_ramp(mesh, index)] += 1
        else:
            return None, [f"{mesh.get('id')}: role desconhecido "
                          f"{mesh.get('role')}"]
        mesh["approved"] = False
    by_crossing = defaultdict(list)
    for mesh in doc.get("meshes", []):
        by_crossing[mesh["crossing"]].append(mesh)
    for cr in doc.get("crossings", []):
        pieces = by_crossing.get(cr["id"], [])
        ok = pieces and all(p["support"] == "draped_candidate"
                            for p in pieces)
        cr.setdefault("requirements", {})["suporte"] = (
            "draped_candidate" if ok else "pending/drape_required")
        cr["approved"] = False
    doc["approved"] = False
    doc["drape"] = {
        "method": "support-index barycentric on urban_slice surfaces",
        "surfaces_sha256": surfaces_sha256,
        "input_sha256": input_sha256,
        "triangles": len(tris),
        "verdicts": dict(verdicts),
    }
    doc.setdefault("stats", {})["drape_verdicts"] = dict(verdicts)
    doc["warnings"] = [
        "geometria candidata; drape mede suporte nas superfícies "
        "exportadas, não aprova faixa nem meio-fio",
        "largura 1,7 m não verificada; rise da rampa medido por peça "
        "em drape.rise_m quando draped_candidate",
        "slice segue terrain_review; approved=false em tudo",
    ]
    return doc, []


def _ler_doc_objeto(raw, rotulo):
    """Parser estrito SSOT: duplicada/NaN/Infinity/overflow reprovam
    nomeados (a última chave vencia em silêncio e NaN saía literal no
    JSON gerado, que o runtime rejeita — sonda 18/12); raiz não-objeto
    idem, sem AttributeError opaco rio abaixo."""
    try:
        doc = carregar_json_estrito(raw)
    except ValueError as exc:
        raise ValueError(f"{rotulo} inválido: {exc}") from None
    if not isinstance(doc, dict):
        raise ValueError(f"{rotulo} inválido: raiz não é objeto JSON")
    return doc


def main(argv=None):
    base = os.path.join("prototypes", "threejs-water-lab", "public", "data")
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--geometry", default=os.path.join(
        base, "crossing-geometry.json"))
    ap.add_argument("--surfaces", default=os.path.join(
        base, "urban_slice.json"))
    ap.add_argument("--out", default=None,
                    help="padrão: mesmo arquivo de --geometry")
    ap.add_argument("--check", action="store_true",
                    help="não escreve; reprova se --out estiver velho")
    args = ap.parse_args(argv)
    out = args.out or args.geometry
    raw_geo = open(args.geometry, "rb").read()
    raw_surf = open(args.surfaces, "rb").read()
    try:
        doc = _ler_doc_objeto(raw_geo, "geometria de travessias")
        surfaces = load_surfaces(
            _ler_doc_objeto(raw_surf, "superfícies"))
    except ValueError as exc:
        print(f"ERRO {exc}", file=sys.stderr)
        return 1
    doc, erros = drape(doc, surfaces,
                       hashlib.sha256(raw_surf).hexdigest(),
                       hashlib.sha256(raw_geo).hexdigest())
    if erros:
        for e in erros:
            print(f"ERRO {e}", file=sys.stderr)
        return 1
    text = json.dumps(doc, ensure_ascii=False, indent=1,
                      allow_nan=False) + "\n"
    if args.check:
        try:
            atual = open(out, encoding="utf-8").read()
        except OSError:
            print(f"ERRO {out} ausente", file=sys.stderr)
            return 1
        # input_sha256 muda quando o arquivo já está drapado; o check
        # compara sem esse campo para ser idempotente
        def canon(t):
            d = _ler_doc_objeto(t, "geometria de travessias")
            d.get("drape", {}).pop("input_sha256", None)
            return json.dumps(d, ensure_ascii=False, sort_keys=True)
        try:
            confere = canon(atual) == canon(text)
        except ValueError as exc:
            print(f"ERRO {exc}", file=sys.stderr)
            return 1
        if not confere:
            print(f"ERRO {out} velho em relação às entradas — redrapear",
                  file=sys.stderr)
            return 1
        print(f"check ok: drape={doc['drape']['verdicts']}")
        return 0
    tmp = out + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(tmp, out)
    print(f"{out}: {len(text.encode())} B drape={doc['drape']['verdicts']} "
          f"sha256={hashlib.sha256(text.encode()).hexdigest()[:12]}…")
    return 0


if __name__ == "__main__":
    sys.exit(main())
