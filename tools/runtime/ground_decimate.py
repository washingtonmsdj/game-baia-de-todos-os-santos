"""Decimação visual do chão (ground-cell) por cluster de vértices.

O ground-cell é 87% dos triângulos dos setores do spawn (medição
2026-12-15, agente performance/QA rodada 2): a malha do terreno tem
vértice a cada ~0,25–0,5 m em área plana, detalhe que o olho não vê de
câmera de jogo. Aqui vértices que caem na mesma célula cúbica de
``cell_m`` metros (espaço de mundo) viram um só, no centróide do
cluster; triângulo degenerado (dois cantos no mesmo cluster) e
triângulo duplicado saem.

Contrato honesto:
- Só geometria VISUAL do package. Colisão/suporte seguem em
  ``surfaces.json`` integral; nada aqui alimenta física/nav.
- Erro medido e declarado: ``max_error_m`` é o maior deslocamento de
  vértice (mundo) entre o vértice original e o centróide do cluster —
  não é distância de Hausdorff da superfície. O teto teórico é a
  diagonal da célula (0,87 m com célula de 0,5 m, vértice no canto e
  centróide no canto oposto); o medido na release atual é bem menor
  (máx. 0,47 m, média 0,06 m com 0,5 m).
- Cluster é global na primitiva (antes do fatiamento por célula de
  streaming): vértice de borda tem a mesma posição nas fatias vizinhas,
  sem trinca nova entre ground-cells.
- Atributos numéricos (NORMAL, TEXCOORD, COLOR) são a média do
  cluster; NORMAL é renormalizada. Quem chama falha fechado se houver
  atributo não-float (JOINTS etc.) — chão visual não tem rig.
"""
import math


def _world(point, matrix):
    x, y, z = point[:3]
    return (
        matrix[0][0] * x + matrix[0][1] * y + matrix[0][2] * z + matrix[0][3],
        matrix[1][0] * x + matrix[1][1] * y + matrix[1][2] * z + matrix[1][3],
        matrix[2][0] * x + matrix[2][1] * y + matrix[2][2] * z + matrix[2][3],
    )


def decimate_primitive(positions, attributes, order, cell_m, world_matrix):
    """Decima uma primitiva TRIANGLES por cluster de vértices.

    ``positions``: lista de tuplas locais; ``attributes``: dict
    nome -> lista de tuplas (sem POSITION); ``order``: índices planos.
    Devolve ``(positions, attributes, order, stats)`` novos. Com
    ``cell_m <= 0`` devolve a entrada intacta e stats zeradas de erro.
    """
    triangles_before = len(order) // 3
    if cell_m <= 0:
        return positions, attributes, order, {
            "cell_m": 0.0, "vertices_before": len(positions),
            "vertices_after": len(positions),
            "triangles_before": triangles_before,
            "triangles_after": triangles_before,
            "max_error_m": 0.0, "mean_error_m": 0.0,
        }
    world = [_world(p, world_matrix) for p in positions]
    clusters = {}
    remap = [0] * len(positions)
    for index, point in enumerate(world):
        key = (math.floor(point[0] / cell_m), math.floor(point[1] / cell_m),
               math.floor(point[2] / cell_m))
        cluster = clusters.get(key)
        if cluster is None:
            cluster = clusters[key] = []
        remap[index] = key
        cluster.append(index)
    # Ordem determinística: clusters na ordem da primeira aparição.
    ordered_keys = []
    seen = set()
    for index in range(len(positions)):
        if remap[index] not in seen:
            seen.add(remap[index])
            ordered_keys.append(remap[index])
    cluster_index = {key: i for i, key in enumerate(ordered_keys)}

    new_positions = []
    new_attributes = {name: [] for name in attributes}
    max_error = 0.0
    error_sum = 0.0
    for key in ordered_keys:
        members = clusters[key]
        centroid_local = tuple(
            sum(positions[m][d] for m in members) / len(members)
            for d in range(3))
        new_positions.append(centroid_local)
        centroid_world = _world(centroid_local, world_matrix)
        for member in members:
            error = math.dist(world[member], centroid_world)
            error_sum += error
            if error > max_error:
                max_error = error
        for name, values in attributes.items():
            width = len(values[0]) if values else 0
            mean = tuple(sum(values[m][d] for m in members) / len(members)
                         for d in range(width))
            if name == "NORMAL":
                length = math.sqrt(sum(c * c for c in mean))
                if length > 0:
                    mean = tuple(c / length for c in mean)
            new_attributes[name].append(mean)

    new_order = []
    seen_triangles = set()
    for t in range(0, len(order), 3):
        tri = tuple(cluster_index[remap[order[t + k]]] for k in range(3))
        if len(set(tri)) < 3:
            continue  # degenerado: cantos colapsaram no mesmo cluster
        signature = frozenset(tri)
        if signature in seen_triangles:
            continue  # duplicado (mesmos 3 clusters, qualquer winding)
        seen_triangles.add(signature)
        new_order.extend(tri)

    return new_positions, new_attributes, new_order, {
        "cell_m": cell_m,
        "vertices_before": len(positions),
        "vertices_after": len(new_positions),
        "triangles_before": triangles_before,
        "triangles_after": len(new_order) // 3,
        "max_error_m": round(max_error, 4),
        "mean_error_m": round(error_sum / len(positions), 4) if positions else 0.0,
    }
