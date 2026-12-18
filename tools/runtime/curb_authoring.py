#!/usr/bin/env python3
"""Meio-fio autoral na fonte, a partir da rede de calçada.

Contexto medido (drape zebra/rampas, 2026-12-13): as superfícies
exportadas do slice são planas no nível da pista — `terrain` cobre
calçada e rua no mesmo Y e não há degrau de meio-fio de 0,15 m.
18/20 rampas reprovaram no drape (`curb_not_found` /
`high_edge_on_road`) porque o desnível não existe na fonte. Ajustar
o drape inventaria lombada; o conserto é autorar o meio-fio.

Este gerador emite `curb-authoring.json`
(`boas/curb-authoring-v1`, engine-neutro, runtime XZ/Y): para cada
aresta de calçada com borda interna medida, uma laje autoral
candidata — topo `walkable` elevado `curb_m` sobre o Y da rede,
face vertical `curb` na linha da borda interna medida
(`borda_interna_m`) e abertura recuada nos extremos onde uma
travessia declarada encosta, com cunha `curb-ramp` 1:12 alinhada ao
eixo da travessia ligando o nível da pista ao topo da laje.

Honestidade: isto é autoria candidata declarada, não meio-fio
medido. `approved=false` em tudo, `curb_m` é parâmetro declarado
(0,15 m assumido, mesmo valor das rampas), a largura da faixa vem
do perfil medido da rede e o Y base vem dos nós da rede
(`terrain_review`). Lado sem borda medida (`unmeasured`) não ganha
meio-fio inventado: sai em `skipped` com motivo. Erro estrutural
(nó ausente, offset ausente, geometria degenerada) falha fechado:
nada é escrito.

Uso na fonte: `automation/blender/curb_authoring_apply.py` lê este
JSON na janela Blender única (dry-run por padrão, recusa aplicar
com cena suja) e cria os objetos candidatos em revisão filha.
Depois: reexportar superfícies, regenerar rede/drape e as rampas
passam a medir desnível real em vez de `curb_not_found`.
"""
import argparse
import hashlib
import json
import math
import os
import sys

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/runtime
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


CURB_M = 0.15           # altura declarada do meio-fio (assumida)
MAX_SLOPE = 1.0 / 12.0  # rampa acessível 1:12
OPENING_FLARE_M = 0.15  # folga lateral da abertura além da largura
MIN_SEGMENT_M = 0.4     # trecho de meio-fio menor que isto é descartado
MIN_HALF_BAND_M = 0.3   # centro->borda interna plausível
MAX_HALF_BAND_M = 1.6


def _r3(p):
    return [round(c, 3) for c in p]


def _crossings(network):
    """Travessias declaradas: lista `crossings` ou arestas kind=crossing."""
    if network.get("crossings"):
        return network["crossings"]
    return [{"id": e.get("crossing_id") or e["id"], "from": e["from"],
             "to": e["to"], "width_m": e.get("width_m", 1.7),
             "signal_group": e.get("signal_group")}
            for e in network.get("edges", []) if e.get("kind") == "crossing"]


def generate(network, source_sha256=None, curb_m=CURB_M):
    """Retorna (doc, erros). doc é None se houver erro estrutural."""
    if not (0.05 <= curb_m <= 0.30):
        return None, [f"curb_m declarado inválido {curb_m} m"]
    nodes = {n["id"]: n for n in network.get("nodes", [])}
    offsets = network.get("offsets") or {}
    crossings = _crossings(network)
    # aberturas por nó: maior meia-largura de travessia que encosta nele
    opening_at = {}
    for cr in crossings:
        half = cr.get("width_m", 1.7) / 2 + OPENING_FLARE_M
        for nid in (cr["from"], cr["to"]):
            opening_at[nid] = max(opening_at.get(nid, 0.0), half)

    meshes, erros, skipped, segments = [], [], [], []
    for e in network.get("edges", []):
        if e.get("kind") != "sidewalk":
            continue
        a, b = nodes.get(e["from"]), nodes.get(e["to"])
        if a is None or b is None:
            erros.append(f"{e['id']}: nó ausente ({e['from']}->{e['to']})")
            continue
        road_id, side = e.get("road_edge_id"), e.get("side")
        if not road_id or side not in ("left", "right"):
            erros.append(f"{e['id']}: sem road_edge_id/side — "
                         "não sei onde fica a pista")
            continue
        m = offsets.get(f"{road_id}|{side}")
        if m is None:
            erros.append(f"{e['id']}: offset {road_id}|{side} ausente")
            continue
        if m.get("status") == "unmeasured" or m.get("borda_interna_m") is None:
            skipped.append({"edge": e["id"], "road_edge_id": road_id,
                            "side": side,
                            "reason": "borda interna não medida "
                                      "(unmeasured) — sem meio-fio inventado"})
            continue
        half_band = m["offset_m"] - m["borda_interna_m"]
        if not (MIN_HALF_BAND_M <= half_band <= MAX_HALF_BAND_M):
            erros.append(f"{e['id']}: centro->borda {half_band:.3f} m "
                         "fora do plausível")
            continue
        band = m.get("largura_faixa_m")
        outer = (band - half_band) if band else half_band
        if outer < 0.2:
            erros.append(f"{e['id']}: faixa externa {outer:.3f} m degenerada")
            continue
        ax, ay, az = a["position"]
        bx, by, bz = b["position"]
        dx, dz = bx - ax, bz - az
        length = math.hypot(dx, dz)
        if length < 0.05:
            erros.append(f"{e['id']}: aresta degenerada {length:.3f} m")
            continue
        ux, uz = dx / length, dz / length
        rx, rz = -uz, ux              # right da direção da aresta
        sgn = 1.0 if side == "right" else -1.0
        # calçada está em right*sgn a partir do eixo da via; a pista
        # fica no sentido oposto: rumo à pista = -right*sgn
        tx, tz = -rx * sgn, -rz * sgn

        def at(s, toward_road, dy=0.0):
            f = min(1.0, max(0.0, s / length))
            return _r3([ax + ux * s + tx * toward_road,
                        ay + (by - ay) * f + dy,
                        az + uz * s + tz * toward_road])

        # recuo das aberturas de travessia nos extremos
        s0 = min(opening_at.get(e["from"], 0.0), length)
        s1 = max(length - opening_at.get(e["to"], 0.0), 0.0)
        if s1 - s0 < MIN_SEGMENT_M:
            skipped.append({"edge": e["id"], "road_edge_id": road_id,
                            "side": side,
                            "reason": f"aberturas consomem a aresta "
                                      f"({s1 - s0:.2f} m restantes)"})
            continue
        seg_id = f"curb:{e['id']}"
        # face vertical do meio-fio na borda interna medida
        meshes.append({
            "id": seg_id, "role": "curb", "edge": e["id"],
            "road_edge_id": road_id, "side": side,
            "quad": [at(s0, half_band), at(s1, half_band),
                     at(s1, half_band, curb_m), at(s0, half_band, curb_m)],
            "curb_m": curb_m, "curb_status": "declared_candidate",
            "collision": "lateral", "approved": False})
        # topo walkable da laje: da borda interna à borda externa
        meshes.append({
            "id": f"walkable-slab:{e['id']}", "role": "walkable",
            "edge": e["id"], "road_edge_id": road_id, "side": side,
            "quad": [at(s0, half_band, curb_m),
                     at(s1, half_band, curb_m),
                     at(s1, -outer, curb_m), at(s0, -outer, curb_m)],
            "curb_m": curb_m, "band_width_m": round(half_band + outer, 3),
            "collision": "ground", "approved": False})
        segments.append({
            "id": seg_id, "edge": e["id"], "road_edge_id": road_id,
            "side": side, "length_m": round(s1 - s0, 3),
            "opening_from_m": round(s0, 3),
            "opening_to_m": round(length - s1, 3),
            "half_band_m": round(half_band, 3),
            "band_width_m": round(half_band + outer, 3),
            "approved": False})

    # cunhas de rampa alinhadas ao eixo de cada travessia: do nível
    # da pista na linha do meio-fio ao topo da laje, 1:12
    run = curb_m / MAX_SLOPE
    ramps = []
    for cr in crossings:
        a, b = nodes.get(cr["from"]), nodes.get(cr["to"])
        if a is None or b is None:
            erros.append(f"{cr['id']}: nó ausente na travessia")
            continue
        width = cr.get("width_m", 1.7)
        if not (0.9 <= width <= 4.0):
            erros.append(f"{cr['id']}: largura inválida {width} m")
            continue
        ax, ay, az = a["position"]
        bx, by, bz = b["position"]
        dx, dz = bx - ax, bz - az
        length = math.hypot(dx, dz)
        if length < 2.0:
            erros.append(f"{cr['id']}: corda curta {length:.2f} m")
            continue
        ux, uz = dx / length, dz / length
        px, pz = -uz, ux
        for end, (nx, ny, nz), sign in (
                ("from", (ax, ay, az), -1.0), ("to", (bx, by, bz), 1.0)):
            # pé da rampa no nó (nível da pista), topo run metros
            # para fora da travessia, sobre a laje autoral
            def pt(along, off, dy=0.0, nx=nx, ny=ny, nz=nz, sign=sign):
                return _r3([nx + ux * sign * along + px * off,
                            ny + dy,
                            nz + uz * sign * along + pz * off])
            hw = width / 2
            mid = f"curb-ramp-authored:{cr['id']}:{end}"
            meshes.append({
                "id": mid, "role": "curb-ramp", "crossing": cr["id"],
                "end": end,
                "quad": [pt(0.0, -hw), pt(0.0, hw),
                         pt(run, hw, curb_m), pt(run, -hw, curb_m)],
                "slope": round(curb_m / run, 6), "run_m": run,
                "curb_m": curb_m, "width_m": width,
                "curb_status": "declared_candidate",
                "collision": "ground", "approved": False})
            ramps.append(mid)

    if erros:
        return None, erros
    doc = {
        "schema": "boas/curb-authoring-v1",
        "approved": False,
        "status": "candidate",
        "coordinate_space": "runtime XZ, Y altura (metros)",
        "generated_by": "tools/runtime/curb_authoring.py",
        "source_schema": network.get("schema"),
        "source_status": network.get("status"),
        "source_file": "public/data/sidewalk-network.json",
        "source_sha256": source_sha256,
        "params": {"curb_m": curb_m, "max_slope": round(MAX_SLOPE, 6),
                   "opening_flare_m": OPENING_FLARE_M,
                   "min_segment_m": MIN_SEGMENT_M},
        "segments": segments,
        "meshes": meshes,
        "skipped": skipped,
        "stats": {
            "curb_segments": len(segments),
            "curb_length_m": round(sum(s["length_m"] for s in segments), 3),
            "walkable_slabs": sum(1 for x in meshes
                                  if x["role"] == "walkable"),
            "curb_ramps": len(ramps),
            "crossings": len(crossings),
            "skipped": len(skipped),
        },
        "downstream": [
            "aplicar na fonte (Blender, revisão filha) com "
            "automation/blender/curb_authoring_apply.py",
            "reexportar superfícies: walkable/curb com desnível real",
            "regenerar rede de calçada (Y dos nós sobe curb_m) e "
            "redrapear zebra/rampas — rampas devem sair de "
            "curb_not_found para draped_candidate",
            "colisão lateral do meio-fio e ground da laje/rampa "
            "entram pelo role, sem parede invisível na abertura",
        ],
        "warnings": [
            "autoria candidata declarada; curb_m assumido, não medido",
            "Y base vem dos nós da rede (terrain_review); laje sobe "
            "curb_m sobre esse Y",
            "abertura recuada ao longo da aresta é aproximação da "
            "boca da rampa; conferir no drape/visual",
        ],
    }
    return doc, []


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    base = os.path.join("prototypes", "threejs-water-lab", "public", "data")
    ap.add_argument("--network", default=os.path.join(base, "sidewalk-network.json"))
    ap.add_argument("--out", default=os.path.join(base, "curb-authoring.json"))
    ap.add_argument("--curb-m", type=float, default=CURB_M)
    ap.add_argument("--check", action="store_true",
                    help="não escreve; reprova se --out estiver velho/ausente")
    args = ap.parse_args(argv)
    raw = open(args.network, "rb").read()
    try:
        network = _ler_doc_objeto(raw, "rede de calçada")
    except ValueError as exc:
        print(f"ERRO {exc}", file=sys.stderr)
        return 1
    doc, erros = generate(network, hashlib.sha256(raw).hexdigest(),
                          curb_m=args.curb_m)
    if erros:
        for e in erros:
            print(f"ERRO {e}", file=sys.stderr)
        return 1
    text = json.dumps(doc, ensure_ascii=False, indent=1,
                      allow_nan=False) + "\n"
    if args.check:
        try:
            atual = open(args.out, encoding="utf-8").read()
        except OSError:
            print(f"ERRO {args.out} ausente — gerar antes do check",
                  file=sys.stderr)
            return 1
        if atual != text:
            print(f"ERRO {args.out} velho em relação à rede — regenerar",
                  file=sys.stderr)
            return 1
        print(f"check ok: {doc['stats']} source_sha256="
              f"{doc['source_sha256'][:12]}…")
        return 0
    tmp = args.out + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(tmp, args.out)
    print(f"{args.out}: {len(text.encode())} B stats={doc['stats']} "
          f"sha256={hashlib.sha256(text.encode()).hexdigest()[:12]}… "
          f"source_sha256={doc['source_sha256'][:12]}…")
    return 0


if __name__ == "__main__":
    sys.exit(main())
