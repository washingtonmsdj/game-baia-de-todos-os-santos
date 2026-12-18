#!/usr/bin/env python3
"""Signal-nodes do slice urbano: urban_slice.json -> signal-nodes.json.

Contrato engine-neutro ``boas/signal-nodes-v1`` (candidate,
``approved=false``): nós de espera nos endpoints declarados da
travessia, focos pedonais no lado oposto voltados para quem espera e
focos veiculares existentes no mesmo contrato, sem mover posição.

Proveniência honesta: o documento carimba ``generated_by``, o arquivo
de origem e o sha256 dos bytes exatos do slice lido, mais
id/status/``source`` do slice como estão. Slice sem ``source``
carimbado (hoje: ``terrain_review``, cadeia R30C) gera aviso e
``source_slice_source: null`` -- nunca inventa fonte de produção.

Uso (raiz do repo):
    python tools/runtime/signal_nodes.py            gera e valida
    python tools/runtime/signal_nodes.py --check    CI: falha se o
        arquivo estiver velho/ausente (slice mudou sem regenerar)
    python tools/runtime/signal_nodes.py --strict   falha também se
        a fase ped estiver abaixo do mínimo ou a localização
        semafórica não estiver verificada
    --input <path> --output <path>                  caminhos alternativos

Saída determinística (sem timestamp): mesma entrada, mesmo byte.
Erro estrutural = exit 1 e nada é escrito (escrita atômica tmp+rename).
O gerador do slice (``automation/blender/urban_slice_apply.py``) chama
``write_signal_nodes`` logo após escrever os JSONs do slice, com o
sha dos bytes recém-escritos; qualquer reescrita posterior do slice
(partition/terrain_review) exige regenerar -- o ``--check`` acusa.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
from pathlib import Path

try:
    from tools.runtime.crossing_control import (
        PED_CLEARANCE_S, PED_SPEED_MPS, SIGNALIZED_TYPES,
        decide_crossing_control, timing_travessia,
        validate_crossing_control)
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/runtime
    from crossing_control import (  # noqa: E402
        PED_CLEARANCE_S, PED_SPEED_MPS, SIGNALIZED_TYPES,
        decide_crossing_control, timing_travessia,
        validate_crossing_control)
    from json_estrito import carregar_json_estrito  # noqa: E402

SCHEMA = "boas/signal-nodes-v1"
GENERATED_BY = "tools/runtime/signal_nodes.py"
DEFAULT_INPUT = "prototypes/threejs-water-lab/public/data/urban_slice.json"
DEFAULT_OUTPUT = "prototypes/threejs-water-lab/public/data/signal-nodes.json"


def _finite3(p) -> bool:
    return (
        isinstance(p, (list, tuple))
        and len(p) == 3
        and all(isinstance(v, (int, float)) and math.isfinite(v) for v in p)
    )


def _dist_xz(a, b) -> float:
    return math.hypot(a[0] - b[0], a[2] - b[2])


def _heading(frm, to) -> float:
    return math.atan2(to[0] - frm[0], to[2] - frm[2])


def derive_signal_nodes(slice_doc):
    """Deriva o documento signal-nodes do slice. Puro, sem I/O."""
    erros, avisos = [], []
    crossing = slice_doc.get("crossing") or {}
    points = crossing.get("points") or []
    if not crossing.get("id") or len(points) != 2 or not all(
        _finite3(p) for p in points
    ):
        erros.append("crossing declarada com id e 2 points finitos é obrigatória")
    phases = slice_doc.get("phases") or []
    ped_phase = sum(p.get("seconds") or 0 for p in phases if p.get("group") == "ped")
    if not ped_phase:
        erros.append("fase ped ausente")
    for group in ("main", "side"):
        if not any(p.get("group") == group for p in phases):
            erros.append(f"fase {group} ausente")
        if not any(p.get("group") == group + "Amber" for p in phases):
            avisos.append(f"fase {group}Amber ausente")
    base = {
        "schema": SCHEMA,
        "status": "blocked",
        "approved": False,
        "source_slice": slice_doc.get("id"),
        "coordinate_space": slice_doc.get("coordinate_space") or "X,Z,-Y",
        "nodes": [],
        "heads": [],
    }
    if erros:
        return {**base, "erros": erros, "avisos": avisos}

    a, b = [list(p) for p in points]
    length = _dist_xz(a, b)
    # Timing com dono único (crossing_control.timing_travessia) sobre o
    # comprimento canônico = pontos declarados do slice. A fase vigente
    # do slice não muda aqui: se reprovar o mínimo, é decisão do Ordax,
    # nunca ajuste silencioso de fase.
    timing = timing_travessia(length, sinalizada=True)
    minimum = timing["ped_minimum_s"]
    if ped_phase < minimum:
        avisos.append(
            f"fase ped {ped_phase}s < mínimo {minimum:.2f}s "
            f"({length:.1f}m a {PED_SPEED_MPS}m/s + {PED_CLEARANCE_S}s de folga)"
        )
    # Decisão de controle (boas/crossing-control-decision-v1): com
    # ADAPT_LOCAL a fase ped é adaptação declarada de gameplay, não
    # fato da cidade. Sem evidência de presença nem de ausência, não
    # se reclassifica para não semaforizada por omissão — isso exige
    # varredura/campo registrados (ver crossing_control.py).
    control = decide_crossing_control(
        crossing.get("classification"), "ped")
    if crossing.get("classification") == "ADAPT_LOCAL":
        avisos.append(
            "localização semafórica real não verificada (ADAPT_LOCAL); "
            "focos são candidatos derivados dos endpoints"
        )
    if not slice_doc.get("source"):
        avisos.append(
            "slice sem source carimbado; proveniência limitada ao sha256 "
            "do JSON de origem, sem fonte de produção afirmada"
        )

    # Nó de espera em cada endpoint; foco pedonal no lado oposto,
    # voltado para quem espera. As meshes autoradas pelo gerador do
    # slice são SLICE_LAMP_ped_<cor>_<i> com i=0 em ped_a e i=1 em
    # ped_b: quem espera em "a" olha o foco "_1" e vice-versa.
    sides = [
        {"lado": "a", "espera": a, "oposto": b, "lamp_index": 1},
        {"lado": "b", "espera": b, "oposto": a, "lamp_index": 0},
    ]
    nodes = [
        {
            "id": f"{crossing['id']}:{s['lado']}",
            "kind": "crossing",
            "position": list(s["espera"]),
            "crossing_id": crossing["id"],
            "signal_group": "ped",
            "support": "pending",
            "drape_required": True,
        }
        for s in sides
    ]
    heads = [
        {
            "id": f"signal:ped:{crossing['id']}:{s['lado']}",
            "kind": "pedestrian-signal-head",
            "group": "ped",
            "crossing_id": crossing["id"],
            "waiting_node": f"{crossing['id']}:{s['lado']}",
            "position": list(s["oposto"]),
            "facing_heading_rad": round(_heading(s["oposto"], s["espera"]), 6),
            "lamps": ["red", "green"],
            "lamp_mesh_names": {
                "red": f"SLICE_LAMP_ped_red_{s['lamp_index']}",
                "green": f"SLICE_LAMP_ped_green_{s['lamp_index']}",
            },
            "status": "candidate",
            "location_verified": False,
        }
        for s in sides
    ]
    for signal in slice_doc.get("signals") or []:
        if not _finite3(signal.get("position")) or not _finite3(
            signal.get("stop_position")
        ):
            erros.append(f"signal {signal.get('group')} sem position/stop_position")
            continue
        group = signal["group"]
        heads.append(
            {
                "id": f"signal:{group}",
                "kind": "vehicle-signal-head",
                "group": group,
                "position": list(signal["position"]),
                "stop_position": list(signal["stop_position"]),
                "lamps": ["red", "amber", "green"],
                "lamp_mesh_names": {
                    color: f"SLICE_LAMP_{group}_{color}"
                    for color in ("red", "amber", "green")
                },
                "status": "candidate",
                "location_verified": False,
            }
        )
    return {
        **base,
        "status": "blocked" if erros else "candidate",
        "crossing": {
            "id": crossing["id"],
            "length_m": round(length, 3),
            "source_pedestrian_way_id": crossing.get("source_pedestrian_way_id"),
            "classification": crossing.get("classification"),
            "signal_group": "ped",
            "timing_length_m": round(length, 3),
            "crossing_time_min_s": timing["crossing_time_min_s"],
            "ped_phase_min_s": timing["ped_phase_min_s"],
            "espera_observacao_s": timing["espera_observacao_s"],
            "control": control,
        },
        "timing": {
            "ped_phase_s": ped_phase,
            "ped_minimum_s": round(minimum, 2),
            "ped_speed_mps": PED_SPEED_MPS,
            "ped_clearance_s": PED_CLEARANCE_S,
            "ped_phase_ok": ped_phase >= minimum,
            "purpose": (
                "gameplay_adaptation_candidate"
                if control["control_type"] == "signalized_adaptation_candidate"
                else "signal_phase"),
            "fidelity_claim": control["fidelity_claim"],
        },
        "phases": [
            {"group": p.get("group"), "name": p.get("name"), "seconds": p.get("seconds")}
            for p in phases
        ],
        "nodes": nodes,
        "heads": heads,
        "erros": erros,
        "avisos": avisos,
    }


def head_states(doc, phase_group):
    """Controlador puro: estado de cada foco na fase dada."""
    state = {}
    for head in doc.get("heads") or []:
        if head["kind"] == "pedestrian-signal-head":
            state[head["id"]] = "green" if phase_group == "ped" else "red"
        elif phase_group == head["group"]:
            state[head["id"]] = "green"
        elif phase_group == head["group"] + "Amber":
            state[head["id"]] = "amber"
        else:
            state[head["id"]] = "red"
    return state


def pedestrian_may_enter(doc, phase_group) -> bool:
    control = (doc.get("crossing") or {}).get("control") or {}
    # Sem decisão semaforizada explícita, fase ped não autoriza entrada:
    # travessia não semaforizada usa gap acceptance, desconhecida é
    # fail-closed. Documento antigo sem control também não autoriza.
    if control.get("control_type") not in SIGNALIZED_TYPES:
        return False
    return phase_group == "ped" and (doc.get("timing") or {}).get("ped_phase_ok") is True


def validate_signal_nodes(doc):
    erros = list(doc.get("erros") or [])
    crossing = doc.get("crossing") or {}
    if crossing:
        erros.extend(
            f"crossing.control: {e}"
            for e in validate_crossing_control(crossing))
    ped = [h for h in doc.get("heads") or [] if h["kind"] == "pedestrian-signal-head"]
    if len(ped) != 2:
        erros.append(f"esperados 2 focos pedonais (um por sentido), há {len(ped)}")
    waiting = {n["id"] for n in doc.get("nodes") or []}
    for head in ped:
        if head.get("waiting_node") not in waiting:
            erros.append(f"foco {head['id']} sem nó de espera {head.get('waiting_node')}")
        if not _finite3(head.get("position")):
            erros.append(f"foco {head['id']} sem posição finita")
        if "amber" in head.get("lamps", []):
            erros.append(f"foco pedonal {head['id']} não deve ter âmbar")
    for phase in doc.get("phases") or []:
        state = head_states(doc, phase.get("group"))
        ped_green = any(state[h["id"]] == "green" for h in ped)
        car_green = any(
            state[h["id"]] == "green"
            for h in doc.get("heads") or []
            if h["kind"] == "vehicle-signal-head"
        )
        if ped_green and car_green:
            erros.append(f"conflito na fase {phase.get('group')}: ped e veículo verdes")
    return {"ok": not erros, "erros": erros, "avisos": doc.get("avisos") or []}


def build_document(slice_doc, *, source_file, source_bytes):
    """Documento final com proveniência + validação embutidas."""
    doc = derive_signal_nodes(slice_doc)
    doc["provenance"] = {
        "generated_by": GENERATED_BY,
        "source_file": source_file,
        "source_sha256": hashlib.sha256(source_bytes).hexdigest(),
        "source_slice_id": slice_doc.get("id"),
        "source_slice_status": slice_doc.get("status"),
        "source_slice_source": slice_doc.get("source"),
        "note": (
            "derivado dos endpoints declarados da travessia e das fases do "
            "slice; localização semafórica real não verificada "
            "(ADAPT_LOCAL) até prova OSM/campo; approved=false"
        ),
    }
    doc["validation"] = validate_signal_nodes(doc)
    return doc


def serialize(doc) -> bytes:
    return (json.dumps(doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def write_signal_nodes(slice_doc, output_path, *, source_file, source_bytes):
    """Gera e escreve atomicamente. Erro estrutural levanta ValueError
    e nada é escrito. Retorna o documento."""
    doc = build_document(slice_doc, source_file=source_file, source_bytes=source_bytes)
    if not doc["validation"]["ok"]:
        raise ValueError(
            "signal-nodes inválido, nada escrito: "
            + "; ".join(doc["validation"]["erros"])
        )
    output_path = Path(output_path)
    tmp = output_path.with_suffix(output_path.suffix + ".tmp")
    tmp.write_bytes(serialize(doc))
    os.replace(tmp, output_path)
    return doc


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--input", default=DEFAULT_INPUT)
    parser.add_argument("--output", default=DEFAULT_OUTPUT)
    parser.add_argument("--check", action="store_true",
                        help="só confere se a saída está atual e válida")
    parser.add_argument("--strict", action="store_true",
                        help="falha se fase ped < mínimo ou localização não verificada")
    args = parser.parse_args(argv)

    input_path, output_path = Path(args.input), Path(args.output)
    try:
        source_bytes = input_path.read_bytes()
    except OSError:
        print(f"signal-nodes: entrada não encontrada: {input_path}", file=sys.stderr)
        return 1
    try:
        # Parser estrito (SSOT dos gates): NaN/Infinity, chave duplicada
        # e overflow reprovam nomeados em vez de gerar signal-nodes com
        # fase NaN que o JSON.parse do runtime nem lê (sonda 18/12).
        slice_doc = carregar_json_estrito(source_bytes)
    except ValueError as exc:
        print(f"signal-nodes: entrada inválida: {exc}", file=sys.stderr)
        print("signal-nodes: nada escrito.", file=sys.stderr)
        return 1
    doc = build_document(
        slice_doc,
        source_file=args.input.replace("\\", "/"),
        source_bytes=source_bytes,
    )
    for aviso in doc["validation"]["avisos"]:
        print(f"signal-nodes aviso: {aviso}", file=sys.stderr)
    if not doc["validation"]["ok"]:
        for erro in doc["validation"]["erros"]:
            print(f"signal-nodes erro: {erro}", file=sys.stderr)
        print("signal-nodes: nada escrito.", file=sys.stderr)
        return 1
    if args.strict:
        problems = []
        if not doc["timing"]["ped_phase_ok"]:
            problems.append(
                f"fase ped {doc['timing']['ped_phase_s']}s < mínimo "
                f"{doc['timing']['ped_minimum_s']}s"
            )
        if any(not h.get("location_verified") for h in doc["heads"]):
            problems.append("localização semafórica não verificada (candidate)")
        if problems:
            for problem in problems:
                print(f"signal-nodes strict: {problem}", file=sys.stderr)
            return 1
    payload = serialize(doc)
    stats = (
        f"nodes={len(doc['nodes'])} heads={len(doc['heads'])} "
        f"ped_phase_ok={str(doc['timing']['ped_phase_ok']).lower()} "
        f"status={doc['status']}"
    )
    if args.check:
        current = output_path.read_bytes() if output_path.exists() else None
        if current != payload:
            print(
                "signal-nodes: --check falhou, signal-nodes.json velho ou "
                "ausente. Rode: python tools/runtime/signal_nodes.py",
                file=sys.stderr,
            )
            return 1
        print(f"signal-nodes --check OK bytes={len(payload)} {stats}")
        return 0
    tmp = output_path.with_suffix(output_path.suffix + ".tmp")
    tmp.write_bytes(payload)
    os.replace(tmp, output_path)
    print(
        f"signal-nodes gerado: {args.output.replace(chr(92), '/')} "
        f"bytes={len(payload)} {stats}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
