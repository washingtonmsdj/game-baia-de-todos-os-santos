#!/usr/bin/env python3
"""Zebra + rampas de meio-fio das travessias da rede de calçada.

Lê `sidewalk-network.json` (boas/sidewalk-network-v1) e emite
`crossing-geometry.json` (boas/crossing-geometry-v1): geometria de
dados engine-neutra (runtime XZ, Y altura), sem Blender.

Honestidade: travessia declarada continua candidata. Zebra/rampa aqui
são geometria gerada a partir do eixo e da largura declarados
(1,7 m não verificada), com `approved=false` e
`support=pending/drape_required` — não afirma faixa pintada no chão
nem meio-fio real. Y vem dos nós da rede; drape/raycast na cena e
largura medida são gates seguintes. Erro estrutural (nó ausente,
corda curta, largura inválida) falha fechado: nada é escrito.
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


CURB_M = 0.15          # altura assumida do meio-fio (declarada)
MAX_SLOPE = 1.0 / 12.0  # rampa acessível 1:12
STRIPE_W = 0.4
STRIPE_GAP = 0.4
PAINT_OFFSET_M = 0.02  # decalque acima do suporte (anti z-fighting)
END_INSET_M = 0.25     # zebra recua dos cantos
MIN_LENGTH_M = 2.0


def _r3(p):
    return [round(c, 3) for c in p]


def generate(network, source_sha256=None):
    """Retorna (doc, erros). doc é None se houver erro estrutural."""
    nodes = {n["id"]: n for n in network.get("nodes", [])}
    crossings = network.get("crossings") or [
        {"id": e.get("crossing_id") or e["id"], "from": e["from"],
         "to": e["to"], "width_m": e.get("width_m", 1.7),
         "signal_group": e.get("signal_group")}
        for e in network.get("edges", []) if e.get("kind") == "crossing"]
    meshes, erros, resumo = [], [], []
    for cr in crossings:
        cid = cr["id"]
        a, b = nodes.get(cr["from"]), nodes.get(cr["to"])
        if a is None or b is None:
            erros.append(f"{cid}: nó ausente ({cr['from']}->{cr['to']})")
            continue
        ax, ay, az = a["position"]
        bx, by, bz = b["position"]
        dx, dz = bx - ax, bz - az
        length = math.hypot(dx, dz)
        width = cr.get("width_m", 1.7)
        if length < MIN_LENGTH_M:
            erros.append(f"{cid}: corda curta {length:.2f} m — zebra não cabe")
            continue
        if not (0.9 <= width <= 4.0):
            erros.append(f"{cid}: largura declarada inválida {width} m")
            continue
        ux, uz = dx / length, dz / length
        px, pz = -uz, ux  # perpendicular no plano XZ

        def at(t, off, dy=0.0):
            # t ao longo do eixo (m a partir de a), off lateral (m)
            # Y base interpola entre os nós e satura nos extremos:
            # rampa fora do eixo não extrapola a inclinação da travessia
            f = min(1.0, max(0.0, t / length))
            return _r3([ax + ux * t + px * off,
                        ay + (by - ay) * f + dy,
                        az + uz * t + pz * off])

        # --- zebra: listras longitudinais repetidas na largura ---
        n = max(1, int((width + STRIPE_GAP) // (STRIPE_W + STRIPE_GAP)))
        total = n * STRIPE_W + (n - 1) * STRIPE_GAP
        off0 = -total / 2 + STRIPE_W / 2
        zebra_ids = []
        for i in range(n):
            o = off0 + i * (STRIPE_W + STRIPE_GAP)
            hw = STRIPE_W / 2
            quad = [at(END_INSET_M, o - hw, PAINT_OFFSET_M),
                    at(END_INSET_M, o + hw, PAINT_OFFSET_M),
                    at(length - END_INSET_M, o + hw, PAINT_OFFSET_M),
                    at(length - END_INSET_M, o - hw, PAINT_OFFSET_M)]
            mid = f"zebra:{cid}:{i}"
            zebra_ids.append(mid)
            meshes.append({
                "id": mid, "role": "zebra", "crossing": cid, "quad": quad,
                "stripe_width_m": STRIPE_W, "paint_offset_m": PAINT_OFFSET_M,
                "support": "pending", "drape_required": True,
                "approved": False})
        # --- rampas: cunha fora de cada extremo, sobe CURB_M em 1:12 ---
        run = CURB_M / MAX_SLOPE
        ramp_ids = []
        for end, t0, sign in (("from", 0.0, -1.0), ("to", length, 1.0)):
            hw = width / 2
            quad = [at(t0, -hw), at(t0, hw),
                    at(t0 + sign * run, hw, CURB_M),
                    at(t0 + sign * run, -hw, CURB_M)]
            mid = f"curb-ramp:{cid}:{end}"
            ramp_ids.append(mid)
            meshes.append({
                "id": mid, "role": "curb-ramp", "crossing": cid, "end": end,
                "quad": quad, "slope": round(CURB_M / run, 6),
                "run_m": run, "curb_m": CURB_M, "width_m": width,
                "curb_status": "assumed_not_measured",
                "support": "pending", "drape_required": True,
                "approved": False})
        resumo.append({
            "id": cid, "from": cr["from"], "to": cr["to"],
            "length_m": round(length, 3), "width_m": width,
            "width_status": cr.get("width_status", "unverified"),
            "signal_group": cr.get("signal_group"),
            "zebra": zebra_ids, "curb_ramps": ramp_ids,
            "requirements": {
                "zebra": "geometry_generated_candidate",
                "rampas_meio_fio": "geometry_generated_candidate",
                "suporte": "pending/drape_required",
                "semaforo": ("signal_group_declarado"
                             if cr.get("signal_group")
                             else "verificar_localizacao_real")},
            "approved": False})
    if erros:
        return None, erros
    doc = {
        "schema": "boas/crossing-geometry-v1",
        "approved": False,
        "status": "candidate",
        "coordinate_space": "runtime XZ, Y altura (metros)",
        "generated_by": "tools/runtime/crossing_geometry.py",
        "source_schema": network.get("schema"),
        "source_status": network.get("status"),
        "source_file": "public/data/sidewalk-network.json",
        "source_sha256": source_sha256,
        "params": {"curb_m": CURB_M, "max_slope": round(MAX_SLOPE, 6),
                   "stripe_width_m": STRIPE_W, "stripe_gap_m": STRIPE_GAP,
                   "paint_offset_m": PAINT_OFFSET_M,
                   "end_inset_m": END_INSET_M},
        "crossings": resumo,
        "meshes": meshes,
        "stats": {
            "crossings": len(resumo),
            "zebras": sum(1 for m in meshes if m["role"] == "zebra"),
            "curb_ramps": sum(1 for m in meshes if m["role"] == "curb-ramp"),
            "signalized": sum(1 for c in resumo if c["signal_group"]),
            "unsignalized": sum(1 for c in resumo if not c["signal_group"]),
        },
        "warnings": [
            "geometria candidata gerada do eixo/largura declarados; "
            "não é faixa pintada nem meio-fio medido",
            "support=pending/drape_required em todas as peças",
            "largura 1,7 m não verificada; meio-fio 0,15 m assumido",
        ],
    }
    return doc, []


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--network", default=os.path.join(
        "prototypes", "threejs-water-lab", "public", "data",
        "sidewalk-network.json"))
    ap.add_argument("--out", default=os.path.join(
        "prototypes", "threejs-water-lab", "public", "data",
        "crossing-geometry.json"))
    ap.add_argument("--check", action="store_true",
                    help="não escreve; reprova se --out estiver velho/ausente")
    args = ap.parse_args(argv)
    raw = open(args.network, "rb").read()
    try:
        network = _ler_doc_objeto(raw, "rede de calçada")
    except ValueError as exc:
        print(f"ERRO {exc}", file=sys.stderr)
        return 1
    doc, erros = generate(network, hashlib.sha256(raw).hexdigest())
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
