"""Extrai superfícies do circuito (slice Chile/Vassouras) do export B30.

Sem Blender: lê official_surfaces.json (exportação da fonte de produção,
source/sha conferidos contra production.json e o .blend em disco),
recorta as malhas INDEXADAS aos bounds da urban slice e grava sidecar
circuit_surfaces.json no mesmo formato oficial (positions legadas
x=Blender.X,y=Blender.Z,z=Blender.Y + indices), mais auditoria de
suporte de rotas/spawn/travessia/sinais.

Correção central: official_surfaces é malha indexada. Interpretar
positions como triangle soup (como fazia regenerate_slice_surfaces.py)
inventa triângulos e perde suporte real — ex.: road tem 157.717
vértices e 267.561 triângulos indexados, não 52.572 "tris" de soup.

Fail-closed: fonte/sha divergente, role vazio ou ponto de rota sem
suporte road / spawn sem suporte walkable|crossing|road|terrain =>
nada é escrito. Status da slice não muda aqui: playable exige gate
(runtime+smoke). Somente stdlib.

Terrain caminhável (medido 2026-12-13): o export B30 não tem
walkable/crossing autoral do circuito (14/0 tris no recorte); quem
cobre spawn/travessia/sinal é o role `terrain` (5.168 tris). Ele
entra como superfície caminhável com role PRÓPRIO — nunca renomeado
para walkable, para não fingir calçada autoral. Suporte é por
prioridade de role (walkable > crossing > road > terrain p/
pedestre; road > walkable > crossing > terrain p/ sinal), não pelo
maior Y entre roles: terrain acima da calçada não levanta o spawn.
O sidecar grava `corrected_points` (spawn/travessia/sinais com Y =
Y de suporte do role que cobriu) e `y_corrections` (|dy| > 0,05 m,
com antes/depois) como evidência p/ a regeneração da slice; a slice
vigente NÃO é tocada aqui e segue `terrain_review`.
"""
import argparse, hashlib, json, os, sys
from pathlib import Path

try:
    from tools.runtime.ground_decimate import coordenada_valida
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # import direto do módulo, sem pacote
    from ground_decimate import coordenada_valida
    from json_estrito import carregar_json_estrito

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = "world/areas/mvp-centro-lacerda/production.json"
PUBLIC_SLICE = "prototypes/threejs-water-lab/public/data/urban_slice.json"
SIDECAR = "prototypes/threejs-water-lab/public/data/circuit_surfaces.json"
ROLES = ("road", "walkable", "crossing", "curb", "terrain")
# Prioridade de suporte: primeiro role que cobre o ponto manda no Y.
PEDESTRIAN_ROLES = ("walkable", "crossing", "road", "terrain")
SIGNAL_ROLES = ("road", "walkable", "crossing", "terrain")
Y_CORRECTION_MIN_M = 0.05  # acima do ruído medido das rotas (0,035 m)

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def indexed_triangles(mesh):
    """Malha oficial indexada -> triângulos runtime (X, Z_blender, -Y_blender)."""
    p, idx = mesh["positions"], mesh["indices"]
    # Índice negativo embrulharia p/ o último vértice (triângulo inventado
    # que a auditoria de suporte aprovaria); bool/float/str idem fora.
    # Coordenada NaN/inf/absurda sumia no recorte sem nomear o defeito,
    # bool virava 1 m e str lançava TypeError opaco no clip.
    if (not isinstance(p, list) or not isinstance(idx, list)
            or len(p) % 3 or len(idx) % 3
            or any(not coordenada_valida(c) for c in p)
            or any(type(j) is not int or j < 0 or j >= len(p) // 3
                   for j in idx)):
        raise ValueError(f"positions/indices inválidos em {mesh.get('name')}")
    for i in range(0, len(idx), 3):
        yield tuple((p[3*j], p[3*j+1], -p[3*j+2]) for j in idx[i:i+3])

def clip(tris, bounds):
    return [t for t in tris
            if bounds["minX"] <= sum(q[0] for q in t)/3 <= bounds["maxX"]
            and bounds["minZ"] <= sum(q[2] for q in t)/3 <= bounds["maxZ"]]

def support_y(tris, x, z):
    best = None
    for (x1,y1,z1),(x2,y2,z2),(x3,y3,z3) in tris:
        den = (z2-z3)*(x1-x3) + (x3-x2)*(z1-z3)
        if abs(den) < 1e-12:
            continue
        a = ((z2-z3)*(x-x3) + (x3-x2)*(z-z3)) / den
        b = ((z3-z1)*(x-x3) + (x1-x3)*(z-z3)) / den
        if a >= -1e-9 and b >= -1e-9 and 1-a-b >= -1e-9:
            y = a*y1 + b*y2 + (1-a-b)*y3
            if best is None or y > best:
                best = y
    return best

def to_legacy_mesh(name, role, tris):
    """Triângulos runtime -> mesh oficial legada indexada (vértices únicos)."""
    verts, index, indices = [], {}, []
    for t in tris:
        for (x, y, z) in t:
            key = (round(x,5), round(y,5), round(-z,5))  # volta z=Y_blender
            if key not in index:
                index[key] = len(verts); verts.append(key)
            indices.append(index[key])
    return {"name": name, "role": role,
            "positions": [c for v in verts for c in v], "indices": indices}

def _ler_doc(path):
    """Documento pelo parser estrito SSOT, raiz objeto exigida.

    Com json.loads cru, chave duplicada fazia a última vencer: um
    official_surfaces com source_sha256 errado e depois o certo passava
    no gate de proveniência e gravava o sidecar de fonte trocada
    (sonda 18/12); raiz não-objeto lançava AttributeError opaco."""
    doc = carregar_json_estrito(path.read_text(encoding="utf8"))
    if not isinstance(doc, dict):
        raise ValueError(f"raiz não-objeto em {path}")
    return doc

def extract(root=ROOT, write=True):
    contract = _ler_doc(root/CONTRACT)
    src = contract["world_source"]
    official = _ler_doc(root/contract["staging"]["surfaces"])
    errors = []
    if official.get("source") != src["file"]:
        errors.append(f"official.source={official.get('source')!r} != {src['file']!r}")
    if official.get("source_sha256") != src["sha256"]:
        errors.append("official.source_sha256 != production world_source.sha256")
    blend = root/src["file"]
    if not blend.exists() or sha256(blend) != src["sha256"]:
        errors.append("sha256 do .blend em disco != production world_source.sha256")
    if errors:
        return {"ok": False, "errors": errors}
    public = _ler_doc(root/PUBLIC_SLICE)
    bounds = public["bounds"]
    by_role = {role: [] for role in ROLES}
    for mesh in official["meshes"]:
        if mesh.get("role") in by_role:
            by_role[mesh["role"]].extend(clip(indexed_triangles(mesh), bounds))
    if not by_role["road"] or not (by_role["walkable"] or by_role["crossing"]
                                   or by_role["terrain"]):
        return {"ok": False, "errors": ["circuito vazio após recorte"],
                "tris": {k: len(v) for k, v in by_role.items()}}
    audit = {"points": 0, "supported": 0, "missing": [], "max_abs_dy": None,
             "support_by_role": {}, "y_corrections": []}
    corrected = {"spawn": None, "crossing_points": [], "signals": []}
    def check(label, point, roles, keep=False):
        """Suporte por prioridade de role; devolve ponto com Y corrigido."""
        audit["points"] += 1
        for role in roles:
            y = support_y(by_role[role], point[0], point[2])
            if y is None:
                continue
            audit["supported"] += 1
            audit["support_by_role"][role] = audit["support_by_role"].get(role, 0) + 1
            dy = y - point[1]
            audit["max_abs_dy"] = (abs(dy) if audit["max_abs_dy"] is None
                                   else max(audit["max_abs_dy"], abs(dy)))
            fixed = [point[0], round(y, 6), point[2]]
            if keep and abs(dy) > Y_CORRECTION_MIN_M:
                audit["y_corrections"].append(
                    {"label": label, "role": role, "y_before": point[1],
                     "y_after": fixed[1], "dy": round(dy, 6)})
            return fixed
        audit["missing"].append(label)
        return None
    for route in public.get("routes", []):
        for i, p in enumerate(route["points"]):
            check(f"rota {route.get('id')}[{i}]", p, ("road",))
    if public.get("spawn"):
        corrected["spawn"] = check("spawn", public["spawn"],
                                   PEDESTRIAN_ROLES, keep=True)
    for i, p in enumerate((public.get("crossing") or {}).get("points", [])):
        corrected["crossing_points"].append(
            check(f"travessia[{i}]", p, PEDESTRIAN_ROLES, keep=True))
    for sig in public.get("signals", []):
        entry = {"group": sig.get("group")}
        for key in ("stop_position", "position"):
            if sig.get(key):
                entry[key] = check(f"sinal {sig.get('group')}.{key}", sig[key],
                                   SIGNAL_ROLES, keep=True)
        corrected["signals"].append(entry)
    result = {"ok": not audit["missing"], "bounds": bounds,
              "tris": {k: len(v) for k, v in by_role.items()}, "audit": audit,
              "corrected_points": corrected,
              "source": {"file": src["file"], "revision": src["revision"],
                         "sha256": src["sha256"], "scene": src.get("scene")}}
    if audit["missing"]:
        result["errors"] = [f"sem suporte B30: {m}" for m in audit["missing"]]
        return result
    if write:
        payload = {"source": src["file"], "source_file": src["file"],
                   "source_sha256": src["sha256"],
                   "revision": src["revision"], "scene": src.get("scene"),
                   "coordinates": official.get("coordinates"),
                   "circuit_bounds": bounds, "audit": audit,
                   "corrected_points": corrected,
                   "status": "terrain_review", "approved": False,
                   "walkable_fallback": {
                       "role": "terrain",
                       "note": "terrain recortado é a superfície caminhável "
                               "do circuito; role próprio, não é walkable "
                               "autoral (export B30 sem calçada do circuito)"},
                   "exporter": "tools/runtime/extract_circuit_surfaces.py",
                   "meshes": [to_legacy_mesh(f"CIRCUIT | {role} | recorte {src['revision']}",
                                             role, by_role[role])
                              for role in ROLES if by_role[role]]}
        # Escrita atômica (tmp+replace, como regenerate_slice_surfaces):
        # truncar o sidecar versionado no lugar deixava arquivo pela
        # metade se o processo morresse no meio da gravação.
        tmp = root / (SIDECAR + ".tmp-extrair")
        tmp.write_text(json.dumps(payload, ensure_ascii=False,
                                  separators=(",", ":"),
                                  allow_nan=False), encoding="utf8")
        os.replace(tmp, root/SIDECAR)
        result["sidecar"] = SIDECAR
    return result

def main(argv=None):
    # Argumento estrito: "--chek" (typo de --check) ou qualquer
    # desconhecido escrevia o sidecar versionado em vez de só conferir
    # ("--check" not in sys.argv, sonda 18/12). Desconhecido/repetido
    # sai 2 sem escrever, como nos geradores JS.
    ap = argparse.ArgumentParser(
        description="Extrai circuit_surfaces.json do export B30.")
    ap.add_argument("--check", action="store_true",
                    help="só audita, não escreve o sidecar")
    args = ap.parse_args(argv)
    if (argv if argv is not None else sys.argv[1:]).count("--check") > 1:
        ap.error("--check repetido")
    result = extract(write=not args.check)
    print(json.dumps(result, ensure_ascii=False, indent=1))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
