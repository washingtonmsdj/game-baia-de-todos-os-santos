import math
import struct
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.runtime.ground_decimate import decimate_primitive
from tools.runtime.ground_slice import read_accessor, slice_ground_node

IDENTITY = [[float(r == c) for c in range(4)] for r in range(4)]


def grid(spacing=0.25, n=9):
    positions, normals, uvs = [], [], []
    for iz in range(n):
        for ix in range(n):
            positions.append((ix * spacing, 0.01 * ix, iz * spacing))
            normals.append((0.0, 1.0, 0.0))
            uvs.append((ix / (n - 1), iz / (n - 1)))
    order = []
    for iz in range(n - 1):
        for ix in range(n - 1):
            a = iz * n + ix
            order += [a, a + n, a + 1, a + 1, a + n, a + n + 1]
    return positions, {"NORMAL": normals, "TEXCOORD_0": uvs}, order


class DecimatePrimitiveTest(unittest.TestCase):
    def test_cluster_reduz_e_mede_erro(self):
        positions, attributes, order = grid()
        pos, attrs, new_order, stats = decimate_primitive(
            positions, attributes, order, 0.5, IDENTITY)
        self.assertLess(stats["triangles_after"], stats["triangles_before"])
        self.assertLess(stats["vertices_after"], stats["vertices_before"])
        self.assertEqual(len(pos), stats["vertices_after"])
        self.assertEqual(len(attrs["NORMAL"]), len(pos))
        # Erro de vértice limitado pela meia-diagonal da célula de 0,5 m.
        self.assertGreater(stats["max_error_m"], 0)
        self.assertLessEqual(stats["max_error_m"], math.sqrt(3) * 0.25 + 1e-6)
        self.assertLessEqual(stats["mean_error_m"], stats["max_error_m"])
        # Sem triângulo degenerado nem duplicado.
        tris = [tuple(new_order[t:t + 3]) for t in range(0, len(new_order), 3)]
        self.assertTrue(all(len(set(t)) == 3 for t in tris))
        self.assertEqual(len({frozenset(t) for t in tris}), len(tris))
        # Normal renormalizada.
        for normal in attrs["NORMAL"]:
            self.assertAlmostEqual(math.sqrt(sum(c * c for c in normal)), 1.0, places=6)

    def test_desligado_preserva_entrada(self):
        positions, attributes, order = grid()
        pos, attrs, new_order, stats = decimate_primitive(
            positions, attributes, order, 0.0, IDENTITY)
        self.assertIs(pos, positions)
        self.assertIs(new_order, order)
        self.assertEqual(stats["max_error_m"], 0.0)
        self.assertEqual(stats["triangles_after"], stats["triangles_before"])

    def test_celula_fora_do_dominio_falha_fechado(self):
        # Regressão: inf/1e308 passavam no gate ``< 0`` do package_world
        # e colapsavam o chão visual inteiro num vértice (0 triângulos,
        # pacote "válido" sem chão); NaN desligava em silêncio.
        positions, attributes, order = grid()
        for cell in (math.nan, math.inf, -math.inf, -1, 1e308, 10.5,
                     True, "0.5", None):
            with self.assertRaises(ValueError, msg=repr(cell)):
                decimate_primitive(positions, attributes, order, cell, IDENTITY)
        # Teto exato segue válido.
        _, _, _, stats = decimate_primitive(
            positions, attributes, order, 10, IDENTITY)
        self.assertEqual(stats["cell_m"], 10.0)

    def test_dado_fora_do_dominio_falha_fechado(self):
        positions, attributes, order = grid()
        for bad_pos in ([(math.inf, 0, 0)] + positions[1:],
                        [(math.nan, 0, 0)] + positions[1:],
                        [(1e308, 0, 0)] + positions[1:]):
            with self.assertRaises(ValueError):
                decimate_primitive(bad_pos, attributes, order, 0.5, IDENTITY)
        # Índice negativo envolvia para o último vértice em silêncio.
        for bad_order in ([0, 1, -1], [0, 1, True], [0, 1, len(positions)],
                          [0, 1]):
            with self.assertRaises(ValueError, msg=repr(bad_order)):
                decimate_primitive(positions, attributes, bad_order, 0.5,
                                   IDENTITY)
        with self.assertRaises(ValueError):
            decimate_primitive(positions, {"NORMAL": attributes["NORMAL"][:-1]},
                               order, 0.5, IDENTITY)
        bad_attrs = {"NORMAL": [(math.nan, 1.0, 0.0)] + attributes["NORMAL"][1:]}
        with self.assertRaises(ValueError):
            decimate_primitive(positions, bad_attrs, order, 0.5, IDENTITY)

    def test_erro_em_mundo_com_transform(self):
        positions, attributes, order = grid()
        scaled = [row[:] for row in IDENTITY]
        scaled[0][0] = scaled[1][1] = scaled[2][2] = 2.0
        _, _, _, stats = decimate_primitive(
            positions, attributes, order, 0.5, scaled)
        # Cluster é em metros de mundo: erro continua sob a meia-diagonal.
        self.assertLessEqual(stats["max_error_m"], math.sqrt(3) * 0.25 + 1e-6)


def make_doc():
    positions, attributes, order = grid(spacing=0.25, n=17)  # 4x4 m
    binary = bytearray()
    views, accessors = [], []

    def add(payload, component, kind, count, min_max=None):
        binary.extend(b"\0" * (-len(binary) % 4))
        views.append({"buffer": 0, "byteOffset": len(binary),
                      "byteLength": len(payload)})
        binary.extend(payload)
        accessor = {"bufferView": len(views) - 1, "componentType": component,
                    "type": kind, "count": count}
        if min_max:
            accessor["min"], accessor["max"] = min_max
        accessors.append(accessor)
        return len(accessors) - 1

    pos = add(struct.pack("<%df" % (len(positions) * 3),
                          *[c for p in positions for c in p]), 5126, "VEC3",
              len(positions), ([0, 0, 0], [4, 1, 4]))
    nor = add(struct.pack("<%df" % (len(attributes["NORMAL"]) * 3),
                          *[c for v in attributes["NORMAL"] for c in v]),
              5126, "VEC3", len(attributes["NORMAL"]))
    uv = add(struct.pack("<%df" % (len(attributes["TEXCOORD_0"]) * 2),
                         *[c for v in attributes["TEXCOORD_0"] for c in v]),
             5126, "VEC2", len(attributes["TEXCOORD_0"]))
    idx = add(struct.pack("<%dH" % len(order), *order), 5123, "SCALAR",
              len(order))
    doc = {"asset": {"version": "2.0"}, "scene": 0,
           "scenes": [{"nodes": [0]}],
           "nodes": [{"name": "TERRENO | teste", "mesh": 0,
                      "extras": {"game_role": "gameplay_terrain"}}],
           "meshes": [{"name": "terreno", "primitives": [
               {"attributes": {"POSITION": pos, "NORMAL": nor,
                               "TEXCOORD_0": uv},
                "indices": idx, "material": 0}]}],
           "materials": [{}], "accessors": accessors, "bufferViews": views,
           "buffers": [{"byteLength": len(binary)}]}
    return doc, bytes(binary)


class SliceDecimatedTest(unittest.TestCase):
    def test_fatia_decimada_declara_extras_e_stats(self):
        doc, binary = make_doc()
        stats_out = {}
        binary, nodes, triangles = slice_ground_node(
            doc, binary, 0, IDENTITY, 256, decimate_m=0.5,
            stats_out=stats_out)
        self.assertEqual(len(stats_out["primitives"]), 1)
        stats = stats_out["primitives"][0]
        self.assertLess(stats["triangles_after"], stats["triangles_before"])
        self.assertEqual(sum(triangles.values()), stats["triangles_after"])
        for node_index in nodes:
            extras = doc["nodes"][node_index]["extras"]
            self.assertEqual(extras["boas_ground_decimate_m"], 0.5)
            self.assertEqual(extras["boas_ground_decimate_max_error_m"],
                             stats["max_error_m"])
            primitive = doc["meshes"][doc["nodes"][node_index]["mesh"]]["primitives"][0]
            sliced_pos = read_accessor(doc, binary,
                                       primitive["attributes"]["POSITION"])
            sliced_uv = read_accessor(doc, binary,
                                      primitive["attributes"]["TEXCOORD_0"])
            self.assertEqual(len(sliced_pos), len(sliced_uv))
            accessor = doc["accessors"][primitive["attributes"]["POSITION"]]
            self.assertEqual(accessor["min"],
                             [min(p[d] for p in sliced_pos) for d in range(3)])

    def test_decimate_fora_do_dominio_reprova_antes_do_doc(self):
        doc, binary = make_doc()
        for cell in (math.nan, math.inf, 1e308, -1):
            with self.assertRaises(ValueError, msg=repr(cell)):
                slice_ground_node(doc, binary, 0, IDENTITY, 256,
                                  decimate_m=cell)

    def test_cli_package_world_reprova_celula_absurda(self):
        from tools.runtime.package_world import main as package_main
        for valor in ("nan", "inf", "1e308", "-1", "10.5"):
            with self.assertRaises(SystemExit, msg=valor) as ctx:
                package_main(["--ground-decimate-m", valor])
            self.assertEqual(ctx.exception.code, 2, valor)

    def test_sem_decimacao_sem_extras(self):
        doc, binary = make_doc()
        _, nodes, _ = slice_ground_node(doc, binary, 0, IDENTITY, 256)
        for node_index in nodes:
            self.assertNotIn("boas_ground_decimate_m",
                             doc["nodes"][node_index]["extras"])


if __name__ == "__main__":
    unittest.main()
