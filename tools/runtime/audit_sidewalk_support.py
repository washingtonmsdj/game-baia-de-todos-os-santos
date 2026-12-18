#!/usr/bin/env python3
"""Auditoria de suporte dos nós da rede de calçada (Bay of All Saints).

Engine-neutro, sem Blender/Three. Para cada nó de
`boas/sidewalk-network-v1` (position [x, altura, z], Y-up), procura
suporte vertical nas superfícies autorais exportadas (walkable/terrain/
crossing/curb/steps/sidewalk/platform). Rua (`road`) NÃO é suporte de
calçada: nó só sobre rua reprova como `on_road`.

Aceite por nó (gate do pacote bay-calcada-rede-autorada-paradas):
  suporte existe, |deltaZ| = |altura_nó - altura_suporte| <= 0,25 m,
  largura livre >= 0,9 m (disco r=0,45 m amostrado em anéis, suporte
  com |delta de altura| <= 0,25 m em relação ao suporte do centro).

Aresta kind=crossing é travessia declarada sobre a pista: amostra sobre
road é o esperado e NÃO reprova; o gate dela é endpoint ok nos dois
lados (calçada suportada) + registro separado em `crossings` com
road_samples — zebra/rampa/suporte seguem pendentes no dado, e
`promotable` continua sendo só do gate de suporte, não aprovação da
faixa (approved=false no gerador).

Nó sem suporte sai da rede ou é re-autorado — nunca ganha snap fictício.
Distância ao suporte mais perto é só diagnóstico.

Uso:
  python auditar_suporte_nos.py --rede sidewalk-network.json \
      --superficies urban_slice.json --out resultado.json
"""
import argparse, json, math, sys
from collections import Counter, defaultdict

try:
    from tools.runtime.ground_decimate import coordenada_valida
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # import direto do módulo, sem pacote
    from ground_decimate import coordenada_valida
    from json_estrito import carregar_json_estrito

SUPPORT_ROLES = {"walkable", "terrain", "crossing", "curb", "steps",
                 "sidewalk", "platform", "ground", "pier", "deck"}
ROAD_ROLES = {"road", "street", "asphalt"}
CELL = 4.0
RINGS = [0.15, 0.3, 0.45, 0.6, 0.9]
DIRS = [(math.cos(a), math.sin(a)) for a in
        [i * math.pi / 4 for i in range(8)]]


def load_surfaces(data):
    if not isinstance(data, dict):
        return []
    for key in ("surfaces", "meshes"):
        if isinstance(data.get(key), list):
            return data[key]
    for key in ("config", "urban_slice", "world"):
        sub = data.get(key)
        if isinstance(sub, dict) and isinstance(sub.get("surfaces"), list):
            return sub["surfaces"]
    return []


def triangles(surfaces):
    """[(role, (ax,ay,az),(bx,by,bz),(cx,cy,cz))] só papéis conhecidos."""
    out, roles = [], Counter()
    for mesh in surfaces if isinstance(surfaces, list) else []:
        if not isinstance(mesh, dict):
            roles["(sem-role)"] += 1
            continue
        bruto = mesh.get("role")
        role = bruto.lower() if isinstance(bruto, str) and bruto else "(sem-role)"
        roles[role] += 1
        if role not in SUPPORT_ROLES and role not in ROAD_ROLES:
            continue
        p, idx = mesh.get("positions"), mesh.get("indices")
        # Malha indexada fora do contrato não inventa suporte: índice
        # negativo embrulharia p/ o fim da lista, bool/float/string
        # coagiriam ou lançariam, e coordenada fora do domínio (SSOT
        # coordenada_valida) não é chão medido. Mesh inválida sai inteira.
        if (not isinstance(p, list) or not isinstance(idx, list)
                or len(p) % 3 or len(idx) % 3
                or not all(coordenada_valida(c) for c in p)
                or not all(isinstance(k, int) and not isinstance(k, bool)
                           and 0 <= k < len(p) // 3 for k in idx)):
            continue
        for i in range(0, len(idx), 3):
            vs = [(p[k * 3], p[k * 3 + 1], p[k * 3 + 2])
                  for k in idx[i:i + 3]]
            out.append((role, vs[0], vs[1], vs[2]))
    return out, roles


class SupportIndex:
    def __init__(self, tris):
        self.tris = tris
        self.grid = defaultdict(list)
        for t in tris:
            xs = [v[0] for v in t[1:]]; zs = [v[2] for v in t[1:]]
            for gx in range(int(min(xs) // CELL), int(max(xs) // CELL) + 1):
                for gz in range(int(min(zs) // CELL), int(max(zs) // CELL) + 1):
                    self.grid[(gx, gz)].append(t)

    def _candidates(self, x, z):
        return self.grid.get((int(x // CELL), int(z // CELL)), ())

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

    def support_at(self, x, z, roles=SUPPORT_ROLES):
        """Hit mais alto entre os papéis pedidos: (role, y) ou None."""
        best = None
        for t in self._candidates(x, z):
            if t[0] not in roles:
                continue
            y = self._bary_y(t, x, z)
            if y is not None and (best is None or y > best[1]):
                best = (t[0], y)
        return best

    def nearest_support_m(self, x, z):
        """Distância XZ ao triângulo de suporte mais perto (diagnóstico)."""
        best = float("inf")
        for t in self.tris:
            if t[0] not in SUPPORT_ROLES:
                continue
            if self._bary_y(t, x, z) is not None:
                return 0.0
            pts = [(v[0], v[2]) for v in t[1:]]
            for i in range(3):
                ax, az = pts[i]; bx, bz = pts[(i + 1) % 3]
                dx, dz = bx - ax, bz - az
                L2 = dx * dx + dz * dz
                s = 0 if L2 == 0 else max(0, min(1, ((x - ax) * dx + (z - az) * dz) / L2))
                best = min(best, math.hypot(x - (ax + s * dx), z - (az + s * dz)))
        return best

    def free_width_m(self, x, z, center_y):
        """2x maior anel totalmente suportado perto da altura do centro."""
        free = 0.0
        for r in RINGS:
            ok = True
            for dx, dz in DIRS:
                px, pz = x + dx * r, z + dz * r
                hit = self.support_at(px, pz)
                road = self.support_at(px, pz, ROAD_ROLES)
                if (hit is None or abs(hit[1] - center_y) > 0.25
                        or (road is not None and road[1] >= hit[1] - 0.05)):
                    ok = False
                    break
            if not ok:
                break
            free = 2 * r
        return free


def audit(rede, surfaces, delta_max=0.25, largura_min=0.9):
    tris, roles = triangles(surfaces)
    index = SupportIndex(tris)
    nodes, verdicts = [], Counter()
    # Integridade da rede: gate vácuo não promove. Rede sem nós, aresta
    # (incl. crossing) apontando p/ nó inexistente e parada sem nó eram
    # pulados em silêncio e saíam promotable=true sem nada auditado.
    network_issues = []
    # Rede fora do contrato reprova nomeada, nunca lança nem promove:
    # posição NaN/string/bool derrubava a auditoria com erro opaco e
    # id duplicado fazia by_id apontar p/ um nó só com verdicts de dois.
    if not isinstance(rede, dict):
        rede = {}
        network_issues.append({"kind": "rede-invalida"})
    def _lista(chave):
        valor = rede.get(chave, [])
        if isinstance(valor, list):
            return valor
        network_issues.append({"kind": f"{chave}-invalido"})
        return []
    nos_brutos, arestas_brutas, paradas_brutas = (
        _lista("nodes"), _lista("edges"), _lista("stops"))
    nos_validos, ids_vistos = [], set()
    for n in nos_brutos:
        pos = n.get("position") if isinstance(n, dict) else None
        if (not isinstance(n, dict)
                or not isinstance(n.get("id"), str) or not n["id"]
                or n["id"] in ids_vistos
                or not isinstance(pos, list) or len(pos) != 3
                or not all(coordenada_valida(c) for c in pos)):
            network_issues.append(
                {"kind": "no-invalido",
                 "id": n.get("id") if isinstance(n, dict) else None})
            continue
        ids_vistos.add(n["id"])
        nos_validos.append(n)
    if not nos_brutos:
        network_issues.append({"kind": "rede-sem-nos"})
    for n in nos_validos:
        x, y, z = n["position"]
        hit = index.support_at(x, z)
        road = index.support_at(x, z, ROAD_ROLES)
        row = {"id": n["id"], "kind": n.get("kind"),
               "position": [round(x, 3), round(y, 3), round(z, 3)]}
        if road is not None and (hit is None or road[1] >= hit[1] - 0.05):
            # terrain sob a pista nao e calcada: road no mesmo nivel vence
            row["verdict"] = "on_road"
            row["road_y"] = round(road[1], 3)
            if hit is not None:
                row.update(support_role=hit[0], support_y=round(hit[1], 3))
            else:
                row["nearest_support_m"] = round(index.nearest_support_m(x, z), 3)
        elif hit is None:
            row["verdict"] = "unsupported"
            row["nearest_support_m"] = round(index.nearest_support_m(x, z), 3)
            if road:
                row["road_y"] = round(road[1], 3)
        else:
            delta = y - hit[1]
            width = index.free_width_m(x, z, hit[1])
            row.update(support_role=hit[0], support_y=round(hit[1], 3),
                       delta_z=round(delta, 3), free_width_m=round(width, 2))
            if abs(delta) > delta_max:
                row["verdict"] = "drape_fixable"  # suporte há, Z autorado errado
            elif width < largura_min:
                row["verdict"] = "narrow"
            else:
                row["verdict"] = "ok"
        verdicts[row["verdict"]] += 1
        nodes.append(row)
    by_id = {n["id"]: n for n in nos_validos}
    edge_rows, edge_bad, crossing_rows = [], 0, []
    node_verdict_early = {r["id"]: r["verdict"] for r in nodes}
    for e in arestas_brutas:
        if (not isinstance(e, dict)
                or not isinstance(e.get("id"), str) or not e["id"]):
            network_issues.append(
                {"kind": "aresta-invalida",
                 "id": e.get("id") if isinstance(e, dict) else None})
            continue
        a, b = by_id.get(e.get("from")), by_id.get(e.get("to"))
        if not a or not b:
            network_issues.append({"kind": "aresta-sem-endpoint",
                                   "id": e.get("id"), "from": e.get("from"),
                                   "to": e.get("to")})
            continue
        ax, ay, az = a["position"]; bx, by, bz = b["position"]
        length = math.hypot(bx - ax, bz - az)
        steps = max(1, int(length // 2))
        bad = 0
        for i in range(steps + 1):
            t = i / steps
            px, pz = ax + (bx - ax) * t, az + (bz - az) * t
            hit = index.support_at(px, pz)
            road = index.support_at(px, pz, ROAD_ROLES)
            if hit is None or (road is not None and road[1] >= hit[1] - 0.05):
                bad += 1
        if e.get("kind") == "crossing":
            road_samples = sum(
                1 for i in range(steps + 1)
                if index.support_at(ax + (bx - ax) * i / steps,
                                    az + (bz - az) * i / steps,
                                    ROAD_ROLES) is not None)
            ends_ok = (node_verdict_early.get(e["from"]) == "ok"
                       and node_verdict_early.get(e["to"]) == "ok")
            crossing_rows.append({
                "id": e["id"], "crossing_id": e.get("crossing_id"),
                "from": e["from"], "to": e["to"],
                "length_m": round(length, 3),
                "samples": steps + 1, "road_samples": road_samples,
                "endpoints_ok": ends_ok,
                "verdict": "declared_candidate" if ends_ok
                           else "endpoint_unsupported"})
            continue
        if bad:
            edge_bad += 1
            edge_rows.append({"id": e["id"], "kind": e.get("kind"),
                              "from": e["from"], "to": e["to"],
                              "samples": steps + 1, "unsupported_samples": bad})
    stops = []
    node_verdict = {r["id"]: r["verdict"] for r in nodes}
    for s in paradas_brutas:
        if not isinstance(s, dict):
            network_issues.append({"kind": "parada-invalida", "id": None})
            continue
        if (s.get("pedestrian_node_id") not in node_verdict
                or s.get("sidewalk_node_id") not in node_verdict):
            network_issues.append(
                {"kind": "parada-sem-no", "id": s.get("id"),
                 "pedestrian_node_id": s.get("pedestrian_node_id"),
                 "sidewalk_node_id": s.get("sidewalk_node_id")})
        stops.append({**s,
                      "platform_verdict": node_verdict.get(s.get("pedestrian_node_id")),
                      "sidewalk_verdict": node_verdict.get(s.get("sidewalk_node_id"))})
    return {
        "schema": "boas/sidewalk-support-audit-v1",
        "gate": {"delta_z_max_m": delta_max, "largura_livre_min_m": largura_min,
                 "support_roles": sorted(SUPPORT_ROLES)},
        "surfaces_roles": dict(roles),
        "triangles_indexed": len(tris),
        "nodes_total": len(nodes),
        "verdicts": dict(verdicts),
        "nodes": nodes,
        "edges_total": len(arestas_brutas),
        "edges_with_unsupported_samples": edge_bad,
        "edges_bad": edge_rows,
        "crossings_total": len(crossing_rows),
        "crossings": crossing_rows,
        "stops": stops,
        "network_issues": network_issues,
        "promotable": (bool(nodes) and not network_issues
                       and verdicts.get("ok", 0) == len(nodes)
                       and edge_bad == 0
                       and all(c["endpoints_ok"] for c in crossing_rows)),
    }


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--rede", required=True)
    ap.add_argument("--superficies", required=True)
    ap.add_argument("--out")
    ap.add_argument("--strict", action="store_true",
                    help="exit 1 se promotable=false")
    args = ap.parse_args(argv)
    try:
        # Parser estrito (SSOT dos gates): chave duplicada fazia a rede
        # vazia sumir atrás da válida e sair promotable (sonda 18/12);
        # NaN/Infinity/overflow idem reprovam nomeados.
        with open(args.rede, "rb") as f:
            rede = carregar_json_estrito(f.read())
        with open(args.superficies, "rb") as f:
            surfaces = load_surfaces(carregar_json_estrito(f.read()))
    except (OSError, ValueError) as exc:
        print(f"audit-sidewalk-support: entrada inválida: {exc}",
              file=sys.stderr)
        return 1
    result = audit(rede, surfaces)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=1)
    summary = {k: result[k] for k in
               ("surfaces_roles", "triangles_indexed", "nodes_total",
                "verdicts", "edges_total", "edges_with_unsupported_samples",
                "crossings_total", "crossings", "stops", "network_issues",
                "promotable")}
    summary["nao_ok"] = [n for n in result["nodes"] if n["verdict"] != "ok"]
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    return 1 if args.strict and not result["promotable"] else 0


if __name__ == "__main__":
    sys.exit(main())
