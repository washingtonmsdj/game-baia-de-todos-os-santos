"""Fatia nós grandes de chão por célula de streaming, sem Blender.

O ``ground-core`` residente estourava o orçamento (29,6 MB / 1,13M tri)
porque terreno/cais/guias inteiros caíam num setor só. Aqui cada
triângulo vai inteiro para a célula do seu centróide (XZ mundo): sem
clipping, sem vértice novo, sem trinca — a união das fatias é a
geometria original exata, só repartida. Triângulo que cruza a borda
fica inteiro numa célula e o ``bounds`` da fatia declara isso.

Contrato engine-neutro: fatias viram setores ``ground-cell-X-Z`` com
papel ``ground-cell`` (streamáveis como célula visual, orçamento de
célula); a colisão/suporte continua em ``surfaces.json`` integral, o
chão visual fatiado não é a fonte de colisão. Água segue residente
(``water-core``, dentro do orçamento); visual grande sem papel segue
falhando fechado em ``core_nodes.classify_big_node``.
"""
import copy
import math
import struct

try:
    from tools.runtime.ground_decimate import decimate_primitive, validar_cell_m
except ImportError:  # import direto do módulo, sem pacote
    from ground_decimate import decimate_primitive, validar_cell_m

GROUND_CELL = "ground-cell"
GROUND_CELL_PREFIX = "ground-cell-"

_COMPONENT = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2),
              5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
_TYPE_COUNT = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4,
               "MAT2": 4, "MAT3": 9, "MAT4": 16}


def _accessor_layout(doc, accessor):
    if "sparse" in accessor:
        raise ValueError("Accessor sparse não suportado no fatiamento de chão")
    fmt, size = _COMPONENT[accessor["componentType"]]
    count = _TYPE_COUNT[accessor["type"]]
    view = doc["bufferViews"][accessor["bufferView"]] if "bufferView" in accessor else None
    stride = (view or {}).get("byteStride") or size * count
    offset = (view or {}).get("byteOffset", 0) + accessor.get("byteOffset", 0)
    return fmt, size, count, stride, offset


def read_accessor(doc, binary, index):
    """Valores decodificados de um accessor (tuplas por elemento)."""
    accessor = doc["accessors"][index]
    fmt, size, count, stride, offset = _accessor_layout(doc, accessor)
    element = size * count
    if stride == element:
        chunk = binary[offset:offset + element * accessor["count"]]
        return list(struct.iter_unpack("<" + fmt * count, chunk))
    return [struct.unpack_from("<" + fmt * count, binary, offset + i * stride)
            for i in range(accessor["count"])]


def _vertex_bytes(doc, binary, index, vertex):
    accessor = doc["accessors"][index]
    fmt, size, count, stride, offset = _accessor_layout(doc, accessor)
    start = offset + vertex * stride
    return binary[start:start + size * count]


def _append_accessor(doc, binary, template, payload, count, min_max=None):
    """Acrescenta bufferView+accessor ao fim do BIN; devolve (índice, binary).

    ``binary`` é um bytearray mutável do chamador: o BIN da cidade tem
    ~37 MB e copiar o buffer a cada append (dezenas de fatias) dominava
    o tempo do package sob carga.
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
    return len(doc["accessors"]) - 1, binary


def slice_ground_node(doc, binary, node_index, world_matrix, cell_m,
                      decimate_m=0.0, stats_out=None):
    """Expande um nó de chão em nós sintéticos por célula.

    ``world_matrix`` é a matriz mundo 4x4 do nó (linhas). Os nós novos
    copiam transform/extras do original (vértices locais intactos) e
    ganham ``extras.boas_ground_cell``/``boas_source_node``. O nó
    original sai da cena (quem chama troca nos filhos/raízes).
    Devolve ``(binary, [índices dos nós novos], {célula: triângulos})``.

    ``decimate_m > 0`` decima a geometria VISUAL por cluster de
    vértices antes de fatiar (ver ``ground_decimate``): cluster global
    na primitiva, sem trinca entre fatias; colisão segue em
    ``surfaces.json``. ``stats_out`` (dict opcional) recebe a lista
    ``primitives`` com tris/vértices antes-depois e erro medido.
    """
    # Antes de tocar no doc: NaN desligava a decimação em silêncio
    # (``nan > 0`` é falso) e célula absurda colapsava o chão visual.
    decimate_m = validar_cell_m(decimate_m)
    node = doc["nodes"][node_index]
    mesh = doc["meshes"][node["mesh"]]
    binary = bytearray(binary)
    # célula -> lista de (primitiva, [triângulos como tuplas de vértices])
    cells = {}
    positions_by_primitive = {}
    decimated = {}
    for prim_index, primitive in enumerate(mesh["primitives"]):
        if primitive.get("mode", 4) != 4:
            raise ValueError(
                f"Nó de chão #{node_index} {node.get('name')!r}: primitiva "
                f"{prim_index} mode={primitive.get('mode')} não é triângulo; "
                "fatiamento por célula exige TRIANGLES")
        if primitive.get("targets"):
            raise ValueError(
                f"Nó de chão #{node_index} {node.get('name')!r}: morph targets "
                "não suportados no fatiamento de chão")
        positions = read_accessor(doc, binary, primitive["attributes"]["POSITION"])
        positions_by_primitive[prim_index] = positions
        if "indices" in primitive:
            order = [v[0] for v in read_accessor(doc, binary, primitive["indices"])]
        else:
            order = list(range(len(positions)))
        if len(order) % 3:
            raise ValueError(
                f"Nó de chão #{node_index} {node.get('name')!r}: índices não "
                f"formam triângulos completos")
        if decimate_m > 0:
            attributes = {}
            for name, accessor_index in primitive["attributes"].items():
                if name == "POSITION":
                    continue
                if doc["accessors"][accessor_index]["componentType"] != 5126:
                    raise ValueError(
                        f"Nó de chão #{node_index} {node.get('name')!r}: "
                        f"atributo {name} não-float; decimação visual "
                        f"falha fechado em vez de inventar conversão")
                attributes[name] = read_accessor(doc, binary, accessor_index)
            positions, attributes, order, stats = decimate_primitive(
                positions, attributes, order, decimate_m, world_matrix)
            positions_by_primitive[prim_index] = positions
            decimated[prim_index] = (attributes, stats)
            if stats_out is not None:
                stats_out.setdefault("primitives", []).append(
                    {"node": node_index, "primitive": prim_index, **stats})
        for t in range(0, len(order), 3):
            tri = tuple(order[t:t + 3])
            cx = cz = 0.0
            for vertex in tri:
                x, y, z = positions[vertex][:3]
                cx += (world_matrix[0][0] * x + world_matrix[0][1] * y
                       + world_matrix[0][2] * z + world_matrix[0][3]) / 3
                cz += (world_matrix[2][0] * x + world_matrix[2][1] * y
                       + world_matrix[2][2] * z + world_matrix[2][3]) / 3
            cell = (math.floor(cx / cell_m), math.floor(cz / cell_m))
            cells.setdefault(cell, {}).setdefault(prim_index, []).append(tri)

    new_nodes = []
    triangles = {}
    for (cell_x, cell_z), by_primitive in sorted(cells.items()):
        primitives = []
        total = 0
        for prim_index, tris in sorted(by_primitive.items()):
            primitive = mesh["primitives"][prim_index]
            used = []
            remap = {}
            for tri in tris:
                for vertex in tri:
                    if vertex not in remap:
                        remap[vertex] = len(used)
                        used.append(vertex)
            attributes = {}
            for name, accessor_index in primitive["attributes"].items():
                template = doc["accessors"][accessor_index]
                if prim_index in decimated:
                    # Vértice decimado é novo (centróide): payload float
                    # dos valores decimados, não bytes do accessor fonte.
                    template = {**template, "componentType": 5126}
                    if name == "POSITION":
                        values = positions_by_primitive[prim_index]
                    else:
                        values = decimated[prim_index][0][name]
                    payload = struct.pack(
                        "<%df" % (len(used) * len(values[0])),
                        *[c for v in used for c in values[v]])
                else:
                    payload = b"".join(
                        _vertex_bytes(doc, binary, accessor_index, v)
                        for v in used)
                min_max = None
                if name == "POSITION":
                    points = positions_by_primitive[prim_index]
                    chosen = [points[v][:3] for v in used]
                    min_max = ([min(p[d] for p in chosen) for d in range(3)],
                               [max(p[d] for p in chosen) for d in range(3)])
                new_index, binary = _append_accessor(
                    doc, binary, template, payload, len(used), min_max)
                attributes[name] = new_index
            flat = [remap[v] for tri in tris for v in tri]
            if len(used) <= 65535:
                payload = struct.pack("<%dH" % len(flat), *flat)
                template = {"componentType": 5123, "type": "SCALAR"}
            else:
                payload = struct.pack("<%dI" % len(flat), *flat)
                template = {"componentType": 5125, "type": "SCALAR"}
            indices_index, binary = _append_accessor(
                doc, binary, template, payload, len(flat))
            new_primitive = {"attributes": attributes, "indices": indices_index}
            for key in ("material", "mode", "extras"):
                if key in primitive:
                    new_primitive[key] = copy.deepcopy(primitive[key])
            primitives.append(new_primitive)
            total += len(tris)
        doc["meshes"].append({"name": f"{mesh.get('name') or node.get('name')} "
                                      f"[{GROUND_CELL_PREFIX}{cell_x}-{cell_z}]",
                              "primitives": primitives})
        sliced = copy.deepcopy(node)
        sliced["mesh"] = len(doc["meshes"]) - 1
        sliced.pop("children", None)
        sliced["name"] = (f"{node.get('name')} "
                          f"[{GROUND_CELL_PREFIX}{cell_x}-{cell_z}]")
        extras = dict(sliced.get("extras") or {})
        extras["boas_ground_cell"] = f"{cell_x},{cell_z}"
        extras["boas_source_node"] = node_index
        if decimated:
            extras["boas_ground_decimate_m"] = decimate_m
            extras["boas_ground_decimate_max_error_m"] = max(
                stats["max_error_m"] for _, stats in decimated.values())
        sliced["extras"] = extras
        doc["nodes"].append(sliced)
        new_nodes.append(len(doc["nodes"]) - 1)
        triangles[f"{cell_x},{cell_z}"] = total
    return bytes(binary), new_nodes, triangles


def ground_cell_sector(extras):
    """Nome do setor de uma fatia de chão, ou None."""
    value = (extras or {}).get("boas_ground_cell")
    if not value:
        return None
    cell_x, cell_z = value.split(",")
    return f"{GROUND_CELL_PREFIX}{cell_x}-{cell_z}"
