"""Contrato costeiro B51 pelo parser estrito SSOT (B54/B55).

Com ``json.loads`` cru + ``float()``/``int()``/``np.asarray(dtype=float)``,
``"gameplay_width_m":5.2,"gameplay_width_m":99`` fazia a última vencer,
ponto ``["nan", true]`` virava ``[NaN, 1.0]``, ``role`` com typo caía
no limite de veículo do B54 e ``osm_way_id`` duplicado era aceito —
o B55 pegava a primeira via e o B54 projetava as duas (sonda 18/12).
"""
import math
import os
import sys
from pathlib import Path

try:
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # script rodado de dentro de tools/terrain
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__)))))
    from tools.runtime.json_estrito import carregar_json_estrito  # noqa: E402

SCHEMA = "boas/coastal-gameplay-contract-b51-v1"
ROLES = ("walkable", "road_driveable")
COORD_MAX_M = 50_000.0
LARGURA_MAX_M = 30.0


def _numero(valor):
    return (isinstance(valor, (int, float))
            and not isinstance(valor, bool)
            and math.isfinite(valor))


def ler_vias_contrato_b51(path):
    """Vias do contrato validadas e normalizadas, ou SystemExit nomeado."""
    try:
        doc = carregar_json_estrito(Path(path).read_text(encoding="utf8"))
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise SystemExit(f"contrato costeiro B51 inválido {path}: {exc}") \
            from exc
    if not isinstance(doc, dict) or doc.get("schema") != SCHEMA:
        raise SystemExit(
            f"contrato costeiro B51 inválido {path}: schema não é {SCHEMA}")
    roads = doc.get("roads")
    if not isinstance(roads, list) or not roads:
        raise SystemExit(
            "contrato costeiro B51 inválido: roads não é lista não-vazia")
    vias = []
    ids = set()
    for rec in roads:
        if not isinstance(rec, dict):
            raise SystemExit(f"via do contrato B51 inválida: {rec!r}")
        wid = rec.get("osm_way_id")
        if (not isinstance(wid, int) or isinstance(wid, bool)
                or wid <= 0 or wid in ids):
            raise SystemExit(
                f"via do contrato B51 com osm_way_id inválido/duplicado: "
                f"{wid!r}")
        ids.add(wid)
        role = rec.get("role")
        if role not in ROLES:
            raise SystemExit(
                f"via {wid} do contrato B51 com role fora do vocabulário: "
                f"{role!r}")
        largura = rec.get("gameplay_width_m")
        if not _numero(largura) or not 0 < largura <= LARGURA_MAX_M:
            raise SystemExit(
                f"via {wid} do contrato B51 com gameplay_width_m "
                f"inválida: {largura!r}")
        pontos = rec.get("blender_xy")
        if not isinstance(pontos, list) or len(pontos) < 2 or not all(
                isinstance(p, list) and len(p) == 2 and all(
                    _numero(c) and abs(c) <= COORD_MAX_M for c in p)
                for p in pontos):
            raise SystemExit(
                f"via {wid} do contrato B51 com blender_xy inválido: "
                f"{pontos!r}")
        vias.append({
            "osm_way_id": wid,
            "role": role,
            "gameplay_width_m": float(largura),
            "blender_xy": [[float(x), float(y)] for x, y in pontos],
        })
    return vias
