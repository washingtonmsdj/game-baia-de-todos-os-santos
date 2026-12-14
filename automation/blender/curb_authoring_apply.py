#!/usr/bin/env python3
"""Aplica o meio-fio autoral candidato na fonte Blender.

Lê `curb-authoring.json` (boas/curb-authoring-v1, runtime XZ/Y) e
cria os objetos na coleção `GAMEPLAY | meio-fio autoral candidato`,
com `boas_role` (curb/walkable/curb-ramp), `boas_approved=False` e
proveniência do JSON. Conversão runtime -> Blender é a inversa do
contrato do projeto: Blender (x, y, z) -> runtime (x, z, -y), logo
runtime (X, Y, Z) -> Blender (X, -Z, Y), metros, sem reflexão.

Segurança (regras do dono/coordenação):
- dry-run por padrão: só relata contagens e estado da cena;
- `--apply-candidate` cria os objetos, mas NUNCA salva o arquivo;
- recusa aplicar com cena suja (`bpy.data.is_dirty`): salvar como
  revisão filha primeiro, para não misturar com trabalho não salvo
  de outra frente (ex.: B56 aberta com `*`);
- idempotente por nome: objeto candidato existente com o mesmo
  nome é substituído só dentro da coleção candidata; objeto de
  mesmo nome fora dela aborta sem tocar em nada;
- rodar na janela Blender única já aberta ou headless read-only
  para dry-run; não abrir segunda instância para isto.

Uso (janela única, revisão filha salva):
  blender --background <revisao-filha.blend> --python \\
      automation/blender/curb_authoring_apply.py -- \\
      --json prototypes/threejs-water-lab/public/data/curb-authoring.json
  ... idem com --apply-candidate para criar (sem salvar).
"""
import argparse
import json
import os
import sys

COLLECTION = "GAMEPLAY | meio-fio autoral candidato"
ROLES = ("curb", "walkable", "curb-ramp")


def runtime_to_blender(p):
    """Runtime (X, Y altura, Z) -> Blender (X, -Z, Y)."""
    x, y, z = p
    return (x, -z, y)


def plan(doc):
    """Valida o doc e retorna (objetos, erros) sem tocar no Blender."""
    if doc.get("schema") != "boas/curb-authoring-v1":
        return None, [f"schema inesperado {doc.get('schema')!r}"]
    if doc.get("approved") is not False:
        return None, ["doc aprovado — autoria candidata não se aplica "
                      "como fato; regenerar com approved=false"]
    objetos, erros, vistos = [], [], set()
    for mesh in doc.get("meshes", []):
        mid, role, quad = mesh.get("id"), mesh.get("role"), mesh.get("quad")
        if role not in ROLES:
            erros.append(f"{mid}: role desconhecido {role!r}")
            continue
        if mid in vistos:
            erros.append(f"{mid}: id duplicado")
            continue
        vistos.add(mid)
        if not quad or len(quad) != 4 or any(len(p) != 3 for p in quad):
            erros.append(f"{mid}: quad inválido")
            continue
        objetos.append({
            "name": f"MEIO-FIO | {mid}",
            "role": role,
            "verts": [runtime_to_blender(p) for p in quad],
            "source_id": mid,
        })
    if erros:
        return None, erros
    return objetos, []


def apply_in_blender(doc, apply_candidate=False):
    import bpy  # só existe dentro do Blender

    objetos, erros = plan(doc)
    if erros:
        return {"ok": False, "erros": erros}
    relatorio = {
        "ok": True,
        "dry_run": not apply_candidate,
        "dirty": bool(bpy.data.is_dirty),
        "filepath": bpy.data.filepath,
        "objetos_planejados": len(objetos),
        "por_role": {r: sum(1 for o in objetos if o["role"] == r)
                     for r in ROLES},
        "source_sha256": doc.get("source_sha256"),
    }
    if not apply_candidate:
        return relatorio
    if bpy.data.is_dirty:
        return {"ok": False, **relatorio,
                "erros": ["cena suja (alterações não salvas) — salvar "
                          "como revisão filha antes de aplicar; "
                          "nada foi criado"]}
    colecao = bpy.data.collections.get(COLLECTION)
    if colecao is None:
        colecao = bpy.data.collections.new(COLLECTION)
        bpy.context.scene.collection.children.link(colecao)
    dentro = {o.name for o in colecao.objects}
    for o in objetos:
        existente = bpy.data.objects.get(o["name"])
        if existente is not None and o["name"] not in dentro:
            return {"ok": False, **relatorio,
                    "erros": [f"{o['name']} já existe fora da coleção "
                              "candidata — abortado sem tocar"]}
    criados = substituidos = 0
    for o in objetos:
        existente = bpy.data.objects.get(o["name"])
        if existente is not None:
            bpy.data.objects.remove(existente, do_unlink=True)
            substituidos += 1
        mesh = bpy.data.meshes.new(o["name"])
        mesh.from_pydata(o["verts"], [], [(0, 1, 2, 3)])
        mesh.update()
        obj = bpy.data.objects.new(o["name"], mesh)
        obj["boas_role"] = o["role"]
        obj["boas_approved"] = False
        obj["boas_source"] = "curb-authoring.json"
        obj["boas_source_id"] = o["source_id"]
        obj["boas_source_sha256"] = doc.get("source_sha256") or ""
        colecao.objects.link(obj)
        criados += 1
    relatorio.update({"criados": criados, "substituidos": substituidos,
                      "salvo": False,
                      "nota": "objetos candidatos criados sem salvar; "
                              "revisar e salvar como revisão filha"})
    return relatorio


def main(argv=None):
    argv = list(sys.argv[sys.argv.index("--") + 1:]
                if "--" in sys.argv else (argv or []))
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--json", default=os.path.join(
        "prototypes", "threejs-water-lab", "public", "data",
        "curb-authoring.json"))
    ap.add_argument("--apply-candidate", action="store_true",
                    help="cria os objetos candidatos (nunca salva)")
    args = ap.parse_args(argv)
    with open(args.json, encoding="utf-8") as f:
        doc = json.load(f)
    try:
        import bpy  # noqa: F401
    except ImportError:
        objetos, erros = plan(doc)
        print(json.dumps({"ok": not erros, "dry_run": True,
                          "fora_do_blender": True,
                          "objetos_planejados": len(objetos or []),
                          "erros": erros}, ensure_ascii=False))
        return 0 if not erros else 1
    relatorio = apply_in_blender(doc, apply_candidate=args.apply_candidate)
    print(json.dumps(relatorio, ensure_ascii=False))
    return 0 if relatorio.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
