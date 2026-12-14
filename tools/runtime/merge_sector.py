"""Funde primitivas de uma célula visual por material, sem Blender.

As células ``city-cell--1--1`` (1.278 draw calls) e ``city-cell-0--1``
(336) estouravam o orçamento de 300 calls com poucos triângulos: são
centenas de meshes pequenos (fachadas/detalhe) cada um com sua
primitiva. Aqui primitivas da mesma célula com mesmo material, mesmos
atributos (nome+tipo+normalizado) e modo TRIANGLES viram uma primitiva
só, com o transform mundo de cada nó assado nos vértices (POSITION pela
matriz mundo, NORMAL pela matriz normal, TANGENT pelo 3x3 com sinal do
determinante). Geometria final é a mesma: mesmos triângulos, mesma
ordem, sem vértice novo nem removido — só repartida em menos draws.

Contrato engine-neutro e conservador:
- Só funde quando a célula passa do orçamento de draw calls; célula
  dentro do teto sai byte a byte como antes (identidade dos nós).
- Nó com nome/extras semânticos (fundo/cais/água/lâmpada/papel
  declarado) NÃO funde: quem seleciona por nome (ex.: caústicas no
  fundo) continua enxergando o nó original.
- Primitiva com morph, extensão, JOINTS/WEIGHTS ou modo != TRIANGLES
  não funde. POSITION/NORMAL/TANGENT precisam ser float.
- O nó fundido declara ``extras.boas_merged_primitives`` e o manifesto
  segue listando ``source_nodes``/``source_node_names`` originais.
"""
import copy
import math
import struct
import unicodedata

from tools.runtime.ground_slice import read_accessor


def _append_accessor_ba(doc, binary, template, payload, count, min_max=None):
    """Como ground_slice._append_accessor, mas muta um bytearray único.

    O BIN da cidade tem ~37 MB; copiar o buffer a cada grupo fundido
    (dezenas) dominava o tempo do package. Aqui o buffer cresce no
    lugar e só vira bytes no retorno.
    """
    binary.extend(b"\0" * (-len(binary) % 4))
    view_index = len(doc["bufferViews"])
    doc["bufferViews"].append({"buffer": 0, "byteOffset": len(binary),
                               "byteLength": len(payload)})
    binary.extend(payload)
    accessor = {k: copy.deepcopy(v) for k, v in template.items()
                if k not in ("bufferView", "byteOffset", "sparse", "min", "max")}
    accessor.update({"bufferView": view_index, "count": count})
    if min_max is not None:
        accessor["min"], accessor["max"] = min_max
    doc["accessors"].append(accessor)
    if doc.get("buffers"):
        doc["buffers"][0]["byteLength"] = len(binary)
    return len(doc["accessors"]) - 1

# Tokens de nome/extras que carregam semântica para outros sistemas
# (caústicas de fundo, espuma, semáforo, papéis core): não fundir.
_SEMANTIC_TOKENS = (
    "terreno", "cais", "pier", "areia", "fundo", "contencao", "guias",
    "water", "foam", "halo", "lamp", "semaforo", "signal", "collision",
    "gameplay", "spawn", "crossing", "travessia", "steps", "escada",
)
_SEMANTIC_EXTRA_KEYS = (
    "game_role", "boas_runtime_role", "ordax_semantic_roles",
    "boas_water_role", "boas_source", "ordax_semantic_layer",
    "boas_visual_only", "boas_ground_cell",
    # Identidade que sistemas futuros endereçam por nó: cabine/peças do
    # elevador, POI e way OSM não perdem o nó na fusão.
    "elevator_id", "elevator_role", "boas_location_id",
    "osm_way_id", "osm_name",
)


def _norm(text):
    text = unicodedata.normalize("NFKD", str(text or ""))
    return "".join(c for c in text if not unicodedata.combining(c)).lower()


def _is_semantic(node):
    extras = node.get("extras") or {}
    if any(key in extras for key in _SEMANTIC_EXTRA_KEYS):
        return True
    name = _norm(node.get("name"))
    return any(token in name for token in _SEMANTIC_TOKENS)


def _attr_signature(doc, primitive):
    signature = []
    for name in sorted(primitive["attributes"]):
        acc = doc["accessors"][primitive["attributes"][name]]
        signature.append((name, acc["componentType"], acc["type"],
                          bool(acc.get("normalized", False))))
    return tuple(signature)


def _mergeable(doc, node, primitive):
    if primitive.get("mode", 4) != 4 or primitive.get("targets"):
        return False
    if primitive.get("extensions") or node.get("extensions"):
        return False
    if primitive.get("extras"):
        return False
    attrs = primitive["attributes"]
    if "POSITION" not in attrs:
        return False
    if any(name.startswith(("JOINTS", "WEIGHTS")) for name in attrs):
        return False
    for name in ("POSITION", "NORMAL", "TANGENT"):
        if name in attrs:
            acc = doc["accessors"][attrs[name]]
            if acc["componentType"] != 5126:  # float: assar transform
                return False
    return True


def _normal_matrix(m):
    """Inversa-transposta do 3x3 (sem normalizar); None se singular."""
    a, b, c = m[0][0], m[0][1], m[0][2]
    d, e, f = m[1][0], m[1][1], m[1][2]
    g, h, i = m[2][0], m[2][1], m[2][2]
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    if abs(det) < 1e-12:
        return None, 0.0
    # cofatores = det * inversa-transposta
    cof = [[e * i - f * h, f * g - d * i, d * h - e * g],
           [c * h - b * i, a * i - c * g, b * g - a * h],
           [b * f - c * e, c * d - a * f, a * e - b * d]]
    return [[cof[r][k] / det for k in range(3)] for r in range(3)], det


_IDENTITY = [[float(r == c) for c in range(4)] for r in range(4)]


def _transform_values(name, values, matrix, normal_matrix, det_sign):
    if matrix == _IDENTITY:
        return values
    if name == "POSITION":
        return [tuple(matrix[r][0] * v[0] + matrix[r][1] * v[1]
                      + matrix[r][2] * v[2] + matrix[r][3]
                      for r in range(3)) for v in values]
    if name == "NORMAL":
        out = []
        for v in values:
            n = [sum(normal_matrix[r][k] * v[k] for k in range(3))
                 for r in range(3)]
            length = math.sqrt(sum(x * x for x in n)) or 1.0
            out.append(tuple(x / length for x in n))
        return out
    if name == "TANGENT":
        out = []
        for v in values:
            t = [sum(matrix[r][k] * v[k] for k in range(3)) for r in range(3)]
            length = math.sqrt(sum(x * x for x in t)) or 1.0
            w = v[3] * det_sign if len(v) > 3 else det_sign
            out.append(tuple(x / length for x in t) + (w,))
        return out
    return values


def merge_sector_primitives(doc, binary, indices, matrices, sector_name,
                            draw_call_budget):
    """Funde primitivas dos nós ``indices`` se passarem do orçamento.

    ``matrices``: matriz mundo 4x4 (linhas) por índice de nó.
    Devolve ``(binary, selected, info)``: ``selected`` são os índices a
    empacotar (nós fundidos sintéticos + nós não fundidos), ``info``
    resume a fusão para o manifesto (ou ``None`` se nada fundiu).
    Os nós originais fundidos saem do setor; a geometria assada é a
    mesma em mundo.
    """
    # Draw calls reais no runtime: uma por primitiva por instância.
    instance_calls = sum(len(doc["meshes"][doc["nodes"][i]["mesh"]]["primitives"])
                         for i in indices)
    if instance_calls <= draw_call_budget:
        return binary, list(indices), None

    groups = {}
    kept = []
    for index in indices:
        node = doc["nodes"][index]
        if _is_semantic(node):
            kept.append(index)
            continue
        mesh = doc["meshes"][node["mesh"]]
        # Nó só entra na fusão se TODAS as primitivas forem fundíveis;
        # senão o nó inteiro fica (identidade preservada).
        if not all(_mergeable(doc, node, p) for p in mesh["primitives"]):
            kept.append(index)
            continue
        if _normal_matrix(matrices[index])[0] is None:
            kept.append(index)
            continue
        for primitive in mesh["primitives"]:
            key = (primitive.get("material"),
                   _attr_signature(doc, primitive))
            groups.setdefault(key, []).append((index, primitive))

    # Nó só funde inteiro: se alguma primitiva dele cai num grupo
    # unitário (sem ganho), o nó fica original e sai dos outros
    # grupos — senão a primitiva fundida duplicaria no nó mantido.
    # Itera até estabilizar (remover pode unitarizar outro grupo).
    while True:
        partial = set()
        for members in groups.values():
            if len(members) == 1:
                partial.add(members[0][0])
        if not partial:
            break
        kept.extend(sorted(partial))
        groups = {key: [m for m in members if m[0] not in partial]
                  for key, members in groups.items()}
        groups = {key: members for key, members in groups.items() if members}
        # Nó removido pode ter deixado grupo com 1 membro de outro nó
        # que também tem outras primitivas: próxima volta resolve.
        if all(len(members) > 1 for members in groups.values()):
            break

    binary_ba = bytearray(binary)
    merged_nodes = []
    merged_primitives = 0
    merged_triangles = 0
    for (material, signature), members in sorted(
            groups.items(), key=lambda item: str(item[0])):
        if len(members) == 1:
            # Sem ganho: mantém o nó original (pode repetir se o nó
            # tinha outras primitivas fundidas — deduplica no fim).
            kept.append(members[0][0])
            continue
        attr_names = [name for name, *_ in signature]
        columns = {name: [] for name in attr_names}
        flat_indices = []
        vertex_offset = 0
        for index, primitive in members:
            matrix = matrices[index]
            normal_matrix, det = _normal_matrix(matrix)
            det_sign = 1.0 if det >= 0 else -1.0
            decoded = {}
            for name in attr_names:
                values = read_accessor(
                    doc, binary, primitive["attributes"][name])
                decoded[name] = _transform_values(
                    name, values, matrix, normal_matrix, det_sign)
            count = len(decoded["POSITION"])
            for name in attr_names:
                columns[name].extend(decoded[name])
            if "indices" in primitive:
                order = [v[0] for v in read_accessor(
                    doc, binary, primitive["indices"])]
            else:
                order = list(range(count))
            if det < 0:
                # Transform espelhado: sem o nó, o winding precisa
                # inverter para a face continuar virada para fora.
                order = [v for t in range(0, len(order) - 2, 3)
                         for v in (order[t], order[t + 2], order[t + 1])]
            flat_indices.extend(vertex_offset + v for v in order)
            vertex_offset += count
            merged_triangles += len(order) // 3
        attributes = {}
        for name in attr_names:
            template_index = members[0][1]["attributes"][name]
            template = doc["accessors"][template_index]
            fmt = {5120: "b", 5121: "B", 5122: "h", 5123: "H",
                   5125: "I", 5126: "f"}[template["componentType"]]
            width = len(columns[name][0]) if columns[name] else 0
            payload = struct.pack(
                "<%d%s" % (len(columns[name]) * width, fmt),
                *[component for value in columns[name]
                  for component in value]) if columns[name] else b""
            min_max = None
            if name == "POSITION" and columns[name]:
                min_max = ([min(v[d] for v in columns[name]) for d in range(3)],
                           [max(v[d] for v in columns[name]) for d in range(3)])
            new_index = _append_accessor_ba(
                doc, binary_ba, template, payload, len(columns[name]), min_max)
            attributes[name] = new_index
        if vertex_offset <= 65535:
            payload = struct.pack("<%dH" % len(flat_indices), *flat_indices)
            template = {"componentType": 5123, "type": "SCALAR"}
        else:
            payload = struct.pack("<%dI" % len(flat_indices), *flat_indices)
            template = {"componentType": 5125, "type": "SCALAR"}
        indices_index = _append_accessor_ba(
            doc, binary_ba, template, payload, len(flat_indices))
        merged_primitive = {"attributes": attributes,
                            "indices": indices_index}
        if material is not None:
            merged_primitive["material"] = material
        material_name = None
        if material is not None and material < len(doc.get("materials", [])):
            material_name = doc["materials"][material].get("name")
        doc["meshes"].append({
            "name": f"merged [{sector_name}] {material_name or material} "
                    f"x{len(members)}",
            "primitives": [merged_primitive]})
        doc["nodes"].append({
            "name": f"merged [{sector_name}] {material_name or material} "
                    f"x{len(members)}",
            "mesh": len(doc["meshes"]) - 1,
            "extras": {"boas_merged_primitives": len(members),
                       "boas_merged_material": material_name}})
        merged_nodes.append(len(doc["nodes"]) - 1)
        merged_primitives += len(members)

    if not merged_nodes:
        return binary, list(indices), None
    binary = bytes(binary_ba)
    selected = merged_nodes + sorted(set(kept))
    info = {"instance_draw_calls_before": instance_calls,
            "merged_primitives": merged_primitives,
            "merged_nodes": len(merged_nodes),
            "merged_triangles": merged_triangles,
            "kept_nodes": len(set(kept))}
    return binary, selected, info
