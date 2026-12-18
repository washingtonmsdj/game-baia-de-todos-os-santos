"""Poligono de agua + spawn de barco candidato, sem Blender.

Fonte: foundation_runtime.json (city.coastline em blender_world_meters,
agua a oeste como terrain.js/isWaterAt) + shore-edge.json opcional.
Fecha a coastline contra a borda oeste dos bounds da foundation e
procura spawn de barco perto do pier do Cairu com afastamento medido
da coastline/borda e saida livre p/ oeste. Profundidade NAO e medida
(o recorte B30 nao desce a agua): vem do contrato de volume declarado
e fica nomeada como tal. approved nasce False; fail-closed sem dado.
"""
import argparse, hashlib, json, math, os, sys, tempfile

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/runtime
    from json_estrito import carregar_json_estrito  # noqa: E402

SCHEMA = "boas/water-polygon-v1"
# Ancora medida nas frentes anteriores: pier do Cairu em runtime.
PIER = (-267.43, -303.80)
LEVEL_M = 0.35
FLOOR_CONTRACT_M = -16.0  # volume [-16, 0.35] do contrato R30A.8
# Mesmo teto de sanidade de coordenada do runtime (coastline/correntes/agua):
# dado fora dele e corrupto, nao geometria -- fail-closed, sem clip silencioso
# inventando poligono/spawn a partir de NaN/1e308/bool/string coagidos.
COORD_MAX_M = 50000.0

def sha256_bytes(b): return hashlib.sha256(b).hexdigest()

def _coord(valor):
    if isinstance(valor, bool) or not isinstance(valor, (int, float)):
        return None
    valor = float(valor)
    return valor if math.isfinite(valor) and abs(valor) <= COORD_MAX_M else None

def _ponto(p):
    if isinstance(p, (list, tuple)) and len(p) >= 2:
        x, y = _coord(p[0]), _coord(p[1])
    elif isinstance(p, dict):
        x, y = _coord(p.get("x")), _coord(p.get("y"))
    else:
        return None
    return None if x is None or y is None else [x, y]

def _bounds_validos(raw, chaves):
    """raw dict -> {canonica: float} ordenado, ou None se qualquer eixo
    faltar/for nao-numerico/nao-finito/absurdo/invertido."""
    if not isinstance(raw, dict):
        return None
    out = {}
    for canonica, aliases in chaves:
        valor = next((_coord(raw[a]) for a in aliases if a in raw), None)
        if valor is None:
            return None
        out[canonica] = valor
    if not (out["minX"] < out["maxX"] and out["minZ"] < out["maxZ"]):
        return None
    return out

_BOUNDS_RUNTIME = (("minX", ("minX",)), ("maxX", ("maxX",)),
                   ("minZ", ("minZ",)), ("maxZ", ("maxZ",)))

def coastline_runs(foundation):
    city = foundation.get("city") if isinstance(foundation, dict) else None
    coastline = city.get("coastline") if isinstance(city, dict) else None
    if coastline is None:
        return []
    if not isinstance(coastline, list):
        raise ValueError("city.coastline nao e lista: fail-closed")
    runs = []
    for run in coastline:
        points = run.get("points") if isinstance(run, dict) else None
        if not isinstance(points, list):
            raise ValueError("run de coastline sem points: fail-closed")
        pts = []
        for p in points:
            ponto = _ponto(p)
            if ponto is None:
                raise ValueError(f"ponto de coastline invalido {p!r:.80}: fail-closed")
            pts.append([ponto[0], -ponto[1]])  # Blender X,Y -> runtime X,-Y
        if len(pts) >= 2:
            runs.append(pts)
    return runs

def chain_runs(runs, tol=25.0):
    """Encadeia runs por extremidade mais perto; conectores retos declarados."""
    if not runs: return [], []
    runs = [list(r) for r in runs]
    chain = runs.pop(max(range(len(runs)), key=lambda i: len(runs[i])))
    connectors = []
    while runs:
        best = None
        for i, r in enumerate(runs):
            for end, pt in (("head", chain[0]), ("tail", chain[-1])):
                for which, rp in (("start", r[0]), ("end", r[-1])):
                    d = math.dist(pt, rp)
                    if best is None or d < best[0]:
                        best = (d, i, end, which)
        d, i, end, which = best
        if d > tol:
            break
        r = runs.pop(i)
        if end == "tail":
            seg = r if which == "start" else r[::-1]
            if d > 0.01: connectors.append([chain[-1], seg[0], round(d, 3)])
            chain += seg[1:] if d <= 0.01 else seg
        else:
            seg = r if which == "end" else r[::-1]  # seg[-1] encosta na cabeca
            if d > 0.01: connectors.append([seg[-1], chain[0], round(d, 3)])
            chain = (seg[:-1] if d <= 0.01 else seg) + chain
    return chain, connectors

def clip_to_bounds(poly, bounds):
    """Sutherland-Hodgman contra o retangulo de bounds runtime."""
    def clip(pts, inside, intersect):
        out = []
        for cur, prev in zip(pts, pts[-1:] + pts[:-1]):
            if inside(cur):
                if not inside(prev): out.append(intersect(prev, cur))
                out.append(cur)
            elif inside(prev): out.append(intersect(prev, cur))
        return out
    def ix(c):
        return lambda a, b: [c, a[1] + (b[1]-a[1]) * (c-a[0]) / (b[0]-a[0] or 1e-12)]
    def iz(c):
        return lambda a, b: [a[0] + (b[0]-a[0]) * (c-a[1]) / (b[1]-a[1] or 1e-12), c]
    pts = [list(p) for p in poly]
    pts = clip(pts, lambda p: p[0] >= bounds["minX"], ix(bounds["minX"]))
    pts = clip(pts, lambda p: p[0] <= bounds["maxX"], ix(bounds["maxX"]))
    pts = clip(pts, lambda p: p[1] >= bounds["minZ"], iz(bounds["minZ"]))
    pts = clip(pts, lambda p: p[1] <= bounds["maxZ"], iz(bounds["maxZ"]))
    return pts

def signed_area(poly):
    return 0.5 * sum(x1*z2 - x2*z1 for (x1, z1), (x2, z2) in zip(poly, poly[1:] + poly[:1]))

def _cross(o, a, b): return (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0])
def seg_intersect(a, b, c, d):
    return _cross(a, b, c) * _cross(a, b, d) < 0 and _cross(c, d, a) * _cross(c, d, b) < 0

def self_intersections(poly):
    n, bad = len(poly), []
    for i in range(n):
        for j in range(i + 2, n):
            if i == 0 and j == n - 1: continue
            if seg_intersect(poly[i], poly[(i+1) % n], poly[j], poly[(j+1) % n]):
                bad.append([i, j])
    return bad

def point_in_polygon(x, z, poly):
    inside, j = False, len(poly) - 1
    for i in range(len(poly)):
        xi, zi = poly[i]; xj, zj = poly[j]
        if ((zi > z) != (zj > z)) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
            inside = not inside
        j = i
    return inside

def dist_to_segments(x, z, segments):
    best = math.inf
    for (ax, az), (bx, bz) in segments:
        dx, dz = bx - ax, bz - az
        t = 0.0 if dx == dz == 0 else max(0.0, min(1.0, ((x-ax)*dx + (z-az)*dz) / (dx*dx + dz*dz)))
        best = min(best, math.hypot(x - (ax + t*dx), z - (az + t*dz)))
    return best

def segments_of(lines):
    return [(a, b) for line in lines for a, b in zip(line, line[1:])]

def build(foundation, foundation_sha, shore_doc=None, anchor=PIER, runtime_doc=None):
    runs = coastline_runs(foundation)
    if not runs:
        raise ValueError("foundation sem city.coastline: fail-closed, sem poligono inventado")
    chain, connectors = chain_runs(runs)
    if len(chain) < 3:
        raise ValueError("coastline encadeada curta demais")
    ancora = _ponto(list(anchor)) if isinstance(anchor, (list, tuple)) else None
    if ancora is None:
        raise ValueError(f"anchor invalida {anchor!r:.80}: fail-closed")
    anchor = (ancora[0], ancora[1])
    # Bounds runtime da foundation: x direto, z = -Y blender. Bounds
    # presentes mas invalidos nao caem no fallback: dado corrupto recusa.
    b = foundation.get("bounds")
    if b is None:
        xs = [p[0] for r in runs for p in r]; zs = [p[1] for r in runs for p in r]
        min_x, max_x, min_z, max_z = min(xs), max(xs), min(zs), max(zs)
        if not (min_x < max_x and min_z < max_z):
            raise ValueError("coastline sem extensao p/ bounds: fail-closed")
        bounds_source = "coastline-extent (foundation sem bounds)"
    else:
        legado = _bounds_validos(b, (("minX", ("min_x", "minX", "x_min")),
                                     ("maxX", ("max_x", "maxX", "x_max")),
                                     ("minZ", ("min_y", "minY", "y_min")),
                                     ("maxZ", ("max_y", "maxY", "y_max"))))
        if legado is None:
            raise ValueError("foundation.bounds invalido/invertido: fail-closed")
        min_x, max_x = legado["minX"], legado["maxX"]
        min_z, max_z = -legado["maxZ"], -legado["minZ"]
        bounds_source = "foundation.bounds (min_z/max_z legados = Y blender; runtime z=-Y)"
    bounds = {"minX": round(min_x, 3), "maxX": round(max_x, 3),
              "minZ": round(min_z, 3), "maxZ": round(max_z, 3)}
    foundation_bounds = dict(bounds)
    world = ((runtime_doc or {}).get("settings") or {}).get("world") or {}
    if not isinstance(world, dict):
        raise ValueError("runtime settings.world invalido: fail-closed")
    ocean_bounds = world.get("oceanBounds")
    if ocean_bounds is not None:
        ocean_bounds = _bounds_validos(ocean_bounds, _BOUNDS_RUNTIME)
        if ocean_bounds is None:
            raise ValueError("oceanBounds invalido/invertido: fail-closed")
    if world.get("cityBounds") is not None:
        bounds = _bounds_validos(world["cityBounds"], _BOUNDS_RUNTIME)
        if bounds is None:
            raise ValueError("cityBounds invalido/invertido: fail-closed")
        bounds_source = "runtime.json settings.world.cityBounds (foundation_bounds preservado)"
    # Agua a oeste: fecha a cadeia contra a borda oeste dos bounds.
    poly = [list(p) for p in chain]
    if poly[0][1] > poly[-1][1]:
        poly = poly[::-1]  # sul -> norte
    poly = poly + [[min_x, max_z], [min_x, min_z]]
    # Remove duplicados consecutivos.
    poly = [p for i, p in enumerate(poly) if i == 0 or math.dist(p, poly[i-1]) > 0.01]
    if len(poly) > 1 and math.dist(poly[0], poly[-1]) <= 0.01:
        poly.pop()
    poly = clip_to_bounds(poly, bounds)
    poly = [p for i, p in enumerate(poly) if i == 0 or math.dist(p, poly[i-1]) > 0.01]
    if len(poly) > 1 and math.dist(poly[0], poly[-1]) <= 0.01:
        poly.pop()
    bad = self_intersections(poly)
    if bad:
        raise ValueError(f"poligono de agua auto-intersecta {bad[:5]}: fail-closed")
    area = abs(signed_area(poly))
    if not math.isfinite(area) or area < 1000:
        raise ValueError(f"area de agua implausivel: {area:.1f} m2")
    coast_segs = segments_of(runs)
    shore_lines = []
    if shore_doc:
        linhas = shore_doc.get("polylines") or shore_doc.get("lines") or []
        if not isinstance(linhas, list):
            raise ValueError("shore-edge polylines nao e lista: fail-closed")
        for line in linhas:
            pts = line.get("points") if isinstance(line, dict) else line
            if not isinstance(pts, list) or len(pts) < 2:
                raise ValueError("linha de shore-edge sem pontos: fail-closed")
            linha = []
            for p in pts:
                ponto = _ponto(p)
                if ponto is None:
                    raise ValueError(f"ponto de shore-edge invalido {p!r:.80}: fail-closed")
                linha.append(ponto)
            shore_lines.append(linha)
    shore_segs = segments_of(shore_lines)
    ocean_spawn = find_boat_spawn(poly, coast_segs, shore_segs, bounds, anchor, ocean_bounds)
    channel, mooring = build_channel(poly, coast_segs, shore_segs, anchor, ocean_bounds)
    # Amarração junto ao píer vira o spawn vigente (embarque com F a partir
    # da âncora); o spawn de oceano aberto fica registrado p/ referência.
    spawn = mooring if mooring else ocean_spawn
    doc = {
        "schema": SCHEMA, "approved": False,
        "status": "candidate",
        "source": "foundation_runtime.json city.coastline (agua a oeste) fechada nos bounds",
        "source_file": "prototypes/threejs-water-lab/public/data/foundation_runtime.json",
        "source_sha256": foundation_sha,
        "coordinate_system": "runtime_meters_x_z_from_blender_x_neg_y",
        "level_m": LEVEL_M,
        "floor_m": FLOOR_CONTRACT_M,
        "floor_source": "contrato de volume R30A.8 [-16, 0.35]; fundo NAO medido (recorte B30 nao desce a agua)",
        "bounds": bounds, "bounds_source": bounds_source,
        "foundation_bounds": foundation_bounds, "ocean_bounds": ocean_bounds,
        "coastline": {"runs": len(runs), "points": sum(len(r) for r in runs),
                      "segments": len(coast_segs), "chain_points": len(chain),
                      "connectors": connectors},
        "polygons": [{"id": "water-0", "outer": [[round(x, 3), round(z, 3)] for x, z in poly],
                      "holes": [], "area_m2": round(area, 1)}],
        "bottom_grid": None,
        "boat_spawn": spawn,
        "ocean_spawn": ocean_spawn,
        "channel": channel,
        "mooring": mooring,
    }
    return doc

CHANNEL_WIDTH_M = 28.0
EMBARK_RADIUS_M = 8.0
MOORING_OFFSET_X_M = -7.57  # a oeste da âncora do píer, dentro do raio do F

def build_channel(poly, coast_segs, shore_segs, anchor, ocean_bounds):
    """Canal candidato píer->oceano + amarração embarcável.

    A malha visual do oceano termina em ocean_bounds.maxX; entre ela e a
    ponta do píer não há superfície de água do runtime. O canal é a faixa
    declarada que fecha esse vão (candidate, approved=False, fundo de
    contrato não medido). Sem ocean_bounds ou com qualquer check
    reprovando: (None, None), fail-closed, spawn segue o de oceano.
    """
    ocean_bounds = _bounds_validos(ocean_bounds, _BOUNDS_RUNTIME)
    if ocean_bounds is None:
        return None, None
    ancora = _ponto(list(anchor)) if isinstance(anchor, (list, tuple)) else None
    if ancora is None:
        return None, None
    ax, az = ancora
    ocean_edge = ocean_bounds["maxX"]
    east = round(ax - 1.57, 3)          # logo a oeste da ponta do píer
    west = round(ocean_edge - 2.0, 3)   # sobreposição de 2 m c/ o oceano
    half = CHANNEL_WIDTH_M / 2.0
    bounds = {"minX": west, "maxX": east,
              "minZ": round(az - half, 3), "maxZ": round(az + half, 3)}
    mx, mz = round(ax + MOORING_OFFSET_X_M, 3), az
    # Checks fail-closed.
    corners = [(bounds["minX"], bounds["minZ"]), (bounds["minX"], bounds["maxZ"]),
               (bounds["maxX"], bounds["minZ"]), (bounds["maxX"], bounds["maxZ"])]
    if not all(point_in_polygon(x, z, poly) for x, z in corners):
        return None, None
    centerline = [(x, az) for x in range(int(west), int(east) + 1, 4)]
    if not all(point_in_polygon(x, z, poly) for x, z in centerline):
        return None, None
    if not all(point_in_polygon(mx + ox, mz + oz, poly)
               for ox in (-3.2, 3.2) for oz in (-1.4, 1.4)):
        return None, None
    d_anchor = math.hypot(mx - ax, mz - az)
    if d_anchor > EMBARK_RADIUS_M:
        return None, None
    d_coast = dist_to_segments(mx, mz, coast_segs)
    d_shore = dist_to_segments(mx, mz, shore_segs) if shore_segs else None
    if d_coast < 6 or (d_shore is not None and d_shore < 8):
        return None, None
    # Saída: amarração -> borda do oceano -> 30 m em oceano aberto.
    exit_end = ocean_edge - 30.0
    xs = [mx - 2.0 * i for i in range(int((mx - exit_end) / 2) + 1)] + [exit_end]
    if not all(point_in_polygon(x, mz, poly) for x in xs):
        return None, None
    channel = {
        "id": "canal-pier-cairu-oceano", "approved": False, "status": "candidate",
        "kind": "faixa de agua declarada entre a ponta do pier e a malha do oceano",
        "bounds": bounds, "width_m": CHANNEL_WIDTH_M,
        "length_m": round(east - west, 2),
        "level_m": LEVEL_M, "floor_m": FLOOR_CONTRACT_M,
        "floor_source": "contrato de volume, nao medido",
        "ocean_edge_x": ocean_edge, "overlap_ocean_m": 2.0,
        "anchor": "pier Cairu runtime (-267.43,-303.80)",
        "checks": ["cantos e linha de centro dentro do poligono de agua",
                   "sobreposicao de 2 m com a malha do oceano (sem costura)",
                   "saida da amarracao ate 30 m alem da borda do oceano em agua"],
    }
    mooring = {
        "x": mx, "z": mz, "y": LEVEL_M,
        "heading": round(-math.pi / 2, 6),
        "exit_direction": [-1, 0],
        "heading_note": "proa p/ oeste (-X): heading=-pi/2 (dx=sin, dz=cos)",
        "approved": False, "status": "candidate",
        "anchor": "pier Cairu runtime (-267.43,-303.80)",
        "distance_to_anchor_m": round(d_anchor, 2),
        "embark_radius_m": EMBARK_RADIUS_M,
        "distance_to_coastline_m": round(d_coast, 2),
        "distance_to_shore_edge_m": None if d_shore is None else round(d_shore, 2),
        "exit_lane_m": round(mx - exit_end, 2),
        "depth_m": round(LEVEL_M - FLOOR_CONTRACT_M, 2),
        "depth_source": "contrato de volume, nao medido",
        "checks": ["dentro do poligono de agua e do canal",
                   "footprint 6,4x2,8 em agua",
                   "distancia a ancora <= raio de embarque F (8 m)",
                   ">=6 m da coastline", ">=8 m da borda do cais (se houver dado)",
                   "saida pelo canal ate o oceano em agua"],
    }
    return channel, mooring

def find_boat_spawn(poly, coast_segs, shore_segs, bounds, anchor, ocean_bounds=None):
    """Grade perto do pier: dentro do poligono, longe da costa/borda,
    saida de 30 m p/ oeste sempre em agua e afastada. Sem candidato: None."""
    if ocean_bounds is not None:
        ocean_bounds = _bounds_validos(ocean_bounds, _BOUNDS_RUNTIME)
        if ocean_bounds is None:
            return None
    ancora = _ponto(list(anchor)) if isinstance(anchor, (list, tuple)) else None
    if ancora is None:
        return None
    best = None
    ax, az = ancora
    for dx in range(-170, -9, 2):
        for dz in range(-80, 81, 2):
            x, z = ax + dx, az + dz
            if not (bounds["minX"] + 5 <= x <= bounds["maxX"] - 5 and
                    bounds["minZ"] + 5 <= z <= bounds["maxZ"] - 5):
                continue
            if ocean_bounds and not (ocean_bounds["minX"] + 5 <= x <= ocean_bounds["maxX"] - 5 and
                                     ocean_bounds["minZ"] + 5 <= z <= ocean_bounds["maxZ"] - 5):
                continue
            if not point_in_polygon(x, z, poly):
                continue
            d_coast = dist_to_segments(x, z, coast_segs)
            if d_coast < 12: continue
            d_shore = dist_to_segments(x, z, shore_segs) if shore_segs else None
            if d_shore is not None and d_shore < 8: continue
            # Footprint 6,4x2,8: cantos em agua.
            if not all(point_in_polygon(x + ox, z + oz, poly)
                       for ox in (-3.2, 3.2) for oz in (-1.4, 1.4)):
                continue
            # Saida livre 30 m p/ oeste, amostras a cada 2 m.
            exit_ok = all(point_in_polygon(x - s, z, poly) and
                          (not ocean_bounds or x - s >= ocean_bounds["minX"] + 5) and
                          dist_to_segments(x - s, z, coast_segs) >= 6
                          for s in range(0, 31, 2))
            if not exit_ok: continue
            d_anchor = math.hypot(dx, dz)
            clearance = min(d_coast, d_shore if d_shore is not None else d_coast)
            score = min(clearance, 40.0) - 0.35 * d_anchor
            if best is None or score > best[0]:
                best = (score, x, z, d_coast, d_shore, d_anchor)
    if best is None:
        return None
    _, x, z, d_coast, d_shore, d_anchor = best
    return {
        "x": round(x, 3), "z": round(z, 3), "y": LEVEL_M,
        "exit_direction": [-1, 0],
        "heading_note": "saida p/ oeste (-X); heading do runtime a conferir no smoke ?water=1",
        "approved": False, "status": "candidate",
        "anchor": "pier Cairu runtime (-267.43,-303.80)",
        "distance_to_anchor_m": round(d_anchor, 2),
        "distance_to_coastline_m": round(d_coast, 2),
        "distance_to_shore_edge_m": None if d_shore is None else round(d_shore, 2),
        "exit_lane_m": 30,
        "depth_m": round(LEVEL_M - FLOOR_CONTRACT_M, 2),
        "depth_source": "contrato de volume, nao medido",
        "checks": ["dentro do poligono de agua", "dentro do oceanBounds (superficie visual)", ">=12 m da coastline",
                   ">=8 m da borda do cais (se houver dado)",
                   "footprint 6,4x2,8 em agua", "saida 30 m p/ oeste em agua"],
    }

def _ler_doc(caminho, rotulo):
    """Documento JSON da CLI pelo parser estrito SSOT, raiz objeto.

    Caminho opcional declarado mas ausente reprova nomeado: antes o
    --shore-edge/--runtime com typo era ignorado em silencio e o spawn
    saia sem o afastamento da borda do cais / sem oceanBounds, como se
    o dado nao tivesse sido pedido. Chave duplicada/NaN idem: a ultima
    vencia no json.loads cru (sonda 18/12)."""
    if caminho is None:
        return None, None
    try:
        with open(caminho, "rb") as f:
            raw = f.read()
    except OSError as e:
        raise SystemExit(f"{rotulo} ilegivel ({caminho}): {e.strerror or e}") from None
    try:
        doc = carregar_json_estrito(raw)
    except ValueError as e:
        raise SystemExit(f"{rotulo} invalido ({caminho}): {e}") from None
    if not isinstance(doc, dict):
        raise SystemExit(f"{rotulo} invalido ({caminho}): raiz nao e objeto")
    return doc, raw

def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--foundation", required=True)
    ap.add_argument("--shore-edge")
    ap.add_argument("--runtime")
    ap.add_argument("--out")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    foundation, raw = _ler_doc(a.foundation, "foundation")
    shore, _ = _ler_doc(a.shore_edge, "shore-edge")
    runtime_doc, _ = _ler_doc(a.runtime, "runtime")
    doc = build(foundation, sha256_bytes(raw), shore, runtime_doc=runtime_doc)
    text = json.dumps(doc, ensure_ascii=False, indent=1, allow_nan=False) + "\n"
    summary = {"ok": True, "area_m2": doc["polygons"][0]["area_m2"],
               "points": len(doc["polygons"][0]["outer"]),
               "coastline": doc["coastline"], "bounds": doc["bounds"],
               "boat_spawn": doc["boat_spawn"], "channel": doc["channel"],
               "mooring": doc["mooring"], "bytes": len(text.encode())}
    if a.check or not a.out:
        print(json.dumps(summary, ensure_ascii=False)); return 0
    d = os.path.dirname(os.path.abspath(a.out))
    fd, tmp = tempfile.mkstemp(dir=d, suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f: f.write(text)
    os.replace(tmp, a.out)
    summary["out"] = a.out
    summary["sha256"] = sha256_bytes(text.encode())
    print(json.dumps(summary, ensure_ascii=False)); return 0

if __name__ == "__main__":
    sys.exit(main())
