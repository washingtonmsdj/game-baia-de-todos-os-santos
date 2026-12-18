"""Regenera a urban slice a partir do sidecar do circuito, sem Blender.

Entrada: ``circuit_surfaces.json`` (sidecar de
``extract_circuit_surfaces.py``: malhas INDEXADAS legadas
x=Blender.X, y=Blender.Z, z=Blender.Y, recortadas aos bounds da slice
da fonte de produção B30, com auditoria 35/35 e ``corrected_points``).

Saída: ``urban_slice.json`` pública (com ``surfaces`` runtime
X,Y,-Y_blender indexadas, roles road/walkable/crossing/curb/terrain)
e a cópia ``world/.../urban_slice.json`` (sem surfaces/obstacles,
como antes). Spawn/travessia/sinais recebem o Y corrigido do sidecar;
rotas e junção são reamostradas sobre a road B30. A fase ped é
redimensionada pelo comprimento XZ da travessia corrigida, com a
mesma regra do gerador ``automation/blender/urban_slice_apply.py``:
``max(12, ceil(comprimento/1,0 + 2))`` s (pedestre lento + folga;
travessia de 10,0 m -> 12 s, acima do mínimo de gate
``comprimento/1,2 + 2`` = 10,33 s). Carimbo
``source{file,revision,sha256,scene,exporter,sidecar,sidecar_sha256}``
só porque as superfícies agora nascem de fato da fonte declarada.

Fail-closed, nada escrito se: sidecar divergir de production.json ou
do .blend em disco, auditoria do sidecar não fechar, bounds
divergirem, mesh indexada inválida, ponto corrigido mudar XZ, rota/
junção sem suporte road, ou ponto corrigido sem suporte nas
superfícies convertidas. Status continua ``terrain_review``:
``playable`` exige package + smoke vivo (gate), não esta regeneração.
Terrain entra com role próprio (superfície caminhável honesta do
circuito), nunca renomeado para walkable. Somente stdlib.
"""
import argparse, hashlib, json, math, os, sys
from pathlib import Path

try:
    from tools.runtime.ground_decimate import coordenada_valida
    from tools.runtime.json_estrito import carregar_json_estrito
except ImportError:  # import direto do módulo, sem pacote
    from ground_decimate import coordenada_valida
    from json_estrito import carregar_json_estrito

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = "world/areas/mvp-centro-lacerda/production.json"
WORLD_SLICE = "world/areas/mvp-centro-lacerda/urban_slice.json"
PUBLIC_SLICE = "prototypes/threejs-water-lab/public/data/urban_slice.json"
SIDECAR = "prototypes/threejs-water-lab/public/data/circuit_surfaces.json"
ROLES = ("road", "walkable", "crossing", "curb", "terrain")
PEDESTRIAN_ROLES = ("walkable", "crossing", "road", "terrain")
SIGNAL_ROLES = ("road", "walkable", "crossing", "terrain")
EXPORTER = "tools/runtime/regenerate_slice_surfaces.py"
ADAPTATION = ("Superfícies regeneradas do sidecar circuit_surfaces.json "
              "(recorte B30 sem Blender): road/walkable/curb/terrain, "
              "terrain com role próprio como superfície caminhável do "
              "circuito (sem calçada autoral no export); spawn/travessia/"
              "sinais com Y corrigido do sidecar. Obstáculos seguem "
              "visual-footprint candidate.")
LIMITATION = ("Terrain caminhável não é calçada autoral; gate segue "
              "terrain_review até package + smoke vivo.")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def ped_phase_seconds(crossing_points):
    """Fase ped (s) dimensionada pela travessia; espelha urban_slice_apply.

    Retorna (segundos, comprimento_xz_m, minimo_gate_s). ValueError se a
    travessia não tiver exatamente 2 pontos finitos com comprimento > 0.
    """
    if not (isinstance(crossing_points, list) and len(crossing_points) == 2
            and all(isinstance(p, list) and len(p) == 3
                    and all(coordenada_valida(c) for c in p)
                    for p in crossing_points)):
        raise ValueError("travessia: esperados 2 pontos [x,y,z] finitos")
    (x1, _y1, z1), (x2, _y2, z2) = crossing_points
    length = math.hypot(x1 - x2, z1 - z2)
    if length <= 0:
        raise ValueError("travessia: comprimento XZ zero")
    seconds = max(12, math.ceil(length / 1.0 + 2))
    return seconds, length, length / 1.2 + 2


def convert_mesh(mesh, revision):
    """Mesh legada indexada -> mesh runtime indexada (x, y, -z)."""
    p, idx = mesh.get("positions"), mesh.get("indices")
    if not isinstance(p, list) or len(p) % 3 or not p:
        raise ValueError(f"{mesh.get('name')}: positions inválidas")
    if not isinstance(idx, list) or len(idx) % 3 or not idx:
        raise ValueError(f"{mesh.get('name')}: indices inválidos")
    if not all(coordenada_valida(c) for c in p):
        raise ValueError(f"{mesh.get('name')}: positions fora do domínio")
    if not all(isinstance(i, int) and not isinstance(i, bool)
               and 0 <= i < len(p) // 3 for i in idx):
        raise ValueError(f"{mesh.get('name')}: índice fora dos vértices")
    positions = []
    for i in range(0, len(p), 3):
        positions += [round(p[i], 6), round(p[i + 1], 6), round(-p[i + 2], 6)]
    return {"name": f"SLICE | {mesh['role']} | regenerada sidecar {revision}",
            "role": mesh["role"], "positions": positions, "indices": list(idx)}


def triangles(mesh):
    p, idx = mesh["positions"], mesh["indices"]
    for i in range(0, len(idx), 3):
        yield tuple(tuple(p[3 * j:3 * j + 3]) for j in idx[i:i + 3])


def support_y(tris, x, z):
    best = None
    for (x1, y1, z1), (x2, y2, z2), (x3, y3, z3) in tris:
        den = (z2 - z3) * (x1 - x3) + (x3 - x2) * (z1 - z3)
        if abs(den) < 1e-12:
            continue
        a = ((z2 - z3) * (x - x3) + (x3 - x2) * (z - z3)) / den
        b = ((z3 - z1) * (x - x3) + (x1 - x3) * (z - z3)) / den
        if a >= -1e-9 and b >= -1e-9 and 1 - a - b >= -1e-9:
            y = a * y1 + b * y2 + (1 - a - b) * y3
            if best is None or y > best:
                best = y
    return best


def _ler_doc(path):
    """Documento pelo parser estrito SSOT, raiz objeto exigida.

    Com json.loads cru, chave duplicada fazia a última vencer:
    ``"approved": true`` depois ``false`` no sidecar aprovava a
    regeneração (sonda 18/12), e ``NaN`` em campo copiado da slice
    pública saía literal no JSON gerado, que o runtime rejeita.
    Raiz não-objeto lançava TypeError/AttributeError opaco."""
    doc = carregar_json_estrito(path.read_text(encoding="utf8"))
    if not isinstance(doc, dict):
        raise ValueError(f"raiz não-objeto em {path}")
    return doc


def regenerate(root=ROOT, write=True):
    root = Path(root)
    contract = _ler_doc(root / CONTRACT)
    src = contract["world_source"]
    sidecar_path = root / SIDECAR
    side = _ler_doc(sidecar_path)
    public = _ler_doc(root / PUBLIC_SLICE)
    world = _ler_doc(root / WORLD_SLICE)
    errors = []
    if side.get("source") != src["file"]:
        errors.append(f"sidecar.source={side.get('source')!r} != {src['file']!r}")
    if side.get("source_sha256") != src["sha256"]:
        errors.append("sidecar.source_sha256 != production world_source.sha256")
    if side.get("revision") != src["revision"]:
        errors.append(f"sidecar.revision={side.get('revision')!r} != {src['revision']!r}")
    if side.get("scene") != src.get("scene"):
        errors.append("sidecar.scene != production world_source.scene")
    blend = root / src["file"]
    if not blend.exists() or sha256(blend) != src["sha256"]:
        errors.append("sha256 do .blend em disco != production world_source.sha256")
    audit = side.get("audit") or {}
    if audit.get("missing") or audit.get("supported") != audit.get("points") \
            or not audit.get("points"):
        errors.append(f"auditoria do sidecar não fecha: {audit}")
    if side.get("status") != "terrain_review" or side.get("approved") is not False:
        errors.append("sidecar não é terrain_review/approved=false")
    for label, doc in (("public", public), ("world", world)):
        if doc.get("schema") != "boas/urban-slice-v1":
            errors.append(f"{label}: schema inesperado {doc.get('schema')!r}")
        if doc.get("status") != "terrain_review":
            errors.append(f"{label}: status {doc.get('status')!r} != terrain_review "
                          "(não rebaixar slice aprovada sem decisão)")
        if doc.get("bounds") != side.get("circuit_bounds"):
            errors.append(f"{label}: bounds != sidecar.circuit_bounds")
    if errors:
        return {"ok": False, "errors": errors}

    surfaces, by_role = [], {}
    for mesh in side.get("meshes", []):
        if mesh.get("role") not in ROLES:
            return {"ok": False, "errors": [f"role desconhecido no sidecar: {mesh.get('role')!r}"]}
        try:
            converted = convert_mesh(mesh, src["revision"])
        except ValueError as exc:
            return {"ok": False, "errors": [str(exc)]}
        surfaces.append(converted)
        by_role.setdefault(mesh["role"], []).extend(triangles(converted))
    surfaces.sort(key=lambda m: ROLES.index(m["role"]))
    if not by_role.get("road") or not by_role.get("terrain"):
        return {"ok": False, "errors": ["sidecar sem road/terrain: circuito não regenera"]}

    corrected = side.get("corrected_points") or {}

    def apply_corrected(label, current, fixed, roles):
        """Aplica Y do sidecar sem mover XZ e confere suporte convertido."""
        if not (isinstance(current, list) and len(current) == 3
                and isinstance(fixed, list) and len(fixed) == 3):
            errors.append(f"{label}: ponto corrigido ausente/malformado")
            return current
        if current[0] != fixed[0] or current[2] != fixed[2]:
            errors.append(f"{label}: sidecar moveu XZ {current} -> {fixed}")
            return current
        for role in roles:
            y = support_y(by_role.get(role, []), fixed[0], fixed[2])
            if y is not None:
                if abs(y - fixed[1]) > 1e-4:
                    errors.append(f"{label}: Y corrigido {fixed[1]} != suporte "
                                  f"{role} convertido {round(y, 6)}")
                return [fixed[0], fixed[1], fixed[2]]
        errors.append(f"{label}: sem suporte nas superfícies convertidas")
        return current

    def resample_road(label, point):
        y = support_y(by_role["road"], point[0], point[2])
        if y is None:
            errors.append(f"{label} sem suporte road em x={point[0]} z={point[2]}")
            return point, None
        return [point[0], round(y, 6), point[2]], abs(y - point[1])

    max_route_dy = 0.0
    for route in public.get("routes", []):
        points = []
        for i, p in enumerate(route["points"]):
            fixed, dy = resample_road(f"rota {route.get('id')}[{i}]", p)
            points.append(fixed)
            if dy is not None:
                max_route_dy = max(max_route_dy, dy)
        route["points"] = points
    if public.get("junction"):
        public["junction"], dy = resample_road("junction", public["junction"])
        if dy is not None:
            max_route_dy = max(max_route_dy, dy)
    public["spawn"] = apply_corrected("spawn", public.get("spawn"),
                                      corrected.get("spawn"), PEDESTRIAN_ROLES)
    crossing = public.get("crossing") or {}
    fixed_crossing = corrected.get("crossing_points") or []
    if len(crossing.get("points", [])) != len(fixed_crossing):
        errors.append("crossing: nº de pontos != sidecar.corrected_points")
    else:
        crossing["points"] = [apply_corrected(f"travessia[{i}]", p, fixed_crossing[i],
                                              PEDESTRIAN_ROLES)
                              for i, p in enumerate(crossing["points"])]
    fixed_signals = {s.get("group"): s for s in corrected.get("signals", [])}
    for sig in public.get("signals", []):
        fixed = fixed_signals.get(sig.get("group"))
        if fixed is None:
            errors.append(f"sinal {sig.get('group')}: ausente no sidecar")
            continue
        for key in ("stop_position", "position"):
            if sig.get(key):
                sig[key] = apply_corrected(f"sinal {sig.get('group')}.{key}",
                                           sig[key], fixed.get(key), SIGNAL_ROLES)
    # Fase ped redimensionada pela travessia corrigida (regra do gerador
    # urban_slice_apply.py); nunca editar o JSON na mão. Exatamente uma
    # fase ped, senão fail-closed sem escrever.
    ped_info = None
    phases = public.get("phases")
    if not isinstance(phases, list) or not phases:
        errors.append("phases: lista de fases ausente/vazia")
    else:
        ped = [p for p in phases if isinstance(p, dict) and p.get("group") == "ped"]
        if len(ped) != 1:
            errors.append(f"phases: esperada 1 fase ped, há {len(ped)}")
        elif not all(isinstance(p, dict)
                     and isinstance(p.get("seconds"), (int, float))
                     and not isinstance(p.get("seconds"), bool)
                     and math.isfinite(p["seconds"]) and p["seconds"] > 0
                     for p in phases):
            errors.append("phases: seconds inválidos")
        else:
            try:
                seconds, length, minimum = ped_phase_seconds(
                    crossing.get("points"))
            except ValueError as exc:
                errors.append(str(exc))
            else:
                previous_cycle = sum(p["seconds"] for p in phases)
                ped_info = {"seconds": seconds,
                            "previous_seconds": ped[0]["seconds"],
                            "crossing_length_m": round(length, 6),
                            "minimum_gate_s": round(minimum, 6),
                            "previous_cycle_s": previous_cycle,
                            "cycle_s": previous_cycle - ped[0]["seconds"] + seconds}
                ped[0]["seconds"] = seconds
    if errors:
        return {"ok": False, "errors": errors}

    public["surfaces"] = surfaces
    public["source"] = {"file": src["file"], "revision": src["revision"],
                        "sha256": src["sha256"], "scene": src.get("scene"),
                        "exporter": EXPORTER, "sidecar": SIDECAR,
                        "sidecar_sha256": sha256(sidecar_path)}
    public["status"] = "terrain_review"
    if side.get("walkable_fallback"):
        public["walkable_fallback"] = side["walkable_fallback"]
    adaptations = public.setdefault("adaptations", [])
    if not any(a.get("description") == ADAPTATION for a in adaptations
               if isinstance(a, dict)):
        adaptations.append({"classification": "SOURCE_LIMITATION",
                            "description": ADAPTATION})
    limitations = public.setdefault("limitations", [])
    if LIMITATION not in limitations:
        limitations.append(LIMITATION)
    world = {k: v for k, v in public.items() if k not in ("surfaces", "obstacles")}

    public_text = json.dumps(public, ensure_ascii=False, separators=(",", ":"),
                             allow_nan=False)
    world_text = json.dumps(world, ensure_ascii=False, indent=2,
                            allow_nan=False) + "\n"
    result = {"ok": True, "status": public["status"], "source": public["source"],
              "tris": {role: len(tris) for role, tris in sorted(by_role.items())},
              "spawn": public["spawn"], "crossing_points": crossing.get("points"),
              "ped_phase": ped_info, "phases": public["phases"],
              "max_route_dy": round(max_route_dy, 6),
              "public_bytes": len(public_text.encode("utf8")),
              "public_sha256": hashlib.sha256(public_text.encode("utf8")).hexdigest(),
              "world_bytes": len(world_text.encode("utf8")),
              "world_sha256": hashlib.sha256(world_text.encode("utf8")).hexdigest()}
    if write:
        for rel, text in ((PUBLIC_SLICE, public_text), (WORLD_SLICE, world_text)):
            tmp = root / (rel + ".tmp-regenerar")
            tmp.write_text(text, encoding="utf8")
            os.replace(tmp, root / rel)
        result["written"] = [PUBLIC_SLICE, WORLD_SLICE]
    return result


def main(argv=None):
    # Argumento estrito: "--chek" (typo de --check) ou qualquer
    # desconhecido regenerava/escrevia as slices versionadas em vez de
    # só conferir ("--check" not in sys.argv, sonda 18/12: rc 0 e
    # arquivo escrito). Desconhecido/repetido sai 2 sem escrever.
    ap = argparse.ArgumentParser(
        description="Regenera a urban slice do sidecar do circuito.")
    ap.add_argument("--check", action="store_true",
                    help="só confere, não escreve as slices")
    args = ap.parse_args(argv)
    if (argv if argv is not None else sys.argv[1:]).count("--check") > 1:
        ap.error("--check repetido")
    result = regenerate(write=not args.check)
    print(json.dumps(result, ensure_ascii=False, indent=1))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
