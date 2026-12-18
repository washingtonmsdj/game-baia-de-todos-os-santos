#!/usr/bin/env python3
"""Offset da calçada a partir da borda real road<->walkable (Bay of All Saints).

Motivo medido (agente 5, auditoria de suporte): a rede candidata autorada
com offset fixo lane/2+meio-fio+largura/2 = 2,75 m caiu sobre a rua em
66/68 nós — a meia-largura real da via no slice é maior que lane/2.
Aqui o offset nasce de perfil transversal amostrado nas superfícies
exportadas, por aresta e por lado:

  eixo -> rua -> [borda interna = 1º walkable sem road] -> faixa
  walkable contígua -> borda externa. Centro da calçada =
  interna + clamp(largura_da_faixa/2, 0,55, 1,05) m.

Sem faixa walkable >= 0,9 m em amostras suficientes, o lado fica
`unmeasured` com fallback declarado (nunca snap fictício). Nó de canto
recua ao longo da própria aresta pela borda interna medida (sair da
pista transversal); corner-link só nasce se o segmento inteiro tiver
suporte amostrado. Componentes de calçada que só se ligam cruzando um
braço viário ganham travessia DECLARADA candidata (kind=crossing,
approved=false, zebra/rampas author_pending): primeiro a travessia já
declarada na rede viária (endpoints casados ao canto mais perto, snap
registrado), depois o conjunto mínimo (MST) de candidatas no mesmo nó
viário cruzando exatamente um eixo de rua — nunca diagonal ilegal nem
faixa afirmada no chão. Plataforma da parada candidata é re-autorada sobre
a linha de centro medida (s da porta), declarada no documento.

Engine-neutra, sem Blender. Status segue candidate/terrain_review:
quem promove é a auditoria de suporte + gate de proveniência.

Uso:
  python tools/runtime/sidewalk_network.py --rede-viaria road-network.json \
      --paradas paradas-candidatas.json --superficies urban_slice.json \
      --out sidewalk-network.json --relatorio relatorio-offset.json
"""
import argparse, hashlib, json, math, statistics, sys
from collections import defaultdict

try:
    from tools.runtime.crossing_control import (
        ESPERA_OBSERVACAO_S, SIGNALIZED_TYPES, decide_crossing_control,
        timing_travessia, validate_crossing_control)
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/runtime
    from crossing_control import (  # noqa: E402
        ESPERA_OBSERVACAO_S, SIGNALIZED_TYPES, decide_crossing_control,
        timing_travessia, validate_crossing_control)
    from json_estrito import carregar_json_estrito  # noqa: E402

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


SUPPORT_ROLES = {"walkable", "terrain", "crossing", "curb", "steps",
                 "sidewalk", "platform", "ground", "pier", "deck"}
ROAD_ROLES = {"road", "street", "asphalt"}
CELL = 4.0
# Espera de observacao no meio-fio (gap_acceptance): NPC para, olha
# e so entao confere a brecha. A/B rede real 240 s (2026-12-15):
# 0 s espera ped total 152,2 s; 1 s 163,2 s; 2 s 186,4 s;
# travessias 14 e overlaps/red 0 nos tres, viagens 30/29/29,
# min dist carro-ped cruzando 2,15 m nos tres. 1 s observa sem o
# custo de brecha perdida do 2 s; 0 s entra sem olhar (robo).
# (valor mora em crossing_control.ESPERA_OBSERVACAO_S — dono único)
FALLBACK_OFFSET_M = 2.75  # regra antiga lane/2+0,15+1,0; só sem medição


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
    out = []
    for mesh in surfaces or []:
        role = (mesh.get("role") or "").lower()
        if role not in SUPPORT_ROLES and role not in ROAD_ROLES:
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


class Index:
    def __init__(self, tris):
        self.grid = defaultdict(list)
        for t in tris:
            xs = [v[0] for v in t[1:]]
            zs = [v[2] for v in t[1:]]
            for gx in range(int(min(xs) // CELL), int(max(xs) // CELL) + 1):
                for gz in range(int(min(zs) // CELL), int(max(zs) // CELL) + 1):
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

    def hit(self, x, z, roles):
        best = None
        for t in self.grid.get((int(x // CELL), int(z // CELL)), ()):
            if t[0] not in roles:
                continue
            y = self._bary_y(t, x, z)
            if y is not None and (best is None or y > best[1]):
                best = (t[0], y)
        return best

    def support(self, x, z):
        return self.hit(x, z, SUPPORT_ROLES)

    def road(self, x, z):
        return self.hit(x, z, ROAD_ROLES)

    def free_width(self, x, z, center_y):
        free = 0.0
        for r in (0.15, 0.3, 0.45, 0.6, 0.9):
            ok = True
            for k in range(8):
                a = k * math.pi / 4
                px, pz = x + math.cos(a) * r, z + math.sin(a) * r
                hit = self.support(px, pz)
                road = self.road(px, pz)
                if (hit is None or abs(hit[1] - center_y) > 0.25
                        or (road is not None and road[1] >= hit[1] - 0.05)):
                    ok = False
                    break
            if not ok:
                break
            free = 2 * r
        return free


def profile_band(index, base, right, sgn, axis_y, max_offset=9.0, step=0.1):
    """Faixa walkable contígua fora da rua num perfil transversal.

    Retorna dict(interna, externa, centro, largura) ou None."""
    inner = None
    outer = None
    gap = 0
    o = 0.0
    last_road_y = None
    while o <= max_offset + 1e-9:
        x = base[0] + right[0] * o * sgn
        z = base[2] + right[1] * o * sgn
        walk = index.support(x, z)
        road = index.road(x, z)
        if road is not None:
            last_road_y = road[1]
        # via inclinada transversalmente (medido B30: borda ~1,5 m acima/
        # abaixo do eixo): referencia e a borda da road, nao o eixo.
        ref_y = last_road_y if last_road_y is not None else axis_y
        ok = walk is not None and road is None and abs(walk[1] - ref_y) <= 0.75
        if inner is None:
            if ok and o >= 0.5:  # calçada não nasce no eixo da via
                inner = o
                outer = o
        elif ok:
            outer = o
            gap = 0
        else:
            gap += 1
            if gap > 1 or road is not None:
                break
        o = round(o + step, 10)
    if inner is None or outer is None:
        return None
    width = outer - inner + step
    if width < 0.9:
        return None
    center = inner + min(max(width / 2, 0.55), 1.05)
    return {"interna_m": round(inner, 3), "externa_m": round(outer, 3),
            "largura_faixa_m": round(width, 3), "centro_m": round(center, 3)}


def measure_offsets(rede, index):
    """{(edge_id, side): medição} com mediana dos perfis válidos."""
    nodes = {n["id"]: n["position"] for n in rede["nodes"]}
    out = {}
    for e in rede["edges"]:
        A, B = nodes[e["from"]], nodes[e["to"]]
        dx, dz = B[0] - A[0], B[2] - A[2]
        L = math.hypot(dx, dz)
        if L < 1e-6:
            continue
        dirx, dirz = dx / L, dz / L
        right = (-dirz, dirx)
        # amostras fora das bocas de cruzamento
        lo, hi = min(3.0, L * 0.25), max(L - 3.0, L * 0.75)
        step_s = 2.0 if L > 20 else max(0.5, L / 8)
        samples = []
        s = lo
        while s <= hi + 1e-9:
            samples.append(s)
            s += step_s
        if not samples:
            samples = [L / 2]
        for side, sgn in (("right", 1), ("left", -1)):
            bands = []
            for s in samples:
                t = s / L
                base = (A[0] + dx * t, A[1] + (B[1] - A[1]) * t, A[2] + dz * t)
                band = profile_band(index, base, right, sgn, base[1])
                if band:
                    bands.append(band)
            key = (e["id"], side)
            frac = len(bands) / len(samples)
            if len(bands) >= 2 and frac >= 0.4:
                centers = sorted(b["centro_m"] for b in bands)
                inners = sorted(b["interna_m"] for b in bands)
                out[key] = {
                    "status": "measured",
                    "offset_m": round(statistics.median(centers), 3),
                    "borda_interna_m": round(statistics.median(inners), 3),
                    "offset_p25_m": round(centers[len(centers) // 4], 3),
                    "offset_p75_m": round(centers[(3 * len(centers)) // 4], 3),
                    "amostras": len(samples), "amostras_validas": len(bands),
                    "fracao_valida": round(frac, 3),
                }
            else:
                out[key] = {
                    "status": "unmeasured",
                    "offset_m": FALLBACK_OFFSET_M,
                    "borda_interna_m": None,
                    "amostras": len(samples), "amostras_validas": len(bands),
                    "fracao_valida": round(frac, 3),
                    "motivo": "faixa walkable >=0,9 m insuficiente nos perfis",
                }
    return out


def _seg_intersects(a, b, c, d):
    """Segmentos XZ se cruzam no interior (toque em endpoint não conta)."""
    def orient(p, q, r):
        return (q[0] - p[0]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[0] - p[0])
    return (orient(a, b, c) * orient(a, b, d) < 0
            and orient(c, d, a) * orient(c, d, b) < 0)


def _components(node_ids, edges):
    adj = defaultdict(list)
    for e in edges:
        adj[e["from"]].append(e["to"])
        adj[e["to"]].append(e["from"])
    comp, comps = {}, []
    for nid in node_ids:
        if nid in comp:
            continue
        cid = len(comps)
        stack, members = [nid], []
        comp[nid] = cid
        while stack:
            cur = stack.pop()
            members.append(cur)
            for nxt in adj[cur]:
                if nxt not in comp:
                    comp[nxt] = cid
                    stack.append(nxt)
        comps.append(members)
    return comp, comps


CROSSING_REQUIREMENTS = {
    "zebra": "author_pending",
    "rampas_meio_fio": "author_pending",
    "suporte": "pending/drape_required",
    "semaforo": "verificar_localizacao_real",
}


def declare_crossings(rede, out_nodes, out_edges, add_edge):
    """Liga componentes de calçada por travessias declaradas candidatas.

    Retorna (crossings, componentes_antes, componentes_depois). Só
    declara; não afirma faixa real: approved=false em cada uma.
    """
    pos = {n["id"]: n["position"] for n in out_nodes}
    corners = [n["id"] for n in out_nodes if n["kind"] == "corner"]
    comp, comps = _components([n["id"] for n in out_nodes], out_edges)
    before = len(comps)
    parent = list(range(before))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    crossings = []

    def declare(a, b, extra):
        if find(comp[a]) == find(comp[b]):
            return False
        parent[find(comp[a])] = find(comp[b])
        length = math.hypot(pos[b][0] - pos[a][0], pos[b][2] - pos[a][2])
        # Decisão de controle explícita (boas/crossing-control-decision-v1):
        # signal_group=null sozinho é ambíguo. Braço candidato vira
        # não semaforizada candidata (gap acceptance, SEM fase ped);
        # ADAPT_LOCAL vira adaptação semaforizada candidata (fase ped
        # de gameplay, sem afirmar semáforo real).
        control = decide_crossing_control(
            extra.get("classification"), extra.get("signal_group"))
        # Timing com dono único (crossing_control.timing_travessia):
        # fase 1,2 m/s + 2 s com teto; brecha recalibrada em
        # 2026-12-15 (metade a 1,35 m/s + 2 s; A/B espera max ped
        # 14,9->9,1 s, total 61,8->36,3 s, overlaps/red 0). Para a
        # travessia declarada na rede viária o comprimento canônico é
        # o dos pontos declarados da origem (timing_length_m), não o
        # dos cantos casados aqui — é o que iguala o timing entre
        # sidewalk-network, signal-nodes e a aresta do nav autoral.
        sinalizada = control["control_type"] in SIGNALIZED_TYPES
        timing_length_m = round(extra.get("timing_length_m") or length, 3)
        extra = {k: v for k, v in extra.items()
                 if k != "timing_length_m"}
        timing = timing_travessia(timing_length_m, sinalizada=sinalizada)
        crossing_time_min_s = timing["crossing_time_min_s"]
        requirements = dict(CROSSING_REQUIREMENTS)
        if control["control_type"] not in SIGNALIZED_TYPES:
            requirements["semaforo"] = "verificar_ausencia_ou_presenca_semaforo"
        meta = {"kind": "crossing", "access": "candidate",
                "approved": False, "width_m": 1.7,
                "width_status": "unverified",
                "support": "pending", "drape_required": True,
                "length_m": round(length, 3),
                "timing_length_m": timing_length_m,
                "crossing_time_min_s": crossing_time_min_s,
                "ped_phase_min_s": timing["ped_phase_min_s"],
                "espera_observacao_s": timing["espera_observacao_s"],
                "control": control,
                "requirements": requirements, **extra}
        erros = validate_crossing_control(meta)
        if erros:
            raise ValueError(
                f"decisão de controle inválida em {extra.get('crossing_id')}: "
                + "; ".join(erros))
        add_edge(a, b, "crossing", meta)
        crossings.append({"id": extra["crossing_id"], "from": a, "to": b,
                          "length_m": round(length, 3), **meta})
        return True

    # 1) travessia já declarada na rede viária: casa cada endpoint ao
    #    canto mais perto (snap registrado, teto 3 m; sem canto, não liga)
    for cr in rede.get("crossings", []):
        pts = cr.get("points") or []
        if len(pts) != 2 or not corners:
            continue
        ends, snaps = [], []
        for pt in pts:
            nid = min(corners, key=lambda c: math.hypot(
                pos[c][0] - pt[0], pos[c][2] - pt[2]))
            snaps.append(round(math.hypot(pos[nid][0] - pt[0],
                                          pos[nid][2] - pt[2]), 3))
            ends.append(nid)
        if ends[0] == ends[1] or max(snaps) > 3.0:
            continue
        declare(ends[0], ends[1], {
            "crossing_id": cr["id"], "declared_in": "road-network",
            "timing_length_m": math.hypot(pts[1][0] - pts[0][0],
                                          pts[1][2] - pts[0][2]),
            "classification": cr.get("classification"),
            "source_pedestrian_way_id": cr.get("source_pedestrian_way_id"),
            "signal_group": "ped", "endpoint_snap_m": snaps})

    # 2) MST de candidatas: mesmo nó viário, cruza exatamente um eixo
    road_pos = {n["id"]: n["position"] for n in rede["nodes"]}
    road_edge = {e["id"]: e for e in rede["edges"]}

    def junction(nid):
        parts = nid.split(":")
        if len(parts) != 4 or parts[0] != "corner":
            return None
        e = road_edge.get(parts[1])
        if e is None:
            return None
        return e["from"] if parts[3] == "from" else e["to"]

    candidates = []
    for i, a in enumerate(corners):
        for b in corners[i + 1:]:
            ja = junction(a)
            if ja is None or ja != junction(b):
                continue
            length = math.hypot(pos[b][0] - pos[a][0],
                                pos[b][2] - pos[a][2])
            if length < 2 or length > 18:
                continue
            crossed = [e["id"] for e in rede["edges"]
                       if _seg_intersects(pos[a], pos[b],
                                          road_pos[e["from"]],
                                          road_pos[e["to"]])]
            if len(crossed) != 1:
                continue
            candidates.append((length, a, b, ja, crossed[0]))
    for length, a, b, ja, crossed_id in sorted(candidates):
        declare(a, b, {
            "crossing_id": f"crossing-declarada:{ja}:{crossed_id}",
            "declared_in": "sidewalk-network",
            "classification": "CANDIDATE_JUNCTION_ARM",
            "road_node_id": ja, "crossing_road_edge_id": crossed_id,
            "signal_group": None})
    _, comps_after = _components([n["id"] for n in out_nodes], out_edges)
    return crossings, before, len(comps_after)


def generate(rede, paradas, index, offsets):
    nodes_by_id = {n["id"]: n["position"] for n in rede["nodes"]}
    out_nodes, out_edges = [], []
    seq = 0

    def add_node(nid, pos, kind, extra=None):
        out_nodes.append({"id": nid, "position": [round(c, 3) for c in pos],
                          "kind": kind, "support": "pending",
                          "drape_required": True, **(extra or {})})

    def add_edge(a, b, kind, extra=None):
        nonlocal seq
        pos = {n["id"]: n["position"] for n in out_nodes}
        A, B = pos[a], pos[b]
        out_edges.append({"id": f"sw-{seq}", "from": a, "to": b, "kind": kind,
                          "length_m": round(math.hypot(B[0] - A[0], B[2] - A[2]), 3),
                          "width_m": 2, **(extra or {})})
        seq += 1

    corners = defaultdict(list)
    stop_node = {}
    omitted_sides = []
    dropped_corners = []
    for e in rede["edges"]:
        A, B = nodes_by_id[e["from"]], nodes_by_id[e["to"]]
        dx, dy, dz = B[0] - A[0], B[1] - A[1], B[2] - A[2]
        L = math.hypot(dx, dz)
        dirx, dirz = dx / L, dz / L
        right = (-dirz, dirx)
        for side, sgn in (("right", 1), ("left", -1)):
            m = offsets[(e["id"], side)]
            offset = m["offset_m"]
            # canto recua pela borda interna medida (sair da pista
            # transversal), limitado a 40% da aresta
            inset = min(m["borda_interna_m"] or 1.5, L * 0.4)
            inset = max(inset, 0.0)

            def at(s, offset=offset, sgn=sgn):
                t = s / L
                x = A[0] + dx * t + right[0] * offset * sgn
                z = A[2] + dz * t + right[1] * offset * sgn
                y = A[1] + dy * t
                hit = index.support(x, z)
                if hit is not None:
                    y = hit[1]  # drape amostrado do suporte real
                return [x, y, z]

            stops_here = sorted(
                (p for p in paradas.get("stops", [])
                 if p["edge_id"] == e["id"] and side == "right"),
                key=lambda p: p["s_m"])
            if m["status"] == "unmeasured" and not stops_here:
                # sem faixa medida nao ha calcada autorada neste lado
                # (ex.: conector curto dentro do cruzamento/praca);
                # declarado em stats, nao fallback sobre a pista.
                omitted_sides.append(f"{e['id']}|{side}")
                continue
            pts = [{"s": inset, "id": f"corner:{e['id']}:{side}:from",
                    "kind": "corner"}]
            for p in stops_here:
                pts.append({"s": p["s_m"], "id": f"sidewalk-stop:{p['id']}",
                            "kind": "bus-stop-sidewalk", "stop_id": p["id"]})
            pts.append({"s": L - inset, "id": f"corner:{e['id']}:{side}:to",
                        "kind": "corner"})
            # canto medido: recua ao longo da aresta até suporte real
            # com largura livre (não é snap: é o 1º ponto suportado)
            for p, sign in ((pts[0], 1), (pts[-1], -1)):
                chosen = None
                for k in range(49):  # recuo ate 12 m medido
                    s_try = p["s"] + sign * k * 0.25
                    if s_try < 0 or s_try > L:
                        break
                    pos = at(s_try)
                    hit = index.support(pos[0], pos[2])
                    if (hit is not None and index.road(pos[0], pos[2]) is None
                            and index.free_width(pos[0], pos[2], hit[1]) >= 0.9):
                        chosen = s_try
                        break
                p["corner_setback_extra_m"] = round(
                    abs((chosen if chosen is not None else p["s"]) - p["s"]), 3)
                p["corner_support"] = "measured" if chosen is not None else "unsupported"
                if chosen is not None:
                    p["s"] = chosen
            pts.sort(key=lambda p: p["s"])
            kept = []
            for p in pts:
                if p["kind"] == "corner" and p.get("corner_support") == "unsupported":
                    dropped_corners.append(p["id"])
                else:
                    kept.append(p)
            pts = kept
            for p in pts:
                add_node(p["id"], at(p["s"]), p["kind"],
                         {"road_edge_id": e["id"], "side": side,
                          "s_m": round(p["s"], 3), "offset_m": offset,
                          "offset_status": m["status"],
                          **({"stop_id": p["stop_id"]} if "stop_id" in p else {}),
                          **({k: p[k] for k in ("corner_setback_extra_m",
                                                 "corner_support") if k in p})})
            for i in range(len(pts) - 1):
                if pts[i + 1]["s"] - pts[i]["s"] > 0.05:
                    add_edge(pts[i]["id"], pts[i + 1]["id"], "sidewalk",
                             {"road_edge_id": e["id"], "side": side})
            for p in stops_here:
                stop_node[p["id"]] = f"sidewalk-stop:{p['id']}"
                s_porta = p.get("pose", {}).get("s_porta_m", p["s_m"])
                # plataforma re-autorada na linha de centro medida,
                # na altura da porta — candidata, declarado
                add_node(f"bus-stop:{p['id']}", at(s_porta),
                         "bus-stop-platform",
                         {"stop_id": p["id"], "road_edge_id": e["id"],
                          "side": "right", "s_m": round(s_porta, 3),
                          "offset_m": offset, "offset_status": m["status"],
                          "platform_reauthored": "centro medido da calçada"})
                add_edge(f"bus-stop:{p['id']}", f"sidewalk-stop:{p['id']}",
                         "platform-access", {"stop_id": p["id"]})
            if pts and pts[0]["kind"] == "corner":
                corners[e["from"]].append(pts[0]["id"])
            if pts and pts[-1]["kind"] == "corner":
                corners[e["to"]].append(pts[-1]["id"])

    # corner-link só com suporte amostrado no segmento inteiro
    pos = {n["id"]: n["position"] for n in out_nodes}
    links = rejected = 0
    for road_node, ids in corners.items():
        for i in range(len(ids)):
            for j in range(i + 1, len(ids)):
                a, b = pos[ids[i]], pos[ids[j]]
                length = math.hypot(b[0] - a[0], b[2] - a[2])
                if length > 12 or length < 0.05:
                    continue
                steps = max(2, int(length / 0.5))
                def _ok(k):
                    x = a[0] + (b[0] - a[0]) * k / steps
                    z = a[2] + (b[2] - a[2]) * k / steps
                    hit = index.support(x, z)
                    road = index.road(x, z)
                    return hit is not None and (
                        road is None or road[1] < hit[1] - 0.05)
                supported = all(_ok(k) for k in range(steps + 1))
                if not supported:
                    rejected += 1
                    continue
                add_edge(ids[i], ids[j], "corner-link",
                         {"road_node_id": road_node})
                links += 1

    crossings, comp_before, comp_after = declare_crossings(
        rede, out_nodes, out_edges, add_edge)

    doc = {
        "schema": "boas/sidewalk-network-v1",
        "status": "candidate",
        "approved": False,
        "coordinate_space": "X,Z,-Y",
        "source_network": rede.get("schema"),
        "network_status": rede.get("status"),
        "authored": {
            "largura_m": 2,
            "offset_regra": "borda real road<->walkable por aresta/lado: "
                            "interna+clamp(faixa/2,0.55,1.05), mediana dos perfis",
            "fallback_offset_m": FALLBACK_OFFSET_M,
            "corner_inset": "borda interna medida ao longo da aresta",
            "support": "pending — exige auditoria walkable/terreno por nó",
        },
        "offsets": {f"{eid}|{side}": m for (eid, side), m in sorted(offsets.items())},
        "nodes": out_nodes,
        "edges": out_edges,
        "stops": [{"stop_id": p["id"],
                   "pedestrian_node_id": f"bus-stop:{p['id']}",
                   "sidewalk_node_id": stop_node.get(p["id"])}
                  for p in paradas.get("stops", [])],
        "crossings": crossings,
        "stats": {"nodes": len(out_nodes), "edges": len(out_edges),
                  "corner_links": links,
                  "crossings_declared": len(crossings),
                  "components_before_crossings": comp_before,
                  "components_after_crossings": comp_after,
                  "corner_links_rejected_unsupported": rejected,
                  "omitted_unmeasured_sides": omitted_sides,
                  "dropped_unsupported_corners": dropped_corners},
    }
    doc["validation"] = validate(doc, rede)
    return doc


def validate(doc, rede):
    errors, warnings = [], []
    ids = [n["id"] for n in doc["nodes"]]
    if len(set(ids)) != len(ids):
        errors.append("nó duplicado")
    idset = set(ids)
    for e in doc["edges"]:
        if e["from"] not in idset or e["to"] not in idset:
            errors.append(f"aresta órfã {e['id']}")
        if not e["length_m"] > 0:
            errors.append(f"comprimento inválido {e['id']}")
    for s in doc["stops"]:
        if not s["sidewalk_node_id"] or s["pedestrian_node_id"] not in idset:
            errors.append(f"parada sem calçada {s['stop_id']}")
    unmeasured = [k for k, m in doc["offsets"].items()
                  if m["status"] == "unmeasured"]
    if unmeasured:
        warnings.append(f"offset nao medido em {len(unmeasured)} lados (cadeia omitida sem parada)")
    if rede.get("status") == "terrain_review":
        warnings.append("rede viária terrain_review")
    warnings.append("suporte pendente: não promover sem auditoria por nó")
    adj = defaultdict(list)
    for e in doc["edges"]:
        adj[e["from"]].append(e["to"])
        adj[e["to"]].append(e["from"])
    reachable = {}
    for s in doc["stops"]:
        seen, queue = {s["pedestrian_node_id"]}, [s["pedestrian_node_id"]]
        while queue:
            cur = queue.pop()
            for nxt in adj[cur]:
                if nxt not in seen:
                    seen.add(nxt)
                    queue.append(nxt)
        reachable[s["stop_id"]] = [o["stop_id"] for o in doc["stops"]
                                   if o["pedestrian_node_id"] in seen]
    _, comps = _components(ids, doc["edges"])
    all_stops = bool(doc["stops"]) and all(
        len(reachable[s["stop_id"]]) == len(doc["stops"])
        for s in doc["stops"])
    if doc.get("crossings"):
        warnings.append(
            f"{len(doc['crossings'])} travessias declaradas candidatas "
            "(approved=false): zebra/rampas/suporte pendentes")
    if not all_stops:
        warnings.append("paradas nao ligadas entre si pela rede")
    return {"erros": errors, "avisos": warnings,
            "componentes": len(comps),
            "paradas_todas_alcancaveis": all_stops,
            "paradas_alcancaveis": reachable}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--rede-viaria", required=True)
    ap.add_argument("--paradas", required=True)
    ap.add_argument("--superficies", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--relatorio")
    ap.add_argument("--strict", action="store_true",
                    help="exit 2 se fallback for usado numa cadeia emitida (parada em lado unmeasured)")
    args = ap.parse_args(argv)
    def _load(path, rotulo):
        raw = open(path, "rb").read()
        return _ler_doc_objeto(raw, rotulo), hashlib.sha256(raw).hexdigest()
    try:
        rede, rede_sha = _load(args.rede_viaria, "rede viária")
        paradas, paradas_sha = _load(args.paradas, "paradas")
        slice_doc, slice_sha = _load(args.superficies, "superfícies")
    except ValueError as exc:
        print(f"ERRO {exc}", file=sys.stderr)
        return 1
    surfaces = load_surfaces(slice_doc)
    index = Index(triangles(surfaces))
    offsets = measure_offsets(rede, index)
    doc = generate(rede, paradas, index, offsets)
    doc["provenance"] = {
        "road_network_sha256": rede_sha,
        "paradas_sha256": paradas_sha,
        "superficies_sha256": slice_sha,
        "superficies_status": slice_doc.get("status"),
        "superficies_source": slice_doc.get("source"),
        "generator": "tools/runtime/sidewalk_network.py",
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, allow_nan=False)
    report = {
        "offsets": doc["offsets"],
        "stats": doc["stats"],
        "validation": doc["validation"],
        "measured_sides": sum(1 for m in offsets.values()
                              if m["status"] == "measured"),
        "total_sides": len(offsets),
        "fallback_nodes": sum(1 for n in doc["nodes"]
                              if n.get("offset_status") == "unmeasured"),
    }
    if args.relatorio:
        with open(args.relatorio, "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=1, allow_nan=False)
    print(json.dumps(report, ensure_ascii=False))
    if doc["validation"]["erros"]:
        return 1
    if args.strict and report["fallback_nodes"]:
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
