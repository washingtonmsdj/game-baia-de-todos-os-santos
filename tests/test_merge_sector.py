import struct
import unittest

from tools.runtime.merge_sector import merge_sector_primitives
from tools.runtime.ground_slice import read_accessor

IDENTITY = [[float(r == c) for c in range(4)] for r in range(4)]


def build_doc(specs):
    """specs: lista de (nome, material, translacao, extras). Triângulo unitário."""
    doc = {"nodes": [], "meshes": [], "accessors": [], "bufferViews": [],
           "buffers": [{"byteLength": 0}],
           "materials": [{"name": "fachada"}, {"name": "telha"}]}
    binary = bytearray()
    matrices = {}
    for i, (name, material, translation, extras) in enumerate(specs):
        positions = [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0)]
        normals = [(0.0, 0.0, 1.0)] * 3
        attrs = {}
        for attr_name, values in (("POSITION", positions), ("NORMAL", normals)):
            payload = b"".join(struct.pack("<3f", *v) for v in values)
            binary.extend(b"\0" * (-len(binary) % 4))
            doc["bufferViews"].append({"buffer": 0, "byteOffset": len(binary),
                                       "byteLength": len(payload)})
            binary.extend(payload)
            doc["accessors"].append({
                "bufferView": len(doc["bufferViews"]) - 1,
                "componentType": 5126, "type": "VEC3", "count": 3,
                "min": [0, 0, 0], "max": [1, 1, 0]})
            attrs[attr_name] = len(doc["accessors"]) - 1
        payload = struct.pack("<3H", 0, 1, 2)
        binary.extend(b"\0" * (-len(binary) % 4))
        doc["bufferViews"].append({"buffer": 0, "byteOffset": len(binary),
                                   "byteLength": len(payload)})
        binary.extend(payload)
        doc["accessors"].append({
            "bufferView": len(doc["bufferViews"]) - 1,
            "componentType": 5123, "type": "SCALAR", "count": 3})
        doc["meshes"].append({"name": name, "primitives": [
            {"attributes": attrs, "indices": len(doc["accessors"]) - 1,
             "material": material}]})
        node = {"name": name, "mesh": i}
        if extras:
            node["extras"] = extras
        doc["nodes"].append(node)
        matrix = [row[:] for row in IDENTITY]
        matrix[0][3], matrix[1][3], matrix[2][3] = translation
        matrices[i] = matrix
    doc["buffers"][0]["byteLength"] = len(binary)
    return doc, bytes(binary), matrices


class MergeSectorTest(unittest.TestCase):
    def test_funde_por_material_assando_transform(self):
        specs = [(f"casa-{i}", 0, (float(i * 10), 0.0, 0.0), None)
                 for i in range(5)]
        specs.append(("telhado-0", 1, (0.0, 5.0, 0.0), None))
        specs.append(("telhado-1", 1, (10.0, 5.0, 0.0), None))
        doc, binary, matrices = build_doc(specs)
        binary, selected, info = merge_sector_primitives(
            doc, binary, list(range(7)), matrices, "city-cell--1--1", 3)
        self.assertEqual(info["instance_draw_calls_before"], 7)
        self.assertEqual(info["merged_primitives"], 7)
        self.assertEqual(info["merged_nodes"], 2)
        self.assertEqual(info["merged_triangles"], 7)
        self.assertEqual(len(selected), 2)
        # Posições assadas: casa-4 começa em x=40.
        merged = doc["nodes"][selected[0]]
        prim = doc["meshes"][merged["mesh"]]["primitives"][0]
        positions = read_accessor(doc, binary, prim["attributes"]["POSITION"])
        self.assertEqual(len(positions), 15)
        self.assertIn((40.0, 0.0, 0.0), positions)
        indices = [v[0] for v in read_accessor(doc, binary, prim["indices"])]
        self.assertEqual(max(indices), 14)
        self.assertEqual(merged["extras"]["boas_merged_primitives"], 5)

    def test_dentro_do_orcamento_nao_mexe(self):
        specs = [(f"casa-{i}", 0, (0.0, 0.0, 0.0), None) for i in range(3)]
        doc, binary, matrices = build_doc(specs)
        out_binary, selected, info = merge_sector_primitives(
            doc, binary, [0, 1, 2], matrices, "city-cell-0-0", 300)
        self.assertIsNone(info)
        self.assertEqual(selected, [0, 1, 2])
        self.assertEqual(out_binary, binary)

    def test_no_semantico_nao_funde(self):
        specs = [(f"casa-{i}", 0, (float(i), 0.0, 0.0), None)
                 for i in range(4)]
        specs.append(("cais | contenção", 0, (0.0, 0.0, 0.0), None))
        specs.append(("outro", 0, (0.0, 0.0, 0.0),
                      {"boas_runtime_role": "ground-core"}))
        doc, binary, matrices = build_doc(specs)
        binary, selected, info = merge_sector_primitives(
            doc, binary, list(range(6)), matrices, "city-cell--1--1", 3)
        self.assertEqual(info["merged_primitives"], 4)
        self.assertIn(4, selected)
        self.assertIn(5, selected)
        self.assertEqual(len(selected), 3)

    def test_grupo_unitario_mantem_no_sem_duplicar(self):
        specs = [(f"casa-{i}", 0, (float(i), 0.0, 0.0), None)
                 for i in range(4)]
        specs.append(("unico-telha", 1, (0.0, 0.0, 0.0), None))
        doc, binary, matrices = build_doc(specs)
        binary, selected, info = merge_sector_primitives(
            doc, binary, list(range(5)), matrices, "city-cell-0--1", 3)
        self.assertEqual(info["merged_primitives"], 4)
        self.assertIn(4, selected)
        self.assertEqual(len(selected), 2)

    def test_escala_e_rotacao_normais(self):
        specs = [(f"casa-{i}", 0, (0.0, 0.0, 0.0), None) for i in range(2)]
        doc, binary, matrices = build_doc(specs)
        # Nó 1: escala x2 em X e rotação 90° em Z (x->y).
        matrices[1] = [[0.0, -1.0, 0.0, 0.0],
                       [2.0, 0.0, 0.0, 0.0],
                       [0.0, 0.0, 1.0, 0.0],
                       [0.0, 0.0, 0.0, 1.0]]
        binary, selected, info = merge_sector_primitives(
            doc, binary, [0, 1], matrices, "city-cell-0-0", 1)
        prim = doc["meshes"][doc["nodes"][selected[0]]["mesh"]]["primitives"][0]
        positions = read_accessor(doc, binary, prim["attributes"]["POSITION"])
        # Vértice (1,0,0) do nó 1 vira (0,2,0).
        self.assertIn((0.0, 2.0, 0.0), positions)
        normals = read_accessor(doc, binary, prim["attributes"]["NORMAL"])
        for normal in normals:
            self.assertAlmostEqual(
                sum(v * v for v in normal) ** 0.5, 1.0, places=5)


if __name__ == "__main__":
    unittest.main()
