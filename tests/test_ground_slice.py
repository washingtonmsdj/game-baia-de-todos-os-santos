import struct
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime.ground_slice import ground_cell_sector, read_accessor, slice_ground_node

IDENTITY = [[float(r == c) for c in range(4)] for r in range(4)]


def make_doc():
    # Grade 3x3 vértices espaçados 200 m: 8 triângulos sobre 4 células de 256 m.
    positions, normals, uvs = [], [], []
    for iz in range(3):
        for ix in range(3):
            positions.append((ix * 200.0, float(ix + iz), iz * 200.0))
            normals.append((0.0, 1.0, 0.0))
            uvs.append((ix / 2, iz / 2))
    indices = []
    for iz in range(2):
        for ix in range(2):
            a = iz * 3 + ix
            indices += [a, a + 3, a + 1, a + 1, a + 3, a + 4]
    binary = bytearray()
    views, accessors = [], []

    def add(payload, component, kind, count, min_max=None):
        binary.extend(b"\0" * (-len(binary) % 4))
        views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(payload)})
        binary.extend(payload)
        accessor = {"bufferView": len(views) - 1, "componentType": component,
                    "type": kind, "count": count}
        if min_max:
            accessor["min"], accessor["max"] = min_max
        accessors.append(accessor)
        return len(accessors) - 1

    pos = add(struct.pack("<%df" % (len(positions) * 3),
                          *[c for p in positions for c in p]), 5126, "VEC3",
              len(positions), ([0, 0, 0], [400, 4, 400]))
    nor = add(struct.pack("<%df" % (len(normals) * 3),
                          *[c for n in normals for c in n]), 5126, "VEC3", len(normals))
    uv = add(struct.pack("<%df" % (len(uvs) * 2),
                         *[c for u in uvs for c in u]), 5126, "VEC2", len(uvs))
    idx = add(struct.pack("<%dH" % len(indices), *indices), 5123, "SCALAR", len(indices))
    doc = {"asset": {"version": "2.0"}, "scene": 0,
           "scenes": [{"nodes": [0]}],
           "nodes": [{"name": "TERRENO | teste", "mesh": 0,
                      "extras": {"game_role": "gameplay_terrain"}}],
           "meshes": [{"name": "terreno", "primitives": [
               {"attributes": {"POSITION": pos, "NORMAL": nor, "TEXCOORD_0": uv},
                "indices": idx, "material": 0}]}],
           "materials": [{}], "accessors": accessors, "bufferViews": views,
           "buffers": [{"byteLength": len(binary)}]}
    return doc, bytes(binary), positions, indices


class GroundSliceTest(unittest.TestCase):
    def test_fatia_preserva_triangulos_e_atributos(self):
        doc, binary, positions, indices = make_doc()
        binary, nodes, triangles = slice_ground_node(doc, binary, 0, IDENTITY, 256)
        self.assertEqual(sum(triangles.values()), 8)
        self.assertGreaterEqual(len(nodes), 3)
        seen = []
        for node_index in nodes:
            node = doc["nodes"][node_index]
            self.assertTrue(ground_cell_sector(node["extras"]).startswith("ground-cell-"))
            self.assertEqual(node["extras"]["boas_source_node"], 0)
            primitive = doc["meshes"][node["mesh"]]["primitives"][0]
            self.assertEqual(primitive["material"], 0)
            sliced_pos = read_accessor(doc, binary, primitive["attributes"]["POSITION"])
            sliced_uv = read_accessor(doc, binary, primitive["attributes"]["TEXCOORD_0"])
            self.assertEqual(len(sliced_pos), len(sliced_uv))
            accessor = doc["accessors"][primitive["attributes"]["POSITION"]]
            self.assertEqual(accessor["min"], [min(p[d] for p in sliced_pos) for d in range(3)])
            order = [v[0] for v in read_accessor(doc, binary, primitive["indices"])]
            for t in range(0, len(order), 3):
                seen.append(tuple(sorted(sliced_pos[order[t + k]] for k in range(3))))
        original = [tuple(sorted(positions[indices[t + k]] for k in range(3)))
                    for t in range(0, len(indices), 3)]
        self.assertEqual(sorted(seen), sorted(original))

    def test_centroide_define_celula_com_transform(self):
        doc, binary, _, _ = make_doc()
        moved = [row[:] for row in IDENTITY]
        moved[0][3] = -300.0  # mundo deslocado: células negativas
        _, nodes, triangles = slice_ground_node(doc, binary, 0, moved, 256)
        self.assertTrue(any(k.startswith("-") for k in triangles))
        sectors = {ground_cell_sector(doc["nodes"][i]["extras"]) for i in nodes}
        self.assertTrue(any(s.startswith("ground-cell--") for s in sectors))

    def test_primitiva_nao_triangulo_falha_fechado(self):
        doc, binary, _, _ = make_doc()
        doc["meshes"][0]["primitives"][0]["mode"] = 1
        with self.assertRaisesRegex(ValueError, "não é triângulo"):
            slice_ground_node(doc, binary, 0, IDENTITY, 256)


if __name__ == "__main__":
    unittest.main()
